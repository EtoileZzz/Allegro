/**
 * Allegro · 云端同步（客户端）
 *
 * 设计目标：**本地永远权威**。同步失败、口令错、没网，都不影响本地保存。
 *
 * 一次同步：
 *   ① GET /state            → { rev, envelope }
 *   ② 解密 envelope          → 远端状态（口令错就停在这里，绝不上传）
 *   ③ AR.Store.applyMerge    → 现成的记录级 LWW（打卡并集 / 墓碑按时间 / 冲突存副本）
 *   ④ 加密本机状态           → PUT /state, If-Match: rev
 *   ⑤ 409 → 服务端把最新密文一起返回了，拿它回到 ③ 再来一轮（最多 3 轮）
 *
 * 加密：AES-256-GCM + PBKDF2-SHA256(310k)，salt/IV 每次都随机，AAD 绑版本号。
 *       派生出的 CryptoKey 不可导出，服务端只见密文。
 *
 * 注意：本文件用到的 crypto.subtle 只在安全上下文可用 —— App 两端都以
 *       https://abbeyroad.local 载入，满足条件；若哪天改成 http/file，会直接不可用。
 */
(function (AR) {
  'use strict';

  var CFG_KEY = 'allegro.sync.cfg.v1';
  var PASS_KEY = 'allegro.sync.pass.v1';
  var RUN_KEY = 'allegro.sync.state.v1';

  var ITER = 310000;
  var ENVELOPE_V = 1;
  var AAD_PREFIX = 'ARS1|';
  var PUSH_RETRIES = 3;
  var NET_TIMEOUT = 12000;
  var MEDIA_NET_TIMEOUT = 30000;
  var DEBOUNCE_MS = 30000;     // 「打开时/定时」模式的改动去抖
  var DEBOUNCE_FAST_MS = 1500; // 「每次改动后同步」模式的去抖（几乎立即）
  var OPEN_GAP_MS = 15000;     // 15s 内刚同步过就不重复自动同步
  var MAX_ENVELOPE = 1500000;  // 超过就别传了（正常状态只有几十 KB）
  var KEEPALIVE_MAX_BYTES = 60000;

  /* ─────────────── 小工具 ─────────────── */

  function bytesToB64(u8) {
    var CHUNK = 8192;
    if (u8.length <= CHUNK) {
      return btoa(String.fromCharCode.apply(null, u8));
    }
    var parts = [];
    for (var i = 0; i < u8.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK)));
    }
    return btoa(parts.join(''));
  }
  function b64ToBytes(b64) {
    var raw = atob(b64);
    var u8 = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) { u8[i] = raw.charCodeAt(i); }
    return u8;
  }
  function randBytes(n) {
    var u8 = new Uint8Array(n);
    crypto.getRandomValues(u8);
    return u8;
  }
  function nowMs() { return Date.now(); }
  function enc(s) { return new TextEncoder().encode(s); }
  function dec(buf) { return new TextDecoder().decode(buf); }
  function cloneJSON(o) {
    if (o == null) { return o; }
    try { return JSON.parse(JSON.stringify(o)); } catch (e) { return o; }
  }

  function readJSON(key, dflt) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) { return dflt; }
      var v = JSON.parse(raw);
      return v == null ? dflt : v;
    } catch (e) { return dflt; }
  }
  function writeJSON(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; }
  }

  /* ─────────────── 加解密 ─────────────── */

  function subtle() {
    if (!(typeof crypto !== 'undefined' && crypto.subtle)) {
      throw new Error('当前环境不支持加密（需要 https 安全上下文）');
    }
    return crypto.subtle;
  }

  /** PBKDF2 → AES-256-GCM 密钥（不可导出） */
  function deriveKey(pass, saltBytes, iter) {
    var sb = subtle();
    return sb.importKey('raw', enc(pass), { name: 'PBKDF2' }, false, ['deriveKey'])
      .then(function (base) {
        return sb.deriveKey(
          { name: 'PBKDF2', salt: saltBytes, iterations: iter || ITER, hash: 'SHA-256' },
          base,
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt']
        );
      });
  }

  /**
   * 加密整份状态 → 信封对象
   * AAD 里带 rev：服务端偷偷换成别的版本会把认证打掉，解不开。
   */
  function encryptState(key, obj, rev) {
    var sb = subtle();
    var iv = randBytes(12);
    var aad = enc(AAD_PREFIX + rev);
    return sb.encrypt({ name: 'AES-GCM', iv: iv, additionalData: aad }, key, enc(JSON.stringify(obj)))
      .then(function (ctBuf) {
        var env = {
          v: ENVELOPE_V, kdf: 'PBKDF2-SHA256', iter: ITER,
          salt: state.salt, iv: bytesToB64(iv), rev: rev,
          ct: bytesToB64(new Uint8Array(ctBuf))
        };
        return env;
      });
  }

  /** 服务端返回的信封是 JSON 字符串；统一在这里解析，坏包给出明确错误 */
  function parseEnv(env) {
    if (!env) { return null; }
    if (typeof env === 'object') { return env; }
    try {
      var v = JSON.parse(String(env));
      if (!v || typeof v !== 'object') { throw new Error('bad'); }
      return v;
    } catch (e) {
      var err = new Error('云端的加密信封损坏');
      err.code = 'BAD_ENVELOPE';
      throw err;
    }
  }

  function decryptEnvelope(key, env) {
    var sb = subtle();
    var iv = b64ToBytes(env.iv);
    var aad = enc(AAD_PREFIX + env.rev);
    return sb.decrypt({ name: 'AES-GCM', iv: iv, additionalData: aad }, key, b64ToBytes(env.ct))
      .then(function (plainBuf) { return JSON.parse(dec(plainBuf)); })
      .catch(function () {
        // GCM 认证失败：口令错、版本号对不上（服务端换过包）、或者数据被改过
        var e = new Error('口令不对，或云端数据不是用这个口令加密的');
        e.code = 'BAD_PASSPHRASE';
        throw e;
      });
  }

  /* ─────────────── 配置与运行态 ─────────────── */

  var cfg = readJSON(CFG_KEY, {
    baseUrl: '', token: '', autoMode: 'open', autoMin: 0, rememberPass: true,
    silent: false,      // v0.5.1：静默同步（成功不提示，失败仍提示）
    scope: 'all',       // v0.5.1：'all' 全部 | 'data' 只同步数据（不含设置）
    syncConfigEnabled: true,   // v0.5.5：课表与配置同步开关
    syncWhisperEnabled: true,  // v0.5.5：Whisper 日记同步开关
    syncWhisperMedia: true,    // v0.5.5：Whisper 图片附件同步开关
    syncPocketEnabled: true    // v0.5.9：Pocket 文件归档同步开关
  });
  var run = readJSON(RUN_KEY, { lastRev: 0, lastSyncAt: 0, lastConflicts: 0, dirty: false });
  var memPass = '';          // rememberPass=false 时只在内存里
  var keyCache = null;       // { pass, salt, iter, key }
  var blobKeyCache = null;   // { pass, salt, iter, key }
  var state = { salt: '' };  // 当前 salt（加密时写进信封）
  var busy = null;           // 正在跑的那次同步（Promise）
  var busyMeta = null;       // 当前同步意图：{ kind, overwriteSettings, auto }
  var progressCb = null;     // 当前同步进度回调
  var debounceTimer = null;
  var intervalTimer = null;
  var debounceOverride = 0;   // 测试用：把去抖时长压短（正常情况保持 0）
  var applying = false;   // 正在把远端内容合进本机（此时 save() 不该再触发推送）
  var saveGen = 0;        // 本地存盘代数：防推送途中产生的新改动被清脏
  var listeners = [];

  function emit(kind, payload) {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](kind, payload || {}); } catch (e) { }
    }
  }
  function reportProgress(pct, text) {
    emit('progress', { target: 'config', pct: pct, text: text });
    if (typeof progressCb === 'function') {
      try { progressCb(pct, text); } catch (e) { }
    }
  }
  function onChange(fn) { if (typeof fn === 'function') { listeners.push(fn); } }

  function config() {
    return {
      baseUrl: cfg.baseUrl || '', token: cfg.token || '',
      autoMode: cfg.autoMode || 'open', autoMin: cfg.autoMin || 0,
      rememberPass: cfg.rememberPass !== false,
      silent: cfg.silent === true,
      scope: cfg.scope === 'data' ? 'data' : 'all',
      syncConfigEnabled: cfg.syncConfigEnabled !== false,
      syncWhisperEnabled: cfg.syncWhisperEnabled !== false,
      syncWhisperMedia: cfg.syncWhisperMedia !== false,
      syncPocketEnabled: cfg.syncPocketEnabled !== false,
      hasPass: !!getPass()
    };
  }

  function isConfigSyncEnabled() { return isConfigured() && cfg.syncConfigEnabled !== false; }
  function isWhisperSyncEnabled() { return isConfigured() && cfg.syncWhisperEnabled !== false; }
  function isWhisperMediaSyncEnabled() { return isWhisperSyncEnabled() && cfg.syncWhisperMedia !== false; }
  function isPocketSyncEnabled() {
    var devOn = false;
    try {
      var st = AR.Store && AR.Store.get ? AR.Store.get() : null;
      devOn = !!(st && st.settings && st.settings.appearance && st.settings.appearance.devMode === true);
    } catch (e) { }
    return devOn && isConfigured() && cfg.syncPocketEnabled !== false;
  }

  function getPass() {
    if (cfg.rememberPass === false) { return memPass || ''; }
    try { return localStorage.getItem(PASS_KEY) || memPass || ''; } catch (e) { return memPass || ''; }
  }

  function setPass(p) {
    memPass = p || '';
    if (cfg.rememberPass === false) { return; }
    try {
      if (memPass) { localStorage.setItem(PASS_KEY, memPass); }
      else { localStorage.removeItem(PASS_KEY); }
    } catch (e) { }
  }

  function isConfigured() {
    return !!(cfg.baseUrl && cfg.token && getPass());
  }

  /**
   * 「仅数据」范围用的数据指纹（v0.5.2）。
   * 只比会同步的数据部分（不含 settings）：指纹没变 = 这次保存只动了设置，
   * 那就没必要发请求（以前每改一个设置都会 GET+PUT、rev+1、还弹 toast）。
   */
  function visionSyncSig() {
    try { return (AR.Vision && AR.Vision.syncSig) ? AR.Vision.syncSig() : ''; } catch (e) { return ''; }
  }
  function utf8Len(s) {
    try { return enc(String(s || '')).length; } catch (e) { return String(s || '').length; }
  }
  function visionNeedsPull() {
    try { return !!(AR.Vision && AR.Vision.needsCloudPull && AR.Vision.needsCloudPull()); } catch (e) { return false; }
  }
  function visionClearPending() {
    try { return !!(AR.Vision && AR.Vision.shouldClearCloud && AR.Vision.shouldClearCloud()); } catch (e) { return false; }
  }
  function stripVision(remoteState) {
    if (!remoteState || typeof remoteState !== 'object') { return { clean: remoteState, visionCfg: null }; }
    var vCfg = remoteState._visionCfg || null;
    var copy = {};
    for (var k in remoteState) {
      if (Object.prototype.hasOwnProperty.call(remoteState, k) && k !== '_visionCfg') {
        copy[k] = remoteState[k];
      }
    }
    return { clean: copy, visionCfg: vCfg };
  }
  function applyVisionFromSync(vCfg) {
    if (vCfg && AR.Vision && AR.Vision.mergeFromSync) {
      try { AR.Vision.mergeFromSync(vCfg); } catch (eV) { }
    }
  }
  function refreshAfterApply() {
    try {
      if (AR.UI) {
        if (AR.UI.applyTheme) { AR.UI.applyTheme(); }
        if (AR.UI.applyBgStyle) { AR.UI.applyBgStyle(); }
        if (AR.UI.applyFontScale) { AR.UI.applyFontScale(); }
        if (AR.UI.applyOdStyle) { AR.UI.applyOdStyle(); }
        if (AR.UI.applyHeatSize) { AR.UI.applyHeatSize(); }
        if (AR.UI.applyModalTuning) { AR.UI.applyModalTuning(); }
        if (AR.UI.applyPerf) { AR.UI.applyPerf(); }
        if (AR.UI.applyGlass) { AR.UI.applyGlass(); }
        if (AR.UI.applyMotion) { AR.UI.applyMotion(); }
      }
      if (AR.WidgetData && AR.WidgetData.sync) { AR.WidgetData.sync(true); }
      if (AR.Panels && AR.Panels.syncWidgetAppearance) { AR.Panels.syncWidgetAppearance(); }
      if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(true); }
    } catch (eW) { console.warn('refresh after sync apply failed', eW); }
  }
  function localDataSig() {
    try {
      var base = (AR.Store && AR.Store.dataSig) ? AR.Store.dataSig() : '';
      var vs = visionSyncSig();
      return vs ? (base + '|V:' + vs) : base;
    } catch (e) { return ''; }
  }
  function localContentSig() {
    try {
      var vs = visionSyncSig();
      if (cfg.scope === 'data') { return localDataSig(); }
      if (AR.Store && AR.Store.fullSig) {
        var fs = AR.Store.fullSig();
        return vs ? (fs + '|V:' + vs) : fs;
      }
      if (AR.Store && AR.Store.exportPayload) {
        var p = AR.Store.exportPayload();
        if (p && typeof p === 'object') {
          delete p.device;
          delete p.exportedAt;
          delete p.appVersion;
        }
        var raw = JSON.stringify(p || {});
        return vs ? (raw + '|V:' + vs) : raw;
      }
    } catch (e) { }
    return '';
  }
  function dataChangedSinceLastSync() {
    if (!run.dataSig) { return true; }          // 还没有基准：宁可同步一次
    return localDataSig() !== run.dataSig;
  }
  function hasLocalChange() {
    if (run.dirty) { return true; }
    if (!run.contentSig) { return true; }
    return localContentSig() !== run.contentSig;
  }

  function setConfig(next) {
    next = next || {};
    if (next.baseUrl !== undefined) { cfg.baseUrl = String(next.baseUrl || '').trim().replace(/\/+$/, ''); }
    if (next.token !== undefined) { cfg.token = String(next.token || '').trim(); }
    if (next.autoMode !== undefined) { cfg.autoMode = next.autoMode; }
    if (next.autoMin !== undefined) { cfg.autoMin = Number(next.autoMin) || 0; }
    if (next.rememberPass !== undefined) {
      cfg.rememberPass = next.rememberPass !== false;
      if (!cfg.rememberPass) {
        try { localStorage.removeItem(PASS_KEY); } catch (eRp) { }
      }
    }
    if (next.silent !== undefined) { cfg.silent = next.silent === true; }
    if (next.scope !== undefined) { cfg.scope = next.scope === 'data' ? 'data' : 'all'; }
    if (next.syncConfigEnabled !== undefined) { cfg.syncConfigEnabled = next.syncConfigEnabled !== false; }
    if (next.syncWhisperEnabled !== undefined) { cfg.syncWhisperEnabled = next.syncWhisperEnabled !== false; }
    if (next.syncWhisperMedia !== undefined) { cfg.syncWhisperMedia = next.syncWhisperMedia !== false; }
    if (next.syncPocketEnabled !== undefined) { cfg.syncPocketEnabled = next.syncPocketEnabled !== false; }
    if (next.passphrase !== undefined) { setPass(String(next.passphrase || '')); keyCache = null; blobKeyCache = null; state.salt = ''; }
    writeJSON(CFG_KEY, cfg);
    syncInterval();
    emit('config', config());
    return config();
  }

  function clearConfig(keepPass) {
    cfg = {
      baseUrl: '', token: '', autoMode: 'open', autoMin: 0, rememberPass: cfg.rememberPass,
      silent: cfg.silent === true, scope: cfg.scope === 'data' ? 'data' : 'all',
      syncConfigEnabled: cfg.syncConfigEnabled !== false,
      syncWhisperEnabled: cfg.syncWhisperEnabled !== false,
      syncWhisperMedia: cfg.syncWhisperMedia !== false,
      syncPocketEnabled: cfg.syncPocketEnabled !== false
    };
    writeJSON(CFG_KEY, cfg);
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    run = { lastRev: 0, lastSyncAt: 0, lastConflicts: 0, dirty: false };
    writeJSON(RUN_KEY, run);
    state.salt = '';
    if (!keepPass) { setPass(''); }
    keyCache = null;
    blobKeyCache = null;
    syncInterval();
    emit('config', config());
  }

  /** 取（或派生并缓存）密钥。salt 由云端信封决定 → 换设备也能对上。 */
  function ensureKey(envelope) {
    var pass = getPass();
    if (!pass) {
      var e0 = new Error('还没设置加密口令');
      e0.code = 'NO_PASSPHRASE';
      return Promise.reject(e0);
    }
    var salt = (envelope && envelope.salt) || (state.salt || '');
    var iter = (envelope && envelope.iter) || ITER;
    if (!salt) {
      // 云端还没有任何数据：这次是本机第一次上传，自己造一个 salt
      salt = bytesToB64(randBytes(16));
    }
    state.salt = salt;
    if (keyCache && keyCache.pass === pass && keyCache.salt === salt && keyCache.iter === iter) {
      return Promise.resolve(keyCache.key);
    }
    return deriveKey(pass, b64ToBytes(salt), iter).then(function (key) {
      keyCache = { pass: pass, salt: salt, iter: iter, key: key };
      return key;
    });
  }

  /* ─────────────── HTTP ─────────────── */

  function apiCall(method, path, body, ifMatch, optsOrTimeout) {
    var url = cfg.baseUrl + path;
    var headers = { 'Authorization': 'Bearer ' + cfg.token };
    var opts = (typeof optsOrTimeout === 'object' && optsOrTimeout) ? optsOrTimeout : { timeoutMs: optsOrTimeout };
    var payload;
    if (body !== undefined && body !== null) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    if (ifMatch !== undefined && ifMatch !== null) { headers['If-Match'] = String(ifMatch); }
    if (opts.ifNoneMatch !== undefined && opts.ifNoneMatch !== null) {
      headers['If-None-Match'] = String(opts.ifNoneMatch);
    }
    var ms = (opts.timeoutMs && opts.timeoutMs > 0) ? opts.timeoutMs : NET_TIMEOUT;
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, ms) : null;
    var fetchOpts = { method: method, headers: headers, body: payload, signal: ctl ? ctl.signal : undefined };
    if (opts.keepalive === true && (!payload || utf8Len(payload) < KEEPALIVE_MAX_BYTES)) {
      fetchOpts.keepalive = true;
    }
    return fetch(url, fetchOpts)
      .then(function (res) {
        if (timer) { clearTimeout(timer); }
        if (res.status === 304) {
          return { status: 304, json: null, text: '' };
        }
        return res.text().then(function (txt) {
          var json = null;
          try { json = txt ? JSON.parse(txt) : null; } catch (e) { json = null; }
          return { status: res.status, json: json, text: txt };
        });
      })
      .catch(function (err) {
        if (timer) { clearTimeout(timer); }
        var isTimeout = !!(err && err.name === 'AbortError');
        var e = new Error(isTimeout ? '请求超时，请检查网络' : ('网络不通（' + (err && err.message ? err.message : '未知') + '）'));
        e.code = isTimeout ? 'TIMEOUT' : 'NETWORK';
        throw e;
      });
  }

  function classify(res) {
    if (res.status === 401) {
      var e1 = new Error('令牌不对或已失效（401）');
      e1.code = 'UNAUTHORIZED';
      return e1;
    }
    if (res.status === 413) {
      var e2 = new Error('数据太大，服务器拒收（413）');
      e2.code = 'TOO_LARGE';
      return e2;
    }
    if (res.status === 409) {
      var e4 = new Error('云端版本冲突（409），请稍后重试');
      e4.code = 'CONFLICT';
      return e4;
    }
    if (res.status === 428) {
      var e5 = new Error('请求缺少版本校验头（428）');
      e5.code = 'PRECONDITION';
      return e5;
    }
    if (res.status === 400) {
      var e6 = new Error('请求格式错误（400' + (res.json && res.json.error ? '：' + res.json.error : '') + '）');
      e6.code = 'BAD_REQUEST';
      return e6;
    }
    var e3 = new Error('服务器返回 ' + res.status + (res.json && res.json.error ? '（' + res.json.error + '）' : ''));
    e3.code = 'SERVER';
    return e3;
  }

  /* ─────────────── 同步主体 ─────────────── */

  function begin(kind, onProgress, opts) {
    var reqOv = !!(opts && opts.overwriteSettings);
    var reqAuto = !!(opts && opts.auto);
    if (busy) {
      if (reqAuto || (busyMeta && busyMeta.kind === kind && busyMeta.overwriteSettings === reqOv)) {
        return busy;
      }
      var eBusy = new Error('另一项同步正在进行中，请稍候重试');
      eBusy.code = 'BUSY';
      return Promise.reject(eBusy);
    }
    if (typeof onProgress === 'function') { progressCb = onProgress; }
    busyMeta = { kind: kind, overwriteSettings: reqOv, auto: reqAuto };
    var chain = doSync(kind, opts);
    busy = chain.then(function (v) { busy = null; busyMeta = null; progressCb = null; return v; },
      function (e) { reportProgress(0, ''); busy = null; busyMeta = null; progressCb = null; throw e; });
    return busy;
  }

  function cacheCloudSettings(remoteState) {
    if (!remoteState || typeof remoteState !== 'object') { return; }
    run.cloudSettings = remoteState.settings ? cloneJSON(remoteState.settings) : {};
    run.cloudSettingsMeta = remoteState.settingsMeta ? cloneJSON(remoteState.settingsMeta) : {};
    run.cloudVisionCfg = remoteState._visionCfg ? cloneJSON(remoteState._visionCfg) : null;
  }

  /**
   * 核心同步。
   * kind: 'up' 双向合并（默认）｜'pull' 只拉取合并｜'force' 用本机覆盖云端
   */
  function doSync(kind, opts) {
    opts = opts || {};
    if (!cfg.baseUrl || !cfg.token) {
      var e0 = new Error('还没填写服务地址或令牌');
      e0.code = 'NOT_CONFIGURED';
      return Promise.reject(e0);
    }
    var genAtStart = saveGen;
    var curRev = Number(run.lastRev) || 0;
    var scopeChanged = !!run.lastPullScope && run.lastPullScope !== cfg.scope;
    var vPull = visionNeedsPull();
    var hasVisionMod = !!(AR.Vision && AR.Vision.exportForSync);
    var visionSafeForOptPush = !hasVisionMod || (!vPull && (
      !!AR.Vision.exportForSync()
      || !!(AR.Vision.shouldClearCloud && AR.Vision.shouldClearCloud())
      || run.cloudVisionCfg !== undefined
    ));
    emit('start', { kind: kind, auto: !!opts.auto });

    /* 路径 1：本地有改动且已知云端 rev > 0 → 乐观直推（1 RTT，省掉前置 GET + 解密；撞 409 再合并重推） */
    if (kind === 'up' && curRev > 0 && !scopeChanged && hasLocalChange() && visionSafeForOptPush && (cfg.scope !== 'data' || run.cloudSettings !== undefined)) {
      reportProgress(35, '快速上传…');
      return pushOnce(curRev, run.cloudSettings || null, {
        auto: !!opts.auto,
        keepalive: !!opts.keepalive,
        genAtStart: genAtStart,
        initialConflicts: 0,
        cloudSettingsMeta: run.cloudSettingsMeta || null
      });
    }

    reportProgress(15, '拉取云端…');
    var getOpts = null;
    if (kind === 'up' && !hasLocalChange() && curRev > 0 && !scopeChanged && !vPull) {
      getOpts = { ifNoneMatch: curRev };
    } else if (kind === 'pull' && opts.auto && curRev > 0 && !scopeChanged && !vPull) {
      getOpts = { ifNoneMatch: curRev };
    }

    return apiCall('GET', '/state', undefined, undefined, getOpts).then(function (res) {
      if (res.status === 304) {
        var r304 = { rev: curRev, pulled: false, pushed: false, unchanged: true, conflicts: 0, auto: !!opts.auto };
        finish(r304);
        return { rev: curRev, unchanged: true };
      }
      if (res.status !== 200) { throw classify(res); }
      var remote = res.json || {};
      var rev = Number(remote.rev) || 0;

      if (kind === 'up' && !hasLocalChange() && curRev > 0 && !scopeChanged && !vPull && rev === curRev) {
        var rSame = { rev: rev, pulled: false, pushed: false, unchanged: true, conflicts: 0, auto: !!opts.auto };
        finish(rSame);
        return { rev: rev, unchanged: true };
      }

      if (kind === 'pullOverwrite') {
        if (!remote.envelope) {
          var eEmpty = new Error('云端还没有已保存的配置');
          eEmpty.code = 'EMPTY_REMOTE';
          throw eEmpty;
        }
        reportProgress(45, '解密并准备覆盖…');
        var ovEnv = parseEnv(remote.envelope);
        var ovSettings = !!opts.overwriteSettings;
        return ensureKey(ovEnv).then(function (okKey) {
          return decryptEnvelope(okKey, ovEnv).then(function (remoteState) {
            cacheCloudSettings(remoteState);
            var recP = (AR.History && AR.History.recordCheckpoint)
              ? AR.History.recordCheckpoint('云端覆盖前自动备份')
              : Promise.resolve();
            return recP.then(function () {
              var svOv = stripVision(remoteState);
              applying = true;
              try {
                AR.Store.replaceFromRemote(svOv.clean, { overwriteSettings: ovSettings });
              } finally {
                applying = false;
              }
              applyVisionFromSync(svOv.visionCfg);
              refreshAfterApply();
              finish({
                rev: rev, pulled: true, pushed: false, overwritten: true,
                overwriteSettings: ovSettings, conflicts: 0, auto: false, genAtStart: saveGen
              });
              return { rev: rev, pulled: true, pushed: false, overwritten: true };
            });
          });
        });
      }

      if (kind === 'force') {
        /**
         * v0.5.2：仅数据范围下「用本机覆盖云端」也不该动设置 ——
         * 先把云端那份设置读出来，推的时候原样放回去。
         */
        if (cfg.scope === 'data' && remote.envelope) {
          var fEnv = parseEnv(remote.envelope);
          return ensureKey(fEnv).then(function (fk) {
            return decryptEnvelope(fk, fEnv).then(function (rs) {
              cacheCloudSettings(rs);
              return pushOnce(rev, (rs && rs.settings) || null, {
                auto: !!opts.auto,
                genAtStart: genAtStart,
                initialConflicts: 0,
                cloudSettingsMeta: (rs && rs.settingsMeta) || null
              });
            });
          });
        }
        return pushOnce(rev, null, { auto: !!opts.auto, genAtStart: genAtStart, initialConflicts: 0 });
      }
      if (!remote.envelope) {
        // 云端是空的：直接把本机推上去
        return pushOnce(rev, null, { auto: !!opts.auto, genAtStart: genAtStart, initialConflicts: 0 });
      }
      reportProgress(45, '解密合并…');
      var remoteEnv = parseEnv(remote.envelope);
      return ensureKey(remoteEnv)
        .then(function (key) { return decryptEnvelope(key, remoteEnv).then(function (remoteState) {
          cacheCloudSettings(remoteState);
          var localWasClean = !hasLocalChange();
          var recManual = (!opts.auto && kind === 'pull' && AR.History && AR.History.recordCheckpoint)
            ? AR.History.recordCheckpoint('云端拉取前自动备份')
            : Promise.resolve();
          return recManual.then(function () { return applyRemote(remoteState, rev); }).then(function (r) {
            if (kind === 'pull') {
              finish({ rev: rev, pulled: true, pushed: false, conflicts: r.conflicts, added: r.added, updated: r.updated, auto: !!opts.auto, genAtStart: genAtStart });
              return { rev: rev, pulled: true, pushed: false };
            }
            /* 云端有新版但本机本来没有未上传改动、且合并零冲突 → 仅合入本机，不再多余 PUT 刷版本号 */
            if (localWasClean && !scopeChanged && r.conflicts === 0 && saveGen === genAtStart) {
              finish({ rev: rev, pulled: true, pushed: false, conflicts: 0, added: r.added, updated: r.updated, auto: !!opts.auto, genAtStart: genAtStart });
              return { rev: rev, pulled: true, pushed: false };
            }
            /* v0.5.2：仅数据范围 → 推的时候把云端那份设置原样带上，别把它抹掉 */
            return pushOnce(rev, (remoteState && remoteState.settings) || null, {
              auto: !!opts.auto,
              genAtStart: genAtStart,
              initialConflicts: r.conflicts,
              cloudSettingsMeta: (remoteState && remoteState.settingsMeta) || null
            });
          });
        }); });
    });
  }

  /** 把远端状态合进本机（不推送） */
  function applyRemote(remoteState, rev) {
    /* v0.5.1「仅数据」范围：不把对方的个性化设置合进来 */
    var sv = stripVision(remoteState);
    var opts = {
      mergeSettings: cfg.scope !== 'data',
      lastSyncAt: Number(run.lastSyncAt) || 0
    };
    var plan = AR.Store.planMerge(sv.clean, opts);
    applying = true;
    try { AR.Store.applyMerge(sv.clean, opts); } finally { applying = false; }
    applyVisionFromSync(sv.visionCfg);
    refreshAfterApply();
    return Promise.resolve({
      conflicts: (plan.conflicts || []).length,
      added: (plan.additions || []).length,
      updated: (plan.updates || []).length,
      rev: rev
    });
  }

  /** 推一次；409 说明别人先推了 → 用响应里的最新密文合并后重推 */
  function pushOnce(ifMatchRev, remoteSettings, opts) {
    opts = opts || {};
    var attempt = 0;
    var keepSettings = remoteSettings || null;
    var keepSettingsMeta = opts.cloudSettingsMeta || null;
    var totalConflicts = Number(opts.initialConflicts) || 0;
    var genAtPush = opts.genAtStart !== undefined ? opts.genAtStart : saveGen;
    function step(matchRev) {
      attempt++;
      reportProgress(75, '加密上传…');
      return ensureKey(null).then(function (key) {
        genAtPush = saveGen;
        var payload = AR.Store.exportPayload();
        delete payload.device;          // 设备名是本机属性，不该互相覆盖（合并时本来也会忽略）
        delete payload.exportedAt;
        /* v0.5.1「仅数据」范围：设置不上传（每台设备各自保留） */
        var nextCloudSettings = null;
        var nextCloudSettingsMeta = null;
        var nextCloudVisionCfg = run.cloudVisionCfg;
        var hasNextCloudVisionCfg = false;
        if (cfg.scope === 'data') {
          /**
           * v0.5.2：本机设置永远不上传；但也不能顺手把**云端原有的那份**抹掉 ——
           * 以前这里直接 delete，云端信封从此没有 settings，
           * 重装 / 换设备就再也拿不回上次「全部」模式推上去的设置。
           * 云端没有过设置时写空对象（合并端看到空对象什么也不会改）。
           */
          payload.settings = keepSettings ? cloneJSON(keepSettings) : {};
          payload.settingsMeta = keepSettingsMeta ? cloneJSON(keepSettingsMeta) : {};
          nextCloudSettings = payload.settings;
          nextCloudSettingsMeta = payload.settingsMeta;
        } else {
          nextCloudSettings = cloneJSON(payload.settings || {});
          nextCloudSettingsMeta = cloneJSON(payload.settingsMeta || {});
        }
        var clearCloudVision = false;
        if (AR.Vision && AR.Vision.exportForSync) {
          var vEx = AR.Vision.exportForSync();
          if (vEx) {
            payload._visionCfg = vEx;
            nextCloudVisionCfg = cloneJSON(vEx);
            hasNextCloudVisionCfg = true;
          } else if (AR.Vision.shouldClearCloud && AR.Vision.shouldClearCloud()) {
            clearCloudVision = true;
          } else if (run.cloudVisionCfg) {
            payload._visionCfg = cloneJSON(run.cloudVisionCfg);
          }
        } else if (run.cloudVisionCfg) {
          payload._visionCfg = cloneJSON(run.cloudVisionCfg);
        }
        return encryptState(key, payload, matchRev + 1).then(function (env) {
          var envelope = JSON.stringify(env);
          var envBytes = utf8Len(envelope);
          if (envBytes > MAX_ENVELOPE) {
            var e = new Error('数据太大（' + Math.round(envBytes / 1024) + ' KB），超过上限');
            e.code = 'TOO_LARGE';
            throw e;
          }
          return apiCall('PUT', '/state', { envelope: envelope }, matchRev, { keepalive: !!opts.keepalive }).then(function (res) {
            if (res.status === 200) {
              if (clearCloudVision) {
                run.cloudVisionCfg = null;
                if (AR.Vision && AR.Vision.clearCloudPendingFlag) {
                  try { AR.Vision.clearCloudPendingFlag(); } catch (eCl) { }
                }
              } else if (hasNextCloudVisionCfg) {
                run.cloudVisionCfg = nextCloudVisionCfg;
              }
              run.cloudSettings = nextCloudSettings ? cloneJSON(nextCloudSettings) : {};
              run.cloudSettingsMeta = nextCloudSettingsMeta ? cloneJSON(nextCloudSettingsMeta) : {};
              return { rev: Number((res.json || {}).rev) || (matchRev + 1), bytes: envBytes };
            }
            if (res.status === 409 && attempt < PUSH_RETRIES) {
              var cur = res.json || {};
              var serverRev = Number(cur.rev) || 0;
              if (!cur.envelope) { return step(serverRev); }
              var curEnv = parseEnv(cur.envelope);
              return ensureKey(curEnv)
                .then(function (k2) { return decryptEnvelope(k2, curEnv); })
                .then(function (remoteState) {
                  cacheCloudSettings(remoteState);
                  if (cfg.scope === 'data' && remoteState && remoteState.settings) {
                    keepSettings = remoteState.settings;   // 别人更新过设置：跟着保留最新的那份
                    keepSettingsMeta = remoteState.settingsMeta || null;
                  }
                  return applyRemote(remoteState, serverRev).then(function (r) {
                    run.lastRev = serverRev;
                    writeJSON(RUN_KEY, run);
                    totalConflicts += (r.conflicts || 0);
                    emit('conflict-retry', { attempt: attempt, rev: serverRev, conflicts: r.conflicts });
                    return step(serverRev);
                  });
                });
            }
            throw classify(res);
          });
        });
      });
    }
    return step(ifMatchRev).then(function (r) {
      finish({ rev: r.rev, bytes: r.bytes, pushed: true, pulled: true, conflicts: totalConflicts, auto: !!opts.auto, genAtStart: genAtPush });
      return r;
    });
  }

  function finish(info) {
    run.lastRev = info.rev || 0;
    run.lastSyncAt = nowMs();
    run.lastPullScope = info.overwritten
      ? (info.overwriteSettings ? 'all' : cfg.scope)
      : (cfg.scope === 'data' ? 'data' : 'all');
    if (info.pushed) {
      run.dirty = (info.genAtStart !== undefined && saveGen !== info.genAtStart);
    } else if (info.overwritten) {
      run.dirty = false;
    } else if (info.genAtStart !== undefined && saveGen !== info.genAtStart) {
      run.dirty = true;
    }
    run.lastConflicts = info.conflicts || 0;
    if (info.bytes) { run.lastBytes = info.bytes; }
    if (!run.dirty) {
      run.dataSig = localDataSig();     // v0.5.2：记下「已对齐的数据指纹」
      run.contentSig = localContentSig();
    }
    writeJSON(RUN_KEY, run);
    if (run.dirty) { scheduleDebouncedPush(); }
    reportProgress(100, info.unchanged ? '已是最新' : '同步完成');
    emit('done', info);
    try {
      if (AR.UI && AR.UI.toast && cfg.silent !== true) {
        if (info.unchanged) {
          if (!info.auto) {
            AR.UI.toast('已是最新 · 云端 rev ' + (info.rev || 0));
          }
        } else {
          var msg = info.overwritten
            ? ('已用云端配置覆盖本机 · rev ' + (info.rev || 0))
            : ((info.pushed === false)
              ? ('已合并云端内容 · rev ' + (info.rev || 0))
              : ('已同步 · 云端 rev ' + (info.rev || 0)));
          if (info.conflicts) { msg += ' · 冲突 ' + info.conflicts + ' 条（已存本机副本）'; }
          AR.UI.toast(msg);
        }
      }
    } catch (e) { }
  }

  /* ─────────────── 对外动作 ─────────────── */

  function syncNow(onProgress) { return begin('up', onProgress, { auto: false }); }
  function pullOnly(onProgress) { return begin('pull', onProgress, { auto: false }); }
  function pullOverwrite(opts) {
    opts = opts || {};
    return begin('pullOverwrite', opts.onProgress || null, { auto: false, overwriteSettings: !!opts.overwriteSettings });
  }
  function overwriteCloud(onProgress) { return begin('force', onProgress, { auto: false }); }

  function status() {
    return {
      configured: isConfigured(),
      syncConfigEnabled: cfg.syncConfigEnabled !== false,
      syncWhisperEnabled: cfg.syncWhisperEnabled !== false,
      syncWhisperMedia: cfg.syncWhisperMedia !== false,
      syncPocketEnabled: cfg.syncPocketEnabled !== false,
      baseUrl: cfg.baseUrl || '', autoMode: cfg.autoMode || 'open', autoMin: cfg.autoMin || 0,
      rememberPass: cfg.rememberPass !== false,
      lastRev: Number(run.lastRev) || 0, lastSyncAt: Number(run.lastSyncAt) || 0,
      lastConflicts: Number(run.lastConflicts) || 0,
      lastBytes: Number(run.lastBytes) || 0,
      silent: cfg.silent === true,
      scope: cfg.scope === 'data' ? 'data' : 'all',
      dirty: !!run.dirty, busy: !!busy
    };
  }

  function scheduleDebouncedPush() {
    if (!isConfigSyncEnabled()) { return; }
    var mode = cfg.autoMode || 'open';
    if (mode === 'off') { return; }
    if (debounceTimer) { clearTimeout(debounceTimer); }
    debounceTimer = setTimeout(function () {
      debounceTimer = null;
      begin('up', null, { auto: true }).catch(function () { /* 静默：本地已保存，下次再说 */ });
    }, debounceOverride || (mode === 'every' ? DEBOUNCE_FAST_MS : DEBOUNCE_MS));
  }

  /** 本地存过盘 → 标记待推送，起一个去抖计时器 */
  function onLocalSave() {
    if (applying) { return; }          // 合并远端内容引起的保存，不算本地改动
    saveGen++;
    if (!isConfigured() || cfg.syncConfigEnabled === false) { return; }
    var mode = cfg.autoMode || 'open';
    if (mode === 'off') { return; }
    /**
     * v0.5.2：范围=仅数据时，设置改动不该触发同步。
     * 以前这里无条件排程，于是「改个主题 / 提醒开关」也会发一次 GET+PUT、
     * 云端 rev 跟着涨、还弹一句「已同步」——用户看到的就是「仅数据还是同步了设置」。
     * 数据指纹一变（加课 / 打勾 / 日程 / 任务）照常同步。
     */
    if (cfg.scope === 'data' && !dataChangedSinceLastSync()) {
      if (run.dirty && !visionClearPending()) { run.dirty = false; writeJSON(RUN_KEY, run); }
      return;
    }
    var curContentSig = localContentSig();
    if (cfg.scope !== 'data' && run.contentSig && curContentSig && curContentSig === run.contentSig && !visionClearPending() && !visionNeedsPull()) {
      return;
    }
    run.dirty = true;
    writeJSON(RUN_KEY, run);
    scheduleDebouncedPush();
  }

  /** 识图接口配置改动（勾选了随云同步加密同步或主动关闭同步时触发；不受「仅数据」限制） */
  function onVisionChange() {
    saveGen++;
    if (!isConfigured() || cfg.syncConfigEnabled === false) { return; }
    var vPull = visionNeedsPull();
    var mode = cfg.autoMode || 'open';
    if (!vPull) {
      run.dirty = true;
      writeJSON(RUN_KEY, run);
    }
    if (mode === 'off') { return; }
    scheduleDebouncedPush();
  }

  /** 打开 App / 回到前台：按频率决定要不要拉一次 */
  function maybeAuto() {
    if (!isConfigured() || cfg.syncConfigEnabled === false) { return Promise.resolve(null); }
    var mode = cfg.autoMode || 'open';
    if (mode === 'off') { return Promise.resolve(null); }
    var freqMs = mode === 'min' ? Math.max(1, Number(cfg.autoMin) || 5) * 60000 : OPEN_GAP_MS;
    var since = nowMs() - (Number(run.lastSyncAt) || 0);
    if (since < freqMs) { return Promise.resolve(null); }
    return begin('up', null, { auto: true }).catch(function (err) {
      emit('error', { message: err && err.message, code: err && err.code });
      return null;
    });
  }

  function flushPending(keepalive) {
    if (!isConfigSyncEnabled()) { return Promise.resolve(null); }
    var mode = cfg.autoMode || 'open';
    if (mode === 'off') { return Promise.resolve(null); }
    if (!debounceTimer && !run.dirty) { return Promise.resolve(null); }
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    return begin('up', null, { auto: true, keepalive: !!keepalive }).catch(function () { return null; });
  }

  function syncInterval() {
    if (intervalTimer) { clearInterval(intervalTimer); intervalTimer = null; }
    if (!isConfigSyncEnabled() || cfg.autoMode !== 'min') { return; }
    var ms = Math.max(1, Number(cfg.autoMin) || 5) * 60000;
    intervalTimer = setInterval(function () {
      if (typeof document !== 'undefined' && document.hidden) { return; }
      maybeAuto();
    }, ms);
    if (intervalTimer && typeof intervalTimer.unref === 'function') {
      intervalTimer.unref();
    }
  }

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { flushPending(true); }
    });
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('pagehide', function () { flushPending(true); });
    window.addEventListener('online', function () {
      if (run.dirty) { flushPending(false); }
      else { maybeAuto(); }
    });
  }
  syncInterval();

  /** 历史版本（回滚用） */
  function listHistory(limit) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    return apiCall('GET', '/history?limit=' + (limit || 5)).then(function (res) {
      if (res.status !== 200) { throw classify(res); }
      return (res.json && res.json.items) || [];
    });
  }

  /** 拉某个历史版本并合进本机（不推送）。合并前要求调用方先备份本机。 */
  function restoreRev(rev) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    return apiCall('GET', '/state/rev/' + encodeURIComponent(rev)).then(function (res) {
      if (res.status !== 200) { throw classify(res); }
      var env = res.json && res.json.envelope;
      if (!env) { throw new Error('这个版本没有内容'); }
      var parsed = parseEnv(env);
      return ensureKey(parsed).then(function (key) {
        return decryptEnvelope(key, parsed).then(function (remoteState) {
          /* v0.5.2：回滚也要遵守同步范围 —— 仅数据模式下别把旧设置合进来 */
          var svRev = stripVision(remoteState);
          var opts = { preferIncoming: true, mergeSettings: cfg.scope !== 'data' };
          var plan = AR.Store.planMerge(svRev.clean, opts);
          applying = true;
          try { AR.Store.applyMerge(svRev.clean, opts); } finally { applying = false; }
          applyVisionFromSync(svRev.visionCfg);
          refreshAfterApply();
          run.dirty = true;
          writeJSON(RUN_KEY, run);
          if (isConfigSyncEnabled() && (cfg.autoMode || 'open') !== 'off') {
            scheduleDebouncedPush();
          }
          return {
            rev: Number(rev), conflicts: (plan.conflicts || []).length,
            added: (plan.additions || []).length, updated: (plan.updates || []).length
          };
        });
      });
    });
  }

  /** 连通性自检：/health 不需要令牌 */
  function ping(baseUrl) {
    var url = String(baseUrl || cfg.baseUrl || '').replace(/\/+$/, '');
    if (!url) { return Promise.reject(new Error('没填服务地址')); }
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, NET_TIMEOUT) : null;
    return fetch(url + '/health', { signal: ctl ? ctl.signal : undefined })
      .then(function (r) { if (timer) { clearTimeout(timer); } return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) { throw new Error('服务端没准备好' + (j && j.db === false ? '（数据库未绑定）' : '')); }
        return j;
      })
      .catch(function (err) {
        if (timer) { clearTimeout(timer); }
        throw new Error('连不上：' + (err && err.message ? err.message : '未知'));
      });
  }

  /* ── 命名空间密文（v0.5.4：Whisper 日记） ────────────────────
     独立 salt、独立派生、AAD 绑定 ns+rev；服务端只存密文。
     与配置同步共用服务地址/令牌/口令，但钥匙是另一把。 */
  var BLOB_AAD_PREFIX = 'ARS1W|';
  var BLOB_SALT_KEY = 'allegro.sync.blobsalt.v1';
  function blobSalt() {
    try {
      var v = localStorage.getItem(BLOB_SALT_KEY);
      if (!v) { v = bytesToB64(randBytes(16)); localStorage.setItem(BLOB_SALT_KEY, v); }
      return v;
    } catch (e) { return bytesToB64(randBytes(16)); }
  }

  function blobAad(ns, rev) { return enc(BLOB_AAD_PREFIX + ns + '|' + rev); }

  function blobDeriveKey(ns, saltB64) {
    var pass = getPass();
    if (!pass) { return Promise.reject(new Error('还没设置同步口令')); }
    if (blobKeyCache && blobKeyCache.ns === ns && blobKeyCache.pass === pass && blobKeyCache.salt === saltB64 && blobKeyCache.iter === ITER) {
      return Promise.resolve(blobKeyCache.key);
    }
    return deriveKey(pass, b64ToBytes(saltB64), ITER).then(function (key) {
      blobKeyCache = { ns: ns, pass: pass, salt: saltB64, iter: ITER, key: key };
      return key;
    });
  }

  function blobEncrypt(ns, rev, obj, saltB64) {
    return blobDeriveKey(ns, saltB64).then(function (key) {
      var iv = randBytes(12);
      return subtle().encrypt({ name: 'AES-GCM', iv: iv, additionalData: blobAad(ns, rev) }, key, enc(JSON.stringify(obj)))
        .then(function (ctBuf) {
          return {
            v: 1,
            ns: ns,
            salt: saltB64,
            iv: bytesToB64(iv),
            ct: bytesToB64(new Uint8Array(ctBuf)),
            rev: rev
          };
        });
    });
  }

  function blobDecrypt(ns, env) {
    if (!env || typeof env !== 'object' || !env.salt || !env.iv || !env.ct) {
      var bad = new Error('云端的加密信封损坏');
      bad.code = 'BAD_ENVELOPE';
      return Promise.reject(bad);
    }
    return blobDeriveKey(ns, env.salt).then(function (key) {
      return subtle().decrypt({ name: 'AES-GCM', iv: b64ToBytes(env.iv), additionalData: blobAad(ns, env.rev) }, key, b64ToBytes(env.ct))
        .then(function (buf) { return JSON.parse(dec(buf)); })
        .catch(function () {
          var e = new Error('口令不对，或云端数据不是用这个口令加密的');
          e.code = 'BAD_PASSPHRASE';
          throw e;
        });
    });
  }

  /** 读命名空间密文：{ rev, data } / null（云端还没有） / { unchanged:true, rev }（304） */
  function blobPull(ns, opts) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    var reqOpts = (opts && opts.ifNoneMatch !== undefined && opts.ifNoneMatch !== null)
      ? { ifNoneMatch: opts.ifNoneMatch }
      : undefined;
    return apiCall('GET', '/blob/' + encodeURIComponent(ns), undefined, undefined, reqOpts).then(function (res) {
      if (res.status === 304) {
        return { unchanged: true, rev: Number(opts && opts.ifNoneMatch) || 0, data: null };
      }
      if (res.status === 404) { return null; }
      if (res.status !== 200) { throw classify(res); }
      var env = res.json && res.json.envelope;
      if (!env) { return { rev: Number(res.json && res.json.rev) || 0, data: null }; }
      var parsed = parseEnv(env);
      return blobDecrypt(ns, parsed).then(function (data) {
        var outerRev = Number(res.json && res.json.rev);
        return { rev: (isFinite(outerRev) && outerRev >= 0) ? outerRev : (Number(parsed.rev) || 0), data: data };
      });
    });
  }

  function blobHistory(ns, limit) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    return apiCall('GET', '/blob/' + encodeURIComponent(ns) + '/history?limit=' + (limit || 5)).then(function (res) {
      if (res.status !== 200) { throw classify(res); }
      return (res.json && res.json.items) || [];
    });
  }

  function blobPullRev(ns, rev) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    return apiCall('GET', '/blob/' + encodeURIComponent(ns) + '/rev/' + encodeURIComponent(rev)).then(function (res) {
      if (res.status !== 200) { throw classify(res); }
      var env = res.json && res.json.envelope;
      if (!env) { throw new Error('这个版本没有内容'); }
      var parsed = parseEnv(env);
      return blobDecrypt(ns, parsed).then(function (data) {
        return { rev: Number(res.json && res.json.rev) || Number(rev), data: data };
      });
    });
  }

  /** 推命名空间密文；409 时把最新版本一起抛出去，调用方合并后重推 */
  function blobPush(ns, data, ifMatchRev) {
    /* 首次推送 ifMatchRev=0：服务端在 rev 0 上把空行补出来再 CAS（schema 里也有同样的种子行） */
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    var rev = Math.max(0, Number(ifMatchRev) || 0);
    var next = rev + 1;
    var salt = blobSalt();
    return blobEncrypt(ns, next, data, salt).then(function (env) {
      /* 第 4 个参数是「版本号」，apiCall 自己拼 If-Match；
         以前这里传了 {'If-Match': …} 对象，被 String() 成 "[object Object]"，
         服务端解析成 NaN → 400 bad If-Match，日记同步就从来没成功过一次。 */
      return apiCall('PUT', '/blob/' + encodeURIComponent(ns), { envelope: JSON.stringify(env) }, rev);
    }).then(function (res) {
      if (res.status === 200) { return { rev: Number((res.json || {}).rev) || next }; }
      if (res.status === 409) {
        var err = new Error('conflict');
        err.code = 'CONFLICT';
        err.remote = res.json || {};
        throw err;
      }
      throw classify(res);
    });
  }

  /* ── Whisper 图片附件增量同步（/blob/whisper/media） ── */
  var MEDIA_AAD_PREFIX = 'ARS1WM|';
  var MEDIA_MAX_ENVELOPE = 960 * 1024;
  function mediaAad(id) { return enc(MEDIA_AAD_PREFIX + String(id || '')); }

  function blobMediaList() {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    return apiCall('GET', '/blob/whisper/media').then(function (res) {
      if (res.status === 404) {
        var eList404 = new Error('云端同步后端未升级，暂不支持图片同步');
        eList404.code = 'UNSUPPORTED_MEDIA';
        throw eList404;
      }
      if (res.status !== 200) { throw classify(res); }
      var j = res.json || {};
      return { ids: Array.isArray(j.ids) ? j.ids : [], items: Array.isArray(j.items) ? j.items : [] };
    });
  }

  function blobMediaPull(id) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    return apiCall('GET', '/blob/whisper/media/' + encodeURIComponent(id), null, null, MEDIA_NET_TIMEOUT).then(function (res) {
      if (res.status === 404) {
        if (res.json && res.json.error === 'media not found') { return null; }
        var ePull404 = new Error('云端同步后端未升级，暂不支持图片同步');
        ePull404.code = 'UNSUPPORTED_MEDIA';
        throw ePull404;
      }
      if (res.status !== 200) { throw classify(res); }
      var env = res.json && res.json.envelope;
      if (!env) { return null; }
      var parsed = parseEnv(env);
      if (!parsed || !parsed.salt || !parsed.iv || !parsed.ct) {
        var bad = new Error('云端的图片信封损坏');
        bad.code = 'BAD_ENVELOPE';
        throw bad;
      }
      return blobDeriveKey('whisper-media', parsed.salt).then(function (key) {
        return subtle().decrypt({ name: 'AES-GCM', iv: b64ToBytes(parsed.iv), additionalData: mediaAad(id) }, key, b64ToBytes(parsed.ct))
          .then(function (buf) { return JSON.parse(dec(buf)); })
          .catch(function () {
            var e = new Error('口令不对，或云端图片不是用这个口令加密的');
            e.code = 'BAD_PASSPHRASE';
            throw e;
          });
      });
    });
  }

  function blobMediaPush(id, payloadObj) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    var salt = blobSalt();
    return blobDeriveKey('whisper-media', salt).then(function (key) {
      var iv = randBytes(12);
      return subtle().encrypt({ name: 'AES-GCM', iv: iv, additionalData: mediaAad(id) }, key, enc(JSON.stringify(payloadObj)))
        .then(function (ctBuf) {
          var env = {
            v: 1,
            ns: 'whisper-media',
            id: id,
            salt: salt,
            iv: bytesToB64(iv),
            ct: bytesToB64(new Uint8Array(ctBuf))
          };
          var envelope = JSON.stringify(env);
          if (utf8Len(envelope) > MEDIA_MAX_ENVELOPE) {
            var eToo = new Error('压缩后图片仍过大，无法上传');
            eToo.code = 'TOO_LARGE';
            throw eToo;
          }
          return apiCall('PUT', '/blob/whisper/media/' + encodeURIComponent(id), { envelope: envelope }, null, MEDIA_NET_TIMEOUT);
        });
    }).then(function (res) {
      if (res.status === 200) { return res.json || { id: id }; }
      throw classify(res);
    });
  }

  function blobMediaDelete(id) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    var path = (id === '*') ? '/blob/whisper/media' : ('/blob/whisper/media/' + encodeURIComponent(id));
    return apiCall('DELETE', path).then(function (res) {
      if (res.status === 200 || res.status === 404) { return res.json || { deleted: true }; }
      throw classify(res);
    });
  }

  /* ── Pocket 文件切片加解密与同步（/pocket/info, /pocket/chunks） ── */
  var POCKET_AAD_PREFIX = 'ARS1PK|';
  var POCKET_CHUNK_TIMEOUT = 45000;
  function pocketAad(id, idx) { return enc(POCKET_AAD_PREFIX + String(id || '') + '|' + String(Number(idx) || 0)); }

  function pocketInfo() {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    return apiCall('GET', '/pocket/info').then(function (res) {
      if (res.status === 404) {
        return { ok: false, r2: false, backend: 'd1', chunkBytes: 960 * 1024, maxFileBytes: 15 * 1024 * 1024 };
      }
      if (res.status !== 200) { throw classify(res); }
      return res.json || { ok: true, r2: false, backend: 'd1', chunkBytes: 960 * 1024, maxFileBytes: 15 * 1024 * 1024 };
    });
  }

  function pocketChunkEncrypt(fileId, idx, plainBytes) {
    var u8 = (plainBytes instanceof Uint8Array) ? plainBytes : new Uint8Array(plainBytes || 0);
    var salt = blobSalt();
    var cIdx = Math.max(0, Number(idx) || 0);
    return blobDeriveKey('pocket-chunk', salt).then(function (key) {
      var iv = randBytes(12);
      return subtle().encrypt(
        { name: 'AES-GCM', iv: iv, additionalData: pocketAad(fileId, cIdx) },
        key,
        u8
      ).then(function (ctBuf) {
        return {
          v: 1,
          ns: 'pocket-chunk',
          id: String(fileId || ''),
          idx: cIdx,
          salt: salt,
          iv: bytesToB64(iv),
          ct: bytesToB64(new Uint8Array(ctBuf))
        };
      });
    });
  }

  function pocketChunkDecrypt(fileId, idx, env) {
    var parsed = typeof env === 'string' ? parseEnv(env) : env;
    if (!parsed || parsed.v !== 1 || !parsed.salt || !parsed.iv || !parsed.ct) {
      var bad = new Error('云端文件分片已损坏');
      bad.code = 'BAD_ENVELOPE';
      return Promise.reject(bad);
    }
    var cIdx = Math.max(0, Number(idx) || 0);
    return blobDeriveKey('pocket-chunk', parsed.salt).then(function (key) {
      return subtle().decrypt(
        { name: 'AES-GCM', iv: b64ToBytes(parsed.iv), additionalData: pocketAad(fileId, cIdx) },
        key,
        b64ToBytes(parsed.ct)
      ).then(function (plainBuf) {
        return new Uint8Array(plainBuf);
      }).catch(function () {
        var e = new Error('口令不对，无法解密文件分片');
        e.code = 'BAD_PASSPHRASE';
        throw e;
      });
    });
  }

  function pocketChunkPush(fileId, idx, plainBytes) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    var cIdx = Math.max(0, Number(idx) || 0);
    return pocketChunkEncrypt(fileId, cIdx, plainBytes).then(function (env) {
      var envelope = JSON.stringify(env);
      return apiCall('PUT', '/pocket/chunks/' + encodeURIComponent(fileId) + '/' + cIdx, { envelope: envelope }, null, POCKET_CHUNK_TIMEOUT);
    }).then(function (res) {
      if (res.status === 200) { return res.json || { id: fileId, idx: cIdx }; }
      throw classify(res);
    });
  }

  function pocketChunkPull(fileId, idx) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    var cIdx = Math.max(0, Number(idx) || 0);
    return apiCall('GET', '/pocket/chunks/' + encodeURIComponent(fileId) + '/' + cIdx, null, null, POCKET_CHUNK_TIMEOUT).then(function (res) {
      if (res.status === 404) { return null; }
      if (res.status !== 200) { throw classify(res); }
      var env = res.json && res.json.envelope;
      if (!env) { return null; }
      return pocketChunkDecrypt(fileId, cIdx, env);
    });
  }

  function pocketChunkDelete(fileId) {
    if (!cfg.baseUrl || !cfg.token) { return Promise.reject(new Error('还没配置同步')); }
    return apiCall('DELETE', '/pocket/chunks/' + encodeURIComponent(fileId)).then(function (res) {
      if (res.status === 200 || res.status === 404) { return res.json || { deleted: true }; }
      throw classify(res);
    });
  }

  AR.Sync = {
    blobPull: blobPull, blobPush: blobPush, blobDecrypt: blobDecrypt,
    blobHistory: blobHistory, blobPullRev: blobPullRev,
    blobMediaList: blobMediaList, blobMediaPull: blobMediaPull, blobMediaPush: blobMediaPush, blobMediaDelete: blobMediaDelete,
    pocketInfo: pocketInfo, pocketChunkPush: pocketChunkPush, pocketChunkPull: pocketChunkPull, pocketChunkDelete: pocketChunkDelete,
    /* 配置 */
    config: config, setConfig: setConfig, clearConfig: clearConfig, isConfigured: isConfigured,
    isConfigSyncEnabled: isConfigSyncEnabled, isWhisperSyncEnabled: isWhisperSyncEnabled, isWhisperMediaSyncEnabled: isWhisperMediaSyncEnabled,
    isPocketSyncEnabled: isPocketSyncEnabled,
    /* 动作 */
    syncNow: syncNow, pullOnly: pullOnly, pullOverwrite: pullOverwrite, overwriteCloud: overwriteCloud,
    listHistory: listHistory, restoreRev: restoreRev, ping: ping,
    /* 自动 */
    maybeAuto: maybeAuto, onLocalSave: onLocalSave, onVisionChange: onVisionChange, flushPending: flushPending,
    /* 状态/订阅 */
    status: status, onChange: onChange,
    /* 测试用 */
    _internal: {
      deriveKey: deriveKey, decryptEnvelope: decryptEnvelope, encryptState: encryptState,
      pocketChunkEncrypt: pocketChunkEncrypt, pocketChunkDecrypt: pocketChunkDecrypt,
      b64ToBytes: b64ToBytes, bytesToB64: bytesToB64, AAD_PREFIX: AAD_PREFIX, ITER: ITER,
      localDataSig: localDataSig, dataChangedSinceLastSync: dataChangedSinceLastSync,
      localContentSig: localContentSig, hasLocalChange: hasLocalChange,
      setDebounce: function (ms) { debounceOverride = Math.max(0, Number(ms) || 0); }
    }
  };
})(window.AR = window.AR || {});
