/* ──────────────────────────────────────────────────────────────
   Allegro · 过渡动画注册表（AR.Motion）

   两个设计要点：
   ① **进和出是一件事**。今日页聚焦、弹窗这类"有进有出"的场景只占一行，
      样式里同时给出 in / out 参数 —— 以前放大和缩小是两个独立选项，
      很容易选成两套风格，一进一出像两个 App。
   ② 样式描述的是"内容相对栏框的姿态"：翻转、折纸、景深、扩散…
      栏框本身永远是真实几何补间（left/top/width/height），不做缩放变形，
      所以文字不会跟着被拉伸。

   开发者模式（长按底部「设置」）里可以逐场景换样式，改完立刻生效。
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

  /** 缓动家族：全部非线性（linear 只留给"无动画"这类特殊选择） */
  var EASE = {
    quint: 'cubic-bezier(.18,1,.28,1)',        // 强缓出，默认
    expo: 'cubic-bezier(.16,1,.30,1)',         // 更急的缓出
    soft: 'cubic-bezier(.40,0,.20,1)',         // 柔和进出
    emphasized: 'cubic-bezier(.05,.70,.10,1)', // Material emphasized
    ios: 'cubic-bezier(.32,.72,0,1)',          // iOS 风格
    snappy: 'cubic-bezier(.20,.90,.10,1)',     // 快速收尾
    spring: 'cubic-bezier(.34,1.42,.52,1)',    // 轻微回弹
    back: 'cubic-bezier(.28,1.30,.46,1)',      // 明显回弹
    gentle: 'cubic-bezier(.25,.80,.35,1)',
    tile: 'cubic-bezier(.20,.80,.20,1)',       // 磁贴式：先快后稳
    reveal: 'cubic-bezier(.45,0,.55,1)',       // 揭示式扩散：S 型，波前一路匀速走完
    quartOut: 'cubic-bezier(.17,.84,.44,1)',
    expoIn: 'cubic-bezier(.70,0,.84,0)',       // 缓入（用于"先离场"）
    overshoot: 'cubic-bezier(.22,1.35,.36,1)',
    linear: 'linear'
  };

  /**
   * 场景表。styles[].k 是存档键，name 是设置里显示的名字。
   * in / out 里可用字段：
   *   dur / ease      时长（ms）与曲线名
   *   content         内容层淡入方式：settle / rise / fade / none
   *   fx / fxDur / fxStagger   内容层特效（见 ui.js playContentFx）
   *   stagger         三栏错峰（ms）
   *   from / to       弹窗姿势：{ o 透明度, x, y, s 缩放, rot 旋转, rx 绕X, blur 模糊 }
   *   origin          弹窗变换原点；childStagger 内容逐条错峰
   */
  var SCENARIOS = {
    zoneFocus: {
      name: '今日页 · 卡片展开',
      default: 'rippleSpring',
      styles: [
        {
          k: 'rippleSpring', name: '自然缩放（默认）',
          in: { dur: 420, ease: 'emphasized', content: 'none' },
          out: { dur: 260, ease: 'quint', content: 'none' }
        },
        {
          k: 'spring', name: '轻弹展开',
          in: { dur: 520, ease: 'back', fx: 'settle', content: 'settle' },
          out: { dur: 300, ease: 'soft', content: 'settle' }
        },
        {
          k: 'fadeThrough', name: '淡入淡出',
          in: { dur: 340, ease: 'emphasized', content: 'fade' },
          out: { dur: 260, ease: 'emphasized', content: 'fade' }
        },
        {
          k: 'snap', name: '快速切换',
          in: { dur: 240, ease: 'snappy', content: 'none' },
          out: { dur: 200, ease: 'snappy', content: 'none' }
        },
        {
          k: 'tileFlip', name: '翻转展开', tile: true,
          in: { dur: 520, ease: 'tile', fx: 'hingeFlip', fxDur: 640, content: 'none' },
          out: { dur: 380, ease: 'tile', fx: 'hingeFlipOut', fxDur: 420, content: 'none' }
        },
        {
          k: 'instant', name: '无动画',
          in: { dur: 0, ease: 'linear', content: 'none' },
          out: { dur: 0, ease: 'linear', content: 'none' }
        }
      ]
    },
    contentIn: {
      name: '卡片内容出现',
      default: 'settle',
      styles: [
        { k: 'settle', name: '轻浮出现（默认）', dur: 300, ease: 'expo', y: 10, s: .986, hold: .45 },
        { k: 'fade', name: '淡入', dur: 240, ease: 'soft', y: 0, s: 1, hold: .6 },
        { k: 'slide', name: '侧向滑入', dur: 320, ease: 'ios', x: 28, y: 0, s: 1, hold: .5 },
        { k: 'tileFlip', name: '翻转出现', tile: true,
          dur: 420, ease: 'tile', fx: 'hingeFlip', fxDur: 560, content: 'none' },
        { k: 'none', name: '无动画', dur: 0 }
      ]
    },
    modal: {
      name: '弹窗开关',
      default: 'cascade',
      styles: [
        {
          k: 'cascade', name: '轻浮展开（默认）',
          in: { dur: 210, ease: 'emphasized', from: { o: 0, y: 10, s: 1 }, childStagger: 22 },
          out: { dur: 140, ease: 'soft', to: { o: 0, y: 5, s: 1 } }
        },
        {
          k: 'pop', name: '缩放弹出',
          in: { dur: 240, ease: 'expo', from: { o: 0, y: 12, s: .97 } },
          out: { dur: 170, ease: 'soft', to: { o: 0, y: 6, s: .98 } }
        },
        {
          k: 'sheet', name: '底部抽屉',
          in: { dur: 400, ease: 'ios', from: { o: 0, y: 120, s: 1 }, childStagger: 40 },
          out: { dur: 300, ease: 'emphasized', to: { o: 0, y: 130, s: 1 } }
        },
        {
          k: 'slideSide', name: '侧向滑入',
          in: { dur: 320, ease: 'ios', from: { o: 0, x: 60, s: 1 } },
          out: { dur: 240, ease: 'emphasized', to: { o: 0, x: 70, s: 1 } }
        },
        {
          k: 'tileFlip', name: '翻转弹出',
          in: { dur: 460, ease: 'tile', from: { o: 0, ry: 94, s: .94 }, origin: 'click', childStagger: 32 },
          out: { dur: 320, ease: 'tile', to: { o: 0, ry: 88, s: .96 }, origin: 'click' },
          tile: true
        },
        {
          k: 'none', name: '无动画',
          in: { dur: 0 }, out: { dur: 0 }
        }
      ]
    },
    viewIn: {
      name: '主页切页',
      default: 'focusDirCalm',
      styles: [
        { k: 'focusDirCalm', name: '轻移渐现（默认）', axis: 'auto', dir: true, dur: 300, headDur: 200, ease: 'ios', stagger: 18, maxSlots: 4, distX: 24, distY: 14, headDist: 10, y: 0, s: 0.986, op0: 0, headOp: 0, hold: 0.42 },
        { k: 'focusDirRise', name: '上浮渐现（原版）', axis: 'auto', dir: true, dur: 300, headDur: 200, ease: 'ios', stagger: 20, maxSlots: 4, distX: 10, distY: 10, headDist: 4, y: 8, s: 0.986, op0: 0, headOp: 0, hold: 0.42 },
        { k: 'coverSlide', name: '轻盈覆盖', cover: true, axis: 'auto', dir: true, dur: 260, ease: 'ios', inPct: 32, outPct: 18, op0: 0.15, outOp: 0.35, noShadow: true },
        { k: 'coverPush', name: '左右平推', cover: true, axis: 'auto', dir: true, dur: 280, ease: 'ios', inPct: 100, outPct: 100, op0: 1, outOp: 1, noShadow: true },
        { k: 'fade', name: '淡入', dur: 240, ease: 'soft', y: 0, headY: 0, stagger: 0, s: 1 },
        { k: 'tile', name: '翻转切入', dur: 460, ease: 'tile', y: 0, headY: 0, stagger: 55, s: 1,
          rx: -82, origin: 'center top', tile: true },
        { k: 'none', name: '无动画', dur: 0 }
      ]
    },
    listIn: {
      name: '列表出现',
      default: 'fade',
      styles: [
        { k: 'fade', name: '逐条淡入（默认）', dur: 180, ease: 'quint', stagger: 30, y: 0, s: 1 },
        { k: 'rise', name: '逐条上浮', dur: 260, ease: 'expo', stagger: 36, y: 12, s: .99 },
        { k: 'slide', name: '逐条滑入', dur: 260, ease: 'ios', stagger: 30, x: 22, s: 1 },
        { k: 'tile', name: '逐条翻转', dur: 320, ease: 'tile', stagger: 45, y: 0, s: 1,
          rx: -78, origin: 'center top', tile: true },
        { k: 'none', name: '无动画', dur: 0 }
      ]
    },
    dateSwitch: {
      name: '切换日期',
      default: 'settle',
      styles: [
        { k: 'settle', name: '轻移淡入（默认）', dir: true, dur: 440, ease: 'gentle', x: 12, y: 8, s: .994, o: .42 },
        { k: 'slideDir', name: '随方向滑入', dir: true, dur: 380, ease: 'expo', x: 26, s: .992, o: .2 },
        { k: 'fade', name: '原地淡入', dir: false, dur: 240, ease: 'soft', x: 0, y: 0, s: 1 },
        { k: 'tile', name: '翻转切换', dir: true, flip: true, dur: 380, ease: 'tile', x: 8, s: .99, tile: true },
        { k: 'none', name: '无动画', dir: false, dur: 0 }
      ]
    },
    themeSwitch: {
      name: '切换深浅色',
      default: 'auto',
      styles: [
        {
          k: 'auto', name: '自动（点击扩散 / 系统下扫）',
          dur: 420, ease: 'linear', fx: 'auto'
        },
        {
          k: 'ripple', name: '点击处扩散', dur: 420, ease: 'linear',
          fx: 'ripple', feather: 96
        },
        {
          k: 'sweepTop', name: '从顶部下扫', dur: 460, ease: 'linear',
          fx: 'sweep', feather: 96
        },
        {
          k: 'colorOnly', name: '纯渐变色', dur: 420, ease: 'quint', fx: 'none'
        },
        {
          k: 'cross', name: '整页淡入', dur: 380, ease: 'soft', fx: 'cross'
        },
        {
          k: 'none', name: '无动画', dur: 0, ease: 'linear', fx: 'none'
        }
      ]
    }
  };

  /** 旧存档键 → 新场景键（v0.2.7 之前放大/缩小、进入/退出是分开存的） */
  var LEGACY = {
    zoneFocus: ['zoneExpand', 'zoneCollapse'],
    modal: ['modalIn', 'modalOut']
  };

  var ORDER = ['zoneFocus', 'contentIn', 'dateSwitch', 'themeSwitch', 'modal', 'viewIn', 'listIn'];

  /** 全局磁贴风格已移除，始终返回 false 避免历史存档锁定 */
  function tileMode() {
    return false;
  }

  /** 某个场景里的磁贴样式（没有就是 null） */
  function tileStyleOf(scenario) {
    var sc = SCENARIOS[scenario];
    if (!sc) { return null; }
    for (var i = 0; i < sc.styles.length; i++) {
      if (sc.styles[i].tile === true) { return sc.styles[i]; }
    }
    return null;
  }

  function settings() {
    try { return AR.Store && AR.Store.get().settings; } catch (e) { return null; }
  }

  /* ── 流畅模式（设置 → 外观 → 流畅模式）─────────────────────────
     full 关闭：全部动效与光效（默认）
     lite 标准：砍掉开销大的光效 —— 质感模糊、模糊类特效、主题墨滴扩散，
          几何动效（翻转 / 折纸 / 错峰）全部保留
     min  深度：在标准之上再简化 3D 旋转、逐条错峰，时长收紧；
          功能完全不变，只是动画换便宜的等价物
     降级集中在 get() / pose() 两个出口做，调用方一行不用改。

     ⚠ 系统「减弱动画」（prefers-reduced-motion）**不是**流畅模式的一档：
     它只要求"少动、快结束"，不该关毛玻璃 / 光斑 / 贡献图配色 —— 那些是
     ui.js applyPerf() 根据 perfLevel() 挂 data-perf / data-glass 决定的。
     所以 perfLevel() 只读用户手动选的 perfMode；系统偏好单独由
     reduceMotion() 返回，且只在"压短时长 / 位移"的出口使用。 */
  var PERF_VALID = { full: 1, lite: 1, min: 1 };

  /** 系统「减弱动画」偏好（真布尔，和流畅模式无关）。缓存 MediaQueryList，
      每次读 .matches —— 运行中改系统设置也能立刻生效。 */
  var RM_QUERY = null;
  function systemReduceMotion() {
    if (typeof window === 'undefined' || !window.matchMedia) { return false; }
    if (!RM_QUERY) {
      try { RM_QUERY = window.matchMedia('(prefers-reduced-motion: reduce)'); } catch (e) { RM_QUERY = null; }
    }
    return !!(RM_QUERY && RM_QUERY.matches);
  }
  function reduceMotion() {
    var s = settings();
    if (s && s.appearance && s.appearance.reduceMotion === true) { return true; }
    return systemReduceMotion();
  }

  function perfLevel() {
    // 只认设置里的手动档位；系统减弱动画不再冒充 min（否则毛玻璃/光斑会被一起关掉）
    var s = settings();
    var v = s && s.appearance && s.appearance.perfMode;
    return PERF_VALID[v] ? v : 'full';
  }

  /** 模糊类 / 过曝类特效 → 便宜等价（lite 起生效）：zoom 是"缩放淡入"，无 filter */
  var FX_LITE = { depth: 'zoom', depthOut: 'zoomOut', spotlight: 'zoom' };
  /** 3D 翻折类特效 → 便宜等价（min 额外生效）；cascade / mosaic 靠 stagger=0 整组播，不换名 */
  var FX_MIN = {
    hingeFlip: 'zoom', hingeFlipOut: 'fade',
    foldX: 'zoom', foldXOut: 'fade',
    flipY: 'zoom', flipYOut: 'fade',
    axialZ: 'zoom', axialZOut: 'fade'
  };

  function copyOwn(src) {
    var out = {};
    for (var k in src) {
      if (Object.prototype.hasOwnProperty.call(src, k)) { out[k] = src[k]; }
    }
    return out;
  }

  /** 姿势对象降级：lite 去 blur，min 再去 3D 旋转（保留 o/x/y/s） */
  function cleanPose(p, lvl) {
    if (!p) { return p; }
    var out = copyOwn(p);
    delete out.blur;
    if (lvl === 'min') {
      delete out.rx;
      delete out.ry;
      delete out.rot;
    }
    return out;
  }

  /** 一个方向（in / out）的参数降级 */
  function degradeDir(d, lvl, scenario) {
    if (!d) { return d; }
    var out = copyOwn(d);
    if (out.from) { out.from = cleanPose(out.from, lvl); }
    if (out.to) { out.to = cleanPose(out.to, lvl); }
    delete out.blur;
    if (lvl !== 'full' && out.fx) {
      // 主题切换的 ripple / sweep 是整页墨滴光效（贵），聚焦场景的 ripple 只是缩放（便宜）
      if (scenario === 'themeSwitch') {
        if (lvl === 'min' || out.fx === 'ripple' || out.fx === 'sweep') { out.fx = 'none'; }
      } else {
        var map = (lvl === 'min') ? FX_MIN : FX_LITE;
        if (map[out.fx]) { out.fx = map[out.fx]; }
        else if (lvl === 'min' && FX_LITE[out.fx]) { out.fx = FX_LITE[out.fx]; }
      }
    }
    if (lvl === 'min') {
      // 无条件清零（哪怕原本没写这个字段 —— 调用方的默认值也要被压掉）
      out.stagger = 0;
      out.fxStagger = 0;
      out.childStagger = 0;
      if (out.flip) { out.flip = false; }
      if (out.dur > 240) { out.dur = 240; }
      if (out.fxDur > 260) { out.fxDur = 260; }
    }
    return out;
  }

  /**
   * 系统「减弱动画」专用：收紧时长与错峰，同时剥离 3D 翻折/旋转，
   * 把 tileFlip / hingeFlip / foldX 等大角度 3D 翻转退化为干净的淡入淡出，
   * 避免把 96° 旋转压缩进 160ms 反而更眩晕。
   */
  var FX_REDUCE = {
    hingeFlip: 'fade', hingeFlipOut: 'fade',
    foldX: 'fade', foldXOut: 'fade',
    flipY: 'fade', flipYOut: 'fade',
    axialZ: 'fade', axialZOut: 'fade',
    depth: 'fade', depthOut: 'fade',
    zoom: 'fade', zoomOut: 'fade',
    spotlight: 'fade', mosaic: 'fade'
  };
  function capTiming(d, scenario) {
    if (!d) { return d; }
    var out = copyOwn(d);
    if (out.dur > 150) { out.dur = 150; }
    if (out.fxDur > 150) { out.fxDur = 150; }
    out.stagger = 0;
    out.fxStagger = 0;
    out.childStagger = 0;
    if (out.flip) { out.flip = false; }
    if (scenario === 'themeSwitch' && (out.fx === 'ripple' || out.fx === 'sweep')) {
      out.fx = 'none';
      if (out.dur > 120) { out.dur = 120; }
    }
    if (out.fx && FX_REDUCE[out.fx]) { out.fx = FX_REDUCE[out.fx]; }
    delete out.rx;
    delete out.ry;
    delete out.rot;
    delete out.blur;
    if (out.from) { out.from = cleanPose(out.from, 'min'); }
    if (out.to) { out.to = cleanPose(out.to, 'min'); }
    return out;
  }

  /** 整个样式降级（dir() 走这里；dir() 本身基于 get()，自动继承） */
  function degrade(st, lvl, scenario) {
    if (!st) { return st; }
    if (lvl === 'full') {
      // 关闭流畅模式：原样返回；只有减少动态效果或系统减弱动画时收紧时长（不关毛玻璃）
      if (!reduceMotion()) { return st; }
      var soft = copyOwn(st);
      if (st.in) { soft.in = capTiming(st.in, scenario); }
      if (st.out) { soft.out = capTiming(st.out, scenario); }
      return capTiming(soft, scenario);
    }
    var out = copyOwn(st);
    if (st.in) { out.in = degradeDir(st.in, lvl, scenario); }
    if (st.out) { out.out = degradeDir(st.out, lvl, scenario); }
    // 扁平样式（contentIn / viewIn / listIn / dateSwitch / themeSwitch）
    out = degradeDir(out, lvl, scenario);
    // 手动选了 min 又开了减少动态效果：再压一档，仍然不动毛玻璃
    if (reduceMotion()) {
      if (out.in) { out.in = capTiming(out.in, scenario); }
      if (out.out) { out.out = capTiming(out.out, scenario); }
      out = capTiming(out, scenario);
    }
    return out;
  }

  function saved() {
    var s = settings();
    var m = s && s.appearance && s.appearance.motion;
    return (m && typeof m === 'object') ? m : {};
  }

  /** 取某个场景当前生效的样式定义（流畅模式下自动降级，返回副本） */
  function get(scenario) {
    var sc = SCENARIOS[scenario];
    if (!sc) { return null; }
    var store = saved();
    var st = null;
    // 全局磁贴风格优先：所有能"从点击处翻入"的场景统一用它
    if (tileMode()) {
      st = tileStyleOf(scenario);
    }
    if (!st) {
      var key = store[scenario];
      if (!key && LEGACY[scenario]) {
        for (var L = 0; L < LEGACY[scenario].length; L++) {
          if (store[LEGACY[scenario][L]]) { key = store[LEGACY[scenario][L]]; break; }
        }
      }
      if (!key) { key = sc.default; }
      for (var i = 0; i < sc.styles.length; i++) {
        if (sc.styles[i].k === key) { st = sc.styles[i]; break; }
      }
      if (!st) {
        for (i = 0; i < sc.styles.length; i++) {
          if (sc.styles[i].k === sc.default) { st = sc.styles[i]; break; }
        }
      }
      if (!st) { st = sc.styles[0]; }
    }
    return degrade(st, perfLevel(), scenario);
  }

  /** 取某个方向（in / out）的参数；缺一边就回落到另一边 */
  function dir(scenario, which) {
    var st = get(scenario);
    if (!st) { return null; }
    return st[which] || st[which === 'out' ? 'in' : 'out'] || null;
  }

  /** 按 k 取某个场景里的具体样式（主题切换的「自动」要靠它落到 ripple / sweepTop） */
  function styleOf(scenario, key) {
    var sc = SCENARIOS[scenario];
    if (!sc || !key) { return null; }
    for (var i = 0; i < sc.styles.length; i++) {
      if (sc.styles[i].k === key) { return degrade(sc.styles[i], perfLevel(), scenario); }
    }
    return null;
  }

  function set(scenario, key) {
    var sc = SCENARIOS[scenario];
    if (!sc) { return false; }
    var ok = false;
    for (var i = 0; i < sc.styles.length; i++) { if (sc.styles[i].k === key) { ok = true; } }
    if (!ok) { return false; }
    var s = settings();
    if (!s) { return false; }
    if (!s.appearance) { s.appearance = {}; }
    if (!s.appearance.motion || typeof s.appearance.motion !== 'object') { s.appearance.motion = {}; }
    s.appearance.motion[scenario] = key;
    if (LEGACY[scenario]) {
      for (var L = 0; L < LEGACY[scenario].length; L++) { delete s.appearance.motion[LEGACY[scenario][L]]; }
    }
    try { AR.Store.save(true); } catch (e) { }
    return true;
  }

  function reset() {
    var s = settings();
    if (!s || !s.appearance) { return; }
    s.appearance.motion = {};
    try { AR.Store.save(true); } catch (e) { }
  }

  /** 曲线名 → cubic-bezier 字符串 */
  function ease(name) { return EASE[name] || EASE.quint; }

  var _cubicCache = {};
  function _bezVal(t, a, b) {
    var u = 1 - t;
    return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t;
  }
  function _bezDeriv(t, a, b) {
    var u = 1 - t;
    return 3 * u * u * a + 6 * u * t * (b - a) + 3 * t * t * (1 - b);
  }
  function _parseCubic(str) {
    var cached = _cubicCache[str];
    if (cached !== undefined) { return cached; }
    var m = /cubic-bezier\(([^)]+)\)/.exec(str);
    if (!m) { _cubicCache[str] = null; return null; }
    var parts = m[1].split(',');
    if (parts.length < 4) { _cubicCache[str] = null; return null; }
    var arr = [parseFloat(parts[0]), parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])];
    _cubicCache[str] = arr;
    return arr;
  }

  /**
   * 在某个进度上求曲线值 —— 缓存解析后的控制点 + 4 步 Newton-Raphson + 二分兜底，
   * 消除每帧正则与临时数组分配（误差 < 1e-6）。
   */
  function cubicAt(nameOrCurve, p) {
    if (!(p > 0)) { return 0; }
    if (p >= 1) { return 1; }
    var str = EASE[nameOrCurve] || nameOrCurve || 'linear';
    var v = _parseCubic(str);
    if (!v) { return p; }                       // linear
    var x1 = v[0], y1 = v[1], x2 = v[2], y2 = v[3];
    var t = p;
    for (var n = 0; n < 4; n++) {
      var err = _bezVal(t, x1, x2) - p;
      if (Math.abs(err) < 1e-6) { return _bezVal(t, y1, y2); }
      var d = _bezDeriv(t, x1, x2);
      if (Math.abs(d) < 1e-5) { break; }
      t -= err / d;
      if (t <= 0 || t >= 1) { break; }
    }
    var lo = 0, hi = 1, mid = p;
    for (var i = 0; i < 16; i++) {
      mid = (lo + hi) * 0.5;
      if (_bezVal(mid, x1, x2) < p) { lo = mid; } else { hi = mid; }
    }
    return _bezVal(mid, y1, y2);
  }

  /**
   * 姿势 → WAAPI 关键帧。
   *   o 不透明度 / x,y 位移 / s 缩放 / rot 平面旋转 / rx 绕 X 轴 / blur 模糊
   * 缺省就是"原始状态"，所以同一个函数既描述进场起点，也描述退场终点。
   */
  function pose(p) {
    p = p || {};
    var lvl = perfLevel();
    var rm = reduceMotion();
    var tf = [];
    /**
     * 系统「减弱动画」：位移减半，并剥离 rx / ry / rot 与模糊，
     * 让 3D tileFlip / hingeFlip / foldX 干净退化为纯透明度过渡（不播 160ms 极速 96° 旋转）。
     */
    var damp = rm ? 0.5 : 1;
    var x = (p.x || 0) * damp, y = (p.y || 0) * damp;
    if (x || y) { tf.push('translate3d(' + x + 'px,' + y + 'px,0)'); }
    if (p.rx && lvl !== 'min' && !rm) { tf.push('perspective(900px) rotateX(' + p.rx + 'deg)'); }
    if (p.ry && lvl !== 'min' && !rm) { tf.push('perspective(760px) rotateY(' + p.ry + 'deg)'); }
    if (p.rot && lvl !== 'min' && !rm) { tf.push('rotate(' + p.rot + 'deg)'); }
    if (p.s != null && p.s !== 1 && !rm) { tf.push('scale(' + p.s + ')'); }
    if (!tf.length) { tf.push('none'); }
    var out = { opacity: p.o == null ? 1 : p.o, transform: tf.join(' ') };
    out.filter = (p.blur && lvl === 'full' && !rm) ? ('blur(' + p.blur + 'px)') : 'none';
    return out;
  }

  AR.Motion = {
    order: ORDER,
    table: SCENARIOS,
    legacy: LEGACY,
    perfLevel: perfLevel,
    reduceMotion: reduceMotion,
    systemReduceMotion: systemReduceMotion,
    ease: ease,
    cubicAt: cubicAt,
    easeTable: EASE,
    pose: pose,
    get: get,
    dir: dir,
    styleOf: styleOf,
    set: set,
    reset: reset,
    saved: saved,
    tileMode: tileMode,
    tileStyleOf: tileStyleOf,
    setTileMode: function () {
      var s = settings();
      if (!s) { return; }
      if (!s.appearance) { s.appearance = {}; }
      s.appearance.tileStyle = false;
      try { AR.Store.save(true); } catch (e) { }
    },
    /** 样式总数（开发者模式面板会显示，普通用户看不到） */
    count: function () {
      var n = 0;
      for (var i = 0; i < ORDER.length; i++) { n += SCENARIOS[ORDER[i]].styles.length; }
      return n;
    }
  };
})();
