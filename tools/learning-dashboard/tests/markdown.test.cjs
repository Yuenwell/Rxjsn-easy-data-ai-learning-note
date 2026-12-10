const test=require('node:test'),assert=require('node:assert/strict');
const {preserveBreaks, findDisplayMathBlocks}=require('../markdown.js');
test('bold spans next to prose render without changing literal syntax',()=>{
 const input='**首 Token 延迟（Time to First Token）**比总生成时间更重要。\n示例**[详见 Task1]**。\n\x60**（x）**y\x60';
 const expected='**首 Token 延迟（Time to First Token）** 比总生成时间更重要。  \n示例 **[详见 Task1]**。  \n\x60**（x）**y\x60';
 assert.equal(preserveBreaks(input),expected);
 assert.equal(preserveBreaks(expected),expected);
 const fence='~~~text\n**（x）**y\n~~~';
 assert.equal(preserveBreaks(fence),fence);
});
test('export spaces mixed prose and table cells without changing code or links',()=>{
 const input='使用Python运行2次，已跑了3.5秒。\n[安装Python](https://example.org/中文2版(test))，截图![图1](images/图1.png)，`变量2次`。\n网址 https://example.org/中文2版，路径 ./目录2版/图1.png。\n\n| 名称 | 值 |\n| --- | --- |\n| API请求 | 2次 |\n\n```python\n变量2次 = "用Python"\n```';
 const output=preserveBreaks(input);
 assert.match(output,/使用 Python 运行 2 次，已跑了 3\.5 秒/);
 for(const fragment of ['[安装 Python](https://example.org/中文2版(test))','![图 1](images/图1.png)','`变量2次`','https://example.org/中文2版','./目录2版/图1.png','| API 请求 | 2 次 |','变量2次 = "用Python"'])assert.ok(output.includes(fragment),fragment);
 assert.equal(preserveBreaks(output),output);
});
test('plain lines retain visible breaks; paragraphs and existing hard breaks stay stable',()=>{
 assert.equal(preserveBreaks('第一行\r\n第二行\n\n第三段'), '第一行  \n第二行\n\n第三段');
 const s='第一行  \n第二行\\\n第三行';assert.equal(preserveBreaks(s),s);assert.equal(preserveBreaks(preserveBreaks(s)),preserveBreaks(s));
});
test('export preserves LaTeX and distinguishes display math from ordinary code',()=>{
 const display=['$$', '\\operatorname{RRF}(d)=\\sum_{r\\in R}', '\\frac{1}{k+r(d)}', '$$'].join('\n');
 const input=['使用API和$\u005ctext{通道R1}$。','',display,'','\x60\x60\x60text','$$','x=2','$$','\x60\x60\x60'].join('\n');
 assert.equal(preserveBreaks(input),input.replace('使用API和','使用 API 和'));
 const blocks=findDisplayMathBlocks(input.split('\n'));
 assert.equal(blocks.length,1);
 assert.equal(blocks[0].formula,'\\operatorname{RRF}(d)=\\sum_{r\\in R}\n\\frac{1}{k+r(d)}');
});
test('fenced code, indented code, headings and real tables are preserved',()=>{
 const s='# 标题\n\n```python\nx = 1\nprint(x)\n```\n\n    x = 2\n    print(x)\n\n| 名称 | 链接 |\n| --- | --- |\n| A | https://example.org |\n| B | https://example.com |';
 assert.equal(preserveBreaks(s),s);
 assert.equal(preserveBreaks('A | B\n第二行'),'A | B  \n第二行');
});
test('display math has blank lines at block boundaries in exported notes', () => {
 const math = '$$\n\\mathrm{IP}(x,y)=\\sum_{i=1}^{n}x_i y_i\n$$';
 const next = '```math\nx^2+y^2\n```';
 const code = '```text\n$$\nx\n$$\n```';
 const input = ['点积', math, next, '公式说明', '', code].join('\n');
 const output = ['点积', math, next, '公式说明', code].join('\n\n');
 assert.equal(preserveBreaks(input), output);
 assert.equal(preserveBreaks(output), output);
});
test('tables following a list item or paragraph get their own block',()=>{
 const table='| 检查项 | 是 | 否 |\n| --- | --- | --- |\n| 可用 | ☑ | ☐ |';
 for (const label of ['- 场景匹配度','角色说明']) {
   const normalized=preserveBreaks(label+'\n'+table);
   assert.equal(normalized,label+'\n\n'+table);
   assert.equal(preserveBreaks(normalized),normalized);
 }
 const literal='~~~text\n- 场景匹配度\n'+table+'\n~~~';
 assert.equal(preserveBreaks(literal),literal);
});
test('list continuation keeps text and explicit breaks, nested code is unchanged',()=>{
 const s='1. 问题一\n解释一\n2. 问题二\n解释二';
 assert.equal(preserveBreaks(s),'1. 问题一  \n解释一  \n2. 问题二  \n解释二');
 const fenced='~~~js\nline 1\n```\nline 2\n~~~';assert.equal(preserveBreaks(fenced),fenced);
});
