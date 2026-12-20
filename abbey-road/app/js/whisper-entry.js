/* Whisper 入口：按「开发者模式长按设置」同一套写法，直接绑在按钮上。
   这样不再依赖 document 级委托（在部分 WebView 上 pointerdown 不会冒泡到 document）。 */
(function () {
  'use strict';
  var lastErr = '';
  window.addEventListener('error', function (e) {
    try {
      var src = (e && e.filename) || '';
      if (src.indexOf('whisper') >= 0) { lastErr = (e && e.message) || 'unknown'; }
    } catch (x) { }
  }, true);
  window.__whisperErr = function () { return lastErr; };

  function verStr() {
    return (window.AR && AR.Const && AR.Const.APP_VERSION) || '0.5.8';
  }
  var inflight = {};
  function loadScriptOnce(rel) {
    if (inflight[rel]) { return inflight[rel]; }
    inflight[rel] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = rel + '?v=' + encodeURIComponent(verStr());
      s.async = false;
      s.onload = function () { resolve(true); };
      s.onerror = function () {
        delete inflight[rel];
        reject(new Error('脚本加载失败: ' + rel));
      };
      (document.body || document.head || document.documentElement).appendChild(s);
    });
    return inflight[rel];
  }
  function loadStyleOnce(rel) {
    if (inflight[rel]) { return inflight[rel]; }
    inflight[rel] = new Promise(function (resolve) {
      var l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = rel + '?v=' + encodeURIComponent(verStr());
      l.onload = function () { resolve(true); };
      l.onerror = function () { resolve(false); };
      (document.head || document.documentElement).appendChild(l);
    });
    return inflight[rel];
  }
  function ensureMdParse() {
    if (window.AR && AR.MdParse) { return Promise.resolve(true); }
    return loadScriptOnce('js/mdparse.js');
  }
  function ensureConfigIO() {
    if (window.AR && AR.ConfigIO) { return Promise.resolve(true); }
    return loadScriptOnce('js/configio.js');
  }
  function ensureImport() {
    return Promise.all([ensureMdParse(), ensureConfigIO()]);
  }
  function ensureWhisper() {
    if (window.__whisper && !window.__whisper.__isStub) { return Promise.resolve(window.__whisper); }
    var jobs = [loadStyleOnce('css/whisper.css'), loadScriptOnce('js/whisper.js')];
    if (!(window.AR && AR.MdEditor)) { jobs.push(loadScriptOnce('js/mdeditor.js')); }
    return Promise.all(jobs).then(function () {
      return window.__whisper;
    });
  }
  window.AR = window.AR || {};
  AR.Load = {
    script: loadScriptOnce,
    style: loadStyleOnce,
    ensureMdParse: ensureMdParse,
    ensureConfigIO: ensureConfigIO,
    ensureImport: ensureImport,
    ensureWhisper: ensureWhisper,
    warmIdle: function () {
      var run = function () {
        ensureMdParse().catch(function () { });
        ensureConfigIO().catch(function () { });
        ensureWhisper().catch(function () { });
      };
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(run, { timeout: 900 });
      } else {
        setTimeout(run, 420);
      }
    }
  };
  if (!window.__whisper) {
    var whStub = {
      __isStub: true,
      open: function () { ensureWhisper().then(function (w) { if (w && w.open) { w.open(); } }); },
      openShelf: function () { ensureWhisper().then(function (w) { if (w && w.openShelf) { w.openShelf(); } }); },
      openBook: function (bid) { ensureWhisper().then(function (w) { if (w && w.openBook) { w.openBook(bid); } }); },
      enter: function () { ensureWhisper().then(function (w) { if (w && w.enter) { w.enter(); } }); },
      close: function () { },
      relock: function () { },
      whenReady: function (cb) {
        ensureWhisper().then(function (w) {
          if (w && w.whenReady) { w.whenReady(cb); }
          else if (typeof cb === 'function') { cb(); }
        });
      },
      lockState: function () { return { enabled: true, hasPin: false, bio: false, unlocked: false }; },
      state: function () { return null; },
      syncNow: function (onProg) {
        return ensureWhisper().then(function (w) {
          return (w && w.syncNow) ? w.syncNow(onProg) : { skipped: true };
        });
      },
      listHistory: function (limit) {
        return ensureWhisper().then(function (w) {
          return (w && w.listHistory) ? w.listHistory(limit) : [];
        });
      },
      restoreRev: function (rev) {
        return ensureWhisper().then(function (w) {
          return (w && w.restoreRev) ? w.restoreRev(rev) : Promise.reject(new Error('Whisper 未就绪'));
        });
      },
      consumePendingImport: function () { return false; },
      handleBack: function () { return false; },
      storageBreakdown: function () {
        return ensureWhisper().then(function (w) {
          return (w && w.storageBreakdown) ? w.storageBreakdown() : null;
        });
      },
      clearThumbCache: function () {
        return ensureWhisper().then(function (w) {
          return (w && w.clearThumbCache) ? w.clearThumbCache() : 0;
        });
      },
      clearBackupKeys: function () {
        var removed = 0;
        try {
          var toDel = [];
          for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i) || '';
            if (k.indexOf('allegro.whisper.backup.') === 0) { toDel.push(k); }
          }
          for (var j = 0; j < toDel.length; j++) { localStorage.removeItem(toDel[j]); removed++; }
        } catch (e) { }
        return removed;
      }
    };
    window.__whisper = whStub;
    if (!AR.Whisper) {
      AR.Whisper = {
        __isStub: true,
        open: whStub.open,
        openLock: function (onOk, onCancel) {
          ensureWhisper().then(function () {
            if (AR.Whisper && AR.Whisper.openLock && !AR.Whisper.__isStub) { AR.Whisper.openLock(onOk, onCancel); }
          });
        },
        openBook: whStub.openBook,
        whenReady: whStub.whenReady,
        lockState: whStub.lockState,
        state: whStub.state,
        syncNow: whStub.syncNow,
        listHistory: whStub.listHistory,
        restoreRev: whStub.restoreRev,
        consumePendingImport: whStub.consumePendingImport,
        handleBack: whStub.handleBack,
        relock: whStub.relock,
        storageBreakdown: whStub.storageBreakdown,
        clearThumbCache: whStub.clearThumbCache,
        clearBackupKeys: whStub.clearBackupKeys
      };
    }
  }

  function toast(msg) {
    try { if (window.AR && AR.UI && AR.UI.toast) { AR.UI.toast(msg); return; } } catch (e) { }
    try { console.log('[Whisper] ' + msg); } catch (e2) { }
  }
  function openWhisper() {
    try {
      ensureWhisper().then(function (w) {
        if (w && w.open) { w.open(); return; }
        if (window.AR && AR.Whisper && AR.Whisper.open) { AR.Whisper.open(); return; }
        toast('Whisper 没加载出来' + (lastErr ? '：' + lastErr : ''));
      }, function (err) {
        toast('Whisper: ' + (err && err.message));
      });
    } catch (err) { toast('Whisper: ' + (err && err.message)); }
  }

  function bind(btn) {
    if (!btn || btn.__whisperBound) { return; }
    btn.__whisperBound = true;
    var timer = null, fired = false, x0 = 0, y0 = 0, pid = null;
    function cancel() { if (timer) { clearTimeout(timer); timer = null; } pid = null; }
    function trigger() { timer = null; fired = true; openWhisper(); }

    btn.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    /* 长按成功触发后吞掉松手时紧随的 click，避免底层导航跟着切到「导入/我的」页 */
    btn.addEventListener('click', function (ev) {
      if (fired) {
        fired = false;
        if (ev.preventDefault) { ev.preventDefault(); }
        if (ev.stopPropagation) { ev.stopPropagation(); }
        if (ev.stopImmediatePropagation) { ev.stopImmediatePropagation(); }
      }
    }, true);

    if (window.PointerEvent) {
      btn.addEventListener('pointerdown', function (ev) {
        if (ev.button != null && ev.button !== 0) { return; }
        cancel();
        fired = false;
        x0 = ev.clientX; y0 = ev.clientY;
        pid = ev.pointerId;
        timer = setTimeout(trigger, 520);
      });
      btn.addEventListener('pointermove', function (ev) {
        if (!timer || (pid != null && ev.pointerId !== pid)) { return; }
        if (Math.abs(ev.clientX - x0) > 10 || Math.abs(ev.clientY - y0) > 10) { cancel(); }
      });
      btn.addEventListener('pointerup', cancel);
      btn.addEventListener('pointercancel', cancel);
      btn.addEventListener('pointerleave', cancel);
    } else {
      /* 触摸兜底：仅在不支持 PointerEvent 的老内核使用 */
      btn.addEventListener('touchstart', function (ev) {
        var t0 = ev.touches && ev.touches[0];
        if (!t0) { return; }
        cancel();
        fired = false;
        x0 = t0.clientX; y0 = t0.clientY;
        timer = setTimeout(trigger, 520);
      }, { passive: true });
      btn.addEventListener('touchmove', function (ev) {
        var t1 = ev.touches && ev.touches[0];
        if (!timer || !t1) { return; }
        if (Math.abs(t1.clientX - x0) > 10 || Math.abs(t1.clientY - y0) > 10) { cancel(); }
      }, { passive: true });
      btn.addEventListener('touchend', cancel, { passive: true });
      btn.addEventListener('touchcancel', cancel, { passive: true });
    }
  }

  var NAV_SEL = '.nav-btn[data-nav="import"], .nav-btn[data-nav="custom"], .nav-btn[data-nav="mine"]';
  var mo = null;
  function watchRoots() {
    if (typeof MutationObserver !== 'function') { return; }
    if (!mo) {
      mo = new MutationObserver(function () { scan(); });
    }
    var roots = [document.getElementById('railNav'), document.getElementById('tabbar')];
    for (var i = 0; i < roots.length; i++) {
      var r = roots[i];
      if (!r || r.__whisperObserved) { continue; }
      r.__whisperObserved = true;
      try {
        mo.observe(r, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-nav'] });
      } catch (e) { }
    }
  }
  function scan() {
    var btns = document.querySelectorAll(NAV_SEL);
    for (var i = 0; i < btns.length; i++) { bind(btns[i]); }
    watchRoots();
  }
  scan();
  document.addEventListener('DOMContentLoaded', scan);
  window.addEventListener('load', scan);
})();
