/* ──────────────────────────────────────────────────────────────
   Allegro · 桌面卡片数据

   网页是唯一真源：这里把「今天 / 本周 / 下一节课」渲染成一份快照，
   交给原生外壳（Android 桌面小组件读它；Windows 端可以忽略）。
   卡片本身不做任何业务计算，所以两端永远一致。
   ────────────────────────────────────────────────────────────── */

(function () {
  'use strict';

  var AR = window.AR || (window.AR = {});
  var timer = null;
  var midnightTimer = null;

  function scheduleMidnightRefresh() {
    if (midnightTimer) { clearTimeout(midnightTimer); midnightTimer = null; }
    try {
      var now = new Date();
      var next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5, 0);
      var wait = Math.max(5000, Math.min(86405000, next.getTime() - now.getTime()));
      midnightTimer = setTimeout(function () {
        midnightTimer = null;
        try { sync(true); } catch (e) { }
      }, wait);
    } catch (e) { }
  }

  function plain(t) { return /^\d{1,2}:\d{2}$/.test(t || '') ? t : ''; }

  /**
   * 0.4.2：每种尺寸卡片的「功能显示预设」。
   * 全部在网页侧决定 payload 内容 —— 原生渲染器不用改，卡片立刻按预设变样。
   *   head  今日头 4×1：A 节数 / B 下一节倒计时 / C 今日剩余节数
   *   next  下一节课 2×2：A 课名·时间·地点 / B 加周次 / C 极简课名·倒计时
   *   today 今日清单 4×2：A 全部 ≤4 条 / B 只显示没上完的 / C 只显示时间+课名
   *   week  本周迷你课表：A 周一到周五 / B 含周末 / C 今天起两天
   */
  function presets() {
    var S = AR.Store.get();
    S.settings.widgets = S.settings.widgets || {};
    return S.settings.widgets.presets || (S.settings.widgets.presets = {});
  }
  function pre(key, def) { return presets()[key] || def; }

  /**
   * 0.4.1c：每张卡片可**自由组合要显示的元素**（功能层，不动外观）。
   * 配置存 settings.widgets.hidden[key]=true；payload 输出 hide 数组，
   * 同时把对应字段清空 —— 即使旧版原生不认 hide，也只会少显示、不会显示错内容。
   */
  var ELEMENTS = {
    head: [{ k: 'headSub', t: '副标题' }, { k: 'headBadge', t: '右上徽标' }],
    next: [{ k: 'nextIn', t: '倒计时' }, { k: 'nextTime', t: '时间' }, { k: 'nextPlace', t: '地点' }],
    today: [{ k: 'todayTime', t: '时间' }, { k: 'todayPlace', t: '地点' }],
    week: [{ k: 'weekSub', t: '总节数' }]
  };
  function hiddenMap() {
    var S = AR.Store.get();
    S.settings.widgets = S.settings.widgets || {};
    return S.settings.widgets.hidden || (S.settings.widgets.hidden = {});
  }

  /** 三端共用「聚焦」卡片自定义配置 */
  function focusConfig() {
    var S = AR.Store.get();
    S.settings.widgets = S.settings.widgets || {};
    var fc = S.settings.widgets.focus;
    if (!fc || typeof fc !== 'object') {
      fc = {};
      S.settings.widgets.focus = fc;
    }
    var defOrder = ['next', 'events', 'homework', 'tasks'];
    if (!Array.isArray(fc.order) || !fc.order.length) {
      fc.order = defOrder.slice();
    } else {
      var clean = [], seen = {};
      for (var i = 0; i < fc.order.length; i++) {
        var k = fc.order[i];
        if ((k === 'next' || k === 'events' || k === 'homework' || k === 'tasks') && !seen[k]) {
          seen[k] = 1;
          clean.push(k);
        }
      }
      for (var j = 0; j < defOrder.length; j++) {
        if (!seen[defOrder[j]]) { clean.push(defOrder[j]); }
      }
      fc.order = clean;
    }
    if (!fc.enabled || typeof fc.enabled !== 'object') {
      fc.enabled = { next: true, events: true, homework: true, tasks: true };
    }
    for (var m = 0; m < defOrder.length; m++) {
      if (fc.enabled[defOrder[m]] === undefined) { fc.enabled[defOrder[m]] = true; }
    }
    if (fc.smartUrgent === undefined) { fc.smartUrgent = true; }
    if (fc.starOnly === undefined) { fc.starOnly = false; }
    if (fc.rangeDays !== 0 && fc.rangeDays !== 3 && fc.rangeDays !== 7) { fc.rangeDays = 7; }
    if (fc.density !== 'dense') { fc.density = 'comfy'; }
    if (fc.showStats === undefined) { fc.showStats = true; }
    return fc;
  }
  function applyElements(payload) {
    var hid = hiddenMap(), hide = [], g, i;
    for (g in ELEMENTS) {
      if (!Object.prototype.hasOwnProperty.call(ELEMENTS, g)) { continue; }
      for (i = 0; i < ELEMENTS[g].length; i++) {
        if (hid[ELEMENTS[g][i].k]) { hide.push(ELEMENTS[g][i].k); }
      }
    }
    payload.hide = hide;
    if (hid.headSub) { payload.todaySub = ''; }
    if (hid.headBadge) { payload.todayBadge = ''; }
    if (hid.nextTime) { payload.nextTime = ''; }
    if (hid.nextPlace) { payload.nextPlace = ''; }
    if (hid.nextIn) { payload.nextIn = ''; }
    if (hid.weekSub) { payload.weekTotalText = ''; }
    if (hid.todayTime || hid.todayPlace) {
      for (i = 0; i < payload.today.length; i++) {
        if (hid.todayTime) { payload.today[i].time = ''; }
        if (hid.todayPlace) { payload.today[i].place = ''; }
      }
    }
    return payload;
  }

  function rangeText(item) {
    var a = plain(item.start), b = plain(item.end);
    if (a && b) { return a + ' – ' + b; }
    return item.periodLabel || '时间待定';
  }

  /**
   * 'HH:MM' + 某天 → epoch 毫秒。
   * 小组件那边要拿它自己算「N 分钟后 / 进行中」，不能只吃网页算好的静态字符串
   * （否则 30 分钟才刷新一次的小组件会一直显示「23 分钟后」）。
   * 解析不出来返回 0，原生侧见到 0 会退回旧的静态文案。
   */
  function msOf(day, hm) {
    if (!day || !hm) { return 0; }
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hm));
    if (!m) { return 0; }
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(),
      Number(m[1]), Number(m[2]), 0, 0).getTime();
  }

  function buildPayload() {
    var U = AR.Util;
    var sem = AR.Store.currentSemester();
    var now = new Date();
    var weekday = U.WEEKDAY_NAMES[U.weekdayOf(now)];
    var rawWeek = sem ? AR.Schedule.weekNumber(now, sem) : 0;
    var weekCount = sem ? (sem.weekCount || 20) : 0;
    var inSemester = !!(sem && rawWeek >= 1 && rawWeek <= weekCount);
    var weekNo = inSemester ? rawWeek : 0;
    var items = sem ? AR.Schedule.dayItems(now, sem) : [];

    var payload = {
      v: AR.Const.APP_VERSION,
      dateText: (now.getMonth() + 1) + '月' + now.getDate() + '日 ' + weekday,
      weekNo: weekNo,
      inSemester: inSemester,
      weekRange: '',
      todayTitle: '今天 · ' + weekday,
      todaySub: items.length ? (items.length + ' 节课 · ' + rangeText(items[0])) : '今天没有课',
      todayBadge: items.length ? (plain(items[0].start) || items[0].periodLabel || '—') : '休息',
      todayIdx: inSemester ? U.weekdayOf(now) : 0,
      dates: [],
      today: [],
      week: [],
      weekTotalText: sem ? (rawWeek < 1 ? '假期中 · 未开学' : (rawWeek > weekCount ? '本学期已结束' : '')) : '',
      nextLabel: '下一节课',
      nextIn: '',
      nextName: '',
      nextTime: '',
      nextPlace: ''
    };

    /* 今日清单（Android 最多画 4 条，Windows 大尺寸贴片最多画 5 条） */
    var todayMode = pre('today', 'A');
    var nowMin = now.getHours() * 60 + now.getMinutes();
    for (var i = 0; i < items.length && payload.today.length < 5; i++) {
      var it = items[i];
      if (todayMode === 'B' && typeof it.endMin === 'number' && it.endMin <= nowMin) { continue; }
      payload.today.push({
        time: rangeText(it) + (it.periodLabel ? ' · ' + it.periodLabel : ''),
        name: it.displayName || it.course.name,
        place: todayMode === 'C' ? '' : (it.location ? it.location.raw : ''),
        color: it.color || '#5B8DEF'
      });
    }

    /* 本周：迷你课表色块 + 日期行 */
    if (sem && inSemester && weekNo) {
      var monday = U.addDays(U.mondayOf(U.parseDateKey(sem.startDate)), (weekNo - 1) * 7);
      var sunday = U.addDays(monday, 6);
      payload.weekRange = (monday.getMonth() + 1) + '月' + monday.getDate() + '日 – '
        + (sunday.getMonth() + 1) + '月' + sunday.getDate() + '日';
      var total = 0;
      var totalWeek = 0;
      var weekMode = pre('week', 'A');
      var wd = U.weekdayOf(now);
      var dayFrom = 1, dayTo = 7;
      if (weekMode === 'A') { dayTo = 5; }
      else if (weekMode === 'C') { dayFrom = wd; dayTo = Math.min(7, wd + 1); }
      for (var d = 1; d <= 7; d++) {
        var dd = U.addDays(monday, d - 1);
        payload.dates.push(String(dd.getDate()));
        var list = AR.Schedule.weekItems(weekNo, d);
        totalWeek += list.length;
        if (d < dayFrom || d > dayTo) { continue; }   // 日期行仍填满 7 列，保证列对齐
        total += list.length;
        for (var k = 0; k < list.length; k++) {
          var wIt = list[k];
          var sp = (AR.UI && AR.UI.itemStartPeriod) ? AR.UI.itemStartPeriod(wIt) : ((wIt.override && wIt.override.newPeriodStart) || (wIt.block && wIt.block.periodStart) || 1);
          var ep = (AR.UI && AR.UI.itemEndPeriod) ? AR.UI.itemEndPeriod(wIt) : ((wIt.override && wIt.override.newPeriodEnd) || (wIt.block && wIt.block.periodEnd) || sp);
          payload.week.push({
            d: d,
            s: sp,
            e: ep,
            color: wIt.color || '#5B8DEF',
            name: wIt.displayName || wIt.course.name
          });
        }
      }
      payload.weekTotalText = (weekMode === 'B' || total === totalWeek)
        ? (totalWeek + ' 节 · 共 ' + weekCount + ' 周')
        : (total + '/' + totalWeek + ' 节 · 共 ' + weekCount + ' 周');
    }

    /* 下一节课（含进行中） */
    var nextWeekNo = weekNo;
    try {
      var ongoing = AR.Schedule.ongoingItem(now);
      var next = AR.Schedule.nextItem(now);
      var target = ongoing ? { item: ongoing, day: U.startOfDay(now), offsetDays: 0, ongoing: true } : next;
      if (target) {
        var item = target.item;
        if (sem && target.day) {
          var tw = AR.Schedule.weekNumber(target.day, sem);
          if (tw >= 1) { nextWeekNo = tw; }
        }
        payload.nextLabel = target.ongoing ? '正在上课' : '下一节课';
        payload.nextName = item.displayName || item.course.name;
        payload.nextTime = rangeText(item) + (item.periodLabel ? ' · ' + item.periodLabel : '');
        payload.nextPlace = item.location ? item.location.raw : '';
        // 给小组件自己算倒计时用（0 = 解析不出来，原生侧会退回上面的静态文案）
        payload.nextStartMs = msOf(target.day, item.start);
        payload.nextEndMs = msOf(target.day, item.end);
        payload.dayKey = U.dateKey(now);
        if (target.ongoing) {
          payload.nextIn = item.end ? ('到 ' + plain(item.end)) : '';
        } else if (target.offsetDays === 0) {
          var mins = item.startMin - (now.getHours() * 60 + now.getMinutes());
          payload.nextIn = mins > 0 ? (mins < 60 ? (mins + ' 分钟后') : (Math.floor(mins / 60) + ' 小时 ' + (mins % 60) + ' 分后')) : '';
        } else if (target.offsetDays === 1) {
          payload.nextIn = '明天';
        } else {
          payload.nextIn = target.offsetDays + ' 天后';
        }
      }
    } catch (e) { console.warn('WidgetData nextItem error:', e); }

    /* ── 预设收尾（放在最后：此时 items / 下一节课都已算好）── */
    var headMode = pre('head', 'A');
    if (headMode === 'B') {
      payload.todayBadge = payload.nextIn || '今天没课';
      payload.todaySub = payload.nextName || '最近没有安排';
    } else if (headMode === 'C') {
      var left = 0;
      for (var li = 0; li < items.length; li++) {
        if (typeof items[li].endMin !== 'number' || items[li].endMin > nowMin) { left++; }
      }
      payload.todayBadge = items.length ? ('还剩 ' + left + ' 节') : '休息';
      payload.todaySub = '共 ' + items.length + ' 节';
    }
    var nextMode = pre('next', 'A');
    if (nextMode === 'B' && payload.nextName && nextWeekNo > 0) {
      payload.nextPlace = payload.nextPlace ? (payload.nextPlace + ' · 第 ' + nextWeekNo + ' 周') : ('第 ' + nextWeekNo + ' 周');
    } else if (nextMode === 'C' && payload.nextName) {
      payload.nextTime = payload.nextIn || payload.nextTime;
      payload.nextPlace = '';
    }

    /* 元素开关放最后：用户关掉的元素直接不写进 payload */
    applyElements(payload);

    /* ── 聚焦卡片数据块（Android / macOS / Windows 三端共用同一份配置与数据） ── */
    try {
      var ap = (AR.Store.get().settings && AR.Store.get().settings.appearance) || {};
      var fc = focusConfig();
      var accHex = '';
      try {
        if (AR.Store.accentHex) { accHex = AR.Store.accentHex(ap.accent); }
      } catch (eAcc) { }
      if (!accHex && ap.customAccent) { accHex = ap.customAccent; }
      payload.accent = accHex || '#7C6EE6';
      payload.theme = ap.theme || 'system';

      var todayKey = U.dateKey(now);
      var rangeDays = Number(fc.rangeDays);
      if (isNaN(rangeDays)) { rangeDays = 7; }
      var endDayKey = U.dateKey(U.addDays(U.startOfDay(now), rangeDays));
      var starFloor = U.dateKey(U.addDays(U.startOfDay(now), Math.max(rangeDays, 30)));

      var rawEvents = [];
      if (AR.Store.eventsBetween) {
        rawEvents = AR.Store.eventsBetween('0000-01-01', starFloor) || [];
      } else {
        var stAll = AR.Store.get() || {};
        var isoEv = !!(AR.Store.semesterIsolationSettings && AR.Store.semesterIsolationSettings().events);
        var curEvSid = (isoEv && sem) ? sem.id : '';
        var allEvs = stAll.events || [];
        for (var re = 0; re < allEvs.length; re++) {
          var rev = allEvs[re];
          if (!rev || rev.deletedAt || rev.archived || !rev.date) { continue; }
          if (isoEv && curEvSid && rev.semesterId && rev.semesterId !== curEvSid) { continue; }
          rawEvents.push(rev);
        }
      }
      var fEvents = [];
      for (var ei = 0; ei < rawEvents.length; ei++) {
        var ev = rawEvents[ei];
        if (!ev || ev.deletedAt || ev.archived || !ev.date) { continue; }
        var ek = String(ev.date);
        var evEndK = (ev.endDate && String(ev.endDate) > ek) ? String(ev.endDate) : ek;
        var isExam = (ev.type === 'exam' || ev.type === 'quiz');
        if (fc.starOnly && !ev.star && !isExam) { continue; }
        var maxKey = (ev.star || isExam) ? starFloor : endDayKey;
        if (ek > maxKey) { continue; }
        var isPast = evEndK < todayKey;
        var isOngoingEv = ek < todayKey && evEndK >= todayKey;
        var evDateObj = U.parseDateKey ? U.parseDateKey(isPast ? evEndK : ek) : null;
        var diffDays = isOngoingEv ? 0 : (evDateObj ? Math.round((evDateObj.getTime() - U.startOfDay(now).getTime()) / 86400000) : 0);
        var etInfo = AR.Store.eventType ? AR.Store.eventType(ev.type) : { label: '日程', hex: '#5B8DEF' };
        var timeLbl = isPast ? ('已过 ' + (-diffDays) + ' 天')
          : (isOngoingEv ? ('进行中' + (ev.start ? (' · ' + ev.start) : ''))
            : (diffDays === 0 ? ('今天' + (ev.start ? (' ' + ev.start) : ''))
              : (diffDays === 1 ? ('明天' + (ev.start ? (' ' + ev.start) : ''))
                : (diffDays + ' 天后' + (ev.start ? (' · ' + ev.start) : '')))));
        fEvents.push({
          id: ev.id,
          title: ev.title || '日程',
          time: timeLbl,
          tag: (etInfo.label || '日程') + (ev.star ? ' ★' : ''),
          color: etInfo.hex || '#5B8DEF',
          date: ek,
          start: ev.start || '',
          days: diffDays,
          bucket: isPast ? 0 : (isOngoingEv || diffDays === 0 ? 1 : 2),
          star: !!ev.star,
          isExam: isExam,
          overdue: isPast,
          urgent: isPast || (diffDays <= 1 && (isExam || !!ev.star))
        });
      }
      fEvents.sort(function (a, b) {
        if (a.star !== b.star) { return a.star ? -1 : 1; }
        if (a.bucket !== b.bucket) { return a.bucket - b.bucket; }
        if (a.date !== b.date) { return String(a.date).localeCompare(String(b.date)); }
        return String(a.start || '99:99').localeCompare(String(b.start || '99:99'));
      });
      fEvents = fEvents.slice(0, 6);

      /* 未完成作业（重要置顶 > 逾期 > 今日截止 > 临近截止 > 无截止日） */
      var rawHw = AR.Store.taskList ? (AR.Store.taskList() || []) : [];
      var fHw = [];
      for (var hi = 0; hi < rawHw.length; hi++) {
        var hw = rawHw[hi];
        if (!hw || hw.deletedAt || hw.done) { continue; }
        var due = hw.due || hw.dueDate || '';
        var overdue = !!(due && due < todayKey);
        var dueToday = !!(due && due === todayKey);
        var dueDt = (due && U.parseDateKey) ? U.parseDateKey(due) : null;
        var dueDiff = dueDt ? Math.round((dueDt.getTime() - U.startOfDay(now).getTime()) / 86400000) : 9999;
        var crs = (hw.courseId && AR.Store.courseById) ? AR.Store.courseById(hw.courseId) : null;
        var dueLbl = overdue ? '已逾期'
          : (dueToday ? '今日截止'
            : (dueDiff === 1 ? '明天截止'
              : (dueDiff > 1 && dueDiff <= 3 ? ('剩 ' + dueDiff + ' 天')
                : (/^\d{4}-\d{2}-\d{2}$/.test(due) ? (Number(due.slice(5, 7)) + '/' + Number(due.slice(8, 10)) + ' 截止')
                  : (hw.date === todayKey ? '今天' : (hw.date || ''))))));
        fHw.push({
          id: hw.id,
          text: hw.text || '作业',
          meta: (crs ? (crs.name + ' · ') : '') + dueLbl,
          due: due,
          date: hw.date || '',
          dueLabel: dueLbl,
          star: !!hw.star,
          overdue: overdue,
          urgent: overdue || dueToday,
          rank: overdue ? 0 : (dueToday ? 1 : (due ? 2 : 3))
        });
      }
      fHw.sort(function (a, b) {
        if (a.star !== b.star) { return a.star ? -1 : 1; }
        if (a.rank !== b.rank) { return a.rank - b.rank; }
        if (a.due !== b.due && (a.due || b.due)) {
          return String(a.due || '9999-99-99').localeCompare(String(b.due || '9999-99-99'));
        }
        return String(a.date || '').localeCompare(String(b.date || ''));
      });
      var hwTotalCount = fHw.length;
      fHw = fHw.slice(0, 5);

      /* 今日任务打卡进度（与聚焦卡片口径一致：跳过总目标已达标、当期已达成及非临期休息日） */
      var rawTodos = AR.Store.todoList ? (AR.Store.todoList() || []) : [];
      var fTasks = [], doneCnt = 0, totalCnt = 0;
      for (var ti = 0; ti < rawTodos.length; ti++) {
        var tk = rawTodos[ti];
        if (!tk || tk.archived) { continue; }
        var pr = AR.Store.todoProgress ? AR.Store.todoProgress(tk, now) : null;
        if (pr && pr.goalReached) { continue; }
        var dueInfo = AR.Store.todoDueInfo ? AR.Store.todoDueInfo(tk, todayKey) : { due: '', label: '', isOverdue: false, isToday: false, isSoon: false, diffDays: 9999 };
        var hasUrgentDue = !!(dueInfo.isOverdue || dueInfo.isToday || dueInfo.diffDays <= 7);
        var cad = tk.cadence || {};
        var hasCad = !!(cad.type && cad.type !== 'unlimited');
        var doneV = 0, targetV = 1, unitStr = (tk.goal && tk.goal.unit) || '', isDone = false;
        if (hasCad) {
          if (pr && pr.periodGoal <= 0 && !hasUrgentDue) { continue; }
          if (pr && pr.periodGoal > 0) {
            doneV = Number(pr.periodDone) || 0;
            targetV = Number(pr.periodGoal) || 1;
            unitStr = '次';
            isDone = doneV >= targetV;
          } else {
            doneV = pr ? (Number(pr.today) || 0) : 0;
            targetV = 1;
            unitStr = '次';
            isDone = doneV >= 1;
          }
        } else if (pr && pr.hasGoal && pr.target > 0) {
          doneV = Number(pr.total) || 0;
          targetV = Number(pr.target) || 1;
          isDone = !!pr.goalReached;
        } else {
          doneV = pr ? (Number(pr.today) || 0) : (AR.Store.todoDaySum ? AR.Store.todoDaySum(tk, todayKey) : 0);
          targetV = 1;
          isDone = doneV >= 1;
        }
        totalCnt++;
        if (isDone) {
          doneCnt++;
          continue;
        }
        fTasks.push({
          text: tk.text || '任务',
          done: doneV,
          target: targetV,
          unit: unitStr,
          pct: Math.min(100, Math.round((doneV / Math.max(1, targetV)) * 100)),
          pending: true,
          due: dueInfo.due || '',
          dueLabel: dueInfo.label || '',
          overdue: !!dueInfo.isOverdue,
          dueSoon: !!dueInfo.isSoon,
          dueRank: dueInfo.isOverdue ? 0 : (dueInfo.isToday ? 1 : (dueInfo.isSoon ? 2 : 3))
        });
      }
      fTasks.sort(function (a, b) {
        if (a.dueRank !== b.dueRank) { return a.dueRank - b.dueRank; }
        return a.pct - b.pct;
      });
      fTasks = fTasks.slice(0, 5);

      var nextUrgent = false;
      if (payload.nextStartMs && payload.nextStartMs > now.getTime()) {
        nextUrgent = (payload.nextStartMs - now.getTime()) <= 35 * 60000;
      } else if (payload.nextLabel === '正在上课') {
        nextUrgent = true;
      }

      var availMods = {
        next: !!fc.enabled.next && !!payload.nextName,
        events: !!fc.enabled.events && fEvents.length > 0,
        homework: !!fc.enabled.homework && fHw.length > 0,
        tasks: !!fc.enabled.tasks && fTasks.length > 0
      };
      var activeOrder = [];
      for (var oi = 0; oi < fc.order.length; oi++) {
        if (availMods[fc.order[oi]]) { activeOrder.push(fc.order[oi]); }
      }
      if (fc.smartUrgent && activeOrder.length > 1) {
        var topPick = '';
        if (availMods.next && nextUrgent) { topPick = 'next'; }
        else if (availMods.events && fEvents.some(function (e) { return e.urgent; })) { topPick = 'events'; }
        else if (availMods.homework && fHw.some(function (h) { return h.urgent; })) { topPick = 'homework'; }
        else if (availMods.tasks && fTasks.some(function (t) { return t.overdue; })) { topPick = 'tasks'; }
        if (topPick && activeOrder[0] !== topPick) {
          activeOrder = [topPick].concat(activeOrder.filter(function (x) { return x !== topPick; }));
        }
      }

      var pendAll = hwTotalCount + Math.max(0, totalCnt - doneCnt);
      payload.focus = {
        todayCount: items.length,
        hwCount: hwTotalCount,
        taskDoneCount: doneCnt,
        taskTotalCount: totalCnt,
        nextUrgent: nextUrgent,
        summary: (items.length ? (items.length + ' 节课') : '今日无课') + (pendAll ? (' · 待办 ' + pendAll) : ' · 待办已清'),
        activeOrder: activeOrder,
        config: {
          order: fc.order.slice(),
          enabled: fc.enabled,
          smartUrgent: !!fc.smartUrgent,
          starOnly: !!fc.starOnly,
          rangeDays: rangeDays,
          density: fc.density,
          showStats: !!fc.showStats
        },
        events: fEvents,
        homework: fHw,
        tasks: fTasks
      };
    } catch (eFc) { console.warn('WidgetData focus build error:', eFc); }

    return payload;
  }

  function sync(immediate) {
    scheduleMidnightRefresh();
    if (timer) { clearTimeout(timer); timer = null; }
    var run = function () {
      timer = null;
      try {
        if (!AR.Bridge || !AR.Bridge.syncWidget) {
          return Promise.resolve({ ok: false, count: 0, error: 'bridge unavailable' });
        }
        var json = JSON.stringify(buildPayload());
        return Promise.resolve(AR.Bridge.syncWidget(json)).then(function (res) {
          return res || { ok: true, count: 0, error: '' };
        }, function (err) {
          console.warn('WidgetData sync failed:', err);
          return { ok: false, count: 0, error: (err && err.message) || String(err) };
        });
      } catch (e) {
        console.warn('WidgetData build/sync error:', e);
        return Promise.resolve({ ok: false, count: 0, error: (e && e.message) || String(e) });
      }
    };
    if (immediate) { return run(); }
    timer = setTimeout(run, 400);
    return Promise.resolve({ ok: true, scheduled: true });
  }

  AR.WidgetData = { build: buildPayload, sync: sync, ELEMENTS: ELEMENTS, hidden: hiddenMap, focusConfig: focusConfig };
})();
