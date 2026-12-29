/* ──────────────────────────────────────────────────────────────
   Allegro · 批量添加日程（自动解析）
   支持：动态提示词（注入当天日期与全部现有类型）+ 强容错纯文本/JSON 解析
        + 开发者识图接口选图/粘贴截图 + 批量确认/原地微调/新建类型/整批撤回。
   所有日期/时间选择、下拉、分段滑块、触觉反馈均走应用统一接口。
   严格 ES5（兼容旧 Android WebView）。
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

  var FMT_HEADER = 'Allegro 日程 v1';
  var FMT_SEP = '｜';
  var CUSTOM_TYPE_COLORS = ['#0EA5E9', '#10B981', '#EC4899', '#6366F1', '#F59E0B'];
  var seq = 0;

  function uidLocal(prefix) {
    seq++;
    return prefix + '_' + seq + '_' + Date.now().toString(36);
  }

  function el(html) {
    var d = document.createElement('div');
    d.innerHTML = html.trim();
    return d.firstChild;
  }

  function esc(s) {
    return AR.Util.escapeHtml(s);
  }

  function pad2(n) {
    n = Number(n);
    return n < 10 ? ('0' + n) : String(n);
  }

  function padTime(t) {
    var s = String(t == null ? '' : t).trim().replace('：', ':');
    var m = /^(\d{1,2}):(\d{2})$/.exec(s);
    if (!m) { return s; }
    return pad2(m[1]) + ':' + m[2];
  }

  function formatKB(bytes) {
    if (!bytes) { return '0 KB'; }
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function stripFences(text) {
    var t = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    t = t.replace(/```[^\n]*\n([\s\S]*?)```/g, '$1');
    return t;
  }

  function todayKey() {
    return (AR.Util && AR.Util.dateKey) ? AR.Util.dateKey(new Date()) : '';
  }

  function todayWeekdayLabel() {
    var wd = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    return wd[new Date().getDay()];
  }

  /* ── 动态提示词 ─────────────────────────────────────────── */

  function buildPrompt(userText, hasImages) {
    var types = (AR.Store && AR.Store.typeList) ? AR.Store.typeList() : [];
    var labels = [];
    for (var i = 0; i < types.length; i++) {
      if (types[i] && types[i].label) { labels.push(types[i].label); }
    }
    var refDate = todayKey();
    var cleanText = String(userText == null ? '' : userText).trim();
    var leadLine;
    if (cleanText && hasImages) {
      leadLine = '结合图片和下方文字描述提取全部日程（文字描述可作为补充或修正），整理成下面的纯文本格式，不要表格、不要多余说明。';
    } else if (cleanText && hasImages === false) {
      leadLine = '把下方文字描述中的全部日程整理成下面的纯文本格式，不要表格、不要多余说明。';
    } else {
      leadLine = '把图片或文字中的全部日程整理成下面的纯文本格式，不要表格、不要多余说明。';
    }
    var lines = [
      leadLine,
      '参考日期：' + refDate + '（' + todayWeekdayLabel() + '）（未写年份或写了“明天/后天/这周五/下周三”等相对日期时，严格按参考日期换算成 YYYY-MM-DD）。',
      '多张图或文字若有重复内容请合并去重。',
      '模糊时段（如“明天下午”“下周某天”）没有明确钟点时，时间列留空，可把大致时段写进备注。',
      '可用类型（优先从以下选择；确属独立重要类别可写简短新类型名）：' + labels.join('、'),
      '标记规则：',
      '- 星标：考试、答辩、重要截止/面试/比赛等高优先级事项标「星标」，普通例行事项不标。',
      '- 周表：有明确到场时段（或跨天重要节点）且适合在周课表里查看时间安排的事项标「周表」，纯提醒或零碎截止时间点可不标。',
      '',
      FMT_HEADER,
      '类型' + FMT_SEP + '标题' + FMT_SEP + '日期(YYYY-MM-DD或起~止)' + FMT_SEP + '时间(HH:mm-HH:mm，可空)' + FMT_SEP + '地点' + FMT_SEP + '备注' + FMT_SEP + '标记(可填：星标,周表 / 星标 / 周表 / 无)'
    ];
    if (cleanText) {
      lines.push('');
      lines.push('待解析的文字描述：');
      lines.push(cleanText);
    }
    return lines.join('\n');
  }

  /* ── 格式识别（用于与课表导入页互转提示） ───────────────── */

  function looksLikeCourseText(text) {
    var t = stripFences(text).trim();
    if (!t) { return false; }
    if (/(?:Allegro|AbbeyRoad|Abbey\s*Road)\s*课表/i.test(t)) { return true; }
    if (/Allegro\s*日程/i.test(t)) { return false; }
    if (t.charAt(0) === '[' || t.charAt(0) === '{') {
      try {
        var parsedJ = JSON.parse(t);
        var arrJ = Array.isArray(parsedJ) ? parsedJ : (parsedJ && (parsedJ.courses || parsedJ.rows));
        if (Array.isArray(arrJ) && arrJ.length && typeof arrJ[0] === 'object' && arrJ[0]) {
          var o0 = arrJ[0];
          var hasCourseKeys = (o0.courseName !== undefined || o0.weekday !== undefined || o0.periods !== undefined || o0['课程名'] !== undefined || o0['星期'] !== undefined || o0['节次'] !== undefined);
          var hasEvDate = (o0.date !== undefined || o0['日期'] !== undefined);
          if (hasCourseKeys && !hasEvDate) { return true; }
        }
      } catch (eJ) { }
    }
    var lines = t.split('\n');
    var courseHits = 0;
    var dateHits = 0;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (!l) { continue; }
      if (/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(l)) { dateHits++; }
      if (/[｜|‖│❘]/.test(l) && /(?:周|星期)[一二三四五六日天]/.test(l) && /[｜|‖│❘]\s*\d{1,2}\s*[-~～]\s*\d{1,2}\s*[｜|‖│❘]/.test(l)) {
        courseHits++;
      }
    }
    return courseHits >= 1 && dateHits === 0;
  }

  function looksLikeEventText(text) {
    var t = stripFences(text).trim();
    if (!t) { return false; }
    if (/Allegro\s*日程/i.test(t)) { return true; }
    if (/(?:Allegro|AbbeyRoad|Abbey\s*Road)\s*课表/i.test(t)) { return false; }
    var lines = t.split('\n');
    var hits = 0;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (!l || !/[｜|]/.test(l)) { continue; }
      var parts = l.split(/[｜|]/);
      if (parts.length >= 3 && /\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(l) && !/^(调课|停课|补课|换教室|换时间|加课|变动)$/.test(parts[0].trim())) {
        hits++;
      }
    }
    return hits >= 1;
  }

  /* ── 类型匹配 ───────────────────────────────────────────── */

  function matchType(rawLabel) {
    var s = String(rawLabel == null ? '' : rawLabel).trim();
    if (!s || s === '-' || s === '—' || s === '?') { return { key: 'other', unmatched: '' }; }
    var list = (AR.Store && AR.Store.typeList) ? AR.Store.typeList() : [];
    var i;
    var low = s.toLowerCase();
    for (i = 0; i < list.length; i++) {
      if (list[i].label === s || String(list[i].key || '').toLowerCase() === low) {
        return { key: list[i].key, unmatched: '' };
      }
    }
    if (/考|测验|期中|期末/.test(s)) { return { key: 'exam', unmatched: '' }; }
    if (/讲座|报告|沙龙|分享会/.test(s)) { return { key: 'lecture', unmatched: '' }; }
    if (/活动|比赛|赛事|晚会|调研/.test(s)) { return { key: 'activity', unmatched: '' }; }
    for (i = 0; i < list.length; i++) {
      var lb = String(list[i].label || '');
      if (lb && lb !== '其他' && (s.indexOf(lb) >= 0 || lb.indexOf(s) >= 0)) {
        return { key: list[i].key, unmatched: '' };
      }
    }
    return { key: 'other', unmatched: s };
  }

  /* ── 日期/时间解析（支持跨天与跨年 1 月份智能推断） ────── */

  function resolveYearForMonthDay(month, day) {
    var now = new Date();
    var y = now.getFullYear();
    var cand = new Date(y, month - 1, day);
    var diffDays = (cand.getTime() - now.getTime()) / 86400000;
    if (diffDays < -60) { return y + 1; }
    return y;
  }

  function isValidCalendarDate(y, m, d) {
    if (!(y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) { return false; }
    var dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && (dt.getMonth() + 1) === m && dt.getDate() === d;
  }

  function isValidDateKey(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) { return false; }
    return isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  function isValidTimeHHMM(s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
    if (!m) { return false; }
    var hh = Number(m[1]), mm = Number(m[2]);
    return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59;
  }

  function hasExplicitYear(raw) {
    return /^\d{4}[-/.年]/.test(String(raw == null ? '' : raw).trim().replace(/[（(][^）)]*[)）]/g, '').trim());
  }

  function parseSingleDate(raw, refYear) {
    var s = String(raw == null ? '' : raw).trim().replace(/[（(][^）)]*[)）]/g, '').trim();
    var m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(s);
    if (m) {
      var y4 = Number(m[1]), mo4 = Number(m[2]), d4 = Number(m[3]);
      if (!isValidCalendarDate(y4, mo4, d4)) { return ''; }
      return y4 + '-' + pad2(mo4) + '-' + pad2(d4);
    }
    m = /^(\d{1,2})[-/.月](\d{1,2})日?$/.exec(s);
    if (m) {
      var mo = Number(m[1]), dy = Number(m[2]);
      var yy = refYear || resolveYearForMonthDay(mo, dy);
      if (!isValidCalendarDate(yy, mo, dy)) { return ''; }
      return yy + '-' + pad2(mo) + '-' + pad2(dy);
    }
    return '';
  }

  function parseDateRange(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s || s === '-' || s === '—' || s === '?') { return { date: '', endDate: '' }; }
    var m = /^(.+?)\s*(?:[~～至到]|—|--|–|\s+-\s+)\s*(.+)$/.exec(s);
    if (m) {
      var d1 = parseSingleDate(m[1], null);
      var y1 = d1 ? Number(d1.slice(0, 4)) : null;
      var d2 = parseSingleDate(m[2], y1);
      if (d1 && d2 && d2 < d1 && y1 && !hasExplicitYear(m[2])) {
        d2 = parseSingleDate(m[2], y1 + 1);
      }
      if (d1 && d2 && d2 > d1) { return { date: d1, endDate: d2 }; }
      if (d1) { return { date: d1, endDate: '' }; }
    }
    return { date: parseSingleDate(s, null), endDate: '' };
  }

  function parseTimeRange(raw) {
    var s = String(raw == null ? '' : raw).trim().replace(/：/g, ':');
    if (!s || s === '-' || s === '—' || s === '?' || /全天/.test(s)) { return { start: '', end: '' }; }
    var tm = /(\d{1,2}:\d{2})\s*[-–~～至到]\s*(\d{1,2}:\d{2})/.exec(s);
    if (tm) { return { start: padTime(tm[1]), end: padTime(tm[2]) }; }
    var t1 = /(\d{1,2}:\d{2})/.exec(s);
    if (t1) { return { start: padTime(t1[1]), end: '' }; }
    return { start: '', end: '' };
  }

  function cleanCell(v) {
    var s = String(v == null ? '' : v).trim().replace(/\*\*/g, '').replace(/`/g, '').trim();
    if (s === '-' || s === '—' || s === '–' || s === '?' || s === '？' || s.toLowerCase() === 'null' || s.toLowerCase() === 'none') {
      return '';
    }
    return s;
  }

  function dupKeyOf(ev) {
    return [String(ev.date || '').trim(), padTime(ev.start || ''), String(ev.title || '').trim()].join('|');
  }

  function existingEventIndex() {
    var dupMap = {};
    var byDate = {};
    var all = [];
    var list = (AR.Store && AR.Store.get) ? ((AR.Store.get() || {}).events || []) : [];
    for (var i = 0; i < list.length; i++) {
      var ev = list[i];
      if (!ev || ev.deletedAt || ev.archived) { continue; }
      dupMap[dupKeyOf(ev)] = true;
      all.push(ev);
      var dk = ev.date || '';
      if (dk) {
        if (!byDate[dk]) { byDate[dk] = []; }
        byDate[dk].push(ev);
      }
    }
    return { dupMap: dupMap, byDate: byDate, all: all };
  }

  function toMin(hhmm) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
    if (!m) { return -1; }
    var hh = Number(m[1]), mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) { return -1; }
    return hh * 60 + mm;
  }

  function dateRangesOverlap(aStart, aEnd, bStart, bEnd) {
    var ae = aEnd || aStart;
    var be = bEnd || bStart;
    if (!aStart || !bStart) { return false; }
    return aStart <= be && bStart <= ae;
  }

  function hasTimeOverlap(it, byDate, allEvents) {
    if (!it.date || !it.start) { return false; }
    var arr = Array.isArray(allEvents) ? allEvents : (byDate[it.date] || []);
    if (!arr.length) { return false; }
    var a1 = toMin(it.start);
    var a2 = it.end ? toMin(it.end) : (a1 + 60);
    if (a1 < 0) { return false; }
    for (var i = 0; i < arr.length; i++) {
      var ev = arr[i];
      if (!ev || !ev.start || dupKeyOf(ev) === dupKeyOf(it)) { continue; }
      if (!dateRangesOverlap(it.date, it.endDate, ev.date, ev.endDate)) { continue; }
      var b1 = toMin(ev.start);
      var b2 = ev.end ? toMin(ev.end) : (b1 + 60);
      if (b1 >= 0 && a1 < b2 && b1 < a2) { return true; }
    }
    return false;
  }

  function validateItem(it) {
    if (!String(it.title || '').trim()) { return '标题不能为空'; }
    if (!isValidDateKey(it.date)) { return '日期无效或格式需为 YYYY-MM-DD'; }
    if (it.endDate && !isValidDateKey(it.endDate)) { return '结束日期无效或格式不对'; }
    if (it.endDate && it.endDate < it.date) { return '结束日期不能早于开始日期'; }
    if (it.start && !isValidTimeHHMM(it.start)) { return '开始时间格式需为 HH:mm'; }
    if (it.end && !isValidTimeHHMM(it.end)) { return '结束时间格式需为 HH:mm'; }
    var sameDay = !it.endDate || it.endDate === it.date;
    if (sameDay && !it.start && it.end) { return '填了结束时间，请同时填开始时间'; }
    if (sameDay && it.start && it.end && toMin(it.start) >= toMin(it.end)) { return '结束时间要晚于开始时间'; }
    return '';
  }

  function parseBoolLike(v) {
    if (v === true || v === 1) { return true; }
    if (v === false || v === 0) { return false; }
    if (v === null || v === undefined) { return null; }
    var s = String(v).trim().toLowerCase();
    if (!s) { return null; }
    if (s === 'true' || s === '1' || s === 'yes' || s === 'y' || s === 'on' || s === '是') { return true; }
    if (s === 'false' || s === '0' || s === 'no' || s === 'n' || s === 'off' || s === '否' || s === '无') { return false; }
    return null;
  }

  var FLAG_NONE_RE = /^(无|否|没有|均无|都不|不需要|不标|不标记|none|null|false|-|—|–|\/)$/i;
  var FLAG_STAR_POS = { '★': 1, '☆': 1, '⭐': 1, '星标': 1, '仅星标': 1, '加星': 1, '标星': 1, '重要': 1, 'star': 1, 'starred': 1, 'important': 1 };
  var FLAG_STAR_NEG = { '不星标': 1, '无星标': 1, '非星标': 1, '不加星': 1, '不重要': 1, 'nostar': 1, 'no-star': 1 };
  var FLAG_SHOW_POS = { '周表': 1, '仅周表': 1, '上周表': 1, '仅上周表': 1, '显示在周表': 1, '显示周表': 1, '进周表': 1, '入周表': 1, '课表': 1, 'timetable': 1, 'week': 1, 'showon': 1 };
  var FLAG_SHOW_NEG = { '不上周表': 1, '不显示在周表': 1, '不显示周表': 1, '不进周表': 1, '不显示': 1, '非周表': 1, '无周表': 1, 'notimetable': 1, 'no-timetable': 1, 'hide': 1 };

  function matchSingleFlagToken(tok) {
    var low = String(tok || '').toLowerCase();
    if (FLAG_STAR_POS[tok] || FLAG_STAR_POS[low]) { return { k: 'star', v: true }; }
    if (FLAG_STAR_NEG[tok] || FLAG_STAR_NEG[low]) { return { k: 'star', v: false }; }
    if (FLAG_SHOW_POS[tok] || FLAG_SHOW_POS[low]) { return { k: 'showOn', v: true }; }
    if (FLAG_SHOW_NEG[tok] || FLAG_SHOW_NEG[low]) { return { k: 'showOn', v: false }; }
    if (tok === '星标周表' || tok === '周表星标') { return { k: 'both', v: true }; }
    return null;
  }

  function parseFlagCell(raw) {
    var s = String(raw == null ? '' : raw).replace(/\*\*/g, '').replace(/`/g, '').trim();
    if (!s) { return { matched: false, star: null, showOn: null }; }
    if (FLAG_NONE_RE.test(s)) { return { matched: true, star: false, showOn: false }; }
    var tokens = s.split(/[,，、;；/+|\s]+/);
    var hit = 0;
    var star = null;
    var showOn = null;
    for (var i = 0; i < tokens.length; i++) {
      var tok = String(tokens[i] || '').trim();
      if (!tok) { continue; }
      var m = matchSingleFlagToken(tok);
      if (!m) { return { matched: false, star: null, showOn: null }; }
      hit++;
      if (m.k === 'star') { star = m.v; }
      else if (m.k === 'showOn') { showOn = m.v; }
      else if (m.k === 'both') { star = true; showOn = true; }
    }
    if (!hit) { return { matched: false, star: null, showOn: null }; }
    if (star === null) { star = false; }
    if (showOn === null) { showOn = false; }
    return { matched: true, star: star, showOn: showOn };
  }

  function makeItem(raw, idx) {
    var mt = matchType(raw.type);
    var dr = parseDateRange(raw.dateRaw || raw.date || '');
    var startY = dr.date ? Number(dr.date.slice(0, 4)) : null;
    var endDate = dr.endDate;
    if (raw.endDate) {
      var parsedEnd = parseSingleDate(raw.endDate, startY);
      if (parsedEnd && dr.date && parsedEnd < dr.date && startY && !hasExplicitYear(raw.endDate)) {
        parsedEnd = parseSingleDate(raw.endDate, startY + 1);
      }
      endDate = parsedEnd || '';
    }
    var tr;
    if (raw.start !== undefined && raw.start !== '') {
      var rawStartStr = String(raw.start);
      if ((!raw.end || raw.end === '') && /[-–~～至到]/.test(rawStartStr)) {
        tr = parseTimeRange(rawStartStr);
      } else {
        tr = { start: padTime(rawStartStr), end: padTime(raw.end || '') };
      }
    } else {
      tr = parseTimeRange(raw.timeRaw || '');
    }
    var defStar = (mt.key === 'exam');
    var defShow = !!tr.start;
    var star = defStar;
    var showOn = defShow;
    var aiJudged = false;
    if (raw.flagsRaw !== undefined) {
      var pf = parseFlagCell(raw.flagsRaw);
      if (pf.matched) {
        star = pf.star;
        showOn = pf.showOn;
        aiJudged = true;
      }
    }
    var starBool = parseBoolLike(raw.star);
    if (starBool !== null) { star = starBool; aiJudged = true; }
    var showBool = parseBoolLike(raw.showOn);
    if (showBool !== null) { showOn = showBool; aiJudged = true; }
    var it = {
      id: uidLocal('evimp'),
      checked: true,
      type: mt.key,
      unmatchedType: mt.unmatched,
      title: cleanCell(raw.title),
      date: dr.date || cleanCell(raw.dateRaw || raw.date || ''),
      endDate: (endDate && dr.date && endDate > dr.date) ? endDate : '',
      start: tr.start,
      end: tr.end,
      place: cleanCell(raw.place),
      note: cleanCell(raw.note),
      star: star,
      showOn: showOn,
      aiStar: star,
      aiShowOn: showOn,
      aiJudged: aiJudged,
      isDup: false,
      hasConflict: false,
      error: ''
    };
    it.isDup = !!idx.dupMap[dupKeyOf(it)];
    if (it.isDup) { it.checked = false; }
    it.hasConflict = !it.isDup && hasTimeOverlap(it, idx.byDate, idx.all);
    it.error = validateItem(it);
    return it;
  }

  function markBatchDupes(list) {
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      if (!it || !it.date || !it.title) { continue; }
      var dk = dupKeyOf(it);
      if (seen[dk]) {
        it.isDup = true;
        it.checked = false;
        it.hasConflict = false;
      } else {
        seen[dk] = true;
      }
    }
    return list;
  }

  function tryJsonEvents(text, idx) {
    var t = String(text || '').trim();
    if (t.charAt(0) !== '[' && t.charAt(0) !== '{') { return null; }
    var data;
    try { data = JSON.parse(t); } catch (e) { return null; }
    var arr = null;
    if (Object.prototype.toString.call(data) === '[object Array]') { arr = data; }
    else if (data && Object.prototype.toString.call(data.events) === '[object Array]') { arr = data.events; }
    else if (data && Object.prototype.toString.call(data.items) === '[object Array]') { arr = data.items; }
    if (!arr || !arr.length) { return null; }
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var o = arr[i];
      if (!o || typeof o !== 'object') { continue; }
      var rawStar = o.star !== undefined ? o.star
        : (o.starred !== undefined ? o.starred
          : (o.important !== undefined ? o.important : o['星标']));
      var rawShow = o.showOn !== undefined ? o.showOn
        : (o.showOnTimetable !== undefined ? o.showOnTimetable
          : (o.timetable !== undefined ? o.timetable
            : (o.week !== undefined ? o.week : o['周表'])));
      var rawFlags = o.flags !== undefined ? o.flags
        : (o.tags !== undefined ? o.tags : o['标记']);
      if (Object.prototype.toString.call(rawFlags) === '[object Array]') {
        rawFlags = rawFlags.join(',');
      }
      out.push(makeItem({
        type: o.type || o['类型'] || '',
        title: o.title || o.name || o['标题'] || '',
        dateRaw: o.date || o['日期'] || '',
        endDate: o.endDate || o.end_date || o['结束日期'] || '',
        start: o.start || o.startTime || '',
        end: o.end || o.endTime || '',
        timeRaw: o.time || o['时间'] || '',
        place: o.place || o.location || o['地点'] || '',
        note: o.note || o.remark || o['备注'] || '',
        star: rawStar,
        showOn: rawShow,
        flagsRaw: rawFlags
      }, idx));
    }
    return out.length ? out : null;
  }

  function parse(text) {
    var cleaned = stripFences(text);
    if (!cleaned.trim()) { return { isCourse: false, items: [], droppedCount: 0 }; }
    if (looksLikeCourseText(cleaned)) { return { isCourse: true, items: [], droppedCount: 0 }; }

    var idx = existingEventIndex();
    var jsonItems = tryJsonEvents(cleaned, idx);
    if (jsonItems) { return { isCourse: false, items: markBatchDupes(jsonItems), droppedCount: 0 }; }

    var lines = cleaned.split('\n');
    var out = [];
    var dropped = 0;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].trim();
      if (!l || /^Allegro\s*日程/i.test(l) || /^#/.test(l)) { continue; }
      if (!/[｜|‖│❘]/.test(l)) { continue; }
      var startsWithSep = /^[｜|‖│❘]/.test(l);
      var endsWithSep = /[｜|‖│❘]$/.test(l);
      var parts = l.split(/[｜|‖│❘]/);
      for (var p = 0; p < parts.length; p++) { parts[p] = String(parts[p] || '').trim(); }
      if (startsWithSep && parts.length) {
        parts.shift();
        if (endsWithSep && parts.length) { parts.pop(); }
      }
      if (parts.join('').replace(/[-:—–=\s]/g, '') === '') { continue; }
      if (parts.length < 3) { dropped++; continue; }
      if (/^(类型|类别)$/.test(parts[0]) && /^(标题|名称|事件)$/.test(parts[1])) { continue; }

      var noteText = '';
      var flagsRaw;
      if (parts.length === 7) {
        if (parts[6] === '' || parseFlagCell(parts[6]).matched) {
          noteText = parts[5] || '';
          flagsRaw = parts[6];
        } else {
          noteText = parts.slice(5).join(' ');
        }
      } else if (parts.length > 7) {
        var lastIdx = parts.length - 1;
        while (lastIdx > 5 && !parts[lastIdx]) { lastIdx--; }
        if (lastIdx > 5 && parseFlagCell(parts[lastIdx]).matched) {
          noteText = parts.slice(5, lastIdx).join(' ');
          flagsRaw = parts[lastIdx];
        } else {
          noteText = parts.slice(5).join(' ');
        }
      } else {
        noteText = parts[5] || '';
      }

      out.push(makeItem({
        type: parts[0],
        title: parts[1],
        dateRaw: parts[2],
        timeRaw: parts[3] || '',
        place: parts[4] || '',
        note: noteText,
        flagsRaw: flagsRaw
      }, idx));
    }
    return { isCourse: false, items: markBatchDupes(out), droppedCount: dropped };
  }

  /* ── 弹窗内嵌「自动解析」面板 ──────────────────────────── */

  function createPane(opts) {
    opts = opts || {};
    var root = el('<div class="evimp-root"></div>');
    var visionOn = !!(AR.Vision && AR.Vision.isEnabled && AR.Vision.isEnabled());
    var subMode = visionOn ? 'vision' : 'paste';
    var pasteStep = opts.initialText ? 'paste' : 'prompt';
    var items = [];
    var expandedId = null;
    var rawExpanded = true;
    var rawText = String(opts.initialText || '');
    var courseWarnDismissed = false;
    var uploadedImages = [];
    var nlText = '';
    var recognizing = false;
    var recognizingAppend = false;
    var statusText = '';
    var statusIsErr = false;
    var disposed = false;
    var droppedCount = 0;

    function notifyFooter() {
      if (typeof opts.onFooterChange !== 'function') { return; }
      var checked = 0, errCnt = 0;
      for (var i = 0; i < items.length; i++) {
        if (items[i].checked) {
          checked++;
          if (items[i].error) { errCnt++; }
        }
      }
      var label = '添加 ' + checked + ' 条';
      if (checked > 0 && errCnt > 0) { label = '有 ' + errCnt + ' 条待修正'; }
      opts.onFooterChange({
        label: label,
        disabled: (checked === 0 || errCnt > 0 || recognizing),
        count: checked,
        errors: errCnt
      });
    }

    function createCustomType(label) {
      var name = String(label || '').trim();
      if (!name) { return null; }
      var list = AR.Store.typeList ? AR.Store.typeList() : [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].label === name) { return list[i]; }
      }
      var hex = CUSTOM_TYPE_COLORS[list.length % CUSTOM_TYPE_COLORS.length];
      var rec = AR.Store.typeUpsert({ label: name, hex: hex });
      if (typeof opts.onTypesChanged === 'function') { opts.onTypesChanged(); }
      return rec;
    }

    function refreshDupAndConflict(it) {
      var idx = existingEventIndex();
      var dk = dupKeyOf(it);
      var dupBatch = false;
      for (var bi = 0; bi < items.length; bi++) {
        var oth = items[bi];
        if (!oth || oth.id === it.id || !oth.date || !oth.title) { continue; }
        if (dupKeyOf(oth) === dk) { dupBatch = true; break; }
      }
      it.isDup = !!idx.dupMap[dk] || dupBatch;
      it.hasConflict = !it.isDup && hasTimeOverlap(it, idx.byDate, idx.all);
      it.error = validateItem(it);
    }

    function applyParsedText(text, autoCollapse) {
      rawText = String(text || '');
      var res = parse(rawText);
      droppedCount = res.droppedCount || 0;
      if (res.isCourse) {
        items = [];
        courseWarnDismissed = false;
        expandedId = null;
        return res;
      }
      courseWarnDismissed = true;
      items = res.items;
      expandedId = null;
      for (var i = 0; i < items.length; i++) {
        if (items[i].error) { expandedId = items[i].id; break; }
      }
      if (items.length && autoCollapse) { rawExpanded = false; }
      return res;
    }

    function addFiles(fileList) {
      if (!AR.Vision || !AR.Vision.prepareImage) { return; }
      var files = [];
      for (var i = 0; i < fileList.length; i++) {
        if (fileList[i] && /^image\//.test(fileList[i].type)) { files.push(fileList[i]); }
      }
      if (!files.length) { return; }
      statusText = '正在读取图片…';
      statusIsErr = false;
      render();
      var jobs = [];
      for (var j = 0; j < files.length; j++) { jobs.push(AR.Vision.prepareImage(files[j])); }
      Promise.all(jobs).then(function (results) {
        if (disposed) { return; }
        uploadedImages = uploadedImages.concat(results);
        statusText = '';
        statusIsErr = false;
        render();
      }, function (err) {
        if (disposed) { return; }
        statusText = (err && err.message) ? err.message : '图片读取失败';
        statusIsErr = true;
        render();
      });
    }

    function runRecognize(appendMode) {
      if (recognizing) { return; }
      var cleanNl = String(nlText || '').trim();
      var hasImg = uploadedImages.length > 0;
      if (!cleanNl && !hasImg) { AR.UI.toast('请先输入日程描述或选择图片'); return; }
      if (!AR.Vision || !AR.Vision.isConfigured()) {
        AR.UI.toast('请先在「设置 → 开发者模式 → AI 接口」填好 API Key 和模型');
        return;
      }
      var isAppend = !!appendMode && items.length > 0;
      recognizing = true;
      recognizingAppend = isAppend;
      if (hasImg && cleanNl) { statusText = '正在解析图片与文字…'; }
      else if (hasImg) { statusText = '正在识别图片内容…'; }
      else { statusText = '正在解析文字内容…'; }
      statusIsErr = false;
      render();
      var prompt = buildPrompt(cleanNl, hasImg);
      AR.Vision.recognize(uploadedImages, prompt).then(function (txt) {
        if (disposed) { return; }
        recognizing = false;
        recognizingAppend = false;
        statusText = '';
        statusIsErr = false;
        if (isAppend) {
          var appRes = parse(txt);
          droppedCount = appRes.droppedCount || 0;
          if (appRes.isCourse) {
            rawText = String(txt || '');
            items = [];
            courseWarnDismissed = false;
            expandedId = null;
            subMode = 'paste';
            pasteStep = 'paste';
          } else if (!appRes.items.length) {
            AR.UI.toast('本次未解析出新日程');
          } else {
            var existingPreview = {};
            var ei;
            for (ei = 0; ei < items.length; ei++) {
              existingPreview[dupKeyOf(items[ei])] = true;
            }
            var firstErrId = expandedId;
            for (ei = 0; ei < appRes.items.length; ei++) {
              var cand = appRes.items[ei];
              var dk = dupKeyOf(cand);
              if (existingPreview[dk]) {
                cand.isDup = true;
                cand.checked = false;
              } else {
                existingPreview[dk] = true;
              }
              if (!firstErrId && cand.error) { firstErrId = cand.id; }
            }
            items = items.concat(appRes.items);
            rawText = rawText ? (rawText + '\n' + String(txt || '')) : String(txt || '');
            expandedId = firstErrId;
            AR.Bridge.haptic('medium', root);
            AR.UI.toast('已追加 ' + appRes.items.length + ' 条日程');
          }
        } else {
          var res = applyParsedText(txt, true);
          if (res.isCourse) {
            subMode = 'paste';
            pasteStep = 'paste';
          } else if (!res.items.length) {
            subMode = 'paste';
            pasteStep = 'paste';
            rawExpanded = true;
            AR.UI.toast('未解析出有效日程，可查看原文微调');
          } else {
            AR.Bridge.haptic('medium', root);
          }
        }
        render();
      }, function (err) {
        if (disposed) { return; }
        recognizing = false;
        recognizingAppend = false;
        statusText = (err && err.message) ? err.message : '识别失败';
        statusIsErr = true;
        render();
      });
    }

    function onPaste(ev) {
      if (!visionOn || subMode !== 'vision') { return; }
      if (opts.isActive && !opts.isActive()) { return; }
      var cd = ev.clipboardData;
      if (!cd || !cd.items) { return; }
      var imgs = [];
      for (var i = 0; i < cd.items.length; i++) {
        if (cd.items[i].type && cd.items[i].type.indexOf('image/') === 0) {
          var f = cd.items[i].getAsFile();
          if (f) { imgs.push(f); }
        }
      }
      if (imgs.length) {
        ev.preventDefault();
        addFiles(imgs);
      }
    }
    window.addEventListener('paste', onPaste);

    function renderVisionBlock(container) {
      var cfg = AR.Vision.getConfig();
      var pr = AR.Vision.presetById(cfg.presetId);
      var hasPreview = items.length > 0;
      var canRun = !recognizing && (!!String(nlText || '').trim() || uploadedImages.length > 0);
      var wrap = el('<div class="evimp-vision"></div>');
      var nlBox = el('<div class="evimp-nl-box">'
        + '<div class="evimp-nl-head">'
        + '<span class="muted">' + esc(pr.name) + ' · ' + esc(cfg.model || '未填模型') + '</span>'
        + '<button class="chip-btn" type="button" data-act="clrNl"' + (String(nlText || '').trim() ? '' : ' hidden') + '>清空</button>'
        + '</div>'
        + '<textarea class="input evimp-nl-ta" rows="3" placeholder="输入日程描述或粘贴群通知，例如「明天下午3点教三201开组会，下周五高数期中」；也可以选图或直接粘贴/拖入截图"></textarea>'
        + '<input class="evimp-file" type="file" accept="image/*" multiple hidden>'
        + '<div class="evimp-vision-acts">'
        + '<button class="btn" type="button" data-act="pick">选择图片</button>'
        + '<div class="evimp-vision-run-grp">'
        + (hasPreview
          ? '<button class="btn" type="button" data-act="runAppend"' + (canRun ? '' : ' disabled') + '>' + (recognizing && recognizingAppend ? '解析中…' : '追加解析') + '</button>'
            + '<button class="btn primary" type="button" data-act="run"' + (canRun ? '' : ' disabled') + '>' + (recognizing && !recognizingAppend ? '解析中…' : '重新解析') + '</button>'
          : '<button class="btn primary" type="button" data-act="run"' + (canRun ? '' : ' disabled') + '>' + (recognizing ? '解析中…' : '开始解析') + '</button>')
        + '</div>'
        + '</div>'
        + '</div>');

      var nlTa = nlBox.querySelector('.evimp-nl-ta');
      var clrNlBtn = nlBox.querySelector('[data-act="clrNl"]');
      var fileInp = nlBox.querySelector('.evimp-file');
      var runBtn = nlBox.querySelector('[data-act="run"]');
      var runAppendBtn = nlBox.querySelector('[data-act="runAppend"]');
      nlTa.value = nlText;

      function syncRunBtns() {
        var hasText = !!String(nlText || '').trim();
        var allow = !recognizing && (hasText || uploadedImages.length > 0);
        if (clrNlBtn) { clrNlBtn.hidden = !hasText; }
        if (runBtn) { runBtn.disabled = !allow; }
        if (runAppendBtn) { runAppendBtn.disabled = !allow; }
      }

      nlTa.addEventListener('input', function () {
        nlText = nlTa.value;
        syncRunBtns();
      });
      if (clrNlBtn) {
        clrNlBtn.addEventListener('click', function () {
          nlText = '';
          nlTa.value = '';
          syncRunBtns();
          AR.Bridge.haptic('light', clrNlBtn);
          try { nlTa.focus(); } catch (eF) { }
        });
      }
      nlBox.querySelector('[data-act="pick"]').addEventListener('click', function () {
        AR.Bridge.haptic('light', false);
        fileInp.click();
      });
      fileInp.addEventListener('change', function (e) {
        if (e.target.files && e.target.files.length) { addFiles(e.target.files); }
        e.target.value = '';
      });
      if (runBtn) {
        runBtn.addEventListener('click', function () { runRecognize(false); });
      }
      if (runAppendBtn) {
        runAppendBtn.addEventListener('click', function () { runRecognize(true); });
      }

      wrap.addEventListener('dragover', function (e) { e.preventDefault(); nlBox.classList.add('is-over'); });
      wrap.addEventListener('dragleave', function (e) {
        if (e.target === wrap || !wrap.contains(e.relatedTarget)) { nlBox.classList.remove('is-over'); }
      });
      wrap.addEventListener('drop', function (e) {
        e.preventDefault();
        nlBox.classList.remove('is-over');
        if (e.dataTransfer && e.dataTransfer.files) { addFiles(e.dataTransfer.files); }
      });
      wrap.appendChild(nlBox);

      if (uploadedImages.length) {
        var total = 0, compCnt = 0;
        for (var i = 0; i < uploadedImages.length; i++) {
          total += uploadedImages[i].compBytes || 0;
          if (uploadedImages[i].compressed) { compCnt++; }
        }
        var sumRow = el('<div class="evimp-img-sum">'
          + '<span class="muted">已选 ' + uploadedImages.length + ' 张 · 共 ' + formatKB(total)
          + (compCnt ? ('（' + compCnt + ' 张已轻压）') : '（原图直传）') + '</span>'
          + '<button class="chip-btn" type="button" data-act="clrImg">清空图片</button>'
          + '</div>');
        sumRow.querySelector('[data-act="clrImg"]').addEventListener('click', function () {
          uploadedImages = [];
          render();
        });
        wrap.appendChild(sumRow);

        var grid = el('<div class="evimp-thumbs"></div>');
        for (var k = 0; k < uploadedImages.length; k++) {
          (function (idxImg) {
            var im = uploadedImages[idxImg];
            var meta = im.compressed
              ? ('超限轻压 · ' + formatKB(im.origBytes) + ' → ' + formatKB(im.compBytes))
              : ('原图 · ' + im.origW + '×' + im.origH + ' · ' + formatKB(im.origBytes));
            var tile = el('<div class="evimp-thumb">'
              + '<img alt="" src="' + im.dataUrl + '">'
              + '<div class="evimp-thumb-meta"><div class="evimp-thumb-name">' + esc(im.name) + '</div>'
              + '<div class="muted">' + esc(meta) + '</div></div>'
              + '<button class="evimp-thumb-rm" type="button" aria-label="移出图片">✕</button>'
              + '</div>');
            tile.querySelector('.evimp-thumb-rm').addEventListener('click', function () {
              uploadedImages.splice(idxImg, 1);
              render();
            });
            grid.appendChild(tile);
          })(k);
        }
        wrap.appendChild(grid);
      }

      if (statusText) {
        wrap.appendChild(el('<div class="issue ' + (statusIsErr ? 'error' : 'info') + '"><span class="msg">' + esc(statusText) + '</span></div>'));
      }

      var linkRow = el('<div class="evimp-link-row">'
        + '<button class="evimp-text-link" type="button">改用提示词粘贴 ›</button>'
        + '</div>');
      linkRow.querySelector('button').addEventListener('click', function () {
        subMode = 'paste';
        pasteStep = items.length ? 'paste' : 'prompt';
        AR.Bridge.haptic('light', false);
        render();
      });
      wrap.appendChild(linkRow);
      container.appendChild(wrap);
    }

    function renderPasteFlow(container) {
      var wrap = el('<div class="evimp-paste-flow"></div>');
      if (visionOn) {
        var backRow = el('<div class="evimp-back-row">'
          + '<button class="evimp-text-link" type="button">‹ 返回智能解析</button>'
          + '</div>');
        backRow.querySelector('button').addEventListener('click', function () {
          subMode = 'vision';
          AR.Bridge.haptic('light', false);
          render();
        });
        wrap.appendChild(backRow);
      }

      var seg = el('<div class="segmented evimp-step-seg">'
        + '<button class="seg seg-step' + (pasteStep === 'prompt' ? ' active' : '') + '" data-step="prompt" type="button"><b>1</b> 提示词</button>'
        + '<button class="seg seg-step' + (pasteStep === 'paste' ? ' active' : '') + '" data-step="paste" type="button"><b>2</b> 粘贴文本</button>'
        + '</div>');
      var stepBtns = seg.querySelectorAll('[data-step]');
      var stepBodyHost = el('<div class="evimp-step-host"></div>');

      function switchPasteStep(nextStep, fromBtn) {
        pasteStep = nextStep;
        for (var i = 0; i < stepBtns.length; i++) {
          stepBtns[i].classList.toggle('active', stepBtns[i].getAttribute('data-step') === pasteStep);
        }
        if (AR.UI && AR.UI.syncSegPill) {
          try { AR.UI.syncSegPill(seg, true); } catch (e) { }
        }
        paintStepBody();
        renderPreviewInto(previewHost);
        notifyFooter();
        if (fromBtn) { AR.Bridge.haptic('light', fromBtn); }
      }

      function paintStepBody() {
        stepBodyHost.innerHTML = '';
        if (pasteStep === 'prompt') {
          var pText = buildPrompt();
          var types = AR.Store.typeList ? AR.Store.typeList() : [];
          var step1 = el('<div class="evimp-step-body">'
            + '<ol class="steps">'
            + '<li>点下面的「复制提示词」（已带上今天日期和你当前的日程类型）。</li>'
            + '<li>打开外部对话工具，粘贴提示词并附上截图或文字描述发送。</li>'
            + '<li>复制回复文本，回到「2 粘贴文本」检查后加入。</li>'
            + '</ol>'
            + '<div class="evimp-type-box">'
            + '<div class="evimp-type-box-head"><span>已写入的类型</span><span class="muted">参考日期 ' + esc(todayKey()) + '</span></div>'
            + '<div class="evimp-type-chips"></div>'
            + '</div>'
            + '<div class="row gap" style="margin-top:10px">'
            + '<button class="btn primary" type="button" data-act="copyPrompt">复制提示词</button>'
            + '<button class="btn" type="button" data-act="sharePrompt">分享到其他应用</button>'
            + '</div>'
            + '<details class="fold"><summary>预览提示词内容</summary><pre class="code"></pre></details>'
            + '</div>');
          var cHost = step1.querySelector('.evimp-type-chips');
          for (var ti = 0; ti < types.length; ti++) {
            var tp = types[ti];
            cHost.appendChild(el('<span class="evimp-type-pill"><i style="background:' + esc(AR.Util.cssColor(tp.hex)) + '"></i>' + esc(tp.label) + '</span>'));
          }
          step1.querySelector('pre.code').textContent = pText;
          step1.querySelector('[data-act="copyPrompt"]').addEventListener('click', function () {
            AR.Bridge.copy(pText);
            AR.Bridge.haptic('medium', false);
            switchPasteStep('paste', null);
            AR.UI.toast('已复制提示词，请粘贴结果');
          });
          step1.querySelector('[data-act="sharePrompt"]').addEventListener('click', function () {
            AR.Bridge.haptic('light', false);
            AR.Bridge.share('Allegro 日程整理提示词', pText);
          });
          stepBodyHost.appendChild(step1);
        } else {
          var step2 = el('<div class="evimp-step-body"></div>');
          var hasItems = items.length > 0;
          var collapsed = hasItems && !rawExpanded;
          if (collapsed) {
            var bar = el('<div class="evimp-raw-bar">'
              + '<span class="muted">已解析 ' + items.length + ' 条日程（原文已收起）</span>'
              + '<div class="row gap">'
              + '<button class="chip-btn" type="button" data-act="editRaw">编辑原文</button>'
              + '<button class="chip-btn" type="button" data-act="clrRaw">清空</button>'
              + '</div></div>');
            bar.querySelector('[data-act="editRaw"]').addEventListener('click', function () {
              rawExpanded = true;
              paintStepBody();
            });
            bar.querySelector('[data-act="clrRaw"]').addEventListener('click', function () {
              rawText = ''; items = []; droppedCount = 0; expandedId = null; rawExpanded = true; courseWarnDismissed = false;
              paintStepBody();
              renderPreviewInto(previewHost);
              notifyFooter();
            });
            step2.appendChild(bar);
          } else {
            var ta = el('<textarea class="input code-area evimp-ta" rows="6" placeholder="Allegro 日程 v1&#10;考试｜高等数学期末｜2027-01-11｜09:00-11:00｜北区2号教学楼205｜李娟｜星标,周表"></textarea>');
            ta.value = rawText;
            var taStale = false;
            var topAct = el('<div class="evimp-ta-head">'
              + '<span class="muted">粘贴纯文本结果（一行一条，｜分隔）</span>'
              + '<div class="row gap">'
              + (hasItems ? '<button class="chip-btn" type="button" data-act="hideRaw">收起</button>' : '')
              + '<button class="chip-btn" type="button" data-act="clrRaw">清空</button>'
              + '</div></div>');
            if (hasItems) {
              topAct.querySelector('[data-act="hideRaw"]').addEventListener('click', function () {
                taStale = true;
                rawExpanded = false;
                paintStepBody();
              });
            }
            topAct.querySelector('[data-act="clrRaw"]').addEventListener('click', function () {
              taStale = true;
              rawText = ''; items = []; droppedCount = 0; expandedId = null; rawExpanded = true; courseWarnDismissed = false;
              paintStepBody();
              renderPreviewInto(previewHost);
              notifyFooter();
            });
            var liveParse = AR.Util.debounce(function () {
              if (disposed || taStale || (ta.isConnected === false)) { return; }
              applyParsedText(ta.value, false);
              rawExpanded = true;
              renderPreviewInto(previewHost);
              notifyFooter();
              renderCourseBanner(courseHost);
            }, 260);
            ta.addEventListener('input', liveParse);
            step2.appendChild(topAct);
            step2.appendChild(ta);
          }
          var courseHost = el('<div></div>');
          renderCourseBanner(courseHost);
          step2.appendChild(courseHost);
          stepBodyHost.appendChild(step2);
        }
      }

      for (var sb = 0; sb < stepBtns.length; sb++) {
        stepBtns[sb].addEventListener('click', function (e) {
          var nextStep = e.currentTarget.getAttribute('data-step');
          if (nextStep === pasteStep) { return; }
          switchPasteStep(nextStep, e.currentTarget);
        });
      }

      paintStepBody();
      wrap.appendChild(seg);
      wrap.appendChild(stepBodyHost);
      container.appendChild(wrap);
      if (AR.UI && AR.UI.syncSegPill) {
        setTimeout(function () { try { AR.UI.syncSegPill(seg, true); } catch (e) { } }, 0);
      }
    }

    function renderCourseBanner(host) {
      host.innerHTML = '';
      if (!looksLikeCourseText(rawText) || courseWarnDismissed) { return; }
      var b = el('<div class="issue info evimp-course-warn">'
        + '<span class="msg">这段看起来像课表文本，要转去「导入课表」吗？</span>'
        + '<div class="row gap">'
        + '<button class="chip-btn active" type="button" data-act="jumpCourse">去导入课表</button>'
        + '<button class="chip-btn" type="button" data-act="dismissCourse">留在这里</button>'
        + '</div></div>');
      b.querySelector('[data-act="jumpCourse"]').addEventListener('click', function () {
        var jumpText = rawText;
        if (typeof opts.onJumpCourse === 'function') { opts.onJumpCourse(jumpText); }
        else {
          AR.UI.closeModal();
          AR.UI.show('import');
          setTimeout(function () {
            var tab = document.querySelector('[data-tab="md"]');
            if (tab) { tab.click(); }
            var inp = document.getElementById('mdInput');
            if (inp) {
              inp.value = jumpText;
              var ev = document.createEvent('Event');
              ev.initEvent('input', true, true);
              inp.dispatchEvent(ev);
            }
          }, 120);
        }
      });
      b.querySelector('[data-act="dismissCourse"]').addEventListener('click', function () {
        courseWarnDismissed = true;
        host.innerHTML = '';
      });
      host.appendChild(b);
    }

    function icoSvg(name) {
      if (AR.UI && AR.UI.svgIcon) { return AR.UI.svgIcon(name); }
      return '';
    }

    var ICON_ANIM_CLS = ['pin-anim-in', 'pin-anim-out', 'star-anim-in', 'star-anim-out', 'tag-anim-pop'];

    function playIconAnim(btn, cls) {
      if (!btn || !btn.classList) { return; }
      for (var i = 0; i < ICON_ANIM_CLS.length; i++) {
        btn.classList.remove(ICON_ANIM_CLS[i]);
      }
      if (btn.__icoAnimTimer) {
        clearTimeout(btn.__icoAnimTimer);
        btn.__icoAnimTimer = null;
      }
      void btn.offsetWidth;
      btn.classList.add(cls);
      var done = false;
      function cleanup() {
        if (done) { return; }
        done = true;
        if (btn.__icoAnimTimer) {
          clearTimeout(btn.__icoAnimTimer);
          btn.__icoAnimTimer = null;
        }
        btn.removeEventListener('animationend', cleanup);
        btn.classList.remove(cls);
      }
      btn.addEventListener('animationend', cleanup);
      btn.__icoAnimTimer = setTimeout(cleanup, 380);
    }

    function mountTagIco(trig) {
      if (!trig || trig.querySelector('.ar-ico')) { return; }
      var html = icoSvg('tag');
      if (!html) { return; }
      var ico = el(html);
      if (ico) { trig.insertBefore(ico, trig.firstChild); }
    }

    var previewHost = null;
    var batchOpen = false;
    var cardCtrls = {};

    function computeStats() {
      var checked = 0, dupCnt = 0, errCnt = 0;
      for (var i = 0; i < items.length; i++) {
        if (items[i].isDup) { dupCnt++; }
        if (items[i].checked) {
          checked++;
          if (items[i].error) { errCnt++; }
        }
      }
      return { total: items.length, checked: checked, dupCnt: dupCnt, errCnt: errCnt };
    }

    function selectedItems() {
      var out = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].checked) { out.push(items[i]); }
      }
      return out;
    }

    function formatCardSub(it) {
      var dateStr = it.endDate ? (it.date + ' ~ ' + it.endDate) : (it.date || '缺日期');
      var timeStr = it.start ? (it.end ? (it.start + '-' + it.end) : it.start) : '全天';
      var parts = [dateStr, timeStr];
      if (it.place) { parts.push(it.place); }
      return parts.join(' · ');
    }

    function renderPreviewInto(host) {
      if (!host) { return; }
      host.innerHTML = '';
      cardCtrls = {};
      var isVision = visionOn && subMode === 'vision';
      if (!items.length || (!isVision && pasteStep !== 'paste')) { return; }

      var sec = el('<div class="evimp-preview"></div>');

      var sumBar = el('<div class="evimp-sum-bar">'
        + '<label class="evimp-sel-all">'
        + '<input class="evimp-chk" type="checkbox" data-act="toggleAll">'
        + '<span class="evimp-sel-label">全选 0/0</span>'
        + '</label>'
        + '<button class="tk-exp-btn' + (batchOpen ? ' open' : '') + '" type="button" data-act="toggleBatch">'
        + '<em>批量</em><i>›</i></button>'
        + '</div>');

      var batchInner = el('<div class="evimp-batch-drawer">'
        + '<span class="pick-slot evimp-batch-type" data-slot="batchType"></span>'
        + '<button class="evimp-qbtn is-star-btn" type="button" data-act="bStar" aria-pressed="false">'
        + icoSvg('star') + '<em data-qtxt="star">星标日程 0/0</em>'
        + '</button>'
        + '<button class="evimp-qbtn is-show-btn" type="button" data-act="bShow" aria-pressed="false">'
        + icoSvg('pin') + '<em data-qtxt="show">显示在周表 0/0</em>'
        + '</button>'
        + '<button class="evimp-qbtn is-ghost-btn" type="button" data-act="bResetAi" hidden>按 AI 建议</button>'
        + '</div>');
      var batchAcc = (AR.UI && AR.UI.wrapAccordion) ? AR.UI.wrapAccordion(batchInner, batchOpen) : batchInner;

      var statusLine = el('<div class="evimp-sum-note" hidden></div>');

      var allChk = sumBar.querySelector('[data-act="toggleAll"]');
      var allLbl = sumBar.querySelector('.evimp-sel-label');
      var batchBtn = sumBar.querySelector('[data-act="toggleBatch"]');
      var bStarBtn = batchInner.querySelector('[data-act="bStar"]');
      var bShowBtn = batchInner.querySelector('[data-act="bShow"]');
      var bStarTxt = batchInner.querySelector('[data-qtxt="star"]');
      var bShowTxt = batchInner.querySelector('[data-qtxt="show"]');
      var bResetBtn = batchInner.querySelector('[data-act="bResetAi"]');

      function syncSummaryUI() {
        var st = computeStats();
        allChk.checked = (st.total > 0 && st.checked === st.total);
        allChk.indeterminate = (st.checked > 0 && st.checked < st.total);
        allLbl.textContent = '全选 ' + st.checked + '/' + st.total;

        var notes = [];
        if (st.dupCnt) { notes.push(st.dupCnt + ' 条已存在或重复，已取消勾选'); }
        if (st.errCnt) { notes.push(st.errCnt + ' 条待修正'); }
        if (droppedCount) { notes.push('已跳过 ' + droppedCount + ' 行格式不完整的文本'); }
        statusLine.hidden = !notes.length;
        statusLine.textContent = notes.join(' · ');
        statusLine.classList.toggle('is-err', st.errCnt > 0);

        var sel = selectedItems();
        var n = sel.length;
        var starCnt = 0;
        var showCnt = 0;
        var dirtyAi = false;
        var hasAi = false;
        for (var k = 0; k < n; k++) {
          if (sel[k].star) { starCnt++; }
          if (sel[k].showOn) { showCnt++; }
          if (sel[k].aiJudged) { hasAi = true; }
          if (sel[k].star !== sel[k].aiStar || sel[k].showOn !== sel[k].aiShowOn) {
            dirtyAi = true;
          }
        }

        bStarTxt.textContent = '星标日程 ' + starCnt + '/' + n;
        bShowTxt.textContent = '显示在周表 ' + showCnt + '/' + n;
        bStarBtn.disabled = (n === 0);
        bShowBtn.disabled = (n === 0);

        var starAll = (n > 0 && starCnt === n);
        var starPart = (starCnt > 0 && starCnt < n);
        bStarBtn.classList.toggle('is-on', starAll);
        bStarBtn.classList.toggle('is-part', starPart);
        bStarBtn.setAttribute('aria-pressed', starAll ? 'true' : 'false');

        var showAll = (n > 0 && showCnt === n);
        var showPart = (showCnt > 0 && showCnt < n);
        bShowBtn.classList.toggle('is-on', showAll);
        bShowBtn.classList.toggle('is-part', showPart);
        bShowBtn.setAttribute('aria-pressed', showAll ? 'true' : 'false');

        bResetBtn.hidden = !dirtyAi;
        if (dirtyAi) {
          bResetBtn.textContent = hasAi ? '按 AI 建议' : '恢复默认';
        }
      }

      allChk.addEventListener('change', function () {
        var nextOn = !!allChk.checked;
        for (var k = 0; k < items.length; k++) {
          items[k].checked = nextOn;
          if (cardCtrls[items[k].id]) { cardCtrls[items[k].id].syncHead(); }
        }
        syncSummaryUI();
        notifyFooter();
        AR.Bridge.haptic('light', allChk);
      });

      batchBtn.addEventListener('click', function () {
        batchOpen = !batchOpen;
        batchBtn.classList.toggle('open', batchOpen);
        if (AR.UI && AR.UI.animateAccordion) {
          AR.UI.animateAccordion(batchAcc, batchOpen, { reveal: true });
        } else {
          batchAcc.hidden = !batchOpen;
        }
        AR.Bridge.haptic('light', batchBtn);
      });

      var types = AR.Store.typeList ? AR.Store.typeList() : [];
      var bOpts = [{ v: '', t: '改类型' }];
      for (var ti = 0; ti < types.length; ti++) {
        bOpts.push({ v: types[ti].key, t: types[ti].label });
      }
      var bSlot = batchInner.querySelector('[data-slot="batchType"]');
      var bTrig = null;
      if (AR.UI && AR.UI.pickerTrigger) {
        bTrig = AR.UI.pickerTrigger({
          value: '', options: bOpts, title: '改类型', placeholder: '改类型', cls: 'input-sm',
          onPick: function (v) {
            if (!v) { return; }
            var changedUnmatched = false;
            for (var k = 0; k < items.length; k++) {
              if (items[k].checked) {
                if (items[k].unmatchedType) { changedUnmatched = true; }
                items[k].type = v;
                items[k].unmatchedType = '';
                if (cardCtrls[items[k].id]) { cardCtrls[items[k].id].syncHead(); cardCtrls[items[k].id].syncEditorTypes(); }
              }
            }
            if (AR.UI.setPickerValue) { AR.UI.setPickerValue(bTrig, '', true); }
            mountTagIco(bTrig);
            if (changedUnmatched) {
              renderPreviewInto(host);
            } else {
              syncSummaryUI();
              playIconAnim(bTrig, 'tag-anim-pop');
            }
            notifyFooter();
            AR.Bridge.haptic('light', bTrig);
          }
        });
        mountTagIco(bTrig);
        bSlot.appendChild(bTrig);
      }

      bShowBtn.addEventListener('click', function () {
        var sel = selectedItems();
        if (!sel.length) { return; }
        var allOn = true;
        for (var k = 0; k < sel.length; k++) { if (!sel[k].showOn) { allOn = false; break; } }
        var nextOn = !allOn;
        for (k = 0; k < sel.length; k++) {
          var prev = !!sel[k].showOn;
          sel[k].showOn = nextOn;
          if (cardCtrls[sel[k].id]) {
            cardCtrls[sel[k].id].syncHead();
            if (prev !== nextOn) { cardCtrls[sel[k].id].animPin(nextOn); }
          }
        }
        syncSummaryUI();
        playIconAnim(bShowBtn, nextOn ? 'pin-anim-in' : 'pin-anim-out');
        AR.Bridge.haptic('light', bShowBtn);
      });

      bStarBtn.addEventListener('click', function () {
        var sel = selectedItems();
        if (!sel.length) { return; }
        var allOn = true;
        for (var k = 0; k < sel.length; k++) { if (!sel[k].star) { allOn = false; break; } }
        var nextOn = !allOn;
        for (k = 0; k < sel.length; k++) {
          var prev = !!sel[k].star;
          sel[k].star = nextOn;
          if (cardCtrls[sel[k].id]) {
            cardCtrls[sel[k].id].syncHead();
            if (prev !== nextOn) { cardCtrls[sel[k].id].animStar(nextOn); }
          }
        }
        syncSummaryUI();
        playIconAnim(bStarBtn, nextOn ? 'star-anim-in' : 'star-anim-out');
        AR.Bridge.haptic('light', bStarBtn);
      });

      bResetBtn.addEventListener('click', function () {
        var sel = selectedItems();
        if (!sel.length) { return; }
        var starChanged = false, showChanged = false;
        var nextStarAny = false, nextShowAny = false;
        for (var k = 0; k < sel.length; k++) {
          var pStar = !!sel[k].star;
          var pShow = !!sel[k].showOn;
          var nStar = !!sel[k].aiStar;
          var nShow = !!sel[k].aiShowOn;
          sel[k].star = nStar;
          sel[k].showOn = nShow;
          if (cardCtrls[sel[k].id]) {
            cardCtrls[sel[k].id].syncHead();
            if (pStar !== nStar) { cardCtrls[sel[k].id].animStar(nStar); starChanged = true; if (nStar) { nextStarAny = true; } }
            if (pShow !== nShow) { cardCtrls[sel[k].id].animPin(nShow); showChanged = true; if (nShow) { nextShowAny = true; } }
          }
        }
        syncSummaryUI();
        if (starChanged) { playIconAnim(bStarBtn, nextStarAny ? 'star-anim-in' : 'star-anim-out'); }
        if (showChanged) { playIconAnim(bShowBtn, nextShowAny ? 'pin-anim-in' : 'pin-anim-out'); }
        AR.Bridge.haptic('light', bResetBtn);
      });

      sec.appendChild(sumBar);
      sec.appendChild(batchAcc);
      sec.appendChild(statusLine);

      var listEl = el('<div class="evimp-list"></div>');
      for (var r = 0; r < items.length; r++) {
        listEl.appendChild(buildCard(items[r], host, syncSummaryUI));
      }
      sec.appendChild(listEl);
      host.appendChild(sec);
      syncSummaryUI();
    }

    function buildCard(it, host, syncSummaryUI) {
      var isExp = (expandedId === it.id);
      var card = el('<div class="evimp-card"></div>');

      var head = el('<div class="evimp-card-head">'
        + '<input class="evimp-chk" type="checkbox" aria-label="选中此条">'
        + '<span class="cm-tag evimp-type-tag"></span>'
        + '<div class="evimp-card-main">'
        + '<div class="evimp-card-top">'
        + '<span class="evimp-card-title"></span>'
        + '<span class="evimp-flag-txt" data-flag-txt="dup" hidden>已存在</span>'
        + '<span class="evimp-flag-txt is-warn" data-flag-txt="conflict" hidden>撞时间</span>'
        + '</div>'
        + '<div class="evimp-card-sub"></div>'
        + '<div class="evimp-card-note" hidden></div>'
        + '<div class="evimp-card-foot">'
        + '<div class="evimp-quick-flags">'
        + '<button class="evimp-qbtn is-star-btn" type="button" data-qflag="star" aria-pressed="false">'
        + icoSvg('star') + '<em>星标日程</em>'
        + '</button>'
        + '<button class="evimp-qbtn is-show-btn" type="button" data-qflag="showOn" aria-pressed="false">'
        + icoSvg('pin') + '<em>显示在周表</em>'
        + '</button>'
        + '</div>'
        + '<button class="tk-exp-btn' + (isExp ? ' open' : '') + '" type="button"><em>编辑</em><i>›</i></button>'
        + '</div>'
        + '</div>'
        + '</div>');

      var chk = head.querySelector('.evimp-chk');
      var typeTag = head.querySelector('.evimp-type-tag');
      var titleEl = head.querySelector('.evimp-card-title');
      var dupEl = head.querySelector('[data-flag-txt="dup"]');
      var confEl = head.querySelector('[data-flag-txt="conflict"]');
      var subEl = head.querySelector('.evimp-card-sub');
      var noteEl = head.querySelector('.evimp-card-note');
      var qStarBtn = head.querySelector('[data-qflag="star"]');
      var qShowBtn = head.querySelector('[data-qflag="showOn"]');
      var expBtn = head.querySelector('.tk-exp-btn');

      var umNode = null;
      var editorBuilt = false;
      var editorBody = el('<div class="evimp-card-body"></div>');
      var acc = (AR.UI && AR.UI.wrapAccordion) ? AR.UI.wrapAccordion(editorBody, isExp) : editorBody;
      var editorTypeBtns = [];
      var errEl = null;

      function syncHead() {
        var tp = AR.Store.eventType(it.type);
        chk.checked = !!it.checked;
        typeTag.style.background = AR.Util.cssColor(tp.hex);
        typeTag.textContent = tp.mark || (tp.label ? tp.label.charAt(0) : '事');
        titleEl.textContent = it.title || '未命名日程';
        dupEl.hidden = !it.isDup;
        confEl.hidden = !it.hasConflict;
        subEl.textContent = formatCardSub(it);
        if (it.note) {
          noteEl.textContent = it.note;
          noteEl.hidden = false;
        } else {
          noteEl.hidden = true;
        }
        qStarBtn.classList.toggle('is-on', !!it.star);
        qStarBtn.setAttribute('aria-pressed', it.star ? 'true' : 'false');
        qShowBtn.classList.toggle('is-on', !!it.showOn);
        qShowBtn.setAttribute('aria-pressed', it.showOn ? 'true' : 'false');
        card.classList.toggle('is-off', !it.checked);
        card.classList.toggle('is-star', !!it.star);
        card.classList.toggle('is-err', !!it.error);
        card.classList.toggle('is-open', expandedId === it.id && !it.error);
        if (errEl) {
          errEl.textContent = it.error || '';
          errEl.hidden = !it.error;
        }
        if (umNode) { umNode.hidden = !it.unmatchedType; }
      }

      function animStar(on) {
        playIconAnim(qStarBtn, on ? 'star-anim-in' : 'star-anim-out');
      }

      function animPin(on) {
        playIconAnim(qShowBtn, on ? 'pin-anim-in' : 'pin-anim-out');
      }

      function syncEditorTypes() {
        for (var i = 0; i < editorTypeBtns.length; i++) {
          var tb = editorTypeBtns[i];
          var on = (it.type === tb.key);
          tb.el.classList.toggle('active', on);
          tb.el.style.borderColor = on ? AR.Util.cssColor(tb.hex) : '';
          tb.el.style.color = on ? AR.Util.cssColor(tb.hex) : '';
        }
      }

      function ensureEditorBuilt() {
        if (editorBuilt) { return; }
        editorBuilt = true;
        var dId = uidLocal('d');
        var edId = uidLocal('ed');
        editorBody.innerHTML = ''
          + '<div class="evimp-err-msg"' + (it.error ? '' : ' hidden') + '>' + esc(it.error || '') + '</div>'
          + '<div class="field"><label class="field-label">标题</label>'
          + '<input class="input input-sm" data-f="title" value="' + esc(it.title) + '"></div>'
          + '<div class="row gap" style="align-items:flex-end">'
          + '<div class="field" style="flex:1 1 0;margin:0"><label class="field-label">开始日期</label>'
          + '<input class="input input-sm" id="' + dId + '" type="date" data-f="date" data-dt-range-peer="' + edId + '" data-dt-range-side="start" value="' + esc(it.date) + '"></div>'
          + '<div class="field" style="flex:1 1 0;margin:0"><label class="field-label">结束日期</label>'
          + '<input class="input input-sm" id="' + edId + '" type="date" data-f="endDate" data-dt-range-peer="' + dId + '" data-dt-range-side="end" data-dt-clear="1" data-dt-placeholder="同开始日" value="' + esc(it.endDate) + '"></div>'
          + '</div>'
          + '<div class="field" style="margin-top:8px"><label class="field-label">时间</label>'
          + '<div class="row"><input class="input input-sm" type="time" data-f="start" data-dt-clear="1" data-dt-placeholder="开始" style="flex:1 1 0" value="' + esc(it.start) + '">'
          + '<span class="muted edit-sep">到</span>'
          + '<input class="input input-sm" type="time" data-f="end" data-dt-clear="1" data-dt-placeholder="结束" style="flex:1 1 0" value="' + esc(it.end) + '"></div></div>'
          + '<div class="field"><label class="field-label">地点</label>'
          + '<input class="input input-sm" data-f="place" value="' + esc(it.place) + '"></div>'
          + '<div class="field"><label class="field-label">类型</label><div class="row gap evimp-ed-types" style="flex-wrap:wrap"></div></div>'
          + '<div class="field" style="margin-bottom:0"><label class="field-label">备注</label>'
          + '<input class="input input-sm" data-f="note" value="' + esc(it.note) + '"></div>'
          + '<div class="evimp-ed-acts">'
          + '<button class="chip-btn danger" type="button" data-act="rm">移出此条</button>'
          + '</div>';

        errEl = editorBody.querySelector('.evimp-err-msg');

        var tHost = editorBody.querySelector('.evimp-ed-types');
        var tList = AR.Store.typeList ? AR.Store.typeList() : [];
        editorTypeBtns = [];
        for (var ti = 0; ti < tList.length; ti++) {
          (function (t) {
            var btn = el('<button class="chip-btn" type="button">' + esc(t.label) + '</button>');
            btn.addEventListener('click', function () {
              var hadUm = !!it.unmatchedType;
              it.type = t.key;
              it.unmatchedType = '';
              AR.Bridge.haptic('light', btn);
              syncEditorTypes();
              syncHead();
              if (hadUm && umNode) { umNode.hidden = true; }
            });
            tHost.appendChild(btn);
            editorTypeBtns.push({ key: t.key, hex: t.hex, el: btn });
          })(tList[ti]);
        }
        syncEditorTypes();

        var fields = editorBody.querySelectorAll('[data-f]');
        for (var fi = 0; fi < fields.length; fi++) {
          fields[fi].addEventListener('change', function (e) {
            var fk = e.currentTarget.getAttribute('data-f');
            it[fk] = String(e.currentTarget.value || '').trim();
            if (fk === 'start' || fk === 'end') { it[fk] = padTime(it[fk]); }
            refreshDupAndConflict(it);
            syncHead();
            syncSummaryUI();
            notifyFooter();
          });
        }
        editorBody.querySelector('[data-act="rm"]').addEventListener('click', function () {
          var next = [];
          for (var k = 0; k < items.length; k++) { if (items[k].id !== it.id) { next.push(items[k]); } }
          items = next;
          if (expandedId === it.id) { expandedId = null; }
          AR.Bridge.haptic('warn', false);
          renderPreviewInto(host);
          notifyFooter();
        });

        if (AR.Pickers && AR.Pickers.enhance) {
          try { AR.Pickers.enhance(editorBody); } catch (eP) { }
        }
      }

      function setOpen(open) {
        if (open) { ensureEditorBuilt(); }
        expBtn.classList.toggle('open', open);
        card.classList.toggle('is-open', open && !it.error);
        if (AR.UI && AR.UI.animateAccordion) {
          AR.UI.animateAccordion(acc, open, { reveal: true });
        } else {
          acc.hidden = !open;
        }
      }

      function toggleCard() {
        var nextOpen = (expandedId !== it.id);
        var prevId = expandedId;
        if (prevId && prevId !== it.id && cardCtrls[prevId]) {
          expandedId = null;
          cardCtrls[prevId].setOpen(false);
        }
        expandedId = nextOpen ? it.id : null;
        setOpen(nextOpen);
        AR.Bridge.haptic('light', expBtn);
      }

      chk.addEventListener('change', function (e) {
        it.checked = !!e.target.checked;
        AR.Bridge.haptic('light', chk);
        syncHead();
        syncSummaryUI();
        notifyFooter();
      });
      qStarBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        it.star = !it.star;
        AR.Bridge.haptic('light', qStarBtn);
        syncHead();
        animStar(it.star);
        syncSummaryUI();
      });
      qShowBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        it.showOn = !it.showOn;
        AR.Bridge.haptic('light', qShowBtn);
        syncHead();
        animPin(it.showOn);
        syncSummaryUI();
      });
      head.addEventListener('click', function (e) {
        if (e.target === chk) { return; }
        toggleCard();
      });

      card.appendChild(head);

      if (it.unmatchedType) {
        umNode = el('<div class="evimp-unmatched">'
          + '<span>「' + esc(it.unmatchedType) + '」不在现有类型中，暂归为「其他」</span>'
          + '<button class="chip-btn" type="button">＋ 新建「' + esc(it.unmatchedType) + '」并应用</button>'
          + '</div>');
        umNode.querySelector('button').addEventListener('click', function (e) {
          e.stopPropagation();
          var targetLabel = it.unmatchedType;
          var rec = createCustomType(targetLabel);
          if (!rec) { return; }
          for (var k = 0; k < items.length; k++) {
            if (items[k].unmatchedType === targetLabel) {
              items[k].type = rec.key;
              items[k].unmatchedType = '';
            }
          }
          AR.Bridge.haptic('medium', false);
          AR.UI.toast('已新建类型「' + rec.label + '」');
          render();
        });
        card.appendChild(umNode);
      }

      if (isExp) { ensureEditorBuilt(); }
      card.appendChild(acc);

      cardCtrls[it.id] = {
        syncHead: syncHead,
        syncEditorTypes: syncEditorTypes,
        animStar: animStar,
        animPin: animPin,
        setOpen: setOpen
      };
      syncHead();
      return card;
    }

    function render() {
      visionOn = !!(AR.Vision && AR.Vision.isEnabled && AR.Vision.isEnabled());
      if (!visionOn && subMode === 'vision') { subMode = 'paste'; }
      root.innerHTML = '';
      if (visionOn && subMode === 'vision') {
        renderVisionBlock(root);
      } else {
        renderPasteFlow(root);
      }
      previewHost = el('<div></div>');
      renderPreviewInto(previewHost);
      root.appendChild(previewHost);
      notifyFooter();
    }

    function commit(closeFn) {
      var chosen = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].checked && !items[i].error) { chosen.push(items[i]); }
      }
      if (!chosen.length) { AR.UI.toast('请先勾选要添加的日程'); return; }
      var addedIds = [];
      var targetSemId = (opts.semesterId != null)
        ? String(opts.semesterId || '')
        : ((AR.Store.currentSemester && AR.Store.currentSemester() && AR.Store.currentSemester().id) || '');
      var commitOk = true;
      var runCommit = function () {
        for (var k = 0; k < chosen.length; k++) {
          var c = chosen[k];
          var saved = AR.Store.saveEvent({
            title: c.title,
            type: c.type || 'other',
            date: c.date,
            endDate: (c.endDate && c.endDate > c.date) ? c.endDate : '',
            start: c.start || '',
            end: c.end || '',
            place: c.place || '',
            note: c.note || '',
            star: !!c.star,
            showOnTimetable: !!c.showOn,
            semesterId: targetSemId
          });
          if (saved && saved.id) { addedIds.push(saved.id); }
        }
      };
      try {
        if (AR.Store && AR.Store.batch) {
          AR.Store.batch({
            category: 'event',
            scopeTag: '日程·批量导入',
            title: '批量添加 ' + chosen.length + ' 条日程',
            summary: chosen[0] ? (chosen[0].title + (chosen.length > 1 ? ' 等' : '')) : ''
          }, runCommit);
        } else {
          runCommit();
        }
      } catch (eCommit) {
        commitOk = false;
        AR.UI.toast('添加日程失败：' + ((eCommit && eCommit.message) || '存储异常'));
      }
      if (!commitOk) { return; }
      AR.Bridge.haptic('medium', false);
      if (typeof closeFn === 'function') { closeFn(); }
      if (AR.UI && AR.UI.afterEventChange) { AR.UI.afterEventChange(); }
      if (AR.UI && AR.UI.toastUndo) {
        AR.UI.toastUndo('已添加 ' + addedIds.length + ' 条日程', '撤销', function () {
          var runUndo = function () {
            for (var u = 0; u < addedIds.length; u++) { AR.Store.removeEvent(addedIds[u]); }
          };
          if (AR.Store && AR.Store.batch) {
            AR.Store.batch({
              category: 'event',
              scopeTag: '日程·撤销导入',
              title: '撤销批量添加 ' + addedIds.length + ' 条日程',
              summary: '移除刚导入的日程'
            }, runUndo);
          } else {
            runUndo();
          }
          if (AR.UI.afterEventChange) { AR.UI.afterEventChange(); }
          AR.UI.toast('已撤销 ' + addedIds.length + ' 条日程');
        }, 6000);
      } else {
        AR.UI.toast('已添加 ' + addedIds.length + ' 条日程');
      }
      if (typeof opts.onCommitted === 'function') { opts.onCommitted(addedIds); }
    }

    function cleanup() {
      disposed = true;
      window.removeEventListener('paste', onPaste);
    }

    if (opts.initialText) {
      applyParsedText(opts.initialText, true);
      subMode = 'paste';
      pasteStep = 'paste';
    }
    render();

    return {
      el: root,
      commit: commit,
      cleanup: cleanup,
      syncFooter: notifyFooter,
      refresh: render
    };
  }

  AR.EventImport = {
    FMT_HEADER: FMT_HEADER,
    buildPrompt: buildPrompt,
    parse: parse,
    looksLikeCourseText: looksLikeCourseText,
    looksLikeEventText: looksLikeEventText,
    createPane: createPane
  };
})();
