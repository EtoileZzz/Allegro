/* ──────────────────────────────────────────────────────────────
   Allegro · 今日页三栏布局变形与 FLIP 引擎（AR.ZoneMorph）

   全 GPU 合成线程 WAAPI 锁步引擎（0 每帧 JS rAF / 0 每帧重排重绘）：
     1) snapshot()      —— 读取三栏当前真实视觉矩形（支持中途打断无缝接续）
     2) prepareTarget() —— 摘出旧内容/幽灵层、清理上轮动画、先把三栏落到目标尺寸，
                           保证随后的 renderToday() 直接按目标宽高渲染表格与 .day-pill
     3) animate()       —— 三栏采用 Max-Box + .zone-inner 精确偏移反缩放 WAAPI；
                           周表全元素共享 FLIP、卡片 Box-Scale + 预采样 2D Counter-Scale
                           / 右贴边 / 进度条拉伸与 .zone-ring 全部由 GPU 合成线程驱动
     4) finishBatch()   —— 收尾取消 WAAPI、恢复内联样式、写定最终几何（单次强制回流）
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

  var ZONE_IDS = { week: 'zoneWeek', today: 'zoneToday', next: 'zoneNext' };
  var morphSeq = 0;
  var activeRun = null;

  function byId(id) {
    return document.getElementById(id);
  }

  function sameRect(a, b) {
    return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
      && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5;
  }

  function clamp01(t) {
    return t <= 0 ? 0 : (t >= 1 ? 1 : t);
  }

  function easeOutCubic(t) {
    var v = 1 - clamp01(t);
    return 1 - v * v * v;
  }

  function easeInQuad(t) {
    var v = clamp01(t);
    return v * v;
  }

  function mainEase(easeName, u) {
    var c = clamp01(u);
    if (c <= 0) { return 0; }
    if (c >= 1) { return 1; }
    return (AR.Motion && AR.Motion.cubicAt)
      ? AR.Motion.cubicAt(easeName, c)
      : easeOutCubic(c);
  }

  function glassOf(node) {
    var k = node && node.firstElementChild;
    return (k && k.classList && k.classList.contains('zone-glass')) ? k : null;
  }

  var EASE_OUT_CUBIC_CSS = 'cubic-bezier(0.33, 1, 0.68, 1)';
  var EASE_IN_QUAD_CSS = 'cubic-bezier(0.11, 0, 0.5, 0)';

  function stopActiveRun() {
    if (!activeRun) { return; }
    activeRun.finished = true;
    if (activeRun.timer) {
      try { clearTimeout(activeRun.timer); } catch (e) { }
      activeRun.timer = 0;
    }
    activeRun = null;
  }

  function cancelNodeAnims(node) {
    if (!node || !node.__morphAnims) { return; }
    var list = node.__morphAnims;
    for (var i = 0; i < list.length; i++) {
      try {
        list[i].onfinish = null;
        list[i].cancel();
      } catch (e) { }
    }
    node.__morphAnims = null;
  }

  function trackAnim(node, anim) {
    if (!node || !anim) { return anim; }
    if (!node.__morphAnims) { node.__morphAnims = []; }
    node.__morphAnims.push(anim);
    return anim;
  }

  function sampleEase(easeName, steps) {
    var vals = [];
    for (var i = 0; i <= steps; i++) {
      vals.push(mainEase(easeName, i / steps));
    }
    return vals;
  }

  function buildCounterScaleFrames(sx0, sy0, sx1, sy1, padL, padT, easeVals) {
    var kf = [];
    var n = easeVals.length - 1;
    for (var i = 0; i <= n; i++) {
      var e = easeVals[i];
      var curSx = Math.max(0.05, sx0 + (sx1 - sx0) * e);
      var curSy = Math.max(0.05, sy0 + (sy1 - sy0) * e);
      var invX = 1 / curSx;
      var invY = 1 / curSy;
      var tx = padL * (invX - 1);
      var ty = padT * (invY - 1);
      kf.push({
        offset: i / n,
        transform: 'translate3d(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px,0) scale(' + invX.toFixed(5) + ',' + invY.toFixed(5) + ')'
      });
    }
    return kf;
  }

  function buildHeadShiftFrames(startDx, maxLeft, easeVals) {
    var kf = [];
    var n = easeVals.length - 1;
    for (var i = 0; i <= n; i++) {
      var rawDx = startDx * (1 - easeVals[i]);
      if (rawDx < 0 && maxLeft != null) {
        rawDx = -Math.min(-rawDx, maxLeft);
      }
      kf.push({ offset: i / n, transform: 'translate3d(' + rawDx.toFixed(2) + 'px,0,0)' });
    }
    return kf;
  }

  function buildCardCsFrames(sx0, sy0, keepX, keepY, pinRight, cardW, minPinOx, easeVals) {
    var kf = [];
    var n = easeVals.length - 1;
    for (var i = 0; i <= n; i++) {
      var e = easeVals[i];
      var curSx = Math.max(0.05, sx0 + (1 - sx0) * e);
      var curSy = Math.max(0.05, sy0 + (1 - sy0) * e);
      var cInvX = keepX ? '1' : (1 / curSx).toFixed(5);
      var cInvY = keepY ? '1' : (1 / curSy).toFixed(5);
      var tr = 'scale(' + cInvX + ',' + cInvY + ')';
      if (pinRight) {
        var pinDx = cardW * (curSx - 1);
        if (pinDx < 0 && minPinOx > 0) {
          pinDx = Math.max(-(minPinOx - 8), pinDx);
        }
        tr += ' translateX(' + pinDx.toFixed(2) + 'px)';
      }
      kf.push({ offset: i / n, transform: tr });
    }
    return kf;
  }

  function buildRightPinFrames(sx0, cardW, minPinOx, easeVals) {
    var kf = [];
    var n = easeVals.length - 1;
    for (var i = 0; i <= n; i++) {
      var curSx = Math.max(0.05, sx0 + (1 - sx0) * easeVals[i]);
      var pinDx = cardW * (curSx - 1);
      if (pinDx < 0 && minPinOx > 0) {
        pinDx = Math.max(-(minPinOx - 8), pinDx);
      }
      kf.push({ offset: i / n, transform: 'translateX(' + pinDx.toFixed(2) + 'px)' });
    }
    return kf;
  }

  function buildStretchXFrames(sx0, easeVals) {
    var kf = [];
    var n = easeVals.length - 1;
    for (var i = 0; i <= n; i++) {
      var curSx = Math.max(0.05, sx0 + (1 - sx0) * easeVals[i]);
      kf.push({ offset: i / n, transform: 'scaleX(' + curSx.toFixed(5) + ')' });
    }
    return kf;
  }

  function runHasNode(node) {
    if (!activeRun || !activeRun.jobs || !node) { return false; }
    for (var i = 0; i < activeRun.jobs.length; i++) {
      if (activeRun.jobs[i].node === node) { return true; }
    }
    return false;
  }

  /**
   * 采集栏内共享元素 [data-fk] 坐标（相对 .zone border-box 左上角）。
   * 若存在整张周表 wk-table，仅采集 wk-table 本身，跳过内部子课程块；
   * 同时跳过嵌套在其他 [data-fk] 内的子元素，避免父子双重动画互相叠加。
   */
  function collectZoneFks(node, zoneRect) {
    var map = {};
    if (!node || !node.querySelector || !zoneRect) { return map; }
    var bodyEl = node.querySelector('.zone-body');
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
    for (var i = 0; i < els.length && count < 96; i++) {
      var elNode = els[i];
      var key = elNode.getAttribute('data-fk');
      if (!key || Object.prototype.hasOwnProperty.call(map, key)) { continue; }
      var nested = false;
      var anc = elNode.parentNode;
      while (anc && anc !== bodyEl && anc !== node) {
        if (anc.hasAttribute && anc.hasAttribute('data-fk')) { nested = true; break; }
        anc = anc.parentNode;
      }
      if (nested) { continue; }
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

  /** 采集「本周概览」可视区内的全套共享元素（课块 + 顶部事件条 + 日期表头 + 月份/事件标 + 可见节次列） */
  function collectWeekBlocks(node, zoneRect) {
    var map = {};
    if (!node || !node.querySelector || !zoneRect) { return map; }
    var body = node.querySelector('.zone-body');
    if (!body) { return map; }
    var br = body.getBoundingClientRect();
    function inView(er) {
      return er.width > 0 && er.height > 0
        && er.right > br.left + 2 && er.left < br.right - 2
        && er.bottom > br.top + 2 && er.top < br.bottom - 2;
    }
    var i, elNode, er, key;

    // 1) 课程色块与有时间日程块（放开上限至 80）
    var blocks = body.querySelectorAll('.mg-block[data-fk^="wk-"], .wt-block[data-fk^="wk-"]');
    var bCount = 0;
    for (i = 0; i < blocks.length && bCount < 80; i++) {
      elNode = blocks[i];
      key = elNode.getAttribute('data-fk');
      if (!key || Object.prototype.hasOwnProperty.call(map, key)) { continue; }
      er = elNode.getBoundingClientRect();
      if (!inView(er)) { continue; }
      map[key] = {
        el: elNode, els: [elNode], mode: 'morph',
        x: er.left - zoneRect.left, y: er.top - zoneRect.top,
        w: er.width, h: er.height
      };
      bCount++;
    }

    // 2) 顶部事件条（跨天迷你块合并外接矩形，同时保存各分段矩形避免中途重读）
    var evChips = body.querySelectorAll('.ev-chip.mini[data-fk^="wk-ev-"], .ev-chip.ev-span[data-fk^="wk-ev-"]');
    for (i = 0; i < evChips.length; i++) {
      elNode = evChips[i];
      key = elNode.getAttribute('data-fk');
      if (!key) { continue; }
      er = elNode.getBoundingClientRect();
      if (!inView(er)) { continue; }
      var ex = er.left - zoneRect.left, ey = er.top - zoneRect.top;
      if (Object.prototype.hasOwnProperty.call(map, key)) {
        var prevEv = map[key];
        var minX = Math.min(prevEv.x, ex), minY = Math.min(prevEv.y, ey);
        var maxX = Math.max(prevEv.x + prevEv.w, ex + er.width);
        var maxY = Math.max(prevEv.y + prevEv.h, ey + er.height);
        prevEv.x = minX; prevEv.y = minY;
        prevEv.w = maxX - minX; prevEv.h = maxY - minY;
        prevEv.els.push(elNode);
        prevEv.rects.push({ x: ex, y: ey, w: er.width, h: er.height });
      } else {
        map[key] = {
          el: elNode, els: [elNode],
          rects: [{ x: ex, y: ey, w: er.width, h: er.height }],
          mode: 'morph', isEvent: true,
          x: ex, y: ey, w: er.width, h: er.height
        };
      }
    }

    // 3) 日期表头（纯位移不缩放，0 文字压扁）
    var days = body.querySelectorAll('.mg-day[data-date], .wt-day[data-date]');
    for (i = 0; i < days.length; i++) {
      elNode = days[i];
      key = 'day:' + elNode.getAttribute('data-date');
      if (Object.prototype.hasOwnProperty.call(map, key)) { continue; }
      er = elNode.getBoundingClientRect();
      if (!inView(er)) { continue; }
      map[key] = {
        el: elNode, els: [elNode], mode: 'translate-center',
        x: er.left - zoneRect.left, y: er.top - zoneRect.top,
        w: er.width, h: er.height
      };
    }

    // 4) 左上月份与事件行标
    var corner = body.querySelector('.mg-corner, .wt-corner');
    if (corner) {
      er = corner.getBoundingClientRect();
      if (inView(er)) {
        map['corner'] = {
          el: corner, els: [corner], mode: 'translate-center',
          x: er.left - zoneRect.left, y: er.top - zoneRect.top,
          w: er.width, h: er.height
        };
      }
    }
    var evLabel = body.querySelector('.mg-evlabel, .wt-evlabel');
    if (evLabel) {
      er = evLabel.getBoundingClientRect();
      if (inView(er)) {
        map['evlabel'] = {
          el: evLabel, els: [evLabel], mode: 'translate-center',
          x: er.left - zoneRect.left, y: er.top - zoneRect.top,
          w: er.width, h: er.height
        };
      }
    }

    // 4b) 事件行 +N 徽章（纯中心位移不缩放）
    var evMores = body.querySelectorAll('.ev-more[data-fk^="wk-evmore-"], .ev-more-btn[data-fk^="wk-evmore-"]');
    for (i = 0; i < evMores.length; i++) {
      elNode = evMores[i];
      key = elNode.getAttribute('data-fk');
      if (!key || Object.prototype.hasOwnProperty.call(map, key)) { continue; }
      er = elNode.getBoundingClientRect();
      if (!inView(er)) { continue; }
      map[key] = {
        el: elNode, els: [elNode], mode: 'translate-center',
        x: er.left - zoneRect.left, y: er.top - zoneRect.top,
        w: er.width, h: er.height
      };
    }

    // 5) 左侧节次列（包括 mg-thin 在内始终参与 X+Y 纯位移）
    var times = body.querySelectorAll('.mg-time[data-wk-time], .wt-time[data-wk-time]');
    for (i = 0; i < times.length; i++) {
      elNode = times[i];
      key = 'time:' + elNode.getAttribute('data-wk-time');
      if (Object.prototype.hasOwnProperty.call(map, key)) { continue; }
      er = elNode.getBoundingClientRect();
      if (!inView(er)) { continue; }
      map[key] = {
        el: elNode, els: [elNode], mode: 'translate-center',
        x: er.left - zoneRect.left, y: er.top - zoneRect.top,
        w: er.width, h: er.height
      };
    }

    return map;
  }

  function collectWeekDayPill(node, zoneRect) {
    if (!node || !node.querySelector || !zoneRect) { return null; }
    var pill = node.querySelector('.zone-body .day-pill');
    if (!pill) { return null; }
    var pr = pill.getBoundingClientRect();
    if (pr.width <= 0 || pr.height <= 0) { return null; }
    return { el: pill, x: pr.left - zoneRect.left, y: pr.top - zoneRect.top, w: pr.width, h: pr.height };
  }

  function removeExtraGhosts(node) {
    if (node.__extraGhosts && node.__extraGhosts.length) {
      for (var j = 0; j < node.__extraGhosts.length; j++) {
        var eg = node.__extraGhosts[j];
        if (eg.parentNode) { eg.parentNode.removeChild(eg); }
      }
      node.__extraGhosts = null;
    }
  }

  function removeNodeSafe(elNode) {
    if (elNode && elNode.parentNode) { elNode.parentNode.removeChild(elNode); }
  }

  function ringOf(node) {
    if (!node || !node.children) { return null; }
    for (var i = 0; i < node.children.length; i++) {
      var k = node.children[i];
      if (k && k.classList && k.classList.contains('zone-ring')) { return k; }
    }
    return null;
  }

  /** 仅恢复内联样式并清理幽灵层，不触发强制回流；供批量收尾合并为单次 offsetWidth。 */
  function resetMorphStyles(node) {
    if (!node) { return false; }
    var hadMorphing = node.classList.contains('zone-morphing');
    cancelNodeAnims(node);
    node.style.transform = '';
    node.style.right = '';
    node.style.bottom = '';
    node.style.removeProperty('--zone-ring-op');
    var ring = ringOf(node);
    if (ring) { ring.style.opacity = ''; }
    if (node.__morphTouched && node.__morphTouched.length) {
      for (var ti = 0; ti < node.__morphTouched.length; ti++) {
        var item = node.__morphTouched[ti];
        if (!item || !item.el) { continue; }
        if (item.isDayPill) {
          var tx = Number(item.el.__tx) || 0;
          var ty = Number(item.el.__ty) || 0;
          item.el.style.transform = 'translate(' + tx + 'px,' + ty + 'px)';
        } else {
          item.el.style.transform = '';
        }
        item.el.style.opacity = (item.origOpacity != null) ? item.origOpacity : '';
        item.el.style.transformOrigin = '';
        item.el.style.willChange = '';
      }
      node.__morphTouched = null;
    }
    var inner = node.querySelector ? node.querySelector('.zone-inner') : null;
    if (inner) {
      inner.style.position = '';
      inner.style.left = '';
      inner.style.right = '';
      inner.style.top = '';
      inner.style.width = '';
      inner.style.height = '';
      inner.style.transform = '';
      inner.style.transformOrigin = '';
      var head = inner.querySelector('.zone-head');
      if (head) { head.style.width = ''; }
      var body = inner.querySelector('.zone-body');
      if (body) {
        body.style.width = '';
        body.style.height = '';
        body.style.flex = '';
        body.style.boxSizing = '';
        body.style.paddingRight = '';
        body.style.transformOrigin = '';
        body.style.removeProperty('--wk-skel-op');
        body.style.removeProperty('--wk-text-op');
        body.style.removeProperty('--wk-skel-dur');
        body.style.removeProperty('--wk-skel-delay');
        body.style.removeProperty('--wk-text-dur');
        var wkTables = body.querySelectorAll('.wk-flipping');
        for (var wi = 0; wi < wkTables.length; wi++) { wkTables[wi].classList.remove('wk-flipping'); }
        var wkShared = body.querySelectorAll('.wk-flip-shared, .wk-flip-text-in, .wk-flip-host, .wk-flip-time-in');
        for (var ws = 0; ws < wkShared.length; ws++) {
          wkShared[ws].classList.remove('wk-flip-shared');
          wkShared[ws].classList.remove('wk-flip-text-in');
          wkShared[ws].classList.remove('wk-flip-host');
          wkShared[ws].classList.remove('wk-flip-time-in');
        }
      }
    }
    if (node.__morphGhost) {
      removeNodeSafe(node.__morphGhost);
      node.__morphGhost = null;
    }
    removeExtraGhosts(node);
    if (node.__toggleGhost) {
      removeNodeSafe(node.__toggleGhost);
      node.__toggleGhost = null;
    }
    var gl = glassOf(node);
    if (gl) { gl.style.transform = ''; }
    return hadMorphing;
  }

  function applyFinalRect(node, r) {
    if (!node || !r) { return; }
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

  /** 批量收尾：全部栏清样式 + 写目标几何 → 仅 1 次强制回流 → 批量移除 .zone-morphing */
  function finishBatch(pairs) {
    if (!pairs || !pairs.length) { return; }
    var anyMorphing = false;
    var i;
    for (i = 0; i < pairs.length; i++) {
      if (resetMorphStyles(pairs[i].node)) { anyMorphing = true; }
      if (pairs[i].rect) { applyFinalRect(pairs[i].node, pairs[i].rect); }
    }
    if (anyMorphing && pairs[0].node) {
      // 在移除 .zone-morphing 前提交一次样式，避免清空 transform 时误触发子元素 CSS transition
      void (pairs[0].node.parentNode ? pairs[0].node.parentNode.offsetWidth : pairs[0].node.offsetWidth);
    }
    for (i = 0; i < pairs.length; i++) {
      pairs[i].node.classList.remove('zone-morphing');
      pairs[i].node.classList.remove('wk-has-shared');
    }
  }

  /**
   * 收尾：停掉锁步 rAF（若包含该栏）、恢复全部内联样式、清除幽灵层与临时类。
   */
  function clearMorph(node) {
    if (!node) { return; }
    if (runHasNode(node)) { stopActiveRun(); }
    finishBatch([{ node: node, rect: null }]);
  }

  function setRectsOne(node, r) {
    if (!node) { return; }
    if (runHasNode(node)) { stopActiveRun(); }
    finishBatch([{ node: node, rect: r }]);
  }

  function setRects(rects) {
    stopActiveRun();
    var pairs = [];
    for (var k in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
      var node = byId(ZONE_IDS[k]);
      var r = rects[k];
      if (!node || !r) { continue; }
      pairs.push({ node: node, rect: r });
    }
    finishBatch(pairs);
  }

  /**
   * 阶段 1：改 DOM 前一次性批量读取三栏当前真实视觉矩形（含中途打断时的运行中帧）
   */
  function snapshot(opts) {
    opts = opts || {};
    var host = opts.host;
    if (!host) { return null; }
    var base = host.getBoundingClientRect();
    var availW = host.clientWidth || base.width || 1200;
    var rects = {};
    var zones = {};
    for (var k in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
      var z = byId(ZONE_IDS[k]);
      if (!z) { continue; }
      var zr = z.getBoundingClientRect();
      rects[k] = { x: zr.left - base.left, y: zr.top - base.top, w: zr.width, h: zr.height };
      var inner = z.querySelector('.zone-inner');
      var body = z.querySelector('.zone-body');
      var ir = inner ? inner.getBoundingClientRect() : zr;
      var br = body ? body.getBoundingClientRect() : ir;
      if (k === 'week' && body && opts.onSaveRailScroll) {
        var prevWrap = body.querySelector('.wt-scroll');
        if (prevWrap) { opts.onSaveRailScroll(prevWrap.scrollLeft); }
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
      var headEl = z.querySelector('.zone-head');
      var badgeEl = headEl ? headEl.querySelector('.zone-badge') : null;
      var toggleEl = headEl ? headEl.querySelector('.zone-toggle') : null;
      var badgeRect = (badgeEl && badgeEl.offsetWidth > 0) ? badgeEl.getBoundingClientRect() : null;
      var toggleRect = (toggleEl && toggleEl.offsetWidth > 0) ? toggleEl.getBoundingClientRect() : null;
      var wCls = opts.zoneWidthClassOf ? opts.zoneWidthClassOf(z) : 'w-m';
      var isWeekTable = (k === 'week') && body && !z.classList.contains('compact') && !body.querySelector('.month-grid, .month-cal');
      zones[k] = {
        compact: z.classList.contains('compact'),
        wasCompact: z.classList.contains('compact'),
        wasExpanded: z.classList.contains('expanded'),
        widthCls: wCls,
        wasNarrowMini: (k === 'week') && (wCls === 'w-xs'),
        wasNarrowSimple: (k === 'today') && (wCls === 'w-xs') && !z.classList.contains('expanded'),
        scrollTop: body ? body.scrollTop : 0,
        badgeLeft: badgeRect ? (badgeRect.left - zr.left) : null,
        toggleVisible: !!toggleRect,
        toggleBox: toggleRect ? {
          left: toggleRect.left - ir.left,
          top: toggleRect.top - ir.top,
          width: toggleRect.width,
          height: toggleRect.height
        } : null,
        bodyBox: {
          left: br.left - ir.left,
          top: br.top - ir.top,
          width: br.width,
          height: br.height
        },
        fks: collectZoneFks(z, zr),
        weekBlocks: isWeekTable ? collectWeekBlocks(z, zr) : null,
        weekDayPill: isWeekTable ? collectWeekDayPill(z, zr) : null,
        extras: extras,
        ghostEl: null,
        extraGhostEls: null,
        toggleGhostEl: null
      };
    }
    return { availW: availW, rects: rects, zones: zones };
  }

  /**
   * 阶段 2：在 renderToday() 之前保全待淡出幽灵层、彻底清理上轮未完动画，
   * 并先把三栏几何写到目标尺寸，确保随后渲染的周表 / .day-pill / 卡片直接位于精确终态像素。
   */
  function prepareTarget(snap, opts) {
    opts = opts || {};
    var prevEx = opts.prevEx || null;
    var nextEx = opts.nextEx || null;
    var nextCompactMap = opts.nextCompactMap || {};
    var nextWidthCls = opts.nextWidthCls || {};
    var targetRects = opts.targetRects || null;

    stopActiveRun();
    if (snap && snap.zones) {
      var batchPairs = [];
      for (var k in ZONE_IDS) {
        if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
        var zNode = byId(ZONE_IDS[k]);
        var zSnap = snap.zones[k];
        if (!zNode || !zSnap) { continue; }
        var nextCompact = !!nextCompactMap[k];
        var targetCls = nextWidthCls[k] || zSnap.widthCls;
        var oldBody = zNode.querySelector('.zone-body');
        var weekStructFlip = (k === 'week') && (((prevEx === 'week') !== (nextEx === 'week')) || (zSnap.wasNarrowMini !== (targetCls === 'w-xs')));
        var structFlip = weekStructFlip;
        if (oldBody && (zSnap.compact !== nextCompact || structFlip) && oldBody.firstChild) {
          var ghost = document.createElement('div');
          ghost.className = 'zone-ghost' + (zSnap.compact ? ' is-compact' : '');
          ghost.setAttribute('aria-hidden', 'true');
          ghost.style.left = zSnap.bodyBox.left + 'px';
          ghost.style.top = zSnap.bodyBox.top + 'px';
          ghost.style.width = Math.max(40, zSnap.bodyBox.width) + 'px';
          ghost.style.height = Math.max(40, zSnap.bodyBox.height) + 'px';
          if (zSnap.scrollTop > 0) {
            var gTrack = document.createElement('div');
            gTrack.style.transform = 'translate3d(0,-' + Math.round(zSnap.scrollTop) + 'px,0)';
            while (oldBody.firstChild) { gTrack.appendChild(oldBody.firstChild); }
            ghost.appendChild(gTrack);
          } else {
            while (oldBody.firstChild) { ghost.appendChild(oldBody.firstChild); }
          }
          zSnap.ghostEl = ghost;
        } else if (zSnap.compact === nextCompact && !nextCompact && nextEx !== k && zSnap.extras.length) {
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

        var targetToggleHidden = (targetCls === 'w-xs') && (nextEx !== k || nextCompact);
        if (zSnap.toggleVisible && targetToggleHidden && zSnap.toggleBox) {
          var tGhost = document.createElement('span');
          tGhost.className = 'zone-toggle-ghost';
          tGhost.setAttribute('aria-hidden', 'true');
          tGhost.style.left = zSnap.toggleBox.left + 'px';
          tGhost.style.top = zSnap.toggleBox.top + 'px';
          tGhost.style.width = zSnap.toggleBox.width + 'px';
          tGhost.style.height = zSnap.toggleBox.height + 'px';
          var oldTgl = zNode.querySelector('.zone-toggle');
          tGhost.innerHTML = oldTgl ? oldTgl.innerHTML : '';
          zSnap.toggleGhostEl = tGhost;
        }

        batchPairs.push({ node: zNode, rect: (targetRects && targetRects[k]) ? targetRects[k] : null });
      }
      finishBatch(batchPairs);
    } else if (targetRects) {
      setRects(targetRects);
    }
  }

  var RIGHT_PIN_SEL = '.nh-day, .st-when, .st-badges, .hw-head > .hw-n, .hw-sum > .hw-n, .hw-sum > .hw-chev, .hw-group > .hw-group-n, .hw-row > .hw-due, .hw-done-head > .hw-done-hint, .hw-done-head > .hw-chev, .tk-sum > .tk-n, .tk-sum > .tk-chev, .tk-sumhead > .tk-n, .tk-sumhead > .tk-chev, .tk-l1 > .tk-marks, .tk-l1 > .tk-ddl, .tk-done > .tk-dtail, .tk-donehead > .tk-chev, .qt-n, .qt-chev, .card-row.between > :last-child';

  function matchesRightPin(elNode, cardEl) {
    if (!elNode || !elNode.matches) { return false; }
    if (cardEl && cardEl.classList && cardEl.classList.contains('now-line') && elNode.classList && elNode.classList.contains('label')) {
      return true;
    }
    try { return elNode.matches(RIGHT_PIN_SEL); } catch (e) { return false; }
  }

  /**
   * 采集卡片直接子元素（分轴保留色条/横线拉伸）与右对齐叶子节点（实时贴边 0 回弹），
   * 用于 Box-Scale 时的解析精确 1/curSx Counter-Scale 抵消（0 文字压扁）。
   */
  function collectCsInfo(cardEl, cardRect) {
    var list = [];
    var rightPins = [];
    var stretchXs = [];
    var minPinOx = Infinity;
    if (!cardEl || !cardEl.children || !cardRect) {
      return { csChildren: list, rightPins: rightPins, stretchXs: stretchXs, minPinOx: 0 };
    }
    var isNowLine = cardEl.classList && cardEl.classList.contains('now-line');
    var i, ch, cs, cr, keepY, keepX, pinDirect;
    for (i = 0; i < cardEl.children.length; i++) {
      ch = cardEl.children[i];
      if (!ch || ch.nodeType !== 1) { continue; }
      cs = getComputedStyle(ch);
      if (cs.display === 'none' || cs.display === 'inline') { continue; }
      cr = ch.getBoundingClientRect();
      if (cr.width <= 0 || cr.height <= 0) { continue; }
      keepY = !!(ch.classList && (ch.classList.contains('nh-bar') || ch.classList.contains('st-bar') || ch.classList.contains('card-accent')));
      keepX = !!(isNowLine && ch.classList && ch.classList.contains('line'));
      pinDirect = !keepX && !keepY && matchesRightPin(ch, cardEl) && (cr.right >= cardRect.right - 36);
      var ox = cr.left - cardRect.left;
      if (pinDirect && ox < minPinOx) { minPinOx = ox; }
      list.push({
        el: ch,
        ox: ox,
        oy: cr.top - cardRect.top,
        keepY: keepY,
        keepX: keepX,
        pinRight: pinDirect
      });
      if (!keepX && !keepY && ch.querySelectorAll) {
        var nestedPins = ch.querySelectorAll(RIGHT_PIN_SEL);
        for (var pi = 0; pi < nestedPins.length; pi++) {
          var pn = nestedPins[pi];
          if (!pn || pn.nodeType !== 1) { continue; }
          var pRect = pn.getBoundingClientRect();
          if (pRect.width <= 0 || pRect.height <= 0) { continue; }
          if (pRect.right < cardRect.right - 80 || pRect.left < cardRect.left + cardRect.width * 0.35) { continue; }
          var pOx = pRect.left - cardRect.left;
          if (pOx < minPinOx) { minPinOx = pOx; }
          rightPins.push({ el: pn, ox: pOx });
        }
        var tracks = ch.querySelectorAll('.tk-ltrack');
        for (var tri = 0; tri < tracks.length; tri++) {
          var trEl = tracks[tri];
          if (trEl && trEl.nodeType === 1) {
            stretchXs.push(trEl);
          }
        }
      }
    }
    return {
      csChildren: list,
      rightPins: rightPins,
      stretchXs: stretchXs,
      minPinOx: minPinOx < Infinity ? minPinOx : 0
    };
  }

  /**
   * 阶段 3 & 4：全 GPU 合成线程 WAAPI 锁步驱动三栏 Max-Box + .zone-inner 反缩放
   * + 全部周表 FLIP 子元素 + 卡片 2D Counter-Scale（0 每帧 JS rAF / 0 每帧重排重绘）。
   */
  function animate(from, to, opts) {
    opts = opts || {};
    stopActiveRun();
    var speed = Number(opts.animationSpeed || 1) || 1;
    var collapse = !!opts.collapse;
    var style = AR.Motion ? AR.Motion.dir('zoneFocus', collapse ? 'out' : 'in') : null;
    var dur = Math.round(((style && style.dur != null) ? style.dur : (collapse ? 260 : 420)) / speed);
    var easeName = (style && style.ease) || (collapse ? 'quint' : 'emphasized');
    var ease = (AR.Motion && AR.Motion.ease) ? AR.Motion.ease(easeName) : 'cubic-bezier(.05,.70,.10,1)';
    var canWaapi = (typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function');
    if (!dur || !canWaapi) {
      setRects(to);
      if (opts.onAllFinish) { opts.onAllFinish(); }
      return;
    }

    var snap = opts.snap || null;
    var useFlipSync = !(style && style.fx);
    var stagger = Math.round(((style && style.stagger) || 0) / speed);
    var extraOutDur = Math.round(85 / speed);

    /* 3a) 批量读阶段：三栏已经在 prepareTarget 中位于目标矩形，直接精确采集终态 */
    var metricsMap = {};
    var activeKeys = [];
    var staticPairs = [];
    for (var rk in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, rk)) { continue; }
      var rn = byId(ZONE_IDS[rk]);
      var ra = from[rk], rb = to[rk];
      if (!rn || !ra || !rb) { continue; }
      if (sameRect(ra, rb)) {
        staticPairs.push({ node: rn, rect: rb });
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
      var contentW = Math.max(40, rb.w - bw - padL - padR);
      var contentH = Math.max(40, rb.h - bh - padT - padB);
      var mw = Math.max(ra.w, rb.w);
      var mh = Math.max(ra.h, rb.h);
      var zSnap = snap && snap.zones && snap.zones[rk];
      var isSameStruct = !!(zSnap && !zSnap.ghostEl && zSnap.compact === rn.classList.contains('compact'));
      var headR = rHead ? rHead.querySelector('.zone-head-right') : null;
      var titleEl = rHead ? rHead.querySelector('.zone-title') : null;
      var headGap = null;
      if (titleEl && headR) {
        headGap = headR.getBoundingClientRect().left - titleEl.getBoundingClientRect().right;
      }
      var nRect = rn.getBoundingClientRect();
      var curBadge = headR ? headR.querySelector('.zone-badge') : null;
      var curToggle = headR ? headR.querySelector('.zone-toggle') : null;
      var curToggleSvg = curToggle ? curToggle.querySelector('.zt-svg') : null;
      var curBadgeLeft = (curBadge && curBadge.offsetWidth > 0) ? (curBadge.getBoundingClientRect().left - nRect.left) : null;
      var curToggleVisible = !!(curToggle && curToggle.offsetWidth > 0);
      var targetHeadUsed = rHead ? ((rHead.offsetHeight || 28) + (parseFloat(getComputedStyle(rHead).marginBottom) || 0)) : 0;
      var bodyH = Math.max(40, contentH - targetHeadUsed);

      var m = {
        node: rn, a: ra, b: rb, mw: mw, mh: mh,
        inner: rInner, head: rHead, body: rBody, headR: headR,
        padL: padL, padR: padR, padT: padT, padB: padB,
        contentW: contentW, contentH: contentH, bodyH: bodyH,
        headGap: headGap, curBadgeLeft: curBadgeLeft, curToggleVisible: curToggleVisible,
        toggleSvg: curToggleSvg, ringEl: ringOf(rn), zoneRect: nRect,
        wasExpanded: !!(zSnap && zSnap.wasExpanded),
        isExpanded: rn.classList.contains('expanded'),
        zSnap: zSnap, isSameStruct: isSameStruct,
        newWeekBlocks: null, newDayPill: null
      };

      if (rk === 'week' && zSnap && zSnap.weekBlocks && rBody && !rn.classList.contains('compact') && !rBody.querySelector('.month-grid, .month-cal')) {
        m.newWeekBlocks = collectWeekBlocks(rn, nRect);
        m.newDayPill = collectWeekDayPill(rn, nRect);
        if (!m.newDayPill) {
          var pickedDay = rBody.querySelector('.mg-day.picked, .wt-day.picked');
          if (pickedDay) {
            var pdr = pickedDay.getBoundingClientRect();
            if (pdr.width > 0 && pdr.height > 0) {
              m.newDayPill = { el: null, x: pdr.left - nRect.left, y: pdr.top - nRect.top, w: pdr.width, h: pdr.height };
            }
          }
        }
      }

      metricsMap[rk] = m;
      activeKeys.push(rk);
    }

    if (!activeKeys.length) {
      finishBatch(staticPairs);
      if (opts.onAllFinish) { opts.onAllFinish(); }
      return;
    }

    var newFksMap = {};
    if (useFlipSync && snap) {
      for (var j = 0; j < activeKeys.length; j++) {
        var fkKey = activeKeys[j];
        var fm = metricsMap[fkKey];
        if (!fm.isSameStruct) { continue; }
        if (fkKey === 'week' && fm.zSnap && fm.zSnap.weekBlocks && fm.newWeekBlocks) { continue; }
        var fMap = collectZoneFks(fm.node, fm.zoneRect);
        var oldFkMap = (fm.zSnap && fm.zSnap.fks) || {};
        for (var cf in fMap) {
          if (!Object.prototype.hasOwnProperty.call(fMap, cf)) { continue; }
          var cItem = fMap[cf];
          var oItem = oldFkMap[cf];
          var isCompactFk = (cf === 'zc-main') || !!(cItem.el && cItem.el.classList && cItem.el.classList.contains('zone-compact'));
          if (oItem && !cItem.scaleFk && !isCompactFk && (Math.abs(oItem.w - cItem.w) > 1 || Math.abs(oItem.h - cItem.h) > 1)) {
            cItem.csInfo = collectCsInfo(cItem.el, cItem.el.getBoundingClientRect());
          }
        }
        newFksMap[fkKey] = fMap;
      }
    }

    /* 3b) 批量写阶段：先落定静止栏，再设 Max-Box 外框 + 锁死 .zone-inner 到目标宽高，挂回幽灵层 */
    if (staticPairs.length) { finishBatch(staticPairs); }
    var activeNodes = [];
    for (var i = 0; i < activeKeys.length; i++) {
      var ak = activeKeys[i];
      var am = metricsMap[ak];
      var zNode = am.node;
      cancelNodeAnims(zNode);
      zNode.classList.add('zone-morphing');
      if (am.ringEl) {
        am.ringEl.style.opacity = am.wasExpanded ? '1' : '0';
      } else {
        zNode.style.setProperty('--zone-ring-op', am.wasExpanded ? '1' : '0');
      }
      zNode.style.left = am.b.x.toFixed(2) + 'px';
      zNode.style.right = '';
      zNode.style.top = am.b.y.toFixed(2) + 'px';
      zNode.style.bottom = '';
      zNode.style.width = am.mw.toFixed(2) + 'px';
      zNode.style.height = am.mh.toFixed(2) + 'px';
      if (am.inner) {
        am.inner.style.position = 'absolute';
        am.inner.style.left = am.padL + 'px';
        am.inner.style.right = '';
        am.inner.style.width = am.contentW + 'px';
        am.inner.style.top = am.padT + 'px';
        am.inner.style.height = am.contentH + 'px';
        am.inner.style.transformOrigin = '0 0';
      }
      var isCompactZone = zNode.classList.contains('compact');
      var extraClipR = isCompactZone ? 0 : ((am.padR || 0) + Math.max(0, Math.ceil(am.a.w - am.b.w)));
      var extraClipB = (!isCompactZone && am.isSameStruct) ? Math.max(0, Math.ceil(am.a.h - am.b.h)) : 0;
      if (am.body) {
        am.body.style.boxSizing = 'border-box';
        am.body.style.paddingRight = extraClipR ? (extraClipR + 'px') : '';
        am.body.style.width = (am.contentW + extraClipR) + 'px';
        am.body.style.height = (am.bodyH + extraClipB) + 'px';
        am.body.style.flex = 'none';
      }
      if (am.zSnap && am.zSnap.ghostEl && am.inner) {
        am.inner.appendChild(am.zSnap.ghostEl);
        zNode.__morphGhost = am.zSnap.ghostEl;
      }
      if (am.zSnap && am.zSnap.extraGhostEls && am.zSnap.extraGhostEls.length && am.inner) {
        for (var egi = 0; egi < am.zSnap.extraGhostEls.length; egi++) {
          am.inner.appendChild(am.zSnap.extraGhostEls[egi]);
        }
        zNode.__extraGhosts = am.zSnap.extraGhostEls;
      }
      if (am.zSnap && am.zSnap.toggleGhostEl && am.inner) {
        am.inner.appendChild(am.zSnap.toggleGhostEl);
        zNode.__toggleGhost = am.zSnap.toggleGhostEl;
      }
      activeNodes.push(zNode);
    }

    // 单次批量提交起点布局，避免每栏逐次触发强制回流
    void (activeNodes[0].parentNode ? activeNodes[0].parentNode.offsetWidth : activeNodes[0].offsetWidth);

    // 整轮仅采样一次缓动曲线供全部反缩放共享
    var easeVals32 = sampleEase(easeName, 32);
    var easeVals24 = sampleEase(easeName, 24);

    /* 3c) 启动阶段：全部动画交给 GPU 合成线程 WAAPI 同步起跑 */
    var maxEnd = 0;
    var primaryAnim = null;
    var primaryEnd = -1;
    var donePairs = [];

    function launchWeekFlip(pm, matchedWeekKeys, growing, bodyDelay, bodyDur, delay, touch, markEnd, sameStruct) {
      var node = pm.node;
      node.classList.add('wk-has-shared');
      var skelFrom = sameStruct ? 0.35 : 0;
      var skelDur = sameStruct ? Math.max(90, Math.round(dur * 0.45)) : Math.max(120, Math.round(dur * 0.52));
      var skelOff = sameStruct ? 0 : Math.max(28, Math.round(dur * 0.14));

      var newTbl = pm.body.querySelector('.week-table, .mini-table');
      if (newTbl) {
        newTbl.classList.add('wk-flipping');
      }

      for (var mwi = 0; mwi < matchedWeekKeys.length; mwi++) {
        var mKey = matchedWeekKeys[mwi];
        var prevB = pm.zSnap.weekBlocks[mKey];
        var curB = pm.newWeekBlocks[mKey];
        if (!prevB || !curB || curB.w < 2 || curB.h < 2) { continue; }
        if (!sameStruct) {
          var prevEls = prevB.els || (prevB.el ? [prevB.el] : []);
          for (var pei = 0; pei < prevEls.length; pei++) {
            if (prevEls[pei]) { prevEls[pei].style.opacity = '0'; }
          }
        }
        var curEls = curB.els || (curB.el ? [curB.el] : []);
        var mode = curB.mode || 'morph';
        for (var cei = 0; cei < curEls.length; cei++) {
          var cEl = curEls[cei];
          if (!cEl) { continue; }
          cEl.classList.add('wk-flip-shared');
          if (curB.isEvent && cEl.parentNode && cEl.parentNode.classList) {
            cEl.parentNode.classList.add('wk-flip-host');
          }
          if (mode === 'translate-center') {
            if (!sameStruct && cEl.classList.contains('wt-time')) { cEl.classList.add('wk-flip-time-in'); }
            var tcx = (prevB.x + prevB.w / 2) - (curB.x + curB.w / 2);
            var tcy = (prevB.y + prevB.h / 2) - (curB.y + curB.h / 2);
            trackAnim(node, cEl.animate(
              [
                { transform: 'translate3d(' + tcx.toFixed(2) + 'px,' + tcy.toFixed(2) + 'px,0)' },
                { transform: 'translate3d(0,0,0)' }
              ],
              { duration: dur, delay: delay, easing: ease, fill: 'both' }
            ));
            touch(cEl);
          } else if (mode === 'translate-y') {
            if (!sameStruct && cEl.classList.contains('wt-time')) { cEl.classList.add('wk-flip-time-in'); }
            var tyOff = (prevB.y + prevB.h / 2) - (curB.y + curB.h / 2);
            trackAnim(node, cEl.animate(
              [
                { transform: 'translate3d(0,' + tyOff.toFixed(2) + 'px,0)' },
                { transform: 'translate3d(0,0,0)' }
              ],
              { duration: dur, delay: delay, easing: ease, fill: 'both' }
            ));
            touch(cEl);
          } else {
            var erItem = (curEls.length > 1 && curB.rects && curB.rects[cei]) ? curB.rects[cei] : null;
            var tx = erItem ? erItem.x : curB.x;
            var ty = erItem ? erItem.y : curB.y;
            var tw = erItem ? erItem.w : curB.w;
            var th = erItem ? erItem.h : curB.h;
            if (tw < 2 || th < 2) { continue; }
            if (!sameStruct && (cEl.classList.contains('wt-block') || cEl.classList.contains('ev-span'))) {
              cEl.classList.add('wk-flip-text-in');
            }
            cEl.style.transformOrigin = '0 0';
            var mfx = prevB.x - tx;
            var mfy = prevB.y - ty;
            var msx = prevB.w / tw;
            var msy = prevB.h / th;
            trackAnim(node, cEl.animate(
              [
                { transform: 'translate3d(' + mfx.toFixed(2) + 'px,' + mfy.toFixed(2) + 'px,0) scale(' + msx.toFixed(4) + ',' + msy.toFixed(4) + ')' },
                { transform: 'translate3d(0,0,0) scale(1,1)' }
              ],
              { duration: dur, delay: delay, easing: ease, fill: 'both' }
            ));
            touch(cEl);
          }
        }
      }

      if (pm.zSnap.weekDayPill && pm.newDayPill && pm.newDayPill.el && pm.newDayPill.w > 2 && pm.newDayPill.h > 2) {
        if (!sameStruct && pm.zSnap.weekDayPill.el) { pm.zSnap.weekDayPill.el.style.opacity = '0'; }
        var dpEl = pm.newDayPill.el;
        dpEl.style.transformOrigin = '0 0';
        var curTx = Number(dpEl.__tx) || 0;
        var curTy = Number(dpEl.__ty) || 0;
        var dpFx = pm.zSnap.weekDayPill.x - pm.newDayPill.x;
        var dpFy = pm.zSnap.weekDayPill.y - pm.newDayPill.y;
        var dpSx = pm.zSnap.weekDayPill.w / pm.newDayPill.w;
        var dpSy = pm.zSnap.weekDayPill.h / pm.newDayPill.h;
        trackAnim(node, dpEl.animate(
          [
            { transform: 'translate3d(' + (curTx + dpFx).toFixed(2) + 'px,' + (curTy + dpFy).toFixed(2) + 'px,0) scale(' + dpSx.toFixed(4) + ',' + dpSy.toFixed(4) + ')' },
            { transform: 'translate3d(' + curTx.toFixed(2) + 'px,' + curTy.toFixed(2) + 'px,0) scale(1,1)' }
          ],
          { duration: dur, delay: delay, easing: ease, fill: 'both' }
        ));
        touch(dpEl, true);
      }

      // 骨架非共享元素与文字淡入：直接走 WAAPI opacity，零逐帧 CSS 变量写入
      if (newTbl && newTbl.children) {
        var skelCount = 0;
        for (var skI = 0; skI < newTbl.children.length; skI++) {
          var skEl = newTbl.children[skI];
          if (!skEl || skEl.nodeType !== 1 || !skEl.classList) { continue; }
          if (skEl.classList.contains('wk-flip-shared') || skEl.classList.contains('wk-flip-host') || skEl.classList.contains('day-pill')) { continue; }
          trackAnim(node, skEl.animate(
            [{ opacity: skelFrom }, { opacity: 1 }],
            { duration: skelDur, delay: delay + skelOff, easing: EASE_OUT_CUBIC_CSS, fill: 'both' }
          ));
          touch(skEl);
          skelCount++;
        }
        if (skelCount > 0) { markEnd(delay + skelOff + skelDur); }
      }
      if (!sameStruct) {
        var txtNodes = pm.body.querySelectorAll('.wt-block.wk-flip-text-in > span, .ev-chip.wk-flip-text-in > .txt, .wt-time.wk-flip-time-in > .t, .wt-time.wk-flip-time-in > .range-line');
        for (var txI = 0; txI < txtNodes.length; txI++) {
          var tn = txtNodes[txI];
          trackAnim(node, tn.animate(
            [
              { opacity: 0, offset: 0 },
              { opacity: 0, offset: 0.38 },
              { opacity: 1, offset: 1 }
            ],
            { duration: dur, delay: delay, easing: EASE_OUT_CUBIC_CSS, fill: 'both' }
          ));
          touch(tn);
        }
        var sibs = pm.body.querySelectorAll('.segmented, .zone-tools, .ev-list, .mini-foot');
        var sibY = growing ? 4 : -4;
        for (var si = 0; si < sibs.length; si++) {
          trackAnim(node, sibs[si].animate(
            [
              { opacity: 0, transform: 'translate3d(0,' + sibY + 'px,0)' },
              { opacity: 1, transform: 'translate3d(0,0,0)' }
            ],
            { duration: bodyDur, delay: delay + bodyDelay, easing: EASE_OUT_CUBIC_CSS, fill: 'both' }
          ));
          touch(sibs[si]);
        }
        if (sibs.length) { markEnd(delay + bodyDelay + bodyDur); }
      }
    }

    for (var p = 0; p < activeKeys.length; p++) {
      var pk = activeKeys[p];
      var pm = metricsMap[pk];
      var node = pm.node, a = pm.a, b = pm.b;
      var delay = stagger * p;
      var touched = [];
      function touch(elNode, isDayPill) {
        if (!elNode) { return; }
        touched.push({ el: elNode, isDayPill: !!isDayPill, origOpacity: elNode.style.opacity });
      }
      function markEnd(endMs) {
        if (endMs > maxEnd) { maxEnd = endMs; }
      }

      var dx = a.x - b.x;
      var dy = a.y - b.y;
      var sx0 = Math.max(0.05, a.w / pm.mw);
      var sy0 = Math.max(0.05, a.h / pm.mh);
      var sx1 = Math.max(0.05, b.w / pm.mw);
      var sy1 = Math.max(0.05, b.h / pm.mh);

      var zAnim = trackAnim(node, node.animate(
        [
          { transform: 'translate3d(' + dx.toFixed(2) + 'px,' + dy.toFixed(2) + 'px,0) scale(' + sx0.toFixed(5) + ',' + sy0.toFixed(5) + ')' },
          { transform: 'translate3d(0,0,0) scale(' + sx1.toFixed(5) + ',' + sy1.toFixed(5) + ')' }
        ],
        { duration: dur, delay: delay, easing: ease, fill: 'both' }
      ));
      var zEnd = delay + dur;
      markEnd(zEnd);
      if (zEnd > primaryEnd) {
        primaryEnd = zEnd;
        primaryAnim = zAnim;
      }

      // .zone-inner 精确偏移反缩放（0 文字变形 / 0 padding 漂移）
      if (pm.inner) {
        var needInnerCs = Math.abs(sx0 - 1) > 0.0005 || Math.abs(sy0 - 1) > 0.0005
          || Math.abs(sx1 - 1) > 0.0005 || Math.abs(sy1 - 1) > 0.0005;
        if (needInnerCs) {
          trackAnim(node, pm.inner.animate(
            buildCounterScaleFrames(sx0, sy0, sx1, sy1, pm.padL, pm.padT, easeVals32),
            { duration: dur, delay: delay, easing: 'linear', fill: 'both' }
          ));
        }
      }

      // 展开态高亮描边（.zone-ring z-index: 10 恒在最上层，0 闪烁）
      if (pm.wasExpanded !== pm.isExpanded && pm.ringEl) {
        trackAnim(node, pm.ringEl.animate(
          [{ opacity: pm.wasExpanded ? 1 : 0 }, { opacity: pm.isExpanded ? 1 : 0 }],
          { duration: dur, delay: delay, easing: ease, fill: 'both' }
        ));
      }

      // 栏头实时贴边跟踪
      if (pm.headR) {
        var toggleShift = 0;
        if (pm.zSnap && pm.zSnap.toggleVisible !== pm.curToggleVisible && pm.zSnap.badgeLeft != null && pm.curBadgeLeft != null) {
          toggleShift = (pm.zSnap.badgeLeft - a.w) - (pm.curBadgeLeft - b.w);
        }
        var startDx = (a.w - b.w) + toggleShift;
        if (Math.abs(a.w - b.w) >= 0.5 || Math.abs(toggleShift) > 0.5) {
          var maxLeft = (pm.headGap != null) ? Math.max(0, pm.headGap - 6) : null;
          if (startDx < 0 && maxLeft != null && -startDx > maxLeft) {
            trackAnim(node, pm.headR.animate(
              buildHeadShiftFrames(startDx, maxLeft, easeVals24),
              { duration: dur, delay: delay, easing: 'linear', fill: 'both' }
            ));
          } else {
            trackAnim(node, pm.headR.animate(
              [
                { transform: 'translate3d(' + startDx.toFixed(2) + 'px,0,0)' },
                { transform: 'translate3d(0,0,0)' }
              ],
              { duration: dur, delay: delay, easing: ease, fill: 'both' }
            ));
          }
          touch(pm.headR);
        }
      }

      if (pm.wasExpanded !== pm.isExpanded && pm.toggleSvg) {
        var tsDur = Math.max(80, Math.min(dur, Math.round(260 / speed)));
        trackAnim(node, pm.toggleSvg.animate(
          [
            { transform: 'scale(0.74) rotate(-25deg)' },
            { transform: 'scale(1) rotate(0deg)' }
          ],
          { duration: tsDur, delay: delay, easing: EASE_OUT_CUBIC_CSS, fill: 'both' }
        ));
        touch(pm.toggleSvg);
        markEnd(delay + tsDur);
      }

      if (pm.zSnap && !pm.zSnap.toggleVisible && pm.curToggleVisible && pm.headR) {
        var headToggle = pm.headR.querySelector('.zone-toggle');
        if (headToggle) {
          var htDur = Math.max(100, Math.round(dur * 0.60));
          var htOff = Math.round(dur * 0.25);
          trackAnim(node, headToggle.animate(
            [
              { opacity: 0, transform: 'scale(0.75)' },
              { opacity: 1, transform: 'scale(1)' }
            ],
            { duration: htDur, delay: delay + htOff, easing: EASE_OUT_CUBIC_CSS, fill: 'both' }
          ));
          touch(headToggle);
          markEnd(delay + htOff + htDur);
        }
      }

      if (node.__toggleGhost) {
        var tgDur = Math.round(110 / speed);
        var tgEl = node.__toggleGhost;
        var tgAnim = trackAnim(node, tgEl.animate(
          [
            { opacity: 1, transform: 'scale(1)' },
            { opacity: 0, transform: 'scale(0.82)' }
          ],
          { duration: tgDur, delay: delay, easing: EASE_OUT_CUBIC_CSS, fill: 'forwards' }
        ));
        tgAnim.onfinish = (function (elOut) {
          return function () { elOut.style.visibility = 'hidden'; };
        })(tgEl);
        markEnd(delay + tgDur);
      }

      if (pm.zSnap && pm.zSnap.badgeLeft == null && pm.curBadgeLeft != null && pm.headR) {
        var headBadge = pm.headR.querySelector('.zone-badge');
        if (headBadge) {
          var hbDur = Math.max(100, Math.round(dur * 0.52));
          var hbOff = Math.round(dur * 0.14);
          trackAnim(node, headBadge.animate(
            [{ opacity: 0 }, { opacity: 1 }],
            { duration: hbDur, delay: delay + hbOff, easing: EASE_OUT_CUBIC_CSS, fill: 'both' }
          ));
          touch(headBadge);
          markEnd(delay + hbOff + hbDur);
        }
      }

      if (pm.zSnap && !pm.isSameStruct && node.__morphGhost && pm.body) {
        var growing = (b.w * b.h) >= (a.w * a.h);
        var ghostCompact = node.__morphGhost.classList.contains('is-compact');
        var bodyCompact = node.classList.contains('compact');
        var ghostDur = Math.max(90, Math.round(dur * 0.36));
        var bodyDelay = Math.max(24, Math.round(dur * 0.10));
        var bodyDur = Math.max(120, Math.round(dur * 0.50));
        var matchedWeekKeys = [];
        if (pk === 'week' && pm.zSnap.weekBlocks && pm.newWeekBlocks) {
          for (var wfk in pm.newWeekBlocks) {
            if (Object.prototype.hasOwnProperty.call(pm.newWeekBlocks, wfk)
              && Object.prototype.hasOwnProperty.call(pm.zSnap.weekBlocks, wfk)) {
              matchedWeekKeys.push(wfk);
            }
          }
        }

        var gEl = node.__morphGhost;
        gEl.style.transformOrigin = ghostCompact ? 'center center' : 'top center';
        var gAnim = trackAnim(node, gEl.animate(
          [
            { opacity: 1, transform: 'scale(1)' },
            { opacity: 0, transform: 'scale(0.992)' }
          ],
          { duration: ghostDur, delay: delay, easing: EASE_IN_QUAD_CSS, fill: 'forwards' }
        ));
        gAnim.onfinish = (function (elOut) {
          return function () { elOut.style.visibility = 'hidden'; };
        })(gEl);
        markEnd(delay + ghostDur);

        if (matchedWeekKeys.length > 0) {
          launchWeekFlip(pm, matchedWeekKeys, growing, bodyDelay, bodyDur, delay, touch, markEnd, false);
        } else {
          pm.body.style.transformOrigin = bodyCompact ? 'center center' : 'top center';
          var inY = growing ? 4 : -3;
          trackAnim(node, pm.body.animate(
            [
              { opacity: 0, transform: 'translate3d(0,' + inY + 'px,0)' },
              { opacity: 1, transform: 'translate3d(0,0,0)' }
            ],
            { duration: bodyDur, delay: delay + bodyDelay, easing: EASE_OUT_CUBIC_CSS, fill: 'both' }
          ));
          touch(pm.body);
          markEnd(delay + bodyDelay + bodyDur);
        }
      } else if (pm.isSameStruct) {
        if (node.__extraGhosts && node.__extraGhosts.length) {
          for (var gi = 0; gi < node.__extraGhosts.length; gi++) {
            var egNode = node.__extraGhosts[gi];
            var egAnim = trackAnim(node, egNode.animate(
              [
                { opacity: 1, transform: 'translate3d(0,0,0)' },
                { opacity: 0, transform: 'translate3d(0,-4px,0)' }
              ],
              { duration: extraOutDur, delay: delay, easing: EASE_IN_QUAD_CSS, fill: 'forwards' }
            ));
            egAnim.onfinish = (function (elOut) {
              return function () { elOut.style.visibility = 'hidden'; };
            })(egNode);
          }
          markEnd(delay + extraOutDur);
        }
        var sameWkKeys = [];
        if (pk === 'week' && pm.zSnap && pm.zSnap.weekBlocks && pm.newWeekBlocks) {
          for (var swk in pm.newWeekBlocks) {
            if (Object.prototype.hasOwnProperty.call(pm.newWeekBlocks, swk)
              && Object.prototype.hasOwnProperty.call(pm.zSnap.weekBlocks, swk)) {
              sameWkKeys.push(swk);
            }
          }
        }
        if (sameWkKeys.length > 0) {
          launchWeekFlip(pm, sameWkKeys, (b.w * b.h) >= (a.w * a.h), 0, dur, delay, touch, markEnd, true);
        } else if (useFlipSync && pm.zSnap && pm.zSnap.fks && pm.body) {
          var oldMap = pm.zSnap.fks;
          var curMap = newFksMap[pk] || {};
          for (var fk in curMap) {
            if (!Object.prototype.hasOwnProperty.call(curMap, fk)) { continue; }
            var prevFk = oldMap[fk], curFk = curMap[fk];
            if (!prevFk || !curFk) { continue; }
            var fx = prevFk.x - curFk.x, fy = prevFk.y - curFk.y;
            var fsx = curFk.w > 4 ? (prevFk.w / curFk.w) : 1;
            var fsy = curFk.h > 4 ? (prevFk.h / curFk.h) : 1;
            var isCompactCard = (fk === 'zc-main') || !!(curFk.el && curFk.el.classList && curFk.el.classList.contains('zone-compact'));
            if (isCompactCard) {
              var cfx = (prevFk.x + prevFk.w / 2) - (curFk.x + curFk.w / 2);
              var cfy = (prevFk.y + prevFk.h / 2) - (curFk.y + curFk.h / 2);
              if (Math.abs(cfx) > 0.5 || Math.abs(cfy) > 0.5) {
                trackAnim(node, curFk.el.animate(
                  [
                    { transform: 'translate3d(' + cfx.toFixed(2) + 'px,' + cfy.toFixed(2) + 'px,0)' },
                    { transform: 'translate3d(0,0,0)' }
                  ],
                  { duration: dur, delay: delay, easing: ease, fill: 'both' }
                ));
                touch(curFk.el);
              }
              continue;
            }
            var info = curFk.csInfo;
            if (!curFk.scaleFk && info && info.csChildren && info.csChildren.length && curFk.w > 4 && curFk.h > 4) {
              curFk.el.style.transformOrigin = '0 0';
              trackAnim(node, curFk.el.animate(
                [
                  { transform: 'translate3d(' + fx.toFixed(2) + 'px,' + fy.toFixed(2) + 'px,0) scale(' + fsx.toFixed(5) + ',' + fsy.toFixed(5) + ')' },
                  { transform: 'translate3d(0,0,0) scale(1,1)' }
                ],
                { duration: dur, delay: delay, easing: ease, fill: 'both' }
              ));
              touch(curFk.el);
              var minPinOx = info.minPinOx || 0;
              for (var csi = 0; csi < info.csChildren.length; csi++) {
                var cEntry = info.csChildren[csi];
                if (!cEntry.el) { continue; }
                cEntry.el.style.transformOrigin = (-cEntry.ox).toFixed(1) + 'px ' + (-cEntry.oy).toFixed(1) + 'px';
                trackAnim(node, cEntry.el.animate(
                  buildCardCsFrames(fsx, fsy, cEntry.keepX, cEntry.keepY, cEntry.pinRight, curFk.w, minPinOx, easeVals24),
                  { duration: dur, delay: delay, easing: 'linear', fill: 'both' }
                ));
                touch(cEntry.el);
              }
              if (Math.abs(fsx - 1) > 0.002) {
                if (info.rightPins && info.rightPins.length) {
                  var rpFrames = buildRightPinFrames(fsx, curFk.w, minPinOx, easeVals24);
                  for (var rpi = 0; rpi < info.rightPins.length; rpi++) {
                    var rpEntry = info.rightPins[rpi];
                    if (!rpEntry.el) { continue; }
                    trackAnim(node, rpEntry.el.animate(
                      rpFrames,
                      { duration: dur, delay: delay, easing: 'linear', fill: 'both' }
                    ));
                    touch(rpEntry.el);
                  }
                }
                if (info.stretchXs && info.stretchXs.length) {
                  var sxFrames = buildStretchXFrames(fsx, easeVals24);
                  for (var sxi = 0; sxi < info.stretchXs.length; sxi++) {
                    var sxEl = info.stretchXs[sxi];
                    if (!sxEl) { continue; }
                    sxEl.style.transformOrigin = '0 50%';
                    trackAnim(node, sxEl.animate(
                      sxFrames,
                      { duration: dur, delay: delay, easing: 'linear', fill: 'both' }
                    ));
                    touch(sxEl);
                  }
                }
              }
              if (fsy < 0.72 && curFk.el.querySelectorAll) {
                var dExtras = curFk.el.querySelectorAll('[data-detail-extra="1"]');
                var deDur = Math.max(120, Math.round(dur * 0.55));
                var deOff = Math.round(dur * 0.16);
                for (var dei = 0; dei < dExtras.length; dei++) {
                  touch(dExtras[dei]);
                  dExtras[dei].style.opacity = '0';
                  trackAnim(node, dExtras[dei].animate(
                    [{ opacity: 0 }, { opacity: 1 }],
                    { duration: deDur, delay: delay + deOff, easing: EASE_OUT_CUBIC_CSS, fill: 'both' }
                  ));
                }
                if (dExtras.length) { markEnd(delay + deOff + deDur); }
              }
            } else if (curFk.scaleFk && curFk.w > 4 && curFk.h > 4) {
              curFk.el.style.transformOrigin = '0 0';
              trackAnim(node, curFk.el.animate(
                [
                  { transform: 'translate3d(' + fx.toFixed(2) + 'px,' + fy.toFixed(2) + 'px,0) scale(' + fsx.toFixed(5) + ',' + fsy.toFixed(5) + ')' },
                  { transform: 'translate3d(0,0,0) scale(1,1)' }
                ],
                { duration: dur, delay: delay, easing: ease, fill: 'both' }
              ));
              touch(curFk.el);
            } else if (Math.abs(fx) > 1 || Math.abs(fy) > 1) {
              trackAnim(node, curFk.el.animate(
                [
                  { transform: 'translate3d(' + fx.toFixed(2) + 'px,' + fy.toFixed(2) + 'px,0)' },
                  { transform: 'translate3d(0,0,0)' }
                ],
                { duration: dur, delay: delay, easing: ease, fill: 'both' }
              ));
              touch(curFk.el);
            }
          }
          var extrasIn = pm.body.querySelectorAll('[data-zone-extra="1"]');
          var eiDur = Math.max(100, Math.round(dur * 0.60));
          var eiOff = Math.round(dur * 0.30);
          for (var eiIn = 0; eiIn < extrasIn.length; eiIn++) {
            trackAnim(node, extrasIn[eiIn].animate(
              [
                { opacity: 0, transform: 'translate3d(0,-6px,0)' },
                { opacity: 1, transform: 'translate3d(0,0,0)' }
              ],
              { duration: eiDur, delay: delay + eiOff, easing: EASE_OUT_CUBIC_CSS, fill: 'both' }
            ));
            touch(extrasIn[eiIn]);
          }
          if (extrasIn.length) { markEnd(delay + eiOff + eiDur); }
        }
      }

      node.__morphTouched = touched;
      donePairs.push({ node: node, rect: b });
    }

    var mySeq = ++morphSeq;
    var run = {
      timer: 0,
      seq: mySeq,
      finished: false,
      jobs: donePairs,
      onAllFinish: opts.onAllFinish || null
    };
    activeRun = run;

    function finishOnce() {
      if (!activeRun || activeRun.seq !== mySeq || activeRun.finished) { return; }
      activeRun.finished = true;
      if (activeRun.timer) {
        try { clearTimeout(activeRun.timer); } catch (e) { }
        activeRun.timer = 0;
      }
      var finCb = activeRun.onAllFinish;
      activeRun = null;
      finishBatch(donePairs);
      if (finCb) { finCb(); }
    }

    run.timer = setTimeout(finishOnce, maxEnd + 24);
    if (primaryAnim && maxEnd <= primaryEnd + 4) {
      primaryAnim.onfinish = finishOnce;
    }
  }

  AR.ZoneMorph = {
    ZONE_IDS: ZONE_IDS,
    sameRect: sameRect,
    clearMorph: clearMorph,
    setRectsOne: setRectsOne,
    setRects: setRects,
    snapshot: snapshot,
    prepareTarget: prepareTarget,
    animate: animate
  };
})();
