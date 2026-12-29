/* ──────────────────────────────────────────────────────────────
   Allegro · Pocket 全屏日常长期文件归档空间（ES5 严格兼容）
   按需懒加载于 pocket-entry.js；双击底栏「我的 / 导入」进入后在设置页显示独立 Pocket 分类。
   ────────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  var STATE_KEY = 'allegro.pocket.v1';
  var PREFS_KEY = 'allegro.pocket.prefs.v1';
  var DB_NAME = 'abbeyroad_pocket_chunks';
  var DB_STORE = 'chunks';
  var LOCAL_PIN_KEY = 'allegro.pocket.pin.v1';
  var SEEN_KEY = 'abbeyroad.pocket.seen';
  var D1_CHUNK_BYTES = 960 * 1024;
  var LARGE_CHUNK_BYTES = 4 * 1024 * 1024;
  var SPINE_PALETTE = [
    '#8DC6CD', '#6A9BCC', '#5B8DEF', '#7C6EE6',
    '#9B6EE6', '#D4629B', '#E5484D', '#D98245',
    '#D9A22B', '#788C5D', '#1FA8A0', '#8E96A4'
  ];
  var FOLDER_ICONS = [
    { k: 'folder', lbl: '默认' },
    { k: 'book', lbl: '学习' },
    { k: 'briefcase', lbl: '项目' },
    { k: 'code', lbl: '代码' },
    { k: 'image', lbl: '素材' },
    { k: 'music', lbl: '影音' },
    { k: 'star', lbl: '精选' },
    { k: 'heart', lbl: '生活' },
    { k: 'archive', lbl: '归档' },
    { k: 'bookmark', lbl: '书签' }
  ];

  var dbPromise = null;
  var blobUrlCache = {};
  var rootEl = null;
  var isOpenFlag = false;
  var toastTimer = null;
  var undoHandler = null;
  var dragCounter = 0;
  var syncing = false;
  var syncListeners = [];
  var prevOvIndex = 0;
  var treeAnimTimers = {};
  var popTargetSel = '';

  var pullState = {
    on: false, x0: 0, y0: 0, dy: 0, active: false, busy: false,
    topLockUntil: 0, wDy: 0, wTimer: null, wCool: 0, suppressClick: false
  };

  function byId(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function nowMs() { return Date.now(); }
  function newId(prefix) {
    return (prefix || 'pk') + '_' + nowMs().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }
  function isDevEnabled() {
    try {
      var S = window.AR && AR.Store && AR.Store.get ? AR.Store.get() : null;
      return !!(S && S.settings && S.settings.appearance && S.settings.appearance.devMode === true);
    } catch (e) { return false; }
  }
  function isReducedMotion() {
    try {
      if (window.AR && AR.Motion && AR.Motion.reduceMotion && AR.Motion.reduceMotion()) { return true; }
      if (window.AR && AR.Motion && AR.Motion.perfLevel && AR.Motion.perfLevel() === 'min') { return true; }
    } catch (e) { }
    return false;
  }
  function motionSpeed() {
    try {
      var S = window.AR && AR.Store && AR.Store.get ? AR.Store.get() : null;
      var sp = S && S.settings && S.settings.appearance && S.settings.appearance.animationSpeed;
      return Number(sp) || 1;
    } catch (e) { return 1; }
  }
  function isMobileWidth() {
    return (window.innerWidth || document.documentElement.clientWidth || 1024) < 640;
  }
  function setDrawerOpen(open) {
    ui.drawerOpen = !!open;
    if (rootEl) { rootEl.classList.toggle('drawer-open', ui.drawerOpen); }
    var bFD = byId('pkBtnFoldDrawer');
    if (bFD) { bFD.setAttribute('aria-expanded', ui.drawerOpen ? 'true' : 'false'); }
  }

  /* ── 持久化数据模型 ── */
  function defaultData() {
    return {
      v: 1,
      rev: 0,
      lastSyncAt: 0,
      folders: [],
      items: [],
      tagsPool: [],
      tagMeta: {},
      deletedFolders: {},
      deletedItems: {}
    };
  }

  function loadData() {
    try {
      var raw = localStorage.getItem(STATE_KEY);
      if (!raw) { return defaultData(); }
      var d = JSON.parse(raw);
      if (!d || typeof d !== 'object') { return defaultData(); }
      if (!Array.isArray(d.folders)) { d.folders = []; }
      if (!Array.isArray(d.items)) { d.items = []; }
      if (!Array.isArray(d.tagsPool)) { d.tagsPool = []; }
      if (!d.tagMeta || typeof d.tagMeta !== 'object') { d.tagMeta = {}; }
      if (!d.deletedFolders || typeof d.deletedFolders !== 'object') { d.deletedFolders = {}; }
      if (!d.deletedItems || typeof d.deletedItems !== 'object') { d.deletedItems = {}; }
      return d;
    } catch (e) { return defaultData(); }
  }

  function normalizePrefs(p) {
    var def = {
      themeMode: 'app',
      font: 'sans',
      defaultScope: 'smart:all',
      sortBy: 'updated',
      sortDir: 'desc',
      density: 'comfortable',
      mdEnabled: true,
      mdToolbar: true,
      confirmExit: true,
      useBio: true,
      autoRelock: true,
      autoDownloadLimitMb: 10
    };
    if (!p || typeof p !== 'object') { return def; }
    var lim = Number(p.autoDownloadLimitMb);
    if (isNaN(lim) || [0, 5, 10, 25, 50].indexOf(lim) < 0) { lim = 10; }
    return {
      themeMode: (p.themeMode === 'paper' || p.themeMode === 'night') ? p.themeMode : 'app',
      font: p.font === 'serif' ? 'serif' : 'sans',
      defaultScope: (p.defaultScope === 'smart:timeline' || p.defaultScope === 'smart:star') ? p.defaultScope : 'smart:all',
      sortBy: { updated: 1, created: 1, name: 1, size: 1 }[p.sortBy] ? p.sortBy : 'updated',
      sortDir: p.sortDir === 'asc' ? 'asc' : 'desc',
      density: p.density === 'compact' ? 'compact' : 'comfortable',
      mdEnabled: p.mdEnabled !== false,
      mdToolbar: p.mdToolbar !== false,
      confirmExit: p.confirmExit !== false,
      useBio: p.useBio !== false,
      autoRelock: p.autoRelock !== false,
      autoDownloadLimitMb: lim
    };
  }
  function loadPrefs() {
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      if (!raw) { return normalizePrefs(null); }
      return normalizePrefs(JSON.parse(raw));
    } catch (e) { return normalizePrefs(null); }
  }
  var prefs = loadPrefs();
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) { }
  }
  function applyPocketPrefs() {
    if (!rootEl) { return; }
    var appTheme = (document.body && document.body.getAttribute('data-theme')) || 'light';
    var effTheme = (prefs.themeMode === 'night') ? 'dark' : ((prefs.themeMode === 'paper') ? 'light' : appTheme);
    rootEl.setAttribute('data-theme', effTheme);
    rootEl.setAttribute('data-pk-theme', prefs.themeMode || 'app');
    rootEl.setAttribute('data-pk-font', prefs.font === 'serif' ? 'serif' : 'sans');
    rootEl.classList.toggle('is-compact', prefs.density === 'compact');
  }

  var data = loadData();

  function saveData(skipAutoSync) {
    try { localStorage.setItem(STATE_KEY, JSON.stringify(data)); } catch (e) { }
    if (!skipAutoSync && window.AR && AR.Sync && AR.Sync.isPocketSyncEnabled && AR.Sync.isPocketSyncEnabled()) {
      scheduleAutoSync();
    }
  }

  var autoSyncTimer = null;
  function scheduleAutoSync() {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(function () {
      syncNow().catch(function () { });
    }, 3500);
  }

  var ui = {
    scope: 'smart:all',
    overviewMode: 'flat', // flat | folder | tag
    previewFolderId: null,
    previewTag: null,
    selectedId: null,
    editorMode: 'read', // read | edit
    fullWidth: false,
    drawerOpen: false,
    mobileStep: 'list', // list | doc
    mobileAnim: '', // fwd | back | ''
    midFilter: '',
    timelineSort: 'createdAt', // createdAt | updatedAt
    timelineLaneFilter: 'ALL',
    expandedFolders: {},
    locExpanded: {},
    privUnlocked: false,
    pendingTarget: null,
    pinModal: null, // null | { mode: 'verify'|'setup', step: 1|2, first: '', entry: '', error: '' }
    exitModal: false,
    moreMenuModal: false,
    exitToastAt: 0,
    cmdOpen: false,
    cmdIdx: 0,
    folderModal: null, // null | { mode: 'create'|'edit', parentId, folderId }
    multiFileModal: null, // null | { files, targetFolderId }
    moveModal: null, // null | { itemId, targetId }
    renameModal: null, // null | { kind, id, value }
    accentModal: null, // null | { itemId }
    ctxMenu: null, // null | { x, y, kind, id }
    showLinkInput: false,
    showEdTagInput: false,
    showSideTagInput: false,
    tagManageMode: false,
    inlineMoveTarget: undefined,
    animateRightOnce: false,
    animateRowsOnce: true,
    modeSwapOnce: false
  };
  var editSession = null;
  var discardAttTimer = null;
  var lastMidScrollKey = '';
  var lastMainScrollKey = '';
  var lastResizeMob = false;
  var lastResizeW = 0;

  /* ── IndexedDB 二进制分片存储（禁止整包 base64） ── */
  function openDB() {
    if (dbPromise) { return dbPromise; }
    if (typeof indexedDB === 'undefined') { return Promise.reject(new Error('浏览器不支持 IndexedDB')); }
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function (ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          var st = db.createObjectStore(DB_STORE, { keyPath: 'key' });
          st.createIndex('fileId', 'fileId', { unique: false });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('数据库打开失败')); };
    });
    return dbPromise;
  }

  function idbPutChunk(fileId, idx, u8) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, 'readwrite');
        var st = tx.objectStore(DB_STORE);
        var bytes = (u8 instanceof Uint8Array) ? u8 : new Uint8Array(u8 || 0);
        st.put({
          key: fileId + ':' + idx,
          fileId: fileId,
          idx: idx,
          size: bytes.byteLength,
          data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        });
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error || new Error('写入本地文件失败')); };
      });
    });
  }

  function idbGetChunk(fileId, idx) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, 'readonly');
        var req = tx.objectStore(DB_STORE).get(fileId + ':' + idx);
        req.onsuccess = function () {
          var r = req.result;
          resolve(r && r.data ? new Uint8Array(r.data) : null);
        };
        req.onerror = function () { reject(req.error || new Error('读取本地文件失败')); };
      });
    });
  }

  function idbDeleteFileChunks(fileId) {
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(DB_STORE, 'readwrite');
        var idx = tx.objectStore(DB_STORE).index('fileId');
        var req = idx.openCursor(IDBKeyRange.only(fileId));
        req.onsuccess = function (e) {
          var cursor = e.target.result;
          if (cursor) { cursor.delete(); cursor.continue(); }
        };
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      });
    });
  }

  function idbStats() {
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(DB_STORE, 'readonly');
        var req = tx.objectStore(DB_STORE).openCursor();
        var bytes = 0;
        var files = {};
        req.onsuccess = function (e) {
          var cursor = e.target.result;
          if (cursor) {
            var v = cursor.value;
            bytes += (v && v.size) || 0;
            if (v && v.fileId) { files[v.fileId] = true; }
            cursor.continue();
          } else {
            resolve({ chunkBytes: bytes, localFileCount: Object.keys(files).length });
          }
        };
        req.onerror = function () { resolve({ chunkBytes: 0, localFileCount: 0 }); };
      });
    }).catch(function () { return { chunkBytes: 0, localFileCount: 0 }; });
  }

  function readBlobSlice(blob, start, end) {
    var slice = blob.slice(start, end);
    if (typeof slice.arrayBuffer === 'function') {
      return slice.arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
    }
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(new Uint8Array(fr.result)); };
      fr.onerror = function () { reject(fr.error || new Error('读取文件失败')); };
      fr.readAsArrayBuffer(slice);
    });
  }

  function storeLocalFileSlices(fileId, fileObj, chunkBytes) {
    var total = fileObj.size || 0;
    var step = chunkBytes || D1_CHUNK_BYTES;
    var count = Math.max(1, Math.ceil(total / step));
    var idx = 0;
    function next() {
      if (idx >= count) { return Promise.resolve({ chunkCount: count, chunkBytes: step }); }
      var start = idx * step;
      var end = Math.min(total, start + step);
      return readBlobSlice(fileObj, start, end).then(function (u8) {
        return idbPutChunk(fileId, idx, u8);
      }).then(function () {
        idx++;
        return next();
      });
    }
    return next();
  }

  function assembleLocalBlob(att) {
    var count = Math.max(1, Number(att.chunkCount) || 1);
    var parts = [];
    var idx = 0;
    function next() {
      if (idx >= count) {
        return Promise.resolve(new Blob(parts, { type: att.mime || 'application/octet-stream' }));
      }
      return idbGetChunk(att.id, idx).then(function (u8) {
        if (!u8) { throw new Error('本地副本不完整，请重新下载'); }
        parts.push(u8);
        idx++;
        return next();
      });
    }
    return next();
  }

  /* ── SVG 图标体系（0 Emoji） ── */
  function svgWrap(inner, size, color) {
    var sz = size || 16;
    var st = color ? ' style="color:' + color + ';"' : '';
    return '<span class="ico"' + st + ' aria-hidden="true">' +
      '<svg width="' + sz + '" height="' + sz + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      inner + '</svg></span>';
  }

  function uiIcon(name, size, color) {
    var sz = size || 15;
    switch (name) {
      case 'back': return svgWrap('<path d="M15 18l-6-6 6-6"/>', sz, color);
      case 'close': return svgWrap('<path d="M18 6L6 18M6 6l12 12"/>', sz, color);
      case 'plus': return svgWrap('<path d="M12 5v14M5 12h14"/>', sz, color);
      case 'search': return svgWrap('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>', sz, color);
      case 'menu': return svgWrap('<path d="M4 7h16M4 12h16M4 17h16"/>', sz, color);
      case 'lock': return svgWrap('<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>', sz, color);
      case 'unlock': return svgWrap('<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V7.5a4 4 0 0 1 7.6-1.7"/>', sz, color);
      case 'star': return svgWrap('<path d="M12 3.5l2.6 5.3 5.9.8-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.8z"/>', sz, color);
      case 'starFill': return svgWrap('<path fill="currentColor" d="M12 3.5l2.6 5.3 5.9.8-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.8z"/>', sz, color);
      case 'inbox': return svgWrap('<path d="M4 13l2.2-7h11.6L20 13v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 13h5l1.5 2.5h3L15 13h5"/>', sz, color);
      case 'timeline': return svgWrap('<circle cx="6" cy="6" r="2"/><circle cx="6" cy="12" r="2"/><circle cx="6" cy="18" r="2"/><path d="M6 8v2M6 14v2M11 6h9M11 12h7M11 18h9"/>', sz, color);
      case 'cloudCheck': return svgWrap('<path d="M7.5 18.5h9.5a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.4 4.2 4.2 0 0 0 7.5 18.5z"/><path d="M9.5 13.5l1.8 1.8 3.4-3.4"/>', sz, color);
      case 'download': return svgWrap('<path d="M12 4v11m0 0l-4-4m4 4l4-4"/><path d="M5 19.5h14"/>', sz, color);
      case 'upload': return svgWrap('<path d="M12 15V4m0 0l-4 4m4-4l4 4"/><path d="M5 19.5h14"/>', sz, color);
      case 'check': return svgWrap('<path d="M5 12.5l4.5 4.5L19 7.5"/>', sz, color);
      case 'trash': return svgWrap('<path d="M4.5 7h15M9.5 7V4.5h5V7M7 7l1 13h8l1-13"/>', sz, color);
      case 'restore': return svgWrap('<path d="M4 10a8 8 0 1 1 2.3 5.7"/><path d="M4 5v5h5"/>', sz, color);
      case 'external': return svgWrap('<path d="M14 4.5h5.5V10"/><path d="M10 14L19.5 4.5"/><path d="M18.5 13.5v5a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 18.5V7A1.5 1.5 0 0 1 5.5 5.5h5"/>', sz, color);
      case 'folder': return svgWrap('<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5H9l2 2h7.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>', sz, color);
      case 'book': return svgWrap('<path d="M4.5 19A2.5 2.5 0 0 1 7 16.5H19.5"/><path d="M7 3.5H19.5v17H7A2.5 2.5 0 0 1 4.5 18V6A2.5 2.5 0 0 1 7 3.5z"/>', sz, color);
      case 'briefcase': return svgWrap('<rect x="3.5" y="7" width="17" height="12.5" rx="2"/><path d="M8.5 7V5a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 15.5 5v2"/><path d="M3.5 12h17"/>', sz, color);
      case 'code': return svgWrap('<path d="M8.5 8.5L4 12l4.5 3.5M15.5 8.5L20 12l-4.5 3.5M13.5 6.5l-3 11"/>', sz, color);
      case 'image': return svgWrap('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="9.5" r="1.4"/><path d="M4.5 17l4.5-4.3 3 2.8 2.8-2.4 4.2 3.9"/>', sz, color);
      case 'music': return svgWrap('<path d="M9 17.5V6l10-2v11.5"/><circle cx="7" cy="17.5" r="2.2"/><circle cx="17" cy="15.5" r="2.2"/>', sz, color);
      case 'heart': return svgWrap('<path d="M12 19.5s-7-4.4-7-9.8A4.2 4.2 0 0 1 12 6.8a4.2 4.2 0 0 1 7 2.9c0 5.4-7 9.8-7 9.8z"/>', sz, color);
      case 'archive': return svgWrap('<polyline points="20 8 20 19.5 4 19.5 4 8"/><rect x="2.5" y="4" width="19" height="4" rx="1"/><line x1="10" y1="12" x2="14" y2="12"/>', sz, color);
      case 'bookmark': return svgWrap('<path d="M6.5 4.5h11a1 1 0 0 1 1 1V20l-6.5-4-6.5 4V5.5a1 1 0 0 1 1-1z"/>', sz, color);
      case 'pin': return svgWrap('<path d="M14.5 4.5l5 5-2 2-1.5-.5-3.5 3.5.5 2.5-1.5 1.5-3.5-3.5-4 4-.5-1 4-4L4 10.5l1.5-1.5 2.5.5 3.5-3.5-.5-1.5z"/>', sz, color);
      case 'pinFill': return svgWrap('<path fill="currentColor" d="M14.5 4.5l5 5-2 2-1.5-.5-3.5 3.5.5 2.5-1.5 1.5-3.5-3.5-4 4-.5-1 4-4L4 10.5l1.5-1.5 2.5.5 3.5-3.5-.5-1.5z"/>', sz, color);
      case 'palette': return svgWrap('<circle cx="12" cy="12" r="8.5"/><circle cx="9.5" cy="9.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="14.5" cy="9.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="9" cy="14" r="1.1" fill="currentColor" stroke="none"/><circle cx="15" cy="14" r="1.1" fill="currentColor" stroke="none"/>', sz, color);
      case 'sort': return svgWrap('<path d="M7 5v14M7 19l-3-3M7 19l3-3M14 7h6M14 12h4M14 17h2"/>', sz, color);
      case 'folderPlus': return svgWrap('<path d="M3.5 7.5A2 2 0 0 1 5.5 5.5H9l2 2h7.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/>', sz, color);
      case 'filePlus': return svgWrap('<path d="M6 3.5h8l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-10.5A1.5 1.5 0 0 1 4.5 20V5A1.5 1.5 0 0 1 6 3.5z"/><path d="M14 3.5V7.5H18"/><path d="M12 11.5v5M9.5 14h5"/>', sz, color);
      case 'chevronRight': return svgWrap('<path d="M9.5 6.5l5.5 5.5-5.5 5.5"/>', sz, color);
      case 'chevronDown': return svgWrap('<path d="M6.5 9.5l5.5 5.5 5.5-5.5"/>', sz, color);
      case 'all': return svgWrap('<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><circle cx="16.75" cy="16.75" r="3.25"/>', sz, color);
      case 'local': return svgWrap('<path d="M4.5 14.5l2-7h11l2 7v4a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M4.5 14.5h15"/><circle cx="16" cy="17.2" r=".8" fill="currentColor" stroke="none"/>', sz, color);
      case 'backspace': return svgWrap('<path d="M9 6h10.5a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H9L3.5 12z"/><path d="M12 9.5l5 5M17 9.5l-5 5"/>', sz, color);
      case 'bio': return svgWrap('<path d="M7.5 10a4.5 4.5 0 0 1 9 0v2.5M10 11.5v3a2 2 0 0 0 2 2M14 11.5v1.5"/><path d="M5 12V9.5a7 7 0 0 1 14 0V12"/>', sz, color);
      case 'clip': return svgWrap('<path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7.1-7.1l9.2-9.2a3.3 3.3 0 0 1 4.7 4.7l-9.2 9.2a1.7 1.7 0 0 1-2.4-2.4l8.1-8.1"/>', sz, color);
      case 'link': return svgWrap('<path d="M10.5 13.5l3-3"/><path d="M9.2 11.8l-1.4 1.4a2.6 2.6 0 0 0 3.7 3.7l1.4-1.4"/><path d="M14.8 12.2l1.4-1.4a2.6 2.6 0 0 0-3.7-3.7l-1.4 1.4"/>', sz, color);
      case 'refresh': return svgWrap('<path d="M20 11a8 8 0 0 0-14.5-4.5"/><path d="M4.5 3.5v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4.5"/><path d="M19.5 20.5v-4h-4"/>', sz, color);
      case 'expand': return svgWrap('<path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6"/>', sz, color);
      case 'collapse': return svgWrap('<path d="M4 14h6v6M20 10h-6V4M10 14l-6 6M14 10l6-6"/>', sz, color);
      case 'openFile': return svgWrap('<path d="M6 3.5h8l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-10.5A1.5 1.5 0 0 1 4.5 20V5A1.5 1.5 0 0 1 6 3.5z"/><path d="M14 3.5V7.5H18"/><path d="M9 14.5l2.5-2.5 2.5 2.5M11.5 12v6"/>', sz, color);
      case 'edit': return svgWrap('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', sz, color);
      case 'eye': return svgWrap('<path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>', sz, color);
      case 'move': return svgWrap('<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/>', sz, color);
      case 'tag': return svgWrap('<path d="M20.5 13.5l-7.5 7.5a2 2 0 0 1-2.8 0L3.5 14.3V4.5h9.8l7.2 7.2a1.3 1.3 0 0 1 0 1.8z"/><circle cx="8" cy="9" r="1.2" fill="currentColor" stroke="none"/>', sz, color);
      case 'more': return svgWrap('<circle cx="5.5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.5" fill="currentColor" stroke="none"/>', sz, color);
      case 'settings': return svgWrap('<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>', sz, color);
      case 'upload': return svgWrap('<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M4.5 16v2.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V16"/>', sz, color);
      default: return svgWrap('<circle cx="12" cy="12" r="7"/>', sz, color);
    }
  }

  function fileFormatIcon(meta, size) {
    var sz = size || 20;
    var ext = String((meta && meta.ext) || '').toUpperCase();
    var kind = meta ? meta.kind : 'file';
    var inner = '';
    if (kind === 'note' || ext === 'NOTE') {
      inner = '<path d="M6 3.5h9.5l4 4V19.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 6 3.5z" fill="#788c5d" fill-opacity=".14" stroke="#788c5d" stroke-width="1.6"/><path d="M15 3.5V8h4.5" stroke="#788c5d" stroke-width="1.6"/><path d="M8.5 11.5h7M8.5 15h5" stroke="#788c5d" stroke-width="1.6" stroke-linecap="round"/>';
    } else if (kind === 'link' || ext === 'LINK') {
      inner = '<rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="#5b9ea6" fill-opacity=".14" stroke="#5b9ea6" stroke-width="1.5"/><path d="M10.5 13.5l3-3M9.2 11.8l-1.4 1.4a2.4 2.4 0 0 0 3.4 3.4l1.4-1.4M14.8 12.2l1.4-1.4a2.4 2.4 0 0 0-3.4-3.4l-1.4 1.4" stroke="#5b9ea6" stroke-width="1.65" stroke-linecap="round"/>';
    } else if (kind === 'image' || ext === 'JPG' || ext === 'JPEG' || ext === 'PNG' || ext === 'WEBP' || ext === 'GIF') {
      inner = '<rect x="3.5" y="4.5" width="17" height="15" rx="3" fill="#5e97bf" fill-opacity=".15" stroke="#5e97bf" stroke-width="1.6"/><circle cx="9" cy="9.5" r="1.4" fill="#5e97bf"/><path d="M5.5 17l4.3-4.2 3 2.8 2.5-2.3 3.2 3.7" stroke="#5e97bf" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>';
    } else if (ext === 'PDF') {
      inner = '<path d="M5.5 3.5h8.5l4.5 4.5V19.5A1.5 1.5 0 0 1 17 21H5.5A1.5 1.5 0 0 1 4 19.5V5A1.5 1.5 0 0 1 5.5 3.5z" fill="#c8564b" fill-opacity=".14" stroke="#c8564b" stroke-width="1.6"/><path d="M14 3.5V8h4.5" stroke="#c8564b" stroke-width="1.6"/><rect x="6.8" y="11.5" width="10.4" height="5.2" rx="1.4" fill="#c8564b"/><path d="M8.5 15.2v-2.2h1.2c.6 0 .9.3.9.8s-.3.8-.9.8H8.5m3.3-1.6v2.2h.9c.7 0 1.1-.4 1.1-1.1s-.4-1.1-1.1-1.1h-.9m3.1 2.2v-2.2h1.3m-1.3 1.1h1" stroke="#fff" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round"/>';
    } else if (ext === 'DOC' || ext === 'DOCX') {
      inner = '<path d="M5.5 3.5h8.5l4.5 4.5V19.5A1.5 1.5 0 0 1 17 21H5.5A1.5 1.5 0 0 1 4 19.5V5A1.5 1.5 0 0 1 5.5 3.5z" fill="#4a7ec7" fill-opacity=".14" stroke="#4a7ec7" stroke-width="1.6"/><path d="M14 3.5V8h4.5" stroke="#4a7ec7" stroke-width="1.6"/><path d="M7.5 11.5h9M7.5 14.5h9M7.5 17.5h5.5" stroke="#4a7ec7" stroke-width="1.65" stroke-linecap="round"/>';
    } else if (ext === 'XLS' || ext === 'XLSX' || ext === 'CSV') {
      inner = '<path d="M5.5 3.5h8.5l4.5 4.5V19.5A1.5 1.5 0 0 1 17 21H5.5A1.5 1.5 0 0 1 4 19.5V5A1.5 1.5 0 0 1 5.5 3.5z" fill="#5d8759" fill-opacity=".14" stroke="#5d8759" stroke-width="1.6"/><path d="M14 3.5V8h4.5" stroke="#5d8759" stroke-width="1.6"/><rect x="7" y="11" width="10" height="6.8" rx="1" stroke="#5d8759" stroke-width="1.35"/><path d="M7 14.4h10M11.5 11v6.8" stroke="#5d8759" stroke-width="1.25"/>';
    } else if (ext === 'PPT' || ext === 'PPTX') {
      inner = '<path d="M5.5 3.5h8.5l4.5 4.5V19.5A1.5 1.5 0 0 1 17 21H5.5A1.5 1.5 0 0 1 4 19.5V5A1.5 1.5 0 0 1 5.5 3.5z" fill="#cf7d3e" fill-opacity=".15" stroke="#cf7d3e" stroke-width="1.6"/><path d="M14 3.5V8h4.5" stroke="#cf7d3e" stroke-width="1.6"/><rect x="7.2" y="11" width="9.6" height="5.8" rx="1.1" fill="#cf7d3e" fill-opacity=".22" stroke="#cf7d3e" stroke-width="1.35"/><path d="M12 16.8v2.2M9.5 19h5" stroke="#cf7d3e" stroke-width="1.35" stroke-linecap="round"/>';
    } else if (ext === 'ZIP' || ext === 'RAR' || ext === '7Z') {
      inner = '<rect x="4" y="4.5" width="16" height="15" rx="3" fill="#9d7548" fill-opacity=".15" stroke="#9d7548" stroke-width="1.6"/><path d="M12 4.5v11.5" stroke="#9d7548" stroke-width="1.4" stroke-dasharray="1.8 1.8"/><rect x="10.3" y="11.5" width="3.4" height="4.2" rx="1" fill="#9d7548"/>';
    } else if (ext === 'MP4' || ext === 'MOV' || ext === 'MKV') {
      inner = '<rect x="3.5" y="5" width="17" height="14" rx="3" fill="#7e68b8" fill-opacity=".15" stroke="#7e68b8" stroke-width="1.6"/><path d="M10.2 9.2l5.2 2.8-5.2 2.8z" fill="#7e68b8"/>';
    } else if (ext === 'MP3' || ext === 'WAV' || ext === 'M4A') {
      inner = '<rect x="4" y="4" width="16" height="16" rx="4" fill="#c48b3b" fill-opacity=".14" stroke="#c48b3b" stroke-width="1.6"/><path d="M10.5 14.5V8.8l5-1.2v5.7" stroke="#c48b3b" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9" cy="14.8" r="1.6" fill="#c48b3b"/><circle cx="14" cy="13.6" r="1.6" fill="#c48b3b"/>';
    } else if (ext === 'MD' || ext === 'TXT' || ext === 'JSON' || ext === 'PY' || ext === 'JS') {
      inner = '<path d="M5.5 3.5h8.5l4.5 4.5V19.5A1.5 1.5 0 0 1 17 21H5.5A1.5 1.5 0 0 1 4 19.5V5A1.5 1.5 0 0 1 5.5 3.5z" fill="#56758f" fill-opacity=".14" stroke="#56758f" stroke-width="1.6"/><path d="M14 3.5V8h4.5" stroke="#56758f" stroke-width="1.6"/><path d="M9.5 12.8L7.5 14.5l2 1.7M14.5 12.8l2 1.7-2 1.7M12.6 12l-1.2 5" stroke="#56758f" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>';
    } else {
      inner = '<path d="M5.5 3.5h8.5l4.5 4.5V19.5A1.5 1.5 0 0 1 17 21H5.5A1.5 1.5 0 0 1 4 19.5V5A1.5 1.5 0 0 1 5.5 3.5z" fill="#8e8b82" fill-opacity=".12" stroke="#8e8b82" stroke-width="1.6"/><path d="M14 3.5V8h4.5" stroke="#8e8b82" stroke-width="1.6"/>';
    }
    return '<span class="ico" aria-hidden="true"><svg width="' + sz + '" height="' + sz + '" viewBox="0 0 24 24" fill="none">' + inner + '</svg></span>';
  }

  /* ── Whisper 同款 Markdown 解析渲染（ES5） ── */
  function mdInlineHtml(text) {
    var out = '';
    var src = String(text || '');
    var i = 0;
    while (i < src.length) {
      if (src.charAt(i) === '`') {
        var e1 = src.indexOf('`', i + 1);
        if (e1 > i + 1) { out += '<code class="md-code">' + esc(src.slice(i + 1, e1)) + '</code>'; i = e1 + 1; continue; }
      }
      if (src.charAt(i) === '[') {
        var lm = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/.exec(src.slice(i));
        if (lm) {
          out += '<a class="md-link" href="' + esc(lm[2]) + '" target="_blank" rel="noopener">' + esc(lm[1]) + '</a>';
          i += lm[0].length;
          continue;
        }
      }
      if (src.slice(i, i + 2) === '**') {
        var e2 = src.indexOf('**', i + 2);
        if (e2 > i + 2) { out += '<strong>' + mdInlineHtml(src.slice(i + 2, e2)) + '</strong>'; i = e2 + 2; continue; }
      }
      if (src.slice(i, i + 2) === '==') {
        var e3 = src.indexOf('==', i + 2);
        if (e3 > i + 2) { out += '<mark class="md-hl">' + mdInlineHtml(src.slice(i + 2, e3)) + '</mark>'; i = e3 + 2; continue; }
      }
      if (src.slice(i, i + 2) === '~~') {
        var e4 = src.indexOf('~~', i + 2);
        if (e4 > i + 2) { out += '<del>' + mdInlineHtml(src.slice(i + 2, e4)) + '</del>'; i = e4 + 2; continue; }
      }
      if (src.charAt(i) === '*' && src.charAt(i + 1) !== '*') {
        var e5 = src.indexOf('*', i + 1);
        if (e5 > i + 1) { out += '<em>' + mdInlineHtml(src.slice(i + 1, e5)) + '</em>'; i = e5 + 1; continue; }
      }
      out += esc(src.charAt(i));
      i++;
    }
    return out;
  }

  function renderMdHtml(raw) {
    var lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
    var html = [];
    var i = 0;
    while (i < lines.length) {
      var ln = lines[i];
      if (/^\s*```/.test(ln)) {
        var buf = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(esc(lines[i])); i++; }
        html.push('<pre class="md-pre"><code>' + buf.join('\n') + '</code></pre>');
        i++; continue;
      }
      if (!ln.trim()) { html.push('<p class="md-blank"><br></p>'); i++; continue; }
      if (/^\s*([-*_]){3,}\s*$/.test(ln)) { html.push('<hr class="md-hr">'); i++; continue; }
      var hm = ln.match(/^(#{1,3})\s+(.+)$/);
      if (hm) { var t = 'h' + hm[1].length; html.push('<' + t + '>' + mdInlineHtml(hm[2]) + '</' + t + '>'); i++; continue; }
      if (/^>\s?/.test(ln)) {
        var q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) { q.push(mdInlineHtml(lines[i].replace(/^>\s?/, ''))); i++; }
        html.push('<blockquote class="md-q">' + q.join('<br>') + '</blockquote>');
        continue;
      }
      if (/^\s*[-*]\s+/.test(ln)) {
        var ul = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          var lineIdx = i;
          var item = lines[i].replace(/^\s*[-*]\s+/, '');
          var tm = item.match(/^\[( |x|X)\]\s+(.*)$/);
          if (tm) {
            var done = tm[1].toLowerCase() === 'x';
            ul.push('<li class="md-todo' + (done ? ' done' : '') + '" data-md-todo-line="' + lineIdx + '"><span class="md-todo-box' + (done ? ' done' : '') + '">' + (done ? uiIcon('check', 10, '#fff') : '') + '</span><span class="md-todo-txt">' + mdInlineHtml(tm[2]) + '</span></li>');
          } else {
            ul.push('<li>' + mdInlineHtml(item) + '</li>');
          }
          i++;
        }
        html.push('<ul class="md-ul">' + ul.join('') + '</ul>');
        continue;
      }
      if (/^\s*\d+\.\s+/.test(ln)) {
        var ol = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          ol.push('<li>' + mdInlineHtml(lines[i].replace(/^\s*\d+\.\s+/, '')) + '</li>');
          i++;
        }
        html.push('<ol class="md-ol">' + ol.join('') + '</ol>');
        continue;
      }
      var p = [mdInlineHtml(ln)];
      i++;
      while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|>|[-*]\s|\d+\.\s|\s*```|\s*([-*_]){3,}\s*$)/.test(lines[i])) {
        p.push(mdInlineHtml(lines[i]));
        i++;
      }
      html.push('<p>' + p.join('<br>') + '</p>');
    }
    return html.join('');
  }

  function stripMd(raw) {
    return String(raw || '').replace(/```[\s\S]*?```/g, ' ').replace(/^[#>*\-\d.]+\s*/gm, '').replace(/[*=`~]/g, '').replace(/\s+/g, ' ').trim();
  }

  function mdWrapSelection(ta, before, after, ph) {
    if (!ta) { return; }
    var s = ta.selectionStart || 0, e = ta.selectionEnd || 0, v = ta.value;
    var sel = v.slice(s, e) || ph || '';
    ta.value = v.slice(0, s) + before + sel + after + v.slice(e);
    ta.focus();
    try { ta.setSelectionRange(s + before.length, s + before.length + sel.length); } catch (err) { }
    var ev = document.createEvent('Event'); ev.initEvent('input', true, true); ta.dispatchEvent(ev);
  }

  function mdToggleLine(ta, prefix) {
    if (!ta) { return; }
    var s = ta.selectionStart || 0, v = ta.value;
    var lineStart = v.lastIndexOf('\n', s - 1) + 1;
    if (v.slice(lineStart, lineStart + prefix.length) === prefix) {
      ta.value = v.slice(0, lineStart) + v.slice(lineStart + prefix.length);
    } else {
      ta.value = v.slice(0, lineStart) + prefix + v.slice(lineStart);
    }
    ta.focus();
    var ev = document.createEvent('Event'); ev.initEvent('input', true, true); ta.dispatchEvent(ev);
  }

  /* ── 数据辅助 ── */
  function fmtTimeShort(ts) {
    if (!ts) { return '刚刚'; }
    var d = new Date(ts);
    var now = new Date();
    var hh = String(d.getHours()); if (hh.length < 2) { hh = '0' + hh; }
    var mm = String(d.getMinutes()); if (mm.length < 2) { mm = '0' + mm; }
    if (d.toDateString() === now.toDateString()) { return '今天 ' + hh + ':' + mm; }
    return (d.getMonth() + 1) + '-' + d.getDate();
  }
  function fmtSize(bytes) {
    var b = Number(bytes) || 0;
    if (b < 1024) { return b + ' B'; }
    if (b < 1024 * 1024) { return Math.round(b / 1024) + ' KB'; }
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }
  function showToast(msg, undoFn, actLabel) {
    var el = byId('pkToast');
    if (!el) { return; }
    undoHandler = undoFn || null;
    el.innerHTML = '<span>' + esc(msg) + '</span>' +
      (undoFn ? '<button type="button" class="pk-toast-act" id="pkToastUndo">' + esc(actLabel || '撤销') + '</button>' : '');
    el.classList.add('on');
    if (undoFn && byId('pkToastUndo')) {
      byId('pkToastUndo').addEventListener('click', function () {
        var fn = undoHandler; undoHandler = null; el.classList.remove('on');
        if (fn) { fn(); }
      });
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); undoHandler = null; }, undoFn ? 5000 : 1800);
  }
  function folderById(id) {
    for (var i = 0; i < data.folders.length; i++) { if (data.folders[i].id === id) { return data.folders[i]; } }
    return null;
  }
  function itemById(id) {
    for (var i = 0; i < data.items.length; i++) { if (data.items[i].id === id) { return data.items[i]; } }
    return null;
  }
  function isFolderPrivate(fid) {
    var cur = folderById(fid);
    while (cur) { if (cur.priv) { return true; } cur = cur.parent ? folderById(cur.parent) : null; }
    return false;
  }
  function folderPath(fid) {
    var out = [], cur = folderById(fid);
    while (cur) { out.unshift(cur); cur = cur.parent ? folderById(cur.parent) : null; }
    return out;
  }
  function folderPathStr(fid) {
    if (!fid) { return '未归类'; }
    var ps = folderPath(fid).map(function (f) { return f.name; });
    return ps.length ? ps.join(' / ') : '未归类';
  }
  function childFolders(pid) {
    return data.folders.filter(function (f) { return (f.parent || null) === (pid || null); });
  }
  function descendantIds(fid) {
    var ids = [fid], ch = true;
    while (ch) {
      ch = false;
      for (var i = 0; i < data.folders.length; i++) {
        var f = data.folders[i];
        if (f.parent && ids.indexOf(f.parent) >= 0 && ids.indexOf(f.id) < 0) { ids.push(f.id); ch = true; }
      }
    }
    return ids;
  }
  function folderStats(fid) {
    var ids = descendantIds(fid), count = 0;
    for (var i = 0; i < data.items.length; i++) {
      var it = data.items[i];
      if (!it.deletedAt && it.folderId && ids.indexOf(it.folderId) >= 0) { count++; }
    }
    return { count: count, directSubs: childFolders(fid).length };
  }
  function folderSubLabel(fid) {
    var st = folderStats(fid);
    return (st.directSubs ? st.directSubs + ' 文件夹 · ' : '') + st.count + ' 项';
  }
  function itemBadgeMeta(it) {
    if (it.attachments && it.attachments.length) { return { ext: it.attachments[0].ext || 'FILE', kind: it.attachments[0].kind || 'file' }; }
    if (it.links && it.links.length && !(it.body || '').trim()) { return { ext: 'LINK', kind: 'link' }; }
    return { ext: 'NOTE', kind: 'note' };
  }
  function itemLocalReady(it) {
    if (!it.attachments || !it.attachments.length) { return true; }
    for (var i = 0; i < it.attachments.length; i++) { if (!it.attachments[i].localReady) { return false; } }
    return true;
  }
  function itemTotalBytes(it) {
    if (!it.attachments || !it.attachments.length) { return Math.max(1024, String(it.body || '').length * 32); }
    var sum = 0;
    for (var i = 0; i < it.attachments.length; i++) { sum += (Number(it.attachments[i].sizeBytes) || 0); }
    return sum;
  }

  function hexToRgba(hex, alpha) {
    var h = String(hex || '').trim().replace(/^#/, '');
    if (h.length === 3) { h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2); }
    if (!/^[0-9a-fA-F]{6}$/.test(h)) { return ''; }
    var n = parseInt(h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + alpha + ')';
  }
  function openPocketColorWheel(curHex, onPick) {
    var initHex = /^#[0-9a-fA-F]{6}$/.test(String(curHex || '')) ? curHex : '#5B8DEF';
    if (window.AR && AR.UI && AR.UI.openColorPicker) {
      AR.UI.openColorPicker(initHex, function (hex) {
        if (onPick) { onPick(hex); }
      });
      return;
    }
    var inp = document.createElement('input');
    inp.type = 'color';
    inp.value = initHex;
    inp.style.position = 'fixed';
    inp.style.opacity = '0';
    inp.style.pointerEvents = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', function () {
      if (onPick && inp.value) { onPick(inp.value); }
      if (inp.parentNode) { inp.parentNode.removeChild(inp); }
    });
    inp.click();
  }
  function folderIconKey(f) {
    var k = f && f.icon;
    if (!k) { return 'folder'; }
    for (var i = 0; i < FOLDER_ICONS.length; i++) {
      if (FOLDER_ICONS[i].k === k) { return k; }
    }
    return 'folder';
  }
  function tagColor(name) {
    var tm = data.tagMeta && data.tagMeta[name];
    return (tm && tm.color) ? String(tm.color) : '';
  }
  function setTagColor(name, color) {
    if (!name) { return; }
    if (!data.tagMeta || typeof data.tagMeta !== 'object') { data.tagMeta = {}; }
    var col = String(color || '').trim();
    if (!col) {
      if (data.tagMeta[name]) {
        data.tagMeta[name] = { color: '', updatedAt: nowMs() };
      }
    } else {
      data.tagMeta[name] = { color: col, updatedAt: nowMs() };
    }
    saveData();
  }
  function tagChipStyleAttr(name, isActive) {
    var col = tagColor(name);
    if (!col) { return ''; }
    var dark = isDarkThemeNow();
    var bg = hexToRgba(col, isActive ? (dark ? 0.30 : 0.20) : (dark ? 0.18 : 0.11));
    var bd = hexToRgba(col, isActive ? 0.65 : 0.35);
    return ' style="background:' + bg + ';border-color:' + bd + ';color:' + esc(col) + ';"';
  }

  function tagStats() {
    var map = {};
    for (var i = 0; i < data.tagsPool.length; i++) { map[data.tagsPool[i]] = 0; }
    for (var j = 0; j < data.items.length; j++) {
      var it = data.items[j];
      if (it.deletedAt) { continue; }
      var ts = it.tags || [];
      for (var k = 0; k < ts.length; k++) { map[ts[k]] = (map[ts[k]] || 0) + 1; }
    }
    return Object.keys(map).map(function (k) { return { name: k, count: map[k], color: tagColor(k) }; });
  }
  function addTagName(raw) {
    var v = String(raw || '').trim().replace(/^#+/, '');
    if (!v) { return null; }
    if (data.tagsPool.indexOf(v) < 0) { data.tagsPool.push(v); saveData(); }
    return v;
  }
  function renameTag(oldName, newRaw) {
    var nv = String(newRaw || '').trim().replace(/^#+/, '');
    if (!nv || nv === oldName) { return false; }
    var idx = data.tagsPool.indexOf(oldName);
    if (idx >= 0) {
      if (data.tagsPool.indexOf(nv) >= 0) { data.tagsPool.splice(idx, 1); }
      else { data.tagsPool[idx] = nv; }
    } else if (data.tagsPool.indexOf(nv) < 0) {
      data.tagsPool.push(nv);
    }
    if (data.tagMeta && data.tagMeta[oldName]) {
      if (!data.tagMeta[nv]) { data.tagMeta[nv] = { color: data.tagMeta[oldName].color || '', updatedAt: nowMs() }; }
      delete data.tagMeta[oldName];
    }
    for (var i = 0; i < data.items.length; i++) {
      var it = data.items[i];
      if (!it.tags) { continue; }
      var pos = it.tags.indexOf(oldName);
      if (pos >= 0) {
        if (it.tags.indexOf(nv) >= 0) { it.tags.splice(pos, 1); }
        else { it.tags[pos] = nv; }
        it.updatedAt = nowMs();
      }
    }
    if (ui.scope === 'tag:' + oldName) { ui.scope = 'tag:' + nv; }
    if (ui.previewTag === oldName) { ui.previewTag = nv; }
    saveData();
    showToast('已重命名为 #' + nv);
    return true;
  }
  function deleteTag(name) {
    var idx = data.tagsPool.indexOf(name);
    if (idx >= 0) { data.tagsPool.splice(idx, 1); }
    if (data.tagMeta && data.tagMeta[name]) { delete data.tagMeta[name]; }
    for (var i = 0; i < data.items.length; i++) {
      var it = data.items[i];
      if (!it.tags) { continue; }
      var pos = it.tags.indexOf(name);
      if (pos >= 0) { it.tags.splice(pos, 1); it.updatedAt = nowMs(); }
    }
    if (ui.scope === 'tag:' + name) { ui.scope = 'smart:all'; }
    if (ui.previewTag === name) { ui.previewTag = null; }
    saveData();
    showToast('已删除 #' + name);
  }

  function compareItemsByPref(a, b) {
    var ap = !!a.pinned, bp = !!b.pinned;
    if (ap !== bp) { return ap ? -1 : 1; }
    var dir = prefs.sortDir === 'asc' ? 1 : -1;
    var sb = prefs.sortBy || 'updated';
    if (sb === 'created') {
      return ((Number(a.createdAt || a.updatedAt) || 0) - (Number(b.createdAt || b.updatedAt) || 0)) * dir;
    }
    if (sb === 'name') {
      return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN') * dir;
    }
    if (sb === 'size') {
      return (itemTotalBytes(a) - itemTotalBytes(b)) * dir;
    }
    return ((Number(a.updatedAt) || 0) - (Number(b.updatedAt) || 0)) * dir;
  }

  function itemsInScope(sc) {
    var list = data.items.filter(function (it) {
      var inPriv = it.folderId && isFolderPrivate(it.folderId);
      if (sc === 'smart:trash') { return !!it.deletedAt; }
      if (it.deletedAt) { return false; }
      if (!ui.privUnlocked && inPriv && sc.indexOf('folder:') !== 0) { return false; }
      if (sc === 'smart:all' || sc === 'smart:timeline') { return true; }
      if (sc === 'smart:unfiled') { return !it.folderId; }
      if (sc === 'smart:pin') { return !!it.starred; }
      if (sc === 'smart:local') { return itemLocalReady(it); }
      if (sc.indexOf('tag:') === 0) {
        var tn = sc.slice(4);
        if (tn === '__none__') { return !(it.tags && it.tags.length); }
        return (it.tags || []).indexOf(tn) >= 0;
      }
      if (sc.indexOf('folder:') === 0) { return it.folderId === sc.slice(7); }
      return true;
    });
    if (sc === 'smart:timeline') {
      return list.sort(function (a, b) {
        if (ui.timelineSort === 'updatedAt') {
          return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
        }
        return (Number(b.createdAt || b.updatedAt) || 0) - (Number(a.createdAt || a.updatedAt) || 0);
      });
    }
    return list.sort(compareItemsByPref);
  }
  function visibleItems() { return itemsInScope(ui.scope); }
  function scopeTitle() {
    var sc = ui.scope;
    if (sc === 'smart:all') { return '总览'; }
    if (sc === 'smart:timeline') { return '时间轴'; }
    if (sc === 'smart:unfiled') { return '未归类'; }
    if (sc === 'smart:pin') { return '星标'; }
    if (sc === 'smart:local') { return '已下载'; }
    if (sc === 'smart:trash') { return '回收站'; }
    if (sc.indexOf('tag:') === 0) { return sc.slice(4) === '__none__' ? '无标签' : ('#' + sc.slice(4)); }
    if (sc.indexOf('folder:') === 0) { var f = folderById(sc.slice(7)); return f ? f.name : '文件夹'; }
    return 'Pocket';
  }
  function scopeHeadFlipId() {
    var sc = ui.scope;
    if (sc === 'smart:unfiled') { return 'head:unfiled'; }
    if (sc.indexOf('folder:') === 0) { return 'head:folder:' + sc.slice(7); }
    if (sc.indexOf('tag:') === 0) { return 'head:tag:' + sc.slice(4); }
    return '';
  }

  /* ── 私密锁校验（复用 Whisper PIN 或 Pocket 自设 PIN + 生物识别） ── */
  function hasLockPin() {
    if (window.AR && AR.Whisper && AR.Whisper.lockState) {
      var ws = AR.Whisper.lockState();
      if (ws && ws.hasPin) { return true; }
    }
    try { return !!localStorage.getItem(LOCAL_PIN_KEY); } catch (e) { return false; }
  }
  function verifyPinCode(pin) {
    if (window.AR && AR.Whisper && AR.Whisper.verifyPin) {
      try { if (AR.Whisper.verifyPin(pin)) { return true; } } catch (e) { }
    }
    try { return localStorage.getItem(LOCAL_PIN_KEY) === String(pin || ''); } catch (e2) { return false; }
  }
  function openPinModal(target) {
    ui.pendingTarget = target || null;
    ui.pinModal = { mode: hasLockPin() ? 'verify' : 'setup', step: 1, first: '', entry: '', error: '' };
    render();
  }
  function finishUnlock() {
    ui.privUnlocked = true;
    var tgt = ui.pendingTarget;
    ui.pendingTarget = null;
    ui.pinModal = null;
    if (tgt && tgt.type === 'moveItem') {
      var it = itemById(tgt.itemId);
      if (it) { applyMoveWithUndo(it, tgt.folderId); return; }
    }
    if (tgt && tgt.type === 'previewFolder') {
      ui.previewFolderId = tgt.folderId; ui.previewTag = null; ui.animateRightOnce = true; render(); return;
    }
    if (tgt && tgt.scope) {
      navigateScope(tgt.scope, tgt.flipDir);
      return;
    }
    if (tgt && tgt.itemId) {
      ui.previewFolderId = null; ui.previewTag = null;
      ui.selectedId = tgt.itemId; ui.editorMode = 'read'; ui.mobileStep = 'doc';
    }
    showToast('已解锁');
    render();
  }

  /* ── Max-Box Counter-Scale + 全元素 FLIP 衔接动画（复用今日页三模块物理模型） ── */
  var flipTimer = null;
  var activeFlipCleanup = null;

  function previewMatchesScope(prevFolderId, prevTag, scope) {
    if (!scope) { return false; }
    if (scope === 'smart:unfiled' && prevFolderId === '__unfiled__') { return true; }
    if (scope.indexOf('folder:') === 0 && prevFolderId === scope.slice(7)) { return true; }
    if (scope.indexOf('tag:') === 0 && prevTag === scope.slice(4)) { return true; }
    return false;
  }

  function cancelActiveFlip() {
    if (flipTimer) {
      clearTimeout(flipTimer);
      flipTimer = null;
    }
    if (activeFlipCleanup) {
      var fn = activeFlipCleanup;
      activeFlipCleanup = null;
      fn(false);
    }
  }

  function stripCloneIds(node) {
    if (!node) { return; }
    if (node.removeAttribute) { node.removeAttribute('id'); }
    var arr = node.querySelectorAll ? node.querySelectorAll('[id]') : [];
    for (var k = 0; k < arr.length; k++) { arr[k].removeAttribute('id'); }
  }

  function collectVisibleFks(colEl) {
    var map = {};
    if (!colEl || !colEl.querySelectorAll) { return map; }
    var colRect = colEl.getBoundingClientRect();
    var els = colEl.querySelectorAll('[data-flip-id]');
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var key = el.getAttribute('data-flip-id');
      if (!key || map[key]) { continue; }
      var r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) { continue; }
      if (r.bottom < colRect.top - 40 || r.top > colRect.bottom + 40) { continue; }
      map[key] = {
        el: el,
        y: r.top - colRect.top,
        h: r.height
      };
    }
    return map;
  }

  function transitionWithFlip(dir, mutateFn, opts) {
    opts = opts || {};
    var doneCb = typeof opts.onDone === 'function' ? opts.onDone : null;
    if (isMobileWidth() || ui.fullWidth || isReducedMotion()) {
      cancelActiveFlip();
      if (isMobileWidth() && !isReducedMotion()) { ui.mobileAnim = dir === 'back' ? 'back' : 'fwd'; }
      mutateFn(); render();
      if (doneCb) { doneCb(); }
      return;
    }

    cancelActiveFlip();

    var oldScope = ui.scope;
    var oldPrevFolderId = ui.previewFolderId;
    var oldPrevTag = ui.previewTag;

    var track0 = byId('pkStageTrack');
    var mid0 = byId('pkMidCol');
    var main0 = byId('pkMainCol');
    var midSc0 = byId('pkMidScroll');
    var mainSc0 = byId('pkMainScroll');
    var tRect0 = track0 ? track0.getBoundingClientRect() : null;
    var midRect0 = mid0 ? mid0.getBoundingClientRect() : null;
    var mainRect0 = main0 ? main0.getBoundingClientRect() : null;
    var midScrollTop = midSc0 ? midSc0.scrollTop : 0;
    var mainScrollTop = mainSc0 ? mainSc0.scrollTop : 0;

    function snapshotNode(node, rect, scrollSel, scrollTop) {
      if (!node || !rect || rect.width <= 0 || rect.height <= 0) { return null; }
      var cl = node.cloneNode(true);
      stripCloneIds(cl);
      cl.setAttribute('aria-hidden', 'true');
      return { el: cl, rect: rect, scrollSel: scrollSel, scrollTop: scrollTop || 0 };
    }
    function mountClone(rec, extraCls, parent, pRect) {
      if (!rec || !rec.el || !parent || !pRect) { return null; }
      var el = rec.el;
      el.className = (el.className ? el.className + ' ' : '') + extraCls;
      el.style.left = (rec.rect.left - pRect.left).toFixed(1) + 'px';
      el.style.top = (rec.rect.top - pRect.top).toFixed(1) + 'px';
      el.style.width = rec.rect.width.toFixed(1) + 'px';
      el.style.height = rec.rect.height.toFixed(1) + 'px';
      parent.appendChild(el);
      if (rec.scrollSel && rec.scrollTop) {
        var sc = el.querySelector(rec.scrollSel);
        if (sc) { sc.scrollTop = rec.scrollTop; }
      }
      return el;
    }

    var snapMid = (tRect0 && mid0) ? snapshotNode(mid0, midRect0, '.pk-mid-scroll', midScrollTop) : null;
    var snapMain = (tRect0 && main0) ? snapshotNode(main0, mainRect0, '.pk-scroll', mainScrollTop) : null;
    var oldFks = (dir === 'forward' && main0)
      ? collectVisibleFks(main0)
      : ((dir === 'back' && mid0) ? collectVisibleFks(mid0) : {});

    mutateFn();
    ui.animateRowsOnce = false;
    ui.animateRightOnce = false;
    render();

    var track1 = byId('pkStageTrack');
    var mid1 = byId('pkMidCol');
    var main1 = byId('pkMainCol');
    if (!track1 || !mid1 || !main1 || !track1.animate) {
      if (doneCb) { doneCb(); }
      return;
    }

    var tRect1 = track1.getBoundingClientRect();
    var isMatched = dir === 'forward'
      ? previewMatchesScope(oldPrevFolderId, oldPrevTag, ui.scope)
      : previewMatchesScope(ui.previewFolderId, ui.previewTag, oldScope);

    var speed = motionSpeed();
    var easeName = dir === 'back' ? 'quint' : 'emphasized';
    var ease = (window.AR && AR.Motion && AR.Motion.ease)
      ? AR.Motion.ease(easeName)
      : (dir === 'back' ? 'cubic-bezier(.18,1,.28,1)' : 'cubic-bezier(.05,.70,.10,1)');
    var dur = Math.max(180, Math.round((dir === 'back' ? 280 : 320) / speed));
    var fadeDur = Math.max(90, Math.round(dur * 0.36));
    var outDur = Math.max(110, Math.round(dur * 0.52));
    var glidePx = Math.min(200, Math.round(mid1.getBoundingClientRect().width * 0.56));

    var clones = [];
    var activeAnims = [];
    var fkAnimEls = [];
    var cleaned = false;

    function runAnim(el, kf, opt) {
      if (!el || !el.animate) { return null; }
      var a = el.animate(kf, opt);
      activeAnims.push(a);
      return a;
    }

    function animateVerticalFks(colEl) {
      var newFks = collectVisibleFks(colEl);
      var fkJobs = [];
      for (var fk in newFks) {
        if (!Object.prototype.hasOwnProperty.call(newFks, fk)) { continue; }
        var curFk = newFks[fk];
        var prevFk = oldFks[fk];
        if (!prevFk) { continue; }
        var fy = prevFk.y - curFk.y;
        var isHead = fk.indexOf('head:') === 0;
        if (!isHead && Math.abs(fy) <= 1) { continue; }
        curFk.el.classList.add('pk-fk-moving');
        if (isHead) { curFk.el.style.transformOrigin = '0 50%'; }
        fkAnimEls.push(curFk.el);
        fkJobs.push({ curFk: curFk, prevFk: prevFk, fy: fy, isHead: isHead });
      }
      for (var ji = 0; ji < fkJobs.length; ji++) {
        var job = fkJobs[ji];
        if (job.isHead) {
          var ts = Math.max(0.82, Math.min(1.28, job.prevFk.h / Math.max(12, job.curFk.h)));
          runAnim(job.curFk.el, [
            { transform: 'translate3d(0,' + job.fy.toFixed(1) + 'px,0) scale(' + ts.toFixed(4) + ')' },
            { transform: 'translate3d(0,0,0) scale(1)' }
          ], { duration: dur, easing: ease, fill: 'both' });
        } else {
          runAnim(job.curFk.el, [
            { transform: 'translate3d(0,' + job.fy.toFixed(1) + 'px,0)' },
            { transform: 'translate3d(0,0,0)' }
          ], { duration: dur, easing: ease, fill: 'both' });
        }
      }
    }

    function cleanup(runOnDone) {
      if (cleaned) { return; }
      cleaned = true;
      if (flipTimer) { clearTimeout(flipTimer); flipTimer = null; }
      for (var ai = 0; ai < activeAnims.length; ai++) {
        try { activeAnims[ai].cancel(); } catch (e0) {}
      }
      activeAnims = [];
      for (var ci = 0; ci < clones.length; ci++) {
        if (clones[ci] && clones[ci].parentNode) { clones[ci].parentNode.removeChild(clones[ci]); }
      }
      clones = [];

      var curMid = byId('pkMidCol') || mid1;
      var curMain = byId('pkMainCol') || main1;
      [curMid, curMain].forEach(function (col) {
        if (!col) { return; }
        col.classList.remove('pk-morph-lead', 'pk-morph-enter');
        col.style.transform = '';
        col.style.opacity = '';
      });
      for (var fi = 0; fi < fkAnimEls.length; fi++) {
        if (fkAnimEls[fi]) {
          fkAnimEls[fi].classList.remove('pk-fk-moving');
          fkAnimEls[fi].style.transformOrigin = '';
        }
      }
      fkAnimEls = [];
      if (runOnDone && doneCb) { doneCb(); }
    }

    activeFlipCleanup = cleanup;

    var watchedAnims = [];

    if (dir === 'forward' && isMatched && snapMid && snapMain) {
      var outMid = mountClone(snapMid, 'pk-morph-out', track1, tRect1);
      var outMain = mountClone(snapMain, 'pk-morph-out is-source', track1, tRect1);
      if (outMid) { clones.push(outMid); }
      if (outMain) { clones.push(outMain); }

      main1.classList.add('pk-morph-enter');
      mid1.classList.add('pk-morph-lead');
      animateVerticalFks(mid1);

      if (outMid) {
        runAnim(outMid, [
          { opacity: 1, transform: 'translate3d(0,0,0)' },
          { opacity: 0, transform: 'translate3d(-16px,0,0)' }
        ], { duration: outDur, easing: ease, fill: 'forwards' });
      }
      if (outMain) {
        runAnim(outMain, [
          { opacity: 1, transform: 'translate3d(0,0,0)' },
          { opacity: 0, transform: 'translate3d(' + (-glidePx) + 'px,0,0)' }
        ], { duration: outDur, easing: ease, fill: 'forwards' });
      }
      var fwdLeadMove = runAnim(mid1, [
        { transform: 'translate3d(' + glidePx + 'px,0,0)' },
        { transform: 'translate3d(0,0,0)' }
      ], { duration: dur, easing: ease, fill: 'both' });
      runAnim(mid1, [
        { opacity: 0 },
        { opacity: 1 }
      ], { duration: fadeDur, easing: 'ease-out', fill: 'both' });
      var fwdEnterAnim = runAnim(main1, [
        { opacity: 0, transform: 'translate3d(20px,0,0)' },
        { opacity: 1, transform: 'translate3d(0,0,0)' }
      ], { duration: dur, easing: ease, fill: 'both' });
      if (fwdLeadMove) { watchedAnims.push(fwdLeadMove); }
      if (fwdEnterAnim) { watchedAnims.push(fwdEnterAnim); }
    } else if (dir === 'back' && isMatched && snapMid && snapMain) {
      var outMainB = mountClone(snapMain, 'pk-morph-out', track1, tRect1);
      var outMidB = mountClone(snapMid, 'pk-morph-out is-source', track1, tRect1);
      if (outMainB) { clones.push(outMainB); }
      if (outMidB) { clones.push(outMidB); }

      mid1.classList.add('pk-morph-enter');
      main1.classList.add('pk-morph-lead');
      animateVerticalFks(main1);

      if (outMainB) {
        runAnim(outMainB, [
          { opacity: 1, transform: 'translate3d(0,0,0)' },
          { opacity: 0, transform: 'translate3d(16px,0,0)' }
        ], { duration: outDur, easing: ease, fill: 'forwards' });
      }
      if (outMidB) {
        runAnim(outMidB, [
          { opacity: 1, transform: 'translate3d(0,0,0)' },
          { opacity: 0, transform: 'translate3d(' + glidePx + 'px,0,0)' }
        ], { duration: outDur, easing: ease, fill: 'forwards' });
      }
      var backLeadMove = runAnim(main1, [
        { transform: 'translate3d(' + (-glidePx) + 'px,0,0)' },
        { transform: 'translate3d(0,0,0)' }
      ], { duration: dur, easing: ease, fill: 'both' });
      runAnim(main1, [
        { opacity: 0 },
        { opacity: 1 }
      ], { duration: fadeDur, easing: 'ease-out', fill: 'both' });
      var backEnterAnim = runAnim(mid1, [
        { opacity: 0, transform: 'translate3d(-18px,0,0)' },
        { opacity: 1, transform: 'translate3d(0,0,0)' }
      ], { duration: dur, easing: ease, fill: 'both' });
      if (backLeadMove) { watchedAnims.push(backLeadMove); }
      if (backEnterAnim) { watchedAnims.push(backEnterAnim); }
    } else {
      var outMidF = snapMid ? mountClone(snapMid, 'pk-morph-out', track1, tRect1) : null;
      var outMainF = snapMain ? mountClone(snapMain, 'pk-morph-out', track1, tRect1) : null;
      if (outMidF) { clones.push(outMidF); }
      if (outMainF) { clones.push(outMainF); }

      var oldShift = dir === 'back' ? 14 : -14;
      var newShift = dir === 'back' ? -20 : 20;
      mid1.classList.add('pk-morph-enter');
      main1.classList.add('pk-morph-enter');

      if (outMidF) {
        runAnim(outMidF, [
          { opacity: 1, transform: 'translate3d(0,0,0)' },
          { opacity: 0, transform: 'translate3d(' + oldShift + 'px,0,0)' }
        ], { duration: outDur, easing: ease, fill: 'forwards' });
      }
      if (outMainF) {
        runAnim(outMainF, [
          { opacity: 1, transform: 'translate3d(0,0,0)' },
          { opacity: 0, transform: 'translate3d(' + oldShift + 'px,0,0)' }
        ], { duration: outDur, easing: ease, fill: 'forwards' });
      }
      var enterMidAnim = runAnim(mid1, [
        { opacity: 0, transform: 'translate3d(' + newShift + 'px,0,0)' },
        { opacity: 1, transform: 'translate3d(0,0,0)' }
      ], { duration: dur, easing: ease, fill: 'both' });
      var enterMainAnim = runAnim(main1, [
        { opacity: 0, transform: 'translate3d(' + newShift + 'px,0,0)' },
        { opacity: 1, transform: 'translate3d(0,0,0)' }
      ], { duration: dur, easing: ease, fill: 'both' });
      if (enterMidAnim) { watchedAnims.push(enterMidAnim); }
      if (enterMainAnim) { watchedAnims.push(enterMainAnim); }
    }

    var remaining = watchedAnims.length;
    if (remaining > 0) {
      for (var wi = 0; wi < watchedAnims.length; wi++) {
        watchedAnims[wi].onfinish = function () {
          remaining--;
          if (remaining <= 0 && activeFlipCleanup === cleanup) {
            activeFlipCleanup = null;
            cleanup(true);
          }
        };
      }
    }

    flipTimer = setTimeout(function () {
      if (activeFlipCleanup === cleanup) {
        activeFlipCleanup = null;
        flipTimer = null;
        cleanup(true);
      }
    }, dur + 90);
  }

  function pickDefaultInFolder(fid) {
    var kids = childFolders(fid);
    var list = itemsInScope('folder:' + fid);
    if (kids.length) {
      ui.previewFolderId = kids[0].id;
      ui.selectedId = list.length ? list[0].id : null;
    } else {
      ui.previewFolderId = null;
      ui.selectedId = list.length ? list[0].id : null;
    }
    ui.editorMode = 'read';
  }

  function syncOverviewDefault() {
    if (ui.overviewMode === 'folder') {
      var roots = childFolders(null);
      ui.previewFolderId = roots.length ? roots[0].id : (itemsInScope('smart:unfiled').length ? '__unfiled__' : null);
      ui.previewTag = null;
      ui.selectedId = null;
    } else if (ui.overviewMode === 'tag') {
      var ts = tagStats();
      ui.previewTag = ts.length ? ts[0].name : '__none__';
      ui.previewFolderId = null;
      ui.selectedId = null;
    } else {
      ui.previewFolderId = null;
      ui.previewTag = null;
      var all = itemsInScope('smart:all');
      ui.selectedId = all.length ? all[0].id : null;
      ui.editorMode = 'read';
    }
  }

  function navigateScope(newScope, flipDir) {
    if (newScope.indexOf('folder:') === 0) {
      var fid = newScope.slice(7);
      if (isFolderPrivate(fid) && !ui.privUnlocked) {
        openPinModal({ type: 'scope', scope: newScope, flipDir: flipDir });
        return;
      }
    }
    var run = function () {
      commitOrDiscardActiveEdit(true);
      ui.scope = newScope;
      ui.drawerOpen = false;
      ui.showLinkInput = false;
      ui.showEdTagInput = false;
      ui.previewTag = null;
      ui.animateRowsOnce = true;
      ui.animateRightOnce = true;
      ui.inlineMoveTarget = undefined;
      if (newScope === 'smart:timeline') { ui.timelineLaneFilter = 'ALL'; }
      if (newScope.indexOf('folder:') === 0) {
        pickDefaultInFolder(newScope.slice(7));
      } else if (newScope === 'smart:all') {
        syncOverviewDefault();
      } else {
        ui.previewFolderId = null;
        var list2 = itemsInScope(newScope);
        ui.selectedId = list2.length ? list2[0].id : null;
        ui.editorMode = 'read';
      }
      if (!flipDir && isMobileWidth()) { ui.mobileAnim = 'fwd'; }
      ui.mobileStep = 'list';
    };
    if (flipDir) { transitionWithFlip(flipDir, run); }
    else { run(); render(); }
  }

  /* ── 文件/条目写入与附件加载 ── */
  function fileExtOf(name) {
    var m = String(name || '').match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toUpperCase() : 'FILE';
  }
  function isImageExt(mime, ext) {
    return (mime && mime.indexOf('image/') === 0) || ['JPG', 'JPEG', 'PNG', 'WEBP', 'GIF'].indexOf(ext) >= 0;
  }

  function buildAttachmentMeta(f, attId, chunkCount, chunkBytes) {
    var name = (f && f.name) || '未命名文件';
    var ext = fileExtOf(name);
    var mime = (f && f.type) || 'application/octet-stream';
    var isImg = isImageExt(mime, ext);
    var size = (f && f.size) || 0;
    return {
      id: attId,
      name: name,
      ext: ext,
      mime: mime,
      kind: isImg ? 'image' : 'file',
      sizeBytes: size,
      chunkCount: chunkCount || 1,
      chunkBytes: chunkBytes || D1_CHUNK_BYTES,
      localReady: true,
      downloading: false,
      dlPct: 0,
      uploaded: false
    };
  }

  function cloneItemFields(it) {
    if (!it) { return null; }
    return {
      title: String(it.title || ''),
      body: String(it.body || ''),
      folderId: it.folderId || null,
      pinned: !!it.pinned,
      accent: String(it.accent || ''),
      tags: (it.tags || []).slice(),
      links: (it.links || []).map(function (l) { return { title: l.title || '', url: l.url || '' }; }),
      attachments: (it.attachments || []).map(function (a) {
        var out = {};
        Object.keys(a).forEach(function (k) { out[k] = a[k]; });
        return out;
      })
    };
  }

  function syncDraftInputs(it) {
    if (!it) { return; }
    var ti = byId('pkEdTitle');
    var bi = byId('pkEdBody');
    if (ti) { it.title = ti.value; }
    if (bi) { it.body = bi.value; }
  }

  function beginEditSession(it, isNew, prevView) {
    if (!it) { return; }
    if (editSession && editSession.itemId === it.id) { return; }
    if (editSession) { commitOrDiscardActiveEdit(true); }
    editSession = {
      itemId: it.id,
      isNew: !!isNew,
      prevView: prevView || null,
      snap: cloneItemFields(it),
      pendingDeleteAtts: [],
      addedAttIds: []
    };
  }

  function isEditDirty(it, sess) {
    if (!it || !sess || !sess.snap) { return false; }
    syncDraftInputs(it);
    var s = sess.snap;
    if (sess.isNew) {
      return !!(String(it.title || '').trim()
        || String(it.body || '').trim()
        || (it.attachments && it.attachments.length)
        || (it.links && it.links.length)
        || (it.folderId || null) !== (s.folderId || null)
        || JSON.stringify(it.tags || []) !== JSON.stringify(s.tags || []));
    }
    if (String(it.title || '') !== s.title || String(it.body || '') !== s.body) { return true; }
    if ((it.folderId || null) !== (s.folderId || null)) { return true; }
    if (JSON.stringify(it.tags || []) !== JSON.stringify(s.tags || [])) { return true; }
    if (JSON.stringify(it.links || []) !== JSON.stringify(s.links || [])) { return true; }
    if ((it.attachments || []).length !== s.attachments.length) { return true; }
    if (sess.pendingDeleteAtts.length || sess.addedAttIds.length) { return true; }
    return false;
  }

  function purgeTempAttIds(ids) {
    if (!ids || !ids.length) { return; }
    for (var i = 0; i < ids.length; i++) {
      idbDeleteFileChunks(ids[i]);
    }
  }

  function scheduleTempAttCleanup(ids) {
    clearTimeout(discardAttTimer);
    if (!ids || !ids.length) { return; }
    discardAttTimer = setTimeout(function () {
      discardAttTimer = null;
      purgeTempAttIds(ids);
    }, 5200);
  }

  function flushPendingDeleteAtts(atts) {
    if (!atts || !atts.length) { return; }
    for (var i = 0; i < atts.length; i++) {
      var att = atts[i];
      if (!att) { continue; }
      idbDeleteFileChunks(att.id);
      if (window.AR && AR.Sync && AR.Sync.isPocketSyncEnabled && AR.Sync.isPocketSyncEnabled()) {
        AR.Sync.pocketChunkDelete(att.id).catch(function () { });
      }
    }
  }

  function commitOrDiscardActiveEdit(silent) {
    if (!editSession) { return; }
    var sess = editSession;
    var it = itemById(sess.itemId);
    editSession = null;
    if (!it) {
      purgeTempAttIds(sess.addedAttIds);
      return;
    }
    syncDraftInputs(it);
    if (sess.isNew && !isEditDirty(it, sess)) {
      data.items = data.items.filter(function (x) { return x.id !== it.id; });
      if (ui.selectedId === it.id) { ui.selectedId = null; }
      ui.editorMode = 'read';
      purgeTempAttIds(sess.addedAttIds);
      return;
    }
    flushPendingDeleteAtts(sess.pendingDeleteAtts);
    it.updatedAt = nowMs();
    ui.editorMode = 'read';
    saveData(!!silent);
  }

  function attachFilesToItem(it, fileList) {
    if (!it || !fileList || !fileList.length) { return Promise.resolve(0); }
    var arr = [];
    for (var i = 0; i < fileList.length; i++) { arr.push(fileList[i]); }
    var idx = 0;
    function next() {
      if (idx >= arr.length) {
        if (!(editSession && editSession.itemId === it.id)) { saveData(); }
        render();
        return Promise.resolve(arr.length);
      }
      var f = arr[idx];
      var attId = newId('att');
      return storeLocalFileSlices(attId, f, D1_CHUNK_BYTES).then(function (info) {
        var meta = buildAttachmentMeta(f, attId, info.chunkCount, info.chunkBytes);
        it.attachments.push(meta);
        it.updatedAt = nowMs();
        if (editSession && editSession.itemId === it.id) {
          editSession.addedAttIds.push(attId);
        }
        if (meta.kind === 'image') { refreshThumbUrl(meta); }
        idx++;
        return next();
      });
    }
    return next();
  }

  function refreshThumbUrl(att) {
    if (!att || att.kind !== 'image' || !att.localReady || blobUrlCache[att.id]) { return; }
    assembleLocalBlob(att).then(function (blob) {
      blobUrlCache[att.id] = URL.createObjectURL(blob);
      var imgs = rootEl ? rootEl.querySelectorAll('img[data-att-thumb="' + att.id + '"]') : [];
      for (var i = 0; i < imgs.length; i++) { imgs[i].src = blobUrlCache[att.id]; }
    }).catch(function () { });
  }

  function createNewEntry(initialFiles, forceFolderId, skipRender) {
    var prevView = {
      scope: ui.scope,
      previewFolderId: ui.previewFolderId,
      previewTag: ui.previewTag,
      selectedId: ui.selectedId,
      mobileStep: ui.mobileStep
    };
    commitOrDiscardActiveEdit(true);
    var targetFid = forceFolderId !== undefined
      ? forceFolderId
      : (ui.previewFolderId && ui.previewFolderId !== '__unfiled__'
        ? ui.previewFolderId
        : (ui.scope.indexOf('folder:') === 0 ? ui.scope.slice(7) : null));
    var initTags = (ui.scope.indexOf('tag:') === 0 && ui.scope.slice(4) !== '__none__') ? [ui.scope.slice(4)] : [];
    var nid = newId('item');
    var firstTitle = (initialFiles && initialFiles.length === 1) ? (initialFiles[0].name || '') : '';
    var tsNow = nowMs();
    var item = {
      id: nid, folderId: targetFid, starred: ui.scope === 'smart:pin', deletedAt: 0,
      title: firstTitle, body: '', attachments: [], links: [], tags: initTags, createdAt: tsNow, updatedAt: tsNow
    };
    data.items.unshift(item);
    ui.previewFolderId = null;
    ui.previewTag = null;
    ui.selectedId = nid;
    ui.editorMode = 'edit';
    ui.mobileAnim = 'fwd';
    ui.mobileStep = 'doc';
    ui.showLinkInput = false;
    ui.showEdTagInput = false;
    ui.inlineMoveTarget = undefined;
    ui.animateRightOnce = true;
    beginEditSession(item, true, prevView);
    if (initialFiles && initialFiles.length) {
      attachFilesToItem(item, initialFiles).then(function () {
        showToast('已添加 ' + initialFiles.length + ' 个附件');
      });
    }
    if (!skipRender) {
      render();
      setTimeout(function () { var ti = byId('pkEdTitle'); if (ti) { ti.focus(); } }, 35);
    }
    return item;
  }

  function saveCurrentEditor(it) {
    if (!it) { return; }
    syncDraftInputs(it);
    it.updatedAt = nowMs();
    if (editSession && editSession.itemId === it.id) {
      flushPendingDeleteAtts(editSession.pendingDeleteAtts);
      editSession = null;
    }
    ui.editorMode = 'read';
    ui.showLinkInput = false;
    ui.showEdTagInput = false;
    ui.inlineMoveTarget = undefined;
    ui.animateRightOnce = false;
    ui.modeSwapOnce = true;
    saveData();
    render();
    showToast('已保存');
  }

  function undoCurrentEditor(it) {
    if (!it) { return; }
    var sess = (editSession && editSession.itemId === it.id) ? editSession : null;
    if (!sess) {
      ui.editorMode = 'read';
      ui.animateRightOnce = false;
      ui.modeSwapOnce = true;
      render();
      return;
    }
    var dirty = isEditDirty(it, sess);
    if (sess.isNew) {
      var draftCopy = cloneItemFields(it);
      var draftId = it.id;
      var draftStarred = !!it.starred;
      var pv = sess.prevView;
      var addedIds = sess.addedAttIds.slice();
      data.items = data.items.filter(function (x) { return x.id !== draftId; });
      editSession = null;
      ui.editorMode = 'read';
      ui.showLinkInput = false;
      ui.showEdTagInput = false;
      ui.inlineMoveTarget = undefined;
      ui.animateRightOnce = true;
      if (pv && pv.scope === ui.scope) {
        ui.previewFolderId = pv.previewFolderId;
        ui.previewTag = pv.previewTag;
        ui.selectedId = (pv.selectedId && itemById(pv.selectedId)) ? pv.selectedId : null;
      } else {
        var rest = itemsInScope(ui.scope);
        ui.selectedId = rest.length ? rest[0].id : null;
      }
      if (isMobileWidth()) {
        ui.mobileAnim = 'back';
        ui.mobileStep = (pv && pv.mobileStep === 'doc' && ui.selectedId) ? 'doc' : 'list';
      }
      render();
      if (!dirty) {
        purgeTempAttIds(addedIds);
      } else {
        scheduleTempAttCleanup(addedIds);
        showToast('已撤销', function () {
          clearTimeout(discardAttTimer);
          discardAttTimer = null;
          var restored = {
            id: draftId, folderId: draftCopy.folderId, starred: draftStarred, deletedAt: 0,
            title: draftCopy.title, body: draftCopy.body,
            attachments: draftCopy.attachments, links: draftCopy.links,
            tags: draftCopy.tags, createdAt: Number(it.createdAt || it.updatedAt) || nowMs(), updatedAt: nowMs()
          };
          data.items.unshift(restored);
          ui.previewFolderId = null;
          ui.previewTag = null;
          ui.selectedId = restored.id;
          ui.editorMode = 'edit';
          ui.mobileStep = 'doc';
          ui.animateRightOnce = true;
          beginEditSession(restored, true, pv);
          if (editSession) { editSession.addedAttIds = addedIds.slice(); }
          render();
        }, '恢复');
      }
      return;
    }

    var modCopy = cloneItemFields(it);
    var origSnap = sess.snap;
    var pendDel = sess.pendingDeleteAtts.slice();
    var addedEditIds = sess.addedAttIds.slice();
    it.title = origSnap.title;
    it.body = origSnap.body;
    it.folderId = origSnap.folderId;
    it.tags = origSnap.tags.slice();
    it.links = origSnap.links.slice();
    it.attachments = origSnap.attachments.slice();
    editSession = null;
    ui.editorMode = 'read';
    ui.showLinkInput = false;
    ui.showEdTagInput = false;
    ui.inlineMoveTarget = undefined;
    ui.animateRightOnce = true;
    render();
    if (!dirty) {
      purgeTempAttIds(addedEditIds);
    } else {
      scheduleTempAttCleanup(addedEditIds);
      showToast('已撤销修改', function () {
        clearTimeout(discardAttTimer);
        discardAttTimer = null;
        var target = itemById(it.id);
        if (!target) { return; }
        target.title = modCopy.title;
        target.body = modCopy.body;
        target.folderId = modCopy.folderId;
        target.pinned = !!modCopy.pinned;
        target.accent = String(modCopy.accent || '');
        target.tags = modCopy.tags.slice();
        target.links = modCopy.links.slice();
        target.attachments = modCopy.attachments.slice();
        ui.previewFolderId = null;
        ui.previewTag = null;
        ui.selectedId = target.id;
        ui.editorMode = 'edit';
        ui.mobileStep = 'doc';
        ui.animateRightOnce = true;
        editSession = {
          itemId: target.id,
          isNew: false,
          prevView: null,
          snap: origSnap,
          pendingDeleteAtts: pendDel,
          addedAttIds: addedEditIds
        };
        render();
      }, '恢复');
    }
  }

  function createSplitEntries(files, forceFolderId) {
    commitOrDiscardActiveEdit(true);
    var arr = [];
    for (var i = 0; i < files.length; i++) { arr.push(files[i]); }
    var targetFid = forceFolderId !== undefined
      ? forceFolderId
      : (ui.previewFolderId && ui.previewFolderId !== '__unfiled__'
        ? ui.previewFolderId
        : (ui.scope.indexOf('folder:') === 0 ? ui.scope.slice(7) : null));
    var idx = 0;
    function next() {
      if (idx >= arr.length) {
        saveData(); render(); showToast('已分别添加 ' + arr.length + ' 条');
        return Promise.resolve();
      }
      var f = arr[idx];
      var tsSplit = nowMs();
      var it = {
        id: newId('item'), folderId: targetFid, starred: ui.scope === 'smart:pin', deletedAt: 0,
        title: f.name || '未命名', body: '', attachments: [], links: [], tags: [], createdAt: tsSplit, updatedAt: tsSplit
      };
      data.items.unshift(it);
      ui.selectedId = it.id;
      return attachFilesToItem(it, [f]).then(function () { idx++; return next(); });
    }
    return next();
  }

  function handlePickedFiles(files, targetItem) {
    if (!files || !files.length) { return; }
    if (files.length >= 2 && (!targetItem || ui.previewFolderId || ui.previewTag)) {
      ui.multiFileModal = { files: files, targetFolderId: (ui.previewFolderId && ui.previewFolderId !== '__unfiled__') ? ui.previewFolderId : (ui.scope.indexOf('folder:') === 0 ? ui.scope.slice(7) : null) };
      render();
      return;
    }
    if (targetItem && !ui.previewFolderId && !ui.previewTag && (!isMobileWidth() || ui.mobileStep === 'doc')) {
      attachFilesToItem(targetItem, files).then(function (n) { showToast('已添加 ' + n + ' 个附件'); });
    } else if (files.length >= 2) {
      ui.multiFileModal = { files: files, targetFolderId: (ui.scope.indexOf('folder:') === 0 ? ui.scope.slice(7) : null) };
      render();
    } else {
      createNewEntry(files);
    }
  }

  /* ── 附件下载 / 打开 / 移除本地副本 ── */
  function downloadAttachment(att) {
    if (!att || att.downloading) { return; }
    if (!(window.AR && AR.Sync && AR.Sync.isPocketSyncEnabled && AR.Sync.isPocketSyncEnabled())) {
      showToast('未启用云同步');
      return;
    }
    att.downloading = true; att.dlPct = 5; render();
    var count = Math.max(1, Number(att.chunkCount) || 1);
    var idx = 0;
    function pullNext() {
      if (idx >= count) {
        att.downloading = false; att.dlPct = 100; att.localReady = true;
        if (att.kind === 'image') { refreshThumbUrl(att); }
        saveData(true);
        render();
        showToast('已下载到本地');
        return Promise.resolve();
      }
      return AR.Sync.pocketChunkPull(att.id, idx).then(function (u8) {
        if (!u8) { throw new Error('云端文件不完整'); }
        return idbPutChunk(att.id, idx, u8);
      }).then(function () {
        idx++;
        att.dlPct = Math.round((idx / count) * 100);
        render();
        return pullNext();
      });
    }
    pullNext().catch(function (err) {
      att.downloading = false; att.dlPct = 0; render();
      showToast('下载失败：' + ((err && err.message) || '网络异常'));
    });
  }

  function openAttachment(att) {
    if (!att) { return; }
    if (!att.localReady) { downloadAttachment(att); return; }
    assembleLocalBlob(att).then(function (blob) {
      if (window.AR && AR.Bridge && AR.Bridge.saveBinaryBlob) {
        return AR.Bridge.saveBinaryBlob(att.name, blob, 'open', att.mime);
      }
    }).catch(function (err) {
      showToast((err && err.message) || '无法打开附件');
    });
  }

  function removeLocalAttachment(att) {
    if (!att) { return; }
    if (blobUrlCache[att.id]) {
      try { URL.revokeObjectURL(blobUrlCache[att.id]); } catch (e) { }
      delete blobUrlCache[att.id];
    }
    idbDeleteFileChunks(att.id).then(function () {
      att.localReady = false;
      saveData(true);
      render();
      showToast('已移除本地副本');
    });
  }

  /* ── 合并与云同步 ── */
  function mergeRecordsById(localArr, remoteArr, tombLocal, tombRemote) {
    var map = {};
    var i, x;
    for (i = 0; i < (localArr || []).length; i++) {
      x = localArr[i];
      if (x && x.id) { map[x.id] = x; }
    }
    for (i = 0; i < (remoteArr || []).length; i++) {
      x = remoteArr[i];
      if (!x || !x.id) { continue; }
      var ex = map[x.id];
      if (!ex) {
        map[x.id] = x;
      } else {
        var cEx = Number(ex.createdAt) || 0;
        var cX = Number(x.createdAt) || 0;
        var mergedCreated = (cEx && cX) ? Math.min(cEx, cX) : (cEx || cX || 0);
        var win = (Number(x.updatedAt) || 0) > (Number(ex.updatedAt) || 0) ? x : ex;
        if (mergedCreated && !win.createdAt) { win.createdAt = mergedCreated; }
        else if (mergedCreated && Number(win.createdAt) > mergedCreated) { win.createdAt = mergedCreated; }
        map[x.id] = win;
      }
    }
    var out = [];
    var tomb = {};
    var k;
    for (k in tombLocal) { if (tombLocal.hasOwnProperty(k)) { tomb[k] = Number(tombLocal[k]) || 0; } }
    for (k in tombRemote) { if (tombRemote.hasOwnProperty(k)) { tomb[k] = Math.max(tomb[k] || 0, Number(tombRemote[k]) || 0); } }
    for (k in map) {
      if (!map.hasOwnProperty(k)) { continue; }
      var item = map[k];
      if (tomb[k] && tomb[k] >= (Number(item.updatedAt) || 0)) { continue; }
      out.push(item);
    }
    return { list: out, tomb: tomb };
  }

  function mergePocketState(localD, remoteD) {
    if (!remoteD || typeof remoteD !== 'object') { return localD; }
    var mFolders = mergeRecordsById(localD.folders, remoteD.folders, localD.deletedFolders, remoteD.deletedFolders);
    var mItems = mergeRecordsById(localD.items, remoteD.items, localD.deletedItems, remoteD.deletedItems);

    var tagMap = {};
    var i;
    for (i = 0; i < (localD.tagsPool || []).length; i++) { tagMap[localD.tagsPool[i]] = true; }
    for (i = 0; i < (remoteD.tagsPool || []).length; i++) { tagMap[remoteD.tagsPool[i]] = true; }
    for (i = 0; i < mItems.list.length; i++) {
      var ts = mItems.list[i].tags || [];
      for (var j = 0; j < ts.length; j++) { tagMap[ts[j]] = true; }
    }

    // 保留本机分片就绪状态
    var localAttMap = {};
    for (i = 0; i < (localD.items || []).length; i++) {
      var atts = localD.items[i].attachments || [];
      for (var a = 0; a < atts.length; a++) { localAttMap[atts[a].id] = atts[a]; }
    }
    for (i = 0; i < mItems.list.length; i++) {
      var ratts = mItems.list[i].attachments || [];
      for (var r = 0; r < ratts.length; r++) {
        var la = localAttMap[ratts[r].id];
        ratts[r].localReady = la ? !!la.localReady : false;
        ratts[r].downloading = false;
        ratts[r].dlPct = 0;
      }
    }

    var mergedTagMeta = {};
    var ltm = localD.tagMeta || {};
    var rtm = remoteD.tagMeta || {};
    var tk;
    for (tk in ltm) {
      if (Object.prototype.hasOwnProperty.call(ltm, tk) && ltm[tk]) {
        mergedTagMeta[tk] = { color: String(ltm[tk].color || ''), updatedAt: Number(ltm[tk].updatedAt) || 0 };
      }
    }
    for (tk in rtm) {
      if (Object.prototype.hasOwnProperty.call(rtm, tk) && rtm[tk]) {
        var rRec = rtm[tk], lRec = mergedTagMeta[tk];
        if (!lRec || (Number(rRec.updatedAt) || 0) > (Number(lRec.updatedAt) || 0)) {
          mergedTagMeta[tk] = { color: String(rRec.color || ''), updatedAt: Number(rRec.updatedAt) || 0 };
        }
      }
    }

    return {
      v: 1,
      rev: Math.max(localD.rev || 0, remoteD.rev || 0),
      lastSyncAt: nowMs(),
      folders: mFolders.list,
      items: mItems.list,
      tagsPool: Object.keys(tagMap),
      tagMeta: mergedTagMeta,
      deletedFolders: mFolders.tomb,
      deletedItems: mItems.tomb
    };
  }

  function pushPendingAttachments(onProg) {
    var pending = [];
    for (var i = 0; i < data.items.length; i++) {
      var it = data.items[i];
      if (it.deletedAt) { continue; }
      var atts = it.attachments || [];
      for (var j = 0; j < atts.length; j++) {
        if (atts[j].localReady && !atts[j].uploaded) { pending.push(atts[j]); }
      }
    }
    if (!pending.length) { return Promise.resolve(); }
    var pIdx = 0;
    function nextAtt() {
      if (pIdx >= pending.length) { return Promise.resolve(); }
      var att = pending[pIdx];
      var count = Math.max(1, Number(att.chunkCount) || 1);
      var cIdx = 0;
      function nextChunk() {
        if (cIdx >= count) { att.uploaded = true; pIdx++; return nextAtt(); }
        return idbGetChunk(att.id, cIdx).then(function (u8) {
          if (!u8) { cIdx++; return nextChunk(); }
          if (typeof onProg === 'function') { onProg('上传附件 ' + att.name); }
          return AR.Sync.pocketChunkPush(att.id, cIdx, u8).then(function () {
            cIdx++; return nextChunk();
          });
        });
      }
      return nextChunk();
    }
    return nextAtt();
  }

  function autoPullSmallAttachments() {
    var limitMb = Number(prefs.autoDownloadLimitMb);
    if (isNaN(limitMb)) { limitMb = 10; }
    if (limitMb <= 0) { return Promise.resolve(); }
    var limitBytes = limitMb * 1024 * 1024;
    var queue = [];
    for (var i = 0; i < data.items.length; i++) {
      var it = data.items[i];
      if (it.deletedAt) { continue; }
      var atts = it.attachments || [];
      for (var j = 0; j < atts.length; j++) {
        if (!atts[j].localReady && (Number(atts[j].sizeBytes) || 0) <= limitBytes) {
          queue.push(atts[j]);
        }
      }
    }
    if (!queue.length) { return Promise.resolve(); }
    var qIdx = 0;
    function nextAtt() {
      if (qIdx >= queue.length) { return Promise.resolve(); }
      var att = queue[qIdx++];
      var count = Math.max(1, Number(att.chunkCount) || 1);
      var cIdx = 0;
      function nextChunk() {
        if (cIdx >= count) { att.localReady = true; if (att.kind === 'image') { refreshThumbUrl(att); } return nextAtt(); }
        return AR.Sync.pocketChunkPull(att.id, cIdx).then(function (u8) {
          if (!u8) { return nextAtt(); }
          return idbPutChunk(att.id, cIdx, u8).then(function () { cIdx++; return nextChunk(); });
        }).catch(function () { return nextAtt(); });
      }
      return nextChunk();
    }
    return nextAtt();
  }

  function syncNow(onProg) {
    if (!isDevEnabled()) { return Promise.resolve({ skipped: true, reason: 'dev_off' }); }
    if (!(window.AR && AR.Sync && AR.Sync.isPocketSyncEnabled && AR.Sync.isPocketSyncEnabled())) {
      return Promise.resolve({ skipped: true, reason: 'sync_off' });
    }
    if (syncing) { return Promise.resolve({ skipped: true, reason: 'busy' }); }
    syncing = true;
    var tries = 0;
    function pushLoop() {
      return pushPendingAttachments(onProg).then(function () {
        var snapshot = {
          v: 1,
          folders: data.folders,
          items: data.items,
          tagsPool: data.tagsPool,
          tagMeta: data.tagMeta || {},
          deletedFolders: data.deletedFolders,
          deletedItems: data.deletedItems
        };
        return AR.Sync.blobPush('pocket', snapshot, data.rev || 0);
      }).then(function (res) {
        data.rev = res.rev;
        data.lastSyncAt = nowMs();
        return autoPullSmallAttachments().then(function () {
          saveData(true);
          return { ok: true, rev: data.rev };
        });
      }).catch(function (err) {
        if (err && err.code === 'CONFLICT' && tries < 3) {
          tries++;
          var env = err.remote && err.remote.envelope;
          if (env) {
            return AR.Sync.blobDecrypt('pocket', JSON.parse(env)).then(function (remData) {
              data = mergePocketState(data, remData);
              data.rev = Number(err.remote.rev) || data.rev;
              return pushLoop();
            });
          }
        }
        throw err;
      });
    }

    return AR.Sync.blobPull('pocket').then(function (pulled) {
      if (pulled && pulled.data) {
        data = mergePocketState(data, pulled.data);
        data.rev = Number(pulled.rev) || data.rev;
      } else if (pulled) {
        data.rev = Number(pulled.rev) || 0;
      }
      return pushLoop();
    }).then(function (out) {
      syncing = false;
      if (isOpenFlag) { render(); showToast('已同步'); }
      return out;
    }, function (err) {
      syncing = false;
      if (isOpenFlag) { render(); showToast('同步失败'); }
      throw err;
    });
  }

  /* ── 渲染视图（严格对齐 Demo） ── */
  function renderSidebarHtml() {
    var active = data.items.filter(function (i) { return !i.deletedAt && (ui.privUnlocked || !(i.folderId && isFolderPrivate(i.folderId))); });
    var smart = [
      { sc: 'smart:all', ic: 'all', lbl: '总览', cnt: active.length },
      { sc: 'smart:timeline', ic: 'timeline', lbl: '时间轴', cnt: active.length },
      { sc: 'smart:pin', ic: 'star', lbl: '星标', cnt: active.filter(function (x) { return !!x.starred; }).length },
      { sc: 'smart:local', ic: 'local', lbl: '已下载', cnt: active.filter(function (x) { return itemLocalReady(x); }).length },
      { sc: 'smart:trash', ic: 'trash', lbl: '回收站', cnt: data.items.filter(function (x) { return !!x.deletedAt; }).length }
    ];

    function buildBranch(pid, depth) {
      return childFolders(pid).map(function (f) {
        var kids = childFolders(f.id);
        var exp = !!ui.expandedFolders[f.id];
        var st = folderStats(f.id);
        var lk = f.priv ? uiIcon(ui.privUnlocked ? 'unlock' : 'lock', 12, ui.privUnlocked ? 'var(--pk-a3)' : 'var(--pk-mid)') : '';
        var row = '<div class="pk-tree-row" style="padding-left:' + (depth * 13) + 'px;" data-ctx-kind="folder" data-ctx-id="' + esc(f.id) + '">' +
          (kids.length
            ? '<button type="button" class="pk-tree-exp' + (exp ? ' open' : '') + '" data-exp="' + esc(f.id) + '">' + uiIcon('chevronRight', 11) + '</button>'
            : '<span style="width:18px;flex:0 0 18px;"></span>') +
          '<button type="button" class="pk-nav-btn ' + (ui.scope === 'folder:' + f.id ? 'on' : '') + '" data-nav="folder:' + esc(f.id) + '" style="padding-left:5px;">' +
            uiIcon(folderIconKey(f), 14, f.spine || '#8DC6CD') +
            '<span class="nm">' + esc(f.name) + '</span>' + lk +
            '<span class="cnt">' + st.count + '</span>' +
          '</button>' +
        '</div>';
        if (kids.length) {
          row += '<div class="pk-tree-kids' + (exp ? ' open' : '') + '" data-kids-of="' + esc(f.id) + '">' + buildBranch(f.id, depth + 1) + '</div>';
        }
        return row;
      }).join('');
    }

    var tags = tagStats();
    var tagsBodyHtml = '';
    if (ui.showSideTagInput) {
      tagsBodyHtml += '<div style="display:flex;gap:4px;padding:2px 6px 6px;">' +
        '<input type="text" class="pk-inp" id="pkSideTagInp" placeholder="标签名" style="flex:1 1 auto;min-width:0;padding:4px 7px;font-size:12px;">' +
        '<button type="button" class="pk-txt-btn on" id="pkBtnSideTagOk">确定</button>' +
      '</div>';
    }
    if (!tags.length) {
      tagsBodyHtml += '<div class="pk-tag-empty">无标签</div>';
    } else if (ui.tagManageMode) {
      tagsBodyHtml += tags.map(function (t) {
        var tCol = t.color || 'var(--pk-soft)';
        return '<div class="pk-tag-manage-row">' +
          '<button type="button" class="pk-tag-col-dot" data-tag-edit="' + esc(t.name) + '" title="编辑名称与颜色" style="background:' + esc(tCol) + ';"></button>' +
          '<input type="text" data-tag-rename="' + esc(t.name) + '" value="' + esc(t.name) + '">' +
          '<button type="button" class="pk-icon-btn" data-tag-del="' + esc(t.name) + '" title="删除" style="width:24px;height:24px;color:var(--pk-danger);">' + uiIcon('close', 13) + '</button>' +
        '</div>';
      }).join('');
    } else {
      tagsBodyHtml += tags.map(function (t) {
        var tDot = t.color ? ('<span class="pk-tag-dot" style="background:' + esc(t.color) + ';"></span>') : '<span style="color:var(--pk-soft);font-weight:600;">#</span>';
        return '<button type="button" class="pk-nav-btn ' + (ui.scope === 'tag:' + t.name ? 'on' : '') + '" data-nav="tag:' + esc(t.name) + '" data-ctx-kind="tag" data-ctx-id="' + esc(t.name) + '">' +
          tDot + '<span class="nm">' + esc(t.name) + '</span>' +
          '<span class="cnt">' + t.count + '</span>' +
        '</button>';
      }).join('');
    }

    var localCnt = data.items.filter(function (x) { return !x.deletedAt && itemLocalReady(x); }).length;
    var syncTxt = syncing ? '同步中…' : (data.lastSyncAt ? fmtTimeShort(data.lastSyncAt) + ' 已同步' : '本地就绪');

    return '<div class="pk-side-hd">' +
        '<div class="pk-side-hd-l">' +
          '<button type="button" class="pk-icon-btn" id="pkBtnCloseSpace" title="退出 Pocket">' + uiIcon('back', 16) + '</button>' +
          '<b>Pocket</b>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:4px;">' +
          '<button type="button" class="pk-icon-btn" data-open-cmd="1" title="搜索">' + uiIcon('search', 15) + '</button>' +
          '<button type="button" class="pk-icon-btn pk-fold-only" id="pkBtnCloseDrawer" title="收起目录">' + uiIcon('close', 15) + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="pk-side-scroll">' +
        '<div>' + smart.map(function (d) {
          return '<button type="button" class="pk-nav-btn ' + (ui.scope === d.sc ? 'on' : '') + '" data-nav="' + d.sc + '">' +
            uiIcon(d.ic, 14) + '<span class="nm">' + d.lbl + '</span><span class="cnt">' + d.cnt + '</span></button>';
        }).join('') + '</div>' +
        '<div><div class="pk-side-sec-hd"><span>文件夹</span><button type="button" class="pk-icon-btn" data-new-folder="" title="新建文件夹" style="width:24px;height:24px;">' + uiIcon('folderPlus', 14) + '</button></div>' +
          buildBranch(null, 0) +
        '</div>' +
        '<div>' +
          '<div class="pk-side-sec-hd"><span>标签</span><div class="pk-side-sec-acts">' +
            (tags.length ? '<button type="button" class="pk-txt-btn ' + (ui.tagManageMode ? 'on' : '') + '" id="pkBtnTagManage">' + (ui.tagManageMode ? '完成' : '管理') + '</button>' : '') +
            '<button type="button" class="pk-icon-btn" id="pkBtnSideTagAdd" title="添加标签" style="width:24px;height:24px;">' + uiIcon('plus', 14) + '</button>' +
          '</div></div>' +
          tagsBodyHtml +
        '</div>' +
      '</div>' +
      '<div class="pk-side-ft">' +
        '<span style="display:inline-flex;align-items:center;gap:5px;">' + uiIcon('cloudCheck', 13, 'var(--pk-a3)') + '<span>' + esc(syncTxt) + ' · ' + localCnt + ' 本地</span></span>' +
        '<button type="button" class="pk-icon-btn" data-sync="1" title="同步" style="width:24px;height:24px;">' + uiIcon('refresh', 13) + '</button>' +
      '</div>';
  }

  function renderFolderRowHtml(f, active, delayIdx) {
    var lk = f.priv ? uiIcon(ui.privUnlocked ? 'unlock' : 'lock', 13, ui.privUnlocked ? 'var(--pk-a3)' : 'var(--pk-mid)') : '';
    var animCls = ui.animateRowsOnce ? ' pk-row-in' : '';
    var dly = ui.animateRowsOnce ? (' style="--pk-d:' + Math.min(delayIdx || 0, 5) * 14 + 'ms;"') : '';
    return '<div class="pk-mid-row folder-row' + (active ? ' on' : '') + animCls + '"' + dly + ' data-mid-folder="' + esc(f.id) + '" data-flip-id="folder:' + esc(f.id) + '" data-ctx-kind="folder" data-ctx-id="' + esc(f.id) + '" role="button" tabindex="0">' +
      '<span class="spine" style="background:' + esc(f.spine || '#8DC6CD') + ';"></span>' +
      uiIcon(folderIconKey(f), 22, f.spine || '#8DC6CD') +
      '<div class="rm-main">' +
        '<div class="rm-title"><span class="t">' + esc(f.name) + '</span>' + lk + '</div>' +
        '<div class="rm-ex">' + folderSubLabel(f.id) + '</div>' +
      '</div>' +
      '<button type="button" class="pk-drill-btn" data-drill-folder="' + esc(f.id) + '" title="打开">' + uiIcon('chevronRight', 15) + '</button>' +
    '</div>';
  }

  function renderItemRowHtml(it, active, delayIdx) {
    var bm = itemBadgeMeta(it);
    var local = itemLocalReady(it);
    var attCnt = (it.attachments || []).length;
    var ex = stripMd(it.body);
    var animCls = ui.animateRowsOnce ? ' pk-row-in' : '';
    var acc = it.accent ? String(it.accent) : '';
    var styleParts = [];
    if (ui.animateRowsOnce) { styleParts.push('--pk-d:' + Math.min(delayIdx || 0, 5) * 14 + 'ms'); }
    if (acc) { styleParts.push('box-shadow:inset 3px 0 0 ' + acc); }
    var styleAttr = styleParts.length ? (' style="' + styleParts.join(';') + ';"') : '';
    var tagPills = (it.tags && it.tags.length)
      ? '<div class="pk-row-tags">' + it.tags.slice(0, 3).map(function (tn) {
          return '<span class="pk-mini-tag"' + tagChipStyleAttr(tn, false) + '>#' + esc(tn) + '</span>';
        }).join('') + (it.tags.length > 3 ? '<span class="pk-mini-tag">+' + (it.tags.length - 3) + '</span>' : '') + '</div>'
      : '';
    return '<button type="button" class="pk-mid-row' + (active ? ' on' : '') + (it.pinned ? ' is-pinned' : '') + animCls + '"' + styleAttr + ' data-pick-item="' + esc(it.id) + '" data-flip-id="item:' + esc(it.id) + '" data-ctx-kind="item" data-ctx-id="' + esc(it.id) + '">' +
      fileFormatIcon(bm, 18) +
      '<div class="rm-main">' +
        '<div class="rm-title">' +
          (it.pinned ? uiIcon('pinFill', 11, 'var(--pk-a1-ink)') : '') +
          '<span class="t">' + esc(it.title || '未命名') + '</span>' +
          (it.starred ? uiIcon('starFill', 11, 'var(--pk-amber)') : '') +
        '</div>' +
        (ex || attCnt ? '<div class="rm-ex">' + esc(ex || (attCnt + ' 附件')) + '</div>' : '') +
        tagPills +
        '<div class="rm-ft">' +
          '<span>' + esc(fmtTimeShort(it.updatedAt)) + (attCnt > 1 ? ' · ' + attCnt + ' 附件' : '') + '</span>' +
          '<span class="pk-dot ' + (local ? 'local' : 'cloud') + '">' + (local ? '已下载' : '仅云端') + '</span>' +
        '</div>' +
      '</div>' +
    '</button>';
  }

  /* ── D1 连枝聚焦轨时间轴 ── */
  var TL_LIGHT_MAP = {
    '#8dc6cd': '#287e8a',
    '#6a9bcc': '#2f6096',
    '#c78b42': '#985d14',
    '#788c5d': '#49612f',
    '#b07cc6': '#77428f',
    '#d97b6c': '#ae4334',
    '#6fb38a': '#33754f'
  };
  var tlFlipAnims = [];
  var tlFlipCleanup = null;

  function isDarkThemeNow() {
    return document.body && document.body.getAttribute('data-theme') === 'dark';
  }

  function timelineRailColor(hex) {
    var h = String(hex || '#8DC6CD').toLowerCase();
    if (isDarkThemeNow()) { return h; }
    if (TL_LIGHT_MAP[h]) { return TL_LIGHT_MAP[h]; }
    var m = h.match(/^#([0-9a-f]{6})$/);
    if (!m) { return '#287e8a'; }
    var n = parseInt(m[1], 16);
    var r = Math.max(20, Math.round(((n >> 16) & 255) * 0.68));
    var g = Math.max(20, Math.round(((n >> 8) & 255) * 0.68));
    var b = Math.max(20, Math.round((n & 255) * 0.68));
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function parseTimelineStamp(ms) {
    var d = new Date(Number(ms) || nowMs());
    var nowD = new Date();
    var todayKey = nowD.getFullYear() + '-' + pad2(nowD.getMonth() + 1) + '-' + pad2(nowD.getDate());
    var yestD = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate() - 1);
    var yestKey = yestD.getFullYear() + '-' + pad2(yestD.getMonth() + 1) + '-' + pad2(yestD.getDate());
    var y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
    var dayKey = y + '-' + pad2(m) + '-' + pad2(day);
    var dayLabel;
    if (dayKey === todayKey) { dayLabel = '今天 · ' + pad2(m) + '-' + pad2(day); }
    else if (dayKey === yestKey) { dayLabel = '昨天 · ' + pad2(m) + '-' + pad2(day); }
    else if (y === nowD.getFullYear()) { dayLabel = m + '月' + day + '日'; }
    else { dayLabel = y + '年' + m + '月' + day + '日'; }
    return {
      dayKey: dayKey,
      dayLabel: dayLabel,
      hm: pad2(d.getHours()) + ':' + pad2(d.getMinutes())
    };
  }

  function timelineFolderMeta(fid) {
    if (!fid) { return { id: '__unfiled__', name: '未归类', spine: '#788c5d' }; }
    var f = folderById(fid);
    if (!f) { return { id: '__unfiled__', name: '未归类', spine: '#788c5d' }; }
    return { id: f.id, name: f.name, spine: f.spine || '#8DC6CD' };
  }

  function allocateTimelineLanes(items) {
    var counts = {}, firstPos = {};
    items.forEach(function (it, idx) {
      var lk = it.folderId || '__unfiled__';
      counts[lk] = (counts[lk] || 0) + 1;
      if (firstPos[lk] === undefined) { firstPos[lk] = idx; }
    });
    var keys = Object.keys(counts).filter(function (k) { return k !== '__unfiled__'; });
    keys.sort(function (a, b) {
      if (counts[b] !== counts[a]) { return counts[b] - counts[a]; }
      return firstPos[a] - firstPos[b];
    });
    var maxDedicated = (keys.length <= 4 && !counts['__unfiled__']) ? keys.length : 4;
    var dedicated = keys.slice(0, maxDedicated);
    var hasOverflow = keys.length > maxDedicated || !!counts['__unfiled__'];
    var slots = dedicated.map(function (fid, idx) {
      var f = timelineFolderMeta(fid);
      return { slotKey: fid, matchIds: [fid], x: 12 + idx * 14, color: timelineRailColor(f.spine), overflow: false };
    });
    if (hasOverflow) {
      var rest = keys.slice(maxDedicated);
      if (counts['__unfiled__']) { rest.push('__unfiled__'); }
      slots.push({
        slotKey: '__overflow__',
        matchIds: rest,
        x: 12 + slots.length * 14,
        color: timelineRailColor('#788c5d'),
        overflow: true
      });
    }
    var laneOfFolder = {};
    slots.forEach(function (s, idx) {
      s.matchIds.forEach(function (mid) { laneOfFolder[mid] = idx; });
    });
    var firstIdx = [], lastIdx = [];
    slots.forEach(function () { firstIdx.push(-1); lastIdx.push(-1); });
    items.forEach(function (it, idx) {
      var si = laneOfFolder[it.folderId || '__unfiled__'];
      if (firstIdx[si] < 0) { firstIdx[si] = idx; }
      lastIdx[si] = idx;
    });
    return {
      slots: slots,
      laneOfFolder: laneOfFolder,
      firstIdx: firstIdx,
      lastIdx: lastIdx,
      svgW: Math.max(38, 12 + slots.length * 14 + 6)
    };
  }

  function applyTimelineSpotlight(folderKey) {
    var wrap = byId('pkTlWrap');
    if (!wrap) { return; }
    if (!folderKey) {
      wrap.classList.remove('hl-active');
      wrap.querySelectorAll('.is-hl').forEach(function (el) { el.classList.remove('is-hl'); });
      return;
    }
    wrap.classList.add('hl-active');
    wrap.querySelectorAll('.pk-tl-lane-el').forEach(function (el) {
      var list = (el.getAttribute('data-folders') || '').split(',');
      el.classList.toggle('is-hl', list.indexOf(folderKey) >= 0);
    });
    wrap.querySelectorAll('.pk-tl-row').forEach(function (el) {
      el.classList.toggle('is-hl', el.getAttribute('data-folder-key') === folderKey);
    });
  }

  function cancelTimelineFlip() {
    for (var i = 0; i < tlFlipAnims.length; i++) {
      try { tlFlipAnims[i].cancel(); } catch (e) {}
    }
    tlFlipAnims = [];
    if (tlFlipCleanup) {
      var fn = tlFlipCleanup;
      tlFlipCleanup = null;
      fn();
    }
  }

  function animateTimelineTransition(mutateFn) {
    cancelTimelineFlip();
    var oldWrap = byId('pkTlWrap');
    if (isReducedMotion() || !oldWrap || !oldWrap.animate) {
      mutateFn();
      render();
      return;
    }

    var prevFilter = ui.timelineLaneFilter || 'ALL';
    var rowSnap = {}, rowOrder = [];
    oldWrap.querySelectorAll('.pk-tl-row[data-row-id]').forEach(function (el) {
      var id = el.getAttribute('data-row-id');
      var r = el.getBoundingClientRect();
      var svgEl = el.querySelector('.pk-tl-svg');
      var sr = svgEl ? svgEl.getBoundingClientRect() : r;
      var cx = parseFloat(el.getAttribute('data-lane-x') || '12');
      var sw = parseFloat(el.getAttribute('data-svg-w') || '40');
      rowSnap[id] = {
        el: el, rect: r, top: r.top,
        laneAbsX: sr.left + cx, dotAbsY: r.top + 27,
        laneX: cx, svgW: sw, folderKey: el.getAttribute('data-folder-key')
      };
      rowOrder.push(id);
    });

    var daySnap = {}, dayOrder = [];
    oldWrap.querySelectorAll('.pk-tl-day[data-day-key]').forEach(function (el) {
      var dk = el.getAttribute('data-day-key');
      var r = el.getBoundingClientRect();
      daySnap[dk] = {
        el: el, rect: r, top: r.top,
        svgW: parseFloat(el.getAttribute('data-svg-w') || '40')
      };
      dayOrder.push(dk);
    });

    var oldRailSegs = [];
    oldWrap.querySelectorAll('.pk-tl-rail-line').forEach(function (ln) {
      var svg = ln.closest ? ln.closest('svg') : ln.parentNode;
      if (!svg) { return; }
      var sr = svg.getBoundingClientRect();
      var cs = getComputedStyle(ln);
      oldRailSegs.push({
        x1: sr.left + parseFloat(ln.getAttribute('x1') || '0'),
        y1: sr.top + parseFloat(ln.getAttribute('y1') || '0'),
        x2: sr.left + parseFloat(ln.getAttribute('x2') || '0'),
        y2: sr.top + parseFloat(ln.getAttribute('y2') || '0'),
        stroke: cs.stroke || ln.getAttribute('stroke') || '#8DC6CD',
        sw: cs.strokeWidth || '2',
        so: cs.strokeOpacity || '0.5',
        folders: (ln.getAttribute('data-folders') || '').split(',')
      });
    });

    mutateFn();
    render();

    var nextFilter = ui.timelineLaneFilter || 'ALL';
    var newWrap = byId('pkTlWrap');
    if (!newWrap) { return; }
    var wrapRect1 = newWrap.getBoundingClientRect();

    var bridgeFk = null;
    if (prevFilter === 'ALL' && nextFilter !== 'ALL') { bridgeFk = nextFilter; }
    else if (prevFilter !== 'ALL' && nextFilter === 'ALL') { bridgeFk = prevFilter; }

    var nextIds = {}, newRowMap = {};
    newWrap.querySelectorAll('.pk-tl-row[data-row-id]').forEach(function (el) {
      var id = el.getAttribute('data-row-id');
      nextIds[id] = true;
      newRowMap[id] = el;
    });
    var nextDays = {};
    newWrap.querySelectorAll('.pk-tl-day[data-day-key]').forEach(function (el) {
      nextDays[el.getAttribute('data-day-key')] = true;
    });

    var speed = motionSpeed();
    var ease = (window.AR && AR.Motion && AR.Motion.ease) ? AR.Motion.ease('emphasized') : 'cubic-bezier(.05,.70,.10,1)';
    var outEase = 'cubic-bezier(.32, .72, 0, 1)';
    var dur = Math.max(180, Math.round(340 / speed));
    var tempNodes = [], hiddenLines = [];

    function cleanupOverlays() {
      for (var ti = 0; ti < tempNodes.length; ti++) {
        if (tempNodes[ti] && tempNodes[ti].parentNode) { tempNodes[ti].parentNode.removeChild(tempNodes[ti]); }
      }
      tempNodes = [];
      for (var hi = 0; hi < hiddenLines.length; hi++) {
        if (hiddenLines[hi]) { hiddenLines[hi].classList.remove('is-bridged-hide'); }
      }
      hiddenLines = [];
    }
    tlFlipCleanup = cleanupOverlays;

    if (bridgeFk && prevFilter === 'ALL') {
      var unwantedParts = '';
      for (var si = 0; si < oldRailSegs.length; si++) {
        var sg = oldRailSegs[si];
        if (sg.folders.indexOf(bridgeFk) >= 0) { continue; }
        unwantedParts += '<line x1="' + (sg.x1 - wrapRect1.left).toFixed(1) + '" y1="' + (sg.y1 - wrapRect1.top).toFixed(1) +
          '" x2="' + (sg.x2 - wrapRect1.left).toFixed(1) + '" y2="' + (sg.y2 - wrapRect1.top).toFixed(1) +
          '" stroke="' + sg.stroke + '" stroke-width="' + sg.sw + '" stroke-opacity="' + sg.so + '"/>';
      }
      if (unwantedParts) {
        var ovSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        ovSvg.setAttribute('class', 'pk-tl-unwanted-overlay');
        ovSvg.innerHTML = unwantedParts;
        newWrap.insertBefore(ovSvg, newWrap.firstChild);
        tempNodes.push(ovSvg);
        var ovAnim = ovSvg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-out', fill: 'forwards' });
        tlFlipAnims.push(ovAnim);
        ovAnim.onfinish = function () { if (ovSvg.parentNode) { ovSvg.parentNode.removeChild(ovSvg); } };
      }
    }

    dayOrder.forEach(function (dk) {
      if (nextDays[dk]) { return; }
      var dRec = daySnap[dk];
      var dClone = dRec.el.cloneNode(true);
      stripCloneIds(dClone);
      dClone.classList.add('pk-tl-ghost-out');
      dClone.setAttribute('aria-hidden', 'true');
      dClone.querySelectorAll('.pk-tl-rail-line').forEach(function (ln) { if (ln.parentNode) { ln.parentNode.removeChild(ln); } });
      dClone.style.left = (dRec.rect.left - wrapRect1.left).toFixed(1) + 'px';
      dClone.style.top = (dRec.rect.top - wrapRect1.top).toFixed(1) + 'px';
      dClone.style.width = dRec.rect.width.toFixed(1) + 'px';
      dClone.style.height = dRec.rect.height.toFixed(1) + 'px';
      newWrap.insertBefore(dClone, newWrap.firstChild);
      tempNodes.push(dClone);
      var da = dClone.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-out', fill: 'forwards' });
      tlFlipAnims.push(da);
      da.onfinish = function () { if (dClone.parentNode) { dClone.parentNode.removeChild(dClone); } };
    });

    rowOrder.forEach(function (id) {
      if (nextIds[id]) { return; }
      var rec = rowSnap[id];
      var clone = rec.el.cloneNode(true);
      stripCloneIds(clone);
      clone.classList.add('pk-tl-ghost-out');
      clone.setAttribute('aria-hidden', 'true');
      clone.querySelectorAll('.pk-tl-rail-line').forEach(function (ln) { if (ln.parentNode) { ln.parentNode.removeChild(ln); } });
      clone.style.left = (rec.rect.left - wrapRect1.left).toFixed(1) + 'px';
      clone.style.top = (rec.rect.top - wrapRect1.top).toFixed(1) + 'px';
      clone.style.width = rec.rect.width.toFixed(1) + 'px';
      clone.style.height = rec.rect.height.toFixed(1) + 'px';
      newWrap.insertBefore(clone, newWrap.firstChild);
      tempNodes.push(clone);
      var ga = clone.animate([
        { opacity: 1, transform: 'translate3d(0,0,0)' },
        { opacity: 0, transform: 'translate3d(-10px,0,0)' }
      ], { duration: 165, easing: outEase, fill: 'forwards' });
      tlFlipAnims.push(ga);
      ga.onfinish = function () { if (clone.parentNode) { clone.parentNode.removeChild(clone); } };
    });

    var bridgeAnim = null;
    if (bridgeFk) {
      var bridgeIds = rowOrder.filter(function (id) {
        return nextIds[id] && rowSnap[id].folderKey === bridgeFk;
      });
      if (bridgeIds.length >= 2) {
        var oFirst = rowSnap[bridgeIds[0]];
        var oLast = rowSnap[bridgeIds[bridgeIds.length - 1]];
        var nFirstEl = newRowMap[bridgeIds[0]];
        var nLastEl = newRowMap[bridgeIds[bridgeIds.length - 1]];
        if (oFirst && oLast && nFirstEl && nLastEl) {
          var nFirstR = nFirstEl.getBoundingClientRect();
          var nLastR = nLastEl.getBoundingClientRect();
          var nFirstSvg = nFirstEl.querySelector('.pk-tl-svg');
          var nFirstSr = nFirstSvg ? nFirstSvg.getBoundingClientRect() : nFirstR;
          var nLaneX = parseFloat(nFirstEl.getAttribute('data-lane-x') || '12');

          var oldX = oFirst.laneAbsX, newX = nFirstSr.left + nLaneX;
          var oldY1 = oFirst.dotAbsY, oldY2 = oLast.dotAbsY;
          var newY1 = nFirstR.top + 27, newY2 = nLastR.top + 27;
          var oldH = Math.max(1, oldY2 - oldY1), newH = Math.max(1, newY2 - newY1);

          newWrap.querySelectorAll('.pk-tl-rail-line').forEach(function (ln) {
            var fs = (ln.getAttribute('data-folders') || '').split(',');
            if (fs.indexOf(bridgeFk) >= 0) {
              ln.classList.add('is-bridged-hide');
              hiddenLines.push(ln);
            }
          });

          var bf = timelineFolderMeta(bridgeFk === '__unfiled__' ? null : bridgeFk);
          var bw = isDarkThemeNow() ? 2.3 : 2.7;
          var bridgeEl = document.createElement('div');
          bridgeEl.className = 'pk-tl-target-bridge';
          bridgeEl.setAttribute('aria-hidden', 'true');
          bridgeEl.style.left = (newX - wrapRect1.left - bw / 2).toFixed(1) + 'px';
          bridgeEl.style.top = (newY1 - wrapRect1.top).toFixed(1) + 'px';
          bridgeEl.style.width = bw + 'px';
          bridgeEl.style.height = newH.toFixed(1) + 'px';
          bridgeEl.style.background = timelineRailColor(bf.spine);
          newWrap.insertBefore(bridgeEl, newWrap.firstChild);
          tempNodes.push(bridgeEl);

          bridgeAnim = bridgeEl.animate([
            { transform: 'translate3d(' + (oldX - newX).toFixed(1) + 'px,' + (oldY1 - newY1).toFixed(1) + 'px,0) scaleY(' + (oldH / newH).toFixed(5) + ')' },
            { transform: 'translate3d(0,0,0) scaleY(1)' }
          ], { duration: dur, easing: ease, fill: 'both' });
          tlFlipAnims.push(bridgeAnim);
        }
      }
    }

    newWrap.querySelectorAll('.pk-tl-day[data-day-key]').forEach(function (el) {
      var dk = el.getAttribute('data-day-key');
      var prevD = daySnap[dk];
      if (prevD) {
        var dy = prevD.top - el.getBoundingClientRect().top;
        if (Math.abs(dy) > 0.5) {
          tlFlipAnims.push(el.animate([
            { transform: 'translate3d(0,' + dy.toFixed(1) + 'px,0)' },
            { transform: 'translate3d(0,0,0)' }
          ], { duration: dur, easing: ease, fill: 'both' }));
        }
        var newSw = parseFloat(el.getAttribute('data-svg-w') || '40');
        var dLbl = el.querySelector('.pk-tl-day-lbl');
        var dDx = prevD.svgW - newSw;
        if (dLbl && Math.abs(dDx) > 0.5) {
          tlFlipAnims.push(dLbl.animate([
            { transform: 'translate3d(' + dDx.toFixed(1) + 'px,0,0)' },
            { transform: 'translate3d(0,0,0)' }
          ], { duration: dur, easing: ease, fill: 'both' }));
        }
        if (bridgeFk && nextFilter === 'ALL') {
          el.querySelectorAll('.pk-tl-rail-line').forEach(function (ln) {
            var fs = (ln.getAttribute('data-folders') || '').split(',');
            if (fs.indexOf(bridgeFk) < 0) {
              tlFlipAnims.push(ln.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: 90, easing: 'ease-out', fill: 'both' }));
            }
          });
        }
      } else {
        tlFlipAnims.push(el.animate([
          { opacity: 0, transform: 'translate3d(0,-6px,0)' },
          { opacity: 1, transform: 'translate3d(0,0,0)' }
        ], { duration: 240, delay: 40, easing: ease, fill: 'both' }));
      }
    });

    var enterIdx = 0;
    var watchAnim = bridgeAnim;
    newWrap.querySelectorAll('.pk-tl-row[data-row-id]').forEach(function (el) {
      var id = el.getAttribute('data-row-id');
      var prev = rowSnap[id];
      if (prev) {
        var newR = el.getBoundingClientRect();
        var dy = prev.top - newR.top;
        if (Math.abs(dy) > 0.5) {
          var ra = el.animate([
            { transform: 'translate3d(0,' + dy.toFixed(1) + 'px,0)' },
            { transform: 'translate3d(0,0,0)' }
          ], { duration: dur, easing: ease, fill: 'both' });
          tlFlipAnims.push(ra);
          if (!watchAnim) { watchAnim = ra; }
        }
        var newLaneX = parseFloat(el.getAttribute('data-lane-x') || '12');
        var dxLane = prev.laneX - newLaneX;
        var svgEl = el.querySelector('.pk-tl-svg');
        if (svgEl && Math.abs(dxLane) > 0.5) {
          var sa = svgEl.animate([
            { transform: 'translate3d(' + dxLane.toFixed(1) + 'px,0,0)' },
            { transform: 'translate3d(0,0,0)' }
          ], { duration: dur, easing: ease, fill: 'both' });
          tlFlipAnims.push(sa);
          if (!watchAnim) { watchAnim = sa; }
        }
        var newSvgW = parseFloat(el.getAttribute('data-svg-w') || '40');
        var dxBody = prev.svgW - newSvgW;
        var bodyBtn = el.querySelector('.pk-tl-body-btn');
        if (bodyBtn && Math.abs(dxBody) > 0.5) {
          tlFlipAnims.push(bodyBtn.animate([
            { transform: 'translate3d(' + dxBody.toFixed(1) + 'px,0,0)' },
            { transform: 'translate3d(0,0,0)' }
          ], { duration: dur, easing: ease, fill: 'both' }));
        }
        if (bridgeFk && nextFilter === 'ALL') {
          el.querySelectorAll('.pk-tl-rail-line').forEach(function (ln) {
            var fs = (ln.getAttribute('data-folders') || '').split(',');
            if (fs.indexOf(bridgeFk) < 0) {
              tlFlipAnims.push(ln.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: 90, easing: 'ease-out', fill: 'both' }));
            }
          });
        }
      } else {
        var dly = Math.min(enterIdx++, 8) * 16;
        var ea = el.animate([
          { opacity: 0, transform: 'translate3d(-10px,6px,0)' },
          { opacity: 1, transform: 'translate3d(0,0,0)' }
        ], { duration: 260, delay: dly, easing: ease, fill: 'both' });
        tlFlipAnims.push(ea);
        if (!watchAnim) { watchAnim = ea; }
      }
    });

    var settleDone = false;
    function finishAll() {
      if (settleDone) { return; }
      settleDone = true;
      for (var ai = 0; ai < tlFlipAnims.length; ai++) {
        try { tlFlipAnims[ai].onfinish = null; tlFlipAnims[ai].cancel(); } catch (e) { }
      }
      tlFlipAnims = [];
      if (tlFlipCleanup === cleanupOverlays) { tlFlipCleanup = null; }
      cleanupOverlays();
    }
    if (watchAnim) { watchAnim.onfinish = finishAll; }
    setTimeout(finishAll, dur + 80);

    var scroller = byId('pkMidScroll');
    if (scroller && nextFilter !== 'ALL') {
      try { scroller.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {}
    }
  }

  function renderTimelineBodyHtml(items) {
    var plan = allocateTimelineLanes(items);
    var svgW = plan.svgW;
    var rowH = 54, midY = 27;
    var lastDay = '';
    var rowsHtml = '';
    var selItem = itemById(ui.selectedId);
    var selFk = selItem ? (selItem.folderId || '__unfiled__') : null;
    var sortField = ui.timelineSort === 'updatedAt' ? 'updatedAt' : 'createdAt';

    items.forEach(function (it, idx) {
      var st = parseTimelineStamp(it[sortField] || it.updatedAt);
      var rawFk = it.folderId || '__unfiled__';
      var fm = timelineFolderMeta(it.folderId);
      var si = plan.laneOfFolder[rawFk];
      var slot = plan.slots[si];
      var on = ui.selectedId === it.id && !ui.previewFolderId && !ui.previewTag;
      var dotCol = timelineRailColor(fm.spine);
      var local = itemLocalReady(it);

      if (st.dayKey !== lastDay) {
        lastDay = st.dayKey;
        var daySvg = '';
        plan.slots.forEach(function (s, sIdx) {
          var fI = plan.firstIdx[sIdx], lI = plan.lastIdx[sIdx];
          if (fI >= 0 && fI < idx && lI >= idx) {
            var isSelSlot = selFk && s.matchIds.indexOf(selFk) >= 0;
            daySvg += '<line class="pk-tl-lane-el pk-tl-rail-line' + (isSelSlot ? ' is-sel-lane' : '') + '" data-folders="' + s.matchIds.join(',') + '" x1="' + s.x + '" y1="0" x2="' + s.x + '" y2="30" stroke="' + s.color + '"/>';
          }
        });
        rowsHtml += '<div class="pk-tl-day" data-day-key="' + st.dayKey + '" data-svg-w="' + svgW + '">' +
          '<svg class="pk-tl-svg" width="' + svgW + '" height="30" viewBox="0 0 ' + svgW + ' 30">' + daySvg + '</svg>' +
          '<div class="pk-tl-day-lbl"><span>' + esc(st.dayLabel) + '</span></div>' +
        '</div>';
      }

      var svgParts = '';
      plan.slots.forEach(function (s, sIdx) {
        var fI = plan.firstIdx[sIdx], lI = plan.lastIdx[sIdx];
        if (fI < 0 || idx < fI || idx > lI) { return; }
        var y1 = (idx === fI) ? midY : 0;
        var y2 = (idx === lI) ? midY : rowH;
        if (y2 <= y1) { return; }
        var isCur = sIdx === si;
        var isSelSlot = selFk && s.matchIds.indexOf(selFk) >= 0;
        var strokeCol = s.overflow ? timelineRailColor('#66635b') : s.color;
        svgParts += '<line class="pk-tl-lane-el pk-tl-rail-line' + (isCur ? ' is-cur' : '') + (isSelSlot ? ' is-sel-lane' : '') + '" data-folders="' + s.matchIds.join(',') + '" x1="' + s.x + '" y1="' + y1 + '" x2="' + s.x + '" y2="' + y2 + '" stroke="' + strokeCol + '"/>';
      });

      var cx = slot.x;
      var isSelLane = selFk === rawFk;
      svgParts += '<line class="pk-tl-lane-el pk-tl-twig-line' + (isSelLane ? ' is-sel-lane' : '') + '" data-folders="' + rawFk + '" x1="' + (cx + 5) + '" y1="' + midY + '" x2="' + svgW + '" y2="' + midY + '" stroke="' + dotCol + '"/>';
      if (on) {
        svgParts += '<circle class="pk-tl-lane-el" data-folders="' + rawFk + '" cx="' + cx + '" cy="' + midY + '" r="8.5" fill="' + dotCol + '" fill-opacity="0.16"/>';
      }
      svgParts += '<circle class="pk-tl-lane-el pk-tl-dot" data-folders="' + rawFk + '" cx="' + cx + '" cy="' + midY + '" r="' + (on ? '6.0' : '4.8') + '" fill="var(--pk-bg)" stroke="' + dotCol + '"/>';
      if (on) {
        svgParts += '<circle class="pk-tl-lane-el" data-folders="' + rawFk + '" cx="' + cx + '" cy="' + midY + '" r="2.4" fill="' + dotCol + '"/>';
      }

      var svg = '<svg class="pk-tl-svg" width="' + svgW + '" height="' + rowH + '" viewBox="0 0 ' + svgW + ' ' + rowH + '">' + svgParts + '</svg>';
      rowsHtml += '<div class="pk-tl-row' + (on ? ' on' : '') + '" data-row-id="' + esc(it.id) + '" data-folder-key="' + esc(rawFk) + '" data-lane-x="' + cx + '" data-svg-w="' + svgW + '">' +
        '<button type="button" class="pk-tl-rail-btn" data-tl-rail="' + esc(rawFk) + '" title="单击筛选「' + esc(fm.name) + '」，按住亮轨预览">' + svg + '</button>' +
        '<button type="button" class="pk-tl-body-btn" data-tl-item="' + esc(it.id) + '" data-ctx-kind="item" data-ctx-id="' + esc(it.id) + '">' +
          '<div class="pk-tl-title">' + (it.starred ? uiIcon('starFill', 11, 'var(--pk-amber)') + ' ' : '') + esc(it.title || '未命名') + '</div>' +
          '<div class="pk-tl-meta">' +
            '<span class="pk-tl-time">' + st.hm + '</span>' +
            '<span class="pk-tl-fpill"><i style="background:' + dotCol + ';"></i><span>' + esc(fm.name) + '</span></span>' +
            '<span class="pk-dot ' + (local ? 'local' : 'cloud') + '">' + fmtSize(itemTotalBytes(it)) + '</span>' +
          '</div>' +
        '</button>' +
      '</div>';
    });

    return '<div class="pk-tl-wrap" id="pkTlWrap">' + rowsHtml + '</div>';
  }

  function renderMidColumnHtml(hideHeader) {
    var isOverview = ui.scope === 'smart:all';
    var isTimeline = ui.scope === 'smart:timeline';
    var fid = ui.scope.indexOf('folder:') === 0 ? ui.scope.slice(7) : null;
    var q = (ui.midFilter || '').trim().toLowerCase();
    var bodyHtml = '';
    var rowIdx = 0;
    var tlLaneBarHtml = '';
    var tlFilterBannerHtml = '';

    if (isTimeline) {
      var tlAll = visibleItems().filter(function (it) {
        if (!q) { return true; }
        return (it.title + ' ' + (it.body || '') + ' ' + (it.tags || []).join(' ') + ' ' + folderPathStr(it.folderId)).toLowerCase().indexOf(q) >= 0;
      });
      var tlFolderIds = {};
      tlAll.forEach(function (it) { tlFolderIds[it.folderId || '__unfiled__'] = true; });
      var tlChips = [{ id: 'ALL', name: '全部', spine: 'var(--pk-a1)' }];
      data.folders.forEach(function (f) {
        if (tlFolderIds[f.id]) { tlChips.push({ id: f.id, name: f.name, spine: f.spine || '#8DC6CD' }); }
      });
      if (tlFolderIds['__unfiled__']) { tlChips.push({ id: '__unfiled__', name: '未归类', spine: '#788c5d' }); }

      var tlItems = tlAll.filter(function (it) {
        if (ui.timelineLaneFilter === 'ALL') { return true; }
        return (it.folderId || '__unfiled__') === ui.timelineLaneFilter;
      });
      if (tlChips.length > 2) {
        tlLaneBarHtml = '<div class="pk-tl-lanes">' + tlChips.map(function (c) {
          var col = c.id === 'ALL' ? 'var(--pk-a1)' : timelineRailColor(c.spine);
          return '<button type="button" class="pk-tl-chip' + (ui.timelineLaneFilter === c.id ? ' on' : '') + '" data-tl-lane="' + esc(c.id) + '">' +
            '<span class="pk-tl-chip-dot" style="background:' + col + ';"></span><span>' + esc(c.name) + '</span></button>';
        }).join('') + '</div>';
      }
      if (ui.timelineLaneFilter !== 'ALL') {
        var fMeta = timelineFolderMeta(ui.timelineLaneFilter === '__unfiled__' ? null : ui.timelineLaneFilter);
        tlFilterBannerHtml = '<button type="button" class="pk-tl-active-filter" id="pkBtnClearTlFilter">' +
          '<span style="display:inline-flex;align-items:center;gap:6px;"><span class="pk-tl-chip-dot" style="background:' + timelineRailColor(fMeta.spine) + ';"></span>已筛选：' + esc(fMeta.name) + '（' + tlItems.length + ' 项）</span>' +
          uiIcon('close', 13) +
        '</button>';
      }
      if (tlItems.length) {
        bodyHtml = renderTimelineBodyHtml(tlItems);
      } else if (!q && ui.timelineLaneFilter === 'ALL') {
        bodyHtml = '<div class="pk-empty"><div>暂无内容</div><div class="pk-empty-acts">' +
          '<button type="button" class="pk-act-btn primary" data-empty-new-item="1">' + uiIcon('filePlus', 13, '#fff') + '<span>添加内容</span></button>' +
        '</div></div>';
      } else {
        bodyHtml = '<div class="pk-empty">暂无匹配记录</div>';
      }
    } else if (isOverview && ui.overviewMode === 'folder' && !q) {
      var roots = childFolders(null);
      var unfiledCnt = itemsInScope('smart:unfiled').length;
      bodyHtml = '<div class="pk-mid-sec">文件夹 · ' + roots.length + '</div>' +
        roots.map(function (rf) { return renderFolderRowHtml(rf, ui.previewFolderId === rf.id, rowIdx++); }).join('') +
        (unfiledCnt ? '<div class="pk-mid-row folder-row' + (ui.previewFolderId === '__unfiled__' ? ' on' : '') + '" data-mid-unfiled="1" data-flip-id="folder:__unfiled__" role="button" tabindex="0">' +
          '<span class="spine" style="background:#788c5d;"></span>' +
          uiIcon('inbox', 21, 'var(--pk-a3)') +
          '<div class="rm-main"><div class="rm-title"><span class="t">未归类</span></div><div class="rm-ex">' + unfiledCnt + ' 项</div></div>' +
          '<button type="button" class="pk-drill-btn" data-drill-unfiled="1">' + uiIcon('chevronRight', 15) + '</button>' +
        '</div>' : '');
      if (!roots.length && !unfiledCnt) {
        bodyHtml = '<div class="pk-empty"><div>暂无内容</div><div class="pk-empty-acts">' +
          '<button type="button" class="pk-act-btn primary" data-empty-new-item="1">' + uiIcon('filePlus', 13, '#fff') + '<span>添加内容</span></button>' +
          '<button type="button" class="pk-act-btn" data-empty-new-folder="1">' + uiIcon('folderPlus', 13) + '<span>新建文件夹</span></button>' +
        '</div></div>';
      }
    } else if (isOverview && ui.overviewMode === 'tag' && !q) {
      var ts = tagStats();
      var untaggedCnt = itemsInScope('tag:__none__').length;
      bodyHtml = (ts.length ? '<div class="pk-mid-sec">标签 · ' + ts.length + '</div>' +
        ts.map(function (t) {
          var on = ui.previewTag === t.name;
          var tCol = t.color || 'var(--pk-a1-ink)';
          return '<button type="button" class="pk-mid-row folder-row' + (on ? ' on' : '') + '" data-mid-tag="' + esc(t.name) + '" data-ctx-kind="tag" data-ctx-id="' + esc(t.name) + '">' +
            uiIcon('tag', 19, tCol) +
            '<div class="rm-main"><div class="rm-title"><span class="t">#' + esc(t.name) + '</span></div><div class="rm-ex">' + t.count + ' 项</div></div>' +
            uiIcon('chevronRight', 15, 'var(--pk-soft)') +
          '</button>';
        }).join('') : '') +
        '<button type="button" class="pk-mid-row folder-row' + (ui.previewTag === '__none__' ? ' on' : '') + '" data-mid-tag="__none__">' +
          uiIcon('tag', 19, 'var(--pk-soft)') +
          '<div class="rm-main"><div class="rm-title"><span class="t">无标签</span></div><div class="rm-ex">' + untaggedCnt + ' 项</div></div>' +
          uiIcon('chevronRight', 15, 'var(--pk-soft)') +
        '</button>';
    } else {
      var subFolders = fid ? childFolders(fid) : [];
      var items = visibleItems().filter(function (it) {
        if (!q) { return true; }
        return (it.title + ' ' + (it.body || '') + ' ' + (it.tags || []).join(' ')).toLowerCase().indexOf(q) >= 0;
      });
      var subHtml = '';
      if (subFolders.length && !q) {
        subHtml = '<div class="pk-mid-sec">文件夹 · ' + subFolders.length + '</div>' +
          subFolders.map(function (sf) { return renderFolderRowHtml(sf, ui.previewFolderId === sf.id, rowIdx++); }).join('');
      }
      var itemHtml = '';
      if (items.length) {
        itemHtml = (subHtml ? '<div class="pk-mid-sec">文件 · ' + items.length + '</div>' : '') +
          items.map(function (it) {
            var active = !ui.previewFolderId && !ui.previewTag && ui.selectedId === it.id;
            return renderItemRowHtml(it, active, rowIdx++);
          }).join('');
      } else if (!subHtml) {
        if (!q && ui.scope !== 'smart:trash') {
          itemHtml = '<div class="pk-empty"><div>暂无内容</div><div class="pk-empty-acts">' +
            '<button type="button" class="pk-act-btn primary" data-empty-new-item="1">' + uiIcon('filePlus', 13, '#fff') + '<span>添加内容</span></button>' +
            ((ui.scope === 'smart:all' || fid) ? '<button type="button" class="pk-act-btn" data-empty-new-folder="1">' + uiIcon('folderPlus', 13) + '<span>新建文件夹</span></button>' : '') +
          '</div></div>';
        } else {
          itemHtml = '<div class="pk-empty">暂无内容</div>';
        }
      }
      bodyHtml = subHtml + itemHtml;
    }

    var canUp = !!fid || ui.scope.indexOf('tag:') === 0 || ui.scope === 'smart:unfiled';
    var drawerBtn = '<button type="button" class="pk-icon-btn pk-fold-only" id="pkBtnFoldDrawer" title="目录" aria-expanded="' + (ui.drawerOpen ? 'true' : 'false') + '">' + uiIcon('menu', 16) + '</button>';
    var backUpBtn = canUp ? '<button type="button" class="pk-icon-btn" id="pkBtnMidUp" title="返回上级">' + uiIcon('back', 16) + '</button>' : '';

    var ovIdx = ui.overviewMode === 'folder' ? 1 : (ui.overviewMode === 'tag' ? 2 : 0);
    var overviewSeg = isOverview
      ? '<div class="pk-seg-full" id="pkOvSeg">' +
          '<span class="pk-seg-pill" id="pkOvPill" style="transform:translateX(' + (prevOvIndex * 100) + '%);"></span>' +
          '<button type="button" data-ov="flat" class="' + (ui.overviewMode === 'flat' ? 'on' : '') + '">平铺</button>' +
          '<button type="button" data-ov="folder" class="' + (ui.overviewMode === 'folder' ? 'on' : '') + '">文件夹</button>' +
          '<button type="button" data-ov="tag" class="' + (ui.overviewMode === 'tag' ? 'on' : '') + '">标签</button>' +
        '</div>'
      : '';

    var tlSortSeg = isTimeline
      ? '<div class="pk-tl-sort">' +
          '<button type="button" class="' + (ui.timelineSort !== 'updatedAt' ? 'on' : '') + '" data-tl-sort="createdAt">提交时间</button>' +
          '<button type="button" class="' + (ui.timelineSort === 'updatedAt' ? 'on' : '') + '" data-tl-sort="updatedAt">更新时间</button>' +
        '</div>'
      : '';
    var showViewPrefs = !isTimeline && !(isOverview && (ui.overviewMode === 'folder' || ui.overviewMode === 'tag') && !q);
    var SORT_LABELS = { updated: '按更新', created: '按创建', name: '按名称', size: '按大小' };
    var viewPrefBar = showViewPrefs
      ? '<div class="pk-pref-bar">' +
          '<div class="pk-pref-sorts">' +
            '<button type="button" class="pk-pref-pill" id="pkBtnCycleSort" title="切换排序依据">' + uiIcon('sort', 12) + '<span>' + (SORT_LABELS[prefs.sortBy] || '按更新') + '</span></button>' +
            '<button type="button" class="pk-pref-pill" id="pkBtnFlipSort" title="切换升序 / 降序">' + (prefs.sortDir === 'asc' ? '升序 ↑' : '降序 ↓') + '</button>' +
          '</div>' +
          '<button type="button" class="pk-pref-pill pk-more-btn" id="pkBtnMoreMenu" title="更多操作" aria-label="更多操作">' + uiIcon('more', 14) + '</button>' +
        '</div>'
      : '';

    var headFid = scopeHeadFlipId();
    var topHtml;
    if (hideHeader) {
      if (isTimeline) {
        topHtml = '<div class="pk-mid-top">' +
          '<div class="pk-mid-top-row"><span style="font-size:11.5px;color:var(--pk-mid);">点击轨道可筛选 · 长按亮轨预览</span>' + tlSortSeg + '</div>' +
          tlLaneBarHtml + tlFilterBannerHtml +
          '<input type="text" class="pk-filter-inp" id="pkMidFilterInp" placeholder="筛选提交记录" value="' + esc(ui.midFilter) + '">' +
        '</div>';
      } else {
        topHtml = (overviewSeg || viewPrefBar) ? '<div class="pk-mid-top">' + overviewSeg + viewPrefBar + '</div>' : '';
      }
    } else {
      topHtml = '<div class="pk-mid-top">' +
        '<div class="pk-mid-top-row">' +
          '<div style="display:flex;align-items:center;gap:4px;min-width:0;">' + drawerBtn + backUpBtn + '<b' + (headFid ? (' data-flip-id="' + esc(headFid) + '"') : '') + '>' + esc(scopeTitle()) + '</b></div>' +
          (isTimeline ? tlSortSeg : '<div style="display:flex;align-items:center;gap:5px;flex:0 0 auto;">' +
            (fid ? '<button type="button" class="pk-icon-btn" id="pkBtnEditCurFolder" title="自定义当前文件夹">' + uiIcon('edit', 15) + '</button>' : '') +
            '<button type="button" class="pk-icon-btn" id="pkBtnMidSubNew" title="新建文件夹">' + uiIcon('folderPlus', 16) + '</button>' +
            '<button type="button" class="pk-icon-btn primary" id="pkBtnMidNew" title="添加">' + uiIcon('filePlus', 16, '#fff') + '</button>' +
          '</div>') +
        '</div>' +
        overviewSeg + tlLaneBarHtml + tlFilterBannerHtml + viewPrefBar +
        '<input type="text" class="pk-filter-inp" id="pkMidFilterInp" placeholder="' + (isTimeline ? '筛选提交记录' : '筛选') + '" value="' + esc(ui.midFilter) + '">' +
      '</div>';
    }

    var pullTxt = fid ? '下拉添加' : '下拉同步';
    return topHtml +
      '<div class="pk-mid-scroll" id="pkMidScroll" data-ov-idx="' + ovIdx + '">' +
        '<div class="pk-pullhint" id="pkPullHint">' + pullTxt + '</div>' +
        '<div class="pk-pull-inner" id="pkPullInner">' + bodyHtml + '</div>' +
      '</div>';
  }

  function renderFolderPreviewHtml(pid) {
    var animCls = ui.animateRightOnce ? ' pk-pane-in' : '';
    if (pid === '__unfiled__') {
      var listI = itemsInScope('smart:unfiled');
      return '<div class="pk-paper' + animCls + '">' +
        '<div class="pk-prev-head"><div><h2 data-flip-id="head:unfiled">' + uiIcon('inbox', 20, 'var(--pk-a3)') + '<span>未归类</span></h2></div>' +
        '<div style="display:flex;gap:6px;"><button type="button" class="btn-pill" id="pkBtnPrevEnterUnfiled">打开</button>' +
        '<button type="button" class="pk-btn-main" id="pkBtnPrevAddUnfiled">' + uiIcon('plus', 14, '#fff') + '<span>添加</span></button></div></div>' +
        (listI.length ? '<div class="pk-prev-sec">文件 (' + listI.length + ')</div>' +
          listI.map(function (it) {
            var bm = itemBadgeMeta(it), local = itemLocalReady(it), ex = stripMd(it.body);
            return '<button type="button" class="pk-prev-row" data-prev-open-unfiled="' + esc(it.id) + '" data-flip-id="item:' + esc(it.id) + '" data-ctx-kind="item" data-ctx-id="' + esc(it.id) + '">' +
              fileFormatIcon(bm, 20) +
              '<div class="pr-main"><div class="pr-title">' + (it.starred ? uiIcon('starFill', 12, 'var(--pk-amber)') : '') + '<span>' + esc(it.title || '未命名') + '</span></div>' +
              (ex ? '<div class="pr-ex">' + esc(ex) + '</div>' : '') + '</div>' +
              '<div class="pr-meta"><span class="pk-dot ' + (local ? 'local' : 'cloud') + '">' + fmtSize(itemTotalBytes(it)) + '</span></div>' +
            '</button>';
          }).join('') : '<div class="pk-empty">暂无内容</div>') +
      '</div>';
    }

    var sf = folderById(pid);
    if (!sf) { return '<div class="pk-empty">暂无内容</div>'; }
    var kids = childFolders(sf.id);
    var list = itemsInScope('folder:' + sf.id);

    var headHtml = '<div class="pk-prev-head">' +
        '<div><h2 data-flip-id="head:folder:' + esc(sf.id) + '">' + uiIcon(folderIconKey(sf), 20, sf.spine || '#8DC6CD') +
          '<span>' + esc(sf.name) + '</span></h2></div>' +
        '<div style="display:flex;align-items:center;gap:6px;">' +
          '<button type="button" class="pk-icon-btn" id="pkBtnPrevEditFolder" title="自定义文件夹">' + uiIcon('edit', 15) + '</button>' +
          '<button type="button" class="btn-pill" id="pkBtnPrevEnter">' + uiIcon(folderIconKey(sf), 13, sf.spine || '#8DC6CD') + '<span>打开</span></button>' +
          '<button type="button" class="pk-btn-main" id="pkBtnPrevAdd">' + uiIcon('plus', 14, '#fff') + '<span>添加</span></button>' +
        '</div>' +
      '</div>';

    var kidsHtml = kids.length ? '<div class="pk-prev-sec">文件夹 (' + kids.length + ')</div>' +
      kids.map(function (kf) {
        return '<button type="button" class="pk-prev-row is-folder" data-prev-go-folder="' + esc(kf.id) + '" data-flip-id="folder:' + esc(kf.id) + '" data-ctx-kind="folder" data-ctx-id="' + esc(kf.id) + '">' +
          '<span class="spine" style="background:' + esc(kf.spine || '#8DC6CD') + ';"></span>' +
          uiIcon(folderIconKey(kf), 22, kf.spine || '#8DC6CD') +
          '<div class="pr-main"><div class="pr-title"><span>' + esc(kf.name) + '</span></div>' +
            '<div class="pr-ex">' + folderSubLabel(kf.id) + '</div></div>' +
          '<div class="pr-meta">' + uiIcon('chevronRight', 15, 'var(--pk-soft)') + '</div>' +
        '</button>';
      }).join('') : '';

    var itemsHtml = list.length ? '<div class="pk-prev-sec">文件 (' + list.length + ')</div>' +
      list.map(function (it) {
        var bm = itemBadgeMeta(it), local = itemLocalReady(it), ex = stripMd(it.body);
        return '<button type="button" class="pk-prev-row" data-prev-open-item="' + esc(it.id) + '" data-folder-id="' + esc(sf.id) + '" data-flip-id="item:' + esc(it.id) + '" data-ctx-kind="item" data-ctx-id="' + esc(it.id) + '">' +
          fileFormatIcon(bm, 20) +
          '<div class="pr-main"><div class="pr-title">' + (it.starred ? uiIcon('starFill', 12, 'var(--pk-amber)') : '') +
            '<span>' + esc(it.title || '未命名') + '</span></div>' +
            (ex ? '<div class="pr-ex">' + esc(ex) + '</div>' : '') + '</div>' +
          '<div class="pr-meta"><span class="pk-dot ' + (local ? 'local' : 'cloud') + '">' + fmtSize(itemTotalBytes(it)) + '</span></div>' +
        '</button>';
      }).join('') : (!kids.length ? '<div class="pk-empty">暂无内容</div>' : '');

    return '<div class="pk-paper' + animCls + '">' + headHtml + kidsHtml + itemsHtml + '</div>';
  }

  function renderTagPreviewHtml(tname) {
    var animCls = ui.animateRightOnce ? ' pk-pane-in' : '';
    var list = itemsInScope('tag:' + tname);
    var label = tname === '__none__' ? '无标签' : ('#' + tname);
    return '<div class="pk-paper' + animCls + '">' +
      '<div class="pk-prev-head"><div><h2 data-flip-id="head:tag:' + esc(tname) + '">' + uiIcon('tag', 19, 'var(--pk-a1-ink)') + '<span>' + esc(label) + '</span></h2></div>' +
      '<button type="button" class="btn-pill" id="pkBtnPrevEnterTag">打开</button></div>' +
      (list.length ? '<div class="pk-prev-sec">文件 (' + list.length + ')</div>' +
        list.map(function (it) {
          var bm = itemBadgeMeta(it), local = itemLocalReady(it), ex = stripMd(it.body);
          return '<button type="button" class="pk-prev-row" data-prev-open-tag="' + esc(tname) + '" data-item-id="' + esc(it.id) + '" data-flip-id="item:' + esc(it.id) + '" data-ctx-kind="item" data-ctx-id="' + esc(it.id) + '">' +
            fileFormatIcon(bm, 20) +
            '<div class="pr-main"><div class="pr-title">' + (it.starred ? uiIcon('starFill', 12, 'var(--pk-amber)') : '') + '<span>' + esc(it.title || '未命名') + '</span></div>' +
            (ex ? '<div class="pr-ex">' + esc(ex) + '</div>' : '') + '</div>' +
            '<div class="pr-meta"><span>' + esc(folderPathStr(it.folderId)) + '</span><span class="pk-dot ' + (local ? 'local' : 'cloud') + '">' + fmtSize(itemTotalBytes(it)) + '</span></div>' +
          '</button>';
        }).join('') : '<div class="pk-empty">暂无内容</div>') +
    '</div>';
  }

  function renderEditorPaneHtml(it) {
    if (!it) { return '<div class="pk-empty">未选择条目</div>'; }
    var animCls = ui.animateRightOnce ? ' pk-pane-in' : (ui.modeSwapOnce ? ' pk-mode-swap' : '');
    var isEdit = ui.editorMode === 'edit';
    var atts = it.attachments || [];
    var lnks = it.links || [];
    var fObj = it.folderId ? folderById(it.folderId) : null;
    var dotColor = fObj ? (fObj.spine || '#8DC6CD') : 'var(--pk-a2)';

    var headAndMeta = (isEdit
      ? '<input type="text" class="pk-ed-title" id="pkEdTitle" placeholder="标题" value="' + esc(it.title) + '">'
      : '<h1 class="pk-read-title">' + esc(it.title || '未命名') + '</h1>') +
      '<div class="pk-ed-meta">' +
        '<button type="button" class="pk-loc-pill" id="pkBtnOpenMove">' +
          '<span class="pk-spine-dot" style="background:' + esc(dotColor) + ';"></span>' +
          '<span>' + esc(folderPathStr(it.folderId)) + '</span>' +
          '<span class="act">移动</span>' +
        '</button>' +
        '<span>' + esc(fmtTimeShort(it.updatedAt)) + '</span>' +
      '</div>';

    var mdBarHtml = (prefs.mdEnabled && prefs.mdToolbar)
      ? '<div class="md-bar" id="pkMdBar">' +
          '<button type="button" data-mdk="h2">H2</button>' +
          '<button type="button" data-mdk="bold"><b>B</b></button>' +
          '<button type="button" data-mdk="italic"><i>I</i></button>' +
          '<button type="button" data-mdk="hl">高亮</button>' +
          '<button type="button" data-mdk="code">代码</button>' +
          '<button type="button" data-mdk="quote">引用</button>' +
          '<button type="button" data-mdk="ul">列表</button>' +
          '<button type="button" data-mdk="hr">分割线</button>' +
        '</div>'
      : '';
    var readBodyHtml = !it.body
      ? '<p style="color:var(--pk-soft);">点击开始输入</p>'
      : (prefs.mdEnabled ? renderMdHtml(it.body) : ('<div class="pk-plain-body">' + esc(it.body).replace(/\n/g, '<br>') + '</div>'));
    var bodyZone = isEdit
      ? '<textarea class="pk-ed-body" id="pkEdBody" placeholder="正文…">' + esc(it.body) + '</textarea>' +
        '<div class="md-preview md-body" id="pkMdPrev" hidden></div>' +
        mdBarHtml
      : '<div class="md-body" id="pkReadMd">' + readBodyHtml + '</div>';

    var toolsZone = '<div class="pk-ed-tools">' +
      '<button type="button" class="pk-tool-btn" id="pkEdAddFileBtn">' + uiIcon('clip', 13) + '<span>添加文件</span></button>' +
      '<input type="file" id="pkEdFileIn" multiple style="display:none;">' +
      '<button type="button" class="pk-tool-btn" id="pkEdAddLinkBtn">' + uiIcon('link', 13) + '<span>添加链接</span></button>' +
      '<button type="button" class="pk-tool-btn' + (it.pinned ? ' on' : '') + '" id="pkEdPinBtn">' +
        uiIcon(it.pinned ? 'pinFill' : 'pin', 13, it.pinned ? 'var(--pk-a1-ink)' : '') +
        '<span>' + (it.pinned ? '已置顶' : '置顶') + '</span></button>' +
      '<button type="button" class="pk-tool-btn" id="pkEdAccentBtn">' +
        (it.accent
          ? '<span class="pk-spine-dot" style="background:' + esc(it.accent) + ';border-radius:50%;"></span><span>色标</span>'
          : (uiIcon('palette', 13) + '<span>色标</span>')) +
      '</button>' +
    '</div>';

    var attHtml = atts.length ? '<div class="pk-ed-section"><div class="pk-ed-sec-hd"><span>附件 (' + atts.length + ')</span></div>' +
      atts.map(function (a, idx) {
        if (a.kind === 'image' && a.localReady && !blobUrlCache[a.id]) { refreshThumbUrl(a); }
        var thumbSrc = blobUrlCache[a.id] || '';
        var icon = a.kind === 'image' && thumbSrc
          ? '<img class="pk-att-thumb" data-att-thumb="' + esc(a.id) + '" src="' + esc(thumbSrc) + '" alt="">'
          : (a.kind === 'image'
            ? '<img class="pk-att-thumb" data-att-thumb="' + esc(a.id) + '" alt="">'
            : fileFormatIcon(a, 24));
        var st = a.downloading ? ('正在下载 ' + a.dlPct + '%') : (a.localReady ? '已下载' : '仅云端');
        var actBtn = a.localReady
          ? '<button type="button" class="pk-tool-btn" data-att-open="' + idx + '">' + uiIcon('openFile', 12) + '<span>打开</span></button>' +
            '<button type="button" class="pk-tool-btn" data-att-rmlocal="' + idx + '">移除本地</button>'
          : '<button type="button" class="pk-tool-btn" data-att-dl="' + idx + '" style="border-color:var(--pk-a1);color:var(--pk-a1-ink);">' + uiIcon('download', 12) + '<span>下载到本地</span></button>';
        return '<div class="pk-att-line">' + icon +
          '<div class="pk-att-info"><b>' + esc(a.name) + '</b><span>' + fmtSize(a.sizeBytes) + ' · ' + st + '</span>' +
          (a.downloading ? '<div class="pk-prog"><i style="width:' + a.dlPct + '%;"></i></div>' : '') + '</div>' +
          actBtn +
          (isEdit ? '<button type="button" class="pk-icon-btn" data-att-del="' + idx + '" title="删除">' + uiIcon('close', 14) + '</button>' : '') +
        '</div>';
      }).join('') + '</div>' : '';

    var lnkHtml = (ui.showLinkInput || lnks.length) ? '<div class="pk-ed-section"><div class="pk-ed-sec-hd"><span>链接' + (lnks.length ? ' (' + lnks.length + ')' : '') + '</span></div>' +
      (ui.showLinkInput ? '<div class="pk-link-inline">' +
        '<input type="text" class="pk-inp" id="pkEdLnkUrl" placeholder="https://..." style="flex:2 1 180px;">' +
        '<input type="text" class="pk-inp" id="pkEdLnkTitle" placeholder="名称" style="flex:1 1 110px;">' +
        '<button type="button" class="btn-pill on" id="pkBtnEdLnkOk">添加</button>' +
        '<button type="button" class="btn-pill" id="pkBtnEdLnkCancel">取消</button>' +
      '</div>' : '') +
      lnks.map(function (l, idx) {
        return '<div class="pk-att-line">' + uiIcon('link', 17, 'var(--pk-a2)') +
          '<div class="pk-att-info"><b>' + esc(l.title || l.url) + '</b><span>' + esc(l.url) + '</span></div>' +
          '<button type="button" class="pk-tool-btn" data-lnk-open="' + idx + '">' + uiIcon('external', 12) + '<span>打开</span></button>' +
          (isEdit ? '<button type="button" class="pk-icon-btn" data-lnk-del="' + idx + '">' + uiIcon('close', 14) + '</button>' : '') +
        '</div>';
      }).join('') + '</div>' : '';

    var pool = tagStats();
    var tagsHtml = '<div class="pk-ed-section"><div class="pk-ed-sec-hd"><span>标签</span></div>' +
      '<div class="pk-chips">' +
        pool.map(function (t) {
          var on = (it.tags || []).indexOf(t.name) >= 0;
          var dotHtml = t.color ? ('<span class="pk-tag-dot" style="background:' + esc(t.color) + ';"></span>') : '';
          return '<button type="button" class="' + (on ? 'on' : '') + '" data-ed-tag="' + esc(t.name) + '"' + tagChipStyleAttr(t.name, on) + '>' + dotHtml + '#' + esc(t.name) + '</button>';
        }).join('') +
        '<button type="button" class="dashed" id="pkBtnEdAddTag">' + uiIcon('plus', 11) + '<span>标签</span></button>' +
      '</div>' +
      (ui.showEdTagInput ? '<div style="display:flex;gap:6px;margin-top:8px;"><input type="text" class="pk-inp" id="pkEdTagInp" placeholder="标签名">' +
        '<button type="button" class="btn-pill on" id="pkBtnEdTagOk">添加</button></div>' : '') +
    '</div>';

    var curLoc = it.folderId || null;
    var pickLoc = ui.inlineMoveTarget !== undefined ? ui.inlineMoveTarget : curLoc;
    var hasLocPending = ui.inlineMoveTarget !== undefined && (pickLoc || null) !== curLoc;
    var locHtml = '<div class="pk-ed-section"><div class="pk-ed-sec-hd"><span>所在位置</span><span>' + esc(folderPathStr(curLoc)) + '</span></div>' +
      buildLocationTreeBoxHtml(it, pickLoc, 'inline') +
      (hasLocPending
        ? '<div class="pk-inline-move-bar" id="pkInlineMoveBar">' +
            '<div class="pk-inline-move-diff"><span>' + esc(folderPathStr(curLoc)) + '</span>' +
              uiIcon('chevronRight', 12) + '<b>' + esc(folderPathStr(pickLoc)) + '</b></div>' +
            '<div style="display:flex;gap:6px;margin-left:auto;">' +
              '<button type="button" class="btn-pill" id="pkBtnInlineMvCancel">取消</button>' +
              '<button type="button" class="btn-pill on" id="pkBtnInlineMvOk">确认移动</button>' +
            '</div>' +
          '</div>'
        : '') +
    '</div>';

    return '<div class="pk-paper' + (isEdit ? ' is-editing' : '') + animCls + '" data-ctx-kind="item" data-ctx-id="' + esc(it.id) + '">' +
      headAndMeta + bodyZone + toolsZone + attHtml + lnkHtml + tagsHtml + locHtml +
    '</div>';
  }

  function renderTopBarHtml(mode, isMobView) {
    var curItem = itemById(ui.selectedId);
    var prevFolder = ui.previewFolderId ? (ui.previewFolderId === '__unfiled__' ? { id: '__unfiled__', name: '未归类' } : folderById(ui.previewFolderId)) : null;
    var leftHtml = '', rightHtml = '';

    if (isMobView) {
      if (mode === 'list') {
        var showMobBack = ui.scope !== 'smart:all';
        leftHtml = '<button type="button" class="pk-icon-btn" id="pkBtnFoldDrawer" title="目录" aria-expanded="' + (ui.drawerOpen ? 'true' : 'false') + '">' + uiIcon('menu', 16) + '</button>' +
          (showMobBack ? '<button type="button" class="pk-icon-btn" id="pkBtnMobBack" title="返回">' + uiIcon('back', 18) + '</button>' : '') +
          '<span style="font-family:var(--font-serif);font-size:16px;font-weight:700;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(scopeTitle()) + '</span>';
        rightHtml = '<button type="button" class="pk-icon-btn" id="pkBtnTopCmd" title="搜索">' + uiIcon('search', 16) + '</button>' +
          '<button type="button" class="pk-icon-btn" id="pkBtnMobFolderNew" title="新建文件夹">' + uiIcon('folderPlus', 16) + '</button>';
      } else {
        leftHtml = '<button type="button" class="pk-icon-btn" id="pkBtnFoldDrawer" title="目录" aria-expanded="' + (ui.drawerOpen ? 'true' : 'false') + '">' + uiIcon('menu', 16) + '</button>' +
          '<button type="button" class="pk-icon-btn" id="pkBtnMobBack" title="返回">' + uiIcon('back', 18) + '</button>';
      }
    } else {
      if (prevFolder) {
        if (prevFolder.id === '__unfiled__') {
          leftHtml = '<div class="pk-crumb"><span class="cur">未归类</span></div>';
        } else {
          var pPath = folderPath(prevFolder.id);
          leftHtml = '<div class="pk-crumb">' + pPath.map(function (f, idx) {
            return (idx > 0 ? uiIcon('chevronRight', 11, 'var(--pk-soft)') : '') +
              '<span class="' + (idx === pPath.length - 1 ? 'cur' : '') + '">' + esc(f.name) + '</span>';
          }).join('') + '</div>';
        }
      } else if (ui.previewTag) {
        leftHtml = '<div class="pk-crumb"><span class="cur">' + esc(ui.previewTag === '__none__' ? '无标签' : ('#' + ui.previewTag)) + '</span></div>';
      } else if (curItem) {
        leftHtml = '<div class="pk-crumb"><span>' + esc(folderPathStr(curItem.folderId)) + '</span></div>';
      }
      rightHtml = '<button type="button" class="pk-icon-btn" id="pkBtnToggleFull" title="' + (ui.fullWidth ? '还原' : '全幅') + '">' +
        uiIcon(ui.fullWidth ? 'collapse' : 'expand', 15) + '</button>';
    }

    if (mode === 'doc' && curItem) {
      var isEd = ui.editorMode === 'edit';
      rightHtml +=
        (isEd
          ? '<button type="button" class="pk-act-btn" id="pkBtnEdUndo" title="撤销">' +
              uiIcon('restore', 13) + '<span>撤销</span></button>'
          : '<button type="button" class="pk-icon-btn" id="pkBtnTopMode" title="编辑">' +
              uiIcon('edit', 15) + '</button>') +
        '<button type="button" class="pk-icon-btn" id="pkBtnTopPin" title="星标">' +
          uiIcon(curItem.starred ? 'starFill' : 'star', 16, curItem.starred ? 'var(--pk-amber)' : '') + '</button>' +
        '<button type="button" class="pk-icon-btn" id="pkBtnTopTrash" title="' + (curItem.deletedAt ? '还原' : '移入回收站') + '">' +
          uiIcon(curItem.deletedAt ? 'restore' : 'trash', 16, curItem.deletedAt ? 'var(--pk-a3)' : 'var(--pk-mid)') + '</button>';
    }

    return '<div class="pk-topbar" id="pkTopbar">' +
      '<div class="pk-topbar-l">' + leftHtml + '</div>' +
      '<div class="pk-topbar-r">' + rightHtml + '</div>' +
    '</div>';
  }

  /* ── 共用树状目录 HTML（详细页下方 + 独立移动弹窗） ── */
  function buildLocationTreeBoxHtml(it, tgt, prefix) {
    var curLoc = it.folderId || null;
    function buildTreeRows(pid, guides) {
      var kids = childFolders(pid);
      return kids.map(function (f, idx) {
        var isLast = idx === kids.length - 1;
        var subKids = childFolders(f.id);
        var exp = !!ui.locExpanded[f.id];
        var isCur = curLoc === f.id;
        var isPick = (tgt || null) === f.id;
        var lk = f.priv ? uiIcon(ui.privUnlocked ? 'unlock' : 'lock', 12, ui.privUnlocked ? 'var(--pk-a3)' : 'var(--pk-mid)') : '';

        var guideHtml = guides.map(function (hasLine) {
          return '<span class="pk-mt-seg ' + (hasLine ? 'line' : '') + '"></span>';
        }).join('') + '<span class="pk-mt-seg ' + (isLast ? 'end' : 'tee') + '"></span>';

        var row = '<div class="pk-mt-row">' +
          '<span class="pk-mt-guides">' + guideHtml + '</span>' +
          (subKids.length
            ? '<button type="button" class="pk-tree-exp' + (exp ? ' open' : '') + '" data-loc-exp="' + esc(f.id) + '">' + uiIcon('chevronRight', 11) + '</button>'
            : '<span style="width:18px;flex:0 0 18px;"></span>') +
          '<button type="button" class="pk-mt-btn' + (isPick ? ' pick' : '') + '" data-' + prefix + '-pick="' + esc(f.id) + '">' +
            uiIcon(folderIconKey(f), 14, f.spine || '#8DC6CD') +
            '<span class="nm">' + esc(f.name) + '</span>' + lk +
            (isCur ? '<span class="pk-badge-cur">当前</span>' : '') +
            (isPick && !isCur ? uiIcon('check', 13, 'var(--pk-a1-ink)') : '') +
          '</button>' +
        '</div>';
        if (subKids.length) {
          row += '<div class="pk-loc-kids' + (exp ? ' open' : '') + '" data-loc-kids="' + esc(f.id) + '">' + (exp ? buildTreeRows(f.id, guides.concat([!isLast])) : '') + '</div>';
        }
        return row;
      }).join('');
    }

    return '<div class="pk-move-tree">' +
      '<div class="pk-mt-row">' +
        '<span style="width:18px;flex:0 0 18px;"></span>' +
        '<button type="button" class="pk-mt-btn' + (tgt === null ? ' pick' : '') + '" data-' + prefix + '-pick="">' +
          uiIcon('inbox', 14, 'var(--pk-a3)') + '<span class="nm">未归类</span>' +
          (!curLoc ? '<span class="pk-badge-cur">当前</span>' : '') +
          (tgt === null && !!curLoc ? uiIcon('check', 13, 'var(--pk-a1-ink)') : '') +
        '</button>' +
      '</div>' +
      buildTreeRows(null, []) +
    '</div>';
  }

  /* ── 弹窗：树状移动、新建文件夹、多文件、重命名、PIN、搜索 ── */
  function renderMoveModal() {
    var modal = byId('pkMoveModal');
    if (!modal || !ui.moveModal) { return; }
    var it = itemById(ui.moveModal.itemId);
    if (!it) { return; }
    var tgt = ui.moveModal.targetId;
    var same = (tgt || null) === (it.folderId || null);

    modal.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">' +
        '<b style="font-family:var(--font-serif);font-size:16px;">移动位置</b>' +
        '<button type="button" class="pk-icon-btn" id="pkBtnMvClose">' + uiIcon('close', 16) + '</button>' +
      '</div>' +
      buildLocationTreeBoxHtml(it, tgt, 'mv') +
      '<div class="pk-move-diff">' +
        '<span>' + esc(folderPathStr(it.folderId)) + '</span>' +
        uiIcon('chevronRight', 12) +
        '<b>' + esc(folderPathStr(tgt)) + '</b>' +
      '</div>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">' +
        '<button type="button" class="btn-pill" id="pkBtnMvCancel">取消</button>' +
        '<button type="button" class="btn-pill on" id="pkBtnMvConfirm"' + (same ? ' disabled' : '') + '>确认移动</button>' +
      '</div>';

    var closeFn = function () { ui.moveModal = null; render(); };
    byId('pkBtnMvClose').addEventListener('click', closeFn);
    byId('pkBtnMvCancel').addEventListener('click', closeFn);
    modal.querySelectorAll('[data-loc-exp]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var id = b.getAttribute('data-loc-exp');
        ui.locExpanded[id] = !ui.locExpanded[id];
        render();
      });
    });
    modal.querySelectorAll('[data-mv-pick]').forEach(function (b) {
      b.addEventListener('click', function () {
        ui.moveModal.targetId = b.getAttribute('data-mv-pick') || null;
        render();
      });
    });
    byId('pkBtnMvConfirm').addEventListener('click', function () {
      if (same) { return; }
      var dest = ui.moveModal.targetId;
      if (dest && isFolderPrivate(dest) && !ui.privUnlocked) {
        ui.moveModal = null;
        openPinModal({ type: 'moveItem', itemId: it.id, folderId: dest });
        return;
      }
      applyMoveWithUndo(it, dest);
    });
  }

  function applyMoveWithUndo(it, dest) {
    if (editSession && editSession.itemId === it.id) {
      it.folderId = dest || null;
      it.updatedAt = nowMs();
      ui.moveModal = null;
      ui.inlineMoveTarget = undefined;
      render();
      return;
    }
    var prev = it.folderId || null;
    it.folderId = dest || null;
    it.updatedAt = nowMs();
    ui.moveModal = null;
    ui.inlineMoveTarget = undefined;
    saveData();
    render();
    showToast('已移至「' + folderPathStr(dest) + '」', function () {
      it.folderId = prev;
      it.updatedAt = nowMs();
      ui.inlineMoveTarget = undefined;
      saveData();
      render();
      showToast('已撤销');
    });
  }

  function renderNewFolderModal() {
    var modal = byId('pkFolderModal');
    if (!modal || !ui.folderModal) { return; }
    var isEdit = ui.folderModal.mode === 'edit' && !!ui.folderModal.folderId;
    var editF = isEdit ? folderById(ui.folderModal.folderId) : null;
    if (isEdit && !editF) { ui.folderModal = null; return; }
    var pickedSpine = (editF && editF.spine) ? editF.spine : SPINE_PALETTE[0];
    var pickedIcon = editF ? folderIconKey(editF) : 'folder';
    var initName = editF ? (editF.name || '') : '';
    var initPriv = !!(editF && editF.priv);

    modal.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">' +
        '<b style="font-family:var(--font-serif);font-size:16px;">' + (isEdit ? '自定义文件夹' : '新建文件夹') + '</b>' +
        '<button type="button" class="pk-icon-btn" id="pkBtnFClose">' + uiIcon('close', 16) + '</button>' +
      '</div>' +
      '<input type="text" class="pk-inp" id="pkNfName" placeholder="名称" value="' + esc(initName) + '" style="width:100%;margin-bottom:12px;">' +
      '<div style="margin-bottom:12px;font-size:12px;">' +
        '<div style="color:var(--pk-mid);margin-bottom:6px;">颜色</div>' +
        '<div class="pk-spine-pick" id="pkNfColors">' +
          SPINE_PALETTE.map(function (c) {
            return '<button type="button" class="pk-spine-opt" data-nf-sp="' + c + '" style="background:' + c + ';"></button>';
          }).join('') +
          '<button type="button" class="pk-spine-opt is-custom" id="pkNfCustomSw" title="自定义色盘">＋</button>' +
        '</div>' +
        '<button type="button" class="btn-pill" id="pkNfWheelBtn" style="margin-top:8px;">' +
          '<span class="pk-spine-dot" id="pkNfWheelDot" style="width:12px;height:12px;border-radius:4px;background:' + esc(pickedSpine) + ';"></span>' +
          '<span>打开色盘</span></button>' +
      '</div>' +
      '<div style="margin-bottom:12px;font-size:12px;">' +
        '<div style="color:var(--pk-mid);margin-bottom:6px;">图标</div>' +
        '<div class="pk-icon-grid" id="pkNfIcons">' +
          FOLDER_ICONS.map(function (ic) {
            return '<button type="button" class="pk-ic-opt' + (ic.k === pickedIcon ? ' on' : '') + '" data-nf-ic="' + ic.k + '" title="' + esc(ic.lbl) + '">' +
              uiIcon(ic.k, 16) + '</button>';
          }).join('') +
        '</div>' +
      '</div>' +
      '<label style="display:flex;align-items:center;gap:7px;font-size:12px;margin-bottom:14px;cursor:pointer;"><input type="checkbox" id="pkNfPriv"' + (initPriv ? ' checked' : '') + '><span>私密文件夹</span></label>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px;">' +
        '<button type="button" class="btn-pill" id="pkBtnFCancel">取消</button>' +
        '<button type="button" class="btn-pill on" id="pkBtnFSave">' + (isEdit ? '保存' : '添加') + '</button>' +
      '</div>';

    var cSw = byId('pkNfCustomSw');
    var wDot = byId('pkNfWheelDot');
    function syncFolderColors() {
      var low = String(pickedSpine || '').toLowerCase();
      var matched = false;
      modal.querySelectorAll('[data-nf-sp]').forEach(function (x) {
        var hit = String(x.getAttribute('data-nf-sp') || '').toLowerCase() === low;
        x.classList.toggle('on', hit);
        if (hit) { matched = true; }
      });
      var isCustom = /^#[0-9a-fA-F]{6}$/.test(String(pickedSpine)) && !matched;
      if (cSw) {
        cSw.classList.toggle('on', isCustom);
        cSw.style.background = isCustom ? pickedSpine : '';
        cSw.textContent = isCustom ? '' : '＋';
      }
      if (wDot) { wDot.style.background = pickedSpine; }
      modal.querySelectorAll('[data-nf-ic].on').forEach(function (x) {
        x.style.color = pickedSpine;
        x.style.borderColor = pickedSpine;
      });
    }
    function syncFolderIcons() {
      modal.querySelectorAll('[data-nf-ic]').forEach(function (x) {
        var on = x.getAttribute('data-nf-ic') === pickedIcon;
        x.classList.toggle('on', on);
        x.style.color = on ? pickedSpine : '';
        x.style.borderColor = on ? pickedSpine : '';
      });
    }

    modal.querySelectorAll('[data-nf-sp]').forEach(function (b) {
      b.addEventListener('click', function () {
        pickedSpine = b.getAttribute('data-nf-sp');
        syncFolderColors();
        syncFolderIcons();
      });
    });
    var openWheelFn = function () {
      openPocketColorWheel(pickedSpine, function (hex) {
        pickedSpine = hex;
        syncFolderColors();
        syncFolderIcons();
      });
    };
    if (cSw) { cSw.addEventListener('click', openWheelFn); }
    var wBtn = byId('pkNfWheelBtn');
    if (wBtn) { wBtn.addEventListener('click', openWheelFn); }
    modal.querySelectorAll('[data-nf-ic]').forEach(function (b) {
      b.addEventListener('click', function () {
        pickedIcon = b.getAttribute('data-nf-ic') || 'folder';
        syncFolderIcons();
      });
    });
    syncFolderColors();
    syncFolderIcons();

    var closeFn = function () { ui.folderModal = null; render(); };
    byId('pkBtnFClose').addEventListener('click', closeFn);
    byId('pkBtnFCancel').addEventListener('click', closeFn);
    var saveFn = function () {
      var nm = (byId('pkNfName').value || '').trim();
      if (!nm) { showToast('请填写名称'); return; }
      var privChecked = !!(byId('pkNfPriv') && byId('pkNfPriv').checked);
      if (isEdit && editF) {
        editF.name = nm;
        editF.spine = pickedSpine;
        editF.icon = pickedIcon;
        editF.priv = privChecked;
        editF.updatedAt = nowMs();
        ui.folderModal = null;
        saveData();
        render();
        showToast('已更新「' + nm + '」');
        return;
      }
      var nf = {
        id: newId('fld'),
        parent: ui.folderModal.parentId || null,
        name: nm,
        spine: pickedSpine,
        icon: pickedIcon,
        priv: privChecked,
        updatedAt: nowMs()
      };
      data.folders.push(nf);
      if (nf.parent) { ui.expandedFolders[nf.parent] = true; ui.locExpanded[nf.parent] = true; }
      ui.folderModal = null;
      saveData();
      navigateScope('folder:' + nf.id, 'forward');
      showToast('已创建「' + nm + '」');
    };
    byId('pkBtnFSave').addEventListener('click', saveFn);
    byId('pkNfName').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); saveFn(); } });
    setTimeout(function () { var x = byId('pkNfName'); if (x) { x.focus(); if (isEdit) { x.select(); } } }, 20);
  }

  function renderMultiFileModal() {
    var modal = byId('pkMultiModal');
    if (!modal || !ui.multiFileModal) { return; }
    var files = ui.multiFileModal.files;
    var tgtFid = ui.multiFileModal.targetFolderId;
    modal.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">' +
        '<b style="font-family:var(--font-serif);font-size:16px;">添加 ' + files.length + ' 个文件</b>' +
        '<button type="button" class="pk-icon-btn" id="pkBtnMfClose">' + uiIcon('close', 16) + '</button>' +
      '</div>' +
      '<div style="display:flex;flex-direction:column;gap:8px;margin-top:12px;">' +
        '<button type="button" class="btn-pill on" id="pkBtnMfMerge" style="justify-content:center;padding:10px;">合并为一条</button>' +
        '<button type="button" class="btn-pill" id="pkBtnMfSplit" style="justify-content:center;padding:10px;">拆成独立条目</button>' +
      '</div>';
    byId('pkBtnMfClose').addEventListener('click', function () { ui.multiFileModal = null; render(); });
    byId('pkBtnMfMerge').addEventListener('click', function () {
      var fl = files; ui.multiFileModal = null; createNewEntry(fl, tgtFid);
    });
    byId('pkBtnMfSplit').addEventListener('click', function () {
      var fl = files; ui.multiFileModal = null; createSplitEntries(fl, tgtFid);
    });
  }

  function renderRenameModal() {
    var modal = byId('pkRenameModal');
    if (!modal || !ui.renameModal) { return; }
    var rm = ui.renameModal;
    var isTag = rm.kind === 'tag';
    var pickedTagCol = isTag ? tagColor(rm.id) : '';
    modal.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">' +
        '<b style="font-family:var(--font-serif);font-size:16px;">' + (isTag ? '编辑标签与颜色' : '重命名') + '</b>' +
        '<button type="button" class="pk-icon-btn" id="pkBtnRnClose">' + uiIcon('close', 16) + '</button>' +
      '</div>' +
      '<input type="text" class="pk-inp" id="pkRnInp" value="' + esc(rm.value) + '" style="width:100%;margin-bottom:12px;">' +
      (isTag ? '<div style="margin-bottom:14px;font-size:12px;">' +
        '<div style="color:var(--pk-mid);margin-bottom:6px;">标签颜色</div>' +
        '<div class="pk-spine-pick" id="pkRnColors">' +
          SPINE_PALETTE.map(function (c) {
            return '<button type="button" class="pk-spine-opt" data-tg-sp="' + c + '" style="background:' + c + ';"></button>';
          }).join('') +
          '<button type="button" class="pk-spine-opt is-custom" id="pkRnCustomSw" title="自定义色盘">＋</button>' +
        '</div>' +
        '<div style="display:flex;gap:8px;margin-top:8px;">' +
          '<button type="button" class="btn-pill" id="pkRnWheelBtn"><span class="pk-spine-dot" id="pkRnWheelDot" style="width:12px;height:12px;border-radius:4px;background:' + esc(pickedTagCol || 'var(--pk-line)') + ';"></span><span>打开色盘</span></button>' +
          '<button type="button" class="btn-pill" id="pkRnClrCol">默认无色</button>' +
        '</div>' +
      '</div>' : '') +
      '<div style="display:flex;justify-content:flex-end;gap:8px;">' +
        '<button type="button" class="btn-pill" id="pkBtnRnCancel">取消</button>' +
        '<button type="button" class="btn-pill on" id="pkBtnRnSave">保存</button>' +
      '</div>';

    if (isTag) {
      var tCSw = byId('pkRnCustomSw'), tWDot = byId('pkRnWheelDot');
      var syncTagCols = function () {
        var low = String(pickedTagCol || '').toLowerCase();
        var matched = false;
        modal.querySelectorAll('[data-tg-sp]').forEach(function (x) {
          var hit = !!low && String(x.getAttribute('data-tg-sp') || '').toLowerCase() === low;
          x.classList.toggle('on', hit);
          if (hit) { matched = true; }
        });
        var isCustom = !!pickedTagCol && /^#[0-9a-fA-F]{6}$/.test(pickedTagCol) && !matched;
        if (tCSw) {
          tCSw.classList.toggle('on', isCustom);
          tCSw.style.background = isCustom ? pickedTagCol : '';
          tCSw.textContent = isCustom ? '' : '＋';
        }
        if (tWDot) { tWDot.style.background = pickedTagCol || 'var(--pk-line)'; }
      };
      modal.querySelectorAll('[data-tg-sp]').forEach(function (b) {
        b.addEventListener('click', function () {
          pickedTagCol = b.getAttribute('data-tg-sp');
          syncTagCols();
        });
      });
      var openTWheel = function () {
        openPocketColorWheel(pickedTagCol || '#5B8DEF', function (hex) {
          pickedTagCol = hex;
          syncTagCols();
        });
      };
      if (tCSw) { tCSw.addEventListener('click', openTWheel); }
      if (byId('pkRnWheelBtn')) { byId('pkRnWheelBtn').addEventListener('click', openTWheel); }
      if (byId('pkRnClrCol')) { byId('pkRnClrCol').addEventListener('click', function () { pickedTagCol = ''; syncTagCols(); }); }
      syncTagCols();
    }

    var closeFn = function () { ui.renameModal = null; render(); };
    var saveFn = function () {
      var v = (byId('pkRnInp').value || '').trim().replace(/^#+/, '');
      if (!v) { return; }
      if (rm.kind === 'folder') {
        var f = folderById(rm.id);
        if (f) { f.name = v; f.updatedAt = nowMs(); saveData(); showToast('已重命名'); }
      } else {
        var finalName = rm.id;
        if (v !== rm.id && renameTag(rm.id, v)) { finalName = v; }
        setTagColor(finalName, pickedTagCol);
      }
      ui.renameModal = null;
      render();
    };
    byId('pkBtnRnClose').addEventListener('click', closeFn);
    byId('pkBtnRnCancel').addEventListener('click', closeFn);
    byId('pkBtnRnSave').addEventListener('click', saveFn);
    byId('pkRnInp').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); saveFn(); } });
    setTimeout(function () { var x = byId('pkRnInp'); if (x) { x.focus(); x.select(); } }, 20);
  }

  function renderAccentModal() {
    var modal = byId('pkAccentModal');
    if (!modal || !ui.accentModal) { return; }
    var it = itemById(ui.accentModal.itemId);
    if (!it) { ui.accentModal = null; return; }
    var picked = String(it.accent || '');
    modal.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">' +
        '<b style="font-family:var(--font-serif);font-size:16px;">条目色标</b>' +
        '<button type="button" class="pk-icon-btn" id="pkBtnAcClose">' + uiIcon('close', 16) + '</button>' +
      '</div>' +
      '<p style="margin:0 0 10px;font-size:12px;color:var(--pk-mid);">在列表左侧标注一条醒目的颜色条，方便在总览与文件夹中快速识别。</p>' +
      '<div class="pk-spine-pick" id="pkAcColors">' +
        SPINE_PALETTE.map(function (c) {
          return '<button type="button" class="pk-spine-opt" data-ac-sp="' + c + '" style="background:' + c + ';"></button>';
        }).join('') +
        '<button type="button" class="pk-spine-opt is-custom" id="pkAcCustomSw" title="自定义色盘">＋</button>' +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:10px;">' +
        '<button type="button" class="btn-pill" id="pkAcWheelBtn"><span class="pk-spine-dot" id="pkAcWheelDot" style="width:12px;height:12px;border-radius:4px;background:' + esc(picked || 'var(--pk-line)') + ';"></span><span>打开色盘</span></button>' +
        '<button type="button" class="btn-pill" id="pkAcClearBtn">清除色标</button>' +
      '</div>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">' +
        '<button type="button" class="btn-pill" id="pkBtnAcCancel">取消</button>' +
        '<button type="button" class="btn-pill on" id="pkBtnAcSave">应用</button>' +
      '</div>';

    var aCSw = byId('pkAcCustomSw'), aWDot = byId('pkAcWheelDot');
    var syncAc = function () {
      var low = picked.toLowerCase();
      var matched = false;
      modal.querySelectorAll('[data-ac-sp]').forEach(function (x) {
        var hit = !!low && String(x.getAttribute('data-ac-sp') || '').toLowerCase() === low;
        x.classList.toggle('on', hit);
        if (hit) { matched = true; }
      });
      var isCustom = !!picked && /^#[0-9a-fA-F]{6}$/.test(picked) && !matched;
      if (aCSw) {
        aCSw.classList.toggle('on', isCustom);
        aCSw.style.background = isCustom ? picked : '';
        aCSw.textContent = isCustom ? '' : '＋';
      }
      if (aWDot) { aWDot.style.background = picked || 'var(--pk-line)'; }
    };
    modal.querySelectorAll('[data-ac-sp]').forEach(function (b) {
      b.addEventListener('click', function () { picked = b.getAttribute('data-ac-sp'); syncAc(); });
    });
    var openAcWheel = function () {
      openPocketColorWheel(picked || '#5B8DEF', function (hex) { picked = hex; syncAc(); });
    };
    if (aCSw) { aCSw.addEventListener('click', openAcWheel); }
    if (byId('pkAcWheelBtn')) { byId('pkAcWheelBtn').addEventListener('click', openAcWheel); }
    if (byId('pkAcClearBtn')) { byId('pkAcClearBtn').addEventListener('click', function () { picked = ''; syncAc(); }); }
    syncAc();

    var closeFn = function () { ui.accentModal = null; render(); };
    byId('pkBtnAcClose').addEventListener('click', closeFn);
    byId('pkBtnAcCancel').addEventListener('click', closeFn);
    byId('pkBtnAcSave').addEventListener('click', function () {
      it.accent = picked;
      if (!(editSession && editSession.itemId === it.id)) {
        it.updatedAt = nowMs();
        saveData();
      }
      ui.accentModal = null;
      render();
      showToast(picked ? '已设置色标' : '已清除色标');
    });
  }

  function renderPinModal() {
    var modal = byId('pkPinModal');
    if (!modal || !ui.pinModal) { return; }
    var pm = ui.pinModal;
    var dots = '';
    for (var i = 0; i < 6; i++) { dots += '<i class="' + (i < pm.entry.length ? 'on' : '') + '"></i>'; }
    var bioAllowed = !!(prefs.useBio !== false && window.AR && AR.Bridge && AR.Bridge.biometricVerify);
    var pads = ['1', '2', '3', '4', '5', '6', '7', '8', '9', bioAllowed ? 'bio' : 'spacer', '0', 'del'].map(function (k) {
      if (k === 'spacer') { return '<span aria-hidden="true"></span>'; }
      if (k === 'bio') { return '<button type="button" data-pin="bio">' + uiIcon('bio', 16) + '</button>'; }
      if (k === 'del') { return '<button type="button" data-pin="del">' + uiIcon('backspace', 16) + '</button>'; }
      return '<button type="button" data-pin="' + k + '">' + k + '</button>';
    }).join('');
    var titleTxt = pm.mode === 'setup' ? (pm.step === 1 ? '设置 6 位私密密码' : '再次输入确认') : '私密锁';
    modal.innerHTML = '<div style="text-align:center;">' +
      uiIcon('lock', 24, 'var(--pk-a1)') +
      '<h3 style="margin:6px 0 4px;font-family:var(--font-serif);font-size:17px;">' + titleTxt + '</h3>' +
      (pm.error ? '<p style="margin:0;font-size:12px;color:var(--pk-danger);">' + esc(pm.error) + '</p>' : '') +
      '<div class="pk-pin-dots">' + dots + '</div><div class="pk-keypad">' + pads + '</div>' +
      '<button type="button" class="btn-pill" id="pkBtnPinNo" style="margin-top:14px;">取消</button></div>';

    modal.querySelectorAll('[data-pin]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-pin');
        if (k === 'bio') {
          if (window.AR && AR.Bridge && AR.Bridge.biometricVerify) {
            AR.Bridge.biometricVerify('验证以解锁私密文件夹').then(function (ok) {
              if (ok) { finishUnlock(); } else { pm.error = '验证未通过'; renderPinModal(); }
            });
          }
          return;
        }
        if (k === 'del') { pm.entry = pm.entry.slice(0, -1); pm.error = ''; renderPinModal(); return; }
        if (pm.entry.length < 6) {
          pm.entry += k;
          if (pm.entry.length === 6) {
            if (pm.mode === 'setup') {
              if (pm.step === 1) {
                pm.first = pm.entry; pm.entry = ''; pm.step = 2; renderPinModal();
              } else if (pm.entry === pm.first) {
                try { localStorage.setItem(LOCAL_PIN_KEY, pm.entry); } catch (e) { }
                finishUnlock();
              } else {
                pm.error = '两次输入不一致'; pm.step = 1; pm.first = ''; pm.entry = ''; renderPinModal();
              }
            } else if (verifyPinCode(pm.entry)) {
              finishUnlock();
            } else {
              pm.error = '密码不正确'; pm.entry = ''; renderPinModal();
            }
          } else {
            renderPinModal();
          }
        }
      });
    });
    byId('pkBtnPinNo').addEventListener('click', function () { ui.pinModal = null; ui.pendingTarget = null; render(); });
  }

  function openCmdModal() { ui.cmdOpen = true; ui.cmdIdx = 0; render(); }
  function renderCmdModal() {
    var modal = byId('pkCmdModal');
    if (!modal || !ui.cmdOpen) { return; }
    modal.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">' +
        '<b style="font-family:var(--font-serif);font-size:15px;">搜索</b>' +
        '<button type="button" class="pk-icon-btn" id="pkBtnCmdClose">' + uiIcon('close', 16) + '</button>' +
      '</div>' +
      '<input type="text" class="pk-inp" id="pkCmdInp" placeholder="标题、正文、文件名或 #标签" style="width:100%;">' +
      '<div class="pk-cmd-list" id="pkCmdList"></div>';
    byId('pkBtnCmdClose').addEventListener('click', function () { ui.cmdOpen = false; render(); });
    var inp = byId('pkCmdInp');
    function paint(q) {
      var s = (q || '').trim().toLowerCase();
      var rows = data.items.filter(function (it) {
        if (it.deletedAt) { return false; }
        if (!s) { return true; }
        var hay = [it.title, it.body || '', (it.attachments || []).map(function (a) { return a.name; }).join(' '),
          (it.tags || []).map(function (t) { return '#' + t; }).join(' '), folderPathStr(it.folderId)].join(' ').toLowerCase();
        return hay.indexOf(s) >= 0;
      });
      var listEl = byId('pkCmdList');
      listEl.innerHTML = rows.length ? rows.map(function (it, idx) {
        var bm = itemBadgeMeta(it);
        var lk = (it.folderId && isFolderPrivate(it.folderId) && !ui.privUnlocked) ? uiIcon('lock', 12) : '';
        return '<button type="button" class="pk-cmd-row ' + (idx === ui.cmdIdx ? 'on' : '') + '" data-cid="' + esc(it.id) + '">' +
          '<span class="l">' + fileFormatIcon(bm, 18) + '<span>' + esc(it.title || '未命名') + '</span>' + lk + '</span>' +
          '<span class="sub">' + esc(folderPathStr(it.folderId)) + '</span></button>';
      }).join('') : '<div style="padding:18px;text-align:center;color:var(--pk-mid);font-size:12px;">无结果</div>';
      listEl.querySelectorAll('[data-cid]').forEach(function (b) {
        b.addEventListener('click', function () {
          commitOrDiscardActiveEdit(true);
          var it = itemById(b.getAttribute('data-cid'));
          ui.cmdOpen = false;
          if (!it) { render(); return; }
          var sc = it.folderId ? ('folder:' + it.folderId) : 'smart:unfiled';
          if (it.folderId && isFolderPrivate(it.folderId) && !ui.privUnlocked) {
            openPinModal({ type: 'scope', scope: sc, itemId: it.id }); return;
          }
          ui.scope = sc; ui.previewFolderId = null; ui.previewTag = null;
          ui.selectedId = it.id; ui.editorMode = 'read'; ui.mobileStep = 'doc';
          ui.animateRightOnce = true;
          render();
        });
      });
    }
    inp.addEventListener('input', function () { ui.cmdIdx = 0; paint(inp.value); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ui.cmdOpen = false; render(); } });
    paint('');
    setTimeout(function () { inp.focus(); }, 20);
  }

  /* ── 右键 / 长按上下文菜单 ── */
  function openCtxMenu(x, y, kind, id) {
    if (!rootEl) { return; }
    var r = rootEl.getBoundingClientRect();
    var rx = x - r.left, ry = y - r.top;
    var lx = Math.max(8, Math.min(r.width - 196, rx));
    var ly = Math.max(8, Math.min(r.height - 230, ry));
    var ox = rx > (r.width - 200) ? 'right' : 'left';
    var oy = ry > (r.height - 236) ? 'bottom' : 'top';
    ui.ctxMenu = { x: lx, y: ly, kind: kind, id: id, origin: oy + ' ' + ox };
    renderCtxMenu();
  }
  function closeCtxMenu() {
    if (!ui.ctxMenu) { return; }
    ui.ctxMenu = null;
    var el = byId('pkCtxMenu');
    if (el) { el.classList.remove('on'); }
  }
  function renderCtxMenu() {
    var el = byId('pkCtxMenu');
    if (!el || !ui.ctxMenu) { return; }
    var c = ui.ctxMenu;
    var rows = [];
    if (c.kind === 'folder') {
      var f = folderById(c.id); if (!f) { return; }
      rows = [
        { k: 'enter', ic: folderIconKey(f), lbl: '打开' },
        { k: 'sub', ic: 'folderPlus', lbl: '新建文件夹' },
        { k: 'rename', ic: 'edit', lbl: '编辑与颜色…' },
        { k: 'priv', ic: f.priv ? 'unlock' : 'lock', lbl: f.priv ? '设为公开' : '设为私密' },
        'hr',
        { k: 'del', ic: 'trash', lbl: '删除文件夹', danger: true }
      ];
    } else if (c.kind === 'item') {
      var it = itemById(c.id); if (!it) { return; }
      var local = itemLocalReady(it);
      var hasAtt = it.attachments && it.attachments.length;
      if (it.deletedAt) {
        rows = [
          { k: 'restore', ic: 'restore', lbl: '还原' },
          { k: 'purge', ic: 'trash', lbl: '彻底删除', danger: true }
        ];
      } else {
        rows = [
          { k: 'toggleEdit', ic: (ui.selectedId === it.id && ui.editorMode === 'edit') ? 'eye' : 'edit', lbl: (ui.selectedId === it.id && ui.editorMode === 'edit') ? '退出编辑' : '编辑' },
          { k: 'topPin', ic: it.pinned ? 'pinFill' : 'pin', lbl: it.pinned ? '取消置顶' : '置顶' },
          { k: 'pin', ic: it.starred ? 'starFill' : 'star', lbl: it.starred ? '取消星标' : '星标' },
          { k: 'accent', ic: 'palette', lbl: '条目色标…' },
          { k: 'move', ic: 'move', lbl: '移动位置…' },
          hasAtt ? { k: local ? 'rmlocal' : 'dl', ic: local ? 'close' : 'download', lbl: local ? '移除本地' : '下载到本地' } : null,
          'hr',
          { k: 'trash', ic: 'trash', lbl: '移入回收站', danger: true }
        ].filter(Boolean);
      }
    } else if (c.kind === 'tag') {
      rows = [
        { k: 'renameTag', ic: 'palette', lbl: '编辑名称与颜色…' },
        { k: 'delTag', ic: 'trash', lbl: '删除标签', danger: true }
      ];
    }
    el.style.left = c.x + 'px';
    el.style.top = c.y + 'px';
    el.style.transformOrigin = c.origin || 'top left';
    el.innerHTML = rows.map(function (r) {
      if (r === 'hr') { return '<hr>'; }
      return '<button type="button" class="' + (r.danger ? 'danger' : '') + '" data-ctx-act="' + r.k + '">' + uiIcon(r.ic, 14) + '<span>' + r.lbl + '</span></button>';
    }).join('');
    el.classList.add('on');
    el.querySelectorAll('[data-ctx-act]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var act = b.getAttribute('data-ctx-act');
        closeCtxMenu();
        execCtxAction(c.kind, c.id, act);
      });
    });
  }

  function execCtxAction(kind, id, act) {
    if (kind === 'folder') {
      var f = folderById(id); if (!f) { return; }
      if (act === 'enter') { navigateScope('folder:' + f.id, 'forward'); }
      else if (act === 'sub') { ui.folderModal = { mode: 'create', parentId: f.id }; render(); }
      else if (act === 'rename') { ui.folderModal = { mode: 'edit', folderId: f.id }; render(); }
      else if (act === 'priv') { f.priv = !f.priv; f.updatedAt = nowMs(); saveData(); showToast(f.priv ? '已设为私密' : '已设为公开'); render(); }
      else if (act === 'del') {
        var ids = descendantIds(f.id);
        var ts = nowMs();
        for (var i = 0; i < data.items.length; i++) {
          if (ids.indexOf(data.items[i].folderId) >= 0) {
            data.items[i].folderId = f.parent || null;
            data.items[i].updatedAt = ts;
          }
        }
        data.folders = data.folders.filter(function (x) {
          if (ids.indexOf(x.id) >= 0) { data.deletedFolders[x.id] = ts; return false; }
          return true;
        });
        if (ui.scope === 'folder:' + f.id) { ui.scope = f.parent ? ('folder:' + f.parent) : 'smart:all'; }
        saveData(); showToast('已删除文件夹'); render();
      }
    } else if (kind === 'item') {
      var it = itemById(id); if (!it) { return; }
      if (act === 'toggleEdit') {
        if (ui.selectedId === it.id && ui.editorMode === 'edit') {
          undoCurrentEditor(it);
          return;
        }
        commitOrDiscardActiveEdit(true);
        ui.previewFolderId = null; ui.previewTag = null; ui.selectedId = it.id;
        beginEditSession(it, false, null);
        ui.editorMode = 'edit';
        ui.mobileStep = 'doc'; ui.animateRightOnce = true; render();
      } else if (act === 'topPin') {
        it.pinned = !it.pinned; it.updatedAt = nowMs(); saveData(); showToast(it.pinned ? '已置顶' : '已取消置顶'); render();
      } else if (act === 'pin') {
        it.starred = !it.starred; it.updatedAt = nowMs(); saveData(); showToast(it.starred ? '已星标' : '已取消星标'); render();
      } else if (act === 'accent') {
        ui.accentModal = { itemId: it.id }; render();
      } else if (act === 'move') {
        ui.moveModal = { itemId: it.id, targetId: it.folderId || null }; render();
      } else if (act === 'dl') {
        (it.attachments || []).forEach(function (a) { downloadAttachment(a); });
      } else if (act === 'rmlocal') {
        (it.attachments || []).forEach(function (a) { removeLocalAttachment(a); });
      } else if (act === 'trash') {
        it.deletedAt = nowMs(); it.updatedAt = nowMs(); saveData();
        showToast('已移入回收站', function () { it.deletedAt = 0; it.updatedAt = nowMs(); saveData(); render(); });
        if (isMobileWidth()) { ui.mobileStep = 'list'; }
        render();
      } else if (act === 'restore') {
        it.deletedAt = 0; it.updatedAt = nowMs(); saveData(); showToast('已还原'); render();
      } else if (act === 'purge') {
        var atts = it.attachments || [];
        for (var j = 0; j < atts.length; j++) {
          idbDeleteFileChunks(atts[j].id);
          if (window.AR && AR.Sync && AR.Sync.isPocketSyncEnabled && AR.Sync.isPocketSyncEnabled()) {
            AR.Sync.pocketChunkDelete(atts[j].id).catch(function () { });
          }
        }
        data.deletedItems[it.id] = nowMs();
        data.items = data.items.filter(function (x) { return x.id !== it.id; });
        if (ui.selectedId === it.id) { ui.selectedId = null; }
        saveData(); showToast('已彻底删除'); render();
      }
    } else if (kind === 'tag') {
      if (act === 'renameTag') { ui.renameModal = { kind: 'tag', id: id, value: id }; render(); }
      else if (act === 'delTag') { deleteTag(id); render(); }
    }
  }

  function renderMoreMenuModal() {
    var modal = byId('pkMoreModal');
    if (!modal || !ui.moreMenuModal) { return; }
    var SORT_LABELS = { updated: '最近更新', created: '创建时间', name: '名称', size: '体积' };
    var fid = ui.scope.indexOf('folder:') === 0 ? ui.scope.slice(7) : null;
    var curF = fid ? folderById(fid) : null;
    var tiles = [
      { k: 'density', ic: 'list', t: '列表密度', d: prefs.density === 'compact' ? '当前：紧凑' : '当前：舒适' },
      { k: 'sortBy', ic: 'sort', t: '排序依据', d: SORT_LABELS[prefs.sortBy] || '最近更新' },
      { k: 'sortDir', ic: 'sort', t: '排列顺序', d: prefs.sortDir === 'asc' ? '升序（旧→新）' : '降序（新→旧）' },
      { k: 'search', ic: 'search', t: '快速搜索', d: '总览 · ⌘K' }
    ];
    if (curF) {
      tiles.push({ k: 'editFolder', ic: 'edit', t: '自定义文件夹', d: curF.name });
    }
    tiles.push(
      { k: 'sync', ic: 'refresh', t: '立即同步', d: '云端增量同步' },
      { k: 'export', ic: 'download', t: '导出备份', d: '保存 .json' },
      { k: 'import', ic: 'upload', t: '导入备份', d: '从 .json 合并' },
      { k: 'settings', ic: 'settings', t: 'Pocket 设置', d: '外观 / 隐私 / 缓存' }
    );
    modal.innerHTML =
      '<div class="pk-more-hd"><b>' + esc(curF ? curF.name : scopeTitle()) + '</b>' +
        '<button type="button" class="pk-icon-btn" id="pkBtnMoreClose" aria-label="关闭">' + uiIcon('close', 16) + '</button></div>' +
      '<div class="pk-menu-grid">' +
        tiles.map(function (t) {
          return '<button type="button" class="pk-menu-tile" data-pk-more="' + t.k + '">' +
            '<span class="pmt-top">' + uiIcon(t.ic, 15, 'var(--pk-a1-ink)') + '<b>' + esc(t.t) + '</b></span>' +
            '<span class="pmt-desc">' + esc(t.d) + '</span></button>';
        }).join('') +
      '</div>' +
      '<input type="file" id="pkMoreImportIn" accept=".json,application/json" style="display:none">';

    var closeMore = function () { ui.moreMenuModal = false; render(); };
    byId('pkBtnMoreClose').addEventListener('click', closeMore);
    var impIn = byId('pkMoreImportIn');
    if (impIn) {
      impIn.addEventListener('change', function () {
        var f = impIn.files && impIn.files[0];
        if (!f) { return; }
        var fr = new FileReader();
        fr.onload = function () {
          var r = importJson(String(fr.result || ''));
          ui.moreMenuModal = false;
          if (r && r.ok) { showToast('已合并导入 ' + r.itemCount + ' 条归档'); }
          else { showToast('导入失败：' + ((r && r.error) || '格式不正确')); }
          render();
        };
        fr.readAsText(f);
      });
    }
    modal.querySelectorAll('[data-pk-more]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var k = btn.getAttribute('data-pk-more');
        if (k === 'density') {
          prefs.density = prefs.density === 'compact' ? 'comfortable' : 'compact';
          savePrefs();
          ui.moreMenuModal = false;
          render();
          showToast(prefs.density === 'compact' ? '已切换为紧凑密度' : '已切换为舒适密度');
        } else if (k === 'sortBy') {
          var order = ['updated', 'created', 'name', 'size'];
          var idx = order.indexOf(prefs.sortBy || 'updated');
          prefs.sortBy = order[(idx + 1) % order.length];
          savePrefs();
          ui.moreMenuModal = false;
          animateMidReorder(function () { render(); });
        } else if (k === 'sortDir') {
          prefs.sortDir = prefs.sortDir === 'asc' ? 'desc' : 'asc';
          savePrefs();
          ui.moreMenuModal = false;
          animateMidReorder(function () { render(); });
        } else if (k === 'search') {
          ui.moreMenuModal = false;
          openCmdModal();
        } else if (k === 'editFolder' && curF) {
          ui.moreMenuModal = false;
          ui.folderModal = { mode: 'edit', folderId: curF.id };
          render();
        } else if (k === 'sync') {
          ui.moreMenuModal = false;
          render();
          syncNow().then(function () { showToast('同步完成'); }, function () { showToast('同步失败'); });
        } else if (k === 'export') {
          ui.moreMenuModal = false;
          var pkg = exportJson();
          if (pkg) {
            if (window.AR && AR.Bridge && AR.Bridge.exportText) {
              Promise.resolve(AR.Bridge.exportText(pkg.name, pkg.text)).then(function (ok) {
                if (ok) { showToast('已导出 ' + pkg.name); }
              });
            } else {
              try {
                var blob = new Blob([pkg.text], { type: 'application/json;charset=utf-8' });
                var url = URL.createObjectURL(blob);
                var a = document.createElement('a');
                a.href = url; a.download = pkg.name;
                document.body.appendChild(a); a.click(); document.body.removeChild(a);
                setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
                showToast('已导出 ' + pkg.name);
              } catch (e) { showToast('导出失败'); }
            }
          }
          render();
        } else if (k === 'import') {
          if (impIn) { impIn.click(); }
        } else if (k === 'settings') {
          ui.moreMenuModal = false;
          close();
          if (window.AR && AR.Panels && AR.Panels.openSettingsFromExternal) {
            setTimeout(function () {
              AR.Panels.openSettingsFromExternal({ cat: 'pocket' }, { type: 'pocket', label: 'Pocket' });
            }, 60);
          } else {
            if (window.AR && AR.UI && AR.UI.show) { AR.UI.show('settings'); }
            if (window.AR && AR.Panels && AR.Panels.openSettingsCat) {
              setTimeout(function () { AR.Panels.openSettingsCat('pocket'); }, 60);
            }
          }
        }
      });
    });
  }

  function openExitModal() {
    if (!prefs.confirmExit) { close(); return; }
    ui.exitModal = true;
    render();
  }
  function renderExitModal() {
    var modal = byId('pkExitModal');
    if (!modal || !ui.exitModal) { return; }
    modal.innerHTML =
      '<b style="font-family:var(--font-serif);font-size:16px;display:block;">退出 Pocket？</b>' +
      '<p style="margin:8px 0 16px;font-size:13px;color:var(--pk-mid);">确定返回主界面吗？已保存的内容保留在本地。</p>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px;">' +
        '<button type="button" class="btn-pill" id="pkBtnExitCancel">留下</button>' +
        '<button type="button" class="btn-pill on" id="pkBtnExitConfirm">退出</button>' +
      '</div>';
    byId('pkBtnExitCancel').addEventListener('click', function () { ui.exitModal = false; render(); });
    byId('pkBtnExitConfirm').addEventListener('click', function () { ui.exitModal = false; close(); });
  }

  /* ── 绑定 DOM ── */
  function bindSidebar(root) {
    if (!root) { return; }
    var closeBtn = byId('pkBtnCloseSpace');
    if (closeBtn) {
      closeBtn.addEventListener('click', openExitModal);
    }
    var closeDrawerBtn = byId('pkBtnCloseDrawer');
    if (closeDrawerBtn) { closeDrawerBtn.addEventListener('click', function () { setDrawerOpen(false); }); }
    root.querySelectorAll('[data-nav]').forEach(function (b) {
      b.addEventListener('click', function () { if (!pullState.suppressClick) { navigateScope(b.getAttribute('data-nav')); } });
    });
    root.querySelectorAll('[data-exp]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var id = b.getAttribute('data-exp');
        var nextOpen = !ui.expandedFolders[id];
        ui.expandedFolders[id] = nextOpen;
        b.classList.toggle('open', nextOpen);
        var kidsEl = root.querySelector('.pk-tree-kids[data-kids-of="' + id + '"]');
        if (!kidsEl) { return; }
        if (treeAnimTimers[id]) { clearTimeout(treeAnimTimers[id]); delete treeAnimTimers[id]; }
        if (isReducedMotion()) {
          kidsEl.classList.toggle('open', nextOpen);
          kidsEl.style.height = '';
          kidsEl.style.opacity = '';
          kidsEl.style.transform = '';
          kidsEl.style.display = '';
          return;
        }
        if (nextOpen) {
          kidsEl.style.display = 'block';
          kidsEl.style.height = '0px';
          kidsEl.style.opacity = '0';
          kidsEl.style.transform = 'translate3d(0, -4px, 0)';
          kidsEl.classList.add('open');
          kidsEl.offsetHeight;
          kidsEl.style.height = kidsEl.scrollHeight + 'px';
          kidsEl.style.opacity = '1';
          kidsEl.style.transform = 'translate3d(0, 0, 0)';
          treeAnimTimers[id] = setTimeout(function () {
            delete treeAnimTimers[id];
            if (ui.expandedFolders[id] && kidsEl) {
              kidsEl.style.height = '';
              kidsEl.style.opacity = '';
              kidsEl.style.transform = '';
              kidsEl.style.display = '';
            }
          }, 240);
        } else {
          kidsEl.style.height = kidsEl.scrollHeight + 'px';
          kidsEl.style.opacity = '1';
          kidsEl.style.transform = 'translate3d(0, 0, 0)';
          kidsEl.offsetHeight;
          kidsEl.style.height = '0px';
          kidsEl.style.opacity = '0';
          kidsEl.style.transform = 'translate3d(0, -4px, 0)';
          treeAnimTimers[id] = setTimeout(function () {
            delete treeAnimTimers[id];
            if (!ui.expandedFolders[id] && kidsEl) {
              kidsEl.classList.remove('open');
              kidsEl.style.height = '';
              kidsEl.style.opacity = '';
              kidsEl.style.transform = '';
              kidsEl.style.display = '';
            }
          }, 230);
        }
      });
    });
    root.querySelectorAll('[data-open-cmd]').forEach(function (b) { b.addEventListener('click', openCmdModal); });
    root.querySelectorAll('[data-sync]').forEach(function (b) { b.addEventListener('click', function () { syncNow().catch(function () { }); }); });
    root.querySelectorAll('[data-new-folder]').forEach(function (b) { b.addEventListener('click', function () { ui.folderModal = { mode: 'create', parentId: null }; render(); }); });

    var tm = byId('pkBtnTagManage');
    if (tm) { tm.addEventListener('click', function () { ui.tagManageMode = !ui.tagManageMode; render(); }); }
    var sa = byId('pkBtnSideTagAdd');
    if (sa) {
      sa.addEventListener('click', function () {
        ui.showSideTagInput = !ui.showSideTagInput; render();
        if (ui.showSideTagInput && byId('pkSideTagInp')) { byId('pkSideTagInp').focus(); }
      });
    }
    if (ui.showSideTagInput && byId('pkBtnSideTagOk')) {
      var addFn = function () {
        var added = addTagName(byId('pkSideTagInp').value);
        if (!added) { return; }
        ui.showSideTagInput = false;
        showToast('已新建 #' + added);
        render();
      };
      byId('pkBtnSideTagOk').addEventListener('click', addFn);
      byId('pkSideTagInp').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addFn(); } });
    }
    root.querySelectorAll('[data-tag-edit]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var tn = b.getAttribute('data-tag-edit');
        ui.renameModal = { kind: 'tag', id: tn, value: tn };
        render();
      });
    });
    root.querySelectorAll('[data-tag-rename]').forEach(function (inp) {
      var oldN = inp.getAttribute('data-tag-rename');
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); if (renameTag(oldN, inp.value)) { render(); } } });
      inp.addEventListener('blur', function () { if (renameTag(oldN, inp.value)) { render(); } });
    });
    root.querySelectorAll('[data-tag-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        deleteTag(b.getAttribute('data-tag-del'));
        if (!data.tagsPool.length) { ui.tagManageMode = false; }
        render();
      });
    });
  }

  function bindEditorPane(root, it) {
    if (!root || !it) { return; }
    var readEl = byId('pkReadMd');
    if (readEl) {
      readEl.addEventListener('click', function (ev) {
        var lnkEl = ev.target && ev.target.closest ? ev.target.closest('a.md-link') : null;
        if (lnkEl) {
          ev.stopPropagation();
          var href = lnkEl.getAttribute('href') || '';
          if (href && window.AR && AR.Bridge && AR.Bridge.openUrl) {
            ev.preventDefault();
            AR.Bridge.openUrl(href);
          }
          return;
        }
        var todoEl = ev.target && ev.target.closest ? ev.target.closest('[data-md-todo-line]') : null;
        if (todoEl && window.AR && AR.MdEditor && AR.MdEditor.toggleTodoAtLine) {
          ev.stopPropagation();
          ev.preventDefault();
          var lIdx = parseInt(todoEl.getAttribute('data-md-todo-line'), 10);
          var nextBody = AR.MdEditor.toggleTodoAtLine(it.body, lIdx);
          if (nextBody !== it.body) {
            it.body = nextBody;
            it.updatedAt = nowMs();
            saveData();
            readEl.innerHTML = renderMdHtml(it.body);
            var midEx = rootEl.querySelector('.pk-mid-row.on .rm-ex');
            if (midEx) { midEx.textContent = stripMd(it.body) || '—'; }
            var toggledBox = readEl.querySelector('[data-md-todo-line="' + lIdx + '"] .md-todo-box');
            if (toggledBox && !isReducedMotion()) {
              toggledBox.classList.add('pk-pop');
            }
            if (window.AR && AR.Bridge && AR.Bridge.haptic) { AR.Bridge.haptic('light', todoEl); }
          }
          return;
        }
        beginEditSession(it, false, null);
        ui.editorMode = 'edit'; ui.animateRightOnce = false; ui.modeSwapOnce = true; render();
        setTimeout(function () { var b = byId('pkEdBody'); if (b) { b.focus(); } }, 20);
      });
    }

    var ti = byId('pkEdTitle'), bi = byId('pkEdBody');
    if (ti) {
      ti.addEventListener('input', function () {
        it.title = ti.value;
        var midT = rootEl.querySelector('.pk-mid-row.on .rm-title span.t');
        if (midT) { midT.textContent = it.title || '未命名'; }
      });
    }
    if (bi) {
      bi.addEventListener('input', function () {
        it.body = bi.value;
        var midEx = rootEl.querySelector('.pk-mid-row.on .rm-ex');
        if (midEx) { midEx.textContent = stripMd(it.body) || '—'; }
      });
      bi.addEventListener('paste', function (e) {
        var cd = e.clipboardData;
        if (cd && cd.files && cd.files.length) {
          e.preventDefault();
          attachFilesToItem(it, cd.files).then(function (n) { showToast('已粘贴 ' + n + ' 个附件'); });
        }
      });
    }

    var mdBar = byId('pkMdBar');
    var mdPrev = byId('pkMdPrev');
    if (bi && prefs.mdEnabled && window.AR && AR.MdEditor && AR.MdEditor.attach) {
      AR.MdEditor.attach({
        ta: bi,
        bar: mdBar,
        prev: mdPrev,
        renderHtml: renderMdHtml,
        showBar: !!(prefs.mdEnabled && prefs.mdToolbar),
        minHeight: 180,
        onChange: function (val) {
          it.body = val;
          var midEx = rootEl.querySelector('.pk-mid-row.on .rm-ex');
          if (midEx) { midEx.textContent = stripMd(it.body) || '—'; }
        },
        onToast: showToast
      });
    } else if (mdBar && bi) {
      mdBar.querySelectorAll('[data-mdk]').forEach(function (b) {
        b.addEventListener('click', function () {
          var k = b.getAttribute('data-mdk');
          if (k === 'h2') { mdToggleLine(bi, '## '); }
          else if (k === 'bold') { mdWrapSelection(bi, '**', '**', '粗体'); }
          else if (k === 'italic') { mdWrapSelection(bi, '*', '*', '斜体'); }
          else if (k === 'hl') { mdWrapSelection(bi, '==', '==', '重点'); }
          else if (k === 'code') { mdWrapSelection(bi, '`', '`', 'code'); }
          else if (k === 'quote') { mdToggleLine(bi, '> '); }
          else if (k === 'ul') { mdToggleLine(bi, '- '); }
          else if (k === 'hr') { mdWrapSelection(bi, '\n---\n', '', ''); }
        });
      });
    }

    var moveBtn = byId('pkBtnOpenMove');
    if (moveBtn) { moveBtn.addEventListener('click', function () { ui.moveModal = { itemId: it.id, targetId: it.folderId || null }; render(); }); }

    var fin = byId('pkEdFileIn'), fbtn = byId('pkEdAddFileBtn');
    if (fbtn && fin) {
      fbtn.addEventListener('click', function () { fin.click(); });
      fin.addEventListener('change', function () {
        if (fin.files && fin.files.length) { handlePickedFiles(fin.files, it); }
      });
    }

    var lbtn = byId('pkEdAddLinkBtn');
    if (lbtn) {
      lbtn.addEventListener('click', function () {
        ui.showLinkInput = !ui.showLinkInput; render();
        if (ui.showLinkInput && byId('pkEdLnkUrl')) { byId('pkEdLnkUrl').focus(); }
      });
    }
    var pbtn = byId('pkEdPinBtn');
    if (pbtn) {
      pbtn.addEventListener('click', function () {
        it.pinned = !it.pinned;
        if (!(editSession && editSession.itemId === it.id)) {
          it.updatedAt = nowMs(); saveData();
        }
        popTargetSel = '#pkEdPinBtn';
        showToast(it.pinned ? '已置顶' : '已取消置顶');
        animateMidReorder(function () { render(); });
      });
    }
    var abtn = byId('pkEdAccentBtn');
    if (abtn) {
      abtn.addEventListener('click', function () {
        ui.accentModal = { itemId: it.id };
        render();
      });
    }
    if (ui.showLinkInput && byId('pkBtnEdLnkOk')) {
      var addLnk = function () {
        var u = (byId('pkEdLnkUrl').value || '').trim(); if (!u) { return; }
        if (!/^https?:\/\//i.test(u)) { u = 'https://' + u; }
        var t = (byId('pkEdLnkTitle').value || '').trim() || u.replace(/^https?:\/\//i, '').split('/')[0];
        it.links.push({ title: t, url: u }); ui.showLinkInput = false;
        if (!(editSession && editSession.itemId === it.id)) { it.updatedAt = nowMs(); saveData(); }
        render();
      };
      byId('pkBtnEdLnkOk').addEventListener('click', addLnk);
      byId('pkBtnEdLnkCancel').addEventListener('click', function () { ui.showLinkInput = false; render(); });
      byId('pkEdLnkUrl').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addLnk(); } });
    }

    root.querySelectorAll('[data-att-dl]').forEach(function (b) {
      b.addEventListener('click', function () { downloadAttachment(it.attachments[parseInt(b.getAttribute('data-att-dl'), 10)]); });
    });
    root.querySelectorAll('[data-att-rmlocal]').forEach(function (b) {
      b.addEventListener('click', function () { removeLocalAttachment(it.attachments[parseInt(b.getAttribute('data-att-rmlocal'), 10)]); });
    });
    root.querySelectorAll('[data-att-open]').forEach(function (b) {
      b.addEventListener('click', function () { openAttachment(it.attachments[parseInt(b.getAttribute('data-att-open'), 10)]); });
    });
    root.querySelectorAll('[data-att-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        var idx = parseInt(b.getAttribute('data-att-del'), 10);
        var att = it.attachments[idx];
        it.attachments.splice(idx, 1);
        if (editSession && editSession.itemId === it.id) {
          if (att) { editSession.pendingDeleteAtts.push(att); }
        } else {
          it.updatedAt = nowMs(); saveData();
          if (att) {
            idbDeleteFileChunks(att.id);
            if (window.AR && AR.Sync && AR.Sync.isPocketSyncEnabled && AR.Sync.isPocketSyncEnabled()) {
              AR.Sync.pocketChunkDelete(att.id).catch(function () { });
            }
          }
        }
        render();
      });
    });
    root.querySelectorAll('[data-lnk-open]').forEach(function (b) {
      b.addEventListener('click', function () {
        var lnk = it.links[parseInt(b.getAttribute('data-lnk-open'), 10)];
        if (lnk && lnk.url) {
          if (window.AR && AR.Bridge && AR.Bridge.openUrl) { AR.Bridge.openUrl(lnk.url); }
          else { window.open(lnk.url, '_blank'); }
        }
      });
    });
    root.querySelectorAll('[data-lnk-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        it.links.splice(parseInt(b.getAttribute('data-lnk-del'), 10), 1);
        if (!(editSession && editSession.itemId === it.id)) { it.updatedAt = nowMs(); saveData(); }
        render();
      });
    });
    root.querySelectorAll('[data-ed-tag]').forEach(function (b) {
      b.addEventListener('click', function () {
        var t = b.getAttribute('data-ed-tag');
        var idx = it.tags.indexOf(t);
        if (idx >= 0) { it.tags.splice(idx, 1); } else { it.tags.push(t); }
        if (!(editSession && editSession.itemId === it.id)) { it.updatedAt = nowMs(); saveData(); }
        render();
      });
    });
    var addTagBtn = byId('pkBtnEdAddTag');
    if (addTagBtn) {
      addTagBtn.addEventListener('click', function () {
        ui.showEdTagInput = !ui.showEdTagInput; render();
        if (ui.showEdTagInput && byId('pkEdTagInp')) { byId('pkEdTagInp').focus(); }
      });
    }
    if (ui.showEdTagInput && byId('pkBtnEdTagOk')) {
      var addT = function () {
        var added = addTagName(byId('pkEdTagInp').value);
        if (!added) { return; }
        if (it.tags.indexOf(added) < 0) { it.tags.push(added); }
        ui.showEdTagInput = false;
        if (!(editSession && editSession.itemId === it.id)) { it.updatedAt = nowMs(); saveData(); }
        showToast('已添加 #' + added); render();
      };
      byId('pkBtnEdTagOk').addEventListener('click', addT);
      byId('pkEdTagInp').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addT(); } });
    }

    root.querySelectorAll('[data-loc-exp]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var id = b.getAttribute('data-loc-exp');
        ui.locExpanded[id] = !ui.locExpanded[id];
        render();
      });
    });
    root.querySelectorAll('[data-inline-pick]').forEach(function (b) {
      b.addEventListener('click', function () {
        var val = b.getAttribute('data-inline-pick') || null;
        ui.inlineMoveTarget = ((val || null) === (it.folderId || null)) ? undefined : val;
        render();
      });
    });
    var inCancel = byId('pkBtnInlineMvCancel');
    if (inCancel) {
      inCancel.addEventListener('click', function () { ui.inlineMoveTarget = undefined; render(); });
    }
    var inOk = byId('pkBtnInlineMvOk');
    if (inOk) {
      inOk.addEventListener('click', function () {
        var dest = ui.inlineMoveTarget !== undefined ? ui.inlineMoveTarget : null;
        if ((dest || null) === (it.folderId || null)) { return; }
        if (dest && isFolderPrivate(dest) && !ui.privUnlocked) {
          openPinModal({ type: 'moveItem', itemId: it.id, folderId: dest });
          return;
        }
        applyMoveWithUndo(it, dest);
      });
    }
  }

  function bindTopbarGoTop(bar, scroller) {
    if (!bar || !scroller) { return; }
    var lastTap = { t: 0, x: 0, y: 0 }, down = { ok: false, x: 0, y: 0, moved: false };
    function goTop() {
      var was = scroller.scrollTop > 4;
      try { scroller.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { scroller.scrollTop = 0; }
      showToast(was ? '已回顶部' : '已在顶部');
    }
    bar.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button')) { down.ok = false; return; }
      down = { ok: e.pointerType !== 'mouse', x: e.clientX, y: e.clientY, moved: false };
    });
    bar.addEventListener('pointermove', function (e) {
      if (down.ok && (Math.abs(e.clientX - down.x) > 10 || Math.abs(e.clientY - down.y) > 10)) { down.moved = true; }
    });
    bar.addEventListener('pointerup', function (e) {
      if (!down.ok || down.moved || e.target.closest('button')) { down.ok = false; return; }
      down.ok = false;
      var now = Date.now();
      if (now - lastTap.t < 380 && Math.abs(e.clientX - lastTap.x) < 28 && Math.abs(e.clientY - lastTap.y) < 28) {
        lastTap = { t: 0, x: 0, y: 0 }; setTimeout(goTop, 0); return;
      }
      lastTap = { t: now, x: e.clientX, y: e.clientY };
    });
    bar.addEventListener('dblclick', function (e) {
      if (e.target.closest('button')) { return; }
      e.preventDefault();
      try { var s = window.getSelection(); if (s) { s.removeAllRanges(); } } catch (err) { }
      goTop();
    });
  }

  function bindPullGesture(sc) {
    var inner = byId('pkPullInner'), hint = byId('pkPullHint');
    if (!sc || !inner || !hint) { return; }
    var inFolder = ui.scope.indexOf('folder:') === 0;
    function canPull() { return !pullState.busy && sc.scrollTop <= 0; }
    var pullRaf = 0, pullResetT = 0, pullLastReady = null;
    function setPull(dy) {
      if (pullResetT) { clearTimeout(pullResetT); pullResetT = 0; }
      if (!pullState.active) {
        sc.classList.add('pulling');
        hint.classList.add('on');
        pullLastReady = null;
      }
      pullState.dy = dy;
      if (pullRaf) { return; }
      pullRaf = requestAnimationFrame(function () {
        pullRaf = 0;
        var k = Math.min(78, Math.max(0, pullState.dy - 16) * 0.42);
        inner.style.transform = 'translate3d(0,' + k.toFixed(1) + 'px,0)';
        var ready = pullState.dy > 110;
        if (ready !== pullLastReady) {
          pullLastReady = ready;
          hint.textContent = inFolder ? (ready ? '松手添加' : '下拉添加') : (ready ? '松手同步' : '下拉同步');
        }
      });
    }
    function resetPull(keep) {
      if (pullRaf) { cancelAnimationFrame(pullRaf); pullRaf = 0; }
      sc.classList.remove('pulling');
      inner.style.transition = 'transform .18s ease-out';
      inner.style.transform = keep ? 'translate3d(0,32px,0)' : '';
      if (pullResetT) { clearTimeout(pullResetT); }
      pullResetT = setTimeout(function () {
        pullResetT = 0;
        if (!pullState.active && !pullState.busy) { inner.style.transition = ''; }
      }, 200);
      if (!keep) { hint.classList.remove('on'); }
      pullState.dy = 0; pullState.active = false; pullLastReady = null;
    }
    function fire() {
      if (inFolder) { resetPull(false); createNewEntry(null, ui.scope.slice(7)); return; }
      pullState.busy = true;
      hint.classList.add('on'); hint.textContent = '同步中…'; resetPull(true);
      syncNow().then(function () { pullState.busy = false; resetPull(false); }, function () { pullState.busy = false; resetPull(false); });
    }
    sc.addEventListener('scroll', function () {
      if (sc.scrollTop > 2) {
        pullState.topLockUntil = Date.now() + 450;
        if (pullState.wDy > 0) { clearTimeout(pullState.wTimer); pullState.wTimer = null; pullState.wDy = 0; }
        if (pullState.active) { resetPull(false); }
      }
    }, { passive: true });
    sc.addEventListener('touchstart', function (e) {
      if (!canPull() || !e.touches || !e.touches[0]) { return; }
      pullState.on = true; pullState.x0 = e.touches[0].clientX; pullState.y0 = e.touches[0].clientY; pullState.dy = 0;
    }, { passive: true });
    sc.addEventListener('touchmove', function (e) {
      if (!pullState.on || !e.touches || !e.touches[0]) { return; }
      var dy = e.touches[0].clientY - pullState.y0, dx = e.touches[0].clientX - pullState.x0;
      if (dy <= 0 || !canPull()) { if (pullState.active) { resetPull(false); } pullState.on = false; return; }
      if (!pullState.active) { if (dy < 24 || Math.abs(dy) < Math.abs(dx) * 1.4) { if (Math.abs(dx) > 24) { pullState.on = false; } return; } pullState.active = true; }
      if (e.cancelable) { e.preventDefault(); }
      setPull(dy);
    }, { passive: false });
    sc.addEventListener('touchend', function () {
      if (!pullState.on) { return; }
      pullState.on = false;
      if (pullState.active) { pullState.suppressClick = true; setTimeout(function () { pullState.suppressClick = false; }, 140); }
      if (pullState.dy > 110) { fire(); } else if (pullState.active) { resetPull(false); }
    });
    sc.addEventListener('wheel', function (e) {
      if (e.ctrlKey || !canPull()) { return; }
      var now = Date.now();
      if (now < pullState.topLockUntil || now < pullState.wCool) { return; }
      if (e.deltaY < -2 && Math.abs(e.deltaY) > Math.abs(e.deltaX) * 1.5) {
        pullState.wDy = Math.min(180, pullState.wDy + Math.min(32, -e.deltaY * 0.28));
        if (pullState.wDy >= 28) { if (e.cancelable) { e.preventDefault(); } pullState.active = true; setPull(pullState.wDy); }
        clearTimeout(pullState.wTimer);
        pullState.wTimer = setTimeout(function () {
          pullState.wTimer = null;
          var trig = pullState.wDy > 110; pullState.wDy = 0;
          if (trig) { pullState.wCool = Date.now() + 900; fire(); }
          else if (pullState.active) { resetPull(false); }
        }, 180);
      } else if (pullState.wDy > 0 && e.deltaY > 2) { clearTimeout(pullState.wTimer); pullState.wTimer = null; pullState.wDy = 0; if (pullState.active) { resetPull(false); } }
    }, { passive: false });
  }

  function bindDropOverlay(curItem) {
    var overlay = byId('pkDropOverlay');
    if (!rootEl || !overlay) { return; }
    function hasFiles(e) {
      if (!e.dataTransfer || !e.dataTransfer.types) { return false; }
      for (var i = 0; i < e.dataTransfer.types.length; i++) { if (e.dataTransfer.types[i] === 'Files') { return true; } }
      return false;
    }
    rootEl.ondragenter = function (e) {
      if (!hasFiles(e)) { return; }
      e.preventDefault(); dragCounter++;
      overlay.innerHTML = uiIcon('upload', 32, 'var(--pk-a1-ink)') + '<b>松手添加到「' + esc(scopeTitle()) + '」</b>';
      overlay.classList.add('on');
    };
    rootEl.ondragover = function (e) { if (hasFiles(e)) { e.preventDefault(); } };
    rootEl.ondragleave = function (e) {
      if (!hasFiles(e)) { return; }
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) { overlay.classList.remove('on'); }
    };
    rootEl.ondrop = function (e) {
      if (!hasFiles(e)) { return; }
      e.preventDefault(); dragCounter = 0; overlay.classList.remove('on');
      if (e.dataTransfer.files && e.dataTransfer.files.length) {
        handlePickedFiles(e.dataTransfer.files, curItem);
      }
    };
  }

  function bindContextMenus() {
    if (!rootEl) { return; }
    rootEl.oncontextmenu = function (e) {
      var target = e.target.closest('[data-ctx-kind]');
      if (!target) { return; }
      e.preventDefault();
      openCtxMenu(e.clientX, e.clientY, target.getAttribute('data-ctx-kind'), target.getAttribute('data-ctx-id'));
    };
    var lpTimer = null, lpStart = null;
    rootEl.ontouchstart = function (e) {
      var target = e.target.closest('[data-ctx-kind]');
      if (!target || !e.touches || !e.touches[0]) { return; }
      var t = e.touches[0];
      lpStart = { x: t.clientX, y: t.clientY };
      clearTimeout(lpTimer);
      lpTimer = setTimeout(function () {
        lpTimer = null;
        pullState.suppressClick = true;
        setTimeout(function () { pullState.suppressClick = false; }, 320);
        openCtxMenu(lpStart.x, lpStart.y, target.getAttribute('data-ctx-kind'), target.getAttribute('data-ctx-id'));
      }, 450);
    };
    rootEl.ontouchmove = function (e) {
      if (!lpTimer || !lpStart || !e.touches || !e.touches[0]) { return; }
      var t = e.touches[0];
      if (Math.abs(t.clientX - lpStart.x) > 10 || Math.abs(t.clientY - lpStart.y) > 10) { clearTimeout(lpTimer); lpTimer = null; }
    };
    rootEl.ontouchend = function () { clearTimeout(lpTimer); lpTimer = null; };
    rootEl.ontouchcancel = function () { clearTimeout(lpTimer); lpTimer = null; };
  }

  function bindInteractions(curItem) {
    var dmask = byId('pkDrawerMask');
    if (dmask) { dmask.addEventListener('click', function () { setDrawerOpen(false); }); }
    var bFD = byId('pkBtnFoldDrawer');
    if (bFD) { bFD.addEventListener('click', function () { setDrawerOpen(!ui.drawerOpen); }); }

    var mobBack = byId('pkBtnMobBack');
    if (mobBack) {
      mobBack.addEventListener('click', function () { handleBack(); });
    }

    rootEl.querySelectorAll('[data-ov]').forEach(function (b) {
      b.addEventListener('click', function () {
        commitOrDiscardActiveEdit(true);
        ui.overviewMode = b.getAttribute('data-ov');
        ui.animateRowsOnce = true;
        ui.animateRightOnce = true;
        syncOverviewDefault();
        render();
      });
    });

    rootEl.querySelectorAll('[data-mid-folder]').forEach(function (el) {
      var openFolder = function (e) {
        if (pullState.suppressClick || (e && e.target && e.target.closest('[data-drill-folder]'))) { return; }
        commitOrDiscardActiveEdit(true);
        var fid = el.getAttribute('data-mid-folder');
        if (isFolderPrivate(fid) && !ui.privUnlocked) {
          openPinModal({ type: 'previewFolder', folderId: fid }); return;
        }
        if (isMobileWidth()) { navigateScope('folder:' + fid); return; }
        ui.previewFolderId = fid; ui.previewTag = null; ui.animateRightOnce = true; render();
      };
      el.addEventListener('click', openFolder);
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFolder(); }
      });
      el.addEventListener('dblclick', function () { navigateScope('folder:' + el.getAttribute('data-mid-folder'), 'forward'); });
    });
    rootEl.querySelectorAll('[data-drill-folder]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); navigateScope('folder:' + b.getAttribute('data-drill-folder'), 'forward'); });
    });

    rootEl.querySelectorAll('[data-mid-unfiled]').forEach(function (el) {
      var openUnfiled = function (e) {
        if (e && e.target && e.target.closest('[data-drill-unfiled]')) { return; }
        commitOrDiscardActiveEdit(true);
        if (isMobileWidth()) { navigateScope('smart:unfiled'); return; }
        ui.previewFolderId = '__unfiled__'; ui.previewTag = null; ui.animateRightOnce = true; render();
      };
      el.addEventListener('click', openUnfiled);
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openUnfiled(); }
      });
    });
    rootEl.querySelectorAll('[data-drill-unfiled]').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); navigateScope('smart:unfiled', 'forward'); });
    });

    /* 时间轴 D1 排序 / 胶囊筛选 / 轨道单击筛选与长按亮轨预览 */
    rootEl.querySelectorAll('[data-tl-sort]').forEach(function (b) {
      b.addEventListener('click', function () {
        var next = b.getAttribute('data-tl-sort');
        if (next === ui.timelineSort) { return; }
        animateTimelineTransition(function () { ui.timelineSort = next; });
      });
    });
    rootEl.querySelectorAll('[data-tl-lane]').forEach(function (b) {
      var lid = b.getAttribute('data-tl-lane');
      b.addEventListener('click', function () {
        if (lid === 'ALL' && ui.timelineLaneFilter === 'ALL') { return; }
        animateTimelineTransition(function () {
          ui.timelineLaneFilter = (lid === 'ALL' || ui.timelineLaneFilter === lid) ? 'ALL' : lid;
        });
      });
      if (lid !== 'ALL') {
        b.addEventListener('mouseenter', function () { if (!isMobileWidth()) { applyTimelineSpotlight(lid); } });
        b.addEventListener('mouseleave', function () { applyTimelineSpotlight(null); });
      }
    });
    var bClrTl = byId('pkBtnClearTlFilter');
    if (bClrTl) {
      bClrTl.addEventListener('click', function () {
        animateTimelineTransition(function () { ui.timelineLaneFilter = 'ALL'; });
      });
    }
    var tlHoldTimer = null, tlHoldTriggered = false;
    function endTlHold() {
      clearTimeout(tlHoldTimer); tlHoldTimer = null;
      if (tlHoldTriggered) {
        setTimeout(function () { tlHoldTriggered = false; }, 120);
        applyTimelineSpotlight(null);
      }
    }
    rootEl.querySelectorAll('[data-tl-rail]').forEach(function (btn) {
      var fk = btn.getAttribute('data-tl-rail');
      btn.addEventListener('mouseenter', function () {
        if (!isMobileWidth() && !tlHoldTriggered) { applyTimelineSpotlight(fk); }
      });
      btn.addEventListener('mouseleave', function () {
        if (!tlHoldTriggered) { applyTimelineSpotlight(null); }
        endTlHold();
      });
      btn.addEventListener('pointerdown', function (e) {
        if (e.button && e.button !== 0) { return; }
        clearTimeout(tlHoldTimer);
        tlHoldTriggered = false;
        tlHoldTimer = setTimeout(function () {
          tlHoldTriggered = true;
          applyTimelineSpotlight(fk);
        }, 240);
      });
      btn.addEventListener('pointerup', endTlHold);
      btn.addEventListener('pointercancel', endTlHold);
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (tlHoldTriggered) { tlHoldTriggered = false; return; }
        applyTimelineSpotlight(null);
        animateTimelineTransition(function () {
          ui.timelineLaneFilter = (ui.timelineLaneFilter === fk) ? 'ALL' : fk;
        });
      });
    });
    rootEl.querySelectorAll('[data-tl-item]').forEach(function (btn) {
      var id = btn.getAttribute('data-tl-item');
      var row = btn.closest ? btn.closest('.pk-tl-row') : null;
      var fk = row ? row.getAttribute('data-folder-key') : null;
      btn.addEventListener('mouseenter', function () {
        if (!isMobileWidth() && fk) { applyTimelineSpotlight(fk); }
      });
      btn.addEventListener('mouseleave', function () { applyTimelineSpotlight(null); });
      btn.addEventListener('click', function () {
        if (pullState.suppressClick) { return; }
        commitOrDiscardActiveEdit(true);
        ui.previewFolderId = null; ui.previewTag = null;
        ui.selectedId = id;
        ui.editorMode = 'read';
        ui.mobileAnim = 'fwd';
        ui.mobileStep = 'doc';
        ui.showLinkInput = false;
        ui.showEdTagInput = false;
        ui.inlineMoveTarget = undefined;
        ui.animateRightOnce = true;
        render();
      });
    });

    rootEl.querySelectorAll('[data-mid-tag]').forEach(function (b) {
      b.addEventListener('click', function () {
        commitOrDiscardActiveEdit(true);
        var tn = b.getAttribute('data-mid-tag');
        if (isMobileWidth()) { navigateScope('tag:' + tn); return; }
        ui.previewTag = tn; ui.previewFolderId = null; ui.animateRightOnce = true; render();
      });
    });

    rootEl.querySelectorAll('[data-pick-item]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (pullState.suppressClick) { return; }
        commitOrDiscardActiveEdit(true);
        ui.previewFolderId = null; ui.previewTag = null;
        ui.selectedId = b.getAttribute('data-pick-item');
        ui.editorMode = 'read';
        ui.mobileAnim = 'fwd';
        ui.mobileStep = 'doc';
        ui.showLinkInput = false;
        ui.showEdTagInput = false;
        ui.inlineMoveTarget = undefined;
        ui.animateRightOnce = true;
        render();
      });
    });

    var bPE = byId('pkBtnPrevEnter');
    if (bPE && ui.previewFolderId) { bPE.addEventListener('click', function () { navigateScope('folder:' + ui.previewFolderId, 'forward'); }); }
    var bPEF = byId('pkBtnPrevEditFolder');
    if (bPEF && ui.previewFolderId && ui.previewFolderId !== '__unfiled__') {
      bPEF.addEventListener('click', function () {
        ui.folderModal = { mode: 'edit', folderId: ui.previewFolderId };
        render();
      });
    }
    var bECF = byId('pkBtnEditCurFolder');
    if (bECF && ui.scope.indexOf('folder:') === 0) {
      bECF.addEventListener('click', function () {
        ui.folderModal = { mode: 'edit', folderId: ui.scope.slice(7) };
        render();
      });
    }
    var bCycSort = byId('pkBtnCycleSort');
    if (bCycSort) {
      bCycSort.addEventListener('click', function () {
        var order = ['updated', 'created', 'name', 'size'];
        var idx = order.indexOf(prefs.sortBy || 'updated');
        prefs.sortBy = order[(idx + 1) % order.length];
        savePrefs();
        animateMidReorder(function () { render(); });
      });
    }
    var bFlipSort = byId('pkBtnFlipSort');
    if (bFlipSort) {
      bFlipSort.addEventListener('click', function () {
        prefs.sortDir = prefs.sortDir === 'asc' ? 'desc' : 'asc';
        savePrefs();
        animateMidReorder(function () { render(); });
      });
    }
    var bMore = byId('pkBtnMoreMenu');
    if (bMore) {
      bMore.addEventListener('click', function () {
        ui.moreMenuModal = true;
        render();
      });
    }
    var bPA = byId('pkBtnPrevAdd');
    if (bPA && ui.previewFolderId) {
      bPA.addEventListener('click', function () {
        var pf = ui.previewFolderId;
        transitionWithFlip('forward', function () {
          ui.scope = 'folder:' + pf;
          createNewEntry(null, pf, true);
        }, {
          onDone: function () {
            var ti = byId('pkEdTitle');
            if (ti) { try { ti.focus({ preventScroll: true }); } catch (e) { ti.focus(); } }
          }
        });
      });
    }
    var bPEU = byId('pkBtnPrevEnterUnfiled');
    if (bPEU) { bPEU.addEventListener('click', function () { navigateScope('smart:unfiled', 'forward'); }); }
    var bPAU = byId('pkBtnPrevAddUnfiled');
    if (bPAU) {
      bPAU.addEventListener('click', function () {
        transitionWithFlip('forward', function () {
          ui.scope = 'smart:unfiled';
          createNewEntry(null, null, true);
        }, {
          onDone: function () {
            var ti = byId('pkEdTitle');
            if (ti) { try { ti.focus({ preventScroll: true }); } catch (e) { ti.focus(); } }
          }
        });
      });
    }
    var bPET = byId('pkBtnPrevEnterTag');
    if (bPET && ui.previewTag) { bPET.addEventListener('click', function () { navigateScope('tag:' + ui.previewTag, 'forward'); }); }

    rootEl.querySelectorAll('[data-prev-go-folder]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (pullState.suppressClick) { return; }
        var childId = b.getAttribute('data-prev-go-folder');
        if (isFolderPrivate(childId) && !ui.privUnlocked) {
          openPinModal({ type: 'scope', scope: 'folder:' + childId, flipDir: 'forward' });
          return;
        }
        var curPrevId = ui.previewFolderId;
        if (!curPrevId || curPrevId === '__unfiled__') { navigateScope('folder:' + childId, 'forward'); return; }
        transitionWithFlip('forward', function () {
          ui.scope = 'folder:' + curPrevId;
          ui.previewFolderId = childId;
          ui.previewTag = null;
          ui.selectedId = null;
          ui.showLinkInput = false;
          ui.showEdTagInput = false;
          ui.inlineMoveTarget = undefined;
          ui.animateRightOnce = true;
          ui.animateRowsOnce = true;
        });
      });
    });
    rootEl.querySelectorAll('[data-prev-open-item]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (pullState.suppressClick) { return; }
        var fid = b.getAttribute('data-folder-id'), iid = b.getAttribute('data-prev-open-item');
        transitionWithFlip('forward', function () {
          ui.scope = 'folder:' + fid; ui.previewFolderId = null; ui.previewTag = null;
          ui.selectedId = iid; ui.editorMode = 'read'; ui.mobileStep = 'doc';
          ui.showLinkInput = false; ui.showEdTagInput = false; ui.inlineMoveTarget = undefined;
          ui.animateRightOnce = true;
        });
      });
    });
    rootEl.querySelectorAll('[data-prev-open-unfiled]').forEach(function (b) {
      b.addEventListener('click', function () {
        var iid = b.getAttribute('data-prev-open-unfiled');
        transitionWithFlip('forward', function () {
          ui.scope = 'smart:unfiled'; ui.previewFolderId = null; ui.selectedId = iid; ui.editorMode = 'read'; ui.mobileStep = 'doc';
          ui.showLinkInput = false; ui.showEdTagInput = false; ui.inlineMoveTarget = undefined;
          ui.animateRightOnce = true;
        });
      });
    });
    rootEl.querySelectorAll('[data-prev-open-tag]').forEach(function (b) {
      b.addEventListener('click', function () {
        var tn = b.getAttribute('data-prev-open-tag'), iid = b.getAttribute('data-item-id');
        transitionWithFlip('forward', function () {
          ui.scope = 'tag:' + tn; ui.previewTag = null; ui.selectedId = iid; ui.editorMode = 'read'; ui.mobileStep = 'doc';
          ui.showLinkInput = false; ui.showEdTagInput = false; ui.inlineMoveTarget = undefined;
          ui.animateRightOnce = true;
        });
      });
    });

    var bMidUp = byId('pkBtnMidUp');
    if (bMidUp) {
      bMidUp.addEventListener('click', function () { stepUpScope(); });
    }

    var bFab = byId('pkFab'); if (bFab) { bFab.addEventListener('click', function () { createNewEntry(); }); }
    var bMidNew = byId('pkBtnMidNew'); if (bMidNew) { bMidNew.addEventListener('click', function () { createNewEntry(); }); }
    var openNewFolderModal = function () {
      var pfid = ui.scope.indexOf('folder:') === 0 ? ui.scope.slice(7) : null;
      ui.folderModal = { mode: 'create', parentId: pfid };
      render();
    };
    var bMidSub = byId('pkBtnMidSubNew'); if (bMidSub) { bMidSub.addEventListener('click', openNewFolderModal); }
    var bMobFolder = byId('pkBtnMobFolderNew'); if (bMobFolder) { bMobFolder.addEventListener('click', openNewFolderModal); }
    rootEl.querySelectorAll('[data-empty-new-item]').forEach(function (b) {
      b.addEventListener('click', function () { createNewEntry(); });
    });
    rootEl.querySelectorAll('[data-empty-new-folder]').forEach(function (b) {
      b.addEventListener('click', openNewFolderModal);
    });

    var midF = byId('pkMidFilterInp');
    if (midF) {
      midF.addEventListener('input', function () {
        ui.midFilter = midF.value;
        var pos = midF.selectionStart;
        render();
        var nf = byId('pkMidFilterInp');
        if (nf) { nf.focus(); try { nf.setSelectionRange(pos, pos); } catch (e) { } }
      });
    }

    var bCmd = byId('pkBtnTopCmd'); if (bCmd) { bCmd.addEventListener('click', openCmdModal); }
    var bFull = byId('pkBtnToggleFull'); if (bFull) { bFull.addEventListener('click', toggleFullWidthWithFlip); }
    var bEdSave = byId('pkBtnEdSave');
    if (bEdSave && curItem) {
      bEdSave.addEventListener('click', function () { saveCurrentEditor(curItem); });
    }
    var bEdUndo = byId('pkBtnEdUndo');
    if (bEdUndo && curItem) {
      bEdUndo.addEventListener('click', function () { undoCurrentEditor(curItem); });
    }
    var bMode = byId('pkBtnTopMode');
    if (bMode && curItem) {
      bMode.addEventListener('click', function () {
        beginEditSession(curItem, false, null);
        ui.editorMode = 'edit';
        ui.animateRightOnce = false;
        ui.modeSwapOnce = true;
        render();
        setTimeout(function () { var b = byId('pkEdBody'); if (b) { b.focus(); } }, 20);
      });
    }
    var bPin = byId('pkBtnTopPin');
    if (bPin && curItem) {
      bPin.addEventListener('click', function () {
        curItem.starred = !curItem.starred;
        if (!(editSession && editSession.itemId === curItem.id)) {
          curItem.updatedAt = nowMs(); saveData();
        }
        popTargetSel = '#pkBtnTopPin';
        showToast(curItem.starred ? '已星标' : '已取消星标');
        render();
      });
    }
    var bTr = byId('pkBtnTopTrash');
    if (bTr && curItem) {
      bTr.addEventListener('click', function () {
        if (editSession && editSession.itemId === curItem.id) {
          var wasBlankNew = editSession.isNew && !isEditDirty(curItem, editSession);
          commitOrDiscardActiveEdit(true);
          if (wasBlankNew) {
            if (isMobileWidth()) { ui.mobileStep = 'list'; }
            render();
            return;
          }
        }
        curItem.deletedAt = curItem.deletedAt ? 0 : nowMs();
        curItem.updatedAt = nowMs(); saveData();
        showToast(curItem.deletedAt ? '已移入回收站' : '已还原', curItem.deletedAt ? function () { curItem.deletedAt = 0; saveData(); render(); } : null);
        if (isMobileWidth()) { ui.mobileStep = 'list'; }
        render();
      });
    }

    var mainScroll = byId('pkMainScroll');
    if (mainScroll && curItem && !ui.previewFolderId && !ui.previewTag) { bindEditorPane(mainScroll, curItem); }
    var midScroll = byId('pkMidScroll');
    bindTopbarGoTop(byId('pkTopbar'), mainScroll || midScroll);
    bindPullGesture(midScroll);
    bindDropOverlay(curItem);
    bindContextMenus();

    /* 总览三段滑动物理胶囊补间 */
    var ovPill = byId('pkOvPill');
    var targetOv = ui.overviewMode === 'folder' ? 1 : (ui.overviewMode === 'tag' ? 2 : 0);
    if (ovPill) {
      if (prevOvIndex !== targetOv) {
        requestAnimationFrame(function () {
          ovPill.style.transform = 'translateX(' + (targetOv * 100) + '%)';
        });
      } else {
        ovPill.style.transform = 'translateX(' + (targetOv * 100) + '%)';
      }
    }
    prevOvIndex = targetOv;
  }

  function render() {
    if (!rootEl || !isOpenFlag) { return; }
    var mob = isMobileWidth();
    var curItem = itemById(ui.selectedId);
    var hasPrev = !!(ui.previewFolderId || ui.previewTag);
    var mainMode = (mob && ui.mobileStep === 'list') ? 'list' : (hasPrev ? 'preview' : 'doc');
    var midKey = ui.scope + '|' + ui.overviewMode + '|' + (ui.midFilter || '');
    var mainKey = (mob && ui.mobileStep === 'list')
      ? ('moblist:' + midKey)
      : (ui.previewFolderId ? ('pf:' + ui.previewFolderId)
        : (ui.previewTag ? ('pt:' + ui.previewTag) : ('doc:' + (curItem ? curItem.id : ''))));
    var prevSideScroll = rootEl.querySelector ? rootEl.querySelector('.pk-side-scroll') : null;
    var prevSideTop = prevSideScroll ? prevSideScroll.scrollTop : 0;
    var prevMidEl = byId('pkMidScroll');
    var prevMidTop = (prevMidEl && lastMidScrollKey === midKey) ? prevMidEl.scrollTop : 0;
    var prevMainEl = byId('pkMainScroll');
    var prevMainTop = (prevMainEl && lastMainScrollKey === mainKey) ? prevMainEl.scrollTop : 0;
    cancelActiveFlip();
    applyPocketPrefs();
    rootEl.setAttribute('data-mob-step', ui.mobileStep);
    rootEl.setAttribute('data-pk-rm', isReducedMotion() ? '1' : '0');
    rootEl.classList.toggle('is-full', !!ui.fullWidth);
    rootEl.classList.toggle('drawer-open', !!ui.drawerOpen);
    var showSaveFab = mainMode === 'doc' && !!curItem && ui.editorMode === 'edit';
    rootEl.classList.toggle('is-editing', showSaveFab);

    var rightInner = '';
    if (mob && ui.mobileStep === 'list') {
      rightInner = renderMidColumnHtml(true);
    } else if (ui.previewFolderId) {
      rightInner = renderFolderPreviewHtml(ui.previewFolderId);
    } else if (ui.previewTag) {
      rightInner = renderTagPreviewHtml(ui.previewTag);
    } else {
      rightInner = renderEditorPaneHtml(curItem);
    }

    var mobAnimCls = (mob && ui.mobileAnim === 'fwd') ? ' pk-mob-fwd' : ((mob && ui.mobileAnim === 'back') ? ' pk-mob-back' : '');

    rootEl.innerHTML =
      '<div class="pk-drawer-mask" id="pkDrawerMask"></div>' +
      '<aside class="pk-side' + (mob && ui.mobileStep === 'nav' ? mobAnimCls : '') + '" id="pkSideCol">' + renderSidebarHtml() + '</aside>' +
      '<div class="pk-stage" id="pkStage">' +
        '<div class="pk-stage-track" id="pkStageTrack">' +
          (mob ? '' : '<section class="pk-mid" id="pkMidCol">' + renderMidColumnHtml(false) + '</section>') +
          '<main class="pk-main' + (mob && ui.mobileStep !== 'nav' ? mobAnimCls : '') + '" id="pkMainCol">' +
            renderTopBarHtml(mainMode, mob) +
            (mob && ui.mobileStep === 'list'
              ? rightInner + '<button type="button" class="pk-fab" id="pkFab">' + uiIcon('plus', 21, '#fff') + '</button>'
              : '<div class="pk-scroll" id="pkMainScroll">' + rightInner + '</div>' +
                (showSaveFab ? '<button type="button" class="pk-save-fab" id="pkBtnEdSave" title="保存">' + uiIcon('check', 15, '#fff') + '<span>保存</span></button>' : '')) +
          '</main>' +
        '</div>' +
      '</div>' +
      '<div class="pk-drop-overlay" id="pkDropOverlay"></div>' +
      '<div class="pk-toast" id="pkToast"></div>' +
      '<div class="pk-ctx" id="pkCtxMenu"></div>' +
      '<div class="pk-modal-wrap' + (ui.cmdOpen ? ' on' : '') + '" id="pkCmdWrap"><div class="pk-modal" id="pkCmdModal"></div></div>' +
      '<div class="pk-modal-wrap' + (ui.folderModal ? ' on' : '') + '" id="pkFolderWrap"><div class="pk-modal" id="pkFolderModal"></div></div>' +
      '<div class="pk-modal-wrap' + (ui.multiFileModal ? ' on' : '') + '" id="pkMultiWrap"><div class="pk-modal" id="pkMultiModal"></div></div>' +
      '<div class="pk-modal-wrap' + (ui.moveModal ? ' on' : '') + '" id="pkMoveWrap"><div class="pk-modal" id="pkMoveModal"></div></div>' +
      '<div class="pk-modal-wrap' + (ui.renameModal ? ' on' : '') + '" id="pkRenameWrap"><div class="pk-modal" id="pkRenameModal"></div></div>' +
      '<div class="pk-modal-wrap' + (ui.accentModal ? ' on' : '') + '" id="pkAccentWrap"><div class="pk-modal" id="pkAccentModal"></div></div>' +
      '<div class="pk-modal-wrap' + (ui.pinModal ? ' on' : '') + '" id="pkPinWrap"><div class="pk-modal" id="pkPinModal"></div></div>' +
      '<div class="pk-modal-wrap' + (ui.exitModal ? ' on' : '') + '" id="pkExitWrap"><div class="pk-modal" id="pkExitModal"></div></div>' +
      '<div class="pk-modal-wrap' + (ui.moreMenuModal ? ' on' : '') + '" id="pkMoreWrap"><div class="pk-modal" id="pkMoreModal"></div></div>';

    ui.animateRightOnce = false;
    ui.animateRowsOnce = false;
    ui.modeSwapOnce = false;
    ui.mobileAnim = '';
    lastMidScrollKey = midKey;
    lastMainScrollKey = mainKey;
    if (popTargetSel) {
      var popEl = rootEl.querySelector(popTargetSel);
      popTargetSel = '';
      if (popEl && !isReducedMotion()) {
        popEl.classList.remove('pk-pop');
        popEl.offsetWidth;
        popEl.classList.add('pk-pop');
      }
    }

    if (prevSideTop) {
      var nextSideScroll = rootEl.querySelector ? rootEl.querySelector('.pk-side-scroll') : null;
      if (nextSideScroll) { nextSideScroll.scrollTop = prevSideTop; }
    }
    if (prevMidTop) {
      var nMidSc = byId('pkMidScroll');
      if (nMidSc) { nMidSc.scrollTop = prevMidTop; }
    }
    if (prevMainTop) {
      var nMainSc = byId('pkMainScroll');
      if (nMainSc) { nMainSc.scrollTop = prevMainTop; }
    }

    bindSidebar(byId('pkSideCol'));
    bindInteractions(curItem);
    if (ui.cmdOpen) { renderCmdModal(); }
    if (ui.folderModal) { renderNewFolderModal(); }
    if (ui.multiFileModal) { renderMultiFileModal(); }
    if (ui.moveModal) { renderMoveModal(); }
    if (ui.renameModal) { renderRenameModal(); }
    if (ui.accentModal) { renderAccentModal(); }
    if (ui.pinModal) { renderPinModal(); }
    if (ui.exitModal) { renderExitModal(); }
    if (ui.moreMenuModal) { renderMoreMenuModal(); }
    var moreWrap = byId('pkMoreWrap');
    if (moreWrap && ui.moreMenuModal) {
      moreWrap.onclick = function (ev) { if (ev.target === moreWrap) { ui.moreMenuModal = false; render(); } };
    }
  }

  function hasHorizScrollAncestor(node) {
    var cur = node;
    while (cur && cur !== rootEl) {
      if (cur.scrollWidth && cur.clientWidth && cur.scrollWidth > cur.clientWidth + 2) {
        var cs = getComputedStyle(cur);
        var ox = cs ? cs.overflowX : '';
        if (ox === 'auto' || ox === 'scroll') { return true; }
      }
      cur = cur.parentNode;
    }
    return false;
  }

  function bindEdgeAndTrackpadGestures() {
    if (!rootEl) { return; }
    var edgeSt = { on: false, mode: '', x0: 0, y0: 0, dx: 0, dy: 0 };
    rootEl.addEventListener('touchstart', function (e) {
      if (!isOpenFlag || !isMobileWidth() || !e.touches || e.touches.length !== 1) { edgeSt.on = false; return; }
      if (ui.ctxMenu || ui.pinModal || ui.moveModal || ui.renameModal || ui.accentModal || ui.multiFileModal || ui.folderModal || ui.cmdOpen || ui.exitModal) {
        edgeSt.on = false; return;
      }
      if (e.target && e.target.closest && (e.target.closest('[data-tl-rail]') || hasHorizScrollAncestor(e.target))) {
        edgeSt.on = false; return;
      }
      var t = e.touches[0];
      if (ui.drawerOpen) {
        edgeSt = { on: true, mode: 'drawerClose', x0: t.clientX, y0: t.clientY, dx: 0, dy: 0 };
      } else if (t.clientX <= 44) {
        edgeSt = { on: true, mode: 'edgeBack', x0: t.clientX, y0: t.clientY, dx: 0, dy: 0 };
      } else {
        edgeSt.on = false;
      }
    }, { passive: true });
    rootEl.addEventListener('touchmove', function (e) {
      if (!edgeSt.on || !e.touches || !e.touches[0]) { return; }
      var t = e.touches[0];
      edgeSt.dx = t.clientX - edgeSt.x0;
      edgeSt.dy = t.clientY - edgeSt.y0;
    }, { passive: true });
    rootEl.addEventListener('touchend', function () {
      if (!edgeSt.on) { return; }
      var st = edgeSt;
      edgeSt.on = false;
      if (st.mode === 'drawerClose' && st.dx <= -56 && Math.abs(st.dx) > Math.abs(st.dy) * 1.4) {
        setDrawerOpen(false);
      } else if (st.mode === 'edgeBack' && st.dx >= 64 && Math.abs(st.dx) > Math.abs(st.dy) * 1.5) {
        handleBack();
      }
    }, { passive: true });
    rootEl.addEventListener('touchcancel', function () { edgeSt.on = false; }, { passive: true });

    var wheelState = {
      ax: 0, ay: 0, idleT: null, unlockT: null,
      locked: false, lockDir: 0, lockAt: 0, minAbs: 0
    };
    rootEl.addEventListener('wheel', function (e) {
      if (!isOpenFlag || isMobileWidth() || e.ctrlKey) { return; }
      if (ui.ctxMenu || ui.pinModal || ui.moveModal || ui.renameModal || ui.accentModal || ui.multiFileModal || ui.folderModal || ui.cmdOpen || ui.exitModal) { return; }
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || hasHorizScrollAncestor(e.target))) { return; }
      if (Math.abs(e.deltaX) <= 0 && Math.abs(e.deltaY) <= 0) { return; }
      var now = Date.now();
      if (wheelState.locked) {
        clearTimeout(wheelState.unlockT);
        wheelState.unlockT = setTimeout(function () {
          wheelState.locked = false; wheelState.ax = 0; wheelState.ay = 0;
        }, 160);
        var curDir = e.deltaX > 1 ? 1 : (e.deltaX < -1 ? -1 : 0);
        var curAbs = Math.abs(e.deltaX);
        if (curAbs > 0 && (wheelState.minAbs === 0 || curAbs < wheelState.minAbs)) {
          wheelState.minAbs = curAbs;
        }
        var reversed = curDir !== 0 && curDir !== wheelState.lockDir && curAbs >= 10 && curAbs > Math.abs(e.deltaY) * 1.2;
        var reaccel = wheelState.minAbs > 0 && wheelState.minAbs <= 6 && curAbs >= 24 && curAbs > Math.abs(e.deltaY) * 1.2;
        if (now - wheelState.lockAt >= 280 && (reversed || reaccel)) {
          wheelState.locked = false; wheelState.ax = 0; wheelState.ay = 0;
        } else {
          return;
        }
      }
      wheelState.ax += e.deltaX;
      wheelState.ay += e.deltaY;
      clearTimeout(wheelState.idleT);
      wheelState.idleT = setTimeout(function () { wheelState.ax = 0; wheelState.ay = 0; }, 160);
      if (Math.abs(wheelState.ax) > Math.abs(wheelState.ay) * 1.35 && Math.abs(wheelState.ax) >= 95) {
        var dir = wheelState.ax > 0 ? 1 : -1;
        wheelState.ax = 0; wheelState.ay = 0;
        wheelState.locked = true;
        wheelState.lockDir = dir;
        wheelState.lockAt = now;
        wheelState.minAbs = Math.abs(e.deltaX);
        clearTimeout(wheelState.unlockT);
        wheelState.unlockT = setTimeout(function () {
          wheelState.locked = false; wheelState.ax = 0; wheelState.ay = 0;
        }, 160);
        if (dir < 0) { handleBack(); }
        else { stepForwardPreview(); }
      }
    }, { passive: true });
  }

  function ensureRoot() {
    if (rootEl) { return rootEl; }
    rootEl = document.createElement('div');
    rootEl.className = 'pocket-root';
    rootEl.id = 'pocketRoot';
    rootEl.hidden = true;
    document.body.appendChild(rootEl);

    document.addEventListener('click', function (e) {
      if (ui.ctxMenu && !e.target.closest('#pkCtxMenu')) { closeCtxMenu(); }
    });
    document.addEventListener('keydown', function (e) {
      if (!isOpenFlag) { return; }
      var keyLow = String(e.key).toLowerCase();
      if ((e.metaKey || e.ctrlKey) && keyLow === 'k') {
        e.preventDefault(); openCmdModal();
      } else if ((e.metaKey || e.ctrlKey) && keyLow === 's') {
        if (ui.editorMode === 'edit' && !ui.previewFolderId && !ui.previewTag) {
          var edItem = itemById(ui.selectedId);
          if (edItem) { e.preventDefault(); saveCurrentEditor(edItem); }
        }
      } else if ((e.altKey && e.key === 'ArrowLeft') || (e.metaKey && e.key === '[')) {
        e.preventDefault(); handleBack();
      } else if ((e.altKey && e.key === 'ArrowRight') || (e.metaKey && e.key === ']')) {
        e.preventDefault(); stepForwardPreview();
      } else if (e.key === 'Escape') {
        handleBack();
      }
    });
    bindEdgeAndTrackpadGestures();
    lastResizeMob = isMobileWidth();
    lastResizeW = window.innerWidth || 0;
    window.addEventListener('resize', function () {
      if (!isOpenFlag) { return; }
      var curMob = isMobileWidth();
      var curW = window.innerWidth || 0;
      var ae = document.activeElement;
      var inEditorFocus = !!(ae && rootEl && rootEl.contains(ae)
        && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable));
      if (curMob === lastResizeMob && Math.abs(curW - lastResizeW) < 4) { return; }
      if (inEditorFocus && curMob === lastResizeMob) {
        lastResizeW = curW;
        return;
      }
      lastResizeMob = curMob;
      lastResizeW = curW;
      render();
    });
    if (window.visualViewport && window.visualViewport.addEventListener) {
      var updateKbInset = function () {
        if (!rootEl) { return; }
        var vv = window.visualViewport;
        var kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
        rootEl.style.setProperty('--pk-kb', kb + 'px');
      };
      window.visualViewport.addEventListener('resize', updateKbInset);
      window.visualViewport.addEventListener('scroll', updateKbInset, { passive: true });
    }
    return rootEl;
  }

  function collectFullFlipTargets(mainEl) {
    var map = {};
    if (!mainEl) { return map; }
    var rootR = mainEl.getBoundingClientRect();
    function add(key, el) {
      if (!el || map[key]) { return; }
      var r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) { return; }
      if (r.bottom < rootR.top - 120 || r.top > rootR.bottom + 120) { return; }
      map[key] = { el: el, left: r.left, top: r.top };
    }
    add('top:crumb', mainEl.querySelector('.pk-crumb'));
    add('top:acts', mainEl.querySelector('.pk-topbar-r'));
    add('doc:title', mainEl.querySelector('.pk-ed-title, .pk-read-title'));
    add('doc:meta', mainEl.querySelector('.pk-ed-meta'));
    var edBody = mainEl.querySelector('#pkEdBody');
    if (edBody && !edBody.hidden) { add('doc:body', edBody); }
    var mdPrev = mainEl.querySelector('#pkMdPrev');
    if (mdPrev && !mdPrev.hidden) { add('doc:prev', mdPrev); }
    var readMd = mainEl.querySelector('#pkReadMd');
    if (readMd) {
      var kids = readMd.children || [];
      var maxMd = Math.min(kids.length, 40);
      for (var mi = 0; mi < maxMd; mi++) {
        add('doc:md:' + mi, kids[mi]);
      }
    }
    add('doc:mdbar', mainEl.querySelector('#pkMdBar'));
    add('doc:tools', mainEl.querySelector('.pk-ed-tools'));
    var secs = mainEl.querySelectorAll('.pk-ed-section');
    for (var si = 0; si < secs.length; si++) { add('doc:sec:' + si, secs[si]); }
    add('prev:head', mainEl.querySelector('.pk-prev-head'));
    var psecs = mainEl.querySelectorAll('.pk-prev-sec');
    for (var psi = 0; psi < psecs.length; psi++) { add('prev:sec:' + psi, psecs[psi]); }
    var prows = mainEl.querySelectorAll('.pk-prev-row');
    for (var pri = 0; pri < prows.length; pri++) {
      var fk = prows[pri].getAttribute('data-flip-id') || ('idx:' + pri);
      add('prev:row:' + fk, prows[pri]);
    }
    return map;
  }

  function toggleFullWidthWithFlip() {
    if (!rootEl || isMobileWidth() || isReducedMotion()) {
      ui.fullWidth = !ui.fullWidth;
      ui.animateRightOnce = false;
      render();
      return;
    }
    cancelActiveFlip();
    var main0 = byId('pkMainCol');
    if (!main0) {
      ui.fullWidth = !ui.fullWidth;
      render();
      return;
    }
    var expanding = !ui.fullWidth;
    var rootRect = rootEl.getBoundingClientRect();
    var beforeMap = collectFullFlipTargets(main0);
    var sc0 = byId('pkMainScroll');
    var prevScroll = sc0 ? sc0.scrollTop : 0;
    var ae = document.activeElement;
    var activeId = (ae && main0.contains(ae) && ae.id) ? ae.id : '';
    var selS = (activeId && typeof ae.selectionStart === 'number') ? ae.selectionStart : -1;
    var selE = (activeId && typeof ae.selectionEnd === 'number') ? ae.selectionEnd : -1;

    var ghosts = [];
    var slideDist = 0;
    if (expanding) {
      var side0 = byId('pkSideCol');
      var mid0 = byId('pkMidCol');
      var leftEdgeRight = 0;
      if (side0) { leftEdgeRight = Math.max(leftEdgeRight, side0.getBoundingClientRect().right - rootRect.left); }
      if (mid0) { leftEdgeRight = Math.max(leftEdgeRight, mid0.getBoundingClientRect().right - rootRect.left); }
      slideDist = Math.round(Math.max(180, leftEdgeRight));
      [
        { el: side0, scrollSel: '.pk-side-scroll' },
        { el: mid0, scrollSel: '.pk-mid-scroll' }
      ].forEach(function (spec) {
        var col = spec.el;
        if (!col) { return; }
        var cr = col.getBoundingClientRect();
        if (cr.width <= 0 || cr.height <= 0) { return; }
        var oldSc = spec.scrollSel ? col.querySelector(spec.scrollSel) : null;
        var oldTop = oldSc ? oldSc.scrollTop : 0;
        var cl = col.cloneNode(true);
        stripCloneIds(cl);
        cl.setAttribute('aria-hidden', 'true');
        cl.classList.add('pk-full-ghost');
        cl.style.left = Math.round(cr.left - rootRect.left) + 'px';
        cl.style.top = Math.round(cr.top - rootRect.top) + 'px';
        cl.style.width = Math.round(cr.width) + 'px';
        cl.style.height = Math.round(cr.height) + 'px';
        cl.style.transform = 'translate3d(0,0,0)';
        ghosts.push({ el: cl, scrollSel: spec.scrollSel, scrollTop: oldTop });
      });
    }

    ui.fullWidth = expanding;
    ui.animateRightOnce = false;
    ui.animateRowsOnce = false;
    render();

    var sc1 = byId('pkMainScroll');
    if (sc1 && prevScroll) { sc1.scrollTop = prevScroll; }
    if (activeId) {
      var ae1 = byId(activeId);
      if (ae1 && ae1.focus) {
        ae1.focus();
        if (selS >= 0 && ae1.setSelectionRange) {
          try { ae1.setSelectionRange(selS, selE >= 0 ? selE : selS); } catch (e) { }
        }
      }
    }

    var main1 = byId('pkMainCol');
    if (!main1 || !main1.animate) { return; }
    rootEl.classList.add('is-full-animating');
    for (var gi = 0; gi < ghosts.length; gi++) {
      var gh = ghosts[gi];
      rootEl.appendChild(gh.el);
      if (gh.scrollSel && gh.scrollTop) {
        var gSc = gh.el.querySelector(gh.scrollSel);
        if (gSc) { gSc.scrollTop = gh.scrollTop; }
      }
    }

    var afterMap = collectFullFlipTargets(main1);
    var speed = Math.max(0.25, motionSpeed());
    // 与主应用 focusDir / 抽屉统一的强非线性曲线（expo-out：利落起步 + 丝滑慢收）
    var ease = (window.AR && AR.Motion && AR.Motion.ease)
      ? AR.Motion.ease(expanding ? 'emphasized' : 'quint')
      : 'cubic-bezier(0.16, 1, 0.3, 1)';
    var dur = Math.max(240, Math.round((expanding ? 420 : 380) / speed));
    var anims = [];
    var flippedEls = [];

    // 先同步写入所有首帧 transform，杜绝 render() 与首帧合成之间的 1 帧闪烁
    var pendingFlips = [];
    Object.keys(beforeMap).forEach(function (key) {
      var b = beforeMap[key];
      var a = afterMap[key];
      if (!a || !a.el || !a.el.animate) { return; }
      var dx = Math.round(b.left - a.left);
      var dy = Math.round(b.top - a.top);
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) { return; }
      a.el.classList.add('pk-full-flip-item');
      a.el.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)';
      flippedEls.push(a.el);
      pendingFlips.push({ el: a.el, dx: dx, dy: dy });
    });

    var incomingCols = [];
    if (!expanding) {
      var s1 = byId('pkSideCol');
      var m1 = byId('pkMidCol');
      var colRight = 0;
      if (s1) { colRight = Math.max(colRight, s1.getBoundingClientRect().right - rootRect.left); }
      if (m1) { colRight = Math.max(colRight, m1.getBoundingClientRect().right - rootRect.left); }
      slideDist = Math.round(Math.max(180, colRight));
      [s1, m1].forEach(function (col) {
        if (!col || !col.animate) { return; }
        col.style.transform = 'translate3d(' + (-slideDist) + 'px,0,0)';
        col.style.opacity = '0.96';
        incomingCols.push(col);
      });
    }

    if (expanding) {
      for (var g = 0; g < ghosts.length; g++) {
        try {
          anims.push(ghosts[g].el.animate([
            { transform: 'translate3d(0,0,0)', opacity: 1 },
            { transform: 'translate3d(' + (-slideDist) + 'px,0,0)', opacity: 0.92 }
          ], { duration: dur, easing: ease, fill: 'both' }));
        } catch (e1) { }
      }
    } else {
      for (var ic = 0; ic < incomingCols.length; ic++) {
        try {
          anims.push(incomingCols[ic].animate([
            { transform: 'translate3d(' + (-slideDist) + 'px,0,0)', opacity: 0.96 },
            { transform: 'translate3d(0,0,0)', opacity: 1 }
          ], { duration: dur, easing: ease, fill: 'both' }));
        } catch (e2) { }
      }
    }

    for (var fi = 0; fi < pendingFlips.length; fi++) {
      var pf = pendingFlips[fi];
      try {
        anims.push(pf.el.animate([
          { transform: 'translate3d(' + pf.dx + 'px,' + pf.dy + 'px,0)' },
          { transform: 'translate3d(0,0,0)' }
        ], { duration: dur, easing: ease, fill: 'both' }));
      } catch (e3) { }
    }

    function cleanup() {
      for (var k = 0; k < flippedEls.length; k++) {
        flippedEls[k].style.transform = '';
        flippedEls[k].classList.remove('pk-full-flip-item');
      }
      for (var c = 0; c < incomingCols.length; c++) {
        incomingCols[c].style.transform = '';
        incomingCols[c].style.opacity = '';
      }
      for (var i = 0; i < anims.length; i++) {
        try { anims[i].cancel(); } catch (err) { }
      }
      for (var j = 0; j < ghosts.length; j++) {
        if (ghosts[j].el && ghosts[j].el.parentNode) { ghosts[j].el.parentNode.removeChild(ghosts[j].el); }
      }
      if (rootEl) { rootEl.classList.remove('is-full-animating'); }
    }
    activeFlipCleanup = function () { cleanup(); };
    flipTimer = setTimeout(function () {
      flipTimer = null;
      if (activeFlipCleanup) {
        var fn = activeFlipCleanup;
        activeFlipCleanup = null;
        fn(true);
      }
    }, dur + 24);
  }

  function animateMidReorder(mutateFn) {
    if (!rootEl || isReducedMotion()) { mutateFn(); return; }
    var before = {};
    var rows = rootEl.querySelectorAll('.pk-mid-row[data-flip-id]');
    for (var i = 0; i < rows.length; i++) {
      var k = rows[i].getAttribute('data-flip-id');
      if (k) { before[k] = rows[i].getBoundingClientRect().top; }
    }
    mutateFn();
    var afterRows = rootEl.querySelectorAll('.pk-mid-row[data-flip-id]');
    for (var j = 0; j < afterRows.length; j++) {
      var el = afterRows[j];
      var key = el.getAttribute('data-flip-id');
      if (!key || before[key] == null || !el.animate) { continue; }
      var dy = before[key] - el.getBoundingClientRect().top;
      if (Math.abs(dy) < 2 || Math.abs(dy) > 900) { continue; }
      try {
        el.animate([
          { transform: 'translate3d(0,' + dy + 'px,0)' },
          { transform: 'translate3d(0,0,0)' }
        ], { duration: 230, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      } catch (e) { }
    }
  }

  function open() {
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) { }
    ensureRoot();
    isOpenFlag = true;
    lastResizeMob = isMobileWidth();
    lastResizeW = window.innerWidth || 0;
    ui.scope = prefs.defaultScope || 'smart:all';
    ui.previewFolderId = null;
    ui.previewTag = null;
    ui.selectedId = null;
    ui.editorMode = 'read';
    ui.drawerOpen = false;
    ui.exitModal = false;
    ui.moreMenuModal = false;
    ui.exitToastAt = 0;
    ui.timelineLaneFilter = 'ALL';
    ui.mobileStep = 'list';
    ui.animateRowsOnce = true;
    ui.animateRightOnce = true;
    if (ui.scope === 'smart:all') {
      syncOverviewDefault();
    } else {
      var initList = itemsInScope(ui.scope);
      ui.selectedId = initList.length ? initList[0].id : null;
    }
    applyPocketPrefs();
    rootEl.hidden = false;
    rootEl.classList.remove('is-closing');
    if (!isReducedMotion()) {
      rootEl.classList.remove('is-opening');
      rootEl.offsetWidth;
      rootEl.classList.add('is-opening');
    }
    render();
    if (window.AR && AR.Sync && AR.Sync.isPocketSyncEnabled && AR.Sync.isPocketSyncEnabled()) {
      syncNow().catch(function () { });
    }
    return true;
  }

  function close() {
    if (!rootEl || !isOpenFlag) { return; }
    commitOrDiscardActiveEdit(true);
    cancelActiveFlip();
    cancelTimelineFlip();
    isOpenFlag = false;
    if (prefs.autoRelock !== false) { ui.privUnlocked = false; }
    ui.exitModal = false;
    ui.moreMenuModal = false;
    ui.exitToastAt = 0;
    closeCtxMenu();
    if (isReducedMotion()) {
      rootEl.hidden = true;
      return;
    }
    rootEl.classList.remove('is-opening');
    rootEl.classList.add('is-closing');
    setTimeout(function () {
      if (!isOpenFlag && rootEl) {
        rootEl.hidden = true;
        rootEl.classList.remove('is-closing');
      }
    }, 230);
  }

  function stepUpScope() {
    if (ui.scope.indexOf('folder:') === 0) {
      var curId = ui.scope.slice(7), f = folderById(curId);
      if (f && f.parent) {
        transitionWithFlip('back', function () {
          ui.scope = 'folder:' + f.parent; ui.previewFolderId = curId; ui.previewTag = null;
          ui.mobileStep = 'list'; ui.animateRightOnce = true;
        });
      } else {
        transitionWithFlip('back', function () {
          ui.scope = 'smart:all'; ui.overviewMode = 'folder'; ui.previewFolderId = curId; ui.previewTag = null;
          ui.mobileStep = 'list'; ui.animateRightOnce = true;
        });
      }
      return true;
    }
    if (ui.scope === 'smart:unfiled') {
      transitionWithFlip('back', function () {
        ui.scope = 'smart:all'; ui.overviewMode = 'folder'; ui.previewFolderId = '__unfiled__'; ui.previewTag = null;
        ui.mobileStep = 'list'; ui.animateRightOnce = true;
      });
      return true;
    }
    if (ui.scope.indexOf('tag:') === 0) {
      var tn = ui.scope.slice(4);
      transitionWithFlip('back', function () {
        ui.scope = 'smart:all'; ui.overviewMode = 'tag'; ui.previewTag = tn; ui.previewFolderId = null;
        ui.mobileStep = 'list'; ui.animateRightOnce = true;
      });
      return true;
    }
    if (ui.scope !== 'smart:all') {
      navigateScope('smart:all', 'back');
      return true;
    }
    return false;
  }

  function stepForwardPreview() {
    if (ui.ctxMenu || ui.pinModal || ui.moveModal || ui.renameModal || ui.accentModal || ui.multiFileModal || ui.folderModal || ui.cmdOpen || ui.exitModal) { return false; }
    if (ui.previewFolderId) {
      var sc = ui.previewFolderId === '__unfiled__' ? 'smart:unfiled' : ('folder:' + ui.previewFolderId);
      navigateScope(sc, 'forward');
      return true;
    }
    if (ui.previewTag) {
      navigateScope('tag:' + ui.previewTag, 'forward');
      return true;
    }
    return false;
  }

  function handleBack() {
    if (!isOpenFlag) { return false; }
    if (ui.ctxMenu) { closeCtxMenu(); return true; }
    if (ui.moreMenuModal) { ui.moreMenuModal = false; render(); return true; }
    if (ui.exitModal) { ui.exitModal = false; render(); return true; }
    if (ui.pinModal) { ui.pinModal = null; ui.pendingTarget = null; render(); return true; }
    if (ui.moveModal) { ui.moveModal = null; render(); return true; }
    if (ui.accentModal) { ui.accentModal = null; render(); return true; }
    if (ui.renameModal) { ui.renameModal = null; render(); return true; }
    if (ui.multiFileModal) { ui.multiFileModal = null; render(); return true; }
    if (ui.folderModal) { ui.folderModal = null; render(); return true; }
    if (ui.cmdOpen) { ui.cmdOpen = false; render(); return true; }
    if (ui.drawerOpen) { setDrawerOpen(false); return true; }
    if (ui.editorMode === 'edit' && !ui.previewFolderId && !ui.previewTag && editSession) {
      var edItem = itemById(ui.selectedId);
      if (edItem) { undoCurrentEditor(edItem); return true; }
    }
    if (isMobileWidth() && ui.mobileStep === 'doc') {
      ui.mobileAnim = 'back'; ui.mobileStep = 'list'; render(); return true;
    }
    if (stepUpScope()) { return true; }
    if (!prefs.confirmExit) { close(); return true; }
    var now = nowMs();
    if (ui.exitToastAt && (now - ui.exitToastAt) < 2000) {
      ui.exitToastAt = 0;
      close();
    } else {
      ui.exitToastAt = now;
      showToast('再滑或再按一次退出');
    }
    return true;
  }

  function storageBreakdown() {
    var idxBytes = 0;
    try { idxBytes = (localStorage.getItem(STATE_KEY) || '').length; } catch (e) { }
    return idbStats().then(function (st) {
      return {
        indexBytes: idxBytes,
        localBytes: st.chunkBytes,
        localFileCount: st.localFileCount,
        itemCount: data.items.length,
        folderCount: data.folders.length
      };
    });
  }

  function clearLocalFiles() {
    var removed = 0;
    for (var i = 0; i < data.items.length; i++) {
      var atts = data.items[i].attachments || [];
      for (var j = 0; j < atts.length; j++) {
        if (atts[j].localReady) {
          atts[j].localReady = false;
          removed++;
        }
      }
    }
    Object.keys(blobUrlCache).forEach(function (k) {
      try { URL.revokeObjectURL(blobUrlCache[k]); } catch (e) { }
    });
    blobUrlCache = {};
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).clear();
        tx.oncomplete = function () { saveData(true); if (isOpenFlag) { render(); } resolve(removed); };
        tx.onerror = function () { resolve(removed); };
      });
    }).catch(function () { saveData(true); return removed; });
  }

  function getPrefs() {
    var out = {};
    Object.keys(prefs).forEach(function (k) { out[k] = prefs[k]; });
    return out;
  }

  function setPrefs(patch) {
    var merged = getPrefs();
    if (patch && typeof patch === 'object') {
      Object.keys(patch).forEach(function (k) { merged[k] = patch[k]; });
    }
    prefs = normalizePrefs(merged);
    savePrefs();
    applyPocketPrefs();
    if (isOpenFlag) { render(); }
    return getPrefs();
  }

  function lockInfo() {
    var privCnt = 0;
    for (var i = 0; i < data.folders.length; i++) {
      if (data.folders[i] && data.folders[i].priv) { privCnt++; }
    }
    var localPin = false;
    try { localPin = !!localStorage.getItem(LOCAL_PIN_KEY); } catch (e) { }
    return {
      hasPin: hasLockPin(),
      hasLocalPin: localPin,
      useBio: prefs.useBio !== false,
      autoRelock: prefs.autoRelock !== false,
      privFolderCount: privCnt
    };
  }

  function openPinSetup() {
    if (!isOpenFlag) { open(); }
    ui.pinModal = { mode: 'setup', step: 1, first: '', entry: '', error: '' };
    render();
    return true;
  }

  function clearPin() {
    try { localStorage.removeItem(LOCAL_PIN_KEY); } catch (e) { }
    return true;
  }

  function exportJson() {
    var d = new Date();
    var pad = function (n) { return n < 10 ? ('0' + n) : String(n); };
    var stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
    var payload = {
      app: 'allegro-pocket',
      version: 1,
      exportedAt: nowMs(),
      prefs: getPrefs(),
      data: {
        folders: data.folders,
        items: data.items,
        tagsPool: data.tagsPool,
        tagMeta: data.tagMeta || {}
      }
    };
    return {
      name: 'pocket-backup-' + stamp + '.json',
      text: JSON.stringify(payload, null, 2),
      itemCount: data.items.length,
      folderCount: data.folders.length
    };
  }

  function importJson(rawText) {
    try {
      var parsed = (typeof rawText === 'string') ? JSON.parse(rawText) : rawText;
      if (!parsed || typeof parsed !== 'object') { return { ok: false, error: '无效的备份格式' }; }
      var incoming = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
      if (!Array.isArray(incoming.items) && !Array.isArray(incoming.folders)) {
        return { ok: false, error: '缺少 Pocket 条目或文件夹数据' };
      }
      data = mergePocketState(data, {
        folders: Array.isArray(incoming.folders) ? incoming.folders : [],
        items: Array.isArray(incoming.items) ? incoming.items : [],
        tagsPool: Array.isArray(incoming.tagsPool) ? incoming.tagsPool : [],
        tagMeta: (incoming.tagMeta && typeof incoming.tagMeta === 'object') ? incoming.tagMeta : {},
        deletedFolders: {},
        deletedItems: {}
      });
      if (parsed.prefs && typeof parsed.prefs === 'object') {
        prefs = normalizePrefs(parsed.prefs);
        savePrefs();
      }
      saveData();
      if (isOpenFlag) { applyPocketPrefs(); render(); }
      return { ok: true, itemCount: data.items.length, folderCount: data.folders.length };
    } catch (e) {
      return { ok: false, error: (e && e.message) || 'JSON 解析失败' };
    }
  }

  function clearAll(alsoClearCloud) {
    var ts = nowMs();
    if (alsoClearCloud) {
      for (var i = 0; i < data.items.length; i++) { data.deletedItems[data.items[i].id] = ts; }
      for (var j = 0; j < data.folders.length; j++) { data.deletedFolders[data.folders[j].id] = ts; }
    }
    var oldDelI = alsoClearCloud ? data.deletedItems : {};
    var oldDelF = alsoClearCloud ? data.deletedFolders : {};
    data = defaultData();
    data.deletedItems = oldDelI;
    data.deletedFolders = oldDelF;
    Object.keys(blobUrlCache).forEach(function (k) {
      try { URL.revokeObjectURL(blobUrlCache[k]); } catch (e) { }
    });
    blobUrlCache = {};
    ui.selectedId = null;
    ui.previewFolderId = null;
    ui.previewTag = null;
    ui.scope = 'smart:all';
    return openDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(DB_STORE, 'readwrite');
        tx.objectStore(DB_STORE).clear();
        tx.oncomplete = function () {
          saveData(!alsoClearCloud);
          if (alsoClearCloud && window.AR && AR.Sync && AR.Sync.isPocketSyncEnabled && AR.Sync.isPocketSyncEnabled()) {
            syncNow().catch(function () { });
          }
          if (isOpenFlag) { render(); }
          resolve(true);
        };
        tx.onerror = function () { saveData(!alsoClearCloud); resolve(true); };
      });
    }).catch(function () {
      saveData(!alsoClearCloud);
      if (isOpenFlag) { render(); }
      return true;
    });
  }

  var api = {
    open: open,
    close: close,
    isOpen: function () { return isOpenFlag; },
    handleBack: handleBack,
    syncNow: syncNow,
    storageBreakdown: storageBreakdown,
    clearLocalFiles: clearLocalFiles,
    getPrefs: getPrefs,
    setPrefs: setPrefs,
    lockInfo: lockInfo,
    openPinSetup: openPinSetup,
    clearPin: clearPin,
    exportJson: exportJson,
    importJson: importJson,
    clearAll: clearAll,
    whenReady: function (cb) { if (typeof cb === 'function') { cb(true); } },
    _internal: {
      mergePocketState: mergePocketState,
      renderMdHtml: renderMdHtml,
      stripMd: stripMd
    }
  };

  window.__pocket = api;
  window.AR = window.AR || {};
  AR.Pocket = api;
})();
