(function () {
  'use strict';
  const D = window.CourseData, C = window.CourseCore;
  const KEY = 'learning-dashboard.' + D.courseId + '.v1';
  const IMPORT_BACKUP = KEY + '.before-import';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const labels = { new: '未开始', learning: '学习中', learned: '已学完', submitted: '已打卡' };
  const I = window.CourseImages;
  const diskMode = location.protocol === 'http:' && location.hostname === '127.0.0.1';
  let diskIndex = [], diskQueue = Promise.resolve(), diskReady = false, journalScope = 'task1';
  let draftImages = [], imageBusy = false, imageGeneration = 0, logSaving = false;
  const noteSearchPageSize = 12;
  let noteSearch = { query: '', offset: 0, logs: [], total: 0, pending: false, error: '' };
  let noteSearchRequest = 0;
  const attachmentPattern = /!\[截图\]\(attachment:(img-[a-zA-Z0-9-]{1,80})\)/g;
  let state = C.initialState(), storedRevision = 0, blocked = false, damagedRaw = '', currentView = 'overview', filter = 'all', selectedTask = null, editingLog = null, toastTimer;
  const dateFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: D.timezone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const fullFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: D.timezone, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  const displayTime = date => dateFormatter.format(new Date(date));
  const displayDuration = minutes => minutes >= 60 ? `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ' ' + minutes % 60 + ' 分钟' : ''}` : `${minutes} 分钟`;
  function toast(message, error = false) {
    const el = $('#toast'); clearTimeout(toastTimer); el.textContent = message; el.classList.toggle('error', error); el.hidden = false;
    toastTimer = setTimeout(() => { el.hidden = true; }, 4000);
  }
  function warning(message, actions = '') {
    const el = $('#storage-warning'); el.hidden = false; el.innerHTML = `${esc(message)}${actions}`;
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        try { state = C.validateState(JSON.parse(raw)); storedRevision = state.revision; }
        catch (error) {
          damagedRaw = raw; blocked = true;
          warning('原有进度暂时无法读取，原始内容已保留，未被覆盖。可以下载原始记录，再导入有效备份；或确认后重新开始。', '<br><button class="button" id="download-damaged">下载原始记录</button><button class="button" id="reset-damaged">重新开始</button>');
        }
      }
    } catch (error) { warning('浏览器未允许本地保存。你仍可记录并导出备份，但关闭页面前请务必导出。'); }
  }
  function scopeContains(scope, log) {
    const [task, chapter] = scope.split(':');
    return scope === 'all' || (log.taskId === (task === 'unassigned' ? '' : task) && (!chapter || log.chapterCode === chapter));
  }
  function applyDiskSnapshot(snapshot) {
    state = C.validateState({ ...(snapshot.progress || C.initialState()), logs: snapshot.logs }, { allowLargeImages: true });
    diskIndex = snapshot.index;
    storedRevision = state.revision;
  }
  async function diskRequest(path, data) {
    const res = await fetch(path, data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    const result = await res.json();
    if (!res.ok) {
      if (res.status === 409) blocked = true;
      throw new Error(result.error);
    }
    return result;
  }
  function queueDisk(action) {
    const pending = diskQueue.then(action);
    diskQueue = pending.catch(() => {});
    return pending;
  }
  async function openJournalScope(scope) {
    if (!diskReady || scope === journalScope) return;
    const select = $('#journal-scope');
    select.disabled = true;
    try {
      await queueDisk(async () => {
        const result = await diskRequest('/api/switch?scope=' + encodeURIComponent(scope), {});
        applyDiskSnapshot(result);
        blocked = false;
        journalScope = scope;
        $('#export-task').value = scope;
        $('#save-state').textContent = '已切换本地笔记';
        $('#storage-warning').hidden = true;
        render();
      });
    } catch (error) {
      toast('切换失败，仍停留在当前笔记：' + error.message, true);
    } finally {
      select.value = journalScope;
      select.disabled = false;
    }
  }
  async function startDiskNotebook() {
    try {
      const [status, first] = await Promise.all([diskRequest('/api/status'), diskRequest('/api/journal?scope=index')]);
      const recent = sortedLogs(first.index)[0];
      const scope = recent ? (recent.taskId || 'unassigned') + (recent.chapterCode ? ':' + recent.chapterCode : '') : journalScope;
      applyDiskSnapshot(await diskRequest('/api/journal?scope=' + encodeURIComponent(scope)));
      journalScope = scope;
      $('#journal-scope').value = scope;
      $('#export-task').value = scope;
      $('#journal-scope-label').hidden = false;
      $('#disk-notebook-help').hidden = false;
      $('#disk-notebook-folder').textContent = status.folder;
      $('#disk-migration-tip').hidden = !!first.progress;
      diskReady = true;
      $('#save-state').textContent = '笔记已连接本地目录';
      render();
    } catch (error) {
      warning('无法打开本地笔记：' + error.message, '<br><button class="button" id="reload-state">重新连接</button>');
    }
  }
  async function commitDisk(change, sourceLog) {
    return queueDisk(async () => {
      if (!diskReady) { toast('本地笔记尚未连接。', true); return false; }
      if (blocked) { toast('另一窗口已更新，请先复制草稿再刷新。', true); return false; }
      const originalLogs = sourceLog && !state.logs.some(log => log.id === sourceLog.id)
        ? [...state.logs, sourceLog] : state.logs;
      const next = C.clone({ ...state, logs: originalLogs });
      change(next);
      try {
        C.validateState(next, { allowLargeImages: true });
        const before = new Map(originalLogs.map(log => [log.id, JSON.stringify(log)]));
        const logs = next.logs.filter(log => before.get(log.id) !== JSON.stringify(log));
        const after = new Set(next.logs.map(log => log.id));
        const removed = originalLogs.filter(log => !after.has(log.id)).map(log => log.id);
        const { logs: currentLogs, ...progress } = next;
        progress.updatedAt = new Date().toISOString();
        const result = await diskRequest('/api/save', { progress, revision: storedRevision, logs, removed });
        storedRevision = result.revision;
        diskIndex = result.index;
        state = { ...progress, revision: result.revision, logs: currentLogs.filter(log => scopeContains(journalScope, log)) };
        $('#save-state').textContent = '已保存到本地笔记目录';
        $('#storage-warning').hidden = true;
        return true;
      } catch (error) {
        warning('保存失败，尚未写入本地笔记目录。请保留当前编辑内容并重试。');
        toast(error.message, true);
        return false;
      }
    });
  }
  function commit(change, sourceLog) {
    if (diskMode) return commitDisk(change, sourceLog);
    if (blocked) { toast('请先处理顶部的保存提示，避免覆盖原有记录。', true); return false; }
    const next = C.clone(state); change(next);
    try { C.validateState(next); } catch (error) { toast(error.message, true); return false; }
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const remote = C.validateState(JSON.parse(raw));
        if (remote.revision !== storedRevision) {
          blocked = true;
          warning('另一个窗口已经更新了进度。本窗口暂停写入，避免互相覆盖。请先导出需要保留的记录，再刷新此页。', '<br><button class="button" id="reload-state">刷新读取最新进度</button>');
          toast('检测到其他窗口更新，请刷新后继续。', true); return false;
        }
      } else if (storedRevision !== 0) {
        blocked = true; warning('浏览器中的记录已被其他窗口移除。当前记录仍在本页，请先导出备份，再刷新。', '<br><button class="button" id="reload-state">刷新页面</button>'); return false;
      }
      next.revision = storedRevision + 1; next.updatedAt = new Date().toISOString();
      localStorage.setItem(KEY, JSON.stringify(next));
      storedRevision = next.revision; state = next;
      $('#save-state').textContent = '已自动保存 · ' + new Intl.DateTimeFormat('zh-CN', { timeZone: D.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
      return true;
    } catch (error) {
      // Retain unsaved edits in memory so that export still includes them.
      next.updatedAt = new Date().toISOString(); state = next;
      $('#save-state').textContent = '保存失败 · 请导出备份';
      warning('浏览器保存失败，当前修改暂留在本页。关闭或刷新之前，请点击“导出备份”保存。');
      return true;
    }
  }
  function switchView(view) {
    if (!['overview', 'journal', 'about'].includes(view)) return;
    currentView = view;
    for (const name of ['overview', 'journal', 'about']) $('#' + name + '-view').hidden = name !== view;
    document.querySelectorAll('nav [data-view]').forEach(button => {
      const active = button.dataset.view === view; button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
    $('#page-crumb').textContent = { overview: '学习看板', journal: '学习日志', about: '课表与说明' }[view];
    history.replaceState(null, '', '#' + view); render(); window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function sortedLogs(logs = state.logs) { return [...logs].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)); }
  function exportLogs(logs) { return [...logs].sort((a, b) => a.date.localeCompare(b.date) || Date.parse(a.createdAt) - Date.parse(b.createdAt)); }
  function taskName(id) { return D.tasks.find(task => task.id === id)?.title || '自由学习'; }
  function logLocation(log) {
    return [taskName(log.taskId), log.chapterCode].filter(Boolean).join(' · ');
  }
  function noteMatches(terms, title, content) {
    const text = (title + ' ' + content).toLowerCase();
    return terms.every(term => text.includes(term));
  }
  function highlightNoteMatches(journal, terms) {
    const alternatives = [...new Set(terms)]
      .sort((first, second) => second.length - first.length)
      .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = new RegExp(alternatives.join('|'), 'giu');
    const walker = document.createTreeWalker(journal, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return node.parentElement.closest('.journal-date, .log-meta, .log-actions, .log-gallery, math')
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    const matchingNodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const matches = [...node.data.matchAll(pattern)];
      if (matches.length) matchingNodes.push({ node, matches });
    }
    for (const { node, matches } of matchingNodes) {
      const fragment = document.createDocumentFragment();
      let offset = 0;
      for (const match of matches) {
        fragment.append(node.data.slice(offset, match.index));
        const highlight = document.createElement('mark');
        highlight.className = 'journal-search-hit';
        highlight.textContent = match[0];
        fragment.append(highlight);
        offset = match.index + match[0].length;
      }
      fragment.append(node.data.slice(offset));
      node.replaceWith(fragment);
    }
    // Mark the full formula when a term matches its LaTeX source.
    for (const annotation of journal.querySelectorAll('math annotation')) {
      if (annotation.textContent.search(pattern) !== -1) annotation.closest('math').classList.add('journal-search-hit');
    }
  }
  function findJournalLog(id) {
    const result = diskMode && noteSearch.query ? noteSearch.logs.find(log => log.id === id) : null;
    return result || state.logs.find(log => log.id === id);
  }
  async function searchNotes(query, offset = 0) {
    const request = ++noteSearchRequest;
    noteSearch = { query, offset, logs: [], total: 0, pending: diskMode && !!query, error: '' };
    renderJournal();
    if (!noteSearch.pending) return;
    try {
      await diskQueue;
      const params = new URLSearchParams({ q: query, view: 'journal', offset: String(offset) });
      const { logs, total, limit } = await diskRequest('/api/search?' + params);
      if (request !== noteSearchRequest) return;
      if (limit !== noteSearchPageSize) throw new Error('本地笔记后台需要更新，请重新打开看板。');
      if (offset && offset >= total) return searchNotes(query);
      Object.assign(noteSearch, { logs, total });
    } catch (error) {
      if (request === noteSearchRequest) noteSearch.error = error.message;
    } finally {
      if (request === noteSearchRequest) {
        noteSearch.pending = false;
        renderJournal();
      }
    }
  }
  function refreshNoteSearch() {
    if (noteSearch.query) return searchNotes(noteSearch.query);
  }
  function renderTaskSearch(terms) {
    return D.tasks.flatMap(task => ['note', 'references'].flatMap(field => {
      const content = state.tasks[task.id][field];
      if (!content.trim() || !noteMatches(terms, task.title, content)) return [];
      const label = field === 'note' ? '任务笔记' : '参考来源';
      return [`<article class="journal-entry"><div class="journal-date">Task ${task.number}<small>${label}</small></div><div><h2 class="record-title">${esc(task.title)}</h2>${renderJournalBlocks(content)}<div class="log-actions"><button type="button" class="text-button" data-search-task="${task.id}" data-search-field="${field}">查看任务</button></div></div></article>`];
    }));
  }
  function renderJournal() {
    const { query, offset, pending, error } = noteSearch;
    const status = $('#note-search-status'), pages = $('#note-search-pages'), journal = $('#journal-list');
    $('#clear-note-search').hidden = !query;
    $('#journal-scope-label').hidden = !diskReady || !!query;
    journal.setAttribute('aria-busy', String(pending));
    status.textContent = '';
    pages.hidden = true;

    let logs = sortedLogs();
    let taskEntries = [];
    const terms = query ? query.toLowerCase().split(/\s+/) : [];
    if (query) {
      if (pending || error) {
        journal.replaceChildren();
        status.textContent = error ? '搜索失败：' + error : '正在搜索全部笔记…';
        return;
      }
      taskEntries = renderTaskSearch(terms);
      let total;
      if (diskMode) {
        ({ logs, total } = noteSearch);
      } else {
        const found = logs.filter(log => noteMatches(terms, log.title || '', log.content));
        total = found.length;
        logs = found.slice(offset, offset + noteSearchPageSize);
      }
      status.textContent = `找到 ${total + taskEntries.length} 条笔记。`;
      if (total > noteSearchPageSize) {
        pages.hidden = false;
        pages.querySelector('[data-search-page=previous]').disabled = offset === 0;
        pages.querySelector('[data-search-page=next]').disabled = offset + noteSearchPageSize >= total;
        $('#note-search-page-number').textContent = `第 ${Math.floor(offset / noteSearchPageSize) + 1} / ${Math.ceil(total / noteSearchPageSize)} 页`;
      }
    }
    const entries = logs.map(log => `<article class="journal-entry" id="journal-${esc(log.id)}"><div class="journal-date">${esc(log.date)}<small>${log.minutes ? displayDuration(log.minutes) : '未记录时长'}</small></div><div><div class="log-meta">${esc(logLocation(log))}</div>${log.title?.trim() ? `<h2 class="record-title">${esc(log.title)}</h2>` : ''}${journalContent(log)}<div class="log-actions"><button class="text-button" data-edit-log="${esc(log.id)}">编辑</button><button class="text-button" data-delete-log="${esc(log.id)}">删除</button></div></div></article>`);
    if (offset === 0) entries.unshift(...taskEntries);
    const empty = query ? '没有匹配的笔记。' : '你的学习记录会出现在这里。点击“写一条记录”开始。';
    journal.innerHTML = entries.join('') || `<div class="empty">${empty}</div>`;
    if (terms.length && entries.length) highlightNoteMatches(journal, terms);
  }
  function exportScope() {
    const [scope, chapterCode] = $('#export-task').value.split(':');
    return { scope, chapterCode, task: D.tasks.find(item => item.id === scope) };
  }
  function setLogChapter(chapterCode = '') {
    const task = D.tasks.find(item => item.id === $('#log-task').value);
    const select = $('#log-chapter');
    select.innerHTML = '<option value="">不指定章节</option>' + (task?.chapters || []).map(code =>
      `<option value="${esc(code)}">${esc(code)} · ${esc(D.chapters[code].title)}</option>`).join('');
    select.disabled = !task;
    select.value = task?.chapters.includes(chapterCode) ? chapterCode : '';
  }
  function render() {
    const index = diskMode ? diskIndex : state.logs;
    const now = new Date(), stats = C.stats({ ...state, logs: index }, now), focus = stats.focus;
    $('#today-label').textContent = fullFormatter.format(now) + ' · 北京时间';
    $('#overall-percent').innerHTML = `${stats.percent}<span>%</span>`;
    $('#overall-ring').style.setProperty('--progress', stats.percent + '%');
    $('#overall-ring').setAttribute('aria-label', `学习进度 ${stats.percent}%，已完成 ${stats.complete} / ${stats.total} 个学习项`);
    $('#learning-count').textContent = `${stats.complete} / ${stats.total}`;
    $('#submitted-count').textContent = `${stats.submitted} / ${D.tasks.length}`;
    $('#total-time').textContent = displayDuration(stats.minutes);
    $('#journal-total').textContent = `${index.length} 条`; $('#log-count').textContent = index.length;
    $('#deadline-stat').innerHTML = stats.overdue ? `待补打卡 <strong>${stats.overdue} 个任务</strong>` : focus ? `最近截止 <strong>${esc(displayTime(state.tasks[focus.id].deadline))}</strong>` : '全部任务已记录打卡';
    if (focus) {
      $('#focus-kicker').textContent = `TASK ${String(focus.number).padStart(2, '0')} · ${Date.parse(state.tasks[focus.id].deadline) <= now.getTime() ? '待补打卡' : '下一步学习'}`;
      $('#focus-title').textContent = focus.title;
      $('#focus-description').textContent = focus.description;
      $('#focus-deadline').textContent = '截止 ' + displayTime(state.tasks[focus.id].deadline);
      $('#focus-countdown').textContent = C.countdown(state.tasks[focus.id].deadline, now);
      $('#continue-task').innerHTML = `${C.taskStatus(focus, state.tasks[focus.id]) === 'new' ? '开始学习' : '查看进度'} <span aria-hidden="true">→</span>`;
    } else {
      $('#focus-kicker').textContent = '这一期，已经留下完整的足迹'; $('#focus-title').textContent = '9 个任务，全部记录完成';
      $('#focus-description').textContent = '回看学习笔记，整理那些已经理解和还想继续探索的问题。';
      $('#focus-deadline').textContent = '可以导出备份，保留这一期的学习记录'; $('#focus-countdown').textContent = '已完成';
      $('#continue-task').innerHTML = '回看学习日志 <span aria-hidden="true">→</span>';
    }
    const tasks = D.tasks.filter(task => filter === 'all' || (filter === 'submitted' ? !!state.tasks[task.id].submittedAt : !state.tasks[task.id].submittedAt));
    $('#task-grid').innerHTML = tasks.map(task => {
      const record = state.tasks[task.id], status = C.taskStatus(task, record), count = record.completed.length, overdue = !record.submittedAt && Date.parse(record.deadline) <= now.getTime();
      return `<article class="task-card ${focus?.id === task.id ? 'current' : ''}" data-task-card="${task.id}"><div class="task-top"><span class="task-number">TASK ${String(task.number).padStart(2, '0')}</span><span class="status ${status}">${labels[status]}</span></div><h3>${esc(task.title)}</h3><div class="task-due">${esc(displayTime(record.deadline))} 截止${overdue ? ' · 已逾期' : ''}${record.deadline !== task.deadline ? ' · 已调整' : ''}</div><div class="task-chapters">${task.chapters.map(code => `<span class="chapter-tag ${record.completed.includes(code) ? 'done' : ''}">${esc(code)}${record.completed.includes(code) ? ' ✓' : ''}</span>`).join('')}</div>${task.mismatch ? '<div class="card-note">课表名称有差异 · 详见任务</div>' : ''}<div class="mini-progress" role="img" aria-label="完成 ${count} / ${task.chapters.length} 项"><span style="width:${count / task.chapters.length * 100}%"></span></div><div class="task-bottom"><span>${count} / ${task.chapters.length} 已学${record.note ? ' · 有笔记' : ''}</span><button class="task-open" data-open-task="${task.id}" aria-label="打开 Task ${task.number} ${esc(task.title)}">查看任务 →</button></div></article>`;
    }).join('');
    $('#empty-tasks').hidden = tasks.length > 0;
    const recent = sortedLogs(index).slice(0, 3);
    $('#recent-logs').innerHTML = recent.length ? recent.map(log => {
      const count = log.images?.length || log.imageCount || 0;
      return `<div class="recent-log"><div class="log-meta"><span>${esc(log.date)}</span><span>${esc(logLocation(log))}</span>${log.minutes ? `<span>${log.minutes} 分钟</span>` : ''}</div>${log.title?.trim() ? `<h3 class="record-title">${esc(log.title)}</h3>` : ''}${log.content ? `<p>${esc(log.content.replace(attachmentPattern, '［截图］'))}</p>` : ''}${count ? `<small class="subtle-help">附 ${count} 张截图 · 在学习日志查看</small>` : ''}</div>`;
    }).join('') : '<div class="empty">还没有学习记录。<br>先写下一句今天理解的内容吧。</div>';
    renderJournal();
    $('#schedule-table').innerHTML = `<table><caption class="subtle-help">已列出的 9 个任务</caption><thead><tr><th>任务</th><th>天数</th><th>截止 · 北京时间</th></tr></thead><tbody>${D.tasks.map(task => `<tr><td>Task ${task.number}</td><td>${task.days} 天</td><td>${esc(displayTime(state.tasks[task.id].deadline))}${state.tasks[task.id].deadline !== task.deadline ? '（已调整）' : ''}</td></tr>`).join('')}</tbody></table>`;
    renderDialogSummary();
  }
  function openTask(id) {
    const task = D.tasks.find(item => item.id === id); if (!task) return;
    selectedTask = id; const record = state.tasks[id];
    $('#task-dialog-content').innerHTML = `<div class="dialog-header"><div><span class="eyebrow">TASK ${String(task.number).padStart(2, '0')} · ${task.days} 天</span><h2 id="task-dialog-title">${esc(task.title)}</h2></div><button class="close-button" data-close="task-dialog" aria-label="关闭任务详情">×</button></div><div class="dialog-body"><div class="detail-line"><span>截止 <strong id="detail-deadline">${esc(displayTime(record.deadline))}</strong> · 北京时间</span><span id="detail-progress"></span></div>${task.note ? `<div class="details-note">${esc(task.note)}</div>` : ''}<div class="dialog-chapters">${task.chapters.map(code => `<div class="dialog-chapter"><input type="checkbox" id="chapter-${code}" data-chapter="${code}" ${record.completed.includes(code) ? 'checked' : ''}><div><label for="chapter-${code}"><span class="chapter-code">${esc(code)}</span>${esc(D.chapters[code].title)}</label><small>${esc(D.chapters[code].track)}${code === 'D1' ? ' · 你已有部分工具调用与消息传递基础' : code === 'F2' ? ' · 可结合熟悉的项目理解，但不修改项目' : ''}</small></div><a href="${esc(D.chapters[code].url)}" target="_blank" rel="noopener noreferrer">去学习 ↗</a></div>`).join('')}</div><label for="task-note">任务笔记 <span class="note-save">输入后自动保存</span><textarea id="task-note" maxlength="10000" rows="5" placeholder="我理解了什么？还有哪些疑问？练习结果在哪里？">${esc(record.note)}</textarea></label><label for="task-references">参考来源 <span class="note-save">按 Task 保存，输入后自动保存</span><textarea id="task-references" maxlength="10000" rows="4" placeholder="每行写一项，也可以使用 Markdown 链接：&#10;- [参考库名称](https://github.com/作者/库名)&#10;- [课程章节](https://…)">${esc(record.references || '')}</textarea></label><p class="subtle-help">填写实际参考的教程、库、论文或图片来源。导出只使用这里的内容；不填则不附加参考来源段落。正文中已有的来源会原样保留。</p><div class="submission-box"><label><input type="checkbox" id="task-submitted" ${record.submittedAt ? 'checked' : ''}>我已在课程平台完成本任务打卡</label><p id="submission-help"></p></div><label for="submission-url">打卡或作业链接（可选）<input type="url" id="submission-url" maxlength="2000" placeholder="https://…" value="${esc(record.submissionUrl)}"></label><details class="deadline-edit"><summary>调整截止时间</summary><div class="form-row"><label>北京时间<input type="datetime-local" id="task-deadline" value="${record.deadline.slice(0, 16)}" min="2000-01-01T00:00" max="2099-12-31T23:59"></label><button class="button" id="reset-deadline">恢复课表日期</button></div><p class="subtle-help">原课表：${esc(displayTime(task.deadline))}。只更改本地记录，不更改课程平台规则。</p></details></div><div class="dialog-footer"><span class="status" id="detail-status"></span><button class="button" id="task-log">记录学习</button><button class="button primary" id="task-start">开始学习</button><button class="button primary" data-close="task-dialog" id="task-close-done">完成</button></div>`;
    renderDialogSummary(); $('#task-dialog').showModal();
  }
  function renderDialogSummary() {
    if (!selectedTask || !$('#detail-progress')) return;
    const task = D.tasks.find(item => item.id === selectedTask), record = state.tasks[selectedTask], status = C.taskStatus(task, record);
    $('#detail-progress').textContent = `已学 ${record.completed.length} / ${task.chapters.length} 项`;
    $('#detail-status').className = 'status ' + status; $('#detail-status').textContent = labels[status];
    $('#detail-deadline').textContent = displayTime(record.deadline);
    $('#task-submitted').checked = !!record.submittedAt;
    $('#task-submitted').disabled = false;
    $('#submission-help').textContent = record.submittedAt ? `已记录打卡：${displayTime(record.submittedAt)}。这是本地记录，不会自动向课程平台提交。` : '按课程实际要求完成飞书打卡后，再在这里确认；辅助学习清单不限制打卡记录。';
    $('#task-start').hidden = status !== 'new'; $('#task-close-done').hidden = status === 'new';
  }
  function openLog(id = null, taskId = '') {
    if (diskMode && !diskReady) { toast('本地笔记尚未连接。', true); return; }
    editingLog = id;
    const log = findJournalLog(id);
    imageGeneration++; imageBusy = false; draftImages = C.clone(log?.images || []);
    renderDraftImages();
    $('#log-form').reset(); $('#log-error').textContent = '';
    showLogBlockOptions();
    $('#log-dialog-title').textContent = log ? '编辑学习记录' : '记录一次学习';
    $('#log-date').value = log?.date || C.beijingDay(); $('#log-date').max = C.beijingDay();
    $('#log-minutes').value = log?.minutes || '';
    $('#log-task').innerHTML = '<option value="">自由学习 / 未关联任务</option>' + D.tasks.map(task => `<option value="${task.id}">Task ${task.number} · ${esc(task.title)}</option>`).join('');
    const [journalTask, journalChapter] = journalScope.split(':');
    const scope = diskMode && currentView === 'journal' ? { task: D.tasks.find(item => item.id === journalTask), chapterCode: journalChapter } : exportScope();
    $('#log-task').value = log ? log.taskId : taskId || scope.task?.id || '';
    setLogChapter(log ? log.chapterCode : taskId ? '' : scope.chapterCode);
    $('#log-title').value = log?.title || '';
    $('#log-content').value = log?.content || '';
    renderLogChoiceTables();
    $('#log-dialog').showModal();
  }
  function toggleLogBold() {
    const editor = $('#log-content');
    let start = editor.selectionStart, end = editor.selectionEnd;
    const selection = editor.value.slice(start, end);
    if (selection.includes('\n')) {
      $('#log-error').textContent = '请选择同一行内要加粗的文字。';
      editor.focus();
      return;
    }
    const text = selection.trim();
    if (text) {
      start += selection.indexOf(text);
      end = start + text.length;
    }
    const wrapped = /^\*\*(?!\*)([^*]+)\*\*$/.exec(text);
    const surrounded = text && !wrapped && editor.value.slice(start - 2, start) === '**' && editor.value.slice(end, end + 2) === '**';
    let replacement, highlightOffset = 0, highlightLength;
    if (wrapped) {
      replacement = wrapped[1];
      highlightLength = replacement.length;
    } else if (surrounded) {
      start -= 2;
      end += 2;
      replacement = text;
      highlightLength = text.length;
    } else {
      const label = text || '重点文字';
      if (!text) start = end;
      replacement = `**${label}**`;
      highlightOffset = 2;
      highlightLength = label.length;
    }
    if (editor.value.length - (end - start) + replacement.length > editor.maxLength) {
      $('#log-error').textContent = '笔记已接近字数上限，无法添加加粗标记。';
      return;
    }
    editor.setRangeText(replacement, start, end, 'end');
    renderLogChoiceTables();
    editor.focus();
    editor.setSelectionRange(start + highlightOffset, start + highlightOffset + highlightLength);
    $('#log-error').textContent = '';
  }
  function showLogBlockOptions(kind) {
    if (kind !== 'math') $('#log-math-reference').open = false;
    for (const option of ['table', 'list', 'yes-no', 'code', 'math']) {
      const panel = $(`#log-${option}-options`);
      const open = kind === option;
      panel.hidden = !open;
      panel.querySelectorAll('input, select, textarea').forEach(field => { field.disabled = !open; });
      $(`[data-log-block="${option}"]`).setAttribute('aria-expanded', String(open));
    }
  }
  function chooseLogBlock(kind) {
    const editor = $('#log-content');
    const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
    if (!$(`#log-${kind}-options`).hidden) { showLogBlockOptions(); return; }
    showLogBlockOptions(kind);
    if (kind === 'list') {
      const count = $('#log-list-count');
      count.disabled = !!selected.trim();
      count.closest('label').hidden = count.disabled;
    }
    if (kind === 'math') {
      const input = $('#log-math-input');
      input.value = selected.trim();
      renderMathPreview();
      input.focus();
      return;
    }
    $(`#log-${kind}-options`).querySelector('input:not(:disabled), select:not(:disabled)').focus();
  }
  function insertLogTemplate(kind) {
    if (kind === 'math') {
      const input = $('#log-math-input');
      const formula = input.value.trim();
      const display = $('#log-math-mode').value === 'display';
      if (!formula || (!display && formula.includes('\n'))) {
        $('#log-error').textContent = formula ? '行内公式请写在一行。多行公式可选择居中显示。' : '请先输入 LaTeX 公式。';
        input.focus();
        return;
      }
      const expression = display ? `$$\n${formula}\n$$` : `$${formula}$`;
      insertLogBlock(expression, '', true, undefined, !display);
      return;
    }
    if (kind === 'code') {
      const editor = $('#log-content');
      const selection = editor.value.slice(editor.selectionStart, editor.selectionEnd);
      const placeholder = selection ? '' : '在这里粘贴代码';
      const block = CourseMarkdown.fenceCode(selection || placeholder, $('#log-code-language').value);
      insertLogBlock(block, placeholder, Boolean(selection));
      return;
    }
    if (kind === 'list') {
      const editor = $('#log-content'), count = $('#log-list-count');
      const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
      const items = selected.split('\n').map(line => line.trim()).filter(Boolean);
      if (!items.length && (!count.value || !count.reportValidity())) { count.focus(); return; }
      const ordered = $('#log-list-style').value === 'ordered';
      const lines = items.length
        ? items.map(line => line.replace(/^(?:[-*+]|\d{1,9}[.)])\s+/, ''))
        : Array.from({ length: count.valueAsNumber }, (_, index) => `要点 ${index + 1}`);
      const list = lines.map((line, index) => `${ordered ? (index + 1) + '.' : '-'} ${line}`).join('\n');
      insertLogBlock(list, items.length ? '' : '要点 1', !!items.length);
      return;
    }
    const panel = $(`#log-${kind}-options`);
    const inputs = [...panel.querySelectorAll('input')];
    for (const input of inputs) {
      if (input.value === '') { input.focus(); return; }
      if (!input.reportValidity()) return;
    }
    const [count, columns] = inputs.map(input => input.valueAsNumber);
    if (kind === 'yes-no') {
      const rows = Array.from({ length: count }, (_, index) => `| 项目 ${index + 1} | ☐ | ☐ |`);
      const table = ['| 项目 | 是 | 否 |', '| --- | --- | --- |', ...rows].join('\n');
      insertLogBlock(table, '项目 1');
      return;
    }
    const row = cell => `| ${Array.from({ length: columns }, (_, index) => cell(index)).join(' | ')} |`;
    const headers = columns === 3 ? ['类型', '含义', '例子'] : Array.from({ length: columns }, (_, index) => `列 ${index + 1}`);
    const table = [row(index => headers[index]), row(() => '---'), ...Array.from({ length: count }, () => row(() => '待填写'))].join('\n');
    insertLogBlock(table, '待填写');
  }
  function insertLogBlock(block, placeholder, replaceSelection = false, position, inline = false) {
    const editor = $('#log-content');
    const end = position ?? editor.selectionEnd;
    const start = replaceSelection ? editor.selectionStart : end;
    const before = editor.value.slice(0, start);
    const after = editor.value.slice(end);
    const padding = (text, atStart) => {
      if (!text) return '';
      const newlines = (atStart ? text.match(/^\n*/) : text.match(/\n*$/))[0].length;
      return '\n'.repeat(Math.max(0, 2 - newlines));
    };
    const prefix = inline ? '' : padding(before, false);
    const insertion = prefix + block + (inline ? '' : padding(after, true));
    if (editor.value.length - (end - start) + insertion.length > editor.maxLength) {
      $('#log-error').textContent = '笔记已接近字数上限，无法插入这段格式。';
      return false;
    }
    editor.setRangeText(insertion, start, end, 'end');
    renderLogChoiceTables();
    showLogBlockOptions();
    editor.focus();
    if (placeholder) {
      const caret = start + prefix.length + block.indexOf(placeholder);
      editor.setSelectionRange(caret, caret + placeholder.length);
    }
    $('#log-error').textContent = '';
    return true;
  }
  function download(text, filename, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  async function exportSource(scope = 'all') {
    if (!diskMode) return state;
    const result = await queueDisk(() => diskRequest('/api/export?scope=' + encodeURIComponent(scope)));
    return C.validateState({ ...(result.progress || C.initialState()), logs: result.logs }, { allowLargeImages: true });
  }
  async function exportBackup() {
    const source = await exportSource();
    const wrapper = { format: 'rag-learning-dashboard', version: 1, exportedAt: new Date().toISOString(), state: source };
    download(JSON.stringify(wrapper, null, 2), `RAG学习进度-${C.beijingDay()}.json`, 'application/json;charset=utf-8');
    toast('备份已导出，请妥善保存下载的 JSON 文件。');
  }
  async function exportMarkdown() {
    const scope = exportScope();
    const output = buildNotes(false, scope, await exportSource($('#export-task').value)); if (!output) return;
    download(output.text, `${output.filename}-学习记录-${C.beijingDay()}.md`, 'text/markdown;charset=utf-8');
    toast(output.hasImages ? '已导出文字；包含图片请使用“导出图文笔记 ZIP”。' : '学习记录已导出为 Markdown。');
  }
  function renderDraftImages() {
    $('#log-image-preview').innerHTML = draftImages.map((image, index) => `<div class="draft-image"><button type="button" data-draft-preview="${index}" aria-label="预览截图 ${index + 1}"><img src="${image.data}" alt="${esc(image.name)}"></button><span>${esc(image.name)}</span><div class="image-draft-actions"><button type="button" class="text-button" data-place-image="${index}">插入正文</button><button type="button" class="text-button" data-remove-image="${index}">移除</button></div></div>`).join('');
    $('#image-capacity').textContent = `${draftImages.length} / ${I.MAX_COUNT} 张 · ${imageBusy ? '正在处理…' : '在正文中按 Ctrl+V，可将剪贴板截图插到光标处'}`;
    $('#log-form button[type=submit]').disabled = imageBusy || logSaving;
  }
  function insertImageReferences(images, position) {
    for (const image of images) {
      image.id ||= 'img-' + (globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2));
    }
    const references = images.map(image => `![截图](attachment:${image.id})`).join('\n\n');
    if (!insertLogBlock(references, '', false, position)) {
      $('#log-error').textContent = '正文已接近字数上限。截图仍在附件区，可以缩短正文后再插入。';
    }
  }
  async function addImages(files, inline = false) {
    if (imageBusy || !$('#log-dialog').open) return;
    const batch = [...files]; if (!batch.length) return;
    if (draftImages.length + batch.length > I.MAX_COUNT) { $('#log-error').textContent = `每条记录最多 ${I.MAX_COUNT} 张截图。`; return; }
    const editor = $('#log-content');
    const originalText = editor.value, position = editor.selectionEnd;
    imageBusy = true; const generation = imageGeneration; renderDraftImages();
    try {
      const prepared = []; for (const file of batch) prepared.push(await I.prepare(file));
      if (generation !== imageGeneration) return;
      if (!diskMode) {
        const oldSize = state.logs.filter(log => log.id !== editingLog).reduce((sum, log) => sum + (log.images || []).reduce((n, image) => n + image.data.length, 0), 0);
        const size = [...draftImages, ...prepared].reduce((sum, image) => sum + image.data.length, oldSize);
        if (size > C.MAX_SCREENSHOT_DATA_LENGTH) throw new Error('全部学习记录的截图已达到总容量上限。请先导出图文笔记归档，再整理旧截图。');
      }
      draftImages.push(...prepared); $('#log-error').textContent = '';
      if (inline) insertImageReferences(prepared, originalText === editor.value ? position : editor.selectionEnd);
    } catch (error) { if (generation === imageGeneration) $('#log-error').textContent = error.message; }
    finally { if (generation === imageGeneration) { imageBusy = false; renderDraftImages(); } }
  }
  function mapLogImages(log, mapText, mapImage) {
    const images = log.images || [];
    const placed = new Set();
    const matches = [...log.content.matchAll(attachmentPattern)];
    const codeRanges = [];
    if (matches.length) {
      const lines = log.content.split('\n');
      const offsets = [0];
      for (const line of lines) offsets.push(offsets[offsets.length - 1] + line.length + 1);
      const code = CourseMarkdown.findFencedBlocks(lines);
      for (const block of [...code, ...CourseMarkdown.findDisplayMathBlocks(lines, code)]) {
        codeRanges.push([offsets[block.start], offsets[block.end]]);
      }
    }
    let end = 0;
    const output = [];
    for (const match of matches) {
      if (codeRanges.some(([start, end]) => match.index >= start && match.index < end)) continue;
      output.push(mapText(log.content.slice(end, match.index)));
      const index = images.findIndex(image => image.id === match[1]);
      if (index !== -1) {
        output.push(mapImage(images[index], index));
        placed.add(index);
      } else {
        output.push(mapText('［截图已移除］'));
      }
      end = match.index + match[0].length;
    }
    output.push(mapText(log.content.slice(end)));
    return { body: output.join(''), remaining: images.flatMap((image, index) => placed.has(index) ? [] : [{ image, index }]) };
  }
  function imagePreviewButton(log, image, index) {
    return `<button type="button" data-image-log="${esc(log.id)}" data-image-index="${index}" aria-label="放大截图 ${index + 1}"><img src="${image.data}" loading="lazy" alt="${esc(image.name)}"><span>截图 ${index + 1} · 点击放大</span></button>`;
  }
  function renderFormula(formula, display) {
    try {
      return window.katex.renderToString(formula, {
        displayMode: display, output: 'mathml', trust: false, strict: 'ignore',
        throwOnError: true, maxExpand: 250, maxSize: 24
      });
    } catch (error) {
      const message = window.katex ? error.message.slice(0, 220) : '公式排版组件尚未加载';
      return `<span class="math-error" title="${esc(message)}">${esc(formula)}</span>`;
    }
  }
  function renderMathPreview() {
    const formula = $('#log-math-input').value.trim();
    const preview = $('#log-math-preview');
    const display = $('#log-math-mode').value === 'display';
    preview.hidden = !formula;
    preview.innerHTML = formula ? renderFormula(formula, display) : '';
  }
  $('#log-math-reference').addEventListener('toggle', event => {
    if (!event.currentTarget.open) return;
    for (const result of event.currentTarget.querySelectorAll('.formula-reference-result')) {
      if (!result.firstElementChild) {
        result.innerHTML = renderFormula(result.previousElementSibling.textContent, false);
      }
    }
  });
  const journalInline = new RegExp([
    /(?<!`)(?<ticks>`+)(?!`)(?<code>.*?)(?<!`)\k<ticks>(?!`)/,
    CourseMarkdown.inlineMathPattern,
    /(?<![\\*])\*\*(?![\s*])(?<bold>[^*]+?)(?<!\s)\*\*(?!\*)/
  ].map(pattern => pattern.source).join('|'), 'g');
  function renderJournalInline(line) {
    let output = '', end = 0;
    for (const match of line.matchAll(journalInline)) {
      const { code, formula, bold } = match.groups;
      output += esc(line.slice(end, match.index));
      if (code !== undefined) output += `<code>${esc(code)}</code>`;
      else if (formula !== undefined) output += renderFormula(formula, false);
      else output += `<strong>${renderJournalInline(bold)}</strong>`;
      end = match.index + match[0].length;
    }
    return output + esc(line.slice(end));
  }
  function renderJournalText(text) {
    return text.split('\n').map(line => /^(?: {4}|\t)/.test(line) ? esc(line) : renderJournalInline(line)).join('\n');
  }
  function findChoiceTables(lines, excludedBlocks) {
    const tables = [];
    if (!excludedBlocks) {
      const code = CourseMarkdown.findFencedBlocks(lines);
      excludedBlocks = [...code, ...CourseMarkdown.findDisplayMathBlocks(lines, code)];
    }
    const excluded = new Map(excludedBlocks.map(block => [block.start, block.end]));
    for (let i = 0; i < lines.length; i++) {
      if (excluded.has(i)) { i = excluded.get(i) - 1; continue; }
      const header = lines[i].match(/^ {0,3}\|\s*(\S.*?)\s*\|\s*是\s*\|\s*否\s*\|\s*$/);
      const hasSeparator = /^ {0,3}\|(?:\s*:?-{3,}:?\s*\|){3}\s*$/.test(lines[i + 1] || '');
      if (!header || !hasSeparator) continue;
      const rows = [];
      let end = i + 2;
      for (; end < lines.length; end++) {
        const row = lines[end].match(/^ {0,3}\|\s*(\S.*?)\s*\|\s*([☑☐])\s*\|\s*([☑☐])\s*\|\s*$/);
        if (!row || (row[2] === '☑' && row[3] === '☑')) break;
        rows.push({ line: end, label: row[1], yes: row[2] === '☑', no: row[3] === '☑' });
      }
      if (rows.length) { tables.push({ start: i, end, label: header[1], rows }); i = end - 1; }
    }
    return tables;
  }
  function renderChoiceTable(table, editable = false) {
    const rows = table.rows.map(row => {
      const cell = (choice, label) => {
        const checked = row[choice];
        const symbol = checked ? '☑' : '☐';
        if (!editable) return `<span aria-label="${checked ? '已选' : '未选'}">${symbol}</span>`;
        return `<button type="button" data-choice-line="${row.line}" data-choice="${choice}" aria-label="${esc(row.label)}：${label}" aria-pressed="${checked}">${symbol}</button>`;
      };
      return `<tr><th scope="row">${renderJournalText(row.label)}</th><td>${cell('yes', '是')}</td><td>${cell('no', '否')}</td></tr>`;
    }).join('');
    return `<div class="log-choice-table"><table><thead><tr><th scope="col">${renderJournalText(table.label)}</th><th scope="col">是</th><th scope="col">否</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  function renderLogChoiceTables() {
    const tables = findChoiceTables($('#log-content').value.split('\n'));
    const preview = $('#log-choice-tables');
    preview.hidden = tables.length === 0;
    preview.innerHTML = tables.length ? '<p class="subtle-help">是／否预览 · 每行点选一项，再点一次可清除</p>' + tables.map(table => renderChoiceTable(table, true)).join('') : '';
  }
  function updateLogChoice(button) {
    const editor = $('#log-content');
    const lines = editor.value.split('\n');
    const line = Number(button.dataset.choiceLine);
    const row = findChoiceTables(lines).flatMap(table => table.rows).find(item => item.line === line);
    if (!row) return;
    const choice = button.dataset.choice;
    const selection = row[choice] ? '' : choice;
    const replacement = `| ${row.label} | ${selection === 'yes' ? '☑' : '☐'} | ${selection === 'no' ? '☑' : '☐'} |`;
    const start = lines.slice(0, line).reduce((offset, previous) => offset + previous.length + 1, 0);
    editor.setRangeText(replacement, start, start + lines[line].length, 'preserve');
    renderLogChoiceTables();
    $(`[data-choice-line="${line}"][data-choice="${choice}"]`)?.focus();
  }
  function renderJournalTable(table) {
    const cell = (tag, text, index) => `<${tag}${tag === 'th' ? ' scope="col"' : ''} class="align-${table.alignment[index]}">${renderJournalText(text)}</${tag}>`;
    const header = table.header.map((text, index) => cell('th', text, index)).join('');
    const body = table.rows.map(row => `<tr>${row.map((text, index) => cell('td', text, index)).join('')}</tr>`).join('');
    return `<div class="journal-table" role="region" aria-label="笔记表格" tabindex="0"><table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  function renderJournalList(list) {
    const tag = list.ordered ? 'ol' : 'ul';
    const start = list.ordered && list.number !== 1 ? ` start="${list.number}"` : '';
    const items = list.items.map(item => `<li>${item.parts.map(part =>
      typeof part === 'string' ? `<span>${renderJournalText(part)}</span>` : renderJournalList(part)
    ).join('')}</li>`).join('');
    return `<${tag} class="journal-list"${start}>${items}</${tag}>`;
  }
  function renderJournalProse(lines) {
    const paragraph = (start, end) => {
      const fragment = lines.slice(start, end).join('\n');
      return fragment.trim() ? `<p class="journal-content">${renderJournalText(fragment).trim()}</p>` : '';
    };
    let output = '', from = 0;
    for (let i = 0; i < lines.length;) {
      const table = CourseMarkdown.readTable(lines, i);
      const list = table ? null : CourseMarkdown.readList(lines, i);
      if (!table && !list) { i++; continue; }
      output += paragraph(from, i) + (table ? renderJournalTable(table) : renderJournalList(list));
      from = i = (table || list).end;
    }
    return output + paragraph(from, lines.length);
  }
  function renderJournalBlocks(text) {
    const lines = text.split('\n');
    let output = '', from = 0;
    const fences = CourseMarkdown.findFencedBlocks(lines);
    const math = CourseMarkdown.findDisplayMathBlocks(lines, fences).map(block => ({
      ...block, html: `<div class="journal-math">${renderFormula(block.formula, true)}</div>`
    }));
    const tables = findChoiceTables(lines, [...fences, ...math]).map(table => ({ ...table, html: renderChoiceTable(table) }));
    const code = fences.filter(block => block.language.toLowerCase() !== 'math').map(block => ({
      ...block,
      html: `<div class="journal-code">${block.language ? `<span class="journal-code-language">${esc(block.language)}</span>` : ''}<pre tabindex="0"><code>${esc(lines.slice(block.start + 1, block.contentEnd).join('\n'))}</code></pre></div>`
    }));
    for (const block of [...tables, ...code, ...math].sort((a, b) => a.start - b.start)) {
      output += renderJournalProse(lines.slice(from, block.start)) + block.html;
      from = block.end;
    }
    return output + renderJournalProse(lines.slice(from));
  }
  function journalContent(log) {
    const { body, remaining } = mapLogImages(log, renderJournalBlocks, (image, index) =>
      `<div class="log-gallery inline-screenshot">${imagePreviewButton(log, image, index)}</div>`);
    if (!remaining.length) return body;
    return `${body}<div class="log-gallery">${remaining.map(({ image, index }) => imagePreviewButton(log, image, index)).join('')}</div>`;
  }
  function previewImage(image) {
    if (!image) return;
    $('#image-full').src = image.data; $('#image-full').alt = image.name; $('#image-title').textContent = image.name;
    $('#image-dialog').showModal();
  }
  function imagePath(log, image, index) {
    const ext = image.data.startsWith('data:image/png;') ? 'png' : image.data.startsWith('data:image/webp;') ? 'webp' : 'jpg';
    return `images/${log.id}-${index + 1}.${ext}`;
  }
  function buildNotes(includeImages, { scope, task, chapterCode }, source) {
    const taskTitle = item => `Task${String(item.number).padStart(2, '0')}：${item.title}`;
    const groups = scope === 'all' ? [...D.tasks, { id: '', title: '自由学习 / 未关联任务' }] : task ? [task] : [{ id: '', title: '自由学习 / 未关联任务' }];
    const logs = exportLogs(source.logs).filter(log => scope === 'all' || (
      log.taskId === (task?.id || '') && (!chapterCode || log.chapterCode === chapterCode)
    ));
    const hasTaskNotes = !chapterCode && groups.some(item => source.tasks[item.id]?.note.trim() || source.tasks[item.id]?.references?.trim());
    if (!logs.length && !hasTaskNotes) {
      toast(chapterCode ? '这个章节还没有日志。可以编辑已有记录并补选关联章节。' : '这个范围还没有笔记或日志。可编辑已有日志的“关联任务”后再导出。', true); return null;
    }
    const title = chapterCode ? `${chapterCode} · ${D.chapters[chapterCode].title}` : task ? taskTitle(task) : scope === 'unassigned' ? '自由学习笔记' : 'Easy Data × AI 学习笔记';
    const notes = [`# ${title}`, '', `导出日期：${C.beijingDay()}（北京时间）`, ''], files = [];
    let imageNumber = 0;
    for (const group of groups) {
      const record = chapterCode ? undefined : source.tasks[group.id];
      const note = record?.note || '', references = record?.references || '', entries = logs.filter(log => log.taskId === group.id);
      if (!note.trim() && !references.trim() && !entries.length) continue;
      if (scope === 'all') notes.push(`## ${group.id ? taskTitle(group) : group.title}`, '');
      if (note.trim()) notes.push(CourseMarkdown.preserveBreaks(note), '');
      for (const log of entries) {
        // Titles are plain text; escape Markdown punctuation so they stay one heading.
        if (log.title?.trim()) notes.push(`${scope === 'all' ? '###' : '##'} ${CourseMarkdown.spaceText(log.title.trim()).replace(/[\\`*_{}\[\]()#+.!<>|~-]/g, '\\$&')}`, '');
        notes.push(`学习日期：${log.date}`, '');
        const exportedImages = new Map();
        const exportImage = (image, index) => {
          if (!includeImages) return '［截图］';
          if (exportedImages.has(index)) return exportedImages.get(index);
          const filename = imagePath(log, image, index);
          files.push({ name: filename, content: I.bytes(image.data) });
          const link = `![学习截图 ${++imageNumber}](${filename})`;
          exportedImages.set(index, link);
          return link;
        };
        const { body, remaining } = mapLogImages({ ...log, content: CourseMarkdown.preserveBreaks(log.content) }, text => text, exportImage);
        notes.push(body, '');
        if (includeImages) {
          for (const { image, index } of remaining) notes.push(exportImage(image, index), '');
        }
      }
      if (references.trim()) notes.push(`${scope === 'all' ? '###' : '##'} 参考来源`, '', CourseMarkdown.preserveBreaks(references), '');
    }
    const filename = task ? `Task${String(task.number).padStart(2, '0')}` : scope === 'unassigned' ? '自由学习' : '全部任务';
    if (includeImages) {
      const tasks = {};
      if (!chapterCode) for (const group of groups) {
        const record = source.tasks[group.id];
        if (record?.note || record?.references) tasks[group.id] = { note: record.note, references: record.references };
      }
      const archive = {
        format: 'rag-learning-notes', version: 1, scope: chapterCode ? scope + ':' + chapterCode : scope, tasks,
        logs: logs.map(log => ({
          ...log, images: (log.images || []).map((image, index) => ({ name: image.name, id: image.id, path: imagePath(log, image, index) }))
        }))
      };
      files.push({ name: 'notes.json', content: JSON.stringify(archive, null, 2) });
    }
    return { text: notes.join('\n'), files, filename: chapterCode ? `${filename}-${chapterCode}` : filename, hasImages: logs.some(log => log.images?.length) };
  }
  async function exportPictureNotes() {
    const scope = exportScope();
    const output = buildNotes(true, scope, await exportSource($('#export-task').value)); if (!output) return;
    output.files.unshift({ name: 'README.md', content: output.text });
    download(I.zip(output.files), `${output.filename}-图文笔记-${C.beijingDay()}.zip`, 'application/zip');
    toast('图文笔记已导出。解压可阅读，原 ZIP 可导入编辑。');
  }
  async function readNotesArchive(file) {
    const files = await I.unzip(file);
    const manifest = files.get('notes.json');
    if (!manifest) throw new Error('这份 ZIP 没有可编辑数据，请使用新版看板导出的图文 ZIP。');
    const archive = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest));
    const { scope } = archive;
    if (archive.format !== 'rag-learning-notes' || archive.version !== 1 ||
        !Array.from($('#export-task').options).some(option => option.value === scope)) {
      throw new Error('这不是本看板的图文笔记。');
    }
    const source = C.initialState();
    const taskIds = Object.keys(archive.tasks);
    for (const taskId of taskIds) {
      if (!Object.hasOwn(source.tasks, taskId) || (scope !== 'all' && scope !== taskId)) throw new Error('任务笔记范围无效。');
      const { note, references } = archive.tasks[taskId];
      if (typeof note !== 'string' || typeof references !== 'string') throw new Error('任务笔记格式无效。');
      Object.assign(source.tasks[taskId], { note, references });
    }
    source.logs = archive.logs.map(log => {
      if (typeof log.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(log.id) || !scopeContains(scope, log)) {
        throw new Error('日志范围或编号无效。');
      }
      return { ...log, images: log.images.map(({ name, id, path }, index) => {
        const base = `images/${log.id}-${index + 1}.`;
        const extension = path.startsWith(base) ? path.slice(base.length) : '';
        const bytes = files.get(path);
        if (!['jpg', 'png', 'webp'].includes(extension) || !bytes?.length || bytes.length > 240000) {
          throw new Error('缺少截图或截图格式无效。');
        }
        return { name, id, data: I.dataUrl(bytes, extension) };
      }) };
    });
    return { scope, taskIds, source: C.validateState(source, { allowLargeImages: diskMode }) };
  }
  async function importNotesArchive(file) {
    try {
      const { scope, taskIds, source } = await readNotesArchive(file);
      if (!window.confirm('导入将合并 ZIP 中的笔记，覆盖同一条记录的旧版本，并保留其他记录。确定导入？')) return;
      const mergeTaskNotes = tasks => {
        for (const id of taskIds) Object.assign(tasks[id], { note: source.tasks[id].note, references: source.tasks[id].references });
      };
      if (diskMode) {
        await queueDisk(async () => {
          const target = scope === 'all' ? journalScope : scope;
          const { logs: _, ...progress } = C.clone(state);
          mergeTaskNotes(progress.tasks);
          progress.updatedAt = new Date().toISOString();
          const url = '/api/merge?scope=' + encodeURIComponent(target);
          applyDiskSnapshot(await diskRequest(url, { progress, logs: source.logs, removed: [], revision: storedRevision }));
          journalScope = target;
          $('#journal-scope').value = target;
          $('#export-task').value = target;
          $('#save-state').textContent = '笔记已导入本地目录';
          $('#storage-warning').hidden = true;
          $('#disk-migration-tip').hidden = true;
        });
      } else {
        const saved = await commit(next => {
          mergeTaskNotes(next.tasks);
          const logs = new Map(next.logs.map(log => [log.id, log]));
          for (const log of source.logs) logs.set(log.id, log);
          next.logs = Array.from(logs.values());
        });
        if (!saved) return;
      }
      switchView('journal');
      refreshNoteSearch();
      toast('图文笔记已导入，可以继续编辑。');
    } catch (error) { toast('导入图文笔记失败：' + error.message, true); }
  }
  async function importBackup(file) {
    if (!file) return;
    if (/\.zip$/i.test(file.name)) return importNotesArchive(file);
    if (!diskMode && file.size > 8 * 1024 * 1024) { toast('备份超过 8 MB，未导入。', true); return; }
    let incoming;
    try {
      const wrapper = JSON.parse(await file.text());
      if (wrapper.format !== 'rag-learning-dashboard' || wrapper.version !== 1) throw new Error('这不是本看板导出的备份文件');
      incoming = C.validateState(wrapper.state, { allowLargeImages: diskMode });
    } catch (error) { toast('导入失败，当前进度未改变：' + error.message, true); return; }
    if (!window.confirm('导入将替换本页的进度、笔记和日志。建议先导出当前备份。确定导入？')) return;
    if (diskMode) {
      try {
        await queueDisk(async () => {
          const { logs, ...progress } = incoming;
          progress.updatedAt = new Date().toISOString();
          const result = await diskRequest('/api/restore', { logs, progress, revision: storedRevision });
          diskIndex = result.index;
          storedRevision = result.revision;
          const recent = sortedLogs(diskIndex)[0];
          if (recent) journalScope = (recent.taskId || 'unassigned') + (recent.chapterCode ? ':' + recent.chapterCode : '');
          state = { ...progress, revision: storedRevision, logs: logs.filter(log => scopeContains(journalScope, log)) };
          $('#journal-scope').value = journalScope;
          $('#export-task').value = journalScope;
          blocked = false;
          $('#storage-warning').hidden = true;
          $('#disk-migration-tip').hidden = true;
          $('#save-state').textContent = '备份已恢复到本地笔记目录';
          render();
          refreshNoteSearch();
          toast('备份已恢复。');
        });
      } catch (error) { toast('无法恢复本地备份：' + error.message, true); }
      return;
    }
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) localStorage.setItem(IMPORT_BACKUP, raw);
      const revision = Math.max(state.revision, incoming.revision, storedRevision) + 1;
      incoming.revision = revision; incoming.updatedAt = new Date().toISOString();
      localStorage.setItem(KEY, JSON.stringify(incoming));
      storedRevision = revision; state = incoming; blocked = false; damagedRaw = '';
      $('#storage-warning').hidden = true; $('#save-state').textContent = '备份已恢复并保存';
      render(); refreshNoteSearch(); toast('备份已恢复。');
    } catch (error) { toast('无法将备份保存到浏览器；当前进度未替换，请检查浏览器存储设置。', true); }
  }
  async function saveTaskDraft() {
    if (!diskMode || !selectedTask) return true;
    const taskId = selectedTask;
    await diskQueue;
    if (taskId !== selectedTask) return false;
    const note = $('#task-note').value, references = $('#task-references').value;
    const record = state.tasks[taskId];
    if (record.note === note && record.references === references) return true;
    return commit(next => Object.assign(next.tasks[taskId], { note, references }));
  }
  function showExportError(error) {
    toast('导出失败：' + error.message, true);
  }
  document.addEventListener('click', async event => {
    const view = event.target.closest('[data-view]'); if (view) { switchView(view.dataset.view); return; }
    const close = event.target.closest('[data-close]');
    if (close) {
      if (close.dataset.close === 'log-dialog' && logSaving) return;
      if (close.dataset.close !== 'task-dialog' || await saveTaskDraft()) {
        $('#' + close.dataset.close).close(); render();
      }
      return;
    }
    const open = event.target.closest('[data-open-task]'); if (open) { openTask(open.dataset.openTask); return; }
    const tab = event.target.closest('[data-filter]'); if (tab) {
      filter = tab.dataset.filter; document.querySelectorAll('[data-filter]').forEach(button => { const selected = button.dataset.filter === filter; button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', selected); }); render(); return;
    }
    if (event.target.closest('[data-action="new-log"]')) { openLog(); return; }
    const imageButton = event.target.closest('[data-image-log]');
    if (imageButton) { const log = findJournalLog(imageButton.dataset.imageLog); previewImage(log?.images?.[Number(imageButton.dataset.imageIndex)]); return; }
    const draftButton = event.target.closest('[data-draft-preview]'); if (draftButton) { previewImage(draftImages[Number(draftButton.dataset.draftPreview)]); return; }
    const placeImage = event.target.closest('[data-place-image]');
    if (placeImage && !imageBusy) { insertImageReferences([draftImages[Number(placeImage.dataset.placeImage)]]); return; }
    const removeImage = event.target.closest('[data-remove-image]');
    if (removeImage && !imageBusy) {
      const [image] = draftImages.splice(Number(removeImage.dataset.removeImage), 1);
      const editor = $('#log-content');
      if (image.id) {
        editor.value = editor.value.replace(attachmentPattern, (marker, id) => id === image.id ? '' : marker);
        renderLogChoiceTables();
      }
      renderDraftImages();
      return;
    }
    const edit = event.target.closest('[data-edit-log]'); if (edit) { openLog(edit.dataset.editLog); return; }
    const remove = event.target.closest('[data-delete-log]'); if (remove) {
      const log = findJournalLog(remove.dataset.deleteLog);
      if (log && window.confirm('删除这条学习记录？这不会改变章节完成状态。') &&
          await commit(next => { next.logs = next.logs.filter(item => item.id !== log.id); }, log)) {
        render(); refreshNoteSearch(); toast('记录已删除。');
      }
      return;
    }
    const button = event.target.closest('button'); if (!button) return;
    if (button.id === 'clear-note-search') {
      const input = $('#note-search-query');
      input.value = '';
      searchNotes('');
      input.focus(); return;
    }
    if (button.dataset.searchPage) {
      const step = button.dataset.searchPage === 'next' ? noteSearchPageSize : -noteSearchPageSize;
      searchNotes(noteSearch.query, Math.max(0, noteSearch.offset + step));
      $('#note-search-form').scrollIntoView({ block: 'nearest' }); return;
    }
    if (button.dataset.searchTask) {
      openTask(button.dataset.searchTask);
      $(button.dataset.searchField === 'note' ? '#task-note' : '#task-references').focus(); return;
    }
    if (button.id === 'bold-log-content') { toggleLogBold(); return; }
    if (button.dataset.choiceLine !== undefined) { updateLogChoice(button); return; }
    if (button.dataset.logBlock) { chooseLogBlock(button.dataset.logBlock); return; }
    if (button.dataset.confirmLogBlock) { insertLogTemplate(button.dataset.confirmLogBlock); return; }
    if (button.id === 'continue-task') { const focus = C.stats(state).focus; if (focus) openTask(focus.id); else switchView('journal'); }
    if (button.id === 'task-start' && selectedTask) { const taskId = selectedTask; if (await commit(next => { next.tasks[taskId].startedAt = new Date().toISOString(); })) { render(); toast('已记录开始学习。'); } }
    if (button.id === 'task-log') { const taskId = selectedTask; if (await saveTaskDraft()) { $('#task-dialog').close(); openLog(null, taskId); } }
    if (button.id === 'reset-deadline' && selectedTask) { const task = D.tasks.find(item => item.id === selectedTask); if (await commit(next => { next.tasks[task.id].deadline = task.deadline; })) { $('#task-deadline').value = task.deadline.slice(0, 16); render(); toast('已恢复原课表日期。'); } }
    if (button.id === 'export-json') exportBackup().catch(showExportError);
    if (button.id === 'export-markdown') exportMarkdown().catch(showExportError);
    if (button.id === 'export-picture-notes') exportPictureNotes().catch(showExportError);
    if (button.id === 'add-log-images' || button.id === 'insert-log-images') {
      const input = $(button.id === 'insert-log-images' ? '#inline-log-image-files' : '#log-image-files');
      input.value = ''; input.click();
    }
    if (button.id === 'import-json') { $('#import-file').value = ''; $('#import-file').click(); }
    if (button.id === 'download-damaged') download(damagedRaw, '学习看板-原始记录.txt', 'text/plain;charset=utf-8');
    if (button.id === 'reload-state') window.location.reload();
    if (button.id === 'reset-damaged' && window.confirm('确认放弃无法读取的记录并重新开始？建议先下载原始记录。')) {
      try { localStorage.setItem(IMPORT_BACKUP, damagedRaw); localStorage.removeItem(KEY); blocked = false; state = C.initialState(); storedRevision = 0; damagedRaw = ''; $('#storage-warning').hidden = true; render(); toast('已重新开始。'); }
      catch (error) { toast('浏览器拒绝保存，请先导出原始记录。', true); }
    }
  });
  document.addEventListener('input', event => {
    if (event.target.id === 'note-search-query' && !event.target.value.trim() && noteSearch.query) searchNotes('');
    if (event.target.id === 'log-content') renderLogChoiceTables();
    if (event.target.id === 'log-math-input' || event.target.id === 'log-math-mode') renderMathPreview();
    const taskId = selectedTask, value = event.target.value;
    if (event.target.id === 'task-note' && taskId) commit(next => { next.tasks[taskId].note = value; });
    if (event.target.id === 'task-references' && taskId) commit(next => { next.tasks[taskId].references = value; });
  });
  document.addEventListener('change', async event => {
    const el = event.target, taskId = selectedTask;
    if (el.id === 'journal-scope') { await openJournalScope(el.value); return; }
    if (el.id === 'log-task') setLogChapter();
    if (el.dataset.chapter && taskId) {
      const record = state.tasks[taskId], checked = el.checked;
      if (record.submittedAt && !el.checked && !window.confirm('取消该学习项会同时取消本地“已打卡”记录，继续？')) { el.checked = true; return; }
      if (!await commit(next => { C.updateChapter(next, taskId, el.dataset.chapter, checked); })) el.checked = record.completed.includes(el.dataset.chapter);
      render();
    }
    if (el.id === 'task-submitted' && taskId) { const checked = el.checked; if (await commit(next => C.setSubmitted(next, taskId, checked))) toast(checked ? '已记录打卡状态。' : '已取消本地打卡记录。'); render(); }
    if (el.id === 'submission-url' && taskId) {
      const value = el.value.trim();
      if (value && !/^https?:\/\//i.test(value)) { el.setCustomValidity('请填写 http:// 或 https:// 链接'); el.reportValidity(); return; }
      el.setCustomValidity(''); if (!await commit(next => { next.tasks[taskId].submissionUrl = value; })) el.value = state.tasks[taskId].submissionUrl;
    }
    if (el.id === 'task-deadline' && taskId) {
      const deadline = el.value + ':00+08:00';
      if (!C.validDeadline(deadline)) { toast('请填写有效的北京时间。', true); el.value = state.tasks[taskId].deadline.slice(0, 16); return; }
      if (await commit(next => { next.tasks[taskId].deadline = deadline; })) { render(); toast('已调整本地截止时间。'); }
    }
    if (el.id === 'import-file') importBackup(el.files[0]);
    if (el.id === 'log-image-files') addImages(el.files);
    if (el.id === 'inline-log-image-files') addImages(el.files, true);
  });
  $('#note-search-form').addEventListener('submit', event => {
    event.preventDefault();
    searchNotes($('#note-search-query').value.trim());
  });
  $('#log-form').addEventListener('submit', async event => {
    event.preventDefault(); const content = $('#log-content').value.trim(), date = $('#log-date').value, minutesText = $('#log-minutes').value;
    const title = $('#log-title').value.trim();
    if (imageBusy || logSaving) return;
    const minutes = minutesText === '' ? 0 : Number(minutesText), taskId = $('#log-task').value;
    const chapterCode = $('#log-chapter').value;
    if (!content || !C.validDay(date) || date > C.beijingDay() || !Number.isInteger(minutes) || minutes < 0 || minutes > 1440) { $('#log-error').textContent = '请填写有效的日期、分钟数和非空学习内容。'; return; }
    if (!editingLog && (diskMode ? diskIndex : state.logs).length >= 3000) { $('#log-error').textContent = '日志已达 3000 条，请先导出归档。'; return; }
    const now = new Date().toISOString();
    const fields = { date, taskId, chapterCode, title, minutes, content, images: C.clone(draftImages), updatedAt: now };
    const logId = editingLog;
    logSaving = true; renderDraftImages();
    const saved = await commit(next => {
      const old = next.logs.find(log => log.id === logId);
      if (old) Object.assign(old, fields);
      else next.logs.push({ id: 'log-' + (globalThis.crypto?.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2)), ...fields, createdAt: now });
    }, logId ? findJournalLog(logId) : null);
    logSaving = false; renderDraftImages();
    if (saved) { $('#log-dialog').close(); render(); refreshNoteSearch(); toast('学习记录已保存。'); }
    else if (diskMode) $('#log-error').textContent = '未保存。草稿仍在这里，请重试或先复制内容。';
  });
  $('#task-dialog').addEventListener('cancel', async event => {
    if (!diskMode) return;
    event.preventDefault();
    if (await saveTaskDraft()) $('#task-dialog').close();
  });
  $('#task-dialog').addEventListener('close', () => { selectedTask = null; render(); });
  $('#log-dialog').addEventListener('keydown', event => {
    if (event.target.id === 'log-content' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'b') {
      event.preventDefault(); toggleLogBold(); return;
    }
    const panel = event.target.closest('.log-format-options');
    if (event.key !== 'Enter' || !panel || event.target.tagName !== 'INPUT') return;
    event.preventDefault();
    insertLogTemplate(panel.querySelector('button').dataset.confirmLogBlock);
  });
  $('#log-dialog').addEventListener('paste', event => {
    const files = [...(event.clipboardData?.items || [])].filter(item => item.kind === 'file' && item.type.startsWith('image/')).map(item => item.getAsFile()).filter(Boolean);
    if (files.length) { event.preventDefault(); addImages(files, event.target.id === 'log-content'); }
  });
  $('#log-dialog').addEventListener('cancel', event => { if (logSaving) event.preventDefault(); });
  $('#log-dialog').addEventListener('close', () => {
    imageGeneration++;
    imageBusy = false;
    draftImages = [];
    renderDraftImages();
  });
  $('#image-dialog').addEventListener('close', () => { $('#image-full').removeAttribute('src'); });
  $('.brand-mark').src = $('#brand-icon').href;
  window.addEventListener('storage', event => {
    if (diskMode || event.key !== KEY) return;
    blocked = true;
    warning('另一个窗口修改了进度。本窗口暂停写入，避免覆盖。请先导出要保留的记录，再刷新查看最新进度。', '<br><button class="button" id="reload-state">刷新读取最新进度</button>');
  });
  $('#export-task').innerHTML = '<option value="all">全部记录</option>' + D.tasks.map(task => {
    const number = `Task${String(task.number).padStart(2, '0')}`;
    const chapterOptions = task.chapters.map(code => `<option value="${task.id}:${esc(code)}">${number} / ${esc(code)} · ${esc(D.chapters[code].title)}</option>`).join('');
    return `<optgroup label="${number} · ${esc(task.title)}"><option value="${task.id}">${number} · 整个任务</option>${chapterOptions}</optgroup>`;
  }).join('') + '<option value="unassigned">自由学习 / 未关联任务</option>';
  $('#journal-scope').innerHTML = $('#export-task').innerHTML;
  $('#journal-scope option[value="all"]').remove();
  if (diskMode) startDiskNotebook();
  else load();
  switchView(['overview', 'journal', 'about'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview');
  setInterval(render, 60000);
})();
