/* ──────────────────────────────────────────────────────────────
   Allegro · 提醒调度（真实系统通知）

   v0.5.1 起支持四类提醒，合并成一个数组下发，原生不关心来源：
     ① 课程提醒    —— 每门课可单独设提前量（-1 = 关闭）
     ② 每日定时    —— 每天 1~4 个时间点，汇总今天还差多少
     ③ 任务专属    —— 某个任务单独的时间点（单任务卡）
     ④ 作业到期    —— 旧作业条目（带日期）到期前 N 小时

   分工：
     · 本文件只做纯计算 + 一次下发给 AR.Bridge.scheduleReminders
     · 原生侧负责权限、渠道、闹钟、点开跳转
     · 排程范围：未来 7 天（重启后系统清空闹钟，开机广播会重新拉起）

   注意：只有 Android 才有这套桥；Windows / 纯网页静默跳过。
   ────────────────────────────────────────────────────────────── */

(function () {
  'use strict';

  var DAYS_AHEAD = 7;
  var DEBOUNCE_MS = 600;
  var MAX_ENTRIES = 512;
  var MIN_LEAD_MS = 30 * 1000;
  var MAX_DAILY_TIMES = 4;
  var DEFAULT_DUE_HOURS = 24;
  var MAX_PAYLOAD_BYTES = 220 * 1024;
  var PERM_WARN_KEY = 'allegro.reminders.permWarnAt.v1';
  var PERM_WARN_COOLDOWN_MS = 6 * 3600 * 1000;

  var timer = null;
  var lastResult = '';        // 上一次 scheduleReminders 的原生返回值
  var lastResultAt = 0;
  var lastErrToastMsg = '';
  var lastErrToastAt = 0;
  var tickTimer = null;            // Windows：前台轮询（Android 用系统闹钟，不需要）
  var FIRED_KEY = 'allegro.reminders.fired.v1';
  var FIRED_KEEP_MS = 3 * 86400000;

  /** 读「已弹过」的记录（只留最近 3 天，防存档无限涨） */
  function loadFired() {
    try {
      var raw = localStorage.getItem(FIRED_KEY);
      var o = raw ? JSON.parse(raw) : {};
      var now = Date.now();
      var cut = now - FIRED_KEEP_MS;
      var out = {};
      for (var k in o) {
        if (Object.prototype.hasOwnProperty.call(o, k) && Number(o[k]) > cut) { out[k] = Number(o[k]); }
      }
      return out;
    } catch (e) { return {}; }
  }
  function saveFired(o) {
    try { localStorage.setItem(FIRED_KEY, JSON.stringify(o)); } catch (e) { }
  }

  function notifSettings() {
    try {
      var s = AR.Store.get();
      return (s && s.settings && s.settings.notifications) || {};
    } catch (e) { return {}; }
  }

  function enabled() { return notifSettings().enabled === true; }

  function dailyCfg() {
    try {
      if (AR.Store.notifDaily) { return AR.Store.notifDaily(); }
    } catch (e) { }
    return { enabled: false, times: [], mode: 'pending', skipWhenDone: true, includeEvents: true, weekdaysOnly: false };
  }

  function anyEnabled() { return enabled() || dailyCfg().enabled; }

  function leadMinutes() {
    var n = Number(notifSettings().defaultOffset);
    if (!isFinite(n) || n <= 0) { return 15; }
    return Math.max(5, Math.min(60, Math.round(n)));
  }

  /** 'HH:MM' → 当天 epoch 毫秒；解析失败返回 0 */
  function msOf(day, hm) {
    if (!day || !hm) { return 0; }
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hm));
    if (!m) { return 0; }
    var h = Number(m[1]), mi = Number(m[2]);
    if (!isFinite(h) || !isFinite(mi) || h > 23 || mi > 59) { return 0; }
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, mi, 0, 0).getTime();
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  /** 时间点规范化：去重、排序、最多 MAX_DAILY_TIMES 个 */
  function normTimes(list) {
    var out = [], seen = {};
    var arr = Array.isArray(list) ? list : [];
    for (var i = 0; i < arr.length; i++) {
      var m = /^(\d{1,2}):(\d{2})$/.exec(String(arr[i] || ''));
      if (!m) { continue; }
      var h = Number(m[1]), mi = Number(m[2]);
      if (!isFinite(h) || !isFinite(mi) || h > 23 || mi > 59) { continue; }
      var key = pad2(h) + ':' + pad2(mi);
      if (seen[key]) { continue; }
      seen[key] = 1;
      out.push(key);
    }
    out.sort();
    return out.slice(0, MAX_DAILY_TIMES);
  }

  /** 任务是否「有计划」（有目标或有节奏）—— 用于「没有计划的任务是否通知」 */
  function isPlannedTask(t) {
    if (!t) { return false; }
    if (t.goal && Number(t.goal.target) > 0) { return true; }
    var c = t.cadence || {};
    return !!c.type && c.type !== 'unlimited';
  }

  /**
   * 某任务在某天的进度（v0.5.1c 修正口径）。
   *
   * 以前分母取的是「当天要做几次」，于是「目标 30 页、每天 1 次」会显示 0/1，
   * 而且打 1 页就判完成。现在的口径：
   *   · 周任务 → 本周已完成 / 本周目标
   *   · 有 goal.target → 当天累计 / 目标量
   *   · 都没有 → 当天累计 / 当天要求的次数（Infinity 记作 1）
   */
  function taskProgress(t, day) {
    var key = AR.Util.dateKey(day);
    var sum = 0;
    try { sum = AR.Store.todoDaySum(t, key); } catch (e) { sum = 0; }
    var unit = (t && t.goal && t.goal.unit) || '';
    var goalTarget = (t && t.goal && Number(t.goal.target)) || 0;
    var pr = null;
    try { pr = AR.Store.todoProgress ? AR.Store.todoProgress(t, day) : null; } catch (e) { pr = null; }
    if (pr && pr.periodUnit === '本周') {
      var pt = Number(pr.periodGoal) || goalTarget || 1;
      var pd = Number(pr.periodDone) || 0;
      return { done: pd, target: pt, unit: unit, pending: pd < pt, weekly: true };
    }
    if (pr && isFinite(pr.required) && Number(pr.required) === 0) {
      return { done: sum, target: 0, unit: unit, pending: false, weekly: false };
    }
    if (goalTarget > 0) {
      return { done: sum, target: goalTarget, unit: unit, pending: sum < goalTarget, weekly: false };
    }
    var req = (pr && isFinite(pr.required)) ? Number(pr.required) : 1;
    if (!(req > 0)) { req = 1; }
    return { done: sum, target: req, unit: unit, pending: sum < req, weekly: false };
  }

  /** 当天有几条日程 */
  function dayEventCount(day) {
    var key = AR.Util.dateKey(day);
    var s = null;
    try { s = AR.Store.get(); } catch (e) { return 0; }
    var list = (s && s.events) || [];
    var n = 0;
    for (var i = 0; i < list.length; i++) {
      var ev = list[i];
      if (!ev || ev.deletedAt || ev.archived) { continue; }
      if (String(ev.date || '') === key) { n++; }
    }
    return n;
  }

  /** 当天作业：从布置日起每天提醒，按逾期/今日/更早排序 */
  function assignmentsFor(day) {
    var key = AR.Util.dateKey(day);
    var floorKey = AR.Util.dateKey(AR.Util.addDays(day, -30));
    var list = [];
    try { list = AR.Store.taskList() || []; } catch (e) { list = []; }
    var out = [];
    for (var i = 0; i < list.length && out.length < 300; i++) {
      var a = list[i];
      if (!a || a.deletedAt || a.done) { continue; }
      var dk = String(a.date || '');
      if (!dk || dk > key || dk < floorKey) { continue; }
      var due = a.dueDate || '';
      var overdue = !!(due && due < key);
      var dueToday = !!(due && due === key);
      out.push({
        id: a.id, text: a.text || '作业', day: dk,
        courseId: a.courseId || '', dueDate: due,
        overdue: overdue, dueToday: dueToday,
        rank: overdue ? 0 : (dueToday ? 1 : (dk === key ? 2 : 3))
      });
    }
    out.sort(function (a, b) {
      if (a.rank !== b.rank) { return a.rank - b.rank; }
      return String(a.day).localeCompare(String(b.day));
    });
    return out;
  }

  /** 是否处在夜间免打扰窗口内（默认 23:00–07:30；7:30 整点允许唤醒通过） */
  function inQuietWindow(hmStr, dl) {
    if (!dl || dl.quietEnabled === false) { return false; }
    var mCur = /^(\d{1,2}):(\d{2})$/.exec(String(hmStr || ''));
    if (!mCur) { return false; }
    var curMin = Number(mCur[1]) * 60 + Number(mCur[2]);
    var ms = /^(\d{1,2}):(\d{2})$/.exec(String(dl.quietStart || '23:00'));
    var me = /^(\d{1,2}):(\d{2})$/.exec(String(dl.quietEnd || '07:30'));
    var sMin = ms ? (Number(ms[1]) * 60 + Number(ms[2])) : (23 * 60);
    var eMin = me ? (Number(me[1]) * 60 + Number(me[2])) : (7 * 60 + 30);
    if (sMin === eMin) { return false; }
    if (sMin > eMin) { return curMin >= sMin || curMin < eMin; }
    return curMin >= sMin && curMin < eMin;
  }

  function hmOfMs(ms) {
    var dt = new Date(ms);
    return pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
  }

  function clipTxt(s, maxLen) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    if (!s || s.length <= maxLen) { return s; }
    return s.slice(0, Math.max(1, maxLen - 1)) + '…';
  }

  /** 当天的课（真实课程，不是日程） */
  function dayClasses(day) {
    try {
      if (!AR.Schedule || !AR.Schedule.dayItems) { return []; }
      var sem = null;
      try { sem = AR.Store.currentSemester(); } catch (e) { }
      return AR.Schedule.dayItems(day, sem) || [];
    } catch (e) { return []; }
  }

  /** 当天未归档日程（含星标/类型标记） */
  function dayEvents(day) {
    var key = AR.Util.dateKey(day);
    var st = null;
    try { st = AR.Store.get(); } catch (e) { return []; }
    var list = (st && st.events) || [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var ev = list[i];
      if (!ev || ev.deletedAt || ev.archived) { continue; }
      if (String(ev.date || '') !== key) { continue; }
      var isExam = (ev.type === 'exam') || (ev.type === 'quiz');
      out.push({
        id: ev.id, text: ev.title || '日程', start: ev.start || '', end: ev.end || '',
        type: ev.type || '', star: !!ev.star, isExam: isExam, place: ev.location || ''
      });
    }
    out.sort(function (a, b) {
      if (a.isExam !== b.isExam) { return a.isExam ? -1 : 1; }
      if (a.star !== b.star) { return a.star ? -1 : 1; }
      return String(a.start).localeCompare(String(b.start));
    });
    return out;
  }

  /** 当天快照：待办任务（按完成比例升序）/ 已完成数 / 作业 / 课 / 日程 */
  function daySnapshot(day) {
    var dl = dailyCfg();
    var dayKey = AR.Util.dateKey(day);
    var tomKey = AR.Util.dateKey(AR.Util.addDays(day, 1));
    var tasks = [];
    try { tasks = AR.Store.todoList() || []; } catch (e) { tasks = []; }
    var pend = [], doneCount = 0, muted = 0, unplanned = 0;
    for (var i = 0; i < tasks.length && (pend.length + doneCount) < 80; i++) {
      var t = tasks[i];
      if (!t || t.archived) { continue; }
      var nf = { times: [], mute: false, onlyWhenPending: true };
      try { if (AR.Store.taskNotif) { nf = AR.Store.taskNotif(t.id); } } catch (e) { }
      if (nf.mute) { muted++; continue; }
      var due = (t.due && /^\d{4}-\d{2}-\d{2}$/.test(String(t.due))) ? String(t.due) : '';
      var dueOverdue = !!(due && due < dayKey);
      var dueToday = !!(due && due === dayKey);
      var dueTomorrow = !!(due && due === tomKey);
      var hasUrgentDue = dueOverdue || dueToday || dueTomorrow;
      if (!isPlannedTask(t) && !dl.includeUnplanned && !hasUrgentDue) { unplanned++; continue; }
      var pr = taskProgress(t, day);
      var item = {
        id: t.id,
        text: t.text || '任务',
        done: pr.done,
        target: pr.target,
        unit: pr.unit,
        pending: pr.pending,
        ratio: pr.target > 0 ? (pr.done / pr.target) : 0,
        due: due,
        dueOverdue: dueOverdue,
        dueToday: dueToday,
        dueTomorrow: dueTomorrow,
        hasOwnTimes: !!(nf.times && nf.times.length)
      };
      if (pr.pending) { pend.push(item); } else { doneCount++; }
    }
    pend.sort(function (a, b) {
      var ra = a.dueOverdue ? 0 : (a.dueToday ? 1 : (a.dueTomorrow ? 2 : 3));
      var rb = b.dueOverdue ? 0 : (b.dueToday ? 1 : (b.dueTomorrow ? 2 : 3));
      if (ra !== rb) { return ra - rb; }
      return a.ratio - b.ratio;
    });
    return {
      tasks: pend, doneCount: doneCount, muted: muted, unplanned: unplanned,
      assignments: assignmentsFor(day), classes: dayClasses(day), events: dayEvents(day)
    };
  }

  /** 「背单词 12/30 页 · 数学 0/3 · 等 5 项」 */
  function linesOf(list, maxN) {
    var parts = [];
    var top = (list || []).filter(function (x) { return !x.hasOwnTimes; });
    for (var i = 0; i < top.length && i < maxN; i++) {
      var x = top[i];
      var tag = x.dueOverdue ? '(逾期DDL)' : (x.dueToday ? '(今日截止)' : '');
      parts.push(x.text + ' ' + x.done + '/' + x.target + (x.unit ? ' ' + x.unit : '') + tag);
    }
    if (top.length > maxN) { parts.push('等 ' + top.length + ' 项'); }
    return parts.join(' · ');
  }

  /** 时段感知智能简报生成（早间速览 / 午后推进 / 晚间收尾 + 明日预告） */
  function buildSmartBriefing(hmStr, snap, sharedPend, hw, dl, tomorrowSnap, skipTasks, allDone) {
    var mHm = /^(\d{1,2}):(\d{2})$/.exec(String(hmStr || '08:00'));
    var hmMin = mHm ? (Number(mHm[1]) * 60 + Number(mHm[2])) : 480;
    var period = hmMin < (11 * 60 + 30) ? 'morning' : (hmMin < (18 * 60) ? 'afternoon' : 'evening');
    var maxLines = Math.max(1, (dl && dl.maxPerNotify) || 3);

    var remClasses = (snap.classes || []).filter(function (c) {
      if (period === 'morning') { return true; }
      if (typeof c.endMin === 'number') { return c.endMin > hmMin; }
      return true;
    });
    var exams = (snap.events || []).filter(function (e) { return e.isExam || e.star; });
    var urgentHw = (hw || []).filter(function (h) { return h.overdue || h.dueToday; });
    var urgentTasks = (sharedPend || []).filter(function (t) { return t.dueOverdue || t.dueToday; });

    /* 没大事时按模式静默（晚间若有明日早课仍预报） */
    var tomClasses = (tomorrowSnap && tomorrowSnap.classes) || [];
    var tomExams = ((tomorrowSnap && tomorrowSnap.events) || []).filter(function (e) { return e.isExam || e.star; });
    var hasMorningTomorrow = period === 'evening' && dl.includeEvents && (tomClasses.length > 0 || tomExams.length > 0);
    var hasUrgentOrPend = (!skipTasks && (sharedPend.length > 0 || hw.length > 0)) || exams.length > 0 || (dl.includeEvents && remClasses.length > 0);

    if (!hasUrgentOrPend && !hasMorningTomorrow && !(allDone && dl.mode === 'always')) {
      return null;
    }

    var titleParts = [];
    var bodyParts = [];

    if (period === 'morning') {
      titleParts.push('早安');
      if (dl.includeEvents && remClasses.length) { titleParts.push(remClasses.length + ' 节课'); }
      if (exams.length) { titleParts.push(exams.length + ' 场考试'); }
      else if (sharedPend.length) { titleParts.push(sharedPend.length + ' 项任务'); }
      if (hw.length) { titleParts.push(hw.length + ' 项作业'); }

      if (dl.includeEvents && remClasses.length) {
        var c0 = remClasses[0];
        var loc0 = c0.location && c0.location.raw ? ('(' + clipTxt(c0.location.raw, 10) + ')') : '';
        bodyParts.push('首节 ' + (c0.start || '') + ' ' + clipTxt(c0.course && c0.course.name, 12) + loc0);
      }
      if (exams.length) {
        var e0 = exams[0];
        bodyParts.push((e0.start ? (e0.start + ' ') : '') + clipTxt(e0.text, 14));
      }
      if (!skipTasks && urgentHw.length) {
        bodyParts.push((urgentHw[0].overdue ? '已逾期：' : '今日截止：') + clipTxt(urgentHw[0].text, 14));
      } else if (!skipTasks && urgentTasks.length) {
        bodyParts.push((urgentTasks[0].dueOverdue ? '任务逾期：' : '任务今日截止：') + clipTxt(urgentTasks[0].text, 14));
      } else if (!skipTasks && sharedPend.length) {
        bodyParts.push(linesOf(sharedPend, Math.min(2, maxLines)));
      } else if (!skipTasks && hw.length) {
        bodyParts.push('作业：' + clipTxt(hw[0].text, 14));
      }
    } else if (period === 'afternoon') {
      if (dl.includeEvents && remClasses.length) { titleParts.push('下午还有 ' + remClasses.length + ' 节课'); }
      else { titleParts.push('午后进度'); }
      var todoCnt = (!skipTasks ? (sharedPend.length + hw.length) : 0);
      if (todoCnt) { titleParts.push(todoCnt + ' 项待办'); }
      else if (exams.length) { titleParts.push(exams[0].text); }

      if (dl.includeEvents && remClasses.length) {
        var rc0 = remClasses[0];
        var rloc0 = rc0.location && rc0.location.raw ? ('(' + clipTxt(rc0.location.raw, 10) + ')') : '';
        bodyParts.push((rc0.start || '') + ' ' + clipTxt(rc0.course && rc0.course.name, 12) + rloc0);
      }
      if (!skipTasks && urgentHw.length) {
        bodyParts.push('优先：' + clipTxt(urgentHw[0].text, 14) + (urgentHw[0].overdue ? '(逾期)' : '(今日截止)'));
      } else if (!skipTasks && sharedPend.length) {
        bodyParts.push('待做：' + linesOf(sharedPend, Math.min(2, maxLines)));
      } else if (!skipTasks && hw.length) {
        bodyParts.push('作业：' + clipTxt(hw[0].text, 14));
      }
    } else {
      var eveningPend = !skipTasks ? (sharedPend.length + hw.length) : 0;
      if (eveningPend > 0) {
        titleParts.push('今晚还差 ' + eveningPend + ' 项');
      } else if (allDone && dl.mode === 'always') {
        titleParts.push('今日待办已全部完成');
      } else if (hasMorningTomorrow) {
        titleParts.push('明日提醒');
      } else {
        titleParts.push('晚间小结');
      }
      if (hasMorningTomorrow && tomClasses.length) {
        var tc0 = tomClasses[0];
        titleParts.push('明日 ' + (tc0.start || '') + ' 有早课');
      }

      if (!skipTasks && (urgentHw.length || sharedPend.length || hw.length)) {
        var pendTxt = [];
        if (urgentHw.length) { pendTxt.push(clipTxt(urgentHw[0].text, 12) + (urgentHw[0].overdue ? '(逾期)' : '(今日)')); }
        if (sharedPend.length) { pendTxt.push(linesOf(sharedPend, Math.min(2, maxLines))); }
        else if (hw.length && !urgentHw.length) { pendTxt.push('作业 ' + clipTxt(hw[0].text, 12)); }
        bodyParts.push('收尾：' + pendTxt.join(' · '));
      }
      if (hasMorningTomorrow) {
        if (tomExams.length) {
          bodyParts.push('明天考试/重点：' + clipTxt(tomExams[0].text, 14) + (tomExams[0].start ? (' ' + tomExams[0].start) : ''));
        } else if (tomClasses.length) {
          bodyParts.push('明天：' + tomClasses.length + ' 节课（首节 ' + clipTxt(tomClasses[0].course && tomClasses[0].course.name, 10) + '）');
        }
      }
    }

    if (!titleParts.length) { titleParts.push('今日简报'); }
    if (!bodyParts.length) { bodyParts.push(allDone ? '今天已完成所有待办，注意休息' : '保持节奏，一切尽在掌握'); }
    return { title: titleParts.join(' · '), text: bodyParts.slice(0, maxLines).join(' ｜ ') };
  }

  /** 兼容旧接口：面板的「下次提醒」预览用 */
  function summary(day) {
    var dl = dailyCfg();
    var snap = daySnapshot(day);
    var tomSnap = daySnapshot(AR.Util.addDays(day, 1));
    var shared = snap.tasks.filter(function (x) { return !x.hasOwnTimes; });
    var allDone = snap.tasks.length === 0 && snap.doneCount > 0;
    var hm = (dl.times && dl.times[0]) || '08:00';
    var br = buildSmartBriefing(hm, snap, shared, snap.assignments, dl, tomSnap, false, allDone);
    if (br) {
      return { title: br.title, text: br.text, pending: snap.tasks.length, total: snap.tasks.length + snap.doneCount };
    }
    return { title: '今天没有待办', text: '轻松一天', pending: 0, total: snap.doneCount };
  }

  /** 单个任务的进度文案 */
  function taskLine(t, day) {
    var pr = taskProgress(t, day);
    var u = pr.unit ? (' ' + pr.unit) : '';
    if (!pr.pending) { return '今天已完成 ' + pr.done + '/' + pr.target + u; }
    var left = pr.target - pr.done;
    return '今天 ' + pr.done + '/' + pr.target + u + (left > 0 ? (' · 还差 ' + left + u) : '');
  }

  /** 到期日 23:59 提前 leadHours 小时 */
  function dueAtMs(dateK, leadHours) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateK || ''));
    if (!m) { return 0; }
    var due = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 0, 0).getTime();
    if (!isFinite(due)) { return 0; }
    return due - Math.abs(Number(leadHours) || 0) * 3600000;
  }

  /**
   * 算出要排的提醒（纯函数，方便测试）。
   * @returns {Array<{id:string, atMs:number, title:string, text:string, channel:string}>}
   */
  function build(now) {
    var U = AR.Util;
    now = now || new Date();
    var out = [];
    var floor = now.getTime() + MIN_LEAD_MS;
    var dl = dailyCfg();
    var dailyOn = dl && dl.enabled === true;
    var classOn = enabled();

    /* ① 课程提醒（带倒计时、调课/连堂标签、关联作业与本次备注） */
    if (classOn && AR.Schedule && AR.Schedule.dayItems) {
      var sem = null;
      try { sem = AR.Store.currentSemester(); } catch (e) { }
      var defLead = leadMinutes();
      var allPendHw = [];
      try { allPendHw = assignmentsFor(U.startOfDay(now)); } catch (eHw) { allPendHw = []; }
      for (var d = 0; d < DAYS_AHEAD; d++) {
        var day = U.addDays(U.startOfDay(now), d);
        var dayK = U.dateKey(day);
        var items = [];
        try { items = AR.Schedule.dayItems(day, sem) || []; } catch (e) { items = []; }
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var startMs = msOf(day, it.start);
          if (!startMs) { continue; }
          var courseId = it.courseId || (it.course && it.course.id) || '';
          var lead = defLead;
          try { if (AR.Store.courseLeadMin && courseId) { lead = AR.Store.courseLeadMin(courseId); } } catch (e) { }
          if (lead < 0) { continue; }
          var atMs = startMs - lead * 60000;
          if (atMs <= floor) { continue; }
          if (inQuietWindow(hmOfMs(atMs), dl)) { continue; }
          var tag = '';
          if (it.kind && it.kind !== 'normal') { tag = (it.kind === 'add' ? '补课' : (it.kind === 'move' ? '调课' : '改期')); }
          else if (it.isConsecutive) { tag = '连堂'; }
          var cName = (it.course && it.course.name) ? it.course.name : '上课提醒';
          var titleStr = lead + ' 分钟后 · ' + cName + (tag ? (' [' + tag + ']') : '');
          var textParts = [it.start + (it.end ? ('–' + it.end) : '')];
          if (it.location && it.location.raw) { textParts.push(it.location.raw); }
          var cHw = null;
          for (var hi = 0; hi < allPendHw.length; hi++) {
            if (allPendHw[hi].courseId && courseId && String(allPendHw[hi].courseId) === String(courseId)) {
              cHw = allPendHw[hi];
              break;
            }
          }
          if (cHw) { textParts.push('作业：' + clipTxt(cHw.text, 16)); }
          try {
            var ov = (AR.Store.overrideOf && it.blockId) ? AR.Store.overrideOf(it.blockId, dayK) : null;
            if (ov && ov.newNote) { textParts.push('备注：' + clipTxt(ov.newNote, 18)); }
          } catch (eOv) { }
          out.push({
            id: String(it.blockId || courseId || 'x') + '-' + dayK,
            atMs: atMs,
            title: titleStr,
            text: textParts.join(' · '),
            channel: 'class'
          });
        }
      }
    }

    /* ①b 日程与考试独立智能提醒（开始前 30m / 全天当日 08:30 / 考试与星标前晚 20:00 预告） */
    if (dl && dl.eventReminders !== false) {
      var stEv = null;
      try { stEv = AR.Store.get(); } catch (e) { stEv = null; }
      var rawEvs = (stEv && stEv.events) || [];
      var startDay = U.startOfDay(now);
      var endKey = U.dateKey(U.addDays(startDay, DAYS_AHEAD));
      var startKey = U.dateKey(startDay);
      for (var ei = 0; ei < rawEvs.length; ei++) {
        var ev = rawEvs[ei];
        if (!ev || ev.deletedAt || ev.archived || !ev.date) { continue; }
        var evKey = String(ev.date);
        if (evKey < startKey || evKey > endKey) { continue; }
        var evDay = U.parseDateKey ? U.parseDateKey(evKey) : null;
        if (!evDay) { continue; }
        var evTitle = ev.title || '日程';
        var isExamOrStar = ev.star || ev.type === 'exam' || ev.type === 'quiz';
        var evLead = 30;
        try { if (AR.Store.eventTypeLeadMin && ev.type) { evLead = AR.Store.eventTypeLeadMin(ev.type); } } catch (e) { }
        if (evLead >= 0) {
          var evAt = ev.start ? (msOf(evDay, ev.start) - evLead * 60000) : msOf(evDay, '08:30');
          if (evAt > floor && !inQuietWindow(hmOfMs(evAt), dl)) {
            out.push({
              id: 'ev-' + ev.id + '-' + evKey,
              atMs: evAt,
              title: (ev.start ? (evLead + ' 分钟后 · ') : '今日日程 · ') + evTitle + (ev.star ? ' ★' : ''),
              text: (ev.start ? (ev.start + (ev.end ? ('–' + ev.end) : '')) : '全天日程') + (ev.location ? (' · ' + ev.location) : ''),
              channel: 'daily'
            });
          }
        }
        if (isExamOrStar) {
          var prevDay = U.addDays(evDay, -1);
          var prevAt = msOf(prevDay, '20:00');
          if (prevAt > floor && !inQuietWindow('20:00', dl)) {
            out.push({
              id: 'evpre-' + ev.id + '-' + evKey,
              atMs: prevAt,
              title: (ev.type === 'exam' ? '明天考试 · ' : '明天重要日程 · ') + evTitle,
              text: (ev.start ? ('明日 ' + ev.start) : '明天全天') + (ev.location ? (' · ' + ev.location) : '') + ' · 提前准备好',
              channel: 'daily'
            });
          }
        }
      }
    }

    /* ②③④ 每日提醒：时段感知简报 / 按类型 / 每条单独 */
    if (dailyOn) {
      var times = normTimes(dl.times);
      var form = dl.form || 'summary';
      var maxLines = Math.max(1, dl.maxPerNotify || 3);
      var maxEach = Math.max(1, dl.maxEachItems || 8);
      if (times.length) {
        for (var dd = 0; dd < DAYS_AHEAD; dd++) {
          var dday = U.addDays(U.startOfDay(now), dd);
          var dow = dday.getDay();
          var weekend = dl.weekdaysOnly && (dow === 0 || dow === 6);
          var dayKey = U.dateKey(dday);
          var snap = daySnapshot(dday);
          var tomorrowSnap = daySnapshot(U.addDays(dday, 1));
          var pend = snap.tasks;
          var sharedPend = pend.filter(function (x) { return !x.hasOwnTimes; });
          var hw = snap.assignments;
          /* 任务类要不要发：周末不发；全完成且 skipWhenDone 时不发（mode=always 除外） */
          var allDone = pend.length === 0 && snap.doneCount > 0;
          var skipTasks = weekend || (dl.mode !== 'always' && dl.skipWhenDone && allDone);
          for (var ti = 0; ti < times.length; ti++) {
            var hm = times[ti];
            if (inQuietWindow(hm, dl)) { continue; }
            var at2 = msOf(dday, hm);
            if (!at2 || at2 <= floor) { continue; }
            var stamp = hm.replace(':', '');
            var base = 'daily-' + dayKey + '-' + stamp;

            if (form === 'each') {
              if (!skipTasks) {
                var shown = 0;
                for (var q = 0; q < sharedPend.length && shown < maxEach; q++) {
                  var it = sharedPend[q];
                  var uu = it.unit ? (' ' + it.unit) : '';
                  var left = it.target - it.done;
                  out.push({
                    id: 'task-' + it.id + '-' + dayKey + '-' + stamp,
                    atMs: at2,
                    title: it.text,
                    text: '今天 ' + it.done + '/' + it.target + uu + (left > 0 ? (' · 还差 ' + left + uu) : ''),
                    channel: 'daily'
                  });
                  shown++;
                }
                var rest = sharedPend.length - shown;
                if (rest > 0) {
                  out.push({ id: base + '-more', atMs: at2, title: '还有 ' + rest + ' 项任务', text: '打开 App 查看完整列表', channel: 'daily' });
                }
              }
              if (ti === 0) {
                for (var w = 0; w < hw.length && w < maxEach; w++) {
                  out.push({ id: 'hw-' + hw[w].id + '-' + dayKey, atMs: at2, title: '作业：' + hw[w].text, text: (hw[w].overdue ? '已逾期 · ' : (hw[w].dueToday ? '今日截止 · ' : '')) + '布置于 ' + hw[w].day + ' · 还没完成', channel: 'daily' });
                }
              }
            } else if (form === 'byType') {
              if (!skipTasks && sharedPend.length) {
                out.push({ id: base + '-t', atMs: at2, title: '今天还有 ' + sharedPend.length + ' 项任务', text: linesOf(sharedPend, maxLines), channel: 'daily' });
              }
              if (hw.length) {
                out.push({ id: base + '-a', atMs: at2, title: '今天 ' + hw.length + ' 项作业', text: hw.slice(0, maxLines).map(function (x) { return x.text + (x.overdue ? '(逾期)' : (x.dueToday ? '(今日截止)' : '')); }).join(' · '), channel: 'daily' });
              }
              if (dl.includeEvents && snap.classes.length) {
                out.push({ id: base + '-c', atMs: at2, title: '今天 ' + snap.classes.length + ' 节课', text: snap.classes.slice(0, maxLines).map(function (c) { return String(c.start || '') + ' ' + ((c.course && c.course.name) || ''); }).join(' · '), channel: 'daily' });
              }
              if (dl.includeEvents && snap.events.length) {
                out.push({ id: base + '-e', atMs: at2, title: '今天 ' + snap.events.length + ' 条日程', text: snap.events.slice(0, maxLines).map(function (e2) { return String(e2.start || '') + ' ' + e2.text; }).join(' · '), channel: 'daily' });
              }
            } else {
              var br = buildSmartBriefing(hm, snap, sharedPend, hw, dl, tomorrowSnap, skipTasks, allDone);
              if (!br) { continue; }
              out.push({ id: base, atMs: at2, title: br.title, text: br.text, channel: 'daily' });
            }
          }
        }
      }
    }

    /* 任务专属时间点（与形式无关，仍然单独发） */
    if (dailyOn) {
      var tasksOwn = [];
      try { tasksOwn = AR.Store.todoList() || []; } catch (e) { tasksOwn = []; }
      var dlw = dailyCfg();
      for (var dt = 0; dt < DAYS_AHEAD; dt++) {
        var dday2 = U.addDays(U.startOfDay(now), dt);
        var keyT = U.dateKey(dday2);
        var ownShown = 0;
        for (var tk = 0; tk < tasksOwn.length && ownShown < 40; tk++) {
          var t2 = tasksOwn[tk];
          if (!t2 || t2.archived) { continue; }
          var nf2 = { times: [], mute: false, onlyWhenPending: true };
          try { if (AR.Store.taskNotif) { nf2 = AR.Store.taskNotif(t2.id); } } catch (e) { }
          if (nf2.mute || !nf2.times || !nf2.times.length) { continue; }
          if (!isPlannedTask(t2) && !dlw.includeUnplanned) { continue; }
          var tTimes = normTimes(nf2.times);
          if (!tTimes.length) { continue; }
          ownShown++;
          var pr2 = taskProgress(t2, dday2);
          if (nf2.onlyWhenPending && !pr2.pending) { continue; }
          for (var tj = 0; tj < tTimes.length; tj++) {
            var at3 = msOf(dday2, tTimes[tj]);
            if (!at3 || at3 <= floor) { continue; }
            out.push({
              id: 'task-' + t2.id + '-' + keyT + '-' + tTimes[tj].replace(':', ''),
              atMs: at3,
              title: t2.text || '任务提醒',
              text: taskLine(t2, dday2),
              channel: 'daily'
            });
          }
        }
      }
    }

    out.sort(function (a, b) { return a.atMs - b.atMs; });
    if (out.length > MAX_ENTRIES) { out = out.slice(0, MAX_ENTRIES); }
    return out;
  }

  /**
   * Windows 端没有 AlarmManager，也没有后台进程（关掉窗口只是进托盘，进程还在），
   * 所以用一个 20 秒的前台轮询：到点的条目直接调系统通知桥弹出来。
   * —— v0.5.1 之前 Windows 完全没有提醒引擎，这也是「提醒不响」的一个原因。
   */
  /**
   * v0.5.1b：把「到点补发」抽成与平台无关的 tickNow。
   * Windows 自动轮询它（没有 AlarmManager）；Android 只在用户手动点「立即检查并补发」时调它，
   * 避免和系统闹钟重复弹同一条。
   */
  function tickNow(now) {
    if (!AR.Bridge || !AR.Bridge.notifyNow) { return 0; }
    now = now || Date.now();
    var list = [];
    /**
     * 关键：build() 会滤掉「atMs <= now + 30s」的条目（Android 侧不需要补发过去的时间），
     * 但前台轮询恰恰要在「刚好到点」那一刻看到它。所以把基准时间往前挪 2.5 分钟，
     * 让窗口覆盖 [now-2min, now+1min]，再用下面的 2 分钟窗口过滤。
     */
    try { list = build(new Date(now - 150000)); } catch (e) { return 0; }
    var fired = loadFired();
    var hit = 0;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || !it.atMs) { continue; }
      /* 只弹「刚刚到点」的：2 分钟窗口，避免打开 App 时把一堆旧提醒全弹出来 */
      if (it.atMs > now || it.atMs < now - 120000) { continue; }
      if (fired[it.id]) { continue; }
      try { AR.Bridge.notifyNow(it.title, it.text); } catch (e) { }
      fired[it.id] = now;
      hit++;
    }
    if (hit) { saveFired(fired); }
    return hit;
  }

  /** 判断是否使用系统级定时调度（Android AlarmManager / macOS UNCalendarNotificationTrigger） */
  function usesNativeScheduler() {
    if (!AR.Bridge) { return false; }
    var p = AR.Bridge.platform ? AR.Bridge.platform() : '';
    return !!(AR.Bridge.hasAndroid || p === 'macos');
  }

  /** 只在 Windows 自动跑（Android / macOS 用系统闹钟调度，不前台轮询重复弹） */
  function tickWindows(now) {
    if (!AR.Bridge || !AR.Bridge.hasWebView2) { return 0; }
    if (AR.Bridge.platform && AR.Bridge.platform() === 'macos') { return 0; }
    return tickNow(now);
  }

  /** 前台轮询启停（只在 Windows 用；重复调用安全） */
  function ensureTick() {
    if (!AR.Bridge || !AR.Bridge.hasWebView2) { return; }
    if (AR.Bridge.platform && AR.Bridge.platform() === 'macos') { return; }
    if (tickTimer) { return; }
    tickTimer = setInterval(function () {
      try { tickWindows(); } catch (e) { }
    }, 20000);
    try { tickWindows(); } catch (e) { }
  }

  function stopTick() {
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }

  function utf8ByteLen(s) {
    try { return unescape(encodeURIComponent(s)).length; } catch (e) { return s.length * 3; }
  }

  function serializePayload(list) {
    var arr = Array.isArray(list) ? list : [];
    var json = JSON.stringify(arr);
    if (utf8ByteLen(json) <= MAX_PAYLOAD_BYTES) { return json; }
    var lo = 0, hi = arr.length, best = '[]';
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      var cand = JSON.stringify(arr.slice(0, mid));
      if (utf8ByteLen(cand) <= MAX_PAYLOAD_BYTES) {
        best = cand;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  function isPermDeniedResult(r) {
    var s = String(r || '');
    return s === 'denied'
      || s.indexOf('permission denied') >= 0
      || s.indexOf('Notifications are not allowed') >= 0;
  }

  function friendlyErrorText(r) {
    var s = String(r || '').replace(/^error:\s*/i, '');
    if (s.indexOf('payload too large') >= 0) { return '提醒数据超限'; }
    if (s.indexOf('invalid json') >= 0) { return '提醒数据格式异常'; }
    if (s.indexOf('exception') >= 0) { return '系统通知服务不可用'; }
    return s || '未知错误';
  }

  function notifyPermDenied(explicit) {
    var now = Date.now();
    if (!explicit) {
      try {
        var prev = Number(localStorage.getItem(PERM_WARN_KEY) || 0);
        if (prev > 0 && (now - prev) < PERM_WARN_COOLDOWN_MS) { return; }
      } catch (e) { }
    }
    try { localStorage.setItem(PERM_WARN_KEY, String(now)); } catch (e2) { }
    var p = (AR.Bridge && AR.Bridge.platform) ? AR.Bridge.platform() : '';
    var msg = (p === 'macos')
      ? '系统通知权限未开启，请前往「系统设置 → 通知」允许 Allegro'
      : '系统通知权限未开启，请前往系统设置允许 Allegro 通知';
    try { if (AR.UI && AR.UI.toast) { AR.UI.toast(msg); } } catch (e3) { }
  }

  function pushNow(explicit) {
    if (!AR.Bridge || !usesNativeScheduler() || !AR.Bridge.scheduleReminders) { return; }
    if (!anyEnabled()) {
      try { AR.Bridge.cancelReminders(); } catch (e) { }
      return;
    }
    /**
     * v0.5.1b：原生返回值以前被丢掉（scheduleReminders 会返回 "ok" 或 "error: ..."）。
     * 现在记下来：排障时能看到「到底排上了没有、报什么错」。
     */
    try {
      var list = build();
      var payload = serializePayload(list);
      var p = AR.Bridge.scheduleReminders(payload);
      if (p && p.then) {
        p.then(function (res) {
          lastResult = (res == null ? 'null' : String(res));
          lastResultAt = Date.now();
          if (isPermDeniedResult(lastResult)) {
            notifyPermDenied(!!explicit);
          } else if (lastResult.indexOf('error') === 0) {
            var nowMs = Date.now();
            if (explicit || (nowMs - lastErrToastAt >= 60000) || lastErrToastMsg !== lastResult) {
              lastErrToastAt = nowMs;
              lastErrToastMsg = lastResult;
              try { if (AR.UI && AR.UI.toast) { AR.UI.toast('提醒排程失败：' + friendlyErrorText(lastResult)); } } catch (e2) { }
            }
          }
        }, function (err) {
          lastResult = 'reject: ' + (err && err.message ? err.message : err);
          lastResultAt = Date.now();
        });
      }
    } catch (e) { lastResult = 'throw: ' + (e && e.message ? e.message : e); }
  }

  function sync(immediate, explicit) {
    if (timer) { clearTimeout(timer); timer = null; }
    if (AR.Bridge && AR.Bridge.hasWebView2) { ensureTick(); }
    if (immediate) { pushNow(explicit); return; }
    timer = setTimeout(function () { timer = null; pushNow(explicit); }, DEBOUNCE_MS);
  }

  function enable() {
    if (!AR.Bridge || !usesNativeScheduler()) { return; }
    var ask = (AR.Bridge.requestNotificationPermission ? AR.Bridge.requestNotificationPermission() : null);
    if (ask && ask.then) { ask.then(function () { sync(true, true); }, function () { sync(true, true); }); }
    else { sync(true, true); }
  }

  function cancel() {
    if (!AR.Bridge || !usesNativeScheduler()) { return; }
    try { AR.Bridge.cancelReminders(); } catch (e) { }
  }

  AR.Reminders = {
    enabled: enabled,
    anyEnabled: anyEnabled,
    leadMinutes: leadMinutes,
    dailyCfg: dailyCfg,
    normTimes: normTimes,
    summary: summary,
    taskLine: taskLine,
    build: build,
    /** v0.5.1c：预览「下一条会发什么」——和真实发送同一套 build() */
    preview: function (now) {
      var t = (now == null) ? Date.now() : Number(now);
      var list = build(new Date(t));
      var out = [];
      for (var i = 0; i < list.length && out.length < 12; i++) {
        if (list[i].atMs >= t - 1000) { out.push(list[i]); }
      }
      if (!out.length) { return []; }
      var firstAt = out[0].atMs;
      var same = [];
      for (var j = 0; j < out.length; j++) { if (out[j].atMs === firstAt) { same.push(out[j]); } }
      return same;
    },
    sync: sync,
    enable: enable,
    cancel: cancel,
    MAX_DAILY_TIMES: MAX_DAILY_TIMES,
    lastResult: function () { return { result: lastResult, at: lastResultAt, size: (function () { try { return build().length; } catch (e) { return -1; } })() }; },
    tickWindows: tickWindows,      // 手动跑一次前台检查（排障/测试用）
    tickNow: tickNow,              // 平台无关的「到点补发」，Android 手动排障用
    ensureTick: ensureTick,
    stopTick: stopTick,
    clearFired: function () { try { localStorage.removeItem(FIRED_KEY); } catch (e) { } }
  };
})();
