/* Whisper 模块 */
(function () {
  'use strict';
  if (document.getElementById('whRoot')) { return; }
  var tpl = "<div class=\"wh-root\" id=\"whRoot\" hidden>\n\n  <section class=\"screen lock\" id=\"s-lock\" hidden>\n    <button type=\"button\" class=\"lock-cancel\" id=\"lockCancel\">取消</button>\n    <div class=\"icn\">✦</div>\n    <div style=\"text-align:center\"><h2 id=\"lockTitle\">输入 PIN</h2><p id=\"lockSub\">Whisper 已上锁</p></div>\n    <div class=\"pin\" id=\"pinDots\"></div>\n    <div class=\"pad\" id=\"pad\"></div>\n    <button class=\"linkrow\" id=\"bioBtn\">使用生物识别</button>\n    <button class=\"linkrow\" id=\"skipBtn\" style=\"color:var(--w-mid)\">先不设锁，直接进入</button>\n  </section>\n\n  <section class=\"screen\" id=\"s-shelf\" hidden>\n    <div class=\"topbar\">\n      <button class=\"btn\" id=\"shBack\" title=\"返回\" aria-label=\"返回\"><svg class=\"wh-top-svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M15 18l-6-6 6-6\"/></svg></button>\n      <span style=\"width:68px;flex:0 0 auto\"></span>\n      <div class=\"title\"><b id=\"shTitle\" style=\"font-family:var(--font-serif);font-size:17px;letter-spacing:.6px\">Whisper</b><span id=\"shSub\"></span></div>\n      <button class=\"btn\" id=\"shSearch\" title=\"搜索\" aria-label=\"搜索\"><svg class=\"wh-top-svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.85\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><circle cx=\"11\" cy=\"11\" r=\"6.5\"/><path d=\"M16 16l4.5 4.5\"/></svg></button>\n      <button class=\"btn\" id=\"shRecall\" title=\"回顾\" aria-label=\"回顾\"><svg class=\"wh-top-svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.85\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"8\"/><path d=\"M12 7.5v4.8l3.2 1.8\"/></svg></button>\n      <button class=\"btn\" id=\"shNew\" title=\"新建笔记本\" aria-label=\"新建笔记本\"><svg class=\"wh-top-svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M12 5v14M5 12h14\"/></svg></button>\n    </div>\n    <div class=\"pullhint\" id=\"shPullHint\">下拉同步日记</div>\n    <div class=\"scroll\" id=\"shBody\"><div class=\"shelf\" id=\"shelfList\"></div></div>\n  </section>\n\n  <section class=\"screen\" id=\"s-whisper\" hidden>\n    <div class=\"topbar\">\n      <button class=\"btn\" id=\"wBack\">‹</button>\n      <div class=\"title\"><b id=\"wTitle\" style=\"font-family:var(--font-serif);font-size:21px;letter-spacing:.5px;max-width:250px\">—</b><span id=\"wSub\" style=\"display:none\"></span></div>\n      <button class=\"btn\" id=\"wMenu\">⋯</button>\n    </div>\n    <div class=\"wh-filter-bar\" id=\"wFilterBar\" hidden></div>\n    <div class=\"pullhint\" id=\"pullHint\">下拉写一条</div>\n    <div class=\"scroll\" id=\"wBody\"></div>\n    <button class=\"fab\" id=\"wWrite\">✎</button>\n    <div class=\"wh-sel-bar\" id=\"wSelBar\" hidden><button type=\"button\" class=\"sel-btn\" id=\"wSelCancel\">取消</button><span class=\"sel-count\" id=\"wSelCount\">已选 0 条</span><button type=\"button\" class=\"sel-btn\" id=\"wSelAll\">全选</button><button type=\"button\" class=\"sel-go\" id=\"wSelGo\" disabled>生成图片</button></div>\n  </section>\n\n  <section class=\"screen composer\" id=\"s-composer\" hidden>\n    <div class=\"topbar\">\n      <button class=\"btn\" id=\"cCancel\">✕</button>\n      <div class=\"title\"><b>写一条</b><span id=\"cWhen\"></span></div>\n      <button class=\"btn\" id=\"cSave\">✓</button>\n    </div>\n    <div class=\"body\">\n      <textarea id=\"cText\"></textarea>\n      <div class=\"md-preview md-body\" id=\"cMdPrev\" hidden></div>\n      <div class=\"md-bar\" id=\"cMdBar\"></div>\n      <div class=\"media-bar\"><button class=\"media-pick\" type=\"button\" id=\"cImgBtn\">添加图片</button><input type=\"file\" id=\"cImgIn\" accept=\"image/*\" multiple style=\"display:none\"></div>\n      <div class=\"media-draft\" id=\"cMediaList\"></div>\n      <div class=\"meta\">\n        <div class=\"field\" style=\"margin-top:0\">Persona</div>\n        <div class=\"personachips\" id=\"cPersona\"></div>\n        <div class=\"field\">写进</div>\n        <div class=\"personachips\" id=\"cBook\"></div>\n        <button class=\"save\" id=\"cSave2\">保存</button>\n      </div>\n    </div>\n  </section>\n\n  <section class=\"screen\" id=\"s-search\" hidden>\n    <div class=\"topbar\"><button class=\"btn\" id=\"srBack\">‹</button><div class=\"title\"><b>搜索</b><span id=\"srSub\">当前本</span></div><button class=\"btn\" id=\"srScope\" style=\"width:auto;padding:0 8px;font-size:11.5px;color:var(--w-a2)\">当前本</button></div>\n    <div class=\"searchbar\"><input id=\"srInput\" placeholder=\"搜标题或正文…\" autocomplete=\"off\"><button class=\"x\" id=\"srClear\">✕</button></div>\n    <div class=\"scroll\"><div class=\"sres\" id=\"srBody\"></div></div>\n  </section>\n\n  <section class=\"screen\" id=\"s-trash\" hidden>\n    <div class=\"topbar\"><button class=\"btn\" id=\"trBack\">‹</button><div class=\"title\"><b>回收站</b><span id=\"trSub\"></span></div><button class=\"btn\" id=\"trClear\">清空</button></div>\n    <div class=\"scroll\"><div class=\"trash\" id=\"trBody\"></div></div>\n  </section>\n\n  <section class=\"screen\" id=\"s-recall\" hidden>\n    <div class=\"topbar\"><button class=\"btn\" id=\"rcBack\">‹</button><div class=\"title\"><b style=\"font-size:24px;letter-spacing:.6px\">回顾</b><span style=\"display:none\"></span></div><span style=\"width:30px\"></span></div>\n    <div class=\"scroll\"><div class=\"recall\" id=\"rcBody\"></div></div>\n  </section>\n\n  <div class=\"toc-mask\" id=\"tocMask\"></div>\n  <div class=\"toc from-right\" id=\"toc\"><div class=\"th\"><div class=\"tt\"><b>目录</b><span id=\"tocSub\"></span></div><div class=\"toc-acts\"><button type=\"button\" class=\"tc toc-mode\" id=\"tocModeBtn\" title=\"切到月历视图\" aria-label=\"切到月历视图\"><svg class=\"toc-svg ico-cal\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.85\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"3\" y=\"4.5\" width=\"18\" height=\"16.5\" rx=\"2.5\"/><path d=\"M8 2.5v3.5M16 2.5v3.5M3 9.5h18\"/><circle cx=\"8.5\" cy=\"14\" r=\"1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"12\" cy=\"14\" r=\"1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"15.5\" cy=\"14\" r=\"1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"8.5\" cy=\"17.5\" r=\"1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"12\" cy=\"17.5\" r=\"1\" fill=\"currentColor\" stroke=\"none\"/></svg><svg class=\"toc-svg ico-list\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.85\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M9 6.5h11M9 12h11M9 17.5h11\"/><circle cx=\"4.5\" cy=\"6.5\" r=\"1.2\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"4.5\" cy=\"12\" r=\"1.2\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"4.5\" cy=\"17.5\" r=\"1.2\" fill=\"currentColor\" stroke=\"none\"/></svg></button><button type=\"button\" class=\"tc\" id=\"tocClose\" title=\"关闭目录\" aria-label=\"关闭目录\">✕</button></div></div><div class=\"tl\" id=\"tocList\"></div></div>\n\n  <div class=\"sheet-mask\" id=\"mask\"></div>\n  <div class=\"sheet\" id=\"sheet\"></div>\n  <div class=\"wh-lightbox\" id=\"whLightbox\" hidden><div class=\"wh-lb-bg\" id=\"lbBg\"></div><div class=\"wh-lb-top\"><span id=\"lbTitle\"></span><button type=\"button\" id=\"lbSave\">保存原图</button><button type=\"button\" id=\"lbClose\">关闭</button></div><div class=\"wh-lb-stage\" id=\"lbStage\"><img id=\"lbImg\" alt=\"\"></div><div class=\"wh-lb-nav\"><button type=\"button\" id=\"lbPrev\">‹ 上一张</button><button type=\"button\" id=\"lbNext\">下一张 ›</button></div></div>\n  <div class=\"toast\" id=\"toast\"></div></div>";
  var holder = document.createElement('div');
  holder.innerHTML = tpl;
  var node = holder.firstChild;
  if (node) { document.body.appendChild(node); }
})();

(function () {
  'use strict';
  var LS = 'abbeyroad.whisper.v1';
  var SERIF = '"Songti SC","STSongti-SC-Regular","Noto Serif CJK SC","Noto Serif SC","Source Han Serif SC","STZhongsong","STSong","SimSun","NSimSun",Georgia,serif';
  var UI_FONT_STACK = '"PingFang SC","HarmonyOS Sans SC","Source Han Sans SC","Noto Sans SC","Microsoft YaHei UI",system-ui,-apple-system,sans-serif';
  var DEFAULT_CARD_OPTS = {
    showDate: true,
    showTime: false,
    showFooter: false,
    showPersona: false,
    showComments: true,
    showMedia: true,
    ratio: 'auto',
    frame: false,
    renderMd: true
  };
  function cloneCardDefaults() {
    var out = {}, k;
    for (k in DEFAULT_CARD_OPTS) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_CARD_OPTS, k)) { out[k] = DEFAULT_CARD_OPTS[k]; }
    }
    return out;
  }
  function getCardOpts() {
    var base = cloneCardDefaults();
    var cur = (S && S.opts && S.opts.card && typeof S.opts.card === 'object') ? S.opts.card : null;
    if (cur) {
      var k;
      for (k in base) {
        if (Object.prototype.hasOwnProperty.call(cur, k) && cur[k] !== undefined) { base[k] = cur[k]; }
      }
    }
    if (base.ratio !== '3:4' && base.ratio !== '1:1') { base.ratio = 'auto'; }
    return base;
  }
  var PRESETS = {
    claudePaper: { name: 'Claude 纸', mode: 'paper', base: { dark: '#141413', light: '#faf9f5', mid: '#b0aea5', subtle: '#e8e6dc' }, accent: { a1: '#8DC6CD', a2: '#6a9bcc', a3: '#788c5d' } },
    claudeNight: { name: 'Claude 夜', mode: 'night', base: { dark: '#141413', light: '#faf9f5', mid: '#b0aea5', subtle: '#e8e6dc' }, accent: { a1: '#8DC6CD', a2: '#6a9bcc', a3: '#788c5d' } },
    oldPaper: { name: '旧纸感', mode: 'paper', base: { dark: '#2b2620', light: '#f4efe4', mid: '#8b7f6a', subtle: '#ddd2bd' }, accent: { a1: '#b4654a', a2: '#6a8fb0', a3: '#7d8f5d' } }
  };

  function p2(n) { return n < 10 ? '0' + n : '' + n; }
  function dkey(off) { var d = new Date(); d.setDate(d.getDate() - (off || 0)); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function nowAtSec() {
    var d = new Date();
    return dkey(0) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
  }
  function normAtSortKey(s) {
    var str = String(s || '').trim();
    return str.length === 16 ? (str + ':00') : str;
  }
  function fmtClockHM(atStr) { return String(atStr || '').slice(11, 16); }
  function fmtDateHM(atStr) { return String(atStr || '').slice(0, 16); }
  function fmtShortMDHM(atStr) {
    var s = String(atStr || '');
    return s.length >= 16 ? s.slice(5, 16) : s;
  }
  function uid(p) { return (p || 'x') + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) { h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; } return String(h); }
  function hexBytes(buf) {
    var b = new Uint8Array(buf), out = '';
    for (var i = 0; i < b.length; i++) { var v = b[i].toString(16); out += (v.length === 1 ? '0' : '') + v; }
    return out;
  }
  function hashPinSecure(pinStr) {
    if (window.crypto && crypto.subtle && crypto.subtle.digest && crypto.getRandomValues) {
      var salt = new Uint8Array(8);
      crypto.getRandomValues(salt);
      var saltHex = hexBytes(salt);
      var bytes = new TextEncoder().encode(saltHex + ':' + String(pinStr));
      return crypto.subtle.digest('SHA-256', bytes).then(function (dig) {
        return 'sha256$' + saltHex + '$' + hexBytes(dig);
      }).catch(function () { return hash(String(pinStr)); });
    }
    return Promise.resolve(hash(String(pinStr)));
  }
  function verifyPin(pinStr, storedHash) {
    if (!storedHash) { return Promise.resolve({ ok: false, legacy: false }); }
    var s = String(storedHash);
    if (s.indexOf('sha256$') === 0) {
      var parts = s.split('$');
      if (parts.length !== 3 || !(window.crypto && crypto.subtle && crypto.subtle.digest)) {
        return Promise.resolve({ ok: false, legacy: false });
      }
      var bytes = new TextEncoder().encode(parts[1] + ':' + String(pinStr));
      return crypto.subtle.digest('SHA-256', bytes).then(function (dig) {
        return { ok: hexBytes(dig) === parts[2], legacy: false };
      }).catch(function () { return { ok: false, legacy: false }; });
    }
    return Promise.resolve({ ok: hash(String(pinStr)) === s, legacy: true });
  }
  function stampNow(rec) {
    if (!rec) { return rec; }
    var ms = Date.now();
    rec.updatedMs = ms;
    rec.updatedAt = new Date(ms).toISOString();
    return rec;
  }
  function parseTimeMs(s) {
    if (typeof s === 'number' && isFinite(s)) { return s; }
    if (!s) { return 0; }
    var str = String(s).trim();
    if (!str) { return 0; }
    if (/^\d+$/.test(str)) { return Number(str) || 0; }
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(str);
    if (m) {
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0)).getTime() || 0;
    }
    var t = Date.parse(str);
    return isNaN(t) ? 0 : t;
  }
  function stampMs(rec) {
    if (!rec) { return 0; }
    if (typeof rec.updatedMs === 'number' && isFinite(rec.updatedMs)) { return rec.updatedMs; }
    return Math.max(parseTimeMs(rec.updatedAt), parseTimeMs(rec.deletedAt), parseTimeMs(rec.at));
  }
  function addTombstone(entity, id, ms) {
    if (!S || !id) { return; }
    S.tombstones = S.tombstones || [];
    var now = ms || Date.now();
    for (var i = 0; i < S.tombstones.length; i++) {
      var tb = S.tombstones[i];
      if (tb && tb.entity === entity && tb.id === id) {
        if ((Number(tb.deletedMs) || 0) < now) { tb.deletedMs = now; }
        return;
      }
    }
    S.tombstones.push({ entity: entity, id: id, deletedMs: now });
    pruneTombstones();
  }
  function pruneTombstones() {
    if (!S || !Array.isArray(S.tombstones)) { return; }
    var cutoff = Date.now() - 180 * 86400000;
    S.tombstones = S.tombstones.filter(function (t) { return t && t.id && (Number(t.deletedMs) || 0) >= cutoff; });
    if (S.tombstones.length > 2000) {
      S.tombstones.sort(function (a, b) { return (Number(b.deletedMs) || 0) - (Number(a.deletedMs) || 0); });
      S.tombstones = S.tombstones.slice(0, 2000);
    }
  }
  function aliveBooks() {
    return (S && Array.isArray(S.books)) ? S.books.filter(function (b) { return b && !b.deletedAt; }) : [];
  }
  function visibleBooks() {
    return aliveBooks().filter(function (b) { return session.secretUnlocked || !b.hidden; });
  }
  function bookByIdAny(id) {
    if (!S || !Array.isArray(S.books)) { return null; }
    for (var i = 0; i < S.books.length; i++) { if (S.books[i] && S.books[i].id === id) { return S.books[i]; } }
    return null;
  }

  function seed() {
    return {
      books: [],
      personas: [],
      entries: [],
      tombstones: [],
      theme: (function () { var t = JSON.parse(JSON.stringify(PRESETS.claudePaper)); t.mode = 'app'; t.name = 'claudePaper'; return t; })(),
      opts: { layout: 'A', grouped: true, filter: 'all', shelf: 'hero', menu: 'grid', composer: 'sheet', sort: 'recent', enterFx: true, font: 'ui', copyWithMeta: false, dblTapAction: 'edit', mdEnabled: true, mdToolbar: true, blurOnHide: true, card: cloneCardDefaults() },
      lock: { enabled: true, hash: '', bio: true, optional: true },
      last: { view: 'shelf', bid: '' }
    };
  }
  /* ── 加密存储 ───────────────────────────────────────────
     整份 JSON 用 AES-GCM 加密后落盘；密钥为设备随机 256bit（只在这台设备上），
     PIN 不参与派生 —— 忘记 PIN 可以清 PIN 恢复，数据不丢。
     旧版明文（abbeyroad.whisper.v1）首次启动自动迁移并删除。
     ──────────────────────────────────────────────────── */
  var S = null;
  var ready = false;
  var corruptLocked = false;
  var saveGen = 0;
  var writeChain = Promise.resolve();
  var waiters = [];
  var LS_ENC = LS + '.enc';
  var LS_KEY = 'abbeyroad.whisper.key';
  function whenReady(fn) { if (ready) { try { fn(); } catch (e) { } } else { waiters.push(fn); } }
  function fireReady() {
    ready = true;
    var q = waiters.slice(); waiters.length = 0;
    for (var i = 0; i < q.length; i++) { try { q[i](); } catch (e) { } }
  }
  function b64(buf) {
    var b = new Uint8Array(buf), s2 = '';
    for (var i = 0; i < b.length; i++) { s2 += String.fromCharCode(b[i]); }
    return btoa(s2);
  }
  function unb64(str) {
    var raw = atob(str), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) { out[i] = raw.charCodeAt(i); }
    return out;
  }
  var keyPromise = null;
  function getKey() {
    if (keyPromise) { return keyPromise; }
    keyPromise = new Promise(function (resolve, reject) {
      if (!(window.crypto && crypto.subtle)) { reject(new Error('no webcrypto')); return; }
      var raw = null;
      try { var stored = localStorage.getItem(LS_KEY); if (stored) { raw = unb64(stored); } } catch (e) { }
      if (!raw || raw.length !== 32) {
        raw = new Uint8Array(32);
        crypto.getRandomValues(raw);
        try { localStorage.setItem(LS_KEY, b64(raw)); } catch (e2) { }
      }
      crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']).then(resolve, reject);
    });
    return keyPromise;
  }
  function encryptText(txt) {
    return getKey().then(function (key) {
      var iv = new Uint8Array(12);
      crypto.getRandomValues(iv);
      var data = new TextEncoder().encode(txt);
      return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, data).then(function (ct) {
        return b64(iv) + '.' + b64(ct);
      });
    });
  }
  function decryptText(packed) {
    return getKey().then(function (key) {
      var parts = String(packed).split('.');
      if (parts.length !== 2) { throw new Error('bad blob'); }
      var iv = unb64(parts[0]);
      var ct = unb64(parts[1]);
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct).then(function (pt) {
        return new TextDecoder().decode(pt);
      });
    });
  }
  function readRaw() {
    try { return localStorage.getItem(LS_ENC); } catch (e) { return null; }
  }
  function readLegacy() {
    try { return localStorage.getItem(LS); } catch (e) { return null; }
  }
  function writeEncQueue(jsonStr, clearLegacy) {
    writeChain = writeChain.then(function () {
      return encryptText(jsonStr).then(function (blob) {
        try {
          localStorage.setItem(LS_ENC, blob);
          if (clearLegacy) { localStorage.removeItem(LS); }
        } catch (e) { }
      });
    }).catch(function () { });
    return writeChain;
  }
  function load() {
    return new Promise(function (resolve) {
      var finish = function (d) { S = normalize(d || seed()); try { applyTheme(); applyAppHeat(); } catch (eInit) { } fireReady(); resolve(S); };
      var enc = readRaw();
      if (enc) {
        decryptText(enc).then(function (txt) {
          var d = null; try { d = JSON.parse(txt); } catch (e) { d = null; }
          if (!d || typeof d !== 'object') {
            corruptLocked = true;
            finish(null);
            return;
          }
          corruptLocked = false;
          finish(d);
        }).catch(function () {
          /* 本地存在密文但无法解密：锁死写盘，绝不覆盖原密文 */
          corruptLocked = true;
          finish(null);
        });
        return;
      }
      var legacy = readLegacy();
      if (legacy) {
        var d2 = null; try { d2 = JSON.parse(legacy); } catch (e2) { d2 = null; }
        corruptLocked = false;
        S = normalize(d2 || seed());
        writeEncQueue(JSON.stringify(S), true).then(function () {
          fireReady(); resolve(S);
        }, function () { fireReady(); resolve(S); });
        return;
      }
      corruptLocked = false;
      finish(null);
    });
  }
  function save() {
    if (!ready || !S || corruptLocked) { return; }
    saveGen++;
    S.syncDirty = true;
    scheduleBlobSync();
    writeEncQueue(JSON.stringify(S), true);
  }
  function normalize(d) {
    var def = { opts: { layout: 'A', grouped: true, filter: 'all', shelf: 'hero', menu: 'grid', composer: 'sheet', sort: 'recent', enterFx: true, font: 'ui', copyWithMeta: false, dblTapAction: 'edit', mdEnabled: true, mdToolbar: true, blurOnHide: true, card: cloneCardDefaults() } }, k;
    d.books = Array.isArray(d.books) ? d.books : [];
    d.entries = Array.isArray(d.entries) ? d.entries : [];
    d.personas = Array.isArray(d.personas) ? d.personas : [];
    d.tombstones = Array.isArray(d.tombstones) ? d.tombstones : [];
    var o = d.opts || {};
    for (k in def.opts) { if (o[k] === undefined) { o[k] = def.opts[k]; } }
    if (!o.card || typeof o.card !== 'object') {
      o.card = cloneCardDefaults();
    } else {
      for (k in DEFAULT_CARD_OPTS) {
        if (Object.prototype.hasOwnProperty.call(DEFAULT_CARD_OPTS, k) && o.card[k] === undefined) {
          o.card[k] = DEFAULT_CARD_OPTS[k];
        }
      }
      if (o.card.ratio !== '3:4' && o.card.ratio !== '1:1') { o.card.ratio = 'auto'; }
    }
    if (['edit', 'comment', 'copy', 'menu', 'off'].indexOf(o.dblTapAction) < 0) { o.dblTapAction = 'edit'; }
    d.opts = o;
    if (!d.theme || !d.theme.base || !d.theme.accent) {
      d.theme = { mode: (d.theme && d.theme.mode) || 'app', base: { dark: '#141413', light: '#faf9f5', mid: '#b0aea5', subtle: '#e8e6dc' }, accent: { a1: '#8DC6CD', a2: '#6a9bcc', a3: '#788c5d' } };
    }
    if (!d.lock) { d.lock = { enabled: true, hash: '', bio: true, optional: true }; }
    if (!d.last) { d.last = { view: 'shelf', bid: '' }; }
    return d;
  }
  load();
  var themeBound = false;
  function bindThemeWatch() {
    if (themeBound) { return; }
    themeBound = true;
    try {
      var mo = new MutationObserver(function () { try { applyTheme(); } catch (e0) { } });
      mo.observe(document.body, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    } catch (e1) { }
    if (window.matchMedia) {
      try {
        var mq = window.matchMedia('(prefers-color-scheme: dark)');
        var fn = function () { try { applyTheme(); } catch (e2) { } };
        if (mq.addEventListener) { mq.addEventListener('change', fn); } else if (mq.addListener) { mq.addListener(fn); }
      } catch (e3) { }
    }
  }

  var $ = function (id) { return document.getElementById(id); };
  var stage = $('whRoot');
  var session = { unlocked: false, secretUnlocked: false };

  /* ── 图片附件：本机存原图（IndexedDB 设备加密，超过 15MB 自动压缩），列表渲染 640px 轻量缩略图，灯箱看原图 ── */
  var mediaCache = {};
  var mediaCacheOrder = [];
  var mediaThumbCache = {};
  var mediaFullUrls = {};
  var memMediaDb = {};
  var mediaIdbPromise = null;
  var MAX_LOCAL_IMAGE_BYTES = 15 * 1024 * 1024;
  var OVERSIZE_TARGET_DATAURL_LEN = 12 * 1024 * 1024;
  var MAX_MEDIA_PER_ENTRY = 4;
  var THUMB_ID_PREFIX = 'thumb:';
  var MEDIA_CACHE_LIMIT = 16;

  function openMediaDb() {
    if (typeof indexedDB === 'undefined') { return Promise.resolve(null); }
    if (mediaIdbPromise) { return mediaIdbPromise; }
    mediaIdbPromise = new Promise(function (resolve) {
      try {
        var req = indexedDB.open('abbeyroad_whisper_media', 1);
        req.onupgradeneeded = function () {
          try {
            var db = req.result;
            if (!db.objectStoreNames.contains('media')) {
              db.createObjectStore('media', { keyPath: 'id' });
            }
          } catch (eUp) { }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (eOpen) { resolve(null); }
    });
    return mediaIdbPromise;
  }

  function idbGetMediaRaw(id) {
    return openMediaDb().then(function (db) {
      if (!db) { return memMediaDb[id] || null; }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction('media', 'readonly');
          var st = tx.objectStore('media');
          var req = st.get(id);
          req.onsuccess = function () { resolve(req.result || memMediaDb[id] || null); };
          req.onerror = function () { resolve(memMediaDb[id] || null); };
        } catch (eG) { resolve(memMediaDb[id] || null); }
      });
    });
  }

  function idbPutMediaRaw(rec) {
    memMediaDb[rec.id] = rec;
    return openMediaDb().then(function (db) {
      if (!db) { return true; }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction('media', 'readwrite');
          tx.objectStore('media').put(rec);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (eP) { resolve(false); }
      });
    });
  }

  function idbDelMediaRaw(id) {
    delete memMediaDb[id];
    return openMediaDb().then(function (db) {
      if (!db) { return true; }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction('media', 'readwrite');
          tx.objectStore('media').delete(id);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (eD) { resolve(false); }
      });
    });
  }

  function dataUrlToObjUrl(dataUrl) {
    if (!dataUrl || typeof URL === 'undefined' || !URL.createObjectURL || typeof Blob === 'undefined' || typeof atob === 'undefined') {
      return dataUrl;
    }
    try {
      var comma = dataUrl.indexOf(',');
      if (comma < 0 || dataUrl.indexOf('data:') !== 0) { return dataUrl; }
      var head = dataUrl.slice(5, comma);
      var mime = head.split(';')[0] || 'image/png';
      var bin = atob(dataUrl.slice(comma + 1));
      var len = bin.length;
      var bytes = new Uint8Array(len);
      for (var i = 0; i < len; i++) { bytes[i] = bin.charCodeAt(i); }
      return URL.createObjectURL(new Blob([bytes], { type: mime }));
    } catch (eU) { return dataUrl; }
  }

  function revokeMediaUrls(id) {
    if (!id) { return; }
    if (typeof URL !== 'undefined' && URL.revokeObjectURL) {
      if (mediaThumbCache[id] && mediaThumbCache[id].url && mediaThumbCache[id].url.indexOf('blob:') === 0) {
        try { URL.revokeObjectURL(mediaThumbCache[id].url); } catch (e1) { }
      }
      if (mediaFullUrls[id] && mediaFullUrls[id].indexOf('blob:') === 0) {
        try { URL.revokeObjectURL(mediaFullUrls[id]); } catch (e2) { }
      }
    }
    delete mediaThumbCache[id];
    delete mediaFullUrls[id];
  }

  function cacheFullMediaRec(id, rec) {
    if (!id || !rec) { return; }
    var idx = mediaCacheOrder.indexOf(id);
    if (idx >= 0) { mediaCacheOrder.splice(idx, 1); }
    mediaCacheOrder.push(id);
    mediaCache[id] = rec;
    while (mediaCacheOrder.length > MEDIA_CACHE_LIMIT) {
      var evictId = mediaCacheOrder.shift();
      if (evictId && evictId !== id) { delete mediaCache[evictId]; }
    }
  }

  function getFullMediaUrl(id, rec) {
    if (!rec || !rec.dataUrl) { return ''; }
    if (mediaFullUrls[id]) { return mediaFullUrls[id]; }
    var u = dataUrlToObjUrl(rec.dataUrl);
    mediaFullUrls[id] = u;
    return u;
  }

  function buildMediaThumbDataUrl(dataUrl) {
    if (!dataUrl || typeof Image === 'undefined' || typeof document === 'undefined') {
      return Promise.resolve({ dataUrl: dataUrl, w: 0, h: 0 });
    }
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try {
          var nw = img.naturalWidth || 0, nh = img.naturalHeight || 0;
          if (nw <= 640 && nh <= 640 && dataUrl.length <= 120000) {
            resolve({ dataUrl: dataUrl, w: nw, h: nh });
            return;
          }
          var scale = Math.min(1, 640 / Math.max(1, Math.max(nw, nh)));
          var tw = Math.max(1, Math.round(nw * scale));
          var th = Math.max(1, Math.round(nh * scale));
          var cv = document.createElement('canvas');
          var ctx = cv && cv.getContext ? cv.getContext('2d') : null;
          if (!ctx) { resolve({ dataUrl: dataUrl, w: nw, h: nh }); return; }
          cv.width = tw; cv.height = th;
          var out = '';
          try {
            ctx.clearRect(0, 0, tw, th);
            ctx.drawImage(img, 0, 0, tw, th);
            out = cv.toDataURL('image/webp', 0.78);
          } catch (eW) { out = ''; }
          if (!out || out.indexOf('data:image/webp') !== 0) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, tw, th);
            ctx.drawImage(img, 0, 0, tw, th);
            try { out = cv.toDataURL('image/jpeg', 0.78); } catch (eJ) { out = ''; }
          }
          resolve({ dataUrl: out || dataUrl, w: tw, h: th });
        } catch (eT) { resolve({ dataUrl: dataUrl, w: 0, h: 0 }); }
      };
      img.onerror = function () { resolve({ dataUrl: dataUrl, w: 0, h: 0 }); };
      img.src = dataUrl;
    });
  }

  function saveMediaThumb(id, thumbDataUrl, w, h) {
    if (!id || !thumbDataUrl) { return Promise.resolve(null); }
    if (mediaThumbCache[id] && mediaThumbCache[id].url && mediaThumbCache[id].url.indexOf('blob:') === 0 && typeof URL !== 'undefined' && URL.revokeObjectURL) {
      try { URL.revokeObjectURL(mediaThumbCache[id].url); } catch (eR) { }
    }
    var item = { dataUrl: thumbDataUrl, url: dataUrlToObjUrl(thumbDataUrl), w: w || 0, h: h || 0 };
    mediaThumbCache[id] = item;
    var rawJson = JSON.stringify({ id: id, dataUrl: thumbDataUrl, w: item.w, h: item.h });
    var dbKey = THUMB_ID_PREFIX + id;
    return encryptText(rawJson).then(function (encBlob) {
      return idbPutMediaRaw({ id: dbKey, enc: encBlob }).then(function () { return item; });
    }, function () {
      return idbPutMediaRaw({ id: dbKey, plain: rawJson }).then(function () { return item; });
    });
  }

  function loadMediaThumb(id) {
    if (!id) { return Promise.resolve(null); }
    if (mediaThumbCache[id] && mediaThumbCache[id].url) { return Promise.resolve(mediaThumbCache[id]); }
    return idbGetMediaRaw(THUMB_ID_PREFIX + id).then(function (row) {
      if (row) {
        var decPromise = row.plain ? Promise.resolve(row.plain)
          : (row.enc ? decryptText(row.enc).catch(function () { return ''; }) : Promise.resolve(''));
        return decPromise.then(function (txt) {
          if (txt) {
            try {
              var tr = JSON.parse(txt);
              if (tr && tr.dataUrl) {
                var item = { dataUrl: tr.dataUrl, url: dataUrlToObjUrl(tr.dataUrl), w: tr.w || 0, h: tr.h || 0 };
                mediaThumbCache[id] = item;
                return item;
              }
            } catch (eP) { }
          }
          return null;
        });
      }
      return null;
    }).then(function (hit) {
      if (hit) { return hit; }
      return loadMediaLocal(id).then(function (rec) {
        if (!rec || !rec.dataUrl) { return null; }
        return buildMediaThumbDataUrl(rec.dataUrl).then(function (tb) {
          return saveMediaThumb(id, tb.dataUrl, tb.w || rec.w, tb.h || rec.h);
        });
      });
    });
  }

  function clearAllMediaLocal() {
    Object.keys(mediaThumbCache).forEach(revokeMediaUrls);
    Object.keys(mediaFullUrls).forEach(revokeMediaUrls);
    mediaCache = {};
    mediaCacheOrder = [];
    mediaThumbCache = {};
    mediaFullUrls = {};
    memMediaDb = {};
    return openMediaDb().then(function (db) {
      if (!db) { return true; }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction('media', 'readwrite');
          tx.objectStore('media').clear();
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (eC) { resolve(false); }
      });
    });
  }

  function saveMediaLocal(id, rec) {
    cacheFullMediaRec(id, rec);
    if (mediaFullUrls[id] && mediaFullUrls[id].indexOf('blob:') === 0 && typeof URL !== 'undefined' && URL.revokeObjectURL) {
      try { URL.revokeObjectURL(mediaFullUrls[id]); } catch (eR) { }
    }
    delete mediaFullUrls[id];
    var rawJson = JSON.stringify(rec);
    var saveFull = encryptText(rawJson).then(function (encBlob) {
      return idbPutMediaRaw({ id: id, enc: encBlob });
    }, function () {
      return idbPutMediaRaw({ id: id, plain: rawJson });
    });
    var saveThumb = (rec && rec.dataUrl)
      ? buildMediaThumbDataUrl(rec.dataUrl).then(function (tb) {
          return saveMediaThumb(id, tb.dataUrl, tb.w || rec.w, tb.h || rec.h);
        }).catch(function () { return null; })
      : Promise.resolve(null);
    return Promise.all([saveFull, saveThumb]).then(function () { return rec; });
  }

  function loadMediaLocal(id) {
    if (!id) { return Promise.resolve(null); }
    if (mediaCache[id]) { return Promise.resolve(mediaCache[id]); }
    return idbGetMediaRaw(id).then(function (row) {
      if (!row) { return null; }
      if (row.plain) {
        try { var r0 = JSON.parse(row.plain); cacheFullMediaRec(id, r0); return r0; } catch (e0) { return null; }
      }
      if (!row.enc) { return null; }
      return decryptText(row.enc).then(function (txt) {
        var r = JSON.parse(txt);
        cacheFullMediaRec(id, r);
        return r;
      }, function () { return null; });
    });
  }

  function deleteMediaLocal(id) {
    delete mediaCache[id];
    var idx = mediaCacheOrder.indexOf(id);
    if (idx >= 0) { mediaCacheOrder.splice(idx, 1); }
    revokeMediaUrls(id);
    return Promise.all([idbDelMediaRaw(id), idbDelMediaRaw(THUMB_ID_PREFIX + id)]);
  }

  function measureDataUrl(dataUrl) {
    return new Promise(function (resolve) {
      if (typeof Image === 'undefined') { resolve({ w: 0, h: 0 }); return; }
      var img = new Image();
      img.onload = function () { resolve({ w: img.naturalWidth || 0, h: img.naturalHeight || 0 }); };
      img.onerror = function () { resolve({ w: 0, h: 0 }); };
      img.src = dataUrl;
    });
  }

  function calcAspectScaleDims(nw, nh, longSideCap, shortSideCap, maxPixels, maxCanvasDim) {
    var w = Math.max(1, nw || 1), h = Math.max(1, nh || 1);
    var shortSide = Math.min(w, h), longSide = Math.max(w, h);
    var ratio = longSide / Math.max(1, shortSide);
    var sc = 1;
    if (ratio > 2) {
      if (shortSideCap > 0) { sc = Math.min(sc, shortSideCap / shortSide); }
      if (maxPixels > 0) { sc = Math.min(sc, Math.sqrt(maxPixels / (w * h))); }
      if (maxCanvasDim > 0) { sc = Math.min(sc, maxCanvasDim / longSide); }
    } else {
      if (longSideCap > 0) { sc = Math.min(sc, longSideCap / longSide); }
      if (maxPixels > 0) { sc = Math.min(sc, Math.sqrt(maxPixels / (w * h))); }
    }
    return {
      w: Math.max(1, Math.round(w * sc)),
      h: Math.max(1, Math.round(h * sc))
    };
  }

  function compressOversizeLocalImage(file) {
    return new Promise(function (resolve, reject) {
      if (typeof Image === 'undefined' || typeof document === 'undefined') {
        reject(new Error('当前环境不支持压缩超大图片'));
        return;
      }
      var objUrl = '';
      var loadSrcPromise;
      if (typeof URL !== 'undefined' && URL.createObjectURL) {
        try { objUrl = URL.createObjectURL(file); } catch (eU) { objUrl = ''; }
      }
      if (objUrl) {
        loadSrcPromise = Promise.resolve(objUrl);
      } else {
        loadSrcPromise = new Promise(function (res2, rej2) {
          var fr = new FileReader();
          fr.onload = function () { res2(String(fr.result || '')); };
          fr.onerror = function () { rej2(new Error('读取图片失败')); };
          fr.readAsDataURL(file);
        });
      }
      loadSrcPromise.then(function (srcUrl) {
        var img = new Image();
        function freeUrl() {
          if (objUrl && typeof URL !== 'undefined' && URL.revokeObjectURL) {
            try { URL.revokeObjectURL(objUrl); } catch (eR) { }
            objUrl = '';
          }
        }
        img.onload = function () {
          try {
            var nw = img.naturalWidth || 1600;
            var nh = img.naturalHeight || 1200;
            freeUrl();
            var steps = [
              { side: 3200, shortSide: 1440, pixels: 6000000, maxDim: 12000, mime: 'image/webp', q: 0.90 },
              { side: 2560, shortSide: 1280, pixels: 4500000, maxDim: 11000, mime: 'image/jpeg', q: 0.88 },
              { side: 2048, shortSide: 1080, pixels: 3600000, maxDim: 9600, mime: 'image/jpeg', q: 0.82 },
              { side: 1600, shortSide: 900, pixels: 2800000, maxDim: 8192, mime: 'image/jpeg', q: 0.76 },
              { side: 1280, shortSide: 720, pixels: 2000000, maxDim: 7200, mime: 'image/jpeg', q: 0.68 }
            ];
            var best = null;
            for (var i = 0; i < steps.length; i++) {
              var st = steps[i];
              var dim = calcAspectScaleDims(nw, nh, st.side, st.shortSide, st.pixels, st.maxDim);
              var tw = dim.w, th = dim.h;
              var cv = document.createElement('canvas');
              var ctx = cv && cv.getContext ? cv.getContext('2d') : null;
              if (!ctx) { continue; }
              cv.width = tw; cv.height = th;
              if (st.mime === 'image/jpeg') {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, tw, th);
              } else {
                ctx.clearRect(0, 0, tw, th);
              }
              ctx.drawImage(img, 0, 0, tw, th);
              var outUrl = '';
              try { outUrl = cv.toDataURL(st.mime, st.q); } catch (eD) { outUrl = ''; }
              if (!outUrl || outUrl.indexOf('data:' + st.mime) !== 0) { continue; }
              var cand = { dataUrl: outUrl, w: tw, h: th, mime: st.mime, size: outUrl.length };
              if (!best || cand.size < best.size) { best = cand; }
              if (cand.size <= OVERSIZE_TARGET_DATAURL_LEN) { best = cand; break; }
            }
            if (!best) { reject(new Error('图片压缩失败')); return; }
            var id = uid('m');
            var rec = {
              id: id,
              dataUrl: best.dataUrl,
              w: best.w,
              h: best.h,
              mime: best.mime,
              size: best.size,
              orig: false,
              compressed: true,
              updatedMs: Date.now()
            };
            saveMediaLocal(id, rec).then(function () {
              resolve({ id: id, w: best.w, h: best.h, mime: best.mime, size: best.size });
            }, reject);
          } catch (eC) {
            freeUrl();
            reject(new Error((eC && eC.message) || '图片压缩失败'));
          }
        };
        img.onerror = function () {
          freeUrl();
          reject(new Error('图片解码失败'));
        };
        img.src = srcUrl;
      }, reject);
    });
  }

  function readImageFileOriginal(file) {
    return new Promise(function (resolve, reject) {
      if (!file) { reject(new Error('空文件')); return; }
      if (file.size && file.size > MAX_LOCAL_IMAGE_BYTES) {
        compressOversizeLocalImage(file).then(resolve, reject);
        return;
      }
      var fr = new FileReader();
      fr.onload = function () {
        var dataUrl = String(fr.result || '');
        if (dataUrl.indexOf('data:image/') !== 0) {
          reject(new Error('不是有效的图片格式:/'));
          return;
        }
        measureDataUrl(dataUrl).then(function (dim) {
          var id = uid('m');
          var rec = {
            id: id,
            dataUrl: dataUrl,
            w: dim.w,
            h: dim.h,
            mime: file.type || 'image/png',
            size: file.size || dataUrl.length,
            orig: true,
            updatedMs: Date.now()
          };
          saveMediaLocal(id, rec).then(function () {
            resolve({ id: id, w: dim.w, h: dim.h, mime: rec.mime, size: rec.size });
          });
        });
      };
      fr.onerror = function () { reject(new Error('读取图片失败')); };
      fr.readAsDataURL(file);
    });
  }

  var TARGET_MEDIA_DATAURL_LEN = 480000;
  var mediaPulling = {};

  function compressMediaForCloud(rec) {
    if (!rec || !rec.dataUrl) { return Promise.reject(new Error('图片数据无效')); }
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      if (String(rec.dataUrl).length > TARGET_MEDIA_DATAURL_LEN) {
        return Promise.reject(new Error('当前环境不支持图片压缩'));
      }
      return Promise.resolve(rec);
    }
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var nw = img.naturalWidth || rec.w || 1280;
          var nh = img.naturalHeight || rec.h || 960;
          var steps = [
            { side: 1280, shortSide: 1080, pixels: 2600000, maxDim: 8192, mime: 'image/webp', q: 0.80 },
            { side: 1280, shortSide: 1080, pixels: 2400000, maxDim: 8192, mime: 'image/jpeg', q: 0.78 },
            { side: 1280, shortSide: 960, pixels: 2000000, maxDim: 7200, mime: 'image/jpeg', q: 0.60 },
            { side: 1024, shortSide: 900, pixels: 1600000, maxDim: 6400, mime: 'image/webp', q: 0.70 },
            { side: 1024, shortSide: 820, pixels: 1400000, maxDim: 6000, mime: 'image/jpeg', q: 0.55 },
            { side: 800, shortSide: 720, pixels: 1100000, maxDim: 5200, mime: 'image/jpeg', q: 0.48 },
            { side: 640, shortSide: 640, pixels: 800000, maxDim: 4096, mime: 'image/jpeg', q: 0.38 }
          ];
          var best = null;
          for (var si = 0; si < steps.length; si++) {
            var st = steps[si];
            var dim = calcAspectScaleDims(nw, nh, st.side, st.shortSide, st.pixels, st.maxDim);
            var tw = dim.w, th = dim.h;
            var cv = document.createElement('canvas');
            if (!cv || !cv.getContext) {
              if (String(rec.dataUrl).length <= TARGET_MEDIA_DATAURL_LEN) { resolve(rec); return; }
              reject(new Error('当前环境不支持图片压缩'));
              return;
            }
            cv.width = tw; cv.height = th;
            var ctx = cv.getContext('2d');
            if (!ctx) { continue; }
            if (st.mime === 'image/jpeg') {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, tw, th);
            } else {
              ctx.clearRect(0, 0, tw, th);
            }
            ctx.drawImage(img, 0, 0, tw, th);
            var outUrl = '';
            try { outUrl = cv.toDataURL(st.mime, st.q); } catch (eW) { outUrl = ''; }
            if (!outUrl || outUrl.indexOf('data:' + st.mime) !== 0) { continue; }
            var cand = {
              id: rec.id,
              dataUrl: outUrl,
              w: tw,
              h: th,
              mime: st.mime,
              size: outUrl.length,
              compressed: true,
              updatedMs: rec.updatedMs || Date.now()
            };
            if (!best || cand.size < best.size) { best = cand; }
            if (cand.size <= TARGET_MEDIA_DATAURL_LEN) { resolve(cand); return; }
          }
          if (best && best.size <= 680000) { resolve(best); return; }
          reject(new Error('图片压缩后仍超出云同步体积上限'));
        } catch (eC) {
          reject(new Error((eC && eC.message) || '图片压缩失败'));
        }
      };
      img.onerror = function () { reject(new Error('图片解码失败，无法压缩上传')); };
      img.src = rec.dataUrl;
    });
  }

  function hexToRgba(hex, a, fallback) {
    var h = String(hex || '').trim().replace('#', '');
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    if (!/^[0-9a-fA-F]{6}$/.test(h)) { return fallback || ('rgba(141,198,205,' + a + ')'); }
    return 'rgba(' + parseInt(h.slice(0, 2), 16) + ',' + parseInt(h.slice(2, 4), 16) + ',' + parseInt(h.slice(4, 6), 16) + ',' + a + ')';
  }

  /* ── 主题 ── */
  function applyFont() {
    if (!S || !stage) { return; }
    var f = (S.opts && S.opts.font === 'serif') ? 'serif' : 'ui';
    stage.setAttribute('data-font', f);
  }
  function applyTheme() {
    if (!S) { return; }
    applyFont();
    var t = S.theme || PRESETS.claudePaper;
    var mode = t.mode || 'app';
    if (mode === 'app') {
      var at = 'light';
      try {
        var bt = document.body.getAttribute('data-theme');
        if (bt === 'dark' || bt === 'light') { at = bt; }
      } catch (e0) { }
      try {
        var ap = (window.AR && AR.Store && AR.Store.get) ? ((AR.Store.get().settings || {}).appearance || null) : null;
        if (ap && ap.theme) { at = ap.theme === 'system' ? 'system' : ap.theme; }
      } catch (e1) { }
      if (at === 'system') {
        mode = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'night' : 'paper';
      } else {
        mode = at === 'dark' ? 'night' : 'paper';
      }
    }
    var night = mode === 'night';
    var bg = night ? t.base.dark : t.base.light;
    var fg = night ? t.base.light : t.base.dark;
    var subtle = night ? 'rgba(250,249,245,.10)' : t.base.subtle;
    stage.style.setProperty('--w-bg', bg);
    stage.style.setProperty('--w-fg', fg);
    stage.style.setProperty('--w-mid', t.base.mid);
    stage.style.setProperty('--w-subtle', subtle);
    stage.style.setProperty('--w-a1', t.accent.a1);
    stage.style.setProperty('--w-a2', t.accent.a2);
    stage.style.setProperty('--w-a3', t.accent.a3);
    stage.style.setProperty('--w-a1-10', hexToRgba(t.accent.a1, 0.10));
    stage.style.setProperty('--w-a1-22', hexToRgba(t.accent.a1, 0.22));
    stage.style.setProperty('--w-a1-26', hexToRgba(t.accent.a1, 0.26));
    stage.style.setProperty('--w-danger', night ? '#e57368' : '#b93c30');
  }

  /* ── 单色线性 SVG 图标（Windows / Android 外观一致） ── */
  var WH_ICONS = {
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    comment: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    persona: '<circle cx="12" cy="8" r="4"/><path d="M4 20c0-3.3 3.6-6 8-6s8 2.7 8 6"/>',
    move: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
    'export': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
    'import': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    toc: '<path d="M4 6h16M4 12h10M4 18h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/>',
    sort: '<path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    palette: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" fill-opacity=".28"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'
  };
  function svgIco(name) {
    var b = WH_ICONS[name] || '';
    return '<svg class="wh-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + b + '</svg>';
  }
  if ($('cImgBtn')) { $('cImgBtn').innerHTML = svgIco('image') + '<span>添加图片</span>'; }

  /* ── 屏幕 ── */
  var SC = { lock: 's-lock', shelf: 's-shelf', whisper: 's-whisper', composer: 's-composer', search: 's-search', recall: 's-recall', trash: 's-trash' };
  function show(name) {
    var rt = $('whRoot');
    if (rt) {
      rt.classList.remove('wh-sheet-only');
      rt.removeAttribute('hidden');
      document.body.classList.add('wh-open');
    }
    Object.keys(SC).forEach(function (k) {
      var el = $(SC[k]);
      if (k === name) { el.hidden = false; el.classList.remove('in'); void el.offsetWidth; el.classList.add('in'); }
      else { el.hidden = true; el.classList.remove('in'); }
    });
  }
  function toast(m) {
    var rt = $('whRoot');
    var t = $('toast');
    if (t && rt && !rt.hasAttribute('hidden') && !rt.classList.contains('wh-sheet-only')) {
      t.innerHTML = '';
      t.textContent = m;
      t.classList.add('on');
      clearTimeout(toast._t);
      toast._t = setTimeout(function () { t.classList.remove('on'); }, 1600);
      return;
    }
    if (window.AR && AR.UI && AR.UI.toast) { AR.UI.toast(m); }
  }
  function toastAction(m, label, cb) {
    var t = $('toast');
    if (!t) { return; }
    t.innerHTML = '';
    t.appendChild(document.createTextNode(m));
    var b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'margin-left:10px;border:0;background:transparent;color:var(--w-a1);font:inherit;font-size:12px;font-weight:600;text-decoration:underline;cursor:pointer';
    b.onclick = function (ev) { ev.stopPropagation(); try { cb(); } catch (e) { } t.classList.remove('on'); };
    t.appendChild(b);
    t.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('on'); }, 3500);
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  /* ── Markdown 解析、安全渲染与去符号 ── */
  function cloneRunFlags(flags, text) {
    return {
      text: text,
      bold: !!(flags && flags.bold),
      italic: !!(flags && flags.italic),
      strike: !!(flags && flags.strike),
      hl: !!(flags && flags.hl),
      code: !!(flags && flags.code)
    };
  }
  function parseMdStyledText(str, flags, depth) {
    var out = [];
    if (!str) { return out; }
    if ((depth || 0) >= 3) { out.push(cloneRunFlags(flags, str)); return out; }
    var pos = 0;
    var pats = [
      { kind: 'bi', open: '***', close: '***', bold: true, italic: true },
      { kind: 'b', open: '**', close: '**', bold: true },
      { kind: 'b2', open: '__', close: '__', bold: true },
      { kind: 'hl', open: '==', close: '==', hl: true },
      { kind: 's', open: '~~', close: '~~', strike: true },
      { kind: 'i', open: '*', close: '*', italic: true }
    ];
    while (pos < str.length) {
      var bestIdx = -1, bestEnd = -1, bestPat = null;
      for (var pi = 0; pi < pats.length; pi++) {
        var pat = pats[pi];
        var searchFrom = pos;
        while (searchFrom < str.length) {
          var oi = str.indexOf(pat.open, searchFrom);
          if (oi < 0) { break; }
          if (bestIdx >= 0 && oi >= bestIdx) { break; }
          if (pat.open === '*' && str.charAt(oi + 1) === '*') {
            searchFrom = oi + 2;
            continue;
          }
          if (pat.open === '__' && oi > 0 && /[A-Za-z0-9_.]/.test(str.charAt(oi - 1))) {
            searchFrom = oi + 2;
            continue;
          }
          var afterOpen = oi + pat.open.length;
          if (afterOpen >= str.length || /\s/.test(str.charAt(afterOpen))) {
            searchFrom = oi + 1;
            continue;
          }
          var ci = str.indexOf(pat.close, afterOpen);
          while (ci >= 0) {
            if (ci === afterOpen || /\s/.test(str.charAt(ci - 1))) {
              ci = str.indexOf(pat.close, ci + 1);
              continue;
            }
            if (pat.close === '*' && str.charAt(ci + 1) === '*') {
              ci = str.indexOf(pat.close, ci + 2);
              continue;
            }
            if (pat.close === '__' && ci + 2 < str.length && /[A-Za-z0-9_]/.test(str.charAt(ci + 2))) {
              ci = str.indexOf(pat.close, ci + 2);
              continue;
            }
            break;
          }
          if (ci >= 0) {
            bestIdx = oi;
            bestEnd = ci;
            bestPat = pat;
            break;
          }
          searchFrom = oi + 1;
        }
      }
      if (bestIdx < 0 || !bestPat) {
        out.push(cloneRunFlags(flags, str.slice(pos)));
        break;
      }
      if (bestIdx > pos) {
        out.push(cloneRunFlags(flags, str.slice(pos, bestIdx)));
      }
      var innerStr = str.slice(bestIdx + bestPat.open.length, bestEnd);
      var subFlags = {
        bold: !!(flags && flags.bold) || !!bestPat.bold,
        italic: !!(flags && flags.italic) || !!bestPat.italic,
        strike: !!(flags && flags.strike) || !!bestPat.strike,
        hl: !!(flags && flags.hl) || !!bestPat.hl,
        code: false
      };
      var subRuns = parseMdStyledText(innerStr, subFlags, (depth || 0) + 1);
      for (var si = 0; si < subRuns.length; si++) { out.push(subRuns[si]); }
      pos = bestEnd + bestPat.close.length;
    }
    return out;
  }
  function parseMdStyledWithLinks(str) {
    var out = [], s = String(str == null ? '' : str);
    var reLink = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
    var last = 0, m;
    while ((m = reLink.exec(s)) !== null) {
      if (m.index > last) {
        var pre = parseMdStyledText(s.slice(last, m.index), {}, 0);
        for (var i = 0; i < pre.length; i++) { out.push(pre[i]); }
      }
      out.push({ text: m[1], href: m[2], bold: false, italic: false, strike: false, hl: false, code: false });
      last = m.index + m[0].length;
    }
    if (last < s.length) {
      var tail = parseMdStyledText(s.slice(last), {}, 0);
      for (var j = 0; j < tail.length; j++) { out.push(tail[j]); }
    }
    return out;
  }
  function parseMdInline(str) {
    var out = [], s = String(str == null ? '' : str);
    var reCode = /`([^`\n]+)`/g;
    var last = 0, m;
    while ((m = reCode.exec(s)) !== null) {
      if (m.index > last) {
        var pre = parseMdStyledWithLinks(s.slice(last, m.index));
        for (var i = 0; i < pre.length; i++) { out.push(pre[i]); }
      }
      out.push(cloneRunFlags({ code: true }, m[1]));
      last = m.index + m[0].length;
    }
    if (last < s.length) {
      var tail = parseMdStyledWithLinks(s.slice(last));
      for (var j = 0; j < tail.length; j++) { out.push(tail[j]); }
    }
    if (!out.length) { out.push(cloneRunFlags({}, '')); }
    return out;
  }
  function parseMarkdownBlocks(raw, useMd) {
    var str = String(raw == null ? '' : raw);
    if (!str) { return []; }
    var lines = str.replace(/\r\n/g, '\n').split('\n');
    if (!useMd) {
      return lines.map(function (ln) {
        return { type: 'para', lines: [{ runs: [{ text: ln, bold: false, italic: false, strike: false, hl: false, code: false }] }] };
      });
    }
    var blocks = [];
    var curPara = null, curQuote = null, curUl = null, curOl = null;
    function flushAll() {
      if (curPara) { blocks.push(curPara); curPara = null; }
      if (curQuote) { blocks.push(curQuote); curQuote = null; }
      if (curUl) { blocks.push(curUl); curUl = null; }
      if (curOl) { blocks.push(curOl); curOl = null; }
    }
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (/^\s*```/.test(ln)) {
        flushAll();
        var codeBuf = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) {
          codeBuf.push(lines[i]);
          i++;
        }
        blocks.push({ type: 'code', code: codeBuf.join('\n') });
        continue;
      }
      if (/^\s*$/.test(ln)) {
        flushAll();
        blocks.push({ type: 'blank' });
        continue;
      }
      if (/^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(ln)) {
        flushAll();
        blocks.push({ type: 'hr' });
        continue;
      }
      var mh = /^\s{0,3}(#{1,3})\s+(.+?)\s*$/.exec(ln);
      if (mh) {
        flushAll();
        blocks.push({ type: 'heading', level: mh[1].length, lines: [{ runs: parseMdInline(mh[2].replace(/\s+#+\s*$/, '')) }] });
        continue;
      }
      var mq = /^\s{0,3}>\s?(.*)$/.exec(ln);
      if (mq) {
        if (curPara) { blocks.push(curPara); curPara = null; }
        if (curUl) { blocks.push(curUl); curUl = null; }
        if (curOl) { blocks.push(curOl); curOl = null; }
        if (!curQuote) { curQuote = { type: 'quote', lines: [] }; }
        curQuote.lines.push({ runs: parseMdInline(mq[1]) });
        continue;
      }
      var mul = /^\s*[-*+]\s+(.*)$/.exec(ln);
      if (mul) {
        if (curPara) { blocks.push(curPara); curPara = null; }
        if (curQuote) { blocks.push(curQuote); curQuote = null; }
        if (curOl) { blocks.push(curOl); curOl = null; }
        if (!curUl) { curUl = { type: 'ul', items: [] }; }
        var mtodo = /^\[([ xX])\]\s+(.*)$/.exec(mul[1]);
        if (mtodo) {
          curUl.items.push({ todo: true, done: mtodo[1].toLowerCase() === 'x', lineIdx: i, runs: parseMdInline(mtodo[2]) });
        } else {
          curUl.items.push({ runs: parseMdInline(mul[1]) });
        }
        continue;
      }
      var mol = /^\s{0,3}(\d+)\.\s+(.*)$/.exec(ln);
      if (mol) {
        if (curPara) { blocks.push(curPara); curPara = null; }
        if (curQuote) { blocks.push(curQuote); curQuote = null; }
        if (curUl) { blocks.push(curUl); curUl = null; }
        if (!curOl) { curOl = { type: 'ol', start: Number(mol[1]) || 1, items: [] }; }
        curOl.items.push({ num: mol[1], runs: parseMdInline(mol[2]) });
        continue;
      }
      if (curQuote || curUl || curOl) { flushAll(); }
      if (!curPara) { curPara = { type: 'para', lines: [] }; }
      curPara.lines.push({ runs: parseMdInline(ln) });
    }
    flushAll();
    return blocks;
  }
  function renderMdRunsHtml(runs) {
    var h = '';
    for (var i = 0; i < runs.length; i++) {
      var r = runs[i];
      if (r.code) {
        h += '<code class="md-code">' + esc(r.text) + '</code>';
        continue;
      }
      var s = esc(r.text);
      if (r.href) {
        h += '<a class="md-link" href="' + esc(r.href) + '" target="_blank" rel="noopener">' + s + '</a>';
        continue;
      }
      if (r.hl) { s = '<mark class="md-hl">' + s + '</mark>'; }
      if (r.strike) { s = '<del>' + s + '</del>'; }
      if (r.italic) { s = '<em>' + s + '</em>'; }
      if (r.bold) { s = '<strong>' + s + '</strong>'; }
      h += s;
    }
    return h;
  }
  function renderMarkdownHTML(raw) {
    var blocks = parseMarkdownBlocks(raw, true);
    if (!blocks.length) { return ''; }
    var h = '';
    for (var i = 0; i < blocks.length; i++) {
      var blk = blocks[i];
      if (blk.type === 'blank') {
        h += '<p class="md-blank" aria-hidden="true"><br></p>';
      } else if (blk.type === 'hr') {
        h += '<hr class="md-hr">';
      } else if (blk.type === 'heading') {
        var tag = blk.level === 1 ? 'h2' : (blk.level === 2 ? 'h3' : 'h4');
        h += '<' + tag + ' class="wh-blk">' + renderMdRunsHtml(blk.lines[0].runs) + '</' + tag + '>';
      } else if (blk.type === 'quote') {
        h += '<blockquote class="md-q wh-blk">' + blk.lines.map(function (ln) { return renderMdRunsHtml(ln.runs); }).join('<br>') + '</blockquote>';
      } else if (blk.type === 'code') {
        h += '<pre class="md-pre wh-blk"><code>' + esc(blk.code || '') + '</code></pre>';
      } else if (blk.type === 'ul') {
        h += '<ul class="md-ul wh-blk">' + blk.items.map(function (it) {
          if (it.todo) {
            return '<li class="md-todo' + (it.done ? ' done' : '') + '" data-md-todo-line="' + it.lineIdx + '">'
              + '<span class="md-todo-box' + (it.done ? ' done' : '') + '">' + (it.done ? '✓' : '') + '</span>'
              + '<span class="md-todo-txt">' + renderMdRunsHtml(it.runs) + '</span></li>';
          }
          return '<li>' + renderMdRunsHtml(it.runs) + '</li>';
        }).join('') + '</ul>';
      } else if (blk.type === 'ol') {
        var stAttr = blk.start && blk.start !== 1 ? (' start="' + blk.start + '"') : '';
        h += '<ol class="md-ol wh-blk"' + stAttr + '>' + blk.items.map(function (it) { return '<li>' + renderMdRunsHtml(it.runs) + '</li>'; }).join('') + '</ol>';
      } else {
        h += '<p class="wh-blk">' + blk.lines.map(function (ln) { return renderMdRunsHtml(ln.runs); }).join('<br>') + '</p>';
      }
    }
    return h;
  }
  function renderEntryBodyHTML(raw) {
    if (S && S.opts && S.opts.mdEnabled === false) {
      var lines = String(raw || '').replace(/\r\n?/g, '\n').split('\n');
      return lines.map(function (ln) {
        if (!ln.trim()) { return '<div class="md-blank" aria-hidden="true"><br></div>'; }
        return '<div class="wh-blk">' + esc(ln) + '</div>';
      }).join('');
    }
    return renderMarkdownHTML(raw || '');
  }
  function stripMarkdown(raw) {
    var blocks = parseMarkdownBlocks(raw, true);
    var lines = [];
    blocks.forEach(function (blk) {
      if (blk.type === 'hr' || blk.type === 'blank') { return; }
      if (blk.type === 'code') {
        if (blk.code) { lines.push(blk.code); }
        return;
      }
      if (blk.type === 'quote' || blk.type === 'para' || blk.type === 'heading') {
        var txt = blk.lines.map(function (ln) {
          return ln.runs.map(function (r) { return r.text; }).join('');
        }).join('\n');
        if (txt) { lines.push(txt); }
      } else if (blk.type === 'ul' || blk.type === 'ol') {
        blk.items.forEach(function (it) {
          var txt = it.runs.map(function (r) { return r.text; }).join('');
          if (txt) { lines.push(txt); }
        });
      }
    });
    return lines.join('\n').replace(/^\n+|\n+$/g, '');
  }
  function previewText(raw) {
    return (S && S.opts && S.opts.mdEnabled !== false) ? stripMarkdown(raw || '') : String(raw || '');
  }

  /* ── 数据 ── */
  function bookById(id) { for (var i = 0; i < S.books.length; i++) { if (S.books[i].id === id && !S.books[i].deletedAt) { return S.books[i]; } } return null; }
  function isBookVisible(b) { return !!(b && !b.deletedAt && (session.secretUnlocked || !b.hidden)); }
  function isBlurBook(b) { return !!(b && b.hidden && b.blurMode); }
  function bookPrivacyLabel(b) { return (!b || !b.hidden) ? '普通' : (b.blurMode ? '特殊隐藏' : '私密隐藏'); }
  function personaById(id) {
    if (!id) { return { id: '', n: '', c: '' }; }
    for (var i = 0; i < S.personas.length; i++) { if (S.personas[i].id === id) { return S.personas[i]; } }
    if (String(id).indexOf('tmp:') === 0) { return { id: id, n: decodeURIComponent(String(id).slice(4)), c: '#9a948a', tmp: true }; }
    return { id: id, n: '', c: '' };
  }
  function entriesOf(bid) {
    var bk = bookByIdAny(bid);
    var asc = !!(bk && bk.sortDir === 'asc');
    return S.entries.filter(function (e) { return e.bid === bid && !e.deletedAt; }).sort(function (a, b) {
      var ka = normAtSortKey(a.at), kb = normAtSortKey(b.at);
      if (ka === kb) { return 0; }
      return asc ? (ka < kb ? -1 : 1) : (ka < kb ? 1 : -1);
    });
  }
  function deletedEntries() { return S.entries.filter(function (e) { return e.deletedAt; }); }
  function deletedBooks() { return S.books.filter(function (b) { return b.deletedAt; }); }
  function weekday(k) { var w = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']; var d = new Date(k + 'T00:00:00'); return isNaN(d.getTime()) ? '' : w[d.getDay()]; }
  function dayLabel(k) { var p = k.split('-'); return Number(p[1]) + ' 月 ' + Number(p[2]) + ' 日'; }
  function groupByDay(list) { var out = [], map = {}; list.forEach(function (e) { var d = e.at.slice(0, 10); if (!map[d]) { map[d] = { d: d, items: [] }; out.push(map[d]); } map[d].items.push(e); }); return out; }


  function enter() {
    if (!S.lock.enabled || session.unlocked) { afterUnlock(); return; }
    openLock();
  }
  function afterUnlock() {
    session.unlocked = true;
    pin = '';
    pinFirst = '';
    pinBusy = false;
    if (pinShakeTimer) { clearTimeout(pinShakeTimer); pinShakeTimer = null; }
    if (lockPurpose === 'secret' || lockPurpose === 'secret-set') {
      var prevPurpose = lockPurpose;
      lockPurpose = 'main';
      session.secretUnlocked = true;
      var scb = pendingSecretCb;
      pendingSecretCb = null;
      renderShelf();
      show('shelf');
      if (typeof scb === 'function') {
        try { scb(); } catch (eSec) { }
      } else {
        toast(prevPurpose === 'secret-set' ? 'PIN 已设好，已进入私密模式' : '私密笔记本已显现');
      }
      return;
    }
    if (typeof pendingExternalCb === 'function') {
      var extCb = pendingExternalCb;
      pendingExternalCb = null;
      pendingExternalCancelCb = null;
      pendingInternalCb = null;
      hideRootOnly();
      try { extCb(); } catch (eExt) { }
      return;
    }
    if (typeof pendingInternalCb === 'function') {
      var intCb = pendingInternalCb;
      pendingInternalCb = null;
      try { intCb(); } catch (eInt) { }
      return;
    }
    var lastBk = bookById(S.last.bid);
    if (S.last.view === 'read' && lastBk && isBookVisible(lastBk)) { renderWhisper(); show('whisper'); playEnterFx('s-whisper'); }
    else { renderShelf(); show('shelf'); playEnterFx('s-shelf'); }
  }
  function requireUnlock(fn) {
    whenReady(function () {
      if (!S.lock.enabled || session.unlocked) { fn(); return; }
      lockPurpose = 'main';
      pendingSecretCb = null;
      pendingExternalCb = null;
      pendingExternalCancelCb = null;
      pendingInternalCb = fn;
      pinStage = S.lock.hash ? 'verify' : 'set';
      pendChange = false;
      openLock();
    });
  }

  /* ── 锁 ── */
  var pin = '';
  var pinFirst = '';
  var pinBusy = false;
  var pinShakeTimer = null;
  var pendChange = false;
  var pinStage = 'verify';
  var lockPurpose = 'main';
  var pendingSecretCb = null;
  var pendingExternalCb = null;
  var pendingExternalCancelCb = null;
  var pendingInternalCb = null;
  var bioTried = false;
  function canBio() {
    return !!(window.AR && AR.Bridge && AR.Bridge.canBiometric && AR.Bridge.canBiometric());
  }
  if (window.AR && AR.Bridge && AR.Bridge.onBiometricReady) {
    AR.Bridge.onBiometricReady(function () {
      try {
        if (currentScreen() === 'lock') { openLock(); }
      } catch (eBio) { }
    });
  }
  function bioLabel() {
    var p = (window.AR && AR.Bridge && AR.Bridge.platform) ? AR.Bridge.platform() : '';
    if (p === 'macos') { return 'Touch ID / 系统密码'; }
    if (p === 'windows') { return 'Windows Hello'; }
    return '生物识别';
  }
  function bioPadLabel() {
    var p = (window.AR && AR.Bridge && AR.Bridge.platform) ? AR.Bridge.platform() : '';
    if (p === 'macos') { return 'Touch ID'; }
    if (p === 'windows') { return 'Hello'; }
    return '指纹';
  }
  function refreshLockUI() {
    var hasPin = !!S.lock.hash;
    if (lockPurpose === 'secret' && !hasPin && pinStage !== 'confirm') {
      lockPurpose = 'secret-set';
      pinStage = 'set';
    }
    var isConfirm = (pinStage === 'confirm');
    var isSetting = isConfirm || (pinStage === 'set') || !hasPin;
    var bioAvail = canBio() && S.lock.bio && lockPurpose !== 'secret-set';
    if (isConfirm) {
      $('lockTitle').textContent = '再输入一次以确认';
      $('lockSub').textContent = '请再次输入刚才的 6 位 PIN';
    } else if (lockPurpose === 'secret' || lockPurpose === 'secret-set') {
      $('lockTitle').textContent = lockPurpose === 'secret-set' ? '设置 6 位 PIN' : '解锁私密笔记本';
      $('lockSub').textContent = lockPurpose === 'secret-set' ? '创建或访问私密笔记本须先设置 6 位 PIN' : (bioAvail ? '验证 PIN 或 ' + bioLabel() + ' 后显现' : '输入 PIN 查看隐藏笔记本');
    } else if (pinStage === 'set' && hasPin) {
      $('lockTitle').textContent = '输入新 6 位 PIN';
      $('lockSub').textContent = '设置后将替换原 PIN';
    } else {
      $('lockTitle').textContent = hasPin ? '输入 PIN' : '设置一个 6 位 PIN';
      $('lockSub').textContent = hasPin ? (bioAvail ? '可用 ' + bioLabel() + ' 或 PIN' : 'Whisper 已上锁') : (bioAvail ? 'PIN 可选：也可以只用 ' + bioLabel() : '设置 6 位 PIN 保护隐私');
    }
    $('bioBtn').textContent = '使用 ' + bioLabel();
    $('bioBtn').style.display = (!isSetting && hasPin && bioAvail) ? '' : 'none';
    $('skipBtn').style.display = (!hasPin && pinStage !== 'set' && !isConfirm && lockPurpose === 'main') ? '' : 'none';
    var padBio = $('pad').querySelector('[data-k="bio"]');
    if (padBio) {
      padBio.textContent = bioPadLabel();
      padBio.style.visibility = (!isSetting && bioAvail) ? '' : 'hidden';
    }
    return { isSetting: isSetting, bioAvail: bioAvail };
  }
  function openLock(onSuccess, onCancel) {
    if (typeof onSuccess === 'function') {
      whenReady(function () {
        if (!S.lock.enabled || session.unlocked) {
          try { onSuccess(); } catch (e0) { }
          return;
        }
        try { applyTheme(); } catch (eTh) { }
        lockPurpose = 'main';
        pendingSecretCb = null;
        pendingInternalCb = null;
        pendingExternalCb = onSuccess;
        pendingExternalCancelCb = (typeof onCancel === 'function') ? onCancel : null;
        pinStage = S.lock.hash ? 'verify' : 'set';
        pinFirst = '';
        pendChange = false;
        openLock();
      });
      return;
    }
    bioTried = false;
    pin = '';
    pinBusy = false;
    if (pinStage !== 'confirm') { pinFirst = ''; }
    if (pinShakeTimer) { clearTimeout(pinShakeTimer); pinShakeTimer = null; }
    if ($('pinDots')) { $('pinDots').classList.remove('shake'); }
    var ui = refreshLockUI();
    renderPin();
    try {
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
    } catch (eBlur) { }
    show('lock');
    if (!ui.isSetting && S.lock.enabled && ui.bioAvail && !bioTried) {
      bioTried = true;
      setTimeout(function () { tryBio(); }, 90);
    }
  }
  function renderPin() { var h = ''; for (var i = 0; i < 6; i++) { h += '<i' + (i < pin.length ? ' class="on"' : '') + '></i>'; } $('pinDots').innerHTML = h; }
  function flashPadKey(k) {
    var pad = $('pad');
    if (!pad) { return; }
    var btn = pad.querySelector('button[data-k="' + k + '"]');
    if (!btn) { return; }
    btn.classList.remove('kb-hit');
    void btn.offsetWidth;
    btn.classList.add('kb-hit');
    if (btn.__kbT) { clearTimeout(btn.__kbT); }
    btn.__kbT = setTimeout(function () { btn.classList.remove('kb-hit'); btn.__kbT = null; }, 130);
  }
  function pushPinDigit(k) {
    if (pinBusy || pin.length >= 6) { return; }
    pin += k;
    renderPin();
    if (pin.length === 6) {
      pinBusy = true;
      setTimeout(commitPin, 90);
    }
  }
  function shakeWrongPin(msg, afterShake) {
    var dots = $('pinDots');
    if (dots) {
      dots.classList.remove('shake');
      void dots.offsetWidth;
      dots.classList.add('shake');
    }
    toast(msg || 'PIN 不对');
    if (pinShakeTimer) { clearTimeout(pinShakeTimer); }
    pinShakeTimer = setTimeout(function () {
      pinShakeTimer = null;
      if (dots) { dots.classList.remove('shake'); }
      pin = '';
      pinBusy = false;
      renderPin();
      if (typeof afterShake === 'function') { afterShake(); }
    }, 320);
  }
  $('pad').innerHTML = (function () {
    return ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'bio', '0', 'del'].map(function (k) {
      if (k === 'bio') { return '<button class="ghost" data-k="bio">指纹</button>'; }
      if (k === 'del') { return '<button class="ghost" data-k="del">⌫</button>'; }
      return '<button data-k="' + k + '">' + k + '</button>';
    }).join('');
  })();
  $('pad').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) { return; }
    var k = b.getAttribute('data-k');
    if (k === 'del') { if (!pinBusy && pin.length > 0) { pin = pin.slice(0, -1); renderPin(); } return; }
    if (k === 'bio') { if (!pinBusy) { tryBio(); } return; }
    pushPinDigit(k);
  });
  if ($('lockCancel')) {
    $('lockCancel').addEventListener('click', function () { backStep(); });
  }
  function pinDigitFromKeyEvent(ev) {
    var key = ev.key || '';
    if (key.length === 1) {
      if (key >= '0' && key <= '9') { return key; }
      var cc = key.charCodeAt(0);
      if (cc >= 0xFF10 && cc <= 0xFF19) { return String(cc - 0xFF10); }
    }
    var code = ev.code || '';
    if (!ev.shiftKey && /^Digit([0-9])$/.test(code)) { return code.charAt(5); }
    if (/^Numpad([0-9])$/.test(code)) { return code.charAt(6); }
    return '';
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', function (ev) {
      if (!whRoot || whRoot.hidden || currentScreen() !== 'lock') { return; }
      if (mask && mask.classList.contains('on')) { return; }
      if (ev.ctrlKey || ev.metaKey || ev.altKey) { return; }
      var tag = ev.target && ev.target.tagName ? String(ev.target.tagName).toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') { return; }
      var digit = pinDigitFromKeyEvent(ev);
      if (digit) {
        ev.preventDefault();
        flashPadKey(digit);
        pushPinDigit(digit);
        return;
      }
      if (ev.key === 'Backspace' || ev.key === 'Delete' || ev.code === 'Backspace' || ev.code === 'Delete') {
        ev.preventDefault();
        flashPadKey('del');
        if (!pinBusy && pin.length > 0) { pin = pin.slice(0, -1); renderPin(); }
        return;
      }
      if (ev.key === 'Escape' || ev.code === 'Escape') {
        ev.preventDefault();
        if (ev.stopImmediatePropagation) { ev.stopImmediatePropagation(); }
        ev.stopPropagation();
        backStep();
      }
    }, true);
  }
  function commitPin() {
    var entered = pin;
    if (entered.length < 6) { pinBusy = false; return; }
    if (pinStage === 'confirm') {
      if (entered !== pinFirst) {
        shakeWrongPin('两次输入不一致，请重新设置', function () {
          pinFirst = '';
          pinStage = 'set';
          refreshLockUI();
        });
        return;
      }
      hashPinSecure(entered).then(function (h) {
        S.lock.hash = h;
        S.lock.enabled = true;
        pendChange = false;
        pinStage = 'verify';
        pinFirst = '';
        pin = '';
        pinBusy = false;
        renderPin();
        save();
        toast('PIN 已设置');
        afterUnlock();
      });
      return;
    }
    if (pinStage === 'set' || !S.lock.hash) {
      pinFirst = entered;
      pin = '';
      pinBusy = false;
      pinStage = 'confirm';
      refreshLockUI();
      renderPin();
      return;
    }
    verifyPin(entered, S.lock.hash).then(function (res) {
      if (!res.ok) {
        shakeWrongPin('PIN 不对');
        return;
      }
      pin = '';
      pinBusy = false;
      renderPin();
      if (pendChange) {
        pendChange = false;
        pinFirst = '';
        pinStage = 'set';
        openLock();
        toast('请输入新 PIN');
        return;
      }
      if (res.legacy) {
        hashPinSecure(entered).then(function (h2) {
          if (h2 !== S.lock.hash) { S.lock.hash = h2; save(); }
        });
      }
      afterUnlock();
    });
  }
  $('bioBtn').addEventListener('click', tryBio);
  $('skipBtn').addEventListener('click', function () {
    S.lock.optional = true;
    S.lock.enabled = !!(canBio() && S.lock.bio);
    pendChange = false;
    pinStage = 'verify';
    pinFirst = '';
    pin = '';
    pinBusy = false;
    save(); toast(S.lock.enabled ? '没有 PIN，将只用生物识别' : '已关闭锁屏'); afterUnlock();
  });
  function tryBio() {
    if (pinStage === 'set' || pinStage === 'confirm') { return; }
    if (!S.lock.hash && !(canBio() && S.lock.bio)) { toast('先设置 PIN'); return; }
    if (!canBio()) {
      if (!S.lock.hash) { S.lock.enabled = false; save(); afterUnlock(); return; }
      toast('此设备不支持生物识别，请输入 PIN');
      return;
    }
    try {
      var r = AR.Bridge.biometricVerify();
      var onBioPass = function () {
        if (pendChange) {
          pendChange = false;
          pinStage = 'set';
          openLock();
          toast('请输入新 PIN');
          return;
        }
        afterUnlock();
      };
      if (r && typeof r.then === 'function') {
        r.then(function (ok) {
          if (ok === true || ok === 'true' || (ok && (ok.ok === true || ok.success === true))) { onBioPass(); }
          else { toast('没有通过'); }
        }).catch(function () { toast('生物识别失败'); });
        return;
      }
      if (r === true || r === 'true') { onBioPass(); return; }
    } catch (e0) { toast('生物识别失败'); }
  }

  /* ── 列表 ── */
  function recentEntryOf(bid) {
    return S.entries.filter(function (e) { return e.bid === bid && !e.deletedAt; })
      .sort(function (a, b) {
        var ka = normAtSortKey(a.at), kb = normAtSortKey(b.at);
        if (ka === kb) { return 0; }
        return ka < kb ? 1 : -1;
      })[0] || null;
  }
  function renderShelf() {
    S.books.forEach(function (b) { if (b.archived == null) { b.archived = false; } });
    var list = $('shelfList');
    var vis = visibleBooks();
    var secretBar = session.secretUnlocked
      ? '<div class="secret-bar"><span>私密模式已开启（退出后自动重新隐藏）</span><button type="button" id="secHideBtn">立即隐藏</button></div>'
      : '';
    if (!vis.length) {
      list.className = 'shelf';
      list.innerHTML = secretBar + '<div class="shelf-empty"><div class="k">W H I S P E R</div>'
        + '<div class="t"></div>'
        + '<div class="s"></div>'
        + '<button class="b" id="seNew">新建一本</button>'
        + '<div style="margin-top:8px"><button class="linkrow" id="seImport">从备份文件导入 ›</button></div></div>';
      $('seNew').onclick = function () { newBookSheet(); };
      if ($('seImport')) { $('seImport').onclick = function () { openImportSheet(); }; }
      if ($('secHideBtn')) { $('secHideBtn').onclick = function () { hideSecretMode(); }; }
      $('shSub').textContent = '0 本';
      return;
    }
    var style = S.opts.shelf || 'hero';
    list.className = 'shelf';
    var active = vis.filter(function (b) { return !b.archived; });
    var arch = vis.filter(function (b) { return b.archived; });
    var sort = S.opts.sort || 'recent';
    if (sort === 'name') { active = active.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'zh'); }); }
    else if (sort === 'count') { active = active.slice().sort(function (a, b) { return entriesOf(b.id).length - entriesOf(a.id).length; }); }
    else { active = active.slice().sort(function (a, b) { var la = recentEntryOf(a.id), lb = recentEntryOf(b.id); return normAtSortKey(lb ? lb.at : '').localeCompare(normAtSortKey(la ? la.at : '')); }); }

    var h = secretBar;
    if (style !== 'min') {
      var heroBook = active[0], heroEntry = heroBook ? recentEntryOf(heroBook.id) : null;
      if (heroEntry) {
        var hp = personaById(heroEntry.pid);
        var heroEx = isBlurBook(heroBook) ? '<span class="wh-blur-hint">内容已特殊隐藏</span>' : esc(previewText(heroEntry.x));
        h += '<button class="hero" data-hero="' + heroBook.id + '"><div class="k">继 续 写</div>'
          + '<div class="d">' + dayLabel(heroEntry.at.slice(0, 10)) + '<span>' + weekday(heroEntry.at.slice(0, 10)) + '</span></div>'
          + '<div class="x">' + heroEx + '</div>'
          + '<div class="m">' + esc(heroBook.name) + ' · ' + entriesOf(heroBook.id).length + ' 条' + (hp.n ? ' · ' + esc(hp.n) : '') + '</div></button>';
      }
    }
    var visEntryCount = 0;
    h += '<div class="books' + (style === 'grid2' ? ' grid2' : (style === 'min' ? ' min' : '')) + '">';
    active.forEach(function (b) {
      var es = entriesOf(b.id);
      visEntryCount += es.length;
      var last = recentEntryOf(b.id), pds = '', seen = {};
      es.slice(0, 12).forEach(function (e) { if (!seen[e.pid]) { seen[e.pid] = 1; var p = personaById(e.pid); if (p.c) { pds += '<i style="background:' + p.c + '"></i>'; } } });
      var meta = last ? dayLabel(last.at.slice(0, 10)) + ' · ' + es.length + ' 条' : '空';
      var privBadge = b.hidden ? (' <em class="book-lock">' + (b.blurMode ? '特殊隐藏' : '私密') + '</em>') : '';
      var exHtml = last ? (isBlurBook(b) ? '<span class="wh-blur-hint">内容已特殊隐藏</span>' : esc(previewText(last.x))) : '';
      h += '<button class="book" data-bid="' + b.id + '">'
        + '<span class="spine" style="background:linear-gradient(180deg,' + (b.spine || S.theme.accent.a1) + ',rgba(0,0,0,.18))"></span>'
        + '<span class="meta"><span class="name">' + esc(b.name) + privBadge + '</span>'
        + '<span class="ex">' + exHtml + '</span>'
        + '<span class="foot"><span>' + meta + '</span><span class="pds">' + pds + '</span></span></span></button>';
    });
    h += '</div>';
    if (arch.length) {
      h += '<div class="arch">已归档 · ' + arch.length + '</div>';
      h += '<div class="books min">';
      arch.forEach(function (b) {
        visEntryCount += entriesOf(b.id).length;
        var archBadge = b.hidden ? (' <em class="book-lock">' + (b.blurMode ? '特殊隐藏' : '私密') + '</em>') : '';
        h += '<button class="book" data-bid="' + b.id + '" style="opacity:.6"><span class="spine" style="background:var(--w-mid)"></span>'
          + '<span class="meta"><span class="name">' + esc(b.name) + archBadge + '</span></span></button>';
      });
      h += '</div>';
    }
    list.innerHTML = h;
    $('shSub').textContent = vis.length + ' 本 · ' + visEntryCount + ' 条';
    if ($('secHideBtn')) { $('secHideBtn').onclick = function () { hideSecretMode(); }; }
    var hv = list.querySelector('[data-hero]');
    if (hv) { hv.onclick = function () { S.last = { view: 'read', bid: hv.getAttribute('data-hero') }; save(); renderWhisper(); show('whisper'); playEnterFx(); }; }
  }
  function openSecretUnlock(cb) {
    pendingSecretCb = cb || null;
    if (!S.lock.hash) {
      lockPurpose = 'secret-set'; pendChange = false; pinStage = 'set';
      openLock();
      toast('请先设置 6 位 PIN 以保护私密笔记本');
      return;
    }
    lockPurpose = 'secret'; pendChange = false; pinStage = 'verify';
    openLock();
  }
  function hideSecretMode() {
    session.secretUnlocked = false;
    reblurAll();
    exitMultiSelect();
    var cur = bookById(S.last.bid);
    if (cur && cur.hidden) {
      S.last = { view: 'shelf', bid: (visibleBooks()[0] || {}).id || '' };
    }
    renderShelf();
    toast('私密笔记本已隐藏');
  }
  var SPINE_COLORS = ['#8DC6CD', '#6a9bcc', '#788c5d', '#b0aea5', '#c46d82', '#d4a054', '#7d6fb3', '#4b8b8b'];
  function spinePickerHTML(curColor) {
    var cur = String(curColor || '#8DC6CD').toLowerCase();
    var h = '<div class="spine-swatches">';
    SPINE_COLORS.forEach(function (c) {
      var on = c.toLowerCase() === cur;
      h += '<button type="button" class="spine-sw' + (on ? ' on' : '') + '" data-sc="' + c + '" style="background:' + c + '" title="' + esc(c.toUpperCase()) + '"></button>';
    });
    h += '<button type="button" class="spine-sw-custom" data-sc-custom="1">自定义…</button>';
    h += '</div>';
    return h;
  }
  function bindSpinePicker(root, initialHex, onChange) {
    if (!root) { return; }
    var cur = String(initialHex || '#8DC6CD');
    function syncActive() {
      var low = cur.toLowerCase();
      Array.prototype.forEach.call(root.querySelectorAll('.spine-sw[data-sc]'), function (btn) {
        btn.classList.toggle('on', String(btn.getAttribute('data-sc') || '').toLowerCase() === low);
      });
    }
    Array.prototype.forEach.call(root.querySelectorAll('.spine-sw[data-sc]'), function (btn) {
      btn.onclick = function () {
        cur = btn.getAttribute('data-sc') || cur;
        syncActive();
        if (onChange) { onChange(cur); }
      };
    });
    var cus = root.querySelector('[data-sc-custom]');
    if (cus) {
      cus.onclick = function () {
        pickColor(cur, function (hex) {
          cur = hex || cur;
          syncActive();
          if (onChange) { onChange(cur); }
        });
      };
    }
  }
  function newBookSheet(cb) {
    var pickedSpine = SPINE_COLORS[S.books.length % 4];
    var privacy = 'normal';
    var privNotes = {
      normal: '在书架直接显示，正常阅读',
      hidden: '书架隐藏，长按 Whisper 标题解锁后正常阅读' + (!S.lock.hash ? '（首次需设 PIN）' : ''),
      blur: '书架隐藏，进入后文字与图片全模糊防窥，点段落清晰' + (!S.lock.hash ? '（首次需设 PIN）' : '')
    };
    var privPickHtml = '<div class="field">隐私模式</div>'
      + '<div class="pick" id="nbPrivPick" style="margin:6px 0 4px">'
      + '<button type="button" data-nbp="normal" class="on">普通</button>'
      + '<button type="button" data-nbp="hidden">隐藏</button>'
      + '<button type="button" data-nbp="blur">特殊隐藏</button>'
      + '</div>'
      + '<div id="nbPrivNote" style="font-size:11px;color:var(--w-mid);line-height:1.5;margin-bottom:4px">' + privNotes.normal + '</div>';
    openSheet('<h3>新建日记本</h3><input class="inp" id="nbName" placeholder="日记本名称">'
      + '<div class="field" style="display:flex;align-items:center;gap:6px">书脊颜色 <span class="chip" id="nbSpineChip" style="width:10px;height:10px;border-radius:50%;display:inline-block;background:' + esc(pickedSpine) + '"></span></div>'
      + '<div id="nbSpineBox">' + spinePickerHTML(pickedSpine) + '</div>'
      + privPickHtml
      + '<div class="btns"><button id="nbCancel">取消</button><button class="primary" id="nbOk">创建</button></div>'
      + '<div style="text-align:center;margin-top:8px"><button class="linkrow" id="nbImport">从 .md / .json 导入 ›</button></div>', function () {
      $('nbName').focus();
      bindSpinePicker($('nbSpineBox'), pickedSpine, function (hex) {
        pickedSpine = hex;
        if ($('nbSpineChip')) { $('nbSpineChip').style.background = hex; }
      });
      Array.prototype.forEach.call($('nbPrivPick').querySelectorAll('[data-nbp]'), function (btn) {
        btn.onclick = function () {
          privacy = btn.getAttribute('data-nbp') || 'normal';
          Array.prototype.forEach.call($('nbPrivPick').querySelectorAll('[data-nbp]'), function (x) {
            x.classList.toggle('on', x === btn);
          });
          if ($('nbPrivNote')) { $('nbPrivNote').textContent = privNotes[privacy] || ''; }
        };
      });
      $('nbCancel').onclick = closeSheet;
      if ($('nbImport')) { $('nbImport').onclick = function () { openImportSheet(); }; }
      $('nbOk').onclick = function () {
        var nm = ($('nbName').value || '').trim();
        if (!nm) { toast('起个名字'); return; }
        var isHidden = privacy !== 'normal';
        var isBlur = privacy === 'blur';
        var finishCreate = function () {
          var id = uid('b');
          var bk = { id: id, name: nm, sortDir: 'desc', hidden: isHidden, blurMode: isBlur, spine: pickedSpine };
          stampNow(bk);
          S.books.push(bk);
          S.last = { view: 'shelf', bid: id };
          save(); closeSheet(); renderShelf();
          if (isHidden && !session.secretUnlocked) { toast(isBlur ? '已设为特殊隐藏，长按顶部 Whisper 标题可解锁' : '已设为私密，长按顶部 Whisper 标题可解锁'); }
          if (cb) { cb(id); }
        };
        if (isHidden && !S.lock.hash) {
          closeSheet();
          openSecretUnlock(finishCreate);
          return;
        }
        finishCreate();
      };
    });
  }
  /* ── 阅读 ── */
  var efxTimer = null;
  function playEnterFx(which) {
    if (S.opts.enterFx === false) { return; }
    var scr = $(which || 's-whisper');
    if (!scr) { return; }
    scr.classList.remove('enterfx');
    void scr.offsetWidth;
    scr.classList.add('enterfx');
    if (efxTimer) { clearTimeout(efxTimer); }
    efxTimer = setTimeout(function () { scr.classList.remove('enterfx'); }, 460);
  }

  function aliveCommentsOf(e) {
    if (!e || !Array.isArray(e.comments)) { return []; }
    return e.comments.filter(function (c) { return c && !c.deletedAt; })
      .sort(function (a, b) {
        var ka = normAtSortKey(a.at), kb = normAtSortKey(b.at);
        if (ka === kb) { return 0; }
        return ka < kb ? -1 : 1;
      });
  }
  function whClampRatio(w, h, fallback) {
    var r = (w > 0 && h > 0) ? (w / h) : (fallback || (4 / 3));
    return Math.max(0.55, Math.min(2.2, r));
  }
  function whApplyThumbRatio(btn, w, h) {
    if (!btn || !btn.style || !(w > 0 && h > 0)) { return; }
    var row = btn.parentNode;
    if (!row || !row.classList || !row.classList.contains('m-jrow')) { return; }
    var r = whClampRatio(w, h);
    btn.style.flex = r.toFixed(3) + ' 1 0';
    btn.style.aspectRatio = r.toFixed(3);
  }
  function entryMediaHTML(e) {
    if (!e || !Array.isArray(e.media) || !e.media.length) { return ''; }
    var list = e.media.slice(0, 4).filter(function (m) { return m && m.id; });
    var n = list.length;
    if (!n) { return ''; }
    if (n === 1) {
      var m0 = list[0];
      var th0 = mediaThumbCache[m0.id];
      var in0 = (th0 && th0.url)
        ? '<img src="' + th0.url + '" alt="" decoding="async">'
        : '<div class="m-miss" data-miss="' + m0.id + '">加载图片…</div>';
      return '<div class="entry-media n1"><button type="button" class="m-thumb" data-eid="' + e.id
        + '" data-mid="' + m0.id + '" data-idx="0">' + in0 + '</button></div>';
    }
    var rows = (n === 2) ? [[0, 1]] : (n === 3 ? [[0, 1], [2]] : [[0, 1], [2, 3]]);
    var h = '<div class="entry-media n' + n + ' jrows">';
    rows.forEach(function (idxs) {
      h += '<div class="m-jrow">';
      idxs.forEach(function (idx) {
        var m = list[idx];
        var thumb = mediaThumbCache[m.id];
        var r = whClampRatio((m.w || (thumb && thumb.w) || 0), (m.h || (thumb && thumb.h) || 0), idxs.length === 1 ? 1.5 : 1.25);
        var inner = (thumb && thumb.url)
          ? '<img src="' + thumb.url + '" alt="" decoding="async">'
          : '<div class="m-miss" data-miss="' + m.id + '">加载图片…</div>';
        h += '<button type="button" class="m-thumb" data-eid="' + e.id + '" data-mid="' + m.id + '" data-idx="' + idx
          + '" style="flex:' + r.toFixed(3) + ' 1 0;aspect-ratio:' + r.toFixed(3)
          + (idxs.length === 1 ? ';max-height:220px' : '') + '">' + inner + '</button>';
      });
      h += '</div>';
    });
    h += '</div>';
    return h;
  }
  var lastAddedCmtId = '';
  function entryCommentsHTML(e) {
    var cs = aliveCommentsOf(e);
    if (!cs.length) { return ''; }
    var h = '<div class="entry-cmts">';
    cs.forEach(function (c) {
      var cp = personaById(c.pid);
      var when = fmtShortMDHM(c.at);
      h += '<div class="cmt-item' + (lastAddedCmtId && c.id === lastAddedCmtId ? ' wh-cmt-new' : '') + '" data-eid="' + e.id + '" data-cid="' + c.id + '">'
        + '<div class="cmt-hd">' + (cp.n ? '<span class="dot" style="background:' + cp.c + '"></span><span>' + esc(cp.n) + '</span>' : '')
        + '<span>' + esc(when) + '</span></div>'
        + '<div class="cmt-x">' + esc(c.x) + '</div></div>';
    });
    h += '<button type="button" class="cmt-add" data-addcmt="' + e.id + '">＋ 追记</button></div>';
    return h;
  }
  function pullMediaFromCloud(mid) {
    if (!mid || !mediaSyncReady()) {
      return Promise.resolve({ ok: false, reason: 'disabled' });
    }
    if (mediaPulling[mid]) { return mediaPulling[mid]; }
    mediaPulling[mid] = AR.Sync.blobMediaPull(mid).then(function (pulled) {
      if (pulled && pulled.dataUrl) {
        return saveMediaLocal(mid, pulled).then(function () {
          return { ok: true, rec: pulled };
        });
      }
      return { ok: false, reason: 'empty' };
    }, function (err) {
      return { ok: false, reason: 'error', message: (err && err.message) || '' };
    }).then(function (res) {
      delete mediaPulling[mid];
      var btns = document.querySelectorAll('#wBody .m-thumb[data-mid]');
      var thumbUrl = (mediaThumbCache[mid] && mediaThumbCache[mid].url) || '';
      Array.prototype.forEach.call(btns, function (b) {
        if (b.getAttribute('data-mid') !== mid) { return; }
        if (res.ok && res.rec && res.rec.dataUrl) {
          b.innerHTML = '';
          var im = document.createElement('img');
          im.alt = '';
          im.decoding = 'async';
          im.onload = function () {
            if (im.naturalWidth && im.naturalHeight) { whApplyThumbRatio(b, im.naturalWidth, im.naturalHeight); }
          };
          im.src = thumbUrl || dataUrlToObjUrl(res.rec.dataUrl);
          b.appendChild(im);
          if (res.rec.w && res.rec.h) { whApplyThumbRatio(b, res.rec.w, res.rec.h); }
          return;
        }
        var ms = b.querySelector('.m-miss');
        if (ms) {
          ms.textContent = res.reason === 'error' ? '拉取失败，点击重试' : '云端暂无此图，点击重试';
        }
      });
      return res;
    });
    return mediaPulling[mid];
  }
  var mediaHydrateObs = null;
  var mediaHydrateGen = 0;
  function renderThumbImgEl(btn, url, w, h) {
    if (!btn || !url) { return; }
    btn.innerHTML = '';
    var im = document.createElement('img');
    im.alt = '';
    im.decoding = 'async';
    im.onload = function () {
      if (im.naturalWidth && im.naturalHeight) { whApplyThumbRatio(btn, im.naturalWidth, im.naturalHeight); }
    };
    im.src = url;
    btn.appendChild(im);
    if (w && h) { whApplyThumbRatio(btn, w, h); }
  }
  function hydrateMediaDom(container) {
    if (mediaHydrateObs) {
      try { mediaHydrateObs.disconnect(); } catch (eD) { }
      mediaHydrateObs = null;
    }
    mediaHydrateGen += 1;
    if (!container) { return; }
    var gen = mediaHydrateGen;
    var nodes = container.querySelectorAll('.m-thumb[data-mid]');
    if (!nodes.length) { return; }
    var queue = [];
    var running = 0;
    var MAX_CONCURRENT = 4;
    function runNext() {
      if (gen !== mediaHydrateGen) { return; }
      while (running < MAX_CONCURRENT && queue.length) {
        var btn = queue.shift();
        if (!btn || btn.querySelector('img')) { continue; }
        var mid = btn.getAttribute('data-mid');
        if (!mid) { continue; }
        running += 1;
        (function (b, mId) {
          loadMediaThumb(mId).then(function (thumb) {
            if (gen !== mediaHydrateGen || !b.parentNode) { return; }
            if (thumb && thumb.url) {
              renderThumbImgEl(b, thumb.url, thumb.w, thumb.h);
              return;
            }
            var ms = b.querySelector('.m-miss');
            if (mediaSyncReady()) {
              if (ms) { ms.textContent = '正在拉取云端配图…'; }
              pullMediaFromCloud(mId);
            } else if (ms) {
              ms.textContent = '附图未在本机（已关闭图片同步）';
            }
          }, function () { }).then(function () {
            running = Math.max(0, running - 1);
            runNext();
          });
        })(btn, mid);
      }
    }
    function enqueueBtn(btn) {
      if (!btn || btn.__whHydrated || btn.querySelector('img')) { return; }
      btn.__whHydrated = true;
      queue.push(btn);
      runNext();
    }
    if (typeof IntersectionObserver !== 'undefined') {
      mediaHydrateObs = new IntersectionObserver(function (entries) {
        if (gen !== mediaHydrateGen) { return; }
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting) {
            try { mediaHydrateObs.unobserve(entries[i].target); } catch (eU) { }
            enqueueBtn(entries[i].target);
          }
        }
      }, { root: container, rootMargin: '360px 0px' });
      Array.prototype.forEach.call(nodes, function (btn) {
        if (btn.querySelector('img')) { return; }
        mediaHydrateObs.observe(btn);
      });
    } else {
      Array.prototype.forEach.call(nodes, function (btn) {
        enqueueBtn(btn);
      });
    }
  }
  var multiSel = { on: false, ids: {} };
  function currentVisibleEntries() {
    var b = bookById(S.last.bid);
    if (!b || !isBookVisible(b)) { b = visibleBooks()[0] || null; }
    if (!b) { return []; }
    var list = entriesOf(b.id).filter(function (e) { return S.opts.filter === 'all' || e.pid === S.opts.filter; });
    var gs = groupByDay(list), out = [];
    gs.forEach(function (g) { g.items.forEach(function (e) { out.push(e); }); });
    return out;
  }
  function syncMultiSelUI() {
    if (!multiSel.on) { return; }
    var vis = currentVisibleEntries(), visMap = {}, i, n = 0;
    for (i = 0; i < vis.length; i++) {
      visMap[vis[i].id] = true;
      if (multiSel.ids[vis[i].id]) { n++; }
    }
    var cntEl = $('wSelCount'), goEl = $('wSelGo'), allEl = $('wSelAll');
    if (cntEl) { cntEl.textContent = '已选 ' + n + ' 条'; }
    if (goEl) { goEl.disabled = (n === 0); }
    if (allEl) { allEl.textContent = (vis.length > 0 && n >= vis.length) ? '清空' : '全选'; }
    Array.prototype.forEach.call($('wBody').querySelectorAll('.entry[data-eid]'), function (row) {
      var eid = row.getAttribute('data-eid');
      row.classList.toggle('sel-on', !!(visMap[eid] && multiSel.ids[eid]));
    });
  }
  function enterMultiSelect(initialEid) {
    multiSel.on = true;
    multiSel.ids = {};
    if (initialEid) { multiSel.ids[initialEid] = true; }
    var scr = $('s-whisper'), bar = $('wSelBar');
    if (scr) { scr.classList.add('wh-selecting'); }
    if (bar) {
      var wasHidden = bar.hidden;
      bar.hidden = false;
      if (wasHidden && !lbReducedMotion()) {
        bar.classList.remove('wh-bar-in'); void bar.offsetWidth; bar.classList.add('wh-bar-in');
      }
    }
    syncMultiSelUI();
  }
  function exitMultiSelect() {
    if (!multiSel.on) { return; }
    multiSel.on = false;
    multiSel.ids = {};
    var scr = $('s-whisper'), bar = $('wSelBar');
    if (scr) { scr.classList.remove('wh-selecting'); }
    if (bar) { bar.hidden = true; }
    Array.prototype.forEach.call($('wBody').querySelectorAll('.entry.sel-on'), function (row) {
      row.classList.remove('sel-on');
    });
  }
  if ($('wSelCancel')) { $('wSelCancel').onclick = function () { exitMultiSelect(); }; }
  if ($('wSelAll')) {
    $('wSelAll').onclick = function () {
      var vis = currentVisibleEntries(), allSelected = vis.length > 0 && vis.every(function (e) { return !!multiSel.ids[e.id]; });
      multiSel.ids = {};
      if (!allSelected) { vis.forEach(function (e) { multiSel.ids[e.id] = true; }); }
      syncMultiSelUI();
    };
  }
  if ($('wSelGo')) {
    $('wSelGo').onclick = function () {
      var b = bookById(S.last.bid);
      var picked = currentVisibleEntries().filter(function (e) { return !!multiSel.ids[e.id]; });
      if (!picked.length) { toast('请先选择日记'); return; }
      openEntryImageSheet(picked, b);
    };
  }

  function blurTargetsOf(row) {
    return row ? row.querySelectorAll('.x .wh-blk, .m-thumb, .cmt-item') : [];
  }
  function isEntryFullyClear(row) {
    var targets = blurTargetsOf(row);
    if (!targets.length) { return true; }
    for (var i = 0; i < targets.length; i++) {
      if (!targets[i].classList.contains('wh-unblur')) { return false; }
    }
    return true;
  }
  function setEntryClear(row, clear) {
    Array.prototype.forEach.call(blurTargetsOf(row), function (el) {
      el.classList.toggle('wh-unblur', !!clear);
    });
  }
  function reblurAll() {
    var wb = $('wBody');
    if (wb) {
      Array.prototype.forEach.call(wb.querySelectorAll('.wh-unblur'), function (el) {
        el.classList.remove('wh-unblur');
      });
    }
    if (lbState.open) {
      var curB = bookById(S.last.bid);
      if (isBlurBook(curB)) { closeLightbox(true); }
    }
  }

  function renderWhisper() {
    var b = bookById(S.last.bid);
    if (!b || !isBookVisible(b)) { b = visibleBooks()[0] || null; }
    if (!b) { exitMultiSelect(); renderShelf(); show('shelf'); return; }
    $('wTitle').innerHTML = esc(b.name) + (b.hidden ? ' <span class="wh-lock-ic">' + svgIco('lock') + '</span>' : '');
    var all = entriesOf(b.id);
    var list = all.filter(function (e) { return S.opts.filter === 'all' || e.pid === S.opts.filter; });
    var blurBook = isBlurBook(b);
    var subBits = [];
    if (b.sortDir === 'asc') { subBits.push('正序 · 旧→新'); }
    if (blurBook) { subBits.push('隐藏模式 · 点击或长按显示'); }
    $('wSub').textContent = subBits.join(' · ');
    $('wSub').style.display = subBits.length ? '' : 'none';
    var fbar = $('wFilterBar');
    if (fbar) {
      if (S.opts.filter && S.opts.filter !== 'all') {
        var fp = personaById(S.opts.filter);
        var fname = (fp && fp.n) ? fp.n : '未命名';
        var wasHid = fbar.hidden;
        fbar.innerHTML = (fp && fp.c ? '<span class="dot" style="background:' + esc(fp.c) + '"></span>' : '')
          + '<span>筛选：<span class="wf-name">' + esc(fname) + '</span></span>'
          + '<span class="wf-sep">·</span>'
          + '<button type="button" class="wf-clear" id="wFilterClear">清除</button>';
        fbar.hidden = false;
        if (wasHid && !lbReducedMotion()) {
          fbar.classList.remove('wh-bar-drop'); void fbar.offsetWidth; fbar.classList.add('wh-bar-drop');
        }
        var fclr = $('wFilterClear');
        if (fclr) {
          fclr.onclick = function () { S.opts.filter = 'all'; save(); renderWhisper(); };
        }
      } else {
        fbar.hidden = true;
        fbar.classList.remove('wh-bar-drop');
        fbar.innerHTML = '';
      }
    }
    var body = $('wBody');
    var clsBase = (S.opts.layout === 'C' ? 'scroll cards' : 'scroll paper')
      + (S.opts.grouped ? '' : ' flat')
      + (blurBook ? ' wh-blur-book' : '');
    body.className = clsBase;
    body.innerHTML = (S.opts.layout === 'C') ? renderCards(list) : renderPaper(list);
    lastAddedCmtId = '';
    hydrateMediaDom(body);
    if (multiSel.on) { syncMultiSelUI(); }
  }
  function renderPaper(list) {
    var gs = groupByDay(list), h = '<div class="inner">';
    var mdCls = !(S && S.opts && S.opts.mdEnabled === false) ? ' md-body' : '';
    if (!gs.length) { return '<div class="inner"><p style="color:var(--w-mid)">暂无</p></div>'; }
    gs.forEach(function (g) {
      h += '<div class="dayhead" data-day="' + g.d + '"><span class="d">' + dayLabel(g.d) + '</span><span class="w">' + weekday(g.d) + '</span></div>';
      g.items.forEach(function (e) {
        var p = personaById(e.pid);
        h += '<div class="entry" data-eid="' + e.id + '" data-day="' + g.d + '"><div class="t">' + fmtClockHM(e.at) + '</div>'
          + '<div class="x' + mdCls + '">' + renderEntryBodyHTML(e.x) + '</div>'
          + entryMediaHTML(e)
          + (p.n ? '<div class="sig"><span class="dot" style="background:' + p.c + '"></span>' + esc(p.n) + '</div>' : '')
          + entryCommentsHTML(e)
          + '</div>';
      });
    });
    return h + '</div>';
  }
  function renderCards(list) {
    var gs = groupByDay(list), h = '';
    var mdCls = !(S && S.opts && S.opts.mdEnabled === false) ? ' md-body' : '';
    if (!gs.length) { return '<p style="color:var(--w-mid);font-size:12px">暂无</p>'; }
    gs.forEach(function (g) {
      h += '<div class="dayhead" data-day="' + g.d + '"><span class="d">' + dayLabel(g.d) + '</span><span class="w">' + weekday(g.d) + '</span></div>';
      g.items.forEach(function (e) {
        var p = personaById(e.pid);
        h += '<div class="entry" data-eid="' + e.id + '" data-day="' + g.d + '"><div class="hd">' + (p.n ? '<span class="dot" style="background:' + p.c + '"></span>' + esc(p.n) : '')
          + '<span style="margin-left:auto">' + fmtClockHM(e.at) + '</span></div>'
          + '<div class="x' + mdCls + '">' + renderEntryBodyHTML(e.x) + '</div>'
          + entryMediaHTML(e)
          + entryCommentsHTML(e)
          + '</div>';
      });
    });
    return h;
  }
  /* ── 设置跳转（统一走主应用设置 → Whisper） ── */
  function openAppSettings() {
    closeRoot();
    try {
      if (window.AR && AR.Panels && AR.Panels.openSettingsFromExternal) {
        AR.Panels.openSettingsFromExternal({ cat: 'whisper' }, { type: 'whisper', label: 'Whisper' });
      } else {
        if (window.AR && AR.UI && AR.UI.show) { AR.UI.show('settings'); }
        if (window.AR && AR.Panels && AR.Panels.openSettingsCat) { AR.Panels.openSettingsCat('whisper'); }
      }
    } catch (e0) { }
  }
  /* 取色统一走 app 的取色器（不要再实现第二套） */
  function pickColor(initialHex, onPick) {
    if (window.AR && AR.UI && AR.UI.openColorPicker) {
      AR.UI.openColorPicker(initialHex || '#000000', function (hex) { onPick(hex); });
      return;
    }
    onPick(initialHex || '#000000');
  }
  function getPath(path) { var p = path.split('.'), v = S.theme; for (var i = 0; i < p.length; i++) { v = v[p[i]]; } return v; }
  function setPath(path, val) { var p = path.split('.'), v = S.theme; for (var i = 0; i < p.length - 1; i++) { v = v[p[i]]; } v[p[p.length - 1]] = val; }

  /* ── 目录抽屉（双视图：原版时间轴 ⇄ 迷你月历网格 + 旋钮图标 / 内容区纯淡入） ── */
  var tocState = { open: false, dir: 'right', day: '', bookId: '', collapsedYm: {}, calYm: '', calPick: false };
  var tocViewAnim = null;

  function getTocMode() {
    return (S && S.opts && S.opts.tocMode === 'calendar') ? 'calendar' : 'timeline';
  }
  function updateTocModeBtn() {
    var btn = $('tocModeBtn');
    if (!btn) { return; }
    var isCal = getTocMode() === 'calendar';
    btn.classList.toggle('is-cal', isCal);
    var tip = isCal ? '切回时间轴列表' : '切到月历视图';
    btn.title = tip;
    btn.setAttribute('aria-label', tip);
  }
  function playTocViewAnim(dirHint) {
    if (!dirHint || lbReducedMotion()) { return; }
    var tl = $('tocList');
    if (!tl || !tl.animate) { return; }
    if (tocViewAnim) { try { tocViewAnim.cancel(); } catch (e) { } tocViewAnim = null; }
    tocViewAnim = tl.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      { duration: 175, easing: 'ease-out' }
    );
    tocViewAnim.onfinish = function () { tocViewAnim = null; };
  }
  function tocData() {
    var curB = bookById(S.last.bid);
    var b = (curB && isBookVisible(curB)) ? curB : visibleBooks()[0];
    if (!b) { return { book: null, list: [], gs: [], byDay: {}, byYm: {}, yms: [], years: [] }; }
    var list = entriesOf(b.id).filter(function (e) { return S.opts.filter === 'all' || e.pid === S.opts.filter; });
    var gs = groupByDay(list);
    var byDay = {}, byYm = {}, yms = [], years = [], ymSeen = {}, ySeen = {};
    for (var i = 0; i < gs.length; i++) {
      var g = gs[i];
      var ym = g.d.slice(0, 7);
      var yr = g.d.slice(0, 4);
      byDay[g.d] = g;
      if (!byYm[ym]) { byYm[ym] = []; }
      byYm[ym].push(g);
      if (!ymSeen[ym]) { ymSeen[ym] = 1; yms.push(ym); }
      if (!ySeen[yr]) { ySeen[yr] = 1; years.push(yr); }
    }
    return { book: b, list: list, gs: gs, byDay: byDay, byYm: byYm, yms: yms, years: years };
  }
  function tocList() {
    var data = tocData();
    if (!data.book) {
      $('tocSub').textContent = '0 本';
      return '<div class="m">还没有日记本</div>';
    }
    $('tocSub').textContent = data.book.name + ' · ' + data.gs.length + ' 天 · ' + data.list.length + ' 条';
    if (!data.gs.length) { return '<div class="m">这本还没有内容</div>'; }

    var todayKey = new Date().getFullYear() + '-' + p2(new Date().getMonth() + 1) + '-' + p2(new Date().getDate());
    var mode = getTocMode();

    if (mode === 'calendar') {
      var calYm = (tocState.calYm && data.byYm[tocState.calYm]) ? tocState.calYm : data.yms[0];
      tocState.calYm = calYm;
      var idx = data.yms.indexOf(calYm);
      var hasNewer = idx > 0;
      var hasOlder = idx >= 0 && idx < data.yms.length - 1;
      var y = Number(calYm.slice(0, 4));
      var m = Number(calYm.slice(5, 7));

      var ch = '<div class="toc-cal">';
      ch += '<div class="toc-cal-nav">'
        + '<button type="button" class="toc-cnav" data-cnav="prev"' + (hasOlder ? '' : ' disabled') + ' title="上个月">‹</button>'
        + '<button type="button" class="toc-ctitle" data-ctitle="1">' + y + ' 年 ' + m + ' 月 ▾</button>'
        + '<button type="button" class="toc-cnav" data-cnav="next"' + (hasNewer ? '' : ' disabled') + ' title="下个月">›</button>'
        + '</div>';

      if (tocState.calPick) {
        ch += '<div class="toc-ym-pick">';
        for (var yi = 0; yi < data.years.length; yi++) {
          var yr = data.years[yi];
          ch += '<div class="toc-ym-yr">' + yr + ' 年</div><div class="toc-ym-grid">';
          for (var mo = 1; mo <= 12; mo++) {
            var k = yr + '-' + p2(mo);
            var cnt = data.byYm[k] ? data.byYm[k].length : 0;
            var on = k === calYm;
            ch += '<button type="button" class="toc-ym-btn' + (on ? ' on' : '') + (cnt ? '' : ' off') + '" data-pickym="' + k + '"' + (cnt ? '' : ' disabled') + '>' + mo + '月</button>';
          }
          ch += '</div>';
        }
        ch += '</div></div>';
        return ch;
      }

      ch += '<div class="toc-cal-wk"><i>一</i><i>二</i><i>三</i><i>四</i><i>五</i><i>六</i><i>日</i></div>';
      var firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;
      var dim = new Date(y, m, 0).getDate();
      ch += '<div class="toc-cal-grid">';
      for (var pad = 0; pad < firstDow; pad++) { ch += '<span class="toc-cal-empty"></span>'; }
      for (var d = 1; d <= dim; d++) {
        var dk = calYm + '-' + p2(d);
        var rec = data.byDay[dk];
        var isCur = dk === tocState.day;
        var isTd = dk === todayKey;
        var dots = rec ? Math.min(3, rec.items.length) : 0;
        var dotH = '<span class="toc-cal-dots">';
        for (var di = 0; di < dots; di++) { dotH += '<i></i>'; }
        dotH += '</span>';
        ch += '<button type="button" class="toc-cal-cell' + (rec ? ' has' : ' off') + (isCur ? ' cur' : '') + (isTd ? ' today' : '') + '"'
          + (rec ? (' data-day="' + dk + '"') : ' disabled') + '>'
          + '<span class="toc-cd-n">' + d + '</span>' + dotH + '</button>';
      }
      ch += '</div>';
      var mList = data.byYm[calYm] || [];
      var mEntries = 0;
      for (var mi = 0; mi < mList.length; mi++) { mEntries += mList[mi].items.length; }
      ch += '<div class="toc-cal-foot"><span>本月 ' + mList.length + ' 天 · ' + mEntries + ' 条</span>'
        + '<button type="button" class="toc-cal-latest" data-day="' + data.gs[0].d + '">回最新</button></div>';
      ch += '</div>';
      return ch;
    }

    /* 时间轴视图：完整保留原版无框书卷样式（月份细分割线 + 原生 .day 行），点月份线原地平滑折叠/展开 */
    var h = '';
    for (var ymI = 0; ymI < data.yms.length; ymI++) {
      var ymKey = data.yms[ymI];
      var mDays = data.byYm[ymKey] || [];
      var isFolded = !!tocState.collapsedYm[ymKey];
      h += '<button type="button" class="m m-toggle' + (isFolded ? ' folded' : '') + '" data-toc-ym="' + ymKey + '" aria-expanded="' + (isFolded ? 'false' : 'true') + '">'
        + '<span>' + ymKey.slice(0, 4) + ' 年 ' + Number(ymKey.slice(5, 7)) + ' 月</span>'
        + '<em class="m-cnt">' + mDays.length + ' 天</em>'
        + '</button>';
      h += '<div class="toc-macc' + (isFolded ? ' folded' : '') + '" data-toc-acc="' + ymKey + '"><div class="toc-macc-in">';
      for (var md = 0; md < mDays.length; md++) {
        var g = mDays[md];
        var dd = Number(g.d.slice(8, 10));
        var cls = 'day' + (tocState.day === g.d ? ' cur' : '') + (g.d === todayKey ? ' today' : '');
        h += '<button type="button" class="' + cls + '" data-day="' + g.d + '">'
          + '<span class="dd">' + dd + ' 日</span><span class="w">' + weekday(g.d) + '</span>'
          + '<span class="n">' + g.items.length + ' 条</span></button>';
      }
      h += '</div></div>';
    }
    return h;
  }
  function renderTocBody(scrollToCur, animDir) {
    updateTocModeBtn();
    var tl = $('tocList');
    if (!tl) { return; }
    tl.innerHTML = tocList();
    if (scrollToCur) {
      var cur = tl.querySelector('.day.cur');
      if (cur) {
        var cr = cur.getBoundingClientRect();
        var tr = tl.getBoundingClientRect();
        tl.scrollTop += (cr.top - tr.top) - (tl.clientHeight - cr.height) / 2;
      }
    }
    Array.prototype.forEach.call(tl.querySelectorAll('[data-day]'), function (b) {
      b.onclick = function () { if (tocDragSuppressClick) { return; } gotoDay(b.getAttribute('data-day')); };
    });
    Array.prototype.forEach.call(tl.querySelectorAll('[data-toc-ym]'), function (b) {
      b.onclick = function () {
        if (tocDragSuppressClick) { return; }
        var k = b.getAttribute('data-toc-ym');
        var nextFolded = !tocState.collapsedYm[k];
        tocState.collapsedYm[k] = nextFolded;
        b.classList.toggle('folded', nextFolded);
        b.setAttribute('aria-expanded', nextFolded ? 'false' : 'true');
        var acc = tl.querySelector('[data-toc-acc="' + k + '"]');
        if (acc) { acc.classList.toggle('folded', nextFolded); }
      };
    });
    Array.prototype.forEach.call(tl.querySelectorAll('[data-cnav]'), function (b) {
      b.onclick = function () {
        if (tocDragSuppressClick) { return; }
        var d = tocData();
        var idx = d.yms.indexOf(tocState.calYm);
        if (idx < 0) { return; }
        var dir = b.getAttribute('data-cnav');
        if (dir === 'prev' && idx < d.yms.length - 1) { tocState.calYm = d.yms[idx + 1]; }
        else if (dir === 'next' && idx > 0) { tocState.calYm = d.yms[idx - 1]; }
        else { return; }
        tocState.calPick = false;
        renderTocBody(false, dir === 'prev' ? 'out' : 'in');
      };
    });
    var ct = tl.querySelector('[data-ctitle]');
    if (ct) {
      ct.onclick = function () {
        if (tocDragSuppressClick) { return; }
        tocState.calPick = !tocState.calPick;
        renderTocBody(false, tocState.calPick ? 'in' : 'out');
      };
    }
    Array.prototype.forEach.call(tl.querySelectorAll('[data-pickym]'), function (b) {
      b.onclick = function () {
        if (tocDragSuppressClick) { return; }
        tocState.calYm = b.getAttribute('data-pickym');
        tocState.calPick = false;
        renderTocBody(false, 'out');
      };
    });
    if (animDir) { playTocViewAnim(animDir); }
  }
  function tocWidth() {
    var el = $('toc');
    var w = el ? el.offsetWidth : 0;
    return w > 40 ? w : Math.min(252, Math.round(window.innerWidth * 0.64));
  }
  var tocRaf = 0, tocPending = null, tocDragSuppressClick = false;
  function cancelTocRaf() {
    if (tocRaf) { cancelAnimationFrame(tocRaf); tocRaf = 0; }
    tocPending = null;
  }
  function setTocProgress(dir, p, cachedWidth) {
    var clamped = Math.max(0, Math.min(1, p));
    tocPending = { dir: dir, p: clamped, w: cachedWidth || 0 };
    if (tocRaf) { return; }
    tocRaf = requestAnimationFrame(function () {
      tocRaf = 0;
      var v = tocPending;
      if (!v) { return; }
      var el = $('toc');
      var off = (1 - v.p) * ((v.w || tocWidth()) + 14);
      el.style.transform = v.dir === 'right' ? 'translate3d(' + off.toFixed(1) + 'px,0,0)' : 'translate3d(' + (-off).toFixed(1) + 'px,0,0)';
      $('tocMask').style.opacity = String(v.p);
    });
  }
  function syncTocContent(dir) {
    var el = $('toc');
    var d = dir === 'left' ? 'left' : 'right';
    tocState.dir = d;
    /* 当前读到的日期高亮（兼容分组与无分组平铺模式） */
    tocState.day = '';
    var days = $('wBody').querySelectorAll('[data-day]');
    for (var i = 0; i < days.length; i++) {
      var r = days[i].getBoundingClientRect();
      if (r.height > 0 && r.bottom > 120) { tocState.day = days[i].getAttribute('data-day'); break; }
    }
    tocState.calPick = false;
    var curBook = tocData().book;
    var curBid = curBook ? curBook.id : '';
    if (tocState.bookId !== curBid) {
      tocState.bookId = curBid;
      tocState.collapsedYm = {};
      tocState.calYm = '';
    }
    if (tocState.day) {
      var ymCur = tocState.day.slice(0, 7);
      tocState.collapsedYm[ymCur] = false;
      tocState.calYm = ymCur;
    }
    renderTocBody(true);
    el.classList.add('noanim');
    el.classList.remove('from-left', 'from-right');
    el.classList.add(d === 'left' ? 'from-left' : 'from-right');
    void el.offsetWidth;
    el.classList.remove('noanim');
  }
  function finishTocOpen(dir) {
    cancelTocRaf();
    var el = $('toc'), m = $('tocMask');
    var d = dir === 'left' ? 'left' : 'right';
    el.classList.remove('dragging');
    void el.offsetWidth;
    el.classList.remove('from-left', 'from-right');
    el.classList.add(d === 'left' ? 'from-left' : 'from-right');
    el.style.transform = '';
    el.classList.add('on');
    m.style.transition = '';
    m.style.opacity = '';
    m.classList.add('on');
    tocState.open = true;
    tocState.dir = d;
    var stageEl = $('whRoot');
    if (stageEl) { stageEl.scrollLeft = 0; stageEl.scrollTop = 0; }
  }
  function openToc(dir) {
    cancelTocRaf();
    var el = $('toc');
    /* 换边时先关掉过渡并强制回流，否则会从上一侧"飞"到另一侧 */
    var m = $('tocMask');
    el.classList.add('noanim');
    el.classList.remove('from-left', 'from-right', 'dragging', 'on');
    el.style.transform = '';
    m.classList.remove('on');
    m.style.transition = 'none';
    m.style.opacity = '0';
    syncTocContent(dir);
    void el.offsetWidth;
    m.style.transition = '';
    requestAnimationFrame(function () {
      el.classList.add('on');
      m.style.opacity = '';
      m.classList.add('on');
    });
    tocState.open = true;
    var stageEl = $('whRoot');
    stageEl.scrollLeft = 0; stageEl.scrollTop = 0;
  }
  function gotoDay(day) {
    closeToc();
    var sel = S.opts.grouped ? '.dayhead[data-day="' + day + '"]' : '.entry[data-day="' + day + '"]';
    var target = $('wBody').querySelector(sel)
      || $('wBody').querySelector('.entry[data-day="' + day + '"]')
      || $('wBody').querySelector('[data-day="' + day + '"]');
    if (!target) { return; }
    target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    try { $('whRoot').scrollLeft = 0; $('whRoot').scrollTop = 0; } catch (e2) { }
    var ent = (target.classList && target.classList.contains('entry')) ? target : null;
    if (!ent) {
      var nx = target.nextElementSibling;
      ent = nx && (nx.classList && nx.classList.contains('entry') ? nx : (nx.querySelector ? nx.querySelector('.entry') : null));
    }
    if (ent) { ent.classList.add('hl'); setTimeout(function () { ent.classList.remove('hl'); }, 1400); }
  }
  function closeToc() {
    cancelTocRaf();
    var el = $('toc'), m = $('tocMask');
    el.classList.remove('dragging');
    void el.offsetWidth;
    el.style.transform = '';
    el.classList.remove('on');
    m.style.transition = '';
    m.style.opacity = '';
    m.classList.remove('on');
    tocState.open = false;
  }
  $('tocMask').addEventListener('click', function () {
    if (tocDragSuppressClick) { tocDragSuppressClick = false; return; }
    closeToc();
  });
  $('tocClose').addEventListener('click', closeToc);
  if ($('tocModeBtn')) {
    $('tocModeBtn').addEventListener('click', function () {
      var toCal = getTocMode() !== 'calendar';
      S.opts.tocMode = toCal ? 'calendar' : 'timeline';
      tocState.calPick = false;
      save();
      renderTocBody(!toCal, toCal ? 'in' : 'out');
    });
  }

  /* 横滑：跟手拖（触摸 + 指针），往哪滑就从哪侧出来；打开后支持反向滑关 */
  (function () {
    var body = $('wBody'), tocEl = $('toc'), tocMaskEl = $('tocMask');
    var st = { mode: '', tracking: false, dragging: false, sx: 0, sy: 0, t0: 0, dir: 'right', lastP: 0, isTouch: false };
    function canStartOpen(target) {
      if (tocState.open || lbState.open || (mask && mask.classList.contains('on'))) { return false; }
      if (target && target.closest && target.closest('textarea,input')) { return false; }
      return true;
    }
    function startOpen(x, y, isTouch) {
      st.mode = 'open'; st.tracking = true; st.dragging = false;
      st.sx = x; st.sy = y; st.t0 = Date.now(); st.dir = 'right'; st.lastP = 0; st.isTouch = !!isTouch;
    }
    function startClose(x, y, isTouch) {
      if (!tocState.open) { return; }
      st.mode = 'close'; st.tracking = true; st.dragging = false;
      st.sx = x; st.sy = y; st.t0 = Date.now(); st.dir = tocState.dir || 'right'; st.lastP = 1; st.isTouch = !!isTouch;
    }
    function moveDrag(x, y, ev) {
      if (!st.tracking) { return; }
      var dx = x - st.sx, dy = y - st.sy;
      if (st.mode === 'open') {
        if (!st.dragging) {
          if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) * 1.1) { st.tracking = false; return; }
          if (Math.abs(dx) < 16 || Math.abs(dx) < Math.abs(dy) * 1.25) { return; }
          st.dragging = true;
          st.dir = dx < 0 ? 'right' : 'left';
          cancelTocRaf();
          syncTocContent(st.dir);
          tocEl.classList.remove('on');
          tocEl.classList.add('dragging');
          tocMaskEl.style.transition = 'none';
          tocMaskEl.style.opacity = '0';
        }
        if (ev && ev.cancelable) { ev.preventDefault(); }
        var signedOpen = st.dir === 'right' ? -dx : dx;
        var wOpen = tocWidth() + 14;
        st.lastP = Math.max(0, Math.min(1, signedOpen / wOpen));
        setTocProgress(st.dir, st.lastP);
        return;
      }
      if (st.mode === 'close') {
        var closeDx = st.dir === 'right' ? dx : -dx;
        if (!st.dragging) {
          if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx) * 1.1) { st.tracking = false; return; }
          if (closeDx < 14 || Math.abs(dx) < Math.abs(dy) * 1.25) { return; }
          st.dragging = true;
          cancelTocRaf();
          tocEl.classList.add('dragging');
          tocMaskEl.style.transition = 'none';
        }
        if (ev && ev.cancelable) { ev.preventDefault(); }
        var wClose = tocWidth() + 14;
        st.lastP = Math.max(0, Math.min(1, 1 - (closeDx / wClose)));
        setTocProgress(st.dir, st.lastP);
      }
    }
    function endDrag(x, y, cancelled) {
      if (!st.tracking) { return; }
      var mode = st.mode, wasDrag = st.dragging, dir = st.dir, lastP = st.lastP;
      var sx = st.sx, sy = st.sy, t0 = st.t0;
      st.tracking = false; st.dragging = false; st.mode = '';
      if (mode === 'open') {
        if (cancelled) {
          if (wasDrag) { closeToc(); }
          return;
        }
        if (wasDrag) {
          tocDragSuppressClick = true;
          setTimeout(function () { tocDragSuppressClick = false; }, 160);
          var dt = Math.max(1, Date.now() - t0);
          var signed = dir === 'right' ? -(x - sx) : (x - sx);
          var vel = signed / dt;
          if (lastP >= 0.34 || (signed >= 48 && vel > 0.42)) { finishTocOpen(dir); }
          else { closeToc(); }
          return;
        }
        var dx = x - sx, dy = y - sy;
        if (Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 1.25) { return; }
        openToc(dx < 0 ? 'right' : 'left');
        return;
      }
      if (mode === 'close') {
        if (!wasDrag) { return; }
        tocDragSuppressClick = true;
        setTimeout(function () { tocDragSuppressClick = false; }, 160);
        if (cancelled) { finishTocOpen(dir); return; }
        var dt2 = Math.max(1, Date.now() - t0);
        var closeDx2 = dir === 'right' ? (x - sx) : -(x - sx);
        var vel2 = closeDx2 / dt2;
        if (lastP <= 0.68 || (closeDx2 >= 44 && vel2 > 0.38)) { closeToc(); }
        else { finishTocOpen(dir); }
      }
    }
    body.addEventListener('touchstart', function (e) {
      if (!e.touches || e.touches.length !== 1 || !canStartOpen(e.target)) { return; }
      startOpen(e.touches[0].clientX, e.touches[0].clientY, true);
    }, { passive: true });
    body.addEventListener('touchmove', function (e) {
      if (!st.tracking || !st.isTouch || st.mode !== 'open' || !e.touches || !e.touches.length) { return; }
      moveDrag(e.touches[0].clientX, e.touches[0].clientY, e);
    }, { passive: false });
    body.addEventListener('touchend', function (e) {
      if (!st.tracking || !st.isTouch || st.mode !== 'open') { return; }
      var t = (e.changedTouches && e.changedTouches[0]) || null;
      endDrag(t ? t.clientX : st.sx, t ? t.clientY : st.sy, false);
    });
    body.addEventListener('touchcancel', function () {
      if (!st.tracking || !st.isTouch || st.mode !== 'open') { return; }
      endDrag(st.sx, st.sy, true);
    });
    [tocEl, tocMaskEl].forEach(function (el) {
      if (!el) { return; }
      el.addEventListener('touchstart', function (e) {
        if (!e.touches || e.touches.length !== 1 || !tocState.open) { return; }
        startClose(e.touches[0].clientX, e.touches[0].clientY, true);
      }, { passive: true });
      el.addEventListener('touchmove', function (e) {
        if (!st.tracking || !st.isTouch || st.mode !== 'close' || !e.touches || !e.touches.length) { return; }
        moveDrag(e.touches[0].clientX, e.touches[0].clientY, e);
      }, { passive: false });
      el.addEventListener('touchend', function (e) {
        if (!st.tracking || !st.isTouch || st.mode !== 'close') { return; }
        var t = (e.changedTouches && e.changedTouches[0]) || null;
        endDrag(t ? t.clientX : st.sx, t ? t.clientY : st.sy, false);
      });
      el.addEventListener('touchcancel', function () {
        if (!st.tracking || !st.isTouch || st.mode !== 'close') { return; }
        endDrag(st.sx, st.sy, true);
      });
      el.addEventListener('pointerdown', function (e) {
        if (e.pointerType === 'touch' || (e.button != null && e.button !== 0)) { return; }
        if (!tocState.open) { return; }
        startClose(e.clientX, e.clientY, false);
      });
    });
    body.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch' || (e.button != null && e.button !== 0)) { return; }
      if (!canStartOpen(e.target)) { return; }
      startOpen(e.clientX, e.clientY, false);
    });
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('pointermove', function (e) {
        if (!st.tracking || st.isTouch || e.pointerType === 'touch') { return; }
        moveDrag(e.clientX, e.clientY, e);
      });
      window.addEventListener('pointerup', function (e) {
        if (!st.tracking || st.isTouch || e.pointerType === 'touch') { return; }
        endDrag(e.clientX, e.clientY, false);
      });
      window.addEventListener('pointercancel', function (e) {
        if (!st.tracking || st.isTouch || e.pointerType === 'touch') { return; }
        endDrag(st.sx, st.sy, true);
      });
    }
  })();

  /* ── 单条纯文本与排版卡片图片生成 ── */
  function formatEntryPlainText(e, book, withMeta) {
    var bodyTxt = previewText(e.x || '');
    var includeMeta = (withMeta === undefined) ? !!(S && S.opts && S.opts.copyWithMeta) : !!withMeta;
    if (!includeMeta) { return bodyTxt; }
    var p = personaById(e.pid);
    var d = String(e.at || '').slice(0, 10);
    var tm = fmtClockHM(e.at);
    var out = dayLabel(d) + ' ' + weekday(d) + (tm ? ' ' + tm : '') + (book ? ' · ' + book.name : '') + '\n\n' + bodyTxt;
    if (e.media && e.media.length) {
      out += '\n\n[附 ' + e.media.length + ' 张图片]';
    }
    if (p.n) { out += '\n\n—— ' + p.n; }
    var cmts = aliveCommentsOf(e);
    if (cmts.length) {
      out += '\n\n追记：';
      cmts.forEach(function (c) {
        var cp = personaById(c.pid);
        out += '\n· ' + (cp.n ? '[' + cp.n + '] ' : '') + fmtShortMDHM(c.at) + '：' + c.x;
      });
    }
    return out;
  }

  function copyEntryPlain(e) {
    if (!e) { return; }
    var bk = bookById(e.bid) || bookByIdAny(e.bid);
    var tx = formatEntryPlainText(e, bk);
    if (window.AR && AR.Bridge && AR.Bridge.copy) { AR.Bridge.copy(tx); }
    else { try { navigator.clipboard.writeText(tx); toast('已复制纯文本'); } catch (err) { toast('复制失败'); } }
  }

  function wrapCanvasLines(ctx, text, maxW) {
    var paras = String(text || '').split(/\r?\n/);
    var out = [];
    paras.forEach(function (para) {
      if (!para) { out.push(''); return; }
      var line = '';
      for (var i = 0; i < para.length; i++) {
        var ch = para[i];
        var test = line + ch;
        if (ctx.measureText(test).width > maxW && line.length > 0) {
          out.push(line);
          line = ch;
        } else {
          line = test;
        }
      }
      if (line) { out.push(line); }
    });
    return out;
  }

  function loadHtmlImage(src) {
    return new Promise(function (resolve) {
      if (!src || typeof Image === 'undefined') { resolve(null); return; }
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = src;
    });
  }

  function hexLuminance(hex) {
    var h = String(hex || '').trim().replace('#', '');
    if (h.length === 3) { h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]; }
    if (!/^[0-9a-fA-F]{6}$/.test(h)) { return 245; }
    var r = parseInt(h.slice(0, 2), 16);
    var g = parseInt(h.slice(2, 4), 16);
    var b = parseInt(h.slice(4, 6), 16);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  function fillRoundRect(ctx, x, y, w, h, r) {
    var rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function canvasFontSpec(seg, fs, bodyFontFamily, forceBold) {
    if (seg && seg.code) {
      return '400 ' + Math.max(16, Math.round(fs * 0.88)) + 'px "Cascadia Mono",Consolas,"SF Mono",monospace';
    }
    var style = (seg && seg.italic) ? 'italic ' : '';
    var weight = ((seg && seg.bold) || forceBold) ? '700 ' : '';
    return style + weight + fs + 'px ' + bodyFontFamily;
  }

  function wrapRichRuns(ctx, runs, fs, bodyFontFamily, maxW, forceBold) {
    var lines = [];
    var curSegs = [], curW = 0;
    var flushLine = function () {
      lines.push({ segs: curSegs, w: curW });
      curSegs = [];
      curW = 0;
    };
    if (!runs || !runs.length) { flushLine(); return lines; }
    for (var ri = 0; ri < runs.length; ri++) {
      var run = runs[ri];
      var txt = String(run.text || '');
      if (!txt) { continue; }
      ctx.font = canvasFontSpec(run, fs, bodyFontFamily, forceBold);
      var pad = run.code ? 10 : 0;
      var buf = '', bufW = 0;
      for (var ci = 0; ci < txt.length; ci++) {
        var code = txt.charCodeAt(ci);
        var ch = txt[ci];
        if (code >= 0xD800 && code <= 0xDBFF && ci + 1 < txt.length) {
          ch += txt[ci + 1];
          ci++;
        }
        var cw = ctx.measureText(ch).width;
        var needW = curW + bufW + cw + (buf ? 0 : pad);
        if (needW > maxW && (curSegs.length > 0 || buf.length > 0)) {
          if (buf) {
            curSegs.push({ text: buf, bold: run.bold, italic: run.italic, strike: run.strike, hl: run.hl, code: run.code, w: bufW + pad });
            curW += bufW + pad;
            buf = ''; bufW = 0;
          }
          flushLine();
        }
        buf += ch;
        bufW += cw;
      }
      if (buf) {
        curSegs.push({ text: buf, bold: run.bold, italic: run.italic, strike: run.strike, hl: run.hl, code: run.code, w: bufW + pad });
        curW += bufW + pad;
      }
    }
    flushLine();
    return lines;
  }

  function layoutCardBody(ctx, rawText, useMd, innerW, bodyFontFamily) {
    var blocks = parseMarkdownBlocks(rawText, useMd);
    var rows = [], quoteSpans = [];
    var yOff = 0;
    for (var bi = 0; bi < blocks.length; bi++) {
      var blk = blocks[bi];
      if (blk.type === 'blank') {
        yOff += 52;
        continue;
      }
      if (bi > 0 && blocks[bi - 1].type !== 'blank') { yOff += (blk.type === 'heading' ? 14 : 10); }
      if (blk.type === 'hr') {
        rows.push({ kind: 'hr', yOff: yOff + 10 });
        yOff += 26;
      } else if (blk.type === 'heading') {
        var fs = blk.level === 1 ? 38 : (blk.level === 2 ? 34 : 31);
        var lh = Math.round(fs * 1.55);
        var wLines = wrapRichRuns(ctx, blk.lines[0].runs, fs, bodyFontFamily, innerW, true);
        for (var hi = 0; hi < wLines.length; hi++) {
          rows.push({ kind: 'line', segs: wLines[hi].segs, xOff: 0, yOff: yOff, fs: fs, forceBold: true, isQuote: false });
          yOff += lh;
        }
        yOff += 4;
      } else if (blk.type === 'quote') {
        var qTop = yOff - 22;
        for (var qi = 0; qi < blk.lines.length; qi++) {
          var qLines = wrapRichRuns(ctx, blk.lines[qi].runs, 30, bodyFontFamily, innerW - 26, false);
          for (var qli = 0; qli < qLines.length; qli++) {
            rows.push({ kind: 'line', segs: qLines[qli].segs, xOff: 26, yOff: yOff, fs: 30, forceBold: false, isQuote: true });
            yOff += 48;
          }
        }
        quoteSpans.push({ top: qTop, bot: yOff - 36 });
      } else if (blk.type === 'code') {
        var cLines = String(blk.code || '').split('\n');
        for (var ci = 0; ci < cLines.length; ci++) {
          rows.push({ kind: 'line', segs: [{ text: cLines[ci], bold: false, italic: false, strike: false, hl: false, code: true }], xOff: 14, yOff: yOff, fs: 27, forceBold: false, isQuote: false });
          yOff += 42;
        }
      } else if (blk.type === 'ul' || blk.type === 'ol') {
        for (var li = 0; li < blk.items.length; li++) {
          var it = blk.items[li];
          var marker = blk.type === 'ol' ? (String(it.num) + '.') : (it.todo ? (it.done ? '☑' : '☐') : '•');
          var mLines = wrapRichRuns(ctx, it.runs, 31, bodyFontFamily, innerW - 36, false);
          for (var mli = 0; mli < mLines.length; mli++) {
            rows.push({ kind: 'line', segs: mLines[mli].segs, xOff: 36, yOff: yOff, fs: 31, forceBold: false, isQuote: false, bullet: mli === 0 ? marker : '' });
            yOff += 49;
          }
        }
      } else {
        for (var pi = 0; pi < blk.lines.length; pi++) {
          var pLines = wrapRichRuns(ctx, blk.lines[pi].runs, 32, bodyFontFamily, innerW, false);
          for (var pli = 0; pli < pLines.length; pli++) {
            rows.push({ kind: 'line', segs: pLines[pli].segs, xOff: 0, yOff: yOff, fs: 32, forceBold: false, isQuote: false });
            yOff += 52;
          }
        }
      }
    }
    if (!blocks.length) { yOff = 52; }
    return { rows: rows, quoteSpans: quoteSpans, totalH: yOff };
  }

  function loadEntryCardAssets(e, opt, tctx, innerW, contentLeft, bodyFontFamily) {
    var useMd = !!(opt.renderMd && !(S.opts && S.opts.mdEnabled === false));
    var bodyLayout = layoutCardBody(tctx, e.x || '', useMd, innerW, bodyFontFamily);
    var cmts = opt.showComments ? aliveCommentsOf(e) : [];
    tctx.font = '24px ' + bodyFontFamily;
    var cmtBlocks = cmts.map(function (c) {
      return { c: c, p: personaById(c.pid), lines: wrapCanvasLines(tctx, c.x || '', innerW - 28) };
    });
    var mediaList = (opt.showMedia && Array.isArray(e.media)) ? e.media.slice(0, 4) : [];
    return Promise.all(mediaList.map(function (m) {
      return loadMediaLocal(m.id).then(function (rec) {
        return rec && rec.dataUrl ? loadHtmlImage(rec.dataUrl) : null;
      });
    })).then(function (imgs) {
      var validImgs = imgs.filter(Boolean);
      var mediaH = 0;
      var imgLayouts = [];
      if (validImgs.length === 1) {
        var im0 = validImgs[0];
        var drawW = innerW;
        var drawH = Math.max(120, Math.round(drawW * (im0.height / Math.max(1, im0.width))));
        imgLayouts.push({ img: im0, x: contentLeft, yOff: 0, w: drawW, h: drawH, fit: 'contain' });
        mediaH = drawH + 24;
      } else if (validImgs.length > 1) {
        var gap = 14, curYOff = 0;
        var rowSets = (validImgs.length === 2)
          ? [[validImgs[0], validImgs[1]]]
          : (validImgs.length === 3 ? [[validImgs[0], validImgs[1]], [validImgs[2]]] : [[validImgs[0], validImgs[1]], [validImgs[2], validImgs[3]]]);
        for (var ri = 0; ri < rowSets.length; ri++) {
          var rowIms = rowSets[ri];
          if (rowIms.length === 1) {
            var imSolo = rowIms[0];
            var aspSolo = imSolo.height / Math.max(1, imSolo.width);
            var hSolo = Math.min(680, Math.max(140, Math.round(innerW * aspSolo)));
            imgLayouts.push({ img: imSolo, x: contentLeft, yOff: curYOff, w: innerW, h: hSolo, fit: 'contain' });
            curYOff += hSolo + gap;
          } else {
            var ia = rowIms[0], ib = rowIms[1];
            var ra = whClampRatio(ia.width, ia.height, 1.25);
            var rb = whClampRatio(ib.width, ib.height, 1.25);
            var rowH = Math.max(140, Math.min(540, Math.round((innerW - gap) / (ra + rb))));
            var w1 = Math.round(ra * rowH);
            var w2 = Math.max(80, (innerW - gap) - w1);
            imgLayouts.push({ img: ia, x: contentLeft, yOff: curYOff, w: w1, h: rowH, fit: 'cover' });
            imgLayouts.push({ img: ib, x: contentLeft + w1 + gap, yOff: curYOff, w: w2, h: rowH, fit: 'cover' });
            curYOff += rowH + gap;
          }
        }
        mediaH = curYOff > 0 ? (curYOff - gap + 24) : 0;
      }
      var p = opt.showPersona ? personaById(e.pid) : { n: '', c: '' };
      var cmtH = 0;
      if (cmtBlocks.length) {
        cmtH += 26;
        cmtBlocks.forEach(function (b) { cmtH += 34 + b.lines.length * 36 + 14; });
      }
      return {
        entry: e,
        bodyLayout: bodyLayout,
        imgLayouts: imgLayouts,
        mediaH: mediaH,
        p: p,
        cmtBlocks: cmtBlocks,
        cmtH: cmtH
      };
    });
  }

  function paintCardCanvasBg(cv, ctx, opt, W, H, outerPad, cBg, cSub) {
    if (opt.frame) {
      var isDarkCard = hexLuminance(cBg) < 128;
      ctx.fillStyle = isDarkCard ? '#0a0a09' : cSub;
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      ctx.shadowColor = isDarkCard ? 'rgba(0,0,0,0.45)' : 'rgba(20,20,19,0.14)';
      ctx.shadowBlur = 28;
      ctx.shadowOffsetY = 10;
      fillRoundRect(ctx, outerPad, outerPad, W - outerPad * 2, H - outerPad * 2, 26);
      ctx.fillStyle = cBg;
      ctx.fill();
      ctx.restore();
      fillRoundRect(ctx, outerPad, outerPad, W - outerPad * 2, H - outerPad * 2, 26);
      ctx.strokeStyle = isDarkCard ? 'rgba(255,255,255,0.10)' : 'rgba(20,20,19,0.08)';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = cBg;
      ctx.fillRect(0, 0, W, H);
    }
  }

  function drawCardEntryContent(ctx, item, y, contentLeft, innerW, bodyFontFamily, cFg, cMid, cSub, cA1) {
    var bodyStartY = y;
    ctx.fillStyle = cA1;
    item.bodyLayout.quoteSpans.forEach(function (qs) {
      ctx.fillRect(contentLeft + 6, bodyStartY + qs.top, 4, Math.max(20, qs.bot - qs.top));
    });
    item.bodyLayout.rows.forEach(function (row) {
      var ry = bodyStartY + row.yOff;
      if (row.kind === 'hr') {
        ctx.fillStyle = cSub;
        ctx.fillRect(contentLeft, ry, innerW, 2);
        return;
      }
      if (row.bullet) {
        ctx.fillStyle = cMid;
        ctx.font = row.fs + 'px ' + bodyFontFamily;
        ctx.fillText(row.bullet, contentLeft + 4, ry);
      }
      var cx = contentLeft + row.xOff;
      for (var si = 0; si < row.segs.length; si++) {
        var seg = row.segs[si];
        ctx.font = canvasFontSpec(seg, row.fs, bodyFontFamily, row.forceBold);
        if (seg.hl) {
          ctx.fillStyle = hexToRgba(cA1, 0.24);
          fillRoundRect(ctx, cx - 2, ry - row.fs * 0.84, seg.w + 4, row.fs * 1.06, 6);
          ctx.fill();
        }
        if (seg.code) {
          ctx.fillStyle = cSub;
          fillRoundRect(ctx, cx, ry - row.fs * 0.82, seg.w, row.fs * 1.02, 6);
          ctx.fill();
        }
        ctx.fillStyle = row.isQuote ? cMid : cFg;
        ctx.fillText(seg.text, seg.code ? (cx + 5) : cx, ry);
        if (seg.strike) {
          ctx.strokeStyle = row.isQuote ? cMid : cFg;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(cx, ry - row.fs * 0.30);
          ctx.lineTo(cx + seg.w, ry - row.fs * 0.30);
          ctx.stroke();
        }
        cx += seg.w;
      }
    });
    y += item.bodyLayout.totalH;

    if (item.imgLayouts.length) {
      y += 8;
      item.imgLayouts.forEach(function (it) {
        var iy = y + it.yOff;
        ctx.save();
        fillRoundRect(ctx, it.x, iy, it.w, it.h, 14);
        ctx.clip();
        if (it.fit === 'contain') {
          ctx.drawImage(it.img, it.x, iy, it.w, it.h);
        } else {
          var sr = Math.max(it.w / Math.max(1, it.img.width), it.h / Math.max(1, it.img.height));
          var dw2 = it.img.width * sr, dh2 = it.img.height * sr;
          ctx.drawImage(it.img, it.x + (it.w - dw2) / 2, iy + (it.h - dh2) / 2, dw2, dh2);
        }
        ctx.restore();
      });
      y += item.mediaH;
    }

    if (item.p.n) {
      y += 8;
      ctx.fillStyle = item.p.c || cA1;
      ctx.beginPath();
      ctx.arc(contentLeft + 7, y - 8, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = cMid;
      ctx.font = '24px ' + bodyFontFamily;
      ctx.fillText(item.p.n, contentLeft + 24, y);
      y += 38;
    } else {
      y += 6;
    }

    if (item.cmtBlocks.length) {
      y += 14;
      var cStart = y - 16;
      item.cmtBlocks.forEach(function (blk) {
        ctx.fillStyle = (blk.p && blk.p.c) || cMid;
        ctx.font = '20px ' + bodyFontFamily;
        var headTxt = (blk.p && blk.p.n ? blk.p.n + ' · ' : '') + fmtShortMDHM(blk.c.at);
        ctx.fillText(headTxt, contentLeft + 24, y);
        y += 32;
        ctx.fillStyle = cFg;
        ctx.font = '24px ' + bodyFontFamily;
        blk.lines.forEach(function (ln) {
          if (ln) { ctx.fillText(ln, contentLeft + 24, y); }
          y += 36;
        });
        y += 14;
      });
      ctx.fillStyle = cSub;
      ctx.fillRect(contentLeft + 4, cStart, 4, Math.max(20, y - cStart - 16));
    }
    return y;
  }

  function resolveCardRenderCfg(overrideOpts) {
    var opt = getCardOpts();
    if (overrideOpts && typeof overrideOpts === 'object') {
      var okK;
      for (okK in overrideOpts) {
        if (Object.prototype.hasOwnProperty.call(overrideOpts, okK) && overrideOpts[okK] !== undefined) { opt[okK] = overrideOpts[okK]; }
      }
    }
    var cs = stage ? getComputedStyle(stage) : null;
    var cBg = (cs && cs.getPropertyValue('--w-bg').trim()) || '#faf9f5';
    var cFg = (cs && cs.getPropertyValue('--w-fg').trim()) || '#141413';
    var cMid = (cs && cs.getPropertyValue('--w-mid').trim()) || '#8a867c';
    var cSub = (cs && cs.getPropertyValue('--w-subtle').trim()) || '#e8e6dc';
    var cA1 = (cs && cs.getPropertyValue('--w-a1').trim()) || '#8DC6CD';
    var useSerif = (S.opts && S.opts.font === 'serif');
    var bodyFontFamily = useSerif ? SERIF : UI_FONT_STACK;
    var W = 900;
    var outerPad = opt.frame ? 36 : 0;
    var padX = opt.frame ? 56 : 68;
    var padTop = opt.frame ? 64 : 70;
    var padBot = opt.frame ? 54 : 60;
    var contentLeft = outerPad + padX;
    var innerW = W - contentLeft * 2;
    return {
      opt: opt, cBg: cBg, cFg: cFg, cMid: cMid, cSub: cSub, cA1: cA1,
      bodyFontFamily: bodyFontFamily, W: W, outerPad: outerPad,
      padX: padX, padTop: padTop, padBot: padBot, contentLeft: contentLeft, innerW: innerW
    };
  }

  var MAX_CARD_CANVAS_H = 12000;
  var MAX_CARD_REJECT_H = 28000;
  var MAX_CARD_PNG_CHARS = 14000000;
  function renderScaledCardDataUrl(W, H, paintFn) {
    if (H > MAX_CARD_REJECT_H) {
      return Promise.reject(new Error('选中内容过长（超过图片导出上限），请减少条数或分批生成'));
    }
    var cv = document.createElement('canvas');
    var scale = H > MAX_CARD_CANVAS_H ? (MAX_CARD_CANVAS_H / H) : 1;
    cv.width = Math.max(1, Math.round(W * scale));
    cv.height = Math.min(MAX_CARD_CANVAS_H, Math.max(1, H));
    var ctx = cv.getContext('2d');
    if (!ctx) { return Promise.reject(new Error('当前环境不支持生成图片')); }
    if (scale < 1) { ctx.scale(scale, scale); }
    paintFn(cv, ctx);
    var url = '';
    if (H <= 8000) {
      try { url = cv.toDataURL('image/png'); } catch (eP) { url = ''; }
    }
    if (!url || url.length > MAX_CARD_PNG_CHARS || H > 8000) {
      var jpg = '';
      try { jpg = cv.toDataURL('image/jpeg', 0.92); } catch (eJ) { jpg = ''; }
      if (jpg && (!url || jpg.length < url.length || H > 8000)) { url = jpg; }
      if (!url) {
        try { url = cv.toDataURL('image/png'); } catch (eP2) { url = ''; }
      }
    }
    if (!url) { return Promise.reject(new Error('生成图片编码失败')); }
    return Promise.resolve(url);
  }

  function buildEntryCardDataUrl(e, book, overrideOpts, metaOut) {
    var cfg = resolveCardRenderCfg(overrideOpts);
    var opt = cfg.opt, W = cfg.W, outerPad = cfg.outerPad, padTop = cfg.padTop, padBot = cfg.padBot;
    var contentLeft = cfg.contentLeft, innerW = cfg.innerW, bodyFontFamily = cfg.bodyFontFamily;
    var tmp = document.createElement('canvas');
    var tctx = tmp.getContext('2d');
    if (!tctx) { return Promise.reject(new Error('当前环境不支持生成图片')); }

    return loadEntryCardAssets(e, opt, tctx, innerW, contentLeft, bodyFontFamily).then(function (item) {
      var hasHead = !!(opt.showDate || opt.showTime);
      var headH = hasHead ? (56 + 12) : 20;
      var cmtExtra = item.cmtBlocks.length ? (14 + item.cmtH) : 0;
      var footerH = opt.showFooter ? 56 : 16;
      var naturalCardH = padTop + headH + item.bodyLayout.totalH + item.mediaH + (item.p.n ? 46 : 6) + cmtExtra + footerH + padBot;
      var naturalH = outerPad * 2 + naturalCardH;
      var minH = opt.ratio === '3:4' ? 1200 : (opt.ratio === '1:1' ? 900 : 0);
      var H = Math.max(naturalH, minH);
      var vPad = (minH > naturalH) ? Math.round((minH - naturalH) / 2) : 0;
      if (metaOut && typeof metaOut === 'object') {
        metaOut.extended = (minH > 0 && naturalH > minH);
      }

      return renderScaledCardDataUrl(W, H, function (cv, ctx) {
        paintCardCanvasBg(cv, ctx, opt, W, H, outerPad, cfg.cBg, cfg.cSub);
        var y = outerPad + padTop + vPad;
        if (hasHead) {
          var d = String(e.at || '').slice(0, 10);
          var tm = fmtClockHM(e.at);
          var metaParts = [];
          if (opt.showDate) { metaParts.push(weekday(d)); }
          if (opt.showTime && tm) { metaParts.push(tm); }
          var xCursor = contentLeft;
          if (opt.showDate) {
            ctx.fillStyle = cfg.cFg;
            ctx.font = '600 40px ' + SERIF;
            var dayTxt = dayLabel(d);
            ctx.fillText(dayTxt, xCursor, y);
            xCursor += ctx.measureText(dayTxt).width + 16;
          }
          if (metaParts.length) {
            ctx.fillStyle = opt.showDate ? cfg.cMid : cfg.cFg;
            ctx.font = (opt.showDate ? '22px ' : '600 28px ') + bodyFontFamily;
            ctx.fillText(metaParts.join(' · '), xCursor, y);
          }
          y += 22;
          ctx.fillStyle = cfg.cSub;
          ctx.fillRect(contentLeft, y, innerW, 2);
          y += 46;
        } else {
          y += 12;
        }

        drawCardEntryContent(ctx, item, y, contentLeft, innerW, bodyFontFamily, cfg.cFg, cfg.cMid, cfg.cSub, cfg.cA1);

        if (opt.showFooter) {
          y = H - outerPad - padBot;
          ctx.fillStyle = cfg.cSub;
          ctx.fillRect(contentLeft, y - 36, innerW, 1);
          ctx.fillStyle = cfg.cMid;
          ctx.font = '20px ' + SERIF;
          ctx.fillText('Whisper' + (book ? '  ·  ' + book.name : ''), contentLeft, y);
        }
      });
    });
  }

  function buildMultiEntryCardDataUrl(entries, book, overrideOpts, metaOut) {
    if (!Array.isArray(entries) || !entries.length) {
      return Promise.reject(new Error('请先选择日记'));
    }
    if (entries.length === 1) {
      return buildEntryCardDataUrl(entries[0], book, overrideOpts, metaOut);
    }
    var cfg = resolveCardRenderCfg(overrideOpts);
    var opt = cfg.opt, W = cfg.W, outerPad = cfg.outerPad, padTop = cfg.padTop, padBot = cfg.padBot;
    var contentLeft = cfg.contentLeft, innerW = cfg.innerW, bodyFontFamily = cfg.bodyFontFamily;
    var tmp = document.createElement('canvas');
    var tctx = tmp.getContext('2d');
    if (!tctx) { return Promise.reject(new Error('当前环境不支持生成图片')); }

    return Promise.all(entries.map(function (ent) {
      return loadEntryCardAssets(ent, opt, tctx, innerW, contentLeft, bodyFontFamily);
    })).then(function (items) {
      var prevDay = '';
      var contentH = 0;
      items.forEach(function (item, idx) {
        var d = String(item.entry.at || '').slice(0, 10);
        var tm = fmtClockHM(item.entry.at);
        var newDay = (idx === 0 || d !== prevDay);
        prevDay = d;
        item.day = d;
        item.tm = tm;
        item.newDay = newDay;

        if (newDay && opt.showDate) {
          if (idx > 0) { contentH += 26; }
          contentH += 56;
        } else if (idx > 0) {
          contentH += 28;
        } else {
          contentH += 10;
        }
        if (opt.showTime && tm) {
          contentH += 30;
        }
        var cmtExtra = item.cmtBlocks.length ? (14 + item.cmtH) : 0;
        contentH += item.bodyLayout.totalH + item.mediaH + (item.p.n ? 46 : 6) + cmtExtra + 14;
      });

      var footerH = opt.showFooter ? 60 : 16;
      var naturalCardH = padTop + contentH + footerH + padBot;
      var naturalH = outerPad * 2 + naturalCardH;
      var minH = opt.ratio === '3:4' ? 1200 : (opt.ratio === '1:1' ? 900 : 0);
      var H = Math.max(naturalH, minH);
      var vPad = (minH > naturalH) ? Math.round((minH - naturalH) / 2) : 0;
      if (metaOut && typeof metaOut === 'object') {
        metaOut.extended = (minH > 0 && naturalH > minH);
      }

      return renderScaledCardDataUrl(W, H, function (cv, ctx) {
        paintCardCanvasBg(cv, ctx, opt, W, H, outerPad, cfg.cBg, cfg.cSub);
        var y = outerPad + padTop + vPad;
        items.forEach(function (item, idx) {
          if (item.newDay && opt.showDate) {
            if (idx > 0) { y += 26; }
            var xCursor = contentLeft;
            ctx.fillStyle = cfg.cFg;
            ctx.font = '600 36px ' + SERIF;
            var dayTxt = dayLabel(item.day);
            ctx.fillText(dayTxt, xCursor, y);
            xCursor += ctx.measureText(dayTxt).width + 14;
            ctx.fillStyle = cfg.cMid;
            ctx.font = '21px ' + bodyFontFamily;
            ctx.fillText(weekday(item.day), xCursor, y);
            y += 18;
            ctx.fillStyle = cfg.cSub;
            ctx.fillRect(contentLeft, y, innerW, 2);
            y += 38;
          } else if (idx > 0) {
            ctx.fillStyle = cfg.cSub;
            ctx.fillRect(contentLeft, y + 6, innerW, 1);
            y += 28;
          } else {
            y += 10;
          }
          if (opt.showTime && item.tm) {
            ctx.fillStyle = cfg.cMid;
            ctx.font = '21px ' + SERIF;
            ctx.fillText(item.tm, contentLeft, y);
            y += 30;
          }
          y = drawCardEntryContent(ctx, item, y, contentLeft, innerW, bodyFontFamily, cfg.cFg, cfg.cMid, cfg.cSub, cfg.cA1);
          y += 14;
        });

        if (opt.showFooter) {
          y = H - outerPad - padBot;
          ctx.fillStyle = cfg.cSub;
          ctx.fillRect(contentLeft, y - 36, innerW, 1);
          ctx.fillStyle = cfg.cMid;
          ctx.font = '20px ' + SERIF;
          ctx.fillText('Whisper' + (book ? '  ·  ' + book.name : '') + '  ·  共 ' + entries.length + ' 条', contentLeft, y);
        }
      });
    });
  }

  function openEntryImageSheet(entryOrList, bookOpt) {
    var list = Array.isArray(entryOrList) ? entryOrList.filter(Boolean) : (entryOrList ? [entryOrList] : []);
    if (!list.length) { toast('请先选择日记'); return; }
    var first = list[0];
    var bk = bookOpt || bookById(first.bid) || bookByIdAny(first.bid);
    var sheetTitle = list.length > 1 ? ('导出长图卡片（共 ' + list.length + ' 条）') : '导出日记卡片图片';
    openSheet('<h3>' + sheetTitle + '</h3>'
      + '<div class="card-preview-wrap" id="cardPrevBox"><p class="muted" style="font-size:12px">正在排版生成…</p></div>'
      + '<div class="card-opt-note" id="cardExtNote" hidden>内容较长，卡片已按正文自动顺延高度</div>'
      + '<button type="button" class="card-opt-toggle" id="ciOptToggle"><span>自定义样式与显示项</span><span id="ciOptArrow">▾</span></button>'
      + '<div class="card-opt-panel" id="ciOptPanel" hidden></div>'
      + '<div class="btns"><button id="ciClose">关闭</button><button id="ciSave">保存图片</button><button class="primary" id="ciShare">分享图片</button></div>', function () {
      var generated = '';
      var renderSeq = 0;
      var fname = 'whisper-' + safe((first.at || '').slice(0, 10) || 'card') + (list.length > 1 ? ('-' + list.length) : '') + '.png';
      var renderPreview = function () {
        var mySeq = ++renderSeq;
        var metaOut = { extended: false };
        var task = list.length > 1
          ? buildMultiEntryCardDataUrl(list, bk, null, metaOut)
          : buildEntryCardDataUrl(first, bk, null, metaOut);
        task.then(function (dataUrl) {
          if (mySeq !== renderSeq) { return; }
          generated = dataUrl;
          var box = $('cardPrevBox');
          if (box) { box.innerHTML = '<img src="' + dataUrl + '" alt="">'; }
          var noteEl = $('cardExtNote');
          if (noteEl) { noteEl.hidden = !metaOut.extended; }
        }, function (err) {
          if (mySeq !== renderSeq) { return; }
          var box = $('cardPrevBox');
          if (box) { box.textContent = (err && err.message) || '生成图片失败'; }
        });
      };
      var paintOptsPanel = function () {
        var panel = $('ciOptPanel');
        if (!panel) { return; }
        var opt = getCardOpts();
        var toggles = [
          ['showDate', '日期星期'],
          ['showTime', '具体时间'],
          ['showFooter', '底部标识'],
          ['showPersona', 'Persona 署名'],
          ['showComments', '追记评论'],
          ['showMedia', '附带配图']
        ];
        var ratios = [['auto', '自适应长图'], ['3:4', '3:4 竖卡'], ['1:1', '1:1 方卡']];
        panel.innerHTML = '<div class="card-opt-grp">显示内容</div><div class="pick">'
          + toggles.map(function (t) {
            return '<button type="button" data-copt="' + t[0] + '"' + (opt[t[0]] ? ' class="on"' : '') + '>' + t[1] + '</button>';
          }).join('')
          + '</div><div class="card-opt-grp">比例与外观</div><div class="pick">'
          + ratios.map(function (r) {
            return '<button type="button" data-crat="' + r[0] + '"' + (opt.ratio === r[0] ? ' class="on"' : '') + '>' + r[1] + '</button>';
          }).join('')
          + '<button type="button" data-copt="frame"' + (opt.frame ? ' class="on"' : '') + '>外框阴影</button>'
          + '<button type="button" data-copt="renderMd"' + (opt.renderMd ? ' class="on"' : '') + '>Markdown 排版</button>'
          + '</div>';
        Array.prototype.forEach.call(panel.querySelectorAll('[data-copt]'), function (btn) {
          btn.onclick = function () {
            var k = btn.getAttribute('data-copt');
            S.opts.card = getCardOpts();
            S.opts.card[k] = !S.opts.card[k];
            save();
            paintOptsPanel();
            renderPreview();
          };
        });
        Array.prototype.forEach.call(panel.querySelectorAll('[data-crat]'), function (btn) {
          btn.onclick = function () {
            S.opts.card = getCardOpts();
            S.opts.card.ratio = btn.getAttribute('data-crat');
            save();
            paintOptsPanel();
            renderPreview();
          };
        });
      };
      $('ciOptToggle').onclick = function () {
        var panel = $('ciOptPanel');
        var tog = $('ciOptToggle');
        if (!panel) { return; }
        panel.hidden = !panel.hidden;
        if (tog) { tog.classList.toggle('open', !panel.hidden); }
        if (!panel.hidden && !lbReducedMotion()) {
          panel.classList.remove('wh-panel-in'); void panel.offsetWidth; panel.classList.add('wh-panel-in');
        }
      };
      paintOptsPanel();
      $('ciClose').onclick = closeSheet;
      $('ciSave').onclick = function () {
        if (!generated) { return; }
        if (window.AR && AR.Bridge && AR.Bridge.saveImage) { AR.Bridge.saveImage(fname, generated); }
      };
      $('ciShare').onclick = function () {
        if (!generated) { return; }
        if (window.AR && AR.Bridge && AR.Bridge.shareImage) { AR.Bridge.shareImage(fname, generated, 'Whisper 日记卡片'); }
      };
      renderPreview();
    });
  }

  /* ── 评论抽屉与操作 ── */
  function openCommentSheet(e, editCmt) {
    var pid = editCmt ? editCmt.pid : ((S.personas[0] || {}).id || null);
    var txtVal = editCmt ? (editCmt.x || '') : '';
    function chips() {
      var ch = '<button data-cp=""' + (!pid ? ' class="on"' : '') + '>—</button>';
      S.personas.forEach(function (pp) {
        ch += '<button data-cp="' + pp.id + '"' + (pp.id === pid ? ' class="on"' : '') + '><span class="dot" style="background:' + pp.c + '"></span>' + esc(pp.n) + '</button>';
      });
      return ch;
    }
    var h = '<h3>' + (editCmt ? '编辑评论' : '写追记 / 评论') + '</h3>'
      + '<textarea id="cmText" placeholder="写下此刻的想法…">' + esc(txtVal) + '</textarea>'
      + '<div class="field">Persona</div><div class="pick" id="cmP">' + chips() + '</div>'
      + '<div class="wh-draft-confirm" id="cmConfirm" hidden><span>评论尚未保存，确定放弃？</span><div class="wdc-acts"><button type="button" id="cmKeep">继续写</button><button type="button" class="danger" id="cmDrop">放弃</button></div></div>'
      + '<div class="btns"><button id="cmCancel">取消</button><button class="primary" id="cmSave">保存</button></div>';
    function isCmtDirty() {
      var cur = ($('cmText') && $('cmText').value) || '';
      var trimmed = cur.replace(/\s+$/, '');
      return String(cur).trim().length > 0 && trimmed !== String(txtVal || '').replace(/\s+$/, '');
    }
    openSheet(h, function () {
      function bindChips() {
        Array.prototype.forEach.call($('cmP').querySelectorAll('[data-cp]'), function (b) {
          b.onclick = function () {
            pid = b.getAttribute('data-cp') || null;
            $('cmP').innerHTML = chips();
            bindChips();
          };
        });
      }
      bindChips();
      $('cmText').addEventListener('input', function () {
        if ($('cmConfirm') && !$('cmConfirm').hidden) { $('cmConfirm').hidden = true; }
      });
      $('cmKeep').onclick = function () {
        if ($('cmConfirm')) { $('cmConfirm').hidden = true; }
        if ($('cmText')) { $('cmText').focus(); }
      };
      $('cmDrop').onclick = closeSheet;
      $('cmCancel').onclick = function () { requestCloseSheet('cancel'); };
      $('cmSave').onclick = function () {
        var v = ($('cmText').value || '').replace(/\s+$/, '');
        if (!v) { toast('评论不能为空'); return; }
        e.comments = Array.isArray(e.comments) ? e.comments : [];
        if (editCmt) {
          editCmt.x = v; editCmt.pid = pid; stampNow(editCmt);
        } else {
          var c = { id: uid('c'), pid: pid, at: nowAtSec(), x: v };
          stampNow(c);
          e.comments.push(c);
          lastAddedCmtId = c.id;
        }
        stampNow(e); save(); closeSheet(); renderWhisper();
        toast(editCmt ? '已更新评论' : '已添加评论');
      };
    }, {
      kbFocus: '#cmText',
      beforeClose: function () {
        if (!isCmtDirty()) { return true; }
        var box = $('cmConfirm');
        if (box) {
          box.hidden = false;
          try { sheet.scrollTop = sheet.scrollHeight; } catch (e0) { }
        }
        return false;
      }
    });
  }

  function commentActionSheet(e, c) {
    var cp = personaById(c.pid);
    var h = '<div class="acthead"><span class="dot" style="background:' + (cp.c || 'var(--w-a1)') + ';width:7px;height:7px;border-radius:50%;display:block"></span>'
      + '<div class="m"><div class="l">评论 · ' + esc(fmtDateHM(c.at)) + (cp.n ? ' · ' + esc(cp.n) : '') + '</div>'
      + '<div class="x">' + esc(c.x) + '</div></div></div>'
      + '<button class="row" data-ca="edit">编辑评论<span class="r">›</span></button>'
      + '<button class="row danger" data-ca="del">删除评论<span class="r">可撤销</span></button>';
    openSheet(h, function () {
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-ca]'), function (b) {
        b.onclick = function () {
          var act = b.getAttribute('data-ca');
          if (act === 'edit') { openCommentSheet(e, c); }
          else if (act === 'del') {
            var cmEid = e.id, cmCid = c.id;
            c.deletedAt = new Date().toISOString(); stampNow(c); addTombstone('comments', c.id);
            stampNow(e); save(); closeSheet(); renderWhisper();
            toastAction('已删除评论', '撤销', function () {
              var liveE = S.entries.filter(function (x) { return x && x.id === cmEid; })[0] || e;
              var liveC = (liveE.comments || []).filter(function (x) { return x && x.id === cmCid; })[0] || c;
              liveC.deletedAt = null; stampNow(liveC);
              S.tombstones = (S.tombstones || []).filter(function (tb) { return !(tb.entity === 'comments' && tb.id === cmCid); });
              stampNow(liveE); save(); renderWhisper(); toast('已恢复评论');
            });
          }
        };
      });
    });
  }

  /* ── 全屏原图查看器（Hero 过渡 + 双指捏合/触控板缩放 + 下滑/长按空白关闭） ── */
  var lbState = { open: false, items: [], idx: 0, originEl: null, hiddenThumbEl: null, scale: 1, x: 0, y: 0, closeTimer: null, closeEndFn: null, heroBusy: false, heroTimer: null, pendingFullUrl: null };
  var LB_EASE = 'cubic-bezier(.22,1,.36,1)';
  function lbReducedMotion() {
    try {
      if (window.AR && AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion()) { return true; }
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
  }
  function lbSyncHiddenThumb(mid) {
    if (lbState.hiddenThumbEl) {
      try { lbState.hiddenThumbEl.classList.remove('lb-src-hidden', 'lb-src-returning'); } catch (e0) { }
      lbState.hiddenThumbEl = null;
    }
    if (!mid) { return; }
    var elThumb = document.querySelector('#wBody .m-thumb[data-mid="' + mid + '"]') || lbState.originEl;
    if (elThumb) {
      elThumb.classList.remove('lb-src-returning');
      elThumb.classList.add('lb-src-hidden');
      lbState.hiddenThumbEl = elThumb;
    }
  }
  function lbSetBackdrop(alpha, withAnim) {
    var bg = $('lbBg');
    if (!bg) { return; }
    bg.style.transition = (withAnim && !lbReducedMotion()) ? ('opacity .26s ' + LB_EASE) : 'none';
    bg.style.opacity = String(alpha);
  }
  function lbPointNearImg(x, y) {
    var img = $('lbImg');
    if (!img) { return false; }
    var r = img.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) { return false; }
    return x >= r.left - 20 && x <= r.right + 20 && y >= r.top - 20 && y <= r.bottom + 20;
  }
  function lbApplyPendingFull(expectedIdx) {
    if (!lbState.open || lbState.idx !== expectedIdx || !lbState.pendingFullUrl) { return; }
    var url = lbState.pendingFullUrl;
    var img = $('lbImg');
    lbState.pendingFullUrl = null;
    if (!img || img.src === url) { return; }
    var pre = new Image();
    pre.onload = function () {
      if (lbState.open && lbState.idx === expectedIdx && $('lbImg')) { $('lbImg').src = url; }
    };
    pre.onerror = function () {
      if (lbState.open && lbState.idx === expectedIdx && $('lbImg')) { $('lbImg').src = url; }
    };
    pre.src = url;
  }
  function lbApplyTx(withAnim) {
    var img = $('lbImg');
    if (!img) { return; }
    img.style.transition = (withAnim && !lbReducedMotion()) ? ('transform .28s ' + LB_EASE) : 'none';
    img.style.transform = 'translate3d(' + lbState.x.toFixed(1) + 'px,' + lbState.y.toFixed(1) + 'px,0) scale(' + lbState.scale.toFixed(4) + ')';
  }
  function lbClampPan(nx, ny, s) {
    if (s <= 1.01) { return { x: 0, y: 0 }; }
    var stage = $('lbStage'), img = $('lbImg');
    if (!stage || !img) { return { x: nx, y: ny }; }
    var sr = stage.getBoundingClientRect();
    var bw = img.offsetWidth || img.clientWidth || sr.width;
    var bh = img.offsetHeight || img.clientHeight || sr.height;
    var maxX = Math.max(0, (bw * s - sr.width) / 2);
    var maxY = Math.max(0, (bh * s - sr.height) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, nx)),
      y: Math.max(-maxY, Math.min(maxY, ny))
    };
  }
  function lbZoomTo(nextScale, cx, cy, withAnim) {
    var s0 = lbState.scale || 1;
    var s1 = Math.max(1, Math.min(4, nextScale));
    if (s1 <= 1.02 && withAnim) { s1 = 1; }
    if (s1 <= 1.01) {
      lbState.scale = s1; lbState.x = 0; lbState.y = 0;
      lbApplyTx(withAnim);
      return;
    }
    var stage = $('lbStage');
    var sr = stage ? stage.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    var ox = (typeof cx === 'number' ? cx : (sr.left + sr.width / 2)) - (sr.left + sr.width / 2);
    var oy = (typeof cy === 'number' ? cy : (sr.top + sr.height / 2)) - (sr.top + sr.height / 2);
    var ratio = s1 / s0;
    var rawX = ox - (ox - lbState.x) * ratio;
    var rawY = oy - (oy - lbState.y) * ratio;
    var clamped = lbClampPan(rawX, rawY, s1);
    lbState.scale = s1; lbState.x = clamped.x; lbState.y = clamped.y;
    lbApplyTx(withAnim);
  }
  function lbFinishHide() {
    var lb = $('whLightbox'), bg = $('lbBg'), img = $('lbImg');
    if (lbState.heroTimer) { clearTimeout(lbState.heroTimer); lbState.heroTimer = null; }
    if (img && lbState.closeEndFn) {
      try { img.removeEventListener('transitionend', lbState.closeEndFn); } catch (e0) { }
      lbState.closeEndFn = null;
    }
    lbState.heroBusy = false; lbState.pendingFullUrl = null;
    if (lb) {
      lb.hidden = true;
      lb.style.opacity = '';
      lb.style.background = '';
      lb.classList.remove('lb-chrome-hidden', 'lb-closing', 'lb-dragging');
    }
    if (bg) { bg.style.opacity = ''; bg.style.transition = ''; }
    if (img) {
      if (img.__lbAnim) { try { img.__lbAnim.cancel(); } catch (eA) { } img.__lbAnim = null; }
      img.src = ''; img.style.transform = ''; img.style.transition = ''; img.style.opacity = ''; img.style.borderRadius = ''; img.style.clipPath = '';
    }
    lbSyncHiddenThumb(null);
    lbState.scale = 1; lbState.x = 0; lbState.y = 0; lbState.originEl = null;
  }
  function lbComputeCoverHero(sr, dr) {
    var sw = Math.max(1, sr.width), sh = Math.max(1, sr.height);
    var dw = Math.max(1, dr.width), dh = Math.max(1, dr.height);
    var sc = Math.max(0.08, Math.max(sw / dw, sh / dh));
    var ix = Math.max(0, (dw - sw / sc) / (2 * dw) * 100);
    var iy = Math.max(0, (dh - sh / sc) / (2 * dh) * 100);
    var rad = Math.min(48, 10 / sc);
    var dx = (sr.left + sw / 2) - (dr.left + dw / 2);
    var dy = (sr.top + sh / 2) - (dr.top + dh / 2);
    return {
      dx: dx, dy: dy, sc: sc,
      tx: 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0) scale(' + sc.toFixed(4) + ')',
      clip: 'inset(' + iy.toFixed(2) + '% ' + ix.toFixed(2) + '% ' + iy.toFixed(2) + '% ' + ix.toFixed(2) + '% round ' + rad.toFixed(1) + 'px)'
    };
  }
  function showLightbox(items, idx, originEl) {
    if (!items || !items.length) { return; }
    if (lbState.closeTimer) { clearTimeout(lbState.closeTimer); lbState.closeTimer = null; }
    if (lbState.heroTimer) { clearTimeout(lbState.heroTimer); lbState.heroTimer = null; }
    if ($('lbImg') && lbState.closeEndFn) {
      try { $('lbImg').removeEventListener('transitionend', lbState.closeEndFn); } catch (e0) { }
      lbState.closeEndFn = null;
    }
    lbState.heroBusy = false; lbState.pendingFullUrl = null;
    var wasOpen = lbState.open;
    lbState.open = true;
    lbState.items = items;
    lbState.idx = Math.max(0, Math.min(items.length - 1, idx || 0));
    lbState.originEl = originEl || null;
    lbState.scale = 1; lbState.x = 0; lbState.y = 0;
    if (lbState.resetWheel) { lbState.resetWheel(); }
    var lb = $('whLightbox'), img = $('lbImg');
    if (img) { img.style.opacity = ''; }
    if (lb) {
      lb.classList.remove('lb-chrome-hidden', 'lb-closing', 'lb-dragging');
      lb.style.opacity = '';
      lb.style.background = '';
      if (!wasOpen && !lbReducedMotion()) {
        lbSetBackdrop(0, false);
        lb.hidden = false;
        requestAnimationFrame(function () { if (lbState.open) { lbSetBackdrop(1, true); } });
      } else {
        lbSetBackdrop(1, false);
        lb.hidden = false;
      }
    }
    renderLightbox(!wasOpen);
  }
  function closeLightbox(immediate) {
    if (!lbState.open && $('whLightbox') && $('whLightbox').hidden) { return; }
    lbState.open = false;
    if (lbState.closeTimer) { clearTimeout(lbState.closeTimer); lbState.closeTimer = null; }
    if (lbState.heroTimer) { clearTimeout(lbState.heroTimer); lbState.heroTimer = null; }
    var lb = $('whLightbox'), img = $('lbImg');
    if (img && lbState.closeEndFn) {
      try { img.removeEventListener('transitionend', lbState.closeEndFn); } catch (e0) { }
      lbState.closeEndFn = null;
    }
    lbState.heroBusy = false; lbState.pendingFullUrl = null;
    if (immediate || lbReducedMotion()) {
      lbFinishHide();
      return;
    }
    var cur = lbState.items && lbState.items[lbState.idx];
    var thumbBtn = (cur && document.querySelector('#wBody .m-thumb[data-mid="' + cur.id + '"]')) || lbState.originEl;
    var thumbTarget = (thumbBtn && thumbBtn.querySelector && thumbBtn.querySelector('img')) || thumbBtn;
    if (lb) {
      lb.classList.remove('lb-dragging');
      lb.classList.add('lb-closing');
    }
    lbSetBackdrop(0, true);
    var heroBack = false;
    if (img && img.src && thumbTarget) {
      try {
        var sr = thumbTarget.getBoundingClientRect();
        var inView = sr.bottom > 0 && sr.top < window.innerHeight;
        // 量出 lbImg 未受 transform 影响的真实居中矩形，消除 #lbStage 上下不对称 padding 造成的 5px 收尾抖动
        var savedTx = img.style.transform;
        img.style.transition = 'none';
        img.style.transform = 'none';
        var dr = img.getBoundingClientRect();
        img.style.transform = savedTx || 'translate3d(' + lbState.x.toFixed(1) + 'px,' + lbState.y.toFixed(1) + 'px,0) scale(' + lbState.scale.toFixed(4) + ')';
        void img.offsetWidth;
        if (sr.width > 0 && sr.height > 0 && dr.width > 0 && dr.height > 0 && inView) {
          var hero = lbComputeCoverHero(sr, dr);
          img.style.clipPath = 'inset(0% 0% 0% 0% round 6px)';
          void img.offsetWidth;
          img.style.transition = 'transform .24s ' + LB_EASE + ', clip-path .24s ' + LB_EASE + ', border-radius .24s ' + LB_EASE;
          img.style.transform = hero.tx;
          img.style.clipPath = hero.clip;
          img.style.borderRadius = '10px';
          img.style.opacity = '1';
          heroBack = true;
          if (lbState.hiddenThumbEl) {
            var retThumb = lbState.hiddenThumbEl;
            retThumb.classList.add('lb-src-returning');
            void retThumb.offsetWidth;
            retThumb.classList.remove('lb-src-hidden');
          }
        }
      } catch (eRect) { }
    }
    if (!heroBack && img) {
      img.style.transition = 'transform .24s ' + LB_EASE + ', opacity .2s ease';
      img.style.transform = 'translate3d(' + lbState.x.toFixed(1) + 'px,' + (lbState.y + 40).toFixed(1) + 'px,0) scale(' + Math.max(0.72, lbState.scale * 0.92).toFixed(4) + ')';
      img.style.opacity = '0';
    }
    if (img) {
      var onEnd = function (ev) {
        if (ev && (ev.target !== img || ev.propertyName !== 'transform')) { return; }
        if (lbState.closeTimer) { clearTimeout(lbState.closeTimer); lbState.closeTimer = null; }
        if (!lbState.open) { lbFinishHide(); }
      };
      lbState.closeEndFn = onEnd;
      img.addEventListener('transitionend', onEnd);
    }
    lbState.closeTimer = setTimeout(function () {
      lbState.closeTimer = null;
      if (!lbState.open) { lbFinishHide(); }
    }, 270);
  }
  function renderLightbox(isOpenAnim, slideDir) {
    var cur = lbState.items[lbState.idx];
    if (lbState.heroTimer) { clearTimeout(lbState.heroTimer); lbState.heroTimer = null; }
    lbState.heroBusy = false; lbState.pendingFullUrl = null;
    lbState.scale = 1; lbState.x = 0; lbState.y = 0;
    var img = $('lbImg');
    if (lbState.open) { lbSetBackdrop(1, false); }
    if (img) {
      if (img.__lbAnim) { try { img.__lbAnim.cancel(); } catch (eA) { } img.__lbAnim = null; }
      img.style.transition = 'none'; img.style.transform = ''; img.style.opacity = ''; img.style.clipPath = '';
    }
    $('lbTitle').textContent = (lbState.idx + 1) + ' / ' + lbState.items.length;
    $('lbPrev').style.visibility = lbState.items.length > 1 ? '' : 'hidden';
    $('lbNext').style.visibility = lbState.items.length > 1 ? '' : 'hidden';
    if (img) { img.src = ''; }
    if (!cur) { lbSyncHiddenThumb(null); return; }
    lbSyncHiddenThumb(cur.id);
    var targetIdx = lbState.idx;
    var heroPlayed = false;
    var runSwitchSlide = function () {
      if (isOpenAnim || !slideDir || lbReducedMotion() || !img || !img.animate) { return; }
      var dxSlide = slideDir * 48;
      if (img.__lbAnim) { try { img.__lbAnim.cancel(); } catch (eS) { } }
      img.__lbAnim = img.animate(
        [
          { opacity: 0.2, transform: 'translate3d(' + dxSlide + 'px,0px,0)' },
          { opacity: 1, transform: 'translate3d(0px,0px,0)' }
        ],
        { duration: 240, easing: LB_EASE, fill: 'none' }
      );
      img.__lbAnim.onfinish = function () { img.__lbAnim = null; };
    };
    var runHero = function () {
      if (!isOpenAnim || !lbState.originEl || lbReducedMotion() || !img) { return; }
      try {
        var origTarget = (lbState.originEl.querySelector && lbState.originEl.querySelector('img')) || lbState.originEl;
        var sr = origTarget.getBoundingClientRect();
        var dr = img.getBoundingClientRect();
        if (sr.width > 0 && sr.height > 0 && dr.width > 0 && dr.height > 0) {
          var hero = lbComputeCoverHero(sr, dr);
          lbState.heroBusy = true;
          img.style.transition = 'none';
          img.style.transform = hero.tx;
          img.style.clipPath = hero.clip;
          void img.offsetWidth;
          img.style.transition = 'transform .26s ' + LB_EASE + ', clip-path .26s ' + LB_EASE;
          img.style.transform = 'translate3d(0px,0px,0) scale(1)';
          img.style.clipPath = 'inset(0% 0% 0% 0% round 6px)';
          lbState.heroTimer = setTimeout(function () {
            lbState.heroTimer = null;
            lbState.heroBusy = false;
            if (img) { img.style.clipPath = ''; }
            lbApplyPendingFull(targetIdx);
          }, 270);
        }
      } catch (eH) { }
    };
    function playHeroOnce() {
      if (heroPlayed) { return; }
      heroPlayed = true;
      if (isOpenAnim) { requestAnimationFrame(runHero); }
      else if (slideDir) { requestAnimationFrame(runSwitchSlide); }
    }
    var cachedTb = mediaThumbCache[cur.id];
    if (img && cachedTb && cachedTb.url) {
      img.onload = function () { img.onload = null; playHeroOnce(); };
      img.src = cachedTb.url;
      if (img.complete && img.naturalWidth > 0) { img.onload = null; playHeroOnce(); }
    }
    loadMediaLocal(cur.id).then(function (rec) {
      if (!lbState.open || lbState.idx !== targetIdx || !img) { return; }
      if (!(rec && rec.dataUrl)) { return; }
      var fullUrl = getFullMediaUrl(cur.id, rec);
      if (fullUrl && img.src !== fullUrl) {
        if (lbState.heroBusy) {
          lbState.pendingFullUrl = fullUrl;
          var pre = new Image();
          pre.src = fullUrl;
        } else if (heroPlayed && img.src) {
          lbState.pendingFullUrl = fullUrl;
          lbApplyPendingFull(targetIdx);
        } else {
          img.onload = function () { img.onload = null; playHeroOnce(); };
          img.src = fullUrl;
          if (img.complete && img.naturalWidth > 0) {
            img.onload = null;
            playHeroOnce();
          }
        }
      } else if (!heroPlayed && img.complete && img.naturalWidth > 0) {
        playHeroOnce();
      }
    });
  }
  $('lbClose').addEventListener('click', function () { closeLightbox(false); });
  $('lbPrev').addEventListener('click', function () {
    if (lbState.items.length < 2) { return; }
    lbState.idx = (lbState.idx - 1 + lbState.items.length) % lbState.items.length;
    renderLightbox(false, -1);
  });
  $('lbNext').addEventListener('click', function () {
    if (lbState.items.length < 2) { return; }
    lbState.idx = (lbState.idx + 1) % lbState.items.length;
    renderLightbox(false, 1);
  });
  document.addEventListener('keydown', function (ev) {
    if (!lbState.open) { return; }
    if (ev.key === 'ArrowLeft' && lbState.items.length > 1) {
      ev.preventDefault();
      lbState.idx = (lbState.idx - 1 + lbState.items.length) % lbState.items.length;
      renderLightbox(false, -1);
    } else if (ev.key === 'ArrowRight' && lbState.items.length > 1) {
      ev.preventDefault();
      lbState.idx = (lbState.idx + 1) % lbState.items.length;
      renderLightbox(false, 1);
    }
  });
  $('lbSave').addEventListener('click', function () {
    var cur = lbState.items[lbState.idx];
    if (!cur) { return; }
    loadMediaLocal(cur.id).then(function (rec) {
      if (!rec || !rec.dataUrl) { toast('本机没有这张图片'); return; }
      if (window.AR && AR.Bridge && AR.Bridge.saveImage) {
        AR.Bridge.saveImage('whisper-' + cur.id + '.png', rec.dataUrl);
      }
    });
  });

  /* 灯箱手势：双指缩放 / 平移 / 双击放大 / 下滑或长按空白关闭 / 触控板捏合与滑动 */
  (function () {
    var stage = $('lbStage'), box = $('whLightbox');
    if (!stage || !box) { return; }
    var lpT = null, tapT = null, lastTap = { t: 0, x: 0, y: 0 }, lastTouchAt = 0;
    var pinch = { on: false, d0: 0, s0: 1, mx0: 0, my0: 0, x0: 0, y0: 0 };
    var drag = { on: false, x0: 0, y0: 0, px0: 0, py0: 0, t0: 0, moved: false, hadMulti: false, mode: '', onBlank: false, targetImg: false, longClosed: false };
    var wheelState = {
      ax: 0, ay: 0,
      idleT: null, zoomT: null, unlockT: null,
      locked: false, lockAxis: '', lockDir: 0, lockAt: 0, minAbs: 0
    };
    function resetWheelState() {
      clearTimeout(wheelState.idleT); wheelState.idleT = null;
      clearTimeout(wheelState.unlockT); wheelState.unlockT = null;
      wheelState.ax = 0; wheelState.ay = 0;
      wheelState.locked = false; wheelState.lockAxis = '';
      wheelState.lockDir = 0; wheelState.lockAt = 0; wheelState.minAbs = 0;
    }
    lbState.resetWheel = resetWheelState;

    function tDist(a, b) { return Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY); }
    function clearLp() { if (lpT) { clearTimeout(lpT); lpT = null; } }
    function toggleChrome() { box.classList.toggle('lb-chrome-hidden'); }

    stage.addEventListener('touchstart', function (e) {
      clearLp();
      lastTouchAt = Date.now();
      if (e.touches.length >= 2) {
        drag.on = false;
        drag.hadMulti = true;
        lastTap.t = 0;
        clearTimeout(tapT); tapT = null;
        box.classList.remove('lb-dragging');
        pinch.on = true;
        pinch.d0 = Math.max(1, tDist(e.touches[0], e.touches[1]));
        pinch.s0 = lbState.scale || 1;
        pinch.mx0 = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        pinch.my0 = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        pinch.x0 = lbState.x; pinch.y0 = lbState.y;
        return;
      }
      if (e.touches.length === 1) {
        var t0 = e.touches[0];
        drag = {
          on: true, x0: t0.clientX, y0: t0.clientY, px0: lbState.x, py0: lbState.y, t0: Date.now(),
          moved: false, hadMulti: false, mode: '', onBlank: (e.target === stage), targetImg: (e.target === $('lbImg')), longClosed: false
        };
        if (drag.onBlank && lbState.scale <= 1.02) {
          lpT = setTimeout(function () {
            lpT = null;
            if (lbState.open && !drag.moved && !drag.hadMulti) { drag.longClosed = true; drag.on = false; closeLightbox(false); }
          }, 450);
        }
      }
    }, { passive: true });

    stage.addEventListener('touchmove', function (e) {
      if (pinch.on && e.touches.length >= 2) {
        if (e.cancelable) { e.preventDefault(); }
        var d = tDist(e.touches[0], e.touches[1]);
        var mx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        var my = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        var nextS = Math.max(0.80, Math.min(4.3, pinch.s0 * (d / pinch.d0)));
        var sr = stage.getBoundingClientRect();
        var cx = sr.left + sr.width / 2, cy = sr.top + sr.height / 2;
        var ratio = nextS / (pinch.s0 || 1);
        var ox = pinch.mx0 - cx, oy = pinch.my0 - cy;
        lbState.scale = nextS;
        lbState.x = ox - (ox - pinch.x0) * ratio + (mx - pinch.mx0);
        lbState.y = oy - (oy - pinch.y0) * ratio + (my - pinch.my0);
        lbApplyTx(false);
        return;
      }
      if (!drag.on || e.touches.length !== 1) { return; }
      var t = e.touches[0], dx = t.clientX - drag.x0, dy = t.clientY - drag.y0;
      if (!drag.moved && Math.hypot(dx, dy) > 12) {
        drag.moved = true; clearLp();
      }
      if (!drag.moved) { return; }
      if (lbState.scale > 1.02) {
        if (e.cancelable) { e.preventDefault(); }
        var c = lbClampPan(drag.px0 + dx, drag.py0 + dy, lbState.scale);
        lbState.x = c.x; lbState.y = c.y; lbApplyTx(false);
        return;
      }
      if (!drag.mode) {
        if (dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          drag.mode = 'v';
          box.classList.add('lb-dragging');
        } else if (lbState.items.length > 1 && Math.abs(dx) > Math.abs(dy) * 1.15) {
          drag.mode = 'h';
        }
      }
      if (drag.mode === 'v') {
        if (e.cancelable) { e.preventDefault(); }
        lbState.x = dx * 0.25;
        lbState.y = Math.max(0, dy);
        lbState.scale = Math.max(0.76, 1 - lbState.y / 1400);
        lbSetBackdrop(Math.max(0.18, 1 - lbState.y / 380), false);
        lbApplyTx(false);
      } else if (drag.mode === 'h') {
        if (e.cancelable) { e.preventDefault(); }
        lbState.x = dx; lbState.y = 0; lbApplyTx(false);
      }
    }, { passive: false });

    function onTouchFinish(e) {
      clearLp();
      lastTouchAt = Date.now();
      if (pinch.on) {
        if (!e.touches || e.touches.length < 2) {
          pinch.on = false;
          lastTap.t = 0;
          if (lbState.scale < 1.05) {
            lbState.scale = 1; lbState.x = 0; lbState.y = 0;
            lbApplyTx(true);
          } else {
            var clampedS = Math.min(4, lbState.scale);
            var c = lbClampPan(lbState.x, lbState.y, clampedS);
            lbState.scale = clampedS; lbState.x = c.x; lbState.y = c.y;
            lbApplyTx(true);
            if (e.touches && e.touches.length === 1 && clampedS > 1.02) {
              var rt = e.touches[0];
              drag = {
                on: true, x0: rt.clientX, y0: rt.clientY, px0: lbState.x, py0: lbState.y,
                t0: Date.now(), moved: true, hadMulti: true, mode: '', onBlank: false, longClosed: false
              };
            }
          }
        }
        return;
      }
      if (!drag.on) { return; }
      drag.on = false;
      box.classList.remove('lb-dragging');
      if (drag.longClosed) { return; }
      if (drag.mode === 'v') {
        if (lbState.y > 90) {
          closeLightbox(false);
        } else {
          lbSetBackdrop(1, true);
          lbState.scale = 1; lbState.x = 0; lbState.y = 0; lbApplyTx(true);
        }
        return;
      }
      if (drag.mode === 'h') {
        if (lbState.x > 60) {
          lbState.idx = (lbState.idx - 1 + lbState.items.length) % lbState.items.length;
          renderLightbox(false, -1);
        } else if (lbState.x < -60) {
          lbState.idx = (lbState.idx + 1) % lbState.items.length;
          renderLightbox(false, 1);
        } else {
          lbState.x = 0; lbState.y = 0; lbApplyTx(true);
        }
        return;
      }
      if (!drag.moved && !drag.hadMulti && (Date.now() - drag.t0 < 320)) {
        var now = Date.now();
        var tapDist = Math.hypot(drag.x0 - lastTap.x, drag.y0 - lastTap.y);
        var canDblTarget = (lbState.scale > 1.05 || drag.targetImg || lbPointNearImg(drag.x0, drag.y0));
        if (lastTap.t && (now - lastTap.t < 320) && tapDist <= 48 && canDblTarget) {
          clearTimeout(tapT); tapT = null; lastTap.t = 0;
          lbZoomTo(lbState.scale > 1.05 ? 1 : 2.5, drag.x0, drag.y0, true);
        } else {
          lastTap = { t: now, x: drag.x0, y: drag.y0 };
          clearTimeout(tapT);
          tapT = setTimeout(function () { tapT = null; toggleChrome(); }, 320);
        }
      }
    }
    stage.addEventListener('touchend', onTouchFinish);
    stage.addEventListener('touchcancel', onTouchFinish);

    var mDrag = { on: false, x0: 0, y0: 0, px0: 0, py0: 0, moved: false, onBlank: false, longClosed: false };
    stage.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch' || Date.now() - lastTouchAt < 500 || (e.button != null && e.button !== 0)) { return; }
      clearLp();
      mDrag = { on: true, x0: e.clientX, y0: e.clientY, px0: lbState.x, py0: lbState.y, moved: false, onBlank: (e.target === stage), longClosed: false };
      if (mDrag.onBlank && lbState.scale <= 1.02) {
        lpT = setTimeout(function () {
          lpT = null;
          if (lbState.open && !mDrag.moved) { mDrag.longClosed = true; mDrag.on = false; closeLightbox(false); }
        }, 450);
      }
    });
    stage.addEventListener('pointermove', function (e) {
      if (!mDrag.on || e.pointerType === 'touch') { return; }
      var dx = e.clientX - mDrag.x0, dy = e.clientY - mDrag.y0;
      if (!mDrag.moved && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) { mDrag.moved = true; clearLp(); }
      if (!mDrag.moved) { return; }
      if (lbState.scale > 1.02) {
        var c = lbClampPan(mDrag.px0 + dx, mDrag.py0 + dy, lbState.scale);
        lbState.x = c.x; lbState.y = c.y; lbApplyTx(false);
      } else if (dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.15) {
        box.classList.add('lb-dragging');
        lbState.x = dx * 0.25; lbState.y = dy;
        lbState.scale = Math.max(0.76, 1 - dy / 1400);
        lbSetBackdrop(Math.max(0.18, 1 - dy / 380), false);
        lbApplyTx(false);
      }
    });
    function onMouseEnd(e) {
      if (!mDrag.on || e.pointerType === 'touch') { return; }
      mDrag.on = false; clearLp();
      box.classList.remove('lb-dragging');
      if (mDrag.longClosed) { return; }
      if (lbState.scale <= 1.02 && mDrag.moved) {
        if (lbState.y > 90) {
          closeLightbox(false);
        } else {
          lbSetBackdrop(1, true);
          lbState.scale = 1; lbState.x = 0; lbState.y = 0; lbApplyTx(true);
        }
        return;
      }
      if (!mDrag.moved && e.type === 'pointerup') {
        clearTimeout(tapT);
        tapT = setTimeout(function () { tapT = null; toggleChrome(); }, 280);
      }
    }
    stage.addEventListener('pointerup', onMouseEnd);
    stage.addEventListener('pointercancel', onMouseEnd);
    stage.addEventListener('dblclick', function (e) {
      if (Date.now() - lastTouchAt < 650) { return; }
      if (lbState.scale <= 1.05 && e.target !== $('lbImg') && !lbPointNearImg(e.clientX, e.clientY)) { return; }
      clearTimeout(tapT); tapT = null;
      lbZoomTo(lbState.scale > 1.05 ? 1 : 2.5, e.clientX, e.clientY, true);
    });

    box.addEventListener('wheel', function (e) {
      if (!lbState.open) { return; }
      e.preventDefault();
      e.stopPropagation();
      if (e.ctrlKey) {
        var f = Math.exp(-e.deltaY * 0.01);
        lbZoomTo((lbState.scale || 1) * f, e.clientX, e.clientY, false);
        clearTimeout(wheelState.zoomT);
        wheelState.zoomT = setTimeout(function () {
          if (lbState.open && lbState.scale < 1.05) { lbZoomTo(1, e.clientX, e.clientY, true); }
        }, 160);
        return;
      }
      if (lbState.scale > 1.02) {
        var c = lbClampPan(lbState.x - e.deltaX, lbState.y - e.deltaY, lbState.scale);
        lbState.x = c.x; lbState.y = c.y; lbApplyTx(false);
        return;
      }
      var now = Date.now();
      if (wheelState.locked) {
        clearTimeout(wheelState.unlockT);
        wheelState.unlockT = setTimeout(function () {
          wheelState.locked = false;
          wheelState.ax = 0; wheelState.ay = 0;
        }, 160);
        if (wheelState.lockAxis === 'x') {
          var curAbs = Math.abs(e.deltaX);
          var curDir = e.deltaX > 0 ? 1 : (e.deltaX < 0 ? -1 : 0);
          if (curAbs > 0 && (wheelState.minAbs === 0 || curAbs < wheelState.minAbs)) {
            wheelState.minAbs = curAbs;
          }
          var reversed = (curDir !== 0 && curDir !== wheelState.lockDir && curAbs >= 10 && curAbs > Math.abs(e.deltaY) * 1.2);
          var reaccel = (wheelState.minAbs > 0 && wheelState.minAbs <= 6 && curAbs >= 24 && curAbs > Math.abs(e.deltaY) * 1.2);
          if (now - wheelState.lockAt >= 280 && (reversed || reaccel)) {
            wheelState.locked = false;
            wheelState.ax = 0; wheelState.ay = 0;
          } else {
            return;
          }
        } else {
          return;
        }
      }
      wheelState.ax += e.deltaX;
      wheelState.ay += e.deltaY;
      clearTimeout(wheelState.idleT);
      wheelState.idleT = setTimeout(function () { wheelState.ax = 0; wheelState.ay = 0; }, 160);
      if (lbState.items.length > 1 && Math.abs(wheelState.ax) > Math.abs(wheelState.ay) * 1.2 && Math.abs(wheelState.ax) > 95) {
        var dir = wheelState.ax > 0 ? 1 : -1;
        wheelState.ax = 0; wheelState.ay = 0;
        wheelState.locked = true;
        wheelState.lockAxis = 'x';
        wheelState.lockDir = dir;
        wheelState.lockAt = now;
        wheelState.minAbs = Math.abs(e.deltaX);
        clearTimeout(wheelState.unlockT);
        wheelState.unlockT = setTimeout(function () {
          wheelState.locked = false;
          wheelState.ax = 0; wheelState.ay = 0;
        }, 160);
        lbState.idx = (lbState.idx + dir + lbState.items.length) % lbState.items.length;
        renderLightbox(false, dir);
        return;
      }
      if (Math.abs(wheelState.ay) > Math.abs(wheelState.ax) * 1.2 && Math.abs(wheelState.ay) > 125) {
        wheelState.ax = 0; wheelState.ay = 0;
        wheelState.locked = true;
        wheelState.lockAxis = 'y';
        wheelState.lockDir = wheelState.ay > 0 ? 1 : -1;
        wheelState.lockAt = now;
        wheelState.minAbs = Math.abs(e.deltaY);
        clearTimeout(wheelState.unlockT);
        wheelState.unlockT = setTimeout(function () {
          wheelState.locked = false;
          wheelState.ax = 0; wheelState.ay = 0;
        }, 160);
        closeLightbox(false);
      }
    }, { passive: false });

    window.__allegroTrackpadMagnify = function (mag, cx, cy, phase) {
      if (!lbState.open) { return; }
      lbZoomTo((lbState.scale || 1) * (1 + (Number(mag) || 0)), cx, cy, false);
      if (phase === 'ended' && lbState.scale < 1.05) {
        lbZoomTo(1, cx, cy, true);
      }
    };
  })();

  /* ── 行内操作：长按动作表 + 双击编辑 ── */
  function entryActionSheet(e) {
    var p = personaById(e.pid);
    var bk = bookById(e.bid) || bookByIdAny(e.bid);
    var cmtN = aliveCommentsOf(e).length;
    var imgN = Array.isArray(e.media) ? e.media.length : 0;
    var extraMeta = (imgN ? ' · ' + imgN + ' 图' : '') + (cmtN ? ' · ' + cmtN + ' 评论' : '');
    var h = '<div class="acthead"><span class="dot" style="background:' + p.c + ';width:7px;height:7px;border-radius:50%;display:block"></span>'
      + '<div class="m"><div class="l">' + esc(e.at.slice(0, 10)) + ' ' + fmtClockHM(e.at) + (p.n ? ' · ' + esc(p.n) : '') + extraMeta + '</div>'
      + '<div class="x">' + esc(previewText(e.x)) + '</div></div></div>'
      + '<div class="ea-grid">'
      + '<button type="button" data-ea="edit"><i>' + svgIco('edit') + '</i><span>编辑</span></button>'
      + '<button type="button" data-ea="comment"><i>' + svgIco('comment') + '</i><span>评论</span></button>'
      + '<button type="button" data-ea="image"><i>' + svgIco('image') + '</i><span>生成图片</span></button>'
      + '<button type="button" data-ea="copy"><i>' + svgIco('copy') + '</i><span>复制纯文本</span></button>'
      + '</div>'
      + '<button class="row" data-ea="multiImg"><span class="ico">' + svgIco('image') + '</span>多选拼成长图<span class="r">从这条起选 ›</span></button>'
      + '<button class="row" data-ea="persona"><span class="ico">' + svgIco('persona') + '</span>换 Persona<span class="r">' + esc(p.n || '无') + ' ›</span></button>'
      + '<button class="row" data-ea="move"><span class="ico">' + svgIco('move') + '</span>移到其他日记本<span class="r">' + esc(bk ? bk.name : '') + ' ›</span></button>'
      + '<button class="row" data-ea="retime"><span class="ico">' + svgIco('clock') + '</span>修改记录时间<span class="r">' + esc(fmtDateHM(e.at)) + ' ›</span></button>'
      + '<button class="row" data-ea="exportTxt"><span class="ico">' + svgIco('export') + '</span>导出单条纯文本 (.txt)<span class="r">›</span></button>'
      + '<button class="row danger" data-ea="delete"><span class="ico">' + svgIco('trash') + '</span>删除<span class="r">可撤销</span></button>';
    openSheet(h, function () {
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-ea]'), function (b) {
        b.onclick = function () {
          var k = b.getAttribute('data-ea');
          if (k === 'edit') { editEntry(e); }
          else if (k === 'comment') { openCommentSheet(e); }
          else if (k === 'image') { openEntryImageSheet(e); }
          else if (k === 'multiImg') { closeSheet(); enterMultiSelect(e.id); }
          else if (k === 'persona') { personaForEntry(e); }
          else if (k === 'move') {
            var mh = '<h3>移到日记本</h3>';
            visibleBooks().forEach(function (ob) {
              mh += '<button class="row" data-mv="' + ob.id + '">' + esc(ob.name) + '<span class="r">' + (ob.id === e.bid ? '当前' : '›') + '</span></button>';
            });
            openSheet(mh, function () {
              Array.prototype.forEach.call(sheet.querySelectorAll('[data-mv]'), function (mb) {
                mb.onclick = function () {
                  e.bid = mb.getAttribute('data-mv'); stampNow(e); save(); closeSheet(); renderWhisper(); toast('已移动');
                };
              });
            });
          } else if (k === 'retime') {
            var dVal = String(e.at || dkey(0)).slice(0, 10);
            var tVal = String(e.at || '12:00').slice(11, 16) || '12:00';
            openSheet('<h3>修改时间</h3><input class="inp" type="date" id="rtDate" value="' + esc(dVal) + '"><input class="inp" type="time" id="rtTime" style="margin-top:8px" value="' + esc(tVal) + '"><div class="btns"><button id="rtC">取消</button><button class="primary" id="rtO">保存</button></div>', function () {
              $('rtC').onclick = closeSheet;
              $('rtO').onclick = function () {
                var nd = ($('rtDate').value || '').trim();
                var nt = ($('rtTime').value || '').trim().slice(0, 5);
                if (!nd || !nt) { toast('请填写日期与时间'); return; }
                var oldSec = String(e.at || '').slice(17, 19);
                e.at = nd + ' ' + nt + ':' + (/^\d{2}$/.test(oldSec) ? oldSec : '00');
                stampNow(e); save(); closeSheet(); renderWhisper(); toast('已修改时间');
              };
            });
          } else if (k === 'copy') {
            copyEntryPlain(e);
            closeSheet();
          } else if (k === 'exportTxt') {
            var txt2 = formatEntryPlainText(e, bk, true);
            nativeExport('whisper-' + safe(String(e.at || 'entry').slice(0, 10)) + '.txt', txt2, 'text/plain');
            closeSheet();
          } else if (k === 'delete') {
            var delEid = e.id;
            var delRow = $('wBody') ? $('wBody').querySelector('.entry[data-eid="' + delEid + '"]') : null;
            e.deletedAt = new Date().toISOString(); stampNow(e); save(); closeSheet();
            if (delRow && delRow.animate && !lbReducedMotion()) {
              var rh = Math.round(delRow.getBoundingClientRect().height);
              delRow.style.overflow = 'hidden';
              var dAnim = delRow.animate(
                [{ height: rh + 'px', opacity: 1 }, { height: '0px', opacity: 0, paddingTop: '0px', paddingBottom: '0px', marginTop: '0px', marginBottom: '0px' }],
                { duration: 200, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }
              );
              dAnim.onfinish = function () { try { dAnim.cancel(); } catch (eC) { } renderWhisper(); };
            } else {
              renderWhisper();
            }
            toastAction('已删除', '撤销', function () {
              var liveE = S.entries.filter(function (x) { return x && x.id === delEid; })[0] || e;
              liveE.deletedAt = null; stampNow(liveE); save(); renderWhisper(); toast('已恢复');
            });
          }
        };
      });
    });
  }

  function renderDraftMediaStrip(container, list, onRemove) {
    if (!container) { return; }
    container.innerHTML = '';
    list.forEach(function (m, idx) {
      var item = document.createElement('div');
      item.className = 'md-item';
      var img = document.createElement('img');
      item.appendChild(img);
      loadMediaThumb(m.id).then(function (tb) { if (tb && tb.url) { img.src = tb.url; } });
      var del = document.createElement('button');
      del.type = 'button'; del.className = 'md-del'; del.textContent = '×';
      del.onclick = function (ev) { ev.stopPropagation(); onRemove(idx); };
      item.appendChild(del);
      container.appendChild(item);
    });
  }

  function bindMediaPicker(btn, input, textEl, listRef, onRefresh) {
    if (btn && input) {
      btn.onclick = function () { input.click(); };
      input.onchange = function () {
        var files = input.files ? Array.prototype.slice.call(input.files) : [];
        input.value = '';
        if (!files.length) { return; }
        var room = MAX_MEDIA_PER_ENTRY - listRef.length;
        if (room <= 0) { toast('单条最多附 ' + MAX_MEDIA_PER_ENTRY + ' 张图片'); return; }
        Promise.all(files.slice(0, room).map(function (f) { return readImageFileOriginal(f); }))
          .then(function (metas) {
            metas.forEach(function (m) { listRef.push(m); });
            onRefresh();
          }, function (err) { toast((err && err.message) || '图片处理失败'); });
      };
    }
    if (textEl) {
      textEl.addEventListener('paste', function (ev) {
        var cd = ev.clipboardData || window.clipboardData;
        if (!cd || !cd.items) { return; }
        for (var i = 0; i < cd.items.length; i++) {
          var it = cd.items[i];
          if (it && it.type && it.type.indexOf('image/') === 0) {
            var file = it.getAsFile();
            if (!file) { continue; }
            if (listRef.length >= MAX_MEDIA_PER_ENTRY) { toast('单条最多附 ' + MAX_MEDIA_PER_ENTRY + ' 张图片'); break; }
            readImageFileOriginal(file).then(function (m) { listRef.push(m); onRefresh(); }, function () { });
          }
        }
      });
    }
  }

  function mdWrapSelection(ta, before, after, placeholder) {
    if (!ta) { return; }
    var v = String(ta.value || '');
    var s = typeof ta.selectionStart === 'number' ? ta.selectionStart : v.length;
    var e = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : v.length;
    var sel = v.slice(s, e);
    var mid = sel || placeholder || '';
    ta.value = v.slice(0, s) + before + mid + after + v.slice(e);
    ta.focus();
    try {
      if (sel) {
        ta.setSelectionRange(s + before.length, s + before.length + sel.length);
      } else {
        var pos = s + before.length;
        ta.setSelectionRange(pos, pos + mid.length);
      }
    } catch (err) { }
  }
  function mdToggleLinePrefix(ta, prefix) {
    if (!ta) { return; }
    var v = String(ta.value || '');
    var s = typeof ta.selectionStart === 'number' ? ta.selectionStart : v.length;
    var e = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : v.length;
    var lineStart = v.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
    var nextNl = v.indexOf('\n', e);
    var lineEnd = nextNl < 0 ? v.length : nextNl;
    var block = v.slice(lineStart, lineEnd);
    var lines = block.split('\n');
    var allHave = lines.every(function (ln) { return ln.indexOf(prefix) === 0; });
    var updated = lines.map(function (ln) {
      return allHave ? ln.slice(prefix.length) : (prefix + ln);
    }).join('\n');
    ta.value = v.slice(0, lineStart) + updated + v.slice(lineEnd);
    ta.focus();
    try { ta.setSelectionRange(lineStart, lineStart + updated.length); } catch (err) { }
  }
  function mountMdBar(barEl, prevEl, taEl) {
    if (!barEl || !taEl) { return; }
    var mdOn = !(S && S.opts && S.opts.mdEnabled === false);
    var barOn = !(S && S.opts && S.opts.mdToolbar === false);
    if (mdOn && window.AR && AR.MdEditor && AR.MdEditor.attach) {
      var isComposer = (taEl.id === 'cText');
      AR.MdEditor.attach({
        ta: taEl,
        bar: barEl,
        prev: prevEl,
        renderHtml: renderMarkdownHTML,
        onToast: toast,
        showBar: barOn,
        minHeight: isComposer ? 160 : 120,
        maxHeight: isComposer ? 0 : Math.round((window.innerHeight || 720) * 0.42)
      });
      return;
    }
    if (prevEl) { prevEl.hidden = true; prevEl.innerHTML = ''; }
    taEl.hidden = false;
    if (!mdOn || !barOn) {
      barEl.hidden = true;
      barEl.innerHTML = '';
      return;
    }
    barEl.hidden = false;
    var tools = [
      { k: 'b', label: 'B', title: '加粗', wrap: ['**', '**', '加粗文字'] },
      { k: 'i', label: 'I', title: '斜体', wrap: ['*', '*', '斜体'] },
      { k: 's', label: 'S', title: '删除线', wrap: ['~~', '~~', '删除'] },
      { k: 'hl', label: '==', title: '高亮', wrap: ['==', '==', '高亮'] },
      { k: 'code', label: '<>', title: '行内代码', wrap: ['`', '`', 'code'] },
      { k: 'h', label: 'H', title: '标题', prefix: '## ' },
      { k: 'q', label: '>', title: '引用', prefix: '> ' },
      { k: 'ul', label: '•', title: '列表', prefix: '- ' },
      { k: 'ol', label: '1.', title: '有序列表', prefix: '1. ' },
      { k: 'hr', label: '—', title: '分割线', hr: true }
    ];
    barEl.innerHTML = '<div class="md-bar-tools">' + tools.map(function (t) {
      return '<button type="button" data-mdk="' + t.k + '" title="' + esc(t.title) + '">' + esc(t.label) + '</button>';
    }).join('') + '</div>'
      + '<span class="md-bar-sep" aria-hidden="true"></span>'
      + '<button type="button" class="md-prev-btn" data-mdk="preview">预览</button>';

    var prevBtn = barEl.querySelector('[data-mdk="preview"]');
    var exitPrev = function () {
      if (prevEl && !prevEl.hidden) {
        prevEl.hidden = true;
        taEl.hidden = false;
        if (prevBtn) { prevBtn.classList.remove('on'); prevBtn.textContent = '预览'; }
      }
    };
    Array.prototype.forEach.call(barEl.querySelectorAll('button'), function (btn) {
      btn.addEventListener('mousedown', function (ev) { ev.preventDefault(); });
      btn.onclick = function () {
        var k = btn.getAttribute('data-mdk');
        if (k === 'preview') {
          if (!prevEl) { return; }
          if (prevEl.hidden) {
            var html = String(taEl.value || '').trim() ? renderMarkdownHTML(taEl.value || '') : '';
            prevEl.innerHTML = html || '<p style="color:var(--w-mid)">暂无内容</p>';
            taEl.hidden = true;
            prevEl.hidden = false;
            btn.classList.add('on');
            btn.textContent = '编辑';
          } else {
            exitPrev();
            taEl.focus();
          }
          return;
        }
        exitPrev();
        if (k === 'hr') {
          var v = String(taEl.value || '');
          var s = typeof taEl.selectionStart === 'number' ? taEl.selectionStart : v.length;
          var e = typeof taEl.selectionEnd === 'number' ? taEl.selectionEnd : v.length;
          var pre = (s > 0 && v.charAt(s - 1) !== '\n') ? '\n' : '';
          var post = (e < v.length && v.charAt(e) !== '\n') ? '\n' : '';
          var ins = pre + '---\n' + post;
          taEl.value = v.slice(0, s) + ins + v.slice(e);
          taEl.focus();
          try { taEl.setSelectionRange(s + ins.length, s + ins.length); } catch (err) { }
          return;
        }
        for (var ti = 0; ti < tools.length; ti++) {
          if (tools[ti].k === k) {
            if (tools[ti].wrap) { mdWrapSelection(taEl, tools[ti].wrap[0], tools[ti].wrap[1], tools[ti].wrap[2]); }
            else if (tools[ti].prefix) { mdToggleLinePrefix(taEl, tools[ti].prefix); }
            break;
          }
        }
      };
    });
  }

  function runEntryDoubleTap(ent) {
    if (!ent) { return; }
    var act = (S && S.opts && S.opts.dblTapAction) || 'edit';
    if (act === 'off') { return; }
    if (act === 'comment') { openCommentSheet(ent); return; }
    if (act === 'copy') { copyEntryPlain(ent); return; }
    if (act === 'menu') { entryActionSheet(ent); return; }
    editEntry(ent);
  }

  function editEntry(e) {
    var edMedia = Array.isArray(e.media) ? e.media.slice() : [];
    var removedMediaIds = [];
    var initText = String(e.x || '');
    var initMediaSig = edMedia.map(function (m) { return (m && m.id) || ''; }).join(',');
    var h = '<h3>编辑</h3><textarea id="edText">' + esc(e.x) + '</textarea>'
      + '<div class="md-preview md-body" id="edMdPrev" hidden></div>'
      + '<div class="md-bar" id="edMdBar"></div>'
      + '<div class="media-bar"><button class="media-pick" type="button" id="edImgBtn">' + svgIco('image') + '<span>添加图片</span></button><input type="file" id="edImgIn" accept="image/*" multiple style="display:none"></div>'
      + '<div class="media-draft" id="edMediaList"></div>'
      + '<div class="wh-draft-confirm" id="edConfirm" hidden><span>修改尚未保存，确定放弃？</span><div class="wdc-acts"><button type="button" id="edKeep">继续编辑</button><button type="button" class="danger" id="edDrop">放弃修改</button></div></div>'
      + '<div class="btns"><button id="edCancel">取消</button><button class="primary" id="edSave">保存</button></div>';
    function isEditDirty() {
      var curText = ($('edText') && $('edText').value) || '';
      var curSig = edMedia.map(function (m) { return (m && m.id) || ''; }).join(',');
      var textDiff = curText.replace(/\s+$/, '') !== initText.replace(/\s+$/, '');
      return (textDiff && String(curText).trim().length > 0) || (curSig !== initMediaSig);
    }
    openSheet(h, function () {
      function paintEdMedia() {
        renderDraftMediaStrip($('edMediaList'), edMedia, function (idx) {
          var removed = edMedia.splice(idx, 1)[0];
          if (removed && removed.id) { removedMediaIds.push(removed.id); }
          paintEdMedia();
        });
      }
      mountMdBar($('edMdBar'), $('edMdPrev'), $('edText'));
      paintEdMedia();
      bindMediaPicker($('edImgBtn'), $('edImgIn'), $('edText'), edMedia, paintEdMedia);
      $('edText').addEventListener('input', function () {
        if ($('edConfirm') && !$('edConfirm').hidden) { $('edConfirm').hidden = true; }
      });
      $('edKeep').onclick = function () {
        if ($('edConfirm')) { $('edConfirm').hidden = true; }
        if ($('edText')) { $('edText').focus(); }
      };
      $('edDrop').onclick = closeSheet;
      $('edCancel').onclick = function () { requestCloseSheet('cancel'); };
      $('edSave').onclick = function () {
        var v = ($('edText').value || '').replace(/\s+$/, '');
        if (!v && !edMedia.length) { toast('不能为空'); return; }
        removedMediaIds.forEach(function (mid) { addTombstone('media', mid); });
        e.x = v || '[图片]';
        e.media = edMedia.length ? edMedia : [];
        stampNow(e); save(); closeSheet(); renderWhisper(); toast('已保存');
      };
    }, {
      beforeClose: function () {
        if (!isEditDirty()) { return true; }
        var box = $('edConfirm');
        if (box) {
          box.hidden = false;
          try { sheet.scrollTop = sheet.scrollHeight; } catch (e0) { }
        }
        return false;
      }
    });
  }
  function personaForEntry(e) {
    var h = '<h3>换 Persona</h3><div class="pick" style="margin-top:0">';
    S.personas.forEach(function (p) { h += '<button data-ep="' + p.id + '"' + (p.id === e.pid ? ' class="on"' : '') + '><span class="dot" style="background:' + p.c + '"></span>' + esc(p.n) + '</button>'; });
    h += '</div>';
    openSheet(h, function () {
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-ep]'), function (b) {
        b.onclick = function () { e.pid = b.getAttribute('data-ep'); stampNow(e); save(); closeSheet(); renderWhisper(); toast('已换 Persona'); };
      });
    });
  }
  (function () {
    var body = $('wBody'), timer = null, lp = null, pressRow = null, sx = 0, sy = 0, lpFired = false, lastEditAt = 0, blurSuppressDblUntil = 0;
    function clearPressRow() {
      if (pressRow) { pressRow.classList.remove('pressing'); pressRow = null; }
    }
    var downTap = { id: '', x: 0, y: 0, moved: false, type: '' };
    var lastTap = { t: 0, x: 0, y: 0, id: '' };
    function triggerDblOnce(ent, rowEl) {
      if (!ent || multiSel.on) { return; }
      var now = Date.now();
      if (now < blurSuppressDblUntil) { return; }
      if (body.classList.contains('wh-blur-book') && rowEl && !isEntryFullyClear(rowEl)) { return; }
      if (now - lastEditAt < 350) { return; }
      lastEditAt = now;
      runEntryDoubleTap(ent);
    }
    body.addEventListener('click', function (e) {
      if (tocDragSuppressClick) { return; }
      if (multiSel.on) {
        var selRow = e.target.closest('.entry[data-eid]');
        if (selRow) {
          e.stopPropagation();
          var selEid = selRow.getAttribute('data-eid');
          if (selEid) {
            if (multiSel.ids[selEid]) { delete multiSel.ids[selEid]; }
            else { multiSel.ids[selEid] = true; }
            syncMultiSelUI();
          }
        }
        return;
      }
      var inBlur = body.classList.contains('wh-blur-book');
      var mdLink = e.target.closest ? e.target.closest('a.md-link') : null;
      if (mdLink) {
        e.stopPropagation();
        var href = mdLink.getAttribute('href') || '';
        if (href && window.AR && AR.Bridge && AR.Bridge.openUrl) {
          e.preventDefault();
          AR.Bridge.openUrl(href);
        }
        return;
      }
      var todoHit = e.target.closest ? e.target.closest('[data-md-todo-line]') : null;
      if (todoHit && !inBlur && window.AR && AR.MdEditor && AR.MdEditor.toggleTodoAtLine) {
        var tRow = todoHit.closest('.entry[data-eid]');
        var tEid = tRow ? tRow.getAttribute('data-eid') : '';
        var tEnt = tEid ? S.entries.filter(function (x) { return x.id === tEid; })[0] : null;
        if (tEnt) {
          e.stopPropagation();
          e.preventDefault();
          var tIdx = parseInt(todoHit.getAttribute('data-md-todo-line'), 10);
          var nextX = AR.MdEditor.toggleTodoAtLine(tEnt.x, tIdx);
          if (nextX !== tEnt.x) {
            tEnt.x = nextX;
            stampNow(tEnt);
            save();
            var xBox = tRow.querySelector('.x.md-body');
            if (xBox) { xBox.innerHTML = renderEntryBodyHTML(tEnt.x); }
            else { renderWhisper(); }
            if (AR.Bridge && AR.Bridge.haptic) { AR.Bridge.haptic('light', todoHit); }
          }
          return;
        }
      }
      var thumb = e.target.closest('.m-thumb[data-mid]');
      if (thumb) {
        e.stopPropagation();
        if (inBlur && !thumb.classList.contains('wh-unblur')) {
          thumb.classList.add('wh-unblur');
          blurSuppressDblUntil = Date.now() + 450;
          return;
        }
        var eid = thumb.getAttribute('data-eid');
        var mid = thumb.getAttribute('data-mid');
        var idx = Number(thumb.getAttribute('data-idx')) || 0;
        var ent = S.entries.filter(function (x) { return x.id === eid; })[0];
        if (!ent || !Array.isArray(ent.media)) { return; }
        loadMediaLocal(mid).then(function (rec) {
          if (rec && rec.dataUrl) { showLightbox(ent.media, idx, thumb); return; }
          if (mediaSyncReady()) {
            var ms = thumb.querySelector('.m-miss');
            if (ms) { ms.textContent = '正在拉取云端配图…'; }
            toast('正在拉取云端配图…');
            pullMediaFromCloud(mid).then(function (res) {
              if (res && res.ok) { showLightbox(ent.media, idx, thumb); }
              else if (res && res.reason === 'error') { toast('拉取图片失败：' + (res.message || '网络异常')); }
              else { toast('云端暂无此图片'); }
            });
          } else {
            toast('本机无此图，且当前未开启图片同步');
          }
        });
        return;
      }
      var addCmt = e.target.closest('[data-addcmt]');
      if (addCmt) {
        e.stopPropagation();
        var entA = S.entries.filter(function (x) { return x.id === addCmt.getAttribute('data-addcmt'); })[0];
        if (entA) { openCommentSheet(entA); }
        return;
      }
      var cmt = e.target.closest('.cmt-item[data-cid]');
      if (cmt) {
        e.stopPropagation();
        if (inBlur && !cmt.classList.contains('wh-unblur')) {
          cmt.classList.add('wh-unblur');
          blurSuppressDblUntil = Date.now() + 450;
          return;
        }
        var entC = S.entries.filter(function (x) { return x.id === cmt.getAttribute('data-eid'); })[0];
        var cObj = entC && Array.isArray(entC.comments) ? entC.comments.filter(function (x) { return x.id === cmt.getAttribute('data-cid'); })[0] : null;
        if (entC && cObj) { commentActionSheet(entC, cObj); }
        return;
      }
      if (inBlur) {
        var blk = e.target.closest('.x .wh-blk');
        if (blk) {
          e.stopPropagation();
          blk.classList.toggle('wh-unblur');
          blurSuppressDblUntil = Date.now() + 450;
          return;
        }
      }
    });
    body.addEventListener('pointerdown', function (e) {
      if (multiSel.on) { downTap.id = ''; return; }
      var inBlur = body.classList.contains('wh-blur-book');
      var row = e.target.closest('.entry');
      if (!row) { downTap.id = ''; return; }
      if (e.target.closest('.cmt-add')) { downTap.id = ''; return; }
      if (e.target.closest('.m-thumb, .cmt-item') && !(inBlur && !isEntryFullyClear(row))) { downTap.id = ''; return; }
      sx = e.clientX; sy = e.clientY;
      lpFired = false;
      lp = row.getAttribute('data-eid');
      downTap = { id: lp, x: e.clientX, y: e.clientY, moved: false, type: e.pointerType || '' };
      clearPressRow();
      pressRow = row;
      pressRow.classList.add('pressing');
      timer = setTimeout(function () {
        timer = null; lpFired = true; downTap.id = '';
        clearPressRow();
        if (body.classList.contains('wh-blur-book') && !isEntryFullyClear(row)) {
          setEntryClear(row, true);
          blurSuppressDblUntil = Date.now() + 500;
          toast('已展开整条内容，再次长按可打开菜单');
          return;
        }
        var ent = S.entries.filter(function (x) { return x.id === lp; })[0];
        if (ent) { lastLongPressMenuAt = Date.now(); entryActionSheet(ent); }
      }, 520);
    });
    body.addEventListener('pointermove', function (e) {
      if (Math.abs(e.clientX - sx) > 8 || Math.abs(e.clientY - sy) > 8) {
        downTap.moved = true;
        clearPressRow();
        if (timer) { clearTimeout(timer); timer = null; }
      }
    });
    body.addEventListener('pointerup', function (e) {
      clearPressRow();
      if (timer) { clearTimeout(timer); timer = null; }
      if (lpFired) { lpFired = false; downTap.id = ''; return; }
      if (multiSel.on) { downTap.id = ''; return; }
      if (e.pointerType !== 'mouse' && downTap.id && !downTap.moved) {
        var now = Date.now();
        var curId = downTap.id;
        downTap.id = '';
        if (lastTap.id === curId && (now - lastTap.t) < 380 && Math.abs(e.clientX - lastTap.x) < 28 && Math.abs(e.clientY - lastTap.y) < 28) {
          lastTap = { t: 0, x: 0, y: 0, id: '' };
          var ent2 = S.entries.filter(function (x) { return x.id === curId; })[0];
          var row2 = e.target.closest('.entry');
          if (ent2) { setTimeout(function () { triggerDblOnce(ent2, row2); }, 0); }
          return;
        }
        lastTap = { t: now, x: e.clientX, y: e.clientY, id: curId };
        return;
      }
      downTap.id = '';
    });
    body.addEventListener('pointercancel', function () {
      clearPressRow();
      if (timer) { clearTimeout(timer); timer = null; }
      downTap.id = '';
    });
    body.addEventListener('dblclick', function (e) {
      if (multiSel.on || e.target.closest('.m-thumb, .cmt-item, .cmt-add')) { return; }
      var row = e.target.closest('.entry');
      if (!row || lpFired) { return; }
      e.preventDefault();
      e.stopPropagation();
      try { var sel = window.getSelection(); if (sel) { sel.removeAllRanges(); } } catch (err) { }
      var ent = S.entries.filter(function (x) { return x.id === row.getAttribute('data-eid'); })[0];
      triggerDblOnce(ent, row);
    });
  })();

  /* ── 阅读页顶栏双击返回顶部 ── */
  (function () {
    var bar = document.querySelector('#s-whisper .topbar');
    if (!bar) { return; }
    var lastTopTap = { t: 0, x: 0, y: 0 }, downTop = { ok: false, x: 0, y: 0, moved: false }, lastScrollAt = 0;
    var goTop = function () {
      var now = Date.now();
      if (now - lastScrollAt < 350) { return; }
      lastScrollAt = now;
      var wb = $('wBody');
      if (!wb) { return; }
      try { wb.scrollTo({ top: 0, behavior: 'smooth' }); }
      catch (e0) { wb.scrollTop = 0; }
    };
    bar.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button')) { downTop.ok = false; return; }
      downTop = { ok: e.pointerType !== 'mouse', x: e.clientX, y: e.clientY, moved: false };
    });
    bar.addEventListener('pointermove', function (e) {
      if (downTop.ok && (Math.abs(e.clientX - downTop.x) > 10 || Math.abs(e.clientY - downTop.y) > 10)) { downTop.moved = true; }
    });
    bar.addEventListener('pointerup', function (e) {
      if (!downTop.ok || downTop.moved || e.target.closest('button')) { downTop.ok = false; return; }
      downTop.ok = false;
      var now = Date.now();
      if (now - lastTopTap.t < 380 && Math.abs(e.clientX - lastTopTap.x) < 28 && Math.abs(e.clientY - lastTopTap.y) < 28) {
        lastTopTap = { t: 0, x: 0, y: 0 };
        setTimeout(goTop, 0);
        return;
      }
      lastTopTap = { t: now, x: e.clientX, y: e.clientY };
    });
    bar.addEventListener('pointercancel', function () { downTop.ok = false; });
    bar.addEventListener('dblclick', function (e) {
      if (e.target.closest('button')) { return; }
      e.preventDefault();
      try { var sel = window.getSelection(); if (sel) { sel.removeAllRanges(); } } catch (err) { }
      goTop();
    });
  })();

  /* ── 搜索 ── */
  function jumpToEntry(bid, eid) {
    var targetEntry = null;
    if (eid) {
      for (var i = 0; i < S.entries.length; i++) {
        if (S.entries[i].id === eid && !S.entries[i].deletedAt) { targetEntry = S.entries[i]; break; }
      }
    }
    var filterReset = false;
    if (S.opts.filter && S.opts.filter !== 'all' && targetEntry && targetEntry.pid !== S.opts.filter) {
      S.opts.filter = 'all';
      filterReset = true;
    }
    S.last = { view: 'read', bid: bid };
    save();
    renderWhisper();
    show('whisper');
    if (eid) {
      var row = $('wBody').querySelector('[data-eid="' + eid + '"]');
      if (row) {
        row.scrollIntoView({ block: 'center' });
        try { $('whRoot').scrollLeft = 0; $('whRoot').scrollTop = 0; } catch (e2) { }
        row.classList.add('hl');
        setTimeout(function () { row.classList.remove('hl'); }, 1400);
      }
    }
    return filterReset;
  }
  var search = { scope: 'book', q: '' };
  function openSearch(defaultScope) {
    if (defaultScope === 'all' || defaultScope === 'book') { search.scope = defaultScope; }
    search.q = ''; $('srInput').value = '';
    var scLabel = search.scope === 'book' ? '当前本' : '全部本';
    $('srSub').textContent = scLabel;
    if ($('srScope')) { $('srScope').textContent = scLabel; }
    renderSearch(); show('search');
    setTimeout(function () { $('srInput').focus(); }, 60);
  }
  function allEntriesFor(scope) {
    if (scope === 'book') {
      var curB = bookById(S.last.bid);
      var b = (curB && isBookVisible(curB)) ? curB : visibleBooks()[0];
      if (!b) { return []; }
      return entriesOf(b.id).map(function (e) { return { e: e, b: b }; });
    }
    var out = [];
    visibleBooks().forEach(function (b) { entriesOf(b.id).forEach(function (e) { out.push({ e: e, b: b }); }); });
    return out;
  }
  function renderSearch() {
    var q = search.q.trim().toLowerCase();
    var body = $('srBody');
    if (!q) { body.innerHTML = '<p style="font-size:11.5px;color:var(--w-mid)">输入关键词搜索</p>'; return; }
    var rows = allEntriesFor(search.scope).filter(function (x) {
      var rawS = String(x.e.x || '');
      var cleanS = previewText(rawS);
      return (x.b.name + ' ' + rawS + ' ' + cleanS).toLowerCase().indexOf(q) >= 0;
    });
    if (!rows.length) { body.innerHTML = '<p style="font-size:11.5px;color:var(--w-mid)">没找到「' + esc(search.q) + '」。</p>'; return; }
    var h = '', lastB = '';
    rows.slice(0, 60).forEach(function (x) {
      if (x.b.id !== lastB) { lastB = x.b.id; h += '<div class="bg">' + esc(x.b.name) + '</div>'; }
      var text = previewText(x.e.x);
      var hl, start = 0;
      if (isBlurBook(x.b)) {
        hl = '<span class="wh-blur-hint">内容已特殊隐藏</span>';
      } else {
        var idx = text.toLowerCase().indexOf(q);
        start = idx >= 0 ? Math.max(0, idx - 16) : 0;
        var pre = text.slice(start, start + 70);
        if (idx < 0) {
          hl = esc(pre);
        } else {
          var rel = idx - start;
          hl = esc(pre.slice(0, rel)) + '<mark>' + esc(pre.slice(rel, rel + q.length)) + '</mark>' + esc(pre.slice(rel + q.length));
        }
      }
      h += '<button class="r" data-sr="' + x.e.id + '" data-sb="' + x.b.id + '">' + (start ? '…' : '') + hl
        + '<div class="meta">' + x.e.at.slice(0, 10) + ' · ' + fmtClockHM(x.e.at) + ' · ' + esc(personaById(x.e.pid).n) + '</div></button>';
    });
    body.innerHTML = h;
    Array.prototype.forEach.call(body.querySelectorAll('[data-sr]'), function (b) {
      b.onclick = function () {
        var bid = b.getAttribute('data-sb'), eid = b.getAttribute('data-sr');
        if (jumpToEntry(bid, eid)) { toast('已清除 Persona 筛选以定位该条'); }
      };
    });
  }
  $('srBack').addEventListener('click', function () { show(S.last.view === 'read' ? 'whisper' : 'shelf'); });
  $('srInput').addEventListener('input', function () { search.q = $('srInput').value; renderSearch(); });
  $('srClear').addEventListener('click', function () { $('srInput').value = ''; search.q = ''; renderSearch(); });
  $('srScope').addEventListener('click', function () {
    search.scope = search.scope === 'book' ? 'all' : 'book';
    $('srSub').textContent = search.scope === 'book' ? '当前本' : '全部本';
    $('srScope').textContent = search.scope === 'book' ? '当前本' : '全部本';
    renderSearch();
  });

  /* ── 回顾：片刻 + 随机漫步 ── */
  function globalHeatSize() {
    try {
      var ap = (window.AR && AR.Store && AR.Store.get) ? ((AR.Store.get().settings || {}).appearance || null) : null;
      if (ap && ap.heatSize) { return ap.heatSize === 'lg' ? 'lg' : 'sm'; }
    } catch (e0) { }
    try {
      var st = JSON.parse(localStorage.getItem('abbeyroad.state.v1') || '{}');
      return (st.settings && st.settings.appearance && st.settings.appearance.heatSize) === 'lg' ? 'lg' : 'sm';
    } catch (e) { return 'sm'; }
  }
  function heatCard(mine) {
    var byDay = {};
    mine.forEach(function (x) { var k = x.e.at.slice(0, 10); byDay[k] = (byDay[k] || 0) + 1; });
    var accent = S.theme.accent.a2;
    var today = new Date();
    var heatSize = globalHeatSize();
    var weeks = heatSize === 'lg' ? 39 : 26;
    var end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    var start = new Date(end); start.setDate(start.getDate() - (weeks * 7 - 1));
    while (start.getDay() !== 1) { start.setDate(start.getDate() - 1); }
    var cols = [], cur = new Date(start);
    while (cur <= end) {
      var col = [];
      for (var d = 0; d < 7; d++) {
        var k = cur.getFullYear() + '-' + p2(cur.getMonth() + 1) + '-' + p2(cur.getDate());
        col.push({ k: k, n: byDay[k] || 0, future: cur > end, today: k === (today.getFullYear() + '-' + p2(today.getMonth() + 1) + '-' + p2(today.getDate())) });
        cur.setDate(cur.getDate() + 1);
      }
      cols.push(col);
    }
    var h = '<div class="card"><div class="k">最近 ' + weeks + ' 周</div><div class="heat"><div class="grid">';
    cols.forEach(function (col) {
      h += '<div class="col">';
      col.forEach(function (c) {
        if (c.future) {
          h += '<span class="c" style="visibility:hidden"></span>';
          return;
        }
        var lv = c.n === 0 ? 0 : (c.n <= 1 ? 1 : (c.n <= 3 ? 2 : (c.n <= 5 ? 3 : 4)));
        var bg = lv === 0 ? 'var(--w-subtle)' : hexToRgba(accent, [0, .22, .42, .66, .95][lv]);
        var tipStr = c.k + (c.today ? ' (今天)' : '') + '|' + (c.n ? ('记录 ' + c.n + ' 篇手记') : '暂无手记');
        h += '<span class="c' + (c.today ? ' today' : '') + '" data-hd="' + c.k + '" data-ctip="' + esc(tipStr) + '" style="background:' + bg + '"></span>';
      });
      h += '</div>';
    });
    h += '</div><div class="legend">少 <span class="c" style="width:9px;height:9px"></span><span class="c" style="width:9px;height:9px;background:' + hexToRgba(accent, .42) + '"></span><span class="c" style="width:9px;height:9px;background:' + hexToRgba(accent, .95) + '"></span> 多</div></div></div>';
    return h;
  }
  function openRecall() { renderRecall(); show('recall'); }
  function renderRecall() {
    var today = new Date();
    var md = '-' + p2(today.getMonth() + 1) + '-' + p2(today.getDate());
    var mine = [];
    visibleBooks().forEach(function (b) { entriesOf(b.id).forEach(function (e) { mine.push({ e: e, b: b }); }); });
    var same = mine.filter(function (x) { return x.e.at.slice(4, 10) === md && Number(x.e.at.slice(0, 4)) < today.getFullYear(); });
    same.sort(function (a, b) {
      var ka = normAtSortKey(a.e.at), kb = normAtSortKey(b.e.at);
      return ka === kb ? 0 : (ka < kb ? 1 : -1);
    });
    var h = '';
    h += heatCard(mine);
    /* 统计：条数 / 写了多少天 / 当前连续 / 最常写时段 + Persona 分布 */
    var daysSet = {}, hours = {}, pCount = {}, total = 0;
    mine.forEach(function (x) {
      total++;
      daysSet[x.e.at.slice(0, 10)] = 1;
      var hh = Number(x.e.at.slice(11, 13));
      if (!isNaN(hh)) { hours[hh] = (hours[hh] || 0) + 1; }
      pCount[x.e.pid] = (pCount[x.e.pid] || 0) + 1;
    });
    var dayList = Object.keys(daysSet).sort();
    var streak = 0, cursor = new Date();
    for (var si = 0; si < 400; si++) {
      var k2 = cursor.getFullYear() + '-' + p2(cursor.getMonth() + 1) + '-' + p2(cursor.getDate());
      if (daysSet[k2]) { streak++; cursor.setDate(cursor.getDate() - 1); }
      else if (si === 0) { cursor.setDate(cursor.getDate() - 1); }
      else { break; }
    }
    var peakH = '', peakN = 0;
    Object.keys(hours).forEach(function (k3) { if (hours[k3] > peakN) { peakN = hours[k3]; peakH = k3; } });
    h += '<div class="stats4">'
      + '<div class="s"><div class="k">总条数</div><div class="v">' + total + '<i>条</i></div></div>'
      + '<div class="s"><div class="k">写了多少天</div><div class="v">' + dayList.length + '<i>天</i></div></div>'
      + '<div class="s"><div class="k">当前连续</div><div class="v">' + streak + '<i>天</i></div></div>'
      + '<div class="s"><div class="k">最常写</div><div class="v">' + (peakH === '' ? '—' : (peakH + ':00')) + '</div></div>'
      + '</div>';
    var ps = S.personas.map(function (p) { return { p: p, n: pCount[p.id] || 0 }; }).sort(function (a, b) { return b.n - a.n; });
    var mxP = 1;
    ps.forEach(function (x) { if (x.n > mxP) { mxP = x.n; } });
    if (ps.length) {
      h += '<div class="card"><div class="k">Persona 分布</div><div class="pdist">';
      ps.forEach(function (x) {
        h += '<div class="p"><span class="n">' + esc(x.p.n) + '</span><span class="t"><i style="width:' + Math.round(x.n / mxP * 100) + '%;background:' + x.p.c + '"></i></span><span class="c">' + x.n + '</span></div>';
      });
      h += '</div></div>';
    }
    h += '<div class="card"><div class="k">片刻 · ' + (today.getMonth() + 1) + ' 月 ' + today.getDate() + ' 日</div>';
    if (!same.length) {
      h += '<div class="x" style="color:var(--w-mid)">暂无</div>';
    } else {
      var s0 = same[0];
      h += '<div class="d">' + esc(s0.b.name) + ' · ' + s0.e.at.slice(0, 7) + '</div>';
      h += '<div class="x">' + (isBlurBook(s0.b) ? '<span class="wh-blur-hint">内容已特殊隐藏</span>' : esc(previewText(s0.e.x))) + '</div>';
      h += '<div class="s"><span class="dot" style="background:' + personaById(s0.e.pid).c + '"></span>' + esc(personaById(s0.e.pid).n) + ' · ' + fmtClockHM(s0.e.at) + '</div>';
      h += '<button class="btnline" id="rcOpen" style="margin-top:10px">打开那天</button>';
    }
    h += '</div>';
    if (same.length > 1) {
      h += '<div class="card"><div class="k">更早的同一天</div>';
      same.slice(1, 6).forEach(function (x) {
        h += '<div class="x" style="border-top:1px solid var(--w-subtle);padding-top:8px;margin-top:8px">'
          + '<div style="font-size:10.5px;color:var(--w-mid)">' + x.e.at.slice(0, 10) + ' · ' + esc(x.b.name) + '</div>'
          + (isBlurBook(x.b) ? '<span class="wh-blur-hint">内容已特殊隐藏</span>' : esc(previewText(x.e.x))) + '</div>';
      });
      h += '</div>';
    }
    h += '<div class="card"><div class="k">随机漫步</div>'
      + '<div style="color:var(--w-mid);font-size:12px;margin-top:6px">' + (mine.length ? '从全部日记里随机翻到一条' : '暂无') + '</div>'
      + '<button class="btnline" id="rcRandom" style="margin-top:10px">抽一条</button></div>';
    h += '<div class="card"><div class="k">最近写的</div>';
    mine.sort(function (a, b) {
      var ka = normAtSortKey(a.e.at), kb = normAtSortKey(b.e.at);
      return ka === kb ? 0 : (ka < kb ? 1 : -1);
    }).slice(0, 4).forEach(function (x) {
      h += '<div class="x" style="border-top:1px solid var(--w-subtle);padding-top:8px;margin-top:8px">'
        + '<div style="font-size:10.5px;color:var(--w-mid)">' + x.e.at.slice(0, 10) + ' · ' + esc(x.b.name) + '</div>'
        + (isBlurBook(x.b) ? '<span class="wh-blur-hint">内容已特殊隐藏</span>' : esc(previewText(x.e.x))) + '</div>';
    });
    h += '</div>';
    $('rcBody').innerHTML = h;
    if (window.AR && AR.UI && AR.UI.bindChartScrub) { AR.UI.bindChartScrub($('rcBody')); }
    if ($('rcOpen')) {
      $('rcOpen').onclick = function () {
        var s1 = same[0];
        if (jumpToEntry(s1.b.id, s1.e.id)) { toast('已清除 Persona 筛选以定位该条'); }
      };
    }
    $('rcRandom').onclick = function () {
      if (!mine.length) { toast('还没有日记'); return; }
      var pick = mine[Math.floor(Math.random() * mine.length)];
      jumpToEntry(pick.b.id, pick.e.id);
      toast('随机漫步：' + pick.e.at.slice(0, 10));
    };
  }
  $('rcBack').addEventListener('click', function () { show(S.last.view === 'read' ? 'whisper' : 'shelf'); });
  $('rcBody').addEventListener('click', function (e) {
    var c = e.target.closest('[data-hd]');
    if (!c) { return; }
    var day = c.getAttribute('data-hd');
    if (!day) { return; }
    var hit = null;
    visibleBooks().forEach(function (b) { entriesOf(b.id).forEach(function (en) { if (!hit && en.at.slice(0, 10) === day) { hit = { b: b, e: en }; } }); });
    if (!hit) { return; }
    if (jumpToEntry(hit.b.id, hit.e.id)) { toast('已清除 Persona 筛选以定位该条'); }
  });

  /* ── 回收站 ── */
  var trashReturnTo = '';
  function openTrash(returnTo) {
    trashReturnTo = returnTo || (currentScreen() === 'whisper' ? 'whisper' : 'shelf');
    renderTrash();
    show('trash');
  }
  function renderTrash() {
    var es = deletedEntries(), bs = deletedBooks();
    $('trSub').textContent = (es.length + bs.length) + ' 项';
    var h = '';
    h += '<div class="sec">日记条目 · ' + es.length + '</div>';
    if (!es.length) { h += '<div class="empty">没有待清理的条目</div>'; }
    es.forEach(function (e) {
      var b = null;
      for (var i = 0; i < S.books.length; i++) { if (S.books[i].id === e.bid) { b = S.books[i]; } }
      h += '<div class="trow"><div class="m"><div class="l">' + e.at.slice(0, 10) + ' · ' + esc(personaById(e.pid).n) + (b ? ' · ' + esc(b.name) : '') + '</div>'
        + '<div class="x">' + esc(previewText(e.x)) + '</div></div><div class="acts">'
        + '<button data-re="' + e.id + '">恢复</button><button class="del" data-de="' + e.id + '">彻底删除</button></div></div>';
    });
    h += '<div class="sec">日记本 · ' + bs.length + '</div>';
    if (!bs.length) { h += '<div class="empty">没有待清理的日记本</div>'; }
    bs.forEach(function (b) {
      h += '<div class="trow"><div class="m"><div class="l">' + entriesOf(b.id).length + ' 条 · 已删除</div>'
        + '<div class="x">' + esc(b.name) + '</div></div><div class="acts">'
        + '<button data-rb="' + b.id + '">恢复</button><button class="del" data-db="' + b.id + '">彻底删除</button></div></div>';
    });
    $('trBody').innerHTML = h;
    Array.prototype.forEach.call($('trBody').querySelectorAll('[data-re]'), function (btn) {
      btn.onclick = function () { var id = btn.getAttribute('data-re'); S.entries.forEach(function (e) { if (e.id === id) { e.deletedAt = null; stampNow(e); } }); save(); renderTrash(); toast('已恢复'); };
    });
    Array.prototype.forEach.call($('trBody').querySelectorAll('[data-de]'), function (btn) {
      btn.onclick = function () { var id = btn.getAttribute('data-de'); addTombstone('entries', id); S.entries = S.entries.filter(function (e) { return e.id !== id; }); save(); renderTrash(); toast('已彻底删除'); };
    });
    Array.prototype.forEach.call($('trBody').querySelectorAll('[data-rb]'), function (btn) {
      btn.onclick = function () { var id = btn.getAttribute('data-rb'); S.books.forEach(function (b) { if (b.id === id) { b.deletedAt = null; stampNow(b); } }); save(); renderTrash(); toast('已恢复'); };
    });
    Array.prototype.forEach.call($('trBody').querySelectorAll('[data-db]'), function (btn) {
      btn.onclick = function () {
        var id = btn.getAttribute('data-db');
        addTombstone('books', id);
        S.entries.forEach(function (e) { if (e.bid === id) { addTombstone('entries', e.id); } });
        S.books = S.books.filter(function (b) { return b.id !== id; });
        S.entries = S.entries.filter(function (e) { return e.bid !== id; });
        save(); renderTrash(); toast('已彻底删除');
      };
    });
  }
  $('trBack').addEventListener('click', function () {
    var ret = trashReturnTo;
    trashReturnTo = '';
    if (ret === 'close') { closeRoot(); return; }
    if (ret === 'whisper') {
      var curB = bookById(S.last.bid);
      if (curB && isBookVisible(curB)) { renderWhisper(); show('whisper'); return; }
    }
    renderShelf();
    show('shelf');
  });
  $('trClear').addEventListener('click', function () {
    if (!deletedEntries().length && !deletedBooks().length) { toast('回收站是空的'); return; }
    openSheet('<h3>清空回收站？</h3><div class="btns"><button id="tcc">取消</button><button class="primary" id="tco" style="background:var(--w-danger)">清空</button></div>', function () {
      $('tcc').onclick = closeSheet;
      $('tco').onclick = function () {
        var deadB = {};
        S.books.forEach(function (b) { if (b.deletedAt) { deadB[b.id] = 1; addTombstone('books', b.id); } });
        S.entries.forEach(function (e) { if (e.deletedAt || deadB[e.bid]) { addTombstone('entries', e.id); } });
        S.books = S.books.filter(function (b) { return !b.deletedAt; });
        S.entries = S.entries.filter(function (e) { return !e.deletedAt && !deadB[e.bid]; });
        save(); closeSheet(); renderTrash(); toast('回收站已清空');
      };
    });
  });

  /* ── 下拉即写（在顶部的下拉） ── */
  (function () {
    var body = $('wBody'), hint = $('pullHint');
    var st = { on: false, x0: 0, y0: 0, dy: 0, active: false, topLockUntil: 0, topPx: 56, inner: null, raf: 0, resetTimer: 0, lastReady: null };
    var wWheelDy = 0, wWheelT = null, wWheelCool = 0;
    function setPull(dy) {
      if (!st.active) {
        var tb = document.querySelector('#s-whisper .topbar');
        st.topPx = body.offsetTop || (tb ? Math.round(tb.getBoundingClientRect().height) : 56);
        st.inner = body.querySelector('.inner') || body;
        hint.style.top = st.topPx + 'px';
        hint.classList.add('on');
        body.classList.add('pulling');
        st.lastReady = null;
      }
      if (st.resetTimer) { clearTimeout(st.resetTimer); st.resetTimer = 0; }
      st.dy = dy;
      if (st.raf) { return; }
      st.raf = requestAnimationFrame(function () {
        st.raf = 0;
        var k = Math.min(84, Math.max(0, st.dy - 16) * 0.42);
        var tgt = st.inner || body;
        tgt.style.transform = 'translate3d(0,' + k.toFixed(1) + 'px,0)';
        var ready = st.dy > 116;
        if (ready !== st.lastReady) {
          st.lastReady = ready;
          hint.textContent = ready ? '松手写一条' : '下拉写一条';
        }
      });
    }
    function resetPull() {
      if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
      var inner = st.inner || body.querySelector('.inner') || body;
      body.classList.remove('pulling');
      inner.style.transition = 'transform .18s ease-out';
      inner.style.transform = '';
      if (st.resetTimer) { clearTimeout(st.resetTimer); }
      st.resetTimer = setTimeout(function () {
        st.resetTimer = 0;
        if (!st.active) { inner.style.transition = ''; }
      }, 200);
      hint.classList.remove('on');
      st.dy = 0; st.active = false; st.inner = null; st.lastReady = null;
    }
    function canPull() { return body.scrollTop <= 0; }
    body.addEventListener('scroll', function () {
      if (body.scrollTop > 2) {
        st.topLockUntil = Date.now() + 450;
        if (wWheelDy > 0) { clearTimeout(wWheelT); wWheelT = null; wWheelDy = 0; }
        if (st.active) { resetPull(); }
      }
    }, { passive: true });
    body.addEventListener('touchstart', function (e) {
      if (!canPull() || tocState.open) { return; }
      st.on = true; st.x0 = e.touches[0].clientX; st.y0 = e.touches[0].clientY; st.dy = 0;
    }, { passive: true });
    body.addEventListener('touchmove', function (e) {
      if (!st.on) { return; }
      var dy = e.touches[0].clientY - st.y0;
      var dx = e.touches[0].clientX - st.x0;
      if (dy <= 0 || !canPull()) { if (st.active) { resetPull(); } st.on = false; return; }
      if (!st.active) {
        /* 必须是明确且足够的纵向下拉，横向滑动（调目录）与轻碰不触发 */
        if (dy < 24 || Math.abs(dy) < Math.abs(dx) * 1.4) { if (Math.abs(dx) > 24) { st.on = false; } return; }
        st.active = true;
      }
      if (e.cancelable) { e.preventDefault(); }
      setPull(dy);
    }, { passive: false });
    body.addEventListener('touchend', function () {
      if (!st.on) { return; }
      st.on = false;
      if (st.dy > 116) { resetPull(); openComposer(); } else { resetPull(); }
    });
    /* 桌面/鼠标也能试出来 */
    body.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch') { return; }
      if (!canPull() || tocState.open) { return; }
      st.on = true; st.x0 = e.clientX; st.y0 = e.clientY; st.dy = 0;
    });
    body.addEventListener('pointermove', function (e) {
      if (!st.on || e.pointerType === 'touch') { return; }
      var dy = e.clientY - st.y0;
      var dx = e.clientX - st.x0;
      if (!st.active) {
        if (dy < 24 || Math.abs(dy) < Math.abs(dx) * 1.4) { if (Math.abs(dx) > 24) { st.on = false; } return; }
        st.active = true;
      }
      setPull(dy);
    });
    body.addEventListener('pointerup', function (e) {
      if (!st.on || e.pointerType === 'touch') { return; }
      st.on = false;
      if (st.dy > 116) { resetPull(); openComposer(); } else if (st.active) { resetPull(); }
    });
    /* 触控板双指在顶部用力继续下拉（wheel deltaY < 0）→ 下拉写一条（带顶防误触锁与阻尼阈值） */
    body.addEventListener('wheel', function (e) {
      if (e.ctrlKey || !canPull() || tocState.open || lbState.open || (mask && mask.classList.contains('on'))) { return; }
      var now = Date.now();
      if (now < st.topLockUntil || now < wWheelCool) { return; }
      if (e.deltaY < -2 && Math.abs(e.deltaY) > Math.abs(e.deltaX) * 1.5) {
        wWheelDy = Math.min(180, wWheelDy + Math.min(32, -e.deltaY * 0.28));
        if (wWheelDy >= 28) {
          if (e.cancelable) { e.preventDefault(); }
          st.active = true;
          setPull(wWheelDy);
        }
        clearTimeout(wWheelT);
        wWheelT = setTimeout(function () {
          wWheelT = null;
          var trig = wWheelDy > 116;
          wWheelDy = 0;
          if (st.active) { resetPull(); }
          if (trig) { wWheelCool = Date.now() + 900; openComposer(); }
        }, 180);
      } else if (wWheelDy > 0 && e.deltaY > 2) {
        clearTimeout(wWheelT); wWheelT = null; wWheelDy = 0;
        if (st.active) { resetPull(); }
      }
    }, { passive: false });
  })();

  /* ── 书架主页下拉刷新（触摸 / 鼠标 / 触控板顶部用力过滚） ── */
  var shPullSuppressClick = false;
  (function () {
    var shBody = $('shBody'), shHint = $('shPullHint'), shList = $('shelfList');
    if (!shBody || !shHint || !shList) { return; }
    var st = { on: false, x0: 0, y0: 0, dy: 0, active: false, busy: false, topLockUntil: 0 };
    var wDy = 0, wT = null, wCool = 0;
    function canShPull() {
      return !st.busy && shBody.scrollTop <= 0 && currentScreen() === 'shelf' && !(mask && mask.classList.contains('on'));
    }
    function setShPull(dy) {
      if (!st.active) {
        var tb = document.querySelector('#s-shelf .topbar');
        if (tb) { shHint.style.top = Math.round(tb.getBoundingClientRect().height) + 'px'; }
        shBody.classList.add('pulling');
        shHint.classList.add('on');
        st.lastReady = null;
      }
      if (st.resetTimer) { clearTimeout(st.resetTimer); st.resetTimer = 0; }
      st.dy = dy;
      if (st.raf) { return; }
      st.raf = requestAnimationFrame(function () {
        st.raf = 0;
        var k = Math.min(84, Math.max(0, st.dy - 16) * 0.42);
        shList.style.transform = 'translate3d(0,' + k.toFixed(1) + 'px,0)';
        var ready = st.dy > 116;
        if (ready !== st.lastReady) {
          st.lastReady = ready;
          shHint.textContent = ready ? '松手立即同步' : '下拉同步日记';
        }
      });
    }
    function resetShPull(keepBusy) {
      if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
      shBody.classList.remove('pulling');
      shList.style.transition = 'transform .18s ease-out';
      shList.style.transform = keepBusy ? 'translate3d(0,36px,0)' : '';
      if (st.resetTimer) { clearTimeout(st.resetTimer); }
      st.resetTimer = setTimeout(function () {
        st.resetTimer = 0;
        if (!st.active && !st.busy) { shList.style.transition = ''; }
      }, 200);
      if (!keepBusy) { shHint.classList.remove('on'); }
      st.dy = 0; st.active = false; st.lastReady = null;
    }
    function triggerRefresh() {
      if (st.busy) { return; }
      st.busy = true;
      var tb = document.querySelector('#s-shelf .topbar');
      if (tb) { shHint.style.top = Math.round(tb.getBoundingClientRect().height) + 'px'; }
      shHint.classList.add('on');
      shHint.textContent = '正在同步…';
      resetShPull(true);
      var job = syncReady() ? syncBlob(true) : Promise.resolve({ localOnly: true });
      Promise.resolve(job).then(function (res) {
        st.busy = false;
        resetShPull(false);
        renderShelf();
        if (res && res.localOnly) { toast('已刷新书架'); return; }
        var m = res && res.media;
        if (m && (m.failedUp > 0 || m.failedDown > 0 || m.error)) {
          toast('日记已同步，部分配图异常');
        } else {
          toast('已同步最新日记');
        }
      }, function (err) {
        st.busy = false;
        resetShPull(false);
        renderShelf();
        toast((err && err.message) ? ('同步失败：' + err.message) : '同步失败');
      });
    }
    shBody.addEventListener('scroll', function () {
      if (shBody.scrollTop > 2) {
        st.topLockUntil = Date.now() + 450;
        if (wDy > 0) { clearTimeout(wT); wT = null; wDy = 0; }
        if (st.active) { resetShPull(); }
      }
    }, { passive: true });
    shBody.addEventListener('touchstart', function (e) {
      if (!canShPull()) { return; }
      st.on = true; st.x0 = e.touches[0].clientX; st.y0 = e.touches[0].clientY; st.dy = 0;
    }, { passive: true });
    shBody.addEventListener('touchmove', function (e) {
      if (!st.on) { return; }
      var dy = e.touches[0].clientY - st.y0, dx = e.touches[0].clientX - st.x0;
      if (dy <= 0 || !canShPull()) { if (st.active) { resetShPull(); } st.on = false; return; }
      if (!st.active) {
        if (dy < 24 || Math.abs(dy) < Math.abs(dx) * 1.4) { if (Math.abs(dx) > 24) { st.on = false; } return; }
        st.active = true;
      }
      if (e.cancelable) { e.preventDefault(); }
      setShPull(dy);
    }, { passive: false });
    shBody.addEventListener('touchend', function () {
      if (!st.on) { return; }
      st.on = false;
      if (st.active) {
        shPullSuppressClick = true;
        setTimeout(function () { shPullSuppressClick = false; }, 120);
      }
      if (st.dy > 116) { triggerRefresh(); } else if (st.active) { resetShPull(); }
    });
    shBody.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch' || (e.button != null && e.button !== 0)) { return; }
      if (!canShPull()) { return; }
      st.on = true; st.x0 = e.clientX; st.y0 = e.clientY; st.dy = 0;
    });
    shBody.addEventListener('pointermove', function (e) {
      if (!st.on || e.pointerType === 'touch') { return; }
      var dy = e.clientY - st.y0, dx = e.clientX - st.x0;
      if (!st.active) {
        if (dy < 24 || Math.abs(dy) < Math.abs(dx) * 1.4) { if (Math.abs(dx) > 24) { st.on = false; } return; }
        st.active = true;
      }
      setShPull(dy);
    });
    shBody.addEventListener('pointerup', function (e) {
      if (!st.on || e.pointerType === 'touch') { return; }
      st.on = false;
      if (st.active) {
        shPullSuppressClick = true;
        setTimeout(function () { shPullSuppressClick = false; }, 120);
      }
      if (st.dy > 116) { triggerRefresh(); } else if (st.active) { resetShPull(); }
    });
    shBody.addEventListener('wheel', function (e) {
      if (e.ctrlKey || !canShPull()) { return; }
      var now = Date.now();
      if (now < st.topLockUntil || now < wCool) { return; }
      if (e.deltaY < -2 && Math.abs(e.deltaY) > Math.abs(e.deltaX) * 1.5) {
        wDy = Math.min(180, wDy + Math.min(32, -e.deltaY * 0.28));
        if (wDy >= 28) {
          if (e.cancelable) { e.preventDefault(); }
          st.active = true;
          setShPull(wDy);
        }
        clearTimeout(wT);
        wT = setTimeout(function () {
          wT = null;
          var trig = wDy > 116;
          wDy = 0;
          if (trig) { wCool = Date.now() + 900; triggerRefresh(); }
          else if (st.active) { resetShPull(); }
        }, 180);
      } else if (wDy > 0 && e.deltaY > 2) {
        clearTimeout(wT); wT = null; wDy = 0;
        if (st.active) { resetShPull(); }
      }
    }, { passive: false });
  })();

  /* ── 桌面端日记阅读页触控板双指横滑呼出/收起目录（带防误触阻尼，不触发返回） ── */
  (function () {
    var root = $('whRoot');
    if (!root) { return; }
    var accX = 0, idleT = null, coolUntil = 0, vLockUntil = 0;
    function whHasHScroll(el) {
      while (el && el !== root) {
        if (el.scrollWidth > el.clientWidth + 2) {
          var st = window.getComputedStyle ? getComputedStyle(el) : null;
          if (st && (st.overflowX === 'auto' || st.overflowX === 'scroll')) { return true; }
        }
        el = el.parentElement;
      }
      return false;
    }
    root.addEventListener('wheel', function (e) {
      if (e.ctrlKey || lbState.open || currentScreen() !== 'whisper' || (mask && mask.classList.contains('on')) || Date.now() < coolUntil) { return; }
      if (Math.abs(e.deltaY) > 4 && Math.abs(e.deltaY) >= Math.abs(e.deltaX) * 0.65) {
        vLockUntil = Date.now() + 260;
        accX = 0;
        return;
      }
      if (Date.now() < vLockUntil || Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 2.0 || Math.abs(e.deltaX) < 2) { return; }
      if (whHasHScroll(e.target)) { return; }
      accX += Math.max(-36, Math.min(36, e.deltaX));
      clearTimeout(idleT);
      idleT = setTimeout(function () { accX = 0; }, 180);
      if (!tocState.open) {
        if (accX > 110) {
          accX = 0; coolUntil = Date.now() + 600;
          if (e.cancelable) { e.preventDefault(); }
          openToc('right');
          return;
        }
        if (accX < -110) {
          accX = 0; coolUntil = Date.now() + 600;
          if (e.cancelable) { e.preventDefault(); }
          openToc('left');
          return;
        }
      } else if ((tocState.dir === 'right' && accX < -110) || (tocState.dir === 'left' && accX > 110)) {
        accX = 0; coolUntil = Date.now() + 600;
        if (e.cancelable) { e.preventDefault(); }
        closeToc();
      }
    }, { passive: false });
  })();

  /* ── 热力图尺寸同步（跟随主应用外观设置） ── */
  function applyAppHeat() {
    if (!S) { return; }
    var st = $('whRoot');
    if (st) { st.setAttribute('data-heat', globalHeatSize()); }
  }

  /* ── 事件 ── */
  $('shBack').addEventListener('click', function () { closeRoot(); });
  $('wBack').addEventListener('click', function () { exitMultiSelect(); S.last.view = 'shelf'; save(); renderShelf(); show('shelf'); });
  /* 长按 / 右键书架顶部「Whisper」标题：验证 PIN/生物识别显现私密日记本；已显现则再次隐藏 */
  (function () {
    var titleEl = $('shTitle');
    if (!titleEl) { return; }
    var st = { t: null, x: 0, y: 0 };
    function cancel() { if (st.t) { clearTimeout(st.t); st.t = null; } }
    titleEl.addEventListener('pointerdown', function (e) {
      if (e.button != null && e.button !== 0) { return; }
      cancel(); st.x = e.clientX; st.y = e.clientY;
      st.t = setTimeout(function () {
        st.t = null;
        if (session.secretUnlocked) { hideSecretMode(); }
        else { openSecretUnlock(); }
      }, 520);
    });
    titleEl.addEventListener('pointermove', function (e) {
      if (st.t && (Math.abs(e.clientX - st.x) > 10 || Math.abs(e.clientY - st.y) > 10)) { cancel(); }
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { titleEl.addEventListener(ev, cancel); });
    titleEl.addEventListener('contextmenu', function (e) {
      e.preventDefault(); cancel();
      if (session.secretUnlocked) { hideSecretMode(); }
      else { openSecretUnlock(); }
    });
  })();
  var shelfHold = { t: null, x: 0, y: 0, bid: '', el: null };
  function clearShelfHold() {
    if (shelfHold.t) { clearTimeout(shelfHold.t); shelfHold.t = null; }
    if (shelfHold.el) { shelfHold.el.classList.remove('pressing'); shelfHold.el = null; }
  }
  $('shelfList').addEventListener('pointerdown', function (e) {
    if (e.button != null && e.button !== 0) { return; }
    var b = e.target.closest('.book'); if (!b) { return; }
    clearShelfHold();
    shelfHold.x = e.clientX; shelfHold.y = e.clientY; shelfHold.bid = b.getAttribute('data-bid');
    shelfHold.el = b;
    b.classList.add('pressing');
    shelfHold.t = setTimeout(function () {
      var bid = shelfHold.bid;
      clearShelfHold();
      lastLongPressMenuAt = Date.now();
      bookActionSheet(bookById(bid));
    }, 520);
  });
  $('shelfList').addEventListener('pointermove', function (e) {
    if (shelfHold.t && (Math.abs(e.clientX - shelfHold.x) > 8 || Math.abs(e.clientY - shelfHold.y) > 8)) { clearShelfHold(); }
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (evt) { $('shelfList').addEventListener(evt, clearShelfHold); });
  $('shelfList').addEventListener('contextmenu', function (e) {
    var b = e.target.closest('.book'); if (!b) { return; }
    e.preventDefault();
    clearShelfHold();
    if (sheet.classList.contains('on') && (Date.now() - lastLongPressMenuAt) < 650) { return; }
    bookActionSheet(bookById(b.getAttribute('data-bid')));
  });
  $('wBody').addEventListener('contextmenu', function (e) {
    Array.prototype.forEach.call($('wBody').querySelectorAll('.entry.pressing'), function (el) { el.classList.remove('pressing'); });
    var cmt = e.target.closest('.cmt-item[data-cid]');
    if (cmt) {
      e.preventDefault();
      if (sheet.classList.contains('on') && (Date.now() - lastLongPressMenuAt) < 650) { return; }
      var entC = S.entries.filter(function (x) { return x.id === cmt.getAttribute('data-eid'); })[0];
      var cObj = entC && Array.isArray(entC.comments) ? entC.comments.filter(function (x) { return x.id === cmt.getAttribute('data-cid'); })[0] : null;
      if (entC && cObj) { commentActionSheet(entC, cObj); }
      return;
    }
    var row = e.target.closest('.entry[data-eid]');
    if (row) {
      e.preventDefault();
      if (sheet.classList.contains('on') && (Date.now() - lastLongPressMenuAt) < 650) { return; }
      var ent = S.entries.filter(function (x) { return x.id === row.getAttribute('data-eid'); })[0];
      if (ent) { entryActionSheet(ent); }
    }
  });
  $('shelfList').addEventListener('click', function (e) {
    if (shPullSuppressClick) { shPullSuppressClick = false; return; }
    var b = e.target.closest('.book'); if (!b) { return; }
    var bk = bookById(b.getAttribute('data-bid'));
    if (bk && bk.archived) { bk.archived = false; stampNow(bk); save(); renderShelf(); toast('已还原'); return; }
    S.last = { view: 'read', bid: b.getAttribute('data-bid') }; save(); renderWhisper(); show('whisper'); playEnterFx();
  });
  function bookActionSheet(b) {
    if (!b) { return; }
    var isAsc = b.sortDir === 'asc';
    var curSpine = b.spine || S.theme.accent.a1 || '#8DC6CD';
    var h = '<h3>' + esc(b.name) + '</h3>'
      + '<button class="row" data-ba="rename">重命名<span class="r">›</span></button>'
      + '<button class="row" data-ba="color">书脊颜色<span class="r"><span class="chip" style="background:' + esc(curSpine) + '"></span>' + esc(String(curSpine).toUpperCase()) + ' ›</span></button>'
      + '<button class="row" data-ba="sortDir">阅读顺序<span class="r">' + (isAsc ? '正序（旧→新）' : '倒序（新→旧）') + ' ›</span></button>'
      + '<button class="row" data-ba="secret">隐私模式<span class="r">' + (b.hidden ? '<span class="wh-lock-ic">' + svgIco('lock') + '</span> ' : '') + bookPrivacyLabel(b) + ' ›</span></button>'
      + '<button class="row" data-ba="export">导出这本<span class="r">›</span></button>'
      + '<button class="row" data-ba="archive">' + (b.archived ? '取消归档' : '归档') + '<span class="r">›</span></button>'
      + '<button class="row danger" data-ba="delete">删除这本<span class="r" style="color:var(--w-danger)">›</span></button>';
    openSheet(h, function () {
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-ba]'), function (btn) {
        btn.onclick = function () {
          var k = btn.getAttribute('data-ba');
          if (k === 'rename') {
            openSheet('<h3>重命名</h3><input class="inp" id="rnx" value="' + esc(b.name) + '"><div class="btns"><button id="rc">取消</button><button class="primary" id="ro">保存</button></div>', function () {
              $('rnx').focus(); $('rc').onclick = closeSheet;
              $('ro').onclick = function () { var v = ($('rnx').value || '').trim(); if (!v) { return; } b.name = v; stampNow(b); save(); closeSheet(); renderShelf(); };
            });
          } else if (k === 'color') {
            var nextSpine = curSpine;
            openSheet('<h3>书脊颜色</h3><div class="field" style="margin-top:0">当前 <span id="spCurTxt">' + esc(String(nextSpine).toUpperCase()) + '</span></div>'
              + '<div id="spEditBox">' + spinePickerHTML(nextSpine) + '</div>'
              + '<div class="btns"><button id="spCancel">取消</button><button class="primary" id="spOk">保存</button></div>', function () {
              bindSpinePicker($('spEditBox'), nextSpine, function (hex) {
                nextSpine = hex;
                if ($('spCurTxt')) { $('spCurTxt').textContent = String(hex).toUpperCase(); }
              });
              $('spCancel').onclick = closeSheet;
              $('spOk').onclick = function () {
                b.spine = nextSpine;
                stampNow(b); save(); closeSheet(); renderShelf(); toast('已更新书脊颜色');
              };
            });
          } else if (k === 'sortDir') {
            b.sortDir = b.sortDir === 'asc' ? 'desc' : 'asc';
            stampNow(b); save(); closeSheet(); renderShelf();
            toast('阅读顺序：' + (b.sortDir === 'asc' ? '正序（旧→新）' : '倒序（新→旧）'));
          } else if (k === 'secret') {
            var curPriv = !b.hidden ? 'normal' : (b.blurMode ? 'blur' : 'hidden');
            var ph = '<h3>隐私模式 · ' + esc(b.name) + '</h3>'
              + '<button class="row" data-bp="normal">普通日记本<span class="r">' + (curPriv === 'normal' ? '当前' : '正常显示') + '</span></button>'
              + '<button class="row" data-bp="hidden">私密隐藏<span class="r">' + (curPriv === 'hidden' ? '当前' : '书架隐藏，长按标题解锁') + '</span></button>'
              + '<button class="row" data-bp="blur">特殊隐藏（文字图片模糊）<span class="r">' + (curPriv === 'blur' ? '当前' : '防窥模糊，点按清晰') + '</span></button>';
            openSheet(ph, function () {
              Array.prototype.forEach.call(sheet.querySelectorAll('[data-bp]'), function (pb) {
                pb.onclick = function () {
                  var nextMode = pb.getAttribute('data-bp') || 'normal';
                  var nextHidden = nextMode !== 'normal';
                  var nextBlur = nextMode === 'blur';
                  var applyPriv = function () {
                    b.hidden = nextHidden;
                    b.blurMode = nextBlur;
                    stampNow(b); save(); closeSheet(); renderShelf();
                    if (currentScreen() === 'whisper' && S.last.bid === b.id) { renderWhisper(); }
                    toast(nextBlur ? (session.secretUnlocked ? '已设为特殊隐藏（文字图片模糊）' : '已设为特殊隐藏，长按顶部 Whisper 标题可解锁') : (nextHidden ? (session.secretUnlocked ? '已设为私密隐藏' : '已设为私密，长按顶部 Whisper 标题可解锁') : '已设为普通日记本'));
                  };
                  if (nextHidden && !S.lock.hash) {
                    closeSheet();
                    openSecretUnlock(applyPriv);
                    return;
                  }
                  applyPriv();
                };
              });
            });
          } else if (k === 'export') {
            S.last.bid = b.id; sheetExport();
          } else if (k === 'archive') { b.archived = !b.archived; stampNow(b); save(); closeSheet(); renderShelf(); toast(b.archived ? '已归档' : '已取消归档'); }
          else if (k === 'delete') {
            openSheet('<h3>删除「' + esc(b.name) + '」？</h3><p style="font-size:11.5px;color:var(--w-mid);line-height:1.7">里面的 ' + entriesOf(b.id).length + ' 条日记会一起删掉。</p><div class="btns"><button id="dc">取消</button><button class="primary" id="do" style="background:var(--w-danger)">删除</button></div>', function () {
              $('dc').onclick = closeSheet;
              $('do').onclick = function () {
                var delBid = b.id;
                b.deletedAt = new Date().toISOString(); stampNow(b); save(); closeSheet(); renderShelf();
                if (S.last.bid === b.id) { var vis = visibleBooks(); S.last = { view: 'shelf', bid: (vis[0] || {}).id || '' }; }
                toastAction('已删除日记本', '撤销', function () {
                  var liveB = S.books.filter(function (x) { return x && x.id === delBid; })[0] || b;
                  liveB.deletedAt = null; stampNow(liveB); save(); renderShelf();
                });
              };
            });
          }
        };
      });
    });
  }
  $('shSearch').addEventListener('click', function () { openSearch('all'); });
  $('shNew').addEventListener('click', function () { newBookSheet(); });
  $('shRecall').addEventListener('click', function () { openRecall(); });

  /* sheet */
  var mask = $('mask'), sheet = $('sheet'), sheetExitT = null, sheetOpenedAt = 0;
  var sheetKbTimer = null, sheetFlipRaf = 0, sheetClosing = false, sheetCloseTimer = null;
  var sheetLastRtH = 0, sheetLastTop = null, sheetBeforeClose = null;
  var sheetSwapAnim = null, sheetChildAnims = [], lastLongPressMenuAt = 0;
  function cancelSheetSwap() {
    if (sheetSwapAnim) {
      try { sheetSwapAnim.cancel(); } catch (e0) { }
      sheetSwapAnim = null;
    }
    if (sheetChildAnims && sheetChildAnims.length) {
      for (var ci = 0; ci < sheetChildAnims.length; ci++) {
        try { sheetChildAnims[ci].cancel(); } catch (e1) { }
      }
      sheetChildAnims = [];
    }
    sheet.style.height = '';
    sheet.style.overflowY = '';
    sheet.classList.remove('wh-sheet-swap');
  }
  function whRtHeight() {
    var rt = $('whRoot');
    if (rt && rt.clientHeight) { return rt.clientHeight; }
    if (window.visualViewport && window.visualViewport.height) { return window.visualViewport.height; }
    return window.innerHeight || 0;
  }
  function snapshotSheetGeom() {
    if (!sheet.classList.contains('on')) { sheetLastTop = null; return; }
    sheetLastRtH = whRtHeight();
    sheetLastTop = sheetLastRtH - sheet.offsetHeight;
  }
  function revealSheetFromKbWait() {
    if (sheetKbTimer) { clearTimeout(sheetKbTimer); sheetKbTimer = null; }
    if (!sheet.classList.contains('sheet-kb-wait')) { return; }
    void sheet.offsetHeight;
    sheet.classList.remove('sheet-kb-wait');
    snapshotSheetGeom();
  }
  function onSheetViewportResize() {
    if (!sheet.classList.contains('on') || sheetClosing) { return; }
    var curH = whRtHeight();
    if (!curH) { return; }
    if (sheet.classList.contains('sheet-kb-wait')) {
      if (sheetLastRtH && sheetLastRtH - curH >= 48) {
        revealSheetFromKbWait();
      }
      return;
    }
    var newTop = curH - sheet.offsetHeight;
    var dy = (sheetLastTop != null) ? (sheetLastTop - newTop) : (sheetLastRtH - curH);
    sheetLastRtH = curH;
    sheetLastTop = newTop;
    if (Math.abs(dy) < 24) { return; }
    if (dy > 480) { dy = 480; }
    if (dy < -480) { dy = -480; }
    if (sheetFlipRaf) { cancelAnimationFrame(sheetFlipRaf); sheetFlipRaf = 0; }
    sheet.classList.add('sheet-flip');
    sheet.style.transform = 'translate3d(var(--sh-x, 0px), ' + Math.round(dy) + 'px, 0)';
    void sheet.offsetHeight;
    sheetFlipRaf = requestAnimationFrame(function () {
      sheetFlipRaf = 0;
      sheet.classList.remove('sheet-flip');
      sheet.style.transform = '';
    });
  }
  if (window.addEventListener) { window.addEventListener('resize', onSheetViewportResize); }
  if (window.visualViewport && window.visualViewport.addEventListener) {
    window.visualViewport.addEventListener('resize', onSheetViewportResize);
  }
  function openSheet(html, after, opts) {
    clearTimeout(sheetExitT); sheetExitT = null;
    clearTimeout(sheetCloseTimer); sheetCloseTimer = null;
    if (sheetKbTimer) { clearTimeout(sheetKbTimer); sheetKbTimer = null; }
    if (sheetFlipRaf) { cancelAnimationFrame(sheetFlipRaf); sheetFlipRaf = 0; }
    sheetClosing = false;
    sheetBeforeClose = (opts && typeof opts.beforeClose === 'function') ? opts.beforeClose : null;
    sheet.classList.remove('sheet-flip');
    sheet.style.transform = '';
    sheetOpenedAt = Date.now();
    var wasOn = sheet.classList.contains('on');
    var prevH = wasOn ? sheet.getBoundingClientRect().height : 0;
    cancelSheetSwap();
    var rt = $('whRoot');
    if (rt && rt.hasAttribute('hidden')) {
      rt.removeAttribute('hidden');
      document.body.classList.add('wh-open');
      rt.classList.add('wh-sheet-only');
    }
    var isTouch = ('ontouchstart' in window) || ((navigator.maxTouchPoints || 0) > 0);
    var kbSel = (opts && opts.kbFocus) || '';
    var useKbWait = !!(kbSel && isTouch && !wasOn);
    sheet.innerHTML = html;
    if (window.AR && AR.Pickers && AR.Pickers.enhance) {
      try { AR.Pickers.enhance(sheet); } catch (ePk) { }
    }
    sheetLastRtH = whRtHeight();
    if (useKbWait) {
      sheet.classList.add('sheet-kb-wait');
      sheet.classList.add('on');
      mask.classList.add('on');
      if (after) { after(); }
      var fe = sheet.querySelector(kbSel);
      if (fe && fe.focus) {
        try { fe.focus({ preventScroll: true }); } catch (e0) { try { fe.focus(); } catch (e1) { } }
      }
      sheetKbTimer = setTimeout(revealSheetFromKbWait, 150);
    } else {
      sheet.classList.remove('sheet-kb-wait');
      if (!wasOn) { void sheet.offsetHeight; }
      sheet.classList.add('on');
      mask.classList.add('on');
      if (after) { after(); }
      if (kbSel) {
        var fe2 = sheet.querySelector(kbSel);
        if (fe2 && fe2.focus) {
          try { fe2.focus({ preventScroll: true }); } catch (e2) { try { fe2.focus(); } catch (e3) { } }
        }
      }
      if (wasOn && prevH > 0 && !lbReducedMotion() && sheet.animate) {
        var nextH = sheet.getBoundingClientRect().height;
        if (Math.abs(nextH - prevH) > 1) {
          sheet.style.overflowY = 'hidden';
          var sAnim = sheet.animate(
            [{ height: prevH + 'px' }, { height: nextH + 'px' }],
            { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'none' }
          );
          sheetSwapAnim = sAnim;
          var finishSwap = function () {
            if (sheetSwapAnim !== sAnim) { return; }
            sheetSwapAnim = null;
            sheet.style.height = '';
            sheet.style.overflowY = '';
            snapshotSheetGeom();
          };
          sAnim.onfinish = finishSwap;
          sAnim.oncancel = finishSwap;
        }
        var kids = sheet.children;
        for (var ki = 0; ki < kids.length; ki++) {
          var kn = kids[ki];
          if (!kn || !kn.animate) { continue; }
          var cAnim = kn.animate(
            [
              { opacity: 0, transform: 'translate3d(0,6px,0)' },
              { opacity: 1, transform: 'translate3d(0,0,0)' }
            ],
            { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }
          );
          sheetChildAnims.push(cAnim);
          cAnim.onfinish = (function (aRef) {
            return function () {
              var idx = sheetChildAnims.indexOf(aRef);
              if (idx >= 0) { sheetChildAnims.splice(idx, 1); }
            };
          })(cAnim);
        }
      }
      snapshotSheetGeom();
    }
  }
  function closeSheet() {
    cancelSheetSwap();
    sheetClosing = true;
    sheetBeforeClose = null;
    if (sheetKbTimer) { clearTimeout(sheetKbTimer); sheetKbTimer = null; }
    if (sheetFlipRaf) { cancelAnimationFrame(sheetFlipRaf); sheetFlipRaf = 0; }
    sheet.classList.remove('sheet-kb-wait');
    sheet.classList.remove('sheet-flip');
    sheet.style.transform = '';
    sheetLastTop = null;
    try {
      var ae = document.activeElement;
      if (ae && sheet.contains(ae) && ae.blur) { ae.blur(); }
    } catch (e0) { }
    sheet.classList.remove('on');
    mask.classList.remove('on');
    clearTimeout(sheetCloseTimer);
    sheetCloseTimer = setTimeout(function () {
      sheetCloseTimer = null;
      sheetClosing = false;
    }, 280);
    var rt = $('whRoot');
    if (rt && rt.classList.contains('wh-sheet-only')) {
      clearTimeout(sheetExitT);
      sheetExitT = setTimeout(function () {
        sheetExitT = null;
        if (!sheet.classList.contains('on') && rt.classList.contains('wh-sheet-only')) {
          closeRoot();
        }
      }, 180);
    }
  }
  function hideAllScreens() {
    Object.keys(SC).forEach(function (k) {
      var el = $(SC[k]);
      if (el) { el.hidden = true; el.classList.remove('in'); }
    });
  }
  function openStandaloneAction(fn) {
    var curSc = currentScreen();
    var fromOutside = !curSc || curSc === 'lock';
    requireUnlock(function () {
      if (fromOutside) {
        var rt = $('whRoot');
        hideAllScreens();
        if (rt) {
          rt.removeAttribute('hidden');
          document.body.classList.add('wh-open');
          rt.classList.add('wh-sheet-only');
        }
      }
      fn();
    });
  }
  function requestCloseSheet(reason) {
    if (typeof sheetBeforeClose === 'function') {
      var res = sheetBeforeClose(reason || 'dismiss');
      if (res === false) { return; }
    }
    closeSheet();
  }
  mask.addEventListener('click', function () {
    if (Date.now() - sheetOpenedAt < 380) { return; }
    requestCloseSheet('mask');
  });

  /* 菜单 */
  $('wMenu').addEventListener('click', openMenu);
  function openMenu() {
    var curB = bookById(S.last.bid);
    var b = (curB && isBookVisible(curB)) ? curB : visibleBooks()[0];
    if (!b) {
      openSheet('<h3>Whisper</h3>'
        + '<button class="row" data-act="search"><span class="ico">' + svgIco('search') + '</span>搜索<span class="r">›</span></button>'
        + '<button class="row" data-act="recall"><span class="ico">' + svgIco('clock') + '</span>回顾<span class="r">›</span></button>'
        + '<button class="row" data-act="import"><span class="ico">' + svgIco('import') + '</span>导入日记本<span class="r">›</span></button>'
        + '<button class="row" data-act="settings"><span class="ico">' + svgIco('settings') + '</span>设置<span class="r">›</span></button>', function () {
        Array.prototype.forEach.call(sheet.querySelectorAll('[data-act]'), function (el) { el.onclick = function () { menuAct(el.getAttribute('data-act')); }; });
      });
      return;
    }
    var acts = [
      { k: 'toc', ico: 'toc', t: '目录', d: '' },
      { k: 'search', ico: 'search', t: '搜索', d: '' },
      { k: 'recall', ico: 'clock', t: '回顾', d: '' },
      { k: 'multiImg', ico: 'image', t: '多选生成图片', d: '' },
      { k: 'sortDir', ico: 'sort', t: '阅读顺序', d: b.sortDir === 'asc' ? '正序（旧→新）' : '倒序（新→旧）' },
      { k: 'settings', ico: 'settings', t: '设置', d: '' },
      { k: 'switch', ico: 'book', t: '切换日记本', d: b.name },
      { k: 'filter', ico: 'persona', t: '只看 Persona', d: S.opts.filter === 'all' ? '全部' : personaById(S.opts.filter).n },
      { k: 'export', ico: 'export', t: '导出', d: 'Markdown / 备份' },
      { k: 'import', ico: 'import', t: '导入日记', d: '.md / .json' }
    ];
    var h = '';
    if (S.opts.menu === 'grid') {
      h += '<div class="gridacts">';
      acts.forEach(function (a) {
        h += '<button data-act="' + a.k + '">'
          + '<span class="ga-top"><span class="ico">' + svgIco(a.ico) + '</span><b>' + a.t + '</b></span>'
          + '<span class="ga-desc">' + esc(a.d || '') + '</span></button>';
      });
      h += '</div>';
    } else {
      acts.forEach(function (a) {
        h += '<button class="row" data-act="' + a.k + '"><span class="ico">' + svgIco(a.ico) + '</span>'
          + a.t + '<span class="r">' + esc(a.d || '') + ' ›</span></button>';
      });
    }
    openSheet('<h3>' + esc(b.name) + '</h3>' + h, function () {
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-act]'), function (el) { el.onclick = function () { menuAct(el.getAttribute('data-act')); }; });
    });
  }
  function menuAct(k) {
    if (k === 'switch') { sheetBooks(); return; }
    if (k === 'filter') { sheetFilter(); return; }
    if (k === 'import') { openImportSheet(); return; }
    if (k === 'export') { sheetExport(); return; }
    closeSheet();
    if (k === 'toc') { openToc('right'); return; }
    if (k === 'settings') { openAppSettings(); return; }
    if (k === 'shelf') { S.last.view = 'shelf'; save(); renderShelf(); show('shelf'); return; }
    if (k === 'search') {
      var scCur = bookById(S.last.bid);
      openSearch((scCur && isBookVisible(scCur)) ? 'book' : 'all');
      return;
    }
    if (k === 'recall') { openRecall(); return; }
    if (k === 'multiImg') { enterMultiSelect(''); return; }
    if (k === 'sortDir') {
      var curBk = bookById(S.last.bid);
      if (curBk) {
        curBk.sortDir = curBk.sortDir === 'asc' ? 'desc' : 'asc';
        stampNow(curBk);
        save();
        renderWhisper();
        toast('阅读顺序：' + (curBk.sortDir === 'asc' ? '正序（旧→新）' : '倒序（新→旧）'));
      }
      return;
    }
    if (k === 'sort') { var order = ['recent', 'name', 'count']; var cur = S.opts.sort || 'recent'; S.opts.sort = order[(order.indexOf(cur) + 1) % 3]; save(); renderShelf(); toast('排序：' + ({ recent: '最近', name: '名称', count: '条数' })[S.opts.sort]); return; }
  }
  function sheetBooks() {
    var h = '<h3>切换日记本</h3>';
    var vis = visibleBooks();
    if (!vis.length) { h += '<p style="font-size:12px;color:var(--w-mid)">还没有日记本</p>'; }
    vis.forEach(function (b) { h += '<button class="row" data-bid="' + b.id + '">' + esc(b.name) + (b.hidden ? ' <span class="wh-lock-ic">' + svgIco('lock') + '</span>' : '') + '<span class="r">' + (b.id === S.last.bid ? '当前' : entriesOf(b.id).length + ' 条') + '</span></button>'; });
    openSheet(h, function () {
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-bid]'), function (b) {
        b.onclick = function () { exitMultiSelect(); S.last = { view: 'read', bid: b.getAttribute('data-bid') }; save(); closeSheet(); renderWhisper(); };
      });
    });
  }
  function sheetFilter() {
    var h = '<h3>只看 Persona</h3><div class="pick" style="margin-top:0"><button data-f="all"' + (S.opts.filter === 'all' ? ' class="on"' : '') + '>全部</button>';
    S.personas.forEach(function (p) { h += '<button data-f="' + p.id + '"' + (S.opts.filter === p.id ? ' class="on"' : '') + '><span class="dot" style="background:' + p.c + '"></span>' + esc(p.n) + '</button>'; });
    h += '</div>';
    openSheet(h, function () {
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-f]'), function (b) {
        b.onclick = function () { S.opts.filter = b.getAttribute('data-f'); save(); closeSheet(); renderWhisper(); };
      });
    });
  }
  function sheetExport() {
    var h = '<h3>导出日记</h3>'
      + '<div class="pick" id="xRange" style="margin:0 0 8px"><button data-xr="all" class="on">当前本</button><button data-xr="filter">当前筛选</button><button data-xr="allbooks">全部可见本</button></div>'
      + '<button class="row" data-x="single">保存为单个 Markdown (.md)<span class="r">›</span></button>'
      + '<button class="row" data-x="save">保存到…（按月份汇总文本）<span class="r">›</span></button>'
      + '<button class="row" data-x="share">分享给其它应用<span class="r">›</span></button>'
      + '<button class="row" data-x="json">导出完整备份（含图片 .json）<span class="r">›</span></button>';
    openSheet(h, function () {
      var range = 'all';
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-xr]'), function (b) {
        b.onclick = function () { range = b.getAttribute('data-xr'); Array.prototype.forEach.call(sheet.querySelectorAll('[data-xr]'), function (x) { x.classList.toggle('on', x === b); }); };
      });
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-x]'), function (b) { b.onclick = function () { S._exportRange = range; doExport(b.getAttribute('data-x')); }; });
    });
  }
  function formatEntryCommentsMd(e) {
    var cmts = aliveCommentsOf(e);
    if (!cmts.length) { return ''; }
    return '\n' + cmts.map(function (c) {
      return '> 追记 · ' + c.at + ' · ' + personaById(c.pid).n + '：' + String(c.x || '').replace(/\n/g, ' ');
    }).join('\n') + '\n';
  }
  function buildMdForBook(b) {
    var list = entriesOf(b.id);
    if (S._exportRange === 'filter') {
      list = list.filter(function (e) { return S.opts.filter === 'all' || e.pid === S.opts.filter; });
    }
    list = list.slice().sort(function (a, c) {
      var ka = normAtSortKey(a.at), kb = normAtSortKey(c.at);
      return ka === kb ? 0 : (ka < kb ? -1 : 1);
    });
    var out = '# ' + b.name + '\n\n', curD = '';
    list.forEach(function (e) {
      var d = e.at.slice(0, 10);
      if (d !== curD) { curD = d; out += '\n## ' + d + ' · ' + dayLabel(d) + ' · ' + weekday(d) + '\n\n'; }
      out += '**' + e.at.slice(11) + ' · ' + personaById(e.pid).n + '**\n\n' + e.x + '\n' + formatEntryCommentsMd(e) + '\n';
    });
    return { name: safe(b.name) + '.md', text: out, count: list.length };
  }
  function buildMd(mode) {
    var vis = visibleBooks();
    if (S._exportRange === 'allbooks') {
      var multi = [];
      vis.forEach(function (bk) {
        var r = buildMdForBook(bk);
        if (r.count > 0 || vis.length === 1) { multi.push({ name: r.name, text: r.text }); }
      });
      return multi;
    }
    var cur = bookById(S.last.bid);
    var b = (cur && isBookVisible(cur)) ? cur : vis[0];
    if (!b) { return []; }
    if (mode === 'single') {
      var sb = buildMdForBook(b);
      if (!sb.count && S._exportRange === 'filter') { return []; }
      return [{ name: sb.name, text: sb.text }];
    }
    var list = entriesOf(b.id);
    if (S._exportRange === 'filter') {
      list = list.filter(function (e) { return S.opts.filter === 'all' || e.pid === S.opts.filter; });
    }
    list = list.slice().sort(function (a, c) {
      var ka = normAtSortKey(a.at), kb = normAtSortKey(c.at);
      return ka === kb ? 0 : (ka < kb ? -1 : 1);
    });
    var byM = {};
    list.forEach(function (e) { var m = e.at.slice(0, 7); (byM[m] = byM[m] || []).push(e); });
    return Object.keys(byM).sort().map(function (m) {
      return { name: safe(b.name) + '/' + m.slice(0, 4) + '/' + m.slice(5, 7) + '.md',
        text: '# ' + b.name + ' · ' + m + '\n\n' + byM[m].map(function (e) {
          return '### ' + e.at.slice(0, 10) + ' · ' + dayLabel(e.at.slice(0, 10)) + ' · ' + e.at.slice(11) + ' · ' + personaById(e.pid).n + '\n\n' + e.x + '\n' + formatEntryCommentsMd(e);
        }).join('\n') };
    });
  }
  function safe(s) { return String(s).replace(/[\\/:*?"<>|]/g, '_'); }
  function exportFullBackupJson() {
    var vis = visibleBooks();
    var visIds = {};
    vis.forEach(function (b) { visIds[b.id] = 1; });
    var entries = S.entries.filter(function (e) { return !e.deletedAt && visIds[e.bid]; });
    var mediaIds = {};
    entries.forEach(function (e) {
      (e.media || []).forEach(function (m) { if (m && m.id) { mediaIds[m.id] = 1; } });
    });
    var keys = Object.keys(mediaIds);
    return Promise.all(keys.map(function (id) { return loadMediaLocal(id); })).then(function (recs) {
      var mediaMap = {};
      recs.forEach(function (r) { if (r && r.id && r.dataUrl) { mediaMap[r.id] = r; } });
      var payload = {
        v: 2,
        type: 'whisper-backup',
        exportedAt: new Date().toISOString(),
        books: vis,
        personas: S.personas,
        entries: entries,
        media: mediaMap
      };
      var fname = 'whisper-backup-' + dkey(0) + '.json';
      nativeExport(fname, JSON.stringify(payload, null, 2), 'application/json');
    });
  }
  function doExport(mode) {
    if (mode === 'json') {
      closeSheet();
      exportFullBackupJson().catch(function () { toast('导出备份失败'); });
      return;
    }
    var files = buildMd(mode === 'single' ? 'single' : 'month');
    if (!files || !files.length) { toast('还没有可导出的内容'); closeSheet(); return; }
    window.__lastExport = files;
    if (mode === 'single') {
      var singleName = files.length === 1 ? files[0].name : ('whisper-' + dkey(0) + '.md');
      var singleText = files.length === 1 ? files[0].text : files.map(function (f) { return '<<<FILE ' + f.name + '>>>\n' + f.text; }).join('\n\n');
      nativeExport(singleName, singleText, 'text/markdown');
    } else if (mode === 'save') {
      saveAs(files);
    } else {
      share(files);
    }
    closeSheet();
  }
  function nativeExport(name, text, mime) {
    var cleanName = String(name || 'whisper.md').split('/').pop();
    var mtype = mime || 'text/markdown';
    if (window.AR && AR.Bridge && AR.Bridge.isNative && AR.Bridge.isNative() && AR.Bridge.exportText) {
      try {
        var r = AR.Bridge.exportText(cleanName, text, mtype);
        if (r && typeof r.then === 'function') {
          r.then(function (res) {
            if (res === false) { download(cleanName, text, mtype); }
            else if (typeof res === 'string' && res !== 'cancelled' && !AR.Bridge.hasAndroid) { toast('已保存：' + cleanName); }
          }).catch(function () { download(cleanName, text, mtype); });
          return;
        }
        return;
      } catch (e0) { }
    }
    download(cleanName, text, mtype);
    toast('已导出 ' + cleanName);
  }
  function share(files) {
    var joined = files.length === 1 ? files[0].text : files.map(function (f) { return '<<<FILE ' + f.name + '>>>\n' + f.text; }).join('\n\n');
    var fname = files.length === 1 ? files[0].name.split('/').pop() : 'whisper-export.md';
    if (window.AR && AR.Bridge) {
      if (AR.Bridge.shareFile) {
        try { AR.Bridge.shareFile(fname, joined, 'text/markdown', 'Whisper 日记'); return; } catch (e0) { }
      }
      if (AR.Bridge.share) {
        try { AR.Bridge.share('Whisper 日记', joined); return; } catch (e1) { }
      }
    }
    if (navigator.share) {
      var payload = { title: 'Whisper 导出', text: joined };
      try {
        if (navigator.canShare && window.File) {
          var fs2 = files.slice(0, 5).map(function (f) { return new File([f.text], f.name.split('/').pop(), { type: 'text/markdown' }); });
          if (navigator.canShare({ files: fs2 })) { payload = { files: fs2, title: 'Whisper 导出' }; }
        }
        navigator.share(payload).then(function () { toast('已分享'); }).catch(function () { download(fname, joined, 'text/markdown'); });
        return;
      } catch (e) { }
    }
    download(fname, joined, 'text/markdown'); toast('已改为下载 ' + fname);
  }
  function saveAs(files) {
    var text = files.length === 1 ? files[0].text : files.map(function (f) { return '<<<FILE ' + f.name + '>>>\n' + f.text; }).join('\n\n');
    var fname = files.length === 1 ? files[0].name.split('/').pop() : 'whisper-export.md';
    if (window.AR && AR.Bridge && AR.Bridge.isNative && AR.Bridge.isNative() && AR.Bridge.exportText) {
      nativeExport(fname, text, 'text/markdown');
      return;
    }
    if (window.showSaveFilePicker) {
      window.showSaveFilePicker({ suggestedName: fname, types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }] })
        .then(function (h) { return h.createWritable().then(function (w) { return w.write(text).then(function () { return w.close(); }); }); })
        .then(function () { toast('已保存'); }).catch(function () { });
      return;
    }
    download(fname, text, 'text/markdown'); toast('已导出 ' + fname);
  }
  function download(name, text, mime) {
    try {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: (mime || 'text/markdown') + ';charset=utf-8' }));
      a.download = name.split('/').pop();
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); document.body.removeChild(a); }, 1500);
    } catch (e) { }
  }

  /* ── 导入日记本（支持 Whisper .md 与 .json 备份） ── */
  var pendingImport = { active: false, until: 0 };
  function prepareFileImport() {
    pendingImport.active = true;
    pendingImport.until = Date.now() + 120000;
    if (window.AR && AR.Bridge && AR.Bridge.importText) {
      AR.Bridge.importText();
    } else {
      toast('当前环境不支持选文件，请改用粘贴导入');
    }
  }
  function consumePendingImport(text, name) {
    if (!pendingImport.active || Date.now() > pendingImport.until) { return false; }
    pendingImport.active = false;
    importWhisperText(text, name);
    return true;
  }
  function ensureImportedBook(name) {
    var clean = String(name || '').trim() || '导入的日记';
    var found = aliveBooks().filter(function (b) { return b.name === clean; })[0];
    if (found) { return { book: found, created: false }; }
    var nb = { id: uid('b'), name: clean, sortDir: 'desc', hidden: false, spine: ['#8DC6CD', '#6a9bcc', '#788c5d', '#b0aea5'][S.books.length % 4] };
    stampNow(nb);
    S.books.push(nb);
    return { book: nb, created: true };
  }
  function ensureImportedPersona(name) {
    var clean = String(name || '').trim();
    if (!clean) { return null; }
    var found = S.personas.filter(function (p) { return p.n === clean; })[0];
    if (found) { return found.id; }
    var palette = [S.theme.accent.a1, S.theme.accent.a2, S.theme.accent.a3, '#8b7f6a'];
    var np = { id: uid('p'), n: clean, c: palette[S.personas.length % palette.length] };
    stampNow(np);
    S.personas.push(np);
    return np.id;
  }
  function inferDateFromLabel(mo, day, wkName) {
    var m2 = p2(Number(mo)), d2 = p2(Number(day));
    var y = new Date().getFullYear();
    if (wkName) {
      for (var off = 0; off < 6; off++) {
        var cand = (y - off) + '-' + m2 + '-' + d2;
        if (weekday(cand) === wkName) { return cand; }
      }
    }
    return y + '-' + m2 + '-' + d2;
  }
  function importWhisperMarkdown(text, fallbackBookName) {
    var lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    var curBook = null, curDay = dkey(0), curEntry = null;
    var booksAdded = 0, entriesAdded = 0, cmtsAdded = 0;
    var existingMap = {};
    S.entries.forEach(function (e) { if (!e.deletedAt) { existingMap[e.bid + '|' + e.at + '|' + String(e.x || '').trim()] = e; } });

    function flushEntry() {
      if (!curEntry) { return; }
      curEntry.x = curEntry.lines.join('\n').replace(/^\n+|\n+$/g, '');
      if (!curEntry.x && !curEntry.comments.length) { curEntry = null; return; }
      var bkInfo = ensureImportedBook(curEntry.bookName);
      if (bkInfo.created) { booksAdded++; }
      var sig = bkInfo.book.id + '|' + curEntry.at + '|' + curEntry.x.trim();
      var target = existingMap[sig];
      if (!target) {
        target = { id: uid('e'), bid: bkInfo.book.id, pid: ensureImportedPersona(curEntry.persona), at: curEntry.at, x: curEntry.x };
        if (curEntry.comments.length) { target.comments = []; }
        stampNow(target);
        S.entries.push(target);
        existingMap[sig] = target;
        entriesAdded++;
      }
      curEntry.comments.forEach(function (cm) {
        target.comments = Array.isArray(target.comments) ? target.comments : [];
        var dup = target.comments.some(function (x) { return !x.deletedAt && x.at === cm.at && String(x.x || '').trim() === cm.x.trim(); });
        if (!dup) {
          var nc = { id: uid('c'), pid: ensureImportedPersona(cm.persona), at: cm.at, x: cm.x };
          stampNow(nc);
          target.comments.push(nc);
          cmtsAdded++;
        }
      });
      curEntry = null;
    }

    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var mFile = /^<<<FILE\s+(.+?)>>>$/.exec(ln.trim());
      if (mFile) { flushEntry(); continue; }
      var mBook = /^#\s+(.+?)(?:\s+·\s+\d{4}-\d{2})?\s*$/.exec(ln);
      if (mBook) {
        flushEntry();
        curBook = mBook[1].trim();
        continue;
      }
      var mDayIso = /^##\s+(\d{4}-\d{2}-\d{2})(?:\s+·\s+.*)?$/.exec(ln);
      if (mDayIso) {
        flushEntry();
        curDay = mDayIso[1];
        continue;
      }
      var mDayCn = /^##\s+(\d{1,2})\s*月\s*(\d{1,2})\s*日(?:\s*·\s*(周[一二三四五六日]))?/.exec(ln);
      if (mDayCn) {
        flushEntry();
        curDay = inferDateFromLabel(mDayCn[1], mDayCn[2], mDayCn[3] || '');
        continue;
      }
      var mH3Iso = /^###\s+(\d{4}-\d{2}-\d{2})\s+·\s+[^·]+·\s+(\d{1,2}:\d{2}(?::\d{2})?)\s+·\s*(.*)$/.exec(ln);
      if (mH3Iso) {
        flushEntry();
        curDay = mH3Iso[1];
        curEntry = { bookName: curBook || fallbackBookName, at: curDay + ' ' + mH3Iso[2], persona: mH3Iso[3].trim(), lines: [], comments: [] };
        continue;
      }
      var mH3Cn = /^###\s+(\d{1,2})\s*月\s*(\d{1,2})\s*日\s+·\s+(\d{1,2}:\d{2}(?::\d{2})?)\s+·\s*(.*)$/.exec(ln);
      if (mH3Cn) {
        flushEntry();
        curDay = inferDateFromLabel(mH3Cn[1], mH3Cn[2], '');
        curEntry = { bookName: curBook || fallbackBookName, at: curDay + ' ' + mH3Cn[3], persona: mH3Cn[4].trim(), lines: [], comments: [] };
        continue;
      }
      var mBold = /^\*\*(?:(\d{4}-\d{2}-\d{2})\s+)?(\d{1,2}:\d{2}(?::\d{2})?)\s+·\s*([^*]*)\*\*\s*$/.exec(ln.trim());
      if (mBold) {
        flushEntry();
        if (mBold[1]) { curDay = mBold[1]; }
        curEntry = { bookName: curBook || fallbackBookName, at: curDay + ' ' + mBold[2], persona: mBold[3].trim(), lines: [], comments: [] };
        continue;
      }
      var mCmt = /^>\s*追记\s+·\s+([\d\-: ]+)\s+·\s*(.*?)：(.*)$/.exec(ln);
      if (mCmt && curEntry) {
        curEntry.comments.push({ at: mCmt[1].trim(), persona: mCmt[2].trim(), x: mCmt[3] });
        continue;
      }
      if (curEntry) { curEntry.lines.push(ln); }
    }
    flushEntry();
    if (entriesAdded === 0 && booksAdded === 0 && cmtsAdded === 0) {
      throw new Error('没有识别到可导入的 Whisper 日记格式');
    }
    save();
    refreshCurrentView();
    return { booksAdded: booksAdded, entriesAdded: entriesAdded, commentsAdded: cmtsAdded, mediaAdded: 0 };
  }

  function importWhisperText(text, filename) {
    var raw = String(text == null ? '' : text);
    while (raw.charCodeAt(0) === 0xFEFF) { raw = raw.slice(1); }
    var trimmed = raw.replace(/^\s+/, '');
    if (!trimmed) { toast('内容为空'); return Promise.resolve({ booksAdded: 0, entriesAdded: 0 }); }
    if (trimmed.charAt(0) === '{') {
      try {
        var obj = JSON.parse(trimmed);
        if (!obj || !Array.isArray(obj.books) || !Array.isArray(obj.entries)) {
          toast('这不是有效的 Whisper JSON 备份');
          return Promise.resolve(null);
        }
        var bBefore = S.books.length, eBefore = S.entries.length;
        mergeBlob(obj);
        var mediaObj = obj.media && typeof obj.media === 'object' ? obj.media : {};
        var mIds = Object.keys(mediaObj);
        return Promise.all(mIds.map(function (mid) {
          var rec = mediaObj[mid];
          return (rec && rec.dataUrl) ? saveMediaLocal(mid, rec) : Promise.resolve(null);
        })).then(function () {
          save();
          refreshCurrentView();
          var res = {
            booksAdded: Math.max(0, S.books.length - bBefore),
            entriesAdded: Math.max(0, S.entries.length - eBefore),
            mediaAdded: mIds.length
          };
          toast('已导入 Whisper 备份：' + obj.books.length + ' 本 / ' + obj.entries.length + ' 条' + (mIds.length ? ' / ' + mIds.length + ' 图' : ''));
          return res;
        });
      } catch (eJ) {
        toast('JSON 解析失败：' + (eJ && eJ.message));
        return Promise.resolve(null);
      }
    }
    try {
      var fallbackName = String(filename || '导入的日记').replace(/\.[^.]+$/, '');
      var resMd = importWhisperMarkdown(trimmed, fallbackName);
      toast('已导入：' + resMd.booksAdded + ' 新本 · ' + resMd.entriesAdded + ' 条' + (resMd.commentsAdded ? ' · ' + resMd.commentsAdded + ' 追记' : ''));
      return Promise.resolve(resMd);
    } catch (eMd) {
      toast((eMd && eMd.message) || '导入失败');
      return Promise.resolve(null);
    }
  }

  function openImportSheet() {
    openSheet('<h3>导入日记本</h3><p style="font-size:11.5px;color:var(--w-mid);line-height:1.6">支持导入 Whisper 导出的 Markdown (.md) 或完整备份 (.json)，自动按时间与内容去重合并。</p><button class="row" id="impPick">从文件导入 (.md / .json)<span class="r">›</span></button><textarea id="impPaste" placeholder="或直接把 .md / .json 内容粘贴到这里…" style="margin-top:8px;min-height:96px"></textarea><div class="btns"><button id="impCancel">取消</button><button class="primary" id="impDo">解析并导入</button></div>', function () {
      $('impCancel').onclick = closeSheet;
      $('impPick').onclick = function () { closeSheet(); prepareFileImport(); };
      $('impDo').onclick = function () {
        var val = $('impPaste').value || '';
        if (!val.trim()) { toast('先选择文件或粘贴内容'); return; }
        closeSheet();
        importWhisperText(val, '粘贴导入');
      };
    });
  }

  /* 写作 */
  $('wWrite').addEventListener('click', openComposer);
  var draft = { pid: null, bid: null, text: '', media: [], stashed: false };
  function paintComposerMedia() {
    renderDraftMediaStrip($('cMediaList'), draft.media, function (idx) {
      draft.media.splice(idx, 1);
      paintComposerMedia();
    });
  }
  bindMediaPicker($('cImgBtn'), $('cImgIn'), $('cText'), draft.media, paintComposerMedia);
  function openComposer() {
    var vis = visibleBooks();
    if (!vis.length) { newBookSheet(function () { openComposer(); }); return; }
    var curB = bookById(S.last.bid);
    if (!curB || !isBookVisible(curB)) { curB = vis[0]; }
    var restored = !!(draft.stashed && (String(draft.text || '').trim() || draft.media.length));
    if (restored) {
      draft.stashed = false;
      var savedB = bookById(draft.bid);
      if (!savedB || !isBookVisible(savedB)) { draft.bid = curB ? curB.id : ''; }
    } else {
      draft.text = '';
      draft.media.length = 0;
      draft.pid = (S.personas[0] || {}).id;
      draft.bid = curB ? curB.id : '';
      draft.stashed = false;
    }
    if (S.opts.composer === 'full') {
      $('cWhen').textContent = dayLabel(dkey(0)) + ' · ' + weekday(dkey(0));
      $('cText').value = draft.text || '';
      mountMdBar($('cMdBar'), $('cMdPrev'), $('cText'));
      paintComposerMedia();
      renderComposerChips();
      show('composer');
      return;
    }
    renderWriteSheet(restored);
  }

  /* Persona 选择：已有 + 新建 + 临时（临时不入库） */
  function personaChipsHTML() {
    var h = '';
    if (draft.pid && String(draft.pid).indexOf('tmp:') === 0) {
      var tp = personaById(draft.pid);
      h += '<button data-p="' + draft.pid + '" class="on dashed">' + esc(tp.n) + '</button>';
    }
    h += '<button data-p=""' + (!draft.pid ? ' class="on"' : '') + '>—</button>';
    S.personas.forEach(function (p) {
      h += '<button data-p="' + p.id + '"' + (p.id === draft.pid ? ' class="on"' : '') + '><span class="dot" style="background:' + p.c + '"></span>' + esc(p.n) + '</button>';
    });
    h += '<button data-pnew="1" class="dashed">＋ 新建</button>';
    h += '<button data-ptmp="1" class="dashed">临时</button>';
    return h;
  }
  function bookChipsHTML() {
    return visibleBooks().map(function (b) {
      return '<button data-b="' + b.id + '"' + (b.id === draft.bid ? ' class="on"' : '') + '>' + esc(b.name) + (b.hidden ? ' <span class="wh-lock-ic">' + svgIco('lock') + '</span>' : '') + '</button>';
    }).join('');
  }
  function bindPersonaChips(root) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-p]'), function (b) {
      var pid = b.getAttribute('data-p');
      b.onclick = function () { draft.pid = pid || null; refreshChips(root); };
      if (!pid) { return; }
      var t = null, sx = 0, sy = 0;
      b.addEventListener('pointerdown', function (e) {
        sx = e.clientX; sy = e.clientY;
        t = setTimeout(function () { t = null; personaActions(pid); }, 520);
      });
      b.addEventListener('pointermove', function (e) {
        if (t && (Math.abs(e.clientX - sx) > 8 || Math.abs(e.clientY - sy) > 8)) { clearTimeout(t); t = null; }
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
        b.addEventListener(ev, function () { if (t) { clearTimeout(t); t = null; } });
      });
    });
    var nb = root.querySelector('[data-pnew]');
    if (nb) { nb.onclick = function () { stashWriteText(); personForm('new'); }; }
    var tb = root.querySelector('[data-ptmp]');
    if (tb) { tb.onclick = function () { stashWriteText(); personForm('tmp'); }; }
  }
  function personaActions(pid) {
    var pp = personaById(pid);
    if (pp.tmp) { toast('临时 Persona 用完即弃'); return; }
    var h = '<div class="acthead"><span class="dot" style="background:' + pp.c + ';width:7px;height:7px;border-radius:50%;display:block"></span>'
      + '<div class="m"><div class="l">Persona</div><div class="x">' + esc(pp.n) + '</div></div></div>'
      + '<button class="row" data-pa="rename"><span class="ico">' + svgIco('edit') + '</span>改名</button>'
      + '<button class="row" data-pa="color"><span class="ico">' + svgIco('palette') + '</span>换颜色</button>'
      + '<button class="row danger" data-pa="delete"><span class="ico">' + svgIco('trash') + '</span>删除</button>';
    openSheet(h, function () {
      Array.prototype.forEach.call(sheet.querySelectorAll('[data-pa]'), function (b) {
        b.onclick = function () {
          var k = b.getAttribute('data-pa');
          if (k === 'rename') {
            openSheet('<h3>改名</h3><input class="inp" id="pnName" value="' + esc(pp.n) + '"><div class="btns"><button id="pnC">取消</button><button class="primary" id="pnO">保存</button></div>', function () {
              $('pnName').focus();
              $('pnC').onclick = closeSheet;
              $('pnO').onclick = function () {
                var v = ($('pnName').value || '').trim(); if (!v) { return; }
                pp.n = v; stampNow(pp); save(); closeSheet(); renderWhisper();
              };
            });
          } else if (k === 'color') {
            closeSheet();
            pickColor(pp.c || '#b0aea5', function (v) { pp.c = v; stampNow(pp); save(); closeSheet(); renderWhisper(); });
          } else if (k === 'delete') {
            addTombstone('personas', pp.id);
            S.personas = S.personas.filter(function (x) { return x.id !== pp.id; });
            S.entries.forEach(function (e) { if (e.pid === pp.id) { e.pid = null; stampNow(e); } });
            if (S.opts.filter === pp.id) { S.opts.filter = 'all'; }
            save(); closeSheet(); renderWhisper(); toast('已删除，相关条目变为无署名');
          }
        };
      });
    });
  }
  function stashWriteText() { var t = $('wText'); if (t) { draft.text = t.value; } else { var t2 = $('cText'); if (t2) { draft.text = t2.value; } } }
  function refreshChips(root) {
    if (!root) { return; }
    if (root.id === 'wP') { root.innerHTML = personaChipsHTML(); bindPersonaChips(root); }
    else if (root.id === 'cPersona') { renderComposerChips(); }
  }

  function renderWriteSheet(restored) {
    var hasInitDraft = !!(restored || String(draft.text || '').trim() || draft.media.length);
    var headHtml = hasInitDraft
      ? '<div class="wh-sheet-hd"><h3>写一条</h3><button type="button" class="wh-draft-clr" id="wDraftClr">清空草稿</button></div>'
      : '<h3>写一条</h3>';
    var h = headHtml + '<textarea id="wText">' + esc(draft.text || '') + '</textarea>'
      + '<div class="md-preview md-body" id="wsMdPrev" hidden></div>'
      + '<div class="md-bar" id="wsMdBar"></div>'
      + '<div class="media-bar"><button class="media-pick" type="button" id="wsImgBtn">' + svgIco('image') + '<span>添加图片</span></button><input type="file" id="wsImgIn" accept="image/*" multiple style=\"display:none\"></div>'
      + '<div class="media-draft" id="wsMediaList"></div>'
      + '<div class="field">Persona</div><div class="pick" id="wP">' + personaChipsHTML() + '</div>'
      + '<div class="field">写进</div><div class="pick" id="wB">' + bookChipsHTML() + '</div>'
      + '<div class="btns"><button id="wCancel">取消</button><button class="primary" id="wSave">保存</button></div>';
    openSheet(h, function () {
      function paintWsMedia() {
        renderDraftMediaStrip($('wsMediaList'), draft.media, function (idx) {
          draft.media.splice(idx, 1);
          paintWsMedia();
        });
      }
      mountMdBar($('wsMdBar'), $('wsMdPrev'), $('wText'));
      paintWsMedia();
      bindMediaPicker($('wsImgBtn'), $('wsImgIn'), $('wText'), draft.media, paintWsMedia);
      bindPersonaChips($('wP'));
      Array.prototype.forEach.call(sheet.querySelectorAll('#wB button'), function (b) {
        b.onclick = function () { draft.bid = b.getAttribute('data-b'); Array.prototype.forEach.call(sheet.querySelectorAll('#wB button'), function (x) { x.classList.toggle('on', x === b); }); };
      });
      if ($('wDraftClr')) {
        $('wDraftClr').onclick = function () {
          draft.text = '';
          draft.media.length = 0;
          draft.stashed = false;
          if ($('wText')) { $('wText').value = ''; }
          paintWsMedia();
          toast('已清空草稿');
        };
      }
      $('wCancel').onclick = function () { requestCloseSheet('cancel'); };
      $('wSave').onclick = function () { stashWriteText(); commitDraft(); };
    }, {
      kbFocus: '#wText',
      beforeClose: function () {
        var txt = ($('wText') && $('wText').value) || '';
        if (String(txt).trim() || draft.media.length) {
          draft.text = txt;
          draft.stashed = true;
          closeSheet();
          toast('草稿已暂存');
          return false;
        }
        draft.text = '';
        draft.stashed = false;
        return true;
      }
    });
  }

  var pForm = { mode: 'new', name: '', color: '#6a9bcc' };
  function personForm(mode) {
    pForm = { mode: mode, name: '', color: '#6a9bcc' };
    renderPersonForm();
  }
  function renderPersonForm() {
    var h = '<h3>' + (pForm.mode === 'new' ? '新建 Persona' : '临时 Persona') + '</h3>'
      + '<input class="inp" id="npName" value="' + esc(pForm.name) + '">';
    if (pForm.mode === 'new') {
      h += '<button class="row" id="npColor">颜色<span class="r"><span class="chip" style="background:' + pForm.color + '"></span>' + pForm.color.toUpperCase() + ' ›</span></button>';
    }
    h += '<div class="btns"><button id="npBack">返回</button><button class="primary" id="npOk">确定</button></div>';
    openSheet(h, function () {
      $('npName').focus();
      if (pForm.mode === 'new') {
        $('npColor').onclick = function () {
          var nm = $('npName').value;
          pickColor(pForm.color, function (v) { pForm.color = v; pForm.name = nm; renderPersonForm(); });
        };
      }
      $('npBack').onclick = function () {
        if (S.opts.composer === 'full') { closeSheet(); renderComposerChips(); }
        else { renderWriteSheet(); }
      };
      $('npOk').onclick = function () {
        var nm = ($('npName').value || '').trim();
        if (!nm) { toast('先起个名字'); return; }
        if (pForm.mode === 'new') { var id = uid('p'); var np2 = { id: id, n: nm, c: pForm.color }; stampNow(np2); S.personas.push(np2); draft.pid = id; save(); }
        else { draft.pid = 'tmp:' + encodeURIComponent(nm); }
        if (S.opts.composer === 'full') { closeSheet(); renderComposerChips(); } else { renderWriteSheet(); }
      };
    });
  }
  function renderComposerChips() {
    $('cPersona').innerHTML = personaChipsHTML();
    $('cBook').innerHTML = bookChipsHTML();
    bindPersonaChips($('cPersona'));
    Array.prototype.forEach.call($('cBook').querySelectorAll('button'), function (b) {
      b.onclick = function () { draft.bid = b.getAttribute('data-b'); renderComposerChips(); };
    });
  }

  function commitDraft() {
    var tx = String(draft.text || '').replace(/\s+$/, '');
    if (!tx && !draft.media.length) { toast('还没写内容'); return; }
    var newId = uid('e');
    var ne = { id: newId, bid: draft.bid, pid: draft.pid, at: nowAtSec(), x: tx || '[图片]' };
    if (draft.media.length) { ne.media = draft.media.slice(); }
    draft.text = '';
    draft.media.length = 0;
    draft.stashed = false;
    stampNow(ne);
    S.entries.push(ne);
    S.last = { view: 'read', bid: draft.bid };
    save(); closeSheet(); renderWhisper(); show('whisper');
    var fab = $('wWrite');
    if (fab) { fab.classList.add('pulse'); setTimeout(function () { fab.classList.remove('pulse'); }, 520); }
    setTimeout(function () {
      var row = $('wBody').querySelector('[data-eid="' + newId + '"]');
      if (!row) { return; }
      var target = Math.max(row.scrollHeight, 60);
      row.style.height = '0px';
      row.style.overflow = 'hidden';
      row.classList.add('new');
      void row.offsetHeight;
      row.style.transition = 'height .62s cubic-bezier(.16,1,.3,1)';
      row.style.height = target + 'px';
      setTimeout(function () {
        row.style.transition = '';
        row.style.height = '';
        row.style.overflow = '';
        try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { row.scrollIntoView(); }
      try { $('whRoot').scrollLeft = 0; $('whRoot').scrollTop = 0; } catch (e3) { }
      }, 660);
      setTimeout(function () { row.classList.remove('new'); }, 2800);
    }, 90);
  }
  $('cCancel').addEventListener('click', function () {
    var txt = ($('cText') && $('cText').value) || '';
    if (String(txt).trim() || draft.media.length) {
      draft.text = txt;
      draft.stashed = true;
      show('whisper');
      toast('草稿已暂存');
      return;
    }
    draft.text = '';
    draft.stashed = false;
    show('whisper');
  });
  $('cSave').addEventListener('click', function () { draft.text = $('cText').value; commitDraft(); });
  $('cSave2').addEventListener('click', function () { draft.text = $('cText').value; commitDraft(); });

  var rtCloseTimer = null;
  function openNow() {
    if (rtCloseTimer) { clearTimeout(rtCloseTimer); rtCloseTimer = null; }
    bindThemeWatch();
    try { applyTheme(); applyAppHeat(); } catch (e0) { }
    var rt = $('whRoot');
    if (rt) {
      var wasHid = rt.hasAttribute('hidden') || rt.classList.contains('wh-root-out');
      rt.classList.remove('wh-root-out');
      rt.removeAttribute('hidden');
      document.body.classList.add('wh-open');
      if (wasHid && !lbReducedMotion()) {
        rt.classList.remove('wh-root-in'); void rt.offsetWidth; rt.classList.add('wh-root-in');
      }
    }
    if (corruptLocked) {
      renderShelf();
      show('shelf');
      openSheet('<h3>无法读取加密日记</h3><p style="font-size:12px;color:var(--w-mid);line-height:1.7">本地密钥缺失或密文损坏，已开启只读保护以免覆盖原数据。</p><div class="btns"><button id="crClose">关闭</button><button class="primary" id="crReset" style="background:var(--w-danger)">清空并重新开始</button></div>', function () {
        $('crClose').onclick = function () { closeSheet(); closeRoot(); };
        $('crReset').onclick = function () { closeSheet(); resetAll({ bypassLock: true, clearCloud: false }); };
      });
      return;
    }
    try { syncBlob(false); } catch (eS) { }
    enter();
  }
  function hideRootOnly() {
    if (rtCloseTimer) { clearTimeout(rtCloseTimer); rtCloseTimer = null; }
    clearTimeout(sheetExitT); sheetExitT = null;
    sheetBeforeClose = null;
    exitMultiSelect();
    reblurAll();
    var rt = $('whRoot');
    var wasOpen = !!(rt && !rt.hasAttribute('hidden'));
    hideAllScreens();
    if (rt) {
      rt.classList.remove('wh-sheet-only', 'wh-root-in', 'wh-root-out');
      rt.setAttribute('hidden', 'hidden');
    }
    sheet.classList.remove('on', 'wh-sheet-swap');
    mask.classList.remove('on');
    document.body.classList.remove('wh-open');
    return wasOpen;
  }
  function relock() {
    session.unlocked = false;
    session.secretUnlocked = false;
    exitMultiSelect();
    reblurAll();
    lockPurpose = 'main';
    pendChange = false;
    pinStage = 'verify';
    pin = '';
    pinFirst = '';
    pinBusy = false;
    if (pinShakeTimer) { clearTimeout(pinShakeTimer); pinShakeTimer = null; }
    if ($('pinDots')) { $('pinDots').classList.remove('shake'); }
    pendingSecretCb = null;
    pendingExternalCb = null;
    pendingExternalCancelCb = null;
    pendingInternalCb = null;
  }
  function closeRoot(immediate) {
    if (rtCloseTimer) { clearTimeout(rtCloseTimer); rtCloseTimer = null; }
    var rt = $('whRoot');
    var canAnim = !immediate && rt && !rt.hasAttribute('hidden') && !rt.classList.contains('wh-sheet-only') && !lbReducedMotion();
    if (canAnim) {
      rt.classList.remove('wh-root-in');
      void rt.offsetWidth;
      rt.classList.add('wh-root-out');
      rtCloseTimer = setTimeout(function () {
        rtCloseTimer = null;
        var wasOpen = hideRootOnly();
        relock();
        if (wasOpen) { animAppIn(); }
      }, 170);
      return;
    }
    var wasOpen = hideRootOnly();
    relock();
    if (wasOpen) { animAppIn(); }
  }
  /* 退出 Whisper 回到应用：复用应用的页面入场动画 */
  function animAppIn() {
    try {
      var v = document.querySelector('.view:not([hidden])') || document.getElementById('view-today');
      if (!v) { return; }
      if (window.AR && AR.UI && AR.UI.enterRise) { AR.UI.enterRise(v); }
    } catch (e) { }
  }

  /* ── 云同步（口令派生，独立 salt） ─────────────────────
     只在 App 已配置同步且设了口令时启用；失败静默，不影响本地。 */
  var blobTimer = null;
  var blobBusy = false;
  var activeSyncPromise = null;
  var lastWhSyncAt = 0;
  var WH_RESUME_GAP_MS = 15000;

  function computeMediaSig() {
    if (!S) { return ''; }
    var ids = {};
    (S.entries || []).forEach(function (e) {
      if (!e || e.deletedAt || !Array.isArray(e.media)) { return; }
      e.media.forEach(function (m) { if (m && m.id) { ids[m.id] = 1; } });
    });
    var live = Object.keys(ids).sort();
    var del = (S.tombstones || []).filter(function (tb) {
      return tb && tb.entity === 'media' && tb.id;
    }).map(function (tb) { return tb.id; }).sort();
    return live.join(',') + '|' + del.join(',');
  }

  function runPool(tasks, limit) {
    if (!tasks || !tasks.length) { return Promise.resolve(); }
    var idx = 0;
    var workers = [];
    var n = Math.min(tasks.length, Math.max(1, limit || 3));
    function next() {
      if (idx >= tasks.length) { return Promise.resolve(); }
      var fn = tasks[idx++];
      return Promise.resolve().then(fn).then(next);
    }
    for (var i = 0; i < n; i++) { workers.push(next()); }
    return Promise.all(workers).then(function () { return null; });
  }

  function syncReady() {
    if (!(window.AR && AR.Sync && AR.Sync.blobPull && AR.Sync.blobPush && AR.Sync.status)) { return false; }
    var st = AR.Sync.status();
    return !!(st && st.configured && st.syncWhisperEnabled !== false);
  }
  function mediaSyncReady() {
    if (!syncReady()) { return false; }
    return !!(AR.Sync.blobMediaList && AR.Sync.blobMediaPull && AR.Sync.blobMediaPush && AR.Sync.isWhisperMediaSyncEnabled && AR.Sync.isWhisperMediaSyncEnabled());
  }
  function scheduleBlobSync() {
    if (!syncReady() || blobBusy || corruptLocked) { return; }
    if (blobTimer) { clearTimeout(blobTimer); }
    blobTimer = setTimeout(function () { blobTimer = null; syncBlob(false); }, 1200);
  }
  /* 落盘但**不**标脏：同步跑完后把 syncRev / syncDirty=false 记下来，
     否则每次重启都从 rev 0 开始推，白白撞一次 409。 */
  function persistQuiet() {
    if (!ready || !S || corruptLocked) { return Promise.resolve(); }
    return writeEncQueue(JSON.stringify(S), false);
  }
  function mergeListLWW(localList, remoteList, entity, tombMap) {
    var map = {}, i, item, id;
    var rList = Array.isArray(remoteList) ? remoteList : [];
    var lList = Array.isArray(localList) ? localList : [];
    for (i = 0; i < rList.length; i++) {
      item = rList[i];
      if (item && item.id) { map[item.id] = item; }
    }
    for (i = 0; i < lList.length; i++) {
      item = lList[i];
      if (!item || !item.id) { continue; }
      var r = map[item.id];
      if (!r || stampMs(item) >= stampMs(r)) {
        if (entity === 'entries' && r) {
          var mergedC = mergeListLWW(item.comments, r.comments, 'comments', tombMap);
          if (mergedC.length) { item.comments = mergedC; }
        }
        map[item.id] = item;
      } else if (entity === 'entries' && r) {
        var rCopy = JSON.parse(JSON.stringify(r));
        var mergedC2 = mergeListLWW(item.comments, r.comments, 'comments', tombMap);
        if (mergedC2.length) { rCopy.comments = mergedC2; }
        map[item.id] = rCopy;
      }
    }
    var out = [];
    for (id in map) {
      if (!Object.prototype.hasOwnProperty.call(map, id)) { continue; }
      item = map[id];
      var tKey = entity + ':' + id;
      var tb = tombMap[tKey];
      var itemMs = stampMs(item);
      if (tb && (Number(tb.deletedMs) || 0) >= itemMs) { continue; }
      if (tb && itemMs > (Number(tb.deletedMs) || 0)) { delete tombMap[tKey]; }
      if (entity === 'entries' && Array.isArray(item.comments)) {
        item.comments = mergeListLWW(item.comments, [], 'comments', tombMap);
        if (!item.comments.length) { delete item.comments; }
      }
      if (entity === 'entries' && Array.isArray(item.media)) {
        item.media = item.media.filter(function (m) { return m && m.id && !tombMap['media:' + m.id]; });
      }
      out.push(item);
    }
    return out;
  }
  function mergeBlob(remote) {
    if (!remote || typeof remote !== 'object') { return false; }
    var beforeTombs = JSON.stringify(S.tombstones || []);
    var tombMap = {};
    var i, tb;
    var lTombs = Array.isArray(S.tombstones) ? S.tombstones : [];
    var rTombs = Array.isArray(remote.tombstones) ? remote.tombstones : [];
    for (i = 0; i < rTombs.length; i++) {
      tb = rTombs[i];
      if (tb && tb.entity && tb.id) {
        var k1 = tb.entity + ':' + tb.id;
        if (!tombMap[k1] || (Number(tb.deletedMs) || 0) > (Number(tombMap[k1].deletedMs) || 0)) {
          tombMap[k1] = { entity: tb.entity, id: tb.id, deletedMs: Number(tb.deletedMs) || 0 };
        }
      }
    }
    for (i = 0; i < lTombs.length; i++) {
      tb = lTombs[i];
      if (tb && tb.entity && tb.id) {
        var k2 = tb.entity + ':' + tb.id;
        if (!tombMap[k2] || (Number(tb.deletedMs) || 0) > (Number(tombMap[k2].deletedMs) || 0)) {
          tombMap[k2] = { entity: tb.entity, id: tb.id, deletedMs: Number(tb.deletedMs) || 0 };
        }
      }
    }
    var beforeP = JSON.stringify(S.personas || []);
    var beforeB = JSON.stringify(S.books || []);
    var beforeE = JSON.stringify(S.entries || []);
    S.personas = mergeListLWW(S.personas, remote.personas, 'personas', tombMap);
    S.books = mergeListLWW(S.books, remote.books, 'books', tombMap);
    S.entries = mergeListLWW(S.entries, remote.entries, 'entries', tombMap);
    var nextTombs = [], tk;
    for (tk in tombMap) {
      if (Object.prototype.hasOwnProperty.call(tombMap, tk)) { nextTombs.push(tombMap[tk]); }
    }
    S.tombstones = nextTombs;
    pruneTombstones();
    var changed = (JSON.stringify(S.personas) !== beforeP)
      || (JSON.stringify(S.books) !== beforeB)
      || (JSON.stringify(S.entries) !== beforeE)
      || (JSON.stringify(S.tombstones) !== beforeTombs);
    if (changed) {
      S.last = S.last || { view: 'shelf', bid: '' };
    }
    return changed;
  }
  function refreshCurrentView() {
    var cur = currentScreen();
    try {
      if (cur === 'shelf') { renderShelf(); }
      else if (cur === 'whisper') { renderWhisper(); }
      else if (cur === 'trash') { renderTrash(); }
      else if (cur === 'recall') { renderRecall(); }
      else if (cur === 'search') { renderSearch(); }
    } catch (eR) { }
  }
  function syncMediaStep(report) {
    if (!mediaSyncReady()) { return Promise.resolve({ uploaded: 0, downloaded: 0, failedUp: 0, failedDown: 0, error: '' }); }
    var needed = {};
    (S.entries || []).forEach(function (e) {
      if (!e || e.deletedAt || !Array.isArray(e.media)) { return; }
      e.media.forEach(function (m) { if (m && m.id) { needed[m.id] = 1; } });
    });
    var mediaIds = Object.keys(needed);
    var delTombs = (S.tombstones || []).filter(function (tb) { return tb && tb.entity === 'media' && tb.id; }).map(function (tb) { return tb.id; });
    if (!mediaIds.length && !delTombs.length) { return Promise.resolve({ uploaded: 0, downloaded: 0, failedUp: 0, failedDown: 0, error: '' }); }
    return AR.Sync.blobMediaList().then(function (rList) {
      var remoteSet = {};
      (rList.ids || []).forEach(function (id) { remoteSet[id] = 1; });
      var toUp = mediaIds.filter(function (id) { return !remoteSet[id]; });
      var toDown = mediaIds.filter(function (id) { return !!remoteSet[id]; });
      var toDel = delTombs.filter(function (id) { return !!remoteSet[id]; });
      var upCount = 0, downCount = 0, failedUp = 0, failedDown = 0, lastErr = '';

      var checkDown = [];
      return Promise.all(toDown.map(function (id) {
        return loadMediaLocal(id).then(function (loc) { if (!loc) { checkDown.push(id); } });
      })).then(function () {
        var totalOps = toUp.length + checkDown.length + toDel.length;
        if (!totalOps) { return { uploaded: 0, downloaded: 0, failedUp: 0, failedDown: 0, error: '' }; }
        var doneOps = 0;
        function bump(label) {
          doneOps++;
          var pct = 55 + Math.round((doneOps / totalOps) * 28);
          report(pct, label + ' (' + doneOps + '/' + totalOps + ')…');
        }
        var tasks = [];
        toUp.forEach(function (id) {
          tasks.push(function () {
            return loadMediaLocal(id).then(function (rec) {
              if (!rec || !rec.dataUrl) {
                failedUp++;
                if (!lastErr) { lastErr = '本机缺少原图数据'; }
                bump('跳过缺失原图');
                return;
              }
              return compressMediaForCloud(rec).then(function (comp) {
                return AR.Sync.blobMediaPush(id, comp).then(function () { upCount++; bump('压缩上传配图'); });
              });
            }).catch(function (errUp) {
              failedUp++;
              if (!lastErr) { lastErr = (errUp && errUp.message) || '配图上传失败'; }
              bump('配图上传失败');
            });
          });
        });
        checkDown.forEach(function (id) {
          tasks.push(function () {
            return AR.Sync.blobMediaPull(id).then(function (rec) {
              if (rec && rec.dataUrl) {
                return saveMediaLocal(id, rec).then(function () { downCount++; bump('拉取配图'); });
              }
              bump('拉取配图');
            }).catch(function (errDown) {
              failedDown++;
              if (!lastErr) { lastErr = (errDown && errDown.message) || '配图拉取失败'; }
              bump('配图拉取失败');
            });
          });
        });
        toDel.forEach(function (id) {
          tasks.push(function () {
            return AR.Sync.blobMediaDelete(id).then(function () { bump('清理云端旧图'); }).catch(function () { bump('清理云端旧图'); });
          });
        });
        return runPool(tasks, 3).then(function () {
          if (downCount > 0) { refreshCurrentView(); }
          return { uploaded: upCount, downloaded: downCount, failedUp: failedUp, failedDown: failedDown, error: lastErr };
        });
      });
    }).catch(function (errList) {
      return { uploaded: 0, downloaded: 0, failedUp: mediaIds.length, failedDown: 0, error: (errList && errList.message) || '获取云端图片清单失败' };
    });
  }

  function syncBlob(explicit, onProgress) {
    function report(pct, msg) {
      if (typeof onProgress === 'function') { try { onProgress(pct, msg); } catch (eP) { } }
    }
    if (!S || !ready || corruptLocked) {
      return explicit ? Promise.reject(new Error('Whisper 尚未就绪')) : Promise.resolve({ skipped: true });
    }
    if (!syncReady()) {
      var st = (window.AR && AR.Sync && AR.Sync.status) ? AR.Sync.status() : null;
      var reason = (st && st.configured && st.syncWhisperEnabled === false) ? '已在设置中关闭日记云同步' : '未配置云同步';
      return explicit ? Promise.reject(new Error(reason)) : Promise.resolve({ skipped: true });
    }
    if (blobBusy && activeSyncPromise) { return activeSyncPromise; }
    if (blobTimer) { clearTimeout(blobTimer); blobTimer = null; }
    blobBusy = true;
    var ns = 'whisper';
    var attempt = 0;
    var genAtPush = saveGen;
    var forcePullFirst = false;

    function maybeSyncMedia(forceMedia) {
      if (!mediaSyncReady()) {
        return Promise.resolve({ uploaded: 0, downloaded: 0, failedUp: 0, failedDown: 0, error: '' });
      }
      var curSig = computeMediaSig();
      if (!forceMedia && !S.syncMediaFailed && curSig === (S.syncMediaSig || '')) {
        return Promise.resolve({ uploaded: 0, downloaded: 0, failedUp: 0, failedDown: 0, error: '' });
      }
      return syncMediaStep(report).then(function (mediaRes) {
        if (mediaRes) {
          S.syncMediaFailed = !!(mediaRes.failedUp > 0 || mediaRes.failedDown > 0);
          if (!S.syncMediaFailed && !mediaRes.error) {
            S.syncMediaSig = computeMediaSig();
          }
        }
        return mediaRes;
      });
    }

    function pushMergedState(rev) {
      return maybeSyncMedia(!!explicit).then(function (mediaRes) {
        report(86, '加密上传日记…');
        genAtPush = saveGen;
        var payload = { v: 2, books: S.books, entries: S.entries, personas: S.personas, tombstones: S.tombstones || [], at: Date.now() };
        return AR.Sync.blobPush(ns, payload, rev).then(function (r) {
          report(100, '同步完成');
          return { rev: (r && r.rev) || rev + 1, pushed: true, media: mediaRes };
        });
      });
    }

    function pushDirect() {
      var rev = Number(S.syncRev) || 0;
      report(30, '快速上传日记…');
      return pushMergedState(rev);
    }

    function one() {
      attempt++;
      if (!forcePullFirst && S.syncDirty && Number(S.syncRev) > 0) {
        return pushDirect();
      }
      forcePullFirst = false;
      report(15, '拉取云端日记…');
      var curRev = Number(S.syncRev) || 0;
      var pullOpts = curRev > 0 ? { ifNoneMatch: curRev } : undefined;
      return AR.Sync.blobPull(ns, pullOpts).then(function (remote) {
        if (remote && remote.unchanged) {
          return maybeSyncMedia(!!explicit).then(function (mediaRes) {
            report(100, '已是最新');
            return { rev: curRev, pushed: false, unchanged: true, media: mediaRes };
          });
        }
        report(45, '合并日记记录…');
        var remoteRev = 0;
        var remoteChanged = false;
        if (remote && remote.data) {
          remoteRev = Number(remote.rev) || 0;
          remoteChanged = mergeBlob(remote.data);
          if (remoteChanged) { refreshCurrentView(); }
        }
        return maybeSyncMedia(!!(explicit || remoteChanged)).then(function (mediaRes) {
          var rev = Math.max(Number(S.syncRev) || 0, remoteRev);
          var localHas = !!((S.books && S.books.length) || (S.entries && S.entries.length) || (S.personas && S.personas.length) || (S.tombstones && S.tombstones.length));
          var needPush = !!S.syncDirty || (remoteRev === 0 && localHas);
          if (!needPush) {
            report(100, '同步完成');
            return { rev: rev, pushed: false, media: mediaRes };
          }
          report(86, '加密上传日记…');
          genAtPush = saveGen;
          var payload = { v: 2, books: S.books, entries: S.entries, personas: S.personas, tombstones: S.tombstones || [], at: Date.now() };
          return AR.Sync.blobPush(ns, payload, rev).then(function (r) {
            report(100, '同步完成');
            return { rev: (r && r.rev) || rev + 1, pushed: true, media: mediaRes };
          });
        });
      });
    }
    function handlePushResult(r) {
      lastWhSyncAt = Date.now();
      if (r && r.rev) { S.syncRev = r.rev; }
      if (r && r.pushed && saveGen === genAtPush) { S.syncDirty = false; }
      blobBusy = false;
      activeSyncPromise = null;
      return persistQuiet().then(function () {
        if (r && r.media && r.media.failedUp > 0) {
          toast('文字已同步，' + r.media.failedUp + ' 张配图上传失败：' + (r.media.error || '请稍后重试'));
        }
        /* 同步途中又存了盘（dirty 还挂着）→ 再排一次，别把最后一条丢在半路 */
        if (S.syncDirty) { scheduleBlobSync(); }
        return r;
      });
    }
    function handleConflict(err) {
      var rr = err.remote && err.remote.rev;
      if (rr != null) { S.syncRev = Number(rr) || 0; }
      if (err.remote && err.remote.envelope && AR.Sync && AR.Sync.blobDecrypt) {
        var parsed = null;
        try {
          parsed = typeof err.remote.envelope === 'object' ? err.remote.envelope : JSON.parse(String(err.remote.envelope));
        } catch (eParse) { parsed = null; }
        if (parsed) {
          attempt++;
          report(50, '合并冲突记录…');
          return AR.Sync.blobDecrypt(ns, parsed).then(function (remoteData) {
            if (remoteData) {
              var ch = mergeBlob(remoteData);
              if (ch) { refreshCurrentView(); }
            }
            return pushMergedState(Number(S.syncRev) || 0).then(handlePushResult);
          }).catch(function (errRetry) {
            if (errRetry && errRetry.code === 'CONFLICT' && attempt < 3) {
              return handleConflict(errRetry);
            }
            throw errRetry;
          });
        }
      }
      forcePullFirst = true;
      return step();
    }
    function step() {
      return one().then(handlePushResult).catch(function (err) {
        if (err && err.code === 'CONFLICT' && attempt < 3) {
          return handleConflict(err);
        }
        blobBusy = false;
        activeSyncPromise = null;
        return persistQuiet().then(function () {
          if (explicit) { throw err; }
          return { error: err };
        });
      });
    }
    activeSyncPromise = step();
    return activeSyncPromise;
  }

  function listBlobHistory(limit) {
    if (!syncReady() || !(AR.Sync && AR.Sync.blobHistory)) {
      return Promise.reject(new Error('未开启或未配置日记云同步'));
    }
    return AR.Sync.blobHistory('whisper', limit || 5);
  }
  function restoreBlobRev(rev) {
    if (!ready || !S || corruptLocked) {
      return Promise.reject(new Error('Whisper 尚未就绪'));
    }
    if (!syncReady() || !(AR.Sync && AR.Sync.blobPullRev)) {
      return Promise.reject(new Error('未开启或未配置日记云同步'));
    }
    return AR.Sync.blobPullRev('whisper', rev).then(function (res) {
      if (!res || !res.data || typeof res.data !== 'object') {
        throw new Error('该历史版本没有可恢复的日记内容');
      }
      try {
        localStorage.setItem('allegro.whisper.backup.' + Date.now(), JSON.stringify(S));
      } catch (eBak) { }
      var snap = res.data;
      var curSyncRev = Number(S.syncRev) || 0;
      var restored = normalize({
        books: JSON.parse(JSON.stringify(snap.books || [])),
        entries: JSON.parse(JSON.stringify(snap.entries || [])),
        personas: JSON.parse(JSON.stringify(snap.personas || [])),
        tombstones: JSON.parse(JSON.stringify(snap.tombstones || [])),
        lock: S.lock,
        opts: S.opts,
        theme: S.theme,
        last: S.last
      });
      restored.syncRev = curSyncRev;
      restored.syncDirty = true;
      restored.syncMediaSig = '';
      restored.syncMediaFailed = true;
      S = restored;
      saveGen++;
      refreshCurrentView();
      return persistQuiet().then(function () {
        scheduleBlobSync();
        return {
          rev: Number(rev),
          books: (S.books || []).length,
          entries: (S.entries || []).length
        };
      });
    });
  }
  function pushCloudWipe() {
    if (!syncReady()) { return Promise.resolve({ skipped: true }); }
    var ns = 'whisper';
    var attempt = 0;
    function collectTombs(remoteData) {
      var map = {}, now = Date.now(), i;
      function put(entity, id, ms) {
        if (!id) { return; }
        var k = entity + ':' + id;
        if (!map[k] || map[k].deletedMs < ms) { map[k] = { entity: entity, id: id, deletedMs: ms }; }
      }
      if (S) {
        (S.tombstones || []).forEach(function (t) { if (t) { put(t.entity, t.id, Number(t.deletedMs) || now); } });
        (S.books || []).forEach(function (b) { if (b) { put('books', b.id, now); } });
        (S.entries || []).forEach(function (e) { if (e) { put('entries', e.id, now); } });
        (S.personas || []).forEach(function (p) { if (p) { put('personas', p.id, now); } });
      }
      if (remoteData && typeof remoteData === 'object') {
        (remoteData.tombstones || []).forEach(function (t) { if (t) { put(t.entity, t.id, Number(t.deletedMs) || now); } });
        (remoteData.books || []).forEach(function (b) { if (b) { put('books', b.id, now); } });
        (remoteData.entries || []).forEach(function (e) { if (e) { put('entries', e.id, now); } });
        (remoteData.personas || []).forEach(function (p) { if (p) { put('personas', p.id, now); } });
      }
      var list = [];
      for (i in map) { if (Object.prototype.hasOwnProperty.call(map, i)) { list.push(map[i]); } }
      return list;
    }
    function attemptWipe() {
      attempt++;
      return AR.Sync.blobPull(ns).then(function (remote) {
        var rev = remote ? (Number(remote.rev) || 0) : (Number(S && S.syncRev) || 0);
        var tombs = collectTombs(remote && remote.data);
        var payload = { v: 2, books: [], entries: [], personas: [], tombstones: tombs, at: Date.now(), resetAt: Date.now() };
        return AR.Sync.blobPush(ns, payload, rev);
      }).catch(function (err) {
        if (err && err.code === 'CONFLICT' && attempt < 3) { return attemptWipe(); }
        throw err;
      });
    }
    return attemptWipe();
  }
  function resetAll(opts) {
    opts = opts || {};
    if (S && S.lock && S.lock.enabled && !session.unlocked && !corruptLocked && !opts.bypassLock) {
      return Promise.reject(new Error('Whisper 已上锁，请先解锁'));
    }
    var canClearCloud = !!(opts.clearCloud && window.AR && AR.Sync && AR.Sync.status && AR.Sync.status().configured);
    var pre = canClearCloud ? pushCloudWipe().then(function () {
      return AR.Sync.blobMediaDelete ? AR.Sync.blobMediaDelete('*').catch(function () { }) : null;
    }) : Promise.resolve();
    return pre.then(function () {
      if (blobTimer) { clearTimeout(blobTimer); blobTimer = null; }
      return clearAllMediaLocal().catch(function () { }).then(function () {
        try { localStorage.removeItem(LS_ENC); localStorage.removeItem(LS); } catch (e) { }
      corruptLocked = false;
        ready = false;
        S = null;
        relock();
        return load().then(function () { renderShelf(); toast('已重置'); return true; });
      });
    });
  }

  /* ── 返回：侧滑 / 返回键 / Esc ────────────────────────────
     逐级退：弹层 → 目录 → 当前屏自己的返回按钮 → 书架 → 关掉日记回到应用。
     任何一级都在日记内部消化掉，不会把 App 一起退出。 */
  var BACK_BTN = {
    shelf: 'shBack', whisper: 'wBack',
    composer: 'cCancel', search: 'srBack', recall: 'rcBack', trash: 'trBack'
  };
  function currentScreen() {
    var rt = $('whRoot');
    if (!rt || rt.hasAttribute('hidden')) { return ''; }
    for (var k in SC) {
      if (!Object.prototype.hasOwnProperty.call(SC, k)) { continue; }
      var el = $(SC[k]);
      if (el && !el.hidden) { return k; }
    }
    return '';
  }
  /* true = 这次返回被日记吃掉了；false = 日记没开，交给应用 */
  function backStep() {
    var rt = $('whRoot');
    if (!rt || rt.hasAttribute('hidden')) { return false; }
    if (lbState.open) { closeLightbox(true); return true; }
    if (mask && mask.classList.contains('on')) { requestCloseSheet('back'); return true; }
    if (tocState.open) { closeToc(); return true; }
    if (multiSel.on) { exitMultiSelect(); return true; }
    var cur = currentScreen();
    if (cur === 'lock') {
      if (lockPurpose === 'secret' || lockPurpose === 'secret-set') {
        lockPurpose = 'main'; pendingSecretCb = null; pendChange = false; pinStage = 'verify';
        pin = ''; pinFirst = ''; pinBusy = false;
        if (pinShakeTimer) { clearTimeout(pinShakeTimer); pinShakeTimer = null; }
        if ($('pinDots')) { $('pinDots').classList.remove('shake'); }
        show('shelf'); return true;
      }
      var cancelCb = pendingExternalCancelCb;
      pendingExternalCancelCb = null;
      closeRoot();
      if (typeof cancelCb === 'function') {
        try { cancelCb(); } catch (eCancel) { }
      }
      return true;
    }
    var btn = BACK_BTN[cur] ? $(BACK_BTN[cur]) : null;
    if (btn) { btn.click(); return true; }
    closeRoot();
    return true;
  }

  /** 统计本地 Whisper 文本与 IndexedDB 图片占用（仅测原始字节，严禁解密未解锁笔记本） */
  function whStorageBreakdown() {
    var encLen = 0, legacyLen = 0, keyLen = 0, backupLen = 0;
    try {
      var rEnc = localStorage.getItem(LS_ENC);
      var rLeg = localStorage.getItem(LS);
      var rKey = localStorage.getItem(LS_KEY);
      encLen = rEnc ? rEnc.length : 0;
      legacyLen = rLeg ? rLeg.length : 0;
      keyLen = rKey ? rKey.length : 0;
      for (var i = 0; i < localStorage.length; i++) {
        var lk = localStorage.key(i) || '';
        if (lk.indexOf('allegro.whisper.backup.') === 0) {
          backupLen += (localStorage.getItem(lk) || '').length;
        }
      }
    } catch (e) { }
    var textBytes = encLen + legacyLen;
    var lsLocked = !!(S && S.lock && S.lock.enabled && !session.unlocked && (S.lock.hash || (S.lock.bio && canBio())));
    var trashBytes = 0, entryCount = (S && Array.isArray(S.entries) && !lsLocked) ? S.entries.length : null;
    if (!lsLocked && S && Array.isArray(S.entries)) {
      var trashed = S.entries.filter(function (x) { return x && x.deletedAt; });
      try { trashBytes = JSON.stringify(trashed).length; } catch (e2) { }
    }
    return openMediaDb().then(function (db) {
      if (!db) {
        return {
          textBytes: textBytes,
          mediaBytes: 0,
          mediaCount: 0,
          thumbBytes: 0,
          thumbCount: 0,
          trashBytes: trashBytes,
          backupBytes: backupLen + keyLen,
          entryCount: entryCount,
          locked: lsLocked
        };
      }
      return new Promise(function (resolve) {
        var mediaBytes = 0, mediaCount = 0, thumbBytes = 0, thumbCount = 0;
        try {
          var tx = db.transaction('media', 'readonly');
          var req = tx.objectStore('media').openCursor();
          req.onsuccess = function () {
            var cur = req.result;
            if (cur) {
              var rec = cur.value || {};
              var sz = (rec.enc ? String(rec.enc).length : 0)
                + (rec.plain ? String(rec.plain).length : 0)
                + (rec.dataUrl ? String(rec.dataUrl).length : 0);
              if (String(rec.id || '').indexOf(THUMB_ID_PREFIX) === 0) {
                thumbBytes += sz; thumbCount += 1;
              } else {
                mediaBytes += sz; mediaCount += 1;
              }
              cur.continue();
            } else {
              resolve({
                textBytes: textBytes,
                mediaBytes: mediaBytes + thumbBytes,
                mediaCount: mediaCount,
                thumbBytes: thumbBytes,
                thumbCount: thumbCount,
                trashBytes: trashBytes,
                backupBytes: backupLen + keyLen,
                entryCount: entryCount,
                locked: lsLocked
              });
            }
          };
          req.onerror = function () {
            resolve({
              textBytes: textBytes, mediaBytes: 0, mediaCount: 0, thumbBytes: 0, thumbCount: 0,
              trashBytes: trashBytes, backupBytes: backupLen + keyLen, entryCount: entryCount, locked: lsLocked
            });
          };
        } catch (eDb) {
          resolve({
            textBytes: textBytes, mediaBytes: 0, mediaCount: 0, thumbBytes: 0, thumbCount: 0,
            trashBytes: trashBytes, backupBytes: backupLen + keyLen, entryCount: entryCount, locked: lsLocked
          });
        }
      });
    });
  }

  function whClearThumbCache() {
    Object.keys(mediaThumbCache).forEach(revokeMediaUrls);
    mediaThumbCache = {};
    Object.keys(memMediaDb).forEach(function (k) {
      if (k.indexOf(THUMB_ID_PREFIX) === 0) { delete memMediaDb[k]; }
    });
    return openMediaDb().then(function (db) {
      if (!db) { return 0; }
      return new Promise(function (resolve) {
        var delN = 0;
        try {
          var tx = db.transaction('media', 'readwrite');
          var req = tx.objectStore('media').openCursor();
          req.onsuccess = function () {
            var cur = req.result;
            if (cur) {
              if (String(cur.key || '').indexOf(THUMB_ID_PREFIX) === 0) {
                delN += 1;
                cur.delete();
              }
              cur.continue();
            }
          };
          tx.oncomplete = function () { resolve(delN); };
          tx.onerror = function () { resolve(delN); };
        } catch (eC) { resolve(delN); }
      });
    });
  }

  function whClearBackupKeys() {
    var removed = 0;
    try {
      var toDel = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i) || '';
        if (k.indexOf('allegro.whisper.backup.') === 0) { toDel.push(k); }
      }
      for (var j = 0; j < toDel.length; j++) {
        localStorage.removeItem(toDel[j]);
        removed += 1;
      }
    } catch (e) { }
    return removed;
  }

  /* 调试出口 */
  window.__whisper = {
    state: function () { return S; },
    theme: function () { return S ? S.theme : null; },
    setTheme: function (p) { S.theme = JSON.parse(JSON.stringify(PRESETS[p])); S.theme.name = p; applyTheme(); save(); },
    setColor: function (path, v) { setPath(path, v); applyTheme(); save(); },
    opts: function (k, v) { if (v === undefined) { return S.opts[k]; } S.opts[k] = v; save(); },
    open: function () {
      try { localStorage.setItem('abbeyroad.whisper.seen', '1'); } catch (e0) { }
      whenReady(function () { openNow(); });
    },
    close: function () { closeRoot(); },
    enter: enter,
    unlock: function () { session.unlocked = true; afterUnlock(); },
    relock: relock,
    whenReady: whenReady,
    openShelf: function () { requireUnlock(function () { S.last.view = 'shelf'; save(); renderShelf(); show('shelf'); }); },
    openBook: function (bid) { requireUnlock(function () { S.last = { view: 'read', bid: bid }; save(); renderWhisper(); show('whisper'); playEnterFx(); }); },
    toc: function (dir) { openToc(dir || 'right'); },
    closeToc: closeToc,
    lockState: function () {
      if (!S || !S.lock) { return { enabled: true, hasPin: false, bio: false, unlocked: false }; }
      return { enabled: S.lock.enabled, hasPin: !!S.lock.hash, bio: !!(canBio() && S.lock.bio), unlocked: session.unlocked };
    },
    persist: save,
    setState: function (o) { if (!o) { return; } S = normalize(o); save(); try { applyTheme(); } catch (e0) { } },
    trash: function () {
      var curSc = currentScreen();
      var fromOutside = !curSc || curSc === 'lock';
      requireUnlock(function () { openTrash(fromOutside ? 'close' : ''); });
    },
    exportSheet: function () { openStandaloneAction(sheetExport); },
    exportCurrent: function () {
      requireUnlock(function () {
        try {
          var files = buildMd('single');
          if (!files || !files.length) { toast('还没有内容'); return; }
          var text = files.map(function (f) { return '# ' + f.name + '\n\n' + f.text; }).join('\n\n');
          if (window.AR && AR.Bridge) {
            if (AR.Bridge.shareFile) { AR.Bridge.shareFile(files[0].name, files[0].text); return; }
            if (AR.Bridge.share) { AR.Bridge.share(text); return; }
          }
          download(files[0].name, files[0].text);
          toast('已导出 ' + files[0].name);
        } catch (e) { }
      });
    },
    resetAll: resetAll,
    applyAll: function () { applyTheme(); applyAppHeat(); if (currentScreen()) { refreshCurrentView(); } },
    consumePendingImport: consumePendingImport,
    importText: importWhisperText,
    openImport: function () { openStandaloneAction(openImportSheet); },
    unlockSecret: openSecretUnlock,
    hideSecret: hideSecretMode,
    entryCardImage: function (eid, overrideOpts, metaOut) {
      var ent = S.entries.filter(function (x) { return x.id === eid; })[0];
      if (!ent) { return Promise.reject(new Error('not found')); }
      return buildEntryCardDataUrl(ent, bookByIdAny(ent.bid), overrideOpts, metaOut);
    },
    multiEntryCardImage: function (eids, overrideOpts, metaOut) {
      var ids = Array.isArray(eids) ? eids : [];
      var list = ids.map(function (eid) { return S.entries.filter(function (x) { return x.id === eid; })[0]; }).filter(Boolean);
      if (!list.length) { return Promise.reject(new Error('not found')); }
      return buildMultiEntryCardDataUrl(list, bookByIdAny(list[0].bid), overrideOpts, metaOut);
    },
    enterMultiSelect: enterMultiSelect,
    exitMultiSelect: exitMultiSelect,
    reblurAll: reblurAll,
    entryPlainText: function (eid, withMeta) {
      var ent = S.entries.filter(function (x) { return x.id === eid; })[0];
      return ent ? formatEntryPlainText(ent, bookByIdAny(ent.bid), withMeta) : '';
    },
    lock: function (onSuccess, onCancel) {
      if (typeof onSuccess === 'function') { openLock(onSuccess, onCancel); return; }
      var rt = $('whRoot'); if (rt) { rt.removeAttribute('hidden'); document.body.classList.add('wh-open'); }
      lockPurpose = 'main'; pendingSecretCb = null; pendingExternalCb = null; pendingExternalCancelCb = null; pendingInternalCb = null;
      pinStage = (S && S.lock && S.lock.hash) ? 'verify' : 'set'; pendChange = false;
      openLock();
    },
    changePin: function () {
      whenReady(function () {
        var rt = $('whRoot'); if (rt) { rt.removeAttribute('hidden'); document.body.classList.add('wh-open'); }
        lockPurpose = 'main'; pendingSecretCb = null; pendingExternalCb = null; pendingExternalCancelCb = null; pendingInternalCb = null;
        pendChange = !!(S && S.lock && S.lock.hash);
        pinStage = pendChange ? 'verify' : 'set';
        openLock();
      });
    },
    syncNow: function (onProgress) { return syncBlob(true, onProgress); },
    listHistory: listBlobHistory,
    restoreRev: restoreBlobRev,
    handleBack: backStep,
    exportMd: buildMd,
    storageBreakdown: whStorageBreakdown,
    clearThumbCache: whClearThumbCache,
    clearBackupKeys: whClearBackupKeys
  };

  function onAppBlurReblur() {
    if (!S || !S.opts || S.opts.blurOnHide === false) { return; }
    reblurAll();
  }
  function flushWhisperOnHide() {
    if ((blobTimer || (S && S.syncDirty)) && syncReady()) {
      if (blobTimer) { clearTimeout(blobTimer); blobTimer = null; }
      syncBlob(false);
    }
  }
  function checkWhisperOnResume() {
    var rt = $('whRoot');
    var isOpen = !!(rt && !rt.hasAttribute('hidden'));
    if (isOpen && syncReady() && (Date.now() - lastWhSyncAt >= WH_RESUME_GAP_MS)) {
      syncBlob(false);
    }
  }
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        onAppBlurReblur();
        flushWhisperOnHide();
      } else {
        checkWhisperOnResume();
      }
    });
  }
  if (window.addEventListener) {
    window.addEventListener('blur', onAppBlurReblur);
    window.addEventListener('pagehide', flushWhisperOnHide);
    window.addEventListener('online', function () {
      if (S && S.syncDirty && syncReady()) { syncBlob(false); }
    });
  }

  applyTheme();
  applyAppHeat();
  closeRoot();
})();


/* 对外 API */
window.AR = window.AR || {};
window.AR.Whisper = {
  open: function () { try { window.__whisper.open(); } catch (e) { } },
  close: function () { try { window.__whisper.close(); } catch (e) { } },
  data: function () { try { return window.__whisper.state(); } catch (e) { return null; } },
  state: function () { try { return window.__whisper.state(); } catch (e) { return null; } },
  save: function (o) {
    try {
      var ls = window.__whisper && window.__whisper.lockState && window.__whisper.lockState();
      if (ls && ls.enabled && !ls.unlocked && (ls.hasPin || ls.bio)) { return; }
      if (o && typeof o === 'object' && window.__whisper && window.__whisper.setState) { window.__whisper.setState(o); return; }
      if (window.__whisper && window.__whisper.persist) { window.__whisper.persist(); }
    } catch (e) { }
  },
  apply: function () { try { window.__whisper.applyAll(); } catch (e) { } },
  openLock: function (onSuccess, onCancel) { try { window.__whisper.lock(onSuccess, onCancel); } catch (e) { } },
  changePin: function () { try { window.__whisper.changePin(); } catch (e) { } },
  relock: function () { try { window.__whisper.relock(); } catch (e) { } },
  lockState: function () { try { return window.__whisper.lockState(); } catch (e) { return { enabled: true, hasPin: false, bio: false, unlocked: false }; } },
  whenReady: function (fn) { try { window.__whisper.whenReady(fn); } catch (e) { } },
  openTrash: function () { try { window.__whisper.trash(); } catch (e) { } },
  openExport: function () { try { window.__whisper.exportSheet(); } catch (e) { } },
  syncNow: function (onProgress) {
    try { return window.__whisper.syncNow(onProgress); }
    catch (e) { return Promise.reject(e); }
  },
  listHistory: function (limit) {
    try { return window.__whisper.listHistory(limit); }
    catch (e) { return Promise.reject(e); }
  },
  restoreRev: function (rev) {
    try { return window.__whisper.restoreRev(rev); }
    catch (e) { return Promise.reject(e); }
  },
  consumePendingImport: function (text, name) {
    try { return !!(window.__whisper && window.__whisper.consumePendingImport && window.__whisper.consumePendingImport(text, name)); }
    catch (e) { return false; }
  },
  importText: function (text, name) {
    try { return window.__whisper.importText(text, name); }
    catch (e) { return Promise.reject(e); }
  },
  openImport: function () { try { window.__whisper.openImport(); } catch (e) { } },
  /** 返回一步；true 表示日记把这次返回吃掉了（应用就别再处理） */
  handleBack: function () { try { return !!window.__whisper.handleBack(); } catch (e) { return false; } },
  exportCurrent: function () { try { window.__whisper.exportCurrent(); } catch (e) { } },
  reset: function (opts) {
    try { return window.__whisper.resetAll(opts); }
    catch (e) { return Promise.reject(e); }
  },
  storageBreakdown: function () {
    try { return window.__whisper.storageBreakdown(); }
    catch (e) { return Promise.resolve(null); }
  },
  clearThumbCache: function () {
    try { return window.__whisper.clearThumbCache(); }
    catch (e) { return Promise.resolve(0); }
  },
  clearBackupKeys: function () {
    try { return window.__whisper.clearBackupKeys(); }
    catch (e) { return 0; }
  }
};
