/* ──────────────────────────────────────────────────────────────
   Allegro · 固定 Markdown（MD-1）解析器
   规范见规划文档 §9：容错优先 + 逐条错误提示 + 冲突检测 + 连堂课合并
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

  var U = null; // 延迟取 AR.Util（core.js 先加载）

  var SECTION_ALIAS = {
    semester: ['学期', '学期信息', '基本信息'],
    periods: ['节次表', '节次', '时间表', '作息', '作息时间'],
    courses: ['课程', '课程表', '授课', '上课安排', '课'],
    overrides: ['调课与停课', '调课', '调整', '停课补课', '变更', '调课停课']
  };

  var FIELD_ALIAS = {
    courseName: ['课程名', '课程', '课名', '科目', '名称', 'course'],
    teachers: ['老师', '教师', '授课教师', '任课教师', 'teacher'],
    place: ['地点', '教室', '上课地点', '场地', 'location', 'room'],
    weekday: ['星期', '周几', '星期几', 'weekday'],
    periods: ['节次', '节', '时间', '时段', 'period'],
    weeks: ['周次', '周数', '周', 'weeks'],
    parity: ['单双周', '周类型', '奇偶周', 'parity'],
    note: ['备注', '说明', 'note'],
    semName: ['学期名称', '名称'],
    semStart: ['开始日期', '开学日期', '起始日期', '日期'],
    semWeeks: ['总周数', '周数', '周次'],
    periodIndex: ['节次', '节', '序号'],
    periodStart: ['开始时间', '开始', '起始'],
    periodEnd: ['结束时间', '结束', '截止'],
    ovCourse: ['课程名', '课程'],
    ovDate: ['日期', '时间'],
    ovType: ['类型', '变动类型'],
    ovWeekday: ['新星期', '星期'],
    ovPeriods: ['新节次', '节次'],
    ovPlace: ['新地点', '地点'],
    ovReason: ['原因/备注', '原因', '备注']
  };

  /**
   * 每个区块只允许匹配自己那组字段。
   * 否则「课程名 / 日期 / 节次」这类同名列会在错误的分组里被抢先匹配，
   * 导致「调课与停课」表整表解析不出内容。
   */
  var KIND_FIELDS = {
    semester: ['semName', 'semStart', 'semWeeks'],
    periods: ['periodIndex', 'periodStart', 'periodEnd'],
    courses: ['courseName', 'teachers', 'place', 'weekday', 'periods', 'weeks', 'parity', 'note'],
    overrides: ['ovCourse', 'ovDate', 'ovType', 'ovWeekday', 'ovPeriods', 'ovPlace', 'ovReason']
  };

  var WEEKDAY_MAP = {
    '周一': 1, '星期一': 1, '礼拜一': 1, '周1': 1, '一': 1, 'mon': 1, 'monday': 1, '1': 1,
    '周二': 2, '星期二': 2, '礼拜二': 2, '周2': 2, '二': 2, 'tue': 2, 'tuesday': 2, '2': 2,
    '周三': 3, '星期三': 3, '礼拜三': 3, '周3': 3, '三': 3, 'wed': 3, 'wednesday': 3, '3': 3,
    '周四': 4, '星期四': 4, '礼拜四': 4, '周4': 4, '四': 4, 'thu': 4, 'thursday': 4, '4': 4,
    '周五': 5, '星期五': 5, '礼拜五': 5, '周5': 5, '五': 5, 'fri': 5, 'friday': 5, '5': 5,
    '周六': 6, '星期六': 6, '礼拜六': 6, '周6': 6, '六': 6, 'sat': 6, 'saturday': 6, '6': 6,
    '周日': 7, '周天': 7, '星期日': 7, '星期天': 7, '礼拜日': 7, '礼拜天': 7, '周7': 7, '日': 7, '天': 7,
    'sun': 7, 'sunday': 7, '7': 7
  };

  var TYPE_MAP = {
    '调课': 'move', '换时间': 'time', '换教室': 'room', '停课': 'cancel',
    '补课': 'makeup', '加课': 'add', '增加': 'add', '补': 'makeup', '停': 'cancel'
  };

  var EMPTY_VALUES = ['', '-', '—', '–', '?', '？', '无', '待定', 'null', 'none', 'n/a'];

  function isEmpty(v) {
    if (v == null) { return true; }
    var s = String(v).trim();
    for (var i = 0; i < EMPTY_VALUES.length; i++) { if (s === EMPTY_VALUES[i]) { return true; } }
    return false;
  }

  function norm(s) {
    return String(s == null ? '' : s).trim()
      .replace(/\*\*/g, '').replace(/`/g, '')
      .replace(/[（(]\s*[)）]/g, '').trim();
  }

  /** 去掉 AI 可能加的代码块围栏与前后寒暄 */
  function stripFences(text) {
    var t = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    t = t.replace(/```[^\n]*\n([\s\S]*?)```/g, '$1');
    return t;
  }

  /** 按 H2 切区块 */
  function splitSections(text) {
    var lines = text.split('\n');
    var order = [];
    var map = {};
    var cur = '_head';
    map[cur] = [];
    order.push(cur);
    for (var i = 0; i < lines.length; i++) {
      var m = /^\s{0,3}#{2,3}\s*(.+?)\s*$/.exec(lines[i]);
      if (m) {
        var title = norm(m[1]);
        var key = null;
        // 最长别名优先：否则「课」会把「调课与停课」误判成课程区块
        var bestLen = 0;
        for (var k in SECTION_ALIAS) {
          if (!Object.prototype.hasOwnProperty.call(SECTION_ALIAS, k)) { continue; }
          for (var j = 0; j < SECTION_ALIAS[k].length; j++) {
            var alias = SECTION_ALIAS[k][j];
            if (title.indexOf(alias) >= 0 && alias.length > bestLen) {
              key = k;
              bestLen = alias.length;
            }
          }
        }
        cur = key || ('_skip_' + i);
        if (!map[cur]) { map[cur] = []; order.push(cur); }
        continue;
      }
      if (map[cur]) { map[cur].push(lines[i]); }
    }
    var out = {};
    for (var o = 0; o < order.length; o++) {
      if (order[o].charAt(0) !== '_' || order[o] === '_head') { out[order[o]] = map[order[o]]; }
    }
    return out;
  }

  /** 解析 markdown 表格 → {header:[], rows:[[]]} */
  function parseTable(lines) {
    var rows = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf('|') !== 0 && line.indexOf('|') < 0) { continue; }
      if (line.replace(/[|\s:-]/g, '') === '') { continue; } // 分隔行
      var cells = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|');
      for (var c = 0; c < cells.length; c++) { cells[c] = norm(cells[c]); }
      rows.push(cells);
    }
    if (!rows.length) { return { header: [], rows: [] }; }
    return { header: rows[0], rows: rows.slice(1) };
  }

  /** 表头 → 字段名索引（大小写不敏感 + 最长别名优先，防单字别名抢占） */
  function mapColumns(header, kind, issues) {
    var map = {};
    var unknown = [];
    var fields = KIND_FIELDS[kind] || [];
    for (var i = 0; i < header.length; i++) {
      var h = header[i];
      var hLow = String(h || '').toLowerCase();
      var bestField = null;
      var bestLen = 0;
      var bestPos = -1;
      for (var fi = 0; fi < fields.length; fi++) {
        var f = fields[fi];
        var aliases = FIELD_ALIAS[f];
        if (!aliases) { continue; }
        for (var a = 0; a < aliases.length; a++) {
          var al = String(aliases[a] || '');
          var alLow = al.toLowerCase();
          if (!alLow || !hLow) { continue; }
          if (f === 'courseName' && al === '名称' && h !== '名称') { continue; }
          var pos = hLow.indexOf(alLow);
          if (pos < 0) { continue; }
          var len = alLow.length;
          if (len > bestLen || (len === bestLen && pos > bestPos)) {
            bestField = f;
            bestLen = len;
            bestPos = pos;
          }
        }
      }
      if (bestField) {
        if (map[bestField] === undefined) { map[bestField] = i; }
      } else if (h) {
        unknown.push(h);
      }
    }
    if (unknown.length && issues) {
      issues.push({ code: 'W120', level: 'warn', message: '表中有未识别的列：' + unknown.join('、') + '（已忽略）' });
    }
    return map;
  }

  function cell(row, idx) {
    if (idx === undefined || idx == null || idx < 0) { return ''; }
    return row[idx] === undefined ? '' : row[idx];
  }

  /** 表头是否像课程表（决定走"按列名映射"还是"按内容猜字段"） */
  function hasCourseHeader(header) {
    if (!header || !header.length) { return false; }
    var hit = 0;
    for (var i = 0; i < header.length; i++) {
      var h = String(header[i] || '').toLowerCase();
      if (!h) { continue; }
      for (var fi = 0; fi < KIND_FIELDS.courses.length; fi++) {
        var aliases = FIELD_ALIAS[KIND_FIELDS.courses[fi]] || [];
        for (var a = 0; a < aliases.length; a++) {
          if (h.indexOf(String(aliases[a]).toLowerCase()) >= 0) { hit++; a = aliases.length; fi = KIND_FIELDS.courses.length; break; }
        }
      }
    }
    return hit >= 2;   // 至少两列对得上才算标准表头
  }

  function hasOverrideHeader(header) {
    if (!header || !header.length) { return false; }
    var hit = 0;
    for (var i = 0; i < header.length; i++) {
      var h = String(header[i] || '').toLowerCase();
      if (!h) { continue; }
      for (var fi = 0; fi < KIND_FIELDS.overrides.length; fi++) {
        var aliases = FIELD_ALIAS[KIND_FIELDS.overrides[fi]] || [];
        for (var a = 0; a < aliases.length; a++) {
          if (h.indexOf(String(aliases[a]).toLowerCase()) >= 0) { hit++; a = aliases.length; fi = KIND_FIELDS.overrides.length; break; }
        }
      }
    }
    return hit >= 2;
  }

  /* ── 字段解析 ─────────────────────────────────────────────── */

  function parseWeekday(s) {
    var v = norm(s).toLowerCase().replace(/\s/g, '');
    if (!v) { return null; }
    if (WEEKDAY_MAP[v] !== undefined) { return WEEKDAY_MAP[v]; }
    // 兼容「周一/1」「星期三(3)」
    var m = /(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/.exec(v);
    if (m) {
      var t = m[1].replace('日', '天');
      var key = t === '天' ? '周日' : ('周' + t);
      if (WEEKDAY_MAP[key] !== undefined) { return WEEKDAY_MAP[key]; }
    }
    return null;
  }

  /**
   * 节次解析：'1-2' / '第1-2节' / '1,3' / '5' / '1~2'
   * 返回 { segments: [[s,e],…], start, end } 或 null
   */
  function parsePeriods(s) {
    var v = norm(s).replace(/第/g, '').replace(/节/g, '').replace(/\s/g, '');
    if (isEmpty(v)) { return null; }
    v = v.replace(/[~～—–－至]/g, '-').replace(/[、,，;；]/g, ',');
    var segments = [];
    var parts = v.split(',');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) { continue; }
      var mm = /^(\d+)\s*-\s*(\d+)$/.exec(p);
      if (mm) {
        var a = Number(mm[1]), b = Number(mm[2]);
        if (b < a) { var tmp = a; a = b; b = tmp; }
        segments.push([a, b]);
      } else if (/^\d+$/.test(p)) {
        segments.push([Number(p), Number(p)]);
      } else {
        return null;
      }
    }
    if (!segments.length) { return null; }
    segments.sort(function (x, y) { return x[0] - y[0]; });
    return { segments: segments, start: segments[0][0], end: segments[segments.length - 1][1] };
  }

  /**
   * 周次解析：'1-16' / '第1-16周' / '1,3,5-7' / '1-8周(单),9-16周(双)' / '全周' / '单周' / '双周'
   * 返回 { weeks:[], mode:'all'|'odd'|'even'|'custom', parityHint:null|'odd'|'even'|'both' }
   */
  function parseWeeks(s, weekCount) {
    var raw = norm(s);
    if (isEmpty(raw)) { return null; }
    var n = weekCount || 20;
    var maxCap = Math.max(n, 50);
    var out = { weeks: [], mode: 'custom', parityHint: null };
    var hasOdd = /单/.test(raw), hasEven = /双/.test(raw);
    if (hasOdd && hasEven) { out.parityHint = 'both'; }
    else if (hasOdd) { out.parityHint = 'odd'; }
    else if (hasEven) { out.parityHint = 'even'; }

    if (/全周|每周|全部|所有/.test(raw)) { out.mode = 'all'; out.weeks = range(1, n); return out; }

    function expandNumToken(tokStr, segParity) {
      var cleaned = tokStr.replace(/[^\d~～—–－至\-]/g, '')
        .replace(/[~～—–－至]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '');
      if (!cleaned) { return []; }
      var mm = /^(\d+)-(\d+)$/.exec(cleaned);
      var arr = [];
      if (mm) {
        var a = Number(mm[1]), b = Number(mm[2]);
        if (b < a) { var t = a; a = b; b = t; }
        a = Math.max(1, a);
        b = Math.min(maxCap, b);
        for (var w = a; w <= b; w++) { arr.push(w); }
      } else if (/^\d+$/.test(cleaned)) {
        var w1 = Number(cleaned);
        if (w1 >= 1 && w1 <= maxCap) { arr.push(w1); }
      } else {
        return null;
      }
      if (segParity === 'odd') {
        var od = [];
        for (var oi = 0; oi < arr.length; oi++) { if (arr[oi] % 2 === 1) { od.push(arr[oi]); } }
        return od.length ? od : arr;
      }
      if (segParity === 'even') {
        var ev = [];
        for (var ei = 0; ei < arr.length; ei++) { if (arr[ei] % 2 === 0) { ev.push(arr[ei]); } }
        return ev.length ? ev : arr;
      }
      return arr;
    }

    var rawParts = raw.split(/[,，、;；]/);
    var segMeta = [];
    var explicitParitySegs = 0;
    var hasSeparateZhouNoParity = false;
    var hasAnyDigits = false;
    for (var pi = 0; pi < rawParts.length; pi++) {
      var sp = rawParts[pi].trim();
      if (!sp) { continue; }
      var sOdd = /单/.test(sp), sEven = /双/.test(sp);
      var sParity = (sOdd && sEven) ? 'both' : (sOdd ? 'odd' : (sEven ? 'even' : null));
      var sHasDigit = /\d/.test(sp);
      var sHasZhou = /周/.test(sp);
      if (sHasDigit) { hasAnyDigits = true; }
      if (sParity) { explicitParitySegs++; }
      else if (sHasDigit && sHasZhou) { hasSeparateZhouNoParity = true; }
      segMeta.push({ text: sp, parity: sParity, hasDigit: sHasDigit });
    }

    if (!hasAnyDigits) {
      if (out.parityHint === 'odd') { out.mode = 'odd'; out.weeks = oddWeeks(n); return out; }
      if (out.parityHint === 'even') { out.mode = 'even'; out.weeks = evenWeeks(n); return out; }
      if (out.parityHint === 'both') { out.mode = 'all'; out.weeks = range(1, n); return out; }
      return null;
    }

    var perSegParity = (explicitParitySegs >= 2) || (explicitParitySegs === 1 && hasSeparateZhouNoParity);
    var weeks = [];
    for (var si = 0; si < segMeta.length; si++) {
      var sm = segMeta[si];
      if (!sm.hasDigit) { continue; }
      var effParity = perSegParity ? sm.parity : (out.parityHint === 'odd' || out.parityHint === 'even' ? out.parityHint : null);
      var got = expandNumToken(sm.text, effParity);
      if (got === null) { return null; }
      for (var gi = 0; gi < got.length; gi++) { weeks.push(got[gi]); }
    }
    if (!weeks.length) { return null; }
    weeks.sort(function (x, y) { return x - y; });
    var uniq = [];
    for (var u = 0; u < weeks.length; u++) { if (uniq.indexOf(weeks[u]) < 0) { uniq.push(weeks[u]); } }
    out.weeks = uniq;
    out.mode = 'custom';
    return out;
  }

  function parseParity(s) {
    var v = norm(s);
    if (!v) { return null; }
    if (v.indexOf('单') >= 0 && v.indexOf('双') >= 0) { return 'both'; }
    if (v.indexOf('单') >= 0) { return 'odd'; }
    if (v.indexOf('双') >= 0) { return 'even'; }
    if (v.indexOf('全') >= 0 || v.indexOf('每') >= 0) { return 'all'; }
    return null;
  }

  function isValidCalendarDate(y, m, d) {
    if (!(y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) { return false; }
    var dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && (dt.getMonth() + 1) === m && dt.getDate() === d;
  }

  function resolveMdYear(month, day, refStartDate) {
    var refD = refStartDate ? parseDateLoose(refStartDate, null) : null;
    if (refD) {
      var ry = Number(refD.slice(0, 4));
      var rDt = new Date(ry, Number(refD.slice(5, 7)) - 1, Number(refD.slice(8, 10)));
      var cand = new Date(ry, month - 1, day);
      if ((cand.getTime() - rDt.getTime()) / 86400000 < -60) { return ry + 1; }
      return ry;
    }
    var now = new Date();
    var y = now.getFullYear();
    var cDt = new Date(y, month - 1, day);
    if ((cDt.getTime() - now.getTime()) / 86400000 < -60) { return y + 1; }
    return y;
  }

  function parseDateLoose(s, fallbackYear, refStartDate) {
    var v = norm(s);
    var m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(v);
    if (m) {
      var y4 = Number(m[1]), mo4 = Number(m[2]), d4 = Number(m[3]);
      if (!isValidCalendarDate(y4, mo4, d4)) { return null; }
      return y4 + '-' + pad(mo4) + '-' + pad(d4);
    }
    m = /^(\d{1,2})[-/.月](\d{1,2})日?$/.exec(v);
    if (m) {
      var mo = Number(m[1]), dy = Number(m[2]);
      var yr = refStartDate ? resolveMdYear(mo, dy, refStartDate) : (fallbackYear || resolveMdYear(mo, dy, null));
      if (!isValidCalendarDate(yr, mo, dy)) { return null; }
      return yr + '-' + pad(mo) + '-' + pad(dy);
    }
    return null;
  }

  function pad(n) { n = Number(n); return n < 10 ? '0' + n : '' + n; }
  function range(a, b) { var r = []; for (var i = a; i <= b; i++) { r.push(i); } return r; }
  function oddWeeks(n) { var r = []; for (var i = 1; i <= n; i += 2) { r.push(i); } return r; }
  function evenWeeks(n) { var r = []; for (var i = 2; i <= n; i += 2) { r.push(i); } return r; }

  /* ── 主解析入口 ───────────────────────────────────────────── */

  function parse(text, opts) {
    U = AR.Util;
    opts = opts || {};
    var raw = stripFences(text || '');
    var sections = splitSections(raw);
    var issues = [];
    var result = {
      semester: null,
      periods: [],
      rows: [],
      overrides: [],
      events: [],
      issues: issues,
      summary: { courses: 0, periods: 0, overrides: 0, events: 0, errors: 0, warnings: 0, conflicts: 0, merged: 0 }
    };

    if (!raw.trim()) {
      issues.push({ code: 'E000', level: 'error', message: '还没有内容：请把 AI 生成的 Markdown 粘贴进来。' });
      result.summary.errors = 1;
      return result;
    }

    // 首选：自定义文本格式（一行一门课，竖线分隔）
    var ar = looksLikeArTxt(raw) ? parseArTxt(raw, opts) : null;

    /* 学期：先提取纯文本里的学期信息 textSem，再与表单 opts.semester 按优先级合并 */
    var textSem = { name: '', startDate: null, weekCount: null };
    if (sections.semester) {
      var t = parseTable(sections.semester);
      if (t.rows.length) {
        var cm = mapColumns(t.header, 'semester', issues);
        var r0 = t.rows[0];
        var name = cell(r0, cm.semName);
        var start = cell(r0, cm.semStart);
        var wc = cell(r0, cm.semWeeks);
        textSem.name = isEmpty(name) ? '' : String(name).trim();
        textSem.startDate = parseDateLoose(start, new Date().getFullYear());
        textSem.weekCount = isEmpty(wc) ? null : (parseInt(wc, 10) || null);
        if (!textSem.startDate && !(opts.semester && opts.semester.startDate)) {
          issues.push({ code: 'W105', level: 'warn', message: '学期开始日期缺失或无法识别，导入后请在设置里补上（否则"第几周"会不准）。' });
        }
      }
    }
    if (ar && (ar.meta.startDate || ar.meta.weekCount || ar.meta.name)) {
      if (!textSem.name && ar.meta.name) { textSem.name = String(ar.meta.name).trim(); }
      if (!textSem.startDate && ar.meta.startDate) { textSem.startDate = ar.meta.startDate; }
      if (!textSem.weekCount && ar.meta.weekCount) { textSem.weekCount = ar.meta.weekCount; }
    }
    if (!textSem.startDate || !textSem.weekCount) {
      var mStart = /开学(?:日期|时间)\s*[:：]?\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2})/.exec(raw);
      var mWeeks = /总周数\s*[:：]?\s*(\d{1,2})/.exec(raw);
      if (!textSem.startDate && mStart) { textSem.startDate = parseDateLoose(mStart[1], new Date().getFullYear()); }
      if (!textSem.weekCount && mWeeks) { textSem.weekCount = parseInt(mWeeks[1], 10) || null; }
    }
    result.textSemester = (textSem.name || textSem.startDate || textSem.weekCount) ? textSem : null;

    var formSem = opts.semester || null;
    var mergedName = '', mergedStart = null, mergedWeeks = null;
    if (opts.preferFormSemester && formSem) {
      mergedName = (formSem.name && String(formSem.name).trim()) || textSem.name || '';
      mergedStart = formSem.startDate || textSem.startDate || null;
      mergedWeeks = formSem.weekCount || textSem.weekCount || null;
    } else {
      mergedName = textSem.name || (formSem && formSem.name && String(formSem.name).trim()) || '';
      mergedStart = textSem.startDate || (formSem && formSem.startDate) || null;
      mergedWeeks = textSem.weekCount || (formSem && formSem.weekCount) || null;
    }
    if (mergedName || mergedStart || mergedWeeks) {
      result.semester = {
        name: mergedName,
        startDate: mergedStart,
        weekCount: mergedWeeks
      };
    }

    /* 节次表 */
    if (sections.periods) {
      var tp = parseTable(sections.periods);
      var pm = mapColumns(tp.header, 'periods', issues);
      for (var i = 0; i < tp.rows.length; i++) {
        var row = tp.rows[i];
        var idx = parseInt(cell(row, pm.periodIndex), 10);
        var st = cell(row, pm.periodStart);
        var en = cell(row, pm.periodEnd);
        if (!idx) { continue; }
        if (isEmpty(st) && isEmpty(en)) { continue; }
        if (!/^\d{1,2}:\d{2}$/.test(st) || !/^\d{1,2}:\d{2}$/.test(en)) {
          issues.push({ code: 'W103', level: 'warn', message: '节次表第 ' + idx + ' 节时间格式不是 HH:mm，已忽略该行。' });
          continue;
        }
        result.periods.push({ index: idx, start: st, end: en, label: '第' + idx + '节' });
      }
      result.summary.periods = result.periods.length;
    }

    var weekCount = (result.semester && result.semester.weekCount) || opts.weekCount || 20;

    /* 课程解析顺序：
       ① 有表头的表格（旧 Markdown / Excel 粘贴）→ 按列名映射，列序任意
       ② 自定义文本格式 AR-TXT → 按固定顺序
       ③ JSON 数组
       ④ 无表头表格 → 按内容猜
       ⑤ 整篇宽松扫描
    */
    var mdTable = sections.courses ? parseTable(sections.courses) : null;
    var mdHasHeader = !!(mdTable && mdTable.rows.length && hasCourseHeader(mdTable.header));
    var jsonRows = null;

    if (mdHasHeader) {
      var ccm = mapColumns(mdTable.header, 'courses', issues);
      for (var c = 0; c < mdTable.rows.length; c++) {
        if (!mdTable.rows[c] || !mdTable.rows[c].length) { continue; }
        result.rows.push(parseCourseRow(mdTable.rows[c], ccm, c, weekCount, opts));
      }
    } else if (ar && ar.rows.length) {
      for (var ai = 0; ai < ar.rows.length; ai++) {
        result.rows.push(finishRow(ar.rows[ai], ai, weekCount, opts));
      }
      issues.push({
        code: 'W121', level: 'info',
        message: '按自定义文本格式识别到 ' + ar.rows.length + ' 条课程。'
      });
    } else if ((jsonRows = tryJsonRows(raw))) {
      for (var jr = 0; jr < jsonRows.length; jr++) {
        result.rows.push(finishRow(jsonRows[jr], jr, weekCount, opts));
      }
      issues.push({ code: 'W121', level: 'info', message: '按 JSON 格式识别到 ' + jsonRows.length + ' 条课程。' });
    } else if (mdTable && mdTable.rows.length) {
      // 有表格但没有可识别的表头：按每格内容猜
      for (var c2 = 0; c2 < mdTable.rows.length; c2++) {
        var rowArr = mdTable.rows[c2];
        if (!rowArr || !rowArr.length) { continue; }
        var lf = parseLooseLine(rowArr.join(' | '), true);
        if (lf) { result.rows.push(finishRow(lf, c2, weekCount, opts)); }
      }
    } else {
      var loose = parseLooseText(raw);
      for (var lr = 0; lr < loose.length; lr++) {
        result.rows.push(finishRow(loose[lr].fields, loose[lr].lineNo, weekCount, opts));
      }
      if (!loose.length) {
        issues.push({
          code: 'E002', level: 'error',
          message: '没有识别到课程。一行一门课（字段用 ｜ 分隔）就可以，请把 AI 输出的整段内容粘进来。'
        });
      } else {
        issues.push({
          code: 'W121', level: 'info',
          message: '按通用格式识别到 ' + loose.length + ' 条课程（没有使用标准分隔符，已自动对齐字段）。'
        });
      }
    }

    /* 调课与停课：AR-TXT → 标准表格 → 宽松逐行 */
    var refSemStart = (result.semester && result.semester.startDate) || (opts.semester && opts.semester.startDate) || null;
    if (ar && ar.overrides.length) {
      for (var aov = 0; aov < ar.overrides.length; aov++) {
        var arow = ar.overrides[aov];
        if (arow.dateRaw) { arow.dateRaw = parseDateLoose(arow.dateRaw, null, refSemStart) || arow.dateRaw; }
        finishOverride(arow, refSemStart);
        result.overrides.push(arow);
      }
    } else if (sections.overrides) {
      var to = parseTable(sections.overrides);
      if (to.rows.length && hasOverrideHeader(to.header)) {
        var ocm = mapColumns(to.header, 'overrides', issues);
        for (var o = 0; o < to.rows.length; o++) {
          var ov = parseOverrideRow(to.rows[o], ocm, o, refSemStart);
          if (ov) { result.overrides.push(ov); }
        }
      }
    }
    if (!result.overrides.length) {
      var looseOv = parseLooseOverrides(raw, refSemStart);
      for (var lo = 0; lo < looseOv.length; lo++) {
        result.overrides.push(looseOv[lo]);
      }
    }

    /* 全局错误/警告汇总 */
    for (var r = 0; r < result.rows.length; r++) {
      var it = result.rows[r];
      for (var e = 0; e < it.issues.length; e++) {
        it.issues[e].rowIndex = r;
        issues.push(it.issues[e]);
      }
    }
    for (var ov2 = 0; ov2 < result.overrides.length; ov2++) {
      var oit = result.overrides[ov2];
      for (var e2 = 0; e2 < oit.issues.length; e2++) {
        oit.issues[e2].rowIndex = ov2;
        oit.issues[e2].rowKind = 'override';
        issues.push(oit.issues[e2]);
      }
    }

    /* 冲突检测（C200 / C220 文本内部 + 可选 C230 与目标学期已有课交叉检测） */
    result.conflicts = detectConflicts(result.rows, weekCount);
    if (opts.checkExistingConflicts && opts.existingState && opts.targetSemesterId) {
      var exConflicts = detectExistingConflicts(result.rows, opts.existingState, opts.targetSemesterId);
      for (var ec = 0; ec < exConflicts.length; ec++) {
        result.conflicts.push(exConflicts[ec]);
      }
    }
    for (var cf = 0; cf < result.conflicts.length; cf++) { issues.push(result.conflicts[cf]); }

    result.summary.courses = result.rows.length;
    result.summary.overrides = result.overrides.length;
    if (ar && ar.events && ar.events.length) {
      var droppedEv = 0;
      result.events = [];
      for (var evi = 0; evi < ar.events.length; evi++) {
        var evItem = ar.events[evi];
        if (!evItem.date && evItem.dateRaw && refSemStart) {
          evItem.date = parseDateLoose(evItem.dateRaw, null, refSemStart);
        }
        if (evItem.date) { result.events.push(evItem); }
        else { droppedEv++; }
      }
      result.summary.events = result.events.length;
      if (result.events.length) {
        issues.push({
          code: 'W130', level: 'info',
          message: '识别到 ' + result.events.length + ' 条特殊事件（考试 / 讲座 / 活动），会按日期显示在本周概览里。'
        });
      }
      if (droppedEv) {
        issues.push({
          code: 'W131', level: 'warn',
          message: '有 ' + droppedEv + ' 条特殊事件日期无法识别，已跳过。'
        });
      }
    } else {
      result.events = [];
      result.summary.events = 0;
    }
    for (var s = 0; s < issues.length; s++) {
      if (issues[s].level === 'error') { result.summary.errors++; }
      else if (issues[s].level === 'warn') { result.summary.warnings++; }
      else if (issues[s].level === 'conflict') { result.summary.conflicts++; }
    }
    result.summary.conflicts = result.conflicts.length;
    return result;
  }

  /** 字段对象 → 行对象（表格路径与宽松路径共用同一套校验逻辑） */
  function finishRow(f, lineNo, weekCount, opts) {
    opts = opts || {};
    var it = {
      lineNo: lineNo + 1,
      courseName: String(f.courseName || '').trim(),
      teachersRaw: String(f.teachersRaw || '').trim(),
      place: String(f.place || '').trim(),
      weekdayRaw: String(f.weekdayRaw || '').trim(),
      periodsRaw: String(f.periodsRaw || '').trim(),
      weeksRaw: String(f.weeksRaw || '').trim(),
      parityRaw: String(f.parityRaw || '').trim(),
      note: String(f.note || '').trim(),
      color: f.color || null,
      weekday: null, periodSegments: null, weeks: null, weekMode: 'custom',
      parity: null, issues: []
    };

    if (isEmpty(it.courseName)) {
      it.issues.push({ code: 'E001', level: 'error', message: '第 ' + it.lineNo + ' 行：课程名为空，请补上后再导入。' });
    }

    it.weekday = parseWeekday(it.weekdayRaw);
    if (!it.weekday) {
      it.issues.push({ code: 'E010', level: 'error', message: '第 ' + it.lineNo + ' 行：星期无法识别（“' + it.weekdayRaw + '”）。' });
    }

    it.periodSegments = parsePeriods(it.periodsRaw);
    if (!it.periodSegments) {
      it.issues.push({ code: 'E020', level: 'error', message: '第 ' + it.lineNo + ' 行：节次无法解析（“' + it.periodsRaw + '”）。' });
    } else {
      var maxP = it.periodSegments.end;
      if (maxP > 20 || it.periodSegments.start < 1) {
        it.issues.push({ code: 'E020', level: 'error', message: '第 ' + it.lineNo + ' 行：节次超出范围（' + it.periodsRaw + '）。' });
        it.periodSegments = null;
      }
    }

    it.weeks = parseWeeks(it.weeksRaw, weekCount);
    if (!it.weeks) {
      if (isEmpty(it.weeksRaw)) {
        // 没写周次时：优先用导入页选的默认单双周，否则按"全周"
        var dp = opts.defaultParity;
        if (dp === 'odd' || dp === 'even') {
          it.weeks = {
            weeks: dp === 'odd' ? oddWeeks(weekCount || 20) : evenWeeks(weekCount || 20),
            mode: dp, parityHint: dp
          };
          it.weekMode = dp;
          it.issues.push({
            code: 'W141', level: 'warn',
            message: '第 ' + it.lineNo + ' 行：没写周次，已按导入设置「' + (dp === 'odd' ? '单周' : '双周') + '」处理。'
          });
        } else {
          it.weeks = { weeks: range(1, weekCount || 20), mode: 'all', parityHint: null };
          it.issues.push({ code: 'W140', level: 'warn', message: '第 ' + it.lineNo + ' 行：没写周次，已按「全周」处理。' });
        }
      } else {
        it.issues.push({ code: 'E030', level: 'error', message: '第 ' + it.lineNo + ' 行：周次无法解析（“' + it.weeksRaw + '”）。' });
      }
    }

    it.parity = parseParity(it.parityRaw);
    if (it.weeks && it.parity && it.parity !== 'all' && it.parity !== 'both') {
      if (it.weeks.parityHint && it.weeks.parityHint !== it.parity) {
        it.issues.push({
          code: 'W102', level: 'warn',
          message: '第 ' + it.lineNo + ' 行：周次里的单双周与“单双周”列不一致，已按“单双周”列处理。'
        });
      }
      var filtered = [];
      for (var i = 0; i < it.weeks.weeks.length; i++) {
        var w = it.weeks.weeks[i];
        if (it.parity === 'odd' && w % 2 === 0) { continue; }
        if (it.parity === 'even' && w % 2 === 1) { continue; }
        filtered.push(w);
      }
      it.weeks.weeks = filtered;
      it.weekMode = 'custom';
    } else if (it.weeks) {
      it.weekMode = it.weeks.mode;
    }

    if (isEmpty(it.place)) {
      it.issues.push({ code: 'W100', level: 'warn', message: '第 ' + it.lineNo + ' 行：缺少地点（可导入后补全，导航会不可用）。' });
    }
    if (isEmpty(it.teachersRaw)) {
      it.issues.push({ code: 'W101', level: 'warn', message: '第 ' + it.lineNo + ' 行：缺少老师信息。' });
    }
    if (/需确认/.test(it.note || '')) {
      it.issues.push({ code: 'W130', level: 'warn', message: '第 ' + it.lineNo + ' 行：备注里标了「需确认」，建议核对后再用。' });
    }
    return it;
  }

  function parseCourseRow(row, cm, lineNo, weekCount, opts) {
    return finishRow({
      courseName: cell(row, cm.courseName),
      teachersRaw: cell(row, cm.teachers),
      place: cell(row, cm.place),
      weekdayRaw: cell(row, cm.weekday),
      periodsRaw: cell(row, cm.periods),
      weeksRaw: cell(row, cm.weeks),
      parityRaw: cell(row, cm.parity),
      note: cell(row, cm.note)
    }, lineNo, weekCount, opts);
  }

  /* ── 宽松解析：不管 AI 用什么格式，尽量还原成课程行 ─────────── */

  var RE_MARK_WEEKDAY = /(?:周|星期|礼拜)[一二三四五六日天1-7]/;
  var RE_MARK_PERIOD = /(?:第\s*\d{1,2}\s*节|\d{1,2}\s*[-~～—–－,、]\s*\d{1,2}\s*节)/;
  var RE_MARK_WEEKS = /(?:\d{1,2}\s*[-~～—–－]\s*\d{1,2}\s*周|\d{1,2}\s*周|(?:单|双|全|每)周)/;
  var RE_PARITY_ONLY = /^(?:单周|双周|全周|每周|单双周)$/;
  var RE_PLACE_HINT = /(楼|馆|室|场|校区|大学|学院|中心|号|路|街|道|层|机房|实验室|报告厅|阶梯|线上|会议|直播|腾讯|钉钉|zoom|Room|Lab)/i;
  var RE_TEACHER_HINT = /(老师|教师|教授|导师)/;
  var RE_NUM_RANGE = /^\d{1,2}\s*[-~～—–－,、]\s*\d{1,2}$/;
  var RE_NUM_ONE = /^\d{1,2}$/;
  // 数字列表：1 / 1-2 / 1,3 / 1-8,10-16 / 1、3、5-7
  var RE_NUM_LIST = /^\d{1,2}(?:\s*[-~～—–－]\s*\d{1,2})?(?:\s*[,、]\s*\d{1,2}(?:\s*[-~～—–－]\s*\d{1,2})?)*$/;

  function splitLoose(line) {
    var s = String(line || '')
      .replace(/^\s*[-*•·●○]\s*/, '')
      .replace(/^\s*\d+\s*[.、)）]\s*/, '')
      .replace(/^\s*\|/, '')
      .replace(/\|\s*$/, '')
      .trim();
    if (!s) { return []; }
    if (s.indexOf('|') >= 0) { return s.split('|'); }
    if (s.indexOf('\t') >= 0) { return s.split('\t'); }
    if (/\s{2,}/.test(s)) { return s.split(/\s{2,}/); }
    if (/[;；]/.test(s)) { return s.split(/[;；]/); }
    if (/[，,]/.test(s)) {
      var byComma = s.split(/[，,]/);
      if (byComma.length >= 4) { return byComma; }
    }
    if (/\s/.test(s)) {
      var bySpace = s.split(/\s+/);
      // 单个空格也拆，但要求拆出来不太碎（避免把「XX大学 信息楼 305」拆散后又拼回去）
      if (bySpace.length >= 3) { return bySpace; }
    }
    return [s];
  }

  /** 把「周一1-2节」这类黏在一起的写法拆开 */
  function splitEmbedded(tokens) {
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      var t = String(tokens[i] == null ? '' : tokens[i]).trim();
      if (!t) { continue; }
      var marks = [];
      var m = RE_MARK_WEEKDAY.exec(t);
      if (m) { marks.push(m); }
      m = RE_MARK_PERIOD.exec(t);
      if (m && (!marks.length || m.index !== marks[0].index)) { marks.push(m); }
      m = RE_MARK_WEEKS.exec(t);
      if (m) { marks.push(m); }
      if (!marks.length || t.length <= 4) { out.push(t); continue; }
      marks.sort(function (a, b) { return a.index - b.index; });
      var cursor = 0;
      for (var k = 0; k < marks.length; k++) {
        var mk = marks[k];
        if (mk.index < cursor) { continue; }
        if (mk.index > cursor) { out.push(t.slice(cursor, mk.index).trim()); }
        out.push(mk[0].trim());
        cursor = mk.index + mk[0].length;
      }
      if (cursor < t.length) { out.push(t.slice(cursor).trim()); }
    }
    return out.filter(function (x) { return !!x; });
  }

  function numbersOf(t) {
    var m = t.match(/\d{1,2}/g) || [];
    return m.map(function (x) { return Number(x); });
  }

  function isPeriodish(t) {
    if (/节/.test(t)) { return /^\s*第?\s*\d{1,2}\s*(?:[-~～—–－,、]\s*\d{1,2})*\s*节\s*$/.test(t); }
    if (!RE_NUM_LIST.test(t)) { return false; }
    var ns = numbersOf(t);
    var max = Math.max.apply(null, ns);
    var min = Math.min.apply(null, ns);
    return min >= 1 && max <= 15;
  }

  function isWeeksish(t) {
    if (/周/.test(t)) { return true; }
    if (!RE_NUM_LIST.test(t)) { return false; }
    var ns = numbersOf(t);
    return Math.max.apply(null, ns) >= 13;
  }

  function isPlaceLike(t) {
    return RE_PLACE_HINT.test(t);
  }

  /**
   * 把一行里的各个字段猜出来。
   * 依赖「课程名 → 星期 → 节次 → 周次 → 地点 → 老师」的常见顺序做弱顺序判断。
   */
  function classifyTokens(tokens) {
    var f = {
      courseName: '', teachersRaw: '', place: '', weekdayRaw: '',
      periodsRaw: '', weeksRaw: '', parityRaw: '', note: ''
    };
    var pending = [];
    var placeParts = [];
    var numericSeen = 0;

    for (var i = 0; i < tokens.length; i++) {
      var t = String(tokens[i] == null ? '' : tokens[i]).trim().replace(/^[，,、]+|[，,、]+$/g, '');
      if (!t) { continue; }
      if (isEmpty(t) && t !== '?') { continue; }

      if (!f.weekdayRaw && RE_MARK_WEEKDAY.test(t) && t.length <= 8) {
        f.weekdayRaw = t;
        continue;
      }
      if (RE_PARITY_ONLY.test(t) && !f.weeksRaw) {
        f.weeksRaw = t;              // 「单周 / 双周 / 全周」直接当周次用
        continue;
      }
      if (!f.periodsRaw && numericSeen === 0 && isPeriodish(t)) {
        f.periodsRaw = t; numericSeen++; continue;
      }
      if (!f.weeksRaw && isWeeksish(t)) { f.weeksRaw = t; continue; }
      if (!f.periodsRaw && isPeriodish(t)) { f.periodsRaw = t; numericSeen++; continue; }
      if (isPlaceLike(t)) { placeParts.push(t); continue; }
      pending.push(t);
    }

    if (placeParts.length) { f.place = placeParts.join(' '); }

    // 未分类的按顺序落位：第一个是课程名，带「老师」字样的 / 第二个是老师，其余算备注
    var teacherIdx = -1;
    for (var p = 0; p < pending.length; p++) {
      if (RE_TEACHER_HINT.test(pending[p])) { teacherIdx = p; break; }
    }
    if (teacherIdx >= 0) { f.teachersRaw = pending.splice(teacherIdx, 1)[0]; }
    if (pending.length) { f.courseName = pending.shift(); }
    if (!f.teachersRaw && pending.length && pending[0].length <= 12 && !/^\d+$/.test(pending[0])) {
      f.teachersRaw = pending.shift();
    }
    if (pending.length) { f.note = pending.join(' '); }
    return f;
  }

  /**
   * 解析一行（表格式、逗号分隔、空格分隔、列表项都能处理）。
   * requireWeekday=true 时，识别不到星期就返回 null（用于全篇扫描，避免把标题当课程）。
   */
  function parseLooseLine(line, requireWeekday) {
    var tokens = splitEmbedded(splitLoose(line));
    if (!tokens.length) { return null; }
    var f = classifyTokens(tokens);
    if (requireWeekday && !f.weekdayRaw) { return null; }
    if (!f.courseName && !f.weekdayRaw) { return null; }
    return f;
  }

  /* ── 自定义文本格式 AR-TXT v1 ─────────────────────────────────
     一行一门课，字段用全角竖线 ｜（或半角 |）分隔，顺序固定：
       课程名 ｜ 星期 ｜ 节次 ｜ 周次 ｜ 地点 ｜ 老师 ｜ 备注
     另有元信息行（开学日期：… / 总周数：… / 学期：…）与变动行：
       调课 ｜ 课程名 ｜ 日期 ｜ 新星期 ｜ 新节次 ｜ 新地点 ｜ 原因
       停课 ｜ 课程名 ｜ 日期
     好处：不依赖 Markdown 表格，复制粘贴时不会被对齐/补行搞坏。
     ──────────────────────────────────────────────────────────── */

  var AR_SEP_RE = /[｜|‖│❘]/;
  var AR_TYPE_WORDS = {
    '调课': 'move', '换时间': 'time', '换教室': 'room',
    '停课': 'cancel', '补课': 'makeup', '加课': 'add', '变动': 'move'
  };

  /** 特殊事件（考试 / 讲座 / 活动…）：单独一张表，按日期显示 */
  var EVENT_WORDS = {
    '考试': 'exam', '期中': 'exam', '期末': 'exam', 'exam': 'exam',
    '讲座': 'lecture', '报告': 'lecture', 'lecture': 'lecture',
    '活动': 'activity', '比赛': 'activity', '赛事': 'activity', 'activity': 'activity',
    '事件': 'other', '其他': 'other', 'event': 'other'
  };

  /** 事件行：类型 ｜ 标题 ｜ 日期 ｜ 时间 ｜ 地点 ｜ 备注（缺字段会自动找日期） */
  function parseEventFields(typeKey, fields) {
    var get = function (i) { return String(fields[i] == null ? '' : fields[i]).trim(); };
    var title = get(1), dateRaw = get(2), timeRaw = get(3), place = get(4), note = get(5);
    if (!parseDateLoose(dateRaw, new Date().getFullYear())) {
      for (var i = 2; i <= 4; i++) {
        if (parseDateLoose(get(i), new Date().getFullYear())) {
          var rest = [];
          for (var j = 2; j < fields.length; j++) { if (j !== i) { rest.push(get(j)); } }
          dateRaw = get(i);
          timeRaw = rest[0] || '';
          place = rest[1] || '';
          note = rest.slice(2).join(' ').trim();
          break;
        }
      }
    }
    var start = '', end = '';
    var tm = /(\d{1,2}[:：]\d{2})\s*[-–~至到]\s*(\d{1,2}[:：]\d{2})/.exec(timeRaw || '');
    if (tm) { start = tm[1].replace('：', ':'); end = tm[2].replace('：', ':'); }
    else {
      var t1 = /(\d{1,2}[:：]\d{2})/.exec(timeRaw || '');
      if (t1) { start = t1[1].replace('：', ':'); }
    }
    return {
      typeRaw: typeKey, type: typeKey, title: title || '未命名事件',
      dateRaw: dateRaw, date: parseDateLoose(dateRaw, new Date().getFullYear()),
      start: start, end: end, place: place, note: note, issues: []
    };
  }

  /** 没给颜色时按课程名分配（同名同色，且每次导入都稳定） */
  function nameColorKey(name) {
    var s = String(name || '');
    var h = 7;
    for (var i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) % 100003; }
    var pal = (AR.Util && AR.Util.PALETTE) || [];
    if (!pal.length) { return 'blue'; }
    return pal[h % pal.length].key;
  }

  /* 颜色（第 8 个字段，或写成「颜色=蓝」）：先认中文色名，再认 #RRGGBB */
  var COLOR_WORDS = {
    '红': 'red', '红色': 'red', '砖红': 'red', 'red': 'red',
    '橙': 'orange', '橙色': 'orange', '暖橙': 'orange', 'orange': 'orange',
    '黄': 'amber', '黄色': 'amber', '琥珀': 'amber', '琥珀色': 'amber', '金': 'amber', 'yellow': 'amber', 'amber': 'amber',
    '绿': 'green', '绿色': 'green', '苔绿': 'green', 'green': 'green',
    '青': 'teal', '青色': 'teal', '青碧': 'teal', 'teal': 'teal', 'cyan': 'teal',
    '蓝': 'blue', '蓝色': 'blue', '雾蓝': 'blue', 'blue': 'blue',
    '紫': 'purple', '紫色': 'purple', '紫藤': 'purple', 'purple': 'purple',
    '粉': 'pink', '粉色': 'pink', '藕粉': 'pink', 'pink': 'pink',
    '靛': 'indigo', '靛蓝': 'indigo', 'indigo': 'indigo',
    '竹青': 'lime', '草绿': 'lime', 'lime': 'lime',
    '棕': 'brown', '棕色': 'brown', '栗棕': 'brown', 'brown': 'brown',
    '灰': 'slate', '灰色': 'slate', '石墨': 'slate', 'slate': 'slate', 'gray': 'slate', 'grey': 'slate'
  };

  /** 把「蓝」「蓝色」「#5B8DEF」「颜色=蓝」这类都解析成颜色键；认不出返回 null */
  function parseColorToken(s) {
    var t = String(s == null ? '' : s).trim();
    if (!t) { return null; }
    var m = /^颜色\s*[:：=]?\s*(.*)$/.exec(t);
    if (m && m[1]) { t = m[1].trim(); }
    var hex = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/.exec(t);
    if (hex) {
      var h = hex[1];
      if (h.length === 3) { h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2); }
      return '#' + h.toUpperCase();
    }
    if (COLOR_WORDS[t]) { return COLOR_WORDS[t]; }
    var low = t.toLowerCase();
    if (COLOR_WORDS[low]) { return COLOR_WORDS[low]; }
    return null;
  }

  function looksLikeArTxt(text) {
    var t = String(text || '');
    // 新旧两个格式头都认：改名之前导出的文本是「AbbeyRoad 课表 v1」，迁移时要能继续解析
    if (/(?:Allegro|AbbeyRoad|Abbey\s*Road)\s*课表/i.test(t)) { return true; }
    var lines = t.split('\n');
    for (var i = 0; i < Math.min(lines.length, 60); i++) {
      var l = lines[i].trim();
      if (!l) { continue; }
      if (AR_SEP_RE.test(l) && l.split(AR_SEP_RE).length >= 3) { return true; }
      if (/^(调课|停课|补课|换教室|换时间|加课|变动)\s*[｜|]/.test(l)) { return true; }
    }
    return false;
  }

  function looksLikeNote(t) {
    return /(需|带|考|作业|实验|上机|注意|备|预习|复习|教材|白板|直播|录播|调休|放假|补)/.test(t) && t.length >= 2;
  }

  function isTeacherLike(t) {
    if (RE_TEACHER_HINT.test(t)) { return true; }
    if (/^[\u4e00-\u9fa5·]{2,4}(?:[;；、,\/][\u4e00-\u9fa5·]{2,4})*$/.test(t)) { return true; }
    if (/^[A-Za-z][A-Za-z.\s]{2,24}$/.test(t)) { return true; }
    return false;
  }

  /**
   * 固定顺序的字段列表 → 课程行字段。
   * AR-TXT 的顺序是约定的（课程名｜星期｜节次｜周次｜地点｜老师｜备注），
   * 所以先按位置取；只有当某个位置的内容明显不对（比如星期位置写了别的东西）
   * 才退回内容识别，并把该字段挪到合适的位置。
   */
  function mapArFields(f) {
    var get = function (i) { return String(f[i] == null ? '' : f[i]).trim(); };
    var r = {
      courseName: get(0), teachersRaw: '', place: '',
      weekdayRaw: '', periodsRaw: '', weeksRaw: '', parityRaw: '', note: '', color: null
    };
    var extras = [];

    // ① 位置优先
    var v1 = get(1);
    if (v1 && !isEmpty(v1)) {
      if (parseWeekday(v1)) { r.weekdayRaw = v1; } else { extras.push(v1); }
    }
    var v2 = get(2);
    if (v2 && !isEmpty(v2)) {
      if (isPeriodish(v2)) { r.periodsRaw = v2; } else { extras.push(v2); }
    }
    var v3 = get(3);
    if (v3 && !isEmpty(v3)) {
      if (RE_PARITY_ONLY.test(v3) || RE_NUM_LIST.test(v3) || /周/.test(v3)) { r.weeksRaw = v3; } else { extras.push(v3); }
    }
    var v4 = get(4);
    if (v4 && !isEmpty(v4)) { r.place = v4; }
    var v5 = get(5);
    if (v5 && !isEmpty(v5)) {
      // 老师位置写了备注（「需带教材」这类）也能认出来
      if (looksLikeNote(v5) && !RE_TEACHER_HINT.test(v5)) { r.note = v5; } else { r.teachersRaw = v5; }
    }
    var v6 = get(6);
    if (v6 && !isEmpty(v6)) { r.note = r.note ? (r.note + ' ' + v6) : v6; }
    var v7 = get(7);
    if (v7 && !isEmpty(v7)) {
      var c7 = parseColorToken(v7);
      if (c7) { r.color = c7; } else { extras.push(v7); }
    }
    for (var i = 8; i < f.length; i++) {
      var vx = get(i);
      if (vx && !isEmpty(vx)) { extras.push(vx); }
    }

    // 常见情况：省略了「周次」或「节次」，后面的字段整体前移，
    // 于是老师名字被当成地点。此时如果 extras 里还有像地点的字段，就换回来。
    if (r.place && !r.teachersRaw && !isPlaceLike(r.place) && isTeacherLike(r.place)) {
      for (var q = 0; q < extras.length; q++) {
        if (isPlaceLike(extras[q])) {
          r.teachersRaw = r.place;
          r.place = '';
          break;
        }
      }
    }

    // ② 多余/错位的字段再按内容归位
    for (var j = 0; j < extras.length; j++) {
      var t = extras[j];
      if (!r.weekdayRaw && parseWeekday(t) && t.length <= 8) { r.weekdayRaw = t; continue; }
      if (!r.periodsRaw && isPeriodish(t)) { r.periodsRaw = t; continue; }
      if (!r.weeksRaw && (RE_PARITY_ONLY.test(t) || isWeeksish(t))) { r.weeksRaw = t; continue; }
      if (!r.color && parseColorToken(t)) { r.color = parseColorToken(t); continue; }
      if (!r.place && isPlaceLike(t)) { r.place = t; continue; }
      if (!r.note && looksLikeNote(t)) { r.note = t; continue; }
      if (!r.teachersRaw && isTeacherLike(t)) { r.teachersRaw = t; continue; }
      if (!r.place) { r.place = t; continue; }
      if (!r.teachersRaw && !/[0-9]/.test(t) && t.length <= 16) { r.teachersRaw = t; continue; }
      r.note = r.note ? (r.note + ' ' + t) : t;
    }
    return r;
  }

  /** 解析 AR-TXT 文本，返回 { meta, rows, overrides } */
  function parseArTxt(text, opts) {
    opts = opts || {};
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    var out = { meta: {}, rows: [], overrides: [], events: [] };
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) { continue; }
      if (/^(?:Allegro|AbbeyRoad|Abbey\s*Road)\s*课表/i.test(line)) { continue; }
      if (/^[#/]{1,2}/.test(line) && !AR_SEP_RE.test(line)) { continue; }

      var mStart = /^开学(?:日期|时间)\s*[:：]\s*(.+)$/.exec(line);
      if (mStart) {
        out.meta.startDate = parseDateLoose(mStart[1], new Date().getFullYear());
        continue;
      }
      var mWeeks = /^总周数\s*[:：]\s*(\d{1,2})/.exec(line);
      if (mWeeks) { out.meta.weekCount = Number(mWeeks[1]); continue; }
      var mSem = /^学期\s*[:：]\s*(.+)$/.exec(line);
      if (mSem) { out.meta.name = mSem[1].trim(); continue; }
      var mName = /^课程名\s*[:：]\s*(.+)$/.exec(line);
      if (mName) { continue; }

      var fields = [];
      var parts = line.split(AR_SEP_RE);
      for (var p = 0; p < parts.length; p++) { fields.push(String(parts[p] || '').trim()); }
      // 兼容 Markdown 风格的「| a | b |」写法：去掉首尾空字段
      while (fields.length && !fields[0]) { fields.shift(); }
      while (fields.length && !fields[fields.length - 1]) { fields.pop(); }

      // 表头行与分隔行
      if (fields.length && /^(课程名|课程|课名|名称|星期|周次)$/.test(fields[0])) { continue; }
      if (fields.length && fields.join('').replace(/[-:—–＝=\s]/g, '') === '') { continue; }

      if (fields.length < 2) {
        // 没有分隔符的单行：先看是不是「调课/停课」这类变动行
        var ovs = parseLooseOverrides(line);
        if (ovs.length) { out.overrides.push(ovs[0]); continue; }
        var lf = parseLooseLine(line, true);
        if (lf) { out.rows.push(lf); }
        continue;
      }

      var head = fields[0];
      // 事件行：考试/讲座/活动 ｜ 标题 ｜ 日期 ｜ 时间 ｜ 地点 ｜ 备注
      var evType = EVENT_WORDS[head];
      if (evType) {
        out.events = out.events || [];
        out.events.push(parseEventFields(evType, fields));
        continue;
      }
      var typeKey = AR_TYPE_WORDS[head];
      if (typeKey) {
        out.overrides.push({
          lineNo: i + 1,
          typeRaw: head, courseName: fields[1] || '', dateRaw: fields[2] || '',
          weekdayRaw: fields[3] || '', periodsRaw: fields[4] || '', place: fields[5] || '',
          reason: fields[6] || '',
          date: null, type: null, weekday: null, periodSegments: null, issues: []
        });
        continue;
      }
      out.rows.push(mapArFields(fields));
    }
    return out;
  }

  /** 整篇扫描：跳过区块标题、表格分隔行、以及学期/节次表里的行 */
  function parseLooseText(text) {
    var lines = String(text || '').split('\n');
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) { continue; }
      if (/^#{1,6}\s/.test(line)) { continue; }
      if (/^\s*<!--/.test(line)) { continue; }
      if (line.replace(/[|\s:-]/g, '') === '') { continue; }
      if (/(节次|开始时间|结束时间|学期名称|开始日期|总周数)/.test(line)) { continue; }
      if (/^\s*[|]?\s*(课程名|课程|星期|周次|地点|老师)\s*[|]/.test(line)) { continue; }  // 表头行
      // 变动行（含日期 + 调课/停课…）交给变动解析器，不要当成课程
      if (/\d{1,4}\s*[-/.]\s*\d{1,2}/.test(line) && /(调课|停课|补课|换教室|换时间|加课|取消|放假)/.test(line)) { continue; }
      var f = parseLooseLine(line, true);
      if (f) { out.push({ fields: f, lineNo: out.length }); }
    }
    return out;
  }

  /** AI 直接给 JSON 数组时（很常见）也能吃下来 */
  function tryJsonRows(text) {
    var t = String(text || '').trim();
    if (t.charAt(0) !== '[' && t.charAt(0) !== '{') { return null; }
    var data;
    try { data = JSON.parse(t); } catch (e) { return null; }
    var arr = null;
    if (Object.prototype.toString.call(data) === '[object Array]') { arr = data; }
    else if (data && Object.prototype.toString.call(data.courses) === '[object Array]') { arr = data.courses; }
    else if (data && Object.prototype.toString.call(data.rows) === '[object Array]') { arr = data.rows; }
    else if (data && Object.prototype.toString.call(data.data) === '[object Array]') { arr = data.data; }
    if (!arr || !arr.length || typeof arr[0] !== 'object') { return null; }

    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var o = arr[i];
      var f = { courseName: '', teachersRaw: '', place: '', weekdayRaw: '', periodsRaw: '', weeksRaw: '', parityRaw: '', note: '' };
      for (var key in o) {
        if (!Object.prototype.hasOwnProperty.call(o, key)) { continue; }
        var v = o[key];
        if (v == null) { continue; }
        var rawIsArr = Object.prototype.toString.call(v) === '[object Array]';
        var k = String(key).toLowerCase();
        var target = jsonField(k);
        if (!target) { continue; }
        var dstKey = (target === 'weekday') ? 'weekdayRaw'
          : (target === 'periods' ? 'periodsRaw'
            : (target === 'weeks' ? 'weeksRaw'
              : (target === 'parity' ? 'parityRaw' : target)));
        if (rawIsArr) {
          v = (dstKey === 'weeksRaw' || dstKey === 'periodsRaw') ? v.join(',') : v.join(';');
        }
        v = String(v).trim();
        if (!v) { continue; }
        if (!f[dstKey]) { f[dstKey] = v; }
      }
      // 兜底：字段名完全看不懂时，用值本身猜
      if (!f.courseName && !f.weekdayRaw) {
        var vals = [];
        for (var k2 in o) {
          if (Object.prototype.hasOwnProperty.call(o, k2) && o[k2] != null) { vals.push(String(o[k2])); }
        }
        var guessed = classifyTokens(splitEmbedded(vals));
        f = guessed;
      }
      out.push(f);
    }
    return out;
  }

  function jsonField(k) {
    var map = {
      courseName: ['课程名', '课程', '课名', '科目', '名称', 'course', 'coursename', 'name', 'subject', 'title'],
      weekday: ['星期', '周几', '星期几', 'weekday', 'week_day', 'dayofweek', 'day_of_week', 'day'],
      periods: ['节次', '节', '时段', 'period', 'periods', 'section', 'sections', '时间', 'time'],
      weeks: ['周次', '周数', 'weeks', 'weeklist', 'week_list', 'week_range', 'weekrange', '周次范围', '周'],
      parity: ['单双周', '周类型', '奇偶', 'parity', 'oddeven'],
      place: ['地点', '教室', '上课地点', '场地', 'location', 'room', 'place', 'classroom'],
      teachersRaw: ['老师', '教师', '授课教师', '任课教师', 'teacher', 'teachers', 'instructor'],
      note: ['备注', '说明', 'note', 'remark', 'comment', 'memo']
    };
    var f, i, bestF = null, bestLen = 0;
    for (f in map) {
      if (!Object.prototype.hasOwnProperty.call(map, f)) { continue; }
      for (i = 0; i < map[f].length; i++) {
        if (k === map[f][i]) { return f; }
      }
    }
    for (f in map) {
      if (!Object.prototype.hasOwnProperty.call(map, f)) { continue; }
      for (i = 0; i < map[f].length; i++) {
        var al = map[f][i];
        if (k.indexOf(al) >= 0 && al.length > bestLen) {
          bestF = f;
          bestLen = al.length;
        }
      }
    }
    return bestF;
  }

  function parseOverrideRow(row, cm, lineNo, refStartDate) {
    var it = {
      lineNo: lineNo + 1,
      courseName: cell(row, cm.ovCourse).trim(),
      dateRaw: cell(row, cm.ovDate),
      typeRaw: cell(row, cm.ovType),
      weekdayRaw: cell(row, cm.ovWeekday),
      periodsRaw: cell(row, cm.ovPeriods),
      place: cell(row, cm.ovPlace),
      reason: cell(row, cm.ovReason),
      date: null, type: null, weekday: null, periodSegments: null,
      issues: []
    };
    if (isEmpty(it.courseName) && isEmpty(it.dateRaw)) { return null; }
    finishOverride(it, refStartDate);
    return it;
  }

  /** 变动行的公共校验（表格路径与宽松路径共用） */
  function finishOverride(it, refStartDate) {
    it.date = parseDateLoose(it.dateRaw, null, refStartDate);
    if (!it.date) {
      it.issues.push({ code: 'E050', level: 'error', message: '第 ' + (it.lineNo || '?') + ' 条变动：日期无法识别（“' + it.dateRaw + '”）。' });
    }
    var tv = norm(it.typeRaw);
    for (var k in TYPE_MAP) {
      if (!Object.prototype.hasOwnProperty.call(TYPE_MAP, k)) { continue; }
      if (tv.indexOf(k) >= 0) { it.type = TYPE_MAP[k]; break; }
    }
    if (!it.type) {
      it.issues.push({ code: 'E051', level: 'error', message: '第 ' + (it.lineNo || '?') + ' 条变动：类型无法识别（“' + it.typeRaw + '”）。' });
    }
    if (it.type && it.type !== 'cancel') {
      it.weekday = parseWeekday(it.weekdayRaw);
      if (!isEmpty(it.periodsRaw)) {
        it.periodSegments = parsePeriods(it.periodsRaw);
        if (!it.periodSegments || it.periodSegments.start < 1 || it.periodSegments.end > 20) {
          it.issues.push({ code: 'W150', level: 'warn', message: '第 ' + (it.lineNo || '?') + ' 条变动：节次无法解析或超出范围（“' + it.periodsRaw + '”）。' });
          it.periodSegments = null;
        }
      } else {
        it.periodSegments = null;
      }
      if (it.type === 'makeup' || it.type === 'add') {
        if (!it.weekday && it.date) { it.weekday = U.weekdayOf(U.parseDateKey(it.date)); }
      }
    }
    return it;
  }

  /** 宽松：从整篇文字里找「日期 + 调课/停课/补课…」的行（跳过管道分隔的课程行） */
  function parseLooseOverrides(text, refStartDate) {
    var lines = String(text || '').split('\n');
    var out = [];
    var RE_DATE = /(\d{4}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}日?|\d{1,2}\s*[-/.]\s*\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*日?)/;
    var RE_TYPE = /(调课|停课|补课|换教室|换时间|加课|取消|放假|补上)/;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || /^#{1,6}\s/.test(line)) { continue; }
      if (AR_SEP_RE.test(line)) {
        var segs = line.split(AR_SEP_RE);
        var headTok = '';
        for (var si = 0; si < segs.length; si++) {
          var cand = String(segs[si] || '').trim();
          if (cand) { headTok = cand; break; }
        }
        if (!AR_TYPE_WORDS[headTok] && !TYPE_MAP[headTok]) { continue; }
      }
      var dm = RE_DATE.exec(line);
      var tm = RE_TYPE.exec(line);
      if (!dm || !tm) { continue; }
      var rest = line.replace(dm[0], ' ').replace(tm[0], ' ');
      var f = classifyTokens(splitEmbedded(splitLoose(rest)));
      var reason = '';
      var rm = /(?:原因|备注)\s*[:：]?\s*(.+)$/.exec(line);
      if (rm) { reason = rm[1].trim(); } else if (f.note) { reason = f.note; }
      var it = {
        lineNo: i + 1,
        courseName: f.courseName || '',
        dateRaw: dm[0],
        typeRaw: tm[0],
        weekdayRaw: f.weekdayRaw || '',
        periodsRaw: f.periodsRaw || '',
        place: f.place || '',
        reason: reason,
        date: null, type: null, weekday: null, periodSegments: null,
        issues: []
      };
      finishOverride(it, refStartDate);
      out.push(it);
    }
    return out;
  }

  /** C200 / C220 / C221：全两两配对 + 按 (行对, 星期) 聚合周次与节次 */
  function detectConflicts(rows, weekCount) {
    var out = [];
    var occ = {};
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r.weekday || !r.periodSegments || !r.weeks || !r.weeks.weeks.length) { continue; }
      var weeks = r.weeks.weeks;
      var segs = r.periodSegments.segments;
      for (var w = 0; w < weeks.length; w++) {
        for (var s = 0; s < segs.length; s++) {
          for (var p = segs[s][0]; p <= segs[s][1]; p++) {
            var key = weeks[w] + '|' + r.weekday + '|' + p;
            if (!occ[key]) { occ[key] = []; }
            occ[key].push(i);
          }
        }
      }
    }
    var groups = {};
    var order = [];
    for (var key2 in occ) {
      if (!Object.prototype.hasOwnProperty.call(occ, key2)) { continue; }
      var list = occ[key2];
      if (list.length < 2) { continue; }
      var parts = key2.split('|');
      var wkNo = Number(parts[0]);
      var wdNo = Number(parts[1]);
      var pNo = Number(parts[2]);
      for (var i0 = 0; i0 < list.length; i0++) {
        for (var j0 = i0 + 1; j0 < list.length; j0++) {
          var a = list[i0], b = list[j0];
          if (a === b) { continue; }
          if (a > b) { var tmp = a; a = b; b = tmp; }
          var ra = rows[a], rb = rows[b];
          var code;
          if (ra.courseName === rb.courseName) {
            code = (!isEmpty(ra.place) && !isEmpty(rb.place) && ra.place !== rb.place) ? 'C220' : 'C221';
          } else {
            code = 'C200';
          }
          var sig = code + '|' + a + '|' + b + '|' + wdNo;
          if (!groups[sig]) {
            groups[sig] = {
              code: code, a: a, b: b, wd: wdNo, weeks: [], periods: []
            };
            order.push(sig);
          }
          groups[sig].weeks.push(wkNo);
          groups[sig].periods.push(pNo);
        }
      }
    }
    for (var gi = 0; gi < order.length; gi++) {
      var g = groups[order[gi]];
      var rowA = rows[g.a], rowB = rows[g.b];
      var wLabel = formatWeekLabelShort(g.weeks);
      var pSpan = formatPeriodSpan(g.periods);
      var msg;
      if (g.code === 'C200') {
        msg = wLabel + ' ' + U.WEEKDAY_NAMES[g.wd] + ' 第 ' + pSpan + ' 节：'
          + rowA.courseName + ' 与 ' + rowB.courseName + ' 时间冲突';
      } else if (g.code === 'C220') {
        msg = '「' + rowA.courseName + '」' + wLabel + ' ' + U.WEEKDAY_NAMES[g.wd]
          + ' 第 ' + pSpan + ' 节出现两个地点：' + rowA.place + ' / ' + rowB.place + '（是换教室还是重复？）';
      } else {
        msg = '「' + rowA.courseName + '」' + wLabel + ' ' + U.WEEKDAY_NAMES[g.wd]
          + ' 第 ' + pSpan + ' 节存在重复排课';
      }
      out.push({
        code: g.code, level: 'conflict', kind: 'internal-conflict',
        message: msg,
        rowIndex: g.b, otherRowIndex: g.a
      });
    }
    return out;
  }

  function sortedWeeksSig(list) {
    return (list || []).slice().sort(function (x, y) { return x - y; }).join('.');
  }

  function formatPeriodSpan(periods) {
    if (!periods || !periods.length) { return ''; }
    var arr = [];
    var seenP = {};
    for (var i = 0; i < periods.length; i++) {
      if (!seenP[periods[i]]) { seenP[periods[i]] = true; arr.push(periods[i]); }
    }
    arr.sort(function (a, b) { return a - b; });
    var parts = [], s = arr[0], prev = arr[0];
    for (var j = 1; j <= arr.length; j++) {
      var cur = arr[j];
      if (cur !== prev + 1) {
        parts.push(s === prev ? String(s) : (s + '-' + prev));
        s = cur;
      }
      prev = cur;
    }
    return parts.join(',');
  }

  function formatWeekLabelShort(weeks) {
    var arr = [];
    var seenW = {};
    for (var i = 0; i < weeks.length; i++) {
      if (!seenW[weeks[i]]) { seenW[weeks[i]] = true; arr.push(weeks[i]); }
    }
    arr.sort(function (a, b) { return a - b; });
    if (AR.Store && AR.Store.compressWeeks) {
      return '第 ' + AR.Store.compressWeeks(arr) + ' 周';
    }
    return '第 ' + arr.join(',') + ' 周';
  }

  /**
   * 检测新解析行与目标已有学期课程的交叉时间冲突（仅警告 C230，不阻断导入）
   */
  function detectExistingConflicts(rows, existingState, targetSemesterId) {
    U = AR.Util;
    var out = [];
    if (!rows || !rows.length || !existingState || !targetSemesterId) { return out; }
    var sem = AR.Store.semesterById ? AR.Store.semesterById(targetSemesterId) : null;
    if (!sem) {
      var sems = existingState.semesters || [];
      for (var si = 0; si < sems.length; si++) {
        if (sems[si] && !sems[si].deletedAt && sems[si].id === targetSemesterId) { sem = sems[si]; break; }
      }
    }
    var semWeeks = (sem && sem.weekCount) || 20;
    var courseById = {};
    var courses = existingState.courses || [];
    for (var c = 0; c < courses.length; c++) {
      var crs = courses[c];
      if (!crs || crs.deletedAt) { continue; }
      if (String(crs.semesterId || '') === String(targetSemesterId)) { courseById[crs.id] = crs; }
    }
    var occ = {};
    var blocks = existingState.blocks || [];
    var i, w, s, p;
    for (i = 0; i < blocks.length; i++) {
      var blk = blocks[i];
      if (!blk || blk.deletedAt || !courseById[blk.courseId]) { continue; }
      var exWeeks = (AR.Schedule && AR.Schedule.expandWeeks)
        ? AR.Schedule.expandWeeks(blk, semWeeks)
        : (blk.weeks || []);
      var exWeeksSig = sortedWeeksSig(exWeeks);
      for (w = 0; w < exWeeks.length; w++) {
        for (p = blk.periodStart; p <= blk.periodEnd; p++) {
          var k = exWeeks[w] + '|' + blk.weekday + '|' + p;
          if (!occ[k]) { occ[k] = []; }
          occ[k].push({ course: courseById[blk.courseId], block: blk, weeksSig: exWeeksSig });
        }
      }
    }

    var pairOrder = [];
    var pairs = {};
    for (i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r || hasError(r.issues || [])) { continue; }
      if (!r.weekday || !r.periodSegments || !r.weeks || !r.weeks.weeks.length) { continue; }
      var rWeeks = r.weeks.weeks;
      var rWeeksSig = sortedWeeksSig(rWeeks);
      var segs = r.periodSegments.segments;
      for (w = 0; w < rWeeks.length; w++) {
        for (s = 0; s < segs.length; s++) {
          var seg = segs[s];
          for (p = seg[0]; p <= seg[1]; p++) {
            var hits = occ[rWeeks[w] + '|' + r.weekday + '|' + p];
            if (!hits) { continue; }
            for (var h = 0; h < hits.length; h++) {
              var hit = hits[h];
              // 幂等重复导入同一门同一时间段：更新地点/老师不算冲突
              if (hit.course.name === r.courseName
                && hit.block.weekday === r.weekday
                && hit.block.periodStart === seg[0]
                && hit.block.periodEnd === seg[1]
                && hit.weeksSig === rWeeksSig) {
                continue;
              }
              var pKey = i + '|' + hit.block.id;
              if (!pairs[pKey]) {
                pairs[pKey] = {
                  rowIndex: i, row: r,
                  course: hit.course, block: hit.block,
                  weeks: [], periods: []
                };
                pairOrder.push(pKey);
              }
              pairs[pKey].weeks.push(rWeeks[w]);
              pairs[pKey].periods.push(p);
            }
          }
        }
      }
    }

    for (i = 0; i < pairOrder.length; i++) {
      var item = pairs[pairOrder[i]];
      var pRange = formatPeriodSpan(item.periods);
      var wLabel = formatWeekLabelShort(item.weeks);
      out.push({
        code: 'C230',
        level: 'warn',
        kind: 'existing-conflict',
        rowIndex: item.rowIndex,
        existingBlockId: item.block.id,
        existingCourseId: item.course.id,
        existingCourseName: item.course.name,
        message: '「' + item.row.courseName + '」与已有课「' + item.course.name + '」时间冲突（'
          + U.WEEKDAY_NAMES[item.row.weekday] + ' 第 ' + pRange + ' 节，' + wLabel + '）'
      });
    }
    return out;
  }

  /** 根据开学日期自动生成一个不重名的学期名称（如「2026 秋季学期」） */
  function autoSemesterName(startDate, semesters) {
    var d = startDate ? U.parseDateKey(startDate) : null;
    if (!d) { d = new Date(); }
    var y = d.getFullYear();
    var m = d.getMonth() + 1;
    var base;
    if (m === 1) { base = (y - 1) + ' 秋季学期'; }
    else if (m >= 2 && m <= 7) { base = y + ' 春季学期'; }
    else { base = y + ' 秋季学期'; }

    var used = {};
    var list = semesters || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && !list[i].deletedAt && list[i].name) {
        used[String(list[i].name).trim()] = true;
      }
    }
    if (!used[base]) { return base; }
    var n = 2;
    while (used[base + ' (' + n + ')']) { n++; }
    return base + ' (' + n + ')';
  }

  /* ── 转成可写入的数据（含连堂课合并） ────────────────────── */

  /**
   * 把解析结果转成实体；只处理「没有 error 的行」。
   * options:
   *   · mergeMode: 'auto' | 'never'
   *   · targetMode: 'new' | 'merge' | 'replace'（默认 'merge'，兼容历史调用）
   *   · targetSemesterId: 指定写入的已有学期 id（targetMode 为 merge/replace 时）
   *   · clonePeriodsFromSemesterId: 新建学期且文本未带节次表时，优先从该学期继承作息
   * 返回 { semester, periods, teachers, locations, courses, blocks, overrides, events,
   *        mergedCount, suggestions, targetMode, targetSemesterId, isNewSemester, periodsInherited }
   */
  function toEntities(parsed, existingState, options) {
    U = AR.Util;
    options = options || {};
    var nowIso = new Date().toISOString();
    var targetMode = options.targetMode || 'merge';
    var curSem = existingState ? AR.Store.currentSemester() : null;
    var sem = null;
    if (targetMode !== 'new' && existingState) {
      if (options.targetSemesterId) {
        var semList = existingState.semesters || [];
        for (var si = 0; si < semList.length; si++) {
          if (semList[si] && !semList[si].deletedAt && semList[si].id === options.targetSemesterId) {
            sem = semList[si];
            break;
          }
        }
      }
      if (!sem && !options.targetSemesterId) { sem = curSem; }
    }
    var refSem = sem || curSem;
    var weekCount = (parsed.semester && parsed.semester.weekCount) || (refSem ? refSem.weekCount : 20);
    var teacherMap = {}, locationMap = {};
    var i, j;
    if (existingState) {
      for (i = 0; i < existingState.teachers.length; i++) {
        if (existingState.teachers[i] && !existingState.teachers[i].deletedAt) {
          teacherMap[existingState.teachers[i].name] = existingState.teachers[i];
        }
      }
      for (i = 0; i < existingState.locations.length; i++) {
        if (existingState.locations[i] && !existingState.locations[i].deletedAt) {
          locationMap[existingState.locations[i].raw] = existingState.locations[i];
        }
      }
    }

    var out = {
      semester: null, periods: [], teachers: [], locations: [],
      courses: [], blocks: [], overrides: [], events: [], mergedCount: 0, suggestions: [],
      targetMode: targetMode, targetSemesterId: null, isNewSemester: false, periodsInherited: false
    };

    if (targetMode === 'new') {
      var newSemId = U.uid();
      var newStart = (parsed.semester && parsed.semester.startDate) || U.dateKey(U.mondayOf(new Date()));
      var rawNewName = (parsed.semester && parsed.semester.name) ? String(parsed.semester.name).trim() : '';
      var newName = rawNewName || autoSemesterName(newStart, existingState ? existingState.semesters : null);
      out.semester = {
        id: newSemId,
        name: newName,
        startDate: newStart,
        weekCount: (parsed.semester && parsed.semester.weekCount) || (curSem ? curSem.weekCount : 20),
        isCurrent: true,
        holidays: [],
        updatedAt: nowIso
      };
      out.isNewSemester = true;
      out.targetSemesterId = newSemId;
    } else {
      var targetId = sem ? sem.id : U.uid();
      out.targetSemesterId = targetId;
      if (parsed.semester && (parsed.semester.startDate || parsed.semester.name || parsed.semester.weekCount)) {
        if (sem || parsed.semester.startDate) {
          out.semester = {
            id: targetId,
            name: (parsed.semester.name && String(parsed.semester.name).trim()) || (sem ? sem.name : '我的学期'),
            startDate: parsed.semester.startDate || (sem ? sem.startDate : null),
            weekCount: parsed.semester.weekCount || (sem ? sem.weekCount : 20),
            isCurrent: sem ? !!sem.isCurrent : true,
            holidays: sem ? (sem.holidays || []) : [],
            updatedAt: nowIso
          };
        }
      }
    }

    var finalSemId = out.semester ? out.semester.id : out.targetSemesterId;
    out.targetSemesterId = finalSemId;

    if (parsed.periods.length) {
      for (i = 0; i < parsed.periods.length; i++) {
        var p = parsed.periods[i];
        out.periods.push({
          id: U.uid(), semesterId: finalSemId,
          index: p.index, label: p.label, start: p.start, end: p.end, updatedAt: nowIso
        });
      }
    } else if (targetMode === 'new') {
      // 新建学期未带节次表：优先继承当前学期的作息时间，没有则用系统默认表
      var srcSemId = options.clonePeriodsFromSemesterId || (curSem ? curSem.id : null);
      var srcPeriods = [];
      if (existingState && srcSemId && Array.isArray(existingState.periods)) {
        for (i = 0; i < existingState.periods.length; i++) {
          var ep = existingState.periods[i];
          if (ep && !ep.deletedAt && ep.semesterId === srcSemId) { srcPeriods.push(ep); }
        }
      }
      if (srcPeriods.length) {
        srcPeriods.sort(function (a, b) { return (a.index || 0) - (b.index || 0); });
        for (i = 0; i < srcPeriods.length; i++) {
          var sp = srcPeriods[i];
          out.periods.push({
            id: U.uid(), semesterId: finalSemId,
            index: sp.index, label: sp.label || ('第' + sp.index + '节'),
            start: sp.start, end: sp.end, updatedAt: nowIso
          });
        }
        out.periodsInherited = true;
      } else if (AR.Store && AR.Store.makePeriods) {
        out.periods = AR.Store.makePeriods(finalSemId);
      }
    }

    var courseMap = {};
    var blocks = [];

    for (i = 0; i < parsed.rows.length; i++) {
      var r = parsed.rows[i];
      if (hasError(r.issues)) { continue; }
      if (!r.weekday || !r.periodSegments || !r.weeks || !r.weeks.weeks.length) { continue; }

      // 老师
      var tNames = String(r.teachersRaw || '').split(/[;；,，、\/]/);
      var tIds = [];
      for (j = 0; j < tNames.length; j++) {
        var tname = tNames[j].trim();
        if (isEmpty(tname)) { continue; }
        if (!teacherMap[tname]) {
          teacherMap[tname] = { id: U.uid(), name: tname, note: '', contact: '', updatedAt: nowIso };
          out.teachers.push(teacherMap[tname]);
        }
        tIds.push(teacherMap[tname].id);
      }

      // 地点
      var locIds = [];
      if (!isEmpty(r.place)) {
        var placeRaw = r.place.trim();
        if (!locationMap[placeRaw]) {
          var parsedPlace = parsePlaceParts(placeRaw, existingState ? existingState.settings.integration : {});
          locationMap[placeRaw] = {
            id: U.uid(), raw: placeRaw, building: parsedPlace.building, campus: parsedPlace.campus,
            university: parsedPlace.university, city: parsedPlace.city, room: parsedPlace.room,
            navQueryOverride: '', updatedAt: nowIso
          };
          out.locations.push(locationMap[placeRaw]);
        }
        locIds.push(locationMap[placeRaw].id);
      }

      // 课程（仅 merge 模式下且同学期未删除的同名课复用 id；跨学期或 replace 绝不复用旧 course.id，只复用配色）
      var targetSemId = out.targetSemesterId;
      var key = r.courseName;
      if (!courseMap[key]) {
        var exist = null, colorRef = null;
        if (existingState && Array.isArray(existingState.courses)) {
          for (var ci = 0; ci < existingState.courses.length; ci++) {
            var ec = existingState.courses[ci];
            if (!ec || ec.deletedAt || ec.name !== r.courseName) { continue; }
            if (!colorRef) { colorRef = ec; }
            if (targetMode === 'merge' && String(ec.semesterId || '') === String(targetSemId || '')) {
              exist = ec;
              break;
            }
          }
        }
        // 颜色优先级：AI 从原图认出来的颜色 > 已有活同名课的颜色 > 按名字自动分配
        var colorKey = r.color || (exist ? exist.colorKey : (colorRef ? colorRef.colorKey : nameColorKey(r.courseName)));
        courseMap[key] = {
          id: exist ? exist.id : U.uid(),
          semesterId: targetSemId,
          name: r.courseName,
          teacherIds: tIds.slice(),
          defaultLocationId: locIds.length ? locIds[0] : null,
          colorKey: colorKey,
          tags: [], note: r.note && !isEmpty(r.note) ? r.note : '',
          updatedAt: nowIso
        };
        out.courses.push(courseMap[key]);
      } else {
        // 合并老师、地点与空缺备注
        for (j = 0; j < tIds.length; j++) {
          if (courseMap[key].teacherIds.indexOf(tIds[j]) < 0) { courseMap[key].teacherIds.push(tIds[j]); }
        }
        if (!courseMap[key].defaultLocationId && locIds.length) { courseMap[key].defaultLocationId = locIds[0]; }
        if (!courseMap[key].note && r.note && !isEmpty(r.note)) { courseMap[key].note = r.note; }
      }

      // 一个课程行可能含多段（如 1,3）；课程级备注只落 course.note，不再写入 block.note（避免每周重复成本次备注）
      for (j = 0; j < r.periodSegments.segments.length; j++) {
        var seg = r.periodSegments.segments[j];
        blocks.push({
          id: U.uid(),
          courseId: courseMap[key].id,
          courseName: r.courseName,
          weekday: r.weekday,
          periodStart: seg[0],
          periodEnd: seg[1],
          weekMode: r.weekMode || 'custom',
          weeks: (r.weeks.weeks || []).slice(),
          locationIds: locIds.slice(),
          teacherIds: tIds.slice(),
          isConsecutive: false,
          segments: null,
          updatedAt: nowIso
        });
      }
    }

    // 连堂课自动合并（规则见规划文档 §6.8）
    var mode = options.mergeMode || 'auto';
    if (mode !== 'never') {
      var res = AR.Schedule.mergeConsecutive(blocks, weekCount);
      out.blocks = res.merged;
      out.suggestions = res.suggestions;
      out.mergedCount = blocks.length - res.merged.length;
    } else {
      out.blocks = blocks;
    }
    for (i = 0; i < out.blocks.length; i++) { delete out.blocks[i].courseName; delete out.blocks[i].mergedIds; }

    // 调课与停课
    for (i = 0; i < parsed.overrides.length; i++) {
      var ov = parsed.overrides[i];
      if (hasError(ov.issues)) { continue; }
      var target = courseMap[ov.courseName];
      if (!target) {
        // 仅在 merge 模式下查找同一目标学期里未删除的已有课程，绝不跨学期匹配
        if (targetMode === 'merge' && existingState && Array.isArray(existingState.courses)) {
          var ovSemId = String(out.targetSemesterId || '');
          for (j = 0; j < existingState.courses.length; j++) {
            var oc = existingState.courses[j];
            if (oc && !oc.deletedAt && String(oc.semesterId || '') === ovSemId && oc.name === ov.courseName) {
              target = oc;
              break;
            }
          }
        }
      }
      if (!target) {
        issuesPushNotFound(parsed, ov);
        continue;
      }
      var ovLocIds = [];
      if (!isEmpty(ov.place)) {
        var praw = ov.place.trim();
        if (!locationMap[praw]) {
          var pp = parsePlaceParts(praw, existingState ? existingState.settings.integration : {});
          locationMap[praw] = {
            id: U.uid(), raw: praw, building: pp.building, campus: pp.campus,
            university: pp.university, city: pp.city, room: pp.room,
            navQueryOverride: '', updatedAt: nowIso
          };
          out.locations.push(locationMap[praw]);
        }
        ovLocIds.push(locationMap[praw].id);
      }
      // 按 (courseId, date) 的星期与周次自动绑定匹配的 blockId，使导入的 cancel/move/time/room 真正生效
      var matchedBlockId = null;
      var ovD = ov.date ? U.parseDateKey(ov.date) : null;
      if (ov.type !== 'makeup' && ov.type !== 'add' && ovD) {
        var ovWd = U.weekdayOf(ovD);
        var semStartKey = (out.semester && out.semester.startDate) || (refSem && refSem.startDate) || null;
        var semStartD = semStartKey ? U.parseDateKey(semStartKey) : null;
        var ovWk = semStartD ? AR.Schedule.weekNumber(ovD, { startDate: semStartKey, weekCount: weekCount }) : 0;
        var candBlocks = out.blocks.slice();
        if (targetMode === 'merge' && existingState && Array.isArray(existingState.blocks)) {
          for (var ebi = 0; ebi < existingState.blocks.length; ebi++) {
            if (existingState.blocks[ebi] && !existingState.blocks[ebi].deletedAt) { candBlocks.push(existingState.blocks[ebi]); }
          }
        }
        for (var cbi = 0; cbi < candBlocks.length; cbi++) {
          var cb = candBlocks[cbi];
          if (!cb || cb.courseId !== target.id || cb.weekday !== ovWd) { continue; }
          if (ovWk > 0) {
            var cbWks = AR.Schedule.expandWeeks(cb, weekCount);
            if (cbWks.indexOf(ovWk) < 0) { continue; }
          }
          matchedBlockId = cb.id;
          break;
        }
      }
      var computedNewDate = null;
      if (ov.type === 'move' && ovD && ov.weekday) {
        computedNewDate = U.dateKey(U.addDays(U.mondayOf(ovD), ov.weekday - 1));
      }
      if (ov.type === 'move' && computedNewDate && computedNewDate !== ov.date && matchedBlockId) {
        out.overrides.push({
          id: U.uid(), courseId: target.id, blockId: matchedBlockId,
          date: ov.date, type: 'cancel',
          newDate: null, newNote: null, newNoteCleared: true,
          reason: ov.reason || '调课',
          updatedAt: nowIso
        });
        out.overrides.push({
          id: U.uid(), courseId: target.id, blockId: matchedBlockId,
          date: computedNewDate, type: 'move',
          origDate: ov.date,
          newDate: computedNewDate,
          newWeekday: ov.weekday || null,
          newPeriodStart: ov.periodSegments ? ov.periodSegments.start : null,
          newPeriodEnd: ov.periodSegments ? ov.periodSegments.end : null,
          newLocationIds: ovLocIds, newNote: '', reason: ov.reason || '',
          updatedAt: nowIso
        });
      } else {
        out.overrides.push({
          id: U.uid(), courseId: target.id, blockId: matchedBlockId,
          date: ov.date, type: ov.type,
          origDate: (ov.type === 'move' && computedNewDate && computedNewDate !== ov.date) ? ov.date : null,
          newDate: computedNewDate,
          newWeekday: ov.weekday || null,
          newPeriodStart: ov.periodSegments ? ov.periodSegments.start : null,
          newPeriodEnd: ov.periodSegments ? ov.periodSegments.end : null,
          newLocationIds: ovLocIds, newNote: '', reason: ov.reason || '',
          updatedAt: nowIso
        });
      }
    }

    // 特殊事件（考试 / 讲座 / 活动）
    var evs = parsed.events || [];
    for (i = 0; i < evs.length; i++) {
      var e = evs[i];
      if (!e.date) { continue; }
      out.events.push({
        id: U.uid(), title: e.title, type: e.type || 'other', date: e.date,
        start: e.start || '', end: e.end || '', place: e.place || '', note: e.note || '',
        star: (e.type || 'other') === 'exam',
        showOnTimetable: true,
        archived: false,
        semesterId: out.targetSemesterId || '',
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    return out;
  }

  function issuesPushNotFound(parsed, ov) {
    parsed.issues.push({
      code: 'E040', level: 'warn',
      message: '变动记录里的「' + ov.courseName + '」在课程表中找不到对应课程，已跳过该条（把课程补进「## 课程」表后可重新导入）。'
    });
  }

  function hasError(list) {
    for (var i = 0; i < list.length; i++) { if (list[i].level === 'error') { return true; } }
    return false;
  }

  /** 简单地点结构化：保留原始文本，同时猜出楼栋/校区/教室号 */
  function parsePlaceParts(raw, integration) {
    var s = AR.Location.normalizePlace(raw);
    var room = '';
    var m = /(教室|课室|机房|实验室|报告厅|阶梯教室|智慧教室|多媒体)[^ ]*/g.exec(s);
    if (m) { room = m[0]; }
    else {
      var m2 = /([A-Za-z]?\d{3,4}|[东西南北]?\d-\d{2,3}|[A-Z]-\d{3})\s*$/.exec(s);
      if (m2) { room = m2[1]; }
    }
    var out = {
      room: room,
      building: '',
      campus: (integration && integration.campus) || '',
      city: (integration && integration.city) || '',
      university: (integration && integration.university) || ''
    };
    var bm = /([^\s]{1,12}?(楼|馆|中心|教学楼|实验楼|体育馆|图书馆))/.exec(s);
    if (bm) { out.building = bm[1]; }
    return out;
  }

  /**
   * 合并到当前数据（导入应用时调用）
   */
  function applyEntities(entities, state) {
    var i;
    var targetMode = entities.targetMode || 'merge';
    var semId = (entities.semester && entities.semester.id)
      || entities.targetSemesterId
      || (state.settings && state.settings.schedule && state.settings.schedule.currentSemesterId);

    var undoToken = null;
    if (targetMode === 'replace' && semId) {
      undoToken = {
        semesterId: semId,
        prevSemMeta: null,
        prevPeriods: null,
        deleted: { courses: [], blocks: [], overrides: [] },
        added: { courses: [], blocks: [], overrides: [], events: [] }
      };
      var semRec = null;
      for (i = 0; i < (state.semesters || []).length; i++) {
        if (state.semesters[i] && state.semesters[i].id === semId && !state.semesters[i].deletedAt) {
          semRec = state.semesters[i];
          break;
        }
      }
      if (semRec) {
        undoToken.prevSemMeta = {
          name: semRec.name,
          startDate: semRec.startDate,
          weekCount: semRec.weekCount
        };
      }
      if (entities.periods && entities.periods.length) {
        var oldP = [];
        for (i = 0; i < (state.periods || []).length; i++) {
          if (state.periods[i] && state.periods[i].semesterId === semId) {
            oldP.push(JSON.parse(JSON.stringify(state.periods[i])));
          }
        }
        undoToken.prevPeriods = oldP;
      }
      // 软删除目标学期的旧课程、上课时段与调课记录（保留作业 tasks、特殊事件 events 与未替换的节次表）
      var oldCourseIds = {};
      var coursesArr = state.courses || [];
      for (i = 0; i < coursesArr.length; i++) {
        var c0 = coursesArr[i];
        if (c0 && !c0.deletedAt && String(c0.semesterId || '') === String(semId)) {
          oldCourseIds[c0.id] = 1;
          AR.Store.softDelete('courses', c0);
          undoToken.deleted.courses.push(c0.id);
        }
      }
      var oldBlockIds = {};
      var blocksArr = state.blocks || [];
      for (i = 0; i < blocksArr.length; i++) {
        var b0 = blocksArr[i];
        if (b0 && !b0.deletedAt && oldCourseIds[b0.courseId]) {
          oldBlockIds[b0.id] = 1;
          AR.Store.softDelete('blocks', b0);
          undoToken.deleted.blocks.push(b0.id);
        }
      }
      var ovArr = state.overrides || [];
      for (i = 0; i < ovArr.length; i++) {
        var ov0 = ovArr[i];
        if (ov0 && !ov0.deletedAt && (oldCourseIds[ov0.courseId] || oldBlockIds[ov0.blockId])) {
          AR.Store.softDelete('overrides', ov0);
          undoToken.deleted.overrides.push(ov0.id);
        }
      }
    }

    if (entities.semester) {
      var found = null;
      for (i = 0; i < state.semesters.length; i++) {
        if (state.semesters[i] && state.semesters[i].id === entities.semester.id && !state.semesters[i].deletedAt) {
          found = state.semesters[i];
        }
      }
      if (found) {
        if (entities.semester.name) { found.name = entities.semester.name; }
        if (entities.semester.startDate) { found.startDate = entities.semester.startDate; }
        if (entities.semester.weekCount) { found.weekCount = entities.semester.weekCount; }
        found.updatedAt = entities.semester.updatedAt;
      } else {
        for (i = 0; i < state.semesters.length; i++) {
          if (state.semesters[i] && state.semesters[i].isCurrent) {
            state.semesters[i].isCurrent = false;
          }
        }
        state.semesters.push(entities.semester);
        state.settings.schedule.currentSemesterId = entities.semester.id;
      }
    }
    if (entities.periods.length && semId) {
      // 安全合并同一学期的节次表（按 index 原地更新保留 id，多余旧节次软删记墓碑，不物理丢失）
      if (!Array.isArray(state.periods)) { state.periods = []; }
      var existByIdx = {};
      for (i = 0; i < state.periods.length; i++) {
        var ep0 = state.periods[i];
        if (ep0 && ep0.semesterId === semId) {
          if (!ep0.deletedAt || !existByIdx[ep0.index]) {
            existByIdx[ep0.index] = ep0;
          }
        }
      }
      var seenPIdx = {};
      for (i = 0; i < entities.periods.length; i++) {
        var inp = entities.periods[i];
        seenPIdx[inp.index] = true;
        var curP = existByIdx[inp.index];
        if (curP) {
          var pIso = (AR.Store && AR.Store.stampAfter) ? AR.Store.stampAfter(curP.deletedAt || curP.updatedAt) : inp.updatedAt;
          if (curP.deletedAt) { delete curP.deletedAt; }
          curP.label = inp.label;
          curP.start = inp.start;
          curP.end = inp.end;
          curP.updatedAt = pIso;
        } else {
          state.periods.push(inp);
        }
      }
      for (i = 0; i < state.periods.length; i++) {
        var oldP0 = state.periods[i];
        if (oldP0 && oldP0.semesterId === semId && !oldP0.deletedAt && !seenPIdx[oldP0.index]) {
          if (AR.Store && AR.Store.softDelete) { AR.Store.softDelete('periods', oldP0); }
          else { oldP0.deletedAt = oldP0.updatedAt || new Date().toISOString(); }
        }
      }
    }
    /**
     * v0.2.2：老师 / 地点 / 课程按名字（地点按原文）复用，
     * 并把「对方的 id → 本地 id」记下来 —— 不然同一份课表导入第二遍时，
     * 课程会被合并、时段却还挂着对方那门课的 id，变成一堆
     * 「界面上看不见、数据里越攒越多」的孤儿时段。
     */
    var simpleTables = ['teachers', 'locations', 'courses'];
    var keyFns = {
      teachers: function (r) { return r.name ? ('n:' + r.name) : null; },
      locations: function (r) { return r.raw ? ('r:' + r.raw) : null; },
      courses: function (r) { return r.name ? ('n:' + r.name + '|' + (r.semesterId || '')) : null; }
    };
    var idMap = { teacher: {}, location: {}, course: {}, block: {} };
    for (var t = 0; t < simpleTables.length; t++) {
      var name = simpleTables[t];
      var single = name.replace(/s$/, '');
      if (!Array.isArray(state[name])) { state[name] = []; }
      var byKey = {};
      for (i = 0; i < state[name].length; i++) {
        var rec = state[name][i];
        if (!rec || rec.deletedAt) { continue; }
        var rk = keyFns[name](rec);
        if (rk && byKey[rk] === undefined) { byKey[rk] = rec; }
      }
      for (i = 0; i < entities[name].length; i++) {
        var incoming = entities[name][i];
        var ik = keyFns[name](incoming);
        var hit = ik ? byKey[ik] : null;
        if (hit) {
          idMap[single][incoming.id] = hit.id;
          if (name === 'courses' && incoming.note) { hit.note = incoming.note; hit.updatedAt = incoming.updatedAt; }
        } else {
          state[name].push(incoming);
          if (ik) { byKey[ik] = incoming; }
          idMap[single][incoming.id] = incoming.id;
          if (undoToken && name === 'courses') { undoToken.added.courses.push(incoming.id); }
        }
      }
    }

    /** 同一条时段的内容指纹：课程 + 星期 + 节次 + 周次 */
    function blockFingerprint(b) {
      return [b.courseId, b.weekday, b.periodStart, b.periodEnd, b.weekMode || 'all',
        (b.weeks || []).slice().sort(function (x, y) { return x - y; }).join('.')].join('|');
    }

    // 时段：重复导入同一门课时不再加一条，而是把地点 / 老师更新过去（跳过回收站中已删除时段）
    if (!Array.isArray(state.blocks)) { state.blocks = []; }
    var haveBlocks = {};
    for (i = 0; i < state.blocks.length; i++) {
      if (!state.blocks[i] || state.blocks[i].deletedAt) { continue; }
      haveBlocks[blockFingerprint(state.blocks[i])] = state.blocks[i];
    }
    for (i = 0; i < entities.blocks.length; i++) {
      var blk = entities.blocks[i];
      var mapped = {
        id: blk.id,
        courseId: idMap.course[blk.courseId] || blk.courseId,
        weekday: blk.weekday, periodStart: blk.periodStart, periodEnd: blk.periodEnd,
        weekMode: blk.weekMode, weeks: (blk.weeks || []).slice(),
        locationIds: (blk.locationIds || []).map(function (x) { return idMap.location[x] || x; }),
        teacherIds: (blk.teacherIds || []).map(function (x) { return idMap.teacher[x] || x; }),
        isConsecutive: !!blk.isConsecutive, segments: blk.segments || null,
        updatedAt: blk.updatedAt
      };
      var fp = blockFingerprint(mapped);
      var exists = haveBlocks[fp];
      if (exists) {
        idMap.block[blk.id] = exists.id;
        if (mapped.locationIds.length) { exists.locationIds = mapped.locationIds; exists.locationCleared = false; }
        if (mapped.teacherIds.length) { exists.teacherIds = mapped.teacherIds; exists.teacherCleared = false; }
        exists.updatedAt = mapped.updatedAt;
        continue;
      }
      idMap.block[blk.id] = mapped.id;
      haveBlocks[fp] = mapped;
      state.blocks.push(mapped);
      if (undoToken) { undoToken.added.blocks.push(mapped.id); }
    }

    // 变动记录（调课 / 停课 …）：同课程同日期同类型只留一条（跳过已删）
    if (!Array.isArray(state.overrides)) { state.overrides = []; }
    var haveOv = {};
    for (i = 0; i < state.overrides.length; i++) {
      var o0 = state.overrides[i];
      if (!o0 || o0.deletedAt) { continue; }
      haveOv[[o0.courseId, o0.date, o0.type].join('|')] = true;
    }
    for (i = 0; i < entities.overrides.length; i++) {
      var ov = entities.overrides[i];
      var ovCopy = JSON.parse(JSON.stringify(ov));
      ovCopy.courseId = idMap.course[ov.courseId] || ov.courseId;
      if (ovCopy.blockId) { ovCopy.blockId = idMap.block[ovCopy.blockId] || ovCopy.blockId; }
      if (Array.isArray(ovCopy.newLocationIds)) {
        ovCopy.newLocationIds = ovCopy.newLocationIds.map(function (x) { return idMap.location[x] || x; });
      }
      var ovKey = [ovCopy.courseId, ovCopy.date, ovCopy.type].join('|');
      if (haveOv[ovKey]) { continue; }
      haveOv[ovKey] = true;
      state.overrides.push(ovCopy);
      if (undoToken) { undoToken.added.overrides.push(ovCopy.id); }
    }

    // 特殊事件（考试 / 讲座）：同日期同时间同标题同类型只留一条（跳过已删）
    if (!Array.isArray(state.events)) { state.events = []; }
    var haveEv = {};
    for (i = 0; i < state.events.length; i++) {
      var e0 = state.events[i];
      if (!e0 || e0.deletedAt) { continue; }
      haveEv[[e0.date, e0.start || '', e0.type || '', e0.title || ''].join('|')] = true;
    }
    for (i = 0; i < entities.events.length; i++) {
      var ev = entities.events[i];
      var evKey = [ev.date, ev.start || '', ev.type || '', ev.title || ''].join('|');
      if (haveEv[evKey]) { continue; }
      haveEv[evKey] = true;
      if (!ev.semesterId && semId) { ev.semesterId = semId; }
      state.events.push(ev);
      if (undoToken) { undoToken.added.events.push(ev.id); }
    }
    /**
     * v0.2.2：课表里有第 13 节甚至更晚的课，但节次表只到第 12 节 ——
     * 这些课会变成「没有时间」，周表左栏也是空的。这里按实际用到的最大节次自动补齐。
     */
    var added = AR.Store.syncPeriodsToUsage(semId || null);
    // 导入的课挂在别的学期上（比如刚清空过数据）：把当前学期切过去，别让界面空着
    if (targetMode !== 'new') {
      AR.Store.ensureCurrentSemesterHasData(semId || null);
    }
    AR.Store.save(true);
    return { state: state, periodsAdded: added || 0, semesterId: semId || null, undoToken: undoToken };
  }

  /**
   * 撤销一次「覆盖原课表」导入：
   * 软删除本次新写入的实体（保留墓碑），并恢复覆盖前被软删的旧课程 / 时段 / 调课 / 学期信息。
   */
  function undoReplace(undoToken, state) {
    if (!undoToken || !state) { return false; }
    var i, idMap, arr, id;
    var addEnts = ['events', 'overrides', 'blocks', 'courses'];
    for (var t = 0; t < addEnts.length; t++) {
      var ent = addEnts[t];
      var ids = (undoToken.added && undoToken.added[ent]) || [];
      if (!ids.length) { continue; }
      idMap = {};
      for (i = 0; i < ids.length; i++) { idMap[ids[i]] = true; }
      arr = state[ent] || [];
      for (i = 0; i < arr.length; i++) {
        if (arr[i] && !arr[i].deletedAt && idMap[arr[i].id]) {
          AR.Store.softDelete(ent, arr[i]);
        }
      }
    }

    var del = undoToken.deleted || {};
    var delC = del.courses || [];
    for (i = 0; i < delC.length; i++) { AR.Store.restore('courses', delC[i]); }
    var delB = del.blocks || [];
    for (i = 0; i < delB.length; i++) { AR.Store.restore('blocks', delB[i]); }
    var delO = del.overrides || [];
    for (i = 0; i < delO.length; i++) { AR.Store.restore('overrides', delO[i]); }

    if (undoToken.prevSemMeta && undoToken.semesterId) {
      var sems = state.semesters || [];
      for (i = 0; i < sems.length; i++) {
        if (sems[i] && sems[i].id === undoToken.semesterId && !sems[i].deletedAt) {
          sems[i].name = undoToken.prevSemMeta.name;
          sems[i].startDate = undoToken.prevSemMeta.startDate;
          sems[i].weekCount = undoToken.prevSemMeta.weekCount;
          sems[i].updatedAt = new Date().toISOString();
          break;
        }
      }
    }
    if (undoToken.prevPeriods && undoToken.semesterId) {
      var prevById = {};
      for (i = 0; i < undoToken.prevPeriods.length; i++) {
        if (undoToken.prevPeriods[i] && undoToken.prevPeriods[i].id) {
          prevById[undoToken.prevPeriods[i].id] = undoToken.prevPeriods[i];
        }
      }
      var keptP = [];
      for (i = 0; i < (state.periods || []).length; i++) {
        var sp0 = state.periods[i];
        if (!sp0) { continue; }
        if (sp0.semesterId !== undoToken.semesterId) { keptP.push(sp0); continue; }
        if (prevById[sp0.id]) {
          var rp = JSON.parse(JSON.stringify(prevById[sp0.id]));
          rp.updatedAt = (AR.Store && AR.Store.stampAfter) ? AR.Store.stampAfter(sp0.updatedAt || sp0.deletedAt || rp.updatedAt) : new Date().toISOString();
          keptP.push(rp);
          delete prevById[sp0.id];
        } else if (!sp0.deletedAt) {
          if (AR.Store && AR.Store.softDelete) { AR.Store.softDelete('periods', sp0); }
          else { sp0.deletedAt = new Date().toISOString(); }
          keptP.push(sp0);
        } else {
          keptP.push(sp0);
        }
      }
      for (var pid in prevById) {
        if (Object.prototype.hasOwnProperty.call(prevById, pid)) {
          var missP = JSON.parse(JSON.stringify(prevById[pid]));
          missP.updatedAt = (AR.Store && AR.Store.stampAfter) ? AR.Store.stampAfter(missP.updatedAt) : new Date().toISOString();
          keptP.push(missP);
        }
      }
      state.periods = keptP;
    }
    AR.Store.save(true);
    return true;
  }

  /* ── 示例文本（界面上「填入示例」用） ────────────────────── */

  var SEP = AR.Const.FMT_SEP;

  function sampleStart() {
    var d = AR.Util.mondayOf(new Date());
    return AR.Util.dateKey(d);
  }

  function sampleDate(offsetDays) {
    var d = AR.Util.addDays(AR.Util.mondayOf(new Date()), offsetDays);
    return AR.Util.dateKey(d);
  }

  /** 自定义文本格式示例（同时也是「填入示例文本」与演示课表的数据源） */
  var SAMPLE = [
    AR.Const.FMT_HEADER,
    '开学日期：' + sampleStart(),
    '总周数：20',
    ['高等数学A', '周一', '1-2', '1-16', 'XX大学 信息楼 305教室', '张三', '需带教材'].join(SEP),
    ['高等数学A', '周一', '3-4', '1-16', 'XX大学 信息楼 305教室', '张三', '连堂'].join(SEP),
    ['大学物理', '周三', '5-6', '双周', 'XX大学 物理楼 实验2-101', '李四;王五', '实验课'].join(SEP),
    ['英语视听说', '周五', '3-4', '单周', 'XX大学 文科楼 401', '?', '需确认老师'].join(SEP),
    ['体育', '周四', '7-8', '1-16', 'XX大学 体育场', '赵老师', '需带运动鞋'].join(SEP),
    ['数据结构', '周二', '1-2', '1-8,10-16', '信息楼305', '陈老师', '需确认地点'].join(SEP),
    ['数据结构', '周二', '3-4', '双周', 'XX大学 机房 302', '陈老师', '实验课'].join(SEP),
    ['调课', '高等数学A', sampleDate(35), '周四', '1-2', 'XX大学 信息楼 201', '国庆假期调休'].join(SEP),
    ['停课', '大学物理', sampleDate(21)].join(SEP),
    ['补课', '体育', sampleDate(42), '周日', '7-8', 'XX大学 体育场', '补第3周课程'].join(SEP)
  ].join('\n');

  /** 空数据时的演示课表（设置 → 数据里有「载入演示课表」） */
  function demoEntities(state) {
    var parsed = parse(SAMPLE, { weekCount: 20 });
    return toEntities(parsed, state || null, { mergeMode: 'auto' });
  }

  AR.MdParse = {
    parse: parse,
    toEntities: toEntities,
    applyEntities: applyEntities,
    undoReplace: undoReplace,
    stripFences: stripFences,
    parseWeekday: parseWeekday,
    parsePeriods: parsePeriods,
    parseWeeks: parseWeeks,
    parseDateLoose: parseDateLoose,
    detectConflicts: detectConflicts,
    detectExistingConflicts: detectExistingConflicts,
    parsePlaceParts: parsePlaceParts,
    sample: SAMPLE,
    demoEntities: demoEntities,
    PARSE_VERSION: 'ar-txt-1.0'
  };
})();

