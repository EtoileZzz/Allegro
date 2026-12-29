/* ──────────────────────────────────────────────────────────────
   Allegro · 面板
   导入页（提示词 / Markdown 解析与修正 / JSON 同步）、
   设置页（8 个分类，含布局滑块实时预览）、首次启动引导
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

  var U = null;
  var S = null;
  var lastParsed = null;
  var boundOnce = false;
  var importTarget = '__new__';
  var importWriteMode = 'merge';
  var importTargetUserPicked = false;
  var semFieldDirty = { name: false, start: false, weeks: false };
  var expandedConflicts = {};

  function $(id) { return document.getElementById(id); }
  function el(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }
  function esc(s) { return AR.Util.escapeHtml(s); }

  function whisperSyncResultMessage(res, okText) {
    var m = res && res.media;
    if (m && (m.failedUp > 0 || m.failedDown > 0 || m.error)) {
      var parts = [];
      if (m.failedUp > 0) { parts.push('上传失败 ' + m.failedUp); }
      if (m.failedDown > 0) { parts.push('拉取失败 ' + m.failedDown); }
      if (!parts.length && m.error) { parts.push(m.error); }
      return { partial: true, label: '配图部分失败', msg: '文字已同步，配图同步失败（' + parts.join('，') + '）' };
    }
    if (res && res.unchanged) {
      return { partial: false, label: '已是最新 ✓', msg: '日记已是最新 · 云端 rev ' + (res.rev || 0) };
    }
    return { partial: false, label: '同步完成 ✓', msg: okText };
  }

  /** 所有对外的入口都先调它：保证 U（工具）与 S（状态）已就绪 */
  function ensure() {
    if (!U) { U = AR.Util; }
    S = AR.Store.get();
    return S;
  }

  /* ══════════════════════════ 导入页 ══════════════════════════ */

  function renderImport() {
    ensure();
    if (!(AR.MdParse && AR.ConfigIO && AR.Prompt) && AR.Load && AR.Load.ensureImport) {
      AR.Load.ensureImport().then(function () {
        if (AR.UI.currentView() === 'import') { renderImport(); }
      });
      return;
    }
    $('promptPreview').textContent = AR.Prompt.text;
    $('promptVersion').textContent = '提示词版本 ' + AR.Prompt.version;
    if (!boundOnce) { bindImport(); boundOnce = true; }
    buildPickers();
    refreshImportTargetPicker(!importTargetUserPicked);
    renderMdVisionBar();
    renderManualTab();
  }

  /** 课表导入页：开发者识图接口开启时，提供选图识别直接填入 #mdInput */
  function renderMdVisionBar() {
    var host = $('mdVisionBar');
    if (!host) { return; }
    var on = !!(AR.Vision && AR.Vision.isEnabled && AR.Vision.isEnabled());
    host.hidden = !on;
    host.innerHTML = '';
    if (!on) { return; }
    var row = el('<div class="row gap vis-md-bar" style="margin-bottom:8px;align-items:center">'
      + '<input type="file" accept="image/*" multiple class="vis-md-file" hidden>'
      + '<button class="btn primary" type="button" data-act="pick">选图识别课表</button>'
      + '<span class="muted vis-md-stat"></span>'
      + '</div>');
    var fileInp = row.querySelector('.vis-md-file');
    var pickBtn = row.querySelector('[data-act="pick"]');
    var stat = row.querySelector('.vis-md-stat');
    pickBtn.addEventListener('click', function () {
      if (!AR.Vision.isConfigured()) {
        AR.UI.toast('请先在「设置 → 开发者模式 → AI 接口」填好 API Key 和模型');
        return;
      }
      AR.Bridge.haptic('light', pickBtn);
      fileInp.click();
    });
    fileInp.addEventListener('change', function (e) {
      var list = e.target.files || [];
      var files = [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && /^image\//.test(list[i].type)) { files.push(list[i]); }
      }
      e.target.value = '';
      if (!files.length) { return; }
      pickBtn.disabled = true;
      pickBtn.textContent = '识别中…';
      stat.textContent = '正在读取 ' + files.length + ' 张图片…';
      var jobs = [];
      for (var j = 0; j < files.length; j++) { jobs.push(AR.Vision.prepareImage(files[j])); }
      Promise.all(jobs).then(function (imgs) {
        stat.textContent = '正在识别…';
        return AR.Vision.recognize(imgs, AR.Prompt.text);
      }).then(function (txt) {
        pickBtn.disabled = false;
        pickBtn.textContent = '选图识别课表';
        stat.textContent = '';
        var inp = $('mdInput');
        if (inp) {
          inp.value = txt;
          parseMd();
        }
        AR.Bridge.haptic('medium', pickBtn);
        AR.UI.toast('已识别并填入，请核对后应用');
      }, function (err) {
        pickBtn.disabled = false;
        pickBtn.textContent = '选图识别课表';
        stat.textContent = (err && err.message) ? err.message : '识别失败';
        AR.UI.toast(stat.textContent);
      });
    });
    host.appendChild(row);
  }

  /* ── 手动添加：课程 / 特殊事件 ───────────────────────────── */

  /**
   * 把 HTML 里的 <span class="pick-slot" data-pick="id"> 填成一个自绘下拉。
   * 原生 <select> 在手机上弹的是系统窗口（各家 ROM 长得都不一样），
   * 这里统一换成应用自己的毛玻璃选择器；触发器自带 .value 与 change。
   */
  function fillPick(name, cfg) {
    var slot = document.querySelector('[data-pick="' + name + '"]');
    if (!slot || !AR.UI.pickerTrigger || slot.getAttribute('data-made')) { return $(name); }
    slot.appendChild(AR.UI.pickerTrigger(cfg));
    slot.setAttribute('data-made', '1');
    return $(name);
  }

  /** 构建「导入目标」下拉选项（新建独立学期 + 全部活学期） */
  function buildImportTargetOptions() {
    var cur = AR.Store.currentSemester();
    var list = AR.Store.semesterList ? AR.Store.semesterList() : [];
    var opts = [{ v: '__new__', t: '新建独立学期', sub: '生成新学期并自动切换，不影响已有课表' }];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      var cnt = AR.Store.courseCountOfSemester ? AR.Store.courseCountOfSemester(s.id) : 0;
      var isCur = !!(cur && cur.id === s.id);
      opts.push({
        v: s.id,
        t: (s.name || '未命名学期') + (isCur ? '（当前）' : ''),
        sub: cnt + ' 门课' + (s.startDate ? (' · ' + s.startDate + ' 开学') : '')
      });
    }
    return opts;
  }

  /** 按选中的导入目标刷新表单（新建时清空名称和开学日，已有学期时回填） */
  function applyTargetToForm(targetId) {
    semFieldDirty = { name: false, start: false, weeks: false };
    var nameEl = $('optSemName'), startEl = $('optSemStart'), weeksEl = $('optSemWeeks');
    var modeField = $('impWriteModeField'), warnEl = $('impReplaceWarn');
    var cur = AR.Store.currentSemester();
    if (targetId === '__new__') {
      if (nameEl) { nameEl.value = ''; nameEl.placeholder = '留空按开学日期自动起名'; }
      if (startEl) { startEl.value = ''; if (AR.Pickers && AR.Pickers.sync) { AR.Pickers.sync(startEl); } }
      if (weeksEl) { weeksEl.value = (cur && cur.weekCount) || 20; }
      if (modeField) { modeField.hidden = true; }
      if (warnEl) { warnEl.hidden = true; }
    } else {
      var tSem = AR.Store.semesterById ? AR.Store.semesterById(targetId) : cur;
      if (nameEl) { nameEl.value = (tSem && tSem.name) || ''; nameEl.placeholder = '留空保持原学期名称'; }
      if (startEl) { startEl.value = (tSem && tSem.startDate) || ''; if (AR.Pickers && AR.Pickers.sync) { AR.Pickers.sync(startEl); } }
      if (weeksEl) { weeksEl.value = (tSem && tSem.weekCount) || 20; }
      if (modeField) { modeField.hidden = false; }
      syncWriteModeUI();
    }
  }

  /** 同步写入方式（追加合并 / 覆盖原课表）胶囊与警告条 */
  function syncWriteModeUI() {
    var segWrap = $('impWriteModeSeg');
    if (segWrap) {
      var btns = segWrap.querySelectorAll('[data-imp-mode]');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].getAttribute('data-imp-mode') === importWriteMode);
      }
      if (AR.UI.syncSegPill) { AR.UI.syncSegPill(segWrap, true); }
    }
    var warnEl = $('impReplaceWarn');
    if (warnEl) { warnEl.hidden = (importTarget === '__new__' || importWriteMode !== 'replace'); }
  }

  /** 更新「应用到课表」悬浮按钮的语义文案与样式 */
  function syncApplyMdBtnState() {
    var btn = $('btnApplyMd');
    if (!btn) { return; }
    var p = lastParsed;
    if (!p) {
      btn.disabled = true;
      btn.classList.remove('btn-replace');
      btn.textContent = (importTarget === '__new__') ? '导入到新学期' : '应用到课表';
      return;
    }
    btn.disabled = (p.summary.errors > 0) || (p.rows.length === 0);
    if (p.summary.errors > 0) {
      btn.classList.remove('btn-replace');
      btn.textContent = '还有 ' + p.summary.errors + ' 处待修正';
      return;
    }
    if (importTarget === '__new__') {
      btn.classList.remove('btn-replace');
      btn.textContent = '导入到新学期';
      return;
    }
    var tSem = AR.Store.semesterById ? AR.Store.semesterById(importTarget) : null;
    var sName = (tSem && tSem.name) || '当前学期';
    if (importWriteMode === 'replace') {
      btn.classList.add('btn-replace');
      btn.textContent = '覆盖「' + sName + '」课表';
    } else {
      btn.classList.remove('btn-replace');
      btn.textContent = '追加到「' + sName + '」';
    }
  }

  /** 刷新导入目标选择器；resetDefault=true 时按「当前学期有课则新建、空则填入」选默认值 */
  function refreshImportTargetPicker(resetDefault) {
    var trig = $('optImportTarget');
    var opts = buildImportTargetOptions();
    var cur = AR.Store.currentSemester();
    var stillValid = (importTarget === '__new__');
    if (!stillValid) {
      for (var i = 0; i < opts.length; i++) {
        if (opts[i].v === importTarget) { stillValid = true; break; }
      }
    }
    if (resetDefault || !stillValid) {
      var curCourses = (cur && AR.Store.courseCountOfSemester) ? AR.Store.courseCountOfSemester(cur.id) : 0;
      importTarget = (cur && curCourses === 0) ? cur.id : '__new__';
      importWriteMode = 'merge';
      importTargetUserPicked = false;
      applyTargetToForm(importTarget);
    } else if (importTarget !== '__new__') {
      syncWriteModeUI();
    }
    if (trig && AR.UI.setPickerOptions) {
      AR.UI.setPickerOptions(trig, opts, false);
      AR.UI.setPickerValue(trig, importTarget, true);
    }
    syncApplyMdBtnState();
  }

  /** 导入页 / 手动添加页里那几个固定选项的下拉（只在第一次建，之后复用） */
  function buildPickers() {
    fillPick('optImportTarget', {
      id: 'optImportTarget', value: importTarget, title: '导入到哪个学期',
      sub: '已有学期有课时建议新建独立学期，避免课表混叠',
      options: buildImportTargetOptions(),
      onPick: function (v) {
        importTarget = v || '__new__';
        importTargetUserPicked = true;
        if (importTarget === '__new__') { importWriteMode = 'merge'; }
        applyTargetToForm(importTarget);
        if (($('mdInput') && $('mdInput').value.trim()) || lastParsed) { parseMd(); }
        else { syncApplyMdBtnState(); }
      }
    });
    fillPick('optParity', {
      id: 'optParity', value: 'all', title: '文本没写单双周时按',
      sub: '课表文本里没写周次规则的行，按这里的选择导入',
      options: [{ v: 'all', t: '全周' }, { v: 'odd', t: '单周' }, { v: 'even', t: '双周' }]
    });
    var cur = AR.Store.currentSemester();
    fillPick('manSemester', {
      id: 'manSemester', value: (cur && cur.id) || '', title: '所属学期',
      sub: '选择这门课添加到哪个学期',
      options: [],
      onPick: function () { refreshManualPeriods(); }
    });
    var wdOpts = [];
    for (var w = 1; w <= 7; w++) { wdOpts.push({ v: U.WEEKDAY_NAMES[w], t: U.WEEKDAY_NAMES[w] }); }
    fillPick('manWeekday', { id: 'manWeekday', value: '周一', title: '星期', options: wdOpts });
    fillPick('evType', {
      id: 'evType', value: 'exam', title: '事件类型',
      options: [{ v: 'exam', t: '考试' }, { v: 'lecture', t: '讲座' },
        { v: 'activity', t: '活动' }, { v: 'other', t: '其他' }]
    });
    fillPick('manColor', {
      id: 'manColor', value: '', title: '课程颜色',
      sub: '留「自动分配」就按配色方案和课程类型分色',
      options: [{ v: '', t: '自动分配' }]
    });
  }

  /** 按「手动添加」当前选中的学期刷新节次下拉 */
  function refreshManualPeriods() {
    var manSemEl = $('manSemester');
    var semId = manSemEl ? manSemEl.value : '';
    var sem = (semId && AR.Store.semesterById) ? AR.Store.semesterById(semId) : AR.Store.currentSemester();
    var periods = sem ? AR.Store.periodsOf(sem.id) : [];
    fillPick('manPeriodStart', {
      id: 'manPeriodStart', value: '1', title: '开始节次', options: []
    });
    fillPick('manPeriodEnd', {
      id: 'manPeriodEnd', value: '2', title: '结束节次', options: []
    });
    var startEl = $('manPeriodStart'), endEl = $('manPeriodEnd');
    if (startEl && endEl && AR.UI.setPickerOptions) {
      var pops = [];
      for (var i = 0; i < periods.length; i++) {
        var p = periods[i];
        pops.push({ v: String(p.index), t: '第 ' + p.index + ' 节', sub: p.start + '-' + p.end });
      }
      if (pops.length) {
        var had = !!(startEl.__opts && startEl.__opts.length);
        AR.UI.setPickerOptions(startEl, pops, had);
        AR.UI.setPickerOptions(endEl, pops, had);
        // 默认"第一节 到 第二节"，和以前的下拉一致
        if (!had && pops.length > 1) { AR.UI.setPickerValue(endEl, pops[1].v, true); }
      }
    }
  }

  /** 渲染手动添加页：学期下拉、节次下拉、颜色下拉、已添加事件列表 */
  function renderManualTab() {
    var cur = AR.Store.currentSemester();
    buildPickers();
    var manSemEl = $('manSemester');
    if (manSemEl && AR.UI.setPickerOptions) {
      var sList = AR.Store.semesterList ? AR.Store.semesterList() : [];
      var sOpts = [];
      for (var si = 0; si < sList.length; si++) {
        var sm = sList[si];
        var cnt = AR.Store.courseCountOfSemester ? AR.Store.courseCountOfSemester(sm.id) : 0;
        var isCur = !!(cur && cur.id === sm.id);
        sOpts.push({
          v: sm.id,
          t: (sm.name || '未命名学期') + (isCur ? '（当前）' : ''),
          sub: cnt + ' 门课' + (sm.startDate ? (' · ' + sm.startDate) : '')
        });
      }
      if (sOpts.length) {
        var prevSem = manSemEl.value;
        var keepPrev = false;
        for (var k = 0; k < sOpts.length; k++) { if (sOpts[k].v === prevSem) { keepPrev = true; break; } }
        AR.UI.setPickerOptions(manSemEl, sOpts, false);
        AR.UI.setPickerValue(manSemEl, keepPrev ? prevSem : sOpts[0].v, true);
      }
    }
    refreshManualPeriods();
    var colorEl = $('manColor');
    if (colorEl && AR.UI.setPickerOptions) {
      var pal = AR.Util.PALETTE, cOpts = [{ v: '', t: '自动分配' }];
      for (var c = 0; c < pal.length; c++) { cOpts.push({ v: pal[c].key, t: pal[c].name }); }
      AR.UI.setPickerOptions(colorEl, cOpts, true);
    }
    renderEventList();
  }

  /** 已经添加过的事件（按日期排序，过滤已删除与已归档，可删除） */
  function renderEventList() {
    var box = $('eventList');
    if (!box) { return; }
    var st = AR.Store.get();
    var list = (st.events || []).filter(function (e) { return e && !e.deletedAt && !e.archived; }).sort(function (a, b) {
      return String(a.date).localeCompare(String(b.date));
    });
    box.innerHTML = '';
    if (!list.length) {
      box.appendChild(el('<div class="muted">还没有特殊事件。考试、讲座、活动都可以加在这里，'
        + '它们会在「本周概览」里用专属颜色标出来。</div>'));
      return;
    }
    for (var i = 0; i < list.length; i++) {
      (function (ev) {
        var t = AR.Store.eventType(ev.type);
        var when = ev.date + (ev.start ? (' ' + ev.start + (ev.end ? '-' + ev.end : '')) : '');
        var row = el('<div class="list-item"><span class="code-badge" style="background:' + esc(t.hex || '#5B8DEF')
          + ';color:#fff">' + esc(t.label || '其他') + '</span><span class="msg"><b>' + esc(ev.title) + '</b> · '
          + esc(when) + (ev.place ? (' · ' + esc(ev.place)) : '') + '</span>'
          + '<button class="chip-btn" type="button">删除</button></div>');
        row.querySelector('button').addEventListener('click', function () {
          AR.Store.removeEvent(ev.id);
          try { if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); } } catch (eR) { }
          AR.Bridge.haptic('warn', row);
          renderEventList();
          refreshAll();
          AR.UI.toast('已删除事件');
        });
        box.appendChild(row);
      })(list[i]);
    }
  }

  function cleanPipeField(v) {
    return String(v == null ? '' : v).replace(/[\r\n]+/g, ' ').replace(/[|｜]/g, '/').trim();
  }
  function isValidDateKey(k) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(k || '').trim());
    if (!m) { return false; }
    var y = Number(m[1]), mo = Number(m[2]), dy = Number(m[3]);
    if (mo < 1 || mo > 12 || dy < 1 || dy > 31) { return false; }
    var d = new Date(y, mo - 1, dy);
    return !isNaN(d.getTime()) && d.getFullYear() === y && d.getMonth() === (mo - 1) && d.getDate() === dy;
  }
  function parseStrictHHMM(s) {
    var m = /^(\d{2}):(\d{2})$/.exec(String(s || '').trim());
    if (!m) { return -1; }
    var h = Number(m[1]), mn = Number(m[2]);
    if (h < 0 || h > 23 || mn < 0 || mn > 59) { return -1; }
    return h * 60 + mn;
  }
  function fmtHHMM(tot) {
    var c = Math.max(0, Math.min(23 * 60 + 59, Math.round(tot)));
    var h = Math.floor(c / 60), m = c % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }
  function syncRemindersSafe() {
    try { if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); } } catch (eR) { }
  }
  function currentSemesterParseOpts(sem) {
    var wk = Math.max(1, Math.min(30, Number(sem && sem.weekCount) || 20));
    return {
      weekCount: wk,
      defaultParity: 'all',
      semester: sem ? { name: sem.name || '我的学期', startDate: sem.startDate || '', weekCount: wk } : null
    };
  }

  /** 手动添加一门课：支持选择目标学期，并做既有课程冲突检测与冲突项编辑 */
  function addManualCourse(force) {
    ensure();
    var name = cleanPipeField($('manName').value || '');
    var issues = $('manIssues');
    if (issues) { issues.innerHTML = ''; }
    if (!name) {
      AR.UI.toast('请先填课程名');
      if (issues) { issues.appendChild(el('<div class="issue error"><span class="msg">课程名不能为空</span></div>')); }
      return;
    }
    var start = $('manPeriodStart').value || '1';
    var end = $('manPeriodEnd').value || start;
    if (Number(end) < Number(start)) { var tmp = start; start = end; end = tmp; }
    var manSemId = $('manSemester') ? $('manSemester').value : '';
    var sem = (manSemId && AR.Store.semesterById) ? AR.Store.semesterById(manSemId) : AR.Store.currentSemester();
    var wkCnt = Math.max(1, Math.min(30, Number(sem && sem.weekCount) || 20));
    var lines = ['Allegro 课表 v1', '开学日期：' + ((sem && sem.startDate) || '?'), '总周数：' + wkCnt];
    lines.push([name, $('manWeekday').value || '周一', start + '-' + end,
      cleanPipeField($('manWeeks').value || '全周'), cleanPipeField($('manPlace').value || ''),
      cleanPipeField($('manTeacher').value || ''), cleanPipeField($('manNote').value || ''),
      cleanPipeField($('manColor').value || '')].join('｜'));
    var parseOpts = currentSemesterParseOpts(sem);
    parseOpts.existingState = S;
    parseOpts.targetSemesterId = sem ? sem.id : null;
    parseOpts.checkExistingConflicts = !!(sem && sem.id);
    var parsed = AR.MdParse.parse(lines.join('\n'), parseOpts);
    if (parsed.summary.errors) {
      var shown = 0;
      for (var i = 0; i < parsed.issues.length && shown < 5; i++) {
        if (parsed.issues[i].level === 'error') {
          if (issues) { issues.appendChild(el('<div class="issue error"><span class="code-badge">'
            + parsed.issues[i].code + '</span><span class="msg">' + esc(parsed.issues[i].message) + '</span></div>')); }
          shown++;
        }
      }
      AR.UI.toast('还有 ' + parsed.summary.errors + ' 处需要修正');
      return;
    }
    if (!force && parsed.conflicts && parsed.conflicts.length && issues) {
      for (var ci = 0; ci < parsed.conflicts.length; ci++) {
        (function (cf) {
          var box = el('<div class="issue conflict-card"><div class="issue-head"><span class="code-badge">'
            + esc(cf.code) + '</span><span class="msg">' + esc(cf.message)
            + '</span><span class="issue-actions"></span></div></div>');
          var acts = box.querySelector('.issue-actions');
          if (cf.existingBlockId) {
            var editExBtn = el('<button class="chip-btn" type="button">编辑已有课</button>');
            editExBtn.addEventListener('click', function () {
              openExistingBlockConflictModal(cf.existingBlockId, function () { addManualCourse(false); });
            });
            acts.appendChild(editExBtn);
          }
          issues.appendChild(box);
        })(parsed.conflicts[ci]);
      }
      var actRow = el('<div class="row gap" style="margin-top:4px">'
        + '<button class="chip-btn" type="button" id="btnForceManAdd">忽略冲突仍添加到「'
        + esc((sem && sem.name) || '当前学期') + '」</button></div>');
      actRow.querySelector('#btnForceManAdd').addEventListener('click', function () { addManualCourse(true); });
      issues.appendChild(actRow);
      AR.UI.toast('检测到时间冲突：可修改时段或编辑已有课程');
      return;
    }
    var mode = S.settings.schedule.autoMergeConsecutive === 'never' ? 'never' : 'auto';
    var entities = AR.MdParse.toEntities(parsed, S, {
      mergeMode: mode,
      targetMode: 'merge',
      targetSemesterId: sem ? sem.id : null
    });
    var res = AR.MdParse.applyEntities(entities, S);
    AR.Bridge.haptic('medium', $('btnManualAdd'));
    AR.UI.toast('已添加到「' + ((sem && sem.name) || '当前学期') + '」：' + name);
    if (res && res.periodsAdded) { toastPeriodsAdded(res.periodsAdded); }
    $('manName').value = '';
    $('manPlace').value = '';
    $('manNote').value = '';
    if (issues) { issues.innerHTML = ''; }
    refreshImportTargetPicker(false);
    renderManualTab();
    refreshAll();
  }

  /** 手动添加一个特殊事件 */
  function addManualEvent() {
    var titleEl = $('evTitle'), dateEl = $('evDate'), endDateEl = $('evEndDate');
    var startEl = $('evStart'), endEl = $('evEnd'), placeEl = $('evPlace'), noteEl = $('evNote');
    var title = ((titleEl && titleEl.value) || '').trim();
    var date = ((dateEl && dateEl.value) || '').trim();
    var endDate = ((endDateEl && endDateEl.value) || '').trim();
    var start = ((startEl && startEl.value) || '').trim();
    var end = ((endEl && endEl.value) || '').trim();
    if (!title) { AR.UI.toast('请先填事件标题'); return; }
    if (!date || !isValidDateKey(date)) { AR.UI.toast('请选择有效的开始日期'); return; }
    if (endDate && !isValidDateKey(endDate)) { AR.UI.toast('结束日期格式无效'); return; }
    if (endDate && endDate < date) { AR.UI.toast('结束日期不能早于开始日期'); return; }
    if (!start && end) { AR.UI.toast('填了结束时间，请同时填开始时间'); return; }
    if (start && end && start >= end) { AR.UI.toast('结束时间要晚于开始时间'); return; }
    AR.Store.saveEvent({
      title: title, type: $('evType').value || 'other', date: date,
      endDate: (endDate && endDate > date) ? endDate : '',
      start: start, end: end,
      place: ((placeEl && placeEl.value) || '').trim(), note: ((noteEl && noteEl.value) || '').trim(),
      showOnTimetable: !!start
    });
    syncRemindersSafe();
    AR.Bridge.haptic('medium', $('btnAddEvent'));
    AR.UI.toast('已添加事件：' + title);
    if (titleEl) { titleEl.value = ''; }
    if (endDateEl) { endDateEl.value = ''; if (AR.Pickers && AR.Pickers.sync) { AR.Pickers.sync(endDateEl); } }
    if (startEl) { startEl.value = ''; if (AR.Pickers && AR.Pickers.sync) { AR.Pickers.sync(startEl); } }
    if (endEl) { endEl.value = ''; if (AR.Pickers && AR.Pickers.sync) { AR.Pickers.sync(endEl); } }
    if (placeEl) { placeEl.value = ''; }
    if (noteEl) { noteEl.value = ''; }
    renderEventList();
    refreshAll();
  }

  /**
   * 快速新增（周表长按空白处用）：按当前学期上下文走解析/写入流程（不串读隐藏导入页状态）
   */
  function quickAddCourse(f) {
    ensure();
    var sem = AR.Store.currentSemester();
    var wkCnt = Math.max(1, Math.min(30, Number(sem && sem.weekCount) || 20));
    var p1 = Math.max(1, Number(f.p1) || 1);
    var p2 = Math.max(1, Number(f.p2) || p1);
    if (p2 < p1) { var tmp = p1; p1 = p2; p2 = tmp; }
    var lines = ['Allegro 课表 v1', '开学日期：' + ((sem && sem.startDate) || '?'), '总周数：' + wkCnt];
    lines.push([cleanPipeField(f.name || ''), U.WEEKDAY_NAMES[f.weekday] || '周一', p1 + '-' + p2,
      cleanPipeField(f.weeks || '全周'), cleanPipeField(f.place || ''), cleanPipeField(f.teacher || ''),
      cleanPipeField(f.note || ''), cleanPipeField(f.color || '')].join('｜'));
    var parseOpts = currentSemesterParseOpts(sem) || {};
    parseOpts.existingState = S;
    parseOpts.targetSemesterId = sem ? sem.id : null;
    parseOpts.checkExistingConflicts = true;
    var parsed = AR.MdParse.parse(lines.join('\n'), parseOpts);
    if (!parsed || !parsed.summary || !parsed.summary.courses) {
      return { ok: false, message: '没解析出课程，检查一下课程名' };
    }
    if (parsed.summary && parsed.summary.errors) {
      return { ok: false, message: '还有 ' + parsed.summary.errors + ' 处需要修正' };
    }
    var hasConflict = false;
    var issues = parsed.issues || [];
    for (var ii = 0; ii < issues.length; ii++) {
      if (issues[ii] && issues[ii].code === 'C230') { hasConflict = true; break; }
    }
    var mode = S.settings.schedule.autoMergeConsecutive === 'never' ? 'never' : 'auto';
    var entities = AR.MdParse.toEntities(parsed, S, { mergeMode: mode });
    var res = AR.MdParse.applyEntities(entities, S);
    refreshAll();
    return {
      ok: true,
      periodsAdded: res && res.periodsAdded,
      conflictWarning: hasConflict ? '已添加（注意：与已有课程存在时段冲突）' : ''
    };
  }

  /** 快速新增特殊事件（考试 / 讲座 / 活动） */
  function quickAddEvent(f) {
    ensure();
    var title = f && f.title ? String(f.title).trim() : '';
    var date = f && f.date ? String(f.date).trim() : '';
    var endDate = f && f.endDate ? String(f.endDate).trim() : '';
    var start = f && f.start ? String(f.start).trim() : '';
    var end = f && f.end ? String(f.end).trim() : '';
    if (!title || !date || !isValidDateKey(date)) { return { ok: false, message: '标题和有效日期都要填' }; }
    if (endDate && !isValidDateKey(endDate)) { return { ok: false, message: '结束日期格式无效' }; }
    if (endDate && endDate < date) { return { ok: false, message: '结束日期不能早于开始日期' }; }
    if (!start && end) { return { ok: false, message: '填了结束时间，请同时填开始时间' }; }
    if (start && end && start >= end) { return { ok: false, message: '结束时间要晚于开始时间' }; }
    AR.Store.saveEvent({
      title: title, type: f.type || 'other', date: date,
      endDate: (endDate && endDate > date) ? endDate : '',
      start: start, end: end, place: f.place || '', note: f.note || '',
      showOnTimetable: !!start
    });
    syncRemindersSafe();
    refreshAll();
    return { ok: true };
  }

  function bindImport() {
    tabwires(document.querySelector('#view-import .tabs-panel'));

    $('btnCopyPrompt').addEventListener('click', function () {
      AR.Bridge.haptic('medium', $('btnCopyPrompt'));
      AR.Bridge.copy(AR.Prompt.text);
      // v0.2.2：复制完直接把用户带到下一步（「2 课表文本」），并在那里给一句明确引导
      goToTextStep();
    });
    $('btnSharePrompt').addEventListener('click', function () {
      AR.Bridge.haptic('medium', $('btnSharePrompt'));
      AR.Bridge.share('Allegro 课表整理提示词', AR.Prompt.text);
    });

    var mdInput = $('mdInput');
    var live = AR.Util.debounce(function () { parseMd(); }, 280);
    mdInput.addEventListener('input', live);

    // 改动导入选项（学期 / 总周数 / 默认单双周）时记录手动修改并重新解析
    var semFieldMap = { optSemName: 'name', optSemStart: 'start', optSemWeeks: 'weeks' };
    var optIds = ['optSemName', 'optSemStart', 'optSemWeeks', 'optParity'];
    for (var oi = 0; oi < optIds.length; oi++) {
      (function (id) {
        var optNode = $(id);
        if (!optNode) { return; }
        optNode.addEventListener('change', function () {
          if (semFieldMap[id]) { semFieldDirty[semFieldMap[id]] = true; }
          if (($('mdInput') && $('mdInput').value.trim()) || lastParsed) { parseMd(); }
        });
        if (semFieldMap[id]) {
          optNode.addEventListener('input', function () { semFieldDirty[semFieldMap[id]] = true; });
        }
      })(optIds[oi]);
    }

    // 写入方式分段按钮（追加合并 / 覆盖原课表）
    var modeSegWrap = $('impWriteModeSeg');
    if (modeSegWrap) {
      var mBtns = modeSegWrap.querySelectorAll('[data-imp-mode]');
      for (var mi = 0; mi < mBtns.length; mi++) {
        mBtns[mi].addEventListener('click', function (ev) {
          var m = ev.currentTarget.getAttribute('data-imp-mode') || 'merge';
          if (m === importWriteMode) { return; }
          importWriteMode = m;
          syncWriteModeUI();
          AR.Bridge.haptic('light', ev.currentTarget);
          if (($('mdInput') && $('mdInput').value.trim()) || lastParsed) { parseMd(); }
          else { syncApplyMdBtnState(); }
        });
      }
    }

    $('btnDemoMd').addEventListener('click', function () {
      mdInput.value = AR.MdParse.sample;
      parseMd();
      AR.Bridge.haptic('light', $('btnDemoMd'));
    });
    $('btnClearMd').addEventListener('click', function () {
      mdInput.value = '';
      expandedConflicts = {};
      parseMd();
    });
    $('btnPickMd').addEventListener('click', function () {
      var p = AR.Bridge.importText();
      if (p && typeof p.then === 'function') {
        p.then(function (res) {
          if (typeof res === 'string' && res && res !== 'cancelled' && res !== 'ok') {
            if (/^(文件|读取|无法|导入失败|错误|error)/i.test(res)) {
              AR.UI.toast(res);
            }
          }
        }, function (err) {
          AR.UI.toast('读取文件失败：' + ((err && err.message) || '请重试'));
        });
      }
    });
    $('btnApplyMd').addEventListener('click', applyMd);

    // 手动添加：课程 / 特殊事件
    if ($('btnManualAdd')) {
      $('btnManualAdd').addEventListener('click', function () { addManualCourse(false); });
    }
    if ($('btnAddEvent')) { $('btnAddEvent').addEventListener('click', addManualEvent); }
    if ($('btnImportEvents')) {
      $('btnImportEvents').addEventListener('click', function () {
        AR.Bridge.haptic('light', $('btnImportEvents'));
        if (AR.UI && AR.UI.openEventForm) { AR.UI.openEventForm({ initialMode: 'auto' }); }
      });
    }

    /* 配置文件：整块交给 AR.ConfigIO（见 js/configio.js） */
    $('btnExportJson').addEventListener('click', function () { AR.ConfigIO.exportFile($('btnExportJson')); });
    if ($('btnExportWechat')) {
      $('btnExportWechat').addEventListener('click', function () { AR.ConfigIO.exportToApp($('btnExportWechat')); });
    }
    $('btnImportJson').addEventListener('click', function () { AR.ConfigIO.openFromFile(); });
    if ($('btnImportFromExports')) {
      $('btnImportFromExports').addEventListener('click', function () { AR.ConfigIO.openFromExports($('btnImportFromExports')); });
    }
    $('btnCopyJson').addEventListener('click', function () { AR.ConfigIO.copyText($('btnCopyJson')); });

    // 粘贴完自动解析出预览（写成文本也一样，都在 ConfigIO 里处理）
    var jsonLive = AR.Util.debounce(function () {
      var txt = $('jsonInput').value;
      if (!String(txt || '').trim()) { return; }
      AR.ConfigIO.previewText(txt, '粘贴的配置文本');
    }, 400);
    $('jsonInput').addEventListener('input', jsonLive);
    $('btnApplyJsonText').addEventListener('click', function () {
      var txt = $('jsonInput').value;
      if (!String(txt || '').trim()) { AR.UI.toast('请先粘贴配置文本'); return; }
      AR.Bridge.haptic('light', $('btnApplyJsonText'));
      AR.ConfigIO.previewText(txt, '粘贴的配置文本');
    });
    if ($('btnClearJson')) {
      $('btnClearJson').addEventListener('click', function () {
        $('jsonInput').value = '';
        $('jsonSummary').innerHTML = '';
        $('jsonIssues').innerHTML = '';
        AR.ConfigIO.reset();
      });
    }
    $('btnApplyJson').addEventListener('click', function () { AR.ConfigIO.apply($('btnApplyJson')); });
  }

  /**
   * Tab 绑定。
   * 导入面板里有两组 .segmented：第一行是带序号的「1 提示词 / 2 课表文本」，
   * 第二行是「手动添加 / 配置文件」；它们共用同一套内容区切换逻辑与胶囊动效，
   * 所以这里一次性把面板内所有 .seg[data-tab] 都接上。
   */
  function tabwires(container) {
    var segs = container.querySelectorAll('.seg[data-tab]');
    var groups = container.querySelectorAll('.segmented');
    var subNav = $('importSubNav');
    var subMenu = $('importSubMenu');
    var subBtn = $('btnSubNav');
    var subLabel = $('subNavLabel');

    /** 「手动导入」子菜单：用 requestAnimationFrame 放开显隐，确保 opacity + transform 过渡真正播放 */
    function setSubMenu(open) {
      if (!subNav) { return; }
      if (subMenu && subMenu.__hideTimer) { clearTimeout(subMenu.__hideTimer); subMenu.__hideTimer = null; }
      if (subBtn) { subBtn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
      if (!subMenu) {
        subNav.classList.toggle('open', !!open);
        return;
      }
      if (open) {
        subMenu.hidden = false;
        void subMenu.offsetWidth;
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(function () { if (subNav) { subNav.classList.add('open'); } });
        } else {
          subNav.classList.add('open');
        }
      } else {
        subNav.classList.remove('open');
        subMenu.__hideTimer = setTimeout(function () { subMenu.hidden = true; subMenu.__hideTimer = null; }, 220);
      }
    }

    function showTab(name, fromNode) {
      for (var j = 0; j < segs.length; j++) {
        segs[j].classList.toggle('active', segs[j].getAttribute('data-tab') === name);
      }
      for (var g = 0; g < groups.length; g++) {
        if (AR.UI.syncSegPill) { AR.UI.syncSegPill(groups[g], true); }   // 胶囊滑动 420ms
      }
      var bodies = document.querySelectorAll('[data-tab-body]');
      for (var b = 0; b < bodies.length; b++) {
        bodies[b].hidden = (bodies[b].getAttribute('data-tab-body') !== name);
      }
      // 右下角悬浮按钮：「应用到课表」只在课表文本页出现，「合并导入」只在配置文件页出现
      var fabMd = $('btnApplyMd');
      if (fabMd) { fabMd.hidden = (name !== 'md'); }
      var fabJson = $('btnApplyJson');
      if (fabJson) { fabJson.hidden = (name !== 'json'); }
      if (fromNode) { AR.Bridge.haptic('light', fromNode); }
    }

    for (var i = 0; i < segs.length; i++) {
      segs[i].addEventListener('click', function (ev) {
        var name = ev.currentTarget.getAttribute('data-tab');
        showTab(name, ev.currentTarget);
        // 选中子菜单里的项以后，菜单保持展开，并在按钮上标出当前子页
        if (name === 'manual' || name === 'json') {
          if (subLabel) { subLabel.textContent = (name === 'manual') ? '手动导入 · 手动添加' : '手动导入 · 配置文件'; }
          setSubMenu(true);
        } else if (subLabel) {
          subLabel.textContent = '手动导入';
          setSubMenu(false);
        }
      });
    }
    if (subBtn) {
      subBtn.addEventListener('click', function () {
        var open = !(subNav && subNav.classList.contains('open'));
        setSubMenu(open);
        AR.Bridge.haptic('light', subBtn);
      });
    }
    // 点到面板以外的地方，子菜单自动收起
    document.addEventListener('click', function (ev) {
      if (subNav && !subNav.contains(ev.target)) { setSubMenu(false); }
    });
    showTab('prompt', null);   // 默认停在第一步
  }

  /* ── Markdown 解析与预览 ─────────────────────────────────── */

  function parseMd() {
    ensure();
    var text = $('mdInput').value || '';
    lastParsed = AR.MdParse.parse(text, importOptions());
    // 若文本中携带了学期元数据，同步回尚未被用户手动修改过的表单栏
    var ts = lastParsed && lastParsed.textSemester;
    if (ts) {
      var nameEl = $('optSemName'), startEl = $('optSemStart'), weeksEl = $('optSemWeeks');
      if (ts.name && nameEl && !semFieldDirty.name && !nameEl.value) {
        nameEl.value = ts.name;
      }
      if (ts.startDate && startEl && !semFieldDirty.start && !startEl.value) {
        startEl.value = ts.startDate;
        if (AR.Pickers && AR.Pickers.sync) { AR.Pickers.sync(startEl); }
      }
      if (ts.weekCount && weeksEl && !semFieldDirty.weeks) {
        weeksEl.value = ts.weekCount;
      }
      var curForm = importOptions().semester;
      if (curForm && (curForm.name || curForm.startDate || curForm.weekCount)) {
        lastParsed.semester = {
          name: (curForm.name && String(curForm.name).trim()) || ts.name || '',
          startDate: curForm.startDate || ts.startDate || null,
          weekCount: curForm.weekCount || ts.weekCount || null
        };
      }
    }
    renderMdResult();
  }

  /** 读取导入页的选项：导入目标 + 学期规则 + 默认单双周 + 是否检测既有课冲突 */
  function importOptions() {
    ensure();
    var isNew = (importTarget === '__new__');
    var targetSem = (!isNew && AR.Store.semesterById) ? AR.Store.semesterById(importTarget) : null;
    var cur = AR.Store.currentSemester();
    var refSem = targetSem || cur;
    var startEl = $('optSemStart'), nameEl = $('optSemName');
    var weeksEl = $('optSemWeeks'), parityEl = $('optParity');
    var rawWeeks = (weeksEl && weeksEl.value) ? Number(weeksEl.value) : NaN;
    var validWeeks = (isFinite(rawWeeks) && rawWeeks > 0) ? Math.max(1, Math.min(30, Math.round(rawWeeks))) : null;
    var weeks = validWeeks || ((refSem && refSem.weekCount) || 20);
    return {
      weekCount: weeks,
      defaultParity: parityEl ? parityEl.value : 'all',
      preferFormSemester: true,
      existingState: S,
      targetSemesterId: !isNew ? importTarget : null,
      checkExistingConflicts: (!isNew && importWriteMode === 'merge'),
      semester: {
        name: (nameEl && nameEl.value) ? nameEl.value.trim() : '',
        startDate: (startEl && startEl.value) ? startEl.value.trim() : null,
        weekCount: validWeeks
      }
    };
  }

  function conflictKeyOf(iss) {
    if (!iss) { return ''; }
    var a = iss.rowIndex != null ? iss.rowIndex : '';
    var b = iss.otherRowIndex != null ? iss.otherRowIndex : (iss.existingBlockId || '');
    return [iss.code || '', a, b].join('|');
  }

  /** 构建单条待导入课程行的紧凑内联编辑器（用于冲突卡片内展开） */
  function buildConflictRowEditor(p, rowIndex, tagLabel) {
    var r = p.rows[rowIndex];
    if (!r) { return null; }
    var item = el('<div class="conflict-edit-item">'
      + '<div class="conflict-edit-head">'
      + '<span class="conflict-edit-tag">' + esc(tagLabel) + '</span>'
      + '<button class="chip-btn danger" type="button" data-act="remove">移出此条</button>'
      + '</div>'
      + '<div class="conflict-edit-grid">'
      + '<input class="input input-sm" data-cf="courseName" value="' + esc(r.courseName) + '" placeholder="课程名">'
      + '<span class="pick-slot" data-slot="cfWeekday"></span>'
      + '<input class="input input-sm" data-cf="periodsRaw" value="' + esc(r.periodsRaw) + '" placeholder="节次 1-2">'
      + '<input class="input input-sm" data-cf="weeksRaw" value="' + esc(r.weeksRaw) + '" placeholder="周次 1-16">'
      + '<input class="input input-sm" data-cf="place" value="' + esc(r.place || '') + '" placeholder="地点">'
      + '</div>'
      + '</div>');

    var wslot = item.querySelector('[data-slot="cfWeekday"]');
    if (wslot && AR.UI.pickerTrigger) {
      var wtrig = AR.UI.pickerTrigger({
        value: r.weekday ? String(r.weekday) : '', options: weekdayOptions(r.weekday),
        title: '星期', placeholder: '星期?', cls: 'input-sm', always: true
      });
      wtrig.setAttribute('data-cf', 'weekday');
      wslot.appendChild(wtrig);
    }

    var fields = item.querySelectorAll('[data-cf]');
    for (var f = 0; f < fields.length; f++) {
      fields[f].addEventListener('change', function (ev) {
        var fname = ev.currentTarget.getAttribute('data-cf');
        var val = ev.currentTarget.value;
        if (fname === 'weekday') {
          r.weekday = val ? Number(val) : null;
          r.weekdayRaw = val ? U.WEEKDAY_NAMES[Number(val)] : '';
        } else {
          r[fname] = cleanPipeField(val);
        }
        $('mdInput').value = serializeParsed(p);
        parseMd();
        AR.Bridge.haptic('light', ev.currentTarget);
      });
    }

    item.querySelector('[data-act="remove"]').addEventListener('click', function (ev) {
      p.rows.splice(rowIndex, 1);
      $('mdInput').value = serializeParsed(p);
      parseMd();
      AR.Bridge.haptic('warn', ev.currentTarget);
    });
    return item;
  }

  /** 构建已有课程时段的详情与「编辑已有课」按钮（用于 C230 冲突卡片内） */
  function buildExistingBlockBox(iss) {
    ensure();
    var blk = AR.Store.blockById ? AR.Store.blockById(iss.existingBlockId) : null;
    var crs = AR.Store.courseById ? AR.Store.courseById(iss.existingCourseId) : null;
    var sem = (crs && crs.semesterId && AR.Store.semesterById) ? AR.Store.semesterById(crs.semesterId) : AR.Store.currentSemester();
    var desc = iss.existingCourseName || (crs && crs.name) || '已有课程';
    if (blk) {
      var wName = U.WEEKDAY_NAMES[blk.weekday] || ('周' + blk.weekday);
      var pText = (blk.periodStart === blk.periodEnd) ? ('第' + blk.periodStart + '节') : ('第' + blk.periodStart + '-' + blk.periodEnd + '节');
      var wkText = AR.Store.weeksText ? AR.Store.weeksText(blk, (sem && sem.weekCount) || 20) : '';
      var locText = '';
      if (blk.locationIds && blk.locationIds.length && AR.Store.locationById) {
        var loc = AR.Store.locationById(blk.locationIds[0]);
        if (loc && loc.raw) { locText = ' · ' + loc.raw; }
      }
      desc += '（' + wName + ' ' + pText + (wkText ? (' · ' + wkText) : '') + locText + '）';
    } else {
      desc += '（该时段可能已被修改或删除）';
    }
    var box = el('<div class="conflict-existing-box">'
      + '<span class="conflict-existing-info">已有课：' + esc(desc) + '</span>'
      + '<button class="chip-btn" type="button">编辑已有课</button>'
      + '</div>');
    box.querySelector('button').addEventListener('click', function () {
      openExistingBlockConflictModal(iss.existingBlockId, function () { parseMd(); });
    });
    return box;
  }

  /** 弹窗编辑目标学期里已有课程的一个时段（支持改星期 / 节次 / 周次 / 地点 / 删除并撤销） */
  function openExistingBlockConflictModal(blockId, onDone) {
    ensure();
    var blk = AR.Store.blockById ? AR.Store.blockById(blockId) : null;
    if (!blk) {
      AR.UI.toast('未找到该课程时段，可能已被删除');
      if (onDone) { onDone(); }
      return;
    }
    var crs = AR.Store.courseById ? AR.Store.courseById(blk.courseId) : null;
    var sem = (crs && crs.semesterId && AR.Store.semesterById) ? AR.Store.semesterById(crs.semesterId) : AR.Store.currentSemester();
    var semWeeks = (sem && sem.weekCount) || 20;
    var periods = AR.Store.periodsOf ? AR.Store.periodsOf(sem ? sem.id : null) : [];
    var wdOpts = [];
    for (var w = 1; w <= 7; w++) { wdOpts.push({ v: String(w), t: U.WEEKDAY_NAMES[w] }); }
    var pOpts = [];
    for (var pi = 0; pi < periods.length; pi++) {
      var pr = periods[pi];
      pOpts.push({ v: String(pr.index), t: '第 ' + pr.index + ' 节', sub: (pr.start && pr.end) ? (pr.start + '-' + pr.end) : '' });
    }
    if (!pOpts.length) {
      for (var px = 1; px <= 12; px++) { pOpts.push({ v: String(px), t: '第 ' + px + ' 节' }); }
    }
    var locRaw = '';
    if (blk.locationIds && blk.locationIds.length && AR.Store.locationById) {
      var lObj = AR.Store.locationById(blk.locationIds[0]);
      if (lObj && lObj.raw) { locRaw = lObj.raw; }
    }
    var weeksStr = AR.Store.weeksText ? AR.Store.weeksText(blk, semWeeks) : '全周';

    var body = el('<div>'
      + '<div class="field"><label class="field-label">星期</label><span class="pick-slot" data-slot="exWd"></span></div>'
      + '<div class="field"><label class="field-label">节次</label>'
      + '<div class="row gap" style="align-items:center">'
      + '<span class="pick-slot" data-slot="exPs"></span><span class="muted">到</span><span class="pick-slot" data-slot="exPe"></span>'
      + '</div></div>'
      + '<div class="field"><label class="field-label">周次（全周 / 单周 / 双周 / 1-16）</label>'
      + '<input class="input" id="exBlkWeeks" value="' + esc(weeksStr) + '" placeholder="全周 / 1-16"></div>'
      + '<div class="field"><label class="field-label">地点</label>'
      + '<input class="input" id="exBlkPlace" value="' + esc(locRaw) + '" placeholder="例如：信息楼 305"></div>'
      + '</div>');

    var wdTrig = AR.UI.pickerTrigger({ value: String(blk.weekday || 1), options: wdOpts, title: '星期' });
    var psTrig = AR.UI.pickerTrigger({ value: String(blk.periodStart || 1), options: pOpts, title: '开始节次' });
    var peTrig = AR.UI.pickerTrigger({ value: String(blk.periodEnd || blk.periodStart || 1), options: pOpts, title: '结束节次' });
    body.querySelector('[data-slot="exWd"]').appendChild(wdTrig);
    body.querySelector('[data-slot="exPs"]').appendChild(psTrig);
    body.querySelector('[data-slot="exPe"]').appendChild(peTrig);

    var cname = (crs && crs.name) || '课程';
    AR.UI.openModal({
      title: '编辑已有课：' + cname,
      sub: (sem && sem.name ? (sem.name + ' · ') : '') + '修改后将立即重算冲突',
      body: body,
      actions: [
        {
          label: '删除此时段', kind: 'danger', onClick: function (c) {
            AR.UI.confirmDanger({
              title: '删除「' + cname + '」该每周时段？',
              text: '该每周时段的所有周次都会移入回收站，6 秒内可撤销。',
              okLabel: '确认删除',
              closeParent: true,
              onOk: function () {
                var dr = AR.CourseEdit ? AR.CourseEdit.deleteBlock(blockId) : { ok: !!AR.Store.removeBlock(blockId) };
                refreshImportTargetPicker(false);
                refreshAll();
                if (onDone) { onDone(); }
                if (AR.UI.toastUndo) {
                  AR.UI.toastUndo('已删除「' + cname + '」该时段', '撤销', function () {
                    if (dr && dr.opId && AR.History && AR.History.undoOp) {
                      AR.History.undoOp(dr.opId, { force: true }).then(function () {
                        refreshImportTargetPicker(false);
                        refreshAll();
                        if (onDone) { onDone(); }
                      });
                    } else {
                      AR.Store.restore('blocks', blockId);
                      refreshImportTargetPicker(false);
                      refreshAll();
                      if (onDone) { onDone(); }
                    }
                  }, 6000);
                } else {
                  AR.UI.toast('已删除「' + cname + '」该时段');
                }
              }
            });
          }
        },
        { label: '取消', onClick: function (c) { c(); } },
        {
          label: '保存', kind: 'primary', onClick: function (c) {
            var ps = Number(psTrig.value) || 1;
            var pe = Number(peTrig.value) || ps;
            if (pe < ps) { var tmp = ps; ps = pe; pe = tmp; }
            var wkRaw = String(($('exBlkWeeks') ? $('exBlkWeeks').value : '') || '').trim();
            var pw = AR.Store.parseWeeksText ? AR.Store.parseWeeksText(wkRaw, semWeeks) : { weekMode: 'all', weeks: [] };
            var isStdAllOddEven = /^(全周|每周|全部|all|单周|单数周|单|双周|双数周|双)$/i.test(wkRaw);
            if (!pw || (wkRaw && !isStdAllOddEven && pw.weekMode === 'all')
              || (pw.weekMode === 'custom' && (!pw.weeks || !pw.weeks.length))) {
              AR.UI.toast('周次格式无效，请填如 1-16、单周、双周 或 全周');
              return;
            }
            var placeVal = $('exBlkPlace') ? $('exBlkPlace').value.trim() : '';
            var editRes = null;
            if (AR.CourseEdit && AR.CourseEdit.editBlock) {
              editRes = AR.CourseEdit.editBlock(blockId, {
                weekday: Number(wdTrig.value) || blk.weekday,
                periodStart: ps,
                periodEnd: pe,
                weekMode: pw.weekMode,
                weeks: pw.weeks,
                locationRaw: placeVal
              }, { clearCustomTime: true });
            } else {
              var locObj = (placeVal && AR.Store.ensureLocationByRaw) ? AR.Store.ensureLocationByRaw(placeVal) : null;
              editRes = AR.Store.updateBlock(blockId, {
                weekday: Number(wdTrig.value) || blk.weekday,
                periodStart: ps,
                periodEnd: pe,
                startTime: '',
                endTime: '',
                weekMode: pw.weekMode,
                weeks: pw.weeks,
                locationIds: locObj ? [locObj.id] : []
              });
              syncRemindersSafe();
            }
            if (editRes && editRes.ok === false) {
              AR.UI.toast(editRes.message || '保存失败');
              return;
            }
            c();
            AR.Bridge.haptic('medium', false);
            refreshImportTargetPicker(false);
            refreshAll();
            if (onDone) { onDone(); }
            AR.UI.toast('已更新「' + cname + '」');
          }
        }
      ]
    });
  }

  function renderMdResult() {
    var p = lastParsed;
    var sum = $('mdSummary');
    var issues = $('mdIssues');
    var preview = $('mdPreview');
    var btn = $('btnApplyMd');
    if (!p) {
      if (sum) { sum.innerHTML = ''; }
      if (issues) { issues.innerHTML = ''; }
      if (preview) { preview.innerHTML = ''; }
      syncApplyMdBtnState();
      return;
    }

    var s = p.summary;
    sum.innerHTML = '';
    sum.appendChild(el('<span class="tag">课程 ' + s.courses + ' 行</span>'));
    sum.appendChild(el('<span class="tag">节次 ' + s.periods + ' 条</span>'));
    sum.appendChild(el('<span class="tag">变动 ' + s.overrides + ' 条</span>'));
    if (s.errors) { sum.appendChild(el('<span class="tag danger">阻断错误 ' + s.errors + '</span>')); }
    if (s.warnings) { sum.appendChild(el('<span class="tag warn">警告 ' + s.warnings + '</span>')); }
    if (s.conflicts) { sum.appendChild(el('<span class="tag danger">冲突 ' + s.conflicts + '</span>')); }

    // 收集所有涉及冲突的 rowIndex，给下方「逐条检查」标出样式
    var conflictRowSet = {};
    for (var ci = 0; ci < (p.conflicts || []).length; ci++) {
      var cf0 = p.conflicts[ci];
      if (cf0.rowIndex != null) { conflictRowSet[cf0.rowIndex] = true; }
      if (cf0.otherRowIndex != null) { conflictRowSet[cf0.otherRowIndex] = true; }
    }

    issues.innerHTML = '';
    var mdRawText = ($('mdInput') && $('mdInput').value) || '';
    if (AR.EventImport && AR.EventImport.looksLikeEventText && AR.EventImport.looksLikeEventText(mdRawText) && p.rows.length === 0) {
      var jumpCard = el('<div class="issue info evimp-course-warn">'
        + '<span class="msg">这段看起来像日程文本，要转去「批量添加日程」吗？</span>'
        + '<button class="chip-btn active" type="button">转去添加日程</button>'
        + '</div>');
      jumpCard.querySelector('button').addEventListener('click', function () {
        if (AR.UI && AR.UI.openEventForm) {
          AR.UI.openEventForm({ initialMode: 'auto', initialText: mdRawText });
        }
      });
      issues.appendChild(jumpCard);
    }
    var shown = 0;
    for (var i = 0; i < p.issues.length && shown < 40; i++) {
      (function (iss) {
        var isConflict = (iss.code === 'C200' || iss.code === 'C220' || iss.code === 'C221' || iss.code === 'C230');
        var cls = iss.level === 'error' ? 'error' : (iss.level === 'conflict' ? 'error' : (iss.level === 'info' ? 'info' : ''));
        if (!isConflict) {
          issues.appendChild(el('<div class="issue ' + cls + '"><span class="code-badge">' + esc(iss.code)
            + '</span><span class="msg">' + esc(iss.message) + '</span></div>'));
          return;
        }
        var ckey = conflictKeyOf(iss);
        var isOpen = !!expandedConflicts[ckey];
        var card = el('<div class="issue conflict-card ' + cls + '">'
          + '<div class="issue-head">'
          + '<span class="code-badge">' + esc(iss.code) + '</span>'
          + '<span class="msg">' + esc(iss.message) + '</span>'
          + '<span class="issue-actions">'
          + '<button class="chip-btn" type="button" data-act="toggle">' + (isOpen ? '收起' : '编辑冲突') + '</button>'
          + '</span></div></div>');
        var actionsEl = card.querySelector('.issue-actions');
        if (iss.existingBlockId) {
          var editExBtn = el('<button class="chip-btn" type="button">编辑已有课</button>');
          editExBtn.addEventListener('click', function () {
            openExistingBlockConflictModal(iss.existingBlockId, function () { parseMd(); });
          });
          actionsEl.appendChild(editExBtn);
        }
        var editorBox = el('<div class="conflict-editor" hidden></div>');
        editorBox.hidden = !isOpen;
        if (iss.otherRowIndex != null && p.rows[iss.otherRowIndex]) {
          var edA = buildConflictRowEditor(p, iss.otherRowIndex, '本次导入 · 第 ' + (iss.otherRowIndex + 1) + ' 条');
          if (edA) { editorBox.appendChild(edA); }
        }
        if (iss.rowIndex != null && p.rows[iss.rowIndex]) {
          var lblB = (iss.otherRowIndex != null) ? ('本次导入 · 第 ' + (iss.rowIndex + 1) + ' 条') : '本次导入的新课';
          var edB = buildConflictRowEditor(p, iss.rowIndex, lblB);
          if (edB) { editorBox.appendChild(edB); }
        }
        if (iss.existingBlockId) {
          editorBox.appendChild(buildExistingBlockBox(iss));
        }
        card.appendChild(editorBox);

        var toggleBtn = card.querySelector('[data-act="toggle"]');
        toggleBtn.addEventListener('click', function () {
          expandedConflicts[ckey] = !expandedConflicts[ckey];
          editorBox.hidden = !expandedConflicts[ckey];
          toggleBtn.textContent = expandedConflicts[ckey] ? '收起' : '编辑冲突';
          AR.Bridge.haptic('light', toggleBtn);
        });
        issues.appendChild(card);
      })(p.issues[i]);
      shown++;
    }

    // 可修正行：把每行课程做成内联编辑（冲突行和错误行均带标记）
    preview.innerHTML = '';
    if (p.rows.length) {
      var fixed = el('<div class="panel" style="margin-top:12px"><div class="panel-head">'
        + '<h2 class="panel-title">逐条检查</h2><span class="muted">有红点需修正，橙色标记为冲突行</span></div></div>');
      var listWrap = el('<div></div>');
      for (var r = 0; r < p.rows.length; r++) {
        listWrap.appendChild(fixRow(p, r, !!conflictRowSet[r]));
      }
      fixed.appendChild(listWrap);
      preview.appendChild(fixed);
    }

    syncApplyMdBtnState();
  }

  function fixRow(p, index, isConflict) {
    var r = p.rows[index];
    var bad = false;
    for (var i = 0; i < r.issues.length; i++) { if (r.issues[i].level === 'error') { bad = true; } }
    var row = el('<div class="fix-row' + (isConflict && !bad ? ' is-conflict' : '') + '">'
      + '<input class="input input-sm" data-f="courseName" value="' + esc(r.courseName) + '" placeholder="课程名">'
      + '<span class="pick-slot" data-slot="fixWeekday"></span>'
      + '<input class="input input-sm" data-f="periodsRaw" value="' + esc(r.periodsRaw) + '" placeholder="节次 1-2">'
      + '<input class="input input-sm" data-f="weeksRaw" value="' + esc(r.weeksRaw) + '" placeholder="周次 1-16">'
      + '<input class="input input-sm" data-f="place" value="' + esc(r.place || '') + '" placeholder="地点">'
      + '<button class="chip-btn" type="button" data-act="rmRow">移出</button>'
      + '</div>');
    // 星期也用自绘下拉（原生 select 在手机上弹的是系统窗口，和应用不搭）
    var wslot = row.querySelector('[data-slot="fixWeekday"]');
    if (wslot && AR.UI.pickerTrigger) {
      var wopts = weekdayOptions(r.weekday);
      var wtrig = AR.UI.pickerTrigger({
        value: r.weekday ? String(r.weekday) : '', options: wopts,
        title: '星期', placeholder: '星期?', cls: 'input-sm', always: true
      });
      wtrig.setAttribute('data-f', 'weekday');
      wslot.appendChild(wtrig);
    }
    if (bad) { row.style.borderLeft = '3px solid var(--danger)'; row.style.paddingLeft = '8px'; }
    var fields = row.querySelectorAll('[data-f]');
    for (var f = 0; f < fields.length; f++) {
      fields[f].addEventListener('change', function (ev) {
        var name = ev.currentTarget.getAttribute('data-f');
        var val = ev.currentTarget.value;
        if (name === 'weekday') {
          r.weekday = val ? Number(val) : null;
          r.weekdayRaw = val ? U.WEEKDAY_NAMES[Number(val)] : '';
        } else {
          r[name] = cleanPipeField(val);
        }
        // 用「当前解析结果」重建 Markdown，再重新解析（文本始终是唯一真源）
        $('mdInput').value = serializeParsed(p);
        parseMd();
        AR.Bridge.haptic('light', ev.currentTarget);
      });
    }
    var rmBtn = row.querySelector('[data-act="rmRow"]');
    if (rmBtn) {
      rmBtn.addEventListener('click', function (ev) {
        p.rows.splice(index, 1);
        $('mdInput').value = serializeParsed(p);
        parseMd();
        AR.Bridge.haptic('warn', ev.currentTarget);
      });
    }
    return row;
  }

  /** 星期选项（自绘下拉用）：第一项是"星期?"，对应值缺失 */
  function weekdayOptions(current) {
    var out = [{ v: '', t: '星期?' }];
    for (var i = 1; i <= 7; i++) { out.push({ v: String(i), t: U.WEEKDAY_NAMES[i] }); }
    return out;
  }

  /** 把解析结果重新序列化成 MD-1 文本（修正字段后回写用） */
  function serializeParsed(p) {
    var lines = ['# Allegro 课表导入', '', '<!-- abbeyroad-import: v1 -->', ''];
    lines.push('## 学期');
    lines.push('| 学期名称 | 开始日期 | 总周数 |');
    lines.push('| --- | --- | --- |');
    lines.push('| ' + ((p.semester && p.semester.name) || '') + ' | '
      + ((p.semester && p.semester.startDate) || '') + ' | '
      + ((p.semester && p.semester.weekCount) || '') + ' |');
    // 原文本没带节次表时保持留空，避免内联改字段后误注入默认节次表冲掉继承/保留作息
    if (p.periods && p.periods.length) {
      lines.push('');
      lines.push('## 节次表');
      lines.push('| 节次 | 开始时间 | 结束时间 |');
      lines.push('| --- | --- | --- |');
      for (var i = 0; i < p.periods.length; i++) {
        lines.push('| ' + p.periods[i].index + ' | ' + p.periods[i].start + ' | ' + p.periods[i].end + ' |');
      }
    }
    lines.push('');
    lines.push('## 课程');
    var hasRowColor = false;
    for (var rc = 0; rc < p.rows.length; rc++) {
      if (p.rows[rc] && p.rows[rc].color) { hasRowColor = true; break; }
    }
    if (hasRowColor) {
      lines.push('| 课程名 | 老师 | 地点 | 星期 | 节次 | 周次 | 单双周 | 备注 | 颜色 |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    } else {
      lines.push('| 课程名 | 老师 | 地点 | 星期 | 节次 | 周次 | 单双周 | 备注 |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    }
    for (var r = 0; r < p.rows.length; r++) {
      var row = p.rows[r];
      var cols = [cleanPipeField(row.courseName), cleanPipeField(row.teachersRaw), cleanPipeField(row.place),
        row.weekday ? U.WEEKDAY_NAMES[row.weekday] : cleanPipeField(row.weekdayRaw || ''),
        cleanPipeField(row.periodsRaw), cleanPipeField(row.weeksRaw), cleanPipeField(row.parityRaw || '全周'), cleanPipeField(row.note || '-')];
      if (hasRowColor) { cols.push(cleanPipeField(row.color || '-')); }
      lines.push('| ' + cols.join(' | ') + ' |');
    }
    lines.push('');
    lines.push('## 调课与停课');
    lines.push('| 课程名 | 日期 | 类型 | 新星期 | 新节次 | 新地点 | 原因/备注 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (var o = 0; o < p.overrides.length; o++) {
      var ov = p.overrides[o];
      lines.push('| ' + [ov.courseName, ov.date || ov.dateRaw, typeLabel(ov.type) || ov.typeRaw,
        ov.weekday ? U.WEEKDAY_NAMES[ov.weekday] : '-',
        ov.periodsRaw || '-', ov.place || '-', ov.reason || '-'].join(' | ') + ' |');
    }
    if (p.events && p.events.length) {
      lines.push('');
      var evLabelMap = { exam: '考试', lecture: '讲座', activity: '活动', other: '事件' };
      for (var ei = 0; ei < p.events.length; ei++) {
        var ev = p.events[ei];
        var tStr = ev.start ? (ev.end ? (ev.start + '-' + ev.end) : ev.start) : '-';
        lines.push([evLabelMap[ev.type] || '事件', ev.title, ev.date, tStr, ev.place || '-', ev.note || '-'].join('｜'));
      }
    }
    return lines.join('\n');
  }

  function typeLabel(t) {
    return t === 'move' ? '调课' : (t === 'cancel' ? '停课' : (t === 'makeup' ? '补课' : (t === 'room' ? '换教室' : (t === 'time' ? '换时间' : (t === 'add' ? '加课' : '')))));
  }

  /* ── 应用 Markdown 导入 ──────────────────────────────────── */

  function executeApplyMd() {
    ensure();
    var p = lastParsed;
    if (!p || p.summary.errors > 0) { return; }
    var isNew = (importTarget === '__new__');
    var targetMode = isNew ? 'new' : importWriteMode;
    if (targetMode === 'replace' && AR.History && AR.History.recordCheckpoint) {
      AR.History.recordCheckpoint('覆盖导入课表前备份');
    }
    var cur = AR.Store.currentSemester();
    var mode = S.settings.schedule.autoMergeConsecutive === 'never' ? 'never' : 'auto';
    var entities = AR.MdParse.toEntities(p, S, {
      mergeMode: mode,
      targetMode: targetMode,
      targetSemesterId: isNew ? null : importTarget,
      clonePeriodsFromSemesterId: cur ? cur.id : null
    });
    var res = AR.MdParse.applyEntities(entities, S);
    AR.Bridge.haptic('medium', $('btnApplyMd'));

    var destSemId = (res && res.semesterId) || entities.targetSemesterId;
    var destSem = (destSemId && AR.Store.semesterById) ? AR.Store.semesterById(destSemId) : AR.Store.currentSemester();
    var destName = (destSem && destSem.name) || (entities.semester && entities.semester.name) || '当前学期';
    var msg;
    if (targetMode === 'new') {
      msg = '已新建学期「' + destName + '」：导入课程 ' + entities.courses.length + ' 门、时段 ' + entities.blocks.length + ' 条';
    } else if (targetMode === 'replace') {
      msg = '已覆盖「' + destName + '」：课程 ' + entities.courses.length + ' 门、时段 ' + entities.blocks.length + ' 条';
    } else {
      msg = '已追加到「' + destName + '」：课程 ' + entities.courses.length + ' 门、时段 ' + entities.blocks.length + ' 条';
    }
    if (entities.mergedCount) { msg += '，自动合并 ' + entities.mergedCount + ' 组连堂'; }

    if (targetMode === 'replace' && res && res.undoToken && AR.UI.toastUndo) {
      var token = res.undoToken;
      AR.UI.toastUndo(msg, '撤销覆盖', function () {
        var ur = AR.MdParse && AR.MdParse.undoReplace ? AR.MdParse.undoReplace(token, AR.Store.get()) : null;
        if (ur === false || (ur && ur.ok === false)) { AR.UI.toast((ur && ur.message) || '撤销覆盖失败'); return; }
        syncRemindersSafe();
        refreshImportTargetPicker(false);
        renderManualTab();
        refreshAll();
      }, 8000);
    } else {
      AR.UI.toast(msg);
    }
    if (res && res.periodsAdded) { toastPeriodsAdded(res.periodsAdded); }

    // 导入成功后自动清空输入区与解析结果，并按最新学期列表重置导入目标
    $('mdInput').value = '';
    lastParsed = null;
    expandedConflicts = {};
    importTargetUserPicked = false;
    refreshImportTargetPicker(true);
    renderMdResult();
    renderManualTab();
    refreshAll();

    // 仅当目标学期仍缺少开学日期（或没有任何作息记录）时才提示补全，避免无谓打断
    var missingStart = !(destSem && destSem.startDate);
    var missingPeriods = destSemId ? !(AR.Store.periodsOf(destSemId) || []).length : false;
    var needSetup = missingStart || missingPeriods;
    var tips = (entities.suggestions && entities.suggestions.length) ? entities.suggestions : null;
    if (needSetup && targetMode !== 'replace') { openSemesterSetup(tips, destSemId); }
    else if (tips) { openConsecutiveTips(tips); }
  }

  function applyMd() {
    ensure();
    var p = lastParsed;
    if (!p || p.summary.errors > 0) { return; }
    if (importTarget !== '__new__' && importWriteMode === 'replace') {
      var tSem = AR.Store.semesterById ? AR.Store.semesterById(importTarget) : null;
      var sName = (tSem && tSem.name) || '当前学期';
      var oldCourseCount = (tSem && AR.Store.courseCountOfSemester) ? AR.Store.courseCountOfSemester(tSem.id) : 0;
      if (AR.UI.confirmDanger) {
        AR.UI.confirmDanger({
          title: '覆盖「' + sName + '」课表？',
          sub: '共 ' + oldCourseCount + ' 门已有课程将被替换',
          text: '将移除该学期原有的课程、上课时段和调课记录；该学期的作业记录、特殊事件和原节次表（除非新文本自带节次）都会保留。覆盖完成后 8 秒内支持一键撤销，之后也可从回收站找回。',
          okLabel: '确认覆盖',
          onOk: function () { executeApplyMd(); }
        });
        return;
      }
    }
    executeApplyMd();
  }

  /** 连堂建议（部分匹配）—— 独立弹窗：只在"不需要补学期/节次"时单独出现 */
  function openConsecutiveTips(list) {
    AR.UI.openModal({
      title: '连堂课建议',
      sub: '共 ' + list.length + ' 组',
      body: consecutiveTipsHtml(list),
      actions: [{ label: '知道了', kind: 'primary', onClick: function (c) { c(); } }]
    });
  }

  /** 连堂建议的正文（并入学期弹窗时也复用这一份） */
  function consecutiveTipsHtml(list) {
    var html = '<p class="panel-sub">下面是「相邻节次但周次不同」的组合，确认后可合并为连堂课。</p>';
    for (var i = 0; i < list.length; i++) {
      html += '<div class="list-item"><span class="msg">' + esc(list[i].message) + '</span></div>';
    }
    return html;
  }

  /**
   * 学期与节次设置（导入后弹出；对应 Q4 的决定）。
   * tips 有值时，把「连堂课建议」作为同一张卡的第二部分附在下方 —— 见 applyMd
   * 上方关于单卡槽弹窗的说明（不能连开两个 modal）。
   */
  function openSemesterSetup(tips, targetSemId) {
    ensure();
    var sem = (targetSemId && AR.Store.semesterById) ? AR.Store.semesterById(targetSemId) : AR.Store.currentSemester();
    var periods = sem ? AR.Store.periodsOf(sem.id) : [];
    var body = el('<div></div>');
    body.appendChild(el('<div class="field"><label class="field-label">学期名称</label>'
      + '<input class="input" id="setSemName" value="' + esc(sem.name) + '"></div>'));
    body.appendChild(el('<div class="field"><label class="field-label">开学第一周周一（决定"当前第几周"）</label>'
      + '<input class="input" id="setSemStart" type="date" value="' + esc(sem.startDate) + '"></div>'));
    body.appendChild(el('<div class="field"><label class="field-label">总周数</label>'
      + '<input class="input" id="setSemWeeks" type="number" min="1" max="30" value="' + (sem.weekCount || 20) + '"></div>'));
    var pbox = el('<div class="field"><label class="field-label">节次作息（可稍后在设置里改）</label>'
      + '<div class="period-grid">'
      + '<div class="ph">节次</div><div class="ph">开始</div><div class="ph">结束</div><div></div>'
      + '</div><div id="periodRows"></div></div>');
    body.appendChild(pbox);
    var rows = pbox.querySelector('#periodRows');
    for (var i = 0; i < periods.length; i++) {
      var p = periods[i];
      rows.appendChild(el('<div class="period-grid" data-period="' + p.id + '" style="margin-top:6px">'
        + '<div class="muted">第 ' + p.index + ' 节</div>'
        + '<input class="input input-sm" data-f="start" value="' + esc(p.start) + '">'
        + '<input class="input input-sm" data-f="end" value="' + esc(p.end) + '">'
        + '<div></div></div>'));
    }
    // 连堂建议并入同一张卡（不能另开弹窗：openModal 是单卡槽，会顶掉本弹窗）
    if (tips && tips.length) {
      body.appendChild(el('<div class="set-tips" style="margin-top:16px">'
        + '<label class="field-label">连堂课建议（' + tips.length + ' 组，确认后可合并）</label>'
        + consecutiveTipsHtml(tips) + '</div>'));
    }
    AR.UI.openModal({
      title: '学期与节次设置',
      sub: '导入完成，确认这两项后「当前第几周」和上课时间才准确'
        + (tips && tips.length ? ' · 下方另附 ' + tips.length + ' 组连堂课建议' : ''),
      body: body,
      actions: [
        { label: '稍后设置', onClick: function (c) { c(); } },
        {
          label: '保存', kind: 'primary', onClick: function (c) {
            var s = AR.Store.get();
            var semX = (sem && sem.id && AR.Store.semesterById) ? AR.Store.semesterById(sem.id) : AR.Store.currentSemester();
            if (!semX) { AR.UI.toast('找不到对应学期'); return; }
            var nmEl = body.querySelector('#setSemName');
            var stEl = body.querySelector('#setSemStart');
            var wkEl = body.querySelector('#setSemWeeks');
            var nextNm = nmEl ? String(nmEl.value || '').trim() : semX.name;
            if (!nextNm) { AR.UI.toast('学期名称不能为空'); return; }
            var nextSt = stEl ? String(stEl.value || '').trim() : semX.startDate;
            if (nextSt && !isValidDateKey(nextSt)) { AR.UI.toast('开学日期格式无效'); return; }
            var rawWkX = wkEl ? Number(wkEl.value) : NaN;
            if (!isFinite(rawWkX) || rawWkX < 1 || rawWkX > 30) {
              AR.UI.toast('总周数请填写 1 到 30 之间的整数');
              return;
            }
            var rowNodes = body.querySelectorAll('[data-period]');
            var periodEdits = [];
            for (var i2 = 0; i2 < rowNodes.length; i2++) {
              var pid = rowNodes[i2].getAttribute('data-period');
              var st = String(rowNodes[i2].querySelector('[data-f="start"]').value || '').trim();
              var en = String(rowNodes[i2].querySelector('[data-f="end"]').value || '').trim();
              var stMin = parseStrictHHMM(st);
              var enMin = parseStrictHHMM(en);
              if (stMin < 0 || enMin < 0) {
                AR.UI.toast('节次时间格式需为 HH:MM（00:00–23:59）');
                return;
              }
              if (stMin >= enMin) {
                AR.UI.toast('每节课结束时间须晚于开始时间');
                return;
              }
              periodEdits.push({ id: pid, start: st, end: en });
            }
            if (AR.Store.updateSemester) {
              var ur = AR.Store.updateSemester(semX.id, {
                name: nextNm,
                startDate: nextSt || semX.startDate,
                weekCount: Math.round(rawWkX)
              });
              if (!ur || !ur.ok) {
                AR.UI.toast((ur && ur.message) || '学期信息保存失败');
                return;
              }
            } else {
              semX.name = nextNm;
              semX.startDate = nextSt || semX.startDate;
              semX.weekCount = Math.round(rawWkX);
              semX.updatedAt = new Date().toISOString();
            }
            var nowIsoP = new Date().toISOString();
            for (var pei = 0; pei < periodEdits.length; pei++) {
              var ed = periodEdits[pei];
              for (var j = 0; j < s.periods.length; j++) {
                if (s.periods[j].id === ed.id) {
                  s.periods[j].start = ed.start;
                  s.periods[j].end = ed.end;
                  s.periods[j].updatedAt = (AR.Store && AR.Store.stampAfter) ? AR.Store.stampAfter(s.periods[j].updatedAt) : nowIsoP;
                }
              }
            }
            AR.Store.save(true);
            syncRemindersSafe();
            c();
            AR.Bridge.haptic('medium', $('zoneNext'));
            refreshAll();
            AR.UI.toast('学期与节次已保存');
          }
        }
      ]
    });
  }

  /* ── JSON 文本导入 ───────────────────────────────────────── */

  /**
   * 导入时检测到晚于原节次表的课 → 节次表已自动补足，
   * 隔一拍再提示（别把「导入完成」的 toast 顶掉），并告诉用户去哪儿改时间。
   */
  function toastPeriodsAdded() {
    var sem = AR.Store.currentSemester();
    var total = (AR.Store.periodsOf(sem ? sem.id : null) || []).length;
    setTimeout(function () {
      AR.UI.toast('有课排在第 12 节之后，节次表已自动扩到 ' + total + ' 节（时间可在 设置 → 课程与课表 里改）');
    }, 1900);
  }

  /**
   * 复制提示词之后：自动切到「2 课表文本」，并在粘贴区闪一下提示框，
   * 让用户一眼知道下一步该干嘛（不用自己找第二个标签）。
   */
  function goToTextStep() {
    var tab = document.querySelector('[data-tab="md"]');
    if (tab) { setTimeout(function () { tab.click(); }, 240); }
    setTimeout(function () {
      AR.UI.toast('提示词已复制 → 去 DeepSeek / 豆包粘贴并发送课表截图，再把回复整段粘到这里');
    }, 420);
    setTimeout(function () {
      var box = $('mdInput');
      if (!box) { return; }
      box.classList.remove('input-flash');
      void box.offsetWidth;
      box.classList.add('input-flash');
      setTimeout(function () { box.classList.remove('input-flash'); }, 2200);
    }, 560);
  }

  /* ── 配置文件导入导出 ──────────────────────────────────────
     v0.2.3 起这块逻辑整体搬到 js/configio.js（AR.ConfigIO）：
     导出（另存为 / 微信 / 复制）、导入（选择器 / 导出目录 / 粘贴文本）、
     预览与合并都只有一份实现，这里只留一个旧名字给 boot.js 用。 */
  function handleJsonText(text, sourceName) {
    return AR.ConfigIO.importFromText(text, sourceName);
  }

  /* ══════════════════════════ 设置页 ══════════════════════════ */

  /* ── v0.4.0 设置（B′）：首页 = 分类列表，每条挂几个高频项 ──────────
     点分类行 → 二级页（该类全部设置）；高频项在首页行内直接可改。
     改一项只重渲染当前页（不再整页重建），并保住滚动位置 —— 不再跳回顶部。 */

  var settingsCat = null;      // null = 首页；否则是当前分类 key
  var whisperSettingsSub = null; // null = Whisper 设置总览；否则是子分组 key
  var syncdataSub = null;        // null = 数据与同步总览；'archive' = 归档二级页；'trash' = 回收站二级页；'conflicts' = 冲突项管理二级页；'history' = 操作回滚二级页
  var scheduleSub = null;        // null = 课程与课表总览；'courses' = 课程管理二级页
  var notifySub = null;          // null = 提醒与通知总览；'more' = 更多设置二级页
  var settingsNavStack = [];     // 统一设置导航返回栈：[{ cat, sub, semId, scrollTop }]
  var settingsExternalOrigin = null; // 外部跳入设置来源：{ type: 'view'|'whisper'|'pocket', view, label }
  var courseMgrAdjOpen = {};     // 课程管理页各课程真调停补课折叠态（默认全收起）
  var historyWinPreset = '30s';  // 操作回滚快捷时间窗：'30s' | '5m' | '1h' | '24h' | 'custom'
  var historyTabMode = 'ops';    // 操作回滚标签页：'ops'（操作记录） | 'snaps'（历史快照）
  var historyOpCat = 'all';      // 操作记录分类筛选
  var historyHideUndone = false; // 是否隐藏已撤销记录
  var historyCustomVal = 15;
  var historyCustomUnit = 'm';   // 's' | 'm' | 'h'
  var archiveFilterCat = 'all';  // 归档二级页分类筛选：all | events | homework | tasks | todos
  var trashFilterCat = 'all';    // 回收站二级页分类筛选：all | <entity>
  var conflictFilterCat = 'all'; // 冲突项管理筛选：all | types | events | schedule | work | other
  var conflictTab = null;        // 冲突项管理标签页：'schedule' | 'sync'
  var conflictSchedSem = 'all';  // 课程时间冲突学期筛选：all | <semesterId>
  var archiveOpenMap = {};       // 归档二级页各折叠分组开合记忆
  var trashOpenMap = {};         // 回收站二级页各折叠分组开合记忆
  var courseMgrSearch = '';      // 课程管理页搜索过滤词
  var courseMgrSemId = null;     // 指定学期 id（null = 当前学期）
  var syncTab = 'sync';        // 「数据与同步」二级页的页内标签
  var settingsSearchQ = '';
  var pendingHighlight = '';
  var searchTimer = null;      // 设置搜索的 200ms 防抖（见 settingsSearchBox）
  var bioSubBound = false;
  var settingsBackBound = false;

  var SETTINGS_ROOT_SUB = '';
  var SYNCDATA_SUB_TITLES = {
    archive: '归档',
    trash: '回收站',
    conflicts: '冲突项管理',
    history: '操作回滚',
    semesters: '学期管理',
    courses: '课程管理'
  };
  var SCHEDULE_SUB_TITLES = {
    semesters: '学期管理',
    courses: '课程管理'
  };
  var NOTIFY_SUB_TITLES = {
    more: '更多设置'
  };
  var VIEW_BACK_LABELS = {
    today: '今日',
    week: '周表',
    custom: '我的',
    import: '导入',
    settings: '设置'
  };
  var WHISPER_SUB_TITLES = {
    appearance: '外观与配色',
    reading: '阅读与写作',
    card: '生成图片默认项',
    security: '锁屏与安全',
    sync: '同步与数据'
  };
  var WHISPER_SEARCH_META = [
    {
      sub: 'appearance',
      title: '外观与配色',
      keywords: 'whisper 外观 配色 主题 模式 跟随应用 纸 夜 颜色 主文字 浅色背景 次级灰 强调色',
      items: [
        { label: '模式（跟随应用 / 纸 / 夜）', match: '模式', keys: '模式 纸 夜 主题 跟随应用 暗色 深色 浅色' },
        { label: '自定义 7 项色彩与背景', match: '主文字', keys: '颜色 配色 主文字 浅色背景 次级灰 微妙背景 主强调 次强调 第三强调 选色' }
      ]
    },
    {
      sub: 'reading',
      title: '阅读与写作',
      keywords: 'whisper 阅读 写作 书架 双列 极简 排版 纸感 卡片流 字体 衬线 手机字体 日期分组 菜单 动效 双击 markdown 格式条 复制',
      items: [
        { label: '列表样式（书架 / 双列 / 极简）', match: '列表样式', keys: '列表 书架 双列 极简' },
        { label: '排版（纸感 / 卡片流）', match: '排版', keys: '排版 纸感 卡片流' },
        { label: '正文字体（手机字体 / 衬线宋）', match: '正文字体', keys: '字体 正文字体 衬线 宋体 手机字体' },
        { label: '按日期分组 / 菜单与写作样式 / 进入动效', match: '按日期分组', keys: '日期分组 菜单 动作格 写作 底部 全屏 进入动效' },
        { label: '双击条目快捷操作', match: '双击条目快捷操作', keys: '双击 编辑 评论 复制 菜单' },
        { label: '启用 Markdown 格式与写作格式条', match: '启用 Markdown 格式', keys: 'markdown md 加粗 标题 引用 写作格式条 工具栏' },
        { label: '复制纯文本附带时间与元信息', match: '复制纯文本附带时间与元信息', keys: '复制 纯文本 元信息 时间 追记' }
      ]
    },
    {
      sub: 'card',
      title: '生成图片默认项',
      keywords: 'whisper 生成图片 分享卡 长图 卡片比例 自适应 3:4 1:1 外框 阴影 markdown 日期 时间 追记 配图 persona 署名 页脚',
      items: [
        { label: '默认卡片比例（自适应 / 3:4 / 1:1）', match: '默认卡片比例', keys: '卡片比例 比例 3:4 1:1 自适应 生成图片 长图 分享卡' },
        { label: '卡片外框 / Markdown / 日期 / 时间 / 配图 / 署名', match: '卡片圆角外框与阴影', keys: '圆角 外框 阴影 渲染 markdown 日期 星期 具体时间 追记 评论 配图 persona 署名 底部标识' }
      ]
    },
    {
      sub: 'security',
      title: '锁屏与安全',
      keywords: 'whisper 锁屏 安全 pin 密码 生物识别 指纹 面容 touch id windows hello 模糊 隐藏 隐私',
      items: [
        { label: 'Whisper 锁屏与 6 位 PIN', match: '锁屏', keys: '锁屏 pin 密码 隐私 解锁 修改 pin 设置 pin' },
        { label: '生物识别快速解锁', match: '生物识别', keys: '生物识别 指纹 面容 face id touch id windows hello 快速解锁' },
        { label: '切屏时自动恢复模糊', match: '切屏时自动恢复模糊', keys: '模糊 特殊隐藏 切屏 后台 自动恢复 隐私' }
      ]
    },
    {
      sub: 'sync',
      title: '同步与数据',
      keywords: 'whisper 同步 数据 日记云同步 图片同步 配图 压缩 回收站 导出日记 导入日记 清空',
      items: [
        { label: '日记云同步', match: '日记云同步', keys: '日记云同步 云同步 whisper 同步' },
        { label: '同步日记图片（云端压缩）', match: '同步日记图片', keys: '图片同步 配图 原图 压缩 附件' },
        { label: 'Whisper 回收站 / 导出 / 导入 / 清空', match: '回收站', keys: '回收站 导出日记 导入日记 立即同步 清空 whisper 数据' }
      ]
    }
  ];

  var POCKET_SEARCH_META = [
    { label: 'Pocket 外观模式 / 字体 / 列表密度', match: '外观与排版', keys: 'pocket 外观 主题 纸感 夜间 字体 衬线 密度 紧凑 舒适' },
    { label: 'Pocket 默认进入视图与排序', match: '默认进入视图', keys: 'pocket 总览 时间轴 星标 排序 升序 降序' },
    { label: 'Pocket Markdown 与退出二次确认', match: 'Markdown 渲染', keys: 'pocket markdown 格式条 退出 确认' },
    { label: 'Pocket 私密文件夹 PIN 与生物识别', match: '锁屏与安全', keys: 'pocket 锁 pin 密码 私密 生物识别 自动上锁' },
    { label: 'Pocket 云同步 / 缓存 / 备份导出 / 清空', match: '云同步', keys: 'pocket 同步 自动下载 缓存 导出 备份 导入 清空' }
  ];

  var SET_ICON_PATHS = {
    prefs: '<circle cx="13.5" cy="6.5" r=".7" fill="currentColor" stroke="none"/><circle cx="17.5" cy="10.5" r=".7" fill="currentColor" stroke="none"/><circle cx="8.5" cy="7.5" r=".7" fill="currentColor" stroke="none"/><circle cx="6.5" cy="12.5" r=".7" fill="currentColor" stroke="none"/><path d="M12 2a10 10 0 0 0 0 20c.93 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16a6 6 0 0 0 6-6c0-4.96-4.49-9-10-9z"/>',
    widgets: '<rect x="5" y="2" width="14" height="20" rx="2.5"/><rect x="8" y="6" width="8" height="5" rx="1"/><line x1="10" y1="18" x2="14" y2="18"/>',
    course: '<rect x="3" y="4" width="18" height="17" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    work: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
    mine: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    syncdata: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"/>',
    whisper: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="9" y1="7" x2="15" y2="7"/><line x1="9" y1="11" x2="13" y2="11"/>',
    pocket: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 9h18"/><path d="M9 13h6"/>',
    about: '<circle cx="12" cy="12" r="9"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
    notify: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    dev: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
    reading: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
    card: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
    security: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/>',
    compass: '<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>'
  };

  function setIconSvg(name) {
    var inner = SET_ICON_PATHS[name] || SET_ICON_PATHS.about;
    return '<svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>';
  }

  function setIconBadge(name, extraCls) {
    return '<span class="' + (extraCls ? (extraCls + ' ') : '') + 'ar-ico-badge">' + setIconSvg(name) + '</span>';
  }

  /** 将当前主题色 / 深浅主题偏好 / 「我的」开关同步给 Android 桌面小组件 */
  function syncWidgetAppearance() {
    try {
      if (!AR.Bridge || !AR.Bridge.hasAndroid || !AR.Bridge.call) { return; }
      var st = AR.Store.get();
      var ap = (st && st.settings && st.settings.appearance) || {};
      var ct = (AR.UI && AR.UI.customTabCfg) ? AR.UI.customTabCfg() : null;
      var accHex = (AR.Store && AR.Store.accentHex)
        ? AR.Store.accentHex(ap.accent)
        : ((AR.Util && AR.Util.colorHex) ? AR.Util.colorHex(ap.accent || '#5B8DEF') : (ap.accent || '#5B8DEF'));
      var liveCourses = (AR.Store && AR.Store.courseList)
        ? AR.Store.courseList()
        : (st.courses || []).filter(function (c) { return c && !c.deletedAt; });
      var customOn = !!(ct && ct.enabled && liveCourses.length > 0);
      AR.Bridge.call('setWidgetAppearance', [accHex || '#5B8DEF', ap.theme || 'system', customOn]);
    } catch (e) { }
  }

  /** 直达「数据与同步 → 云同步」面板并高亮定位 */
  function openCloudSyncConfig() {
    openSettingsCat('syncdata', { push: !!settingsCat });
    setTimeout(function () {
      var cloudEl = document.getElementById('set-cloud');
      if (cloudEl) {
        try { cloudEl.scrollIntoView({ block: 'start' }); } catch (e) { }
        cloudEl.classList.add('set-hit-flash');
      }
    }, 40);
  }

  /** 分类列表：8 个主分类 + 按需 Whisper / Pocket + 关于与帮助 + 开发者模式（永远在最后） */
  function settingsCats() {
    var list = [
      { key: 'prefs', icon: 'prefs', label: '外观与布局', desc: '主题、主题色、字号、动效与今日页布局',
        quick: quickPrefs, panels: [panelAppearance, panelMotionHaptics, panelLayout] },
      { key: 'widgets', icon: 'widgets', label: '桌面卡片', desc: '课表与聚焦小组件、桌面贴片与内容定制',
        panels: [panelWidgets, panelFocusCustom] },
      { key: 'mine', icon: 'mine', label: '我的模块', desc: '自定义底栏「我的」页与模块编排',
        quick: quickMine, panels: [panelMine] },
      { key: 'course', icon: 'course', label: '课程与课表', desc: '学期、课程管理、配色、节次、关键时间点与校园导航',
        panels: [panelSchedule, panelScheduleDisplay, panelPeriods, panelKeyDates, panelIntegration] },
      { key: 'work', icon: 'work', label: '作业与日程', desc: '作业识别与分组、日程类型、待办速记与任务',
        quick: quickWork, panels: [panelWork, panelTasks] },
      { key: 'notify', icon: 'notify', label: '提醒与通知', desc: '课程、日程、作业与任务提醒及免打扰',
        quick: quickNotify, panels: [panelNotify] },
      { key: 'syncdata', icon: 'syncdata', label: '数据与同步', desc: '云同步、导入备份、数据管理与存储重置',
        quick: quickData, panels: [panelCloudSync, panelSync, panelArchiveTrashEntry, panelData] },
      { key: 'whisper', icon: 'whisper', label: 'Whisper', desc: '笔记本 / 日记（长按底栏进入）',
        panels: [panelWhisper] },
      { key: 'pocket', icon: 'pocket', label: 'Pocket', desc: '文件归档与时间轴（双击底栏进入）',
        panels: [panelPocketAppearance, panelPocketBrowse, panelPocketSecurity, panelPocketData] },
      { key: 'about', icon: 'about', label: '关于与帮助', desc: '版本、引导、更新与通知自检',
        panels: [panelAbout] }
    ];
    try { if (localStorage.getItem('abbeyroad.whisper.seen') !== '1') { list = list.filter(function (c) { return c.key !== 'whisper'; }); } } catch (e0) { }
    try { if (localStorage.getItem('abbeyroad.pocket.seen') !== '1') { list = list.filter(function (c) { return c.key !== 'pocket'; }); } } catch (e1) { }
    // 开发者模式：长按底部「设置」开关，固定排在最末
    if (S.settings.appearance.devMode === true) {
      list.push({ key: 'dev', icon: 'dev', label: '开发者模式', desc: 'AI 接口、过渡动画、玻璃微调与调试工具',
        panels: [panelDevVision, panelDevMotion, panelDevGlass, panelDevTools] });
    }
    return list;
  }

  /* ── 首页高频项的小控件 ─────────────────────────────────── */

  function qItem(label, node) {
    var w = el('<div class="q-item"><span class="q-label">' + esc(label) + '</span></div>');
    if (node) { w.appendChild(node); }
    return w;
  }
  function qSwitch(checked, onChange) {
    var s = el('<label class="switch sm"><input type="checkbox"' + (checked ? ' checked' : '') + '>'
      + '<span class="track"></span><span class="knob"></span></label>');
    s.querySelector('input').addEventListener('change', function (ev) {
      AR.Bridge.haptic('light', s);
      onChange(ev.currentTarget.checked);
    });
    return s;
  }
  function qBtn(label, onClick) {
    var b = el('<button class="chip-btn" type="button">' + esc(label) + '</button>');
    b.addEventListener('click', function () {
      AR.Bridge.haptic('light', b);
      onClick(b);
    });
    return b;
  }

  function quickPrefs() {
    var ap = S.settings.appearance;
    var row = el('<div class="q-row"></div>');
    row.appendChild(qItem('主题', segmented([
      { label: '跟随系统', value: 'system' }, { label: '浅色', value: 'light' }, { label: '深色', value: 'dark' }
    ], ap.theme, function (v) {
      ap.theme = v; AR.Store.save(true); AR.UI.applyTheme(); syncWidgetAppearance();
    })));
    row.appendChild(qItem('流畅模式', segmented([
      { label: '关闭', value: 'full' }, { label: '标准', value: 'lite' }, { label: '深度', value: 'min' }
    ], ap.perfMode || 'full', function (v) {
      ap.perfMode = v; AR.Store.save(true);
      if (AR.UI.applyPerf) { AR.UI.applyPerf(); } else if (AR.UI.applyMotion) { AR.UI.applyMotion(); }
    })));
    // 只用 q-swatches（不带调色板那套 swatches 类，否则被它的宽度规则抢走）
    var sw = el('<div class="q-swatches"></div>');
    var pal = AR.Util.PALETTE;
    for (var i = 0; i < pal.length; i++) {
      (function (p) {
        var isCur = (ap.accent === p.hex);
        var s = el('<button type="button" class="swatch' + (isCur ? ' active' : '')
          + '" title="' + esc(p.name) + '" aria-label="主题色：' + esc(p.name)
          + '" aria-pressed="' + (isCur ? 'true' : 'false') + '" style="background:' + p.hex + '"></button>');
        s.addEventListener('click', function () {
          ap.accent = p.hex;
          AR.Store.save(true);
          AR.UI.applyTheme();
          syncWidgetAppearance();
          AR.Bridge.haptic('light', s);
          var all = sw.querySelectorAll('.swatch');
          for (var k = 0; k < all.length; k++) {
            var on = (all[k] === s);
            all[k].classList.toggle('active', on);
            all[k].setAttribute('aria-pressed', on ? 'true' : 'false');
          }
        });
        sw.appendChild(s);
      })(pal[i]);
    }
    row.appendChild(qItem('主题色', sw));
    return row;
  }

  function quickWork() {
    S.settings.schedule = S.settings.schedule || {};
    var hw = (S.settings.schedule.homework = S.settings.schedule.homework || { on: true, mode: 'line' });
    var row = el('<div class="q-row"></div>');
    row.appendChild(qItem('作业功能', qSwitch(hw.on !== false, function (v) {
      hw.on = v;
      AR.Store.save(true);
      refreshAll();
    })));
    row.appendChild(qItem('按课程分组', qSwitch(hw.groupByCourse !== false, function (v) {
      hw.groupByCourse = v;
      AR.Store.save(true);
      if (AR.UI.refreshHomeworkPanels) { AR.UI.refreshHomeworkPanels(); }
    })));
    return row;
  }

  function quickNotify() {
    var n = S.settings.notifications || (S.settings.notifications = {});
    if (!n.daily || typeof n.daily !== 'object') { n.daily = {}; }
    var dl = AR.Store.notifDaily ? AR.Store.notifDaily() : n.daily;
    var row = el('<div class="q-row"></div>');
    row.appendChild(qItem('开启提醒', qSwitch(!!(n.enabled || dl.enabled), function (v) {
      n.enabled = !!v;
      n.daily.enabled = !!v;
      AR.Store.save(true);
      try {
        if (AR.Reminders) {
          if (v) {
            if (AR.Reminders.enable) { AR.Reminders.enable(); }
            if (!(AR.Bridge && AR.Bridge.hasAndroid) && AR.Reminders.sync) { AR.Reminders.sync(true); }
          } else {
            if (AR.Reminders.cancel) { AR.Reminders.cancel(); }
          }
        }
      } catch (e) { }
    })));
    row.appendChild(qItem('夜间免打扰', qSwitch(dl.quietEnabled !== false, function (v) {
      n.daily.quietEnabled = !!v;
      AR.Store.save(true);
      try { if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); } } catch (e) { }
    })));
    return row;
  }

  function quickMine() {
    var ct = AR.UI.customTabCfg ? AR.UI.customTabCfg() : null;
    if (!ct) { return null; }
    var row = el('<div class="q-row"></div>');
    row.appendChild(qItem('自定义模块页', qSwitch(ct.enabled, function (v) {
      ct.enabled = v;
      AR.Store.save(true);
      if (AR.UI.syncCustomTabNav) { AR.UI.syncCustomTabNav(); }
      syncWidgetAppearance();
      if (!v && AR.UI.currentView && AR.UI.currentView() === 'custom') { AR.UI.show('import'); }
      AR.UI.toast(v ? '已开启：导入课表后「导入」会换成「我的」' : '已关闭：「导入」恢复');
    })));
    row.appendChild(qItem('模块组成', qBtn('已选 ' + (ct.modules || []).length + ' 个 ›', function () {
      openSettingsCat('mine');
    })));
    return row;
  }

  function quickData() {
    var row = el('<div class="q-row"></div>');
    var syncReady = !!(AR.Sync && AR.Sync.isConfigured && AR.Sync.isConfigured());
    var syncBtns = el('<div class="q-btns"></div>');
    if (syncReady) {
      syncBtns.appendChild(qBtn('立即同步', function (b) {
        b.disabled = true;
        var old = b.textContent;
        b.textContent = '同步中…';
        AR.Sync.syncNow().then(function () {
          b.disabled = false; b.textContent = old;
          renderSettings();
        }).catch(function (e) {
          b.disabled = false; b.textContent = old;
          AR.UI.toast((e && e.message) ? e.message : '同步失败');
        });
      }));
    } else {
      syncBtns.appendChild(qBtn('开启云同步', function () {
        openCloudSyncConfig();
      }));
    }
    row.appendChild(qItem('云同步', syncBtns));
    var syncSt = (AR.Sync && AR.Sync.status) ? AR.Sync.status() : {};
    var syncWhen = '';
    if (syncSt.lastSyncAt) {
      var dt = new Date(syncSt.lastSyncAt);
      syncWhen = '上次同步 ' + (dt.getMonth() + 1) + '-' + dt.getDate() + ' ' + dt.getHours() + ':' + (dt.getMinutes() < 10 ? '0' : '') + dt.getMinutes();
    } else {
      syncWhen = syncReady ? '还没同步过' : '未开启（端到端加密）';
    }
    row.appendChild(el('<div class="q-item"><span class="q-label muted">' + esc(syncWhen) + '</span></div>'));
    return row;
  }

  /* ── 检查更新（v0.4.1）：查 GitHub Releases，比较版本号 ──────
     默认**不自动检查**；打开后可以选每周 / 每月一次（启动时静默查）。
     网络不通时给一句提示 + 「打开下载页」兜底。 */

  /** 仓库地址：改名时被脚本连带改坏过一次（仓库名多了后缀，接口直接 404），这里固定在模块作用域，
   *  checkUpdate 和「关于」面板共用，避免再出现「面板里 var 了、外面引用不到」的问题。 */
  var REPO_URL = 'https://github.com/EtoileZzz/Allegro';
  var REPO_API_LATEST = 'https://api.github.com/repos/EtoileZzz/Allegro/releases/latest';

  /** 版本号拆成 数字三段 + 尾字母（0.4.1a / 0.4.1beta 都认） */
  function verParts(v) {
    var m = String(v || '').replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)([a-z]*)$/i);
    if (!m) { return null; }
    return { n: [Number(m[1]), Number(m[2]), Number(m[3])], s: String(m[4] || '').toLowerCase() };
  }

  /** a 是否比 b 新 */
  function versionNewer(a, b) {
    var x = verParts(a), y = verParts(b);
    if (!x || !y) { return false; }
    for (var i = 0; i < 3; i++) { if (x.n[i] !== y.n[i]) { return x.n[i] > y.n[i]; } }
    if (x.s === y.s) { return false; }
    if (y.s === '' && x.s !== '') { return true; }    // 本地正式版 → 远端带字母的小修订算新
    if (x.s === '' && y.s !== '') { return false; }   // 本地带字母 → 不比正式版新
    return x.s > y.s;
  }

  function updateState() {
    return (S.settings.update = S.settings.update || { auto: false, every: 'week', lastAt: '' });
  }

  function showUpdateModal(latest, url, note) {
    AR.UI.openModal({
      title: '发现新版本 v' + latest,
      sub: '当前 v' + AR.Const.APP_VERSION,
      body: '<p class="muted">' + (note ? esc(String(note).slice(0, 200)) : '到发布页可以下载新的安装包（Android APK / Windows 安装版）。') + '</p>',
      actions: [
        { label: '稍后', onClick: function (c) { c(); } },
        {
          label: '打开下载页', kind: 'primary', onClick: function (c) {
            c();
            AR.Bridge.openUrl(url || (REPO_URL + '/releases/latest'));
          }
        }
      ]
    });
  }

  /** manual = 用户点的（会有"正在检查 / 已是最新 / 失败"的反馈）；自动检查静默 */
  function checkUpdate(manual) {
    var st = updateState();
    if (typeof fetch !== 'function') {
      if (manual) { AR.UI.toast('当前环境不支持检查更新'); }
      return;
    }
    if (manual) { AR.UI.toast('正在检查更新…'); }
    var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) { ctrl.abort(); } }, 9000);
    fetch(REPO_API_LATEST, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      if (r.status === 404) {
        // 新仓库还没发布过 Release：这不是故障，只是还没有版本
        clearTimeout(timer);
        if (manual) { AR.UI.toast('还没有发布过版本'); }
        return null;
      }
      if (!r.ok) { throw new Error('HTTP ' + r.status); }
      return r.json();
    }).then(function (j) {
      if (j === null) { return; }
      clearTimeout(timer);
      st.lastAt = new Date().toISOString();
      AR.Store.save();
      var latest = String((j && j.tag_name) || '').replace(/^v/i, '');
      if (latest && versionNewer(latest, AR.Const.APP_VERSION)) {
        showUpdateModal(latest, (j && j.html_url) || (REPO_URL + '/releases/latest'), j && j.body);
      } else if (manual) {
        AR.UI.toast('已是最新版本 v' + AR.Const.APP_VERSION);
      }
      if (AR.UI.currentView && AR.UI.currentView() === 'settings') { renderSettings(); }
    }).catch(function () {
      clearTimeout(timer);
      if (manual) {
        AR.UI.openModal({
          title: '检查更新失败',
          sub: '网络不通或暂无法访问 GitHub',
          body: '<p class="muted">请稍后重试，或前往发布页下载新版。</p>',
          actions: [
            { label: '取消', onClick: function (c) { c(); } },
            { label: '打开下载页', kind: 'primary', onClick: function (c) { c(); AR.Bridge.openUrl(REPO_URL + '/releases/latest'); } }
          ]
        });
      }
    });
  }

  /** 启动时调用：开着自动检查、且距上次超过间隔才查，静默 */
  function autoCheckUpdate() {
    var st = updateState();
    if (!st.auto) { return false; }
    var span = st.every === 'month' ? 30 * 86400000 : 7 * 86400000;
    var last = st.lastAt ? Date.parse(st.lastAt) : 0;
    if (last && (Date.now() - last) < span) { return false; }
    checkUpdate(false);
    return true;
  }

  /* ── 搜索：命中清单（分类 · 项目），点一条直接进二级页并高亮 ── */

  function settingsSearchBox() {
    var wrap = el('<div class="set-search"></div>');
    var input = el('<input class="input" id="setSearch" type="search"'
      + ' placeholder="搜索设置项…（比如 主题 / 提醒 / 备份）">');
    if (settingsSearchQ) { input.value = settingsSearchQ; }
    var hits = el('<div class="set-hits" id="setHits"></div>');
    input.addEventListener('input', function (ev) {
      settingsSearchQ = ev.currentTarget.value;
      if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
      /**
       * 200ms 防抖：每敲一个字都会把 7 个分类的全部面板各构建一遍
       * （只为读 textContent 找命中），不防抖在 WebView 里会明显掉帧。
       * 清空输入要**立刻**出结果（回到空清单），不能让用户等 200ms。
       */
      if (!String(settingsSearchQ || '').trim()) {
        paintSettingsHits(hits, '');
        return;
      }
      searchTimer = setTimeout(function () {
        searchTimer = null;
        paintSettingsHits(hits, settingsSearchQ);
      }, 200);
    });
    wrap.appendChild(input);
    wrap.appendChild(hits);
    paintSettingsHits(hits, settingsSearchQ);
    return wrap;
  }

  function paintSettingsHits(host, q) {
    host.innerHTML = '';
    q = String(q || '').trim().toLowerCase();
    if (!q) { return; }
    var cats = settingsCats();
    var hits = [];
    var seen = {};
    var MAX_HITS = 28;
    function pushHit(h) {
      if (hits.length >= MAX_HITS) { return; }
      var k = h.cat.key + '|' + (h.whSub || '') + '|' + h.item;
      if (seen[k]) { return; }
      seen[k] = 1;
      hits.push(h);
    }
    for (var i = 0; i < cats.length && hits.length < MAX_HITS; i++) {
      var cat = cats[i];
      if ((cat.label + ' ' + cat.desc).toLowerCase().indexOf(q) >= 0) {
        pushHit({ cat: cat, item: cat.label + '（整类）', mode: 'cat' });
      }
      if (cat.key === 'whisper') {
        for (var wi = 0; wi < WHISPER_SEARCH_META.length && hits.length < MAX_HITS; wi++) {
          var wm = WHISPER_SEARCH_META[wi];
          var subHitCount = 0;
          for (var wj = 0; wj < wm.items.length && hits.length < MAX_HITS; wj++) {
            var wit = wm.items[wj];
            if ((wit.label + ' ' + wit.keys).toLowerCase().indexOf(q) >= 0) {
              pushHit({
                cat: cat, whSub: wm.sub, subLabel: wm.title,
                item: wit.label, matchText: wit.match, mode: 'item'
              });
              subHitCount++;
            }
          }
          var whNode = null;
          try { whNode = panelWhisper(wm.sub); } catch (ew) { whNode = null; }
          if (whNode && whNode.querySelectorAll && subHitCount < 3) {
            var whRows = whNode.querySelectorAll('.setting-row, .field, .field-label, .btn');
            for (var wr = 0; wr < whRows.length && hits.length < MAX_HITS; wr++) {
              var wtxt = (whRows[wr].textContent || '').replace(/\s+/g, ' ').trim();
              if (!wtxt || wtxt === '验证解锁 Whisper' || wtxt.toLowerCase().indexOf(q) < 0) { continue; }
              pushHit({
                cat: cat, whSub: wm.sub, subLabel: wm.title,
                item: wtxt.slice(0, 24), matchText: wtxt.slice(0, 16), mode: 'item'
              });
            }
          }
          if (!subHitCount && (wm.title + ' ' + wm.keywords).toLowerCase().indexOf(q) >= 0) {
            pushHit({
              cat: cat, whSub: wm.sub, subLabel: wm.title,
              item: wm.title + '（子页）', mode: 'sub'
            });
          }
        }
        continue;
      }
      if (cat.key === 'pocket') {
        for (var pk = 0; pk < POCKET_SEARCH_META.length && hits.length < MAX_HITS; pk++) {
          var pm = POCKET_SEARCH_META[pk];
          if ((pm.label + ' ' + pm.keys).toLowerCase().indexOf(q) >= 0) {
            pushHit({ cat: cat, item: pm.label, matchText: pm.match, mode: 'item' });
          }
        }
        continue;
      }
      for (var p = 0; p < cat.panels.length && hits.length < MAX_HITS; p++) {
        var node = null;
        try { node = cat.panels[p](); } catch (e) { node = null; }
        if (!node || !node.querySelectorAll) { continue; }
        var secKey = node.getAttribute ? (node.getAttribute('data-key') || '') : '';
        var pTitle = node.querySelector('.panel-title');
        var pTitleTxt = pTitle ? (pTitle.textContent || '').trim() : '';
        if (pTitleTxt && pTitleTxt.toLowerCase().indexOf(q) >= 0) {
          pushHit({
            cat: cat, item: pTitleTxt,
            anchorId: secKey ? ('#set-' + secKey) : '',
            matchText: pTitleTxt, mode: 'item'
          });
        }
        if (secKey === 'archive-trash') {
          if ('归档 已归档 已完成 日程归档 作业归档 任务归档 速记归档 归档文件夹'.indexOf(q) >= 0) {
            pushHit({
              cat: cat, subLabel: '归档', sdSub: 'archive',
              item: '归档（日程 / 作业 / 任务 / 速记）',
              anchorId: '', matchText: '归档', mode: 'item'
            });
          }
          if ('回收站 软删除 恢复 自动清理 清空回收站'.indexOf(q) >= 0) {
            pushHit({
              cat: cat, subLabel: '回收站', sdSub: 'trash',
              item: '回收站（软删除与恢复）',
              anchorId: '', matchText: '回收站', mode: 'item'
            });
          }
          if ('冲突 冲突项 冲突管理 重复 重复项 合并策略 同步冲突 去重'.indexOf(q) >= 0) {
            pushHit({
              cat: cat, subLabel: '冲突项管理', sdSub: 'conflicts',
              item: '冲突项管理（合并策略与重复项清理）',
              anchorId: '', matchText: '冲突项管理', mode: 'item'
            });
          }
          if ('操作回滚 撤销 撤回 30秒 1小时 24小时 时光机 快照 误操作'.indexOf(q) >= 0) {
            pushHit({
              cat: cat, subLabel: '操作回滚', sdSub: 'history',
              item: '操作回滚（撤销最近操作 / 本地快照）',
              anchorId: '', matchText: '操作回滚', mode: 'item'
            });
          }
          if ('学期管理 学期 切换学期 新建学期 复制学期 删除学期 开学日期 总周数'.indexOf(q) >= 0) {
            pushHit({
              cat: cat, subLabel: '学期管理', sdSub: 'semesters',
              item: '学期管理（切换 / 新建 / 复制 / 编辑 / 删除）',
              anchorId: '', matchText: '学期管理', mode: 'item'
            });
          }
          if ('课程管理 课程 删课 改色 空课程 孤儿课程 新建课程'.indexOf(q) >= 0) {
            pushHit({
              cat: cat, subLabel: '课程管理', sdSub: 'courses',
              item: '课程管理（编辑 / 删除 / 清理空课程）',
              anchorId: '', matchText: '课程管理', mode: 'item'
            });
          }
        }
        if (secKey === 'schedule') {
          if ('学期管理 学期 切换学期 新建学期 复制学期 删除学期 开学日期 总周数'.indexOf(q) >= 0) {
            pushHit({
              cat: cat, subLabel: '学期管理', scSub: 'semesters',
              item: '学期管理（切换 / 新建 / 复制 / 编辑 / 删除）',
              anchorId: '', matchText: '学期管理', mode: 'item'
            });
          }
          if ('课程管理 课程 删课 改色 空课程 孤儿课程 新建课程'.indexOf(q) >= 0) {
            pushHit({
              cat: cat, subLabel: '课程管理', scSub: 'courses',
              item: '课程管理（编辑 / 删除 / 清理空课程）',
              anchorId: '', matchText: '课程管理', mode: 'item'
            });
          }
        }
        var rows = node.querySelectorAll('.setting-row, .field, .field-label, .slider-row, .widget-card, .lt-set-row, .row.gap');
        for (var r = 0; r < rows.length && hits.length < MAX_HITS; r++) {
          var txt = (rows[r].textContent || '').replace(/\s+/g, ' ').trim();
          if (!txt || txt.toLowerCase().indexOf(q) < 0) { continue; }
          pushHit({ cat: cat, item: txt.slice(0, 24), matchText: txt.slice(0, 16), mode: 'item' });
        }
      }
    }
    if (!hits.length) {
      host.appendChild(el('<div class="muted" style="padding:4px 2px">没找到「' + esc(q) + '」相关的设置项。</div>'));
      return;
    }
    for (var h = 0; h < hits.length; h++) {
      (function (hit) {
        var catText = hit.cat.label + (hit.subLabel ? (' / ' + hit.subLabel) : '');
        var b = el('<button class="set-hit" type="button">'
          + '<span class="hit-cat">' + esc(catText) + '</span>'
          + '<span class="hit-item">' + esc(hit.item) + '</span>'
          + '<span class="hit-go">›</span></button>');
        b.addEventListener('click', function () {
          pendingHighlight = hit.anchorId ? hit.anchorId : (hit.mode === 'item' ? (hit.matchText || hit.item) : '');
          settingsSearchQ = '';
          settingsNavStack = [];
          settingsExternalOrigin = null;
          settingsCat = hit.cat.key;
          whisperSettingsSub = (hit.cat.key === 'whisper' && hit.whSub) ? hit.whSub : null;
          syncdataSub = (hit.cat.key === 'syncdata' && hit.sdSub) ? hit.sdSub : null;
          scheduleSub = (hit.cat.key === 'course' && hit.scSub) ? hit.scSub : null;
          notifySub = null;
          AR.Bridge.haptic('light', b);
          /**
           * 先把旧页面的滚动位置清零，再渲染 —— 顺序不能反。
           * 以前是「渲染（含 scrollIntoView）→ body.scrollTop = 0」，
           * 等于把刚滚到视野中央的命中项又滚回顶部（搜索框在顶部，通常是 0），
           * 用户看到的就是「点了搜索没反应」。见 renderSettings 里的 restoreScroll。
           */
          var bdOld = $('settingsBody');
          if (bdOld) { bdOld.scrollTop = 0; }
          renderSettings();
          playSettingsEnter('in');
          if (hit.cat.key === 'whisper') { maybePromptWhisperUnlock(); }
        });
        host.appendChild(b);
      })(hits[h]);
    }
  }

  /* ── 首页 / 二级页 ─────────────────────────────────────── */

  function bindSettingsHeadBack() {
    var btn = $('settingsBackBtn');
    if (!btn || settingsBackBound) { return; }
    settingsBackBound = true;
    btn.addEventListener('click', function () {
      AR.Bridge.haptic('light', btn);
      settingsBackStep();
    });
  }

  function currentSubOf(catKey) {
    if (catKey === 'whisper') { return whisperSettingsSub; }
    if (catKey === 'syncdata') { return syncdataSub; }
    if (catKey === 'course') { return scheduleSub; }
    if (catKey === 'notify') { return notifySub; }
    return null;
  }

  function catLabelOf(catKey) {
    var cats = settingsCats();
    for (var i = 0; i < cats.length; i++) {
      if (cats[i].key === catKey) { return cats[i].label; }
    }
    return '设置';
  }

  function locLabel(loc) {
    if (!loc || !loc.cat) { return '设置'; }
    if (loc.cat === 'whisper' && loc.sub && WHISPER_SUB_TITLES[loc.sub]) { return WHISPER_SUB_TITLES[loc.sub]; }
    if (loc.cat === 'syncdata' && loc.sub && SYNCDATA_SUB_TITLES[loc.sub]) { return SYNCDATA_SUB_TITLES[loc.sub]; }
    if (loc.cat === 'course' && loc.sub && SCHEDULE_SUB_TITLES[loc.sub]) { return SCHEDULE_SUB_TITLES[loc.sub]; }
    if (loc.cat === 'notify' && loc.sub && NOTIFY_SUB_TITLES[loc.sub]) { return NOTIFY_SUB_TITLES[loc.sub]; }
    return catLabelOf(loc.cat);
  }

  function captureSettingsFrame() {
    var b = $('settingsBody');
    return {
      cat: settingsCat,
      sub: currentSubOf(settingsCat),
      semId: courseMgrSemId || null,
      scrollTop: b ? (b.scrollTop || 0) : 0
    };
  }

  function pushSettingsFrame() {
    if (!settingsCat) { return; }
    var frame = captureSettingsFrame();
    var top = settingsNavStack.length ? settingsNavStack[settingsNavStack.length - 1] : null;
    if (top && top.cat === frame.cat && top.sub === frame.sub && top.semId === frame.semId) {
      top.scrollTop = frame.scrollTop;
      return;
    }
    settingsNavStack.push(frame);
    if (settingsNavStack.length > 16) { settingsNavStack.shift(); }
  }

  function applyBackBtnLabel(backBtn) {
    if (!backBtn) { return; }
    var target = settingsNavStack.length
      ? locLabel(settingsNavStack[settingsNavStack.length - 1])
      : ((settingsExternalOrigin && settingsExternalOrigin.label) ? settingsExternalOrigin.label : '设置');
    var txt = '‹ 返回' + target;
    backBtn.textContent = txt;
    backBtn.setAttribute('aria-label', '返回' + target);
  }

  function applySettingsLoc(loc, scrollTop) {
    var nextCat = (loc && loc.cat) || null;
    var nextSub = (loc && loc.sub) || null;
    if (settingsCat === 'whisper' && nextCat !== 'whisper' && AR.Whisper && AR.Whisper.relock) {
      try { AR.Whisper.relock(); } catch (e) { }
    }
    settingsCat = nextCat;
    whisperSettingsSub = (nextCat === 'whisper') ? nextSub : null;
    syncdataSub = (nextCat === 'syncdata') ? nextSub : null;
    scheduleSub = (nextCat === 'course') ? nextSub : null;
    notifySub = (nextCat === 'notify') ? nextSub : null;
    courseMgrSemId = (loc && loc.semId) ? loc.semId : null;
    renderSettings();
    var b = $('settingsBody');
    if (b) {
      b.scrollTop = (typeof scrollTop === 'number' && isFinite(scrollTop)) ? scrollTop : 0;
    }
  }

  function syncSettingsHeader() {
    bindSettingsHeadBack();
    var head = $('settingsHead');
    var backBtn = $('settingsBackBtn');
    var titleEl = $('settingsTitle');
    var subEl = $('settingsSub');
    if (!head && !backBtn && !titleEl && !subEl) { return; }
    var cat = null;
    if (settingsCat) {
      var cats = settingsCats();
      for (var i = 0; i < cats.length; i++) {
        if (cats[i].key === settingsCat) { cat = cats[i]; break; }
      }
      if (!cat) { settingsCat = null; whisperSettingsSub = null; syncdataSub = null; scheduleSub = null; notifySub = null; }
    }
    if (!cat) {
      if (backBtn) { backBtn.hidden = true; }
      if (head) { head.classList.remove('is-sub'); }
      if (titleEl) { titleEl.textContent = '设置'; }
      if (subEl) { subEl.textContent = SETTINGS_ROOT_SUB; subEl.hidden = !SETTINGS_ROOT_SUB; }
      return;
    }
    if (cat.key === 'whisper' && whisperSettingsSub && WHISPER_SUB_TITLES[whisperSettingsSub]) {
      var subTitle = WHISPER_SUB_TITLES[whisperSettingsSub];
      if (backBtn) { backBtn.hidden = false; applyBackBtnLabel(backBtn); }
      if (head) { head.classList.add('is-sub'); }
      if (titleEl) { titleEl.textContent = subTitle; }
      if (subEl) { subEl.hidden = false; subEl.textContent = '设置 / Whisper / ' + subTitle; }
      return;
    }
    if (cat.key === 'syncdata' && syncdataSub && SYNCDATA_SUB_TITLES[syncdataSub]) {
      var sdTitle = SYNCDATA_SUB_TITLES[syncdataSub];
      var sdSemSuffix = '';
      if (syncdataSub === 'courses' && courseMgrSemId && AR.Store.semesterById) {
        var sdTargetSem = AR.Store.semesterById(courseMgrSemId);
        if (sdTargetSem && sdTargetSem.name) { sdSemSuffix = ' · ' + sdTargetSem.name; }
      }
      if (backBtn) { backBtn.hidden = false; applyBackBtnLabel(backBtn); }
      if (head) { head.classList.add('is-sub'); }
      if (titleEl) { titleEl.textContent = sdTitle; }
      if (subEl) { subEl.hidden = false; subEl.textContent = '设置 / 数据与同步 / ' + sdTitle + sdSemSuffix; }
      return;
    }
    if (cat.key === 'course' && scheduleSub && SCHEDULE_SUB_TITLES[scheduleSub]) {
      var scTitle = SCHEDULE_SUB_TITLES[scheduleSub];
      var scSemSuffix = '';
      if (scheduleSub === 'courses' && courseMgrSemId && AR.Store.semesterById) {
        var scTargetSem = AR.Store.semesterById(courseMgrSemId);
        if (scTargetSem && scTargetSem.name) { scSemSuffix = ' · ' + scTargetSem.name; }
      }
      if (backBtn) { backBtn.hidden = false; applyBackBtnLabel(backBtn); }
      if (head) { head.classList.add('is-sub'); }
      if (titleEl) { titleEl.textContent = scTitle; }
      if (subEl) { subEl.hidden = false; subEl.textContent = '设置 / 课程与课表 / ' + scTitle + scSemSuffix; }
      return;
    }
    if (cat.key === 'notify' && notifySub && NOTIFY_SUB_TITLES[notifySub]) {
      var nfTitle = NOTIFY_SUB_TITLES[notifySub];
      if (backBtn) { backBtn.hidden = false; applyBackBtnLabel(backBtn); }
      if (head) { head.classList.add('is-sub'); }
      if (titleEl) { titleEl.textContent = nfTitle; }
      if (subEl) { subEl.hidden = false; subEl.textContent = '设置 / 提醒与通知 / ' + nfTitle; }
      return;
    }
    if (backBtn) { backBtn.hidden = false; applyBackBtnLabel(backBtn); }
    if (head) { head.classList.add('is-sub'); }
    if (titleEl) { titleEl.textContent = cat.label; }
    if (subEl) { subEl.hidden = false; subEl.textContent = '设置 / ' + cat.label; }
  }

  /** 首页 ⇄ 二级页：微距显影 · 弱错峰逐条浮入（减幅提速） */
  var settingsEnterSeq = 0;
  function playSettingsEnter(dir) {
    var grid = $('settingsGrid');
    if (!grid) { return; }
    if (AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion()) { return; }
    var lvl = (AR.Motion && AR.Motion.perfLevel) ? AR.Motion.perfLevel() : 'full';
    if (lvl === 'min') { return; }
    var mySeq = ++settingsEnterSeq;
    var speed = Number((S.settings.appearance && S.settings.appearance.animationSpeed) || 1) || 1;
    var isOut = (dir === 'out');
    var nodes = grid.querySelectorAll('.set-cat, .set-section, .set-group-head');
    if (!nodes || !nodes.length) { nodes = [grid]; }
    var maxN = Math.min(nodes.length, 20);
    var ease = AR.Motion ? AR.Motion.ease('ios') : 'cubic-bezier(.32,.72,0,1)';
    var dur = Math.round((isOut ? 210 : 240) / speed);
    var tx = isOut ? -10 : 10;
    var batch = [];
    for (var i = 0; i < maxN; i++) {
      (function (el, idx) {
        if (!el || !el.animate) { return; }
        if (el.__setAnim) { try { el.__setAnim.cancel(); } catch (e) { } }
        var delay = Math.round((Math.min(idx, 4) * 14) / speed);
        el.style.willChange = 'transform, opacity';
        var kf0 = { opacity: 0, transform: 'translate3d(' + tx + 'px,0px,0) scale(0.99)', offset: 0 };
        var kfMid = { opacity: 1, offset: 0.42 };
        var kfEnd = { opacity: 1, transform: 'translate3d(0px,0px,0) scale(1)', offset: 1 };
        var anim = el.animate(
          [kf0, kfMid, kfEnd],
          { duration: dur, delay: delay, easing: ease, fill: 'both' }
        );
        el.__setAnim = anim;
        var clean = function () {
          anim.onfinish = null;
          anim.oncancel = null;
          el.style.willChange = '';
          if (el.__setAnim === anim) { el.__setAnim = null; }
          try { anim.cancel(); } catch (e) { }
        };
        anim.onfinish = clean;
        anim.oncancel = clean;
        if (anim.pause) { anim.pause(); }
        batch.push(anim);
      })(nodes[i], i);
    }
    if (!batch.length) { return; }
    var run = function () {
      if (mySeq !== settingsEnterSeq) { return; }
      for (var k = 0; k < batch.length; k++) { try { batch[k].play(); } catch (e) { } }
    };
    if (typeof requestAnimationFrame === 'function') { requestAnimationFrame(run); }
    else { run(); }
  }

  function maybePromptWhisperUnlock() {
    var W = AR.Whisper;
    if (!W || !W.openLock) { return; }
    var trigger = function () {
      if (settingsCat !== 'whisper') { return; }
      var ls = W.lockState ? W.lockState() : null;
      if (ls && ls.enabled && !ls.unlocked && (ls.hasPin || ls.bio)) {
        W.openLock(
          function () { renderSettings(); },
          function () { if (settingsCat === 'whisper') { settingsGoHome(); } }
        );
      }
    };
    var ws = W.state ? W.state() : null;
    if (ws && ws.theme) { trigger(); }
    else if (W.whenReady) { W.whenReady(trigger); }
  }

  function openSettingsCat(key, opts) {
    opts = opts || {};
    if (opts.push && settingsCat && (settingsCat !== key || currentSubOf(settingsCat))) {
      pushSettingsFrame();
    } else if (!opts.push) {
      settingsNavStack = [];
      settingsExternalOrigin = null;
    }
    if (settingsCat === 'whisper' && key !== 'whisper' && AR.Whisper && AR.Whisper.relock) {
      try { AR.Whisper.relock(); } catch (e) { }
    }
    whisperSettingsSub = null;
    syncdataSub = null;
    scheduleSub = null;
    notifySub = null;
    courseMgrSemId = null;
    settingsCat = key;
    renderSettings();
    var b = $('settingsBody');
    if (b) { b.scrollTop = 0; }
    playSettingsEnter('in');
    if (key === 'whisper') { maybePromptWhisperUnlock(); }
  }

  function openSyncdataSub(subKey, semId) {
    if (settingsCat && (settingsCat !== 'syncdata' || syncdataSub !== (subKey || null))) {
      pushSettingsFrame();
    }
    settingsCat = 'syncdata';
    syncdataSub = subKey || null;
    scheduleSub = null;
    notifySub = null;
    whisperSettingsSub = null;
    courseMgrSemId = (subKey === 'courses') ? (semId || null) : null;
    renderSettings();
    var b = $('settingsBody');
    if (b) { b.scrollTop = 0; }
    playSettingsEnter('in');
  }

  function openScheduleSub(subKey, semId) {
    if (settingsCat && (settingsCat !== 'course' || scheduleSub !== (subKey || null))) {
      pushSettingsFrame();
    }
    settingsCat = 'course';
    scheduleSub = subKey || null;
    syncdataSub = null;
    notifySub = null;
    whisperSettingsSub = null;
    courseMgrSemId = (subKey === 'courses') ? (semId || null) : null;
    renderSettings();
    var b = $('settingsBody');
    if (b) { b.scrollTop = 0; }
    playSettingsEnter('in');
  }

  function openNotifySub(subKey) {
    if (settingsCat && (settingsCat !== 'notify' || notifySub !== (subKey || null))) {
      pushSettingsFrame();
    }
    settingsCat = 'notify';
    notifySub = subKey || null;
    syncdataSub = null;
    scheduleSub = null;
    whisperSettingsSub = null;
    courseMgrSemId = null;
    renderSettings();
    var b = $('settingsBody');
    if (b) { b.scrollTop = 0; }
    playSettingsEnter('in');
  }

  function openWhisperSub(subKey) {
    if (settingsCat && (settingsCat !== 'whisper' || whisperSettingsSub !== (subKey || null))) {
      pushSettingsFrame();
    }
    settingsCat = 'whisper';
    whisperSettingsSub = subKey || null;
    syncdataSub = null;
    scheduleSub = null;
    notifySub = null;
    courseMgrSemId = null;
    renderSettings();
    var b = $('settingsBody');
    if (b) { b.scrollTop = 0; }
    playSettingsEnter('in');
  }

  function openSettingsFromExternal(target, origin) {
    target = target || {};
    origin = origin || null;
    if (AR.UI && AR.UI.show && AR.UI.currentView && AR.UI.currentView() !== 'settings') {
      AR.UI.show('settings');
    }
    settingsNavStack = [];
    settingsExternalOrigin = origin;
    applySettingsLoc({ cat: target.cat || null, sub: target.sub || null, semId: target.semId || null }, 0);
    playSettingsEnter('in');
    if (target.cat === 'whisper') { maybePromptWhisperUnlock(); }
  }

  /** 从二级页回设置首页（返回条 / 返回键 / 侧滑都用它） */
  function settingsGoHome() {
    if (settingsCat === 'whisper' && AR.Whisper && AR.Whisper.relock) {
      try { AR.Whisper.relock(); } catch (e) { }
    }
    whisperSettingsSub = null;
    syncdataSub = null;
    scheduleSub = null;
    notifySub = null;
    courseMgrSemId = null;
    settingsNavStack = [];
    settingsExternalOrigin = null;
    settingsCat = null;
    renderSettings();
    var b = $('settingsBody');
    if (b) { b.scrollTop = 0; }
    playSettingsEnter('out');
  }

  /**
   * 返回键 / 侧滑：严格按返回栈逐级回退并恢复滚动位置；
   * 若为外部页面跳入且已退到底，则回到外部来源页面/外挂。
   */
  function settingsBackStep() {
    if (!settingsCat) { return false; }
    if (settingsNavStack.length) {
      var prev = settingsNavStack.pop();
      applySettingsLoc(prev, prev.scrollTop);
      playSettingsEnter('out');
      return true;
    }
    if (settingsExternalOrigin) {
      var orig = settingsExternalOrigin;
      resetSettingsHome();
      if (orig.type === 'whisper' && AR.Whisper && AR.Whisper.open) {
        try { AR.Whisper.open(); } catch (eW) { }
      } else if (orig.type === 'pocket' && AR.Pocket && AR.Pocket.open) {
        try { AR.Pocket.open(); } catch (eP) { }
      } else if (orig.type === 'view' && orig.view && AR.UI && AR.UI.show) {
        AR.UI.show(orig.view);
      } else {
        renderSettings();
      }
      return true;
    }
    settingsGoHome();
    return true;
  }

  /** 从别处进设置：回到分类首页（并清掉搜索框与返回栈） */
  function resetSettingsHome() {
    if (settingsCat === 'whisper' && AR.Whisper && AR.Whisper.relock) {
      try { AR.Whisper.relock(); } catch (e) { }
    }
    whisperSettingsSub = null;
    syncdataSub = null;
    scheduleSub = null;
    notifySub = null;
    courseMgrSemId = null;
    settingsNavStack = [];
    settingsExternalOrigin = null;
    settingsCat = null;
    settingsSearchQ = '';
  }

  function renderSettingsHome(grid) {
    grid.appendChild(settingsSearchBox());
    var list = el('<div class="set-home"></div>');
    var cats = settingsCats();
    for (var i = 0; i < cats.length; i++) {
      (function (cat) {
        var card = el('<div class="set-cat" id="set-' + cat.key + '" data-key="' + cat.key + '"></div>');
        var head = el('<button class="set-cat-head" type="button">'
          + setIconBadge(cat.icon, 'set-cat-ico')
          + '<span class="set-cat-main"><b>' + esc(cat.label) + '</b><i>' + esc(cat.desc) + '</i></span>'
          + '<span class="set-cat-go">进入 ›</span></button>');
        head.addEventListener('click', function () {
          AR.Bridge.haptic('light', head);
          openSettingsCat(cat.key);
        });
        card.appendChild(head);
        if (cat.quick) {
          var q = cat.quick();
          if (q) { card.appendChild(q); }
        }
        list.appendChild(card);
      })(cats[i]);
    }
    grid.appendChild(list);
  }

  function renderSettingsDetail(grid) {
    var cats = settingsCats();
    var cat = null;
    for (var i = 0; i < cats.length; i++) { if (cats[i].key === settingsCat) { cat = cats[i]; } }
    if (!cat) { settingsCat = null; whisperSettingsSub = null; syncSettingsHeader(); renderSettingsHome(grid); return; }
    /**
     * v0.4.1：「数据与同步」不再用顶部滑块切页内标签 —— 各面板从上到下平铺。
     * v0.4.6：这里以前是**硬编码**四个面板，导致新加的「云同步」怎么注册都不显示；
     * 现在改成显式清单，加面板只改这一行（与 cat.panels 保持同步，含「回收站」）。
     */
    if (cat.key === 'syncdata') {
      if (syncdataSub === 'archive') {
        var hostArc = el('<div class="set-detail is-single" id="set-archive"></div>');
        hostArc.appendChild(panelArchiveDetail());
        grid.appendChild(hostArc);
      } else if (syncdataSub === 'trash') {
        var hostTr = el('<div class="set-detail is-single" id="set-trash"></div>');
        hostTr.appendChild(panelTrash());
        grid.appendChild(hostTr);
      } else if (syncdataSub === 'conflicts') {
        var hostCf = el('<div class="set-detail is-single" id="set-conflicts"></div>');
        hostCf.appendChild(panelConflicts());
        grid.appendChild(hostCf);
      } else if (syncdataSub === 'history') {
        var hostHis = el('<div class="set-detail is-single" id="set-history"></div>');
        hostHis.appendChild(panelHistory());
        grid.appendChild(hostHis);
      } else if (syncdataSub === 'semesters') {
        var hostSem = el('<div class="set-detail is-single" id="set-syncdata-semesters"></div>');
        hostSem.appendChild(panelSemesterManager('syncdata'));
        grid.appendChild(hostSem);
      } else if (syncdataSub === 'courses') {
        var hostCm = el('<div class="set-detail is-single" id="set-syncdata-courses"></div>');
        hostCm.appendChild(panelCourseManager(courseMgrSemId));
        grid.appendChild(hostCm);
      } else {
        var host0 = el('<div class="set-detail" id="set-' + cat.key + '"></div>');
        var SYNC_PANELS = [panelCloudSync, panelSync, panelArchiveTrashEntry, panelData];
        for (var q = 0; q < SYNC_PANELS.length; q++) {
          try {
            host0.appendChild(SYNC_PANELS[q]());
          } catch (e) {
            // 单个面板炸了不能让整页空白：写一行提示，把错误也带出来（便于用户回报）
            host0.appendChild(el('<p class="muted" style="color:var(--danger)">面板 ' + q + ' 渲染失败：'
              + esc(String(e && e.message ? e.message : e)) + '</p>'));
          }
        }
        grid.appendChild(host0);
      }
    } else if (cat.key === 'course' && scheduleSub === 'semesters') {
      var hostScSem = el('<div class="set-detail is-single" id="set-sem-mgr"></div>');
      hostScSem.appendChild(panelSemesterManager('course'));
      grid.appendChild(hostScSem);
    } else if (cat.key === 'course' && scheduleSub === 'courses') {
      var hostCm = el('<div class="set-detail is-single" id="set-course-mgr"></div>');
      hostCm.appendChild(panelCourseManager(courseMgrSemId));
      grid.appendChild(hostCm);
    } else if (cat.key === 'notify' && notifySub === 'more') {
      var hostNm = el('<div class="set-detail is-single" id="set-notify-more"></div>');
      hostNm.appendChild(panelNotifyMore());
      grid.appendChild(hostNm);
    } else {
      var host = el('<div class="set-detail' + (cat.panels.length === 1 ? ' is-single' : '') + '" id="set-' + cat.key + '"></div>');
      for (var p = 0; p < cat.panels.length; p++) {
        var pNode = cat.panels[p]();
        if (pNode) { host.appendChild(pNode); }
      }
      grid.appendChild(host);
    }
    // 搜索点进来的高亮
    if (pendingHighlight) {
      var hitTarget = null;
      if (pendingHighlight.charAt(0) === '#') {
        try { hitTarget = grid.querySelector(pendingHighlight); } catch (eh) { hitTarget = null; }
      }
      if (!hitTarget) {
        var lab = pendingHighlight.slice(0, 16);
        var cand = grid.querySelectorAll('.setting-row, .field, .field-label, .slider-row, .btn, .set-section');
        for (var c = 0; c < cand.length; c++) {
          if ((cand[c].textContent || '').indexOf(lab) >= 0) {
            hitTarget = cand[c];
            break;
          }
        }
      }
      if (hitTarget) {
        hitTarget.classList.add('set-hit-flash');
        try { hitTarget.scrollIntoView({ block: 'center' }); } catch (e) { }
      }
      pendingHighlight = '';
    }
  }

  function renderSettings() {
    ensure();
    var grid = $('settingsGrid');
    if (!grid) { return; }
    // 重渲染前把还挂着的搜索防抖收掉，别让它去画已经脱离文档的命中清单
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
    syncSettingsHeader();
    var body = $('settingsBody');
    /**
     * 搜索点进来时 pendingHighlight 非空：renderSettingsDetail 会把命中项
     * scrollIntoView 到视野中央。这里必须**跳过滚动还原**，否则
     * body.scrollTop = keepScroll（搜索框在顶部，通常≈0）会把命中项又滚出视野 ——
     * 用户看到的就是「点了搜索没反应」。
     */
    var restoreScroll = !settingsSearchQ && !pendingHighlight;
    var keepScroll = (body && restoreScroll) ? body.scrollTop : 0;
    grid.innerHTML = '';
    if (settingsCat) { renderSettingsDetail(grid); }
    else { renderSettingsHome(grid); }
    // 面板全部插进 DOM 之后再对齐分段控件的滑块
    if (AR.UI.enhanceSegmented) { AR.UI.enhanceSegmented(grid); }
    else if (AR.UI.syncSegments) { AR.UI.syncSegments(grid); }
    if (AR.Pickers && AR.Pickers.enhance) {
      try { AR.Pickers.enhance(grid); } catch (ePk) { }
    }
    // 局部重渲染也要保住滚动位置（不然拨个开关就跳回顶部）；
    // 但搜索跳转要保留 scrollIntoView 的结果，不能还原。
    if (body && restoreScroll) { body.scrollTop = keepScroll; }
  }

  /**
   * v0.4.0：左侧分类栏已经删掉了 —— 设置只剩「分类首页 → 二级页 → 返回」这一条路。
   * 原来的 SETTINGS_SECTIONS 常量（分类导航的数据源）和 renderSettingsNav()
   * 空实现都一并删除：全仓库 grep 过，零调用点（index.html 里也没有 .settings-nav 节点）。
   */

  /**
   * 开发者模式的总开关（**唯一入口**：长按底部导航的「设置」，800ms）。
   *
   * 规则（v0.4.1a 起）：
   *   · 默认关闭；开启后在设置分类页**多出一个独立的「开发者模式」分类**（无高频项）；
   *   · 开启 / 关闭都**不跳转**，停在当前页面 —— 分类列表自己会多一项 / 少一项；
   *   · 再长按一次关闭；若此刻正停在该分类的二级页，退回分类首页（否则会停在已消失的页面上）。
   *
   * 绑在底部导航按钮上，而它**不在** renderSettings() 重建的 DOM 里，
   * 所以这一处监听只需要绑一次（用标记位防重复）。
   */
  function bindSettingsLongPress(btn) {
    if (!btn || btn.__devLongPressBound) { return; }
    btn.__devLongPressBound = true;

    var timer = null, fired = false, x0 = 0, y0 = 0, pid = null;
    function cancel() {
      if (timer) { clearTimeout(timer); timer = null; }
      pid = null;
    }
    // 长按在桌面端会弹右键菜单，屏蔽掉；触发后吞掉紧随其后的松手点击，防止误跳进设置页
    btn.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    btn.addEventListener('click', function (ev) {
      if (fired) {
        fired = false;
        if (ev.preventDefault) { ev.preventDefault(); }
        if (ev.stopPropagation) { ev.stopPropagation(); }
        if (ev.stopImmediatePropagation) { ev.stopImmediatePropagation(); }
      }
    }, true);
    btn.addEventListener('pointerdown', function (ev) {
      if (ev.button != null && ev.button !== 0) { return; }
      cancel();
      fired = false;
      x0 = ev.clientX; y0 = ev.clientY;
      pid = ev.pointerId;
      timer = setTimeout(function () {
        timer = null;
        pid = null;
        fired = true;
        toggleDevMode(btn);
      }, 800);
    });
    btn.addEventListener('pointermove', function (ev) {
      if (!timer || (pid != null && ev.pointerId !== pid)) { return; }
      if (Math.abs(ev.clientX - x0) > 10 || Math.abs(ev.clientY - y0) > 10) { cancel(); }
    });
    btn.addEventListener('pointerup', cancel);
    btn.addEventListener('pointercancel', cancel);
    btn.addEventListener('pointerleave', cancel);
  }

  /** 开 / 关开发者模式（不跳页；关闭时若停在该分类则退回首页） */
  function toggleDevMode(btn) {
    var ap = S.settings.appearance;
    var on = !(ap.devMode === true);
    ap.devMode = on;
    AR.Store.save(true);
    AR.Bridge.haptic('heavy', btn);

    // 关掉时，如果正停在「开发者模式」二级页，这一页马上就不存在了 → 退回分类首页。
    // 停在别的分类 / 首页时什么都不动，符合"默认不跳转"。
    if (!on && settingsCat === 'dev') { settingsCat = null; }

    // 只有当前就在设置页时才重渲染；不在设置页的话，下次进入设置自然会带上新分类。
    if (AR.UI && AR.UI.currentView && AR.UI.currentView() === 'settings') {
      renderSettings();
      if (on) {
        var body = $('settingsBody');
        if (body) { body.scrollTop = body.scrollHeight; }   // 新分类在列表最后，滚过去看一眼
        playSettingsEnter();
      }
    }

    if (AR.UI && AR.UI.toast) {
      AR.UI.toast(on
        ? '开发者模式已开启：设置里多了「开发者模式」分类'
        : '开发者模式已关闭');
    }
  }

  /* Whisper：入口在长按底栏「导入 / 我的」；设置用应用原生组件，按分组分层展示 */
  function panelWhisper(forceSub) {
    var activeSub = (forceSub !== undefined) ? forceSub : whisperSettingsSub;
    if (!bioSubBound && AR.Bridge && AR.Bridge.onBiometricReady) {
      bioSubBound = true;
      AR.Bridge.onBiometricReady(function () {
        if (settingsCat === 'whisper' && AR.UI && AR.UI.currentView && AR.UI.currentView() === 'settings') {
          renderSettings();
        }
      });
    }
    var box = el('<div></div>');
    if (!AR.Whisper || !AR.Whisper.state) {
      box.appendChild(el('<p class="muted" style="margin:6px 0 0;font-size:12px">Whisper 还没加载好</p>'));
      return panel('Whisper', box, 'whisper');
    }
    var W = AR.Whisper;
    var WS = W.state();
    if (!WS || !WS.theme) {
      box.appendChild(el('<p class="muted" style="margin:6px 0 0;font-size:12px">正在加载 Whisper 设置…</p>'));
      if (W.whenReady) {
        W.whenReady(function () {
          if (settingsCat === 'whisper' && AR.UI && AR.UI.currentView && AR.UI.currentView() === 'settings') {
            renderSettings();
          }
        });
      }
      return panel('Whisper', box, 'whisper');
    }
    var ls = W.lockState ? W.lockState() : null;
    if (ls && ls.enabled && !ls.unlocked && (ls.hasPin || ls.bio)) {
      box.appendChild(el('<p class="muted" style="margin:4px 0 12px;font-size:12.5px">Whisper 已上锁，验证解锁后才能修改外观、安全或数据设置。</p>'));
      var unlockBtn = el('<button class="btn primary" type="button" style="width:100%">验证解锁 Whisper</button>');
      unlockBtn.addEventListener('click', function () {
        AR.Bridge.haptic('light', unlockBtn);
        if (W.openLock) {
          W.openLock(function () { renderSettings(); });
        }
      });
      box.appendChild(unlockBtn);
      return panel('Whisper', box, 'whisper');
    }
    function commit() { W.save(WS); W.apply(); }
    function addSeg(label, opts, current, onPick) {
      box.appendChild(el('<div class="field-label">' + esc(label) + '</div>'));
      box.appendChild(segmented(opts, current, function (v) { onPick(v); }));
    }
    function addToggle(label, desc, get, set) {
      var r = el('<div class="setting-row"><div class="setting-text"><div class="t">' + esc(label) + '</div><div class="d">' + esc(desc) + '</div></div>'
        + '<label class="switch"><input type="checkbox"' + (get() ? ' checked' : '') + '><span class="track"></span><span class="knob"></span></label></div>');
      var inp = r.querySelector('input');
      inp.addEventListener('change', function () {
        AR.Bridge.haptic('light', r);
        set(inp.checked, inp);
      });
      box.appendChild(r);
    }
    function ensureCardCfg() {
      if (!WS.opts.card || typeof WS.opts.card !== 'object') { WS.opts.card = {}; }
      var c = WS.opts.card;
      if (c.ratio !== '3:4' && c.ratio !== '1:1') { c.ratio = 'auto'; }
      if (typeof c.frame !== 'boolean') { c.frame = false; }
      if (typeof c.renderMd !== 'boolean') { c.renderMd = true; }
      if (typeof c.showDate !== 'boolean') { c.showDate = true; }
      if (typeof c.showTime !== 'boolean') { c.showTime = false; }
      if (typeof c.showFooter !== 'boolean') { c.showFooter = false; }
      if (typeof c.showPersona !== 'boolean') { c.showPersona = false; }
      if (typeof c.showComments !== 'boolean') { c.showComments = true; }
      if (typeof c.showMedia !== 'boolean') { c.showMedia = true; }
      return c;
    }
    function whBioName() {
      var plat = (AR.Bridge && AR.Bridge.platform) ? AR.Bridge.platform() : '';
      if (plat === 'macos') { return 'Touch ID / 系统密码'; }
      if (plat === 'windows') { return 'Windows Hello'; }
      return '生物识别';
    }

    var canBio = !!(AR.Bridge && AR.Bridge.canBiometric && AR.Bridge.canBiometric());
    var bioName = whBioName();
    var cardCfg = ensureCardCfg();
    var whSyncCfg = (AR.Sync && AR.Sync.config) ? AR.Sync.config() : null;
    var whCloudReady = !!(AR.Sync && AR.Sync.isConfigured && AR.Sync.isConfigured());

    if (!activeSub) {
      var modeLabel = ({ app: '跟随应用', paper: '纸', night: '夜' })[WS.theme.mode || 'app'] || '跟随应用';
      var dotColors = [WS.theme.base.dark, WS.theme.base.light, WS.theme.accent.a1, WS.theme.accent.a2, WS.theme.accent.a3];
      var dotHtml = dotColors.map(function (c) {
        return '<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + esc(c) + ';border:1px solid var(--glass-stroke);margin-right:3px;vertical-align:middle"></span>';
      }).join('');
      var shelfLbl = ({ hero: '书架', grid2: '双列', min: '极简' })[WS.opts.shelf || 'hero'] || '书架';
      var layoutLbl = WS.opts.layout === 'C' ? '卡片流' : '纸感';
      var fontLbl = WS.opts.font === 'serif' ? '衬线宋' : '手机字体';
      var mdLbl = WS.opts.mdEnabled !== false ? 'Markdown 开' : '纯文本';
      var cardFlags = ['frame', 'renderMd', 'showDate', 'showTime', 'showComments', 'showMedia', 'showPersona', 'showFooter'];
      var cardOnCnt = 0;
      for (var fi = 0; fi < cardFlags.length; fi++) { if (cardCfg[cardFlags[fi]]) { cardOnCnt++; } }
      var ratioLbl = ({ auto: '自适应', '3:4': '3:4', '1:1': '1:1' })[cardCfg.ratio] || '自适应';
      var secDesc = (WS.lock && WS.lock.enabled ? '锁屏已开启' : '锁屏已关闭')
        + ' · ' + (WS.lock && WS.lock.hash ? '已设 PIN' : '未设 PIN')
        + ' · ' + (canBio ? (bioName + (WS.lock && WS.lock.bio ? '开' : '关')) : '无硬件生物识别');
      var syncDesc = whCloudReady && whSyncCfg
        ? ((whSyncCfg.syncWhisperEnabled !== false ? '日记云同步开' : '日记云同步关')
          + ' · ' + (whSyncCfg.syncWhisperMedia !== false ? '图片同步开' : '图片同步关'))
        : '未配置云同步 · 导入 / 导出 / 回收站';

      var subCards = [
        { key: 'appearance', icon: 'prefs', label: '外观与配色', desc: '模式：' + modeLabel + ' · 自定义 7 项色彩与背景', extra: dotHtml },
        { key: 'reading', icon: 'reading', label: '阅读与写作', desc: shelfLbl + ' · ' + layoutLbl + ' · ' + fontLbl + ' · ' + mdLbl },
        { key: 'card', icon: 'card', label: '生成图片默认项', desc: '默认比例 ' + ratioLbl + ' · 已开启 ' + cardOnCnt + '/' + cardFlags.length + ' 项元素' },
        { key: 'security', icon: 'security', label: '锁屏与安全', desc: secDesc },
        { key: 'sync', icon: 'syncdata', label: '同步与数据', desc: syncDesc }
      ];

      var gridWrap = el('<div style="display:flex;flex-direction:column;gap:10px;margin-top:2px"></div>');
      for (var si = 0; si < subCards.length; si++) {
        (function (sc) {
          var card = el('<div class="set-cat" data-wh-sub="' + esc(sc.key) + '"></div>');
          var head = el('<button class="set-cat-head" type="button">'
            + setIconBadge(sc.icon, 'set-cat-ico')
            + '<span class="set-cat-main"><b>' + esc(sc.label) + '</b><i>' + esc(sc.desc) + '</i>'
            + (sc.extra ? '<span style="display:block;margin-top:4px">' + sc.extra + '</span>' : '')
            + '</span>'
            + '<span class="set-cat-go">进入 ›</span></button>');
          head.addEventListener('click', function () {
            AR.Bridge.haptic('light', head);
            openWhisperSub(sc.key);
          });
          card.appendChild(head);
          gridWrap.appendChild(card);
        })(subCards[si]);
      }
      box.appendChild(gridWrap);
      box.appendChild(el('<p class="muted" style="margin:12px 0 0;font-size:12px">热力图大小跟随「外观与布局 → 外观显示 → 热力图大小」的全局设置；日记数据独立加密存储，与主课表同步及「清空所有数据」完全隔离。</p>'));
      return panel('Whisper', box, 'whisper');
    }

    if (activeSub === 'appearance') {
      box.appendChild(el('<div class="field-label">模式</div>'));
      box.appendChild(segmented([
        { label: '跟随应用', value: 'app' }, { label: '纸', value: 'paper' }, { label: '夜', value: 'night' }
      ], WS.theme.mode || 'app', function (v) { WS.theme.mode = v; WS.theme.name = ''; commit(); }));

      var tokens = [
        ['主文字 / 深色', 'base', 'dark'], ['浅色背景', 'base', 'light'], ['次级灰', 'base', 'mid'], ['微妙背景', 'base', 'subtle'],
        ['主强调', 'accent', 'a1'], ['次强调', 'accent', 'a2'], ['第三强调', 'accent', 'a3']
      ];
      for (var ti = 0; ti < tokens.length; ti++) {
        (function (tk) {
          var cur = WS.theme[tk[1]][tk[2]];
          var row = el('<div class="setting-row"><div class="setting-text"><div class="t">' + esc(tk[0]) + '</div><div class="d">' + String(cur).toUpperCase() + '</div></div></div>');
          var dot = el('<span style="display:inline-block;width:18px;height:18px;border-radius:50%;background:' + cur + ';border:1px solid var(--glass-stroke)"></span>');
          var btn = el('<button class="chip-btn" type="button">选色</button>');
          btn.addEventListener('click', function () {
            AR.Bridge.haptic('light', btn);
            AR.UI.openColorPicker(cur, function (hex) {
              WS.theme[tk[1]][tk[2]] = hex;
              WS.theme.name = '';
              cur = hex;
              dot.style.background = hex;
              row.querySelector('.d').textContent = String(hex).toUpperCase();
              commit();
            });
          });
          var right = el('<div style="display:flex;align-items:center;gap:8px"></div>');
          right.appendChild(dot); right.appendChild(btn);
          row.appendChild(right);
          box.appendChild(row);
        })(tokens[ti]);
      }
      return panel('Whisper · 外观与配色', box, 'whisper');
    }

    if (activeSub === 'reading') {
      box.appendChild(el('<div class="field-label">列表与阅读</div>'));
      addSeg('列表样式', [{ label: '书架', value: 'hero' }, { label: '双列', value: 'grid2' }, { label: '极简', value: 'min' }], WS.opts.shelf, function (v) { WS.opts.shelf = v; commit(); });
      addSeg('排版', [{ label: '纸感', value: 'A' }, { label: '卡片流', value: 'C' }], WS.opts.layout, function (v) { WS.opts.layout = v; commit(); });
      addSeg('正文字体', [{ label: '手机字体', value: 'ui' }, { label: '衬线宋', value: 'serif' }], WS.opts.font === 'serif' ? 'serif' : 'ui', function (v) { WS.opts.font = v; commit(); });
      addSeg('按日期分组', [{ label: '开', value: 'on' }, { label: '关', value: 'off' }], WS.opts.grouped ? 'on' : 'off', function (v) { WS.opts.grouped = v === 'on'; commit(); });
      addSeg('菜单样式', [{ label: '列表', value: 'list' }, { label: '动作格', value: 'grid' }], WS.opts.menu, function (v) { WS.opts.menu = v; commit(); });
      addSeg('写作样式', [{ label: '底部', value: 'sheet' }, { label: '全屏', value: 'full' }], WS.opts.composer, function (v) { WS.opts.composer = v; commit(); });
      addSeg('进入动效', [{ label: '开', value: 'on' }, { label: '关', value: 'off' }], WS.opts.enterFx === false ? 'off' : 'on', function (v) { WS.opts.enterFx = v === 'on'; commit(); });
      addSeg('双击条目快捷操作', [
        { label: '编辑', value: 'edit' },
        { label: '评论', value: 'comment' },
        { label: '复制', value: 'copy' },
        { label: '菜单', value: 'menu' },
        { label: '关', value: 'off' }
      ], WS.opts.dblTapAction || 'edit', function (v) { WS.opts.dblTapAction = v; commit(); });
      addToggle('启用 Markdown 格式', '正文支持 **加粗**、# 标题、> 引用、列表与高亮', function () { return WS.opts.mdEnabled !== false; }, function (v) { WS.opts.mdEnabled = v; commit(); });
      addToggle('显示写作格式条', '在写作与编辑栏下方显示 Markdown 快捷格式按钮', function () { return WS.opts.mdToolbar !== false; }, function (v) { WS.opts.mdToolbar = v; commit(); });
      addToggle('复制纯文本附带时间与元信息', '关闭时仅复制正文纯文本（默认）；开启后附带日期、本名与追记', function () { return WS.opts.copyWithMeta === true; }, function (v) { WS.opts.copyWithMeta = v; commit(); });
      return panel('Whisper · 阅读与写作', box, 'whisper');
    }

    if (activeSub === 'card') {
      box.appendChild(el('<div class="field-label">生成图片默认项</div>'));
      addSeg('默认卡片比例', [{ label: '自适应', value: 'auto' }, { label: '3:4', value: '3:4' }, { label: '1:1', value: '1:1' }], cardCfg.ratio, function (v) {
        ensureCardCfg().ratio = v;
        commit();
      });
      var cardItems = [
        ['frame', '卡片圆角外框与阴影', '外围留白并绘制纸张卡片阴影'],
        ['renderMd', '卡片渲染 Markdown', '在生成图片中按排版效果绘制加粗、标题、列表等'],
        ['showDate', '显示日期与星期', '卡片顶部显示月日与星期栏'],
        ['showTime', '显示具体时间', '每段正文上方显示 HH:mm'],
        ['showComments', '显示追记评论', '在卡片内附带条目下的追记'],
        ['showMedia', '显示附带配图', '将条目配图一并绘入导出卡片'],
        ['showPersona', '显示 Persona 署名', '卡片底部附带当前条目署名'],
        ['showFooter', '显示底部标识与本名', '卡片底栏显示日记本名与 Whisper 标识']
      ];
      for (var ci = 0; ci < cardItems.length; ci++) {
        (function (item) {
          addToggle(item[1], item[2], function () { return !!ensureCardCfg()[item[0]]; }, function (v) {
            ensureCardCfg()[item[0]] = v;
            commit();
          });
        })(cardItems[ci]);
      }
      return panel('Whisper · 生成图片默认项', box, 'whisper');
    }

    if (activeSub === 'security') {
      box.appendChild(el('<div class="field-label">安全</div>'));
      addToggle('锁屏', '进入 Whisper 需要 PIN' + (canBio ? (' 或 ' + bioName) : ''), function () { return !!(WS.lock && WS.lock.enabled); }, function (v, inp) {
        if (v && !WS.lock.hash && !(canBio && WS.lock.bio)) {
          if (inp) { inp.checked = false; }
          AR.UI.toast('请先设置 6 位 PIN');
          if (W.openLock) {
            W.openLock(function () {
              var st2 = W.state ? W.state() : null;
              if (st2 && st2.lock && (st2.lock.hash || (canBio && st2.lock.bio))) {
                st2.lock.enabled = true;
                W.save(st2);
                W.apply();
              }
              renderSettings();
            });
          }
          return;
        }
        WS.lock.enabled = v;
        commit();
      });
      if (canBio) {
        addToggle(bioName, '使用 ' + bioName + ' 快速解锁（创建或解锁私密笔记本须先设 PIN）', function () { return !!(WS.lock && WS.lock.bio); }, function (v) { WS.lock.bio = v; commit(); });
      } else {
        box.appendChild(el('<p class="muted" style="margin:6px 0 0;font-size:12px">当前设备仅支持 PIN 锁屏；创建或解锁私密笔记本须先设置 6 位 PIN。</p>'));
      }
      addToggle('切屏时自动恢复模糊', '应用失去焦点或切到后台时，特殊隐藏日记本已展开的内容自动重新模糊', function () { return !(WS.opts && WS.opts.blurOnHide === false); }, function (v) { WS.opts.blurOnHide = v; commit(); });
      var pinBtn = el('<button class="btn" type="button" style="width:100%;margin-top:10px">' + (WS.lock && WS.lock.hash ? '修改 PIN' : '设置 PIN') + '</button>');
      pinBtn.addEventListener('click', function () {
        AR.Bridge.haptic('light', pinBtn);
        if (W.changePin && WS.lock && WS.lock.hash) { W.changePin(); }
        else if (W.openLock) { W.openLock(function () { renderSettings(); }); }
      });
      box.appendChild(pinBtn);
      return panel('Whisper · 锁屏与安全', box, 'whisper');
    }

    box.appendChild(el('<div class="field-label">数据与同步</div>'));
    if (!whCloudReady) {
      var cfgTip = el('<div class="list-item" style="margin:4px 0 8px;align-items:center;justify-content:space-between;gap:10px">'
        + '<span class="msg muted" style="font-size:12.5px">尚未配置端到端加密云同步</span>'
        + '<button class="chip-btn" type="button" id="whGoCloudCfg">去配置 ›</button></div>');
      cfgTip.querySelector('#whGoCloudCfg').addEventListener('click', function () {
        AR.Bridge.haptic('light', cfgTip);
        openCloudSyncConfig();
      });
      box.appendChild(cfgTip);
    }
    if (whSyncCfg && AR.Sync && AR.Sync.setConfig) {
      addToggle('日记云同步', '仅日记改动时同步日记（与课表/配置独立）', function () { return whSyncCfg.syncWhisperEnabled !== false; }, function (v) {
        AR.Sync.setConfig({ syncWhisperEnabled: v });
        whSyncCfg.syncWhisperEnabled = v;
      });
      addToggle('同步日记图片（云端压缩）', '设备内始终展示原图；关闭后云同步只传日记文字', function () { return whSyncCfg.syncWhisperMedia !== false; }, function (v) {
        AR.Sync.setConfig({ syncWhisperMedia: v });
        whSyncCfg.syncWhisperMedia = v;
      });
    }
    var row = el('<div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap"></div>');
    var bTrash = el('<button class="btn" type="button" style="flex:1 1 0">回收站</button>');
    bTrash.addEventListener('click', function () { AR.Bridge.haptic('light', bTrash); W.openTrash(); });
    var bExport = el('<button class="btn" type="button" style="flex:1 1 0">导出日记</button>');
    var bImport = el('<button class="btn" type="button" style="flex:1 1 0">导入日记</button>');
    var bSync = el('<button class="btn sync-prog-btn" type="button" style="flex:1 1 100%;margin-top:2px"><span class="sync-prog-fill"></span><span class="sync-prog-label">立即同步 Whisper</span></button>');
    function setWhBtnProg(pct, text) {
      var f = bSync.querySelector('.sync-prog-fill');
      var l = bSync.querySelector('.sync-prog-label');
      if (f) { f.style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + '%'; }
      if (l && text != null) { l.textContent = text; }
    }
    bSync.addEventListener('click', function () {
      AR.Bridge.haptic('light', bSync);
      if (!AR.Sync || !AR.Sync.isConfigured || !AR.Sync.isConfigured()) {
        AR.UI.openModal({
          title: '尚未配置云同步',
          sub: 'Whisper 与课表共用同一套端到端加密云同步配置',
          body: '<p class="muted">先填好服务地址、同步令牌与加密口令，就可以一键同步 Whisper 日记与配图。</p>',
          actions: [
            { label: '稍后', onClick: function (c) { c(); } },
            { label: '去配置云同步', kind: 'primary', onClick: function (c) { c(); openCloudSyncConfig(); } }
          ]
        });
        return;
      }
      if (!W.syncNow) { return; }
      bSync.disabled = true;
      setWhBtnProg(10, '准备同步…');
      Promise.resolve(W.syncNow(function (pct, txt) {
        setWhBtnProg(pct, txt || '同步中…');
      })).then(function (res) {
        if (res && res.skipped) {
          bSync.disabled = false;
          setWhBtnProg(0, '立即同步 Whisper');
          AR.UI.toast('同步未就绪，请稍后再试');
          return;
        }
        var info = whisperSyncResultMessage(res, 'Whisper 同步完成');
        setWhBtnProg(100, info.label);
        AR.UI.toast(info.msg);
        setTimeout(function () {
          bSync.disabled = false;
          setWhBtnProg(0, '立即同步 Whisper');
          if (settingsCat === 'whisper' && AR.UI && AR.UI.currentView && AR.UI.currentView() === 'settings') {
            renderSettings();
          }
        }, 500);
      }, function (err) {
        bSync.disabled = false;
        setWhBtnProg(0, '立即同步 Whisper');
        AR.UI.toast((err && err.message) ? ('同步失败：' + err.message) : '同步失败');
      });
    });
    bExport.addEventListener('click', function () {
      AR.Bridge.haptic('light', bExport);
      if (W.openExport) { W.openExport(); } else if (W.exportCurrent) { W.exportCurrent(); }
    });
    bImport.addEventListener('click', function () {
      AR.Bridge.haptic('light', bImport);
      if (W.openImport) { W.openImport(); }
    });
    row.appendChild(bTrash); row.appendChild(bExport); row.appendChild(bImport); row.appendChild(bSync);
    box.appendChild(row);
    var bReset = el('<button class="btn" type="button" style="width:100%;margin-top:8px;color:var(--danger,#e5484d)">清空 Whisper 数据</button>');
    bReset.addEventListener('click', function () {
      AR.Bridge.haptic('warn', bReset);
      var hasCloud = !!(AR.Sync && AR.Sync.isConfigured && AR.Sync.isConfigured());
      function runReset(clearCloud) {
        Promise.resolve(W.reset ? W.reset({ clearCloud: !!clearCloud }) : null).then(function () {
          AR.UI.toast(clearCloud ? '已清空本机与云端 Whisper 数据' : '已清空本机 Whisper 数据');
          renderSettings();
        }, function (err) {
          AR.UI.toast('清空失败：' + ((err && err.message) || '请稍后再试'));
        });
      }
      if (!hasCloud) {
        AR.UI.confirmDanger({
          title: '清空 Whisper 数据？',
          text: '将永久删除本机所有日记本、条目和署名，不可恢复。',
          okLabel: '仅清空本机',
          onOk: function () { runReset(false); }
        });
        return;
      }
      AR.UI.openModal({
        title: '清空 Whisper 数据？',
        sub: '已配置云同步，请选择清理范围',
        body: '<p class="muted">「清空本机 + 云端」会写入墓碑并覆盖云端日记，其他设备同步后也会清空；「仅清空本机」只清除当前设备，下次同步仍会从云端拉回。</p>',
        actions: [
          { label: '仅清空本机', onClick: function (close) { close(); runReset(false); } },
          { label: '清空本机 + 云端', kind: 'danger', onClick: function (close) { close(); runReset(true); } }
        ]
      });
    });
    box.appendChild(bReset);
    return panel('Whisper · 同步与数据', box, 'whisper');
  }

  /* Pocket：与 Whisper 一致，首次双击底栏「我的 / 导入」进入后解锁；独立单页丰富设置 */
  /* ── Pocket 设置：4 张独立平铺卡片（与 Whisper 区分，不加三级页） ── */
  function pocketPanelCtx() {
    if (!(AR.Pocket && !AR.Pocket.__isStub)) { return null; }
    var PK = AR.Pocket;
    var pf = (PK.getPrefs && PK.getPrefs()) || {
      themeMode: 'app', font: 'sans', defaultScope: 'smart:all',
      sortBy: 'updated', sortDir: 'desc', density: 'comfortable',
      mdEnabled: true, mdToolbar: true, confirmExit: true,
      useBio: true, autoRelock: true, autoDownloadLimitMb: 10
    };
    return {
      PK: PK,
      pf: pf,
      lk: (PK.lockInfo && PK.lockInfo()) || { hasPin: false, hasLocalPin: false, privFolderCount: 0 },
      syncCfg: (AR.Sync && AR.Sync.config) ? AR.Sync.config() : {},
      cloudReady: !!(AR.Sync && AR.Sync.isConfigured && AR.Sync.isConfigured()),
      canBio: !!(AR.Bridge && AR.Bridge.canBiometric && AR.Bridge.canBiometric()),
      rerender: function () {
        if (settingsCat === 'pocket' && AR.UI && AR.UI.currentView && AR.UI.currentView() === 'settings') {
          renderSettings();
        }
      },
      savePatch: function (patch, rePaint) {
        if (PK.setPrefs) { pf = PK.setPrefs(patch) || pf; }
        if (rePaint && settingsCat === 'pocket' && AR.UI && AR.UI.currentView && AR.UI.currentView() === 'settings') {
          renderSettings();
        }
      },
      addSeg: function (target, label, opts, current, onPick, first) {
        target.appendChild(el('<div class="field-label"' + (first ? '' : ' style="margin-top:10px"') + '>' + esc(label) + '</div>'));
        target.appendChild(segmented(opts, current, function (v) { onPick(v); }));
      },
      addToggle: function (target, label, desc, checked, onChange) {
        var r = el('<div class="setting-row"><div class="setting-text"><div class="t">' + esc(label) + '</div>'
          + (desc ? '<div class="d">' + esc(desc) + '</div>' : '') + '</div>'
          + '<label class="switch"><input type="checkbox"' + (checked ? ' checked' : '') + '><span class="track"></span><span class="knob"></span></label></div>');
        var inp = r.querySelector('input');
        inp.addEventListener('change', function () {
          AR.Bridge.haptic('light', r);
          onChange(inp.checked, inp);
        });
        target.appendChild(r);
      }
    };
  }

  function refreshPocketStatsEl(statEl) {
    if (!statEl || !(AR.Pocket && AR.Pocket.storageBreakdown)) { return; }
    function fmtB(n) {
      n = Number(n) || 0;
      if (n < 1024) { return n + ' B'; }
      if (n < 1024 * 1024) { return (n / 1024).toFixed(1) + ' KB'; }
      return (n / (1024 * 1024)).toFixed(2) + ' MB';
    }
    Promise.resolve(AR.Pocket.storageBreakdown()).then(function (st) {
      if (!st || !statEl.isConnected) { return; }
      statEl.textContent = (st.itemCount || 0) + ' 条归档 · ' + (st.folderCount || 0) + ' 个文件夹 · 本地文件副本 '
        + (st.localFileCount || 0) + ' 个（' + fmtB(st.localBytes) + '）';
    }, function () {
      if (statEl.isConnected) { statEl.textContent = '统计暂时不可用'; }
    });
  }

  function panelPocketAppearance() {
    var box = el('<div class="pk-set-wrap"></div>');
    var ctx = pocketPanelCtx();
    if (!ctx) {
      box.appendChild(el('<p class="muted" style="margin:6px 0 0;font-size:12.5px">正在加载 Pocket 设置…</p>'));
      if (AR.Load && AR.Load.ensurePocket) {
        AR.Load.ensurePocket().then(function () {
          if (settingsCat === 'pocket' && AR.UI && AR.UI.currentView && AR.UI.currentView() === 'settings') {
            renderSettings();
          }
        }, function () {
          box.innerHTML = '<p class="muted" style="margin:6px 0 0;font-size:12.5px">Pocket 加载失败，请稍后重试</p>';
        });
      }
      return panel('Pocket', box, 'pocket-appearance');
    }
    var statEl = el('<p class="muted" id="pkSetStats" style="margin:0 0 10px;font-size:12.5px">正在统计本地归档与缓存占用…</p>');
    box.appendChild(statEl);
    var topActs = el('<div class="row gap" style="margin-bottom:12px"></div>');
    var openBtn = el('<button class="btn primary" type="button">打开 Pocket</button>');
    openBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', openBtn);
      if (ctx.PK.open) { ctx.PK.open(); }
    });
    topActs.appendChild(openBtn);
    box.appendChild(topActs);
    setTimeout(function () { refreshPocketStatsEl(statEl); }, 10);

    ctx.addSeg(box, '外观模式', [
      { label: '跟随应用', value: 'app' },
      { label: '纸感浅色', value: 'paper' },
      { label: '夜间深色', value: 'night' }
    ], ctx.pf.themeMode || 'app', function (v) { ctx.savePatch({ themeMode: v }); }, true);
    ctx.addSeg(box, '正文字体', [
      { label: '无衬线', value: 'sans' },
      { label: '衬线宋体', value: 'serif' }
    ], ctx.pf.font === 'serif' ? 'serif' : 'sans', function (v) { ctx.savePatch({ font: v }); });
    ctx.addSeg(box, '列表密度', [
      { label: '舒适', value: 'comfortable' },
      { label: '紧凑', value: 'compact' }
    ], ctx.pf.density === 'compact' ? 'compact' : 'comfortable', function (v) { ctx.savePatch({ density: v }); });
    return panel('外观与排版', box, 'pocket-appearance');
  }

  function panelPocketBrowse() {
    var ctx = pocketPanelCtx();
    if (!ctx) { return null; }
    var box = el('<div class="pk-set-wrap"></div>');
    ctx.addSeg(box, '默认进入视图', [
      { label: '总览', value: 'smart:all' },
      { label: '时间轴', value: 'smart:timeline' },
      { label: '星标', value: 'smart:star' }
    ], ctx.pf.defaultScope || 'smart:all', function (v) { ctx.savePatch({ defaultScope: v }); }, true);
    ctx.addSeg(box, '默认排序', [
      { label: '最近更新', value: 'updated' },
      { label: '创建时间', value: 'created' },
      { label: '名称', value: 'name' },
      { label: '体积', value: 'size' }
    ], ctx.pf.sortBy || 'updated', function (v) { ctx.savePatch({ sortBy: v }); });
    ctx.addToggle(box, '默认升序排列', '关闭时按倒序排列（最新 / 最大在前）', ctx.pf.sortDir === 'asc', function (v) {
      ctx.savePatch({ sortDir: v ? 'asc' : 'desc' });
    });
    ctx.addToggle(box, 'Markdown 渲染', '阅读态将正文按 Markdown 排版显示；关闭后按纯文本显示', ctx.pf.mdEnabled !== false, function (v) {
      ctx.savePatch({ mdEnabled: v });
    });
    ctx.addToggle(box, '显示编辑格式条', '编辑正文时显示底部 Markdown 快捷按钮栏', ctx.pf.mdToolbar !== false, function (v) {
      ctx.savePatch({ mdToolbar: v });
    });
    ctx.addToggle(box, '退出 Pocket 二次确认', '防止误滑或误点退出；关闭后立即返回主界面', ctx.pf.confirmExit !== false, function (v) {
      ctx.savePatch({ confirmExit: v });
    });
    return panel('浏览与编辑', box, 'pocket-browse');
  }

  function panelPocketSecurity() {
    var ctx = pocketPanelCtx();
    if (!ctx) { return null; }
    var box = el('<div class="pk-set-wrap"></div>');
    var pinHint = (ctx.lk.hasPin ? '已设置 6 位 PIN（私密文件夹解锁用）' : '尚未设置 PIN（进入私密文件夹时引导设置）')
      + (ctx.lk.privFolderCount ? (' · 当前 ' + ctx.lk.privFolderCount + ' 个私密文件夹') : '');
    box.appendChild(el('<p class="muted" style="margin:0 0 8px;font-size:12px">' + esc(pinHint) + '</p>'));
    var pinRow = el('<div class="row gap" style="margin-bottom:6px"></div>');
    var pinSetBtn = el('<button class="btn" type="button">' + (ctx.lk.hasPin ? '修改 Pocket PIN' : '设置 Pocket PIN') + '</button>');
    pinSetBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', pinSetBtn);
      if (ctx.PK.openPinSetup) { ctx.PK.openPinSetup(); }
    });
    pinRow.appendChild(pinSetBtn);
    if (ctx.lk.hasLocalPin) {
      var pinClrBtn = el('<button class="btn" type="button">清除独立 PIN</button>');
      pinClrBtn.addEventListener('click', function () {
        AR.Bridge.haptic('medium', pinClrBtn);
        if (ctx.PK.clearPin) { ctx.PK.clearPin(); }
        AR.UI.toast('已清除 Pocket 独立 PIN');
        ctx.rerender();
      });
      pinRow.appendChild(pinClrBtn);
    }
    box.appendChild(pinRow);
    if (ctx.canBio) {
      ctx.addToggle(box, '生物识别解锁私密文件夹', '在 PIN 键盘中显示指纹 / 面容快捷解锁', ctx.pf.useBio !== false, function (v) {
        ctx.savePatch({ useBio: v });
      });
    }
    ctx.addToggle(box, '退出时自动重新上锁', '离开 Pocket 后自动锁定已解锁的私密文件夹', ctx.pf.autoRelock !== false, function (v) {
      ctx.savePatch({ autoRelock: v });
    });
    return panel('锁屏与安全', box, 'pocket-security');
  }

  function panelPocketData() {
    var ctx = pocketPanelCtx();
    if (!ctx) { return null; }
    var box = el('<div class="pk-set-wrap"></div>');
    var PK = ctx.PK;
    var cloudReady = ctx.cloudReady;
    function pingStats() {
      var stEl = document.getElementById('pkSetStats');
      if (stEl) { refreshPocketStatsEl(stEl); }
    }
    ctx.addToggle(box, 'Pocket 云同步', cloudReady ? '与课表共用加密同步配置，增量同步归档元数据与附件分片' : '未配置云同步地址与口令',
      ctx.syncCfg.syncPocketEnabled !== false, function (v) {
        if (AR.Sync && AR.Sync.setConfig) { AR.Sync.setConfig({ syncPocketEnabled: v }); }
      });
    ctx.addSeg(box, '自动下载附件上限', [
      { label: '关闭', value: '0' },
      { label: '5 MB', value: '5' },
      { label: '10 MB', value: '10' },
      { label: '25 MB', value: '25' },
      { label: '50 MB', value: '50' }
    ], String(ctx.pf.autoDownloadLimitMb != null ? ctx.pf.autoDownloadLimitMb : 10), function (v) {
      ctx.savePatch({ autoDownloadLimitMb: Number(v) });
    });

    var syncBtn = el('<button class="btn" type="button">立即同步 Pocket</button>');
    syncBtn.addEventListener('click', function () {
      if (!cloudReady) {
        AR.UI.openModal({
          title: '尚未配置云同步',
          sub: 'Pocket 与课表共用同一套端到端加密云同步配置',
          body: '<p class="muted">先填好服务地址、同步令牌与加密口令，就可以同步 Pocket 文件夹与附件。</p>',
          actions: [
            { label: '取消', onClick: function (c) { c(); } },
            { label: '去配置', kind: 'primary', onClick: function (c) { c(); openCloudSyncConfig(); } }
          ]
        });
        return;
      }
      if (!PK.syncNow) { return; }
      syncBtn.disabled = true;
      syncBtn.textContent = '同步中…';
      Promise.resolve(PK.syncNow()).then(function () {
        syncBtn.disabled = false;
        syncBtn.textContent = '立即同步 Pocket';
        AR.UI.toast('Pocket 同步完成');
        pingStats();
      }, function () {
        syncBtn.disabled = false;
        syncBtn.textContent = '立即同步 Pocket';
        AR.UI.toast('Pocket 同步失败');
      });
    });

    var clearCacheBtn = el('<button class="btn" type="button">清理本地缓存</button>');
    clearCacheBtn.addEventListener('click', function () {
      if (!PK.clearLocalFiles) { return; }
      Promise.resolve(PK.clearLocalFiles()).then(function (n) {
        AR.UI.toast(n ? ('已清理 ' + n + ' 个本地文件副本（云端保留）') : '当前没有本地文件副本');
        pingStats();
      });
    });

    var syncRow = el('<div class="row gap" style="margin-top:8px"></div>');
    syncRow.appendChild(syncBtn);
    syncRow.appendChild(clearCacheBtn);
    box.appendChild(syncRow);

    var expBtn = el('<button class="btn" type="button">导出备份 (.json)</button>');
    expBtn.addEventListener('click', function () {
      if (!PK.exportJson) { return; }
      var pkg = PK.exportJson();
      if (!pkg) { return; }
      if (AR.Bridge && AR.Bridge.exportText) {
        Promise.resolve(AR.Bridge.exportText(pkg.name, pkg.text)).then(function (ok) {
          if (ok) { AR.UI.toast('已导出 ' + pkg.name); }
        }, function () { AR.UI.toast('导出失败'); });
      } else {
        try {
          var blob = new Blob([pkg.text], { type: 'application/json;charset=utf-8' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url; a.download = pkg.name;
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
          AR.UI.toast('已导出 ' + pkg.name);
        } catch (e) { AR.UI.toast('导出失败'); }
      }
    });

    var impFileIn = el('<input type="file" accept=".json,application/json" style="display:none">');
    var impBtn = el('<button class="btn" type="button">导入备份</button>');
    impBtn.addEventListener('click', function () { impFileIn.click(); });
    impFileIn.addEventListener('change', function () {
      var f = impFileIn.files && impFileIn.files[0];
      if (!f || !PK.importJson) { return; }
      var fr = new FileReader();
      fr.onload = function () {
        var r = PK.importJson(String(fr.result || ''));
        if (r && r.ok) {
          AR.UI.toast('已合并导入 ' + r.itemCount + ' 条归档、' + r.folderCount + ' 个文件夹');
          pingStats();
        } else {
          AR.UI.toast('导入失败：' + ((r && r.error) || '格式不正确'));
        }
        impFileIn.value = '';
      };
      fr.readAsText(f);
    });

    var dataRow = el('<div class="row gap" style="margin-top:8px"></div>');
    dataRow.appendChild(expBtn);
    dataRow.appendChild(impBtn);
    dataRow.appendChild(impFileIn);
    box.appendChild(dataRow);

    var resetBtn = el('<button class="btn" type="button" style="width:100%;margin-top:12px;color:var(--danger,#e5484d)">清空 Pocket 数据</button>');
    resetBtn.addEventListener('click', function () {
      function runReset(alsoCloud) {
        if (!PK.clearAll) { return; }
        Promise.resolve(PK.clearAll(alsoCloud)).then(function () {
          AR.UI.toast(alsoCloud ? '已清空本机与云端 Pocket 数据' : '已清空本机 Pocket 数据');
          pingStats();
        });
      }
      AR.UI.openModal({
        title: '清空 Pocket 数据？',
        sub: '此操作不可撤销（仅影响 Pocket，不影响课表与 Whisper）',
        body: '<p class="muted">' + (cloudReady ? '你可以选择只清空本机缓存与记录，或同时清空云端记录。' : '将清空所有本机文件夹、归档记录与附件副本。') + '</p>',
        actions: cloudReady ? [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '仅清空本机', onClick: function (c) { c(); runReset(false); } },
          { label: '清空本机 + 云端', kind: 'danger', onClick: function (c) { c(); runReset(true); } }
        ] : [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '确认清空', kind: 'danger', onClick: function (c) { c(); runReset(false); } }
        ]
      });
    });
    box.appendChild(resetBtn);
    box.appendChild(el('<p class="muted" style="margin:10px 0 0;font-size:12px">提示：在底栏双击「我的 / 导入」随时进入 Pocket；此设置页仅在进入过 Pocket 后显示。</p>'));
    return panel('同步与数据', box, 'pocket-data');
  }

  function panel(title, inner, key) {
    var node = el('<section class="glass panel set-section" id="set-' + key + '" data-key="' + key + '">'
      + '<header class="panel-head"><h2 class="panel-title">' + esc(title) + '</h2></header></section>');
    node.appendChild(inner);
    return node;
  }

  function rowSwitch(label, desc, checked, onChange) {
    var node = el('<div class="setting-row"><div class="setting-text"><div class="t">' + esc(label) + '</div>'
      + (desc ? '<div class="d">' + esc(desc) + '</div>' : '') + '</div>'
      + '<label class="switch"><input type="checkbox"' + (checked ? ' checked' : '') + '>'
      + '<span class="track"></span><span class="knob"></span></label></div>');
    node.querySelector('input').addEventListener('change', function (ev) {
      AR.Bridge.haptic('light', node);
      onChange(ev.currentTarget.checked);
    });
    return node;
  }

  function segmented(options, current, onPick) {
    var box = el('<div class="segmented"></div>');
    for (var i = 0; i < options.length; i++) {
      (function (opt) {
        var b = el('<button class="seg' + (opt.value === current ? ' active' : '') + '" type="button">'
          + esc(opt.label) + '</button>');
        b.addEventListener('click', function () {
          for (var k = 0; k < box.children.length; k++) { box.children[k].classList.remove('active'); }
          b.classList.add('active');
          if (AR.UI.syncSegPill) { AR.UI.syncSegPill(box, true); }
          AR.Bridge.haptic('light', b);
          onPick(opt.value);
        });
        box.appendChild(b);
      })(options[i]);
    }
    return box;
  }

  /* 1 · 外观 */
  function panelAppearance() {
    var ap = S.settings.appearance;
    var box = el('<div></div>');
    box.appendChild(el('<div class="field-label">主题</div>'));
    box.appendChild(segmented([
      { label: '跟随系统', value: 'system' }, { label: '浅色', value: 'light' }, { label: '深色', value: 'dark' }
    ], ap.theme, function (v) {
      ap.theme = v; AR.Store.save(true);
      AR.Bridge.haptic('medium', $('settingsGrid'));
      /**
       * 走整页颜色渐变 + 光效（手动点 = 点击处扩散）。
       * 以前这里是 applyTheme() + renderSettings()：整页重建会把刚起步的滑块动画
       * 一起删掉 —— 设置页的胶囊"永远是瞬移"就是这个原因。
       */
      var targetDark = (AR.UI.effectiveDark && v === 'system')
        ? AR.UI.effectiveDark()
        : (v === 'dark' || (v === 'system' && !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)));
      if (AR.UI.themeSwitch) { AR.UI.themeSwitch(targetDark, 'click'); }
      else { AR.UI.applyTheme(); }
      syncWidgetAppearance();
    }));
    box.appendChild(el('<div class="field-label" style="margin-top:14px">主题色</div>'));
    var sw = el('<div class="swatches"></div>');
    for (var i = 0; i < U.PALETTE.length; i++) {
      (function (p) {
        var isCur = (ap.accent === p.hex);
        var node = el('<button type="button" class="swatch' + (isCur ? ' active' : '')
          + '" title="' + esc(p.name) + '" aria-label="主题色：' + esc(p.name)
          + '" aria-pressed="' + (isCur ? 'true' : 'false') + '" style="background:' + p.hex + '"></button>');
        node.addEventListener('click', function () {
          ap.accent = p.hex; AR.Store.save(true); AR.UI.applyTheme(); syncWidgetAppearance();
          AR.Bridge.haptic('light', node);
          // 只挪选中态，不重建整页（重建会闪一下，也会打断正在播的主题过渡）
          for (var k2 = 0; k2 < sw.children.length; k2++) {
            var on = (sw.children[k2] === node);
            sw.children[k2].classList.toggle('active', on);
            sw.children[k2].setAttribute('aria-pressed', on ? 'true' : 'false');
          }
        });
        sw.appendChild(node);
      })(U.PALETTE[i]);
    }
    box.appendChild(sw);
    /* 主题色也可以用色盘自由选（和课表编辑同一个取色器） */
    var acCp = el('<button class="btn color-open" type="button" style="margin-top:10px">'
      + '<span class="co-dot" style="background:' + (ap.accent || '#5B8DEF') + '"></span>打开色盘</button>');
    acCp.addEventListener('click', function () {
      AR.UI.openColorPicker(ap.accent || '#5B8DEF', function (hex) {
        ap.accent = hex; AR.Store.save(true); AR.UI.applyTheme(); syncWidgetAppearance();
        var d = acCp.querySelector('.co-dot'); if (d) { d.style.background = hex; }
        for (var k3 = 0; k3 < sw.children.length; k3++) {
          sw.children[k3].classList.remove('active');
          sw.children[k3].setAttribute('aria-pressed', 'false');
        }
        AR.UI.toast('主题色已设为 ' + hex);
      });
    });
    box.appendChild(acCp);
    /**
     * 背景样式：纯色（默认）/ 主题色渐变。
     */
    box.appendChild(el('<div class="field-label" style="margin-top:14px">背景</div>'));
    box.appendChild(segmented([
      { label: '纯色', value: 'plain' },
      { label: '渐变', value: 'gradient' }
    ], ap.bgStyle === 'gradient' ? 'gradient' : 'plain', function (v) {
      ap.bgStyle = v;
      AR.Store.save(true);
      if (AR.UI.applyBgStyle) { AR.UI.applyBgStyle(); }
      AR.Bridge.haptic('medium', $('settingsGrid'));
      AR.UI.toast(v === 'gradient' ? '背景：主题色渐变' : '背景：纯色');
    }));
    box.appendChild(el('<div class="field-label" style="margin-top:14px">质感模糊效果</div>'));
    box.appendChild(segmented([
      { label: '关闭', value: 'off' }, { label: '低', value: 'low' },
      { label: '中', value: 'medium' }, { label: '高', value: 'high' }
    ], ap.glassLevel, function (v) {
      ap.glassLevel = v; AR.Store.save(true); AR.UI.applyGlass();
      AR.Bridge.haptic('medium', $('settingsGrid'));
    }));
    box.appendChild(el('<div class="field-label" style="margin-top:14px">字号</div>'));
    var curFs = (ap.fontScale === 'small' || ap.fontScale === 'large') ? ap.fontScale : (ap.fontScale === 'xl' ? 'large' : 'normal');
    box.appendChild(segmented([
      { label: '小', value: 'small' },
      { label: '标准', value: 'normal' },
      { label: '大', value: 'large' }
    ], curFs, function (v) {
      ap.fontScale = v;
      AR.Store.save(true);
      if (AR.UI.applyFontScale) { AR.UI.applyFontScale(); }
      AR.Bridge.haptic('medium', $('settingsGrid'));
      AR.UI.toast(v === 'small' ? '字号：小' : (v === 'large' ? '字号：大' : '字号：标准'));
    }));
    box.appendChild(el('<div class="field-label" style="margin-top:14px">热力图大小</div>'));
    box.appendChild(segmented([
      { label: '小（12px 方格）', value: 'sm' },
      { label: '大（铺满宽度）', value: 'lg' }
    ], ap.heatSize === 'lg' ? 'lg' : 'sm', function (v) {
      ap.heatSize = v;
      AR.Store.save(true);
      if (AR.UI.applyHeatSize) { AR.UI.applyHeatSize(); }
      AR.Bridge.haptic('medium', $('settingsGrid'));
      AR.UI.toast(v === 'lg' ? '热力图：大（铺满宽度）' : '热力图：小（12px 方格）');
    }));
    return panel('外观显示', box, 'appearance');
  }

  /* 1b · 动效与触觉 */
  function panelMotionHaptics() {
    var ap = S.settings.appearance;
    var box = el('<div></div>');
    box.appendChild(el('<div class="field-label">流畅模式</div>'));
    var perfTip = el('<p class="muted" style="margin:6px 0 0;font-size:12px">'
      + '当前档位已关闭毛玻璃与切换光效（切回「关闭」即恢复）。</p>');
    perfTip.hidden = !(ap.perfMode === 'lite' || ap.perfMode === 'min');
    box.appendChild(segmented([
      { label: '关闭', value: 'full' }, { label: '标准', value: 'lite' }, { label: '深度', value: 'min' }
    ], { full: 'full', lite: 'lite', min: 'min' }[ap.perfMode] || 'full', function (v) {
      ap.perfMode = v; AR.Store.save(true);
      if (AR.UI.applyPerf) { AR.UI.applyPerf(); }
      AR.Bridge.haptic('medium', $('settingsGrid'));
      perfTip.hidden = !(v === 'lite' || v === 'min');
      AR.UI.toast(v === 'full' ? '已关闭流畅模式，全部特效恢复'
        : v === 'lite' ? '流畅模式·标准：已关质感模糊效果与光效，保留全部动画'
          : '流畅模式·深度：动画与光效已精简，功能不受影响');
    }));
    box.appendChild(perfTip);
    var osRm = !!(AR.Motion && AR.Motion.systemReduceMotion && AR.Motion.systemReduceMotion());
    box.appendChild(rowSwitch('减少动态效果',
      '弱化页面切换、缩放与弹性微动效，保留毛玻璃质感；用于降低视觉刺激（流畅模式侧重性能省电）'
        + (osRm ? ' · 当前正跟随系统“减弱动态效果”' : ''),
      !!ap.reduceMotion || osRm, function (v) {
        if (osRm && !v) {
          AR.UI.toast('系统已开启“减弱动态效果”，已保持开启');
          renderSettings();
          return;
        }
        ap.reduceMotion = !!v;
        AR.Store.save(true);
        AR.UI.applyMotion();
        AR.UI.toast(v ? '已开启减少动态效果，保留毛玻璃质感' : '已关闭减少动态效果，恢复完整动效');
      }));
    box.appendChild(el('<div class="field-label" style="margin-top:14px">动画速度</div>'));
    box.appendChild(segmented([
      { label: '0.5×', value: 0.5 }, { label: '1×', value: 1 }, { label: '1.5×', value: 1.5 }
    ], ap.animationSpeed, function (v) {
      ap.animationSpeed = v; AR.Store.save(true); AR.UI.applyMotion();
      AR.Bridge.haptic('medium', $('settingsGrid'));
    }));
    box.appendChild(rowSwitch('震动反馈', '', S.settings.haptics.enabled, function (v) {
      S.settings.haptics.enabled = v; AR.Store.save(true);
      if (v) { AR.Bridge.haptic('heavy', $('settingsGrid')); }
    }));
    box.appendChild(el('<div class="field-label" style="margin-top:12px">震动强度</div>'));
    box.appendChild(segmented([
      { label: '弱', value: 'weak' }, { label: '中', value: 'medium' }, { label: '强', value: 'strong' }
    ], S.settings.haptics.intensity, function (v) {
      S.settings.haptics.intensity = v; AR.Store.save(true);
      AR.Bridge.haptic('heavy', $('settingsGrid'));
    }));
    var vibRow = el('<div class="row gap" style="margin-top:8px;flex-wrap:wrap">'
      + '<span class="muted" style="font-size:11.5px;align-self:center">试震：</span></div>');
    [
      { t: '轻点', k: 'light' },
      { t: '勾选', k: 'check' },
      { t: '确认', k: 'medium' },
      { t: '警告', k: 'warn' }
    ].forEach(function (vb) {
      var bt = el('<button class="chip-btn" type="button">' + vb.t + '</button>');
      bt.addEventListener('click', function () {
        AR.Bridge.haptic(vb.k, bt);
      });
      vibRow.appendChild(bt);
    });
    box.appendChild(vibRow);
    return panel('动效与触觉', box, 'motion-haptics');
  }

  /* ── 开发者模式 · 4 张独立卡片（AI 接口置顶） ──────────────── */

  function panelDevVision() {
    var box = el('<div class="dev-motion"></div>');
    box.appendChild(el('<div class="dev-badge">开发者模式</div>'));
    box.appendChild(el('<p class="muted" style="margin:6px 0 10px">'
      + '要退出开发者模式：再长按一次底部的「设置」。（关闭后这个分类会隐藏，已有配置保留。）</p>'));
    box.appendChild(devVisionBox(true));
    return panel('AI 接口', box, 'dev-vision');
  }

  function panelDevMotion() {
    var box = el('<div class="dev-motion"></div>');
    box.appendChild(el('<p class="muted" style="margin:0 0 10px">'
      + '逐场景调整过渡动画，改完立刻生效，每个场景可以先「试放」看一眼。</p>'));
    var order = AR.Motion.order;
    for (var i = 0; i < order.length; i++) {
      (function (key) {
        var sc = AR.Motion.table[key];
        if (!sc) { return; }
        var cur = AR.Motion.get(key);
        var row = el('<div class="dev-row"><div class="dev-name">' + esc(sc.name) + '</div></div>');
        var sopts = [];
        for (var j = 0; j < sc.styles.length; j++) {
          sopts.push({ v: sc.styles[j].k, t: sc.styles[j].name });
        }
        var sel = el('<div class="dev-select"></div>');
        if (AR.UI.pickerTrigger) {
          sel.appendChild(AR.UI.pickerTrigger({
            value: cur ? cur.k : '', options: sopts, title: sc.name,
            sub: '选中立刻生效，可以先「试放」看一眼', always: true,
            onPick: function (v, o) {
              AR.Motion.set(key, v);
              AR.UI.toast(sc.name + ' → ' + ((o && o.t) || v));
            }
          }));
        } else {
          var raw = el('<select class="input input-sm"></select>');
          for (var k2 = 0; k2 < sopts.length; k2++) {
            raw.appendChild(el('<option value="' + sopts[k2].v + '"'
              + (cur && cur.k === sopts[k2].v ? ' selected' : '') + '>'
              + esc(sopts[k2].t) + '</option>'));
          }
          raw.addEventListener('change', function (ev) {
            AR.Motion.set(key, ev.target.value);
            AR.Bridge.haptic('light', raw);
          });
          sel.appendChild(raw);
        }
        row.appendChild(sel);
        var play = el('<button class="chip-btn" type="button">试放</button>');
        play.addEventListener('click', function () { previewMotion(key); });
        row.appendChild(play);
        box.appendChild(row);
      })(order[i]);
    }
    var foot = el('<div class="row gap" style="margin-top:12px"></div>');
    var reset = el('<button class="btn" type="button">全部恢复默认</button>');
    reset.addEventListener('click', function () {
      AR.Motion.reset();
      AR.Bridge.haptic('medium', reset);
      AR.UI.toast('过渡动画已恢复默认');
      renderSettings();
    });
    foot.appendChild(reset);
    box.appendChild(foot);
    return panel('过渡动画', box, 'dev-motion');
  }

  function panelDevGlass() {
    var box = el('<div class="dev-motion"></div>');
    var gs = S.settings.appearance;
    var isDarkNow = !!(document.body && document.body.getAttribute('data-theme') === 'dark');
    var curCardA = gs.modalCardA != null ? gs.modalCardA : 0.88;
    var curBarA = gs.modalBarA != null ? gs.modalBarA : (isDarkNow ? 0.34 : 0.36);
    var curBarBlur = gs.modalBarBlur != null ? Number(gs.modalBarBlur) : 9;
    box.appendChild(el('<div class="field-label">弹窗上下栏样式</div>'));
    box.appendChild(segmented([
      { label: '常驻磨砂（默认）', value: 'frost' },
      { label: '边缘羽化', value: 'feather' }
    ], gs.modalBarStyle === 'feather' ? 'feather' : 'frost', function (v) {
      S.settings.appearance.modalBarStyle = v;
      AR.Store.save(true);
      if (AR.UI.applyModalTuning) { AR.UI.applyModalTuning(); }
      AR.Bridge.haptic('medium', $('settingsGrid'));
      AR.UI.toast(v === 'feather' ? '弹窗上下栏：边缘羽化' : '弹窗上下栏：常驻磨砂（默认）');
    }));
    box.appendChild(el('<p class="muted" style="margin:6px 0 6px;font-size:12px">'
      + '内容层 / 覆盖层不透明度与覆盖层高斯模糊，改完立刻生效；'
      + '流畅模式·标准 / 深度 下覆盖层自动改为不透明（不模糊）。</p>'));
    box.appendChild(slider('内容层（弹窗卡片）不透明度', 40, 100, Math.round(curCardA * 100), '%', function (v) {
      S.settings.appearance.modalCardA = v / 100;
      S.settings.appearance.modalTuningCustom = true;
      AR.Store.save(true); AR.UI.applyModalTuning();
    }));
    box.appendChild(slider('覆盖层（标题带/按钮条）不透明度', 0, 100, Math.round(curBarA * 100), '%', function (v) {
      S.settings.appearance.modalBarA = v / 100;
      S.settings.appearance.modalTuningCustom = true;
      AR.Store.save(true); AR.UI.applyModalTuning();
    }));
    box.appendChild(slider('覆盖层高斯模糊', 0, 40, curBarBlur, 'px', function (v) {
      S.settings.appearance.modalBarBlur = v;
      S.settings.appearance.modalTuningCustom = true;
      AR.Store.save(true); AR.UI.applyModalTuning();
    }));
    var modalResetRow = el('<div class="row gap" style="margin:4px 0 10px"></div>');
    var modalResetBtn = el('<button class="chip-btn" type="button">恢复默认</button>');
    modalResetBtn.addEventListener('click', function () {
      S.settings.appearance.modalBarStyle = 'frost';
      delete S.settings.appearance.modalCardA;
      delete S.settings.appearance.modalBarA;
      delete S.settings.appearance.modalBarBlur;
      delete S.settings.appearance.modalTuningCustom;
      AR.Store.save(true);
      AR.UI.applyModalTuning();
      AR.Bridge.haptic('light', modalResetBtn);
      AR.UI.toast('弹窗玻璃已恢复默认');
      renderSettings();
    });
    modalResetRow.appendChild(modalResetBtn);
    box.appendChild(modalResetRow);

    box.appendChild(el('<div class="field-label" style="margin-top:8px">底栏胶囊样式</div>'));
    box.appendChild(segmented([
      { label: '纯净毛玻璃（默认）', value: 'glass' },
      { label: '极简纯描边', value: 'outline' }
    ], (S.settings.appearance && S.settings.appearance.tabPillStyle === 'outline') ? 'outline' : 'glass', function (v) {
      S.settings.appearance.tabPillStyle = v;
      AR.Store.save(true);
      AR.UI.applyMotion();
      AR.UI.toast(v === 'outline' ? '底栏胶囊：极简纯描边' : '底栏胶囊：纯净毛玻璃（默认）');
    }));

    box.appendChild(rowSwitch(
      '电脑端左侧栏滑块动画',
      '默认关闭（恢复原版选中高亮，保留毛玻璃/描边样式）；开启后左侧栏切页显示竖向滑块动画',
      !!(S.settings.appearance && S.settings.appearance.railPillAnim === true),
      function (v) {
        S.settings.appearance.railPillAnim = !!v;
        AR.Store.save(true);
        AR.UI.applyMotion();
        AR.Bridge.haptic('light', $('settingsGrid'));
        AR.UI.toast(v ? '已开启左侧栏滑块动画' : '已关闭左侧栏滑块动画（原版样式）');
      }
    ));
    return panel('玻璃与导航微调', box, 'dev-glass');
  }

  function panelDevTools() {
    var box = el('<div class="dev-motion"></div>');
    var flags = AR.UI.devFlags();
    var tools = [
      { k: 'fps', t: '帧率悬浮窗', d: '左上角显示实时帧率，低于 50fps 会变红' },
      { k: 'ripple', t: '点按涟漪', d: '每次点按在落点画一个涟漪，检查热区与命中位置' },
      { k: 'grid', t: '8px 基线网格', d: '给整页铺一层淡网格，用来对齐间距' },
      { k: 'outline', t: '布局描边', d: '给所有盒子描一层边，看布局边界' },
      { k: 'slow', t: '动画慢放 0.25×', d: '把全局动画速度调到 1/4，逐帧看曲线' }
    ];
    for (var ti = 0; ti < tools.length; ti++) {
      (function (tool) {
        var on = (tool.k === 'slow')
          ? (Number(S.settings.appearance.animationSpeed) === 0.25)
          : (flags[tool.k] === true);
        box.appendChild(rowSwitch(tool.t, tool.d, on, function (v) {
          if (tool.k === 'slow') {
            S.settings.appearance.animationSpeed = v ? 0.25 : 1;
            AR.Store.save(true);
            AR.UI.applyMotion();
          } else {
            flags[tool.k] = v;
            AR.UI.devApply(true);
          }
          AR.Bridge.haptic('light', $('settingsGrid'));
        }));
      })(tools[ti]);
    }
    var dRow = el('<div class="row gap" style="margin-top:10px"></div>');
    var copyDiag = el('<button class="btn" type="button">复制诊断信息</button>');
    copyDiag.addEventListener('click', function () { AR.UI.devDiagnostics(); });
    var closeAll = el('<button class="btn" type="button">关闭全部开发者工具</button>');
    closeAll.addEventListener('click', function () {
      var f = AR.UI.devFlags();
      for (var k in f) { if (Object.prototype.hasOwnProperty.call(f, k)) { f[k] = false; } }
      S.settings.appearance.animationSpeed = 1;
      AR.Store.save(true);
      AR.UI.devApply(true);
      AR.UI.applyMotion();
      AR.Bridge.haptic('medium', closeAll);
      AR.UI.toast('开发者工具已全部关闭');
      renderSettings();
    });
    dRow.appendChild(copyDiag);
    dRow.appendChild(closeAll);
    box.appendChild(dRow);
    return panel('调试工具', box, 'dev-tools');
  }

  /* ── 开发者模式：统一 AI 接口（独立存储，不进本地导出） ──────── */
  function devVisionBox(hideHeading) {
    var wrap = el('<div class="vis-dev-box"></div>');
    if (!hideHeading) {
      wrap.appendChild(el('<div class="dev-sub" style="margin-top:14px">AI 接口</div>'));
    }
    if (!AR.Vision) {
      wrap.appendChild(el('<p class="muted" style="margin:0">AI 模块未加载</p>'));
      return wrap;
    }
    var cfg = AR.Vision.getConfig();
    var fetchedModels = [];
    var curInputs = {};

    wrap.appendChild(rowSwitch(
      '开启 AI 接口',
      '默认关闭；开启后支持「自动解析」选图识别及「AI 提醒」',
      !!cfg.enabled,
      function (v) {
        cfg = AR.Vision.setConfig({ enabled: !!v });
        AR.Bridge.haptic('light', $('settingsGrid'));
        renderMdVisionBar();
      }
    ));

    wrap.appendChild(el('<div class="field-label" style="margin:8px 0 6px">常用预设</div>'));
    var presetRow = el('<div class="vis-presets"></div>');
    var bodyFields = el('<div class="vis-fields"></div>');

    var renderFields = function () {
      bodyFields.innerHTML = '';
      var pr = AR.Vision.presetById(cfg.presetId);
      var protoField = el('<div class="field"><label class="field-label">协议</label><span class="pick-slot" data-slot="visProto"></span></div>');
      var protoSlot = protoField.querySelector('[data-slot="visProto"]');
      if (AR.UI && AR.UI.pickerTrigger) {
        var protoTrig = AR.UI.pickerTrigger({
          value: cfg.protocol || 'openai',
          title: '接口协议',
          options: [
            { v: 'openai', t: 'OpenAI 兼容' },
            { v: 'gemini', t: 'Gemini 原生' },
            { v: 'claude', t: 'Claude 原生' }
          ],
          onPick: function (v) {
            cfg = AR.Vision.setConfig({ protocol: v });
          }
        });
        protoSlot.appendChild(protoTrig);
      }
      bodyFields.appendChild(protoField);

      var urlField = el('<div class="field"><label class="field-label">接口地址</label>'
        + '<input class="input" spellcheck="false" autocomplete="off" placeholder="https://..." value="' + esc(cfg.baseUrl || '') + '"></div>');
      var urlInp = urlField.querySelector('input');
      curInputs.urlInp = urlInp;
      urlInp.addEventListener('change', function (e) {
        cfg = AR.Vision.setConfig({ baseUrl: e.currentTarget.value });
      });
      bodyFields.appendChild(urlField);

      var modelField = el('<div class="field"><label class="field-label">模型名</label>'
        + '<div class="row gap" style="align-items:center">'
        + '<input class="input" spellcheck="false" autocomplete="off" style="flex:1;min-width:0" placeholder="' + esc(pr.model || '填入模型 ID') + '" value="' + esc(cfg.model || '') + '">'
        + '<button class="chip-btn" type="button" data-act="fetch">拉取模型</button>'
        + '</div><div class="vis-models" hidden></div></div>');
      var modelInp = modelField.querySelector('input');
      curInputs.modelInp = modelInp;
      var fetchBtn = modelField.querySelector('[data-act="fetch"]');
      var modelListEl = modelField.querySelector('.vis-models');
      modelInp.addEventListener('change', function (e) {
        cfg = AR.Vision.setConfig({ model: e.currentTarget.value });
      });
      var paintFetched = function () {
        modelListEl.innerHTML = '';
        if (!fetchedModels.length) { modelListEl.hidden = true; return; }
        modelListEl.hidden = false;
        for (var mi = 0; mi < fetchedModels.length; mi++) {
          (function (mid) {
            var on = (mid === cfg.model);
            var chip = el('<button class="chip-btn' + (on ? ' active' : '') + '" type="button">' + esc(mid) + '</button>');
            chip.addEventListener('click', function () {
              cfg = AR.Vision.setConfig({ model: mid });
              modelInp.value = mid;
              paintFetched();
              AR.Bridge.haptic('light', chip);
            });
            modelListEl.appendChild(chip);
          })(fetchedModels[mi]);
        }
      };
      paintFetched();
      fetchBtn.addEventListener('click', function () {
        cfg = AR.Vision.setConfig({
          baseUrl: urlField.querySelector('input').value,
          model: modelInp.value
        });
        fetchBtn.disabled = true;
        fetchBtn.textContent = '拉取中…';
        AR.Vision.fetchModels(cfg).then(function (list) {
          fetchBtn.disabled = false;
          fetchBtn.textContent = '拉取模型';
          fetchedModels = list || [];
          if (!fetchedModels.length) {
            AR.UI.toast('未返回可用模型');
          } else {
            paintFetched();
            AR.UI.toast('已拉取 ' + fetchedModels.length + ' 个模型');
          }
        }, function (err) {
          fetchBtn.disabled = false;
          fetchBtn.textContent = '拉取模型';
          AR.UI.toast((err && err.message) ? err.message : '拉取失败');
        });
      });
      bodyFields.appendChild(modelField);

      var notifyModelField = el('<div class="field"><label class="field-label">通知专用轻模型（可选）</label>'
        + '<input class="input" spellcheck="false" autocomplete="off" placeholder="留空则复用上面的模型" value="' + esc(cfg.notifyModel || '') + '"></div>');
      var notifyModelInp = notifyModelField.querySelector('input');
      curInputs.notifyModelInp = notifyModelInp;
      notifyModelInp.addEventListener('change', function (e) {
        cfg = AR.Vision.setConfig({ notifyModel: e.currentTarget.value });
      });
      bodyFields.appendChild(notifyModelField);

      var keyField = el('<div class="field"><label class="field-label">API Key</label>'
        + '<div class="row gap" style="align-items:center">'
        + '<input class="input" type="password" autocomplete="off" style="flex:1;min-width:0" placeholder="填入对应平台的 API Key" value="' + esc(cfg.apiKey || '') + '">'
        + '<button class="chip-btn" type="button" data-act="visKey">显示</button>'
        + '</div></div>');
      var keyInp = keyField.querySelector('input');
      curInputs.keyInp = keyInp;
      var keyBtn = keyField.querySelector('[data-act="visKey"]');
      keyInp.addEventListener('change', function (e) {
        cfg = AR.Vision.setConfig({ apiKey: e.currentTarget.value });
      });
      keyBtn.addEventListener('click', function () {
        var show = (keyInp.type === 'password');
        keyInp.type = show ? 'text' : 'password';
        keyBtn.textContent = show ? '隐藏' : '显示';
      });
      bodyFields.appendChild(keyField);

      var testRow = el('<div class="row gap" style="align-items:center;margin:4px 0 8px">'
        + '<button class="btn" type="button" data-act="test">测试连接</button>'
        + '<span class="muted vis-test-msg"></span>'
        + '</div>');
      var testBtn = testRow.querySelector('[data-act="test"]');
      var testMsg = testRow.querySelector('.vis-test-msg');
      testBtn.addEventListener('click', function () {
        cfg = AR.Vision.setConfig({
          baseUrl: urlField.querySelector('input').value,
          model: modelInp.value,
          apiKey: keyInp.value
        });
        testBtn.disabled = true;
        testBtn.textContent = '测试中…';
        testMsg.textContent = '';
        AR.Vision.testConnection(cfg).then(function (res) {
          testBtn.disabled = false;
          testBtn.textContent = '测试连接';
          testMsg.textContent = (res && res.count) ? ('连接成功 · ' + res.count + ' 个模型') : '连接成功';
          AR.Bridge.haptic('medium', testBtn);
        }, function (err) {
          testBtn.disabled = false;
          testBtn.textContent = '测试连接';
          testMsg.textContent = (err && err.message) ? err.message : '连接失败';
          AR.Bridge.haptic('warn', testBtn);
        });
      });
      bodyFields.appendChild(testRow);
    };

    var paintPresets = function () {
      presetRow.innerHTML = '';
      for (var pi = 0; pi < AR.Vision.PRESETS.length; pi++) {
        (function (pr) {
          var on = (pr.id === cfg.presetId);
          var btn = el('<button class="chip-btn' + (on ? ' active' : '') + '" type="button">' + esc(pr.name) + '</button>');
          btn.addEventListener('click', function () {
            var patch = { presetId: pr.id };
            if (pr.id !== 'custom') {
              patch.protocol = pr.protocol;
              patch.baseUrl = pr.baseUrl;
              patch.model = pr.model;
            }
            cfg = AR.Vision.setConfig(patch);
            fetchedModels = [];
            paintPresets();
            renderFields();
            AR.Bridge.haptic('light', btn);
          });
          presetRow.appendChild(btn);
        })(AR.Vision.PRESETS[pi]);
      }
    };

    paintPresets();
    renderFields();
    wrap.appendChild(presetRow);
    wrap.appendChild(bodyFields);

    wrap.appendChild(rowSwitch(
      '随云同步一起加密同步',
      '仅存本机独立存储，本地导出配置不含 Key；开启后随云同步端到端加密同步（不受「仅数据」限制）',
      !!cfg.syncEnabled,
      function (v) {
        var patch = { syncEnabled: !!v };
        if (curInputs.urlInp) { patch.baseUrl = curInputs.urlInp.value; }
        if (curInputs.modelInp) { patch.model = curInputs.modelInp.value; }
        if (curInputs.notifyModelInp) { patch.notifyModel = curInputs.notifyModelInp.value; }
        if (curInputs.keyInp) { patch.apiKey = curInputs.keyInp.value; }
        cfg = AR.Vision.setConfig(patch);
        AR.Bridge.haptic('light', $('settingsGrid'));
      }
    ));
    return wrap;
  }

  /**
   * 试放：按场景挑一个最贴近的实时预览。
   *
   * 场景键必须和 AR.Motion 的注册表一致：`zoneFocus / contentIn / dateSwitch /
   * modal / viewIn / listIn`。以前这里还写着 zoneExpand / zoneCollapse /
   * modalIn / modalOut 这些**早就合并掉的旧键**，于是"今日页聚焦"和"弹窗"两行
   * 的试放按钮点了完全没反应 —— 这就是"试放不能用"。
   */
  function previewMotion(key) {
    var host = $('settingsBody') || document.body;
    // 今日页聚焦放大 / 缩小：直接让真正的今日页动一次，观感最准
    if (key === 'zoneFocus' || key === 'contentIn') {
      AR.UI.show('today');
      var zone = document.getElementById('zoneNext');
      setTimeout(function () {
        if (zone && !zone.classList.contains('expanded')) { zone.click(); }
      }, 300);
      setTimeout(function () {
        if (zone && zone.classList.contains('expanded')) { zone.querySelector('.zone-toggle').click(); }
      }, 1500);
      return;
    }
    if (key === 'dateSwitch') {
      // 切换日期：真的按一次「后一天」再按回来，看的就是今日页那套过渡
      AR.UI.show('today');
      setTimeout(function () { var b = $('btnNextDay'); if (b) { b.click(); } }, 320);
      setTimeout(function () { var b = $('btnPrevDay'); if (b) { b.click(); } }, 1500);
      return;
    }
    if (key === 'modal') {
      var card = el('<div class="dev-preview-card">弹窗动画预览</div>');
      host.appendChild(card);
      card.style.position = 'fixed';
      card.style.left = '50%'; card.style.top = '50%';
      card.style.marginLeft = '-110px'; card.style.marginTop = '-40px';
      AR.UI.popIn(card, 'in');
      setTimeout(function () {
        AR.UI.popIn(card, 'out');
        setTimeout(function () { if (card.parentNode) { card.parentNode.removeChild(card); } }, 460);
      }, 760);
      return;
    }
    if (key === 'viewIn') {
      var vmPreview = AR.Motion ? AR.Motion.get('viewIn') : null;
      var panel = host.querySelector('.set-section');
      if (vmPreview && vmPreview.cover) {
        AR.UI.enterRise($('view-settings') || (panel ? (panel.parentNode || host) : host));
      } else if (panel) {
        AR.UI.enterRise(panel.parentNode || host);
      }
      return;
    }
    if (key === 'listIn') {
      var items = host.querySelectorAll('.set-section .row, .set-section .slider-row');
      if (items.length) {
        var wrap = items[0].parentNode;
        AR.UI.fadeInList(wrap, '.row, .slider-row');
      }
    }
  }

  /* 2 · 布局与尺寸（滑块 + 实时预览） */
  function panelLayout() {
    var box = el('<div></div>');
    // 全端统一「左右」布局（左上本周概览 / 左下今日日程 / 右最近的课）
    var preset = 'dual-horizontal';
    S.settings.layout.preset = preset;

    var preview = el('<div class="layout-preview" id="layoutPreview">'
      + '<div class="pv pv-week"><span>本周</span></div>'
      + '<div class="pv pv-today"><span>今日</span></div>'
      + '<div class="pv pv-next"><span>最近</span></div></div>');
    box.appendChild(preview);
    requestAnimationFrame(function () { drawPreview(); });

    /**
     * 左手模式：把「最近的课」和「本周概览 + 今日日程」左右对调，常用卡片落在左手边。
     */
    var leftHandRow = rowSwitch('左手模式',
      '把「最近的课」和「本周概览 + 今日日程」左右对调，常用卡片落在左手边',
      !!S.settings.layout.leftHand,
      function (v) {
        S.settings.layout.leftHand = v;
        AR.Store.save(true);
        AR.UI.applyLayout(true);
        drawPreview();
        AR.UI.toast(v ? '已开启左手模式' : '已关闭左手模式');
      });
    box.appendChild(leftHandRow);

    /**
     * 今日日程的卡片密度。默认紧凑：一节课一条长卡片，课多的时候
     * 不用滑很久；关掉就回到"每节课 6 个信息格"的详细版（可以逐格点开改）。
     */
    box.appendChild(rowSwitch('今日日程用紧凑卡片',
      '每节课只占一条（时间 / 课名 / 地点 / 老师），一天能一眼看完；关掉后每节课展开成信息格，可逐格点开编辑',
      S.settings.appearance.todayCompact !== false,
      function (v) {
        S.settings.appearance.todayCompact = v;
        AR.Store.save(true);
        AR.UI.renderToday();
        AR.UI.toast(v ? '今日日程：紧凑卡片' : '今日日程：详细信息格');
      }));

    var bp = AR.UI.breakpointKey(document.documentElement.clientWidth);
    box.appendChild(el('<div class="muted" style="margin-bottom:8px">当前断点：'
      + (bp === 'wide' ? '宽屏' : (bp === 'medium' ? '中屏' : '窄屏')) + ' · 生效布局：' + presetName('dual-horizontal') + '</div>'));

    var week = AR.UI.sizeOf('week'), next = AR.UI.sizeOf('next');
    box.appendChild(slider('右栏「最近的课」宽度', 28, 62, next.w, '%', function (v) {
      AR.UI.setSize('next', 'w', v); drawPreview();
    }));
    box.appendChild(slider('左上「本周概览」高度', 18, 46, week.h, '%', function (v) {
      AR.UI.setSize('week', 'h', v); drawPreview();
    }));
    box.appendChild(el('<p class="muted" style="margin-top:8px">'
      + '宽高都是「占屏幕的比例」，所以同一套设置在任意手机上都不会挤压错位；'
      + '尺寸按屏幕宽度分别记忆，不会互相覆盖。</p>'));

    var btns = el('<div class="row" style="margin-top:10px"><button class="btn" id="btnResetLayout">恢复默认</button></div>');
    btns.querySelector('#btnResetLayout').addEventListener('click', function () {
      var key = AR.UI.breakpointKey(document.documentElement.clientWidth);
      var defaults = AR.UI.defaultProfiles()[key];
      AR.UI.layoutState.profiles[key].week = { w: defaults.week.w, h: defaults.week.h };
      AR.UI.layoutState.profiles[key].next = { w: defaults.next.w, h: defaults.next.h };
      AR.UI.saveProfiles();
      AR.UI.applyLayout(true);
      AR.Bridge.haptic('medium', $('settingsGrid'));
      renderSettings();
    });
    box.appendChild(btns);
    return panel('今日页布局', box, 'layout');
  }

  function presetName() {
    return '左右';
  }

  /* 0.4.2 · 桌面卡片「每种尺寸的功能显示预设」选择器 */
  function widgetPresets() {
    var S = AR.Store.get();
    S.settings.widgets = S.settings.widgets || {};
    return S.settings.widgets.presets || (S.settings.widgets.presets = {});
  }
  function presetRow(key, title, opts) {
    var row = el('<div class="wg-preset"></div>');
    row.appendChild(el('<div class="wg-preset-t">' + esc(title) + ' · 显示内容</div>'));
    row.appendChild(segmented(opts.map(function (o) { return { label: o[1], value: o[0] }; }),
      widgetPresets()[key] || 'A', function (v) {
        widgetPresets()[key] = v;
        AR.Store.save(true);
        if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
        AR.Bridge.haptic('light');
        AR.UI.toast('桌面卡片已按新预设更新');
      }));
    return row;
  }

  /* 0.4.1c · 桌面卡片：自由勾选要显示的元素（功能层，不动外观） */
  function widgetHidden() {
    var S = AR.Store.get();
    S.settings.widgets = S.settings.widgets || {};
    return S.settings.widgets.hidden || (S.settings.widgets.hidden = {});
  }
  function elementChips(key, title) {
    var items = (AR.WidgetData && AR.WidgetData.ELEMENTS && AR.WidgetData.ELEMENTS[key]) || [];
    if (!items.length) { return null; }
    var hid = widgetHidden();
    var row = el('<div class="wg-els"></div>');
    row.appendChild(el('<span class="wg-els-t">' + esc(title) + ' 显示元素</span>'));
    var wrap = el('<div class="wg-els-row"></div>');
    for (var i = 0; i < items.length; i++) {
      (function (it) {
        var on = !hid[it.k];
        var chip = el('<button class="chip-btn wg-el' + (on ? ' active' : '') + '" type="button">'
          + (on ? '✓ ' : '') + esc(it.t) + '</button>');
        chip.addEventListener('click', function () {
          var cur = !widgetHidden()[it.k];
          widgetHidden()[it.k] = cur;              // 点一下切换显示/隐藏
          AR.Store.save(true);
          if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
          AR.Bridge.haptic('light', chip);
          chip.classList.toggle('active', !cur);
          chip.textContent = (cur ? '' : '✓ ') + it.t;
        });
        wrap.appendChild(chip);
      })(items[i]);
    }
    row.appendChild(wrap);
    return row;
  }

  /* 2b · 桌面卡片（Android / macOS / Windows 按平台自动适配 + 三端共用聚焦自定义） */
  function winWidgetCfg() {
    var S = AR.Store.get();
    S.settings.widgets = S.settings.widgets || {};
    var wc = S.settings.widgets.winGadget;
    if (!wc || typeof wc !== 'object') {
      wc = { enabled: true, kind: 'focus', size: 'medium', opacity: 92, locked: false, clickThrough: false, autoShow: true };
      S.settings.widgets.winGadget = wc;
    }
    if (wc.enabled === undefined) { wc.enabled = true; }
    if (!{ focus: 1, today: 1, next: 1 }[wc.kind]) { wc.kind = 'focus'; }
    if (!{ small: 1, medium: 1, large: 1 }[wc.size]) { wc.size = 'medium'; }
    if (!(Number(wc.opacity) >= 55 && Number(wc.opacity) <= 100)) { wc.opacity = 92; }
    if (wc.locked === undefined) { wc.locked = false; }
    if (wc.clickThrough === undefined) { wc.clickThrough = false; }
    if (wc.autoShow === undefined) { wc.autoShow = true; }
    return wc;
  }

  function pushWinWidgetCfg(wc) {
    AR.Store.save(true);
    if (AR.Bridge && AR.Bridge.setWinWidgetConfig) {
      AR.Bridge.setWinWidgetConfig(wc);
    }
    if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
  }

  function buildFocusPreviewInner(p) {
    var fc = (p && p.focus) || {};
    var evs = fc.events || [];
    var hws = fc.homework || [];
    var tks = fc.tasks || [];
    var leftHtml = p.nextName
      ? ('<b>' + esc(p.nextLabel || '下一节课') + ' · ' + esc(p.nextIn || '') + '</b>'
        + '<div>' + esc(p.nextName) + '</div>'
        + (p.nextPlace ? ('<div style="color:var(--accent)">' + esc(p.nextPlace) + '</div>') : ''))
      : ('<b>近期日程 · ' + evs.length + '</b>'
        + (evs[0] ? ('<div>' + esc(evs[0].title) + '</div>') : '<div class="muted">暂无近期日程</div>'));
    var rightHtml = '<b>待办 · 作业 ' + (fc.hwCount || 0) + ' / 任务 ' + (fc.taskDoneCount || 0) + '/' + (fc.taskTotalCount || 0) + '</b>'
      + (hws[0] ? ('<div>! ' + esc(hws[0].text) + '</div>') : (tks[0] ? ('<div>' + esc(tks[0].text) + ' ' + tks[0].done + '/' + tks[0].target + '</div>') : '<div class="muted">今日待办已清空</div>'));
    return '<div class="wg-line"><b>聚焦 · ' + esc(p.dateText || '今天') + '</b>'
      + '<span class="wg-chip">' + esc(fc.summary || '待办概览') + '</span></div>'
      + '<div class="wg-fc-split">'
      + '<div class="wg-fc-box">' + leftHtml + '</div>'
      + '<div class="wg-fc-box">' + rightHtml + '</div>'
      + '</div>';
  }

  function renderFocusCustomSection(box, onChanged) {
    if (!(AR.WidgetData && AR.WidgetData.focusConfig)) { return; }
    var fc = AR.WidgetData.focusConfig();
    var MOD_LABELS = { next: '下节课', events: '日程与考试', homework: '待交作业', tasks: '任务打卡' };

    box.appendChild(el('<p class="muted" style="margin:0 0 8px">全端同步，适用于 Android / macOS / Windows 聚焦卡片。点击模块名称可开关，点 ← → 调整优先展示顺序（小/中尺寸自动截取前排模块）。</p>'));

    var orderWrap = el('<div class="wg-mod-list"></div>');
    function drawOrder() {
      orderWrap.innerHTML = '';
      for (var oi = 0; oi < fc.order.length; oi++) {
        (function (k, idx) {
          var on = fc.enabled[k] !== false;
          var pill = el('<div class="wg-mod-pill' + (on ? ' on' : '') + '">'
            + '<button type="button" class="wg-mod-chk">' + (on ? '✓ ' : '') + (idx + 1) + '. ' + esc(MOD_LABELS[k] || k) + '</button>'
            + '<button type="button" class="wg-mod-mv" data-d="-1"' + (idx === 0 ? ' disabled' : '') + '>←</button>'
            + '<button type="button" class="wg-mod-mv" data-d="1"' + (idx === fc.order.length - 1 ? ' disabled' : '') + '>→</button>'
            + '</div>');
          pill.querySelector('.wg-mod-chk').addEventListener('click', function () {
            fc.enabled[k] = !(fc.enabled[k] !== false);
            AR.Store.save(true);
            if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
            AR.Bridge.haptic('light', pill);
            drawOrder();
            if (onChanged) { onChanged(); }
          });
          var mvs = pill.querySelectorAll('.wg-mod-mv');
          for (var mi = 0; mi < mvs.length; mi++) {
            mvs[mi].addEventListener('click', function () {
              var d = Number(this.getAttribute('data-d'));
              var ni = idx + d;
              if (ni < 0 || ni >= fc.order.length) { return; }
              var tmp = fc.order[idx];
              fc.order[idx] = fc.order[ni];
              fc.order[ni] = tmp;
              AR.Store.save(true);
              if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
              AR.Bridge.haptic('light', pill);
              drawOrder();
              if (onChanged) { onChanged(); }
            });
          }
          orderWrap.appendChild(pill);
        })(fc.order[oi], oi);
      }
    }
    drawOrder();
    box.appendChild(orderWrap);

    box.appendChild(rowSwitch('紧急项自动置顶', '距上课 ≤ 35 分钟、明天考试或今日截止作业自动提到首位', fc.smartUrgent !== false, function (v) {
      fc.smartUrgent = v;
      AR.Store.save(true);
      if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
      if (onChanged) { onChanged(); }
    }));
    box.appendChild(rowSwitch('仅显示星标日程与考试', '过滤普通日程，只看关键考试和标星事件', !!fc.starOnly, function (v) {
      fc.starOnly = v;
      AR.Store.save(true);
      if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
      if (onChanged) { onChanged(); }
    }));

    box.appendChild(el('<div class="field-label" style="margin-top:8px">近期日程时间范围</div>'));
    box.appendChild(segmented([
      { label: '仅今天', value: '0' },
      { label: '未来 3 天', value: '3' },
      { label: '未来 7 天', value: '7' }
    ], String(fc.rangeDays != null ? fc.rangeDays : 7), function (v) {
      fc.rangeDays = Number(v);
      AR.Store.save(true);
      if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
      if (onChanged) { onChanged(); }
    }));

    box.appendChild(el('<div class="field-label" style="margin-top:8px">信息密度</div>'));
    box.appendChild(segmented([
      { label: '舒适留白', value: 'comfy' },
      { label: '紧凑多条', value: 'dense' }
    ], fc.density === 'dense' ? 'dense' : 'comfy', function (v) {
      fc.density = v;
      AR.Store.save(true);
      if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
      if (onChanged) { onChanged(); }
    }));

    box.appendChild(rowSwitch('大号卡片显示顶部统计栏', '在大尺寸「聚焦」卡片顶部显示今日课/作业/任务数字卡', fc.showStats !== false, function (v) {
      fc.showStats = v;
      AR.Store.save(true);
      if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
      if (onChanged) { onChanged(); }
    }));
  }

  function panelWidgets() {
    var box = el('<div></div>');
    var plat = 'web';
    try { plat = (AR.Bridge && AR.Bridge.platform) ? AR.Bridge.platform() : 'web'; } catch (e) { plat = 'web'; }
    var payload = (AR.WidgetData && AR.WidgetData.build) ? AR.WidgetData.build() : null;
    var p = payload || {};

    var introMap = {
      android: '把课表与聚焦看板放到手机桌面，不打开 App 也能看。数据存在本机，修改课表或设置后实时更新。',
      macos: '已支持 macOS 桌面与通知中心原生小组件（WidgetKit），可在桌面右键添加「最近的课」「今日日程」「聚焦」。',
      windows: '已支持 Windows 桌面贴片卡片（无边框常驻桌面、支持锁定位置、透明度调节与鼠标穿透防误触）。',
      web: '这里可预览与调整桌面卡片内容；把卡片放到系统桌面需在 Android / macOS / Windows 客户端中使用。'
    };
    box.appendChild(el('<p class="muted">' + esc(introMap[plat] || introMap.web) + '</p>'));

    function makeTodayRows(lim) {
      var rows = '';
      var today = p.today || [];
      for (var i = 0; i < Math.min(today.length, lim); i++) {
        rows += '<div class="wg-row"><i style="background:' + esc(today[i].color || '#5B8DEF') + '"></i>'
          + '<span class="wg-row-name">' + esc(today[i].name) + '</span>'
          + '<span class="wg-row-time">' + esc(today[i].time) + '</span></div>';
      }
      if (!rows) { rows = '<div class="wg-sub">今天没有课，好好休息</div>'; }
      return rows;
    }

    function makeNextPreviewInner() {
      return '<div class="wg-line"><span class="wg-dim">' + esc(p.nextLabel || '下一节课') + '</span>'
        + '<span class="wg-chip">' + esc(p.nextIn || '') + '</span></div>'
        + '<div class="wg-title">' + esc(p.nextName || '最近没有安排') + '</div>'
        + (p.nextPlace ? ('<div class="wg-place-hero">' + esc(p.nextPlace) + '</div>') : '')
        + '<div class="wg-sub" style="margin-top:4px">' + esc(p.nextTime || '导入课表后显示下一节课') + '</div>';
    }

    var list = el('<div class="widget-list"></div>');

    if (plat === 'macos') {
      list.appendChild(widgetCard('最近的课 · 小号', '实时倒计时 + 放大教室号，一眼看完', 'w-next', makeNextPreviewInner(), ''));
      list.appendChild(widgetCard('今日日程 · 中号', '今日课程与上课地点紧凑清单（最多 4 条）', 'w-today',
        '<div class="wg-line"><b>今天 · ' + esc(U.WEEKDAY_NAMES[U.weekdayOf(new Date())]) + '</b>'
        + '<span class="wg-dim">' + (p.today ? p.today.length : 0) + ' 节课</span></div>' + makeTodayRows(4), ''));
      list.appendChild(widgetCard('聚焦 · 小 / 中 / 大', '下节课、考试日程、作业与任务打卡一屏概览', 'w-today',
        buildFocusPreviewInner(p), ''));
      box.appendChild(list);
      box.appendChild(el('<div class="widget-tips">'
        + '<b>如何在 macOS 放到桌面</b>'
        + '<ol class="steps"><li>在桌面空白处 <b>双指轻点 / 右键 → 编辑小组件</b>（或点击右上角时间打开通知中心 → 编辑小组件）。</li>'
        + '<li>在左侧列表搜索或选择 <b>Allegro</b>。</li>'
        + '<li>将「最近的课」「今日日程」或「聚焦（小/中/大）」拖放到桌面或通知中心即可。</li></ol>'
        + '<p class="muted">点按任意桌面小组件可直接唤起 Allegro 并跳至对应页面。</p></div>'));
    } else if (plat === 'windows') {
      var wc = winWidgetCfg();
      if (AR.Bridge && AR.Bridge.getWinWidgetConfig) {
        AR.Bridge.getWinWidgetConfig().then(function (nativeCfg) {
          if (!nativeCfg || typeof nativeCfg !== 'object') { return; }
          var dirty = false;
          for (var k in nativeCfg) {
            if (Object.prototype.hasOwnProperty.call(nativeCfg, k) && wc[k] !== nativeCfg[k]) {
              wc[k] = nativeCfg[k];
              dirty = true;
            }
          }
          if (dirty) { AR.Store.save(true); }
        });
      }

      list.appendChild(widgetCard('当前贴片预览 · ' + (wc.kind === 'next' ? '最近的课' : (wc.kind === 'today' ? '今日课程' : '聚焦')),
        '实际将以无边框半透贴片形式常驻在 Windows 桌面', 'w-today',
        wc.kind === 'next' ? makeNextPreviewInner()
          : (wc.kind === 'today'
            ? ('<div class="wg-line"><b>今天 · ' + esc(U.WEEKDAY_NAMES[U.weekdayOf(new Date())]) + '</b><span class="wg-dim">' + (p.today ? p.today.length : 0) + ' 节课</span></div>' + makeTodayRows(4))
            : buildFocusPreviewInner(p)), ''));
      box.appendChild(list);

      box.appendChild(el('<div class="field-label" style="margin-top:14px">Windows 桌面贴片控制</div>'));
      box.appendChild(rowSwitch('开启桌面贴片', '在桌面显示常驻课表 / 聚焦卡片，可随时从系统托盘关闭', wc.enabled !== false, function (v) {
        wc.enabled = v;
        pushWinWidgetCfg(wc);
      }));
      box.appendChild(el('<div class="field-label" style="margin-top:8px">贴片内容模式</div>'));
      box.appendChild(segmented([
        { label: '聚焦全览', value: 'focus' },
        { label: '今日课程', value: 'today' },
        { label: '最近的课', value: 'next' }
      ], wc.kind || 'focus', function (v) {
        wc.kind = v;
        pushWinWidgetCfg(wc);
        renderSettings();
      }));
      box.appendChild(el('<div class="field-label" style="margin-top:8px">贴片尺寸</div>'));
      box.appendChild(segmented([
        { label: '小号', value: 'small' },
        { label: '中号', value: 'medium' },
        { label: '大号', value: 'large' }
      ], wc.size || 'medium', function (v) {
        wc.size = v;
        pushWinWidgetCfg(wc);
      }));
      box.appendChild(slider('贴片不透明度', 60, 100, Number(wc.opacity || 92), '%', function (v) {
        wc.opacity = v;
        pushWinWidgetCfg(wc);
      }));
      box.appendChild(rowSwitch('锁定贴片位置', '锁定后隐藏顶部拖拽栏，贴片固定在桌面位置', !!wc.locked, function (v) {
        wc.locked = v;
        pushWinWidgetCfg(wc);
      }));
      box.appendChild(rowSwitch('鼠标穿透（防误触）', '开启后鼠标点击直接穿过卡片点到桌面；可在托盘右键菜单取消', !!wc.clickThrough, function (v) {
        wc.clickThrough = v;
        pushWinWidgetCfg(wc);
      }));
      box.appendChild(rowSwitch('启动时自动显示贴片', '托盘常驻时保持贴片开启（即便关闭了主窗口）', wc.autoShow !== false, function (v) {
        wc.autoShow = v;
        pushWinWidgetCfg(wc);
      }));
      box.appendChild(el('<div class="widget-tips">'
        + '<b>Windows 贴片用法</b>'
        + '<p class="muted" style="margin:4px 0 0">未锁定时按住卡片顶部即可自由拖拽到桌面任意位置；右键点击系统托盘里的 <b>Allegro</b> 图标也可随时开关显示、切换内容与开关「鼠标穿透」。</p></div>'));
    } else {
      // Android 或 Web（展示 Android 完整 6 款样式 + 聚焦）
      var isAnd = (plat === 'android');
      list.appendChild(widgetCard('今日头 · 4×1', '日期、周次、今天几节课一秒看完', 'w-head',
        '<div class="wg-line"><b>' + esc(p.dateText || '9月14日 周一') + '</b>'
        + '<span class="wg-chip">' + esc(p.todayBadge || '08:00') + '</span></div>'
        + '<div class="wg-sub">第 ' + (p.weekNo || 1) + ' 周 · ' + esc(p.todaySub || '今天没有课') + '</div>', isAnd ? 'head' : ''));
      list.appendChild(presetRow('head', '今日头 4×1', [['A', '今天节数'], ['B', '下一节倒计时'], ['C', '剩余节数']]));
      (function () { var e = elementChips('head', '今日头'); if (e) { list.appendChild(e); } })();

      list.appendChild(widgetCard('下一节课 · 2×2', '课名、放大教室位置与上课时间', 'w-next',
        makeNextPreviewInner(), isAnd ? 'next' : ''));
      list.appendChild(presetRow('next', '下一节课 2×2', [['A', '课名·时间·地点'], ['B', '加周次'], ['C', '极简·倒计时']]));
      (function () { var e = elementChips('next', '下一节课'); if (e) { list.appendChild(e); } })();

      list.appendChild(widgetCard('今日课程清单 · 4×2', '最多 4 条，齐行圆角色条与上课地点', 'w-today',
        '<div class="wg-line"><b>今天 · ' + esc(U.WEEKDAY_NAMES[U.weekdayOf(new Date())]) + '</b>'
        + '<span class="wg-dim">' + (p.today ? p.today.length : 0) + ' 节课</span></div>' + makeTodayRows(3), isAnd ? 'today' : ''));
      list.appendChild(presetRow('today', '今日课程清单 4×2', [['A', '全部'], ['B', '只显示没上完'], ['C', '只看时间·课名']]));
      (function () { var e = elementChips('today', '今日清单'); if (e) { list.appendChild(e); } })();

      var grid = '', cells = {}, wk = p.week || [];
      for (var c = 0; c < wk.length; c++) {
        for (var r = Math.max(1, wk[c].s); r <= Math.max(wk[c].s, Math.min(wk[c].e, 6)); r++) {
          cells[r + '_' + wk[c].d] = wk[c].color || '#5B8DEF';
        }
      }
      for (var rr = 1; rr <= 5; rr++) {
        grid += '<div class="wg-grid-row">';
        for (var dd = 1; dd <= 7; dd++) {
          var col = cells[rr + '_' + dd];
          grid += '<span class="wg-cell"' + (col ? ' style="background:' + esc(col) + '"' : '') + '></span>';
        }
        grid += '</div>';
      }
      list.appendChild(widgetCard('本周迷你课表 · 4×3', '日期在上高亮今日、圆角色块按节次排布', 'w-week',
        '<div class="wg-line"><b>第 ' + (p.weekNo || 1) + ' 周</b><span class="wg-dim">'
        + esc(p.weekRange || '') + '</span></div>'
        + '<div class="wg-grid-head">' + (p.dates || ['一', '二', '三', '四', '五', '六', '日'])
          .map(function (d) { return '<span>' + esc(d) + '</span>'; }).join('') + '</div>'
        + grid, isAnd ? 'week' : ''));
      list.appendChild(presetRow('week', '本周迷你课表 4×3', [['A', '周一到周五'], ['B', '含周末'], ['C', '今天起两天']]));
      (function () { var e = elementChips('week', '本周课表'); if (e) { list.appendChild(e); } })();

      list.appendChild(widgetCard('聚焦 · 4×2 / 4×3（新增）', '下节课 + 近期考试日程 + 作业与任务打卡', 'w-today',
        buildFocusPreviewInner(p), isAnd ? 'focus' : ''));

      list.appendChild(widgetCard('快捷入口 · 4×1', '今日 / 周表 / 导入 / 设置，一键直达', 'w-shortcut',
        '<div class="wg-line"><b>' + esc(p.dateText || '今天') + '</b></div>'
        + '<div class="wg-btns"><span>今日</span><span>周表</span><span>导入</span><span>设置</span></div>', isAnd ? 'shortcuts' : ''));

      box.appendChild(list);

      if (isAnd) {
        var tipsEl = el('<div class="widget-tips">'
          + '<b>怎么加到桌面</b>'
          + '<ol class="steps"><li>回到手机桌面，长按空白处 → 选择「卡片 / 小组件」。</li>'
          + '<li>在列表里找到 <b>Allegro</b>，就能看到上面这 6 种样式（含新增「聚焦」）。</li>'
          + '<li>拖到桌面上即可；长按卡片可自由调整 4×2 / 4×3 大小。</li></ol>'
          + '<p class="muted">ColorOS / 一加 / 小米等桌面：若点「添加到桌面」无弹窗，请先在应用权限里开启「创建桌面快捷方式」。</p>'
          + '<div class="row gap" style="margin-top:8px"><button type="button" class="chip-btn sm" id="wgOpenAppPerm">打开应用权限设置</button></div></div>');
        var permBtn = tipsEl.querySelector('#wgOpenAppPerm');
        if (permBtn) {
          permBtn.addEventListener('click', function () {
            AR.Bridge.haptic('light', permBtn);
            if (AR.Bridge && AR.Bridge.openAppDetails) { AR.Bridge.openAppDetails(); }
          });
        }
        box.appendChild(tipsEl);
      }
    }

    var diagBox = el('<p class="muted" id="wgDiagBox" style="margin-top:8px;font-size:12px;line-height:1.5"></p>');
    box.appendChild(diagBox);
    function fmtDiagTs(ms) {
      if (!ms) { return '尚未写入'; }
      var dt = new Date(ms);
      function p2(n) { return n < 10 ? '0' + n : String(n); }
      return (dt.getMonth() + 1) + '-' + p2(dt.getDate()) + ' ' + p2(dt.getHours()) + ':' + p2(dt.getMinutes()) + ':' + p2(dt.getSeconds());
    }
    function refreshDiag() {
      if (!(AR.Bridge && AR.Bridge.widgetDiagnostics)) { return; }
      AR.Bridge.widgetDiagnostics().then(function (dg) {
        if (!dg) {
          diagBox.textContent = (plat === 'web') ? '浏览器模式下仅预览内容，客户端中可同步到桌面。' : '卡片状态暂不可用';
          return;
        }
        if (plat === 'macos') {
          diagBox.textContent = 'macOS 共享快照已就绪 · 写入时间：' + fmtDiagTs(dg.updatedAt)
            + (dg.hasPayload ? ('（' + (dg.dateText || '今天') + '，今日 ' + (dg.todayCount || 0) + ' 节）') : '');
          return;
        }
        if (plat === 'windows') {
          diagBox.textContent = 'Windows 贴片状态：' + (dg.visible ? '显示中' : '已隐藏')
            + ' · 数据写入：' + fmtDiagTs(dg.updatedAt)
            + (dg.clickThrough ? ' · 当前开启鼠标穿透' : '');
          return;
        }
        diagBox.textContent = '桌面已放 ' + (dg.total || 0) + ' 个卡片 · 数据写入：' + fmtDiagTs(dg.updatedAt)
          + (dg.lastRefreshAt ? (' · 最近刷新：' + fmtDiagTs(dg.lastRefreshAt)) : '')
          + (dg.hasPayload ? ('（' + (dg.dateText || '已就绪') + '，今日 ' + (dg.todayCount || 0) + ' 节）') : '（尚未写入课表数据）')
          + (dg.inflateError ? (' · 布局自检异常：' + dg.inflateError) : ' · 6 款小组件渲染自检正常')
          + (dg.lastError ? (' · 异常：' + dg.lastError) : '');
        var pins = box.querySelectorAll('.wp-pin');
        for (var pi = 0; pi < pins.length; pi++) {
          pins[pi].hidden = !dg.supportedPin;
        }
      });
    }

    var row = el('<div class="row gap" style="margin-top:10px">'
      + '<button class="btn primary" type="button" id="btnWidgetSync">'
      + (plat === 'macos' ? '立即同步小组件' : '立即刷新卡片数据') + '</button></div>');
    row.querySelector('#btnWidgetSync').addEventListener('click', function () {
      AR.Bridge.haptic('medium', row);
      syncWidgetAppearance();
      var pSync = (AR.WidgetData && AR.WidgetData.sync) ? AR.WidgetData.sync(true) : Promise.resolve({ ok: false });
      Promise.resolve(pSync).then(function (res) {
        if (res && res.unsupported) {
          AR.UI.toast('已更新预览数据（桌面小组件需在客户端中生效）');
        } else if (res && res.ok === false) {
          AR.UI.toast('卡片数据刷新失败：' + (res.error || '写入异常'));
        } else if (plat === 'macos') {
          AR.UI.toast('已把最新课表与聚焦数据同步给 macOS 小组件');
        } else if (plat === 'windows') {
          AR.UI.toast('已刷新 Windows 桌面贴片内容');
        } else if (res && res.count > 0) {
          AR.UI.toast('已把最新课表同步给 ' + res.count + ' 个桌面卡片');
        } else {
          AR.UI.toast('课表数据已写入本机（当前桌面尚未放置 Allegro 卡片）');
        }
        refreshDiag();
      });
    });
    box.appendChild(row);
    setTimeout(refreshDiag, 20);
    return panel('桌面卡片与贴片', box, 'widgets');
  }

  function panelFocusCustom() {
    if (!(AR.WidgetData && AR.WidgetData.focusConfig)) { return null; }
    var box = el('<div></div>');
    renderFocusCustomSection(box);
    return panel('聚焦卡片自定义', box, 'widgets-focus');
  }

  function widgetCard(title, sub, cls, inner, kind) {
    var node = el('<div class="widget-preview ' + cls + '">'
      + '<div class="wp-head"><span class="wp-title">' + esc(title) + '</span>'
      + '<span class="wp-sub">' + esc(sub) + '</span>'
      + (kind ? '<button type="button" class="chip-btn sm wp-pin" data-kind="' + esc(kind) + '" hidden style="margin-left:auto">添加到桌面</button>' : '')
      + '</div><div class="wp-body">' + inner + '</div></div>');
    var pinBtn = node.querySelector('.wp-pin');
    if (pinBtn) {
      pinBtn.addEventListener('click', function () {
        var k = pinBtn.getAttribute('data-kind');
        AR.Bridge.haptic('light', pinBtn);
        if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
        AR.Bridge.requestPinWidget(k).then(function (ok) {
          AR.UI.toast(ok ? '已请求桌面添加；若未弹窗请检查「创建桌面快捷方式」权限或从桌面「+ 小组件」手动添加' : '当前桌面暂不支持一键添加，请从桌面「+ 小组件」手动拖入');
        });
      });
    }
    return node;
  }

  /**
   * 滑块（设置里的尺寸 / 分钟数都用它）。
   *
   * 老版本是一行三列的 grid：标签 76px + 轨道 + 数值 54px。在直板手机上
   * 标签会折成两三行、轨道只剩一百来像素 —— 34 档挤在 100px 里，一格 3px，
   * 手指根本捏不准，这才是"滑块不好用"的真正原因。现在：
   *   ① 标签与数值合并成一行放上面，轨道独占一整行（长了一倍多，精度跟着翻倍）；
   *   ② 两端加 − / + 微调按钮，点一下 1%，长按连续（420ms 后每 90ms 一跳），
   *      想精确调的时候不用再跟手指较劲；
   *   ③ 拇指加大到 24px、轨道 6px，并且已填充部分用主题色画出来，一眼看出当前比例；
   *   ④ touch-action: none —— 在滑块上横向拖动不会再被设置页的纵向滚动抢走；
   *   ⑤ 拖动时按帧（rAF）提交，避免每一帧里塞好几次重排。
   */
  function slider(label, min, max, value, unit, onInput) {
    var node = el('<div class="slider-row">'
      + '<div class="sld-head"><span class="lbl">' + esc(label) + '</span>'
      + '<span class="val">' + value + unit + '</span></div>'
      + '<div class="sld-body">'
      + '<button class="sld-step" type="button" data-step="-1" aria-label="减小">−</button>'
      + '<input type="range" min="' + min + '" max="' + max + '" step="1" value="' + value + '">'
      + '<button class="sld-step" type="button" data-step="1" aria-label="增大">＋</button>'
      + '</div></div>');
    var range = node.querySelector('input');
    var val = node.querySelector('.val');
    var lo = Number(min), hi = Number(max);
    var rafId = 0;

    /** 只刷新"显示层"：数值文案 + 轨道填充比例（不动布局） */
    function paint() {
      var v = Number(range.value) || 0;
      val.textContent = v + unit;
      var pct = hi > lo ? ((v - lo) / (hi - lo)) * 100 : 0;
      range.style.setProperty('--fill', pct.toFixed(1) + '%');
    }

    function commit(v) {
      var next = Math.max(lo, Math.min(hi, Math.round(v)));
      if (next === Number(range.value)) { return; }
      range.value = String(next);
      paint();
      onInput(next);
    }

    /**
     * 手指落在滑块上"纵向"滚设置页时，WebView 仍会先按触点的横坐标改一次值
     * （页面滚走了、值却被改花了）。这里记下按下时的值，一旦判断是纵向手势，
     * 或者浏览器接管平移发了 pointercancel，就把值还原回去。
     */
    var down = null, suppressClick = false;
    function isVertical(ev) {
      return !!down && Math.abs(ev.clientY - down.y) > Math.abs(ev.clientX - down.x) + 6;
    }
    function restoreTo(v) {
      if (Number(range.value) !== v) { range.value = String(v); paint(); }
    }
    /** 浏览器内部的滑块状态会在手势结束时再写一次值，所以延后一拍再还原 */
    function restoreLater(v) { setTimeout(function () { restoreTo(v); }, 0); }
    range.addEventListener('pointerdown', function (ev) {
      down = { x: ev.clientX, y: ev.clientY, v: Number(range.value) };
    });
    range.addEventListener('pointermove', function (ev) {
      if (isVertical(ev)) { restoreTo(down.v); }
    });
    range.addEventListener('input', function (ev) {
      if (isVertical(ev)) { restoreTo(down.v); return; }   // 纵向手势 = 滚页面，不是调值
      paint();
      if (rafId) { return; }                 // 同一帧里只提交一次
      rafId = requestAnimationFrame(function () { rafId = 0; onInput(Number(range.value)); });
    });
    function endTouch(ev, cancelled) {
      if (!down) { return; }
      if (cancelled || isVertical(ev)) {
        var v = down.v;
        suppressClick = true;
        restoreTo(v);
        restoreLater(v);
      }
      down = null;
    }
    range.addEventListener('pointerup', function (ev) { endTouch(ev, false); });
    range.addEventListener('pointercancel', function (ev) { endTouch(ev, true); });
    range.addEventListener('change', function () { AR.Bridge.haptic('light', node); });
    /**
     * 点轨道任意位置直接跳到那个值。
     * 原生 range 在"点轨道"上的行为各家 WebView 不一致（有的跳、有的只挪一点点、
     * 有的完全不动），这里按坐标自己算一次，保证点哪儿到哪儿；
     * 拖动结束时浏览器也会补一次 click，那时算出来的值和当前值一样，commit 会直接跳过。
     */
    range.addEventListener('click', function (ev) {
      var r = range.getBoundingClientRect();
      if (!r.width) { return; }
      // 纵向滚页面之后浏览器可能补一次 click：别拿它改值
      if (suppressClick) { suppressClick = false; return; }
      var thumb = 26;                        // 拇指宽度，可用轨道要扣掉它
      var usable = Math.max(1, r.width - thumb);
      var ratio = (ev.clientX - r.left - thumb / 2) / usable;
      commit(lo + Math.max(0, Math.min(1, ratio)) * (hi - lo));
      AR.Bridge.haptic('light', range);
    });

    // − / + 微调：点一下 1%，按住连续走
    var stepBtns = node.querySelectorAll('.sld-step');
    for (var si = 0; si < stepBtns.length; si++) {
      (function (btn) {
        var delta = Number(btn.getAttribute('data-step')) || 0;
        var holdTimer = null, repeatTimer = null;
        function bump() { commit(Number(range.value) + delta); }
        function stop() {
          if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
          if (repeatTimer) { clearInterval(repeatTimer); repeatTimer = null; }
        }
        btn.addEventListener('pointerdown', function (ev) {
          ev.preventDefault();
          AR.Bridge.haptic('light', btn);
          bump();
          stop();
          holdTimer = setTimeout(function () { repeatTimer = setInterval(bump, 90); }, 420);
        });
        btn.addEventListener('pointerup', stop);
        btn.addEventListener('pointercancel', stop);
        btn.addEventListener('pointerleave', stop);
      })(stepBtns[si]);
    }
    paint();
    return node;
  }

  /** 设置页里的实时预览（不重排真实界面） */
  function drawPreview() {
    var box = $('layoutPreview');
    if (!box) { return; }
    var W = box.clientWidth, H = box.clientHeight, gap = 4;
    var week = AR.UI.sizeOf('week'), next = AR.UI.sizeOf('next');
    var wNext2 = Math.max(24, Math.min(W * next.w / 100, W * 0.7));
    var hWeek = Math.max(16, Math.min(H * week.h / 100, H * 0.6));
    var a = { l: 0, t: 0, w: W - wNext2 - gap, h: hWeek };
    var b = { l: 0, t: hWeek + gap, w: W - wNext2 - gap, h: H - hWeek - gap };
    var c = { l: W - wNext2, t: 0, w: wNext2, h: H };
    // 左手模式：预览也跟着镜像，开关一拨就能看出左右对调
    if (S.settings.layout.leftHand) {
      a.l = W - a.l - a.w;
      b.l = W - b.l - b.w;
      c.l = W - c.l - c.w;
    }
    setPreview('pv-week', a);
    setPreview('pv-today', b);
    setPreview('pv-next', c);
  }

  function setPreview(cls, box) {
    var node = document.querySelector('.' + cls);
    if (!node) { return; }
    node.style.left = box.l + 'px';
    node.style.top = box.t + 'px';
    node.style.width = Math.max(box.w, 12) + 'px';
    node.style.height = Math.max(box.h, 12) + 'px';
  }

  /* ── 学期管理辅助：状态文案 / 新建·编辑·复制弹窗 / 删除弹窗 / 子页 ── */
  function semStatusText(sem) {
    if (!sem || !sem.startDate) { return '未设开学日'; }
    var total = Math.max(1, Number(sem && sem.weekCount) || 20);
    var wk = AR.Schedule.weekNumber(new Date(), sem);
    if (wk < 1) { return '未开始'; }
    if (wk > total) { return '已结束'; }
    return '第 ' + wk + ' / ' + total + ' 周';
  }

  function uniqueSemesterName(baseName, excludeId) {
    var list = AR.Store.semesterList ? AR.Store.semesterList() : [];
    var used = {};
    for (var i = 0; i < list.length; i++) {
      if (list[i].id !== excludeId) { used[list[i].name] = true; }
    }
    if (!used[baseName]) { return baseName; }
    for (var n = 2; n < 99; n++) {
      var cand = baseName + ' ' + n;
      if (!used[cand]) { return cand; }
    }
    return baseName + ' ' + Date.now();
  }

  function syncAfterSemesterChange() {
    try { if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); } } catch (e) { }
    refreshAll();
    if (AR.UI && AR.UI.currentView && AR.UI.currentView() === 'settings') {
      renderSettings();
    }
  }

  function openSemesterFormModal(mode, srcSem, onDone) {
    var isNew = (mode === 'new');
    var isEdit = (mode === 'edit');
    var isClone = (mode === 'clone');
    var curSem = AR.Store.currentSemester ? AR.Store.currentSemester() : null;
    var now = new Date();
    var mondayKey = U.dateKey(U.mondayOf(now));
    var defName = '';
    var defStart = mondayKey;
    var defWeeks = (curSem && curSem.weekCount) || 20;
    if (isNew) {
      defName = uniqueSemesterName(now.getFullYear() + ' ' + (now.getMonth() >= 6 ? '秋季学期' : '春季学期'), '');
    } else if (isEdit && srcSem) {
      defName = srcSem.name || '';
      defStart = srcSem.startDate || '';
      defWeeks = Math.max(1, Math.min(30, Number(srcSem.weekCount) || 20));
    } else if (isClone && srcSem) {
      defName = uniqueSemesterName((srcSem.name || '我的学期') + ' 副本', '');
      defStart = mondayKey;
      defWeeks = Math.max(1, Math.min(30, Number(srcSem.weekCount) || 20));
    }

    var srcCourseCount = (isClone && srcSem && AR.Store.courseCountOfSemester)
      ? AR.Store.courseCountOfSemester(srcSem.id) : 0;

    var body = el('<div></div>');
    body.appendChild(el('<div class="field"><label class="field-label">学期名称</label>'
      + '<input class="input" id="semFrmName" maxlength="24" value="' + esc(defName) + '" placeholder="例如：2026 秋季学期"></div>'));
    body.appendChild(el('<div class="field"><label class="field-label">开学第一周周一</label>'
      + '<input class="input" id="semFrmStart" type="date" value="' + esc(defStart) + '"></div>'));
    body.appendChild(el('<div class="field"><label class="field-label">总周数</label>'
      + '<input class="input" id="semFrmWeeks" type="number" min="1" max="30" value="' + defWeeks + '"></div>'));

    var chkCopyPeriods = null;
    var chkCloneCourses = null;
    var chkSwitchTo = null;

    if (isNew) {
      var optsBox = el('<div class="sem-opt-list"></div>');
      if (curSem) {
        var cpLab = el('<label class="mine-chk"><input type="checkbox" checked><span>沿用「' + esc(curSem.name || '当前学期') + '」的节次作息</span></label>');
        chkCopyPeriods = cpLab.querySelector('input');
        optsBox.appendChild(cpLab);
      }
      var swLab = el('<label class="mine-chk"><input type="checkbox" checked><span>创建后立即切换到该学期</span></label>');
      chkSwitchTo = swLab.querySelector('input');
      optsBox.appendChild(swLab);
      body.appendChild(optsBox);
    } else if (isClone && srcSem) {
      var clOpts = el('<div class="sem-opt-list"></div>');
      clOpts.appendChild(el('<p class="muted" style="margin:0 0 4px">将自动沿用「' + esc(srcSem.name || '原学期') + '」的节次作息与总周数。</p>'));
      if (srcCourseCount > 0) {
        var ccLab = el('<label class="mine-chk"><input type="checkbox"><span>同时复制课程与课表（共 ' + srcCourseCount + ' 门课，不含调课与作业）</span></label>');
        chkCloneCourses = ccLab.querySelector('input');
        clOpts.appendChild(ccLab);
      }
      var cswLab = el('<label class="mine-chk"><input type="checkbox" checked><span>创建后立即切换到新学期</span></label>');
      chkSwitchTo = cswLab.querySelector('input');
      clOpts.appendChild(cswLab);
      body.appendChild(clOpts);
    }

    var title = isEdit ? '编辑学期' : (isClone ? '复制学期' : '新建学期');
    var sub = isEdit ? ('原开学日 ' + ((srcSem && srcSem.startDate) || '—'))
      : (isClone ? ('基于「' + ((srcSem && srcSem.name) || '') + '」创建新学期') : '设置名称、开学第一周周一与总周数');
    var okLabel = isEdit ? '保存' : (isClone ? '创建副本' : '创建');

    AR.UI.openModal({
      title: title,
      sub: sub,
      body: body,
      fixed: true,
      actions: [{
        label: okLabel, kind: 'primary', onClick: function (close) {
          var nm = String(($('semFrmName') && $('semFrmName').value) || '').trim();
          var st = String(($('semFrmStart') && $('semFrmStart').value) || '').trim();
          var wkRaw = Number($('semFrmWeeks') && $('semFrmWeeks').value);
          if (!nm) { AR.UI.toast('请填写学期名称'); return; }
          if (!st) { AR.UI.toast('请选择开学第一周周一'); return; }
          if (!isValidDateKey(st)) { AR.UI.toast('开学日期格式无效'); return; }
          if (!isFinite(wkRaw) || wkRaw < 1 || wkRaw > 30) {
            AR.UI.toast('总周数请填写 1 到 30 之间的整数');
            return;
          }
          var wk = Math.round(wkRaw);
          var stDate = U.parseDateKey ? U.parseDateKey(st) : null;
          var nonMonday = !!(stDate && stDate.getDay() !== 1);
          var res;
          if (isEdit && srcSem) {
            res = AR.Store.updateSemester(srcSem.id, { name: nm, startDate: st, weekCount: wk });
          } else if (isClone && srcSem) {
            res = AR.Store.addSemester({
              name: nm, startDate: st, weekCount: wk,
              copyPeriodsFrom: srcSem.id,
              cloneCoursesFrom: srcSem.id,
              cloneCourses: !!(chkCloneCourses && chkCloneCourses.checked),
              switchTo: !chkSwitchTo || chkSwitchTo.checked
            });
          } else {
            res = AR.Store.addSemester({
              name: nm, startDate: st, weekCount: wk,
              copyPeriodsFrom: (curSem && chkCopyPeriods && chkCopyPeriods.checked) ? curSem.id : '',
              switchTo: !chkSwitchTo || chkSwitchTo.checked
            });
          }
          if (!res || !res.ok) {
            AR.UI.toast((res && res.message) || '操作失败');
            return;
          }
          close();
          AR.Bridge.haptic('medium', $('settingsGrid'));
          syncAfterSemesterChange();
          if (onDone) { onDone(res.semester); }
          if (isEdit) {
            AR.UI.toast('已更新「' + nm + '」' + (nonMonday ? '（非周一将按所在周的周一计算）' : ''));
          } else if (isClone) {
            AR.UI.toast('已复制为「' + nm + '」' + (res.clonedCourses ? ('（含 ' + res.clonedCourses + ' 门课）') : '') + (nonMonday ? '（非周一将按所在周的周一计算）' : ''));
          } else {
            AR.UI.toast('已创建「' + nm + '」' + (nonMonday ? '（非周一将按所在周的周一计算）' : ''));
          }
        }
      }]
    });
    if (AR.Pickers && AR.Pickers.enhance) {
      try { AR.Pickers.enhance(body); } catch (ep) { }
    }
    var nmInp = $('semFrmName');
    if (nmInp) { setTimeout(function () { try { nmInp.focus(); nmInp.select(); } catch (ef) { } }, 60); }
  }

  function openSemesterDeleteModal(sem, onDone) {
    if (!sem) { return; }
    var list = AR.Store.semesterList ? AR.Store.semesterList() : [];
    var last = list.length <= 1;
    var cur = AR.Store.currentSemester ? AR.Store.currentSemester() : null;
    var isCur = !!(cur && cur.id === sem.id);
    var courses = AR.Store.courseCountOfSemester ? AR.Store.courseCountOfSemester(sem.id) : 0;
    var blocks = AR.Store.blockCountOfSemester ? AR.Store.blockCountOfSemester(sem.id) : 0;
    var counts = AR.Store.semesterScopedCounts
      ? AR.Store.semesterScopedCounts(sem.id)
      : { tasks: 0, tasks2: 0, quickTodos: 0, events: (AR.Store.eventCountOfSemesterRange ? AR.Store.eventCountOfSemesterRange(sem.id) : 0) };
    var iso = AR.Store.semesterIsolationSettings
      ? AR.Store.semesterIsolationSettings()
      : { tasks: true, tasks2: false, quickTodos: false, events: false };

    var body = el('<div></div>');
    body.appendChild(el('<p class="muted" style="margin-top:0">确认删除「<b>' + esc(sem.name || '未命名学期') + '</b>」吗？</p>'));
    body.appendChild(el('<p class="muted">将一并移入回收站：<b>' + courses + '</b> 门课、<b>' + blocks + '</b> 条排课（含调课记录）'
      + (counts.tasks ? ('与 <b>' + counts.tasks + '</b> 条关联作业') : '')
      + '。删除前会自动保留本地回滚快照，从回收站恢复学期时可同批次还原。'
      + (last ? '<br>这是唯一一个学期，不能删除。' : (isCur ? '<br>删除后会自动切换到剩下的第一个学期。' : ''))
      + '</p>'));
    var chkDelT2 = null, chkDelQt = null, chkDelEv = null;
    if (!last && iso.tasks2 && counts.tasks2 > 0) {
      var t2Lab = el('<label class="mine-chk" style="margin-top:10px"><input type="checkbox"><span>同时移入回收站：该学期的 ' + counts.tasks2 + ' 条任务</span></label>');
      chkDelT2 = t2Lab.querySelector('input');
      body.appendChild(t2Lab);
    }
    if (!last && iso.quickTodos && counts.quickTodos > 0) {
      var qtLab = el('<label class="mine-chk" style="margin-top:8px"><input type="checkbox"><span>同时移入回收站：该学期的 ' + counts.quickTodos + ' 条待办速记</span></label>');
      chkDelQt = qtLab.querySelector('input');
      body.appendChild(qtLab);
    }
    if (!last && counts.events > 0) {
      var evLabelTxt = iso.events
        ? ('同时移入回收站：该学期的 ' + counts.events + ' 条日程')
        : ('同时移入回收站：该学期日期范围内的 ' + counts.events + ' 条日程');
      var evLab = el('<label class="mine-chk" style="margin-top:8px"><input type="checkbox"><span>' + evLabelTxt + '</span></label>');
      chkDelEv = evLab.querySelector('input');
      body.appendChild(evLab);
    }

    AR.UI.openModal({
      title: '删除学期',
      sub: (sem.startDate || '—') + ' 起 · ' + (sem.weekCount || 20) + ' 周',
      body: body,
      actions: [{
        label: last ? '不能删除' : '删除学期',
        kind: last ? '' : 'danger',
        onClick: function (close) {
          if (last) { close(); return; }
          var res = AR.Store.removeSemester(sem.id, {
            deleteEvents: !!(chkDelEv && chkDelEv.checked),
            deleteTasks2: !!(chkDelT2 && chkDelT2.checked),
            deleteQuickTodos: !!(chkDelQt && chkDelQt.checked)
          });
          if (!res || !res.ok) {
            AR.UI.toast((res && res.message) || '删除失败');
            return;
          }
          close();
          AR.Bridge.haptic('warn', $('settingsGrid'));
          syncAfterSemesterChange();
          if (onDone) { onDone(); }
          AR.UI.toast('已删除「' + (sem.name || '') + '」');
        }
      }]
    });
  }

  /** 独立子页：学期管理（课程与课表 / 数据管理 双入口共享） */
  function panelSemesterManager(originCat) {
    var box = el('<div></div>');
    var list = AR.Store.semesterList ? AR.Store.semesterList() : [];
    var cur = AR.Store.currentSemester ? AR.Store.currentSemester() : null;
    var onlyOne = list.length <= 1;

    var bar = el('<div class="sem-top-bar">'
      + '<span class="muted">共 ' + list.length + ' 个学期 · 切换后今日、周表与提醒同步更新</span>'
      + '<button class="btn primary" type="button" id="smNewBtn">＋ 新建学期</button>'
      + '</div>');
    bar.querySelector('#smNewBtn').addEventListener('click', function () {
      AR.Bridge.haptic('light', bar.querySelector('#smNewBtn'));
      openSemesterFormModal('new', null);
    });
    box.appendChild(bar);

    var host = el('<div class="sem-mgr-list"></div>');
    if (!list.length) {
      host.appendChild(el('<p class="muted" style="margin:6px 0 0">还没有任何学期，点上方「＋ 新建学期」开始。</p>'));
    }
    for (var i = 0; i < list.length; i++) {
      (function (sem) {
        var isCur = !!(cur && cur.id === sem.id);
        var courses = AR.Store.courseCountOfSemester ? AR.Store.courseCountOfSemester(sem.id) : 0;
        var blocks = AR.Store.blockCountOfSemester ? AR.Store.blockCountOfSemester(sem.id) : 0;
        var stTxt = semStatusText(sem);
        var card = el('<div class="sem-card' + (isCur ? ' is-current' : '') + '">'
          + '<div class="sem-card-head">'
          + '<span class="sem-card-title"><b>' + esc(sem.name || '未命名学期') + '</b>'
          + (isCur ? '<span class="sem-cur-tag">当前</span>' : '') + '</span>'
          + '<span class="sem-status-tag">' + esc(stTxt) + '</span>'
          + '</div>'
          + '<div class="sem-meta">' + esc(sem.startDate || '未设开学日') + ' 起 · '
          + (sem.weekCount || 20) + ' 周 · ' + courses + ' 门课 · ' + blocks + ' 条排课</div>'
          + '<div class="sem-acts"></div>'
          + '</div>');
        var acts = card.querySelector('.sem-acts');

        if (!isCur) {
          var swBtn = el('<button class="chip-btn sem-act-pri" type="button">设为当前</button>');
          swBtn.addEventListener('click', function () {
            var res = AR.Store.setCurrentSemester(sem.id);
            if (!res || !res.ok) { AR.UI.toast((res && res.message) || '切换失败'); return; }
            AR.Bridge.haptic('medium', swBtn);
            syncAfterSemesterChange();
            AR.UI.toast('已切换到「' + (sem.name || '') + '」');
          });
          acts.appendChild(swBtn);
        }

        var editBtn = el('<button class="chip-btn" type="button">编辑</button>');
        editBtn.addEventListener('click', function () {
          AR.Bridge.haptic('light', editBtn);
          openSemesterFormModal('edit', sem);
        });
        acts.appendChild(editBtn);

        var cloneBtn = el('<button class="chip-btn" type="button">复制</button>');
        cloneBtn.addEventListener('click', function () {
          AR.Bridge.haptic('light', cloneBtn);
          openSemesterFormModal('clone', sem);
        });
        acts.appendChild(cloneBtn);

        var crsBtn = el('<button class="chip-btn" type="button">课程 ›</button>');
        crsBtn.addEventListener('click', function () {
          AR.Bridge.haptic('light', crsBtn);
          if (originCat === 'syncdata') { openSyncdataSub('courses', sem.id); }
          else { openScheduleSub('courses', sem.id); }
        });
        acts.appendChild(crsBtn);

        var delBtn = el('<button class="chip-btn sem-act-del" type="button"'
          + (onlyOne ? ' disabled title="至少保留一个学期"' : '') + '>删除</button>');
        if (!onlyOne) {
          delBtn.addEventListener('click', function () {
            AR.Bridge.haptic('warn', delBtn);
            openSemesterDeleteModal(sem);
          });
        }
        acts.appendChild(delBtn);

        host.appendChild(card);
      })(list[i]);
    }
    box.appendChild(host);

    // 跨学期数据隔离自定义开关（默认仅作业按学期隔离）
    if (AR.Store.semesterIsolationSettings && AR.Store.setSemesterIsolation) {
      var isoCfg = AR.Store.semesterIsolationSettings();
      var isoBox = el('<div class="sem-iso-box"></div>');
      isoBox.appendChild(el('<div class="field-label" style="margin-top:0">跨学期数据隔离</div>'));
      isoBox.appendChild(el('<p class="muted" style="margin:2px 0 8px">课程、排课、调课与作息始终按学期隔离；以下数据可按需分开显示。</p>'));
      var isoDefs = [
        { k: 'tasks', label: '作业', desc: '切换学期时只显示当前学期的作业' },
        { k: 'tasks2', label: '任务', desc: '每日/每周及目标任务按学期分开' },
        { k: 'quickTodos', label: '待办速记', desc: '速记清单按学期分开' },
        { k: 'events', label: '日程', desc: '考试、讲座、活动等按学期分开' }
      ];
      for (var ii = 0; ii < isoDefs.length; ii++) {
        (function (def) {
          var rowEl = rowSwitch(def.label, def.desc, !!isoCfg[def.k], function (next) {
            var inp = rowEl.querySelector('input');
            if (!next) {
              AR.Store.setSemesterIsolation(def.k, false, false);
              syncAfterSemesterChange();
              AR.UI.toast(def.label + '已改为跨学期共用');
              return;
            }
            var un = AR.Store.unassignedCountOf ? AR.Store.unassignedCountOf(def.k) : 0;
            if (un > 0) {
              var curName = (cur && cur.name) || '当前学期';
              var decided = false;
              var mBody = el('<p class="muted" style="margin:0">现有 <b>' + un + '</b> 条历史' + esc(def.label)
                + '尚未归属学期。请选择它们的归属方式：</p>');
              AR.UI.openModal({
                title: '开启' + def.label + '按学期隔离',
                body: mBody,
                actions: [
                  {
                    label: '保留为跨学期通用',
                    onClick: function (close) {
                      decided = true;
                      AR.Store.setSemesterIsolation(def.k, true, false);
                      close();
                      syncAfterSemesterChange();
                      AR.UI.toast('已开启' + def.label + '按学期隔离（历史项保持通用）');
                    }
                  },
                  {
                    label: '归入「' + curName + '」',
                    kind: 'primary',
                    onClick: function (close) {
                      decided = true;
                      var rIso = AR.Store.setSemesterIsolation(def.k, true, true);
                      close();
                      syncAfterSemesterChange();
                      AR.UI.toast('已开启隔离，并将 ' + (rIso.assigned || 0) + ' 条历史' + def.label + '归入「' + curName + '」');
                    }
                  }
                ],
                onClose: function () {
                  if (!decided && inp) { inp.checked = false; }
                }
              });
              return;
            }
            AR.Store.setSemesterIsolation(def.k, true, false);
            syncAfterSemesterChange();
            AR.UI.toast('已开启' + def.label + '按学期隔离');
          });
          isoBox.appendChild(rowEl);
        })(isoDefs[ii]);
      }
      box.appendChild(isoBox);
    }

    return panel('学期管理', box, 'semester-mgr');
  }

  /* 3 · 课程与课表（精简主卡：当前学期摘要 + 学期管理 / 课程管理双入口） */
  function panelSchedule() {
    var sem = AR.Store.currentSemester();
    var box = el('<div></div>');
    var allSems = AR.Store.semesterList ? AR.Store.semesterList() : [];
    if (!sem) {
      box.appendChild(el('<p class="muted">还没有学期数据，导入课表或新建学期后即可管理。</p>'));
      var addBtn = el('<button class="btn primary" type="button" style="margin-top:8px">＋ 新建学期</button>');
      addBtn.addEventListener('click', function () {
        AR.Bridge.haptic('light', addBtn);
        openSemesterFormModal('new', null);
      });
      box.appendChild(addBtn);
      return panel('学期与课程', box, 'schedule');
    }

    var semCourses = AR.Store.courseList ? AR.Store.courseList().filter(function (c) {
      return !c.semesterId || c.semesterId === sem.id;
    }) : [];
    var orphanList = AR.Store.orphanCourses ? AR.Store.orphanCourses(sem.id) : [];

    var curCard = el('<div class="sem-cur-card">'
      + '<div class="sem-cur-main">'
      + '<div class="sem-cur-top"><b>' + esc(sem.name || '未命名学期') + '</b>'
      + '<span class="sem-status-tag">' + esc(semStatusText(sem)) + '</span></div>'
      + '<div class="sem-meta">' + esc(sem.startDate || '未设开学日') + ' 起 · '
      + (sem.weekCount || 20) + ' 周 · ' + semCourses.length + ' 门课</div>'
      + '</div>'
      + '<button class="chip-btn" type="button" id="curSemEditBtn">编辑</button>'
      + '</div>');
    curCard.querySelector('#curSemEditBtn').addEventListener('click', function () {
      AR.Bridge.haptic('light', curCard.querySelector('#curSemEditBtn'));
      openSemesterFormModal('edit', sem);
    });
    box.appendChild(curCard);

    var entryList = el('<div class="sd-entry-list" style="margin-top:10px"></div>');

    var smBtn = el('<button class="sd-entry-btn" type="button">'
      + '<span class="sd-entry-ico" aria-hidden="true">' + setIconSvg('course') + '</span>'
      + '<span class="sd-entry-main"><b>学期管理</b><i>共 ' + allSems.length + ' 个学期 · 切换 / 新建 / 复制 / 编辑 / 删除</i></span>'
      + '<span class="sd-entry-cnt">' + allSems.length + '</span>'
      + '<span class="set-cat-go">›</span></button>');
    smBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', smBtn);
      openScheduleSub('semesters');
    });
    entryList.appendChild(smBtn);

    var cmBtn = el('<button class="sd-entry-btn" type="button">'
      + '<span class="sd-entry-ico" aria-hidden="true"><svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></span>'
      + '<span class="sd-entry-main"><b>课程管理</b><i>当前学期共 ' + semCourses.length + ' 门课程'
      + (orphanList.length ? (' · 含 ' + orphanList.length + ' 门无排课残留') : ' · 编辑 / 改色 / 删课') + '</i></span>'
      + '<span class="sd-entry-cnt' + (orphanList.length ? ' is-warn' : '') + '">' + semCourses.length + '</span>'
      + '<span class="set-cat-go">›</span></button>');
    cmBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', cmBtn);
      openScheduleSub('courses', null);
    });
    entryList.appendChild(cmBtn);

    box.appendChild(entryList);
    return panel('学期与课程', box, 'schedule');
  }

  function panelScheduleDisplay() {
    var sem = AR.Store.currentSemester();
    if (!sem) { return null; }
    var box = el('<div></div>');
    var na = S.settings.nextAlert || (S.settings.nextAlert = {
      enabled: true, nearMin: 15, soonMin: 30, thickBorder: true,
      colors: { near: '#E5484D', soon: '#D9A22B', live: '#5B8DEF' }
    });
    box.appendChild(rowSwitch('周表页显示月视图', '打开后周表页顶部多一个「周视图 / 月视图」开关，可以按整月看课',
      !(S.settings.schedule && S.settings.schedule.weekMonthView === false), function (v) {
        S.settings.schedule.weekMonthView = v;
        AR.Store.save(true);
        AR.UI.renderWeek();
      }));

    box.appendChild(el('<div class="field-label" style="margin-top:14px">连堂课自动合并</div>'));
    box.appendChild(segmented([
      { label: '自动合并', value: 'auto' }, { label: '从不合并', value: 'never' }
    ], S.settings.schedule.autoMergeConsecutive || 'auto', function (v) {
      S.settings.schedule.autoMergeConsecutive = v; AR.Store.save(true);
      AR.Bridge.haptic('medium', $('settingsGrid'));
    }));

    if (AR.Palette) {
      var schemeNow = (S.settings.schedule && S.settings.schedule.colorScheme) || 'classic';
      box.appendChild(el('<div class="field-label" style="margin-top:14px">课程配色方案</div>'));
      box.appendChild(segmented(AR.Palette.schemeList().map(function (s) {
        return { label: s.name.replace('（默认）', ''), value: s.key };
      }), schemeNow, function (v) {
        S.settings.schedule.colorScheme = v;
        AR.Store.save(true);
        renderSettings();
      }));
      var desc = AR.Palette.schemes[schemeNow];
      box.appendChild(el('<p class="muted" style="margin:8px 0 0">' + esc(desc ? desc.desc : '') + '</p>'));
      var pv = el('<div class="scheme-preview"></div>');
      var demo = AR.Palette.schemes.tracks.map;
      var showList = desc && desc.map ? desc.map : demo;
      ['science', 'arts', 'general', 'pe', 'water'].forEach(function (tk) {
        var arr = showList[tk] || [];
        for (var i = 0; i < Math.min(arr.length, 2); i++) {
          pv.appendChild(el('<i style="background:' + arr[i] + '"></i>'));
        }
      });
      box.appendChild(pv);
      var applyRow = el('<div class="row gap" style="margin-top:10px"></div>');
      var applyBtn = el('<button class="btn primary" type="button">按这个方案重排全部课程颜色</button>');
      applyBtn.addEventListener('click', function () {
        var res = AR.Palette.applyScheme(schemeNow);
        AR.Bridge.haptic('medium', applyBtn);
        if (!res.ok) { AR.UI.toast(res.message || '应用失败'); return; }
        var parts = [];
        for (var tk in res.stats) {
          if (Object.prototype.hasOwnProperty.call(res.stats, tk)) {
            parts.push(AR.Palette.trackLabel(tk) + ' ' + res.stats[tk]);
          }
        }
        AR.UI.toast('已重排 ' + res.changed + ' 门课的颜色' + (parts.length ? '（' + parts.join(' · ') + '）' : ''));
        AR.UI.renderToday();
        AR.UI.renderWeek();
        renderSettings();
      });
      applyRow.appendChild(applyBtn);
      box.appendChild(applyRow);
      box.appendChild(el('<p class="muted" style="margin-top:8px">类型按课程名自动识别（数学/物理→理科，'
        + '文学/历史→文科，思政/通识→公共，体育→体育）；「水课」请在课程编辑器里手动指定。</p>'));
    }

    /* 「最近的课」按时间切状态色：阈值与颜色都能改 */
    box.appendChild(el('<div class="field-label" style="margin-top:16px">「最近的课」状态色</div>'));
    box.appendChild(rowSwitch('按离上课时间变色', '越接近上课，卡片边框越醒目；不满足条件时用课程原色',
      na.enabled !== false, function (v) {
        na.enabled = v; AR.Store.save(true);
        AR.UI.renderToday();
        renderSettings();
      }));
    if (na.enabled !== false) {
      box.appendChild(el('<div class="field-label" style="margin-top:10px">马上上课（分钟以内，红色档）</div>'));
      box.appendChild(slider('距上课', 1, 60, na.nearMin || 15, ' 分钟', function (v) {
        na.nearMin = Math.min(v, na.soonMin || 30); AR.Store.save(); AR.UI.renderToday();
      }));
      box.appendChild(el('<div class="field-label" style="margin-top:6px">即将上课（分钟以内，黄色档）</div>'));
      box.appendChild(slider('距上课', 2, 180, na.soonMin || 30, ' 分钟', function (v) {
        na.soonMin = Math.max(v, na.nearMin || 15); AR.Store.save(); AR.UI.renderToday();
      }));
      var colorRows = [
        { key: 'near', label: '马上上课（默认红）' },
        { key: 'soon', label: '即将上课（默认黄）' },
        { key: 'live', label: '正在上课（默认蓝）' }
      ];
      for (var cr = 0; cr < colorRows.length; cr++) {
        (function (row) {
          box.appendChild(el('<div class="field-label" style="margin-top:10px">' + row.label + '</div>'));
          var sw = el('<div class="swatches"></div>');
          for (var pi = 0; pi < U.PALETTE.length; pi++) {
            (function (p) {
              var isCur = (na.colors[row.key] === p.hex);
              var node = el('<button type="button" class="swatch' + (isCur ? ' active' : '')
                + '" title="' + esc(p.name) + '" aria-label="' + esc(row.label + '：' + p.name)
                + '" aria-pressed="' + (isCur ? 'true' : 'false') + '" style="background:' + p.hex + '"></button>');
              node.addEventListener('click', function () {
                na.colors[row.key] = p.hex;
                AR.Store.save(true);
                AR.Bridge.haptic('light', node);
                AR.UI.renderToday();
                renderSettings();
              });
              sw.appendChild(node);
            })(U.PALETTE[pi]);
          }
          box.appendChild(sw);
        })(colorRows[cr]);
      }
      box.appendChild(rowSwitch('状态色加粗边框', '红 / 黄 / 蓝三档把卡片边框加粗到 2px',
        na.thickBorder !== false, function (v) {
          na.thickBorder = v; AR.Store.save(true); AR.UI.renderToday(); renderSettings();
        }));
    }
    return panel('课表显示与配色', box, 'schedule-display');
  }

  function panelPeriods() {
    var sem = AR.Store.currentSemester();
    if (!sem) { return null; }
    var box = el('<div></div>');
    var periods = AR.Store.periodsOf(sem.id);
    var list = el('<div></div>');
    for (var i = 0; i < periods.length; i++) {
      (function (p) {
        var node = el('<div class="period-grid" style="margin-bottom:6px">'
          + '<div class="muted">第 ' + p.index + ' 节</div>'
          + '<input class="input input-sm" data-f="start" value="' + esc(p.start) + '">'
          + '<input class="input input-sm" data-f="end" value="' + esc(p.end) + '">'
          + '<button class="icon-btn" type="button" title="删除">✕</button></div>');
        var ins = node.querySelectorAll('input');
        for (var k = 0; k < ins.length; k++) {
          ins[k].addEventListener('change', function () {
            var stInp = node.querySelector('[data-f="start"]');
            var enInp = node.querySelector('[data-f="end"]');
            var stVal = String(stInp.value || '').trim();
            var enVal = String(enInp.value || '').trim();
            var stMin = parseStrictHHMM(stVal);
            var enMin = parseStrictHHMM(enVal);
            if (stMin < 0 || enMin < 0) {
              stInp.value = p.start || '';
              enInp.value = p.end || '';
              AR.UI.toast('节次时间格式需为 HH:MM（00:00–23:59）');
              return;
            }
            if (stMin >= enMin) {
              stInp.value = p.start || '';
              enInp.value = p.end || '';
              AR.UI.toast('结束时间必须晚于开始时间');
              return;
            }
            p.start = stVal;
            p.end = enVal;
            p.updatedAt = (AR.Store && AR.Store.stampAfter) ? AR.Store.stampAfter(p.updatedAt) : new Date().toISOString();
            AR.Store.save(true);
            syncRemindersSafe();
            AR.UI.renderToday();
            AR.UI.renderWeek();
            AR.Bridge.haptic('medium', node);
          });
        }
        node.querySelector('.icon-btn').addEventListener('click', function () {
          if (AR.Store.claimPeriodsFor) { AR.Store.claimPeriodsFor(sem.id); }
          var ownPeriods = S.periods.filter(function (x) {
            return x && x.semesterId === sem.id && !(AR.Store.isDeleted ? AR.Store.isDeleted(x) : x.deletedAt);
          });
          if (ownPeriods.length <= 1) { AR.UI.toast('至少保留一节作息'); return; }
          var semCourseMap = {};
          var allCs = S.courses || [];
          for (var ci = 0; ci < allCs.length; ci++) {
            if (allCs[ci] && !allCs[ci].deletedAt && allCs[ci].semesterId === sem.id) {
              semCourseMap[allCs[ci].id] = true;
            }
          }
          var refCount = 0;
          var allBs = S.blocks || [];
          for (var bi = 0; bi < allBs.length; bi++) {
            var bk = allBs[bi];
            if (!bk || bk.deletedAt || !semCourseMap[bk.courseId]) { continue; }
            var bPs = Number(bk.periodStart) || 0;
            var bPe = Number(bk.periodEnd) || bPs;
            if (p.index >= bPs && p.index <= bPe) { refCount++; }
          }
          var allOvs = S.overrides || [];
          for (var oi = 0; oi < allOvs.length; oi++) {
            var ov = allOvs[oi];
            if (!ov || ov.deletedAt || (ov.courseId && !semCourseMap[ov.courseId])) { continue; }
            var oPs = Number(ov.newPeriodStart) || 0;
            var oPe = Number(ov.newPeriodEnd) || oPs;
            if (oPs && p.index >= oPs && p.index <= oPe) { refCount++; }
          }
          var doDeletePeriod = function () {
            if (AR.History && AR.History.recordCheckpoint) {
              AR.History.recordCheckpoint('删除第 ' + p.index + ' 节作息前备份');
            }
            if (AR.Store.softDelete) {
              AR.Store.softDelete('periods', p);
            } else {
              var nowDelIso = new Date().toISOString();
              p.deletedAt = nowDelIso;
              p.updatedAt = nowDelIso;
            }
            AR.Store.save(true);
            syncRemindersSafe();
            renderSettings();
            AR.UI.renderToday();
            AR.UI.renderWeek();
            AR.Bridge.haptic('warn', node);
          };
          if (refCount > 0 && AR.UI.confirmDanger) {
            AR.UI.confirmDanger({
              title: '删除第 ' + p.index + ' 节作息？',
              text: '当前有 ' + refCount + ' 条排课或调课记录引用第 ' + p.index + ' 节。删除后这些课可能无法准确计算上下课时间（删除前会自动留本地快照）。',
              okLabel: '确认删除',
              onOk: doDeletePeriod
            });
            return;
          }
          doDeletePeriod();
        });
        list.appendChild(node);
      })(periods[i]);
    }
    box.appendChild(list);
    var addBtn = el('<button class="btn" type="button">＋ 增加一节</button>');
    addBtn.addEventListener('click', function () {
      if (AR.Store.claimPeriodsFor) { AR.Store.claimPeriodsFor(sem.id); }
      var curPs = AR.Store.periodsOf(sem.id);
      var maxIdx = 0, lastPeriod = null;
      for (var i = 0; i < curPs.length; i++) {
        if (curPs[i].index >= maxIdx) { maxIdx = curPs[i].index; lastPeriod = curPs[i]; }
      }
      var nextStart = '08:00', nextEnd = '08:45';
      if (lastPeriod) {
        var lastEndMin = parseStrictHHMM(lastPeriod.end);
        if (lastEndMin >= 0) {
          var sMin = Math.min(23 * 60 + 58, lastEndMin + 10);
          var eMin = Math.min(23 * 60 + 59, sMin + 45);
          if (eMin <= sMin) { sMin = Math.max(0, 23 * 60 + 14); eMin = 23 * 60 + 59; }
          nextStart = fmtHHMM(sMin);
          nextEnd = fmtHHMM(eMin);
        }
      }
      S.periods.push({
        id: U.uid(), semesterId: sem.id, index: maxIdx + 1, label: '第' + (maxIdx + 1) + '节',
        start: nextStart, end: nextEnd, updatedAt: new Date().toISOString()
      });
      AR.Store.save(true);
      syncRemindersSafe();
      renderSettings();
      AR.UI.renderToday();
      AR.UI.renderWeek();
      AR.Bridge.haptic('medium', addBtn);
    });
    box.appendChild(el('<div style="margin-top:10px"></div>')).appendChild(addBtn);
    return panel('节次作息', box, 'periods');
  }

  /** 课程管理：新建 / 编辑课程元数据（颜色、教师、分类、备注） */
  function openCourseManageModal(courseOrNull, semId) {
    var isEdit = !!(courseOrNull && courseOrNull.id);
    var c = courseOrNull || {};
    var pickedColor = c.colorKey || U.PALETTE[0].key;
    var teacherNames = '';
    if (isEdit && Array.isArray(c.teacherIds) && c.teacherIds.length && AR.Store.teacherById) {
      teacherNames = c.teacherIds.map(function (tid) {
        var tr = AR.Store.teacherById(tid);
        return tr ? tr.name : '';
      }).filter(Boolean).join('、');
    }
    var trackVal = c.track || '';
    var trackList = [
      { v: '', t: '自动识别' },
      { v: 'science', t: '理科' },
      { v: 'arts', t: '文科' },
      { v: 'general', t: '公共 / 通识' },
      { v: 'pe', t: '体育' },
      { v: 'water', t: '水课' }
    ];
    var trackHtml = '';
    for (var ti = 0; ti < trackList.length; ti++) {
      trackHtml += '<button type="button" class="chip-btn' + (trackVal === trackList[ti].v ? ' active' : '')
        + '" data-cm-track="' + esc(trackList[ti].v) + '">' + esc(trackList[ti].t) + '</button>';
    }

    var body = el('<div class="lt-edit">'
      + '<div class="field"><label class="field-label">课程名称</label>'
      + '<input class="input" id="cmName" maxlength="40" placeholder="例如 高等数学 / 信号与系统" value="' + esc(c.name || '') + '"></div>'
      + '<div class="field"><label class="field-label">任课教师（可空）</label>'
      + '<input class="input" id="cmTeacher" maxlength="40" placeholder="多位教师可用、分隔或留空" value="' + esc(teacherNames) + '"></div>'
      + '<div class="field"><label class="field-label">课程颜色</label>'
      + '<div class="swatches" id="cmColors"></div>'
      + '<button class="btn color-open" type="button" id="cmColorWheel" style="margin-top:10px">'
      + '<span class="co-dot" id="cmColorDot"></span>打开色盘</button></div>'
      + '<div class="field"><label class="field-label">课程分类</label>'
      + '<div class="row gap wrap" id="cmTracks">' + trackHtml + '</div></div>'
      + '<div class="field"><label class="field-label">本课备注（可空）</label>'
      + '<textarea class="input" id="cmNote" rows="2" placeholder="每次上课共用备注">' + esc(c.note || '') + '</textarea></div>'
      + '</div>');

    var cb = body.querySelector('#cmColors');
    var cmCustom = el('<button type="button" class="swatch custom" title="自定义">＋</button>');
    function curHex() { return U.colorHex ? U.colorHex(pickedColor) : '#5B8DEF'; }
    function syncCmColors() {
      var curH = String(curHex() || '').toLowerCase();
      var all = cb.querySelectorAll('.swatch');
      var matched = false;
      for (var i = 0; i < all.length; i++) {
        if (all[i] === cmCustom) { continue; }
        var k = all[i].getAttribute('data-ck');
        var hx = String(all[i].getAttribute('data-hex') || '').toLowerCase();
        var hit = (pickedColor === k) || (curH && hx === curH && String(pickedColor).charAt(0) === '#');
        all[i].classList.toggle('active', hit);
        if (hit) { matched = true; }
      }
      var isHex = /^#[0-9a-fA-F]{6}$/.test(String(pickedColor));
      var showCustom = isHex && !matched;
      cmCustom.classList.toggle('active', showCustom);
      cmCustom.style.background = showCustom ? pickedColor : '';
      cmCustom.textContent = showCustom ? '' : '＋';
      var dot = body.querySelector('#cmColorDot');
      if (dot) { dot.style.background = curHex(); }
    }
    for (var pi = 0; pi < U.PALETTE.length; pi++) {
      (function (p) {
        var sw = el('<button type="button" class="swatch" data-ck="' + p.key + '" data-hex="' + p.hex + '"'
          + ' title="' + esc(p.name) + '" style="background:' + p.hex + '"></button>');
        sw.addEventListener('click', function () {
          pickedColor = p.key;
          syncCmColors();
          AR.Bridge.haptic('light', sw);
        });
        cb.appendChild(sw);
      })(U.PALETTE[pi]);
    }
    function openWheel() {
      if (!AR.UI.openColorPicker) { return; }
      AR.UI.openColorPicker(curHex(), function (hex) {
        pickedColor = hex;
        syncCmColors();
      });
    }
    cmCustom.addEventListener('click', openWheel);
    cb.appendChild(cmCustom);
    body.querySelector('#cmColorWheel').addEventListener('click', openWheel);
    syncCmColors();

    var trBtns = body.querySelectorAll('[data-cm-track]');
    for (var tb = 0; tb < trBtns.length; tb++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          trackVal = btn.getAttribute('data-cm-track') || '';
          for (var j = 0; j < trBtns.length; j++) {
            trBtns[j].classList.toggle('active', trBtns[j] === btn);
          }
          AR.Bridge.haptic('light', btn);
        });
      })(trBtns[tb]);
    }

    AR.UI.openModal({
      title: isEdit ? '编辑课程' : '新建课程',
      sub: isEdit ? (c.name || '') : '创建后可在周表空格快速排课时复用',
      body: body,
      actions: [
        { label: '取消', onClick: function (close) { close(); } },
        {
          label: '保存', kind: 'primary',
          onClick: function (close) {
            var nm = (body.querySelector('#cmName').value || '').trim();
            if (!nm) { AR.UI.toast('请填写课程名称'); return; }
            var tr = (body.querySelector('#cmTeacher').value || '').trim();
            var nt = (body.querySelector('#cmNote').value || '').trim();
            if (isEdit && AR.CourseEdit && AR.CourseEdit.editCourse) {
              var er = AR.CourseEdit.editCourse(c.id, {
                name: nm,
                colorKey: pickedColor,
                track: trackVal,
                note: nt,
                teacherNames: AR.Store.splitTeacherNames ? AR.Store.splitTeacherNames(tr) : (tr ? [tr] : [])
              });
              if (!er || !er.ok) { AR.UI.toast((er && er.message) || '保存失败'); return; }
              AR.Bridge.haptic('medium', body);
              close();
              refreshAll();
              renderSettings();
              AR.UI.toast(er.merged ? ('已合并到：' + nm) : ('已保存：' + nm));
              return;
            }
            if (AR.Store.upsertCourseMeta) {
              AR.Store.upsertCourseMeta({
                id: null,
                semesterId: semId,
                name: nm,
                teacher: tr,
                colorKey: pickedColor,
                track: trackVal,
                note: nt
              });
            }
            AR.Bridge.haptic('medium', body);
            close();
            refreshAll();
            renderSettings();
            AR.UI.toast('已新建课程：' + nm);
          }
        }
      ]
    });
  }

  /** 课程管理（设置 → 课程与课表 / 学期管理 → 课程管理独立二级页） */
  function panelCourseManager(targetSemId) {
    var box = el('<div></div>');
    var curSemNow = AR.Store.currentSemester ? AR.Store.currentSemester() : null;
    var sem = (targetSemId && AR.Store.semesterById) ? AR.Store.semesterById(targetSemId) : curSemNow;
    if (!sem) {
      box.appendChild(el('<p class="muted">还没有当前学期，导入课表或新建学期后再管理课程。</p>'));
      return panel('课程管理', box, 'course-mgr');
    }
    var isCurTargetSem = !!(curSemNow && curSemNow.id === sem.id);
    var allCourses = (AR.Store.courseList ? AR.Store.courseList() : []).filter(function (c) {
      return c.semesterId === sem.id || (isCurTargetSem && !c.semesterId);
    });
    var orphans = AR.Store.orphanCourses ? AR.Store.orphanCourses(sem.id) : [];

    /* 精简统计行（去掉大段说明） */
    var totalBlocks = 0;
    var totalAdjs = 0;
    var courseMetaList = [];
    var allBlocks = (AR.Store.liveOnly && S.blocks) ? AR.Store.liveOnly(S.blocks) : ((S.blocks || []).filter(function (b) { return b && !b.deletedAt; }));
    var blockMap = {};
    for (var bi = 0; bi < allBlocks.length; bi++) {
      var bk = allBlocks[bi];
      if (!bk || !bk.courseId) { continue; }
      if (!blockMap[bk.courseId]) { blockMap[bk.courseId] = []; }
      blockMap[bk.courseId].push(bk);
    }
    for (var ci = 0; ci < allCourses.length; ci++) {
      var cc = allCourses[ci];
      var cBlocks = (blockMap[cc.id] || []).slice().sort(function (a, b) {
        if ((a.weekday || 0) !== (b.weekday || 0)) { return (a.weekday || 0) - (b.weekday || 0); }
        return (a.periodStart || 0) - (b.periodStart || 0);
      });
      var cAdjs = (AR.CourseEdit && AR.CourseEdit.listCourseAdjustments)
        ? AR.CourseEdit.listCourseAdjustments(cc.id) : [];
      var tTextPre = '';
      if (Array.isArray(cc.teacherIds) && cc.teacherIds.length && AR.Store.teacherById) {
        tTextPre = cc.teacherIds.map(function (tid) {
          var tr = AR.Store.teacherById(tid);
          return tr ? tr.name : '';
        }).filter(Boolean).join('、');
      }
      var statsPre = AR.Store.courseSlotStats ? AR.Store.courseSlotStats(cc.id) : { blocks: cBlocks.length, overrides: cAdjs.length, adds: 0, total: cBlocks.length };
      totalBlocks += cBlocks.length;
      totalAdjs += cAdjs.length;
      courseMetaList.push({ course: cc, blocks: cBlocks, adjs: cAdjs, tText: tTextPre, stats: statsPre });
    }

    var sumText = '共 ' + allCourses.length + ' 门课 · ' + totalBlocks + ' 个每周时段'
      + (totalAdjs ? (' · ' + totalAdjs + ' 条调停补课') : '');
    box.appendChild(el('<div class="cm-mgr-summary">' + esc(sumText) + '</div>'));

    var bar = el('<div class="row gap wrap" style="margin-top:8px">'
      + '<button class="btn primary" type="button" id="cmAddCourse">＋ 新建课程</button>'
      + (orphans.length ? ('<button class="btn danger" type="button" id="cmPurgeOrphans">清理 ' + orphans.length + ' 门空课程</button>') : '')
      + '</div>');
    box.appendChild(bar);
    bar.querySelector('#cmAddCourse').addEventListener('click', function () {
      AR.Bridge.haptic('light', bar);
      openCourseManageModal(null, sem.id);
    });
    var purgeBtn = bar.querySelector('#cmPurgeOrphans');
    if (purgeBtn) {
      purgeBtn.addEventListener('click', function () {
        AR.UI.confirmDanger({
          title: '清理 ' + orphans.length + ' 门无排课空课程？',
          text: '这些课程在课表中已经没有任何上课时段（共 0 节）。清理后会移入回收站，添加作业时也不会再显示它们。',
          okLabel: '移入回收站',
          onOk: function () {
            if (AR.History && AR.History.recordCheckpoint) {
              AR.History.recordCheckpoint('清理空课程前备份');
            }
            var cnt = AR.Store.purgeOrphanCourses ? AR.Store.purgeOrphanCourses(sem.id) : 0;
            AR.Bridge.haptic('warn', purgeBtn);
            refreshAll();
            renderSettings();
            AR.UI.toast(cnt ? ('已清理 ' + cnt + ' 门空课程') : '没有可清理的空课程');
          }
        });
      });
    }

    if (allCourses.length > 5) {
      var srWrap = el('<div style="margin-top:10px"><input class="input" id="cmFilterInp" placeholder="筛选课程名称或教师…" value="' + esc(courseMgrSearch) + '"></div>');
      box.appendChild(srWrap);
    }

    var listHost = el('<div class="cm-mgr-list" style="margin-top:10px"></div>');
    box.appendChild(listHost);

    function formatSlotText(b) {
      var parts = [];
      var wdName = (U.WEEKDAY_NAMES && U.WEEKDAY_NAMES[b.weekday]) ? U.WEEKDAY_NAMES[b.weekday] : ('周' + (b.weekday || ''));
      var pStart = b.periodStart || 1;
      var pEnd = b.periodEnd || pStart;
      parts.push(wdName + ' 第' + pStart + (pEnd !== pStart ? ('-' + pEnd) : '') + '节');
      if (Array.isArray(b.locationIds) && b.locationIds.length && AR.Store.locationById) {
        var locs = b.locationIds.map(function (lid) {
          var lObj = AR.Store.locationById(lid);
          return lObj ? (lObj.raw || lObj.name || '') : '';
        }).filter(Boolean).join(' / ');
        if (locs) { parts.push(locs); }
      }
      var wkLbl = '';
      if (AR.Schedule && AR.Schedule.weeksLabel) {
        try { wkLbl = AR.Schedule.weeksLabel(b, sem); } catch (eWk) { wkLbl = ''; }
      }
      if (!wkLbl && Array.isArray(b.weeks) && b.weeks.length) {
        wkLbl = b.weeks[0] + (b.weeks.length > 1 ? ('-' + b.weeks[b.weeks.length - 1]) : '') + '周';
      }
      if (wkLbl) { parts.push(wkLbl); }
      return parts.join(' · ');
    }

    function formatAdjDate(dateKeyStr) {
      var s = String(dateKeyStr || '');
      if (!s) { return ''; }
      var dt = (U.parseDateKey) ? U.parseDateKey(s) : null;
      if (dt && U.WEEKDAY_NAMES) {
        var wd = dt.getDay() === 0 ? 7 : dt.getDay();
        return s + '（' + U.WEEKDAY_NAMES[wd] + '）';
      }
      return s;
    }

    function paintCourseList() {
      listHost.innerHTML = '';
      var q = String(courseMgrSearch || '').trim().toLowerCase();
      var shown = 0;
      for (var i = 0; i < courseMetaList.length; i++) {
        (function (meta) {
          var c = meta.course;
          var cBlocks = meta.blocks;
          var adjs = meta.adjs;
          var tText = meta.tText || '';
          if (q && (String(c.name || '') + ' ' + tText).toLowerCase().indexOf(q) < 0) { return; }
          shown++;
          var stats = meta.stats;
          var colHex = U.colorHex ? U.colorHex(c.colorKey) : '#5B8DEF';
          var trLabel = c.track && AR.Palette ? AR.Palette.trackLabel(c.track) : '';
          var metaParts = [];
          if (tText) { metaParts.push(tText); }
          if (trLabel) { metaParts.push(trLabel); }

          var card = el('<div class="cm-course-card"></div>');
          var head = el('<div class="cm-course-head">'
            + '<span class="cf-dot" style="background:' + esc(colHex) + ';width:11px;height:11px;flex:0 0 auto"></span>'
            + '<span class="cm-course-title">' + esc(c.name || '未命名课程')
            + (stats.total === 0 ? ' <span class="cm-orphan-badge">无排课</span>' : '')
            + '</span>'
            + '<div class="row gap" style="flex:0 0 auto">'
            + '<button class="chip-btn" type="button" data-cm-edit="1">编辑</button>'
            + '<button class="chip-btn cm-type-act cm-type-del" type="button" data-cm-del="1" title="删除整门课" aria-label="删除整门课">'
            + '<svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>'
            + '</button></div></div>');
          head.querySelector('[data-cm-edit]').addEventListener('click', function () {
            AR.Bridge.haptic('light', head);
            openCourseManageModal(c, sem.id);
          });
          head.querySelector('[data-cm-del]').addEventListener('click', function () {
            AR.UI.deleteCourse(c.id, {
              onDone: function () { renderSettings(); }
            });
          });
          card.appendChild(head);

          if (metaParts.length) {
            card.appendChild(el('<div class="cm-course-meta">' + esc(metaParts.join(' · ')) + '</div>'));
          }

          /* 固定排课时段直接展示 */
          if (cBlocks.length) {
            var slotList = el('<div class="cm-slot-list"></div>');
            for (var si = 0; si < cBlocks.length; si++) {
              slotList.appendChild(el('<div class="cm-slot-item">' + esc(formatSlotText(cBlocks[si])) + '</div>'));
            }
            card.appendChild(slotList);
          } else if (stats.adds > 0) {
            card.appendChild(el('<div class="cm-slot-list"><div class="cm-slot-item is-muted">仅单次排课（' + stats.adds + ' 节）</div></div>'));
          }

          /* 真调停补课默认折叠（统一 .tk-exp-btn + wrapAccordion / animateAccordion） */
          if (adjs.length) {
            var adjOpen = !!courseMgrAdjOpen[c.id];
            var adjWrap = el('<div class="cm-adj-wrap"></div>');
            var adjToggle = el('<button class="tk-exp-btn' + (adjOpen ? ' open' : '') + '" type="button" data-cm-adj-toggle="1">'
              + '<em>调停补课 · ' + adjs.length + ' 条</em><i>›</i></button>');
            var adjInner = el('<div class="cm-adj-cards"></div>');
            for (var ai = 0; ai < adjs.length; ai++) {
              (function (adj) {
                var kindCls = adj.kind ? ('is-' + adj.kind) : 'is-modify';
                var adjCard = el('<div class="cm-adj-card ' + kindCls + '">'
                  + '<div class="cm-adj-top">'
                  + '<span class="cm-adj-badge ' + kindCls + '">' + esc(adj.badge || '调课') + '</span>'
                  + '<span class="cm-adj-date">' + esc(formatAdjDate(adj.date)) + '</span>'
                  + '<div class="row gap" style="flex:0 0 auto;margin-left:auto">'
                  + (!adj.isCancel ? '<button class="chip-btn" type="button" data-adj-edit="1">编辑</button>' : '')
                  + '<button class="chip-btn" type="button" data-adj-revert="1">' + (adj.isCancel ? '恢复上课' : '恢复') + '</button>'
                  + '</div></div>'
                  + '<div class="cm-adj-desc">' + esc(adj.summary || '单次调整') + '</div>'
                  + '</div>');
                var eBtn = adjCard.querySelector('[data-adj-edit]');
                if (eBtn) {
                  eBtn.addEventListener('click', function () {
                    var dt = U.parseDateKey(adj.date);
                    if (!dt || !AR.Schedule || !AR.Schedule.dayItems) { AR.UI.toast('无法定位该日期'); return; }
                    var list = AR.Schedule.dayItems(dt, sem);
                    var hit = null;
                    for (var li = 0; li < list.length; li++) {
                      if (list[li].override && list[li].override.id === adj.id) { hit = list[li]; break; }
                    }
                    if (hit && AR.UI.openBlockEditor) { AR.UI.openBlockEditor(hit); }
                    else { AR.UI.toast('当天未找到对应课次'); }
                  });
                }
                adjCard.querySelector('[data-adj-revert]').addEventListener('click', function () {
                  if (adj.isCancel) {
                    AR.CourseEdit.restoreCanceledSession(adj.id);
                    AR.UI.toast('已恢复 ' + (adj.date || '') + ' 上课');
                  } else {
                    AR.CourseEdit.revertAdjustment(adj.id);
                    AR.UI.toast('已恢复默认排课');
                  }
                  AR.Bridge.haptic('medium', adjCard);
                  refreshAll();
                  renderSettings();
                });
                adjInner.appendChild(adjCard);
              })(adjs[ai]);
            }
            var adjAcc = (AR.UI && AR.UI.wrapAccordion) ? AR.UI.wrapAccordion(adjInner, adjOpen) : adjInner;
            if (!AR.UI || !AR.UI.wrapAccordion) { adjInner.hidden = !adjOpen; }
            adjToggle.addEventListener('click', function () {
              var next = !courseMgrAdjOpen[c.id];
              courseMgrAdjOpen[c.id] = next;
              adjToggle.classList.toggle('open', next);
              AR.Bridge.haptic('light', adjToggle);
              if (AR.UI && AR.UI.animateAccordion && adjAcc !== adjInner) {
                AR.UI.animateAccordion(adjAcc, next, { reveal: true });
              } else {
                adjInner.hidden = !next;
              }
            });
            adjWrap.appendChild(adjToggle);
            adjWrap.appendChild(adjAcc);
            card.appendChild(adjWrap);
          }

          listHost.appendChild(card);
        })(courseMetaList[i]);
      }
      if (!shown) {
        listHost.appendChild(el('<p class="muted">' + (q ? '没有匹配的课程。' : '当前学期还没有课程。') + '</p>'));
      }
    }
    paintCourseList();
    var filterInp = box.querySelector('#cmFilterInp');
    if (filterInp) {
      filterInp.addEventListener('input', function () {
        courseMgrSearch = filterInp.value || '';
        paintCourseList();
      });
    }

    return panel('课程管理', box, 'course-mgr');
  }

  /**
   * 作业与日程：统一管理作业识别与日程类型。
   */
  function panelWork() {
    var box = el('<div></div>');
    box.appendChild(el('<p class="muted" style="margin:6px 0 0">'
      + '作业从「本次备注」里自动识别；长期任务、日程类型也在这里管。</p>'));
    /* ── 作业功能（v0.3.4）────────────────────────────────────
       识别方式两档：一行算一条（所见即所得）/ 智能识别（只收列表符号或关键词行）。 */
    box.appendChild(el('<h3 class="set-sub">作业</h3>'));
    var hw = (S.settings.schedule.homework = S.settings.schedule.homework || { on: true, mode: 'line' });
    box.appendChild(rowSwitch('作业功能',
      '把「本次备注」里的每一行识别成作业，显示在今日日程底部与最近的课卡片里',
      hw.on !== false, function (v) {
        hw.on = v;
        AR.Store.save(true);
        AR.Bridge.haptic('light', $('settingsGrid'));
        refreshContentViews();
      }));
    var modeSeg = el('<div class="segmented" id="hwMode" style="margin-top:6px"></div>');
    var modes = [
      { k: 'line', t: '一行算一条' },
      { k: 'smart', t: '智能识别' }
    ];
    for (var hm = 0; hm < modes.length; hm++) {
      (function (mo) {
        var b = el('<button class="seg' + ((hw.mode === 'smart' ? 'smart' : 'line') === mo.k ? ' active' : '')
          + '" type="button" data-hw="' + mo.k + '">' + mo.t + '</button>');
        b.addEventListener('click', function () {
          hw.mode = mo.k;
          AR.Store.save(true);
          AR.Bridge.haptic('light', b);
          var segs = modeSeg.querySelectorAll('.seg');
          for (var si = 0; si < segs.length; si++) {
            segs[si].classList.toggle('active', segs[si] === b);
          }
          if (AR.UI.syncSegPill) { AR.UI.syncSegPill(modeSeg, true); }
          refreshContentViews();
          AR.UI.toast(mo.k === 'smart' ? '作业识别：只收列表符号 / 关键词行' : '作业识别：一行算一条');
        });
        modeSeg.appendChild(b);
      })(modes[hm]);
    }
    box.appendChild(modeSeg);
    box.appendChild(el('<p class="muted" style="margin:6px 0 0">'
      + '「一行算一条」= 备注里每个非空行都是一条作业；'
      + '「智能识别」= 只收「- 、1. 、[ ] 、①」这类列表行，或含"作业 / 练习 / 报告 / 复习 / 提交"等关键词的行。</p>'));
    box.appendChild(rowSwitch('作业按课程分组',
      '今日页的未完成作业按课程归类，每组显示课程色点和条数；关掉就是一条条平铺',
      hw.groupByCourse !== false, function (v) {
        hw.groupByCourse = v;
        AR.Store.save(true);
        AR.Bridge.haptic('light', $('settingsGrid'));
        if (AR.UI.refreshHomeworkPanels) { AR.UI.refreshHomeworkPanels(); }
      }));
    /**
     * 作业默认截止日（v0.5.2）：从「本次备注」识别出来的新作业，
     * 自动写「这门课的下一次上课日 - N 天」。N = -1 表示不自动设。
     */
    box.appendChild(el('<h3 class="set-sub" style="margin-top:12px">默认截止日</h3>'));
    var dueSeg = el('<div class="segmented" id="hwDueLead" style="margin-top:2px"></div>');
    var dueOpts = [
      { v: -1, t: '不自动' },
      { v: 0, t: '上课当天' },
      { v: 1, t: '前一天' },
      { v: 2, t: '前两天' }
    ];
    if (hw.dueLeadDays == null) { hw.dueLeadDays = 1; }
    for (var dl = 0; dl < dueOpts.length; dl++) {
      (function (o) {
        var b = el('<button class="seg' + (Number(hw.dueLeadDays) === o.v ? ' active' : '') + '" type="button" data-du="' + o.v + '">' + o.t + '</button>');
        b.addEventListener('click', function () {
          hw.dueLeadDays = o.v;
          AR.Store.save(true);
          AR.Bridge.haptic('light', b);
          var segs = dueSeg.querySelectorAll('.seg');
          for (var si = 0; si < segs.length; si++) {
            segs[si].classList.toggle('active', segs[si] === b);
          }
          if (AR.UI.syncSegPill) { AR.UI.syncSegPill(dueSeg, true); }
          AR.UI.toast(o.v < 0 ? '不再自动填截止日' : ('新作业截止日 = 下次上课日 - ' + o.v + ' 天'));
        });
        dueSeg.appendChild(b);
      })(dueOpts[dl]);
    }
    box.appendChild(dueSeg);
    box.appendChild(el('<p class="muted" style="margin:6px 0 0">'
      + '只作用于从「本次备注」识别出来的新作业：按这门课的下一次上课日往前推（周次 / 调课都会算进去）；'
      + '算不出来就留空。手动添加的作业仍由你自己填，长按任意一条也能随时改。</p>'));

    // 作业概况 + 作业记录（跟着作业走）
    (function () {
      var all = AR.Store.taskList ? AR.Store.taskList() : (AR.Store.get().tasks || []);
      var weekAgo = U.dateKey(U.addDays(new Date(), -6));
      var openN = 0, doneN = 0, doneWeek = 0;
      for (var i = 0; i < all.length; i++) {
        if (!all[i].done) { openN++; continue; }
        doneN++;
        var d = AR.Store.taskDoneDay ? AR.Store.taskDoneDay(all[i]) : '';
        if (d && d >= weekAgo) { doneWeek++; }
      }
      var rate = all.length ? Math.round(doneN / all.length * 100) : 0;
      box.appendChild(el('<div class="hw-overview">'
        + '<div class="hwo-stats">'
        + '<div class="hwo-item"><b>' + openN + '</b><span>未完成</span></div>'
        + '<div class="hwo-item"><b>' + doneN + '</b><span>已完成</span></div>'
        + '<div class="hwo-item"><b>' + rate + '%</b><span>完成率</span></div>'
        + '</div>'
        + '<div class="hwo-bar"><i style="width:' + rate + '%"></i></div>'
        + '<div class="hwo-foot">本周完成 ' + doneWeek + ' 条 · 共 ' + all.length + ' 条</div></div>'));
    })();
    var logBtn = el('<button class="btn" type="button" style="margin-top:10px">作业统计…</button>');
          /* 长按 520ms 直接看年度/月度报告 */
     logBtn.addEventListener('pointerdown', function () {
       if (logBtn.__yrTimer) { clearTimeout(logBtn.__yrTimer); }
       logBtn.__yrTimer = setTimeout(function () {
         logBtn.__yrTimer = null; logBtn.__yrHold = true;
         try { AR.Bridge.haptic('medium', logBtn); } catch (e) { }
         if (AR.UI.openYearReport) { AR.UI.openYearReport('hw'); }
       }, 520);
     });
     ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (evt) {
       logBtn.addEventListener(evt, function () {
         if (logBtn.__yrTimer) { clearTimeout(logBtn.__yrTimer); logBtn.__yrTimer = null; }
       });
     });
    logBtn.addEventListener('click', function () {
       if (logBtn.__yrHold) { logBtn.__yrHold = false; return; }
      AR.Bridge.haptic('light', logBtn);
      if (AR.UI.openHomeworkStats) { AR.UI.openHomeworkStats('overview'); }
    });
    box.appendChild(logBtn);

    /**
     * v0.4.1b：刷新作业（重建条目）。
     * 按当前识别规则重扫所有「本次备注」——把漏掉的条目补回来；
     * 已经存在的条目按 (课, 日期, 文字) 复用，划掉的状态不会重置。
     */
    var rebBtn = el('<button class="btn" type="button" style="margin-top:8px">刷新作业</button>');
    rebBtn.addEventListener('click', function () {
      AR.Bridge.haptic('medium', rebBtn);
      var r = AR.Store.rebuildTasks ? AR.Store.rebuildTasks() : { scanned: 0, created: 0, total: 0 };
      refreshAll();
      AR.UI.toast('已按现有备注刷新：扫描 ' + r.scanned + ' 条备注、补上 ' + r.created + ' 条作业');
    });
    box.appendChild(rebBtn);
    box.appendChild(el('<p class="muted" style="margin:6px 0 0">'
      + '把「本次备注」里识别过的作业按当前规则重扫一遍：漏掉的会补上，已经划掉的不会被重置。</p>'));

    /* ── 日程类型（v0.4.0）：考试 / 讲座 / 活动 / 其他 + 自建类型 ── */
    var tList = AR.Store.typeList ? AR.Store.typeList() : [];
    box.appendChild(el('<h3 class="set-sub">日程类型</h3>'));
    var tags = el('<div class="row gap" style="flex-wrap:wrap"></div>');
    for (var ti = 0; ti < tList.length; ti++) {
      tags.appendChild(el('<span class="cm-tag" style="background:' + esc(tList[ti].hex) + '">'
        + esc(tList[ti].label) + '</span>'));
    }
    box.appendChild(tags);
    box.appendChild(el('<p class="muted" style="margin:6px 0 0">'
      + '日程上的类型由你说了算：在添加日程时「＋ 新类型」就能加「社团 / DDL / 面试」这种；'
      + '筛选条会按你用到的类型自动出现。</p>'));
    var typeBtn = el('<button class="btn" type="button" style="margin-top:10px">管理类型…</button>');
    typeBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', typeBtn);
      if (AR.UI.openTypeManage) { AR.UI.openTypeManage(); }
    });
    box.appendChild(typeBtn);
    /* ── 待办速记是否进今日日程（默认关，不动现有用户的今日页）── */
    box.appendChild(el('<h3 class="set-sub">待办速记</h3>'));
    var qt = (S.settings.schedule.quickTodo = S.settings.schedule.quickTodo || { inToday: false });
    box.appendChild(rowSwitch('在今日日程显示待办速记',
      '打开后「今日日程」底部会多一张速记卡，随手记的事不用切到「我的」',
      qt.inToday === true, function (v) {
        qt.inToday = v;
        AR.Store.save(true);
        AR.Bridge.haptic('light', $('settingsGrid'));
        refreshAll();
        AR.UI.toast(v ? '速记会显示在今日日程' : '今日日程不再显示速记');
      }));

    return panel('作业与日程', box, 'work');
  }

  var DEFAULT_MINE_MODULES = ['focus', 'tasks', 'homework', 'weekgrid'];
  var openMineKey = null;

  function mineCanAnimate() {
    if (AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion()) { return false; }
    var lvl = (AR.Motion && AR.Motion.perfLevel) ? AR.Motion.perfLevel() : 'full';
    return lvl !== 'min';
  }

  function mineFlipSwap(listEl, draggedEl, moveFn) {
    if (!mineCanAnimate()) { moveFn(); return; }
    var items = listEl.querySelectorAll('.mine-item[data-mod]');
    var first = {};
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it === draggedEl) { continue; }
      first[it.getAttribute('data-mod')] = it.getBoundingClientRect().top;
    }
    moveFn();
    var after = listEl.querySelectorAll('.mine-item[data-mod]');
    var toPlay = [];
    for (var j = 0; j < after.length; j++) {
      var el2 = after[j];
      if (el2 === draggedEl) { continue; }
      var key = el2.getAttribute('data-mod');
      if (first[key] == null) { continue; }
      var dy = first[key] - el2.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5) { continue; }
      el2.style.transition = 'none';
      el2.style.transform = 'translate3d(0,' + dy + 'px,0)';
      toPlay.push(el2);
    }
    if (!toPlay.length) { return; }
    void listEl.offsetHeight;
    for (var k = 0; k < toPlay.length; k++) {
      toPlay[k].style.transition = 'transform 220ms cubic-bezier(.32,.72,0,1)';
      toPlay[k].style.transform = 'translate3d(0,0,0)';
    }
    setTimeout(function () {
      for (var c = 0; c < toPlay.length; c++) {
        toPlay[c].style.transition = '';
        toPlay[c].style.transform = '';
      }
    }, 240);
  }

  function mineMakeCheck(label, checked, onChange) {
    var lab = el('<label class="mine-chk"><input type="checkbox"' + (checked ? ' checked' : '') + '><span>' + esc(label) + '</span></label>');
    var inp = lab.querySelector('input');
    inp.addEventListener('change', function () {
      AR.Bridge.haptic('light', lab);
      onChange(inp.checked);
    });
    return lab;
  }

  function mineMakeSeg(label, opts, current, onPick) {
    var wrap = el('<div class="mine-field"><div class="field-label">' + esc(label) + '</div></div>');
    var seg = segmented(opts, current, function (v) { onPick(v); });
    wrap.appendChild(seg);
    return wrap;
  }

  function mineMakeLink(label, onClick) {
    var b = el('<button class="chip-btn mine-jump" type="button">' + esc(label) + ' ›</button>');
    b.addEventListener('click', function () {
      AR.Bridge.haptic('light', b);
      onClick();
    });
    return b;
  }

  function buildMineModuleConfig(key) {
    var box = el('<div class="mine-drawer"></div>');
    var getMc = function () {
      return (AR.UI && AR.UI.customModCfg) ? AR.UI.customModCfg(key) : {};
    };
    var setMc = function (patch) {
      if (AR.UI && AR.UI.setCustomModCfg) { AR.UI.setCustomModCfg(key, patch); }
    };
    var mc = getMc();

    if (key === 'focus') {
      box.appendChild(el('<div class="field-label">显示子块</div>'));
      var chks = el('<div class="mine-chk-grid"></div>');
      chks.appendChild(mineMakeCheck('下节课', mc.showNext !== false, function (v) { setMc({ showNext: v }); }));
      chks.appendChild(mineMakeCheck('近期日程', mc.showEvents !== false, function (v) { setMc({ showEvents: v }); }));
      chks.appendChild(mineMakeCheck('待交作业', mc.showHomework !== false, function (v) { setMc({ showHomework: v }); }));
      chks.appendChild(mineMakeCheck('待办任务', mc.showTasks !== false, function (v) { setMc({ showTasks: v }); }));
      box.appendChild(chks);
      box.appendChild(mineMakeSeg('近期日程范围', [
        { label: '仅今天', value: 0 }, { label: '3 天', value: 3 },
        { label: '7 天', value: 7 }, { label: '14 天', value: 14 }
      ], Number(mc.rangeDays != null ? mc.rangeDays : 7), function (v) { setMc({ rangeDays: Number(v) }); }));
      box.appendChild(mineMakeSeg('每组默认显示条数', [
        { label: '3 条', value: 3 }, { label: '5 条', value: 5 }, { label: '8 条', value: 8 }
      ], Number(mc.maxItems) || 5, function (v) { setMc({ maxItems: Number(v) }); }));
    } else if (key === 'tasks') {
      box.appendChild(rowSwitch('显示顶部进度汇总', '展示今天 / 本周完成进度条', mc.showSummary !== false, function (v) {
        setMc({ showSummary: v });
      }));
      box.appendChild(rowSwitch('显示无计划随手任务', '关闭后仅展示设了周期或总目标的任务', mc.showUnplanned !== false, function (v) {
        setMc({ showUnplanned: v });
      }));
      box.appendChild(el('<div class="row gap" style="margin-top:8px"></div>')).appendChild(
        mineMakeLink('管理任务列表', function () {
          openSettingsCat('work', { push: true });
          setTimeout(function () {
            var tk = document.getElementById('set-tasks');
            if (tk) { try { tk.scrollIntoView({ block: 'start' }); } catch (e) { } tk.classList.add('set-hit-flash'); }
          }, 40);
        })
      );
    } else if (key === 'homework') {
      S.settings.schedule = S.settings.schedule || {};
      var hw = (S.settings.schedule.homework = S.settings.schedule.homework || { on: true, mode: 'line' });
      box.appendChild(rowSwitch('按课程分组', '与「作业与日程」中的设置同步', hw.groupByCourse !== false, function (v) {
        hw.groupByCourse = v;
        AR.Store.save(true);
        if (AR.UI.refreshHomeworkPanels) { AR.UI.refreshHomeworkPanels(); }
      }));
      box.appendChild(rowSwitch('显示顶部完成统计条', '展示未完成 / 逾期 / 今天与本周完成数', mc.showStats !== false, function (v) {
        setMc({ showStats: v });
      }));
      box.appendChild(el('<div class="row gap" style="margin-top:8px"></div>')).appendChild(
        mineMakeLink('作业识别与截止日设置', function () { openSettingsCat('work', { push: true }); })
      );
    } else if (key === 'todaycourses') {
      box.appendChild(mineMakeSeg('显示范围', [
        { label: '全部课程', value: 'all' }, { label: '仅未上完', value: 'remain' }
      ], mc.onlyRemaining ? 'remain' : 'all', function (v) { setMc({ onlyRemaining: v === 'remain' }); }));
      box.appendChild(rowSwitch('显示地点与老师详情', '关闭后每行只保留课程名与时间', mc.showDetail !== false, function (v) {
        setMc({ showDetail: v });
      }));
    } else if (key === 'nextclass') {
      box.appendChild(mineMakeSeg('今日无剩余课时', [
        { label: '顺延看未来', value: 'ahead' }, { label: '仅看今日', value: 'today' }
      ], mc.lookAhead === false ? 'today' : 'ahead', function (v) { setMc({ lookAhead: v === 'ahead' }); }));
      box.appendChild(rowSwitch('跟随临近上课状态色', '沿用「课程与课表」中配置的状态色', mc.statusColor !== false, function (v) {
        setMc({ statusColor: v });
      }));
    } else if (key === 'events') {
      box.appendChild(mineMakeSeg('展望时间范围', [
        { label: '30 天', value: 30 }, { label: '90 天', value: 90 }, { label: '全年', value: 365 }
      ], Number(mc.rangeDays) || 365, function (v) { setMc({ rangeDays: Number(v) }); }));
      box.appendChild(rowSwitch('单独置顶星标日程', '关闭后所有日程统一按时间线分组', mc.pinStar !== false, function (v) {
        setMc({ pinStar: v });
      }));
      box.appendChild(rowSwitch('显示已过未归档日程', '关闭后隐藏今天之前还未归档的日程', mc.showPast !== false, function (v) {
        setMc({ showPast: v });
      }));
      box.appendChild(el('<div class="row gap" style="margin-top:8px"></div>')).appendChild(
        mineMakeLink('管理日程类型', function () {
          if (AR.UI.openTypeManage) { AR.UI.openTypeManage(); }
        })
      );
    } else if (key === 'semester') {
      box.appendChild(rowSwitch('显示关键时间点倒计时', '展示即将到来的期中 / 期末等节点', mc.showKeyDates !== false, function (v) {
        setMc({ showKeyDates: v });
      }));
      box.appendChild(rowSwitch('显示本周节数统计', '在周数旁显示本周共有多少节课', mc.showWeekCount !== false, function (v) {
        setMc({ showWeekCount: v });
      }));
      box.appendChild(el('<div class="row gap" style="margin-top:8px"></div>')).appendChild(
        mineMakeLink('管理关键时间点', function () {
          openSettingsCat('course', { push: true });
          setTimeout(function () {
            var kd = document.getElementById('set-keydates');
            if (kd) { try { kd.scrollIntoView({ block: 'start' }); } catch (e) { } kd.classList.add('set-hit-flash'); }
          }, 40);
        })
      );
    } else if (key === 'weekgrid') {
      box.appendChild(mineMakeSeg('显示天数', [
        { label: '含周末 7 天', value: '7' }, { label: '周一到周五', value: '5' }
      ], mc.showWeekend === false ? '5' : '7', function (v) { setMc({ showWeekend: v === '7' }); }));
      box.appendChild(rowSwitch('格子内显示上课时间', '关闭后只显示课程名称，更紧凑', mc.showTime !== false, function (v) {
        setMc({ showTime: v });
      }));
    } else if (key === 'calendar') {
      box.appendChild(mineMakeSeg('每周起始日', [
        { label: '周一', value: 'mon' }, { label: '周日', value: 'sun' }
      ], mc.startDay === 'sun' ? 'sun' : 'mon', function (v) { setMc({ startDay: v }); }));
      box.appendChild(mineMakeSeg('点选日期展示内容', [
        { label: '课程与日程', value: 'all' }, { label: '仅日程', value: 'events' }, { label: '仅课程', value: 'courses' }
      ], mc.showScope || 'all', function (v) { setMc({ showScope: v }); }));
    } else if (key === 'freetime') {
      box.appendChild(mineMakeSeg('最短空档门槛', [
        { label: '10 分', value: 10 }, { label: '30 分', value: 30 },
        { label: '45 分', value: 45 }, { label: '60 分', value: 60 }, { label: '90 分', value: 90 }
      ], Number(mc.minGap) || 10, function (v) { setMc({ minGap: Number(v) }); }));
      box.appendChild(rowSwitch('仅显示当前之后的空档', '隐藏今天已经过去的课间时段', mc.onlyFuture === true, function (v) {
        setMc({ onlyFuture: v });
      }));
    } else if (key === 'todo') {
      S.settings.schedule = S.settings.schedule || {};
      var qt = (S.settings.schedule.quickTodo = S.settings.schedule.quickTodo || { inToday: false });
      box.appendChild(rowSwitch('同时在「今日日程」显示', '与「作业与日程」中的设置同步', qt.inToday === true, function (v) {
        qt.inToday = v;
        AR.Store.save(true);
        refreshAll();
      }));
      box.appendChild(rowSwitch('默认展开已完成列表', '进入模块时自动展开已划掉的速记', mc.defaultDoneOpen === true, function (v) {
        setMc({ defaultDoneOpen: v });
      }));
    }
    return box;
  }

  /**
   * 我的模块：保持单卡简洁布局，每个已启用模块可手风琴互斥展开详细自定义设置，
   * 拖拽使用 FLIP 让位动画，添加 / 移除全部原地过渡不整页重建。
   */
  function panelMine() {
    var box = el('<div></div>');
    var ct = AR.UI.customTabCfg ? AR.UI.customTabCfg() : null;
    if (!ct) { return panel('我的模块', box, 'mine'); }

    var avail = AR.UI.CUSTOM_MODULES || [];
    var byKey = {};
    for (var mi = 0; mi < avail.length; mi++) { byKey[avail[mi].k] = avail[mi]; }
    var chosen = (ct.modules || []).slice();
    var hasCourses = !!((S.courses || []).length > 0);
    var bodyWrap = el('<div class="mine-body' + (ct.enabled ? '' : ' is-muted') + '"></div>');
    var statusRow = el('<div class="mine-status-row"></div>');
    var statusPill = el('<span class="mine-status-pill"></span>');
    var openMineBtn = el('<button class="chip-btn" type="button">打开「我的」›</button>');
    openMineBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', openMineBtn);
      AR.UI.show('custom');
    });
    statusRow.appendChild(statusPill);
    statusRow.appendChild(openMineBtn);

    function syncStatusText() {
      var n = (ct.modules || []).length;
      if (ct.enabled && hasCourses) {
        statusPill.textContent = '底栏已显示「我的」· 已选 ' + n + '/' + avail.length;
        statusPill.classList.add('is-on');
        openMineBtn.hidden = false;
      } else if (ct.enabled) {
        statusPill.textContent = '已开启 · 导入课表后底栏会切换为「我的」';
        statusPill.classList.add('is-on');
        openMineBtn.hidden = true;
      } else {
        statusPill.textContent = '已关闭 · 仍可预先编排下方模块';
        statusPill.classList.remove('is-on');
        openMineBtn.hidden = true;
      }
      bodyWrap.classList.toggle('is-muted', !ct.enabled);
    }

    box.appendChild(rowSwitch('自定义模块页',
      '开启后在已导入课表时，底栏「导入」会切换为「我的」',
      ct.enabled, function (v) {
        ct.enabled = v;
        AR.Store.save(true);
        if (AR.UI.syncCustomTabNav) { AR.UI.syncCustomTabNav(); }
        syncWidgetAppearance();
        if (!v && AR.UI.currentView && AR.UI.currentView() === 'custom') { AR.UI.show('import'); }
        AR.Bridge.haptic('medium', $('settingsGrid'));
        syncStatusText();
        AR.UI.toast(v ? '已开启：导入课表后「导入」会换成「我的」' : '已关闭：「导入」恢复');
      }));
    box.appendChild(statusRow);

    var bar = el('<div class="mine-bar"><span class="field-label" style="margin:0" id="mineCount"></span>'
      + '<button class="chip-btn" type="button" id="mineResetBtn">恢复默认</button></div>');
    var countEl = bar.querySelector('#mineCount');
    var resetBtn = bar.querySelector('#mineResetBtn');
    bodyWrap.appendChild(bar);

    var modList = el('<div class="mine-list"></div>');
    var emptyTip = el('<p class="muted mine-empty-tip" style="margin:4px 0 0">至少选一个模块，不然「我的」页是空的。</p>');
    bodyWrap.appendChild(modList);
    bodyWrap.appendChild(emptyTip);

    var addSec = el('<div class="mine-add-section"><div class="field-label" style="margin:12px 0 6px">可添加</div><div class="mine-add-grid"></div></div>');
    var addGrid = addSec.querySelector('.mine-add-grid');
    bodyWrap.appendChild(addSec);

    function isDefaultOrder() {
      var cur = ct.modules || [];
      if (cur.length !== DEFAULT_MINE_MODULES.length) { return false; }
      for (var i = 0; i < cur.length; i++) {
        if (cur[i] !== DEFAULT_MINE_MODULES[i]) { return false; }
      }
      return true;
    }

    function syncCounts() {
      var n = (ct.modules || []).length;
      countEl.textContent = '已启用模块 · ' + n + ' / ' + avail.length;
      emptyTip.hidden = n > 0;
      resetBtn.disabled = isDefaultOrder();
      addSec.hidden = addGrid.children.length === 0;
      syncStatusText();
    }

    function commitOrder() {
      var items = modList.querySelectorAll('.mine-item[data-mod]');
      var next = [];
      for (var i = 0; i < items.length; i++) {
        var mk = items[i].getAttribute('data-mod');
        if (mk) { next.push(mk); }
      }
      if (next.join(',') !== (ct.modules || []).join(',')) {
        ct.modules = next;
        AR.Store.save(true);
        if (AR.UI.syncCustomTabNav) { AR.UI.syncCustomTabNav(); }
        syncCounts();
      }
    }

    function collapseOpenItem(skipKey) {
      if (!openMineKey || openMineKey === skipKey) { return; }
      var prev = modList.querySelector('.mine-item[data-mod="' + openMineKey + '"]');
      openMineKey = null;
      if (prev && prev.__setExpanded) { prev.__setExpanded(false); }
    }

    function buildMineItem(key) {
      var meta = byKey[key] || { k: key, t: key, d: '' };
      var iconSvg = (AR.UI && AR.UI.svgIcon) ? AR.UI.svgIcon(key) : '';
      var item = el('<div class="mine-item" data-mod="' + esc(key) + '"></div>');
      var row = el('<div class="mine-row">'
        + '<button class="mine-drag" type="button" aria-label="上下拖动排序：' + esc(meta.t) + '" title="按住上下拖动排序">'
        + '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">'
        + '<line x1="3" y1="4.5" x2="13" y2="4.5"/><line x1="3" y1="8" x2="13" y2="8"/><line x1="3" y1="11.5" x2="13" y2="11.5"/></svg></button>'
        + '<span class="ar-ico-badge mine-ico" aria-hidden="true">' + iconSvg + '</span>'
        + '<div class="mine-meta"><b>' + esc(meta.t) + '</b><i>' + esc(meta.d) + '</i></div>'
        + '<button class="tk-exp-btn" type="button" aria-expanded="false"><em>设置</em><i>›</i></button>'
        + '<button class="chip-btn mine-rm" type="button">移除</button>'
        + '</div>');
      item.appendChild(row);

      var expBtn = row.querySelector('.tk-exp-btn');
      var drawerBuilt = false;
      var drawerInner = el('<div></div>');
      var isInitOpen = (openMineKey === key);
      if (isInitOpen) {
        drawerInner.appendChild(buildMineModuleConfig(key));
        drawerBuilt = true;
      }
      var acc = (AR.UI && AR.UI.wrapAccordion) ? AR.UI.wrapAccordion(drawerInner, isInitOpen) : drawerInner;
      item.appendChild(acc);

      function setExpanded(nextOpen) {
        if (nextOpen && !drawerBuilt) {
          drawerInner.appendChild(buildMineModuleConfig(key));
          drawerBuilt = true;
        }
        expBtn.classList.toggle('open', !!nextOpen);
        expBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        item.classList.toggle('is-open', !!nextOpen);
        if (AR.UI && AR.UI.animateAccordion) {
          AR.UI.animateAccordion(acc, !!nextOpen, { reveal: !!nextOpen });
        } else {
          acc.hidden = !nextOpen;
        }
        if (nextOpen && AR.UI && AR.UI.syncSegments) {
          setTimeout(function () { try { AR.UI.syncSegments(drawerInner); } catch (e) { } }, 40);
        }
      }
      item.__setExpanded = setExpanded;
      if (isInitOpen) {
        expBtn.classList.add('open');
        expBtn.setAttribute('aria-expanded', 'true');
        item.classList.add('is-open');
      }

      expBtn.addEventListener('click', function () {
        var nextOpen = (openMineKey !== key);
        if (nextOpen) {
          collapseOpenItem(key);
          openMineKey = key;
        } else {
          openMineKey = null;
        }
        AR.Bridge.haptic('light', expBtn);
        setExpanded(nextOpen);
      });

      /* ── 拖拽排序：跟手微浮起 + 邻居 FLIP 滑移让位 ── */
      var drag = row.querySelector('.mine-drag');
      drag.addEventListener('pointerdown', function (ev) {
        if (ev.button != null && ev.button !== 0 && ev.pointerType === 'mouse') { return; }
        if (ev.preventDefault) { ev.preventDefault(); }
        if (openMineKey) { collapseOpenItem(null); }
        var active = true;
        var startY = ev.clientY;
        var baseTop = item.getBoundingClientRect().top;
        item.classList.add('is-dragging');
        item.style.zIndex = '8';
        item.style.position = 'relative';
        try { if (drag.setPointerCapture && ev.pointerId != null) { drag.setPointerCapture(ev.pointerId); } } catch (eCap) { }
        AR.Bridge.haptic('light', drag);

        var mvRaf = 0;
        var lastMoveY = startY;
        var sibMids = [];
        function refreshSibMids() {
          sibMids = [];
          var list = modList.querySelectorAll('.mine-item[data-mod]');
          for (var mi = 0; mi < list.length; mi++) {
            var s = list[mi];
            if (s === item) { continue; }
            var rc = s.getBoundingClientRect();
            sibMids.push({ el: s, mid: rc.top + rc.height / 2 });
          }
        }
        refreshSibMids();

        function applyDragMove() {
          mvRaf = 0;
          if (!active) { return; }
          var y = lastMoveY;
          var dy = y - startY;
          item.style.transition = 'none';
          item.style.transform = 'translate3d(0,' + dy + 'px,0) scale(1.015)';
          for (var si = 0; si < sibMids.length; si++) {
            var sib = sibMids[si].el;
            var mid = sibMids[si].mid;
            var rel = item.compareDocumentPosition(sib);
            if ((rel & 4) && y > mid) {
              mineFlipSwap(modList, item, function () { modList.insertBefore(sib, item); });
              var newTop = item.getBoundingClientRect().top - dy;
              startY += (newTop - baseTop);
              baseTop = newTop;
              refreshSibMids();
              AR.Bridge.haptic('light', item);
              break;
            }
            if ((rel & 2) && y < mid) {
              mineFlipSwap(modList, item, function () { modList.insertBefore(item, sib); });
              var newTop2 = item.getBoundingClientRect().top - dy;
              startY += (newTop2 - baseTop);
              baseTop = newTop2;
              refreshSibMids();
              AR.Bridge.haptic('light', item);
              break;
            }
          }
        }
        function onMove(mv) {
          if (!active) { return; }
          lastMoveY = mv.clientY;
          if (!mvRaf) {
            if (typeof requestAnimationFrame === 'function') { mvRaf = requestAnimationFrame(applyDragMove); }
            else { applyDragMove(); }
          }
        }
        function onEnd() {
          if (!active) { return; }
          active = false;
          if (mvRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(mvRaf); mvRaf = 0; }
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onEnd);
          window.removeEventListener('pointercancel', onEnd);
          if (mineCanAnimate()) {
            item.style.transition = 'transform 180ms cubic-bezier(.32,.72,0,1)';
            item.style.transform = 'translate3d(0,0,0) scale(1)';
            setTimeout(function () {
              item.classList.remove('is-dragging');
              item.style.transition = '';
              item.style.transform = '';
              item.style.zIndex = '';
              item.style.position = '';
            }, 190);
          } else {
            item.classList.remove('is-dragging');
            item.style.transition = '';
            item.style.transform = '';
            item.style.zIndex = '';
            item.style.position = '';
          }
          commitOrder();
        }
        window.addEventListener('pointermove', onMove, { passive: true });
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
      });

      drag.addEventListener('keydown', function (ev) {
        var k2 = ev.key;
        if (k2 !== 'ArrowUp' && k2 !== 'ArrowDown') { return; }
        ev.preventDefault();
        if (openMineKey) { collapseOpenItem(null); }
        var prev = item.previousElementSibling;
        var next = item.nextElementSibling;
        if (k2 === 'ArrowUp' && prev && prev.classList.contains('mine-item')) {
          mineFlipSwap(modList, null, function () { modList.insertBefore(item, prev); });
        } else if (k2 === 'ArrowDown' && next && next.classList.contains('mine-item')) {
          mineFlipSwap(modList, null, function () { modList.insertBefore(next, item); });
        } else {
          return;
        }
        commitOrder();
        AR.Bridge.haptic('light', drag);
        try { drag.focus(); } catch (ef) { }
      });

      /* ── 移除：原位淡出收起 + 芯片弹入 + 可撤销 ── */
      var rm = row.querySelector('.mine-rm');
      rm.addEventListener('click', function () {
        var oldModules = (ct.modules || []).slice();
        var oldIdx = oldModules.indexOf(key);
        if (oldIdx < 0) { return; }
        if (openMineKey === key) { openMineKey = null; }
        ct.modules.splice(oldIdx, 1);
        AR.Store.save(true);
        AR.Bridge.haptic('light', rm);
        if (AR.UI.syncCustomTabNav) { AR.UI.syncCustomTabNav(); }

        var finishRemove = function () {
          if (item.parentNode) { item.parentNode.removeChild(item); }
          var chip = buildAddChip(meta);
          if (mineCanAnimate()) { chip.classList.add('is-entering'); }
          addGrid.appendChild(chip);
          syncCounts();
        };
        if (mineCanAnimate()) {
          item.style.maxHeight = item.offsetHeight + 'px';
          void item.offsetHeight;
          item.classList.add('is-leaving');
          setTimeout(finishRemove, 210);
        } else {
          finishRemove();
        }
        if (AR.UI && AR.UI.toastUndo) {
          AR.UI.toastUndo('已移除「' + meta.t + '」', '撤销', function () {
            ct.modules = oldModules.slice();
            AR.Store.save(true);
            if (AR.UI.syncCustomTabNav) { AR.UI.syncCustomTabNav(); }
            rebuildLists(key);
          }, 5000);
        }
      });

      return item;
    }

    function buildAddChip(meta) {
      var iconSvg = (AR.UI && AR.UI.svgIcon) ? AR.UI.svgIcon(meta.k) : '';
      var chip = el('<button class="mine-add-chip" type="button" data-mod="' + esc(meta.k) + '">'
        + '<span class="mine-chip-ico" aria-hidden="true">' + iconSvg + '</span>'
        + '<span>＋ ' + esc(meta.t) + '</span></button>');
      chip.addEventListener('click', function () {
        if ((ct.modules || []).indexOf(meta.k) >= 0) { return; }
        ct.modules.push(meta.k);
        AR.Store.save(true);
        AR.Bridge.haptic('light', chip);
        if (AR.UI.syncCustomTabNav) { AR.UI.syncCustomTabNav(); }
        var newItem = buildMineItem(meta.k);
        if (mineCanAnimate()) {
          newItem.classList.add('is-entering');
          chip.classList.add('is-leaving');
          setTimeout(function () { if (chip.parentNode) { chip.parentNode.removeChild(chip); } syncCounts(); }, 180);
        } else {
          if (chip.parentNode) { chip.parentNode.removeChild(chip); }
        }
        modList.appendChild(newItem);
        syncCounts();
      });
      return chip;
    }

    function rebuildLists(animateKey) {
      modList.innerHTML = '';
      addGrid.innerHTML = '';
      var cur = ct.modules || [];
      for (var i = 0; i < cur.length; i++) {
        var node = buildMineItem(cur[i]);
        if (animateKey && cur[i] === animateKey && mineCanAnimate()) { node.classList.add('is-entering'); }
        modList.appendChild(node);
      }
      for (var j = 0; j < avail.length; j++) {
        if (cur.indexOf(avail[j].k) < 0) {
          addGrid.appendChild(buildAddChip(avail[j]));
        }
      }
      syncCounts();
    }

    resetBtn.addEventListener('click', function () {
      if (isDefaultOrder()) { return; }
      var oldModules = (ct.modules || []).slice();
      openMineKey = null;
      ct.modules = DEFAULT_MINE_MODULES.slice();
      AR.Store.save(true);
      AR.Bridge.haptic('medium', resetBtn);
      if (AR.UI.syncCustomTabNav) { AR.UI.syncCustomTabNav(); }
      rebuildLists(null);
      if (AR.UI && AR.UI.toastUndo) {
        AR.UI.toastUndo('已恢复默认模块组合', '撤销', function () {
          ct.modules = oldModules.slice();
          AR.Store.save(true);
          if (AR.UI.syncCustomTabNav) { AR.UI.syncCustomTabNav(); }
          rebuildLists(null);
        }, 5000);
      }
    });

    rebuildLists(null);
    box.appendChild(bodyWrap);
    return panel('我的模块', box, 'mine');
  }

  /**
   * 长期任务（独立设置面板，v0.3.8b：不再和作业挤在「课程与课表」里）。
   * 志愿时长、阅读量这类"攒进度"的目标：各自统计（今日 / 近 7 天 / 累计），
   * 每条单独决定要不要在今日页以独立卡片出现。数据进配置文件。
   */
  function panelTasks() {
  var box = el('<div></div>');
  box.appendChild(el('<p class="muted" style="margin:6px 0 0">'
    + '任务可以只打卡，也可以设「目标」（攒到多少）和「计划」（每天/每周做几次）。'
    + '设了计划的会显示今天进度，做满折进「已完成」。</p>'));
  var host = el('<div class="lt-list" id="tkSetList"></div>');
  box.appendChild(host);
  renderTaskList(host);
  var add = el('<button class="btn" type="button" style="margin-top:10px">＋ 新建任务</button>');
  add.addEventListener('click', function () {
    AR.Bridge.haptic('light', add);
    if (AR.UI.openTaskEdit) { AR.UI.openTaskEdit(null); }
  });
  box.appendChild(add);
  return panel('任务', box, 'tasks');
}

/**
 * 设置页里的任务清单。每条一行：
 *   色点 + 名称 + 计划 + 进度条 + 「今天 x/y 次 · 累计 a/b 单位 · 完成率 n%」+ 划一下 / 编辑 / 删除。
 * 传 host 时渲染到指定容器，不传就找页面上的 #tkSetList（保存后局部刷新用）。
 */
function renderTaskList(host) {
  var box = host || document.getElementById('tkSetList');
  if (!box) { return; }
  var S = AR.Store;
  var list = (S.todoList ? S.todoList() : []).filter(function (x) { return x && !x.archived; });
  box.innerHTML = '';
  if (!list.length) {
    box.appendChild(el('<div class="muted">还没有任务。比如「背单词 · 每天 3 次」或「志愿时长 · 目标 20 小时」。</div>'));
    return;
  }
  var d = new Date();
  for (var i = 0; i < list.length; i++) {
    (function (t) {
      var p = S.todoProgress(t, d);
      var color = AR.Util.colorHex(t.colorKey || '#5B8DEF');
      var num = function (n) { return String(Math.round((Number(n) || 0) * 100) / 100); };
      var plan = (AR.UI.tkPlanText ? AR.UI.tkPlanText(t) : '') || '只打卡';
      var pct = p.hasGoal ? p.percent : (p.periodGoal > 0 ? Math.round(Math.min(1, p.periodDone / p.periodGoal) * 100) : 0);
      var sub = '';
      if (p.periodGoal > 0) { sub += p.periodUnit + ' ' + p.periodDone + '/' + p.periodGoal + ' 次'; }
      if (p.hasGoal) {
        sub += (sub ? ' · ' : '') + '累计 ' + num(p.total) + ' / ' + num(p.target) + ' ' + esc(t.goal.unit || '');
        sub += ' · 完成率 ' + p.percent + '%';
      } else if (!p.periodGoal) {
        sub += '累计 ' + num(p.total) + ' 次';
      }
      var barW = p.hasGoal ? Math.round(p.rate * 100) : (p.periodGoal > 0 ? Math.round(Math.min(1, p.periodDone / p.periodGoal) * 100) : 0);
      var row = el('<div class="lt-set-row">'
        + '<span class="lt-dot" style="background:' + color + '"></span>'
        + '<span class="lt-main">'
        + '<span class="lt-name">' + esc(t.text || '未命名') + '</span>'
        + '<span class="lt-bar"><i style="width:' + barW + '%;background:' + color + '"></i></span>'
        + '<span class="lt-sub">' + esc(plan) + (sub ? ' · ' + esc(sub) : '') + '</span>'
        + '</span>'
        + '<span class="lt-actions"></span></div>');
      var acts = row.querySelector('.lt-actions');
      var plus = el('<button class="chip-btn" type="button" title="记一次">+1</button>');
      plus.addEventListener('click', function () {
        S.todoAddEntry(t.id, 1, '', { src: 'panel' });
        AR.Bridge.haptic('light', plus);
        AR.UI.toast('已记 +1：' + (t.text || ''));
        renderTaskList();
        if (AR.UI.refreshTasks) { AR.UI.refreshTasks(); }
      });
      acts.appendChild(plus);
      var edit = el('<button class="chip-btn" type="button">编辑</button>');
      edit.addEventListener('click', function () {
        if (AR.UI.openTaskEdit) { AR.UI.openTaskEdit(t); }
      });
      acts.appendChild(edit);
      var del = el('<button class="chip-btn" type="button">删除</button>');
      del.addEventListener('click', function () {
        if (!AR.UI.confirmDanger) { return; }
        AR.UI.confirmDanger({
          title: '删除这条任务？', sub: t.text || '',
          text: '任务会进回收站（可恢复），记录也一并保留。',
          okLabel: '删除',
          onOk: function () {
            S.todoRemove(t.id);
            AR.UI.toast('已删除：' + (t.text || ''));
            renderTaskList();
            if (AR.UI.refreshTasks) { AR.UI.refreshTasks(); }
          }
        });
      });
      acts.appendChild(del);
      box.appendChild(row);
    })(list[i]);
  }
}

/* ══════════ 学期关键时间点（期中 / 期末 / 截止 / 其他）══════════
   设置 → 课程与课表 → 「关键时间点」。存在 semester.keyDates，跟着学期走。
   ══════════════════════════════════════════════════════════════ */

function keyDateTypeOf(k) {
  var list = (AR.Store.KEYDATE_TYPES || []);
  for (var i = 0; i < list.length; i++) { if (list[i].k === k) { return list[i]; } }
  return list[list.length - 1] || { k: "other", t: "其他", color: "#30A46C" };
}

function panelKeyDates() {
  var box = el('<div></div>');
  box.appendChild(el('<p class="muted" style="margin:6px 0 0">'
    + '标上期中、期末、交作业这类重要日子，'
    + '「学期进度」卡片会按它们显示距离还有几天。</p>'));
  var host = el('<div class="lt-list" id="kdList"></div>');
  box.appendChild(host);
  renderKeyDateList(host);
  var add = el('<button class="btn" type="button" style="margin-top:10px">＋ 添加时间点</button>');
  add.addEventListener('click', function () {
    AR.Bridge.haptic('light', add);
    openKeyDateEdit(null);
  });
  box.appendChild(add);
  return panel('关键时间点', box, 'keydates');
}

/** 设置页里的关键时间点清单（传 host 可局部刷新） */
function renderKeyDateList(host) {
  var box = host || document.getElementById('kdList');
  if (!box) { return; }
  var list = AR.Store.semesterKeyDates ? AR.Store.semesterKeyDates() : [];
  box.innerHTML = '';
  if (!list.length) {
    box.appendChild(el('<div class="muted">还没有时间点。比如「高等数学期中 · 10/24」。</div>'));
    return;
  }
  var today = AR.Util.dateKey(new Date());
  for (var i = 0; i < list.length; i++) {
    (function (k) {
      var ty = keyDateTypeOf(k.type);
      var n = AR.Store.daysUntil(k.date);
      var when = n === 0 ? '今天' : (n > 0 ? ('还有 ' + n + ' 天') : '已过');
      var past = k.date < today;
      var row = el('<div class="lt-set-row"' + (past ? ' style="opacity:.55"' : '') + '>'
        + '<span class="lt-dot" style="background:' + ty.color + '"></span>'
        + '<span class="lt-main">'
        + '<span class="lt-name">' + esc(k.title || '未命名') + '</span>'
        + '<span class="lt-sub">' + esc(ty.t) + ' · ' + esc(k.date) + ' · ' + when
        + (k.note ? ' · ' + esc(k.note) : '') + '</span>'
        + '</span>'
        + '<span class="lt-actions"></span></div>');
      var acts = row.querySelector('.lt-actions');
      var edit = el('<button class="chip-btn" type="button">编辑</button>');
      edit.addEventListener('click', function () { openKeyDateEdit(k); });
      acts.appendChild(edit);
      var del = el('<button class="chip-btn" type="button">删除</button>');
      del.addEventListener('click', function () {
        if (!AR.UI.confirmDanger) { return; }
        AR.UI.confirmDanger({
          title: '删除这个时间点？', sub: k.title || '',
          text: '删掉后「学期进度」里不再显示它。',
          okLabel: '删除',
          onOk: function () {
            AR.Store.semesterKeyDateRemove(k.id);
            AR.UI.toast('已删除：' + (k.title || ''));
            renderKeyDateList();
            if (AR.UI.refreshHomework) { AR.UI.refreshHomework(); }
          }
        });
      });
      acts.appendChild(del);
      box.appendChild(row);
    })(list[i]);
  }
}

/** 新增 / 编辑一个关键时间点（date / title / type / note） */
function openKeyDateEdit(item) {
  var isNew = !item;
  var cur = item || { date: AR.Util.dateKey(AR.Util.addDays(new Date(), 7)), title: '', type: 'midterm', note: '' };
  var draft = { date: cur.date, title: cur.title || '', type: cur.type || 'midterm', note: cur.note || '' };
  var body = el('<div></div>');

  body.appendChild(el('<div class="field"><label class="field-label">日期</label>'
    + '<input class="input" type="date" id="kdDate" value="' + esc(draft.date) + '"></div>'));
  body.appendChild(el('<div class="field"><label class="field-label">名称</label>'
    + '<input class="input" id="kdTitle" placeholder="例如：高等数学期中" value="' + esc(draft.title) + '"></div>'));

  body.appendChild(el('<div class="field-label" style="margin-top:10px">类型</div>'));
  var typeRow = el('<div class="row gap" style="flex-wrap:wrap;margin-top:4px"></div>');
  (AR.Store.KEYDATE_TYPES || []).forEach(function (ty) {
    var b = el('<button type="button" class="chip-btn' + (draft.type === ty.k ? ' active' : '') + '">'
      + esc(ty.t) + '</button>');
    b.addEventListener('click', function () {
      draft.type = ty.k;
      var sib = typeRow.querySelectorAll('.chip-btn');
      for (var q = 0; q < sib.length; q++) { sib[q].classList.toggle('active', sib[q] === b); }
    });
    typeRow.appendChild(b);
  });
  body.appendChild(typeRow);

  body.appendChild(el('<div class="field" style="margin-top:12px"><label class="field-label">备注（可选）</label>'
    + '<input class="input" id="kdNote" placeholder="例如：第 1-6 章" value="' + esc(draft.note) + '"></div>'));

  var bind = function (id, key) {
    var elx = body.querySelector('#' + id);
    if (!elx) { return; }
    elx.addEventListener('input', function () { draft[key] = elx.value; });
    elx.addEventListener('change', function () { draft[key] = elx.value; });
  };
  bind('kdDate', 'date'); bind('kdTitle', 'title'); bind('kdNote', 'note');

  var acts = [{
    label: isNew ? '添加' : '保存', kind: 'primary',
    onClick: function (close) {
      if (!draft.title.trim()) { AR.UI.toast('先写个名称'); return; }
      if (!draft.date) { AR.UI.toast('先选日期'); return; }
      AR.Store.semesterKeyDateUpsert({
        id: isNew ? null : cur.id,
        date: draft.date, title: draft.title.trim(),
        type: draft.type, note: draft.note.trim()
      });
      close();
      renderKeyDateList();
      if (AR.UI.refreshHomework) { AR.UI.refreshHomework(); }
      AR.UI.toast(isNew ? ('已添加：' + draft.title.trim()) : '已保存');
    }
  }];

  AR.UI.openModal({
    title: isNew ? '添加时间点' : '编辑时间点',
    sub: isNew ? '期中 / 期末 / 交作业这类重要日子' : (cur.title || ''),
    body: body, actions: acts
  });
}

  /**
   * 设置页里的长期任务清单（供老数据迁移展示与局部刷新复用）。
   * 每条一行：色点 + 名称 + 进度条 + 「x / y 单位 · 完成率」+ 今日页开关 + 快捷记一笔 / 编辑。
   * 传 host 时渲染到指定容器，不传就找页面上的 #hwLongTasks（保存后局部刷新用，不整页重建）。
   */

    function list0HasLiveLongTasks() {
  var raw = (AR.Store.longTaskRaw ? AR.Store.longTaskRaw() : []) || [];
  for (var i = 0; i < raw.length; i++) {
    if (raw[i] && !raw[i].deletedAt && !raw[i].archived) { return true; }
  }
  return false;
  }

function renderLongTaskList(host) {
  var box = host || document.getElementById('hwLongTasks');
  if (!box) { return; }
  /* 老「长期任务」已并入「任务」：没有未归档的老记录时说明一下，别给空列表 */
  if (!list0HasLiveLongTasks()) {
    box.innerHTML = '<p class="muted" style="padding:8px 2px;font-size:12.5px">' +
      '长期任务已并入「任务」，在这里统一管理。</p>';
    return;
  }
    var list = AR.Store.longTaskList ? AR.Store.longTaskList() : [];
    var todayK = AR.Util.dateKey(new Date());
    box.innerHTML = '';
    if (!list.length) {
      box.appendChild(el('<div class="muted">还没有长期任务。比如「志愿时长 · 目标 20 小时」。</div>'));
      return;
    }
    for (var i = 0; i < list.length; i++) {
      (function (t) {
        var s = AR.Store.longTaskStats(t, todayK);
        var color = AR.Util.colorHex(t.colorKey || '#5B8DEF');
        var num = function (n) { return String(Math.round((Number(n) || 0) * 100) / 100); };
        var row = el('<div class="lt-set-row">'
          + '<span class="lt-dot" style="background:' + color + '"></span>'
          + '<span class="lt-main">'
          + '<span class="lt-name">' + esc(t.name || '未命名') + '</span>'
          + '<span class="lt-bar"><i style="width:' + Math.round(s.rate * 100) + '%;background:' + color + '"></i></span>'
          + '<span class="lt-sub">' + num(s.total) + ' / ' + num(s.target) + ' ' + esc(t.unit || '')
          + ' · 完成率 ' + s.percent + '%'
          + (s.today ? ' · 今日 +' + num(s.today) : '') + '</span>'
          + '</span>'
          + '<span class="lt-actions"></span></div>');
        var acts = row.querySelector('.lt-actions');
        var plus = el('<button class="chip-btn" type="button" title="记一笔">+1</button>');
        plus.addEventListener('click', function () {
          AR.Store.longTaskAddEntry(t.id, 1, '');
          AR.Bridge.haptic('light', plus);
          AR.UI.toast('已记 +1 ' + (t.unit || ''));
          renderLongTaskList();
          if (AR.UI.refreshHomework) { AR.UI.refreshHomework(); }
        });
        acts.appendChild(plus);
        var edit = el('<button class="chip-btn" type="button">编辑</button>');
        edit.addEventListener('click', function () {
          if (AR.UI.openLongTaskEdit) { AR.UI.openLongTaskEdit(t); }
        });
        acts.appendChild(edit);
        // 每条一个「今日页显示」开关
        var sw = el('<label class="switch sm" title="在今日页显示"><input type="checkbox"'
          + (t.showInToday !== false ? ' checked' : '') + '><span class="track"></span><span class="knob"></span></label>');
        sw.querySelector('input').addEventListener('change', function (ev) {
          AR.Store.longTaskUpsert({ id: t.id, showInToday: ev.currentTarget.checked });
          AR.Bridge.haptic('light', ev.currentTarget);
          AR.UI.toast(ev.currentTarget.checked ? '已在今日页显示' : '已从今日页隐藏');
          if (AR.UI.refreshHomework) { AR.UI.refreshHomework(); }
        });
        acts.appendChild(sw);
        box.appendChild(row);
      })(list[i]);
    }
  }

  /* 4 · 提醒与通知 */
  function makeNotifSeg(items, activeVal, segKey, onPick) {
    var seg = el('<div class="segmented ntf-seg-full" data-segkey="' + esc(segKey) + '"></div>');
    for (var i = 0; i < items.length; i++) {
      (function (it) {
        var b = el('<button class="seg' + (String(it.v) === String(activeVal) ? ' active' : '') + '" type="button" data-val="' + esc(String(it.v)) + '">' + esc(it.t) + '</button>');
        b.addEventListener('click', function () {
          var all = seg.querySelectorAll('.seg');
          for (var j = 0; j < all.length; j++) { all[j].classList.toggle('active', all[j] === b); }
          if (AR.UI && AR.UI.syncSegPill) { AR.UI.syncSegPill(seg, true); }
          AR.Bridge.haptic('light', b);
          onPick(it.v);
        });
        seg.appendChild(b);
      })(items[i]);
    }
    return seg;
  }

  function copyTextWithFallback(txt, okMsg, failMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () {
        AR.UI.toast(okMsg);
      }, function () {
        AR.UI.toast(failMsg);
      });
      return;
    }
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      AR.UI.toast(okMsg);
    } catch (eC) {
      AR.UI.toast(failMsg);
    }
  }

  function panelNotify() {
    var box = el('<div></div>');
    var n = S.settings.notifications;
    if (!n.smart || typeof n.smart !== 'object') { n.smart = {}; }
    var reminders = AR.Reminders || null;
    var dl = AR.Store.notifDaily();
    var sm = AR.Store.notifSmart ? AR.Store.notifSmart() : {
      aiEnabled: true, mode: 'full', tone: 'natural', lastPreset: 'natural',
      prefText: '', soulMd: '', contextMd: '', refreshPolicy: 'onChange',
      nearHours: 48, radarDays: 30, radarExam: true, radarLongTask: true, relayDays: 7,
      mergeConsec: true, mergeWinMin: 15, antiRepeatKeep: 5,
      scopeClass: true, scopeEvent: true, scopeHw: true, scopeTask: true,
      ctxSemester: true, ctxSchedule: true, ctxTaskProfile: true, ctxSkipFeedback: true
    };
    var aiAvailable = !!(AR.Vision && AR.Vision.isEnabled && AR.Vision.isEnabled());
    var aiConfigured = !!(AR.Vision && AR.Vision.isTextConfigured && AR.Vision.isTextConfigured());

    function writeDaily(patch) {
      if (!n.daily || typeof n.daily !== 'object') { n.daily = {}; }
      for (var k in patch) {
        if (Object.prototype.hasOwnProperty.call(patch, k)) { n.daily[k] = patch[k]; }
      }
      dl = AR.Store.notifDaily();
      AR.Store.save(true);
      if (reminders && reminders.sync) { reminders.sync(); }
    }

    function writeSmart(patch, skipSync) {
      if (!n.smart || typeof n.smart !== 'object') { n.smart = {}; }
      for (var k in patch) {
        if (Object.prototype.hasOwnProperty.call(patch, k)) { n.smart[k] = patch[k]; }
      }
      sm = AR.Store.notifSmart ? AR.Store.notifSmart() : n.smart;
      AR.Store.save(true);
      if (!skipSync && reminders && reminders.sync) { reminders.sync(); }
    }

    var makeSeg = makeNotifSeg;

    /* ── 顶层：总开关 ── */
    var anyOn = !!(n.enabled || dl.enabled);
    box.appendChild(rowSwitch('开启提醒', '课程、日程、作业与任务统一提醒', anyOn, function (v) {
      n.enabled = !!v;
      if (!n.daily || typeof n.daily !== 'object') { n.daily = {}; }
      n.daily.enabled = !!v;
      AR.Store.save(true);
      try {
        if (AR.Reminders) {
          if (v) {
            if (AR.Reminders.enable) { AR.Reminders.enable(); }
            if (!(AR.Bridge && AR.Bridge.hasAndroid) && AR.Reminders.sync) { AR.Reminders.sync(true); }
          } else {
            if (AR.Reminders.cancel) { AR.Reminders.cancel(); }
          }
        }
      } catch (e) { }
      AR.Bridge.haptic('medium', box);
      renderSettings();
    }));

    /* ── AI 提醒卡片（仅开发者模式开启 AI 接口后可见） ── */
    var toneSeg = null;
    var prefArea = null;
    var aiStatusEl = null;
    var refreshCopyBtn = null;

    function paintAiStatus() {
      if (!aiStatusEl) { return; }
      if (!aiAvailable) { aiStatusEl.hidden = true; return; }
      var st = (reminders && reminders.aiStatus) ? reminders.aiStatus() : { ready: false, inFlight: false, error: '', generatedAt: 0 };
      var msg = '';
      var isWarn = false;
      if (!aiConfigured) {
        msg = '尚未填写 API Key，当前使用本地提醒（点上方模型配置）';
      } else if (!sm.aiEnabled) {
        aiStatusEl.hidden = true;
        return;
      } else if (st.inFlight) {
        msg = '正在更新 AI 提醒…';
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        msg = '当前离线，已继续使用本地/缓存提醒';
        isWarn = true;
      } else if (st.error) {
        msg = st.error;
        isWarn = true;
      } else if (st.generatedAt > 0) {
        var gd = new Date(st.generatedAt);
        var ghm = (gd.getHours() < 10 ? '0' : '') + gd.getHours() + ':' + (gd.getMinutes() < 10 ? '0' : '') + gd.getMinutes();
        msg = '上次 AI 更新 ' + ghm + ' · ' + (st.count || 0) + ' 条';
      } else {
        aiStatusEl.hidden = true;
        return;
      }
      aiStatusEl.hidden = false;
      aiStatusEl.textContent = msg;
      aiStatusEl.classList.toggle('is-warn', isWarn);
    }

    if (aiAvailable) {
      var aiCard = el('<div class="ntf-card"></div>');
      var vcfg = AR.Vision.getConfig ? AR.Vision.getConfig() : {};
      var modelLabel = (vcfg.notifyModel || vcfg.model || '未填模型');
      var presetObj = AR.Vision.presetById ? AR.Vision.presetById(vcfg.presetId) : { name: 'AI' };
      var aiHead = el('<div class="ntf-head"></div>');
      var aiTitleGrp = el('<div class="ntf-head-left"><span class="ntf-card-title">AI 提醒</span></div>');
      var modelChip = el('<button class="chip-btn ntf-model-chip" type="button">' + esc((presetObj && presetObj.name ? presetObj.name : 'AI') + ' · ' + modelLabel) + ' ›</button>');
      modelChip.addEventListener('click', function () {
        AR.Bridge.haptic('light', modelChip);
        openSettingsCat('dev', { push: true });
      });
      aiTitleGrp.appendChild(modelChip);
      var aiSw = el('<label class="switch sm"><input type="checkbox"' + (sm.aiEnabled ? ' checked' : '') + '><span class="track"></span><span class="knob"></span></label>');
      aiHead.appendChild(aiTitleGrp);
      aiHead.appendChild(aiSw);
      aiCard.appendChild(aiHead);
      aiStatusEl = el('<p class="muted ntf-ai-status" hidden></p>');
      aiCard.appendChild(aiStatusEl);

      var aiInner = el('<div class="ntf-card-body"></div>');
      aiInner.appendChild(el('<div class="field-label" style="margin-top:10px">安排方式</div>'));
      aiInner.appendChild(makeSeg([
        { v: 'full', t: '自动安排' },
        { v: 'anchor', t: '按原时间' }
      ], sm.mode, 'ntf-mode', function (v) {
        writeSmart({ mode: v });
      }));

      aiInner.appendChild(el('<div class="field-label" style="margin-top:12px">语气风格</div>'));
      toneSeg = makeSeg([
        { v: 'concise', t: '精简' },
        { v: 'natural', t: '自然' },
        { v: 'warm', t: '温暖' },
        { v: 'custom', t: '我的设定' }
      ], sm.tone, 'ntf-tone', function (v) {
        if (v === 'custom') {
          var presetSrc = (reminders && reminders.PRESET_DOCS && reminders.PRESET_DOCS[sm.lastPreset]) || null;
          writeSmart({
            tone: 'custom',
            soulMd: sm.soulMd || (presetSrc ? presetSrc.soul : '')
          });
        } else {
          writeSmart({ tone: v, lastPreset: v });
        }
      });
      aiInner.appendChild(toneSeg);

      aiInner.appendChild(el('<div class="field-label" style="margin-top:12px">提醒要求</div>'));
      prefArea = el('<textarea class="input ntf-textarea" rows="2" placeholder="例如：早八提前35分，体育选修别提醒，考试重点提醒"></textarea>');
      prefArea.value = sm.prefText || '';
      prefArea.addEventListener('change', function () {
        writeSmart({ prefText: String(prefArea.value || '').trim() });
      });
      aiInner.appendChild(prefArea);

      var prefChips = el('<div class="row gap wrap" style="margin-top:8px"></div>');
      var quickPrefs = ['早八提前 35 分', '体育选修别提醒', '周末少打扰'];
      for (var qp = 0; qp < quickPrefs.length; qp++) {
        (function (txt) {
          var on = (sm.prefText || '').indexOf(txt) >= 0;
          var ch = el('<button class="chip-btn' + (on ? ' active' : '') + '" type="button">' + esc(txt) + '</button>');
          ch.addEventListener('click', function () {
            var cur = String(prefArea.value || '').trim();
            var next = cur;
            if (cur.indexOf(txt) >= 0) {
              next = cur.replace(new RegExp('[，,、\\s]*' + txt + '[，,、\\s]*'), '，').replace(/^[，,]+|[，,]+$/g, '');
              ch.classList.remove('active');
            } else {
              next = cur ? (cur + '，' + txt) : txt;
              ch.classList.add('active');
            }
            prefArea.value = next;
            writeSmart({ prefText: next });
            AR.Bridge.haptic('light', ch);
          });
          prefChips.appendChild(ch);
        })(quickPrefs[qp]);
      }
      aiInner.appendChild(prefChips);

      var aiAcc = AR.UI.wrapAccordion ? AR.UI.wrapAccordion(aiInner, sm.aiEnabled) : aiInner;
      aiSw.querySelector('input').addEventListener('change', function (e) {
        var nextOn = !!e.currentTarget.checked;
        writeSmart({ aiEnabled: nextOn });
        if (AR.UI.animateAccordion && aiAcc !== aiInner) {
          AR.UI.animateAccordion(aiAcc, nextOn, { reveal: true });
        } else {
          aiInner.hidden = !nextOn;
        }
        if (refreshCopyBtn) { refreshCopyBtn.hidden = !(aiAvailable && aiConfigured && nextOn); }
        paintAiStatus();
        paintUpcoming();
        AR.Bridge.haptic('light', aiSw);
      });
      aiCard.appendChild(aiAcc);
      paintAiStatus();
      box.appendChild(aiCard);
    }

    /* ── 夜间免打扰卡片 ── */
    var dndCard = el('<div class="ntf-card"></div>');
    dndCard.appendChild(rowSwitch('夜间免打扰', '静默时段内不打扰休息', dl.quietEnabled !== false, function (v) {
      writeDaily({ quietEnabled: v });
      dndTimeWrap.hidden = !v;
      pierceRow.hidden = !v;
      paintUpcoming();
    }));
    var dndTimeWrap = el('<div class="row gap" style="align-items:center;margin-top:8px"' + (dl.quietEnabled === false ? ' hidden' : '') + '>'
      + '<input class="input" type="time" id="ntfQuietStart" style="flex:1 1 0;min-width:0" value="' + esc(dl.quietStart || '23:00') + '">'
      + '<span class="muted">至</span>'
      + '<input class="input" type="time" id="ntfQuietEnd" style="flex:1 1 0;min-width:0" value="' + esc(dl.quietEnd || '07:30') + '">'
      + '</div>');
    dndTimeWrap.querySelector('#ntfQuietStart').addEventListener('change', function (e) {
      if (e.currentTarget.value) { writeDaily({ quietStart: e.currentTarget.value }); paintUpcoming(); }
    });
    dndTimeWrap.querySelector('#ntfQuietEnd').addEventListener('change', function (e) {
      if (e.currentTarget.value) { writeDaily({ quietEnd: e.currentTarget.value }); paintUpcoming(); }
    });
    dndCard.appendChild(dndTimeWrap);
    var pierceRow = rowSwitch('考试和早课仍提醒', '避免上课和考试被免打扰吞掉', dl.quietPierce !== false, function (v) {
      writeDaily({ quietPierce: v });
      paintUpcoming();
    });
    pierceRow.hidden = (dl.quietEnabled === false);
    dndCard.appendChild(pierceRow);
    box.appendChild(dndCard);

    /* ── 接下来（实时列表 + 换种说法 + 预览） ── */
    var previewCard = el('<div class="ntf-card"></div>');
    var prevHead = el('<div class="ntf-head ntf-head-wrap"></div>');
    var nearDays = Math.round((Number(sm.nearHours) || 48) / 24);
    var prevTitle = el('<span class="ntf-card-title">接下来 ' + nearDays + ' 天</span>');
    var prevActs = el('<div class="row gap" style="flex-wrap:nowrap"></div>');
    refreshCopyBtn = el('<button class="chip-btn" type="button"' + (aiAvailable && aiConfigured && sm.aiEnabled ? '' : ' hidden') + '>换种说法</button>');
    var previewBtn = el('<button class="chip-btn" type="button">预览</button>');
    prevActs.appendChild(refreshCopyBtn);
    prevActs.appendChild(previewBtn);
    prevHead.appendChild(prevTitle);
    prevHead.appendChild(prevActs);
    previewCard.appendChild(prevHead);

    var upcomingExpanded = false;
    var upcomingListEl = el('<div class="ntf-list"></div>');
    function renderUpcomingRow(it) {
      var dt = new Date(it.atMs);
      var hm = (dt.getHours() < 10 ? '0' : '') + dt.getHours() + ':' + (dt.getMinutes() < 10 ? '0' : '') + dt.getMinutes();
      var md = (dt.getMonth() + 1) + '-' + (dt.getDate() < 10 ? '0' : '') + dt.getDate();
      var chCls = it.channel === 'urgent' ? 'is-urgent' : (it.channel === 'class' ? 'is-class' : 'is-daily');
      var row = el('<div class="ntf-item">'
        + '<div class="ntf-item-time"><span>' + esc(hm) + '</span><span class="ntf-dot ' + chCls + '"></span></div>'
        + '<div class="ntf-item-main">'
        + '<div class="ntf-item-title">' + esc(it.title) + '</div>'
        + '<div class="ntf-item-text">' + esc(md + ' · ' + (it.text || '')) + '</div>'
        + '<div class="ntf-item-acts">'
        + '<button class="chip-btn" type="button" data-act="skip">跳过</button>'
        + (aiAvailable && aiConfigured && sm.aiEnabled ? '<button class="chip-btn" type="button" data-act="never">不再提醒这类</button>' : '')
        + '</div></div></div>');
      var skipBtn = row.querySelector('[data-act="skip"]');
      skipBtn.addEventListener('click', function () {
        if (reminders && reminders.skipItem) { reminders.skipItem(it, '已跳过'); }
        else if (reminders && reminders.skipSource) { reminders.skipSource(it.sourceKey || it.id, it.eventStartMs || it.atMs, '已跳过'); }
        if (reminders && reminders.sync) { reminders.sync(true); }
        paintUpcoming();
        AR.UI.toastUndo('这次先跳过', '撤销', function () {
          if (reminders && reminders.unskipItem) { reminders.unskipItem(it); }
          else if (reminders && reminders.unskipSource) { reminders.unskipSource(it.sourceKey || it.id); }
          if (reminders && reminders.sync) { reminders.sync(true); }
          paintUpcoming();
        });
      });
      var neverBtn = row.querySelector('[data-act="never"]');
      if (neverBtn) {
        neverBtn.addEventListener('click', function () {
          var rule = '少提醒「' + String(it.title || '此类').replace(/\d+:\d+/g, '').trim().slice(0, 8) + '」';
          var prevPref = sm.prefText || '';
          var nextPref = prevPref ? (prevPref + '，' + rule) : rule;
          writeSmart({ prefText: nextPref });
          if (prefArea) { prefArea.value = nextPref; }
          if (reminders && reminders.skipItem) { reminders.skipItem(it, '不再提醒'); }
          else if (reminders && reminders.skipSource) { reminders.skipSource(it.sourceKey || it.id, it.eventStartMs || it.atMs, '不再提醒'); }
          paintUpcoming();
          AR.UI.toastUndo('已记入提醒要求', '撤销', function () {
            writeSmart({ prefText: prevPref });
            if (prefArea) { prefArea.value = prevPref; }
            if (reminders && reminders.unskipItem) { reminders.unskipItem(it); }
            else if (reminders && reminders.unskipSource) { reminders.unskipSource(it.sourceKey || it.id); }
            paintUpcoming();
          });
        });
      }
      return row;
    }
    function paintUpcoming() {
      upcomingListEl.innerHTML = '';
      var list = [];
      try {
        list = (reminders && reminders.effectiveList) ? reminders.effectiveList(new Date()) : [];
      } catch (e) { list = []; }
      var limitMs = Date.now() + (Number(sm.nearHours) || 48) * 3600000;
      var allNear = [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].atMs <= limitMs) { allNear.push(list[i]); }
      }
      prevTitle.textContent = '接下来 ' + Math.round((Number(sm.nearHours) || 48) / 24) + ' 天（' + allNear.length + ' 条）';
      if (!allNear.length) {
        upcomingListEl.appendChild(el('<p class="muted" style="margin:8px 0 2px;font-size:12.5px">这段时间没有待发送的提醒</p>'));
        return;
      }
      var topN = Math.min(6, allNear.length);
      for (var j = 0; j < topN; j++) {
        upcomingListEl.appendChild(renderUpcomingRow(allNear[j]));
      }
      if (allNear.length > 6) {
        var moreList = el('<div class="ntf-list"></div>');
        for (var m = 6; m < allNear.length; m++) {
          moreList.appendChild(renderUpcomingRow(allNear[m]));
        }
        var moreAcc = (AR.UI && AR.UI.wrapAccordion) ? AR.UI.wrapAccordion(moreList, upcomingExpanded) : moreList;
        if (!AR.UI || !AR.UI.wrapAccordion) { moreList.hidden = !upcomingExpanded; }
        upcomingListEl.appendChild(moreAcc);
        var expLabel = upcomingExpanded ? '收起' : ('展开全部（共 ' + allNear.length + ' 条）');
        var expBtn = el('<button class="tk-exp-btn ntf-more-btn' + (upcomingExpanded ? ' open' : '') + '" type="button" data-ntf-more><em>' + esc(expLabel) + '</em><i>›</i></button>');
        expBtn.addEventListener('click', function () {
          upcomingExpanded = !upcomingExpanded;
          expBtn.classList.toggle('open', upcomingExpanded);
          expBtn.querySelector('em').textContent = upcomingExpanded ? '收起' : ('展开全部（共 ' + allNear.length + ' 条）');
          if (AR.UI && AR.UI.animateAccordion && moreAcc !== moreList) {
            AR.UI.animateAccordion(moreAcc, upcomingExpanded, { reveal: true });
          } else {
            moreList.hidden = !upcomingExpanded;
          }
          if (AR.Bridge && AR.Bridge.haptic) { AR.Bridge.haptic('light', expBtn); }
        });
        upcomingListEl.appendChild(expBtn);
      }
    }
    refreshCopyBtn.addEventListener('click', function () {
      if (!reminders || !reminders.refreshAi) { return; }
      refreshCopyBtn.disabled = true;
      refreshCopyBtn.textContent = '更新中…';
      if (aiStatusEl) {
        aiStatusEl.hidden = false;
        aiStatusEl.textContent = '正在更新 AI 提醒…';
        aiStatusEl.classList.remove('is-warn');
      }
      reminders.refreshAi({ force: true }).then(function (res) {
        refreshCopyBtn.disabled = false;
        refreshCopyBtn.textContent = '换种说法';
        paintAiStatus();
        if (res && res.ok) {
          paintUpcoming();
          AR.UI.toast('已更新说法');
        } else {
          AR.UI.toast((res && res.error) ? res.error : '当前沿用本地提醒');
        }
      }, function () {
        refreshCopyBtn.disabled = false;
        refreshCopyBtn.textContent = '换种说法';
        paintAiStatus();
        AR.UI.toast('请求失败，已沿用本地提醒');
      });
    });
    previewBtn.addEventListener('click', function () {
      var list = [];
      try { list = (reminders && reminders.preview) ? reminders.preview(Date.now()) : []; } catch (e) { list = []; }
      if (!list || !list.length) { AR.UI.toast('当前设置下没有要发的通知'); return; }
      var at = new Date(list[0].atMs);
      var when = (at.getMonth() + 1) + '-' + (at.getDate() < 10 ? '0' : '') + at.getDate()
        + ' ' + (at.getHours() < 10 ? '0' : '') + at.getHours() + ':' + (at.getMinutes() < 10 ? '0' : '') + at.getMinutes();
      var lines = [];
      for (var pi = 0; pi < list.length && pi < 6; pi++) {
        lines.push((pi + 1) + '. ' + list[pi].title + '\n   ' + (list[pi].text || ''));
      }
      if (list.length > 6) { lines.push('…共 ' + list.length + ' 条'); }
      try {
        AR.UI.openModal({
          title: '下一条通知：' + when,
          sub: '按当前提醒设置实时预览',
          body: '<pre class="muted" style="white-space:pre-wrap;font:inherit;margin:0">' + esc(lines.join('\n')) + '</pre>',
          actions: [{ label: '知道了', kind: 'primary', onClick: function (c) { c(); } }]
        });
      } catch (e) { AR.UI.toast(list[0].title); }
    });
    previewCard.appendChild(upcomingListEl);
    paintUpcoming();

    var impWrap = el('<div></div>');
    function paintImportant() {
      impWrap.innerHTML = '';
      if (!(sm.radarDays > 0) || !reminders || !reminders.upcomingImportant) { return; }
      var impItems = reminders.upcomingImportant(new Date());
      if (!impItems.length) { return; }
      var impBox = el('<div class="ntf-imp-box"><div class="field-label" style="margin:0 0 6px">未来 ' + sm.radarDays + ' 天的重要事项</div></div>');
      for (var im = 0; im < impItems.length && im < 4; im++) {
        var ii = impItems[im];
        var dayTxt = '';
        if (ii.daysLeft != null) {
          dayTxt = ii.daysLeft < 0 ? ('逾期 ' + Math.abs(ii.daysLeft) + ' 天') : (ii.daysLeft === 0 ? '今天' : ('剩 ' + ii.daysLeft + ' 天'));
        }
        var metaTxt = dayTxt + (ii.pct != null ? ((dayTxt ? ' · ' : '') + ii.pct + '%') : '');
        impBox.appendChild(el('<div class="ntf-imp-row"><span>' + esc(ii.title) + '</span><span class="ntf-imp-meta' + ((ii.slow || ii.overdue) ? ' is-warn' : '') + '">' + esc(metaTxt) + '</span></div>'));
      }
      impWrap.appendChild(impBox);
    }
    paintImportant();
    previewCard.appendChild(impWrap);
    box.appendChild(previewCard);

    /* ── 更多设置（独立二级页入口） ── */
    var moreCard = el('<div class="ntf-card ntf-entry-card"></div>');
    var moreEntryBtn = el('<button class="ntf-entry-btn" id="notifMoreEntry" type="button">'
      + '<span class="ntf-entry-main"><b>更多设置</b>'
      + '<i>' + (aiAvailable ? '写法与作息、提前与去重、提醒内容与每日定时' : '提前与去重、提醒内容与每日定时、单独设置') + '</i></span>'
      + '<span class="set-cat-go">›</span></button>');
    moreEntryBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', moreEntryBtn);
      openNotifySub('more');
    });
    moreCard.appendChild(moreEntryBtn);
    box.appendChild(moreCard);

    var diagJump = el('<button class="btn" type="button" id="notifDiagJump" style="margin-top:10px">通知不响？去自检 ›</button>');
    diagJump.addEventListener('click', function () {
      AR.Bridge.haptic('light', diagJump);
      pendingHighlight = '#notifDiagAnchor';
      openSettingsCat('about', { push: true });
    });
    box.appendChild(diagJump);

    if (AR.Pickers && AR.Pickers.enhance) {
      try { AR.Pickers.enhance(box); } catch (ePk) { }
    }
    if (AR.UI && AR.UI.syncSegments) {
      setTimeout(function () { try { AR.UI.syncSegments(box); } catch (eSg) { } }, 0);
    }

    return panel('提醒与通知', box, 'notify');
  }

  /** 提醒与通知 → 更多设置（独立二级页：4 张平层分组卡，无折叠） */
  function panelNotifyMore() {
    var box = el('<div></div>');
    var n = S.settings.notifications;
    if (!n.smart || typeof n.smart !== 'object') { n.smart = {}; }
    var reminders = AR.Reminders || null;
    var maxTimes = (reminders && reminders.MAX_DAILY_TIMES) || 4;
    var dl = AR.Store.notifDaily();
    var sm = AR.Store.notifSmart ? AR.Store.notifSmart() : {
      aiEnabled: true, mode: 'full', freedom: 'standard',
      tone: 'natural', lastPreset: 'natural',
      prefText: '', soulMd: '', contextMd: '', refreshPolicy: 'onChange', thinkingLevel: 'auto',
      nearHours: 48, radarDays: 30, radarExam: true, radarLongTask: true, relayDays: 7,
      mergeConsec: true, mergeWinMin: 15, antiRepeatKeep: 5,
      scopeClass: true, scopeEvent: true, scopeHw: true, scopeTask: true,
      ctxSemester: true, ctxSchedule: true, ctxTaskProfile: true, ctxSkipFeedback: true
    };
    var aiAvailable = !!(AR.Vision && AR.Vision.isEnabled && AR.Vision.isEnabled());
    var activeDocTab = 'soul';
    var docEditor = null;
    var docStatusEl = null;
    var resetPresetBtn = null;

    function writeDaily(patch) {
      if (!n.daily || typeof n.daily !== 'object') { n.daily = {}; }
      for (var k in patch) {
        if (Object.prototype.hasOwnProperty.call(patch, k)) { n.daily[k] = patch[k]; }
      }
      dl = AR.Store.notifDaily();
      AR.Store.save(true);
      if (reminders && reminders.sync) { reminders.sync(); }
    }

    function writeSmart(patch, skipSync) {
      if (!n.smart || typeof n.smart !== 'object') { n.smart = {}; }
      for (var k in patch) {
        if (Object.prototype.hasOwnProperty.call(patch, k)) { n.smart[k] = patch[k]; }
      }
      sm = AR.Store.notifSmart ? AR.Store.notifSmart() : n.smart;
      AR.Store.save(true);
      if (!skipSync && reminders && reminders.sync) { reminders.sync(); }
    }

    var makeSeg = makeNotifSeg;

    function refreshDocEditor(preserveFocus) {
      if (!docEditor || !reminders) { return; }
      var val = (activeDocTab === 'soul') ? reminders.getActiveSoulMd() : reminders.getActiveContextMd();
      if (!(preserveFocus && document.activeElement === docEditor)) {
        docEditor.value = val;
      }
      docEditor.placeholder = (activeDocTab === 'context')
        ? '可填写通勤时间、作息习惯等个人背景，留空也可以'
        : '';
      var showCustom = (activeDocTab === 'soul' && sm.tone === 'custom');
      if (docStatusEl) { docStatusEl.hidden = !showCustom; }
      if (resetPresetBtn) { resetPresetBtn.hidden = !showCustom; }
    }

    /* ── 卡片 1：高级设置（仅开启 AI 接口时显示） ── */
    if (aiAvailable) {
      var aiAdvCard = el('<div class="ntf-card"></div>');
      aiAdvCard.appendChild(el('<div class="ntf-head"><span class="ntf-card-title">高级设置</span></div>'));

      var docHead = el('<div class="ntf-head ntf-head-wrap" style="margin-top:12px"><span class="field-label" style="margin:0">写法与作息</span></div>');
      var docBtns = el('<div class="row gap" style="flex-wrap:nowrap"></div>');
      var importBtn = el('<button class="chip-btn" type="button">导入</button>');
      var exportBtn = el('<button class="chip-btn" type="button">导出</button>');
      resetPresetBtn = el('<button class="chip-btn" type="button"' + (sm.tone === 'custom' ? '' : ' hidden') + '>恢复预设</button>');
      var fileInp = el('<input type="file" accept=".md,.txt" hidden>');
      docBtns.appendChild(importBtn);
      docBtns.appendChild(exportBtn);
      docBtns.appendChild(resetPresetBtn);
      docHead.appendChild(docBtns);
      aiAdvCard.appendChild(docHead);
      aiAdvCard.appendChild(fileInp);

      aiAdvCard.appendChild(makeSeg([
        { v: 'soul', t: 'soul.md' },
        { v: 'context', t: 'context.md' }
      ], activeDocTab, 'ntf-doc', function (v) {
        activeDocTab = v;
        refreshDocEditor(false);
      }));

      docEditor = el('<textarea class="input ntf-textarea ntf-mono" rows="7" spellcheck="false" style="margin-top:8px"></textarea>');
      docEditor.value = activeDocTab === 'soul' ? reminders.getActiveSoulMd() : reminders.getActiveContextMd();
      docEditor.placeholder = (activeDocTab === 'context')
        ? '可填写通勤时间、作息习惯等个人背景，留空也可以'
        : '';
      docEditor.addEventListener('input', function () {
        var val = docEditor.value;
        var patch = {};
        if (activeDocTab === 'soul') {
          if (sm.tone !== 'custom') {
            patch.tone = 'custom';
          }
          patch.soulMd = val;
          writeSmart(patch, true);
          if (docStatusEl) { docStatusEl.hidden = false; }
          if (resetPresetBtn) { resetPresetBtn.hidden = false; }
        } else {
          patch.contextMd = val;
          writeSmart(patch, true);
        }
      });
      docEditor.addEventListener('change', function () {
        if (reminders && reminders.sync) { reminders.sync(); }
      });
      aiAdvCard.appendChild(docEditor);
      docStatusEl = el('<p class="muted" style="margin:6px 0 0;font-size:12px"' + (sm.tone === 'custom' ? '' : ' hidden') + '>已改为「我的设定」</p>');
      aiAdvCard.appendChild(docStatusEl);

      resetPresetBtn.addEventListener('click', function () {
        writeSmart({ tone: sm.lastPreset });
        refreshDocEditor(false);
        AR.UI.toast('已恢复预设');
      });
      importBtn.addEventListener('click', function () { fileInp.click(); });
      fileInp.addEventListener('change', function () {
        var file = fileInp.files && fileInp.files[0];
        if (!file) { return; }
        var reader = new FileReader();
        reader.onload = function () {
          var txt = String(reader.result || '');
          if (activeDocTab === 'soul' && !txt.trim()) {
            AR.UI.toast('文件内容为空，未覆盖当前设定');
            return;
          }
          var patch = {};
          if (activeDocTab === 'soul') {
            patch.tone = 'custom';
            patch.soulMd = txt;
            writeSmart(patch);
          } else {
            patch.contextMd = txt;
            writeSmart(patch);
          }
          refreshDocEditor(false);
          AR.UI.toast('已导入 ' + file.name);
        };
        reader.readAsText(file);
        fileInp.value = '';
      });
      exportBtn.addEventListener('click', function () {
        var fname = activeDocTab === 'soul' ? 'soul.md' : 'context.md';
        var content = activeDocTab === 'soul' ? reminders.getActiveSoulMd() : reminders.getActiveContextMd();
        function copyFallback() {
          copyTextWithFallback(content, '已复制 ' + fname + ' 到剪贴板', '当前平台不支持直接下载');
        }
        if (AR.Bridge && AR.Bridge.hasAndroid) { copyFallback(); return; }
        try {
          var blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url; a.download = fname; a.click();
          setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
          AR.UI.toast('已导出 ' + fname);
        } catch (e) { copyFallback(); }
      });

      aiAdvCard.appendChild(el('<div class="field-label" style="margin-top:16px">更新时机</div>'));
      aiAdvCard.appendChild(makeSeg([
        { v: 'onChange', t: '改动后自动' },
        { v: 'daily', t: '每天一次' },
        { v: '6h', t: '每 6 小时' },
        { v: 'manual', t: '手动' }
      ], sm.refreshPolicy, 'ntf-ref', function (v) {
        writeSmart({ refreshPolicy: v });
      }));

      aiAdvCard.appendChild(el('<div class="field-label" style="margin-top:16px">思考深度</div>'));
      aiAdvCard.appendChild(el('<p class="muted" style="margin:2px 0 6px;font-size:12px">自动：默认关闭以保证速度，可按需调高</p>'));
      aiAdvCard.appendChild(makeSeg([
        { v: 'auto', t: '自动' },
        { v: 'off', t: '关闭' },
        { v: 'low', t: '低' },
        { v: 'high', t: '高' }
      ], sm.thinkingLevel || 'auto', 'ntf-think', function (v) {
        writeSmart({ thinkingLevel: v });
      }));

      aiAdvCard.appendChild(el('<div class="field-label" style="margin-top:16px">自由度</div>'));
      aiAdvCard.appendChild(el('<p class="muted" style="margin:2px 0 6px;font-size:12px">标准：正课、考试与标星日程保底；自由：全面自主编排</p>'));
      aiAdvCard.appendChild(makeSeg([
        { v: 'standard', t: '标准' },
        { v: 'free', t: '自由' }
      ], sm.freedom === 'free' ? 'free' : 'standard', 'ntf-freedom', function (v) {
        writeSmart({ freedom: v });
      }));

      var ctxHead = el('<div class="ntf-head" style="margin-top:16px"><span class="field-label" style="margin:0">传给 AI 的上下文</span></div>');
      var ctxPreviewBtn = el('<button class="chip-btn" type="button">查看实际内容</button>');
      ctxPreviewBtn.addEventListener('click', function () {
        if (!reminders || !reminders.previewAiContext) { return; }
        AR.Bridge.haptic('light', ctxPreviewBtn);
        var info = reminders.previewAiContext(new Date());
        var activeTab = 'payload';
        var wrap = el('<div class="ntf-ctx-modal"></div>');
        var preEl = el('<pre class="ntf-ctx-pre ntf-mono"></pre>');
        preEl.textContent = info.jsonText || '{}';
        var tabSeg = makeSeg([
          { v: 'payload', t: '发送数据' },
          { v: 'system', t: '系统指令' }
        ], activeTab, 'ntf-ctx-tab', function (v) {
          activeTab = v;
          preEl.textContent = (v === 'system') ? (info.systemPrompt || '') : (info.jsonText || '{}');
        });
        wrap.appendChild(tabSeg);
        wrap.appendChild(preEl);
        AR.UI.openModal({
          title: '发给 AI 的上下文',
          sub: '约 ' + info.charCount + ' 字 · 不含加密日记与私人记录',
          body: wrap,
          fixed: true,
          wide: true,
          actions: [{
            label: '复制内容',
            kind: 'primary',
            onClick: function () {
              var txt = (activeTab === 'system') ? (info.systemPrompt || '') : (info.jsonText || '{}');
              var okMsg = (activeTab === 'system') ? '已复制系统指令' : '已复制发送数据';
              copyTextWithFallback(txt, okMsg, '复制失败，请长按手动选择');
            }
          }]
        });
        if (AR.UI && AR.UI.syncSegPill) {
          setTimeout(function () { AR.UI.syncSegPill(tabSeg, false); }, 20);
        }
      });
      ctxHead.appendChild(ctxPreviewBtn);
      aiAdvCard.appendChild(ctxHead);

      var ctxRow = el('<div class="row gap wrap" style="margin-top:8px"></div>');
      var ctxOpts = [
        { k: 'ctxSemester', t: '学期与周次' },
        { k: 'ctxSchedule', t: '行程与备注' },
        { k: 'ctxTaskProfile', t: '任务习惯与积压作业' },
        { k: 'ctxSkipFeedback', t: '跳过偏好' }
      ];
      for (var cxi = 0; cxi < ctxOpts.length; cxi++) {
        (function (co) {
          var cb = el('<button class="chip-btn' + (sm[co.k] !== false ? ' active' : '') + '" type="button">' + esc(co.t) + '</button>');
          cb.addEventListener('click', function () {
            var next = !(sm[co.k] !== false);
            cb.classList.toggle('active', next);
            var patch = {}; patch[co.k] = next;
            writeSmart(patch);
            AR.Bridge.haptic('light', cb);
          });
          ctxRow.appendChild(cb);
        })(ctxOpts[cxi]);
      }
      aiAdvCard.appendChild(ctxRow);
      box.appendChild(aiAdvCard);
    }

    /* ── 卡片 2：提前与去重 ── */
    var timingCard = el('<div class="ntf-card"></div>');
    timingCard.appendChild(el('<div class="ntf-head"><span class="ntf-card-title">提前与去重</span></div>'));

    timingCard.appendChild(el('<div class="field-label" style="margin-top:12px">提前看多久</div>'));
    if (aiAvailable) {
      timingCard.appendChild(el('<p class="muted" style="margin:2px 0 6px;font-size:12px">生成范围</p>'));
      timingCard.appendChild(makeSeg([
        { v: 24, t: '1 天' },
        { v: 48, t: '2 天' },
        { v: 72, t: '3 天' }
      ], sm.nearHours, 'ntf-near', function (v) {
        writeSmart({ nearHours: Number(v) });
      }));
    }
    timingCard.appendChild(el('<p class="muted" style="margin:8px 0 6px;font-size:12px">提前关注大事</p>'));
    timingCard.appendChild(makeSeg([
      { v: 0, t: '关' },
      { v: 14, t: '14 天' },
      { v: 30, t: '30 天' },
      { v: 60, t: '60 天' }
    ], sm.radarDays, 'ntf-radar', function (v) {
      writeSmart({ radarDays: Number(v) });
    }));
    var rScopeRow = el('<div class="row gap wrap" style="margin-top:8px"></div>');
    var rOpts = [{ k: 'radarExam', t: '考试和星标' }, { k: 'radarLongTask', t: '长期任务和作业' }];
    for (var ri = 0; ri < rOpts.length; ri++) {
      (function (ro) {
        var b = el('<button class="chip-btn' + (sm[ro.k] !== false ? ' active' : '') + '" type="button">' + esc(ro.t) + '</button>');
        b.addEventListener('click', function () {
          var next = !(sm[ro.k] !== false);
          b.classList.toggle('active', next);
          var patch = {}; patch[ro.k] = next;
          writeSmart(patch);
          AR.Bridge.haptic('light', b);
        });
        rScopeRow.appendChild(b);
      })(rOpts[ri]);
    }
    timingCard.appendChild(rScopeRow);

    timingCard.appendChild(el('<p class="muted" style="margin:8px 0 6px;font-size:12px">离线提前排好</p>'));
    timingCard.appendChild(makeSeg([
      { v: 3, t: '3 天' },
      { v: 7, t: '7 天' },
      { v: 14, t: '14 天' }
    ], sm.relayDays, 'ntf-relay', function (v) {
      writeSmart({ relayDays: Number(v) });
    }));

    var dupHead = el('<div class="ntf-head" style="margin-top:16px"><span class="field-label" style="margin:0">减少重复</span></div>');
    var clearSkipBtn = el('<button class="chip-btn" type="button">重置已跳过</button>');
    clearSkipBtn.addEventListener('click', function () {
      if (reminders && reminders.clearSkipLedger) { reminders.clearSkipLedger(); }
      else if (reminders && reminders.clearLedger) { reminders.clearLedger(); }
      if (reminders && reminders.sync) { reminders.sync(true); }
      AR.UI.toast('已重置跳过记录');
    });
    dupHead.appendChild(clearSkipBtn);
    timingCard.appendChild(dupHead);

    timingCard.appendChild(rowSwitch('同教室连堂只响一次', '连续两节同教室不重复提醒', sm.mergeConsec !== false, function (v) {
      writeSmart({ mergeConsec: v });
    }));
    timingCard.appendChild(el('<p class="muted" style="margin:8px 0 6px;font-size:12px">相近提醒合并</p>'));
    timingCard.appendChild(makeSeg([
      { v: 0, t: '关' },
      { v: 15, t: '15 分' },
      { v: 30, t: '30 分' }
    ], sm.mergeWinMin, 'ntf-mergew', function (v) {
      writeSmart({ mergeWinMin: Number(v) });
    }));
    if (aiAvailable) {
      timingCard.appendChild(el('<p class="muted" style="margin:8px 0 6px;font-size:12px">避免重复措辞</p>'));
      timingCard.appendChild(makeSeg([
        { v: 0, t: '关' },
        { v: 5, t: '记 5 条' },
        { v: 10, t: '记 10 条' }
      ], sm.antiRepeatKeep, 'ntf-antirep', function (v) {
        writeSmart({ antiRepeatKeep: Number(v) });
      }));
    }

    timingCard.appendChild(el('<div class="field-label" style="margin-top:16px">默认提前</div>'));
    timingCard.appendChild(slider('提前分钟', 5, 60, n.defaultOffset || 15, ' 分', function (v) {
      n.defaultOffset = v;
      AR.Store.save();
      if (reminders && reminders.sync) { reminders.sync(); }
    }));
    box.appendChild(timingCard);

    /* ── 卡片 3：提醒内容与每日定时 ── */
    var dailyCard = el('<div class="ntf-card"></div>');
    dailyCard.appendChild(el('<div class="ntf-head"><span class="ntf-card-title">提醒内容与每日定时</span></div>'));

    dailyCard.appendChild(el('<div class="field-label" style="margin-top:12px">提醒内容</div>'));
    var scRow = el('<div class="row gap wrap" style="margin-top:4px"></div>');
    var scOpts = [
      { k: 'scopeClass', t: '课程' },
      { k: 'scopeEvent', t: '日程和考试' },
      { k: 'scopeHw', t: '作业' },
      { k: 'scopeTask', t: '任务' }
    ];
    for (var sci = 0; sci < scOpts.length; sci++) {
      (function (so) {
        var b = el('<button class="chip-btn' + (sm[so.k] !== false ? ' active' : '') + '" type="button">' + esc(so.t) + '</button>');
        b.addEventListener('click', function () {
          var next = !(sm[so.k] !== false);
          b.classList.toggle('active', next);
          var patch = {}; patch[so.k] = next;
          writeSmart(patch);
        });
        scRow.appendChild(b);
      })(scOpts[sci]);
    }
    dailyCard.appendChild(scRow);

    var times = dl.times;
    dailyCard.appendChild(rowSwitch('每日提醒', '在固定时间点汇总今天待办', dl.enabled, function (v) {
      writeDaily({ enabled: v });
    }));
    for (var ti = 0; ti < times.length; ti++) {
      (function (hm) {
        var row = el('<div class="row gap" style="align-items:center;justify-content:space-between;padding:4px 0">'
          + '<span style="font-variant-numeric:tabular-nums">' + esc(hm) + '</span></div>');
        var del = el('<button class="chip-btn" type="button" title="删掉这个时间点">×</button>');
        del.disabled = times.length <= 1;
        del.addEventListener('click', function () {
          var left = [];
          for (var k = 0; k < times.length; k++) { if (times[k] !== hm) { left.push(times[k]); } }
          writeDaily({ times: reminders ? reminders.normTimes(left) : left });
          renderSettings();
        });
        row.appendChild(del);
        dailyCard.appendChild(row);
      })(times[ti]);
    }
    if (times.length < maxTimes) {
      var addRow = el('<div class="row gap" style="align-items:center;flex-wrap:nowrap;margin-top:6px"></div>');
      var addInput = el('<input class="input" type="time" style="width:auto;flex:1 1 auto;min-width:0">');
      var addBtn = el('<button class="btn sm" type="button">＋ 添加时间</button>');
      addRow.appendChild(addInput);
      addRow.appendChild(addBtn);
      dailyCard.appendChild(addRow);
      addBtn.addEventListener('click', function () {
        var raw = String(addInput.value || '').trim();
        var m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw);
        if (!m) { AR.UI.toast('先选一个时间'); return; }
        raw = m[1] + ':' + m[2];
        var next = reminders ? reminders.normTimes(times.concat([raw])) : times.concat([raw]);
        if (next.length === times.length) { AR.UI.toast('这个时间点已经有了'); return; }
        writeDaily({ times: next });
        renderSettings();
      });
    }

    dailyCard.appendChild(el('<div class="field-label" style="margin-top:12px">通知形式</div>'));
    dailyCard.appendChild(makeSeg([
      { v: 'summary', t: '汇总一条' },
      { v: 'byType', t: '按类型分条' },
      { v: 'each', t: '每条单独' }
    ], dl.form || 'summary', 'ntf-form', function (v) {
      writeDaily({ form: v });
    }));

    dailyCard.appendChild(rowSwitch('没有计划的任务也通知', '随手记类任务默认不进通知', dl.includeUnplanned, function (v) {
      writeDaily({ includeUnplanned: v });
    }));
    dailyCard.appendChild(rowSwitch('全部完成就不提醒', '今天做完了就不再打扰', dl.skipWhenDone, function (v) {
      writeDaily({ skipWhenDone: v });
    }));
    dailyCard.appendChild(rowSwitch('只在周一到周五', '周末不发每日汇总', dl.weekdaysOnly, function (v) {
      writeDaily({ weekdaysOnly: v });
    }));
    box.appendChild(dailyCard);

    /* ── 卡片 4：单独设置（仅在存在覆盖项时展示） ── */
    var ov = AR.Store.notifOverrides ? AR.Store.notifOverrides() : {};
    var ovRows = [];
    var cMap = ov.courses || {}, eMap = ov.events || {};
    var ck, ek;
    for (ck in cMap) {
      if (Object.prototype.hasOwnProperty.call(cMap, ck)) {
        var cObj = AR.Store.courseById ? AR.Store.courseById(ck) : null;
        if (cObj) {
          ovRows.push({ kind: 'courses', id: ck, name: cObj.name || '课程', label: cMap[ck].leadMin < 0 ? '静音' : ('提前 ' + cMap[ck].leadMin + ' 分') });
        }
      }
    }
    for (ek in eMap) {
      if (Object.prototype.hasOwnProperty.call(eMap, ek)) {
        var evList = (S && S.events) || [];
        var eObj = null;
        for (var ei2 = 0; ei2 < evList.length; ei2++) { if (evList[ei2].id === ek) { eObj = evList[ei2]; break; } }
        if (eObj) {
          ovRows.push({ kind: 'events', id: ek, name: eObj.title || '日程', label: eMap[ek].leadMin < 0 ? '静音' : ('提前 ' + eMap[ek].leadMin + ' 分') });
        }
      }
    }
    if (ovRows.length) {
      var ovCard = el('<div class="ntf-card"></div>');
      ovCard.appendChild(el('<div class="ntf-head"><span class="ntf-card-title">单独设置</span></div>'));
      for (var oi = 0; oi < ovRows.length; oi++) {
        (function (rec) {
          var orow = el('<div class="row gap" style="align-items:center;justify-content:space-between;padding:6px 0">'
            + '<span style="font-size:13px">' + esc(rec.name) + ' · <span class="muted">' + esc(rec.label) + '</span></span>'
            + '<button class="chip-btn" type="button">恢复默认</button></div>');
          orow.querySelector('button').addEventListener('click', function () {
            var o2 = AR.Store.notifOverrides();
            if (o2 && o2[rec.kind]) { delete o2[rec.kind][rec.id]; }
            AR.Store.save(true);
            if (reminders && reminders.sync) { reminders.sync(); }
            orow.remove();
            if (!ovCard.querySelectorAll('.row').length) { ovCard.remove(); }
          });
          ovCard.appendChild(orow);
        })(ovRows[oi]);
      }
      box.appendChild(ovCard);
    }

    if (AR.Pickers && AR.Pickers.enhance) {
      try { AR.Pickers.enhance(box); } catch (ePk) { }
    }
    if (AR.UI && AR.UI.syncSegments) {
      setTimeout(function () { try { AR.UI.syncSegments(box); } catch (eSg) { } }, 0);
    }

    return panel('更多设置', box, 'notify-more');
  }

  /* ── v0.5.2：通知自检 / 后台保护 ─────────────────────────── */
  function notifDiagBlock(host) {
    var box = host;
    if (box && !box.id) { box.id = 'notifDiagAnchor'; }
    var platform = 'web';
    try { platform = AR.Bridge.platform() || 'web'; } catch (e) { platform = 'web'; }

    function toastSafe(msg) {
      try { if (AR.UI && AR.UI.toast) { AR.UI.toast(msg); } } catch (e) { }
    }

    function errText(e) {
      if (!e) { return '未知错误'; }
      if (typeof e === 'string') { return e; }
      if (e.message) { return String(e.message); }
      return '系统没有响应';
    }

    /**
     * 统一收口 Bridge 的 Promise：成功 / 失败各一个回调，链尾再兜一次 catch。
     * 老宿主上方法可能不存在或同步抛错，所以 invoke 本身也包在 try 里。
     */
    function runBridge(invoke, onOk, onFail) {
      var p = null;
      try { p = invoke(); } catch (e) {
        if (onFail) { try { onFail(e); } catch (ignore) { } }
        return;
      }
      if (!p || typeof p.then !== 'function') {
        if (onOk) { try { onOk(p); } catch (ignore2) { } }
        return;
      }
      p.then(function (v) {
        if (onOk) { try { onOk(v); } catch (ignore3) { } }
      }, function (e) {
        if (onFail) { try { onFail(e); } catch (ignore4) { } }
      }).catch(function () { });
    }

    function actionBtn(label, onTap) {
      var b = el('<button class="btn" type="button">' + esc(label) + '</button>');
      b.addEventListener('click', function () {
        try { onTap(); } catch (e) { toastSafe('操作失败：' + errText(e)); }
      });
      return b;
    }

    function openSystem(invoke, name) {
      runBridge(invoke, function (r) {
        if (r === 'unsupported') { toastSafe('当前平台不支持「' + name + '」'); }
      }, function (e) {
        toastSafe('打开' + name + '失败：' + errText(e));
      });
    }

    function p2(n) { return n < 10 ? '0' + n : String(n); }
    function fmtNext(ms) {
      var n = Number(ms);
      if (!n || !isFinite(n)) { return '—'; }
      var d = new Date(n);
      if (!isFinite(d.getTime())) { return '—'; }
      return p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' '
        + p2(d.getHours()) + ':' + p2(d.getMinutes());
    }

    function localBuildInfo() {
      var info = { count: 0, next: 0 };
      try {
        var list = (AR.Reminders && AR.Reminders.build) ? AR.Reminders.build() : [];
        if (list && typeof list.length === 'number') {
          info.count = list.length;
          for (var i = 0; i < list.length; i++) {
            var at = Number(list[i] && list[i].atMs);
            if (isFinite(at) && at > 0 && (!info.next || at < info.next)) { info.next = at; }
          }
        }
      } catch (e) { }
      return info;
    }

    function boolOf(v) {
      if (v === true || v === 1 || v === '1' || v === 'true') { return true; }
      if (v === false || v === 0 || v === '0' || v === 'false') { return false; }
      return null;
    }

    function diagRow(label, desc) {
      var row = el('<div class="setting-row"><div class="setting-text">'
        + '<div class="t">' + esc(label) + '</div>'
        + '<div class="d">' + esc(desc) + '</div></div>'
        + '<span class="tag">读取中…</span></div>');
      return { node: row, tag: row.querySelector('.tag'), desc: row.querySelector('.d') };
    }

    function setTag(tagEl, text, kind) {
      tagEl.textContent = text;
      tagEl.className = 'tag' + (kind ? ' ' + kind : '');
    }

    function unknownStatus(row, label) {
      setTag(row.tag, '未知', 'warn');
      row.desc.textContent = '没有读到' + label + '状态，请到系统设置里确认';
    }

    box.appendChild(el('<div class="field-label" style="margin-top:18px">通知自检</div>'));
    if (platform !== 'android' && platform !== 'macos') {
      box.appendChild(el('<p class="muted">'
        + (platform === 'windows' ? '通知自检仅 Android / macOS 可用' : '仅原生端可用') + '</p>'));
    } else {
      var isMac = (platform === 'macos');
      var summaryEl = el('<p class="muted">已排 … 条提醒 · 下次 读取中…</p>');
      box.appendChild(summaryEl);
      var pipeEl = el('<p class="muted" id="notifPipe"></p>');
      box.appendChild(pipeEl);

      var notifRow = diagRow('通知权限', '读取中…');
      var exactRow = isMac ? null : diagRow('精确闹钟', '读取中…');
      var batteryRow = isMac ? null : diagRow('电池优化', '读取中…');
      box.appendChild(notifRow.node);
      if (exactRow) { box.appendChild(exactRow.node); }
      if (batteryRow) { box.appendChild(batteryRow.node); }

      var setSummary = function (count, next) {
        var n = Number(count);
        if (!isFinite(n) || n < 0) { n = 0; }
        summaryEl.textContent = '已排 ' + Math.round(n) + ' 条提醒 · 下次 ' + fmtNext(next);
      };

      var applyDiagnostics = function (raw) {
        var d = null;
        if (raw) {
          if (typeof raw === 'string') {
            try { d = JSON.parse(raw); } catch (e) { d = null; }
          } else if (typeof raw === 'object') {
            d = raw;
          }
        }
        if (!d) {
          var fb0 = localBuildInfo();
          setSummary(fb0.count, fb0.next);
          unknownStatus(notifRow, '通知权限');
          if (exactRow) { unknownStatus(exactRow, '精确闹钟'); }
          if (batteryRow) { unknownStatus(batteryRow, '电池优化'); }
          return;
        }

        var count = d.scheduledCount;
        var next = d.nextAtMs;
        var hasCount = (count !== null && count !== undefined && count !== '' && isFinite(Number(count)));
        var hasNext = (next !== null && next !== undefined && next !== '' && isFinite(Number(next)));
        if (!hasCount || !hasNext) {
          var fb = localBuildInfo();
          if (!hasCount) { count = fb.count; }
          if (!hasNext) { next = fb.next; }
        }
        setSummary(count, next);
        /* v0.5.1b：排程链路的三个数字——定位「闹钟到底排没排上」 */
        try {
          var pcRaw = Number(d.pendingCount);
          var lr = (AR.Reminders && AR.Reminders.lastResult) ? AR.Reminders.lastResult() : null;
          var pipe = box.querySelector('#notifPipe') || pipeEl;
          var txt = (isMac ? '系统通知队列待触发 ' : 'AlarmManager 实际待触发 ')
            + (isFinite(pcRaw) ? pcRaw : '?') + ' 条';
          if (lr && lr.size >= 0) { txt += ' · 按当前设置算出 ' + lr.size + ' 条'; }
          if (lr && lr.result) { txt += ' · 上次排程：' + lr.result; }
          else if (d.lastResult) { txt += ' · 上次排程：' + d.lastResult; }
          pipe.textContent = txt;
        } catch (e) { }

        var notifRaw = (d.notifEnabled !== undefined) ? d.notifEnabled : d.permission;
        var notif = boolOf(notifRaw);
        if (notif === true) {
          setTag(notifRow.tag, '已开启', '');
          notifRow.desc.textContent = '系统通知权限正常';
        } else if (notif === false) {
          setTag(notifRow.tag, '未开启', 'danger');
          notifRow.desc.textContent = isMac
            ? 'macOS 通知权限未开启，点下方「通知设置」在系统设置中允许 Allegro'
            : '通知不会显示，点下方「通知设置」开启';
        } else {
          unknownStatus(notifRow, '通知权限');
        }

        if (exactRow) {
          var exact = boolOf(d.exactAlarm);
          if (exact === true) {
            setTag(exactRow.tag, '已开启', '');
            exactRow.desc.textContent = '可以按设定时间准时提醒';
          } else if (exact === false) {
            setTag(exactRow.tag, '未开启', 'danger');
            exactRow.desc.textContent = '系统会延后提醒';
          } else {
            unknownStatus(exactRow, '精确闹钟');
          }
        }

        if (batteryRow) {
          var batt = boolOf(d.batteryIgnored);
          if (batt === true) {
            setTag(batteryRow.tag, '已加入白名单', '');
            batteryRow.desc.textContent = '后台运行不受电池优化限制';
          } else if (batt === false) {
            setTag(batteryRow.tag, '未加入', 'danger');
            batteryRow.desc.textContent = '可能被后台清理，建议加入白名单';
          } else {
            unknownStatus(batteryRow, '电池优化');
          }
        }
      };

      var sendTestNotify = function () {
        runBridge(function () {
          return AR.Bridge.notifyNow('Allegro 测试通知',
            '如果你看到这条，说明通知权限和渠道都正常');
        }, function (r) {
          if (r === 'unsupported') { toastSafe('当前平台不支持测试通知'); return; }
          if (r !== 'ok') {
            toastSafe('发送失败：' + (r ? String(r) : '系统没有确认'));
            return;
          }
          toastSafe('已发送，看下通知栏');
        }, function (e) {
          toastSafe('发送失败：' + errText(e));
        });
      };

      var sendTestAlarm = function () {
        if (!(AR.Reminders && typeof AR.Reminders.scheduleTestAlarm === 'function')) {
          toastSafe('当前提醒模块不支持独立测试闹钟');
          return;
        }
        runBridge(function () {
          return AR.Reminders.scheduleTestAlarm(10000);
        }, function (r) {
          if (r === 'unsupported') { toastSafe('当前平台不支持闹钟'); return; }
          if (r === 'denied' || (r && String(r).indexOf('permission denied') >= 0)) {
            toastSafe('系统通知权限未开启，请点下方「通知设置」允许 Allegro');
            return;
          }
          if (r !== 'ok') {
            toastSafe('测试闹钟设置失败：' + (r ? String(r) : '系统没有确认'));
            return;
          }
          toastSafe('10 秒后应弹通知（已保留正式闹钟；到点没弹 → 是闹钟权限/后台限制）');
        }, function (e) {
          toastSafe('测试闹钟设置失败：' + errText(e));
        });
      };

      var testRow = el('<div class="row gap wrap"></div>');
      testRow.appendChild(actionBtn('发送测试通知', sendTestNotify));
      testRow.appendChild(actionBtn('10 秒后测试闹钟', sendTestAlarm));
      /* v0.5.1b：闹钟被系统拦掉时的前台保底 —— 手动补发最近 2 分钟到点的提醒 */
      testRow.appendChild(actionBtn('立即检查并补发', function () {
        var hits = -1;
        try { hits = (AR.Reminders && AR.Reminders.tickNow) ? AR.Reminders.tickNow() : -1; } catch (e) { hits = -1; }
        if (hits > 0) { toastSafe('已补发 ' + hits + ' 条到点提醒'); }
        else if (hits === 0) { toastSafe('最近 2 分钟没有到点的提醒'); }
        else { toastSafe('补发检查失败'); }
      }));
      box.appendChild(testRow);

      var jumpRow = el('<div class="row gap wrap"></div>');
      jumpRow.appendChild(actionBtn('通知设置', function () {
        openSystem(function () { return AR.Bridge.openNotificationSettings(); }, '通知设置');
      }));
      if (!isMac) {
        jumpRow.appendChild(actionBtn('精确闹钟', function () {
          openSystem(function () { return AR.Bridge.openExactAlarmSettings(); }, '精确闹钟设置');
        }));
      }
      box.appendChild(jumpRow);

      runBridge(function () { return AR.Bridge.reminderDiagnostics(); }, applyDiagnostics, function () {
        var fb = localBuildInfo();
        setSummary(fb.count, fb.next);
        unknownStatus(notifRow, '通知权限');
        if (exactRow) { unknownStatus(exactRow, '精确闹钟'); }
        if (batteryRow) { unknownStatus(batteryRow, '电池优化'); }
      });
    }

    box.appendChild(el('<div class="field-label" style="margin-top:18px">后台保护</div>'));
    if (platform === 'android') {
      box.appendChild(el('<p class="muted">国产 ROM 常会清理后台，导致闹钟不响。建议：允许自启动 / 允许后台运行 / 关闭电池优化。</p>'));
      var protectRow = el('<div class="row gap wrap"></div>');
      protectRow.appendChild(actionBtn('加入电池优化白名单', function () {
        openSystem(function () { return AR.Bridge.openBatterySettings(); }, '电池优化设置');
      }));
      protectRow.appendChild(actionBtn('应用详情', function () {
        openSystem(function () { return AR.Bridge.openAppDetails(); }, '应用详情');
      }));
      box.appendChild(protectRow);
    } else if (platform === 'macos') {
      box.appendChild(el('<p class="muted">macOS 提醒由系统通知中心（UNUserNotificationCenter）调度，退出 App 后到点仍会正常送达。若未弹窗，请确认「系统设置 → 通知 → Allegro」已开启允许通知，并留意是否处于「专注模式」。</p>'));
    } else if (platform === 'windows') {
      box.appendChild(el('<p class="muted">桌面端提醒依赖托盘常驻保活（关闭窗口默认最小化到系统托盘）。建议开启下方开机自启动，登录后尽早恢复提醒。</p>'));
      var autoTouched = false;
      var autoSwitch = rowSwitch('开机时自动启动',
        '登录 Windows 后自动打开 Allegro，让提醒服务尽早恢复', false, function (v) {
          autoTouched = true;
          runBridge(function () { return AR.Bridge.setAutostart(v); }, function (r) {
            if (r === false) {
              if (autoInput.checked === v) { autoInput.checked = !v; }
              toastSafe('设置失败（可能被系统策略拦截）');
              return;
            }
            toastSafe('已设置');
          }, function () {
            if (autoInput.checked === v) { autoInput.checked = !v; }
            toastSafe('设置失败（可能被系统策略拦截）');
          });
        });
      var autoInput = autoSwitch.querySelector('input');
      box.appendChild(autoSwitch);
      runBridge(function () { return AR.Bridge.getAutostart(); }, function (v) {
        if (autoTouched) { return; }
        autoInput.checked = (v === true || v === 1 || v === 'true');
      }, function () {
        if (!autoTouched) { autoInput.checked = false; }
      });
    } else {
      box.appendChild(el('<p class="muted">仅原生端可用</p>'));
    }
    return host;
  }

  /* 5 · 导入与本地备份 */
  function panelSync() {
    var box = el('<div></div>');
    box.appendChild(el('<p class="muted">导出一份配置文件，在另一台设备上导入即可同步。App 会在合并前给出预览，'
      + '冲突逐条确认，并在应用前自动保留一份备份。</p>'));
    var row = el('<div class="row gap" style="flex-wrap:wrap"><button class="btn primary" type="button" id="stOpenImport">打开导入页</button>'
      + '<button class="btn" type="button" id="stExport">导出备份</button>'
      + '<button class="btn" type="button" id="stWechat">导出到微信</button>'
      + '<button class="btn" type="button" id="stImport">导入配置文件</button>'
      + '<button class="btn" type="button" id="stFromExports">从导出目录导入</button>'
      + '<button class="btn" type="button" id="stCopy">复制配置文本</button></div>');
    box.appendChild(row);
    row.querySelector('#stOpenImport').addEventListener('click', function () {
      AR.Bridge.haptic('light', row.querySelector('#stOpenImport'));
      AR.UI.show('import');
    });
    row.querySelector('#stExport').addEventListener('click', function () {
      AR.UI.show('import');
      setTimeout(function () { document.querySelector('[data-tab="json"]').click(); $('btnExportJson').click(); }, 120);
    });
    row.querySelector('#stImport').addEventListener('click', function () {
      AR.UI.show('import');
      setTimeout(function () { document.querySelector('[data-tab="json"]').click(); $('btnImportJson').click(); }, 120);
    });
    row.querySelector('#stWechat').addEventListener('click', function () {
      AR.ConfigIO.exportToApp(row.querySelector('#stWechat'));
    });
    row.querySelector('#stFromExports').addEventListener('click', function () {
      AR.UI.show('import');
      setTimeout(function () { document.querySelector('[data-tab="json"]').click(); AR.ConfigIO.openFromExports(); }, 140);
    });
    var stCopyBtn = row.querySelector('#stCopy');
    stCopyBtn.addEventListener('click', function () {
      AR.ConfigIO.copyText(stCopyBtn);
      if (AR.UI.copyFeedback) { AR.UI.copyFeedback(stCopyBtn); }
    });
    box.appendChild(el('<p class="muted">上次导出：' + (S.exportedAt ? esc(S.exportedAt.replace('T', ' ').slice(0, 16)) : '还没导出过')
      + ' · 提示词版本 ' + esc(AR.Prompt.version) + '</p>'));
    return panel('导入与本地备份', box, 'sync');
  }

  /* 5b · 云同步（端到端加密：服务端只见密文） */
  function panelCloudSync() {
    var box = el('<div></div>');
    var synced = !!(AR.Sync && AR.Sync.isConfigured && AR.Sync.isConfigured());
    var cfg = (AR.Sync && AR.Sync.config) ? AR.Sync.config() : { baseUrl: '', token: '', hasPass: false, autoMode: 'open', autoMin: 5, rememberPass: true, silent: false, scope: 'all' };
    var st = (AR.Sync && AR.Sync.status) ? AR.Sync.status() : {};

    function fmtTime(ms) {
      if (!ms) { return '还没同步过'; }
      var d = new Date(ms);
      function p2(n) { return n < 10 ? '0' + n : String(n); }
      return (d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
    }
    function fmtSize(n) {
      if (!n) { return '0 B'; }
      return n > 1024 ? (Math.round(n / 1024) + ' KB') : (n + ' B');
    }
    var SYNC_SVG_IDLE = '<svg class="sync-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 01-8.5 3.5M3 8a5 5 0 018.5-3.5M11.6 1.8V4.6H8.8M4.4 14.2v-2.8h2.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    var SYNC_SVG_SPIN = '<svg class="sync-ico sync-ico-spin" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 11-1.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
    var SYNC_SVG_DONE = '<svg class="sync-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5L6.5 11.5L12.5 4.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    function makeProgBtn(cls, label) {
      return el('<button class="btn ' + (cls || '') + ' sync-prog-btn" type="button">'
        + '<span class="sync-prog-fill"></span>'
        + '<span class="sync-prog-label">' + SYNC_SVG_IDLE + '<span>' + esc(label) + '</span></span></button>');
    }
    function setBtnProg(btn, pct, text, state) {
      if (!btn) { return; }
      btn.classList.toggle('is-syncing', state === 'spin');
      btn.classList.toggle('is-done', state === 'done');
      var f = btn.querySelector('.sync-prog-fill');
      var l = btn.querySelector('.sync-prog-label');
      if (f) { f.style.width = Math.max(0, Math.min(100, Number(pct) || 0)) + '%'; }
      if (l && text != null) {
        var ico = state === 'spin' ? SYNC_SVG_SPIN : (state === 'done' ? SYNC_SVG_DONE : SYNC_SVG_IDLE);
        l.innerHTML = ico + '<span>' + esc(text) + '</span>';
      }
    }
    /** 统一处理一次同步的返回/异常 */
    function runSync(btn, kind, extraOpts) {
      if (!AR.Sync) { AR.UI.toast('同步模块没加载'); return; }
      var origSpan = btn && btn.querySelector('.sync-prog-label span');
      var origLabel = origSpan ? origSpan.textContent : (btn ? btn.textContent : '');
      if (btn) { btn.disabled = true; setBtnProg(btn, 10, '准备同步…', 'spin'); }
      var onProg = function (pct, txt) { setBtnProg(btn, pct, txt || '同步中…', 'spin'); };
      var p;
      if (kind === 'pullOverwrite') {
        p = AR.Sync.pullOverwrite({
          overwriteSettings: !!(extraOpts && extraOpts.overwriteSettings),
          onProgress: onProg
        });
      } else if (kind === 'pull') {
        p = AR.Sync.pullOnly(onProg);
      } else if (kind === 'force') {
        p = AR.Sync.overwriteCloud(onProg);
      } else {
        p = AR.Sync.syncNow(onProg);
      }
      p.then(function (r) {
        setBtnProg(btn, 100, '同步完成', 'done');
        if (kind === 'pullOverwrite' || kind === 'pull') { refreshAll(); }
        setTimeout(function () { renderSettings(); }, 450);
      }).catch(function (e) {
        if (btn) { btn.disabled = false; setBtnProg(btn, 0, origLabel, 'idle'); }
        var code = e && e.code;
        if (code === 'BAD_PASSPHRASE') {
          AR.UI.confirmDanger({
            title: '口令对不上',
            text: '要么口令输错了，要么云端那份数据不是用这个口令加密的。'
              + '如果你确定口令没错（比如云端是别的设备用旧口令传的），可以用本机数据覆盖云端，云端旧数据会被替换。',
            okLabel: '用本机覆盖云端',
            onOk: function () { runSync(null, 'force'); }
          });
          return;
        }
        if (code === 'UNAUTHORIZED') { AR.UI.toast('令牌不对或已失效，请点下方「修改连接配置」更新'); }
        else if (code === 'TOO_LARGE') { AR.UI.toast('数据太大，服务器拒收'); }
        else if (code === 'NETWORK') { AR.UI.toast('网络不通，稍后再试（本地数据不受影响）'); }
        else { AR.UI.toast((e && e.message) ? e.message : '同步失败'); }
      });
    }

    /** 自动同步（未连接时也能先选，连接后生效） */
    function appendAutoSync() {
      box.appendChild(el('<div class="field"><label class="field-label">自动同步</label></div>'));
      /**
       * v0.5.0：从下拉框改成一排直接可见的按钮。
       * 以前是 <select>，选项藏在弹出的列表里，很多人（包括我自己验收时）根本不知道
       * 还有「每次改动后同步」这一档 —— 设置项不该需要点开才发现。
       */
      var MODES = [
        { v: 'off', t: '关闭' },
        { v: 'every', t: '每次改动后' },
        { v: 'open', t: '每次打开' },
        { v: 'min', t: '定时' }
      ];
      var cur = cfg.autoMode || 'open';
      var modeRow = el('<div class="row gap wrap"></div>');
      var minHost = el('<div id="syMinHost"></div>');
      function renderMinHost() {
        minHost.innerHTML = '';
        if (cur !== 'min') { return; }
        var minRow = el('<div class="row gap wrap"></div>');
        var mins = [5, 10, 15, 30];
        for (var mi2 = 0; mi2 < mins.length; mi2++) {
          (function (mm) {
            var mb = el('<button class="chip-btn' + (Number(cfg.autoMin) === mm ? ' active' : '') + '" type="button">每 ' + mm + ' 分钟</button>');
            mb.addEventListener('click', function () {
              AR.Sync.setConfig({ autoMin: mm });
              cfg.autoMin = mm;
              var btns = minRow.querySelectorAll('.chip-btn');
              for (var bi = 0; bi < btns.length; bi++) {
                btns[bi].classList.toggle('active', btns[bi] === mb);
              }
            });
            minRow.appendChild(mb);
          })(mins[mi2]);
        }
        minHost.appendChild(minRow);
      }
      for (var mi = 0; mi < MODES.length; mi++) {
        (function (m) {
          var b = el('<button class="chip-btn' + (cur === m.v ? ' active' : '') + '" type="button">' + esc(m.t) + '</button>');
          b.addEventListener('click', function () {
            AR.Sync.setConfig({ autoMode: m.v });
            cfg.autoMode = m.v;
            cur = m.v;
            var btns = modeRow.querySelectorAll('.chip-btn');
            for (var bi = 0; bi < btns.length; bi++) {
              btns[bi].classList.toggle('active', btns[bi] === b);
            }
            renderMinHost();
            AR.UI.toast('自动同步：' + m.t);
          });
          modeRow.appendChild(b);
        })(MODES[mi]);
      }
      box.appendChild(modeRow);
      box.appendChild(minHost);
      renderMinHost();
    }

    /**
     * 静默同步 + 同步范围（v0.5.1）。
     * 和 appendAutoSync 一样：未连接时也能先选，连接后生效。
     */
    function appendSyncPrefs() {
      box.appendChild(rowSwitch('静默同步', '开启后同步成功不弹提示（失败仍会提示）',
        cfg.silent === true, function (v) {
          AR.Sync.setConfig({ silent: v });
          cfg.silent = v;
        }));
      box.appendChild(el('<div class="field-label" style="margin-top:12px">同步范围</div>'));
      var SCOPES = [
        { v: 'all', t: '全部（含设置）' },
        { v: 'data', t: '仅数据' }
      ];
      var curScope = cfg.scope === 'data' ? 'data' : 'all';
      var scopeRow = el('<div class="row gap wrap"></div>');
      for (var si = 0; si < SCOPES.length; si++) {
        (function (m) {
          var b = el('<button class="chip-btn' + (curScope === m.v ? ' active' : '') + '" type="button">'
            + esc(m.t) + '</button>');
          b.addEventListener('click', function () {
            AR.Sync.setConfig({ scope: m.v });
            cfg.scope = m.v;
            curScope = m.v;
            var btns = scopeRow.querySelectorAll('.chip-btn');
            for (var bi = 0; bi < btns.length; bi++) {
              btns[bi].classList.toggle('active', btns[bi] === b);
            }
          });
          scopeRow.appendChild(b);
        })(SCOPES[si]);
      }
      box.appendChild(scopeRow);
      box.appendChild(el('<p class="muted">仅数据：课表 / 任务 / 作业 / 日程会同步；主题、提醒等设置只留在本机'
        + '（不上传也不下载），改设置不会触发同步。云端已有的那份设置原样保留，不会被本机覆盖。</p>'));

      box.appendChild(el('<div class="field-label" style="margin-top:12px">同步解耦开关</div>'));
      box.appendChild(rowSwitch('课表与配置云同步', '开启后课表/任务/设置改动仅同步配置文件',
        cfg.syncConfigEnabled !== false, function (v) {
          AR.Sync.setConfig({ syncConfigEnabled: v });
          cfg.syncConfigEnabled = v;
        }));
      box.appendChild(rowSwitch('Whisper 日记云同步', '开启后日记/评论改动仅同步日记（不触发配置同步）',
        cfg.syncWhisperEnabled !== false, function (v) {
          AR.Sync.setConfig({ syncWhisperEnabled: v });
          cfg.syncWhisperEnabled = v;
        }));
      box.appendChild(rowSwitch('同步 Whisper 配图（云端压缩）', '设备内始终展示原图；关闭后云同步只传日记文字',
        cfg.syncWhisperMedia !== false, function (v) {
          AR.Sync.setConfig({ syncWhisperMedia: v });
          cfg.syncWhisperMedia = v;
        }));
      if (S.settings.appearance.devMode === true) {
        box.appendChild(rowSwitch('Pocket 文件云同步', '开启后同步文件索引与附件',
          cfg.syncPocketEnabled !== false, function (v) {
            AR.Sync.setConfig({ syncPocketEnabled: v });
            cfg.syncPocketEnabled = v;
          }));
      }
    }
    if (!synced) {
      /* ── 未配置：引导表单 ── */
      box.appendChild(el('<p class="muted">填好这三项就能同步。数据在设备上加密（AES-256-GCM，PBKDF2 310k 轮），'
        + '服务器只存密文 —— 连 Cloudflare 也看不到你的课程名。口令只有你知道，忘了无法找回，'
        + '但本机数据不受影响。</p>'));
      box.appendChild(el('<div class="field"><label class="field-label">服务地址</label>'
        + '<input class="input" id="syUrl" spellcheck="false" autocomplete="off" value="'
        + esc(cfg.baseUrl || '') + '" placeholder="https://你的项目.pages.dev"></div>'));
      box.appendChild(el('<div class="field"><label class="field-label">同步令牌</label>'
        + '<input class="input" id="syToken" spellcheck="false" autocomplete="off" value="'
        + esc(cfg.token || '') + '" placeholder="部署时生成的那串 64 位"></div>'));
      var passField = el('<div class="field"><label class="field-label">加密口令</label>'
        + '<div style="display:flex;gap:8px;align-items:center">'
        + '<input class="input" id="syPass" type="password" autocomplete="off" style="flex:1;min-width:0" placeholder="自己定，不限长度">'
        + '<button class="chip-btn" type="button" id="syPassToggle" aria-label="显示或隐藏加密口令">显示</button>'
        + '</div></div>');
      passField.querySelector('#syPassToggle').addEventListener('click', function (ev) {
        var inp = passField.querySelector('#syPass');
        var btn = ev.currentTarget;
        if (!inp) { return; }
        var show = (inp.type === 'password');
        inp.type = show ? 'text' : 'password';
        btn.textContent = show ? '隐藏' : '显示';
      });
      box.appendChild(passField);
      box.appendChild(rowSwitch('记住口令', '关掉后每次同步都要重新输入（更安全，但更麻烦）',
        cfg.rememberPass !== false, function (v) { AR.Sync.setConfig({ rememberPass: v }); }));

      var connectBtn = el('<button class="btn primary" type="button">连接并同步</button>');
      var bar = el('<div class="row gap"></div>');
      bar.appendChild(connectBtn);
      box.appendChild(bar);
      connectBtn.addEventListener('click', function () {
        var url = (box.querySelector('#syUrl').value || '').trim();
        var tok = (box.querySelector('#syToken').value || '').trim();
        var pass = box.querySelector('#syPass').value || '';
        if (!url || !tok || !pass) { AR.UI.toast('三项都要填'); return; }
        connectBtn.disabled = true;
        connectBtn.textContent = '连接中…';
        var prevCfg = (AR.Sync && AR.Sync.config) ? AR.Sync.config() : null;
        var wroteConfig = false;
        AR.Sync.ping(url).then(function () {
          AR.Sync.setConfig({ baseUrl: url, token: tok, passphrase: pass });
          wroteConfig = true;
          connectBtn.textContent = '同步中…';
          return AR.Sync.syncNow();
        }).then(function (r) {
          AR.UI.toast('已连接 · 云端 rev ' + (r && r.rev ? r.rev : '?'));
          renderSettings();
        }).catch(function (e) {
          if (wroteConfig) {
            AR.Sync.clearConfig(false);
            if (prevCfg && prevCfg.baseUrl) {
              AR.Sync.setConfig({
                baseUrl: prevCfg.baseUrl || '',
                token: prevCfg.token || '',
                autoMode: prevCfg.autoMode,
                autoMin: prevCfg.autoMin,
                rememberPass: prevCfg.rememberPass,
                silent: prevCfg.silent,
                scope: prevCfg.scope
              });
            }
          }
          connectBtn.disabled = false;
          connectBtn.textContent = '连接并同步';
          AR.UI.toast((e && e.message) ? e.message : '连接失败');
        });
      });
      appendAutoSync();
      appendSyncPrefs();
      box.appendChild(el('<p class="muted">口令请自己存进密码管理器。它默认只保存在本机（上面那个开关可以关掉）。</p>'));
      return panel('云同步', box, 'cloud');
    }

    /* ── 已配置：状态 + 动作 ── */
    box.appendChild(el('<p class="muted">' + esc(cfg.baseUrl) + '</p>'));
    var stateRow = el('<div class="row gap wrap"></div>');
    stateRow.appendChild(el('<span class="tag">云端 rev ' + esc(String(st.lastRev || 0)) + '</span>'));
    stateRow.appendChild(el('<span class="tag">上次同步 ' + esc(fmtTime(st.lastSyncAt)) + '</span>'));
    if (st.dirty) { stateRow.appendChild(el('<span class="tag danger">有改动待上传</span>')); }
    if (st.lastConflicts) { stateRow.appendChild(el('<span class="tag danger">上次冲突 ' + esc(String(st.lastConflicts)) + ' 条</span>')); }
    box.appendChild(stateRow);
    var curConflicts = AR.Store.conflictList ? AR.Store.conflictList() : [];
    if (curConflicts.length > 0) {
      var cfAlert = el('<div class="cf-alert-bar">'
        + '<span>当前检测到 <b>' + curConflicts.length + '</b> 项同步冲突或疑似重复记录</span>'
        + '<button class="chip-btn" type="button">前往处理 ›</button></div>');
      cfAlert.querySelector('button').addEventListener('click', function () {
        AR.Bridge.haptic('light', cfAlert);
        openSyncdataSub('conflicts');
      });
      box.appendChild(cfAlert);
    }
    /* 云空间说明：让用户知道「每次 100KB」不会把配额撑爆 */
    var kb = Math.round((Number(st.lastBytes) || 0) / 1024);
    box.appendChild(el('<p class="muted">云端只保留 1 份当前密文 + 最近 20 版历史（更早的自动删除）。'
      + (kb ? ('按现在 ' + kb + ' KB/份算，最多约 ' + Math.max(1, Math.round(kb * 21 / 1024)) + ' MB。') : '')
      + '</p>'));

    appendAutoSync();
    appendSyncPrefs();

    /* 动作按钮（内置进度条 + 配置/日记解耦同步） */
    var row = el('<div class="row gap wrap"></div>');
    var bNow = makeProgBtn('primary', '同步课表配置');
    var bWhNow = makeProgBtn('', '同步 Whisper 日记');
    var bPull = makeProgBtn('', '从云端拉取配置');
    var bHis = el('<button class="btn" type="button">配置回滚…</button>');
    var bWhHis = el('<button class="btn" type="button">日记回滚…</button>');
    row.appendChild(bNow); row.appendChild(bWhNow); row.appendChild(bPull); row.appendChild(bHis); row.appendChild(bWhHis);
    box.appendChild(row);
    bNow.addEventListener('click', function () { runSync(bNow, 'up'); });
    bPull.addEventListener('click', function () {
      var syncScope = (cfg && cfg.scope === 'data') ? 'data' : 'all';
      var body = el('<div class="lt-edit">'
        + '<p class="muted" style="margin-top:0">选择从云端取回配置的方式。操作前都会在本机自动保存一份回滚快照。</p>'
        + '<div class="pull-mode-opt">'
        + '<b>合并拉取（保留本机独有）</b>'
        + '<p class="muted" style="margin:4px 0 0">把云端新增与更新合入本机，本机尚未上传的记录不会被删掉。</p>'
        + '</div>'
        + '<div class="pull-mode-opt is-danger" style="margin-top:10px">'
        + '<b>完全覆盖本机（以云端为准）</b>'
        + '<p class="muted" style="margin:4px 0 8px">用云端当前版本完整替换本机数据，本机独有或未同步的改动将被替换（可在「操作回滚」恢复）。</p>'
        + '<label class="row gap" style="align-items:center;cursor:pointer;font-size:12.5px">'
        + '<input type="checkbox" id="pullOvSettings"' + (syncScope !== 'data' ? ' checked' : '') + '>'
        + '<span>同时覆盖本机设置（主题 / 动效 / 提醒 / 布局等）</span></label>'
        + '</div>'
        + '</div>');
      AR.UI.openModal({
        title: '从云端拉取配置',
        sub: '当前同步范围：' + (syncScope === 'data' ? '仅数据' : '全部（数据 + 设置）'),
        body: body,
        actions: [
          { label: '取消', onClick: function (close) { close(); } },
          {
            label: '完全覆盖本机', kind: 'danger',
            onClick: function (close) {
              var ovChk = body.querySelector('#pullOvSettings');
              var ovSet = !!(ovChk && ovChk.checked);
              close();
              runSync(bPull, 'pullOverwrite', { overwriteSettings: ovSet });
            }
          },
          {
            label: '合并拉取', kind: 'primary',
            onClick: function (close) {
              close();
              runSync(bPull, 'pull');
            }
          }
        ]
      });
    });
    bWhNow.addEventListener('click', function () {
      if (!(AR.Whisper && AR.Whisper.syncNow)) { AR.UI.toast('Whisper 模块未就绪'); return; }
      bWhNow.disabled = true;
      setBtnProg(bWhNow, 10, '准备同步…', 'spin');
      Promise.resolve(AR.Whisper.syncNow(function (pct, txt) {
        setBtnProg(bWhNow, pct, txt || '同步中…', 'spin');
      })).then(function (res) {
        if (res && res.skipped) {
          bWhNow.disabled = false; setBtnProg(bWhNow, 0, '同步 Whisper 日记', 'idle');
          AR.UI.toast('同步未就绪'); return;
        }
        var info = whisperSyncResultMessage(res, 'Whisper 日记同步完成');
        setBtnProg(bWhNow, 100, info.label, 'done');
        AR.UI.toast(info.msg);
        setTimeout(function () { bWhNow.disabled = false; setBtnProg(bWhNow, 0, '同步 Whisper 日记', 'idle'); }, 600);
      }, function (err) {
        bWhNow.disabled = false; setBtnProg(bWhNow, 0, '同步 Whisper 日记', 'idle');
        AR.UI.toast((err && err.message) || 'Whisper 同步失败');
      });
    });

    /* 回滚：就地列出最近版本（配置 & 日记） */
    var hisBox = el('<div></div>');
    box.appendChild(hisBox);
    bHis.addEventListener('click', function () {
      bHis.disabled = true;
      hisBox.innerHTML = '';
      AR.Sync.listHistory(5).then(function (items) {
        bHis.disabled = false;
        if (!items || !items.length) { hisBox.appendChild(el('<p class="muted">云端还没有配置历史版本</p>')); return; }
        hisBox.appendChild(el('<p class="muted">选一个配置版本恢复到本机。恢复前会自动把当前数据备份到本地。</p>'));
        items.forEach(function (it) {
          var line = el('<div class="row gap" style="align-items:center;justify-content:space-between">'
            + '<span>配置 rev ' + esc(String(it.rev)) + ' · ' + esc(fmtSize(it.size)) + '</span></div>');
          var b = el('<button class="btn sm" type="button">恢复</button>');
          line.appendChild(b);
          hisBox.appendChild(line);
          b.addEventListener('click', function () {
            AR.UI.confirmDanger({
              title: '恢复配置到 rev ' + it.rev + '？',
              text: '会把该版本的内容合并回本机。本机独有的记录不会被删除，但同 id 的记录会用该版本的字段覆盖。',
              okLabel: '恢复这个版本',
              onOk: function () {
                var backup = null;
                try {
                  backup = 'allegro.sync.backup.' + Date.now();
                  localStorage.setItem(backup, JSON.stringify(AR.Store.exportPayload()));
                } catch (e) { backup = null; }
                AR.Sync.restoreRev(it.rev).then(function (r) {
                  AR.UI.toast('已恢复 rev ' + it.rev + (r && r.conflicts ? ' · 冲突 ' + r.conflicts + ' 条' : '')
                    + (backup ? ' · 本机已备份' : ''));
                  renderSettings();
                }).catch(function (e) {
                  AR.UI.toast((e && e.message) ? e.message : '恢复失败');
                });
              }
            });
          });
        });
      }).catch(function (e) {
        bHis.disabled = false;
        AR.UI.toast((e && e.message) ? e.message : '读不到历史版本');
      });
    });
    bWhHis.addEventListener('click', function () {
      if (!(AR.Whisper && AR.Whisper.listHistory)) { AR.UI.toast('Whisper 模块未就绪'); return; }
      bWhHis.disabled = true;
      hisBox.innerHTML = '';
      Promise.resolve(AR.Whisper.listHistory(5)).then(function (items) {
        bWhHis.disabled = false;
        if (!items || !items.length) { hisBox.appendChild(el('<p class="muted">云端还没有日记历史版本</p>')); return; }
        hisBox.appendChild(el('<p class="muted">选一个 Whisper 日记快照恢复（恢复前会自动在本机备份当前日记）。</p>'));
        items.forEach(function (it) {
          var line = el('<div class="row gap" style="align-items:center;justify-content:space-between">'
            + '<span>日记 rev ' + esc(String(it.rev)) + ' · ' + esc(fmtSize(it.size)) + '</span></div>');
          var b = el('<button class="btn sm" type="button">恢复</button>');
          line.appendChild(b);
          hisBox.appendChild(line);
          b.addEventListener('click', function () {
            AR.UI.confirmDanger({
              title: '恢复日记到 rev ' + it.rev + '？',
              text: '将把 Whisper 日记恢复为云端 rev ' + it.rev + ' 的快照，恢复前会自动在本机保留一份备份。',
              okLabel: '恢复这个快照',
              onOk: function () {
                Promise.resolve(AR.Whisper.restoreRev(it.rev)).then(function (r) {
                  AR.UI.toast('日记已恢复到 rev ' + it.rev + '（' + ((r && r.entries) || 0) + ' 篇）');
                  renderSettings();
                }).catch(function (e) {
                  AR.UI.toast((e && e.message) ? e.message : '日记恢复失败');
                });
              }
            });
          });
        });
      }).catch(function (e) {
        bWhHis.disabled = false;
        AR.UI.toast((e && e.message) ? e.message : '读不到日记历史版本');
      });
    });

    /* 修改连接配置 / 断开 */
    var editHost = el('<div></div>');
    box.appendChild(editHost);
    var offRow = el('<div class="row gap wrap"></div>');
    var bEditCfg = el('<button class="btn" type="button">修改连接配置</button>');
    var bOff = el('<button class="btn" type="button">断开云同步</button>');
    offRow.appendChild(bEditCfg);
    offRow.appendChild(bOff);
    box.appendChild(offRow);
    bEditCfg.addEventListener('click', function () {
      AR.Bridge.haptic('light', bEditCfg);
      var existingAcc = editHost.querySelector('.ar-acc');
      if (existingAcc) {
        var nextOpen = existingAcc.dataset.open !== '1';
        bEditCfg.textContent = nextOpen ? '收起配置编辑' : '修改连接配置';
        if (AR.UI && AR.UI.animateAccordion) {
          AR.UI.animateAccordion(existingAcc, nextOpen, { reveal: true });
        } else {
          existingAcc.hidden = !nextOpen;
        }
        return;
      }
      bEditCfg.textContent = '收起配置编辑';
      var curCfg = (AR.Sync && AR.Sync.config) ? AR.Sync.config() : cfg;
      var form = el('<div style="margin:10px 0 12px;padding:12px;border-radius:12px;border:1px solid var(--glass-stroke);background:var(--bg-subtle)">'
        + '<div class="field"><label class="field-label">服务地址</label>'
        + '<input class="input" id="syEditUrl" spellcheck="false" autocomplete="off" value="' + esc(curCfg.baseUrl || '') + '" placeholder="https://你的项目.pages.dev"></div>'
        + '<div class="field"><label class="field-label">同步令牌</label>'
        + '<input class="input" id="syEditToken" spellcheck="false" autocomplete="off" value="' + esc(curCfg.token || '') + '" placeholder="部署时生成的那串 64 位"></div>'
        + '<div class="field"><label class="field-label">加密口令（留空保持不变）</label>'
        + '<div style="display:flex;gap:8px;align-items:center">'
        + '<input class="input" id="syEditPass" type="password" autocomplete="off" style="flex:1;min-width:0" placeholder="不改口令请留空">'
        + '<button class="chip-btn" type="button" id="syEditPassToggle" aria-label="显示或隐藏加密口令">显示</button>'
        + '</div></div>'
        + '<div class="row gap"><button class="btn primary" type="button" id="syEditSave">保存并验证</button>'
        + '<button class="btn" type="button" id="syEditCancel">取消</button></div></div>');
      var cfgAcc = (AR.UI && AR.UI.wrapAccordion) ? AR.UI.wrapAccordion(form, false) : form;
      form.querySelector('#syEditPassToggle').addEventListener('click', function (ev) {
        var inp = form.querySelector('#syEditPass');
        var btn = ev.currentTarget;
        if (!inp) { return; }
        var show = (inp.type === 'password');
        inp.type = show ? 'text' : 'password';
        btn.textContent = show ? '隐藏' : '显示';
      });
      form.querySelector('#syEditCancel').addEventListener('click', function () {
        bEditCfg.textContent = '修改连接配置';
        if (AR.UI && AR.UI.animateAccordion && cfgAcc !== form) {
          AR.UI.animateAccordion(cfgAcc, false, { reveal: true });
        } else {
          editHost.innerHTML = '';
        }
      });
      var saveBtn = form.querySelector('#syEditSave');
      saveBtn.addEventListener('click', function () {
        var url = (form.querySelector('#syEditUrl').value || '').trim();
        var tok = (form.querySelector('#syEditToken').value || '').trim();
        var pass = form.querySelector('#syEditPass').value || '';
        if (!url || !tok) { AR.UI.toast('服务地址和同步令牌不能为空'); return; }
        saveBtn.disabled = true;
        saveBtn.textContent = '验证中…';
        AR.Sync.ping(url).then(function () {
          var patch = { baseUrl: url, token: tok };
          if (pass) { patch.passphrase = pass; }
          AR.Sync.setConfig(patch);
          AR.UI.toast('云同步连接配置已更新');
          renderSettings();
        }).catch(function (e) {
          saveBtn.disabled = false;
          saveBtn.textContent = '保存并验证';
          AR.UI.toast((e && e.message) ? ('验证失败：' + e.message) : '服务地址无法连通，未修改原配置');
        });
      });
      editHost.appendChild(cfgAcc);
      if (AR.UI && AR.UI.animateAccordion && cfgAcc !== form) {
        AR.UI.animateAccordion(cfgAcc, true, { reveal: true });
      }
    });
    bOff.addEventListener('click', function () {
      AR.UI.confirmDanger({
        title: '断开云同步？',
        text: '只清除本机保存的服务地址、令牌和口令，云端数据不动，本地课表也不动。下次要用需要重新填。',
        okLabel: '断开',
        onOk: function () {
          AR.Sync.clearConfig();
          AR.UI.toast('已断开');
          renderSettings();
        }
      });
    });
    box.appendChild(el('<p class="muted">同步是「本地优先」：没网、口令错、服务器出错都只影响这次同步，'
      + '本地保存永远照常。加密后服务器只看到密文。</p>'));
    return panel('云同步', box, 'cloud');
  }

  /* 6 · 系统集成 */
  function panelIntegration() {
    var box = el('<div></div>');
    var it = S.settings.integration;
    box.appendChild(el('<div class="field"><label class="field-label">大学名称</label>'
      + '<input class="input" id="uniName" value="' + esc(it.university) + '" placeholder="例如：XX大学"></div>'));
    box.appendChild(el('<div class="field"><label class="field-label">默认校区</label>'
      + '<input class="input" id="uniCampus" value="' + esc(it.campus) + '" placeholder="例如：东校区"></div>'));
    box.appendChild(el('<div class="field"><label class="field-label">所在城市</label>'
      + '<input class="input" id="uniCity" value="' + esc(it.city) + '" placeholder="例如：北京市"></div>'));
    box.appendChild(el('<div class="field-label">导航偏好</div>'));
    box.appendChild(segmented([
      { label: '系统地图', value: 'system' }, { label: '高德', value: 'amap' }, { label: '百度', value: 'baidu' }
    ], it.navApp, function (v) {
      it.navApp = v; AR.Store.save(true);
      AR.Bridge.haptic('medium', $('settingsGrid'));
      renderSettings();
    }));
    box.appendChild(rowSwitch('裁剪教室号', '导航时去掉「305教室」这类细节', it.trimRoom, function (v) {
      it.trimRoom = v; AR.Store.save(true); renderSettings();
    }));
    box.appendChild(rowSwitch('缺大学名时自动补全', '「信息楼305」→「XX大学 信息楼」', it.autoPrependUniversity, function (v) {
      it.autoPrependUniversity = v; AR.Store.save(true); renderSettings();
    }));
    box.appendChild(rowSwitch('线上课程不导航', '腾讯会议 / 钉钉等改为复制信息', it.onlineTreatAsNoNav, function (v) {
      it.onlineTreatAsNoNav = v; AR.Store.save(true); renderSettings();
    }));

    /**
     * 闹钟 / 系统日历的提前量。默认 15 分钟：上课前十几分钟响，
     * 才有时间从宿舍走到教室；填 0 就按上课时间本身。
     */
    box.appendChild(el('<p class="muted" style="margin:14px 0 4px">'
      + '用「设置闹钟 / 添加到系统日历」时，按上课时间往前推这么多分钟写入：</p>'));
    box.appendChild(slider('提前', 0, 30, it.earlyMinutes != null ? Number(it.earlyMinutes) : 15, ' 分钟', function (v) {
      it.earlyMinutes = v;
      AR.Store.save(true);
    }));
    box.appendChild(el('<p class="muted" style="margin:-6px 0 10px">'
      + '例如 8:00 的课、提前 15 分钟 → 闹钟和日历事件都从 <b>7:45</b> 开始，'
      + '日历事件仍然跨到下课时间。</p>'));

    // 实时示例
    var sampleRaw = 'XX大学 信息楼 305教室';
    var nav = AR.Location.navQuery(sampleRaw, S.settings);
    box.appendChild(el('<div class="list-item" style="margin-top:10px"><span class="code-badge">示例</span>'
      + '<span class="msg">' + esc(sampleRaw) + ' → <b>' + esc(nav.trimmed) + '</b></span></div>'));

    var save = el('<div class="row end" style="margin-top:12px"><button class="btn primary" type="button">保存</button></div>');
    save.querySelector('button').addEventListener('click', function () {
      it.university = $('uniName').value;
      it.campus = $('uniCampus').value;
      it.city = $('uniCity').value;
      AR.Store.save(true);
      AR.Bridge.haptic('medium', save);
      renderSettings();
      AR.UI.toast('校园与导航设置已保存');
    });
    box.appendChild(save);
    return panel('校园与导航', box, 'integration');
  }

  /* 7 · 数据与备份 */
  /** 汇总归档条目（日程 / 作业 / 任务 / 待办速记，不包含 Whisper 数据） */
  function collectArchiveData() {
    var evs = (AR.Store.archivedEvents ? AR.Store.archivedEvents() : []).slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    });
    var hwRaw = AR.Store.taskRaw ? AR.Store.taskRaw() : (S.tasks || []);
    var hws = [];
    for (var i = 0; i < hwRaw.length; i++) {
      if (hwRaw[i] && hwRaw[i].done && !hwRaw[i].deletedAt) { hws.push(hwRaw[i]); }
    }
    hws.sort(function (a, b) {
      return String(b.doneAt || b.updatedAt || b.date || '').localeCompare(String(a.doneAt || a.updatedAt || a.date || ''));
    });
    var t2Raw = S.tasks2 || [];
    var t2s = [];
    for (var j = 0; j < t2Raw.length; j++) {
      if (t2Raw[j] && t2Raw[j].archived && !t2Raw[j].deletedAt) { t2s.push(t2Raw[j]); }
    }
    t2s.sort(function (a, b) {
      return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
    });
    var qtRaw = AR.Store.quickTodoRaw ? AR.Store.quickTodoRaw() : (S.quickTodos || []);
    var qts = [];
    for (var k = 0; k < qtRaw.length; k++) {
      if (qtRaw[k] && qtRaw[k].done && !qtRaw[k].deletedAt) { qts.push(qtRaw[k]); }
    }
    qts.sort(function (a, b) {
      return String(b.updatedAt || b.at || '').localeCompare(String(a.updatedAt || a.at || ''));
    });
    return {
      events: evs,
      homework: hws,
      tasks: t2s,
      todos: qts,
      total: evs.length + hws.length + t2s.length + qts.length
    };
  }

  /** 数据与同步外层精简入口：归档 + 回收站分别进独立二级页 */
  function panelArchiveTrashEntry() {
    var box = el('<div class="sd-entry-list"></div>');
    var arc = collectArchiveData();
    var arcSub = arc.total
      ? ('共 ' + arc.total + ' 项 · 日程 ' + arc.events.length + ' · 作业 ' + arc.homework.length
        + ' · 任务 ' + arc.tasks.length + ' · 速记 ' + arc.todos.length)
      : '暂无归档条目（日程 / 作业 / 任务 / 速记）';
    var arcBtn = el('<button class="sd-entry-btn" type="button">'
      + '<span class="sd-entry-ico" aria-hidden="true"><svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5" rx="1"/><line x1="10" y1="12" x2="14" y2="12"/></svg></span>'
      + '<span class="sd-entry-main"><b>归档文件夹</b><i>' + esc(arcSub) + '</i></span>'
      + '<span class="sd-entry-cnt">' + arc.total + '</span>'
      + '<span class="set-cat-go">›</span></button>');
    arcBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', arcBtn);
      openSyncdataSub('archive');
    });
    box.appendChild(arcBtn);

    if (AR.Store.pruneTrash) { AR.Store.pruneTrash(); }
    var trList = AR.Store.trashList ? AR.Store.trashList() : [];
    var keepDays = (S.settings && S.settings.trash && S.settings.trash.keepDays != null) ? Number(S.settings.trash.keepDays) : 90;
    var trSub = (trList.length ? ('共 ' + trList.length + ' 项待恢复') : '回收站是空的')
      + ' · ' + (keepDays ? ('超过 ' + keepDays + ' 天自动清理') : '手动清理');
    var trBtn = el('<button class="sd-entry-btn" type="button">'
      + '<span class="sd-entry-ico" aria-hidden="true"><svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg></span>'
      + '<span class="sd-entry-main"><b>回收站</b><i>' + esc(trSub) + '</i></span>'
      + '<span class="sd-entry-cnt">' + trList.length + '</span>'
      + '<span class="set-cat-go">›</span></button>');
    trBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', trBtn);
      openSyncdataSub('trash');
    });
    box.appendChild(trBtn);

    var cfList = AR.Store.conflictList ? AR.Store.conflictList() : [];
    var schedCf = (AR.Schedule && AR.Schedule.conflicts) ? AR.Schedule.conflicts({ allSemesters: true }) : [];
    var totalCf = cfList.length + schedCf.length;
    var cfPolicy = AR.Store.conflictPolicy ? AR.Store.conflictPolicy() : 'keepBoth';
    var cfPolText = cfPolicy === 'preferLocal' ? '本机优先' : (cfPolicy === 'preferRemote' ? '云端优先' : '保留副本（默认）');
    var cfSub;
    if (schedCf.length && cfList.length) {
      cfSub = '课表时间冲突 ' + schedCf.length + ' 处 · 同步冲突 ' + cfList.length + ' 项';
    } else if (schedCf.length) {
      cfSub = '课表时间冲突 ' + schedCf.length + ' 处 · 同步策略：' + cfPolText;
    } else {
      cfSub = (cfList.length ? ('待处理 ' + cfList.length + ' 项冲突/重复 · 策略：') : '无待处理冲突 · 策略：') + cfPolText;
    }
    var cfBtn = el('<button class="sd-entry-btn" type="button">'
      + '<span class="sd-entry-ico" aria-hidden="true"><svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7A2.5 2.5 0 0 0 8.5 18H13"/><path d="M18 15.5v-7A2.5 2.5 0 0 0 15.5 6H11"/></svg></span>'
      + '<span class="sd-entry-main"><b>冲突项管理</b><i>' + esc(cfSub) + '</i></span>'
      + '<span class="sd-entry-cnt' + (totalCf ? ' is-warn' : '') + '">' + totalCf + '</span>'
      + '<span class="set-cat-go">›</span></button>');
    cfBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', cfBtn);
      openSyncdataSub('conflicts');
    });
    box.appendChild(cfBtn);

    var semListSd = AR.Store.semesterList ? AR.Store.semesterList() : [];
    var curSemCm = AR.Store.currentSemester ? AR.Store.currentSemester() : null;
    var semEntryBtn = el('<button class="sd-entry-btn" type="button">'
      + '<span class="sd-entry-ico" aria-hidden="true">' + setIconSvg('course') + '</span>'
      + '<span class="sd-entry-main"><b>学期管理</b><i>当前：' + esc((curSemCm && curSemCm.name) || '未设置')
      + ' · 切换 / 新建 / 复制 / 编辑 / 删除</i></span>'
      + '<span class="sd-entry-cnt">' + semListSd.length + '</span>'
      + '<span class="set-cat-go">›</span></button>');
    semEntryBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', semEntryBtn);
      openSyncdataSub('semesters');
    });
    box.appendChild(semEntryBtn);

    var cmList = (AR.Store.courseList ? AR.Store.courseList() : []).filter(function (c) {
      return !curSemCm || !c.semesterId || c.semesterId === curSemCm.id;
    });
    var cmEntryBtn = el('<button class="sd-entry-btn" type="button">'
      + '<span class="sd-entry-ico" aria-hidden="true"><svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></span>'
      + '<span class="sd-entry-main"><b>课程管理</b><i>管理课程、查看与恢复单次调整及已取消课程</i></span>'
      + '<span class="sd-entry-cnt">' + cmList.length + '</span>'
      + '<span class="set-cat-go">›</span></button>');
    cmEntryBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', cmEntryBtn);
      openSyncdataSub('courses', null);
    });
    box.appendChild(cmEntryBtn);

    var hisEntryBtn = el('<button class="sd-entry-btn" type="button">'
      + '<span class="sd-entry-ico" aria-hidden="true"><svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3.5 2"/></svg></span>'
      + '<span class="sd-entry-main"><b>操作回滚</b><i>单步撤销或重做任意改动，支持历史快照兜底</i></span>'
      + '<span class="sd-entry-cnt" id="sdHisCnt">…</span>'
      + '<span class="set-cat-go">›</span></button>');
    hisEntryBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', hisEntryBtn);
      openSyncdataSub('history');
    });
    box.appendChild(hisEntryBtn);
    if (AR.History && AR.History.listOps) {
      AR.History.listOps({ limit: 300 }).then(function (arr) {
        var cntEl = box.querySelector('#sdHisCnt');
        if (cntEl) { cntEl.textContent = (arr && arr.length) ? String(arr.length) : '0'; }
      }, function () { });
    } else if (AR.History && AR.History.list) {
      AR.History.list(240).then(function (arr) {
        var cntEl = box.querySelector('#sdHisCnt');
        if (cntEl) { cntEl.textContent = (arr && arr.length) ? String(arr.length) : '0'; }
      }, function () { });
    }
    return panel('数据管理', box, 'archive-trash');
  }

  function fmtLocalDayIso(iso) {
    if (!iso) { return ''; }
    var d = new Date(iso);
    if (!isNaN(d.getTime())) { return U.dateKey(d); }
    return String(iso).slice(0, 10);
  }
  function fmtLocalShortDt(iso) {
    if (!iso) { return ''; }
    var d = new Date(iso);
    if (!isNaN(d.getTime())) {
      return U.pad2(d.getMonth() + 1) + '-' + U.pad2(d.getDate()) + ' ' + U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes());
    }
    return String(iso).slice(5, 16).replace('T', ' ');
  }

  /** 顶栏可滑动分类筛选条（归档 / 回收站共用） */
  function buildCatFilterBar(cats, activeKey, onPick) {
    var kpiWrap = el('<div class="arc-kpis"><span class="arc-kpi-pill" aria-hidden="true"></span></div>');
    var pill = kpiWrap.querySelector('.arc-kpi-pill');
    function syncPill(instant) {
      var activeBtn = kpiWrap.querySelector('.arc-kpi.on');
      if (!activeBtn || !pill) { return; }
      var w = activeBtn.offsetWidth;
      var x = activeBtn.offsetLeft;
      if (!w) { return; }
      if (instant) {
        var prevT = pill.style.transition;
        pill.style.transition = 'none';
        pill.style.width = w + 'px';
        pill.style.transform = 'translate3d(' + x + 'px,0,0)';
        void pill.offsetWidth;
        pill.style.transition = prevT;
      } else {
        pill.style.width = w + 'px';
        pill.style.transform = 'translate3d(' + x + 'px,0,0)';
      }
      if (activeBtn.scrollIntoView) {
        try { activeBtn.scrollIntoView({ behavior: instant ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' }); } catch (e0) { }
      }
    }
    for (var ci = 0; ci < cats.length; ci++) {
      (function (c) {
        var btn = el('<button class="arc-kpi' + (activeKey === c.k ? ' on' : '') + '" data-k="' + esc(c.k) + '" type="button">'
          + '<span class="arc-kpi-n">' + c.count + '</span>'
          + '<span class="arc-kpi-l">' + esc(c.label) + '</span></button>');
        btn.addEventListener('click', function () {
          var prevOn = kpiWrap.querySelector('.arc-kpi.on');
          if (prevOn === btn) { return; }
          if (prevOn) { prevOn.classList.remove('on'); }
          btn.classList.add('on');
          AR.Bridge.haptic('light', btn);
          syncPill(false);
          if (typeof onPick === 'function') { onPick(c.k); }
        });
        kpiWrap.appendChild(btn);
      })(cats[ci]);
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { syncPill(true); });
    } else {
      setTimeout(function () { syncPill(true); }, 20);
    }
    kpiWrap.__syncPill = syncPill;
    return kpiWrap;
  }

  /** 通用可折叠分组头 + 统一手风琴容器 */
  function buildFoldGroup(title, count, dotColor, isSub, openDefault, openMemo, memoKey, innerEl) {
    var open = (openMemo && Object.prototype.hasOwnProperty.call(openMemo, memoKey))
      ? !!openMemo[memoKey]
      : !!openDefault;
    var wrap = document.createElement('div');
    wrap.className = 'cm-group';
    var dotHtml = dotColor
      ? '<span class="cm-arch-dot" style="background:' + esc(dotColor) + '"></span>'
      : '';
    var head = el('<button type="button" class="cm-group-head' + (isSub ? ' cm-group-sub' : '') + '" aria-expanded="' + (open ? 'true' : 'false') + '">'
      + '<span class="cm-group-arrow">▸</span>'
      + dotHtml
      + '<span>' + esc(title) + '</span>'
      + '<span class="hw-n">' + count + '</span></button>');
    var acc = (AR.UI && AR.UI.wrapAccordion) ? AR.UI.wrapAccordion(innerEl, open) : innerEl;
    if (!AR.UI || !AR.UI.wrapAccordion) { acc.hidden = !open; }
    head.addEventListener('click', function () {
      open = !open;
      if (openMemo && memoKey) { openMemo[memoKey] = open; }
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
      AR.Bridge.haptic('light', head);
      if (AR.UI && AR.UI.animateAccordion) { AR.UI.animateAccordion(acc, open); }
      else { acc.hidden = !open; }
    });
    wrap.appendChild(head);
    wrap.appendChild(acc);
    return wrap;
  }

  /** 归档二级页：分类统计 + 顶栏滑块筛选 + 嵌套分类折叠（日程按类型 / 作业按课程，不含 Whisper） */
  function panelArchiveDetail() {
    var box = el('<div></div>');
    var data = collectArchiveData();
    box.appendChild(el('<p class="muted">汇总已归档的日程与任务、已完成的作业与待办速记（不含 Whisper 日记）。点卡片可按分类筛选与折叠查看。</p>'));

    var cats = [
      { k: 'all', label: '全部', count: data.total },
      { k: 'events', label: '日程', count: data.events.length },
      { k: 'homework', label: '作业', count: data.homework.length },
      { k: 'tasks', label: '任务', count: data.tasks.length },
      { k: 'todos', label: '速记', count: data.todos.length }
    ];
    var hasCat = false;
    for (var hc = 0; hc < cats.length; hc++) {
      if (cats[hc].k === archiveFilterCat) { hasCat = true; break; }
    }
    if (!hasCat) { archiveFilterCat = 'all'; }

    var listHost = el('<div class="arc-list-host"></div>');

    function makeArchiveRow(it) {
      var restoreLbl = (it.cat === 'homework' || it.cat === 'todos') ? '标为未完成' : '取消归档';
      var row = el('<div class="cm-line">'
        + '<span class="cm-tag" style="background:' + esc(it.hex) + '">' + esc(it.tag) + '</span>'
        + '<span class="cm-name">' + esc(it.title)
        + (it.sub ? ('<span class="cm-sub">' + esc(it.sub) + '</span>') : '') + '</span>'
        + '<button class="chip-btn arc-restore" type="button">' + restoreLbl + '</button>'
        + '<button class="chip-btn cm-type-act cm-type-del arc-del" type="button" title="移入回收站" aria-label="移入回收站">'
        + '<svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg></button></div>');
      row.querySelector('.arc-restore').addEventListener('click', function () {
        if (it.cat === 'events') {
          var evCopy = Object.assign({}, it.rec, { archived: false });
          AR.Store.saveEvent(evCopy);
          syncRemindersSafe();
        } else if (it.cat === 'homework') {
          AR.Store.setTaskDone(it.rec.id, false);
          syncRemindersSafe();
        } else if (it.cat === 'tasks') {
          AR.Store.todoUpsert({ id: it.rec.id, archived: false });
          syncRemindersSafe();
        } else if (it.cat === 'todos') {
          AR.Store.quickTodoToggle(it.rec.id, false);
        }
        AR.Bridge.haptic('medium', row);
        AR.UI.toast('已恢复：' + it.title);
        refreshAll();
        renderSettings();
      });
      row.querySelector('.arc-del').addEventListener('click', function () {
        AR.UI.confirmDanger({
          title: '移入回收站？', sub: it.title,
          text: '删除后会移入回收站，仍可在回收站里恢复。',
          okLabel: '移入回收站',
          onOk: function () {
            if (it.cat === 'events') { AR.Store.removeEvent(it.rec.id); }
            else if (it.cat === 'homework') { AR.Store.removeTask(it.rec.id); }
            else if (it.cat === 'tasks') { AR.Store.todoRemove(it.rec.id); }
            else if (it.cat === 'todos') { AR.Store.quickTodoRemove(it.rec.id); }
            syncRemindersSafe();
            AR.Bridge.haptic('warn', row);
            AR.UI.toast('已移入回收站：' + it.title);
            refreshAll();
            renderSettings();
          }
        });
      });
      return row;
    }

    function renderArchiveBody(animate) {
      listHost.innerHTML = '';
      var evItems = [];
      for (var ei = 0; ei < data.events.length; ei++) {
        var ev = data.events[ei];
        var et = AR.Store.eventType ? AR.Store.eventType(ev.type) : { key: 'other', label: '日程', hex: '#5B8DEF' };
        evItems.push({
          cat: 'events', tag: et.label || '日程', hex: et.hex || '#5B8DEF',
          typeKey: et.key || (ev.type || 'other'), typeLabel: et.label || '其他',
          title: ev.title || '未命名日程',
          sub: (ev.date || '') + (ev.start ? (' ' + ev.start) : '') + (ev.star ? ' · ★' : ''),
          rec: ev
        });
      }
      var hwItems = [];
      for (var hi = 0; hi < data.homework.length; hi++) {
        var hw = data.homework[hi];
        var crs = hw.courseId && AR.Store.courseById ? AR.Store.courseById(hw.courseId) : null;
        var doneDay = (AR.Store.taskDoneDay && hw.doneAt) ? AR.Store.taskDoneDay(hw) : (hw.doneAt ? fmtLocalDayIso(hw.doneAt) : (hw.date || ''));
        hwItems.push({
          cat: 'homework', tag: '作业', hex: (crs && crs.color) || '#1FA8A0',
          courseKey: crs ? String(crs.id || crs.name) : '_none',
          courseLabel: crs ? crs.name : '未绑定课程',
          title: hw.text || '未命名作业',
          sub: (crs ? (crs.name + ' · ') : '') + (doneDay ? ('完成于 ' + doneDay) : '已完成'),
          rec: hw
        });
      }
      var tkItems = [];
      for (var ti = 0; ti < data.tasks.length; ti++) {
        var tk = data.tasks[ti];
        var totalDone = AR.Store.todoTotal ? AR.Store.todoTotal(tk) : 0;
        tkItems.push({
          cat: 'tasks', tag: '任务', hex: '#7C6EE6',
          title: tk.text || '未命名任务',
          sub: '累计打卡 ' + totalDone + ((tk.goal && tk.goal.unit) ? tk.goal.unit : ' 次'),
          rec: tk
        });
      }
      var qtItems = [];
      for (var qi = 0; qi < data.todos.length; qi++) {
        var qt = data.todos[qi];
        qtItems.push({
          cat: 'todos', tag: '速记', hex: '#D9A22B',
          title: qt.text || '待办速记',
          sub: qt.at ? ('记于 ' + fmtLocalDayIso(qt.at)) : '已完成',
          rec: qt
        });
      }

      var hasAny = (archiveFilterCat === 'all' && data.total > 0)
        || (archiveFilterCat === 'events' && evItems.length > 0)
        || (archiveFilterCat === 'homework' && hwItems.length > 0)
        || (archiveFilterCat === 'tasks' && tkItems.length > 0)
        || (archiveFilterCat === 'todos' && qtItems.length > 0);

      if (!hasAny) {
        listHost.appendChild(el('<p class="muted" style="margin-top:12px">这个分类下还没有归档条目。</p>'));
        if (animate) { listHost.className = 'arc-list-host arc-list-anim'; }
        return;
      }

      var wrap = el('<div class="trash-list"></div>');

      function buildEventsInner(isSub) {
        var boxEv = document.createElement('div');
        var buckets = {}, order = [];
        for (var i = 0; i < evItems.length; i++) {
          var it = evItems[i];
          if (!buckets[it.typeKey]) {
            buckets[it.typeKey] = { label: it.typeLabel, hex: it.hex, list: [] };
            order.push(it.typeKey);
          }
          buckets[it.typeKey].list.push(it);
        }
        if (order.length <= 1) {
          for (var j = 0; j < evItems.length; j++) { boxEv.appendChild(makeArchiveRow(evItems[j])); }
          return boxEv;
        }
        for (var o = 0; o < order.length; o++) {
          var b = buckets[order[o]];
          var subBox = el('<div class="' + (isSub ? 'arc-sub-indent' : '') + '"></div>');
          for (var m = 0; m < b.list.length; m++) { subBox.appendChild(makeArchiveRow(b.list[m])); }
          boxEv.appendChild(buildFoldGroup(b.label, b.list.length, b.hex, isSub, o === 0, archiveOpenMap, 'ev:' + order[o], subBox));
        }
        return boxEv;
      }

      function buildHomeworkInner(isSub) {
        var boxHw = document.createElement('div');
        var buckets = {}, order = [];
        for (var i = 0; i < hwItems.length; i++) {
          var it = hwItems[i];
          if (!buckets[it.courseKey]) {
            buckets[it.courseKey] = { label: it.courseLabel, hex: it.hex, list: [] };
            order.push(it.courseKey);
          }
          buckets[it.courseKey].list.push(it);
        }
        if (order.length <= 1) {
          for (var j = 0; j < hwItems.length; j++) { boxHw.appendChild(makeArchiveRow(hwItems[j])); }
          return boxHw;
        }
        for (var o = 0; o < order.length; o++) {
          var b = buckets[order[o]];
          var subBox = el('<div class="' + (isSub ? 'arc-sub-indent' : '') + '"></div>');
          for (var m = 0; m < b.list.length; m++) { subBox.appendChild(makeArchiveRow(b.list[m])); }
          boxHw.appendChild(buildFoldGroup(b.label, b.list.length, b.hex, isSub, o === 0, archiveOpenMap, 'hw:' + order[o], subBox));
        }
        return boxHw;
      }

      function buildFlatInner(list) {
        var d = document.createElement('div');
        for (var i = 0; i < list.length; i++) { d.appendChild(makeArchiveRow(list[i])); }
        return d;
      }

      if (archiveFilterCat === 'all') {
        var groups = [];
        if (evItems.length) { groups.push({ k: 'events', label: '已归档日程', hex: '#5B8DEF', count: evItems.length, inner: buildEventsInner(true) }); }
        if (hwItems.length) { groups.push({ k: 'homework', label: '已完成作业', hex: '#1FA8A0', count: hwItems.length, inner: buildHomeworkInner(true) }); }
        if (tkItems.length) { groups.push({ k: 'tasks', label: '已归档任务', hex: '#7C6EE6', count: tkItems.length, inner: buildFlatInner(tkItems) }); }
        if (qtItems.length) { groups.push({ k: 'todos', label: '已完成速记', hex: '#D9A22B', count: qtItems.length, inner: buildFlatInner(qtItems) }); }
        for (var g = 0; g < groups.length; g++) {
          var gp = groups[g];
          wrap.appendChild(buildFoldGroup(gp.label, gp.count, gp.hex, false, g === 0 || groups.length === 1, archiveOpenMap, 'cat:' + gp.k, gp.inner));
        }
      } else if (archiveFilterCat === 'events') {
        wrap.appendChild(buildEventsInner(false));
      } else if (archiveFilterCat === 'homework') {
        wrap.appendChild(buildHomeworkInner(false));
      } else if (archiveFilterCat === 'tasks') {
        wrap.appendChild(buildFlatInner(tkItems));
      } else if (archiveFilterCat === 'todos') {
        wrap.appendChild(buildFlatInner(qtItems));
      }

      listHost.appendChild(wrap);
      if (animate) {
        listHost.className = 'arc-list-host';
        void listHost.offsetWidth;
        listHost.className = 'arc-list-host arc-list-anim';
      }
    }

    var filterBar = buildCatFilterBar(cats, archiveFilterCat, function (k) {
      archiveFilterCat = k;
      renderArchiveBody(true);
    });
    box.appendChild(filterBar);
    box.appendChild(listHost);
    renderArchiveBody(false);
    return panel('归档文件夹', box, 'archive');
  }

  /** 冲突项管理（二级页）：分栏展示「课程时间冲突（全部学期）」与「同步冲突与重复」 */
  function panelConflicts() {
    var box = el('<div></div>');
    var schedItems = (AR.Schedule && AR.Schedule.conflicts) ? AR.Schedule.conflicts({ allSemesters: true }) : [];
    var syncItems = AR.Store.conflictList ? AR.Store.conflictList() : [];
    if (!conflictTab) {
      if (schedItems.length && !syncItems.length) { conflictTab = 'schedule'; }
      else if (syncItems.length) { conflictTab = 'sync'; }
      else { conflictTab = 'schedule'; }
    }

    var tabHost = el('<div></div>');
    function openSchedSide(cf, side) {
      var isPlainBlock = !side.overrideId && side.kind === 'normal'
        && side.blockId && String(side.blockId).indexOf('ov_') !== 0;
      if (isPlainBlock) {
        openExistingBlockConflictModal(side.blockId, function () {
          refreshAll();
          if (AR.UI.currentView() === 'settings') { renderSettings(); }
        });
        return;
      }
      var sem = (cf.semesterId && AR.Store.semesterById) ? AR.Store.semesterById(cf.semesterId) : AR.Store.currentSemester();
      var td = cf.dateKey ? U.parseDateKey(cf.dateKey) : null;
      if (td && AR.Schedule && AR.Schedule.dayItems && AR.UI && AR.UI.openBlockEditor) {
        var dayIts = AR.Schedule.dayItems(td, sem) || [];
        var hit = null;
        for (var hi = 0; hi < dayIts.length; hi++) {
          var dit = dayIts[hi];
          var dOid = (dit.override && dit.override.id) || '';
          if (side.overrideId && dOid === side.overrideId) { hit = dit; break; }
          if (!side.overrideId && dit.blockId === side.blockId) { hit = dit; break; }
        }
        if (hit) { AR.UI.openBlockEditor(hit); return; }
      }
      var crs = side.courseId && AR.Store.courseById ? AR.Store.courseById(side.courseId) : null;
      if (crs) { openCourseManageModal(crs, cf.semesterId); }
      else { AR.UI.toast('未找到对应课程时段'); }
    }

    function schedTimeSummary(cf) {
      var wdTxt = U.WEEKDAY_NAMES[cf.weekday] || '';
      if (cf.isSingleDay) {
        var dTxt = cf.dateKey ? cf.dateKey.slice(5).replace('-', '/') : '';
        var wTxt = (cf.weeks && cf.weeks[0] > 0) ? ('第 ' + cf.weeks[0] + ' 周 ') : '';
        return dTxt + '（' + wTxt + wdTxt + '）';
      }
      var ws = (cf.weeks || []).slice().sort(function (x, y) { return x - y; });
      var wkTxt = (AR.Store && AR.Store.compressWeeks && ws.length)
        ? ('第 ' + AR.Store.compressWeeks(ws) + ' 周')
        : (ws.length ? ('第 ' + ws.join(',') + ' 周') : '');
      return [wkTxt, wdTxt].filter(Boolean).join(' ');
    }

    function renderScheduleTab() {
      tabHost.innerHTML = '';
      if (!schedItems.length) {
        tabHost.appendChild(el('<div class="cf-empty"><p class="muted" style="margin:0">'
          + '当前所有学期均无课程时间冲突。</p></div>'));
        return;
      }
      var semMap = {}, semOrder = [];
      for (var i = 0; i < schedItems.length; i++) {
        var sId = schedItems[i].semesterId || '';
        if (!semMap[sId]) {
          semMap[sId] = { id: sId, name: schedItems[i].semesterName || '未命名学期', count: 0 };
          semOrder.push(sId);
        }
        semMap[sId].count++;
      }
      if (conflictSchedSem !== 'all' && !semMap[conflictSchedSem]) { conflictSchedSem = 'all'; }
      var listHost = el('<div class="arc-list-host"></div>');
      function paintSchedList(animate) {
        listHost.innerHTML = '';
        var filtered = schedItems.filter(function (x) {
          return conflictSchedSem === 'all' || (x.semesterId || '') === conflictSchedSem;
        });
        for (var j = 0; j < filtered.length; j++) {
          (function (cf) {
            var card = el('<div class="cf-card"></div>');
            var bCls = cf.code === 'C200' ? 'cf-badge is-conflict' : 'cf-badge is-dup';
            var bTxt = cf.code === 'C200' ? '时间冲突' : (cf.code === 'C220' ? '地点冲突' : '重复排课');
            card.appendChild(el('<div class="cf-card-head">'
              + '<span class="' + bCls + '">' + bTxt + '</span>'
              + '<span class="cf-sem-tag">' + esc(cf.semesterName || '未命名学期') + '</span>'
              + '<span class="cf-table">' + esc(schedTimeSummary(cf)) + '</span>'
              + (cf.isSingleDay ? '<span class="cf-time">单次调整</span>' : '')
              + '</div>'));

            var aSub = [cf.a.periodLabel, cf.a.timeRange, cf.a.location].filter(Boolean).join(' · ');
            var bSub = [cf.b.periodLabel, cf.b.timeRange, cf.b.location].filter(Boolean).join(' · ');
            card.appendChild(el('<div class="cf-compare">'
              + '<div class="cf-side">'
              + '<div class="cf-side-main"><i class="cf-dot" style="background:' + esc(cf.a.color || '#5B8DEF') + '"></i>'
              + '<b>' + esc(cf.a.courseName) + '</b></div>'
              + (aSub ? ('<div class="cf-side-sub">' + esc(aSub) + '</div>') : '')
              + '</div>'
              + '<div class="cf-side is-copy">'
              + '<div class="cf-side-main"><i class="cf-dot" style="background:' + esc(cf.b.color || '#5B8DEF') + '"></i>'
              + '<b>' + esc(cf.b.courseName) + '</b></div>'
              + (bSub ? ('<div class="cf-side-sub">' + esc(bSub) + '</div>') : '')
              + '</div></div>'));

            var acts = el('<div class="cf-acts"></div>');
            var sameDup = (cf.code === 'C221' || cf.code === 'C220');
            var btnA = el('<button class="chip-btn" type="button">' + esc(sameDup ? '编辑时段 1' : ('编辑 ' + cf.a.courseName)) + '</button>');
            btnA.addEventListener('click', function () {
              AR.Bridge.haptic('light', btnA);
              openSchedSide(cf, cf.a);
            });
            acts.appendChild(btnA);

            var btnB = el('<button class="chip-btn" type="button">' + esc(sameDup ? '编辑时段 2' : ('编辑 ' + cf.b.courseName)) + '</button>');
            btnB.addEventListener('click', function () {
              AR.Bridge.haptic('light', btnB);
              openSchedSide(cf, cf.b);
            });
            acts.appendChild(btnB);

            if (cf.code === 'C221' && cf.b.blockId && String(cf.b.blockId).indexOf('ov_') !== 0 && !cf.b.overrideId) {
              var btnDel = el('<button class="chip-btn danger" type="button">删除重复时段</button>');
              btnDel.addEventListener('click', function () {
                AR.Bridge.haptic('warn', btnDel);
                var delId = cf.b.blockId;
                var opId = '';
                if (AR.CourseEdit && AR.CourseEdit.deleteBlock) {
                  var rDel = AR.CourseEdit.deleteBlock(delId);
                  opId = (rDel && rDel.opId) || '';
                } else if (AR.Store && AR.Store.removeBlock) {
                  AR.Store.removeBlock(delId);
                }
                refreshAll();
                renderSettings();
                AR.UI.toastUndo('已删除重复时段', '撤销', function () {
                  if (opId && AR.History && AR.History.undoOp) {
                    Promise.resolve(AR.History.undoOp(opId)).then(function () {
                      syncRemindersSafe();
                      refreshAll();
                    });
                  } else if (AR.Store && AR.Store.restore) {
                    AR.Store.restore('blocks', delId);
                    syncRemindersSafe();
                    refreshAll();
                  }
                }, 6000);
              });
              acts.appendChild(btnDel);
            }
            card.appendChild(acts);
            listHost.appendChild(card);
          })(filtered[j]);
        }
        if (animate) {
          listHost.className = 'arc-list-host';
          void listHost.offsetWidth;
          listHost.className = 'arc-list-host arc-list-anim';
        }
      }
      if (semOrder.length > 1) {
        var semCats = [{ k: 'all', label: '全部学期', count: schedItems.length }];
        for (var si = 0; si < semOrder.length; si++) {
          var sm = semMap[semOrder[si]];
          semCats.push({ k: sm.id, label: sm.name, count: sm.count });
        }
        tabHost.appendChild(buildCatFilterBar(semCats, conflictSchedSem, function (k) {
          conflictSchedSem = k;
          paintSchedList(true);
        }));
      }
      tabHost.appendChild(listHost);
      paintSchedList(false);
    }

    function renderSyncTab() {
      tabHost.innerHTML = '';
      var curPolicy = AR.Store.conflictPolicy ? AR.Store.conflictPolicy() : 'keepBoth';
      tabHost.appendChild(el('<div class="field-label">多端同步冲突合并策略</div>'));
      tabHost.appendChild(segmented([
        { label: '保留副本（默认）', value: 'keepBoth' },
        { label: '本机优先', value: 'preferLocal' },
        { label: '云端优先', value: 'preferRemote' }
      ], curPolicy, function (v) {
        if (AR.Store.setConflictPolicy) { AR.Store.setConflictPolicy(v); }
        AR.Bridge.haptic('light', $('settingsGrid'));
        var txt = v === 'preferLocal' ? '冲突时保留本机' : (v === 'preferRemote' ? '冲突时以云端为准' : '冲突时保留副本待核对');
        AR.UI.toast('已切换策略：' + txt);
      }));
      tabHost.appendChild(el('<p class="muted" style="margin:6px 0 0">'
        + '当两台设备在同一时刻修改同一条记录时生效。内置日程类型（考试/讲座/活动/其他）始终自动合并不会产生重复，任务打卡记录永远取并集。</p>'));

      var items = syncItems;
      if (!items.length) {
        tabHost.appendChild(el('<div class="cf-empty"><p class="muted" style="margin:0">'
          + '当前没有待处理的同步冲突或重复项，多端数据状态一致。</p></div>'));
        return;
      }

      var CAT_NAMES = {
        types: '日程类型',
        events: '日程',
        schedule: '课程与课表',
        work: '作业与任务',
        other: '其他'
      };
      var counts = { types: 0, events: 0, schedule: 0, work: 0, other: 0 };
      var explicitCount = 0;
      for (var i = 0; i < items.length; i++) {
        var gk = counts[items[i].group] != null ? items[i].group : 'other';
        counts[gk]++;
        if (items[i].kind === 'conflict') { explicitCount++; }
      }
      var cats = [{ k: 'all', label: '全部', count: items.length }];
      ['types', 'events', 'schedule', 'work', 'other'].forEach(function (gk2) {
        if (counts[gk2] > 0) { cats.push({ k: gk2, label: CAT_NAMES[gk2], count: counts[gk2] }); }
      });
      if (conflictFilterCat !== 'all' && !counts[conflictFilterCat]) { conflictFilterCat = 'all'; }

      var batchRow = el('<div class="row gap wrap" style="margin-top:12px"></div>');
      var bKeepAll = el('<button class="btn" type="button">一键保留本机（清理全部）</button>');
      bKeepAll.addEventListener('click', function () {
        AR.UI.confirmDanger({
          title: '清理全部 ' + items.length + ' 项同步冲突与重复？',
          text: '将保留本机原有记录，把冗余的冲突副本与重复项移入回收站并同步清理其他设备（不影响课程时间冲突）。',
          okLabel: '一键清理',
          onOk: function () {
            if (AR.History && AR.History.recordCheckpoint) {
              AR.History.recordCheckpoint('批量处理冲突前备份');
            }
            var n = AR.Store.resolveAllConflicts ? AR.Store.resolveAllConflicts('keepLocal') : 0;
            syncRemindersSafe();
            AR.Bridge.haptic('medium', bKeepAll);
            refreshAll();
            renderSettings();
            AR.UI.toast('已清理 ' + n + ' 项同步冲突与重复');
          }
        });
      });
      batchRow.appendChild(bKeepAll);
      if (explicitCount > 0) {
        var bBothAll = el('<button class="btn" type="button">全部保留两者</button>');
        bBothAll.addEventListener('click', function () {
          var n2 = AR.Store.resolveAllConflicts ? AR.Store.resolveAllConflicts('keepBoth') : 0;
          syncRemindersSafe();
          AR.Bridge.haptic('light', bBothAll);
          refreshAll();
          renderSettings();
          AR.UI.toast('已将 ' + n2 + ' 项保留为独立记录');
        });
        batchRow.appendChild(bBothAll);
      }
      tabHost.appendChild(batchRow);

      var listHost = el('<div class="arc-list-host"></div>');
      function makeConflictCard(it) {
        var card = el('<div class="cf-card"></div>');
        var badgeCls = it.kind === 'conflict' ? 'cf-badge is-conflict' : 'cf-badge is-dup';
        var badgeTxt = it.kind === 'conflict' ? '同步冲突' : '疑似重复';
        var dt = it.at ? fmtLocalShortDt(it.at) : '';
        card.appendChild(el('<div class="cf-card-head">'
          + '<span class="' + badgeCls + '">' + badgeTxt + '</span>'
          + '<span class="cf-table">' + esc(it.tableLabel) + '</span>'
          + (dt ? ('<span class="cf-time">' + esc(dt) + '</span>') : '')
          + '</div>'));

        var cmp = el('<div class="cf-compare"></div>');
        if (it.originTitle) {
          cmp.appendChild(el('<div class="cf-side">'
            + '<span class="cf-side-lbl">本机原记录</span>'
            + '<div class="cf-side-main"><i class="cf-dot" style="background:' + esc(it.originColor || '#8E96A4') + '"></i>'
            + '<b>' + esc(it.originTitle) + '</b></div>'
            + (it.originSummary ? ('<div class="cf-side-sub">' + esc(it.originSummary) + '</div>') : '')
            + '</div>'));
        }
        cmp.appendChild(el('<div class="cf-side is-copy">'
          + '<span class="cf-side-lbl">' + (it.kind === 'conflict' ? '冲突副本' : '重复项') + '</span>'
          + '<div class="cf-side-main"><i class="cf-dot" style="background:' + esc(it.color || '#5B8DEF') + '"></i>'
          + '<b>' + esc(it.title) + '</b></div>'
          + (it.summary ? ('<div class="cf-side-sub">' + esc(it.summary) + '</div>') : '')
          + '</div>'));
        card.appendChild(cmp);

        var acts = el('<div class="cf-acts"></div>');
        var bLocal = el('<button class="chip-btn" type="button">保留本机</button>');
        bLocal.addEventListener('click', function () {
          if (AR.Store.resolveConflict && AR.Store.resolveConflict(it.table, it.id, 'keepLocal', it.originId)) {
            syncRemindersSafe();
            AR.Bridge.haptic('light', bLocal);
            refreshAll();
            renderSettings();
            AR.UI.toast('已保留本机并清理该重复/冲突项');
          }
        });
        acts.appendChild(bLocal);
        if (it.originId) {
          var bUse = el('<button class="chip-btn" type="button">采用此项覆盖</button>');
          bUse.addEventListener('click', function () {
            if (AR.Store.resolveConflict && AR.Store.resolveConflict(it.table, it.id, 'useCopy', it.originId)) {
              syncRemindersSafe();
              AR.Bridge.haptic('medium', bUse);
              refreshAll();
              renderSettings();
              AR.UI.toast('已用此项内容更新原记录并去重');
            }
          });
          acts.appendChild(bUse);
        }
        if (it.kind === 'conflict' && it.canKeepBoth) {
          var bBoth = el('<button class="chip-btn" type="button">保留两者</button>');
          bBoth.addEventListener('click', function () {
            if (AR.Store.resolveConflict && AR.Store.resolveConflict(it.table, it.id, 'keepBoth', it.originId)) {
              syncRemindersSafe();
              AR.Bridge.haptic('light', bBoth);
              refreshAll();
              renderSettings();
              AR.UI.toast('已取消冲突标记并保留两条记录');
            }
          });
          acts.appendChild(bBoth);
        }
        card.appendChild(acts);
        return card;
      }

      function renderConflictsBody(animate) {
        listHost.innerHTML = '';
        var showList = items.filter(function (x) {
          return conflictFilterCat === 'all' || x.group === conflictFilterCat;
        });
        if (!showList.length) {
          listHost.appendChild(el('<p class="muted" style="margin-top:12px">这个分类下没有待处理的冲突或重复项。</p>'));
        } else {
          for (var j = 0; j < showList.length; j++) {
            listHost.appendChild(makeConflictCard(showList[j]));
          }
        }
        if (animate) {
          listHost.className = 'arc-list-host';
          void listHost.offsetWidth;
          listHost.className = 'arc-list-host arc-list-anim';
        }
      }

      tabHost.appendChild(buildCatFilterBar(cats, conflictFilterCat, function (k) {
        conflictFilterCat = k;
        renderConflictsBody(true);
      }));
      tabHost.appendChild(listHost);
      renderConflictsBody(false);
    }

    var seg = segmented([
      { label: '课程时间冲突 (' + schedItems.length + ')', value: 'schedule' },
      { label: '同步冲突与重复 (' + syncItems.length + ')', value: 'sync' }
    ], conflictTab, function (v) {
      if (conflictTab === v) { return; }
      conflictTab = v;
      if (v === 'schedule') { renderScheduleTab(); }
      else { renderSyncTab(); }
      tabHost.className = '';
      void tabHost.offsetWidth;
      tabHost.className = 'arc-list-anim';
    });
    box.appendChild(seg);
    box.appendChild(tabHost);
    if (conflictTab === 'schedule') { renderScheduleTab(); }
    else { renderSyncTab(); }
    return panel('冲突项管理', box, 'conflicts');
  }

  /** 操作回滚（设置 → 数据与同步 → 操作回滚独立二级页） */
  function fmtHisDateTime(ts) {
    var d = new Date(Number(ts) || 0);
    if (isNaN(d.getTime())) { return '—'; }
    var p = function (n) { return n < 10 ? ('0' + n) : String(n); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' '
      + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function fmtHisAgo(ts) {
    var sec = Math.max(0, Math.round((Date.now() - (Number(ts) || 0)) / 1000));
    if (sec < 60) { return sec + ' 秒前'; }
    if (sec < 3600) { return Math.floor(sec / 60) + ' 分钟前'; }
    if (sec < 86400) { return Math.floor(sec / 3600) + ' 小时前'; }
    return Math.floor(sec / 86400) + ' 天前';
  }
  function formatDiffSummary(diff) {
    if (!diff || !diff.totalChanges) { return '与当前完全一致（这段时间内没有可撤销的改动）'; }
    var parts = [];
    for (var i = 0; i < diff.details.length; i++) {
      var d = diff.details[i];
      var sub = [];
      if (d.removedCur) { sub.push('撤回新增 ' + d.removedCur); }
      if (d.addedBack) { sub.push('恢复删除 ' + d.addedBack); }
      if (d.modified) { sub.push('还原修改 ' + d.modified); }
      parts.push(d.label + '（' + sub.join('，') + '）');
    }
    if (diff.settingsChanged) { parts.push('部分设置'); }
    return parts.join(' · ');
  }
  function currentHistoryWindowMs() {
    if (historyWinPreset === '30s') { return 30 * 1000; }
    if (historyWinPreset === '5m') { return 5 * 60 * 1000; }
    if (historyWinPreset === '1h') { return 3600 * 1000; }
    if (historyWinPreset === '24h') { return 24 * 3600 * 1000; }
    var n = Math.max(1, Number(historyCustomVal) || 1);
    if (historyCustomUnit === 's') { return n * 1000; }
    if (historyCustomUnit === 'h') { return n * 3600 * 1000; }
    return n * 60 * 1000;
  }
  function openHistoryOpTarget(op) {
    var tgt = op && op.target;
    if (!tgt) { AR.UI.toast('这条操作没有可直达的编辑对象'); return; }
    var sem = AR.Store.currentSemester ? AR.Store.currentSemester() : null;
    if (tgt.kind === 'session' && tgt.date) {
      var dt = U.parseDateKey(tgt.date);
      if (dt && AR.Schedule && AR.Schedule.dayItems) {
        var list = AR.Schedule.dayItems(dt, sem);
        var hit = null;
        for (var i = 0; i < list.length; i++) {
          var it = list[i];
          if ((tgt.overrideId && it.override && it.override.id === tgt.overrideId)
            || (tgt.blockId && it.blockId === tgt.blockId && (!tgt.courseId || it.courseId === tgt.courseId))
            || (tgt.courseId && it.courseId === tgt.courseId)) {
            hit = it; break;
          }
        }
        if (hit && AR.UI.openBlockEditor) { AR.UI.openBlockEditor(hit); return; }
      }
      if (tgt.courseId) {
        var cFallback = AR.Store.courseById ? AR.Store.courseById(tgt.courseId) : null;
        if (cFallback) { openCourseManageModal(cFallback, cFallback.semesterId); return; }
      }
      AR.UI.toast('对应课次已不存在或已移入回收站');
      return;
    }
    if (tgt.kind === 'block' || tgt.kind === 'course') {
      var cObj = tgt.courseId && AR.Store.courseById ? AR.Store.courseById(tgt.courseId) : null;
      if (cObj) { openCourseManageModal(cObj, cObj.semesterId); return; }
      AR.UI.toast('对应课程已不存在或已移入回收站');
      return;
    }
    if (tgt.kind === 'event' && tgt.id) {
      var st = AR.Store.get();
      var evs = (st && st.events) || [];
      for (var ei = 0; ei < evs.length; ei++) {
        if (evs[ei] && !evs[ei].deletedAt && evs[ei].id === tgt.id) {
          if (AR.UI.openEventForm) { AR.UI.openEventForm(evs[ei]); return; }
          break;
        }
      }
      AR.UI.toast('对应日程已不存在');
      return;
    }
    if (tgt.kind === 'homework' && tgt.id) {
      var hw = AR.Store.taskById ? AR.Store.taskById(tgt.id) : null;
      if (hw && !hw.deletedAt && AR.UI.openHomeworkEdit) { AR.UI.openHomeworkEdit(hw); return; }
      AR.UI.toast('对应作业已不存在');
      return;
    }
    if (tgt.kind === 'task' && tgt.id) {
      var tk = AR.Store.todoById ? AR.Store.todoById(tgt.id) : null;
      if (tk && !tk.deletedAt && AR.UI.openTaskEdit) { AR.UI.openTaskEdit(tk); return; }
      AR.UI.toast('对应任务已不存在');
      return;
    }
    AR.UI.toast('无法定位对应对象');
  }

  function opTargetAlive(op) {
    var tgt = op && op.target;
    if (!tgt || op.undone) { return false; }
    if (tgt.kind === 'session' || tgt.kind === 'block' || tgt.kind === 'course') {
      return !!(tgt.courseId && AR.Store.courseById && AR.Store.courseById(tgt.courseId));
    }
    if (tgt.kind === 'event') {
      var evs = (AR.Store.get() && AR.Store.get().events) || [];
      for (var i = 0; i < evs.length; i++) {
        if (evs[i] && !evs[i].deletedAt && evs[i].id === tgt.id) { return true; }
      }
      return false;
    }
    if (tgt.kind === 'homework') {
      var hw = tgt.id && AR.Store.taskById ? AR.Store.taskById(tgt.id) : null;
      return !!(hw && !hw.deletedAt);
    }
    if (tgt.kind === 'task') {
      var tk = tgt.id && AR.Store.todoById ? AR.Store.todoById(tgt.id) : null;
      return !!(tk && !tk.deletedAt);
    }
    return false;
  }

  function panelHistory() {
    var box = el('<div></div>');
    if (!(AR.History && AR.History.findTargetByWindow)) {
      box.appendChild(el('<p class="muted">历史快照模块暂不可用。</p>'));
      return panel('操作回滚', box, 'history');
    }

    var opsPane = el('<div id="hisOpsPane"></div>');
    var snapsPane = el('<div id="hisSnapsPane"></div>');

    function syncTabVisibility() {
      opsPane.hidden = (historyTabMode !== 'ops');
      snapsPane.hidden = (historyTabMode !== 'snaps');
      if (historyTabMode !== 'ops' && AR.UI && AR.UI.syncSegments) {
        try { AR.UI.syncSegments(snapsPane); } catch (eSn) { }
      }
    }

    var topSeg = segmented([
      { label: '操作记录', value: 'ops' },
      { label: '历史快照', value: 'snaps' }
    ], historyTabMode, function (val) {
      historyTabMode = val;
      syncTabVisibility();
      if (val === 'ops') { paintOps(); } else { paintPreview(); paintSnaps(); }
      AR.Bridge.haptic('light', topSeg);
    });
    topSeg.setAttribute('data-segkey', 'his-mode');
    box.appendChild(topSeg);
    box.appendChild(opsPane);
    box.appendChild(snapsPane);

    // ── 主轨：全应用单步操作记录 ──
    var OP_CATS = [
      { v: 'all', t: '全部' },
      { v: 'schedule', t: '课表' },
      { v: 'event', t: '日程' },
      { v: 'homework', t: '作业' },
      { v: 'task', t: '任务' },
      { v: 'settings', t: '设置' }
    ];
    var opFilterBar = el('<div class="row gap wrap" style="margin-top:12px;align-items:center"></div>');
    for (var oci = 0; oci < OP_CATS.length; oci++) {
      (function (oc) {
        var b = el('<button type="button" class="chip-btn' + (historyOpCat === oc.v ? ' active' : '') + '">' + esc(oc.t) + '</button>');
        b.addEventListener('click', function () {
          historyOpCat = oc.v;
          var allBtns = opFilterBar.querySelectorAll('[data-op-cat]');
          for (var j = 0; j < allBtns.length; j++) { allBtns[j].classList.toggle('active', allBtns[j] === b); }
          paintOps();
          AR.Bridge.haptic('light', b);
        });
        b.setAttribute('data-op-cat', oc.v);
        opFilterBar.appendChild(b);
      })(OP_CATS[oci]);
    }
    var hideBtn = el('<button type="button" class="chip-btn' + (historyHideUndone ? ' active' : '') + '" style="margin-left:auto">隐藏已撤销</button>');
    hideBtn.addEventListener('click', function () {
      historyHideUndone = !historyHideUndone;
      hideBtn.classList.toggle('active', historyHideUndone);
      paintOps();
      AR.Bridge.haptic('light', hideBtn);
    });
    opFilterBar.appendChild(hideBtn);
    opsPane.appendChild(opFilterBar);

    var opsHost = el('<div class="his-ops-list" id="hisOpsList" style="margin-top:10px"><p class="muted">加载中…</p></div>');
    opsPane.appendChild(opsHost);

    var opSeq = 0;
    function execOpAction(op, isRedo) {
      var fn = isRedo ? AR.History.redoOp : AR.History.undoOp;
      fn(op.id).then(function (r) {
        if (r && r.needConfirm) {
          var c0 = (r.conflicts && r.conflicts[0]) || {};
          var who = c0.label || op.title || '该记录';
          var whenTxt = c0.currentUpdatedAt ? fmtHisAgo(Date.parse(c0.currentUpdatedAt)) : '刚才';
          AR.UI.confirmDanger({
            title: '该记录后续又有新改动',
            sub: op.title || '',
            text: '「' + who + '」在这之后被修改过（' + whenTxt + '）。强制' + (isRedo ? '重做' : '撤销')
              + '将覆盖后续改动，且不影响其他无关数据。',
            okLabel: isRedo ? '仍强制重做' : '仍强制撤销',
            onOk: function () {
              fn(op.id, { force: true }).then(function (r2) {
                if (!r2 || !r2.ok) { AR.UI.toast((r2 && r2.message) || '操作失败'); return; }
                AR.Bridge.haptic('medium', opsHost);
                refreshAll();
                paintOps();
                AR.UI.toast(isRedo ? '已重做该操作' : '已撤销该操作');
              });
            }
          });
          return;
        }
        if (!r || !r.ok) { AR.UI.toast((r && r.message) || '操作失败'); return; }
        AR.Bridge.haptic('medium', opsHost);
        refreshAll();
        paintOps();
        AR.UI.toast(isRedo ? '已重做该操作' : '已撤销该操作');
      });
    }

    function paintOps() {
      var mySeq = ++opSeq;
      if (!(AR.History && AR.History.listOps)) {
        opsHost.innerHTML = '<p class="muted">当前版本不支持逐条操作记录。</p>';
        return;
      }
      AR.History.listOps({
        category: historyOpCat,
        onlyActive: historyHideUndone,
        limit: 120
      }).then(function (items) {
        if (mySeq !== opSeq || !opsHost.isConnected) { return; }
        opsHost.innerHTML = '';
        if (!items || !items.length) {
          opsHost.appendChild(el('<p class="muted" style="margin:8px 0">暂无操作记录，做过一次修改后就会自动记在这里。</p>'));
          return;
        }
        for (var i = 0; i < items.length; i++) {
          (function (op) {
            var canEdit = opTargetAlive(op);
            var card = el('<div class="his-op-card' + (op.undone ? ' is-undone' : '') + '">'
              + '<div class="his-op-head">'
              + '<span class="his-op-tag">' + esc(op.scopeTag || '改动') + '</span>'
              + '<span class="his-op-title">' + esc(op.title || '数据改动') + '</span>'
              + (op.undone ? '<span class="his-op-badge">已撤销</span>' : '')
              + '<span class="his-op-time">' + esc(fmtHisAgo(op.ts)) + '</span>'
              + '</div>'
              + (op.summary ? '<div class="his-op-diff">' + esc(op.summary) + '</div>' : '')
              + '<div class="his-op-acts">'
              + (canEdit ? '<button class="chip-btn" type="button" data-op-edit="1">编辑</button>' : '')
              + '<button class="chip-btn' + (op.undone ? '' : ' his-op-undo') + '" type="button" data-op-act="1">'
              + (op.undone ? '重做' : '撤销') + '</button>'
              + '</div></div>');
            var eBtn = card.querySelector('[data-op-edit]');
            if (eBtn) {
              eBtn.addEventListener('click', function () {
                openHistoryOpTarget(op);
              });
            }
            card.querySelector('[data-op-act]').addEventListener('click', function () {
              execOpAction(op, !!op.undone);
            });
            opsHost.appendChild(card);
          })(items[i]);
        }
      });
    }

    // ── 兜底轨：整库历史快照 ──
    snapsPane.appendChild(el('<div class="his-warn-banner" role="alert">'
      + '<div class="his-warn-title">应用快照将全部回退</div>'
      + '<div class="his-warn-sub">在此处选择快照后，会一并覆盖该时间点之后的课表、日程、作业、任务与设置；仅需撤回单次改动请切回「操作记录」。</div>'
      + '</div>'));

    var PRESETS = [
      { v: '30s', t: '30 秒内' },
      { v: '5m', t: '5 分钟内' },
      { v: '1h', t: '1 小时内' },
      { v: '24h', t: '24 小时内' },
      { v: 'custom', t: '自定义' }
    ];
    snapsPane.appendChild(el('<div class="field-label" style="margin-top:12px">选择撤销范围</div>'));
    var winBar = el('<div class="row gap wrap" id="hisWinBar"></div>');
    for (var pi = 0; pi < PRESETS.length; pi++) {
      (function (pr) {
        var b = el('<button type="button" class="chip-btn' + (historyWinPreset === pr.v ? ' active' : '') + '">'
          + esc(pr.t) + '</button>');
        b.addEventListener('click', function () {
          historyWinPreset = pr.v;
          AR.Bridge.haptic('light', b);
          var btns = winBar.querySelectorAll('.chip-btn');
          for (var j = 0; j < btns.length; j++) { btns[j].classList.toggle('active', btns[j] === b); }
          customHost.hidden = (historyWinPreset !== 'custom');
          paintPreview();
        });
        winBar.appendChild(b);
      })(PRESETS[pi]);
    }
    snapsPane.appendChild(winBar);

    var customHost = el('<div class="row gap wrap" style="margin-top:10px;align-items:center"' + (historyWinPreset === 'custom' ? '' : ' hidden') + '>'
      + '<input class="input" id="hisCustomNum" type="number" min="1" max="10080" style="width:92px" value="' + esc(String(historyCustomVal)) + '">'
      + '<div id="hisCustomUnit"></div>'
      + '<span class="muted">内的全部操作</span></div>');
    var unitSeg = segmented([
      { label: '秒', value: 's' },
      { label: '分钟', value: 'm' },
      { label: '小时', value: 'h' }
    ], historyCustomUnit, function (uv) {
      historyCustomUnit = uv;
      paintPreview();
    });
    unitSeg.setAttribute('data-segkey', 'his-unit');
    customHost.querySelector('#hisCustomUnit').appendChild(unitSeg);
    customHost.querySelector('#hisCustomNum').addEventListener('input', function (ev) {
      historyCustomVal = Math.max(1, Number(ev.currentTarget.value) || 1);
      paintPreview();
    });
    snapsPane.appendChild(customHost);

    var previewCard = el('<div class="st-card" id="hisPreviewCard" style="margin-top:12px">正在查找快照…</div>');
    snapsPane.appendChild(previewCard);

    function execRollback(snapId, titleSub, snapTs) {
      var timeLabel = fmtHisDateTime(snapTs || Date.now());
      AR.UI.confirmDanger({
        title: '确认应用此历史快照？',
        sub: titleSub || '',
        text: '应用快照将全部回退到 ' + timeLabel + ' 的状态（该时刻之后的所有改动都会被撤销）。回退前会自动备份当前状态，可随时再次切回。',
        okLabel: '确认全部回退',
        onOk: function () {
          AR.History.rollbackToSnapshot(snapId).then(function (r) {
            if (!r || !r.ok) {
              AR.UI.toast((r && r.message) || '回滚失败');
              return;
            }
            AR.Bridge.haptic('medium', box);
            refreshAll();
            renderSettings();
            AR.UI.toast('已全部回退到 ' + fmtHisDateTime(r.ts) + ' 的状态');
          }, function () {
            AR.UI.toast('回滚失败');
          });
        }
      });
    }

    var previewSeq = 0;
    function paintPreview() {
      var mySeq = ++previewSeq;
      var ms = currentHistoryWindowMs();
      AR.History.findTargetByWindow(ms).then(function (res) {
        if (mySeq !== previewSeq || !previewCard.isConnected) { return; }
        previewCard.innerHTML = '';
        if (!res || !res.target) {
          previewCard.appendChild(el('<p class="muted" style="margin:0">还没有本地快照，做过一次修改后就会自动生成。</p>'));
          return;
        }
        var t = res.target;
        var hasDiff = !!(res.diff && res.diff.totalChanges > 0);
        previewCard.appendChild(el('<div class="st-head"><span class="st-title">将回到 ' + esc(fmtHisDateTime(t.ts)) + '</span>'
          + '<span class="st-total">' + esc(fmtHisAgo(t.ts)) + '</span></div>'));
        if (res.clampedToOldest) {
          previewCard.appendChild(el('<p class="muted" style="margin:4px 0 0">最早的快照仅到这一时刻（已匹配最久远可用快照：' + esc(t.label) + '）。</p>'));
        } else {
          previewCard.appendChild(el('<p class="muted" style="margin:4px 0 0">快照来源：' + esc(t.label) + '</p>'));
        }
        previewCard.appendChild(el('<div class="his-diff-box' + (hasDiff ? '' : ' is-empty') + '">'
          + esc(formatDiffSummary(res.diff)) + '</div>'));
        var actRow = el('<div class="row end" style="margin-top:10px"></div>');
        var goBtn = el('<button class="btn ' + (hasDiff ? 'danger' : '') + '" type="button"' + (hasDiff ? '' : ' disabled') + '>确认全部回退到此快照</button>');
        goBtn.addEventListener('click', function () {
          execRollback(t.id, fmtHisDateTime(t.ts) + ' · ' + t.label, t.ts);
        });
        actRow.appendChild(goBtn);
        previewCard.appendChild(actRow);
      }, function () {
        if (previewCard.isConnected) { previewCard.textContent = '读取快照失败'; }
      });
    }

    snapsPane.appendChild(el('<div class="field-label" style="margin-top:16px">最近历史快照</div>'));
    var listHost = el('<div class="his-list" id="hisList"><p class="muted">加载中…</p></div>');
    snapsPane.appendChild(listHost);
    function paintSnaps() {
      AR.History.list(24).then(function (items) {
        if (!listHost.isConnected) { return; }
        listHost.innerHTML = '';
        if (!items || !items.length) {
          listHost.appendChild(el('<p class="muted">暂无快照。</p>'));
          return;
        }
        for (var i = 0; i < items.length; i++) {
          (function (it, idx) {
            var sm = it.summary || {};
            var sumText = '课程 ' + (sm.courses || 0) + ' · 日程 ' + (sm.events || 0) + ' · 作业 ' + (sm.tasks || 0);
            var row = el('<div class="cm-line">'
              + '<span class="cm-name">' + esc(fmtHisDateTime(it.ts))
              + ' <span class="muted" style="font-size:11.5px">(' + esc(fmtHisAgo(it.ts)) + ')</span>'
              + '<span class="cm-sub">' + esc(it.label) + ' · ' + esc(sumText) + '</span></span>'
              + '<button class="chip-btn" type="button">' + (idx === 0 ? '重应用' : '回到此处') + '</button></div>');
            row.querySelector('button').addEventListener('click', function () {
              execRollback(it.id, fmtHisDateTime(it.ts) + ' · ' + it.label, it.ts);
            });
            listHost.appendChild(row);
          })(items[i], i);
        }
      });
    }

    syncTabVisibility();
    if (historyTabMode === 'ops') { paintOps(); } else { paintPreview(); paintSnaps(); }
    if (AR.UI && AR.UI.syncSegments) {
      try { AR.UI.syncSegments(box); } catch (eS) { }
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function () { try { AR.UI.syncSegments(box); } catch (eS2) { } });
      }
    }

    return panel('操作回滚', box, 'history');
  }

  /**
   * 回收站（v0.4.1 / 二级页）：所有软删除的东西都在这里，按分类筛选与折叠收纳，任何一项都能恢复原样或单条彻底删除。
   * 「清空回收站 / 单条彻底删除」才是真删（墓碑保留，所以旧存档导入回来也不会复活）。
   */
  function panelTrash() {
    var box = el('<div></div>');
    /* 打开时按保留期限顺手清一次过期的（默认 90 天） */
    if (AR.Store.pruneTrash) { AR.Store.pruneTrash(); }
    var list = AR.Store.trashList ? AR.Store.trashList() : [];
    box.appendChild(el('<p class="muted">删掉的课程、时段、日程、作业、长期任务、速记、类型都在这儿，'
      + '每一项都能恢复原样。只有清空或过期清理之后才真的没了。</p>'));
    /* 保留期限：默认 90 天自动清理，也可以选"不自动"（纯手动） */
    var tr = (S.settings.trash = S.settings.trash || { keepDays: 90 });
    box.appendChild(el('<div class="field-label" style="margin-top:12px">自动清理超过</div>'));
    box.appendChild(segmented([
      { label: '30 天', value: '30' }, { label: '90 天', value: '90' },
      { label: '180 天', value: '180' }, { label: '不自动', value: '0' }
    ], String(tr.keepDays == null ? 90 : tr.keepDays), function (v) {
      tr.keepDays = Number(v) || 0;
      AR.Store.save(true);
      AR.Bridge.haptic('light', $('settingsGrid'));
      renderSettings();
      AR.UI.toast(tr.keepDays ? ('超过 ' + tr.keepDays + ' 天的会自动清理') : '已改为不自动清理（只能手动清）');
    }));
    box.appendChild(el('<p class="muted" style="margin:6px 0 0">'
      + '「自动清理」会在打开这一页时顺手清掉过期的：回收站记录真删、墓碑也一起清（不影响还在用的数据）。</p>'));
    if (!list.length) {
      box.appendChild(el('<p class="muted" style="margin-top:8px">回收站是空的。</p>'));
      return panel('回收站', box, 'trash');
    }

    var TRASH_COLORS = {
      courses: '#5B8DEF',
      blocks: '#6E7A90',
      canceledSession: '#E59A3C',
      events: '#E5484D',
      tasks: '#1FA8A0',
      todos: '#7C6EE6',
      quickTodos: '#D9A22B',
      eventTypes: '#9B6EE6'
    };
    var catBuckets = {}, catOrder = [];
    for (var ti = 0; ti < list.length; ti++) {
      var item = list[ti];
      var cKey = String(item.entity || item.label || 'other');
      if (!catBuckets[cKey]) {
        catBuckets[cKey] = {
          k: cKey,
          label: item.label || cKey,
          hex: TRASH_COLORS[cKey] || '#5B8DEF',
          items: []
        };
        catOrder.push(cKey);
      }
      catBuckets[cKey].items.push(item);
    }
    var cats = [{ k: 'all', label: '全部', count: list.length }];
    for (var co = 0; co < catOrder.length; co++) {
      var cb = catBuckets[catOrder[co]];
      cats.push({ k: cb.k, label: cb.label, count: cb.items.length });
    }
    if (trashFilterCat !== 'all' && !catBuckets[trashFilterCat]) { trashFilterCat = 'all'; }

    var listHost = el('<div class="arc-list-host"></div>');

    function makeTrashRow(it) {
      var when = fmtLocalShortDt(it.deletedAt);
      var col = TRASH_COLORS[it.entity] || '';
      var tagStyle = col ? (' style="background:' + esc(col) + '"') : '';
      var isCanceled = (it.entity === 'canceledSession');
      var row = el('<div class="cm-line">'
        + '<span class="cm-tag trash-tag"' + tagStyle + '>' + esc(it.label) + '</span>'
        + '<span class="cm-name">' + esc(it.title || '')
        + '<span class="cm-sub">' + esc(it.sub || '') + (when ? (it.sub ? ' · ' : '') + (isCanceled ? '取消于 ' : '删于 ') + when : '') + '</span></span>'
        + '<div class="row gap trash-acts">'
        + '<button class="chip-btn trash-back" type="button">' + (isCanceled ? '恢复上课' : '恢复') + '</button>'
        + (!isCanceled ? '<button class="chip-btn trash-purge" type="button">彻底删除</button>' : '')
        + '</div></div>');
      row.querySelector('.trash-back').addEventListener('click', function () {
        var ok = isCanceled && AR.CourseEdit
          ? AR.CourseEdit.restoreCanceledSession(it.id).ok
          : AR.Store.restore(it.entity, it.id, it.parentId);
        if (!ok) { AR.UI.toast('无法恢复：关联记录不存在或已删除'); return; }
        syncRemindersSafe();
        AR.Bridge.haptic('medium', row);
        AR.UI.toast((isCanceled ? '已恢复上课：' : '已恢复：') + (it.title || ''));
        refreshAll();
        renderSettings();
      });
      var purgeBtnEl = row.querySelector('.trash-purge');
      if (purgeBtnEl) {
        purgeBtnEl.addEventListener('click', function () {
          AR.UI.confirmDanger({
            title: '彻底删除这一条？',
            sub: (it.label ? it.label + ' · ' : '') + (it.title || ''),
            text: '删除后无法再从回收站恢复（墓碑会保留，不会被旧存档或同步重新带回）。',
            okLabel: '彻底删除',
            onOk: function () {
              if (AR.History && AR.History.recordCheckpoint) {
                AR.History.recordCheckpoint('回收站彻底删除前备份');
              }
              var ok = AR.Store.purgeTrashItem ? AR.Store.purgeTrashItem(it.entity, it.id, it.parentId) : false;
              if (!ok) { AR.UI.toast('该内置项不能单独彻底删除'); return; }
              syncRemindersSafe();
              AR.Bridge.haptic('warn', row);
              refreshAll();
              renderSettings();
              AR.UI.toast('已彻底删除：' + (it.title || ''));
            }
          });
        });
      }
      return row;
    }

    function renderTrashBody(animate) {
      listHost.innerHTML = '';
      var host = el('<div class="trash-list"></div>');
      if (trashFilterCat === 'all') {
        if (catOrder.length <= 1) {
          for (var i = 0; i < list.length; i++) { host.appendChild(makeTrashRow(list[i])); }
        } else {
          for (var o = 0; o < catOrder.length; o++) {
            var grp = catBuckets[catOrder[o]];
            var inner = document.createElement('div');
            for (var m = 0; m < grp.items.length; m++) { inner.appendChild(makeTrashRow(grp.items[m])); }
            host.appendChild(buildFoldGroup(grp.label, grp.items.length, grp.hex, false, o === 0, trashOpenMap, 'tr:' + grp.k, inner));
          }
        }
      } else {
        var sel = catBuckets[trashFilterCat];
        var subList = sel ? sel.items : [];
        for (var j = 0; j < subList.length; j++) { host.appendChild(makeTrashRow(subList[j])); }
      }
      listHost.appendChild(host);
      if (animate) {
        listHost.className = 'arc-list-host';
        void listHost.offsetWidth;
        listHost.className = 'arc-list-host arc-list-anim';
      }
    }

    if (cats.length > 2) {
      box.appendChild(buildCatFilterBar(cats, trashFilterCat, function (k) {
        trashFilterCat = k;
        renderTrashBody(true);
      }));
    }
    box.appendChild(listHost);
    renderTrashBody(false);

    var clear = el('<button class="btn danger" type="button" style="margin-top:10px">清空回收站</button>');
    clear.addEventListener('click', function () {
      AR.UI.confirmDanger({
        title: '清空回收站？',
        text: '里面的记录会被彻底删除，之后无法恢复（墓碑留着，也不会被旧存档导入回来）。',
        okLabel: '确认清空',
        onOk: function () {
          if (AR.History && AR.History.recordCheckpoint) {
            AR.History.recordCheckpoint('清空回收站前备份');
          }
          AR.Store.emptyTrash();
          syncRemindersSafe();
          refreshAll();
          renderSettings();
          AR.UI.toast('回收站已清空');
        }
      });
    });
    box.appendChild(clear);
    return panel('回收站', box, 'trash');
  }

  function jsonByteLen(v) {
    try {
      var str = JSON.stringify(v);
      return (typeof Blob === 'function') ? new Blob([str]).size : str.length;
    } catch (e) { return 0; }
  }
  function fmtBytes(b) {
    var n = Number(b) || 0;
    if (n >= 1048576) { return (n / 1048576).toFixed(2) + ' MB'; }
    if (n >= 1024) { return (n / 1024).toFixed(1) + ' KB'; }
    return Math.round(n) + ' B';
  }

  function panelData() {
    var box = el('<div></div>');
    var size = 0;
    try { size = (JSON.stringify(S).length / 1024).toFixed(1); } catch (e) { }
    /* v0.4.1：这里的数字只算"还活着的"，回收站里的不算 */
    var liveCourses = AR.Store.courseList ? AR.Store.courseList().length : S.courses.length;
    var liveBlocks = (AR.Store.liveOnly ? AR.Store.liveOnly(S.blocks) : S.blocks).length;
    var liveOv = (AR.Store.liveOnly ? AR.Store.liveOnly(S.overrides) : S.overrides).length;
    var trashN = (AR.Store.trashList ? AR.Store.trashList() : []).length;
    var cloudOn = !!(AR.Sync && AR.Sync.isConfigured && AR.Sync.isConfigured());
    box.appendChild(el('<p class="muted">课程 ' + liveCourses + ' 门 · 时段 ' + liveBlocks
      + ' 条 · 变动 ' + liveOv + ' 条 · 主状态约 ' + size + ' KB'
      + (cloudOn ? '（本机 + 端到端加密云同步）' : '')
      + (trashN ? ' · 回收站里还有 ' + trashN + ' 项' : '') + '</p>'));
    var row = el('<div class="row gap" style="flex-wrap:wrap">'
      + '<button class="btn" type="button" id="stDemo">载入演示课表</button>'
      + '<button class="btn danger" type="button" id="stReset">清空所有数据</button></div>');
    box.appendChild(row);
    row.querySelector('#stDemo').addEventListener('click', function () {
      AR.UI.openModal({
        title: '载入演示课表？',
        sub: '独立隔离，不影响你的真实课表',
        body: el('<p style="margin:0;line-height:1.6">将创建并切换到完全隔离的「演示学期」（含示范课程、日程、作业、任务与速记），不会混入现有课表，也不会同步到云端，随时可在学期管理里一键删除。再次载入会重置该演示学期。</p>'),
        actions: [
          { label: '载入并预览', kind: 'primary', onClick: function (close) {
            if (AR.Store && AR.Store.loadDemoSemester) {
              AR.Store.loadDemoSemester();
              if (typeof close === 'function') { close(); }
              AR.Bridge.haptic('medium', row);
              if (AR.UI && AR.UI.afterSemesterSwitch) { AR.UI.afterSemesterSwitch(); }
              syncAfterSemesterChange();
              AR.UI.toast('已切换到演示学期');
            } else {
              AR.UI.toast('演示模块未就绪');
            }
          } }
        ]
      });
    });
    row.querySelector('#stReset').addEventListener('click', function () { openResetHoldModal(); });

    /* ── 存储占用明细卡片 ── */
    var stCard = el('<div class="st-card" id="stCard"></div>');
    box.appendChild(stCard);
    function paintStorageCard() {
      var liveOnlyFn = AR.Store.liveOnly || function (a) { return a || []; };
      var arrCourses = liveOnlyFn(S.courses);
      var arrBlocks = liveOnlyFn(S.blocks);
      var arrOv = liveOnlyFn(S.overrides);
      var arrEvents = liveOnlyFn(S.events);
      var arrTasks = liveOnlyFn(S.tasks);
      var arrTodos = liveOnlyFn(S.tasks2).filter(function (x) { return x && !x.archived; });
      var arrKd = S.keyDates || [];
      var arrLong = S.longTasks || [];

      var bytesSched = jsonByteLen(arrCourses) + jsonByteLen(arrBlocks) + jsonByteLen(arrOv) + jsonByteLen(S.semesters || []);
      var bytesPlan = jsonByteLen(arrEvents) + jsonByteLen(arrTasks) + jsonByteLen(arrTodos) + jsonByteLen(arrKd) + jsonByteLen(arrLong);

      var trashRows = [];
      ['courses', 'blocks', 'overrides', 'events', 'tasks', 'tasks2', 'types'].forEach(function (k) {
        var list = S[k] || [];
        for (var i = 0; i < list.length; i++) {
          if (list[i] && (list[i].deletedAt || (k === 'tasks2' && list[i].archived))) { trashRows.push(list[i]); }
        }
      });
      var bytesTrash = jsonByteLen(trashRows) + jsonByteLen(S.tombstones || {});

      var bytesOtherLs = 0;
      try {
        for (var li = 0; li < localStorage.length; li++) {
          var lkey = localStorage.key(li) || '';
          if (lkey && lkey !== 'abbeyroad.state.v1' && lkey.indexOf('whisper') < 0) {
            bytesOtherLs += (localStorage.getItem(lkey) || '').length;
          }
        }
      } catch (e) { }
      var bytesCfg = jsonByteLen(S.settings || {}) + bytesOtherLs;

      var cats = [
        { k: 'sched', name: '课表与学期', cnt: (arrCourses.length + ' 课 · ' + arrBlocks.length + ' 节'), bytes: bytesSched, color: '#4C78D4' },
        { k: 'plan', name: '日程、作业与任务', cnt: ((arrEvents.length + arrTasks.length + arrTodos.length) + ' 项'), bytes: bytesPlan, color: '#2A9D8F' },
        { k: 'wtext', name: 'Whisper 日记文本', cnt: '仅计本地体积', bytes: 0, color: '#B59CE0', pending: false },
        { k: 'wmedia', name: 'Whisper 图片与附件', cnt: '读取中…', bytes: 0, color: '#E59A3C', pending: true },
        { k: 'trash', name: '归档、回收站与墓碑', cnt: (trashRows.length + ' 项'), bytes: bytesTrash, color: '#8E96A4' },
        { k: 'cfg', name: '设置、缓存与备份', cnt: '配置与备份键', bytes: bytesCfg, color: '#6D7B8E' }
      ];
      if (S.settings.appearance.devMode === true) {
        cats.splice(4, 0, { k: 'pocket', name: 'Pocket 文件与索引', cnt: '读取中…', bytes: 0, color: '#8DC6CD', pending: true });
      }

      function drawSt(quotaText) {
        var total = 0, i;
        for (i = 0; i < cats.length; i++) { total += (cats[i].bytes || 0); }
        var denom = Math.max(1, total);
        var barH = '';
        for (i = 0; i < cats.length; i++) {
          var c = cats[i];
          var pct = (c.bytes / denom) * 100;
          var pctTxt = pct < 0.1 && c.bytes > 0 ? '<0.1' : pct.toFixed(1);
          if (c.bytes > 0 || !c.pending) {
            barH += '<span class="st-bar-seg" style="width:' + Math.max(c.bytes > 0 ? 1.5 : 0.4, pct).toFixed(2)
              + '%;background:' + c.color + '" data-ctip="'
              + esc(c.name + '|' + fmtBytes(c.bytes) + ' (' + pctTxt + '%)') + '"></span>';
          }
        }
        var listH = '';
        for (i = 0; i < cats.length; i++) {
          var ci = cats[i];
          listH += '<div class="st-item">'
            + '<span class="st-item-l"><i class="st-dot" style="background:' + ci.color + '"></i>'
            + '<span class="st-name">' + esc(ci.name) + '</span>'
            + '<span class="st-cnt">' + esc(ci.cnt) + '</span></span>'
            + '<span class="st-val">' + (ci.pending ? '计算中…' : fmtBytes(ci.bytes)) + '</span></div>';
        }
        stCard.innerHTML = '<div class="st-head"><span class="st-title">本机存储占用明细</span>'
          + '<span class="st-total">总计 ' + fmtBytes(total) + '</span></div>'
          + '<div class="st-bar">' + barH + '</div>'
          + '<div class="st-list">' + listH + '</div>'
          + (quotaText ? ('<div class="st-quota">' + esc(quotaText) + '</div>') : '')
          + '<div class="st-acts">'
          + (trashN > 0 ? '<button class="chip-btn" type="button" id="stEmptyTrash">清空回收站</button>' : '')
          + '<button class="chip-btn" type="button" id="stClearThumb">清理缩略图缓存</button>'
          + '<button class="chip-btn" type="button" id="stClearBak">清理本地备份键</button>'
          + '<button class="chip-btn" type="button" id="stRefreshSt">刷新统计</button>'
          + '</div>';
        if (AR.UI.bindChartScrub) { AR.UI.bindChartScrub(stCard); }
        var bTr = stCard.querySelector('#stEmptyTrash');
        if (bTr) {
          bTr.addEventListener('click', function () {
            AR.UI.confirmDanger({
              title: '清空回收站？',
              text: '里面的记录会被彻底删除，之后无法恢复（墓碑留着，也不会被旧存档导入回来）。',
              okLabel: '确认清空',
              onOk: function () {
                if (AR.History && AR.History.recordCheckpoint) {
                  AR.History.recordCheckpoint('清空回收站前备份');
                }
                AR.Store.emptyTrash();
                AR.Bridge.haptic('warn', bTr);
                refreshAll();
                renderSettings();
                AR.UI.toast('回收站已清空');
              }
            });
          });
        }
        var bTh = stCard.querySelector('#stClearThumb');
        if (bTh) {
          bTh.addEventListener('click', function () {
            if (AR.Whisper && AR.Whisper.clearThumbCache) {
              Promise.resolve(AR.Whisper.clearThumbCache()).then(function (n) {
                AR.Bridge.haptic('medium', bTh);
                AR.UI.toast(n ? ('已清理 ' + n + ' 条可重建缩略图缓存') : '暂无可清理的缩略图缓存');
                paintStorageCard();
              });
            }
          });
        }
        var bBk = stCard.querySelector('#stClearBak');
        if (bBk) {
          bBk.addEventListener('click', function () {
            if (AR.Whisper && AR.Whisper.clearBackupKeys) {
              var cleared = AR.Whisper.clearBackupKeys();
              AR.Bridge.haptic('medium', bBk);
              AR.UI.toast(cleared ? ('已清理 ' + cleared + ' 份本地旧备份键') : '暂无多余的本地备份键');
              paintStorageCard();
            }
          });
        }
        var bRf = stCard.querySelector('#stRefreshSt');
        if (bRf) {
          bRf.addEventListener('click', function () {
            AR.Bridge.haptic('light', bRf);
            paintStorageCard();
          });
        }
      }

      drawSt('');
      var quotaStr = '';
      var finishQuota = function () {
        if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
          navigator.storage.estimate().then(function (est) {
            if (!stCard.isConnected || !est || !est.quota) { return; }
            quotaStr = '浏览器分配配额：已用约 ' + fmtBytes(est.usage || 0) + ' / 上限 ' + fmtBytes(est.quota);
            drawSt(quotaStr);
          }, function () { });
        }
      };
      var findCat = function (k) {
        for (var ci = 0; ci < cats.length; ci++) { if (cats[ci].k === k) { return cats[ci]; } }
        return null;
      };
      if (S.settings.appearance.devMode === true && AR.Pocket && AR.Pocket.storageBreakdown) {
        Promise.resolve(AR.Pocket.storageBreakdown()).then(function (pb) {
          if (!stCard.isConnected) { return; }
          var pc = findCat('pocket');
          if (pc) {
            pc.pending = false;
            if (pb) {
              pc.bytes = (pb.indexBytes || 0) + (pb.localBytes || 0);
              pc.cnt = (pb.itemCount || 0) + ' 条 · ' + (pb.localFileCount || 0) + ' 个本地文件';
            } else {
              pc.cnt = '0 条';
            }
            drawSt(quotaStr);
          }
        }, function () {
          var pc = findCat('pocket');
          if (pc) { pc.pending = false; pc.cnt = '0 条'; }
        });
      }
      if (AR.Whisper && AR.Whisper.storageBreakdown) {
        Promise.resolve(AR.Whisper.storageBreakdown()).then(function (wb) {
          if (!stCard.isConnected) { return; }
          var wt = findCat('wtext'), wm = findCat('wmedia'), tr = findCat('trash'), cf = findCat('cfg');
          if (wb) {
            if (wt) {
              wt.bytes = wb.textBytes || 0;
              wt.cnt = (wb.locked ? '含已上锁密文 · ' : '') + (wb.entryCount != null ? (wb.entryCount + ' 篇') : '加密存储');
            }
            if (wm) {
              wm.bytes = wb.mediaBytes || 0;
              wm.cnt = (wb.mediaCount || 0) + ' 个附件' + (wb.thumbBytes ? ('（含缓存 ' + fmtBytes(wb.thumbBytes) + '）') : '');
              wm.pending = false;
            }
            if (tr) { tr.bytes = bytesTrash + (wb.trashBytes || 0); }
            if (cf) { cf.bytes = bytesCfg + (wb.backupBytes || 0); }
          } else if (wm) {
            wm.pending = false;
            wm.cnt = '0 个附件';
          }
          drawSt(quotaStr);
          finishQuota();
        }, function () {
          if (!stCard.isConnected) { return; }
          var wm2 = findCat('wmedia');
          if (wm2) { wm2.pending = false; wm2.cnt = '读取失败'; }
          drawSt(quotaStr);
          finishQuota();
        });
      } else {
        var wm3 = findCat('wmedia');
        if (wm3) { wm3.pending = false; wm3.cnt = '0 个附件'; }
        drawSt('');
        finishQuota();
      }
    }
    paintStorageCard();

    return panel('存储与重置', box, 'data');
  }

  /**
   * 清空所有数据：二道确认 —— 必须**按住 3 秒**才会执行，中途松手立刻取消。
   * （单击不行、连点也不行，避免误触把课表清掉。）
   */
  function openResetHoldModal() {
    var HOLD_MS = 3000;
    var body = el('<div>'
      + '<p class="muted">清空后课程、作息、设置都会恢复初始状态，且无法撤销。'
      + '建议先在「导入与同步」里导出一份配置文件再操作。</p>'
      + '<button class="hold-btn" type="button" id="resetHold">'
      + '<span class="hold-fill"></span><span class="hold-label">按住 3 秒清空</span></button>'
      + '<p class="muted" id="resetHoldTip">按住不放，进度条走满才会执行；中途松手自动取消。</p>'
      + '</div>');
    var btn = null;
    var label = null;
    var tip = null;
    var raf = null;
    var startAt = 0;
    var fired = false;
    var disposed = false;

    function paint(p) {
      if (!btn || !label) { return; }
      btn.style.setProperty('--hold', (p * 100).toFixed(1) + '%');
      var left = Math.max(0, Math.ceil((HOLD_MS * (1 - p)) / 1000));
      label.textContent = p >= 1 ? '正在清空…' : ('按住 3 秒清空' + (p > 0 ? '（' + left + '）' : ''));
    }
    function tick() {
      if (disposed || fired) { raf = null; return; }
      var p = Math.min(1, (Date.now() - startAt) / HOLD_MS);
      paint(p);
      if (p >= 1) {
        if (!fired && !disposed) { fired = true; raf = null; doReset(); }
        return;
      }
      raf = requestAnimationFrame(tick);
    }
    function start(ev) {
      if (fired || disposed) { return; }
      if (ev && ev.preventDefault) { ev.preventDefault(); }
      startAt = Date.now();
      btn.classList.add('holding');
      if (tip) { tip.textContent = '松开就会取消，坚持按住 3 秒…'; }
      if (raf) { cancelAnimationFrame(raf); }
      raf = requestAnimationFrame(tick);
      AR.Bridge.haptic('light', btn);
    }
    function stop() {
      if (fired) { return; }
      if (raf) { cancelAnimationFrame(raf); raf = null; }
      btn.classList.remove('holding');
      paint(0);
      if (tip) { tip.textContent = '已取消，数据没有变动。可以再按住 3 秒重新确认。'; }
    }
    function onWinBlur() { stop(); }
    function onVisChange() { if (document.hidden) { stop(); } }
    function cleanup() {
      disposed = true;
      stop();
      try { window.removeEventListener('blur', onWinBlur); } catch (eB) { }
      try { document.removeEventListener('visibilitychange', onVisChange); } catch (eV) { }
    }
    function doReset() {
      if (disposed) { return; }
      cleanup();
      btn.classList.remove('holding');
      paint(1);
      AR.Bridge.haptic('warn', btn);
      if (AR.History && AR.History.recordCheckpoint) {
        AR.History.recordCheckpoint('清空所有数据前备份');
      }
      AR.Store.reset(true);
      syncRemindersSafe();
      AR.UI.applyTheme(); AR.UI.applyGlass(); AR.UI.applyMotion();
      if (AR.UI.applyFontScale) { AR.UI.applyFontScale(); }
      syncWidgetAppearance();
      AR.UI.closeModal();
      renderSettings();
      refreshAll();
      AR.UI.toast('已清空所有数据');
    }

    AR.UI.openModal({
      title: '清空所有数据？', sub: '需要长按 3 秒二次确认',
      body: body,
      onDismiss: cleanup,
      actions: [{ label: '取消', onClick: function (c) { cleanup(); c(); } }]
    });

    btn = $('resetHold');
    label = btn.querySelector('.hold-label');
    tip = body.querySelector('#resetHoldTip');
    window.addEventListener('blur', onWinBlur);
    document.addEventListener('visibilitychange', onVisChange);

    btn.addEventListener('pointerdown', start);
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointerleave', stop);
    btn.addEventListener('pointercancel', stop);
    // 老 WebView 兜底：没有 Pointer Events 时用 touch/mouse
    if (!window.PointerEvent) {
      btn.addEventListener('touchstart', start);
      btn.addEventListener('touchend', stop);
      btn.addEventListener('touchcancel', stop);
      btn.addEventListener('mousedown', start);
      btn.addEventListener('mouseup', stop);
      btn.addEventListener('mouseleave', stop);
    }
    // 键盘可达性：空格/回车按住也算
    btn.addEventListener('keydown', function (ev) { if ((ev.key === ' ' || ev.key === 'Enter') && !fired && !raf) { start(ev); } });
    btn.addEventListener('keyup', function (ev) { if (ev.key === ' ' || ev.key === 'Enter') { stop(); } });
  }

  /* 8 · 关于与帮助 */
  function panelAbout() {
    var box = el('<div></div>');
    var plat = AR.Bridge.platform();
    box.appendChild(el('<p class="muted">Allegro v' + AR.Const.APP_VERSION + ' · '
      + (plat === 'android' ? 'Android' : (plat === 'windows' ? 'Windows' : (plat === 'macos' ? 'macOS' : '浏览器预览')))
      + (AR.Bridge.deviceName() ? ' · ' + esc(AR.Bridge.deviceName()) : '')
      + (AR.Bridge.sdkInt() ? ' · API ' + AR.Bridge.sdkInt() : '') + '</p>'));
    box.appendChild(el('<p class="muted">versionCode ' + esc(AR.Const.APP_VERSION_CODE || '-')
      + ' · Build Time ' + esc(AR.Const.APP_BUILD_TIME || '-') + '</p>'));
    box.appendChild(el('<p class="muted">数据格式 v' + AR.Const.SCHEMA_VERSION
      + ' · 导入格式 ' + ((AR.MdParse && AR.MdParse.PARSE_VERSION) || 'v1') + ' · 提示词 ' + ((AR.Prompt && AR.Prompt.version) || '-') + '</p>'));
    var row = el('<div class="row gap">'
      + '<button class="btn" type="button" id="stOnboarding">重新观看引导</button>'
      + '<button class="btn" type="button" id="stPrompt">查看固定提示词</button></div>');
    box.appendChild(row);
    row.querySelector('#stOnboarding').addEventListener('click', function () { AR.Panels.startOnboarding(true); });
    row.querySelector('#stPrompt').addEventListener('click', function () {
      AR.UI.show('import');
      setTimeout(function () { document.querySelector('[data-tab="prompt"]').click(); }, 100);
    });

    /**
     * 开源地址：项目已发布在 GitHub，这里给一个可点的入口
     * （Android 交给系统浏览器，Windows 交给默认浏览器）。
     */
    var repoBox = el('<div class="repo-box">'
      + '<div class="repo-title">项目已开源</div>'
      + '<div class="repo-url">' + esc(REPO_URL) + '</div>'
      + '<div class="row gap" style="margin-top:10px">'
      + '<button class="btn primary" type="button" id="stRepo">在浏览器中打开</button>'
      + '<button class="btn" type="button" id="stRepoCopy">复制地址</button></div></div>');
    box.appendChild(repoBox);
    repoBox.querySelector('#stRepo').addEventListener('click', function () {
      AR.Bridge.haptic('light', repoBox.querySelector('#stRepo'));
      AR.Bridge.openUrl(REPO_URL);
    });
    repoBox.querySelector('#stRepoCopy').addEventListener('click', function () {
      AR.Bridge.copy(REPO_URL);
    });
    // 地址本身也可以直接点
    repoBox.querySelector('.repo-url').addEventListener('click', function () {
      AR.Bridge.haptic('light', repoBox);
      AR.Bridge.openUrl(REPO_URL);
    });

    /* ── 更新（v0.4.1）：默认不自动检查 ───────────────────── */
    var ust = updateState();
    box.appendChild(el('<h3 class="set-sub">更新</h3>'));
    box.appendChild(el('<p class="muted" style="margin:0 0 6px">当前版本 v' + esc(AR.Const.APP_VERSION)
      + ' · 上次检查：' + (ust.lastAt ? esc(String(ust.lastAt).slice(0, 16).replace('T', ' ')) : '还没检查过') + '</p>'));
    box.appendChild(rowSwitch('自动检查更新',
      '默认关闭。打开后按下面的频率，在启动时静默检查一次（发现新版才提示）',
      !!ust.auto, function (v) {
        ust.auto = v;
        AR.Store.save(true);
        AR.Bridge.haptic('light', $('settingsGrid'));
        renderSettings();
      }));
    if (ust.auto) {
      box.appendChild(el('<div class="field-label" style="margin-top:10px">检查频率</div>'));
      box.appendChild(segmented([
        { label: '每周', value: 'week' }, { label: '每月', value: 'month' }
      ], ust.every || 'week', function (v) {
        ust.every = v;
        AR.Store.save(true);
        AR.Bridge.haptic('light', $('settingsGrid'));
        renderSettings();
      }));
    }
    var chkBtn = el('<button class="btn primary" type="button" id="stCheckUpdate" style="margin-top:10px">检查更新</button>');
    chkBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', chkBtn);
      checkUpdate(true);
    });
    box.appendChild(chkBtn);

    /* ── 通知自检 / 后台保护（v0.5.2 从「提醒与通知」挪到关于页）── */
    box.appendChild(notifDiagBlock(el('<div></div>')));

    box.appendChild(el('<p class="muted" style="margin-top:10px">本应用平时不联网、不收集数据；'
      + '只有你点「检查更新」或打开上面的自动检查时，才会去查一次发布页。'
      + '所有内容保存在本机，导出的配置文件和备份由你自己保管。</p>'));
    return panel('关于与帮助', box, 'about');
  }

  /* ══════════════════════════ 首次引导 ══════════════════════════ */

  var obStep = 0;
  var OB_STEPS = 3;
  var obPrevFocus = null;

  function startOnboarding(force) {
    ensure();
    if (!force && S.settings.onboardingCompletedAt) { return; }
    obStep = 0;
    try { obPrevFocus = document.activeElement; } catch (e) { obPrevFocus = null; }
    var host = $('onboarding');
    var card = $('obCard');
    if (card) {
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.setAttribute('aria-label', '首次使用引导');
      card.setAttribute('tabindex', '-1');
    }
    if (host) { host.hidden = false; }
    renderOnboarding();
    // 和弹窗用同一套进场动画（同一个关键帧 / 曲线 / 时长）
    if (AR.UI.popIn && card) { AR.UI.popIn(card, 'in'); }
    if (card) {
      setTimeout(function () {
        var nextBtn = card.querySelector('#obNext');
        try { (nextBtn || card).focus(); } catch (e) { }
      }, 40);
    }
  }

  function renderOnboarding() {
    var card = $('obCard');
    card.innerHTML = '';
    var html = obStepHtml(obStep);

    var topBar = '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px">'
      + '<span class="muted" style="font-size:12px;font-variant-numeric:tabular-nums">步骤 ' + (obStep + 1) + ' / ' + OB_STEPS + '</span>'
      + '<button class="chip-btn" type="button" id="obSkip">跳过</button></div>';

    var dots = '<div class="ob-dots">';
    for (var i = 0; i < OB_STEPS; i++) { dots += '<i class="' + (i === obStep ? 'on' : '') + '"></i>'; }
    dots += '</div>';

    // 底部操作条固定在卡片右下角（内容再长也不用滚到底才能点「下一步」）
    var foot = '<div class="ob-foot">' + dots
      + '<div class="ob-actions">'
      + (obStep > 0 ? '<button class="btn" type="button" id="obPrev">上一步</button>' : '')
      + '<button class="btn primary" type="button" id="obNext">' + (obStep === OB_STEPS - 1 ? '开始使用' : '下一步') + '</button>'
      + '</div></div>';

    card.innerHTML = topBar + '<div class="ob-scroll">' + html + '</div>' + foot;
    bindOnboarding();
    if (AR.Pickers && AR.Pickers.enhance) {
      try { AR.Pickers.enhance(card); } catch (eObP) { }
    }
  }

  /** 每一步的正文：3 步精简闭环（欢迎与恢复 → 学期与布局 → 导课表/演示） */
  function obStepHtml(step) {
    if (step === 0) {
      return '<h2 class="ob-step-title">欢迎使用 Allegro</h2>'
        + '<p class="ob-step-sub">本地优先的课表、日程与任务管理。数据默认保存在你的设备上，'
        + '也支持可选的端到端加密云同步（服务器仅存密文）或配置文件备份迁移。</p>'
        + '<div class="ob-features">'
        + '<div class="ob-feature"><div class="icon">' + setIconBadge('course') + '</div><div class="t">今日与周表</div><div class="d">本周概览、今日日程、最近的课与完整周表，点任意卡片查看详情</div></div>'
        + '<div class="ob-feature"><div class="icon">' + setIconBadge('spark') + '</div><div class="t">AI 快速排课</div><div class="d">复制固定提示词交给 AI 识别课表截图，粘回来一键生成</div></div>'
        + '<div class="ob-feature"><div class="icon">' + setIconBadge('work') + '</div><div class="t">任务与打卡</div><div class="d">往左划或往右划即可记次打卡，支持日程总览与数据统计</div></div>'
        + '<div class="ob-feature"><div class="icon">' + setIconBadge('syncdata') + '</div><div class="t">多端加密同步</div><div class="d">可选端到端加密云同步，或导入/导出配置文件无痛换设备</div></div>'
        + '</div>'
        + '<div class="mini-nav" style="margin-top:12px">'
        + '<button class="btn" type="button" id="obCloudSync">已有云同步，立即连接</button>'
        + '<button class="btn" type="button" id="obImportBackup">导入备份配置</button>'
        + '</div>';
    }
    if (step === 1) {
      return '<h2 class="ob-step-title">学期信息与布局</h2>'
        + '<p class="ob-step-sub">填写开学第一周周一与学校信息，稍后可在设置中调整。</p>'
        + '<div class="field"><label class="field-label">大学名称</label>'
        + '<input class="input" id="obUni" value="' + esc(S.settings.integration.university) + '" placeholder="例如：XX大学"></div>'
        + '<div class="field"><label class="field-label">所在城市</label>'
        + '<input class="input" id="obCity" value="' + esc(S.settings.integration.city) + '" placeholder="例如：北京市"></div>'
        + '<div class="field"><label class="field-label">开学第一周周一</label>'
        + '<input class="input" id="obStart" type="date" value="' + esc(AR.Store.currentSemester().startDate) + '"></div>'
        + '<div class="field-label" style="margin-top:12px">首页布局</div>'
        + '<div class="preset-cards" id="obPresets">'
        + presetCard('dual-horizontal', '左右', '左侧本周概览与今日日程，右侧最近的课')
        + '</div>'
        + '<div class="layout-preview" style="height:96px;margin-top:10px" id="obPreview">'
        + '<div class="pv pv-week"><span>本周</span></div><div class="pv pv-today"><span>今日</span></div>'
        + '<div class="pv pv-next"><span>最近</span></div></div>';
    }
    return '<h2 class="ob-step-title">把课表装进来</h2>'
      + '<p class="ob-step-sub">最省事的流程：复制提示词 → 连同课表截图发给 AI → '
      + '把回复粘贴到「导入 → 课表文本」应用即可；也可以手动录入或先看演示课表。</p>'
      + '<div class="mini-nav">'
      + '<button class="btn primary" type="button" id="obCopyPrompt">复制提示词</button>'
      + '<button class="btn" type="button" id="obGoImport">去导入课表</button>'
      + '<button class="btn" type="button" id="obDemo">先看演示课表</button>'
      + '</div>'
      + '<p class="muted" style="margin-top:12px">进入后可在「设置 → 我的模块」自由组合任务、作业、日程与关键时间点等模块；'
      + '随时可在「设置 → 关于与帮助」重新观看引导。</p>';
  }

  function presetCard(value, name, desc) {
    var active = true;
    var thumb = '<span class="preset-thumb" style="display:flex">'
      + '<span class="tb-col" style="display:flex"><span class="tb" style="display:block;flex:1"></span><span class="tb" style="display:block;flex:1.6"></span></span>'
      + '<span class="tb" style="display:block;flex:1.2"></span></span>';
    return '<button type="button" class="preset-card' + (active ? ' active' : '') + '" data-preset="' + value
      + '" aria-pressed="' + (active ? 'true' : 'false')
      + '" style="text-align:left;width:100%;font:inherit;color:inherit">'
      + thumb
      + '<span class="name" style="display:block">' + esc(name) + '</span>'
      + '<span class="desc" style="display:block">' + esc(desc) + '</span></button>';
  }

  function bindOnboarding() {
    var card = $('obCard');
    var skip = card.querySelector('#obSkip');
    if (skip) {
      skip.addEventListener('click', function () {
        AR.Bridge.haptic('light', skip);
        finishOnboarding(true);
      });
    }
    var prev = card.querySelector('#obPrev');
    if (prev) {
      prev.addEventListener('click', function () {
        saveOnboardingStep();
        obStep--;
        renderOnboarding();
      });
    }
    var next = card.querySelector('#obNext');
    if (next) {
      next.addEventListener('click', function () {
        saveOnboardingStep();
        AR.Bridge.haptic('light', next);
        if (obStep >= OB_STEPS - 1) { finishOnboarding(false); return; }
        obStep++;
        renderOnboarding();
      });
    }
    // Step 0：老用户快速恢复入口
    var cs = card.querySelector('#obCloudSync');
    if (cs) {
      cs.addEventListener('click', function () {
        finishOnboarding(true);
        AR.UI.show('settings');
        openCloudSyncConfig();
      });
    }
    var ib = card.querySelector('#obImportBackup');
    if (ib) {
      ib.addEventListener('click', function () {
        finishOnboarding(true);
        AR.UI.show('import');
        setTimeout(function () {
          var tab = document.querySelector('[data-tab="json"]');
          if (tab) { tab.click(); }
        }, 80);
      });
    }
    // Step 1：布局卡片
    var cards = card.querySelectorAll('.preset-card');
    for (var i = 0; i < cards.length; i++) {
      cards[i].addEventListener('click', function (ev) {
        var v = ev.currentTarget.getAttribute('data-preset');
        S.settings.layout.preset = v;
        AR.Store.save(true);
        AR.UI.setPreset(v, true);
        for (var j = 0; j < cards.length; j++) {
          var on = (cards[j] === ev.currentTarget);
          cards[j].classList.toggle('active', on);
          cards[j].setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        AR.Bridge.haptic('medium', ev.currentTarget);
        drawObPreview();
      });
    }
    // Step 2：导入动作
    var cp = card.querySelector('#obCopyPrompt');
    if (cp) { cp.addEventListener('click', function () { AR.Bridge.copy(AR.Prompt.text); }); }
    var gi = card.querySelector('#obGoImport');
    if (gi) {
      gi.addEventListener('click', function () {
        finishOnboarding(false);
        AR.UI.show('import');
      });
    }
    var dm = card.querySelector('#obDemo');
    if (dm) {
      dm.addEventListener('click', function () {
        if (AR.Store && AR.Store.loadDemoSemester) {
          AR.Store.loadDemoSemester();
          if (AR.UI && AR.UI.afterSemesterSwitch) { AR.UI.afterSemesterSwitch(); }
          refreshAll();
          finishOnboarding(false);
          AR.UI.toast('已载入独立演示学期');
        } else {
          AR.UI.toast('演示模块未就绪');
        }
      });
    }
    if (obStep === 1) { requestAnimationFrame(function () { drawObPreview(); }); }
  }

  function drawObPreview() {
    var box = $('obPreview');
    if (!box) { return; }
    var W = box.clientWidth, H = box.clientHeight, gap = 4;
    var a = { l: 0, t: 0, w: W * 0.62, h: H * 0.42 };
    var b = { l: 0, t: H * 0.42 + gap, w: W * 0.62, h: H * 0.58 - gap };
    var c = { l: W * 0.64, t: 0, w: W * 0.36, h: H };
    setPreview('pv-week', a);
    setPreview('pv-today', b);
    setPreview('pv-next', c);
  }

  function saveOnboardingStep() {
    if (obStep === 1) {
      var s = AR.Store.get();
      if ($('obUni')) { s.settings.integration.university = $('obUni').value; }
      if ($('obCity')) { s.settings.integration.city = $('obCity').value; }
      if ($('obStart')) {
        var sem = AR.Store.currentSemester();
        var nextStart = String($('obStart').value || '').trim();
        if (sem && nextStart && isValidDateKey(nextStart)) {
          if (AR.Store.updateSemester) {
            AR.Store.updateSemester(sem.id, { startDate: nextStart });
          } else {
            sem.startDate = nextStart;
            sem.updatedAt = new Date().toISOString();
          }
          syncRemindersSafe();
        }
      }
      AR.Store.save(true);
    }
  }

  function finishOnboarding(skipped) {
    saveOnboardingStep();
    S = AR.Store.get();
    S.settings.onboardingCompletedAt = new Date().toISOString();
    AR.Store.save(true);
    $('onboarding').hidden = true;
    AR.Bridge.haptic('medium', $('zoneNext'));
    AR.UI.applyTheme();
    AR.UI.applyLayout(true);
    AR.UI.renderToday();
    syncRemindersSafe();
    try { if (AR.Sync && AR.Sync.maybeAuto) { AR.Sync.maybeAuto(); } } catch (eS) { }
    if (obPrevFocus && typeof obPrevFocus.focus === 'function') {
      try { obPrevFocus.focus(); } catch (e) { }
    }
    obPrevFocus = null;
    if (!skipped) { AR.UI.toast('欢迎使用 Allegro'); }
  }

  /* ── 通用刷新 ─────────────────────────────────────────────── */

  function refreshContentViews(opts) {
    ensure();
    if (AR.UI.syncCustomTabNav) { AR.UI.syncCustomTabNav(); }
    if (!(opts && opts.skipToday)) { AR.UI.renderToday(); }
    AR.UI.renderWeek();
    if (AR.UI.refreshHomeworkPanels) { AR.UI.refreshHomeworkPanels(); }
    if (AR.UI.currentView() === 'import') { renderEventList(); }
    if (AR.UI.currentView() === 'custom' && AR.UI.renderCustom) { AR.UI.renderCustom(); }
  }

  function refreshAll(opts) {
    refreshContentViews(opts);
    if (AR.UI.currentView() === 'settings') { renderSettings(); }
  }

  AR.Panels = {
    renderImport: renderImport,
    renderSettings: renderSettings,
    openSettingsCat: openSettingsCat,
    openSettingsFromExternal: openSettingsFromExternal,
    resetSettingsHome: resetSettingsHome,
    backStep: settingsBackStep,
    settingsBackStep: settingsBackStep,
    settingsGoHome: settingsGoHome,
    syncWidgetAppearance: syncWidgetAppearance,
    /** 长按底部导航「设置」→ 开 / 关开发者模式（ui.js 启动时绑一次） */
    bindSettingsLongPress: bindSettingsLongPress,
    checkUpdate: checkUpdate,
    autoCheckUpdate: autoCheckUpdate,
    versionNewer: versionNewer,
    startOnboarding: startOnboarding,
    openSemesterSetup: openSemesterSetup,
    openSemesterManager: function () {
      var prev = (AR.UI && AR.UI.currentView) ? AR.UI.currentView() : '';
      if (prev && prev !== 'settings') {
        openSettingsFromExternal(
          { cat: 'course', sub: 'semesters' },
          { type: 'view', view: prev, label: VIEW_BACK_LABELS[prev] || '上一页' }
        );
      } else {
        openScheduleSub('semesters');
      }
    },
    openNewSemesterModal: function (onDone) { openSemesterFormModal('new', null, onDone); },
    openSemesterEditModal: function (sem, onDone) { openSemesterFormModal('edit', sem, onDone); },
    openSemesterDeleteModal: function (sem, onDone) { openSemesterDeleteModal(sem, onDone); },
    handleJsonText: handleJsonText,
    serializeParsed: serializeParsed,
    quickAddCourse: quickAddCourse,
    quickAddEvent: quickAddEvent,
    openCourseManageModal: openCourseManageModal,
    openExistingBlockConflictModal: openExistingBlockConflictModal,
    renderTaskList: renderTaskList,
  renderKeyDateList: renderKeyDateList, openKeyDateEdit: openKeyDateEdit,
  renderLongTaskList: renderLongTaskList,
    refreshAll: refreshAll
  };
})();
