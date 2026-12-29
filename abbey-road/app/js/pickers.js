/* ──────────────────────────────────────────────────────────────
   Allegro · 自绘毛玻璃日期与时间选择器（严格 ES5）
   统一经由 AR.UI.openModal 弹出，复用应用毛玻璃解耦壳、动效、焦点与弹窗栈。
   · AR.Pickers.openTime(opts)  — 24h 双圈精密表盘（最短弧线单臂 + 非整5分中心圆点
                                   + 6段低饱和昼夜氛围光 + 数字鼓直输 + 触控板表冠手势）
   · AR.Pickers.openDate(opts)  — 毛玻璃月历（学期周次 + 长按拖动框选区间
                                   + 初开不显区间蓝条 + 点年月快选 + 触控板翻月 + 点确定才收起）
   · AR.Pickers.enhance(root)   — 自动增强容器内所有 input[type="date"|"time"]
   · AR.Pickers.sync(el)        — 当外部脚本直接改写原 input.value 时刷新触发框
   · AR.Pickers.isOpen() / closeTop()
   ────────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  var CLOCK_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  var CAL_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16.5" rx="2.5"/><path d="M8 2.5v3.5M16 2.5v3.5M3 9.5h18"/></svg>';

  function pad(n) { return n < 10 ? ('0' + n) : String(n); }
  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function parseTimeMin(s) {
    var m = /^(\d{1,2}):(\d{1,2})$/.exec(String(s || '').trim());
    if (!m) { return -1; }
    var h = parseInt(m[1], 10);
    var mn = parseInt(m[2], 10);
    if (h < 0 || h > 23 || mn < 0 || mn > 59) { return -1; }
    return h * 60 + mn;
  }
  function clampDateKey(k, minK, maxK) {
    if (!k) { return k; }
    if (minK && maxK && minK > maxK) { return k; }
    if (minK && k < minK) { return minK; }
    if (maxK && k > maxK) { return maxK; }
    return k;
  }
  function parseKey(k) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(k || '').trim());
    if (!m) { return null; }
    var y = Number(m[1]), mo = Number(m[2]), dy = Number(m[3]);
    if (mo < 1 || mo > 12 || dy < 1 || dy > 31) { return null; }
    var d = new Date(y, mo - 1, dy);
    if (isNaN(d.getTime())) { return null; }
    if (d.getFullYear() !== y || d.getMonth() !== (mo - 1) || d.getDate() !== dy) { return null; }
    return d;
  }
  function mondayOf(d) {
    var c = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var wd = c.getDay() || 7;
    c.setDate(c.getDate() - wd + 1);
    return c;
  }
  function isDarkTheme() {
    if (!document.body) { return false; }
    return document.body.getAttribute('data-theme') === 'dark';
  }
  function weekNoText(monDate) {
    if (!window.AR || !AR.Schedule || !AR.Schedule.weekNumber) { return ''; }
    try {
      var sem = (AR.Store && AR.Store.currentSemester) ? AR.Store.currentSemester() : null;
      var maxW = (sem && sem.weekCount) ? Number(sem.weekCount) : 25;
      if (!isFinite(maxW) || maxW <= 0) { maxW = 25; }
      var wn = AR.Schedule.weekNumber(monDate);
      return (wn >= 1 && wn <= maxW) ? ('W' + wn) : '';
    } catch (e) { return ''; }
  }
  function fireInputChange(el) {
    if (!el) { return; }
    var names = ['input', 'change'];
    for (var i = 0; i < names.length; i++) {
      try {
        var ev = document.createEvent('Event');
        ev.initEvent(names[i], true, true);
        el.dispatchEvent(ev);
      } catch (e) { }
    }
  }
  function haptic(kind, node) {
    if (window.AR && AR.Bridge && AR.Bridge.haptic) {
      try { AR.Bridge.haptic(kind || 'light', node || false); } catch (e) { }
    }
  }
  function isTargetInControls(target, sel) {
    return !!(target && target.closest && target.closest(sel));
  }

  /* ── 6 段低饱和光学昼夜配色 ── */
  function solarInfo(h) {
    if (h >= 5 && h <= 7) {
      return {
        color: '#6E9BC8', ink: '#ffffff', textL: '#3E6B98', textD: '#B8D4F0',
        wash: 'radial-gradient(ellipse at 50% 0%, rgba(110,155,200,.24), rgba(214,166,174,.11) 52%, transparent 82%)'
      };
    }
    if (h >= 8 && h <= 11) {
      return {
        color: '#5687D6', ink: '#ffffff', textL: '#2E5CA8', textD: '#A8C7FA',
        wash: 'radial-gradient(ellipse at 50% 0%, rgba(86,135,214,.22), rgba(145,196,232,.10) 54%, transparent 82%)'
      };
    }
    if (h >= 12 && h <= 16) {
      return {
        color: '#C6924A', ink: '#1a1204', textL: '#8C6223', textD: '#EBC78A',
        wash: 'radial-gradient(ellipse at 50% 0%, rgba(198,146,74,.22), rgba(224,196,142,.10) 54%, transparent 82%)'
      };
    }
    if (h >= 17 && h <= 19) {
      return {
        color: '#D07462', ink: '#ffffff', textL: '#9C4838', textD: '#F0AFA2',
        wash: 'radial-gradient(ellipse at 50% 0%, rgba(208,116,98,.23), rgba(218,162,118,.11) 54%, transparent 82%)'
      };
    }
    if (h >= 20 && h <= 22) {
      return {
        color: '#757FC9', ink: '#ffffff', textL: '#49529A', textD: '#B8BFF0',
        wash: 'radial-gradient(ellipse at 50% 0%, rgba(117,127,201,.24), rgba(102,116,184,.09) 55%, transparent 82%)'
      };
    }
    return {
      color: '#8590BC', ink: '#0d111a', textL: '#4F5A84', textD: '#C4CCE8',
      wash: 'radial-gradient(ellipse at 50% 0%, rgba(133,144,188,.22), rgba(156,168,204,.07) 55%, transparent 82%)'
    };
  }

  /* ══════════════════════════════════════════════════════════════
     1. 时间选择器（24h 双圈表盘 · 走 AR.UI.openModal）
     ══════════════════════════════════════════════════════════════ */
  var tpHandle = null, tpRefs = null, tpKeyHandler = null;
  var TP_CX = 124, TP_CY = 124, TP_R_OUT = 93, TP_R_IN = 60, TP_HALO_R = 18;
  var tpState = {
    open: false, h: 12, m: 0, field: 'h', snap5: false,
    armAngle: 0, lastField: null, onConfirm: null, maxHM: ''
  };

  function buildTimeBody() {
    var body = document.createElement('div');
    body.className = 'dt-time-body';
    body.innerHTML = ''
      + '<div class="dt-drums">'
      + '  <div class="dt-slot active" data-tp="wrapH">'
      + '    <span class="dt-slot-ghost" data-tp="prevH">11</span>'
      + '    <input class="dt-slot-in" data-tp="inH" type="text" inputmode="numeric" maxlength="2" aria-label="小时">'
      + '    <span class="dt-slot-ghost" data-tp="nextH">13</span>'
      + '  </div>'
      + '  <span class="dt-colon">:</span>'
      + '  <div class="dt-slot" data-tp="wrapM">'
      + '    <span class="dt-slot-ghost" data-tp="prevM">59</span>'
      + '    <input class="dt-slot-in" data-tp="inM" type="text" inputmode="numeric" maxlength="2" aria-label="分钟">'
      + '    <span class="dt-slot-ghost" data-tp="nextM">01</span>'
      + '  </div>'
      + '</div>'
      + '<div class="dt-dial smooth" data-tp="dial">'
      + '  <div class="dt-dial-bg"></div>'
      + '  <div class="dt-dial-ring" data-tp="ring"></div>'
      + '  <svg class="dt-dial-ticks" data-tp="ticks" viewBox="0 0 248 248" aria-hidden="true"></svg>'
      + '  <div class="dt-arm" data-tp="arm">'
      + '    <div class="dt-stem" data-tp="stem"></div>'
      + '    <div class="dt-halo" data-tp="halo"><i class="dt-halo-dot"></i></div>'
      + '  </div>'
      + '  <div class="dt-dial-dot"></div>'
      + '  <div class="dt-nums" data-tp="nums"></div>'
      + '</div>';

    var refs = {
      card: null,
      wash: null,
      dot: null,
      wrapH: body.querySelector('[data-tp="wrapH"]'),
      wrapM: body.querySelector('[data-tp="wrapM"]'),
      inH: body.querySelector('[data-tp="inH"]'),
      inM: body.querySelector('[data-tp="inM"]'),
      prevH: body.querySelector('[data-tp="prevH"]'),
      nextH: body.querySelector('[data-tp="nextH"]'),
      prevM: body.querySelector('[data-tp="prevM"]'),
      nextM: body.querySelector('[data-tp="nextM"]'),
      dial: body.querySelector('[data-tp="dial"]'),
      ring: body.querySelector('[data-tp="ring"]'),
      ticks: body.querySelector('[data-tp="ticks"]'),
      arm: body.querySelector('[data-tp="arm"]'),
      stem: body.querySelector('[data-tp="stem"]'),
      halo: body.querySelector('[data-tp="halo"]'),
      nums: body.querySelector('[data-tp="nums"]')
    };

    /* 60 格刻度 */
    var svgNS = 'http://www.w3.org/2000/svg';
    var i;
    for (i = 0; i < 60; i++) {
      var maj = (i % 5 === 0);
      var a = (i * 6 - 90) * Math.PI / 180;
      var ln = document.createElementNS(svgNS, 'line');
      ln.setAttribute('x1', (TP_CX + Math.cos(a) * (maj ? 110 : 115)).toFixed(1));
      ln.setAttribute('y1', (TP_CY + Math.sin(a) * (maj ? 110 : 115)).toFixed(1));
      ln.setAttribute('x2', (TP_CX + Math.cos(a) * 119).toFixed(1));
      ln.setAttribute('y2', (TP_CY + Math.sin(a) * 119).toFixed(1));
      ln.setAttribute('stroke', 'currentColor');
      ln.setAttribute('stroke-width', maj ? '1.25' : '0.8');
      ln.setAttribute('stroke-linecap', 'round');
      ln.setAttribute('opacity', maj ? '0.32' : '0.14');
      refs.ticks.appendChild(ln);
    }

    /* 表盘拖动 */
    var dragging = false;
    function pickPt(cx, cy) {
      if (!tpRefs || tpRefs !== refs) { return; }
      var r = refs.dial.getBoundingClientRect();
      var dx = cx - (r.left + r.width / 2);
      var dy = cy - (r.top + r.height / 2);
      var dist = Math.sqrt(dx * dx + dy * dy);
      var ang = Math.atan2(dy, dx) * 180 / Math.PI + 90;
      if (ang < 0) { ang += 360; }
      if (tpState.field === 'h') {
        var idx = Math.round(ang / 30) % 12;
        tpState.h = (dist < r.width * 0.31) ? (idx + 12) : idx;
      } else {
        var rawM = Math.round(ang / 6) % 60;
        tpState.m = tpState.snap5 ? (Math.round(rawM / 5) * 5 % 60) : rawM;
      }
      renderTime();
    }
    refs.dial.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button !== 0) { return; }
      dragging = true;
      refs.dial.classList.remove('smooth');
      try { refs.dial.setPointerCapture(e.pointerId); } catch (err) { }
      pickPt(e.clientX, e.clientY);
    });
    refs.dial.addEventListener('pointermove', function (e) {
      if (!dragging) { return; }
      pickPt(e.clientX, e.clientY);
    });
    function endDialDrag(e) {
      if (!dragging) { return; }
      dragging = false;
      refs.dial.classList.add('smooth');
      if (e && e.type === 'pointerup') { pickPt(e.clientX, e.clientY); }
      if (e && e.type === 'pointerup' && tpState.field === 'h') {
        tpState.field = 'm';
        haptic('light', false);
        renderTime();
      }
    }
    refs.dial.addEventListener('pointerup', endDialDrag);
    refs.dial.addEventListener('pointercancel', endDialDrag);

    /* 触控板表冠手势（阻尼防乱飞） */
    var accY = 0, accX = 0, accPinch = 0, lastX = 0, lastPinch = 0;
    function stepVal(which, steps) {
      if (which === 'h') {
        tpState.h = (tpState.h + (steps % 24) + 24) % 24;
      } else {
        var mul = tpState.snap5 ? 5 : 1;
        tpState.m = (tpState.m + ((steps * mul) % 60) + 60) % 60;
        if (tpState.snap5) { tpState.m = Math.round(tpState.m / 5) * 5 % 60; }
      }
      renderTime();
    }
    function onCrownWheel(e, forced) {
      e.preventDefault();
      e.stopPropagation();
      var now = Date.now();
      if (e.ctrlKey) {
        if (now - lastPinch < 340) { return; }
        accPinch += e.deltaY;
        if (Math.abs(accPinch) >= 16) {
          var pinchIn = accPinch > 0;
          accPinch = 0;
          lastPinch = now;
          if (tpState.field === 'h') {
            if (pinchIn && tpState.h < 12) { tpState.h += 12; }
            else if (!pinchIn && tpState.h >= 12) { tpState.h -= 12; }
          } else {
            tpState.snap5 = pinchIn;
            if (tpState.snap5) { tpState.m = Math.round(tpState.m / 5) * 5 % 60; }
          }
          renderTime();
        }
        return;
      }
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.4 && Math.abs(e.deltaX) > 4) {
        if (now - lastX < 320) { return; }
        accX += e.deltaX;
        if (Math.abs(accX) >= 40) {
          tpState.field = accX > 0 ? 'm' : 'h';
          accX = 0;
          lastX = now;
          renderTime();
        }
        return;
      }
      var which = forced || tpState.field;
      tpState.field = which;
      accY += e.deltaY;
      if (Math.abs(accY) >= 26) {
        var count = accY > 0 ? Math.floor(accY / 26) : Math.ceil(accY / 26);
        accY -= count * 26;
        stepVal(which, -count * (e.shiftKey ? 5 : 1));
      }
    }
    refs.wrapH.addEventListener('wheel', function (e) { onCrownWheel(e, 'h'); }, { passive: false });
    refs.wrapM.addEventListener('wheel', function (e) { onCrownWheel(e, 'm'); }, { passive: false });
    refs.dial.addEventListener('wheel', function (e) { onCrownWheel(e, null); }, { passive: false });

    /* 顶栏数字鼓点击直输 */
    function bindSlot(inp, wrap, which) {
      wrap.addEventListener('click', function () {
        tpState.field = which;
        inp.focus();
        try { inp.select(); } catch (e) { }
        renderTime();
      });
      inp.addEventListener('focus', function () {
        tpState.field = which;
        try { inp.select(); } catch (e) { }
        renderTime();
      });
      inp.addEventListener('input', function () {
        var digits = String(inp.value || '').replace(/\D/g, '');
        if (!digits) { return; }
        var n = parseInt(digits, 10);
        if (which === 'h') {
          tpState.h = Math.max(0, Math.min(23, n));
          if (digits.length >= 2 || n >= 3) {
            inp.value = pad(tpState.h);
            tpState.field = 'm';
            refs.inM.focus();
            try { refs.inM.select(); } catch (e) { }
          }
        } else {
          tpState.m = Math.max(0, Math.min(59, n));
          if (digits.length >= 2 || n >= 6) {
            inp.value = pad(tpState.m);
          }
        }
        renderTime();
      });
      inp.addEventListener('blur', function () { renderTime(); });
    }
    bindSlot(refs.inH, refs.wrapH, 'h');
    bindSlot(refs.inM, refs.wrapM, 'm');

    refs.stepVal = stepVal;
    return { body: body, refs: refs };
  }

  function renderTime() {
    if (!tpRefs) { return; }
    var sol = solarInfo(tpState.h);
    if (tpRefs.card) {
      tpRefs.card.style.setProperty('--dial-accent', sol.color);
      tpRefs.card.style.setProperty('--dial-ink', sol.ink);
      tpRefs.card.style.setProperty('--dial-text', isDarkTheme() ? sol.textD : sol.textL);
    }
    if (tpRefs.wash) { tpRefs.wash.style.background = sol.wash; }
    if (tpRefs.dot) { tpRefs.dot.style.background = sol.color; }

    tpRefs.wrapH.classList.toggle('active', tpState.field === 'h');
    tpRefs.wrapM.classList.toggle('active', tpState.field === 'm');
    tpRefs.prevH.textContent = pad((tpState.h + 23) % 24);
    tpRefs.nextH.textContent = pad((tpState.h + 1) % 24);
    tpRefs.prevM.textContent = pad((tpState.m + 59) % 60);
    tpRefs.nextM.textContent = pad((tpState.m + 1) % 60);
    if (document.activeElement !== tpRefs.inH) { tpRefs.inH.value = pad(tpState.h); }
    if (document.activeElement !== tpRefs.inM) { tpRefs.inM.value = pad(tpState.m); }

    /* 最短弧线单臂旋转 */
    var targetDeg = (tpState.field === 'h') ? ((tpState.h % 12) * 30) : (tpState.m * 6);
    var radius = (tpState.field === 'h') ? (tpState.h >= 12 ? TP_R_IN : TP_R_OUT) : TP_R_OUT;
    var normCur = ((tpState.armAngle % 360) + 360) % 360;
    var delta = ((targetDeg - normCur + 540) % 360) - 180;
    tpState.armAngle += delta;
    tpRefs.arm.style.transform = 'rotate(' + tpState.armAngle + 'deg)';
    tpRefs.stem.style.height = Math.max(0, radius - TP_HALO_R) + 'px';
    tpRefs.halo.style.bottom = (radius - TP_HALO_R) + 'px';

    /* 分钟盘未落在整 5 分数字上时，末端圆中心显锚点圆点 */
    var offNum = (tpState.field === 'm' && (tpState.m % 5 !== 0));
    tpRefs.halo.classList.toggle('off-num', offNum);

    var curRefs = tpRefs;
    var needSwap = (tpState.lastField !== null && tpState.lastField !== tpState.field);
    tpState.lastField = tpState.field;
    function fillNums() {
      if (!tpRefs || tpRefs !== curRefs) { return; }
      var html = '';
      var i, a;
      if (tpState.field === 'h') {
        curRefs.ring.style.opacity = '1';
        curRefs.ring.style.transform = 'scale(1)';
        for (i = 0; i < 12; i++) {
          a = (i * 30 - 90) * Math.PI / 180;
          html += '<div class="dt-num' + (tpState.h === i ? ' sel' : '')
            + '" style="left:' + (TP_CX + Math.cos(a) * TP_R_OUT).toFixed(1)
            + 'px;top:' + (TP_CY + Math.sin(a) * TP_R_OUT).toFixed(1) + 'px">' + pad(i) + '</div>';
          html += '<div class="dt-num inner' + (tpState.h === i + 12 ? ' sel' : '')
            + '" style="left:' + (TP_CX + Math.cos(a) * TP_R_IN).toFixed(1)
            + 'px;top:' + (TP_CY + Math.sin(a) * TP_R_IN).toFixed(1) + 'px">' + pad(i + 12) + '</div>';
        }
      } else {
        curRefs.ring.style.opacity = '0';
        curRefs.ring.style.transform = 'scale(.88)';
        for (i = 0; i < 12; i++) {
          var mv = i * 5;
          a = (i * 30 - 90) * Math.PI / 180;
          html += '<div class="dt-num' + (tpState.m === mv ? ' sel' : '')
            + '" style="left:' + (TP_CX + Math.cos(a) * TP_R_OUT).toFixed(1)
            + 'px;top:' + (TP_CY + Math.sin(a) * TP_R_OUT).toFixed(1) + 'px">' + pad(mv) + '</div>';
        }
      }
      curRefs.nums.innerHTML = html;
    }
    if (needSwap) {
      curRefs.nums.classList.add('swap');
      setTimeout(function () {
        fillNums();
        if (!tpRefs || tpRefs !== curRefs) { return; }
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(function () {
            if (curRefs && curRefs.nums) { curRefs.nums.classList.remove('swap'); }
          });
        } else { curRefs.nums.classList.remove('swap'); }
      }, 80);
    } else {
      fillNums();
    }
  }

  function confirmTime() {
    var out = pad(tpState.h) + ':' + pad(tpState.m);
    var outMin = tpState.h * 60 + tpState.m;
    var maxMin = tpState.maxHM ? parseTimeMin(tpState.maxHM) : -1;
    if (maxMin >= 0 && outMin > maxMin) {
      if (window.AR && AR.UI && AR.UI.toast) { AR.UI.toast('不能晚于当前时间'); }
      return;
    }
    var cb = tpState.onConfirm;
    closeTime();
    haptic('medium', false);
    if (cb) { cb(out); }
  }

  function openTime(opts) {
    opts = opts || {};
    if (!window.AR || !AR.UI || !AR.UI.openModal) { return; }
    if (dpState.open) { closeDate(); }
    if (tpState.open) { closeTime(); }

    var now = new Date();
    var m = /^(\d{1,2}):(\d{1,2})$/.exec(String(opts.value || '').trim());
    tpState.h = m ? Math.max(0, Math.min(23, parseInt(m[1], 10))) : now.getHours();
    tpState.m = m ? Math.max(0, Math.min(59, parseInt(m[2], 10))) : now.getMinutes();
    tpState.field = 'h';
    tpState.snap5 = false;
    tpState.lastField = null;
    tpState.armAngle = (tpState.h % 12) * 30;
    tpState.onConfirm = typeof opts.onConfirm === 'function' ? opts.onConfirm : null;
    tpState.maxHM = opts.max || '';

    var built = buildTimeBody();
    tpRefs = built.refs;
    var sol0 = solarInfo(tpState.h);

    var acts = [
      {
        label: '此刻',
        onClick: function () {
          var n = new Date();
          tpState.h = n.getHours();
          tpState.m = n.getMinutes();
          haptic('light', false);
          renderTime();
        }
      }
    ];
    if (opts.allowClear) {
      acts.push({
        label: '清除',
        onClick: function () {
          var cb = tpState.onConfirm;
          closeTime();
          haptic('light', false);
          if (cb) { cb(''); }
        }
      });
    }
    acts.push({
      label: '确定',
      kind: 'primary',
      onClick: function () { confirmTime(); }
    });

    tpKeyHandler = function (e) {
      if (!tpState.open || !tpRefs) { return; }
      var k = e.key || '';
      if (k === 'Enter' || e.keyCode === 13) {
        if (isTargetInControls(e.target, '.modal-actions, .modal-close')) { return; }
        e.preventDefault(); e.stopPropagation(); confirmTime(); return;
      }
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        e.preventDefault(); e.stopPropagation();
        tpRefs.stepVal(tpState.field, (k === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 5 : 1));
        return;
      }
      if (k === 'ArrowRight' || k === ':') {
        e.preventDefault(); e.stopPropagation();
        tpState.field = 'm';
        renderTime();
        return;
      }
      if (k === 'ArrowLeft') {
        e.preventDefault(); e.stopPropagation();
        tpState.field = 'h';
        renderTime();
      }
    };

    tpState.open = true;
    document.addEventListener('keydown', tpKeyHandler, true);

    var myKeyHandler = tpKeyHandler;
    tpHandle = AR.UI.openModal({
      title: opts.title || '选择时间',
      titleDot: sol0.color,
      body: built.body,
      cardClass: 'dt-modal-card dt-time-card',
      actions: acts,
      onOpen: function (card) {
        var wash = document.createElement('div');
        wash.className = 'dt-solar-wash';
        wash.setAttribute('aria-hidden', 'true');
        var glass = card.querySelector('.modal-glass');
        if (glass && glass.nextSibling) {
          card.insertBefore(wash, glass.nextSibling);
        } else if (glass) {
          card.appendChild(wash);
        } else {
          card.insertBefore(wash, card.firstChild);
        }
        if (tpRefs === built.refs) {
          tpRefs.card = card;
          tpRefs.wash = wash;
          tpRefs.dot = card.querySelector('.modal-title-dot');
          renderTime();
        }
      },
      onDismiss: function () {
        if (myKeyHandler) { document.removeEventListener('keydown', myKeyHandler, true); }
        if (tpRefs === built.refs) {
          tpState.open = false;
          tpState.onConfirm = null;
          tpHandle = null;
          tpRefs = null;
          tpKeyHandler = null;
        }
      }
    });
  }

  function closeTime() {
    if (!tpState.open || !tpHandle) { return false; }
    var h = tpHandle;
    tpHandle = null;
    return h.close();
  }

  /* ══════════════════════════════════════════════════════════════
     2. 日期选择器（毛玻璃月历 + 学期周次 + 长按拖动框选 · 走 AR.UI.openModal）
     ══════════════════════════════════════════════════════════════ */
  var dpHandle = null, dpRefs = null, dpKeyHandler = null;
  var dpHoldTimer = null, dpAnimTimer = null, dpDragging = false, dpAnchor = '', dpDownPt = null, dpSuppressClick = false;
  var dpState = {
    open: false, viewY: 2026, viewM: 0, sel: '', min: '', max: '', mode: 'cal',
    rangeEditable: false, rangeTouched: false, draftStart: '', draftEnd: '',
    onConfirm: null
  };

  function clearDpHold() {
    if (dpHoldTimer) { clearTimeout(dpHoldTimer); dpHoldTimer = null; }
  }
  function clearDpAnim() {
    if (dpAnimTimer) { clearTimeout(dpAnimTimer); dpAnimTimer = null; }
  }
  function endDpDrag() {
    clearDpHold();
    dpDownPt = null;
    if (!dpDragging) { return; }
    dpDragging = false;
    if (dpRefs && dpRefs.grid) { dpRefs.grid.classList.remove('is-dragging'); }
    applyDpClasses('');
  }

  function buildDateBody() {
    var body = document.createElement('div');
    body.className = 'dt-date-body';
    body.innerHTML = ''
      + '<div class="dp-head">'
      + '  <button type="button" class="dp-nav-btn" data-dp="prev" aria-label="上个月">‹</button>'
      + '  <button type="button" class="dp-ym-btn" data-dp="ymBtn"></button>'
      + '  <button type="button" class="dp-nav-btn" data-dp="next" aria-label="下个月">›</button>'
      + '</div>'
      + '<div data-dp="calView"><div class="dp-grid" data-dp="grid"></div></div>'
      + '<div data-dp="ymView" hidden>'
      + '  <div class="dp-year-row">'
      + '    <button type="button" class="dp-nav-btn" data-dp="yPrev">‹</button>'
      + '    <span class="dp-year-lbl" data-dp="yLbl"></span>'
      + '    <button type="button" class="dp-nav-btn" data-dp="yNext">›</button>'
      + '  </div>'
      + '  <div class="dp-ym-grid" data-dp="mGrid"></div>'
      + '</div>';

    var refs = {
      prev: body.querySelector('[data-dp="prev"]'),
      next: body.querySelector('[data-dp="next"]'),
      ymBtn: body.querySelector('[data-dp="ymBtn"]'),
      calView: body.querySelector('[data-dp="calView"]'),
      ymView: body.querySelector('[data-dp="ymView"]'),
      grid: body.querySelector('[data-dp="grid"]'),
      yPrev: body.querySelector('[data-dp="yPrev"]'),
      yNext: body.querySelector('[data-dp="yNext"]'),
      yLbl: body.querySelector('[data-dp="yLbl"]'),
      mGrid: body.querySelector('[data-dp="mGrid"]')
    };

    refs.prev.addEventListener('click', function () { shiftMonth(-1); });
    refs.next.addEventListener('click', function () { shiftMonth(1); });
    refs.ymBtn.addEventListener('click', function () {
      dpState.mode = (dpState.mode === 'ym') ? 'cal' : 'ym';
      renderDate(0);
    });
    refs.yPrev.addEventListener('click', function () { dpState.viewY--; renderDate(0); });
    refs.yNext.addEventListener('click', function () { dpState.viewY++; renderDate(0); });

    /* 长按拖动快速框选起止区间（仅拖动时显示区间蓝条） */
    refs.grid.addEventListener('pointerdown', function (e) {
      if (!dpState.rangeEditable || dpState.mode !== 'cal') { return; }
      if (e.button != null && e.button !== 0) { return; }
      var btn = e.target && e.target.closest ? e.target.closest('[data-dp-key]') : null;
      if (!btn || btn.disabled) { return; }
      var k = btn.getAttribute('data-dp-key');
      dpDownPt = { x: e.clientX, y: e.clientY, pid: e.pointerId };
      dpSuppressClick = false;
      clearDpHold();
      dpHoldTimer = setTimeout(function () {
        dpHoldTimer = null;
        if (!dpRefs || dpRefs !== refs) { return; }
        dpDragging = true;
        dpSuppressClick = true;
        dpAnchor = k;
        dpState.rangeTouched = true;
        dpState.draftStart = k;
        dpState.draftEnd = k;
        dpState.sel = k;
        refs.grid.classList.add('is-dragging');
        try { if (dpDownPt && refs.grid.setPointerCapture) { refs.grid.setPointerCapture(dpDownPt.pid); } } catch (err) { }
        haptic('medium', false);
        applyDpClasses(k);
      }, 280);
    });
    refs.grid.addEventListener('pointermove', function (e) {
      if (dpHoldTimer && dpDownPt) {
        if (Math.abs(e.clientX - dpDownPt.x) > 6 || Math.abs(e.clientY - dpDownPt.y) > 6) {
          clearDpHold();
        }
        return;
      }
      if (!dpDragging) { return; }
      var elAt = document.elementFromPoint(e.clientX, e.clientY);
      var btn = elAt && elAt.closest ? elAt.closest('[data-dp-key]') : null;
      if (!btn || btn.disabled || !refs.grid.contains(btn)) { return; }
      var hit = btn.getAttribute('data-dp-key');
      if (!hit) { return; }
      var s = hit <= dpAnchor ? hit : dpAnchor;
      var en = hit >= dpAnchor ? hit : dpAnchor;
      if (s !== dpState.draftStart || en !== dpState.draftEnd) {
        dpState.draftStart = s;
        dpState.draftEnd = en;
        dpState.sel = hit;
        applyDpClasses(hit);
      }
    });
    refs.grid.addEventListener('pointerup', endDpDrag);
    refs.grid.addEventListener('pointercancel', endDpDrag);
    refs.grid.addEventListener('contextmenu', function (e) {
      if (dpState.rangeEditable && dpState.mode === 'cal') { e.preventDefault(); }
    });

    /* 触控板双指左右滑 / 滚轮翻月 */
    var dpAcc = 0, dpLock = 0;
    refs.grid.addEventListener('wheel', function (e) {
      if (dpState.mode !== 'cal') { return; }
      e.preventDefault();
      e.stopPropagation();
      var now = Date.now();
      if (now - dpLock < 300) { return; }
      var delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      dpAcc += delta;
      if (Math.abs(dpAcc) >= 48) {
        var dir = dpAcc > 0 ? 1 : -1;
        dpAcc = 0;
        dpLock = now;
        shiftMonth(dir);
      }
    }, { passive: false });

    return { body: body, refs: refs };
  }

  /* 仅当真正拖动框选时才显示区间蓝条，刚打开时绝不显示 */
  function applyDpClasses(anchorKey) {
    if (!dpRefs) { return; }
    var rng = (dpState.rangeTouched && dpState.draftStart)
      ? { s: dpState.draftStart, e: dpState.draftEnd || dpState.draftStart }
      : null;
    var wraps = dpRefs.grid.querySelectorAll('.dp-cell-wrap');
    for (var i = 0; i < wraps.length; i++) {
      var w = wraps[i];
      var b = w.querySelector('.dp-day');
      if (!b) { continue; }
      var k = b.getAttribute('data-dp-key');
      w.classList.remove('in-range', 'range-start', 'range-end');
      b.classList.remove('sel', 'drag-anchor');
      if (rng && k >= rng.s && k <= rng.e) {
        w.classList.add('in-range');
        if (k === rng.s) { w.classList.add('range-start'); }
        if (k === rng.e) { w.classList.add('range-end'); }
      }
      if (rng) {
        if (k === rng.s || k === rng.e) { b.classList.add('sel'); }
      } else if (k === dpState.sel) {
        b.classList.add('sel');
      }
      if (anchorKey && k === anchorKey) { b.classList.add('drag-anchor'); }
    }
  }

  function renderDate(animDir) {
    if (!dpRefs) { return; }
    var curRefs = dpRefs;
    curRefs.ymBtn.textContent = dpState.viewY + ' 年 ' + (dpState.viewM + 1) + ' 月 ' + (dpState.mode === 'ym' ? '▴' : '▾');
    curRefs.calView.hidden = (dpState.mode !== 'cal');
    curRefs.ymView.hidden = (dpState.mode !== 'ym');

    if (dpState.mode === 'ym') {
      curRefs.yLbl.textContent = String(dpState.viewY);
      curRefs.mGrid.innerHTML = '';
      for (var m = 0; m < 12; m++) {
        (function (mi) {
          var mb = document.createElement('button');
          mb.type = 'button';
          mb.className = 'dp-m-btn' + (mi === dpState.viewM ? ' on' : '');
          mb.textContent = (mi + 1) + ' 月';
          mb.addEventListener('click', function () {
            dpState.viewM = mi;
            dpState.mode = 'cal';
            renderDate(0);
          });
          curRefs.mGrid.appendChild(mb);
        })(m);
      }
      return;
    }

    function fill() {
      if (!dpRefs || dpRefs !== curRefs) { return; }
      var todayK = dateKey(new Date());
      curRefs.grid.innerHTML = '';
      var wds = ['', '一', '二', '三', '四', '五', '六', '日'];
      for (var wi = 0; wi < wds.length; wi++) {
        var wh = document.createElement('div');
        wh.className = 'dp-wd';
        wh.textContent = wds[wi];
        curRefs.grid.appendChild(wh);
      }
      var start = mondayOf(new Date(dpState.viewY, dpState.viewM, 1));
      for (var wk = 0; wk < 6; wk++) {
        var rowMon = new Date(start.getFullYear(), start.getMonth(), start.getDate() + wk * 7);
        var wkEl = document.createElement('div');
        wkEl.className = 'dp-wk';
        wkEl.textContent = weekNoText(rowMon);
        curRefs.grid.appendChild(wkEl);
        for (var wd = 0; wd < 7; wd++) {
          var d = new Date(rowMon.getFullYear(), rowMon.getMonth(), rowMon.getDate() + wd);
          var k = dateKey(d);
          var wrap = document.createElement('div');
          wrap.className = 'dp-cell-wrap';
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'dp-day';
          btn.setAttribute('data-dp-key', k);
          if (d.getMonth() !== dpState.viewM) { btn.classList.add('muted'); }
          if (k === todayK) { btn.classList.add('today'); }
          if ((dpState.max && k > dpState.max) || (dpState.min && k < dpState.min)) { btn.disabled = true; }
          btn.textContent = String(d.getDate());
          (function (kk, dd) {
            btn.addEventListener('click', function () {
              if (dpSuppressClick) { dpSuppressClick = false; return; }
              dpState.rangeTouched = false;
              dpState.draftStart = '';
              dpState.draftEnd = '';
              dpState.sel = kk;
              if (dd.getMonth() !== dpState.viewM || dd.getFullYear() !== dpState.viewY) {
                dpState.viewY = dd.getFullYear();
                dpState.viewM = dd.getMonth();
                renderDate(0);
              } else {
                applyDpClasses('');
              }
            });
          })(k, d);
          wrap.appendChild(btn);
          curRefs.grid.appendChild(wrap);
        }
      }
      applyDpClasses(dpDragging ? dpAnchor : '');
    }

    clearDpAnim();
    if (animDir) {
      curRefs.grid.classList.remove('slide-l', 'slide-r');
      curRefs.grid.classList.add(animDir > 0 ? 'slide-l' : 'slide-r');
      dpAnimTimer = setTimeout(function () {
        dpAnimTimer = null;
        fill();
        if (curRefs && curRefs.grid) { curRefs.grid.classList.remove('slide-l', 'slide-r'); }
      }, 90);
    } else {
      fill();
    }
  }

  function shiftMonth(delta) {
    var d = new Date(dpState.viewY, dpState.viewM + delta, 1);
    dpState.viewY = d.getFullYear();
    dpState.viewM = d.getMonth();
    renderDate(delta);
  }

  function confirmDate() {
    var val = dpState.sel;
    if ((dpState.min && val && val < dpState.min) || (dpState.max && val && val > dpState.max)) {
      if (window.AR && AR.UI && AR.UI.toast) { AR.UI.toast('所选日期超出可选范围'); }
      return;
    }
    var rng = null;
    if (dpState.rangeTouched && dpState.draftStart) {
      var rStart = clampDateKey(dpState.draftStart, dpState.min, dpState.max);
      var rEndRaw = dpState.draftEnd > dpState.draftStart ? clampDateKey(dpState.draftEnd, dpState.min, dpState.max) : '';
      rng = { start: rStart, end: (rEndRaw && rEndRaw > rStart) ? rEndRaw : '' };
    }
    var cb = dpState.onConfirm;
    closeDate();
    haptic('medium', false);
    if (cb) { cb(val, rng); }
  }

  function openDate(opts) {
    opts = opts || {};
    if (!window.AR || !AR.UI || !AR.UI.openModal) { return; }
    if (tpState.open) { closeTime(); }
    if (dpState.open) { closeDate(); }

    var todayK = dateKey(new Date());
    var minK = parseKey(opts.min) ? String(opts.min).trim() : '';
    var maxK = parseKey(opts.max) ? String(opts.max).trim() : '';
    var rawVal = parseKey(opts.value) ? String(opts.value).trim() : todayK;
    var clampedVal = clampDateKey(rawVal, minK, maxK);
    var init = parseKey(clampedVal) || parseKey(todayK);
    dpState.viewY = init.getFullYear();
    dpState.viewM = init.getMonth();
    dpState.sel = clampedVal;
    dpState.min = minK;
    dpState.max = maxK;
    dpState.mode = 'cal';
    dpState.rangeEditable = !!opts.rangeEditable;
    dpState.rangeTouched = false;
    dpState.draftStart = '';
    dpState.draftEnd = '';
    dpState.onConfirm = typeof opts.onConfirm === 'function' ? opts.onConfirm : null;

    var built = buildDateBody();
    dpRefs = built.refs;

    var acts = [
      {
        label: '今天',
        onClick: function () {
          var t = new Date();
          var tk = dateKey(t);
          if (dpState.max && tk > dpState.max) { return; }
          if (dpState.min && tk < dpState.min) { return; }
          dpState.rangeTouched = false; dpState.draftStart = ''; dpState.draftEnd = '';
          dpState.viewY = t.getFullYear(); dpState.viewM = t.getMonth(); dpState.sel = tk; dpState.mode = 'cal';
          haptic('light', false);
          renderDate(0);
        }
      }
    ];
    if (opts.allowClear) {
      acts.push({
        label: '清除',
        onClick: function () {
          var cb = dpState.onConfirm;
          closeDate();
          haptic('light', false);
          if (cb) { cb('', null); }
        }
      });
    }
    acts.push({
      label: '确定',
      kind: 'primary',
      onClick: function () { confirmDate(); }
    });

    dpKeyHandler = function (e) {
      if (!dpState.open || !dpRefs) { return; }
      var k = e.key || '';
      if (k === 'Enter' || e.keyCode === 13) {
        if (isTargetInControls(e.target, '.modal-actions, .modal-close, .dp-nav-btn, .dp-ym-btn, .dp-m-btn')) { return; }
        e.preventDefault(); e.stopPropagation(); confirmDate(); return;
      }
      if (k === 'PageUp' || k === 'PageDown') {
        e.preventDefault(); e.stopPropagation();
        if (dpState.mode === 'ym') {
          dpState.viewY += (k === 'PageDown' ? 1 : -1);
          renderDate(0);
        } else {
          shiftMonth(k === 'PageDown' ? 1 : -1);
        }
        return;
      }
      if (dpState.mode === 'cal' && (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown')) {
        e.preventDefault(); e.stopPropagation();
        var step = (k === 'ArrowLeft' ? -1 : (k === 'ArrowRight' ? 1 : (k === 'ArrowUp' ? -7 : 7)));
        var cur = parseKey(dpState.sel) || new Date();
        cur.setDate(cur.getDate() + step);
        var nk = dateKey(cur);
        if (dpState.max && nk > dpState.max) { return; }
        if (dpState.min && nk < dpState.min) { return; }
        dpState.rangeTouched = false; dpState.draftStart = ''; dpState.draftEnd = '';
        dpState.sel = nk;
        var changedM = (cur.getMonth() !== dpState.viewM || cur.getFullYear() !== dpState.viewY);
        if (changedM) { dpState.viewY = cur.getFullYear(); dpState.viewM = cur.getMonth(); renderDate(step > 0 ? 1 : -1); }
        else { applyDpClasses(''); }
      }
    };

    dpState.open = true;
    document.addEventListener('keydown', dpKeyHandler, true);

    var myKeyHandler = dpKeyHandler;
    dpHandle = AR.UI.openModal({
      title: opts.title || '选择日期',
      body: built.body,
      cardClass: 'dt-modal-card dt-date-card',
      actions: acts,
      onOpen: function () {
        if (dpRefs === built.refs) { renderDate(0); }
      },
      onDismiss: function () {
        if (myKeyHandler) { document.removeEventListener('keydown', myKeyHandler, true); }
        if (dpRefs === built.refs) {
          clearDpAnim();
          endDpDrag();
          dpState.open = false;
          dpState.onConfirm = null;
          dpHandle = null;
          dpRefs = null;
          dpKeyHandler = null;
        }
      }
    });
  }

  function closeDate() {
    if (!dpState.open || !dpHandle) { return false; }
    var h = dpHandle;
    dpHandle = null;
    return h.close();
  }

  /* ══════════════════════════════════════════════════════════════
     3. 自动增强 input[type="date"] / input[type="time"]
     ══════════════════════════════════════════════════════════════ */
  function findPeerInput(input, peerId) {
    if (!peerId) { return null; }
    var scope = input.closest ? input.closest('.modal-card, .lt-edit, .card, .sheet, form, #view-import') : null;
    if (scope && scope.querySelector) {
      var safeId = String(peerId).replace(/[^A-Za-z0-9_-]/g, '');
      return safeId ? scope.querySelector('#' + safeId) : null;
    }
    return document.getElementById(peerId);
  }

  function syncTrigger(input) {
    if (!input || !input.__dtTrigger) { return; }
    var trig = input.__dtTrigger;
    var isTime = (input.type === 'time' || input.getAttribute('data-dt-kind') === 'time');
    var v = String(input.value || '').trim();
    var ph = input.getAttribute('data-dt-placeholder') || input.getAttribute('placeholder') || (isTime ? '选时间' : '选日期');
    var allowClear = input.getAttribute('data-dt-clear') === '1' || input.getAttribute('data-dt-clear') === 'true';
    trig.classList.toggle('empty', !v);
    trig.innerHTML = (isTime ? CLOCK_SVG : CAL_SVG)
      + '<span class="dt-trig-val">' + escHtml(v ? v : ph) + '</span>'
      + (allowClear && v ? '<span class="dt-trig-x" data-dt-x="1" aria-label="清除">×</span>' : '');
  }

  function pulseTrigger(input) {
    var trig = input && input.__dtTrigger;
    if (!trig) { return; }
    trig.classList.add('pulse');
    setTimeout(function () { trig.classList.remove('pulse'); }, 450);
  }

  function enhanceOne(input) {
    if (!input || input.__dtEnhanced) { return; }
    var rawType = String(input.getAttribute('type') || input.type || '').toLowerCase();
    if (rawType !== 'date' && rawType !== 'time') { return; }
    if (input.getAttribute('data-dt-native') === '1') { return; }
    input.__dtEnhanced = true;
    input.setAttribute('data-dt-kind', rawType);
    input.classList.add('dt-native-hidden');
    input.setAttribute('tabindex', '-1');
    input.setAttribute('aria-hidden', 'true');

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dt-trigger';
    if (input.style && input.style.flex) { btn.style.flex = input.style.flex; }
    if (input.style && input.style.width) { btn.style.width = input.style.width; }
    if (input.style && input.style.minWidth) { btn.style.minWidth = input.style.minWidth; }
    if (input.style && input.style.marginTop) { btn.style.marginTop = input.style.marginTop; }
    btn.setAttribute('data-dt-for', input.id || '');
    input.__dtTrigger = btn;
    if (input.parentNode) {
      input.parentNode.insertBefore(btn, input.nextSibling);
    }
    syncTrigger(input);

    input.addEventListener('change', function () { syncTrigger(input); });
    input.addEventListener('input', function () { syncTrigger(input); });

    var allowClear = input.getAttribute('data-dt-clear') === '1' || input.getAttribute('data-dt-clear') === 'true';

    btn.addEventListener('click', function (ev) {
      if (ev.target && ev.target.getAttribute && ev.target.getAttribute('data-dt-x')) {
        ev.preventDefault();
        ev.stopPropagation();
        input.value = '';
        syncTrigger(input);
        fireInputChange(input);
        return;
      }
      if (rawType === 'time') {
        openTime({
          title: input.getAttribute('data-dt-title') || '选择时间',
          value: String(input.value || '').trim(),
          max: input.getAttribute('max') || '',
          allowClear: allowClear,
          onConfirm: function (val) {
            input.value = val;
            syncTrigger(input);
            fireInputChange(input);
            pulseTrigger(input);
          }
        });
      } else {
        var peerId = input.getAttribute('data-dt-range-peer') || '';
        var side = input.getAttribute('data-dt-range-side') || '';
        var peer = peerId ? findPeerInput(input, peerId) : null;
        openDate({
          title: input.getAttribute('data-dt-title') || '选择日期',
          value: String(input.value || '').trim() || (peer ? String(peer.value || '').trim() : ''),
          min: input.getAttribute('min') || '',
          max: input.getAttribute('max') || '',
          allowClear: allowClear,
          rangeEditable: !!peer,
          onConfirm: function (val, rng) {
            if (rng && peer) {
              var sEl = (side === 'start') ? input : peer;
              var eEl = (side === 'start') ? peer : input;
              sEl.value = rng.start;
              eEl.value = (rng.end && rng.end > rng.start) ? rng.end : '';
              syncTrigger(sEl); syncTrigger(eEl);
              fireInputChange(sEl); fireInputChange(eEl);
              pulseTrigger(sEl); pulseTrigger(eEl);
              return;
            }
            input.value = val;
            syncTrigger(input);
            fireInputChange(input);
            pulseTrigger(input);
          }
        });
      }
    });

    if (rawType === 'time') {
      btn.addEventListener('wheel', function (e) {
        var v = String(input.value || '').trim();
        if (!v) { return; }
        var mm = /^(\d{1,2}):(\d{1,2})$/.exec(v);
        if (!mm) { return; }
        e.preventDefault();
        var tot = parseInt(mm[1], 10) * 60 + parseInt(mm[2], 10) + (e.deltaY < 0 ? 5 : -5);
        var maxAttr = input.getAttribute('max') || '';
        var maxMin = maxAttr ? parseTimeMin(maxAttr) : -1;
        if (maxMin >= 0) {
          tot = Math.max(0, Math.min(maxMin, tot));
        } else {
          tot = (tot % 1440 + 1440) % 1440;
        }
        input.value = pad(Math.floor(tot / 60)) + ':' + pad(tot % 60);
        syncTrigger(input);
        fireInputChange(input);
      }, { passive: false });
    }
  }

  function enhance(root) {
    var scope = root || document;
    if (!scope || !scope.querySelectorAll) { return; }
    var list = scope.querySelectorAll('input[type="date"], input[type="time"]');
    for (var i = 0; i < list.length; i++) {
      enhanceOne(list[i]);
    }
  }

  function isOpen() { return !!(tpState.open || dpState.open); }
  function closeTop() {
    if (tpState.open) { return closeTime(); }
    if (dpState.open) { return closeDate(); }
    return false;
  }

  window.AR = window.AR || {};
  AR.Pickers = {
    openTime: openTime,
    closeTime: closeTime,
    openDate: openDate,
    closeDate: closeDate,
    enhance: enhance,
    sync: syncTrigger,
    isOpen: isOpen,
    closeTop: closeTop
  };
})();
