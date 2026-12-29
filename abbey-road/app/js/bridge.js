/* ──────────────────────────────────────────────────────────────
   Allegro · 平台桥
   同一套调用方式，三种后端：
     · Android：window.ARBridge（Java @JavascriptInterface，同步返回）
     · Windows：window.chrome.webview（WebView2 postMessage，异步回包）
     · 浏览器：降级实现（用于本地预览）
   方法名两端保持一致，见 android/MainActivity.java 与 windows/Bridge.cs。
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

  var hasAndroid = (typeof window.ARBridge !== 'undefined' && window.ARBridge);
  var hasWebView2 = !!(window.chrome && window.chrome.webview && window.chrome.webview.postMessage);
  var PLATFORM = hasAndroid ? 'android' : (hasWebView2 ? (window.__allegroPlatform === 'macos' ? 'macos' : 'windows') : 'web');

  var seq = 0;
  var pending = {};

  if (hasWebView2) {
    window.chrome.webview.addEventListener('message', function (ev) {
      var msg = ev.data;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch (e) { return; }
      }
      if (!msg) { return; }
      if (msg.replyTo && pending[msg.replyTo]) {
        var p = pending[msg.replyTo];
        delete pending[msg.replyTo];
        if (p.tid) { clearTimeout(p.tid); p.tid = null; }
        if (msg.error) { p.reject(new Error(msg.error)); } else { p.resolve(msg.result); }
        return;
      }
      dispatch(msg);
    });
  }

  /** 宿主主动推来的事件：文件名、导出完成、返回键、窗口尺寸变化 */
  function dispatch(msg) {
    if (!msg || !msg.event) { return; }
    if (msg.event === 'fileText' && AR.onFileText) { AR.onFileText(msg.text, msg.name); }
    else if (msg.event === 'exported' && AR.onExported) { AR.onExported(msg.name); }
    else if (msg.event === 'back' && AR.onBack) { AR.onBack(); }
    else if (msg.event === 'resize' && AR.onResize) { AR.onResize(); }
    else if (msg.event === 'theme' && AR.onSystemTheme) { AR.onSystemTheme(msg.dark); }
    else if (msg.event === 'openView' && AR.onOpenView) { AR.onOpenView(msg.view); }
    else if (msg.event === 'openReminderTarget' && AR.onOpenReminderTarget) { AR.onOpenReminderTarget(msg.target); }
    else if (msg.event === 'resume' && AR.onResume) { AR.onResume(); }
  }

  /** 统一调用入口 */
  function call(method, args, timeoutMs) {
    var waitMs = (typeof timeoutMs === 'number' && timeoutMs > 0) ? timeoutMs : 8000;
    args = args || [];
    if (hasAndroid) {
      try {
        var fn = window.ARBridge[method];
        if (typeof fn === 'function') {
          return Promise.resolve(fn.apply(window.ARBridge, args));
        }
      } catch (e) {
        console.warn('bridge call failed: ' + method, e);
      }
      return Promise.resolve(null);
    }
    if (hasWebView2) {
      var id = 'c' + (++seq);
      return new Promise(function (resolve, reject) {
        var entry = { resolve: resolve, reject: reject, tid: null };
        pending[id] = entry;
        entry.tid = setTimeout(function () {
          if (pending[id]) { delete pending[id]; resolve(null); }
        }, waitMs);
        try {
          window.chrome.webview.postMessage(JSON.stringify({ id: id, method: method, args: args }));
        } catch (e) {
          clearTimeout(entry.tid);
          delete pending[id];
          reject(e);
        }
      });
    }
    return Promise.resolve(null);
  }

  /* ── 触觉反馈 ─────────────────────────────────────────────── */

  var HAPTIC = {
    light: { ms: 6, amp: 45 },
    tap: { ms: 10, amp: 70 },           // 轻点刻度 / 翻日 / 翻周
    check: { ms: 16, amp: 135 },        // 勾选 / 完成打卡（Android 线性马达清脆双点）
    medium: { ms: 18, amp: 130 },
    heavy: { ms: 26, amp: 200 },
    warn: { ms: 14, amp: 165 }
  };

  var INTENSITY = { weak: 0.45, medium: 1, strong: 1.8 };
  var lastHaptic = 0;

  /**
   * 重要操作反馈：Android 优先调用线性马达波形 vibrateKind；macOS 调用 Force Touch；
   * Windows 视觉脉冲 + 可选系统音；浏览器做视觉反馈。
   * kind: light | tap | check | medium | heavy | warn
   */
  function haptic(kind, targetEl) {
    kind = HAPTIC[kind] ? kind : 'light';
    var st = (AR.Store.get().settings.haptics) || { enabled: true, intensity: 'medium' };
    var now = Date.now();
    if (now - lastHaptic < 38) { return; }
    lastHaptic = now;

    var lv = st.intensity || 'medium';
    if (st.enabled && hasAndroid) {
      if (window.ARBridge && typeof window.ARBridge.vibrateKind === 'function') {
        try { window.ARBridge.vibrateKind(kind, lv); } catch (eVK) { }
      } else {
        var spec = HAPTIC[kind];
        var amp = Math.round(spec.amp * (INTENSITY[lv] || 1));
        call('vibrate', [spec.ms, Math.max(1, Math.min(255, amp))]);
      }
    } else if (st.enabled && hasWebView2) {
      if (PLATFORM === 'macos') {
        call('vibrate', [kind, lv]);
      } else if (kind === 'warn') {
        call('beep', [kind]);
      }
    }
    visualPulse(kind, targetEl);
  }

  function visualPulse(kind, el) {
    // 只有危险/错误提示保留轻量左右晃动（.shake）；常规点击不再做整块 .pulse 放大回弹，避免按钮叠加 :active 猛弹
    if (el === false || kind !== 'warn') { return; }
    var t = el || document.getElementById('zoneNext');
    if (!t) { return; }
    t.classList.remove('shake');
    void t.offsetWidth;
    t.classList.add('shake');
    setTimeout(function () { t.classList.remove('shake'); }, 220);
  }

  /* ── 系统集成 ─────────────────────────────────────────────── */

  function copy(text) {
    if (hasAndroid || hasWebView2) {
      call('copy', [text]).then(function (res) {
        var failed = (hasWebView2 && res === null) || (typeof res === 'string' && res.indexOf('error:') === 0);
        if (AR.UI && AR.UI.toast) { AR.UI.toast(failed ? '复制失败' : '已复制'); }
      }, function () {
        if (AR.UI && AR.UI.toast) { AR.UI.toast('复制失败'); }
      });
      return;
    }
    // 浏览器兜底
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          if (AR.UI && AR.UI.toast) { AR.UI.toast('已复制'); }
        }, function () {
          if (AR.UI && AR.UI.toast) { AR.UI.toast('复制失败'); }
        });
      } else {
        var ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        var ok = document.execCommand('copy'); document.body.removeChild(ta);
        if (AR.UI && AR.UI.toast) { AR.UI.toast(ok ? '已复制' : '复制失败'); }
      }
    } catch (e) {
      if (AR.UI && AR.UI.toast) { AR.UI.toast('复制失败'); }
    }
  }

  function share(title, text) {
    if (hasAndroid || hasWebView2) { return call('shareText', [title, text]); }
    copy(text);
    return Promise.resolve(null);
  }

  function exportText(fileName, content, mime) {
    if (hasAndroid || hasWebView2) {
      return call('exportText', [fileName, content, mime || 'application/json']);
    }
    // 浏览器：直接下载
    try {
      var blob = new Blob([content], { type: (mime || 'application/json') + ';charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); document.body.removeChild(a); }, 500);
      if (AR.UI && AR.UI.toast) { AR.UI.toast('已导出 ' + fileName); }
    } catch (e) {
      if (AR.UI && AR.UI.toast) { AR.UI.toast('导出失败'); }
    }
    return Promise.resolve(null);
  }

  /**
   * 导出到微信 / 其它 App：
   *   Android —— 先把文件写进「下载/Allegro」，再拉起系统分享面板（选微信即可发文件）；
   *   Windows —— 没有「发到微信」的接口，降级为存到「下载」目录 + 复制内容（拖进微信或直接粘贴）；
   *   浏览器  —— 直接下载。
   */
  function shareFile(fileName, content, mime, title) {
    if (hasAndroid || hasWebView2) {
      return call('shareFile', [fileName, content, mime || 'application/json', title || '']).then(function (res) {
        if (typeof res === 'string' && res) {
          if (AR.UI && AR.UI.toast) { AR.UI.toast(res); }
        } else if (hasAndroid && AR.UI && AR.UI.toast) {
          var isCfg = !title || String(title).indexOf('配置') >= 0;
          AR.UI.toast(isCfg ? '正在准备配置文件并拉起分享…' : '正在准备文件并拉起分享…');
        }
        return res;
      });
    }
    return exportText(fileName, content, mime);
  }

  function dataUrlToBlob(dataUrl) {
    var parts = String(dataUrl || '').split(',');
    var head = parts[0] || '';
    var m = /data:([^;]+);base64/i.exec(head);
    var mime = m ? m[1] : 'image/png';
    var raw = atob(parts[1] || '');
    var arr = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) { arr[i] = raw.charCodeAt(i); }
    return new Blob([arr], { type: mime });
  }

  function saveImage(fileName, dataUrl) {
    var name = fileName || 'whisper-card.png';
    if (hasAndroid || hasWebView2) {
      return call('saveImage', [name, String(dataUrl || '')]);
    }
    try {
      var blob = dataUrlToBlob(dataUrl);
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); document.body.removeChild(a); }, 800);
      if (AR.UI && AR.UI.toast) { AR.UI.toast('已保存图片 ' + name); }
    } catch (e) {
      if (AR.UI && AR.UI.toast) { AR.UI.toast('保存图片失败'); }
    }
    return Promise.resolve('ok');
  }

  function shareImage(fileName, dataUrl, title) {
    var name = fileName || 'whisper-card.png';
    if (hasAndroid || hasWebView2) {
      return call('shareImage', [name, String(dataUrl || ''), title || 'Whisper 日记']).then(function (res) {
        if (typeof res === 'string' && res && res !== 'ok' && AR.UI && AR.UI.toast) {
          AR.UI.toast(res);
        }
        return res;
      });
    }
    try {
      var blob = dataUrlToBlob(dataUrl);
      if (navigator.share && navigator.canShare && window.File) {
        var f = new File([blob], name, { type: blob.type || 'image/png' });
        if (navigator.canShare({ files: [f] })) {
          return navigator.share({ files: [f], title: title || 'Whisper 日记' }).catch(function () { return saveImage(name, dataUrl); });
        }
      }
    } catch (e) { }
    return saveImage(name, dataUrl);
  }

  function importText() {
    if (hasAndroid || hasWebView2) { return call('importText', []); }
    // 浏览器：用 input[type=file] 兜底
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.md,.txt,application/json,text/plain';
    input.onchange = function () {
      var f = input.files && input.files[0];
      if (!f) { return; }
      var reader = new FileReader();
      reader.onload = function () {
        if (AR.onFileText) { AR.onFileText(String(reader.result), f.name); }
      };
      reader.readAsText(f, 'utf-8');
    };
    input.click();
    return Promise.resolve(null);
  }

  function openUrl(url) { return call('openUrl', [url]); }

  function u8ToB64(u8) {
    var CHUNK = 8192;
    if (u8.length <= CHUNK) { return btoa(String.fromCharCode.apply(null, u8)); }
    var parts = [];
    for (var i = 0; i < u8.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK)));
    }
    return btoa(parts.join(''));
  }

  function browserSaveOrOpen(fileName, blob, mode) {
    try {
      var url = URL.createObjectURL(blob);
      if (mode === 'open' && /^(image|text|application\/pdf)/i.test(blob.type || '')) {
        var win = window.open(url, '_blank');
        if (win) { setTimeout(function () { URL.revokeObjectURL(url); }, 60000); return Promise.resolve('ok'); }
      }
      var a = document.createElement('a');
      a.href = url;
      a.download = fileName || 'file';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); document.body.removeChild(a); }, 1000);
      if (AR.UI && AR.UI.toast) { AR.UI.toast('已导出 ' + (fileName || '文件')); }
      return Promise.resolve('ok');
    } catch (e) {
      return Promise.reject(e);
    }
  }

  /**
   * 按 256 KB 分片将大二进制 Blob 写入原生壳并打开/保存/分享，
   * 规避 Android/WebView 整包 base64 OOM。
   */
  function saveBinaryBlob(fileName, blob, mode, mime) {
    var name = fileName || 'pocket-file';
    var mType = mime || (blob && blob.type) || 'application/octet-stream';
    var actMode = mode || 'open';
    if (!blob) { return Promise.reject(new Error('文件为空')); }
    var canChunkNative = hasAndroid
      ? (window.ARBridge && typeof window.ARBridge.beginBinaryFile === 'function')
      : hasWebView2;
    if (!canChunkNative || typeof blob.arrayBuffer !== 'function') {
      return browserSaveOrOpen(name, blob, actMode);
    }
    return blob.arrayBuffer().then(function (buf) {
      var u8 = new Uint8Array(buf);
      return call('beginBinaryFile', [name, mType, actMode], 10000).then(function (tok) {
        if (!tok || typeof tok !== 'string' || tok.indexOf('error:') === 0) {
          return browserSaveOrOpen(name, blob, actMode);
        }
        var SLICE = 256 * 1024;
        var offset = 0;
        function abortDraft() {
          if (hasWebView2 && tok) {
            try { call('abortBinaryFile', [tok], 5000); } catch (eA) { }
          }
        }
        function pushNext() {
          if (offset >= u8.length) {
            return call('finishBinaryFile', [tok, actMode], 20000);
          }
          var end = Math.min(u8.length, offset + SLICE);
          var b64 = u8ToB64(u8.subarray(offset, end));
          offset = end;
          return call('writeBinaryChunk', [tok, b64], 15000).then(function (ok) {
            if (ok === false || ok === null || ok === 'error' || (typeof ok === 'string' && ok.indexOf('error:') === 0)) {
              abortDraft();
              throw new Error('写入失败');
            }
            return pushNext();
          }, function (err) {
            abortDraft();
            throw err;
          });
        }
        return pushNext();
      });
    }).catch(function () {
      return browserSaveOrOpen(name, blob, actMode);
    });
  }

  /**
   * 列出「导出目录」里 App 自己导出的配置文件。
   * Android：媒体库里的 下载/Allegro；Windows：用户「下载」目录。
   * 返回 [{name, uri, size, modified}]，浏览器端没有这个能力就返回空数组。
   */
  function listExports() {
    if (!hasAndroid && !hasWebView2) { return Promise.resolve([]); }
    return call('listExports', []).then(function (res) {
      if (Array.isArray(res)) { return res; }
      if (typeof res === 'string' && res.length) {
        try { var arr = JSON.parse(res); return Array.isArray(arr) ? arr : []; } catch (e) { return []; }
      }
      return [];
    });
  }

  /** 读取清单里某个文件的文本（Android 是 content://，Windows 是本地路径） */
  function readTextUri(uri) {
    if (!uri) { return Promise.resolve(''); }
    if (!hasAndroid && !hasWebView2) { return Promise.resolve(''); }
    return call('readTextUri', [uri]).then(function (res) {
      return typeof res === 'string' ? res : '';
    });
  }

  function openMap(pref, query, webFallback) {
    return call('openMap', [pref || 'system', query, webFallback || '']);
  }

  function setAlarm(hour, minute, message) {
    return call('setAlarm', [hour, minute, message || 'Allegro 提醒']);
  }

  function addCalendarEvent(title, location, description, beginMs, endMs) {
    return call('addCalendarEvent', [title, location || '', description || '', beginMs, endMs]);
  }

  function setSystemBars(hex, lightIcons) {
    return call('setSystemBars', [hex, !!lightIcons]);
  }

  /** Windows 端：系统级背景材质（Mica/亚克力）跟着毛玻璃开关走；Android 端是空操作。 */
  function setBackdrop(enabled) {
    return call('setBackdrop', [!!enabled]);
  }

  function exitApp() { return call('exitApp', []); }

  function beep(kind) { return call('beep', [kind || 'light']); }

  /** 桌面卡片数据同步（Android / macOS / Windows 各自原生消费；返回 { ok, count, error }） */
  function syncWidget(json) {
    if (!hasAndroid && !hasWebView2) { return Promise.resolve({ ok: false, count: 0, unsupported: true }); }
    return call('syncWidget', [String(json || '')]).then(function (raw) {
      if (raw && typeof raw === 'object') { return raw; }
      if (typeof raw === 'string' && raw.charAt(0) === '{') {
        try { return JSON.parse(raw); } catch (e) { }
      }
      if (raw === null || raw === undefined || raw === '' || (typeof raw === 'string' && raw.indexOf('error:') === 0)) {
        return { ok: false, count: 0, error: (raw === null || raw === undefined || raw === '') ? 'bridge unavailable or timeout' : String(raw) };
      }
      return { ok: true, count: 1, error: '' };
    }, function (err) {
      return { ok: false, count: 0, error: (err && err.message) || String(err) };
    });
  }
  function setWidgetAppearance(accentHex, themeMode, customTab) {
    if (!hasAndroid && !hasWebView2) { return Promise.resolve(false); }
    return call('setWidgetAppearance', [String(accentHex || ''), String(themeMode || 'system'), !!customTab]);
  }
  function widgetDiagnostics() {
    if (!hasAndroid && !hasWebView2) { return Promise.resolve(null); }
    return call('widgetDiagnostics', []).then(function (raw) {
      if (!raw) { return null; }
      if (typeof raw === 'object') { return raw; }
      try { return JSON.parse(String(raw)); } catch (e) { return null; }
    });
  }
  function setWinWidgetConfig(cfg) {
    if (!hasWebView2 || PLATFORM !== 'windows') { return Promise.resolve(false); }
    var str = typeof cfg === 'string' ? cfg : JSON.stringify(cfg || {});
    return call('setWinWidgetConfig', [str]).then(function (raw) {
      if (raw === null || raw === undefined || raw === '' || raw === false) { return false; }
      if (typeof raw === 'string' && raw.indexOf('error:') === 0) { return false; }
      if (typeof raw === 'string' && raw.charAt(0) === '{') {
        try { return JSON.parse(raw); } catch (e) { return false; }
      }
      return raw;
    }, function () { return false; });
  }
  function getWinWidgetConfig() {
    if (!hasWebView2 || PLATFORM !== 'windows') { return Promise.resolve(null); }
    return call('getWinWidgetConfig', []).then(function (raw) {
      if (!raw) { return null; }
      if (typeof raw === 'object') { return raw; }
      try { return JSON.parse(String(raw)); } catch (e) { return null; }
    }, function () { return null; });
  }
  function requestPinWidget(kind) {
    if (!hasAndroid) { return Promise.resolve(false); }
    return call('requestPinWidget', [String(kind || 'head')]).then(function (ok) { return !!ok; });
  }

  /* ── 课前提醒（Android 端真的排系统闹钟）──────────────────────
     scheduleReminders 会**先取消全部再重排**，所以调用方不需要算差量，
     整批重发即可。json 是数组，元素 { id, atMs, title, text }，
     atMs 是"提醒触发时刻"的 Unix 毫秒（不是上课时刻）。
     其它平台没有实现，返回 Promise.resolve(null)，调用方应按平台能力判断。 */
  function scheduleReminders(json) {
    return call('scheduleReminders', [String(json || '[]')]);
  }
  function cancelReminders() { return call('cancelReminders', []); }
  function requestNotificationPermission() { return call('requestNotificationPermission', []); }

  /* ── v0.5.2：通知自检 / 后台保护（排障用）──────────────────────
     notifyNow      立刻发一条通知（不走闹钟）→ 只验证「权限 + 渠道」这一段
     diagnostics    返回 JSON：权限、精确闹钟、电池优化、已排条数、下次时间
     open*          跳到对应的系统设置页
     都是「能调就调，不能调就静默」，绝不抛错影响界面。 */
  function notifyNow(title, text) {
    if (!isNative()) { return Promise.resolve('unsupported'); }
    return call('notify', [String(title || 'Allegro'), String(text || '')]);
  }
  function sendQuietNotification(title, text) {
    if (!isNative()) {
      try { if (AR.UI && AR.UI.toast) { AR.UI.toast(String(title || '') + (text ? ' · ' + String(text) : '')); } } catch (e) { }
      return Promise.resolve('toast');
    }
    return call('sendQuietNotification', [String(title || 'Allegro'), String(text || '')]);
  }
  function reminderDiagnostics() {
    if (!hasAndroid && PLATFORM !== 'macos') { return Promise.resolve(null); }
    return call('reminderDiagnostics', []);
  }
  function openNotificationSettings() {
    if (!hasAndroid && PLATFORM !== 'macos') { return Promise.resolve('unsupported'); }
    return call('openNotificationSettings', []);
  }
  function openExactAlarmSettings() {
    if (!hasAndroid) { return Promise.resolve('unsupported'); }
    return call('openExactAlarmSettings', []);
  }
  function openBatterySettings() {
    if (!hasAndroid) { return Promise.resolve('unsupported'); }
    return call('openBatterySettings', []);
  }
  function openAppDetails() {
    if (!hasAndroid) { return Promise.resolve('unsupported'); }
    return call('openAppDetails', []);
  }
  /** Windows：写/删开机自启（HKCU Run）。其它平台空操作 */
  function setAutostart(on) {
    if (!hasWebView2) { return Promise.resolve('unsupported'); }
    return call('setautostart', [!!on]);
  }
  function getAutostart() {
    if (!hasWebView2) { return Promise.resolve(null); }
    return call('getautostart', []);
  }


  /* ── 生物识别（Whisper 解锁用；Android 走 BiometricPrompt，Mac 走 LocalAuthentication，Windows 走 Windows Hello） ── */
  var bioPending = {};
  var cachedBioAvail = false;
  var cachedBioChecked = false;
  var bioListeners = [];
  function notifyBioListeners() {
    for (var i = 0; i < bioListeners.length; i++) {
      try { bioListeners[i](cachedBioAvail); } catch (e) { }
    }
  }
  function refreshBiometric() {
    if (hasAndroid) { return Promise.resolve(canBiometric()); }
    if (hasWebView2) {
      return call('canbiometric', []).then(function (ok) {
        cachedBioAvail = (ok === true || ok === 'true');
        cachedBioChecked = true;
        notifyBioListeners();
        return cachedBioAvail;
      }, function () {
        cachedBioChecked = true;
        return cachedBioAvail;
      });
    }
    return Promise.resolve(false);
  }
  function onBiometricReady(fn) {
    if (typeof fn !== 'function') { return function () { }; }
    bioListeners.push(fn);
    if (cachedBioChecked) {
      setTimeout(function () { try { fn(cachedBioAvail); } catch (e) { } }, 0);
    }
    return function () {
      var idx = bioListeners.indexOf(fn);
      if (idx >= 0) { bioListeners.splice(idx, 1); }
    };
  }
  if (hasWebView2) {
    call('platform', []).then(function (p) {
      if (p === 'macos' || p === 'windows') { PLATFORM = p; }
    });
    refreshBiometric();
  }
  window.__whBioResult = function (id, ok) {
    var fn = bioPending[id];
    if (fn) { delete bioPending[id]; fn(!!ok); }
  };
  function canBiometric() {
    if (hasAndroid && window.ARBridge) {
      if (typeof window.ARBridge.canBiometric === 'function') {
        try { return !!window.ARBridge.canBiometric(); } catch (e) { return false; }
      }
      return typeof window.ARBridge.biometricVerify === 'function';
    }
    if (hasWebView2) { return !!cachedBioAvail; }
    return false;
  }
  function biometricVerify(reason) {
    if (hasAndroid) {
      if (!canBiometric()) { return Promise.resolve(false); }
      if (window.ARBridge && typeof window.ARBridge.biometricVerify === 'function') {
        return new Promise(function (resolve) {
          var id = 'bio' + (++seq);
          bioPending[id] = resolve;
          try { window.ARBridge.biometricVerify(id); } catch (e) { delete bioPending[id]; resolve(false); }
          setTimeout(function () {
            if (bioPending[id]) { delete bioPending[id]; resolve(false); }
          }, 60000);
        });
      }
      return Promise.resolve(false);
    }
    if (hasWebView2) {
      if (cachedBioChecked && !cachedBioAvail) { return Promise.resolve(false); }
      return call('biometricverify', [String(reason || '验证身份以解锁 Whisper')], 60000).then(function (ok) {
        return ok === true || ok === 'true';
      }, function () { return false; });
    }
    return Promise.resolve(false);
  }

  function isNative() { return hasAndroid || hasWebView2; }

  AR.Bridge = {
    /** 返回运行平台：android / windows / web */
    platform: function () { return PLATFORM; },
    isNative: isNative,
    hasAndroid: hasAndroid,
    hasWebView2: hasWebView2,
    call: call,
    haptic: haptic,
    visualPulse: visualPulse,
    copy: copy,
    canBiometric: canBiometric,
    refreshBiometric: refreshBiometric,
    onBiometricReady: onBiometricReady,
    biometricVerify: biometricVerify,
    share: share,
    shareFile: shareFile,
    saveBinaryBlob: saveBinaryBlob,
    saveImage: saveImage,
    shareImage: shareImage,
    listExports: listExports,
    readTextUri: readTextUri,
    exportText: exportText,
    importText: importText,
    openUrl: openUrl,
    openMap: openMap,
    setAlarm: setAlarm,
    addCalendarEvent: addCalendarEvent,
    setSystemBars: setSystemBars,
    setBackdrop: setBackdrop,
    exitApp: exitApp,
    beep: beep,
    syncWidget: syncWidget,
    setWidgetAppearance: setWidgetAppearance,
    widgetDiagnostics: widgetDiagnostics,
    requestPinWidget: requestPinWidget,
    setWinWidgetConfig: setWinWidgetConfig,
    getWinWidgetConfig: getWinWidgetConfig,
    scheduleReminders: scheduleReminders,
    cancelReminders: cancelReminders,
    requestNotificationPermission: requestNotificationPermission,
    /* v0.5.2 排障 / 后台保护 */
    notifyNow: notifyNow,
    sendQuietNotification: sendQuietNotification,
    reminderDiagnostics: reminderDiagnostics,
    openNotificationSettings: openNotificationSettings,
    openExactAlarmSettings: openExactAlarmSettings,
    openBatterySettings: openBatterySettings,
    openAppDetails: openAppDetails,
    setAutostart: setAutostart,
    getAutostart: getAutostart,
    deviceName: function () {
      if (hasAndroid && window.ARBridge.deviceName) { return window.ARBridge.deviceName(); }
      return '';
    },
    sdkInt: function () {
      if (hasAndroid && window.ARBridge.sdkInt) { return window.ARBridge.sdkInt(); }
      return 0;
    },
    appVersion: function () {
      if (hasAndroid && window.ARBridge.appVersion) { return window.ARBridge.appVersion(); }
      return AR.Const.APP_VERSION;
    }
  };
})();
