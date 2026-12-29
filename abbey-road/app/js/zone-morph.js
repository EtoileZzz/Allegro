/* ──────────────────────────────────────────────────────────────
   Allegro · 今日页三栏布局变形与 FLIP 引擎（AR.ZoneMorph）

   统一四段管线：
     1) snapshot()      —— 读取三栏当前真实视觉矩形（支持中途打断无缝接续）
     2) prepareTarget() —— 摘出旧内容/幽灵层、清理上轮动画、先把三栏落到目标尺寸，
                           保证随后的 renderToday() 直接按目标宽高渲染表格与 .day-pill
     3) animate()       —— 锁死 .zone-inner 防内部重排；3 个 .zone 外壳做
                           translate3d + 真实 width/height 补间（边框/圆角/阴影零压扁）；
                           同构子卡片做 GPU Box-Scale + 直接子元素 60 步 Counter-Scale
     4) commit()        —— 收尾取消动画、解锁 .zone-inner、写定最终几何
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

  var ZONE_IDS = { week: 'zoneWeek', today: 'zoneToday', next: 'zoneNext' };

  function byId(id) {
    return document.getElementById(id);
  }

  function sameRect(a, b) {
    return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5
      && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5;
  }

  function glassOf(node) {
    var k = node && node.firstElementChild;
    return (k && k.classList && k.classList.contains('zone-glass')) ? k : null;
  }

  /**
   * 采样 Counter-Scale 关键帧：围绕目标原点精确抵消父框 scale，保持内部文字 1:1 锐利。
   * keepY 为 true 时仅抵消横向 scaleX（例如左侧竖条 .nh-bar 保持 4px 宽同时贴合卡片高度）。
   */
  function buildCounterScaleFrames(sx0, sy0, sx1, sy1, easeName, keepY) {
    var kf = [];
    var steps = 60;
    for (var i = 0; i <= steps; i++) {
      var u = i / steps;
      var e = (AR.Motion && AR.Motion.cubicAt)
        ? AR.Motion.cubicAt(easeName, u)
        : (1 - Math.pow(1 - u, 3));
      var curSx = Math.max(0.05, sx0 + (sx1 - sx0) * e);
      var curSy = keepY ? 1 : Math.max(0.05, sy0 + (sy1 - sy0) * e);
      kf.push({
        offset: u,
        transform: 'scale(' + (1 / curSx).toFixed(4) + ',' + (1 / curSy).toFixed(4) + ')'
      });
    }
    return kf;
  }

  /**
   * 采集栏内共享元素 [data-fk] 坐标（相对 .zone border-box 左上角）。
   * 若存在整张周表 wk-table，仅采集 wk-table 本身，跳过内部子课程块。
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
    for (var i = 0; i < els.length && count < 32; i++) {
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

    // 1) 课程色块（最多 16 块）
    var blocks = body.querySelectorAll('.mg-block[data-fk^="wk-"], .wt-block[data-fk^="wk-"]');
    var bCount = 0;
    for (i = 0; i < blocks.length && bCount < 16; i++) {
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

    // 2) 顶部事件条（跨天迷你块合并外接矩形）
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
      } else {
        map[key] = {
          el: elNode, els: [elNode], mode: 'morph', isEvent: true,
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

    // 5) 左侧节次列（仅在非 mg-thin 且文字可见时做纯 Y 轴位移）
    var tbl = body.querySelector('.week-table, .mini-table');
    if (tbl && !tbl.classList.contains('mg-thin')) {
      var times = body.querySelectorAll('.mg-time[data-wk-time], .wt-time[data-wk-time]');
      for (i = 0; i < times.length; i++) {
        elNode = times[i];
        key = 'time:' + elNode.getAttribute('data-wk-time');
        if (Object.prototype.hasOwnProperty.call(map, key)) { continue; }
        er = elNode.getBoundingClientRect();
        if (!inView(er)) { continue; }
        map[key] = {
          el: elNode, els: [elNode], mode: 'translate-y',
          x: er.left - zoneRect.left, y: er.top - zoneRect.top,
          w: er.width, h: er.height
        };
      }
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
        if (eg.__egAnim) { try { eg.__egAnim.cancel(); } catch (e) { } eg.__egAnim = null; }
        if (eg.parentNode) { eg.parentNode.removeChild(eg); }
      }
      node.__extraGhosts = null;
    }
  }

  /**
   * 收尾：取消所有外框 / .zone-inner / 子卡片 Counter-Scale / 共享元素 / 幽灵层动画并恢复自然排版状态。
   */
  function clearMorph(node) {
    if (!node) { return; }
    node.classList.remove('zone-morphing');
    node.classList.remove('wk-has-shared');
    if (node.__morph) { try { node.__morph.cancel(); } catch (e) { } node.__morph = null; }
    node.style.transform = '';
    if (node.__fkCsEls && node.__fkCsEls.length) {
      for (var ci = 0; ci < node.__fkCsEls.length; ci++) {
        var csEl = node.__fkCsEls[ci];
        if (csEl.__fkAnim) { try { csEl.__fkAnim.cancel(); } catch (e) { } csEl.__fkAnim = null; }
        csEl.style.transformOrigin = '';
      }
      node.__fkCsEls = null;
    }
    var inner = node.querySelector ? node.querySelector('.zone-inner') : null;
    if (inner) {
      if (inner.__cScale) { try { inner.__cScale.cancel(); } catch (e) { } inner.__cScale = null; }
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
      var headR = inner.querySelector('.zone-head-right');
      if (headR) {
        if (headR.__hAnim) { try { headR.__hAnim.cancel(); } catch (e) { } headR.__hAnim = null; }
        if (headR.__toggleAnim) { try { headR.__toggleAnim.cancel(); } catch (e) { } headR.__toggleAnim = null; }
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
        var fks = body.querySelectorAll('[data-fk], [data-zone-extra], [data-wk-time], .mg-day, .wt-day, .mg-corner, .wt-corner, .mg-evlabel, .wt-evlabel, .ev-chip, .day-pill, .segmented, .zone-tools, .ev-list, .mini-foot');
        for (var i = 0; i < fks.length; i++) {
          if (fks[i].__fkAnim) { try { fks[i].__fkAnim.cancel(); } catch (e) { } fks[i].__fkAnim = null; }
          fks[i].style.transformOrigin = '';
        }
      }
    }
    if (node.__morphGhost) {
      if (node.__morphGhost.__gAnim) { try { node.__morphGhost.__gAnim.cancel(); } catch (e) { } node.__morphGhost.__gAnim = null; }
      if (node.__morphGhost.parentNode) { node.__morphGhost.parentNode.removeChild(node.__morphGhost); }
      node.__morphGhost = null;
    }
    removeExtraGhosts(node);
    if (node.__toggleGhost) {
      if (node.__toggleGhost.__tgAnim) { try { node.__toggleGhost.__tgAnim.cancel(); } catch (e) { } node.__toggleGhost.__tgAnim = null; }
      if (node.__toggleGhost.parentNode) { node.__toggleGhost.parentNode.removeChild(node.__toggleGhost); }
      node.__toggleGhost = null;
    }
    var gl = glassOf(node);
    if (gl) {
      if (gl.__glassAnim) { try { gl.__glassAnim.cancel(); } catch (e) { } gl.__glassAnim = null; }
      gl.style.transform = '';
    }
  }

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

  function setRects(rects) {
    for (var k in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
      var node = byId(ZONE_IDS[k]);
      var r = rects[k];
      if (!node || !r) { continue; }
      setRectsOne(node, r);
    }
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

    if (snap && snap.zones) {
      for (var k in ZONE_IDS) {
        if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, k)) { continue; }
        var zNode = byId(ZONE_IDS[k]);
        var zSnap = snap.zones[k];
        if (!zNode || !zSnap) { continue; }
        var nextCompact = !!nextCompactMap[k];
        var targetCls = nextWidthCls[k] || zSnap.widthCls;
        var oldBody = zNode.querySelector('.zone-body');
        var weekStructFlip = (k === 'week') && (((prevEx === 'week') !== (nextEx === 'week')) || (zSnap.wasNarrowMini !== (targetCls === 'w-xs')));
        var todayDensityFlip = (k === 'today') && (zSnap.wasNarrowSimple !== ((targetCls === 'w-xs') && nextEx !== 'today'));
        var structFlip = weekStructFlip || todayDensityFlip;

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

        // 先彻底清掉上轮残留动画与旧 ghost，再写入目标矩形供 renderToday 直接按终态布局
        clearMorph(zNode);
        if (targetRects && targetRects[k]) {
          var tr = targetRects[k];
          zNode.style.left = tr.x + 'px';
          zNode.style.top = tr.y + 'px';
          zNode.style.width = tr.w + 'px';
          zNode.style.height = tr.h + 'px';
        }
      }
    } else if (targetRects) {
      setRects(targetRects);
    }
  }

  /**
   * 采集卡片直接子元素，用于 Box-Scale 时的 60 步 Counter-Scale 抵消（0 文字压扁）。
   */
  function collectCsChildren(cardEl, cardRect) {
    var list = [];
    if (!cardEl || !cardEl.children || !cardRect) { return list; }
    for (var i = 0; i < cardEl.children.length; i++) {
      var ch = cardEl.children[i];
      if (!ch || ch.nodeType !== 1) { continue; }
      var cs = getComputedStyle(ch);
      if (cs.display === 'none' || cs.display === 'inline') { continue; }
      var cr = ch.getBoundingClientRect();
      if (cr.width <= 0 || cr.height <= 0) { continue; }
      var keepY = ch.classList && ch.classList.contains('nh-bar');
      list.push({
        el: ch,
        ox: cr.left - cardRect.left,
        oy: cr.top - cardRect.top,
        keepY: !!keepY
      });
    }
    return list;
  }

  /**
   * 阶段 3 & 4：锁死 .zone-inner + 外框 translate3d/width/height + 子元素 FLIP + 干净收尾。
   */
  function animate(from, to, opts) {
    opts = opts || {};
    var speed = Number(opts.animationSpeed || 1) || 1;
    var collapse = !!opts.collapse;
    var style = AR.Motion ? AR.Motion.dir('zoneFocus', collapse ? 'out' : 'in') : null;
    var dur = Math.round(((style && style.dur != null) ? style.dur : (collapse ? 260 : 420)) / speed);
    var easeName = (style && style.ease) || (collapse ? 'quint' : 'emphasized');
    var ease = AR.Motion ? AR.Motion.ease(easeName) : 'cubic-bezier(.05,.70,.10,1)';
    if (!dur) {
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
    for (var rk in ZONE_IDS) {
      if (!Object.prototype.hasOwnProperty.call(ZONE_IDS, rk)) { continue; }
      var rn = byId(ZONE_IDS[rk]);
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
      var contentW = Math.max(40, rb.w - bw - padL - padR);
      var contentH = Math.max(40, rb.h - bh - padT - padB);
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
      var curBadgeLeft = (curBadge && curBadge.offsetWidth > 0) ? (curBadge.getBoundingClientRect().left - nRect.left) : null;
      var curToggleVisible = !!(curToggle && curToggle.offsetWidth > 0);
      var targetHeadUsed = rHead ? ((rHead.offsetHeight || 28) + (parseFloat(getComputedStyle(rHead).marginBottom) || 0)) : 0;
      var bodyH = Math.max(40, contentH - targetHeadUsed);

      var m = {
        node: rn, a: ra, b: rb,
        inner: rInner, head: rHead, body: rBody, headR: headR,
        padL: padL, padR: padR, padT: padT, padB: padB,
        contentW: contentW, contentH: contentH, bodyH: bodyH,
        headGap: headGap, curBadgeLeft: curBadgeLeft, curToggleVisible: curToggleVisible,
        zSnap: zSnap, isSameStruct: isSameStruct,
        newWeekBlocks: null, newDayPill: null
      };

      if (rk === 'week' && !isSameStruct && zSnap && zSnap.weekBlocks && rBody && !rn.classList.contains('compact') && !rBody.querySelector('.month-grid, .month-cal')) {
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
      if (opts.onAllFinish) { opts.onAllFinish(); }
      return;
    }

    var newFksMap = {};
    if (useFlipSync && snap) {
      for (var j = 0; j < activeKeys.length; j++) {
        var fkKey = activeKeys[j];
        var fm = metricsMap[fkKey];
        if (!fm.isSameStruct) { continue; }
        var fMap = collectZoneFks(fm.node, fm.node.getBoundingClientRect());
        var oldFkMap = (fm.zSnap && fm.zSnap.fks) || {};
        for (var cf in fMap) {
          if (!Object.prototype.hasOwnProperty.call(fMap, cf)) { continue; }
          var cItem = fMap[cf];
          var oItem = oldFkMap[cf];
          if (oItem && !cItem.scaleFk && (Math.abs(oItem.w - cItem.w) > 1 || Math.abs(oItem.h - cItem.h) > 1)) {
            cItem.csChildren = collectCsChildren(cItem.el, cItem.el.getBoundingClientRect());
          }
        }
        newFksMap[fkKey] = fMap;
      }
    }

    /* 3b) 批量写阶段：锁死 .zone-inner 到目标宽高（绝对定位 + contain），挂回幽灵层 */
    for (var i = 0; i < activeKeys.length; i++) {
      var ak = activeKeys[i];
      var am = metricsMap[ak];
      var zNode = am.node;
      zNode.classList.add('zone-morphing');
      if (am.inner) {
        am.inner.style.position = 'absolute';
        am.inner.style.left = am.padL + 'px';
        am.inner.style.right = am.padR + 'px';
        am.inner.style.top = am.padT + 'px';
        am.inner.style.height = am.contentH + 'px';
      }
      var extraClipR = (am.padR || 0) + Math.max(0, Math.ceil(am.a.w - am.b.w));
      var extraClipB = am.isSameStruct ? Math.max(0, Math.ceil(am.a.h - am.b.h)) : 0;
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
    }

    for (var fIdx = 0; fIdx < activeKeys.length; fIdx++) {
      void metricsMap[activeKeys[fIdx]].node.offsetWidth;
    }

    /* 3c) WAAPI 同批起跑 */
    var totalAnims = activeKeys.length;
    var finishedAnims = 0;
    for (var p = 0; p < activeKeys.length; p++) {
      var pk = activeKeys[p];
      var pm = metricsMap[pk];
      var node = pm.node, a = pm.a, b = pm.b;
      var delay = stagger * p;
      var dx = a.x - b.x, dy = a.y - b.y;

      // 外壳同线程插值 left / top / width / height（消除主线程 width 与合成线程 transform 差 1 帧导致的右边缘闪烁）
      node.__morph = node.animate(
        [
          { left: a.x.toFixed(1) + 'px', top: a.y.toFixed(1) + 'px', width: a.w.toFixed(1) + 'px', height: a.h.toFixed(1) + 'px' },
          { left: b.x.toFixed(1) + 'px', top: b.y.toFixed(1) + 'px', width: b.w.toFixed(1) + 'px', height: b.h.toFixed(1) + 'px' }
        ],
        { duration: dur, delay: delay, easing: ease, fill: 'both' }
      );

      if (pm.headR && pm.headR.animate && pm.zSnap && pm.zSnap.toggleVisible !== pm.curToggleVisible && pm.zSnap.badgeLeft != null && pm.curBadgeLeft != null) {
        var shiftX = (pm.zSnap.badgeLeft - a.w) - (pm.curBadgeLeft - b.w);
        var maxLeft = (pm.headGap != null) ? Math.max(0, pm.headGap - 8) : Math.abs(shiftX);
        if (shiftX < 0) { shiftX = -Math.min(-shiftX, maxLeft); }
        if (Math.abs(shiftX) > 0.5) {
          pm.headR.__hAnim = pm.headR.animate(
            [
              { transform: 'translate3d(' + shiftX.toFixed(1) + 'px,0,0)' },
              { transform: 'translate3d(0,0,0)' }
            ],
            { duration: dur, delay: delay, easing: ease, fill: 'both' }
          );
        }
      }

      if (pm.zSnap && !pm.zSnap.toggleVisible && pm.curToggleVisible && pm.headR) {
        var headToggle = pm.headR.querySelector('.zone-toggle');
        if (headToggle && headToggle.animate) {
          pm.headR.__toggleAnim = headToggle.animate(
            [
              { opacity: 0, transform: 'scale(0.75)' },
              { opacity: 1, transform: 'scale(1)' }
            ],
            {
              duration: Math.max(100, Math.round(dur * 0.60)),
              delay: delay + Math.round(dur * 0.25),
              easing: 'ease-out',
              fill: 'both'
            }
          );
        }
      }

      if (node.__toggleGhost && node.__toggleGhost.animate) {
        var tgEl = node.__toggleGhost;
        tgEl.__tgAnim = tgEl.animate(
          [
            { opacity: 1, transform: 'scale(1)' },
            { opacity: 0, transform: 'scale(0.82)' }
          ],
          { duration: Math.round(110 / speed), delay: delay, easing: 'ease-out', fill: 'forwards' }
        );
        tgEl.__tgAnim.onfinish = (function (elOut, zRef) {
          return function () {
            if (elOut.parentNode) { elOut.parentNode.removeChild(elOut); }
            if (zRef.__toggleGhost === elOut) { zRef.__toggleGhost = null; }
          };
        })(tgEl, node);
      }

      if (pm.zSnap && pm.zSnap.badgeLeft == null && pm.curBadgeLeft != null && pm.headR) {
        var headBadge = pm.headR.querySelector('.zone-badge');
        if (headBadge && headBadge.animate) {
          headBadge.__badgeAnim = headBadge.animate(
            [{ opacity: 0 }, { opacity: 1 }],
            {
              duration: Math.max(100, Math.round(dur * 0.52)),
              delay: delay + Math.round(dur * 0.14),
              easing: 'ease-out',
              fill: 'both'
            }
          );
        }
      }

      if (pm.zSnap && !pm.isSameStruct && node.__morphGhost && pm.body) {
        var growing = (b.w * b.h) >= (a.w * a.h);
        var ghostCompact = node.__morphGhost.classList.contains('is-compact');
        var bodyCompact = node.classList.contains('compact');
        var ghostDur = Math.max(90, Math.round(dur * 0.36));
        var bodyDelay = delay + Math.max(24, Math.round(dur * 0.10));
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

        node.__morphGhost.style.transformOrigin = ghostCompact ? 'center center' : 'top center';
        node.__morphGhost.__gAnim = node.__morphGhost.animate(
          [
            { opacity: 1, transform: 'scale(1)' },
            { opacity: 0, transform: 'scale(0.992)' }
          ],
          { duration: ghostDur, delay: delay, easing: 'ease-in', fill: 'forwards' }
        );
        node.__morphGhost.__gAnim.onfinish = (function (gEl, zRef) {
          return function () {
            if (gEl.parentNode) { gEl.parentNode.removeChild(gEl); }
            if (zRef.__morphGhost === gEl) { zRef.__morphGhost = null; }
          };
        })(node.__morphGhost, node);

        if (matchedWeekKeys.length > 0) {
          node.classList.add('wk-has-shared');
          pm.body.style.setProperty('--wk-skel-dur', Math.max(120, Math.round(dur * 0.52)) + 'ms');
          pm.body.style.setProperty('--wk-skel-delay', (delay + Math.max(28, Math.round(dur * 0.14))) + 'ms');
          pm.body.style.setProperty('--wk-text-dur', dur + 'ms');
          var newTbl = pm.body.querySelector('.week-table, .mini-table');
          if (newTbl) { newTbl.classList.add('wk-flipping'); }
          var sibs = pm.body.querySelectorAll('.segmented, .zone-tools, .ev-list, .mini-foot');
          for (var si = 0; si < sibs.length; si++) {
            if (sibs[si].animate) {
              sibs[si].__fkAnim = sibs[si].animate(
                [
                  { opacity: 0, transform: 'translate3d(0,' + (growing ? 4 : -4) + 'px,0)' },
                  { opacity: 1, transform: 'translate3d(0,0,0)' }
                ],
                { duration: bodyDur, delay: bodyDelay, easing: 'ease-out', fill: 'both' }
              );
            }
          }
          for (var mwi = 0; mwi < matchedWeekKeys.length; mwi++) {
            var mKey = matchedWeekKeys[mwi];
            var prevB = pm.zSnap.weekBlocks[mKey];
            var curB = pm.newWeekBlocks[mKey];
            if (!prevB || !curB || curB.w < 2 || curB.h < 2) { continue; }
            var prevEls = prevB.els || (prevB.el ? [prevB.el] : []);
            for (var pei = 0; pei < prevEls.length; pei++) {
              if (prevEls[pei]) { prevEls[pei].style.opacity = '0'; }
            }
            var curEls = curB.els || (curB.el ? [curB.el] : []);
            var mode = curB.mode || 'morph';
            for (var cei = 0; cei < curEls.length; cei++) {
              var cEl = curEls[cei];
              if (!cEl || !cEl.animate) { continue; }
              cEl.classList.add('wk-flip-shared');
              if (curB.isEvent && cEl.parentNode && cEl.parentNode.classList) {
                cEl.parentNode.classList.add('wk-flip-host');
              }
              if (mode === 'translate-center') {
                var cfx = (prevB.x + prevB.w / 2) - (curB.x + curB.w / 2);
                var cfy = (prevB.y + prevB.h / 2) - (curB.y + curB.h / 2);
                cEl.__fkAnim = cEl.animate(
                  [
                    { transform: 'translate3d(' + cfx.toFixed(1) + 'px,' + cfy.toFixed(1) + 'px,0)' },
                    { transform: 'translate3d(0,0,0)' }
                  ],
                  { duration: dur, delay: delay, easing: ease, fill: 'both' }
                );
              } else if (mode === 'translate-y') {
                var tfy = (prevB.y + prevB.h / 2) - (curB.y + curB.h / 2);
                if (cEl.classList.contains('wt-time')) { cEl.classList.add('wk-flip-time-in'); }
                cEl.__fkAnim = cEl.animate(
                  [
                    { transform: 'translate3d(0,' + tfy.toFixed(1) + 'px,0)' },
                    { transform: 'translate3d(0,0,0)' }
                  ],
                  { duration: dur, delay: delay, easing: ease, fill: 'both' }
                );
              } else {
                var erItem = (curEls.length > 1) ? cEl.getBoundingClientRect() : null;
                var tzRect = erItem ? node.getBoundingClientRect() : null;
                var tx = erItem ? (erItem.left - tzRect.left) : curB.x;
                var ty = erItem ? (erItem.top - tzRect.top) : curB.y;
                var tw = erItem ? erItem.width : curB.w;
                var th = erItem ? erItem.height : curB.h;
                if (tw < 2 || th < 2) { continue; }
                if (cEl.classList.contains('wt-block') || cEl.classList.contains('ev-span')) {
                  cEl.classList.add('wk-flip-text-in');
                }
                var wfx = prevB.x - tx;
                var wfy = prevB.y - ty;
                var wfsx = prevB.w / tw;
                var wfsy = prevB.h / th;
                cEl.style.transformOrigin = '0 0';
                cEl.__fkAnim = cEl.animate(
                  [
                    { transform: 'translate3d(' + wfx.toFixed(1) + 'px,' + wfy.toFixed(1) + 'px,0) scale(' + wfsx.toFixed(4) + ',' + wfsy.toFixed(4) + ')' },
                    { transform: 'translate3d(0,0,0) scale(1,1)' }
                  ],
                  { duration: dur, delay: delay, easing: ease, fill: 'both' }
                );
              }
            }
          }
          if (pm.zSnap.weekDayPill && pm.newDayPill && pm.newDayPill.el && pm.newDayPill.w > 2 && pm.newDayPill.h > 2) {
            if (pm.zSnap.weekDayPill.el) { pm.zSnap.weekDayPill.el.style.opacity = '0'; }
            var curPTx = Number(pm.newDayPill.el.__tx) || 0;
            var curPTy = Number(pm.newDayPill.el.__ty) || 0;
            var pfx = pm.zSnap.weekDayPill.x - pm.newDayPill.x;
            var pfy = pm.zSnap.weekDayPill.y - pm.newDayPill.y;
            var pfsx = pm.zSnap.weekDayPill.w / pm.newDayPill.w;
            var pfsy = pm.zSnap.weekDayPill.h / pm.newDayPill.h;
            pm.newDayPill.el.style.transformOrigin = '0 0';
            pm.newDayPill.el.__fkAnim = pm.newDayPill.el.animate(
              [
                { transform: 'translate3d(' + (curPTx + pfx).toFixed(1) + 'px,' + (curPTy + pfy).toFixed(1) + 'px,0) scale(' + pfsx.toFixed(4) + ',' + pfsy.toFixed(4) + ')' },
                { transform: 'translate3d(' + curPTx.toFixed(1) + 'px,' + curPTy.toFixed(1) + 'px,0) scale(1,1)' }
              ],
              { duration: dur, delay: delay, easing: ease, fill: 'both' }
            );
          }
        } else {
          pm.body.style.transformOrigin = bodyCompact ? 'center center' : 'top center';
          var inY = growing ? 4 : -3;
          pm.body.__bAnim = pm.body.animate(
            [
              { opacity: 0, transform: 'translate3d(0,' + inY + 'px,0)' },
              { opacity: 1, transform: 'translate3d(0,0,0)' }
            ],
            { duration: bodyDur, delay: bodyDelay, easing: 'ease-out', fill: 'both' }
          );
        }
      } else if (pm.isSameStruct) {
        if (node.__extraGhosts && node.__extraGhosts.length) {
          for (var gi = 0; gi < node.__extraGhosts.length; gi++) {
            var egNode = node.__extraGhosts[gi];
            egNode.__egAnim = egNode.animate(
              [
                { opacity: 1, transform: 'translate3d(0,0,0)' },
                { opacity: 0, transform: 'translate3d(0,-4px,0)' }
              ],
              { duration: extraOutDur, delay: delay, easing: 'ease-in', fill: 'forwards' }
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
          var fkDelta = {};
          for (var dk in curMap) {
            if (!Object.prototype.hasOwnProperty.call(curMap, dk)) { continue; }
            var dPrev = oldMap[dk], dCur = curMap[dk];
            if (!dPrev || !dCur) { continue; }
            fkDelta[dk] = { dx: dPrev.x - dCur.x, dy: dPrev.y - dCur.y };
          }
          var csTracked = [];
          for (var fk in curMap) {
            if (!Object.prototype.hasOwnProperty.call(curMap, fk)) { continue; }
            var prevFk = oldMap[fk], curFk = curMap[fk];
            if (!prevFk || !curFk) { continue; }
            var fx = fkDelta[fk].dx, fy = fkDelta[fk].dy;
            var pFkEl = (curFk.el && curFk.el.parentNode && curFk.el.parentNode.closest)
              ? curFk.el.parentNode.closest('[data-fk]') : null;
            if (pFkEl) {
              var pFkKey = pFkEl.getAttribute('data-fk');
              if (pFkKey && Object.prototype.hasOwnProperty.call(fkDelta, pFkKey) && curMap[pFkKey] && !curMap[pFkKey].scaleFk) {
                fx -= fkDelta[pFkKey].dx;
                fy -= fkDelta[pFkKey].dy;
              }
            }
            var fsx = curFk.w > 4 ? (prevFk.w / curFk.w) : 1;
            var fsy = curFk.h > 4 ? (prevFk.h / curFk.h) : 1;
            if (!curFk.scaleFk && curFk.csChildren && curFk.csChildren.length && curFk.w > 4 && curFk.h > 4) {
              curFk.el.style.transformOrigin = '0 0';
              curFk.el.__fkAnim = curFk.el.animate(
                [
                  { transform: 'translate3d(' + fx.toFixed(1) + 'px,' + fy.toFixed(1) + 'px,0) scale(' + fsx.toFixed(4) + ',' + fsy.toFixed(4) + ')' },
                  { transform: 'translate3d(0,0,0) scale(1,1)' }
                ],
                { duration: dur, delay: delay, easing: ease, fill: 'both' }
              );
              for (var csi = 0; csi < curFk.csChildren.length; csi++) {
                var cEntry = curFk.csChildren[csi];
                if (!cEntry.el || !cEntry.el.animate) { continue; }
                cEntry.el.style.transformOrigin = (-cEntry.ox).toFixed(1) + 'px ' + (-cEntry.oy).toFixed(1) + 'px';
                cEntry.el.__fkAnim = cEntry.el.animate(
                  buildCounterScaleFrames(fsx, fsy, 1, 1, easeName, cEntry.keepY),
                  { duration: dur, delay: delay, easing: 'linear', fill: 'both' }
                );
                csTracked.push(cEntry.el);
              }
            } else if (curFk.scaleFk && curFk.w > 4 && curFk.h > 4) {
              curFk.el.style.transformOrigin = '0 0';
              curFk.el.__fkAnim = curFk.el.animate(
                [
                  { transform: 'translate3d(' + fx.toFixed(1) + 'px,' + fy.toFixed(1) + 'px,0) scale(' + fsx.toFixed(4) + ',' + fsy.toFixed(4) + ')' },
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
          if (csTracked.length) { node.__fkCsEls = csTracked; }
          var extrasIn = pm.body.querySelectorAll('[data-zone-extra="1"]');
          for (var eiIn = 0; eiIn < extrasIn.length; eiIn++) {
            extrasIn[eiIn].__fkAnim = extrasIn[eiIn].animate(
              [
                { opacity: 0, transform: 'translate3d(0,-6px,0)' },
                { opacity: 1, transform: 'translate3d(0,0,0)' }
              ],
              {
                duration: Math.max(100, Math.round(dur * 0.60)),
                delay: delay + Math.round(dur * 0.30),
                easing: 'ease-out',
                fill: 'both'
              }
            );
          }
        }
      }

      node.__morph.onfinish = (function (target, rect) {
        return function () {
          setRectsOne(target, rect);
          finishedAnims++;
          if (finishedAnims >= totalAnims && opts.onAllFinish) { opts.onAllFinish(); }
        };
      })(node, b);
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
