/* ──────────────────────────────────────────────────────────────
   Allegro · 提醒调度（真实系统通知 + 可选 AI 安排）

   支持五类来源，合并成一个数组下发，原生按 channel 分三级渠道：
     ① 课程提醒    —— 每门课可单独设提前量（-1 = 关闭），支持同教室连堂合并
     ② 每日定时    —— 每天 1~4 个时间点，汇总 / 按类型 / 每条单独
     ③ 任务专属    —— 某个任务单独的时间点（单任务卡）
     ④ 作业提醒    —— 作业从布置日起每天提醒，直到勾掉
     ⑤ 日程与考试  —— 考试/星标走 urgent 渠道并支持前晚预告，单条可覆盖提前量

   AI 协同（仅开发者模式开启 AI 接口后生效）：
     · 变动后防抖 10s 打包近场（默认 48h）+ 远期重要事项（默认 30 天）发 1 次文本请求
     · 返回结果校验通过后缓存到本地，并与第 3–N 天本地硬提醒无缝拼接
     · 断网 / 报错 / 未配置 AI 时自动回退本地排程，绝不漏响
     · 严格隔离隐私：绝不读取或发送 Whisper 加密日记与 Pocket 私人内容

   严格 ES5（兼容旧 Android WebView）。
   ────────────────────────────────────────────────────────────── */

