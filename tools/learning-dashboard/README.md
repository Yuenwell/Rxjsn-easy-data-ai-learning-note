# 学有所记 · 学习进度看板

离线记录任务进度、图文笔记和参考来源，按 Task 或章节导出 Markdown。示例课表使用 Datawhale《Easy Data × AI》，首次打开从零进度开始。

## 打开看板

**浏览器模式**。下载仓库 ZIP 并解压，用 Edge、Chrome 等现代浏览器打开 `tools/learning-dashboard/index.html`。无需安装依赖。数据保存在当前浏览器，换设备或移动文件前可通过「导出备份」保存一份 JSON。

**SQLite 模式**。安装 Python 3.11 或更新版本，在本目录运行以下命令。这个模式适合积累较多截图，切换 Task 或章节时按需加载笔记。

```powershell
python local_notes.py --open
```

服务只监听本机 `127.0.0.1:8765`。进度、笔记和截图写入 `local-data/课程笔记.sqlite3`，切换笔记范围时按需更新同目录的自动备份。可以用 `--notes-dir` 指定另一个目录。端口占用时可以加 `--port 8766`。关闭运行服务的终端即可停止。

## 记录与检索

- 任务页勾选学习进度，按课程要求完成实际打卡后单独勾选打卡状态。
- 日志支持小标题、日期、时长和关联章节。正文可以插入列表、表格、代码块与 LaTeX 公式，保存后直接排版显示。
- 截图可以粘贴或插入正文，也可以作为附件。每条最多 6 张，会自动压缩。
- 「搜索全部笔记」按关键词查找标题和正文，命中的日志卡片保留原有排版，高亮仅在搜索时显示。
- 可自行填写参考来源，导出相应任务时会附到笔记中。

## 导出与恢复

1. 在「导出范围」选择全部记录、Task 或章节。
2. 需要截图时选择「导出图文笔记 ZIP」。其中的 `README.md` 和 `images/` 可一起放进自己的学习成果仓库。
3. 保留原 ZIP 可以导回该范围的笔记。同编号记录会更新，适合在不同设备之间转移部分学习记录。
4. 顶部「导出备份」生成整个看板的 JSON。可用它恢复全部记录，或把浏览器版数据迁移到 SQLite 模式。

旧分享版的浏览器存储键仍为 `learning-dashboard.<courseId>.v1`。在同一浏览器、同一文件路径覆盖升级可继续读取进度，跨路径时通过 JSON 备份迁移。导入或公开分享前，可先检查文字和截图。

分享版源码只有示例课表和程序。数据保留在使用者的浏览器或自己的 SQLite 目录中。

## 更换示例课表

在 `data.js` 修改课程标识、章节链接和任务日期。更换 `courseId` 会启用独立的浏览器进度。SQLite 模式可为新课程指定新的 `--notes-dir`。示例采用 9 个任务和北京时间。

## 测试

安装了 Node.js 时，可运行不依赖第三方包的逻辑测试。

```text
node --test tests/core.test.cjs tests/markdown.test.cjs
```

## 来源与许可

| 内容 | 来源或许可 |
| --- | --- |
| 看板源代码 | [MIT License](LICENSE) |
| 离线 LaTeX 解析 | [KaTeX](https://github.com/KaTeX/KaTeX) · [MIT 许可](vendor/katex.LICENSE) |
| 示例导航和课表 | [Datawhale Easy Data × AI](https://github.com/datawhalechina/easy-data-x-ai) |
