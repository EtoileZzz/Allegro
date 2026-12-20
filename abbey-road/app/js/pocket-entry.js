/* Pocket 入口：与 Whisper 一致，双击底栏「我的 / 导入」进入（首次进入后在设置页显示 Pocket 分类）。
   不干扰单击切换「我的」，也不干扰 520ms 长按触发 Whisper。 */
(function () {
  'use strict';
  var lastErr = '';
  window.addEventListener('error', function (e) {
    try {
      var src = (e && e.filename) || '';
      if (src.indexOf('pocket') >= 0) { lastErr = (e && e.message) || 'unknown'; }
    } catch (x) { }
  }, true);
  window.__pocketErr = function () { return lastErr; };

  function ensurePocket() {
    if (window.__pocket && !window.__pocket.__isStub) { return Promise.resolve(window.__pocket); }
    var L = window.AR && AR.Load;
    if (!L || !L.style || !L.script) {
      return Promise.reject(new Error('加载器未就绪'));
    }
    var jobs = [L.style('css/pocket.css'), L.script('js/pocket.js')];
    if (!(window.AR && AR.MdEditor)) { jobs.push(L.script('js/mdeditor.js')); }
    return Promise.all(jobs).then(function () {
      return window.__pocket;
    });
  }

  window.AR = window.AR || {};
  if (AR.Load) {
    AR.Load.ensurePocket = ensurePocket;
  }

  function callLoaded(method, args, fallback) {
    return ensurePocket().then(function (p) {
      if (p && typeof p[method] === 'function') { return p[method].apply(p, args || []); }
      return fallback;
    });
  }

  var pkStub = {
    __isStub: true,
    isOpen: function () { return false; },
    open: function () {
      return ensurePocket().then(function (p) {
        if (p && p.open) { return p.open(); }
        return false;
      }, function (err) {
        if (AR.UI && AR.UI.toast) { AR.UI.toast('Pocket 加载失败：' + ((err && err.message) || lastErr || '未知')); }
        return false;
      });
    },
    close: function () { },
    handleBack: function () { return false; },
    syncNow: function (onProg) { return callLoaded('syncNow', [onProg], { skipped: true }); },
    storageBreakdown: function () { return callLoaded('storageBreakdown', [], null); },
    clearLocalFiles: function () { return callLoaded('clearLocalFiles', [], 0); },
    getPrefs: function () { return callLoaded('getPrefs', [], null); },
    setPrefs: function (patch) { return callLoaded('setPrefs', [patch], null); },
    lockInfo: function () { return callLoaded('lockInfo', [], { hasPin: false, useBio: true, privFolderCount: 0, autoRelock: true }); },
    openPinSetup: function () { return callLoaded('openPinSetup', [], false); },
    clearPin: function () { return callLoaded('clearPin', [], false); },
    exportJson: function () { return callLoaded('exportJson', [], null); },
    importJson: function (rawText) { return callLoaded('importJson', [rawText], { ok: false }); },
    clearAll: function (alsoClearCloud) { return callLoaded('clearAll', [alsoClearCloud], false); },
    whenReady: function (cb) {
      ensurePocket().then(function (p) {
        if (typeof cb === 'function') { cb(!!p); }
      }, function () {
        if (typeof cb === 'function') { cb(false); }
      });
    }
  };

  if (!window.__pocket) { window.__pocket = pkStub; }
  if (!AR.Pocket) { AR.Pocket = pkStub; }

  var lastTapAt = 0;
  var downAt = 0;
  var downX = 0;
  var downY = 0;
  var moved = false;

  function bindNav(btn) {
    if (!btn || btn.__pocketBound) { return; }
    btn.__pocketBound = true;

    btn.addEventListener('pointerdown', function (ev) {
      if (ev.button != null && ev.button !== 0) { return; }
      downAt = Date.now();
      downX = ev.clientX || 0;
      downY = ev.clientY || 0;
      moved = false;
    });
    btn.addEventListener('pointermove', function (ev) {
      if (!downAt) { return; }
      if (Math.abs((ev.clientX || 0) - downX) > 10 || Math.abs((ev.clientY || 0) - downY) > 10) { moved = true; }
    });
    btn.addEventListener('click', function () {
      var now = Date.now();
      var holdMs = downAt ? (now - downAt) : 0;
      downAt = 0;
      if (moved || holdMs > 420) { lastTapAt = 0; return; }
      if (lastTapAt && (now - lastTapAt) <= 340) {
        lastTapAt = 0;
        if (AR.Bridge && AR.Bridge.haptic) { AR.Bridge.haptic('tap'); }
        AR.Pocket.open();
        return;
      }
      lastTapAt = now;
    });
  }

  var NAV_SEL = '.nav-btn[data-nav="import"], .nav-btn[data-nav="custom"], .nav-btn[data-nav="mine"]';
  var mo = null;
  function watchRoots() {
    if (typeof MutationObserver !== 'function') { return; }
    if (!mo) { mo = new MutationObserver(function () { scan(); }); }
    var roots = [document.getElementById('railNav'), document.getElementById('tabbar')];
    for (var i = 0; i < roots.length; i++) {
      var r = roots[i];
      if (!r || r.__pocketObserved) { continue; }
      r.__pocketObserved = true;
      try { mo.observe(r, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-nav'] }); } catch (e) { }
    }
  }
  function scan() {
    var btns = document.querySelectorAll(NAV_SEL);
    for (var i = 0; i < btns.length; i++) { bindNav(btns[i]); }
    watchRoots();
  }
  scan();
  document.addEventListener('DOMContentLoaded', scan);
  window.addEventListener('load', scan);
})();
