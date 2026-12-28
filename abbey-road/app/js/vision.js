/* ──────────────────────────────────────────────────────────────
   Allegro · 识图接口（开发者模式）
   独立保存于 localStorage，不进 state.settings，避免本地导出配置文件泄露 Key。
   勾选「随云同步一起加密同步」后，由 sync.js 通过端到端加密信封同步。
   严格 ES5（兼容旧 Android WebView）。
   ────────────────────────────────────────────────────────────── */

var AR = window.AR || (window.AR = {});

(function () {
  'use strict';

  var STORAGE_KEY = 'allegro.vision.cfg.v1';
  var MAX_RAW_BYTES = 8 * 1024 * 1024;
  var STANDARD_MIME = /^image\/(jpeg|png|webp|gif)$/i;
  var LIST_TIMEOUT_MS = 15000;
  var TEXT_TIMEOUT_MS = 75000;
  var RECOGNIZE_TIMEOUT_MS = 90000;

  var PRESETS = [
    { id: 'deepseek', name: 'DeepSeek', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
    { id: 'gemini', name: 'Gemini', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.5-flash' },
    { id: 'gpt', name: 'GPT', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6-luna' },
    { id: 'claude', name: 'Claude', protocol: 'claude', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-haiku-5-5' },
    { id: 'qwen', name: 'Qwen', protocol: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3.8-flash' },
    { id: 'kimi', name: 'Kimi', protocol: 'openai', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k3.1-pro-highspeed' },
    { id: 'mimo', name: 'MiMo', protocol: 'openai', baseUrl: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.6-flash' },
    { id: 'minimax', name: 'MiniMax', protocol: 'openai', baseUrl: 'https://api.minimaxi.com/v1', model: 'MiniMax-M3.1-Flash' },
    { id: 'custom', name: '自定义', protocol: 'openai', baseUrl: '', model: '' }
  ];

  var DEFAULT_CFG = {
    enabled: false,
    presetId: 'deepseek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    notifyModel: '',
    apiKey: '',
    syncEnabled: false,
    syncOptOut: false,
    syncClearPending: false,
    updatedAt: ''
  };

  function cloneObj(o) {
    var out = {};
    for (var k in o) {
      if (Object.prototype.hasOwnProperty.call(o, k)) { out[k] = o[k]; }
    }
    return out;
  }

  function normBaseUrl(url) {
    return String(url == null ? '' : url).trim().replace(/\/+$/, '');
  }

  function normProtocol(p) {
    var s = String(p || 'openai').toLowerCase();
    if (s === 'gemini' || s === 'claude' || s === 'openai') { return s; }
    return 'openai';
  }

  function readCfg() {
    var out = cloneObj(DEFAULT_CFG);
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (parsed.enabled !== undefined) { out.enabled = !!parsed.enabled; }
          if (parsed.presetId !== undefined) { out.presetId = String(parsed.presetId || 'custom'); }
          if (parsed.protocol !== undefined) { out.protocol = normProtocol(parsed.protocol); }
          if (parsed.baseUrl !== undefined) { out.baseUrl = normBaseUrl(parsed.baseUrl); }
          if (parsed.model !== undefined) { out.model = String(parsed.model || '').trim(); }
          if (parsed.notifyModel !== undefined) { out.notifyModel = String(parsed.notifyModel || '').trim(); }
          if (parsed.apiKey !== undefined) { out.apiKey = String(parsed.apiKey || '').trim(); }
          if (parsed.syncEnabled !== undefined) { out.syncEnabled = !!parsed.syncEnabled; }
          if (parsed.syncOptOut !== undefined) { out.syncOptOut = !!parsed.syncOptOut; }
          if (parsed.syncClearPending !== undefined) { out.syncClearPending = !!parsed.syncClearPending; }
          if (parsed.updatedAt !== undefined) { out.updatedAt = String(parsed.updatedAt || ''); }
        }
      }
    } catch (e) { }
    return out;
  }

  function writeCfg(c) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(c)); return true; } catch (e) { return false; }
  }

  function presetById(id) {
    for (var i = 0; i < PRESETS.length; i++) {
      if (PRESETS[i].id === id) { return PRESETS[i]; }
    }
    return PRESETS[PRESETS.length - 1];
  }

  function getConfig() {
    return readCfg();
  }

  function setConfig(patch, opts) {
    opts = opts || {};
    var cur = readCfg();
    var prevSyncEnabled = !!cur.syncEnabled;
    var p = patch || {};
    var touchedContent = (
      p.enabled !== undefined || p.presetId !== undefined || p.protocol !== undefined
      || p.baseUrl !== undefined || p.model !== undefined || p.notifyModel !== undefined
      || p.apiKey !== undefined
    );
    if (p.enabled !== undefined) { cur.enabled = !!p.enabled; }
    if (p.presetId !== undefined) { cur.presetId = String(p.presetId || 'custom'); }
    if (p.protocol !== undefined) { cur.protocol = normProtocol(p.protocol); }
    if (p.baseUrl !== undefined) { cur.baseUrl = normBaseUrl(p.baseUrl); }
    if (p.model !== undefined) { cur.model = String(p.model || '').trim(); }
    if (p.notifyModel !== undefined) { cur.notifyModel = String(p.notifyModel || '').trim(); }
    if (p.apiKey !== undefined) { cur.apiKey = String(p.apiKey || '').trim(); }
    if (p.syncEnabled !== undefined) {
      cur.syncEnabled = !!p.syncEnabled;
      cur.syncOptOut = !cur.syncEnabled;
      if (cur.syncEnabled) {
        cur.syncClearPending = false;
      } else if (prevSyncEnabled) {
        cur.syncClearPending = true;
      }
    }
    if (p.syncOptOut !== undefined && p.syncEnabled === undefined) {
      cur.syncOptOut = !!p.syncOptOut;
    }
    if (!opts.keepTimestamp && (p.updatedAt || touchedContent || (p.syncEnabled === true && !!cur.apiKey))) {
      cur.updatedAt = p.updatedAt ? String(p.updatedAt) : new Date().toISOString();
    }
    writeCfg(cur);
    if (!opts.fromSync && (cur.syncEnabled || cur.syncClearPending) && AR.Sync && AR.Sync.onVisionChange) {
      try { AR.Sync.onVisionChange(); } catch (eS) { }
    }
    return cur;
  }

  function isDevEnabled() {
    try {
      var st = AR.Store && AR.Store.get ? AR.Store.get() : null;
      return !!(st && st.settings && st.settings.appearance && st.settings.appearance.devMode === true);
    } catch (e) { return false; }
  }

  function isEnabled() {
    var c = readCfg();
    return isDevEnabled() && !!c.enabled;
  }

  function isConfigured(overrideCfg) {
    var c = overrideCfg ? mergeCfg(readCfg(), overrideCfg) : readCfg();
    if (!overrideCfg && (!isDevEnabled() || !c.enabled)) { return false; }
    if (!c.apiKey || !c.model) { return false; }
    if (c.protocol !== 'gemini' && !c.baseUrl) { return false; }
    return true;
  }

  function isTextConfigured(overrideCfg) {
    var c = overrideCfg ? mergeCfg(readCfg(), overrideCfg) : readCfg();
    if (!overrideCfg && (!isDevEnabled() || !c.enabled)) { return false; }
    if (!c.apiKey || !(c.notifyModel || c.model)) { return false; }
    if (c.protocol !== 'gemini' && !c.baseUrl) { return false; }
    return true;
  }

  function mergeCfg(base, over) {
    var out = cloneObj(base);
    if (!over || typeof over !== 'object') { return out; }
    for (var k in over) {
      if (Object.prototype.hasOwnProperty.call(over, k) && over[k] !== undefined) {
        out[k] = over[k];
      }
    }
    out.protocol = normProtocol(out.protocol);
    out.baseUrl = normBaseUrl(out.baseUrl);
    out.model = String(out.model || '').trim();
    out.notifyModel = String(out.notifyModel || '').trim();
    out.apiKey = String(out.apiKey || '').trim();
    return out;
  }

  /* ── 云同步配合接口（由 sync.js 在 E2EE /state 信封中调用） ── */

  function exportForSync() {
    var c = readCfg();
    if (!c.syncEnabled || !String(c.apiKey || '').trim()) { return null; }
    return {
      enabled: !!c.enabled,
      presetId: c.presetId || 'deepseek',
      protocol: normProtocol(c.protocol),
      baseUrl: normBaseUrl(c.baseUrl),
      model: String(c.model || '').trim(),
      notifyModel: String(c.notifyModel || '').trim(),
      apiKey: String(c.apiKey || '').trim(),
      updatedAt: c.updatedAt || ''
    };
  }

  function needsCloudPull() {
    var c = readCfg();
    return !!(c.syncEnabled && !String(c.apiKey || '').trim());
  }

  function syncSig() {
    var ex = exportForSync();
    return ex ? JSON.stringify(ex) : '';
  }

  function isSyncOptOut() {
    var c = readCfg();
    return c.syncOptOut === true && !c.syncEnabled;
  }

  function shouldClearCloud() {
    var c = readCfg();
    return !!(c.syncClearPending && !c.syncEnabled);
  }

  function clearCloudPendingFlag() {
    var c = readCfg();
    if (!c.syncClearPending) { return; }
    c.syncClearPending = false;
    writeCfg(c);
  }

  function mergeFromSync(remoteCfg) {
    if (!remoteCfg || typeof remoteCfg !== 'object') { return false; }
    var local = readCfg();
    if (local.syncOptOut === true && !local.syncEnabled) { return false; }
    if (!String(remoteCfg.apiKey || '').trim() && String(local.apiKey || '').trim()) { return false; }
    var rTime = String(remoteCfg.updatedAt || '');
    var lTime = String(local.updatedAt || '');
    var shouldTake = (!local.apiKey && !!remoteCfg.apiKey) || (rTime && (!lTime || rTime > lTime));
    if (!shouldTake) { return false; }
    var next = {
      enabled: remoteCfg.enabled !== undefined ? !!remoteCfg.enabled : local.enabled,
      presetId: remoteCfg.presetId ? String(remoteCfg.presetId) : local.presetId,
      protocol: remoteCfg.protocol ? normProtocol(remoteCfg.protocol) : local.protocol,
      baseUrl: remoteCfg.baseUrl !== undefined ? normBaseUrl(remoteCfg.baseUrl) : local.baseUrl,
      model: remoteCfg.model !== undefined ? String(remoteCfg.model || '').trim() : local.model,
      notifyModel: remoteCfg.notifyModel !== undefined ? String(remoteCfg.notifyModel || '').trim() : local.notifyModel,
      apiKey: remoteCfg.apiKey !== undefined ? String(remoteCfg.apiKey || '').trim() : local.apiKey,
      syncEnabled: true,
      syncOptOut: false,
      syncClearPending: false,
      updatedAt: rTime || new Date().toISOString()
    };
    writeCfg(next);
    return true;
  }

  /* ── 图片预处理：默认原图直传，超 8MB 或非通用格式时轻压兜底 ── */

  function splitDataUrl(dataUrl) {
    var s = String(dataUrl || '');
    var comma = s.indexOf(',');
    if (comma < 0) { return { mime: 'image/jpeg', base64: s }; }
    var head = s.slice(0, comma);
    var m = /^data:([^;,]+)/i.exec(head);
    return { mime: m ? m[1].toLowerCase() : 'image/jpeg', base64: s.slice(comma + 1) };
  }

  function prepareImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file) { reject(new Error('没有选择图片')); return; }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('读取图片失败')); };
      reader.onload = function () {
        var rawDataUrl = reader.result;
        var img = new Image();
        img.onerror = function () { reject(new Error('图片格式无法解析')); };
        img.onload = function () {
          var w = img.naturalWidth || img.width || 0;
          var h = img.naturalHeight || img.height || 0;
          var parts = splitDataUrl(rawDataUrl);
          var mime = file.type ? String(file.type).toLowerCase() : parts.mime;
          var origBytes = file.size || Math.round(parts.base64.length * 0.75);
          if (origBytes <= MAX_RAW_BYTES && STANDARD_MIME.test(mime)) {
            resolve({
              name: file.name || '截图',
              mime: parts.mime || mime,
              base64: parts.base64,
              dataUrl: rawDataUrl,
              compressed: false,
              origW: w, origH: h, compW: w, compH: h,
              origBytes: origBytes, compBytes: origBytes
            });
            return;
          }
          try {
            var maxEdge = 3200;
            var scale = Math.min(1, maxEdge / Math.max(1, Math.max(w, h)));
            var tw = Math.max(1, Math.round(w * scale));
            var th = Math.max(1, Math.round(h * scale));
            var canvas = document.createElement('canvas');
            canvas.width = tw;
            canvas.height = th;
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, tw, th);
            ctx.drawImage(img, 0, 0, tw, th);
            var outUrl = canvas.toDataURL('image/jpeg', 0.92);
            var outParts = splitDataUrl(outUrl);
            var compBytes = Math.round(outParts.base64.length * 0.75);
            resolve({
              name: file.name || '截图',
              mime: 'image/jpeg',
              base64: outParts.base64,
              dataUrl: outUrl,
              compressed: true,
              origW: w, origH: h, compW: tw, compH: th,
              origBytes: origBytes, compBytes: compBytes
            });
          } catch (err) {
            reject(new Error('图片压缩失败：' + (err && err.message ? err.message : '未知错误')));
          }
        };
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ── 网络请求封装（带超时与可读错误分类） ── */

  function requestJson(url, opts, timeoutMs) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timedOut = false;
    var timer = ctl ? setTimeout(function () { timedOut = true; ctl.abort(); }, timeoutMs) : null;
    var fetchOpts = {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body
    };
    if (ctl) { fetchOpts.signal = ctl.signal; }
    return fetch(url, fetchOpts).then(function (res) {
      return res.text().then(function (txt) {
        if (timer) { clearTimeout(timer); }
        var json = null;
        try { json = txt ? JSON.parse(txt) : null; } catch (e) { json = null; }
        return { status: res.status, json: json, text: txt };
      }, function () {
        if (timer) { clearTimeout(timer); }
        if (timedOut) {
          var te = new Error('请求超时，请检查网络或稍后重试');
          te.code = 'TIMEOUT';
          throw te;
        }
        var ne = new Error('读取响应失败，请稍后重试');
        ne.code = 'NETWORK';
        throw ne;
      });
    }, function () {
      if (timer) { clearTimeout(timer); }
      if (timedOut) {
        var te = new Error('请求超时，请检查网络或稍后重试');
        te.code = 'TIMEOUT';
        throw te;
      }
      var ne = new Error('请求失败，可能是网络问题或该接口未开放浏览器跨域访问');
      ne.code = 'NETWORK';
      throw ne;
    });
  }

  function extractApiError(res) {
    var msg = '';
    if (res && res.json) {
      if (res.json.error && typeof res.json.error === 'string') { msg = res.json.error; }
      else if (res.json.error && res.json.error.message) { msg = String(res.json.error.message); }
      else if (res.json.message) { msg = String(res.json.message); }
    }
    var status = res ? res.status : 0;
    var e;
    if (status === 401 || status === 403) {
      e = new Error('API Key 无效或无权限（' + status + '）');
      e.code = 'AUTH';
    } else if (status === 404) {
      e = new Error('接口或模型不存在（404）' + (msg ? '：' + msg : ''));
      e.code = 'NOT_FOUND';
    } else if (status === 413) {
      e = new Error('图片体积超过接口上限（413）');
      e.code = 'TOO_LARGE';
    } else if (status === 429) {
      e = new Error('请求过于频繁或额度不足（429）');
      e.code = 'RATE_LIMIT';
    } else {
      e = new Error('接口返回 ' + status + (msg ? '：' + msg : ''));
      e.code = 'SERVER';
    }
    e.status = status;
    return e;
  }

  function effectiveBaseUrl(c) {
    if (c.baseUrl) { return normBaseUrl(c.baseUrl); }
    if (c.protocol === 'gemini') { return 'https://generativelanguage.googleapis.com/v1beta'; }
    if (c.protocol === 'claude') { return 'https://api.anthropic.com/v1'; }
    return '';
  }

  function validateBaseUrl(base) {
    if (!base) { return '请先填写接口地址'; }
    if (/^https:\/\//i.test(base)) { return ''; }
    if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|[^\/]+\.local)(:\d+)?(\/|$)/i.test(base)) { return ''; }
    return '出于安全考虑，接口地址仅支持 https://（本地调试可使用 http://localhost）';
  }

  /* ── 拉取可用模型列表 ── */

  function fetchModels(overrideCfg) {
    var c = mergeCfg(readCfg(), overrideCfg);
    var base = effectiveBaseUrl(c);
    var urlErr = validateBaseUrl(base);
    if (urlErr) { return Promise.reject(new Error(urlErr)); }
    if (!c.apiKey) { return Promise.reject(new Error('请先填写 API Key')); }

    var url = '';
    var headers = {};
    if (c.protocol === 'gemini') {
      url = base + '/models';
      headers = { 'x-goog-api-key': c.apiKey };
    } else if (c.protocol === 'claude') {
      url = base + '/models';
      headers = {
        'x-api-key': c.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      };
    } else {
      url = base + '/models';
      headers = { 'Authorization': 'Bearer ' + c.apiKey };
    }

    return requestJson(url, { method: 'GET', headers: headers }, LIST_TIMEOUT_MS).then(function (res) {
      if (res.status < 200 || res.status >= 300) { throw extractApiError(res); }
      var raw = [];
      var j = res.json || {};
      var i;
      if (c.protocol === 'gemini' && Array.isArray(j.models)) {
        for (i = 0; i < j.models.length; i++) {
          var gm = j.models[i];
          if (!gm || !gm.name) { continue; }
          if (Array.isArray(gm.supportedGenerationMethods) && gm.supportedGenerationMethods.indexOf('generateContent') < 0) {
            continue;
          }
          raw.push(String(gm.name).replace(/^models\//, ''));
        }
      } else if (Array.isArray(j.data)) {
        for (i = 0; i < j.data.length; i++) {
          if (j.data[i] && j.data[i].id) { raw.push(String(j.data[i].id)); }
        }
      }
      var seen = {};
      var list = [];
      for (i = 0; i < raw.length; i++) {
        var id = raw[i];
        if (!seen[id]) { seen[id] = true; list.push(id); }
      }
      list.sort();
      return list;
    });
  }

  /* ── 测试连接（优先零消耗 /models；不支持 /models 时兜底发极短文本请求） ── */

  function testConnection(overrideCfg) {
    var c = mergeCfg(readCfg(), overrideCfg);
    var base = effectiveBaseUrl(c);
    if (!base) { return Promise.reject(new Error('请先填写接口地址')); }
    if (!c.apiKey) { return Promise.reject(new Error('请先填写 API Key')); }

    return fetchModels(c).then(function (models) {
      return { ok: true, count: models.length, models: models };
    }, function (err) {
      if (!err || (err.status !== 404 && err.status !== 405)) { throw err; }
      if (!c.model) { throw err; }
      return recognize([], '只回复 ok', c).then(function () {
        return { ok: true, count: 0, models: [] };
      });
    });
  }

  /* ── 多模态识图请求 ── */

  function stripThinkTags(text) {
    return String(text || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  }

  function extractTextContent(content) {
    if (typeof content === 'string') { return stripThinkTags(content); }
    if (Array.isArray(content)) {
      var parts = [];
      for (var i = 0; i < content.length; i++) {
        var p = content[i];
        if (typeof p === 'string') { parts.push(p); }
        else if (p && typeof p.text === 'string' && (!p.type || p.type === 'text')) { parts.push(p.text); }
      }
      return stripThinkTags(parts.join('\n'));
    }
    return '';
  }

  function recognize(images, promptText, overrideCfg) {
    var c = mergeCfg(readCfg(), overrideCfg);
    var base = effectiveBaseUrl(c);
    var urlErr = validateBaseUrl(base);
    if (urlErr) { return Promise.reject(new Error(urlErr)); }
    if (!c.apiKey) { return Promise.reject(new Error('请先填写 API Key')); }
    if (!c.model) { return Promise.reject(new Error('请先填写模型名')); }

    var imgs = Array.isArray(images) ? images : [];
    var prompt = String(promptText || '');
    var url = '';
    var headers = { 'Content-Type': 'application/json' };
    var payload = null;
    var i;

    if (c.protocol === 'gemini') {
      url = base + '/models/' + encodeURIComponent(c.model) + ':generateContent';
      headers['x-goog-api-key'] = c.apiKey;
      var gParts = [{ text: prompt }];
      for (i = 0; i < imgs.length; i++) {
        gParts.push({ inline_data: { mime_type: imgs[i].mime || 'image/jpeg', data: imgs[i].base64 } });
      }
      payload = { contents: [{ role: 'user', parts: gParts }] };
    } else if (c.protocol === 'claude') {
      url = base + '/messages';
      headers['x-api-key'] = c.apiKey;
      headers['anthropic-version'] = '2023-06-01';
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
      var cParts = [];
      for (i = 0; i < imgs.length; i++) {
        cParts.push({
          type: 'image',
          source: { type: 'base64', media_type: imgs[i].mime || 'image/jpeg', data: imgs[i].base64 }
        });
      }
      cParts.push({ type: 'text', text: prompt });
      payload = {
        model: c.model,
        max_tokens: 4096,
        messages: [{ role: 'user', content: cParts }]
      };
    } else {
      url = base + '/chat/completions';
      headers['Authorization'] = 'Bearer ' + c.apiKey;
      var oParts = [{ type: 'text', text: prompt }];
      for (i = 0; i < imgs.length; i++) {
        oParts.push({ type: 'image_url', image_url: { url: imgs[i].dataUrl } });
      }
      payload = {
        model: c.model,
        messages: [{ role: 'user', content: imgs.length ? oParts : prompt }]
      };
    }

    return requestJson(url, { method: 'POST', headers: headers, body: JSON.stringify(payload) }, RECOGNIZE_TIMEOUT_MS).then(function (res) {
      if (res.status < 200 || res.status >= 300) { throw extractApiError(res); }
      var j = res.json || {};
      var text = '';
      if (c.protocol === 'gemini') {
        var cands = j.candidates || [];
        var gp = (cands[0] && cands[0].content && cands[0].content.parts) || [];
        var out = [];
        for (var gi = 0; gi < gp.length; gi++) {
          if (gp[gi] && typeof gp[gi].text === 'string') { out.push(gp[gi].text); }
        }
        text = out.join('\n');
      } else if (c.protocol === 'claude') {
        text = extractTextContent(j.content);
      } else {
        var ch = j.choices || [];
        text = (ch[0] && ch[0].message) ? extractTextContent(ch[0].message.content) : '';
      }
      text = String(text || '').trim();
      if (!text) { throw new Error('接口返回内容为空'); }
      return text;
    });
  }

  function completeText(systemPrompt, userPrompt, overrideCfg, reqOpts) {
    var c = mergeCfg(readCfg(), overrideCfg);
    var opts = reqOpts || {};
    var base = effectiveBaseUrl(c);
    var model = c.notifyModel || c.model;
    var urlErr = validateBaseUrl(base);
    if (urlErr) { return Promise.reject(new Error(urlErr)); }
    if (!c.apiKey) { return Promise.reject(new Error('请先填写 API Key')); }
    if (!model) { return Promise.reject(new Error('请先填写模型名')); }

    var sys = String(systemPrompt || '').trim();
    var usr = String(userPrompt || '');
    var think = String(opts.thinkingLevel || '');
    var temp = (typeof opts.temperature === 'number' && isFinite(opts.temperature)) ? opts.temperature : null;
    var url = '';
    var headers = { 'Content-Type': 'application/json' };
    var payload = null;
    var usedThinkParam = false;

    if (c.protocol === 'gemini') {
      url = base + '/models/' + encodeURIComponent(model) + ':generateContent';
      headers['x-goog-api-key'] = c.apiKey;
      payload = { contents: [{ role: 'user', parts: [{ text: usr }] }] };
      if (sys) { payload.systemInstruction = { parts: [{ text: sys }] }; }
      var genCfg = {};
      if (temp !== null) { genCfg.temperature = temp; }
      if (think === 'off') { genCfg.thinkingConfig = { thinkingBudget: 0 }; usedThinkParam = true; }
      else if (think === 'low') { genCfg.thinkingConfig = { thinkingBudget: 1024 }; usedThinkParam = true; }
      if (genCfg.temperature !== undefined || genCfg.thinkingConfig !== undefined) {
        payload.generationConfig = genCfg;
      }
    } else if (c.protocol === 'claude') {
      url = base + '/messages';
      headers['x-api-key'] = c.apiKey;
      headers['anthropic-version'] = '2023-06-01';
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
      payload = {
        model: model,
        max_tokens: 4096,
        messages: [{ role: 'user', content: usr }]
      };
      if (sys) { payload.system = sys; }
      if (temp !== null) { payload.temperature = temp; }
    } else {
      url = base + '/chat/completions';
      headers['Authorization'] = 'Bearer ' + c.apiKey;
      payload = {
        model: model,
        messages: sys ? [{ role: 'system', content: sys }, { role: 'user', content: usr }] : [{ role: 'user', content: usr }]
      };
      if (temp !== null) { payload.temperature = temp; }
      if (think === 'off' && /deepseek/i.test(base + ' ' + model)) {
        payload.thinking = { type: 'disabled' };
        usedThinkParam = true;
      } else if (think === 'low') {
        payload.reasoning_effort = 'low';
        usedThinkParam = true;
      }
    }

    function sendReq(bodyObj, allowRetry) {
      return requestJson(url, { method: 'POST', headers: headers, body: JSON.stringify(bodyObj) }, TEXT_TIMEOUT_MS).then(function (res) {
        if (res.status === 400 && allowRetry && usedThinkParam) {
          var fallback = cloneObj(bodyObj);
          delete fallback.thinking;
          delete fallback.reasoning_effort;
          if (fallback.generationConfig && fallback.generationConfig.thinkingConfig !== undefined) {
            var nextGen = cloneObj(fallback.generationConfig);
            delete nextGen.thinkingConfig;
            if (nextGen.temperature !== undefined) { fallback.generationConfig = nextGen; }
            else { delete fallback.generationConfig; }
          }
          return sendReq(fallback, false);
        }
        if (res.status < 200 || res.status >= 300) { throw extractApiError(res); }
        var j = res.json || {};
        var text = '';
        if (c.protocol === 'gemini') {
          var cands = j.candidates || [];
          var gp = (cands[0] && cands[0].content && cands[0].content.parts) || [];
          var out = [];
          for (var gi = 0; gi < gp.length; gi++) {
            if (gp[gi] && typeof gp[gi].text === 'string' && !gp[gi].thought) { out.push(gp[gi].text); }
          }
          text = stripThinkTags(out.join('\n'));
        } else if (c.protocol === 'claude') {
          text = extractTextContent(j.content);
        } else {
          var ch = j.choices || [];
          text = (ch[0] && ch[0].message) ? extractTextContent(ch[0].message.content) : '';
        }
        text = String(text || '').trim();
        if (!text) { throw new Error('接口返回内容为空'); }
        return text;
      });
    }

    return sendReq(payload, true);
  }

  AR.Vision = {
    STORAGE_KEY: STORAGE_KEY,
    MAX_RAW_BYTES: MAX_RAW_BYTES,
    PRESETS: PRESETS,
    presetById: presetById,
    getConfig: getConfig,
    setConfig: setConfig,
    isDevEnabled: isDevEnabled,
    isEnabled: isEnabled,
    isConfigured: isConfigured,
    isTextConfigured: isTextConfigured,
    exportForSync: exportForSync,
    needsCloudPull: needsCloudPull,
    syncSig: syncSig,
    isSyncOptOut: isSyncOptOut,
    shouldClearCloud: shouldClearCloud,
    clearCloudPendingFlag: clearCloudPendingFlag,
    mergeFromSync: mergeFromSync,
    prepareImage: prepareImage,
    fetchModels: fetchModels,
    testConnection: testConnection,
    recognize: recognize,
    completeText: completeText
  };
})();
