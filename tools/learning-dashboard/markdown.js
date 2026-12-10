/* Preserve plain-text editor line breaks while retaining Markdown block syntax. */
(function (root) {
  'use strict';
  const mixedBoundary = /(?<=\p{Script=Han})(?=[A-Za-z0-9])|(?<=[A-Za-z0-9])(?=\p{Script=Han})/gu;
  function spaceText(text) {
    return text.replace(mixedBoundary, ' ');
  }

  function fenceCode(code, language = '') {
    const runs = code.match(/`+/g) || [];
    const width = runs.reduce((max, run) => Math.max(max, run.length + 1), 3);
    const fence = '`'.repeat(width);
    const tag = /^[A-Za-z0-9_+-]*$/.test(language) ? language : '';
    return `${fence}${tag}\n${code}${code.endsWith('\n') ? '' : '\n'}${fence}`;
  }

  function findFencedBlocks(lines) {
    const blocks = [];
    let open = null;
    for (let i = 0; i < lines.length; i++) {
      const marker = lines[i].match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (!marker) continue;
      const [, fence, info] = marker;
      if (open) {
        if (fence[0] !== open.fence[0] || fence.length < open.fence.length || info.trim()) continue;
        blocks.push({ start: open.start, language: open.language, contentEnd: i, end: i + 1 });
        open = null;
      } else if (fence[0] === '~' || !info.includes('`')) {
        open = { start: i, fence, language: info.trim().split(/\s+/)[0] };
      }
    }
    if (open) blocks.push({ start: open.start, language: open.language, contentEnd: lines.length, end: lines.length });
    return blocks;
  }

  const inlineMathPattern = /(?<![\\$])\$(?![$\s])(?<formula>(?:\\.|[^$\\\n])+?)(?<!\s)\$(?![$\d])/;

  function findDisplayMathBlocks(lines, codeBlocks = findFencedBlocks(lines)) {
    const fenced = new Map(codeBlocks.map(block => [block.start, block]));
    const blocks = [];
    let start = -1;
    for (let i = 0; i < lines.length; i++) {
      const fence = fenced.get(i);
      if (fence) {
        start = -1;
        if (fence.language.toLowerCase() === 'math') {
          blocks.push({ start: i, end: fence.end, formula: lines.slice(i + 1, fence.contentEnd).join('\n').trim() });
        }
        i = fence.end - 1;
        continue;
      }
      const line = lines[i];
      if (/^ {0,3}\$\$\s*$/.test(line)) {
        if (start === -1) start = i;
        else {
          const formula = lines.slice(start + 1, i).join('\n').trim();
          if (formula) blocks.push({ start, end: i + 1, formula });
          start = -1;
        }
      } else if (start === -1) {
        const single = line.match(/^ {0,3}\$\$(.+?)\$\$\s*$/);
        if (single?.[1].trim()) blocks.push({ start: i, end: i + 1, formula: single[1].trim() });
      }
    }
    return blocks;
  }

  function pipeCells(line = '') {
    if (/^(?: {4}|\t)/.test(line)) return null;
    const trimmed = line.trim();
    const cells = [''];
    let escaped = false;
    for (const char of trimmed) {
      if (char === '|' && !escaped) cells.push('');
      else cells[cells.length - 1] += char;
      escaped = char === '\\' && !escaped;
    }
    if (cells.length === 1) return null;
    if (trimmed.startsWith('|')) cells.shift();
    if (cells.at(-1) === '') cells.pop();
    return cells.map(cell => cell.trim().replace(/\\\|/g, '|'));
  }

  function readTable(lines, start) {
    const header = pipeCells(lines[start]);
    const separator = pipeCells(lines[start + 1]) || [lines[start + 1]?.trim() || ''];
    if (!header?.length || header.length !== separator.length || !separator.every(cell => /^:?-{3,}:?$/.test(cell))) return null;
    const alignment = separator.map(cell => cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : 'left');
    const rows = [];
    let end = start + 2;
    for (; end < lines.length; end++) {
      const cells = pipeCells(lines[end]);
      if (!cells) break;
      rows.push(header.map((_, index) => cells[index] ?? ''));
    }
    return { end, header, alignment, rows };
  }

  function listMarker(line = '') {
    const match = line.match(/^( *)([-+*]|\d{1,9}[.)])([ \t]+)(.*)$/);
    if (!match) return null;
    const [, spaces, marker, padding, text] = match;
    return {
      indent: spaces.length,
      contentIndent: spaces.length + marker.length + padding.length,
      number: /^\d/.test(marker) ? Number.parseInt(marker, 10) : null,
      text
    };
  }

  function readList(lines, start, nested = false) {
    const first = listMarker(lines[start]);
    if (!first || (!nested && first.indent > 3)) return null;
    const ordered = first.number !== null;
    const items = [];
    let end = start;
    while (end < lines.length) {
      const marker = listMarker(lines[end]);
      if (!marker || marker.indent !== first.indent || (marker.number !== null) !== ordered) break;
      const item = { parts: [marker.text] };
      items.push(item);
      end++;
      while (end < lines.length) {
        let next = end;
        while (next < lines.length && !lines[next].trim()) next++;
        if (next === lines.length) break;
        const child = listMarker(lines[next]);
        if (child && child.indent === first.indent && (child.number !== null) === ordered) {
          end = next;
          break;
        }
        if (lines[next].match(/^ */)[0].length < marker.contentIndent) {
          if (next !== end || child || /^ {0,3}(?:#{1,6}(?:\s|$)|>|(?:[-*_]\s*){3,}$)/.test(lines[next]) ||
              readTable(lines, next)) break;
          item.parts.push('\n' + lines[next].trimStart());
          end = next + 1;
          continue;
        }
        end = next;
        if (child) {
          const list = readList(lines, end, true);
          item.parts.push(list);
          end = list.end;
        } else {
          item.parts.push('\n' + lines[end].slice(marker.contentIndent));
          end++;
        }
      }
    }
    return { end, ordered, number: first.number, items };
  }

  // Match Markdown destinations before bare paths, so spaces and parentheses in
  // a link target or title are preserved. Labels remain available for formatting.
  const protectedInline = new RegExp([
    /(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/, // Inline code
    inlineMathPattern,
    /(?<=\])\((?:\\.|[^()\\]|\((?:\\.|[^()\\]|\((?:\\.|[^()\\])*\))*\))*\)/, // Link or image target
    /\[[^\]\n]+\]\[[^\]\n]*\]|<[^<>\n]+>/, // Reference links and inline HTML
    /(?<![A-Za-z0-9+.-])(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/|mailto:|www\.|[A-Za-z]:[\\/])[^\s<>\[\]`，。；！？、」』）]+/,
    /(?<![\p{L}\p{N}_.~%+\\/-])(?:[\p{L}\p{N}_.~%+-]*[\\/])+[\p{L}\p{N}_.~%+-]+/,
    /(?<![\p{L}\p{N}_.-])[\p{L}\p{N}_.-]+\.[A-Za-z][A-Za-z0-9]{0,9}(?=$|[^A-Za-z0-9.])/, // Bare filenames
    /(?<![\\*])\*\*(?![\s*])(?<strong>[^*\n]+?)(?<!\s)\*\*(?!\*)/
  ].map(pattern => pattern.source).join('|'), 'gu');
  const punctuation = /[\p{P}\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/u;
  const touchesWord = char => !!char && !/\s/u.test(char) && !punctuation.test(char);
  function spaceProse(line) {
    let output = '', cursor = 0;
    for (const token of line.matchAll(protectedInline)) {
      output += spaceText(line.slice(cursor, token.index));
      cursor = token.index + token[0].length;
      const strong = token.groups.strong;
      if (strong === undefined) { output += token[0]; continue; }
      // Markdown only opens or closes a punctuation-bounded span next to a word with a separating space.
      const before = punctuation.test(strong[0]) && touchesWord(line[token.index - 1]) ? ' ' : '';
      const after = punctuation.test(strong.at(-1)) && touchesWord(line[cursor]) ? ' ' : '';
      output += before + '**' + spaceProse(strong) + '**' + after;
    }
    return output + spaceText(line.slice(cursor));
  }

  function preserveBreaks(text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const literalLines = new Set();
    const blockBreaks = new Set();
    const separateAt = index => {
      if (lines[index]?.trim() && lines[index - 1]?.trim()) blockBreaks.add(index);
    };
    const fences = findFencedBlocks(lines);
    const mathBlocks = findDisplayMathBlocks(lines, fences);
    for (const block of mathBlocks) {
      separateAt(block.start);
      separateAt(block.end);
    }
    for (const block of [...fences, ...mathBlocks]) {
      for (let i = block.start; i < block.end; i++) literalLines.add(i);
    }
    const structural = line => /^ {0,3}(?:#{1,6}(?:\s|$)|(?:`{3,}|~{3,})|(?:[-*_]\s*){3,}$|(?:=+|-+)\s*$|\[[^\]]+\]:|<\/?[A-Za-z!])/.test(line);
    const inTable = new Set();
    for (let i = 0; i < lines.length; i++) {
      if (literalLines.has(i)) continue;
      const table = readTable(lines, i);
      if (!table || literalLines.has(i + 1)) continue;
      separateAt(i);
      while (i < table.end && !literalLines.has(i)) inTable.add(i++);
      separateAt(i);
      i--;
    }
    return lines.map((line, index) => {
      if (literalLines.has(index)) return line;
      if (/^(?: {4}|\t)|^ {0,3}(?:\[[^\]]+\]:|<\/?[A-Za-z!])/.test(line)) return line;
      line = spaceProse(line);
      if (!line.trim() || index === lines.length - 1 || !lines[index + 1].trim()) return line;
      if (structural(line) || inTable.has(index) || blockBreaks.has(index + 1) || /^ {0,3}(?:=+|-+)\s*$/.test(lines[index + 1])) return line;
      if (/ {2,}$|\\$|<br\s*\/?>\s*$/i.test(line)) return line;
      // A pipe character in ordinary prose is still prose; only real tables are excluded.
      return line + '  ';
    }).map((line, index) => blockBreaks.has(index) ? '\n' + line : line).join('\n');
  }
  const api = { preserveBreaks, spaceText, fenceCode, findFencedBlocks, readList, readTable, inlineMathPattern, findDisplayMathBlocks };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CourseMarkdown = api;
})(globalThis);
