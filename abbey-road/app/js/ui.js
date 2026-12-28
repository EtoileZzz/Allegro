/* ──────────────────────────────────────────────────────────────
   Allegro · 界面主体
   外壳导航 / 布局引擎（三预设 + 拖拽 + 聚焦态）/ 今日页 / 周表 / 毛玻璃弹窗
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

  var U = null;
  var S = null;
  var cursorDate = new Date();
  var currentView = 'today';
  var weekCursor = null;   // 周表当前周次
  var weekDaySel = null;   // 窄屏周表选中的星期（1-7）
  var weekPageMode = 'week';   // 周表页：week | month
  var weekMonthCursor = null;  // 周表页月视图：当前月份

  function $(id) { return document.getElementById(id); }
  function el(html) { var d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }

  /* ── 布局引擎 ─────────────────────────────────────────────── */

  var Layout = {
    el: null,
    preset: 'dual-horizontal',
    expanded: null,          // null | 'week' | 'today' | 'next'
    profileKey: 'wide',
    profiles: null
  };

  var monthCursor = null;    // 月视图当前月份（Date，取每月 1 号）
  var railScrollX = 0;       // 「本周概览」展开态横向滚动位置（跨重画保留）
  var weekZoneMode = 'week'; // 展开本周概览时的视图：week | month
  var conflictOpen = false;  // 周表页「冲突检测」是否展开
  var lastTodayKey = '';     // 上次渲染时「今天」是哪天，用于跨天/回前台时自动翻页
  var nextState = null;      // 「最近的课」当前画的是哪一节（倒计时定时刷新用）
  var nextTickTimer = null;  // 「最近的课」刷新定时器
  var lastPointer = { x: 0, y: 0 };   // 最近一次点按位置（「点击处扩散」这种以手势为原点的动画要用）

  document.addEventListener('pointerdown', function (ev) {
    lastPointer.x = ev.clientX;
    lastPointer.y = ev.clientY;
  }, true);

  /**
   * 尺寸一律用「占比（%）」而不再是像素。
   * 早期版本写死 px，在窄屏手机上会把另一栏挤成一条竖缝（文字竖排、错位），
   * 改成比例后任何屏幕宽度都不会塌陷，设置里的滑块也直接显示百分比。
   *
   *   dual-horizontal  ：next.w = 右侧「最近的课」宽度占比，week.h = 左上「本周概览」高度占比
   */
  var DEFAULT_PROFILES = {
    wide: { preset: 'dual-horizontal', week: { w: 34, h: 32 }, next: { w: 34, h: 34 } },
    medium: { preset: 'dual-horizontal', week: { w: 34, h: 32 }, next: { w: 40, h: 34 } },
    // 直板手机默认「左右」布局（左上：本周概览，左下：今日日程，右侧：最近的课）
    narrow: { preset: 'dual-horizontal', week: { w: 36, h: 30 }, next: { w: 44, h: 34 } }
  };

  function breakpointKey(w) {
    if (w >= 1024) { return 'wide'; }
    if (w >= 720) { return 'medium'; }
    return 'narrow';
  }

  function loadProfiles() {
    var raw = null;
    try { raw = localStorage.getItem(AR.Const.LAYOUT_KEY); } catch (e) { raw = null; }
    var p = raw ? JSON.parse(raw) : {};
    var out = {};
    var keys = ['wide', 'medium', 'narrow'];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var base = U.deepCopy(DEFAULT_PROFILES[k]);
      if (p && p[k]) {
        // 统一收口为左右分栏（dual-horizontal）
        base.preset = 'dual-horizontal';
        // 旧版本存的是像素（~200–400），比 90 大的值一律视为旧数据并回落到默认百分比
        if (p[k].week) {
          base.week = { w: asPercent(p[k].week.w, base.week.w), h: asPercent(p[k].week.h, base.week.h) };
        }
        if (p[k].next) {
          base.next = { w: asPercent(p[k].next.w, base.next.w), h: asPercent(p[k].next.h, base.next.h) };
        }
      }
      out[k] = base;
    }
    return out;
  }

  /** 把存的尺寸归一化成百分比：非法值 / 旧像素值都用默认值顶替 */
  function asPercent(v, fallback) {
    var n = Number(v);
    if (!isFinite(n) || n <= 0) { return fallback; }
    if (n > 90) { return fallback; }        // 旧版像素值
    return Math.round(U.clamp(n, 10, 90));
  }

  function saveProfiles() {
    try { localStorage.setItem(AR.Const.LAYOUT_KEY, JSON.stringify(Layout.profiles)); } catch (e) { }
  }

  function resolvedPreset() {
    return 'dual-horizontal';
  }

  /**
   * 左手模式：设置 → 布局与尺寸 里的开关。
   * 只对「左右」布局有意义（「上中下」本来就没有左右之分），
   * 打开后把整块版图左右镜像：「最近的课」到左边，本周概览 + 今日日程 到右边。
   */
  function leftHandOn() {
    return !!(S.settings && S.settings.layout && S.settings.layout.leftHand);
  }

  /**
   * 把算好的矩形整体左右镜像：x' = W - x - w。
   *
   * 为什么在矩形这一层做，而不是在 CSS 里 flex-direction: row-reverse：
   * 三栏的位置全由 rectsFor 算出来的像素矩形说了算（展开/收起只是换个矩形），
   * 所以镜像放在这里，展开态（左 70% / 右 30% 之类）也会一起跟着镜像，
   * 平移动画补的还是同一批矩形，不需要任何额外分支。
   */
  function mirrorRects(out, W) {
    for (var k in out) {
      if (!Object.prototype.hasOwnProperty.call(out, k)) { continue; }
      var r = out[k];
      if (!r) { continue; }
      r.x = Math.max(0, W - r.x - r.w);
    }
    return out;
  }

  function sizeOf(which) {
    return Layout.profiles[Layout.profileKey][which];
  }

  /**
   * 按「期望高度」分配纵向空间：保证每栏不低于最小值，总和等于 total，
   * 富余空间给弹性栏（通常是「今日日程」）。
   */
  function fitSizes(total, wants, mins, elastic) {
    var n = wants.length;
    var w = wants.slice(0);
    var sum = 0, i;
    for (i = 0; i < n; i++) { sum += w[i]; }
    if (sum > total) {
      var slack = 0;
      for (i = 0; i < n; i++) { slack += Math.max(0, w[i] - mins[i]); }
      var over = sum - total;
      if (slack > 0) {
        for (i = 0; i < n; i++) {
          var can = Math.max(0, w[i] - mins[i]);
          if (can > 0) { w[i] -= over * (can / slack); }
        }
      }
      var s2 = 0;
      for (i = 0; i < n; i++) { s2 += w[i]; }
      if (s2 > total && s2 > 0) {
        var k = total / s2;
        for (i = 0; i < n; i++) { w[i] = Math.max(64, w[i] * k); }
      }
    } else if (sum < total) {
      var idx = (elastic == null ? n - 1 : elastic);
      w[idx] += (total - sum);
    }
    var out = [];
    for (i = 0; i < n; i++) { out.push(Math.round(w[i])); }
    return out;
  }

  /**
   * 把百分比切成像素，最后一段吃掉取整误差，保证总和精确等于 total。
   */
  function pctParts(total, list) {
    var out = [], used = 0, i;
    for (i = 0; i < list.length - 1; i++) {
      out.push(Math.max(0, Math.round(total * list[i] / 100)));
      used += out[i];
    }
    out.push(Math.max(0, total - used));
    return out;
  }

  /**
   * 算出三栏的像素矩形 {x, y, w, h}（统一左右布局 dual-horizontal）。
   * 占比来源是设置里的滑块（百分比），宽窄屏共用同一套自适应逻辑。
   */
  function rectsFor(preset, ex, p, W, H) {
    var gap = Layout.gap;
    var out = {};
    // 左右（默认）：右侧「最近的课」上下通高，左上「本周概览」+ 左下「今日日程」
    var cw = Math.max(60, W - gap);
    var chh = Math.max(60, H - gap);
    /**
     * 右侧那栏给一个像素下限：窄屏（360–420dp 的直板机）上按百分比算只有
     * 150–180px，卡片里的字会一个词一行。这里保证它至少 MIN_R 宽，
     * 屏幕够宽时仍然完全按设置里的滑杆走。
     */
    var MIN_R = 196;
    var right = U.clamp(Number(p.next.w) || 38, 26, 62);
    if (W > 0 && W * right / 100 < MIN_R) {
      right = U.clamp(Math.round(MIN_R / W * 100), 26, 56);
    }
    var left = 100 - right;
    if (ex === 'week' || ex === 'today') { left = 70; right = 30; }
    else if (ex === 'next') { left = 32; right = 68; }
    var ws = pctParts(cw, [left, right]);
    var top = U.clamp(Number(p.week.h) || 32, 14, 72);
    var rows = [top, 100 - top];
    if (ex === 'week') { rows = [74, 26]; }
    else if (ex === 'today') { rows = [27, 73]; }
    else if (ex === 'next') { rows = [50, 50]; }
    var hs2 = pctParts(chh, rows);
    out.week = { x: 0, y: 0, w: ws[0], h: hs2[0] };
    out.today = { x: 0, y: hs2[0] + gap, w: ws[0], h: hs2[1] };
    out.next = { x: ws[0] + gap, y: 0, w: ws[1], h: H };
    // 左手模式：整体镜像（「最近的课」换到左侧）
    if (leftHandOn()) { mirrorRects(out, W); }
    return out;
  }

  /**
   * 展开态下，另外两栏里哪些要切成 compact（只留一行摘要）。
   *
   * 规则：被挤到"放不下完整内容"的宽度就 compact。
   * 早期版本只看预设不看宽度，结果直板手机上「本周概览」一展开，右侧
   * 「最近的课」只剩 30%（约 120px），卡片里的字一个一行，看起来就是排版错乱。
   * 现在按实际像素判断：够宽（平板/桌面）保留完整内容，不够宽就只留一行摘要。
   */
  function compactZones(ex, preset, availW) {
    var out = { week: false, today: false, next: false };
    if (!ex) { return out; }
    var W = Number(availW) || (Layout.el ? Layout.el.clientWidth : 1200) || 1200;
    var NEED = 250;                 // 完整内容至少需要的宽度（含内边距）
    out.week = (ex !== 'week');
    out.today = (ex !== 'today');
    // 左右布局：右栏在"别人展开"时只有 30%，自己展开时是 68%
    var rightPct = (ex === 'next') ? 68 : 30;
    out.next = (ex !== 'next') && (W * rightPct / 100 < NEED);
    return out;
  }

  /**
   * 应用布局：算出目标矩形 → 打标记 → 要么直接落位，要么走 GPU 合成补间。
   * 严格"先读后写"，消除同帧连续多次强制同步回流。
   */
  function applyLayout(animate, opts) {
    opts = opts || {};
    var el = Layout.el;
    if (!el) { return; }
    var vw = document.documentElement.clientWidth || window.innerWidth || 0;
    var W = el.clientWidth, H = el.clientHeight;
    if (!W || !H) { return; }                    // 视图隐藏时量不到尺寸，等下次 show()
    var weekNode = $('zoneWeek');
    var pad = weekNode ? (parseFloat(getComputedStyle(weekNode).paddingLeft) || 14) : 14;

    Layout.gap = vw && vw < 560 ? 10 : (vw && vw < 900 ? 12 : 14);
    var preset = resolvedPreset();
    Layout.preset = preset;
    var p = Layout.profiles[Layout.profileKey];
    var ex = Layout.expanded;
    var target = rectsFor(preset, ex, p, W, H);

    // 若调用方需要动态当前矩形，先在改写 DOM 前读好（先读后写）
    var from = animate ? (opts.from || currentRects()) : Layout.rects;

    el.style.setProperty('--layout-gap', Layout.gap + 'px');
    el.setAttribute('data-preset', preset);
    el.setAttribute('data-expand', ex || 'none');

    if (!opts.skipClasses) { updateZoneClasses(ex, preset); }
    applyZoneWidthClasses(target, pad);

    Layout.rects = target;
    if (animate && from && from.week && target.week && from.next && target.next) {
      morphRects(from, target, { collapse: !ex, expandKey: ex, snap: opts.snap || null });
    } else {
      setRects(target);
    }
  }

  function applyZoneWidthClasses(rects, knownPad) {
    var pad = knownPad;
    for (var k in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
      var z = $(ZONE_IDS[k]);
      var r = rects[k];
      if (!z || !r) { continue; }
      if (pad == null) { pad = parseFloat(getComputedStyle(z).paddingLeft) || 14; }
      var content = Math.max(0, r.w - 2 - pad * 2);
      var cls = content < 190 ? 'w-xs'
        : (content < 300 ? 'w-s'
          : (content < 470 ? 'w-m'
            : (content < 700 ? 'w-l' : 'w-xl')));
      var all = ['w-xs', 'w-s', 'w-m', 'w-l', 'w-xl'];
      for (var i = 0; i < all.length; i++) {
        if (all[i] === cls) { z.classList.add(cls); } else { z.classList.remove(all[i]); }
      }
    }
  }

  /** 读三栏"此刻真实"的布局矩形（含正在播放的补间），用于 FLIP 式接续动画 */
  function currentRects() {
    var host = Layout.el;
    if (!host) { return null; }
    var base = host.getBoundingClientRect();
    var out = {};
    for (var k in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
      var node = $(ZONE_IDS[k]);
      if (!node) { continue; }
      var r = node.getBoundingClientRect();
      out[k] = { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height };
    }
    return out;
  }

  /** 展开 / 收起 / compact 这些状态标记 + 栏头按钮图标 */
  function updateZoneClasses(ex, preset) {
    var compactMap = compactZones(ex, preset);
    var zones = { week: $('zoneWeek'), today: $('zoneToday'), next: $('zoneNext') };
    var rm = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
    for (var key in zones) {
      if (!Object.prototype.hasOwnProperty.call(zones, key)) { continue; }
      var z = zones[key];
      if (!z) { continue; }
      var isOpen = (ex === key);
      z.classList.toggle('expanded', isOpen);
      z.classList.toggle('dimmed', !!ex && !isOpen && !!compactMap[key]);
      z.classList.toggle('compact', !!compactMap[key]);
      if (isOpen) {
        z.style.setProperty('--fs-scale', String(+(fontScaleNum() * 1.06).toFixed(3)));
      } else {
        z.style.removeProperty('--fs-scale');
      }
      var btn = z.querySelector('.zone-toggle');
      if (btn) {
        var wasOpen = btn.getAttribute('data-open') === '1';
        btn.setAttribute('data-open', isOpen ? '1' : '0');
        btn.setAttribute('title', isOpen ? '收起' : (key === 'next' ? '展开详情' : (key === 'week' ? '展开本周' : '展开今日')));
        btn.setAttribute('aria-label', isOpen ? '收起' : (key === 'next' ? '展开详情' : (key === 'week' ? '展开本周' : '展开今日')));
        btn.innerHTML = isOpen
          ? '<svg class="zt-svg" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>'
          : '<svg class="zt-svg" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.2 2.8H2.8v3.4M9.8 13.2h3.4V9.8M2.8 2.8l4 4M13.2 13.2l-4-4" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        if (wasOpen !== isOpen && !rm && btn.animate) {
          btn.animate(
            [{ transform: 'rotate(-45deg) scale(.85)' }, { transform: 'rotate(0deg) scale(1)' }],
            { duration: 220, easing: 'cubic-bezier(.18,1,.28,1)' }
          );
        }
      }
    }
  }

  /** 取某一栏里的毛玻璃层（.zone-glass，负责所有模糊与底色） */
  function glassOf(node) {
    var k = node && node.firstElementChild;
    return (k && k.classList && k.classList.contains('zone-glass')) ? k : null;
  }

  /** 把矩形直接写到 DOM 上（无动画路径：首帧、窗口尺寸变化、滑块拖动） */
  function setRects(rects) {
    for (var k in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
      var node = $(ZONE_IDS[k]);
      var r = rects[k];
      if (!node || !r) { continue; }
      setRectsOne(node, r);
    }
  }

  /**
   * 展开 / 收起时的内容过渡：几何在长大，内容"浮"进去。
   * 只在 .zone-body 上动 opacity / transform —— 这一层没有毛玻璃，
   * 所以不会触发重排、也不会让 backdrop-filter 重算。
   * 用 WAAPI 而不是 CSS 类，连续点击时能稳定重播，也不会留下"半透明残留"。
   */
  function playZoneContent(next) {
    var speed = Number((S.settings.appearance && S.settings.appearance.animationSpeed) || 1) || 1;
    var style = AR.Motion ? AR.Motion.get('contentIn') : null;
    var zStyle = AR.Motion ? AR.Motion.dir('zoneFocus', next ? 'in' : 'out') : null;
    // 特效可以挂在"聚焦放大"样式上，也可以挂在"卡片内容"样式上（磁贴翻转两者都提供）
    var fx = (next && style && style.fx) || (zStyle && zStyle.fx);
    var skipFade = (style && !style.dur) || (zStyle && zStyle.content === 'none');
    if (skipFade && !fx) { return; }                 // 既不要淡入也没有特效 → 什么也不做
    var prevEx = arguments[1] || null;
    for (var k in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
      var node = $(ZONE_IDS[k]);
      if (!node) { continue; }
      var body = node.querySelector('.zone-body');
      if (!body || !body.animate) { continue; }
      if (body.__cAnim) { try { body.__cAnim.cancel(); } catch (e) { } body.__cAnim = null; }
      var isNext = next ? (k === next) : (k === prevEx);
      if (isNext && fx) { playContentFx(body, fx, zStyle, speed); }
      if (skipFade) { continue; }
      /**
       * 关键帧里 opacity 先冲到 1（默认 45% 处），剩下的时间只留给位移/缩放收尾：
       * 这样内容不会在整段动画里一直半透明 —— "内容淡入太慢"看起来像蒙了一层灰。
       */
      var m = style || { dur: isNext ? 300 : 220, ease: 'expo', y: 10, s: .986, hold: .45, x: 0 };
      var y = isNext ? (m.y || 0) : Math.min(m.y || 0, 4);
      var sc = isNext ? (m.s == null ? 1 : m.s) : 1;
      var hold = m.hold == null ? .5 : m.hold;
      var startOp = isNext ? .35 : .6;
      var frames = (sc === 1 && !y && !(m.x || 0))
        ? [{ opacity: startOp, offset: 0 }, { opacity: 1, offset: hold }, { opacity: 1, offset: 1 }]
        : [{ opacity: startOp, transform: 'translate3d(' + (m.x || 0) + 'px,' + y + 'px,0) scale(' + sc + ')', offset: 0 },
           { opacity: 1, transform: 'translate3d(0px,0px,0) scale(1)', offset: hold },
           { opacity: 1, transform: 'translate3d(0px,0px,0) scale(1)', offset: 1 }];
      body.__cAnim = body.animate(frames, {
        duration: Math.round((isNext ? m.dur : Math.min(m.dur, 240)) / speed),
        delay: isNext ? 30 : 0,
        easing: AR.Motion ? AR.Motion.ease(m.ease) : 'cubic-bezier(.16,1,.30,1)',
        fill: 'none'
      });
      body.__cAnim.onfinish = (function (b) { return function () { b.__cAnim = null; }; })(body);
    }
  }

  /**
   * 内容层的"大胆"特效（都用合成友好的 transform / opacity / filter）。
   *
   *   flipY      磁贴翻转：整层绕 Y 轴翻进来（微软 Live Tile 的观感）
   *   foldX      折纸展开：整层从上边缘翻开
   *   depth      景深推移：从放大 + 模糊推到清晰
   *   ripple     点击处扩散：以点按位置为原点放大展开
   *   spotlight  聚光显影：从过曝模糊收到清晰
   *   cascade    瀑布逐条：卡片一条条落下
   *   mosaic     磁贴拼合：卡片一块块拼上（带轻微旋转）
   *   带 Out 后缀的是收起方向
   */
  function playContentFx(body, fx, style, speed) {
    var dur = Math.round((style.fxDur || 440) / speed);
    // fxStagger 显式为 0（流畅模式·深度）时要当 0 用，不能被 || 吃回默认值
    var stagger = Math.round(((style.fxStagger != null ? style.fxStagger : 55)) / speed);
    var ease = AR.Motion ? AR.Motion.ease(style.ease) : 'cubic-bezier(.2,.8,.2,1)';
    /**
     * U10：frames 必须在函数顶部**只初始化一次**。
     * 以前 zoom / zoomOut 在 550 行就给它赋了关键帧，569 行又写了一句
     * `var frames = null;` —— 那是赋值语句（不是重复声明），把刚赋的关键帧清空，
     * 后面 612 行 `if (!frames) return` 直接返回：流畅模式下
     * depth / spotlight / flip / fold / hinge 全都没动画。
     */
    var kids, i, k, frames = null;

    /**
     * 磁贴翻转的关键：**轴放在你点的那个位置所在的那条边**。
     * 点右半屏 → 以右边缘为轴，从右往左翻进来；点左半屏则相反。
     * 再加上一点点缩放，读起来就是"从我点的卡片翻开、放大成这一栏"。
     */
    function hingeSide() {
      var r = body.getBoundingClientRect();
      if (!r.width) { return 'right'; }
      var px = (lastPointer.x || 0) - r.left;
      // 没有有效点按位置时（键盘回车 / 脚本触发）：按这一栏在屏幕上的左右位置猜
      if (px < -4 || px > r.width + 4) {
        return (r.left + r.width / 2) >= (window.innerWidth / 2) ? 'right' : 'left';
      }
      return px < r.width / 2 ? 'left' : 'right';
    }

    if (AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion()
      && (fx === 'hingeFlip' || fx === 'hingeFlipOut' || fx === 'foldX' || fx === 'foldXOut'
        || fx === 'flipY' || fx === 'flipYOut' || fx === 'axialZ' || fx === 'axialZOut'
        || fx === 'depth' || fx === 'depthOut' || fx === 'spotlight' || fx === 'mosaic')) {
      fx = 'fade';
    }
    if (fx === 'fade') {
      frames = [{ opacity: 0 }, { opacity: 1 }];
    } else if (fx === 'zoom' || fx === 'zoomOut') {
      // 流畅模式的便宜等价：只动 opacity / scale，无 filter、无 3D
      frames = (fx === 'zoom')
        ? [{ opacity: 0, transform: 'scale(1.06)' }, { opacity: 1, transform: 'scale(1)' }]
        : [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.94)' }];
    } else if (fx === 'cascade' || fx === 'mosaic') {
      kids = body.querySelectorAll('.strip, .info-cell, .next-hero, .card, .zone-compact, .ev-strip, .zone-tools');
      for (i = 0; i < kids.length; i++) {
        k = kids[i];
        if (!k.animate) { continue; }
        if (k.__fx) { try { k.__fx.cancel(); } catch (e) { } k.__fx = null; }
        var from = (fx === 'cascade')
          ? { opacity: 0, transform: 'translate3d(0,-24px,0)' }
          : { opacity: 0, transform: 'translate3d(0,16px,0) scale(.86) rotate(-2deg)' };
        var toFx = (fx === 'cascade')
          ? { opacity: 1, transform: 'translate3d(0px,0px,0)' }
          : { opacity: 1, transform: 'translate3d(0px,0px,0) scale(1) rotate(0deg)' };
        k.__fx = k.animate([from, toFx], {
          duration: dur, delay: i * stagger, easing: ease, fill: 'backwards'
        });
      }
      return;
    }

    var origin = 'center';
    if (fx === 'flipY') {
      origin = 'center';
      frames = [{ opacity: .15, transform: 'perspective(1100px) rotateY(-88deg)' }, { opacity: 1, transform: 'perspective(1100px) rotateY(0deg)' }];
    } else if (fx === 'flipYOut') {
      frames = [{ opacity: 1, transform: 'perspective(1100px) rotateY(0deg)' }, { opacity: 0, transform: 'perspective(1100px) rotateY(72deg)' }];
    } else if (fx === 'foldX') {
      origin = 'center top';
      frames = [{ opacity: .2, transform: 'perspective(1100px) rotateX(-78deg)' }, { opacity: 1, transform: 'perspective(1100px) rotateX(0deg)' }];
    } else if (fx === 'foldXOut') {
      origin = 'center top';
      frames = [{ opacity: 1, transform: 'perspective(1100px) rotateX(0deg)' }, { opacity: .15, transform: 'perspective(1100px) rotateX(64deg)' }];
    } else if (fx === 'depth') {
      frames = [{ opacity: .2, filter: 'blur(12px)', transform: 'scale(1.07)' }, { opacity: 1, filter: 'blur(0px)', transform: 'scale(1)' }];
    } else if (fx === 'depthOut') {
      frames = [{ opacity: 1, filter: 'blur(0px)', transform: 'scale(1)' }, { opacity: .2, filter: 'blur(10px)', transform: 'scale(.94)' }];
    } else if (fx === 'spotlight') {
      frames = [{ opacity: 0, filter: 'blur(16px) brightness(1.8)', transform: 'scale(1.02)' },
                { opacity: 1, filter: 'blur(0px) brightness(1)', transform: 'scale(1)', offset: .7 },
                { opacity: 1, filter: 'blur(0px) brightness(1)', transform: 'scale(1)' }];
    } else if (fx === 'ripple') {
      var r = body.getBoundingClientRect();
      origin = Math.round(lastPointer.x - r.left) + 'px ' + Math.round(lastPointer.y - r.top) + 'px';
      frames = [{ opacity: .25, transform: 'scale(.82)' }, { opacity: 1, transform: 'scale(1)' }];
    } else if (fx === 'hingeFlip' || fx === 'hingeFlipOut') {
      var side = hingeSide();
      origin = (side === 'left' ? '0%' : '100%') + ' 50%';
      var sign = (side === 'left' ? 1 : -1);
      frames = (fx === 'hingeFlip')
        ? [{ opacity: .18, transform: 'perspective(760px) rotateY(' + (sign * 96) + 'deg) scale(.94)' },
           { opacity: 1, transform: 'perspective(760px) rotateY(0deg) scale(1.005)', offset: .72 },
           { opacity: 1, transform: 'perspective(760px) rotateY(0deg) scale(1)' }]
        : [{ opacity: 1, transform: 'perspective(760px) rotateY(0deg) scale(1)' },
           { opacity: .18, transform: 'perspective(760px) rotateY(' + (sign * 88) + 'deg) scale(.95)' }];
    } else if (fx === 'axialZ') {
      // 共享轴：像"进入下一层"，内容从远处推近
      frames = [{ opacity: 0, transform: 'perspective(1200px) translate3d(0,0,-260px) scale(.9)' },
                { opacity: 1, transform: 'perspective(1200px) translate3d(0px,0px,0px) scale(1)' }];
    } else if (fx === 'axialZOut') {
      frames = [{ opacity: 1, transform: 'perspective(1200px) translate3d(0px,0px,0px) scale(1)' },
                { opacity: 0, transform: 'perspective(1200px) translate3d(0,0,180px) scale(1.06)' }];
    }
    if (!frames) { return; }
    if (body.__fx) { try { body.__fx.cancel(); } catch (e) { } body.__fx = null; }
    body.style.transformOrigin = origin;
    body.__fx = body.animate(frames, { duration: dur, easing: ease, fill: 'none' });
    body.__fx.onfinish = (function (b) {
      return function () { b.__fx = null; b.style.transformOrigin = ''; };
    })(body);
  }

  /** 切换布局预设（带一次轻量淡入，避免"跳版"） */
  function setPreset(name, silent) {
    S.settings.layout.preset = name;
    AR.Store.save();
    if (name !== 'auto') {
      Layout.profiles[Layout.profileKey].preset = name;
      saveProfiles();
    }
    // 预设切换也走同一套矩形补间：换布局是"长大/收缩"，不是整块闪一下
    applyLayout(true);
    AR.UI.renderSettings();
    if (!silent) { AR.Bridge.haptic('light', false); }
  }

  function setSize(which, axis, value) {
    var p = Layout.profiles[Layout.profileKey];
    p[which][axis] = Math.round(U.clamp(value, 10, 90));
    saveProfiles();
    applyLayout(false);          // 拖滑块要跟手，不做补间
  }

  var ZONE_IDS = { week: 'zoneWeek', today: 'zoneToday', next: 'zoneNext' };

  /**
   * 采集栏内共享元素 [data-fk] 坐标（相对 .zone border-box 左上角）。
   * 若存在整张周表 wk-table，仅采集 wk-table 本身，跳过内部子课程块，避免双重缩放。
   */
  function collectZoneFks(node, zoneRect) {
    var map = {};
    if (!node || !node.querySelector || !zoneRect) { return map; }
    var wkTbl = node.querySelector('.zone-body [data-fk="wk-table"]');
    if (wkTbl) {
      var wr = wkTbl.getBoundingClientRect();
      if (wr.width > 0 && wr.height > 0) {
        map['wk-table'] = {
          el: wkTbl,
          x: wr.left - zoneRect.left,
          y: wr.top - zoneRect.top,
          w: wr.width,
          h: wr.height,
          scaleFk: true
        };
      }
      return map;
    }
    var els = node.querySelectorAll('.zone-body [data-fk]');
    var count = 0;
    for (var i = 0; i < els.length && count < 16; i++) {
      var elNode = els[i];
      var key = elNode.getAttribute('data-fk');
      if (!key || Object.prototype.hasOwnProperty.call(map, key)) { continue; }
      var er = elNode.getBoundingClientRect();
      if (er.width <= 0 || er.height <= 0) { continue; }
      map[key] = {
        el: elNode,
        x: er.left - zoneRect.left,
        y: er.top - zoneRect.top,
        w: er.width,
        h: er.height,
        scaleFk: elNode.getAttribute('data-scale-fk') === '1'
      };
      count++;
    }
    return map;
  }

  /**
   * 改 DOM 前一次性批量读取三栏视觉矩形、compact 态、body 几何、共享元素与消失工具条坐标。
   */
  function snapshotZones() {
    var host = Layout.el;
    if (!host) { return null; }
    var base = host.getBoundingClientRect();
    var availW = host.clientWidth || base.width || 1200;
    var rects = {};
    var zones = {};
    for (var k in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
      var z = $(ZONE_IDS[k]);
      if (!z) { continue; }
      var zr = z.getBoundingClientRect();
      rects[k] = { x: zr.left - base.left, y: zr.top - base.top, w: zr.width, h: zr.height };
      var inner = z.querySelector('.zone-inner');
      var body = z.querySelector('.zone-body');
      var ir = inner ? inner.getBoundingClientRect() : zr;
      var br = body ? body.getBoundingClientRect() : ir;
      if (k === 'week' && body) {
        var prevWrap = body.querySelector('.wt-scroll');
        if (prevWrap) { railScrollX = prevWrap.scrollLeft; }
      }
      var extras = [];
      if (body && inner) {
        var extraEls = body.querySelectorAll('[data-zone-extra="1"]');
        for (var ei = 0; ei < extraEls.length; ei++) {
          var exEl = extraEls[ei];
          var exr = exEl.getBoundingClientRect();
          if (exr.width <= 0 || exr.height <= 0) { continue; }
          extras.push({
            el: exEl,
            left: exr.left - ir.left,
            top: exr.top - ir.top,
            width: exr.width,
            height: exr.height
          });
        }
      }
      zones[k] = {
        compact: z.classList.contains('compact'),
        wasCompact: z.classList.contains('compact'),
        bodyBox: {
          left: br.left - ir.left,
          top: br.top - ir.top,
          width: br.width,
          height: br.height
        },
        fks: collectZoneFks(z, zr),
        extras: extras,
        ghostEl: null,
        extraGhostEls: null
      };
    }
    return { availW: availW, rects: rects, zones: zones };
  }

  /**
   * 展开/收起某一栏（'week' | 'today' | 'next' | null）。
   * 严格先批量读快照 → 零克隆保全幽灵层/待淡出工具条 → 更新状态与 DOM → GPU Counter-Scale 补间。
   */
  function setExpanded(zone) {
    if (Layout.expanded === zone) { zone = null; }   // 再点一次同一栏 = 收起
    var prevEx = Layout.expanded;
    var snap = snapshotZones();
    var nextCompactMap = compactZones(zone, 'dual-horizontal', snap ? snap.availW : 0);

    if (snap && snap.zones) {
      for (var k in ZONE_IDS) {
        if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
        var zNode = $(ZONE_IDS[k]);
        var zSnap = snap.zones[k];
        if (!zNode || !zSnap) { continue; }
        var nextCompact = !!nextCompactMap[k];
        var oldBody = zNode.querySelector('.zone-body');
        var weekStructFlip = (k === 'week') && ((prevEx === 'week') !== (zone === 'week'));
        if (oldBody && (zSnap.compact !== nextCompact || weekStructFlip) && oldBody.firstChild) {
          var ghost = document.createElement('div');
          ghost.className = 'zone-ghost' + (zSnap.compact ? ' is-compact' : '');
          ghost.setAttribute('aria-hidden', 'true');
          ghost.style.left = zSnap.bodyBox.left + 'px';
          ghost.style.top = zSnap.bodyBox.top + 'px';
          ghost.style.width = Math.max(40, zSnap.bodyBox.width) + 'px';
          ghost.style.height = Math.max(40, zSnap.bodyBox.height) + 'px';
          while (oldBody.firstChild) { ghost.appendChild(oldBody.firstChild); }
          zSnap.ghostEl = ghost;
        } else if (zSnap.compact === nextCompact && !nextCompact && zone !== k && zSnap.extras.length) {
          var exOut = [];
          for (var xi = 0; xi < zSnap.extras.length; xi++) {
            var item = zSnap.extras[xi];
            item.el.removeAttribute('data-zone-extra');
            item.el.classList.add('zone-extra-ghost');
            item.el.setAttribute('aria-hidden', 'true');
            item.el.style.left = item.left + 'px';
            item.el.style.top = item.top + 'px';
            item.el.style.width = item.width + 'px';
            item.el.style.height = item.height + 'px';
            if (item.el.parentNode) { item.el.parentNode.removeChild(item.el); }
            exOut.push(item.el);
          }
          zSnap.extraGhostEls = exOut;
        }
      }
    }

    Layout.expanded = zone;
    document.body.setAttribute('data-expand', zone || 'off');
    AR.Bridge.haptic(zone ? 'medium' : 'light', false);
    updateZoneClasses(zone, 'dual-horizontal');
    if (Layout.el && Layout.el.clientWidth > 0 && Layout.el.clientHeight > 0) {
      var preTarget = rectsFor('dual-horizontal', zone, Layout.profiles[Layout.profileKey], Layout.el.clientWidth, Layout.el.clientHeight);
      applyZoneWidthClasses(preTarget);
    }
    renderToday({ fromExpand: true });
    applyLayout(true, { from: snap ? snap.rects : null, snap: snap, skipClasses: true });

    var zStyle = AR.Motion ? AR.Motion.dir('zoneFocus', zone ? 'in' : 'out') : null;
    var cStyle = AR.Motion ? AR.Motion.get('contentIn') : null;
    if ((zStyle && (zStyle.fx || (zStyle.content && zStyle.content !== 'none')))
      || (cStyle && cStyle.fx)) {
      playZoneContent(zone, prevEx);
    }
    syncDayPillSoon();
  }

  function sameRect(a, b) {
    return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
      && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5;
  }

  /**
   * 收尾：取消所有外框/Counter-Scale/共享元素/幽灵层动画并恢复自然排版状态。
   */
  function clearMorph(node) {
    if (!node) { return; }
    node.classList.remove('zone-morphing');
    if (node.__morph) { try { node.__morph.cancel(); } catch (e) { } node.__morph = null; }
    node.style.transform = '';
    if (node.__frozenInner) {
      var f = node.__frozenInner;
      node.__frozenInner = null;
      f.style.position = '';
      f.style.left = '';
      f.style.top = '';
      f.style.width = '';
      f.style.height = '';
      f.style.flex = '';
    }
    var inner = node.querySelector ? node.querySelector('.zone-inner') : null;
    if (inner) {
      if (inner.__cScale) { try { inner.__cScale.cancel(); } catch (e) { } inner.__cScale = null; }
      inner.style.transform = '';
      inner.style.transformOrigin = '';
      var head = inner.querySelector('.zone-head');
      if (head) { head.style.width = ''; }
      var headR = inner.querySelector('.zone-head-right');
      if (headR) {
        if (headR.__hAnim) { try { headR.__hAnim.cancel(); } catch (e) { } headR.__hAnim = null; }
        var badge = headR.querySelector('.zone-badge');
        if (badge && badge.__badgeAnim) { try { badge.__badgeAnim.cancel(); } catch (e) { } badge.__badgeAnim = null; }
      }
      var body = inner.querySelector('.zone-body');
      if (body) {
        if (body.__bAnim) { try { body.__bAnim.cancel(); } catch (e) { } body.__bAnim = null; }
        body.style.width = '';
        body.style.height = '';
        body.style.flex = '';
        body.style.boxSizing = '';
        body.style.paddingRight = '';
        body.style.transformOrigin = '';
        var fks = body.querySelectorAll('[data-fk], [data-zone-extra]');
        for (var i = 0; i < fks.length; i++) {
          if (fks[i].__fkAnim) { try { fks[i].__fkAnim.cancel(); } catch (e) { } fks[i].__fkAnim = null; }
          fks[i].style.transformOrigin = '';
        }
      }
    }
    if (node.__morphGhost) {
      if (node.__morphGhost.__gAnim) { try { node.__morphGhost.__gAnim.cancel(); } catch (e) { } }
      if (node.__morphGhost.parentNode) { node.__morphGhost.parentNode.removeChild(node.__morphGhost); }
      node.__morphGhost = null;
    }
    if (node.__extraGhosts && node.__extraGhosts.length) {
      for (var j = 0; j < node.__extraGhosts.length; j++) {
        var eg = node.__extraGhosts[j];
        if (eg.__egAnim) { try { eg.__egAnim.cancel(); } catch (e) { } }
        if (eg.parentNode) { eg.parentNode.removeChild(eg); }
      }
      node.__extraGhosts = null;
    }
    var gl = glassOf(node);
    if (gl) {
      if (gl.__glassAnim) { try { gl.__glassAnim.cancel(); } catch (e) { } gl.__glassAnim = null; }
      gl.style.transform = '';
    }
  }

  /**
   * 单栏落位（无动画）：矩形 + 玻璃层 + 内容层都回到自然状态。
   */
  function setRectsOne(node, r) {
    clearMorph(node);
    node.style.left = r.x + 'px';
    node.style.top = r.y + 'px';
    node.style.width = r.w + 'px';
    node.style.height = r.h + 'px';
    var gl = glassOf(node);
    if (gl) {
      gl.style.left = '';
      gl.style.top = '';
      gl.style.width = '';
      gl.style.height = '';
      gl.style.transform = '';
    }
  }

  /**
   * 采样 20 帧 Counter-Scale 关键帧：围绕 .zone 原点精确抵消外框 scale，保持内部 1:1 无文字压扁。
   */
  function buildCounterScaleFrames(sx0, sy0, sx1, sy1, easeName) {
    var kf = [];
    var steps = 32;
    for (var i = 0; i <= steps; i++) {
      var u = i / steps;
      var e = (AR.Motion && AR.Motion.cubicAt)
        ? AR.Motion.cubicAt(easeName, u)
        : (1 - Math.pow(1 - u, 3));
      var curSx = Math.max(0.05, sx0 + (sx1 - sx0) * e);
      var curSy = Math.max(0.05, sy0 + (sy1 - sy0) * e);
      kf.push({
        offset: u,
        transform: 'scale(' + (1 / curSx).toFixed(4) + ',' + (1 / curSy).toFixed(4) + ')'
      });
    }
    return kf;
  }

  /**
   * 聚焦放大 / 收起：全端 GPU Max-Box Counter-Scale 合成 + 全元素同步联动 + 零克隆交错溶解。
   */
  function morphRects(from, to, opts) {
    opts = opts || {};
    var speed = Number((S.settings.appearance && S.settings.appearance.animationSpeed) || 1) || 1;
    var collapse = !!opts.collapse;
    var style = AR.Motion ? AR.Motion.dir('zoneFocus', collapse ? 'out' : 'in') : null;
    var dur = Math.round(((style && style.dur != null) ? style.dur : (collapse ? 260 : 420)) / speed);
    var easeName = (style && style.ease) || (collapse ? 'quint' : 'emphasized');
    var ease = AR.Motion ? AR.Motion.ease(easeName) : 'cubic-bezier(.05,.70,.10,1)';
    if (!dur) {
      setRects(to);
      return;
    }

    var snap = opts.snap || null;
    var useFlipSync = !(style && style.fx);
    var stagger = Math.round(((style && style.stagger) || 0) / speed);
    var extraOutDur = Math.round(130 / speed);

    /* 1) 读阶段：一次性量出需变形栏的边框/内边距/栏头高度 */
    var metricsMap = {};
    var activeKeys = [];
    for (var rk in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, rk)) { continue; }
      var rn = $(ZONE_IDS[rk]);
      var ra = from[rk], rb = to[rk];
      if (!rn || !ra || !rb) { continue; }
      if (sameRect(ra, rb) || !rn.animate) {
        setRectsOne(rn, rb);
        continue;
      }
      var rcs = getComputedStyle(rn);
      var rHead = rn.querySelector('.zone-head');
      var rInner = rn.querySelector('.zone-inner');
      var rBody = rn.querySelector('.zone-body');
      var padL = parseFloat(rcs.paddingLeft) || 0;
      var padR = parseFloat(rcs.paddingRight) || padL;
      var padT = parseFloat(rcs.paddingTop) || 0;
      var padB = parseFloat(rcs.paddingBottom) || padT;
      var bL = parseFloat(rcs.borderLeftWidth) || 0;
      var bT = parseFloat(rcs.borderTopWidth) || 0;
      var bw = bL + (parseFloat(rcs.borderRightWidth) || 0);
      var bh = bT + (parseFloat(rcs.borderBottomWidth) || 0);
      metricsMap[rk] = {
        node: rn, a: ra, b: rb,
        inner: rInner, head: rHead, body: rBody,
        headR: rHead ? rHead.querySelector('.zone-head-right') : null,
        titleEl: rHead ? rHead.querySelector('.zone-title') : null,
        padL: padL, padR: padR, padT: padT, padB: padB, bw: bw, bh: bh,
        ox: padL + bL, oy: padT + bT, headGap: null
      };
      activeKeys.push(rk);
    }

    if (!activeKeys.length) { return; }

    /* 2) 写阶段：统一清上轮残留、设置 Max-Box Anchor、锁定终态宽度与挂回幽灵层 */
    for (var i = 0; i < activeKeys.length; i++) {
      var ak = activeKeys[i];
      var m = metricsMap[ak];
      var zNode = m.node;
      clearMorph(zNode);

      var mw = Math.max(m.a.w, m.b.w);
      var mh = Math.max(m.a.h, m.b.h);
      var contentW = Math.max(40, m.b.w - m.bw - m.padL - m.padR);

      zNode.classList.add('zone-morphing');
      zNode.style.left = m.b.x + 'px';
      zNode.style.top = m.b.y + 'px';
      zNode.style.width = mw + 'px';
      zNode.style.height = mh + 'px';

      if (m.inner) {
        m.inner.style.transformOrigin = (-m.ox) + 'px ' + (-m.oy) + 'px';
      }
      var extraClipR = m.padR || 0;
      if (m.head) { m.head.style.width = contentW + 'px'; }
      if (m.body) {
        m.body.style.boxSizing = 'border-box';
        m.body.style.paddingRight = extraClipR ? (extraClipR + 'px') : '';
        m.body.style.width = (contentW + extraClipR) + 'px';
        m.body.style.flex = 'none';
      }
      var zSnap = snap && snap.zones && snap.zones[ak];
      if (zSnap && zSnap.ghostEl && m.inner) {
        m.inner.appendChild(zSnap.ghostEl);
        zNode.__morphGhost = zSnap.ghostEl;
      }
      if (zSnap && zSnap.extraGhostEls && zSnap.extraGhostEls.length && m.inner) {
        for (var egi = 0; egi < zSnap.extraGhostEls.length; egi++) {
          m.inner.appendChild(zSnap.extraGhostEls[egi]);
        }
        zNode.__extraGhosts = zSnap.extraGhostEls;
      }
      m.mw = mw;
      m.mh = mh;
      m.contentW = contentW;
      m.zSnap = zSnap;
      m.isSameStruct = !!(zSnap && !zSnap.ghostEl && zSnap.compact === zNode.classList.contains('compact'));
    }

    /* 3) 第二次读阶段：在终态宽度下精确计算 head 高度与安全间距，锁定 body 高度后再批量采集共享元素 */
    for (var hIdx = 0; hIdx < activeKeys.length; hIdx++) {
      var hk = activeKeys[hIdx];
      var hm = metricsMap[hk];
      if (hm.head && hm.body) {
        var targetHeadUsed = (hm.head.offsetHeight || 28) + (parseFloat(getComputedStyle(hm.head).marginBottom) || 0);
        var bodyH = Math.max(40, hm.b.h - hm.bh - hm.padT - hm.padB - targetHeadUsed);
        hm.body.style.height = bodyH + 'px';
      }
      if (hm.titleEl && hm.headR) {
        var tr = hm.titleEl.getBoundingClientRect();
        var hrr = hm.headR.getBoundingClientRect();
        hm.headGap = hrr.left - tr.right;
      }
    }
    var newFksMap = {};
    if (useFlipSync && snap) {
      for (var j = 0; j < activeKeys.length; j++) {
        var fkKey = activeKeys[j];
        var fm = metricsMap[fkKey];
        if (!fm.isSameStruct) { continue; }
        newFksMap[fkKey] = collectZoneFks(fm.node, fm.node.getBoundingClientRect());
      }
    }

    /* 4) 动画启动阶段：在 WebKit 下先批量 flush 起点布局，再让 WAAPI 同批起跑 */
    for (var fIdx = 0; fIdx < activeKeys.length; fIdx++) {
      var fnNode = metricsMap[activeKeys[fIdx]].node;
      if (fnNode) { void fnNode.offsetWidth; }
    }
    var totalAnims = activeKeys.length;
    var finishedAnims = 0;
    for (var p = 0; p < activeKeys.length; p++) {
      var pk = activeKeys[p];
      var pm = metricsMap[pk];
      var node = pm.node, a = pm.a, b = pm.b;
      var delay = stagger * p;
      var dx = a.x - b.x, dy = a.y - b.y;
      var sx0 = Math.max(0.05, a.w / pm.mw), sy0 = Math.max(0.05, a.h / pm.mh);
      var sx1 = Math.max(0.05, b.w / pm.mw), sy1 = Math.max(0.05, b.h / pm.mh);

      node.__morph = node.animate(
        [
          { transform: 'translate3d(' + dx + 'px,' + dy + 'px,0) scale(' + sx0.toFixed(4) + ',' + sy0.toFixed(4) + ')' },
          { transform: 'translate3d(0,0,0) scale(' + sx1.toFixed(4) + ',' + sy1.toFixed(4) + ')' }
        ],
        { duration: dur, delay: delay, easing: ease, fill: 'both' }
      );
      if (pm.inner && pm.inner.animate) {
        pm.inner.__cScale = pm.inner.animate(
          buildCounterScaleFrames(sx0, sy0, sx1, sy1, easeName),
          { duration: dur, delay: delay, easing: 'linear', fill: 'both' }
        );
      }
      if (pm.headR && pm.headR.animate && Math.abs(a.w - b.w) > 1) {
        var rawShift = a.w - b.w;
        var maxLeft = (pm.headGap != null) ? Math.max(0, pm.headGap - 8) : Math.abs(rawShift);
        var shiftX = rawShift < 0 ? -Math.min(-rawShift, maxLeft) : rawShift;
        if (Math.abs(shiftX) > 1) {
          pm.headR.__hAnim = pm.headR.animate(
            [
              { transform: 'translate3d(' + shiftX.toFixed(1) + 'px,0,0)' },
              { transform: 'translate3d(0,0,0)' }
            ],
            { duration: dur, delay: delay, easing: ease, fill: 'both' }
          );
        }
      }
      if (pm.zSnap && pm.zSnap.wasCompact && !node.classList.contains('compact') && pm.headR) {
        var headBadge = pm.headR.querySelector('.zone-badge');
        if (headBadge && headBadge.animate) {
          headBadge.__badgeAnim = headBadge.animate(
            [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1, offset: 0.85 }, { opacity: 1, offset: 1 }],
            { duration: dur, delay: delay, easing: ease, fill: 'both' }
          );
        }
      }

      if (pm.zSnap && !pm.isSameStruct && node.__morphGhost && pm.body) {
        /* 异结构栏（compact 切换 / 本周概览折叠与展开）：微缩放 + 交错溶解 */
        var growing = (b.w * b.h) >= (a.w * a.h);
        var ghostCompact = node.__morphGhost.classList.contains('is-compact');
        var bodyCompact = node.classList.contains('compact');
        node.__morphGhost.style.transformOrigin = ghostCompact ? 'center center' : 'top center';
        node.__morphGhost.__gAnim = node.__morphGhost.animate(
          [
            { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' },
            { opacity: 0, transform: growing ? 'translate3d(0,-4px,0) scale(1.04)' : 'translate3d(0,4px,0) scale(0.96)' }
          ],
          { duration: Math.round(dur * 0.44), delay: delay, easing: 'ease-out', fill: 'forwards' }
        );
        node.__morphGhost.__gAnim.onfinish = (function (gEl, zRef) {
          return function () {
            if (gEl.parentNode) { gEl.parentNode.removeChild(gEl); }
            if (zRef.__morphGhost === gEl) { zRef.__morphGhost = null; }
          };
        })(node.__morphGhost, node);
        pm.body.style.transformOrigin = bodyCompact ? 'center center' : 'top center';
        var inTrans = growing ? 'translate3d(0,8px,0) scale(0.95)' : 'translate3d(0,-6px,0) scale(1.04)';
        pm.body.__bAnim = pm.body.animate(
          [
            { opacity: 0, transform: inTrans, offset: 0 },
            { opacity: 0, transform: inTrans, offset: 0.14 },
            { opacity: 1, transform: 'translate3d(0,0,0) scale(1)', offset: 0.85 },
            { opacity: 1, transform: 'translate3d(0,0,0) scale(1)', offset: 1 }
          ],
          { duration: dur, delay: delay, easing: ease, fill: 'both' }
        );
      } else if (pm.isSameStruct) {
        /* 同结构栏：消失工具条原地淡出 + 共享元素 FLIP + 新增工具条错峰淡入 */
        if (node.__extraGhosts && node.__extraGhosts.length) {
          for (var gi = 0; gi < node.__extraGhosts.length; gi++) {
            var egNode = node.__extraGhosts[gi];
            egNode.__egAnim = egNode.animate(
              [
                { opacity: 1, transform: 'translate3d(0,0,0)' },
                { opacity: 0, transform: 'translate3d(0,-4px,0)' }
              ],
              { duration: extraOutDur, delay: delay, easing: 'ease-out', fill: 'forwards' }
            );
            egNode.__egAnim.onfinish = (function (elOut, zRef) {
              return function () {
                if (elOut.parentNode) { elOut.parentNode.removeChild(elOut); }
                if (zRef.__extraGhosts) {
                  zRef.__extraGhosts = zRef.__extraGhosts.filter(function (x) { return x !== elOut; });
                }
              };
            })(egNode, node);
          }
        }
        if (useFlipSync && pm.zSnap && pm.zSnap.fks && pm.body) {
          var oldMap = pm.zSnap.fks;
          var curMap = newFksMap[pk] || {};
          for (var fk in curMap) {
            if (!Object.prototype.hasOwnProperty.call(curMap, fk)) { continue; }
            var prevFk = oldMap[fk], curFk = curMap[fk];
            if (!prevFk || !curFk) { continue; }
            var fx = prevFk.x - curFk.x, fy = prevFk.y - curFk.y;
            var fsx = curFk.w > 4 ? (prevFk.w / curFk.w) : 1;
            var fsy = curFk.h > 4 ? (prevFk.h / curFk.h) : 1;
            if (curFk.scaleFk && curFk.w > 4 && curFk.h > 4) {
              curFk.el.style.transformOrigin = '0 0';
              curFk.el.__fkAnim = curFk.el.animate(
                [
                  { transform: 'translate3d(' + fx.toFixed(1) + 'px,' + fy.toFixed(1) + 'px,0) scale(' + fsx.toFixed(4) + ',' + fsy.toFixed(4) + ')' },
                  { transform: 'translate3d(0,0,0) scale(1,1)' }
                ],
                { duration: dur, delay: delay, easing: ease, fill: 'both' }
              );
            } else if (Math.abs(fsx - 1) > 0.02) {
              curFk.el.style.transformOrigin = '0 0';
              curFk.el.__fkAnim = curFk.el.animate(
                [
                  { transform: 'translate3d(' + fx.toFixed(1) + 'px,' + fy.toFixed(1) + 'px,0) scale(' + fsx.toFixed(4) + ',1)' },
                  { transform: 'translate3d(0,0,0) scale(1,1)' }
                ],
                { duration: dur, delay: delay, easing: ease, fill: 'both' }
              );
            } else if (Math.abs(fx) > 1 || Math.abs(fy) > 1) {
              curFk.el.__fkAnim = curFk.el.animate(
                [
                  { transform: 'translate3d(' + fx.toFixed(1) + 'px,' + fy.toFixed(1) + 'px,0)' },
                  { transform: 'translate3d(0,0,0)' }
                ],
                { duration: dur, delay: delay, easing: ease, fill: 'both' }
              );
            }
          }
          var extrasIn = pm.body.querySelectorAll('[data-zone-extra="1"]');
          for (var eiIn = 0; eiIn < extrasIn.length; eiIn++) {
            extrasIn[eiIn].__fkAnim = extrasIn[eiIn].animate(
              [
                { opacity: 0, transform: 'translate3d(0,-6px,0)', offset: 0 },
                { opacity: 0, transform: 'translate3d(0,-6px,0)', offset: 0.16 },
                { opacity: 1, transform: 'translate3d(0,0,0)', offset: 1 }
              ],
              { duration: dur, delay: delay, easing: ease, fill: 'both' }
            );
          }
        }
      }

      node.__morph.onfinish = (function (target, rect) {
        return function () {
          setRectsOne(target, rect);
          finishedAnims++;
          if (finishedAnims >= totalAnims) { syncDayPillSoon(); }
        };
      })(node, b);
    }
  }

  /* ── 外壳：导航 / 视图切换 ───────────────────────────────── */

  /* ══════════════════════════════════════════════════════════════
     开发者工具（在开发者模式里可以随时开关，全部持久化）
       fps      帧率悬浮窗（看动效是否真掉帧）
       ripple   每次点按出现一个涟漪点（检查点击热区与命中位置）
       grid     8px 基线网格（对排版间距）
       outline  给所有盒子描边（看布局边界）
       slow     动画 0.25× 慢放（逐帧看动画曲线）
     关掉任何一项都立即恢复，不留残留节点/样式。
     ══════════════════════════════════════════════════════════════ */
  var DevTools = {
    flags: null,
    fpsNode: null,
    rafId: 0,
    lastT: 0,
    frames: 0
  };

  function devFlags() {
    var ap = S.settings.appearance;
    if (!ap.dev || typeof ap.dev !== 'object') { ap.dev = {}; }
    return ap.dev;
  }

  function devApply(persist) {
    var f = devFlags();
    document.body.classList.toggle('dev-outline', !!f.outline);
    document.body.classList.toggle('dev-grid', !!f.grid);
    if (f.fps) { devStartFps(); } else { devStopFps(); }
    if (persist) { AR.Store.save(true); }
  }

  function devStartFps() {
    if (DevTools.fpsNode) { return; }
    var n = el('<div class="dev-fps">-- fps</div>');
    document.body.appendChild(n);
    DevTools.fpsNode = n;
    DevTools.frames = 0;
    DevTools.lastT = performance.now();
    var step = function (t) {
      DevTools.frames++;
      if (t - DevTools.lastT >= 500) {
        var fps = Math.round(DevTools.frames * 1000 / (t - DevTools.lastT));
        n.textContent = fps + ' fps';
        n.classList.toggle('bad', fps < 50);
        DevTools.frames = 0;
        DevTools.lastT = t;
      }
      DevTools.rafId = requestAnimationFrame(step);
    };
    DevTools.rafId = requestAnimationFrame(step);
  }

  function devStopFps() {
    if (DevTools.rafId) { cancelAnimationFrame(DevTools.rafId); DevTools.rafId = 0; }
    if (DevTools.fpsNode && DevTools.fpsNode.parentNode) {
      DevTools.fpsNode.parentNode.removeChild(DevTools.fpsNode);
    }
    DevTools.fpsNode = null;
  }

  /** 点击涟漪：只在开发者模式里挂，别的用户完全不受影响 */
  document.addEventListener('pointerdown', function (ev) {
    if (!S || !S.settings || !S.settings.appearance) { return; }
    var f = (S.settings.appearance.dev) || {};
    if (!f.ripple) { return; }
    var dot = el('<span class="dev-ripple"></span>');
    dot.style.left = ev.clientX + 'px';
    dot.style.top = ev.clientY + 'px';
    document.body.appendChild(dot);
    if (dot.animate) {
      dot.animate(
        [{ transform: 'translate(-50%,-50%) scale(.4)', opacity: .85 },
         { transform: 'translate(-50%,-50%) scale(2.4)', opacity: 0 }],
        { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' }
      );
    }
    setTimeout(function () { if (dot.parentNode) { dot.parentNode.removeChild(dot); } }, 560);
  }, true);

  /** 诊断信息：复制成一段文本，方便反馈问题时贴给我 */
  function devDiagnostics() {
    var st = AR.Store.get();
    var info = {
      版本: AR.Const.APP_VERSION,
      屏幕: window.innerWidth + '×' + window.innerHeight + ' @' + (window.devicePixelRatio || 1) + 'x',
      断点: Layout.profileKey,
      布局: (S.settings.layout && S.settings.layout.preset) || '-',
      课程: (st.courses || []).length,
      时段: (st.blocks || []).length,
      覆盖: (st.overrides || []).length,
      学期: (AR.Store.semesterList ? AR.Store.semesterList().length : 0),
      节次表: (st.periods || []).length,
      质感模糊效果: S.settings.appearance.glassLevel,
      动画速度: S.settings.appearance.animationSpeed,
      磁贴风格: AR.Motion ? AR.Motion.tileMode() : false,
      配色方案: (S.settings.schedule && S.settings.schedule.colorScheme) || 'classic',
      动画样式: AR.Motion ? AR.Motion.saved() : {},
      开发者工具: devFlags(),
      自定义模块页: customTabCfg(),
      内存MB: (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : '-')
    };
    var text = Object.keys(info).map(function (k) { return k + '：' + JSON.stringify(info[k]); }).join('\n');
    AR.Bridge.copy(text);
    toast('诊断信息已复制');
  }

  var TAB_INDEX = { today: 0, week: 1, 'import': 2, custom: 2, settings: 3 };
  var activeViewTransition = null;

  function finishViewTransition() {
    var t = activeViewTransition;
    if (!t) { return; }
    activeViewTransition = null;
    if (t.timer) { clearTimeout(t.timer); t.timer = null; }
    if (t.inAnim) { try { t.inAnim.cancel(); } catch (e) { } }
    if (t.outAnim) { try { t.outAnim.cancel(); } catch (e) { } }
    if (t.mainEl) { t.mainEl.classList.remove('view-transitioning'); }
    if (t.leaving) {
      t.leaving.classList.remove('view-leaving', 'dir-x-pos', 'dir-x-neg', 'dir-y-pos', 'dir-y-neg');
      t.leaving.style.left = '';
      t.leaving.style.top = '';
      t.leaving.style.width = '';
      t.leaving.style.height = '';
      t.leaving.style.willChange = '';
      if (t.leaving.id !== 'view-' + currentView) { t.leaving.hidden = true; }
    }
    if (t.entering) {
      t.entering.classList.remove('view-entering', 'is-solid', 'dir-x-pos', 'dir-x-neg', 'dir-y-pos', 'dir-y-neg');
      t.entering.style.willChange = '';
    }
  }

  function playViewCover(prevEl, nextEl, prevBox, dirSign, m) {
    finishViewTransition();
    var mainEl = document.querySelector('.main');
    var railEl = document.querySelector('.rail');
    var isRail = railEl ? (railEl.offsetWidth > 0) : (document.documentElement.clientWidth >= 900);
    var rm = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
    var speed = motionSpeed();
    var dur = rm ? 140 : Math.round(((m && m.dur != null) ? m.dur : 260) / speed);
    var ease = AR.Motion ? AR.Motion.ease((m && m.ease) || 'ios') : 'cubic-bezier(.32,.72,0,1)';
    if (dur <= 0 || !nextEl.animate) {
      if (prevEl && prevEl.id !== 'view-' + currentView) { prevEl.hidden = true; }
      return;
    }

    var inPct = (m && m.inPct != null) ? m.inPct : 32;
    var outPct = (m && m.outPct != null) ? m.outPct : 18;
    var op0 = (m && m.op0 != null) ? m.op0 : 0.15;
    var outOp = (m && m.outOp != null) ? m.outOp : 0.35;
    var dSign = dirSign < 0 ? -1 : 1;

    var inTf, outTf, dirCls;
    if (rm) {
      inTf = 'translate3d(0,0,0)';
      outTf = 'translate3d(0,0,0)';
      dirCls = '';
      op0 = 0;
      outOp = 0;
    } else if (isRail) {
      inTf = 'translate3d(0,' + (dSign * inPct) + '%,0)';
      outTf = 'translate3d(0,' + (-dSign * outPct) + '%,0)';
      dirCls = dSign > 0 ? 'dir-y-pos' : 'dir-y-neg';
    } else {
      inTf = 'translate3d(' + (dSign * inPct) + '%,0,0)';
      outTf = 'translate3d(' + (-dSign * outPct) + '%,0,0)';
      dirCls = dSign > 0 ? 'dir-x-pos' : 'dir-x-neg';
    }

    if (mainEl) { mainEl.classList.add('view-transitioning'); }
    if (prevEl && prevBox) {
      prevEl.classList.add('view-leaving');
      prevEl.style.left = prevBox.l + 'px';
      prevEl.style.top = prevBox.t + 'px';
      prevEl.style.width = prevBox.w + 'px';
      prevEl.style.height = prevBox.h + 'px';
      prevEl.style.willChange = 'transform, opacity';
    }
    nextEl.classList.add('view-entering');
    if (m && m.solidBg) { nextEl.classList.add('is-solid'); }
    if (dirCls && !(m && m.noShadow)) { nextEl.classList.add(dirCls); }
    nextEl.style.willChange = 'transform, opacity';

    var outAnim = (prevEl && prevEl.animate) ? prevEl.animate(
      [
        { opacity: 1, transform: 'translate3d(0,0,0)' },
        { opacity: outOp, transform: outTf }
      ],
      { duration: dur, easing: ease, fill: 'both' }
    ) : null;
    var inAnim = nextEl.animate(
      [
        { opacity: op0, transform: inTf },
        { opacity: 1, transform: 'translate3d(0,0,0)' }
      ],
      { duration: dur, easing: ease, fill: 'both' }
    );
    if (outAnim && outAnim.pause) { outAnim.pause(); }
    if (inAnim && inAnim.pause) { inAnim.pause(); }

    var tok = {
      mainEl: mainEl, leaving: prevEl, entering: nextEl,
      inAnim: inAnim, outAnim: outAnim, timer: null
    };
    activeViewTransition = tok;
    function done() {
      if (activeViewTransition !== tok) { return; }
      finishViewTransition();
    }
    inAnim.onfinish = done;
    inAnim.oncancel = done;
    tok.timer = setTimeout(done, dur + 120);
    var startCover = function () {
      if (activeViewTransition !== tok) { return; }
      if (outAnim) { try { outAnim.play(); } catch (e) { } }
      if (inAnim) { try { inAnim.play(); } catch (e) { } }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(startCover);
    } else {
      startCover();
    }
  }

  function show(view) {
    var prevView = currentView;
    var dirSign = (TAB_INDEX[view] != null && TAB_INDEX[prevView] != null && TAB_INDEX[view] < TAB_INDEX[prevView]) ? -1 : 1;
    currentView = view;
    finishViewTransition();
    syncCustomTabNav();
    var vm = AR.Motion ? AR.Motion.get('viewIn') : null;
    var prevEl = (prevView && prevView !== view) ? $('view-' + prevView) : null;
    var viewEl = $('view-' + view);
    var useCover = !!(vm && vm.cover && prevEl && viewEl && !prevEl.hidden && viewEl.animate);
    var prevBox = useCover ? {
      l: prevEl.offsetLeft, t: prevEl.offsetTop,
      w: prevEl.offsetWidth, h: prevEl.offsetHeight
    } : null;

    var views = ['today', 'week', 'import', 'custom', 'settings'];
    for (var i = 0; i < views.length; i++) {
      var node = $('view-' + views[i]);
      if (node) { node.hidden = useCover ? (views[i] !== view && views[i] !== prevView) : (views[i] !== view); }
    }
    var btns = document.querySelectorAll('.nav-btn');
    var rm = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
    for (var b = 0; b < btns.length; b++) {
      var isAct = (btns[b].getAttribute('data-nav') === view);
      if (isAct) {
        btns[b].classList.add('active');
        if (prevView !== view && !rm) {
          btns[b].classList.remove('nav-ico-anim');
          void btns[b].offsetWidth;
          btns[b].classList.add('nav-ico-anim');
        }
      } else {
        btns[b].classList.remove('active');
        btns[b].classList.remove('nav-ico-anim');
      }
    }
    syncTabPill(prevView !== view, false);
    if (view === 'today') { AR.Bridge.haptic('light', $('zoneNext')); applyLayout(false); renderToday(); }
    if (view !== 'today') { collapseDoneGroups(); }   // 离开今日页：作业展开状态一并重置
    if (view === 'week') {
      if (weekDirty || !$('weekBody') || !$('weekBody').children.length) {
        weekDirty = false;
        renderWeek({ force: true });
      } else {
        slideDayPill($('weekBody'));
      }
    }
    // v0.4.0：从别处进设置 = 回到分类首页（上次停在二级页的话，重新进来会找不到北）
    if (view === 'settings' && prevView !== 'settings' && AR.Panels && AR.Panels.resetSettingsHome) {
      AR.Panels.resetSettingsHome();
    }
    if (prevView === 'settings' && view !== 'settings' && AR.Whisper && AR.Whisper.relock) {
      try { AR.Whisper.relock(); } catch (e) { }
    }
    if (view === 'settings' && AR.Panels) { AR.Panels.renderSettings(); }
    if (view === 'import' && AR.Panels) { AR.Panels.renderImport(); }
    if (view === 'custom') { renderCustom(); }
    // 先于入场缩放/位移动画落位本页分段滑块，避免测量到缩放出中的错位边界引发跳闪
    enhanceSegmented(viewEl, false, true);
    if (useCover) {
      playViewCover(prevEl, viewEl, prevBox, dirSign, vm);
    } else {
      enterRise(viewEl, { dirSign: dirSign });
    }
  }

  /* ══════════════════════════════════════════════════════════════
     自定义模块页（实验性）
     开关和模块组成都在 长按底部「设置」→ 开发者模式 → 实验性功能。
     开关打开 + 课表导入过之后，底栏 / 左侧栏的「导入」标签换成「模块」，
     点开是这页：模块自由组合（作业 / 长期任务 / 作业统计…），可排序。
     「导入」页本身不删 —— 这页右上角和设置 → 导入与同步 都能进去。
     ══════════════════════════════════════════════════════════════ */

  /** 模块注册表：k=键 t=名 d=说明（精简版）。顺序就是「可添加」列表的顺序。 */
  var CUSTOM_MODULES = [
    { k: 'focus', t: '聚焦', d: '当下课程 · 近期日程 · 未完成作业与任务' },
    { k: 'tasks', t: '任务', d: '每天/每周要做的事 · 带进度' },
    { k: 'homework', t: '作业', d: '今天的作业' },
    { k: 'todaycourses', t: '今日课表', d: '今天要上的课' },
    { k: 'nextclass', t: '接下来', d: '下一节课' },
    { k: 'events', t: '日程', d: '星标 + 时间线 + 归档' },
    { k: 'semester', t: '学期进度', d: '第几周 · 本周节数' },
    { k: 'weekgrid', t: '本周课表', d: '一周课表格子' },
    { k: 'calendar', t: '日历', d: '翻月 · 点一天看安排' },
    { k: 'freetime', t: '没课时段', d: '课间空档' },
    { k: 'todo', t: '待办速记', d: '随手小清单' }
  ];

  var CUSTOM_MOD_DEFAULTS = {
    focus: { showNext: true, showEvents: true, showHomework: true, showTasks: true, rangeDays: 7, maxItems: 5 },
    tasks: { showSummary: true, showUnplanned: true },
    homework: { showStats: true },
    todaycourses: { onlyRemaining: false, showDetail: true },
    nextclass: { lookAhead: true, statusColor: true },
    events: { rangeDays: 365, pinStar: true, showPast: true },
    semester: { showKeyDates: true, showWeekCount: true },
    weekgrid: { showWeekend: true, showTime: true },
    calendar: { startDay: 'mon', showScope: 'all' },
    freetime: { minGap: 10, onlyFuture: false },
    todo: { defaultDoneOpen: false }
  };

  function customTabCfg() {
    var exp = S.settings.experimental;
    if (!exp || typeof exp !== 'object') { exp = S.settings.experimental = {}; }
    var ct = exp.customTab;
    if (!ct || typeof ct !== 'object') {
      ct = exp.customTab = { enabled: false, modules: ['focus', 'tasks', 'homework', 'weekgrid'] };
    }
    if (!ct.modules || Object.prototype.toString.call(ct.modules) !== '[object Array]') {
      ct.modules = ['focus', 'tasks', 'homework', 'weekgrid'];
    }
    if (!ct.modCfg || typeof ct.modCfg !== 'object') {
      ct.modCfg = {};
    }
    // v0.4.0 旧 key 映射：重要事件 / 倒计时 / 星标日程 → 都并进「日程」一张卡
    // v0.5.2：hwstats（作业统计模块）已并进作业卡卡底的「作业统计…」弹窗，直接从清单里丢弃
    var mapped = [];
    for (var mi = 0; mi < ct.modules.length; mi++) {
      var mk = ct.modules[mi];
      if (mk === 'keyevents' || mk === 'countdown' || mk === 'starevents') { mk = 'events'; }
      if (mk === 'hwstats') { continue; }
      if (mapped.indexOf(mk) < 0) { mapped.push(mk); }
    }
    ct.modules = mapped;
    return ct;
  }

  function customModCfg(key) {
    var def = CUSTOM_MOD_DEFAULTS[key] || {};
    var saved = (customTabCfg().modCfg || {})[key];
    var out = {};
    for (var dk in def) {
      if (Object.prototype.hasOwnProperty.call(def, dk)) {
        out[dk] = (saved && Object.prototype.hasOwnProperty.call(saved, dk)) ? saved[dk] : def[dk];
      }
    }
    return out;
  }

  function setCustomModCfg(key, patch) {
    var ct = customTabCfg();
    if (!ct.modCfg || typeof ct.modCfg !== 'object') { ct.modCfg = {}; }
    var cur = ct.modCfg[key];
    if (!cur || typeof cur !== 'object') { cur = ct.modCfg[key] = {}; }
    if (patch && typeof patch === 'object') {
      for (var k in patch) {
        if (Object.prototype.hasOwnProperty.call(patch, k)) { cur[k] = patch[k]; }
      }
    }
    AR.Store.save(true);
    if (key === 'todo' && patch && Object.prototype.hasOwnProperty.call(patch, 'defaultDoneOpen')) {
      QT_DONE_OPEN = !!patch.defaultDoneOpen;
      QT_DONE_INIT = true;
    }
    if (typeof currentView === 'function' && currentView() === 'custom') {
      renderCustom();
    } else if (typeof refreshHomework === 'function') {
      refreshHomework();
    }
    return customModCfg(key);
  }

  /** 「导入」标签换成「模块」的条件：实验开关开着 + 课表已经导入过 */
  function customTabActive() {
    if (!customTabCfg().enabled) { return false; }
    var st = AR.Store.get();
    return !!((st.courses || []).length > 0);
  }

  function navSvgHtml(kind) {
    if (kind === 'custom') {
      return '<svg class="nav-svg nav-svg-custom" viewBox="0 0 24 24" aria-hidden="true">'
        + '<rect class="ico-cm-1" x="3.8" y="4" width="16.4" height="5.8" rx="2" fill="currentColor"/>'
        + '<rect class="ico-cm-2" x="3.8" y="12.2" width="7" height="7.8" rx="2" fill="currentColor"/>'
        + '<rect class="ico-cm-3" x="13.2" y="12.2" width="7" height="7.8" rx="2" fill="currentColor"/></svg>';
    }
    return '<svg class="nav-svg nav-svg-import" viewBox="0 0 24 24" aria-hidden="true">'
      + '<g class="ico-imp-arrow"><path d="M12 3.5v10.5M7.8 9.8L12 14l4.2-4.2" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></g>'
      + '<path class="ico-imp-tray" d="M4.5 16.5v2.2a1.8 1.8 0 001.8 1.8h11.4a1.8 1.8 0 001.8-1.8v-2.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  /** 底栏 / 左侧栏的「导入」标签在两种形态间切换（文案和 SVG 图标都换） */
  function syncCustomTabNav() {
    if (!S || !S.settings) { return; }
    var on = customTabActive();
    var targetKind = on ? 'custom' : 'import';
    var btns = document.querySelectorAll('.nav-btn');
    for (var i = 0; i < btns.length; i++) {
      var nav = btns[i].getAttribute('data-nav');
      if (nav !== 'import' && nav !== 'custom') { continue; }
      btns[i].setAttribute('data-nav', targetKind);
      var lbl = btns[i].querySelector('span');
      if (lbl) { lbl.textContent = on ? '我的' : '导入'; }
      var oldKind = btns[i].getAttribute('data-ico') || 'import';
      if (oldKind !== targetKind) {
        btns[i].setAttribute('data-ico', targetKind);
        var curSvg = btns[i].querySelector('.nav-svg');
        if (curSvg && curSvg.parentNode) {
          var tmp = document.createElement('div');
          tmp.innerHTML = navSvgHtml(targetKind);
          if (tmp.firstChild) { curSvg.parentNode.replaceChild(tmp.firstChild, curSvg); }
        }
      }
    }
  }

  /** 模块页本体：按用户排的顺序把模块卡片拼起来。
   *  没有加载动画（v0.3.8c 起删掉骨架屏）—— 切进来立刻出内容，
   *  进场就是全局统一的列表入场（listIn，和设置页列表同一条曲线）。 */
  function renderCustom() {
    var host = $('customModules');
    if (!host) { return; }
    host.innerHTML = '';
    var mods = customTabCfg().modules || [];
    var seen = {};
    for (var i = 0; i < mods.length; i++) {
      var k = mods[i];
      if (seen[k]) { continue; }
      seen[k] = true;
      var fn = CUSTOM_MODULE_BUILDERS[k];
      if (fn) {
        var node = fn();
        if (node) { host.appendChild(node); }
      }
    }
    if (!host.children.length) {
      host.appendChild(el('<div class="empty"><div class="big"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg></div>'
        + '<div class="t">还没有选模块</div>'
        + '<div class="muted">到 设置 → 我的模块 里勾选要显示的模块</div></div>'));
    }
    // 进场动画交给统一的 viewIn（enterRise 走 RISE_SEL，模块卡片在名单里），
    // 这里不另播一套 —— 「我的」和其他页面的进场完全一致。
  }

  /* ── 统一单色线性 SVG 图标（与 style-shell-dev 共享 .ar-ico-badge / .ar-ico 契约） ── */
  var AR_ICONS = {
    focus: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.6"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5"/>',
    tasks: '<path d="M9.5 6.5h10M9.5 12h10M9.5 17.5h10"/><path d="M4 6.5l1.3 1.3L7.5 5.6M4 12l1.3 1.3L7.5 11.1M4 17.5l1.3 1.3 2.2-2.2"/>',
    homework: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>',
    events: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="M8 14h3v3H8z"/>',
    todaycourses: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    nextclass: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
    semester: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    weekgrid: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16M15 4v16"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><circle cx="8.5" cy="14.5" r="1"/><circle cx="12" cy="14.5" r="1"/><circle cx="15.5" cy="14.5" r="1"/>',
    freetime: '<path d="M6 3h12M6 21h12M7 3v4l5 5-5 5v4M17 3v4l-5 5 5 5v4"/>',
    todo: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 12.3l2.3 2.4 4.8-5.2"/>',
    eyeOn: '<path d="M2 12s3.8-6 10-6 10 6 10 6-3.8 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M17.94 17.94A10.9 10.9 0 0 1 12 19c-6.2 0-10-7-10-7a18.5 18.5 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.6 10.6 0 0 1 12 4c6.2 0 10 8 10 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M3 3l18 18"/>',
    pin: '<path d="M9 4h6"/><path d="M10 4v5l-2.5 3.5V14h9v-1.5L14 9V4"/><path d="M12 14v7"/>',
    star: '<path d="M12 3.5l2.6 5.3 5.9.8-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.8z"/>',
    tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7.5" cy="7.5" r="1.3"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>'
  };

  function arSvg(name) {
    return '<svg class="ar-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
      + ' stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + (AR_ICONS[name] || '') + '</svg>';
  }

  function arIcoBadge(name) {
    return '<span class="ar-ico-badge">' + arSvg(name) + '</span>';
  }

  /* ── 各个模块的卡片（都走 data-hwnode 自刷新，改动后不用整页重画） ── */

  var focusMore = {};
  var focusOtherOpen = false;

  /** 「我的 · 聚焦」：当下课程 + 近期日程 + 未完成作业 + 未满任务 */
  function modFocus() {
    var now = new Date();
    var todayK = U.dateKey(now);
    var today0 = U.startOfDay(now).getTime();
    var mc = customModCfg('focus');
    var showNext = mc.showNext !== false;
    var showEvents = mc.showEvents !== false;
    var showHomework = mc.showHomework !== false;
    var showTasks = mc.showTasks !== false;
    var rangeDays = Number(mc.rangeDays != null ? mc.rangeDays : 7);
    if (!isFinite(rangeDays) || rangeDays < 0) { rangeDays = 7; }
    var maxItems = Math.max(1, Number(mc.maxItems) || 5);
    var card = el('<div class="hw-card fc-card"></div>');
    card.setAttribute('data-hwnode', 'mod-focus');
    card.__rebuild = modFocus;

    /* 1. 顶部课程条（同「接下来」逻辑；未来两周无课时隐藏） */
    var targetCourse = null;
    if (showNext) {
      var ongoing = AR.Schedule.ongoingItem ? AR.Schedule.ongoingItem(now) : null;
      var next = ongoing ? null : (AR.Schedule.nextItem ? AR.Schedule.nextItem(now) : null);
      targetCourse = ongoing
        ? { item: ongoing, day: U.startOfDay(now), offsetDays: 0, ongoing: true }
        : next;
    }

    /* 2. 近期日程：已过未归档 + 今天 + 未来 N 天（30 天内星标日程也纳入并置顶着重展示） */
    var evAll = [], evPastN = 0;
    var evEndOf = function (ev) { return (ev.endDate && ev.endDate > ev.date) ? ev.endDate : ev.date; };
    if (showEvents) {
      var plusNK = rangeDays === 0 ? todayK : U.dateKey(U.addDays(now, rangeDays));
      var spanEnd = Math.max(30, rangeDays);
      var evRaw = AR.Store.eventsBetween
        ? AR.Store.eventsBetween('0000-01-01', U.dateKey(U.addDays(now, spanEnd))) : [];
      for (var eri = 0; eri < evRaw.length; eri++) {
        if (evRaw[eri].star || evRaw[eri].date <= plusNK) { evAll.push(evRaw[eri]); }
      }
      var evBucket = function (ev) {
        var ee = evEndOf(ev);
        if (ee < todayK) { return 0; }
        if (ev.date <= todayK && ee >= todayK) { return 1; }
        return 2;
      };
      evAll.sort(function (a, b) {
        if (!!a.star !== !!b.star) { return a.star ? -1 : 1; }
        var ba = evBucket(a), bb = evBucket(b);
        if (ba !== bb) { return ba - bb; }
        if (a.date !== b.date) { return String(a.date).localeCompare(String(b.date)); }
        return String(a.start || '99:99').localeCompare(String(b.start || '99:99'));
      });
      for (var ei = 0; ei < evAll.length; ei++) {
        if (evEndOf(evAll[ei]) < todayK) { evPastN++; }
      }
    }

    /* 3. 未完成作业：重要置顶 → 已逾期 → 今天截止 → 临近截止 → 无截止日 */
    var hwOpen = [], hwOverN = 0;
    var hwBucket = function (t) {
      if (!t.due) { return 3; }
      if (t.due < todayK) { return 0; }
      if (t.due === todayK) { return 1; }
      return 2;
    };
    if (showHomework) {
      var hwBoard = AR.Store.taskBoard ? AR.Store.taskBoard(todayK) : { open: [] };
      hwOpen = (hwBoard.open || []).slice();
      hwOpen.sort(function (a, b) {
        if (!!a.star !== !!b.star) { return a.star ? -1 : 1; }
        var ba = hwBucket(a), bb = hwBucket(b);
        if (ba !== bb) { return ba - bb; }
        if (a.due !== b.due && (a.due || b.due)) {
          return String(a.due || '9999-99-99').localeCompare(String(b.due || '9999-99-99'));
        }
        return String(a.date || '').localeCompare(String(b.date || ''));
      });
      for (var hi = 0; hi < hwOpen.length; hi++) {
        if (hwOpen[hi].due && hwOpen[hi].due < todayK) { hwOverN++; }
      }
    }

    /* 4. 任务：有计划或含临近/逾期 DDL 的任务 vs 无计划「其他」（排除已归档与总目标已达标） */
    var plannedItems = [], otherItems = [], tkOverN = 0;
    function pushPlanned(item, isOverdue) {
      plannedItems.push(item);
      if (isOverdue) { tkOverN++; }
    }
    if (showTasks) {
      var todoAll = (AR.Store.todoList ? AR.Store.todoList() : []).filter(function (x) { return x && !x.archived; });
      for (var ti = 0; ti < todoAll.length; ti++) {
        var tk = todoAll[ti];
        var p = AR.Store.todoProgress ? AR.Store.todoProgress(tk, now) : null;
        if (!p || p.goalReached) { continue; }
        var dueInfo = (AR.Store.todoDueInfo && tk.due) ? AR.Store.todoDueInfo(tk, todayK) : null;
        var dueRank = 99;
        var isTkOverdue = false;
        if (dueInfo) {
          if (dueInfo.isOverdue) { dueRank = 0; isTkOverdue = true; }
          else if (dueInfo.isToday) { dueRank = 1; }
          else if (dueInfo.diffDays <= 1) { dueRank = 2; }
          else if (dueInfo.diffDays <= 7) { dueRank = 3; }
          else { dueRank = 10; }
        }
        var cad = tk.cadence || {};
        if (!cad.type || cad.type === 'unlimited') {
          if (dueInfo && dueRank <= 3 && !p.done) {
            pushPlanned({ task: tk, tier: 1, today: p.today, dueRank: dueRank, due: tk.due || '' }, isTkOverdue);
          } else {
            otherItems.push({ task: tk, today: p.today, dueRank: dueRank, due: tk.due || '' });
          }
          continue;
        }
        if (p.periodGoal <= 0) {
          if (dueInfo && dueRank <= 3 && !p.done) {
            pushPlanned({ task: tk, tier: 1, today: p.today, dueRank: dueRank, due: tk.due || '' }, isTkOverdue);
          }
          continue;
        }
        if (p.periodDone >= p.periodGoal) { continue; }
        if (cad.type === 'weekly') {
          pushPlanned({ task: tk, tier: 2, today: p.today, dueRank: dueRank, due: tk.due || '' }, isTkOverdue);
          continue;
        }
        if (p.required > 0 && p.required !== Infinity && p.today < p.required) {
          pushPlanned({ task: tk, tier: (p.today === 0 ? 0 : 1), today: p.today, dueRank: dueRank, due: tk.due || '' }, isTkOverdue);
        }
      }
      plannedItems.sort(function (a, b) {
        if (a.dueRank !== b.dueRank && (a.dueRank <= 3 || b.dueRank <= 3)) { return a.dueRank - b.dueRank; }
        if (a.tier !== b.tier) { return a.tier - b.tier; }
        if (a.dueRank !== b.dueRank) { return a.dueRank - b.dueRank; }
        return a.today - b.today;
      });
      otherItems.sort(function (a, b) {
        if (a.dueRank !== b.dueRank) { return a.dueRank - b.dueRank; }
        return (a.today === 0 ? 0 : 1) - (b.today === 0 ? 0 : 1);
      });
    }

    var allHidden = !showNext && !showEvents && !showHomework && !showTasks;

    /* 头部计数 */
    var totalTodo = evAll.length + hwOpen.length + plannedItems.length;
    var overdueN = evPastN + hwOverN + tkOverN;
    var headRight = allHidden ? '已隐藏'
      : (totalTodo > 0
        ? (totalTodo + ' 项待办' + (overdueN > 0 ? '<span class="fc-head-warn"> · ' + overdueN + ' 项逾期</span>' : ''))
        : '全部清零');
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('focus')
      + '<span class="hw-t">聚焦</span>'
      + '<span class="hw-n">' + headRight + '</span></div>'));

    var bodyEl = el('<div class="hw-body fc-body"></div>');

    if (allHidden) {
      bodyEl.appendChild(el('<div class="fc-empty">已在「设置 → 我的模块」隐藏全部聚焦子块。</div>'));
      card.appendChild(bodyEl);
      return card;
    }

    /* 课程状态条 */
    if (targetCourse && targetCourse.item) {
      (function (tc) {
        var it = tc.item;
        var whenText = tc.ongoing ? '正在进行'
          : (tc.offsetDays === 0 ? '就在今天'
            : (tc.offsetDays === 1 ? '明天' : tc.offsetDays + ' 天后'));
        var subBits = [];
        if (it.periodLabel) { subBits.push(it.periodLabel); }
        if (it.location && it.location.raw) { subBits.push(it.location.raw); }
        var relTxt = relativeText(it, now, tc.day);
        if (relTxt) { subBits.push(relTxt); }
        var subHtml = subBits.length ? ('<span class="cm-next-sub">' + U.escapeHtml(subBits.join(' · ')) + '</span>') : '';
        var nextBtn = el('<button class="fc-next" type="button">'
          + '<span class="cm-next-top"><span class="cm-next-when">' + U.escapeHtml(whenText) + '</span>'
          + '<span class="cm-next-time">' + U.escapeHtml(fmtRange(it)) + '</span></span>'
          + '<span class="cm-next-name">' + U.escapeHtml(itemTitle(it)) + '</span>'
          + subHtml + '</button>');
        nextBtn.addEventListener('click', function () {
          AR.Bridge.haptic('light', nextBtn);
          openCourseModal(it, { readOnly: true });
        });
        bodyEl.appendChild(nextBtn);
      })(targetCourse);
    }

    function buildFocusSec(key, title, items, extraCountHtml, buildRow) {
      if (!items.length) { return null; }
      var sec = el('<div class="fc-sec" data-fc-sec="' + key + '"></div>');
      sec.appendChild(el('<div class="fc-sec-head">'
        + '<span class="fc-sec-title">' + title + '</span>'
        + '<span class="fc-sec-cnt"> · ' + items.length + '</span>'
        + (extraCountHtml || '')
        + '</div>'));
      var listEl = el('<div class="fc-sec-list' + (key === 'homework' ? ' hw-list' : '') + '"></div>');
      var expanded = !!focusMore[key];
      var headN = Math.min(items.length, maxItems);
      for (var i = 0; i < headN; i++) {
        listEl.appendChild(buildRow(items[i]));
      }
      sec.appendChild(listEl);
      if (items.length > maxItems) {
        var extraList = el('<div class="fc-sec-list' + (key === 'homework' ? ' hw-list' : '') + '" style="margin-top:4px"></div>');
        for (var ei = maxItems; ei < items.length; ei++) {
          extraList.appendChild(buildRow(items[ei]));
        }
        var extraAcc = wrapAccordion(extraList, expanded);
        sec.appendChild(extraAcc);
        var moreBtn = el('<button class="fc-more" type="button" aria-expanded="' + (expanded ? 'true' : 'false') + '">'
          + (expanded ? '收起' : ('展开其余 ' + (items.length - maxItems) + ' 项'))
          + '</button>');
        moreBtn.addEventListener('click', function () {
          focusMore[key] = !focusMore[key];
          moreBtn.setAttribute('aria-expanded', focusMore[key] ? 'true' : 'false');
          moreBtn.textContent = focusMore[key] ? '收起' : ('展开其余 ' + (items.length - maxItems) + ' 项');
          AR.Bridge.haptic('light', moreBtn);
          animateAccordion(extraAcc, focusMore[key], { reveal: true });
        });
        sec.appendChild(moreBtn);
      }
      return sec;
    }

    function focusTaskRow(t) {
      var row = tkTaskRow(t);
      var pdAt = 0;
      row.addEventListener('pointerdown', function () { pdAt = Date.now(); });
      row.addEventListener('click', function () {
        if (row.__swiped || row.__lpFired || modalStack.length > 0) {
          row.__swiped = false; row.__lpFired = false;
          return;
        }
        if (pdAt && Date.now() - pdAt > 460) { return; }
        AR.Bridge.haptic('light', row);
        openTaskDetail(t);
      });
      return row;
    }

    /* 分组 1：日程 */
    var evExtra = evPastN ? ('<span class="fc-sec-od" data-kind="past"> · ' + evPastN + ' 项已过</span>') : '';
    var evSec = buildFocusSec('events', '日程', evAll, evExtra, function (ev) {
      return agendaRow(ev, today0, { star: !!ev.star, noSwipe: !!ev.star, noPin: true });
    });
    if (evSec) { bodyEl.appendChild(evSec); }

    /* 分组 2：作业（固定按课程分组，紧迫组排前，最多先露 maxItems 条） */
    var hwExtra = hwOverN ? ('<span class="fc-sec-od"> · ' + hwOverN + ' 项逾期</span>') : '';
    if (hwOpen.length) {
      var hwGrouped = hwGroups(hwOpen);
      hwGrouped.sort(function (a, b) {
        var ia = a.items[0], ib = b.items[0];
        var ba = hwBucket(ia), bb = hwBucket(ib);
        if (ba !== bb) { return ba - bb; }
        if (ia.due !== ib.due && (ia.due || ib.due)) {
          return String(ia.due || '9999-99-99').localeCompare(String(ib.due || '9999-99-99'));
        }
        if (!a.key !== !b.key) { return a.key ? -1 : 1; }
        return String(ia.date || '').localeCompare(String(ib.date || ''));
      });
      var hwSec = el('<div class="fc-sec" data-fc-sec="homework"></div>');
      hwSec.appendChild(el('<div class="fc-sec-head">'
        + '<span class="fc-sec-title">作业</span>'
        + '<span class="fc-sec-cnt"> · ' + hwOpen.length + '</span>'
        + hwExtra + '</div>'));
      var hwListEl = el('<div class="fc-sec-list hw-list"></div>');
      var hwExtraEl = el('<div class="fc-sec-list hw-list" style="margin-top:5px"></div>');
      var hwExpanded = !!focusMore.homework;
      var hwShown = 0;
      for (var gi = 0; gi < hwGrouped.length; gi++) {
        var grp = hwGrouped[gi];
        var placedHeadInTop = false, placedHeadInExtra = false;
        for (var gj = 0; gj < grp.items.length; gj++) {
          if (hwShown < maxItems) {
            if (!placedHeadInTop) { hwListEl.appendChild(hwGroupHead(grp)); placedHeadInTop = true; }
            hwListEl.appendChild(hwRow(grp.items[gj]));
          } else {
            if (!placedHeadInTop && !placedHeadInExtra) {
              hwExtraEl.appendChild(hwGroupHead(grp));
              placedHeadInExtra = true;
            }
            hwExtraEl.appendChild(hwRow(grp.items[gj]));
          }
          hwShown++;
        }
      }
      hwSec.appendChild(hwListEl);
      if (hwOpen.length > maxItems) {
        var hwExtraAcc = wrapAccordion(hwExtraEl, hwExpanded);
        hwSec.appendChild(hwExtraAcc);
        var hwMoreBtn = el('<button class="fc-more" type="button" aria-expanded="' + (hwExpanded ? 'true' : 'false') + '">'
          + (hwExpanded ? '收起' : ('展开其余 ' + (hwOpen.length - maxItems) + ' 项'))
          + '</button>');
        hwMoreBtn.addEventListener('click', function () {
          focusMore.homework = !focusMore.homework;
          hwMoreBtn.setAttribute('aria-expanded', focusMore.homework ? 'true' : 'false');
          hwMoreBtn.textContent = focusMore.homework ? '收起' : ('展开其余 ' + (hwOpen.length - maxItems) + ' 项');
          AR.Bridge.haptic('light', hwMoreBtn);
          animateAccordion(hwExtraAcc, focusMore.homework, { reveal: true });
        });
        hwSec.appendChild(hwMoreBtn);
      }
      bodyEl.appendChild(hwSec);
    }

    /* 分组 3：任务 + 底部「其他」折叠区 */
    var tkSec = buildFocusSec('tasks', '任务', plannedItems, '', function (it) {
      return focusTaskRow(it.task);
    });
    if (tkSec) { bodyEl.appendChild(tkSec); }
    if (otherItems.length) {
      var otherHost = tkSec || el('<div class="fc-sec fc-other-sec" data-fc-sec="other"></div>');
      var otherBtn = el('<button class="fc-other-head" type="button" aria-expanded="' + (focusOtherOpen ? 'true' : 'false') + '">'
        + '<span class="cm-group-arrow">▸</span>'
        + '其他<span class="muted"> · ' + otherItems.length + ' 项</span></button>');
      var otherList = el('<div class="fc-other-list"></div>');
      for (var oi = 0; oi < otherItems.length; oi++) {
        otherList.appendChild(focusTaskRow(otherItems[oi].task));
      }
      var otherAcc = wrapAccordion(otherList, focusOtherOpen);
      otherBtn.addEventListener('click', function () {
        focusOtherOpen = !focusOtherOpen;
        otherBtn.setAttribute('aria-expanded', focusOtherOpen ? 'true' : 'false');
        AR.Bridge.haptic('light', otherBtn);
        animateAccordion(otherAcc, focusOtherOpen, { reveal: true });
      });
      otherHost.appendChild(otherBtn);
      otherHost.appendChild(otherAcc);
      if (!tkSec) { bodyEl.appendChild(otherHost); }
    }

    if (!evAll.length && !hwOpen.length && !plannedItems.length && !otherItems.length) {
      bodyEl.appendChild(el('<div class="fc-empty">近期安排都清零了，好好喘口气。</div>'));
    }

    card.appendChild(bodyEl);

    /* 卡底三枚快捷按钮 */
    var foot = el('<div class="tk-foot fc-foot"></div>');
    var bTk = el('<button class="tk-fbtn" type="button">＋ 任务</button>');
    bTk.addEventListener('click', function () { AR.Bridge.haptic('light', bTk); openTaskEdit(null); });
    var bHw = el('<button class="tk-fbtn" type="button">＋ 作业</button>');
    bHw.addEventListener('click', function () { AR.Bridge.haptic('light', bHw); openHomeworkEdit(null); });
    var bEv = el('<button class="tk-fbtn tk-fbtn-p" type="button">＋ 日程</button>');
    bEv.addEventListener('click', function () { AR.Bridge.haptic('light', bEv); openEventForm(null); });
    foot.appendChild(bTk);
    foot.appendChild(bHw);
    foot.appendChild(bEv);
    card.appendChild(foot);

    return card;
  }

  function modHomework() {
    var board = AR.Store.taskBoard ? AR.Store.taskBoard(U.dateKey(new Date())) : { open: [], done: [], doneWeek: [] };
    var openN = board.open.length, doneN = board.done.length;
    var st = AR.Store.taskStats ? AR.Store.taskStats() : null;
    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', 'mod-homework');
    card.__rebuild = modHomework;
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('homework')
      + '<span class="hw-t">作业</span>'
      + '<span class="hw-n">' + (openN ? openN + ' 条未完成' : (doneN || board.doneWeek.length ? '已全部完成' : '暂无记录'))
      + (doneN ? ' · 已完成 ' + doneN : '') + '</span></div>'));
    /* 汇总条（v0.5.2）：和任务卡的「今天 / 本周」同一个位置、同一种读法 */
    var hwMc = customModCfg('homework');
    if (hwMc.showStats !== false && st && st.total) {
      var tags = '<span class="hw-stat"><b>' + st.open + '</b>未完成</span>';
      if (st.overdue) { tags += '<span class="hw-stat danger"><b>' + st.overdue + '</b>逾期</span>'; }
      tags += '<span class="hw-stat"><b>' + st.doneToday + '</b>今天完成</span>'
        + '<span class="hw-stat"><b>' + st.doneWeek + '</b>本周完成</span>';
      card.appendChild(el('<div class="hw-stats">' + tags + '</div>'));
    }
    var bodyEl = el('<div class="hw-body"></div>');
    bodyEl.appendChild(hwListBox(board));
    card.appendChild(bodyEl);
    /* 卡底：作业记录 + 添加作业（和任务卡同一个位置） */
    var foot = el('<div class="tk-foot"></div>');
    var logBtn = el('<button class="tk-fbtn" type="button">作业统计…</button>');
    /* 点按 = 统计弹窗；长按 520ms = 年度/月度报告 */
    bindTapHold(logBtn, function () {
      AR.Bridge.haptic('light', logBtn);
      openHomeworkStats('overview');
    }, function () { openYearReport('hw'); });
    var addBtn = el('<button class="tk-fbtn tk-fbtn-p" type="button">＋ 添加作业</button>');
    addBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', addBtn);
      openHomeworkEdit(null);
    });
    foot.appendChild(logBtn);
    foot.appendChild(addBtn);
    card.appendChild(foot);
    return card;
  }

  function modLongterm() {
  /* 老「长期任务」已并入「任务」：没有未归档的老记录时给空节点，
     免得看起来像"长期任务又出现了"。老数据仍可回退（导出里还在）。 */
  if (!AR.Store.longTaskList || !AR.Store.longTaskList().length) {
    var empty = document.createElement("div");
    empty.hidden = true;
    return empty;
  }
  return longTaskCard(false);
}

  function modTodaycourses() {
    var now = new Date();
    var nowMin = now.getHours() * 60 + now.getMinutes();
    var mc = customModCfg('todaycourses');
    var rawItems = AR.Schedule.dayItems(now, AR.Store.currentSemester()) || [];
    var items = rawItems;
    if (mc.onlyRemaining === true) {
      items = rawItems.filter(function (it) { return it.endMin == null || it.endMin > nowMin; });
    }
    var showDetail = mc.showDetail !== false;
    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', 'mod-todaycourses');
    card.__rebuild = modTodaycourses;
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('todaycourses')
      + '<span class="hw-t">今日课表</span>'
      + '<span class="hw-n">' + (items.length ? (mc.onlyRemaining ? ('剩 ' + items.length + ' 节') : (items.length + ' 节'))
        : (rawItems.length ? '已全部结束' : '今天没课')) + '</span></div>'));
    var bodyEl = el('<div class="hw-body"></div>');
    if (!items.length) {
      bodyEl.appendChild(el('<div class="muted" style="padding:2px 4px 6px">'
        + (rawItems.length ? '今日课程已全部结束。' : '今天没有课，好好休息。') + '</div>'));
    } else {
      for (var i = 0; i < items.length; i++) {
        (function (it) {
          var subBits = [];
          if (showDetail) {
            if (it.location && it.location.raw) { subBits.push(it.location.raw); }
            if (it.teacher) { subBits.push(it.teacher); }
          }
          var subTxt = subBits.join(' · ');
          var row = el('<button class="cm-line" type="button">'
            + '<span class="cm-name">' + U.escapeHtml(itemTitle(it))
            + (subTxt ? '<span class="cm-sub">' + U.escapeHtml(subTxt) + '</span>' : '') + '</span>'
            + '<span class="cm-num">' + U.escapeHtml(fmtRange(it)) + '</span></button>');
          row.addEventListener('click', function () {
            AR.Bridge.haptic('light', row);
            openCourseModal(it, { readOnly: true });   // v0.4.1：「我的」页只看不改
          });
          bodyEl.appendChild(row);
        })(items[i]);
      }
    }
    card.appendChild(bodyEl);
    return card;
  }

  function modNextClass() {
    var now = new Date();
    var mc = customModCfg('nextclass');
    var lookAhead = mc.lookAhead !== false;
    var ongoing = AR.Schedule.ongoingItem(now);
    var next = AR.Schedule.nextItem(now);
    if (!lookAhead && next && next.offsetDays !== 0) { next = null; }
    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', 'mod-nextclass');
    card.__rebuild = modNextClass;
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('nextclass')
      + '<span class="hw-t">接下来</span></div>'));
    var bodyEl = el('<div class="hw-body"></div>');
    if (!ongoing && !next) {
      bodyEl.appendChild(el('<div class="muted" style="padding:2px 4px 6px">'
        + (lookAhead ? '未来两周都没有课。' : '今天已经没有课了。') + '</div>'));
      card.appendChild(bodyEl);
      return card;
    }
    var target = ongoing
      ? { item: ongoing, day: U.startOfDay(now), offsetDays: 0, ongoing: true }
      : next;
    var it = target.item;
    var whenText = target.ongoing ? '正在进行'
      : (target.offsetDays === 0 ? '就在今天'
        : (target.offsetDays === 1 ? '明天' : target.offsetDays + ' 天后'));
    var statusStyle = '';
    if (mc.statusColor !== false && typeof nextStatusOf === 'function') {
      var stObj = nextStatusOf(target, now);
      if (stObj && stObj.color) {
        statusStyle = ';border-left:3px solid ' + stObj.color;
      }
    }
    var block = el('<button class="cm-line" type="button" style="flex-direction:column;align-items:stretch;gap:0' + statusStyle + '">'
      + '<span class="cm-next-top"><span class="cm-next-when">' + U.escapeHtml(whenText) + '</span>'
      + '<span class="cm-next-time">' + U.escapeHtml(fmtRange(it)) + '</span></span>'
      + '<span class="cm-next-name">' + U.escapeHtml(itemTitle(it)) + '</span>'
      + '<span class="cm-next-sub">' + U.escapeHtml(it.periodLabel || '')
      + (it.location && it.location.raw ? ' · ' + U.escapeHtml(it.location.raw) : '')
      + ' · ' + U.escapeHtml(relativeText(it, now, target.day) || '') + '</span></button>');
    block.addEventListener('click', function () {
      AR.Bridge.haptic('light', block);
      openCourseModal(it, { readOnly: true });   // v0.4.1：「我的」页只看不改
    });
    bodyEl.appendChild(block);
    card.appendChild(bodyEl);
    return card;
  }

  /* ── v0.4.0 日程（统一时间线）────────────────────────────
     单表多视图：这张卡管「浏览」，星标日程管「紧迫」，周表管「空间」。
     筛选 chips 按用户实际用到的类型自动生成并记住。
     星标增删不走行内按钮（防止误触）：点行进编辑表单，或长按菜单（带确认）。 */

  var agendaFilter = 'all';      // 记住上次筛选
  var agendaOpen = {};           // 分组折叠状态

  /** 改星标 / 周表显示 / 归档：整条保存（saveEvent 全字段重建） */
  function patchEvent(ev, patch) {
    AR.Store.saveEvent({
      id: ev.id, title: ev.title, type: ev.type, date: ev.date,
      start: ev.start, end: ev.end, place: ev.place, note: ev.note,
      star: patch.star != null ? patch.star : !!ev.star,
      showOnTimetable: patch.showOnTimetable != null ? patch.showOnTimetable : !!ev.showOnTimetable,
      archived: patch.archived != null ? patch.archived : !!ev.archived
    });
  }

  /** 快捷操作与详情弹窗：类型/时间/地点/备注 + 标星 / 周表显示 / 归档 / 删除 / 编辑 */
  function openAgendaActions(ev) {
    if (!ev) { return; }
    var t = AR.Store.eventType(ev.type);
    var tc = AR.Util.cssColor(t.hex);
    var whenTxt = eventWhenText(ev) || '全天';
    if (!ev.start && ev.date) { whenTxt = ev.date + ' · 全天'; }
    var detailRows = [];
    detailRows.push('<div class="ev-detail-row"><span class="ev-detail-k">类型</span>'
      + '<span class="ev-detail-v"><span class="ev-tag" style="background:' + tc + '">' + U.escapeHtml(t.label) + '</span>'
      + (ev.star ? ' <span class="ev-detail-star">★ 星标日程</span>' : '') + '</span></div>');
    detailRows.push('<div class="ev-detail-row"><span class="ev-detail-k">时间</span><span class="ev-detail-v">' + U.escapeHtml(whenTxt) + '</span></div>');
    if (ev.place) {
      detailRows.push('<div class="ev-detail-row"><span class="ev-detail-k">地点</span><span class="ev-detail-v">' + U.escapeHtml(ev.place) + '</span></div>');
    }
    detailRows.push('<div class="ev-detail-row"><span class="ev-detail-k">周表</span><span class="ev-detail-v">'
      + (ev.showOnTimetable ? '已在周表显示' : '仅在日程列表') + '</span></div>');
    if (ev.note) {
      detailRows.push('<div class="ev-detail-note">' + U.escapeHtml(ev.note) + '</div>');
    }
    var detailHtml = '<div class="ev-detail-box">' + detailRows.join('') + '</div>';

    var acts = [];
    if (!ev.star) {
      acts.push({
        label: '★ 标为星标', kind: 'primary', onClick: function (close) {
          patchEvent(ev, { star: true });
          AR.Bridge.haptic('medium', $('modalCard'));
          close(); afterEventChange();
          toast('已标为星标：' + (ev.title || ''));
        }
      });
    } else {
      acts.push({
        label: '取消星标', onClick: function (close) {
          openModal({
            title: '取消星标？', sub: ev.title || '',
            body: '<p class="muted">取消后它会从「星标日程」移走，日程列表里还在。</p>',
            actions: [
              { label: '再想想', onClick: function (c2) { c2(); } },
              {
                label: '确认取消星标', kind: 'danger', onClick: function (c2) {
                  patchEvent(ev, { star: false });
                  AR.Bridge.haptic('warn', false);
                  c2();
                  close();
                  afterEventChange();
                  toast('已取消星标');
                }
              }
            ]
          });
        }
      });
    }
    if (!ev.archived) {
      acts.push({
        label: ev.showOnTimetable ? '从周表隐藏' : '显示在周表',
        onClick: function (close) {
          var nextOn = !ev.showOnTimetable;
          patchEvent(ev, { showOnTimetable: nextOn });
          AR.Bridge.haptic('light', $('modalCard'));
          close(); afterEventChange();
          toast(nextOn ? '已显示在周表' : '已从周表隐藏');
        }
      });
    }
    acts.push({
      label: ev.archived ? '取消归档' : '归档', onClick: function () {
        if (ev.archived) {
          confirmDanger({
            title: '取消归档？', sub: ev.title || '',
            text: '取消后它会回到日程列表。',
            okLabel: '找回这条日程',
            closeParent: true,
            onOk: function () { patchEvent(ev, { archived: false }); afterEventChange(); toast('已找回：' + (ev.title || '')); }
          });
          return;
        }
        confirmDanger({
          title: '归档这条日程？', sub: ev.title || '',
          text: '归档后会从日程和周表里隐藏，随时能在「已归档」里找回。',
          okLabel: '确认归档',
          closeParent: true,
          onOk: function () {
            patchEvent(ev, { archived: true });
            AR.Bridge.haptic('medium', false);
            afterEventChange();
            toastUndo('已归档：' + (ev.title || ''), '撤销', function () {
              patchEvent(ev, { archived: false });
              afterEventChange();
            }, 5000);
          }
        });
      }
    });
    acts.push({
      label: '删除', kind: 'danger', onClick: function () {
        // 星标日程：删除必须"按住确认"（比点一下更难误触）
        confirmDanger({
          title: '删除这条日程？', sub: ev.title || '',
          text: '删了就找不回来了' + (ev.star ? '。这条是星标日程，需要按住确认。' : '。'),
          okLabel: '确认删除',
          hold: ev.star ? 2000 : 0,
          closeParent: true,
          onOk: function () {
            AR.Store.removeEvent(ev.id);
            AR.Bridge.haptic('warn', false);
            afterEventChange();
            // v0.4.1：5 秒内可撤销；过期后到「设置 → 数据与同步 → 回收站」找回
            toastUndo('已删除日程：' + (ev.title || ''), '撤销', function () {
              AR.Store.restore('events', ev.id);
              afterEventChange();
            });
          }
        });
      }
    });
    acts.push({ label: '编辑', kind: 'primary', onClick: function () { openEventForm(ev); } });
    acts.push({ label: '关闭', onClick: function (close) { close(); } });
    openModal({
      title: ev.title || '日程',
      sub: whenTxt,
      body: detailHtml,
      actions: acts,
      entityAlive: function () {
        var list = (S && S.events) || [];
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === ev.id && !list[i].deletedAt) { return true; }
        }
        return false;
      }
    });
  }

  /** 行长按（450ms）直接进编辑表单，右键保持弹出快捷操作；移动/抬手取消，触发后拦截抬手 click */
  function bindAgendaLongPress(node, ev, opts) {
    opts = opts || {};
    var onHold = opts.onLongPress || function () { openEventForm(ev); };
    var onCtx = opts.onContextMenu || function () { openAgendaActions(ev); };
    var timer = null, sx = 0, sy = 0;
    var cancel = function () {
      if (timer) { clearTimeout(timer); timer = null; }
      node.classList.remove('lp-wait');
    };
    function fire(isCtx) {
      cancel();
      if (node.__swipeReset) { node.__swipeReset(); }
      node.__lpFired = true;
      setTimeout(function () { node.__lpFired = false; }, 400);
      AR.Bridge.haptic('medium', node);
      if (isCtx) { onCtx(); } else { onHold(); }
    }
    node.addEventListener('contextmenu', function (e) {
      if (e.target && e.target.closest && e.target.closest('button, a, input, select, textarea, [data-no-swipe]')) { return; }
      e.preventDefault();
      e.stopPropagation();
      fire(true);
    });
    node.addEventListener('pointerdown', function (e) {
      if (e.button) { return; }
      if (e.target && e.target.closest && e.target.closest('button, a, input, select, textarea, [data-no-swipe]')) { return; }
      sx = e.clientX || 0; sy = e.clientY || 0;
      node.__lpFired = false;
      cancel();
      node.classList.add('lp-wait');
      timer = setTimeout(function () {
        timer = null;
        fire(false);
      }, 450);
    });
    node.addEventListener('pointermove', function (e) {
      if (timer && (Math.abs((e.clientX || 0) - sx) > 8 || Math.abs((e.clientY || 0) - sy) > 8)) { cancel(); }
    });
    node.addEventListener('pointerup', cancel);
    node.addEventListener('pointercancel', cancel);
    node.addEventListener('pointerleave', cancel);
  }

  var lastPinAnim = { id: '', on: false, at: 0 };

  /** 日程行（日程 / 聚焦模块共用）：色标 + 标题(星标)地点 + 时间/倒数 + 周表图钉开关 */
  function agendaRow(ev, today0, opts) {
    opts = opts || {};
    var isStar = !!opts.star;
    var noSwipe = !!(opts.noSwipe || isStar);
    var noPin = !!opts.noPin;
    var t = AR.Store.eventType(ev.type);
    var d = U.parseDateKey(ev.date);
    var endK = (ev.endDate && ev.endDate > ev.date) ? ev.endDate : '';
    var dEnd = endK ? U.parseDateKey(endK) : null;
    var days = d ? Math.round((U.startOfDay(d).getTime() - today0) / 86400000) : null;
    var endDays = dEnd ? Math.round((U.startOfDay(dEnd).getTime() - today0) / 86400000) : null;
    var dayTxt = '';
    var dayCls = '';
    if (dEnd && days != null && endDays != null) {
      if (days <= 0 && endDays >= 0) {
        dayTxt = endDays === 0 ? '今天结束' : ('进行中 · 剩 ' + endDays + ' 天');
        dayCls = ' near';
      } else if (endDays < 0) {
        dayTxt = '已过 ' + (-endDays) + ' 天';
        dayCls = ' past';
      } else {
        dayTxt = '还有 ' + days + ' 天';
        dayCls = days <= 3 ? ' near' : '';
      }
    } else {
      dayTxt = days == null ? '' : (days > 0 ? '还有 ' + days + ' 天' : (days === 0 ? (isStar ? '就是今天' : '今天') : '已过 ' + (-days) + ' 天'));
      dayCls = isStar
        ? (days === 0 ? ' today' : ((days != null && days > 0 && days <= 3) ? ' near' : (days != null && days < 0 ? ' past' : '')))
        : ((days != null && days >= 0 && days <= 3) ? ' near' : (days != null && days < 0 ? ' past' : ''));
    }
    var when = (d ? ((d.getMonth() + 1) + '/' + d.getDate()) : (ev.date || ''))
      + (dEnd ? ('–' + (dEnd.getMonth() + 1) + '/' + dEnd.getDate()) : '')
      + (ev.start ? (' ' + ev.start) : '');
    var pinCls = '';
    if (!noPin && lastPinAnim.id && lastPinAnim.id === ev.id && (Date.now() - lastPinAnim.at) < 450) {
      pinCls = lastPinAnim.on ? ' pin-anim-in' : ' pin-anim-out';
      lastPinAnim.id = '';
    }
    var row = el('<div class="cm-line' + (isStar ? ' cm-line-star' : '') + '">'
      + '<span class="cm-tag" style="background:' + U.escapeHtml(t.hex) + '">' + U.escapeHtml(t.mark || '事') + '</span>'
      + '<span class="cm-name">' + U.escapeHtml(ev.title || '未命名')
      + (isStar ? '<span class="cm-star-end" aria-hidden="true">★</span>' : '')
      + (ev.place ? '<span class="cm-sub">' + U.escapeHtml(ev.place) + '</span>' : '') + '</span>'
      + '<span class="cm-num">' + U.escapeHtml(when)
      + '<span class="cm-cd-day' + dayCls + '">'
      + U.escapeHtml(dayTxt) + '</span></span>'
      + (noSwipe ? '' : '<span class="cm-swipe-hint">归档</span>')
      + (noPin ? ''
        : ('<button class="chip-btn cm-eye' + (ev.showOnTimetable ? ' on' : '') + pinCls
          + '" type="button" title="' + (ev.showOnTimetable ? '已在周表显示（点击隐藏）' : '点击显示在周表')
          + '" aria-label="' + (ev.showOnTimetable ? '从周表隐藏' : '显示在周表')
          + '" aria-pressed="' + (ev.showOnTimetable ? 'true' : 'false') + '">'
          + arSvg('pin') + '</button>'))
      + '</div>');
    row.addEventListener('click', function () {
      if (row.__swiped || row.__lpFired) { row.__swiped = false; row.__lpFired = false; return; }     // 刚划过或长按：不当作点击
      AR.Bridge.haptic('light', row);
      openAgendaActions(ev);
    });
    if (!noPin) {
      row.querySelector('.cm-eye').addEventListener('click', function (e2) {
        e2.stopPropagation();
        var nextOn = !ev.showOnTimetable;
        lastPinAnim = { id: ev.id, on: nextOn, at: Date.now() };
        patchEvent(ev, { showOnTimetable: nextOn });
        AR.Bridge.haptic('light', row);
        afterEventChange();
        toast(nextOn ? '已显示在周表' : '已从周表隐藏');
      });
    }
    if (noSwipe) {
      bindAgendaLongPress(row, ev);
    } else {
      /**
       * 普通日程：单击 = 详情与快捷操作，长按 = 直接编辑，左右滑动 = 归档，右键 = 快捷操作。
       * 阻尼比作业那边明显大（跟手 0.78、橡皮筋 0.18、阈值 92px），
       * 而且划到位先滑回原位、再弹确认 —— 不会一划就归档。
       */
      row.addEventListener('contextmenu', function (e) {
        if (e.target && e.target.closest && e.target.closest('button, a, input, select, textarea, [data-no-swipe]')) { return; }
        e.preventDefault();
        if (row.__swipeReset) { row.__swipeReset(); }
        row.__lpFired = true;
        setTimeout(function () { row.__lpFired = false; }, 400);
        AR.Bridge.haptic('medium', row);
        openAgendaActions(ev);
      });
      bindSwipeRow(row, {
        max: 150, follow: 0.78, rubber: 0.18, threshold: 92,
        holdMs: 450,
        onHold: function () { openEventForm(ev); },
        onCommit: function () {
          confirmDanger({
            title: '归档这条日程？', sub: ev.title || '',
            text: '归档后会从日程和周表里隐藏，随时能在「已归档」里找回。',
            okLabel: '确认归档',
            onOk: function () {
              patchEvent(ev, { archived: true });
              AR.Bridge.haptic('medium', $('modalCard'));
              afterEventChange();
              toastUndo('已归档：' + (ev.title || ''), '撤销', function () {
                patchEvent(ev, { archived: false });
                afterEventChange();
              }, 5000);
            }
          });
        }
      });
    }
    return row;
  }

  /**
   * 日程（v0.4.0 合并版）：星标日程 + 时间线 + 已归档，全在这一张卡里。
   *   · 星标段置顶（日期+时间+倒数大字）—— 不绑滑动手势，归档/删除走编辑页或长按菜单
   *   · 时间线段只放**非星标**条目（同一事实不在两段里重复），左右滑动 = 归档（带确认）
   *   · 已归档段折叠在底部，可找回 / 删除
   *   · 筛选 chips 按用户实际用到的类型生成，作用于整卡
   */
  /* ══════════ 日程总览（A 月历条点阵 + B 纵向时间轴，滑块切换）══════════ */
  var AGV_TAB = 'map';
  var AGV_MONTH = null;   /* 月视图当前显示的月份 {y,m}；null = 本月 */
  var AGV_DAY = '';       /* 选中的某一天（时间轴按它筛） */

  function agvTypeOf(key) {
    var list = AR.Store.typeList ? AR.Store.typeList() : [];
    for (var i = 0; i < list.length; i++) { if (list[i].key === key) { return list[i]; } }
    return AR.Store.eventType ? AR.Store.eventType('other') : { key: 'other', label: '其他', hex: '#D9A22B' };
  }
  function agvColor(key) {
    var t = agvTypeOf(key);
    /**
     * U11：类型记录只有 `hex`（openTypeDialog 写的是 hex，没有 color / colorKey），
     * 旧写法 `t.color || U.colorHex(t.colorKey || '#5B8DEF')` 两个字段都取不到，
     * 于是**恒为默认蓝**，日程总览里所有类型看起来一个颜色。
     *
     * 颜色统一走 core 的 AR.Util.cssColor：合法 #hex 原样返回，脏值兜底成雾蓝。
     */
    return AR.Util.cssColor((t && t.hex) || '#5B8DEF');
  }

  /** A：月历条点阵（当月 + 下月），一眼看出哪几天有安排 */
  /** 月视图：一次只画一个月（一次一个月才不会在直板机上被挤到横滑） */
  function agvMonthView(byDay, todayK, ym, selDay) {
    var y = ym.y, mo = ym.m, out = '';
    var monthStart = new Date(y, mo, 1);
    var lastDay = new Date(y, mo + 1, 0).getDate();
    var lead = (monthStart.getDay() + 6) % 7;   /* 周一起 */
    var dayCount = 0;
    for (var q = 1; q <= lastDay; q++) { if (byDay[U.dateKey(new Date(y, mo, q))]) { dayCount++; } }

    out += '<div class="agv-mhead">'
      + '<button class="agv-nav" type="button" data-nav="-1" aria-label="上个月">‹</button>'
      + '<span class="agv-mtitle">' + y + ' 年 ' + (mo + 1) + ' 月</span>'
      + '<button class="agv-nav" type="button" data-nav="1" aria-label="下个月">›</button>'
      + '<span class="agv-mn">' + dayCount + ' 天有安排</span>'
      + '</div>';

    out += '<div class="agv-wk">';
    for (var h = 1; h <= 7; h++) { out += '<i>' + U.WEEKDAY_NAMES[h].replace('周', '') + '</i>'; }
    out += '</div>';

    out += '<div class="agv-grid">';
    for (var b2 = 0; b2 < lead; b2++) { out += '<span class="agv-gd empty"></span>'; }
    for (var dd = 1; dd <= lastDay; dd++) {
      var key = U.dateKey(new Date(y, mo, dd));
      var evs = byDay[key] || [];
      var hasStar = false;
      for (var swi = 0; swi < evs.length; swi++) { if (evs[swi].star) { hasStar = true; break; } }
      var cls = 'agv-gd' + (evs.length ? ' ev' : '') + (hasStar ? ' has-star' : '')
        + (key === todayK ? ' today' : '') + (key === selDay ? ' sel' : '');
      out += '<button class="' + cls + '" type="button" data-day="' + key + '"'
        + ' title="' + key + (evs.length ? ' · ' + evs.length + ' 条' : ' · 无安排') + '">'
        + (hasStar ? '<span class="agv-star-dot" aria-hidden="true">★</span>' : '')
        + '<span class="agv-gdd">' + dd + '</span>';
      if (evs.length) {
        out += '<span class="agv-pks">';
        for (var w = 0; w < evs.length && w < 4; w++) {
          out += '<i style="background:' + agvColor(evs[w].type) + '"></i>';
        }
        out += '</span>';
      }
      out += '</button>';
    }
    out += '</div>';
    return out;
  }

  /** B：纵向时间轴（按日期升序，带星期与相对天数） */
  function agvTimeline(list, todayK) {
    if (!list.length) { return '<p class="tk-muted">接下来没有日程。</p>'; }
    var out = '<div class="agv-vtl">';
    for (var i = 0; i < list.length; i++) {
      (function (e) {
        var d = U.parseDateKey(e.date);
        var n = AR.Store.daysUntil(e.date);
        var rel = n === 0 ? '今天' : (n === 1 ? '明天' : (n > 0 ? ('还有 ' + n + ' 天') : (Math.abs(n) + ' 天前')));
        out += '<div class="agv-vi' + (n === 0 ? ' now' : '') + (e.star ? ' star' : '') + '">'
          + '<span class="agv-vd"><b>' + e.date.slice(5).replace('-', '/') + '</b><em>'
          + (d ? U.WEEKDAY_NAMES[U.weekdayOf(d)] : '') + '</em></span>'
          + '<span class="agv-vdot" style="background:' + agvColor(e.type) + '"></span>'
          + '<div class="agv-vcard">' + (e.star ? '<span class="cm-star-badge">★</span>' : '')
          + '<b>' + U.escapeHtml(e.title || '') + '</b></div>'
          + '<div class="agv-vsub">' + U.escapeHtml(agvTypeOf(e.type).label) + ' · ' + rel + '</div>'
          + '</div>';
      })(list[i]);
    }
    return out + '</div>';
  }

  function openAgendaOverview() {
    if (!AGV_MONTH) { var _n = new Date(); AGV_MONTH = { y: _n.getFullYear(), m: _n.getMonth() }; }
    var now = new Date(), todayK = U.dateKey(now);
    var all = AR.Store.eventsBetween
      ? AR.Store.eventsBetween(U.dateKey(U.addDays(now, -60)), U.dateKey(U.addDays(now, 180))) : [];
    var archived = AR.Store.archivedEvents ? AR.Store.archivedEvents() : [];
    var byDay = {}, upcoming = [];
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      (byDay[e.date] = byDay[e.date] || []).push(e);
      if (e.date >= todayK) { upcoming.push(e); }
    }
    upcoming.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    var monthEnd = U.dateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    var in7 = 0, inMonth = 0, stars = 0, types = {};
    for (var u = 0; u < upcoming.length; u++) {
      var eu = upcoming[u];
      var n = AR.Store.daysUntil(eu.date);
      if (n <= 7) { in7++; }
      if (eu.date <= monthEnd) { inMonth++; }
      if (eu.star) { stars++; }
      var tk = agvTypeOf(eu.type || 'other').key;
      types[tk] = (types[tk] || 0) + 1;
    }

    var body = el('<div class="agv"></div>');
    body.appendChild(el('<div class="tk-kpis">'
      + '<div class="tk-kpi"><div class="tk-kl">未来 7 天</div><div class="tk-kv">' + in7 + '<i> 项</i></div></div>'
      + '<div class="tk-kpi"><div class="tk-kl">本月</div><div class="tk-kv">' + inMonth + '<i> 项</i></div></div>'
      + '<div class="tk-kpi"><div class="tk-kl">星标</div><div class="tk-kv">' + stars + '<i> 项</i></div></div>'
      + '<div class="tk-kpi"><div class="tk-kl">已归档</div><div class="tk-kv">' + archived.length + '<i> 项</i></div></div>'
      + '</div>'));

    /* 类型计数压成一行图例（替代原来的横条图） */
    var typeKeys = Object.keys(types);
    if (typeKeys.length) {
      var legend = '<div class="agv-legend">';
      for (var q = 0; q < typeKeys.length; q++) {
        legend += '<span class="agv-lg"><i style="background:' + agvColor(typeKeys[q]) + '"></i>'
          + U.escapeHtml(agvTypeOf(typeKeys[q]).label) + ' ' + types[typeKeys[q]] + '</span>';
      }
      body.appendChild(el(legend + '</div>'));
    }

    /* 滑块：月视图 / 时间轴 */
    var seg = el('<div class="segmented" data-segkey="agv-tab" style="margin:12px 0 10px"></div>');
    [{ k: 'map', t: '月视图' }, { k: 'list', t: '时间轴' }].forEach(function (o) {
      var b = el('<button class="seg' + (AGV_TAB === o.k ? ' active' : '') + '" type="button">' + o.t + '</button>');
      b.addEventListener('click', function () {
        if (AGV_TAB === o.k) { return; }
        AGV_TAB = o.k;
        if (o.k === 'map') { AGV_DAY = ''; }
        var sib = seg.querySelectorAll('.seg');
        for (var v = 0; v < sib.length; v++) { sib[v].classList.toggle('active', sib[v] === b); }
        syncSegPill(seg, true);
        var mb = body.parentNode;
        if (mb && mb.scrollTop) { mb.scrollTop = 0; }
        paint();
      });
      seg.appendChild(b);
    });
    body.appendChild(seg);
    var pane = el('<div class="agv-pane"></div>');
    body.appendChild(pane);

    function paint() {
      if (AGV_TAB === 'map') {
        pane.innerHTML = agvMonthView(byDay, todayK, AGV_MONTH, AGV_DAY);
        /* ‹ › 切月 */
        var navs = pane.querySelectorAll('[data-nav]');
        for (var k = 0; k < navs.length; k++) {
          (function (btn) {
            btn.addEventListener('click', function () {
              var d = Number(btn.getAttribute('data-nav')) || 0;
              AGV_MONTH = { y: AGV_MONTH.y, m: AGV_MONTH.m + d };
              var dt = new Date(AGV_MONTH.y, AGV_MONTH.m, 1);
              AGV_MONTH = { y: dt.getFullYear(), m: dt.getMonth() };
              AGV_DAY = '';
              AR.Bridge.haptic('light', btn);
              paint();
            });
          })(navs[k]);
        }
        /* 点某一天 → 切到时间轴并按那天筛 */
        var days = pane.querySelectorAll('[data-day]');
        for (var m2 = 0; m2 < days.length; m2++) {
          (function (cell) {
            cell.addEventListener('click', function () {
              AGV_DAY = cell.getAttribute('data-day');
              AGV_TAB = 'list';
              var sib2 = seg.querySelectorAll('.seg');
              for (var z = 0; z < sib2.length; z++) { sib2[z].classList.toggle('active', z === 1); }
              syncSegPill(seg, true);
              AR.Bridge.haptic('light', cell);
              paint();
            });
          })(days[m2]);
        }
      } else {
        var list2 = upcoming;
        var top = '';
        if (AGV_DAY) {
          list2 = [];
          for (var t2 = 0; t2 < all.length; t2++) { if (all[t2].date === AGV_DAY) { list2.push(all[t2]); } }
          top = '<button class="agv-chip" type="button" data-clear="1">只看 ' + AGV_DAY.slice(5).replace('-', '/') + ' ✕</button>';
        }
        pane.innerHTML = top + agvTimeline(list2.slice(0, 40), todayK)
          + (AGV_DAY ? '' : '<p class="tk-muted">只列接下来 40 条；点月视图里的某一天可以只看那天。</p>');
        var clr = pane.querySelector('[data-clear]');
        if (clr) {
          clr.addEventListener('click', function () {
            AGV_DAY = '';
            paint();
          });
        }
      }
      pane.className = 'agv-pane';
      playContentIn(pane);
    }
    paint();

    openModal({ title: '日程总览', sub: todayK + ' · 共 ' + all.length + ' 条', body: body, wide: true, actions: [], fixed: true });
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { try { syncSegPill(seg, false); } catch (e) { } });
    }
  }
  function modEvents() {
    var now = new Date();
    var todayK = U.dateKey(now);
    var today0 = U.startOfDay(now).getTime();
    var mc = customModCfg('events');
    var rangeDays = Math.max(1, Number(mc.rangeDays) || 365);
    var pinStar = mc.pinStar !== false;
    var showPast = mc.showPast !== false;
    var startK = showPast ? U.dateKey(U.addDays(now, -30)) : todayK;
    var all = AR.Store.eventsBetween
      ? AR.Store.eventsBetween(startK, U.dateKey(U.addDays(now, rangeDays))) : [];
    var archivedAll = AR.Store.archivedEvents ? AR.Store.archivedEvents() : [];
    // 筛选 chips 按「用到的活类型」自动生成（已删类型不再让筛选器卡死）
    var liveTypeMap = {};
    var tListAll = AR.Store.typeList ? AR.Store.typeList() : [];
    for (var lt = 0; lt < tListAll.length; lt++) { liveTypeMap[tListAll[lt].key] = true; }
    var usedTypes = {}, typed = false;
    var forChips = all.concat(archivedAll);
    for (var u = 0; u < forChips.length; u++) {
      var ut = forChips[u].type;
      if (ut && ut !== 'other' && liveTypeMap[ut]) { usedTypes[ut] = true; typed = true; }
    }
    if (agendaFilter !== 'all' && !usedTypes[agendaFilter]) { agendaFilter = 'all'; }
    var match = function (e) { return agendaFilter === 'all' || e.type === agendaFilter; };
    var list = [], starred = [], plains = [];
    for (var f = 0; f < all.length; f++) {
      if (!match(all[f])) { continue; }
      list.push(all[f]);
      if (pinStar && all[f].star) { starred.push(all[f]); } else { plains.push(all[f]); }
    }
    var archList = [];
    for (var ar = 0; ar < archivedAll.length; ar++) {
      if (match(archivedAll[ar])) { archList.push(archivedAll[ar]); }
    }
    // 时间线分组：今天 / 本周 / 下周 / 本月 / N 月 / 已过
    var weekThis = U.dateKey(U.addDays(U.mondayOf(now), 6));
    var weekNext = U.dateKey(U.addDays(U.mondayOf(now), 13));
    var monthEnd = U.dateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    var gToday = [], gWeek = [], gNext = [], gMonth = [], gPast = [];
    var gFar = {};
    for (var i = 0; i < plains.length; i++) {
      var ev = plains[i];
      if (ev.date < todayK) { gPast.push(ev); continue; }
      if (ev.date === todayK) { gToday.push(ev); continue; }
      if (ev.date <= weekThis) { gWeek.push(ev); continue; }
      if (ev.date <= weekNext) { gNext.push(ev); continue; }
      if (ev.date <= monthEnd) { gMonth.push(ev); continue; }
      var dd = U.parseDateKey(ev.date);
      var gk = dd ? (dd.getFullYear() + '-' + U.pad2(dd.getMonth() + 1)) : '9999-99';
      if (!gFar[gk]) {
        gFar[gk] = {
          t: dd ? ((dd.getFullYear() !== now.getFullYear() ? dd.getFullYear() + ' 年 ' : '') + (dd.getMonth() + 1) + ' 月') : '更远',
          items: []
        };
      }
      gFar[gk].items.push(ev);
    }
    var groups = [];
    if (gPast.length) { groups.push({ t: '已过', items: gPast, open: true, past: true }); }
    if (gToday.length) { groups.push({ t: '今天', items: gToday, open: true }); }
    if (gWeek.length) { groups.push({ t: '本周', items: gWeek, open: true }); }
    if (gNext.length) { groups.push({ t: '下周', items: gNext, open: false }); }
    if (gMonth.length) { groups.push({ t: '本月', items: gMonth, open: false }); }
    var farKeys = Object.keys(gFar).sort();
    for (var fk = 0; fk < farKeys.length; fk++) {
      gFar[farKeys[fk]].open = false;
      groups.push(gFar[farKeys[fk]]);
    }

    var starThisWeek = 0;
    for (var sw = 0; sw < starred.length; sw++) {
      if (starred[sw].date >= todayK && starred[sw].date <= weekThis) { starThisWeek++; }
    }
    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', 'mod-events');
    card.__rebuild = modEvents;
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('events')
      + '<span class="hw-t">日程</span>'
      + '<span class="hw-n">本周 ' + (gToday.length + gWeek.length + starThisWeek)
      + ' · 共 ' + list.length + (starred.length ? ' · ★' + starred.length : '') + '</span></div>'));
    var bodyEl = el('<div class="hw-body"></div>');


    if (typed) {
      var chips = el('<div class="cm-filters"></div>');
      var mkChip = function (key, label) {
        var on = agendaFilter === key;
        var b = el('<button class="chip-btn' + (on ? ' active' : '') + '" type="button">' + U.escapeHtml(label) + '</button>');
        b.addEventListener('click', function () {
          agendaFilter = key;
          AR.Bridge.haptic('light', b);
          refreshHomework();
        });
        chips.appendChild(b);
      };
      mkChip('all', '全部');
      var tList = AR.Store.typeList ? AR.Store.typeList() : [];
      for (var ti = 0; ti < tList.length; ti++) {
        if (usedTypes[tList[ti].key]) { mkChip(tList[ti].key, tList[ti].label); }
      }
      bodyEl.appendChild(chips);
    }

    var groupHead = function (title, n, key, dfltOpen, tone) {
      var isOpen = agendaOpen[key] != null ? agendaOpen[key] : dfltOpen;
      var isPast = (tone === true || tone === 'past');
      var isStar = (tone === 'star');
      var countHtml = isPast
        ? ('<span class="cm-past-pill">' + n + ' 项</span>')
        : (isStar
          ? ('<span class="cm-star-pill">' + n + ' 项</span>')
          : ('<span class="muted"> · ' + n + ' 项</span>'));
      var head = el('<button class="cm-group-head' + (isPast ? ' cm-group-head-past' : '') + (isStar ? ' cm-group-head-star' : '')
        + '" type="button" aria-expanded="' + (isOpen ? 'true' : 'false') + '"><span class="cm-group-arrow">▸</span>'
        + U.escapeHtml(title) + countHtml + '</button>');
      var innerWrap = el('<div class="cm-group"></div>');
      var accWrap = wrapAccordion(innerWrap, isOpen);
      head.addEventListener('click', function () {
        var curOpen = agendaOpen[key] != null ? agendaOpen[key] : dfltOpen;
        var nextOpen = !curOpen;
        agendaOpen[key] = nextOpen;
        head.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        AR.Bridge.haptic('light', head);
        animateAccordion(accWrap, nextOpen, { reveal: true });
      });
      return { head: head, wrap: innerWrap, acc: accWrap };
    };

    if (!list.length && !archList.length) {
      bodyEl.appendChild(el('<div class="muted" style="padding:2px 4px 6px">'
        + (agendaFilter === 'all'
          ? '还没有日程。点下面「＋ 添加日程」记一个考试或小目标。'
          : '这个筛选下没有日程。') + '</div>'));
    }

    // ① 星标段置顶
    if (starred.length) {
      var sg = groupHead('★ 星标日程', starred.length, '★star', true, 'star');
      for (var si = 0; si < starred.length; si++) { sg.wrap.appendChild(starRow(starred[si], today0)); }
      bodyEl.appendChild(sg.head);
      bodyEl.appendChild(sg.acc);
    }

    // ② 时间线段（非星标）
    for (var g = 0; g < groups.length; g++) {
      (function (grp) {
        var gg = groupHead(grp.t, grp.items.length, grp.t, grp.open, grp.past);
        for (var r = 0; r < grp.items.length; r++) { gg.wrap.appendChild(agendaRow(grp.items[r], today0)); }
        bodyEl.appendChild(gg.head);
        bodyEl.appendChild(gg.acc);
      })(groups[g]);
    }

    // ③ 已归档（默认收起，按日程类型分类）
    if (archList.length) {
      var ag = groupHead('已归档', archList.length, 'archived', false);
      var tOrder = AR.Store.typeList ? AR.Store.typeList() : [];
      var archBuckets = {};
      for (var ai = 0; ai < archList.length; ai++) {
        var aev = archList[ai];
        var aty = AR.Store.eventType ? AR.Store.eventType(aev.type || 'other') : { key: 'other', label: '其他', hex: '#8E8E93' };
        var ak = aty.key || 'other';
        if (!archBuckets[ak]) { archBuckets[ak] = { key: ak, type: aty, items: [] }; }
        archBuckets[ak].items.push(aev);
      }
      var archGroups = [];
      for (var ti2 = 0; ti2 < tOrder.length; ti2++) {
        var tk2 = tOrder[ti2].key;
        if (archBuckets[tk2]) { archGroups.push(archBuckets[tk2]); delete archBuckets[tk2]; }
      }
      var restKeys = Object.keys(archBuckets);
      for (var rk = 0; rk < restKeys.length; rk++) { archGroups.push(archBuckets[restKeys[rk]]); }
      for (var agi = 0; agi < archGroups.length; agi++) {
        (function (grp) {
          var subKey = 'archived:' + grp.key;
          var subOpen = (archGroups.length === 1);
          var sg2 = groupHead(grp.type.label || '其他', grp.items.length, subKey, subOpen);
          sg2.head.classList.add('cm-group-sub');
          sg2.head.insertBefore(
            el('<span class="cm-arch-dot" aria-hidden="true" style="background:' + U.escapeHtml(AR.Util.cssColor(grp.type.hex)) + '"></span>'),
            sg2.head.children[1] || null
          );
          for (var si2 = 0; si2 < grp.items.length; si2++) { sg2.wrap.appendChild(archivedRow(grp.items[si2])); }
          ag.wrap.appendChild(sg2.head);
          ag.wrap.appendChild(sg2.acc);
        })(archGroups[agi]);
      }
      bodyEl.appendChild(ag.head);
      bodyEl.appendChild(ag.acc);
    }
    card.appendChild(bodyEl);

    /* 卡底：日程总览 + 添加日程（与任务模块同一个位置） */
    var foot = el('<div class="tk-foot"></div>');
    var ovBtn = el('<button class="tk-fbtn" type="button">日程总览</button>');
    /* 点按 = 日程总览；长按 520ms = 年度/月度报告 */
    bindTapHold(ovBtn, function () {
      AR.Bridge.haptic('light', ovBtn); openAgendaOverview();
    }, function () { openYearReport('agenda'); });
    var addBtn = el('<button class="tk-fbtn tk-fbtn-p" type="button">＋ 添加日程</button>');
    addBtn.addEventListener('click', function () {
      AR.Bridge.haptic('light', addBtn);
      openEventForm({ date: todayK, star: false, showOn: false });
    });
    foot.appendChild(ovBtn); foot.appendChild(addBtn);
    card.appendChild(foot);
    return card;
  }

  /** 已归档行：标题 + 日期 + 找回 / 删除（都带确认；星标删除要长按） */
  function archivedRow(ev) {
    var d = U.parseDateKey(ev.date);
    var dt = (d ? ((d.getMonth() + 1) + '/' + d.getDate()) : ev.date) + (ev.start ? ' ' + ev.start : '');
    var row = el('<div class="cm-line">'
      + '<span class="cm-name">' + U.escapeHtml(ev.title || '未命名')
      + '<span class="cm-sub">' + U.escapeHtml(dt) + (ev.star ? ' · ★' : '') + '</span></span>'
      + '<button class="chip-btn cm-arch-back" type="button">找回</button>'
      + '<button class="lt-del" type="button" title="删除">✕</button></div>');
    row.querySelector('.cm-arch-back').addEventListener('click', function () {
      patchEvent(ev, { archived: false });
      AR.Bridge.haptic('medium', row);
      afterEventChange();
      toast('已找回：' + (ev.title || ''));
    });
    row.querySelector('.lt-del').addEventListener('click', function () {
      confirmDanger({
        title: '删除这条日程？', sub: ev.title || '',
        text: '删了就找不回来了' + (ev.star ? '。这条是星标日程，需要按住确认。' : '。'),
        okLabel: '确认删除',
        hold: ev.star ? 2000 : 0,
        onOk: function () {
          AR.Store.removeEvent(ev.id);
          AR.Bridge.haptic('warn', $('modalCard'));
          afterEventChange();
          toastUndo('已删除日程：' + (ev.title || ''), '撤销', function () {
            AR.Store.restore('events', ev.id);
            afterEventChange();
          });
        }
      });
    });
    return row;
  }

  /** 星标行：主题色柔光高亮 + 四列与普通日程对齐；不绑滑动手势 */
  function starRow(ev, today0) {
    return agendaRow(ev, today0, { star: true, noSwipe: true });
  }

  function modSemester() {
    var sem = AR.Store.currentSemester();
    var mc = customModCfg('semester');
    var showKeyDates = mc.showKeyDates !== false;
    var showWeekCount = mc.showWeekCount !== false;
    var total = (sem && sem.weekCount) || 20;
    var weekNo = AR.Schedule.weekNumber(new Date());
    var rate = Math.max(0, Math.min(1, weekNo / total));
    var weekN = 0;
    if (showWeekCount) {
      var safeWeek = Math.max(1, Math.min(weekNo, total));
      for (var w = 1; w <= 7; w++) {
        try { weekN += (AR.Schedule.weekItems(safeWeek, w) || []).length; } catch (e) { }
      }
    }
    var mid = weekNo < 1 ? '还没开学' : (weekNo > total ? '学期已结束' : (showWeekCount ? ('本周 ' + weekN + ' 节课') : ''));
    var big = weekNo < 1 ? 0 : (weekNo > total ? total : weekNo);
    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', 'mod-semester');
    card.__rebuild = modSemester;
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('semester')
      + '<span class="hw-t">学期进度</span>'
      + '<span class="hw-n">' + U.escapeHtml((sem && sem.name) || '') + '</span></div>'));
    var bodyEl = el('<div class="hw-body"></div>');
    var midWeek = Math.max(1, Math.round(total / 2));
    bodyEl.appendChild(el('<div class="cm-semester">'
      + '<div class="cm-semester-val"><b>' + big + '</b>'
      + '<span class="muted"> / ' + total + ' 周' + (mid ? (' · ' + U.escapeHtml(mid)) : '') + '</span></div>'
      + '<div class="cm-sem-wrap">'
      + '<div class="lt-bar big"><i class="cm-sem-fill" style="width:' + Math.round(rate * 100) + '%"></i></div>'
      + '<span class="cm-sem-mark" style="left:50%">期中 · 第 ' + midWeek + ' 周</span>'
      + '<span class="cm-sem-mark end" style="left:100%">期末 · 第 ' + total + ' 周</span>'
      + '</div>'
      + '</div>'));
    card.appendChild(bodyEl);
    if (showKeyDates) {
      /* 最近的几个关键时间点（期中 / 期末 / DDL）—— 点一条直接编辑 */
      var kds = AR.Store.semesterKeyDates ? AR.Store.semesterKeyDates() : [];
      var upcoming = [];
      for (var ki = 0; ki < kds.length && upcoming.length < 3; ki++) {
        if (AR.Store.daysUntil(kds[ki].date) >= 0) { upcoming.push(kds[ki]); }
      }
      if (upcoming.length) {
        var kdBox = el('<div class="cm-sem-kds"></div>');
        for (var kj = 0; kj < upcoming.length; kj++) {
          (function (kd) {
            var n = AR.Store.daysUntil(kd.date);
            var when = n === 0 ? '今天' : ('还有 ' + n + ' 天');
            var row = el('<button class="cm-sem-kd" type="button">'
              + '<span class="cm-sem-kdd">' + U.escapeHtml(kd.date.slice(5).replace('-', '/')) + '</span>'
              + '<span class="cm-sem-kdn">' + U.escapeHtml(kd.title || '') + '</span>'
              + '<span class="cm-sem-kdw">' + when + '</span></button>');
            row.addEventListener('click', function () {
              AR.Bridge.haptic('light', row);
              if (AR.Panels && AR.Panels.openKeyDateEdit) { AR.Panels.openKeyDateEdit(kd); }
            });
            kdBox.appendChild(row);
          })(upcoming[kj]);
        }
        bodyEl.appendChild(kdBox);
      } else {
        var kdAdd = el('<button class="cm-sem-kdadd" type="button">＋ 添加期中 / 期末时间点</button>');
        kdAdd.addEventListener('click', function () {
          AR.Bridge.haptic('light', kdAdd);
          if (AR.Panels && AR.Panels.openKeyDateEdit) { AR.Panels.openKeyDateEdit(null); }
        });
        bodyEl.appendChild(kdAdd);
      }
    }
    return card;
  }

  /* ── v0.3.8b 新增模块：本周课表 / 日历 / 空闲 / 倒计时 / 待办速记 ── */

  /** 本周课表：周一到周日 7 列迷你格子，点小块进课程编辑器 */
  function modWeekgrid() {
    var mc = customModCfg('weekgrid');
    var showWeekend = mc.showWeekend !== false;
    var showTime = mc.showTime !== false;
    var maxWd = showWeekend ? 7 : 5;
    var weekNo = AR.Schedule.weekNumber(new Date());
    var todayWd = U.weekdayOf(new Date());
    var colData = [], total = 0;
    for (var w = 1; w <= maxWd; w++) {
      var items = [];
      try { items = AR.Schedule.weekItems(weekNo, w) || []; } catch (e) { }
      colData.push(items);
      total += items.length;
    }
    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', 'mod-weekgrid');
    card.__rebuild = modWeekgrid;
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('weekgrid')
      + '<span class="hw-t">本周课表</span>'
      + '<span class="hw-n">第 ' + weekNo + ' 周 · ' + total + ' 节</span></div>'));
    var bodyEl = el('<div class="hw-body"></div>');
    if (!total) {
      bodyEl.appendChild(el('<div class="muted" style="padding:2px 4px 6px">这周没有课。</div>'));
      card.appendChild(bodyEl);
      return card;
    }
    var grid = el('<div class="cm-week' + (showWeekend ? '' : ' cm-week-5') + '"></div>');
    var monday = U.mondayOf(new Date());
    for (var w2 = 1; w2 <= maxWd; w2++) {
      (function (wd, items) {
        var dd = U.addDays(monday, wd - 1);
        var col = el('<div class="cm-wcol' + (wd === todayWd ? ' today' : '') + '">'
          + '<div class="cm-wday">' + U.WEEKDAY_NAMES[wd] + ' ' + dd.getDate() + '</div></div>');
        if (!items.length) {
          col.appendChild(el('<div class="cm-wfree">没课</div>'));
        } else {
          for (var i = 0; i < items.length; i++) {
            (function (it) {
              var chip = el('<button class="cm-wchip" type="button" title="'
                + U.escapeHtml(itemTitle(it) + ' ' + fmtRange(it)) + '">'
                + '<b>' + U.escapeHtml(itemTitle(it)) + '</b>'
                + (showTime ? ('<span>' + U.escapeHtml(it.start || fmtRange(it)) + '</span>') : '') + '</button>');
              chip.addEventListener('click', function () {
                AR.Bridge.haptic('light', chip);
                openCourseModal(it, { readOnly: true });
              });
              col.appendChild(chip);
            })(items[i]);
          }
        }
        grid.appendChild(col);
      })(w2, colData[w2 - 1]);
    }
    bodyEl.appendChild(grid);
    card.appendChild(bodyEl);
    return card;
  }

  /** 日历模块（v0.3.9 增强）：可翻月、「今天」快捷跳回；
   *  点一天看那天的课（可点进编辑器）和事件，事件按类型着色点。 */
  var calView = { y: 0, m: 0, sel: '' };
  function modCalendar() {
    var now = new Date();
    if (!calView.y) { calView.y = now.getFullYear(); calView.m = now.getMonth(); calView.sel = U.dateKey(now); }
    var year = calView.y, month = calView.m;
    var todayK = U.dateKey(now);
    var mc = customModCfg('calendar');
    var startSun = mc.startDay === 'sun';
    var showScope = mc.showScope || 'all';
    var daysInMonth = new Date(year, month + 1, 0).getDate();
    var lead = startSun ? new Date(year, month, 1).getDay() : ((new Date(year, month, 1).getDay() + 6) % 7);
    var evs = AR.Store.eventsBetween
      ? AR.Store.eventsBetween(U.dateKey(new Date(year, month, 1)), U.dateKey(new Date(year, month, daysInMonth))) : [];
    var evByDay = {};
    for (var i = 0; i < evs.length; i++) {
      var dk = evs[i].date;
      if (!evByDay[dk]) { evByDay[dk] = []; }
      evByDay[dk].push(evs[i]);
    }
    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', 'mod-calendar');
    card.__rebuild = modCalendar;
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('calendar')
      + '<span class="hw-t">日历</span>'
      + '<span class="hw-n">' + year + ' 年 ' + (month + 1) + ' 月 · ' + evs.length + ' 个事件</span></div>'));
    var bodyEl = el('<div class="hw-body"></div>');

    // —— 翻月 + 回今天 ——
    var nav = el('<div class="cm-cal-nav"></div>');
    var prevB = el('<button class="chip-btn" type="button" title="上个月">‹</button>');
    var nextB = el('<button class="chip-btn" type="button" title="下个月">›</button>');
    var todayB = el('<button class="chip-btn" type="button">回到今天</button>');
    prevB.addEventListener('click', function () {
      calView.m--;
      if (calView.m < 0) { calView.m = 11; calView.y--; }
      calView.sel = U.dateKey(new Date(calView.y, calView.m, 1));
      AR.Bridge.haptic('light', prevB);
      refreshHomework();
    });
    nextB.addEventListener('click', function () {
      calView.m++;
      if (calView.m > 11) { calView.m = 0; calView.y++; }
      calView.sel = U.dateKey(new Date(calView.y, calView.m, 1));
      AR.Bridge.haptic('light', nextB);
      refreshHomework();
    });
    todayB.addEventListener('click', function () {
      calView.y = now.getFullYear();
      calView.m = now.getMonth();
      calView.sel = todayK;
      AR.Bridge.haptic('light', todayB);
      refreshHomework();
    });
    nav.appendChild(prevB);
    nav.appendChild(el('<span class="cm-cal-label">' + year + ' 年 ' + (month + 1) + ' 月</span>'));
    nav.appendChild(nextB);
    nav.appendChild(todayB);
    bodyEl.appendChild(nav);

    // —— 月历格子 ——
    var grid = el('<div class="cm-cal"></div>');
    var names = startSun ? ['日', '一', '二', '三', '四', '五', '六'] : ['一', '二', '三', '四', '五', '六', '日'];
    for (var n = 0; n < 7; n++) { grid.appendChild(el('<div class="cm-cal-wd">' + names[n] + '</div>')); }
    for (var L = 0; L < lead; L++) { grid.appendChild(el('<div class="cm-cal-cell empty"></div>')); }
    for (var d = 1; d <= daysInMonth; d++) {
      (function (day) {
        var key = year + '-' + U.pad2(month + 1) + '-' + U.pad2(day);
        var dayEvs = evByDay[key] || [];
        var dots = '';
        for (var e2 = 0; e2 < Math.min(dayEvs.length, 3); e2++) {
          var t2 = AR.Store.eventType(dayEvs[e2].type);
          dots += '<i style="background:' + U.escapeHtml(t2.hex) + '"></i>';
        }
        var cell = el('<button class="cm-cal-cell' + (key === todayK ? ' today' : '')
          + (key === calView.sel ? ' sel' : '') + '" type="button">'
          + '<span>' + day + '</span><span class="cm-cal-dots">' + dots + '</span></button>');
        cell.addEventListener('click', function () {
          AR.Bridge.haptic('light', cell);
          calView.sel = key;
          refreshHomework();
        });
        grid.appendChild(cell);
      })(d);
    }
    bodyEl.appendChild(grid);

    // —— 选中那天：按配置显示课程 / 日程 ——
    var selD = U.parseDateKey(calView.sel) || now;
    var items = (showScope === 'events') ? [] : (AR.Schedule.dayItems(selD, AR.Store.currentSemester()) || []);
    var selEvs = (showScope === 'courses') ? [] : (evByDay[calView.sel] || []);
    var detail = el('<div class="cm-cal-detail"></div>');
    var metaParts = [];
    if (showScope !== 'events') { metaParts.push(items.length ? (items.length + ' 节课') : '没课'); }
    if (showScope !== 'courses' && selEvs.length) { metaParts.push(selEvs.length + ' 个事件'); }
    detail.appendChild(el('<div class="cm-cal-daytitle"><b>'
      + (selD.getMonth() + 1) + ' 月 ' + selD.getDate() + ' 日 · ' + U.WEEKDAY_NAMES[U.weekdayOf(selD)]
      + '</b>' + (metaParts.length ? ('<span class="muted"> · ' + metaParts.join(' · ') + '</span>') : '') + '</div>'));
    if (!items.length && !selEvs.length) {
      detail.appendChild(el('<div class="muted" style="padding:2px 4px 4px">这天没有安排。</div>'));
    }
    for (var ci = 0; ci < items.length; ci++) {
      (function (it) {
        var room = (it.location && it.location.raw) ? it.location.raw : '';
        var row = el('<button class="cm-line" type="button">'
          + '<span class="cm-name">' + U.escapeHtml(itemTitle(it))
          + (room ? '<span class="cm-sub">' + U.escapeHtml(room) + '</span>' : '') + '</span>'
          + '<span class="cm-num">' + U.escapeHtml(fmtRange(it)) + '</span></button>');
        row.addEventListener('click', function () {
          AR.Bridge.haptic('light', row);
          openCourseModal(it, { readOnly: true });
        });
        detail.appendChild(row);
      })(items[ci]);
    }
    for (var ei = 0; ei < selEvs.length; ei++) {
      (function (ev) {
        var t = AR.Store.eventType(ev.type);
        var when = (ev.start ? ev.start + (ev.end ? '–' + ev.end : '') : '');
        detail.appendChild(el('<div class="cm-line">'
          + '<span class="cm-tag" style="background:' + U.escapeHtml(t.hex) + '">' + U.escapeHtml(t.label) + '</span>'
          + '<span class="cm-name">' + U.escapeHtml(ev.title || '未命名')
          + (ev.place ? '<span class="cm-sub">' + U.escapeHtml(ev.place) + '</span>' : '') + '</span>'
          + '<span class="cm-num">' + U.escapeHtml(when) + '</span></div>'));
      })(selEvs[ei]);
    }
    bodyEl.appendChild(detail);
    card.appendChild(bodyEl);
    return card;
  }

  /** 今天没课时段：课与课之间的空档（≥10 分钟才列），方便插自习 */
  function modFreetime() {
    var now = new Date();
    var nowMin = now.getHours() * 60 + now.getMinutes();
    var mc = customModCfg('freetime');
    var minGap = Math.max(1, Number(mc.minGap) || 10);
    var onlyFuture = mc.onlyFuture === true;
    var items = AR.Schedule.dayItems(now, AR.Store.currentSemester()) || [];
    var timed = [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].startMin != null && items[i].endMin != null) { timed.push(items[i]); }
    }
    timed.sort(function (a, b) { return a.startMin - b.startMin; });
    var gaps = [];
    for (var g = 1; g < timed.length; g++) {
      var from = timed[g - 1].endMin, to = timed[g].startMin;
      if (to - from >= minGap && (!onlyFuture || to > nowMin)) {
        gaps.push({ from: from, to: to, mins: to - from });
      }
    }
    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', 'mod-freetime');
    card.__rebuild = modFreetime;
    var totalMin = 0;
    for (var m = 0; m < gaps.length; m++) { totalMin += gaps[m].mins; }
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('freetime')
      + '<span class="hw-t">没课时段</span>'
      + '<span class="hw-n">' + (gaps.length
        ? gaps.length + ' 段 · 共 ' + (Math.round(totalMin / 6) / 10) + ' 小时'
        : (timed.length ? (onlyFuture ? '后续暂无空档' : '课间没有像样的空档') : '今天整天没课')) + '</span></div>'));
    var bodyEl = el('<div class="hw-body"></div>');
    if (!timed.length) {
      bodyEl.appendChild(el('<div class="muted" style="padding:2px 4px 6px">今天一节课都没有，整天都是你的。</div>'));
    } else if (!gaps.length) {
      bodyEl.appendChild(el('<div class="muted" style="padding:2px 4px 6px">'
        + (onlyFuture ? '今天剩余时间没有超过 ' : '课排得比较满，课间不足 ')
        + minGap + ' 分钟' + (onlyFuture ? '的空档。' : '就不列了。') + '</div>'));
    } else {
      var hhmm = function (min) { return U.pad2(Math.floor(min / 60)) + ':' + U.pad2(min % 60); };
      for (var gi = 0; gi < gaps.length; gi++) {
        var gp = gaps[gi];
        bodyEl.appendChild(el('<div class="cm-line"><span class="cm-name">' + hhmm(gp.from) + ' – ' + hhmm(gp.to)
          + '<span class="cm-sub">空闲 ' + (gp.mins >= 60
            ? (Math.floor(gp.mins / 60) + ' 小时' + (gp.mins % 60 ? ' ' + (gp.mins % 60) + ' 分' : ''))
            : gp.mins + ' 分钟') + '</span></span></div>'));
      }
    }
    card.appendChild(bodyEl);
    return card;
  }

  /** 待办速记：state.quickTodos = [{ id, text, done, at }] */
  function todoList() {
    var st = AR.Store.get();
    return st.quickTodos || (st.quickTodos = []);
  }

  /** v0.4.1：列表只显示没删的（删掉的进回收站） */
  function todoLiveList() {
    if (AR.Store.quickTodoList) { return AR.Store.quickTodoList(); }
    var all = todoList(), out = [];
    for (var i = 0; i < all.length; i++) { if (!all[i].deletedAt) { out.push(all[i]); } }
    return out;
  }

  /* ══════════ 待办速记（照「作业」的做法）══════════
     右滑划掉（flyOut + 「划掉」提示）、「已完成 · N」折叠分组（长按找回）、
     卡底两个按钮；点条目打开弹窗改文字。样式直接复用作业的 .hw-row/.hw-done-head。
     ══════════════════════════════════════════════════ */
  var QT_DONE_OPEN = false;
  var QT_DONE_INIT = false;

  /** 待办速记要不要出现在今日日程（设置 → 作业与日程 的开关，默认关） */
  function qtInToday() {
    var sc = S.settings && S.settings.schedule;
    return !!(sc && sc.quickTodo && sc.quickTodo.inToday === true);
  }

  /** 一条未完成的速记：右滑划掉；点一下改文字 */
  function qtRow(item) {
    var node = el('<div class="hw-row" data-id="' + item.id + '">'
      + '<span class="hw-text">' + U.escapeHtml(item.text) + '</span>'
      + '<span class="hw-swipe-hint">划掉</span></div>');
    bindSwipeRow(node, {
      flyOut: true,
      onCommit: function () {
        AR.Store.quickTodoToggle(item.id, true);
        AR.Bridge.haptic('medium', node);
        refreshHomework();
        toastUndo('已完成：' + (item.text || ''), '撤销', function () {
          AR.Store.quickTodoToggle(item.id, false);
          refreshHomework();
        }, 5000);
      }
    });
    node.addEventListener('click', function () {
      if (node.__swiped || node.__lpFired) { node.__swiped = false; node.__lpFired = false; return; }
      openQuickTodoEdit(item);
    });
    node.addEventListener('contextmenu', function (ev) {
      ev.preventDefault();
      AR.Bridge.haptic('light', node);
      openQuickTodoEdit(item);
    });
    return node;
  }

  /** 一条已完成的速记：长按找回（与作业一致） */
  function qtDoneRow(item) {
    var when = item.doneAt ? U.dateKey(new Date(item.doneAt)) : '';
    var node = el('<div class="hw-row done" data-id="' + item.id + '">'
      + '<span class="hw-tick">✓</span>'
      + '<span class="hw-text">' + U.escapeHtml(item.text) + '</span>'
      + (when ? '<span class="hw-when">' + hwShortDate(when) + '</span>' : '')
      + '<span class="hw-hold">长按找回</span></div>');
    bindLongPress(node, function () {
      AR.Store.quickTodoToggle(item.id, false);
      AR.Bridge.haptic('medium', node);
      toast('已找回：' + item.text);
      refreshHomework();
    }, 600);
    node.addEventListener('click', function () {
      if (node.__lpFired) { node.__lpFired = false; return; }
      openQuickTodoEdit(item);
    });
    return node;
  }

  /** 速记卡片（「我的」模块与今日日程共用；opts.key 决定 data-hwnode，用于局部刷新） */
  function qtCard(opts) {
    opts = opts || {};
    var all = AR.Store.quickTodoList ? AR.Store.quickTodoList() : [];
    var op = [], dn2 = [];
    for (var i = 0; i < all.length; i++) { (all[i].done ? dn2 : op).push(all[i]); }
    op.reverse(); dn2.reverse();   /* 新记的排前面 */

    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', opts.key || 'mod-todo');
    card.__rebuild = function () { return qtCard(opts); };
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('todo')
      + '<span class="hw-t">待办速记</span>'
      + '<span class="hw-n">' + (all.length ? (op.length + ' 条没做 / 共 ' + all.length) : '暂无记录') + '</span></div>'));
    /* 添加：保持原来的内联输入框样式（随手记一条 + ＋） */
    var addRow = el('<div class="cm-todo-add">'
      + '<input class="input" id="qtText" placeholder="随手记一条…">'
      + '<button class="chip-btn" id="qtAdd" type="button">＋</button></div>');
    card.appendChild(addRow);
    var doAdd = function () {
      var inp = addRow.querySelector('#qtText');
      var txt = ((inp && inp.value) || '').trim();
      if (!txt) { toast('先写点什么'); return; }
      AR.Store.quickTodoUpsert({ text: txt });
      inp.value = '';
      AR.Bridge.haptic('light', addRow);
      toast('已记下：' + txt);
      refreshHomework();
    };
    addRow.querySelector('#qtAdd').addEventListener('click', doAdd);
    addRow.querySelector('#qtText').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); doAdd(); }
    });

    var bodyEl = el('<div class="hw-body"><div class="hw-list"></div></div>');
    var listBox = bodyEl.querySelector('.hw-list');
    if (op.length) {
      for (var o = 0; o < op.length; o++) { listBox.appendChild(qtRow(op[o])); }
    } else if (dn2.length) {
      listBox.appendChild(el('<div class="hw-empty muted">已全部完成 ✓</div>'));
    } else {
      listBox.appendChild(el('<div class="hw-empty muted">暂无记录</div>'));
    }
    if (dn2.length) {
      var head = el('<button class="hw-done-head' + (QT_DONE_OPEN ? ' open' : '') + '" type="button">已完成 ' + dn2.length
        + '<span class="hw-done-hint">点开可找回</span><span class="hw-chev">▸</span></button>');
      var dnBox = el('<div class="hw-done"></div>');
      for (var q = 0; q < dn2.length; q++) { dnBox.appendChild(qtDoneRow(dn2[q])); }
      var dnAcc = wrapAccordion(dnBox, QT_DONE_OPEN);
      head.addEventListener('click', function () {
        QT_DONE_OPEN = !QT_DONE_OPEN;
        head.classList.toggle('open', QT_DONE_OPEN);
        AR.Bridge.haptic('light', head);
        animateAccordion(dnAcc, QT_DONE_OPEN, { reveal: true });
      });
      listBox.appendChild(head);
      listBox.appendChild(dnAcc);
    }
    card.appendChild(bodyEl);

    /* 卡底只在「我的」里给管理按钮；今日日程里保持干净 */
    if (!opts.inToday) {
      var foot = el('<div class="tk-foot"></div>');
      var clr = el('<button class="tk-fbtn" type="button"' + (dn2.length ? '' : ' disabled style="opacity:.45"') + '>清掉已完成</button>');
      clr.addEventListener('click', function () {
        if (!dn2.length) { toast('还没有做完的'); return; }
        confirmDanger({
          title: '清掉 ' + dn2.length + ' 条已完成？', sub: '',
          text: '清掉的会进回收站，之后去「设置 → 数据与同步 → 回收站」也能找回。',
          okLabel: '清掉',
          onOk: function () {
            var arr = AR.Store.quickTodoList();
            var ids = [];
            for (var k = 0; k < arr.length; k++) {
              if (arr[k].done) {
                ids.push(arr[k].id);
                AR.Store.quickTodoRemove(arr[k].id);
              }
            }
            refreshHomework();
            if (ids.length) {
              toastUndo('已清掉 ' + ids.length + ' 条已完成速记', '撤销', function () {
                for (var r = 0; r < ids.length; r++) { AR.Store.restore('quickTodos', ids[r]); }
                refreshHomework();
              }, 5000);
            }
          }
        });
      });
      foot.appendChild(clr);
      card.appendChild(foot);
    }
    return card;
  }

  /** 「我的」模块入口 */
  function modTodo() {
    var mc = customModCfg('todo');
    if (!QT_DONE_INIT) { QT_DONE_OPEN = !!mc.defaultDoneOpen; QT_DONE_INIT = true; }
    return qtCard({ key: 'mod-todo' });
  }

  /** 今日日程里的速记卡（同一个渲染，换个 data-hwnode 以便分别刷新） */
  function qtTodayCard() { return qtCard({ key: 'qt-today', inToday: true }); }

  /** 新建 / 编辑一条速记（文字 + 删除） */
  function openQuickTodoEdit(item) {
    var isNew = !item;
    var cur = item || { text: '' };
    var body = el('<div class="lt-edit"><div class="field">'
      + '<label class="field-label">内容</label>'
      + '<input class="input" id="qtEditText" placeholder="随手记一条…" value="'
      + U.escapeHtml(cur.text || '') + '"></div></div>');
    var acts = [{
      label: isNew ? '添加' : '保存', kind: 'primary',
      onClick: function (close) {
        var el2 = body.querySelector('#qtEditText');
        var txt = ((el2 && el2.value) || '').trim();
        if (!txt) { toast('先写点什么'); return; }
        AR.Store.quickTodoUpsert({ id: isNew ? null : cur.id, text: txt });
        close();
        refreshHomework();
        toast(isNew ? ('已记下：' + txt) : '已保存');
      }
    }];
    if (!isNew) {
      acts.unshift({
        label: '删除', kind: 'danger',
        onClick: function () {
          confirmDanger({
            title: '删除这条速记？', sub: cur.text || '',
            text: '删了会进回收站，5 秒内可以撤销，之后也能在回收站找回。',
            okLabel: '确认删除',
            closeParent: true,
            onOk: function () {
              AR.Store.quickTodoRemove(cur.id);
              refreshHomework();
              toastUndo('已删除速记：' + (cur.text || ''), '撤销', function () {
                AR.Store.restore('quickTodos', cur.id);
                refreshHomework();
              });
            }
          });
        }
      });
    }
    openModal({ title: isNew ? '新建速记' : '编辑速记', body: body, actions: acts });
    /* 速记本来就是要打字，这里聚焦输入框是期望行为（与任务编辑不同） */
    setTimeout(function () {
      var el3 = body.querySelector('#qtEditText');
      if (el3 && el3.focus) { el3.focus(); }
    }, 60);
  }

  var CUSTOM_MODULE_BUILDERS = {
    focus: modFocus,
    tasks: modTasks,
    homework: modHomework,
    longterm: modLongterm,
    todaycourses: modTodaycourses,
    nextclass: modNextClass,
    events: modEvents,
    semester: modSemester,
    weekgrid: modWeekgrid,
    calendar: modCalendar,
    freetime: modFreetime,
    todo: modTodo
  };

  /* ── 今日页 ───────────────────────────────────────────────── */

  function fmtRange(item) {
    if (!item.start || !item.end) { return item.periodLabel || '时间待定'; }
    return item.start + ' – ' + item.end;
  }

  /**
   * 与「现在」的相对描述。
   * 注意要带上日期：早期版本只看时分，第二天早上的课会被算成「已结束」。
   */
  function relativeText(item, now, day) {
    if (item.startMin == null) { return ''; }
    var target = day || item.date || now;
    var dayDiff = U.daysBetween(now, target);
    if (dayDiff > 0) {
      if (dayDiff === 1) { return '明天'; }
      if (dayDiff === 2) { return '后天'; }
      return dayDiff + ' 天后';
    }
    if (dayDiff < 0) { return Math.abs(dayDiff) + ' 天前'; }
    var nowMin = now.getHours() * 60 + now.getMinutes();
    var diff = item.startMin - nowMin;
    if (diff > 0) {
      if (diff < 60) { return diff + ' 分钟后开始'; }
      return Math.floor(diff / 60) + ' 小时 ' + (diff % 60) + ' 分钟后开始';
    }
    if (item.endMin != null && nowMin <= item.endMin) { return '正在进行'; }
    return '已结束';
  }

  /** compact 态的摘要块：收起的那一栏只显示一两行，绝不出现被挤成竖排的文字 */
  function compactBlock(big, small, hint, accent) {
    var bar = accent ? '<span class="zc-bar" style="background:' + AR.Util.cssColor(accent) + '"></span>' : '';
    return el('<div class="zone-compact' + (accent ? ' has-accent' : '') + '" data-fk="zc-main">' + bar
      + '<div class="zc-big">' + U.escapeHtml(big) + '</div>'
      + '<div class="zc-small">' + U.escapeHtml(small || '') + '</div>'
      + (hint ? '<div class="zc-hint">' + U.escapeHtml(hint) + '</div>' : '')
      + '</div>');
  }

  /**
   * 「最近的课」的时间状态色（阈值与颜色都能在设置里改）：
   *   live  正在上课        → 默认蓝
   *   near  距上课 ≤ 15 分钟 → 默认红
   *   soon  距上课 ≤ 30 分钟 → 默认黄
   *   其它  null（保持课程原色、边框不加粗）
   */
  function nextStatusOf(target, now) {
    var cfg = (S.settings && S.settings.nextAlert) || {};
    if (cfg.enabled === false || !target || !target.item) { return null; }
    var colors = cfg.colors || {};
    var thick = cfg.thickBorder !== false;
    var day = target.day || U.startOfDay(now);
    var item = target.item;
    var startMs = toMs(day, item.start);
    var endMs = toMs(day, item.end);
    if (!startMs) { return null; }
    if (endMs && now.getTime() >= startMs && now.getTime() < endMs) {
      return { key: 'live', label: '正在上课', color: colors.live || '#5B8DEF', thick: thick };
    }
    var mins = (startMs - now.getTime()) / 60000;
    var near = Number(cfg.nearMin) || 15;
    var soon = Number(cfg.soonMin) || 30;
    if (mins > 0 && mins <= near) {
      return { key: 'near', label: near + ' 分钟内上课', color: colors.near || '#E5484D', thick: thick };
    }
    if (mins > 0 && mins <= soon) {
      return { key: 'soon', label: soon + ' 分钟内上课', color: colors.soon || '#D9A22B', thick: thick };
    }
    return null;
  }

  function renderToday(opts) {
    opts = opts || {};
    var now = new Date();
    var isToday = U.sameDay(cursorDate, now);
    var sem = AR.Store.currentSemester();
    var weekNo = AR.Schedule.weekNumber(cursorDate, sem);
    var ex = Layout.expanded;
    /**
     * 今日日程的卡片密度（设置 → 布局与尺寸 里的开关，默认开）：
     *   紧凑（默认）—— 每节课一条长卡片（时间 / 课名 / 地点 / 老师），
     *                 一屏能看下整整一天的课，点卡片看详情 + 编辑；
     *   详细        —— 每节课带 6 个信息格 + 快捷按钮，可以逐格点开改，
     *                 代价是一节课占掉半屏，课多时要滑很久。
     */
    var todayCompact = !(S.settings.appearance && S.settings.appearance.todayCompact === false);

    $('todayTitle').textContent = isToday ? '今日' : (cursorDate.getMonth() + 1) + ' 月 ' + cursorDate.getDate() + ' 日';
    var sub = U.WEEKDAY_NAMES[U.weekdayOf(cursorDate)];
    if (sem) { sub += ' · ' + sem.name + ' 第 ' + Math.max(weekNo, 1) + ' 周'; }
    $('todaySub').textContent = sub;
    $('railWeekInfo').textContent = sem ? ('第 ' + Math.max(weekNo, 1) + ' 周') : '';
    $('railVersion').textContent = 'v' + AR.Const.APP_VERSION;
    updateClock();

    var items = AR.Schedule.dayItems(cursorDate, sem);
    $('todayBadge').textContent = items.length ? (items.length + ' 节课') : '无课';
    $('weekBadge').textContent = '第 ' + Math.max(weekNo, 1) + ' 周';

    /* 今日时间线 */
    var body = $('todayBody');
    body.innerHTML = '';
    var detailed = (ex === 'today');
    /**
     * 展开态下另外两栏的呈现层级：
     *   compact —— 被挤到很窄（≤1/3），只留一行摘要，点一下切过来
     *   普通    —— 左右布局里右侧那栏仍然有 38% 宽度，继续显示完整内容
     */
    var compactMap = compactZones(ex, Layout.preset);
    var weekCompact = compactMap.week;
    var nextCompact = compactMap.next;

    if (ex && !detailed) {
      var lastEnd = items.length ? (items[items.length - 1].end || '—') : '';
      body.appendChild(compactBlock(items.length ? (items.length + ' 节课') : (isToday ? '今天没有课' : '这一天没有课'),
        items.length ? ((items[0].start || '—') + ' – ' + lastEnd) : '', '点开看今日安排'));
      renderWeekRail(weekNo, sem, ex === 'week', weekCompact);
      renderNextPanel(now, ex === 'next', nextCompact);
      return;
    }
    var dayEvents = AR.Store.eventsOf ? AR.Store.eventsOf(cursorDate) : [];
    var hasCourses = (S.courses || []).some(function (c) { return c && !c.deletedAt; });
    var eventsRendered = false;
    if (!items.length) {
      if (!hasCourses) {
        for (var ei0 = 0; ei0 < dayEvents.length; ei0++) { body.appendChild(eventStrip(dayEvents[ei0])); }
        eventsRendered = true;
        var empNew = el('<div class="empty"><div class="big"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg></div>'
          + '<div class="t">还没有导入课表</div>'
          + '<div class="muted">导入已有课表，或手动添加第一节课</div>'
          + '<div class="row gap" style="justify-content:center;margin-top:12px">'
          + '<button class="btn primary" type="button" data-act="go-import">导入课表</button>'
          + '<button class="btn" type="button" data-act="go-manual">手动添加</button></div></div>');
        empNew.querySelector('[data-act="go-import"]').addEventListener('click', function () {
          AR.Bridge.haptic('light', empNew);
          show('import');
        });
        empNew.querySelector('[data-act="go-manual"]').addEventListener('click', function () {
          AR.Bridge.haptic('light', empNew);
          openQuickAdd(U.weekdayOf(cursorDate), 1, cursorDate);
        });
        body.appendChild(empNew);
      } else {
        var noClassTxt = isToday ? '今天没有课，好好休息' : '这一天没有课';
        if (dayEvents.length > 0) {
          for (var ei1 = 0; ei1 < dayEvents.length; ei1++) { body.appendChild(eventStrip(dayEvents[ei1])); }
          eventsRendered = true;
          body.appendChild(el('<div class="muted" style="text-align:center;font-size:12px;padding:10px 4px 4px">'
            + noClassTxt + '</div>'));
        } else {
          body.appendChild(el('<div class="empty"><div class="big"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><path d="M6 2v3M10 2v3M14 2v3"/></svg></div><div class="t">' + noClassTxt
            + '</div><div class="muted">' + (isToday ? '去「周表」看看这周的其他安排' : '点左上角「今天」可回到今天') + '</div></div>'));
        }
      }
    } else {
      if (detailed) {
        // 展开态补充：整日快捷操作
        var tools = el('<div class="zone-tools" data-zone-extra="1">'
          + '<button class="chip-btn" type="button" data-act="copy">复制今日安排</button>'
          + '<button class="chip-btn" type="button" data-act="cal">第一节加入日历</button>'
          + '<span class="zone-stat">共 ' + items.length + ' 节</span></div>');
        var copyBtn = tools.querySelector('[data-act="copy"]');
        copyBtn.addEventListener('click', function () {
          var lines = [];
          for (var q = 0; q < items.length; q++) {
            lines.push(fmtRange(items[q]) + ' ' + itemTitle(items[q])
              + (items[q].location ? ' @ ' + items[q].location.raw : ''));
          }
          AR.Bridge.copy((U.dateKey(cursorDate) + ' ' + U.WEEKDAY_NAMES[U.weekdayOf(cursorDate)] + '\n') + lines.join('\n'));
          copyFeedback(copyBtn);
        });
        tools.querySelector('[data-act="cal"]').addEventListener('click', function () {
          var first = items[0];
          var startMs = toMs(cursorDate, first.start) || Date.now();
          var endMs = toMs(cursorDate, first.end) || (startMs + 45 * 60000);
          var at = remindAt(startMs);          // 默认提前 15 分钟（设置 → 系统集成）
          AR.Bridge.addCalendarEvent(itemTitle(first), first.location ? first.location.raw : '',
            'Allegro 课表 · ' + first.periodLabel, at.ms, endMs);
          AR.Bridge.haptic('medium', tools);
        });
        body.appendChild(tools);
      }
      if (isToday) {
        body.appendChild(el('<div class="now-line" data-fk="td-now"><span class="dot"></span><span class="line"></span><span class="label">现在 '
          + U.timeKey(now) + '</span></div>'));
      }
      for (var i = 0; i < items.length; i++) {
        /**
         * 卡片形态：
         *   紧凑（默认，展开/收起都用）→ todayCompactRow：两行一条，一天一眼看完；
         *                                收起态点它 = 放大这一栏，展开态点它 = 看详情 + 编辑
         *   详细（设置里关掉紧凑）      → 展开态用 todayDetailCard（6 个信息格，可逐格改），
         *                                收起态用 todayCard（原来的长条卡片）
         */
        body.appendChild(todayCompact
          ? todayCompactRow(items[i], now, isToday)
          : (detailed ? todayDetailCard(items[i], now, isToday) : todayCard(items[i], now, isToday)));
      }
    }

    /**
     * 特殊事件（考试 / 讲座 / 活动）也按长条卡片列在今天里。
     * 无课日有事件时已优先渲染在最上方；其余情况紧跟在课程列表后。
     */
    if (!eventsRendered) {
      for (var ei = 0; ei < dayEvents.length; ei++) {
        body.appendChild(eventStrip(dayEvents[ei]));
      }
    }
    if (!opts.fromExpand) { fadeInList(body, '.card, .strip'); } // 规格书 4.2：列表只做淡入（聚焦切态交由栏衔接）

    /**
     * 今日日程最下面：作业卡片 + 长期任务卡片（v0.3.8b 起各是各的卡片，
     * 长期任务不再折进作业卡里）。作业内容来自「本次备注」里识别出来的条目：
     * 今天课上的 + 之前没划掉的，今天划掉的进「已完成」，更早划掉的自动隐藏（仍可找回）。
     */
    if (hwZoneVisible()) {
      var hwTodayEl = homeworkNode('today');
      hwTodayEl.setAttribute('data-fk', 'td-hw');
      body.appendChild(hwTodayEl);
    }
    try {
      var tkTodayEl = tkTaskCard();
      tkTodayEl.setAttribute('data-fk', 'td-tk');
      body.appendChild(tkTodayEl);
    } catch (e) { console.error('任务卡渲染失败', e); }
    if (qtInToday()) {
      try { body.appendChild(qtTodayCard()).setAttribute('data-fk', 'td-qt'); } catch (e) { }
    }

    /* 左侧：本周概览 */
    renderWeekRail(weekNo, sem, ex === 'week', weekCompact);

    /* 右侧：最近的课 */
    renderNextPanel(now, ex === 'next', nextCompact);

    /* 桌面卡片：把最新快照交给原生外壳（防抖 400ms，渲染期间不打扰） */
    if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(); }
  }

  /**
   * 今日日程（展开态 + 紧凑开关打开，默认）：**两行**看完一节课。
   *   第一行：时间 + 课名（+ 连堂/调整标签 + 状态）
   *   第二行：地点 + 老师 + 节次
   * 信息一个不少，但一节课只占 50–60px —— 一天 6 节课也不用滑很久；
   * 点整条卡片打开课程详情，编辑入口都在那里。
   */
  function todayCompactRow(item, now, isToday) {
    var status = isToday ? relativeText(item, now) : '';
    var teachers = item.teachers.length ? item.teachers.map(function (t) { return t.name; }).join('、') : '';
    var badges = '';
    if (item.isConsecutive) { badges += '<span class="tag">连堂</span>'; }
    if (item.kind !== 'normal') { badges += '<span class="tag warn">' + kindLabel(item.kind) + '</span>'; }
    // 上完的课压暗一点：一眼看出进度，又不用再占一行写「已结束」
    var dim = status === '已结束' ? ' style="opacity:.55"' : '';
    var fk = U.escapeHtml('td-c-' + String(item.blockId || ((item.course && item.course.id ? item.course.id : '') + '-' + (item.start || ''))));
    var node = el('<div class="strip dense" data-fk="' + fk + '"' + dim + '>'
      + '<span class="st-bar" style="background:' + AR.Util.cssColor(item.color) + '"></span>'
      + '<div class="st-body">'
      + '<div class="st-line1">'
      + '<span class="st-time">' + U.escapeHtml(fmtRange(item)) + '</span>'
      + '<span class="st-title">' + U.escapeHtml(itemTitle(item)) + '</span>'
      + (badges ? '<span class="st-badges">' + badges + '</span>' : '')
      + '</div>'
      + '<div class="st-line2">'
      + '<span class="st-loc">' + U.escapeHtml(softParens(item.location ? item.location.raw : '地点待补全')) + '</span>'
      + (teachers ? '<span class="st-teacher">' + U.escapeHtml(teachers) + '</span>' : '<span class="st-teacher">老师待补全</span>')
      + '<span class="st-period">' + U.escapeHtml(item.periodLabel) + '</span>'
      + '</div>'
      + '</div></div>');
    node.addEventListener('click', function () {
      if (expandOwningZone(node)) { return; }
      openCourseModal(item);
    });
    return node;
  }

  function todayCard(item, now, isToday) {
    var status = isToday ? relativeText(item, now) : '';
    var dim = status === '已结束' ? ' style="opacity:.55"' : '';
    var loc = item.location ? U.escapeHtml(item.location.raw) : '地点待补全';
    var teachers = item.teachers.length ? item.teachers.map(function (t) { return t.name; }).join('、') : '老师待补全';
    var tags = '';
    if (status) { tags += '<span class="tag' + (status === '正在进行' ? ' success' : '') + '">' + status + '</span>'; }
    if (item.isConsecutive) { tags += '<span class="tag">连堂</span>'; }
    if (item.kind === 'move' || item.kind === 'moved-in') { tags += '<span class="tag warn">调课</span>'; }
    if (item.kind === 'room') { tags += '<span class="tag warn">换教室</span>'; }
    if (item.kind === 'time') { tags += '<span class="tag warn">换时间</span>'; }
    if (item.kind === 'edit') { tags += '<span class="tag warn">单次调整</span>'; }
    if (item.kind === 'makeup' || item.kind === 'add') { tags += '<span class="tag warn">补课</span>'; }
    var fk = U.escapeHtml('td-c-' + String(item.blockId || ((item.course && item.course.id ? item.course.id : '') + '-' + (item.start || ''))));
    var node = el('<div class="strip" data-fk="' + fk + '"' + dim + '>'
      + '<span class="st-bar" style="background:' + AR.Util.cssColor(item.color) + '"></span>'
      + '<div class="st-body">'
      + '<div class="st-head"><span class="st-title">' + U.escapeHtml(itemTitle(item)) + '</span>'
      + '<span class="st-when">' + U.escapeHtml(item.periodLabel) + '</span></div>'
      // 地点 / 老师各自成块、靠间距分开：以前用 ' · ' 拼成一句话，
      // 换行时会留下"行首一个孤零零的 ·"，很难看
      + '<div class="st-meta"><span class="st-time">' + U.escapeHtml(fmtRange(item)) + '</span>'
      + '<span class="st-loc">' + softParens(loc) + '</span>'
      + '<span class="st-teacher">' + U.escapeHtml(teachers) + '</span></div>'
      + (tags ? '<div class="st-tags">' + tags + '</div>' : '')
      + '</div></div>');
    node.addEventListener('click', function () {
      // 所在栏收起时，点击是"展开这一栏"，不进详情
      if (expandOwningZone(node)) { return; }
      openCourseModal(item);
    });
    return node;
  }

  /**
   * 信息格：标签在上、值在下，点开就是对应的毛玻璃弹窗。
   * 用 CSS Grid 自动分列 —— 栏够宽就是两列，窄屏自动掉成一列，
   * 不再出现"一个信息占满一整个宽屏行"的松散排版。
   */
  function infoCell(key, value, onClick, opts) {
    var text = value == null ? '' : String(value);
    var empty = !text || text === '（空）' || text === '未填写' || text === '待补全' || text === '—';
    /**
     * 默认所有格子一样大：网格是 repeat(auto-fit, minmax(146px, 1fr))，
     * 长内容自己在格子里换行。早期版本按文字长度让格子"跨两列"，
     * 结果是长短不一、行里留洞，看着很乱 —— 统一尺寸反而最整齐。
     */
    var wide = !!(opts && opts.wide);
    var node = el('<button class="info-cell' + (wide ? ' wide' : '') + (empty ? ' empty' : '')
      + '" type="button"><div class="ic-k">' + U.escapeHtml(key) + '</div>'
      + '<div class="ic-v">' + U.escapeHtml(softParens(text || '未填写')) + '</div>'
      + ((opts && opts.extra) ? opts.extra : '') + '</button>');
    // 长按（备注格子：长按 = 改这门课的备注）
    if (opts && opts.onLongPress) { bindLongPress(node, opts.onLongPress); }
    node.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (node.__lpFired) { node.__lpFired = false; return; }   // 长按之后这次点击不算数
      if (expandOwningZone(node)) { return; }
      AR.Bridge.haptic('light', node);
      if (onClick) { onClick(); }
    });
    return node;
  }

  /**
   * 在"（"前插一个零宽空格：窄栏里优先在括号前断行，
   * 而不是把「（阶梯-白板2）」从中间劈成「（阶」＋「梯-白板2）」。
   * 万一括号内容比一整行还长，浏览器仍会在括号内找断点，不会溢出。
   */
  function softParens(s) {
    return String(s == null ? '' : s).replace(/([^\s（(\u200B])([（(])/g, '$1\u200B$2');
  }

  /** 展开态下的今日卡片：长条卡片 + 一排信息格，点哪一格改哪一项 */
  function todayDetailCard(item, now, isToday) {
    var status = isToday ? relativeText(item, now) : '';
    var teachers = item.teachers.length ? item.teachers.map(function (t) { return t.name; }).join('、') : '—';
    var sem = AR.Store.currentSemester();
    var tags = '';
    if (item.isConsecutive) { tags += '<span class="tag">连堂</span>'; }
    if (item.kind !== 'normal') { tags += '<span class="tag warn">' + kindLabel(item.kind) + '</span>'; }
    var fk = U.escapeHtml('td-c-' + String(item.blockId || ((item.course && item.course.id ? item.course.id : '') + '-' + (item.start || ''))));
    var node = el('<div class="card flat today-card" data-fk="' + fk + '">'
      + '<span class="card-accent" style="background:' + AR.Util.cssColor(item.color) + '"></span>'
      + '<div class="card-row between">'
      + '<span class="time-chip">' + U.escapeHtml(fmtRange(item)) + '</span>'
      + '<span class="muted">' + U.escapeHtml(item.periodLabel)
      + (status ? ' · ' + U.escapeHtml(status) : '') + '</span>'
      + '</div>'
      + '<div class="card-title" style="margin-top:6px;font-size:16px">' + U.escapeHtml(itemTitle(item)) + '</div>'
      + '<div class="st-meta" style="margin-top:4px">'
      + '<span class="st-loc">' + U.escapeHtml(softParens(item.location ? item.location.raw : '地点待补全')) + '</span>'
      + '<span class="st-teacher">' + U.escapeHtml(teachers === '—' ? '老师待补全' : teachers) + '</span>'
      + '</div>'
      + (tags ? '<div class="st-tags">' + tags + '</div>' : ''));
    node.appendChild(infoStack(item, {
      day: item.date,
      period: item.periodLabel || '未设置',
      teachers: teachers,
      weeks: AR.Schedule.weeksLabel(item.block, sem ? sem.weekCount : 20)
    }));
    var tools = el('<div class="zone-tools"><button class="chip-btn" type="button" data-act="edit">编辑全部信息</button>'
      + '<button class="chip-btn" type="button" data-act="cal">加入系统日历</button></div>');
    tools.querySelector('[data-act="edit"]').addEventListener('click', function (ev) {
      ev.stopPropagation();
      openBlockEditor(item);
    });
    tools.querySelector('[data-act="cal"]').addEventListener('click', function (ev) {
      ev.stopPropagation();
      var startMs = toMs(item.date, item.start) || Date.now();
      var endMs = toMs(item.date, item.end) || (startMs + 45 * 60000);
      var at = remindAt(startMs);
      AR.Bridge.addCalendarEvent(itemTitle(item), item.location ? item.location.raw : '',
        'Allegro 课表 · ' + item.periodLabel, at.ms, endMs);
      AR.Bridge.haptic('medium', tools);
    });
    node.appendChild(tools);
    return node;
  }

  /**
   * 信息区：位置（整行）＋ 节次/时间/老师/周次（成对）＋ 备注（整行）。
   *
   * 分成三组而不是一个大网格，是为了在**任何栏宽**下都不出现"一行只放一个格子、
   * 旁边空两格"的破相：窄栏两列（2×2），平板横向宽到 640px 以上自动变四列一排。
   */
  function infoStack(item, fields) {
    var box = el('<div class="info-stack"></div>');
    var pfx = fields.fkPrefix || '';

    var g1 = el('<div class="info-grid"></div>');
    var cLoc = infoCell('位置', item.location ? item.location.raw : '未填写',
      function () { openLocationModal(item); });
    if (pfx) { cLoc.setAttribute('data-fk', pfx + 'loc'); }
    g1.appendChild(cLoc);
    box.appendChild(g1);

    var g2 = el('<div class="info-grid pairs"></div>');
    var cPeriod = infoCell('节次', fields.period, function () { openBlockEditor(item, { focus: 'period' }); });
    var cTime = infoCell('时间',
      U.WEEKDAY_NAMES[U.weekdayOf(fields.day)] + ' · ' + fmtRange(item),
      function () { openTimeModal(item, fields.day); });
    var cTeacher = infoCell('老师', fields.teachers && fields.teachers !== '—' ? fields.teachers : '未填写',
      function () { openTeacherModal(item); });
    var cWeeks = infoCell('周次', fields.weeks, function () { openBlockEditor(item); });
    if (pfx) {
      cPeriod.setAttribute('data-fk', pfx + 'period');
      cTime.setAttribute('data-fk', pfx + 'time');
      cTeacher.setAttribute('data-fk', pfx + 'teacher');
      cWeeks.setAttribute('data-fk', pfx + 'weeks');
    }
    g2.appendChild(cPeriod);
    g2.appendChild(cTime);
    g2.appendChild(cTeacher);
    g2.appendChild(cWeeks);
    box.appendChild(g2);

    var g3 = el('<div class="info-grid"></div>');
    /**
     * 备注这一格分两层显示（v0.3.4）：
     *   本次备注 —— 照常显示（没有就是「（空）」），点它编辑这一次；
     *   本课备注 —— 只有写了才显示，长按这一格才能改。
     */
    var noteExtra = item.courseNote
      ? '<div class="ic-extra"><span class="ic-tag">本课</span>'
        + U.escapeHtml(softParens(item.courseNote)) + '</div>'
      : '';
    var cNote = infoCell('备注', item.note || '（空）',
      function () { openNoteModal(item, 'once'); },
      { onLongPress: function () { openNoteModal(item, 'course'); }, extra: noteExtra });
    if (pfx) { cNote.setAttribute('data-fk', pfx + 'note'); }
    g3.appendChild(cNote);
    box.appendChild(g3);

    return box;
  }

  function kindLabel(kind) {
    return kind === 'move' ? '调课' : (kind === 'moved-in' ? '调课（补到本日）' : (kind === 'room' ? '换教室'
      : (kind === 'time' ? '换时间' : (kind === 'edit' ? '单次调整' : (kind === 'makeup' ? '补课' : (kind === 'add' ? '加课' : '—'))))));
  }

  /* ── 特殊事件（考试 / 讲座 / 活动）───────────────────────── */

  function eventWhenText(ev) {
    var s = ev.date || '';
    if (ev.start) { s += ' ' + ev.start + (ev.end ? '–' + ev.end : ''); }
    return s;
  }

  /** 今日列表里的事件长条：颜色来自事件类型 */
  function eventStrip(ev) {
    var t = AR.Store.eventType(ev.type);
    var tc = AR.Util.cssColor(t.hex);
    var barC = ev.star ? 'var(--star)' : tc;
    var node = el('<div class="strip ev-strip' + (ev.star ? ' ev-strip-star' : '')
      + '" data-fk="' + U.escapeHtml('td-e-' + String(ev.id || ev.title || '')) + '">'
      + '<span class="st-bar" style="background:' + barC + '"></span>'
      + '<div class="st-body">'
      + '<div class="st-head"><span class="st-title">' + (ev.star ? '<span class="cm-star-badge">★</span>' : '') + U.escapeHtml(ev.title) + '</span>'
      + '<span class="ev-tag" style="background:' + tc + '">' + U.escapeHtml(t.label) + '</span></div>'
      + '<div class="st-meta"><span class="st-time">' + U.escapeHtml(eventWhenText(ev)) + '</span>'
      + (ev.place ? ' · ' + U.escapeHtml(ev.place) : '')
      + (ev.note ? ' · ' + U.escapeHtml(ev.note) : '') + '</div>'
      + '</div></div>');
    node.addEventListener('click', function () {
      if (node.__lpFired) { node.__lpFired = false; return; }
      AR.Bridge.haptic('light', node);
      openAgendaActions(ev);
    });
    bindAgendaLongPress(node, ev);
    return node;
  }

  /** v0.5.9：点日程（今日页 / 周表 / 模块）统一进详情与快捷操作，长按直接编辑 */
  function openEventModal(ev) {
    openAgendaActions(ev);
  }

  /** 展开的「本周概览」里，把这一周的考试/讲座列出来（可点开详情） */
  function weekEventList(sem, weekNo) {
    var wrap = el('<div class="ev-list"></div>');
    var evs = AR.Store.eventsInWeek ? AR.Store.eventsInWeek(weekNo, sem) : [];
    if (!evs.length) { return wrap; }
    wrap.appendChild(el('<div class="ev-list-title">本周特殊事件</div>'));
    for (var i = 0; i < evs.length; i++) {
      (function (ev) {
        var t = AR.Store.eventType(ev.type);
        var row = el('<div class="ev-row' + (ev.star ? ' ev-row-star' : '') + '"><span class="ev-tag" style="background:' + AR.Util.cssColor(t.hex) + '">'
          + U.escapeHtml(t.label) + '</span><span class="ev-name">' + (ev.star ? '<span class="cm-star-badge">★</span>' : '') + U.escapeHtml(ev.title) + '</span>'
          + '<span class="ev-when">' + U.escapeHtml(eventWhenText(ev)) + '</span></div>');
        row.addEventListener('click', function () {
          if (row.__lpFired) { row.__lpFired = false; return; }
          AR.Bridge.haptic('light', row);
          openAgendaActions(ev);
        });
        bindAgendaLongPress(row, ev);
        wrap.appendChild(row);
      })(evs[i]);
    }
    return wrap;
  }

  /* ── 「最近的课」倒计时：定时刷新，不用整页重画 ─────────────
     以前只有进入页面时算一次，「还有 7 小时 52 分钟」会一直挂在那儿不动。
     现在每 10 秒（以及从后台回到前台时）重算一次：
       · 还是同一节课、状态没变 → 只改那一行文字（几乎零开销）
       · 换课了 / 状态色变了（进入 30 分钟 / 15 分钟 / 正在上课）→ 整块重画
     ────────────────────────────────────────────────────────── */

  function tickNextPanel() {
    if (document.hidden || currentView !== 'today') { return; }
    var node = $('nextCountdown');
    if (!node || !nextState) { return; }
    var now = new Date();
    var ongoing = AR.Schedule.ongoingItem(now);
    var next = AR.Schedule.nextItem(now);
    var target = ongoing
      ? { item: ongoing, day: U.startOfDay(now), offsetDays: 0, ongoing: true }
      : next;
    if (!target) { renderToday(); return; }

    var item = target.item;
    var st = nextStatusOf(target, now);
    var statusKey = st ? st.key : 'none';
    var changed = item.blockId !== nextState.blockId
      || U.dateKey(target.day) !== nextState.dayKey
      || statusKey !== nextState.statusKey;
    if (changed) { renderToday(); return; }      // 换课 / 变色：交给整块重画

    var text = relativeText(item, now, target.day) || '';
    if (node.textContent !== text) { node.textContent = text; }
    var badge = $('nextBadge');
    if (badge) {
      if (target.ongoing) { badge.textContent = '正在进行'; }
      else if (target.offsetDays === 0) { badge.textContent = '就在今天'; }
      else if (target.offsetDays === 1) { badge.textContent = '明天'; }
      else { badge.textContent = target.offsetDays + ' 天后'; }
    }
  }

  function startNextTicker() {
    if (nextTickTimer) { return; }
    nextTickTimer = setInterval(tickNextPanel, 10000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { tickNextPanel(); }
    });
  }

  /** 顶栏时钟：精确到秒（每秒刷新，秒数用弱一点的颜色，读数更清楚） */
  function updateClock() {
    var now = new Date();
    var t = $('todayClock');
    if (t) {
      t.innerHTML = U.pad2(now.getHours()) + ':' + U.pad2(now.getMinutes())
        + '<span class="clock-sec">:' + U.pad2(now.getSeconds()) + '</span>';
    }
    var d = $('todayClockDate');
    if (d) {
      d.textContent = (now.getMonth() + 1) + ' 月 ' + now.getDate() + ' 日 · '
        + U.WEEKDAY_NAMES[U.weekdayOf(now)];
    }
  }

  /**
   * 「本周概览」一栏的渲染入口。
   *
   * 包一层的原因：日期滑块是画在表格里的，每次重画表格都会把它冲掉，
   * 所以画完表格要立刻把滑块放回"选中的那一天" —— 首屏（还没点过日期）
   * 也得有这块滑块，否则看不出"今天/正在看的是哪一天"。
   */
  function renderWeekRail(weekNo, sem, expanded, compact) {
    renderWeekRailInner(weekNo, sem, expanded, compact);
    slideDayPill($('weekBody'));
  }

  function renderWeekRailInner(weekNo, sem, expanded, compact) {
    var body = $('weekBody');
    /**
     * 横向滚动位置要跨重画保留：点日期 / 改课 / 切布局都会重画这一栏，
     * 以前 scrollLeft 归零 —— 用户得重新滑回他想看的那几天（"点日期后要重新滑"）。
     */
    var prevWrap = body.querySelector('.wt-scroll');
    if (prevWrap) { railScrollX = prevWrap.scrollLeft; }
    body.innerHTML = '';
    var monday = U.mondayOf(cursorDate);
    var today = U.startOfDay(new Date());

    // compact：这一栏没被展开 → 只显示一行摘要，避免被挤成竖排乱码
    if (compact) {
      var sum = 0, busyDays = 0;
      for (var sc = 1; sc <= 7; sc++) {
        var scCount = AR.Schedule.dayItems(U.addDays(monday, sc - 1), sem).length;
        sum += scCount;
        if (scCount) { busyDays++; }
      }
      body.appendChild(compactBlock('第 ' + Math.max(weekNo, 1) + ' 周',
        sum ? (sum + ' 节 · ' + busyDays + ' 天有课') : '这周没有课', '点开看整周'));
      return;
    }

    // 展开后顶部多一个「本周课表 / 月视图」切换
    if (expanded) {
      var seg = el('<div class="segmented" data-zone-extra="1" style="margin-bottom:10px"></div>');
      var modes = [{ k: 'week', t: '本周课表' }, { k: 'month', t: '月视图' }];
      for (var m = 0; m < modes.length; m++) {
        (function (mo) {
          var b = el('<button class="seg' + (weekZoneMode === mo.k ? ' active' : '') + '" type="button">' + mo.t + '</button>');
          b.addEventListener('click', function () {
            weekZoneMode = mo.k;
            AR.Bridge.haptic('light', b);
            renderWeekRail(weekNo, sem, true, false);
          });
          seg.appendChild(b);
        })(modes[m]);
      }
      body.appendChild(seg);
      /**
       * 「本周课表 / 月视图」也用和别处一样的胶囊滑块。
       * 注意要在插进 DOM 之后再量（否则 offsetWidth 是 0，滑块画不出来）；
       * 走的也是全局那一个滑块引擎（syncSegPill）：这一栏每次渲染都会重建 DOM，
       * 滑块位置记在 segMemos 里，重画后从旧位置续播过去。
       */
      syncSegPill(seg, true);
      // 展开态补充：本周统计（按周次算 7 天，避免与 weekTableNode 重复跑 dayItems）
      var counts = [], totalWeek = 0, busiest = -1, busiestDay = 1;
      var preWeekItems = [];
      for (var wc = 1; wc <= 7; wc++) {
        var wIts = AR.Schedule.weekItems(Math.max(weekNo, 1), wc);
        preWeekItems[wc - 1] = wIts;
        var cCount = wIts.length;
        counts.push(cCount);
        totalWeek += cCount;
        if (cCount > busiest) { busiest = cCount; busiestDay = wc; }
      }
      body.appendChild(el('<div class="zone-tools" data-zone-extra="1">'
        + '<span class="zone-stat">本周 ' + totalWeek + ' 节</span>'
        + '<span class="zone-stat">有课 ' + counts.filter(function (x) { return x > 0; }).length + ' 天</span>'
        + (totalWeek ? '<span class="zone-stat">最多 ' + U.WEEKDAY_NAMES[busiestDay] + ' ' + busiest + ' 节</span>' : '')
        + '</div>'));
      if (weekZoneMode === 'month') { renderMonthView(body, sem); return; }
      /**
       * 展开态：整张周表（和「周表」页同一套结构，只是窄一点）。
       * 这里才是「本周概览」唯一可以左右滑动的地方：卡片窄的时候
       * 每天给 42px 下限，外面套 .wt-scroll 横向滑动，时间列 sticky 吸左；
       * 点课程块只弹"课程详情"，不带任何编辑入口（编辑在「周表」页）。
       */
      /**
       * U14：这里必须按**展开态的目标矩形**算可用高度。
       *
       * setExpanded() 的顺序是"先 renderToday()、后 applyLayout()"，
       * 所以展开那一帧 body.clientHeight 量到的还是收起态高度 ——
       * 周表行高被算小（挤在一起），下面留一大片空白。
       * railBodyHeightOpen() 用 rectsFor(..., 'week', ...) 直接算展开态目标高度。
       */
      var railAvail = Math.max(0, railBodyHeightOpen(body) - 40);
      var railW = Math.max(0, body.clientWidth);
      var railWrap = el('<div class="wt-scroll" data-fk="wk-table" data-scale-fk="1"></div>');
      railWrap.appendChild(weekTableNode(sem, Math.max(weekNo, 1),
        { narrow: true, clickDays: true, fitH: railAvail, fitW: railW, detailOnly: true, preWeekItems: preWeekItems }));
      /**
       * 横向滑动时课程卡片会钻到"悬停的时间列"下面（重叠），
       * 一旦重叠就把这一列切成毛玻璃（见 app.css 的 .wt-stuck）。
       * 只在真的滑动了才换，没滑动时保持干净的不透明底色。
       */
      var stuckSync = function () {
        railWrap.classList.toggle('wt-stuck', railWrap.scrollLeft > 1);
      };
      railWrap.addEventListener('scroll', stuckSync, { passive: true });
      // 还原上一次的横向位置（重画后列宽一致，直接写回即可）
      if (railScrollX > 1) {
        railWrap.scrollLeft = railScrollX;
        requestAnimationFrame(function () {
          railWrap.scrollLeft = railScrollX;
          stuckSync();
        });
      }
      stuckSync();
      body.appendChild(railWrap);
      body.appendChild(weekEventList(sem, Math.max(weekNo, 1)));
      body.appendChild(el('<div class="mini-foot">点课程块看详情（只读）· 左右滑动看整周 · 点日期切换「今日」</div>'));
      return;
    }

    /**
     * 折叠态：缩略图（周一到周五 + 节次 + 色块），**不可滑动**，
     * 一屏看全工作日；周末有课时在下面提示里报一句。
     */
    /**
     * 把卡片可用高度交给缩略图：行高按它算，卡片高矮都保持"缩略"的比例。
     * 注意用的是 railBodyHeight()（按布局的**目标矩形**算），不是当前量到的
     * body.clientHeight —— 从展开态往回收的那一帧量到的还是展开时的大尺寸，
     * 行高会被算到 20px 上限，缩略图看着就像被拉长了一截。
     */
    var mini = weekTableNode(sem, Math.max(weekNo, 1),
      { mini: true, fitH: Math.max(90, railBodyHeight(body) - 26) });
    mini.classList.add('rail-mini');
    mini.setAttribute('data-fk', 'wk-table');
    mini.setAttribute('data-scale-fk', '1');
    body.appendChild(mini);
    fitMiniRows(mini);
    /**
     * 底部提示按优先级拼：选中的那天 → 周末几节课（缩略图不画周末）→ 操作提示。
     * 插进 DOM 量一下，真折成两行就削掉最后一段，保证只占一行。
     */
    var footParts = [U.WEEKDAY_NAMES[U.weekdayOf(cursorDate)] + ' '
      + (cursorDate.getMonth() + 1) + '/' + cursorDate.getDate()];
    if (mini.__weekend) { footParts.push('周末 ' + mini.__weekend + ' 节'); }
    // 缩略图不响应点日期（要看别的日子先点开放大），所以提示只讲"怎么放大"
    footParts.push('点开看整周');
    var foot = el('<div class="mini-foot">' + footParts.join(' · ') + '</div>');
    body.appendChild(foot);
    while (footParts.length > 1 && foot.getBoundingClientRect().height > 20) {
      footParts.pop();
      foot.textContent = footParts.join(' · ');
    }
    if (footParts.length === 1) { fitMiniRows(mini); }
    return;
  }

  /**
   * 「本周概览」内容区（zone-body）的**目标高度**。
   *
   * 渲染可能发生在"从展开态往回收"的补间动画中间：那一刻量到的
   * body.clientHeight 还是展开时的大尺寸，缩略图行高就会被算到上限，
   * 看上去比刚启动时被拉长了一截（用户报的就是这个）。
   * 所以改用布局引擎算好的**目标矩形**高度，减去栏头 + 内边距
   * （这个差值只跟栏头有关，不随展开变化），得到的才是收起后真正可用的高度。
   */
  function railBodyHeight(body) {
    var zone = $('zoneWeek');
    var curZone = zone ? zone.getBoundingClientRect().height : 0;
    var curBody = body ? body.clientHeight : 0;
    var chrome = Math.max(0, curZone - curBody);          // 栏头 + 上下内边距
    /**
     * 目标高度要**自己按"收起态"算一遍**，不能读 Layout.rects：
     * setExpanded() 是先 renderToday()、后 applyLayout()，所以渲染那一刻
     * Layout.rects 还是上一态（展开）的目标矩形，读它等于拿展开高度算行高。
     */
    var target = 0;
    var el = Layout.el;
    var W = el ? el.clientWidth : 0, H = el ? el.clientHeight : 0;
    if (W && H) {
      var r = rectsFor(resolvedPreset(), null, Layout.profiles[Layout.profileKey], W, H);
      if (r && r.week) { target = r.week.h; }
    }
    if (!target) { target = (Layout.rects && Layout.rects.week) ? Layout.rects.week.h : curZone; }
    return Math.max(72, Math.round(target - chrome));
  }

  /**
   * 「本周概览」**展开态**内容区的目标高度（U14）。
   *
   * 和上面的 railBodyHeight() 是两件事：那个按"收起态"算（缩略图行高要用收起高度），
   * 这里按展开态的 rectsFor(..., 'week', ...) 算 —— 展开那一帧 DOM 还没长高，
   * 直接量 body.clientHeight 会拿到收起态的高度。
   * 返回值语义与 body.clientHeight 一致：已经扣掉栏头 + 内边距，只剩内容区高度。
   */
  function railBodyHeightOpen(body) {
    var zone = $('zoneWeek');
    var chrome = Math.max(0, (zone ? zone.getBoundingClientRect().height : 0) - (body ? body.clientHeight : 0));
    var target = 0;
    var el2 = Layout.el;
    var W = el2 ? el2.clientWidth : 0, H = el2 ? el2.clientHeight : 0;
    if (W && H) {
      var r = rectsFor(resolvedPreset(), 'week', Layout.profiles[Layout.profileKey], W, H);
      if (r && r.week) { target = r.week.h; }
    }
    if (!target) { target = (Layout.rects && Layout.rects.week) ? Layout.rects.week.h : (body ? body.clientHeight : 0); }
    return Math.max(72, Math.round(target - chrome));
  }

  /**
   * 缩略图二次校准：插进 DOM 后按**真实溢出量**把行高压下去。
   *
   * 渲染时估算的表头高度和字体的实际高度总会差几个像素（主题、字号、
   * 有没有事件行都会变），结果就是卡片底部多出一条被裁掉的缝。
   * 这里插进 DOM 后直接量 `scrollHeight - clientHeight`，超多少就压多少，
   * 最多四轮，保证缩略图 + 底部提示恰好待在卡片里。
   */
  function fitMiniRows(table) {
    var body = table && table.parentNode;
    if (!body || !table) { return; }
    var rows = Number(table.__rows) || 1;
    var hasEv = !!table.querySelector('.mg-evcell, .mg-evlabel');
    /**
     * 最多两轮"量 → 算 → 写"：每写一次都会让浏览器立刻重排一次，
     * 以前最多四轮 = 四次强制重排，收起卡片时那一帧就是这么被拖长的。
     * 第一轮按溢出量一次算到位，第二轮只是校准（多数情况第一轮就收敛）。
     */
    for (var guard = 0; guard < 2; guard++) {
      var over = body.scrollHeight - body.clientHeight;
      if (over <= 0) { break; }
      var cur = parseFloat(table.style.getPropertyValue('--mg-row')) || 12;
      var next = Math.max(6, cur - Math.max(1, Math.ceil(over / rows)));
      if (next >= cur) { break; }
      table.style.setProperty('--mg-row', next + 'px');
      table.style.gridTemplateRows = 'auto ' + (hasEv ? 'auto ' : '')
        + 'repeat(' + rows + ', ' + next + 'px)';
      table.classList[next < 9 ? 'add' : 'remove']('mg-thin');
    }
  }

  /** 本周条目：简洁长条卡片（时间、地点、老师都在，文字自动换行不省略） */
  function weekRailRowRich(item) {
    var node = el('<div class="strip">'
      + '<span class="st-bar" style="background:' + AR.Util.cssColor(item.color) + '"></span>'
      + '<div class="st-body">'
      + '<div class="st-head"><span class="st-title">' + U.escapeHtml(itemTitle(item)) + '</span>'
      + '<span class="st-when">' + U.escapeHtml(item.periodLabel) + '</span></div>'
      + '<div class="st-meta"><span class="st-time">' + U.escapeHtml(fmtRange(item)) + '</span>'
      + '<span class="st-loc">' + U.escapeHtml(item.location ? item.location.raw : '地点待补全') + '</span>'
      + '<span class="st-teacher">' + U.escapeHtml(item.teachers.length
        ? item.teachers.map(function (t) { return t.name; }).join('、') : '老师待补全') + '</span>'
      + (item.isConsecutive ? '<span class="st-teacher">连堂</span>' : '')
      + '</div></div></div>');
    node.addEventListener('click', function () {
      if (expandOwningZone(node)) { return; }
      openCourseModal(item);
    });
    return node;
  }

  /** 月视图：整月的课表密度 + 点日期直接跳转 */
  function renderMonthView(container, sem) {
    if (!monthCursor) { monthCursor = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1); }
    var today = U.startOfDay(new Date());

    var bar = el('<div class="month-nav">'
      + '<button class="icon-btn" data-m="-1" type="button" title="上个月">‹</button>'
      + '<span class="month-title">' + monthCursor.getFullYear() + ' 年 ' + (monthCursor.getMonth() + 1) + ' 月</span>'
      + '<button class="icon-btn" data-m="1" type="button" title="下个月">›</button>'
      + '</div>');
    var shiftBtns = bar.querySelectorAll('[data-m]');
    for (var s = 0; s < shiftBtns.length; s++) {
      (function (b) {
        b.addEventListener('click', function (ev) {
          ev.stopPropagation();
          var delta = Number(b.getAttribute('data-m'));
          monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + delta, 1);
          AR.Bridge.haptic('light', b);
          renderWeekRail(AR.Schedule.weekNumber(cursorDate, sem), sem, true, false);
        });
      })(shiftBtns[s]);
    }
    container.appendChild(bar);

    var back = el('<button class="chip-btn" type="button" style="margin-bottom:10px">回到今天</button>');
    back.addEventListener('click', function () {
      var dir = U.sameDay(cursorDate, new Date()) ? 0 : (new Date().getTime() > cursorDate.getTime() ? 1 : -1);
      cursorDate = new Date();
      monthCursor = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
      renderToday();
      playTodaySwitch(dir);
    });
    container.appendChild(back);

    var head = el('<div class="month-head"></div>');
    for (var h = 1; h <= 7; h++) { head.appendChild(el('<span>' + U.WEEKDAY_NAMES[h].replace('周', '') + '</span>')); }
    container.appendChild(head);

    var grid = el('<div class="month-grid"></div>');
    var first = new Date(monthCursor.getFullYear(), monthCursor.getMonth(), 1);
    var start = U.addDays(first, 1 - U.weekdayOf(first));
    for (var i = 0; i < 42; i++) {
      var d = U.addDays(start, i);
      var inMonth = d.getMonth() === monthCursor.getMonth();
      var items = AR.Schedule.dayItems(d, sem);
      /**
       * 圆点最多画 3 个；超过 3 节课就改成一个「n」小圆牌 —— 以前一律只画 3 个点，
       * 5 节课的日子看着和 3 节课一模一样，等于没显示。
       */
      var dots = '';
      if (items.length > 3) {
        dots = '<b class="n">' + items.length + '</b>';
      } else {
        for (var k = 0; k < items.length; k++) { dots += '<i></i>'; }
      }
      var cls = 'month-cell' + (inMonth ? '' : ' out')
        + (U.sameDay(d, today) ? ' today' : '')
        + (U.sameDay(d, cursorDate) ? ' selected' : '');
      var cell = el('<button class="' + cls + '" type="button"><span>' + d.getDate()
        + '</span><span class="dots">' + dots + '</span></button>');
      (function (dd, node) {
        node.addEventListener('click', function (ev) {
          ev.stopPropagation();
          var dir = dd.getTime() > cursorDate.getTime() ? 1 : (dd.getTime() < cursorDate.getTime() ? -1 : 0);
          cursorDate = dd;
          AR.Bridge.haptic('light', node);
          renderToday();
          playTodaySwitch(dir);
        });
      })(d, cell);
      grid.appendChild(cell);
    }
    container.appendChild(grid);
    container.appendChild(el('<div class="muted" style="margin-top:10px">点日期即可切换；小圆点表示当天有课。</div>'));
  }

  function weekRailRow(item) {
    var node = el('<div class="week-course">'
      + '<span class="bar" style="background:' + AR.Util.cssColor(item.color) + '"></span>'
      + '<span class="txt"><b>' + U.escapeHtml(itemTitle(item)) + '</b><br>'
      + U.escapeHtml(item.periodLabel) + ' · ' + U.escapeHtml(item.start || '') + '</span></div>');
    node.addEventListener('click', function () {
      if (expandOwningZone(node)) { return; }
      openCourseModal(item);
    });
    return node;
  }

  function renderNextPanel(now, expanded, compact) {
    var body = $('nextBody');
    body.innerHTML = '';
    var semNow = AR.Store.currentSemester();
    var next = AR.Schedule.nextItem(now);
    var ongoing = AR.Schedule.ongoingItem(now);
    var target = ongoing ? { item: ongoing, day: U.startOfDay(now), offsetDays: 0, ongoing: true } : next;

    if (!target) {
      $('nextBadge').textContent = '—';
      if (compact) {
        body.appendChild(compactBlock('最近没有安排', '未来两周都没有课', '点开看看'));
        return;
      }
      body.appendChild(el('<div class="empty"><div class="big"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg></div><div class="t">最近没有安排</div><div class="muted">未来两周都没有课</div></div>'));
      // 没有下一节课时，作业 / 长期任务照样要出现在这张卡片里
      if (hwZoneVisible()) {
        var hwNextEmpty = homeworkNode('next');
        hwNextEmpty.setAttribute('data-fk', 'nx-hw');
        body.appendChild(hwNextEmpty);
      }
      try {
        var tkNextEmpty = tkTaskCard();
        tkNextEmpty.setAttribute('data-fk', 'nx-tk');
        body.appendChild(tkNextEmpty);
      } catch (e) { console.error('任务卡渲染失败', e); }
    if (qtInToday()) {
      try { body.appendChild(qtTodayCard()).setAttribute('data-fk', 'nx-qt'); } catch (e) { }
    }
      return;
    }
    var item = target.item;
    var whenText = target.ongoing ? '正在进行' : (target.offsetDays === 0 ? '就在今天'
      : (target.offsetDays === 1 ? '明天' : target.offsetDays + ' 天后'));
    $('nextBadge').textContent = whenText;
    var st = nextStatusOf(target, now);      // 按离上课时间决定状态色（设置里可改）

    if (compact) {
      var hwN = hwVisibleInNext() ? hwOpenCount() : 0;
      body.appendChild(compactBlock(whenText, itemTitle(item) + ' · ' + (item.start || '时间待定'),
        (hwN ? '作业 ' + hwN + ' 条' : (st ? st.label : '点开看课程详情')), st ? st.color : null));
      return;
    }

    // 状态色：只改边框（可选加粗）+ 一层很淡的同色光晕，不动课程本来颜色
    var stColor = st ? AR.Util.cssColor(st.color) : '';
    var heroStyle = st
      ? ' style="border:' + (st.thick ? 2 : 1) + 'px solid ' + stColor
        + ';box-shadow:0 0 0 3px ' + hexA(stColor, 0.16) + ', var(--shadow-card)"'
      : '';
    var stateTag = st
      ? '<span class="tag" style="background:' + stColor + ';color:#fff;border-color:transparent">'
        + U.escapeHtml(st.label) + '</span>'
      : '';
    var dayText = target.ongoing ? '正在进行'
      : (target.offsetDays === 0 ? '今天' : ((target.day.getMonth() + 1) + '/' + target.day.getDate()))
        + ' ' + U.WEEKDAY_NAMES[U.weekdayOf(target.day)];
    var hero = el('<div class="next-hero' + (expanded ? ' focus' : '') + '" data-fk="nx-hero"' + heroStyle + '>'
      + '<span class="nh-bar" style="background:' + AR.Util.cssColor(item.color) + '"></span>'
      + '<div class="nh-main">'
      + '<div class="nh-top"><span class="nh-time">' + U.escapeHtml(fmtRange(item)) + '</span>'
      + '<span class="nh-day">' + U.escapeHtml(dayText) + '</span></div>'
      + '<div class="nh-title">' + U.escapeHtml(itemTitle(item)) + '</div>'
      + '<div class="nh-sub"><span>' + U.escapeHtml(item.periodLabel) + '</span>'
      + '<span class="nh-count" id="nextCountdown">' + U.escapeHtml(relativeText(item, now, target.day) || '')
      + '</span></div>'
      + (stateTag ? '<div class="nh-tags">' + stateTag + '</div>' : '')
      + '</div></div>');
    hero.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (expandOwningZone(hero)) { return; }
      openCourseModal(item);
    });
    body.appendChild(hero);

    // 记下这一屏画的是哪节课、什么状态，供定时器判断「要不要整块重画」
    nextState = {
      blockId: item.blockId,
      dayKey: U.dateKey(target.day),
      statusKey: st ? st.key : 'none'
    };

    /**
     * 信息格：宽栏自动排成两列（以前是一列到底，一个宽屏行里就一行小字，
     * 又空又散）；窄屏自动掉回一列。每一项点开就是对应的弹窗。
     */
    /**
     * 信息区：位置（整行）＋ 节次/时间/老师/周次（成对）＋ 备注（整行）。
     * 宽栏（折叠屏展开 / 平板横屏）自动从 2 列变 4 列，不会出现"一行一个格子、
     * 旁边空两格"的破相 —— 之前一个大网格 auto-fit 就是这样。
     */
    body.appendChild(infoStack(item, {
      fkPrefix: 'nx-',
      day: target.day,
      period: item.periodLabel || '未设置',
      teachers: item.teachers.length ? item.teachers.map(function (t) { return t.name; }).join('、') : '未填写',
      weeks: AR.Schedule.weeksLabel(item.block, semNow ? semNow.weekCount : 20)
    }));

    // 展开态补充：常用操作一步到位
    if (expanded) {
      var nextTools = el('<div class="zone-tools" data-zone-extra="1">'
        + '<button class="chip-btn" type="button" data-act="edit">编辑课程</button>'
        + '<button class="chip-btn" type="button" data-act="nav">打开导航</button>'
        + '<button class="chip-btn" type="button" data-act="cal">加入系统日历</button>'
        + '<button class="chip-btn" type="button" data-act="alarm">设闹钟</button>'
        + '<button class="chip-btn" type="button" data-act="copy">复制课程信息</button></div>');
      nextTools.querySelector('[data-act="edit"]').addEventListener('click', function () { openBlockEditor(item); });
      nextTools.querySelector('[data-act="nav"]').addEventListener('click', function () {
        var q = AR.Location.navQuery(item.location ? item.location.raw : '', S.settings).query;
        if (!q) { toast('这节课还没有地点'); return; }
        AR.Bridge.openMap(S.settings.integration.navApp, q, AR.Location.navWebUrl(q, S.settings.integration.navApp));
      });
      nextTools.querySelector('[data-act="cal"]').addEventListener('click', function () {
        var startMs = toMs(target.day, item.start) || Date.now();
        var endMs = toMs(target.day, item.end) || (startMs + 45 * 60000);
        var at = remindAt(startMs);
        AR.Bridge.addCalendarEvent(itemTitle(item), item.location ? item.location.raw : '',
          'Allegro 课表 · ' + item.periodLabel + (item.note ? ' · ' + item.note : ''), at.ms, endMs);
      });
      nextTools.querySelector('[data-act="alarm"]').addEventListener('click', function () {
        var at = remindAt(toMs(target.day, item.start) || Date.now());
        AR.Bridge.setAlarm(at.h, at.m,
          itemTitle(item) + ' ' + (item.location ? item.location.raw : ''));
      });
      var nextCopyBtn = nextTools.querySelector('[data-act="copy"]');
      nextCopyBtn.addEventListener('click', function () {
        AR.Bridge.copy(itemTitle(item) + ' ' + fmtRange(item)
          + (item.location ? ' @ ' + item.location.raw : '')
          + (item.teachers.length ? ' · ' + item.teachers.map(function (t) { return t.name; }).join('、') : ''));
        copyFeedback(nextCopyBtn);
      });
      body.appendChild(nextTools);
    }

    /**
     * 连堂是"结构信息"，不适合塞进信息格，单独一行小字说明。
     * 其它字段（周次 / 地点 / 备注 / 老师）已经在信息格里了，
     * 这里不再重复列一遍 —— 之前那版就是重复三遍，显得又长又乱。
     */
    if (item.isConsecutive) {
      body.appendChild(el('<div class="focus-only mute-line" data-zone-extra="1">连堂：'
        + (item.segments ? item.segments.map(function (s) { return s[0] + '-' + s[1]; }).join(' + ') : '自动识别')
        + '</div>'));
    }
    /**
     * 当天所有课都上完之后（或者今天本来就没课），把今天的作业条目铺在这张卡片里。
     * 划掉的交互和「今日日程」里那条完全一样（左右滑 → 落进已完成区）。
     */
    if (hwZoneVisible() && hwVisibleInNext()) {
      var hwNextEl = homeworkNode('next');
      hwNextEl.setAttribute('data-fk', 'nx-hw');
      body.appendChild(hwNextEl);
    }
    try {
      var tkNextEl = tkTaskCard();
      tkNextEl.setAttribute('data-fk', 'nx-tk');
      body.appendChild(tkNextEl);
    } catch (e) { }
    if (qtInToday()) {
      try { body.appendChild(qtTodayCard()).setAttribute('data-fk', 'nx-qt'); } catch (e) { }
    }
  }

  function moduleBtn(k, v, onClick) {
    var node = el('<button class="module" type="button"><div class="k">' + k + '</div><div class="v">'
      + U.escapeHtml(v) + '</div></button>');
    node.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (expandOwningZone(node)) { return; }   // 收起状态下先展开这一栏
      AR.Bridge.haptic('light', node);
      onClick();
    });
    return node;
  }

  /* ── 周表 ─────────────────────────────────────────────────── */

  /**
   * 学期切换（周表右上角按钮）。
   * 列出所有学期（开学日期 + 课程数），点一个就切过去；
   * 也允许在这里直接新建一个学期，方便下学期接着用。
   */
  function openSemesterPicker() {
    var list = AR.Store.semesterList();
    var cur = AR.Store.currentSemester();
    var body = el('<div></div>');
    body.appendChild(el('<p class="muted">当前学期：' + U.escapeHtml(cur ? cur.name : '—')
      + '。切过去之后，周表、今日页都会跟着换。</p>'));
    body.appendChild(el('<p class="muted" style="margin-top:-6px">长按某个学期可以改名或删除。</p>'));

    var box = el('<div class="export-list"></div>');
    for (var i = 0; i < list.length; i++) {
      (function (sem) {
        var isCur = cur && sem.id === cur.id;
        var courses = AR.Store.courseCountOfSemester(sem.id);
        var row = el('<button class="export-row' + (isCur ? ' active' : '') + '" type="button">'
          + '<span class="er-name">' + U.escapeHtml(sem.name) + (isCur ? ' · 当前' : '') + '</span>'
          + '<span class="er-meta">' + U.escapeHtml(sem.startDate || '') + ' 起 · ' + sem.weekCount + ' 周 · '
          + courses + ' 门课</span></button>');
        // 长按 → 改名 / 删除（弹窗走全局统一动画）
        bindLongPress(row, function () { openSemesterManage(sem); });
        row.addEventListener('click', function () {
          if (row.__lpFired) { row.__lpFired = false; return; }   // 长按之后的这次点击不算数
          if (isCur) { closeModal(); return; }
          AR.Bridge.haptic('medium', row);
          var res = AR.Store.setCurrentSemester(sem.id);
          closeModal();
          if (!res.ok) { toast(res.message || '切换失败'); return; }
          afterSemesterSwitch();
          toast('已切换到「' + sem.name + '」');
        });
        box.appendChild(row);
      })(list[i]);
    }
    body.appendChild(box);

    openModal({
      title: '切换学期', sub: '共 ' + list.length + ' 个学期',
      body: body,
      fixed: true,
      actions: [
        {
          label: '管理学期 ›', onClick: function (c) {
            c();
            if (AR.Panels && AR.Panels.openSemesterManager) { AR.Panels.openSemesterManager(); }
          }
        },
        {
          label: '新建学期', kind: 'primary', onClick: function (c) {
            c();
            if (AR.Panels && AR.Panels.openNewSemesterModal) {
              AR.Panels.openNewSemesterModal(function () {
                weekCursor = null;
                renderToday();
                if (currentView === 'week') { renderWeek({ swap: 0 }); }
              });
            } else {
              openNewSemesterModal();
            }
          }
        }
      ]
    });
  }

  /**
   * 通用「长按」绑定（默认 480ms）。
   * 用 pointerdown + 位移取消，手指滑动列表时不会误触；
   * 触发后把 __lpFired 置上，紧接着那次 click 会被调用方吃掉。
   */
  function bindLongPress(node, fn, ms) {
    if (!node || !node.addEventListener) { return; }
    var timer = null, x0 = 0, y0 = 0, pid = null;
    /**
     * U14：抓指针 / 放指针。
     * 不抓指针时，鼠标按住往元素外轻轻一拖，pointermove 就收不到了（事件跑到
     * 别的元素上），位移判定失效 —— Windows 上表现为"移出后仍然长按触发"
     * （误「找回」作业）。setPointerCapture 之后移出元素也照样收 move / up。
     */
    function release() {
      if (pid == null) { return; }
      try { if (node.releasePointerCapture) { node.releasePointerCapture(pid); } } catch (e) { }
      pid = null;
    }
    function detach() {
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', cancel);
      node.removeEventListener('pointercancel', cancel);
      node.removeEventListener('pointerleave', cancel);
      node.removeEventListener('lostpointercapture', cancel);
    }
    function cancel() {
      if (timer) { clearTimeout(timer); timer = null; node.classList.remove('lp-wait'); }
      release();
      detach();
    }
    function move(e2) {
      if (Math.abs(e2.clientX - x0) > 10 || Math.abs(e2.clientY - y0) > 10) { cancel(); }
    }
    node.addEventListener('pointerdown', function (ev) {
      if (ev.button) { return; }
      cancel();
      x0 = ev.clientX; y0 = ev.clientY;
      pid = ev.pointerId;
      // 抓不到（老内核 / 非活动指针）就退回原来的行为，不影响长按本身
      try { if (node.setPointerCapture) { node.setPointerCapture(pid); } } catch (e) { }
      node.__lpFired = false;
      node.classList.add('lp-wait');
      timer = setTimeout(function () {
        timer = null;
        node.classList.remove('lp-wait');
        node.__lpFired = true;
        AR.Bridge.haptic('medium', node);
        fn();
      }, ms || 480);
      node.addEventListener('pointermove', move);
      node.addEventListener('pointerup', cancel);
      node.addEventListener('pointercancel', cancel);
      // 指针移出 / 捕获被系统收回，都当作"取消"：宁可少触发一次，也别误触发
      node.addEventListener('pointerleave', cancel);
      node.addEventListener('lostpointercapture', cancel);
    });
    node.addEventListener('contextmenu', function (ev) {
      ev.preventDefault();
      cancel();
      AR.Bridge.haptic('medium', node);
      fn();
    });
  }

  /** 长按某个学期：改名 / 删除 / 取消（弹窗都是同一套统一动画） */
  function openSemesterManage(sem) {
    var cur = AR.Store.currentSemester();
    var isCur = cur && cur.id === sem.id;
    var courses = AR.Store.courseCountOfSemester(sem.id);
    var blocks = AR.Store.blockCountOfSemester ? AR.Store.blockCountOfSemester(sem.id) : 0;
    var body = el('<div>'
      + '<p class="muted" style="margin-top:0">' + U.escapeHtml(sem.startDate || '') + ' 起 · '
      + sem.weekCount + ' 周 · ' + courses + ' 门课 · ' + blocks + ' 节课'
      + (isCur ? ' · 当前正在用' : '') + '</p></div>');
    var rowBox = el('<div class="export-list"></div>');
    var renameRow = el('<button class="export-row" type="button">'
      + '<span class="er-name">编辑学期</span>'
      + '<span class="er-meta">修改名称、开学第一周周一与总周数</span></button>');
    renameRow.addEventListener('click', function () {
      AR.Bridge.haptic('light', renameRow);
      if (AR.Panels && AR.Panels.openSemesterEditModal) {
        AR.Panels.openSemesterEditModal(sem, finishSemesterEdit);
      } else {
        openSemesterRename(sem);
      }
    });
    rowBox.appendChild(renameRow);
    var delRow = el('<button class="export-row danger" type="button">'
      + '<span class="er-name">删除学期</span>'
      + '<span class="er-meta">移入回收站（默认保留日程事件）</span></button>');
    delRow.addEventListener('click', function () {
      AR.Bridge.haptic('warn', delRow);
      if (AR.Panels && AR.Panels.openSemesterDeleteModal) {
        AR.Panels.openSemesterDeleteModal(sem, finishSemesterEdit);
      } else {
        openSemesterDelete(sem, courses, blocks);
      }
    });
    rowBox.appendChild(delRow);
    body.appendChild(rowBox);
    openModal({
      title: U.escapeHtml(sem.name), sub: isCur ? '当前学期' : '其它学期',
      body: body,
      actions: [{ label: '关闭', onClick: function (c) { c(); } }]
    });
  }

  /** 重命名学期 */
  function openSemesterRename(sem) {
    var body = el('<div><div class="field"><label class="field-label">学期名称</label>'
      + '<input class="input" id="semRenameInput" maxlength="24" value="' + U.escapeHtml(sem.name) + '"></div>'
      + '<p class="muted" style="margin-bottom:0">改名不影响课表、周次和提醒，导出到别的设备也是新名字。</p></div>');
    openModal({
      title: '重命名学期', sub: (sem.startDate || '') + ' 起 · ' + sem.weekCount + ' 周',
      body: body,
      actions: [
        {
          label: '保存', kind: 'primary', onClick: function (c) {
            var input = $('semRenameInput');
            var name = String((input && input.value) || '').trim();
            if (!name) { AR.UI.toast('学期名称不能为空'); return; }
            var res = renameSemesterDeep(sem, name);
            if (!res.ok) { AR.UI.toast(res.message || '改名失败'); return; }
            c();
            toast('已改名为「' + name + '」');
            finishSemesterEdit();
          }
        },
        { label: '取消', onClick: function (c) { c(); openSemesterManage(sem); } }
      ]
    });
    var input = $('semRenameInput');
    if (input) { setTimeout(function () { input.focus(); input.select(); }, 60); }
  }

  /** 删除学期：先二次确认，再连同课 / 课块 / 调课 / 作息 / 事件一起删 */
  function openSemesterDelete(sem, courses, blocks) {
    var isCur = (AR.Store.currentSemester() || {}).id === sem.id;
    var last = AR.Store.semesterList().length <= 1;
    var body = el('<div>'
      + '<p class="muted" style="margin-top:0">要删除「' + U.escapeHtml(sem.name) + '」吗？</p>'
      + '<p class="muted">会一并移入回收站：<b>' + courses + '</b> 门课、<b>' + blocks + '</b> 节课'
      + '（含调课 / 停课记录与关联作业），保留日程事件。'
      + (last ? '<br>这是唯一一个学期，不能删除。' : (isCur ? '<br>删掉之后会自动切到剩下的第一个学期。' : ''))
      + '</p></div>');
    openModal({
      title: '删除学期', sub: sem.startDate + ' 起 · ' + sem.weekCount + ' 周',
      body: body,
      actions: [
        {
          label: last ? '不能删除' : '删除', kind: last ? '' : 'danger',
          onClick: function (c) {
            if (last) { c(); return; }
            var res = AR.Store.removeSemester(sem && sem.id, { deleteEvents: false });
            if (!res.ok) { AR.UI.toast(res.message || '删除失败'); return; }
            cursorDate = new Date();
            c();
            toast('已删除「' + sem.name + '」');
            finishSemesterEdit();
          }
        },
        { label: '取消', onClick: function (c) { c(); openSemesterManage(sem); } }
      ]
    });
  }

  /** 学期切换/新建/编辑/删除后的统一刷新（含周表、今日、「我的」、提醒与小组件） */
  function afterSemesterSwitch(resetDate) {
    weekCursor = null;
    weekDirty = true;
    cursorDate = resetDate || new Date();
    renderToday();
    if (currentView === 'week') { renderWeek({ swap: 0 }); }
    if (currentView === 'custom' && typeof renderCustom === 'function') { renderCustom(); }
    try { if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); } } catch (e) { }
    try { if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); } } catch (e2) { }
  }

  /** 学期改动之后：全视图重画 + 回到学期列表（弹窗动画照旧走统一接口） */
  function finishSemesterEdit() {
    afterSemesterSwitch();
    setTimeout(function () { openSemesterPicker(); }, 60);
  }

  /** 改名：只动名字（课表、周次都不受影响） */
  function renameSemesterDeep(sem, name) {
    var list = AR.Store.semesterList
      ? AR.Store.semesterList()
      : ((AR.Store.get().semesters || []).filter(function (x) { return !x.deletedAt; }));
    for (var i = 0; i < list.length; i++) {
      if (list[i].id !== sem.id && list[i].name === name) {
        return { ok: false, message: '已经有同名学期了' };
      }
    }
    sem.name = name;
    sem.updatedAt = new Date().toISOString();
    AR.Store.save(true);
    return { ok: true };
  }

  /** 删除：委托 Store 走软删 + 墓碑并同步切到剩余学期 */
  function deleteSemesterDeep(sem) {
    var res = AR.Store.removeSemester(sem && sem.id);
    if (res && res.ok) { cursorDate = new Date(); }
    return res;
  }

  /** 新建一个学期（名字 + 开学第一周周一 + 总周数），建完自动切过去 */
  function openNewSemesterModal() {
    var monday = U.mondayOf(new Date());
    var body = el('<div>'
      + '<div class="field"><label class="field-label">学期名称</label>'
      + '<input class="input" id="newSemName" value="' + ((new Date().getMonth() >= 6) ? '秋季学期' : '春季学期') + '"></div>'
      + '<div class="field"><label class="field-label">开学第一周周一</label>'
      + '<input class="input" type="date" id="newSemStart" value="' + U.dateKey(monday) + '"></div>'
      + '<div class="field"><label class="field-label">总周数</label>'
      + '<input class="input" type="number" min="1" max="30" id="newSemWeeks" value="20"></div>'
      + '</div>');
    openModal({
      title: '新建学期', sub: '新建后会自动切过去', body: body,
      actions: [
        { label: '取消', onClick: function (c) { c(); } },
        {
          label: '创建', kind: 'primary', onClick: function (c) {
            var name = ($('newSemName') && $('newSemName').value || '').trim();
            var start = $('newSemStart') && $('newSemStart').value;
            var weeks = Number($('newSemWeeks') && $('newSemWeeks').value) || 20;
            if (!name) { toast('请填学期名称'); return; }
            if (!start) { toast('请选开学日期'); return; }
            var res = AR.Store.addSemester({ name: name, startDate: start, weekCount: weeks });
            c();
            if (!res.ok) { toast(res.message || '新建失败'); return; }
            afterSemesterSwitch(U.parseDateKey(start) || new Date());
            toast('已新建并切到「' + name + '」');
          }
        }
      ]
    });
  }

  /**
   * 把周次钳制在当前学期范围内。
   * 之前只做下限（Math.max(1, …)），今天若已超出该学期（典型场景：切回一个旧学期），
   * weekCursor 会变成 "第 41 / 20 周" → 周表落在学期外，看起来"所有课/日程都丢了"。
   */
  function clampWeek(n, sem) {
    var max = Math.max(1, (sem && sem.weekCount) || 20);
    n = Number(n) || 1;
    return Math.max(1, Math.min(max, n));
  }

  var weekDirty = true;
  function renderWeek(opts) {
    if (currentView !== 'week' && !(opts && opts.force)) {
      weekDirty = true;
      return;
    }
    weekDirty = false;
    var sem = AR.Store.currentSemester();
    if (!sem) { return; }
    var weekCount = sem.weekCount || 20;
    if (weekCursor == null) { weekCursor = clampWeek(AR.Schedule.weekNumber(new Date(), sem), sem); }
    $('weekSub').textContent = sem.name + ' · 第 ' + weekCursor + ' / ' + weekCount + ' 周';
    // 右上角的学期按钮：显示当前学期名，点开可以切学期
    var semBtn = $('weekSemBtn');
    if (semBtn) {
      var semCount = AR.Store.semesterList().length;
      semBtn.textContent = sem.name + (semCount > 1 ? ' ▾' : '');
      semBtn.title = semCount > 1 ? '切换学期' : '当前只有一个学期';
    }

    /**
     * 周视图 / 月视图切换（设置里可以关掉这个功能）。
     * 月视图按整月铺课程与事件，点某天直接跳回那一周。
     */
    var monthAllowed = !(S.settings.schedule && S.settings.schedule.weekMonthView === false);
    var modeBox = $('weekMode');
    if (modeBox) {
      modeBox.hidden = !monthAllowed;
      // 分段控件现在是静态标记（和周次条并排放在一行），这里只同步选中态
      var segs = modeBox.querySelectorAll('.seg');
      for (var mi = 0; mi < segs.length; mi++) {
        (function (b) {
          var m = b.getAttribute('data-mode') || 'week';
          b.classList.toggle('active', m === weekPageMode);
          if (!b.__wired) {
            b.__wired = true;
            b.addEventListener('click', function () {
              if (weekPageMode === m) { return; }
              weekPageMode = m;
              AR.Bridge.haptic('light', b);
              renderWeek({ swap: 0 });     // 周视图 ↔ 月视图：原地淡入 + 轻微缩放
            });
          }
        })(segs[mi]);
      }
      /**
       * 周表页的「周视图 / 月视图」也用滑块：这个控件是静态 DOM（不重建），
       * 所以直接让 syncSegPill 带补间跑——胶囊会从原来那一格滑到新的那一格，
       * 时长 / 曲线和别处的分段控件完全一致。
       */
      syncSegPill(modeBox, true);
      // 事件委托到容器上：点胶囊、点边缘都能切，避免任何覆盖层挡住小按钮
      if (!modeBox.__delegated) {
        modeBox.__delegated = true;
        modeBox.addEventListener('click', function (ev) {
          var t = ev.target;
          var b = (t && t.closest) ? t.closest('.seg') : null;
          if (!b) { return; }
          var m = b.getAttribute('data-mode') || 'week';
          if (weekPageMode === m) { return; }
          weekPageMode = m;
          AR.Bridge.haptic('light', b);
          renderWeek({ swap: 0 });
        }, true);
      }
    }
    var strip0 = $('weekStrip');
    if (monthAllowed && weekPageMode === 'month') {
      if (strip0) { strip0.hidden = true; }
      renderWeekMonth($('weekGridWrap'), sem);
      renderConflicts();
      if (opts && typeof opts.swap === 'number') { animateWeekSwap(opts.swap); }
      return;
    }
    if (strip0) { strip0.hidden = false; }

    renderWeekStrip(sem);
    renderWeekTable(sem);
    renderConflicts();
    if (opts && typeof opts.swap === 'number') { animateWeekSwap(opts.swap); }
  }

  /**
   * 周表「上一周 / 本周 / 下一周」与视图切换的过渡。
   * 规格书：只动 opacity / translate / scale。
   *   dir > 0 → 下一周，内容从右侧浮入
   *   dir < 0 → 上一周，内容从左侧浮入
   *   dir = 0 → 原地淡入（周视图 ↔ 月视图）
   */
  function animateWeekSwap(dir) {
    var wrap = $('weekGridWrap');
    if (wrap && wrap.animate) {
      var dx = (dir === 0) ? 0 : (dir > 0 ? 26 : -26);
      if (wrap.__swap) { try { wrap.__swap.cancel(); } catch (e) { } }
      wrap.__swap = wrap.animate(
        [
          { opacity: 0, transform: 'translateX(' + dx + 'px) scale(' + (dir === 0 ? '0.99' : '0.995') + ')' },
          { opacity: 1, transform: 'translateX(0px) scale(1)' }
        ],
        { duration: 340, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }
      );
    }
    var strip = $('weekStrip');
    if (strip) { fadeInList(strip, '.week-chip'); }     // 周次条：30ms 错峰淡入
    var sub = $('weekSub');
    if (sub && sub.animate) {
      if (sub.__swap) { try { sub.__swap.cancel(); } catch (e) { } }
      sub.__swap = sub.animate(
        [{ opacity: 0.2 }, { opacity: 1 }],
        { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' }
      );
    }
  }

  /** 月视图：整月的课程密度 + 点某天跳回那一周 */
  function renderWeekMonth(container, sem) {
    container.innerHTML = '';
    if (!weekMonthCursor) {
      weekMonthCursor = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
    }
    var today = U.startOfDay(new Date());

    var bar = el('<div class="month-nav">'
      + '<button class="icon-btn" data-m="-1" type="button" title="上个月">‹</button>'
      + '<span class="month-title">' + weekMonthCursor.getFullYear() + ' 年 '
      + (weekMonthCursor.getMonth() + 1) + ' 月</span>'
      + '<button class="icon-btn" data-m="1" type="button" title="下个月">›</button>'
      + '<button class="chip-btn" data-m="0" type="button">回到本周</button></div>');
    var navBtns = bar.querySelectorAll('[data-m]');
    for (var n = 0; n < navBtns.length; n++) {
      (function (b) {
        b.addEventListener('click', function () {
          var delta = Number(b.getAttribute('data-m'));
          if (delta === 0) {
            weekCursor = clampWeek(AR.Schedule.weekNumber(new Date(), sem), sem);
            cursorDate = new Date();
            weekMonthCursor = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
          } else {
            weekMonthCursor = new Date(weekMonthCursor.getFullYear(), weekMonthCursor.getMonth() + delta, 1);
          }
          AR.Bridge.haptic('light', b);
          // 月视图翻页也走同一套过渡：下个月从右侧浮入，上个月从左侧，回到本月原地淡入
          renderWeek({ swap: delta === 0 ? 0 : (delta > 0 ? 1 : -1) });
        });
      })(navBtns[n]);
    }
    container.appendChild(bar);

    var head = el('<div class="month-head"></div>');
    for (var h = 1; h <= 7; h++) { head.appendChild(el('<span>' + U.WEEKDAY_NAMES[h].replace('周', '') + '</span>')); }
    container.appendChild(head);

    var grid = el('<div class="month-cal"></div>');
    var first = new Date(weekMonthCursor.getFullYear(), weekMonthCursor.getMonth(), 1);
    var start = U.addDays(first, 1 - U.weekdayOf(first));
    var monthLast = U.addDays(start, 41);
    var evByDay = {};
    if (AR.Store.eventsBetween) {
      var mEvs = AR.Store.eventsBetween(U.dateKey(start), U.dateKey(monthLast)) || [];
      for (var mei = 0; mei < mEvs.length; mei++) {
        var mev = mEvs[mei];
        if (!mev || !mev.date) { continue; }
        var meEnd = (mev.endDate && mev.endDate > mev.date) ? mev.endDate : mev.date;
        var meCur = mev.date > U.dateKey(start) ? mev.date : U.dateKey(start);
        var meStop = meEnd < U.dateKey(monthLast) ? meEnd : U.dateKey(monthLast);
        var mGuard = 0;
        var meDt = U.parseDateKey(meCur);
        while (meDt && mGuard < 42) {
          var mk = U.dateKey(meDt);
          if (mk > meStop) { break; }
          if (!evByDay[mk]) { evByDay[mk] = []; }
          evByDay[mk].push(mev);
          meDt = U.addDays(meDt, 1);
          mGuard++;
        }
      }
    }
    for (var i = 0; i < 42; i++) {
      var d = U.addDays(start, i);
      var inMonth = d.getMonth() === weekMonthCursor.getMonth();
      var items = AR.Schedule.dayItems(d, sem);
      var events = AR.Store.eventsBetween ? (evByDay[U.dateKey(d)] || []) : (AR.Store.eventsOf ? AR.Store.eventsOf(d) : []);
      var cls = 'mc-cell' + (inMonth ? '' : ' out') + (U.sameDay(d, today) ? ' today' : '')
        + (U.sameDay(d, cursorDate) ? ' selected' : '');
      var cell = el('<button class="' + cls + '" type="button"><span class="mc-d">' + d.getDate() + '</span></button>');
      var chips = el('<div class="mc-chips"></div>');
      for (var c = 0; c < items.length && c < 3; c++) {
        chips.appendChild(el('<span class="mc-chip" style="background:' + AR.Util.cssColor(items[c].color) + '">'
          + U.escapeHtml(itemTitle(items[c])) + '</span>'));
      }
      if (items.length > 3) { chips.appendChild(el('<span class="mc-more">+' + (items.length - 3) + '</span>')); }
      for (var e2 = 0; e2 < events.length; e2++) {
        var t2 = AR.Store.eventType(events[e2].type);
        chips.appendChild(el('<span class="mc-ev" style="background:' + AR.Util.cssColor(t2.hex) + '">'
          + t2.mark + ' ' + U.escapeHtml(events[e2].title) + '</span>'));
      }
      cell.appendChild(chips);
      (function (dd, node) {
        node.addEventListener('click', function () {
          cursorDate = dd;
          weekCursor = clampWeek(AR.Schedule.weekNumber(dd, sem), sem);
          weekPageMode = 'week';        // 点日期 = 看那一周
          AR.Bridge.haptic('light', node);
          renderToday();
          renderWeek({ swap: 0 });      // 月 → 周：原地淡入
        });
      })(d, cell);
      grid.appendChild(cell);
    }
    container.appendChild(grid);
    container.appendChild(el('<div class="muted" style="margin-top:10px">点任意一天即可跳到那一周的课表。</div>'));
  }

  /** 冲突检测面板（周视图 / 月视图共用） */
  function renderConflicts() {

    /**
     * 冲突：不再占一块面板，改成右上角一个小按钮（带数量）。
     * 周表的纵向空间很宝贵，冲突多的时候更不该把课表挤成一条缝；
     * 点按钮直接弹窗口看清单。
     */
    var conflicts = AR.Schedule.conflicts();
    var btn = $('btnConflicts');
    var badge = $('conflictCount');
    if (conflicts.length) {
      if (btn) { btn.hidden = false; }
      if (badge) { badge.textContent = conflicts.length; }
    } else {
      if (btn) { btn.hidden = true; }
    }
  }

  function conflictBadgeInfo(cf) {
    if (cf.code === 'C200') { return { cls: 'cf-badge is-conflict', txt: '时间冲突' }; }
    if (cf.code === 'C220') { return { cls: 'cf-badge is-dup', txt: '地点冲突' }; }
    return { cls: 'cf-badge is-dup', txt: '重复排课' };
  }

  function conflictTimeSummary(cf) {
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

  function openConflictSideEditor(cf, side, reopenFn) {
    var isPlainBlock = !side.overrideId && side.kind === 'normal'
      && side.blockId && String(side.blockId).indexOf('ov_') !== 0;
    if (isPlainBlock && AR.Panels && AR.Panels.openExistingBlockConflictModal) {
      closeModal();
      AR.Panels.openExistingBlockConflictModal(side.blockId, reopenFn);
      return;
    }
    var sem = (cf.semesterId && AR.Store.semesterById) ? AR.Store.semesterById(cf.semesterId) : AR.Store.currentSemester();
    var targetDate = cf.dateKey ? U.parseDateKey(cf.dateKey) : null;
    if (targetDate && AR.Schedule && AR.Schedule.dayItems) {
      var items = AR.Schedule.dayItems(targetDate, sem) || [];
      var hit = null;
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var itOid = (it.override && it.override.id) || '';
        if (side.overrideId && itOid === side.overrideId) { hit = it; break; }
        if (!side.overrideId && it.blockId === side.blockId) { hit = it; break; }
      }
      if (hit) {
        closeModal();
        openBlockEditor(hit);
        return;
      }
    }
    var crs = side.courseId && AR.Store.courseById ? AR.Store.courseById(side.courseId) : null;
    if (crs && AR.Panels && AR.Panels.openCourseManageModal) {
      closeModal();
      AR.Panels.openCourseManageModal(crs, cf.semesterId);
    } else {
      toast('未找到对应课程时段');
    }
  }

  /** 冲突清单弹窗（右上角按钮点开，支持直接编辑或删除重复时段） */
  function openConflicts() {
    var sem = AR.Store.currentSemester();
    var conflicts = AR.Schedule.conflicts();
    var box = el('<div class="conflict-list"></div>');
    function refreshAfterEdit() {
      renderToday();
      if (currentView === 'week') { renderWeek({ swap: 0 }); } else { renderConflicts(); }
      if (AR.Schedule.conflicts().length) { openConflicts(); }
    }
    if (!conflicts.length) {
      box.appendChild(el('<div class="cf-empty"><p class="muted" style="margin:0">当前学期没有检测到时间冲突。</p></div>'));
    } else {
      for (var c = 0; c < conflicts.length; c++) {
        (function (cf) {
          var card = el('<div class="cf-card"></div>');
          var bi = conflictBadgeInfo(cf);
          var head = '<div class="cf-card-head">'
            + '<span class="' + bi.cls + '">' + bi.txt + '</span>'
            + '<span class="cf-table">' + U.escapeHtml(conflictTimeSummary(cf)) + '</span>'
            + (cf.isSingleDay ? '<span class="cf-time">单次调整</span>' : '')
            + '</div>';
          card.appendChild(el(head));

          var aSub = [cf.a.periodLabel, cf.a.timeRange, cf.a.location].filter(Boolean).join(' · ');
          var bSub = [cf.b.periodLabel, cf.b.timeRange, cf.b.location].filter(Boolean).join(' · ');
          card.appendChild(el('<div class="cf-compare">'
            + '<div class="cf-side">'
            + '<div class="cf-side-main"><i class="cf-dot" style="background:' + U.escapeHtml(AR.Util.cssColor(cf.a.color)) + '"></i>'
            + '<b>' + U.escapeHtml(cf.a.courseName) + '</b></div>'
            + (aSub ? ('<div class="cf-side-sub">' + U.escapeHtml(aSub) + '</div>') : '')
            + '</div>'
            + '<div class="cf-side is-copy">'
            + '<div class="cf-side-main"><i class="cf-dot" style="background:' + U.escapeHtml(AR.Util.cssColor(cf.b.color)) + '"></i>'
            + '<b>' + U.escapeHtml(cf.b.courseName) + '</b></div>'
            + (bSub ? ('<div class="cf-side-sub">' + U.escapeHtml(bSub) + '</div>') : '')
            + '</div></div>'));

          var acts = el('<div class="cf-acts"></div>');
          var sameDup = (cf.code === 'C221' || cf.code === 'C220');
          var btnA = el('<button class="chip-btn" type="button">' + U.escapeHtml(sameDup ? '编辑时段 1' : ('编辑 ' + cf.a.courseName)) + '</button>');
          btnA.addEventListener('click', function () {
            AR.Bridge.haptic('light', btnA);
            openConflictSideEditor(cf, cf.a, refreshAfterEdit);
          });
          acts.appendChild(btnA);

          var btnB = el('<button class="chip-btn" type="button">' + U.escapeHtml(sameDup ? '编辑时段 2' : ('编辑 ' + cf.b.courseName)) + '</button>');
          btnB.addEventListener('click', function () {
            AR.Bridge.haptic('light', btnB);
            openConflictSideEditor(cf, cf.b, refreshAfterEdit);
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
              renderToday();
              if (currentView === 'week') { renderWeek({ swap: 0 }); } else { renderConflicts(); }
              if (AR.Schedule.conflicts().length) { openConflicts(); } else { closeModal(); }
              toastUndo('已删除重复时段', function () {
                if (opId && AR.History && AR.History.undoOp) {
                  AR.History.undoOp(opId);
                } else if (AR.Store && AR.Store.restore) {
                  AR.Store.restore('blocks', delId);
                }
                renderToday();
                if (currentView === 'week') { renderWeek({ swap: 0 }); } else { renderConflicts(); }
              }, 6000);
            });
            acts.appendChild(btnDel);
          }

          if (cf.weeks && cf.weeks.length && cf.weeks[0] > 0 && cf.weeks[0] !== weekCursor && sem) {
            var btnJump = el('<button class="chip-btn" type="button">定位到第 ' + cf.weeks[0] + ' 周</button>');
            btnJump.addEventListener('click', function () {
              AR.Bridge.haptic('light', btnJump);
              weekCursor = clampWeek(cf.weeks[0], sem);
              closeModal();
              renderWeek({ swap: 0 });
            });
            acts.appendChild(btnJump);
          }
          card.appendChild(acts);
          box.appendChild(card);
        })(conflicts[c]);
      }
    }
    openModal({
      title: '冲突检测',
      sub: conflicts.length ? ((sem ? (sem.name + ' · ') : '') + '共 ' + conflicts.length + ' 处') : '一切正常',
      body: box,
      fixed: true,
      actions: [{ label: '知道了', kind: 'primary', onClick: function (close) { close(); } }]
    });
  }

  /** 周次快切：1…总周数，点一下换周 */
  function renderWeekStrip(sem) {
    var strip = $('weekStrip');
    if (!strip) { return; }
    strip.innerHTML = '';
    var weekCount = sem.weekCount || 20;
    var nowWeek = Math.max(1, AR.Schedule.weekNumber(new Date(), sem));
    for (var w = 1; w <= weekCount; w++) {
      (function (n) {
        var chip = el('<button class="week-chip' + (n === weekCursor ? ' active' : '')
          + (n === nowWeek ? ' now' : '') + '" type="button">' + n + '</button>');
        chip.title = '第 ' + n + ' 周';
        chip.addEventListener('click', function () {
          weekCursor = n;
          weekDaySel = null;
          AR.Bridge.haptic('light', chip);
          renderWeek();
        });
        strip.appendChild(chip);
      })(w);
    }
    var active = strip.querySelector('.week-chip.active');
    if (active && active.scrollIntoView) {
      try { active.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { }
    }
  }

  /**
   * 整周课表格：一周 7 天的日期在上，节次与上课时间在左列，课程块按节次跨行。
   * 同一套结构复用在三处：周表页、本周概览展开态、本周概览迷你态（mini：只画色块）。
   */
  function weekTableNode(sem, weekNo, opts) {
    opts = opts || {};
    var mini = !!opts.mini;
    var narrow = !!opts.narrow;      // 放在「本周概览」这种窄栏里：时间列更细、字号更小
    /**
     * 缩略图（「本周概览」折叠态）只画**周一到周五**：
     * 卡片本来就窄，5 列才排得开、能一屏看全，而且不需要任何横向滑动 ——
     * 滑动只留给"点开聚焦放大"之后的整张周表。
     * 周末有课时在底部提示里报一句"周末 N 节"，不会丢信息。
     */
    var dayNums = mini ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6, 7];
    /**
     * 缩略图平时只画周一到周五；但"正在看的那天"如果落在周末，
     * 就把它单独补成第 6 列 —— 否则缩略图上既没有滑块、也没有那天的框，
     * 用户看到的就是"缩小之后框没了"。
     */
    if (mini) {
      var cw = U.weekdayOf(cursorDate);
      if (cw > 5 && dayNums.indexOf(cw) < 0) { dayNums = dayNums.slice(); dayNums.push(cw); }
    }
    var periods = AR.Store.periodsOf(sem.id);
    var monday = U.addDays(U.mondayOf(U.parseDateKey(sem.startDate)), (weekNo - 1) * 7);
    var today = U.startOfDay(new Date());

    // 这一周实际用到多少节
    var byIndex = {};
    for (var pi = 0; pi < periods.length; pi++) { byIndex[periods[pi].index] = periods[pi]; }
    var maxUsed = 0, weekTotal = 0, weekendTotal = 0;
    var dayItems = [];
    for (var d = 1; d <= 7; d++) {
      var its = (opts.preWeekItems && Array.isArray(opts.preWeekItems[d - 1]))
        ? opts.preWeekItems[d - 1]
        : AR.Schedule.weekItems(weekNo, d);
      dayItems[d - 1] = its;
      weekTotal += its.length;
      if (d > 5) { weekendTotal += its.length; }
      for (var i = 0; i < its.length; i++) {
        var endIdx = itemEndPeriod(its[i]);
        if (endIdx > maxUsed) { maxUsed = endIdx; }
      }
    }
    if (!maxUsed) { maxUsed = Math.min(periods.length || 8, mini ? 5 : 8); }
    // v0.4.0：「显示在周表」的日程块也占行 —— 第 12 节的晚考试要能画在表上
    var evScan = AR.Store.eventsInWeek ? AR.Store.eventsInWeek(weekNo, sem) : [];
    for (var me = 0; me < evScan.length; me++) {
      var meMulti = !!(evScan[me].endDate && evScan[me].endDate > evScan[me].date);
      if (!evScan[me].showOnTimetable || !evScan[me].start || meMulti) { continue; }
      var meS = U.hmToMinutes(evScan[me].start);
      var meE = U.hmToMinutes(evScan[me].end || evScan[me].start);
      if (!isFinite(meS)) { continue; }
      if (!isFinite(meE) || meE <= meS) { meE = meS + 1; }
      for (var mi2 = 1; mi2 <= (periods.length || 0); mi2++) {
        var per3 = byIndex[mi2];
        if (!per3 || !per3.start || !per3.end) { continue; }
        var s3m = U.hmToMinutes(per3.start), e3m = U.hmToMinutes(per3.end);
        if (isFinite(s3m) && isFinite(e3m) && meE > s3m && meS < e3m && mi2 > maxUsed) { maxUsed = mi2; }
      }
    }
    /**
     * 行数 = 这一周实际用到的最大节次，**不封顶**。
     * 以前缩略图写死最多 6 行，第 7 节以后的课（晚课）在缩略图里根本看不见；
     * 现在有几节画几节，行高再按卡片高度自适应（9–20px，太挤时降到 6px 并
     * 隐掉左边的节次数字），比例不变、卡片不滚动。
     */
    var rows = Math.max(maxUsed, 1);

    // 特殊事件（考试 / 讲座 / 活动）：在日期下面单独占一行，用专属颜色显示
    // v0.4.0：只画「显示在周表」的日程。有时间的画进课表格子（落在对应时间），
    // 没时间的没法落格子，留在顶部事件条兜底；开关在日程表单 / 行内都能改。
    var weekEvents = AR.Store.eventsInWeek ? AR.Store.eventsInWeek(weekNo, sem) : [];
    var showEv = [];
    for (var wi = 0; wi < weekEvents.length; wi++) {
      if (weekEvents[wi].showOnTimetable) { showEv.push(weekEvents[wi]); }
    }
    weekEvents = showEv;
    /**
     * 日程块预排（v0.4.0）：有时间的落「对应时间」格子；课程优先占位，
     * 日程找时段内第一段空闲行；整段被课程占满 / 时间不落节次的，
     * 退回顶部事件条兜底 —— 「显示在周表」的条目永远不会凭空消失。
     */
    var taken = {};
    for (var pd = 0; pd < dayNums.length; pd++) {
      var dday = dayNums[pd];
      var dlist = dayItems[dday - 1] || [];
      for (var pk = 0; pk < dlist.length; pk++) {
        var ps0 = itemStartPeriod(dlist[pk]), pe0 = itemEndPeriod(dlist[pk]);
        for (var pr0 = ps0; pr0 <= pe0; pr0++) { taken[(pr0 - 1) + '_' + dday] = true; }
      }
    }
    var evPlacements = [], stripOnly = [], visibleWeekEvents = 0;
    for (var wj = 0; wj < weekEvents.length; wj++) {
      (function (evb) {
        var isMulti = !!(evb.endDate && evb.endDate > evb.date);
        if (isMulti) {
          visibleWeekEvents++;
          stripOnly.push(evb);
          return;
        }
        var wd2 = U.weekdayOf(U.parseDateKey(evb.date));
        if (dayNums.indexOf(wd2) < 0) { return; }
        visibleWeekEvents++;
        if (!evb.start) { stripOnly.push(evb); return; }
        var evS = U.hmToMinutes(evb.start);
        var evE = U.hmToMinutes(evb.end || evb.start);
        if (!isFinite(evS)) { stripOnly.push(evb); return; }
        if (!isFinite(evE) || evE <= evS) { evE = evS + 1; }
        var p1 = null, p2 = null;
        for (var pi2 = 1; pi2 <= rows; pi2++) {
          var per2 = byIndex[pi2];
          if (!per2 || !per2.start || !per2.end) { continue; }
          var sMin = U.hmToMinutes(per2.start), eMin = U.hmToMinutes(per2.end);
          if (!isFinite(sMin) || !isFinite(eMin)) { continue; }
          if (evE > sMin && evS < eMin) {
            if (p1 == null) { p1 = pi2; }
            p2 = pi2;
          }
        }
        if (p1 == null) { stripOnly.push(evb); return; }
        var rs = null, span2 = 0;
        for (var rr = p1 - 1; rr <= p2 - 1; rr++) {
          if (!taken[rr + '_' + wd2]) {
            if (rs == null) { rs = rr; }
            span2++;
          } else if (rs != null) { break; }
        }
        if (rs == null) { stripOnly.push(evb); return; }   // 被课程或先排入的日程占满 → 事件条兜底
        for (var rk = rs; rk < rs + span2; rk++) { taken[rk + '_' + wd2] = true; }
        evPlacements.push({ ev: evb, wd: wd2, row: rs, span: span2 });
      })(weekEvents[wj]);
    }
    var evRow = (mini ? visibleWeekEvents : stripOnly.length) ? 1 : 0;

    var table = el('<div class="week-table' + (mini ? ' mini-table' : '') + '"></div>');
    /**
     * 周表排版第一原则：**让一整个星期尽量同时看得见**。
     * 所以行高不是写死的，而是"拿可用高度 ÷ 节数"算出来的：
     *   · 先按容器高度算出理想行高，再夹在合理区间（40–78px，窄栏 34–64px）；
     *   · 行高偏小时自动进入紧凑模式（课块只留课名、时间列只留节次号），
     *     而不是把内容挤成一团；
     *   · 连最小行高都放不下时才允许滚动（总比字糊成一团强）。
     */
    var rowH = 0;
    if (mini) {
      /**
       * 缩略图的三条硬规矩：**周一到周五铺满一屏、不横滑、行高不许被撑大**。
       *   · 列：5 列平分卡片宽度（时间列 16px），永远不需要左右滑动；
       *   · 行：按卡片可用高度算，夹在 9–20px，绝不 1fr 撑满 ——
       *     缩略图就该是缩略图，不是把一节课拉成一块大色砖；
       *   · 表头：上面一行写「一…五」，下面一行写日期，很窄也看得懂。
       */
      var mHeadH = evRow ? 38 : 24;                 // 表头（+事件行）的估算高度
      var mGaps = Math.max(0, rows - 1 + (evRow ? 1 : 0)) * 2;
      var mRowH = 14;                               // 没有可用高度信息时的兜底
      if (opts.fitH) {
        mRowH = Math.floor((opts.fitH - mHeadH - mGaps) / rows);
      }
      mRowH = Math.max(6, Math.min(20, mRowH));
      /**
       * 列下限给 0：极窄的直板机（320px 逻辑宽）下卡片内容区只有 ~88px，
       * 5 列各留 16px 下限就装不下，第五列会被卡片裁掉（正是"周一~周五看不全"）。
       * 让列自己缩到刚好放下，日期数字只是排得紧一点，不会被裁。
       */
      table.style.gridTemplateColumns = '16px repeat(' + dayNums.length + ', minmax(0, 1fr))';
      table.style.gridTemplateRows = 'auto ' + (evRow ? 'auto ' : '')
        + 'repeat(' + rows + ', ' + mRowH + 'px)';
      table.style.setProperty('--mg-row', mRowH + 'px');
      // 行高太小时左边「第几节」的数字会糊在一起，索性只留色块
      if (mRowH < 9) { table.classList.add('mg-thin'); }
    } else {
      var minRow = narrow ? 34 : 40;
      var maxRow = narrow ? 72 : 92;
      rowH = maxRow;
      if (opts.fitH) {
        // 表头 ~34px（紧凑时 ~28）、事件行 ~24px、行间 2px
        var headH = 34, evH = evRow ? 24 : 0;
        var usable = opts.fitH - headH - evH - (rows - 1 + (evRow ? 1 : 0)) * 2;
        rowH = Math.floor(usable / rows);
        rowH = Math.max(minRow, Math.min(maxRow, rowH));
      }
      if (narrow) { table.classList.add('rail-table'); }
      /**
       * 移动端（≤640px）与本周概览展开态（narrow）：每列保留 56px 下限并支持横向滑动，
       * 避免 7 列被压成 ~38px 单字竖排；宽屏桌面继续 1fr 铺满。
       */
      var mobileCols = typeof document !== 'undefined' && document.documentElement
        && document.documentElement.clientWidth <= 640;
      var timeW = narrow ? 34 : (mobileCols ? 36 : 38);
      var colMin = 0;
      if (narrow || mobileCols) {
        var boxW = (opts.fitW && opts.fitW > 180)
          ? opts.fitW
          : ((typeof document !== 'undefined' && document.documentElement ? document.documentElement.clientWidth : 375) - (narrow ? 56 : 40));
        colMin = Math.max(42, Math.floor((boxW - timeW - 10) / 5));
        table.style.minWidth = (timeW + dayNums.length * colMin + dayNums.length * 2) + 'px';
      }
      table.style.gridTemplateColumns = timeW + 'px repeat(' + dayNums.length + ', minmax(' + colMin + 'px, 1fr))';
      table.style.gridTemplateRows = 'auto ' + (evRow ? 'auto ' : '') + 'repeat(' + rows + ', ' + rowH + 'px)';
      table.style.setProperty('--wt-row', rowH + 'px');
      // 优先级：行高 < 48px 进入紧凑模式（wt-dense 保留单字星期，wt-tight 折叠节次+开始时间避免溢出）
      if (rowH < 48) { table.classList.add('wt-dense'); table.classList.add('wt-tight'); }
    }

    // 表头：左上角显示月份，其余列是「周X + 日期」（紧凑/移动模式用单字「一…日」保持可见不裁切）
    var shortWd = mini || (!mini && (rowH < 48 || narrow || (typeof document !== 'undefined' && document.documentElement && document.documentElement.clientWidth <= 640)));
    table.appendChild(el('<div class="' + (mini ? 'mg-corner' : 'wt-corner') + '" style="grid-row:1;grid-column:1">'
      + (monday.getMonth() + 1) + ' 月</div>'));
    for (var ci0 = 0; ci0 < dayNums.length; ci0++) {
      var dh = dayNums[ci0];
      var dDate = U.addDays(monday, dh - 1);
      /**
       * picked = 当前正在看的那天（cursorDate）。只有「本周概览」的两种形态会标，
       * 周表页保持原样（那边的"今天"高亮逻辑不动）。日期栏的滑块就吸在 picked 上。
       */
      var picked = (mini || opts.clickDays) && U.sameDay(dDate, cursorDate) ? ' picked' : '';
      var head = el('<div class="' + (mini ? 'mg-day' : 'wt-day') + (U.sameDay(dDate, today) ? ' today' : '')
        + picked
        + '" data-date="' + U.dateKey(dDate) + '" style="grid-row:1;grid-column:' + (ci0 + 2) + '">'
        + '<span class="w">' + (shortWd ? U.WEEKDAY_NAMES[dh].replace('周', '') : U.WEEKDAY_NAMES[dh]) + '</span>'
        + '<span class="n">' + dDate.getDate() + '</span></div>');
      /**
       * 只有「本周概览」聚焦放大后的整张周表才受理点日期切换。
       * 缩略图（折叠态）现在**不响应点击日期** —— 卡片本来就小，
       * 手指一碰就换掉"今天"太容易误触；想看别的日子先把卡片点开放大。
       */
      if (opts.clickDays) {
        (function (dd) {
          head.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var prevMs = cursorDate ? cursorDate.getTime() : 0;
            cursorDate = dd;
            var dir = prevMs ? (dd.getTime() > prevMs ? 1 : (dd.getTime() < prevMs ? -1 : 0)) : 0;
            AR.Bridge.haptic('medium', head);   // 切换日期：震动 + 有方向的过渡
            renderToday();
            playTodaySwitch(dir);
          });
        })(dDate);
      }
      table.appendChild(head);
    }

    // 事件行（第 2 行）：非缩略图升级为跨列连续横条（最多 2 轨 + +N 弹窗）
    if (evRow) {
      table.appendChild(el('<div class="' + (mini ? 'mg-evlabel' : 'wt-evlabel')
        + '" style="grid-row:2;grid-column:1">' + (mini ? '事' : '事件') + '</div>'));
      var weekFirstK = U.dateKey(U.addDays(monday, dayNums[0] - 1));
      var weekLastK = U.dateKey(U.addDays(monday, dayNums[dayNums.length - 1] - 1));
      if (mini) {
        for (var ei = 0; ei < dayNums.length; ei++) {
          var ed = dayNums[ei];
          var edK = U.dateKey(U.addDays(monday, ed - 1));
          var cellBox = el('<div class="mg-evcell" style="grid-row:2;grid-column:' + (ei + 2) + '"></div>');
          var mine = [];
          for (var we = 0; we < weekEvents.length; we++) {
            var weS = weekEvents[we].date || '';
            var weE = (weekEvents[we].endDate && weekEvents[we].endDate > weS) ? weekEvents[we].endDate : weS;
            if (weS && weS <= edK && weE >= edK) { mine.push(weekEvents[we]); }
          }
          mine.sort(function (a, b) { return (b.star ? 1 : 0) - (a.star ? 1 : 0); });
          for (var mi = 0; mi < Math.min(mine.length, 2); mi++) {
            (function (ev) {
              var t = AR.Store.eventType(ev.type);
              var tc = AR.Util.cssColor(t.hex);
              var chip = el('<button class="ev-chip mini' + (ev.star ? ' star' : '') + '" type="button"'
                + ' style="background:' + tc + ';border-color:' + (ev.star ? 'var(--star)' : tc) + '" title="'
                + U.escapeHtml((ev.star ? '★ ' : '') + t.label + ' · ' + ev.title) + '">'
                + '<span class="mark">' + (ev.star ? '★' : t.mark) + '</span></button>');
              chip.addEventListener('click', function (ev2) { ev2.stopPropagation(); openEventModal(ev); });
              cellBox.appendChild(chip);
            })(mine[mi]);
          }
          if (mine.length > 2) { cellBox.appendChild(el('<span class="ev-more">+' + (mine.length - 2) + '</span>')); }
          table.appendChild(cellBox);
        }
      } else {
        var stripWrap = el('<div class="wt-evstrip" style="grid-row:2;grid-column:2 / span ' + dayNums.length
          + ';grid-template-columns:repeat(' + dayNums.length + ', minmax(0, 1fr))"></div>');
        var segs = [];
        for (var si0 = 0; si0 < stripOnly.length; si0++) {
          var sev = stripOnly[si0];
          var sK = sev.date || '';
          var eK = (sev.endDate && sev.endDate > sK) ? sev.endDate : sK;
          if (!sK || sK > weekLastK || eK < weekFirstK) { continue; }
          var visS = sK < weekFirstK ? weekFirstK : sK;
          var visE = eK > weekLastK ? weekLastK : eK;
          var cs = Math.max(0, Math.round((U.parseDateKey(visS) - U.parseDateKey(weekFirstK)) / 86400000));
          var ce = Math.min(dayNums.length - 1, Math.round((U.parseDateKey(visE) - U.parseDateKey(weekFirstK)) / 86400000));
          segs.push({ ev: sev, c0: cs, c1: ce, span: ce - cs + 1, contL: sK < weekFirstK, contR: eK > weekLastK });
        }
        segs.sort(function (a, b) {
          if (!!a.ev.star !== !!b.ev.star) { return a.ev.star ? -1 : 1; }
          if (b.span !== a.span) { return b.span - a.span; }
          if (a.c0 !== b.c0) { return a.c0 - b.c0; }
          return String(a.ev.title || '').localeCompare(String(b.ev.title || ''));
        });
        var MAX_TRACKS = 2;
        var trackOcc = [[], []];
        var overflowByCol = [];
        var allByCol = [];
        for (var oi = 0; oi < dayNums.length; oi++) { overflowByCol.push([]); allByCol.push([]); }
        for (var sgi = 0; sgi < segs.length; sgi++) {
          var seg = segs[sgi];
          for (var ac = seg.c0; ac <= seg.c1; ac++) { allByCol[ac].push(seg.ev); }
          var placedTr = -1;
          for (var tr = 0; tr < MAX_TRACKS; tr++) {
            var busy = false;
            for (var cc = seg.c0; cc <= seg.c1; cc++) { if (trackOcc[tr][cc]) { busy = true; break; } }
            if (!busy) {
              placedTr = tr;
              for (var cc2 = seg.c0; cc2 <= seg.c1; cc2++) { trackOcc[tr][cc2] = true; }
              break;
            }
          }
          if (placedTr >= 0) {
            (function (sg, trackIdx) {
              var ev = sg.ev;
              var t = AR.Store.eventType(ev.type);
              var tc = AR.Util.cssColor(t.hex);
              var rangeTip = ev.endDate && ev.endDate > ev.date ? (' · ' + ev.date + '–' + ev.endDate) : '';
              var bar = el('<button class="ev-chip ev-span' + (ev.star ? ' star' : '')
                + (sg.contL ? ' cont-l' : '') + (sg.contR ? ' cont-r' : '') + '" type="button"'
                + ' data-fk="' + U.escapeHtml('wk-ev-' + String(ev.id || ev.title || '')) + '"'
                + ' style="grid-column:' + (sg.c0 + 1) + ' / span ' + sg.span + ';grid-row:' + (trackIdx + 1)
                + ';background:' + tc + ';border-color:' + (ev.star ? 'var(--star)' : tc) + '" title="'
                + U.escapeHtml((ev.star ? '★ ' : '') + t.label + ' · ' + ev.title + rangeTip) + '">'
                + '<span class="mark">' + (ev.star ? '★' : t.mark) + '</span>'
                + '<span class="txt">' + U.escapeHtml(ev.title) + '</span>'
                + '</button>');
              bar.addEventListener('click', function (ev2) {
                ev2.stopPropagation();
                if (bar.__lpFired) { bar.__lpFired = false; return; }
                openEventModal(ev);
              });
              bar.addEventListener('pointerdown', function (ev2) { ev2.stopPropagation(); });
              bindAgendaLongPress(bar, ev);
              stripWrap.appendChild(bar);
            })(seg, placedTr);
          } else {
            for (var oc = seg.c0; oc <= seg.c1; oc++) { overflowByCol[oc].push(seg.ev); }
          }
        }
        for (var cIdx = 0; cIdx < dayNums.length; cIdx++) {
          if (overflowByCol[cIdx].length > 0) {
            (function (ci, evList) {
              var dayObj = U.addDays(monday, dayNums[ci] - 1);
              var moreBtn = el('<button class="ev-more ev-more-btn" type="button" style="grid-column:' + (ci + 1)
                + ';grid-row:' + (MAX_TRACKS + 1) + '">+' + overflowByCol[ci].length + '</button>');
              moreBtn.addEventListener('click', function (ev2) {
                ev2.stopPropagation();
                var listBody = el('<div class="export-list"></div>');
                for (var li = 0; li < evList.length; li++) {
                  (function (it) {
                    var tp = AR.Store.eventType(it.type);
                    var sub = (it.date || '') + (it.endDate && it.endDate > it.date ? (' – ' + it.endDate) : '')
                      + (it.start ? (' · ' + it.start) : '');
                    var r = el('<button class="export-row" type="button">'
                      + '<span class="er-name">' + (it.star ? '★ ' : '') + U.escapeHtml(it.title || '未命名') + '</span>'
                      + '<span class="er-meta">' + U.escapeHtml(tp.label + (sub ? (' · ' + sub) : '')) + '</span></button>');
                    r.addEventListener('click', function () { openAgendaActions(it); });
                    listBody.appendChild(r);
                  })(evList[li]);
                }
                openModal({
                  title: (dayObj.getMonth() + 1) + ' 月 ' + dayObj.getDate() + ' 日 · 顶部日程',
                  sub: '共 ' + evList.length + ' 项',
                  body: listBody
                });
              });
              stripWrap.appendChild(moreBtn);
            })(cIdx, allByCol[cIdx]);
          }
        }
        table.appendChild(stripWrap);
      }
    }

    // 占用表：被跨行课程块盖住的格子不再单独画；同格/跨节重叠课汇总到 +N 标记里
    var occupied = {};
    var renderedIdx = {};
    for (var r0 = 0; r0 < rows; r0++) {
      for (var c0 = 1; c0 <= 7; c0++) { occupied[r0 + '_' + c0] = false; }
    }

    for (var row = 0; row < rows; row++) {
      var pIdx = row + 1;
      var per = byIndex[pIdx];
      table.appendChild(el('<div class="' + (mini ? 'mg-time' : 'wt-time') + '" style="grid-row:' + (row + 2 + evRow) + ';grid-column:1">'
        + (mini ? '<span class="p">' + pIdx + '</span>'
                // v0.2.0：最左边直接显示「几点到几点」，节次号缩成一个小角标；wt-tight 下保留节次 + 开始时间
                : '<span class="p">' + pIdx + '</span>'
                  + '<span class="t t-start">' + (per ? U.escapeHtml(per.start || '—') : '—') + '</span>'
                  + '<span class="range-line"></span>'
                  + '<span class="t t-end">' + (per ? U.escapeHtml(per.end || '—') : '—') + '</span>')
        + '</div>'));

      for (var ci = 0; ci < dayNums.length; ci++) {
        var day = dayNums[ci];
        var col = ci + 2;
        if (occupied[row + '_' + day]) { continue; }
        var list = dayItems[day - 1];
        var hit = null, hitIdx = -1;
        for (var k = 0; k < list.length; k++) {
          if (renderedIdx[day + '_' + k]) { continue; }
          if (itemStartPeriod(list[k]) === pIdx) { hit = list[k]; hitIdx = k; break; }
        }
        if (!hit) {
          var emptyCell = el('<div class="' + (mini ? 'mg-empty' : 'wt-empty') + '" style="grid-row:'
            + (row + 2 + evRow) + ';grid-column:' + col + '"></div>');
          // 长按空白格子 = 在这个时间段快速新增（课程 / 考试讲座 / 把某天的课调过来）
          if (!mini) { bindEmptyCellLongPress(emptyCell, day, pIdx, U.addDays(monday, day - 1)); }
          table.appendChild(emptyCell);
          continue;
        }
        renderedIdx[day + '_' + hitIdx] = true;
        var hitStart = itemStartPeriod(hit), hitEnd = itemEndPeriod(hit);
        var group = [hit];
        for (var k2 = 0; k2 < list.length; k2++) {
          if (renderedIdx[day + '_' + k2]) { continue; }
          var os = itemStartPeriod(list[k2]), oe = itemEndPeriod(list[k2]);
          if (os <= hitEnd && oe >= hitStart) {
            renderedIdx[day + '_' + k2] = true;
            group.push(list[k2]);
          }
        }
        var extraCount = group.length - 1;
        var span = Math.max(1, hitEnd - hitStart + 1);
        if (row + span > rows) { span = rows - row; }
        for (var s2 = 0; s2 < span; s2++) { occupied[(row + s2) + '_' + day] = true; }
        var block;
        var wkFk = U.escapeHtml('wk-' + String(hit.blockId || (day + '-' + hitStart)));
        if (mini) {
          block = el('<div class="mg-block" data-fk="' + wkFk + '" style="grid-row:' + (row + 2 + evRow) + ' / span ' + span
            + ';grid-column:' + col + ';background:' + AR.Util.cssColor(hit.color) + '"></div>');
        } else {
          // 用 background-color（不是 background 简写）：CSS 里那层淡淡的渐变才不会被清掉；
          // 同时按颜色亮度决定白字还是深色字
          block = el('<div class="wt-block ' + contrastClass(hit.color) + '" data-fk="' + wkFk + '" style="position:relative;grid-row:' + (row + 2 + evRow) + ' / span ' + span
            + ';grid-column:' + col + ';background-color:' + AR.Util.cssColor(hit.color) + '">'
            + '<span class="n">' + U.escapeHtml(itemTitle(hit)) + '</span>'
            + (hit.location ? '<span class="l">' + U.escapeHtml(hit.location.raw) + '</span>' : '')
            + (hit.teachers.length ? '<span class="k">' + U.escapeHtml(hit.teachers.map(function (t) { return t.name; }).join('、')) + '</span>' : '')
            + (extraCount > 0 ? '<span class="wt-more-badge" title="此时段还有 ' + extraCount + ' 门重叠课程">+' + extraCount + '</span>' : '')
            + '</div>');
        }
        (function (item, grp) {
          block.addEventListener('click', function (ev) {
            if (mini) { ev.stopPropagation(); setExpanded('week'); return; }
            if (grp.length > 1) {
              ev.stopPropagation();
              openOverlapCoursesModal(grp, opts);
              return;
            }
            /**
             * 两种入口分工明确：
             *   · 周表页（默认）：点课程块 = 详细编辑器，星期 / 单双周 / 老师 / 地点都能改；
             *   · 本周概览展开态（detailOnly）：只看课程详情，不带任何编辑按钮。
             */
            if (opts.detailOnly) {
              ev.stopPropagation();
              openCourseModal(item, { readOnly: true });
              return;
            }
            openBlockEditor(item);
          });
        })(hit, group);
        table.appendChild(block);
      }
    }

    // v0.4.0：有时间的日程块 —— 按预排结果画在「对应的时间」格子上。
    // 星标金描边；点击进统一编辑表单。缩略图不画（格子太小，事件条兜着）。
    if (!mini) {
      for (var ebi = 0; ebi < evPlacements.length; ebi++) {
        (function (pl) {
          var evb = pl.ev;
          var t2 = AR.Store.eventType(evb.type);
          var block2 = el('<div class="wt-block wt-evblock ' + contrastClass(t2.hex)
            + (evb.star ? ' star' : '') + '" style="grid-row:' + (pl.row + 2 + evRow) + ' / span ' + pl.span
            + ';grid-column:' + (dayNums.indexOf(pl.wd) + 2) + ';background-color:' + AR.Util.cssColor(t2.hex) + '">'
            + '<span class="n">' + (evb.star ? '★ ' : '') + U.escapeHtml(evb.title || '未命名') + '</span>'
            + (evb.place ? '<span class="l">' + U.escapeHtml(evb.place) + '</span>' : '')
            + '</div>');
          block2.addEventListener('click', function (ev3) {
            ev3.stopPropagation();
            if (block2.__lpFired) { block2.__lpFired = false; return; }
            openAgendaActions(evb);
          });
          block2.addEventListener('pointerdown', function (ev3) { ev3.stopPropagation(); });
          bindAgendaLongPress(block2, evb);
          table.appendChild(block2);
        })(evPlacements[ebi]);
      }
    }
    table.__total = weekTotal;
    table.__rows = rows;
    table.__weekend = weekendTotal;   // 缩略图只画周一到周五，周末的节数给底部提示用
    return table;
  }

  /** 周表同格重叠课程选择器：点 +N 课程块可查看并选择任意一门重叠课 */
  function openOverlapCoursesModal(items, opts) {
    opts = opts || {};
    var body = el('<div class="export-list"></div>');
    for (var i = 0; i < items.length; i++) {
      (function (it) {
        var meta = [];
        if (it.periodLabel) { meta.push(it.periodLabel); }
        meta.push(fmtRange(it));
        if (it.location && it.location.raw) { meta.push(it.location.raw); }
        if (it.teachers && it.teachers.length) {
          meta.push(it.teachers.map(function (t) { return t.name; }).join('、'));
        }
        var row = el('<button class="export-row" type="button">'
          + '<span class="er-name" style="display:flex;align-items:center;gap:8px">'
          + '<span style="width:9px;height:9px;border-radius:50%;flex:0 0 auto;background:'
          + U.escapeHtml(AR.Util.cssColor(it.color)) + '"></span>'
          + U.escapeHtml(itemTitle(it) || '未命名课程') + '</span>'
          + '<span class="er-meta">' + U.escapeHtml(meta.join(' · ')) + '</span></button>');
        row.addEventListener('click', function () {
          AR.Bridge.haptic('light', row);
          if (opts.detailOnly) { openCourseModal(it, { readOnly: true }); }
          else { openBlockEditor(it); }
        });
        body.appendChild(row);
      })(items[i]);
    }
    var first = items[0];
    var sub = first && first.date
      ? (U.WEEKDAY_NAMES[U.weekdayOf(first.date)] + ' · 共 ' + items.length + ' 门课重叠')
      : ('共 ' + items.length + ' 门课重叠');
    openModal({ title: '重叠课程', sub: sub, body: body });
  }

  /** 周表页：把整周表格塞进面板，行多时在面板内部滚动 */
  function renderWeekTable(sem) {
    var wrap = $('weekGridWrap');
    wrap.innerHTML = '';
    // 把可用高度交给 weekTableNode，让它按"一屏放下整周"来算行高
    var avail = Math.max(0, wrap.clientHeight - 4);
    var availW = Math.max(0, wrap.clientWidth - 4);
    var node = weekTableNode(sem, weekCursor, { fitH: avail, fitW: availW });
    wrap.appendChild(node);
    if (!wrap.__wtStuckBound) {
      wrap.__wtStuckBound = true;
      wrap.addEventListener('scroll', function () {
        wrap.classList.toggle('wt-stuck', wrap.scrollLeft > 1);
      }, { passive: true });
    }
    wrap.classList.toggle('wt-stuck', wrap.scrollLeft > 1);
    /**
     * 二次校准：第一次按估算的表头高度算行高，插进 DOM 后如果还差几个像素，
     * 就按实际溢出量把行高压下去（不低于下限），保证"一屏放下整周"。
     */
    (function refit() {
      var over = wrap.scrollHeight - wrap.clientHeight;
      if (over <= 0) { return; }
      var rows = node.__rows || 0;
      if (!rows) { return; }
      var cur = parseFloat(getComputedStyle(node).getPropertyValue('--wt-row')) || 0;
      if (!cur) { return; }
      var next = Math.max(36, Math.floor(cur - Math.ceil(over / rows) - 1));
      if (next >= cur) { return; }
      node.style.setProperty('--wt-row', next + 'px');
      node.style.gridTemplateRows = node.style.gridTemplateRows.replace(/repeat\((\d+), \d+px\)/,
        'repeat($1, ' + next + 'px)');
      if (next < 48) {
        node.classList.add('wt-dense');
        node.classList.add('wt-tight');
        var wds = node.querySelectorAll('.wt-day .w');
        for (var wi2 = 0; wi2 < wds.length; wi2++) {
          wds[wi2].textContent = String(wds[wi2].textContent || '').replace('周', '');
        }
      }
    })();
    if (!node.__total) {
      var hasAnyCourse = (S.courses || []).some(function (c) {
        return c && !c.deletedAt && (!sem || !c.semesterId || c.semesterId === sem.id);
      });
      if (!hasAnyCourse) {
        var empW = el('<div class="empty" style="padding:18px"><div class="t">还没有导入课表</div>'
          + '<div class="muted">导入已有课表，或手动添加第一节课</div>'
          + '<div class="row gap" style="justify-content:center;margin-top:10px">'
          + '<button class="btn primary" type="button" data-act="go-import">导入课表</button>'
          + '<button class="btn" type="button" data-act="go-manual">手动添加</button></div></div>');
        empW.querySelector('[data-act="go-import"]').addEventListener('click', function () { AR.Bridge.haptic('light', empW); show('import'); });
        empW.querySelector('[data-act="go-manual"]').addEventListener('click', function () { AR.Bridge.haptic('light', empW); openQuickAdd(U.weekdayOf(new Date()), 1, new Date()); });
        wrap.appendChild(empW);
      } else {
        wrap.appendChild(el('<div class="empty" style="padding:18px"><div class="t">这一周没有安排</div>'
          + '<div class="muted">用上面的周次条切换到别的周看看</div></div>'));
      }
    }
    fadeInList(wrap, '.wt-block');
  }

  /* ── 周表长按空白格：快速新增 / 调休 ─────────────────────── */

  /**
   * 单节课「调到另一天」（调课 / 借课）。
   *
   * 与上面按天整体的 openDayShift 同一套数据语义，只是作用到**一节课**：
   *   mode='move' → 来源日写 cancel（原日不再上），目标日写 move（newDate = 目标日）
   *   mode='copy' → 目标日写一条 makeup（两边都上）
   * 全都是"单次改动"覆盖记录，**不动课程模板** —— 所以下周照旧，
   * 周表 / 今日页 / 冲突检测 / 导出配置 / 跨设备合并全都自动跟上。
   *
   * 关键边界（都是踩过的坑）：
   *   · 来源日期取 item.date（这一天**实际生效**的日期），不是用模板星期推算的
   *     —— 否则给已经搬过的课再调一次，会凭空多出一条挂在旧日期的幽灵记录；
   *   · 节次 / 时间沿用"当天生效值"（item.* 已是覆盖后的结果）；
   *   · 目标日若已存在同一 block 的覆盖，就地改写它，不叠加第二条。
   *
   * @param item  dayItems/周表里的条目（含 block / course / override / date / start / end）
   * @param targetDate 目标日期（Date）
   * @param mode 'move' | 'copy'
   * @returns {ok:boolean, message?:string, sourceKey?:string, targetKey?:string}
   */
  /** 软删目标日同 block 已有的 cancel 记录（防调课/调休把课搬回原模板日或曾停课日时被 cancel 吞掉） */
  function clearTargetCancel(blockId, dateKeyStr, excludeId) {
    if (!blockId || !dateKeyStr || !AR.Store.overridesOfBlock) { return; }
    var ovs = AR.Store.overridesOfBlock(blockId) || [];
    for (var i = 0; i < ovs.length; i++) {
      var o = ovs[i];
      if (!o || o.deletedAt || (excludeId && o.id === excludeId)) { continue; }
      if (o.date === dateKeyStr && o.type === 'cancel') {
        if (AR.Store.removeOverride) { AR.Store.removeOverride(o.id); }
        else { AR.Store.softDelete('overrides', o); }
      }
    }
  }

  function itemTitle(it) {
    return (it && (it.displayName || (it.course && it.course.name))) || '';
  }

  function applyCourseShift(item, targetDate, mode, targetSpec) {
    if (!item || !item.date || !targetDate) { return { ok: false, message: '参数不完整' }; }
    var courseId = item.courseId || (item.course && item.course.id) || (item.block && item.block.courseId);
    var sourceKey = U.dateKey(item.date);
    var targetKey = U.dateKey(targetDate);
    var block = item.block || {};
    var curPs = (item.override && item.override.newPeriodStart) || block.periodStart || 1;
    var curPe = (item.override && item.override.newPeriodEnd) || block.periodEnd || curPs;
    var curSt = item.start || block.startTime || '';
    var curEn = item.end || block.endTime || '';

    var spec = targetSpec || {};
    var ps = Number(spec.periodStart) || curPs;
    var pe = Math.max(ps, Number(spec.periodEnd) || curPe);
    var st = spec.startTime != null ? String(spec.startTime).trim() : curSt;
    var en = spec.endTime != null ? String(spec.endTime).trim() : curEn;
    if (st && en && st >= en) { return { ok: false, message: '结束时间要晚于开始时间' }; }
    if (sourceKey === targetKey) {
      if (mode === 'copy') { return { ok: false, message: '同一天只能「移动过去」改时间，复制请选其他日期' }; }
      if (ps === curPs && pe === curPe && st === curSt && en === curEn) {
        return { ok: false, message: '目标日期与时间与当前完全一致' };
      }
    }

    var saveSt = st, saveEn = en;
    var semCur = AR.Store.currentSemester ? AR.Store.currentSemester() : null;
    var pListCur = (AR.Store.periodsOf && semCur) ? AR.Store.periodsOf(semCur.id) : [];
    var defS = '', defE = '';
    for (var pi0 = 0; pi0 < pListCur.length; pi0++) {
      if (pListCur[pi0].index === ps) { defS = pListCur[pi0].start || ''; }
      if (pListCur[pi0].index === pe) { defE = pListCur[pi0].end || ''; }
    }
    if (defS && saveSt === defS) { saveSt = ''; }
    if (defE && saveEn === defE) { saveEn = ''; }

    var res = AR.CourseEdit.shiftSession({
      courseId: courseId,
      blockId: item.blockId || block.id || '',
      dateKey: sourceKey,
      overrideId: (item.override && item.override.id) || '',
      kind: item.kind
    }, targetKey, mode, {
      periodStart: ps, periodEnd: pe, startTime: saveSt, endTime: saveEn
    });
    if (!res || !res.ok) { return res || { ok: false, message: '调课失败' }; }
    if (currentView === 'week') { renderWeek(); }
    return { ok: true, sourceKey: sourceKey, targetKey: targetKey, opId: res.opId || '' };
  }

  /**
   * 调课弹窗（v0.4.1a / 0.5.9 精确时间增强）：
   *   · 紧凑周表网格点选：支持同日换节次、跨周选格，点击起始节自动按原连堂节数高亮整段；
   *   · 下方双向联动微调栏：可精确选择任意目标日期、开始/结束节次、以及自定义 HH:MM 起止时间；
   *   · 精准时段撞课提示（区分同日撞课与同日不冲突课程）。
   */
  function openCourseShiftModal(item, opts) {
    opts = opts || {};
    if (!item || !item.block) { toast('这节课的信息不完整'); return; }
    var sem = AR.Store.currentSemester();
    if (!sem) { toast('还没有学期'); return; }
    var periods = AR.Store.periodsOf(sem.id);
    var maxPeriod = periods.length ? periods[periods.length - 1].index : 12;
    var sourceKey = U.dateKey(item.date);
    var sourceWeek = AR.Schedule.weekNumber ? AR.Schedule.weekNumber(item.date, sem) : 1;
    var origPs = (item.override && item.override.newPeriodStart) || item.block.periodStart || 1;
    var origPe = (item.override && item.override.newPeriodEnd) || item.block.periodEnd || origPs;
    var origSpan = Math.max(1, origPe - origPs + 1);
    var origSt = item.start || item.block.startTime || '';
    var origEn = item.end || item.block.endTime || '';

    function periodByIdx(idx) {
      for (var i = 0; i < periods.length; i++) { if (periods[i].index === idx) { return periods[i]; } }
      return null;
    }
    function timeForRange(ps, pe) {
      var p1 = periodByIdx(ps), p2 = periodByIdx(pe);
      return {
        start: (p1 && p1.start) || origSt || '',
        end: (p2 && p2.end) || origEn || ''
      };
    }

    var wrap = el('<div class="cm-shift"></div>');

    // ── 顶部：来源信息 ──
    wrap.appendChild(el('<div class="cm-shift-src">'
      + '要搬的是：<b>' + U.escapeHtml(itemTitle(item)) + '</b> · '
      + U.WEEKDAY_NAMES[U.weekdayOf(item.date)] + ' '
      + (item.date.getMonth() + 1) + '/' + item.date.getDate()
      + ' · ' + U.escapeHtml(item.periodLabel || ('第 ' + origPs + (origPe > origPs ? '–' + origPe : '') + ' 节'))
      + (origSt && origEn ? (' (' + U.escapeHtml(origSt) + '–' + U.escapeHtml(origEn) + ')') : '') + '</div>'));

    // ── 周切换 ──
    var navRow = el('<div class="cm-shift-nav">'
      + '<button class="chip-btn" type="button" id="csPrev">◀ 上一周</button>'
      + '<span class="cm-shift-week" id="csWeekLabel">—</span>'
      + '<button class="chip-btn" type="button" id="csNext">下一周 ▶</button>'
      + '<button class="chip-btn" type="button" id="csBack">回到本周</button></div>');
    wrap.appendChild(navRow);

    var gridWrap = el('<div class="cm-shift-grid" id="csGrid"></div>');
    wrap.appendChild(gridWrap);

    // ── 精确时间微调栏（与上方网格双向联动） ──
    var pOptsHtml = periods.map(function (pd) {
      return '<option value="' + pd.index + '">第 ' + pd.index + ' 节 (' + U.escapeHtml(pd.start || '') + '–' + U.escapeHtml(pd.end || '') + ')</option>';
    }).join('');
    var fineBar = el('<div class="cm-shift-fine">'
      + '<div class="cm-shift-fine-row">'
      + '  <label class="cm-shift-f"><span>目标日期</span><input class="input" type="date" id="csDate"></label>'
      + '  <label class="cm-shift-f"><span>开始节次</span><select class="input" id="csPStart">' + pOptsHtml + '</select></label>'
      + '  <label class="cm-shift-f"><span>结束节次</span><select class="input" id="csPEnd">' + pOptsHtml + '</select></label>'
      + '</div>'
      + '<div class="cm-shift-fine-row cm-shift-fine-time">'
      + '  <label class="cm-shift-f"><span>精确开始（可选）</span><input class="input" type="time" id="csTStart"></label>'
      + '  <label class="cm-shift-f"><span>精确结束（可选）</span><input class="input" type="time" id="csTEnd"></label>'
      + '</div></div>');
    wrap.appendChild(fineBar);

    var previewBox = el('<div class="ds-preview" id="csPreview"></div>');
    wrap.appendChild(previewBox);

    var baseWeek = sourceWeek;
    var dayStride = 7;
    var target = {
      date: new Date(item.date.getTime()),
      periodStart: origPs,
      periodEnd: origPe,
      startTime: origSt,
      endTime: origEn,
      dirty: false
    };

    var dateIn = fineBar.querySelector('#csDate');
    var psIn = fineBar.querySelector('#csPStart');
    var peIn = fineBar.querySelector('#csPEnd');
    var tsIn = fineBar.querySelector('#csTStart');
    var teIn = fineBar.querySelector('#csTEnd');

    function syncFineControls() {
      dateIn.value = U.dateKey(target.date);
      psIn.value = String(target.periodStart);
      peIn.value = String(target.periodEnd);
      tsIn.value = target.startTime || '';
      teIn.value = target.endTime || '';
    }

    /** 取某周（第 wi 周）周一的日期 */
    function mondayOfWeek(wi) {
      var start = U.parseDateKey(sem.startDate);
      var firstMonday = U.mondayOf(start);
      return U.addDays(firstMonday, (wi - 1) * 7);
    }

    function itemPeriods(it) {
      var ps = (it.override && it.override.newPeriodStart) || (it.block && it.block.periodStart) || 1;
      var pe = (it.override && it.override.newPeriodEnd) || (it.block && it.block.periodEnd) || ps;
      return { ps: ps, pe: pe };
    }

    function isOverlap(it, ps, pe, st, en) {
      if (st && en && it.start && it.end) {
        return st < it.end && en > it.start;
      }
      var ip = itemPeriods(it);
      return ps <= ip.pe && pe >= ip.ps;
    }

    function paintPreview() {
      var box = wrap.querySelector('#csPreview');
      var tk = U.dateKey(target.date);
      var sameSpot = (tk === sourceKey && target.periodStart === origPs && target.periodEnd === origPe
        && (target.startTime || '') === (origSt || '') && (target.endTime || '') === (origEn || ''));
      if (!target.dirty && sameSpot) {
        box.innerHTML = '<div class="muted">在上方点一格，或直接用下方日期 / 节次 / 时间框精确调整目标时段</div>';
        return;
      }
      var pTxt = '第 ' + target.periodStart + (target.periodEnd > target.periodStart ? '–' + target.periodEnd : '') + ' 节';
      var tTxt = (target.startTime && target.endTime) ? (' · ' + target.startTime + '–' + target.endTime) : '';
      var dstItems = AR.Schedule.dayItems(target.date, sem);
      var html = '<div class="ds-line">'
        + U.WEEKDAY_NAMES[U.weekdayOf(item.date)] + ' ' + (item.date.getMonth() + 1) + '/' + item.date.getDate()
        + '（' + U.escapeHtml(item.periodLabel || '') + '）'
        + ' → <b>' + U.WEEKDAY_NAMES[U.weekdayOf(target.date)] + ' '
        + (target.date.getMonth() + 1) + '/' + target.date.getDate() + '</b>'
        + ' · ' + U.escapeHtml(pTxt + tTxt) + '</div>';
      var others = dstItems.filter(function (i) { return !(tk === sourceKey && i.blockId === item.block.id); });
      var clashes = others.filter(function (i) { return isOverlap(i, target.periodStart, target.periodEnd, target.startTime, target.endTime); });
      if (clashes.length) {
        html += '<div class="ds-warn">⚠ 目标时段撞课：'
          + clashes.map(function (i) { return U.escapeHtml(itemTitle(i)) + (i.start ? ' (' + U.escapeHtml(i.start) + '–' + U.escapeHtml(i.end || '') + ')' : ''); }).join('、')
          + '（仍可继续）</div>';
      } else if (others.length) {
        html += '<div class="muted" style="margin-top:4px">当天另有 ' + others.length + ' 节课，与所选时段不冲突 ✓</div>';
      }
      if (sameSpot) {
        html += '<div class="ds-warn">当前所选日期与时间未发生变化，请调整后再提交</div>';
      } else {
        html += '<div class="muted" style="margin-top:6px">只影响这一次 · 课程本身（每周的排课）不会变</div>';
      }
      box.innerHTML = html;
    }

    function buildGrid() {
      var host = wrap.querySelector('#csGrid');
      var mon = mondayOfWeek(baseWeek);
      var w1 = baseWeek, w4 = baseWeek + 3;
      wrap.querySelector('#csWeekLabel').textContent =
        '第 ' + w1 + ' – ' + w4 + ' 周 · ' + (mon.getMonth() + 1) + '/' + mon.getDate() + ' 起';
      host.innerHTML = '';
      var targetDk = U.dateKey(target.date);
      for (var wk = 0; wk < 4; wk++) {
        var wkMonday = U.addDays(mon, wk * dayStride);
        var dayItemsCache = [];
        for (var dc = 0; dc < 7; dc++) { dayItemsCache.push(AR.Schedule.dayItems(U.addDays(wkMonday, dc), sem)); }

        var band = el('<div class="cm-shift-wk">第 ' + (baseWeek + wk) + ' 周</div>');
        host.appendChild(band);

        var headRow = el('<div class="cm-shift-row cm-shift-head"></div>');
        headRow.appendChild(el('<div class="cm-shift-cell cm-shift-corner"></div>'));
        var dayDates = [];
        for (var d = 0; d < 7; d++) {
          var dd = U.addDays(wkMonday, d);
          dayDates.push(dd);
          headRow.appendChild(el('<div class="cm-shift-cell cm-shift-day' + (U.dateKey(dd) === U.dateKey(new Date()) ? ' today' : '') + '">'
            + '<span class="w">' + U.WEEKDAY_NAMES[d + 1] + '</span>'
            + '<span class="n">' + (dd.getMonth() + 1) + '/' + dd.getDate() + '</span></div>'));
        }
        host.appendChild(headRow);

        for (var p = 0; p < periods.length; p++) {
          var pd = periods[p];
          var row = el('<div class="cm-shift-row"></div>');
          row.appendChild(el('<div class="cm-shift-cell cm-shift-time">'
            + '<span class="p">第' + pd.index + '节</span>'
            + '<span class="t">' + (pd.start || '') + '</span></div>'));
          for (var d2 = 0; d2 < 7; d2++) {
            var day = dayDates[d2];
            var dk2 = U.dateKey(day);
            var items = dayItemsCache[d2] || [];
            var mine = null, others = null;
            for (var ii = 0; ii < items.length; ii++) {
              var it = items[ii];
              if (!it.block) { continue; }
              var ip = itemPeriods(it);
              if (ip.ps <= pd.index && ip.pe >= pd.index) {
                if (it.blockId === item.block.id) { mine = it; }
                else { others = it; }
              }
            }
            var cls = 'cm-shift-cell cm-shift-slot';
            var inner = '';
            if (mine) {
              cls += ' mine';
              inner = '<span class="n">' + U.escapeHtml(itemTitle(item)) + '</span>';
            } else if (others) {
              cls += ' other';
              inner = '<span class="n">' + U.escapeHtml(itemTitle(others)) + '</span>';
            } else {
              cls += ' free';
              inner = '<span class="n">+</span>';
            }
            if (target.dirty && dk2 === targetDk && pd.index >= target.periodStart && pd.index <= target.periodEnd) {
              cls += ' picked';
            }
            var cell = el('<div class="' + cls + '" data-day="' + dk2 + '" data-p="' + pd.index + '">'
              + inner + '</div>');
            if (mine) { cell.style.background = U.colorHex(item.course.colorKey || '#5B8DEF'); cell.classList.add(contrastClass(U.colorHex(item.course.colorKey || '#5B8DEF'))); }
            else if (others) { cell.style.borderColor = U.colorHex(others.course.colorKey || '#5B8DEF'); }
            row.appendChild(cell);
          }
          host.appendChild(row);
        }
      }
    }

    // 网格点击 → 同步日期、按原连堂长度计算起止节次与时间
    gridWrap.addEventListener('click', function (e2) {
      var cell = e2.target && e2.target.closest ? e2.target.closest('.cm-shift-slot') : null;
      if (!cell) { return; }
      var dk = cell.getAttribute('data-day');
      var pi = Number(cell.getAttribute('data-p')) || 1;
      var dt = U.parseDateKey(dk);
      if (!dt) { return; }
      var pe = Math.min(maxPeriod, pi + origSpan - 1);
      var tm = timeForRange(pi, pe);
      target.date = dt;
      target.periodStart = pi;
      target.periodEnd = pe;
      target.startTime = tm.start;
      target.endTime = tm.end;
      target.dirty = true;
      syncFineControls();
      buildGrid();
      paintPreview();
      AR.Bridge.haptic('light', cell);
    });

    // 下方微调栏 → 反向同步网格与预览
    dateIn.addEventListener('change', function () {
      var dt = U.parseDateKey(dateIn.value);
      if (!dt) { return; }
      target.date = dt;
      target.dirty = true;
      if (AR.Schedule.weekNumber) {
        var wk = AR.Schedule.weekNumber(dt, sem);
        if (wk && (wk < baseWeek || wk > baseWeek + 3)) { baseWeek = Math.max(1, wk); }
      }
      buildGrid();
      paintPreview();
    });
    psIn.addEventListener('change', function () {
      var ps = Number(psIn.value) || 1;
      var pe = Math.max(ps, Math.min(maxPeriod, Math.max(target.periodEnd, ps)));
      if (target.periodEnd < ps) { pe = Math.min(maxPeriod, ps + origSpan - 1); }
      var tm = timeForRange(ps, pe);
      target.periodStart = ps;
      target.periodEnd = pe;
      target.startTime = tm.start;
      target.endTime = tm.end;
      target.dirty = true;
      syncFineControls();
      buildGrid();
      paintPreview();
    });
    peIn.addEventListener('change', function () {
      var pe = Number(peIn.value) || target.periodStart;
      var ps = Math.min(target.periodStart, pe);
      var tm = timeForRange(ps, pe);
      target.periodStart = ps;
      target.periodEnd = pe;
      target.startTime = tm.start;
      target.endTime = tm.end;
      target.dirty = true;
      syncFineControls();
      buildGrid();
      paintPreview();
    });
    tsIn.addEventListener('change', function () {
      target.startTime = tsIn.value || '';
      target.dirty = true;
      paintPreview();
    });
    teIn.addEventListener('change', function () {
      target.endTime = teIn.value || '';
      target.dirty = true;
      paintPreview();
    });

    wrap.querySelector('#csPrev').addEventListener('click', function () { if (baseWeek > 1) { baseWeek -= 1; buildGrid(); } });
    wrap.querySelector('#csNext').addEventListener('click', function () { baseWeek += 1; buildGrid(); });
    wrap.querySelector('#csBack').addEventListener('click', function () { baseWeek = sourceWeek; buildGrid(); });

    syncFineControls();
    buildGrid();
    paintPreview();

    function doShift(mode) {
      var r = applyCourseShift(item, target.date, mode, {
        periodStart: target.periodStart,
        periodEnd: target.periodEnd,
        startTime: target.startTime,
        endTime: target.endTime
      });
      if (!r.ok) { toast(r.message || '调课失败'); return 'fail'; }
      if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
      var pTxt = '第 ' + target.periodStart + (target.periodEnd > target.periodStart ? '–' + target.periodEnd : '') + ' 节';
      toast((mode === 'copy' ? '已复制到 ' : '已调到 ')
        + (target.date.getMonth() + 1) + '/' + target.date.getDate() + ' ' + pTxt);
      return 'ok';
    }

    openModal({
      title: '调课 / 借课',
      sub: itemTitle(item) + ' · 只影响这一次',
      body: wrap,
      wide: true,
      actions: [
        { label: '移动过去', kind: 'primary', onClick: function (close) { if (doShift('move') === 'ok') { close(); if (opts.onDone) { opts.onDone('move'); } } } },
        { label: '复制过去', onClick: function (close) { if (doShift('copy') === 'ok') { close(); if (opts.onDone) { opts.onDone('copy'); } } } }
      ]
    });
  }

  /**
   * 调休 / 借课：把来源日期的课整体搬到（或复制到）目标日期。
   *
   * 实现复用既有的"单次改动"覆盖表：
   *   移动 = 给来源日的每一节写一条 move 覆盖（newDate = 目标日）；
   *   复制 = 在目标日写一条 makeup 覆盖（保留来源日的课）。
   * 所以周表、今日页、冲突检测、导出配置全都会自然跟着变，不需要另开一套数据。
   */
  function openDayShift(presetSource) {
    var sem = AR.Store.currentSemester();
    var wrap = el('<div class="ds"></div>');
    var todayKey = U.dateKey(cursorDate || new Date());
    var semStart = (sem && sem.startDate) ? U.parseDateKey(sem.startDate) : null;
    var srcDateObj = presetSource || ((weekCursor && semStart) ? U.mondayOf(semStart) : new Date());
    var srcKey = U.dateKey(srcDateObj);
    var dstDefaultObj = U.addDays(U.parseDateKey(srcKey) || new Date(), 1);

    wrap.appendChild(el('<div class="field"><label class="field-label">来源日期（搬走哪天）</label>'
      + '<input class="input" type="date" id="dsSrc" value="' + srcKey + '"></div>'));
    wrap.appendChild(el('<div class="field"><label class="field-label">目标日期（搬到哪天）</label>'
      + '<input class="input" type="date" id="dsDst" value="' + U.dateKey(dstDefaultObj) + '"></div>'));
    wrap.appendChild(el('<div class="field-label" style="margin-top:6px">方式</div>'));
    var modeWrap = el('<div class="segmented" id="dsMode"></div>');
    var modes = [
      { k: 'move', t: '搬过去（原日不再上课）' },
      { k: 'copy', t: '复制过去（两边都上）' }
    ];
    var mode = 'move';
    for (var i = 0; i < modes.length; i++) {
      (function (mo, idx) {
        var b = el('<button class="seg' + (idx === 0 ? ' active' : '') + '" type="button">' + mo.t + '</button>');
        b.addEventListener('click', function () {
          mode = mo.k;
          var all = modeWrap.querySelectorAll('.seg');
          for (var q = 0; q < all.length; q++) { all[q].classList.toggle('active', all[q] === b); }
          syncSegPill(modeWrap, true);
          preview();
          AR.Bridge.haptic('light', b);
        });
        modeWrap.appendChild(b);
      })(modes[i], i);
    }
    wrap.appendChild(modeWrap);
    var previewBox = el('<div class="ds-preview"></div>');
    wrap.appendChild(previewBox);

    function preview() {
      var s = wrap.querySelector('#dsSrc').value;
      var d = wrap.querySelector('#dsDst').value;
      var sd = U.parseDateKey(s), dd = U.parseDateKey(d);
      if (!sd || !dd) { previewBox.innerHTML = '<span class="muted">选好两个日期</span>'; return; }
      var items = AR.Schedule.dayItems(sd, sem);
      var dstItems = AR.Schedule.dayItems(dd, sem);
      var html = '<div class="ds-line">' + (sd.getMonth() + 1) + '/' + sd.getDate()
        + '（' + U.WEEKDAY_NAMES[U.weekdayOf(sd)] + '）共 <b>' + items.length + '</b> 节课'
        + ' → ' + (dd.getMonth() + 1) + '/' + dd.getDate()
        + '（' + U.WEEKDAY_NAMES[U.weekdayOf(dd)] + '）';
      if (dstItems.length) {
        html += '<span class="ds-warn">目标那天原本有 ' + dstItems.length + ' 节课，请注意时段是否重叠</span>';
      }
      html += '</div>';
      if (items.length) {
        html += '<div class="ds-list">' + items.map(function (it) {
          return '<span class="ds-chip" style="background:' + AR.Util.cssColor(it.color) + '">' + U.escapeHtml(itemTitle(it)) + '</span>';
        }).join('') + '</div>';
      } else {
        html += '<div class="muted">那天没有课</div>';
      }
      previewBox.innerHTML = html;
    }
    wrap.querySelector('#dsSrc').addEventListener('change', preview);
    wrap.querySelector('#dsDst').addEventListener('change', preview);
    preview();

    openModal({
      title: '调休 / 借课',
      sub: '按"单次改动"记录，只影响这两天，不动课程本身',
      body: wrap,
      actions: [
        { label: '取消', onClick: function (close) { close(); } },
        {
          label: '执行', kind: 'primary',
          onClick: function (close) {
            var s = wrap.querySelector('#dsSrc').value;
            var d = wrap.querySelector('#dsDst').value;
            if (!s || !d) { toast('请选择两个日期'); return; }
            if (s === d) { toast('来源和目标不能是同一天'); return; }
            var dd = U.parseDateKey(d);
            var r = AR.CourseEdit.shiftDay(s, d, mode);
            if (!r || !r.ok) { toast((r && r.message) || '操作失败'); return; }
            AR.Bridge.haptic('medium', wrap);
            close();
            if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
            else { renderWeek(); renderToday(); }
            var shiftMsg = (mode === 'move' ? '已把 ' : '已复制 ') + r.count + ' 节课'
              + (mode === 'move' ? '搬到 ' : '到 ') + (dd.getMonth() + 1) + '/' + dd.getDate();
            toastUndo(shiftMsg, '撤销', function () {
              if (r.opId && AR.History && AR.History.undoOp) {
                AR.History.undoOp(r.opId, { force: true }).then(function () {
                  if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
                  else { renderWeek(); renderToday(); }
                  toast('已撤销调休');
                });
              }
            });
          }
        }
      ]
    });
  }

  /**
   * 长按 480ms 弹「快速新增」。用 pointerdown + 位移/滚动取消，
   * 手机上滑动表格时不会误触。
   */
  function bindEmptyCellLongPress(cell, weekday, periodIdx, date) {
    if (!cell || !cell.addEventListener) { return; }
    var timer = null;
    function cancel() {
      if (timer) { clearTimeout(timer); timer = null; cell.classList.remove('lp-wait'); }
    }
    cell.addEventListener('pointerdown', function (ev) {
      cancel();
      var x0 = ev.clientX, y0 = ev.clientY;
      cell.classList.add('lp-wait');
      timer = setTimeout(function () {
        timer = null;
        cell.classList.remove('lp-wait');
        AR.Bridge.haptic('medium', cell);
        openQuickAdd(weekday, periodIdx, date);
      }, 480);
      var move = function (e2) {
        if (Math.abs(e2.clientX - x0) > 10 || Math.abs(e2.clientY - y0) > 10) { cancel(); }
      };
      var up = function () {
        cancel();
        cell.removeEventListener('pointermove', move);
        cell.removeEventListener('pointerup', up);
        cell.removeEventListener('pointercancel', up);
      };
      cell.addEventListener('pointermove', move);
      cell.addEventListener('pointerup', up);
      cell.addEventListener('pointercancel', up);
    });
    cell.addEventListener('pointerleave', cancel);
    cell.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
  }

  /* ── v0.4.0 统一「添加日程」表单 ────────────────────────────
     周表长按、日程[＋]、星标[＋]、行编辑全走它，差别只在预填。
     星标增删只能走这里（保存）或长按菜单 —— 任何地方都没有一键星标。 */

  /** 日程变化后的统一刷新：周表块 / 今日页 / 我的页模块 / 提醒重排 */
  function afterEventChange() {
    renderWeek();
    renderToday();
    refreshHomework();
    try { if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); } } catch (e) { }
  }

  /**
   * v0.5.1：提前量 chips（课程详情 / 日程类型共用）。
   *   get() → 当前覆盖值，null = 跟随全局
   *   set(v) → v === null 表示「跟随全局」（由调用方删掉覆盖项）
   * 写回一律走 AR.Store.notifOverrides() 交出来的对象，不自己读 settings 再整体替换。
   */
  function leadChipsRow(label, items, get, set) {
    var box = el('<div class="field" style="margin-top:14px">'
      + '<div class="field-label">' + U.escapeHtml(label) + '</div></div>');
    var row = el('<div class="row gap" style="flex-wrap:wrap;margin-top:4px"></div>');
    box.appendChild(row);
    function tag(v) { return (v === null || typeof v === 'undefined') ? 'none' : String(v); }
    function paint() {
      var now = tag(get());
      var bs = row.querySelectorAll('button');
      for (var i = 0; i < bs.length; i++) {
        bs[i].classList.toggle('active', bs[i].getAttribute('data-lead') === now);
      }
    }
    for (var i = 0; i < items.length; i++) {
      (function (o) {
        var b = el('<button class="chip-btn" type="button" data-lead="' + tag(o.k) + '">'
          + U.escapeHtml(o.t) + '</button>');
        b.addEventListener('click', function () {
          AR.Bridge.haptic('light', b);
          set(o.k);
          paint();
        });
        row.appendChild(b);
      })(items[i]);
    }
    paint();
    return box;
  }
  /**
   * 新建 / 编辑日程类型（名称 + 颜色）。
   * opts.onClose：被 ✕ / 点遮罩 / 系统返回关掉时调用（U9）。
   *   "保存 / 取消"按钮有自己的回调（onDone），不算 onClose —— 用 settled 区分，
   *   保证两条路径不会各回调一次。
   */
  function openTypeDialog(rec, onDone, opts) {
    opts = opts || {};
    var settled = false;
    var isEdit = !!(rec && rec.key);
    var picked = (rec && rec.hex) || U.PALETTE[1].hex;
    var body = el('<div class="lt-edit">'
      + '<div class="field"><label class="field-label">类型名称</label>'
      + '<input class="input" id="tyName" maxlength="12" placeholder="例如 社团 / DDL / 面试" value="'
      + U.escapeHtml(rec ? rec.label : '') + '"></div>'
      + '<div class="field"><label class="field-label">颜色</label><div class="swatches" id="tyColors"></div></div></div>');
    var cb = body.querySelector('#tyColors');
    var tyCustom = el('<button type="button" class="swatch custom" title="自定义">＋</button>');
    var tyCpBtn = el('<button class="btn color-open" type="button" style="margin-top:10px">'
      + '<span class="co-dot"></span>打开色盘</button>');
    function syncTyColors() {
      var pickedLow = String(picked || '').toLowerCase();
      var isHex = /^#[0-9a-fA-F]{6}$/.test(String(picked));
      var matchedPreset = false;
      var all = cb.querySelectorAll('.swatch');
      for (var k = 0; k < all.length; k++) {
        var sw2 = all[k];
        if (sw2 === tyCustom) { continue; }
        var hit = String(sw2.getAttribute('data-hex') || '').toLowerCase() === pickedLow;
        sw2.classList.toggle('active', hit);
        if (hit) { matchedPreset = true; }
      }
      var showCustom = isHex && !matchedPreset;
      tyCustom.classList.toggle('active', showCustom);
      tyCustom.style.background = showCustom ? picked : '';
      tyCustom.textContent = showCustom ? '' : '＋';
      var d = tyCpBtn.querySelector('.co-dot');
      if (d) { d.style.background = picked; }
    }
    for (var i = 0; i < U.PALETTE.length; i++) {
      (function (p) {
        var sw = el('<button type="button" class="swatch" data-hex="' + p.hex + '"'
          + ' title="' + U.escapeHtml(p.name) + '" style="background:' + p.hex + '"></button>');
        sw.addEventListener('click', function () {
          picked = p.hex;
          syncTyColors();
          AR.Bridge.haptic('light', sw);
        });
        cb.appendChild(sw);
      })(U.PALETTE[i]);
    }
    tyCustom.addEventListener('click', function () {
      openColorPicker(/^#[0-9a-fA-F]{6}$/.test(String(picked)) ? picked : U.PALETTE[1].hex,
        function (hex) { picked = hex; syncTyColors(); });
    });
    cb.appendChild(tyCustom);
    body.querySelector('#tyColors').parentNode.appendChild(tyCpBtn);
    tyCpBtn.addEventListener('click', function () {
      openColorPicker(/^#[0-9a-fA-F]{6}$/.test(String(picked)) ? picked : U.PALETTE[1].hex,
        function (hex) { picked = hex; syncTyColors(); });
    });
    syncTyColors();
    /* 默认提前（v0.5.1）：只有已存在的类型才有 rec.key；新建的还没落库 → 不显示这一行 */
    if (rec && rec.key) {
      var tyKey = rec.key;
      body.appendChild(leadChipsRow('默认提前', [
        { k: null, t: '跟随全局' },
        { k: 0, t: '准时' },
        { k: 15, t: '15 分' },
        { k: 60, t: '1 小时' },
        { k: 1440, t: '1 天' }
      ], function () {
        return AR.Store.eventTypeLeadMin(tyKey);
      }, function (v) {
        var o = AR.Store.notifOverrides();
        if (v === null) { delete o.eventTypes[tyKey]; }
        else { o.eventTypes[tyKey] = { leadMin: v }; }
        AR.Store.save(true);
        if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); }
      }));
    }
    var tyActions = [
      {
        label: '保存', kind: 'primary', onClick: function (close) {
          var name = (body.querySelector('#tyName').value || '').trim();
          if (!name) { toast('先起个名字'); return; }
          var saved = AR.Store.typeUpsert({ key: isEdit ? rec.key : undefined, label: name, hex: picked });
          AR.Bridge.haptic('medium', $('modalCard'));
          settled = true;          // U9：按钮已落定，close() 不再触发 onClose
          close();
          if (onDone) { onDone(saved); }
        }
      },
      {
        label: '取消', keep: true,
        onClick: function (close) {
          settled = true;
          close();
          if (onDone) { onDone(null); }
        }
      }
    ];
    if (isEdit && rec.builtIn && AR.Store.typeResetBuiltIn) {
      tyActions.splice(1, 0, {
        label: '恢复默认',
        onClick: function (close) {
          var resetRec = AR.Store.typeResetBuiltIn(rec.key);
          var o = AR.Store.notifOverrides ? AR.Store.notifOverrides() : null;
          if (o && o.eventTypes && o.eventTypes[rec.key] != null) {
            delete o.eventTypes[rec.key];
            AR.Store.save(true);
            if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); }
          }
          AR.Bridge.haptic('medium', $('modalCard'));
          settled = true;
          close();
          toast('已恢复默认样式');
          if (onDone) { onDone(resetRec); }
        }
      });
    }
    openModal({
      title: isEdit ? (rec.builtIn ? '编辑内置类型' : '编辑类型') : '新建类型', body: body,
      actions: tyActions,
      /**
       * U9：✕ / 遮罩 / 返回 都走 closeModal，由它把"关掉了"这件事回调给调用方。
       * settled 之后不再回调（保存 / 取消 已经各自处理）。
       */
      onClose: function () {
        if (settled) { return; }
        settled = true;
        if (opts.onClose) { opts.onClose(); }
      }
    });
    setTimeout(blurSoftInputs, 0);
  }

  /** 类型管理：重命名 / 改色 / 设提醒 / 删除（内置类型可编辑不可删） */
  function openTypeManage(backTo) {
    var body = el('<div class="lt-edit"></div>');
    function refreshTypeViews() {
      afterEventChange();
      if (AR.Panels && AR.Panels.renderSettings) { AR.Panels.renderSettings(); }
    }
    function paintList() {
      body.innerHTML = '';
      var types = AR.Store.typeList ? AR.Store.typeList() : [];
      for (var i = 0; i < types.length; i++) {
        (function (t) {
          var isCanonBuiltIn = (t.key === 'exam' || t.key === 'lecture' || t.key === 'activity' || t.key === 'other') && (!t.id || t.id === t.key);
          var row = el('<div class="cm-line">'
            + '<span class="cm-tag" style="background:' + U.escapeHtml(t.hex) + '">' + U.escapeHtml(t.mark || '事') + '</span>'
            + '<span class="cm-name">' + U.escapeHtml(t.label)
            + (isCanonBuiltIn ? '<span class="cm-sub">内置</span>' : '') + '</span></div>');
          var editB = el('<button class="chip-btn cm-type-act" type="button" title="编辑类型" aria-label="编辑类型">' + arSvg('edit') + '</button>');
          editB.addEventListener('click', function () {
            openTypeDialog(t, function () { refreshTypeViews(); paintList(); });
          });
          row.appendChild(editB);
          if (!isCanonBuiltIn) {
            var delB = el('<button class="chip-btn cm-type-act cm-type-del" type="button" title="删除类型" aria-label="删除类型">' + arSvg('trash') + '</button>');
            delB.addEventListener('click', function () {
              // v0.4.0：删类型会让相关日程变成「其他」，也走二次确认
              confirmDanger({
                title: '删除这个类型？', sub: t.label,
                text: '删掉后，用这个类型的日程会变成「其他」，日程本身不会丢。',
                okLabel: '确认删除',
                onOk: function () {
                  AR.Store.typeRemove(t.key);
                  AR.Bridge.haptic('warn', false);
                  refreshTypeViews();
                  paintList();
                  toastUndo('已删除类型：' + t.label, '撤销', function () {
                    AR.Store.restore('types', t.key);
                    refreshTypeViews();
                    paintList();
                  });
                }
              });
            });
            row.appendChild(delB);
          }
          body.appendChild(row);
        })(types[i]);
      }
      var add = el('<button class="btn" type="button" style="margin-top:8px">＋ 新建类型</button>');
      add.addEventListener('click', function () {
        openTypeDialog(null, function () {
          refreshTypeViews();
          paintList();
        });
      });
      body.appendChild(add);
    }
    paintList();
    openModal({
      title: '管理类型', body: body,
      onResume: function () { paintList(); },
      actions: [{
        label: backTo ? '返回日程' : '完成', kind: 'primary',
        onClick: function (close) {
          close();
          refreshTypeViews();
        }
      }]
    });
  }

  /** 统一日程表单。arg 用内部形态：{ id?, title, date, start, end, place, note, type, star, showOn, archived } */
  function openEventForm(arg) {
    arg = arg || {};
    var cur = arg.id ? arg : null;
    var initShowOn = cur
      ? (cur.showOnTimetable != null ? !!cur.showOnTimetable : !!cur.showOn)
      : !!(arg.showOnTimetable != null ? arg.showOnTimetable : arg.showOn);
    var v = {
      id: cur ? cur.id : '',
      title: cur ? (cur.title || '') : (arg.title || ''),
      date: cur ? (cur.date || '') : (arg.date || U.dateKey(new Date())),
      endDate: cur ? (cur.endDate || '') : (arg.endDate || ''),
      start: cur ? (cur.start || '') : (arg.start || ''),
      end: cur ? (cur.end || '') : (arg.end || ''),
      place: cur ? (cur.place || '') : (arg.place || ''),
      note: cur ? (cur.note || '') : (arg.note || ''),
      type: cur ? (cur.type || 'other') : (arg.type || 'other'),
      star: cur ? !!cur.star : !!arg.star,
      showOn: initShowOn,
      archived: cur ? !!cur.archived : !!arg.archived
    };
    var canAuto = !cur && !!(AR.EventImport && AR.EventImport.createPane);
    var activeMode = (canAuto && arg.initialMode === 'auto') ? 'auto' : 'manual';
    var autoPane = null;
    var primaryBtnRef = null;
    var autoFooterState = { label: '添加 0 条', disabled: true };

    var body = el('<div class="lt-edit">'
      + (canAuto
        ? '<div class="segmented evform-mode-seg" style="margin-bottom:12px">'
          + '<button class="seg' + (activeMode === 'manual' ? ' active' : '') + '" data-em="manual" type="button">手动添加</button>'
          + '<button class="seg' + (activeMode === 'auto' ? ' active' : '') + '" data-em="auto" type="button">自动解析</button>'
          + '</div>'
        : '')
      + '<div class="evform-manual"' + (activeMode === 'auto' ? ' hidden' : '') + '>'
      + '<div class="field"><label class="field-label">标题</label>'
      + '<input class="input" id="evTitle" placeholder="例如 四六级考试" value="' + U.escapeHtml(v.title) + '"></div>'
      + '<div class="row gap" style="align-items:flex-end">'
      + '<div class="field" style="flex:1 1 0;margin:0"><label class="field-label">开始日期</label>'
      + '<input class="input" id="evDate" type="date" data-dt-range-peer="evEndDate" data-dt-range-side="start" value="' + U.escapeHtml(v.date) + '"></div>'
      + '<div class="field" style="flex:1 1 0;margin:0"><label class="field-label">结束日期</label>'
      + '<input class="input" id="evEndDate" type="date" data-dt-range-peer="evDate" data-dt-range-side="end" data-dt-clear="1" data-dt-placeholder="同开始日" value="' + U.escapeHtml(v.endDate) + '"></div></div>'
      + '<div class="field" style="margin-top:10px"><label class="field-label">时间</label>'
      + '<div class="row"><input class="input" id="evStart" type="time" data-dt-clear="1" data-dt-placeholder="开始" style="flex:1 1 0" value="' + U.escapeHtml(v.start) + '">'
      + '<span class="muted edit-sep">到</span>'
      + '<input class="input" id="evEnd" type="time" data-dt-clear="1" data-dt-placeholder="结束" style="flex:1 1 0" value="' + U.escapeHtml(v.end) + '"></div></div>'
      + '<div class="field"><label class="field-label">地点</label>'
      + '<input class="input" id="evPlace" value="' + U.escapeHtml(v.place) + '"></div>'
      + '<div class="field"><label class="field-label">类型</label><div class="row gap" id="evTypes" style="flex-wrap:wrap"></div></div>'
      + '<label class="lt-check"><input type="checkbox" id="evStar"' + (v.star ? ' checked' : '') + '>'
      + '<span>星标日程</span></label>'
      + '<label class="lt-check"><input type="checkbox" id="evShow"' + (v.showOn ? ' checked' : '') + '>'
      + '<span>显示在周表</span></label>'
      + '<div class="field"><label class="field-label">备注</label>'
      + '<input class="input" id="evNote" value="' + U.escapeHtml(v.note) + '"></div>'
      + '</div>'
      + (canAuto ? '<div class="evform-auto"' + (activeMode === 'auto' ? '' : ' hidden') + '></div>' : '')
      + '</div>');

    var syncFooterBtn = function () {
      if (!primaryBtnRef) { return; }
      if (activeMode === 'auto') {
        primaryBtnRef.textContent = autoFooterState.label || '添加 0 条';
        primaryBtnRef.disabled = !!autoFooterState.disabled;
      } else {
        primaryBtnRef.textContent = '保存';
        primaryBtnRef.disabled = false;
      }
    };

    var mountAutoPane = function () {
      if (!canAuto || autoPane) { return; }
      var autoHost = body.querySelector('.evform-auto');
      if (!autoHost) { return; }
      autoPane = AR.EventImport.createPane({
        initialText: arg.initialText || '',
        isActive: function () { return activeMode === 'auto'; },
        onFooterChange: function (st) {
          autoFooterState = st || { label: '添加 0 条', disabled: true };
          syncFooterBtn();
        },
        onTypesChanged: function () {
          paintTypes();
          afterEventChange();
        }
      });
      autoHost.appendChild(autoPane.el);
    };

    if (canAuto) {
      var modeSeg = body.querySelector('.evform-mode-seg');
      var manualWrap = body.querySelector('.evform-manual');
      var autoWrap = body.querySelector('.evform-auto');
      var mBtns = modeSeg.querySelectorAll('[data-em]');
      for (var mi = 0; mi < mBtns.length; mi++) {
        mBtns[mi].addEventListener('click', function (ev) {
          var nextM = ev.currentTarget.getAttribute('data-em');
          if (nextM === activeMode) { return; }
          activeMode = nextM;
          for (var bj = 0; bj < mBtns.length; bj++) {
            mBtns[bj].classList.toggle('active', mBtns[bj].getAttribute('data-em') === activeMode);
          }
          if (typeof syncSegPill === 'function') { syncSegPill(modeSeg, true); }
          if (manualWrap) { manualWrap.hidden = (activeMode !== 'manual'); }
          if (autoWrap) { autoWrap.hidden = (activeMode !== 'auto'); }
          if (activeMode === 'auto') {
            mountAutoPane();
            if (autoPane && autoPane.syncFooter) { autoPane.syncFooter(); }
          } else {
            paintTypes();
          }
          syncFooterBtn();
          AR.Bridge.haptic('light', ev.currentTarget);
        });
      }
      if (activeMode === 'auto') { mountAutoPane(); }
    }

    var syncV = function () {
      v.title = (body.querySelector('#evTitle').value || '').trim();
      v.date = (body.querySelector('#evDate').value || '').trim();
      v.endDate = (body.querySelector('#evEndDate').value || '').trim();
      v.start = (body.querySelector('#evStart').value || '').trim();
      v.end = (body.querySelector('#evEnd').value || '').trim();
      v.place = (body.querySelector('#evPlace').value || '').trim();
      v.note = (body.querySelector('#evNote').value || '').trim();
      v.star = !!body.querySelector('#evStar').checked;
      v.showOn = !!body.querySelector('#evShow').checked;
    };

    var tbox = body.querySelector('#evTypes');
    var paintTypes = function () {
      tbox.innerHTML = '';
      var list = AR.Store.typeList ? AR.Store.typeList() : [];
      var hasActiveType = false;
      for (var k0 = 0; k0 < list.length; k0++) { if (list[k0].key === v.type) { hasActiveType = true; break; } }
      for (var i = 0; i < list.length; i++) {
        (function (t) {
          var on = (v.type === t.key) || (!hasActiveType && t.key === 'other');
          var b = el('<button class="chip-btn' + (on ? ' active' : '') + '" type="button"'
            + (on ? ' style="border-color:' + U.escapeHtml(t.hex) + ';color:' + U.escapeHtml(t.hex) + '"' : '')
            + '>' + U.escapeHtml(t.label) + '</button>');
          b.addEventListener('click', function () {
            syncV(); v.type = t.key; paintTypes();
            AR.Bridge.haptic('light', b);
          });
          tbox.appendChild(b);
        })(list[i]);
      }
      var addT = el('<button class="chip-btn" type="button">＋ 新类型</button>');
      addT.addEventListener('click', function () {
        syncV();
        openTypeDialog(null, function (saved) {
          if (saved) { v.type = saved.key; }
          paintTypes();
        });
      });
      tbox.appendChild(addT);
      var mg = el('<button class="chip-btn" type="button">管理</button>');
      mg.addEventListener('click', function () { syncV(); openTypeManage(v); });
      tbox.appendChild(mg);
    };
    paintTypes();

    if (cur && cur.id && typeof leadChipsRow === 'function') {
      var evManualWrap = body.querySelector('.evform-manual') || body;
      evManualWrap.appendChild(leadChipsRow('提醒', [
        { k: null, t: '跟随默认' },
        { k: 15, t: '提前 15' },
        { k: 30, t: '提前 30' },
        { k: 60, t: '提前 60' },
        { k: -1, t: '静音' }
      ], function () {
        var o = AR.Store.notifOverrides();
        var rec = o.events && o.events[cur.id];
        if (rec && typeof rec.leadMin === 'number' && isFinite(rec.leadMin)) { return rec.leadMin; }
        return null;
      }, function (val) {
        var o = AR.Store.notifOverrides();
        if (!o.events) { o.events = {}; }
        if (val === null) { delete o.events[cur.id]; }
        else { o.events[cur.id] = { leadMin: val }; }
        AR.Store.save(true);
        if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); }
      }));
    }

    var doSave = function (close) {
      AR.Store.saveEvent({
        id: cur ? cur.id : undefined, title: v.title, type: v.type,
        date: v.date, endDate: (v.endDate && v.endDate > v.date) ? v.endDate : '',
        start: v.start, end: v.end, place: v.place, note: v.note,
        star: v.star, showOnTimetable: v.showOn, archived: !!v.archived
      });
      AR.Bridge.haptic('medium', $('modalCard'));
      close();
      afterEventChange();
      toast(cur ? '已保存：' + v.title : '已添加：' + v.title);
    };

    var actions = [];
    if (cur) {
      actions.push({
        label: '加入日历', onClick: function () {
          syncV();
          if (!v.start && v.end) { toast('填了结束时间，请同时填开始时间'); return; }
          if (v.start && v.end && v.start >= v.end) { toast('结束时间要晚于开始时间'); return; }
          var day = U.parseDateKey(v.date) || new Date();
          var t = AR.Store.eventType(v.type);
          var startMs = toMs(day, v.start) || (day.getTime() + 9 * 3600000);
          var endMs = (v.start && v.end) ? toMs(day, v.end) : (startMs + 90 * 60000);
          if (!endMs || endMs <= startMs) { endMs = startMs + 90 * 60000; }
          AR.Bridge.addCalendarEvent(v.title, v.place || '', t.label + (v.note ? ' · ' + v.note : ''), startMs, endMs);
        }
      });
      actions.push({
        label: v.archived ? '取消归档' : '归档', onClick: function () {
          syncV();
          var curRec = Object.assign({}, cur, {
            title: v.title || cur.title, type: v.type, date: v.date || cur.date,
            endDate: (v.endDate && v.endDate > v.date) ? v.endDate : '',
            start: v.start, end: v.end, place: v.place, note: v.note,
            star: v.star, showOnTimetable: v.showOn, archived: v.archived
          });
          if (v.archived) {
            confirmDanger({
              title: '取消归档？', sub: v.title,
              text: '取消后它会回到日程列表。',
              okLabel: '找回这条日程',
              closeParent: true,
              onOk: function () { patchEvent(curRec, { archived: false }); afterEventChange(); toast('已找回：' + v.title); }
            });
            return;
          }
          confirmDanger({
            title: '归档这条日程？', sub: v.title,
            text: '归档后会从日程和周表里隐藏，随时能在「已归档」里找回。',
            okLabel: '确认归档',
            closeParent: true,
            onOk: function () {
              patchEvent(curRec, { archived: true });
              AR.Bridge.haptic('medium', false);
              afterEventChange();
              toast('已归档：' + v.title);
            }
          });
        }
      });
      actions.push({
        label: '删除', kind: 'danger', onClick: function () {
          syncV();
          // 星标日程删除：按住确认（比点一下更难误触）
          confirmDanger({
            title: '删除这条日程？', sub: v.title,
            text: '删了就找不回来了' + (cur.star ? '。这条是星标日程，需要按住确认。' : '。'),
            okLabel: '确认删除',
            hold: cur.star ? 2000 : 0,
            closeParent: true,
            onOk: function () {
              AR.Store.removeEvent(cur.id);
              AR.Bridge.haptic('warn', false);
              afterEventChange();
              toastUndo('已删除日程：' + (cur.title || ''), '撤销', function () {
                AR.Store.restore('events', cur.id);
                afterEventChange();
              });
            }
          });
        }
      });
    }
    actions.push({
      label: '保存', kind: 'primary', onClick: function (close) {
        if (activeMode === 'auto' && autoPane && autoPane.commit) {
          autoPane.commit(close);
          return;
        }
        syncV();
        if (!v.title) { toast('先填标题'); return; }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) { toast('选一个日期'); return; }
        if (v.endDate && !/^\d{4}-\d{2}-\d{2}$/.test(v.endDate)) { toast('结束日期格式不对'); return; }
        if (v.endDate && v.endDate < v.date) { toast('结束日期不能早于开始日期'); return; }
        var sameDayEv = !v.endDate || v.endDate === v.date;
        if (!v.start && v.end && sameDayEv) { toast('填了结束时间，请同时填开始时间'); return; }
        if (sameDayEv && v.start && v.end && v.start >= v.end) { toast('结束时间要晚于开始时间'); return; }
        // 同日同名：提示合并（合并时保留原日程未覆盖的已有字段，不静默清空）
        if (!cur) {
          var evsAll = AR.Store.eventsBetween(v.date, v.date) || [];
          var dup = null;
          for (var di = 0; di < evsAll.length; di++) {
            if (String(evsAll[di].title || '').trim() === v.title) { dup = evsAll[di]; break; }
          }
          if (dup) {
            openModal({
              title: '该日已有同名日程', sub: v.title + ' · ' + v.date,
              body: '<p class="muted">合成一条（保留原日程已有信息），还是再加一条新的？</p>',
              actions: [
                { label: '返回修改', onClick: function (c2) { c2(); } },
                {
                  label: '合并为一条', kind: 'primary', onClick: function (c2) {
                    var mergedStart = v.start || dup.start || '';
                    var mergedEnd = v.start ? v.end : (v.end || dup.end || '');
                    var mergedType = (v.type && v.type !== 'other') ? v.type : (dup.type || v.type || 'other');
                    AR.Store.saveEvent({
                      id: dup.id, title: v.title, type: mergedType, date: v.date,
                      endDate: v.endDate || dup.endDate || '',
                      start: mergedStart, end: mergedEnd,
                      place: v.place || dup.place || '',
                      note: v.note || dup.note || '',
                      star: v.star || !!dup.star,
                      showOnTimetable: !!(v.showOn || dup.showOnTimetable),
                      archived: !!dup.archived
                    });
                    AR.Bridge.haptic('medium', false);
                    c2();
                    close();
                    afterEventChange();
                    toast('已合并为一条');
                  }
                },
                { label: '仍然添加', onClick: function (c2) { c2(); doSave(close); } }
              ]
            });
            return;
          }
        }
        doSave(close);
      }
    });
    actions.push({ label: '取消', onClick: function (close) { close(); } });
    openModal({
      title: cur ? '编辑日程' : '添加日程',
      sub: cur ? v.title : '',
      body: body,
      actions: actions,
      fixed: canAuto,
      onOpen: function (card) {
        primaryBtnRef = card ? card.querySelector('.modal-actions .btn.primary') : null;
        syncFooterBtn();
      },
      onDismiss: function () {
        if (autoPane && autoPane.cleanup) { autoPane.cleanup(); }
      },
      onResume: function () { paintTypes(); },
      entityAlive: cur ? function () {
        var list = (S && S.events) || [];
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === cur.id && !list[i].deletedAt) { return true; }
        }
        return false;
      } : null
    });
    setTimeout(blurSoftInputs, 0);
  }

  /** 快速新增面板：课程 / 特殊事件，都预填好刚长按的星期与节次 */
  function openQuickAdd(weekday, periodIdx, date) {
    var sem = AR.Store.currentSemester();
    var dateText = (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日 · ' + U.WEEKDAY_NAMES[weekday];
    var wrap = el('<div class="qa"></div>');
    var modeRow = el('<div class="segmented qa-mode"></div>');
    var mode = 'course';
    var modes = [{ k: 'course', t: '新增课程' }, { k: 'event', t: '添加日程' }];
    var panes = {};

    // —— 课程 ——
    var coursePane = el('<div class="qa-pane"></div>');
    var repeatMode = 'weekly';
    var qaShortDay = (date.getMonth() + 1) + '/' + date.getDate();
    var repeatWrap = el('<div class="field"><label class="field-label">重复方式</label><div class="segmented" id="qaRepeat"></div></div>');
    var repeatSeg = repeatWrap.querySelector('#qaRepeat');
    var repOpts = [
      { k: 'weekly', t: '按周重复' },
      { k: 'once', t: '仅这一次（' + qaShortDay + '）' }
    ];
    for (var ri = 0; ri < repOpts.length; ri++) {
      (function (ro, idx) {
        var rb = el('<button class="seg' + (idx === 0 ? ' active' : '') + '" type="button">' + ro.t + '</button>');
        rb.addEventListener('click', function () {
          repeatMode = ro.k;
          var rbs = repeatSeg.querySelectorAll('.seg');
          for (var j = 0; j < rbs.length; j++) { rbs[j].classList.toggle('active', rbs[j] === rb); }
          syncSegPill(repeatSeg, true);
          var wf = coursePane.querySelector('#qaWeeksField');
          if (wf) { wf.hidden = (repeatMode === 'once'); }
          var cf = coursePane.querySelector('#qaColorField');
          if (cf) { cf.hidden = (repeatMode === 'once'); }
          AR.Bridge.haptic('light', rb);
        });
        repeatSeg.appendChild(rb);
      })(repOpts[ri], ri);
    }
    coursePane.appendChild(repeatWrap);
    coursePane.appendChild(el('<div class="field"><label class="field-label">课程名</label>'
      + '<input class="input" id="qaName" placeholder="例如 高等数学A" autocomplete="off"></div>'));
    coursePane.appendChild(el('<div class="field"><label class="field-label">节次</label>'
      + '<div class="row"><input class="input" type="number" min="1" max="20" id="qaP1" style="flex:1 1 0" value="' + periodIdx + '">'
      + '<span class="muted edit-sep">到</span>'
      + '<input class="input" type="number" min="1" max="20" id="qaP2" style="flex:1 1 0" value="' + periodIdx + '"></div></div>'));
    coursePane.appendChild(el('<div class="field" id="qaWeeksField"><label class="field-label">周次</label>'
      + '<input class="input" id="qaWeeks" value="全周" placeholder="全周 / 单周 / 双周 / 1-16"></div>'));
    coursePane.appendChild(el('<div class="field"><label class="field-label">地点（可空）</label>'
      + '<input class="input" id="qaPlace" placeholder="例如 信息楼 305"></div>'));
    coursePane.appendChild(el('<div class="field"><label class="field-label">老师（可空）</label>'
      + '<input class="input" id="qaTeacher"></div>'));
    coursePane.appendChild(el('<div class="field" id="qaColorField"><label class="field-label">颜色</label><div class="swatches" id="qaColors"></div></div>'));
    panes.course = coursePane;

    for (var m = 0; m < modes.length; m++) {
      (function (mo) {
        var b = el('<button class="seg' + (mo.k === mode ? ' active' : '') + '" type="button">' + mo.t + '</button>');
        b.addEventListener('click', function () {
          // 「添加日程」直接进统一表单：带上周表格子的日期+时间，默认显示在周表
          if (mo.k === 'event') {
            AR.Bridge.haptic('light', b);
            // U4：periodsOf 收的是**学期 id**（本文件其余 14 处都传 sem.id），
            // 传学期对象会走到兜底分支，拿到的节次时间可能不是这个学期的。
            var per = null, plist = AR.Store.periodsOf ? (AR.Store.periodsOf(sem && sem.id) || []) : [];
            for (var pi = 0; pi < plist.length; pi++) {
              if (plist[pi].index === periodIdx) { per = plist[pi]; break; }
            }
            openEventForm({
              date: U.dateKey(date), start: per ? (per.start || '') : '', end: per ? (per.end || '') : '',
              type: 'exam', star: false, showOn: true
            });
            return;
          }
          mode = mo.k;
          var btns = modeRow.querySelectorAll('.seg');
          for (var i = 0; i < btns.length; i++) { btns[i].classList.toggle('active', btns[i] === b); }
          syncSegPill(modeRow, true);
          panes.course.hidden = (mode !== 'course');
          AR.Bridge.haptic('light', b);
        });
        modeRow.appendChild(b);
      })(modes[m]);
    }
    wrap.appendChild(el('<p class="muted" style="margin:0 0 10px">' + dateText + ' · 第 ' + periodIdx + ' 节'
      + (sem ? ' · ' + U.escapeHtml(sem.name) : '') + '</p>'));
    wrap.appendChild(modeRow);
    wrap.appendChild(coursePane);

    var picked = U.PALETTE[0].hex;
    var colorBox = coursePane.querySelector('#qaColors');
    for (var ci = 0; ci < U.PALETTE.length; ci++) {
      (function (p, idx) {
        var sw = el('<button type="button" class="swatch' + (idx === 0 ? ' active' : '')
          + '" data-color="' + p.hex + '" title="' + p.name + '" style="background:' + p.hex + '"></button>');
        sw.addEventListener('click', function () {
          picked = p.hex;
          var all = colorBox.querySelectorAll('.swatch');
          for (var i = 0; i < all.length; i++) { all[i].classList.toggle('active', all[i] === sw); }
          AR.Bridge.haptic('light', sw);
        });
        colorBox.appendChild(sw);
      })(U.PALETTE[ci], ci);
    }
    var more = el('<button type="button" class="swatch custom" title="更多颜色">＋</button>');
    function syncQaColors() {
      var pickedLow = String(picked || '').toLowerCase();
      var all = colorBox.querySelectorAll('.swatch');
      var matchedPreset = false;
      for (var i = 0; i < all.length; i++) {
        if (all[i] === more) { continue; }
        var hit = String(all[i].getAttribute('data-color') || '').toLowerCase() === pickedLow;
        all[i].classList.toggle('active', hit);
        if (hit) { matchedPreset = true; }
      }
      var showCustom = /^#[0-9a-fA-F]{6}$/.test(String(picked)) && !matchedPreset;
      more.classList.toggle('active', showCustom);
      more.style.background = showCustom ? picked : '';
      more.textContent = showCustom ? '' : '＋';
    }
    more.addEventListener('click', function () {
      openColorPicker(picked, function (hex) {
        picked = hex;
        syncQaColors();
        AR.UI.toast('已选 ' + hex);
      });
    });
    colorBox.appendChild(more);

    openModal({
      title: '快速新增', sub: dateText + ' · 第 ' + periodIdx + ' 节',
      body: wrap,
      actions: [
        { label: '取消', onClick: function (close) { close(); } },
        {
          label: '保存', kind: 'primary',
          onClick: function (close) {
            if (mode === 'course') {
              var name = (wrap.querySelector('#qaName').value || '').trim();
              if (!name) { toast('请先填课程名'); return; }
              if (repeatMode === 'once') {
                var rOnce = AR.CourseEdit.addSingleSession({
                  name: name,
                  dateKey: U.dateKey(date),
                  periodStart: wrap.querySelector('#qaP1').value,
                  periodEnd: wrap.querySelector('#qaP2').value,
                  locationRaw: wrap.querySelector('#qaPlace').value,
                  teacherNames: wrap.querySelector('#qaTeacher').value
                });
                if (!rOnce || !rOnce.ok) { toast((rOnce && rOnce.message) || '保存失败'); return; }
                toast('已添加单次课：' + name + '（' + qaShortDay + '）');
              } else {
                var res = AR.Panels.quickAddCourse({
                  name: name, weekday: weekday,
                  p1: wrap.querySelector('#qaP1').value, p2: wrap.querySelector('#qaP2').value,
                  weeks: wrap.querySelector('#qaWeeks').value,
                  place: wrap.querySelector('#qaPlace').value,
                  teacher: wrap.querySelector('#qaTeacher').value,
                  color: picked
                });
                if (!res.ok) { toast(res.message || '保存失败'); return; }
                if (res.conflictWarning) { toast(res.conflictWarning); }
                else if (res.periodsAdded) { toast('已自动补 ' + res.periodsAdded + ' 个节次'); }
                else { toast('已添加：' + name); }
              }
            }
            AR.Bridge.haptic('medium', wrap);
            close();
            renderWeek();
            renderToday();
          }
        }
      ]
    });
    var focus = wrap.querySelector('#qaName');
    if (focus) { try { focus.focus(); } catch (e) { } }
  }

  /** 课程块落在第几节开始 / 结束（用时间反查节次，兼容调课改时间） */
  /**
   * 课块文字用白字还是深色字：按颜色亮度自动选。
   * 以前一律白字，遇到琥珀 / 竹青这种偏亮的颜色就发飘、读起来费劲。
   * 阈值 0.62（近似感知亮度），交界的颜色会自动落到对比更好的一侧。
   */
  function contrastClass(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    if (h.length !== 6) { return 'lt'; }
    var toLin = function (c) { return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    var r = toLin(parseInt(h.substring(0, 2), 16) / 255);
    var g = toLin(parseInt(h.substring(2, 4), 16) / 255);
    var b = toLin(parseInt(h.substring(4, 6), 16) / 255);
    var lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    /**
     * 白字对比度 = 1.05 / (L + 0.05)。
     * ≥3.0 就继续用白字（彩色底 + 白字是课表的习惯观感，粗体下 3:1 也达标）；
     * 达不到就换深色字 —— 琥珀、暖橙、苔绿这类偏亮的颜色会因此改善很多。
     */
    var contrastWhite = 1.05 / (lum + 0.05);
    return contrastWhite >= 3.0 ? 'lt' : 'dk';
  }

  function itemStartPeriod(item) {
    var sem = AR.Store.currentSemester();
    var ps = AR.Store.periodsOf(sem ? sem.id : null);
    if (item.start) {
      for (var i = 0; i < ps.length; i++) { if (ps[i].start === item.start) { return ps[i].index; } }
    }
    return (item.override && item.override.newPeriodStart) || item.block.periodStart || 1;
  }

  function itemEndPeriod(item) {
    var sem = AR.Store.currentSemester();
    var ps = AR.Store.periodsOf(sem ? sem.id : null);
    if (item.end) {
      for (var i = 0; i < ps.length; i++) { if (ps[i].end === item.end) { return ps[i].index; } }
    }
    return (item.override && item.override.newPeriodEnd) || item.block.periodEnd || item.block.periodStart || 1;
  }

  /** 某 item 在节次表里的行下标 */
  function periodIndexIn(periods, item) {
    for (var i = 0; i < periods.length; i++) {
      if (item.start && periods[i].start === item.start) { return i; }
    }
    for (var j = 0; j < periods.length; j++) {
      if (periods[j].index === item.block.periodStart) { return j; }
    }
    return -1;
  }

  function shortPlace(s) {
    var t = String(s || '');
    return t.length > 10 ? t.slice(0, 10) + '…' : t;
  }

  /* ── 弹窗 ─────────────────────────────────────────────────── */

  var modalStack = [];
  var modalBarsRO = null;      // v0.4.1：量标题带 / 按钮条高度用
  var modalInRaf = 0;          // 兼容非层节点调用时的首帧 rAF
  var modalAnimSeq = 0;
  var modalPrevFocus = null;   // 无障碍：关闭根弹窗后把焦点还给触发元素

  function restoreFocus(node) {
    if (!node || typeof node.focus !== 'function') { return; }
    try {
      if (document.body && document.body.contains(node)) {
        node.focus({ preventScroll: true });
      }
    } catch (e) {
      try { node.focus(); } catch (e2) { }
    }
  }

  /* ── 统一的弹层动效（v0.2.5）───────────────────────────────
     以前每个弹窗靠 CSS 类切换 + 各自的 transition，卡片大小 /
     布局（普通卡片 vs 宽卡片 flex 布局）不一样时，观感就不一致：
     今日页「时间」弹窗和周表「课程」弹窗进出场明显不同步。

     现在全部由这里的两个函数驱动：同一套关键帧（位移 + 缩放 + 淡入）、
     同一条非线性曲线、同一时长，任何弹窗（大的小的、有表单没表单）
     进出场完全一致。CSS 里的 transition 全部让位（置 none）。
     ─────────────────────────────────────────────────────────── */

  /**
   * 弹层时长 / 曲线的**兜底值**。
   *
   * 真实来源永远是 AR.Motion 的 modal 场景（460/320 / tile 曲线）；
   * 这里只在 AR.Motion 缺失时兜底，但**必须与它同源**，否则"有没有 WAAPI"
   * 会变成两套快慢（老内核上弹窗慢一拍就是这么来的）。
   * 曲线取 EASE.tile（tileFlip 用的那条），时长取 tileFlip 的 in/out。
   * tokens.css 的 --dur-dialog-in/out 也是同一组值，三处保持一致。
   */
  function popFallback() {
    return {
      inMs: 460, outMs: 320,
      inEase: 'cubic-bezier(.20,.80,.20,1)',
      outEase: 'cubic-bezier(.20,.80,.20,1)'
    };
  }

  function motionSpeed() {
    var speed = Number((S && S.settings && S.settings.appearance
      && S.settings.appearance.animationSpeed) || 1) || 1;
    return speed;
  }

  /**
   * 弹窗进 / 退场的时长与曲线：**唯一入口**。
   * 优先 AR.Motion（开发者模式里换样式立刻生效）；缺失时回落到与它同源的兜底值。
   * 返回值里的 dur 已经是"按动画速度换算过"的毫秒数。
   */
  function popTiming(dir) {
    var fb = popFallback();
    var key = dir === 'out' ? 'out' : 'in';
    var m = AR.Motion ? AR.Motion.dir('modal', key) : null;
    var base = m ? m.dur : (key === 'out' ? fb.outMs : fb.inMs);
    var easeName = m ? m.ease : null;
    var dur = Math.max(90, Math.round(base / motionSpeed()));
    var ease;
    if (AR.Motion) {
      ease = easeName ? AR.Motion.ease(easeName) : AR.Motion.ease('quint');
    } else {
      ease = key === 'out' ? fb.outEase : fb.inEase;
    }
    return { dur: dur, ease: ease };
  }

  /** 兼容旧调用点：只要时长 */
  function modalDur(kind) {
    return popTiming(kind).dur;
  }

  function hasModalGlass(node) {
    if (!node || !node.children) { return false; }
    for (var i = 0; i < node.children.length; i++) {
      var ch = node.children[i];
      if (ch && ch.classList && ch.classList.contains('modal-glass')) { return true; }
    }
    return false;
  }

  function clearModalPrehide(card, scrim) {
    if (scrim) { scrim.style.opacity = ''; }
    if (!card) { return; }
    card.style.opacity = '';
    if (card.children) {
      for (var i = 0; i < card.children.length; i++) {
        if (card.children[i] && card.children[i].style) {
          card.children[i].style.opacity = '';
        }
      }
    }
  }

  function cancelModalInRaf(target) {
    if (target) {
      target.__animSeq = (target.__animSeq || 0) + 1;
      if (target.__inRaf && typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(target.__inRaf); } catch (e) { }
      }
      target.__inRaf = 0;
      return;
    }
    modalAnimSeq++;
    if (modalInRaf && typeof cancelAnimationFrame === 'function') {
      try { cancelAnimationFrame(modalInRaf); } catch (e) { }
    }
    modalInRaf = 0;
  }

  function cancelModalChildFades(node) {
    if (node && node.__popFades) {
      for (var i = 0; i < node.__popFades.length; i++) {
        try { node.__popFades[i].cancel(); } catch (e) { }
      }
      node.__popFades = null;
    }
    if (node && node.__childFx) {
      for (var j = 0; j < node.__childFx.length; j++) {
        try { node.__childFx[j].cancel(); } catch (e) { }
      }
      node.__childFx = null;
    }
  }

  /**
   * 播放弹窗卡片本体动画：
   *   · 带 .modal-glass 的弹窗在进退场时，卡片容器只做 transform（绝不对容器做 opacity 或无意义的 filter:none），
   *     避免动画期间卡片变成 Backdrop Root 导致 .modal-glass 在进场末帧或退场首帧骤变穿帮；
   *   · 透明度淡入/淡出下放到卡片的直接子层（.modal-glass / .modal-head / .modal-scroll / .modal-actions 等）同步执行。
   */
  function animateModalCard(node, from, to, dur, ease, dir, opts) {
    cancelModalChildFades(node);
    var isOut = dir === 'out';
    var skipBodyFade = !!(opts && opts.skipBodyFade);
    var decouple = hasModalGlass(node);
    var hasFilter = (from.filter && from.filter !== 'none') || (to.filter && to.filter !== 'none');
    var restTf = 'translate3d(0,0,0)';
    var tfFrom = (!from.transform || from.transform === 'none') ? restTf : from.transform;
    var tfTo = (!to.transform || to.transform === 'none') ? restTf : to.transform;
    var kfFrom, kfTo;
    if (decouple) {
      kfFrom = { transform: tfFrom };
      kfTo = { transform: tfTo };
      if (hasFilter) {
        kfFrom.filter = from.filter || 'none';
        kfTo.filter = to.filter || 'none';
      }
      var opFrom = from.opacity == null ? (isOut ? 1 : 0) : from.opacity;
      var opTo = to.opacity == null ? (isOut ? 0 : 1) : to.opacity;
      var fades = [];
      for (var i = 0; i < node.children.length; i++) {
        var ch = node.children[i];
        if (!ch || !ch.animate) { continue; }
        if (skipBodyFade && ch.classList && (ch.classList.contains('modal-scroll') || ch.classList.contains('modal-body'))) {
          continue;
        }
        try {
          fades.push(ch.animate(
            [{ opacity: opFrom }, { opacity: opTo }],
            { duration: dur, easing: ease, fill: isOut ? 'forwards' : 'backwards' }
          ));
        } catch (e) { }
      }
      node.__popFades = fades;
    } else {
      kfFrom = { opacity: from.opacity == null ? (isOut ? 1 : 0) : from.opacity, transform: tfFrom };
      kfTo = { opacity: to.opacity == null ? (isOut ? 0 : 1) : to.opacity, transform: tfTo };
      if (hasFilter) {
        kfFrom.filter = from.filter || 'none';
        kfTo.filter = to.filter || 'none';
      }
    }
    node.__popAnim = node.animate([kfFrom, kfTo], {
      duration: dur, easing: ease, fill: isOut ? 'forwards' : 'backwards'
    });
    if (!isOut) {
      node.__popAnim.onfinish = function () {
        node.__popAnim = null;
        node.__popFades = null;
        node.style.transform = '';
        node.style.filter = '';
        node.style.transformOrigin = '';
        node.style.transition = '';
        try { syncSegments(node); } catch (eS3) { }
      };
    }
  }

  function stopModalAnim(node) {
    if (!node) { return; }
    if (node.__popAnim) {
      try { node.__popAnim.cancel(); } catch (e) { }
      node.__popAnim = null;
    }
    cancelModalChildFades(node);
    clearModalPrehide(node, null);
    node.style.transform = '';
  }

  /**
   * 给其它浮层（首次引导卡片等）复用同一套进场动画，
   * 这样「弹窗 / 引导 / 抽屉」的进出场观感完全一致。
   */
  function popIn(node, kind) {
    if (!node || !node.animate) { return; }
    var dir = kind === 'out' ? 'out' : 'in';
    var t = popTiming(dir);
    var dur = t.dur;
    var ease = t.ease;
    try { if (node.__popAnim) { node.__popAnim.cancel(); } } catch (e) { }
    cancelModalChildFades(node);
    node.style.transition = 'none';
    var from, to;
    if (AR.Motion) {
      var m = AR.Motion.dir('modal', dir);
      from = dir === 'out' ? AR.Motion.pose(null) : AR.Motion.pose(m && m.from);
      to = dir === 'out' ? AR.Motion.pose(m && m.to) : AR.Motion.pose(null);
    } else {
      from = dir === 'out'
        ? { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' }
        : { opacity: 0, transform: 'translate3d(0,14px,0) scale(.94)' };
      to = dir === 'out'
        ? { opacity: 0, transform: 'translate3d(0,6px,0) scale(.975)' }
        : { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' };
    }
    animateModalCard(node, from, to, dur, ease, dir);
  }

  /**
   * 播放弹层进出场。card 与遮罩用同一时长、同一曲线，保证"一起动"。
   * 不支持 WAAPI 的老 WebView：退回 CSS 类（transition 已在 CSS 里定义好）。
   */
  function playModal(layerEl, card, dir, scrimEl) {
    var scrim = scrimEl || (layerEl && layerEl.querySelector ? layerEl.querySelector('.modal-scrim') : null) || $('modalScrim');
    cancelModalInRaf(layerEl);
    /**
     * 弹窗进/退场：姿势（位移/缩放/旋转/模糊）和曲线时长都来自 AR.Motion，
     * 开发者模式里换一个样式，今日页时间弹窗、周表课程弹窗、引导卡片一起变。
     */
    var m = AR.Motion ? AR.Motion.dir('modal', dir === 'out' ? 'out' : 'in') : null;
    var t = popTiming(dir === 'out' ? 'out' : 'in');
    var dur = t.dur;
    var ease = t.ease;
    var canAnimate = !!(card && card.animate && !window.__noWaapi) && dur > 0;

    if (!canAnimate) {
      clearModalPrehide(card, scrim);
      if (card) { card.style.transition = ''; }
      if (scrim) { scrim.style.transition = ''; }
      if (layerEl) {
        if (dir === 'out') { layerEl.classList.remove('open'); layerEl.classList.add('closing'); }
        else { layerEl.classList.remove('closing'); layerEl.classList.add('open'); }
      }
      return;
    }

    stopModalAnim(card);
    stopModalAnim(scrim);
    if (card) { card.style.transition = 'none'; }
    if (scrim) { scrim.style.transition = 'none'; }
    if (layerEl) {
      layerEl.classList.remove('closing');
      layerEl.classList.add('open');
    }

    function startPlay() {
      clearModalPrehide(card, scrim);
      var from = dir === 'out'
        ? { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' }
        : { opacity: 0, transform: 'translate3d(0,12px,0) scale(1)' };
      var to = dir === 'out'
        ? { opacity: 0, transform: 'translate3d(0,6px,0) scale(1)' }
        : { opacity: 1, transform: 'translate3d(0,0,0) scale(1)' };

      if (card) {
        if (AR.Motion) {
          if (dir === 'out') {
            from = AR.Motion.pose(null);
            to = AR.Motion.pose(m && m.to);
          } else {
            from = AR.Motion.pose(m && m.from);
            to = AR.Motion.pose(null);
          }
        }
        if (m && m.origin) { card.style.transformOrigin = m.origin; }
        if (m && m.origin === 'click') {
          var cr = card.getBoundingClientRect();
          var px = (lastPointer.x || 0) - cr.left;
          var side = (!cr.width || px < cr.width / 2) ? 'left' : 'right';
          card.style.transformOrigin = (side === 'left' ? '0%' : '100%') + ' 50%';
          var sign = (side === 'left' ? -1 : 1);
          if (dir === 'out') {
            to = AR.Motion.pose({ o: 0, ry: sign * 88, s: .96 });
          } else {
            from = AR.Motion.pose({ o: 0, ry: sign * 96, s: .92 });
            to = AR.Motion.pose(null);
          }
        }
        var staggerKids = (dir !== 'out' && m && m.childStagger) ? collectModalKids(card) : [];
        animateModalCard(card, from, to, dur, ease, dir, { skipBodyFade: staggerKids.length > 0 });
        if (staggerKids.length) {
          playModalChildren(card, m, dur, staggerKids);
        }
      }
      if (scrim) {
        scrim.__popAnim = scrim.animate(
          [{ opacity: dir === 'out' ? 1 : 0 }, { opacity: dir === 'out' ? 0 : 1 }],
          { duration: Math.round(dur * 0.9), easing: ease, fill: dir === 'out' ? 'forwards' : 'backwards' }
        );
        if (dir !== 'out') {
          scrim.__popAnim.onfinish = function () {
            scrim.__popAnim = null;
            scrim.style.transition = '';
          };
        }
      }
    }

    /* 进场延至下一帧 rAF 启动：等 openModal 首帧建树/布局/聚焦消化完再开启 WAAPI 时间轴，防止掉帧或 WKWebView 合并吞帧 */
    if (dir !== 'out' && typeof requestAnimationFrame === 'function') {
      if (scrim) { scrim.style.opacity = '0'; }
      if (card) {
        if (hasModalGlass(card)) {
          for (var ci = 0; ci < card.children.length; ci++) {
            if (card.children[ci] && card.children[ci].style) {
              card.children[ci].style.opacity = '0';
            }
          }
        } else {
          card.style.opacity = '0';
        }
      }
      if (layerEl) { void layerEl.offsetWidth; }
      var seqHost = layerEl || card;
      var seq = seqHost ? ((seqHost.__animSeq || 0) + 1) : 1;
      if (seqHost) {
        seqHost.__animSeq = seq;
        var launchInRaf = function () {
          seqHost.__inRaf = 0;
          if (seq !== seqHost.__animSeq || !layerEl || !layerEl.parentNode || (layerEl.parentNode && layerEl.parentNode.hidden)) {
            clearModalPrehide(card, scrim);
            return;
          }
          startPlay();
        };
        if (isSafariWebKit()) {
          seqHost.__inRaf = requestAnimationFrame(function () {
            if (seq !== seqHost.__animSeq) { return; }
            seqHost.__inRaf = requestAnimationFrame(launchInRaf);
          });
        } else {
          seqHost.__inRaf = requestAnimationFrame(launchInRaf);
        }
      }
    } else {
      startPlay();
    }
  }

  /**
   * 弹窗通用玻璃壳与上下栏滚动边界同步：
   *   1) 底层插入独立 .modal-glass（卡片本身不挂 backdrop-filter，避免嵌套模糊导致内部元素穿帮）；
   *   2) 量出 .modal-head / .modal-actions 高度写入 --m-head-h / --m-acts-h / --m-pad-top / --m-pad-bottom；
   *   3) 监听滚动容器与尺寸变化，实时切换 is-scrolled-top / is-scrolled-bottom。
   */
  function setupModalChrome(card, head, bodyNode, actions) {
    if (!card || !bodyNode) { return function () { }; }
    if (!hasModalGlass(card)) {
      card.insertBefore(el('<div class="modal-glass" aria-hidden="true"></div>'), card.firstChild);
    }
    var lastHh = -1, lastAh = -1, lastTop = null, lastBot = null;
    var scrollRaf = 0;
    var syncScroll = function () {
      try {
        var topOn = bodyNode.scrollTop > 4;
        var botOn = !!actions && ((bodyNode.scrollTop + bodyNode.clientHeight) < (bodyNode.scrollHeight - 4));
        if (topOn !== lastTop) {
          lastTop = topOn;
          card.classList.toggle('is-scrolled-top', topOn);
        }
        if (botOn !== lastBot) {
          lastBot = botOn;
          card.classList.toggle('is-scrolled-bottom', botOn);
        }
      } catch (e) { }
    };
    var scheduleSyncScroll = function () {
      if (scrollRaf) { return; }
      if (typeof requestAnimationFrame === 'function') {
        scrollRaf = requestAnimationFrame(function () {
          scrollRaf = 0;
          syncScroll();
        });
      } else {
        syncScroll();
      }
    };
    var measureBars = function (deferScroll) {
      try {
        var hh = head ? (head.offsetHeight || 0) : 0;
        var ah = actions ? (actions.offsetHeight || 0) : 0;
        if (hh !== lastHh) {
          lastHh = hh;
          card.style.setProperty('--m-head-h', hh + 'px');
          card.style.setProperty('--m-pad-top', (hh + 10) + 'px');
        }
        if (ah !== lastAh) {
          lastAh = ah;
          card.style.setProperty('--m-acts-h', ah + 'px');
          card.style.setProperty('--m-pad-bottom', (actions ? (ah + 10) : 16) + 'px');
        }
        if (deferScroll) { scheduleSyncScroll(); } else { syncScroll(); }
      } catch (e) { }
    };
    var onScroll = function () { syncScroll(); };
    bodyNode.addEventListener('scroll', onScroll, { passive: true });
    measureBars(true);
    var rafId = 0;
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(function () {
        rafId = 0;
        measureBars(false);
      });
    }
    var ro = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(function () { measureBars(false); });
      if (head) { ro.observe(head); }
      if (actions) { ro.observe(actions); }
      ro.observe(bodyNode);
    }
    return function () {
      if (rafId && typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(rafId); } catch (e) { }
        rafId = 0;
      }
      if (scrollRaf && typeof cancelAnimationFrame === 'function') {
        try { cancelAnimationFrame(scrollRaf); } catch (e) { }
        scrollRaf = 0;
      }
      try { bodyNode.removeEventListener('scroll', onScroll); } catch (e) { }
      if (ro) { try { ro.disconnect(); } catch (e) { } ro = null; }
    };
  }

  /** 收集弹窗正文里的可见拼合子项：若被外层容器单层包裹，自动下钻（最多两层） */
  function collectModalKids(card) {
    if (!card || !card.querySelectorAll) { return []; }
    var kids = card.querySelectorAll('.modal-body > *');
    if (kids.length === 1 && kids[0] && kids[0].children && kids[0].children.length > 1) {
      kids = kids[0].children;
      if (kids.length === 1 && kids[0] && kids[0].children && kids[0].children.length > 1) {
        kids = kids[0].children;
      }
    }
    var out = [];
    for (var i = 0; i < kids.length && out.length < 6; i++) {
      var k = kids[i];
      if (!k || k.nodeType !== 1 || k.hidden || !k.animate) { continue; }
      if (k.style && k.style.display === 'none') { continue; }
      if (k.offsetHeight === 0 && k.offsetWidth === 0) { continue; }
      out.push(k);
    }
    return out;
  }

  /** 弹窗内容的"逐条拼合"：进场的卡片里，各块内容再错峰落位 */
  function playModalChildren(card, m, dur, preKids) {
    var kids = preKids || collectModalKids(card);
    if (!kids.length) { return; }
    var speed = motionSpeed();
    var baseDelay = Math.round(18 / speed);
    var gap = Math.round((m.childStagger || 22) / speed);
    var itemDur = Math.round(180 / speed);
    var anims = [];
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (!k || !k.animate) { continue; }
      if (k.__fx) { try { k.__fx.cancel(); } catch (e) { } k.__fx = null; }
      k.__fx = k.animate(
        [{ opacity: 0, transform: 'translate3d(0,14px,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }],
        { duration: itemDur, delay: baseDelay + i * gap, easing: AR.Motion ? AR.Motion.ease('emphasized') : 'cubic-bezier(.05,.70,.10,1)', fill: 'backwards' }
      );
      anims.push(k.__fx);
      k.__fx.onfinish = (function (n) { return function () { n.__fx = null; }; })(k);
    }
    card.__childFx = anims;
  }

  /** 始终只把 #modalCard 挂在当前最顶层弹窗上，其余底层压暗退后且禁点 */
  function syncTopModalId() {
    var topIdx = modalStack.length - 1;
    for (var i = 0; i < modalStack.length; i++) {
      var ent = modalStack[i];
      if (!ent) { continue; }
      var isTop = (i === topIdx);
      if (ent.cardEl) {
        if (isTop) { ent.cardEl.id = 'modalCard'; }
        else if (ent.cardEl.id === 'modalCard' && ent.cardEl.removeAttribute) { ent.cardEl.removeAttribute('id'); }
      }
      if (ent.layerEl) {
        if (ent.layerEl.classList) { ent.layerEl.classList.toggle('is-under', !isTop); }
        if (isTop) {
          if (ent.layerEl.removeAttribute) { ent.layerEl.removeAttribute('aria-hidden'); }
        } else {
          if (ent.layerEl.setAttribute) { ent.layerEl.setAttribute('aria-hidden', 'true'); }
        }
      }
    }
  }

  function syncModalRootLayer() {
    var root = $('modalRoot');
    if (!root) { return; }
    var needAbove = false;
    for (var i = 0; i < modalStack.length; i++) {
      if (modalStack[i] && modalStack[i].aboveOverlay) { needAbove = true; break; }
    }
    root.classList.toggle('is-above-overlay', needAbove);
  }

  function fireModalDismiss(entry) {
    if (!entry || entry._dismissed) { return; }
    entry._dismissed = true;
    if (entry.opts && typeof entry.opts.onDismiss === 'function') {
      try { entry.opts.onDismiss(); } catch (e) { console.error('弹窗 onDismiss 失败', e); }
    }
  }

  function disposeModalEntry(entry) {
    if (!entry) { return; }
    fireModalDismiss(entry);
    if (entry.closeTimer) { clearTimeout(entry.closeTimer); entry.closeTimer = null; }
    if (entry.layerEl) { cancelModalInRaf(entry.layerEl); }
    if (entry.chromeStop) { try { entry.chromeStop(); } catch (e) { } entry.chromeStop = null; }
    stopModalAnim(entry.cardEl);
    stopModalAnim(entry.scrimEl);
    if (entry.cardEl && entry.cardEl.id === 'modalCard') { entry.cardEl.removeAttribute('id'); }
    if (entry.layerEl && entry.layerEl.parentNode) { entry.layerEl.parentNode.removeChild(entry.layerEl); }
  }

  function exposeTopModalEntry(restoredFocus) {
    if (!modalStack.length) { return; }
    syncTopModalId();
    var topEnt = modalStack[modalStack.length - 1];
    if (topEnt && topEnt.layerEl) {
      topEnt.layerEl.classList.remove('is-under');
      topEnt.layerEl.classList.add('is-restoring');
      setTimeout(function () {
        if (topEnt.layerEl) { topEnt.layerEl.classList.remove('is-restoring'); }
      }, 240);
    }
    if (topEnt && topEnt.opts && typeof topEnt.opts.onResume === 'function') {
      try { topEnt.opts.onResume(); } catch (e) { console.error('弹窗 onResume 失败', e); }
    }
    if (restoredFocus && topEnt && topEnt.cardEl && topEnt.cardEl.contains(restoredFocus)) {
      restoreFocus(restoredFocus);
    } else if (topEnt && topEnt.cardEl) {
      try { topEnt.cardEl.focus({ preventScroll: true }); } catch (e2) { }
    }
  }

  function openModal(opts) {
    opts = opts || {};
    var root = $('modalRoot');
    if (!root) { return; }
    if (root.hidden || !modalStack.length) {
      modalPrevFocus = document.activeElement || null;
    }
    var parentFocus = modalStack.length ? (document.activeElement || null) : null;
    // 清掉 index.html 自带的静态占位，避免和多层 .modal-layer 出现双 #modalCard / 双遮罩
    var legacyScrim = $('modalScrim');
    if (legacyScrim && legacyScrim.parentNode === root) { root.removeChild(legacyScrim); }
    var legacyCard = $('modalCard');
    if (legacyCard && legacyCard.parentNode === root) { root.removeChild(legacyCard); }
    if (modalBarsRO) { try { modalBarsRO.disconnect(); } catch (e) { } modalBarsRO = null; }

    if (opts.replace && modalStack.length > 0) {
      var replaced = modalStack.pop();
      disposeModalEntry(replaced);
    }

    var layerEl = el('<div class="modal-layer' + (modalStack.length > 0 ? ' is-sub' : '') + '"></div>');
    var scrimEl = el('<div class="modal-scrim"></div>');
    scrimEl.addEventListener('click', function () { closeModal(); });
    var card = el('<div class="modal-card glass" role="dialog" aria-modal="true" tabindex="-1"></div>');
    layerEl.appendChild(scrimEl);
    layerEl.appendChild(card);

    // 表单类弹窗（课程编辑）要宽一点，普通弹窗保持窄卡片
    card.classList[opts.wide ? 'add' : 'remove']('modal-wide');
    card.classList[opts.fixed ? 'add' : 'remove']('modal-fixed');
    if (opts.cardClass) {
      var cc = String(opts.cardClass).trim().split(/\s+/);
      for (var ci = 0; ci < cc.length; ci++) { if (cc[ci]) { card.classList.add(cc[ci]); } }
    }
    var whNode = $('whRoot');
    var aboveOverlay = !!(opts.aboveOverlay || (whNode && !whNode.hasAttribute('hidden')));
    var dotHtml = opts.titleDot
      ? '<span class="modal-title-dot" aria-hidden="true" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:'
        + U.escapeHtml(AR.Util.cssColor(opts.titleDot))
        + ';margin-right:8px;vertical-align:middle;flex:0 0 auto"></span>'
      : '';
    var head = el('<div class="modal-head"><div><h3 class="modal-title" id="modalTitle">'
      + dotHtml + U.escapeHtml(opts.title || '') + '</h3>'
      + (opts.sub ? '<p class="modal-sub">' + U.escapeHtml(opts.sub) + '</p>' : '') + '</div>'
      + '<button class="modal-close" type="button" aria-label="关闭">✕</button></div>');
    card.setAttribute('aria-labelledby', 'modalTitle');
    head.querySelector('.modal-close').addEventListener('click', closeModal);
    card.appendChild(head);
    /**
     * v0.4.1：内容区外面只套一层 .modal-scroll。
     * 模糊**只由两条带自己**负责（它们是磨砂玻璃，内容从下面滚过被糊开），
     * 内容区里不放任何模糊层 —— 那样会让顶部/底部的行"始终"处在模糊区。
     */
    var scroller = el('<div class="modal-scroll"></div>');
    var bodyNode = el('<div class="modal-body"></div>');
    if (typeof opts.body === 'string') { bodyNode.innerHTML = opts.body; }
    else if (opts.body) { bodyNode.appendChild(opts.body); }
    scroller.appendChild(bodyNode);
    card.appendChild(scroller);
    var actions = null;
    /**
     * v0.4.1c（用户定稿）：
     *   · 删掉纯文字的「取消」「关闭」按钮 —— 它们和 ✕ / 点遮罩空白 / 系统返回完全等效；
     *     带场景语义的（如「取消这一天的课」）不在删除之列。
     *   · U9：带 `keep:true` 的例外保留。「新建类型」那条「取消」需要它 ——
     *     既要有明确的返回入口，也要在返回时把用户已填的日程表单交还回去。
     *   · 按钮宽度由文字决定（CSS: flex:0 0 auto + nowrap），一行优先、放不下换第二行、间距 8px。
     */
    var actList = (opts.actions || []).filter(function (a) {
      if (a && a.keep === true) { return true; }
      var lb = String((a && a.label) || '').trim();
      return lb && lb !== '取消' && lb !== '关闭';
    });
    if (actList.length) {
      actions = el('<div class="modal-actions"></div>');
      for (var i = 0; i < actList.length; i++) {
        (function (a) {
          var b = el('<button class="btn ' + (a.kind || '') + '" type="button">' + U.escapeHtml(a.label) + '</button>');
          b.addEventListener('click', function () {
            AR.Bridge.haptic(a.kind === 'danger' ? 'warn' : 'light', false);
            a.onClick && a.onClick(closeModal);
          });
          actions.appendChild(b);
        })(actList[i]);
      }
      card.appendChild(actions);
    }
    root.appendChild(layerEl);
    root.hidden = false;
    root.classList.remove('closing');
    root.classList.add('open');
    /* 自动增强弹窗内所有日期/时间框为自绘选择器 */
    if (AR.Pickers && AR.Pickers.enhance) {
      try { AR.Pickers.enhance(card); } catch (eP) { }
    }
    var chromeStop = setupModalChrome(card, head, bodyNode, actions);
    var entry = {
      opts: opts,
      layerEl: layerEl,
      scrimEl: scrimEl,
      cardEl: card,
      chromeStop: chromeStop,
      parentFocus: parentFocus,
      aboveOverlay: aboveOverlay,
      _dismissed: false,
      closeTimer: null
    };
    modalStack.push(entry);
    syncTopModalId();
    syncModalRootLayer();
    if (typeof opts.onOpen === 'function') {
      try { opts.onOpen(card, layerEl); } catch (eO) { console.error('弹窗 onOpen 失败', eO); }
    }
    /* 全局首帧同步弹窗内分段滑块（在 chrome 测量与 topModalId 之后执行） */
    try { syncSegments(card); } catch (eS) { }
    syncSegmentsSoon(card);
    playModal(layerEl, card, 'in', scrimEl);
    try { card.focus({ preventScroll: true }); } catch (e) { }
    // 只震动、不再给卡片加视觉脉冲：脉冲的 scale 会和上面的进场动画抢 transform
    AR.Bridge.haptic('light', false);
    return {
      card: card,
      layer: layerEl,
      close: function () {
        var idx = modalStack.indexOf(entry);
        if (idx < 0) { return false; }
        if (idx === modalStack.length - 1) { return closeModal(); }
        modalStack.splice(idx, 1);
        disposeModalEntry(entry);
        syncTopModalId();
        syncModalRootLayer();
        return true;
      }
    };
  }

  function closeModal() {
    var root = $('modalRoot');
    if (!root || root.hidden || !modalStack.length) {
      if (root) { root.hidden = true; root.classList.remove('open', 'closing'); }
      return false;
    }
    var entry = modalStack.pop();
    var top = entry.opts;
    cancelModalInRaf(entry.layerEl);
    fireModalDismiss(entry);
    syncModalRootLayer();

    /* 若底层弹窗对应的对象已被删掉等原因失效，静默一并回收，不露出空壳 */
    var poppedDead = false;
    while (modalStack.length > 0) {
      var cand = modalStack[modalStack.length - 1];
      if (cand.opts && typeof cand.opts.entityAlive === 'function') {
        var alive = true;
        try { alive = !!cand.opts.entityAlive(); } catch (e0) { alive = true; }
        if (!alive) {
          modalStack.pop();
          disposeModalEntry(cand);
          poppedDead = true;
          continue;
        }
      }
      break;
    }
    if (poppedDead) { syncModalRootLayer(); }

    if (top && typeof top.onClose === 'function') {
      disposeModalEntry(entry);
      if (modalStack.length > 0) {
        exposeTopModalEntry(entry.parentFocus);
      } else {
        if (!root.querySelector('.modal-layer')) {
          root.classList.remove('open', 'closing');
          root.hidden = true;
        }
      }
      try { top.onClose(); } catch (e) { console.error('弹窗 onClose 失败', e); }
      if (root.hidden && !modalStack.length) {
        var pf0 = modalPrevFocus; modalPrevFocus = null;
        restoreFocus(pf0);
      }
      return true;
    }

    if (modalStack.length > 0) {
      exposeTopModalEntry(entry.parentFocus);
    } else {
      root.classList.remove('open');
      root.classList.add('closing');
    }
    playModal(entry.layerEl, entry.cardEl, 'out', entry.scrimEl);
    if (entry.closeTimer) { clearTimeout(entry.closeTimer); }
    entry.closeTimer = setTimeout(function () {
      entry.closeTimer = null;
      disposeModalEntry(entry);
      if (!modalStack.length && !root.querySelector('.modal-layer')) {
        root.classList.remove('open', 'closing');
        root.hidden = true;
        var pf = modalPrevFocus; modalPrevFocus = null;
        restoreFocus(pf);
      }
    }, modalDur('out') + 24);
    return true;
  }

  /**
   * 统一的危险操作二次确认。
   *   confirmDanger({ title, sub, text, okLabel, hold, closeParent, onOk })
   * hold 传毫秒数时，确认按钮变成「按住 N 秒」（进度条）——
   * 用于不可逆 / 敏感对象（星标日程删除等）。onOk 只在真正确认后调用。
   */
  function confirmDanger(opts) {
    opts = opts || {};
    var holdMs = Number(opts.hold) || 0;
    var body;
    if (holdMs > 0) {
      body = el('<div>'
        + '<p class="muted">' + U.escapeHtml(opts.text || '这个操作不可撤销。') + '</p>'
        + '<button class="hold-btn" type="button" id="dangerHold">'
        + '<span class="hold-fill"></span><span class="hold-label">按住 '
        + Math.round(holdMs / 1000) + ' 秒确认</span></button>'
        + '<p class="muted" id="dangerHoldTip">按住不放，进度条走满才会执行；中途松手自动取消。</p></div>');
    } else {
      body = el('<p class="muted">' + U.escapeHtml(opts.text || '这个操作不可撤销。') + '</p>');
    }
    var actions = [{
      label: '取消', onClick: function (c) {
        c();
        if (opts.onCancel) { opts.onCancel(); }
      }
    }];
    if (holdMs <= 0) {
      actions.push({
        label: opts.okLabel || '确认删除', kind: 'danger', onClick: function (c) {
          c();
          AR.Bridge.haptic('warn', false);
          if (opts.onOk) { opts.onOk(); }
          if (opts.closeParent && modalStack.length > 0) { closeModal(); }
        }
      });
    }
    openModal({ title: opts.title || '确认操作', sub: opts.sub || '', body: body, actions: actions });
    if (holdMs <= 0) { return; }
    var btn = body.querySelector('#dangerHold');
    var label = btn.querySelector('.hold-label');
    var tip = body.querySelector('#dangerHoldTip');
    var raf = null, startAt = 0, fired = false;
    var secs = Math.round(holdMs / 1000);
    var paint = function (p) {
      btn.style.setProperty('--hold', (p * 100).toFixed(1) + '%');
      var left = Math.max(0, Math.ceil((holdMs * (1 - p)) / 1000));
      label.textContent = p >= 1 ? '正在执行…' : ('按住 ' + secs + ' 秒确认' + (p > 0 ? '（' + left + '）' : ''));
    };
    var tick = function () {
      var p = Math.min(1, (Date.now() - startAt) / holdMs);
      paint(p);
      if (p >= 1) {
        if (!fired) {
          fired = true;
          closeModal();
          AR.Bridge.haptic('warn', false);
          if (opts.onOk) { opts.onOk(); }
          if (opts.closeParent && modalStack.length > 0) { closeModal(); }
        }
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    var start = function (ev) {
      if (fired) { return; }
      if (ev && ev.preventDefault) { ev.preventDefault(); }
      startAt = Date.now();
      btn.classList.add('holding');
      if (tip) { tip.textContent = '松开就会取消，坚持按住…'; }
      if (raf) { cancelAnimationFrame(raf); }
      raf = requestAnimationFrame(tick);
      AR.Bridge.haptic('light', btn);
    };
    var stop = function () {
      if (fired) { return; }
      if (raf) { cancelAnimationFrame(raf); raf = null; }
      btn.classList.remove('holding');
      paint(0);
      if (tip) { tip.textContent = '已取消，什么都没发生。'; }
    };
    btn.addEventListener('pointerdown', start);
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointerleave', stop);
    btn.addEventListener('pointercancel', stop);
    if (!window.PointerEvent) {
      btn.addEventListener('touchstart', start);
      btn.addEventListener('touchend', stop);
      btn.addEventListener('mousedown', start);
      btn.addEventListener('mouseup', stop);
    }
  }

  /* ══════════════════════════════════════════════════════════════
     单个时段编辑器（v0.2.0）
     今日页「最近的课」里的位置 / 节次 / 时间 / 老师 / 备注，
     以及周表里点课程块，都走这一个窗口：
       课程名 · 老师 · 地点 · 星期 · 节次 · 时间 · 单双周/周次 · 备注 · 颜色
     默认写回这门课的排课（所有周生效）；如果这一天本来就有
     「调课 / 换教室 / 换时间 / 补课」记录，顶部会出现范围开关，
     默认「仅这一次」，只改当天的这一节。
     ══════════════════════════════════════════════════════════════ */

  /** "张三、李四，王五" → ["张三","李四","王五"] */
  function splitTeacherNames(s) {
    return AR.Store.splitTeacherNames(s);
  }

  /**
   * 创建「单次 / 时段」快捷作用域滑块（默认始终选中 'once'）
   */
  function buildQuickScopeSeg(dayShort, weekdayName, allowBlock, onChange) {
    var wrap = el('<div class="field" style="margin-bottom:12px"><div class="segmented"></div></div>');
    var seg = wrap.querySelector('.segmented');
    var cur = 'once';
    var opts = allowBlock
      ? [{ k: 'once', t: '仅本次 · ' + dayShort }, { k: 'block', t: '仅' + weekdayName + '时段' }]
      : [{ k: 'once', t: '仅本次 · ' + dayShort }];
    for (var i = 0; i < opts.length; i++) {
      (function (o, idx) {
        var b = el('<button class="seg' + (idx === 0 ? ' active' : '') + '" type="button">' + U.escapeHtml(o.t) + '</button>');
        b.addEventListener('click', function () {
          if (cur === o.k) { return; }
          cur = o.k;
          var all = seg.querySelectorAll('.seg');
          for (var j = 0; j < all.length; j++) { all[j].classList.toggle('active', all[j] === b); }
          syncSegPill(seg, true);
          if (onChange) { onChange(cur); }
          AR.Bridge.haptic('light', b);
        });
        seg.appendChild(b);
      })(opts[i], i);
    }
    return { el: wrap, seg: seg, get: function () { return cur; } };
  }

  function openBlockEditor(item, opts) {
    opts = opts || {};
    var sem = AR.Store.currentSemester();
    var weekCount = sem ? sem.weekCount : 20;
    var periods = AR.Store.periodsOf(sem ? sem.id : null);
    var origBlock = item.block;
    var course = item.course;
    var day = item.date || new Date();
    var origRealBlock = AR.Store.blockById ? AR.Store.blockById(origBlock.id) : null;
    var hasOneOff = !origRealBlock || item.kind === 'makeup' || item.kind === 'add';
    var courseBlocks = AR.Store.blocksOfCourse ? AR.Store.blocksOfCourse(course.id) : (origRealBlock ? [origRealBlock] : []);
    var isMultiBlock = !hasOneOff && courseBlocks.length > 1;
    var activeBlock = origRealBlock || origBlock;
    // 始终默认落在「仅本次」，绝不记忆上次的整门课/时段选择
    var scope = 'once';
    var pickedColor = (item.src && item.src.color === 'override' && item.colorKey) ? item.colorKey : course.colorKey;
    var coursePickedColor = course.colorKey;
    var dayShort = (day.getMonth() + 1) + '/' + day.getDate();

    function periodDefault(idx, which) {
      for (var i = 0; i < periods.length; i++) {
        if (periods[i].index === Number(idx)) { return which === 'end' ? periods[i].end : periods[i].start; }
      }
      return '';
    }
    function periodOpts() {
      var out = [];
      for (var i = 0; i < periods.length; i++) {
        var p = periods[i];
        out.push({
          v: String(p.index), t: '第 ' + p.index + ' 节',
          sub: p.start && p.end ? (p.start + '-' + p.end) : ''
        });
      }
      return out;
    }

    var effPeriodStart = (item.override && item.override.newPeriodStart) || origBlock.periodStart || 1;
    var effPeriodEnd = (item.override && item.override.newPeriodEnd) || origBlock.periodEnd || effPeriodStart;
    var startPeriod = effPeriodStart;
    var endPeriod = effPeriodEnd;
    var curStart = item.start || origBlock.startTime || periodDefault(startPeriod, 'start');
    var curEnd = item.end || origBlock.endTime || periodDefault(endPeriod, 'end');
    var weekMode = (origBlock.weekMode === 'odd' || origBlock.weekMode === 'even' || origBlock.weekMode === 'custom')
      ? origBlock.weekMode : 'all';
    var weekText = AR.Store.weeksText ? AR.Store.weeksText(origBlock, weekCount) : '全周';

    var weekdayOpts = [];
    for (var w = 1; w <= 7; w++) { weekdayOpts.push({ v: String(w), t: U.WEEKDAY_NAMES[w] }); }

    var trackOpts = [{ v: '', t: '自动识别（按课程名）' }];
    if (AR.Palette) {
      for (var ti = 0; ti < AR.Palette.tracks.length; ti++) {
        trackOpts.push({ v: AR.Palette.tracks[ti].key, t: AR.Palette.tracks[ti].label });
      }
    }

    var swatchHtml = '';
    for (var pi = 0; pi < U.PALETTE.length; pi++) {
      swatchHtml += '<button type="button" class="swatch' + (U.PALETTE[pi].key === pickedColor ? ' active' : '')
        + '" data-color="' + U.PALETTE[pi].key + '" title="' + U.PALETTE[pi].name
        + '" style="background:' + U.PALETTE[pi].hex + '"></button>';
    }
    var customHex = AR.Util.cssColor(/^#[0-9a-fA-F]{6}$/.test(String(pickedColor)) ? pickedColor : '#5B8DEF');

    var teacherText = item.teachers.length
      ? item.teachers.map(function (t) { return t.name; }).join('、') : '';
    var origSessionName = itemTitle(item);

    function blockTeachersText(b) {
      var tids = (b && b.teacherCleared) ? [] : ((b && Array.isArray(b.teacherIds) && b.teacherIds.length) ? b.teacherIds : (course.teacherIds || []));
      var names = [];
      for (var i = 0; i < tids.length; i++) {
        var t = AR.Store.teacherById ? AR.Store.teacherById(tids[i]) : null;
        if (t && t.name) { names.push(t.name); }
      }
      return names.join('、');
    }
    function blockLocationText(b) {
      var lids = (b && b.locationIds && b.locationIds.length) ? b.locationIds : ((b && !b.locationCleared && course.defaultLocationId) ? [course.defaultLocationId] : []);
      var loc = lids.length && AR.Store.locationById ? AR.Store.locationById(lids[0]) : null;
      return (loc && loc.raw) ? loc.raw : '';
    }
    var sharedTeachersVal = '', sharedTeachersMixed = false;
    var sharedPlaceVal = '', sharedPlaceMixed = false;
    if (isMultiBlock) {
      sharedTeachersVal = blockTeachersText(courseBlocks[0]);
      sharedPlaceVal = blockLocationText(courseBlocks[0]);
      for (var mb = 1; mb < courseBlocks.length; mb++) {
        if (blockTeachersText(courseBlocks[mb]) !== sharedTeachersVal) { sharedTeachersMixed = true; }
        if (blockLocationText(courseBlocks[mb]) !== sharedPlaceVal) { sharedPlaceMixed = true; }
      }
      if (sharedTeachersMixed) { sharedTeachersVal = ''; }
      if (sharedPlaceMixed) { sharedPlaceVal = ''; }
    }
    var sharedTeachersDirty = false;
    var sharedPlaceDirty = false;

    // 顶部自适应作用域滑块（无顶部说明文字，统一在保存时二次确认）
    var scopeItems;
    if (hasOneOff) {
      scopeItems = [{ k: 'once', t: '仅本次 · ' + dayShort }];
    } else if (isMultiBlock) {
      scopeItems = [
        { k: 'once', t: '仅本次 · ' + dayShort },
        { k: 'block', t: '按时段每周' },
        { k: 'course', t: '整门课（共 ' + courseBlocks.length + ' 时段）' }
      ];
    } else {
      scopeItems = [
        { k: 'once', t: '仅本次 · ' + dayShort },
        { k: 'course', t: '整门课（每周）' }
      ];
    }
    var scopeBtnsHtml = '';
    for (var sbi = 0; sbi < scopeItems.length; sbi++) {
      scopeBtnsHtml += '<button type="button" class="seg' + (scopeItems[sbi].k === scope ? ' active' : '')
        + '" data-scope="' + scopeItems[sbi].k + '">' + U.escapeHtml(scopeItems[sbi].t) + '</button>';
    }

    var body = el('<div class="edit-form">'
      + '<div class="zone-tools editor-tools" id="ebTools">'
      + '<button class="chip-btn" type="button" data-act="cal">加入系统日历</button>'
      + '<button class="chip-btn" type="button" data-act="alarm">设置闹钟</button>'
      + '<button class="chip-btn" type="button" data-act="nav">打开导航</button>'
      + '</div>'
      + '<div class="segmented eb-scope-seg" id="ebScope">' + scopeBtnsHtml + '</div>'
      + '<div class="eb-slot-bar" id="ebSlotBar" hidden></div>'
      + '<div class="edit-grid">'
      + '<div class="field" id="ebNameField"><label class="field-label">课程名</label>'
      + '<input class="input" id="ebName" value="' + U.escapeHtml(origSessionName) + '">'
      + '<div class="muted" id="ebNameHint" style="margin-top:4px" hidden>改成已有课程名会自动合并，并统一成同一个颜色</div></div>'
      + '<div class="field" id="ebTeachersField"><label class="field-label">老师</label>'
      + '<input class="input" id="ebTeachers" placeholder="多个老师用、分隔" value="'
      + U.escapeHtml(teacherText) + '"></div>'
      + '<div class="field" id="ebPlaceField"><label class="field-label">地点</label>'
      + '<input class="input" id="ebPlace" placeholder="如：XX大学 信息楼 305" value="'
      + U.escapeHtml(item.location ? item.location.raw : '') + '"></div>'
      + '<div class="field" id="ebCourseTeachersField" hidden><label class="field-label">统一修改全课老师（可选）</label>'
      + '<input class="input" id="ebCourseTeachers" placeholder="' + (sharedTeachersMixed ? '各时段不同，留空保持各自不变' : '多个老师用、分隔') + '" value="'
      + U.escapeHtml(sharedTeachersVal) + '"></div>'
      + '<div class="field" id="ebCoursePlaceField" hidden><label class="field-label">统一修改全课地点（可选）</label>'
      + '<input class="input" id="ebCoursePlace" placeholder="' + (sharedPlaceMixed ? '各时段不同，留空保持各自不变' : '如：XX大学 信息楼 305') + '" value="'
      + U.escapeHtml(sharedPlaceVal) + '"></div>'
      + '<div class="field" id="ebWeekdayField"><label class="field-label">星期</label>'
      + '<div class="pick-slot" data-slot="weekday"></div></div>'
      + '<div class="field edit-span" id="ebPeriodsField"><label class="field-label">节次（第几节到第几节）</label>'
      + '<div class="row"><div class="pick-slot" style="flex:1 1 0" data-slot="pstart"></div>'
      + '<span class="muted edit-sep">到</span>'
      + '<div class="pick-slot" style="flex:1 1 0" data-slot="pend"></div></div></div>'
      + '<div class="field edit-span" id="ebTimeField"><label class="field-label">上课时间</label>'
      + '<div class="row"><input class="input" type="time" id="ebStart" style="flex:1 1 0" value="' + U.escapeHtml(curStart) + '">'
      + '<span class="muted edit-sep">到</span>'
      + '<input class="input" type="time" id="ebEnd" style="flex:1 1 0" value="' + U.escapeHtml(curEnd) + '"></div>'
      + '<div class="muted" style="margin-top:4px">跟着节次自动填；改了这里只影响当前范围，不动整张节次表</div></div>'
      + '<div class="field" id="ebWeekField" hidden><label class="field-label">上课周次</label>'
      + '<div class="row"><div class="pick-slot" style="flex:0 0 120px" data-slot="weekmode"></div>'
      + '<input class="input" id="ebWeeks" style="flex:1 1 150px" placeholder="例如 1-8,10,12" value="'
      + U.escapeHtml(weekMode === 'custom' ? weekText : '') + '"></div>'
      + '<div class="muted" style="margin-top:4px">单双周也可以配合周次范围，如选「单周」再填 1-16</div></div>'
      + '<div class="field edit-span" id="ebNoteField"><label class="field-label">本次备注 · 只改 ' + U.escapeHtml(dayShort) + ' 这一次</label>'
      + '<textarea class="input" id="ebNote" rows="3" placeholder="作业：习题 3-5&#10;复习第四章">'
      + U.escapeHtml(item.note || '') + '</textarea>'
      + '<div class="muted" style="margin-top:4px">每一行会自动变成今日页的一条作业</div></div>'
      + '<div class="field edit-span" id="ebNoteCourseField" hidden><label class="field-label">本课备注 · 这门课所有时段</label>'
      + '<textarea class="input" id="ebNoteCourse" rows="2" placeholder="例如：每次都要带计算器">'
      + U.escapeHtml(item.courseNote || '') + '</textarea></div>'
      + '<div class="field edit-span" id="ebColorField"><label class="field-label">课程颜色</label>'
      + '<div class="swatches" id="ebColors">' + swatchHtml + '</div>'
      + '<div class="row color-custom">'
      + '<button class="btn color-open" type="button" id="ebColorPick">'
      + '<span class="co-dot" id="ebColorDot" style="background:' + AR.Util.cssColor(customHex) + '"></span>打开色盘</button>'
      + '<span class="muted">饱和/明度方块 + 色相条，也能直接填 #RRGGBB</span></div></div>'
      + '<div class="field edit-span" id="ebTrackField" hidden><label class="field-label">课程类型（影响配色方案）</label>'
      + '<div class="pick-slot" data-slot="track"></div>'
      + '<div class="muted" style="margin-top:4px" id="ebTrackHint">当前识别为：'
      + (AR.Palette ? AR.Palette.trackLabel(AR.Palette.trackOf(item.course)) : '—')
      + '；在设置 → 课程与课表 里可以一键按类型重排颜色</div></div>'
      + '</div>'
      + '<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--divider);display:flex;justify-content:flex-end">'
      + '<button class="chip-btn" type="button" id="ebDelCourse" style="color:var(--danger);border-color:transparent;background:transparent">删除整门课…</button></div>'
      + '</div>');

    var ctIn = body.querySelector('#ebCourseTeachers');
    var cpIn = body.querySelector('#ebCoursePlace');
    if (ctIn) { ctIn.addEventListener('input', function () { sharedTeachersDirty = true; }); }
    if (cpIn) { cpIn.addEventListener('input', function () { sharedPlaceDirty = true; }); }

    (function wireEditorTools() {
      var tools = body.querySelector('#ebTools');
      if (!tools) { return; }
      var startMs = toMs(day, item.start);
      var endMs = toMs(day, item.end) || (startMs ? startMs + 45 * 60000 : null);
      var place = item.location ? item.location.raw : '';
      tools.querySelector('[data-act="cal"]').addEventListener('click', function () {
        if (!startMs) { toast('这节课还没有时间，先在下面设好节次'); return; }
        var at = remindAt(startMs);
        AR.Bridge.addCalendarEvent(itemTitle(item), place,
          'Allegro 课表 · ' + (item.periodLabel || '') + (item.note ? ' · ' + item.note : ''),
          at.ms, endMs || (startMs + 45 * 60000));
        AR.Bridge.haptic('medium', tools);
      });
      tools.querySelector('[data-act="alarm"]').addEventListener('click', function () {
        var at = remindAt(toMs(day, item.start) || Date.now());
        AR.Bridge.setAlarm(at.h, at.m, itemTitle(item) + (place ? ' ' + place : ''));
        AR.Bridge.haptic('medium', tools);
      });
      tools.querySelector('[data-act="nav"]').addEventListener('click', function () {
        var q = AR.Location.navQuery(place, S.settings).query;
        if (!q) { toast('这节课还没有地点'); return; }
        AR.Bridge.openMap(S.settings.integration.navApp, q, AR.Location.navWebUrl(q, S.settings.integration.navApp));
        AR.Bridge.haptic('medium', tools);
      });
    })();
    var ebDelCourse = body.querySelector('#ebDelCourse');
    if (ebDelCourse) {
      ebDelCourse.addEventListener('click', function () {
        AR.Bridge.haptic('warn', false);
        deleteCourse(course.id, { closeParent: true });
      });
    }

    function pEl(id) { return body.querySelector('#' + id); }

    function paintSwatches(colorKey) {
      var sbs = body.querySelectorAll('#ebColors .swatch');
      for (var q = 0; q < sbs.length; q++) {
        sbs[q].classList.toggle('active', String(sbs[q].getAttribute('data-color')).toLowerCase() === String(colorKey).toLowerCase());
      }
      var dot = body.querySelector('#ebColorDot');
      if (dot && /^#[0-9a-fA-F]{6}$/.test(String(colorKey))) { dot.style.background = colorKey; }
    }

    function populateFromActiveBlock() {
      if (!activeBlock) { return; }
      var tIn = body.querySelector('#ebTeachers');
      var pIn = body.querySelector('#ebPlace');
      if (tIn) { tIn.value = blockTeachersText(activeBlock); }
      if (pIn) { pIn.value = blockLocationText(activeBlock); }
      var wdEl = pEl('ebWeekday');
      if (wdEl) { setPickerValue(wdEl, String(activeBlock.weekday || 1)); }
      var psEl = pEl('ebPStart'), peEl = pEl('ebPEnd');
      if (psEl) { setPickerValue(psEl, String(activeBlock.periodStart || 1)); }
      if (peEl) { setPickerValue(peEl, String(activeBlock.periodEnd || activeBlock.periodStart || 1)); }
      var sIn = body.querySelector('#ebStart'), eIn = body.querySelector('#ebEnd');
      if (sIn) { sIn.value = activeBlock.startTime || periodDefault(activeBlock.periodStart || 1, 'start'); }
      if (eIn) { eIn.value = activeBlock.endTime || periodDefault(activeBlock.periodEnd || activeBlock.periodStart || 1, 'end'); }
      var wmEl = pEl('ebWeekMode');
      var bm = (activeBlock.weekMode === 'odd' || activeBlock.weekMode === 'even' || activeBlock.weekMode === 'custom')
        ? activeBlock.weekMode : 'all';
      if (wmEl) { setPickerValue(wmEl, bm); }
      var wkIn = body.querySelector('#ebWeeks');
      if (wkIn) { wkIn.value = bm === 'custom' ? (AR.Store.weeksText ? AR.Store.weeksText(activeBlock, weekCount) : '') : ''; }
    }

    function renderSlotBar() {
      var bar = body.querySelector('#ebSlotBar');
      if (!bar) { return; }
      bar.innerHTML = '';
      if (!(isMultiBlock && scope === 'block')) {
        bar.hidden = true;
        return;
      }
      bar.hidden = false;
      for (var bi = 0; bi < courseBlocks.length; bi++) {
        (function (b) {
          var lbl = (U.WEEKDAY_NAMES[b.weekday] || '周?') + ' ' + (b.periodStart || '?') + '-' + (b.periodEnd || b.periodStart || '?') + '节';
          var chip = el('<button type="button" class="eb-slot-chip' + (activeBlock && b.id === activeBlock.id ? ' active' : '') + '">'
            + U.escapeHtml(lbl) + '</button>');
          chip.addEventListener('click', function () {
            activeBlock = b;
            populateFromActiveBlock();
            renderSlotBar();
            updateActionButtons();
            AR.Bridge.haptic('light', chip);
          });
          bar.appendChild(chip);
        })(courseBlocks[bi]);
      }
    }

    function showEl(id, vis) {
      var elNode = body.querySelector('#' + id);
      if (elNode) { elNode.hidden = !vis; }
    }

    function deleteButtonLabel() {
      if (scope === 'once') {
        return (hasOneOff || item.kind === 'moved-in') ? '删除这一次课' : '取消这一天的课';
      }
      if (scope === 'block' || (scope === 'course' && !isMultiBlock)) {
        var wdName = activeBlock ? (U.WEEKDAY_NAMES[activeBlock.weekday] || '') : '';
        return wdName ? ('删除' + wdName + '时段') : '删除这个每周时段';
      }
      return '删除整门课（共 ' + courseBlocks.length + ' 时段）';
    }

    function updateActionButtons() {
      var saveBtn = document.querySelector('#modalCard .modal-actions .btn.primary');
      if (saveBtn) {
        saveBtn.textContent = scope === 'once' ? '保存本次'
          : (scope === 'block' ? '保存该时段' : '保存整门课');
      }
      var delBtn = document.querySelector('#modalCard .modal-actions .btn.danger');
      if (delBtn) { delBtn.textContent = deleteButtonLabel(); }
    }

    var scopeBtns = body.querySelectorAll('#ebScope .seg');
    function applyScope(next) {
      scope = next;
      for (var i = 0; i < scopeBtns.length; i++) {
        scopeBtns[i].classList.toggle('active', scopeBtns[i].getAttribute('data-scope') === scope);
      }
      var ebSeg = body.querySelector('#ebScope'); if (ebSeg) { syncSegPill(ebSeg, !!(ebSeg.isConnected && ebSeg.offsetWidth)); }

      var isOnce = (scope === 'once');
      var isBlk = (scope === 'block');
      var isCrs = (scope === 'course');
      var isCrsMulti = (isCrs && isMultiBlock);
      var isCrsSingle = (isCrs && !isMultiBlock);

      showEl('ebNameField', isOnce || isCrs);
      showEl('ebNameHint', isCrs);
      showEl('ebTeachersField', isOnce || isBlk || isCrsSingle);
      showEl('ebPlaceField', isOnce || isBlk || isCrsSingle);
      showEl('ebCourseTeachersField', isCrsMulti);
      showEl('ebCoursePlaceField', isCrsMulti);
      showEl('ebWeekdayField', isOnce || isBlk || isCrsSingle);
      showEl('ebPeriodsField', isOnce || isBlk || isCrsSingle);
      showEl('ebTimeField', isOnce || isBlk || isCrsSingle);
      showEl('ebWeekField', isBlk || isCrsSingle);
      showEl('ebNoteField', isOnce);
      showEl('ebNoteCourseField', isCrs);
      showEl('ebColorField', isOnce || isCrs);
      showEl('ebTrackField', isCrs);

      var nameIn = body.querySelector('#ebName');
      if (nameIn) { nameIn.value = isOnce ? origSessionName : course.name; }
      paintSwatches(isOnce ? pickedColor : coursePickedColor);

      if (isBlk || isCrsSingle) {
        if (!activeBlock && origRealBlock) { activeBlock = origRealBlock; }
        populateFromActiveBlock();
      } else if (isOnce) {
        var tIn = body.querySelector('#ebTeachers');
        var pIn = body.querySelector('#ebPlace');
        if (tIn) { tIn.value = teacherText; }
        if (pIn) { pIn.value = item.location ? item.location.raw : ''; }
        var wdEl = pEl('ebWeekday');
        if (wdEl) { setPickerValue(wdEl, String(U.weekdayOf(day) || origBlock.weekday || 1)); }
        var psEl = pEl('ebPStart'), peEl = pEl('ebPEnd');
        if (psEl) { setPickerValue(psEl, String(startPeriod)); }
        if (peEl) { setPickerValue(peEl, String(endPeriod)); }
        var sIn = body.querySelector('#ebStart'), eIn = body.querySelector('#ebEnd');
        if (sIn) { sIn.value = curStart; }
        if (eIn) { eIn.value = curEnd; }
      }
      renderSlotBar();
      updateActionButtons();
    }
    for (var si = 0; si < scopeBtns.length; si++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          applyScope(btn.getAttribute('data-scope'));
          AR.Bridge.haptic('light', btn);
        });
      })(scopeBtns[si]);
    }

    var swatchBtns = body.querySelectorAll('#ebColors .swatch');
    for (var sj = 0; sj < swatchBtns.length; sj++) {
      (function (sw) {
        sw.addEventListener('click', function () {
          var ck = sw.getAttribute('data-color');
          if (scope === 'once') { pickedColor = ck; } else { coursePickedColor = ck; }
          paintSwatches(ck);
          AR.Bridge.haptic('light', sw);
        });
      })(swatchBtns[sj]);
    }
    var colorPick = body.querySelector('#ebColorPick');
    if (colorPick) {
      colorPick.addEventListener('click', function () {
        openColorPicker((scope === 'once' ? pickedColor : coursePickedColor) || item.color, function (hex) {
          if (scope === 'once') { pickedColor = hex; } else { coursePickedColor = hex; }
          paintSwatches(hex);
          AR.Bridge.haptic('light', colorPick);
        });
      });
    }

    function bindTrackHint() {
      var trackSel = pEl('ebTrack');
      if (!trackSel || trackSel.__hintBound) { return; }
      trackSel.__hintBound = true;
      trackSel.addEventListener('change', function () {
        var hint = body.querySelector('#ebTrackHint');
        var auto = AR.Palette ? AR.Palette.trackLabel(AR.Palette.inferTrack(course.name)) : '—';
        var picked = trackSel.value ? AR.Palette.trackLabel(trackSel.value) : '自动识别（' + auto + '）';
        if (hint) { hint.textContent = '当前识别为：' + picked + '；保存后按这个类型参与配色'; }
        AR.Bridge.haptic('light', trackSel);
      });
    }

    function syncTimes() {
      var ps = pEl('ebPStart'), pe = pEl('ebPEnd');
      var s = periodDefault(ps ? ps.value : '', 'start');
      var e = periodDefault(pe ? pe.value : '', 'end');
      var sIn = body.querySelector('#ebStart'), eIn = body.querySelector('#ebEnd');
      if (s && sIn) { sIn.value = s; }
      if (e && eIn) { eIn.value = e; }
    }
    function bindPeriodSync() {
      var ps = pEl('ebPStart'), pe = pEl('ebPEnd');
      if (ps && !ps.__syncBound) { ps.__syncBound = true; ps.addEventListener('change', syncTimes); }
      if (pe && !pe.__syncBound) { pe.__syncBound = true; pe.addEventListener('change', syncTimes); }
    }

    function parseWeekSelection() {
      var modeEl = pEl('ebWeekMode');
      var modeSel = (modeEl && modeEl.value) || 'all';
      var weeksRaw = (body.querySelector('#ebWeeks').value || '').trim();
      if (modeSel === 'custom') {
        return { ok: true, wk: AR.Store.parseWeeksText(weeksRaw, weekCount) };
      }
      if (modeSel === 'odd' || modeSel === 'even') {
        var parsed = AR.Store.parseWeeksText(weeksRaw, weekCount);
        if (parsed.weekMode === 'custom') {
          var filtered = [];
          for (var q = 0; q < parsed.weeks.length; q++) {
            if ((modeSel === 'odd') === (parsed.weeks[q] % 2 === 1)) { filtered.push(parsed.weeks[q]); }
          }
          if (!filtered.length) {
            return { ok: false, message: '所填周次范围里没有' + (modeSel === 'odd' ? '单周' : '双周') + '，请检查周次设置' };
          }
          return { ok: true, wk: { weekMode: 'custom', weeks: filtered } };
        }
        return { ok: true, wk: { weekMode: modeSel, weeks: [] } };
      }
      if (weeksRaw) {
        return { ok: true, wk: AR.Store.parseWeeksText(weeksRaw, weekCount) };
      }
      return { ok: true, wk: { weekMode: 'all', weeks: [] } };
    }

    function confirmSaveModal(cOpts) {
      var cBody = el('<p style="margin:0;line-height:1.6">' + U.escapeHtml(cOpts.text) + '</p>');
      openModal({
        title: cOpts.title,
        sub: cOpts.sub || '',
        body: cBody,
        actions: [
          { label: '取消', onClick: function (c) { c(); } },
          { label: '确认保存', kind: 'primary', onClick: function (c) { c(); cOpts.onOk(); } }
        ]
      });
    }

    function finishSave(msg) {
      AR.Bridge.haptic('medium', $('modalCard'));
      if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
      else {
        renderToday();
        if (currentView === 'week') { renderWeek(); }
      }
      toast(msg);
    }

    function doSave(close) {
      var nameInput = body.querySelector('#ebName');
      var name = nameInput ? (nameInput.value || '').trim() : course.name;
      if ((scope === 'once' || scope === 'course') && !name) {
        toast('课程名不能为空');
        if (nameInput) { nameInput.focus(); }
        return;
      }

      var tNames = splitTeacherNames(body.querySelector('#ebTeachers').value);
      var placeRaw = (body.querySelector('#ebPlace').value || '').trim();
      var wdEl = pEl('ebWeekday'), psEl = pEl('ebPStart'), peEl = pEl('ebPEnd');
      var weekday = Number(wdEl ? wdEl.value : 0) || (activeBlock && activeBlock.weekday) || 1;
      var pStart = Number(psEl && psEl.value) || startPeriod;
      var pEnd = Number(peEl && peEl.value) || pStart;
      if (pEnd < pStart) { var tmp = pStart; pStart = pEnd; pEnd = tmp; }
      var startT = (body.querySelector('#ebStart').value || '').trim();
      var endT = (body.querySelector('#ebEnd').value || '').trim();
      var defStart = periodDefault(pStart, 'start');
      var defEnd = periodDefault(pEnd, 'end');
      var customStart = (startT && startT !== defStart) ? startT : '';
      var customEnd = (endT && endT !== defEnd) ? endT : '';
      var note = body.querySelector('#ebNote').value || '';
      var noteCourseEl = body.querySelector('#ebNoteCourse');
      var noteCourse = noteCourseEl ? (noteCourseEl.value || '') : (course.note || '');
      var trackNow = pEl('ebTrack');
      var trackVal = trackNow ? (trackNow.value || '') : (course.track || '');

      if (scope === 'once') {
        var origKey = U.dateKey(day);
        var moved = weekday !== U.weekdayOf(day);
        var targetKey = moved ? U.dateKey(U.addDays(U.mondayOf(day), weekday - 1)) : origKey;
        confirmSaveModal({
          title: '确认保存本次课改动？',
          sub: name + ' · ' + dayShort,
          text: '仅影响 ' + dayShort + ' 这一节，不影响其他周。',
          onOk: function () {
            var r = AR.CourseEdit.editSession({
              courseId: course.id,
              blockId: item.blockId || (origBlock && origBlock.id) || '',
              dateKey: origKey,
              overrideId: (item.override && item.override.id) || '',
              kind: item.kind
            }, {
              name: name,
              colorKey: pickedColor,
              dateKey: targetKey,
              periodStart: pStart,
              periodEnd: pEnd,
              startTime: customStart,
              endTime: customEnd,
              locationRaw: placeRaw,
              teacherNames: tNames,
              note: note
            });
            if (!r || !r.ok) { toast((r && r.message) || '保存失败'); return; }
            close();
            finishSave('已保存本次改动：' + name);
          }
        });
        return;
      }

      var wkRes = parseWeekSelection();
      if (!wkRes.ok && (scope === 'block' || !isMultiBlock)) {
        toast(wkRes.message || '请检查周次设置');
        return;
      }
      var wk = wkRes.wk || { weekMode: 'all', weeks: [] };

      if (scope === 'block') {
        if (!activeBlock || !activeBlock.id) { toast('找不到这个每周时段'); return; }
        var slotLabel = (U.WEEKDAY_NAMES[activeBlock.weekday] || '周?') + ' 第' + (activeBlock.periodStart || '?') + '-' + (activeBlock.periodEnd || activeBlock.periodStart || '?') + '节';
        confirmSaveModal({
          title: '确认保存到「' + slotLabel + '」每周时段？',
          sub: course.name,
          text: '将影响该每周时段的所有周次，不影响这门课的其他时段。',
          onOk: function () {
            var r = AR.CourseEdit.editBlock(activeBlock.id, {
              weekday: weekday,
              periodStart: pStart,
              periodEnd: pEnd,
              startTime: customStart,
              endTime: customEnd,
              weekMode: wk.weekMode,
              weeks: wk.weeks,
              locationRaw: placeRaw,
              teacherNames: tNames
            }, {
              clearDayOverrideFieldsForDate: (origRealBlock && activeBlock.id === origRealBlock.id) ? U.dateKey(day) : ''
            });
            if (!r || !r.ok) { toast((r && r.message) || '保存失败'); return; }
            close();
            finishSave('已更新每周时段：' + slotLabel);
          }
        });
        return;
      }

      var willMerge = false;
      if (name !== course.name) {
        var allCs = AR.Store.courseList ? AR.Store.courseList() : [];
        for (var ci = 0; ci < allCs.length; ci++) {
          var cand = allCs[ci];
          if (cand && cand.id !== course.id && cand.name === name && String(cand.semesterId || '') === String(course.semesterId || '')) {
            willMerge = true;
            break;
          }
        }
      }
      var nSlots = Math.max(1, courseBlocks.length);
      var cText = isMultiBlock
        ? ('将同时作用于这门课的全部 ' + nSlots + ' 个时段。')
        : '将同时更新这门课与它的每周时段。';
      if (willMerge) {
        cText += ' 课名与已有课程「' + name + '」相同，保存后将合并为一门课。';
      }
      confirmSaveModal({
        title: isMultiBlock ? ('确认保存到整门课（共 ' + nSlots + ' 个时段）？') : '确认保存到整门课？',
        sub: name,
        text: cText,
        onOk: function () {
          var cPatch = {
            name: name,
            colorKey: coursePickedColor,
            track: trackVal,
            note: noteCourse
          };
          var cOpts = {};
          if (isMultiBlock) {
            if (sharedTeachersDirty) {
              cPatch.teacherNames = splitTeacherNames(ctIn ? ctIn.value : '');
              cOpts.applyTeachersToAllBlocks = true;
            }
            if (sharedPlaceDirty) {
              cPatch.locationRaw = (cpIn ? cpIn.value : '').trim();
              cOpts.applyLocationToAllBlocks = true;
            }
          }
          var rc = AR.CourseEdit.editCourse(course.id, cPatch, cOpts);
          if (!rc || !rc.ok) { toast((rc && rc.message) || '保存失败'); return; }
          if (!isMultiBlock && activeBlock && activeBlock.id) {
            var rb = AR.CourseEdit.editBlock(activeBlock.id, {
              weekday: weekday,
              periodStart: pStart,
              periodEnd: pEnd,
              startTime: customStart,
              endTime: customEnd,
              weekMode: wk.weekMode,
              weeks: wk.weeks,
              locationRaw: placeRaw,
              teacherNames: tNames
            }, {
              clearDayOverrideFieldsForDate: U.dateKey(day)
            });
            if (!rb || !rb.ok) { toast((rb && rb.message) || '时段保存失败'); return; }
          }
          close();
          finishSave(rc.merged ? ('已合并到：' + name) : ('已保存整门课：' + name));
        }
      });
    }

    (function fillPickers() {
      function slotOf(name) { return body.querySelector('[data-slot="' + name + '"]'); }
      var node;
      node = slotOf('weekday');
      if (node) {
        node.appendChild(pickerTrigger({
          id: 'ebWeekday', value: String(U.weekdayOf(day) || origBlock.weekday || 1), options: weekdayOpts, title: '星期'
        }));
      }
      var periodList = periodOpts();
      node = slotOf('pstart');
      if (node) {
        node.appendChild(pickerTrigger({
          id: 'ebPStart', value: String(startPeriod), options: periodList, title: '开始节次',
          sub: '节次时间在 设置 → 课程与课表 → 节次时间 里统一改',
          onPick: function (v) {
            var pe = body.querySelector('#ebPEnd');
            if (pe && Number(pe.value) < Number(v)) { setPickerValue(pe, v); }
          }
        }));
      }
      node = slotOf('pend');
      if (node) {
        node.appendChild(pickerTrigger({
          id: 'ebPEnd', value: String(endPeriod), options: periodList, title: '结束节次'
        }));
      }
      node = slotOf('weekmode');
      if (node) {
        node.appendChild(pickerTrigger({
          id: 'ebWeekMode', value: weekMode, title: '单双周',
          options: [
            { v: 'all', t: '每周' }, { v: 'odd', t: '单周' },
            { v: 'even', t: '双周' }, { v: 'custom', t: '自定义' }
          ]
        }));
      }
      node = slotOf('track');
      if (node) {
        node.appendChild(pickerTrigger({
          id: 'ebTrack', value: String(item.course.track || ''), options: trackOpts,
          title: '课程类型', sub: '影响配色方案：文 / 理 / 公共 / 体育 各成一套色系'
        }));
      }
      bindPeriodSync();
      bindTrackHint();
    })();

    var latestOp = (AR.History && AR.History.latestOpForCourse) ? AR.History.latestOpForCourse(course.id) : null;
    var undoAction = latestOp ? [{
      label: '撤回上次修改',
      onClick: function (close) {
        close();
        AR.History.undoOp(latestOp.id).then(function (r) {
          if (r && r.needConfirm) {
            confirmDanger({
              title: '该记录后续又有新改动',
              sub: latestOp.title || '',
              text: '强制撤销将覆盖后续改动，且不影响其他无关数据。',
              okLabel: '仍强制撤销',
              onOk: function () {
                AR.History.undoOp(latestOp.id, { force: true }).then(function () {
                  if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
                  toast('已撤回上次修改');
                });
              }
            });
            return;
          }
          if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
          toast(r && r.ok ? '已撤回上次修改' : ((r && r.message) || '撤回失败'));
        });
      }
    }] : [];

    var shiftAction = [{
      label: '调到另一天',
      onClick: function () {
        openCourseShiftModal(item, {
          onDone: function () { closeModal(); }
        });
      }
    }];

    openModal({
      title: '编辑课程',
      sub: origSessionName + ' · ' + U.WEEKDAY_NAMES[U.weekdayOf(day)] + ' ' + dayShort
        + ' · ' + (item.periodLabel || ''),
      body: body,
      wide: true,
      entityAlive: function () {
        var c2 = AR.Store.courseById ? AR.Store.courseById(course.id) : null;
        return !!(c2 && !c2.deletedAt);
      },
      actions: [
        {
          label: deleteButtonLabel(),
          kind: 'danger',
          onClick: function () {
            if (scope === 'course' && isMultiBlock) {
              deleteCourse(course.id, { closeParent: true });
              return;
            }
            if (scope === 'once') {
              var isSingle = hasOneOff || item.kind === 'moved-in';
              var dateKeyNow = U.dateKey(day);
              confirmDanger({
                title: isSingle ? '删除这一次课？' : ('取消 ' + dayShort + ' 这一次课？'),
                sub: origSessionName + ' · ' + U.WEEKDAY_NAMES[U.weekdayOf(day)] + ' ' + dayShort,
                text: isSingle
                  ? '删除本次调入或加课记录，5 秒内可撤销。'
                  : '仅取消当天的这一节，其他周不受影响。之后可在「回收站」或「课程管理」随时恢复。',
                okLabel: isSingle ? '确认删除' : '取消这一天',
                closeParent: true,
                onOk: function () {
                  var cr = AR.CourseEdit.cancelSession({
                    courseId: course.id,
                    blockId: item.blockId || (origBlock && origBlock.id) || '',
                    dateKey: dateKeyNow,
                    overrideId: (item.override && item.override.id) || '',
                    kind: item.kind
                  });
                  AR.Bridge.haptic('warn', false);
                  if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
                  else { renderToday(); if (currentView === 'week') { renderWeek(); } refreshHomework(); }
                  toastUndo(isSingle ? '已删除这一次课' : ('已取消 ' + dayShort + ' 的课'), '撤销', function () {
                    if (cr && cr.opId && AR.History && AR.History.undoOp) {
                      AR.History.undoOp(cr.opId, { force: true }).then(function () {
                        if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
                      });
                    }
                  });
                }
              });
              return;
            }
            if (!activeBlock || !activeBlock.id) { return; }
            var delLbl = deleteButtonLabel();
            confirmDanger({
              title: delLbl + '？',
              sub: course.name,
              text: '这个每周时段的所有周都会删掉（其他时段不动）。5 秒内可撤销，之后也能在回收站恢复。',
              okLabel: '确认删除',
              closeParent: true,
              onOk: function () {
                var dr = AR.CourseEdit.deleteBlock(activeBlock.id);
                AR.Bridge.haptic('warn', false);
                if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
                else { renderToday(); if (currentView === 'week') { renderWeek(); } refreshHomework(); }
                toastUndo('已' + delLbl, '撤销', function () {
                  if (dr && dr.opId && AR.History && AR.History.undoOp) {
                    AR.History.undoOp(dr.opId, { force: true }).then(function () {
                      if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
                    });
                  }
                });
              }
            });
          }
        },
        {
          label: '保存本次', kind: 'primary',
          onClick: function (close) { doSave(close); }
        },
        { label: '取消', onClick: function (close) { close(); } }
      ].concat(shiftAction).concat(undoAction)
    });
    applyScope(scope);
    var focusEl = opts.focus === 'time' ? body.querySelector('#ebStart')
      : (opts.focus === 'period' ? pEl('ebPStart') : null);
    if (focusEl) { try { focusEl.focus(); } catch (e) { } }
  }

  function openCourseModal(item, opts) {
    opts = opts || {};
    var sem = AR.Store.currentSemester();
    var bodyBox = el('<div></div>');
    var placeRaw = '';
    function renderDetail() {
      var fresh = null;
      if (item.date && AR.Schedule && AR.Schedule.dayItems) {
        var list = AR.Schedule.dayItems(item.date, sem);
        for (var i = 0; i < list.length; i++) {
          if ((item.override && list[i].override && list[i].override.id === item.override.id)
            || (!item.override && list[i].blockId === item.blockId && list[i].kind === item.kind)) {
            fresh = list[i]; break;
          }
        }
      }
      if (fresh) { item = fresh; }
      placeRaw = (item.location && item.location.raw) ? String(item.location.raw).trim() : '';
      var h = '<div class="detail-grid">'
        + '<div class="detail-key">时间</div><div class="detail-val">' + U.WEEKDAY_NAMES[U.weekdayOf(item.date)] + ' '
        + U.escapeHtml(fmtRange(item)) + '（' + U.escapeHtml(item.periodLabel) + '）</div>'
        + '<div class="detail-key">周次</div><div class="detail-val">' + U.escapeHtml(AR.Schedule.weeksLabel(item.block, sem ? sem.weekCount : 20)) + '</div>'
        + '<div class="detail-key">老师</div><div class="detail-val">' + U.escapeHtml(item.teachers.map(function (t) { return t.name; }).join('、') || '—') + '</div>'
        + '<div class="detail-key">地点</div><div class="detail-val">' + U.escapeHtml(placeRaw || '—') + '</div>'
        + '<div class="detail-key">备注</div><div class="detail-val">' + U.escapeHtml(item.note || '—') + '</div>'
        + (item.courseNote
          ? '<div class="detail-key">本课备注</div><div class="detail-val">' + U.escapeHtml(item.courseNote) + '</div>'
          : '')
        + '</div>';
      h += opts.readOnly
        ? '<div class="muted" style="margin-top:14px">只读查看 · 要改这节课，到「今日日程」或「周表」里点它。</div>'
        : '<div class="muted" style="margin-top:14px">课程名、颜色、单双周、本课备注等都能在「编辑课程」里改。</div>';
      var detSlot = bodyBox.querySelector('.cm-detail-slot');
      if (detSlot) { detSlot.innerHTML = h; }
      var titleEl = document.querySelector('#modalCard .modal-title');
      if (titleEl && titleEl.lastChild && titleEl.lastChild.nodeType === 3) {
        titleEl.lastChild.nodeValue = itemTitle(item);
      }
    }
    bodyBox.appendChild(el('<div class="cm-detail-slot"></div>'));
    renderDetail();

    var openNav = function () {
      var q = AR.Location.navQuery(placeRaw, S.settings).query;
      if (!q) { toast('这节课还没有地点'); return; }
      AR.Bridge.openMap(S.settings.integration.navApp, q, AR.Location.navWebUrl(q, S.settings.integration.navApp));
    };
    var actions = [];
    if (opts.readOnly) {
      if (placeRaw) {
        actions.push(
          { label: '打开导航', kind: 'primary', onClick: openNav },
          { label: '复制地点', onClick: function () { AR.Bridge.copy(placeRaw); } }
        );
      }
    } else {
      actions.push({ label: '编辑课程', kind: 'primary', onClick: function () { openBlockEditor(item); } });
      if (placeRaw) { actions.push({ label: '打开导航', onClick: openNav }); }
      actions.push({ label: '编辑备注', onClick: function () { openNoteModal(item, 'once'); } });
    }
    var courseId = item.courseId || (item.course && item.course.id);
    if (courseId && !opts.readOnly) {
      bodyBox.appendChild(leadChipsRow('提醒（整门课）', [
        { k: null, t: '跟随全局' },
        { k: 5, t: '提前 5' },
        { k: 10, t: '提前 10' },
        { k: 20, t: '提前 20' },
        { k: 30, t: '提前 30' },
        { k: -1, t: '关闭' }
      ], function () {
        var o = AR.Store.notifOverrides();
        var rec = o.courses[courseId];
        if (rec && typeof rec.leadMin === 'number' && isFinite(rec.leadMin)) { return rec.leadMin; }
        return null;
      }, function (v) {
        var o = AR.Store.notifOverrides();
        if (v === null) { delete o.courses[courseId]; }
        else { o.courses[courseId] = { leadMin: v }; }
        AR.Store.save(true);
        if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); }
      }));
      var delBar = el('<div style="margin-top:14px;padding-top:10px;border-top:1px solid var(--divider);display:flex;justify-content:flex-end">'
        + '<button class="chip-btn" type="button" style="color:var(--danger);border-color:transparent;background:transparent">删除这门课…</button></div>');
      delBar.querySelector('button').addEventListener('click', function () {
        AR.Bridge.haptic('warn', false);
        deleteCourse(item.course.id, { closeParent: true });
      });
      bodyBox.appendChild(delBar);
    }
    var courseColor = item.color || (item.course ? U.colorHex(item.course.colorKey) : '');
    openModal({
      title: itemTitle(item),
      titleDot: courseColor,
      sub: opts.readOnly ? '课程详情 · 只读' : '课程详情',
      body: bodyBox,
      actions: actions,
      onResume: function () { renderDetail(); },
      entityAlive: courseId ? function () {
        var c2 = AR.Store.courseById ? AR.Store.courseById(courseId) : null;
        return !!(c2 && !c2.deletedAt);
      } : null
    });
  }

  function deleteCourse(courseId, opts) {
    var c = null;
    for (var i = 0; i < S.courses.length; i++) { if (S.courses[i].id === courseId) { c = S.courses[i]; } }
    confirmDanger({
      title: '删除这门课？', sub: c ? c.name : '',
      text: '这门课的所有时段和单次调整会一起移入回收站，5 秒内可撤销，之后也能在回收站恢复。',
      okLabel: '确认删除',
      closeParent: !!(opts && opts.closeParent),
      onOk: function () {
        if (AR.CourseEdit && AR.CourseEdit.deleteCourse) { AR.CourseEdit.deleteCourse(courseId); }
        else if (AR.Store.removeCourse) { AR.Store.removeCourse(courseId); }
        AR.Bridge.haptic('warn', $('zoneNext'));
        if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
        else { renderToday(); renderWeek(); refreshHomework(); }
        if (opts && opts.onDone) { opts.onDone(true); }
        toastUndo('已删除课程' + (c ? '：' + c.name : ''), '撤销', function () {
          AR.Store.restore('courses', courseId);
          if (AR.Panels && AR.Panels.refreshAll) { AR.Panels.refreshAll(); }
          else { renderToday(); renderWeek(); refreshHomework(); }
          if (opts && opts.onDone) { opts.onDone(false); }
        });
      }
    });
  }

  /* 位置模块 */
  function openLocationModal(item) {
    var body = el('<div></div>');
    var raw = '', nav = null;
    function paintLoc() {
      raw = item.location ? item.location.raw : '';
      nav = AR.Location.navQuery(raw, S.settings);
      body.innerHTML = '';
      body.appendChild(el('<div class="detail-grid">'
        + '<div class="detail-key">原始地点</div><div class="detail-val">' + U.escapeHtml(raw || '未填写') + '</div>'
        + '<div class="detail-key">裁剪后</div><div class="detail-val">' + U.escapeHtml(nav.trimmed || '—') + '</div>'
        + '<div class="detail-key">解析</div><div class="detail-val">'
        + (nav.steps.length ? nav.steps.map(function (s) { return U.escapeHtml(s); }).join(' · ') : '未做调整') + '</div>'
        + '</div>'));
      body.appendChild(el('<div class="field" style="margin-top:14px"><label class="field-label">最终导航查询词（可修改）</label>'
        + '<input class="input" id="navQueryInput" value="' + U.escapeHtml(nav.query) + '"></div>'));
      if (nav.online) {
        body.appendChild(el('<div class="issue info"><span class="msg">识别为线上课程，按规则不打开地图，可复制会议信息。</span></div>'));
      }
      body.appendChild(el('<div class="muted" style="margin-top:8px">导航偏好：'
        + navAppName(S.settings.integration.navApp) + '（可在 设置 → 课程与课表 → 校园与导航 修改）</div>'));
    }
    paintLoc();

    openModal({
      title: '位置',
      sub: itemTitle(item),
      body: body,
      onResume: function () { paintLoc(); },
      actions: [
        { label: '复制地址', onClick: function () { AR.Bridge.copy(raw || nav.query); } },
        {
          label: '打开导航', kind: 'primary', onClick: function () {
            var q = ($('navQueryInput') && $('navQueryInput').value || '').trim() || nav.query;
            if (!q) { toast('请先填写地点'); return; }
            if (nav.online && S.settings.integration.onlineTreatAsNoNav) { toast('线上课程不导航，已复制'); AR.Bridge.copy(raw); return; }
            AR.Bridge.openMap(S.settings.integration.navApp, q, AR.Location.navWebUrl(q, S.settings.integration.navApp));
          }
        },
        { label: '编辑地点', onClick: function () { openEditPlaceModal(item); } }
      ]
    });
  }

  function navAppName(key) {
    return key === 'amap' ? '高德地图' : (key === 'baidu' ? '百度地图' : (key === 'google' ? 'Google 地图' : '系统地图'));
  }

  function openEditPlaceModal(item) {
    var dayShort = item.date ? ((item.date.getMonth() + 1) + '/' + item.date.getDate()) : '';
    var realBlock = (item.blockId && String(item.blockId).indexOf('ov_') !== 0 && AR.Store.blockById)
      ? AR.Store.blockById(item.blockId) : null;
    var allowBlock = !!realBlock && item.kind !== 'makeup' && item.kind !== 'add';
    var wdName = realBlock ? (U.WEEKDAY_NAMES[realBlock.weekday] || '本周') : '本周';
    var scopeUi = buildQuickScopeSeg(dayShort || '今日', wdName, allowBlock);
    var body = el('<div></div>');
    body.appendChild(scopeUi.el);
    body.appendChild(el('<div class="field"><label class="field-label">地点（原样保存，导航时自动裁剪）</label>'
      + '<input class="input" id="placeEditInput" value="'
      + U.escapeHtml(item.location ? item.location.raw : '') + '"></div>'));
    openModal({
      title: '编辑地点', sub: itemTitle(item), body: body,
      actions: [{
        label: '保存', kind: 'primary', onClick: function (close) {
          var v = ($('placeEditInput') && $('placeEditInput').value || '').trim();
          var r = AR.CourseEdit.editQuickField({
            courseId: item.courseId,
            blockId: item.blockId,
            dateKey: U.dateKey(item.date),
            overrideId: (item.override && item.override.id) || '',
            kind: item.kind
          }, 'location', v, scopeUi.get());
          if (!r || !r.ok) { toast((r && r.message) || '保存失败'); return; }
          item.location = v ? AR.Store.ensureLocationByRaw(v) : null;
          close();
          AR.Bridge.haptic('medium', $('zoneNext'));
          refreshAfterItemEdit();
          toast(v ? ('地点已保存（' + (scopeUi.get() === 'block' ? ('仅' + wdName + '时段') : ('仅 ' + dayShort)) + '）') : '地点已清空');
        }
      }]
    });
  }

  /** 时间模块：系统日历 / 闹钟 */
  function openTimeModal(item, day) {
    var bodyBox = el('<div></div>');
    var startMs = null, endMs = null;
    function paintTime() {
      startMs = toMs(day, item.start);
      endMs = toMs(day, item.end) || (startMs + 45 * 60000);
      bodyBox.innerHTML = '<div class="detail-grid">'
        + '<div class="detail-key">日期</div><div class="detail-val">' + (day.getFullYear()) + ' 年 '
        + (day.getMonth() + 1) + ' 月 ' + day.getDate() + ' 日 ' + U.WEEKDAY_NAMES[U.weekdayOf(day)] + '</div>'
        + '<div class="detail-key">节次</div><div class="detail-val">' + U.escapeHtml(item.periodLabel) + '</div>'
        + '<div class="detail-key">时间</div><div class="detail-val">' + U.escapeHtml(fmtRange(item)) + '</div>'
        + '<div class="detail-key">时长</div><div class="detail-val">'
        + (item.startMin != null && item.endMin != null ? (item.endMin - item.startMin) + ' 分钟' : '—') + '</div>'
        + '</div>'
        + '<p class="panel-sub" style="margin-top:12px">课前进度提醒：'
        + (S.settings.notifications.enabled ? ('提前 ' + S.settings.notifications.defaultOffset + ' 分钟通知') : '未开启（可在设置里打开）')
        + '<br>系统日历 / 闹钟：'
        + (leadMinutes() > 0 ? ('提前 ' + leadMinutes() + ' 分钟（' + (function () {
          var at = remindAt(startMs);
          return at ? (U.pad2(at.h) + ':' + U.pad2(at.m)) : '—';
        })() + '）') : '按上课时间')
        + '（设置 → 课程与课表 → 校园与导航 可调）'
        + '</p>';
    }
    paintTime();
    openModal({
      title: '时间', sub: itemTitle(item), body: bodyBox,
      onResume: function () { paintTime(); },
      actions: [
        { label: '编辑时间 / 节次', onClick: function () { openBlockEditor(item, { focus: 'time' }); } },
        {
          label: '添加到系统日历', kind: 'primary', onClick: function () {
            var at = remindAt(startMs);
            AR.Bridge.addCalendarEvent(
              itemTitle(item),
              item.location ? item.location.raw : '',
              'Allegro 课表 · ' + item.periodLabel + (item.note ? ' · ' + item.note : ''),
              at.ms, endMs);
            AR.Bridge.haptic('medium', $('modalCard'));
          }
        },
        {
          label: '设置闹钟', onClick: function () {
            var at = remindAt(startMs || Date.now());
            AR.Bridge.setAlarm(at.h, at.m, itemTitle(item) + ' ' + (item.location ? item.location.raw : ''));
            AR.Bridge.haptic('medium', $('modalCard'));
          }
        },
        {
          label: '修改提醒', onClick: function () {
            S.settings.notifications.enabled = true;
            S.settings.notifications.defaultOffset = S.settings.notifications.defaultOffset || 15;
            AR.Store.save(true);
            try { if (AR.Reminders) { AR.Reminders.enable(); } } catch (e) { }
            AR.Panels.renderSettings();
            toast('已开启课前提醒：提前 ' + S.settings.notifications.defaultOffset + ' 分钟'
              + (AR.Bridge && AR.Bridge.hasAndroid ? '（首次需要允许通知权限）' : ''));
          }
        }
      ]
    });
  }

  function toMs(day, hm) {
    if (!hm) { return null; }
    var parts = hm.split(':');
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(parts[0]), Number(parts[1]), 0, 0).getTime();
  }

  function leadMinutes() {
    var v = S.settings.integration ? Number(S.settings.integration.earlyMinutes) : NaN;
    return (isFinite(v) && v >= 0) ? Math.round(v) : 15;
  }

  function remindAt(ms) {
    if (ms == null) { return null; }
    var d = new Date(ms - leadMinutes() * 60000);
    return { ms: d.getTime(), h: d.getHours(), m: d.getMinutes() };
  }

  /**
   * 老师快捷弹窗：显式作用域滑块（默认「仅本次」），且绝不以空输入抹掉全局教师资料
   */
  function openTeacherModal(item) {
    var dayShort = item.date ? ((item.date.getMonth() + 1) + '/' + item.date.getDate()) : '';
    var realBlock = (item.blockId && String(item.blockId).indexOf('ov_') !== 0 && AR.Store.blockById)
      ? AR.Store.blockById(item.blockId) : null;
    var allowBlock = !!realBlock && item.kind !== 'makeup' && item.kind !== 'add';
    var wdName = realBlock ? (U.WEEKDAY_NAMES[realBlock.weekday] || '本周') : '本周';
    var scopeUi = buildQuickScopeSeg(dayShort || '今日', wdName, allowBlock);

    var body = el('<div></div>');
    body.appendChild(scopeUi.el);
    var list = el('<div id="teacherList"></div>');

    function teacherRow(t) {
      var exists = !!t;
      var origNote = exists ? (t.note || '') : '';
      var origContact = exists ? (t.contact || '') : '';
      var row = el('<div class="field teacher-row" data-teacher="' + (exists ? t.id : '') + '" data-orig-note="' + U.escapeHtml(origNote) + '" data-orig-contact="' + U.escapeHtml(origContact) + '">'
        + '<div class="row" style="gap:8px;align-items:flex-end">'
        + '<div style="flex:1 1 130px"><label class="field-label">姓名</label>'
        + '<input class="input" data-field="name" placeholder="老师姓名" value="'
        + U.escapeHtml(exists ? t.name : '') + '"></div>'
        + '<button class="icon-btn" type="button" data-remove title="移除">✕</button></div>'
        + '<input class="input" style="margin-top:8px" data-field="note" placeholder="备注（留空保持已有资料不变）" value="'
        + U.escapeHtml(origNote) + '">'
        + '<input class="input" style="margin-top:8px" data-field="contact" placeholder="联系方式（留空保持已有资料不变）" value="'
        + U.escapeHtml(origContact) + '"></div>');
      var nIn = row.querySelector('[data-field="note"]');
      var cIn = row.querySelector('[data-field="contact"]');
      nIn.addEventListener('input', function () { row.setAttribute('data-dirty-note', '1'); });
      cIn.addEventListener('input', function () { row.setAttribute('data-dirty-contact', '1'); });
      row.querySelector('[data-remove]').addEventListener('click', function () {
        AR.Bridge.haptic('light', row);
        row.parentNode.removeChild(row);
      });
      return row;
    }

    if (!item.teachers.length) {
      body.appendChild(el('<p class="muted">还没有老师信息，点下面的「+ 添加老师」填一个就行。</p>'));
    }
    body.appendChild(list);
    for (var i = 0; i < item.teachers.length; i++) { list.appendChild(teacherRow(item.teachers[i])); }

    var addRow = el('<button class="chip-btn" type="button" id="teacherAdd">+ 添加老师</button>');
    addRow.addEventListener('click', function () {
      list.appendChild(teacherRow(null));
      AR.Bridge.haptic('light', addRow);
    });
    body.appendChild(addRow);

    openModal({
      title: '老师', sub: itemTitle(item), body: body,
      actions: [
        {
          label: '复制姓名', onClick: function () {
            AR.Bridge.copy(item.teachers.map(function (x) { return x.name; }).join('、') || '');
          }
        },
        {
          label: '保存', kind: 'primary', onClick: function (close) {
            var rows = body.querySelectorAll('.teacher-row');
            var profiles = [];
            for (var i = 0; i < rows.length; i++) {
              var row = rows[i];
              var name = (row.querySelector('[data-field="name"]').value || '').trim();
              if (!name) { continue; }
              var note = row.querySelector('[data-field="note"]').value || '';
              var contact = row.querySelector('[data-field="contact"]').value || '';
              var id = row.getAttribute('data-teacher');
              var prevT = id ? AR.Store.teacherById(id) : null;
              var sameEntity = !!(prevT && prevT.name === name);
              var dirtyNote = row.getAttribute('data-dirty-note') === '1' && (sameEntity || !!note.trim());
              var dirtyContact = row.getAttribute('data-dirty-contact') === '1' && (sameEntity || !!contact.trim());
              profiles.push({
                name: name,
                note: note,
                contact: contact,
                dirtyNote: dirtyNote,
                dirtyContact: dirtyContact
              });
            }
            var r = AR.CourseEdit.editQuickField({
              courseId: item.courseId,
              blockId: item.blockId,
              dateKey: U.dateKey(item.date),
              overrideId: (item.override && item.override.id) || '',
              kind: item.kind
            }, 'teacher', null, scopeUi.get(), { teacherProfiles: profiles });
            if (!r || !r.ok) { toast((r && r.message) || '保存失败'); return; }
            item.teachers = [];
            for (var q = 0; q < profiles.length; q++) {
              var tt = AR.Store.ensureTeacherByName(profiles[q].name);
              if (tt) { item.teachers.push(tt); }
            }
            close();
            AR.Bridge.haptic('medium', $('zoneNext'));
            refreshAfterItemEdit();
            toast('已保存老师信息（' + (scopeUi.get() === 'block' ? ('仅' + wdName + '时段') : ('仅 ' + dayShort)) + '）');
          }
        }
      ]
    });
  }

  function openNoteModal(item, scope) {
    var which = scope === 'course' ? 'course' : 'once';
    var dateLabel = (item.date.getMonth() + 1) + '/' + item.date.getDate();
    var origOnce = item.note || '';
    var origCourse = item.courseNote || '';
    var hw = AR.Store.homeworkSettings ? AR.Store.homeworkSettings() : { on: true, mode: 'line' };
    var body = el('<div>'
      + '<div class="field note-once' + (which === 'once' ? ' focus' : '') + '">'
      + '<label class="field-label">本次备注 · 只改 ' + dateLabel + ' 这一次</label>'
      + '<textarea class="input" id="noteEditInput" rows="4" placeholder="一行一条，例如：&#10;作业：习题 3-5&#10;复习第四章">'
      + U.escapeHtml(origOnce) + '</textarea>'
      + (hw.on ? '<p class="muted" style="margin:6px 0 0">每一行会自动变成今日页的一条作业（设置里可改判定方式）。</p>' : '')
      + '</div>'
      + '<div class="field note-course' + (which === 'course' ? ' focus' : '') + '" style="margin-top:12px">'
      + '<label class="field-label">本课备注 · 这门课所有时段</label>'
      + '<textarea class="input" id="noteCourseInput" rows="3" placeholder="例如：每次都要带计算器">'
      + U.escapeHtml(origCourse) + '</textarea>'
      + '</div></div>');
    openModal({
      title: '备注',
      sub: itemTitle(item) + ' · ' + (which === 'once' ? ('本次（' + dateLabel + '）') : '本课（所有时段）'),
      body: body,
      actions: [
        {
          label: '复制本次', onClick: function () {
            AR.Bridge.copy(($('noteEditInput') && $('noteEditInput').value) || origOnce);
          }
        },
        {
          label: '保存', kind: 'primary', onClick: function (close) {
            var onceEl = $('noteEditInput');
            var courseEl = $('noteCourseInput');
            var vOnce = onceEl ? onceEl.value : origOnce;
            var vCourse = courseEl ? courseEl.value : origCourse;
            var changedOnce = (vOnce !== origOnce);
            var changedCourse = (vCourse !== origCourse);
            var ref = {
              courseId: item.courseId,
              blockId: item.blockId,
              dateKey: U.dateKey(item.date),
              overrideId: (item.override && item.override.id) || '',
              kind: item.kind
            };
            if (changedOnce) {
              var r1 = AR.CourseEdit.editQuickField(ref, 'note', vOnce, 'once');
              if (!r1 || !r1.ok) { toast((r1 && r1.message) || '保存失败'); return; }
              item.note = vOnce;
            }
            if (changedCourse) {
              var r2 = AR.CourseEdit.editQuickField(ref, 'courseNote', vCourse, 'course');
              if (!r2 || !r2.ok) { toast((r2 && r2.message) || '保存失败'); return; }
              item.courseNote = vCourse;
            }
            close();
            AR.Bridge.haptic('medium', $('zoneNext'));
            refreshAfterItemEdit();
            toast((!changedOnce && !changedCourse) ? '备注未改动' : ((vOnce || vCourse) ? '备注已保存' : '备注已清空'));
          }
        }
      ]
    });
    var focusEl = $(which === 'course' ? 'noteCourseInput' : 'noteEditInput');
    if (focusEl) { setTimeout(function () { focusEl.focus(); }, 60); }
  }

  /** 改完某一节课的字段后统一刷新（今日 / 周表 / 最近的课都跟着变） */
  function refreshAfterItemEdit() {
    renderToday();
    if (currentView === 'week') { renderWeek(); }
  }

  /* ══════════════════════════════════════════════════════════════
     作业模块（v0.3.4）

     数据来自「本次备注」里识别出来的条目（AR.Store.taskBoard），
     出现两处：
       · 今日日程卡片最下面 —— 一条汇总，点开就地展开成列表；
       · 最近的课卡片 —— 当天所有课结束之后，直接铺开条目。
     划掉：左右滑都行（不用点圆圈）。滑出去用 AR.Motion 弹窗退场的
     时长 / 曲线 / 姿势，落进列表底部的「已完成」区。
     ══════════════════════════════════════════════════════════════ */

  var hwOpen = false;        // 今日日程里那条汇总是否展开
  var hwDoneOpen = false;    // 「已完成」区是否展开
  var hwEarlierOpen = false; // 「更早的已完成」是否展开

  /**
   * 「已完成」区自动收起的时机（用户定：划掉后立刻收起 + 切日期重置）：
   *   · 每划掉一条 / 找回一条之后 —— 收到收起状态，不自动弹开；
   *   · 切换日期、进出今日页 —— 一并重置，免得"点开过一次就永远开着"。
   */
  function collapseDoneGroups() {
    hwDoneOpen = false;
    hwEarlierOpen = false;
  }

  function hwShortDate(key) {
    var d = U.parseDateKey(key);
    return d ? ((d.getMonth() + 1) + '/' + d.getDate()) : '';
  }

  /**
   * 作业条目（v0.5.2 定稿）：左 = 布置日（主题色 chip），右 = 截止日（同款 chip、红色）。
   * 滑动划掉、长按出菜单，两个手势**共用同一套指针**（见 bindSwipeRow 的 onHold），
   * 所以不会再出现"划到一半卡住"。
   * 没有截止日就只显示布置日（旧版那两个字的提示已按用户要求删掉）。
   */
  function hwRow(task) {
    var todayK = U.dateKey(new Date());
    var info = AR.Store.taskDueInfo ? AR.Store.taskDueInfo(task, todayK) : { kind: 'none', label: '' };
    var over = info.kind === 'overdue';
    var isStar = !!task.star;
    var starMark = isStar ? '<span class="hw-star" aria-hidden="true">★</span>' : '';
    var dateTag = (task.date && task.date !== todayK)
      ? '<span class="hw-date">' + hwShortDate(task.date) + '</span>' : '';
    var dueTag = task.due
      ? '<span class="hw-due' + (over ? ' od' : '') + '">' + hwShortDate(task.due) + '</span>' : '';
    var node = el('<div class="hw-row' + (over ? ' has-od' : '') + (isStar ? ' is-star' : '') + '" data-id="' + task.id + '">'
      + starMark
      + dateTag
      + '<span class="hw-text">' + U.escapeHtml(task.text) + '</span>'
      + dueTag
      + '<span class="hw-swipe-hint">划掉</span></div>');
    bindSwipeRow(node, {
      flyOut: true,
      onHold: function () { openHomeworkMenu(task); },   // v0.5.2：和滑动一套指针，不再各挂一套
      onCommit: function () {
        AR.Store.setTaskDone(task.id, true);
        AR.Bridge.haptic('check', node);
        collapseDoneGroups();          // 划掉之后「已完成」区不自动弹开
        refreshHomework();
        toastUndo('已完成作业：' + (task.text || ''), '撤销', function () {
          AR.Store.setTaskDone(task.id, false);
          refreshHomework();
        }, 5000);
      }
    });
    return node;
  }

  /** 一行小字：课程 · 布置日 · 截止日 · 是否还跟着备注 */
  function hwMetaLine(task) {
    var bits = [];
    var c = task.courseId ? AR.Store.courseById(task.courseId) : null;
    bits.push(c ? c.name : '未分类');
    if (task.date) { bits.push('布置 ' + hwShortDate(task.date)); }
    if (task.due) { bits.push('截止 ' + hwShortDate(task.due)); }
    if (task.detached) { bits.push('独立于备注'); }
    return bits.join(' · ');
  }

  /**
   * 长按未完成作业 → 菜单（v0.5.2）：编辑… / 设截止日… / 删除。
   * 已完成的行长按仍然是「找回」，两边不冲突：同一个手势，不同对象。
   */
  function openHomeworkMenu(task) {
    if (!task) { return; }
    var body = el('<div></div>');
    body.appendChild(el('<p class="muted" style="margin:0 0 6px">' + U.escapeHtml(hwMetaLine(task)) + '</p>'));
    var list = el('<div class="export-list"></div>');
    var rowEdit = el('<button class="export-row" type="button">'
      + '<span class="er-name">编辑…</span>'
      + '<span class="er-meta">改文字 / 课程 / 布置日 / 截止日</span></button>');
    rowEdit.addEventListener('click', function () {
      AR.Bridge.haptic('light', false);
      openHomeworkEdit(task);
    });
    var rowDue = el('<button class="export-row" type="button">'
      + '<span class="er-name">设截止日…</span>'
      + '<span class="er-meta">' + (task.due ? ('现在是 ' + U.escapeHtml(task.due)) : '现在没有截止日') + '</span></button>');
    rowDue.addEventListener('click', function () {
      AR.Bridge.haptic('light', false);
      openHomeworkDue(task);
    });
    var rowStar = el('<button class="export-row" type="button">'
      + '<span class="er-name">' + (task.star ? '取消重要' : '标为重要') + '</span>'
      + '<span class="er-meta">' + (task.star ? '取消星标高亮与置顶' : '组内与今日聚焦置顶高亮') + '</span></button>');
    rowStar.addEventListener('click', function () {
      var nextStar = !task.star;
      AR.Store.taskEdit(task.id, { star: nextStar });
      task.star = nextStar;
      AR.Bridge.haptic('light', false);
      closeModal();
      refreshHomework();
      toast(nextStar ? '已标为重要作业' : '已取消重要标记');
    });
    var rowDel = el('<button class="export-row danger" type="button">'
      + '<span class="er-name">删除</span>'
      + '<span class="er-meta">备注里那一行不会动，删掉也不会再自动长回来</span></button>');
    rowDel.addEventListener('click', function () {
      AR.Bridge.haptic('warn', false);
      deleteHomework(task, { closeParent: true });
    });
    list.appendChild(rowEdit);
    list.appendChild(rowStar);
    list.appendChild(rowDue);
    list.appendChild(rowDel);
    body.appendChild(list);
    openModal({
      title: '这条作业',
      sub: task.text || '',
      body: body,
      onResume: function () {
        var dm = rowDue.querySelector('.er-meta');
        if (dm) { dm.textContent = task.due ? ('现在是 ' + task.due) : '现在没有截止日'; }
      },
      entityAlive: function () {
        return !task.deletedAt;
      }
    });
  }

  /** 删除一条作业（软删除 + 撤销） */
  function deleteHomework(task, opts) {
    if (!task) { return; }
    confirmDanger({
      title: '删除这条作业？', sub: task.text || '',
      text: (task.star ? '这是一条重要作业，' : '') + '删了可以在回收站里找回；备注里那一行不被改动。',
      okLabel: '确认删除',
      closeParent: !!(opts && opts.closeParent),
      onOk: function () {
        AR.Store.removeTask(task.id);
        AR.Bridge.haptic('warn', false);
        refreshHomework();
        toastUndo('已删除作业：' + (task.text || ''), '撤销', function () {
          AR.Store.restore('tasks', task.id);
          refreshHomework();
        });
      }
    });
  }

  /** 只设截止日（长按菜单里的快捷入口） */
  function openHomeworkDue(task) {
    if (!task) { return; }
    var body = el('<div class="lt-edit">'
      + '<div class="field"><label class="field-label">截止日</label>'
      + '<input class="input" id="hwDueOnly" type="date" value="' + U.escapeHtml(task.due || '') + '"></div>'
      + '<p class="muted" style="margin:4px 0 0">截止日只用于显示（今天 / 明天 / 剩 N 天 / 逾期 N 天），'
      + '不会加一条新提醒。</p></div>');
    openModal({
      title: '设截止日', sub: task.text || '', body: body,
      actions: [
        {
          label: '清除', onClick: function (close) {
            AR.Store.taskEdit(task.id, { due: '' });
            close();
            refreshHomework();
            toast('已清除截止日');
          }
        },
        {
          label: '保存', kind: 'primary', onClick: function (close) {
            var input = $('hwDueOnly');
            var v = input ? String(input.value || '') : '';
            AR.Store.taskEdit(task.id, { due: v });
            close();
            refreshHomework();
            toast(v ? ('截止日：' + v) : '已清除截止日');
          }
        }
      ]
    });
  }

  /** 当前学期的在读有课课程（编辑弹窗的课程 chips 用；过滤 0 节次已清空/残留课程） */
  function hwCourseChoices(keepCourseId) {
    var sem = AR.Store.currentSemester();
    var sid = sem && sem.id;
    var all = AR.Store.get().courses || [];
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var c = all[i];
      if (!c || c.deletedAt) { continue; }
      if (sid && c.semesterId && c.semesterId !== sid) { continue; }
      if (keepCourseId && c.id === keepCourseId) { out.push(c); continue; }
      if (AR.Store.courseSlotStats && AR.Store.courseSlotStats(c.id).total === 0) { continue; }
      out.push(c);
    }
    return out;
  }

  /**
   * 编辑一条作业；task 传 null 就是「手动添加」（v0.5.2）。
   * 两条路径共用同一张表、同一种行 —— 手动添加的只是 source='manual'。
   */
  function openHomeworkEdit(task) {
    var isNew = !task;
    var cur = task || {};
    var sem = AR.Store.currentSemester();
    var v = {
      courseId: cur.courseId || '',
      date: cur.date || U.dateKey(new Date()),
      due: cur.due || '',
      star: !!cur.star
    };
    var body = el('<div class="lt-edit">'
      + '<div class="field"><label class="field-label">内容</label>'
      + '<input class="input" id="hwText" placeholder="例如 习题 3-5" value="' + U.escapeHtml(cur.text || '') + '"></div>'
      + '<div class="field"><label class="field-label">课程（可空）</label>'
      + '<div class="row gap" id="hwCourses" style="flex-wrap:wrap"></div></div>'
      + '<div class="field"><label class="field-label">布置日</label>'
      + '<input class="input" id="hwDate" type="date" value="' + U.escapeHtml(v.date) + '"></div>'
      + '<div class="field"><label class="field-label">截止日（可空）</label>'
      + '<div class="row gap"><input class="input" id="hwDue" type="date" data-dt-clear="1" data-dt-placeholder="未设置" style="flex:1 1 auto" value="' + U.escapeHtml(v.due) + '">'
      + '<button class="chip-btn" type="button" id="hwDueNext">下次这节课</button>'
      + '<button class="chip-btn" type="button" id="hwDueClear">清除</button></div>'
      + '<p class="muted" id="hwDueHint" style="margin:4px 0 0"></p></div>'
      + '<label class="lt-check"><input type="checkbox" id="hwStar"' + (v.star ? ' checked' : '') + '>'
      + '<span>重要作业</span></label>'
      + (isNew ? '' : '<p class="muted" style="margin:4px 0 0">' + U.escapeHtml(hwMetaLine(cur)) + '</p>')
      + '</div>');

    var chips = body.querySelector('#hwCourses');
    var paintCourses = function () {
      chips.innerHTML = '';
      var mk = function (id, name, color) {
        var on = String(v.courseId || '') === String(id || '');
        var b = el('<button class="chip-btn' + (on ? ' active' : '') + '" type="button"'
          + (on && color ? ' style="border-color:' + U.escapeHtml(color) + ';color:' + U.escapeHtml(color) + '"' : '')
          + '>' + U.escapeHtml(name) + '</button>');
        b.addEventListener('click', function () {
          v.courseId = id;
          AR.Bridge.haptic('light', b);
          paintCourses();
          paintHint();
        });
        chips.appendChild(b);
      };
      mk('', '未分类', '');
      var list = hwCourseChoices(v.courseId);
      for (var i = 0; i < list.length; i++) {
        mk(list[i].id, list[i].name, U.colorHex(list[i].colorKey));
      }
    };

    var hint = body.querySelector('#hwDueHint');
    var paintHint = function () {
      if (!v.courseId) { hint.textContent = '没选课程时没法算「下次这节课」'; return; }
      var next = AR.Store.nextLessonOfCourse ? AR.Store.nextLessonOfCourse(v.courseId, v.date) : null;
      hint.textContent = next
        ? ('下次这节课：' + hwShortDate(next.date) + '（点按钮填进截止日）')
        : '这门课在接下来 28 天里没有课';
    };

    body.querySelector('#hwDate').addEventListener('change', function () {
      v.date = String(body.querySelector('#hwDate').value || '').trim();
      paintHint();
    });
    body.querySelector('#hwDueNext').addEventListener('click', function () {
      var next = AR.Store.nextLessonOfCourse ? AR.Store.nextLessonOfCourse(v.courseId, body.querySelector('#hwDate').value) : null;
      if (!next) { toast('先选一门课，或者这门课接下来没课'); return; }
      var hwDueEl = body.querySelector('#hwDue');
      hwDueEl.value = next.date;
      if (AR.Pickers && AR.Pickers.sync) { AR.Pickers.sync(hwDueEl); }
      AR.Bridge.haptic('light', body.querySelector('#hwDueNext'));
    });
    body.querySelector('#hwDueClear').addEventListener('click', function () {
      var hwDueEl = body.querySelector('#hwDue');
      hwDueEl.value = '';
      if (AR.Pickers && AR.Pickers.sync) { AR.Pickers.sync(hwDueEl); }
      AR.Bridge.haptic('light', body.querySelector('#hwDueClear'));
    });

    paintCourses();
    paintHint();

    var collect = function () {
      return {
        text: String((body.querySelector('#hwText').value || '')).trim(),
        courseId: v.courseId,
        date: String(body.querySelector('#hwDate').value || '').trim() || U.dateKey(new Date()),
        due: String(body.querySelector('#hwDue').value || '').trim(),
        star: !!body.querySelector('#hwStar').checked
      };
    };

    var doSave = function (close) {
      var patch = collect();
      if (!patch.text) { toast('先写点内容'); return; }
      if (isNew) {
        AR.Store.taskUpsert({
          text: patch.text, courseId: patch.courseId, date: patch.date, due: patch.due,
          star: !!patch.star,
          semesterId: (sem && sem.id) || '', source: 'manual'
        });
        AR.Bridge.haptic('medium', $('modalCard'));
        close();
        refreshHomework();
        toast('已添加作业');
        return;
      }
      var r = AR.Store.taskEdit(cur.id, patch);
      AR.Bridge.haptic('medium', $('modalCard'));
      close();
      refreshHomework();
      if (r && r.mode === 'note') { toast('已保存（备注里那一行也改了）'); }
      else if (r && r.mode === 'detached') { toast('已保存（这条不再跟随备注）'); }
      else { toast('已保存'); }
    };

    openModal({
      title: isNew ? '添加作业' : '编辑作业',
      sub: isNew ? '不选课程就归到「未分类」' : '',
      body: body, wide: true,
      actions: [{ label: isNew ? '添加' : '保存', kind: 'primary', onClick: doSave }]
    });
  }

  /**
   * v0.4.0 通用「横向滑动」手势 —— 作业的"划掉"和日程的"归档"共用一套。
   * cfg：
   *   max       最多跟手多远（默认 140）
   *   follow    跟手系数，<1 = 更"重"、阻尼更大（默认 1）
   *   rubber    超出上限后的橡皮筋系数（默认 0.25）
   *   threshold 触发阈值 px（默认 64）
   *   flyOut    true = 划到位就飞出去（作业的观感）；false = 先滑回原位再处置（日程要二次确认）
   *   onCommit  划到位后调用（由调用方决定归档 / 弹确认）
   *   onHold    v0.5.2：长按（默认 520ms）回调。**和滑动共用同一套指针事件**：
   *             手指在按下后移动超过阈值就立刻取消长按、转成滑动；
   *             长按一旦触发会先把行复位并结束这次手势，松手不会再飞出去。
   *             以前作业行另外挂了一套 bindLongPress（各自动 setPointerCapture），
   *             两套抢指针捕获 → 松手时滑动那套收不到 pointerup，行就卡在半空。
   */
  function bindSwipeRow(node, cfg) {
    cfg = cfg || {};
    var MAX = cfg.max || 140;
    var FOLLOW = cfg.follow == null ? 1 : cfg.follow;
    var RUBBER = cfg.rubber == null ? 0.25 : cfg.rubber;
    var HIT = cfg.threshold || 64;
    var HOLD_MS = cfg.onHold ? (cfg.holdMs || 520) : 0;
    node.style.touchAction = 'pan-y';
    node.setAttribute('data-swipe-row', '1');
    var x0 = 0, y0 = 0, dx = 0, armed = false, horizontal = false, raf = 0, holdTimer = 0;
    var W_HIT = Math.max(HIT + 32, 96);
    var W_DEAD = 28;
    var wTimer = null, wCoolUntil = 0, wVLockUntil = 0, wActive = false, wRaw = 0;
    function shown() {
      var d = dx * FOLLOW;
      if (Math.abs(d) > MAX) { d = (d > 0 ? 1 : -1) * (MAX + (Math.abs(d) - MAX) * RUBBER); }
      return d;
    }
    function paint() {
      raf = 0;
      var s = shown();
      var ok = Math.abs(s) >= (wActive ? W_HIT : HIT);
      node.style.transform = 'translate3d(' + s + 'px,0,0)';
      node.classList.toggle('swipe-ok', ok);
      if (node.classList.contains('tk-line')) {
        var h = node.querySelector('.tk-hint');
        if (h) { h.style.opacity = ok ? '1' : '.85'; h.style.fontWeight = ok ? '600' : ''; }
      }
    }
    function clearHold() {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; }
      node.classList.remove('lp-wait');
    }
    function reset() {
      armed = false; horizontal = false; dx = 0;
      clearHold();
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      node.classList.remove('swiping', 'swipe-ok', 'lp-wait');
      node.style.transform = '';
      if (node.classList.contains('tk-line')) {
        var h = node.querySelector('.tk-hint');
        if (h) { h.style.opacity = ''; h.style.fontWeight = ''; }
      }
    }
    function fireHold() {
      reset();
      node.__lpFired = true;
      setTimeout(function () { node.__lpFired = false; }, 400);
      AR.Bridge.haptic('medium', node);
      if (cfg.onHold) { cfg.onHold(); }
    }
    node.__swipeReset = reset;
    node.addEventListener('pointerdown', function (ev) {
      if (ev.button) { return; }
      // 点在行内交互控件（如图钉按钮 .cm-eye / 恢复按钮 / 输入框）上时不启动划动或指针捕获，避免桌面端吞掉 click
      if (ev.target && ev.target.closest && ev.target.closest('button, a, input, select, textarea, [data-no-swipe]')) { return; }
      armed = true; horizontal = false; dx = 0;
      node.__swiped = false;          // 新一次触摸：清掉"刚划过"标记
      node.__lpFired = false;
      x0 = ev.clientX; y0 = ev.clientY;
      // 不在 pointerdown 立即挂 .swiping，等横向判定后再挂，避免点按/纵滑闪烁提示
      if (HOLD_MS > 0) {
        clearHold();
        node.classList.add('lp-wait');
        holdTimer = setTimeout(function () {
          holdTimer = 0;
          fireHold();
        }, HOLD_MS);
      }
    });
    node.addEventListener('pointermove', function (ev) {
      if (!armed) { return; }
      dx = ev.clientX - x0;
      var dy = ev.clientY - y0;
      if (!horizontal) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) { return; }
        clearHold();
        // 纵向占优就交还给卡片滚动；横向要明显占优才算划卡片
        if (Math.abs(dy) > Math.abs(dx) * 1.2) { reset(); return; }
        horizontal = true;
        node.__swiped = true;         // 划过就别再触发"点开编辑"
        node.classList.add('swiping');
        if (node.setPointerCapture) { try { node.setPointerCapture(ev.pointerId); } catch (e) { } }
      }
      if (!raf) { raf = requestAnimationFrame(paint); }
    });
    function finish() {
      clearHold();
      if (!armed && !horizontal) { return; }
      var d = shown();
      var hit = horizontal && Math.abs(d) >= HIT;
      var dir = d > 0 ? 1 : -1;
      if (!hit) {
        if (horizontal && d) { slideBackRow(node, d); }
        reset();
        return;
      }
      if (cfg.flyOut) {
        armed = false;
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        flyOutTask(node, dir, d, function () { if (cfg.onCommit) { cfg.onCommit(); } });
        return;
      }
      // 需要二次确认的（日程归档）：先滑回原位，避免"取消了卡片还在屏幕外"
      slideBackRow(node, d);
      reset();
      if (cfg.onCommit) { cfg.onCommit(); }
    }
    node.addEventListener('pointerup', finish);
    node.addEventListener('pointercancel', reset);
    if (cfg.onHold) {
      node.addEventListener('contextmenu', function (ev) {
        ev.preventDefault();
        fireHold();
      });
    }
    node.addEventListener('wheel', function (ev) {
      if (ev.ctrlKey || Date.now() < wCoolUntil) { return; }
      if (Math.abs(ev.deltaY) > 4 && Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) * 0.65) {
        wVLockUntil = Date.now() + 260;
        wRaw = 0;
        if (wActive) {
          clearTimeout(wTimer); wTimer = null; wActive = false;
          slideBackRow(node, shown()); reset();
        }
        return;
      }
      if (Date.now() < wVLockUntil) { return; }
      if (Math.abs(ev.deltaX) <= Math.abs(ev.deltaY) * 2.2 || Math.abs(ev.deltaX) < 2) { return; }
      wRaw -= Math.max(-24, Math.min(24, ev.deltaX * 0.45));
      clearTimeout(wTimer);
      wTimer = setTimeout(function () {
        wTimer = null;
        if (!wActive) { wRaw = 0; return; }
        wActive = false; wRaw = 0;
        var d = shown();
        var hit = Math.abs(d) >= W_HIT;
        var dir = d > 0 ? 1 : -1;
        if (!hit) { slideBackRow(node, d); reset(); return; }
        wCoolUntil = Date.now() + 800;
        if (cfg.flyOut) {
          armed = false;
          if (raf) { cancelAnimationFrame(raf); raf = 0; }
          flyOutTask(node, dir, d, function () { if (cfg.onCommit) { cfg.onCommit(); } });
          return;
        }
        slideBackRow(node, d);
        reset();
        if (cfg.onCommit) { cfg.onCommit(); }
      }, 170);
      if (!wActive) {
        if (Math.abs(wRaw) < W_DEAD) { return; }
        wActive = true; horizontal = true; node.__swiped = true;
        node.classList.add('swiping');
      }
      if (ev.cancelable) { ev.preventDefault(); }
      ev.stopPropagation();
      dx = wRaw > 0 ? (wRaw - W_DEAD) : (wRaw + W_DEAD);
      if (!raf) { raf = requestAnimationFrame(paint); }
    }, { passive: false });
  }

  /** 没划到位 / 需要二次确认：滑回原位（统一曲线） */
  function slideBackRow(node, fromX) {
    if (!node) { return; }
    if (!node.animate) { node.style.transform = ''; node.classList.remove('swipe-ok'); return; }
    node.style.transform = 'translate3d(' + (fromX || 0) + 'px,0,0)';
    var a = node.animate(
      [{ transform: 'translate3d(' + (fromX || 0) + 'px,0,0)' }, { transform: 'translate3d(0px,0px,0)' }],
      { duration: 200, easing: AR.Motion ? AR.Motion.ease('soft') : 'cubic-bezier(.4,0,.2,1)', fill: 'none' }
    );
    a.onfinish = function () {
      node.style.transform = '';
      node.classList.remove('swiping', 'swipe-ok');
    };
  }

  /**
   * 划掉的退场动画：姿势 / 时长 / 曲线都取自 AR.Motion 的弹窗场景（out），
   * 所以"划出去"和"弹窗关掉"是同一种手感，不会各走一套。
   */
  function flyOutTask(node, dir, fromX, after) {
    var m = AR.Motion ? AR.Motion.dir('modal', 'out') : null;
    var dur = m ? Math.round((m.dur || 260) / motionSpeed()) : 260;
    var ease = AR.Motion ? AR.Motion.ease(m && m.ease) : 'cubic-bezier(.4,0,.2,1)';
    var to = AR.Motion ? AR.Motion.pose({ o: 0, x: dir * 56, s: .96 }) : { opacity: 0, transform: 'translateX(' + dir * 56 + 'px)' };
    var start = { opacity: 1, transform: 'translate3d(' + (fromX || 0) + 'px,0,0)', filter: 'none' };
    node.style.transform = '';
    if (!node.animate) { after(); return; }
    var anim = node.animate([start, to], { duration: dur, easing: ease, fill: 'forwards' });
    anim.onfinish = function () { after(); };
  }

  /**
   * 已完成的一条：**长按 600ms** 才能"找回"（恢复成未完成）。
   * 单击什么都不做 —— 避免手滑把刚划掉的又点回来。
   * 长按过程中条目底部有一条进度线（统一曲线，600ms 走满）。
   */
  function hwDoneRow(task) {
    var doneDay = AR.Store.taskDoneDay ? AR.Store.taskDoneDay(task) : (task.doneAt ? String(task.doneAt).slice(0, 10) : task.date);
    var node = el('<div class="hw-row done" data-id="' + task.id + '">'
      + '<span class="hw-tick">✓</span>'
      + '<span class="hw-text">' + U.escapeHtml(task.text) + '</span>'
      + '<span class="hw-when">' + hwShortDate(doneDay || task.date) + '</span>'
      + '<span class="hw-hold">长按找回</span></div>');
    bindLongPress(node, function () {
      AR.Store.setTaskDone(task.id, false);
      AR.Bridge.haptic('medium', node);
      toast('已找回：「' + task.text + '」');
      collapseDoneGroups();
      refreshHomework();
    }, 600);
    node.addEventListener('click', function () {
      // 单击只做一次很轻的反馈，不找回（找回要长按）
      if (node.__lpFired) { node.__lpFired = false; return; }
      AR.Bridge.haptic('light', node);
    });
    return node;
  }

  /** 作业列表（未完成 + 已完成区） */
  /* ── 作业 · 按课程分组（v0.3.7）─────────────────────────────
     设置里可关。分组只作用于「未完成」那一段：
     已完成 / 更早的已完成仍然是一条折叠头，不再套一层组，免得层级太深。 */

  /** 把未完成条目按课程归类：顺序跟「课程与课表」里的课程顺序一致 */
  function hwGroups(tasks) {
    var st = AR.Store.get();
    var courses = st.courses || [];
    var order = {}, names = {}, colors = {};
    for (var i = 0; i < courses.length; i++) {
      if (!courses[i] || courses[i].deletedAt) { continue; }
      order[courses[i].id] = i;
      names[courses[i].id] = courses[i].name;
      colors[courses[i].id] = courses[i].colorKey;
    }
    var map = {}, out = [];
    for (var j = 0; j < tasks.length; j++) {
      var t = tasks[j];
      var key = (t.courseId && names[t.courseId]) ? t.courseId : '';
      if (!map[key]) {
        map[key] = {
          key: key,
          name: key ? names[key] : '未分类',
          color: key ? U.colorHex(colors[key]) : '',
          items: []
        };
        out.push(map[key]);
      }
      map[key].items.push(t);
    }
    // 组内重要作业置顶
    for (var ok = 0; ok < out.length; ok++) {
      out[ok].items.sort(function (a, b) {
        if (!!a.star !== !!b.star) { return a.star ? -1 : 1; }
        return 0;
      });
    }
    // 未分类永远排最后
    out.sort(function (a, b) {
      if (!a.key) { return 1; }
      if (!b.key) { return -1; }
      return (order[a.key] == null ? 999 : order[a.key]) - (order[b.key] == null ? 999 : order[b.key]);
    });
    return out;
  }

  /** 组头：课程色点 + 课程名 + 条数 */
  function hwGroupHead(g) {
    var dot = g.color ? '<span class="hw-dot" style="background:' + U.escapeHtml(g.color) + '"></span>' : '';
    return el('<div class="hw-group">' + dot
      + '<span class="hw-group-name">' + U.escapeHtml(g.name || '未分类') + '</span>'
      + '<span class="hw-group-n">' + g.items.length + '</span></div>');
  }

  /** 作业列表（未完成 + 已完成区） */
  function hwListBox(board) {
    var box = el('<div class="hw-list"></div>');
    var hwSet = AR.Store.homeworkSettings ? AR.Store.homeworkSettings() : { groupByCourse: false };
    var doneWeek = board.doneWeek || [];
    var doneAll = board.done.length + doneWeek.length;
    if (board.open.length) {
      if (hwSet.groupByCourse) {
        var groups = hwGroups(board.open);
        for (var gi = 0; gi < groups.length; gi++) {
          box.appendChild(hwGroupHead(groups[gi]));
          for (var gj = 0; gj < groups[gi].items.length; gj++) {
            box.appendChild(hwRow(groups[gi].items[gj]));
          }
        }
      } else {
        var flatOpen = board.open.slice();
        flatOpen.sort(function (a, b) {
          if (!!a.star !== !!b.star) { return a.star ? -1 : 1; }
          return 0;
        });
        for (var i = 0; i < flatOpen.length; i++) { box.appendChild(hwRow(flatOpen[i])); }
      }
    } else if (doneAll) {
      box.appendChild(el('<div class="hw-empty muted">已全部完成 ✓</div>'));
    } else {
      box.appendChild(el('<div class="hw-empty muted">暂无记录</div>'));
    }
    if (doneAll) {
      var head = el('<button class="hw-done-head' + (hwDoneOpen ? ' open' : '') + '" type="button">已完成 ' + board.done.length
        + (doneWeek.length ? ' · 更早 ' + doneWeek.length : '')
        + '<span class="hw-done-hint">点开可找回</span>'
        + '<span class="hw-chev">▸</span></button>');
      var dn = el('<div class="hw-done"></div>');
      for (var d = 0; d < board.done.length; d++) { dn.appendChild(hwDoneRow(board.done[d])); }
      /**
       * 昨天到一周前划掉的：折在「更早的已完成」里，默认收起（点开还能找回）；
       * 超过一周的干脆不显示 —— 数据还在文件里，只是不再占界面。
       */
      if (doneWeek.length) {
        var more = el('<button class="hw-more' + (hwEarlierOpen ? ' open' : '') + '" type="button">'
          + '<span class="hw-chev">▸</span>'
          + '<span class="hw-more-t">' + (hwEarlierOpen ? '收起更早的' : '更早的已完成（' + doneWeek.length + '）') + '</span></button>');
        var moreBox = el('<div class="hw-earlier"></div>');
        for (var e = 0; e < doneWeek.length; e++) { moreBox.appendChild(hwDoneRow(doneWeek[e])); }
        var moreAcc = wrapAccordion(moreBox, hwEarlierOpen);
        more.addEventListener('click', function () {
          hwEarlierOpen = !hwEarlierOpen;
          animateAccordion(moreAcc, hwEarlierOpen, { reveal: true });
          more.classList.toggle('open', hwEarlierOpen);
          more.querySelector('.hw-more-t').textContent = hwEarlierOpen ? '收起更早的' : '更早的已完成（' + doneWeek.length + '）';
        });
        dn.appendChild(more);
        dn.appendChild(moreAcc);
      }
      var dnAcc = wrapAccordion(dn, hwDoneOpen);
      head.addEventListener('click', function () {
        hwDoneOpen = !hwDoneOpen;
        animateAccordion(dnAcc, hwDoneOpen, { reveal: true });
        head.classList.toggle('open', hwDoneOpen);
        AR.Bridge.haptic('light', head);
      });
      box.appendChild(head);
      box.appendChild(dnAcc);
    }
    return box;
  }

  var _gridRowAnimOk = null;
  function isSafariWebKit() {
    try {
      var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      return /AppleWebKit/i.test(ua) && !/Chrom(?:e|ium)|Edg|OPR|Android/i.test(ua);
    } catch (e) { return false; }
  }

  function supportsGridRowTransition() {
    if (_gridRowAnimOk !== null) { return _gridRowAnimOk; }
    if (isSafariWebKit()) {
      _gridRowAnimOk = false;
      return false;
    }
    if (typeof CSS === 'undefined' || !CSS.supports || !CSS.supports('grid-template-rows', '0fr')) {
      _gridRowAnimOk = false;
      return false;
    }
    try {
      var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      var m = ua.match(/Chrom(?:e|ium)\/(\d+)/);
      if (m && Number(m[1]) < 107) { _gridRowAnimOk = false; return false; }
    } catch (e) { }
    _gridRowAnimOk = true;
    return true;
  }

  /** 将带 padding 的内层内容包成两层抽屉外框，避免动画期间高度/内边距跳变 */
  function wrapAccordion(inner, open) {
    var acc = document.createElement('div');
    acc.className = 'ar-acc' + (open ? ' is-open' : '');
    acc.dataset.open = open ? '1' : '0';
    acc.hidden = !open;
    var wrap = document.createElement('div');
    wrap.className = 'ar-acc-in';
    if (inner) { wrap.appendChild(inner); }
    acc.appendChild(wrap);
    return acc;
  }

  /**
   * 统一顺滑抽屉（今日日程 · 作业 / 任务 / 速记 / 日程 / 聚焦共用）。
   * 优先走 CSS Grid `0fr ⇄ 1fr` + `flow-root`（零测量误差、连点自然反向、无二次滚屏跳动）；
   * 旧内核自动回退到精准亚像素高度补间。
   */
  function animateAccordion(acc, open, opts) {
    if (!acc) { return; }
    var inner = acc.firstElementChild;
    dropFoldAnim(acc);
    acc.dataset.open = open ? '1' : '0';
    if (!inner) { finishFold(acc); return; }
    var rm = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
    var perf = (AR.Motion && AR.Motion.perfLevel) ? AR.Motion.perfLevel() : 'full';
    var m = AR.Motion ? AR.Motion.get('contentIn') : null;
    if (m && !m.dur && !rm) {
      acc.classList.remove('ar-acc-legacy');
      acc.classList.toggle('is-open', !!open);
      finishFold(acc);
      return;
    }
    if (rm) {
      acc.classList.remove('ar-acc-legacy');
      acc.style.overflow = '';
      acc.style.height = '';
      acc.classList.toggle('is-open', !!open);
      acc.hidden = !open;
      if (open && inner.animate) {
        inner.__fadeAnim = inner.animate(
          [{ opacity: 0 }, { opacity: 1 }],
          { duration: Math.min(110, Math.round(110 / motionSpeed())), easing: 'ease', fill: 'none' }
        );
      }
      return;
    }
    if (supportsGridRowTransition()) {
      acc.classList.remove('ar-acc-legacy');
      acc.style.overflow = '';
      acc.style.height = '';
      if (open) {
        if (acc.hidden) {
          acc.classList.remove('is-open');
          acc.hidden = false;
          void acc.offsetHeight;
        }
        acc.classList.add('is-open');
        return;
      }
      if (acc.hidden) {
        acc.classList.remove('is-open');
        return;
      }
      acc.classList.remove('is-open');
      var hideIfClosed = function () {
        if (acc.__foldTimer) { clearTimeout(acc.__foldTimer); acc.__foldTimer = 0; }
        if (acc.__endFn && acc.removeEventListener) {
          try { acc.removeEventListener('transitionend', acc.__endFn); } catch (e0) { }
          acc.__endFn = null;
        }
        if (acc.dataset.open !== '1') { acc.hidden = true; }
      };
      acc.__endFn = function (ev) {
        if (ev && (ev.target !== acc || ev.propertyName !== 'grid-template-rows')) { return; }
        hideIfClosed();
      };
      if (acc.addEventListener) { acc.addEventListener('transitionend', acc.__endFn); }
      acc.__foldTimer = setTimeout(hideIfClosed, Math.round((perf === 'min' ? 200 : 280) / motionSpeed()) + 80);
      return;
    }
    acc.classList.add('ar-acc-legacy');
    acc.classList.toggle('is-open', !!open);
    if (!acc.animate) { finishFold(acc); return; }
    var spd = motionSpeed();
    var dur = Math.max(140, Math.round(280 / spd));
    if (perf === 'min') { dur = Math.min(dur, 200); }
    var ease = 'cubic-bezier(.22,1,.36,1)';
    var fromH = acc.hidden ? 0 : acc.getBoundingClientRect().height;
    var curOp = 1;
    try { curOp = parseFloat(getComputedStyle(inner).opacity); } catch (e) { curOp = 1; }
    if (!isFinite(curOp)) { curOp = 1; }
    acc.hidden = false;
    acc.style.overflow = 'hidden';
    acc.style.height = fromH + 'px';
    void acc.offsetHeight;
    var toH = open ? (inner.getBoundingClientRect().height || acc.scrollHeight) : 0;
    var anim = acc.animate(
      [{ height: fromH.toFixed(2) + 'px' }, { height: toH.toFixed(2) + 'px' }],
      { duration: dur, easing: ease, fill: 'forwards' }
    );
    acc.__hAnim = anim;
    if (inner.animate) {
      inner.__fadeAnim = inner.animate(
        open
          ? [{ opacity: fromH === 0 ? 0 : curOp, transform: 'translate3d(0,-4px,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }]
          : [{ opacity: curOp, transform: 'translate3d(0,0,0)' }, { opacity: 0, transform: 'translate3d(0,-3px,0)' }],
        { duration: dur, easing: ease, fill: open ? 'none' : 'forwards' }
      );
    }
    anim.onfinish = function () {
      if (acc.__hAnim !== anim) { return; }
      finishFold(acc);
    };
    acc.__foldTimer = setTimeout(function () {
      acc.__foldTimer = 0;
      if (acc.__hAnim === anim) { finishFold(acc); }
    }, dur + 240);
  }

  /**
   * 作业面板的展开 / 收起：统一委托到两层抽屉引擎。
   */
  function toggleHwBox(box, open) {
    if (!box) { return; }
    var target = (box.classList && box.classList.contains('ar-acc')) ? box : (box.closest ? box.closest('.ar-acc') : null);
    if (target) {
      animateAccordion(target, open);
      return;
    }
    var acc = wrapAccordion(box, !box.hidden);
    if (box.parentNode) { box.parentNode.insertBefore(acc, box); acc.firstElementChild.appendChild(box); box.hidden = false; }
    animateAccordion(acc, open);
  }

  /** 卸掉折叠动画：一定要 cancel —— 光清内联 height 是没用的，动画还在给高度供值 */
  function dropFoldAnim(box) {
    var a = box && box.__hAnim;
    var inner = box && box.firstElementChild;
    var fa = inner && inner.__fadeAnim;
    if (box && box.__foldTimer) { clearTimeout(box.__foldTimer); box.__foldTimer = 0; }
    if (box && box.__endFn && box.removeEventListener) {
      try { box.removeEventListener('transitionend', box.__endFn); } catch (e0) { }
      box.__endFn = null;
    }
    if (box) { box.__hAnim = null; }
    if (inner) { inner.__fadeAnim = null; }
    if (a && a.cancel) { try { a.cancel(); } catch (e) { /* 已经卸掉了 */ } }
    if (fa && fa.cancel) { try { fa.cancel(); } catch (e) { /* 已经卸掉了 */ } }
  }

  /**
   * 展开之后，如果新露出来的内容被挡在滚动区下面，就轻轻滚进来。
   * 只在"真的超出"时才动，并且走 scrollTo 的平滑过渡（不硬跳）。
   */
  function revealInScroll(node) {
    if (!node || !node.getBoundingClientRect) { return; }
    var host = node.closest ? node.closest('.scroll') : null;
    if (!host) { return; }
    var over = node.getBoundingClientRect().bottom - host.getBoundingClientRect().bottom;
    if (over <= 6) { return; }
    var top = host.scrollTop + over + 10;
    try {
      if (host.scrollTo) { host.scrollTo({ top: top, behavior: 'smooth' }); }
      else { host.scrollTop = top; }
    } catch (e) { host.scrollTop = top; }
  }

  /** 收尾：清掉内联尺寸，按**当前** data-open 决定隐藏还是展开（不读闭包里的旧值） */
  function finishFold(box) {
    if (!box) { return; }
    dropFoldAnim(box);
    box.style.overflow = '';
    box.style.height = '';
    box.hidden = box.dataset.open !== '1';
  }

  function hwVisibleInNext() {
    var sem = AR.Store.currentSemester();
    var items = AR.Schedule.dayItems(new Date(), sem);
    if (!items.length) { return true; }                     // 今天没课也照常显示作业
    var now = new Date();
    var nowMin = now.getHours() * 60 + now.getMinutes();
    var first = items[0], last = items[items.length - 1];
    var startMin = first.startMin != null ? first.startMin : null;
    var endMin = last.endMin != null ? last.endMin : null;
    if (endMin == null) { return true; }
    /**
     * "今天的课都上完了" = 晚于最后一节下课，或者**还没到第一节上课**
     * （凌晨看今日页时，昨天那份作业当然要继续挂着）。
     */
    if (startMin != null && nowMin < startMin) { return true; }
    return nowMin >= endMin;
  }

  /** 未完成作业条数（窄栏摘要里也报一句，免得被压成一条摘要就看不见作业了） */
  function hwOpenCount() {
    if (!AR.Store.homeworkSettings || !AR.Store.homeworkSettings().on) { return 0; }
    var b = AR.Store.taskBoard(U.dateKey(new Date()));
    return b.open.length;
  }

  /** 作业卡片要不要出现：只看作业功能开关（长期任务有自己独立的卡片，不再寄生在这里） */
  function hwZoneVisible() {
    return !!(AR.Store.homeworkSettings && AR.Store.homeworkSettings().on);
  }

  /** 长期任务卡片要不要出现：有任何一条"要在今日页显示"的 */
  function ltZoneVisible() {
    return !!(AR.Store.longTaskTodayList && AR.Store.longTaskTodayList().length);
  }

  /** 改完长期任务 / 作业设置后：设置页那份清单 + 今日页的面板一起刷新 */
  function refreshHomeworkPanels() {
    if (AR.Panels && AR.Panels.renderLongTaskList) { AR.Panels.renderLongTaskList(); }
    refreshHomework();
  }

  /* ── 长期任务（v0.3.7）──────────────────────────────────────
     志愿时长、阅读量这种"攒进度"的目标：**独立一张卡片**（不折在作业卡里），
     单独统计，作业的条数 / 完成率里不会混进它们。 */

  function ltNum(n) {
    var v = Math.round((Number(n) || 0) * 100) / 100;
    return String(v);
  }

  /**
   * 「长期任务」独立卡片（v0.3.8b：从作业卡片里拆出来，不再折叠在一起）。
   * hideEmpty=true → 一条都没有时返回 null（今日页 / 最近的课里不占位）；
   * hideEmpty=false → 永远返回卡片，空的时候给一句提示（自定义模块页用）。
   */
  function longTaskCard(hideEmpty) {
    var list = AR.Store.longTaskTodayList ? AR.Store.longTaskTodayList() : [];
    if (hideEmpty && !list.length) { return null; }
    var card = el('<div class="hw-card"></div>');
    card.setAttribute('data-hwnode', 'lt');
    card.__rebuild = function () { return longTaskCard(hideEmpty); };
    card.appendChild(el('<div class="hw-head">' + arIcoBadge('tasks')
      + '<span class="hw-t">长期任务</span>'
      + (list.length ? '<span class="hw-n">' + list.length + ' 项</span>' : '') + '</div>'));
    var bodyEl = el('<div class="hw-body"></div>');
    if (!list.length) {
      bodyEl.appendChild(el('<div class="muted" style="padding:2px 4px 6px">还没有长期任务。比如「志愿时长 · 目标 20 小时」，在设置里新建。</div>'));
    } else {
      var todayK = U.dateKey(new Date());
      for (var i = 0; i < list.length; i++) { bodyEl.appendChild(longTaskRow(list[i], todayK)); }
    }
    card.appendChild(bodyEl);
    return card;
  }

  /** 一条长期任务：色点 + 名称 + 进度条 + 累计/目标（今日有进度就补一句） */
  function longTaskRow(t, todayK) {
    var s = AR.Store.longTaskStats(t, todayK);
    var color = U.colorHex(t.colorKey || '#5B8DEF');
    var node = el('<button class="lt-row' + (s.done ? ' done' : '') + '" type="button">'
      + '<span class="lt-dot" style="background:' + U.escapeHtml(color) + '"></span>'
      + '<span class="lt-main">'
      + '<span class="lt-name">' + U.escapeHtml(t.name || '未命名') + '</span>'
      + '<span class="lt-bar"><i style="width:' + Math.round(s.rate * 100) + '%;background:'
      + U.escapeHtml(color) + '"></i></span>'
      + '</span>'
      + '<span class="lt-val">' + ltNum(s.total) + ' / ' + ltNum(s.target)
      + ' <em>' + U.escapeHtml(t.unit || '') + '</em>'
      + (s.today ? '<span class="lt-today">今日 +' + ltNum(s.today) + '</span>' : '')
      + '</span></button>');
    node.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openLongTaskEntry(t);
    });
    return node;
  }

  /**
   * 长期任务 · 记一笔 —— 「快速添加」和「手动记一笔」两套逻辑分开（v0.3.8c）：
   *   快速添加：+1 / +2 / +5 / −1 点了立刻入账，旁边就是「↶ 撤销上一笔」；
   *     它只原地刷新「进度」和「最近记录」两块，碰都不碰下面的输入框。
   *   手动记一笔：数量 + 备注 + 保存，输入的内容只有保存说了算 ——
   *     快速添加 / 撤销怎么折腾都不会清掉输入。以前每次操作都整张弹窗重画，
   *     输入到一半的数字被抹掉，再点保存就变成空保存 —— 「时长根本没变」就是这么来的。
   * 删记录走 removeEntryRobust：老数据没有 id 也能删，真删掉才提示成功。
   * 数量框默认留空：什么都不干点保存会提示先填数量，不会白记一笔。
   * 打开弹窗 / 点快捷键都不自动聚焦输入框，避免输入法自己弹出来。
   */
  function openLongTaskEntry(t) {
    var cur = (AR.Store.longTaskById && AR.Store.longTaskById(t.id)) || t;
    var body = el('<div class="lt-sheet">'
      + '<div id="ltTop"></div>'
      + '<div class="lt-quick" id="ltQuick"></div>'
      + '<div class="field"><label class="field-label">数量（' + U.escapeHtml(cur.unit || '') + '）</label>'
      + '<input class="input" id="ltAmount" type="number" inputmode="decimal" step="0.5" placeholder="留空直接保存会提示先填数量"></div>'
      + '<div class="field"><label class="field-label">备注（可不填）</label>'
      + '<input class="input" id="ltNote" placeholder="例如：社区志愿服务中心"></div>'
      + '<div class="lt-recent" id="ltRecent"></div></div>');
    fillEntryTop(body.querySelector('#ltTop'), cur);
    fillEntryQuick(body.querySelector('#ltQuick'), cur);
    fillEntryRecent(body.querySelector('#ltRecent'), cur);

    openModal({
      title: '记一笔',
      sub: (cur.name || '未命名') + ' · ' + (cur.unit || ''),
      body: body,
      actions: [
        {
          label: '编辑目标', onClick: function () { openLongTaskEdit(cur); }
        },
        {
          label: '保存', kind: 'primary', onClick: function (close) {
            // 读「活的」输入框：快速添加 / 撤销永远不重建它，手输的值一直在。
            var card = $('modalCard');
            var raw = ((card.querySelector('#ltAmount') || {}).value || '').trim();
            var amt = Number(raw);
            if (!raw || !isFinite(amt) || !amt) {
              toast('先填数量，或用上面的快速添加（点一下记一笔）');
              return;
            }
            var note = (card.querySelector('#ltNote') || {}).value || '';
            AR.Store.longTaskAddEntry(cur.id, amt, note);
            AR.Bridge.haptic('medium', $('modalCard'));
            close();
            refreshHomework();
            toast('已记 ' + (amt > 0 ? '+' : '') + ltNum(amt) + (cur.unit ? ' ' + cur.unit : ''));
          }
        },
        { label: '取消', onClick: function (close) { close(); } }
      ]
    });
    // 不弹输入法：打开后把焦点从输入框上挪开（以前这里会自动聚焦数量框，
    // 输入法跟着弹出来；部分 WebView 还会自己聚焦第一个输入框，一并挡掉）。
    setTimeout(blurSoftInputs, 0);
  }

  /**
   * 删一笔记录。老数据的 entry 可能没有 id：按对象引用 / 时间+数量兜底。
   * 真删掉才返回 true —— 不再出现"提示已撤销、记录还在"的假撤销。
   */
  function removeEntryRobust(taskId, e) {
    if (!e) { return false; }
    if (e.id && AR.Store.longTaskRemoveEntry(taskId, e.id)) {
      // v0.4.1：这一笔也进回收站，5 秒内可撤销
      toastUndo('已删掉这一笔', '撤销', function () {
        AR.Store.restore('longTaskEntries', e.id, taskId);
        refreshEntryBody(AR.Store.longTaskById(taskId));
      });
      return true;
    }
    var t = AR.Store.longTaskById ? AR.Store.longTaskById(taskId) : null;
    var arr = (t && t.entries) || [];
    for (var i = arr.length - 1; i >= 0; i--) {
      if (arr[i] === e || (arr[i].at === e.at && arr[i].amount === e.amount)) {
        arr[i].deletedAt = new Date().toISOString();   // 老数据没有 id：软删除兜底
        t.updatedAt = arr[i].deletedAt;
        AR.Store.save(true);
        return true;
      }
    }
    return false;
  }

  /** 弹窗里动态的三块原地刷新：进度 / 快速添加 / 最近记录。
   *  输入框（数量 / 备注）永远不动 —— 这是「快速添加独立逻辑」的核心。 */
  function refreshEntryBody(cur) {
    var card = $('modalCard');
    if (!card) { return; }
    var top = card.querySelector('#ltTop');
    var quick = card.querySelector('#ltQuick');
    var recent = card.querySelector('#ltRecent');
    if (top) { fillEntryTop(top, cur); }
    if (quick) { fillEntryQuick(quick, cur); }
    if (recent) { fillEntryRecent(recent, cur); }
    refreshHomework();
  }

  function fillEntryTop(node, cur) {
    if (!node) { return; }
    var todayK = U.dateKey(new Date());
    var s = AR.Store.longTaskStats(cur, todayK);
    var unit = cur.unit || '';
    var color = U.colorHex(cur.colorKey || '#5B8DEF');
    node.innerHTML = '<div class="lt-top">'
      + '<div class="lt-top-name">' + U.escapeHtml(cur.name || '未命名') + '</div>'
      + '<div class="lt-top-val"><b>' + ltNum(s.total) + '</b>'
      + '<span class="muted"> / ' + ltNum(s.target) + ' ' + U.escapeHtml(unit) + '</span></div>'
      + '<div class="lt-bar big"><i style="width:' + Math.round(s.rate * 100) + '%;background:'
      + U.escapeHtml(color) + '"></i></div>'
      + '<div class="lt-top-sub">今日 +' + ltNum(s.today) + ' · 近 7 天 +' + ltNum(s.week)
      + ' · 完成率 ' + s.percent + '%</div>'
      + '</div>';
  }

  /** 快速添加区：点了立刻入账，「↶ 撤销上一笔」就在旁边 —— 自成一套。 */
  function fillEntryQuick(node, cur) {
    if (!node) { return; }
    node.innerHTML = '';
    var quicks = [1, 2, 5, -1];
    for (var q = 0; q < quicks.length; q++) {
      (function (amt) {
        var b = el('<button class="chip-btn" type="button">' + (amt > 0 ? '+' : '') + ltNum(amt) + '</button>');
        b.addEventListener('click', function () {
          var note = ((($('modalCard') || {}).querySelector('#ltNote') || {}).value) || '';
          var e = AR.Store.longTaskAddEntry(cur.id, amt, note);
          if (!e) { toast('记不上，换个数量试试'); return; }
          AR.Bridge.haptic('medium', b);
          toast('已记 ' + (amt > 0 ? '+' : '') + ltNum(amt) + (cur.unit ? ' ' + cur.unit : ''));
          refreshEntryBody(cur);   // 只刷进度 / 最近记录，输入框一个字不动
        });
        node.appendChild(b);
      })(quicks[q]);
    }
    if (AR.Store.longTaskRecentEntries(cur, 1).length) {
      var undo = el('<button class="chip-btn lt-undo" type="button">↶ 撤销上一笔</button>');
      undo.addEventListener('click', function () {
        var last = AR.Store.longTaskRecentEntries(cur, 1)[0];
        if (!removeEntryRobust(cur.id, last)) { toast('没有可撤销的记录'); return; }
        AR.Bridge.haptic('warn', undo);
        toast('已撤销上一笔');
        refreshEntryBody(cur);
      });
      node.appendChild(undo);
    }
  }

  function fillEntryRecent(node, cur) {
    if (!node) { return; }
    /* 行点击展开详情：委托绑在容器上，refreshEntryBody 重画后不会丢 */
    tkRecExpandBind(node, 'long', function () {
      return (AR.Store.longTaskById && AR.Store.longTaskById(cur.id)) || cur;
    }, function (task) {
      return (task && task.unit) ? String(task.unit) : '';
    });
    node.innerHTML = '';
    var recents = AR.Store.longTaskRecentEntries(cur, 6);
    if (!recents.length) { return; }
    node.appendChild(el('<div class="lt-recent-title">最近记录 · 点一行看详情 · 点 ✕ 删掉记错的一笔</div>'));
    for (var r = 0; r < recents.length; r++) {
      (function (e) {
        var day = AR.Store.longTaskEntryDay(e);
        var d = day ? U.parseDateKey(day) : null;
        var label = d ? ((d.getMonth() + 1) + '/' + d.getDate()) : '';
        var row = el('<div class="lt-recent-row" data-rec-expand="1" data-rec-id="'
          + U.escapeHtml(e.id || '') + '" style="cursor:pointer">'
          + tkRecArrowSpan()
          + '<span class="lt-recent-amt">' + ltNum(e.amount) + '</span>'
          + '<span class="lt-recent-day">' + label + '</span>'
          + '<span class="lt-recent-note">' + U.escapeHtml(e.note || '') + '</span>'
          + '<button class="lt-del" type="button" title="删掉这一笔">✕</button></div>');
        row.__entry = e;   /* 老数据没有 id 时也能定位到这一笔 */
        row.querySelector('.lt-del').addEventListener('click', function () {
          if (!removeEntryRobust(cur.id, e)) { toast('没删掉，再试一次'); return; }
          AR.Bridge.haptic('warn', row);
          toast('已删掉这一笔');
          refreshEntryBody(cur);
        });
        node.appendChild(row);
      })(recents[r]);
    }
  }

  /** 让软键盘不自己弹出来：只要焦点落在输入框上就挪开（用户主动点输入框不受影响） */
  function blurSoftInputs() {
    var ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && ae.blur) { ae.blur(); }
  }

  /** 长期任务 · 新建 / 编辑（设置页里点「＋ 新建」或点某一条） */
  function openLongTaskEdit(t) {
    var isNew = !t;
    var cur = t || { name: '', unit: '小时', target: 20, colorKey: 'blue', showInToday: true };
    var picked = cur.colorKey || 'blue';
    var swatchHtml = '';
    for (var i = 0; i < U.PALETTE.length; i++) {
      swatchHtml += '<button type="button" class="swatch' + (U.PALETTE[i].key === picked ? ' active' : '')
        + '" data-color="' + U.PALETTE[i].key + '" title="' + U.PALETTE[i].name
        + '" style="background:' + U.PALETTE[i].hex + '"></button>';
    }
    var body = el('<div class="lt-edit">'
      + '<div class="field"><label class="field-label">名称</label>'
      + '<input class="input" id="ltName" placeholder="例如：志愿时长" value="'
      + U.escapeHtml(cur.name || '') + '"></div>'
      + '<div class="field"><label class="field-label">单位</label>'
      + '<input class="input" id="ltUnit" placeholder="小时 / 次 / 篇 / 公里" value="'
      + U.escapeHtml(cur.unit || '') + '"></div>'
      + '<div class="field"><label class="field-label">目标值</label>'
      + '<input class="input" id="ltTarget" type="number" inputmode="decimal" min="0" step="1" value="'
      + ltNum(cur.target || 0) + '"></div>'
      + '<div class="field"><label class="field-label">颜色</label>'
      + '<div class="swatches" id="ltColors">' + swatchHtml + '</div></div>'
      + '<label class="lt-check"><input type="checkbox" id="ltShow"'
      + (cur.showInToday !== false ? ' checked' : '') + '>'
      + '<span>在今日页显示（独立的「长期任务」卡片，和作业分开统计）</span></label>'
      + '</div>');
    var units = ['小时', '次', '篇', '公里', '页'];
    var ubox = el('<div class="lt-units"></div>');
    body.querySelector('#ltUnit').parentNode.appendChild(ubox);
    for (var u = 0; u < units.length; u++) {
      (function (txt) {
        var b = el('<button class="chip-btn" type="button">' + txt + '</button>');
        b.addEventListener('click', function () {
          body.querySelector('#ltUnit').value = txt;
          AR.Bridge.haptic('light', b);
        });
        ubox.appendChild(b);
      })(units[u]);
    }
    var sws = body.querySelectorAll('#ltColors .swatch');
    for (var k = 0; k < sws.length; k++) {
      (function (sw) {
        sw.addEventListener('click', function () {
          picked = sw.getAttribute('data-color');
          for (var m = 0; m < sws.length; m++) { sws[m].classList[sws[m] === sw ? 'add' : 'remove']('active'); }
          AR.Bridge.haptic('light', sw);
        });
      })(sws[k]);
    }
    var actions = [];
    if (!isNew) {
      actions.push({
        label: '删除', kind: 'danger', onClick: function (close) {
          openModal({
            title: '删除这项长期任务？',
            sub: (cur.name || '') + ' · ' + ltNum((AR.Store.longTaskStats(cur, U.dateKey(new Date()))).total)
              + (cur.unit ? ' ' + cur.unit : ''),
            body: '<p class="muted">记录会一起删掉，删了就找不回来。'
              + '只是想让它不在今日页出现的话，关掉「在今日页显示」就行。</p>',
            actions: [
              { label: '取消', onClick: function (c2) { c2(); openLongTaskEdit(cur); } },
              {
                label: '确认删除', kind: 'danger', onClick: function (c2) {
                  AR.Store.longTaskRemove(cur.id);
                  AR.Bridge.haptic('warn', $('modalCard'));
                  c2();
                  AR.UI.refreshHomeworkPanels();
                  refreshHomework();
                  // v0.4.1：软删除 + 5 秒撤销
                  toastUndo('已删除长期任务：' + (cur.name || ''), '撤销', function () {
                    AR.Store.restore('longTasks', cur.id);
                    AR.UI.refreshHomeworkPanels();
                    refreshHomework();
                  });
                }
              }
            ]
          });
        }
      });
    }
    actions.push({
      label: '保存', kind: 'primary', onClick: function (close) {
        var name = (body.querySelector('#ltName').value || '').trim();
        if (!name) { toast('先给它起个名字'); return; }
        var patch = {
          name: name,
          unit: (body.querySelector('#ltUnit').value || '').trim() || '次',
          target: Number(body.querySelector('#ltTarget').value) || 0,
          colorKey: picked,
          showInToday: !!body.querySelector('#ltShow').checked
        };
        if (!isNew) { patch.id = cur.id; }
        var saved = AR.Store.longTaskUpsert(patch);
        AR.Bridge.haptic('medium', $('modalCard'));
        close();
        AR.UI.refreshHomeworkPanels();
        refreshHomework();
        toast((isNew ? '已新建：' : '已保存：') + (saved ? saved.name : name));
      }
    });
    actions.push({ label: '取消', onClick: function (close) { close(); } });
    openModal({
      title: isNew ? '新建长期任务' : '编辑长期任务',
      sub: isNew ? '比如「志愿时长 · 目标 20 小时」' : (cur.name || ''),
      body: body,
      actions: actions
    });
    // 不弹输入法：编辑弹窗打开后把焦点挪出输入框，想填的时候再手动点
    setTimeout(blurSoftInputs, 0);
  }

  /**
   * 作业面板。
   *   mode = 'today' → 一条汇总（点开就地展开，默认收起）
   *   mode = 'next'  → 直接铺开条目（当天课都上完之后）
   * 长期任务不再折在这里（v0.3.8b），它有自己独立的一张卡片（longTaskCard）。
   */
  function homeworkNode(mode) {
    var board = AR.Store.taskBoard ? AR.Store.taskBoard(U.dateKey(new Date())) : { open: [], done: [], doneWeek: [] };
    var openN = board.open.length, doneN = board.done.length;
    var weekN = (board.doneWeek || []).length;
    if (mode === 'today') {
      var wrap = el('<div class="hw-card" id="hwToday"></div>');
      wrap.setAttribute('data-hwnode', 'hw');
      wrap.__rebuild = function () { return homeworkNode('today'); };
      if (!openN && !doneN && !weekN) { wrap.hidden = true; return wrap; }
      var sum = el('<button class="hw-sum' + (hwOpen ? ' open' : '') + '" type="button">'
        + arIcoBadge('homework')
        + '<span class="hw-t">作业</span>'
        + '<span class="hw-n">' + (openN ? openN + ' 条未完成' : '已全部完成')
        + (doneN ? ' · 已完成 ' + doneN : '') + '</span>'
        + '<span class="hw-chev">▸</span></button>');
      var body = el('<div class="hw-body"></div>');
      body.appendChild(hwListBox(board));
      var bodyAcc = wrapAccordion(body, hwOpen);
      sum.addEventListener('click', function () {
        AR.Bridge.haptic('light', sum);
        hwOpen = !hwOpen;
        animateAccordion(bodyAcc, hwOpen, { reveal: true });
        sum.classList.toggle('open', hwOpen);
      });
      wrap.appendChild(sum);
      wrap.appendChild(bodyAcc);
      return wrap;
    }
    var box = el('<div class="hw-card" id="hwNext"></div>');
    box.setAttribute('data-hwnode', 'hw');
    box.__rebuild = function () { return homeworkNode('next'); };
    if (!openN && !doneN && !weekN) { box.hidden = true; return box; }
    box.appendChild(el('<div class="hw-head">' + arIcoBadge('homework') + '<span class="hw-t">今日作业</span>'
      + '<span class="hw-n">' + (openN ? openN + ' 条未完成' : '已全部完成')
      + (doneN ? ' · 已完成 ' + doneN : '') + '</span></div>'));
    box.appendChild(hwListBox(board));
    return box;
  }

  /**
   * 只重画作业 / 长期任务相关的卡片（不整页重画，展开状态和滚动位置都不受影响）。
   * 凡是带 data-hwnode + __rebuild 的节点都会就地重建 —— 今日页、最近的课、
   * 自定义模块页里的实例一起刷新，不会只更新第一份。
   */
  function refreshHomework() {
    var nodes = document.querySelectorAll('[data-hwnode]');
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n.__rebuild || !n.parentNode) { continue; }
      try { n.parentNode.replaceChild(n.__rebuild(), n); } catch (e) { }
    }
  }

  /* ══════════════════════════════════════════════════════════════
     作业统计弹窗（v0.5.3：四页，和「任务数据分析」共用一套组件）

     总览 / 趋势 / 按课程 / 记录 —— 热力图并进总览；「洞察」页取消，
     其中三条最有用（拖最久 / 按时率 / 积压峰值）落在总览尾部。
     样式全部复用 .tk-*（任务数据分析那套），动画也走同一条路：
     contentIn 进场 + tkGrow 柱子 + tkWipe 横条 + tkDraw 折线。
     数字仍然只来自 AR.Store.taskStats()，这里只管排版。
     ══════════════════════════════════════════════════════════════ */

  var HW_STAT_PAGES = [
    { k: 'overview', t: '总览' }, { k: 'trend', t: '趋势' },
    { k: 'course', t: '按课程' }, { k: 'record', t: '记录' }
  ];
  var HW_STAT = { page: 'overview', state: 'all', course: 'all', fold: {}, heat: '', courseOpen: null, day: '' };

  function hwStatDateLong(dayKey) {
    var d = U.parseDateKey(dayKey);
    if (!d) { return dayKey || ''; }
    return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 · ' + U.WEEKDAY_NAMES[U.weekdayOf(d)];
  }

  /** KPI 格：和任务数据分析同一套（tk-kpi / tk-kbar / tk-kd），第 4 个参数是进度 0–100 */
  function hwStatKpi(label, value, unit, pct, sub) {
    var h = '<div class="tk-kpi"><div class="tk-kl">' + U.escapeHtml(label) + '</div>'
      + '<div class="tk-kv">' + value + (unit ? '<i> ' + U.escapeHtml(unit) + '</i>' : '') + '</div>';
    if (pct != null) {
      var w = Math.max(0, Math.min(100, Math.round(pct)));
      h += '<div class="tk-kbar"><i style="width:' + w + '%"></i></div>';
    }
    return h + (sub || '') + '</div>';
  }

  /** 近 30 天柱状图：柱高按峰值归一，包在 tk-chart 玻璃卡里（包 casing 与任务数据分析一致） */
  function hwStatBars(vals) {
    var mx = 1, i, h = '', today = new Date();
    for (i = 0; i < vals.length; i++) { if (vals[i] > mx) { mx = vals[i]; } }
    for (i = 0; i < vals.length; i++) {
      var px = vals[i] ? Math.max(3, Math.round(vals[i] / mx * 92)) : 3;
      var dk = U.dateKey(U.addDays(today, -(vals.length - 1 - i)));
      var dLbl = (i === vals.length - 1) ? (dk.slice(5) + ' (今天)') : dk.slice(5);
      h += '<span class="tk-cbar" data-ctip="' + U.escapeHtml(dLbl + '|完成 ' + vals[i] + ' 条')
        + '" style="height:' + px + 'px;'
        + (vals[i] ? '' : 'opacity:.16;') + 'animation-delay:' + (i * 9) + 'ms"></span>';
    }
    return '<div class="tk-chart"><div class="tk-cbars">' + h + '</div>'
      + '<div class="tk-axis"><span>30 天前</span><span>峰值 ' + mx + ' 条</span><span>今天</span></div></div>';
  }

  /** 近 30 天折线（tk-spark + tkDraw 描线，和任务数据分析同一套） */
  function hwStatLine(vals) {
    var W = 500, H = 100, pad = 6, mx = 1, i, pts = [], ser = [], today = new Date();
    for (i = 0; i < vals.length; i++) { if (vals[i] > mx) { mx = vals[i]; } }
    for (i = 0; i < vals.length; i++) {
      var x = pad + i * ((W - pad * 2) / Math.max(1, vals.length - 1));
      var y = H - pad - (vals[i] / mx) * (H - pad * 2);
      pts.push(x.toFixed(1) + ',' + y.toFixed(1));
      var dk = U.dateKey(U.addDays(today, -(vals.length - 1 - i)));
      ser.push(((i === vals.length - 1) ? (dk.slice(5) + ' (今天)') : dk.slice(5)) + ':' + vals[i] + ':完成 ' + vals[i] + ' 条');
    }
    return '<div class="tk-chart" data-cseries="' + U.escapeHtml(ser.join('|'))
      + '" data-cmax="' + mx + '" data-cpad="' + pad + '" data-cw="' + W + '" data-ch="' + H + '">'
      + '<svg class="tk-spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">'
      + '<polyline points="' + pts.join(' ') + '" fill="none" stroke="var(--accent)" stroke-width="2" '
      + 'stroke-linejoin="round" stroke-linecap="round"/></svg>'
      + '<div class="tk-axis"><span>30 天前</span><span>峰值 ' + mx + ' 条</span><span>今天</span></div></div>';
  }

  function hwStatWeekday(wd) {
    var mx = 1, i, h = '';
    for (i = 0; i < 7; i++) { if (wd[i] > mx) { mx = wd[i]; } }
    for (i = 0; i < 7; i++) {
      var wName = U.WEEKDAY_NAMES[i + 1];
      h += '<div class="tk-wdrow" data-ctip="' + U.escapeHtml(wName + '|累计完成 ' + wd[i] + ' 条') + '">'
        + '<span class="tk-wdn">' + wName.replace('周', '') + '</span>'
        + '<span class="tk-wdt"><i style="width:' + Math.round(wd[i] / mx * 100) + '%;animation-delay:'
        + (i * 40) + 'ms"></i></span>'
        + '<span class="tk-wdc">' + wd[i] + '</span></div>';
    }
    return h;
  }

  /**
   * 12 周热力图（v0.5.3 重写）
   *   · 按真实周对齐（周一开头）—— 行标签「一…日」才对得上真的星期；
   *   · 今天之后不画格子（留白）—— v0.5.2 是按 84 天硬排，最后一列其实是周二→周一，
   *     「今天」掉到「日」那行，看着像把接下来几天也画满了；
   *   · 今天那格描一圈主题色，点格子看那天的完成数。
   * 数据仍来自 taskStats().daily（84 项，最后一项 = 今天），这里只负责摆位置。
   */
  function hwStatHeat(daily) {
    var today = new Date();
    var todayK = U.dateKey(today);
    var monday = U.mondayOf(today);
    var idxOf = {}, months = '', lastM = -1, cols = '', c, d, i;
    for (i = 0; i < daily.length; i++) { idxOf[daily[i].day] = i; }
    for (c = 0; c < 12; c++) {
      var cells = '';
      for (d = 0; d < 7; d++) {
        var day = U.addDays(monday, (c - 11) * 7 + d);
        var k = U.dateKey(day);
        var isFuture = k > todayK;
        var isToday = k === todayK;
        var lv = '', it = null;
        if (!isFuture) {
          it = idxOf[k] != null ? daily[idxOf[k]] : null;
          if (it && it.done >= 3) { lv = ' l3'; }
          else if (it && it.done === 2) { lv = ' l2'; }
          else if (it && it.done === 1) { lv = ' l1'; }
        }
        var ctip = '';
        if (!isFuture) {
          var dNum = it ? it.done : 0;
          var aNum = it ? it.assigned : 0;
          ctip = ' data-ctip="' + U.escapeHtml(hwStatDateLong(k) + (isToday ? ' (今天)' : '')
            + '|完成 ' + dNum + ' 条 · 布置 ' + aNum + ' 条') + '"';
        }
        cells += '<i class="tk-hcell' + (isFuture ? ' future' : lv)
          + (isToday ? ' today' : '') + (HW_STAT.heat === k ? ' sel' : '') + '"'
          + (isFuture ? '' : ' data-hk="' + k + '"' + ctip)
          + ' style="animation-delay:' + (c * 20) + 'ms"></i>';
      }
      var mDay = U.addDays(monday, (c - 11) * 7);
      var m = mDay.getMonth();
      months += '<span>' + (m !== lastM ? ((m + 1) + ' 月') : '') + '</span>';
      lastM = m;
      cols += '<div class="tk-hcol">' + cells + '</div>';
    }
    var sel = null;
    if (HW_STAT.heat && idxOf[HW_STAT.heat] != null) { sel = daily[idxOf[HW_STAT.heat]]; }
    var detail = sel
      ? (hwStatDateLong(sel.day) + (sel.day === todayK ? '（今天）' : '')
        + ' · 完成 <b>' + sel.done + ' 条</b> · 当天布置 <b>' + sel.assigned + ' 条</b>'
        + ' <span class="tk-clink" data-hday="' + sel.day + '">展开 →</span>')
      : '点一个格子看那天完成了多少。';
    return '<div class="tk-heat">'
      + '<div class="tk-hdays"><i>一</i><i>二</i><i>三</i><i>四</i><i>五</i><i>六</i><i>日</i></div>'
      + '<div class="tk-hmain"><div class="tk-hmonths">' + months + '</div>'
      + '<div class="tk-hgrid">' + cols + '</div>'
      + '<div class="tk-hlg">少<i class="tk-hcell"></i><i class="tk-hcell l1"></i>'
      + '<i class="tk-hcell l2"></i><i class="tk-hcell l3"></i>多</div>'
      + '</div></div>'
      + '<div class="tk-hdetail">' + detail + '</div>';
  }

  function hwStatIns(glyph, html) {
    return '<div class="tk-ins"><span class="tk-ic">' + glyph + '</span><p>' + html + '</p></div>';
  }

  /**
   * 三条结论（v0.5.2a：从总览搬到趋势页）。
   * 既然挂在「趋势」下，就只讲走势和节奏 —— 不再评课程好坏（那是「按课程」的事）。
   */
  function hwStatInsights(D) {
    var h = '', i, back, n2;
    var d7 = 0, d7prev = 0, active7 = 0;
    for (i = 0; i < D.daily.length; i++) {
      back = D.daily.length - 1 - i;
      n2 = D.daily[i].done;
      if (back < 7) { d7 += n2; if (n2) { active7++; } }
      else if (back < 14) { d7prev += n2; }
    }
    /* ① 近 7 天 vs 上期 */
    var delta = d7 - d7prev;
    h += hwStatIns(delta >= 0 ? '↗' : '↘',
      '近 7 天完成 <b>' + d7 + ' 条</b>'
      + (d7prev
        ? ('，比上期（' + d7prev + ' 条）' + (delta > 0 ? ('多 <b>' + delta + ' 条</b>')
          : (delta < 0 ? ('少 <b>' + (-delta) + ' 条</b>') : '持平')))
        : '，上期没有记录')
      + '；7 天里有 <b>' + active7 + ' 天</b>动过作业。');
    /* ② 连续天数 */
    h += hwStatIns('☆', D.streak.cur
      ? ('当前连续 <b>' + D.streak.cur + ' 天</b>都有作业勾掉'
        + (D.streak.best > D.streak.cur ? ('，最长记录 <b>' + D.streak.best + ' 天</b>') : '（就是最长记录了）')
        + '。')
      : (D.streak.best ? ('今天还没勾作业；最长连续 <b>' + D.streak.best + ' 天</b>。') : '还没有连续完成的记录。'));
    /* ③ 空窗 / 积压 —— 断档和堆积是趋势里真正该提醒的两件事 */
    if (D.gap.max) {
      h += hwStatIns('!', '最长 <b>' + D.gap.max + ' 天</b>没动作业（' + hwShortDate(D.gap.from)
        + ' → ' + hwShortDate(D.gap.to) + '）'
        + (D.peak.count ? ('；积压峰值 <b>' + D.peak.count + ' 条</b>（' + hwShortDate(D.peak.day) + '）。') : '。'));
    } else if (D.peak.count) {
      h += hwStatIns('!', '积压峰值 <b>' + hwShortDate(D.peak.day) + '</b>：那天同时挂着 <b>'
        + D.peak.count + ' 条</b>没完成。');
    }
    return h ? ('<div style="margin-top:14px">' + h + '</div>') : '';
  }

  /** 记录页 / 课程展开共用的一行：左布置日 · 文字 · 右截止日（红）· 已完成打勾日期 · 删除 */
  function hwStatRowHTML(t, todayK) {
    var info = AR.Store.taskDueInfo ? AR.Store.taskDueInfo(t, todayK) : { kind: 'none' };
    var overdue = !t.done && info.kind === 'overdue';
    var doneDay = t.done && AR.Store.taskDoneDay ? AR.Store.taskDoneDay(t) : '';
    return '<div class="hw-row' + (t.done ? ' done' : '') + (overdue ? ' has-od' : '') + '"'
      + ' data-hrow="' + U.escapeHtml(t.id) + '" data-hdone="' + (t.done ? '1' : '0') + '">'
      + (t.date ? '<span class="hw-date">' + hwShortDate(t.date) + '</span>' : '')
      + '<span class="hw-text">' + U.escapeHtml(t.text) + '</span>'
      + (t.due ? '<span class="hw-due' + (overdue ? ' od' : '') + '">' + hwShortDate(t.due) + '</span>' : '')
      + (t.done && doneDay ? '<span class="tk-when">✓ ' + hwShortDate(doneDay) + '</span>' : '')
      + '<button class="tk-x" type="button" title="删除">✕</button></div>';
  }

  /** 记录排序：未完成在前；各自按截止日近的在前（没截止日的按布置日新的在前） */
  function hwStatSort(a, b) {
    if (!!a.done !== !!b.done) { return a.done ? 1 : -1; }
    var da = a.done ? '' : String(a.due || '');
    var db = b.done ? '' : String(b.due || '');
    if (da && db && da !== db) { return da < db ? -1 : 1; }
    if (da && !db) { return -1; }
    if (!da && db) { return 1; }
    var ta = String(a.date || ''), tb = String(b.date || '');
    if (ta === tb) { return 0; }
    return ta > tb ? -1 : 1;
  }

  function hwStatCourseBody(row, todayK) {
    var all = AR.Store.taskList ? AR.Store.taskList() : [];
    var mine = [], i;
    for (i = 0; i < all.length; i++) {
      if (String(all[i].courseId || '') === String(row.id)) { mine.push(all[i]); }
    }
    mine.sort(hwStatSort);
    var shown = mine.slice(0, 8), h = '';
    for (i = 0; i < shown.length; i++) { h += hwStatRowHTML(shown[i], todayK); }
    h += '<div class="tk-tsmeta">按时完成 '
      + (row.onTimeRate >= 0 ? (row.onTimeOk + ' / ' + row.onTimeTotal) : '—')
      + (row.spendN ? (' · 平均 ' + row.avgSpend + ' 天勾掉一条') : '')
      + (mine.length > shown.length ? (' · 还有 ' + (mine.length - shown.length) + ' 条') : '')
      + '</div>'
      + '<span class="tk-clink" data-hlink="' + U.escapeHtml(row.id) + '">在记录页看全部 ' + mine.length + ' 条 →</span>';
    return '<div class="tk-cbody">' + h + '</div>';
  }

  function hwStatPageHTML(D) {
    var h = '', i;
    var todayK = U.dateKey(new Date());
    var today = new Date();

    if (HW_STAT.page === 'overview') {
      var vals = [];
      for (i = 0; i < D.trend.length; i++) { vals.push(D.trend[i].count); }
      h += '<div class="tk-kpis">'
        + hwStatKpi('本周完成率', D.weekRate + '%', '', D.weekRate,
          '<div class="tk-tsmeta">' + D.weekDone + ' / ' + D.weekTotal + ' 条</div>')
        + hwStatKpi('本学期', D.semRate + '%', '', D.semRate,
          '<div class="tk-tsmeta">' + D.done + ' / ' + D.total + ' 条</div>')
        + hwStatKpi('按时完成率', D.onTime.total ? (D.onTimeRate + '%') : '—', '',
          D.onTime.total ? D.onTimeRate : null,
          '<div class="tk-tsmeta">' + (D.onTime.total ? ('按 ' + D.onTime.total + ' 条有截止日的算') : '还没有带截止日的条目') + '</div>')
        + hwStatKpi('未完成', D.open, '条', null,
          '<div class="tk-kd ' + (D.overdue ? 'down' : 'up') + '">'
          + (D.overdue ? ('其中逾期 ' + D.overdue + ' 条') : '没有逾期') + '</div>')
        + '</div>'
        + '<div class="tk-shead">最近 12 周 · 一格 = 一天完成的条数</div>'
        + hwStatHeat(D.daily)
        + '<div class="tk-shead">近 30 天 · 每天完成几条</div>' + hwStatBars(vals)
        + '<div class="tk-shead">星期分布 · 星期几在勾作业</div>' + hwStatWeekday(D.wd);
      return h;
    }

    if (HW_STAT.page === 'trend') {
      var d7 = 0, d14 = 0, d30 = 0, d7prev = 0, active = 0, vals2 = [];
      for (i = 0; i < D.daily.length; i++) {
        var back = D.daily.length - 1 - i;
        var n = D.daily[i].done;
        if (back < 30) { vals2.push(n); d30 += n; if (n) { active++; } }
        if (back < 14) { d14 += n; }
        if (back < 7) { d7 += n; }
        else if (back < 14) { d7prev += n; }
      }
      h += '<div class="tk-kpis">'
        + hwStatKpi('近 7 天', d7, '条', null, null)
        + hwStatKpi('近 14 天', d14, '条', null, null)
        + hwStatKpi('近 30 天', d30, '条', null, null)
        + hwStatKpi('有完成的天', active + ' / 30', '', Math.round(active / 30 * 100), null)
        + '</div>'
        + '<div class="tk-shead">近 30 天走势 · 每天完成几条</div>' + hwStatLine(vals2)
        + '<p class="tk-muted">近 7 天完成 <b>' + d7 + ' 条</b>'
        + (d7prev ? ('，比上期（' + d7prev + ' 条）' + (d7 >= d7prev ? '多 ' : '少 ') + Math.abs(d7 - d7prev) + ' 条') : '，上期没有记录')
        + '。'
        + (D.streak.cur ? ('当前连续 <b>' + D.streak.cur + ' 天</b>都有作业勾掉。') : '')
        + '</p>'
        + hwStatInsights(D);
      return h;
    }

    if (HW_STAT.page === 'course') {
      if (!D.byCourse.length) { return '<p class="tk-muted">还没有作业。</p>'; }
      var rows = D.byCourse.slice().sort(function (a, b) {
        if (a.open !== b.open) { return b.open - a.open; }
        return a.rate - b.rate;
      });
      h += '<div class="tk-crs">';
      for (i = 0; i < rows.length; i++) {
        var row = rows[i];
        var dot = row.color ? '<span class="tk-cdot" style="background:' + U.escapeHtml(row.color) + '"></span>' : '';
        h += '<button class="tk-crow' + (HW_STAT.courseOpen === row.id ? ' on' : '') + '" type="button"'
          + ' data-hc="' + U.escapeHtml(row.id) + '">'
          + dot + '<span class="tk-cname">' + U.escapeHtml(row.name) + '</span>'
          + '<span class="tk-cnum">未完成 ' + row.open + '</span>'
          + '<span class="tk-crow-bar"><i style="width:' + row.rate + '%;background:'
          + (row.color ? U.escapeHtml(row.color) : 'var(--accent)') + '"></i></span>'
          + '<span class="tk-cnum">' + row.rate + '%</span></button>';
        if (HW_STAT.courseOpen === row.id) { h += hwStatCourseBody(row, todayK); }
      }
      h += '</div>'
        + '<p class="tk-muted">点一门课就地展开条目（长按条目可编辑 / 设截止日 / 删除）。</p>';
      return h;
    }

    /* ── 记录：逾期 / 今天 / 本周 / 更早（按周折叠） ── */
    var all = AR.Store.taskList ? AR.Store.taskList().slice() : [];
    var monday = U.dateKey(U.mondayOf(today));
    var states = [['all', '全部'], ['open', '未完成'], ['done', '已完成'], ['week', '本周']];
    h += '<div class="tk-chips">';
    for (i = 0; i < states.length; i++) {
      h += '<button type="button" class="tk-chip' + (HW_STAT.state === states[i][0] ? ' on' : '') + '"'
        + ' data-hs="' + states[i][0] + '">' + states[i][1] + '</button>';
    }
    h += '</div>';
    if (HW_STAT.day) {
      h += '<div class="tk-chips"><button type="button" class="tk-chip on" data-hdayclear="1">'
        + hwShortDate(HW_STAT.day) + ' 那天 ✕</button></div>';
    }
    var courseList = D.byCourse.filter(function (r) { return r.total > 0; });
    if (courseList.length >= 2) {
      h += '<div class="tk-chips">'
        + '<button type="button" class="tk-chip' + (HW_STAT.course === 'all' ? ' on' : '') + '" data-hc2="all">全部课程</button>';
      for (i = 0; i < courseList.length; i++) {
        var cid = courseList[i].id;
        h += '<button type="button" class="tk-chip' + (HW_STAT.course === cid ? ' on' : '') + '"'
          + ' data-hc2="' + U.escapeHtml(cid) + '">' + U.escapeHtml(courseList[i].name) + '</button>';
      }
      h += '</div>';
    }

    var monday2 = U.dateKey(U.mondayOf(today));
    var lastMonday = U.dateKey(U.addDays(U.mondayOf(today), -7));
    var monthAgo = U.dateKey(U.addDays(today, -30));
    var overdueList = [], thisWeek = [], lastWeek = [], monthList = [], olderList = [];
    for (i = 0; i < all.length; i++) {
      var t = all[i];
      if (HW_STAT.state === 'open' && t.done) { continue; }
      if (HW_STAT.state === 'done' && !t.done) { continue; }
      if (HW_STAT.state === 'week') {
        var wkDay = t.done ? (AR.Store.taskDoneDay(t) || t.date || '') : String(t.date || '');
        if (wkDay < monday2) { continue; }
      }
      if (HW_STAT.course !== 'all' && String(t.courseId || '') !== String(HW_STAT.course)) { continue; }
      if (HW_STAT.day) {
        var dk1 = String(t.date || '');
        var dk2 = t.done ? (AR.Store.taskDoneDay(t) || '') : '';
        if (dk1 !== HW_STAT.day && dk2 !== HW_STAT.day) { continue; }
      }
      var info2 = AR.Store.taskDueInfo ? AR.Store.taskDueInfo(t, todayK) : { kind: 'none' };
      if (!t.done && info2.kind === 'overdue') { overdueList.push(t); continue; }
      var bk = t.done ? (AR.Store.taskDoneDay(t) || t.date || '') : (t.date || '');
      if (!bk) { olderList.push(t); }
      else if (bk >= monday2) { thisWeek.push(t); }
      else if (bk >= lastMonday) { lastWeek.push(t); }
      else if (bk >= monthAgo) { monthList.push(t); }
      else { olderList.push(t); }
    }
    overdueList.sort(hwStatSort);
    thisWeek.sort(hwStatSort);
    lastWeek.sort(hwStatSort);
    monthList.sort(hwStatSort);
    olderList.sort(hwStatSort);

    function head(key, label, count, folded) {
      return '<button class="tk-ghead' + (folded ? ' fold' : '') + '" type="button" data-hg="'
        + U.escapeHtml(key) + '"><span class="tk-garrow">▾</span>' + U.escapeHtml(label)
        + '<span class="tk-gn">· ' + count + ' 项</span></button>';
    }
    /** 课程 id → 名称/颜色（记录页按课程分组用） */
    function courseMeta(cid) {
      if (!cid) { return { name: '未分类', color: '' }; }
      for (var q = 0; q < D.byCourse.length; q++) {
        if (D.byCourse[q].id === cid) { return D.byCourse[q]; }
      }
      return { name: '未分类', color: '' };
    }
    function body(key, list, folded) {
      var b = '<div class="tk-gbody"' + (folded ? ' hidden' : '') + ' data-hb="' + U.escapeHtml(key) + '">';
      /* 段内按课程分组：先按出现顺序收拢，再在组内保持原来的截止日排序 */
      var bag = {}, order2 = [], j2, cid2;
      for (j2 = 0; j2 < list.length; j2++) {
        cid2 = String(list[j2].courseId || '');
        if (!bag[cid2]) { bag[cid2] = []; order2.push(cid2); }
        bag[cid2].push(list[j2]);
      }
      for (var k2 = 0; k2 < order2.length; k2++) {
        var meta = courseMeta(order2[k2]);
        if (order2.length > 1) {
          b += '<div class="tk-cgh"><span class="tk-cdot" style="background:'
            + (meta.color ? U.escapeHtml(meta.color) : 'var(--text-tertiary)') + '"></span>'
            + U.escapeHtml(meta.name) + '<span class="tk-cgn">· ' + bag[order2[k2]].length + ' 项</span></div>';
        }
        for (j2 = 0; j2 < bag[order2[k2]].length; j2++) { b += hwStatRowHTML(bag[order2[k2]][j2], todayK); }
      }
      return b + '</div>';
    }
    var shown = 0;
    var groups = [
      ['od', '逾期', overdueList, false],
      ['tw', '这周', thisWeek, false],
      ['lw', '上周', lastWeek, false],
      ['mo', '近一个月', monthList, false],
      ['old', '更早', olderList, true]
    ];
    for (i = 0; i < groups.length; i++) {
      var g = groups[i];
      if (!g[2].length) { continue; }
      shown += g[2].length;
      var folded = HW_STAT.fold[g[0]] == null ? g[3] : !!HW_STAT.fold[g[0]];
      h += head(g[0], g[1], g[2].length, folded) + body(g[0], g[2], folded);
    }
    if (!shown) { h += '<p class="tk-muted">这个筛选下没有记录。</p>'; }
    h += '<button class="btn tk-clean" type="button" data-hclean="1">清理 30 天前的已完成</button>';
    return h;
  }

  /**
   * 内容进场（v0.5.3）：真正把 AR.Motion 里那档样式播一次。
   *
   * 之前统计弹窗写的是 `AR.Motion.pose(node, 'contentIn')` —— pose() 只接一个参数，
   * 它是「姿势 → WAAPI 关键帧」的转换函数，所以那两处其实什么都没发生。
   * 这里和「卡片内容浮入」（playZoneContent）用同一套关键帧：opacity 先冲到 1，
   * 剩下的时间留给位移收尾；时长/曲线/位移都从 AR.Motion 的样式表里取，
   * 开发者模式换样式时统计弹窗跟着一起变。流畅模式/减弱动画由 get() 出口收掉。
   */
  function playContentIn(node, name) {
    if (!node || !node.animate || !AR.Motion || !AR.Motion.get) { return; }
    if (!node.isConnected) { return; }
    var m = AR.Motion.get(name || 'contentIn');
    if (!m || !m.dur) { return; }
    var speed = Number((S.settings.appearance && S.settings.appearance.animationSpeed) || 1) || 1;
    var y = Math.max(-6, Math.min(6, m.y || 0));
    var x = Math.max(-10, Math.min(10, m.x || 0));
    var scRaw = (m.s == null ? 1 : m.s);
    var sc = scRaw === 1 ? 1 : Math.max(.99, Math.min(1.01, scRaw));
    var hold = (m.hold == null ? .5 : m.hold);
    var frames = (sc === 1 && !y && !x)
      ? [{ opacity: .72, offset: 0 }, { opacity: 1, offset: hold }, { opacity: 1, offset: 1 }]
      : [{ opacity: .72, transform: 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + sc + ')', offset: 0 },
         { opacity: 1, transform: 'translate3d(0px,0px,0) scale(1)', offset: hold },
         { opacity: 1, transform: 'translate3d(0px,0px,0) scale(1)', offset: 1 }];
    if (node.__cAnim) { try { node.__cAnim.cancel(); } catch (e) { } node.__cAnim = null; }
    try {
      node.__cAnim = node.animate(frames, {
        duration: Math.round(Math.min(m.dur, 240) / speed),
        delay: 0,
        fill: 'backwards',
        easing: AR.Motion.ease(m.ease)
      });
    } catch (e) { }
  }

  /** 行进场：按顺序错峰浮入（筛选切换后整块换列表时用；流畅模式/减弱动画下不播） */
  function tkFadeRows(scope) {
    if (!scope || !scope.querySelectorAll) { return; }
    if (!scope.isConnected) { return; }
    var lvl = AR.Motion && AR.Motion.perfLevel ? AR.Motion.perfLevel() : 'full';
    if (lvl === 'min') { return; }
    var nodes = scope.querySelectorAll('.hw-row, .tk-crow');
    for (var i = 0; i < nodes.length; i++) {
      var el2 = nodes[i];
      if (!el2.animate) { continue; }
      el2.animate([{ opacity: .76, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0px)' }],
        { duration: 150, delay: Math.min(i * 10, 110), easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
    }
    void lvl;
  }

  /** 展开 / 收起的高度补间：高度从 0 长到内容高（反向收起再 hidden） */
  function tkSlide(node, open, done) {
    if (!node) { if (done) { try { done(); } catch (e) { } } return; }
    var lvl = AR.Motion && AR.Motion.perfLevel ? AR.Motion.perfLevel() : 'full';
    if (lvl === 'min' || !node.animate) {
      node.hidden = !open;
      if (done) { try { done(); } catch (e) { } }
      return;
    }
    if (open) {
      node.hidden = false;
      node.style.overflow = 'hidden';
      var h = node.scrollHeight;
      var a = node.animate([{ height: '0px' }, { height: h + 'px' }],
        { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' });
      a.onfinish = function () {
        node.style.overflow = '';
        node.style.height = '';
        if (a.cancel) { try { a.cancel(); } catch (e) { } }
        if (done) { try { done(); } catch (e) { } }
      };
    } else {
      var h2 = node.offsetHeight;
      node.style.overflow = 'hidden';
      var b = node.animate([{ height: h2 + 'px' }, { height: '0px' }],
        { duration: 160, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'both' });
      b.onfinish = function () {
        node.hidden = true;
        node.style.overflow = '';
        node.style.height = '';
        if (b.cancel) { try { b.cancel(); } catch (e) { } }
        if (done) { try { done(); } catch (e) { } }
      };
    }
  }

  /** 重新画一页（数据、筛选、折叠、热力图选中都走这里），进场动画和任务数据分析一致 */
  function hwStatPaint(pageBox, api) {
    var skipPage = !!arguments[2];
    var D = AR.Store.taskStats ? AR.Store.taskStats() : null;
    if (!D) { pageBox.innerHTML = '<p class="tk-muted">统计暂时算不出来。</p>'; return; }
    pageBox.innerHTML = hwStatPageHTML(D);
    if (!skipPage) { playContentIn(pageBox); }
    hwStatBind(pageBox, api);
    bindChartScrub(pageBox);
    tkFadeRows(pageBox);
  }

  /** 绑定「记录行」的长按 / 删除 / 点击提示（记录页与按课程展开共用同一个实现） */
  function hwStatBindRows(scope, api) {
    if (!scope || !scope.querySelectorAll) { return; }
    var nodes = scope.querySelectorAll('[data-hrow]');
    var i;
    for (i = 0; i < nodes.length; i++) {
      (function (row) {
        if (row.__hwB) { return; }
        row.__hwB = 1;
        var id = row.getAttribute('data-hrow');
        var isDone = row.getAttribute('data-hdone') === '1';
        bindLongPress(row, function () {
          if (isDone) {
            AR.Store.setTaskDone(id, false);
            AR.Bridge.haptic('medium', row);
            toast('已找回');
            refreshHomework();
            api.repaint();
          } else {
            var t = AR.Store.taskById ? AR.Store.taskById(id) : null;
            if (t) { openHomeworkMenu(t); }
          }
        }, isDone ? 600 : 520);
        var x = row.querySelector('.tk-x');
        if (x) {
          x.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var t2 = AR.Store.taskById ? AR.Store.taskById(id) : null;
            if (!t2) { return; }
            confirmDanger({
              title: '删除这条作业记录？', sub: t2.text || '',
              text: '删了可以在回收站里找回；备注里那一行不被改动。',
              okLabel: '确认删除',
              onOk: function () {
                AR.Store.removeTask(t2.id);
                AR.Bridge.haptic('warn', $('modalCard'));
                refreshHomework();
                api.repaint();
                toastUndo('已删除作业记录：' + (t2.text || ''), '撤销', function () {
                  AR.Store.restore('tasks', t2.id);
                  refreshHomework();
                  api.repaint();
                });
              }
            });
          });
        }
        row.addEventListener('click', function () {
          toast(isDone ? '已完成：长按可找回' : '长按可编辑 / 设截止日 / 删除');
        });
      })(nodes[i]);
    }
  }

  /** 「在记录页看全部 →」的绑定：记录页和按课程展开出来的块都要用 */
  function hwStatBindLinks(scope, api) {
    if (!scope || !scope.querySelectorAll) { return; }
    var nodes = scope.querySelectorAll('[data-hlink]');
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].__hwB) { continue; }
      nodes[i].__hwB = 1;
      (function (ln) {
        ln.addEventListener('click', function (ev) {
          if (ev && ev.preventDefault) { ev.preventDefault(); }
          var id = ln.getAttribute('data-hlink');
          HW_STAT.course = id || 'all';
          HW_STAT.state = 'all';
          HW_STAT.day = '';
          if (api.setPage) { api.setPage('record'); }
        });
      })(nodes[i]);
    }
  }

  function hwStatBind(pageBox, api) {
    var todayK = U.dateKey(new Date());
    var i, nodes;

    nodes = pageBox.querySelectorAll('[data-hk]');
    for (i = 0; i < nodes.length; i++) {
      (function (c) {
        c.style.cursor = 'pointer';
        c.addEventListener('click', function () {
          var k = c.getAttribute('data-hk');
          HW_STAT.heat = (HW_STAT.heat === k) ? '' : k;
          AR.Bridge.haptic('light', c);
          api.repaint(true);
        });
      })(nodes[i]);
    }

    nodes = pageBox.querySelectorAll('[data-hs]');
    for (i = 0; i < nodes.length; i++) {
      (function (b) {
        b.addEventListener('click', function () {
          HW_STAT.state = b.getAttribute('data-hs');
          AR.Bridge.haptic('light', b);
          api.repaint(true);
        });
      })(nodes[i]);
    }

    nodes = pageBox.querySelectorAll('[data-hc2]');
    for (i = 0; i < nodes.length; i++) {
      (function (b) {
        b.addEventListener('click', function () {
          HW_STAT.course = b.getAttribute('data-hc2');
          AR.Bridge.haptic('light', b);
          api.repaint(true);
        });
      })(nodes[i]);
    }

    nodes = pageBox.querySelectorAll('[data-hg]');
    for (i = 0; i < nodes.length; i++) {
      if (nodes[i].__hwB) { continue; }
      nodes[i].__hwB = 1;
      (function (b) {
        b.addEventListener('click', function () {
          var g = b.getAttribute('data-hg');
          var bd = pageBox.querySelector('[data-hb="' + g + '"]');
          var willFold = bd ? !bd.hidden : false;
          b.classList.toggle('fold', willFold);
          HW_STAT.fold[g] = willFold;
          AR.Bridge.haptic('light', b);
          tkSlide(bd, !willFold);
        });
      })(nodes[i]);
    }

    nodes = pageBox.querySelectorAll('[data-hc]');
    for (i = 0; i < nodes.length; i++) {
      if (nodes[i].__hwB) { continue; }
      nodes[i].__hwB = 1;
      (function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-hc');
          /* 开合状态直接看 DOM：只信 HW_STAT.courseOpen 会在重画/换页后错位 */
          var curBody = (b.nextElementSibling && b.nextElementSibling.className.indexOf('tk-cbody') >= 0)
            ? b.nextElementSibling : null;
          var wasOpen = !!curBody;
          /** 只允许一个课程展开：先把别的行残留的块删掉，否则会叠出两份 */
          var strays = pageBox.querySelectorAll('.tk-cbody');
          for (var s1 = 0; s1 < strays.length; s1++) {
            if (strays[s1] !== b.nextElementSibling && strays[s1].parentNode) {
              strays[s1].parentNode.removeChild(strays[s1]);
            }
          }
          /* 记录页留下的「那天 / 某门课」筛选会和这里的展开打架：展开 = 明确的单门课视图，先清筛选 */
          HW_STAT.day = '';
          HW_STAT.course = 'all';
          var oldBody = b.nextElementSibling && b.nextElementSibling.className.indexOf('tk-cbody') >= 0
            ? b.nextElementSibling : null;
          if (wasOpen) {
            HW_STAT.courseOpen = null;
            tkSlide(oldBody, false, function () { if (oldBody && oldBody.parentNode) { oldBody.parentNode.removeChild(oldBody); } });
            b.classList.remove('on');
          } else {
            HW_STAT.courseOpen = id;
            if (oldBody) { if (oldBody.parentNode) { oldBody.parentNode.removeChild(oldBody); } }
            var all = pageBox.querySelectorAll('[data-hc]');
            for (var q2 = 0; q2 < all.length; q2++) { all[q2].classList.remove('on'); }
            b.classList.add('on');
            b.insertAdjacentHTML('afterend', api.courseBody(id));
            hwStatBindRows(b.nextElementSibling, api);
            hwStatBindLinks(b.nextElementSibling, api);
            tkSlide(b.nextElementSibling, true);
          }
          AR.Bridge.haptic('light', b);
        });
      })(nodes[i]);
    }

    nodes = pageBox.querySelectorAll('[data-hday]');
    for (i = 0; i < nodes.length; i++) {
      (function (ln) {
        ln.addEventListener('click', function () {
          HW_STAT.day = ln.getAttribute('data-hday') || '';
          HW_STAT.state = 'all';
          HW_STAT.course = 'all';
          if (api.setPage) { api.setPage('record'); }
        });
      })(nodes[i]);
    }

    nodes = pageBox.querySelectorAll('[data-hdayclear]');
    for (i = 0; i < nodes.length; i++) {
      nodes[i].addEventListener('click', function () {
        HW_STAT.day = '';
        api.repaint();
      });
    }

    hwStatBindLinks(pageBox, api);

    nodes = pageBox.querySelectorAll('[data-hclean]');
    for (i = 0; i < nodes.length; i++) {
      nodes[i].addEventListener('click', function () { cleanOldDone(api.repaint); });
    }

    hwStatBindRows(pageBox, api);

  }

  /** 清理当前学期 30 天前的已完成作业（软删除，带确认与 5 秒撤销） */
  function cleanOldDone(onAfter) {
    var cut = U.dateKey(U.addDays(new Date(), -30));
    var list = AR.Store.taskList ? AR.Store.taskList() : [];
    var targets = [];
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (!t || t.deletedAt || !t.done) { continue; }
      var doneDay = AR.Store.taskDoneDay ? AR.Store.taskDoneDay(t) : (t.doneAt ? String(t.doneAt).slice(0, 10) : '');
      if (doneDay && doneDay < cut) { targets.push(t); }
    }
    if (!targets.length) { toast('本学期没有 30 天前的已完成作业'); return; }
    confirmDanger({
      title: '清理 ' + targets.length + ' 条旧作业？',
      sub: '仅清理当前学期 30 天前已完成的作业',
      text: '清理后会移入回收站，5 秒内可撤销，之后也能在回收站恢复。',
      okLabel: '确认清理',
      onOk: function () {
        var ids = [];
        for (var j = 0; j < targets.length; j++) {
          if (AR.Store.softDelete) { AR.Store.softDelete('tasks', targets[j]); }
          else { targets[j].deletedAt = new Date().toISOString(); }
          ids.push(targets[j].id);
        }
        AR.Store.save(true);
        refreshHomework();
        if (typeof onAfter === 'function') { onAfter(); }
        toastUndo('已清理 ' + ids.length + ' 条旧作业', '撤销', function () {
          for (var u = 0; u < ids.length; u++) { AR.Store.restore('tasks', ids[u]); }
          refreshHomework();
          if (typeof onAfter === 'function') { onAfter(); }
        });
      }
    });
  }

  /**
   * 打开「作业统计」弹窗。page 可选 overview / trend / course / record。
   * 记录页 = 老「作业记录」；其它入口（卡底按钮、设置里那一项）默认开总览。
   */
  function openHomeworkStats(page) {
    if (page) { HW_STAT.page = page; }
    if (!HW_STAT.page) { HW_STAT.page = 'overview'; }
    var st0 = AR.Store.taskStats ? AR.Store.taskStats() : { total: 0 };
    var body = el('<div class="tk-stats"></div>');
    var segWrap = el('<div class="tk-tabs-seg"></div>');
    var seg = el('<div class="segmented" id="hwStatSeg"></div>');
    segWrap.appendChild(seg);
    body.appendChild(segWrap);
    var pageBox = el('<div class="tk-statpage" id="hwStatPage"></div>');
    body.appendChild(pageBox);

    var api = {
      repaint: repaint,
      setPage: setPage,
      courseBody: function (id) {
        var D2 = AR.Store.taskStats ? AR.Store.taskStats() : null;
        if (!D2) { return ''; }
        for (var q = 0; q < D2.byCourse.length; q++) {
          if (D2.byCourse[q].id === id) { return hwStatCourseBody(D2.byCourse[q], U.dateKey(new Date())); }
        }
        return '';
      }
    };
    function repaint(skipPage) { hwStatPaint(pageBox, api, skipPage); }
    function setPage(k) {
      /* 换页就把展开状态归零：否则再进按课程点同一门课会先被判成「收起」 */
      HW_STAT.courseOpen = null;
      var all = seg.querySelectorAll('.seg');
      for (var q = 0; q < all.length; q++) {
        all[q].classList.toggle('active', all[q].getAttribute('data-page') === k);
      }
      syncSegPill(seg, true);
      if (pageBox.__fadeAnim) { try { pageBox.__fadeAnim.cancel(); } catch (e) { } pageBox.__fadeAnim = null; }
      var mb = body.parentNode;
      if (mb && mb.scrollTop) { mb.scrollTop = 0; }
      HW_STAT.page = k;
      repaint();
    }

    for (var i = 0; i < HW_STAT_PAGES.length; i++) {
      (function (pg) {
        var b = el('<button class="seg' + (HW_STAT.page === pg.k ? ' active' : '') + '" type="button"'
          + ' data-page="' + pg.k + '">' + pg.t + '</button>');
        b.addEventListener('click', function () {
          if (HW_STAT.page === pg.k) { return; }
          AR.Bridge.haptic('light', b);
          setPage(pg.k);
        });
        seg.appendChild(b);
      })(HW_STAT_PAGES[i]);
    }
    repaint();
    openModal({
      title: '作业统计',
      sub: '共 ' + (st0.total || 0) + ' 条 · 本学期',
      fixed: true,
      body: body
    });
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { try { syncSegPill(seg, false); } catch (e) { } });
    }
  }

  /** 兼容旧调用：直接开到记录页 */
  function openTaskLog() { openHomeworkStats('record'); }

  /* ── Toast ────────────────────────────────────────────────── */

  function toast(msg) {
    var host = $('toastHost');
    var node = el('<div class="toast">' + U.escapeHtml(msg) + '</div>');
    host.appendChild(node);
    setTimeout(function () {
      node.classList.add('out');
      setTimeout(function () { if (node.parentNode) { node.parentNode.removeChild(node); } }, 220);
    }, 1800);
  }

  /**
   * v0.4.1：带「撤销」的提示（默认 5 秒）。
   * 删除后先给一次反悔机会；没过期就只能去「设置 → 数据与同步 → 回收站」找回。
   */
  function toastUndo(msg, undoLabel, onUndo, ms) {
    var host = $('toastHost');
    if (!host) { return; }
    var node = el('<div class="toast toast-undo"><span class="t-msg">' + U.escapeHtml(msg) + '</span>'
      + '<button class="t-act" type="button">' + U.escapeHtml(undoLabel || '撤销') + '</button></div>');
    var done = false;
    var kill = function () {
      if (!node.parentNode) { return; }
      node.classList.add('out');
      setTimeout(function () { if (node.parentNode) { node.parentNode.removeChild(node); } }, 220);
    };
    node.querySelector('.t-act').addEventListener('click', function () {
      if (done) { return; }
      done = true;
      AR.Bridge.haptic('medium', node);
      try { if (onUndo) { onUndo(); } } catch (e) { }
      toast('已撤销');
      kill();
    });
    host.appendChild(node);
    setTimeout(kill, ms || 5000);
  }

  /* ── 拆分隔条 ─────────────────────────────────────────────── */

  /** 三个区域：收起状态点哪都能展开；展开状态把点击让给里面的卡片/按钮 */
  function bindZone(id, zone) {
    var node = $(id);
    if (!node) { return; }
    node.addEventListener('click', function (ev) {
      if (Layout.expanded === zone) { return; }
      setExpanded(zone);
    });
    node.addEventListener('keydown', function (ev) {
      if (ev.target !== node) { return; }
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        setExpanded(zone);
      }
    });
  }

  /**
   * 收起状态下点到栏内的卡片 / 模块时：先把这一栏展开，而不是"点了没反应"。
   * 返回 true 表示这次点击已经被当成"展开"处理掉了。
   */
  function expandOwningZone(node) {
    var z = node && node.closest ? node.closest('.zone') : null;
    if (!z || z.classList.contains('expanded')) { return false; }
    var map = { zoneWeek: 'week', zoneToday: 'today', zoneNext: 'next' };
    var key = map[z.id];
    if (!key) { return false; }
    setExpanded(key);
    return true;
  }

  /** 正在编辑输入框？（键盘弹出会触发 resize，此时绝不能重建页面） */
  function isEditingField() {
    var a = document.activeElement;
    if (!a) { return false; }
    var tag = String(a.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!a.isContentEditable;
  }

  /**
   * 重新播一遍某一栏的内容浮入动画。
   * 规格书规则 2：取消 → 复位 → 强制刷新 → 启动，所以连续点日期也能每次都看到动画。
   */
  function replayZoneContent(id) {
    var z = $(id);
    if (!z) { return; }
    z.classList.remove('z-in');
    void z.offsetWidth;
    z.classList.add('z-in');
    setTimeout(function () { z.classList.remove('z-in'); }, 560);
  }

  /**
   * 所有"切换日期"共用的内容过渡。
   *
   * 姿态来自 motion 注册表的 dateSwitch 场景（开发者模式里可换样式）：
   *   dir  → 位移跟着方向走：往后一天从右边滑进来，往前一天从左边滑进来；
   *   flip → 方向感更强，绕 Y 轴从那一侧翻进来；
   * 只动 opacity / transform，曲线一律非线性，收尾长、起步快。
   *
   * nodes 是"内容层"（今日日程 / 最近的课 / 本周概览），节点是刚重画出来的，
   * 所以动画直接作用在新内容上，不会看到旧内容闪一下。
   */
  function playDateShift(nodes, dir) {
    if (!nodes || !nodes.length) { return; }
    var st = AR.Motion ? AR.Motion.get('dateSwitch') : null;
    var speed = motionSpeed();
    var dur = st ? Math.round((st.dur || 0) / speed) : Math.round(340 / speed);
    if (!dur) { return; }
    var ease = AR.Motion ? AR.Motion.ease(st && st.ease) : 'cubic-bezier(.16,1,.30,1)';
    var d = dir > 0 ? 1 : (dir < 0 ? -1 : 0);
    var dx = ((st && st.x) || 0) * ((st && st.dir) ? d : 1);
    var dy = (st && st.y) || 0;
    var s0 = (st && st.s != null) ? st.s : .99;
    var flip = !!(st && st.flip && d);
    var o0 = (st && st.o != null) ? st.o : .2;
    var from = [];
    if (flip) { from.push('perspective(760px) rotateY(' + (d > 0 ? -64 : 64) + 'deg)'); }
    if (dx || dy) { from.push('translate3d(' + dx + 'px,' + dy + 'px,0)'); }
    if (s0 !== 1) { from.push('scale(' + s0 + ')'); }
    var frames = [
      { opacity: o0, transform: from.length ? from.join(' ') : 'translate3d(0px,0px,0) scale(1)' },
      { opacity: 1, transform: (flip ? 'perspective(760px) rotateY(0deg) ' : '') + 'translate3d(0px,0px,0) scale(1)' }
    ];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n || !n.animate) { continue; }
      if (n.__dateAnim) { try { n.__dateAnim.cancel(); } catch (e) { } }
      n.__dateAnim = n.animate(frames, { duration: dur, easing: ease, fill: 'none' });
    }
  }

  /**
   * 「本周概览」的日期滑块。
   *
   * 表格每渲染一次就换一批 DOM（滑块也跟着没了），所以坐标记在模块变量里：
   * 重画后先把滑块"放"到上次的位置，再滑到这一天的位置 —— 看上去才是一块
   * 连续的滑块。表格尺寸/形态变了（缩小 ↔ 聚焦放大、横竖屏切换）就直接落位，
   * 免得出现一次莫名其妙的横跨全表的滑动。
   */
  var dayPillMemo = { sig: '', day: '', x: 0, y: 0, w: 0, h: 0 };

  function slideDayPill(body) {
    var table = body ? body.querySelector('.mini-table, .week-table') : null;
    if (!table) { dayPillMemo.sig = ''; dayPillMemo.day = ''; return; }
    var existing = table.querySelector('.day-pill');
    var sel = table.querySelector('.mg-day.picked, .wt-day.picked');
    if (!sel) {
      // 正在看的那天不在这一周（缩略图只有周一到周五，周末就会走到这里）
      if (existing && existing.parentNode) { existing.parentNode.removeChild(existing); }
      dayPillMemo.sig = ''; dayPillMemo.day = '';
      return;
    }
    var mode = table.classList.contains('mini-table') ? 'mini' : 'full';
    var sig = mode + '|' + Math.round(table.clientWidth) + 'x' + Math.round(table.clientHeight);
    var dayKey = sel.getAttribute('data-date') || '';
    var x = sel.offsetLeft, y = sel.offsetTop, w = sel.offsetWidth, h = sel.offsetHeight;
    // 同一次操作里会走到这里两次（先渲染、后播过渡），第二次保持原样，
    // 否则会把正在播的滑动动画打断，看上去就成了"闪一下"
    if (existing && existing.__tx === x && existing.__ty === y && existing.__tw === w) { return; }
    if (existing && existing.parentNode) { existing.parentNode.removeChild(existing); }
    var pill = document.createElement('span');
    pill.className = 'day-pill';
    pill.style.width = w + 'px';
    pill.style.height = h + 'px';
    pill.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    pill.__tx = x; pill.__ty = y; pill.__tw = w;
    table.appendChild(pill);
    /**
     * 只有"同一张表、换了另一天"才滑：上次记下的那天和这次不是同一天，
     * 且表格几何没变（形态没换、没转屏），上次的坐标才依然有效。
     *
     * 曲线用「强缓出」而不是回弹：滑块是位置指示，一弹就像在抖；
     * 全程非线性、起步快收尾长，才是"滑过去、停稳"的观感。
     */
    var prev = dayPillMemo;
    var slide = prev.sig === sig && prev.day && prev.day !== dayKey;
    var speed = motionSpeed();
    var dur = Math.round(340 / speed);
    if (slide && pill.animate) {
      pill.animate(
        [
          { transform: 'translate(' + prev.x + 'px,' + prev.y + 'px)', width: prev.w + 'px', height: prev.h + 'px' },
          { transform: 'translate(' + x + 'px,' + y + 'px)', width: w + 'px', height: h + 'px' }
        ],
        {
          duration: dur,
          easing: AR.Motion ? AR.Motion.ease('expo') : 'cubic-bezier(.16,1,.30,1)',
          fill: 'none'
        }
      );
    }
    dayPillMemo = { sig: sig, day: dayKey, x: x, y: y, w: w, h: h };
    /**
     * 表格尺寸一变就重新贴一次：放大 / 缩小时渲染那一刻量到的列坐标可能是
     * 动画中的值，靠 ResizeObserver 在布局真正落定后再校准一遍。
     */
    if (typeof ResizeObserver === 'function') {
      if (table.__ro) { try { table.__ro.disconnect(); } catch (e) { } }
      table.__ro = new ResizeObserver(function () { slideDayPill(body); });
      table.__ro.observe(table);
    }
  }

  /**
   * 表格几何变了以后把滑块重新贴回去。
   *
   * 卡片放大 / 缩小时内容是"按最终尺寸排版、被栏框裁着露出来"的，
   * 渲染那一刻量到的列坐标还属于旧宽度 —— 不再贴一次，滑块就偏在旧位置
   * （用户看到的"卡片放大缩小后选择框错位"）。
   * 立刻贴一次（等冻结层重排完），补间结束后再贴一次（等真实布局落定）。
   */
  var pillSyncTimer = 0;
  function syncDayPillSoon() {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { slideDayPill($('weekBody')); syncRailSegPillSoon(); });
    }
    if (pillSyncTimer) { clearTimeout(pillSyncTimer); }
    pillSyncTimer = setTimeout(function () {
      pillSyncTimer = 0;
      slideDayPill($('weekBody'));
      syncRailSegPillSoon();
    }, 620);
  }

  /**
   * 「本周课表 / 月视图」的胶囊也要跟着重新对齐。
   *
   * 卡片放大 / 缩小时，渲染那一刻栏框还是旧尺寸（内容按最终尺寸钉住），
   * 那时量出来的分段控件宽度是旧的 —— 不重新摆一次，胶囊就会比格子宽一截、
   * 位置也偏（用户看到的"滑块有 bug"）。
   */
  function syncRailSegPillSoon() {
    var seg = document.querySelector('#weekBody .segmented');
    // 只是"布局变了再校一次"，不播补间（避免进场时那种错位放大）
    if (seg) { syncSegPill(seg, false); }
  }

  /**
   * 「本周概览」里切换日期：内容按方向滑入 + 日期栏滑块滑到新位置
   * （落定的轻收也在滑块自己身上，不再另画一圈框）。
   */
  function playDaySwitch(dir) {
    var zone = $('zoneWeek');
    if (!zone) { return; }
    var body = zone.querySelector('.zone-body');
    if (!body) { return; }
    playDateShift([body], dir);
    slideDayPill(body);
  }

  /**
   * 今日页「今天 / 前一天 / 后一天」（以及在本周概览里点某一天）。
   *
   * 三处一起动才有"翻页"的感觉：
   *   ① 今日日程 + 最近的课：按方向滑入；
   *   ② 顶栏时钟与副标题：轻轻落定一下（时间确实变了，得看得见）；
   *   ③ 本周概览：内容同样按方向滑入，日期栏的滑块滑过去。
   */
  function playTodaySwitch(dir) {
    playDateShift([$('todayBody'), $('nextBody')], dir);
    collapseDoneGroups();          // 换一天：作业的两个"已完成"区都回到收起
    var speed = motionSpeed();
    var ease = AR.Motion ? AR.Motion.ease('expo') : 'cubic-bezier(.16,1,.30,1)';
    var clock = $('todayClock');
    if (clock && clock.animate) {
      if (clock.__dateAnim) { try { clock.__dateAnim.cancel(); } catch (e) { } }
      clock.__dateAnim = clock.animate(
        [{ opacity: .25, transform: 'translateY(7px)' }, { opacity: 1, transform: 'translateY(0px)' }],
        { duration: Math.round(280 / speed), easing: ease, fill: 'none' }
      );
    }
    var sub = $('todaySub');
    if (sub && sub.animate) {
      if (sub.__dateAnim) { try { sub.__dateAnim.cancel(); } catch (e) { } }
      sub.__dateAnim = sub.animate(
        [{ opacity: .25 }, { opacity: 1 }],
        { duration: Math.round(260 / speed), easing: ease, fill: 'none' }
      );
    }
    playDaySwitch(dir);
  }

  /**
   * 规格书 4.7：按钮点击 = 整颗均匀高光（不是涟漪、不是外发光）。
   * 颜色 92% 白 + 8% 主题色；峰值不透明度 0.30；500ms 衰减；
   * 重启动画遵守"取消 → 复位 → 强制刷新 → 启动"。
   */
  function flashButton(el) {
    if (!el || !el.appendChild) { return; }
    var f = el.__flash;
    if (!f || !f.isConnected) {
      f = document.createElement('span');
      f.className = 'flash';
      el.appendChild(f);
      el.__flash = f;
    }
    if (f.getAnimations) {
      var olds = f.getAnimations();
      for (var i = 0; i < olds.length; i++) { olds[i].cancel(); }
    }
    f.style.opacity = '0';                 // 复位
    void f.offsetWidth;                    // 强制刷新
    var accent = (AR.Store.get().settings.appearance.accent) || '#5B8DEF';
    f.style.background = mixWithWhite(accent, 0.08);
    if (f.animate) {
      f.animate(
        [{ opacity: 0 }, { opacity: 0.30, offset: 0.12 }, { opacity: 0 }],
        { duration: 500, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'none' }
      );
    } else {
      f.style.opacity = '0.30';
      setTimeout(function () { f.style.opacity = '0'; }, 120);
    }
  }

  /** 92% 白 + 8% 目标色的实心高光（Chromium 101 不支持 color-mix，这里手算） */
  function mixWithWhite(hex, t) {
    var h = String(hex || '#5B8DEF').replace('#', '');
    if (h.length === 3) { h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2); }
    var r = parseInt(h.substring(0, 2), 16) || 0;
    var g = parseInt(h.substring(2, 4), 16) || 0;
    var b = parseInt(h.substring(4, 6), 16) || 0;
    var m = function (c) { return Math.round(255 * (1 - t) + c * t); };
    return 'rgba(' + m(r) + ',' + m(g) + ',' + m(b) + ',1)';
  }

  function bindFlash() {
    document.addEventListener('pointerdown', function (ev) {
      var t = ev.target;
      if (!t || !t.closest) { return; }
      if (t.closest('#whRoot')) { return; }
      // 滑块（.seg）按规格书明确不做点击高光
      var el = t.closest('.btn, .chip-btn, .module, .preset-card, .icon-btn, .week-chip, .zone-toggle');
      if (el) { flashButton(el); }
    }, true);
  }

  /**
   * 规格书 4.1：区块入场 rise（60ms 错峰；头部 -24px 自上下落，其余 +12px 自下浮起；
   * 500ms CUBIC；只动 opacity / translate / scale）。
   */
  /**
   * 页面进场的错峰节点。
   * enterRise（整块上浮）和 enterSegPill（滑块进场）**共用**这份名单与位次算法，
   * 否则两边各算一套时间线，滑块就会和自己的卡片错拍。
   */
  /**
   * 注意：周表页的「周视图 / 月视图」在 .week-bar 里，而 .week-strip（周次快切）
   * 是 .week-bar 的**子元素** —— 名单里只留 .week-bar，否则父子各播一遍会双重淡入。
   * v0.4.0：设置改成「分类列表 + 二级页」之后，分类行（.set-cat）、返回条、
   * 页内标签也要一起走统一入场 —— 不然首页整块是"啪"地出现，看着就是动画没了。
   */
  var RISE_SEL = '.view-head, .week-bar, .zone, .glass.panel, .set-section, .custom-modules > *,'
    + ' .set-home > .set-cat, .set-back, .set-tabs';

  function riseNodes(root) {
    return (root && root.querySelectorAll) ? root.querySelectorAll(RISE_SEL) : [];
  }

  /** 节点在它所属 .view 里的错峰位次；不在名单里返回 -1 */
  function riseSlotOf(node) {
    if (!node || !node.closest) { return -1; }
    var nodes = riseNodes(node.closest('.view') || document);
    for (var i = 0; i < nodes.length; i++) { if (nodes[i] === node) { return i; } }
    return -1;
  }

  /** 第 slot 个进场节点的延迟（ms，未除动画速度） */
  function riseDelay(slot, m) {
    var stagger = m ? (m.stagger != null ? m.stagger : 0) : 60;
    var base = (m && m.stagger === 0) ? 0 : 50;
    return base + (slot > 0 ? slot * stagger : 0);
  }

  var enterRiseSeq = 0;

  function scheduleRiseBatch(batch, seq) {
    if (!batch || !batch.length) { return; }
    var run = function () {
      if (seq !== enterRiseSeq) { return; }
      for (var i = 0; i < batch.length; i++) {
        try { batch[i].play(); } catch (e) { }
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(run);
    } else {
      run();
    }
  }

  function bindRiseLifecycle(node, anim) {
    node.style.willChange = 'transform, opacity';
    if (node.__rise && node.__rise !== anim) {
      try { node.__rise.cancel(); } catch (e) { }
    }
    node.__rise = anim;
    var clean = function () {
      node.style.willChange = '';
      if (node.__rise === anim) { node.__rise = null; }
    };
    anim.onfinish = clean;
    anim.oncancel = clean;
  }

  function enterRise(viewEl, opts) {
    if (!viewEl || !viewEl.querySelectorAll) { return; }
    var mySeq = ++enterRiseSeq;
    var m = AR.Motion ? AR.Motion.get('viewIn') : null;
    if (m && !m.dur) { return; }                       // 「无动画」
    var speed = motionSpeed();
    var dur = m ? Math.round(m.dur / speed) : 500;
    var ease = AR.Motion ? AR.Motion.ease(m && m.ease) : 'cubic-bezier(.2,.8,.3,1)';
    if (m && m.cover) {
      var covRailEl = document.querySelector('.rail');
      var covIsRail = covRailEl ? (covRailEl.offsetWidth > 0) : (document.documentElement.clientWidth >= 900);
      var covRm = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
      var covSign = (opts && opts.dirSign) ? opts.dirSign : 1;
      var covPct = m.inPct != null ? m.inPct : 32;
      var covOp0 = covRm ? 0 : (m.op0 != null ? m.op0 : 0.15);
      var covTf = covRm
        ? 'translate3d(0,0,0)'
        : (covIsRail ? 'translate3d(0,' + (covSign * covPct) + '%,0)' : 'translate3d(' + (covSign * covPct) + '%,0,0)');
      if (viewEl.animate) {
        var covAnim = viewEl.animate(
          [{ opacity: covOp0, transform: covTf }, { opacity: 1, transform: 'translate3d(0,0,0)' }],
          { duration: covRm ? 140 : dur, easing: ease, fill: 'both' }
        );
        bindRiseLifecycle(viewEl, covAnim);
        if (covAnim.pause) { covAnim.pause(); }
        scheduleRiseBatch([covAnim], mySeq);
      }
      return;
    }
    var nodes = riseNodes(viewEl);
    var maxAnim = Math.min(nodes.length, 10);
    var batch = [];
    if (m && (m.axis === 'auto' || m.dir)) {
      var railEl = document.querySelector('.rail');
      var isRail = railEl ? (railEl.offsetWidth > 0) : (document.documentElement.clientWidth >= 900);
      var rm = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
      var damp = rm ? 0.25 : 1;
      var dSign = (opts && opts.dirSign) ? opts.dirSign : 1;
      var staggerMs = m.stagger != null ? m.stagger : 18;
      var maxSlots = m.maxSlots != null ? m.maxSlots : 4;
      for (var ai = 0; ai < maxAnim; ai++) {
        var an = nodes[ai];
        if (!an.animate) { continue; }
        var isHead = (ai === 0);
        var headD = (m.headDist != null ? m.headDist : 10) * damp;
        var cardDX = (m.distX != null ? m.distX : (m.dist != null ? m.dist : 24)) * damp;
        var cardDY = (m.distY != null ? m.distY : (m.dist != null ? m.dist : 14)) * damp;
        var tx = isRail ? 0 : Math.round(dSign * (isHead ? headD : cardDX));
        var ty = isRail
          ? Math.round(dSign * (isHead ? headD : cardDY))
          : (isHead ? 0 : Math.round((m.y != null ? m.y : 0) * damp));
        var op0 = isHead ? (m.headOp != null ? m.headOp : 0) : (m.op0 != null ? m.op0 : 0);
        var hold = isHead ? 0.42 : (m.hold != null ? m.hold : 0.42);
        var delay = isHead ? 0 : Math.min(ai, maxSlots) * staggerMs;
        var dMs = isHead ? Math.round((m.headDur || 200) / speed) : dur;
        var scale0 = (!rm && !isHead && m.s != null && m.s !== 1) ? m.s : 1;
        var tfStart = 'translate3d(' + tx + 'px,' + ty + 'px,0)' + (scale0 !== 1 ? ' scale(' + scale0 + ')' : '');
        var tfEnd = 'translate3d(0px,0px,0)' + (scale0 !== 1 ? ' scale(1)' : '');
        var kf0 = { opacity: op0, transform: tfStart, offset: 0 };
        var kfMid = { opacity: 1, offset: hold };
        var kfEnd = { opacity: 1, transform: tfEnd, offset: 1 };
        an.style.willChange = 'transform, opacity';
        if (an.__rise) { try { an.__rise.cancel(); } catch (e) { } }
        var anim = an.animate(
          [kf0, kfMid, kfEnd],
          { duration: dMs, delay: Math.round(delay / speed), easing: ease, fill: 'both' }
        );
        bindRiseLifecycle(an, anim);
        if (anim.pause) { anim.pause(); }
        batch.push(anim);
      }
      scheduleRiseBatch(batch, mySeq);
      return;
    }
    for (var i = 0; i < maxAnim; i++) {
      var n = nodes[i];
      if (!n.animate) { continue; }
      var y = (i === 0) ? ((m && m.headY != null) ? m.headY : -24) : ((m && m.y != null) ? m.y : 12);
      var x = (m && m.x) ? m.x : 0;
      var s = (m && m.s != null) ? m.s : .97;
      var tf = [];
      if (x || y) { tf.push('translate3d(' + x + 'px,' + y + 'px,0)'); }
      if (s !== 1) { tf.push('scale(' + s + ')'); }
      if (!tf.length) { tf.push('translate3d(0px,0px,0) scale(1)'); }
      n.style.willChange = 'transform, opacity';
      if (n.__rise) { try { n.__rise.cancel(); } catch (e) { } }
      var anim2 = n.animate(
        [
          { opacity: 0, transform: tf.join(' ') },
          { opacity: 1, transform: 'translate3d(0px,0px,0) scale(1)' }
        ],
        { duration: dur, delay: Math.round(riseDelay(i, m) / speed), easing: ease, fill: 'both' }
      );
      bindRiseLifecycle(n, anim2);
      if (anim2.pause) { anim2.pause(); }
      batch.push(anim2);
    }
    scheduleRiseBatch(batch, mySeq);
  }

  /** 规格书 4.2：列表子项只做透明度淡入，30ms 错峰、180ms、FADE_OUT */
  function fadeInList(container, selector) {
    if (!container || !container.querySelectorAll) { return; }
    var m = AR.Motion ? AR.Motion.get('listIn') : null;
    if (m && !m.dur) { return; }
    var speed = motionSpeed();
    var nodes = container.querySelectorAll(selector);
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n.animate) { continue; }
      if (n.__fade) { n.__fade.cancel(); }
      var x = (m && m.x) ? m.x : 0, y = (m && m.y) ? m.y : 0;
      var s = (m && m.s != null) ? m.s : 1;
      var tf = [];
      if (x || y) { tf.push('translate3d(' + x + 'px,' + y + 'px,0)'); }
      if (s !== 1) { tf.push('scale(' + s + ')'); }
      if (!tf.length) { tf.push('translate3d(0px,0px,0) scale(1)'); }
      n.__fade = n.animate(
        [{ opacity: 0, transform: tf.join(' ') }, { opacity: 1, transform: 'translate3d(0px,0px,0) scale(1)' }],
        {
          duration: m ? Math.round(m.dur / speed) : 180,
          delay: Math.round((i * (m ? (m.stagger != null ? m.stagger : 30) : 30)) / speed),
          easing: AR.Motion ? AR.Motion.ease(m && m.ease) : 'cubic-bezier(.22,1,.36,1)',
          fill: 'backwards'
        }
      );
    }
  }

  /**
   * 分段控件 + 底部 Tab 栏的滑块统一入口。
   *
   * 所有滑块（今日页三栏、本周概览周/月、周表页周/月、设置页各分段、导入页 tab、
   * 底部 Tab）都走这里，外观不变，动画参数统一来自 AR.Motion：
   *   · **只有"选中项真的换了"才滑动**（从旧位置滑到新位置，360ms，跟随动画速度）；
   *   · 进场 / 重画 / 校准 / 转屏一律**直接落位**，不播任何补间 ——
   *     以前这些情况也会补间一次，看着就是"滑块自己错位放大一下"；
   *   · 面板重画把正在播的动画丢掉时，靠 segMemos 里记的起点**续播**。
   * withEnter=true（切页时）额外给滑块播一次统一的进场淡入。
   */
  /** 复制成功按钮即时微反馈：临时切到 ✓ 已复制并变绿 1.4 秒 */
  function copyFeedback(btn, doneText) {
    if (!btn || !btn.classList) { return; }
    if (!btn.getAttribute('data-copy-orig')) {
      btn.setAttribute('data-copy-orig', btn.textContent);
    }
    if (btn.__copyTimer) { clearTimeout(btn.__copyTimer); btn.__copyTimer = null; }
    btn.classList.add('is-copied');
    btn.textContent = doneText || '✓ 已复制';
    btn.__copyTimer = setTimeout(function () {
      btn.__copyTimer = null;
      btn.classList.remove('is-copied');
      var orig = btn.getAttribute('data-copy-orig');
      if (orig) { btn.textContent = orig; }
    }, 1400);
  }

  function enhanceSegmented(root, withEnter, skipTab) {
    var segs = (root || document).querySelectorAll('.segmented');
    for (var i = 0; i < segs.length; i++) {
      syncSegPill(segs[i], true, withEnter);
    }
    syncSegmentsSoon(root);
    if (!skipTab) { syncTabPill(true, withEnter); }
  }

  /**
   * 滑块进场。
   *
   * ① 页面进场时：滑块所在的整块（.week-strip / .zone / .set-section …）正在播
   *    viewIn 的错峰上浮，胶囊是它的子元素 —— 跟着一起淡入就够了。
   *    以前这里自己叠一条 contentIn 淡入（0ms 起 300ms），和整块的
   *    「50ms 起、500ms 错峰」对不上拍，看着就是"从底部 Tab 切到周表时，
   *    周视图/月视图那颗滑块没跟其它元素一起加载"。
   * ② 没有整块动画的场合（局部重画、卡片里刚生成的控件）：补一次轻淡入。
   */
  function enterSegPill(cont, cls) {
    var pill = cont && cont.querySelector('.' + (cls || 'seg-pill'));
    if (!pill || !pill.animate) { return; }
    if (pill.__anim) { return; }                    // 正在滑动：别用淡入抢它的 transform
    var block = cont.closest ? cont.closest(RISE_SEL) : null;
    if (block && block.__rise) { return; }          // 跟着整块的 viewIn 走，别另起一条时间线
    var m = AR.Motion ? AR.Motion.get('contentIn') : null;
    if (m && !m.dur) { return; }
    var dur = Math.round(((m && m.dur) || 300) / motionSpeed());
    var y = (m && m.y) || 6;
    var x = pill.__x || 0;
    var baseY = pill.__y || 0;
    if (pill.__enter) { try { pill.__enter.cancel(); } catch (e) { } }
    pill.__enter = pill.animate(
      [
        { opacity: 0, transform: 'translate3d(' + x + 'px,' + (baseY + y) + 'px,0)' },
        { opacity: 1, transform: 'translate3d(' + x + 'px,' + baseY + 'px,0)' }
      ],
      { duration: dur, easing: AR.Motion ? AR.Motion.ease(m && m.ease) : 'cubic-bezier(.16,1,.3,1)', fill: 'none' }
    );
  }

  /**
   * 底部 Tab 栏与桌面左侧 Rail 栏的滑块：同一套逻辑、各自记忆 key。
   */
  function syncTabPill(animate, withEnter) {
    var railOn = !!(S && S.settings && S.settings.appearance && S.settings.appearance.railPillAnim === true);
    var railNav = document.querySelector('.rail-nav');
    if (railNav && !railOn) {
      var oldRailPill = railNav.querySelector('.tab-pill');
      if (oldRailPill) {
        stopPillAnim(oldRailPill);
        if (oldRailPill.parentNode) { oldRailPill.parentNode.removeChild(oldRailPill); }
      }
      delete segMemos.railnav;
    }
    var bars = [{ el: document.querySelector('.tabbar'), key: 'tabbar' }];
    if (railOn && railNav) { bars.push({ el: railNav, key: 'railnav' }); }
    for (var i = 0; i < bars.length; i++) {
      var bar = bars[i].el;
      if (!bar) { continue; }
      var active = bar.querySelector('.nav-btn.active') || bar.querySelector('.nav-btn');
      if (!active) { continue; }
      syncPillOn(bar, {
        items: '.nav-btn', active: active, activeSel: '.nav-btn.active',
        pillClass: 'tab-pill', key: bars[i].key, animate: animate, enter: withEnter
      });
    }
  }

  /**
   * 分段控件的滑块"再校一次"（不播补间，纯对齐）：
   * 面板刚插进 DOM、字体晚到、滚动条刚出现这类**异步布局**都靠它兜底。
   * 几何量的是布局值（见 pillGeom），所以入场动画播到一半量也不会算错；
   * 真在播的滑动不会被这两次校准打断（syncPillOn 里有判断）。
   */
  function syncSegments(root, animate) {
    if (root && root.classList && root.classList.contains('segmented')) {
      syncSegPill(root, !!animate);
      return;
    }
    var segs = (root || document).querySelectorAll('.segmented');
    for (var i = 0; i < segs.length; i++) { syncSegPill(segs[i], !!animate); }
  }

  function syncSegmentsSoon(root) {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () {
        syncSegments(root);
        requestAnimationFrame(function () { syncSegments(root); });
      });
    }
    setTimeout(function () { syncSegments(root); }, 560);
  }

  /**
   * 分段控件的"身份"：面板重渲染后元素是新的，只能靠 id + 各段文字认人。
   * 这样同一个控件换了活 DOM 也认得出是它，滑块才滑得起来。
   */
  var segMemos = {};
  function segKeyOf(seg) {
    var dk = seg.getAttribute && seg.getAttribute('data-segkey');
    if (dk) { return 'dk:' + dk; }
    if (seg.id) { return 'id:' + seg.id; }
    /**
     * 没有 id 的控件靠"面板 + 同级序号 + 各段文字"认人。
     * 序号不能省：设置页里两个控件都叫「中」（质感模糊效果 / 震动强度），
     * 只用文字当键会共用同一份记忆，滑块就会从**另一个控件**的坐标开始滑。
     */
    var host = seg.closest ? seg.closest('[id]') : null;
    var sibs = host ? host.querySelectorAll('.segmented') : [seg];
    var idx = 0;
    for (var s = 0; s < sibs.length; s++) { if (sibs[s] === seg) { idx = s; break; } }
    var kids = seg.querySelectorAll('.seg');
    var labels = [];
    for (var i = 0; i < kids.length; i++) { labels.push(String(kids[i].textContent).trim()); }
    return 'k:' + (host ? host.id : '') + '#' + idx + '|' + labels.join(',');
  }

  /**
   * 分段控件里"胶囊滑块"的位置。
   *
   * 绝对定位的起点是 **padding box**（= 边框盒 + 边框宽），而格子（.seg）
   * 从内容盒开始 —— 中间差着 padding。所以：
   *     x = 格子左边 - 容器左边 - 边框宽      （padding 不能减，它本来就该算进去）
   * 以前用 offsetLeft 当 translateX，不同控件的 padding / border 不一样，
   * 滑块就会整体偏几像素（用户看到的"滑块有 bug"）。
   */
  /* ── 滑块几何：位置的唯一来源 ─────────────────────────────── */

  /**
   * 量一个格子在"容器坐标系"里的位置与尺寸。
   *
   * ⚠️ 不能直接用 getBoundingClientRect 算。卡片 / 面板进场、磁贴翻转时整块会带
   *    scale / rotateX / rotateY，rect 量到的是**投影后**的几何 —— 照它画出来的滑块
   *    会又小又偏，要等动画播完才"跳"回正常。用户看到的
   *    "刚进页面滑块小一圈、过一会儿才长大 / 位置偏一截"就是这个病根。
   *
   * 主路径走 offset 链（offsetLeft / offsetTop / offsetWidth / offsetHeight）：
   * 它们是**布局值**，不受祖先 transform 影响，动画播到一半量也是准的。
   * 容器没有被缩放时，再用 rect 的小数部分把 offset 的取整误差补回来（<1px）。
   */
  function pillGeom(cont, cell) {
    var x = 0, y = 0, n = cell, reached = false;
    while (n) {
      if (n === cont) { reached = true; break; }
      x += n.offsetLeft;
      y += n.offsetTop;
      n = n.offsetParent;
    }
    var r = cont.getBoundingClientRect ? cont.getBoundingClientRect() : null;
    var ow = cont.offsetWidth;
    var scale = (r && ow > 0 && r.width > 0) ? (r.width / ow) : 1;
    if (!r || !scale) { scale = 1; }
    var cs = getComputedStyle(cont);
    var bl = parseFloat(cs.borderLeftWidth) || 0;
    var bt = parseFloat(cs.borderTopWidth) || 0;
    /**
     * 兜底：容器不在 offsetParent 链上（样式被改过 / 容器本身是 static）。
     * 这时只能退回 rect，但用容器自身的缩放比折算回"布局尺寸"，
     * 所以进场动画把它缩到 .92 也不会算错。
     */
    if (!reached) {
      var cc = cell.getBoundingClientRect();
      return {
        x: (cc.left - r.left) / scale - bl,
        y: (cc.top - r.top) / scale - bt,
        w: cc.width / scale,
        h: cc.height / scale
      };
    }
    var g = { x: x, y: y, w: cell.offsetWidth, h: cell.offsetHeight };
    if (cell.getBoundingClientRect && Math.abs(scale - 1) < 0.004) {
      var cr = cell.getBoundingClientRect();
      var dx = (cr.left - r.left) - bl - g.x;
      var dy = (cr.top - r.top) - bt - g.y;
      var dw = cr.width - g.w;
      var dh = cr.height - g.h;
      // 只采纳"亚像素级"的差；差得多说明量的不是同一个坐标系，宁可不要
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(dw) < 1 && Math.abs(dh) < 1) {
        g.x += dx; g.y += dy; g.w += dw; g.h += dh;
      }
    }
    return g;
  }

  /**
   * 落位：把几何写进样式。
   * 动画只是"盖在上面播"，所以任何时刻掐掉动画都不会跳 —— 这也是
   * "进场 / 重画 / 尺寸变化直接落位、不播补间"能成立的前提。
   */
  function writePill(pill, g) {
    pill.style.top = '0px';
    pill.style.width = g.w + 'px';
    pill.style.height = g.h + 'px';
    pill.style.transformOrigin = '0 0';
    pill.style.transform = 'translate3d(' + g.x + 'px,' + g.y + 'px,0)';
    pill.style.opacity = '';
    pill.__x = g.x; pill.__y = g.y; pill.__w = g.w; pill.__h = g.h;
  }

  /** 掐断正在播的滑动（几何已经写对了，不需要它补完） */
  function stopPillAnim(pill) {
    if (pill && pill.__anim) {
      try { pill.__anim.cancel(); } catch (e) { }
      pill.__anim = null;
    }
  }

  /**
   * 从 from 滑到 to（都是"容器坐标系"里的几何）。
   * 等宽等高时只用合成层 translate3d，避免 macOS WebKit 中途丢帧。
   */
  function slidePill(pill, from, to, dur) {
    if (!pill.animate || !(dur > 0)) { return null; }
    if (pill.__enter) {
      try { pill.__enter.cancel(); } catch (e) { }
      pill.__enter = null;
    }
    var fx = 'translate3d(' + from.x + 'px,' + from.y + 'px,0)';
    var tx = 'translate3d(' + to.x + 'px,' + to.y + 'px,0)';
    var sameSize = Math.abs((from.w || 0) - (to.w || 0)) < 0.8 && Math.abs((from.h || 0) - (to.h || 0)) < 0.8;
    pill.style.top = '0px';
    pill.style.transform = fx;
    pill.style.width = (sameSize ? to.w : from.w) + 'px';
    pill.style.height = (sameSize ? to.h : from.h) + 'px';
    void pill.offsetWidth;               // 让浏览器拿"起点"当第一帧
    var wk = isSafariWebKit();
    var kf = sameSize
      ? [{ transform: fx }, { transform: tx }]
      : [
          { transform: fx, width: from.w + 'px', height: from.h + 'px' },
          { transform: tx, width: to.w + 'px', height: to.h + 'px' }
        ];
    var anim = pill.animate(
      kf,
      {
        duration: dur,
        easing: AR.Motion ? AR.Motion.ease('emphasized') : 'cubic-bezier(.05,.70,.10,1)',
        fill: wk ? 'both' : 'none'
      }
    );
    writePill(pill, to);                 // 落位（动画盖在上面播）
    pill.__anim = anim;
    anim.onfinish = function () {
      if (pill.__anim === anim) {
        pill.__anim = null;
        if (wk) { try { anim.cancel(); } catch (e) { } }
      }
    };
    return anim;
  }

  /**
   * 布局变了（卡片展开 / 收起、转屏、滚动条出现、布局滑块拖动）时重新对齐。
   *
   * 规则只有一条：**跟着格子逐帧走**，自己不播几何补间。
   * 卡片展开时 ResizeObserver 每帧都会叫一次，每一帧都把滑块贴到格子当前的位置上
   * —— 观感就是滑块被格子一起"推"过去，既不滞后也不会自己放大一圈。
   *
   * 如果这一刻正好有一次滑动在播（用户刚点了另一格），就从**画面上的当前位置**
   * 重新指向新终点，剩余时间照给：相当于给动画换了个终点，而不是打断它。
   */
  function reflowPill(cont) {
    if (!cont) { return; }
    if (!cont.isConnected) {
      if (cont.__ro) { try { cont.__ro.disconnect(); } catch (e) { } cont.__ro = null; }
      return;
    }
    var opts = cont.__pillOpts;
    if (!opts) { return; }
    var cls = opts.pillClass || 'seg-pill';
    var pill = cont.querySelector('.' + cls);
    var active = cont.querySelector(opts.activeSel) || cont.querySelector(opts.items);
    if (!pill || !active) { return; }
    var g = pillGeom(cont, active);
    if (!g.w || !g.h) { return; }
    var key = opts.key || '';
    var memo = segMemos[key];
    if (!memo || !pill.__w || !pill.__h) {
      syncPillOn(cont, {
        items: opts.items, activeSel: opts.activeSel,
        pillClass: opts.pillClass, key: opts.key, animate: false, enter: false
      });
      return;
    }
    /**
     * 尺寸没变就直接返回。
     * ResizeObserver 在"开始观察"时也会先给一次回调（首次投递），
     * 不看这一眼的话，刚点出来的滑动会被自己这一次回调掐掉 —— 就是"点了没动画"。
     */
    if (memo && Math.abs(memo.x - g.x) < 0.5 && Math.abs(memo.y - g.y) < 0.5
      && Math.abs(memo.w - g.w) < 0.5 && Math.abs(memo.h - g.h) < 0.5) { return; }
    var live = (memo && memo.anim && pill.__anim) ? memo.anim : null;
    var cur = null;
    var left = 0;
    if (live) {
      // 用动画的**缓动后进度**在"起点 → 上一次的终点"之间插值，得到画面上的当前位置。
      // 进度为 0（刚起步）时 cur 就是原起点，等价于"重新指向新终点"而不是打断。
      var p = 0;
      try { p = pill.__anim.effect.getComputedTiming().progress; } catch (e) { p = 0; }
      if (p == null || isNaN(p)) { p = 1; }
      p = Math.max(0, Math.min(1, p));
      cur = {
        x: live.x + (memo.x - live.x) * p,
        y: live.y + (memo.y - live.y) * p,
        w: live.w + (memo.w - live.w) * p,
        h: live.h + (memo.h - live.h) * p
      };
      left = Math.max(120, live.dur - (Date.now() - live.at));
    }
    stopPillAnim(pill);
    writePill(pill, g);
    if (memo) { memo.x = g.x; memo.y = g.y; memo.w = g.w; memo.h = g.h; memo.anim = null; }
    if (cur && memo && memo.idx != null) {
      if (!left) { left = Math.max(140, Math.round(220 / motionSpeed())); }
      if (slidePill(pill, cur, g, left)) {
        memo.anim = { x: cur.x, y: cur.y, w: cur.w, h: cur.h, toIdx: memo.idx, at: Date.now(), dur: left };
      }
    }
  }

  /**
   * 尺寸一变就重新对齐。
   * 容器挂 ResizeObserver（content-box：滚动条出现 / 消失也算尺寸变化），
   * 回调里只做"跟着走"；observer 只挂一次（重挂会自己触发自己）。
   */
  function observeSegSize(cont, opts) {
    if (!cont) { return; }
    cont.__pillOpts = opts;
    if (typeof ResizeObserver !== 'function') { return; }
    if (cont.__ro) { return; }
    cont.__ro = new ResizeObserver(function () { reflowPill(cont); });
    try { cont.__ro.observe(cont, { box: 'content-box' }); }
    catch (e) { cont.__ro.observe(cont); }
  }

  function syncSegPill(seg, animate, enter) {
    if (!seg) { return; }
    syncPillOn(seg, {
      items: '.seg', activeSel: '.seg.active',
      pillClass: 'seg-pill', key: segKeyOf(seg), animate: animate, enter: enter
    });
  }

  /**
   * 滑块的通用实现：任何"一排格子 + 一个选中项"都能用
   * （分段控件 .seg/.seg-pill、底部 Tab 栏 .nav-btn/.tab-pill）。
   *
   * 显式状态机，只有三种动作：
   *   ① 落位 —— 按选中格子的**布局**几何摆好滑块；
   *   ② 滑动 —— 选中项序号**真的变了**才从旧位置滑过去（360ms，跟随动画速度）；
   *   ③ 续播 —— 滑动被重画打断时，接着它的起点把剩余时长播完。
   * 进场 / 重画 / 校准 / 转屏一律走 ①，不播任何几何补间。
   */
  function syncPillOn(cont, opts) {
    var active = opts.active || cont.querySelector(opts.activeSel) || cont.querySelector(opts.items);
    if (!active) { return; }
    var cls = opts.pillClass || 'seg-pill';
    var pill = cont.querySelector('.' + cls);
    if (!pill) {
      pill = document.createElement('span');
      pill.className = cls;
      cont.insertBefore(pill, cont.firstChild);
    }
    observeSegSize(cont, opts);
    var g = pillGeom(cont, active);
    if (!g.w || !g.h) { pill.style.opacity = '0'; return; }        // 还没拿到布局：等 ResizeObserver / 下一帧再对齐
    var kids = cont.querySelectorAll(opts.items);
    var idx = 0;
    for (var i = 0; i < kids.length; i++) { if (kids[i] === active) { idx = i; break; } }
    var key = opts.key || '';
    var memo = segMemos[key];
    var same = !!(memo && memo.count === kids.length);
    var now = Date.now();
    var dur = Math.max(120, Math.round(360 / motionSpeed()));

    /**
     * 正在滑、而且终点没变（几处"过一会儿再校一次"正好落在滑动中间）：
     * 放它播完，别打断 —— 以前这种情况会把动画掐掉，看起来就是"没有动画"。
     * 这里也**不能**补进场淡入：enterSegPill 同样写 transform / opacity，
     * 会把正在播的滑动盖成"原地淡入"（点设置时滑块瞬移就是这么来的 ——
     * renderSettings 与 show() 各同步了一次滑块，第二次走了这个分支）。
     */
    if (same && memo.idx === idx && memo.anim && pill.__anim) {
      observeSegSize(cont, opts);
      return;
    }

    // "从哪来"必须在**落位之前**取，否则拿到的就是新位置了
    var rm = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
    var from = null, left = dur, at = now;
    if (same && memo.idx !== idx && memo.w) {
      var live = memo.anim;
      if (live && pill.__anim && (now - live.at) < live.dur) {
        var lp = 1;
        try { lp = pill.__anim.effect.getComputedTiming().progress; } catch (e) { lp = 1; }
        if (lp == null || isNaN(lp)) { lp = 1; }
        lp = Math.max(0, Math.min(1, lp));
        from = {
          x: live.x + (memo.x - live.x) * lp,
          y: live.y + (memo.y - live.y) * lp,
          w: live.w + (memo.w - live.w) * lp,
          h: live.h + (memo.h - live.h) * lp
        };
        if (live.toIdx === idx) {
          left = Math.max(90, live.dur - (now - live.at));
          at = live.at;
        }
      } else {
        from = { x: memo.x, y: memo.y, w: memo.w, h: memo.h };
      }
    }
    /**
     * 整块面板被重画（设置页点一下 → renderSettings）时，胶囊元素是**新的**：
     * 记忆里那次滑动还在进行中，但序号已经被上一次同步写成新值了，
     * 上面那条"序号变了才滑"就判定不出来 —— 结果胶囊直接瞬移到终点。
     * 这里补一条：只要记忆里那次滑动没播完、终点就是当前选中项，
     * 新胶囊也要从它的起点接着把剩余时长播完。
     */
    if (!from && same && memo.anim && memo.anim.toIdx === idx
      && !pill.__anim && (now - memo.anim.at) < memo.anim.dur) {
      from = { x: memo.anim.x, y: memo.anim.y, w: memo.anim.w, h: memo.anim.h };
      left = Math.max(90, memo.anim.dur - (now - memo.anim.at));
      at = memo.anim.at;
    }
    stopPillAnim(pill);
    writePill(pill, g);
    var moved = !!(from && (Math.abs(from.x - g.x) > 0.5 || Math.abs(from.y - g.y) > 0.5 || Math.abs(from.w - g.w) > 0.5 || Math.abs(from.h - g.h) > 0.5));
    segMemos[key] = { count: kids.length, idx: idx, x: g.x, y: g.y, w: g.w, h: g.h, anim: null };
    if (moved && opts.animate !== false && !rm) {
      if (slidePill(pill, from, g, left)) {
        segMemos[key].anim = { x: from.x, y: from.y, w: from.w, h: from.h, toIdx: idx, at: at, dur: left };
      }
    } else if (opts.enter && !rm) {
      /**
       * 进场 / 重画 / 校准：只播一次统一的"内容浮入"。
       * 和几何补间二选一 —— 两个动画都写 transform，同时播会互相抢。
       */
      enterSegPill(cont, cls);
    }
    observeSegSize(cont, opts);
  }

  /* ── 初始化 ───────────────────────────────────────────────── */

  function init() {
    U = AR.Util;
    S = AR.Store.load();
    Layout.el = $('todayLayout');
    Layout.profiles = loadProfiles();

    var btns = document.querySelectorAll('.nav-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function (ev) {
        show(ev.currentTarget.getAttribute('data-nav'));
      });
      /**
       * 开发者模式的唯一入口：长按底部导航的「设置」800ms 开 / 关。
       * 绑在这里而不是 renderSettings() 里 —— 这个按钮不在设置页重建的 DOM 内，
       * 绑一次即可，也不会因为设置页重渲染而丢监听或重复叠加。
       */
      if (btns[i].getAttribute('data-nav') === 'settings'
        && AR.Panels && AR.Panels.bindSettingsLongPress) {
        AR.Panels.bindSettingsLongPress(btns[i]);
      }
    }
    // 实验性「模块」页：标签形态切换 + 页里回导入页的入口
    syncCustomTabNav();
    if ($('btnCustomToImport')) {
      $('btnCustomToImport').addEventListener('click', function () {
        AR.Bridge.haptic('light', $('btnCustomToImport'));
        show('import');
      });
    }
    /**
     * 「今天 / 前一天 / 后一天」：和「本周概览」点日期走同一套过渡 ——
     * 内容按方向滑入、顶栏时钟落定、日期栏滑块滑过去（playTodaySwitch）。
     */
    $('btnPrevDay').addEventListener('click', function () {
      cursorDate = U.addDays(cursorDate, -1);
      var bPrev = $('btnPrevDay');
      AR.Bridge.haptic('light', bPrev);
      if (bPrev && !(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion())) {
        bPrev.classList.remove('dnav-nudge-l'); void bPrev.offsetWidth; bPrev.classList.add('dnav-nudge-l');
      }
      renderToday();
      playTodaySwitch(-1);
    });
    $('btnNextDay').addEventListener('click', function () {
      cursorDate = U.addDays(cursorDate, 1);
      var bNext = $('btnNextDay');
      AR.Bridge.haptic('light', bNext);
      if (bNext && !(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion())) {
        bNext.classList.remove('dnav-nudge-r'); void bNext.offsetWidth; bNext.classList.add('dnav-nudge-r');
      }
      renderToday();
      playTodaySwitch(1);
    });
    $('btnToday').addEventListener('click', function () {
      var now = new Date();
      var dir = U.sameDay(cursorDate, now) ? 0 : (now.getTime() > cursorDate.getTime() ? 1 : -1);
      cursorDate = now;
      AR.Bridge.haptic('medium', $('btnToday'));
      renderToday();
      playTodaySwitch(dir);
    });
    // 周表右上角：切换学期
    if ($('weekSemBtn')) {
      $('weekSemBtn').addEventListener('click', function () { openSemesterPicker(); });
    }
    $('btnPrevWeek').addEventListener('click', function () {
      var before = weekCursor || 1;
      weekCursor = Math.max(1, before - 1);
      AR.Bridge.haptic('light', $('btnPrevWeek'));
      renderWeek({ swap: weekCursor === before ? 0 : -1 });
    });
    $('btnNextWeek').addEventListener('click', function () {
      var before = weekCursor || 1;
      var max = AR.Store.currentSemester().weekCount;
      weekCursor = Math.min(max, before + 1);
      AR.Bridge.haptic('light', $('btnNextWeek'));
      renderWeek({ swap: weekCursor === before ? 0 : 1 });
    });
    $('btnThisWeek').addEventListener('click', function () {
      var target = Math.max(1, AR.Schedule.weekNumber(new Date()));
      var dir = target === (weekCursor || 1) ? 0 : (target > (weekCursor || 1) ? 1 : -1);
      weekCursor = target;
      AR.Bridge.haptic('medium', $('btnThisWeek'));
      renderWeek({ swap: dir });
    });

    // 三个区域都能点开（右下角 ⤢ 按钮同理）；展开后 ✕ 或 Esc 收起
    bindZone('zoneWeek', 'week');
    bindZone('zoneToday', 'today');
    bindZone('zoneNext', 'next');
    var toggles = document.querySelectorAll('[data-zone-toggle]');
    for (var tg = 0; tg < toggles.length; tg++) {
      (function (btn) {
        btn.addEventListener('click', function (ev) {
          ev.stopPropagation();
          setExpanded(btn.getAttribute('data-zone-toggle'));
        });
      })(toggles[tg]);
    }
    var initScrim = $('modalScrim');
    if (initScrim) { initScrim.addEventListener('click', closeModal); }
    if (AR.Pickers && AR.Pickers.enhance) {
      try { AR.Pickers.enhance(document); } catch (eP0) { }
    }

    // 冲突检测：右上角按钮 → 弹窗看清单（不再占一整块面板）
    var ctBtn = $('btnConflicts');
    if (ctBtn) {
      ctBtn.addEventListener('click', function () {
        AR.Bridge.haptic('light', ctBtn);
        openConflicts();
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (AR.Pocket && AR.Pocket.isOpen && AR.Pocket.isOpen()) { return; }
      var key = ev.key || '';
      var meta = !!(ev.metaKey || ev.ctrlKey);
      var whTop = $('whRoot');
      var whOpenTop = !!(whTop && !whTop.hasAttribute('hidden'));
      var cmdMask = $('cmdMask');
      var cmdOpen = !!(cmdMask && !cmdMask.hidden);

      if (meta && key.toLowerCase() === 'k') {
        if (whOpenTop) { return; }
        ev.preventDefault();
        if (cmdOpen) { closeCmdPalette(); }
        else { openCmdPalette(); }
        return;
      }

      if (key === 'Escape') {
        if (AR.Pickers && AR.Pickers.closeTop && AR.Pickers.closeTop()) { ev.preventDefault(); return; }
        if (cmdOpen) { closeCmdPalette(); return; }
        if (document.querySelector('.pk-root')) { return; }
        if (closeColorPicker()) { return; }
        var wh = $('whRoot');
        if (wh && !wh.hasAttribute('hidden')) {
          if (AR.Whisper && AR.Whisper.handleBack) { AR.Whisper.handleBack(); }
          return;
        }
        if (!closeModal()) {
          if (currentView === 'settings' && AR.Panels && AR.Panels.backStep && AR.Panels.backStep()) {
            return;
          }
          if (Layout.expanded) { setExpanded(null); }
        }
        return;
      }

      if (cmdOpen) {
        if (handleCmdKey(ev)) { return; }
      }

      if (meta && key === ',') {
        ev.preventDefault();
        if (document.querySelector('.pk-root')) { return; }
        var wh2 = $('whRoot');
        if (wh2 && !wh2.hasAttribute('hidden')) { return; }
        while (closeModal()) { }
        show('settings');
        return;
      }

      /* Cmd/Ctrl+Enter 或普通 Enter（单行输入/非危险长按弹窗）触发主按钮提交 */
      if (key === 'Enter' && !ev.isComposing && !(AR.Pickers && AR.Pickers.isOpen && AR.Pickers.isOpen())) {
        if (modalStack.length > 0) {
          var ae = document.activeElement;
          var tag = ae && ae.tagName ? ae.tagName.toLowerCase() : '';
          var inMulti = (tag === 'textarea') || (ae && ae.isContentEditable);
          var onInteractive = (tag === 'button' || tag === 'a' || tag === 'select');
          var canTrigger = meta ? !onInteractive : (!inMulti && !onInteractive);
          if (canTrigger) {
            var topEntry = modalStack[modalStack.length - 1];
            var topCard = (topEntry && topEntry.cardEl) ? topEntry.cardEl : null;
            if (!topCard) {
              var cards = document.querySelectorAll('.modal-card');
              topCard = cards.length ? cards[cards.length - 1] : null;
            }
            var pri = topCard ? topCard.querySelector('.modal-actions .btn.primary:not([disabled])') : null;
            var isHoldBtn = pri && (pri.hasAttribute('data-hold') || (pri.classList && pri.classList.contains('hold-btn')));
            if (pri && !isHoldBtn) {
              ev.preventDefault();
              pri.click();
              return;
            }
          }
        }
        if (meta) { return; }
      }

      if (isEditingField()) { return; }
      if (document.querySelector('.pk-root')) { return; }

      var whRoot = $('whRoot');
      var whOpen = !!(whRoot && !whRoot.hasAttribute('hidden'));

      /* 上下方向键 / PageUp / PageDown：在当前最顶层可滚动容器内顺滑滚动 */
      if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'PageDown' || key === 'PageUp') {
        var whLb = $('whLightbox');
        if (whOpen && whLb && !whLb.hidden) { return; }
        var scEl = findTopScrollContainer(whOpen);
        if (scEl) {
          ev.preventDefault();
          var dirY = (key === 'ArrowDown' || key === 'PageDown') ? 1 : -1;
          var stepY = (key === 'PageDown' || key === 'PageUp') ? Math.max(160, Math.round(scEl.clientHeight * 0.78)) : 88;
          var rmScroll = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
          try {
            scEl.scrollBy({ top: dirY * stepY, behavior: rmScroll ? 'auto' : 'smooth' });
          } catch (e) {
            scEl.scrollTop += dirY * stepY;
          }
          return;
        }
      }

      if (whOpen || modalStack.length > 0) { return; }

      var navBtns = document.querySelectorAll('.rail-nav .nav-btn');
      if (!navBtns.length) { navBtns = document.querySelectorAll('.tabbar .nav-btn'); }
      if ((key === '1' || key === '2' || key === '3' || key === '4') && !ev.altKey) {
        var idx = Number(key) - 1;
        if (navBtns[idx]) {
          ev.preventDefault();
          var vTarget = navBtns[idx].getAttribute('data-nav');
          if (vTarget) { show(vTarget); AR.Bridge.haptic('light', navBtns[idx]); }
        }
        return;
      }

      if (meta || ev.altKey || ev.ctrlKey) { return; }

      var lk = key.toLowerCase();
      if (key === 'ArrowLeft') {
        if (currentView === 'today') { ev.preventDefault(); shiftDay(-1); AR.Bridge.haptic('light', $('btnPrevDay')); }
        else if (currentView === 'week' && $('btnPrevWeek')) { ev.preventDefault(); $('btnPrevWeek').click(); }
      } else if (key === 'ArrowRight') {
        if (currentView === 'today') { ev.preventDefault(); shiftDay(1); AR.Bridge.haptic('light', $('btnNextDay')); }
        else if (currentView === 'week' && $('btnNextWeek')) { ev.preventDefault(); $('btnNextWeek').click(); }
      } else if (lk === 't') {
        if (currentView === 'today' && $('btnToday')) { ev.preventDefault(); $('btnToday').click(); }
        else if (currentView === 'week' && $('btnThisWeek')) { ev.preventDefault(); $('btnThisWeek').click(); }
      } else if (currentView === 'today' && (lk === 'q' || lk === 'w' || lk === 'e')) {
        ev.preventDefault();
        var zKey = (lk === 'q') ? 'week' : (lk === 'w' ? 'today' : 'next');
        setExpanded(Layout.expanded === zKey ? null : zKey);
      }
    });
    // 调休 / 借课：默认来源用"当前正在看的那一天"
    var dsBtn = $('btnDayShift');
    if (dsBtn) {
      dsBtn.addEventListener('click', function () {
        AR.Bridge.haptic('light', dsBtn);
        var sem = AR.Store.currentSemester();
        var monday = sem ? U.mondayOf(U.parseDateKey(sem.startDate)) : U.mondayOf(new Date());
        openDayShift(U.addDays(monday, (weekCursor - 1) * 7));
      });
    }
    bindFlash();

    var resize = U.debounce(function () {
      var key = breakpointKey(document.documentElement.clientWidth);
      var changed = key !== Layout.profileKey;
      Layout.profileKey = key;
      applyLayout(false);
      syncDayPillSoon();                 // 转屏 / 窗口尺寸变了，日期滑块跟着重贴
      syncTabPill(false, false);
      syncSegments(document);
      if (changed && currentView === 'week') { renderWeek(); }
      /**
       * 设置页只在「断点真的变了」且「没有正在输入」时才重建。
       * 否则软键盘弹出/收起会触发 resize → 整页重建 → 输入框被换掉，用户就打不进字。
       */
      if (changed && currentView === 'settings' && !isEditingField() && AR.Panels) {
        AR.Panels.renderSettings();
      }
    }, 120);
    window.addEventListener('resize', resize);
    AR.onResize = resize;

    // 顶栏时钟：精确到秒，每秒刷新（页面在后台时跳过，回来立刻补上）
    updateClock();
    setInterval(function () {
      if (document.hidden) { return; }
      updateClock();
    }, 1000);
    startNextTicker();     // 「最近的课」倒计时：10 秒一刷，回前台立即补

    // 系统主题
    var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    if (mq && mq.addEventListener) {
      mq.addEventListener('change', function (ev) {
        /**
         * 系统自己换深浅色：只有「跟随系统」模式才跟，并且走**顶部整条下扫**的过渡
         * （手动点「浅色 / 深色」是点击处扩散，分流见 themeSwitch）。
         */
        nativeSystemDark = null;
        var mode = S.settings.appearance.theme;
        if (mode === 'dark' || mode === 'light') { return; }   // 用户锁定了主题
        themeSwitch(!!(ev && ev.matches), 'system');
      });
    }
    AR.onSystemTheme = onSystemTheme;

    var rmq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (rmq && rmq.addEventListener) {
      rmq.addEventListener('change', function () { applyMotion(); });
    }

    applyTheme();
    applyMotion();
    applyPerf();
    applyBgStyle();
    applyFontScale();
    applyOdStyle();
    applyHeatSize();
    Layout.profileKey = breakpointKey(document.documentElement.clientWidth);
    lastTodayKey = U.dateKey(new Date());
    show('today');
    applyLayout(false);
    setTimeout(function () { applyLayout(false); }, 60);

    // 回到前台 / 系统换天：如果用户本来就在看「今天」，自动跟到新的今天
    AR.onResume = onResume;
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { onResume(); } });
    window.addEventListener('focus', onResume);
  }

  function onResume() {
    var now = new Date();
    var key = U.dateKey(now);
    var prevToday = lastTodayKey ? U.parseDateKey(lastTodayKey) : null;
    var wasOnToday = !prevToday || U.sameDay(cursorDate, prevToday);
    if (key !== lastTodayKey) {
      if (wasOnToday) { cursorDate = now; }
      var sem = AR.Store.currentSemester();
      if (sem && currentView === 'week') {
        weekCursor = clampWeek(AR.Schedule.weekNumber(now, sem), sem);
        renderWeek();
      } else if (currentView === 'today') {
        renderToday();
      }
      lastTodayKey = key;
    }
    updateClock();
    if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
    /**
     * 课前提醒也要跟着重排：系统在重启/清后台后会丢掉 AlarmManager 里的闹钟，
     * 回前台重排一次就能覆盖（reminders.js 只排未来 7 天，代价很小）。
     */
    try { if (AR.Reminders) { AR.Reminders.sync(); } } catch (e) { }
  // v0.4.6：回到前台时按「自动同步」频率决定要不要拉一次（失败静默，不影响本地）
  try { if (AR.Sync && AR.Sync.maybeAuto) { AR.Sync.maybeAuto(); } } catch (e) { }
  }

  /* ── 主题 / 动效 / 毛玻璃 ─────────────────────────────────── */

  /** 实时取 Store 最新状态，同步刷新模块闭包 S，避免导入/重置后陈旧 */
  function liveState() {
    if (AR.Store && AR.Store.get) {
      var st = AR.Store.get();
      if (st) { S = st; return st; }
    }
    return S || {};
  }

  function appearanceCfg() {
    var st = liveState();
    return (st && st.settings && st.settings.appearance) || {};
  }

  var nativeSystemDark = null;

  function effectiveDark() {
    var mode = appearanceCfg().theme;
    if (mode === 'dark') { return true; }
    if (mode === 'light') { return false; }
    if (nativeSystemDark !== null) { return nativeSystemDark; }
    return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function onSystemTheme(isDark) {
    if (typeof isDark === 'boolean') {
      nativeSystemDark = isDark;
      var mode = appearanceCfg().theme;
      if (mode !== 'dark' && mode !== 'light') {
        themeSwitch(isDark, 'system');
        return;
      }
    }
    applyTheme();
  }

  /**
   * v0.4.1c：弹窗玻璃的可调参数（长按底部「设置」→ 开发者模式 → 弹窗玻璃）。
   * 默认：内容层 88% / 覆盖层 深色 34% 浅色 36% / 覆盖层轻磨砂 9px。写在 body 行内变量上，CSS 直接吃。
   */
  function applyModalTuning() {
    if (typeof document === 'undefined' || !document.body) { return; }
    var ap = appearanceCfg();
    var bs = document.body.style;
    if (ap.modalBarStyle === 'feather') { document.body.setAttribute('data-modal-bar', 'feather'); }
    else { document.body.removeAttribute('data-modal-bar'); }
    var dark = effectiveDark();
    bs.setProperty('--modal-card-a', String(ap.modalCardA == null ? 0.88 : ap.modalCardA));
    bs.setProperty('--modal-bar-a', String(ap.modalBarA == null ? (dark ? 0.34 : 0.36) : ap.modalBarA));
    bs.setProperty('--modal-bar-blur', (ap.modalBarBlur == null ? 9 : Number(ap.modalBarBlur)) + 'px');
  }

  function applyTheme() {
    if (typeof document === 'undefined' || !document.body) { return; }
    var dark = effectiveDark();
    document.body.setAttribute('data-theme', dark ? 'dark' : 'light');
    applyAccentInline(dark);
    applyFontScale();
    applyModalTuning();
    if (AR.Bridge && AR.Bridge.setSystemBars) {
      AR.Bridge.setSystemBars(dark ? '#0E1116' : '#FFFFFF', !dark);
    }
  }

  /** 相对亮度（WCAG 0..1），用于暗色下提亮极深主题色 */
  function accentLuminance(hex) {
    var c = hexToRgb(hex);
    var lin = function (v) {
      var x = v / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }

  /** 同色相微深第二渐变停靠色（避免非蓝主题色被写死的 #7aa5f6 串色，同时保持白字清晰） */
  function deriveAccent2(hex) {
    var c = hexToRgb(hex);
    var hsv = rgbToHsv(c.r, c.g, c.b);
    var s = hsv.s > 0.05 ? Math.min(1, hsv.s * 1.06) : hsv.s;
    var v = Math.max(0.16, hsv.v * 0.84);
    var c2 = hsvToRgb(hsv.h, s, v);
    return rgbToHex(c2.r, c2.g, c2.b);
  }

  /**
   * 主题色（以及跟着它走的背景柔光斑）写在 <body> 行内样式上，而不是 :root：
   * tokens.css 里 body[data-theme="dark"] 也定义了 --accent，写在 :root 上会被它盖住
   * —— 这就是之前"暗色模式下换主题色没反应"的原因。行内样式优先级更高，浅色/深色都生效。
   */
  function applyAccentInline(dark) {
    if (typeof document === 'undefined' || !document.body) { return; }
    if (dark == null) { dark = document.body.getAttribute('data-theme') === 'dark'; }
    var raw = appearanceCfg().accent || '#5B8DEF';
    var accent = raw;
    // 暗色模式下极深主题色（如 slate #5A6072，亮度 < 0.14）轻微提亮，保证暗底可读性
    if (dark && accentLuminance(raw) < 0.14) {
      var rc = hexToRgb(raw);
      accent = rgbToHex(rc.r + (255 - rc.r) * 0.24, rc.g + (255 - rc.g) * 0.24, rc.b + (255 - rc.b) * 0.24);
    }
    var accent2 = deriveAccent2(accent);
    var perf = (AR.Motion && AR.Motion.perfLevel) ? AR.Motion.perfLevel() : 'full';
    var bs = document.body.style;
    bs.setProperty('--accent', accent);
    bs.setProperty('--accent-2', accent2);
    bs.setProperty('--accent-soft', hexA(accent, 0.14));
    // 流畅模式下光晕是纯开销（大半径 shadow 模糊），压成透明，回到关闭档再恢复
    bs.setProperty('--accent-glow', perf === 'full' ? hexA(accent, 0.22) : 'transparent');
    // 背景渐变与卡片光晕解耦：流畅模式关闭 --accent-glow 时不误删 gradient 背景
    bs.setProperty('--bg-grad-a', hexA(accent, dark ? 0.22 : 0.18));
    bs.setProperty('--bg-grad-b', hexA(accent, dark ? 0.14 : 0.12));
    // 用户明确要求主按钮保持纯白文字
    bs.setProperty('--accent-contrast', '#ffffff');
  }

  /* ══════════════════════════════════════════════════════════════
     切换主题：整页颜色渐变 + 光效

     以前是 data-theme 一改、整套 CSS 变量同时换值 —— 整页"啪"一下。
     现在分两步：
       ① **颜色令牌连续插值**：把背景 / 玻璃 / 文字 / 描边 / 分隔线 / 光斑
          这十几个令牌在 dur 毫秒内算出中间值，逐帧写回 body 的行内样式。
          于是整页是连续过渡的，不会出现"上面黑了下面还白"。
       ② **一层光**：手动切换以点击处为圆心扩散，系统切换从最顶上一整条往下扫。

     不参与插值的：
       · --blur-*（毛玻璃半径）—— 每帧改它会逼着每层玻璃重算模糊，会卡；
       · --shadow-*（多段颜色，插值意义不大，且本来就是半透明黑）。
     过渡结束时清掉行内令牌，再按当前主题重写一次 --accent 系列，CSS 重新接管。
     ══════════════════════════════════════════════════════════════ */

  /** 参与插值的令牌（顺序无所谓） */
  var THEME_TWEEN_TOKENS = ['--bg-base', '--bg-subtle', '--glass-surface', '--glass-card',
    '--glass-modal', '--glass-border', '--glass-stroke', '--divider',
    '--text-primary', '--text-secondary', '--text-tertiary',
    '--bg-grad-a', '--bg-grad-b'];

  var themeTween = null;        // { raf, from, to, t0, dur }
  var colorProbe = null;        // 专门用来把 calc()/hex 之类解析成 rgba 的探针元素

  /**
   * 任意 CSS 颜色 → [r,g,b,a]。
   * 走探针 + getComputedStyle：--glass-* 的值里带 calc(.72 * var(--glass-k))，
   * 自己写正则解析不靠谱，交给浏览器算最省心。
   */
  function resolveColor(value) {
    if (!value) { return null; }
    if (!colorProbe) {
      colorProbe = document.createElement('span');
      colorProbe.style.cssText = 'position:absolute;left:-9999px;top:-9999px;width:0;height:0;';
      document.body.appendChild(colorProbe);
    }
    colorProbe.style.color = '';
    colorProbe.style.color = value;
    var out = '';
    try { out = getComputedStyle(colorProbe).color || ''; } catch (e) { out = ''; }
    var m = /rgba?\(([^)]+)\)/.exec(out);
    if (!m) { return null; }
    var parts = m[1].split(',');
    return [
      parseFloat(parts[0]) || 0,
      parseFloat(parts[1]) || 0,
      parseFloat(parts[2]) || 0,
      parts.length > 3 ? (parts[3] === undefined ? 1 : parseFloat(parts[3])) : 1
    ];
  }

  function mixColor(a, b, t) {
    return 'rgba(' + Math.round(a[0] + (b[0] - a[0]) * t) + ','
      + Math.round(a[1] + (b[1] - a[1]) * t) + ','
      + Math.round(a[2] + (b[2] - a[2]) * t) + ','
      + (a[3] + (b[3] - a[3]) * t).toFixed(3) + ')';
  }

  /** 读当前生效的令牌值：行内优先（过渡中途再切时要接着中间色走），否则取计算值 */
  function readThemeColors() {
    var out = {};
    var cs = getComputedStyle(document.body);
    for (var i = 0; i < THEME_TWEEN_TOKENS.length; i++) {
      var k = THEME_TWEEN_TOKENS[i];
      var inline = document.body.style.getPropertyValue(k);
      var raw = (inline && inline.trim()) || cs.getPropertyValue(k);
      out[k] = resolveColor(raw);
    }
    return out;
  }

  function stopThemeTween() {
    if (themeTween) {
      if (themeTween.raf) { try { cancelAnimationFrame(themeTween.raf); } catch (e) { } }
      themeTween = null;
    }
    clearInlineThemeTokens();
  }

  /** 清掉逐帧插值留下的行内令牌（含 --bg-grad-a/b，它们本该由 applyAccentInline 管） */
  function clearInlineThemeTokens() {
    for (var j = 0; j < THEME_TWEEN_TOKENS.length; j++) {
      document.body.style.removeProperty(THEME_TWEEN_TOKENS[j]);
    }
  }

  /* ── 主题揭示层（v0.3.7 · 第 2 版：旧主题快照）────────────────

     走过的两条弯路，记在这儿免得再踩：
       ① 最早那层"柔光"用 plus-lighter 叠近黑色 / multiply 叠白色 —— 数学上恒等，
          等于什么都没画，手动切换时完全看不到光效；
       ② 改成"旧主题底色的半透明膜"后倒是看得见了，但那层膜盖在**已经切成新主题**
          的页面上，没铺到的区域就成了"新内容隔着一层灰纱" —— 用户说的"被切成灰色"。

     现在：**旧主题快照**。
       ① 点按瞬间把当前页面整份 cloneNode 出来，钉上"旧主题"的令牌，盖在最上层；
       ② 真实页面同时切到新主题（被快照盖着，看不见）；
       ③ 在快照上用 mask 从点击处开洞：洞内是清清楚楚的新主题，
          洞外是清清楚楚的旧主题 —— 不再是灰纱，而是"新主题把旧画面吃掉"；
       ④ 铺满后撤掉快照。

     两个关键点（都实测过）：
       · 克隆整页在模拟器上只要 0.5～0.9ms，可以忽略；
       · 快照层加了 mask 会自己形成 backdrop root，它内部的毛玻璃模糊的是
         "快照自己那层的底色"，不会串到下面的新主题（否则快照的玻璃会偏色）。

     退化路径：不支持 mask / 克隆失败 / 页面节点太多 → 直接走"整页颜色渐变"
     （不铺任何膜，绝不会再出现灰色遮罩）。 */

  /** 跟主题有关、必须钉在快照上的变量（含阴影这种没法插值的字符串） */
  var SNAPSHOT_VARS = ['--bg-base', '--bg-subtle', '--glass-surface', '--glass-card', '--glass-modal',
    '--glass-border', '--glass-stroke', '--shadow-card', '--shadow-panel', '--shadow-modal',
    '--text-primary', '--text-secondary', '--text-tertiary', '--divider',
    '--accent', '--accent-2', '--accent-soft', '--accent-glow', '--accent-contrast',
    '--bg-grad-a', '--bg-grad-b'];

  var themeInk = null;      // 正在扩散的"墨滴"层
  var themeSnap = null;     // 铺在下面的旧主题快照
  var themeInkRaf = 0;
  var SPREAD_CORE = 0.72;   // 墨滴里"完全不透明"的部分占半径的比例（剩下 28% 是羽化）

  function stopThemeInk() {
    if (themeInkRaf) { try { cancelAnimationFrame(themeInkRaf); } catch (e) { } themeInkRaf = 0; }
    if (themeInk && themeInk.parentNode) { themeInk.parentNode.removeChild(themeInk); }
    if (themeSnap && themeSnap.parentNode) { themeSnap.parentNode.removeChild(themeSnap); }
    themeInk = null;
    themeSnap = null;
  }

  /** 把"当前生效"的主题变量原样读出来（切换之前调） */
  function readThemeVars() {
    var cs = getComputedStyle(document.body);
    var out = {};
    for (var i = 0; i < SNAPSHOT_VARS.length; i++) {
      var k = SNAPSHOT_VARS[i];
      var v = document.body.style.getPropertyValue(k) || cs.getPropertyValue(k) || '';
      out[k] = String(v).trim();
    }
    return out;
  }

  /**
   * 造一层"旧主题快照"。失败（或页面太大）返回 null，交给兜底。
   * 除了 DOM，还要把 cloneNode 带不走的东西补上：滚动位置、输入框内容、勾选状态。
   */
  function buildThemeSnapshot(oldDark, oldVars) {
    var kids = document.body.children;
    var src = [], nodes = 0, i;
    for (i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (n.classList && (n.classList.contains('theme-snap') || n.classList.contains('theme-ink'))) { continue; }
      src.push(n);
      nodes += 1 + (n.querySelectorAll ? n.querySelectorAll('*').length : 0);
    }
    if (!src.length || nodes > 1600) { return null; }   // 页面实在太大就别克隆了

    var wrap = document.createElement('div');
    wrap.className = 'theme-snap';
    wrap.setAttribute('data-theme', oldDark ? 'dark' : 'light');
    var attrs = ['data-platform', 'data-preset', 'data-glass', 'data-degraded', 'data-focus', 'data-bg'];
    for (i = 0; i < attrs.length; i++) {
      var av = document.body.getAttribute(attrs[i]);
      if (av != null) { wrap.setAttribute(attrs[i], av); }
    }
    for (i = 0; i < SNAPSHOT_VARS.length; i++) {
      var key = SNAPSHOT_VARS[i];
      if (oldVars[key]) { wrap.style.setProperty(key, oldVars[key]); }
    }
    // 快照自己的底色：默认 gradient 背景要原样带过去，避免切换首帧闪成纯白/纯黑
    var bodyCs = null;
    try { bodyCs = getComputedStyle(document.body); } catch (e0) { bodyCs = null; }
    if (bodyCs && bodyCs.backgroundImage && bodyCs.backgroundImage !== 'none') {
      wrap.style.backgroundColor = oldVars['--bg-base'] || bodyCs.backgroundColor || 'var(--bg-base)';
      wrap.style.backgroundImage = bodyCs.backgroundImage;
      if (bodyCs.backgroundSize) { wrap.style.backgroundSize = bodyCs.backgroundSize; }
      if (bodyCs.backgroundPosition) { wrap.style.backgroundPosition = bodyCs.backgroundPosition; }
      if (bodyCs.backgroundRepeat) { wrap.style.backgroundRepeat = bodyCs.backgroundRepeat; }
    } else {
      wrap.style.background = 'var(--bg-base)';
    }

    var realScrolls = document.querySelectorAll('.scroll');
    var realFields = document.querySelectorAll('input, textarea, select');
    try {
      for (i = 0; i < src.length; i++) { wrap.appendChild(src[i].cloneNode(true)); }
    } catch (e) { return null; }

    var snapScrolls = wrap.querySelectorAll('.scroll');
    for (i = 0; i < realScrolls.length && i < snapScrolls.length; i++) {
      snapScrolls[i].scrollTop = realScrolls[i].scrollTop;
      snapScrolls[i].scrollLeft = realScrolls[i].scrollLeft;
    }
    var snapFields = wrap.querySelectorAll('input, textarea, select');
    for (i = 0; i < realFields.length && i < snapFields.length; i++) {
      var rf = realFields[i], sf = snapFields[i];
      try {
        if (rf.tagName === 'SELECT') { sf.value = rf.value; }
        else if (rf.type === 'checkbox' || rf.type === 'radio') { sf.checked = rf.checked; }
        else { sf.value = rf.value; }
      } catch (e2) { /* 个别类型不给写就算了 */ }
    }
    document.body.appendChild(wrap);
    return wrap;
  }

  /**
   * 造"墨滴"层：一块**新主题底色**的圆（或下扫用的一条），
   * 边缘靠一段渐变羽化，中心是完全不透明的实色。
   *
   * 关键点：它的生长只用 `transform: scale()` + `opacity` —— 这两个属性浏览器
   * 交给合成器直接缩放/调透明度，**不重新光栅化**。
   * 上一版每帧改 `mask`，浏览器每帧都要重新生成一张全屏遮罩，
   * 手机上就是"看着卡、掉帧"的来源（实测主线程帧间隔 17ms 完全正常，
   * 说明时间都花在合成/光栅那边，不在 JS）。
   */
  function makeSpreadLayer(kind, dark) {
    var w = window.innerWidth, h = window.innerHeight;
    var base = themeBaseHex(dark);
    var node = document.createElement('div');
    node.className = 'theme-spread';
    var vertical = (kind === 'sweepTop');
    if (vertical) {
      node.style.left = '0px';
      node.style.top = '0px';
      node.style.width = w + 'px';
      node.style.height = Math.round(h / SPREAD_CORE) + 'px';
      node.style.transformOrigin = '50% 0%';
      node.style.background = 'linear-gradient(to bottom, ' + hexA(base, 1) + ' 0%, '
        + hexA(base, 1) + ' ' + Math.round(SPREAD_CORE * 100) + '%, ' + hexA(base, 0) + ' 100%)';
    } else {
      var hasPointer = !!(lastPointer && (lastPointer.x || lastPointer.y));
      var px = hasPointer ? lastPointer.x : Math.round(w / 2);
      var py = hasPointer ? lastPointer.y : Math.round(h / 2);
      var dx = Math.max(px, w - px), dy = Math.max(py, h - py);
      var need = Math.sqrt(dx * dx + dy * dy);
      var s = Math.ceil(need / SPREAD_CORE);
      node.style.left = px + 'px';
      node.style.top = py + 'px';
      node.style.width = (s * 2) + 'px';
      node.style.height = (s * 2) + 'px';
      node.style.transformOrigin = '50% 50%';
      node.style.background = 'radial-gradient(circle closest-side, ' + hexA(base, 1) + ' 0%, '
        + hexA(base, 1) + ' ' + Math.round(SPREAD_CORE * 100) + '%, ' + hexA(base, 0) + ' 100%)';
    }
    node.style.opacity = '0';
    return node;
  }

  /**
   * 底色 → hex。造墨滴时 body 已经切到**目标主题**了，所以这里取到的就是目标色；
   * 万一解析不出来（极老的 WebView）再退回黑白常量。
   */
  function themeBaseHex(dark) {
    var c = resolveColor(getComputedStyle(document.body).getPropertyValue('--bg-base').trim());
    if (!c) { return dark ? '#0e1116' : '#ffffff'; }
    return '#' + [c[0], c[1], c[2]].map(function (n) {
      var s = Math.max(0, Math.min(255, Math.round(n))).toString(16);
      return s.length < 2 ? '0' + s : s;
    }).join('');
  }

  /**
   * 扩散：线性推进（用户要的），墨滴的**不透明度随扩散增加**（0.35 → 1），
   * 铺满后撤掉旧主题快照、墨滴再淡出 140ms，露出已经是新主题的真实页面。
   * 每帧只写 transform / opacity 两个合成器属性。
   */
  function runSpread(ink, snap, kind, dur, st, onDone) {
    var vertical = (kind === 'sweepTop');
    var t0 = performance.now();
    function frame(now) {
      var p = Math.min(1, (now - t0) / dur);
      ink.style.transform = vertical
        ? ('scaleY(' + p + ')')
        : ('translate3d(-50%,-50%,0) scale(' + p + ')');
      ink.style.opacity = String(Math.round((0.35 + 0.65 * p) * 100) / 100);
      if (p < 1) { themeInkRaf = requestAnimationFrame(frame); return; }
      themeInkRaf = 0;
      // 铺满了：快照此刻被完全盖住，撤掉它不会有任何可见变化
      if (snap && snap.parentNode) { snap.parentNode.removeChild(snap); themeSnap = null; }
      fadeOutLayer(ink, 140, onDone);
    }
    frame(t0);
  }

  /** 整层淡出（cross 与收尾共用） */
  function fadeOutLayer(layer, ms, onDone) {
    if (!layer) { if (onDone) { onDone(); } return; }
    if (!layer.animate) { setTimeout(onDone, ms); return; }
    var a = layer.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration: ms, easing: 'linear', fill: 'forwards' });
    if (a.finished && a.finished.then) {
      a.finished.then(function () { onDone(); }).catch(function () { onDone(); });
    } else if (a.onfinish !== undefined) {
      a.onfinish = function () { onDone(); };
    } else {
      setTimeout(onDone, ms + 20);
    }
  }


  /**
   * 「只渐变色」：保留原来那套"整页颜色令牌逐帧插值"。
   * 最安静的一种，没有几何光效，但整页颜色是连续过渡的。
   */
  function playColorTween(dark, dur, st) {
    var from = readThemeColors();
    document.body.setAttribute('data-theme', dark ? 'dark' : 'light');
    applyAccentInline(dark);
    var to = readThemeColors();

    var t0 = performance.now();
    function paint(e) {
      for (var i = 0; i < THEME_TWEEN_TOKENS.length; i++) {
        var kk = THEME_TWEEN_TOKENS[i];
        if (!from[kk] || !to[kk]) { continue; }
        document.body.style.setProperty(kk, mixColor(from[kk], to[kk], e));
      }
    }
    function frame(now) {
      if (!themeTween || themeTween.frame !== frame) { return; }
      var p = Math.min(1, (now - t0) / dur);
      paint(AR.Motion && AR.Motion.cubicAt ? AR.Motion.cubicAt(st && st.ease, p) : p);
      if (p < 1) { themeTween.raf = requestAnimationFrame(frame); return; }
      clearInlineThemeTokens();
      applyAccentInline(dark);
      themeTween = null;
    }
    themeTween = { raf: 0, frame: frame };
    paint(0);
    themeTween.raf = requestAnimationFrame(frame);
  }

  /**
   * 切主题。
   *   dark  —— 目标是不是深色
   *   mode  —— 'click'（用户手动点）/ 'system'（跟随系统自己变）/ 'boot'（启动、导入等，直接落位）
   */
  function themeSwitch(dark, mode) {
    var nowDark = document.body.getAttribute('data-theme') === 'dark';
    if (!!dark === nowDark) {          // 没变化：只补一次系统条，不播动画
      AR.Bridge.setSystemBars(dark ? '#0E1116' : '#FFFFFF', !dark);
      return;
    }
    /**
     * 流畅模式快路径：墨滴扩散 / 顶部下扫都要"整页快照 + 大面积光效"，
     * 标准档砍掉光效只留整页颜色渐变（更短），深度档直接落位。
     */
    var perf = (AR.Motion && AR.Motion.perfLevel) ? AR.Motion.perfLevel() : 'full';
    if (perf !== 'full' && mode !== 'boot') {
      stopThemeTween();
      stopThemeInk();
      if (perf === 'lite') {
        // 只渐变色：没有快照、没有墨滴，逐帧只写颜色令牌（旧色要靠它在内部先读）
        playColorTween(dark, Math.round(260 / motionSpeed()), { ease: 'soft' });
      } else {
        document.body.setAttribute('data-theme', dark ? 'dark' : 'light');
        applyAccentInline(dark);
      }
      AR.Bridge.setSystemBars(dark ? '#0E1116' : '#FFFFFF', !dark);
      return;
    }
    var st = AR.Motion ? AR.Motion.get('themeSwitch') : null;
    var k = st && st.k;
    /**
     * 「自动」按来源分流：手点 = 点击处扩散，系统切换 = 顶部整条下扫。
     * 开发者模式里手动选了别的样式就一律用那个（不再分流）。
     */
    if (!k || k === 'auto') {
      k = (mode === 'system') ? 'sweepTop' : 'ripple';
      var picked = AR.Motion && AR.Motion.styleOf ? AR.Motion.styleOf('themeSwitch', k) : null;
      if (picked) { st = picked; }
    }
    var dur = st ? Math.round((st.dur || 0) / motionSpeed()) : 0;
    if (!st || !dur || mode === 'boot') {
      stopThemeTween();
      stopThemeInk();
      document.body.setAttribute('data-theme', dark ? 'dark' : 'light');
      applyAccentInline(dark);
      AR.Bridge.setSystemBars(dark ? '#0E1116' : '#FFFFFF', !dark);
      return;
    }

    if (k === 'colorOnly') {
      stopThemeInk();
      playColorTween(dark, dur, st);
    } else {
      stopThemeTween();
      stopThemeInk();
      /**
       * 旧主题的一切都得在**切换之前**取：令牌（给快照钉色）+ 一份整页快照。
       * 快照失败（克隆异常 / 页面过大 / 不支持 mask）就回落到"整页颜色渐变"——
       * 宁可不花哨，也绝不能又出现一层灰色遮罩。
       */
      var oldVars = readThemeVars();
      var snap = buildThemeSnapshot(!dark, oldVars);
      if (!snap) {
        playColorTween(dark, dur, st);
      } else {
        // 立刻落位到目标主题 —— 这一帧被快照盖着，用户看不到"啪"
        document.body.setAttribute('data-theme', dark ? 'dark' : 'light');
        applyAccentInline(dark);
        themeSnap = snap;
        if (k === 'cross') {
          // 交叉淡入：整层旧画面淡出，露出下面的新主题（纯 opacity，最轻）
          fadeOutLayer(snap, dur, function () { stopThemeInk(); });
        } else {
          themeInk = makeSpreadLayer(k, dark);
          document.body.appendChild(themeInk);
          runSpread(themeInk, snap, k, dur, st, function () { stopThemeInk(); });
        }
      }
    }

    // 系统条没法跟着插值：走到一半再切，两头都留余量
    setTimeout(function () {
      if (themeTween || themeInk) { AR.Bridge.setSystemBars(dark ? '#0E1116' : '#FFFFFF', !dark); }
    }, Math.round(dur * 0.5));
  }

  function hexA(hex, a) {
    var h = String(hex || '#5B8DEF').replace('#', '');
    if (h.length === 3) { h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2); }
    var r = parseInt(h.substring(0, 2), 16), g = parseInt(h.substring(2, 4), 16), b = parseInt(h.substring(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }

  /* ── 取色器（参考绘图软件：饱和/明度方块 + 色相条 + 十六进制 + 最近使用） ──
     原生 <input type="color"> 在手机上要么难用、要么各家界面都不一样，
     这里自己画一个：手指在方块里拖、在色相条上滑，下面还能直接填 #RRGGBB。 */

  var RECENT_KEY = 'abbeyroad.recentColors';

  function recentColors() {
    try {
      var raw = localStorage.getItem(RECENT_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return (arr && arr.length) ? arr : [];
    } catch (e) { return []; }
  }

  function pushRecentColor(hex) {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex)) { return; }
    var list = recentColors().filter(function (h) { return String(h).toLowerCase() !== hex.toLowerCase(); });
    list.unshift(hex);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 12))); } catch (e) { }
  }

  function hexToRgb(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    return {
      r: parseInt(h.substring(0, 2), 16) || 0,
      g: parseInt(h.substring(2, 4), 16) || 0,
      b: parseInt(h.substring(4, 6), 16) || 0
    };
  }

  function rgbToHex(r, g, b) {
    var f = function (v) {
      var n = Math.max(0, Math.min(255, Math.round(v))).toString(16);
      return n.length === 1 ? '0' + n : n;
    };
    return '#' + f(r) + f(g) + f(b);
  }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    var h = 0;
    if (d) {
      if (max === r) { h = ((g - b) / d) % 6; }
      else if (max === g) { h = (b - r) / d + 2; }
      else { h = (r - g) / d + 4; }
      h *= 60;
      if (h < 0) { h += 360; }
    }
    return { h: h, s: max ? d / max : 0, v: max };
  }

  function hsvToRgb(h, s, v) {
    h = ((h % 360) + 360) % 360;
    var c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    var r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
  }

  var activeColorPickerClose = null;

  function colorPickerOpen() {
    return !!document.querySelector('.cp-root');
  }

  function closeColorPicker() {
    if (typeof activeColorPickerClose === 'function') {
      activeColorPickerClose();
      return true;
    }
    var olds = document.querySelectorAll('.cp-root');
    if (!olds.length) { return false; }
    for (var i = 0; i < olds.length; i++) {
      if (olds[i].parentNode) { olds[i].parentNode.removeChild(olds[i]); }
    }
    return true;
  }

  /**
   * 打开取色器。onPick(hex) 在用户点「用这个颜色」时回调一次。
   * opts.title / opts.recommend（推荐色数组，比如课表里白字可读的一组）
   */
  function openColorPicker(initial, onPick, opts) {
    opts = opts || {};
    // 只允许存在一个取色浮层：重复打开时先把旧的收掉
    // （否则 document.querySelector('.cp-*') 会命中旧实例，取色行为看起来"没反应"）
    activeColorPickerClose = null;
    var olds = document.querySelectorAll('.cp-root');
    for (var oi = 0; oi < olds.length; oi++) {
      if (olds[oi].parentNode) { olds[oi].parentNode.removeChild(olds[oi]); }
    }
    var hex = /^#[0-9a-fA-F]{6}$/.test(String(initial || '')) ? String(initial) : '#5B8DEF';
    var rgb = hexToRgb(hex);
    var hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);

    var body = el('<div class="cp"></div>');
    var sv = el('<div class="cp-sv"><span class="cp-dot"></span></div>');
    var hue = el('<div class="cp-hue"><span class="cp-hthumb"></span></div>');
    var row = el('<div class="cp-hexrow"><span class="cp-preview"></span>'
      + '<input class="input cp-hex" maxlength="7" spellcheck="false" value="' + hex.toUpperCase() + '"></div>');
    body.appendChild(sv);
    body.appendChild(hue);
    body.appendChild(row);

    var recent = recentColors();
    if (recent.length) {
      body.appendChild(el('<div class="cp-label">最近用过</div>'));
      var rbox = el('<div class="cp-chips"></div>');
      for (var i = 0; i < recent.length; i++) {
        (function (h) {
          var b = el('<button class="cp-chip" type="button" style="background:' + AR.Util.cssColor(h) + '" title="' + AR.Util.cssColor(h) + '"></button>');
          b.addEventListener('click', function () { setHex(h, true); });
          rbox.appendChild(b);
        })(recent[i]);
      }
      body.appendChild(rbox);
    }

    var rec = opts.recommend || ['#2F6FD0', '#2B7FB8', '#1E8FA6', '#2F8F63', '#4C8B3A', '#C08A2E',
      '#B4762B', '#C0504A', '#B04A73', '#9A4FA8', '#6B7A93', '#5A6072'];
    body.appendChild(el('<div class="cp-label">推荐（深色底白字清晰）</div>'));
    var pbox = el('<div class="cp-chips"></div>');
    for (var p = 0; p < rec.length; p++) {
      (function (h) {
        var b = el('<button class="cp-chip" type="button" style="background:' + AR.Util.cssColor(h) + '" title="' + AR.Util.cssColor(h) + '"></button>');
        b.addEventListener('click', function () { setHex(h, true); });
        pbox.appendChild(b);
      })(rec[p]);
    }
    body.appendChild(pbox);

    var dot = sv.querySelector('.cp-dot');
    var hthumb = hue.querySelector('.cp-hthumb');
    var preview = row.querySelector('.cp-preview');
    var hexInput = row.querySelector('.cp-hex');

    function paint() {
      var base = hsvToRgb(hsv.h, 1, 1);
      sv.style.background = 'linear-gradient(to top, #000, rgba(0,0,0,0)),'
        + 'linear-gradient(to right, #fff, ' + rgbToHex(base.r, base.g, base.b) + ')';
      hue.style.background = 'linear-gradient(to right, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)';
      dot.style.left = (hsv.s * 100) + '%';
      dot.style.top = ((1 - hsv.v) * 100) + '%';
      hthumb.style.left = (hsv.h / 360 * 100) + '%';
      var c = hsvToRgb(hsv.h, hsv.s, hsv.v);
      var cur = rgbToHex(c.r, c.g, c.b);
      preview.style.background = cur;
      if (document.activeElement !== hexInput) { hexInput.value = cur.toUpperCase(); }
    }

    function setHex(h, keepHue) {
      if (!/^#[0-9a-fA-F]{6}$/.test(h)) { return; }
      var c = hexToRgb(h);
      var v = rgbToHsv(c.r, c.g, c.b);
      if (keepHue && v.s === 0) { v.h = hsv.h; }     // 灰阶时保留原来的色相，拖起来更顺手
      hsv = v;
      paint();
    }

    function drag(host, onMove) {
      var active = false;
      function apply(ev) {
        var r = host.getBoundingClientRect();
        var x = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
        var y = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
        onMove(x, y);
        paint();
      }
      host.addEventListener('pointerdown', function (ev) {
        active = true;
        try { host.setPointerCapture(ev.pointerId); } catch (e) { }
        apply(ev);
        ev.preventDefault();
      });
      host.addEventListener('pointermove', function (ev) { if (active) { apply(ev); } });
      host.addEventListener('pointerup', function () { active = false; });
      host.addEventListener('pointercancel', function () { active = false; });
    }

    drag(sv, function (x, y) { hsv.s = x; hsv.v = 1 - y; });
    drag(hue, function (x) { hsv.h = x * 360; });
    hexInput.addEventListener('input', function () {
      var v = hexInput.value.trim();
      if (/^#?[0-9a-fA-F]{6}$/.test(v)) { setHex(v.charAt(0) === '#' ? v : '#' + v, false); }
    });
    paint();

    /**
     * 独立浮层（不是复用主弹窗）。
     * 主弹窗（课程编辑器）是"同一张卡片原地换内容"，如果取色器也用它，
     * 选完颜色编辑器就被顶掉了 —— 点几次颜色就得重新打开编辑器。
     * 这里自己在 body 上挂一层，盖在编辑器上面，关掉后编辑器还在原处。
     */
    var prevFocus = document.activeElement || null;
    var root = el('<div class="cp-root"></div>');
    var scrim = el('<div class="modal-scrim"></div>');
    var card = el('<div class="modal-card cp-card" role="dialog" aria-modal="true" tabindex="-1"></div>');
    var head = el('<div class="modal-head"><div><h3 class="modal-title">' + U.escapeHtml(opts.title || '选择颜色')
      + '</h3></div>'
      + '<button class="modal-close" type="button" aria-label="关闭">✕</button></div>');
    var bodyWrap = el('<div class="modal-body"></div>');
    bodyWrap.appendChild(body);
    var actions = el('<div class="modal-actions"></div>');
    var cancelBtn = el('<button class="btn" type="button">取消</button>');
    var useBtn = el('<button class="btn primary" type="button">用这个颜色</button>');
    actions.appendChild(cancelBtn);
    actions.appendChild(useBtn);
    card.appendChild(head);
    card.appendChild(bodyWrap);
    card.appendChild(actions);
    root.appendChild(scrim);
    root.appendChild(card);
    document.body.appendChild(root);
    var stopChrome = setupModalChrome(card, head, bodyWrap, actions);

    var closed = false;
    function closePicker() {
      if (closed) { return; }
      closed = true;
      if (activeColorPickerClose === closePicker) { activeColorPickerClose = null; }
      root.classList.remove('open');
      popIn(card, 'out');
      setTimeout(function () {
        if (stopChrome) { try { stopChrome(); } catch (e) { } }
        if (root.parentNode) { root.parentNode.removeChild(root); }
        restoreFocus(prevFocus);
      }, Math.round(260 / motionSpeed()));
    }
    activeColorPickerClose = closePicker;
    head.querySelector('.modal-close').addEventListener('click', closePicker);
    cancelBtn.addEventListener('click', closePicker);
    scrim.addEventListener('click', closePicker);
    card.addEventListener('click', function (ev) { ev.stopPropagation(); });
    useBtn.addEventListener('click', function () {
      var c = hsvToRgb(hsv.h, hsv.s, hsv.v);
      var out = rgbToHex(c.r, c.g, c.b);
      pushRecentColor(out);
      AR.Bridge.haptic('medium', useBtn);
      closePicker();
      if (onPick) { onPick(out); }
    });
    // 进场：和主弹窗同一套曲线（这里单独播，不动主弹窗的栈）
    popIn(card, 'in');
    try { card.focus({ preventScroll: true }); } catch (e) { }
    setTimeout(function () { if (!closed) { root.classList.add('open'); } }, 10);
  }

  /* ══════════════════════════════════════════════════════════════
     自绘下拉（替换原生 <select>）

     原生 select 在 Android 上弹的是**系统自己的窗口**：ColorOS / MIUI / 原生
     各长各的样，字体、圆角、选中样式和应用完全对不上，也不跟随"质感模糊效果"
     设置。所以这里自己画一个：
       · 毛玻璃 / 描边 / 阴影全部用 CSS 变量（和别的弹窗同一套）；
       · 进出场走 AR.Motion 的 modal 场景 —— 和位置 / 时间 / 老师 / 备注弹窗
         完全一样，开发者模式里换动画样式它们一起变；
       · 点遮罩、点 ✕、按 Esc 都能关。
     ══════════════════════════════════════════════════════════════ */

  /**
   * 打开一个选择器。
   *   opts.title / opts.sub   标题与说明
   *   opts.options            [{ v: 值, t: 显示文字, sub: 次要说明 }]
   *   opts.value              当前值（字符串比较）
   *   opts.onPick(v, o)       选中回调
   */
  function openPicker(opts) {
    opts = opts || {};
    var options = opts.options || [];
    var value = opts.value == null ? '' : String(opts.value);
    // 只允许存在一个选择浮层：重复打开时先把旧的收掉
    var olds = document.querySelectorAll('.pk-root');
    for (var oi = 0; oi < olds.length; oi++) {
      if (olds[oi].parentNode) { olds[oi].parentNode.removeChild(olds[oi]); }
    }

    var list = el('<div class="pk-list"></div>');
    for (var i = 0; i < options.length; i++) {
      (function (o) {
        var on = String(o.v) === value;
        var label = o.t == null ? String(o.v) : String(o.t);
        var b = el('<button class="pk-opt' + (on ? ' on' : '') + '" type="button">'
          + '<span class="pk-txt">' + U.escapeHtml(label)
          + (o.sub ? '<em class="pk-sub">' + U.escapeHtml(o.sub) + '</em>' : '')
          + '</span><span class="pk-tick" aria-hidden="true">✓</span></button>');
        b.addEventListener('click', function () {
          AR.Bridge.haptic('light', b);
          closePicker();
          if (opts.onPick) { opts.onPick(o.v, o); }
        });
        list.appendChild(b);
      })(options[i]);
    }

    /**
     * 独立浮层（不走 openModal 那张单例卡片）：
     * 课程编辑器本身就是主弹窗，选择器如果用同一张卡片，选完编辑器就被顶掉了
     * —— 和取色器同一个理由，见 openColorPicker 里的注释。
     */
    var prevFocus = document.activeElement || null;
    var root = el('<div class="pk-root"></div>');
    var scrim = el('<div class="modal-scrim"></div>');
    var card = el('<div class="modal-card pk-card" role="dialog" aria-modal="true" tabindex="-1"></div>');
    var head = el('<div class="modal-head"><div><h3 class="modal-title">'
      + U.escapeHtml(opts.title || '请选择') + '</h3>'
      + (opts.sub ? '<p class="modal-sub">' + U.escapeHtml(opts.sub) + '</p>' : '')
      + '</div><button class="modal-close" type="button" aria-label="关闭">✕</button></div>');
    var wrap = el('<div class="modal-body"></div>');
    wrap.appendChild(list);
    card.appendChild(head);
    card.appendChild(wrap);
    root.appendChild(scrim);
    root.appendChild(card);
    document.body.appendChild(root);
    var stopChrome = setupModalChrome(card, head, wrap, null);

    var closed = false;
    var outMs = 0;
    function onKey(ev) {
      if (ev.key === 'Escape' || ev.keyCode === 27) {
        if (ev.stopPropagation) { ev.stopPropagation(); }
        closePicker();
      }
    }
    function closePicker() {
      if (closed) { return; }
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      root.classList.remove('open');
      popIn(card, 'out');
      var m = AR.Motion ? AR.Motion.dir('modal', 'out') : null;
      outMs = Math.round((((m && m.dur) || 240) / motionSpeed()) + 40);
      setTimeout(function () {
        if (stopChrome) { try { stopChrome(); } catch (e) { } }
        if (root.parentNode) { root.parentNode.removeChild(root); }
        restoreFocus(prevFocus);
      }, outMs);
    }
    head.querySelector('.modal-close').addEventListener('click', closePicker);
    scrim.addEventListener('click', closePicker);
    card.addEventListener('click', function (ev) { ev.stopPropagation(); });
    document.addEventListener('keydown', onKey, true);

    /**
     * 进场：和主弹窗同一套动画（popIn 读的就是 AR.Motion 的 modal 场景），
     * 遮罩单独淡入 —— 主弹窗那边也是这么分工的。
     */
    popIn(card, 'in');
    try { card.focus({ preventScroll: true }); } catch (e) { }
    setTimeout(function () { if (!closed) { root.classList.add('open'); } }, 10);

    // 当前项滚进视野（只滚列表自己，不动背后那层页面）
    var cur = list.querySelector('.pk-opt.on');
    if (cur) {
      try {
        var lr = wrap.getBoundingClientRect();
        var cr = cur.getBoundingClientRect();
        if (cr.top < lr.top || cr.bottom > lr.bottom) {
          wrap.scrollTop += (cr.top - lr.top) - (lr.height - cr.height) / 2;
        }
      } catch (e) { /* 忽略：拿不到 rect 就不滚动 */ }
    }
    return { close: closePicker };
  }

  /**
   * 把"当前值 → 显示文字"画到触发器上。
   * 找不到匹配项时才用占位文字（空值也可能有对应项，比如"自动识别"）。
   */
  function paintPickerTrigger(b) {
    if (!b || !b.__opts) { return b; }
    var text = '';
    for (var i = 0; i < b.__opts.length; i++) {
      if (String(b.__opts[i].v) === String(b.value)) {
        text = b.__opts[i].t == null ? String(b.__opts[i].v) : String(b.__opts[i].t);
        break;
      }
    }
    b.classList[text ? 'remove' : 'add']('is-empty');
    b.innerHTML = '<span class="pick-txt">' + U.escapeHtml(text || b.__placeholder || '请选择')
      + '</span><span class="pick-arrow" aria-hidden="true">▾</span>';
    if (b.__syncWeeks) { b.__syncWeeks(); }
    return b;
  }

  /**
   * 写值 + 派发一次 change。
   * 触发器是 <button>，但 .value 和原生 <select> 一样能读能写，
   * 所以"监听 change、读 el.value"的老代码一行都不用改。
   */
  function setPickerValue(b, v, silent) {
    if (!b) { return; }
    b.value = (v == null ? '' : String(v));
    paintPickerTrigger(b);
    if (silent) { return; }
    try {
      b.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (e) {
      try {
        var ev = document.createEvent('HTMLEvents');
        ev.initEvent('change', true, false);
        b.dispatchEvent(ev);
      } catch (e2) { /* 派发不了就算了，值已经写进去了 */ }
    }
  }

  /** 换一批选项（手动添加页 / 冲突修正里的星期、节次都是动态填的） */
  function setPickerOptions(b, options, keepValue) {
    if (!b) { return; }
    b.__opts = (options || []).slice();
    if (!keepValue) {
      var hit = false;
      for (var i = 0; i < b.__opts.length; i++) {
        if (String(b.__opts[i].v) === String(b.value)) { hit = true; break; }
      }
      if (!hit && b.__opts.length) { b.value = String(b.__opts[0].v); }
    }
    paintPickerTrigger(b);
  }

  /**
   * 生成一个"看起来像输入框、点开是自绘选择器"的下拉触发器。
   *   cfg: { id, value, options, title, sub, placeholder, always, onPick }
   * onPick(v, o, el) 在每次选择后触发；always=true 时连"选了同一项"也触发。
   */
  function pickerTrigger(cfg) {
    cfg = cfg || {};
    var b = el('<button class="input pick-trigger" type="button"></button>');
    if (cfg.id) { b.id = cfg.id; }
    if (cfg.cls) { b.className += ' ' + cfg.cls; }
    b.__opts = (cfg.options || []).slice();
    b.__placeholder = cfg.placeholder || '请选择';
    b.__syncWeeks = cfg.syncWeeks || null;
    b.value = cfg.value == null ? '' : String(cfg.value);
    paintPickerTrigger(b);
    b.addEventListener('click', function () {
      openPicker({
        title: cfg.title || '', sub: cfg.sub, options: b.__opts, value: b.value,
        onPick: function (v, o) {
          if (!cfg.always && String(v) === String(b.value)) { return; }
          setPickerValue(b, v);
          if (cfg.onPick) { cfg.onPick(v, o, b); }
        }
      });
    });
    return b;
  }

  /**
   * 背景样式：纯色（默认）/ 主题色渐变。
   * 只往 body 上挂 data-bg，样式全交给 app.css ——
   * 这样切主题色 / 深浅色时不用重跑（渐变用的是 --bg-grad-* / --accent-* 变量）。
   */
  function applyBgStyle() {
    if (typeof document === 'undefined' || !document.body) { return; }
    var v = appearanceCfg().bgStyle === 'gradient' ? 'gradient' : 'plain';
    document.body.setAttribute('data-bg', v);
  }

  /** 字号缩放（设置 → 外观）：small = 0.92 / normal = 1 / large = 1.1 */
  function fontScaleNum() {
    var v = appearanceCfg().fontScale;
    if (v === 'small') { return 0.92; }
    if (v === 'large' || v === 'xl') { return 1.1; }
    return 1;
  }

  function applyFontScale() {
    if (typeof document === 'undefined' || !document.documentElement) { return; }
    var base = fontScaleNum();
    document.documentElement.style.setProperty('--fs-scale', String(base));
    var zones = ['zoneWeek', 'zoneToday', 'zoneNext'];
    for (var i = 0; i < zones.length; i++) {
      var z = $(zones[i]);
      if (!z) { continue; }
      if (z.classList.contains('expanded')) {
        z.style.setProperty('--fs-scale', String(+(base * 1.06).toFixed(3)));
      } else {
        z.style.removeProperty('--fs-scale');
      }
    }
  }

  /**
   * 作业逾期强调（v0.5.2）：both（默认）/ solid（红底白字）/ glow（左光条提示）/ bold（加粗）。
   * 同样只挂一个 body 属性，具体样式在 app.css 里一条一条写清楚。
   */
  function applyOdStyle() {
    if (typeof document === 'undefined' || !document.body) { return; }
    var v = appearanceCfg().overdueStyle;
    if (v !== 'solid' && v !== 'glow' && v !== 'bold') { document.body.removeAttribute('data-od'); return; }
    document.body.setAttribute('data-od', v);
  }

  /** 热力图大小（设置 → 外观）：sm = 12px 方格靠左；lg = 铺满宽度、格子 24px */
  function applyHeatSize() {
    if (typeof document === 'undefined' || !document.body) { return; }
    var v = appearanceCfg().heatSize;
    if (v === 'lg') { document.body.setAttribute('data-heat', 'lg'); return; }
    document.body.removeAttribute('data-heat');
  }

  function applyGlass() {
    if (typeof document === 'undefined' || !document.body) { return; }
    var lvl = appearanceCfg().glassLevel || 'medium';
    var degraded = AR.Bridge && AR.Bridge.sdkInt && AR.Bridge.sdkInt() > 0 && AR.Bridge.sdkInt() < 31;
    var perf = (AR.Motion && AR.Motion.perfLevel) ? AR.Motion.perfLevel() : 'full';
    document.body.setAttribute('data-degraded', degraded && lvl !== 'off' ? 'on' : 'off');
    document.body.setAttribute('data-glass', perf !== 'full' ? 'off' : lvl);
    if (AR.Bridge && AR.Bridge.setBackdrop) {
      AR.Bridge.setBackdrop(lvl !== 'off' && perf === 'full');
    }
  }

  /**
   * 流畅模式：body 上挂 data-perf="lite|min"（关闭档移除属性）。
   * CSS 见 app.css 末尾「流畅模式」一节；质感模糊 / 光斑 / 光晕一起降。
   * 切换后立刻重挂，并顺手把当前正在补间的主题令牌收掉，避免残留行内样式。
   */
  function applyPerf() {
    if (typeof document === 'undefined' || !document.body) { return; }
    liveState();
    var perf = (AR.Motion && AR.Motion.perfLevel) ? AR.Motion.perfLevel() : 'full';
    if (perf === 'full') { document.body.removeAttribute('data-perf'); }
    else { document.body.setAttribute('data-perf', perf); }
    stopThemeTween();
    stopThemeInk();
    applyGlass();
    applyAccentInline();
  }

  function applyMotion() {
    if (typeof document === 'undefined' || !document.body) { return; }
    var ap = appearanceCfg();
    var speed = Number(ap.animationSpeed) || 1;
    var root = document.documentElement;
    var rm = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
    document.body.removeAttribute('data-motion');
    if (rm) { document.body.setAttribute('data-reduce-motion', 'on'); }
    else { document.body.removeAttribute('data-reduce-motion'); }
    if (ap.tabPillStyle === 'outline') { document.body.setAttribute('data-tab-pill', 'outline'); }
    else { document.body.removeAttribute('data-tab-pill'); }
    if (ap.railPillAnim === true) { document.body.setAttribute('data-rail-pill', 'on'); }
    else { document.body.removeAttribute('data-rail-pill'); }
    if (ap.railPillAnim !== true || document.querySelector('.nav-btn.active')) {
      syncTabPill(false, false);
    }
    if (!root || !root.style) { return; }
    // 规格书里的时长令牌全是 calc(... * var(--motion-scale))，所以「动画速度」必须改
    // --motion-scale 才会真的生效；之前只改了旧的 --dur-* 变量，等于没生效。
    root.style.setProperty('--motion-scale', String(Math.round((1 / speed) * 1000) / 1000));
    root.style.setProperty('--dur-instant', Math.round(120 / speed) + 'ms');
    root.style.setProperty('--dur-quick', Math.round(180 / speed) + 'ms');
    root.style.setProperty('--dur-standard', Math.round(240 / speed) + 'ms');
    root.style.setProperty('--dur-focus', Math.round(300 / speed) + 'ms');
  }

  /* ══════════════════════════════════════════════════════════════
     年度 / 月度报告（v0.5.3）

     入口：长按卡底的三个按钮（作业统计… / 数据分析 / 日程总览）520ms。
     三个入口各看各的域（hw / todo / agenda），口径都在 AR.Store.reportStats
     里算好，这里只管排版；复用 .tk-* 的视觉与 AR.Motion 的进场。
     ══════════════════════════════════════════════════════════════ */

  var YR = { domain: 'hw', mode: 'year', year: 0, month: 0, sel: '', fit: false };
  var YR_FIT_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
  var YR_EXP_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>';
  var YR_META = {
    hw: { name: '作业', unit: '条' },
    todo: { name: '任务', unit: '次' },
    agenda: { name: '日程', unit: '项' }
  };

  function yrPct(a, b) { return b ? Math.round(a / b * 100) : 0; }

  function yrKpi(label, value, unit, barPct, sub, subCls) {
    return '<div class="tk-yr-kpi"><div class="tk-yr-kl">' + U.escapeHtml(label) + '</div>'
      + '<div class="tk-yr-kv">' + value + (unit ? '<i>' + U.escapeHtml(unit) + '</i>' : '') + '</div>'
      + (barPct != null ? '<div class="tk-yr-kbar"><i style="width:' + Math.max(0, Math.min(100, barPct)) + '%"></i></div>' : '')
      + (sub ? '<div class="tk-yr-ks' + (subCls ? ' ' + subCls : '') + '">' + sub + '</div>' : '')
      + '</div>';
  }

  /** 热力图分档：按整段最大值分四档（和 12 周贡献图同一套观感） */
  function yrLevel(v, mx) {
    if (!v) { return ''; }
    var t = v / (mx || 1);
    return t <= 0.25 ? ' l1' : (t <= 0.55 ? ' l2' : ' l3');
  }

  /**
   * 一段热力图（季度块 / 单月）：从周一铺到周日，范围外的日子留白。
   * byDay: { 'YYYY-MM-DD': n }
   */
  function yrGridHTML(byDay, firstK, lastK, mx, todayK) {
    var first = U.parseDateKey(firstK), last = U.parseDateKey(lastK);
    if (!first || !last) { return ''; }
    var start = U.mondayOf(first);
    var cols = Math.max(1, Math.ceil((Math.round((U.parseDateKey(lastK) - U.parseDateKey(U.dateKey(start))) / 86400000) + 1) / 7));
    var grid = '', mh = '', lastM = -1;
    for (var c = 0; c < cols; c++) {
      var cells = '';
      for (var r = 0; r < 7; r++) {
        var day = U.addDays(start, c * 7 + r);
        var k = U.dateKey(day);
        var inRange = k >= firstK && k <= lastK;
        var future = k > todayK;
        var v = byDay[k] || 0;
        cells += '<i class="tk-yr-cell' + (inRange && !future ? yrLevel(v, mx) : ' future')
          + (k === todayK ? ' today' : '') + (YR.sel === k ? ' sel' : '') + '"'
          + (inRange && !future ? (' data-yr-cell="' + k + '" data-ctip="' + U.escapeHtml(k + '|' + v + ' ' + YR_META[YR.domain].unit) + '"') : '') + '></i>';
      }
      var colDay = U.addDays(start, c * 7);
      var m = colDay.getMonth();
      /* 只在「这一列确实落在范围内」且月份变了的时候打标签，否则会把前一个月的 3 月也写出来 */
      var colInRange = U.dateKey(colDay) >= firstK && U.dateKey(colDay) <= lastK;
      mh += '<span>' + (m !== lastM && colInRange ? ((m + 1) + ' 月') : '') + '</span>';
      lastM = m;
      grid += '<div class="tk-yr-hcol">' + cells + '</div>';
    }
    return '<div class="tk-yr-hg' + (YR.fit ? ' is-fit' : '') + '">'
      + '<div class="tk-yr-hdays"><i>一</i><i>二</i><i>三</i><i>四</i><i>五</i><i>六</i><i>日</i></div>'
      + '<div class="tk-yr-hscroll"><div class="tk-yr-hmain">'
      + '<div class="tk-yr-hmonths">' + mh + '</div>'
      + '<div class="tk-yr-hgrid">' + grid + '</div></div></div></div>';
  }

  /** 折线：0–100 的比率 / 任意值都行，外部先归一 */
  function yrLineHTML(vals, tail, labels) {
    if (!vals || !vals.length) { return ''; }
    var W = 300, H = 66, pad = 6, mx = 1, i;
    for (i = 0; i < vals.length; i++) { if (vals[i] > mx) { mx = vals[i]; } }
    var pts = [], ser = [];
    for (i = 0; i < vals.length; i++) {
      var x = pad + (vals.length > 1 ? i * ((W - pad * 2) / (vals.length - 1)) : 0);
      var y = H - pad - (vals[i] / mx) * (H - pad * 2);
      pts.push(x.toFixed(1) + ',' + y.toFixed(1));
      var lbl = (labels && labels[i]) ? (labels[i] + ' 月') : ('第 ' + (i + 1) + ' 项');
      ser.push(lbl + ':' + vals[i] + ':' + vals[i] + (YR.domain === 'hw' ? '%' : (' ' + YR_META[YR.domain].unit)));
    }
    return '<div class="tk-yr-chart" data-cseries="' + U.escapeHtml(ser.join('|'))
      + '" data-cmax="' + mx + '" data-cpad="' + pad + '" data-cw="' + W + '" data-ch="' + H + '">'
      + '<svg class="tk-yr-line" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">'
      + '<polygon class="area" points="' + pts.join(' ') + ' ' + (W - pad) + ',' + (H - pad) + ' ' + pad + ',' + (H - pad) + '"/>'
      + '<polyline class="stroke" points="' + pts.join(' ') + '"/></svg>'
      + '<div class="tk-yr-axis"><span>起点</span><span>' + U.escapeHtml(tail || '') + '</span><span>现在</span></div></div>';
  }

  function yrMonthBarVal(m0, domain) {
    if (!m0) { return 0; }
    if (domain === 'hw') { return m0.d || 0; }
    if (domain === 'todo') { return m0.count || 0; }
    return (m0.cls || 0) + (m0.ev || 0) + (m0.d || 0);
  }

  function yrExpandMonths(firstYm, lastYm) {
    var a = String(firstYm || '').split('-');
    var b = String(lastYm || '').split('-');
    if (a.length < 2 || b.length < 2) { return []; }
    var y = Number(a[0]), m = Number(a[1]);
    var ey = Number(b[0]), em = Number(b[1]);
    if (!isFinite(y) || !isFinite(m) || !isFinite(ey) || !isFinite(em)) { return []; }
    var out = [], guard = 0;
    while ((y < ey || (y === ey && m <= em)) && guard < 36) {
      out.push(y + '-' + (m < 10 ? '0' + m : String(m)));
      m++;
      if (m > 12) { m = 1; y++; }
      guard++;
    }
    return out;
  }

  function yrChunkTitle(firstYm, lastYm) {
    var f = String(firstYm || '').split('-');
    var l = String(lastYm || '').split('-');
    var fy = Number(f[0]), fm = Number(f[1]);
    var ly = Number(l[0]), lm = Number(l[1]);
    if (firstYm === lastYm) { return fy + ' 年 ' + fm + ' 月'; }
    if (fy === ly) { return fy + ' 年 ' + fm + '–' + lm + ' 月'; }
    return fy + ' 年 ' + fm + ' 月–' + ly + ' 年 ' + lm + ' 月';
  }

  function yrBarsHTML(vals, labels, unit, keys) {
    if (!vals || !vals.length) { return '<p class="tk-muted">还没有可展示的月份。</p>'; }
    var mx = 1, i, h = '';
    var curYmKey = YR.year + '-' + (YR.month + 1 < 10 ? '0' + (YR.month + 1) : String(YR.month + 1));
    for (i = 0; i < vals.length; i++) { if (vals[i] > mx) { mx = vals[i]; } }
    for (i = 0; i < vals.length; i++) {
      var ymKey = (keys && keys[i]) ? String(keys[i]) : '';
      var isOn = ymKey && ymKey === curYmKey && YR.mode === 'month';
      h += '<button class="tk-yr-m' + (isOn ? ' on' : '') + '" type="button"'
        + ' data-yr-ymkey="' + U.escapeHtml(ymKey) + '" data-ctip="' + U.escapeHtml((ymKey || (labels[i] + ' 月')) + '|' + vals[i] + ' ' + unit)
        + '" title="' + U.escapeHtml((ymKey || labels[i]) + ' · ' + vals[i] + ' ' + unit) + '">'
        + '<span class="tk-yr-mb" style="height:' + Math.max(3, Math.round(vals[i] / mx * 46)) + 'px"></span>'
        + '<span class="tk-yr-ml">' + U.escapeHtml(labels[i]) + '</span></button>';
    }
    return '<div class="tk-yr-months">' + h + '</div>';
  }

  function yrRowsHTML(list, unit) {
    var h = '';
    for (var i = 0; i < list.length && i < 8; i++) {
      var r = list[i];
      h += '<div class="tk-yr-lrow"><span class="tk-yr-lnm">' + U.escapeHtml(r.n) + '</span>'
        + '<span class="tk-yr-ltrack"><i style="width:' + Math.max(0, Math.min(100, r.p)) + '%"></i></span>'
        + '<span class="tk-yr-lval">' + r.v + '</span></div>';
    }
    return h ? ('<div class="tk-yr-list">' + h + '</div>') : '<p class="tk-muted">还没有记录。</p>';
  }

  function yrDetailText(byDay, unit) {
    if (!YR.sel) { return '点一个格子看那天。'; }
    var d = U.parseDateKey(YR.sel);
    if (!d) { return '点一个格子看那天。'; }
    return '<b>' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 · '
      + U.WEEKDAY_NAMES[U.weekdayOf(d)] + '</b> · ' + (byDay[YR.sel] || 0) + ' ' + unit;
  }

  function yrRange() {
    var today = new Date();
    var toK = U.dateKey(today);
    var first = AR.Store.reportFirstDay ? AR.Store.reportFirstDay(YR.domain) : '';
    var fromK = U.dateKey(U.addDays(today, -364));
    if (first && first > fromK && first <= toK) { fromK = first; }
    return { fromK: fromK, toK: toK, today: today };
  }

  function yrMonthRange(year, month) {
    var first = new Date(year, month, 1);
    var last = new Date(year, month + 1, 0);
    var today = new Date();
    var fromK = U.dateKey(first);
    var toK = U.dateKey(last > today ? today : last);
    if (toK < fromK) { toK = fromK; }
    return { fromK: fromK, toK: toK };
  }

  function yrPrevMonthStats() {
    var y = YR.month === 0 ? YR.year - 1 : YR.year;
    var m = YR.month === 0 ? 11 : YR.month - 1;
    var r = yrMonthRange(y, m);
    return AR.Store.reportStats(YR.domain, { from: r.fromK, to: r.toK });
  }

  function yrKPIs(R, prevR) {
    var D = YR_META[YR.domain], active = Object.keys(R.byDay).length;
    if (YR.domain === 'hw') {
      var rate = yrPct(R.hw.assignedDone, R.hw.assigned);
      var ontime = yrPct(R.hw.ok, R.hw.total);
      if (YR.mode === 'year') {
        return '<div class="tk-yr-kpis">'
          + yrKpi('累计完成', R.hw.done, '条', null, R.days + ' 天')
          + yrKpi('活跃天', active, '天', null, '占 ' + yrPct(active, R.days) + '%')
          + yrKpi('最长连续', R.streak.best, '天', null, '当前 ' + R.streak.cur + ' 天')
          + yrKpi('布置完成率', rate + '%', '', rate, R.hw.assignedDone + ' / ' + R.hw.assigned + ' 条布置')
          + yrKpi('按时完成率', ontime + '%', '', ontime, '按 ' + R.hw.total + ' 条有截止日')
          + yrKpi('逾期未完成', R.hw.overdue, '条', null, R.hw.overdue ? '需要清账' : '没有逾期', R.hw.overdue ? 'dn' : '')
          + '</div>';
      }
      var avg = R.hw.spendN ? (Math.round(R.hw.spendSum / R.hw.spendN * 10) / 10) : 0;
      var delta = R.hw.done - (prevR ? prevR.hw.done : 0);
      return '<div class="tk-yr-kpis">'
        + yrKpi('本月完成', R.hw.done, '条', null, (YR.month + 1) + ' 月')
        + yrKpi('活跃天', active, '天', null, '共 ' + R.days + ' 天')
        + yrKpi('布置完成率', rate + '%', '', rate, R.hw.assignedDone + ' / ' + R.hw.assigned + ' 条')
        + yrKpi('按时完成率', ontime + '%', '', ontime, '按 ' + R.hw.total + ' 条')
        + yrKpi('平均用时', avg, '天', null, '布置 → 勾掉')
        + yrKpi('比上月', (delta >= 0 ? '+' : '−') + Math.abs(delta), '条', null,
          '上月 ' + (prevR ? prevR.hw.done : 0) + ' 条', delta < 0 ? 'dn' : '')
        + '</div>';
    }
    if (YR.domain === 'todo') {
      var trate = yrPct(R.todo.count, R.todo.req);
      if (YR.mode === 'year') {
        return '<div class="tk-yr-kpis">'
          + yrKpi('打卡次数', R.todo.count, '次', null, R.days + ' 天')
          + yrKpi('活跃天', active, '天', null, '占 ' + yrPct(active, R.days) + '%')
          + yrKpi('最长连续', R.streak.best, '天', null, '当前 ' + R.streak.cur + ' 天')
          + yrKpi('计划达成率', trate + '%', '', Math.min(100, trate), R.todo.count + ' / ' + R.todo.req + ' 计划条目')
          + yrKpi('平均每天', (Math.round(R.todo.count / R.days * 10) / 10), '次', null, '按自然日算')
          + yrKpi('参与任务', R.todo.activeTasks, '项', null, '共 ' + R.byTask.length + ' 项')
          + '</div>';
      }
      var tdelta = R.todo.count - (prevR ? prevR.todo.count : 0);
      return '<div class="tk-yr-kpis">'
        + yrKpi('本月打卡', R.todo.count, '次', null, (YR.month + 1) + ' 月')
        + yrKpi('活跃天', active, '天', null, '共 ' + R.days + ' 天')
        + yrKpi('计划达成率', trate + '%', '', Math.min(100, trate), R.todo.count + ' / ' + R.todo.req + ' 计划条目')
        + yrKpi('平均每天', (Math.round(R.todo.count / R.days * 10) / 10), '次', null, '按自然日算')
        + yrKpi('达标天数', R.todo.okDays, '天', null, '完成 ≥ 计划')
        + yrKpi('比上月', (tdelta >= 0 ? '+' : '−') + Math.abs(tdelta), '次', null,
          '上月 ' + (prevR ? prevR.todo.count : 0) + ' 次', tdelta < 0 ? 'dn' : '')
        + '</div>';
    }
    return '<div class="tk-yr-kpis">'
      + yrKpi('累计活动', R.agenda.count, '项', null, R.days + ' 天')
      + yrKpi('有活动', R.agenda.activeDays, '天', null, '占 ' + yrPct(R.agenda.activeDays, R.days) + '%')
      + yrKpi('最长连续', R.streak.best, '天', null, '当前 ' + R.streak.cur + ' 天')
      + yrKpi('上课', R.agenda.cls, '节', null, '按课表展开')
      + yrKpi('日程事件', R.agenda.ev, '个', null, '手动添加的')
      + yrKpi('平均每天', (Math.round(R.agenda.count / R.days * 10) / 10), '项', null, '')
      + '</div>';
  }

  function yrYearBody() {
    var R = yrRange();
    var S = AR.Store.reportStats(YR.domain, { from: R.fromK, to: R.toK });
    YR._byDay = S.byDay || {};
    var mx = 1, k;
    for (k in S.byDay) { if (S.byDay[k] > mx) { mx = S.byDay[k]; } }
    var rawMonths = (S.monthOrder || []).slice().sort();
    var h = yrKPIs(S, null);
    if (!rawMonths.length) {
      h += '<div class="tk-shead">全年热力图 · 一格 = 一天</div>';
      h += '<p class="tk-muted">还没有记录，记一笔就会出现在这里。</p>';
    } else {
      var expanded = yrExpandMonths(rawMonths[0], rawMonths[rawMonths.length - 1]);
      var months = expanded.length ? expanded : rawMonths;
      var lastMParts = months[months.length - 1].split('-');
      var allFirstK = months[0] + '-01';
      var lastDayOfAll = new Date(Number(lastMParts[0]), Number(lastMParts[1]), 0).getDate();
      var allLastK = months[months.length - 1] + '-' + (lastDayOfAll < 10 ? '0' + lastDayOfAll : String(lastDayOfAll));
      if (allLastK > R.toK) { allLastK = R.toK; }
      h += '<div class="tk-yr-hhead">'
        + '<div class="tk-shead" style="margin:0">全年热力图 · 一格 = 一天</div>'
        + '<button type="button" class="tk-yr-fitbtn' + (YR.fit ? ' on' : '') + '" data-yr-fit="1" aria-label="'
        + (YR.fit ? '恢复舒适尺寸横滑' : '全景缩略') + '" title="' + (YR.fit ? '恢复舒适尺寸横滑' : '全景缩略') + '">'
        + (YR.fit ? YR_EXP_SVG : YR_FIT_SVG) + '</button></div>';
      h += '<div class="tk-yr-single" data-yr-hm="1">' + yrGridHTML(S.byDay, allFirstK, allLastK, mx, R.toK) + '</div>';
      /* 紧贴热力图下方显示选中日期读数，点格子时就地更新、无需滚动到底部也不闪烁重绘 */
      h += '<div class="tk-yr-detail">' + yrDetailText(S.byDay, YR_META[YR.domain].unit) + '</div>';
      /* 走势：作业看每月布置完成率，任务看每月打卡次数，日程看每月活动数 */
      var vals = [], barVals = [], labels = [], i;
      for (i = 0; i < months.length; i++) {
        var m0 = S.months[months[i]] || null;
        labels.push(String(Number(months[i].slice(5, 7))));
        vals.push(YR.domain === 'hw' ? (m0 ? yrPct(m0.ad, m0.a) : 0) : yrMonthBarVal(m0, YR.domain));
        barVals.push(yrMonthBarVal(m0, YR.domain));
      }
      if (YR.domain === 'hw') {
        h += '<div class="tk-shead">每月布置完成率</div>' + yrLineHTML(vals, '按布置条数算', months);
      }
      h += '<div class="tk-shead">' + (YR.domain === 'hw' ? '每月完成条数' : (YR.domain === 'todo' ? '每月打卡次数' : '每月活动数')) + '</div>'
        + yrBarsHTML(barVals, labels, YR_META[YR.domain].unit, months);
    }
    if (YR.domain === 'todo' && S.byTask.length) {
      var rows = S.byTask.slice(0, 8).map(function (t) {
        return { n: t.name, v: t.count + ' / ' + t.req, p: t.rate };
      });
      h += '<div class="tk-shead">按任务 · 次数 / 计划</div>' + yrRowsHTML(rows, '次');
    }
    if (YR.domain === 'hw') {
      var ins = '';
      ins += '<div class="tk-ins"><span class="tk-ic">!</span><p>最长 <b>' + S.gap.max + ' 天</b>没动作业'
        + (S.gap.from ? ('（' + hwShortDate(S.gap.from) + ' → ' + hwShortDate(S.gap.to) + '）') : '') + '。</p></div>';
      ins += '<div class="tk-ins"><span class="tk-ic">☆</span><p>当前连续 <b>' + S.streak.cur + ' 天</b>，'
        + '最长连续 <b>' + S.streak.best + ' 天</b>。</p></div>';
      h += ins;
    }
    h += '<p class="tk-muted">范围：' + R.fromK + ' → ' + R.toK + '（从第一笔记录算起）。</p>';
    return h;
  }

  function yrMonthBody() {
    var r = yrMonthRange(YR.year, YR.month);
    var S = AR.Store.reportStats(YR.domain, { from: r.fromK, to: r.toK });
    YR._byDay = S.byDay || {};
    var prev = yrPrevMonthStats();
    var mx = 1, k;
    for (k in S.byDay) { if (S.byDay[k] > mx) { mx = S.byDay[k]; } }
    var nowD = new Date();
    var atCurMonth = (YR.year > nowD.getFullYear()) || (YR.year === nowD.getFullYear() && YR.month >= nowD.getMonth());
    var h = '<div class="tk-yr-monthnav">'
      + '<button class="chip-btn" type="button" data-yr-ym="-1" aria-label="上个月">‹</button>'
      + '<span class="tk-yr-mlabel">' + YR.year + ' 年 ' + (YR.month + 1) + ' 月</span>'
      + '<button class="chip-btn" type="button" data-yr-ym="1" aria-label="下个月"'
      + (atCurMonth ? ' disabled' : '') + '>›</button></div>';
    h += yrKPIs(S, prev);
    h += '<div class="tk-shead">当月热力图 · 点格子看那天</div>'
      + yrGridHTML(S.byDay, r.fromK, r.toK, mx, U.dateKey(nowD));
    h += '<div class="tk-yr-detail">' + yrDetailText(S.byDay, YR_META[YR.domain].unit) + '</div>';
    if (YR.domain === 'hw' && S.byCourse.length) {
      var rows = S.byCourse.map(function (c) { return { n: c.name, v: c.d + ' / ' + c.a, p: c.rate }; });
      h += '<div class="tk-shead">本月按课程 · 完成 / 布置</div>' + yrRowsHTML(rows, '条');
    }
    if (YR.domain === 'todo' && S.byTask.length) {
      var rows2 = S.byTask.map(function (t) { return { n: t.name, v: t.count + ' / ' + t.req, p: t.rate }; });
      h += '<div class="tk-shead">本月按任务 · 次数 / 计划</div>' + yrRowsHTML(rows2, '次');
    }
    return h;
  }

  /** 长按 520ms 打开报告；长按触发后吞掉那次 click */
  function bindTapHold(node, onTap, onHold, ms) {
    if (!node || !node.addEventListener) { return; }
    var timer = null, sx = 0, sy = 0, fired = false, pid = null;
    function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }
    node.addEventListener('pointerdown', function (ev) {
      if (ev.button != null && ev.button !== 0) { return; }
      fired = false;
      sx = ev.clientX; sy = ev.clientY;
      try { if (node.setPointerCapture) { node.setPointerCapture(ev.pointerId); pid = ev.pointerId; } } catch (e) { }
      clearTimer();
      timer = setTimeout(function () {
        timer = null;
        fired = true;
        AR.Bridge.haptic('medium', node);
        try { onHold(); } catch (e) { }
      }, ms || 520);
    });
    node.addEventListener('pointermove', function (ev) {
      if (Math.abs(ev.clientX - sx) > 8 || Math.abs(ev.clientY - sy) > 8) { clearTimer(); }
    });
    node.addEventListener('pointerup', function () {
      clearTimer();
      try { if (pid != null && node.releasePointerCapture) { node.releasePointerCapture(pid); } } catch (e) { }
      pid = null;
    });
    node.addEventListener('pointercancel', function () { clearTimer(); });
    node.addEventListener('click', function (ev) {
      if (fired) { fired = false; if (ev.preventDefault) { ev.preventDefault(); } ev.stopPropagation(); return; }
      try { onTap(); } catch (e) { }
    });
  }

  function openYearReport(domain) {
    YR.domain = domain || 'hw';
    YR.mode = 'year';
    var now = new Date();
    YR.year = now.getFullYear();
    YR.month = now.getMonth();
    YR.sel = '';
    var body = el('<div class="tk-yr"></div>');
    var segWrap = el('<div class="tk-yr-seg"><div class="segmented" id="yrSeg"></div></div>');
    var seg = segWrap.firstChild;
    body.appendChild(segWrap);
    var pageBox = el('<div class="tk-statpage" id="yrPage"></div>');
    body.appendChild(pageBox);
    var PAGES = [{ k: 'year', t: '年度' }, { k: 'month', t: '月度' }];
    for (var i = 0; i < PAGES.length; i++) {
      (function (pg) {
        var b = el('<button class="seg' + (YR.mode === pg.k ? ' active' : '') + '" type="button" data-yr-page="' + pg.k + '">' + pg.t + '</button>');
        b.addEventListener('click', function () {
          if (YR.mode === pg.k) { return; }
          YR.mode = pg.k;
          YR.sel = '';
          var all = seg.querySelectorAll('.seg');
          for (var q = 0; q < all.length; q++) { all[q].classList.toggle('active', all[q] === b); }
          syncSegPill(seg, true);
          AR.Bridge.haptic('light', b);
          var mb = body.parentNode;
          if (mb && mb.scrollTop) { mb.scrollTop = 0; }
          paint();
        });
        seg.appendChild(b);
      })(PAGES[i]);
    }
    function paint() {
      pageBox.innerHTML = YR.mode === 'year' ? yrYearBody() : yrMonthBody();
      playContentIn(pageBox);
      bindChartScrub(pageBox);
      var head = $('modalCard') && $('modalCard').querySelector('.modal-title');
      if (head) { head.textContent = YR_META[YR.domain].name + (YR.mode === 'year' ? '年度报告' : '月度报告'); }
      var cells = pageBox.querySelectorAll('[data-yr-cell]');
      for (var c = 0; c < cells.length; c++) {
        (function (cell) {
          cell.addEventListener('click', function () {
            var dk = cell.getAttribute('data-yr-cell');
            YR.sel = (YR.sel === dk) ? '' : dk;
            AR.Bridge.haptic('light', cell);
            for (var ci = 0; ci < cells.length; ci++) {
              cells[ci].classList.toggle('sel', !!YR.sel && cells[ci].getAttribute('data-yr-cell') === YR.sel);
            }
            var det = pageBox.querySelector('.tk-yr-detail');
            if (det) { det.innerHTML = yrDetailText(YR._byDay || {}, YR_META[YR.domain].unit); }
          });
        })(cells[c]);
      }
      var bars = pageBox.querySelectorAll('[data-yr-ymkey]');
      for (var m = 0; m < bars.length; m++) {
        (function (bar) {
          bar.addEventListener('click', function () {
            var ymKey = bar.getAttribute('data-yr-ymkey') || '';
            var mm = /^(\d{4})-(\d{2})$/.exec(ymKey);
            if (!mm) { return; }
            YR.mode = 'month';
            YR.year = Number(mm[1]);
            YR.month = Math.max(0, Math.min(11, Number(mm[2]) - 1));
            YR.sel = '';
            var all = seg.querySelectorAll('.seg');
            for (var q = 0; q < all.length; q++) { all[q].classList.toggle('active', all[q].getAttribute('data-yr-page') === 'month'); }
            syncSegPill(seg, true);
            paint();
          });
        })(bars[m]);
      }
      var nav = pageBox.querySelectorAll('[data-yr-ym]');
      for (var n = 0; n < nav.length; n++) {
        (function (btn) {
          btn.addEventListener('click', function () {
            if (btn.disabled) { return; }
            var d = Number(btn.getAttribute('data-yr-ym'));
            var ny = YR.year, nm = YR.month + d;
            if (nm < 0) { nm = 11; ny--; }
            if (nm > 11) { nm = 0; ny++; }
            var nowM = new Date();
            if (ny > nowM.getFullYear() || (ny === nowM.getFullYear() && nm > nowM.getMonth())) { return; }
            YR.year = ny;
            YR.month = nm;
            YR.sel = '';
            AR.Bridge.haptic('light', btn);
            paint();
          });
        })(nav[n]);
      }

      /* 全年单条热力图：全景缩略动画切换 + 横滑边缘渐隐 + 默认滚到今天 + 鼠标拖拽 */
      var hmWrap = pageBox.querySelector('.tk-yr-hg');
      var hScroll = pageBox.querySelector('.tk-yr-hscroll');
      var hMain = pageBox.querySelector('.tk-yr-hmain');
      var fitBtn = pageBox.querySelector('[data-yr-fit]');
      function syncHmEdges() {
        if (!hmWrap || !hScroll) { return; }
        var over = hScroll.scrollWidth > hScroll.clientWidth + 2;
        hmWrap.classList.toggle('can-l', !YR.fit && over && hScroll.scrollLeft > 4);
        hmWrap.classList.toggle('can-r', !YR.fit && over && (hScroll.scrollLeft + hScroll.clientWidth < hScroll.scrollWidth - 4));
      }
      function applyHmFit(animate) {
        if (!hmWrap || !hScroll || !hMain) { return; }
        var rm = !!(AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion());
        var dur = (animate && !rm) ? 'transform .32s cubic-bezier(.22,.61,.36,1), height .32s cubic-bezier(.22,.61,.36,1)' : 'none';
        hMain.style.transition = dur;
        hMain.style.transformOrigin = 'left top';
        if (YR.fit) {
          hScroll.scrollLeft = 0;
          var avail = Math.max(120, hScroll.clientWidth);
          var natW = Math.max(avail, hMain.scrollWidth || avail);
          var natH = hMain.offsetHeight || 104;
          var sc = Math.min(1, avail / natW);
          hMain.style.transform = 'scale(' + sc.toFixed(4) + ')';
          hScroll.style.height = Math.ceil(natH * sc) + 'px';
          hmWrap.classList.add('is-fit');
        } else {
          hMain.style.transform = 'scale(1)';
          hScroll.style.height = '';
          hmWrap.classList.remove('is-fit');
          if (animate) {
            setTimeout(function () {
              if (!YR.fit && hScroll) { hScroll.scrollLeft = hScroll.scrollWidth; syncHmEdges(); }
            }, rm ? 0 : 120);
          } else {
            hScroll.scrollLeft = hScroll.scrollWidth;
          }
        }
        syncHmEdges();
      }
      if (hScroll) {
        hScroll.addEventListener('scroll', syncHmEdges, { passive: true });
        /* 桌面端按住拖拽横滑 */
        var drg = false, drgX = 0, drgSL = 0;
        hScroll.addEventListener('pointerdown', function (e) {
          if (YR.fit || e.pointerType === 'touch' || (e.button != null && e.button !== 0)) { return; }
          drg = true; drgX = e.clientX; drgSL = hScroll.scrollLeft;
        });
        hScroll.addEventListener('pointermove', function (e) {
          if (!drg) { return; }
          hScroll.scrollLeft = drgSL - (e.clientX - drgX);
        });
        var stopDrg = function () { drg = false; };
        hScroll.addEventListener('pointerup', stopDrg);
        hScroll.addEventListener('pointercancel', stopDrg);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(function () { applyHmFit(false); });
        } else { applyHmFit(false); }
      }
      if (fitBtn) {
        fitBtn.addEventListener('click', function () {
          YR.fit = !YR.fit;
          fitBtn.classList.toggle('on', YR.fit);
          fitBtn.innerHTML = YR.fit ? YR_EXP_SVG : YR_FIT_SVG;
          var lb = YR.fit ? '恢复舒适尺寸横滑' : '全景缩略';
          fitBtn.setAttribute('aria-label', lb);
          fitBtn.setAttribute('title', lb);
          AR.Bridge.haptic('light', fitBtn);
          applyHmFit(true);
        });
      }
      void head;
    }
    paint();
    openModal({ title: YR_META[YR.domain].name + '年度报告', sub: '', body: body, fixed: true, wide: true });
    var yrCards = document.querySelectorAll('.modal-card');
    if (yrCards.length) { yrCards[yrCards.length - 1].classList.add('modal-yr'); }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { try { syncSegPill(seg, false); } catch (e) { } });
    }
  }

  /** ══════════ 统一图表悬停 / 移动端长按滑动读数引擎 ══════════ */
  var chartScrubEls = null;
  function ensureChartScrubEls() {
    if (chartScrubEls && chartScrubEls.tip && chartScrubEls.tip.isConnected) { return chartScrubEls; }
    var tip = $('arChartTip') || el('<div class="chart-tip" id="arChartTip" hidden></div>');
    var guide = $('arChartGuide') || el('<i class="chart-guide" id="arChartGuide" hidden></i>');
    var dot = $('arChartDot') || el('<i class="chart-dot" id="arChartDot" hidden></i>');
    if (!tip.isConnected) { document.body.appendChild(tip); }
    if (!guide.isConnected) { document.body.appendChild(guide); }
    if (!dot.isConnected) { document.body.appendChild(dot); }
    chartScrubEls = { tip: tip, guide: guide, dot: dot, hotEl: null, lastKey: '', hideT: null };
    return chartScrubEls;
  }

  function hideChartScrub() {
    if (!chartScrubEls) { return; }
    if (chartScrubEls.hideT) { clearTimeout(chartScrubEls.hideT); chartScrubEls.hideT = null; }
    if (chartScrubEls.hotEl && chartScrubEls.hotEl.classList) { chartScrubEls.hotEl.classList.remove('is-hot'); }
    chartScrubEls.hotEl = null;
    chartScrubEls.lastKey = '';
    chartScrubEls.tip.hidden = true;
    chartScrubEls.guide.hidden = true;
    chartScrubEls.dot.hidden = true;
  }

  function placeChartTip(anchorX, anchorY, raw, hapticKey) {
    var els = ensureChartScrubEls();
    if (els.hideT) { clearTimeout(els.hideT); els.hideT = null; }
    var parts = String(raw || '').split('|');
    if (parts.length >= 2) {
      els.tip.innerHTML = '<b>' + U.escapeHtml(parts[0]) + '</b> · ' + U.escapeHtml(parts.slice(1).join(' | '));
    } else {
      els.tip.textContent = raw;
    }
    els.tip.hidden = false;
    var vw = window.innerWidth || document.documentElement.clientWidth || 360;
    var tw = els.tip.offsetWidth || 120;
    var th = els.tip.offsetHeight || 28;
    var lx = Math.max(8, Math.min(vw - tw - 8, Math.round(anchorX - tw / 2)));
    var ty = Math.round(anchorY - th - 10);
    if (ty < 8) { ty = Math.round(anchorY + 14); }
    els.tip.style.left = lx + 'px';
    els.tip.style.top = ty + 'px';
    if (hapticKey && els.lastKey !== hapticKey) {
      els.lastKey = hapticKey;
      AR.Bridge.haptic('light', false);
    }
  }

  function showLineScrubAt(chartEl, clientX, hapticTick) {
    var raw = chartEl.getAttribute('data-cseries');
    var svg = chartEl.querySelector('svg');
    if (!raw || !svg) { return false; }
    var items = raw.split('|');
    if (!items.length) { return false; }
    var sr = svg.getBoundingClientRect();
    if (!(sr.width > 4) || !(sr.height > 4)) { return false; }
    var W = Number(chartEl.getAttribute('data-cw')) || 500;
    var H = Number(chartEl.getAttribute('data-ch')) || 100;
    var pad = Number(chartEl.getAttribute('data-cpad')) || 6;
    var mx = Number(chartEl.getAttribute('data-cmax')) || 1;
    var padPxL = (pad / W) * sr.width;
    var spanPxW = Math.max(1, ((W - pad * 2) / W) * sr.width);
    var rel = Math.max(0, Math.min(1, (clientX - (sr.left + padPxL)) / spanPxW));
    var idx = items.length > 1 ? Math.round(rel * (items.length - 1)) : 0;
    var seg = items[idx] ? items[idx].split(':') : ['—', '0', '—'];
    var lbl = seg[0] || '';
    var val = Number(seg[1]) || 0;
    var disp = seg.slice(2).join(':') || String(val);
    var sx = sr.left + padPxL + (items.length > 1 ? (idx / (items.length - 1)) * spanPxW : 0);
    var yView = H - pad - (val / Math.max(1, mx)) * (H - pad * 2);
    var sy = sr.top + (yView / H) * sr.height;

    var els = ensureChartScrubEls();
    if (els.hotEl && els.hotEl.classList) { els.hotEl.classList.remove('is-hot'); els.hotEl = null; }
    els.guide.hidden = false;
    els.guide.style.left = Math.round(sx) + 'px';
    els.guide.style.top = Math.round(sr.top) + 'px';
    els.guide.style.height = Math.round(sr.height) + 'px';

    els.dot.hidden = false;
    els.dot.style.left = Math.round(sx) + 'px';
    els.dot.style.top = Math.round(sy) + 'px';

    placeChartTip(sx, Math.min(sy, sr.top + 8), lbl + '|' + disp, hapticTick ? ('line:' + idx) : '');
    return true;
  }

  function showTileScrubEl(elTile, hapticTick) {
    var els = ensureChartScrubEls();
    var tipTxt = elTile.getAttribute('data-ctip');
    if (!tipTxt) { return false; }
    if (els.hotEl && els.hotEl !== elTile && els.hotEl.classList) { els.hotEl.classList.remove('is-hot'); }
    els.hotEl = elTile;
    if (elTile.classList) { elTile.classList.add('is-hot'); }
    els.guide.hidden = true;
    els.dot.hidden = true;
    var r = elTile.getBoundingClientRect();
    placeChartTip(r.left + r.width / 2, r.top, tipTxt, hapticTick ? tipTxt : '');
    return true;
  }

  /** 为容器内的柱状图、折线图、热力图、存储占比条绑定桌面悬停 + 手机长按滑动读数 */
  function bindChartScrub(rootEl) {
    if (!rootEl || rootEl.__cScrubBound) { return; }
    rootEl.__cScrubBound = 1;
    var touchScrub = false, lpTimer = null, sx = 0, sy = 0, activeLine = null;

    function clearLp() { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } }
    function hitAt(x, y, withHaptic) {
      var target = document.elementFromPoint(x, y);
      if (!target || !target.closest) { hideChartScrub(); return; }
      var lineHost = target.closest('[data-cseries]');
      if (lineHost && rootEl.contains(lineHost) && target.closest('svg')) {
        showLineScrubAt(lineHost, x, withHaptic);
        return;
      }
      var tile = target.closest('[data-ctip]');
      if (tile && rootEl.contains(tile)) {
        showTileScrubEl(tile, withHaptic);
        return;
      }
      if (lineHost && rootEl.contains(lineHost)) {
        showLineScrubAt(lineHost, x, withHaptic);
        return;
      }
      hideChartScrub();
    }

    rootEl.addEventListener('pointermove', function (ev) {
      if (touchScrub || ev.pointerType === 'touch') { return; }
      var t = ev.target && ev.target.closest ? ev.target : null;
      if (!t) { hideChartScrub(); return; }
      var lineHost = t.closest('[data-cseries]');
      if (lineHost && t.closest('svg')) {
        showLineScrubAt(lineHost, ev.clientX, false);
        return;
      }
      var tile = t.closest('[data-ctip]');
      if (tile) {
        showTileScrubEl(tile, false);
        return;
      }
      hideChartScrub();
    });

    rootEl.addEventListener('pointerleave', function (ev) {
      if (ev.pointerType !== 'touch') { hideChartScrub(); }
    });

    rootEl.addEventListener('pointerdown', function (ev) {
      if (ev.pointerType !== 'touch') { return; }
      clearLp();
      touchScrub = false;
      sx = ev.clientX; sy = ev.clientY;
      var lineHost = ev.target && ev.target.closest ? ev.target.closest('[data-cseries]') : null;
      var tile = ev.target && ev.target.closest ? ev.target.closest('[data-ctip]') : null;
      if (!lineHost && !tile) { return; }
      activeLine = lineHost;
      lpTimer = setTimeout(function () {
        lpTimer = null;
        touchScrub = true;
        if (activeLine) { showLineScrubAt(activeLine, sx, true); }
        else { hitAt(sx, sy, true); }
      }, 200);
    }, { passive: true });

    rootEl.addEventListener('touchmove', function (ev) {
      if (!lpTimer && !touchScrub) { return; }
      var t = ev.touches && ev.touches[0];
      if (!t) { return; }
      if (!touchScrub) {
        if (Math.hypot(t.clientX - sx, t.clientY - sy) > 10) { clearLp(); }
        return;
      }
      if (ev.cancelable) { ev.preventDefault(); }
      hitAt(t.clientX, t.clientY, true);
    }, { passive: false });

    function endTouch() {
      clearLp();
      if (!touchScrub) { return; }
      touchScrub = false;
      activeLine = null;
      var els = ensureChartScrubEls();
      els.hideT = setTimeout(hideChartScrub, 900);
    }
    rootEl.addEventListener('pointerup', endTouch);
    rootEl.addEventListener('pointercancel', endTouch);
  }

  /** 查找当前最顶层可滚动容器（支持电脑端 ↑ / ↓ / PageUp / PageDown 平滑滚动） */
  function findTopScrollContainer(whOpen) {
    var canScroll = function (node) {
      return !!(node && node.clientHeight > 0 && node.scrollHeight > node.clientHeight + 2);
    };
    if (whOpen) {
      var screens = document.querySelectorAll('#whRoot .screen:not([hidden])');
      for (var wi = screens.length - 1; wi >= 0; wi--) {
        var ws = screens[wi].querySelector('.scroll, .body');
        if (canScroll(ws)) { return ws; }
      }
      return null;
    }
    if (modalStack.length > 0) {
      var mBodies = document.querySelectorAll('.modal-card .modal-body');
      for (var mi = mBodies.length - 1; mi >= 0; mi--) {
        if (canScroll(mBodies[mi])) { return mBodies[mi]; }
      }
      return null;
    }
    var viewEl = $('view-' + currentView);
    if (!viewEl || viewEl.hidden) { return null; }
    var hov = viewEl.querySelector('.zone-body.scroll:hover, .set-body:hover, .week-grid-wrap:hover, .custom-scroll:hover');
    if (canScroll(hov)) { return hov; }
    if (currentView === 'today' && Layout.expanded && ZONE_IDS[Layout.expanded]) {
      var expBody = $(ZONE_IDS[Layout.expanded]) ? $(ZONE_IDS[Layout.expanded]).querySelector('.zone-body.scroll') : null;
      if (canScroll(expBody)) { return expBody; }
    }
    var candidates = viewEl.querySelectorAll('.set-body, #settingsBody, .week-grid-wrap, .view-body, .scroll, .zone-body.scroll');
    for (var ci = 0; ci < candidates.length; ci++) {
      if (canScroll(candidates[ci])) { return candidates[ci]; }
    }
    return canScroll(viewEl) ? viewEl : null;
  }

  /** ══════════ 电脑端 ⌘/Ctrl+K 全局命令面板 ══════════ */
  var cmdState = { sel: 0, items: [] };
  function cmdAllItems() {
    var list = [
      { id: 'v-today', title: '切换到今日视图', sub: '查看今日课表、日程、作业与任务', kbd: '1', kw: 'today jr', act: function () { show('today'); } },
      { id: 'v-week', title: '切换到周表视图', sub: '按周或按月浏览课程', kbd: '2', kw: 'week zb', act: function () { show('week'); } },
      { id: 'v-third', title: customTabCfg().enabled ? '切换到模块页' : '切换到导入页', sub: customTabCfg().enabled ? '自定义工作台模块' : '导入课表与文本', kbd: '3', kw: 'import custom dr mk', act: function () { show(customTabCfg().enabled ? 'custom' : 'import'); } },
      { id: 'v-set', title: '打开设置', sub: '外观、数据、通知与小组件', kbd: '4 / ⌘,', kw: 'settings sz', act: function () { show('settings'); } },
      { id: 'n-ev', title: '新建日程', sub: '添加考试、讲座、活动或其他安排', kbd: '', kw: 'event rc', act: function () { openEventForm(null); } },
      { id: 'n-hw', title: '新建作业', sub: '添加课程作业与截止日期', kbd: '', kw: 'homework zy', act: function () { openHomeworkEdit(null); } },
      { id: 'n-tk', title: '新建任务', sub: '设置每日/每周打卡计划与 DDL', kbd: '', kw: 'task rw', act: function () { openTaskEdit(null); } },
      { id: 's-hw', title: '查看作业统计', sub: '完成率、趋势、按课程分布', kbd: '', kw: 'hw stats zytj', act: function () { openHomeworkStats('overview'); } },
      { id: 's-tk', title: '查看任务数据分析', sub: '连续天数、12 周热力图与洞察', kbd: '', kw: 'task stats rwsj', act: function () { openTaskStats(); } },
      { id: 's-yr', title: '查看年度 / 月度报告', sub: '本学期与全年投入统计', kbd: '', kw: 'year report ndbg', act: function () { openYearReport('hw'); } },
      { id: 't-wh', title: '打开 Whisper 手记', sub: '私密日记、回顾热力图与加密同步', kbd: '', kw: 'whisper rj sj', act: function () { if (AR.Whisper && AR.Whisper.open) { AR.Whisper.open(); } } },
      { id: 't-tm', title: '管理日程类型', sub: '编辑内置类型颜色/名称或新建类型', kbd: '', kw: 'type rcg', act: function () { openTypeManage(); } },
      { id: 't-theme', title: '切换浅色 / 深色主题', sub: '即时切换当前界面配色主题', kbd: '', kw: 'theme dark light zt', act: function () {
        var curDark = document.body.getAttribute('data-theme') === 'dark';
        S.settings.appearance.theme = curDark ? 'light' : 'dark';
        AR.Store.save(true);
        themeSwitch(!curDark, 'click');
      } },
      { id: 't-exp', title: Layout.expanded ? '恢复三栏布局' : '展开今日聚焦', sub: '快速切换今日页专注视图', kbd: 'Q / W / E', kw: 'focus expand zk', act: function () {
        if (currentView !== 'today') { show('today'); }
        setExpanded(Layout.expanded ? null : 'today');
      } },
      { id: 'p-data', title: '设置 → 数据与同步（存储明细）', sub: '查看各模块占用体积、清理缓存与云同步', kbd: '', kw: 'data sync storage cc', act: function () {
        var prev = currentView;
        if (AR.Panels && AR.Panels.openSettingsFromExternal && prev && prev !== 'settings') {
          var lb = prev === 'today' ? '今日' : (prev === 'week' ? '周表' : (prev === 'custom' ? '我的' : (prev === 'import' ? '导入' : '上一页')));
          AR.Panels.openSettingsFromExternal({ cat: 'syncdata' }, { type: 'view', view: prev, label: lb });
        } else { show('settings'); if (AR.Panels && AR.Panels.openSettingsCat) { AR.Panels.openSettingsCat('syncdata'); } }
      } },
      { id: 'p-app', title: '设置 → 外观与动效', sub: '调整毛玻璃、震动与动画风格', kbd: '', kw: 'appearance anim haptic wg', act: function () {
        var prev = currentView;
        if (AR.Panels && AR.Panels.openSettingsFromExternal && prev && prev !== 'settings') {
          var lb = prev === 'today' ? '今日' : (prev === 'week' ? '周表' : (prev === 'custom' ? '我的' : (prev === 'import' ? '导入' : '上一页')));
          AR.Panels.openSettingsFromExternal({ cat: 'appearance' }, { type: 'view', view: prev, label: lb });
        } else { show('settings'); if (AR.Panels && AR.Panels.openSettingsCat) { AR.Panels.openSettingsCat('appearance'); } }
      } },
      { id: 'p-not', title: '设置 → 提醒与通知', sub: '配置课前/日程/作业智能简报提醒', kbd: '', kw: 'notif tx', act: function () {
        var prev = currentView;
        if (AR.Panels && AR.Panels.openSettingsFromExternal && prev && prev !== 'settings') {
          var lb = prev === 'today' ? '今日' : (prev === 'week' ? '周表' : (prev === 'custom' ? '我的' : (prev === 'import' ? '导入' : '上一页')));
          AR.Panels.openSettingsFromExternal({ cat: 'notify' }, { type: 'view', view: prev, label: lb });
        } else { show('settings'); if (AR.Panels && AR.Panels.openSettingsCat) { AR.Panels.openSettingsCat('notify'); } }
      } }
    ];
    var cs = AR.Store.courseList ? AR.Store.courseList() : [];
    for (var i = 0; i < cs.length; i++) {
      (function (c) {
        var tNames = (Array.isArray(c.teacherIds) ? c.teacherIds : []).map(function (tid) {
          var t = AR.Store.teacherById ? AR.Store.teacherById(tid) : null;
          return t ? t.name : '';
        }).filter(Boolean).join('、');
        list.push({
          id: 'c-' + c.id,
          title: '课程：' + (c.name || ''),
          sub: (tNames ? tNames + ' · ' : '') + '打开课程管理 / 单次调整与备注',
          kbd: '',
          kw: 'course ' + (c.name || '') + ' ' + tNames,
          act: function () {
            if (AR.Panels && AR.Panels.openCourseManageModal) {
              AR.Panels.openCourseManageModal(c, c.semesterId);
            } else {
              var blks = AR.Store.blocksOfCourse ? AR.Store.blocksOfCourse(c.id) : [];
              if (blks.length && AR.Store.currentSemester) {
                var semNow = AR.Store.currentSemester();
                var dObj = semNow && semNow.startDate ? U.parseDateKey(semNow.startDate) : new Date();
                var items = dObj ? AR.Schedule.dayItems(dObj, semNow) : [];
                for (var k = 0; k < items.length; k++) {
                  if (items[k].courseId === c.id) { openCourseModal(items[k], { readOnly: true }); return; }
                }
              }
              toast(c.name || '课程');
            }
          }
        });
      })(cs[i]);
    }
    return list;
  }

  function ensureCmdMask() {
    var mask = $('cmdMask');
    if (mask) { return mask; }
    mask = el('<div class="cmd-mask" id="cmdMask" hidden>'
      + '<div class="cmd-card" role="dialog" aria-label="快速命令">'
      + '<input class="cmd-in" id="cmdIn" type="text" placeholder="搜索页面、课程或快捷操作… (Esc 关闭)" autocomplete="off">'
      + '<div class="cmd-list" id="cmdList"></div>'
      + '</div></div>');
    document.body.appendChild(mask);
    mask.addEventListener('click', function (ev) {
      if (ev.target === mask) { closeCmdPalette(); }
    });
    var inp = $('cmdIn');
    if (inp) {
      inp.addEventListener('input', function () {
        cmdState.sel = 0;
        renderCmdList(inp.value);
      });
    }
    return mask;
  }

  function renderCmdList(query) {
    var listEl = $('cmdList');
    if (!listEl) { return; }
    var q = String(query || '').trim().toLowerCase();
    var all = cmdAllItems();
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var it = all[i];
      if (!q || (it.title + ' ' + it.sub + ' ' + it.kw).toLowerCase().indexOf(q) >= 0) {
        out.push(it);
        if (out.length >= 16) { break; }
      }
    }
    cmdState.items = out;
    if (cmdState.sel >= out.length) { cmdState.sel = Math.max(0, out.length - 1); }
    listEl.innerHTML = '';
    if (!out.length) {
      listEl.innerHTML = '<div class="cmd-empty">没有找到匹配的指令</div>';
      return;
    }
    for (var j = 0; j < out.length; j++) {
      (function (item, idx) {
        var btn = el('<button class="cmd-opt' + (idx === cmdState.sel ? ' sel' : '') + '" type="button">'
          + '<span class="cmd-opt-main"><b>' + U.escapeHtml(item.title) + '</b>'
          + '<span class="cmd-opt-sub">' + U.escapeHtml(item.sub) + '</span></span>'
          + (item.kbd ? '<span class="cmd-kbd">' + U.escapeHtml(item.kbd) + '</span>' : '')
          + '</button>');
        btn.addEventListener('click', function () {
          closeCmdPalette();
          if (item.act) { item.act(); }
        });
        btn.addEventListener('pointerenter', function () {
          cmdState.sel = idx;
          var kids = listEl.querySelectorAll('.cmd-opt');
          for (var k = 0; k < kids.length; k++) { kids[k].classList.toggle('sel', k === idx); }
        });
        listEl.appendChild(btn);
      })(out[j], j);
    }
  }

  function openCmdPalette() {
    var mask = ensureCmdMask();
    mask.hidden = false;
    cmdState.sel = 0;
    var inp = $('cmdIn');
    if (inp) { inp.value = ''; }
    renderCmdList('');
    if (inp) { setTimeout(function () { try { inp.focus(); inp.select(); } catch (e) { } }, 16); }
    AR.Bridge.haptic('light', false);
  }

  function closeCmdPalette() {
    var mask = $('cmdMask');
    if (mask) { mask.hidden = true; }
  }

  function handleCmdKey(ev) {
    var k = ev.key || '';
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      ev.preventDefault();
      var n = cmdState.items.length;
      if (!n) { return true; }
      cmdState.sel = (k === 'ArrowDown') ? ((cmdState.sel + 1) % n) : ((cmdState.sel - 1 + n) % n);
      var listEl = $('cmdList');
      if (listEl) {
        var kids = listEl.querySelectorAll('.cmd-opt');
        for (var i = 0; i < kids.length; i++) {
          kids[i].classList.toggle('sel', i === cmdState.sel);
          if (i === cmdState.sel && kids[i].scrollIntoView) {
            kids[i].scrollIntoView({ block: 'nearest' });
          }
        }
      }
      return true;
    }
    if (k === 'Enter') {
      ev.preventDefault();
      var picked = cmdState.items[cmdState.sel];
      closeCmdPalette();
      if (picked && picked.act) { picked.act(); }
      return true;
    }
    return false;
  }

  function openReminderTarget(target) {
    var s = String(target || '');
    var idx = s.indexOf(':');
    var kind = idx >= 0 ? s.slice(0, idx) : 'view';
    var id = idx >= 0 ? s.slice(idx + 1) : '';
    if (kind === 'view') {
      show(id === 'custom' ? 'custom' : 'today');
      return;
    }
    if (kind === 'event' && id) {
      show('today');
      var st = liveState();
      var evs = (st && st.events) || [];
      for (var i = 0; i < evs.length; i++) {
        if (evs[i] && evs[i].id === id && !evs[i].deletedAt && !evs[i].archived) {
          setTimeout(function (evRec) { return function () { openAgendaActions(evRec); }; }(evs[i]), 80);
          return;
        }
      }
      toast('该日程已归档或不存在');
      return;
    }
    if (kind === 'task' && id) {
      show('custom');
      var tds = (AR.Store.todoList && AR.Store.todoList()) || [];
      for (var j = 0; j < tds.length; j++) {
        if (tds[j] && tds[j].id === id && !tds[j].deletedAt && !tds[j].archived) {
          setTimeout(function (tdRec) { return function () { openTaskEdit(tdRec); }; }(tds[j]), 80);
          return;
        }
      }
      toast('该任务已归档或不存在');
      return;
    }
    if (kind === 'course' && id) {
      show('today');
      try {
        var sem = AR.Store.currentSemester ? AR.Store.currentSemester() : null;
        if (AR.Schedule && AR.Schedule.dayItems) {
          var baseDay = new Date();
          for (var d = 0; d < 7; d++) {
            var qDay = (d === 0 || !U.addDays) ? baseDay : U.addDays(baseDay, d);
            var items = AR.Schedule.dayItems(qDay, sem) || [];
            for (var k = 0; k < items.length; k++) {
              var cid = items[k].courseId || (items[k].course && items[k].course.id) || '';
              if (cid === id) {
                setTimeout(function (ci) { return function () { openCourseModal(ci, { readOnly: true }); }; }(items[k]), 80);
                return;
              }
            }
          }
        }
        if (AR.Store.courseById && !AR.Store.courseById(id)) {
          toast('该课程已删除');
        }
      } catch (e) { }
      return;
    }
    if (kind === 'hw') {
      show('custom');
      if (id) {
        var hws = (AR.Store.taskList && AR.Store.taskList()) || [];
        var hwFound = false;
        for (var h = 0; h < hws.length; h++) {
          if (hws[h] && hws[h].id === id && !hws[h].deletedAt && !hws[h].done) { hwFound = true; break; }
        }
        if (!hwFound) { toast('该作业已完成或不存在'); }
      }
      return;
    }
    show('today');
  }

  AR.UI = {
    svgIcon: arSvg,
    openReminderTarget: openReminderTarget,
    init: init,
    show: show,
    toast: toast,
    renderToday: renderToday,
    renderWeek: renderWeek,
    renderSettings: function () { if (AR.Panels && AR.Panels.renderSettings) { AR.Panels.renderSettings(); } },
    bindChartScrub: bindChartScrub,
    renderImport: function () { if (AR.Panels && AR.Panels.renderImport) { AR.Panels.renderImport(); } },
    openModal: openModal,
    closeModal: closeModal,
    popIn: popIn,
    openCourseModal: openCourseModal,
    openBlockEditor: openBlockEditor,
    openLocationModal: openLocationModal,
    openTimeModal: openTimeModal,
    openTeacherModal: openTeacherModal,
    openNoteModal: openNoteModal,
    applyTheme: applyTheme,
    effectiveDark: effectiveDark,
    applyModalTuning: applyModalTuning,
    themeSwitch: themeSwitch,
    applyGlass: applyGlass,
    applyBgStyle: applyBgStyle,
    applyFontScale: applyFontScale,
    applyOdStyle: applyOdStyle,
    applyHeatSize: applyHeatSize,
    openHomeworkStats: openHomeworkStats,
    openYearReport: openYearReport,
    applyPerf: applyPerf,
    applyMotion: applyMotion,
    applyLayout: applyLayout,
    setPreset: setPreset,
    setSize: setSize,
    setExpanded: setExpanded,
    expanded: function () { return Layout.expanded; },
    syncSegPill: syncSegPill,
    syncSegments: syncSegments,
    enhanceSegmented: enhanceSegmented,
    flashButton: flashButton,
    enterRise: enterRise,          // 开发者模式的「页面入场」试放
    fadeInList: fadeInList,        // 开发者模式的「列表入场」试放
    openColorPicker: openColorPicker,
    colorPickerOpen: colorPickerOpen,
    closeColorPicker: closeColorPicker,
    openPicker: openPicker,
    pickerTrigger: pickerTrigger,
    paintPickerTrigger: paintPickerTrigger,
    setPickerValue: setPickerValue,
    setPickerOptions: setPickerOptions,
    openTaskLog: openTaskLog,
    openLongTaskEntry: openLongTaskEntry,
    openLongTaskEdit: openLongTaskEdit,
    refreshHomeworkPanels: refreshHomeworkPanels,
    refreshHomework: refreshHomework,
    CUSTOM_MODULES: CUSTOM_MODULES,
    customTabCfg: customTabCfg,
    customModCfg: customModCfg,
    setCustomModCfg: setCustomModCfg,
    customTabActive: customTabActive,
    syncCustomTabNav: syncCustomTabNav,
    copyFeedback: copyFeedback,
    renderCustom: renderCustom,
    openDayShift: openDayShift,
    applyCourseShift: applyCourseShift,
    openCourseShiftModal: openCourseShiftModal,
    openQuickAdd: openQuickAdd,
    openEventForm: openEventForm,
    afterEventChange: afterEventChange,
    openHomeworkEdit: openHomeworkEdit,
    openEventModal: openEventModal,
    openAgendaActions: openAgendaActions,
  openAgendaOverview: openAgendaOverview,
    deleteCourse: deleteCourse,
    openTypeManage: openTypeManage,
    confirmDanger: confirmDanger,
    closeModal: closeModal,
    wrapAccordion: wrapAccordion,
    animateAccordion: animateAccordion,
    toastUndo: toastUndo,
    devApply: devApply,
    devFlags: devFlags,
    devDiagnostics: devDiagnostics,
    sizeOf: sizeOf,
    itemStartPeriod: itemStartPeriod,
    itemEndPeriod: itemEndPeriod,
    saveProfiles: saveProfiles,
    defaultProfiles: function () { return U.deepCopy(DEFAULT_PROFILES); },
    breakpointKey: breakpointKey,
    layoutState: Layout,
    currentView: function () { return currentView; },
    modalOpen: function () { return modalStack.length > 0; },
    /* ── 任务（统一模型） ── */
    tkTaskCard: tkTaskCard,
    tkTaskRow: tkTaskRow,
    tkTaskLine: tkTaskLine,
    modTasks: modTasks,
  qtTodayCard: qtTodayCard, openQuickTodoEdit: openQuickTodoEdit,
    openTaskEdit: openTaskEdit,
  openTaskDetail: openTaskDetail,
    openTaskStats: openTaskStats,
    tkRuleText: tkRuleText,
    tkPlanText: tkPlanText,
    tkPeriodText: tkPeriodText, tkPeriodInfo: tkPeriodInfo,
  tkCountInput: tkCountInput,
  tkSwipeTimes: tkSwipeTimes,
    refreshTasks: function () {
      refreshHomework();
      if (AR.Panels && AR.Panels.renderTaskList) { AR.Panels.renderTaskList(); }
    }
  };
  /* ══════════════════════════════════════════════════════════════
     任务界面（统一模型）
     · 今日日程只有一张「任务」卡，囊括所有任务条目；**不分每日/长期**。
       设了计划的条目副行显示今天进度；没设的显示累计进度（旧长期任务的样子）。
       **所有条目都能划**（划一下 = 完成一次），长按任意条目 → 快速编辑。
     · 「我的 · 任务」：汇总卡 + 两行制明细 + 折叠态迷你格 + 展开贡献图（配色随主题色）。
     · 图标与今日日程其它卡统一：纯 --accent 描边的镂空清单，不做实心色块。
     ══════════════════════════════════════════════════════════════ */
  var TK_OPEN = true;          // 今日「任务」卡是否展开
  var TK_DONE_OPEN = false;    // 「已完成」默认折叠
  var TK_REC_OPEN = {};        // 哪张卡的「最近记录」打开了
  var TK_MINI_DAYS = 7;        // 折叠态迷你格：最近 7 天
  var TK_GH_WEEKS = 12;        // 展开的贡献图：多少周
  /**
   * U12：任务色也来自 colorKey（导入时可能是自定义 `#RRGGBB`，colorHex 原样返回），
   * 这里统一过一遍 AR.Util.cssColor。所有 `background:' + tkColor(t)` 的调用点因此都安全，
   * 有效颜色输出不变。
   */
  function tkColor(t) { return AR.Util.cssColor(U.colorHex(t.colorKey || '#5B8DEF')); }
  function tkDayKey(off) { return U.dateKey(U.addDays(new Date(), off || 0)); }
  function tkIcoHtml() { return '<i></i><i></i><i></i>'; }
  function tkRelDay(k) {
    if (k === tkDayKey(0)) { return '今天'; }
    if (k === tkDayKey(-1)) { return '昨天'; }
    var p = String(k).split('-');
    return Number(p[1]) + '/' + Number(p[2]);
  }
  function tkPlanText(t) {
    var c = t.cadence;
    if (!c || !c.type || c.type === 'unlimited') { return ''; }
    var n = c.times || 1;
    if (c.type === 'daily') { return '每天 ' + n + ' 次'; }
    if (c.type === 'weekly') { return '每周 ' + n + ' 次'; }
    if (c.type === 'everyN') { return '每 ' + (c.intervalDays || 1) + ' 天 ' + n + ' 次'; }
    if (c.type === 'weekdays') {
      var nm = (c.weekdays || []).map(function (w) { return U.WEEKDAY_NAMES[w].replace('周', ''); }).join('');
      return '周' + nm + ' 各 ' + n + ' 次';
    }
    return '';
  }
  /**
   * 当前周期的标签与进度 —— 有计划的条目都靠它，保证四处口径一致。
   *   daily / everyN(非那天) / weekdays → 今天 x/y 次
   *   weekly / everyN                    → 本周 x/y 次
   * 返回 null = 没设计划。
   */
  function tkPeriodInfo(t, p) {
    var c = t && t.cadence;
    if (!c || !c.type || c.type === 'unlimited') { return null; }
    p = p || AR.Store.todoProgress(t, new Date());
    if (c.type === 'weekly') { return { unit: '本周', done: p.periodDone, goal: c.times || 1 }; }
    if (c.type === 'everyN') {
      if (p.required && p.required !== Infinity && p.required > 0) {
        return { unit: '今天', done: p.today, goal: p.required };
      }
      var wg = AR.Store.todoWeekGoal ? AR.Store.todoWeekGoal(t) : (c.times || 1);
      if (!wg) { wg = c.times || 1; }
      var wd = AR.Store.todoWeekDone ? AR.Store.todoWeekDone(t) : p.today;
      return { unit: '本周', done: wd, goal: wg };
    }
    if (c.type === 'weekdays' || c.type === 'everyNDow') {
      /* 不是指定的那几天 → 今天不用做 */
      if (!p.required || p.required === Infinity) { return { unit: '今天', done: 0, goal: 0, rest: true }; }
      return { unit: '今天', done: p.today, goal: p.required };
    }
    return { unit: '今天', done: p.today, goal: c.times || 1 };
  }
  /** 周期词文案（今天 x/y 次 · 本周 x/y 次 · 今天不用做） */
  function tkPeriodText(t, p) {
    var pi = tkPeriodInfo(t, p);
    if (!pi) { return ''; }
    if (pi.rest) { return '今天不用做'; }
    return pi.unit + ' ' + pi.done + '/' + pi.goal + ' 次';
  }

  function tkRuleText(t) {
    var parts = [];
    if (t.goal) { parts.push('目标 ' + t.goal.target + (t.goal.unit || '')); }
    var p = tkPlanText(t);
    if (p) { parts.push(p); }
    return parts.length ? parts.join(' · ') : '只打卡';
  }
  function tkHasPlan(t) {
    var req = AR.Store.todoRequired(t, new Date());
    return req !== Infinity && req > 0;
  }
  /* ── 打卡 / 撤销 / 继续做 ── */
  function tkPunch(t) {
    var p = AR.Store.todoProgress ? AR.Store.todoProgress(t, new Date()) : null;
    var isWk = AR.Store.todoIsWeekly && AR.Store.todoIsWeekly(t);
    var goal = p ? p.periodGoal : 0;
    var done = p ? p.periodDone : 0;
    if (goal > 0 && done >= goal) {
      confirmDanger({
        title: (isWk ? '本周' : '今天') + '已经做够 ' + goal + ' 次了',
        sub: (t.text || '') + ' · ' + tkPlanText(t),
        text: '再记会继续累加 —— 记录与累计都会 +' + tkSwipeTimes(t) + '，已完成状态不变。',
        okLabel: '再记一次',
        onOk: function () { tkAdd(t); }
      });
      return;
    }
    tkAdd(t);
  }
  /** 一次滑动算几次（任务自己的设置，默认 1） */
  function tkSwipeTimes(t) {
    var n = Number(t && t.swipeTimes);
    return (isFinite(n) && n > 0) ? Math.round(n * 100) / 100 : 1;
  }
  function tkAdd(t) {
    var n = tkSwipeTimes(t);
    AR.Store.todoAddEntry(t.id, n, '', { src: 'swipe' });
    AR.Bridge.haptic('check', document.body);
    var p = AR.Store.todoProgress(t, new Date());
    var msg = '「' + t.text + '」+' + n;
    if (p.hasGoal) { msg += ' · 累计 ' + p.total + '/' + p.target + (t.goal.unit || ''); }
    else if (p.periodGoal > 1) { msg += '（' + p.periodUnit + ' ' + p.periodDone + '/' + p.periodGoal + '）'; }
    toast(msg);
    AR.UI.refreshTasks();
  }
  function tkUndo(t) {
    if (!AR.Store.todoUndoLast(t.id)) { toast('没有可撤销的记录'); return; }
    toast('已撤销一次：' + t.text);
    AR.UI.refreshTasks();
  }
  function tkLatestEntryOfDay(t, dayKey) {
    var best = null, bestSt = '';
    var es = (t && t.entries) || [];
    for (var i = 0; i < es.length; i++) {
      var e = es[i];
      if (!e || e.deletedAt || AR.Store.todoEntryDay(e) !== dayKey) { continue; }
      var st = String(e.at || e.updatedAt || '');
      if (!best || st >= bestSt) { best = e; bestSt = st; }
    }
    return best;
  }
  function tkUndoOn(t, dayKey) {
    var last = tkLatestEntryOfDay(t, dayKey);
    if (!last) { toast('这天没有可撤销的记录'); return; }
    if (AR.Store.todoRemoveEntry(t.id, last.id)) {
      toast('已撤销：' + tkRelDay(dayKey) + ' 的一笔');
      AR.UI.refreshTasks();
    }
  }
  function tkContinue(t) {
    AR.Store.todoContinue(t.id);
    toast('「' + t.text + '」已回到待办 —— 记录与累计都保留');
    AR.UI.refreshTasks();
  }
  /* ── 长按 → 快速编辑（统一 __lpFired 点击拦截与 __swipeReset 复位） ── */
  function tkBindLongPress(node, fn) {
    var timer = null, moved = false, sx = 0, sy = 0;
    function clear() {
      if (timer) { clearTimeout(timer); timer = null; }
      node.classList.remove('lp-wait');
    }
    function fire() {
      clear();
      var sr = node.__swipeReset ? node : (node.closest ? node.closest('[data-swipe-row]') : null);
      if (sr && sr.__swipeReset) { sr.__swipeReset(); }
      node.__lpFired = true;
      if (sr && sr !== node) { sr.__lpFired = true; }
      setTimeout(function () {
        node.__lpFired = false;
        if (sr && sr !== node) { sr.__lpFired = false; }
      }, 400);
      AR.Bridge.haptic('medium', node);
      fn();
    }
    node.addEventListener('pointerdown', function (e) {
      if (e.button) { return; }
      moved = false; sx = e.clientX; sy = e.clientY;
      node.__lpFired = false;
      clear();
      node.classList.add('lp-wait');
      timer = setTimeout(function () {
        timer = null;
        if (!moved) { fire(); }
      }, 520);
    });
    node.addEventListener('pointermove', function (e) {
      if (Math.abs(e.clientX - sx) > 8 || Math.abs(e.clientY - sy) > 8) { moved = true; clear(); }
    });
    node.addEventListener('pointerup', clear);
    node.addEventListener('pointercancel', clear);
    node.addEventListener('pointerleave', clear);
    node.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      fire();
    });
  }
  /* ── 迷你格：最近 7 天（0.4.2 那种大格：撑满宽度、写星期字 + 次数） ── */
  function tkMiniGrid(t) {
    var out = '';
    for (var i = TK_MINI_DAYS - 1; i >= 0; i--) {
      var day = U.addDays(new Date(), -i);
      var k = U.dateKey(day);
      var n = AR.Store.todoDayCount(t, k);
      var req = AR.Store.todoRequired(t, day);
      var cls = 'tk-cell';
      if (req !== Infinity && req === 0 && n === 0) { cls += ' off'; }
      else if (req !== Infinity && req > 0 && n >= req) { cls += ' full'; }
      else if (n > 0) { cls += ' part'; }
      out += '<i class="' + cls + '" title="' + k + '">'
        + U.WEEKDAY_NAMES[U.weekdayOf(day)].replace('周', '')
        + (n ? '<b>' + n + '</b>' : '') + '</i>';
    }
    return '<div class="tk-cells">' + out + '</div>';
  }
  /**
   * v0.5.1：分位阈值（纯下标法，不引库）。
   * 位置 = floor((n-1) * p)：n=1 恒取第 0 个，n=4、p=0.5 时取第 2 个（下标 1）。
   * arr 必须已从小到大排好序。
   */
  function tkPctl(arr, p) {
    if (!arr || !arr.length) { return 0; }
    var i = Math.floor((arr.length - 1) * p);
    if (!(i >= 0)) { i = 0; }                       // 防 NaN
    if (i > arr.length - 1) { i = arr.length - 1; }
    return arr[i];
  }
  /** 全局贡献图（v0.5.3）：最近 12 周「所有任务合计」的每日打卡次数 */
  function tkGhAllHTML() {
    var today = new Date();
    var todayK = U.dateKey(today);
    var mon = U.addDays(U.mondayOf(today), -11 * 7);
    var monK = U.dateKey(mon);
    var sums = {}, vals = [], i, j;
    var todos = (AR.Store.todoList ? AR.Store.todoList() : []).filter(function (x) { return x && !x.archived; });
    for (i = 0; i < todos.length; i++) {
      var ents = AR.Store.todoLiveEntries ? AR.Store.todoLiveEntries(todos[i]) : (todos[i].entries || []);
      for (j = 0; j < ents.length; j++) {
        var k = AR.Store.todoEntryDay ? AR.Store.todoEntryDay(ents[j]) : '';
        if (!k || k < monK || k > todayK) { continue; }
        sums[k] = (sums[k] || 0) + 1;
      }
    }
    Object.keys(sums).forEach(function (k2) { if (sums[k2] > 0) { vals.push(sums[k2]); } });
    vals.sort(function (a, b) { return a - b; });
    var p25 = tkPctl(vals, .25), p50 = tkPctl(vals, .5), p75 = tkPctl(vals, .75);
    var cols = '', months = '', lastM = '', w, wd;
    for (w = 0; w < 12; w++) {
      var cells = '';
      for (wd = 0; wd < 7; wd++) {
        var dk = U.dateKey(U.addDays(mon, w * 7 + wd));
        var v = sums[dk] || 0;
        var lv = 0;
        if (v > 0) { lv = v <= p25 ? 1 : (v <= p50 ? 2 : (v <= p75 ? 3 : 4)); }
        cells += '<i class="tk-gh-cell' + (lv ? ' l' + lv : '') + (dk > todayK ? ' future' : '')
          + (dk === todayK ? ' today' : '') + '"'
          + (dk <= todayK ? (' data-ctip="' + U.escapeHtml(dk + '|' + v + ' 次') + '"') : '')
          + ' title="' + dk + ' · ' + v + ' 次"></i>';
      }
      var mk = (function (dd) { var p = U.dateKey(dd).split('-'); return Number(p[1]) + '月'; })(U.addDays(mon, w * 7));
      if (w === 0 || mk !== lastM) { months += '<span>' + mk + '</span>'; lastM = mk; }
      else { months += '<span></span>'; }
      cols += '<div class="tk-gh-col">' + cells + '</div>';
    }
    return '<div class="tk-gh"><div class="tk-gh-days">'
      + '<i>一</i><i>二</i><i>三</i><i>四</i><i>五</i><i>六</i><i>日</i></div>'
      + '<div class="tk-gh-main"><div class="tk-gh-months">' + months + '</div>'
      + '<div class="tk-gh-grid">' + cols + '</div></div></div>'
      + '<div class="tk-gh-legend"><span>少</span>'
      + '<i class="tk-gh-cell"></i><i class="tk-gh-cell l1"></i><i class="tk-gh-cell l2"></i>'
      + '<i class="tk-gh-cell l3"></i><i class="tk-gh-cell l4"></i><span>多</span></div>';
  }

  /* ── 贡献图：12 周 × 7 天，配色随主题色 ── */
  function tkGhGrid(t) {
    var mon = U.addDays(U.mondayOf(new Date()), -(TK_GH_WEEKS - 1) * 7);
    var cols = '', months = '', lastM = '';
    var unit = (t.goal && t.goal.unit) || '';
    var goal = (t.goal && Number(t.goal.target)) || 0;
    /**
     * v0.5.1：格子按**量**上色（todoDaySum），不再按次数 —— 记 1 次 50 页和
     * 记 4 次 1 页不该看起来一样。
     * 无目标的任务没有"达标"这回事，于是先扫这 12 周里所有**非零日**的量，
     * 排序后取 p25/p50/p75 当四档的分界。
     */
    var vals = [];
    var w0, wd0, d0, k0, s0;
    for (w0 = 0; w0 < TK_GH_WEEKS; w0++) {
      for (wd0 = 0; wd0 < 7; wd0++) {
        d0 = U.addDays(mon, w0 * 7 + wd0);
        k0 = U.dateKey(d0);
        s0 = AR.Store.todoDaySum(t, k0);
        if (isFinite(s0) && s0 > 0) { vals.push(s0); }
      }
    }
    vals.sort(function (a, b) { return a - b; });
    var p25 = tkPctl(vals, 0.25), p50 = tkPctl(vals, 0.5), p75 = tkPctl(vals, 0.75);
    for (var w = 0; w < TK_GH_WEEKS; w++) {
      var cells = '';
      for (var wd = 0; wd < 7; wd++) {
        var day = U.addDays(mon, w * 7 + wd);
        var k = U.dateKey(day);
        var sum = AR.Store.todoDaySum(t, k);        // 量：当天未删除记录的 amount 之和（可能为负 = 打卡回退）
        var cnt = AR.Store.todoDayCount(t, k);      // 次数：只进 tooltip
        var req = AR.Store.todoRequired(t, day);
        var lv = 0;
        if (sum > 0) {
          if (goal > 0 && isFinite(req) && req > 0) {
            /* 有目标：按今天的完成比例分四档，夹到 1..4（sum 再大也不越界） */
            lv = Math.max(1, Math.min(4, Math.ceil(Math.min(1, sum / goal) * 4)));
          } else {
            /* 无目标（或今天本来就不要求做）：用 12 周内的分位阈值 */
            lv = sum <= p25 ? 1 : (sum <= p50 ? 2 : (sum <= p75 ? 3 : 4));
          }
        } else if (cnt > 0) {
          /* 净增 ≤ 0 但有记录（回退 / 记了 0）→ 最浅一档，且**不加** none */
          lv = 1;
        }
        var cls = lv > 0 ? (' l' + lv) : '';
        /* 保住原来的灰底：这天既不要求做、也一条记录都没有 */
        if (lv === 0 && cnt === 0 && req === 0) { cls += ' none'; }
        /* v0.5.2a：未来的日子不画格子（留白），今天描一圈主题色 —— 和作业统计的热力图同一套规则 */
        var todayK0 = U.dateKey(new Date());
        if (k > todayK0) { cls += ' future'; }
        else if (k === todayK0) { cls += ' today'; }
        var sumTxt = Math.round(sum * 100) / 100;
        var tip = k + ' · ' + cnt + ' 次' + (sum ? (' · 共 ' + sumTxt + unit) : '');
        /* 有记录但净增为 0（回退平账 / 记了 0）：tooltip 说清楚，别让用户以为没记上 */
        if (sum === 0 && cnt > 0) { tip += '（净增 0）'; }
        cells += '<i class="tk-gh-cell' + cls + '"'
          + (k <= todayK0 ? (' data-ctip="' + U.escapeHtml(k + '|' + cnt + ' 次' + (sum ? (' · 共 ' + sumTxt + unit) : '')) + '"') : '')
          + ' title="' + U.escapeHtml(tip) + '"></i>';
      }
      var mk = (function (dd) { var p = U.dateKey(dd).split('-'); return Number(p[1]) + '月'; })(U.addDays(mon, w * 7));
      if (w === 0 || mk !== lastM) { months += '<span>' + mk + '</span>'; lastM = mk; }
      else { months += '<span></span>'; }
      cols += '<div class="tk-gh-col">' + cells + '</div>';
    }
    return '<div class="tk-gh"><div class="tk-gh-days">'
      + '<i>一</i><i>二</i><i>三</i><i>四</i><i>五</i><i>六</i><i>日</i></div>'
      + '<div class="tk-gh-main"><div class="tk-gh-months">' + months + '</div>'
      + '<div class="tk-gh-grid">' + cols + '</div></div></div>'
      + '<div class="tk-gh-legend"><span>少</span>'
      + '<i class="tk-gh-cell"></i><i class="tk-gh-cell l1"></i><i class="tk-gh-cell l2"></i>'
      + '<i class="tk-gh-cell l3"></i><i class="tk-gh-cell l4"></i><span>多</span></div>';
  }
  /** 一条任务行：所有条目都能划 + 长按编辑 */
  function tkTaskRow(t) {
    var p = AR.Store.todoProgress(t, new Date());
    var need = p.required;
    var marks = '';
    if ((need > 1 && need !== Infinity) || p.today > 1) {
      var m = Math.min(p.today, 5);
      for (var k = 0; k < m; k++) { marks += '<i class="tk-dot"></i>'; }
      if (p.today > 5) { marks += '<b class="tk-num">' + p.today + '</b>'; }
    }
    /**
     * 每个条目底下都有一条进度条：
     *   有计划 → 今天进度（今天 x / 需要 y 次）
     *   没计划 → 累计进度（累计 a / 目标 b 单位），沿用旧「长期任务」的样子
     * 两者都没有（既不设计划也不设目标）→ 不画条，只报今天的次数。
     */
    var pi = tkPeriodInfo(t, p);
    var l2 = '', pct = null;
    if (pi) {
      l2 = '<span class="tk-plan">' + tkPlanText(t) + '</span>'
        + '<span class="tk-goal">' + tkPeriodText(t, p) + '</span>';
      if (p.hasGoal) { l2 += '<span>累计 ' + p.total + '/' + p.target + U.escapeHtml(t.goal.unit || '') + '</span>'; }
      pct = pi.goal > 0 ? Math.min(100, Math.round(pi.done / pi.goal * 100)) : 0;
    } else if (p.hasGoal) {
      l2 = '<span class="tk-goal">累计 ' + p.total + ' / ' + p.target + U.escapeHtml(t.goal.unit || '') + '</span>';
      pct = p.percent;
    } else {
      l2 = '<span>今天 ' + p.today + ' 次</span>';
    }
    var track = (pct === null) ? ''
      : ('<span class="tk-ltrack"><span class="tk-lfill" style="width:' + pct + '%;background:' + tkColor(t) + '"></span></span>');
    var dueInfo = (AR.Store.todoDueInfo && t.due) ? AR.Store.todoDueInfo(t, U.dateKey(new Date())) : null;
    var dueCls = (dueInfo && dueInfo.isOverdue) ? ' is-over' : ((dueInfo && dueInfo.isSoon) ? ' is-soon' : '');
    var dueHtml = (dueInfo && dueInfo.label)
      ? '<span class="tk-ddl' + dueCls + '">' + U.escapeHtml(dueInfo.label) + '</span>' : '';
    var row = el('<div class="tk-row">'
      + '<span class="tk-bar" style="background:' + tkColor(t) + '"></span>'
      + '<div class="tk-main"><div class="tk-l1"><span class="tk-text">' + U.escapeHtml(t.text) + '</span>'
      + (marks ? '<span class="tk-marks">' + marks + '</span>' : '')
      + dueHtml + '</div>'
      + track
      + '<div class="tk-l2">' + l2 + '</div></div>'
      + '<span class="tk-hint">+' + tkSwipeTimes(t) + '</span></div>');
    /**
     * U5：这里**不能** flyOut:true。
     * tkPunch 在"今天已达标"时会弹二次确认（只有「再记一次」），用户点 ✕ 取消后
     * 没有任何 refresh —— 飞出去的行会永远停在 opacity 0，从这个列表里消失。
     * 要二次确认的一律先滑回原位再回调；真正落库后由 AR.UI.refreshTasks() 重画。
     */
    bindSwipeRow(row, { flyOut: false, onCommit: function () { tkPunch(t); } });
    tkBindLongPress(row, function () { openTaskEdit(t); });
    return row;
  }
  /* ══════════ 今日日程：一张「任务」大卡 ══════════ */
  function tkTaskCard() {
    var list = AR.Store.todoTodayList ? AR.Store.todoTodayList() : [];
    var card = el('<div class="tk-card" id="tkToday"></div>');
    card.setAttribute('data-hwnode', 'tk-task');
    card.__rebuild = tkTaskCard;      // 空列表也注册：之后新建任务才画得出来
    if (!list.length) { card.hidden = true; return card; }
    var pend = [], done = [];
    list.forEach(function (t) {
      if (AR.Store.todoSettled(t, new Date())) { done.push(t); } else { pend.push(t); }
    });
    var todayNeed = 0, todayDone = 0;
    list.forEach(function (t) {
      if (tkHasPlan(t)) { todayNeed++; if (AR.Store.todoProgress(t, new Date()).today > 0) { todayDone++; } }
    });
    var sumTxt = todayNeed
      ? ('今天 ' + todayDone + '/' + todayNeed + ' 项 · 待办 ' + pend.length)
      : ('待办 ' + pend.length);
    var body = el('<div class="tk-body"></div>');
    var bodyAcc = wrapAccordion(body, TK_OPEN);
    var sum = el('<button class="tk-sum' + (TK_OPEN ? ' open' : '') + '" type="button">'
      + arIcoBadge('tasks')
      + '<span class="tk-t">任务</span>'
      + '<span class="tk-n">' + sumTxt + '</span>'
      + '<span class="tk-chev">▸</span></button>');
    sum.addEventListener('click', function () {
      AR.Bridge.haptic('light', sum);
      TK_OPEN = !TK_OPEN;
      sum.classList.toggle('open', TK_OPEN);
      animateAccordion(bodyAcc, TK_OPEN, { reveal: true });
    });
    card.appendChild(sum);
    if (!pend.length) { body.appendChild(el('<div class="tk-empty">今天的都做完了</div>')); }
    pend.forEach(function (t) { body.appendChild(tkTaskRow(t)); });
    if (done.length) {
      var dw = el('<div class="tk-donewrap"></div>');
      var dh = el('<button class="tk-donehead' + (TK_DONE_OPEN ? ' open' : '') + '" type="button">'
        + '<span>已完成 · ' + done.length + '</span><span class="tk-chev">▸</span></button>');
      var db = el('<div class="tk-done-list"></div>');
      done.forEach(function (t) {
        var p = AR.Store.todoProgress(t, new Date());
        var r = el('<div class="tk-done">'
          + '<span class="tk-bar" style="background:' + tkColor(t) + '"></span>'
          + '<span class="tk-dtext">' + U.escapeHtml(t.text) + '</span>'
          + '<span class="tk-dtail">'
          + '<span class="tk-dmeta">' + (tkPeriodText(t, p) || ('今天 ' + p.today + ' 次')) + '</span>'
          + '<span class="tk-dacts"><button class="tk-dbtn" data-a="undo">撤销</button>'
          + '<button class="tk-dbtn p" data-a="again">继续做</button></span>'
          + '</span></div>');
        r.querySelector('[data-a=undo]').addEventListener('click', function () { tkUndo(t); });
        r.querySelector('[data-a=again]').addEventListener('click', function () { tkContinue(t); });
        db.appendChild(r);
      });
      var dbAcc = wrapAccordion(db, TK_DONE_OPEN);
      dh.addEventListener('click', function () {
        TK_DONE_OPEN = !TK_DONE_OPEN;
        dh.classList.toggle('open', TK_DONE_OPEN);
        AR.Bridge.haptic('light', dh);
        animateAccordion(dbAcc, TK_DONE_OPEN, { reveal: true });
      });
      dw.appendChild(dh); dw.appendChild(dbAcc);
      body.appendChild(dw);
    }
    card.appendChild(bodyAcc);
    return card;
  }
  /** 统一的展开动画：走 AR.Motion 的 pose（和别处同一个接口） */
  /** 展开动画：优先走统一的 AR.Motion，再叠一层 CSS 过渡兜底 */
  function tkAnimateExpand(node) {
    if (!node) { return; }
    node.classList.remove('tk-expand');
    /* 强制回流，保证动画能重播 */
    void node.offsetHeight;
    node.classList.add('tk-expand');
    if (AR.Motion && AR.Motion.pose) {
      playContentIn(node);
    }
  }

  function tkPlayOpen(node, opening) {
    if (!node || !AR.Motion) { return; }
    try {
      playContentIn(node, opening ? 'contentIn' : 'listIn');
    } catch (e) { }
  }
  /* ── 数据分析 ── */
  /* ══════════ 任务数据分析（四页：总览 / 趋势 / 各任务 / 洞察）══════════ */

  var TK_STAT_PAGE = 'overview';

  /** 收集统计数据（一次算完，四页共用） */
  function tkStatData() {
    var list = AR.Store.todoTodayList ? AR.Store.todoTodayList() : [];
    var d = new Date();
    var i, t;
    /**
     * U13：先给每个任务建一次 `dayKey → 次数` 的字典（entries 只遍历一遍），
     * 后面的 sumRange / 连续天数 / 迷你柱全部查表。
     *
     * 旧实现每个任务要跑 7 + 7 + 30 + 400 + 60 + 30 ≈ 578 次 todoDayCount，
     * 而 todoDayCount 每次都会把该任务的 entries 全量扫一遍 —— 任务一多就是
     * 几十万次无谓循环。口径与 todoDayCount 完全一致：同一天的多条记录按
     * **条数**累加，已删除（deletedAt）的 entry 不计。
     */
    var dayBag = {};
    for (i = 0; i < list.length; i++) {
      var bag = {};
      var entsAll = AR.Store.todoLiveEntries ? AR.Store.todoLiveEntries(list[i])
        : (list[i].entries || []).filter(function (e) { return !e.deletedAt; });
      for (var qb = 0; qb < entsAll.length; qb++) {
        var kb = AR.Store.todoEntryDay(entsAll[qb]);
        if (!kb) { continue; }
        bag[kb] = (bag[kb] || 0) + 1;
      }
      dayBag[list[i].id] = bag;
    }
    function dayCount(task, k) {
      var b = (task && task.id) ? dayBag[task.id] : null;
      // 没有 id 的记录不建字典：退回原实现，保证口径完全一致
      if (!b) { return AR.Store.todoDayCount(task, k); }
      return b[k] || 0;
    }
    function sumRange(task, from, to) {
      var n = 0;
      for (var q = from; q <= to; q++) { n += dayCount(task, U.dateKey(U.addDays(d, -q))); }
      return n;
    }
    /* 每天总次数 */
    var daily = [];
    for (i = 29; i >= 0; i--) {
      var k = U.dateKey(U.addDays(d, -i));
      var n2 = 0;
      for (var q2 = 0; q2 < list.length; q2++) { n2 += dayCount(list[q2], k); }
      daily.push({ k: k, n: n2 });
    }
    /* 星期分布 */
    var wd = [0, 0, 0, 0, 0, 0, 0];
    for (i = 0; i < list.length; i++) {
      var ents = AR.Store.todoLiveEntries ? AR.Store.todoLiveEntries(list[i]) : (list[i].entries || []);
      for (var q3 = 0; q3 < ents.length; q3++) {
        var kk = AR.Store.todoEntryDay(ents[q3]);
        if (!kk) { continue; }
        var dd = U.parseDateKey(kk);
        if (dd) { wd[U.weekdayOf(dd) - 1] += 1; }
      }
    }
    /* 每条的指标 */
    var rows = list.map(function (task) {
      var p = AR.Store.todoProgress(task, d);
      var last7 = sumRange(task, 0, 6), prev7 = sumRange(task, 7, 13), last30 = sumRange(task, 0, 29);
      /* 当前连续天数 */
      var cur = 0;
      for (var z = 0; z < 400; z++) {
        if (dayCount(task, U.dateKey(U.addDays(d, -z))) > 0) { cur++; }
        else if (z > 0) { break; }
      }
      /* 最长连续（近 60 天） */
      var best = 0, run = 0;
      for (var y = 59; y >= 0; y--) {
        if (dayCount(task, U.dateKey(U.addDays(d, -y))) > 0) { run++; if (run > best) { best = run; } }
        else { run = 0; }
      }
      /* 30 天迷你柱 */
      var spark = [];
      var mx = 1;
      for (var w = 29; w >= 0; w--) {
        var v = dayCount(task, U.dateKey(U.addDays(d, -w)));
        if (v > mx) { mx = v; }
        spark.push(v);
      }
      var hasPlan = tkHasPlan(task);
      var anyCadence = !!(task.cadence && task.cadence.type && task.cadence.type !== 'unlimited');
      return {
        task: task, p: p, last7: last7, prev7: prev7, last30: last30,
        cur: cur, best: best, spark: spark, sparkMax: mx,
        hasPlan: hasPlan, anyCadence: anyCadence, need: p.periodGoal || 0
      };
    });

    var planRows = rows.filter(function (r) { return r.p.periodGoal > 0; });
    var doneToday = planRows.filter(function (r) { return r.p.periodDone >= r.p.periodGoal; }).length;
    var weekGoal = 0, weekDone = 0;
    rows.forEach(function (r) {
      if (!r.anyCadence) { return; }
      weekGoal += AR.Store.todoWeekGoal(r.task, d);
      weekDone += AR.Store.todoWeekDone(r.task, d);
    });
    var last7All = rows.reduce(function (a, r) { return a + r.last7; }, 0);
    var prev7All = rows.reduce(function (a, r) { return a + r.prev7; }, 0);
    var bestCur = rows.reduce(function (a, r) { return Math.max(a, r.cur); }, 0);
    var bestEver = rows.reduce(function (a, r) { return Math.max(a, r.best); }, 0);
    var activeDays = daily.filter(function (x) { return x.n > 0; }).length;
    var wdMax = Math.max.apply(null, wd.concat([1]));
    var wdIdx = wd.indexOf(Math.max.apply(null, wd));
    var weakest = rows.slice().sort(function (a, b) { return a.last7 - b.last7; })[0] || null;
    var steadiest = rows.slice().sort(function (a, b) { return b.cur - a.cur; })[0] || null;

    return {
      list: list, rows: rows, daily: daily, wd: wd, wdMax: wdMax, wdIdx: wdIdx,
      planCount: planRows.length, doneToday: doneToday,
      weekGoal: weekGoal, weekDone: weekDone,
      last7All: last7All, prev7All: prev7All,
      last14All: rows.reduce(function (a, r) { return a + sumRange(r.task, 0, 13); }, 0),
      bestCur: bestCur, bestEver: bestEver, activeDays: activeDays,
      weakest: weakest, steadiest: steadiest
    };
  }

  function tkStatKpi(label, value, unit, pct, delta) {
    var h = '<div class="tk-kpi"><div class="tk-kl">' + U.escapeHtml(label) + '</div>'
      + '<div class="tk-kv">' + value + (unit ? '<i> ' + U.escapeHtml(unit) + '</i>' : '') + '</div>';
    if (pct != null) { h += '<div class="tk-kbar"><i style="width:' + pct + '%"></i></div>'; }
    if (delta != null) {
      var up = delta >= 0;
      h += '<div class="tk-kd ' + (up ? 'up' : 'down') + '">' + (up ? '▲' : '▼')
        + ' 比上期 ' + Math.abs(delta) + '%</div>';
    }
    return h + '</div>';
  }

  function tkStatBars(daily, h) {
    var max = Math.max.apply(null, daily.map(function (x) { return x.n; }).concat([1]));
    var out = '<div class="tk-chart"><div class="tk-cbars">';
    for (var i = 0; i < daily.length; i++) {
      var hp = Math.max(3, Math.round(daily[i].n / max * 92));
      var dLbl = (i === daily.length - 1) ? (daily[i].k.slice(5) + ' (今天)') : daily[i].k.slice(5);
      out += '<span class="tk-cbar" data-ctip="' + U.escapeHtml(dLbl + '|' + daily[i].n + ' 次')
        + '" title="' + daily[i].k + ' · ' + daily[i].n + ' 次" style="height:'
        + hp + 'px;animation-delay:' + (i * 9) + 'ms"></span>';
    }
    out += '</div><div class="tk-axis"><span>' + daily[0].k.slice(5) + '</span><span>峰值 ' + max + ' 次</span><span>今天</span></div></div>';
    return out;
  }

  function tkStatLine(daily) {
    var max = Math.max.apply(null, daily.map(function (x) { return x.n; }).concat([1]));
    var W = 500, H = 110, pad = 6;
    var ser = [];
    var pts = daily.map(function (x, i) {
      var px = (pad + i * ((W - pad * 2) / (daily.length - 1))).toFixed(1);
      var py = (H - pad - (x.n / max) * (H - pad * 2)).toFixed(1);
      ser.push(((i === daily.length - 1) ? (x.k.slice(5) + ' (今天)') : x.k.slice(5)) + ':' + x.n + ':' + x.n + ' 次');
      return px + ',' + py;
    }).join(' ');
    return '<div class="tk-chart" data-cseries="' + U.escapeHtml(ser.join('|'))
      + '" data-cmax="' + max + '" data-cpad="' + pad + '" data-cw="' + W + '" data-ch="' + H + '">'
      + '<svg class="tk-spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">'
      + '<polyline points="' + pts + '" fill="none" stroke="var(--accent)" stroke-width="2" '
      + 'stroke-linejoin="round" stroke-linecap="round"/></svg>'
      + '<div class="tk-axis"><span>' + daily[0].k.slice(5) + '</span><span>峰值 ' + max + ' 次</span><span>今天</span></div></div>';
  }

  function tkStatPage(page, D) {
    var h = '', i;
    if (page === 'overview') {
      var pctT = D.planCount ? Math.round(D.doneToday / D.planCount * 100) : 0;
      var pctW = D.weekGoal ? Math.min(100, Math.round(D.weekDone / D.weekGoal * 100)) : 0;
      var delta = D.prev7All ? Math.round((D.last7All - D.prev7All) / D.prev7All * 100) : 0;
      h += '<div class="tk-kpis">'
        + tkStatKpi('今天完成', D.doneToday + ' / ' + D.planCount, '项', pctT, null)
        + tkStatKpi('本周完成', D.weekDone + ' / ' + D.weekGoal, '次', pctW, delta)
        + tkStatKpi('当前连续', D.bestCur, '天', null, null)
        + tkStatKpi('最长连续', D.bestEver, '天', null, null)
        + '</div>';
      h += '<div class="tk-shead">最近 12 周 · 所有任务合计</div>' + tkGhAllHTML();
      h += '<div class="tk-shead">近 30 天 · 每天完成次数</div>' + tkStatBars(D.daily);
      h += '<div class="tk-shead">星期分布</div>';
      for (i = 0; i < 7; i++) {
        var tkWdName = U.WEEKDAY_NAMES[i + 1];
        h += '<div class="tk-wdrow" data-ctip="' + U.escapeHtml(tkWdName + '|累计完成 ' + D.wd[i] + ' 次') + '">'
          + '<span class="tk-wdn">' + tkWdName.replace('周', '') + '</span>'
          + '<span class="tk-wdt"><i style="width:' + Math.round(D.wd[i] / D.wdMax * 100)
          + '%;animation-delay:' + (i * 40) + 'ms"></i></span>'
          + '<span class="tk-wdc">' + D.wd[i] + '</span></div>';
      }
    } else if (page === 'trend') {
      h += '<div class="tk-shead">近 30 天趋势</div>' + tkStatLine(D.daily);
      h += '<div class="tk-shead">区间合计</div><div class="tk-kpis">'
        + tkStatKpi('近 7 天', D.last7All, '次', null, null)
        + tkStatKpi('近 14 天', D.last14All, '次', null, null)
        + tkStatKpi('近 30 天', D.rows.reduce(function (a, r) { return a + r.last30; }, 0), '次', null, null)
        + tkStatKpi('有记录的天', D.activeDays + ' / 30', '天', Math.round(D.activeDays / 30 * 100), null)
        + '</div>';
    } else if (page === 'tasks') {
      if (!D.rows.length) { return '<p class="tk-muted">还没有任务。</p>'; }
      var ranked = D.rows.slice().sort(function (a, b) { return (b.p.percent || 0) - (a.p.percent || 0); });
      ranked.forEach(function (r) {
        var t = r.task;
        var pct = r.p.hasGoal ? r.p.percent : null;
        h += '<div class="tk-tstat"><div class="tk-tsh">'
          + '<span class="tk-tsdot" style="background:' + tkColor(t) + '"></span>'
          + '<span class="tk-tsname">' + U.escapeHtml(t.text) + '</span>'
          + '<span class="tk-tspc">' + (pct != null ? pct + '%' : (r.hasPlan ? '' : '—')) + '</span></div>'
          + '<div class="tk-tsmeta">'
          + (tkPeriodText(t, r.p) ? (tkPeriodText(t, r.p) + ' · ') : '')
          + (r.p.hasGoal ? ('累计 ' + r.p.total + ' / ' + r.p.target + ' ' + U.escapeHtml(t.goal.unit || ''))
            : ('累计 ' + r.p.total + ' 次'))
          + ' · 近 7 天 ' + r.last7 + ' 次 · 连续 ' + r.cur + ' 天</div>'
          + '<div class="tk-sparkrow">';
        var spNow = new Date();
        for (var q = 0; q < r.spark.length; q++) {
          var v = r.spark[q];
          var spDay = U.dateKey(U.addDays(spNow, -(r.spark.length - 1 - q))).slice(5);
          h += '<i data-ctip="' + U.escapeHtml((q === r.spark.length - 1 ? spDay + ' (今天)' : spDay) + '|' + v + ' 次')
            + '" style="height:' + (v ? Math.max(3, Math.round(v / r.sparkMax * 24)) : 2)
            + 'px;opacity:' + (v ? .85 : .2) + ';background:' + tkColor(t) + '"></i>';
        }
        h += '</div>';
        if (pct != null) {
          h += '<div class="tk-goalbar"><i style="width:' + pct + '%;background:' + tkColor(t) + '"></i></div>';
        }
        h += '</div>';
      });
      h += '<p class="tk-muted">按完成率排序 —— 最稳的在最上面。</p>';
    } else {
      var totalWd = 0;
      for (i = 0; i < 7; i++) { totalWd += D.wd[i]; }
      if (!D.rows.length || totalWd === 0) {
        h += '<p class="tk-muted">还没有打卡记录，完成几次任务后这里会自动生成洞察。</p>';
      } else {
        var wk = U.WEEKDAY_NAMES[D.wdIdx + 1] || '';
        h += '<div class="tk-ins"><span class="tk-ic">★</span><p>你最活跃的是<b>' + wk + '</b>（累计 <b>'
          + D.wd[D.wdIdx] + '</b> 次）</p></div>';
        if (D.steadiest && D.steadiest.cur > 0) {
          h += '<div class="tk-ins"><span class="tk-ic">✓</span><p>「<b>' + U.escapeHtml(D.steadiest.task.text)
            + '</b>」当前连续 <b>' + D.steadiest.cur + ' 天</b>没断，最稳</p></div>';
        }
        if (D.weakest && (D.weakest.last7 > 0 || D.weakest.prev7 > 0)) {
          var d7 = D.weakest.prev7 - D.weakest.last7;
          h += '<div class="tk-ins"><span class="tk-ic">!</span><p>「<b>' + U.escapeHtml(D.weakest.task.text)
            + '</b>」近 7 天 <b>' + D.weakest.last7 + '</b> 次'
            + (d7 > 0 ? ('，比上期少 <b>' + d7 + '</b> 次') : '，与上期持平') + '</p></div>';
        }
        h += '<p class="tk-muted">这些结论都是现算的：星期分布取最大值、连续性取当前最长、下滑取近 7 天与上期的差。</p>';
      }
    }
    return h;
  }

  function openTaskStats() {
    var D = tkStatData();
    var body = el('<div class="tk-stats"></div>');
    body.appendChild(el('<div class="tk-tabs-seg"><div class="segmented" id="tkStatSeg"></div></div>'));
    var pageBox = el('<div class="tk-statpage" id="tkStatPage"></div>');
    body.appendChild(pageBox);

    var PAGES = [
      { k: 'overview', t: '总览' }, { k: 'trend', t: '趋势' },
      { k: 'tasks', t: '各任务' }, { k: 'insight', t: '洞察' }
    ];
    var seg = body.querySelector('#tkStatSeg');
    PAGES.forEach(function (pg) {
      var b = el('<button class="seg' + (TK_STAT_PAGE === pg.k ? ' active' : '') + '" type="button">' + pg.t + '</button>');
      b.addEventListener('click', function () {
        if (TK_STAT_PAGE === pg.k) { return; }
        TK_STAT_PAGE = pg.k;
        var all = seg.querySelectorAll('.seg');
        for (var q = 0; q < all.length; q++) { all[q].classList.toggle('active', all[q] === b); }
        syncSegPill(seg, true);
        var mb = body.parentNode;
        if (mb && mb.scrollTop) { mb.scrollTop = 0; }
        paintPage();
      });
      seg.appendChild(b);
    });

    function paintPage() {
      pageBox.innerHTML = tkStatPage(TK_STAT_PAGE, D);
      /* 内容进场：走统一的 AR.Motion，柱子再单独长出来 */
      if (AR.Motion && AR.Motion.pose) {
        playContentIn(pageBox);
      }
      var bars = pageBox.querySelectorAll('.tk-cbar');
      for (var i = 0; i < bars.length; i++) { bars[i].style.animationDelay = (i * 9) + 'ms'; }
      bindChartScrub(pageBox);
    }
    paintPage();

    openModal({ title: '任务数据分析', sub: U.dateKey(new Date()), body: body, actions: [], fixed: true });
    /* 弹窗进 DOM 之后再量滑块（否则 offsetWidth=0 画不出来） */
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () { try { syncSegPill(seg, false); } catch (e) { } });
    }
  }

  /* ══════════ 「我的 · 任务」 ══════════ */
  /** 「我的 · 任务」：一张大卡 —— 汇总区 + 所有条目 + 卡底按钮 */
  function modTasks() {
    var mc = customModCfg('tasks');
    var showSummary = mc.showSummary !== false;
    var showUnplanned = mc.showUnplanned !== false;
    var rawList = (AR.Store.todoList ? AR.Store.todoList() : []).filter(function (x) { return x && !x.archived; });
    var list = showUnplanned ? rawList : rawList.filter(function (t) {
      var hasCad = !!(t.cadence && t.cadence.type && t.cadence.type !== 'unlimited');
      var hasGoal = !!(t.goal && Number(t.goal.target) > 0);
      return hasCad || hasGoal;
    });
    var d = new Date();
    var card = el('<div class="tk-mine-card"></div>');
    card.setAttribute('data-hwnode', 'tk-mine');
    card.__rebuild = modTasks;

    /* ── 汇总区 ── */
    var needN = 0, doneN = 0, pendingToday = 0, wkGoal = 0, wkDone = 0;
    list.forEach(function (t) {
      var p = AR.Store.todoProgress(t, d);
      var anyCad = !!(t.cadence && t.cadence.type && t.cadence.type !== 'unlimited');
      if (p.periodGoal > 0) {
        needN++;
        if (p.periodDone >= p.periodGoal) { doneN++; }
        else { pendingToday++; }
      }
      if (anyCad) {
        wkGoal += AR.Store.todoWeekGoal(t, d);
        wkDone += AR.Store.todoWeekDone(t, d);
      }
    });
    var pct = needN ? Math.round(doneN / needN * 100) : 0;
    var pctW = wkGoal ? Math.round(Math.min(1, wkDone / wkGoal) * 100) : 0;
    var sumBodyHtml = '';
    if (showSummary && list.length) {
      sumBodyHtml = '<div class="tk-sumline"><span class="tk-sk">今天</span>'
        + '<span class="tk-strack"><i style="width:' + pct + '%"></i></span>'
        + '<span class="tk-sv">' + doneN + ' / ' + needN + ' 项</span></div>'
        + '<div class="tk-sumline"><span class="tk-sk">本周</span>'
        + '<span class="tk-strack"><i style="width:' + pctW + '%"></i></span>'
        + '<span class="tk-sv">' + wkDone + ' / ' + wkGoal + ' 次</span></div>'
        + '<div class="tk-sumtags">'
        + '<span class="tk-tag">今日待办 ' + pendingToday + ' 项</span>'
        + '<span class="tk-tag">已完成 ' + doneN + ' 项</span></div>';
    }
    var head = el('<div class="tk-mine-head">'
      + '<div class="tk-sumhead">' + arIcoBadge('tasks')
      + '<span class="tk-t">任务</span><span class="tk-n">' + (list.length ? (list.length + ' 条') : '暂无记录') + '</span></div>'
      + sumBodyHtml
      + '</div>');
    card.appendChild(head);

    if (!list.length) {
      card.appendChild(el('<div class="tk-empty-card">'
        + (rawList.length && !showUnplanned ? '当前已隐藏无计划随手任务，点下面新建或到「设置 → 我的模块」调整' : '还没有任务，点下面新建一条开始记录')
        + '</div>'));
    }

    /* ── 每条任务：同一张卡内的一段（细分隔线） ── */
    list.forEach(function (t) {
      card.appendChild(tkTaskLine(t, d));
    });

    /* ── 卡底按钮 ── */
    var foot = el('<div class="tk-foot"></div>');
    var stBtn = el('<button class="tk-fbtn" type="button"' + (list.length ? '' : ' disabled style="opacity:.45"') + '>数据分析</button>');
    /* 点按 = 数据分析；长按 520ms = 年度/月度报告 */
    if (list.length) {
      bindTapHold(stBtn, function () { AR.Bridge.haptic('light', stBtn); openTaskStats(); },
        function () { openYearReport('todo'); });
    }
    var addBtn = el('<button class="tk-fbtn tk-fbtn-p" type="button">＋ 新建任务</button>');
    addBtn.addEventListener('click', function () { AR.Bridge.haptic('light', addBtn); openTaskEdit(null); });
    foot.appendChild(stBtn); foot.appendChild(addBtn);
    card.appendChild(foot);

    return card;
  }

  /**
   * 「手动添加」—— 编辑页与详情弹窗共用。
   *   · 一次提交 = 一条记录：数字进累计（按目标单位），计划进度按条数 +1
   *   · 支持小数（单位是小时/页时常见，如 1.6）
   *   · 下面可改「滑动一次算几次」（存在任务的 swipeTimes，默认 1）
   *   · 不聚焦输入框 —— 打开弹窗不弹输入法
   */
  function tkCountInput(cur, onDone) {
    var hasUnit = !!(cur.goal && cur.goal.unit);
    var unit = hasUnit ? String(cur.goal.unit) : '';
    var word = hasUnit ? unit : '次';
    var nowInit = new Date();
    var todayK = U.dateKey(nowInit);
    var pad2 = function (n) { return n < 10 ? ('0' + n) : String(n); };
    var nowHM = pad2(nowInit.getHours()) + ':' + pad2(nowInit.getMinutes());
    var timeOpen = false;
    var box = el('<div class="tk-count"></div>');
    var headRow = el('<div class="tk-count-headrow"></div>');
    headRow.appendChild(el('<div class="tk-count-h" style="margin:0">手动添加</div>'));
    var timeToggle = el('<button type="button" class="chip-btn tk-count-tbtn">时间：现在 ▾</button>');
    headRow.appendChild(timeToggle);
    box.appendChild(headRow);
    var row = el('<div class="tk-count-row"></div>');
    var input = el('<input class="input tk-count-in" type="number" inputmode="decimal" step="0.1" min="0" value="1">');
    var btn = el('<button class="tk-count-go" type="button">记 1 ' + U.escapeHtml(word) + '</button>');

    var timePanel = el('<div class="tk-count-timebox">'
      + '<div class="row gap" style="flex-wrap:wrap;margin-bottom:8px">'
      + '<button type="button" class="chip-btn active" data-qd="0">今天</button>'
      + '<button type="button" class="chip-btn" data-qd="-1">昨天</button>'
      + '<button type="button" class="chip-btn" data-qd="-2">前天</button>'
      + '</div>'
      + '<div class="row gap">'
      + '<div style="flex:1 1 0;min-width:0"><label class="field-label">日期</label>'
      + '<input class="input" type="date" data-tk-cdate="1" max="' + U.escapeHtml(todayK) + '" value="' + U.escapeHtml(todayK) + '"></div>'
      + '<div style="flex:1 1 0;min-width:0"><label class="field-label">时间</label>'
      + '<input class="input" type="time" data-tk-ctime="1" value="' + U.escapeHtml(nowHM) + '"></div>'
      + '</div></div>');
    var timeAcc = wrapAccordion(timePanel, false);
    var dateIn = timePanel.querySelector('[data-tk-cdate]');
    var timeIn = timePanel.querySelector('[data-tk-ctime]');
    var customTouched = false;

    function syncTimeLabel() {
      var dk = String(dateIn.value || todayK);
      var tk = String(timeIn.value || nowHM);
      if (!customTouched && dk === todayK) {
        timeToggle.textContent = '时间：现在' + (timeOpen ? ' ▴' : ' ▾');
      } else {
        var dLbl = dk === todayK ? '今天' : (dk === U.dateKey(U.addDays(new Date(), -1)) ? '昨天' : dk.slice(5));
        timeToggle.textContent = '时间：' + dLbl + ' ' + tk + (timeOpen ? ' ▴' : ' ▾');
      }
      var qbs = timePanel.querySelectorAll('[data-qd]');
      for (var qi = 0; qi < qbs.length; qi++) {
        var qd = Number(qbs[qi].getAttribute('data-qd'));
        qbs[qi].classList.toggle('active', dk === U.dateKey(U.addDays(new Date(), qd)));
      }
    }
    timeToggle.addEventListener('click', function () {
      timeOpen = !timeOpen;
      syncTimeLabel();
      animateAccordion(timeAcc, timeOpen, { reveal: true });
      if (timeOpen && AR.Pickers && AR.Pickers.enhance) { AR.Pickers.enhance(timePanel); }
    });
    timePanel.querySelectorAll('[data-qd]').forEach(function (qb) {
      qb.addEventListener('click', function () {
        var dVal = U.dateKey(U.addDays(new Date(), Number(qb.getAttribute('data-qd'))));
        dateIn.value = dVal;
        customTouched = true;
        if (AR.Pickers && AR.Pickers.sync) { AR.Pickers.sync(dateIn); }
        syncTimeLabel();
      });
    });
    dateIn.addEventListener('change', function () { customTouched = true; syncTimeLabel(); });
    timeIn.addEventListener('change', function () { customTouched = true; syncTimeLabel(); });

    function label() {
      var v = Math.round(Number(input.value) * 100) / 100;
      var txt = (isFinite(v) && v > 0) ? String(v) : '1';
      btn.textContent = '记 ' + txt + ' ' + word;
    }
    function submit() {
      var v = Math.round(Number(input.value) * 100) / 100;
      if (!isFinite(v) || v <= 0) { toast('请填大于 0 的数量（最小 0.01）'); return; }
      var opts = { src: 'count' };
      var nowCheck = new Date();
      var curTodayK = U.dateKey(nowCheck);
      if (customTouched) {
        var dk = String(dateIn.value || curTodayK);
        if (dk > curTodayK) { toast('不能选未来日期'); return; }
        var tm = /^(\d{1,2}):(\d{1,2})$/.exec(String(timeIn.value || '').trim());
        var dObj = U.parseDateKey(dk) || nowCheck;
        var chosen = new Date(dObj.getFullYear(), dObj.getMonth(), dObj.getDate(),
          tm ? Math.min(23, Number(tm[1])) : nowCheck.getHours(),
          tm ? Math.min(59, Number(tm[2])) : nowCheck.getMinutes(), 0);
        if (chosen.getTime() > nowCheck.getTime() + 60000) {
          toast('不能晚于当前时间');
          return;
        }
        opts.at = chosen;
        opts.k = dk;
      }
      if (!AR.Store.todoAddEntry(cur.id, v, '', opts)) { toast('记录失败'); return; }
      AR.Bridge.haptic('medium', btn);
      var p2 = AR.Store.todoProgress(cur, new Date());
      toast('已记 +' + v + ' ' + word
        + (p2.hasGoal ? (' · 累计 ' + p2.total + '/' + p2.target + unit) : ''));
      if (typeof onDone === 'function') { onDone(); }
    }
    input.addEventListener('input', label);
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); submit(); }
    });
    btn.addEventListener('click', submit);
    row.appendChild(input);
    row.appendChild(btn);
    box.appendChild(row);
    box.appendChild(timeAcc);

    /* 滑动一次算几次（默认 1，和以前一样） */
    var swRow = el('<div class="tk-swipe-row"></div>');
    swRow.appendChild(el('<span class="tk-swipe-lb">滑动一次算几次</span>'));
    var step = el('<span class="tk-step"></span>');
    var minus = el('<button type="button" aria-label="减少">−</button>');
    var valEl = el('<span>' + tkSwipeTimes(cur) + '</span>');
    var plus = el('<button type="button" aria-label="增加">＋</button>');
    function bump(d) {
      var n = Math.max(1, Math.min(50, tkSwipeTimes(cur) + d));
      AR.Store.todoUpsert({ id: cur.id, swipeTimes: n });
      cur.swipeTimes = n;
      valEl.textContent = n;
      tip.innerHTML = '小提示：把任务条<b>往左划或往右划都可以 +' + n + '</b>'
        + (hasUnit ? ('；也可以在这里填小数，比如 1.5 ' + U.escapeHtml(unit)) : '') + '。';
      AR.Bridge.haptic('light', d > 0 ? plus : minus);
      if (typeof onDone === 'function') { onDone(); }
    }
    minus.addEventListener('click', function () { bump(-1); });
    plus.addEventListener('click', function () { bump(1); });
    step.appendChild(minus);
    step.appendChild(valEl);
    step.appendChild(plus);
    swRow.appendChild(step);
    box.appendChild(swRow);

    var tip = el('<p class="tk-count-tip">小提示：把任务条<b>往左划或往右划都可以 +' + tkSwipeTimes(cur) + '</b>'
      + (hasUnit ? ('；也可以在这里填小数，比如 1.5 ' + U.escapeHtml(unit)) : '') + '。</p>');
    box.appendChild(tip);
    return box;
  }

  /* ══════════ 「最近记录」行展开详情 ══════════
     统一任务与长期任务的最近记录共用这一套：
       · 行本身只加 data-rec-expand + 箭头，不动原有摘要/撤销按钮；
       · 点击用**事件委托**绑在容器上 —— 记录刷新（innerHTML 重画）后不会丢；
       · 展开块插在该行后面，再点该行收起；展开状态只存在 DOM 上，不持久化。 */
  function tkRecSrcText(src) {
    if (!src) { return '手动'; }
    if (src === 'swipe') { return '滑动'; }
    if (src === 'count') { return '手动添加'; }
    if (src === 'panel') { return '快速添加'; }
    return String(src);
  }
  /** 精确到秒的本地时间：优先 at，老记录退回 createdAt */
  function tkRecExactTime(e) {
    var raw = (e && (e.at || e.createdAt)) || '';
    if (!raw) { return '—'; }
    var d = new Date(raw);
    if (isNaN(d.getTime()) && e && e.createdAt) {
      raw = e.createdAt;
      d = new Date(raw);
    }
    if (isNaN(d.getTime())) { return String(raw); }
    return d.getFullYear() + '-' + U.pad2(d.getMonth() + 1) + '-' + U.pad2(d.getDate())
      + ' ' + U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes()) + ':' + U.pad2(d.getSeconds());
  }
  /** 按 amount 的符号显示；有单位（小时/页…）就带上 */
  function tkRecAmountText(e, unit) {
    var a = Number(e && e.amount);
    if (!isFinite(a)) { a = 0; }
    var abs = Math.abs(Math.round(a * 100) / 100);
    return (a < 0 ? '-' : '+') + abs + (unit ? (' ' + unit) : '');
  }
  function tkRecArrowSpan() {
    return '<span class="tk-rec-arrow" style="flex:0 0 auto;width:10px;text-align:center;'
      + 'font-size:10px;color:var(--text-tertiary)">▸</span>';
  }
  function tkRecSetArrow(row, open) {
    var a = (row && row.querySelector) ? row.querySelector('.tk-rec-arrow') : null;
    if (a) { a.textContent = open ? '▾' : '▸'; }
  }
  /** 一笔记录的详情：时间 / 数量 / 备注 / 来源 / id /（软删除提示） */
  function tkRecDetailOne(e, unit) {
    var one = el('<div></div>');
    function add(label, value, style) {
      var line = el('<div></div>');
      if (style) { line.setAttribute('style', style); }
      var lb = document.createElement('span');
      lb.style.color = 'var(--text-tertiary)';
      lb.textContent = label;
      line.appendChild(lb);
      var val = document.createElement('span');
      val.textContent = value;
      line.appendChild(val);
      one.appendChild(line);
      return val;
    }
    add('时间：', tkRecExactTime(e));
    add('数量：', tkRecAmountText(e, unit));
    var noteVal = add('备注：', (e && e.note) ? String(e.note) : '（无）');
    noteVal.style.whiteSpace = 'pre-wrap';   /* 保留换行，不截断 */
    noteVal.style.overflowWrap = 'anywhere';
    add('来源：', tkRecSrcText(e && e.src));
    add('记录 id：', (e && e.id) ? String(e.id) : '（无 id）',
      'font-size:10.5px;color:var(--text-tertiary)');
    if (e && e.deletedAt) {
      one.appendChild(el('<div style="color:var(--danger);font-size:11px;margin-top:2px">'
        + '这条已被删除（可在回收站恢复）</div>'));
    }
    return one;
  }
  function tkRecDetailBlock(entries, unit) {
    var box = el('<div class="tk-rec-detail" data-rec-detail="1" style="margin:2px 0 7px;'
      + 'padding:7px 10px 8px;border-left:2px solid var(--glass-stroke);background:var(--bg-subtle);'
      + 'border-radius:0 8px 8px 0;font-size:11.5px;line-height:1.60;color:var(--text-secondary)"></div>');
    for (var i = 0; i < entries.length; i++) {
      if (i > 0) {
        box.appendChild(el('<div style="height:1px;background:var(--divider);margin:7px 0"></div>'));
      }
      box.appendChild(tkRecDetailOne(entries[i], unit));
    }
    return box;
  }
  function tkRecCloseDetail(row) {
    var d = row.__tkRecDetail;
    row.__tkRecDetail = null;
    tkRecSetArrow(row, false);
    if (!d) { return; }
    if (d.classList && d.classList.contains('ar-acc')) {
      animateAccordion(d, false);
      setTimeout(function () {
        if (d.parentNode) { d.parentNode.removeChild(d); }
      }, 360);
    } else if (d.parentNode) {
      d.parentNode.removeChild(d);
    }
  }
  /**
   * 给「最近记录」容器绑一次事件委托。
   *   mode = 'todo' → 行上带 data-rec-day，展开这一天的每一笔（含软删除的，方便排障）
   *   mode = 'long' → 行上带 data-rec-id（老数据退回 row.__entry），只展开这一笔
   */
  function tkRecExpandBind(container, mode, getTask, getUnit, onToggleAll) {
    if (!container || container.__tkRecExpandBound) { return; }
    container.__tkRecExpandBound = true;
    container.addEventListener('click', function (ev) {
      var target = ev.target;
      if (!target || !target.closest) { return; }
      /* v0.5.1c：展开 / 收起「全部记录」——优先走 .ar-acc 抽屉过渡，兼容回调降级 */
      var allBtn = target.closest('[data-rec-all]');
      var cutBtn = target.closest('[data-rec-collapse]');
      if (allBtn || cutBtn) {
        var taskA = getTask();
        if (taskA && taskA.id) {
          var expandAll = !!allBtn;
          TK_REC_SHOW_ALL[taskA.id] = expandAll;
          var moreAcc = container.querySelector('[data-rec-more-acc]');
          var toggleEl = allBtn || cutBtn;
          if (moreAcc && toggleEl) {
            if (expandAll) {
              toggleEl.removeAttribute('data-rec-all');
              toggleEl.setAttribute('data-rec-collapse', '1');
              toggleEl.textContent = '收起（只看最近 3 天）';
            } else {
              toggleEl.removeAttribute('data-rec-collapse');
              toggleEl.setAttribute('data-rec-all', '1');
              toggleEl.textContent = toggleEl.getAttribute('data-more-label') || '展开全部记录';
            }
            animateAccordion(moreAcc, expandAll, { reveal: true });
            return;
          }
          if (typeof onToggleAll === 'function') { onToggleAll(); }
        }
        return;
      }
      if (target.closest('button')) { return; }   /* 撤销 / ✕ 删掉不触发展开 */
      var row = target.closest('[data-rec-expand]');
      if (!row || !container.contains(row) || target.closest('.tk-rec-detail')) { return; }
      if (row.__tkRecDetail) { tkRecCloseDetail(row); return; }   /* 再点收起 */
      var task = getTask();
      if (!task) { return; }
      var entries = [];
      if (mode === 'long') {
        if (row.__entry) {
          entries.push(row.__entry);
        } else {
          var id = row.getAttribute('data-rec-id') || '';
          var all = task.entries || [];
          for (var i = 0; i < all.length; i++) {
            if (id && all[i].id === id) { entries.push(all[i]); }
          }
        }
      } else {
        var day = row.getAttribute('data-rec-day') || '';
        var es = task.entries || [];
        for (var j = 0; j < es.length; j++) {
          if (AR.Store.todoEntryDay(es[j]) === day) { entries.push(es[j]); }
        }
        entries.sort(function (a, b) {
          return String(b.at || b.createdAt || '').localeCompare(String(a.at || a.createdAt || ''));
        });
      }
      if (!entries.length) { return; }
      var detail = tkRecDetailBlock(entries, getUnit(task));
      var detailAcc = wrapAccordion(detail, false);
      row.__tkRecDetail = detailAcc;
      row.parentNode.insertBefore(detailAcc, row.nextSibling);
      tkRecSetArrow(row, true);
      animateAccordion(detailAcc, true, { reveal: true });
      if (AR.Bridge && AR.Bridge.haptic) { AR.Bridge.haptic('light', row); }
    });
  }

  /** v0.5.1c：哪些任务点了「展开全部记录」（只存内存，弹窗关掉就复位） */
  var TK_REC_SHOW_ALL = {};

  /** 最近记录（按天倒序，默认 3 行；点一行展开当天详情；底部可展开全部并走统一抽屉动画） */
  function tkRecList(t) {
    /* 按天聚合：同时记条数与金额 —— 有目标单位的任务要显示 +1.6 小时，而不是 +1 次 */
    var hasUnit = !!(t && t.goal && t.goal.unit);
    var unit = hasUnit ? String(t.goal.unit) : '';
    var byDay = {};
    (t.entries || []).forEach(function (e) {
      if (e.deletedAt) { return; }
      var k = AR.Store.todoEntryDay(e);
      if (!k) { return; }
      if (!byDay[k]) { byDay[k] = { n: 0, amt: 0 }; }
      byDay[k].n += 1;
      byDay[k].amt += Number(e.amount) || 0;
    });
    var days = Object.keys(byDay).sort().reverse();
    if (!days.length) { return '<div class="tk-rec"><span class="tk-rn" style="color:var(--text-tertiary)">还没有记录</span></div>'; }
    function amtText(d) {
      var a = Math.round(d.amt * 100) / 100;
      if (!hasUnit) { return '+' + d.n + ' 次'; }
      return '+' + a + ' ' + U.escapeHtml(unit);
    }
    function renderDayRow(k) {
      return '<div class="tk-rec" data-rec-expand="1" data-rec-day="' + U.escapeHtml(k)
        + '" style="cursor:pointer">'
        + tkRecArrowSpan()
        + '<span class="tk-rn">' + tkRelDay(k) + ' · ' + amtText(byDay[k]) + '</span>'
        + '<button class="tk-rx undo" data-reck="' + U.escapeHtml(k) + '">撤销</button></div>';
    }
    var showAll = !!TK_REC_SHOW_ALL[t.id];
    var totalEntries = 0;
    days.forEach(function (k) { totalEntries += byDay[k].n; });
    var html = days.slice(0, 3).map(renderDayRow).join('');
    if (days.length > 3) {
      var extraHtml = days.slice(3).map(renderDayRow).join('');
      var moreLabel = '展开全部记录（' + days.length + ' 天 · ' + totalEntries + ' 笔）';
      html += '<div class="ar-acc' + (showAll ? ' is-open' : '') + '" data-rec-more-acc="1" data-open="'
        + (showAll ? '1' : '0') + '"' + (showAll ? '' : ' hidden') + '><div class="ar-acc-in">'
        + extraHtml + '</div></div>';
      html += '<div class="tk-rech-more" data-more-label="' + U.escapeHtml(moreLabel) + '" '
        + (showAll ? 'data-rec-collapse="1"' : 'data-rec-all="1"') + ' style="cursor:pointer">'
        + (showAll ? '收起（只看最近 3 天）' : moreLabel) + '</div>';
    }
    return html;
  }
  /** 大卡里的一条任务：标题行（含编辑按钮）+ 今天/累计 + 大迷你格 + 展开区 */
  /* ---- 任务详情弹窗（点条目的「展开」） ---- */
  function openTaskDetail(t) {
    var d = new Date();
    var cur = (AR.Store.todoById ? AR.Store.todoById(t.id) : null) || t;
    var body = el('<div class="tkd"></div>');
    tkAnimateExpand(body);

    /**
     * U6：顶部（今天/本周概况 + 累计 + 计划 + 贡献图）抽成**可重入**的 paintTop()。
     *
     * 以前这里只在打开弹窗时画一次，手动添加一笔后只调 paintRecs() —— 顶部的
     * 「今天/本周 x/y」、累计进度条、贡献图全都停在打开那一刻的数字。
     * 现在打完卡 / 撤销一笔都重画这一块；它在输入框**上方**且是独立容器，
     * 所以只重建顶部，输入框不重建、焦点不丢。
     */
    var topBox = el('<div class="tkd-top"></div>');
    function paintTop() {
      var live = (AR.Store.todoById ? AR.Store.todoById(cur.id) : null) || cur;
      var pp = AR.Store.todoProgress(live, d);
      var pi = tkPeriodInfo(live, pp);
      var html = '';
      if (pi) {
        /**
         * U8：休息日（指定星期里没有今天 / 每 N 天没轮到）由 tkPeriodInfo 返回
         * { rest:true, goal:0 }。直拼 x/y 会显示成「今天 0 / 0 次」，像卡住了；
         * 统一走 tkPeriodText —— 它会回「今天不用做」。
         */
        if (pi.rest) {
          html += '<div class="tk-t2row"><span class="tk-t2lab">今天</span>'
            + '<span class="tk-t2dots"></span>'
            + '<span class="tk-t2val">' + tkPeriodText(live, pp) + '</span></div>';
        } else {
          var dn = pi.done, gl = pi.goal;
          var total2 = Math.min(Math.max(gl, dn), 6), dots = '';
          for (var i = 0; i < total2; i++) { dots += '<i class="tk-t2dot' + (i < dn ? '' : ' off') + '"></i>'; }
          html += '<div class="tk-t2row"><span class="tk-t2lab">' + pi.unit + '</span>'
            + '<span class="tk-t2dots">' + dots + (dn > 6 ? '<b class="tk-t2num">' + dn + '</b>' : '') + '</span>'
            + '<span class="tk-t2val"><b>' + pi.unit + ' ' + dn + '</b> / ' + gl + ' 次</span></div>';
        }
      } else {
        html += '<div class="tk-t2row"><span class="tk-t2lab">今天</span>'
          + '<span class="tk-t2dots"><b class="tk-t2num">' + pp.today + '</b></span>'
          + '<span class="tk-t2val">未设计划</span></div>';
      }
      if (pp.hasGoal) {
        html += '<div class="tk-t2row"><span class="tk-t2lab">累计</span>'
          + '<span class="tk-t2track"><span class="tk-t2fill" style="width:' + pp.percent
          + '%;background:' + tkColor(live) + '"></span></span>'
          + '<span class="tk-t2val"><b>' + pp.total + '</b> / ' + pp.target + ' '
          + U.escapeHtml(live.goal.unit || '') + '</span></div>';
      }
      var plan = tkPlanText(live);
      var detailDue = (AR.Store.todoDueInfo && live.due) ? AR.Store.todoDueInfo(live, U.dateKey(d)) : null;
      var detailDueCls = (detailDue && detailDue.isOverdue) ? ' is-over' : ((detailDue && detailDue.isSoon) ? ' is-soon' : '');
      var detailDueHtml = (detailDue && detailDue.label)
        ? ('<span class="tk-ddl' + detailDueCls + '">' + U.escapeHtml(detailDue.label) + '</span>') : '';
      html += '<div class="tkd-line">' + (plan ? ('计划：' + U.escapeHtml(plan)) : '没有计划，随时可记')
        + (pp.hasGoal ? '' : '（未设目标）') + detailDueHtml + '</div>';
      /* 贡献图 */
      html += '<div class="tk-shead">最近 12 周</div>' + tkGhGrid(live);
      topBox.innerHTML = html;
    }
    body.appendChild(topBox);
    paintTop();

    /* 最近记录（可逐笔撤销） */
    /* 「手动添加」放在最近记录上面 */
    body.appendChild(tkCountInput(cur, function () {
      paintTop();             // U6：顶部「今天/本周」+ 累计 + 贡献图同步重算
      paintRecs();
      if (AR.UI.refreshTasks) { AR.UI.refreshTasks(); }
    }));
    body.appendChild(el('<div class="tk-shead">最近记录</div>'));
    var recBox = el('<div class="tkd-recs"></div>');
    /* 点一行展开当天每一笔的详情（事件委托：paintRecs 重画后绑定还在） */
    tkRecExpandBind(recBox, 'todo', function () {
      return (AR.Store.todoById ? AR.Store.todoById(cur.id) : null) || cur;
    }, function (task) {
      return (task && task.goal && task.goal.unit) ? String(task.goal.unit) : '';
    }, function () { paintRecs(); });
    function paintRecs() {
      var live = (AR.Store.todoById ? AR.Store.todoById(cur.id) : null) || cur;
      recBox.innerHTML = tkRecList(live);
      recBox.querySelectorAll('[data-reck]').forEach(function (b) {
        b.addEventListener('click', function (ev) {
          ev.stopPropagation();
          var day = b.getAttribute('data-reck');
          var lastE = tkLatestEntryOfDay(live, day);
          if (!lastE) { return; }
          if (AR.Store.todoRemoveEntry(live.id, lastE.id)) {
            AR.UI.toast('已撤销 ' + tkRelDay(day) + ' 的一笔');
            paintTop();       // U6：撤销也会改变顶部进度，一起重算
            paintRecs();
            if (AR.UI.refreshTasks) { AR.UI.refreshTasks(); }
          }
        });
      });
    }
    paintRecs();
    body.appendChild(recBox);


    openModal({
      title: '任务详情', sub: cur.text || '', body: body, wide: true,
      onResume: function () { paintTop(); paintRecs(); },
      entityAlive: function () {
        var live = AR.Store.todoById ? AR.Store.todoById(cur.id) : null;
        return !!(live && !live.deletedAt);
      },
      actions: [
        { label: '编辑', onClick: function () { openTaskEdit(cur); } },
        {
          label: '删除', kind: 'danger',
          onClick: function () {
            confirmDanger({
              title: '删除这条任务？', sub: cur.text || '',
              text: '任务会进回收站（可恢复），记录也一并保留。',
              okLabel: '删除',
              closeParent: true,
              onOk: function () {
                AR.Store.todoRemove(cur.id);
                if (AR.UI.refreshTasks) { AR.UI.refreshTasks(); }
                toastUndo('已删除：' + (cur.text || ''), '撤销', function () {
                  AR.Store.restore('tasks2', cur.id);
                  if (AR.UI.refreshTasks) { AR.UI.refreshTasks(); }
                }, 5000);
              }
            });
          }
        }
      ]
    });
  }
  /** 任务大卡长按打卡：90ms 起手缓冲后铺开浅主题色进度条，按满 520ms 触发打卡 */
  function tkBindHoldPunch(line, onCommit) {
    var graceTimer = null, fireTimer = null, clearTimer = null;
    var moved = false, sx = 0, sy = 0;
    function cancelHold() {
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
      if (fireTimer) { clearTimeout(fireTimer); fireTimer = null; }
      line.classList.remove('tk-holding');
    }
    line.addEventListener('pointerdown', function (e) {
      if (e.button) { return; }
      if (e.target && e.target.closest && e.target.closest('.tk-edit-btn, .tk-exp-btn')) { return; }
      moved = false; sx = e.clientX || 0; sy = e.clientY || 0;
      line.__lpFired = false;
      if (clearTimer) { clearTimeout(clearTimer); clearTimer = null; }
      cancelHold();
      graceTimer = setTimeout(function () {
        graceTimer = null;
        if (moved) { return; }
        line.classList.add('tk-holding');
        fireTimer = setTimeout(function () {
          fireTimer = null;
          if (moved) { line.classList.remove('tk-holding'); return; }
          line.__lpFired = true;
          setTimeout(function () { line.__lpFired = false; }, 450);
          AR.Bridge.haptic('medium', line);
          onCommit();
          clearTimer = setTimeout(function () {
            clearTimer = null;
            line.classList.remove('tk-holding');
          }, 120);
        }, 520);
      }, 90);
    });
    line.addEventListener('pointermove', function (e) {
      if (!graceTimer && !fireTimer) { return; }
      if (Math.abs((e.clientX || 0) - sx) > 8 || Math.abs((e.clientY || 0) - sy) > 8) {
        moved = true;
        cancelHold();
      }
    });
    line.addEventListener('pointerup', cancelHold);
    line.addEventListener('pointercancel', cancelHold);
    line.addEventListener('pointerleave', cancelHold);
    line.addEventListener('contextmenu', function (e) {
      if (!(e.target && e.target.closest && e.target.closest('.tk-edit-btn, .tk-exp-btn'))) {
        e.preventDefault();
      }
    });
  }
  function tkTaskLine(t, d) {
    d = d || new Date();
    var p = AR.Store.todoProgress(t, d);
    var hasGoal = p.hasGoal;
    var pct = hasGoal ? p.percent : (p.periodGoal ? Math.round(Math.min(1, p.periodDone / p.periodGoal) * 100) : 0);
    var need = (t.cadence && t.cadence.type !== 'unlimited') ? (t.cadence.times || 1) : 0;

    var dueLineInfo = (AR.Store.todoDueInfo && t.due) ? AR.Store.todoDueInfo(t, U.dateKey(d)) : null;
    var dueLineCls = (dueLineInfo && dueLineInfo.isOverdue) ? ' is-over' : ((dueLineInfo && dueLineInfo.isSoon) ? ' is-soon' : '');
    var dueLineBadge = (dueLineInfo && dueLineInfo.label)
      ? '<span class="tk-ddl' + dueLineCls + '">' + U.escapeHtml(dueLineInfo.label) + '</span>' : '';
    var doneLineBadge = p.goalReached ? '<span class="tk-badge is-goal">已达标</span>'
      : (p.done ? '<span class="tk-badge">本期已达成</span>' : '');
    var archBtnHtml = p.goalReached ? '<button class="tk-arch-btn" type="button">归档</button>' : '';
    var headTagsHtml = (dueLineBadge || doneLineBadge)
      ? ('<span class="tk-t2inline-tags">' + dueLineBadge + doneLineBadge + '</span>') : '';
    var html = '<div class="tk-line" style="position:relative">'
      + '<div class="tk-t2head">'
      + '<span class="tk-t2ico">' + tkIcoHtml() + '</span>'
      + '<span class="tk-t2name">' + U.escapeHtml(t.text) + '</span>'
      + headTagsHtml
      + '<span class="tk-t2right">'
      + archBtnHtml
      + '<button class="tk-edit-btn" type="button"><i>✎</i>编辑</button>'
      + '<button class="tk-exp-btn" type="button">'
      + '<em>详情</em><i>›</i></button></span></div>';

    /* 今天：有计划 → 进度点；没计划 → 只报次数（沿用旧长期任务的样子） */
    /* 周期词：有计划按 今天/本周 显示，没计划只报今天的次数 */
    var pi2 = tkPeriodInfo(t, p);
    if (pi2) {
      /* U8：休息日显示「今天不用做」，不要拼成「今天 0 / 0 次」 */
      if (pi2.rest) {
        html += '<div class="tk-t2row"><span class="tk-t2lab">今天</span>'
          + '<span class="tk-t2dots"></span>'
          + '<span class="tk-t2val">' + tkPeriodText(t, p) + '</span></div>';
      } else {
        var dn = pi2.done, gl = pi2.goal;
        var total2 = Math.min(Math.max(gl, dn), 6);
        var dots = '';
        for (var i = 0; i < total2; i++) { dots += '<i class="tk-t2dot' + (i < dn ? '' : ' off') + '"></i>'; }
        html += '<div class="tk-t2row"><span class="tk-t2lab">' + pi2.unit + '</span>'
          + '<span class="tk-t2dots">' + dots + (dn > 6 ? '<b class="tk-t2num">' + dn + '</b>' : '') + '</span>'
          + '<span class="tk-t2val"><b>' + pi2.unit + ' ' + dn + '</b> / ' + gl + ' 次</span></div>';
      }
    } else {
      html += '<div class="tk-t2row"><span class="tk-t2lab">今天</span>'
        + '<span class="tk-t2dots"><b class="tk-t2num">' + p.today + '</b></span>'
        + '<span class="tk-t2val">未设计划</span></div>';
    }
    /* 累计：有目标 → 进度条 */
    if (hasGoal) {
      html += '<div class="tk-t2row"><span class="tk-t2lab">累计</span>'
        + '<span class="tk-t2track"><span class="tk-t2fill" style="width:' + pct + '%;background:' + tkColor(t) + '"></span></span>'
        + '<span class="tk-t2val"><b>' + p.total + '</b> / ' + p.target + ' ' + U.escapeHtml(t.goal.unit || '') + '</span></div>';
    }
    /* 大迷你格：常驻 */
    html += tkMiniGrid(t);
    html += '</div>';   /* 收尾 .tk-line（不再内联展开，改用详情弹窗） */

    var line = el(html);
    var headEl = line.querySelector('.tk-t2head');

    /* 任务模块内禁用左右划，改为长按打卡（带浅主题色背景进度条） */
    tkBindHoldPunch(line, function () { tkPunch(t); });

    /* 点标题行 / 点「详情 ›」按钮 → 详细信息弹窗 */
    headEl.addEventListener('click', function (ev) {
      if (line.__lpFired || headEl.__lpFired) {
        line.__lpFired = false; headEl.__lpFired = false;
        return;
      }
      if (ev.target.closest && (ev.target.closest('.tk-edit-btn') || ev.target.closest('.tk-arch-btn'))) { return; }
      AR.Bridge.haptic('light', ev.currentTarget);
      openTaskDetail(t);
    });
    var archBtn = line.querySelector('.tk-arch-btn');
    if (archBtn) {
      archBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        AR.Bridge.haptic('medium', archBtn);
        AR.Store.todoUpsert({ id: t.id, archived: true });
        if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); }
        AR.UI.refreshTasks();
        toastUndo('已归档：' + (t.text || ''), '撤销', function () {
          AR.Store.todoUpsert({ id: t.id, archived: false });
          if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); }
          AR.UI.refreshTasks();
        }, 6000);
      });
    }
    var expBtn = line.querySelector('.tk-exp-btn');
    if (expBtn) {
      expBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (line.__lpFired || headEl.__lpFired) {
          line.__lpFired = false; headEl.__lpFired = false;
          return;
        }
        AR.Bridge.haptic('light', expBtn);
        openTaskDetail(t);
      });
    }
    line.querySelector('.tk-edit-btn').addEventListener('click', function (ev) {
      ev.stopPropagation();
      AR.Bridge.haptic('light', ev.currentTarget);
      openTaskEdit(t);
    });
    return line;
  }

  /* ══════════ 任务编辑页 ══════════
     顺序：做什么 → 目标（默认让用户设）→ 计划（可选，直接给选项，不要开关）。 */
  var tkSegAnimate = false;
  function tkSyncSegPills(animate) {
    var card = document.getElementById('modalCard');
    if (!card) { return; }
    var go = function () {
      var segs = card.querySelectorAll('.segmented');
      for (var i = 0; i < segs.length; i++) { try { syncSegPill(segs[i], !!animate); } catch (e) { } }
    };
    if (typeof requestAnimationFrame === 'function') { requestAnimationFrame(go); } else { go(); }
  }
  /* ══════════ 任务的提醒设置（v0.5.1） ══════════
     静音 / 只在没完成时提醒 / 自定义时间点（最多 3 个）。
     写回**一律**走 AR.Store.notifOverrides() 交出来的那个对象：
     它已补齐 courses / tasks / taskDates / eventTypes，往 .tasks[id] 上挂字段，
     别的任务、别的课程类型的覆盖项一个都不会丢。
     不要自己读 settings 再整体替换 —— 那样会把别人的覆盖项覆盖成空。 */
  var TK_TASK_TIMES_MAX = 3;
  function tkTaskNotifBlock(t) {
    var box = el('<div></div>');
    /* el() 只取第一个根节点，所以标题和说明分两次 append */
    box.appendChild(el('<div class="field-label" style="margin-top:16px">提醒</div>'));
    box.appendChild(el('<p class="muted" style="margin:6px 0 0;font-size:12px">'
      + '不设时间点 = 跟着「每日提醒」的汇总走；设了就额外在这些点单独提醒这个任务。</p>'));
    var nf = AR.Store.taskNotif(t.id);
    var mute = nf.mute === true;
    var only = nf.onlyWhenPending !== false;
    function normTimes(list) {
      var out = (AR.Reminders && AR.Reminders.normTimes) ? AR.Reminders.normTimes(list) : list;
      return (out || []).slice(0, TK_TASK_TIMES_MAX);
    }
    var draft = normTimes(nf.times);
    /* 存盘：只碰 .tasks[t.id] 这一个格子 */
    function save() {
      var o = AR.Store.notifOverrides();
      var rec = o.tasks[t.id] || (o.tasks[t.id] = {});
      rec.times = normTimes(draft);
      rec.mute = !!mute;
      rec.onlyWhenPending = !!only;
      AR.Store.save(true);
      if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); }
    }
    function switchRow(label, checked, onChange) {
      var row = el('<div class="row gap" style="align-items:center;justify-content:space-between;margin-top:8px">'
        + '<span style="font-size:13px">' + U.escapeHtml(label) + '</span>'
        + '<label class="switch sm"><input type="checkbox"' + (checked ? ' checked' : '') + '>'
        + '<span class="track"></span><span class="knob"></span></label></div>');
      row.querySelector('input').addEventListener('change', function (ev) {
        AR.Bridge.haptic('light', row);
        onChange(ev.currentTarget.checked);
      });
      return row;
    }
    box.appendChild(switchRow('静音这个任务的提醒', mute, function (v) { mute = v; save(); }));
    box.appendChild(switchRow('只在没完成时提醒', only, function (v) { only = v; save(); }));
    box.appendChild(el('<div class="field-label" style="margin-top:12px">自定义时间点</div>'));
    var listBox = el('<div></div>');
    function paintTimes() {
      listBox.innerHTML = '';
      for (var i = 0; i < draft.length; i++) {
        (function (idx) {
          var row = el('<div class="row gap" style="align-items:center;margin-top:6px">'
            + '<input class="input" type="time" style="flex:0 0 118px">'
            + '<button class="chip-btn" type="button">×</button></div>');
          var inp = row.querySelector('input');
          inp.value = draft[idx] || '';
          inp.addEventListener('change', function () {
            draft[idx] = inp.value || '';
            save();
          });
          row.querySelector('button').addEventListener('click', function () {
            AR.Bridge.haptic('light', listBox);
            draft.splice(idx, 1);
            save();
            paintTimes();
          });
          listBox.appendChild(row);
        })(i);
      }
      if (AR.Pickers && AR.Pickers.enhance) {
        try { AR.Pickers.enhance(listBox); } catch (ePk2) { }
      }
      var foot = el('<div class="row gap" style="align-items:center;margin-top:8px"></div>');
      var addBtn = el('<button class="chip-btn" type="button">+ 添加时间</button>');
      addBtn.addEventListener('click', function () {
        if (draft.length >= TK_TASK_TIMES_MAX) { toast('最多 ' + TK_TASK_TIMES_MAX + ' 个时间点'); return; }
        AR.Bridge.haptic('light', addBtn);
        draft.push('');
        paintTimes();
      });
      foot.appendChild(addBtn);
      if (draft.length >= TK_TASK_TIMES_MAX) {
        foot.appendChild(el('<span class="muted" style="font-size:12px">最多 ' + TK_TASK_TIMES_MAX + ' 个</span>'));
      }
      listBox.appendChild(foot);
    }
    paintTimes();
    box.appendChild(listBox);
    return box;
  }
  function openTaskEdit(t) {
    var isNew = !t;
    var src = t || { text: '', colorKey: '#5B8DEF', cadence: null, goal: null, due: '' };
    var draft = {
      text: src.text || '',
      colorKey: src.colorKey || '#5B8DEF',
      due: src.due || '',
      goal: src.goal ? { target: src.goal.target, unit: src.goal.unit || '' } : null,
      cadence: (src.cadence && src.cadence.type && src.cadence.type !== 'unlimited') ? {
        type: src.cadence.type, times: src.cadence.times || 1,
        intervalDays: src.cadence.intervalDays || 2,
        weekdays: (src.cadence.weekdays || [1, 2, 3, 4, 5]).slice()
      } : null
    };
    var body = el('<div></div>');
    var wrap = el('<div id="tkEditWrap"></div>');
    function stepper(val, lo, hi, onChange) {
      var row = el('<div class="row gap" style="align-items:center;margin-top:8px"></div>');
      var minus = el('<button class="chip-btn" type="button">−</button>');
      var valEl = el('<span style="min-width:44px;text-align:center;font-weight:650">' + val + '</span>');
      var plus = el('<button class="chip-btn" type="button">＋</button>');
      minus.addEventListener('click', function () { val = Math.max(lo, val - 1); valEl.textContent = val; onChange(val); });
      plus.addEventListener('click', function () { val = Math.min(hi, val + 1); valEl.textContent = val; onChange(val); });
      row.appendChild(minus); row.appendChild(valEl); row.appendChild(plus);
      return row;
    }
    function paint() {
      wrap.innerHTML = '';
      wrap.appendChild(el('<div class="field"><label class="field-label">做什么</label>'
        + '<input class="input" id="tkText" placeholder="例如：背 50 个单词" value="'
        + U.escapeHtml(draft.text) + '"></div>'));
      var curHex = U.colorHex(draft.colorKey || '#5B8DEF');
      var isCustomHex = /^#[0-9a-fA-F]{6}$/.test(String(draft.colorKey || ''));
      wrap.appendChild(el('<div class="field-label">颜色</div>'));
      var sw = el('<div class="row gap" style="flex-wrap:wrap;margin:2px 0 6px"></div>');
      (U.PALETTE || []).forEach(function (c) {
        var b = el('<button type="button" class="swatch' + (c.key === draft.colorKey ? ' active' : '')
          + '" title="' + U.escapeHtml(c.name) + '" style="background:' + c.hex + '"></button>');
        b.addEventListener('click', function () { draft.colorKey = c.key; paint(); });
        sw.appendChild(b);
      });
      /* 自定义颜色（色盘）：存 #RRGGBB，和调色板走同一套 colorKey */
      var tkCustom = el('<button type="button" class="swatch custom' + (isCustomHex ? ' active' : '')
        + '" title="自定义" style="background:' + AR.Util.cssColor(curHex) + '"></button>');
      tkCustom.addEventListener('click', function () {
        openColorPicker(curHex, function (hex) { draft.colorKey = hex; paint(); });
      });
      sw.appendChild(tkCustom);
      wrap.appendChild(sw);
      var tkCp = el('<button class="btn color-open" type="button" style="margin-top:4px">'
        + '<span class="co-dot" style="background:' + AR.Util.cssColor(curHex) + '"></span>打开色盘</button>');
      tkCp.addEventListener('click', function () {
        openColorPicker(curHex, function (hex) { draft.colorKey = hex; paint(); });
      });
      wrap.appendChild(tkCp);
      /* ① 目标（默认让用户设） */
      /* 目标：两档滑块 —— 不做目标 / 设置总目标（选后者才展开输入框） */
      wrap.appendChild(el('<div class="field-label" style="margin-top:12px">目标</div>'));
      var gseg = el('<div class="segmented" data-segkey="tk-edit-goal" style="margin-top:6px"></div>');
      [{ k: 'off', t: '不做目标' }, { k: 'on', t: '设置总目标' }].forEach(function (o) {
        var gOn = (o.k === 'on') === !!draft.goal;
        var gb = el('<button class="seg' + (gOn ? ' active' : '') + '" type="button">' + o.t + '</button>');
        gb.addEventListener('click', function () {
          tkSegAnimate = true;
          draft.goal = (o.k === 'on') ? (draft.goal || { target: 100, unit: '页' }) : null;
          paint();
        });
        gseg.appendChild(gb);
      });
      wrap.appendChild(gseg);

      if (draft.goal) {
        wrap.appendChild(el('<div class="row gap" style="margin-top:8px">'
          + '<input class="input" type="number" id="tkTarget" min="1" style="width:96px" value="' + (draft.goal.target || 1) + '">'
          + '<input class="input" id="tkUnit" placeholder="单位：页 / 小时 / 公里" value="' + U.escapeHtml(draft.goal.unit || '') + '">'
          + '</div>'));
      } else {
        wrap.appendChild(el('<p class="muted" style="margin:8px 0 0;font-size:12px">不做目标：只打卡，不显示累计进度。</p>'));
      }
      /* ② 计划（可选；直接给选项，不要开关） */
      wrap.appendChild(el('<div class="field-label" style="margin-top:14px">计划（可选）'
        + '<span class="muted" style="font-weight:400"> — 设了就显示今天进度，做满折进「已完成」</span></div>'));
      var seg = el('<div class="segmented" data-segkey="tk-edit-plan" style="margin-top:6px"></div>');
      [{ k: 'none', t: '不做计划' }, { k: 'daily', t: '每天' }, { k: 'weekdays', t: '指定星期' },
       { k: 'weekly', t: '每周' }, { k: 'everyN', t: '每 N 天' }].forEach(function (o) {
        var cur = draft.cadence ? draft.cadence.type : 'none';
        var b = el('<button class="seg' + (cur === o.k ? ' active' : '') + '" type="button">' + o.t + '</button>');
        b.addEventListener('click', function () {
          tkSegAnimate = true;
          if (o.k === 'none') { draft.cadence = null; }
          else if (!draft.cadence) { draft.cadence = { type: o.k, times: 1, intervalDays: 2, weekdays: [1, 3, 5] }; }
          else { draft.cadence.type = o.k; }
          if (o.k === 'weekdays' && draft.cadence && !(draft.cadence.weekdays || []).length) {
            draft.cadence.weekdays = [1, 3, 5];
          }
          paint();
        });
        seg.appendChild(b);
      });
      wrap.appendChild(seg);
      if (draft.cadence) {
        wrap.appendChild(el('<div class="field-label" style="margin-top:10px">'
          + (draft.cadence.type === 'weekly' ? '每周做几次' : '每天做几次') + '</div>'));
        wrap.appendChild(stepper(draft.cadence.times || 1, 1, 30, function (v) { draft.cadence.times = v; }));
        if (draft.cadence.type === 'everyN') {
          wrap.appendChild(el('<div class="field-label" style="margin-top:10px">每几天</div>'));
          wrap.appendChild(stepper(draft.cadence.intervalDays || 2, 1, 30, function (v) { draft.cadence.intervalDays = v; }));
        }
        if (draft.cadence.type === 'weekdays') {
          wrap.appendChild(el('<div class="field-label" style="margin-top:10px">指定星期几</div>'));
          var wdRow = el('<div class="row gap" style="flex-wrap:wrap;margin-top:4px"></div>');
          for (var w = 1; w <= 7; w++) {
            (function (wn) {
              var on = (draft.cadence.weekdays || []).indexOf(wn) >= 0;
              /* 必须用 .active：.chip-btn 上只有 .active 有样式（写 .primary 是不生效的） */
              var b = el('<button type="button" class="chip-btn' + (on ? ' active' : '') + '">'
                + U.WEEKDAY_NAMES[wn].replace('周', '') + '</button>');
              b.addEventListener('click', function () {
                var i = draft.cadence.weekdays.indexOf(wn);
                if (i >= 0) { if (draft.cadence.weekdays.length > 1) { draft.cadence.weekdays.splice(i, 1); } }
                else { draft.cadence.weekdays.push(wn); }
                draft.cadence.weekdays.sort();
                paint();
              });
              wdRow.appendChild(b);
            })(w);
          }
          wrap.appendChild(wdRow);
        }
      } else {
        wrap.appendChild(el('<p class="muted" style="margin:8px 0 0;font-size:12px">'
          + '不做计划：想记就记，不会自动进「已完成」，今日卡上只显示累计进度。</p>'));
      }
      /* ③ 截止日期 DDL（可选；开启才展开日期框与快选） */
      wrap.appendChild(el('<div class="field-label" style="margin-top:14px">截止日期（DDL · 可选）</div>'));
      var dseg = el('<div class="segmented" data-segkey="tk-edit-due" style="margin-top:6px"></div>');
      [{ k: 'off', t: '无截止' }, { k: 'on', t: '设置 DDL' }].forEach(function (o) {
        var dOn = (o.k === 'on') === !!draft.due;
        var db = el('<button class="seg' + (dOn ? ' active' : '') + '" type="button">' + o.t + '</button>');
        db.addEventListener('click', function () {
          tkSegAnimate = true;
          draft.due = (o.k === 'on') ? (draft.due || U.dateKey(U.addDays(new Date(), 3))) : '';
          paint();
        });
        dseg.appendChild(db);
      });
      wrap.appendChild(dseg);
      if (draft.due) {
        var dueRow = el('<div class="tk-due-row" style="margin-top:8px">'
          + '<input class="input" type="date" id="tkDue" value="' + U.escapeHtml(draft.due) + '">'
          + '<div class="row gap" style="flex-wrap:wrap;margin-top:6px"></div></div>');
        var qWrap = dueRow.querySelector('.row');
        var today0 = new Date();
        var sunOff = (7 - U.weekdayOf(today0)) % 7;
        [
          { t: '今天', d: 0 },
          { t: '明天', d: 1 },
          { t: '3 天后', d: 3 },
          { t: '本周日', d: sunOff }
        ].forEach(function (qc) {
          var kVal = U.dateKey(U.addDays(today0, qc.d));
          var qb = el('<button type="button" class="chip-btn' + (draft.due === kVal ? ' active' : '') + '">' + qc.t + '</button>');
          qb.addEventListener('click', function () {
            draft.due = kVal;
            paint();
          });
          qWrap.appendChild(qb);
        });
        wrap.appendChild(dueRow);
        var di = dueRow.querySelector('#tkDue');
        if (di) {
          di.addEventListener('change', function () { draft.due = String(di.value || ''); });
          di.addEventListener('input', function () { draft.due = String(di.value || ''); });
        }
      }
      var ti = wrap.querySelector('#tkText');
      ti.addEventListener('input', function () { draft.text = ti.value; });
      var gt = wrap.querySelector('#tkTarget');
      if (gt) {
        var syncGoalTarget = function () { if (draft.goal) { draft.goal.target = Math.max(1, Number(gt.value) || 1); } };
        gt.addEventListener('input', syncGoalTarget);
        gt.addEventListener('change', syncGoalTarget);
      }
      var gu = wrap.querySelector('#tkUnit');
      if (gu) { gu.addEventListener('input', function () { if (draft.goal) { draft.goal.unit = gu.value || ''; } }); }
      if (AR.Pickers && AR.Pickers.enhance) {
        try { AR.Pickers.enhance(wrap); } catch (ePk) { }
      }
      if (wrap.isConnected) {
        var animNow = tkSegAnimate;
        tkSegAnimate = false;
        var wSegs = wrap.querySelectorAll('.segmented');
        for (var si = 0; si < wSegs.length; si++) {
          try { syncSegPill(wSegs[si], !!animNow); } catch (eSg) { }
        }
      } else {
        tkSegAnimate = false;
      }
    }
    paint();
    body.appendChild(wrap);
    /* 编辑页也看最近记录（仅已有任务；可逐笔撤销） */
    if (!isNew) {
      /* 「手动添加」放在最近记录上面：输入与结果紧挨着 */
      body.appendChild(tkCountInput(src, function () {
        paintRecs();
        if (AR.UI.refreshTasks) { AR.UI.refreshTasks(); }
      }));
      var recBox = el('<div class="tk-edit-recs"></div>');
      /* 编辑页的最近记录同样支持点行展开（与详情弹窗共用一套委托逻辑） */
      tkRecExpandBind(recBox, 'todo', function () {
        return AR.Store.todoById(src.id) || src;
      }, function (task) {
        return (task && task.goal && task.goal.unit) ? String(task.goal.unit) : '';
      }, function () { paintRecs(); });
      function paintRecs() {
        var cur = AR.Store.todoById(src.id) || src;
        recBox.innerHTML = '<div class="tk-edit-rech">最近记录</div>' + tkRecList(cur);
        recBox.querySelectorAll('[data-reck]').forEach(function (b) {
          b.addEventListener('click', function (ev) {
            ev.stopPropagation();
            var day = b.getAttribute('data-reck');
            var lastEntry = tkLatestEntryOfDay(cur, day);
            if (!lastEntry) { return; }
            if (AR.Store.todoRemoveEntry(cur.id, lastEntry.id)) {
              AR.UI.toast('已撤销 ' + tkRelDay(day) + ' 的一笔');
              paintRecs();
              if (AR.UI.refreshTasks) { AR.UI.refreshTasks(); }
            }
          });
        });
      }
      paintRecs();
      body.appendChild(recBox);
      /* 提醒放在弹窗内容最末（新建时还没有 id，存不了覆盖项，所以只在编辑时出现） */
      body.appendChild(tkTaskNotifBlock(src));
    }
    var acts = [{
      label: isNew ? '创建' : '保存', kind: 'primary',
      onClick: function (close) {
        var txt = (draft.text || '').trim();
        if (!txt) { toast('先写"做什么"'); return; }
        var t2 = AR.Store.todoUpsert({
          id: isNew ? null : src.id,
          text: txt, colorKey: draft.colorKey,
          cadence: draft.cadence, goal: draft.goal, due: draft.due || ''
        });
        if (!isNew && t2) { t2.aside = null; }
        AR.Store.save(true);
        close();
        AR.UI.refreshTasks();
        toast(isNew ? ('已创建：' + txt) : '已保存');
      }
    }];
    if (!isNew) {
      acts.unshift({
        label: '删除', kind: 'danger',
        onClick: function () {
          confirmDanger({
            title: '删除这条任务？', sub: src.text || '',
            text: '任务会进回收站（可恢复），它的记录也一并保留。',
            okLabel: '删除',
            closeParent: true,
            onOk: function () {
              AR.Store.todoRemove(src.id);
              AR.UI.refreshTasks();
              toastUndo('已删除：' + (src.text || ''), '撤销', function () {
                AR.Store.restore('tasks2', src.id);
                AR.UI.refreshTasks();
              }, 5000);
            }
          });
        }
      });
    }
    openModal({
      title: isNew ? '新建任务' : '编辑任务',
      sub: tkRuleText(src),
      body: body, wide: true, actions: acts
    });
  }
})();