(function () {
  'use strict';

  var DAYS_AHEAD = 7;
  var DEBOUNCE_MS = 600;
  var AI_DEBOUNCE_MS = 10000;
  var MAX_ENTRIES = 512;
  var MIN_LEAD_MS = 30 * 1000;
  var MAX_DAILY_TIMES = 4;
  var MAX_PAYLOAD_BYTES = 220 * 1024;
  var PERM_WARN_KEY = 'allegro.reminders.permWarnAt.v1';
  var PERM_WARN_COOLDOWN_MS = 6 * 3600 * 1000;

  var FIRED_KEY = 'allegro.reminders.fired.v1';
  var FIRED_KEEP_MS = 3 * 86400000;
  var LEDGER_KEY = 'allegro.reminders.ledger.v1';
  var RECENT_COPY_KEY = 'allegro.reminders.recentCopy.v1';
  var LAST_SCHED_KEY = 'allegro.reminders.lastsched.v1';
  var AI_CACHE_KEY = 'allegro.reminders.aiCache.v1';
  var ALLDAY_SLOT_KEY = 'allegro.reminders.alldaySlot.v1';
  var BUSY_COUNT_KEY = 'allegro.reminders.busyCount.v1';
  var BUSY_OVERRIDES_KEY = 'allegro.reminders.busyOverrides.v1';
  var MAX_BUSY_PER_DAY = 3;
  var BUSY_AI_TIMEOUT_MS = 8000;
  var BUSY_MIN_LEAD_MS = 15 * 60 * 1000;
  var AI_CACHE_MAX_AGE_MS = 24 * 3600 * 1000;
  var AI_FAIL_COOLDOWN_MS = 120 * 1000;
  var transientTestEntry = null;

  var timer = null;
  var aiTimer = null;
  var aiInFlight = false;
  var aiDirty = false;
  var aiFailUntil = 0;
  var lastAiError = '';
  var lastResult = '';
  var lastResultAt = 0;
  var lastErrToastMsg = '';
  var lastErrToastAt = 0;
  var tickTimer = null;

  /* ── 三套 soul.md / context.md 预设（定位 + 写法 + 禁止 + 示例） ── */
  var PRESET_DOCS = {
    concise: {
      soul: [
        '# 提醒写法：精简',
        '',
        '## 定位',
        '只给行动需要的事实，像一块干净的指示牌。',
        '',
        '## 写法',
        '- 标题 12 字以内，直接写「时间 + 事项」或「事项 + 倒计时」。',
        '- 正文一行写完，用 · 分隔地点、要带的物品或截止时间。',
        '- 没有补充信息就留短，绝不为了凑字数硬写；课名可自然简称（高数/大物/史纲）。',
        '',
        '## 禁止',
        '- 不打招呼、不鼓励、不叮嘱。',
        '- 不用感叹号、emoji、波浪号和语气词。'
      ].join('\n'),
      context: ''
    },
    natural: {
      soul: [
        '# 提醒写法：自然',
        '',
        '## 定位',
        '像熟人顺手发的一条微信短消息：短、准、松弛，不端着也不像客服。',
        '',
        '## 写法',
        '- 事实优先，时间地点一眼看清，别绕弯。',
        '- 打破固定模板：不要每条都写成「A · B。C。」；可以是一个词组、半句话，或标题正文自然接成一句。',
        '- 没必要凑字数，没话可补就直接停；自然简称僵硬的公文课名（如高数、大物、史纲）。',
        '- 只有连堂、跨教学区换楼、考试逼近这类真实摩擦才顺带提一嘴；平时日程说完就走。',
        '- 同一件连续几天无变化的重复小事换个短说法带过，别每条都播报「2/3」「还差 1 次」（不要擅自跳过必保事项）。',
        '',
        '## 禁止',
        '- 不要客服套话和 AI 叮嘱（如「早安」「收尾」「稳住状态」「换换脑子」「按节奏来」「提前出门更从容」「辛苦了」「加油」）。',
        '- 不用感叹号、emoji、波浪号。',
        '- 标题 12 字以内，正文 34 字以内。'
      ].join('\n'),
      context: ''
    },
    warm: {
      soul: [
        '# 提醒写法：温暖',
        '',
        '## 定位',
        '陪用户一起过日常的温暖伙伴，在手机通知栏里跟他打招呼——有体温、会用「早安」「我们」「走吧」「一起」这样自然的口语，但不腻歪、不说教、不像客服。',
        '',
        '## 写法',
        '- 用完整、顺口的句子说话，别用「·」把信息切碎成表格。',
        '- 标题一眼看清是什么事（如早八连堂、下午跨楼、明天考试），正文顺着说一句真话。',
        '- 会结合上下文接话：早八就叫他一起出门，跨楼赶课就念叨一句别磨蹭，离期末只剩几天就轻轻提一嘴，忙完一天或考前就催他早点歇着。',
        '- 语气要有呼吸和变化，别每条都套同一个开头或结尾（不要每条结尾都加「记得喝水」「注意休息」）。',
        '- 同一件小事不用反复播报「2/3」「还差 1 次」，换句顺口的话带过就好（不要擅自跳过必保事项）。',
        '- 把僵硬的课程全称自然说成简称（如高数、大物、史纲）。',
        '',
        '## 禁止',
        '- 不要油腻撒娇、过度热情或角色扮演（不要「宝宝」「摸摸头」「贴贴」「加油鸭」「元气满满」「冲呀」「一切都会好的」）。',
        '- 标题 15 字以内，正文 48 字以内，一眼能读完。'
      ].join('\n'),
      context: ''
    }
  };

  /* ── 本地存储辅助 ── */
  function loadJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) { return fallback; }
      var parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (e) { return fallback; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { }
  }

  function loadFired() {
    var o = loadJson(FIRED_KEY, {});
    var cut = Date.now() - FIRED_KEEP_MS;
    var out = {};
    for (var k in o) {
      if (Object.prototype.hasOwnProperty.call(o, k) && Number(o[k]) > cut) { out[k] = Number(o[k]); }
    }
    return out;
  }
  function saveFired(o) { saveJson(FIRED_KEY, o); }

  function loadLedger() {
    var o = loadJson(LEDGER_KEY, {});
    var cut = Date.now() - FIRED_KEEP_MS;
    var out = {};
    for (var k in o) {
      if (Object.prototype.hasOwnProperty.call(o, k) && o[k]) {
        var keepUntil = Math.max(Number(o[k].at) || 0, Number(o[k].eventAtMs) || 0);
        if (keepUntil > cut) { out[k] = o[k]; }
      }
    }
    return out;
  }
  function saveLedger(o) { saveJson(LEDGER_KEY, o); }

  function loadRecentCopy() {
    var arr = loadJson(RECENT_COPY_KEY, []);
    return Array.isArray(arr) ? arr : [];
  }
  function pushRecentCopy(title, text) {
    if (!title && !text) { return; }
    var arr = loadRecentCopy();
    var tStr = String(title || '');
    var xStr = String(text || '');
    for (var i = arr.length - 1; i >= Math.max(0, arr.length - 4); i--) {
      if (arr[i] && arr[i].title === tStr && arr[i].text === xStr) { return; }
    }
    arr.push({ title: tStr, text: xStr, at: Date.now() });
    if (arr.length > 12) { arr = arr.slice(arr.length - 12); }
    saveJson(RECENT_COPY_KEY, arr);
  }
  function harvestDeliveredRecentCopy(nowMs) {
    var snap = loadJson(LAST_SCHED_KEY, null);
    if (!Array.isArray(snap) || !snap.length) { return; }
    var tNow = Number(nowMs) || Date.now();
    var floor = tNow - 86400000;
    var remaining = [];
    var changed = false;
    var recent = null;
    var recentChanged = false;
    for (var i = 0; i < snap.length; i++) {
      var it = snap[i];
      if (!it || !it.atMs) { changed = true; continue; }
      if (it.atMs <= tNow && it.atMs >= floor) {
        var tStr = String(it.title || '');
        var xStr = String(it.text || '');
        if (tStr || xStr) {
          if (!recent) { recent = loadRecentCopy(); }
          var dup = false;
          for (var ri = recent.length - 1; ri >= Math.max(0, recent.length - 4); ri--) {
            if (recent[ri] && recent[ri].title === tStr && recent[ri].text === xStr) { dup = true; break; }
          }
          if (!dup) {
            recent.push({ title: tStr, text: xStr, at: Date.now() });
            if (recent.length > 12) { recent = recent.slice(recent.length - 12); }
            recentChanged = true;
          }
        }
        changed = true;
      } else if (it.atMs > tNow) {
        remaining.push(it);
      } else {
        changed = true;
      }
    }
    if (recentChanged && recent) { saveJson(RECENT_COPY_KEY, recent); }
    if (changed) { saveJson(LAST_SCHED_KEY, remaining); }
  }

  function loadAiCache() {
    var o = loadJson(AI_CACHE_KEY, null);
    if (!o || typeof o !== 'object' || !Array.isArray(o.items)) { return null; }
    return o;
  }
  function saveAiCache(o) { saveJson(AI_CACHE_KEY, o); }

  function skipSource(sourceKey, eventAtMs, reason, title) {
    if (!sourceKey) { return; }
    var l = loadLedger();
    l[sourceKey] = {
      at: Date.now(),
      eventAtMs: Number(eventAtMs) || 0,
      reason: String(reason || '已跳过'),
      title: clipTxt(title || '', 24)
    };
    saveLedger(l);
  }
  function unskipSource(sourceKey) {
    if (!sourceKey) { return; }
    var l = loadLedger();
    if (Object.prototype.hasOwnProperty.call(l, sourceKey)) {
      delete l[sourceKey];
      saveLedger(l);
    }
  }
  function skipItem(item, reason) {
    if (!item) { return; }
    var l = loadLedger();
    var nowT = Date.now();
    var rStr = String(reason || '已跳过');
    var tStr = clipTxt(item.title || '', 24);
    if (Array.isArray(item._mergedKeys) && item._mergedKeys.length) {
      for (var i = 0; i < item._mergedKeys.length; i++) {
        var mk = item._mergedKeys[i];
        if (mk && mk.sourceKey) {
          l[mk.sourceKey] = { at: nowT, eventAtMs: Number(mk.eventAtMs) || 0, reason: rStr, title: tStr };
        }
      }
    } else {
      var sk = item.sourceKey || item.id;
      if (!sk) { return; }
      l[sk] = { at: nowT, eventAtMs: Number(item.eventStartMs || item.atMs) || 0, reason: rStr, title: tStr };
    }
    saveLedger(l);
  }
  function unskipItem(item) {
    if (!item) { return; }
    var l = loadLedger();
    var changed = false;
    if (Array.isArray(item._mergedKeys) && item._mergedKeys.length) {
      for (var i = 0; i < item._mergedKeys.length; i++) {
        var mk = item._mergedKeys[i];
        if (mk && mk.sourceKey && Object.prototype.hasOwnProperty.call(l, mk.sourceKey)) {
          delete l[mk.sourceKey];
          changed = true;
        }
      }
    } else {
      var sk = item.sourceKey || item.id;
      if (sk && Object.prototype.hasOwnProperty.call(l, sk)) {
        delete l[sk];
        changed = true;
      }
    }
    if (changed) { saveLedger(l); }
  }
  function clearSkipLedger() {
    try { localStorage.removeItem(LEDGER_KEY); } catch (e) { }
  }
  function clearLedger() {
    clearSkipLedger();
    try { localStorage.removeItem(FIRED_KEY); } catch (e2) { }
  }

  /* ── 设置读取 ── */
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
    return {
      enabled: false, times: [], mode: 'pending', skipWhenDone: true, includeEvents: true,
      weekdaysOnly: false, eventReminders: true, quietEnabled: true,
      quietStart: '23:00', quietEnd: '07:30', quietPierce: true
    };
  }

  function smartCfg() {
    try {
      if (AR.Store.notifSmart) { return AR.Store.notifSmart(); }
    } catch (e) { }
    return {
      aiEnabled: true, mode: 'full', tone: 'natural', lastPreset: 'natural',
      prefText: '', soulMd: '', contextMd: '', refreshPolicy: 'onChange', thinkingLevel: 'auto',
      nearHours: 48, radarDays: 30, radarExam: true, radarLongTask: true, relayDays: 7,
      mergeConsec: true, mergeWinMin: 15, antiRepeatKeep: 5,
      scopeClass: true, scopeEvent: true, scopeHw: true, scopeTask: true,
      ctxSemester: true, ctxSchedule: true, ctxTaskProfile: true, ctxSkipFeedback: true
    };
  }

  function getActiveSoulMd() {
    var sm = smartCfg();
    if (sm.tone === 'custom' && sm.soulMd) { return sm.soulMd; }
    var p = PRESET_DOCS[sm.tone] || PRESET_DOCS[sm.lastPreset] || PRESET_DOCS.natural;
    return p.soul;
  }

  function getActiveContextMd() {
    var sm = smartCfg();
    return String(sm.contextMd || '');
  }

  function anyEnabled() { return enabled() || dailyCfg().enabled; }

  function leadMinutes() {
    var n = Number(notifSettings().defaultOffset);
    if (!isFinite(n) || n <= 0) { return 15; }
    return Math.max(5, Math.min(60, Math.round(n)));
  }

  function msOf(day, hm) {
    if (!day || !hm) { return 0; }
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hm));
    if (!m) { return 0; }
    var h = Number(m[1]), mi = Number(m[2]);
    if (!isFinite(h) || !isFinite(mi) || h > 23 || mi > 59) { return 0; }
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, mi, 0, 0).getTime();
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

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

  function hmToMin(hm) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || ''));
    if (!m) { return -1; }
    return Number(m[1]) * 60 + Number(m[2]);
  }

  function isPlannedTask(t) {
    if (!t) { return false; }
    if (t.goal && Number(t.goal.target) > 0) { return true; }
    var c = t.cadence || {};
    return !!c.type && c.type !== 'unlimited';
  }

  function taskProgress(t, day) {
    var key = AR.Util.dateKey(day);
    var sum = 0;
    try { sum = AR.Store.todoDaySum(t, key); } catch (e) { sum = 0; }
    var unit = (t && t.goal && t.goal.unit) || '';
    var goalTarget = (t && t.goal && Number(t.goal.target)) || 0;
    var pr = null;
    try { pr = AR.Store.todoProgress ? AR.Store.todoProgress(t, day) : null; } catch (e) { pr = null; }
    var cumDone = (pr && isFinite(pr.total)) ? Number(pr.total) : sum;
    var goalReached = !!(goalTarget > 0 && cumDone >= goalTarget);
    if (goalReached) {
      return {
        done: cumDone, target: goalTarget, unit: unit,
        pending: false, weekly: false, cumulative: true, goalReached: true,
        total: cumDone, goalTarget: goalTarget, goalUnit: unit
      };
    }
    var cType = (t && t.cadence && t.cadence.type) || '';
    if (pr && pr.periodUnit === '本周') {
      var pt = Number(pr.periodGoal) || (t && t.cadence && Number(t.cadence.times)) || 1;
      var pd = Number(pr.periodDone) || 0;
      return {
        done: pd, target: pt, unit: '次',
        pending: pd < pt, weekly: true, cumulative: false, goalReached: false,
        total: cumDone, goalTarget: goalTarget, goalUnit: unit
      };
    }
    if (cType && cType !== 'unlimited') {
      if (pr && isFinite(pr.required) && Number(pr.required) === 0) {
        return {
          done: 0, target: 0, unit: '次',
          pending: false, weekly: false, cumulative: false, goalReached: false,
          total: cumDone, goalTarget: goalTarget, goalUnit: unit
        };
      }
      var pGoal = (pr && pr.periodGoal > 0) ? Number(pr.periodGoal) : 1;
      var pDone = 0;
      if (pr && isFinite(pr.periodDone)) { pDone = Number(pr.periodDone); }
      else {
        try { pDone = AR.Store.todoDayCount ? AR.Store.todoDayCount(t, key) : sum; } catch (e2) { pDone = sum; }
      }
      return {
        done: pDone, target: pGoal, unit: '次',
        pending: pDone < pGoal, weekly: false, cumulative: false, goalReached: false,
        total: cumDone, goalTarget: goalTarget, goalUnit: unit
      };
    }
    if (goalTarget > 0) {
      return {
        done: cumDone, target: goalTarget, unit: unit,
        pending: cumDone < goalTarget, weekly: false, cumulative: true, goalReached: false,
        total: cumDone, goalTarget: goalTarget, goalUnit: unit
      };
    }
    var todayCnt = (pr && isFinite(pr.today)) ? Number(pr.today) : sum;
    return {
      done: todayCnt, target: 1, unit: '',
      pending: todayCnt < 1, weekly: false, cumulative: false, goalReached: false,
      total: cumDone, goalTarget: 0, goalUnit: ''
    };
  }

  function loadAllDaySlots(todayKey) {
    var o = loadJson(ALLDAY_SLOT_KEY, {});
    var out = {};
    if (!o || typeof o !== 'object') { return out; }
    for (var k in o) {
      if (!Object.prototype.hasOwnProperty.call(o, k)) { continue; }
      if (!todayKey || k.slice(-todayKey.length - 1) === (':' + todayKey)) {
        out[k] = Number(o[k]) || 0;
      }
    }
    return out;
  }
  function saveAllDaySlots(o) { saveJson(ALLDAY_SLOT_KEY, o); }

  function scopedEvents() {
    var st = null;
    try { st = AR.Store.get ? AR.Store.get() : null; } catch (e) { return []; }
    var list = (st && Array.isArray(st.events)) ? st.events : [];
    var isoOn = false;
    var curSid = '';
    var demoMap = {};
    var inDemo = false;
    try {
      isoOn = !!(AR.Store.semesterIsolationSettings && AR.Store.semesterIsolationSettings().events);
      demoMap = (AR.Store.demoSemesterIds ? AR.Store.demoSemesterIds() : {}) || {};
      if (AR.Store.currentSemester) {
        var cur = AR.Store.currentSemester();
        curSid = cur ? String(cur.id || '') : '';
      }
      inDemo = !!(curSid && demoMap[curSid]);
    } catch (e2) { isoOn = false; curSid = ''; demoMap = {}; inDemo = false; }
    var hasDemo = false;
    for (var dk in demoMap) {
      if (Object.prototype.hasOwnProperty.call(demoMap, dk)) { hasDemo = true; break; }
    }
    if (!inDemo && !hasDemo && (!isoOn || !curSid)) { return list; }
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var ev = list[i];
      if (!ev) { continue; }
      var evSid = ev.semesterId ? String(ev.semesterId) : '';
      if (inDemo) {
        if (!evSid || evSid !== curSid) { continue; }
      } else {
        if (ev.isDemo === true || (evSid && demoMap[evSid])) { continue; }
        if (isoOn && curSid && evSid && evSid !== curSid) { continue; }
      }
      out.push(ev);
    }
    return out;
  }

  function assignmentsFor(day) {
    var key = AR.Util.dateKey(day);
    var list = [];
    try { list = AR.Store.taskList() || []; } catch (e) { list = []; }
    var out = [];
    for (var i = 0; i < list.length && out.length < 300; i++) {
      var a = list[i];
      if (!a || a.deletedAt || a.done) { continue; }
      var dk = String(a.date || '');
      var due = a.due || a.dueDate || '';
      var hasDue = /^\d{4}-\d{2}-\d{2}$/.test(String(due));
      if (!dk) {
        if (!hasDue) { continue; }
      } else if (dk > key && (!hasDue || due > key)) {
        continue;
      }
      var overdue = !!(hasDue && due < key);
      var dueToday = !!(hasDue && due === key);
      out.push({
        id: a.id, text: a.text || '作业', day: dk || due,
        courseId: a.courseId || '', dueDate: hasDue ? due : '',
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

  function inQuietWindow(hmStr, dl) {
    if (!dl || dl.quietEnabled === false) { return false; }
    var curMin = hmToMin(hmStr);
    if (curMin < 0) { return false; }
    var sMin = hmToMin(dl.quietStart || '23:00');
    var eMin = hmToMin(dl.quietEnd || '07:30');
    if (sMin < 0) { sMin = 23 * 60; }
    if (eMin < 0) { eMin = 7 * 60 + 30; }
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

  function dayClasses(day) {
    try {
      if (!AR.Schedule || !AR.Schedule.dayItems) { return []; }
      var sem = null;
      try { sem = AR.Store.currentSemester(); } catch (e) { }
      return AR.Schedule.dayItems(day, sem) || [];
    } catch (e) { return []; }
  }

  function eventEndKey(ev) {
    var s = String((ev && ev.date) || '');
    var e = String((ev && ev.endDate) || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(e) && e >= s) { return e; }
    return s;
  }

  function dayEvents(day) {
    var key = AR.Util.dateKey(day);
    var list = scopedEvents();
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var ev = list[i];
      if (!ev || ev.deletedAt || ev.archived) { continue; }
      var evStartK = String(ev.date || '');
      if (!evStartK) { continue; }
      var evEndK = eventEndKey(ev);
      if (key < evStartK || key > evEndK) { continue; }
      if (eventLeadEffective(ev) < 0) { continue; }
      var isExam = (ev.type === 'exam') || (ev.type === 'quiz');
      out.push({
        id: ev.id, text: ev.title || '日程', start: ev.start || '', end: ev.end || '',
        type: ev.type || '', star: !!ev.star, isExam: isExam, place: ev.place || ev.location || ''
      });
    }
    out.sort(function (a, b) {
      if (a.isExam !== b.isExam) { return a.isExam ? -1 : 1; }
      if (a.star !== b.star) { return a.star ? -1 : 1; }
      return String(a.start).localeCompare(String(b.start));
    });
    return out;
  }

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
      if (pr.goalReached) { continue; }
      var item = {
        id: t.id, text: t.text || '任务', done: pr.done, target: pr.target, unit: pr.unit,
        pending: pr.pending, weekly: !!pr.weekly, cumulative: !!pr.cumulative, ratio: pr.target > 0 ? (pr.done / pr.target) : 0,
        due: due, dueOverdue: dueOverdue, dueToday: dueToday, dueTomorrow: dueTomorrow,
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
    var unmutedClasses = dayClasses(day).filter(function (c) {
      var cid = (c && (c.courseId || (c.course && c.course.id))) || '';
      if (!cid || !AR.Store.courseLeadMin) { return true; }
      try { return AR.Store.courseLeadMin(cid) >= 0; } catch (eC) { return true; }
    });
    return {
      tasks: pend, doneCount: doneCount, muted: muted, unplanned: unplanned,
      assignments: assignmentsFor(day), classes: unmutedClasses, events: dayEvents(day)
    };
  }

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

  function remainingClassesAt(classes, hm) {
    var curM = hmToMin(hm);
    if (curM < 0) { return classes || []; }
    var res = [];
    for (var i = 0; i < (classes || []).length; i++) {
      var c = classes[i];
      var sM = hmToMin(c.start);
      var eM = hmToMin(c.end);
      if (eM <= sM && sM >= 0) { eM = sM + 45; }
      if (eM < 0 || eM > curM) { res.push(c); }
    }
    return res;
  }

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
        bodyParts.push('首节 ' + (c0.start || '') + ' ' + clipTxt(c0.displayName || (c0.course && c0.course.name), 12) + loc0);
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
        bodyParts.push((rc0.start || '') + ' ' + clipTxt(rc0.displayName || (rc0.course && rc0.course.name), 12) + rloc0);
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
          bodyParts.push('明天：' + tomClasses.length + ' 节课（首节 ' + clipTxt(tomClasses[0].displayName || (tomClasses[0].course && tomClasses[0].course.name), 10) + '）');
        }
      }
    }

    if (!titleParts.length) { titleParts.push('今日简报'); }
    if (!bodyParts.length) { bodyParts.push(allDone ? '今天已完成所有待办，注意休息' : '保持节奏'); }
    return { title: titleParts.join(' · '), text: bodyParts.slice(0, maxLines).join(' ｜ ') };
  }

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

  function taskLine(t, day) {
    var pr = taskProgress(t, day);
    var u = pr.unit ? (' ' + pr.unit) : '';
    var prefix = pr.cumulative ? '累计 ' : (pr.weekly ? '本周 ' : '今天 ');
    var extra = '';
    if (!pr.cumulative && pr.goalTarget > 0) {
      extra = ' · 累计 ' + pr.total + '/' + pr.goalTarget + (pr.goalUnit ? (' ' + pr.goalUnit) : '');
    }
    if (pr.goalReached) { return '总目标已达标 ' + pr.total + '/' + pr.goalTarget + (pr.goalUnit ? (' ' + pr.goalUnit) : ''); }
    if (!pr.pending) { return prefix + '已完成 ' + pr.done + '/' + pr.target + u + extra; }
    var left = pr.target - pr.done;
    return prefix + pr.done + '/' + pr.target + u + (left > 0 ? (' · 还差 ' + left + u) : '') + extra;
  }

  function normRoom(raw) {
    return String(raw || '').replace(/\s+/g, '').toLowerCase();
  }

  /**
   * 算出本地确定性提醒（纯函数，保留与 verify-reminders.js 的完全兼容）。
   */
  function build(now) {
    var U = AR.Util;
    now = now || new Date();
    var out = [];
    var floor = now.getTime() + MIN_LEAD_MS;
    var dl = dailyCfg();
    var sm = smartCfg();
    var dailyOn = dl && dl.enabled === true;
    var classOn = enabled() && sm.scopeClass !== false;
    var daysAhead = Math.max(3, Math.min(14, Number(sm.relayDays) || DAYS_AHEAD));
    var pierceQuiet = dl.quietPierce !== false;

    /* ① 课程提醒（支持同教室连堂合并 + 考试/早课免打扰穿透） */
    if (classOn && AR.Schedule && AR.Schedule.dayItems) {
      var sem = null;
      try { sem = AR.Store.currentSemester(); } catch (e) { }
      var defLead = leadMinutes();
      var allPendHw = [];
      if (sm.scopeHw !== false) {
        try { allPendHw = assignmentsFor(U.startOfDay(now)); } catch (eHw) { allPendHw = []; }
      }
      for (var d = 0; d < daysAhead; d++) {
        var day = U.addDays(U.startOfDay(now), d);
        var dayK = U.dateKey(day);
        var items = [];
        try { items = AR.Schedule.dayItems(day, sem) || []; } catch (e) { items = []; }
        var sortedItems = items.slice().sort(function (a, b) {
          return hmToMin(a.start) - hmToMin(b.start);
        });
        var prevMerged = null;
        for (var i = 0; i < sortedItems.length; i++) {
          var it = sortedItems[i];
          var startMs = msOf(day, it.start);
          if (!startMs) { continue; }
          var courseId = it.courseId || (it.course && it.course.id) || '';
          var roomNorm = normRoom(it.location && it.location.raw);
          var startMin = hmToMin(it.start);
          var endMin = hmToMin(it.end);

          /* 同教室连堂合并：同课程 + 同教室 + 间隔 0~30 分钟 */
          if (sm.mergeConsec !== false && prevMerged && courseId && prevMerged.courseId === courseId
              && prevMerged.roomNorm === roomNorm && prevMerged.endMin >= 0 && startMin >= 0
              && (startMin - prevMerged.endMin) >= 0 && (startMin - prevMerged.endMin) <= 30) {
            prevMerged.endMin = endMin >= 0 ? endMin : prevMerged.endMin;
            if (it.end && prevMerged.entry && prevMerged.entry.text) {
              prevMerged.entry.text = prevMerged.entry.text.replace(/^(\d{1,2}:\d{2})(?:–\d{1,2}:\d{2})?/, '$1–' + it.end);
            }
            if (!prevMerged.consecTagged && prevMerged.entry) {
              prevMerged.consecTagged = true;
              if (prevMerged.entry.title.indexOf('[连堂]') < 0) {
                prevMerged.entry.title += ' [连堂]';
              }
            }
            if (it.note && prevMerged.entry) {
              var nextNote = clipTxt(it.note, 18);
              if (nextNote && String(prevMerged.entry.text || '').indexOf(nextNote) < 0) {
                prevMerged.entry.text += ' · 备注：' + nextNote;
              }
              var nextInlineNote = buildClassInlineNote(it);
              if (nextInlineNote && String(prevMerged.entry._note || '').indexOf(nextInlineNote) < 0) {
                prevMerged.entry._note = clipTxt((prevMerged.entry._note ? (prevMerged.entry._note + '；') : '') + nextInlineNote, 80);
              }
            }
            continue;
          }

          var lead = defLead;
          try { if (AR.Store.courseLeadMin && courseId) { lead = AR.Store.courseLeadMin(courseId); } } catch (e) { }
          if (lead < 0) { prevMerged = null; continue; }
          var atMs = startMs - lead * 60000;
          if (atMs <= floor) { prevMerged = null; continue; }
          if (!pierceQuiet && inQuietWindow(hmOfMs(atMs), dl)) { prevMerged = null; continue; }

          var tag = '';
          if (it.kind && it.kind !== 'normal') {
            tag = (it.kind === 'add' || it.kind === 'makeup') ? '补课'
              : ((it.kind === 'move' || it.kind === 'moved-in') ? '调课' : '单次调整');
          } else if (it.isConsecutive) { tag = '连堂'; }
          var cName = it.displayName || ((it.course && it.course.name) ? it.course.name : '上课提醒');
          var titleStr = (lead === 0 ? '即将开始 · ' : (lead + ' 分钟后 · ')) + cName + (tag ? (' [' + tag + ']') : '');
          var textParts = [it.start + (it.end ? ('–' + it.end) : '')];
          if (it.location && it.location.raw) { textParts.push(it.location.raw); }
          var cHw = null;
          for (var hi = 0; hi < allPendHw.length; hi++) {
            if (allPendHw[hi].courseId && courseId && String(allPendHw[hi].courseId) === String(courseId)) {
              cHw = allPendHw[hi];
              break;
            }
          }
          if (cHw) { textParts.push(formatCourseHwTag(cHw, dayK)); }
          if (it.note) { textParts.push('备注：' + clipTxt(it.note, 18)); }
          var remId = String(it.blockId || courseId || 'x') + ((it.override && it.override.id) ? ('-' + it.override.id) : '') + '-' + dayK;
          var clsInlineNote = buildClassInlineNote(it);
          var entry = {
            id: remId,
            sourceKey: 'course:' + (courseId || remId) + ':' + dayK + ':' + String(it.blockId || (it.override && it.override.id) || '0'),
            atMs: atMs,
            eventStartMs: startMs,
            title: titleStr,
            text: textParts.join(' · '),
            channel: 'class',
            target: courseId ? ('course:' + courseId) : 'view:today'
          };
          if (clsInlineNote) { entry._note = clsInlineNote; }
          out.push(entry);
          prevMerged = { courseId: courseId, roomNorm: roomNorm, endMin: endMin, consecTagged: !!it.isConsecutive, entry: entry };
        }
      }
    }

    /* ①b 日程与考试独立提醒（考试/星标走 urgent 渠道 + 单条提前量覆盖 + 跨天 endDate） */
    if (anyEnabled() && sm.scopeEvent !== false && dl && dl.eventReminders !== false) {
      var rawEvs = scopedEvents();
      var startDay = U.startOfDay(now);
      var endKey = U.dateKey(U.addDays(startDay, daysAhead));
      var startKey = U.dateKey(startDay);
      var todayBusy = null;
      var allDaySlots = loadAllDaySlots(startKey);
      var allDaySlotsDirty = false;
      for (var ei = 0; ei < rawEvs.length; ei++) {
        var ev = rawEvs[ei];
        if (!ev || ev.deletedAt || ev.archived || !ev.date) { continue; }
        var evStartK = String(ev.date);
        var evEndK = eventEndKey(ev);
        if (evEndK < startKey || evStartK > endKey) { continue; }
        var evTitle = ev.title || '日程';
        var isExamOrStar = ev.star || ev.type === 'exam' || ev.type === 'quiz';
        var evLead = eventLeadEffective(ev);
        if (evLead < 0) { continue; }

        var loopStartK = evStartK > startKey ? evStartK : startKey;
        var loopEndK = evEndK < endKey ? evEndK : endKey;
        var loopDay = U.parseDateKey ? U.parseDateKey(loopStartK) : null;
        if (!loopDay) { continue; }
        var spanGuard = 0;
        while (spanGuard < 14) {
          var curK = U.dateKey(loopDay);
          if (curK > loopEndK) { break; }
          var evStartMs = ev.start ? msOf(loopDay, ev.start) : msOf(loopDay, '08:30');
          var evAt = ev.start ? (evStartMs - evLead * 60000) : evStartMs;
          /* 当天全天日程过了 08:30（如午后新建/刷新），按半小时稳定槽位补进 nearItems 并锚定当日槽位，避免每次 sync() 向后无限顺延 */
          if (!ev.start && curK === startKey && evAt <= floor) {
            var adKey = String(ev.id) + ':' + curK;
            var savedSlot = Number(allDaySlots[adKey]) || 0;
            var dayEndMs = msOf(U.addDays(loopDay, 1), '00:00') - 1;
            if (savedSlot > 0 && savedSlot <= dayEndMs && U.dateKey(new Date(savedSlot)) === curK
                && savedSlot >= now.getTime() - 60000) {
              evAt = savedSlot;
            } else {
              if (!todayBusy) { todayBusy = collectBusyIntervals(now, 24); }
              var nowMinC = now.getHours() * 60 + now.getMinutes();
              var slotMinC = Math.ceil((nowMinC + 15) / 30) * 30;
              var catchMs = (slotMinC < 1440) ? msOf(loopDay, minToHm(slotMinC)) : 0;
              if (catchMs) {
                var pickedMs = findComfortableSlot(catchMs, floor + 1, dayEndMs, dl, todayBusy, {
                  respectQuiet: !(pierceQuiet && isExamOrStar),
                  minGapMin: 30,
                  preferComfortable: true
                });
                if (pickedMs && U.dateKey(new Date(pickedMs)) === curK) {
                  evAt = pickedMs;
                  allDaySlots[adKey] = pickedMs;
                  allDaySlotsDirty = true;
                }
              }
            }
          }
          var evInlineNote = clipTxt(ev.note || '', 80);
          if (evAt > floor && ((pierceQuiet && isExamOrStar) || !inQuietWindow(hmOfMs(evAt), dl))) {
            var evPrefix = ev.start ? (evLead === 0 ? '即将开始 · ' : (evLead + ' 分钟后 · ')) : '今日日程 · ';
            var evEntry = {
              id: 'ev-' + ev.id + '-' + curK,
              sourceKey: 'event:' + ev.id + ':' + curK,
              atMs: evAt,
              eventStartMs: evStartMs,
              title: evPrefix + evTitle + (ev.star ? ' ★' : ''),
              text: (ev.start ? (ev.start + (ev.end ? ('–' + ev.end) : '')) : '全天日程') + ((ev.place || ev.location) ? (' · ' + (ev.place || ev.location)) : ''),
              channel: isExamOrStar ? 'urgent' : 'daily',
              target: 'event:' + ev.id,
              _allDay: !ev.start,
              _eventDate: curK
            };
            if (evInlineNote) { evEntry._note = evInlineNote; }
            out.push(evEntry);
          }
          if (isExamOrStar && curK === evStartK) {
            var prevDay = U.addDays(loopDay, -1);
            var prevAt = msOf(prevDay, '20:00');
            if (prevAt > floor && (pierceQuiet || !inQuietWindow('20:00', dl))) {
              var prePrefix = ev.type === 'exam' ? '明天考试 · ' : (ev.type === 'quiz' ? '明天测验 · ' : '明天重要日程 · ');
              var evPreEntry = {
                id: 'evpre-' + ev.id + '-' + evStartK,
                sourceKey: 'eventpre:' + ev.id + ':' + evStartK,
                atMs: prevAt,
                eventStartMs: evStartMs,
                title: prePrefix + evTitle,
                text: (ev.start ? ('明日 ' + ev.start) : '明天全天') + ((ev.place || ev.location) ? (' · ' + (ev.place || ev.location)) : '') + ' · 提前准备好',
                channel: 'urgent',
                target: 'event:' + ev.id
              };
              if (evInlineNote) { evPreEntry._note = evInlineNote; }
              out.push(evPreEntry);
            }
          }
          loopDay = U.addDays(loopDay, 1);
          spanGuard++;
        }
      }
      if (allDaySlotsDirty) { saveAllDaySlots(allDaySlots); }
    }

    /* ②③④ 每日提醒：汇总 / 按类型 / 每条单独 */
    if (dailyOn) {
      var times = normTimes(dl.times);
      var form = dl.form || 'summary';
      var maxLines = Math.max(1, dl.maxPerNotify || 3);
      var maxEach = Math.max(1, dl.maxEachItems || 8);
      if (times.length) {
        var cachedSnap = null;
        for (var dd = 0; dd < daysAhead; dd++) {
          var dday = U.addDays(U.startOfDay(now), dd);
          var dow = dday.getDay();
          var weekend = dl.weekdaysOnly && (dow === 0 || dow === 6);
          var dayKey = U.dateKey(dday);
          var snap = cachedSnap || daySnapshot(dday);
          var tomorrowSnap = (form === 'summary') ? daySnapshot(U.addDays(dday, 1)) : null;
          cachedSnap = tomorrowSnap;
          var pend = (sm.scopeTask !== false) ? snap.tasks : [];
          var sharedPend = pend.filter(function (x) { return !x.hasOwnTimes; });
          var hw = (sm.scopeHw !== false) ? snap.assignments : [];
          var allDone = (sm.scopeTask !== false) && pend.length === 0 && snap.doneCount > 0;
          var skipTasks = weekend || (dl.mode !== 'always' && dl.skipWhenDone && allDone);
          var hwEmitted = false;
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
                  var it2 = sharedPend[q];
                  var uu = it2.unit ? (' ' + it2.unit) : '';
                  var left = it2.target - it2.done;
                  out.push({
                    id: 'task-' + it2.id + '-' + dayKey + '-' + stamp,
                    sourceKey: 'task:' + it2.id + ':' + dayKey + ':' + stamp,
                    atMs: at2,
                    title: it2.text,
                    text: (it2.cumulative ? '累计 ' : (it2.weekly ? '本周 ' : '今天 ')) + it2.done + '/' + it2.target + uu + (left > 0 ? (' · 还差 ' + left + uu) : ''),
                    channel: 'daily',
                    target: 'task:' + it2.id
                  });
                  shown++;
                }
                var rest = sharedPend.length - shown;
                if (rest > 0) {
                  out.push({ id: base + '-more', sourceKey: base + '-more', atMs: at2, title: '还有 ' + rest + ' 项任务', text: '打开应用查看完整列表', channel: 'daily', target: 'view:custom' });
                }
              }
              if (!weekend && !hwEmitted && hw.length) {
                hwEmitted = true;
                for (var w = 0; w < hw.length && w < maxEach; w++) {
                  out.push({
                    id: 'hw-' + hw[w].id + '-' + dayKey,
                    sourceKey: 'hw:' + hw[w].id + ':' + dayKey,
                    atMs: at2,
                    title: '作业：' + hw[w].text,
                    text: (hw[w].overdue ? '已逾期 · ' : (hw[w].dueToday ? '今日截止 · ' : '')) + '布置于 ' + hw[w].day + ' · 还没完成',
                    channel: 'daily',
                    target: 'hw:' + hw[w].id
                  });
                }
              }
            } else if (form === 'byType') {
              if (!skipTasks && sharedPend.length) {
                out.push({ id: base + '-t', sourceKey: base + '-t', atMs: at2, title: '今天还有 ' + sharedPend.length + ' 项任务', text: linesOf(sharedPend, maxLines), channel: 'daily', target: 'view:custom' });
              }
              if (!weekend && hw.length) {
                out.push({ id: base + '-a', sourceKey: base + '-a', atMs: at2, title: '今天 ' + hw.length + ' 项作业', text: hw.slice(0, maxLines).map(function (x) { return x.text + (x.overdue ? '(逾期)' : (x.dueToday ? '(今日截止)' : '')); }).join(' · '), channel: 'daily', target: 'view:custom' });
              }
              var snapClsOn = (sm.scopeClass !== false);
              var snapEvOn = (sm.scopeEvent !== false);
              var remCls = snapClsOn ? remainingClassesAt(snap.classes, hm) : [];
              if (dl.includeEvents && remCls.length) {
                out.push({ id: base + '-c', sourceKey: base + '-c', atMs: at2, title: '今天 ' + remCls.length + ' 节课', text: remCls.slice(0, maxLines).map(function (c) { return String(c.start || '') + ' ' + (c.displayName || (c.course && c.course.name) || ''); }).join(' · '), channel: 'daily', target: 'view:today' });
              }
              if (dl.includeEvents && snapEvOn && snap.events.length) {
                out.push({ id: base + '-e', sourceKey: base + '-e', atMs: at2, title: '今天 ' + snap.events.length + ' 条日程', text: snap.events.slice(0, maxLines).map(function (e2) { return String(e2.start || '') + ' ' + e2.text; }).join(' · '), channel: 'daily', target: 'view:today' });
              }
            } else {
              var snapBrief = {
                tasks: snap.tasks, doneCount: snap.doneCount, muted: snap.muted, unplanned: snap.unplanned,
                assignments: snap.assignments,
                classes: (sm.scopeClass !== false) ? remainingClassesAt(snap.classes, hm) : [],
                events: (sm.scopeEvent !== false) ? snap.events : []
              };
              var tomBrief = {
                tasks: tomorrowSnap.tasks, doneCount: tomorrowSnap.doneCount, muted: tomorrowSnap.muted, unplanned: tomorrowSnap.unplanned,
                assignments: tomorrowSnap.assignments,
                classes: (sm.scopeClass !== false) ? tomorrowSnap.classes : [],
                events: (sm.scopeEvent !== false) ? tomorrowSnap.events : []
              };
              var br = buildSmartBriefing(hm, snapBrief, sharedPend, hw, dl, tomBrief, skipTasks, allDone);
              if (!br) { continue; }
              out.push({ id: base, sourceKey: base, atMs: at2, title: br.title, text: br.text, channel: 'daily', target: 'view:today' });
            }
          }
        }
      }
    }

    /* 任务专属时间点 */
    if (dailyOn && sm.scopeTask !== false) {
      var tasksOwn = [];
      try { tasksOwn = AR.Store.todoList() || []; } catch (e) { tasksOwn = []; }
      var dlw = dl;
      for (var dt = 0; dt < daysAhead; dt++) {
        var dday2 = U.addDays(U.startOfDay(now), dt);
        var keyT = U.dateKey(dday2);
        var tomKeyT = U.dateKey(U.addDays(dday2, 1));
        var ownShown = 0;
        for (var tk = 0; tk < tasksOwn.length && ownShown < 40; tk++) {
          var t2 = tasksOwn[tk];
          if (!t2 || t2.archived) { continue; }
          var nf2 = { times: [], mute: false, onlyWhenPending: true };
          try { if (AR.Store.taskNotif) { nf2 = AR.Store.taskNotif(t2.id); } } catch (e) { }
          if (nf2.mute || !nf2.times || !nf2.times.length) { continue; }
          var dueT = (t2.due && /^\d{4}-\d{2}-\d{2}$/.test(String(t2.due))) ? String(t2.due) : '';
          var hasUrgentDueT = !!(dueT && (dueT < keyT || dueT === keyT || dueT === tomKeyT));
          if (!isPlannedTask(t2) && !dlw.includeUnplanned && !hasUrgentDueT) { continue; }
          var tTimes = normTimes(nf2.times);
          if (!tTimes.length) { continue; }
          ownShown++;
          var pr2 = taskProgress(t2, dday2);
          if (pr2.goalReached) { continue; }
          if (nf2.onlyWhenPending && !pr2.pending) { continue; }
          for (var tj = 0; tj < tTimes.length; tj++) {
            if (inQuietWindow(tTimes[tj], dl)) { continue; }
            var at3 = msOf(dday2, tTimes[tj]);
            if (!at3 || at3 <= floor) { continue; }
            out.push({
              id: 'task-' + t2.id + '-' + keyT + '-' + tTimes[tj].replace(':', ''),
              sourceKey: 'taskown:' + t2.id + ':' + keyT + ':' + tTimes[tj].replace(':', ''),
              atMs: at3,
              title: t2.text || '任务提醒',
              text: taskLine(t2, dday2),
              channel: 'daily',
              target: 'task:' + t2.id
            });
          }
        }
      }
    }

    out.sort(function (a, b) { return a.atMs - b.atMs; });
    if (out.length > MAX_ENTRIES) { out = out.slice(0, MAX_ENTRIES); }
    return out;
  }

  /* ── 未来 N 天的重要事项（考试、星标日程、带截止日或量化目标的任务/作业） ── */
  function upcomingImportant(now) {
    var U = AR.Util;
    var sm = smartCfg();
    var daysLimit = Number(sm.radarDays);
    if (!daysLimit || daysLimit <= 0) { return []; }
    now = now || new Date();
    var startDay = U.startOfDay(now);
    var startK = U.dateKey(startDay);
    var endK = U.dateKey(U.addDays(startDay, daysLimit));
    var out = [];
    var st = null;
    try { st = AR.Store.get(); } catch (e) { st = null; }

    function diffDays(targetKey) {
      var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(targetKey || ''));
      if (!p) { return 999; }
      var t = new Date(Number(p[1]), Number(p[2]) - 1, Number(p[3])).getTime();
      return Math.round((t - startDay.getTime()) / 86400000);
    }

    if (sm.scopeEvent !== false) {
      var impEvs = scopedEvents();
      for (var i = 0; i < impEvs.length; i++) {
        var ev = impEvs[i];
        if (!ev || ev.deletedAt || ev.archived || !ev.date) { continue; }
        if (eventLeadEffective(ev) < 0) { continue; }
        var isImp = ev.star || ev.type === 'exam' || ev.type === 'quiz';
        var evStartK = String(ev.date);
        var evEndK = eventEndKey(ev);
        if (evEndK < startK) {
          /* 已过未归档日程：无论是否标星、不限天数，统一纳入重点逾期提醒 */
          var pastDays = diffDays(evEndK);
          out.push({
            kind: (ev.type === 'exam' || ev.type === 'quiz') ? 'exam' : 'event',
            typeLabel: resolveEventTypeLabel(ev.type),
            star: !!ev.star,
            id: ev.id,
            title: ev.title || '过期日程',
            date: evEndK,
            daysLeft: pastDays,
            overdue: true,
            pct: null,
            slow: true,
            targetRef: 'event:' + ev.id
          });
          continue;
        }
        if (sm.radarExam === false || !isImp || evStartK > endK) { continue; }
        var dl = (evStartK < startK && evEndK >= startK) ? 0 : diffDays(evStartK);
        out.push({
          kind: (ev.type === 'exam' || ev.type === 'quiz') ? 'exam' : 'event',
          typeLabel: resolveEventTypeLabel(ev.type),
          star: !!ev.star,
          id: ev.id,
          title: ev.title || '重要日程',
          date: evStartK < startK ? startK : evStartK,
          daysLeft: dl,
          overdue: false,
          pct: null,
          slow: dl <= 3,
          targetRef: 'event:' + ev.id
        });
      }
    }

    if (sm.radarLongTask !== false) {
      if (sm.scopeTask !== false) {
        var todos = [];
        try { todos = AR.Store.todoList() || []; } catch (eT) { todos = []; }
        for (var j = 0; j < todos.length; j++) {
          var td = todos[j];
          if (!td || td.archived || td.deletedAt) { continue; }
          var tdNf = null;
          try { if (AR.Store.taskNotif) { tdNf = AR.Store.taskNotif(td.id); } } catch (eNf) { tdNf = null; }
          if (tdNf && tdNf.mute) { continue; }
          var due = (td.due && /^\d{4}-\d{2}-\d{2}$/.test(String(td.due))) ? String(td.due) : '';
          var hasGoal = !!(td.goal && Number(td.goal.target) > 0);
          if (!due && !hasGoal) { continue; }
          var daysLeft = due ? diffDays(due) : null;
          if (due && daysLeft > daysLimit) { continue; }
          var pr = taskProgress(td, startDay);
          if (pr.goalReached) { continue; }
          var goalT = Number(pr.goalTarget) || 0;
          var pct = (hasGoal && goalT > 0) ? Math.min(100, Math.round((pr.total / goalT) * 100)) : 0;
          var isOver = !!(due && daysLeft < 0);
          var slow = !!(due && daysLeft <= 10 && pr.pending && (!hasGoal || pct < 50));
          if (pr.pending || isOver || (hasGoal && !pr.goalReached && due && daysLeft >= 0)) {
            out.push({
              kind: 'task',
              id: td.id,
              title: td.text || '任务',
              date: due,
              daysLeft: daysLeft,
              overdue: isOver,
              done: hasGoal ? pr.total : pr.done,
              target: hasGoal ? goalT : pr.target,
              unit: hasGoal ? (pr.goalUnit || '') : pr.unit,
              pct: hasGoal ? pct : null,
              slow: slow,
              targetRef: 'task:' + td.id
            });
          }
        }
      }

      if (sm.scopeHw !== false) {
        var hws = [];
        try { hws = AR.Store.taskList() || []; } catch (eH) { hws = []; }
        for (var k = 0; k < hws.length; k++) {
          var hw = hws[k];
          if (!hw || hw.deletedAt || hw.done) { continue; }
          var hDue = hw.due || hw.dueDate || '';
          if (!hDue || !/^\d{4}-\d{2}-\d{2}$/.test(String(hDue))) { continue; }
          var hLeft = diffDays(hDue);
          if (hLeft > daysLimit) { continue; }
          var hwItem = {
            kind: 'hw',
            id: hw.id,
            title: hw.text || '作业',
            date: String(hDue),
            daysLeft: hLeft,
            overdue: hLeft < 0,
            pct: null,
            slow: hLeft <= 2,
            targetRef: 'hw:' + hw.id
          };
          var hwCName = clipTxt(resolveCourseName(hw.courseId), 16);
          if (hwCName) { hwItem.courseName = hwCName; }
          out.push(hwItem);
        }
      }
    }

    var kindRank = { exam: 0, event: 1, hw: 2, task: 3 };
    var overdueList = [];
    var upcomingList = [];
    for (var oi = 0; oi < out.length; oi++) {
      if (out[oi].daysLeft != null && out[oi].daysLeft < 0) { overdueList.push(out[oi]); }
      else { upcomingList.push(out[oi]); }
    }
    overdueList.sort(function (a, b) {
      if (!!a.star !== !!b.star) { return a.star ? -1 : 1; }
      var rk = (kindRank[a.kind] || 9) - (kindRank[b.kind] || 9);
      if (rk !== 0) { return rk; }
      return b.daysLeft - a.daysLeft;
    });
    if (overdueList.length > 8) { overdueList = overdueList.slice(0, 8); }
    upcomingList.sort(function (a, b) {
      var da = a.daysLeft == null ? 999 : a.daysLeft;
      var db = b.daysLeft == null ? 999 : b.daysLeft;
      if (da !== db) { return da - db; }
      return (kindRank[a.kind] || 9) - (kindRank[b.kind] || 9);
    });
    var nearUrgent = [];
    var laterUpcoming = [];
    for (var ui = 0; ui < upcomingList.length; ui++) {
      var uItem = upcomingList[ui];
      if (uItem.daysLeft != null && uItem.daysLeft <= 3 && (uItem.kind === 'exam' || uItem.kind === 'event')) {
        nearUrgent.push(uItem);
      } else {
        laterUpcoming.push(uItem);
      }
    }
    return nearUrgent.concat(overdueList).concat(laterUpcoming).slice(0, 16);
  }

  /* ── 去重与相近提醒合并 ── */
  function applyPostDedup(list, opts) {
    opts = opts || {};
    var sm = smartCfg();
    var ledger = loadLedger();
    var filtered = [];
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || !it.atMs) { continue; }
      var sk = it.sourceKey || it.id;
      var rec = ledger[sk];
      var cmpMs = Number(it.eventStartMs || it.atMs) || 0;
      /* 若同一件事已跳过/已响过，且事件/触发时间变化不超过 30 分钟，则不重复提醒 */
      if (rec && Math.abs((Number(rec.eventAtMs) || 0) - cmpMs) < 30 * 60000) {
        continue;
      }
      filtered.push(it);
    }

    var winMin = Number(sm.mergeWinMin) || 0;
    if (!opts.applyMergeWin || winMin <= 0 || filtered.length < 2) {
      return filtered;
    }

    filtered.sort(function (a, b) { return a.atMs - b.atMs; });
    var out = [];
    var winMs = winMin * 60000;
    for (var j = 0; j < filtered.length; j++) {
      var cur = filtered[j];
      var curKeyObj = { sourceKey: cur.sourceKey || cur.id, eventAtMs: Number(cur.eventStartMs || cur.atMs) || 0 };
      var canMerge = (cur.channel === 'daily');
      if (canMerge && out.length) {
        var targetBucket = null;
        for (var bi = out.length - 1; bi >= 0; bi--) {
          var cand = out[bi];
          if (Math.abs(cur.atMs - cand.atMs) > winMs) { break; }
          if (cand.channel === 'daily') { targetBucket = cand; break; }
        }
        if (targetBucket) {
          if (!Array.isArray(targetBucket._mergedParts)) {
            targetBucket._mergedParts = [{ title: targetBucket.title, text: targetBucket.text }];
          }
          if (!Array.isArray(targetBucket._mergedKeys)) {
            targetBucket._mergedKeys = [{ sourceKey: targetBucket.sourceKey || targetBucket.id, eventAtMs: Number(targetBucket.eventStartMs || targetBucket.atMs) || 0 }];
          }
          targetBucket._mergedParts.push({ title: cur.title, text: cur.text });
          targetBucket._mergedKeys.push(curKeyObj);
          var nParts = targetBucket._mergedParts.length;
          targetBucket._mergedCount = nParts;
          targetBucket.title = (nParts === 2)
            ? (clipTxt(targetBucket._mergedParts[0].title, 10) + ' 和 ' + clipTxt(targetBucket._mergedParts[1].title, 10))
            : ('待办汇总 · ' + nParts + ' 项');
          var joined = [];
          for (var mp = 0; mp < nParts; mp++) {
            joined.push(clipTxt(targetBucket._mergedParts[mp].text || targetBucket._mergedParts[mp].title, 26));
          }
          targetBucket.text = clipTxt(joined.join(' · '), 100);
          targetBucket.target = 'view:custom';
          continue;
        }
      }
      out.push({
        id: cur.id, sourceKey: cur.sourceKey, atMs: cur.atMs, eventStartMs: cur.eventStartMs,
        title: cur.title, text: cur.text, channel: cur.channel, target: cur.target,
        _mergedCount: cur._mergedCount || 0,
        _mergedParts: Array.isArray(cur._mergedParts) ? cur._mergedParts.slice() : null,
        _mergedKeys: Array.isArray(cur._mergedKeys) ? cur._mergedKeys.slice() : null
      });
    }
    return out;
  }

  /* ── FNV-1a 内容哈希（决定是否需要重新调用 AI） ── */
  function quickHash(str) {
    var h = 2166136261;
    var s = String(str || '');
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h * 16777619) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }

  function parseAtStr(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
    if (!m) { return 0; }
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
    return isFinite(d.getTime()) ? d.getTime() : 0;
  }

  function fmtDateTime(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function extractJsonArray(raw) {
    var s = String(raw || '').trim();
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    var start = s.indexOf('[');
    var end = s.lastIndexOf(']');
    if (start < 0 || end <= start) { return null; }
    try {
      var arr = JSON.parse(s.slice(start, end + 1));
      return Array.isArray(arr) ? arr : null;
    } catch (e) { return null; }
  }

  var WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function diffDaysKey(fromDayStartMs, targetKey) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(targetKey || ''));
    if (!m) { return 9999; }
    var t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
    return Math.round((t - fromDayStartMs) / 86400000);
  }

  function eventLeadEffective(ev) {
    var evLead = 30;
    try {
      if (AR.Store.eventNotifLeadMin && ev.id) {
        var singleLead = AR.Store.eventNotifLeadMin(ev.id);
        if (singleLead !== null && typeof singleLead === 'number') { return singleLead; }
      }
      if (AR.Store.eventTypeLeadMin && ev.type) {
        var tyLead = AR.Store.eventTypeLeadMin(ev.type);
        if (tyLead !== null && typeof tyLead === 'number') { return tyLead; }
      }
    } catch (e) { }
    return evLead;
  }

  function buildBlockedCtx() {
    var sm = smartCfg();
    var hwMap = {};
    var hws = [];
    try { hws = AR.Store.taskList ? (AR.Store.taskList() || []) : []; } catch (e3) { hws = []; }
    for (var hi = 0; hi < hws.length; hi++) {
      if (hws[hi] && hws[hi].id != null) { hwMap[String(hws[hi].id)] = hws[hi]; }
    }
    var evMap = {};
    var evs = scopedEvents();
    for (var ei = 0; ei < evs.length; ei++) {
      if (evs[ei] && evs[ei].id != null) { evMap[String(evs[ei].id)] = evs[ei]; }
    }
    return { sm: sm, hwMap: hwMap, evMap: evMap };
  }

  function isItemBlockedNow(item, refMs, ctx) {
    if (!item) { return true; }
    var sm = (ctx && ctx.sm) || smartCfg();
    var target = String(item.target || '');
    var sk = String(item.sourceKey || item.id || '');
    var refDate = new Date(Number(refMs) || Date.now());
    var id = '';
    var m = null;

    /* 任务：target=task:<id> 或 sourceKey=taskown:<id>:... / task:<id>:... */
    if (target.indexOf('task:') === 0) {
      id = target.slice(5);
    } else if ((m = /^taskown:([^:]+):/.exec(sk)) || (m = /^task:([^:]+):/.exec(sk))) {
      id = m[1];
    }
    if (id) {
      if (sm.scopeTask === false) { return true; }
      var td = null;
      try { td = AR.Store.todoById ? AR.Store.todoById(id) : null; } catch (e) { td = null; }
      if (!td || td.deletedAt || td.archived) { return true; }
      var nf = { times: [], mute: false, onlyWhenPending: true };
      try { if (AR.Store.taskNotif) { nf = AR.Store.taskNotif(id); } } catch (e2) { }
      if (nf.mute) { return true; }
      var pr = taskProgress(td, refDate);
      if (pr.goalReached) { return true; }
      if (!pr.pending && nf.onlyWhenPending !== false) { return true; }
      return false;
    }

    /* 作业：target=hw:<id> 或 sourceKey=hw:<id>:... */
    id = '';
    if (target.indexOf('hw:') === 0) {
      id = target.slice(3);
    } else if ((m = /^hw:([^:]+):/.exec(sk))) {
      id = m[1];
    }
    if (id) {
      if (sm.scopeHw === false) { return true; }
      var hwRec = null;
      if (ctx && ctx.hwMap) {
        hwRec = Object.prototype.hasOwnProperty.call(ctx.hwMap, String(id)) ? ctx.hwMap[String(id)] : null;
      } else {
        var hws = [];
        try { hws = AR.Store.taskList ? (AR.Store.taskList() || []) : []; } catch (e3) { hws = []; }
        for (var hi = 0; hi < hws.length; hi++) {
          if (hws[hi] && String(hws[hi].id) === String(id)) { hwRec = hws[hi]; break; }
        }
      }
      return hwRec ? !!(hwRec.deletedAt || hwRec.done) : true;
    }

    /* 课程：target=course:<id> 或 sourceKey=course:<id>:... */
    id = '';
    if (target.indexOf('course:') === 0) {
      id = target.slice(7);
    } else if ((m = /^course:([^:]+):/.exec(sk))) {
      id = m[1];
    }
    if (id) {
      if (sm.scopeClass === false) { return true; }
      try {
        if (AR.Store.courseLeadMin && AR.Store.courseLeadMin(id) < 0) { return true; }
        if (AR.Store.courseByIdAny) {
          var cAny = AR.Store.courseByIdAny(id);
          if (cAny && cAny.deletedAt) { return true; }
        }
        if (AR.Store.courseById && !AR.Store.courseById(id)) {
          var aliveBySched = !!(ctx && ((ctx.nearClassKeys && ctx.nearClassKeys[sk]) || (ctx.localCourseIds && ctx.localCourseIds[String(id)])));
          if (!aliveBySched) { return true; }
        }
      } catch (e4) { }
      return false;
    }

    /* 日程/考试：target=event:<id> 或 sourceKey=event(pre)?:<id>:... */
    id = '';
    if (target.indexOf('event:') === 0) {
      id = target.slice(6);
    } else if ((m = /^event(?:pre)?:([^:]+):/.exec(sk))) {
      id = m[1];
    }
    if (id) {
      if (sm.scopeEvent === false) { return true; }
      var ev = null;
      if (ctx && ctx.evMap) {
        ev = Object.prototype.hasOwnProperty.call(ctx.evMap, String(id)) ? ctx.evMap[String(id)] : null;
      } else {
        var evs = scopedEvents();
        for (var ei = 0; ei < evs.length; ei++) {
          if (evs[ei] && String(evs[ei].id) === String(id)) { ev = evs[ei]; break; }
        }
      }
      if (ev) {
        if (ev.deletedAt || ev.archived) { return true; }
        if (eventLeadEffective(ev) < 0) { return true; }
        return false;
      }
      return true;
    }

    /* 逾期汇总提醒：当前已无任何逾期项时立即停响 */
    if (sk === 'overdue:summary' || sk.indexOf('overdue:') === 0) {
      var hasOverNow = false;
      if (ctx && typeof ctx.hasOverdue === 'boolean') {
        hasOverNow = ctx.hasOverdue;
      } else {
        try {
          var impCheck = upcomingImportant(refDate);
          for (var oc = 0; oc < impCheck.length; oc++) {
            if (impCheck[oc] && impCheck[oc].overdue) { hasOverNow = true; break; }
          }
          if (ctx) { ctx.hasOverdue = hasOverNow; }
        } catch (eOv) { hasOverNow = true; }
      }
      if (!hasOverNow) { return true; }
    }

    return false;
  }

  function buildSemesterContext(now) {
    var U = AR.Util;
    var startDay = U.startOfDay(now);
    var startMs = startDay.getTime();
    var dow = now.getDay();
    var out = {
      weekday: WEEKDAY_CN[dow] || '',
      isWeekend: (dow === 0 || dow === 6)
    };
    var sem = null;
    try { sem = AR.Store.currentSemester ? AR.Store.currentSemester() : null; } catch (e) { sem = null; }
    if (!sem) { return out; }
    out.name = clipTxt(sem.name || '', 24);
    var wk = 0;
    try {
      if (AR.Schedule && AR.Schedule.weekNumber) { wk = Number(AR.Schedule.weekNumber(now, sem)) || 0; }
    } catch (e2) { wk = 0; }
    var wc = Number(sem.weekCount) || 0;
    if (wk > 0) { out.week = wk; }
    if (wc > 0) {
      out.weekCount = wc;
      if (wk > 0) { out.weeksLeft = Math.max(0, wc - wk); }
    }
    var hols = [];
    if (Array.isArray(sem.holidays)) {
      for (var i = 0; i < sem.holidays.length; i++) {
        var h = sem.holidays[i];
        var hDate = (typeof h === 'string') ? h : (h && (h.date || h.start || h.startDate));
        if (!hDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(hDate))) { continue; }
        var hdl = diffDaysKey(startMs, hDate);
        if (hdl >= 0 && hdl <= 14) {
          hols.push({
            date: String(hDate),
            name: clipTxt((h && (h.name || h.title)) || '节假日', 16),
            daysLeft: hdl
          });
        }
      }
      hols.sort(function (a, b) { return a.daysLeft - b.daysLeft; });
    }
    if (hols.length) { out.upcomingHolidays = hols.slice(0, 4); }

    var kds = [];
    var rawKds = [];
    try {
      if (AR.Store.semesterKeyDates) { rawKds = AR.Store.semesterKeyDates(sem) || []; }
      else if (Array.isArray(sem.keyDates)) { rawKds = sem.keyDates; }
    } catch (e3) { rawKds = []; }
    for (var j = 0; j < rawKds.length; j++) {
      var kd = rawKds[j];
      if (!kd || kd.deletedAt || !kd.date) { continue; }
      var kdl = diffDaysKey(startMs, kd.date);
      if (kdl >= 0 && kdl <= 30) {
        kds.push({
          title: clipTxt(kd.title || '关键日期', 20),
          type: kd.type || 'other',
          date: String(kd.date),
          daysLeft: kdl
        });
      }
    }
    kds.sort(function (a, b) { return a.daysLeft - b.daysLeft; });
    if (kds.length) { out.upcomingKeyDates = kds.slice(0, 5); }
    return out;
  }

  function minToHm(m) {
    var v = Math.max(0, Math.min(23 * 60 + 59, Math.round(m)));
    return pad2(Math.floor(v / 60)) + ':' + pad2(v % 60);
  }

  function resolveEventTypeLabel(typeKey) {
    try {
      if (AR.Store && AR.Store.eventType) {
        var et = AR.Store.eventType(typeKey);
        if (et && et.label) { return clipTxt(et.label, 12); }
      }
    } catch (e) { }
    return '其他';
  }

  function resolveCourseName(courseId) {
    if (!courseId) { return ''; }
    try {
      if (AR.Store && AR.Store.courseById) {
        var c = AR.Store.courseById(courseId);
        if (c && c.name) { return String(c.name); }
      }
      var st = AR.Store && AR.Store.get ? AR.Store.get() : null;
      var list = (st && st.courses) || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i] && String(list[i].id) === String(courseId) && list[i].name) {
          return String(list[i].name);
        }
      }
    } catch (e) { }
    return '';
  }

  function formatPeriodProgress(pr) {
    if (!pr) { return ''; }
    if (pr.weekly) {
      return '本周 ' + pr.done + '/' + pr.target + ' ' + (pr.unit || '次');
    }
    if (!pr.cumulative && pr.target > 0) {
      return '今日 ' + pr.done + '/' + pr.target + ' ' + (pr.unit || '次');
    }
    if (pr.goalTarget > 0) {
      return '累计 ' + pr.total + '/' + pr.goalTarget + (pr.goalUnit ? (' ' + pr.goalUnit) : '');
    }
    return '';
  }

  function buildDayScheduleContext(day, sm, dl) {
    var U = AR.Util;
    var dayK = U.dateKey(day);
    var busy = [];
    var allDay = [];
    var notes = [];
    var classesSorted = [];

    if (sm.scopeClass !== false) {
      var cls = dayClasses(day);
      classesSorted = cls.slice().sort(function (a, b) { return hmToMin(a.start) - hmToMin(b.start); });
      for (var i = 0; i < classesSorted.length; i++) {
        var it = classesSorted[i];
        var sMin = hmToMin(it.start);
        var eMin = hmToMin(it.end);
        if (sMin < 0) { continue; }
        if (eMin <= sMin) { eMin = sMin + 45; }
        var cid = it.courseId || (it.course && it.course.id) || '';
        var muted = false;
        try { if (cid && AR.Store.courseLeadMin && AR.Store.courseLeadMin(cid) < 0) { muted = true; } } catch (e) { }
        var cname = clipTxt(it.displayName || (it.course && it.course.name) || '课程', 18);
        var room = clipTxt((it.location && it.location.raw) || '', 14);
        busy.push({ start: it.start, end: minToHm(eMin), kind: 'class', name: cname, room: room, muted: muted });
        if (!muted && notes.length < 6) {
          var cNote = (it.course && it.course.note) ? clipTxt(it.course.note, 40) : '';
          var oNote = it.note ? clipTxt(it.note, 40) : '';
          if (cNote) { notes.push({ name: cname, note: cNote }); }
          if (oNote && oNote !== cNote && notes.length < 6) { notes.push({ name: cname, note: oNote }); }
        }
      }
    }

    if (sm.scopeEvent !== false) {
      var rawEvs = scopedEvents();
      for (var ei = 0; ei < rawEvs.length; ei++) {
        var ev = rawEvs[ei];
        if (!ev || ev.deletedAt || ev.archived || !ev.date) { continue; }
        var es = String(ev.date);
        var ee = eventEndKey(ev);
        if (dayK < es || dayK > ee) { continue; }
        var evMuted = eventLeadEffective(ev) < 0;
        var evName = clipTxt(ev.title || '日程', 18);
        var evTypeLabel = resolveEventTypeLabel(ev.type);
        var evStar = !!ev.star;
        if (!ev.start) {
          if (evMuted) { continue; }
          if (allDay.length < 8) {
            allDay.push({
              title: clipTxt(ev.title || '日程', 20),
              typeLabel: evTypeLabel,
              star: evStar,
              muted: evMuted
            });
          }
          if (!evMuted && ev.note && notes.length < 6) {
            notes.push({ name: evName, note: clipTxt(ev.note, 40) });
          }
          continue;
        }
        var evSMin = hmToMin(ev.start);
        if (evSMin < 0) { continue; }
        var evEMin = hmToMin(ev.end);
        var evEndLabel = '';
        if (ev.end && evEMin >= 0 && evEMin < evSMin) {
          evEMin = evEMin + 1440;
          evEndLabel = ev.end;
        } else if (evEMin <= evSMin) {
          evEMin = evSMin + 60;
          evEndLabel = minToHm(evEMin);
        } else {
          evEndLabel = minToHm(evEMin);
        }
        busy.push({
          start: ev.start,
          end: evEndLabel,
          _endMin: evEMin,
          kind: (ev.type === 'exam' || ev.type === 'quiz') ? 'exam' : 'event',
          typeLabel: evTypeLabel,
          star: evStar,
          name: evName,
          place: clipTxt(ev.place || ev.location || '', 14),
          muted: evMuted
        });
        if (!evMuted && ev.note && notes.length < 6) {
          notes.push({ name: evName, note: clipTxt(ev.note, 40) });
        }
      }
    }

    busy.sort(function (a, b) { return hmToMin(a.start) - hmToMin(b.start); });

    /* 跨教室换场（含与静音课相邻的情况，避免漏掉真实赶路摩擦） */
    var transitions = [];
    for (var ti = 0; ti + 1 < classesSorted.length; ti++) {
      var c1 = classesSorted[ti];
      var c2 = classesSorted[ti + 1];
      var r1 = normRoom(c1.location && c1.location.raw);
      var r2 = normRoom(c2.location && c2.location.raw);
      var e1 = hmToMin(c1.end);
      var s2 = hmToMin(c2.start);
      if (r1 && r2 && r1 !== r2 && e1 >= 0 && s2 >= e1 && (s2 - e1) <= 35) {
        transitions.push({
          at: c1.end + '-' + c2.start,
          gapMin: s2 - e1,
          from: clipTxt(c1.location.raw, 12),
          to: clipTxt(c2.location.raw, 12)
        });
      }
    }

    /* 空闲时段：避开免打扰窗口（>= 45 分钟） */
    var qOn = !!(dl && dl.quietEnabled !== false);
    var qStart = qOn ? hmToMin(dl.quietStart || '23:00') : -1;
    var qEnd = qOn ? hmToMin(dl.quietEnd || '07:30') : -1;
    var winStart = 8 * 60;
    var winEnd = 22 * 60 + 30;
    var extraQuietIv = null;
    if (qOn && qStart >= 0 && qEnd >= 0 && qStart !== qEnd) {
      if (qStart > qEnd) {
        winStart = Math.max(winStart, qEnd);
        winEnd = Math.min(winEnd, qStart);
      } else {
        extraQuietIv = [qStart, qEnd];
      }
    }
    var rawGapBusy = [];
    for (var bi = 0; bi < busy.length; bi++) {
      var bEndRaw = (typeof busy[bi]._endMin === 'number') ? busy[bi]._endMin : hmToMin(busy[bi].end);
      var bs = Math.max(winStart, hmToMin(busy[bi].start));
      var be = Math.min(winEnd, bEndRaw);
      if (be > bs) { rawGapBusy.push([bs, be]); }
      delete busy[bi]._endMin;
    }
    if (extraQuietIv) {
      var qs = Math.max(winStart, extraQuietIv[0]);
      var qe = Math.min(winEnd, extraQuietIv[1]);
      if (qe > qs) { rawGapBusy.push([qs, qe]); }
    }
    rawGapBusy.sort(function (a, b) { return a[0] - b[0]; });
    var merged = [];
    for (var rgi = 0; rgi < rawGapBusy.length; rgi++) {
      var seg = rawGapBusy[rgi];
      if (!merged.length || seg[0] > merged[merged.length - 1][1]) { merged.push([seg[0], seg[1]]); }
      else if (seg[1] > merged[merged.length - 1][1]) { merged[merged.length - 1][1] = seg[1]; }
    }
    var freeGaps = [];
    var cur = winStart;
    for (var mi = 0; mi < merged.length; mi++) {
      if (merged[mi][0] - cur >= 45) { freeGaps.push(minToHm(cur) + '-' + minToHm(merged[mi][0])); }
      cur = Math.max(cur, merged[mi][1]);
    }
    if (winEnd - cur >= 45) { freeGaps.push(minToHm(cur) + '-' + minToHm(winEnd)); }

    return {
      date: dayK,
      weekday: WEEKDAY_CN[day.getDay()] || '',
      busyBlocks: busy,
      allDayEvents: allDay,
      notes: notes,
      transitions: transitions,
      freeGaps: freeGaps
    };
  }

  function buildScheduleContext(now, sm, dl) {
    var U = AR.Util;
    var today = U.startOfDay(now);
    var tomorrow = U.addDays(today, 1);
    return {
      today: buildDayScheduleContext(today, sm, dl),
      tomorrow: buildDayScheduleContext(tomorrow, sm, dl)
    };
  }

  function collectBusyIntervals(now, nearHours) {
    var U = AR.Util;
    var startDay = U.startOfDay(now);
    var maxMs = now.getTime() + (Number(nearHours) || 48) * 3600000;
    var days = Math.max(2, Math.ceil((Number(nearHours) || 48) / 24) + 1);
    var raw = [];
    var evs = scopedEvents();

    /* 补扫前一天跨午夜单日日程在今日凌晨的占用段 */
    var prevDay = U.addDays(startDay, -1);
    var prevDayK = U.dateKey(prevDay);
    for (var pei = 0; pei < evs.length; pei++) {
      var pev = evs[pei];
      if (!pev || pev.deletedAt || pev.archived || !pev.date || !pev.start || !pev.end) { continue; }
      if (String(pev.date) !== prevDayK || eventEndKey(pev) !== prevDayK) { continue; }
      if (hmToMin(pev.end) >= hmToMin(pev.start)) { continue; }
      var pesMs = msOf(prevDay, pev.start);
      var peeMs = msOf(prevDay, pev.end);
      if (pesMs && peeMs) {
        peeMs += 86400000;
        if (peeMs > startDay.getTime() && pesMs <= maxMs) {
          raw.push([pesMs, peeMs]);
        }
      }
    }

    for (var d = 0; d < days; d++) {
      var day = U.addDays(startDay, d);
      var dayK = U.dateKey(day);
      var cls = dayClasses(day);
      for (var i = 0; i < cls.length; i++) {
        var it = cls[i];
        var sMs = msOf(day, it.start);
        if (!sMs || sMs > maxMs) { continue; }
        var eMs = it.end ? msOf(day, it.end) : (sMs + 45 * 60000);
        if (!eMs || eMs <= sMs) { eMs = sMs + 45 * 60000; }
        raw.push([sMs, eMs]);
      }
      for (var ei = 0; ei < evs.length; ei++) {
        var ev = evs[ei];
        if (!ev || ev.deletedAt || ev.archived || !ev.date || !ev.start) { continue; }
        if (dayK < String(ev.date) || dayK > eventEndKey(ev)) { continue; }
        var esMs = msOf(day, ev.start);
        if (!esMs || esMs > maxMs) { continue; }
        var eeMs = ev.end ? msOf(day, ev.end) : (esMs + 60 * 60000);
        if (ev.end && eeMs && eeMs < esMs) { eeMs += 86400000; }
        else if (!eeMs || eeMs <= esMs) { eeMs = esMs + 60 * 60000; }
        raw.push([esMs, eeMs]);
      }
    }
    raw.sort(function (a, b) { return a[0] - b[0]; });
    var merged = [];
    for (var j = 0; j < raw.length; j++) {
      if (!merged.length || raw[j][0] > merged[merged.length - 1].end) {
        merged.push({ start: raw[j][0], end: raw[j][1] });
      } else if (raw[j][1] > merged[merged.length - 1].end) {
        merged[merged.length - 1].end = raw[j][1];
      }
    }
    return merged;
  }

  function buildTaskProfileContext(now, sm) {
    var U = AR.Util;
    var startDay = U.startOfDay(now);
    var startMs = startDay.getTime();
    var todayK = U.dateKey(startDay);
    var out = {
      completedToday: [],
      activeTasks: [],
      backlogHomework: []
    };

    if (sm.scopeTask !== false) {
      var todos = [];
      try { todos = AR.Store.todoList ? (AR.Store.todoList() || []) : []; } catch (e) { todos = []; }
      for (var i = 0; i < todos.length; i++) {
        var t = todos[i];
        if (!t || t.deletedAt || t.archived) { continue; }
        var nf = { times: [], mute: false, onlyWhenPending: true };
        try { if (AR.Store.taskNotif) { nf = AR.Store.taskNotif(t.id); } } catch (e2) { }
        if (nf.mute) { continue; }
        var pr = taskProgress(t, startDay);
        var hasTodayEntry = false;
        try { hasTodayEntry = (AR.Store.todoDayCount ? AR.Store.todoDayCount(t, todayK) : 0) > 0; } catch (e3) { hasTodayEntry = false; }

        if (pr.goalReached || !pr.pending) {
          if (out.completedToday.length < 6 && (pr.goalReached || hasTodayEntry || pr.weekly)) {
            out.completedToday.push({
              text: clipTxt(t.text || '任务', 18),
              status: pr.goalReached ? '总目标已达标' : (pr.weekly ? '本周已达成' : '今日已达成')
            });
          }
          continue;
        }
        if (out.activeTasks.length >= 10) { continue; }

        /* 计算连续打卡、近 7 天活跃天数、距上次打卡天数 */
        var daySet = {};
        var latestDay = '';
        var ents = [];
        try { ents = AR.Store.todoLiveEntries ? AR.Store.todoLiveEntries(t) : (t.entries || []); } catch (e4) { ents = []; }
        for (var ei = 0; ei < ents.length; ei++) {
          var ent = ents[ei];
          if (!ent || ent.deletedAt) { continue; }
          var ek = '';
          try { ek = AR.Store.todoEntryDay ? AR.Store.todoEntryDay(ent) : String(ent.k || '').slice(0, 10); } catch (e5) { ek = ''; }
          if (!ek) { continue; }
          daySet[ek] = 1;
          if (!latestDay || ek > latestDay) { latestDay = ek; }
        }
        var streak = 0;
        for (var s = 0; s < 60; s++) {
          var sk = U.dateKey(U.addDays(startDay, -s));
          if (daySet[sk]) { streak++; }
          else if (s > 0) { break; }
        }
        var last7 = 0;
        for (var w = 0; w < 7; w++) {
          if (daySet[U.dateKey(U.addDays(startDay, -w))]) { last7++; }
        }
        var idleDays = latestDay ? Math.max(0, -diffDaysKey(startMs, latestDay)) : null;
        var goalPct = (pr.goalTarget > 0) ? Math.min(100, Math.round((pr.total / pr.goalTarget) * 100)) : null;
        var due = (t.due && /^\d{4}-\d{2}-\d{2}$/.test(String(t.due))) ? String(t.due) : '';
        out.activeTasks.push({
          id: t.id,
          text: clipTxt(t.text || '任务', 18),
          periodProgress: formatPeriodProgress(pr),
          streak: streak,
          last7Days: last7,
          idleDays: idleDays,
          stalled: !!(idleDays !== null && idleDays >= 3),
          goalPct: goalPct,
          due: due
        });
      }
    }

    if (sm.scopeHw !== false) {
      var hws = [];
      try { hws = AR.Store.taskList ? (AR.Store.taskList() || []) : []; } catch (eH) { hws = []; }
      for (var hi = 0; hi < hws.length; hi++) {
        var hw = hws[hi];
        if (!hw || hw.deletedAt || hw.done) { continue; }
        var hDue = String(hw.due || hw.dueDate || '').trim();
        if (hDue) { continue; }
        var assigned = String(hw.date || '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(assigned)) { continue; }
        var daysAgo = -diffDaysKey(startMs, assigned);
        if (daysAgo >= 3) {
          var bItem = {
            id: hw.id,
            text: clipTxt(hw.text || '作业', 20),
            assignedDate: assigned,
            daysAgo: daysAgo,
            target: 'hw:' + hw.id
          };
          var bCName = clipTxt(resolveCourseName(hw.courseId), 16);
          if (bCName) { bItem.courseName = bCName; }
          out.backlogHomework.push(bItem);
        }
      }
      out.backlogHomework.sort(function (a, b) { return b.daysAgo - a.daysAgo; });
      out.backlogHomework = out.backlogHomework.slice(0, 6);
    }

    return out;
  }

  function buildSkipFeedbackContext(now) {
    var ledger = loadLedger();
    var cut = (now ? now.getTime() : Date.now()) - 72 * 3600000;
    var arr = [];
    for (var k in ledger) {
      if (!Object.prototype.hasOwnProperty.call(ledger, k)) { continue; }
      var rec = ledger[k];
      if (!rec) { continue; }
      var at = Number(rec.at) || 0;
      if (at < cut) { continue; }
      arr.push({
        sourceKey: k,
        title: clipTxt(rec.title || '', 20),
        reason: clipTxt(rec.reason || '已跳过', 12),
        at: at
      });
    }
    arr.sort(function (a, b) { return b.at - a.at; });
    var out = [];
    for (var i = 0; i < arr.length && i < 8; i++) {
      out.push({ sourceKey: arr[i].sourceKey, title: arr[i].title, reason: arr[i].reason });
    }
    return out;
  }

  function isEventLikeItem(sourceKey, target) {
    var sk = String(sourceKey || '');
    var tgt = String(target || '');
    return sk.indexOf('event:') === 0 || sk.indexOf('eventpre:') === 0 || tgt.indexOf('event:') === 0;
  }

  function isProactiveKey(sourceKey) {
    return String(sourceKey || '').indexOf('proactive:') === 0;
  }

  function weekdayOfKey(dateKey) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
    if (!m) { return ''; }
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return WEEKDAY_CN[d.getDay()] || '';
  }

  function fmtDateWithWeekday(dateKey) {
    var s = String(dateKey || '');
    var wd = weekdayOfKey(s);
    return wd ? (s + ' (' + wd + ')') : s;
  }

  function normCopySig(title, text) {
    return (String(title || '') + '\x00' + String(text || '')).replace(/\s+/g, '').toLowerCase();
  }

  function isInsideBusy(t, busyIvs) {
    if (!busyIvs || !busyIvs.length) { return null; }
    for (var i = 0; i < busyIvs.length; i++) {
      if (t >= busyIvs[i].start && t < busyIvs[i].end) { return busyIvs[i]; }
    }
    return null;
  }

  /**
   * 统一避忙/舒适空档寻找器：
   *   · respectQuiet: 是否跳过夜间免打扰窗口
   *   · minGapMin:    期望的最小连续净空分钟（如 30 分钟，用于跳过 15 分钟跨楼换场夹缝）
   *   · preferComfortable: 跳出静默窗时加 30 分钟（主动合成槽），否则加 5 分钟（顺延）
   * 若在 minGapMin 约束下找不到合规槽位，则自动降级重试 minGapMin=0，确保不因满课无大空档而丢条。
   */
  function findComfortableSlot(candMs, minMs, maxMs, dl, busyIvs, opts) {
    var U = AR.Util;
    opts = opts || {};
    var respectQuiet = !!opts.respectQuiet;
    var minGap = Number(opts.minGapMin) || 0;
    var qPadMin = opts.preferComfortable ? 30 : 5;

    function seekSlot(startMs, gapMin) {
      var t = Number(startMs) || 0;
      if (!t || t < minMs) { t = minMs; }
      for (var step = 0; step < 32; step++) {
        if (respectQuiet && dl && dl.quietEnabled !== false && inQuietWindow(hmOfMs(t), dl)) {
          var qEndMin = hmToMin(dl.quietEnd || '07:30');
          if (qEndMin < 0) { qEndMin = 7 * 60 + 30; }
          var qBase = U.startOfDay(new Date(t));
          var nextAt = msOf(qBase, minToHm(qEndMin)) + qPadMin * 60000;
          if (nextAt <= t) { nextAt = msOf(U.addDays(qBase, 1), minToHm(qEndMin)) + qPadMin * 60000; }
          t = nextAt;
          continue;
        }
        var hitIv = isInsideBusy(t, busyIvs);
        if (hitIv) {
          t = hitIv.end + 5 * 60000;
          continue;
        }
        if (gapMin > 0 && busyIvs && busyIvs.length) {
          var nextIv = null;
          for (var ni = 0; ni < busyIvs.length; ni++) {
            if (busyIvs[ni].start > t) { nextIv = busyIvs[ni]; break; }
          }
          if (nextIv && (nextIv.start - t) < gapMin * 60000) {
            t = nextIv.end + 5 * 60000;
            continue;
          }
        }
        break;
      }
      if (isInsideBusy(t, busyIvs)) { return 0; }
      if (respectQuiet && dl && dl.quietEnabled !== false && inQuietWindow(hmOfMs(t), dl)) { return 0; }
      if (t < minMs || (maxMs > 0 && t > maxMs)) { return 0; }
      return t;
    }

    var res = seekSlot(candMs, minGap);
    if (!res && minGap > 0) {
      res = seekSlot(candMs, 0);
    }
    return res;
  }

  function formatCourseHwTag(hwRec, dayKey) {
    if (!hwRec) { return ''; }
    var base = '作业：' + clipTxt(hwRec.text, 16);
    var due = String(hwRec.dueDate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) { return base; }
    var md = due.slice(5, 10);
    if (due < dayKey) { return base + '(已逾期，' + md + '截止)'; }
    return base + '(' + md + '截止)';
  }

  function buildClassInlineNote(it) {
    var parts = [];
    var cNote = (it && it.course && it.course.note) ? clipTxt(it.course.note, 40) : '';
    var oNote = (it && it.note) ? clipTxt(it.note, 40) : '';
    if (cNote) { parts.push(cNote); }
    if (oNote && oNote !== cNote) { parts.push(oNote); }
    return clipTxt(parts.join('；'), 60);
  }

  function buildCalendarRef(now) {
    var U = AR.Util;
    var d0 = U.startOfDay(now);
    return {
      today: fmtDateWithWeekday(U.dateKey(d0)),
      tomorrow: fmtDateWithWeekday(U.dateKey(U.addDays(d0, 1))),
      dayAfter: fmtDateWithWeekday(U.dateKey(U.addDays(d0, 2)))
    };
  }

  function formatImportantForAi(impList) {
    var out = [];
    var src = Array.isArray(impList) ? impList : [];
    for (var i = 0; i < src.length; i++) {
      var x = src[i];
      if (!x) { continue; }
      var copy = {};
      for (var k in x) {
        if (!Object.prototype.hasOwnProperty.call(x, k) || k === 'daysLeft') { continue; }
        copy[k] = x[k];
      }
      if (copy.date) { copy.dateLabel = fmtDateWithWeekday(copy.date); }
      out.push(copy);
    }
    return out;
  }

  function formatSemesterForAi(semStruct) {
    if (!semStruct) { return null; }
    var out = {};
    for (var k in semStruct) {
      if (!Object.prototype.hasOwnProperty.call(semStruct, k)) { continue; }
      if ((k === 'upcomingHolidays' || k === 'upcomingKeyDates') && Array.isArray(semStruct[k])) {
        var arr = [];
        for (var i = 0; i < semStruct[k].length; i++) {
          var row = semStruct[k][i];
          if (!row) { continue; }
          var rCopy = {};
          for (var rk in row) {
            if (!Object.prototype.hasOwnProperty.call(row, rk) || rk === 'daysLeft') { continue; }
            rCopy[rk] = row[rk];
          }
          if (rCopy.date) { rCopy.dateLabel = fmtDateWithWeekday(rCopy.date); }
          arr.push(rCopy);
        }
        out[k] = arr;
      } else {
        out[k] = semStruct[k];
      }
    }
    return out;
  }

  function formatNearItemForAi(localItem, isFullMode) {
    var nSk = localItem.sourceKey || localItem.id;
    var tgt = localItem.target || 'view:today';
    var obj = {
      sourceKey: nSk,
      channel: localItem.channel,
      title: localItem.title,
      text: localItem.text,
      target: tgt
    };
    if (localItem._note) { obj.note = localItem._note; }
    if (isFullMode && localItem._allDay === true && isEventLikeItem(nSk, tgt) && localItem._eventDate) {
      obj.date = localItem._eventDate;
      obj.dateLabel = fmtDateWithWeekday(localItem._eventDate);
      obj.flexible = true;
    } else {
      obj.suggestedAt = fmtDateTime(localItem.atMs);
    }
    return obj;
  }

  function disambiguateProactiveKey(sk, atMs, title, text, seenSk, proactiveBuckets) {
    if (!isProactiveKey(sk)) {
      if (seenSk[sk]) { return null; }
      return sk;
    }
    var sig = normCopySig(title, text);
    if (!seenSk[sk]) {
      proactiveBuckets[sk] = [{ atMs: atMs, sig: sig }];
      return sk;
    }
    var bucket = proactiveBuckets[sk];
    if (!Array.isArray(bucket)) {
      bucket = [];
      proactiveBuckets[sk] = bucket;
    }
    if (bucket.length >= 4) { return null; }
    for (var i = 0; i < bucket.length; i++) {
      var prev = bucket[i];
      if (Math.abs(prev.atMs - atMs) <= 30 * 60000 || prev.sig === sig) {
        return null;
      }
    }
    for (var n = 2; n <= 9; n++) {
      var candKey = sk + '#' + n;
      if (!seenSk[candKey]) {
        bucket.push({ atMs: atMs, sig: sig });
        return candKey;
      }
    }
    return null;
  }

  function validateAiItem(o, idx, isPatch, vctx) {
    if (!o || typeof o !== 'object') { return null; }
    if (isPatch && o.skipByPref === true && o.sourceKey && vctx.hasPrefText) {
      vctx.skippedSet[String(o.sourceKey)] = 1;
      return null;
    }
    var rawSk = String(o.sourceKey || ('ai-' + (isPatch ? ('p' + vctx.validLen + '-') : '') + idx));
    var anch = vctx.anchorMap[rawSk] || null;
    var atMs = anch ? anch.atMs : parseAtStr(o.at);
    if (!atMs || atMs < vctx.minMs || atMs > vctx.maxMs) { return null; }

    var ch = anch ? anch.channel : String(o.channel || 'daily').toLowerCase();
    if (ch !== 'urgent' && ch !== 'class' && ch !== 'daily') { ch = 'daily'; }
    if (vctx.nearClassKeys[rawSk]) { ch = 'class'; }

    var tgt = anch ? anch.target : String(o.target || 'view:today');
    var cand = { id: 'ai-' + rawSk + '-' + Math.floor(atMs / 60000), sourceKey: rawSk, target: tgt, channel: ch, atMs: atMs };
    /* 客户端硬拦截 1：静音/已达标/已完成/已勾选作业直接丢弃 */
    if (isItemBlockedNow(cand, atMs, vctx.blockedCtx)) { return null; }
    /* 防伪造 class 护栏：禁止 AI 凭空编造不在 nearItems 中的 class 通道提醒 */
    if (ch === 'class' && !anch && !vctx.nearClassKeys[rawSk]) { return null; }
    /* 客户端硬拦截 2：anchor 模式禁止主动新增；full 模式不设主动新增条数上限（受全局 48 条优先保护） */
    var isAllowedBase = !!(anch || vctx.allowedKeys[rawSk] || vctx.allowedKeys[tgt]);
    if (!isAllowedBase && vctx.mode !== 'full') { return null; }

    /* 客户端硬拦截 3：仅普通 daily 汇总与主动插空提醒实际撞忙时才顺延（优先跳过 <30 分钟换场夹缝）；独立日程允许重叠准点提醒 */
    if (!anch && ch === 'daily' && !isEventLikeItem(rawSk, tgt) && vctx.busyIvs.length && isInsideBusy(atMs, vctx.busyIvs)) {
      var shiftedAt = findComfortableSlot(atMs, vctx.minMs, vctx.maxMs, vctx.dl, vctx.busyIvs, {
        respectQuiet: !(vctx.pierce && (ch === 'urgent' || ch === 'class')),
        minGapMin: 30,
        preferComfortable: false
      });
      if (!shiftedAt) { return null; }
      atMs = shiftedAt;
    }
    if (!anch && vctx.dl.quietEnabled !== false && inQuietWindow(hmOfMs(atMs), vctx.dl) && !(vctx.pierce && (ch === 'urgent' || ch === 'class'))) {
      return null;
    }

    var title = clipTxt(o.title || (anch ? anch.title : '提醒'), 40);
    var text = clipTxt(o.text || (anch ? anch.text : ''), 120);
    if (!title) { return null; }

    var finalSk = disambiguateProactiveKey(rawSk, atMs, title, text, vctx.seenSk, vctx.proactiveBuckets);
    if (!finalSk) { return null; }
    vctx.seenSk[finalSk] = 1;
    return {
      id: 'ai-' + finalSk + '-' + Math.floor(atMs / 60000),
      sourceKey: finalSk,
      atMs: atMs,
      eventStartMs: anch ? (anch.eventStartMs || 0) : (vctx.nearStartMap[rawSk] || 0),
      title: title,
      text: text,
      channel: ch,
      target: tgt,
      _fromAi: true
    };
  }

  function buildAiPayload(now, extraRecent) {
    var U = AR.Util;
    var sm = smartCfg();
    var dl = dailyCfg();
    var localList = build(now);
    var horizonMs = now.getTime() + (Number(sm.nearHours) || 48) * 3600000;
    var isFullMode = (sm.mode === 'full');
    var nearItems = [];
    var allowedKeys = {};
    var nearClassKeys = {};
    for (var i = 0; i < localList.length; i++) {
      if (localList[i].atMs <= horizonMs) {
        var nSk = localList[i].sourceKey || localList[i].id;
        allowedKeys[nSk] = 1;
        if (localList[i].channel === 'class') { nearClassKeys[nSk] = 1; }
        nearItems.push(formatNearItemForAi(localList[i], isFullMode));
      }
    }
    var important = upcomingImportant(now);
    var aiImportant = formatImportantForAi(important);
    var hasOverdueImp = false;
    for (var im = 0; im < important.length; im++) {
      var impItem = important[im];
      if (impItem && impItem.targetRef) { allowedKeys[impItem.targetRef] = 1; }
      if (impItem && impItem.id) { allowedKeys[impItem.id] = 1; }
      if (impItem && impItem.overdue) { hasOverdueImp = true; }
    }
    if (hasOverdueImp) { allowedKeys['overdue:summary'] = 1; }
    var keepN = Number(sm.antiRepeatKeep) || 0;
    var recent = [];
    if (keepN > 0) {
      var rSeen = {};
      var baseRecent = loadRecentCopy().slice(-keepN);
      for (var ri = 0; ri < baseRecent.length; ri++) {
        var brIt = baseRecent[ri];
        if (!brIt) { continue; }
        var rk1 = String(brIt.title || '') + '\x00' + String(brIt.text || '');
        if (!rSeen[rk1]) { rSeen[rk1] = 1; recent.push({ title: brIt.title, text: brIt.text }); }
      }
      if (Array.isArray(extraRecent) && extraRecent.length) {
        for (var exi = 0; exi < extraRecent.length; exi++) {
          var erIt = extraRecent[exi];
          if (!erIt || (!erIt.title && !erIt.text)) { continue; }
          var rk2 = String(erIt.title || '') + '\x00' + String(erIt.text || '');
          if (!rSeen[rk2]) { rSeen[rk2] = 1; recent.push({ title: erIt.title, text: erIt.text }); }
        }
        var maxR = Math.max(keepN, 6);
        if (recent.length > maxR) { recent = recent.slice(recent.length - maxR); }
      }
    }
    var soul = getActiveSoulMd();
    var ctx = getActiveContextMd();
    var quietObj = {
      enabled: dl.quietEnabled !== false,
      start: dl.quietStart || '23:00',
      end: dl.quietEnd || '07:30',
      pierceImportant: dl.quietPierce !== false
    };

    var ctxObj = {};
    var semesterStruct = null;
    var scheduleStruct = null;
    var backlogHwIds = [];
    if (sm.ctxSemester !== false) {
      semesterStruct = buildSemesterContext(now);
      ctxObj.semester = formatSemesterForAi(semesterStruct);
    }
    if (sm.ctxSchedule !== false) {
      scheduleStruct = buildScheduleContext(now, sm, dl);
      ctxObj.schedule = scheduleStruct;
    }
    if (sm.ctxTaskProfile !== false) {
      var tp = buildTaskProfileContext(now, sm);
      ctxObj.taskProfile = tp;
      for (var bh = 0; bh < tp.backlogHomework.length; bh++) {
        backlogHwIds.push(tp.backlogHomework[bh].id);
      }
    }
    if (sm.ctxSkipFeedback !== false) {
      ctxObj.skipFeedback = buildSkipFeedbackContext(now);
    }

    /* 计算当前时刻正在进行的课/日程（放底部 now 旁，不破坏前缀缓存） */
    var ongoingNow = [];
    var nowMs = now.getTime();
    var todayDay = U.startOfDay(now);
    var todayKeyNow = U.dateKey(todayDay);
    if (sm.scopeClass !== false) {
      var clsNow = dayClasses(todayDay);
      for (var ciN = 0; ciN < clsNow.length; ciN++) {
        var cIt = clsNow[ciN];
        var cidN = cIt.courseId || (cIt.course && cIt.course.id) || '';
        if (cidN && AR.Store.courseLeadMin) {
          try { if (AR.Store.courseLeadMin(cidN) < 0) { continue; } } catch (eCN) { }
        }
        var csMs = msOf(todayDay, cIt.start);
        var ceMs = cIt.end ? msOf(todayDay, cIt.end) : (csMs ? csMs + 45 * 60000 : 0);
        if (cIt.end && ceMs && ceMs < csMs) { ceMs += 86400000; }
        if (csMs && ceMs && csMs <= nowMs && nowMs < ceMs) {
          ongoingNow.push({
            kind: 'class',
            name: clipTxt(cIt.displayName || (cIt.course && cIt.course.name) || '课程', 18),
            start: cIt.start,
            end: cIt.end || minToHm(hmToMin(cIt.start) + 45)
          });
        }
      }
    }
    if (sm.scopeEvent !== false) {
      var evsNow = scopedEvents();
      var prevDayNow = U.addDays(todayDay, -1);
      var prevKeyNow = U.dateKey(prevDayNow);
      for (var eiN = 0; eiN < evsNow.length; eiN++) {
        var eIt = evsNow[eiN];
        if (!eIt || eIt.deletedAt || eIt.archived || !eIt.date || !eIt.start) { continue; }
        if (eventLeadEffective(eIt) < 0) { continue; }
        var eDateStr = String(eIt.date);
        var esMs = 0;
        var eeMs = 0;
        if (todayKeyNow >= eDateStr && todayKeyNow <= eventEndKey(eIt)) {
          esMs = msOf(todayDay, eIt.start);
          eeMs = eIt.end ? msOf(todayDay, eIt.end) : (esMs ? esMs + 60 * 60000 : 0);
          if (eIt.end && eeMs && eeMs < esMs) { eeMs += 86400000; }
          else if (!eeMs || eeMs <= esMs) { eeMs = esMs + 60 * 60000; }
        } else if (eDateStr === prevKeyNow && eventEndKey(eIt) === prevKeyNow && eIt.end && hmToMin(eIt.end) < hmToMin(eIt.start)) {
          esMs = msOf(prevDayNow, eIt.start);
          eeMs = msOf(prevDayNow, eIt.end);
          if (esMs && eeMs) { eeMs += 86400000; }
        } else {
          continue;
        }
        if (esMs && eeMs && esMs <= nowMs && nowMs < eeMs) {
          ongoingNow.push({
            kind: (eIt.type === 'exam' || eIt.type === 'quiz') ? 'exam' : 'event',
            name: clipTxt(eIt.title || '日程', 18),
            start: eIt.start,
            end: eIt.end || minToHm(hmToMin(eIt.start) + 60)
          });
        }
      }
    }

    var freedomVal = (sm.freedom === 'free') ? 'free' : 'standard';

    /* 静态字段在前、高频动态字段置底，便于云端 API 命中前缀缓存 */
    var payload = {
      mode: sm.mode,
      freedom: freedomVal,
      nearHours: sm.nearHours,
      quiet: quietObj,
      prefText: sm.prefText || '',
      calendar: buildCalendarRef(now),
      importantItems: aiImportant,
      context: ctxObj,
      recentCopy: recent,
      nearItems: nearItems,
      weekday: WEEKDAY_CN[now.getDay()] || '',
      ongoingNow: ongoingNow,
      now: fmtDateTime(now.getTime())
    };
    var activeModel = '';
    try {
      var vc = (AR.Vision && AR.Vision.getConfig) ? AR.Vision.getConfig() : null;
      activeModel = (vc && (vc.notifyModel || vc.model)) || '';
    } catch (eM) { activeModel = ''; }
    /* 分层哈希：仅包含结构性字段，排除 completedToday / activeTasks(streak/idle) / skipFeedback 等高频行为变化 */
    var hashInput = JSON.stringify({
      day: U.dateKey(now),
      mode: sm.mode,
      freedom: freedomVal,
      tone: sm.tone,
      think: sm.thinkingLevel || 'auto',
      nearHours: sm.nearHours,
      antiRepeatKeep: sm.antiRepeatKeep,
      model: activeModel,
      quiet: quietObj,
      pref: sm.prefText,
      soul: soul,
      ctx: ctx,
      ctxFlags: [
        sm.ctxSemester !== false,
        sm.ctxSchedule !== false,
        sm.ctxTaskProfile !== false,
        sm.ctxSkipFeedback !== false
      ],
      near: nearItems,
      imp: important,
      semesterStruct: semesterStruct,
      scheduleStruct: scheduleStruct,
      backlogHwIds: backlogHwIds
    });
    return {
      payload: payload,
      hash: quickHash(hashInput),
      localNear: localList.filter(function (x) { return x.atMs <= horizonMs; }),
      rawImportant: important,
      busyIntervals: collectBusyIntervals(now, sm.nearHours),
      allowedKeys: allowedKeys,
      nearClassKeys: nearClassKeys
    };
  }

  function buildAiSystemPrompt(sm) {
    var ctxTrim = getActiveContextMd().trim();
    var isAnchor = (sm.mode === 'anchor');
    var isFree = (sm.freedom === 'free');
    var sysParts = [
      '你是 Allegro 的日程提醒编辑。请整理未来 ' + sm.nearHours + ' 小时的系统通知。',
      '【写法要求】',
      getActiveSoulMd()
    ];
    if (ctxTrim) {
      sysParts.push('【作息与背景】');
      sysParts.push(ctxTrim);
    }
    sysParts.push(
      '【输出格式】',
      '只返回严格 JSON 数组，不要解释或代码块。每项格式：',
      '{"sourceKey":"...","at":"YYYY-MM-DD HH:mm","channel":"urgent|class|daily","title":"简短标题","text":"简短正文","target":"..."}',
      '【硬性规则】'
    );
    if (isAnchor) {
      sysParts.push(
        '1. sourceKey 铁律：每条必须逐字保留 nearItems 中的原 sourceKey 与 target；所有 class/urgent 的 at 必须与 suggestedAt 完全一致，且不主动新增。',
        '2. 仅润色文案与合并同时间点面向总览（view:today/view:custom）的常规汇总，不改变正课与考试时间，不新增条目。'
      );
    } else {
      sysParts.push(
        '1. sourceKey 铁律：来自 nearItems 的条目必须逐字保留原 sourceKey 与 target（拆阶段可加 :p1/:p2 后缀，但 class 通道绝不可改写 sourceKey）；主动新增条目使用 proactive:<英文短标识>，且每条 proactive:* 的 sourceKey 必须全局唯一——拆成多条时须加区分后缀（如 proactive:overdue_1、proactive:overdue_2），严禁两条共用同一 sourceKey。'
      );
      if (isFree) {
        sysParts.push(
          '2. 自由档编排：非静音的正课（class）、考试/标星（urgent）、独立日程（event:）与作业（hw:）必须全部保留不遗漏（除非 prefText 明确要求跳过），严禁合并不同 target 的独立项。可精简或合并同时间点面向总览（view:today/view:custom）的常规汇总，对临近考试/大任务可拆阶段节点；nearItems 中标有 flexible:true 的全天日程无固定建议时刻：若其 note 含明确时刻（如“19:30开播”“20:00抢票”），请直接按该时刻前准点排定 at（不同类型允许与课表时段重叠）；若 note 无具体时刻，请安排在当天合适空档（避开早课）。importantItems 中 overdue:true 的过期未归档日程、逾期作业与逾期任务属重点提醒，请在近期空档主动安排（channel="daily"，多条可合并为 1–2 条清账提醒，sourceKey 用 proactive:overdue_1 / proactive:overdue_2 或指向对应 targetRef），直至用户归档或完成。不设固定主动新增上限：按需在 freeGaps 中为积压作业、断档任务、跨楼换场或考前冲刺安排主动提醒，保持克制不刷屏。'
        );
      } else {
        sysParts.push(
          '2. 标准档编排：非静音的正课（class）、考试/标星（urgent）、独立日程（event:）与作业（hw:）必须全部保留不遗漏（除非 prefText 明确要求跳过），严禁合并不同 target 的独立项。保留每个每日定时提醒时间点（不可整批删光），同时间点面向总览（view:today/view:custom）的碎片可合并为 1–2 条；nearItems 中标有 flexible:true 的全天日程无固定建议时刻：若其 note 含明确时刻（如“19:30开播”“20:00抢票”），请直接按该时刻前准点排定 at（不同类型允许与课表时段重叠）；若 note 无具体时刻，请安排在当天合适空档（避开早课）。importantItems 中 overdue:true 的过期未归档日程、逾期作业与逾期任务属重点提醒，请在近期空档主动安排（channel="daily"，多条可合并为 1–2 条清账提醒，sourceKey 用 proactive:overdue_1 / proactive:overdue_2 或指向对应 targetRef），直至用户归档或完成。不设固定主动新增上限：仅在有明显未覆盖痛点（积压作业、断档任务、高强度换场等）时在 freeGaps 适度补充，无痛点不插。'
        );
      }
    }
    sysParts.push(
      '3. 严禁为 muted:true、completedToday、skipFeedback、ongoingNow（正在进行）或今日已开始/已结束的课程与定时日程生成「课前/开始前」提醒；严禁凭空编造 nearItems 中不存在的 class 提醒（注：importantItems 中 overdue:true 的过期未归档日程、逾期作业与逾期任务例外，须作为重点逾期项主动提醒）。',
      '4. channel="daily" 且非独立日程（event:）的普通汇总与主动提醒严禁排进 busyBlocks（含 muted:true）时段内；独立日程（event:/eventpre:）优先级高于其他类型，允许与课表等不同类型时段重叠准点提醒。夜间免打扰时段仅当 quiet.pierceImportant=true 且属考试/早课时可穿透。',
      '5. 自然结合备注、换楼、周次/关键日期与任务进度贴合实际摩擦；所有考试与截止日均以绝对日期给出，提醒排在明天或更晚时须对照 calendar 与该条 at 当天日期重算剩余天数或直接写具体日期（例如 at 当天等于截止日期时写「今天截止/今晚交」，严禁把未来日期按 now 当天口径说错）；前后 30 分钟已有独立提醒的事项不在汇总里重复，不复用 recentCopy 句式。'
    );
    return sysParts.join('\n');
  }

  function hasOverdueCoverage(validItems, overdueItems, skippedSet) {
    if (!overdueItems || !overdueItems.length) { return true; }
    if (skippedSet && skippedSet['overdue:summary']) { return true; }
    var tgtSet = {};
    for (var k = 0; k < overdueItems.length; k++) {
      if (overdueItems[k] && overdueItems[k].targetRef) { tgtSet[overdueItems[k].targetRef] = 1; }
    }
    for (var i = 0; i < validItems.length; i++) {
      var v = validItems[i];
      if (!v) { continue; }
      var vsk = String(v.sourceKey || '');
      if (vsk === 'overdue:summary' || vsk.indexOf('overdue:') === 0 || vsk.indexOf('proactive:overdue') === 0) {
        return true;
      }
      if (v.target && tgtSet[v.target]) { return true; }
    }
    return false;
  }

  function buildOverdueSummaryReq(now, minMs, maxMs, dl, busyIvs, overdueItems) {
    var U = AR.Util;
    var candMs = now.getTime() + 30 * 60000;
    var cDate = new Date(candMs);
    var slotMin = Math.ceil((cDate.getHours() * 60 + cDate.getMinutes()) / 30) * 30;
    var rawStart = msOf(U.startOfDay(cDate), minToHm(slotMin % 1440));
    if (slotMin >= 1440) { rawStart += 86400000; }
    var atMs = findComfortableSlot(rawStart, minMs, maxMs, dl, busyIvs, {
      respectQuiet: true,
      minGapMin: 30,
      preferComfortable: true
    });
    if (!atMs) { atMs = Math.max(minMs, maxMs - 5 * 60000); }

    var parts = [];
    for (var pi = 0; pi < overdueItems.length && pi < 3; pi++) {
      var oi = overdueItems[pi];
      var overD = Math.abs(Number(oi.daysLeft) || 0);
      var lbl = oi.kind === 'exam' || oi.kind === 'event' ? ('已过' + overD + '天') : ('逾期' + overD + '天');
      parts.push(clipTxt(oi.title || '待办', 12) + '(' + lbl + ')');
    }
    return {
      id: 'od-summary',
      sourceKey: 'overdue:summary',
      atMs: atMs,
      title: '逾期清账 · ' + overdueItems.length + ' 项',
      text: clipTxt(parts.join(' · ') + (overdueItems.length > 3 ? (' 等' + overdueItems.length + '项') : ''), 80),
      channel: 'daily',
      target: overdueItems.length === 1 ? (overdueItems[0].targetRef || 'view:custom') : 'view:custom'
    };
  }

  function isRequiredNearItem(ln) {
    if (!ln) { return false; }
    if (ln.channel === 'class' || ln.channel === 'urgent') { return true; }
    var sk = String(ln.sourceKey || '');
    return sk.indexOf('event:') === 0 || sk.indexOf('eventpre:') === 0 || sk.indexOf('hw:') === 0;
  }

  function findMissingRequired(requiredList, validItems, skippedSet) {
    var missing = [];
    var U = AR.Util;
    for (var i = 0; i < requiredList.length; i++) {
      var req = requiredList[i];
      var rsk = String(req.sourceKey || req.id || '');
      if (!rsk || (skippedSet && skippedSet[rsk])) { continue; }
      var isEvOrHw = (rsk.indexOf('event:') === 0 || rsk.indexOf('hw:') === 0);
      var isEvPre = (rsk.indexOf('eventpre:') === 0);
      var reqDayKey = (isEvOrHw || isEvPre) ? U.dateKey(new Date(req.atMs)) : '';
      var covered = false;
      for (var j = 0; j < validItems.length; j++) {
        var v = validItems[j];
        var vsk = String(v.sourceKey || '');
        if (vsk === rsk || vsk.indexOf(rsk + ':') === 0) { covered = true; break; }
        if (isEvPre && req.target && v.target === req.target && vsk.indexOf('eventpre:') === 0) {
          if (U.dateKey(new Date(v.atMs)) === reqDayKey) { covered = true; break; }
        }
        if (isEvOrHw && req.target && v.target === req.target && vsk.indexOf('eventpre:') !== 0 && vsk.indexOf('proactive:') !== 0) {
          var vDateM = /:(\d{4}-\d{2}-\d{2})(?::|$)/.exec(vsk);
          if (vDateM && vDateM[1] !== reqDayKey) { continue; }
          if (U.dateKey(new Date(v.atMs)) === reqDayKey) { covered = true; break; }
        }
      }
      if (!covered) { missing.push(req); }
    }
    return missing;
  }

  function buildAiPatchPrompt() {
    return [
      '你是 Allegro 的日程提醒补全编辑。上一次排程遗漏了以下必保事项，请逐条明确表态。',
      '【写法要求】',
      getActiveSoulMd(),
      '【输出格式】',
      '只返回严格 JSON 数组，不要解释或代码块。missingItems 中的每一条必须二选一返回：',
      '1. 需要提醒：{"sourceKey":"逐字保留原sourceKey","at":"YYYY-MM-DD HH:mm","channel":"urgent|class|daily","title":"简短标题","text":"简短正文","target":"逐字保留原target"}',
      '2. 仅当 prefText 明确要求跳过该项时：{"sourceKey":"逐字保留原sourceKey","skipByPref":true}',
      '【硬性规则】',
      '1. 必须逐字保留原 sourceKey、target 与 channel（尤其 class 绝不可改写 sourceKey）。',
      '2. channel="daily" 严禁排进 busyBlocks 时段内；若全天日程撞课请挪到课前或课后空档。',
      '3. 严禁无故使用 skipByPref:true；只有 prefText 明确点名或清楚要求跳过该事项时才返回 skipByPref:true。',
      '4. 遵守夜间免打扰规则（quiet.pierceImportant=true 且属考试/早课时可穿透）。'
    ].join('\n');
  }

  function buildAiPatchPayload(built, missing) {
    var p = built.payload || {};
    var sch = (p.context && p.context.schedule) || {};
    var busyToday = (sch.today && Array.isArray(sch.today.busyBlocks)) ? sch.today.busyBlocks : [];
    var busyTomorrow = (sch.tomorrow && Array.isArray(sch.tomorrow.busyBlocks)) ? sch.tomorrow.busyBlocks : [];
    var items = [];
    for (var i = 0; i < missing.length; i++) {
      var m = missing[i];
      items.push({
        sourceKey: m.sourceKey || m.id,
        suggestedAt: fmtDateTime(m.atMs),
        channel: m.channel,
        title: m.title,
        text: m.text,
        target: m.target || 'view:today'
      });
    }
    return {
      now: p.now || '',
      quiet: p.quiet || {},
      prefText: p.prefText || '',
      busyBlocks: { today: busyToday, tomorrow: busyTomorrow },
      missingItems: items
    };
  }

  function estimateTokens(str) {
    var s = String(str || '');
    var cjk = 0;
    var i;
    for (i = 0; i < s.length; i++) {
      if (s.charCodeAt(i) > 127) { cjk++; }
    }
    var ascii = s.length - cjk;
    return Math.max(1, Math.ceil(cjk / 1.5 + ascii / 3.8));
  }

  function previewAiContext(now) {
    now = now || new Date();
    var sm = smartCfg();
    var built = buildAiPayload(now);
    var systemPrompt = buildAiSystemPrompt(sm);
    var jsonText = JSON.stringify(built.payload, null, 2);
    var totalChars = systemPrompt.length + jsonText.length;
    return {
      systemPrompt: systemPrompt,
      payload: built.payload,
      jsonText: jsonText,
      charCount: totalChars,
      estTokens: estimateTokens(systemPrompt) + estimateTokens(jsonText)
    };
  }

  function aiActiveAndReady() {
    var sm = smartCfg();
    if (!sm.aiEnabled) { return false; }
    if (!AR.Vision || !AR.Vision.isTextConfigured || !AR.Vision.isTextConfigured()) { return false; }
    return true;
  }

  function cacheFreshForPolicy(cache, hash, policy, nowMs) {
    if (!cache || !cache.generatedAt) { return false; }
    var age = nowMs - Number(cache.generatedAt);
    if (age < 0 || age > AI_CACHE_MAX_AGE_MS) { return false; }
    if (policy === 'manual') { return true; }
    if (policy === 'daily') {
      var a = new Date(Number(cache.generatedAt));
      var b = new Date(nowMs);
      return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    }
    if (policy === '6h') { return age < 6 * 3600000; }
    return cache.hash === hash;
  }

  function refreshAi(opts) {
    opts = opts || {};
    if (!aiActiveAndReady() || !anyEnabled()) {
      return Promise.resolve({ ok: false, reason: 'disabled', error: '请先在开发者设置中配置并启用 AI 接口' });
    }
    if (!opts.force && Date.now() < aiFailUntil) {
      return Promise.resolve({ ok: false, reason: 'cooldown', error: lastAiError || '上次请求失败，稍后自动重试' });
    }
    if (aiInFlight) {
      if (!opts.force) { aiDirty = true; }
      return Promise.resolve({ ok: false, reason: 'busy', error: '正在更新中，请稍候' });
    }
    var now = new Date();
    var sm = smartCfg();
    var dl = dailyCfg();
    var cache = loadAiCache();
    var extraRecent = null;
    if (opts.force && cache && Array.isArray(cache.items) && cache.items.length) {
      var capR = Math.min(Math.max(Number(sm.antiRepeatKeep) || 5, 4), 8);
      extraRecent = cache.items.slice(0, capR).map(function (x) {
        return { title: x.title || '', text: x.text || '' };
      });
    }
    var built = buildAiPayload(now, extraRecent);
    if (!opts.force && cacheFreshForPolicy(cache, built.hash, sm.refreshPolicy, now.getTime())) {
      return Promise.resolve({ ok: true, cached: true, count: cache.items.length });
    }

    var systemPrompt = buildAiSystemPrompt(sm);

    var thinkCfg = sm.thinkingLevel || 'auto';
    var resolvedThink = (thinkCfg === 'off' || thinkCfg === 'low' || thinkCfg === 'high')
      ? thinkCfg
      : 'off';
    var temp = (sm.tone === 'warm') ? 0.60 : (sm.tone === 'concise' ? 0.25 : 0.55);

    aiInFlight = true;
    lastAiError = '';
    return Promise.resolve().then(function () {
      return AR.Vision.completeText(systemPrompt, JSON.stringify(built.payload), null, {
        thinkingLevel: resolvedThink,
        temperature: temp
      });
    }).then(function (txt) {
      var arr = extractJsonArray(txt);
      if (!arr) {
        aiInFlight = false;
        lastAiError = '返回格式无法解析，已继续使用本地提醒';
        aiFailUntil = Date.now() + AI_FAIL_COOLDOWN_MS;
        if (aiDirty) { aiDirty = false; scheduleAiRefreshIfNeeded(); }
        return { ok: false, reason: 'parse', error: lastAiError };
      }
      var minMs = now.getTime() + MIN_LEAD_MS;
      var maxMs = now.getTime() + (Number(sm.nearHours) || 48) * 3600000;
      var anchorMap = {};
      var nearStartMap = {};
      for (var ai = 0; ai < built.localNear.length; ai++) {
        var ln = built.localNear[ai];
        var lnSk = ln.sourceKey || ln.id;
        if (ln.eventStartMs) { nearStartMap[lnSk] = ln.eventStartMs; }
        if (sm.mode === 'anchor' && (ln.channel === 'class' || ln.channel === 'urgent')) {
          anchorMap[lnSk] = ln;
        }
      }
      var valid = [];
      var vctx = {
        mode: sm.mode,
        minMs: minMs,
        maxMs: maxMs,
        dl: dl,
        pierce: dl.quietPierce !== false,
        hasPrefText: !!String(sm.prefText || '').trim(),
        anchorMap: anchorMap,
        nearStartMap: nearStartMap,
        blockedCtx: buildBlockedCtx(),
        busyIvs: built.busyIntervals || [],
        allowedKeys: built.allowedKeys || {},
        nearClassKeys: built.nearClassKeys || {},
        seenSk: {},
        proactiveBuckets: {},
        skippedSet: {},
        validLen: 0
      };
      vctx.blockedCtx.nearClassKeys = vctx.nearClassKeys;
      var seenSk = vctx.seenSk;
      var skippedSet = vctx.skippedSet;
      var busyIvs = vctx.busyIvs;
      var blockedCtx = vctx.blockedCtx;

      function acceptAiArray(itemsArr, isPatch) {
        for (var i = 0; i < itemsArr.length; i++) {
          vctx.validLen = valid.length;
          var accepted = validateAiItem(itemsArr[i], i, isPatch, vctx);
          if (accepted) { valid.push(accepted); }
        }
      }

      acceptAiArray(arr, false);

      var MAX_PATCH_ROUNDS = 3;
      var patchRoundsUsed = 0;
      var fallbackCount = 0;
      var requiredList = [];
      var overdueItems = [];
      var overdueSummaryReq = null;
      if (sm.mode === 'full') {
        for (var rq = 0; rq < built.localNear.length; rq++) {
          var rln = built.localNear[rq];
          if (rln.atMs >= minMs && rln.atMs <= maxMs && !isItemBlockedNow(rln, rln.atMs, blockedCtx) && isRequiredNearItem(rln)) {
            requiredList.push(rln);
          }
        }
        var impList = Array.isArray(built.rawImportant) ? built.rawImportant : [];
        for (var oqi = 0; oqi < impList.length; oqi++) {
          if (impList[oqi] && impList[oqi].overdue) { overdueItems.push(impList[oqi]); }
        }
        if (overdueItems.length) {
          overdueSummaryReq = buildOverdueSummaryReq(now, minMs, maxMs, dl, busyIvs, overdueItems);
        }
      }

      function computeMissing() {
        var miss = findMissingRequired(requiredList, valid, skippedSet);
        if (overdueSummaryReq && !hasOverdueCoverage(valid, overdueItems, skippedSet)) {
          miss.push(overdueSummaryReq);
        }
        return miss;
      }

      function runPatchRound(round) {
        if (sm.mode !== 'full' || (!requiredList.length && !overdueSummaryReq) || round >= MAX_PATCH_ROUNDS) {
          return Promise.resolve();
        }
        var missing = computeMissing();
        if (!missing.length) {
          return Promise.resolve();
        }
        patchRoundsUsed = round + 1;
        return AR.Vision.completeText(
          buildAiPatchPrompt(),
          JSON.stringify(buildAiPatchPayload(built, missing)),
          null,
          { thinkingLevel: resolvedThink, temperature: Math.min(temp, 0.35) }
        ).then(function (pTxt) {
          var pArr = extractJsonArray(pTxt);
          if (!pArr) { return; }
          acceptAiArray(pArr, true);
          return runPatchRound(round + 1);
        }, function () {
          return;
        });
      }

      return runPatchRound(0).then(function () {
        if (sm.mode === 'full' && (requiredList.length || overdueSummaryReq)) {
          var stillMissing = computeMissing();
          for (var smi = 0; smi < stillMissing.length; smi++) {
            var mln = stillMissing[smi];
            var msk = mln.sourceKey || mln.id;
            if (!seenSk[msk]) {
              seenSk[msk] = 1;
              fallbackCount++;
              valid.push({
                id: mln.id,
                sourceKey: msk,
                atMs: mln.atMs,
                title: mln.title,
                text: mln.text,
                channel: mln.channel,
                target: mln.target || 'view:today'
              });
            }
          }
          valid.sort(function (a, b) { return a.atMs - b.atMs; });
        } else if (sm.mode === 'anchor') {
          for (var bk = 0; bk < built.localNear.length; bk++) {
            var bln = built.localNear[bk];
            var bsk = bln.sourceKey || bln.id;
            if ((bln.channel === 'class' || bln.channel === 'urgent') && !seenSk[bsk] && bln.atMs >= minMs && bln.atMs <= maxMs) {
              seenSk[bsk] = 1;
              valid.push({
                id: bln.id,
                sourceKey: bsk,
                atMs: bln.atMs,
                title: bln.title,
                text: bln.text,
                channel: bln.channel,
                target: bln.target || 'view:today'
              });
            }
          }
          valid.sort(function (a, b) { return a.atMs - b.atMs; });
        }
        if (valid.length > 48) {
          var priOf = function (x) {
            if (!x) { return 9; }
            if (x.channel === 'urgent') { return 0; }
            if (x.channel === 'class') { return 1; }
            var xsk = String(x.sourceKey || '');
            if (isEventLikeItem(xsk, x.target) || xsk.indexOf('hw:') === 0) { return 2; }
            return 3;
          };
          valid.sort(function (a, b) {
            var pa = priOf(a);
            var pb = priOf(b);
            if (pa !== pb) { return pa - pb; }
            return a.atMs - b.atMs;
          });
          valid = valid.slice(0, 48);
          valid.sort(function (a, b) { return a.atMs - b.atMs; });
        }
        aiInFlight = false;
        if (!valid.length && built.localNear.length && !Object.keys(skippedSet).length) {
          lastAiError = '未生成有效提醒，已继续使用本地提醒';
          aiFailUntil = Date.now() + AI_FAIL_COOLDOWN_MS;
          if (aiDirty) { aiDirty = false; scheduleAiRefreshIfNeeded(); }
          return { ok: false, reason: 'empty', error: lastAiError };
        }
        var allSkipped = (!valid.length && Object.keys(skippedSet).length > 0);
        aiFailUntil = 0;
        saveAiCache({
          hash: built.hash,
          generatedAt: now.getTime(),
          horizonMs: maxMs,
          items: valid,
          allSkipped: allSkipped,
          skippedKeys: Object.keys(skippedSet)
        });
        pushNow(false);
        if (aiDirty) { aiDirty = false; scheduleAiRefreshIfNeeded(); }
        return { ok: true, count: valid.length, patchRounds: patchRoundsUsed, fallbackCount: fallbackCount, allSkipped: allSkipped };
      });
    }).then(null, function (err) {
      aiInFlight = false;
      lastAiError = (err && err.message) ? err.message : '请求失败，已继续使用本地提醒';
      aiFailUntil = Date.now() + AI_FAIL_COOLDOWN_MS;
      if (aiDirty) { aiDirty = false; scheduleAiRefreshIfNeeded(); }
      return { ok: false, reason: 'error', error: lastAiError };
    });
  }

  function scheduleAiRefreshIfNeeded() {
    var sm = smartCfg();
    if (!aiActiveAndReady() || !anyEnabled()) { return; }
    if (sm.refreshPolicy === 'manual') { return; }
    if (aiTimer) { clearTimeout(aiTimer); }
    var waitMs = AI_DEBOUNCE_MS;
    if (aiFailUntil > Date.now()) {
      waitMs = Math.max(waitMs, aiFailUntil - Date.now() + 1000);
    }
    aiTimer = setTimeout(function () {
      aiTimer = null;
      try { refreshAi({ force: false }); } catch (e) { }
    }, waitMs);
  }

  function aiStatus() {
    var cache = loadAiCache();
    return {
      ready: aiActiveAndReady(),
      inFlight: aiInFlight,
      error: lastAiError,
      generatedAt: cache ? Number(cache.generatedAt) || 0 : 0,
      count: (cache && cache.items) ? cache.items.length : 0
    };
  }

  /** 合并 AI 近场排程 + 第 3–N 天本地离线提醒 + 5 层去重 */
  function effectiveList(now) {
    if (!anyEnabled()) { return []; }
    now = now || new Date();
    var nowMs = now.getTime();
    harvestDeliveredRecentCopy(Math.min(nowMs, Date.now()));
    var localList = build(now);
    var dl = dailyCfg();
    var sm = smartCfg();
    var merged = localList;
    var usedAi = false;

    if (aiActiveAndReady()) {
      var cache = loadAiCache();
      var age = cache ? (nowMs - Number(cache.generatedAt || 0)) : -1;
      if (cache && age >= 0 && age <= AI_CACHE_MAX_AGE_MS && (cache.items.length || cache.allSkipped)) {
        var nearMs = (Number(sm.nearHours) || 48) * 3600000;
        var cacheHorizon = Number(cache.horizonMs) || (Number(cache.generatedAt) + nearMs);
        var splitMs = Math.min(cacheHorizon, nowMs + nearMs);
        var aiOut = [];
        var aiSeen = {};
        var effBlockedCtx = buildBlockedCtx();
        effBlockedCtx.nearClassKeys = {};
        effBlockedCtx.localCourseIds = {};
        var cacheSkipped = {};
        if (Array.isArray(cache.skippedKeys)) {
          for (var csi = 0; csi < cache.skippedKeys.length; csi++) {
            cacheSkipped[String(cache.skippedKeys[csi])] = 1;
          }
        }
        var localReqMap = {};
        for (var lri = 0; lri < localList.length; lri++) {
          var lrl = localList[lri];
          if (lrl && lrl.channel === 'class') {
            var lSk = lrl.sourceKey || lrl.id;
            effBlockedCtx.nearClassKeys[lSk] = 1;
            if (lrl.target && String(lrl.target).indexOf('course:') === 0) {
              effBlockedCtx.localCourseIds[String(lrl.target).slice(7)] = 1;
            }
          }
          if (lrl && isRequiredNearItem(lrl)) {
            localReqMap[lrl.sourceKey || lrl.id] = lrl;
          }
        }
        for (var i = 0; i < cache.items.length; i++) {
          var ci = cache.items[i];
          if (ci && ci.atMs >= nowMs - 120000 && ci.atMs <= splitMs) {
            if (isItemBlockedNow(ci, ci.atMs, effBlockedCtx)) { continue; }
            var ciSk = ci.sourceKey || ci.id;
            var freshLocal = localReqMap[ciSk];
            /* 若本地同一课程/定时日程已改期（eventStartMs 变化超过 2 分钟），丢弃陈旧 AI 条目改用本地最新时间 */
            if (freshLocal && freshLocal.eventStartMs && ci.eventStartMs && Math.abs(freshLocal.eventStartMs - ci.eventStartMs) > 120000) {
              continue;
            }
            aiOut.push(ci);
            aiSeen[ciSk] = 1;
          }
        }
        if (aiOut.length || (cache.allSkipped && nowMs <= splitMs)) {
          /* 补齐缓存期内新增或改期的必保本地事项（class / urgent / event / hw），防止静默丢提醒 */
          for (var ak = 0; ak < localList.length; ak++) {
            var al = localList[ak];
            var ask = al.sourceKey || al.id;
            var needBackfill = (sm.mode === 'anchor')
              ? (al.channel === 'class' || al.channel === 'urgent')
              : isRequiredNearItem(al);
            if (needBackfill && al.atMs >= nowMs - 120000 && al.atMs <= splitMs && !aiSeen[ask] && !cacheSkipped[ask]) {
              aiOut.push(al);
              aiSeen[ask] = 1;
            }
          }
          for (var j = 0; j < localList.length; j++) {
            if (localList[j].atMs > splitMs) {
              aiOut.push(localList[j]);
            }
          }
          merged = aiOut;
          usedAi = true;
        }
      }
    }

    var applyMergeWin = !usedAi && ((dl.form || 'summary') === 'summary');
    var result = applyPostDedup(merged, { applyMergeWin: applyMergeWin });
    /* 合并「现在没空」重排覆盖项：剔除同 sourceKey 原条目，注入重排后的新触发时间 */
    var busyList = loadBusyOverrides(nowMs);
    if (busyList.length) {
      var busyKeys = {};
      for (var bi = 0; bi < busyList.length; bi++) {
        busyKeys[String(busyList[bi].sourceKey || busyList[bi].id)] = 1;
      }
      var filtered = [];
      for (var fi = 0; fi < result.length; fi++) {
        var rItem = result[fi];
        var rSk = String((rItem && (rItem.sourceKey || rItem.id)) || '');
        if (busyKeys[rSk]) { continue; }
        filtered.push(rItem);
      }
      for (var bi2 = 0; bi2 < busyList.length; bi2++) {
        if (busyList[bi2].atMs >= nowMs - 120000) {
          filtered.push(busyList[bi2]);
        }
      }
      result = filtered;
    }
    result.sort(function (a, b) { return a.atMs - b.atMs; });
    if (result.length > MAX_ENTRIES) { result = result.slice(0, MAX_ENTRIES); }
    return result;
  }

  /* ── 通知操作：「现在没空」（AI 重排 + 本地避课兜底）/「已完成」 ── */
  function loadBusyCounts(nowMs) {
    var U = AR.Util;
    var todayK = U.dateKey(new Date(nowMs || Date.now()));
    var raw = loadJson(BUSY_COUNT_KEY, {});
    var out = {};
    if (raw && typeof raw === 'object') {
      for (var k in raw) {
        if (!Object.prototype.hasOwnProperty.call(raw, k)) { continue; }
        if (k.indexOf(todayK + '|') === 0) { out[k] = Number(raw[k]) || 0; }
      }
    }
    return out;
  }

  function saveBusyCounts(map) { saveJson(BUSY_COUNT_KEY, map || {}); }

  function loadBusyOverrides(nowMs) {
    var minAt = (nowMs || Date.now()) - 120000;
    var raw = loadJson(BUSY_OVERRIDES_KEY, []);
    if (!Array.isArray(raw)) { return []; }
    var out = [];
    var dirty = false;
    for (var i = 0; i < raw.length; i++) {
      var o = raw[i];
      if (!o || !o.atMs || Number(o.atMs) < minAt) { dirty = true; continue; }
      out.push(o);
    }
    if (dirty) { saveJson(BUSY_OVERRIDES_KEY, out); }
    return out;
  }

  function upsertBusyOverride(entry) {
    var list = loadBusyOverrides(Date.now());
    var sk = String(entry.sourceKey || entry.id || '');
    var next = [];
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].sourceKey || list[i].id || '') === sk) { continue; }
      next.push(list[i]);
    }
    next.push(entry);
    saveJson(BUSY_OVERRIDES_KEY, next);
  }

  function removeBusyOverride(sourceKey) {
    if (!sourceKey) { return; }
    var list = loadBusyOverrides(Date.now());
    var next = [];
    var changed = false;
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].sourceKey || list[i].id || '') === String(sourceKey)) {
        changed = true;
        continue;
      }
      next.push(list[i]);
    }
    if (changed) { saveJson(BUSY_OVERRIDES_KEY, next); }
  }

  function busyIntervalsForDay(day) {
    var U = AR.Util;
    var out = [];
    var cls = dayClasses(day);
    for (var i = 0; i < cls.length; i++) {
      var s = hmToMin(cls[i].start);
      var e = hmToMin(cls[i].end);
      if (s >= 0 && e > s) { out.push({ start: s, end: e, label: cls[i].title || '课程' }); }
    }
    var dayK = U.dateKey(day);
    var evs = [];
    try { evs = scopedEvents() || []; } catch (eEv) { evs = []; }
    for (var j = 0; j < evs.length; j++) {
      var ev = evs[j];
      if (!ev || !ev.start) { continue; }
      var sK = ev.date || '';
      var eK = (ev.endDate && ev.endDate > sK) ? ev.endDate : sK;
      if (!sK || dayK < sK || dayK > eK) { continue; }
      var es = hmToMin(ev.start);
      var ee = ev.end ? hmToMin(ev.end) : (es >= 0 ? Math.min(1440, es + 60) : -1);
      if (es >= 0 && ee > es) { out.push({ start: es, end: ee, label: ev.title || '日程' }); }
    }
    out.sort(function (a, b) { return a.start - b.start; });
    return out;
  }

  function formatBusyIntervalsForAi(intervals) {
    var out = [];
    for (var i = 0; i < intervals.length; i++) {
      var it = intervals[i];
      out.push({
        start: pad2(Math.floor(it.start / 60)) + ':' + pad2(it.start % 60),
        end: pad2(Math.floor(Math.min(1439, it.end) / 60)) + ':' + pad2(Math.min(1439, it.end) % 60),
        label: it.label || '忙碌'
      });
    }
    return out;
  }

  function resolveItemDue(target, sourceKey) {
    var tStr = String(target || '');
    var sStr = String(sourceKey || '');
    var mHw = tStr.match(/^(?:hw|homework):([^:]+)/) || sStr.match(/^(?:hw|homework):([^:]+)/);
    if (mHw && mHw[1]) {
      try {
        var st = AR.Store && AR.Store.get ? AR.Store.get() : null;
        var tasks = (st && Array.isArray(st.tasks)) ? st.tasks : [];
        for (var i = 0; i < tasks.length; i++) {
          if (tasks[i] && String(tasks[i].id) === mHw[1] && !tasks[i].deletedAt) {
            return tasks[i].due ? String(tasks[i].due) : '';
          }
        }
      } catch (e1) { }
    }
    var mTk = tStr.match(/^(?:task|tk):([^:]+)/) || sStr.match(/^(?:task|tk):([^:]+)/);
    if (mTk && mTk[1]) {
      try {
        var rec = (AR.Store && AR.Store.todoById) ? AR.Store.todoById(mTk[1]) : null;
        if (rec && rec.due) { return String(rec.due); }
      } catch (e2) { }
    }
    var mEv = tStr.match(/^event:([^:]+)/) || sStr.match(/^event:([^:]+)/);
    if (mEv && mEv[1]) {
      try {
        var evs = scopedEvents() || [];
        for (var j = 0; j < evs.length; j++) {
          if (evs[j] && String(evs[j].id) === mEv[1]) {
            var d = evs[j].date || '';
            return d ? (evs[j].start ? (d + ' ' + evs[j].start) : d) : '';
          }
        }
      } catch (e3) { }
    }
    return '';
  }

  function overlapsBusyMin(startMin, endMin, intervals) {
    for (var i = 0; i < intervals.length; i++) {
      if (startMin < intervals[i].end && endMin > intervals[i].start) { return true; }
    }
    return false;
  }

  function isBlockedTimestamp(ms, dl) {
    var dt = new Date(ms);
    var hm = pad2(dt.getHours()) + ':' + pad2(dt.getMinutes());
    if (inQuietWindow(hm, dl)) { return true; }
    var curMin = dt.getHours() * 60 + dt.getMinutes();
    var busy = busyIntervalsForDay(dt);
    return overlapsBusyMin(curMin, curMin + 20, busy);
  }

  function findNextFreeSlot(nowMs, opts) {
    var U = AR.Util;
    nowMs = Number(nowMs) || Date.now();
    opts = opts || {};
    var dl = dailyCfg();
    var minDelayMin = Math.max(15, Number(opts.minDelayMin) || 30);
    var slotDurMin = Math.max(15, Number(opts.slotDurMin) || 30);
    var startMs = Math.ceil((nowMs + minDelayMin * 60000) / (5 * 60000)) * (5 * 60000);
    var quietEndMin = hmToMin(dl.quietEnd || '07:30');
    if (quietEndMin < 0) { quietEndMin = 7 * 60 + 30; }

    for (var dOff = 0; dOff <= 1; dOff++) {
      var dayBase = new Date(nowMs);
      dayBase.setHours(0, 0, 0, 0);
      dayBase.setDate(dayBase.getDate() + dOff);
      var busy = busyIntervalsForDay(dayBase);
      var beginMin = 0;
      if (dOff === 0) {
        var stDt = new Date(startMs);
        if (U.dateKey(stDt) !== U.dateKey(dayBase)) { continue; }
        beginMin = stDt.getHours() * 60 + stDt.getMinutes();
      } else {
        /* 跨天顺延到次日上午合适空档（安静时段结束后至少 08:30） */
        beginMin = Math.max(quietEndMin + 15, 8 * 60 + 30);
      }
      for (var m = beginMin; m <= 23 * 60 + 30; m += 5) {
        var hm = pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
        if (inQuietWindow(hm, dl)) { continue; }
        var endHm = pad2(Math.floor(Math.min(1439, m + slotDurMin - 1) / 60)) + ':' + pad2(Math.min(1439, m + slotDurMin - 1) % 60);
        if (inQuietWindow(endHm, dl)) { continue; }
        if (overlapsBusyMin(m, m + slotDurMin, busy)) { continue; }
        var cand = new Date(dayBase.getTime());
        cand.setHours(Math.floor(m / 60), m % 60, 0, 0);
        if (cand.getTime() < startMs) { continue; }
        return {
          atMs: cand.getTime(),
          crossDay: dOff > 0,
          reason: dOff > 0 ? '今日已无空档，顺延至次日上午' : '避开课程的下一空档'
        };
      }
    }
    return { atMs: nowMs + 60 * 60000, crossDay: false, reason: '兜底顺延 1 小时' };
  }

  function formatReceiptWhen(atMs, nowMs) {
    var U = AR.Util;
    var dAt = new Date(atMs);
    var dNow = new Date(nowMs);
    var dTom = new Date(nowMs);
    dTom.setDate(dTom.getDate() + 1);
    var hm = pad2(dAt.getHours()) + ':' + pad2(dAt.getMinutes());
    if (U.dateKey(dAt) === U.dateKey(dNow)) { return hm; }
    if (U.dateKey(dAt) === U.dateKey(dTom)) { return '明天 ' + hm; }
    return (dAt.getMonth() + 1) + '/' + dAt.getDate() + ' ' + hm;
  }

  function sendQuietReceipt(title, text) {
    try {
      if (AR.Bridge && AR.Bridge.sendQuietNotification) {
        return AR.Bridge.sendQuietNotification(title, text);
      }
      if (AR.UI && AR.UI.toast) {
        AR.UI.toast(title + (text ? ' · ' + text : ''));
      }
    } catch (e) { }
    return Promise.resolve('noop');
  }

  function parseBusyAiJson(txt) {
    if (!txt) { return null; }
    var s = String(txt).trim();
    var fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence && fence[1]) { s = fence[1].trim(); }
    var obj = null;
    try { obj = JSON.parse(s); } catch (e) {
      var m = s.match(/\{[\s\S]*\}/);
      if (m) { try { obj = JSON.parse(m[0]); } catch (e2) { obj = null; } }
    }
    if (!obj || !obj.at) { return null; }
    var dm = String(obj.at).trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!dm) { return null; }
    var dt = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(dm[4]), Number(dm[5]), 0, 0);
    if (isNaN(dt.getTime())) { return null; }
    return { atMs: dt.getTime(), body: obj.body ? String(obj.body).trim() : '' };
  }

  function formatDateTimeFull(ms) {
    var U = AR.Util;
    var d = new Date(ms);
    return U.dateKey(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function rescheduleBusyWithAI(payload) {
    var U = AR.Util;
    payload = payload || {};
    var nowMs = payload.nowMs ? Number(payload.nowMs) : Date.now();
    var sourceKey = String(payload.sourceKey || payload.id || payload.target || payload.title || 'reminder');
    var title = String(payload.title || 'Allegro 提醒');
    var text = String(payload.text || '');
    var target = String(payload.target || 'view:today');
    var channel = String(payload.channel || payload.kind || 'daily');
    if (channel !== 'urgent' && channel !== 'daily') { channel = 'daily'; }

    var todayK = U.dateKey(new Date(nowMs));
    var cKey = todayK + '|' + sourceKey;
    var counts = loadBusyCounts(nowMs);
    var curCount = Number(counts[cKey] || 0);
    if (curCount >= MAX_BUSY_PER_DAY) {
      skipSource(sourceKey, nowMs, '今日重排已达上限', title);
      removeBusyOverride(sourceKey);
      sync(true, false);
      sendQuietReceipt('今日已达重排上限', '「' + clipTxt(title, 18) + '」已推迟 3 次，今天不再打扰');
      return Promise.resolve({ ok: true, capped: true, count: curCount, sourceKey: sourceKey });
    }

    var dl = dailyCfg();
    var fallback = findNextFreeSlot(nowMs, { urgent: channel === 'urgent', minDelayMin: 30, slotDurMin: 30 });
    var canAi = !!(AR.Vision && typeof AR.Vision.completeText === 'function' && (aiActiveAndReady() || payload._forceAi));

    function commitSlot(atMs, finalBody, usedAi) {
      var nextCount = curCount + 1;
      counts[cKey] = nextCount;
      saveBusyCounts(counts);
      upsertBusyOverride({
        id: 'busy-' + sourceKey + '-' + atMs,
        sourceKey: sourceKey,
        atMs: atMs,
        title: title,
        text: finalBody || text,
        channel: channel,
        target: target,
        updatedAt: nowMs
      });
      sync(true, false);
      var whenStr = formatReceiptWhen(atMs, nowMs);
      sendQuietReceipt('已重新安排提醒', '将在 ' + whenStr + ' 再提醒你：' + clipTxt(title, 20));
      return {
        ok: true,
        usedAi: !!usedAi,
        atMs: atMs,
        when: whenStr,
        count: nextCount,
        sourceKey: sourceKey,
        title: title,
        text: finalBody || text
      };
    }

    if (!canAi) {
      return Promise.resolve(commitSlot(fallback.atMs, text, false));
    }

    var todayDt = new Date(nowMs);
    var tomDt = new Date(nowMs);
    tomDt.setDate(tomDt.getDate() + 1);
    var soulMd = '';
    var ctxMd = '';
    try { soulMd = String(getActiveSoulMd() || '').trim(); } catch (eS) { }
    try { ctxMd = String(getActiveContextMd() || '').trim(); } catch (eC) { }
    var itemDue = resolveItemDue(target, sourceKey);
    var sysLines = [
      '你是 Allegro 的日程重排助手。用户刚刚在通知上点了「现在没空」。',
      '请根据当前时间、剩余课表与定时日程、安静时段、截止时间与重排次数，为这条事项挑选下一个最合适的提醒时间。',
      '规则：',
      '1. 提醒时间必须晚于当前时间至少 15 分钟，且避开上课时段、定时日程和夜间安静时段。',
      '2. 若今天已无合适空档，允许跨天顺延到明天上午；若 channel 为 urgent，尽量安排在今晚安静时段前。',
      '3. 若 item.due 存在，绝不要顺延超过该截止时间。',
      '4. 请参考 busyCountToday（今天第几次点「现在没空」）：第 2/3 次可适当多拉开一些间隔。',
      '5. 只返回严格 JSON：{"at":"YYYY-MM-DD HH:mm","body":"简短正文（贴合写法风格）"}，不要输出多余文字。'
    ];
    if (soulMd) { sysLines.push('', '## 文案风格（soul.md）', soulMd); }
    if (ctxMd) { sysLines.push('', '## 用户作息与偏好（context.md）', ctxMd); }
    var sysPrompt = sysLines.join('\n');
    var itemObj = { title: title, text: text, channel: channel, target: target };
    if (itemDue) { itemObj.due = itemDue; }
    var userObj = {
      now: formatDateTimeFull(nowMs),
      busyCountToday: curCount + 1,
      maxBusyPerDay: MAX_BUSY_PER_DAY,
      item: itemObj,
      quiet: { enabled: dl.quietEnabled !== false, start: dl.quietStart || '23:00', end: dl.quietEnd || '07:30' },
      todayBusy: formatBusyIntervalsForAi(busyIntervalsForDay(todayDt)),
      tomorrowBusy: formatBusyIntervalsForAi(busyIntervalsForDay(tomDt)),
      suggestedFallback: formatDateTimeFull(fallback.atMs)
    };

    var aiPromise = new Promise(function (resolve) {
      var settled = false;
      var tOut = setTimeout(function () {
        if (settled) { return; }
        settled = true;
        resolve(null);
      }, BUSY_AI_TIMEOUT_MS);
      Promise.resolve().then(function () {
        return AR.Vision.completeText(sysPrompt, JSON.stringify(userObj), null, {
          thinkingLevel: 'off',
          temperature: 0.3
        });
      }).then(function (resp) {
        if (settled) { return; }
        settled = true;
        clearTimeout(tOut);
        resolve(parseBusyAiJson(resp));
      }, function () {
        if (settled) { return; }
        settled = true;
        clearTimeout(tOut);
        resolve(null);
      });
    });

    return aiPromise.then(function (parsed) {
      if (parsed && parsed.atMs >= nowMs + BUSY_MIN_LEAD_MS && parsed.atMs <= nowMs + 36 * 3600000
          && !isBlockedTimestamp(parsed.atMs, dl)) {
        return commitSlot(parsed.atMs, parsed.body || text, true);
      }
      return commitSlot(fallback.atMs, text, false);
    });
  }

  function markNotificationDone(payload) {
    payload = payload || {};
    var nowMs = payload.nowMs ? Number(payload.nowMs) : Date.now();
    var target = String(payload.target || '');
    var sourceKey = String(payload.sourceKey || payload.id || '');
    var title = String(payload.title || '');
    var kind = 'generic';
    removeBusyOverride(sourceKey || target);

    var mHw = target.match(/^(?:hw|homework):(.+)$/) || sourceKey.match(/^(?:hw|homework):(.+)$/);
    var mTk = target.match(/^(?:task|tk):(.+)$/) || sourceKey.match(/^(?:task|tk):(.+)$/);
    var mQt = target.match(/^(?:qt|quicktodo):(.+)$/) || sourceKey.match(/^(?:qt|quicktodo):(.+)$/);

    if (mHw && mHw[1] && AR.Store && AR.Store.setTaskDone) {
      kind = 'hw';
      try { AR.Store.setTaskDone(mHw[1], true); } catch (e1) { }
      try { if (AR.UI && AR.UI.refreshHomework) { AR.UI.refreshHomework(); } } catch (e2) { }
    } else if (mTk && mTk[1] && AR.Store && AR.Store.todoAddEntry) {
      kind = 'task';
      try {
        var tRec = AR.Store.todoById ? AR.Store.todoById(mTk[1]) : null;
        if (tRec && (!AR.Store.todoSettled || !AR.Store.todoSettled(tRec, new Date(nowMs)))) {
          var amt = (Number(tRec.swipeTimes) > 0) ? Number(tRec.swipeTimes) : 1;
          AR.Store.todoAddEntry(tRec.id, amt, '', { src: 'notif' });
        }
      } catch (e3) { }
      try { if (AR.UI && AR.UI.refreshTasks) { AR.UI.refreshTasks(); } } catch (e4) { }
    } else if (mQt && mQt[1] && AR.Store && AR.Store.quickTodoToggle) {
      kind = 'qt';
      try { AR.Store.quickTodoToggle(mQt[1], true); } catch (e5) { }
      try { if (AR.UI && AR.UI.renderToday) { AR.UI.renderToday(); } } catch (e6) { }
    } else {
      skipSource(sourceKey || target || title || ('notif-' + nowMs), nowMs, '通知已完成', title);
    }

    sync(true, false);
    try { if (AR.UI && AR.UI.toast) { AR.UI.toast('已标记完成'); } } catch (e7) { }
    return { ok: true, kind: kind, sourceKey: sourceKey, target: target };
  }

  function onNotificationAction(payload) {
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload); } catch (e) { payload = {}; }
    }
    payload = payload || {};
    var act = String(payload.action || '');
    if (act === 'done') { return Promise.resolve(markNotificationDone(payload)); }
    if (act === 'busy') { return rescheduleBusyWithAI(payload); }
    return Promise.resolve({ ok: false, error: 'unknown action' });
  }

  function tickNow(now) {
    if (!anyEnabled()) { return 0; }
    if (!AR.Bridge || !AR.Bridge.notifyNow) { return 0; }
    now = now || Date.now();
    var list = [];
    try { list = effectiveList(new Date(now - 150000)); } catch (e) { return 0; }
    var fired = loadFired();
    var hit = 0;
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || !it.atMs) { continue; }
      if (it.atMs > now || it.atMs < now - 120000) { continue; }
      if (fired[it.id]) { continue; }
      try { AR.Bridge.notifyNow(it.title, it.text); } catch (e) { }
      fired[it.id] = now;
      pushRecentCopy(it.title, it.text);
      hit++;
    }
    if (hit) { saveFired(fired); }
    return hit;
  }

  function usesNativeScheduler() {
    if (!AR.Bridge) { return false; }
    var p = AR.Bridge.platform ? AR.Bridge.platform() : '';
    return !!(AR.Bridge.hasAndroid || p === 'macos');
  }

  function tickWindows(now) {
    if (!AR.Bridge || !AR.Bridge.hasWebView2) { return 0; }
    if (AR.Bridge.platform && AR.Bridge.platform() === 'macos') { return 0; }
    return tickNow(now);
  }

  function ensureTick() {
    if (!AR.Bridge || !AR.Bridge.hasWebView2) { return; }
    if (AR.Bridge.platform && AR.Bridge.platform() === 'macos') { return; }
    if (tickTimer) { return; }
    tickTimer = setInterval(function () {
      try { tickWindows(); } catch (e) { }
    }, 20000);
    try { tickWindows(); } catch (e) { }
  }

  function utf8ByteLen(s) {
    try { return unescape(encodeURIComponent(s)).length; } catch (e) { return s.length * 3; }
  }

  function stripPayloadItem(it) {
    if (!it) { return null; }
    return {
      id: it.id,
      sourceKey: it.sourceKey || it.id || '',
      atMs: it.atMs,
      title: it.title,
      text: it.text || '',
      channel: it.channel || 'class',
      target: it.target || ''
    };
  }

  function javaHashCode(s) {
    var str = String(s || '');
    var h = 0;
    for (var i = 0; i < str.length; i++) {
      h = (((h << 5) - h) + str.charCodeAt(i)) | 0;
    }
    return h;
  }

  function dedupeAlarmIds(arr) {
    var used = {};
    for (var i = 0; i < arr.length; i++) {
      var baseId = String(arr[i].id || ('reminder-' + arr[i].atMs)).trim();
      if (!baseId) { baseId = 'reminder-' + arr[i].atMs; }
      var cand = baseId;
      var h = javaHashCode(cand);
      var suffix = 2;
      while (Object.prototype.hasOwnProperty.call(used, String(h))) {
        cand = baseId + '#' + suffix;
        h = javaHashCode(cand);
        suffix++;
        if (suffix > 100) { break; }
      }
      used[String(h)] = 1;
      arr[i].id = cand;
    }
    return arr;
  }

  function serializePayload(list) {
    var src = Array.isArray(list) ? list : [];
    var arr = [];
    for (var i = 0; i < src.length; i++) {
      var clean = stripPayloadItem(src[i]);
      if (clean) { arr.push(clean); }
    }
    dedupeAlarmIds(arr);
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
    try {
      harvestDeliveredRecentCopy(Date.now());
      var list = effectiveList();
      if (transientTestEntry && transientTestEntry.atMs > Date.now() + 1000) {
        list = list.slice();
        list.push(transientTestEntry);
        list.sort(function (a, b) { return a.atMs - b.atMs; });
      } else {
        transientTestEntry = null;
      }
      var payload = serializePayload(list);
      var p = AR.Bridge.scheduleReminders(payload);
      if (p && p.then) {
        p.then(function (res) {
          lastResult = (res == null ? 'null' : String(res));
          lastResultAt = Date.now();
          if (lastResult === 'ok') {
            var snap = [];
            for (var si = 0; si < list.length && si < 48; si++) {
              snap.push({ id: list[si].id, atMs: list[si].atMs, title: list[si].title, text: list[si].text });
            }
            saveJson(LAST_SCHED_KEY, snap);
          }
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
    if (immediate) { pushNow(explicit); }
    else { timer = setTimeout(function () { timer = null; pushNow(explicit); }, DEBOUNCE_MS); }
    scheduleAiRefreshIfNeeded();
  }

  function scheduleTestAlarm(delayMs) {
    if (!AR.Bridge || !usesNativeScheduler() || !AR.Bridge.scheduleReminders) {
      return Promise.resolve('unsupported');
    }
    var delay = Math.max(5000, Math.min(600000, Number(delayMs) || 10000));
    var testAt = Date.now() + delay;
    transientTestEntry = {
      id: 'test-' + Date.now(),
      atMs: testAt,
      title: 'Allegro 测试闹钟',
      text: Math.round(delay / 1000) + ' 秒前你点过测试',
      channel: 'daily',
      target: 'view:today'
    };
    try {
      var list = effectiveList();
      list = list.slice();
      list.push(transientTestEntry);
      list.sort(function (a, b) { return a.atMs - b.atMs; });
      var payload = serializePayload(list);
      return Promise.resolve(AR.Bridge.scheduleReminders(payload)).then(function (res) {
        var r = (res == null ? 'null' : String(res));
        lastResult = r;
        lastResultAt = Date.now();
        setTimeout(function () {
          if (transientTestEntry && transientTestEntry.atMs <= Date.now()) { transientTestEntry = null; }
        }, delay + 5000);
        return r;
      }, function (err) {
        transientTestEntry = null;
        return 'error: ' + (err && err.message ? err.message : String(err));
      });
    } catch (e) {
      transientTestEntry = null;
      return Promise.resolve('error: ' + (e && e.message ? e.message : String(e)));
    }
  }

  function enable() {
    if (!AR.Bridge || !usesNativeScheduler()) { return; }
    var ask = (AR.Bridge.requestNotificationPermission ? AR.Bridge.requestNotificationPermission() : null);
    if (ask && ask.then) { ask.then(function () { sync(true, true); }, function () { sync(true, true); }); }
    else { sync(true, true); }
  }

  function cancel() {
    saveJson(LAST_SCHED_KEY, []);
    if (!AR.Bridge || !usesNativeScheduler()) { return; }
    try { AR.Bridge.cancelReminders(); } catch (e) { }
  }

  AR.Reminders = {
    PRESET_DOCS: PRESET_DOCS,
    getActiveSoulMd: getActiveSoulMd,
    getActiveContextMd: getActiveContextMd,
    enabled: enabled,
    anyEnabled: anyEnabled,
    leadMinutes: leadMinutes,
    dailyCfg: dailyCfg,
    smartCfg: smartCfg,
    normTimes: normTimes,
    summary: summary,
    taskLine: taskLine,
    build: build,
    effectiveList: effectiveList,
    upcomingImportant: upcomingImportant,
    previewAiContext: previewAiContext,
    refreshAi: refreshAi,
    aiStatus: aiStatus,
    skipSource: skipSource,
    unskipSource: unskipSource,
    skipItem: skipItem,
    unskipItem: unskipItem,
    clearSkipLedger: clearSkipLedger,
    clearLedger: clearLedger,
    preview: function (now) {
      var t = (now == null) ? Date.now() : Number(now);
      var list = effectiveList(new Date(t));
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
    onNotificationAction: onNotificationAction,
    rescheduleBusyWithAI: rescheduleBusyWithAI,
    markNotificationDone: markNotificationDone,
    findNextFreeSlot: findNextFreeSlot,
    MAX_BUSY_PER_DAY: MAX_BUSY_PER_DAY,
    scheduleTestAlarm: scheduleTestAlarm,
    enable: enable,
    cancel: cancel,
    MAX_DAILY_TIMES: MAX_DAILY_TIMES,
    lastResult: function () { return { result: lastResult, at: lastResultAt, size: (function () { try { return effectiveList().length; } catch (e) { return -1; } })() }; },
    tickWindows: tickWindows,
    tickNow: tickNow,
    ensureTick: ensureTick
  };
})();
