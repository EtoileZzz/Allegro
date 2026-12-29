/* ──────────────────────────────────────────────────────────────
   Allegro · 共享 Markdown 方案 A 增强编辑器（严格 ES5，Whisper / Pocket 共用）
   支持：统一格式条、H1-H3 循环、待办清单、代码块、链接、撤销重做、预览切换、
         智能回车续行/空项退出、Tab/Shift+Tab 缩进、选区符号自动包裹、
         桌面快捷键（Cmd/Ctrl+B/I/E/K/Shift+X）、粘贴 URL 自动成链接、自动增高。
   ────────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  var TOOLS = [
    { k: 'h', label: 'H', title: '循环标题 H1/H2/H3', cycleH: true },
    { k: 'b', label: 'B', title: '加粗 (Cmd/Ctrl+B)', wrap: ['**', '**', '加粗文字'], html: '<b>B</b>' },
    { k: 'i', label: 'I', title: '斜体 (Cmd/Ctrl+I)', wrap: ['*', '*', '斜体'], html: '<i>I</i>' },
    { k: 's', label: 'S', title: '删除线 (Cmd/Ctrl+Shift+X)', wrap: ['~~', '~~', '删除'], html: '<s>S</s>' },
    { k: 'hl', label: '==', title: '高亮', wrap: ['==', '==', '高亮'] },
    { k: 'code', label: '<>', title: '行内代码 (Cmd/Ctrl+E)', wrap: ['`', '`', 'code'] },
    { k: 'fence', label: '```', title: '代码块', fence: true },
    { k: 'q', label: '引用', title: '引用', prefix: '> ' },
    { k: 'ul', label: '•', title: '无序列表', prefix: '- ' },
    { k: 'ol', label: '1.', title: '有序列表', prefix: '1. ' },
    { k: 'todo', label: '☑', title: '待办清单', prefix: '- [ ] ' },
    { k: 'link', label: '链接', title: '链接 (Cmd/Ctrl+K)', wrap: ['[', '](https://)', '链接文字'] },
    { k: 'hr', label: '—', title: '分割线', hr: true }
  ];

  var WRAP_PAIRS = { '*': '*', '`': '`', '~': '~', '(': ')', '[': ']', '"': '"' };

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function toggleTodoAtLine(rawText, lineIdx) {
    var src = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n');
    var lines = src.split('\n');
    var idx = Number(lineIdx);
    if (isNaN(idx) || idx < 0 || idx >= lines.length) { return src; }
    var ln = lines[idx];
    var m = /^(\s*[-*+]\s+)\[([ xX])\](\s*.*)$/.exec(ln);
    if (!m) { return src; }
    var nextMark = (m[2].toLowerCase() === 'x') ? '[ ]' : '[x]';
    lines[idx] = m[1] + nextMark + m[3];
    return lines.join('\n');
  }

  function wrapSel(ta, before, after, placeholder) {
    var v = String(ta.value || '');
    var s = typeof ta.selectionStart === 'number' ? ta.selectionStart : v.length;
    var e = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : v.length;
    var sel = v.slice(s, e);
    var mid = sel || placeholder || '';
    ta.value = v.slice(0, s) + before + mid + after + v.slice(e);
    ta.focus();
    try {
      var pos = s + before.length;
      ta.setSelectionRange(pos, pos + mid.length);
    } catch (err) { }
  }

  function toggleLinePrefix(ta, prefix, cycleH) {
    var v = String(ta.value || '');
    var s = typeof ta.selectionStart === 'number' ? ta.selectionStart : v.length;
    var e = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : v.length;
    var ls = v.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
    var nextNl = v.indexOf('\n', e);
    var le = nextNl < 0 ? v.length : nextNl;
    var lines = v.slice(ls, le).split('\n');
    var allHave = !cycleH && lines.every(function (ln) { return ln.indexOf(prefix) === 0; });
    var updated = lines.map(function (ln) {
      if (cycleH) {
        if (/^###\s+/.test(ln)) { return ln.replace(/^###\s+/, ''); }
        if (/^##\s+/.test(ln)) { return '### ' + ln.replace(/^##\s+/, ''); }
        if (/^#\s+/.test(ln)) { return '## ' + ln.replace(/^#\s+/, ''); }
        return '# ' + ln;
      }
      return allHave ? ln.slice(prefix.length) : (prefix + ln);
    }).join('\n');
    ta.value = v.slice(0, ls) + updated + v.slice(le);
    ta.focus();
    try { ta.setSelectionRange(ls, ls + updated.length); } catch (err) { }
  }

  function insertBlockText(ta, preBody, postBody, innerPlaceholder) {
    var v = String(ta.value || '');
    var s = typeof ta.selectionStart === 'number' ? ta.selectionStart : v.length;
    var e = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : v.length;
    var sel = v.slice(s, e) || innerPlaceholder || '';
    var leadNl = (s > 0 && v.charAt(s - 1) !== '\n') ? '\n' : '';
    var trailNl = (e < v.length && v.charAt(e) !== '\n') ? '\n' : '';
    var ins = leadNl + preBody + sel + postBody + trailNl;
    ta.value = v.slice(0, s) + ins + v.slice(e);
    ta.focus();
    try {
      if (innerPlaceholder || v.slice(s, e)) {
        var pos = s + leadNl.length + preBody.length;
        ta.setSelectionRange(pos, pos + sel.length);
      } else {
        ta.setSelectionRange(s + ins.length, s + ins.length);
      }
    } catch (err) { }
  }

  function attach(opts) {
    opts = opts || {};
    var ta = opts.ta;
    var bar = opts.bar || null;
    var prev = opts.prev || null;
    var renderHtml = typeof opts.renderHtml === 'function' ? opts.renderHtml : null;
    var onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
    var onToast = typeof opts.onToast === 'function' ? opts.onToast : null;
    var showBar = opts.showBar !== false;
    var minH = Number(opts.minHeight) || 120;
    var maxH = Number(opts.maxHeight) || 0;

    if (!ta) { return null; }
    if (typeof ta.__mdEditorCleanup === 'function') {
      try { ta.__mdEditorCleanup(); } catch (e0) { }
    }

    var hist = [{
      v: String(ta.value || ''),
      s: typeof ta.selectionStart === 'number' ? ta.selectionStart : String(ta.value || '').length,
      e: typeof ta.selectionEnd === 'number' ? ta.selectionEnd : String(ta.value || '').length
    }];
    var hIdx = 0;
    var composing = false;

    function pushHist(val) {
      var str = String(val == null ? '' : val);
      var sPos = typeof ta.selectionStart === 'number' ? ta.selectionStart : str.length;
      var ePos = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : str.length;
      if (hist[hIdx] && hist[hIdx].v === str) {
        hist[hIdx].s = sPos;
        hist[hIdx].e = ePos;
        return;
      }
      hist = hist.slice(0, hIdx + 1);
      hist.push({ v: str, s: sPos, e: ePos });
      if (hist.length > 60) { hist.shift(); }
      hIdx = hist.length - 1;
    }

    function applyHistEntry(ent) {
      if (!ent) { return; }
      ta.value = ent.v;
      try {
        if (!ta.hidden) {
          ta.focus();
          ta.setSelectionRange(ent.s, ent.e);
        }
      } catch (err) { }
    }

    function autoGrow() {
      if (!ta || ta.hidden) { return; }
      try {
        ta.style.height = 'auto';
        var sh = ta.scrollHeight || 0;
        var nextH = Math.max(minH, sh);
        if (maxH > 0 && nextH > maxH) {
          ta.style.height = maxH + 'px';
          ta.style.overflowY = 'auto';
        } else {
          ta.style.height = nextH + 'px';
          ta.style.overflowY = 'hidden';
        }
      } catch (err) { }
    }

    function notifyChange() {
      if (!composing) { pushHist(ta.value); }
      autoGrow();
      if (onChange) { onChange(ta.value); }
    }

    function onCompStart() { composing = true; }
    function onCompEnd() {
      composing = false;
      pushHist(ta.value);
      autoGrow();
      if (onChange) { onChange(ta.value); }
    }

    function renderPreview() {
      if (!prev || !renderHtml) { return; }
      var raw = String(ta.value || '');
      var html = raw.trim() ? renderHtml(raw) : '';
      prev.innerHTML = html || '<p class="md-empty-hint" style="opacity:.55">暂无内容</p>';
    }

    function exitPreview() {
      if (!prev || prev.hidden) { return; }
      prev.hidden = true;
      ta.hidden = false;
      if (bar) {
        var pb = bar.querySelector('[data-mdk="preview"]');
        if (pb) { pb.classList.remove('on'); pb.textContent = '预览'; }
      }
      autoGrow();
    }

    function onInput() {
      notifyChange();
    }

    function onKeyDown(e) {
      if (!e || e.isComposing) { return; }
      var mod = !!(e.metaKey || e.ctrlKey);
      var key = String(e.key || '');
      var low = key.toLowerCase();

      if (mod && !e.altKey) {
        if (low === 'b') { e.preventDefault(); wrapSel(ta, '**', '**', '加粗文字'); notifyChange(); return; }
        if (low === 'i') { e.preventDefault(); wrapSel(ta, '*', '*', '斜体'); notifyChange(); return; }
        if (low === 'e') { e.preventDefault(); wrapSel(ta, '`', '`', 'code'); notifyChange(); return; }
        if (low === 'k') { e.preventDefault(); wrapSel(ta, '[', '](https://)', '链接文字'); notifyChange(); return; }
        if (e.shiftKey && low === 'x') { e.preventDefault(); wrapSel(ta, '~~', '~~', '删除'); notifyChange(); return; }
      }

      var s = typeof ta.selectionStart === 'number' ? ta.selectionStart : 0;
      var en = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : 0;

      if (s !== en && !mod && !e.altKey && WRAP_PAIRS[key]) {
        e.preventDefault();
        var op = key;
        var cl = WRAP_PAIRS[key];
        if (op === '~') { op = '~~'; cl = '~~'; }
        var v0 = String(ta.value || '');
        var sel = v0.slice(s, en);
        ta.value = v0.slice(0, s) + op + sel + cl + v0.slice(en);
        try { ta.setSelectionRange(s + op.length, en + op.length); } catch (err) { }
        notifyChange();
        return;
      }

      if (key === 'Tab') {
        e.preventDefault();
        var v1 = String(ta.value || '');
        var ls = v1.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
        var nl = v1.indexOf('\n', en);
        var le = nl < 0 ? v1.length : nl;
        var block = v1.slice(ls, le).split('\n').map(function (ln) {
          return e.shiftKey ? ln.replace(/^  /, '') : ('  ' + ln);
        }).join('\n');
        ta.value = v1.slice(0, ls) + block + v1.slice(le);
        try { ta.setSelectionRange(ls, ls + block.length); } catch (err2) { }
        notifyChange();
        return;
      }

      if (key === 'Enter' && !e.shiftKey && !mod && !e.altKey && s === en) {
        var v2 = String(ta.value || '');
        var lStart = v2.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
        var curLine = v2.slice(lStart, s);
        var mTodo = /^(\s*[-*+]\s+\[[ xX]\]\s+)(.*)$/.exec(curLine);
        var mUl = /^(\s*[-*+]\s+)(.*)$/.exec(curLine);
        var mOl = /^(\s*)(\d+)\.\s+(.*)$/.exec(curLine);
        var mQ = /^(\s*>\s+)(.*)$/.exec(curLine);
        var nextPref = null;
        var clearEmpty = false;
        if (mTodo) {
          if (!mTodo[2].trim()) { clearEmpty = true; }
          else { nextPref = mTodo[1].replace(/\[[ xX]\]/, '[ ]'); }
        } else if (mUl) {
          if (!mUl[2].trim()) { clearEmpty = true; }
          else { nextPref = mUl[1]; }
        } else if (mOl) {
          if (!mOl[3].trim()) { clearEmpty = true; }
          else { nextPref = mOl[1] + (parseInt(mOl[2], 10) + 1) + '. '; }
        } else if (mQ) {
          if (!mQ[2].trim()) { clearEmpty = true; }
          else { nextPref = mQ[1]; }
        }
        if (clearEmpty) {
          e.preventDefault();
          ta.value = v2.slice(0, lStart) + v2.slice(s);
          try { ta.setSelectionRange(lStart, lStart); } catch (err3) { }
          notifyChange();
        } else if (nextPref) {
          e.preventDefault();
          ta.value = v2.slice(0, s) + '\n' + nextPref + v2.slice(s);
          var np = s + 1 + nextPref.length;
          try { ta.setSelectionRange(np, np); } catch (err4) { }
          notifyChange();
        }
      }
    }

    function onPaste(e) {
      var cd = (e && (e.clipboardData || window.clipboardData)) || null;
      if (!cd || (cd.files && cd.files.length)) { return; }
      var s = typeof ta.selectionStart === 'number' ? ta.selectionStart : 0;
      var en = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : 0;
      if (s === en) { return; }
      var pasted = '';
      try { pasted = String(cd.getData('text') || '').trim(); } catch (err) { return; }
      if (!/^https?:\/\/\S+$/i.test(pasted)) { return; }
      e.preventDefault();
      var v = String(ta.value || '');
      var sel = v.slice(s, en);
      var rep = '[' + sel + '](' + pasted + ')';
      ta.value = v.slice(0, s) + rep + v.slice(en);
      try { ta.setSelectionRange(s + rep.length, s + rep.length); } catch (err2) { }
      notifyChange();
      if (onToast) { onToast('已自动包装为 Markdown 链接'); }
    }

    function onPrevClick(e) {
      var t = e.target;
      if (!t || !t.closest) { return; }
      var todoEl = t.closest('[data-md-todo-line]');
      if (!todoEl) { return; }
      e.preventDefault();
      e.stopPropagation();
      var lineIdx = parseInt(todoEl.getAttribute('data-md-todo-line'), 10);
      var nextVal = toggleTodoAtLine(ta.value, lineIdx);
      if (nextVal !== ta.value) {
        ta.value = nextVal;
        notifyChange();
        renderPreview();
      }
    }

    function onBarMouseDown(ev) {
      if (ev.target && ev.target.closest && ev.target.closest('button')) {
        ev.preventDefault();
      }
    }

    function onBarClick(ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-mdk]') : null;
      if (!btn) { return; }
      var k = btn.getAttribute('data-mdk');
      if (k === 'preview') {
        if (!prev) { return; }
        if (prev.hidden) {
          renderPreview();
          ta.hidden = true;
          prev.hidden = false;
          btn.classList.add('on');
          btn.textContent = '返回编辑';
        } else {
          exitPreview();
          ta.focus();
        }
        return;
      }
      if (k === 'undo') {
        if (hIdx > 0) {
          hIdx--;
          applyHistEntry(hist[hIdx]);
          autoGrow();
          if (onChange) { onChange(ta.value); }
          if (prev && !prev.hidden) { renderPreview(); }
        }
        return;
      }
      if (k === 'redo') {
        if (hIdx < hist.length - 1) {
          hIdx++;
          applyHistEntry(hist[hIdx]);
          autoGrow();
          if (onChange) { onChange(ta.value); }
          if (prev && !prev.hidden) { renderPreview(); }
        }
        return;
      }
      exitPreview();
      if (k === 'hr') {
        insertBlockText(ta, '---', '', '');
        notifyChange();
        return;
      }
      if (k === 'fence') {
        insertBlockText(ta, '```\n', '\n```', '// 代码');
        notifyChange();
        return;
      }
      for (var ti = 0; ti < TOOLS.length; ti++) {
        var tool = TOOLS[ti];
        if (tool.k === k) {
          if (tool.cycleH) { toggleLinePrefix(ta, '', true); }
          else if (tool.wrap) { wrapSel(ta, tool.wrap[0], tool.wrap[1], tool.wrap[2]); }
          else if (tool.prefix) { toggleLinePrefix(ta, tool.prefix, false); }
          notifyChange();
          break;
        }
      }
    }

    ta.addEventListener('input', onInput);
    ta.addEventListener('keydown', onKeyDown);
    ta.addEventListener('paste', onPaste);
    ta.addEventListener('compositionstart', onCompStart);
    ta.addEventListener('compositionend', onCompEnd);
    if (prev) {
      prev.hidden = true;
      prev.innerHTML = '';
      prev.addEventListener('click', onPrevClick);
    }
    ta.hidden = false;

    if (bar) {
      if (!showBar) {
        bar.hidden = true;
        bar.innerHTML = '';
      } else {
        bar.hidden = false;
        var html = '<div class="md-bar-tools">' + TOOLS.map(function (t) {
          return '<button type="button" data-mdk="' + t.k + '" title="' + escHtml(t.title) + '">' + (t.html || escHtml(t.label)) + '</button>';
        }).join('');
        html += '<button type="button" class="md-util-btn" data-mdk="undo" title="撤销">↺</button>'
          + '<button type="button" class="md-util-btn" data-mdk="redo" title="重做">↻</button></div>';
        if (prev && renderHtml) {
          html += '<span class="md-bar-sep" aria-hidden="true"></span>'
            + '<button type="button" class="md-prev-btn" data-mdk="preview">预览</button>';
        }
        bar.innerHTML = html;
        bar.addEventListener('mousedown', onBarMouseDown);
        bar.addEventListener('click', onBarClick);
      }
    }

    autoGrow();

    function destroy() {
      ta.removeEventListener('input', onInput);
      ta.removeEventListener('keydown', onKeyDown);
      ta.removeEventListener('paste', onPaste);
      ta.removeEventListener('compositionstart', onCompStart);
      ta.removeEventListener('compositionend', onCompEnd);
      if (prev) { prev.removeEventListener('click', onPrevClick); }
      if (bar) {
        bar.removeEventListener('mousedown', onBarMouseDown);
        bar.removeEventListener('click', onBarClick);
      }
      if (ta.__mdEditorCleanup === destroy) { ta.__mdEditorCleanup = null; }
    }

    ta.__mdEditorCleanup = destroy;
    return {
      syncPreview: renderPreview,
      autoGrow: autoGrow,
      destroy: destroy
    };
  }

  window.AR = window.AR || {};
  AR.MdEditor = {
    attach: attach,
    toggleTodoAtLine: toggleTodoAtLine
  };
})();
