/* ──────────────────────────────────────────────────────────────
   Allegro · 核心逻辑（无 UI 依赖，可单独测试）
   包含：工具函数 / 数据仓库 / 课表计算 / 地点解析 / 固定提示词
   规则与《Allegro 产品与架构规划 v0.2.0》一致。
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

var APP_VERSION = '0.6.0c';
  var APP_VERSION_CODE = 101;
  var APP_BUILD_TIME = '2026-12-29 17:26';
  var SCHEMA_VERSION = 1;
  var STORAGE_KEY = 'abbeyroad.state.v1';
  var LAYOUT_KEY = 'abbeyroad.layout.v1';

  /* ── 工具 ─────────────────────────────────────────────────── */

  function uid() {
    var t = Date.now().toString(36).toUpperCase();
    var r = '';
    var chars = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    for (var i = 0; i < 10; i++) { r += chars.charAt(Math.floor(Math.random() * chars.length)); }
    return t + r;
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function dateKey(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function timeKey(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

  function parseDateKey(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) { return null; }
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) { return null; }
    return dt;
  }

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }

  /** 相差几天（只按自然日算，忽略时分秒；b 在未来为正数） */
  function daysBetween(a, b) {
    return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / 86400000);
  }

  /** 周一 = 1 … 周日 = 7 */
  function weekdayOf(d) { return ((d.getDay() + 6) % 7) + 1; }

  /** 取某天所在周的周一 */
  function mondayOf(d) {
    var x = startOfDay(d);
    return addDays(x, 1 - weekdayOf(x));
  }

  function hmToMinutes(hm) {
    var m = /^(\d{1,2}):(\d{2})$/.exec((hm || '').trim());
    if (!m) { return null; }
    var h = Number(m[1]), min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) { return null; }
    return h * 60 + min;
  }

  function minutesToHM(min) {
    var m = ((min % 1440) + 1440) % 1440;
    return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function deepCopy(o) { return JSON.parse(JSON.stringify(o)); }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      if (t) { clearTimeout(t); }
      t = setTimeout(function () { t = null; fn.apply(self, args); }, ms);
    };
  }

  var WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

  /* ── 常量 ─────────────────────────────────────────────────── */

  var PALETTE = [
    { key: 'blue',   hex: '#5B8DEF', name: '雾蓝' },
    { key: 'green',  hex: '#2FB37A', name: '苔绿' },
    { key: 'orange', hex: '#E8843C', name: '暖橙' },
    { key: 'purple', hex: '#7C6EE6', name: '紫藤' },
    { key: 'red',    hex: '#E5484D', name: '砖红' },
    { key: 'teal',   hex: '#1FA8A0', name: '青碧' },
    { key: 'amber',  hex: '#D9A22B', name: '琥珀' },
    { key: 'pink',   hex: '#D9649B', name: '藕粉' },
    { key: 'indigo', hex: '#4A6BE0', name: '靛蓝' },
    { key: 'lime',   hex: '#6FA32B', name: '竹青' },
    { key: 'brown',  hex: '#9A6B4F', name: '栗棕' },
    { key: 'slate',  hex: '#5A6072', name: '石墨' }
  ];

  function colorHex(key) {
    // 支持直接存自定义颜色（导入时由 AI 从原图识别出来的 #RRGGBB）
    if (typeof key === 'string' && key.charAt(0) === '#') { return key; }
    for (var i = 0; i < PALETTE.length; i++) { if (PALETTE[i].key === key) { return PALETTE[i].hex; } }
    return PALETTE[0].hex;
  }

  /**
   * 把任意值安全地变成 CSS 颜色：合法的 #RGB/#RGBA/#RRGGBB/#RRGGBBAA 原样返回，
   * 其他（色名 / 空值 / 脏数据）统一兜底成雾蓝 #5B8DEF。
   * 签名与兜底色是 UI 的依赖，不可改。
   */
  function cssColor(v) {
    var s = String(v == null ? '' : v);
    return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : '#5B8DEF';
  }

  /* ── 特殊事件（考试 / 讲座 / 活动）：不属于课表节次，单独一张表 ── */
  var EVENT_TYPES = [
    { key: 'exam', label: '考试', hex: '#E5484D', mark: '考' },
    { key: 'lecture', label: '讲座', hex: '#4C78D4', mark: '讲' },
    { key: 'activity', label: '活动', hex: '#2A9D8F', mark: '活' },
    { key: 'other', label: '其他', hex: '#B59CE0', mark: '事' }
  ];
  var OLD_BUILTIN_HEX = { exam: '#E5484D', lecture: '#7C6EE6', activity: '#1FA8A0', other: '#D9A22B' };

  function eventType(key) {
    var list = (state && Object.prototype.toString.call(state.types) === '[object Array]') ? state.types : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === key && !list[i].deletedAt) { return list[i]; }
    }
    for (var j = 0; j < EVENT_TYPES.length; j++) { if (EVENT_TYPES[j].key === key) { return EVENT_TYPES[j]; } }
    return EVENT_TYPES[EVENT_TYPES.length - 1];   // 无类型 / 未知 / 已删类型 → 「其他」
  }

  /**
   * 日程类型（v0.4.0）：内置 考试/讲座/活动/其他 + 用户自建。
   * state.types 每条与 EVENT_TYPES 同构 { key, label, hex, mark }，
   * 所以老代码里 eventType(x).label / .hex 一行不用改。
   */
  var BUILTIN_TYPE_EPOCH = '1970-01-01T00:00:00.000Z';
  var BUILTIN_TYPE_V2_EPOCH = '2026-01-01T00:00:00.000Z';
  function isBuiltInTypeKey(key) {
    for (var i = 0; i < EVENT_TYPES.length; i++) { if (EVENT_TYPES[i].key === key) { return true; } }
    return false;
  }
  function isCanonicalBuiltInRec(t) {
    if (!t) { return false; }
    var k = String(t.key || t.id || '');
    return isBuiltInTypeKey(k) && (!t.id || t.id === k);
  }
  function isBuiltInHexOld(key, hex) {
    return !!(key && OLD_BUILTIN_HEX[key] && String(hex || '').toUpperCase() === OLD_BUILTIN_HEX[key]);
  }
  function builtInDefByKey(key) {
    for (var i = 0; i < EVENT_TYPES.length; i++) { if (EVENT_TYPES[i].key === key) { return EVENT_TYPES[i]; } }
    return null;
  }
  function matchBuiltInSlot(t) {
    if (!t) { return ''; }
    if (isBuiltInTypeKey(t.key)) { return t.key; }
    if (t._conflict && isBuiltInTypeKey(t._conflict.originId)) { return t._conflict.originId; }
    var lbl = String(t.label || '').trim();
    for (var i = 0; i < EVENT_TYPES.length; i++) {
      if (EVENT_TYPES[i].label === lbl) { return EVENT_TYPES[i].key; }
    }
    return '';
  }
  function normalizeBuiltInTypes(list) {
    if (Object.prototype.toString.call(list) !== '[object Array]') { return []; }
    for (var k = 0; k < list.length; k++) {
      var cur = list[k];
      if (!cur) { continue; }
      if (!cur.key && cur.id) { cur.key = cur.id; }
      if (!cur.id && cur.key) { cur.id = cur.key; }
      if (!cur.updatedAt) { cur.updatedAt = (cur.builtIn || isBuiltInTypeKey(cur.key)) ? BUILTIN_TYPE_EPOCH : '2020-01-01T00:00:00.000Z'; }
    }
    for (var i = 0; i < EVENT_TYPES.length; i++) {
      var b = EVENT_TYPES[i], existing = null;
      for (var j = 0; j < list.length; j++) {
        var r = list[j];
        if (r && r.key === b.key && r.id === b.key) { existing = r; break; }
      }
      if (!existing) {
        for (j = 0; j < list.length; j++) {
          if (list[j] && list[j].key === b.key && !list[j].deletedAt) {
            existing = list[j];
            existing.id = b.key;
            break;
          }
        }
      }
      if (!existing) {
        list.push({
          id: b.key, key: b.key, label: b.label, hex: b.hex, mark: b.mark,
          builtIn: true, updatedAt: BUILTIN_TYPE_V2_EPOCH
        });
      } else {
        existing.id = b.key;
        existing.key = b.key;
        existing.builtIn = true;
        if (existing.deletedAt) { delete existing.deletedAt; }
        if (!existing.label) { existing.label = b.label; }
        if (!existing.hex) { existing.hex = b.hex; }
        if (!existing.mark) { existing.mark = existing.label ? existing.label.charAt(0) : b.mark; }
        if (!existing.updatedAt || existing.updatedAt === BUILTIN_TYPE_EPOCH) {
          if (!existing.hex || isBuiltInHexOld(b.key, existing.hex)) { existing.hex = b.hex; }
          existing.updatedAt = BUILTIN_TYPE_V2_EPOCH;
        }
      }
    }
    return list;
  }
  function stripBuiltInTypeTombstones(st) {
    if (!st || !Array.isArray(st.tombstones) || !st.tombstones.length) { return; }
    var kept = [];
    for (var i = 0; i < st.tombstones.length; i++) {
      var tb = st.tombstones[i];
      if (tb && tb.entity === 'types' && isBuiltInTypeKey(tb.id)) { continue; }
      kept.push(tb);
    }
    if (kept.length !== st.tombstones.length) { st.tombstones = kept; }
  }
  function typeEnsure() {
    if (!state) { return []; }
    if (Object.prototype.toString.call(state.types) !== '[object Array]') { state.types = []; }
    normalizeBuiltInTypes(state.types);
    stripBuiltInTypeTombstones(state);
    return state.types;
  }

  /** 将内置日程类型恢复默认名称、颜色与角标 */
  function typeResetBuiltIn(key) {
    typeEnsure();
    var def = null;
    for (var i = 0; i < EVENT_TYPES.length; i++) {
      if (EVENT_TYPES[i].key === key) { def = EVENT_TYPES[i]; break; }
    }
    if (!def) { return null; }
    var rec = null;
    for (var j = 0; j < state.types.length; j++) {
      if (state.types[j] && (state.types[j].key === key || state.types[j].id === key)) { rec = state.types[j]; break; }
    }
    if (!rec) {
      rec = { id: def.key, key: def.key, builtIn: true, updatedAt: BUILTIN_TYPE_EPOCH };
      state.types.push(rec);
    }
    if (rec.deletedAt) { delete rec.deletedAt; clearTomb('types', rec.id); }
    rec.id = def.key;
    rec.key = def.key;
    rec.label = def.label;
    rec.hex = def.hex;
    rec.mark = def.mark;
    rec.builtIn = true;
    rec.updatedAt = stampAfter(rec.updatedAt);
    save(true);
    return rec;
  }
  /** 还活着的类型（已删的进回收站，不参与显示；日程会自动退回「其他」） */
  function typeList() { return liveOnly(typeEnsure()); }

  /** 新建 / 改名 / 改色用户类型；key 不传 = 新建 */
  function typeUpsert(patch) {
    typeEnsure();
    patch = patch || {};
    var now = new Date().toISOString();
    var rec = null;
    if (patch.key) {
      for (var i = 0; i < state.types.length; i++) {
        if (state.types[i] && (state.types[i].key === patch.key || state.types[i].id === patch.key)) { rec = state.types[i]; break; }
      }
    }
    if (!rec) {
      var newKey = patch.key || uid();
      rec = { id: newKey, key: newKey, label: '', hex: '#5B8DEF', mark: '事', custom: true, createdAt: now, updatedAt: now };
      state.types.push(rec);
    } else {
      rec.id = rec.key || rec.id;
      rec.key = rec.id;
      if (rec.deletedAt) {
        delete rec.deletedAt;
        clearTomb('types', rec.id);
      }
      rec.updatedAt = stampAfter(rec.updatedAt);
    }
    if (patch.label != null) { rec.label = String(patch.label).slice(0, 12); rec.mark = rec.label.charAt(0) || '事'; }
    if (patch.hex != null) { rec.hex = patch.hex; }
    save(true);
    return rec;
  }

  /**
   * 删除用户类型（内置的删不掉）：软删除（进回收站）。
   * 日程上的 type key **改成 'other' 之外一律不动** ——
   * 这样恢复类型后，相关日程会自动回到这个类型（不用二次返工）。
   */
  function typeRemove(key) {
    typeEnsure();
    for (var i = 0; i < EVENT_TYPES.length; i++) { if (EVENT_TYPES[i].key === key) { return false; } }
    var rec = null;
    for (var j = 0; j < state.types.length; j++) {
      if (state.types[j] && (state.types[j].key === key || state.types[j].id === key) && !state.types[j].deletedAt) { rec = state.types[j]; }
    }
    if (!rec) { return false; }
    rec.id = rec.id || rec.key;
    rec.key = rec.key || rec.id;
    softDelete('types', rec);
    save(true);
    return true;
  }

  /** 默认 12 节作息（可在设置里改） */
  var OLD_PERIOD_TIMES = [
    ['08:00', '08:45'], ['08:55', '09:40'], ['10:00', '10:45'], ['10:55', '11:40'],
    ['14:00', '14:45'], ['14:55', '15:40'], ['16:00', '16:45'], ['16:55', '17:40'],
    ['19:00', '19:45'], ['19:55', '20:40'], ['20:50', '21:35'], ['21:45', '22:30']
  ];
  function defaultPeriodTimes() {
    return [
      ['08:00', '08:45'], ['08:50', '09:35'], ['10:00', '10:45'], ['10:50', '11:35'],
      ['13:30', '14:15'], ['14:20', '15:05'], ['15:30', '16:15'], ['16:20', '17:05'],
      ['18:00', '18:45'], ['18:50', '19:35'], ['19:40', '20:25'], ['20:30', '22:00']
    ];
  }

  function makePeriods(semesterId) {
    var times = defaultPeriodTimes();
    var out = [];
    for (var i = 0; i < times.length; i++) {
      out.push({
        id: uid(), semesterId: semesterId, index: i + 1,
        label: '第' + (i + 1) + '节', start: times[i][0], end: times[i][1],
        updatedAt: new Date().toISOString()
      });
    }
    return out;
  }

  /** 现有节次表是不是「上一版默认作息」（是的话升级时可以安全换成新默认） */
  function isOldDefaultPeriods(periods) {
    if (!periods || periods.length !== OLD_PERIOD_TIMES.length) { return false; }
    var sorted = periods.slice().sort(function (a, b) { return a.index - b.index; });
    for (var i = 0; i < sorted.length; i++) {
      if (sorted[i].index !== i + 1) { return false; }
      if (sorted[i].start !== OLD_PERIOD_TIMES[i][0]) { return false; }
      if (sorted[i].end !== OLD_PERIOD_TIMES[i][1]) { return false; }
    }
    return true;
  }

  /* ── 固定提示词（与规划文档 §10 一致） ────────────────────── */

  /* 自定义文本格式 AR-TXT v1：
     一行一门课，字段用「全角竖线 ｜」分隔（半角 | 也认），
     不依赖 Markdown 表格，复制粘贴时不会被对齐/换行搞坏。 */
  var PROMPT_VERSION = 'ar-txt-1.1.0';
  var FMT_SEP = '｜';
  var FMT_HEADER = 'Allegro 课表 v1';
  var PROMPT_TEXT = [
    '把这张课表整理成下面的纯文本格式，直接输出文本，不要表格、不要解释。',
    '',
    FMT_HEADER,
    '开学日期：2026-09-07',
    '高等数学' + FMT_SEP + '周一' + FMT_SEP + '1-2' + FMT_SEP + '1-16' + FMT_SEP + 'XX大学 信息楼305' + FMT_SEP + '张三' + FMT_SEP + '需带教材' + FMT_SEP + '蓝',
    '大学物理' + FMT_SEP + '周三' + FMT_SEP + '5-6' + FMT_SEP + '双周' + FMT_SEP + 'XX大学 物理楼101' + FMT_SEP + '李四' + FMT_SEP + '' + FMT_SEP + '橙',
    '考试' + FMT_SEP + '高等数学 期中' + FMT_SEP + '2026-11-12' + FMT_SEP + '14:00-16:00' + FMT_SEP + 'XX大学 信息楼305' + FMT_SEP + '闭卷',
    '',
    '规则：',
    '1. 第一行照抄「' + FMT_HEADER + '」，第二行写开学日期（不知道就写 ?）。',
    '2. 每门课一行，字段顺序固定：课程名' + FMT_SEP + '星期' + FMT_SEP + '节次' + FMT_SEP + '周次' + FMT_SEP + '地点' + FMT_SEP + '老师' + FMT_SEP + '备注' + FMT_SEP + '颜色。',
    '3. 字段之间用全角竖线 ' + FMT_SEP + ' 分隔（复制成半角 | 也没关系）；没有的字段留空，例如：英语' + FMT_SEP + '周五' + FMT_SEP + '3-4' + FMT_SEP + '1-16' + FMT_SEP + '文科楼401。',
    '4. 星期写 周一…周日；节次写 1-2（连堂也这样写，两行相邻的 1-2 和 3-4 会自动合并）；周次写 1-16、单周、双周 或 全周。',
    '5. 调课/停课另起一行：调课' + FMT_SEP + '课程名' + FMT_SEP + '2026-10-08' + FMT_SEP + '周四' + FMT_SEP + '1-2' + FMT_SEP + '新地点' + FMT_SEP + '原因；停课' + FMT_SEP + '课程名' + FMT_SEP + '2026-10-01。',
    '6. 颜色：照着原图里这门课的颜色写（红/橙/黄/绿/青/蓝/紫/粉/棕/灰，或 #RRGGBB）。看不清就留空，App 会自动分配。',
    '7. 考试、讲座、活动这类不在课表里的事件另起一行：类型（考试/讲座/活动）' + FMT_SEP + '标题' + FMT_SEP
      + '日期(YYYY-MM-DD)' + FMT_SEP + '时间(14:00-16:00，可空)' + FMT_SEP + '地点' + FMT_SEP + '备注。',
    '8. 不要输出表格、不要输出解释、不要编造看不清的内容（写 ? 即可）。'
  ].join('\n');

  /* ── 数据仓库 ─────────────────────────────────────────────── */

  function defaultSettings(semesterId) {
    return {
      appearance: {
        theme: 'system', accent: '#5B8DEF', glassLevel: 'medium',
        animationSpeed: 1,
        /** 流畅模式：full 关闭（全效果）/ lite 标准（砍光效）/ min 深度（再砍 3D 与错峰） */
        perfMode: 'full',
        /** 减少动态效果：默认 false（开启或跟随系统时砍掉装饰动效、保留毛玻璃） */
        reduceMotion: false,
        /** 底栏胶囊样式：glass 默认纯净毛玻璃 / outline 开发者可选纯描边 */
        tabPillStyle: 'glass',
        /** 电脑端左侧栏滑块动画：默认 false（原版高亮样式），开发者选项可开启 */
        railPillAnim: false,
        /** 弹窗上下栏样式：frost 默认实时磨砂 / feather 边缘渐变羽化 */
        modalBarStyle: 'frost',
        /**
         * 背景：
         *   plain    = 纯色（--bg-base，默认），干净且零额外合成开销
         *   gradient = 用主题色的极淡渐变，给界面留一点层次
         */
        bgStyle: 'plain',
        /**
         * 作业逾期强调（v0.5.2，设置 → 外观）：
         *   both（默认）= 红底白字 + 行左侧竖条；solid / bar / bold 只取其中一种
         */
        overdueStyle: 'both',
      heatSize: 'sm',
        fontScale: 'normal'
      },
      /**
       * leftHand：左手模式。「左右」布局下把两栏对调
       * （「最近的课」挪到左边，本周概览 + 今日日程 挪到右边），
       * 让常用的大卡片落在左手拇指够得到的那一侧。
       */
      layout: { preset: 'dual-horizontal', followDeviceSuggestion: true, leftHand: false },
      schedule: {
        currentSemesterId: semesterId,
        weekStartDay: 1,
        autoMergeConsecutive: 'auto',
        semesterIsolation: { tasks: true, tasks2: false, quickTodos: false, events: false }
      },
      /**
       * 「最近的课」按离上课时间切状态色（全部可在设置里改）：
       *   near = 距上课 ≤ nearMin 分钟（默认 15，红色 + 加粗边框）
       *   soon = 距上课 ≤ soonMin 分钟（默认 30，黄色 + 加粗边框）
       *   live = 正在上课（蓝色 + 加粗边框）
       *   其它情况保持课程自己的颜色、边框不加粗
       */
      nextAlert: {
        enabled: true, nearMin: 15, soonMin: 30, thickBorder: true,
        colors: { near: '#E5484D', soon: '#D9A22B', live: '#5B8DEF' }
      },
      haptics: { enabled: true, intensity: 'medium' },
      notifications: {
        enabled: false,
        defaultOffset: 15,
        /* v0.5.1：每日定时提醒 */
        daily: {
          enabled: false,
          times: ['07:30', '21:00'],
          mode: 'pending',
          skipWhenDone: true,
          includeEvents: true,
          weekdaysOnly: false,
          /* v0.5.1c：通知形式 + 无计划任务 + 条数上限 */
          form: 'summary',        /* summary | byType | each */
          includeUnplanned: false,
          maxPerNotify: 3,
          maxEachItems: 8,
          eventReminders: true,
          quietEnabled: true,
          quietStart: '23:00',
          quietEnd: '07:30',
          quietPierce: true
        },
        /* v0.5.1：个性化覆盖（只存与全局不同的部分） */
        overrides: { v: 1, courses: {}, tasks: {}, taskDates: {}, eventTypes: {}, events: {} },
        smart: {
          aiEnabled: true,
          mode: 'full',
          tone: 'natural',
          lastPreset: 'natural',
          prefText: '',
          soulMd: '',
          contextMd: '',
          refreshPolicy: 'onChange',
          thinkingLevel: 'auto',
          nearHours: 48,
          radarDays: 30,
          radarExam: true,
          radarLongTask: true,
          relayDays: 7,
          mergeConsec: true,
          mergeWinMin: 15,
          antiRepeatKeep: 5,
          scopeClass: true,
          scopeEvent: true,
          scopeHw: true,
          scopeTask: true
        }
      },
      /**
       * 实验性功能（开关和设置都在 开发者模式 里，普通设置页看不到）。
       * customTab：导入完课表后，把底栏 / 左侧栏的「导入」标签换成「模块」页 ——
       * 作业、长期任务、作业统计… 按 modules 的顺序自由组合。
       */
      experimental: {
        /**
         * v0.4.0：默认开启 —— 导入过课表之后，底栏「导入」直接变成「我的」。
         * 开关仍在 设置 → 我的页面 里，用户可以关掉换回「导入」。
         */
        customTab: { enabled: true, modules: ['focus', 'tasks', 'homework', 'weekgrid'] }
      },
      integration: {
        university: '', campus: '', city: '', navApp: 'system',
        trimRoom: true, keepCampus: true, autoPrependUniversity: true,
        appendCityWhenAmbiguous: true, onlineTreatAsNoNav: true,
        /**
         * 闹钟 / 系统日历的提前量（分钟）：默认 15 —— 上课前十几分钟响，
         * 才有时间从宿舍走到教室。0 = 就用上课时间本身。可在设置 → 系统集成 调整。
         */
        earlyMinutes: 15
      },
      onboardingCompletedAt: null,
      sync: { conflictPolicy: 'keepBoth' }
    };
  }

  function defaultState() {
    var semId = uid();
    var now = new Date();
    return {
      schemaVersion: SCHEMA_VERSION,
      kind: 'abbeyroad.sync',
      exportedAt: null,
      appVersion: APP_VERSION,
      device: { id: uid(), name: '', platform: '' },
      settings: defaultSettings(semId),
      semesters: [{
        id: semId, name: '我的学期', startDate: dateKey(mondayOf(now)),
        weekCount: 20, isCurrent: true, holidays: [], keyDates: [],
        updatedAt: now.toISOString()
      }],
      periods: makePeriods(semId),
      teachers: [], locations: [], courses: [], blocks: [], overrides: [],
      events: [],       // v0.4.0 起统一叫「日程」：{ title,date,start,end,place,type,star,showOnTimetable,note }
      types: [],        // 日程类型（内置 + 用户自建），migrate 里补内置
      tasks: [],                 // 作业条目（从「本次备注」里识别出来的，见 parseNoteTasks）
      tasks2: [],                // 统一任务表（打卡 / 累计目标）
      /**
       * 长期任务（v0.3.7）：志愿时长、阅读量这类"一点点攒"的任务。
       * 每条 { id, name, unit, target, colorKey, showInToday, entries:[{id,amount,at,note}] }
       * 进度 = entries 里 amount 的合计（今日 / 本周 / 累计 分别算），不写死一个数字，
       * 这样"记一笔"之后随时能改、能删，也不会和作业条目混在一起。
       */
      longTasks: [],
      /**
       * 倒计时（v0.3.8b）：自定义日期倒数，比如「四六级」「放假」。
       * 每条 { id, title, date: 'YYYY-MM-DD' }。属于随手记的数据，
       * 跨设备合并（MERGE_TABLES）暂不参与，本地跟着 localStorage 走。
       */
      countdowns: [],
      /**
       * 待办速记（v0.3.8b）：不进作业系统的临时小清单。
       * 每条 { id, text, done, at }。同上，只存本地。
       */
      quickTodos: [],
      reminders: [], promptTemplates: [{
        id: 'default', version: PROMPT_VERSION, title: '默认课表整理提示词',
        body: PROMPT_TEXT, isDefault: true
      }],
      tombstones: []
    };
  }

  var state = null;
  var saveTimer = null;
  /** 上一次写 localStorage 是否失败（配额满 / 隐私模式）；storeStatus() 给界面用 */
  var saveFailed = false;

  function load() {
    var raw = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.kind === 'abbeyroad.sync') {
          state = migrate(parsed);
        } else {
          try { localStorage.setItem(STORAGE_KEY + '.broken.' + new Date().toISOString(), raw); } catch (e0) { /* 备份失败就跳过 */ }
          try { if (AR.UI && AR.UI.toast) { AR.UI.toast('存档格式异常，已备份原始数据'); } } catch (e0b) { /* UI 还没加载 */ }
        }
      }
    } catch (e) {
      /**
       * v0.4.4：解析失败时不能直接换新数据 —— 下一次 save() 就会把原始存档覆盖掉，
       * 用户的课表彻底没了。先把原始串另存一份（失败就算了，至少不阻断启动），
       * 提示用户，再退回默认数据。
       */
      if (raw) {
        try { localStorage.setItem(STORAGE_KEY + '.broken.' + new Date().toISOString(), raw); } catch (e1) { /* 备份失败就跳过 */ }
        try { if (AR.UI && AR.UI.toast) { AR.UI.toast('存档损坏，已备份原始数据'); } } catch (e2) { /* UI 还没加载 */ }
      }
      console.warn('读取本地数据失败，改用新数据', e);
      state = defaultState();
    }
    if (!state) { state = defaultState(); }
    captureSettingsSnap(state);
    if (AR.History && AR.History._resetCommittedBaseline) {
      try { AR.History._resetCommittedBaseline(); } catch (e3a) { }
    }
    if (AR.History && AR.History._scheduleBaseline) {
      try { AR.History._scheduleBaseline(); } catch (e3) { }
    }
    return state;
  }

  /* ══════════════════════════════════════════════════════════════
     备注分层 + 作业条目（v0.3.4）

     备注两层：
       本次备注 = 单次记录 override(blockId,date).newNote —— 只影响那一天
       本课备注 = course.note                             —— 这门课所有时段
     作业条目从「本次备注」里识别，单独存一张 tasks 表（可选同步），
     划掉状态因此不会污染备注原文。
     ══════════════════════════════════════════════════════════════ */

  /** 作业识别：带列表符号的行（- * • 1. ① [ ] ✓ 之类） */
  var TASK_PREFIX = /^\s*(?:[-*•·‣▪–—]+|\(\d+\)|\d+[.、)]|[①②③④⑤⑥⑦⑧⑨⑩]|\[\s?\]|\[[xX✓]\]|□|√|✓|☐)\s*/;
  /** 作业关键词：只在「智能识别」模式下用来兜住没写列表符号的行 */
  var TASK_KEYWORDS = /(作业|练习|习题|实验|报告|论文|复习|预习|提交|截止|背诵|抄写|阅读|听力|上机|编程|画图|做完|改写|总结)/;

  /**
   * 作业设置（设置 → 作业与日程）：总开关 + 识别方式 + 默认截止日。
   * dueLeadDays（v0.5.2）：
   *   -1 = 不自动设；0 = 下次上课当天；1 = 前一天（默认）；2 = 前两天。
   *   只作用于「备注识别出来的新条目」，手动添加仍走留空 + 一键。
   */
  function homeworkSettings(s) {
    var src = (s || state) || {};
    var hw = (src.settings && src.settings.schedule && src.settings.schedule.homework) || {};
    var lead = (hw.dueLeadDays == null) ? 1 : Math.round(Number(hw.dueLeadDays));
    if (!isFinite(lead)) { lead = 1; }
    lead = Math.max(-1, Math.min(7, lead));
    return {
      on: hw.on !== false,
      mode: hw.mode === 'smart' ? 'smart' : 'line',
      groupByCourse: hw.groupByCourse !== false,  // v0.3.7：作业按课程分组（默认开，可在设置里关）
      dueLeadDays: lead                          // v0.5.2：默认截止日 = 下次上课日 - N 天
    };
  }

  function normTaskText(t) { return String(t || '').replace(/\s+/g, ' ').trim(); }

  /**
   * 把一段「本次备注」拆成作业条目。
   *   mode = 'line'  → 一行算一条（默认，所见即所得）
   *   mode = 'smart' → 只收"带列表符号"或"命中作业关键词"的行
   * `[x]` / `√` 开头的行直接算已完成。
   */
  function parseNoteTasks(text, mode) {
    var lines = String(text || '').split(/\r?\n/);
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i];
      if (!raw || !raw.trim()) { continue; }
      var m = raw.match(TASK_PREFIX);
      var body = (m ? raw.slice(m[0].length) : raw).trim();
      if (!body) { continue; }
      var done = !!(m && (/\[[xX✓]\]/.test(m[0]) || /[√✓]/.test(m[0])));
      if (mode === 'smart' && !m && !TASK_KEYWORDS.test(body)) { continue; }
      out.push({ text: body, done: done });
    }
    return out;
  }

  /**
   * 学期数据隔离设置（默认仅作业按学期隔离，可在设置 → 学期管理里自定义）
   */
  var ISOLATION_TABLES = ['tasks', 'tasks2', 'quickTodos', 'events'];

  function normalizeIsolation(raw) {
    raw = (raw && typeof raw === 'object') ? raw : {};
    return {
      tasks: raw.tasks !== false,
      tasks2: raw.tasks2 === true,
      quickTodos: raw.quickTodos === true,
      events: raw.events === true
    };
  }

  function semesterIsolationSettings(st) {
    var src = st || state;
    var sch = src && src.settings && src.settings.schedule;
    return normalizeIsolation(sch && sch.semesterIsolation);
  }

  function unassignedCountOf(table) {
    if (ISOLATION_TABLES.indexOf(table) < 0 || !state) { return 0; }
    var arr = state[table] || [];
    var n = 0;
    for (var i = 0; i < arr.length; i++) {
      var r = arr[i];
      if (!r || isDeleted(r)) { continue; }
      if (table === 'events' && r.archived) { continue; }
      if (table === 'tasks') {
        if (!semesterOfTask(r)) { n++; }
      } else {
        if (!r.semesterId) { n++; }
      }
    }
    return n;
  }

  function setSemesterIsolation(table, enabled, assignUnassigned) {
    if (ISOLATION_TABLES.indexOf(table) < 0) { return { ok: false, assigned: 0 }; }
    if (!state.settings) { state.settings = defaultSettings(uid()); }
    if (!state.settings.schedule) { state.settings.schedule = { currentSemesterId: '', weekStartDay: 1, autoMergeConsecutive: 'auto' }; }
    var iso = normalizeIsolation(state.settings.schedule.semesterIsolation);
    iso[table] = !!enabled;
    state.settings.schedule.semesterIsolation = iso;
    var assigned = 0;
    if (enabled && assignUnassigned) {
      var cur = currentSemester();
      var sid = cur && cur.id;
      if (sid) {
        var arr = state[table] || [];
        for (var i = 0; i < arr.length; i++) {
          var r = arr[i];
          if (!r || isDeleted(r)) { continue; }
          if (table === 'events' && r.archived) { continue; }
          var missing = (table === 'tasks') ? !semesterOfTask(r) : !r.semesterId;
          if (missing) {
            r.semesterId = sid;
            r.updatedAt = stampAfter(r.updatedAt || r.createdAt);
            assigned++;
          }
        }
      }
    }
    save(true);
    return { ok: true, enabled: iso[table], assigned: assigned };
  }

  function semesterDateBounds(sem) {
    if (!sem || !sem.startDate) { return null; }
    var from = parseDateKey(sem.startDate);
    if (!from) { return null; }
    var to = addDays(from, Math.max(1, Number(sem.weekCount) || 20) * 7 - 1);
    return { fromK: dateKey(from), toK: dateKey(to) };
  }

  function semesterScopedCounts(semId) {
    var sem = semesterById(semId);
    var res = { tasks: 0, tasks2: 0, quickTodos: 0, events: 0 };
    if (!sem) { return res; }
    var i, r;
    var cids = {};
    var courses = state.courses || [];
    for (i = 0; i < courses.length; i++) {
      if (courses[i] && courses[i].semesterId === sem.id) { cids[courses[i].id] = 1; }
    }
    var tasksArr = state.tasks || [];
    for (i = 0; i < tasksArr.length; i++) {
      r = tasksArr[i];
      if (!r || isDeleted(r)) { continue; }
      if (r.semesterId === sem.id || (r.courseId && cids[r.courseId])) { res.tasks++; }
    }
    var t2Arr = state.tasks2 || [];
    for (i = 0; i < t2Arr.length; i++) {
      r = t2Arr[i];
      if (!r || isDeleted(r)) { continue; }
      if (r.semesterId === sem.id) { res.tasks2++; }
    }
    var qArr = state.quickTodos || [];
    for (i = 0; i < qArr.length; i++) {
      r = qArr[i];
      if (!r || isDeleted(r)) { continue; }
      if (r.semesterId === sem.id) { res.quickTodos++; }
    }
    var iso = semesterIsolationSettings();
    var bounds = semesterDateBounds(sem);
    var evArr = state.events || [];
    for (i = 0; i < evArr.length; i++) {
      r = evArr[i];
      if (!r || isDeleted(r)) { continue; }
      var rEnd = (r.endDate && r.date && r.endDate > r.date) ? r.endDate : r.date;
      var inEvBounds = !!(bounds && r.date && r.date <= bounds.toK && rEnd >= bounds.fromK);
      if (iso.events) {
        if (r.semesterId === sem.id) { res.events++; }
        else if (!r.semesterId && inEvBounds) { res.events++; }
      } else {
        if (inEvBounds) { res.events++; }
      }
    }
    return res;
  }

  /**
   * v0.4.1c：任务归属的学期。
   * 作业条目本身不带 semesterId（syncTasksFor 只写 courseId/blockId），
   * 所以优先取自己的 semesterId，其次取它那门课的学期（含已删课程兜底）；取不到就返回 null。
   */
  function semesterOfTask(t) {
    if (!t) { return null; }
    if (t.semesterId) { return t.semesterId; }
    if (t.courseId) {
      var c = courseById(t.courseId) || courseByIdAny(t.courseId);
      if (c && c.semesterId) { return c.semesterId; }
    }
    return null;
  }

  /**
   * 当前学期的作业条目（界面一律用这个）。
   * 受 semesterIsolation.tasks 控制（默认开启）；开启时过滤掉其他学期的作业。
   * 传 semId 可显式指定学期；不传用当前学期。
   */
  function demoSemesterIds(st) {
    var src = st || state;
    var map = {};
    var sems = (src && src.semesters) || [];
    for (var i = 0; i < sems.length; i++) {
      if (sems[i] && sems[i].isDemo === true && !sems[i].deletedAt) {
        map[sems[i].id] = 1;
      }
    }
    return map;
  }

  function isDemoSemesterId(sid, st) {
    if (!sid) { return false; }
    return !!demoSemesterIds(st)[sid];
  }

  function hasAnyDemoSemester(st) {
    var src = st || state;
    var sems = (src && src.semesters) || [];
    for (var i = 0; i < sems.length; i++) {
      if (sems[i] && sems[i].isDemo === true) { return true; }
    }
    return false;
  }

  function stripDemoData(copy) {
    if (!copy) { return copy; }
    var demoSemMap = {};
    var preferredReturnId = '';
    var sems = copy.semesters || [];
    var i;
    for (i = 0; i < sems.length; i++) {
      if (sems[i] && sems[i].isDemo === true) {
        demoSemMap[sems[i].id] = 1;
        if (!preferredReturnId && sems[i].returnSemesterId) {
          preferredReturnId = sems[i].returnSemesterId;
        }
      }
    }
    var demoCourseMap = {};
    var courses = copy.courses || [];
    for (i = 0; i < courses.length; i++) {
      var c = courses[i];
      if (c && (c.isDemo === true || (c.semesterId && demoSemMap[c.semesterId]))) {
        demoCourseMap[c.id] = 1;
      }
    }
    var demoBlockMap = {};
    var blocks = copy.blocks || [];
    for (i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b && (b.isDemo === true || (b.courseId && demoCourseMap[b.courseId]))) {
        demoBlockMap[b.id] = 1;
      }
    }
    copy.semesters = sems.filter(function (r) { return !r || !demoSemMap[r.id]; });
    if (Array.isArray(copy.periods)) {
      copy.periods = copy.periods.filter(function (r) { return !r || (r.isDemo !== true && !demoSemMap[r.semesterId]); });
    }
    if (Array.isArray(copy.courses)) {
      copy.courses = courses.filter(function (r) { return !r || !demoCourseMap[r.id]; });
    }
    if (Array.isArray(copy.blocks)) {
      copy.blocks = blocks.filter(function (r) { return !r || !demoBlockMap[r.id]; });
    }
    if (Array.isArray(copy.overrides)) {
      copy.overrides = copy.overrides.filter(function (r) {
        return !r || (r.isDemo !== true && !demoBlockMap[r.blockId] && !demoCourseMap[r.courseId]);
      });
    }
    if (Array.isArray(copy.events)) {
      copy.events = copy.events.filter(function (r) { return !r || (r.isDemo !== true && !demoSemMap[r.semesterId]); });
    }
    if (Array.isArray(copy.tasks)) {
      copy.tasks = copy.tasks.filter(function (r) {
        return !r || (r.isDemo !== true && !demoSemMap[r.semesterId] && !demoCourseMap[r.courseId] && !demoBlockMap[r.blockId]);
      });
    }
    if (Array.isArray(copy.tasks2)) {
      copy.tasks2 = copy.tasks2.filter(function (r) { return !r || (r.isDemo !== true && !demoSemMap[r.semesterId]); });
    }
    if (Array.isArray(copy.quickTodos)) {
      copy.quickTodos = copy.quickTodos.filter(function (r) { return !r || (r.isDemo !== true && !demoSemMap[r.semesterId]); });
    }
    if (Array.isArray(copy.locations)) {
      copy.locations = copy.locations.filter(function (r) { return !r || r.isDemo !== true; });
    }
    if (Array.isArray(copy.teachers)) {
      copy.teachers = copy.teachers.filter(function (r) { return !r || r.isDemo !== true; });
    }
    if (copy.settings && copy.settings.schedule && demoSemMap[copy.settings.schedule.currentSemesterId]) {
      var fallbackId = '';
      if (preferredReturnId) {
        for (i = 0; i < copy.semesters.length; i++) {
          if (copy.semesters[i] && !copy.semesters[i].deletedAt && copy.semesters[i].id === preferredReturnId) {
            fallbackId = preferredReturnId;
            break;
          }
        }
      }
      if (!fallbackId) {
        for (i = 0; i < copy.semesters.length; i++) {
          if (copy.semesters[i] && !copy.semesters[i].deletedAt) { fallbackId = copy.semesters[i].id; break; }
        }
      }
      copy.settings.schedule.currentSemesterId = fallbackId;
    }
    return copy;
  }

  function taskList(semId) {
    var cur = currentSemester();
    var sid = semId || (cur && cur.id);
    var isoOn = !!semesterIsolationSettings().tasks;
    var demoMap = demoSemesterIds();
    var inDemo = !!(sid && demoMap[sid]);
    var out = [], all = (state.tasks || (state.tasks = []));
    for (var i = 0; i < all.length; i++) {
      var t = all[i];
      if (t.deletedAt) { continue; }
      var ts = semesterOfTask(t);
      if (inDemo) {
        if (ts !== sid) { continue; }
      } else {
        if (t.isDemo === true || (ts && demoMap[ts])) { continue; }
        if (isoOn && sid && ts && ts !== sid) { continue; }
      }
      out.push(t);
    }
    return out;
  }
  /** 原始数组（内部写用；界面一律用 taskList） */
  function taskRaw() { return (state.tasks || (state.tasks = [])); }

  /* ── 待办速记（v0.4.1：删除改为软删除，可恢复）───────────── */
  function quickTodoRaw() { return (state.quickTodos || (state.quickTodos = [])); }
  function quickTodoList(semId) {
    var list = liveOnly(quickTodoRaw());
    var cur = currentSemester();
    var sid = semId || (cur && cur.id);
    var demoMap = demoSemesterIds();
    var inDemo = !!(sid && demoMap[sid]);
    var isoOn = !!semesterIsolationSettings().quickTodos;
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (inDemo) {
        if (r.semesterId !== sid) { continue; }
      } else {
        if (r.isDemo === true || (r.semesterId && demoMap[r.semesterId])) { continue; }
        if (isoOn && sid && r.semesterId && r.semesterId !== sid) { continue; }
      }
      out.push(r);
    }
    return out;
  }
  /** 按 id 拿一条活着的速记 */
  function quickTodoById(id) {
    var all = quickTodoRaw();
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === id && !all[i].deletedAt) { return all[i]; }
    }
    return null;
  }
  /** 新建 / 修改一条速记（只传要改的字段；id 为空即新建） */
  function quickTodoUpsert(patch) {
    patch = patch || {};
    var rec = patch.id ? quickTodoById(patch.id) : null;
    if (!rec) {
      var cur = currentSemester();
      rec = {
        id: uid(), text: '', done: false, at: new Date().toISOString(),
        semesterId: patch.semesterId != null ? String(patch.semesterId || '') : ((cur && cur.id) || '')
      };
      quickTodoRaw().push(rec);
    } else if (patch.semesterId != null) {
      rec.semesterId = String(patch.semesterId || '');
    }
    if (patch.text != null) { rec.text = String(patch.text).slice(0, 200); }
    if (patch.done != null) {
      rec.done = !!patch.done;
      rec.doneAt = rec.done ? new Date().toISOString() : null;
    }
    rec.updatedAt = stampAfter(rec.updatedAt || rec.at);
    save(true);
    return rec;
  }
  /** 勾掉 / 找回一条速记（done 不传就取反） */
  function quickTodoToggle(id, done) {
    var rec = quickTodoById(id);
    if (!rec) { return null; }
    rec.done = (done == null) ? !rec.done : !!done;
    rec.doneAt = rec.done ? new Date().toISOString() : null;
    rec.updatedAt = stampAfter(rec.updatedAt || rec.at);
    save(true);
    return rec;
  }

  function quickTodoRemove(id) {
    var all = quickTodoRaw();
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === id && !all[i].deletedAt) { softDelete('quickTodos', all[i]); save(true); return true; }
    }
    return false;
  }

  /**
   * 按 (时段, 布置日, 文字) 找一条「还活着、而且仍然跟备注绑定」的条目。
   * v0.5.2：删掉的（deletedAt）和脱钩的（detached）都不参与配对 ——
   * 删掉的由 taskDeletedFor 记住，脱钩的由 override.hwSkip 记住。
   */
  function findTask(blockId, dateK, text) {
    var key = normTaskText(text);
    /**
     * 这里必须扫**原始数组**：taskList() 现在按当前学期过滤，
     * 而 rebuildTasks() 会遍历所有学期的备注 —— 用过滤后的列表会找不到已有条目、建出重复作业。
     */
    var list = taskRaw();
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (t.deletedAt || t.detached) { continue; }
      if (t.blockId === blockId && t.date === dateK && normTaskText(t.text) === key) { return t; }
    }
    return null;
  }

  /**
   * 这条备注行是不是被用户删过（v0.5.2）。
   * 以前 findTask 跳过 deletedAt，于是「删掉一条备注作业 → 点刷新作业」会原样长回来。
   */
  function taskDeletedFor(blockId, dateK, text) {
    var key = normTaskText(text);
    var list = taskRaw();
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (!t.deletedAt || t.detached) { continue; }
      if (t.blockId === blockId && t.date === dateK && normTaskText(t.text) === key) { return true; }
    }
    return false;
  }

  /** 某一天那节课的单次记录（备注存在它的 newNote 上，脱钩名单存在 hwSkip 上） */
  function overrideOf(blockId, dateK) {
    var ovs = state.overrides || [];
    var i;
    if (typeof blockId === 'string' && blockId.indexOf('ov_') === 0) {
      var targetOvId = blockId.slice(3);
      for (i = 0; i < ovs.length; i++) {
        if (ovs[i] && !ovs[i].deletedAt && ovs[i].id === targetOvId) { return ovs[i]; }
      }
      return null;
    }
    for (i = 0; i < ovs.length; i++) {
      if (ovs[i].deletedAt) { continue; }
      if (ovs[i].blockId === blockId && ovs[i].date === dateK) { return ovs[i]; }
    }
    return null;
  }

  /** 一段备注里的一行 → 正文（和 parseNoteTasks 共用同一套前缀规则） */
  function noteLineBody(line) {
    var s = String(line == null ? '' : line);
    var m = s.match(TASK_PREFIX);
    return (m ? s.slice(m[0].length) : s).trim();
  }

  /** 只换备注行的正文：列表符号 / 缩进 / 勾选标记原样保留 */
  function replaceNoteLineBody(line, newBody) {
    var s = String(line == null ? '' : line);
    var m = s.match(TASK_PREFIX);
    return (m ? m[0] : '') + newBody;
  }

  /**
   * 把条目从备注上「摘下来」（v0.5.2）。
   * 之后：备注怎么改都不覆盖它、备注里删掉那一行也不会把它带走。
   * 同时把原来那行的正文记进 override.hwSkip —— 否则重建备注时会再建一条一模一样的。
   */
  function unlinkTaskFromNote(t, noteText) {
    if (!t) { return; }
    var ov = t.blockId ? overrideOf(t.blockId, t.date) : null;
    var key = normTaskText(noteText == null ? t.text : noteText);
    if (ov && key) {
      var skip = Array.isArray(ov.hwSkip) ? ov.hwSkip : (ov.hwSkip = []);
      if (skip.indexOf(key) < 0) { skip.push(key); }
      ov.updatedAt = new Date().toISOString();
    }
    if (!t.detached) {
      t.detached = true;
      t.updatedAt = new Date().toISOString();
    }
  }

  /**
   * 备注保存之后同步作业条目：按 (blockId, date, 文字) 复用旧记录，
   * 已经划掉的状态不会因为重新解析而丢失；备注里删掉的行才真的删掉。
   */
  /**
   * quiet（v0.4.4，可选）：为 true 时这次同步不写 localStorage。
   * rebuildTasks() 会连续调用几十上百次，每次 save(true) 都是一次全库 JSON 序列化；
   * 批量调用方传 true，在循环结束后统一 save 一次。
   */
  function syncTasksFor(blockId, courseId, dateK, text, quiet) {
    var hw = homeworkSettings(state);
    /**
     * v0.4.1b 修复：这里必须写**原始数组**。
     * v0.4.1 把 taskList() 改成"过滤掉已删除"的新数组之后，
     * 这个函数往 list.push() 的结果就写进了副本 —— 备注里写的作业永远进不了 tasks，
     * 「作业记录」「完成率」全是 0（用户报的"备注写作业不显示"就是这个）。
     */
    var raw = taskRaw();
    if (!hw.on) { return []; }
    /**
     * v0.5.2：被用户「接管」过的行不参与识别。
     * 改日期 / 改课程 / 改名后条目不脱钩的话，备注里那行原文会再建一条一样的出来。
     */
    var ovNow = (blockId && dateK) ? overrideOf(blockId, dateK) : null;
    var skipMap = {};
    if (ovNow && Array.isArray(ovNow.hwSkip)) {
      for (var s = 0; s < ovNow.hwSkip.length; s++) { skipMap[ovNow.hwSkip[s]] = true; }
    }
    var parsed = parseNoteTasks(text, hw.mode);
    var keep = {};
    var out = [];
    for (var i = 0; i < parsed.length; i++) {
      var p = parsed[i];
      var key = normTaskText(p.text);
      if (!key || keep[key]) { continue; }
      keep[key] = true;
      if (skipMap[key]) { continue; }         // 已被接管：不重建，也不当它消失了
      var rec = findTask(blockId, dateK, p.text);
      if (!rec) {
        if (taskDeletedFor(blockId, dateK, p.text)) { continue; }   // 用户删过：别长回来
        var crs = courseId ? (courseById(courseId) || courseByIdAny(courseId)) : null;
        var curSemTk = currentSemester();
        rec = {
          id: uid(), courseId: courseId || '', blockId: blockId || '', date: dateK || '',
          semesterId: (crs && crs.semesterId) || (curSemTk && curSemTk.id) || '', source: 'note',
          text: p.text, done: !!p.done, doneAt: p.done ? new Date().toISOString() : '',
          due: defaultDueFor(courseId, dateK),      // v0.5.2：下次上课日 - N 天
          updatedAt: new Date().toISOString()
        };
        raw.push(rec);
      } else if (p.done && !rec.done) {
        rec.done = true; rec.doneAt = new Date().toISOString();
        rec.updatedAt = stampAfter(rec.updatedAt || rec.createdAt);
      }
      out.push(rec);
    }
    // 备注里已经删掉的行：软删除（进回收站，5 秒内可撤销）
    for (var j = raw.length - 1; j >= 0; j--) {
      var t = raw[j];
      if (t.deletedAt || t.detached) { continue; }   // 脱钩的条目归自己管，备注删行带不走它
      if (t.blockId === blockId && t.date === dateK && !keep[normTaskText(t.text)]) {
        softDelete('tasks', t);
      }
    }
    if (!quiet) { save(true); }
    return out;
  }

  /**
   * v0.4.1b：按现有备注重建作业条目（「刷新作业」）。
   * 扫描所有「本次备注」（单次记录上的 newNote），用当前识别规则重新生成条目：
   *   · 已经存在的条目按 (blockId, 日期, 文字) 复用，划掉的状态不丢；
   *   · 之前因为 bug 没生成的条目会被补上；
   *   · 备注里已经删掉的行不会复活（syncTasksFor 会把它软删除）。
   */
  function rebuildTasks() {
    var ovs = state.overrides || [];
    var scanned = 0, before = taskList().length;
    for (var i = 0; i < ovs.length; i++) {
      var ov = ovs[i];
      if (!ov || ov.deletedAt) { continue; }
      if (ov.type === 'cancel') { continue; }
      if (!ov.newNote && !ov.newNoteCleared) { continue; }
      var bid = ov.blockId || ((ov.type === 'makeup' || ov.type === 'add') ? ('ov_' + ov.id) : null);
      scanned++;
      syncTasksFor(bid, ov.courseId, ov.date, ov.newNote || '', true);   // quiet：循环后再统一存
    }
    save(true);
    var after = taskList().length;
    return { scanned: scanned, created: Math.max(0, after - before), total: after };
  }

  /**
   * 今日作业面板要显示的条目：
   *   · 今天课上识别出来的全部条目；
   *   · 之前没划掉的（跨天留到现在的，带日期标签）；
   *   · 今天划掉的（进「已完成」区）。
   * 更早划掉的会自动隐藏，但记录还在（点「已完成」区可以翻出来恢复）。
   */
  function taskBoard(todayK) {
    var list = taskList();
    var open = [], doneToday = [], doneWeek = [];
    var t0 = parseDateKey(todayK);
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      // 划掉是哪一天要按**本地日期**算：doneAt 是 ISO（UTC），
      // 直接切前 10 位在晚上 8 点后会偏成前一天，今天划掉的会被算成"更早"。
      var doneDay = taskDoneDay(t);
      if (!t.done) {
        /**
         * v0.5.2：手动添加的作业当天就要看见 —— 哪怕布置日写的是明天
         * （以前统一按 date <= 今天过滤，手加的会被藏到未来那天）。
         */
        if (!t.date || t.date <= todayK || t.source === 'manual') { open.push(t); }
      } else if (doneDay === todayK) { doneToday.push(t); }
      else {
        /**
         * 已完成的时间规矩（用户定的）：
         *   今天划掉的 → 就按现在这样显示；
         *   过一天 → 折进「更早的已完成」，默认收起；
         *   过一周 → 不在已完成界面里显示（记录还留着，不删数据）。
         */
        var dd = parseDateKey(doneDay);
        var days = (dd && t0) ? Math.round((t0.getTime() - dd.getTime()) / 86400000) : 99;
        if (days >= 1 && days <= 7) { doneWeek.push(t); }
      }
    }
    open.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    doneToday.sort(function (a, b) { return String(b.doneAt).localeCompare(String(a.doneAt)); });
    doneWeek.sort(function (a, b) { return String(b.doneAt).localeCompare(String(a.doneAt)); });
    return { open: open, done: doneToday, doneWeek: doneWeek, todayK: todayK };
  }

  /** 作业是本地哪一天划掉的（用于「保留今天一天、第二天自动隐藏」） */
  function taskDoneDay(t) {
    if (!t || !t.doneAt) { return ''; }
    var d = new Date(t.doneAt);
    return isNaN(d.getTime()) ? '' : dateKey(d);
  }

  function setTaskDone(id, done) {
    var t = null;
    var list = taskRaw();
    for (var i = 0; i < list.length; i++) { if (list[i] && list[i].id === id && !list[i].deletedAt) { t = list[i]; break; } }
    if (!t) { return null; }
    t.done = !!done;
    t.doneAt = t.done ? new Date().toISOString() : '';
    t.updatedAt = stampAfter(t.updatedAt || t.createdAt);
    save(true);
    return t;
  }

  function removeTask(id) {
    var list = taskRaw();
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id && !list[i].deletedAt) {
        var t = list[i];
        // 记录进对应单次备注的 hwSkip，避免清空回收站后刷新作业把它重新长回来
        if (!t.detached && t.blockId && t.date) {
          var ov = overrideOf(t.blockId, t.date);
          var sk = normTaskText(t.text);
          if (ov && sk) {
            var skip = Array.isArray(ov.hwSkip) ? ov.hwSkip : (ov.hwSkip = []);
            if (skip.indexOf(sk) < 0) { skip.push(sk); }
            ov.updatedAt = stampAfter(ov.updatedAt);
          }
        }
        softDelete('tasks', t);
        save(true);
        return true;
      }
    }
    return false;
  }

  /* ══════════════════════════════════════════════════════════════
     作业条目编辑（v0.5.2）

     以前只能从「本次备注」里长出来、只能划掉。现在可以手动添加，也能改
     文字 / 课程 / 布置日 / 截止日、删除。三条硬规矩：

       ① 改文字：还能**唯一定位**到备注里那一行 → 连备注一起改（双向）；
          定不准（同段里有两行一样、或新文字已经存在）→ 脱钩。
       ② 改布置日 / 改课程：备注是「那一天那节课」的，条目挪走必然对不上
          → 直接脱钩，并记住原来那行（override.hwSkip），免得重建时又长一条。
       ③ 手动添加写当前学期 id：否则 semesterOfTask 取不到学期，
          切到别的学期后它会在每个学期里都冒出来。
     ══════════════════════════════════════════════════════════════ */

  /** 按 id 拿一条活着的作业条目 */
  function taskById(id) {
    var list = taskRaw();
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id && !list[i].deletedAt) { return list[i]; }
    }
    return null;
  }

  /** 两个日期键相差几天（a - b，本地口径；四舍五入避开夏令时 23 小时） */
  function dayDiff(aKey, bKey) {
    var a = parseDateKey(aKey), b = parseDateKey(bKey);
    if (!a || !b) { return 0; }
    return Math.round((a.getTime() - b.getTime()) / 86400000);
  }

  /** 这门课下一次上课是哪天（从 fromKey 的第二天起、最多看 28 天；周次/单双周/调课都算好） */
  function nextLessonOfCourse(courseId, fromKey) {
    if (!courseId) { return null; }
    var base = parseDateKey(fromKey || dateKey(new Date()));
    if (!base) { return null; }
    var crs = courseById(courseId);
    var sem = (crs && crs.semesterId) ? semesterById(crs.semesterId) : currentSemester();
    for (var i = 1; i <= 28; i++) {
      var day = addDays(base, i);
      var items = dayItems(day, sem);
      for (var j = 0; j < items.length; j++) {
        if (items[j].courseId === courseId) { return { date: dateKey(day), item: items[j] }; }
      }
    }
    return null;
  }

  /** 备注条目的默认截止日 = 下次上课日 - N 天（N 来自设置；算不出来 / 关掉就留空） */
  function defaultDueFor(courseId, dateK) {
    var hw = homeworkSettings(state);
    if (hw.dueLeadDays < 0) { return ''; }
    if (!courseId) { return ''; }
    var next = nextLessonOfCourse(courseId, dateK);
    if (!next) { return ''; }
    var dk = dateKey(addDays(parseDateKey(next.date), -hw.dueLeadDays));
    if (dateK && dk < dateK) { dk = dateK; }   // 不能早于布置日
    return dk;
  }

  /**
   * 截止日展示（v0.5.2）：逾期 / 今天 / 明天 / 剩 N 天。
   * 没有截止日就什么都不显示（旧版这里会显示「还放着 N 天」，已按用户要求删掉）。
   */
  function taskDueInfo(t, todayK) {
    var today = todayK || dateKey(new Date());
    var due = (t && t.due) ? String(t.due) : '';
    if (!due) { return { kind: 'none', days: 0, label: '' }; }
    var d = dayDiff(due, today);
    if (d < 0) { return { kind: 'overdue', days: -d, label: '逾期 ' + (-d) + ' 天' }; }
    if (d === 0) { return { kind: 'today', days: 0, label: '今天' }; }
    if (d === 1) { return { kind: 'soon', days: 1, label: '明天' }; }
    return { kind: 'soon', days: d, label: '剩 ' + d + ' 天' };
  }

  /** 新建 / 修改一条作业（手动添加与编辑共用；只传要改的字段） */
  function taskUpsert(patch) {
    patch = patch || {};
    var rec = patch.id ? taskById(patch.id) : null;
    if (!rec) {
      // 传入了既有 id 但找不到活记录，且未提供有效正文 → 绝不凭空创建空白幽灵条目
      if (patch.id && !normTaskText(patch.text)) { return null; }
      var sem = currentSemester();
      rec = {
        id: uid(), courseId: '', blockId: '', date: dateKey(new Date()),
        semesterId: (sem && sem.id) || '', source: 'manual', detached: true,
        text: '', due: '', star: false, done: false, doneAt: '',
        updatedAt: new Date().toISOString()
      };
      taskRaw().push(rec);
    }
    if (patch.text != null) { rec.text = normTaskText(patch.text).slice(0, 200); }
    if (patch.courseId != null) { rec.courseId = String(patch.courseId || ''); }
    if (patch.date != null && parseDateKey(patch.date)) { rec.date = String(patch.date); }
    if (patch.due != null) { rec.due = parseDateKey(patch.due) ? String(patch.due) : ''; }
    if (patch.star != null) { rec.star = !!patch.star; }
    if (patch.semesterId != null) { rec.semesterId = String(patch.semesterId || ''); }
    if (patch.source != null) { rec.source = String(patch.source); }
    if (patch.detached != null) { rec.detached = !!patch.detached; }
    if (patch.done != null) {
      rec.done = !!patch.done;
      rec.doneAt = rec.done ? new Date().toISOString() : '';
    }
    rec.updatedAt = stampAfter(rec.updatedAt || rec.createdAt);
    save(true);
    return rec;
  }

  /**
   * 改文字。能唯一定位到备注里那一行就连备注一起改，否就脱钩只改条目。
   * 返回 { ok, mode: 'note' | 'detached' | 'entry' }。
   */
  function taskRename(id, newText) {
    var t = taskById(id);
    if (!t) { return { ok: false, mode: '' }; }
    var nt = normTaskText(newText).slice(0, 200);
    if (!nt) { return { ok: false, mode: '' }; }
    var oldText = t.text;
    if (nt === oldText) { return { ok: true, mode: t.detached ? 'entry' : 'note' }; }
    /* 手动的 / 已经脱钩的 / 本来就没有备注来源：只改条目 */
    if (t.detached || !t.blockId || !t.date) {
      taskUpsert({ id: id, text: nt });
      return { ok: true, mode: 'entry' };
    }
    var ov = overrideOf(t.blockId, t.date);
    var note = (ov && typeof ov.newNote === 'string') ? ov.newNote : '';
    if (!note) {
      unlinkTaskFromNote(t, oldText);
      taskUpsert({ id: id, text: nt, detached: true });
      return { ok: true, mode: 'detached' };
    }
    var lines = note.split(/\r?\n/);
    var hit = -1, oldHits = 0, newHits = 0;
    for (var i = 0; i < lines.length; i++) {
      var body = noteLineBody(lines[i]);
      if (!body) { continue; }
      var nb = normTaskText(body);
      if (nb === normTaskText(oldText)) { oldHits++; hit = i; }
      if (nb === nt) { newHits++; }
    }
    /* 旧行唯一、新文字不重复 —— 只要有一条不满足就不猜，直接脱钩 */
    if (oldHits !== 1 || newHits > 0) {
      unlinkTaskFromNote(t, oldText);
      taskUpsert({ id: id, text: nt, detached: true });
      return { ok: true, mode: 'detached' };
    }
    lines[hit] = replaceNoteLineBody(lines[hit], nt);
    var newNote = lines.join('\n');
    /* 预检新备注是否仍能按当前识别规则原样解析回 nt（防前缀吃字 / smart 未命中导致 syncTasksFor 误删） */
    var hw = homeworkSettings(state);
    var parsedCheck = parseNoteTasks(newNote, hw.mode);
    var willMatch = false;
    for (var pk = 0; pk < parsedCheck.length; pk++) {
      if (normTaskText(parsedCheck[pk].text) === nt) { willMatch = true; break; }
    }
    if (!willMatch) {
      unlinkTaskFromNote(t, oldText);
      taskUpsert({ id: id, text: nt, detached: true });
      return { ok: true, mode: 'detached' };
    }
    /**
     * 顺序不能反：先改条目、再改备注、最后同步。
     * 先改备注的话，syncTasksFor 会把「还在用旧文字的那条」当成备注里删掉的行软删除，
     * 再新建一条没勾的 —— id 和勾掉状态全丢。
     */
    taskUpsert({ id: id, text: nt });
    upsertOverride(t.blockId, t.courseId, t.date, { newNote: newNote });
    syncTasksFor(t.blockId, t.courseId, t.date, newNote);
    var again = findTask(t.blockId, t.date, nt);
    if (!again || again.id !== id) {
      if (t.deletedAt) {
        delete t.deletedAt;
        clearTomb('tasks', t.id);
      }
      unlinkTaskFromNote(t, oldText);
      t.text = nt;
      t.detached = true;
      t.updatedAt = stampAfter(t.updatedAt);
      save(true);
      return { ok: true, mode: 'detached' };
    }
    return { ok: true, mode: 'note' };
  }

  /**
   * 编辑一条作业：文字 / 课程 / 布置日 / 截止日 一起改。
   * 改课程或布置日 → 必然和备注对不上，直接脱钩（并记住原来那行）。
   */
  function taskEdit(id, patch) {
    patch = patch || {};
    var t = taskById(id);
    if (!t) { return { ok: false, mode: '' }; }
    var mode = 'entry';
    var oldText = t.text;
    var dateChanged = (patch.date != null && String(patch.date) !== String(t.date) && !!parseDateKey(patch.date));
    var courseChanged = (patch.courseId != null && String(patch.courseId || '') !== String(t.courseId || ''));
    var unlinked = false;
    // 在改 t.date 之前先按原日期只脱钩一次，避免新日期的 hwSkip 被污染
    if (dateChanged || courseChanged) {
      if (!t.detached) {
        unlinkTaskFromNote(t, oldText);
        unlinked = true;
      }
      mode = 'detached';
    }
    if (dateChanged) {
      t.date = String(patch.date);
      t.updatedAt = stampAfter(t.updatedAt || t.createdAt);
    }
    if (courseChanged) {
      t.courseId = String(patch.courseId || '');
      var crs = t.courseId ? courseById(t.courseId) : null;
      if (crs && crs.semesterId) { t.semesterId = crs.semesterId; }
      t.updatedAt = stampAfter(t.updatedAt || t.createdAt);
    }
    if (patch.due != null) {
      t.due = parseDateKey(patch.due) ? String(patch.due) : '';
      t.updatedAt = stampAfter(t.updatedAt || t.createdAt);
    }
    if (patch.star != null && !!patch.star !== !!t.star) {
      t.star = !!patch.star;
      t.updatedAt = stampAfter(t.updatedAt || t.createdAt);
    }
    if (patch.text != null && normTaskText(patch.text) && normTaskText(patch.text) !== oldText) {
      var r = taskRename(id, patch.text);
      if (r && r.mode && !unlinked && mode !== 'detached') { mode = r.mode; }
    }
    save(true);
    return { ok: true, mode: mode };
  }

  /** 让一条条目彻底归自己管（不再跟备注配对） */
  function taskDetach(id) {
    var t = taskById(id);
    if (!t) { return false; }
    unlinkTaskFromNote(t, t.text);
    save(true);
    return true;
  }

  /**
   * 作业统计（v0.5.2 起是「作业统计」弹窗的**唯一一份**实现）。
   *
   * 口径（都和用户对过）：
   *   · 完成率 = 该期间**布置的**条目里已完成的比例（不按完成时间算）
   *   · 按时完成率 = 分母「有截止日 且（已完成 或 已过截止日）」，
   *     分子「在截止日当天或之前完成」；还没到期又没完成的不进分母（不能算人迟到）
   *   · 热力图 = 近 84 天（12 周）：done 当天完成几条；debt 那天布置的至今没完成几条
   *   · 积压峰值 = 逐日模拟「未完成数 += 当天布置 − 当天完成」
   *   · 连续 / 空窗只看「有完成的天」
   */
  function taskStats() {
    var list = taskList();
    var now = new Date();
    var today = dateKey(now);
    var monday = dateKey(mondayOf(now));
    var weekEnd = dateKey(addDays(mondayOf(now), 6));
    var weekAgo = dateKey(addDays(now, -6));
    var DAYS = 84;
    var first = addDays(now, -(DAYS - 1));
    var idxOf = {}, daily = [], i, t, dd, c, ck, k, d0;
    for (i = 0; i < DAYS; i++) {
      k = dateKey(addDays(first, i));
      idxOf[k] = i;
      daily.push({ day: k, done: 0, assigned: 0, debt: 0 });
    }
    var out = {
      total: 0, open: 0, done: 0, overdue: 0, doneToday: 0, doneWeek: 0,
      weekTotal: 0, weekDone: 0, weekRate: 0, semRate: 0,
      onTime: { ok: 0, total: 0 }, onTimeRate: 0,
      avgSpend: 0, avgHang: 0,
      byCourse: [], trend: [], daily: daily, wd: [0, 0, 0, 0, 0, 0, 0],
      peak: { day: '', count: 0 }, peakNow: 0,
      busyWd: 1, busyWdCount: 0,
      streak: { cur: 0, best: 0 }, gap: { max: 0, from: '', to: '' },
      firstDoneDay: '', lastDoneDay: '', daysSinceLastDone: -1,
      debtDays: 0,
      worstHang: null, slowest: null, bestOnTime: null, worstOnTime: null
    };
    var byCourse = {}, order = [];
    var spendSum = 0, spendN = 0, hangSum = 0, hangN = 0;
    for (i = 0; i < list.length; i++) {
      t = list[i];
      out.total++;
      if (t.date && idxOf[t.date] != null) { daily[idxOf[t.date]].assigned++; }
      dd = t.done ? taskDoneDay(t) : '';
      if (!t.done) {
        out.open++;
        if (t.due && String(t.due) < today) {
          out.overdue++;
          /* 口径：分母 = 有截止日 且（已完成 或 已过截止日）—— 过期没做的也算「没按时」 */
          out.onTime.total++;
        }
        if (t.date) {
          var hg = dayDiff(today, t.date);
          if (hg > 0) { hangSum += hg; hangN++; }
        }
        if (t.date && idxOf[t.date] != null) { daily[idxOf[t.date]].debt++; }
      } else {
        out.done++;
        if (dd === today) { out.doneToday++; }
        if (dd && dd >= weekAgo && dd <= today) { out.doneWeek++; }
        if (dd) {
          if (!out.firstDoneDay || dd < out.firstDoneDay) { out.firstDoneDay = dd; }
          if (!out.lastDoneDay || dd > out.lastDoneDay) { out.lastDoneDay = dd; }
          if (idxOf[dd] != null) {
            daily[idxOf[dd]].done++;
            d0 = parseDateKey(dd);
            if (d0) { out.wd[weekdayOf(d0) - 1]++; }
          }
          var spend = t.date ? dayDiff(dd, t.date) : -1;
          if (spend >= 0) { spendSum += spend; spendN++; }
        }
        if (t.due) {
          out.onTime.total++;
          if (dd && dd <= String(t.due)) { out.onTime.ok++; }
        }
      }
      if (t.date && t.date >= monday && t.date <= weekEnd) {
        out.weekTotal++;
        if (t.done) { out.weekDone++; }
      }
      c = t.courseId ? courseById(t.courseId) : null;
      ck = c ? c.id : '';
      if (!byCourse[ck]) {
        byCourse[ck] = {
          id: ck, name: c ? c.name : '未分类', color: c ? colorHex(c.colorKey) : '',
          open: 0, done: 0, total: 0, rate: 0,
          onTimeOk: 0, onTimeTotal: 0, onTimeRate: -1,
          spendSum: 0, spendN: 0, hangSum: 0, hangN: 0, avgSpend: 0, avgHang: 0
        };
        order.push(ck);
      }
      var row = byCourse[ck];
      if (t.done) {
        row.done++;
        if (t.due) {
          row.onTimeTotal++;
          if (dd && dd <= String(t.due)) { row.onTimeOk++; }
        }
        var sp = t.date ? dayDiff(dd, t.date) : -1;
        if (sp >= 0) { row.spendSum += sp; row.spendN++; }
      } else {
        row.open++;
        /* 过期没做的也进这门课的按时率分母（和总口径一致） */
        if (t.due && String(t.due) < today) { row.onTimeTotal++; }
        if (t.date) {
          var hg2 = dayDiff(today, t.date);
          if (hg2 > 0) { row.hangSum += hg2; row.hangN++; }
        }
      }
    }

    /* 积压：逐日模拟 */
    var openCnt = 0;
    for (i = 0; i < DAYS; i++) {
      openCnt += daily[i].assigned - daily[i].done;
      if (openCnt < 0) { openCnt = 0; }
      if (i === DAYS - 1) { out.peakNow = openCnt; }
      if (openCnt > out.peak.count) { out.peak = { day: daily[i].day, count: openCnt }; }
    }

    /* 布置最多的星期 + 有欠账的天数 */
    var busyWd = [0, 0, 0, 0, 0, 0, 0];
    for (i = 0; i < DAYS; i++) {
      if (daily[i].debt > 0) { out.debtDays++; }
      if (!daily[i].assigned) { continue; }
      d0 = parseDateKey(daily[i].day);
      if (d0) { busyWd[weekdayOf(d0) - 1] += daily[i].assigned; }
    }
    out.busyWd = 1;
    out.busyWdCount = busyWd[0];
    for (i = 1; i < 7; i++) {
      if (busyWd[i] > out.busyWdCount) { out.busyWd = i + 1; out.busyWdCount = busyWd[i]; }
    }

    /* 连续 / 空窗（只看有完成的天；今天还没完成不算断） */
    var j = DAYS - 1;
    if (daily[j].done === 0) { j--; }
    while (j >= 0 && daily[j].done > 0) { out.streak.cur++; j--; }
    var run = 0;
    for (i = 0; i < DAYS; i++) {
      if (daily[i].done > 0) {
        run++;
        if (run > out.streak.best) { out.streak.best = run; }
      } else { run = 0; }
    }
    var last = -1;
    for (i = 0; i < DAYS; i++) {
      if (!daily[i].done) { continue; }
      if (last >= 0 && (i - last - 1) > out.gap.max) {
        out.gap = { max: i - last - 1, from: daily[last].day, to: daily[i].day };
      }
      last = i;
    }
    out.daysSinceLastDone = out.lastDoneDay ? dayDiff(today, out.lastDoneDay) : -1;

    /* 近 30 天（旧字段，兼容） */
    for (i = DAYS - 30; i < DAYS; i++) {
      out.trend.push({ day: daily[i].day, count: daily[i].done });
    }

    out.weekRate = out.weekTotal ? Math.round(out.weekDone / out.weekTotal * 100) : 0;
    out.semRate = out.total ? Math.round(out.done / out.total * 100) : 0;
    out.onTimeRate = out.onTime.total ? Math.round(out.onTime.ok / out.onTime.total * 100) : 0;
    out.avgSpend = spendN ? Math.round(spendSum / spendN * 10) / 10 : 0;
    out.avgHang = hangN ? Math.round(hangSum / hangN * 10) / 10 : 0;

    for (i = 0; i < order.length; i++) {
      var r2 = byCourse[order[i]];
      r2.total = r2.open + r2.done;
      r2.rate = r2.total ? Math.round(r2.done / r2.total * 100) : 0;
      r2.onTimeRate = r2.onTimeTotal ? Math.round(r2.onTimeOk / r2.onTimeTotal * 100) : -1;
      r2.avgSpend = r2.spendN ? Math.round(r2.spendSum / r2.spendN * 10) / 10 : 0;
      r2.avgHang = r2.hangN ? Math.round(r2.hangSum / r2.hangN * 10) / 10 : 0;
      out.byCourse.push(r2);
    }
    out.byCourse.sort(function (a, b) {
      if (b.open !== a.open) { return b.open - a.open; }
      if (a.id === '') { return 1; }
      if (b.id === '') { return -1; }
      return String(a.name).localeCompare(String(b.name));
    });

    /* 洞察要用的极值 */
    for (i = 0; i < out.byCourse.length; i++) {
      var cc = out.byCourse[i];
      if (cc.hangN > 0 && (!out.worstHang || cc.avgHang > out.worstHang.avgHang)) { out.worstHang = cc; }
      if (cc.spendN > 0 && (!out.slowest || cc.avgSpend > out.slowest.avgSpend)) { out.slowest = cc; }
      if (cc.onTimeRate >= 0) {
        if (!out.bestOnTime || cc.onTimeRate > out.bestOnTime.onTimeRate) { out.bestOnTime = cc; }
        if (!out.worstOnTime || cc.onTimeRate < out.worstOnTime.onTimeRate) { out.worstOnTime = cc; }
      }
    }
    return out;
  }

  var PERSONALIZE_KEYS = [
    'appearance', 'layout', 'schedule', 'nextAlert', 'haptics',
    'notifications', 'widgets', 'trash', 'integration', 'sync',
    'experimental', 'course_list', 'homework'
  ];
  var settingsSnap = {};
  var settingsMetaTick = 0;

  function serializeSettingVal(v) {
    return v === undefined ? '__UNDEF__' : JSON.stringify(v);
  }

  function nextSettingsTs() {
    var now = Date.now();
    if (now <= settingsMetaTick) { settingsMetaTick += 1; return settingsMetaTick; }
    settingsMetaTick = now;
    return now;
  }

  function isDeepSettingObj(kk, f) {
    return (kk === 'notifications' && (f === 'smart' || f === 'daily'))
      || (kk === 'schedule' && f === 'semesterIsolation')
      || (kk === 'nextAlert' && f === 'colors')
      || (kk === 'experimental' && f === 'customTab');
  }

  function captureSettingsSnap(s) {
    var next = {};
    var st = (s && s.settings) || {};
    for (var i = 0; i < PERSONALIZE_KEYS.length; i++) {
      var kk = PERSONALIZE_KEYS[i];
      var val = st[kk];
      if (val === undefined) { continue; }
      if (val === null || typeof val !== 'object' || Array.isArray(val)) {
        next[kk] = serializeSettingVal(val);
        continue;
      }
      for (var f in val) {
        if (!Object.prototype.hasOwnProperty.call(val, f)) { continue; }
        if (val[f] === undefined) { continue; }
        if (isDeepSettingObj(kk, f) && val[f] && typeof val[f] === 'object' && !Array.isArray(val[f])) {
          for (var sf in val[f]) {
            if (!Object.prototype.hasOwnProperty.call(val[f], sf) || val[f][sf] === undefined) { continue; }
            next[kk + '.' + f + '.' + sf] = serializeSettingVal(val[f][sf]);
          }
          continue;
        }
        next[kk + '.' + f] = serializeSettingVal(val[f]);
      }
    }
    settingsSnap = next;
  }

  function stampChangedSettings(s) {
    if (!s || !s.settings) { return; }
    if (!s.settingsMeta || typeof s.settingsMeta !== 'object' || Array.isArray(s.settingsMeta)) {
      s.settingsMeta = {};
    }
    var st = s.settings;
    var meta = s.settingsMeta;
    var ts = 0;
    function getTs() { if (!ts) { ts = nextSettingsTs(); } return ts; }
    for (var i = 0; i < PERSONALIZE_KEYS.length; i++) {
      var kk = PERSONALIZE_KEYS[i];
      var val = st[kk];
      if (val === undefined) { continue; }
      if (val === null || typeof val !== 'object' || Array.isArray(val)) {
        var ser = serializeSettingVal(val);
        if (settingsSnap[kk] !== ser) {
          meta[kk] = getTs();
          settingsSnap[kk] = ser;
        }
        continue;
      }
      for (var f in val) {
        if (!Object.prototype.hasOwnProperty.call(val, f)) { continue; }
        if (val[f] === undefined) { continue; }
        if (isDeepSettingObj(kk, f) && val[f] && typeof val[f] === 'object' && !Array.isArray(val[f])) {
          for (var sf in val[f]) {
            if (!Object.prototype.hasOwnProperty.call(val[f], sf) || val[f][sf] === undefined) { continue; }
            var mk3 = kk + '.' + f + '.' + sf;
            var sser = serializeSettingVal(val[f][sf]);
            if (settingsSnap[mk3] !== sser) {
              meta[mk3] = getTs();
              settingsSnap[mk3] = sser;
            }
          }
          continue;
        }
        var mk = kk + '.' + f;
        if (kk === 'schedule' && f === 'currentSemesterId' && isDemoSemesterId(val[f], s)) {
          continue;
        }
        var fser = serializeSettingVal(val[f]);
        if (settingsSnap[mk] !== fser) {
          meta[mk] = getTs();
          settingsSnap[mk] = fser;
        }
      }
    }
  }

  /**
   * 「仅数据」同步范围的指纹（v0.5.2）。
   * 只覆盖真正会同步的数据部分（去掉 settings / 导出时间 / 设备信息），
   * 用来判断「这一次保存到底有没有动到数据」—— 只改了设置就不该排同步。
   */
  function dataSig() {
    var o = {};
    var hasDemo = hasAnyDemoSemester(state);
    for (var k in state) {
      if (!Object.prototype.hasOwnProperty.call(state, k)) { continue; }
      if (k === 'settings' || k === 'exportedAt' || k === 'device' || k === 'appVersion' || k === 'settingsMeta') { continue; }
      o[k] = hasDemo && Array.isArray(state[k]) ? state[k].slice() : state[k];
    }
    if (hasDemo) { stripDemoData(o); }
    return JSON.stringify(o);
  }

  function fullSig() {
    stampChangedSettings(state);
    var hasDemo = hasAnyDemoSemester(state);
    var o = {};
    for (var k in state) {
      if (!Object.prototype.hasOwnProperty.call(state, k)) { continue; }
      if (k === 'exportedAt' || k === 'device' || k === 'appVersion') { continue; }
      if (hasDemo && (k === 'settings' || k === 'settingsMeta')) {
        o[k] = deepCopy(state[k]);
      } else {
        o[k] = hasDemo && Array.isArray(state[k]) ? state[k].slice() : state[k];
      }
    }
    if (hasDemo) { stripDemoData(o); }
    return JSON.stringify(o);
  }

  /* ══════════════════════════════════════════════════════════════
     长期任务（v0.3.7）

     志愿时长、跑步里程、阅读量这种"攒进度"的目标：
       · 每条自带单位和目标值，**各自统计**（各自算进度、完成率）；
       · 每一笔记录单独存（entries），所以"今日 / 本周 / 累计"都能算出来，
         记错了可以删掉某一笔，不会像"直接改总数"那样说不清；
       · 每条一个 showInToday：要不要在今日页和普通作业一起出现，用户自己定。
     和「作业」是两张表，互不影响：作业的条数 / 完成率里不会混进长期任务。
     ══════════════════════════════════════════════════════════════ */

  /* ══════════════════════════════════════════════════════════════
     任务（v0.4.2：把「每日任务」与「长期任务」合并成一张表）

     一条任务 = 节奏（选填）+ 累计目标（选填）
       cadence：{ type:'daily|weekly|weekdays|everyN|unlimited', times, weekdays, intervalDays }
                null / unlimited = 每天不限次（想记就记，永不自动收起）
       goal   ：{ target, unit } 或 null（只打卡、不攒进度条）

     唯一事实来源是 entries（每一笔完成）：
       · 节奏的"今天/本周做了几次" = 数落在这个周期里的 entries
       · 累计进度               = 所有 entries 的 amount 求和
     所以不存在两份数据要对账，"联动"这个词也就不需要了。

     老数据（longTasks 表）在 migrate 里无损并过来，老表只归档不删除，
     便于回退；并过的条目带 migratedFrom 标记，可追溯。
     ══════════════════════════════════════════════════════════════ */

  var TASK_UNLIMITED = { type: 'unlimited' };

  function todoRaw() { return (state.tasks2 || (state.tasks2 = [])); }
  function todoList(semId) {
    var list = liveOnly(todoRaw());
    var cur = currentSemester();
    var sid = semId || (cur && cur.id);
    var demoMap = demoSemesterIds();
    var inDemo = !!(sid && demoMap[sid]);
    var isoOn = !!semesterIsolationSettings().tasks2;
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (inDemo) {
        if (r.semesterId !== sid) { continue; }
      } else {
        if (r.isDemo === true || (r.semesterId && demoMap[r.semesterId])) { continue; }
        if (isoOn && sid && r.semesterId && r.semesterId !== sid) { continue; }
      }
      out.push(r);
    }
    return out;
  }
  function todoById(id) {
    var list = todoRaw();
    for (var i = 0; i < list.length; i++) { if (list[i].id === id && !list[i].deletedAt) { return list[i]; } }
    return null;
  }
/**
 * 显示口径（v0.4.3 简化）：不再分「每日/长期」两张卡，只剩显示 / 不显示。
 * 仍返回 {daily,long} 两个键（老调用方与老配置还在读），两者恒等。
 * 老字段兼容：showInToday === false 视为两处都不显示。
 */
function todoDisplay(t) {
  if (!t) { return { daily: false, long: false }; }
  var show = t.showInToday !== false;
  return { daily: show, long: show };
}

/**
 * 今日任务卡的数据源（v0.4.3：不再分「每日/长期」两张卡，统一为一处）。
 * 兼容老字段：showInToday === false 视为不显示；其余都显示。
 */
function todoDailyList() {
  var list = todoList(), out = [];
  for (var i = 0; i < list.length; i++) {
    if (list[i].archived) { continue; }
    if (list[i].showInToday === false) { continue; }
    out.push(list[i]);
  }
  return out;
}
/** 保留这个名字给老调用方（升级期兼容），语义与 todoDailyList 相同 */
  /** 在今日页出现过的任务（两张卡合并的视图） */
  function todoTodayList() { return todoDailyList(); }
  /** 一笔记录落在本地哪一天（老数据只有 at，新数据带 k） */
  function todoEntryDay(e) {
    if (!e) { return ''; }
    if (e.k) { return e.k; }
    if (!e.at) { return ''; }
    var d = new Date(e.at);
    return isNaN(d.getTime()) ? '' : dateKey(d);
  }
  function todoLiveEntries(t) {
    var es = (t && t.entries) || [], out = [];
    for (var i = 0; i < es.length; i++) { if (!es[i].deletedAt) { out.push(es[i]); } }
    return out;
  }
  /** 某天完成几次（一笔算一次；amount 只用于累计量） */
  /* ══ v0.5.1 通知个性化 / 每日提醒 的读取与清理 ══ */

  /** 每日提醒设置（补全默认值，永不返回 null） */
  function notifDaily() {
    var st = (state && state.settings && state.settings.notifications) || {};
    var d = st.daily || {};
    return {
      enabled: d.enabled === true,
      times: Array.isArray(d.times) ? d.times.slice() : ['07:30', '21:00'],
      mode: d.mode === 'always' ? 'always' : 'pending',
      skipWhenDone: d.skipWhenDone !== false,
      includeEvents: d.includeEvents !== false,
      weekdaysOnly: d.weekdaysOnly === true,
      form: (d.form === 'byType' || d.form === 'each') ? d.form : 'summary',
      includeUnplanned: d.includeUnplanned === true,
      maxPerNotify: (Number(d.maxPerNotify) > 0) ? Math.round(Number(d.maxPerNotify)) : 3,
      maxEachItems: (Number(d.maxEachItems) > 0) ? Math.round(Number(d.maxEachItems)) : 8,
      eventReminders: d.eventReminders !== false,
      quietEnabled: d.quietEnabled !== false,
      quietStart: d.quietStart || '23:00',
      quietEnd: d.quietEnd || '07:30',
      quietPierce: d.quietPierce !== false
    };
  }

  /** 智能提醒与 AI 写法设置（补全默认值，永不返回 null；不含 API Key） */
  function notifSmart() {
    var st = (state && state.settings && state.settings.notifications) || {};
    var m = (st.smart && typeof st.smart === 'object') ? st.smart : {};
    var tone = (m.tone === 'concise' || m.tone === 'natural' || m.tone === 'warm' || m.tone === 'custom') ? m.tone : 'natural';
    var lastPreset = (m.lastPreset === 'concise' || m.lastPreset === 'natural' || m.lastPreset === 'warm') ? m.lastPreset : 'natural';
    var ref = (m.refreshPolicy === 'daily' || m.refreshPolicy === '6h' || m.refreshPolicy === 'manual') ? m.refreshPolicy : 'onChange';
    var tl = (m.thinkingLevel === 'off' || m.thinkingLevel === 'low' || m.thinkingLevel === 'high') ? m.thinkingLevel : 'auto';
    var nh = Number(m.nearHours);
    if (nh !== 24 && nh !== 48 && nh !== 72) { nh = 48; }
    var rd = (m.radarDays === 0 || m.radarDays === '0') ? 0 : Number(m.radarDays);
    if (rd !== 0 && rd !== 14 && rd !== 30 && rd !== 60) { rd = 30; }
    var rl = Number(m.relayDays);
    if (rl !== 3 && rl !== 7 && rl !== 14) { rl = 7; }
    var mw = (m.mergeWinMin === 0 || m.mergeWinMin === '0') ? 0 : Number(m.mergeWinMin);
    if (mw !== 0 && mw !== 15 && mw !== 30) { mw = 15; }
    var ar = (m.antiRepeatKeep === 0 || m.antiRepeatKeep === '0') ? 0 : Number(m.antiRepeatKeep);
    if (ar !== 0 && ar !== 5 && ar !== 10) { ar = 5; }
    var fr = (m.freedom === 'free') ? 'free' : 'standard';
    return {
      aiEnabled: m.aiEnabled !== false,
      mode: m.mode === 'anchor' ? 'anchor' : 'full',
      freedom: fr,
      tone: tone,
      lastPreset: lastPreset,
      prefText: String(m.prefText || ''),
      soulMd: String(m.soulMd || ''),
      contextMd: String(m.contextMd || ''),
      refreshPolicy: ref,
      thinkingLevel: tl,
      nearHours: nh,
      radarDays: rd,
      radarExam: m.radarExam !== false,
      radarLongTask: m.radarLongTask !== false,
      relayDays: rl,
      mergeConsec: m.mergeConsec !== false,
      mergeWinMin: mw,
      antiRepeatKeep: ar,
      scopeClass: m.scopeClass !== false,
      scopeEvent: m.scopeEvent !== false,
      scopeHw: m.scopeHw !== false,
      scopeTask: m.scopeTask !== false,
      ctxSemester: m.ctxSemester !== false,
      ctxSchedule: m.ctxSchedule !== false,
      ctxTaskProfile: m.ctxTaskProfile !== false,
      ctxSkipFeedback: m.ctxSkipFeedback !== false
    };
  }

  /** 个性化覆盖表（补齐 shape） */
  function notifOverrides() {
    var st = (state && state.settings && state.settings.notifications) || null;
    if (!st) { return { v: 1, courses: {}, tasks: {}, taskDates: {}, eventTypes: {}, events: {} }; }
    if (!st.overrides || typeof st.overrides !== 'object') {
      st.overrides = { v: 1, courses: {}, tasks: {}, taskDates: {}, eventTypes: {}, events: {} };
    }
    var o = st.overrides;
    if (!o.courses || typeof o.courses !== 'object') { o.courses = {}; }
    if (!o.tasks || typeof o.tasks !== 'object') { o.tasks = {}; }
    if (!o.taskDates || typeof o.taskDates !== 'object') { o.taskDates = {}; }
    if (!o.eventTypes || typeof o.eventTypes !== 'object') { o.eventTypes = {}; }
    if (!o.events || typeof o.events !== 'object') { o.events = {}; }
    if (!o.v) { o.v = 1; }
    return o;
  }

  /** 单条日程的提醒提前量；null = 跟随默认，-1 = 静音 */
  function eventNotifLeadMin(eventId) {
    var o = notifOverrides();
    var rec = o.events && o.events[eventId];
    if (rec && typeof rec.leadMin === 'number' && isFinite(rec.leadMin)) { return rec.leadMin; }
    return null;
  }

  /** 某门课实际生效的提前量；-1 = 该课不提醒 */
  function courseLeadMin(courseId) {
    var o = notifOverrides();
    var rec = o.courses[courseId];
    if (rec && typeof rec.leadMin === 'number' && isFinite(rec.leadMin)) { return rec.leadMin; }
    var st = (state.settings && state.settings.notifications) || {};
    var d = Number(st.defaultOffset);
    return isFinite(d) && d >= 0 ? d : 15;
  }

  /** 某个统一任务的提醒设置 */
  function taskNotif(taskId) {
    var o = notifOverrides();
    var rec = o.tasks[taskId] || {};
    return {
      times: Array.isArray(rec.times) ? rec.times.slice() : [],
      mute: rec.mute === true,
      onlyWhenPending: rec.onlyWhenPending !== false
    };
  }

  /** 旧作业条目的到期提前小时数；null = 未设置 */
  function legacyTaskLeadHours(taskId) {
    var o = notifOverrides();
    var rec = o.taskDates[taskId];
    if (rec && typeof rec.leadHours === 'number' && isFinite(rec.leadHours)) { return rec.leadHours; }
    return null;
  }

  /** 日程类型默认提前量；null = 未设置 */
  function eventTypeLeadMin(typeKey) {
    var o = notifOverrides();
    var rec = o.eventTypes[typeKey];
    if (rec && typeof rec.leadMin === 'number' && isFinite(rec.leadMin)) { return rec.leadMin; }
    return null;
  }

  /** 老存档补默认：给 s 补齐 notifications.daily / overrides */
  function ensureNotifExtras(s) {
    if (!s || !s.settings) { return s; }
    if (!s.settings.notifications || typeof s.settings.notifications !== 'object') {
      s.settings.notifications = { enabled: false, defaultOffset: 15 };
    }
    var nn = s.settings.notifications;
    if (!nn.daily || typeof nn.daily !== 'object') {
      nn.daily = { enabled: false, times: ['07:30', '21:00'], mode: 'pending',
        skipWhenDone: true, includeEvents: true, weekdaysOnly: false };
    } else {
      if (!Array.isArray(nn.daily.times)) { nn.daily.times = ['07:30', '21:00']; }
      /* v0.5.1c：老存档补通知形式相关字段 */
      if (nn.daily.form !== 'byType' && nn.daily.form !== 'each') { nn.daily.form = 'summary'; }
      if (typeof nn.daily.includeUnplanned !== 'boolean') { nn.daily.includeUnplanned = false; }
      if (!(Number(nn.daily.maxPerNotify) > 0)) { nn.daily.maxPerNotify = 3; }
      if (!(Number(nn.daily.maxEachItems) > 0)) { nn.daily.maxEachItems = 8; }
      if (typeof nn.daily.skipWhenDone !== 'boolean') { nn.daily.skipWhenDone = true; }
      if (typeof nn.daily.includeEvents !== 'boolean') { nn.daily.includeEvents = true; }
      if (typeof nn.daily.weekdaysOnly !== 'boolean') { nn.daily.weekdaysOnly = false; }
      if (nn.daily.mode !== 'always') { nn.daily.mode = 'pending'; }
      if (typeof nn.daily.eventReminders !== 'boolean') { nn.daily.eventReminders = true; }
      if (typeof nn.daily.quietEnabled !== 'boolean') { nn.daily.quietEnabled = true; }
      if (!nn.daily.quietStart) { nn.daily.quietStart = '23:00'; }
      if (!nn.daily.quietEnd) { nn.daily.quietEnd = '07:30'; }
      if (typeof nn.daily.quietPierce !== 'boolean') { nn.daily.quietPierce = true; }
      nn.daily.enabled = nn.daily.enabled === true;
    }
    if (!nn.overrides || typeof nn.overrides !== 'object') {
      nn.overrides = { v: 1, courses: {}, tasks: {}, taskDates: {}, eventTypes: {}, events: {} };
    } else {
      var o = nn.overrides;
      if (!o.v) { o.v = 1; }
      ['courses', 'tasks', 'taskDates', 'eventTypes', 'events'].forEach(function (k) {
        if (!o[k] || typeof o[k] !== 'object') { o[k] = {}; }
      });
    }
    if (!nn.smart || typeof nn.smart !== 'object') {
      nn.smart = {
        aiEnabled: true, mode: 'full', tone: 'natural', lastPreset: 'natural',
        prefText: '', soulMd: '', contextMd: '', refreshPolicy: 'onChange',
        nearHours: 48, radarDays: 30, radarExam: true, radarLongTask: true, relayDays: 7,
        mergeConsec: true, mergeWinMin: 15, antiRepeatKeep: 5,
        scopeClass: true, scopeEvent: true, scopeHw: true, scopeTask: true
      };
    }
    return s;
  }

  /** 清理指向不存在/已删除记录的覆盖项 */
  function cleanOrphanOverrides() {
    var o = notifOverrides();
    var removed = 0;
    function alive(table, id) {
      var list = state[table] || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id && !isDeleted(list[i])) { return true; }
      }
      return false;
    }
    var k;
    for (k in o.courses) {
      if (Object.prototype.hasOwnProperty.call(o.courses, k) && !alive('courses', k)) { delete o.courses[k]; removed++; }
    }
    for (k in o.tasks) {
      if (Object.prototype.hasOwnProperty.call(o.tasks, k) && !alive('tasks2', k)) { delete o.tasks[k]; removed++; }
    }
    for (k in o.taskDates) {
      if (Object.prototype.hasOwnProperty.call(o.taskDates, k) && !alive('tasks', k)) { delete o.taskDates[k]; removed++; }
    }
    for (k in o.events) {
      if (Object.prototype.hasOwnProperty.call(o.events, k) && !alive('events', k)) { delete o.events[k]; removed++; }
    }
    for (k in o.eventTypes) {
      if (Object.prototype.hasOwnProperty.call(o.eventTypes, k) && !isBuiltInTypeKey(k)) {
        var tList = state.types || [], tAlive = false;
        for (var ti = 0; ti < tList.length; ti++) {
          if (tList[ti] && (tList[ti].key === k || tList[ti].id === k) && !isDeleted(tList[ti])) { tAlive = true; break; }
        }
        if (!tAlive) { delete o.eventTypes[k]; removed++; }
      }
    }
    return removed;
  }

  /** 课程被重映射时，把覆盖项的 key 一起搬过去 */
  function remapCourseOverrides(map) {
    if (!map) { return; }
    var o = notifOverrides();
    var keys = Object.keys(o.courses);
    for (var i = 0; i < keys.length; i++) {
      var from = keys[i];
      var to = map[from];
      if (to && to !== from) { o.courses[to] = o.courses[from]; delete o.courses[from]; }
    }
  }

  /** 当天累计的「量」（只算未删除记录） */
  function todoDaySum(t, dayKey) {
    var es = todoLiveEntries(t), sum = 0;
    for (var i = 0; i < es.length; i++) {
      if (todoEntryDay(es[i]) !== dayKey) { continue; }
      var a = Number(es[i].amount);
      if (isFinite(a)) { sum += a; }
    }
    return sum;
  }

  function todoDayCount(t, dayKey) {
    var es = todoLiveEntries(t), n = 0;
    for (var i = 0; i < es.length; i++) { if (todoEntryDay(es[i]) === dayKey) { n++; } }
    return n;
  }
  /** 今天/本周 应当做几次；Infinity = 不限次 */
  function todoRequired(t, date) {
    var c = (t && t.cadence) || TASK_UNLIMITED;
    if (c.type === 'unlimited' || !c.type) { return Infinity; }
    var d0 = new Date(date || new Date()); d0.setHours(0, 0, 0, 0);
    /**
     * v0.4.4：锚点必须是**任务创建日**，不能是"今天"。
     * 以前 anchor = new Date() → 每过一天锚点跟着平移，同一个日期算出来的
     * req 天天变（"每 2 天"变成天天做）。createdAt 缺失（极老数据）才退回今天。
     * diffDays 用 Math.round：按本地午夜相减，夏令时那两天差 23/25 小时也不会偏一天。
     */
    var anchor = null;
    if (t && t.createdAt) {
      var born = new Date(t.createdAt);
      if (!isNaN(born.getTime())) { anchor = parseDateKey(dateKey(born)); }
    }
    if (!anchor) { anchor = parseDateKey(dateKey(new Date())); }
    var diffDays = Math.round((anchor.getTime() - d0.getTime()) / 86400000);
    var interval = Math.max(1, Number(c.intervalDays) || 1);
    if (c.type === 'daily') { return c.times || 1; }
    if (c.type === 'weekly') { return c.times || 1; }
    if (c.type === 'everyN') { return (diffDays % interval === 0) ? (c.times || 1) : 0; }
    if (c.type === 'weekdays') {
      var wd = weekdayOf(d0);
      return (c.weekdays || []).indexOf(wd) >= 0 ? (c.times || 1) : 0;
    }
    if (c.type === 'everyNDow') {
      var wd2 = weekdayOf(d0);
      if ((c.weekdays || []).indexOf(wd2) < 0) { return 0; }
      var weekDiff = Math.round((mondayOf(d0).getTime() - mondayOf(anchor).getTime()) / (7 * 86400000));
      return (((weekDiff % interval) + interval) % interval === 0) ? (c.times || 1) : 0;
    }
    return 1;
  }
  /** 当期目标（0 = 没有节奏或今天非计划日，永不自动收起） */
  function todoPeriodGoal(t, date) {
    var c = (t && t.cadence) || TASK_UNLIMITED;
    if (c.type === 'unlimited' || !c.type) { return 0; }
    if (c.type === 'weekly') { return c.times || 1; }
    if (c.type === 'daily') { return c.times || 1; }
    var req = todoRequired(t, date || new Date());
    return (isFinite(req) && req > 0) ? req : 0;
  }
  function todoIsWeekly(t) {
    var c = (t && t.cadence) || TASK_UNLIMITED;
    return c.type === 'weekly';
  }
  /** 周期标识：用来判断"本期是否已收起"（跨周期自动失效） */
  function todoPeriodKey(t, date) {
    if (todoIsWeekly(t)) {
      var d = date ? new Date(date) : new Date();
      return 'W' + dateKey(mondayOf(d));
    }
    return dateKey(date || new Date());
  }
  /** 当期已完成几次 */
  function todoPeriodDone(t, date) {
    var dayKey = dateKey(date || new Date());
    if (todoIsWeekly(t)) {
      var monday = mondayOf(date || new Date());
      var sum = 0;
      for (var i = 0; i < 7; i++) { sum += todoDayCount(t, dateKey(addDays(monday, i))); }
      return sum;
    }
    return todoDayCount(t, dayKey);
  }
  /** 累计（所有 entries 的 amount 之和） */
  /**
   * 本周一共应做几次：按计划**逐天**累加（每天 / 指定星期 / 每 N 天 都能算）。
   * 因为 everyN 的「周期」是一天，光靠 todoPeriodGoal 拿不到一周的总量。
   */
  function todoWeekGoal(t, date) {
    var c = (t && t.cadence) || TASK_UNLIMITED;
    if (!c.type || c.type === 'unlimited') { return 0; }
    /* weekly 的目标本来就是"一周几次"，不能逐天累加（会变成 7 倍） */
    if (c.type === 'weekly') { return c.times || 1; }
    /* 其余按天算：daily → times×7；weekdays → 命中的天数×times；everyN → 落在节奏上的天数×times */
    var d = date || new Date();
    var monday = mondayOf(d), sum = 0;
    for (var i = 0; i < 7; i++) {
      var req = todoRequired(t, addDays(monday, i));
      if (req !== Infinity && req > 0) { sum += req; }
    }
    return sum;
  }
  /** 本周已完成几次（按天累加） */
  function todoWeekDone(t, date) {
    var d = date || new Date();
    var monday = mondayOf(d), sum = 0;
    for (var i = 0; i < 7; i++) { sum += todoDayCount(t, dateKey(addDays(monday, i))); }
    return sum;
  }

  function todoTotal(t) {
    var es = todoLiveEntries(t), sum = 0;
    for (var i = 0; i < es.length; i++) { sum += Number(es[i].amount) || 0; }
    return Math.round(sum * 100) / 100;
  }
  /** 一条任务的完整进度快照（界面直接用，避免各处各算） */
  function todoProgress(t, date) {
    var goal = (t && t.goal) || null;
    var total = todoTotal(t);
    var target = goal ? (Number(goal.target) || 0) : 0;
    var pGoal = todoPeriodGoal(t, date);
    var pDone = todoPeriodDone(t, date);
    return {
      today: todoDayCount(t, dateKey(date || new Date())),
      periodDone: pDone,
      periodGoal: pGoal,
      periodUnit: todoIsWeekly(t) ? '本周' : '今天',
      required: todoRequired(t, date),
      total: total,
      target: target,
      rate: target > 0 ? Math.min(1, total / target) : 0,
      percent: target > 0 ? Math.round(Math.min(1, total / target) * 100) : 0,
      hasGoal: !!goal,
      goalReached: !!(target > 0 && total >= target),
      done: pGoal > 0 && pDone >= pGoal
    };
  }
  /**
   * 本期是否"收起"（→ 折进「已完成」）：
   *   有节奏且本期做满 → 收起；但用户点过「继续做」（aside === 本期标识）就不再收起。
   *   周期一换，aside 自动失效（标识不同），于是回到待办。
   */
  function todoSettled(t, date) {
    var pg = todoPeriodGoal(t, date);
    if (pg <= 0) { return false; }
    if (t.aside && t.aside === todoPeriodKey(t, date)) { return false; }
    return todoPeriodDone(t, date) >= pg;
  }
  /** 「继续做」：只取消收起，计数/记录/累计一条不动。收 id（与 todoAddEntry 一致） */
  function todoContinue(id, date) {
    var t = (id && typeof id === 'object') ? id : todoById(id);
    if (!t) { return false; }
    t.aside = todoPeriodKey(t, date);
    t.updatedAt = stampAfter(t.updatedAt || t.createdAt);
    save(true);
    return true;
  }
  /** 打卡一次（确认即 +1，无论完成状态） */
  function todoAddEntry(id, amount, note, opts) {
    var t = todoById(id);
    if (!t) { return null; }
    var amt;
    if (amount == null || amount === '') {
      amt = 1;
    } else {
      amt = Number(amount);
      if (!isFinite(amt) || amt <= 0) { return null; }
    }
    if (!t.entries) { t.entries = []; }
    var now = new Date();
    var atDate = now;
    if (opts && opts.at) {
      var cand = (opts.at instanceof Date) ? opts.at : new Date(opts.at);
      if (!isNaN(cand.getTime())) {
        if (cand.getTime() > now.getTime() + 60000) { return null; }
        atDate = (cand.getTime() > now.getTime()) ? now : cand;
      }
    }
    var kVal = (opts && opts.k && parseDateKey(opts.k)) ? String(opts.k) : dateKey(atDate);
    if (kVal > dateKey(now)) { return null; }
    var e = {
      id: uid(), k: kVal, at: atDate.toISOString(), updatedAt: now.toISOString(),
      amount: amt, note: String(note || '').slice(0, 120)
    };
    if (opts && opts.src) { e.src = opts.src; }
    t.entries.push(e);
    t.updatedAt = e.updatedAt;
    if (!t.createdAt) { t.createdAt = e.at; }
    save(true);
    return e;
  }
  function todoRemoveEntry(id, entryId) {
    var t = todoById(id);
    if (!t || !t.entries) { return false; }
    for (var i = 0; i < t.entries.length; i++) {
      if (t.entries[i].id === entryId && !t.entries[i].deletedAt) {
        var delAt = stampAfter(t.entries[i].updatedAt || t.entries[i].at);
        t.entries[i].deletedAt = delAt;   // 软删除，回收站可恢复
        t.entries[i].updatedAt = delAt;   // ★ 条目自己的时间戳：不更新它，删除就传不出去
        t.updatedAt = delAt;
        save(true);
        return true;
      }
    }
    return false;
  }
  /** 撤销最近的一笔未删除记录（按时间戳比较，防止跨设备合并后数组乱序删错历史） */
  function todoUndoLast(id) {
    var t = todoById(id);
    if (!t || !t.entries) { return false; }
    var bestIdx = -1, bestStamp = '';
    for (var j = 0; j < t.entries.length; j++) {
      var cur = t.entries[j];
      if (!cur || cur.deletedAt) { continue; }
      var st = String(cur.at || cur.updatedAt || '');
      if (bestIdx < 0 || st >= bestStamp) { bestIdx = j; bestStamp = st; }
    }
    if (bestIdx < 0) { return false; }
    var i = bestIdx;
    var undoAt = stampAfter(t.entries[i].updatedAt || t.entries[i].at);
    t.entries[i].deletedAt = undoAt;
    t.entries[i].updatedAt = undoAt;
    t.updatedAt = undoAt;
    save(true);
    return true;
  }
  function todoUpsert(patch) {
    patch = patch || {};
    var t = patch.id ? todoById(patch.id) : null;
    var nowIso = new Date().toISOString();
    if (!t) {
      var curSemT2 = currentSemester();
      t = {
        id: uid(), text: '', colorKey: '#5B8DEF',
        semesterId: patch.semesterId != null ? String(patch.semesterId || '') : ((curSemT2 && curSemT2.id) || ''),
        cadence: TASK_UNLIMITED, goal: null,
        showInToday: true, entries: [], createdAt: nowIso, updatedAt: nowIso
      };
      todoRaw().push(t);
    }
    var keys = ['text', 'colorKey', 'showInToday', 'archived', 'note', 'aside', 'showDaily', 'showLong', 'swipeTimes', 'due', 'semesterId'];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (Object.prototype.hasOwnProperty.call(patch, k)) {
        if (k === 'due') {
          var dv = patch.due ? String(patch.due).trim() : '';
          t.due = parseDateKey(dv) ? dv : '';
        } else {
          t[k] = patch[k];
        }
      }
    }
    /* v0.4.3：显式设过 showDaily/showLong 就把老的 showInToday 归位，
       否则 todoDisplay() 里的 showInToday===false 兜底会把两条卡都关掉。 */
    if (Object.prototype.hasOwnProperty.call(patch, 'showDaily') ||
        Object.prototype.hasOwnProperty.call(patch, 'showLong')) {
      if (!Object.prototype.hasOwnProperty.call(patch, 'showInToday')) { t.showInToday = true; }
      if (!Object.prototype.hasOwnProperty.call(patch, 'showDaily')) { t.showDaily = !!t.showDaily; }
      if (!Object.prototype.hasOwnProperty.call(patch, 'showLong')) { t.showLong = !!t.showLong; }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'cadence')) {
      var c = patch.cadence;
      t.cadence = (!c || c.type === 'unlimited') ? TASK_UNLIMITED : {
        type: c.type, times: Math.max(1, Number(c.times) || 1),
        intervalDays: Math.max(1, Number(c.intervalDays) || 1),
        weekdays: (c.weekdays || [1, 2, 3, 4, 5]).slice()
      };
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'goal')) {
      var g = patch.goal;
      t.goal = (!g || !(Number(g.target) > 0)) ? null : {
        target: Number(g.target), unit: String(g.unit || '').slice(0, 12)
      };
    }
    t.updatedAt = stampAfter(t.updatedAt || t.createdAt);
    save(true);
    return t;
  }
  function todoRemove(id) {
    var t = todoById(id);
    if (!t) { return false; }
    softDelete('tasks2', t);
    save(true);
    return true;
  }

  /** 计算任务 DDL 剩余天数与展示标签 */
  function todoDueInfo(t, todayK) {
    var due = (t && t.due) ? String(t.due).trim() : '';
    if (!parseDateKey(due)) {
      return { due: '', kind: 'none', diffDays: 9999, isOverdue: false, isToday: false, isSoon: false, label: '' };
    }
    var today = todayK || dateKey(new Date());
    var d = dayDiff(due, today);
    if (d < 0) {
      return { due: due, kind: 'overdue', diffDays: d, isOverdue: true, isToday: false, isSoon: true, label: '逾期 ' + (-d) + ' 天' };
    }
    if (d === 0) {
      return { due: due, kind: 'today', diffDays: 0, isOverdue: false, isToday: true, isSoon: true, label: '今天截止' };
    }
    if (d === 1) {
      return { due: due, kind: 'soon', diffDays: 1, isOverdue: false, isToday: false, isSoon: true, label: '明天截止' };
    }
    if (d <= 3) {
      return { due: due, kind: 'soon', diffDays: d, isOverdue: false, isToday: false, isSoon: true, label: '剩 ' + d + ' 天' };
    }
    var m = Number(due.slice(5, 7)), dd = Number(due.slice(8, 10));
    return { due: due, kind: 'normal', diffDays: d, isOverdue: false, isToday: false, isSoon: false, label: m + '/' + dd + ' 截止' };
  }

  /**
   * 迁移（v0.4.2）：把老的「长期任务」无损并进新表。
   *
   * 老模型 { name, unit, target, entries[{amount, at}] } → 新模型
   *   { text: name, cadence: unlimited, goal: {target, unit}, entries: 原样保留 }
   * 老条目没有日期键 k，补一个由 at 推出来的 k（不改 amount，进度一分不差）。
   *
   * 幂等：全部并完把老表条目标记 archived，第二次进来就没有可并的了。
   * 老表**不删除**，留在数据里可回退。
   */
  function migrateLongTasksIntoToDos(target) {
    var st = target || state;
    if (!st) { return 0; }
    var old = st.longTasks || [];
    if (!st.tasks2) { st.tasks2 = []; }
    var moved = 0;
    for (var i = 0; i < old.length; i++) {
      var o = old[i];
      if (!o || o.archived || o.deletedAt) { continue; }
      var entries = [];
      var es = o.entries || [];
      for (var j = 0; j < es.length; j++) {
        var e = es[j];
        if (!e) { continue; }
        entries.push({
          id: e.id || uid(), k: todoEntryDay(e), at: e.at || '',
          amount: Number(e.amount) || 0,
          note: e.note || '',
          migratedFrom: 'longTasks',
          deletedAt: e.deletedAt || null
        });
      }
      st.tasks2.push({
        id: o.id || uid(),
        text: o.name || '未命名',
        colorKey: o.colorKey || '#5B8DEF',
        cadence: TASK_UNLIMITED,
        goal: (Number(o.target) > 0) ? { target: Number(o.target), unit: String(o.unit || '') } : null,
        showInToday: o.showInToday !== false,
        archived: false,
        entries: entries,
        migratedFrom: 'longTasks',
        createdAt: o.createdAt || (entries.length ? entries[0].at : new Date().toISOString()),
        updatedAt: o.updatedAt || new Date().toISOString()
      });
      o.archived = true;                       // 幂等：不再重复并
      o.migratedTo = 'tasks2';
      moved++;
    }
    return moved;
  }


  /* ── 学期关键时间点（期中 / 期末 / 交作业 DDL / 其他） ──────────
     存在 semester.keyDates，跟着学期一起走，导出导入天然带上。
     形状：{ id, date: 'YYYY-MM-DD', title, type, note, updatedAt }
     ─────────────────────────────────────────────────────────── */

  var KEYDATE_TYPES = [
    { k: 'midterm', t: '期中', color: '#F5A524' },
    { k: 'final', t: '期末', color: '#E5484D' },
    { k: 'ddl', t: '截止', color: '#5B8DEF' },
    { k: 'other', t: '其他', color: '#30A46C' }
  ];

  /** 某学期的关键时间点（按日期升序） */
  function semesterKeyDates(sem) {
    sem = sem || currentSemester();
    var list = (sem && sem.keyDates) || [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && !list[i].deletedAt) { out.push(list[i]); }
    }
    out.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    return out;
  }
  /** 今天到某个日期的天数差（正数=还有几天，0=今天，负数=已过） */
  function daysUntil(dateKeyStr) {
    if (!dateKeyStr) { return 0; }
    var a = new Date(); a.setHours(0, 0, 0, 0);
    var b = parseDateKey(dateKeyStr);
    if (!b) { return 0; }
    return Math.round((b - a) / 86400000);
  }
  /** 新增 / 修改一个关键时间点 */
  function semesterKeyDateUpsert(patch) {
    patch = patch || {};
    var sem = currentSemester();
    if (!sem) { return null; }
    if (!sem.keyDates) { sem.keyDates = []; }
    var rec = patch.id ? null : null, i;
    for (i = 0; i < sem.keyDates.length; i++) {
      if (patch.id && sem.keyDates[i].id === patch.id) { rec = sem.keyDates[i]; break; }
    }
    if (!rec) {
      rec = { id: uid(), createdAt: new Date().toISOString() };
      sem.keyDates.push(rec);
    }
    if (patch.date != null) { rec.date = patch.date; }
    if (patch.title != null) { rec.title = String(patch.title); }
    if (patch.type != null) { rec.type = patch.type; }
    if (patch.note != null) { rec.note = String(patch.note); }
    rec.updatedAt = new Date().toISOString();
    sem.updatedAt = new Date().toISOString();
    save();
    return rec;
  }
  /** 删掉一个关键时间点（软删除，进回收站可恢复） */
  function semesterKeyDateRemove(id) {
    var sem = currentSemester();
    if (!sem || !sem.keyDates) { return false; }
    for (var i = 0; i < sem.keyDates.length; i++) {
      if (sem.keyDates[i].id === id) {
        var kdDelAt = stampAfter(sem.keyDates[i].updatedAt || sem.keyDates[i].createdAt);
        sem.keyDates[i].deletedAt = kdDelAt;
        sem.keyDates[i].updatedAt = kdDelAt;
        sem.updatedAt = stampAfter(sem.updatedAt);
        save();
        return true;
      }
    }
    return false;
  }

  function longTaskRaw() { return (state.longTasks || (state.longTasks = [])); }
  /** 还活着的长期任务（界面显示用） */
  /** 还活着的长期任务（**不含已归档的** —— 迁移后的老记录要藏起来，不能在旧界面复活） */
  function longTaskList() {
    var raw = longTaskRaw(), out = [];
    for (var i = 0; i < raw.length; i++) {
      if (!raw[i] || raw[i].deletedAt || raw[i].archived) { continue; }
      out.push(raw[i]);
    }
    return out;
  }

  function longTaskById(id) {
    var list = longTaskRaw();
    for (var i = 0; i < list.length; i++) { if (list[i].id === id && !list[i].deletedAt) { return list[i]; } }
    return null;
  }

  /** 一笔记录落在本地哪一天（at 是 ISO，跨时区直接切前 10 位会偏） */
  function longTaskEntryDay(e) {
    if (!e || !e.at) { return ''; }
    var d = new Date(e.at);
    return isNaN(d.getTime()) ? '' : dateKey(d);
  }

  /** 某条长期任务的进度：今日 / 近 7 天 / 累计（都从 entries 现算） */
  function longTaskStats(t, todayK) {
    var entries = (t && t.entries) || [];
    var total = 0, today = 0, week = 0;
    var weekFrom = todayK ? dateKey(addDays(parseDateKey(todayK), -6)) : '';
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].deletedAt) { continue; }   // v0.4.1：删掉的那一笔不算进度
      var amt = Number(entries[i].amount) || 0;
      total += amt;
      var day = longTaskEntryDay(entries[i]);
      if (todayK && day === todayK) { today += amt; }
      if (weekFrom && day && day >= weekFrom) { week += amt; }
    }
    var target = Number((t && t.target) || 0);
    var round2 = function (n) { return Math.round(n * 100) / 100; };
    return {
      total: round2(total), today: round2(today), week: round2(week),
      target: target,
      rate: target > 0 ? Math.min(1, total / target) : 0,
      percent: target > 0 ? Math.round(Math.min(1, total / target) * 100) : 0,
      done: target > 0 && total >= target
    };
  }

  /** 今日页要显示的那些（按列表顺序） */
  function longTaskTodayList() {
    var list = longTaskList();
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].showInToday !== false && !list[i].archived) { out.push(list[i]); }
    }
    return out;
  }

  /** 新建或更新一条（没有 id 就新建） */
  function longTaskUpsert(patch) {
    patch = patch || {};
    var t = patch.id ? longTaskById(patch.id) : null;
    var nowIso = new Date().toISOString();
    if (!t) {
      t = {
        id: uid(), name: '', unit: '小时', target: 0,
        colorKey: '#5B8DEF', showInToday: true, entries: [], updatedAt: nowIso
      };
      longTaskRaw().push(t);
    }
    var keys = ['name', 'unit', 'target', 'colorKey', 'showInToday', 'archived'];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (Object.prototype.hasOwnProperty.call(patch, k)) { t[k] = patch[k]; }
    }
    t.target = Number(t.target) || 0;
    t.updatedAt = stampAfter(t.updatedAt || t.createdAt);
    save(true);
    return t;
  }

  function longTaskRemove(id) {
    var t = null, list = longTaskList();
    for (var i = 0; i < list.length; i++) { if (list[i].id === id) { t = list[i]; } }
    if (!t) { return false; }
    softDelete('longTasks', t);
    save(true);
    return true;
  }

  /** 记一笔（数量可正可负，方便手滑改回来） */
  function longTaskAddEntry(id, amount, note) {
    var t = longTaskById(id);
    if (!t) { return null; }
    var amt = Number(amount);
    if (!isFinite(amt) || !amt) { return null; }
    if (!t.entries) { t.entries = []; }
    var e = {
      id: uid(), amount: amt, note: String(note || '').slice(0, 120),
      at: new Date().toISOString()
    };
    e.updatedAt = e.at;
    t.entries.push(e);
    t.updatedAt = e.at;
    save(true);
    return e;
  }

  function longTaskRemoveEntry(id, entryId) {
    var t = longTaskById(id);
    if (!t || !t.entries) { return false; }
    for (var i = 0; i < t.entries.length; i++) {
      if (t.entries[i].id === entryId && !t.entries[i].deletedAt) {
        /* v0.4.1：删掉的这一笔也进回收站（可恢复） */
        var ltDelAt = stampAfter(t.entries[i].updatedAt || t.entries[i].at);
        t.entries[i].deletedAt = ltDelAt;
        t.entries[i].updatedAt = ltDelAt;   // ★ 条目自己的时间戳
        t.updatedAt = ltDelAt;
        save(true);
        return true;
      }
    }
    return false;
  }

  /** 最近的几笔（弹窗里列出来，可删） */
  function longTaskRecentEntries(t, limit) {
    var arr = [];
    var all = ((t && t.entries) || []);
    for (var i = 0; i < all.length; i++) { if (!all[i].deletedAt) { arr.push(all[i]); } }
    arr.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); });
    return arr.slice(0, limit || 8);
  }

  /** 迁移用：拿"最后改过的时间"算出这一时段落在哪一天 */
  function occurrenceDateFor(block, sem, when) {
    var start = sem && sem.startDate ? parseDateKey(sem.startDate) : null;
    var base = start ? mondayOf(start) : mondayOf(new Date());
    var day = when && !isNaN(when.getTime()) ? when : new Date();
    var week = Math.floor(Math.round((mondayOf(day).getTime() - base.getTime()) / 86400000) / 7) + 1;
    var maxWeek = (sem && sem.weekCount) || 20;
    week = Math.max(1, Math.min(maxWeek, week));
    return addDays(base, (week - 1) * 7 + (Math.max(1, block.weekday || 1) - 1));
  }

  /** v0.3.4 迁移：把老数据里写在 block 上的备注按「只在那一周」搬到单次记录上 */
  function splitLegacyBlockNotes(s) {
    var blocks = s.blocks || [], courses = s.courses || [], sems = s.semesters || [];
    var overrides = (s.overrides || (s.overrides = []));
    var byCourse = {};
    for (var c = 0; c < courses.length; c++) { byCourse[courses[c].id] = courses[c]; }
    for (var b = 0; b < blocks.length; b++) {
      var block = blocks[b];
      if (typeof block.note !== 'string' || !block.note.trim()) { continue; }
      var text = block.note;
      var course = byCourse[block.courseId];
      // 导入时同一段备注会同时写进 course 和 block：只清掉 block 那份，课程级保留
      if (course && typeof course.note === 'string' && course.note === text) { delete block.note; continue; }
      var sem = null;
      for (var k = 0; k < sems.length; k++) {
        if (sems[k].id === (course && course.semesterId)) { sem = sems[k]; break; }
      }
      if (!sem) { sem = sems[0] || null; }
      var when = parseDateKey(block.updatedAt ? String(block.updatedAt).slice(0, 10) : '');
      var dateK = dateKey(occurrenceDateFor(block, sem, when));
      var ov = null;
      for (var o = 0; o < overrides.length; o++) {
        if (overrides[o].blockId === block.id && overrides[o].date === dateK) { ov = overrides[o]; break; }
      }
      if (!ov) {
        overrides.push({
          id: uid(), courseId: block.courseId, blockId: block.id, date: dateK, type: 'edit',
          newWeekday: null, newDate: null, newPeriodStart: null, newPeriodEnd: null,
          newStartTime: '', newEndTime: '', newLocationIds: null, newTeacherIds: null,
          newNote: text, reason: '备注迁移', updatedAt: new Date().toISOString()
        });
      } else if (!ov.newNote) {
        ov.newNote = text;
        ov.updatedAt = new Date().toISOString();
      }
      delete block.note;
    }
  }

  /** 版本迁移入口：目前只有 v1，保留结构方便以后加字段 */
  /**
   * 对当前内存里的 state 立刻跑一次迁移并保存。
   * 用途：导入配置后（applyMerge）需要马上完成 longTasks → tasks2，
   * 因为迁移原先只挂在 load() 上，导入后不重启 App 就永远不迁移。
   * 返回这次迁进来的条数（0 表示没有可迁的）。
   */
  function migrateNow() {
    if (!state) { return 0; }
    var beforeSems = liveOnly(state.semesters).length;
    var moved = migrateLongTasksIntoToDos(state);
    // 导入是合并，不是"用文件替换本机"：跳过孤儿清理（见 migrate 的说明）
    state = migrate(state, { skipOrphanCleanup: true });
    var afterSems = liveOnly(state.semesters).length;
    if (moved || afterSems !== beforeSems) { save(true); }
    return moved;
  }

  /**
   * 老配置里「我的」模块清单可能还含 longterm（长期任务已并入「任务」）。
   * 就地换成 tasks（保持它原来的位置），并把多余的 longterm 去掉。
   * 幂等：改完就没有 longterm 了。
   */
  function migrateCustomModules(s) {
    var exp = s && s.settings && s.settings.experimental;
    var ct = exp && exp.customTab;
    if (!ct || Object.prototype.toString.call(ct.modules) !== '[object Array]') { return 0; }
    var out = [], seen = {}, changed = 0;
    for (var i = 0; i < ct.modules.length; i++) {
      var k = ct.modules[i];
      if (k === 'longterm') { k = 'tasks'; changed++; }
      /* v0.5.2：作业统计模块已并入作业卡卡底的「作业统计…」弹窗，配置里直接丢弃 */
      if (k === 'hwstats') { changed++; continue; }
      if (!k || seen[k]) { continue; }
      seen[k] = 1;
      out.push(k);
    }
    if (changed) { ct.modules = out; }
    return changed;
  }

  /**
   * 数据迁移。
   * opts.skipOrphanCleanup（v0.4.4）：导入路径（migrateNow）跳过「孤儿时段 / 变动」清理。
   * 理由：那份配置可能只是**缺了 courses 数组**（老导出/手工拼的），并不代表本机
   * 那些有课的时段真的该被删；导入是合并操作，不该顺手物理删本机数据。
   *   · load() 仍按原逻辑清理（本机存档里的真孤儿该清）；
   *   · 导入后残留的孤儿留到下次启动的 load() 再清，期间界面本来就画不出来。
   */
  function firstLiveSemester(s) {
    var list = (s && s.semesters) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && !isDeleted(list[i])) { return list[i]; }
    }
    return list[0] || null;
  }

  function migrate(s, opts) {
    opts = opts || {};
    var defSem = firstLiveSemester(s);
    if (!s.settings) { s.settings = defaultSettings((defSem && defSem.id) || uid()); }
    ensureNotifExtras(s);   // v0.5.1：每日提醒 / 个性化覆盖补默认
    /**
     * v0.5.2：作业默认截止日（下次上课日 - N 天）。
     * 老配置没有这个字段 → 补 1（前一天）；用户手动选的 -1/0/2 原样保留。
     */
    if (s.settings.schedule) {
      var hwCfg = (s.settings.schedule.homework = s.settings.schedule.homework || { on: true, mode: 'line' });
      if (hwCfg.dueLeadDays == null) { hwCfg.dueLeadDays = 1; }
    }
    /**
     * v0.5.1a：把「多出来的空默认学期」清掉。
     * 放在这里而不是每次保存，是因为它要写墓碑（软删除），属于数据修复。
     */
    try { pruneEmptySemesters(s); } catch (e) { }
    defSem = firstLiveSemester(s);
    if (!s.settings.layout) { s.settings.layout = { preset: 'dual-horizontal', followDeviceSuggestion: true }; }
    // 统一为「左右」布局，旧版 stacked-vertical / auto / triple-horizontal 平滑迁移至 dual-horizontal
    s.settings.layout.preset = 'dual-horizontal';
    // 左手模式：老数据补默认值（关），布尔值原样保留
    if (typeof s.settings.layout.leftHand !== 'boolean') { s.settings.layout.leftHand = false; }
    // 闹钟 / 系统日历提前量：老数据补默认值（15 分钟）
    if (s.settings.integration && !(Number(s.settings.integration.earlyMinutes) >= 0)) {
      s.settings.integration.earlyMinutes = 15;
    }
    if (s.settings.appearance) {
      s.settings.appearance.reduceMotion = !!s.settings.appearance.reduceMotion;
      if (s.settings.appearance.tabPillStyle !== 'outline') {
        s.settings.appearance.tabPillStyle = 'glass';
      }
      s.settings.appearance.railPillAnim = (s.settings.appearance.railPillAnim === true);
      if (s.settings.appearance.modalBarStyle !== 'feather') {
        s.settings.appearance.modalBarStyle = 'frost';
      }
      if (!s.settings.appearance.modalTuningCustom
        && s.settings.appearance.modalBarA === 0.2
        && Number(s.settings.appearance.modalBarBlur) === 11) {
        delete s.settings.appearance.modalBarA;
        delete s.settings.appearance.modalBarBlur;
        if (s.settings.appearance.modalCardA === 0.9) {
          delete s.settings.appearance.modalCardA;
        }
      }
    } else {
      s.settings.appearance = defaultSettings(uid()).appearance;
    }
    /* 背景样式（纯色 / 主题色渐变），缺失或旧版色块档统一迁至「纯色」 */
    if (s.settings.appearance.bgStyle !== 'plain' && s.settings.appearance.bgStyle !== 'gradient') {
      s.settings.appearance.bgStyle = 'plain';
    }
    /* v0.5.2：作业逾期强调方式，老配置补「两者都要」 */
    if (s.settings.appearance.overdueStyle == null) { s.settings.appearance.overdueStyle = 'both'; }
    /* v0.5.3：「左侧竖条」那档换成了「左侧投影」（2px 实线太像给整行镶边），旧值迁过去 */
    if (s.settings.appearance.overdueStyle === 'bar') { s.settings.appearance.overdueStyle = 'glow'; }
    /* v0.5.2a：作业热力图大小（sm = 12px 方格靠左；lg = 铺满宽度） */
    if (s.settings.appearance.heatSize !== 'lg') { s.settings.appearance.heatSize = 'sm'; }
    /* 应用内字号档位（small = 小 / normal = 标准 / large = 大；旧版 xl 迁至 large） */
    if (s.settings.appearance.fontScale === 'xl') { s.settings.appearance.fontScale = 'large'; }
    if (!{ small: 1, normal: 1, large: 1 }[s.settings.appearance.fontScale]) {
      s.settings.appearance.fontScale = 'normal';
    }
    // v0.3.8：流畅模式（关闭 / 标准 / 深度），老数据补默认「关闭」
    if (!{ full: 1, lite: 1, min: 1 }[s.settings.appearance.perfMode]) {
      s.settings.appearance.perfMode = 'full';
    }
    // v0.1.9：「最近的课」状态色（老数据补默认值，阈值与颜色都保留用户改过的）
    var def = defaultSettings((defSem && defSem.id) || uid()).nextAlert;
    if (!s.settings.nextAlert) { s.settings.nextAlert = def; }
    else {
      var na = s.settings.nextAlert;
      if (typeof na.enabled !== 'boolean') { na.enabled = def.enabled; }
      if (!(Number(na.nearMin) > 0)) { na.nearMin = def.nearMin; }
      if (!(Number(na.soonMin) > 0)) { na.soonMin = def.soonMin; }
      if (typeof na.thickBorder !== 'boolean') { na.thickBorder = def.thickBorder; }
      na.colors = na.colors || {};
      for (var ck in def.colors) {
        if (Object.prototype.hasOwnProperty.call(def.colors, ck) && !na.colors[ck]) { na.colors[ck] = def.colors[ck]; }
      }
    }
    if (!s.periods || !s.periods.length) {
      var sid = (defSem && defSem.id) || uid();
      s.periods = makePeriods(sid);
    }
    /**
     * v0.2.1：默认作息换成新表。
     * 只有「还是老默认作息」的数据才会被换掉；用户自己改过节次时间就保持原样，
     * 免得把别人的作息覆盖掉。课程只记节次号，所以换时间不影响任何一节课的位置。
     */
    else if (isOldDefaultPeriods(s.periods)) {
      s.periods = makePeriods((defSem && defSem.id) || uid());
    }
    /**
     * v0.2.2 数据清理：删掉指向「不存在的课程」的孤儿时段 / 变动。
     * 这些记录界面上永远画不出来（找不到课程直接跳过），但会一直占着文件体积，
     * 大多是早期版本重复导入同一份课表留下的。
     */
    if (!opts.skipOrphanCleanup && Array.isArray(s.blocks) && Array.isArray(s.courses)) {
      var aliveIds = {};
      for (var ci = 0; ci < s.courses.length; ci++) {
        if (s.courses[ci] && s.courses[ci].id) { aliveIds[s.courses[ci].id] = true; }
      }
      var keptBlocks = [];
      for (var bi = 0; bi < s.blocks.length; bi++) {
        if (s.blocks[bi] && aliveIds[s.blocks[bi].courseId]) { keptBlocks.push(s.blocks[bi]); }
      }
      if (keptBlocks.length !== s.blocks.length) { s.blocks = keptBlocks; }
      if (Array.isArray(s.overrides)) {
        s.overrides = s.overrides.filter(function (ov) { return !!(ov && aliveIds[ov.courseId]); });
      }
    }
    /**
     * v0.2.3：节次表如果挂在「已经不存在的学期」上，认领给当前学期。
     * 否则一旦要补课次，就会出现「只有新补的那几节」的怪现象。
     */
    if (Array.isArray(s.periods) && Array.isArray(s.semesters) && s.semesters.length) {
      var semIds = {};
      for (var si = 0; si < s.semesters.length; si++) {
        if (s.semesters[si] && !isDeleted(s.semesters[si])) { semIds[s.semesters[si].id] = true; }
      }
      var rawCurSemId = (s.settings && s.settings.schedule && s.settings.schedule.currentSemesterId) || '';
      var curSemId = semIds[rawCurSemId] ? rawCurSemId : (defSem ? defSem.id : '');
      if (curSemId && s.settings && s.settings.schedule && !semIds[rawCurSemId]) {
        s.settings.schedule.currentSemesterId = curSemId;
      }
      var hasOwnPeriods = false;
      for (var pi = 0; pi < s.periods.length; pi++) {
        if (s.periods[pi].semesterId === curSemId) { hasOwnPeriods = true; break; }
      }
      if (!hasOwnPeriods && curSemId) {
        for (var pk = 0; pk < s.periods.length; pk++) {
          if (!semIds[s.periods[pk].semesterId]) { s.periods[pk].semesterId = curSemId; }
        }
      }
    }
    if (!s.promptTemplates || !s.promptTemplates.length) {
      s.promptTemplates = [{ id: 'default', version: PROMPT_VERSION, title: '默认课表整理提示词', body: PROMPT_TEXT, isDefault: true }];
    }
    var lists = ['semesters', 'teachers', 'locations', 'courses', 'blocks', 'overrides', 'events',
      'tasks', 'tasks2', 'longTasks', 'countdowns', 'quickTodos', 'reminders', 'tombstones'];
    for (var i = 0; i < lists.length; i++) { if (!Array.isArray(s[lists[i]])) { s[lists[i]] = []; } }

    /* ── v0.4.0：日程统一 ──────────────────────────────────────
       ① 类型表补内置种子（用户自建类型保留）；
       ② 老事件补 star / showOnTimetable：默认上周表（本来就是周表来的）、考试自动星标；
       ③ 倒计时并入日程：自动星标、不上周表。旧 countdowns 字段只读保留
          一个版本周期（meta.countdownsMigrated 记账），回滚旧版数据不丢。 */
    if (!s.meta) { s.meta = {}; }
    if (Object.prototype.toString.call(s.types) !== '[object Array]') { s.types = []; }
    normalizeBuiltInTypes(s.types);
    pruneDuplicateBuiltInTypes(s);
    for (var ei = 0; ei < s.events.length; ei++) {
      if (s.events[ei].star == null) { s.events[ei].star = (s.events[ei].type === 'exam'); }
      if (s.events[ei].showOnTimetable == null) { s.events[ei].showOnTimetable = true; }
      if (s.events[ei].archived == null) { s.events[ei].archived = false; }
    }
    /**
     * v0.4.0：「我的」页默认开启（导入过课表后「导入」直接变「我的」）。
     * 只翻转一次（meta.customTabDefaultOn 记账），之后用户手动关掉就尊重用户选择。
     */
    if (!s.meta.customTabDefaultOn) {
      if (s.settings && s.settings.experimental && s.settings.experimental.customTab) {
        s.settings.experimental.customTab.enabled = true;
      }
      s.meta.customTabDefaultOn = APP_VERSION;
    }
    /**
     * 新增「我的 · 聚焦」模块后，对老配置做一次一次性置顶迁移：
     * 若 modules 尚未含 'focus' 则插到首位；之后用户手动移除不再自动加回。
     */
    if (!s.meta.customTabFocusAdded) {
      if (s.settings && s.settings.experimental && s.settings.experimental.customTab) {
        var fmods = s.settings.experimental.customTab.modules;
        if (Object.prototype.toString.call(fmods) === '[object Array]' && fmods.indexOf('focus') < 0) {
          fmods.unshift('focus');
        }
      }
      s.meta.customTabFocusAdded = APP_VERSION;
    }
    /**
     * v0.4.4：去掉一次性闸门，改成按 id 判重的增量迁移（幂等）。
     * 以前 meta.countdownsMigrated 写过一次就不再迁 —— 用户「清空后导入旧备份」时
     * countdowns 又出现了，却永远不会变回日程，倒计时看起来全丢了。
     * 现在每次 migrate 都扫一遍，已经迁过的（id 已存在）跳过，新出现的补进来。
     * meta.countdownsMigrated 仍然写，留给会读它的旧版本做兼容标记。
     */
    for (var ci = 0; ci < s.countdowns.length; ci++) {
      var cd = s.countdowns[ci];
      if (!cd || !cd.date) { continue; }
      // 没 id 的老倒计时用「日期 + 标题」生成确定性 id，避免每次 migrate 都加一条
      var cdId = 'cdm-' + (cd.id || (String(cd.date) + '-' + String(cd.title || '').trim()));
      var cdExists = false;
      for (var ce = 0; ce < s.events.length; ce++) {
        if (s.events[ce] && s.events[ce].id === cdId) { cdExists = true; break; }
      }
      if (!cdExists && Array.isArray(s.tombstones)) {
        for (var ct = 0; ct < s.tombstones.length; ct++) {
          if (s.tombstones[ct] && s.tombstones[ct].entity === 'events' && s.tombstones[ct].id === cdId) {
            cdExists = true; break;
          }
        }
      }
      if (cdExists) { continue; }
      s.events.push({
        id: cdId, title: String(cd.title || '未命名').trim(),
        type: 'other', date: cd.date, start: '', end: '', place: '', note: '',
        star: true, showOnTimetable: false, updatedAt: new Date().toISOString()
      });
    }
    s.meta.countdownsMigrated = APP_VERSION;
    /* v0.4.1：回收站 / 墓碑 的保留期限（默认 90 天自动清理；0 = 不自动，纯手动） */
    if (!s.settings.trash) { s.settings.trash = { keepDays: 90 }; }
    if (s.settings.trash.keepDays == null) { s.settings.trash.keepDays = 90; }
    /* 同步冲突解决策略：keepBoth（保留副本，默认） | preferLocal | preferRemote */
    if (!s.settings.sync || typeof s.settings.sync !== 'object') { s.settings.sync = { conflictPolicy: 'keepBoth' }; }
    if (!{ keepBoth: 1, preferLocal: 1, preferRemote: 1 }[s.settings.sync.conflictPolicy]) {
      s.settings.sync.conflictPolicy = 'keepBoth';
    }
    /* v0.4.1：检查更新（默认不自动检查） */
    if (!s.settings.update) { s.settings.update = { auto: false, every: 'week', lastAt: '' }; }
    /* 学期数据隔离设置：默认仅作业开启按学期隔离，可在学期管理中自定义 */
    if (!s.settings.schedule || typeof s.settings.schedule !== 'object') {
      s.settings.schedule = { currentSemesterId: '', weekStartDay: 1, autoMergeConsecutive: 'auto' };
    }
    s.settings.schedule.semesterIsolation = normalizeIsolation(s.settings.schedule.semesterIsolation);
    /* 老作业补回 semesterId：按 courseId 回查（含已删课程），堵住删课后作业泄露到其他学期的漏洞 */
    if (Array.isArray(s.tasks) && Array.isArray(s.courses) && s.courses.length) {
      var crsSemMap = {};
      for (var cmi = 0; cmi < s.courses.length; cmi++) {
        var cm = s.courses[cmi];
        if (cm && cm.id && cm.semesterId) { crsSemMap[cm.id] = cm.semesterId; }
      }
      for (var tmi = 0; tmi < s.tasks.length; tmi++) {
        var tm = s.tasks[tmi];
        if (tm && !tm.semesterId && tm.courseId && crsSemMap[tm.courseId]) {
          tm.semesterId = crsSemMap[tm.courseId];
        }
      }
    }
    /**
     * v0.3.4：备注分层。
     *
     * 以前备注只有一层（时段 block），于是"这一次课的作业"写完会在每一周都冒出来。
     * 现在拆成：
     *   · 本次备注 = 单次记录 override(blockId,date).newNote，只影响那一天；
     *   · 本课备注 = course.note，这门课所有时段共用。
     * 老数据里写在 block.note 上的备注按"只在那一周"迁移：
     * 用 block.updatedAt 定位写入那一周，落到那一天的 override 上；
     * 如果它和 course.note 一模一样（导入时双写的那种），只清掉 block 上那份。
     */
    if (!s.meta || !s.meta.notesSplitAt) {
      splitLegacyBlockNotes(s);
      if (!s.meta) { s.meta = {}; }
      s.meta.notesSplitAt = APP_VERSION;
    }
    /* 「我的」模块清单里的 longterm → tasks（长期任务已并入任务） */
    migrateCustomModules(s);

    /* 老「长期任务」并进统一任务表（无损、幂等、可回退）。
       不设一次性闸门：导入老配置后可能又冒出 longTasks，每次都跑一遍，
       函数自身靠 archived 幂等（已迁的不再重复迁）。 */
    var movedN = migrateLongTasksIntoToDos(s);
    if (!s.meta) { s.meta = {}; }
    if (movedN) {
      s.meta.tasksMergedAt = APP_VERSION;
      s.meta.tasksMergedFrom = (s.meta.tasksMergedFrom || 0) + movedN;
    }
    s.schemaVersion = SCHEMA_VERSION;
    return s;
  }

  var batchDepth = 0;
  var batchDirty = false;
  var batchMeta = null;

  function stripLegacyCourseUndo(s) {
    if (!s || !Array.isArray(s.courses)) { return; }
    for (var i = 0; i < s.courses.length; i++) {
      if (s.courses[i] && Object.prototype.hasOwnProperty.call(s.courses[i], 'undo')) {
        delete s.courses[i].undo;
      }
    }
  }

  function notifySideEffectsAfterSave() {
    if (AR.WidgetData && AR.WidgetData.sync) { try { AR.WidgetData.sync(); } catch (ew) { } }
    if (AR.Reminders && AR.Reminders.sync) { try { AR.Reminders.sync(); } catch (er) { } }
  }

  function writeToStorageAndNotify(opMeta) {
    stampChangedSettings(state);
    stripLegacyCourseUndo(state);
    state.exportedAt = state.exportedAt; // 保持用户上次导出时间
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    // v0.4.6：本地存盘成功后，通知云同步「有改动待推送」（没配置时是空操作）
    if (AR.Sync && AR.Sync.onLocalSave) { try { AR.Sync.onLocalSave(); } catch (e) { } }
    if (AR.History && AR.History._onSave) { try { AR.History._onSave(opMeta); } catch (e2) { } }
    saveFailed = false;
  }

  function save(immediate, opMeta) {
    if (batchDepth > 0) {
      batchDirty = true;
      if (opMeta && !batchMeta) { batchMeta = opMeta; }
      return;
    }
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    var write = function () {
      try {
        writeToStorageAndNotify(opMeta);
      } catch (e) {
        /**
         * v0.4.4：写失败以前只打一条 console.error —— 配额满（导入大配置 / 隐私模式）
         * 时界面看起来"保存成功"，用户下次打开才发现改动全没了。
         * 现在记下标记并提示（UI 可能还没加载，所以整体兜在 try 里）。
         */
        saveFailed = true;
        console.error('保存失败', e);
        try { if (AR.UI && AR.UI.toast) { AR.UI.toast('存储空间不足，本次改动可能没保存'); } } catch (e2) { /* 提示失败不影响主流程 */ }
      }
    };
    if (immediate) { write(); } else { saveTimer = setTimeout(write, 220); }
  }

  /**
   * 原子批处理事务：在 fn 执行期间合并所有中间 save()，
   * 退出时只执行一次落盘、同步通知、操作日志写入与小组件/提醒刷新。
   */
  function batch(meta, fn) {
    if (typeof meta === 'function') { fn = meta; meta = null; }
    var isOuter = (batchDepth === 0);
    if (isOuter) {
      batchDirty = false;
      batchMeta = meta || null;
    } else if (meta && !batchMeta) {
      batchMeta = meta;
    }
    batchDepth++;
    var rollbackSnap = isOuter ? deepCopy(state) : null;
    var ret;
    var failed = false;
    try {
      ret = fn ? fn() : undefined;
    } catch (err) {
      failed = true;
      if (isOuter && rollbackSnap) {
        replaceState(rollbackSnap);
        captureSettingsSnap(state);
      }
      throw err;
    } finally {
      batchDepth--;
      if (isOuter) {
        var dirty = batchDirty;
        var flushMeta = batchMeta;
        batchDirty = false;
        batchMeta = null;
        if (!failed && dirty) {
          save(true, flushMeta);
          notifySideEffectsAfterSave();
        }
      }
    }
    return ret;
  }

  /** "张三、李四，王五" → ["张三","李四","王五"]（去空、去重） */
  function splitTeacherNames(s) {
    var parts = String(s == null ? '' : s).replace(/[，,、;；/|]+/g, '|').split('|');
    var out = [], seen = {};
    for (var i = 0; i < parts.length; i++) {
      var n = parts[i].trim();
      if (n && !seen[n]) { seen[n] = true; out.push(n); }
    }
    return out;
  }

  /** 存储健康状态：saveFailed 为 true 表示最近一次写入 localStorage 失败 */
  function storeStatus() { return { saveFailed: !!saveFailed }; }

  function get() { return state; }

  /**
   * 把 state 的内容换成 next 的内容，但**保留 state 这个对象本身**。
   *
   * ui.js / panels.js 在初始化时把 state 存进了自己的 S 变量，
   * 一旦这里 `state = 新对象`，那些模块就会继续读旧对象 —— 表现是
   * 「清空数据后主题 / 毛玻璃 / 布局设置没跟着恢复」「改了设置界面不动」。
   * 所以重置一律走"原地换内容"。
   */
  function replaceState(next) {
    var k;
    for (k in state) { if (Object.prototype.hasOwnProperty.call(state, k)) { delete state[k]; } }
    for (k in next) { if (Object.prototype.hasOwnProperty.call(next, k)) { state[k] = next[k]; } }
    return state;
  }

  function reset(keepDevice) {
    var dev = state.device;
    var ob = state.settings && state.settings.onboardingCompletedAt;
    var fresh = defaultState();
    if (keepDevice && dev) { fresh.device = dev; }
    if (ob) { fresh.settings.onboardingCompletedAt = ob; }
    replaceState(fresh);
    captureSettingsSnap(state);
    save(true);
    return state;
  }

  /** 从 localStorage 重新读一份（同样是原地替换，界面缓存的引用继续有效） */
  function reload() {
    var fresh = null;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.kind === 'abbeyroad.sync') { fresh = migrate(parsed); }
      }
    } catch (e) { fresh = null; }
    if (fresh) { replaceState(fresh); }
    captureSettingsSnap(state);
    return state;
  }

  /** 当前学期 */
  function currentSemester() {
    var list = liveOnly(state.semesters || []);
    var id = state.settings && state.settings.schedule && state.settings.schedule.currentSemesterId;
    for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return list[i]; } }
    return list[0] || null;
  }

  function periodsOf(semesterId) {
    var out = [];
    var allP = state.periods || [];
    for (var i = 0; i < allP.length; i++) {
      if (allP[i] && !isDeleted(allP[i]) && allP[i].semesterId === semesterId) { out.push(allP[i]); }
    }
    out.sort(function (a, b) { return a.index - b.index; });
    if (!out.length && allP.length) {
      // 兜底只取单个来源学期的节次表，绝不把多个学期的节次拼成重复序号脏表
      var curSem = currentSemester();
      var fallbackSid = null;
      if (curSem && curSem.id !== semesterId) {
        for (var j = 0; j < allP.length; j++) {
          if (allP[j] && !isDeleted(allP[j]) && allP[j].semesterId === curSem.id) { fallbackSid = curSem.id; break; }
        }
      }
      if (!fallbackSid) {
        for (var f = 0; f < allP.length; f++) {
          if (allP[f] && !isDeleted(allP[f])) { fallbackSid = allP[f].semesterId; break; }
        }
      }
      if (fallbackSid) {
        for (var k = 0; k < allP.length; k++) {
          if (allP[k] && !isDeleted(allP[k]) && allP[k].semesterId === fallbackSid) { out.push(allP[k]); }
        }
        out.sort(function (a, b) { return a.index - b.index; });
      }
    }
    return out;
  }

  function courseById(id) {
    for (var i = 0; i < state.courses.length; i++) {
      if (state.courses[i].id === id && !state.courses[i].deletedAt) { return state.courses[i]; }
    }
    return null;
  }

  /* ── 特殊事件（考试 / 讲座 / 活动）───────────────────────── */

  /** 某一天的事件，按开始时间排序（复用 eventsBetween 以兼容跨天 endDate 与演示学期隔离） */
  function eventsOf(date) {
    var key = (typeof date === 'string') ? date : dateKey(date);
    if (!key) { return []; }
    return eventsBetween(key, key);
  }

  /** 日期区间（含两端）内的事件（支持跨天 endDate 重叠判断）；归档的不出现；演示学期双向硬隔离 */
  function eventsBetween(fromKey, toKey) {
    var out = [];
    var list = state.events || [];
    var isoEv = !!semesterIsolationSettings().events;
    var curEvSem = currentSemester();
    var curEvSid = curEvSem ? curEvSem.id : '';
    var demoMap = demoSemesterIds();
    var inDemo = !!(curEvSid && demoMap[curEvSid]);
    for (var i = 0; i < list.length; i++) {
      var ev = list[i];
      if (!ev) { continue; }
      var s0 = ev.date || '';
      if (!s0) { continue; }
      var e0 = (ev.endDate && ev.endDate > s0) ? ev.endDate : s0;
      if (s0 <= toKey && e0 >= fromKey && !ev.archived && !ev.deletedAt) {
        if (inDemo) {
          if (ev.semesterId !== curEvSid) { continue; }
        } else {
          if (ev.isDemo === true || (ev.semesterId && demoMap[ev.semesterId])) { continue; }
          if (isoEv && curEvSid && ev.semesterId && ev.semesterId !== curEvSid) { continue; }
        }
        out.push(ev);
      }
    }
    out.sort(function (a, b) {
      var c = String(a.date).localeCompare(String(b.date));
      return c !== 0 ? c : String(a.start || '99:99').localeCompare(String(b.start || '99:99'));
    });
    return out;
  }

  /** 已归档的日程（按日期倒序）——「已归档」区里找回或删除 */
  function archivedEvents() {
    var out = [];
    var list = state.events || [];
    var isoEv = !!semesterIsolationSettings().events;
    var curEvSem = currentSemester();
    var curEvSid = curEvSem ? curEvSem.id : '';
    var demoMap = demoSemesterIds();
    var inDemo = !!(curEvSid && demoMap[curEvSid]);
    for (var i = 0; i < list.length; i++) {
      var ev = list[i];
      if (!ev || !ev.archived || ev.deletedAt) { continue; }
      if (inDemo) {
        if (ev.semesterId !== curEvSid) { continue; }
      } else {
        if (ev.isDemo === true || (ev.semesterId && demoMap[ev.semesterId])) { continue; }
        if (isoEv && curEvSid && ev.semesterId && ev.semesterId !== curEvSid) { continue; }
      }
      out.push(ev);
    }
    out.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    return out;
  }

  /** 某一周（周一到周日）的事件 */
  function eventsInWeek(weekNo, sem) {
    sem = sem || currentSemester();
    if (!sem || !sem.startDate) { return []; }
    var monday = addDays(mondayOf(parseDateKey(sem.startDate)), (Math.max(1, weekNo) - 1) * 7);
    return eventsBetween(dateKey(monday), dateKey(addDays(monday, 6)));
  }

  /** 新增 / 更新一个日程（v0.4.0：事件统一叫日程，star=星标、showOnTimetable=是否上周表） */
  function saveEvent(ev) {
    ev = ev || {};
    state.events = state.events || [];
    var recId = ev.id || uid();
    var prev = null, prevIdx = -1;
    for (var i = 0; i < state.events.length; i++) {
      if (state.events[i] && state.events[i].id === recId) { prev = state.events[i]; prevIdx = i; break; }
    }
    var hasType = Object.prototype.hasOwnProperty.call(ev, 'type') && ev.type != null;
    var rawType = hasType ? String(ev.type).trim() : (prev ? String(prev.type || '').trim() : '');
    // 保留已删除自定义类型的原始 key（渲染层自动兜底显示「其他」），恢复该类型后日程自动还原归属
    var resolvedType = rawType || 'other';
    var nowIso = prev ? stampAfter(prev.deletedAt || prev.updatedAt || prev.createdAt) : new Date().toISOString();
    var startDate = (Object.prototype.hasOwnProperty.call(ev, 'date') && ev.date != null)
      ? String(ev.date)
      : (prev ? String(prev.date || '') : '');
    var rawEndDate = Object.prototype.hasOwnProperty.call(ev, 'endDate')
      ? String(ev.endDate == null ? '' : ev.endDate).trim()
      : (prev ? String(prev.endDate || '').trim() : '');
    var endDate = (rawEndDate && parseDateKey(rawEndDate) && startDate && rawEndDate > startDate) ? rawEndDate : '';
    var curEvSem = currentSemester();
    var evSemId = (ev.semesterId != null)
      ? String(ev.semesterId || '')
      : (prev ? String(prev.semesterId || '') : ((curEvSem && curEvSem.id) || ''));
    var rec = {
      id: recId,
      title: Object.prototype.hasOwnProperty.call(ev, 'title')
        ? String(ev.title == null ? '' : ev.title).trim()
        : (prev ? String(prev.title || '').trim() : ''),
      type: resolvedType,
      date: startDate,
      endDate: endDate,
      start: Object.prototype.hasOwnProperty.call(ev, 'start') ? (ev.start || '') : (prev ? (prev.start || '') : ''),
      end: Object.prototype.hasOwnProperty.call(ev, 'end') ? (ev.end || '') : (prev ? (prev.end || '') : ''),
      place: Object.prototype.hasOwnProperty.call(ev, 'place') ? (ev.place || '') : (prev ? (prev.place || '') : ''),
      note: Object.prototype.hasOwnProperty.call(ev, 'note') ? (ev.note || '') : (prev ? (prev.note || '') : ''),
      star: Object.prototype.hasOwnProperty.call(ev, 'star') ? !!ev.star : (prev ? !!prev.star : false),
      showOnTimetable: Object.prototype.hasOwnProperty.call(ev, 'showOnTimetable') && ev.showOnTimetable != null
        ? !!ev.showOnTimetable
        : (prev ? !!prev.showOnTimetable : false),
      archived: Object.prototype.hasOwnProperty.call(ev, 'archived') ? !!ev.archived : (prev ? !!prev.archived : false),
      semesterId: evSemId,
      createdAt: (ev.createdAt || (prev && prev.createdAt) || nowIso),
      updatedAt: nowIso
    };
    if (prevIdx >= 0) {
      if (prev && prev.deletedAt) { clearTomb('events', recId); }
      state.events[prevIdx] = rec;
    } else {
      state.events.push(rec);
    }
    save(true);
    return rec;
  }

  /** 删除日程（v0.4.1：软删除，进回收站，可恢复） */
  function removeEvent(id) {
    state.events = state.events || [];
    for (var i = 0; i < state.events.length; i++) {
      if (state.events[i].id === id && !state.events[i].deletedAt) {
        softDelete('events', state.events[i]);
        save(true);
        return true;
      }
    }
    return false;
  }

  /**
   * 改课程名：同名课程会被认成同一门，并统一颜色。
   * 如果改成一个已存在的课程名，就把这门课的时段并过去，删掉空壳课程。
   */
  function renameCourse(courseId, newName) {
    var name = String(newName || '').trim();
    if (!name) { return { ok: false, message: '课程名不能为空' }; }
    var self = courseById(courseId);
    if (!self) { return { ok: false, message: '找不到这门课' }; }
    if (self.name === name) { return { ok: true, merged: false, course: self }; }

    var target = null;
    for (var i = 0; i < state.courses.length; i++) {
      var cand = state.courses[i];
      if (cand && cand.id !== courseId && cand.name === name && !cand.deletedAt
        && String(cand.semesterId || '') === String(self.semesterId || '')) {
        target = cand; break;
      }
    }
    var nowIso = new Date().toISOString();
    var merged = false;
    if (target) {
      /**
       * 合并：把时段 + 变动记录 + 作业 + 单课提醒覆盖改挂到同学期目标课程上，然后软删原课程。
       */
      for (var b = 0; b < state.blocks.length; b++) {
        if (state.blocks[b].courseId === courseId && !state.blocks[b].deletedAt) {
          state.blocks[b].courseId = target.id;
          state.blocks[b].courseName = name;
          state.blocks[b].updatedAt = stampAfter(state.blocks[b].updatedAt);
        }
      }
      for (var b3 = 0; b3 < state.blocks.length; b3++) {
        if (state.blocks[b3].courseId === target.id && !state.blocks[b3].deletedAt) { state.blocks[b3].courseName = name; }
      }
      for (var o = 0; o < state.overrides.length; o++) {
        if (state.overrides[o].courseId === courseId && !state.overrides[o].deletedAt) {
          state.overrides[o].courseId = target.id;
          state.overrides[o].updatedAt = stampAfter(state.overrides[o].updatedAt);
        }
      }
      var tasks = state.tasks || [];
      for (var ti = 0; ti < tasks.length; ti++) {
        if (tasks[ti] && tasks[ti].courseId === courseId && !tasks[ti].deletedAt) {
          tasks[ti].courseId = target.id;
          if (!tasks[ti].semesterId && target.semesterId) { tasks[ti].semesterId = target.semesterId; }
          tasks[ti].updatedAt = stampAfter(tasks[ti].updatedAt);
        }
      }
      var cmap = {};
      cmap[courseId] = target.id;
      remapCourseOverrides(cmap);
      // 合并空缺元数据（绝不覆盖目标课程已有非空值）
      if (!target.note && self.note) { target.note = self.note; }
      if (!target.track && self.track) { target.track = self.track; }
      if ((!target.teacherIds || !target.teacherIds.length) && Array.isArray(self.teacherIds) && self.teacherIds.length) {
        target.teacherIds = self.teacherIds.slice();
      }
      if (!target.defaultLocationId && self.defaultLocationId) {
        target.defaultLocationId = self.defaultLocationId;
      }
      if (Object.prototype.hasOwnProperty.call(target, 'undo')) { delete target.undo; }
      target.updatedAt = stampAfter(target.updatedAt);
      softDelete('courses', self);
      merged = true;
    } else {
      self.name = name;
      self.updatedAt = stampAfter(self.updatedAt);
      for (var b2 = 0; b2 < state.blocks.length; b2++) {
        if (state.blocks[b2].courseId === courseId && !state.blocks[b2].deletedAt) {
          state.blocks[b2].courseName = name;
          state.blocks[b2].updatedAt = stampAfter(state.blocks[b2].updatedAt);
        }
      }
    }

    // 同名 → 同色：只统一未删除的活课程，防止回收站旧课颜色反噬
    var group = [];
    for (var g = 0; g < state.courses.length; g++) {
      if (state.courses[g] && !state.courses[g].deletedAt && state.courses[g].name === name) {
        group.push(state.courses[g]);
      }
    }
    if (group.length > 1) {
      var keep = target ? target.colorKey : group[0].colorKey;
      for (var k = 0; k < group.length; k++) {
        if (group[k].colorKey !== keep) {
          group[k].colorKey = keep;
          group[k].updatedAt = stampAfter(group[k].updatedAt);
        }
      }
    }
    save(true);
    return { ok: true, merged: merged, course: target || self, colorKey: (target || self).colorKey };
  }

  /** 同名课程统一颜色（导入后调用，保证「同名同色」） */
  function unifyColorsByName() {
    var byName = {};
    var changed = false;
    for (var i = 0; i < state.courses.length; i++) {
      var c = state.courses[i];
      if (!c || c.deletedAt) { continue; }
      if (!byName[c.name]) { byName[c.name] = c.colorKey; continue; }
      if (c.colorKey !== byName[c.name]) {
        c.colorKey = byName[c.name];
        c.updatedAt = stampAfter(c.updatedAt);
        changed = true;
      }
    }
    if (changed) { save(true); }
    return changed;
  }
  function teacherById(id) {
    for (var i = 0; i < state.teachers.length; i++) { if (state.teachers[i].id === id) { return state.teachers[i]; } }
    return null;
  }
  function locationById(id) {
    for (var i = 0; i < state.locations.length; i++) { if (state.locations[i].id === id) { return state.locations[i]; } }
    return null;
  }
  function blocksOfCourse(id) {
    var out = [];
    for (var i = 0; i < state.blocks.length; i++) {
      if (state.blocks[i].courseId === id && !state.blocks[i].deletedAt) { out.push(state.blocks[i]); }
    }
    return out;
  }
  function overridesOfBlock(id) {
    var out = [];
    for (var i = 0; i < state.overrides.length; i++) {
      if (state.overrides[i].blockId === id && !state.overrides[i].deletedAt) { out.push(state.overrides[i]); }
    }
    return out;
  }

  /* ── 编辑入口（v0.2.0：今日页条目 / 周表单节课程都能直接改）───── */

  function blockById(id) {
    for (var i = 0; i < state.blocks.length; i++) {
      if (state.blocks[i].id === id && !state.blocks[i].deletedAt) { return state.blocks[i]; }
    }
    return null;
  }

  function overrideById(id) {
    for (var i = 0; i < state.overrides.length; i++) {
      if (state.overrides[i].id === id && !state.overrides[i].deletedAt) { return state.overrides[i]; }
    }
    return null;
  }

  /** 按名字找老师；没有就现建一个（周表里直接改老师名时用） */
  function ensureTeacherByName(name) {
    var n = String(name == null ? '' : name).trim();
    if (!n) { return null; }
    for (var i = 0; i < state.teachers.length; i++) {
      if (String(state.teachers[i].name || '').trim() === n) { return state.teachers[i]; }
    }
    var t = { id: uid(), name: n, note: '', contact: '', updatedAt: new Date().toISOString() };
    state.teachers.push(t);
    return t;
  }

  /** 按原始文本找地点；没有就按地点解析规则新建（和导入时的处理完全一致） */
  function ensureLocationByRaw(raw) {
    var v = String(raw == null ? '' : raw).trim();
    if (!v) { return null; }
    for (var i = 0; i < state.locations.length; i++) {
      if (String(state.locations[i].raw || '').trim() === v) { return state.locations[i]; }
    }
    var parts = { building: '', campus: '', university: '', city: '', room: '' };
    if (AR.MdParse && AR.MdParse.parsePlaceParts) {
      parts = AR.MdParse.parsePlaceParts(v, state.settings.integration) || parts;
    }
    var loc = {
      id: uid(), raw: v, building: parts.building, campus: parts.campus,
      university: parts.university, city: parts.city, room: parts.room,
      navQueryOverride: '', updatedAt: new Date().toISOString()
    };
    state.locations.push(loc);
    return loc;
  }

  /** 把 [1,2,3,5,7,8] 压成 "1-3,5,7-8" */
  function compressWeeks(list) {
    var w = (list || []).slice().sort(function (a, b) { return a - b; });
    if (!w.length) { return ''; }
    var parts = [], s = w[0], prev = w[0];
    for (var i = 1; i <= w.length; i++) {
      var cur = w[i];
      if (cur !== prev + 1) {
        parts.push(s === prev ? ('' + s) : (s + '-' + prev));
        s = cur;
      }
      prev = cur;
    }
    return parts.join(',');
  }

  /** block 的周次 → 可直接编辑的文本：全周 / 单周 / 双周 / 1-8,10 */
  function weeksText(block, weekCount) {
    if (!block) { return '全周'; }
    if (block.weekMode === 'odd') { return '单周'; }
    if (block.weekMode === 'even') { return '双周'; }
    if (block.weekMode === 'custom' && block.weeks && block.weeks.length) {
      return compressWeeks(block.weeks);
    }
    return '全周';
  }

  /**
   * 解析周次文本（和提示词规范里的写法一致）：
   *   全周 / 每周 / 空     → { weekMode:'all',   weeks:[] }
   *   单周 / 双周          → { weekMode:'odd'|'even', weeks:[] }
   *   1-8,10,12           → { weekMode:'custom', weeks:[1..8,10,12] }
   */
  function parseWeeksText(text, weekCount) {
    var n = weekCount || 20;
    var s = String(text == null ? '' : text).trim().replace(/[，、;；]/g, ',').replace(/^第\s*/, '').replace(/\s*周$/, '');
    if (!s) { return { weekMode: 'all', weeks: [] }; }
    if (/^(全周|每周|全部|all)$/i.test(s)) { return { weekMode: 'all', weeks: [] }; }
    if (/^(单周|单数周|单)$/.test(s)) { return { weekMode: 'odd', weeks: [] }; }
    if (/^(双周|双数周|双)$/.test(s)) { return { weekMode: 'even', weeks: [] }; }
    var out = [];
    var parts = s.split(',');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim().replace(/^第\s*/, '').replace(/\s*周$/, '');
      if (!p) { continue; }
      var m = /^(\d{1,2})\s*[-~－—至]\s*(\d{1,2})$/.exec(p);
      if (m) {
        var a = Number(m[1]), b = Number(m[2]);
        if (a > b) { var t = a; a = b; b = t; }
        for (var w = a; w <= b; w++) { if (w >= 1 && w <= n && out.indexOf(w) < 0) { out.push(w); } }
        continue;
      }
      var one = Number(p);
      if (!isNaN(one) && one >= 1 && one <= n && out.indexOf(one) < 0) { out.push(one); }
    }
    out.sort(function (x, y) { return x - y; });
    if (!out.length) { return { weekMode: 'all', weeks: [] }; }
    return { weekMode: 'custom', weeks: out };
  }

  /** 只改一个时段（block）：字段直接合并进去，未传的字段保持原样 */
  function updateBlock(blockId, patch) {
    var b = blockById(blockId);
    if (!b) { return { ok: false, message: '找不到这个时段' }; }
    for (var k in patch) {
      if (Object.prototype.hasOwnProperty.call(patch, k)) { b[k] = patch[k]; }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'locationIds')) {
      b.locationCleared = !(Array.isArray(patch.locationIds) && patch.locationIds.length > 0);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'teacherIds') && !Object.prototype.hasOwnProperty.call(patch, 'teacherCleared')) {
      b.teacherCleared = !(Array.isArray(patch.teacherIds) && patch.teacherIds.length > 0);
    }
    b.updatedAt = stampAfter(b.updatedAt);
    save(true);
    return { ok: true, block: b };
  }

  /** 统计一门课还活着的常规时段 + 单次调课（不含 cancel） */
  function isRealOverrideChange(o) {
    if (!o || o.deletedAt) { return false; }
    if (o.type === 'cancel' || o.type === 'move' || o.type === 'makeup' || o.type === 'add') { return true; }
    if (o.newName || o.newColorKey || o.newPeriodStart || o.newPeriodEnd) { return true; }
    if ((o.newLocationIds && o.newLocationIds.length) || o.newLocationCleared) { return true; }
    if ((Array.isArray(o.newTeacherIds) && o.newTeacherIds.length) || o.newTeacherCleared) { return true; }
    if (o.newDate && o.newDate !== o.date) { return true; }
    return false;
  }

  function courseSlotStats(courseId) {
    var bCnt = 0, addCnt = 0, adjCnt = 0, i;
    var blks = (state && state.blocks) || [];
    for (i = 0; i < blks.length; i++) {
      if (blks[i] && !blks[i].deletedAt && blks[i].courseId === courseId) { bCnt++; }
    }
    var ovs = (state && state.overrides) || [];
    for (i = 0; i < ovs.length; i++) {
      var o = ovs[i];
      if (!o || o.deletedAt || o.courseId !== courseId) { continue; }
      if (o.type === 'add' || o.type === 'makeup') { addCnt++; }
      if (isRealOverrideChange(o)) { adjCnt++; }
    }
    return { blocks: bCnt, overrides: adjCnt, adds: addCnt, total: bCnt + addCnt };
  }

  function courseByIdAny(id) {
    var list = (state && state.courses) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) { return list[i]; }
    }
    return null;
  }

  function orphanCourses(semesterId) {
    var list = liveOnly((state && state.courses) || []);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (semesterId && c.semesterId && c.semesterId !== semesterId) { continue; }
      if (courseSlotStats(c.id).total === 0) { out.push(c); }
    }
    return out;
  }

  function purgeOrphanCourses(semesterId) {
    var list = orphanCourses(semesterId);
    if (!list.length) { return 0; }
    for (var i = 0; i < list.length; i++) {
      softDelete('courses', list[i]);
    }
    save(true);
    return list.length;
  }

  function upsertCourseMeta(opts) {
    opts = opts || {};
    var name = String(opts.name == null ? '' : opts.name).trim();
    if (!name) { return null; }
    var sem = currentSemester();
    var semId = opts.semesterId || (sem && sem.id) || '';
    var c = opts.id ? courseById(opts.id) : null;
    if (!c && !opts.allowDuplicate) {
      for (var di = 0; di < state.courses.length; di++) {
        var cand = state.courses[di];
        if (cand && !cand.deletedAt && cand.name === name && String(cand.semesterId || '') === String(semId)) {
          c = cand;
          break;
        }
      }
    }
    var resolveTeacherIds = function (o) {
      if (Array.isArray(o.teacherIds)) { return o.teacherIds.slice(); }
      var names = splitTeacherNames(o.teacher);
      var ids = [];
      for (var ni = 0; ni < names.length; ni++) {
        var tr = ensureTeacherByName(names[ni]);
        if (tr) { ids.push(tr.id); }
      }
      return ids;
    };
    if (!c) {
      c = {
        id: uid(),
        semesterId: semId,
        name: name,
        colorKey: opts.colorKey || PALETTE[Math.floor(Math.random() * PALETTE.length)].key,
        track: opts.track || '',
        teacherIds: (opts.teacher || Array.isArray(opts.teacherIds)) ? resolveTeacherIds(opts) : [],
        note: String(opts.note || ''),
        updatedAt: stampAfter('')
      };
      state.courses.push(c);
      unifyColorsByName();
      save(true);
      return c;
    }
    var oldName = c.name;
    c.name = name;
    if (opts.colorKey) { c.colorKey = opts.colorKey; }
    if (Object.prototype.hasOwnProperty.call(opts, 'track')) {
      if (opts.track) { c.track = opts.track; } else { delete c.track; }
    }
    if (Object.prototype.hasOwnProperty.call(opts, 'note')) { c.note = String(opts.note || ''); }
    if (Object.prototype.hasOwnProperty.call(opts, 'teacherIds') || Object.prototype.hasOwnProperty.call(opts, 'teacher')) {
      c.teacherIds = resolveTeacherIds(opts);
    }
    c.updatedAt = stampAfter(c.updatedAt);
    if (oldName !== name) {
      for (var bi = 0; bi < state.blocks.length; bi++) {
        var blk = state.blocks[bi];
        if (blk && !blk.deletedAt && blk.courseId === c.id) {
          blk.courseName = name;
          blk.updatedAt = stampAfter(blk.updatedAt);
        }
      }
    }
    save(true);
    return c;
  }

  /** 删掉一个时段（软删除，进回收站；挂着的单次调整一起；若该课已无任何排课则自动软删该课） */
  function removeBlock(blockId) {
    var b = blockById(blockId);
    if (!b) { return { ok: false }; }
    softDelete('blocks', b);
    for (var i = 0; i < state.overrides.length; i++) {
      var o = state.overrides[i];
      if (o.blockId === blockId && !o.deletedAt) { softDelete('overrides', o); }
    }
    var courseAutoDeleted = false;
    if (b.courseId) {
      var parentC = courseById(b.courseId);
      if (parentC && courseSlotStats(parentC.id).total === 0) {
        if (parentC.semesterId && Array.isArray(state.tasks)) {
          for (var tk = 0; tk < state.tasks.length; tk++) {
            if (state.tasks[tk] && state.tasks[tk].courseId === parentC.id && !state.tasks[tk].semesterId) {
              state.tasks[tk].semesterId = parentC.semesterId;
              state.tasks[tk].updatedAt = stampAfter(state.tasks[tk].updatedAt);
            }
          }
        }
        softDelete('courses', parentC);
        courseAutoDeleted = true;
      }
    }
    save(true);
    return { ok: true, courseAutoDeleted: courseAutoDeleted };
  }

  /**
   * 删掉整门课（v0.4.1）：课程 + 它的所有时段 + 这门课的单次调整，**全部软删除**
   * （都进回收站，能一键恢复）。墓碑照留，导入/合并时不会被旧存档复活。
   */
  function removeCourse(courseId) {
    var n = 0;
    var semIdOfCourse = '';
    for (var c = 0; c < state.courses.length; c++) {
      if (state.courses[c].id === courseId && !state.courses[c].deletedAt) {
        if (!semIdOfCourse && state.courses[c].semesterId) { semIdOfCourse = state.courses[c].semesterId; }
        softDelete('courses', state.courses[c]);
        n++;
      }
    }
    for (var i = 0; i < state.blocks.length; i++) {
      if (state.blocks[i].courseId === courseId && !state.blocks[i].deletedAt) { softDelete('blocks', state.blocks[i]); }
    }
    for (var o = 0; o < state.overrides.length; o++) {
      if (state.overrides[o].courseId === courseId && !state.overrides[o].deletedAt) { softDelete('overrides', state.overrides[o]); }
    }
    // 给归属该课但缺 semesterId 的老作业补齐学期 id，避免删课后泄露到其他学期
    if (semIdOfCourse && Array.isArray(state.tasks)) {
      for (var tk = 0; tk < state.tasks.length; tk++) {
        if (state.tasks[tk] && state.tasks[tk].courseId === courseId && !state.tasks[tk].semesterId) {
          state.tasks[tk].semesterId = semIdOfCourse;
          state.tasks[tk].updatedAt = stampAfter(state.tasks[tk].updatedAt);
        }
      }
    }
    save(true);
    return { ok: n > 0, blocks: n };
  }

  /**
   * 给「某一天的这一次课」写一条变动记录（仅这一次模式）。
   * 优先命中未删除且类型相容的同日记录，避免软删记录排在前面导致双条存活覆盖。
   */
  function upsertOverride(blockId, courseId, dateKey, patch) {
    patch = patch || {};
    var wantOneOff = (patch.type === 'makeup' || patch.type === 'add');
    var ov = null;
    var deletedCand = null;
    if (typeof blockId === 'string' && blockId.indexOf('ov_') === 0) {
      var directOvId = blockId.slice(3);
      for (var di = 0; di < state.overrides.length; di++) {
        var dov = state.overrides[di];
        if (dov && dov.id === directOvId) {
          if (!dov.deletedAt) { ov = dov; break; }
          if (!deletedCand) { deletedCand = dov; }
        }
      }
    } else {
      for (var i = 0; i < state.overrides.length; i++) {
        var o = state.overrides[i];
        if (!o || o.blockId !== blockId || o.date !== dateKey) { continue; }
        var isOneOff = (o.type === 'makeup' || o.type === 'add');
        if (o.deletedAt) {
          if (!deletedCand) { deletedCand = o; }
          continue;
        }
        if (wantOneOff) {
          if (isOneOff) { ov = o; break; }
        } else if (!isOneOff) {
          ov = o; break;
        }
      }
    }
    if (!ov && deletedCand && !wantOneOff) { ov = deletedCand; }
    var nowIso = new Date().toISOString();
    if (ov && ov.deletedAt) {
      // 复活前清空全部旧业务字段，防止残留旧 type:'cancel' / 旧教室 / 旧备注误生效
      nowIso = stampAfter(ov.deletedAt || ov.updatedAt);
      delete ov.deletedAt;
      clearTomb('overrides', ov.id);
      ov.courseId = courseId;
      ov.type = 'edit';
      ov.newWeekday = null;
      ov.newDate = null;
      ov.newPeriodStart = null;
      ov.newPeriodEnd = null;
      ov.newStartTime = '';
      ov.newEndTime = '';
      ov.newLocationIds = null;
      ov.newLocationCleared = false;
      ov.newTeacherIds = null;
      ov.newTeacherCleared = false;
      ov.newNote = null;
      ov.newNoteCleared = false;
      ov.newName = null;
      ov.newColorKey = null;
      ov.hwSkip = null;
      ov.reason = '';
      ov.updatedAt = nowIso;
    }
    if (!ov) {
      ov = {
        id: uid(), courseId: courseId, blockId: blockId, date: dateKey, type: 'edit',
        newWeekday: null, newDate: null, newPeriodStart: null, newPeriodEnd: null,
        newStartTime: '', newEndTime: '', newLocationIds: null, newLocationCleared: false,
        newTeacherIds: null, newTeacherCleared: false,
        newNote: null, newNoteCleared: false,
        newName: null, newColorKey: null,
        reason: '', updatedAt: nowIso
      };
      state.overrides.push(ov);
    } else if (courseId) {
      ov.courseId = courseId;
    }
    for (var k in patch) {
      if (Object.prototype.hasOwnProperty.call(patch, k)) { ov[k] = patch[k]; }
    }
    ov.updatedAt = stampAfter(ov.updatedAt);
    save(true);
    return ov;
  }

  /** 删掉一条单次调整（软删除，进回收站；若该课已无任何排课则自动软删该课） */
  function removeOverride(id) {
    var ov = overrideById(id);
    if (!ov) { return { ok: false }; }
    softDelete('overrides', ov);
    var courseAutoDeleted = false;
    if (ov.courseId) {
      var parentC = courseById(ov.courseId);
      if (parentC && courseSlotStats(parentC.id).total === 0) {
        if (parentC.semesterId && Array.isArray(state.tasks)) {
          for (var tk = 0; tk < state.tasks.length; tk++) {
            if (state.tasks[tk] && state.tasks[tk].courseId === parentC.id && !state.tasks[tk].semesterId) {
              state.tasks[tk].semesterId = parentC.semesterId;
              state.tasks[tk].updatedAt = stampAfter(state.tasks[tk].updatedAt);
            }
          }
        }
        softDelete('courses', parentC);
        courseAutoDeleted = true;
      }
    }
    save(true);
    return { ok: true, courseAutoDeleted: courseAutoDeleted };
  }

  /* ── 节次表自动扩展（v0.2.2：第 13 节及以后的课也要能显示）───── */

  function semesterExists(id) {
    var list = state.semesters || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id && !isDeleted(list[i])) { return true; }
    }
    return false;
  }

  /**
   * 确保某个学期「拥有自己的节次表」，返回这张表。
   *
   * 为什么需要它：历史数据里出现过「节次挂在已经不存在的学期上」的情况，
   * 平时靠 periodsOf() 的兜底（没找到就用全部节次）勉强显示；
   * 一旦要补课次，就会凭空多出几条「只属于当前学期」的节次，
   * 兜底失效 → 课表只剩那几条，作息全乱。
   */
  function claimPeriodsFor(semId) {
    var own = [];
    for (var i = 0; i < state.periods.length; i++) {
      if (state.periods[i] && !isDeleted(state.periods[i]) && state.periods[i].semesterId === semId) { own.push(state.periods[i]); }
    }
    if (own.length) { return own; }
    // 先认领「没有归属（学期已不存在）」的节次
    var loose = [];
    for (i = 0; i < state.periods.length; i++) {
      if (state.periods[i] && !isDeleted(state.periods[i]) && !semesterExists(state.periods[i].semesterId)) { loose.push(state.periods[i]); }
    }
    if (loose.length) {
      for (i = 0; i < loose.length; i++) {
        loose[i].semesterId = semId;
        loose[i].updatedAt = stampAfter(loose[i].updatedAt);
      }
      return loose;
    }
    // 一条都没有（清空 / 新设备）：按默认作息铺一张
    var fresh = makePeriods(semId);
    state.periods = state.periods.concat(fresh);
    return fresh;
  }

  /**
   * 课表用到了第 needIndex 节、但节次表不够 → 自动补课次。
   * 新补的时间接着最后一节往下排（间隔 10 分钟、每节 45 分钟，最晚到 23:59），
   * 用户可以随时在 设置 → 课程与课表 → 节次时间 里改。
   * 返回新增的节数（0 = 没动）。
   */
  function ensurePeriodsFor(semesterId, needIndex) {
    var sid = semesterId || (currentSemester() || {}).id;
    var periods = claimPeriodsFor(sid);      // 先保证这张表真的属于这个学期
    var max = 0, last = null, i;
    for (i = 0; i < periods.length; i++) {
      if (periods[i].index > max) { max = periods[i].index; last = periods[i]; }
    }
    if (!needIndex || needIndex <= max) { return 0; }
    var nowIso = new Date().toISOString();
    if (!last) { return 0; }
    var added = 0;
    var cursor = last.end;
    for (var idx = max + 1; idx <= needIndex; idx++) {
      var sMin = hmToMinutes(cursor);
      var start = sMin == null ? '' : minutesToHM(Math.min(sMin + 10, 23 * 60 + 50));
      var end = sMin == null ? '' : minutesToHM(Math.min(sMin + 10 + 45, 23 * 60 + 59));
      state.periods.push({
        id: uid(), semesterId: sid, index: idx, label: '第' + idx + '节',
        start: start, end: end, updatedAt: nowIso, autoAdded: true
      });
      if (end) { cursor = end; }
      added++;
    }
    if (added) { save(true); }
    return added;
  }

  /** 按现有课表实际用到的最大节次补齐节次表（导入 / 合并配置后调用） */
  function syncPeriodsToUsage(semesterId) {
    var cur = currentSemester();
    var targetSid = semesterId || (cur && cur.id) || '';
    var need = 0, i;
    for (i = 0; i < state.blocks.length; i++) {
      if (state.blocks[i].deletedAt) { continue; }   // 回收站里的不算
      var b = state.blocks[i];
      var crsB = courseById(b.courseId);
      if (targetSid && crsB && crsB.semesterId && crsB.semesterId !== targetSid) { continue; }
      var e = b.periodEnd || b.periodStart || 0;
      if (e > need) { need = e; }
    }
    for (i = 0; i < state.overrides.length; i++) {
      var ov = state.overrides[i];
      if (!ov || ov.deletedAt) { continue; }
      var crsO = courseById(ov.courseId);
      if (targetSid && crsO && crsO.semesterId && crsO.semesterId !== targetSid) { continue; }
      var oe = ov.newPeriodEnd || ov.newPeriodStart || 0;
      if (oe > need) { need = oe; }
    }
    return ensurePeriodsFor(semesterId, need);
  }

  /* ── 合并后的「当前学期」纠偏（v0.2.3）──────────────────────── */

  /** 某个学期下有多少条时段（用来判断这个学期是不是空的） */
  function blockCountOfSemester(semId) {
    if (!semId) { return 0; }
    var n = 0;
    for (var i = 0; i < state.blocks.length; i++) {
      if (state.blocks[i].deletedAt) { continue; }
      var c = courseById(state.blocks[i].courseId);
      if (c && c.semesterId === semId) { n++; }
    }
    return n;
  }

  /** 课最多的那个学期（导入别人配置后，用它兜底） */
  function busiestSemesterId() {
    var counts = {}, best = null, bestN = 0, k;
    for (var i = 0; i < state.blocks.length; i++) {
      if (state.blocks[i].deletedAt) { continue; }
      var c = courseById(state.blocks[i].courseId);
      if (!c || !c.semesterId) { continue; }
      counts[c.semesterId] = (counts[c.semesterId] || 0) + 1;
    }
    for (k in counts) {
      if (Object.prototype.hasOwnProperty.call(counts, k) && counts[k] > bestN) {
        best = k; bestN = counts[k];
      }
    }
    return best;
  }

  /**
   * 导入/合并之后调用：如果「当前学期」一门课都没有、而数据挂在别的学期上，
   * 就把当前学期切过去。
   *
   * 这是「清空数据 → 导入原来的配置文件 → 界面还是空的」的根因：
   * 清空会新建一个空学期，导入的数据落在文件里那个学期上，
   * 界面按「当前学期」过滤 → 什么都看不到。
   *
   * preferId 一般传配置文件里记录的「对方当前学期」，对得上就优先用它。
   * 返回是否切换了学期。
   */
  function ensureCurrentSemesterHasData(preferId) {
    var cur = currentSemester();
    if (cur && blockCountOfSemester(cur.id) > 0) { return false; }
    var target = null;
    if (preferId) {
      var mapped = semesterById(preferId) ? preferId : null;
      if (mapped && blockCountOfSemester(mapped) > 0) { target = mapped; }
    }
    if (!target) { target = busiestSemesterId(); }
    if (!target || (cur && cur.id === target)) { return false; }
    state.settings.schedule.currentSemesterId = target;
    claimPeriodsFor(target);      // 切学期时把节次表也带过去，别留下空作息
    save(true);
    return true;
  }

  function semesterById(id) {
    var list = state.semesters || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id && !isDeleted(list[i])) { return list[i]; }
    }
    return null;
  }

  /** 全部学期（按开学日期从新到旧），周表上的「切换学期」用 */
  function semesterList() {
    var list = liveOnly(state.semesters || []);
    list.sort(function (a, b) { return String(b.startDate || '').localeCompare(String(a.startDate || '')); });
    return list;
  }

  /** 统计落在该学期日期区间内的未删日程事件条数（删除弹窗展示用） */
  function eventCountOfSemesterRange(semId) {
    var sem = semesterById(semId);
    if (!sem) { return 0; }
    var from = parseDateKey(sem.startDate);
    var to = from ? addDays(from, Math.max(1, Number(sem.weekCount) || 20) * 7 - 1) : null;
    if (!from || !to) { return 0; }
    var fromK = dateKey(from), toK = dateKey(to);
    var n = 0;
    var events = state.events || [];
    for (var i = 0; i < events.length; i++) {
      var ev = events[i];
      if (!ev || ev.deletedAt || !ev.date) { continue; }
      var evEnd = (ev.endDate && ev.endDate > ev.date) ? ev.endDate : ev.date;
      if (ev.date <= toK && evEnd >= fromK) { n++; }
    }
    return n;
  }

  /** 更新学期信息（名称 / 开学日期 / 总周数），校重名 */
  function updateSemester(id, patch) {
    var sem = semesterById(id);
    if (!sem) { return { ok: false, message: '找不到这个学期' }; }
    patch = patch || {};
    if (Object.prototype.hasOwnProperty.call(patch, 'name')) {
      var nm = String(patch.name || '').trim();
      if (!nm) { return { ok: false, message: '学期名称不能为空' }; }
      var list = semesterList();
      for (var i = 0; i < list.length; i++) {
        if (list[i].id !== sem.id && list[i].name === nm) {
          return { ok: false, message: '已经有同名学期了' };
        }
      }
      sem.name = nm;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'startDate') && patch.startDate) {
      var sd = String(patch.startDate).trim();
      if (!parseDateKey(sd)) { return { ok: false, message: '开学日期格式不正确' }; }
      sem.startDate = sd;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'weekCount') && patch.weekCount != null) {
      var wk = Number(patch.weekCount);
      if (isFinite(wk) && wk > 0) {
        sem.weekCount = Math.max(1, Math.min(30, Math.round(wk)));
      }
    }
    sem.updatedAt = stampAfter(sem.updatedAt);
    save(true);
    return { ok: true, semester: sem };
  }

  /**
   * 删掉一个学期及其关联课程 / 课块 / 调课 / 作业 /（可选）区间事件（统一走软删除 + 墓碑，避免硬删导致同步复活）。
   * opts.deleteEvents 默认为 true（兼容旧调用）；新 UI 默认传 false 避免误删跨学期个人日程。
   * 返回 { ok: true } 或 { ok: false, message: ... }。
   */
  function removeSemester(id, opts) {
    if (AR.History && AR.History.recordCheckpoint) {
      try { AR.History.recordCheckpoint('删除学期前备份'); } catch (ec) { }
    }
    var delEvents = (opts && Object.prototype.hasOwnProperty.call(opts, 'deleteEvents')) ? !!opts.deleteEvents : true;
    var delTasks2 = !!(opts && opts.deleteTasks2);
    var delQuickTodos = !!(opts && opts.deleteQuickTodos);
    var live = semesterList();
    var sem = null, i;
    for (i = 0; i < live.length; i++) {
      if (live[i].id === id) { sem = live[i]; break; }
    }
    if (!sem) { return { ok: false, message: '找不到这个学期' }; }
    if (live.length <= 1) { return { ok: false, message: '至少要留一个学期' }; }

    if (sem.isDemo === true) {
      var returnSid = sem.returnSemesterId || '';
      var curIdAfter = (state.settings && state.settings.schedule && state.settings.schedule.currentSemesterId === sem.id)
        ? '' : (state.settings && state.settings.schedule && state.settings.schedule.currentSemesterId);
      stripDemoData(state);
      if (!curIdAfter) {
        var remDemo = semesterList();
        var nextSid = '';
        if (returnSid) {
          for (var ri = 0; ri < remDemo.length; ri++) {
            if (remDemo[ri] && remDemo[ri].id === returnSid) { nextSid = returnSid; break; }
          }
        }
        if (!nextSid && remDemo.length) { nextSid = remDemo[0].id; }
        if (nextSid) {
          state.settings = state.settings || defaultSettings(nextSid);
          state.settings.schedule = state.settings.schedule || {};
          state.settings.schedule.currentSemesterId = nextSid;
          claimPeriodsFor(nextSid);
        }
      }
      save(true);
      return { ok: true };
    }
    var courseIds = {};
    var courses = state.courses || [];
    for (i = 0; i < courses.length; i++) {
      if (courses[i] && courses[i].semesterId === sem.id) {
        courseIds[courses[i].id] = 1;
        if (!courses[i].deletedAt) { softDelete('courses', courses[i]); }
      }
    }
    var blockIds = {};
    var blocks = state.blocks || [];
    for (i = 0; i < blocks.length; i++) {
      if (blocks[i] && courseIds[blocks[i].courseId]) {
        blockIds[blocks[i].id] = 1;
        if (!blocks[i].deletedAt) { softDelete('blocks', blocks[i]); }
      }
    }
    var overrides = state.overrides || [];
    for (i = 0; i < overrides.length; i++) {
      if (overrides[i] && !overrides[i].deletedAt && (blockIds[overrides[i].blockId] || courseIds[overrides[i].courseId])) {
        softDelete('overrides', overrides[i]);
      }
    }
    // 级联软删该学期的作业条目，防止无 semesterId 的老作业在删学期后泄露到其他学期
    var tasksArr = state.tasks || [];
    for (i = 0; i < tasksArr.length; i++) {
      var tk = tasksArr[i];
      if (!tk || tk.deletedAt) { continue; }
      if (tk.semesterId === sem.id || courseIds[tk.courseId] || blockIds[tk.blockId]) {
        if (!tk.semesterId) { tk.semesterId = sem.id; }
        softDelete('tasks', tk);
      }
    }
    if (delTasks2) {
      var t2Arr = state.tasks2 || [];
      for (i = 0; i < t2Arr.length; i++) {
        if (t2Arr[i] && !t2Arr[i].deletedAt && t2Arr[i].semesterId === sem.id) {
          softDelete('tasks2', t2Arr[i]);
        }
      }
    }
    if (delQuickTodos) {
      var qArr = state.quickTodos || [];
      for (i = 0; i < qArr.length; i++) {
        if (qArr[i] && !qArr[i].deletedAt && qArr[i].semesterId === sem.id) {
          softDelete('quickTodos', qArr[i]);
        }
      }
    }
    if (delEvents) {
      var bounds = semesterDateBounds(sem);
      var evIsoOn = !!semesterIsolationSettings().events;
      var events = state.events || [];
      for (i = 0; i < events.length; i++) {
        var ev = events[i];
        if (!ev || ev.deletedAt) { continue; }
        var evEnd2 = (ev.endDate && ev.date && ev.endDate > ev.date) ? ev.endDate : ev.date;
        var inRange = !!(bounds && ev.date && ev.date <= bounds.toK && evEnd2 >= bounds.fromK);
        if (evIsoOn) {
          if (ev.semesterId === sem.id || (!ev.semesterId && inRange)) { softDelete('events', ev); }
        } else if (inRange) {
          softDelete('events', ev);
        }
      }
    }
    var periodsArr = state.periods || [];
    for (i = 0; i < periodsArr.length; i++) {
      if (periodsArr[i] && periodsArr[i].semesterId === sem.id && !periodsArr[i].deletedAt) {
        softDelete('periods', periodsArr[i]);
      }
    }
    softDelete('semesters', sem);
    if (state.settings && state.settings.schedule && state.settings.schedule.currentSemesterId === sem.id) {
      var remaining = semesterList();
      if (remaining.length) {
        state.settings.schedule.currentSemesterId = remaining[0].id;
        claimPeriodsFor(remaining[0].id);
      }
    }
    save(true);
    return { ok: true };
  }

  /**
   * 切换到某个学期（周表右上角的学期按钮用）。
   * 顺便把节次表认领到这个学期，避免切过去发现作息是空的。
   */
  function setCurrentSemester(id) {
    if (!semesterById(id)) { return { ok: false, message: '找不到这个学期' }; }
    state.settings.schedule.currentSemesterId = id;
    claimPeriodsFor(id);
    save(true);
    return { ok: true, semester: semesterById(id) };
  }

  /** 这个学期有多少门课（切换学期时给用户看的） */
  function courseCountOfSemester(semId) {
    var n = 0;
    for (var i = 0; i < state.courses.length; i++) {
      if (state.courses[i].semesterId === semId && !state.courses[i].deletedAt) { n++; }
    }
    return n;
  }

  /**
   * 新建 / 复制一个学期。
   * 可选参数：
   *   copyPeriodsFrom: 源学期 id（沿用其节次作息）
   *   cloneCoursesFrom + cloneCourses: 深拷贝源学期未删课程与课块（不含调课与历史作业）
   *   switchTo: 是否创建后立即切换为当前学期（默认 true）
   */
  function addSemester(info) {
    info = info || {};
    var name = String(info.name || '').trim();
    if (!name) { return { ok: false, message: '学期名称不能为空' }; }
    var existing = semesterList();
    for (var ei = 0; ei < existing.length; ei++) {
      if (existing[ei].name === name) { return { ok: false, message: '已经有同名学期了' }; }
    }
    var start = info.startDate || dateKey(mondayOf(new Date()));
    var weeks = Math.max(1, Math.min(30, Number(info.weekCount) || 20));
    var nowIso = new Date().toISOString();
    var id = uid();
    var switchNow = (info.switchTo !== false);
    var sem = {
      id: id, name: name, startDate: start, weekCount: weeks,
      isCurrent: switchNow, holidays: [], updatedAt: nowIso
    };
    state.semesters.push(sem);

    var srcPeriods = null;
    if (info.copyPeriodsFrom) {
      var sp = periodsOf(info.copyPeriodsFrom);
      if (sp && sp.length) { srcPeriods = sp; }
    }
    if (srcPeriods) {
      for (var pi = 0; pi < srcPeriods.length; pi++) {
        var p0 = srcPeriods[pi];
        state.periods.push({
          id: uid(), semesterId: id, index: p0.index,
          label: p0.label || ('第' + p0.index + '节'),
          start: p0.start, end: p0.end, updatedAt: nowIso
        });
      }
    } else {
      state.periods = state.periods.concat(makePeriods(id));
    }

    var clonedCourses = 0;
    if (info.cloneCourses === true && info.cloneCoursesFrom) {
      var srcSemId = info.cloneCoursesFrom;
      var courseMap = {};
      var courses = state.courses || [];
      var cAdd = [];
      for (var ci = 0; ci < courses.length; ci++) {
        var c0 = courses[ci];
        if (!c0 || c0.deletedAt || c0.semesterId !== srcSemId) { continue; }
        var newCid = uid();
        courseMap[c0.id] = newCid;
        var cCopy = {};
        for (var ck in c0) {
          if (Object.prototype.hasOwnProperty.call(c0, ck)) { cCopy[ck] = c0[ck]; }
        }
        if (Array.isArray(c0.teacherIds)) { cCopy.teacherIds = c0.teacherIds.slice(); }
        cCopy.id = newCid;
        cCopy.semesterId = id;
        cCopy.updatedAt = nowIso;
        delete cCopy.deletedAt;
        delete cCopy._conflict;
        cAdd.push(cCopy);
        clonedCourses++;
      }
      if (cAdd.length) {
        state.courses = state.courses.concat(cAdd);
        var blocks = state.blocks || [];
        var bAdd = [];
        for (var bi = 0; bi < blocks.length; bi++) {
          var b0 = blocks[bi];
          if (!b0 || b0.deletedAt || !courseMap[b0.courseId]) { continue; }
          var bCopy = {};
          for (var bk in b0) {
            if (Object.prototype.hasOwnProperty.call(b0, bk)) { bCopy[bk] = b0[bk]; }
          }
          if (Array.isArray(b0.weeks)) { bCopy.weeks = b0.weeks.slice(); }
          if (Array.isArray(b0.locationIds)) { bCopy.locationIds = b0.locationIds.slice(); }
          if (Array.isArray(b0.teacherIds)) { bCopy.teacherIds = b0.teacherIds.slice(); }
          if (b0.segments != null) { bCopy.segments = deepCopy(b0.segments); }
          bCopy.id = uid();
          bCopy.courseId = courseMap[b0.courseId];
          bCopy.updatedAt = nowIso;
          delete bCopy.deletedAt;
          delete bCopy._conflict;
          delete bCopy.mergedIds;
          bAdd.push(bCopy);
        }
        if (bAdd.length) { state.blocks = state.blocks.concat(bAdd); }
      }
    }

    if (info.switchTo !== false) {
      state.settings.schedule.currentSemesterId = id;
    }
    save(true);
    return { ok: true, semester: sem, clonedCourses: clonedCourses };
  }

  /* ── 课表计算 ─────────────────────────────────────────────── */

  /** 第几周（1 起）；学期未开始返回 0，超出总周数返回 >weekCount */
  function weekNumber(date, semester) {
    var sem = semester || currentSemester();
    if (!sem) { return 0; }
    var start = parseDateKey(sem.startDate);
    if (!start) { return 0; }
    var base = mondayOf(start);
    var dayDiffVal = Math.round((startOfDay(date).getTime() - base.getTime()) / 86400000);
    return Math.floor(dayDiffVal / 7) + 1;
  }

  /** 展开周次集合：all / odd / even / custom */
  function expandWeeks(block, weekCount) {
    var n = weekCount || 20;
    var out = [];
    var i;
    if (block.weekMode === 'odd') {
      for (i = 1; i <= n; i += 2) { out.push(i); }
    } else if (block.weekMode === 'even') {
      for (i = 2; i <= n; i += 2) { out.push(i); }
    } else if (block.weekMode === 'custom' && block.weeks && block.weeks.length) {
      out = block.weeks.slice();
    } else {
      for (i = 1; i <= n; i++) { out.push(i); }
    }
    return out;
  }

  function weeksLabel(block, weekCount) {
    var w = expandWeeks(block, weekCount);
    if (!w.length) { return '未设置周次'; }
    if (w.length === (weekCount || 20)) { return '1-' + (weekCount || 20) + ' 全周'; }
    var mode = block.weekMode;
    if (mode === 'odd') { return '1-' + (weekCount || 20) + ' 单周'; }
    if (mode === 'even') { return '1-' + (weekCount || 20) + ' 双周'; }
    // 连续区间压缩显示
    var parts = [], s = w[0], prev = w[0];
    for (var i = 1; i <= w.length; i++) {
      var cur = w[i];
      if (cur !== prev + 1) {
        parts.push(s === prev ? ('' + s) : (s + '-' + prev));
        s = cur;
      }
      prev = cur;
    }
    return parts.join(',') + ' 周';
  }

  function periodRange(block, periods) {
    var start = block.periodStart, end = block.periodEnd || block.periodStart;
    var p1 = null, p2 = null;
    for (var i = 0; i < periods.length; i++) {
      if (periods[i].index === start) { p1 = periods[i]; }
      if (periods[i].index === end) { p2 = periods[i]; }
    }
    // v0.2.0：单个时段可以自己写死一个时间（block.startTime / endTime），
    // 这样「这门课这学期就是 07:50 开始」不用去改整张节次表。
    var st = block.startTime || (p1 ? p1.start : '');
    var en = block.endTime || (p2 ? p2.end : (p1 ? p1.end : ''));
    if (!st && !p1) { return null; }
    var label = start
      ? (start === end ? ('第' + start + '节') : (start + '-' + end + '节'))
      : '单次课';
    return {
      start: st, end: en,
      label: block.startTime ? (label + ' · 自定义时间') : label
    };
  }

  /**
   * 把某个 block 在指定日期的实际发生（含调课/停课/换教室）算出来。
   * 返回 item 或 null。
   */
  /**
   * ovIndex（可选，v0.4.4）：{ blockId: [override] } 预建索引。
   * dayItems 一次组装一整天时要遍历每个 block，逐个 overridesOfBlock() 会变成
   * O(block × overrides)；传索引后降为一次 O(overrides)。不传时退回原查找，
   * 行为与之前完全一致。
   */
  /**
   * 同一 block 在某一天可能同时产生「常规模板课」和「从别的日期调入的课」，
   * 这里返回数组以避免互相吞课；原 blockOccurrence 保留返回首项以兼容旧调用。
   */
  function blockOccurrences(block, date, semester, periods, ovIndex) {
    var sem = semester || currentSemester();
    var week = weekNumber(date, sem);
    var wd = weekdayOf(date);
    var results = [];
    var ovs;
    if (ovIndex) { ovs = ovIndex[block.id] || []; }
    else { ovs = overridesOfBlock(block.id); }

    var weeks = expandWeeks(block, sem ? sem.weekCount : 20);
    var onTemplate = (block.weekday === wd) && (weeks.indexOf(week) >= 0);

    var canceled = false;
    var templateItem = null;
    var emittedOvIds = {};
    var i, ov, ovDate;
    for (i = 0; i < ovs.length; i++) {
      ov = ovs[i];
      if (!ov || ov.deletedAt) { continue; }
      ovDate = parseDateKey(ov.date);
      if (!ovDate || !sameDay(ovDate, date)) { continue; }
      if (ov.type === 'cancel') {
        canceled = true;
        continue;
      }
      if (ov.type === 'time' || ov.type === 'room' || ov.type === 'edit') {
        if (!onTemplate || templateItem) { continue; }
        templateItem = {
          blockId: block.id, courseId: block.courseId, date: date, weekday: wd,
          override: ov, kind: ov.type
        };
        emittedOvIds[ov.id] = true;
      } else if (ov.type === 'move') {
        var mvDate = ov.newDate ? parseDateKey(ov.newDate) : null;
        if (!ov.newDate || (mvDate && sameDay(mvDate, date))) {
          if (onTemplate && !templateItem) {
            templateItem = {
              blockId: block.id, courseId: block.courseId, date: date, weekday: wd,
              override: ov, kind: 'move'
            };
            emittedOvIds[ov.id] = true;
          }
        } else if (mvDate && onTemplate) {
          // 单条 move 记录指向别的有效日期（即使无 companion cancel），原模板日不再重复渲染
          canceled = true;
        }
      }
    }

    if (!canceled) {
      if (templateItem) {
        results.push(templateItem);
      } else if (onTemplate) {
        results.push({
          blockId: block.id, courseId: block.courseId, date: date, weekday: wd,
          override: null, kind: 'normal'
        });
      }
    }

    // 所有从别的日期调入（newDate === date）的 move 记录，不阻塞模板课，也不被模板日 cancel 吞掉
    for (var j = 0; j < ovs.length; j++) {
      var mov = ovs[j];
      if (!mov || mov.deletedAt || mov.type !== 'move' || !mov.newDate) { continue; }
      if (emittedOvIds[mov.id]) { continue; }
      var nd = parseDateKey(mov.newDate);
      if (nd && sameDay(nd, date)) {
        var sameAsTpl = mov.date && parseDateKey(mov.date) && sameDay(parseDateKey(mov.date), date);
        if (sameAsTpl && onTemplate && canceled) { continue; }
        results.push({
          blockId: block.id, courseId: block.courseId, date: date, weekday: wd,
          override: mov, kind: 'moved-in'
        });
        emittedOvIds[mov.id] = true;
      }
    }

    return results;
  }

  function blockOccurrence(block, date, semester, periods, ovIndex) {
    var arr = blockOccurrences(block, date, semester, periods, ovIndex);
    return arr.length ? arr[0] : null;
  }

  /**
   * 组装一天的完整日程（含补课/加课），按开始时间排序。
   */
  function dayItems(date, semester) {
    var sem = semester || currentSemester();
    var periods = periodsOf(sem && sem.id);
    var out = [];
    var i, k, items, block, course;

    var ovIndex = {};
    if (Array.isArray(state.overrides)) {
      for (i = 0; i < state.overrides.length; i++) {
        var ov0 = state.overrides[i];
        if (!ov0 || ov0.deletedAt) { continue; }
        if (!ovIndex[ov0.blockId]) { ovIndex[ov0.blockId] = []; }
        ovIndex[ov0.blockId].push(ov0);
      }
    }

    for (i = 0; i < state.blocks.length; i++) {
      if (state.blocks[i].deletedAt) { continue; }
      block = state.blocks[i];
      course = courseById(block.courseId);
      if (!course) { continue; }
      if (sem && course.semesterId && course.semesterId !== sem.id) { continue; }
      items = blockOccurrences(block, date, sem, periods, ovIndex);
      for (k = 0; k < items.length; k++) {
        out.push(decorate(items[k], block, course, periods));
      }
    }

    // 补课 / 加课：直接在 overrides 上挂着的单次课
    for (i = 0; i < state.overrides.length; i++) {
      var ov = state.overrides[i];
      if (!ov || ov.deletedAt) { continue; }
      if (ov.type !== 'makeup' && ov.type !== 'add') { continue; }
      var od = parseDateKey(ov.date);
      if (!od || !sameDay(od, date)) { continue; }
      course = courseById(ov.courseId);
      if (!course) { continue; }
      if (sem && course.semesterId && course.semesterId !== sem.id) { continue; }
      var refBlock = ov.blockId ? blockById(ov.blockId) : null;
      var synTeacherIds = (refBlock && Array.isArray(refBlock.teacherIds) && refBlock.teacherIds.length)
        ? refBlock.teacherIds : null;
      block = {
        id: ov.blockId || ('ov_' + ov.id), courseId: ov.courseId,
        weekday: weekdayOf(od), periodStart: ov.newPeriodStart || 1,
        periodEnd: ov.newPeriodEnd || ov.newPeriodStart || 1,
        startTime: ov.newStartTime || '', endTime: ov.newEndTime || '',
        weekMode: 'custom', weeks: [], locationIds: ov.newLocationIds || [],
        teacherIds: synTeacherIds,
        note: ''
      };
      var oneItem = { blockId: block.id, courseId: course.id, date: date, weekday: weekdayOf(od), override: ov, kind: ov.type };
      out.push(decorate(oneItem, block, course, periods));
    }

    out.sort(function (a, b) {
      return (a.startMin == null ? 99999 : a.startMin) - (b.startMin == null ? 99999 : b.startMin);
    });
    return out;
  }

  /** 给 item 补上课程、时间、地点、老师等展示字段 */
  function decorate(item, block, course, periods) {
    var periodList = periods || periodsOf(course.semesterId);
    var pr = periodRange(block, periodList);
    var ov = item.override;
    var locationIds = block.locationIds || [];
    // 只有 block.teacherCleared 显式清空或 block.teacherIds 非空时才遮蔽 course.teacherIds
    var teacherIds = [];
    var teacherSrc = 'block';
    if (block.teacherCleared) {
      teacherIds = [];
      teacherSrc = 'block';
    } else if (Array.isArray(block.teacherIds) && block.teacherIds.length > 0) {
      teacherIds = block.teacherIds;
      teacherSrc = 'block';
    } else if (Array.isArray(course.teacherIds) && course.teacherIds.length > 0) {
      teacherIds = course.teacherIds;
      teacherSrc = 'course';
    }

    var courseNote = course.note || '';
    var note = (typeof block.note === 'string' && block.note !== courseNote) ? block.note : '';
    var src = {
      name: 'course',
      color: 'course',
      time: 'block',
      note: 'override',
      teacher: teacherSrc,
      location: (block.locationIds && block.locationIds.length) ? 'block'
        : (course.defaultLocationId ? 'course' : 'block')
    };

    var displayName = course.name || '';
    var effColorKey = course.colorKey;
    var locExplicitlyCleared = !!(block && block.locationCleared);
    if (ov) {
      if (typeof ov.newName === 'string' && ov.newName.trim()) {
        displayName = ov.newName.trim();
        src.name = 'override';
      }
      if (ov.newColorKey) {
        effColorKey = ov.newColorKey;
        src.color = 'override';
      }
      if (ov.newPeriodStart || ov.newStartTime || ov.newEndTime) {
        pr = periodRange({
          periodStart: ov.newPeriodStart || block.periodStart,
          periodEnd: ov.newPeriodEnd || ov.newPeriodStart || block.periodEnd,
          startTime: ov.newStartTime, endTime: ov.newEndTime
        }, periodList) || pr;
        src.time = 'override';
      } else if (ov.type === 'move' || ov.type === 'time') {
        src.time = 'override';
      }
      if (ov.newLocationIds && ov.newLocationIds.length) { locationIds = ov.newLocationIds; src.location = 'override'; locExplicitlyCleared = false; }
      else if (ov.newLocationCleared) { locationIds = []; src.location = 'override'; locExplicitlyCleared = true; }
      if (ov.newTeacherCleared) { teacherIds = []; src.teacher = 'override'; }
      else if (Array.isArray(ov.newTeacherIds)) { teacherIds = ov.newTeacherIds; src.teacher = 'override'; }
      if (typeof ov.newNote === 'string' && ov.newNote !== '') { note = ov.newNote; src.note = 'override'; }
      else if (ov.newNoteCleared) { note = ''; src.note = 'override'; }
    }
    if (!locExplicitlyCleared && (!locationIds || !locationIds.length) && course.defaultLocationId) {
      locationIds = [course.defaultLocationId];
    }

    var loc = locationIds && locationIds.length ? locationById(locationIds[0]) : null;
    var teachers = [];
    for (var i = 0; i < teacherIds.length; i++) {
      var t = teacherById(teacherIds[i]);
      if (t) { teachers.push(t); }
    }

    var startMin = pr ? hmToMinutes(pr.start) : null;
    var endMin = pr ? hmToMinutes(pr.end) : null;

    return {
      blockId: item.blockId, courseId: course.id, course: course, block: block,
      displayName: displayName, colorKey: effColorKey,
      override: ov, kind: item.kind, date: item.date,
      periodLabel: pr ? pr.label : '',
      start: pr ? pr.start : '', end: pr ? pr.end : '',
      startMin: startMin, endMin: endMin,
      location: loc, teachers: teachers, note: note, src: src,
      courseNote: courseNote,
      color: colorHex(effColorKey),
      isConsecutive: !!block.isConsecutive,
      segments: block.segments || null
    };
  }

  /** 找到离现在最近的一节课（今天剩下的，否则往后 14 天） */
  function nextItem(now) {
    now = now || new Date();
    var today = startOfDay(now);
    var nowMin = now.getHours() * 60 + now.getMinutes();
    var i, items, item;

    items = dayItems(today);
    for (i = 0; i < items.length; i++) {
      if (items[i].endMin == null || items[i].endMin >= nowMin) {
        return { item: items[i], day: today, offsetDays: 0 };
      }
    }
    for (var d = 1; d <= 14; d++) {
      var day = addDays(today, d);
      items = dayItems(day);
      if (items.length) { return { item: items[0], day: day, offsetDays: d }; }
    }
    return null;
  }

  /** 当前正在进行的课（若有） */
  function ongoingItem(now) {
    now = now || new Date();
    var items = dayItems(startOfDay(now));
    var nowMin = now.getHours() * 60 + now.getMinutes();
    for (var i = 0; i < items.length; i++) {
      if (items[i].startMin != null && items[i].endMin != null &&
          nowMin >= items[i].startMin && nowMin <= items[i].endMin) {
        return items[i];
      }
    }
    return null;
  }

  /** 某周某天的课表（周表用） */
  function weekItems(weekNo, weekday) {
    var sem = currentSemester();
    if (!sem) { return []; }
    var start = parseDateKey(sem.startDate);
    if (!start) { return []; }
    var monday = addDays(mondayOf(start), (weekNo - 1) * 7);
    var date = addDays(monday, weekday - 1);
    return dayItems(date, sem);
  }

  function conflictItemTimeRange(it) {
    if (it && it.start && it.end) { return it.start + '-' + it.end; }
    return (it && (it.start || it.end)) || '';
  }

  function conflictItemsOverlap(a, b) {
    if (a.startMin != null && a.endMin != null && b.startMin != null && b.endMin != null
      && a.startMin < a.endMin && b.startMin < b.endMin) {
      return a.startMin < b.endMin && b.startMin < a.endMin;
    }
    var pa = a.block || {}, pb = b.block || {};
    var as = Number((a.override && a.override.newPeriodStart) || pa.periodStart) || 0;
    var ae = Number((a.override && (a.override.newPeriodEnd || a.override.newPeriodStart)) || pa.periodEnd || as) || as;
    var bs = Number((b.override && b.override.newPeriodStart) || pb.periodStart) || 0;
    var be = Number((b.override && (b.override.newPeriodEnd || b.override.newPeriodStart)) || pb.periodEnd || bs) || bs;
    if (!as || !bs) { return false; }
    return as <= be && bs <= ae;
  }

  function conflictSideSnap(it) {
    return {
      courseId: it.courseId || '',
      courseName: it.displayName || (it.course && it.course.name) || '未命名课程',
      color: it.color || '#5B8DEF',
      blockId: it.blockId || '',
      overrideId: (it.override && it.override.id) || '',
      kind: it.kind || 'normal',
      location: (it.location && it.location.raw) || '',
      periodLabel: it.periodLabel || '',
      timeRange: conflictItemTimeRange(it)
    };
  }

  function formatConflictWeeks(weeks) {
    if (!weeks || !weeks.length) { return ''; }
    var sorted = weeks.slice().sort(function (x, y) { return x - y; });
    return '第 ' + compressWeeks(sorted) + ' 周';
  }

  function isMeaningfulConflictOverride(it) {
    if (!it) { return false; }
    if (it.kind && it.kind !== 'normal') { return true; }
    return !!it.override;
  }

  /**
   * 冲突检测：基于真实生效的每日课表（与 dayItems 同口径）。
   * - 覆盖常规模板 + 自定义起止时间 + move/makeup/add/time 单次调整
   * - 自动排除 cancel 停课
   * - 全两两配对比较（修复同格 ≥3 条课块漏报）
   * - C200 不同课时间冲突；C220 同课同时段不同地点；C221 同课同时段重复排课
   * - opts.allSemesters: 汇总全部未删学期；opts.semesterId: 指定学期；默认当前学期
   */
  function conflicts(opts) {
    opts = opts || {};
    var curSem = currentSemester();
    var targetSems = [];
    if (opts.allSemesters) {
      targetSems = semesterList();
    } else if (opts.semesterId) {
      var explicitSem = semesterById(opts.semesterId);
      if (explicitSem) { targetSems.push(explicitSem); }
    } else if (curSem) {
      targetSems.push(curSem);
    }

    var groups = {};
    var groupOrder = [];
    var si, i, j, k;

    for (si = 0; si < targetSems.length; si++) {
      var sem = targetSems[si];
      if (!sem) { continue; }
      var weekCount = Math.max(1, Number(sem.weekCount) || 20);
      var periods = periodsOf(sem.id);
      var semStart = parseDateKey(sem.startDate);
      var semMonday = semStart ? mondayOf(semStart) : null;
      var includeUnassigned = !!(curSem && sem.id === curSem.id);

      var semCourseMap = {};
      var coursesArr = state.courses || [];
      for (i = 0; i < coursesArr.length; i++) {
        var c0 = coursesArr[i];
        if (!c0 || c0.deletedAt) { continue; }
        if (c0.semesterId === sem.id || (includeUnassigned && !c0.semesterId)) {
          semCourseMap[c0.id] = c0;
        }
      }

      var semBlocks = [];
      var blocksArr = state.blocks || [];
      for (i = 0; i < blocksArr.length; i++) {
        var b0 = blocksArr[i];
        if (!b0 || b0.deletedAt || !semCourseMap[b0.courseId]) { continue; }
        semBlocks.push(b0);
      }

      var ovIndex = {};
      var oneOffsByDate = {};
      var extraDateMap = {};
      var ovsArr = state.overrides || [];
      for (i = 0; i < ovsArr.length; i++) {
        var ov0 = ovsArr[i];
        if (!ov0 || ov0.deletedAt) { continue; }
        if (ov0.blockId) {
          if (!ovIndex[ov0.blockId]) { ovIndex[ov0.blockId] = []; }
          ovIndex[ov0.blockId].push(ov0);
        }
        if ((ov0.type === 'makeup' || ov0.type === 'add') && ov0.date && semCourseMap[ov0.courseId]) {
          if (!oneOffsByDate[ov0.date]) { oneOffsByDate[ov0.date] = []; }
          oneOffsByDate[ov0.date].push(ov0);
          extraDateMap[ov0.date] = true;
        }
        if (ov0.type === 'move' && ov0.newDate && semCourseMap[ov0.courseId]) {
          extraDateMap[ov0.newDate] = true;
        }
      }

      var datesToScan = [];
      var scannedKeys = {};
      if (semMonday) {
        var totalDays = weekCount * 7;
        for (i = 0; i < totalDays; i++) {
          var dd = addDays(semMonday, i);
          var dk = dateKey(dd);
          scannedKeys[dk] = true;
          datesToScan.push({ date: dd, key: dk, weekNo: Math.floor(i / 7) + 1 });
        }
      }
      for (var edk in extraDateMap) {
        if (!Object.prototype.hasOwnProperty.call(extraDateMap, edk) || scannedKeys[edk]) { continue; }
        var ed = parseDateKey(edk);
        if (!ed) { continue; }
        scannedKeys[edk] = true;
        datesToScan.push({ date: ed, key: edk, weekNo: weekNumber(ed, sem) });
      }

      for (var di = 0; di < datesToScan.length; di++) {
        var dInfo = datesToScan[di];
        var dItems = [];
        for (i = 0; i < semBlocks.length; i++) {
          var blk = semBlocks[i];
          var crs = semCourseMap[blk.courseId];
          var occs = blockOccurrences(blk, dInfo.date, sem, periods, ovIndex);
          for (k = 0; k < occs.length; k++) {
            dItems.push(decorate(occs[k], blk, crs, periods));
          }
        }
        var oneOffs = oneOffsByDate[dInfo.key];
        if (oneOffs && oneOffs.length) {
          var dWd = weekdayOf(dInfo.date);
          for (i = 0; i < oneOffs.length; i++) {
            var ov = oneOffs[i];
            var oc = semCourseMap[ov.courseId];
            if (!oc) { continue; }
            var refBlock = ov.blockId ? blockById(ov.blockId) : null;
            var synTeachers = (refBlock && Array.isArray(refBlock.teacherIds) && refBlock.teacherIds.length)
              ? refBlock.teacherIds : null;
            var synBlk = {
              id: ov.blockId || ('ov_' + ov.id), courseId: ov.courseId,
              weekday: dWd, periodStart: ov.newPeriodStart || 1,
              periodEnd: ov.newPeriodEnd || ov.newPeriodStart || 1,
              startTime: ov.newStartTime || '', endTime: ov.newEndTime || '',
              weekMode: 'custom', weeks: [], locationIds: ov.newLocationIds || [],
              teacherIds: synTeachers, note: ''
            };
            dItems.push(decorate({ blockId: synBlk.id, courseId: oc.id, date: dInfo.date, weekday: dWd, override: ov, kind: ov.type }, synBlk, oc, periods));
          }
        }

        if (dItems.length < 2) { continue; }

        for (i = 0; i < dItems.length; i++) {
          for (j = i + 1; j < dItems.length; j++) {
            var itA = dItems[i];
            var itB = dItems[j];
            if (!conflictItemsOverlap(itA, itB)) { continue; }

            var sameCourse = itA.courseId === itB.courseId;
            var code, level, kind;
            if (!sameCourse) {
              code = 'C200'; level = 'danger'; kind = 'course-overlap';
            } else {
              var aOid = (itA.override && itA.override.id) || '';
              var bOid = (itB.override && itB.override.id) || '';
              if (itA.blockId === itB.blockId && aOid === bOid) { continue; }
              var la = (itA.location && itA.location.raw) || '';
              var lb = (itB.location && itB.location.raw) || '';
              if (la && lb && la !== lb) {
                code = 'C220'; level = 'warn'; kind = 'same-course-room';
              } else {
                code = 'C221'; level = 'warn'; kind = 'same-course-dup';
              }
            }

            var left = itA, right = itB;
            var keyL = (itA.courseId || '') + ':' + (itA.blockId || '') + ':' + ((itA.override && itA.override.id) || '');
            var keyR = (itB.courseId || '') + ':' + (itB.blockId || '') + ':' + ((itB.override && itB.override.id) || '');
            if (keyL > keyR) {
              left = itB; right = itA;
              var tmpK = keyL; keyL = keyR; keyR = tmpK;
            }

            var isSingleDay = isMeaningfulConflictOverride(left) || isMeaningfulConflictOverride(right);
            var wd = weekdayOf(dInfo.date);
            var timeSig = (left.startMin != null ? left.startMin : '') + '-' + (left.endMin != null ? left.endMin : '')
              + '|' + (right.startMin != null ? right.startMin : '') + '-' + (right.endMin != null ? right.endMin : '');
            var gKey = isSingleDay
              ? (sem.id + '|S|' + code + '|' + keyL + '|' + keyR + '|' + dInfo.key)
              : (sem.id + '|R|' + code + '|' + keyL + '|' + keyR + '|' + wd + '|' + timeSig);

            if (!groups[gKey]) {
              groups[gKey] = {
                code: code,
                level: level,
                kind: kind,
                isSingleDay: isSingleDay,
                semesterId: sem.id,
                semesterName: sem.name || '未命名学期',
                semOrder: si,
                weekday: wd,
                weeks: [],
                weekMap: {},
                dateKey: dInfo.key,
                sortMin: Math.min(left.startMin != null ? left.startMin : 99999, right.startMin != null ? right.startMin : 99999),
                periodLabel: left.periodLabel || right.periodLabel || '',
                timeRange: conflictItemTimeRange(left) || conflictItemTimeRange(right) || '',
                a: conflictSideSnap(left),
                b: conflictSideSnap(right)
              };
              groupOrder.push(gKey);
            }
            var g = groups[gKey];
            if (!g.weekMap[dInfo.weekNo]) {
              g.weekMap[dInfo.weekNo] = true;
              g.weeks.push(dInfo.weekNo);
            }
            if (dInfo.key < g.dateKey) { g.dateKey = dInfo.key; }
          }
        }
      }
    }

    var out = [];
    for (i = 0; i < groupOrder.length; i++) {
      var rec = groups[groupOrder[i]];
      rec.weeks.sort(function (x, y) { return x - y; });
      delete rec.weekMap;
      var wdTxt = WEEKDAY_NAMES[rec.weekday] || '';
      var timeDesc = rec.isSingleDay
        ? (rec.dateKey.slice(5).replace('-', '/') + '（' + (rec.weeks[0] > 0 ? ('第 ' + rec.weeks[0] + ' 周 ') : '') + wdTxt + '）')
        : (formatConflictWeeks(rec.weeks) + ' ' + wdTxt);
      var slotTxt = [rec.periodLabel, rec.timeRange].filter(Boolean).join(' ');
      if (rec.code === 'C200') {
        rec.message = timeDesc + (slotTxt ? (' ' + slotTxt) : '') + '：' + rec.a.courseName + ' 与 ' + rec.b.courseName + ' 时间冲突';
      } else if (rec.code === 'C220') {
        rec.message = timeDesc + (slotTxt ? (' ' + slotTxt) : '') + '：「' + rec.a.courseName + '」有两个地点：' + rec.a.location + ' / ' + rec.b.location;
      } else {
        rec.message = timeDesc + (slotTxt ? (' ' + slotTxt) : '') + '：「' + rec.a.courseName + '」存在重复排课';
      }
      out.push(rec);
    }

    out.sort(function (x, y) {
      if (x.semOrder !== y.semOrder) { return x.semOrder - y.semOrder; }
      var rankX = x.code === 'C200' ? 0 : (x.code === 'C220' ? 1 : 2);
      var rankY = y.code === 'C200' ? 0 : (y.code === 'C220' ? 1 : 2);
      if (rankX !== rankY) { return rankX - rankY; }
      if (x.isSingleDay !== y.isSingleDay) { return x.isSingleDay ? 1 : -1; }
      if (x.dateKey !== y.dateKey) { return String(x.dateKey).localeCompare(String(y.dateKey)); }
      return (x.sortMin || 0) - (y.sortMin || 0);
    });
    for (i = 0; i < out.length; i++) {
      delete out[i].semOrder;
      delete out[i].sortMin;
    }
    return out;
  }

  /**
   * 连堂课自动识别（规划文档 §6.8）
   * 判定：同课程 + 同一天 + 相邻节次 + 周次集合完全一致 → 合并
   * 返回 { merged: [block], suggestions: [...] }
   */
  function mergeConsecutive(blocks, weekCount) {
    var groups = {};
    var i, b;
    for (i = 0; i < blocks.length; i++) {
      b = blocks[i];
      var key = b.courseId + '|' + b.weekday;
      if (!groups[key]) { groups[key] = []; }
      groups[key].push(b);
    }
    var merged = [], suggestions = [];

    for (var g in groups) {
      if (!Object.prototype.hasOwnProperty.call(groups, g)) { continue; }
      var list = groups[g].slice().sort(function (x, y) { return x.periodStart - y.periodStart; });
      var chain = [];
      for (i = 0; i < list.length; i++) {
        b = list[i];
        if (!chain.length) { chain.push(b); continue; }
        var prev = chain[chain.length - 1];
        var prevEnd = prev.periodEnd || prev.periodStart;
        var sameWeeks = sameWeekSet(prev, b, weekCount);
        if (b.periodStart === prevEnd + 1) {
          if (sameWeeks) {
            prev.periodEnd = b.periodEnd || b.periodStart;
            prev.isConsecutive = true;
            prev.segments = (prev.segments || [[prev.periodStart, prevEnd]]).concat([[b.periodStart, b.periodEnd || b.periodStart]]);
            prev.mergedIds = (prev.mergedIds || [prev.id]).concat([b.id]);
          } else {
            suggestions.push({
              a: prev, b: b,
              message: '「' + (prev.courseName || (courseById(prev.courseId) || {}).name || '该课程') + '」第 '
                + prev.periodStart + '-' + prevEnd + ' 节与第 '
                + b.periodStart + '-' + (b.periodEnd || b.periodStart) + ' 节相邻，但周次/单双周不同，是否合并为连堂？'
            });
            chain.push(b);
          }
        } else {
          chain.push(b);
        }
      }
      for (i = 0; i < chain.length; i++) { merged.push(chain[i]); }
    }
    return { merged: merged, suggestions: suggestions };
  }

  function sameWeekSet(a, b, weekCount) {
    var wa = expandWeeks(a, weekCount).slice().sort(function (x, y) { return x - y; }).join(',');
    var wb = expandWeeks(b, weekCount).slice().sort(function (x, y) { return x - y; }).join(',');
    return wa === wb;
  }

  /* ── 地点解析与导航（规划文档 §11） ──────────────────────── */

  function normalizePlace(raw) {
    var s = String(raw || '');
    // 全角 → 半角
    s = s.replace(/[\uFF01-\uFF5E]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); });
    s = s.replace(/[\u3000]/g, ' ');
    s = s.replace(/[（(][^）)]*[）)]\s*$/, '');       // 去掉结尾括注
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }

  var ONLINE_RE = /(腾讯会议|钉钉|飞书|Zoom|zoom|直播|线上|网课|腾讯课堂|B站|bilibili|雨课堂|学习通|微信群|QQ群)/;
  var ROOM_RE = /(教室|课室|机房|实验室|报告厅|阶梯教室|智慧教室|多媒体\d*|[A-Za-z]?\d{3,4}|[东西南北]?\d-\d{2,3}|[A-Z]-\d{3})/;
  var FLOOR_RE = /\d+\s*楼|\d+\s*层|[一二三四五六七八九十]+\s*楼|[一二三四五六七八九十]+\s*层/;

  /**
   * 生成导航查询词。
   * 例：'XX大学 信息楼 305教室' → 'XX大学 信息楼'
   */
  function navQuery(rawText, settings) {
    var st = (settings || state.settings).integration;
    var raw = String(rawText || '').trim();
    var norm = normalizePlace(raw);
    var result = {
      raw: raw, normalized: norm, trimmed: '', query: '',
      online: false, usable: true, steps: []
    };
    if (!norm || norm === '?' || norm === '-' || norm === '待定') {
      result.usable = false;
      result.query = '';
      result.steps.push('地点为空或未确认');
      return result;
    }
    if (st.onlineTreatAsNoNav && ONLINE_RE.test(norm)) {
      result.online = true;
      result.usable = false;
      result.query = norm;
      result.steps.push('识别为线上课程 → 不导航，改为复制链接/会议号');
      return result;
    }

    var work = norm;
    if (st.trimRoom) {
      var before = work;
      var trimmed = trimToBuilding(work);
      // 兜底：如果裁完只剩"学校名/城市"这类其实不是地点的词，说明连楼栋名一起删掉了
      // （例如「XX大学 机房 302」），此时退回只删除纯数字的版本。
      var uni0 = (st.university || '').trim();
      var city0 = (st.city || '').trim();
      var residue = trimmed.split(/\s+/).filter(function (t) {
        return t && t !== uni0 && t !== city0;
      });
      if (!residue.length) {
        var mild = norm.split(/\s+/).filter(function (t) {
          return t && !/^[A-Za-z]?\d{1,4}$/.test(t);
        }).join(' ').trim();
        if (mild) { trimmed = mild; }
      }
      work = trimmed;
      if (work !== before) { result.steps.push('裁剪教室号/楼层'); }
    }
    // 去掉残留的连接符
    work = work.replace(/[-–—·・,，、]+$/g, '').replace(/\s+/g, ' ').trim();

    var university = (st.university || '').trim();
    var campus = (st.campus || '').trim();
    var city = (st.city || '').trim();

    if (st.keepCampus && campus && work.indexOf(campus) < 0 && norm.indexOf(campus) >= 0) {
      work = work.replace(/\s+/g, ' ').trim();
      if (work.indexOf(campus) < 0) { work = campus + ' ' + work; }
    }
    // 已经是完整地址（带门牌号，或本身就含城市）时不要再加学校名
    var fullAddress = (city && work.indexOf(city) >= 0)
      || /\d+\s*号/.test(work)
      || /(?:路|街|道|大道|巷)\s*\d*\s*号/.test(work);
    if (university && work.indexOf(university) < 0) {
      if (st.autoPrependUniversity && !fullAddress) {
        work = university + ' ' + work;
        result.steps.push('补全大学名称');
      } else if (fullAddress) {
        result.steps.push('已是完整地址，不补学校名');
      }
    }
    // 只在"没写学校名、且信息明显不足"时才追加城市，避免把完整查询词写坏
    var tooShort = work.replace(/\s/g, '').length <= 6;
    if (st.appendCityWhenAmbiguous && city && tooShort && work.indexOf(city) < 0
        && (!university || work.indexOf(university) < 0)) {
      work = work + ' ' + city;
      result.steps.push('追加城市');
    }
    // 去掉与城市重复的前缀
    if (city && work.indexOf(city) >= 0) {
      var dupe = new RegExp(city + '\\s+' + city, 'g');
      work = work.replace(dupe, city);
    }
    // 完整地址：去掉开头的城市名，保留区/街道等有效信息
    if (city && fullAddress && work.indexOf(city) === 0 && work.length > city.length + 1) {
      work = work.slice(city.length).replace(/^[\s,，]+/, '');
      result.steps.push('去掉重复的城市前缀');
    }

    result.trimmed = work;
    result.query = work;
    return result;
  }

  /**
   * 只保留到「楼栋/校区」层级：
   *   'XX大学 信息楼 305教室'      → 'XX大学 信息楼'
   *   '实验楼B座 5楼 智慧教室3'     → '实验楼B座'
   *   '南苑食堂门口'               → '南苑食堂'
   */
  function trimToBuilding(s) {
    var work = String(s || '');
    var ROOM_TAIL = new RegExp(
      '\\s*(?:'
      + '(?:教室|课室|机房|实验室|报告厅|阶梯教室|智慧教室|多媒体教室|多媒体|实验)\\s*\\d{0,4}'
      + '|[A-Za-z]?\\d{1,4}\\s*(?:教室|课室|室)?'
      + '|(?:实验|机房|教室)?\\s*[东西南北]?\\d{1,2}\\s*[-－]\\s*\\d{1,3}'
      + ')\\s*$');
    var FLOOR_TAIL = /\s*(?:\d{1,3}\s*(?:楼|层)|[一二三四五六七八九十]{1,3}\s*(?:楼|层))\s*$/;
    var PLACE_SUFFIX = /\s*(?:门口|门前|楼下|侧门|正门|大门口|集合点)\s*$/;
    var changed = true;
    var guard = 0;
    while (changed && guard++ < 8) {
      changed = false;
      var before = work;
      work = work.replace(PLACE_SUFFIX, '');
      work = work.replace(FLOOR_TAIL, '');
      work = work.replace(ROOM_TAIL, '');
      work = work.replace(/[-–—·・,，、]+$/g, '');
      work = work.replace(/\s+/g, ' ').trim();
      if (work !== before) { changed = true; }
    }
    return work;
  }

  /** 生成地图 App 的兜底链接（Windows / 浏览器） */
  function navWebUrl(query, pref) {
    var q = encodeURIComponent(query);
    if (pref === 'baidu') { return 'https://map.baidu.com/search/' + q; }
    if (pref === 'google') { return 'https://maps.google.com/?q=' + q; }
    return 'https://uri.amap.com/search?keyword=' + q;
  }

  /* ── JSON 导入合并（规划文档 §5.5） ──────────────────────── */

  function loadDemoSemester() {
    var prevCurSem = currentSemester();
    var prevRealSid = (prevCurSem && prevCurSem.isDemo !== true)
      ? prevCurSem.id
      : ((prevCurSem && prevCurSem.returnSemesterId) ? prevCurSem.returnSemesterId : '');
    stripDemoData(state);
    var now = new Date();
    var iso = now.toISOString();
    var todayWd = weekdayOf(now);
    var curMon = mondayOf(now);
    var startMon = addDays(curMon, -49);
    var todayK = dateKey(now);
    var demoSemId = 'demo_sem_' + uid();
    var demoSem = {
      id: demoSemId,
      name: '演示学期',
      startDate: dateKey(startMon),
      weekCount: 20,
      isDemo: true,
      returnSemesterId: prevRealSid,
      createdAt: iso,
      updatedAt: iso
    };
    state.semesters = state.semesters || [];
    state.semesters.push(demoSem);

    // 专属 12 节作息
    var pTimes = [
      ['08:00', '08:45'], ['08:50', '09:35'], ['09:55', '10:40'], ['10:45', '11:30'],
      ['13:30', '14:15'], ['14:20', '15:05'], ['15:25', '16:10'], ['16:15', '17:00'],
      ['18:30', '19:15'], ['19:20', '20:05'], ['20:15', '21:00'], ['21:05', '21:50']
    ];
    state.periods = state.periods || [];
    for (var pi = 0; pi < pTimes.length; pi++) {
      state.periods.push({
        id: 'demo_p_' + uid(), semesterId: demoSemId, index: pi + 1,
        label: '第' + (pi + 1) + '节', start: pTimes[pi][0], end: pTimes[pi][1],
        isDemo: true, updatedAt: iso
      });
    }

    // 演示地点与老师（均标记 isDemo，不混入真实库）
    var locSpecs = [
      ['l_306', '北区2号教学楼306（阶梯-白板2）'],
      ['l_305', '信息楼 305'],
      ['l_lab', '实验楼 B-204'],
      ['l_lit', '文科楼 401'],
      ['l_gym', '南区体育馆'],
      ['l_aud', '报告厅 A102']
    ];
    var locs = {};
    state.locations = state.locations || [];
    for (var li = 0; li < locSpecs.length; li++) {
      var lRec = { id: 'demo_' + locSpecs[li][0] + '_' + uid(), raw: locSpecs[li][1], isDemo: true, updatedAt: iso };
      locs[locSpecs[li][0]] = lRec.id;
      state.locations.push(lRec);
    }
    var tchSpecs = [
      ['t_z', '张明远'], ['t_l', '李清禾'], ['t_c', '陈思齐'],
      ['t_w', '王立群'], ['t_zh', '周黎杰'], ['t_y', '尹慧']
    ];
    var tchs = {};
    state.teachers = state.teachers || [];
    for (var ti = 0; ti < tchSpecs.length; ti++) {
      var tRec = { id: 'demo_' + tchSpecs[ti][0] + '_' + uid(), name: tchSpecs[ti][1], isDemo: true, updatedAt: iso };
      tchs[tchSpecs[ti][0]] = tRec.id;
      state.teachers.push(tRec);
    }

    // 演示课程
    var allW = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20];
    var evenW = [2,4,6,8,10,12,14,16,18,20];
    var oddW = [1,3,5,7,9,11,13,15,17,19];
    var crsSpecs = [
      ['math', '高等数学 A', '#4C8DF6'],
      ['ds', '数据结构与算法', '#7C6EE6'],
      ['phy', '大学物理实验', '#22A06B'],
      ['eng', '英语视听说', '#D4629B'],
      ['his', '中国近现代史纲要', '#6B7280'],
      ['pe', '体育（羽毛球）', '#C27C2C'],
      ['art', '电影赏析（选修）', '#E55C65'],
      ['ai', '机器学习导论', '#1FA8A0']
    ];
    var crs = {};
    state.courses = state.courses || [];
    for (var ci = 0; ci < crsSpecs.length; ci++) {
      var cRec = {
        id: 'demo_c_' + crsSpecs[ci][0] + '_' + uid(),
        semesterId: demoSemId, name: crsSpecs[ci][1], colorKey: crsSpecs[ci][2],
        isDemo: true, updatedAt: iso
      };
      crs[crsSpecs[ci][0]] = cRec.id;
      state.courses.push(cRec);
    }

    state.blocks = state.blocks || [];
    function pushDemoBlock(cKey, wd, ps, pe, weeks, locKey, tKeys, weekMode) {
      var bid = 'demo_b_' + uid();
      var effMode = weekMode || (weeks && weeks.length < 20 ? 'custom' : 'all');
      state.blocks.push({
        id: bid, semesterId: demoSemId, courseId: crs[cKey],
        weekday: wd, periodStart: ps, periodEnd: pe,
        weekMode: effMode,
        weeks: weeks.slice(),
        locationIds: [locs[locKey]],
        teacherIds: tKeys.map(function (tk) { return tchs[tk]; }),
        isDemo: true, updatedAt: iso
      });
      return bid;
    }

    // 周一～周日全覆盖（连堂 + 实验 + 单双周 + 周末 + 重叠选修）
    pushDemoBlock('math', 1, 1, 2, allW, 'l_305', ['t_z'], 'all');
    pushDemoBlock('math', 1, 3, 4, allW, 'l_305', ['t_z'], 'all');
    pushDemoBlock('ds', 2, 1, 2, allW, 'l_305', ['t_c'], 'all');
    pushDemoBlock('ds', 2, 3, 4, evenW, 'l_lab', ['t_c'], 'even');
    pushDemoBlock('phy', 3, 5, 6, evenW, 'l_lab', ['t_l'], 'even');
    // 重叠课（周三 3-4）用于演示周表 +1 徽章
    pushDemoBlock('art', 3, 3, 4, allW, 'l_lit', ['t_w'], 'all');
    pushDemoBlock('ai', 3, 3, 4, allW, 'l_305', ['t_c'], 'all');
    pushDemoBlock('pe', 4, 7, 8, allW, 'l_gym', ['t_w'], 'all');
    pushDemoBlock('eng', 5, 3, 4, oddW, 'l_lit', ['t_l'], 'odd');
    pushDemoBlock('his', 5, 9, 10, allW, 'l_306', ['t_y', 't_zh'], 'all');
    pushDemoBlock('ai', 6, 3, 4, allW, 'l_lab', ['t_c'], 'all');
    pushDemoBlock('art', 7, 5, 6, evenW, 'l_aud', ['t_w'], 'even');

    // 确保「今天」有 2 节饱满课程（含晚间 9-10 保证「最近的课」就在今天，且不与既有课块撞车）
    var todayC1, todayB1, todayC2, todayB2;
    if (todayWd === 3 || todayWd === 7) {
      todayC1 = crs.eng;
      todayB1 = pushDemoBlock('eng', todayWd, 1, 2, allW, 'l_lit', ['t_l'], 'all');
    } else {
      todayC1 = crs.ds;
      todayB1 = pushDemoBlock('ds', todayWd, 5, 6, allW, 'l_305', ['t_c'], 'all');
    }
    if (todayWd === 5) {
      todayC2 = crs.math;
      todayB2 = pushDemoBlock('math', todayWd, 11, 11, allW, 'l_305', ['t_z'], 'all');
    } else {
      todayC2 = crs.his;
      todayB2 = pushDemoBlock('his', todayWd, 9, 10, allW, 'l_306', ['t_y', 't_zh'], 'all');
    }

    // 演示变动：今日课程带两行作业备注 + 下周一次调课
    var demoNote = '完成第4章习题 1-6\n预习下周实验指导书';
    state.overrides = state.overrides || [];
    state.overrides.push({
      id: 'demo_ov_' + uid(), blockId: todayB1, courseId: todayC1, date: todayK,
      type: 'edit', newNote: demoNote, isDemo: true, updatedAt: iso
    });
    state.overrides.push({
      id: 'demo_ov_' + uid(), blockId: todayB2, courseId: todayC2, date: dateKey(addDays(now, 7)),
      type: 'room', newLocationIds: [locs.l_aud], reason: '演示换教室', isDemo: true, updatedAt: iso
    });

    // 演示日程（当天带时间书名号长标题 + 当天全天 + 本周星标跨天上周表 + 下周星标考试）
    state.events = state.events || [];
    state.events.push({
      id: 'demo_ev_' + uid(), semesterId: demoSemId, isDemo: true,
      title: '《软件工程前沿》专题讲座：端侧 AI 架构实践', type: 'lecture',
      date: todayK, start: '19:30', end: '21:00', place: '报告厅 A102',
      note: '提前 10 分钟签到，可带笔记本记录', star: false, showOnTimetable: false,
      createdAt: iso, updatedAt: iso
    });
    state.events.push({
      id: 'demo_ev_' + uid(), semesterId: demoSemId, isDemo: true,
      title: '宿舍消防安全检查', type: 'activity',
      date: todayK, place: '各楼宇', note: '保持桌面整洁，离舍断电',
      star: false, showOnTimetable: false, createdAt: iso, updatedAt: iso
    });
    state.events.push({
      id: 'demo_ev_' + uid(), semesterId: demoSemId, isDemo: true,
      title: '校园创新设计展', type: 'activity',
      date: dateKey(addDays(curMon, 3)), endDate: dateKey(addDays(curMon, 4)),
      place: '学生活动中心', star: true, showOnTimetable: true,
      createdAt: iso, updatedAt: iso
    });
    state.events.push({
      id: 'demo_ev_' + uid(), semesterId: demoSemId, isDemo: true,
      title: '高等数学期中测验', type: 'exam',
      date: dateKey(addDays(curMon, 9)), start: '14:00', end: '16:00',
      place: '北区2号教学楼306', note: '闭卷，携带校园卡',
      star: true, showOnTimetable: true, createdAt: iso, updatedAt: iso
    });

    // 演示任务（每日打卡 + 累计目标 + 每周频次）
    state.tasks2 = state.tasks2 || [];
    state.tasks2.push({
      id: 'demo_tk_' + uid(), semesterId: demoSemId, isDemo: true,
      text: '算法刷题', colorKey: '#7C6EE6',
      cadence: { type: 'daily', times: 2, intervalDays: 1, weekdays: [1,2,3,4,5] },
      goal: null, showInToday: true,
      entries: [{ id: 'demo_te_' + uid(), date: todayK, day: todayK, amount: 1, at: iso }],
      createdAt: iso, updatedAt: iso
    });
    state.tasks2.push({
      id: 'demo_tk_' + uid(), semesterId: demoSemId, isDemo: true,
      text: '志愿服务时长', colorKey: '#4C8DF6',
      cadence: TASK_UNLIMITED, goal: { target: 48, unit: '小时' },
      due: dateKey(addDays(now, 18)), showInToday: true,
      entries: [{ id: 'demo_te_' + uid(), date: todayK, day: todayK, amount: 34.5, at: iso }],
      createdAt: iso, updatedAt: iso
    });
    state.tasks2.push({
      id: 'demo_tk_' + uid(), semesterId: demoSemId, isDemo: true,
      text: '英语精读', colorKey: '#22A06B',
      cadence: { type: 'weekly', times: 3, intervalDays: 1, weekdays: [1,2,3,4,5] },
      goal: null, showInToday: true,
      entries: [{ id: 'demo_te_' + uid(), date: todayK, day: todayK, amount: 1, at: iso }],
      createdAt: iso, updatedAt: iso
    });

    // 演示待办速记
    state.quickTodos = state.quickTodos || [];
    state.quickTodos.push({
      id: 'demo_qt_' + uid(), semesterId: demoSemId, isDemo: true,
      text: '去图书馆还《深入理解计算机系统》', done: false, at: iso, updatedAt: iso
    });
    state.quickTodos.push({
      id: 'demo_qt_' + uid(), semesterId: demoSemId, isDemo: true,
      text: '周五前提交实验报告', done: false, at: iso, updatedAt: iso
    });

    // 切到演示学期，仅对本条演示 override 生成作业条目（绝不扫用户真实备注）
    state.settings = state.settings || defaultSettings(demoSemId);
    state.settings.schedule = state.settings.schedule || {};
    state.settings.schedule.currentSemesterId = demoSemId;
    syncTasksFor(todayB1, todayC1, todayK, demoNote, true);
    var tArr = state.tasks || [];
    for (var ti2 = 0; ti2 < tArr.length; ti2++) {
      if (tArr[ti2] && tArr[ti2].semesterId === demoSemId) { tArr[ti2].isDemo = true; }
    }
    save(true);
    return { ok: true, semester: demoSem };
  }

  function exportPayload() {
    stampChangedSettings(state);
    var copy = deepCopy(state);
    stripLegacyCourseUndo(copy);
    stripDemoData(copy);
    copy.exportedAt = new Date().toISOString();
    copy.appVersion = APP_VERSION;
    copy.device = copy.device || {};
    if (AR.Bridge && AR.Bridge.deviceName) { copy.device.name = AR.Bridge.deviceName(); }
    if (AR.Bridge && AR.Bridge.platform) { copy.device.platform = AR.Bridge.platform(); }
    return copy;
  }

  function exportFileName() {
    var d = new Date();
    var name = (state.device && state.device.name) ? state.device.name.replace(/[\\/:*?"<>|\s]/g, '') : 'device';
    return 'Allegro-backup-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate())
      + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + '-' + name + '.json';
  }

  /**
   * 计算合并预览：新增 / 更新 / 冲突 / 删除。
   * 采用「字段级新者胜 + 冲突清单」策略。
   */
  var MERGE_TABLES = ['types', 'semesters', 'periods', 'teachers', 'locations', 'courses', 'blocks', 'overrides', 'events',
    'tasks', 'tasks2', 'longTasks', 'reminders', 'quickTodos'];
  var REF_MAP_NAME = {
    types: 'type', semesters: 'semester', teachers: 'teacher', locations: 'location',
    courses: 'course', blocks: 'block', overrides: 'override'
  };

  function labelOfRecord(rec) {
    if (!rec) { return ''; }
    if (rec.name) { return rec.name; }
    if (rec.label) { return rec.label; }
    if (rec.raw) { return rec.raw; }
    if (rec.title) { return rec.title; }
    if (rec.date) { return rec.date + (rec.start ? ' ' + rec.start : ''); }
    return rec.id || '';
  }

  /**
   * 跨设备合并的关键（v0.2.1）：两台设备各自生成过 id，同一门课 id 对不上，
   * 只按 id 合并就会「导出再导入 = 两份一模一样的课」。
   * 所以先按内容找同一条记录（学期看开学日期、老师看姓名、地点看原文、
   * 课程看课程名、时段看 课程+星期+节次+周次），找不到才算新增。
   */
  /**
   * v0.4.4：数组字段的防御性取值。
   * 导入的配置是外部数据，(rec.weeks || []).join() 在 weeks 是字符串时会直接
   * TypeError，让整份导入失败。所有「默认应该是数组」的字段都先过这一层：
   * 是数组就 join，不是数组就按字符串用（空值 → ''）。
   */
  function arrayKey(v) {
    if (Array.isArray(v)) { return v.join('.'); }
    return String(v == null ? '' : v);
  }

  function naturalKeyOf(table, rec, maps) {
    if (!rec) { return null; }
    var cid, sem, bid;
    if (table === 'types') {
      var tk = String(rec.key || rec.id || '').trim();
      if (rec.builtIn || isBuiltInTypeKey(tk)) { return 'builtin:' + tk; }
      var tl = String(rec.label == null ? '' : rec.label).trim().toLowerCase();
      return tl ? ('custom:' + tl) : (tk ? ('key:' + tk) : null);
    }
    if (table === 'semesters') {
      /**
       * v0.5.1a 修复：以前只按「开学日期」配对。
       * 空状态会自动补一个「我的学期」（开学日 = 当周周一），两台设备生成的日期不同，
       * 于是永远配不上 → 每次同步都多出一个空的「我的学期」。
       * 默认名字的学期按名字配对（两个都是「我的学期」就是同一个），
       * 用户自己起的名字仍按开学日期配对，避免把不同学期并掉。
       */
      var nm = String(rec.name == null ? '' : rec.name).trim();
      if (!nm || nm === '我的学期' || nm === '默认学期') {
        return 'default-semester';
      }
      return rec.startDate ? ('date:' + rec.startDate) : null;
    }
    if (table === 'periods') {
      sem = rec.semesterId && maps.semester ? (maps.semester[rec.semesterId] || rec.semesterId) : rec.semesterId;
      return (sem && rec.index != null) ? ('p|' + sem + '|' + rec.index) : null;
    }
    if (table === 'teachers') { return rec.name ? ('name:' + String(rec.name).trim()) : null; }
    if (table === 'locations') { return rec.raw ? ('raw:' + String(rec.raw).trim()) : null; }
    if (table === 'courses') {
      sem = rec.semesterId && maps.semester ? (maps.semester[rec.semesterId] || rec.semesterId) : rec.semesterId;
      return rec.name ? ('name:' + String(rec.name).trim() + '|' + (sem || '')) : null;
    }
    if (table === 'blocks') {
      cid = rec.courseId && maps.course ? (maps.course[rec.courseId] || rec.courseId) : rec.courseId;
      return ['b', cid, rec.weekday, rec.periodStart, rec.periodEnd,
        rec.weekMode || 'all', arrayKey(rec.weeks)].join('|');
    }
    if (table === 'overrides') {
      bid = rec.blockId && maps.block ? (maps.block[rec.blockId] || rec.blockId) : rec.blockId;
      cid = rec.courseId && maps.course ? (maps.course[rec.courseId] || rec.courseId) : rec.courseId;
      if (rec.type === 'makeup' || rec.type === 'add' || rec.type === 'move') {
        return ['o', bid || cid, rec.date, rec.type, rec.newDate || '',
          rec.newPeriodStart || '', rec.newPeriodEnd || '', rec.newStartTime || '', rec.newEndTime || ''].join('|');
      }
      return ['o', bid || cid, rec.date, rec.type].join('|');
    }
    if (table === 'events') {
      var evTypeKey = (rec.type && maps && maps.type && maps.type[rec.type]) ? maps.type[rec.type] : (rec.type || '');
      return ['e', rec.date, rec.start || '', rec.end || '', evTypeKey, rec.title || '', rec.id || ''].join('|');
    }
    // 作业条目：跨设备按「哪天的哪节课 + 文字」配对，无课手动作业附带学期避免跨学期误并
    if (table === 'tasks') {
      bid = rec.blockId && maps.block ? (maps.block[rec.blockId] || rec.blockId) : rec.blockId;
      cid = rec.courseId && maps.course ? (maps.course[rec.courseId] || rec.courseId) : rec.courseId;
      var tSem = (!bid && !cid && rec.semesterId)
        ? ((maps.semester && maps.semester[rec.semesterId]) || rec.semesterId)
        : '';
      return ['t', bid || cid || tSem || '', rec.date || '', normTaskText(rec.text)].join('|');
    }
      /* 速记：按文字配对（跨设备不会重复导入同一条） */
      if (table === 'quickTodos') {
        return ['q', normTaskText(rec.text)].join('|');
      }
      if (table === 'tasks2') {
        /**
         * v0.4.4：加 id + 完整 createdAt。
         * 以前只用「文字 + 创建日」——两台设备同一天各自建一条同名任务，
         * 导入时会被并成一条（丢一条）。带上 id 后：同一条任务靠 id 配对，
         * 独立创建的同名任务不再互相吞并；id 缺失的老记录用完整时间戳兜底。
         */
        return ['t2', String(rec.id || ''), String(rec.createdAt || ''), normTaskText(rec.text)].join('|');
      }
    return null;
  }

  /** 把外来记录里的关联 id 换成本地 id（跨设备这些 id 是不一样的） */
  function remapRecordRefs(table, rec, maps, keepId) {
    var out = {}, k;
    for (k in rec) { if (Object.prototype.hasOwnProperty.call(rec, k)) { out[k] = rec[k]; } }
    if (keepId) { out.id = keepId; }
    if (table === 'types') {
      out.id = out.id || out.key || uid();
      out.key = out.id;
      if (!out.updatedAt) { out.updatedAt = (out.builtIn || isBuiltInTypeKey(out.key)) ? BUILTIN_TYPE_EPOCH : '2020-01-01T00:00:00.000Z'; }
    }
    if (table === 'events' && out.type && maps.type && maps.type[out.type]) {
      out.type = maps.type[out.type];
    }
    if (out.semesterId && maps.semester[out.semesterId]) { out.semesterId = maps.semester[out.semesterId]; }
    if (out.courseId && maps.course[out.courseId]) { out.courseId = maps.course[out.courseId]; }
    if (out.blockId && maps.block && maps.block[out.blockId]) { out.blockId = maps.block[out.blockId]; }
    if (Array.isArray(out.teacherIds)) {
      out.teacherIds = out.teacherIds.map(function (id) { return maps.teacher[id] || id; });
    }
    if (Array.isArray(out.locationIds)) {
      out.locationIds = out.locationIds.map(function (id) { return maps.location[id] || id; });
    }
    if (Array.isArray(out.newLocationIds)) {
      out.newLocationIds = out.newLocationIds.map(function (id) { return maps.location[id] || id; });
    }
    if (Array.isArray(out.newTeacherIds)) {
      out.newTeacherIds = out.newTeacherIds.map(function (id) { return maps.teacher[id] || id; });
    }
    if (table === 'courses' && out.defaultLocationId && maps.location && maps.location[out.defaultLocationId]) {
      out.defaultLocationId = maps.location[out.defaultLocationId];
    }
    return out;
  }

  /** 本机某张表里按 id 找一条（含已软删除的） */
  function recordById(table, id) {
    var list = state[table];
    if (!Array.isArray(list)) { return null; }
    for (var i = 0; i < list.length; i++) { if (list[i] && list[i].id === id) { return list[i]; } }
    return null;
  }
  /** 本机某张表里按 id 找一条**还活着的**（不在回收站里） */
  function liveRecordById(table, id) {
    var rec = recordById(table, id);
    return (rec && !rec.deletedAt) ? rec : null;
  }

  /**
   * v0.4.4：墓碑去重（entity + id 取较晚的 deletedAt）。
   * 以前 applyMerge 是无条件 concat，同一份配置导入两次墓碑就翻倍。
   */
  function dedupeTombstones(raw) {
    var byKey = {}, order = [], out = [];
    if (!Array.isArray(raw)) { return out; }
    for (var i = 0; i < raw.length; i++) {
      var tb = raw[i];
      if (!tb || !tb.entity || !tb.id) { continue; }
      var k = tb.entity + ':' + tb.id;
      if (!byKey[k]) { byKey[k] = tb; order.push(k); }
      else if (String(tb.deletedAt || '') > String(byKey[k].deletedAt || '')) { byKey[k] = tb; }
    }
    for (var j = 0; j < order.length; j++) { out.push(byKey[order[j]]); }
    return out;
  }

  /** 把一批墓碑并进 state.tombstones：同一个 entity+id 只留 deletedAt 较晚的那条 */
  function mergeTombstones(tombs) {
    state.tombstones = (state.tombstones || []).slice();
    var idx = {};
    var i;
    for (i = 0; i < state.tombstones.length; i++) {
      var cur = state.tombstones[i];
      if (!cur || !cur.entity || !cur.id) { continue; }
      idx[cur.entity + ':' + cur.id] = i;
    }
    for (i = 0; i < tombs.length; i++) {
      var tb = tombs[i];
      if (!tb || !tb.entity || !tb.id) { continue; }
      var k = tb.entity + ':' + tb.id;
      if (idx[k] == null) {
        idx[k] = state.tombstones.length;
        state.tombstones.push(tb);
      } else if (String(tb.deletedAt || '') > String(state.tombstones[idx[k]].deletedAt || '')) {
        state.tombstones[idx[k]] = tb;
      }
    }
  }

  /** 丢掉某个 entity+id 的墓碑（本机记录更晚 → 墓碑已过期） */
  function dropTombstone(entity, id) {
    state.tombstones = (state.tombstones || []).filter(function (tb) {
      return !(tb && tb.entity === entity && tb.id === id);
    });
  }

  function copyPlain(rec) {
    var out = {}, k;
    if (!rec) { return out; }
    for (k in rec) { if (Object.prototype.hasOwnProperty.call(rec, k)) { out[k] = rec[k]; } }
    return out;
  }

  /**
   * v0.4.4：tasks2.entries 内嵌数组取并集（按 entry.id，同 id 用 stampOf 新者）。
   * 以前整条记录覆盖更新，会把对面没有的打卡记录一起抹掉。
   * 「带 deletedAt 的按删除处理」：软删除的 entry 仍留在并集里（只是标记删除），
   * 这样两边对同一笔的删除/恢复也能靠时间戳分胜负。
   */
  /**
   * 打卡记录的时间戳。
   *
   * v0.4.7 修复：条目以前既没有 updatedAt 也没有 createdAt，只有 at（打卡时刻），
   * 于是 stampOf() 恒为空串，合并时比较永远为假 —— 结果是**条目永远本机优先**，
   * 「删除一笔 / 撤销一笔」在另一台设备上完全同步不过去。
   * 现在用条目自己的 updatedAt，退一步用 at。
   */
  /**
   * 返回一个**严格大于** prevIso 的时间戳。
   * 用途：删除→撤销可能落在同一毫秒，打平后平局规则会偏向「删除」，撤销就输了。
   * 硬保证新时间戳更大，撤销一定赢。
   */
  /**
   * v0.5.1a：清掉「多出来的空默认学期」。
   *
   * 只有同时满足才删（宁可少删，不能误删用户的数据）：
   *   · 名字是默认的（空 / 我的学期 / 默认学期）
   *   · 没有任何课程挂在这个学期下
   *   · 不是当前选中的学期
   *   · 本机还有别的学期（至少留一个）
   * 删除走软删除 + 墓碑，这样另一台设备同步时也会跟着删掉，不会又被同步回来。
   * @returns {number} 删掉几个
   */
  /**
   * 清理异常的「内置日程类型重复副本」并写墓碑同步到其余设备（幂等）。
   * 老端升级前后同步可能因 updatedAt 撞车把 4 个内置类型额外克隆出一份带随机 id 的 builtIn 副本；
   * 这里会将其较新的配色/名称合回规范槽位、迁移引用了副本 id 的日程，并软删除副本。
   */
  function pruneDuplicateBuiltInTypes(target) {
    var st = target || state;
    if (!st || !Array.isArray(st.types)) { return 0; }
    normalizeBuiltInTypes(st.types);
    stripBuiltInTypeTombstones(st);
    var canonByKey = {};
    var i;
    for (i = 0; i < st.types.length; i++) {
      var cur = st.types[i];
      if (!cur || isDeleted(cur)) { continue; }
      if (isCanonicalBuiltInRec(cur)) { canonByKey[cur.key] = cur; }
    }
    var removed = 0;
    var nowIso = new Date().toISOString();
    for (i = 0; i < st.types.length; i++) {
      var t = st.types[i];
      if (!t || isDeleted(t)) { continue; }
      if (isCanonicalBuiltInRec(t)) { continue; }
      var isErrBuiltIn = !!(t.builtIn || isBuiltInTypeKey(t.key) || (t._conflict && isBuiltInTypeKey(t._conflict.originId)));
      if (!isErrBuiltIn) { continue; }
      var slot = matchBuiltInSlot(t) || 'other';
      var canon = canonByKey[slot];
      if (canon) {
        var defB = builtInDefByKey(slot);
        var canonOldHex = isBuiltInHexOld(slot, canon.hex);
        var dupNewScheme = !!(defB && String(t.hex || '').toUpperCase() === String(defB.hex || '').toUpperCase());
        var dupNewer = String(stampOf(t)) > String(stampOf(canon));
        if (dupNewer || (canonOldHex && (dupNewScheme || !isBuiltInHexOld(slot, t.hex)))) {
          if (t.label) { canon.label = t.label; }
          if (t.hex) { canon.hex = t.hex; }
          canon.mark = t.mark || (canon.label ? canon.label.charAt(0) : canon.mark);
          canon.updatedAt = dupNewer ? t.updatedAt : stampAfter(canon.updatedAt);
        } else if (canonOldHex && defB) {
          canon.hex = defB.hex;
          canon.updatedAt = stampAfter(canon.updatedAt);
        }
      }
      var dupId = t.id || t.key;
      if (dupId && Array.isArray(st.events)) {
        for (var ei = 0; ei < st.events.length; ei++) {
          var ev = st.events[ei];
          if (ev && ev.type === dupId) {
            ev.type = slot;
            ev.updatedAt = stampAfter(ev.updatedAt);
          }
        }
      }
      if (st === state) {
        softDelete('types', t);
      } else {
        t.deletedAt = nowIso;
        t.updatedAt = nowIso;
        st.tombstones = st.tombstones || [];
        var hasTomb = false;
        for (var ti = 0; ti < st.tombstones.length; ti++) {
          if (st.tombstones[ti] && st.tombstones[ti].entity === 'types' && st.tombstones[ti].id === t.id) {
            hasTomb = true; break;
          }
        }
        if (!hasTomb && t.id) {
          st.tombstones.push({ id: t.id, entity: 'types', deletedAt: nowIso });
        }
      }
      removed++;
    }
    return removed;
  }

  function sameTypeContent(a, b) {
    if (!a || !b) { return false; }
    return String(a.label || '') === String(b.label || '')
      && String(a.hex || '').toUpperCase() === String(b.hex || '').toUpperCase()
      && String(a.mark || '') === String(b.mark || '')
      && !!a.builtIn === !!b.builtIn
      && String(a.deletedAt || '') === String(b.deletedAt || '');
  }

  function pruneEmptySemesters(target) {
    var st = target || state;
    if (!st) { return 0; }
    var list = st.semesters || [];
    var live = [];
    var i;
    for (i = 0; i < list.length; i++) { if (list[i] && !isDeleted(list[i])) { live.push(list[i]); } }
    if (live.length <= 1) { return 0; }
    var curId = (st.settings && st.settings.schedule && st.settings.schedule.currentSemesterId) || '';
    var used = {};
    var courses = st.courses || [];
    for (i = 0; i < courses.length; i++) {
      var c = courses[i];
      if (!c || isDeleted(c)) { continue; }
      if (c.semesterId) { used[c.semesterId] = 1; }
    }
    var refTables = ['tasks', 'tasks2', 'quickTodos', 'events'];
    for (var rt = 0; rt < refTables.length; rt++) {
      var arrR = st[refTables[rt]] || [];
      for (i = 0; i < arrR.length; i++) {
        var rr = arrR[i];
        if (!rr || isDeleted(rr)) { continue; }
        if (rr.semesterId) { used[rr.semesterId] = 1; }
      }
    }
    for (i = 0; i < live.length; i++) {
      var sCheck = live[i];
      if (!sCheck || !sCheck.id) { continue; }
      if (Array.isArray(sCheck.holidays) && sCheck.holidays.length) { used[sCheck.id] = 1; }
      if (Array.isArray(sCheck.keyDates)) {
        for (var kdi = 0; kdi < sCheck.keyDates.length; kdi++) {
          if (sCheck.keyDates[kdi] && !isDeleted(sCheck.keyDates[kdi])) { used[sCheck.id] = 1; break; }
        }
      }
    }
    var removed = 0;
    var nowIso = new Date().toISOString();
    for (i = 0; i < live.length; i++) {
      var sem = live[i];
      if (!sem || !sem.id) { continue; }
      if (sem.id === curId) { continue; }
      if (used[sem.id]) { continue; }
      var nm = String(sem.name == null ? '' : sem.name).trim();
      if (nm && nm !== '我的学期' && nm !== '默认学期') { continue; }
      if (live.length - removed <= 1) { break; }
      if (st === state) {
        softDelete('semesters', sem);
      } else {
        sem.deletedAt = nowIso;
        sem.updatedAt = nowIso;
        st.tombstones = st.tombstones || [];
        var hasTomb = false;
        for (var ti = 0; ti < st.tombstones.length; ti++) {
          if (st.tombstones[ti] && st.tombstones[ti].entity === 'semesters' && st.tombstones[ti].id === sem.id) {
            hasTomb = true;
            break;
          }
        }
        if (!hasTomb) {
          st.tombstones.push({ id: sem.id, entity: 'semesters', deletedAt: nowIso });
        }
      }
      removed++;
    }
    return removed;
  }

  function stampAfter(prevIso) {
    var prev = prevIso ? Date.parse(prevIso) : 0;
    var now = Date.now();
    var ms = (isFinite(prev) && prev >= now) ? prev + 1 : now;
    return new Date(ms).toISOString();
  }

  function entryStamp(e) {
    if (!e) { return ''; }
    return String(e.updatedAt || e.at || '');
  }

  function mergeTaskEntries(localEntries, incomingEntries) {
    var out = [], byId = {}, i, e;
    var les = Array.isArray(localEntries) ? localEntries : [];
    var ies = Array.isArray(incomingEntries) ? incomingEntries : [];
    for (i = 0; i < les.length; i++) {
      e = les[i];
      if (!e) { continue; }
      if (e.id) { byId[e.id] = out.length; }
      out.push(e);
    }
    for (i = 0; i < ies.length; i++) {
      e = ies[i];
      if (!e) { continue; }
      if (!e.id) { out.push(deepCopy(e)); continue; }      // 没有 id 的旧记录：都保留
      var at = byId[e.id];
      if (at == null) {
        byId[e.id] = out.length;
        out.push(deepCopy(e));
      } else if (entryStamp(e) > entryStamp(out[at])) {
        out[at] = deepCopy(e);                             // 同 id 新者胜（含删除标记）
      } else if (entryStamp(e) === entryStamp(out[at]) && e.deletedAt && !out[at].deletedAt) {
        /* 时间戳打平时（老数据没有 updatedAt）：让删除这一侧胜出，
           否则删掉的记录会被对方的活记录一直复活。
           撤销会先更新 updatedAt，所以正常的「撤销」仍然赢。 */
        out[at] = deepCopy(e);
      }
    }
    // 合并后按打卡时间升序排列，避免 todoUndoLast / 按天撤销因数组乱序误删历史记录
    out.sort(function (a, b) {
      var sa = String((a && (a.at || a.updatedAt)) || '');
      var sb = String((b && (b.at || b.updatedAt)) || '');
      if (sa !== sb) { return sa < sb ? -1 : 1; }
      return String((a && a.id) || '') < String((b && b.id) || '') ? -1 : 1;
    });
    return out;
  }

  /** 合并一条统一任务：记录级 LWW，entries 永远取并集 */
  function mergeTodoRecord(local, incoming, preferIncoming) {
    var winner = (preferIncoming || stampOf(incoming) > stampOf(local)) ? incoming : local;
    var out = copyPlain(winner);
    out.entries = mergeTaskEntries(local && local.entries, incoming && incoming.entries);
    return out;
  }

  /** 整条记录的签名（不含 id）：判断"这份内容是不是已经作为副本存在了" */
  function recordSignature(rec) {
    var out = {}, k;
    if (!rec) { return ''; }
    for (k in rec) {
      if (!Object.prototype.hasOwnProperty.call(rec, k)) { continue; }
      if (k === 'id' || k === '_conflict') { continue; }
      out[k] = rec[k];
    }
    return JSON.stringify(out);
  }

  /**
   * 统一任务的「记录级字段」签名（不含 id / entries / _conflict）：
   * 冲突判断只看记录级元数据 —— 打卡记录本身永远走并集，不算冲突。
   */
  function todoMetaSignature(rec, maps) {
    var out = {}, k;
    if (!rec) { return ''; }
    for (k in rec) {
      if (!Object.prototype.hasOwnProperty.call(rec, k)) { continue; }
      if (k === 'id' || k === 'entries' || k === '_conflict') { continue; }
      if (k === 'semesterId' && maps && maps.semester && rec[k] && maps.semester[rec[k]]) {
        out[k] = maps.semester[rec[k]];
      } else {
        out[k] = rec[k];
      }
    }
    return JSON.stringify(out);
  }

  /**
   * v0.4.4：同一 id、时间戳相同、内容不同 → 真冲突。
   * 本机保留，对方以新 id 追加为副本。只认「本机确实有同一个 id」的记录；
   * 按内容键配上的老记录（另一台设备的 id 不同）不做副本，避免无时间戳的老数据翻倍。
   */
  function appendConflictCopy(table, rec, maps, originId) {
    var draft = remapRecordRefs(table, rec, maps, null);   // 先按本地 id 重映射
    if (table === 'types' && (draft.builtIn || isBuiltInTypeKey(draft.key || draft.id))) {
      return false;
    }
    // tasks2 打卡记录已通过 mergeTaskEntries 并入原任务，冲突副本不复制历史 entries 以免统计翻倍
    if (table === 'tasks2' && Array.isArray(draft.entries)) { draft.entries = []; }
    var sig = recordSignature(draft);
    var list = state[table] || [];
    for (var i = 0; i < list.length; i++) {
      // 副本已经被追加过（重复导入同一份文件）→ 不再加第二份
      if (list[i] && list[i].id !== draft.id && recordSignature(list[i]) === sig) { return false; }
    }
    draft.id = uid();
    if (table === 'types') {
      draft.key = draft.id;
      draft.builtIn = false;
      draft.custom = true;
    }
    draft._conflict = {
      originId: originId || (rec && (rec.id || rec.key)) || '',
      at: new Date().toISOString(),
      table: table
    };
    state[table].push(draft);
    return true;
  }

  function planTombstones(incoming, plan) {
    var raw = (incoming && Array.isArray(incoming.tombstones)) ? incoming.tombstones : [];
    var tombs = dedupeTombstones(raw);
    for (var i = 0; i < tombs.length; i++) {
      var tb = tombs[i];
      if (tb && tb.entity === 'types' && isBuiltInTypeKey(tb.id)) { plan.tombstonesDropped++; continue; }
      var live = liveRecordById(tb.entity, tb.id);
      // 本机记录更晚 → 保留本机、丢弃墓碑（不再"无条件删除"）
      if (live && String(stampOf(live)) > String(tb.deletedAt || '')) { plan.tombstonesDropped++; continue; }
      // 已经软删除的不算"还会删掉本机数据"，但墓碑仍要合并（防旧存档复活）
      if (live) { plan.tombstones.push(tb); }
    }
  }

  /** 先算「要新增什么、要更新什么」，预览和真正合并共用同一份逻辑 */
  function planMerge(incoming, options) {
    options = options || {};
    var prefer = !!options.preferIncoming;
    var conflictPolicy = (options && options.conflictPolicy)
      || (state.settings && state.settings.sync && state.settings.sync.conflictPolicy)
      || 'keepBoth';
    if (!{ keepBoth: 1, preferLocal: 1, preferRemote: 1 }[conflictPolicy]) { conflictPolicy = 'keepBoth'; }
    var plan = {
      additions: [], updates: [], unknown: [], matched: 0,
      conflicts: [], tombstones: [], tombstonesDropped: 0,
      dropLocalTombstones: []
    };
    planTombstones(incoming, plan);
    var localTomb = {};
    var lts = state.tombstones || [];
    for (var ltIdx = 0; ltIdx < lts.length; ltIdx++) {
      var ltb = lts[ltIdx];
      if (!ltb || !ltb.entity || !ltb.id) { continue; }
      var ltk = ltb.entity + ':' + ltb.id;
      var ltd = String(ltb.deletedAt || '');
      if (!localTomb[ltk] || ltd > localTomb[ltk]) { localTomb[ltk] = ltd; }
    }
    if (typeof incoming.schemaVersion === 'number' && incoming.schemaVersion > SCHEMA_VERSION) {
      plan.unknown.push('文件版本 ' + incoming.schemaVersion + ' 高于当前 App 支持的 ' + SCHEMA_VERSION + '，可能有字段被忽略');
    }
    var maps = plan.maps = { type: {}, semester: {}, teacher: {}, location: {}, course: {}, block: {}, override: {} };
    for (var t = 0; t < MERGE_TABLES.length; t++) {
      var table = MERGE_TABLES[t];
      var mine = state[table] || [];
      var theirs = incoming[table] || [];
      var byId = {}, byKey = {}, i;
      for (i = 0; i < mine.length; i++) {
        if (table === 'types' && mine[i]) {
          if (!mine[i].id && mine[i].key) { mine[i].id = mine[i].key; }
          if (!mine[i].key && mine[i].id) { mine[i].key = mine[i].id; }
        }
        byId[mine[i].id] = mine[i];
        var mk = naturalKeyOf(table, mine[i], maps);
        if (mk && !byKey[mk] && !(table === 'quickTodos' && isDeleted(mine[i]))) { byKey[mk] = mine[i]; }
      }
      var mapName = REF_MAP_NAME[table];
      for (i = 0; i < theirs.length; i++) {
        var rec = theirs[i];
        if (!rec) { continue; }
        if (table === 'types') {
          rec = copyPlain(rec);
          rec.id = rec.id || rec.key || '';
          rec.key = rec.key || rec.id || '';
        }
        var hadExplicitId = !!rec.id;
        if (!rec.id) {
          // 老配置 / 手拼配置里可能没有 id：先按内容键配对；配不上再用新 id 当新增
          rec = copyPlain(rec);
          rec.id = uid();
          if (table === 'types') { rec.key = rec.id; }
        }
        var key = naturalKeyOf(table, rec, maps);
        var local = byId[rec.id];                              // ① 优先按记录 id 配对
        var keyMatch = (!local && key && byKey[key]) ? byKey[key] : null;
        // 速记：远端已软删除的旧记录（不同 id）禁止跨 id 覆盖本地新建的同名活速记
        if (table === 'quickTodos' && keyMatch && rec.deletedAt && !keyMatch.deletedAt) {
          keyMatch = null;
        }
        var target = local || keyMatch;  // ② 退回内容键
        if (!target) {
          if (table === 'types' && rec.deletedAt && (rec.builtIn || isBuiltInTypeKey(rec.key || rec.id))) { continue; }
          var ltDel = hadExplicitId ? localTomb[table + ':' + rec.id] : '';
          if (ltDel) {
            if (!prefer && !rec.deletedAt && ltDel >= String(stampOf(rec))) { continue; }
            if (!prefer && rec.deletedAt) { continue; }
            if (!rec.deletedAt) { plan.dropLocalTombstones.push({ entity: table, id: rec.id }); }
          }
          if (mapName) { maps[mapName][rec.id] = rec.id; }
          if (key) { byKey[key] = rec; }
          plan.additions.push({ table: table, rec: rec });
          continue;
        }
        if (mapName) { maps[mapName][rec.id] = target.id; }
        if (!local) { plan.matched++; }
        var ls = stampOf(target), rs = stampOf(rec);
        var diff = JSON.stringify(rec) !== JSON.stringify(target);
        if (table === 'types' && (target.builtIn || isBuiltInTypeKey(target.id || target.key))) {
          var canonSlot = String(target.key || target.id || '');
          if (rec && rec.deletedAt) {
            if (rec.id !== canonSlot) { continue; }
            rec = copyPlain(rec);
            delete rec.deletedAt;
          }
          if (target.deletedAt) {
            delete target.deletedAt;
            plan.dropLocalTombstones.push({ entity: table, id: target.id });
          }
          if (rec && !rec.builtIn) {
            rec = copyPlain(rec);
            rec.id = canonSlot; rec.key = canonSlot; rec.builtIn = true;
          }
          if (sameTypeContent(target, rec)) { continue; }
          if (prefer || rs > ls) {
            plan.updates.push({ table: table, id: target.id, rec: rec });
          } else if (rs === ls) {
            var localOldHex = isBuiltInHexOld(canonSlot, target.hex);
            var defSlot = builtInDefByKey(canonSlot);
            var remoteNewScheme = !!(defSlot && rec && String(rec.hex || '').toUpperCase() === String(defSlot.hex || '').toUpperCase());
            if ((localOldHex && remoteNewScheme) || conflictPolicy === 'preferRemote') {
              plan.updates.push({ table: table, id: target.id, rec: rec });
            }
          }
          continue;
        }
        if (table === 'tasks2') {
          // 同一 id、同一时刻、记录级字段不同 → 按冲突策略处理；entries 本身走并集
          var todoMetaDiff = (!prefer && local && rs && rs === ls && !target.deletedAt && !rec.deletedAt &&
              todoMetaSignature(rec, maps) !== todoMetaSignature(target, maps));
          if (todoMetaDiff && conflictPolicy === 'keepBoth') {
            plan.conflicts.push({ table: table, id: target.id, rec: rec });
            continue;
          }
          // 时间更晚的一方决定记录级字段；entries 永远并集（即使对方更旧）
          if (target.deletedAt && !rec.deletedAt && !prefer && String(target.deletedAt) >= rs) { continue; }
          var mergedTodo = mergeTodoRecord(target, rec, prefer || (todoMetaDiff && conflictPolicy === 'preferRemote'));
          if (JSON.stringify(mergedTodo) !== JSON.stringify(target)) {
            if (target.deletedAt && !mergedTodo.deletedAt) {
              plan.dropLocalTombstones.push({ entity: table, id: target.id });
            }
            plan.updates.push({ table: table, id: target.id, rec: mergedTodo });
          }
          continue;
        }
        if (!diff) { continue; }                               // 内容相同：无视时间，什么都不做
        if (prefer || rs > ls) {
          // 本机在回收站里、对方只是旧副本 → 不要让旧副本把它复活
          if (!prefer && target.deletedAt && !rec.deletedAt && String(target.deletedAt) >= rs) { continue; }
          if (target.deletedAt && !rec.deletedAt) {
            plan.dropLocalTombstones.push({ entity: table, id: target.id });
          }
          plan.updates.push({ table: table, id: target.id, rec: rec });
        } else if (rs && rs === ls && local && !target.deletedAt && !rec.deletedAt) {
          if (conflictPolicy === 'preferRemote') {
            plan.updates.push({ table: table, id: target.id, rec: rec });
          } else if (conflictPolicy === 'keepBoth') {
            plan.conflicts.push({ table: table, id: target.id, rec: rec });   // 时间相同内容不同：真冲突
          }
        }
        // 本机更晚 / 时间相同但没有本机同 id 记录 → 保留本机
      }
    }
    collectNewTemplates(incoming, plan);
    return plan;
  }

  /** 提示词模板：按 id 去重，本地没见过的才加进来 */
  function collectNewTemplates(incoming, plan) {
    var theirs = incoming.promptTemplates;
    if (!Array.isArray(theirs) || !theirs.length) { return; }
    for (var i = 0; i < theirs.length; i++) {
      var rec = theirs[i];
      if (!rec || !rec.id) { continue; }
      var found = false;
      for (var j = 0; j < (state.promptTemplates || []).length; j++) {
        if (state.promptTemplates[j].id === rec.id) { found = true; break; }
      }
      if (!found) { plan.additions.push({ table: 'promptTemplates', rec: rec }); }
    }
  }

  function previewMerge(incoming) {
    if (!incoming || incoming.kind !== 'abbeyroad.sync') {
      throw new Error('文件不是 Allegro 同步文件（缺少 kind=abbeyroad.sync）');
    }
    var plan = planMerge(incoming);
    var report = {
      added: 0, updated: 0, conflicts: 0, removed: 0,
      tombstonesDropped: plan.tombstonesDropped || 0,
      unknown: plan.unknown, details: [], matched: plan.matched
    };
    var i;
    for (i = 0; i < plan.additions.length; i++) {
      if (plan.additions[i].table === 'promptTemplates') { continue; }
      report.added++;
      if (report.details.length < 40) {
        report.details.push({
          table: plan.additions[i].table, id: plan.additions[i].rec.id,
          action: 'add', label: labelOfRecord(plan.additions[i].rec)
        });
      }
    }
    for (i = 0; i < plan.updates.length; i++) {
      report.updated++;
      if (report.details.length < 40) {
        report.details.push({
          table: plan.updates[i].table, id: plan.updates[i].id,
          action: 'update', label: labelOfRecord(plan.updates[i].rec)
        });
      }
    }
    for (i = 0; i < plan.conflicts.length; i++) {
      report.conflicts++;
      if (report.details.length < 40) {
        report.details.push({
          table: plan.conflicts[i].table, id: plan.conflicts[i].id,
          action: 'conflict', label: labelOfRecord(plan.conflicts[i].rec)
        });
      }
    }
    for (i = 0; i < plan.tombstones.length; i++) { report.removed++; }
    return report;
  }

  /** 应用合并（在预览后调用） */
  function applyMerge(incoming, options) {
    options = options || {};
    var plan = planMerge(incoming, options);
    var i, j;
    for (i = 0; i < plan.additions.length; i++) {
      var add = plan.additions[i];
      if (!Array.isArray(state[add.table])) { state[add.table] = []; }
      state[add.table].push(remapRecordRefs(add.table, add.rec, plan.maps, null));
    }
    for (i = 0; i < plan.updates.length; i++) {
      var up = plan.updates[i];
      var list = state[up.table] || [];
      for (j = 0; j < list.length; j++) {
        if (list[j].id === up.id) {
          list[j] = remapRecordRefs(up.table, up.rec, plan.maps, up.id);
          break;
        }
      }
    }
    /**
     * v0.4.4 冲突：同 id、同时间戳、内容不同 → 本机保留，对方以新 id 追加为副本。
     * 这样两边同时改同一条记录不会丢任何一方的改动（副本在列表里可见、可删）。
     */
    for (i = 0; i < plan.conflicts.length; i++) {
      appendConflictCopy(plan.conflicts[i].table, plan.conflicts[i].rec, plan.maps, plan.conflicts[i].id);
    }
    if (options.preferIncoming) {
      // 「以对方为准」：同一条记录（含按内容匹配上的）全部用对方的字段覆盖
      for (i = 0; i < MERGE_TABLES.length; i++) {
        var table = MERGE_TABLES[i];
        var theirs = incoming[table];
        if (!Array.isArray(theirs)) { continue; }
        var mapName = REF_MAP_NAME[table];
        for (j = 0; j < theirs.length; j++) {
          var rec = theirs[j];
          if (!rec) { continue; }
          var recId = rec.id || (table === 'types' ? rec.key : '');
          if (!recId) { continue; }
          var mappedId = (mapName && plan.maps[mapName] && plan.maps[mapName][recId]) || recId;
          for (var m = 0; m < (state[table] || []).length; m++) {
            if (state[table][m].id === mappedId) {
              if (table === 'types' && rec.deletedAt && (state[table][m].builtIn || isBuiltInTypeKey(state[table][m].id || state[table][m].key))) {
                break;
              }
              var next = remapRecordRefs(table, rec, plan.maps, mappedId);
              /**
               * v0.4.4：tasks2 的 entries 即使「以对方为准」也仍然取并集 ——
               * 否则选了「以对方为准」又会把本机独有的打卡记录整份抹掉。
               */
              if (table === 'tasks2') {
                next.entries = mergeTaskEntries(state[table][m].entries, rec.entries);
              }
              state[table][m] = next;
              if (!next.deletedAt) { dropTombstone(table, mappedId); }
              break;
            }
          }
        }
      }
    }
    /**
     * 设置：把"个性化设置"整份带过来（v0.4.1a）。
     *
     * 老逻辑是「只填空缺」（target[f] === undefined 才写）。但 defaultSettings()
     * 一开始就把每个字段都填满了，所以 `undefined` 几乎不成立 —— 结果**导入方的
     * 个性化设置永远进不来**，跨设备"换台手机接着用"时主题/布局/课表偏好全丢。
     *
     * 现在的规则（兼顾老版本配置）：
     *   · 逐个命名空间独立处理：incoming 里**没有**这个命名空间 → 完全不动本机
     *     （老版本配置里没有 widgets / nextAlert 这些，自然不会误清）；
     *   · incoming 里**有**这个命名空间 → 按字段覆盖（数组、子对象整体替换），
     *     它没写的字段保留本机值，不会被 undefined 冲掉；
     *   · 设备相关的 device / onboardingCompletedAt / update 不在清单里，永不导入。
     */
  function shouldTakeSetting(prefer, localTs, remoteTs, lastSyncAt) {
    if (prefer) { return true; }
    if (remoteTs > 0 || localTs > 0) {
      if (remoteTs > 0 && remoteTs >= localTs) { return true; }
      if (remoteTs === 0 && lastSyncAt > 0 && localTs <= lastSyncAt) { return true; }
      return false;
    }
    return true;
  }

    if (incoming.settings && options.mergeSettings !== false) {
      var sPrefer = !!options.preferIncoming;
      var sLastSyncAt = Number(options.lastSyncAt) || 0;
      if (!state.settingsMeta || typeof state.settingsMeta !== 'object' || Array.isArray(state.settingsMeta)) {
        state.settingsMeta = {};
      }
      var incMeta = (incoming.settingsMeta && typeof incoming.settingsMeta === 'object' && !Array.isArray(incoming.settingsMeta))
        ? incoming.settingsMeta
        : {};
      var lMeta = state.settingsMeta;
      for (var s = 0; s < PERSONALIZE_KEYS.length; s++) {
        var kk = PERSONALIZE_KEYS[s];
        var inc = incoming.settings[kk];
        if (inc === undefined || inc === null) { continue; }
        if (typeof inc !== 'object' || Array.isArray(inc)) {
          var ltsS = Number(lMeta[kk]) || 0;
          var rtsS = Number(incMeta[kk]) || 0;
          if (shouldTakeSetting(sPrefer, ltsS, rtsS, sLastSyncAt)) {
            state.settings[kk] = Array.isArray(inc) ? deepCopy(inc) : inc;
            if (rtsS > 0) { lMeta[kk] = rtsS; } else if (sPrefer) { delete lMeta[kk]; }
          }
          continue;
        }
        var target = state.settings[kk];
        if (!target || typeof target !== 'object' || Array.isArray(target)) {
          var nsHasNewer = false;
          for (var nf in inc) {
            if (!Object.prototype.hasOwnProperty.call(inc, nf) || inc[nf] === undefined) { continue; }
            var nmk = kk + '.' + nf;
            if (shouldTakeSetting(sPrefer, Number(lMeta[nmk]) || 0, Number(incMeta[nmk]) || 0, sLastSyncAt)) {
              nsHasNewer = true;
              if ((Number(incMeta[nmk]) || 0) > 0) { lMeta[nmk] = Number(incMeta[nmk]); }
            }
          }
          if (nsHasNewer || sPrefer) {
            state.settings[kk] = deepCopy(inc);
          }
          continue;
        }
        for (var f in inc) {
          if (!Object.prototype.hasOwnProperty.call(inc, f)) { continue; }
          if (inc[f] === undefined) { continue; }
          var mk = kk + '.' + f;
          var lts = Number(lMeta[mk]) || 0;
          var rts = Number(incMeta[mk]) || 0;
          if (isDeepSettingObj(kk, f) && inc[f] && typeof inc[f] === 'object' && !Array.isArray(inc[f])) {
            if (!target[f] || typeof target[f] !== 'object' || Array.isArray(target[f])) { target[f] = {}; }
            for (var sf in inc[f]) {
              if (!Object.prototype.hasOwnProperty.call(inc[f], sf) || inc[f][sf] === undefined) { continue; }
              var mk3 = mk + '.' + sf;
              var lts3 = Number(lMeta[mk3]) || lts;
              var rts3 = Number(incMeta[mk3]) || rts;
              if (!shouldTakeSetting(sPrefer, lts3, rts3, sLastSyncAt)) { continue; }
              target[f][sf] = deepCopy(inc[f][sf]);
              if (rts3 > 0) { lMeta[mk3] = rts3; } else if (sPrefer) { delete lMeta[mk3]; }
            }
            continue;
          }
          if (kk === 'notifications' && f === 'overrides'
            && target[f] && typeof target[f] === 'object'
            && inc[f] && typeof inc[f] === 'object') {
            var takeOver = shouldTakeSetting(sPrefer, lts, rts, sLastSyncAt);
            var subKeys = ['courses', 'tasks', 'taskDates', 'eventTypes', 'events'];
            for (var sk = 0; sk < subKeys.length; sk++) {
              var subK = subKeys[sk];
              var incMap = inc[f][subK];
              if (!incMap || typeof incMap !== 'object') { continue; }
              if (!target[f][subK] || typeof target[f][subK] !== 'object') { target[f][subK] = {}; }
              for (var ok2 in incMap) {
                if (!Object.prototype.hasOwnProperty.call(incMap, ok2)) { continue; }
                if (takeOver || !Object.prototype.hasOwnProperty.call(target[f][subK], ok2)) {
                  target[f][subK][ok2] = deepCopy(incMap[ok2]);
                }
              }
            }
            if (rts > 0 && rts >= lts) { lMeta[mk] = rts; } else if (sPrefer) { delete lMeta[mk]; }
            continue;
          }
          if (!shouldTakeSetting(sPrefer, lts, rts, sLastSyncAt)) { continue; }
          target[f] = deepCopy(inc[f]);      // 数组 / 子对象整体替换，不逐项纠结
          if (rts > 0) { lMeta[mk] = rts; } else if (sPrefer) { delete lMeta[mk]; }
        }
      }
      // 「当前学期」只做纠偏：对方没有可用的学期时不要动本机；同时按 maps.semester 重映射防止残留远端 ID
      if (!state.settings.schedule) { state.settings.schedule = {}; }
      if (!state.settings.schedule.currentSemesterId) {
        delete state.settings.schedule.currentSemesterId;
      } else if (plan.maps && plan.maps.semester && plan.maps.semester[state.settings.schedule.currentSemesterId]) {
        state.settings.schedule.currentSemesterId = plan.maps.semester[state.settings.schedule.currentSemesterId];
      }
      captureSettingsSnap(state);
    }
    if (Array.isArray(plan.dropLocalTombstones)) {
      for (i = 0; i < plan.dropLocalTombstones.length; i++) {
        var dt = plan.dropLocalTombstones[i];
        dropTombstone(dt.entity, dt.id);
      }
    }
    /**
     * v0.4.4：墓碑按 entity+id 去重（较晚的 deletedAt 胜），不再无条件 concat。
     *   · tomb.deletedAt 比本机记录时间晚（含相同）→ 本机软删除；
     *   · 本机记录更晚 → 保留本机，并丢掉这条过期墓碑；
     *   · 本机没有这条记录 → 墓碑照样合并，避免旧存档把它复活。
     */
    if (Array.isArray(incoming.tombstones)) {
      var tombs = dedupeTombstones(incoming.tombstones);
      var keepTombs = [];
      for (var t = 0; t < tombs.length; t++) {
        var tb = tombs[t];
        if (tb && tb.entity === 'types' && isBuiltInTypeKey(tb.id)) {
          dropTombstone(tb.entity, tb.id);
          continue;
        }
        var live = liveRecordById(tb.entity, tb.id);
        if (live && String(stampOf(live)) > String(tb.deletedAt || '')) {
          dropTombstone(tb.entity, tb.id);   // 过期墓碑：丢掉，别在下一步又并回来
          continue;
        }
        keepTombs.push(tb);
        if (live) { applyTombstone(tb); }
      }
      mergeTombstones(keepTombs);
    }
    // 对方的课表用到第 13 节甚至更晚：直接把节次表补齐，别让这些课「没有时间」
    syncPeriodsToUsage();
    // 合并完把「当前学期」纠偏：清空后再导入别人的配置时，别让界面继续空着
    var prefer = null;
    if (incoming.settings && incoming.settings.schedule) {
      prefer = incoming.settings.schedule.currentSemesterId || null;
      if (prefer && plan.maps && plan.maps.semester && plan.maps.semester[prefer]) {
        prefer = plan.maps.semester[prefer];
      }
    }
    ensureCurrentSemesterHasData(prefer);
    /* v0.5.1：合并可能给记录换 id（冲突副本），个性化通知的 key 要跟着搬，并清掉孤儿 */
    try {
      if (plan.maps && plan.maps.course) { remapCourseOverrides(plan.maps.course); }
      pruneEmptySemesters();   // v0.5.1a：合并可能带进空学期
      pruneDuplicateBuiltInTypes();
      cleanOrphanOverrides();
    } catch (e) { }
    save(true);
    return state;
  }

  function applyTombstone(tomb) {
    if (!tomb || !tomb.entity || !tomb.id) { return; }
    if (tomb.entity === 'types' && isBuiltInTypeKey(tomb.id)) { return; }
    var list = state[tomb.entity];
    if (!Array.isArray(list)) { return; }
    /* v0.4.1：对方删掉的东西也在本机「软删除」——进回收站、可恢复，
       而不是直接从本机抹掉（否则两台设备的回收站内容不一致）。
       v0.4.4：墓碑不再无视时间 —— 只有墓碑时间 >= 本机记录时间才删；
       本机改得更晚就保留本机（过期墓碑在 applyMerge 里会被丢掉）。 */
    var when = String(tomb.deletedAt || new Date().toISOString());
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === tomb.id && !list[i].deletedAt) {
        if (String(stampOf(list[i])) > when) { continue; }
        list[i].deletedAt = when;
        list[i].updatedAt = when;
      }
    }
  }

  function markDeleted(entity, id) {
    state.tombstones = state.tombstones || [];
    for (var i = 0; i < state.tombstones.length; i++) {
      if (state.tombstones[i].entity === entity && state.tombstones[i].id === id) { return; }
    }
    state.tombstones.push({ id: id, entity: entity, deletedAt: new Date().toISOString() });
  }

  /* ══════════════════════════════════════════════════════════════
     v0.4.1 软删除 + 回收站

     删除不再把记录从数组里拿掉，而是打一个 deletedAt 标记：
       · 读的地方一律过滤（界面看不到）；
       · 墓碑照旧记（导入 / 合并时不会被旧存档复活）；
       · 「设置 → 数据与同步 → 回收站」能原样恢复，还有 5 秒撤销兜底。
     ══════════════════════════════════════════════════════════════ */

  function isDeleted(rec) { return !!(rec && rec.deletedAt); }

  function liveOnly(list) {
    var out = [];
    if (!list || !list.length) { return out; }
    for (var i = 0; i < list.length; i++) { if (!isDeleted(list[i])) { out.push(list[i]); } }
    return out;
  }

  /**
   * 记录的新鲜度（v0.4.4 合并用）：updatedAt → createdAt → ''。
   * 都存成 ISO 字符串，所以直接字符串比较就是时间比较（不用 Date.parse，
   * 避免时区/非法值把「新者胜」判错）。
   */
  function stampOf(rec) {
    if (!rec) { return ''; }
    return String(rec.updatedAt || rec.createdAt || rec.at || '');
  }

  /** 打删除标记（不物理移除）+ 记墓碑 */
  function softDelete(entity, rec) {
    if (!rec) { return null; }
    var now = stampAfter(rec.updatedAt || rec.createdAt || rec.at);
    rec.deletedAt = now;
    rec.updatedAt = now;
    markDeleted(entity, rec.id);
    return rec;
  }

  function clearTomb(entity, id) {
    state.tombstones = (state.tombstones || []).filter(function (tb) {
      return !(tb.entity === entity && tb.id === id);
    });
  }

  /** 恢复一条：课程/时段仅连带恢复同批次级联删除的子项（避免复活历史主动删掉的旧记录） */
  function restore(entity, id, parentId) {
    if (entity === 'canceledSession') {
      var cancelOv = overrideById(id);
      if (!cancelOv || cancelOv.type !== 'cancel') { return false; }
      softDelete('overrides', cancelOv);
      save(true, {
        category: 'schedule',
        scopeTag: '课表·恢复',
        title: (courseById(cancelOv.courseId) ? courseById(cancelOv.courseId).name : '课程') + ' · 恢复 ' + (cancelOv.date || '') + ' 上课',
        summary: '移除单次取消记录',
        courseId: cancelOv.courseId || '',
        target: { kind: 'session', courseId: cancelOv.courseId || '', blockId: cancelOv.blockId || '', date: cancelOv.date || '' }
      });
      notifySideEffectsAfterSave();
      return true;
    }
    var rec = null, list, parentTask2 = null;
    if (entity === 'longTaskEntries') {
      var t = longTaskById(parentId);
      list = (t && t.entries) || [];
    } else if (entity === 'taskEntries') {
      // 统一任务（tasks2）的打卡记录同样是软删除的，恢复要回到它自己那条任务里
      parentTask2 = todoById(parentId);
      list = (parentTask2 && parentTask2.entries) || [];
    } else {
      list = state[entity] || [];
    }
    for (var i = 0; i < list.length; i++) {
      if (list[i] && (list[i].id === id || (entity === 'types' && list[i].key === id))) { rec = list[i]; }
    }
    if (!rec) { return false; }
    if (entity === 'types') { rec.id = rec.id || rec.key; rec.key = rec.key || rec.id; }
    var origDelMs = rec.deletedAt ? Date.parse(rec.deletedAt) : NaN;
    function sameCascadeBatch(childDelAt) {
      if (!isFinite(origDelMs) || !childDelAt) { return true; }
      var cMs = Date.parse(childDelAt);
      if (!isFinite(cMs)) { return true; }
      return Math.abs(cMs - origDelMs) <= 2000;
    }
    var now = stampAfter(rec.deletedAt);   // ★ 必须比删除时间新，否则打平时撤销会输
    delete rec.deletedAt;
    rec.updatedAt = now;
    clearTomb(entity, id);
    if (entity === 'taskEntries' && parentTask2) {
      parentTask2.updatedAt = stampAfter(parentTask2.updatedAt);
    } else if (entity === 'blocks') {
      for (var ob = 0; ob < state.overrides.length; ob++) {
        var ovb = state.overrides[ob];
        if (ovb && ovb.blockId === id && isDeleted(ovb) && sameCascadeBatch(ovb.deletedAt)) {
          var ovbNow = stampAfter(ovb.deletedAt);
          delete ovb.deletedAt;
          ovb.updatedAt = ovbNow;
          clearTomb('overrides', ovb.id);
        }
      }
      if (rec.courseId) {
        var pCourseB = courseByIdAny(rec.courseId);
        if (pCourseB && isDeleted(pCourseB) && sameCascadeBatch(pCourseB.deletedAt)) {
          var pcbNow = stampAfter(pCourseB.deletedAt);
          delete pCourseB.deletedAt;
          pCourseB.updatedAt = pcbNow;
          clearTomb('courses', pCourseB.id);
        }
      }
    } else if (entity === 'overrides') {
      if (rec.courseId) {
        var pCourseO = courseByIdAny(rec.courseId);
        if (pCourseO && isDeleted(pCourseO) && sameCascadeBatch(pCourseO.deletedAt)) {
          var pcoNow = stampAfter(pCourseO.deletedAt);
          delete pCourseO.deletedAt;
          pCourseO.updatedAt = pcoNow;
          clearTomb('courses', pCourseO.id);
        }
      }
    } else if (entity === 'courses') {
      for (var b = 0; b < state.blocks.length; b++) {
        var blk = state.blocks[b];
        if (blk && blk.courseId === id && isDeleted(blk) && sameCascadeBatch(blk.deletedAt)) {
          var blkNow = stampAfter(blk.deletedAt);
          delete blk.deletedAt;
          blk.updatedAt = blkNow;
          clearTomb('blocks', blk.id);
        }
      }
      for (var o = 0; o < state.overrides.length; o++) {
        var ov = state.overrides[o];
        if (ov && ov.courseId === id && isDeleted(ov) && sameCascadeBatch(ov.deletedAt)) {
          var ovNow = stampAfter(ov.deletedAt);
          delete ov.deletedAt;
          ov.updatedAt = ovNow;
          clearTomb('overrides', ov.id);
        }
      }
    } else if (entity === 'semesters') {
      var restoredCourseIds = {};
      for (var sc = 0; sc < (state.courses || []).length; sc++) {
        var crsR = state.courses[sc];
        if (crsR && crsR.semesterId === id && isDeleted(crsR) && sameCascadeBatch(crsR.deletedAt)) {
          var crsNow = stampAfter(crsR.deletedAt);
          delete crsR.deletedAt;
          crsR.updatedAt = crsNow;
          clearTomb('courses', crsR.id);
          restoredCourseIds[crsR.id] = true;
        }
      }
      var restoredBlockIds = {};
      for (var sb = 0; sb < (state.blocks || []).length; sb++) {
        var blkR = state.blocks[sb];
        if (blkR && restoredCourseIds[blkR.courseId] && isDeleted(blkR) && sameCascadeBatch(blkR.deletedAt)) {
          var blkNowR = stampAfter(blkR.deletedAt);
          delete blkR.deletedAt;
          blkR.updatedAt = blkNowR;
          clearTomb('blocks', blkR.id);
          restoredBlockIds[blkR.id] = true;
        }
      }
      for (var so = 0; so < (state.overrides || []).length; so++) {
        var ovR = state.overrides[so];
        if (ovR && isDeleted(ovR) && (restoredCourseIds[ovR.courseId] || restoredBlockIds[ovR.blockId]) && sameCascadeBatch(ovR.deletedAt)) {
          var ovNowR = stampAfter(ovR.deletedAt);
          delete ovR.deletedAt;
          ovR.updatedAt = ovNowR;
          clearTomb('overrides', ovR.id);
        }
      }
      for (var st = 0; st < (state.tasks || []).length; st++) {
        var tkR = state.tasks[st];
        if (tkR && isDeleted(tkR) && (tkR.semesterId === id || restoredCourseIds[tkR.courseId] || restoredBlockIds[tkR.blockId]) && sameCascadeBatch(tkR.deletedAt)) {
          var tkNowR = stampAfter(tkR.deletedAt);
          delete tkR.deletedAt;
          tkR.updatedAt = tkNowR;
          clearTomb('tasks', tkR.id);
        }
      }
      for (var st2 = 0; st2 < (state.tasks2 || []).length; st2++) {
        var t2R = state.tasks2[st2];
        if (t2R && isDeleted(t2R) && t2R.semesterId === id && sameCascadeBatch(t2R.deletedAt)) {
          var t2NowR = stampAfter(t2R.deletedAt);
          delete t2R.deletedAt;
          t2R.updatedAt = t2NowR;
          clearTomb('tasks2', t2R.id);
        }
      }
      for (var sq = 0; sq < (state.quickTodos || []).length; sq++) {
        var qtR = state.quickTodos[sq];
        if (qtR && isDeleted(qtR) && qtR.semesterId === id && sameCascadeBatch(qtR.deletedAt)) {
          var qtNowR = stampAfter(qtR.deletedAt);
          delete qtR.deletedAt;
          qtR.updatedAt = qtNowR;
          clearTomb('quickTodos', qtR.id);
        }
      }
      var rBounds = semesterDateBounds(rec);
      for (var se = 0; se < (state.events || []).length; se++) {
        var evR = state.events[se];
        if (!evR || !isDeleted(evR) || !sameCascadeBatch(evR.deletedAt)) { continue; }
        var evEndR = (evR.endDate && evR.date && evR.endDate > evR.date) ? evR.endDate : evR.date;
        var evMatch = (evR.semesterId === id) || (!evR.semesterId && rBounds && evR.date && evR.date <= rBounds.toK && evEndR >= rBounds.fromK);
        if (evMatch) {
          var evNowR = stampAfter(evR.deletedAt);
          delete evR.deletedAt;
          evR.updatedAt = evNowR;
          clearTomb('events', evR.id);
        }
      }
      for (var sp = 0; sp < (state.periods || []).length; sp++) {
        var pR = state.periods[sp];
        if (pR && pR.semesterId === id && isDeleted(pR) && sameCascadeBatch(pR.deletedAt)) {
          var pNowR = stampAfter(pR.deletedAt);
          delete pR.deletedAt;
          pR.updatedAt = pNowR;
          clearTomb('periods', pR.id);
        }
      }
      claimPeriodsFor(id);
    }
    save(true);
    return true;
  }

  /** 从云端快照完全覆盖本机（保留本机设备名；可选保留本机设置） */
  function replaceFromRemote(remoteState, opts) {
    opts = opts || {};
    var keepDev = state && state.device ? deepCopy(state.device) : null;
    var keepSettings = (!opts.overwriteSettings && state && state.settings) ? deepCopy(state.settings) : null;
    var keepSettingsMeta = (!opts.overwriteSettings && state && state.settingsMeta) ? deepCopy(state.settingsMeta) : null;
    var next = migrate(deepCopy(remoteState || {}), { skipOrphanCleanup: false });
    if (AR.History && AR.History.recordCheckpoint) {
      try { AR.History.recordCheckpoint('云端覆盖前备份'); } catch (ec) { }
    }
    if (keepDev) { next.device = keepDev; }
    if (keepSettings) { next.settings = keepSettings; }
    if (keepSettingsMeta) { next.settingsMeta = keepSettingsMeta; }
    if (Array.isArray(next.types)) { normalizeBuiltInTypes(next.types); }
    stripBuiltInTypeTombstones(next);
    replaceState(next);
    if (AR.History && AR.History._resetCommittedBaseline) {
      try { AR.History._resetCommittedBaseline(); } catch (eb) { }
    }
    captureSettingsSnap(state);
    syncPeriodsToUsage();
    save(true);
    return state;
  }

  /** 单条彻底删除回收站记录（保留墓碑，防止被旧存档或云同步复活） */
  function purgeTrashItem(entity, id, parentId) {
    var removed = false;
    var i, r;
    if (entity === 'canceledSession') { return false; }
    if (entity === 'longTaskEntries') {
      var lt = longTaskById(parentId);
      if (lt && Array.isArray(lt.entries)) {
        var beforeLt = lt.entries.length;
        lt.entries = lt.entries.filter(function (x) {
          return !(x && x.id === id && isDeleted(x));
        });
        removed = lt.entries.length !== beforeLt;
      }
    } else if (entity === 'taskEntries') {
      var td = todoById(parentId);
      if (td && Array.isArray(td.entries)) {
        var beforeTd = td.entries.length;
        td.entries = td.entries.filter(function (x) {
          return !(x && x.id === id && isDeleted(x));
        });
        removed = td.entries.length !== beforeTd;
      }
    } else if (Array.isArray(state[entity])) {
      if (entity === 'types' && isBuiltInTypeKey(id)) {
        return false;
      }
      var list = state[entity];
      var kept = [];
      for (i = 0; i < list.length; i++) {
        r = list[i];
        var hit = r && isDeleted(r) && (r.id === id || (entity === 'types' && r.key === id));
        if (hit) {
          removed = true;
          markDeleted(entity, r.id || r.key);
        } else {
          kept.push(r);
        }
      }
      if (removed) {
        state[entity] = kept;
        if (entity === 'courses') {
          state.blocks = (state.blocks || []).filter(function (b) {
            return !(b && b.courseId === id && isDeleted(b));
          });
          state.overrides = (state.overrides || []).filter(function (o) {
            return !(o && o.courseId === id && isDeleted(o));
          });
        } else if (entity === 'blocks') {
          state.overrides = (state.overrides || []).filter(function (o) {
            return !(o && o.blockId === id && isDeleted(o));
          });
        }
      }
    }
    if (removed) { save(true); }
    return removed;
  }

  /** 清空回收站：把已删记录真正从文件里拿掉（墓碑留着，避免被旧存档复活） */
  function emptyTrash() {
    var ents = ['events', 'courses', 'blocks', 'overrides', 'tasks', 'tasks2', 'longTasks', 'quickTodos', 'types', 'semesters', 'periods'];
    for (var e = 0; e < ents.length; e++) {
      var k = ents[e];
      if (Array.isArray(state[k])) {
        state[k] = state[k].filter(function (r) { return !isDeleted(r); });
      }
    }
    var lt = state.longTasks || [];
    for (var i = 0; i < lt.length; i++) {
      if (Array.isArray(lt[i].entries)) {
        lt[i].entries = lt[i].entries.filter(function (x) { return !isDeleted(x); });
      }
    }
    // 统一任务（tasks2）的打卡记录同理
    var tk = state.tasks2 || [];
    for (var ti = 0; ti < tk.length; ti++) {
      if (Array.isArray(tk[ti].entries)) {
        tk[ti].entries = tk[ti].entries.filter(function (x) { return !isDeleted(x); });
      }
    }
    save(true);
  }

  /** 回收站清单（按删除时间倒序） */
  function trashList() {
    var out = [];
    var collect = function (entity, label, titleOf, subOf, list) {
      var arr = list || state[entity] || [];
      for (var i = 0; i < arr.length; i++) {
        if (!isDeleted(arr[i])) { continue; }
        out.push({
          entity: entity, id: arr[i].id || arr[i].key, label: label,
          title: titleOf ? titleOf(arr[i]) : '', sub: subOf ? subOf(arr[i]) : '',
          deletedAt: arr[i].deletedAt || '', rec: arr[i]
        });
      }
    };
    collect('events', '日程', function (r) { return r.title || '未命名日程'; }, function (r) { return r.date || ''; });
    collect('courses', '课程', function (r) { return r.name || '未命名课程'; }, function () { return '整门课 · 含所有时段'; });
    collect('blocks', '每周时段', function (r) {
      if (r.courseName) { return r.courseName; }
      var pc = r.courseId ? courseByIdAny(r.courseId) : null;
      return (pc && pc.name) || '时段';
    },
      function (r) { return (WEEKDAY_NAMES[r.weekday] || '周?') + ' 第 ' + (r.periodStart || '?') + '-' + (r.periodEnd || '?') + ' 节'; });
    collect('overrides', '单次调整', function (r) { return r.type === 'cancel' ? '取消了一次课' : '单次调整'; },
      function (r) { return r.date || ''; });
    // 活跃的 cancel override 也纳入回收站「已取消的单次课」分组，兑现恢复承诺
    var allOvs = state.overrides || [];
    for (var co = 0; co < allOvs.length; co++) {
      var cov = allOvs[co];
      if (!cov || isDeleted(cov) || cov.type !== 'cancel') { continue; }
      var cCourse = cov.courseId ? courseById(cov.courseId) : null;
      if (!cCourse) { continue; }
      var cBlk = cov.blockId ? blockById(cov.blockId) : null;
      var cSub = (cov.date || '') + (cBlk ? (' · 第 ' + (cBlk.periodStart || '?') + '-' + (cBlk.periodEnd || '?') + ' 节') : '');
      out.push({
        entity: 'canceledSession', id: cov.id, label: '已取消的单次课',
        title: cCourse.name || '未命名课程', sub: cSub,
        deletedAt: cov.updatedAt || '', rec: cov
      });
    }
    collect('tasks', '作业条目', function (r) { return r.text || ''; }, function (r) { return r.date || ''; });
    collect('longTasks', '长期任务', function (r) { return r.name || ''; }, function () { return '连同全部进度记录'; });
    collect('quickTodos', '待办速记', function (r) { return r.text || ''; }, null);
    /**
     * 统一任务（tasks2）：删除任务走的是 softDelete('tasks2', …)，
     * 但回收站以前**没收这张表** —— 界面上写着「任务会进回收站（可恢复）」，
     * 实际既看不到也恢复不了，还永远不会被清理。这里补齐。
     */
    collect('tasks2', '任务', function (r) { return r.text || '未命名任务'; },
      function (r) {
        var g = r.goal;
        return g && Number(g.target) ? ('目标 ' + g.target + (g.unit || '')) : '未设目标';
      });
    collect('types', '日程类型', function (r) { return r.label || ''; }, function () { return '恢复后相关日程会跟着回来'; });
    collect('semesters', '学期', function (r) { return r.name || '未命名学期'; }, function (r) {
      return (r.startDate ? (r.startDate + ' · ') : '') + (r.weekCount || 20) + ' 周';
    });
    var lt = state.longTasks || [];
    for (var i = 0; i < lt.length; i++) {
      var entries = lt[i].entries || [];
      for (var j = 0; j < entries.length; j++) {
        if (!isDeleted(entries[j])) { continue; }
        out.push({
          entity: 'longTaskEntries', id: entries[j].id, parentId: lt[i].id, label: '长期任务记录',
          title: (lt[i].name || '长期任务') + ' +' + (entries[j].amount != null ? entries[j].amount : ''),
          sub: longTaskEntryDay(entries[j]), deletedAt: entries[j].deletedAt || '', rec: entries[j]
        });
      }
    }
    // 统一任务的打卡记录（单独删掉的一笔；父任务已删的不单独露出以免恢复假成功）
    var tk2 = state.tasks2 || [];
    for (var k2 = 0; k2 < tk2.length; k2++) {
      if (!tk2[k2] || isDeleted(tk2[k2])) { continue; }
      var tes = tk2[k2].entries || [];
      for (var j2 = 0; j2 < tes.length; j2++) {
        if (!isDeleted(tes[j2])) { continue; }
        out.push({
          entity: 'taskEntries', id: tes[j2].id, parentId: tk2[k2].id, label: '任务记录',
          title: (tk2[k2].text || '任务') + ' +' + (tes[j2].amount != null ? tes[j2].amount : ''),
          sub: todoEntryDay(tes[j2]) || '', deletedAt: tes[j2].deletedAt || '', rec: tes[j2]
        });
      }
    }
    out.sort(function (a, b) { return String(b.deletedAt).localeCompare(String(a.deletedAt)); });
    return out;
  }

  /**
   * v0.4.1：按保留期限清理回收站与墓碑（默认 90 天，可在设置里改成 30/90/180/不自动）。
   * 只清理"过期"的：回收站里超过期限的记录真删，墓碑超过期限的也一起清掉；
   * 期限设 0 = 不自动清理，只能手动点「立即清理」。
   */
  function pruneTrash(days) {
    var keep = (days == null)
      ? ((state.settings && state.settings.trash && state.settings.trash.keepDays) || 0)
      : Number(days) || 0;
    if (!keep || keep <= 0) { return { records: 0, tombstones: 0, skipped: true }; }
    var cut = new Date(Date.now() - keep * 86400000).toISOString();
    var removed = 0;
    var ents = ['events', 'courses', 'blocks', 'overrides', 'tasks', 'tasks2', 'longTasks', 'quickTodos', 'types', 'semesters', 'periods'];
    for (var e = 0; e < ents.length; e++) {
      var k = ents[e];
      if (!Array.isArray(state[k])) { continue; }
      state[k] = state[k].filter(function (r) {
        if (r && r.deletedAt && r.deletedAt < cut) { removed++; return false; }
        return true;
      });
    }
    var lt = state.longTasks || [];
    for (var i = 0; i < lt.length; i++) {
      if (!Array.isArray(lt[i].entries)) { continue; }
      lt[i].entries = lt[i].entries.filter(function (x) {
        if (x && x.deletedAt && x.deletedAt < cut) { removed++; return false; }
        return true;
      });
    }
    // 统一任务的打卡记录也要按保留期限清理（否则只增不减）
    var tk = state.tasks2 || [];
    for (var ti = 0; ti < tk.length; ti++) {
      if (!Array.isArray(tk[ti].entries)) { continue; }
      tk[ti].entries = tk[ti].entries.filter(function (x) {
        if (x && x.deletedAt && x.deletedAt < cut) { removed++; return false; }
        return true;
      });
    }
    var before = (state.tombstones || []).length;
    state.tombstones = (state.tombstones || []).filter(function (tb) {
      var d = (tb && tb.deletedAt) || '';
      return !(d && d < cut);
    });
    save(true);
    return { records: removed, tombstones: before - state.tombstones.length, skipped: false };
  }

  /** 还活着的课程（界面显示 / 计数都用这个；演示学期双向硬隔离） */
  function courseList() {
    var list = liveOnly(state.courses);
    var demoMap = demoSemesterIds();
    var cur = currentSemester();
    var sid = cur && cur.id;
    var inDemo = !!(sid && demoMap[sid]);
    if (!inDemo && !hasAnyDemoSemester(state)) { return list; }
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (inDemo) {
        if (c.semesterId === sid) { out.push(c); }
      } else {
        if (c.isDemo === true || (c.semesterId && demoMap[c.semesterId])) { continue; }
        out.push(c);
      }
    }
    return out;
  }

  /* ── 同步冲突策略与冲突/重复项管理 ─────────────────────────── */
  var CONFLICT_TABLE_META = {
    types: { label: '日程类型', group: 'types' },
    events: { label: '日程', group: 'events' },
    courses: { label: '课程', group: 'schedule' },
    blocks: { label: '上课时段', group: 'schedule' },
    overrides: { label: '调课变动', group: 'schedule' },
    semesters: { label: '学期', group: 'schedule' },
    teachers: { label: '教师', group: 'schedule' },
    locations: { label: '教室地点', group: 'schedule' },
    tasks: { label: '作业', group: 'work' },
    tasks2: { label: '任务', group: 'work' },
    quickTodos: { label: '待办速记', group: 'work' }
  };

  function conflictPolicy() {
    var p = (state && state.settings && state.settings.sync && state.settings.sync.conflictPolicy) || 'keepBoth';
    return ({ keepBoth: 1, preferLocal: 1, preferRemote: 1 }[p]) ? p : 'keepBoth';
  }

  function setConflictPolicy(policy) {
    if (!{ keepBoth: 1, preferLocal: 1, preferRemote: 1 }[policy]) { policy = 'keepBoth'; }
    if (!state.settings) { state.settings = defaultSettings(uid()); }
    if (!state.settings.sync || typeof state.settings.sync !== 'object') { state.settings.sync = {}; }
    state.settings.sync.conflictPolicy = policy;
    save(true);
    return policy;
  }

  function conflictRecordMeta(table, rec) {
    if (!rec) { return { title: '未命名', sub: '', color: '#5B8DEF' }; }
    if (table === 'types') {
      return {
        title: rec.label || rec.key || '未命名类型',
        sub: (rec.builtIn || isBuiltInTypeKey(rec.key)) ? '内置槽位 · ' + (rec.hex || '') : (rec.hex || ''),
        color: rec.hex || '#5B8DEF'
      };
    }
    if (table === 'events') {
      var et = eventType(rec.type);
      return {
        title: rec.title || '未命名日程',
        sub: [rec.date || '', (rec.start ? (rec.start + (rec.end ? '-' + rec.end : '')) : '全天'), rec.place || ''].filter(Boolean).join(' · '),
        color: (et && et.hex) || '#5B8DEF'
      };
    }
    if (table === 'courses') {
      return { title: rec.name || '未命名课程', sub: '课程条目', color: colorHex(rec.colorKey) || '#5B8DEF' };
    }
    if (table === 'blocks') {
      var bc = courseById(rec.courseId);
      return {
        title: (bc && bc.name) || '上课时段',
        sub: '周' + (rec.weekday || '?') + ' 第' + (rec.periodStart || '?') + '-' + (rec.periodEnd || '?') + '节',
        color: (bc && colorHex(bc.colorKey)) || '#5B8DEF'
      };
    }
    if (table === 'overrides') {
      var oc = courseById(rec.courseId);
      return { title: (oc && oc.name) || '调课变动', sub: (rec.date || '') + ' · ' + (rec.type || ''), color: '#E59A3C' };
    }
    if (table === 'tasks') {
      var tc = courseById(rec.courseId);
      return {
        title: rec.text || '未命名作业',
        sub: [tc ? tc.name : '', rec.date || '', rec.done ? '已完成' : '待完成'].filter(Boolean).join(' · '),
        color: (tc && colorHex(tc.colorKey)) || '#1FA8A0'
      };
    }
    if (table === 'tasks2') {
      var nEnt = Array.isArray(rec.entries) ? rec.entries.filter(function (e) { return e && !e.deletedAt; }).length : 0;
      return {
        title: rec.text || '未命名任务',
        sub: (rec.due ? ('截止 ' + rec.due + ' · ') : '') + nEnt + ' 条记录',
        color: colorHex(rec.colorKey) || '#7C6EE6'
      };
    }
    if (table === 'quickTodos') {
      return { title: rec.text || '未命名速记', sub: rec.done ? '已完成' : '待完成', color: '#D9A22B' };
    }
    return { title: labelOfRecord(rec) || '记录', sub: table, color: '#6D7B8E' };
  }

  function conflictList() {
    var items = [], seen = {}, i, tIdx;
    if (!state) { return items; }
    // 1. 显式同步冲突副本（_conflict）
    for (tIdx = 0; tIdx < MERGE_TABLES.length; tIdx++) {
      var table = MERGE_TABLES[tIdx];
      var list = state[table];
      if (!Array.isArray(list)) { continue; }
      var tMeta = CONFLICT_TABLE_META[table] || { label: table, group: 'other' };
      for (i = 0; i < list.length; i++) {
        var rec = list[i];
        if (!rec || isDeleted(rec) || !rec._conflict) { continue; }
        var originId = rec._conflict.originId || '';
        var origin = originId ? (liveRecordById(table, originId) || recordById(table, originId)) : null;
        var cm = conflictRecordMeta(table, rec);
        var om = origin ? conflictRecordMeta(table, origin) : null;
        seen[table + ':' + rec.id] = true;
        items.push({
          kind: 'conflict',
          table: table,
          tableLabel: tMeta.label,
          group: tMeta.group,
          id: rec.id,
          originId: originId,
          at: rec._conflict.at || stampOf(rec),
          title: cm.title,
          summary: cm.sub,
          color: cm.color,
          originTitle: om ? om.title : '',
          originSummary: om ? om.sub : '原记录已删除或不存在',
          originColor: om ? om.color : '#8E96A4',
          canKeepBoth: !(table === 'types' && (rec.builtIn || isBuiltInTypeKey(rec.key)))
        });
      }
    }
    // 2. 疑似历史重复项（例如老同步产生的同名自定义类型、重复日程、重复课程、重复速记）
    var seenTypes = {}, typesArr = liveOnly(state.types || []);
    for (i = 0; i < typesArr.length; i++) {
      var tp = typesArr[i];
      if (!tp || isCanonicalBuiltInRec(tp) || seen['types:' + tp.id]) { continue; }
      var errBuiltIn = !!(tp.builtIn || isBuiltInTypeKey(tp.key));
      var tkKey = errBuiltIn ? ('builtin:' + (matchBuiltInSlot(tp) || tp.key)) : ('custom:' + String(tp.label || '').trim().toLowerCase());
      var canonOrigin = null;
      if (errBuiltIn) {
        var bSlot = matchBuiltInSlot(tp);
        for (var bi = 0; bi < typesArr.length; bi++) {
          if (typesArr[bi] && isCanonicalBuiltInRec(typesArr[bi]) && typesArr[bi].key === bSlot) { canonOrigin = typesArr[bi]; break; }
        }
      } else if (seenTypes[tkKey]) {
        canonOrigin = seenTypes[tkKey];
      } else {
        seenTypes[tkKey] = tp;
        continue;
      }
      var tm = conflictRecordMeta('types', tp);
      var tom = canonOrigin ? conflictRecordMeta('types', canonOrigin) : null;
      seen['types:' + tp.id] = true;
      items.push({
        kind: 'duplicate', table: 'types', tableLabel: '日程类型', group: 'types',
        id: tp.id, originId: (canonOrigin && canonOrigin.id) || '', at: stampOf(tp),
        title: tm.title, summary: tm.sub || '重复类型', color: tm.color,
        originTitle: tom ? tom.title : '', originSummary: tom ? tom.sub : '', originColor: tom ? tom.color : tm.color,
        canKeepBoth: !errBuiltIn
      });
    }
    var seenEv = {}, evArr = liveOnly(state.events || []);
    for (i = 0; i < evArr.length; i++) {
      var ev = evArr[i];
      if (!ev || seen['events:' + ev.id]) { continue; }
      var ek = [ev.date || '', ev.start || '', ev.end || '', ev.type || '', String(ev.title || '').trim(), String(ev.place || '').trim()].join('|');
      if (!seenEv[ek]) { seenEv[ek] = ev; continue; }
      var em = conflictRecordMeta('events', ev), eom = conflictRecordMeta('events', seenEv[ek]);
      seen['events:' + ev.id] = true;
      items.push({
        kind: 'duplicate', table: 'events', tableLabel: '日程', group: 'events',
        id: ev.id, originId: seenEv[ek].id, at: stampOf(ev),
        title: em.title, summary: em.sub, color: em.color,
        originTitle: eom.title, originSummary: eom.sub, originColor: eom.color,
        canKeepBoth: true
      });
    }
    var seenCrs = {}, crsArr = liveOnly(state.courses || []);
    for (i = 0; i < crsArr.length; i++) {
      var cr = crsArr[i];
      if (!cr || seen['courses:' + cr.id]) { continue; }
      var ck = String(cr.semesterId || '') + '|' + String(cr.name || '').trim();
      if (!cr.name) { continue; }
      if (!seenCrs[ck]) { seenCrs[ck] = cr; continue; }
      var crm = conflictRecordMeta('courses', cr), crom = conflictRecordMeta('courses', seenCrs[ck]);
      seen['courses:' + cr.id] = true;
      items.push({
        kind: 'duplicate', table: 'courses', tableLabel: '课程', group: 'schedule',
        id: cr.id, originId: seenCrs[ck].id, at: stampOf(cr),
        title: crm.title, summary: crm.sub, color: crm.color,
        originTitle: crom.title, originSummary: crom.sub, originColor: crom.color,
        canKeepBoth: true
      });
    }
    var seenQt = {}, qtArr = liveOnly(state.quickTodos || []);
    for (i = 0; i < qtArr.length; i++) {
      var qt = qtArr[i];
      if (!qt || seen['quickTodos:' + qt.id]) { continue; }
      var qk = normTaskText(qt.text);
      if (!qk) { continue; }
      if (!seenQt[qk]) { seenQt[qk] = qt; continue; }
      var qm = conflictRecordMeta('quickTodos', qt), qom = conflictRecordMeta('quickTodos', seenQt[qk]);
      seen['quickTodos:' + qt.id] = true;
      items.push({
        kind: 'duplicate', table: 'quickTodos', tableLabel: '待办速记', group: 'work',
        id: qt.id, originId: seenQt[qk].id, at: stampOf(qt),
        title: qm.title, summary: qm.sub, color: qm.color,
        originTitle: qom.title, originSummary: qom.sub, originColor: qom.color,
        canKeepBoth: true
      });
    }
    items.sort(function (a, b) {
      if (a.kind !== b.kind) { return a.kind === 'conflict' ? -1 : 1; }
      return String(b.at || '').localeCompare(String(a.at || ''));
    });
    return items;
  }

  function remapReferencesOnRemove(table, fromId, toId) {
    if (!fromId || !toId || fromId === toId) { return; }
    var i;
    if (table === 'types' && Array.isArray(state.events)) {
      for (i = 0; i < state.events.length; i++) {
        if (state.events[i] && state.events[i].type === fromId) {
          state.events[i].type = toId;
          state.events[i].updatedAt = stampAfter(state.events[i].updatedAt);
        }
      }
    }
    if (table === 'courses') {
      var arrB = state.blocks || [];
      for (i = 0; i < arrB.length; i++) {
        if (arrB[i] && arrB[i].courseId === fromId) { arrB[i].courseId = toId; arrB[i].updatedAt = stampAfter(arrB[i].updatedAt); }
      }
      var arrO = state.overrides || [];
      for (i = 0; i < arrO.length; i++) {
        if (arrO[i] && arrO[i].courseId === fromId) { arrO[i].courseId = toId; arrO[i].updatedAt = stampAfter(arrO[i].updatedAt); }
      }
      var arrT = state.tasks || [];
      for (i = 0; i < arrT.length; i++) {
        if (arrT[i] && arrT[i].courseId === fromId) { arrT[i].courseId = toId; arrT[i].updatedAt = stampAfter(arrT[i].updatedAt); }
      }
      var cmap = {};
      cmap[fromId] = toId;
      remapCourseOverrides(cmap);
    }
    if (table === 'blocks') {
      var arrOb = state.overrides || [];
      for (i = 0; i < arrOb.length; i++) {
        if (arrOb[i] && arrOb[i].blockId === fromId) { arrOb[i].blockId = toId; arrOb[i].updatedAt = stampAfter(arrOb[i].updatedAt); }
      }
      var arrTb = state.tasks || [];
      for (i = 0; i < arrTb.length; i++) {
        if (arrTb[i] && arrTb[i].blockId === fromId) { arrTb[i].blockId = toId; arrTb[i].updatedAt = stampAfter(arrTb[i].updatedAt); }
      }
    }
  }

  /** 处理单条同步冲突或历史重复项：action = keepLocal | useCopy | keepBoth */
  function resolveConflict(table, id, action, originId) {
    var rec = recordById(table, id);
    if (!rec || isDeleted(rec)) { return false; }
    var oId = originId || (rec._conflict && rec._conflict.originId) || '';
    var origin = oId ? recordById(table, oId) : null;
    if (action === 'keepBoth') {
      if (table === 'types' && (rec.builtIn || isBuiltInTypeKey(rec.key))) { return false; }
      if (rec._conflict) { delete rec._conflict; }
      rec.updatedAt = stampAfter(rec.updatedAt);
      save(true);
      return true;
    }
    if (action === 'useCopy') {
      if (origin && !isDeleted(origin)) {
        var keepId = origin.id;
        var keepKey = origin.key;
        var keepBuiltIn = !!origin.builtIn;
        var keepCreated = origin.createdAt;
        var mergedEntries = (table === 'tasks2') ? mergeTaskEntries(origin.entries, rec.entries) : null;
        var k;
        for (k in origin) {
          if (Object.prototype.hasOwnProperty.call(origin, k)) { delete origin[k]; }
        }
        for (k in rec) {
          if (Object.prototype.hasOwnProperty.call(rec, k) && k !== '_conflict') { origin[k] = deepCopy(rec[k]); }
        }
        origin.id = keepId;
        if (table === 'types') {
          origin.key = keepKey || keepId;
          if (keepBuiltIn) { origin.builtIn = true; }
        }
        if (keepCreated && !origin.createdAt) { origin.createdAt = keepCreated; }
        if (mergedEntries) { origin.entries = mergedEntries; }
        delete origin.deletedAt;
        delete origin._conflict;
        origin.updatedAt = stampAfter(stampOf(origin) > stampOf(rec) ? stampOf(origin) : stampOf(rec));
        clearTomb(table, keepId);
        remapReferencesOnRemove(table, id, keepId);
        softDelete(table, rec);
        save(true);
        return true;
      }
      if (rec._conflict) { delete rec._conflict; }
      rec.updatedAt = stampAfter(rec.updatedAt);
      save(true);
      return true;
    }
    // 默认 keepLocal：保留原记录，迁回引用并软删除冲突/重复副本
    if (oId) { remapReferencesOnRemove(table, id, oId); }
    softDelete(table, rec);
    save(true);
    return true;
  }

  /** 批量处理全部冲突与重复项：keepLocal | keepBoth */
  function resolveAllConflicts(action) {
    var act = (action === 'keepBoth') ? 'keepBoth' : 'keepLocal';
    var items = conflictList();
    var count = 0;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (act === 'keepBoth' && (!it.canKeepBoth || it.kind !== 'conflict')) { continue; }
      if (resolveConflict(it.table, it.id, act, it.originId)) { count++; }
    }
    return count;
  }

  /* ── 输出 ─────────────────────────────────────────────────── */

  AR.Util = {
    uid: uid, pad2: pad2, dateKey: dateKey, timeKey: timeKey, parseDateKey: parseDateKey,
    startOfDay: startOfDay, addDays: addDays, sameDay: sameDay,
    daysBetween: daysBetween,
    weekdayOf: weekdayOf, mondayOf: mondayOf, hmToMinutes: hmToMinutes,
    minutesToHM: minutesToHM, clamp: clamp, escapeHtml: escapeHtml, deepCopy: deepCopy,
    debounce: debounce, WEEKDAY_NAMES: WEEKDAY_NAMES, PALETTE: PALETTE, colorHex: colorHex,
    cssColor: cssColor
  };

  AR.Const = {
    APP_VERSION: APP_VERSION, APP_VERSION_CODE: APP_VERSION_CODE, APP_BUILD_TIME: APP_BUILD_TIME,
    SCHEMA_VERSION: SCHEMA_VERSION,
    STORAGE_KEY: STORAGE_KEY, LAYOUT_KEY: LAYOUT_KEY,
    FMT_SEP: FMT_SEP, FMT_HEADER: FMT_HEADER
  };

  /* ══════════════════════════════════════════════════════════════
     报告聚合（v0.5.3）：给「年度 / 月度报告」用的一次性聚合。

     三条口径都沿用现有实现，不另立一套：
       · hw     热力图 = 每天**完成**的条数（按 doneDay）；完成率 = 期间布置且已完成 ÷ 期间布置
               按时率 = 有截止日的条目里「完成日 ≤ 截止日」或「已过期未做」的占比
       · todo   热力图 = 每天**打卡次数**；达成率 = 打卡次数 ÷ 计划条目数（todoRequired 累加）
       · agenda 热力图 = 每天（上课节数 + 日程事件数）

     范围由调用方给（{from,to}），UI 用「第一笔记录 → 今天」当默认范围。
     只读：不改任何字段、不进同步。
     ══════════════════════════════════════════════════════════════ */

  /** 某个域最早的一条记录（报告的默认起点）；没有就返回空串 */
  function reportFirstDay(domain) {
    var best = '', i, j, k;
    if (domain === 'hw') {
      var ts = state.tasks || [];
      for (i = 0; i < ts.length; i++) {
        if (ts[i].deletedAt) { continue; }
        k = ts[i].date || (ts[i].done ? taskDoneDay(ts[i]) : '');
        if (k && (!best || k < best)) { best = k; }
      }
    } else if (domain === 'todo') {
      var todos = todoRaw();
      for (i = 0; i < todos.length; i++) {
        if (todos[i].deletedAt) { continue; }
        var ents = todoLiveEntries(todos[i]);
        for (j = 0; j < ents.length; j++) {
          k = todoEntryDay(ents[j]);
          if (k && (!best || k < best)) { best = k; }
        }
      }
    } else {
      var evs = state.events || [];
      for (i = 0; i < evs.length; i++) {
        if (evs[i].deletedAt || evs[i].archived) { continue; }
        k = evs[i].date;
        if (k && (!best || k < best)) { best = k; }
      }
    }
    return best;
  }

  /**
   * @param {'hw'|'todo'|'agenda'} domain
   * @param {{from:string,to:string}} opts
   */
  function reportStats(domain, opts) {
    opts = opts || {};
    var todayK = dateKey(new Date());
    var toK = opts.to || todayK;
    if (toK > todayK) { toK = todayK; }
    var fromK = opts.from || reportFirstDay(domain) || toK;
    if (fromK > toK) { fromK = toK; }

    var out = {
      domain: domain, from: fromK, to: toK, days: dayDiff(toK, fromK) + 1,
      byDay: {}, reqByDay: {},
      hw: { assigned: 0, assignedDone: 0, done: 0, ok: 0, total: 0, overdue: 0, spendSum: 0, spendN: 0 },
      todo: { count: 0, req: 0, okDays: 0, activeTasks: 0 },
      agenda: { count: 0, cls: 0, ev: 0, activeDays: 0 },
      byCourse: [], byTask: [],
      months: {}, monthOrder: [],
      streak: { cur: 0, best: 0 }, gap: { max: 0, from: '', to: '' }
    };
    function inRange(k) { return !!k && k >= fromK && k <= toK; }
    function bucket(k) {
      var mk = String(k).slice(0, 7);
      if (!out.months[mk]) {
        out.months[mk] = { k: mk, a: 0, ad: 0, d: 0, ok: 0, total: 0, overdue: 0,
          spendSum: 0, spendN: 0, count: 0, req: 0, okDays: 0, cls: 0, ev: 0, act: 0 };
        out.monthOrder.push(mk);
      }
      return out.months[mk];
    }
    function put(k, n) {
      if (!inRange(k) || !n) { return; }
      out.byDay[k] = (out.byDay[k] || 0) + n;
    }
    var i, j, k, t;

    /* ── 作业 ── */
    if (domain === 'hw') {
      var tasks = state.tasks || [];
      var cMap = {};
      for (i = 0; i < tasks.length; i++) {
        t = tasks[i];
        if (t.deletedAt) { continue; }
        var doneK = t.done ? taskDoneDay(t) : '';
        if (t.date && inRange(t.date)) {
          out.hw.assigned++;
          bucket(t.date).a++;
          if (t.done) { out.hw.assignedDone++; bucket(t.date).ad++; }
          var ck = String(t.courseId || '');
          if (!cMap[ck]) { cMap[ck] = { id: ck, a: 0, ad: 0 }; }
          cMap[ck].a++;
          if (t.done) { cMap[ck].ad++; }
        }
        if (doneK && inRange(doneK)) {
          out.hw.done++;
          bucket(doneK).d++;
          put(doneK, 1);
          if (t.date) {
            var lag = dayDiff(doneK, t.date);
            if (lag >= 0) {
              out.hw.spendSum += lag; out.hw.spendN++;
              bucket(doneK).spendSum += lag; bucket(doneK).spendN++;
            }
          }
        }
        if (t.due) {
          if (t.done) {
            if (doneK && inRange(doneK)) {
              out.hw.total++;
              bucket(doneK).total++;
              if (doneK <= String(t.due)) { out.hw.ok++; bucket(doneK).ok++; }
            }
          } else if (String(t.due) < todayK && inRange(t.due)) {
            out.hw.total++;
            out.hw.overdue++;
            bucket(t.due).total++;
            bucket(t.due).overdue++;
          }
        }
      }
      out.byCourse = Object.keys(cMap).map(function (cid) {
        var c = courseById(cid);
        return {
          id: cid, name: c ? c.name : '未分类', color: c ? colorHex(c.colorKey) : '',
          a: cMap[cid].a, d: cMap[cid].ad,
          rate: cMap[cid].a ? Math.round(cMap[cid].ad / cMap[cid].a * 100) : 0
        };
      }).sort(function (x, y) { return y.a - x.a; });
    }

    /* ── 任务打卡 ── */
    if (domain === 'todo') {
      var todos = todoRaw();
      var tMap = {};
      var d0 = parseDateKey(fromK), d1 = parseDateKey(toK);
      for (i = 0; i < todos.length; i++) {
        var td = todos[i];
        if (td.deletedAt) { continue; }
        var id = String(td.id || '');
        var row = tMap[id];
        if (!row) { row = tMap[id] = { id: id, name: td.text || '未命名', count: 0, req: 0, days: {} }; }
        var ents = todoLiveEntries(td);
        var minEntK = '';
        for (j = 0; j < ents.length; j++) {
          k = todoEntryDay(ents[j]);
          if (k && (!minEntK || k < minEntK)) { minEntK = k; }
          if (!inRange(k)) { continue; }
          row.count++;
          row.days[k] = 1;
          out.todo.count++;
          bucket(k).count++;
          put(k, 1);
        }
        /* 已归档任务只保留历史打卡统计，不再继续生成计划条目 */
        if (td.archived) { continue; }
        var bornK = '';
        if (td.createdAt) {
          var bornD = new Date(td.createdAt);
          if (!isNaN(bornD.getTime())) { bornK = dateKey(bornD); }
        }
        if (minEntK && (!bornK || minEntK < bornK)) { bornK = minEntK; }
        var startDay = d0;
        if (bornK) {
          var bd = parseDateKey(bornK);
          if (bd && bd > startDay) { startDay = bd; }
        }
        if (startDay > d1) { continue; }
        var cad = td.cadence || TASK_UNLIMITED;
        if (cad.type === 'weekly') {
          /* 每周 N 次按自然周累加一次（不乘 7 倍，不写进每日 reqByDay） */
          var wTimes = Math.max(1, Number(cad.times) || 1);
          var seenWeeks = {};
          for (var wday = new Date(startDay.getTime()); wday <= d1; wday = addDays(wday, 1)) {
            var wkKey = dateKey(mondayOf(wday));
            if (seenWeeks[wkKey]) { continue; }
            seenWeeks[wkKey] = 1;
            row.req += wTimes;
            out.todo.req += wTimes;
            bucket(dateKey(wday)).req += wTimes;
          }
          continue;
        }
        /* 计划条目：逐天累加 todoRequired（每天 / 指定星期 / 每 N 天 / 每 N 周指定星期） */
        for (var day = new Date(startDay.getTime()); day <= d1; day = addDays(day, 1)) {
          var req = todoRequired(td, day);
          if (isFinite(req) && req > 0) {
            row.req += req;
            var dk2 = dateKey(day);
            out.todo.req += req;
            out.reqByDay[dk2] = (out.reqByDay[dk2] || 0) + req;
            bucket(dk2).req += req;
          }
        }
      }
      /* 达标天：当天打卡次数 ≥ 当天计划条目 */
      var rk = Object.keys(out.reqByDay);
      for (i = 0; i < rk.length; i++) {
        k = rk[i];
        if ((out.byDay[k] || 0) >= out.reqByDay[k]) {
          out.todo.okDays++;
          bucket(k).okDays++;
        }
      }
      var mkeys = out.monthOrder;
      for (i = 0; i < mkeys.length; i++) {
        var mm = out.months[mkeys[i]];
        for (var dk3 in out.byDay) {
          if (!Object.prototype.hasOwnProperty.call(out.byDay, dk3)) { continue; }
          if (String(dk3).slice(0, 7) === mm.k) { mm.act++; }
        }
      }
      out.byTask = Object.keys(tMap).map(function (id2) {
        var r = tMap[id2];
        var best = 0, cur = 0, prev = '';
        Object.keys(r.days).sort().forEach(function (dk) {
          if (prev && dayDiff(dk, prev) === 1) { cur++; } else { cur = 1; }
          if (cur > best) { best = cur; }
          prev = dk;
        });
        return { id: id2, name: r.name, count: r.count, req: r.req, best: best,
          rate: r.req ? Math.round(r.count / r.req * 100) : 0 };
      }).sort(function (x, y) { return y.count - x.count; });
      out.todo.activeTasks = out.byTask.filter(function (r) { return r.count > 0; }).length;
    }

    /* ── 日程（上课节数 + 事件数）── */
    if (domain === 'agenda') {
      var sems = semesterList();
      var d0a = parseDateKey(fromK), d1a = parseDateKey(toK);
      for (var day2 = new Date(d0a.getTime()); day2 <= d1a; day2 = addDays(day2, 1)) {
        var k2 = dateKey(day2);
        var sem = null;
        for (i = 0; i < sems.length; i++) {
          var s0 = parseDateKey(sems[i].startDate);
          if (!s0) { continue; }
          var s0m = mondayOf(s0);
          var s1 = addDays(s0m, (Number(sems[i].weekCount) || 20) * 7 - 1);
          if (day2 >= s0m && day2 <= s1) { sem = sems[i]; break; }
        }
        var items = [];
        try { items = dayItems(day2, sem) || []; } catch (e) { items = []; }
        var cls = items.length;
        var evs = eventsBetween(k2, k2) || [];
        var evN = 0;
        for (i = 0; i < evs.length; i++) { if (!evs[i].deletedAt) { evN++; } }
        out.agenda.cls += cls;
        out.agenda.ev += evN;
        var v = cls + evN;
        if (v) {
          out.agenda.count += v;
          out.agenda.activeDays++;
          bucket(k2).cls += cls;
          bucket(k2).ev += evN;
          put(k2, v);
        }
      }
    }

    /* ── 连续 / 空窗 ── */
    var keys = Object.keys(out.byDay).sort();
    var run = 0, prevK = '';
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      if (prevK && dayDiff(k, prevK) === 1) { run++; } else { run = 1; }
      if (run > out.streak.best) { out.streak.best = run; }
      if (prevK) {
        var gap = dayDiff(k, prevK) - 1;
        if (gap > out.gap.max) { out.gap = { max: gap, from: prevK, to: k }; }
      }
      prevK = k;
    }
    var cur = 0, cw = parseDateKey(toK);
    while (cw) {
      if ((out.byDay[dateKey(cw)] || 0) > 0) { cur++; cw = addDays(cw, -1); }
      else { break; }
      if (cur > 400) { break; }
    }
    out.streak.cur = cur;
    out.monthOrder = out.monthOrder.slice().sort();
    return out;
  }

  AR.Store = {
    reportStats: reportStats, reportFirstDay: reportFirstDay,
    load: load, save: save, batch: batch, stampAfter: stampAfter, splitTeacherNames: splitTeacherNames,
    storeStatus: storeStatus, get: get, reset: reset, reload: reload, migrate: migrate,
    currentSemester: currentSemester, periodsOf: periodsOf,
    courseById: courseById, courseByIdAny: courseByIdAny, teacherById: teacherById, locationById: locationById,
    blocksOfCourse: blocksOfCourse, overridesOfBlock: overridesOfBlock,
    overridesOfCourse: function (courseId) {
      var out = [], ovs = (state && state.overrides) || [];
      for (var i = 0; i < ovs.length; i++) {
        if (ovs[i] && !ovs[i].deletedAt && ovs[i].courseId === courseId) { out.push(ovs[i]); }
      }
      return out;
    },
    blockById: blockById, overrideById: overrideById,
    ensureTeacherByName: ensureTeacherByName, ensureLocationByRaw: ensureLocationByRaw,
    parseWeeksText: parseWeeksText, weeksText: weeksText, compressWeeks: compressWeeks,
    updateBlock: updateBlock, removeBlock: removeBlock, removeCourse: removeCourse,
    courseSlotStats: courseSlotStats, orphanCourses: orphanCourses, purgeOrphanCourses: purgeOrphanCourses,
    upsertCourseMeta: upsertCourseMeta, replaceFromRemote: replaceFromRemote,
    upsertOverride: upsertOverride, removeOverride: removeOverride,
    ensurePeriodsFor: ensurePeriodsFor, syncPeriodsToUsage: syncPeriodsToUsage,
    ensureCurrentSemesterHasData: ensureCurrentSemesterHasData,
    blockCountOfSemester: blockCountOfSemester, semesterById: semesterById,
    claimPeriodsFor: claimPeriodsFor,
    semesterList: semesterList, setCurrentSemester: setCurrentSemester,
    courseCountOfSemester: courseCountOfSemester,
    eventCountOfSemesterRange: eventCountOfSemesterRange,
    updateSemester: updateSemester,
    addSemester: addSemester, removeSemester: removeSemester,
    loadDemoSemester: loadDemoSemester,
    demoSemesterIds: demoSemesterIds,
    semesterIsolationSettings: semesterIsolationSettings,
    setSemesterIsolation: setSemesterIsolation,
    unassignedCountOf: unassignedCountOf,
    semesterScopedCounts: semesterScopedCounts,
    eventsOf: eventsOf, eventsBetween: eventsBetween, eventsInWeek: eventsInWeek,
    archivedEvents: archivedEvents,
    saveEvent: saveEvent, removeEvent: removeEvent,
    taskBoard: taskBoard, syncTasksFor: syncTasksFor, rebuildTasks: rebuildTasks,
    taskList: taskList, taskRaw: taskRaw,
    /* v0.5.2：作业条目可编辑（手动添加 / 改文字 / 改课程 / 改日期 / 截止日） */
    taskById: taskById, taskUpsert: taskUpsert, taskEdit: taskEdit, taskRename: taskRename,
    taskDetach: taskDetach, taskDueInfo: taskDueInfo, taskStats: taskStats,
    nextLessonOfCourse: nextLessonOfCourse, defaultDueFor: defaultDueFor, dayDiff: dayDiff,
    overrideOf: overrideOf, unlinkTaskFromNote: unlinkTaskFromNote,
    /* v0.5.2：仅数据同步范围的指纹 */
    dataSig: dataSig,
    fullSig: fullSig,
    parseNoteTasks: parseNoteTasks, setTaskDone: setTaskDone, removeTask: removeTask,
    homeworkSettings: homeworkSettings, taskDoneDay: taskDoneDay,
    longTaskList: longTaskList, longTaskById: longTaskById, longTaskStats: longTaskStats,
    longTaskTodayList: longTaskTodayList, longTaskUpsert: longTaskUpsert, longTaskRemove: longTaskRemove,
    longTaskAddEntry: longTaskAddEntry, longTaskRemoveEntry: longTaskRemoveEntry,
    /* ── 任务（统一模型） ── */
    TASK_UNLIMITED: TASK_UNLIMITED,
    todoList: todoList, todoById: todoById, todoTodayList: todoTodayList, todoDailyList: todoDailyList,
    todoUpsert: todoUpsert, todoRemove: todoRemove, todoDueInfo: todoDueInfo,
    todoAddEntry: todoAddEntry, todoRemoveEntry: todoRemoveEntry, todoUndoLast: todoUndoLast,
    todoContinue: todoContinue,
    todoRequired: todoRequired, todoPeriodGoal: todoPeriodGoal, todoPeriodDone: todoPeriodDone,
    todoPeriodKey: todoPeriodKey, todoDayCount: todoDayCount, todoTotal: todoTotal,
    todoProgress: todoProgress, todoSettled: todoSettled, todoEntryDay: todoEntryDay,
    todoLiveEntries: todoLiveEntries, todoIsWeekly: todoIsWeekly,
    todoWeekGoal: todoWeekGoal, todoWeekDone: todoWeekDone,
    /* ── 学期关键时间点 ── */
    KEYDATE_TYPES: KEYDATE_TYPES,
    semesterKeyDates: semesterKeyDates, daysUntil: daysUntil,
    semesterKeyDateUpsert: semesterKeyDateUpsert, semesterKeyDateRemove: semesterKeyDateRemove,
    migrateLongTasksIntoToDos: migrateLongTasksIntoToDos,
    /* 导入配置后立刻跑一次迁移（导入不走 load()，否则老 longTasks 不会被并进来） */
    migrateNow: migrateNow,
    longTaskRecentEntries: longTaskRecentEntries, longTaskEntryDay: longTaskEntryDay,
    renameCourse: renameCourse, unifyColorsByName: unifyColorsByName,
    EVENT_TYPES: EVENT_TYPES, eventType: eventType,
    typeList: typeList, typeUpsert: typeUpsert, typeRemove: typeRemove, typeResetBuiltIn: typeResetBuiltIn,
    exportPayload: exportPayload, exportFileName: exportFileName,
    previewMerge: previewMerge, applyMerge: applyMerge, markDeleted: markDeleted,
    /* v0.4.6：云同步要拿到精确的 additions/updates/conflicts 计数 */
    planMerge: planMerge,
    /* v0.5.1 通知个性化 */
    notifDaily: notifDaily, notifSmart: notifSmart, notifOverrides: notifOverrides,
    courseLeadMin: courseLeadMin, taskNotif: taskNotif,
    legacyTaskLeadHours: legacyTaskLeadHours, eventTypeLeadMin: eventTypeLeadMin,
    eventNotifLeadMin: eventNotifLeadMin,
    cleanOrphanOverrides: cleanOrphanOverrides, ensureNotifExtras: ensureNotifExtras,
    pruneEmptySemesters: pruneEmptySemesters,
    pruneDuplicateBuiltInTypes: pruneDuplicateBuiltInTypes,
    conflictPolicy: conflictPolicy, setConflictPolicy: setConflictPolicy,
    conflictList: conflictList, resolveConflict: resolveConflict, resolveAllConflicts: resolveAllConflicts,
    todoDaySum: todoDaySum,
    /* v0.4.1 软删除 + 回收站 */
    isDeleted: isDeleted, softDelete: softDelete, restore: restore, trashList: trashList,
    emptyTrash: emptyTrash, purgeTrashItem: purgeTrashItem, liveOnly: liveOnly, courseList: courseList, stampOf: stampOf,
    pruneTrash: pruneTrash,
    quickTodoList: quickTodoList, quickTodoRemove: quickTodoRemove, quickTodoRaw: quickTodoRaw,
  quickTodoById: quickTodoById, quickTodoUpsert: quickTodoUpsert, quickTodoToggle: quickTodoToggle,
    defaultPeriodTimes: defaultPeriodTimes, makePeriods: makePeriods
  };

  AR.Schedule = {
    weekNumber: weekNumber, expandWeeks: expandWeeks, weeksLabel: weeksLabel,
    periodRange: periodRange, dayItems: dayItems, nextItem: nextItem,
    blockOccurrence: blockOccurrence, blockOccurrences: blockOccurrences,
    ongoingItem: ongoingItem, weekItems: weekItems, conflicts: conflicts,
    mergeConsecutive: mergeConsecutive, sameWeekSet: sameWeekSet, decorate: decorate
  };

  /* ── 本地操作历史快照与单步操作日志（IndexedDB v2 + 内存兜底） ── */
  var HISTORY_DB = 'allegro_history_v1';
  var HISTORY_DB_VERSION = 2;
  var HISTORY_STORE = 'snapshots';
  var HISTORY_OPS_STORE = 'ops';
  var HISTORY_MAX_COUNT = 240;
  var HISTORY_MAX_AGE_MS = 7 * 86400 * 1000;
  var HISTORY_OPS_MAX_COUNT = 300;
  var HISTORY_OPS_MAX_AGE_MS = 14 * 86400 * 1000;
  var HISTORY_SYNC_ENTITIES = [
    'courses', 'blocks', 'overrides', 'events', 'tasks',
    'tasks2', 'longTasks', 'quickTodos', 'types', 'semesters'
  ];
  var HISTORY_OP_ENTITIES = [
    'courses', 'blocks', 'overrides', 'events', 'tasks',
    'tasks2', 'longTasks', 'quickTodos', 'teachers', 'locations',
    'periods', 'semesters', 'types'
  ];
  var HISTORY_SOFT_DELETE_ENTS = {
    courses: 1, blocks: 1, overrides: 1, events: 1, tasks: 1,
    tasks2: 1, longTasks: 1, quickTodos: 1, types: 1, semesters: 1
  };
  var HISTORY_ENT_LABEL = {
    courses: '课程', blocks: '时段', overrides: '单次调整', events: '日程',
    tasks: '作业', tasks2: '任务', longTasks: '长期任务', quickTodos: '速记',
    teachers: '教师', locations: '地点', periods: '节次', semesters: '学期', types: '日程类型'
  };
  var historyDbPromise = null;
  var historyMemList = [];
  var historyMemSeq = 1;
  var historyOpsMemList = [];
  var historyOpSeq = 1;
  var historyCommittedSnap = null;
  var historyLastOpId = '';
  var historySaveTimer = null;
  var historyBaselineDone = false;
  var historyApplying = false;
  var historyLastHash = '';
  var historyLastLabel = '';
  var historyLastRecordTs = 0;

  function fastStrHash(str) {
    var h1 = 0xdeadbeef ^ str.length;
    var h2 = 0x41c6ce57 ^ str.length;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16) + ':' + (h1 >>> 0).toString(16);
  }

  function snapshotSummaryOf(s) {
    if (!s) { return { courses: 0, blocks: 0, events: 0, tasks: 0, todos: 0, types: 0 }; }
    return {
      courses: liveOnly(s.courses || []).length,
      blocks: liveOnly(s.blocks || []).length,
      events: liveOnly(s.events || []).length,
      tasks: liveOnly(s.tasks || []).length,
      todos: liveOnly(s.tasks2 || []).length,
      types: liveOnly(s.types || []).length
    };
  }

  function stripTimestampsForDiff(rec) {
    var c = deepCopy(rec || {});
    delete c.updatedAt;
    delete c.createdAt;
    delete c.at;
    delete c.undo;
    return JSON.stringify(c);
  }

  function recKeyOf(entity, r) {
    if (!r) { return ''; }
    if (entity === 'types') { return String(r.key || r.id || ''); }
    if (entity === 'periods') { return String((r.semesterId || '') + ':' + (r.index != null ? r.index : (r.id || ''))); }
    return String(r.id || '');
  }

  function opRecDisplayLabel(entity, rec) {
    if (!rec) { return HISTORY_ENT_LABEL[entity] || entity; }
    if (entity === 'courses') { return rec.name || '未命名课程'; }
    if (entity === 'blocks') { return (rec.courseName || '时段') + ' ' + (WEEKDAY_NAMES[rec.weekday] || '') + ' ' + (rec.periodStart || '?') + '-' + (rec.periodEnd || '?') + '节'; }
    if (entity === 'overrides') {
      var oc = rec.courseId ? courseByIdAny(rec.courseId) : null;
      var ovTag = rec.type === 'cancel' ? '停课' : (rec.type === 'move' ? '调课' : (rec.type === 'makeup' || rec.type === 'add' ? '加课' : '单次调整'));
      return ((oc && oc.name) || '课程') + ' ' + (rec.date || '') + ' ' + ovTag;
    }
    if (entity === 'events') { return rec.title || '未命名日程'; }
    if (entity === 'tasks') { return rec.text || '作业'; }
    if (entity === 'tasks2') { return rec.text || '任务'; }
    if (entity === 'longTasks') { return rec.name || '长期任务'; }
    if (entity === 'quickTodos') { return rec.text || '速记'; }
    if (entity === 'teachers') { return rec.name || '教师'; }
    if (entity === 'locations') { return rec.raw || '地点'; }
    if (entity === 'semesters') { return rec.name || '学期'; }
    if (entity === 'types') { return rec.label || rec.key || '类型'; }
    if (entity === 'periods') { return '第 ' + (rec.index || '?') + ' 节'; }
    return HISTORY_ENT_LABEL[entity] || entity;
  }

  function diffRecordsForOp(beforeState, afterState) {
    var changes = [];
    var settingChanges = [];
    if (!beforeState || !afterState) { return { changes: changes, settingChanges: settingChanges }; }
    var ei, i, k;
    for (ei = 0; ei < HISTORY_OP_ENTITIES.length; ei++) {
      var ent = HISTORY_OP_ENTITIES[ei];
      var bArr = Array.isArray(beforeState[ent]) ? beforeState[ent] : [];
      var aArr = Array.isArray(afterState[ent]) ? afterState[ent] : [];
      var bMap = {}, aMap = {};
      for (i = 0; i < bArr.length; i++) {
        var bk = recKeyOf(ent, bArr[i]);
        if (bk) { bMap[bk] = bArr[i]; }
      }
      for (i = 0; i < aArr.length; i++) {
        var ak = recKeyOf(ent, aArr[i]);
        if (ak) { aMap[ak] = aArr[i]; }
      }
      for (k in aMap) {
        if (!Object.prototype.hasOwnProperty.call(aMap, k)) { continue; }
        var aRec = aMap[k], bRec = bMap[k];
        if (!bRec) {
          changes.push({ entity: ent, key: k, op: 'add', before: null, after: deepCopy(aRec), label: opRecDisplayLabel(ent, aRec) });
        } else if (stripTimestampsForDiff(bRec) !== stripTimestampsForDiff(aRec)) {
          var bDel = isDeleted(bRec), aDel = isDeleted(aRec);
          var opKind = (!bDel && aDel) ? 'delete' : ((bDel && !aDel) ? 'restore' : 'update');
          changes.push({ entity: ent, key: k, op: opKind, before: deepCopy(bRec), after: deepCopy(aRec), label: opRecDisplayLabel(ent, aRec) });
        }
      }
      for (k in bMap) {
        if (!Object.prototype.hasOwnProperty.call(bMap, k)) { continue; }
        if (!aMap[k]) {
          changes.push({ entity: ent, key: k, op: 'delete', before: deepCopy(bMap[k]), after: null, label: opRecDisplayLabel(ent, bMap[k]) });
        }
      }
    }
    var bSet = beforeState.settings || {}, aSet = afterState.settings || {};
    var seenS = {};
    for (k in bSet) { if (Object.prototype.hasOwnProperty.call(bSet, k)) { seenS[k] = 1; } }
    for (k in aSet) { if (Object.prototype.hasOwnProperty.call(aSet, k)) { seenS[k] = 1; } }
    for (k in seenS) {
      if (!Object.prototype.hasOwnProperty.call(seenS, k)) { continue; }
      var bs, as;
      try { bs = JSON.stringify(bSet[k]); } catch (e1) { bs = ''; }
      try { as = JSON.stringify(aSet[k]); } catch (e2) { as = ''; }
      if (bs !== as) {
        settingChanges.push({
          key: k,
          before: (bSet[k] === undefined ? null : deepCopy(bSet[k])),
          after: (aSet[k] === undefined ? null : deepCopy(aSet[k]))
        });
      }
    }
    return { changes: changes, settingChanges: settingChanges };
  }

  function inferOpCategory(changes, settingChanges) {
    var hasSched = false, hasEv = false, hasHw = false, hasTask = false;
    for (var i = 0; i < changes.length; i++) {
      var e = changes[i].entity;
      if (e === 'courses' || e === 'blocks' || e === 'overrides' || e === 'teachers' || e === 'locations' || e === 'periods' || e === 'semesters') { hasSched = true; }
      else if (e === 'events' || e === 'types') { hasEv = true; }
      else if (e === 'tasks') { hasHw = true; }
      else if (e === 'tasks2' || e === 'longTasks' || e === 'quickTodos') { hasTask = true; }
    }
    if (hasSched) { return 'schedule'; }
    if (hasEv) { return 'event'; }
    if (hasHw) { return 'homework'; }
    if (hasTask) { return 'task'; }
    if (settingChanges.length) { return 'settings'; }
    return 'other';
  }

  function inferOpScopeTag(cat, changes) {
    if (cat === 'schedule') {
      for (var i = 0; i < changes.length; i++) {
        if (changes[i].entity === 'overrides') {
          var r = changes[i].after || changes[i].before;
          if (r && r.type === 'cancel') { return '课表·停课'; }
          if (r && r.type === 'move') { return '课表·调课'; }
          return '课表·单次';
        }
      }
      for (var j = 0; j < changes.length; j++) {
        if (changes[j].entity === 'courses') { return '课表·整门'; }
        if (changes[j].entity === 'blocks') { return '课表·时段'; }
        if (changes[j].entity === 'semesters') { return '课表·学期'; }
        if (changes[j].entity === 'periods') { return '课表·节次'; }
      }
      return '课表';
    }
    if (cat === 'event') { return '日程'; }
    if (cat === 'homework') { return '作业'; }
    if (cat === 'task') { return '任务'; }
    if (cat === 'settings') { return '设置'; }
    return '其他';
  }

  function inferOpTitle(changes, settingChanges) {
    if (changes.length) {
      var c0 = changes[0];
      var verb = c0.op === 'add' ? '新增' : (c0.op === 'delete' ? '删除' : (c0.op === 'restore' ? '恢复' : '修改'));
      var base = verb + '「' + c0.label + '」';
      if (changes.length > 1) { return base + ' 等 ' + changes.length + ' 项'; }
      return base;
    }
    if (settingChanges.length) {
      return '更新设置（' + settingChanges.length + ' 项）';
    }
    return '数据改动';
  }

  function inferOpSummary(changes, settingChanges) {
    var parts = [];
    var limit = Math.min(3, changes.length);
    for (var i = 0; i < limit; i++) {
      var c = changes[i];
      var entName = HISTORY_ENT_LABEL[c.entity] || c.entity;
      var v = c.op === 'add' ? '新增 ' : (c.op === 'delete' ? '移除 ' : (c.op === 'restore' ? '恢复 ' : '变更 '));
      parts.push(v + entName + '：' + c.label);
    }
    if (changes.length > 3) { parts.push('其余 ' + (changes.length - 3) + ' 项'); }
    if (!parts.length && settingChanges.length) {
      parts.push('修改键：' + settingChanges.slice(0, 3).map(function (s) { return s.key; }).join('、'));
    }
    return parts.join(' · ');
  }

  function inferOpCourseId(changes) {
    for (var i = 0; i < changes.length; i++) {
      var c = changes[i];
      var r = c.after || c.before;
      if (!r) { continue; }
      if (c.entity === 'courses' && r.id) { return r.id; }
      if ((c.entity === 'blocks' || c.entity === 'overrides' || c.entity === 'tasks') && r.courseId) { return r.courseId; }
    }
    return '';
  }

  function inferOpTarget(changes) {
    if (!changes.length) { return null; }
    var c = changes[0];
    var r = c.after || c.before;
    if (!r || isDeleted(r)) { return null; }
    if (c.entity === 'overrides') {
      return { kind: 'session', courseId: r.courseId || '', blockId: r.blockId || '', overrideId: r.id || '', date: r.newDate || r.date || '' };
    }
    if (c.entity === 'blocks') {
      return { kind: 'block', courseId: r.courseId || '', blockId: r.id || '' };
    }
    if (c.entity === 'courses') {
      return { kind: 'course', courseId: r.id || '' };
    }
    if (c.entity === 'events') {
      return { kind: 'event', id: r.id || '', date: r.date || '' };
    }
    if (c.entity === 'tasks') {
      return { kind: 'homework', id: r.id || '' };
    }
    if (c.entity === 'tasks2') {
      return { kind: 'task', id: r.id || '' };
    }
    return null;
  }

  function diffSummary(targetState, currentState) {
    var cur = currentState || state || {};
    var tgt = targetState || {};
    var details = [];
    var totalChanges = 0;
    var NAMES = {
      courses: '课程', blocks: '时段', overrides: '调课', events: '日程',
      tasks: '作业', tasks2: '任务', longTasks: '长期任务', quickTodos: '速记',
      types: '类型', semesters: '学期'
    };
    var ei, i;
    for (ei = 0; ei < HISTORY_SYNC_ENTITIES.length; ei++) {
      var ent = HISTORY_SYNC_ENTITIES[ei];
      var curArr = Array.isArray(cur[ent]) ? cur[ent] : [];
      var tgtArr = Array.isArray(tgt[ent]) ? tgt[ent] : [];
      var curMap = {}, tgtMap = {};
      for (i = 0; i < curArr.length; i++) {
        var ck = recKeyOf(ent, curArr[i]);
        if (ck) { curMap[ck] = curArr[i]; }
      }
      for (i = 0; i < tgtArr.length; i++) {
        var tk = recKeyOf(ent, tgtArr[i]);
        if (tk) { tgtMap[tk] = tgtArr[i]; }
      }
      var addedBack = 0, removedCur = 0, modified = 0;
      var k;
      for (k in curMap) {
        if (!Object.prototype.hasOwnProperty.call(curMap, k)) { continue; }
        var cRec = curMap[k], tRec = tgtMap[k];
        var cLive = !isDeleted(cRec);
        var tLive = !!(tRec && !isDeleted(tRec));
        if (cLive && !tLive) { removedCur++; }
        else if (!cLive && tLive) { addedBack++; }
        else if (cLive && tLive && stripTimestampsForDiff(cRec) !== stripTimestampsForDiff(tRec)) { modified++; }
      }
      for (k in tgtMap) {
        if (!Object.prototype.hasOwnProperty.call(tgtMap, k)) { continue; }
        if (!curMap[k] && !isDeleted(tgtMap[k])) { addedBack++; }
      }
      var entTotal = addedBack + removedCur + modified;
      if (entTotal > 0) {
        totalChanges += entTotal;
        details.push({
          entity: ent,
          label: NAMES[ent] || ent,
          addedBack: addedBack,
          removedCur: removedCur,
          modified: modified
        });
      }
    }
    var settingsChanged = false;
    try {
      settingsChanged = JSON.stringify(cur.settings || {}) !== JSON.stringify(tgt.settings || {});
      if (settingsChanged) { totalChanges += 1; }
    } catch (e) { }
    return {
      totalChanges: totalChanges,
      details: details,
      settingsChanged: settingsChanged
    };
  }

  function openHistoryDb() {
    if (historyDbPromise) { return historyDbPromise; }
    if (typeof indexedDB === 'undefined') {
      historyDbPromise = Promise.resolve(null);
      return historyDbPromise;
    }
    historyDbPromise = new Promise(function (resolve) {
      try {
        var req = indexedDB.open(HISTORY_DB, HISTORY_DB_VERSION);
        req.onupgradeneeded = function (ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(HISTORY_STORE)) {
            var os = db.createObjectStore(HISTORY_STORE, { keyPath: 'id', autoIncrement: true });
            os.createIndex('ts', 'ts', { unique: false });
          }
          if (!db.objectStoreNames.contains(HISTORY_OPS_STORE)) {
            var opOs = db.createObjectStore(HISTORY_OPS_STORE, { keyPath: 'id' });
            opOs.createIndex('ts', 'ts', { unique: false });
            opOs.createIndex('category', 'category', { unique: false });
          }
        };
        req.onsuccess = function (ev) { resolve(ev.target.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) {
        resolve(null);
      }
    });
    return historyDbPromise;
  }

  function pruneMemOps() {
    var cutoff = Date.now() - HISTORY_OPS_MAX_AGE_MS;
    historyOpsMemList = historyOpsMemList.filter(function (x) { return x && x.ts >= cutoff; });
    historyOpsMemList.sort(function (a, b) { return (b.ts - a.ts) || String(b.id).localeCompare(String(a.id)); });
    if (historyOpsMemList.length > HISTORY_OPS_MAX_COUNT) {
      historyOpsMemList = historyOpsMemList.slice(0, HISTORY_OPS_MAX_COUNT);
    }
  }

  function readAllOpsRaw() {
    return openHistoryDb().then(function (db) {
      if (!db) {
        pruneMemOps();
        return historyOpsMemList.slice();
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([HISTORY_OPS_STORE], 'readonly');
          var os = tx.objectStore(HISTORY_OPS_STORE);
          var out = [];
          var finish = function (arr) {
            // 把尚未落盘的内存新增项合并进来（防止刚保存立刻读取竞态）
            var seen = {};
            var i;
            for (i = 0; i < arr.length; i++) { if (arr[i] && arr[i].id) { seen[arr[i].id] = true; } }
            for (i = 0; i < historyOpsMemList.length; i++) {
              if (historyOpsMemList[i] && historyOpsMemList[i].id && !seen[historyOpsMemList[i].id]) {
                arr.push(historyOpsMemList[i]);
              }
            }
            arr.sort(function (a, b) { return (b.ts - a.ts) || String(b.id).localeCompare(String(a.id)); });
            resolve(arr);
          };
          if (os.getAll) {
            var g = os.getAll();
            g.onsuccess = function () { finish((g.result || []).slice()); };
            g.onerror = function () { pruneMemOps(); resolve(historyOpsMemList.slice()); };
          } else {
            var cur = os.openCursor();
            cur.onsuccess = function (ev) {
              var cursor = ev.target.result;
              if (cursor) { out.push(cursor.value); cursor.continue(); }
              else { finish(out); }
            };
            cur.onerror = function () { pruneMemOps(); resolve(historyOpsMemList.slice()); };
          }
        } catch (e) {
          pruneMemOps();
          resolve(historyOpsMemList.slice());
        }
      });
    });
  }

  function putOpRecord(opRec) {
    var replaced = false;
    for (var mi = 0; mi < historyOpsMemList.length; mi++) {
      if (historyOpsMemList[mi] && historyOpsMemList[mi].id === opRec.id) {
        historyOpsMemList[mi] = opRec;
        replaced = true;
        break;
      }
    }
    if (!replaced) { historyOpsMemList.unshift(opRec); }
    pruneMemOps();
    openHistoryDb().then(function (db) {
      if (!db) { return; }
      try {
        var tx = db.transaction([HISTORY_OPS_STORE], 'readwrite');
        var os = tx.objectStore(HISTORY_OPS_STORE);
        os.put(opRec);
        tx.oncomplete = function () {
          // 异步清理超限旧操作记录
          readAllOpsRaw().then(function (all) {
            var cutoff = Date.now() - HISTORY_OPS_MAX_AGE_MS;
            var delIds = [];
            for (var i = 0; i < all.length; i++) {
              if (i >= HISTORY_OPS_MAX_COUNT || (all[i].ts || 0) < cutoff) { delIds.push(all[i].id); }
            }
            if (!delIds.length) { return; }
            try {
              var tx2 = db.transaction([HISTORY_OPS_STORE], 'readwrite');
              var os2 = tx2.objectStore(HISTORY_OPS_STORE);
              for (var j = 0; j < delIds.length; j++) { os2.delete(delIds[j]); }
            } catch (e2) { }
          });
        };
      } catch (e) { }
    });
  }

  function _resetCommittedBaseline() {
    if (!state) { historyCommittedSnap = null; return; }
    try { historyCommittedSnap = deepCopy(state); } catch (e) { historyCommittedSnap = null; }
  }

  function recordOpFromCommit(opMeta) {
    if (historyApplying || !state) { return ''; }
    if (!historyCommittedSnap) {
      _resetCommittedBaseline();
      return '';
    }
    var diff = diffRecordsForOp(historyCommittedSnap, state);
    historyCommittedSnap = deepCopy(state);
    if (!diff.changes.length && !diff.settingChanges.length) { return ''; }
    var meta = opMeta || {};
    var cat = meta.category || inferOpCategory(diff.changes, diff.settingChanges);
    var opId = 'op_' + Date.now() + '_' + (historyOpSeq++);
    var opRec = {
      id: opId,
      ts: Date.now(),
      category: cat,
      scopeTag: meta.scopeTag || inferOpScopeTag(cat, diff.changes),
      title: meta.title || inferOpTitle(diff.changes, diff.settingChanges),
      summary: meta.summary || inferOpSummary(diff.changes, diff.settingChanges),
      courseId: meta.courseId || inferOpCourseId(diff.changes),
      target: meta.target || inferOpTarget(diff.changes),
      changes: diff.changes,
      settingChanges: diff.settingChanges,
      undone: false
    };
    historyLastOpId = opId;
    putOpRecord(opRec);
    return opId;
  }

  function findOpByIdSync(opId) {
    for (var i = 0; i < historyOpsMemList.length; i++) {
      if (historyOpsMemList[i] && historyOpsMemList[i].id === opId) { return historyOpsMemList[i]; }
    }
    return null;
  }

  function findOpById(opId) {
    var syncHit = findOpByIdSync(opId);
    if (syncHit) { return Promise.resolve(syncHit); }
    return readAllOpsRaw().then(function (all) {
      for (var i = 0; i < all.length; i++) {
        if (all[i] && all[i].id === opId) { return all[i]; }
      }
      return null;
    });
  }

  function findCurrentRec(entity, key) {
    var arr = Array.isArray(state && state[entity]) ? state[entity] : [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && recKeyOf(entity, arr[i]) === key) { return { rec: arr[i], idx: i }; }
    }
    return { rec: null, idx: -1 };
  }

  function computeOpConflicts(opRec, direction) {
    // direction === 'undo'：期望现状 === c.after；direction === 'redo'：期望现状 === c.before
    var conflicts = [];
    if (!opRec || !state) { return conflicts; }
    var changes = opRec.changes || [];
    for (var i = 0; i < changes.length; i++) {
      var c = changes[i];
      var expected = (direction === 'redo') ? c.before : c.after;
      var cur = findCurrentRec(c.entity, c.key).rec;
      if (!expected && (!cur || (HISTORY_SOFT_DELETE_ENTS[c.entity] && isDeleted(cur)))) { continue; }
      if (!expected || !cur || stripTimestampsForDiff(expected) !== stripTimestampsForDiff(cur)) {
        conflicts.push({
          entity: c.entity,
          key: c.key,
          label: c.label || HISTORY_ENT_LABEL[c.entity] || c.entity,
          currentUpdatedAt: (cur && (cur.updatedAt || cur.deletedAt)) || ''
        });
      }
    }
    return conflicts;
  }

  function applyOpChanges(opRec, direction) {
    var changes = opRec.changes || [];
    var settingChanges = opRec.settingChanges || [];
    var i, c, hit, targetRec, curRec, nextIso;
    for (i = 0; i < changes.length; i++) {
      c = changes[i];
      targetRec = (direction === 'redo') ? c.after : c.before;
      if (!Array.isArray(state[c.entity])) { state[c.entity] = []; }
      hit = findCurrentRec(c.entity, c.key);
      curRec = hit.rec;
      var baseIso = maxStampOf([
        curRec && curRec.updatedAt, curRec && curRec.deletedAt,
        targetRec && targetRec.updatedAt, targetRec && targetRec.deletedAt
      ]);
      nextIso = stampAfter(baseIso);
      if (!targetRec) {
        if (curRec) {
          if (HISTORY_SOFT_DELETE_ENTS[c.entity]) {
            curRec.deletedAt = nextIso;
            curRec.updatedAt = nextIso;
            markDeleted(c.entity, curRec.id || curRec.key || c.key);
          } else {
            state[c.entity].splice(hit.idx, 1);
          }
        }
      } else {
        var copy = deepCopy(targetRec);
        if (copy.deletedAt) {
          copy.deletedAt = nextIso;
          copy.updatedAt = nextIso;
          if (HISTORY_SOFT_DELETE_ENTS[c.entity]) { markDeleted(c.entity, copy.id || copy.key || c.key); }
        } else {
          delete copy.deletedAt;
          copy.updatedAt = nextIso;
          if (HISTORY_SOFT_DELETE_ENTS[c.entity]) { clearTomb(c.entity, copy.id || copy.key || c.key); }
        }
        if (hit.idx >= 0) { state[c.entity][hit.idx] = copy; }
        else { state[c.entity].push(copy); }
      }
    }
    if (settingChanges.length) {
      if (!state.settings) { state.settings = defaultSettings(uid()); }
      if (!state.settingsMeta || typeof state.settingsMeta !== 'object') { state.settingsMeta = {}; }
      for (i = 0; i < settingChanges.length; i++) {
        var sc = settingChanges[i];
        var val = (direction === 'redo') ? sc.after : sc.before;
        var prevVal = (direction === 'redo') ? sc.before : sc.after;
        if (val === null || val === undefined) { delete state.settings[sc.key]; }
        else { state.settings[sc.key] = deepCopy(val); }
        var opTs = nextSettingsTs();
        state.settingsMeta[sc.key] = opTs;
        if (val && typeof val === 'object' && !Array.isArray(val) || prevVal && typeof prevVal === 'object' && !Array.isArray(prevVal)) {
          var oNew = (val && typeof val === 'object' && !Array.isArray(val)) ? val : {};
          var oOld = (prevVal && typeof prevVal === 'object' && !Array.isArray(prevVal)) ? prevVal : {};
          var sKeys = {}, sk;
          for (sk in oNew) { if (Object.prototype.hasOwnProperty.call(oNew, sk)) { sKeys[sk] = 1; } }
          for (sk in oOld) { if (Object.prototype.hasOwnProperty.call(oOld, sk)) { sKeys[sk] = 1; } }
          for (sk in sKeys) {
            if (!Object.prototype.hasOwnProperty.call(sKeys, sk)) { continue; }
            if (serializeSettingVal(oOld[sk]) === serializeSettingVal(oNew[sk])) { continue; }
            var mkOp = sc.key + '.' + sk;
            state.settingsMeta[mkOp] = opTs;
            if (isDeepSettingObj(sc.key, sk) && ((oNew[sk] && typeof oNew[sk] === 'object' && !Array.isArray(oNew[sk])) || (oOld[sk] && typeof oOld[sk] === 'object' && !Array.isArray(oOld[sk])))) {
              var dNew = (oNew[sk] && typeof oNew[sk] === 'object' && !Array.isArray(oNew[sk])) ? oNew[sk] : {};
              var dOld = (oOld[sk] && typeof oOld[sk] === 'object' && !Array.isArray(oOld[sk])) ? oOld[sk] : {};
              var dKeys = {}, dk;
              for (dk in dNew) { if (Object.prototype.hasOwnProperty.call(dNew, dk)) { dKeys[dk] = 1; } }
              for (dk in dOld) { if (Object.prototype.hasOwnProperty.call(dOld, dk)) { dKeys[dk] = 1; } }
              for (dk in dKeys) {
                if (!Object.prototype.hasOwnProperty.call(dKeys, dk)) { continue; }
                if (serializeSettingVal(dOld[dk]) !== serializeSettingVal(dNew[dk])) {
                  state.settingsMeta[mkOp + '.' + dk] = opTs;
                }
              }
            }
          }
        }
      }
    }
  }

  function execOpSync(opRec, direction, opts) {
    opts = opts || {};
    var wantUndone = (direction === 'undo');
    if (!!opRec.undone === wantUndone) { return { ok: false, message: wantUndone ? '该操作已撤销' : '该操作未处于撤销状态' }; }
    var conflicts = computeOpConflicts(opRec, direction);
    if (conflicts.length && !opts.force) {
      return { ok: false, needConfirm: true, conflicts: conflicts };
    }
    historyApplying = true;
    try {
      applyOpChanges(opRec, direction);
      opRec.undone = wantUndone;
      captureSettingsSnap(state);
      writeToStorageAndNotify();
    } finally {
      historyApplying = false;
    }
    _resetCommittedBaseline();
    putOpRecord(opRec);
    notifySideEffectsAfterSave();
    return { ok: true, op: opRec };
  }

  function listOps(opts) {
    opts = opts || {};
    var cat = opts.category || 'all';
    var cid = opts.courseId || '';
    var lim = Math.max(1, Number(opts.limit) || 120);
    return readAllOpsRaw().then(function (all) {
      var out = [];
      for (var i = 0; i < all.length && out.length < lim; i++) {
        var it = all[i];
        if (!it) { continue; }
        if (cat && cat !== 'all' && it.category !== cat) { continue; }
        if (cid && it.courseId !== cid) { continue; }
        if (opts.onlyActive && it.undone) { continue; }
        out.push(it);
      }
      return out;
    });
  }

  function undoOp(opId, opts) {
    var syncRec = findOpByIdSync(opId);
    if (syncRec) {
      var r = execOpSync(syncRec, 'undo', opts);
      return Promise.resolve(r);
    }
    return findOpById(opId).then(function (opRec) {
      if (!opRec) { return { ok: false, message: '找不到对应操作记录' }; }
      return execOpSync(opRec, 'undo', opts);
    });
  }

  function redoOp(opId, opts) {
    var syncRec = findOpByIdSync(opId);
    if (syncRec) {
      var r = execOpSync(syncRec, 'redo', opts);
      return Promise.resolve(r);
    }
    return findOpById(opId).then(function (opRec) {
      if (!opRec) { return { ok: false, message: '找不到对应操作记录' }; }
      return execOpSync(opRec, 'redo', opts);
    });
  }

  function latestOpForCourse(courseId) {
    if (!courseId) { return null; }
    for (var i = 0; i < historyOpsMemList.length; i++) {
      var op = historyOpsMemList[i];
      if (op && !op.undone && op.courseId === courseId) { return op; }
    }
    return null;
  }

  function pruneMemHistory() {
    var cutoff = Date.now() - HISTORY_MAX_AGE_MS;
    historyMemList = historyMemList.filter(function (x) { return x && x.ts >= cutoff; });
    historyMemList.sort(function (a, b) { return b.ts - a.ts; });
    if (historyMemList.length > HISTORY_MAX_COUNT) {
      historyMemList = historyMemList.slice(0, HISTORY_MAX_COUNT);
    }
  }

  function readAllHistoryRaw() {
    return openHistoryDb().then(function (db) {
      if (!db) {
        pruneMemHistory();
        return historyMemList.slice();
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([HISTORY_STORE], 'readonly');
          var os = tx.objectStore(HISTORY_STORE);
          var out = [];
          if (os.getAll) {
            var g = os.getAll();
            g.onsuccess = function () {
              out = (g.result || []).slice();
              out.sort(function (a, b) { return (b.ts - a.ts) || (b.id - a.id); });
              resolve(out);
            };
            g.onerror = function () { resolve([]); };
          } else {
            var cur = os.openCursor();
            cur.onsuccess = function (ev) {
              var cursor = ev.target.result;
              if (cursor) { out.push(cursor.value); cursor.continue(); }
              else {
                out.sort(function (a, b) { return (b.ts - a.ts) || (b.id - a.id); });
                resolve(out);
              }
            };
            cur.onerror = function () { resolve([]); };
          }
        } catch (e) {
          resolve([]);
        }
      });
    });
  }

  function pruneDbHistory(db) {
    if (!db) { pruneMemHistory(); return Promise.resolve(); }
    return readAllHistoryRaw().then(function (all) {
      var cutoff = Date.now() - HISTORY_MAX_AGE_MS;
      var delIds = [];
      for (var i = 0; i < all.length; i++) {
        if (i >= HISTORY_MAX_COUNT || (all[i].ts || 0) < cutoff) {
          delIds.push(all[i].id);
        }
      }
      if (!delIds.length) { return; }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([HISTORY_STORE], 'readwrite');
          var os = tx.objectStore(HISTORY_STORE);
          for (var j = 0; j < delIds.length; j++) { os.delete(delIds[j]); }
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (e) { resolve(); }
      });
    });
  }

  function writeSnapshotRecord(label, forceSameHash) {
    if (!state) { return Promise.resolve(null); }
    var snapCopy;
    try {
      snapCopy = deepCopy(state);
    } catch (e) {
      return Promise.resolve(null);
    }
    var json = '';
    try { json = JSON.stringify(snapCopy); } catch (e2) { return Promise.resolve(null); }
    var hash = fastStrHash(json);
    var now = Date.now();
    if (!forceSameHash && hash === historyLastHash) {
      return Promise.resolve(null);
    }
    if (forceSameHash && hash === historyLastHash && label === historyLastLabel && (now - historyLastRecordTs) < 2000) {
      return Promise.resolve(null);
    }
    historyLastHash = hash;
    historyLastLabel = label || '自动记录';
    historyLastRecordTs = now;
    var rec = {
      ts: now,
      label: label || '自动记录',
      hash: hash,
      stateJson: json,
      summary: snapshotSummaryOf(snapCopy)
    };
    return openHistoryDb().then(function (db) {
      if (!db) {
        rec.id = historyMemSeq++;
        historyMemList.unshift(rec);
        pruneMemHistory();
        return rec;
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction([HISTORY_STORE], 'readwrite');
          var os = tx.objectStore(HISTORY_STORE);
          var req = os.add(rec);
          req.onsuccess = function (ev) { rec.id = ev.target.result; };
          tx.oncomplete = function () {
            pruneDbHistory(db).then(function () { resolve(rec); }, function () { resolve(rec); });
          };
          tx.onerror = function () { resolve(null); };
        } catch (e) {
          rec.id = historyMemSeq++;
          historyMemList.unshift(rec);
          pruneMemHistory();
          resolve(rec);
        }
      });
    });
  }

  function recordCheckpoint(label) {
    if (typeof clearTimeout === 'function' && historySaveTimer) { clearTimeout(historySaveTimer); }
    historySaveTimer = null;
    return writeSnapshotRecord(label || '操作前备份', true);
  }

  function _onSaveHistory(opMeta) {
    if (historyApplying) { return; }
    recordOpFromCommit(opMeta);
    if (typeof clearTimeout === 'function' && historySaveTimer) { clearTimeout(historySaveTimer); }
    if (typeof setTimeout === 'function') {
      historySaveTimer = setTimeout(function () {
        writeSnapshotRecord((opMeta && opMeta.title) || '自动记录', false);
      }, 1500);
    } else {
      historySaveTimer = null;
      writeSnapshotRecord((opMeta && opMeta.title) || '自动记录', false);
    }
  }

  function _scheduleBaseline() {
    if (historyBaselineDone) { return; }
    historyBaselineDone = true;
    _resetCommittedBaseline();
    readAllHistoryRaw().then(function (all) {
      if (!all.length) {
        writeSnapshotRecord('启动基线', true);
      } else {
        historyLastHash = all[0].hash || '';
        var curJson = '';
        try { curJson = JSON.stringify(state); } catch (e) { }
        if (curJson && fastStrHash(curJson) !== historyLastHash) {
          writeSnapshotRecord('启动基线', false);
        }
      }
    });
  }

  function listHistory(limit) {
    var lim = Math.max(1, Number(limit) || 40);
    return readAllHistoryRaw().then(function (all) {
      var out = [];
      for (var i = 0; i < all.length && out.length < lim; i++) {
        out.push({
          id: all[i].id,
          ts: all[i].ts,
          label: all[i].label || '自动记录',
          hash: all[i].hash || '',
          summary: all[i].summary || {}
        });
      }
      return out;
    });
  }

  function findTargetByWindow(msAgo) {
    var ms = Math.max(1000, Number(msAgo) || 30000);
    var cutoff = Date.now() - ms;
    return readAllHistoryRaw().then(function (all) {
      if (!all.length) { return { target: null, latest: null, totalCount: 0, clampedToOldest: false, diff: null }; }
      var chosen = null;
      for (var i = 0; i < all.length; i++) {
        if ((all[i].ts || 0) <= cutoff) {
          chosen = all[i];
          break;
        }
      }
      var clamped = false;
      if (!chosen) {
        chosen = all[all.length - 1];
        clamped = true;
      }
      var parsed = null;
      try { parsed = JSON.parse(chosen.stateJson); } catch (e) { parsed = null; }
      var diff = parsed ? diffSummary(parsed, state) : null;
      return {
        target: {
          id: chosen.id,
          ts: chosen.ts,
          label: chosen.label || '自动记录',
          summary: chosen.summary || {}
        },
        latest: { id: all[0].id, ts: all[0].ts, label: all[0].label || '自动记录' },
        totalCount: all.length,
        clampedToOldest: clamped,
        diff: diff
      };
    });
  }

  function previewSnapshot(id) {
    return readAllHistoryRaw().then(function (all) {
      var snap = null;
      for (var i = 0; i < all.length; i++) {
        if (String(all[i].id) === String(id)) { snap = all[i]; break; }
      }
      if (!snap) { return null; }
      var parsed = null;
      try { parsed = JSON.parse(snap.stateJson); } catch (e) { parsed = null; }
      return {
        id: snap.id,
        ts: snap.ts,
        label: snap.label || '自动记录',
        summary: snap.summary || {},
        diff: parsed ? diffSummary(parsed, state) : null
      };
    });
  }

  function maxStampOf(list) {
    var best = '';
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (s && String(s) > best) { best = String(s); }
    }
    return best;
  }

  function rollbackToSnapshot(id) {
    return readAllHistoryRaw().then(function (all) {
      var snap = null;
      for (var i = 0; i < all.length; i++) {
        if (String(all[i].id) === String(id)) { snap = all[i]; break; }
      }
      if (!snap || !snap.stateJson) {
        return { ok: false, message: '找不到对应快照' };
      }
      var curCopy = deepCopy(state);
      var parsed;
      try {
        parsed = migrate(JSON.parse(snap.stateJson), { skipOrphanCleanup: false });
      } catch (e) {
        return { ok: false, message: '快照解析失败' };
      }
      var diff = diffSummary(parsed, curCopy);
      // 回滚前自动保留一份当前状态备份，防误操作
      return writeSnapshotRecord('回滚前自动备份', true).then(function () {
        if (curCopy.device) { parsed.device = deepCopy(curCopy.device); }
        var tombs = dedupeTombstones(parsed.tombstones || []);
        var tombIdx = {};
        var ti;
        for (ti = 0; ti < tombs.length; ti++) {
          tombIdx[tombs[ti].entity + ':' + tombs[ti].id] = ti;
        }
        function addOrBumpTomb(ent, recId, minIso) {
          var k = ent + ':' + recId;
          var dIso = stampAfter(minIso);
          if (tombIdx[k] == null) {
            tombIdx[k] = tombs.length;
            tombs.push({ entity: ent, id: recId, deletedAt: dIso });
          } else if (String(dIso) > String(tombs[tombIdx[k]].deletedAt || '')) {
            tombs[tombIdx[k]].deletedAt = dIso;
          }
        }
        function dropTombFrom(ent, recId) {
          var k = ent + ':' + recId;
          if (tombIdx[k] != null) {
            tombs[tombIdx[k]] = null;
            delete tombIdx[k];
          }
        }
        for (var ei = 0; ei < HISTORY_SYNC_ENTITIES.length; ei++) {
          var ent = HISTORY_SYNC_ENTITIES[ei];
          var curArr = Array.isArray(curCopy[ent]) ? curCopy[ent] : [];
          var tgtArr = Array.isArray(parsed[ent]) ? parsed[ent] : [];
          var curMap = {}, tgtMap = {};
          var j;
          for (j = 0; j < curArr.length; j++) {
            var ck = recKeyOf(ent, curArr[j]);
            if (ck) { curMap[ck] = curArr[j]; }
          }
          for (j = 0; j < tgtArr.length; j++) {
            var tk = recKeyOf(ent, tgtArr[j]);
            if (tk) { tgtMap[tk] = tgtArr[j]; }
          }
          for (var ck2 in curMap) {
            if (!Object.prototype.hasOwnProperty.call(curMap, ck2)) { continue; }
            if (!tgtMap[ck2] && !(ent === 'types' && isBuiltInTypeKey(ck2))) {
              addOrBumpTomb(ent, curMap[ck2].id || ck2, maxStampOf([curMap[ck2].updatedAt, curMap[ck2].deletedAt]));
            }
          }
          for (j = 0; j < tgtArr.length; j++) {
            var tr = tgtArr[j];
            var rKey = recKeyOf(ent, tr);
            var cr = rKey ? curMap[rKey] : null;
            var changed = !cr || (isDeleted(tr) !== isDeleted(cr)) || (stripTimestampsForDiff(tr) !== stripTimestampsForDiff(cr));
            if (changed) {
              var baseIso = maxStampOf([tr.updatedAt, tr.deletedAt, cr && cr.updatedAt, cr && cr.deletedAt]);
              var nextIso = stampAfter(baseIso);
              tr.updatedAt = nextIso;
              if (tr.deletedAt) { tr.deletedAt = nextIso; }
              if (!isDeleted(tr) && rKey) { dropTombFrom(ent, tr.id || rKey); }
            }
          }
        }
        parsed.tombstones = tombs.filter(function (x) { return !!x; });
        if (Array.isArray(parsed.types)) { normalizeBuiltInTypes(parsed.types); }
        stripBuiltInTypeTombstones(parsed);

        // 对回滚后有变化的 settings 键补上最新 settingsMeta 时间戳，使下次云同步保留回滚结果
        parsed.settingsMeta = parsed.settingsMeta && typeof parsed.settingsMeta === 'object' ? parsed.settingsMeta : {};
        var stCur = curCopy.settings || {};
        var stTgt = parsed.settings || {};
        for (var pk = 0; pk < PERSONALIZE_KEYS.length; pk++) {
          var pKey = PERSONALIZE_KEYS[pk];
          var cv = stCur[pKey], tv = stTgt[pKey];
          if (tv == null || typeof tv !== 'object' || Array.isArray(tv)) {
            if (serializeSettingVal(cv) !== serializeSettingVal(tv)) {
              parsed.settingsMeta[pKey] = nextSettingsTs();
            }
            continue;
          }
          var seenF = {};
          var fk;
          for (fk in tv) { if (Object.prototype.hasOwnProperty.call(tv, fk)) { seenF[fk] = 1; } }
          if (cv && typeof cv === 'object') {
            for (fk in cv) { if (Object.prototype.hasOwnProperty.call(cv, fk)) { seenF[fk] = 1; } }
          }
          for (fk in seenF) {
            if (!Object.prototype.hasOwnProperty.call(seenF, fk)) { continue; }
            var fv1 = cv && typeof cv === 'object' ? cv[fk] : undefined;
            var fv2 = tv[fk];
            if (isDeepSettingObj(pKey, fk) && ((fv1 && typeof fv1 === 'object' && !Array.isArray(fv1)) || (fv2 && typeof fv2 === 'object' && !Array.isArray(fv2)))) {
              var d1 = (fv1 && typeof fv1 === 'object' && !Array.isArray(fv1)) ? fv1 : {};
              var d2 = (fv2 && typeof fv2 === 'object' && !Array.isArray(fv2)) ? fv2 : {};
              var seenSf = {}, sfk;
              for (sfk in d1) { if (Object.prototype.hasOwnProperty.call(d1, sfk)) { seenSf[sfk] = 1; } }
              for (sfk in d2) { if (Object.prototype.hasOwnProperty.call(d2, sfk)) { seenSf[sfk] = 1; } }
              for (sfk in seenSf) {
                if (!Object.prototype.hasOwnProperty.call(seenSf, sfk)) { continue; }
                if (serializeSettingVal(d1[sfk]) !== serializeSettingVal(d2[sfk])) {
                  parsed.settingsMeta[pKey + '.' + fk + '.' + sfk] = nextSettingsTs();
                }
              }
              continue;
            }
            if (serializeSettingVal(fv1) !== serializeSettingVal(fv2)) {
              parsed.settingsMeta[pKey + '.' + fk] = nextSettingsTs();
            }
          }
        }

        historyApplying = true;
        try {
          replaceState(parsed);
          captureSettingsSnap(state);
          writeToStorageAndNotify();
        } finally {
          historyApplying = false;
        }
        _resetCommittedBaseline();
        notifySideEffectsAfterSave();
        historyLastHash = fastStrHash(JSON.stringify(state));
        return { ok: true, ts: snap.ts, label: snap.label || '自动记录', diff: diff };
      });
    });
  }

  AR.History = {
    recordCheckpoint: recordCheckpoint,
    list: listHistory,
    findTargetByWindow: findTargetByWindow,
    previewSnapshot: previewSnapshot,
    diffSummary: diffSummary,
    rollbackToSnapshot: rollbackToSnapshot,
    listOps: listOps,
    undoOp: undoOp,
    redoOp: redoOp,
    latestOpForCourse: latestOpForCourse,
    lastOpId: function () { return historyLastOpId; },
    _onSave: _onSaveHistory,
    _scheduleBaseline: _scheduleBaseline,
    _resetCommittedBaseline: _resetCommittedBaseline
  };

  AR.Location = { navQuery: navQuery, navWebUrl: navWebUrl, normalizePlace: normalizePlace, trimToBuilding: trimToBuilding };
  AR.Prompt = { version: PROMPT_VERSION, text: PROMPT_TEXT };
})();
