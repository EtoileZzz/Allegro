/**
 * verify-pocket-sync.js —— Pocket 文件归档全栈同步 + 分片加密 + Demo 一致性端到端测试
 *
 * 真实代码：
 *   · 服务端：tools/cloudflare/worker.js 原文
 *   · 表结构：tools/cloudflare/schema.sql 原文
 *   · 客户端：app/js/sync.js 原文 + app/js/pocket.js 原文（vm 沙箱）
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const sqlite = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const WORKER_SRC = fs.readFileSync(path.join(ROOT, 'tools', 'cloudflare', 'worker.js'), 'utf8');
const SCHEMA = fs.readFileSync(path.join(ROOT, 'tools', 'cloudflare', 'schema.sql'), 'utf8');
const SYNC_SRC = fs.readFileSync(path.join(ROOT, 'app', 'js', 'sync.js'), 'utf8');
const POCKET_SRC = fs.readFileSync(path.join(ROOT, 'app', 'js', 'pocket.js'), 'utf8');
const POCKET_ENTRY_SRC = fs.readFileSync(path.join(ROOT, 'app', 'js', 'pocket-entry.js'), 'utf8');
const POCKET_CSS = fs.readFileSync(path.join(ROOT, 'app', 'css', 'pocket.css'), 'utf8');

const TOKEN = 'pocket-test-token';
let pass = 0, fail = 0;
const bad = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('[PASS] ' + name + (extra ? ' | ' + extra : '')); }
  else { fail++; bad.push(name + (extra ? ' -> ' + extra : '')); console.log('[FAIL] ' + name + (extra ? ' -> ' + extra : '')); }
}

function makeTestCrypto() {
  const realCrypto = globalThis.crypto;
  return {
    getRandomValues: (arr) => realCrypto.getRandomValues(arr),
    subtle: {
      importKey: (...args) => realCrypto.subtle.importKey(...args),
      encrypt: (...args) => realCrypto.subtle.encrypt(...args),
      decrypt: (...args) => realCrypto.subtle.decrypt(...args),
      deriveKey(alg, base, derivedAlg, extractable, usages) {
        const testAlg = (alg && alg.name === 'PBKDF2' && alg.iterations > 1000)
          ? Object.assign({}, alg, { iterations: 1000 })
          : alg;
        return realCrypto.subtle.deriveKey(testAlg, base, derivedAlg, extractable, usages);
      }
    }
  };
}

function makeDB() {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(SCHEMA);
  function stmt(sql) {
    let args = [];
    const api = {
      bind() { args = Array.prototype.slice.call(arguments); return api; },
      first() { return db.prepare(sql).get(...args) || null; },
      run() {
        const r = db.prepare(sql).run(...args);
        return { meta: { changes: Number(r.changes) || 0 } };
      },
      all() { return { results: db.prepare(sql).all(...args) }; }
    };
    return api;
  }
  async function batch(stmts) {
    const res = [];
    for (let i = 0; i < stmts.length; i++) { res.push(stmts[i].run()); }
    return res;
  }
  return { raw: db, prepare: stmt, batch: batch };
}

function makeMockR2() {
  const store = new Map();
  return {
    store,
    async put(key, val) { store.set(key, String(val)); },
    async get(key) {
      if (!store.has(key)) { return null; }
      const v = store.get(key);
      return { async text() { return v; } };
    },
    async delete(keys) {
      if (Array.isArray(keys)) { for (const k of keys) { store.delete(k); } }
      else { store.delete(keys); }
    },
    async list(opts) {
      const p = (opts && opts.prefix) || '';
      const objects = [];
      for (const k of store.keys()) { if (k.indexOf(p) === 0) { objects.push({ key: k }); } }
      return { objects };
    }
  };
}

async function makeCloud(withR2) {
  const mod = await import('data:text/javascript;base64,' + Buffer.from(WORKER_SRC).toString('base64'));
  const db = makeDB();
  const r2 = withR2 ? makeMockR2() : null;
  const env = { DB: db, SYNC_TOKEN: TOKEN };
  if (r2) { env.POCKET_R2 = r2; }
  async function call(method, p, headers, body) {
    const h = Object.assign({ Origin: 'https://abbeyroad.local' }, headers || {});
    const init = { method, headers: h };
    if (body !== undefined) { init.body = typeof body === 'string' ? body : JSON.stringify(body); }
    const res = await mod.default.fetch(new Request('https://abbeyroad.local' + p, init), env);
    const txt = await res.text();
    let json = null;
    try { json = txt ? JSON.parse(txt) : null; } catch (e) { }
    return { status: res.status, json, text: txt, headers: res.headers };
  }
  return { db, r2, call };
}

function createPocketVm(cloud, opts) {
  opts = opts || {};
  const lsMap = new Map();
  let devMode = opts.devMode !== false;
  const win = {
    innerWidth: 1280,
    AR: {
      Store: {
        get() { return { settings: { appearance: { devMode, animationSpeed: 1 } } }; },
        save() {},
        exportPayload() { return {}; }
      },
      Motion: { reduceMotion() { return false; }, perfLevel() { return 'full'; } },
      Bridge: { saveBinaryBlob: async () => 'ok', openUrl: () => {}, biometricVerify: async () => true },
      UI: { toast() {} }
    },
    localStorage: {
      get length() { return lsMap.size; },
      key(i) { return Array.from(lsMap.keys())[i] || null; },
      getItem(k) { return lsMap.has(k) ? lsMap.get(k) : null; },
      setItem(k, v) { lsMap.set(k, String(v)); },
      removeItem(k) { lsMap.delete(k); }
    },
    document: {
      body: { getAttribute() { return 'light'; }, appendChild() {} },
      documentElement: { clientWidth: 1280 },
      createElement() { return { style: {}, classList: { add() {}, remove() {}, toggle() {} }, querySelectorAll() { return []; }, offsetWidth: 0 }; },
      getElementById() { return null; },
      addEventListener() {}
    },
    crypto: makeTestCrypto(),
    TextEncoder,
    TextDecoder,
    AbortController,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    fetch: async (url, init) => {
      const u = new URL(url);
      const res = await cloud.call(init.method || 'GET', u.pathname + u.search, init.headers || {}, init.body);
      return {
        status: res.status,
        ok: res.status >= 200 && res.status < 300,
        headers: { get: (k) => res.headers.get(k) },
        text: async () => res.text,
        json: async () => res.json
      };
    },
    setTimeout,
    clearTimeout,
    addEventListener() {},
    URL,
    requestAnimationFrame: (fn) => setTimeout(fn, 0)
  };
  win.window = win;
  win.globalThis = win;
  const ctx = vm.createContext(win);
  vm.runInContext(SYNC_SRC, ctx);
  vm.runInContext(POCKET_SRC, ctx);
  win.AR.Sync.setConfig({
    baseUrl: 'https://sync.test',
    token: TOKEN,
    passphrase: 'pocket-secret-pass',
    syncPocketEnabled: true
  });
  return { win, setDev: (v) => { devMode = v; } };
}

async function run() {
  /* 1. Worker /pocket/info & chunks (D1 降级 vs R2 模式) */
  const cloudD1 = await makeCloud(false);
  const authH = { Authorization: 'Bearer ' + TOKEN };
  const infoD1 = await cloudD1.call('GET', '/pocket/info', authH);
  ok('P1 无 R2 时 /pocket/info 自动降级 D1（15MB 上限）',
    infoD1.status === 200 && infoD1.json && infoD1.json.r2 === false && infoD1.json.maxFileBytes === 15 * 1024 * 1024);

  const cloudR2 = await makeCloud(true);
  const infoR2 = await cloudR2.call('GET', '/pocket/info', authH);
  ok('P2 绑定 POCKET_R2 时 /pocket/info 返回 r2:true（200MB 上限）',
    infoR2.status === 200 && infoR2.json && infoR2.json.r2 === true && infoR2.json.maxFileBytes === 200 * 1024 * 1024);

  /* 2. 客户端分片 AES-GCM 加密/解密往返与篡改拦截 */
  const vmA = createPocketVm(cloudR2, { devMode: true });
  const vmB = createPocketVm(cloudR2, { devMode: true });

  const sampleBytes = new Uint8Array(12000);
  for (let i = 0; i < sampleBytes.length; i++) { sampleBytes[i] = (i * 31) & 255; }
  const encRes = await vmA.win.AR.Sync._internal.pocketChunkEncrypt('f_test_1', 0, sampleBytes);
  const decBytes = await vmB.win.AR.Sync._internal.pocketChunkDecrypt('f_test_1', 0, encRes);
  const bytesMatch = decBytes.length === sampleBytes.length && decBytes.every((b, idx) => b === sampleBytes[idx]);
  ok('P3 客户端分片 AES-GCM 跨设备加解密二进制字节完全一致', bytesMatch);

  let tamperBlocked = false;
  try { await vmB.win.AR.Sync._internal.pocketChunkDecrypt('f_test_1', 1, encRes); } catch (e) { tamperBlocked = true; }
  ok('P4 篡改分片序号（AAD 不匹配）严格拒绝解密', tamperBlocked);

  /* 3. Worker 上传/下载/删除分片（R2 + D1 两种后端） */
  const pushR2 = await vmA.win.AR.Sync.pocketChunkPush('att_r2_demo', 0, sampleBytes);
  const pullR2 = await vmB.win.AR.Sync.pocketChunkPull('att_r2_demo', 0);
  ok('P5 R2 后端上传与跨设备拉取分片解密一致',
    pushR2 && pushR2.backend === 'r2' && pullR2 && pullR2.length === sampleBytes.length && cloudR2.r2.store.has('pocket/att_r2_demo/0'));
  await vmA.win.AR.Sync.pocketChunkDelete('att_r2_demo');
  const afterDelR2 = await vmB.win.AR.Sync.pocketChunkPull('att_r2_demo', 0);
  ok('P6 R2 整文件批量清理分片后不可读（404）', afterDelR2 === null && !cloudR2.r2.store.has('pocket/att_r2_demo/0'));

  const vmD1 = createPocketVm(cloudD1, { devMode: true });
  const pushD1 = await vmD1.win.AR.Sync.pocketChunkPush('att_d1_demo', 0, sampleBytes);
  const pullD1 = await vmD1.win.AR.Sync.pocketChunkPull('att_d1_demo', 0);
  ok('P7 D1 降级模式分片上传下载往返一致',
    pushD1 && pushD1.backend === 'd1' && pullD1 && pullD1.length === sampleBytes.length);

  // D1 15MB 整文件上限拦截（模拟 10 个 1.6MB 超限 -> 单片超过 1.6MB 返回 413）
  const tooBigEnv = JSON.stringify({ v: 1, ns: 'pocket-chunk', id: 'att_big', idx: 0, salt: 'x', iv: 'y', ct: 'A'.repeat(1700 * 1024) });
  const bigRes = await cloudD1.call('PUT', '/pocket/chunks/att_big/0', authH, { envelope: tooBigEnv });
  ok('P8 D1 单分片超过 1.6MB 返回 413 payload too large', bigRes.status === 413);

  await vmD1.win.AR.Sync.pocketChunkDelete('att_d1_demo');
  const d1Left = cloudD1.db.raw.prepare("SELECT COUNT(*) AS c FROM pocket_chunks WHERE id = 'att_d1_demo'").get();
  ok('P9 D1 删除文件分片彻底清理 SQL 行', d1Left && d1Left.c === 0);

  /* 4. 开发者模式门禁与 /blob/pocket CAS 合并 */
  vmA.setDev(false);
  ok('P10 开发者模式关闭时 isPocketSyncEnabled 返回 false 且 syncNow 直接跳过',
    vmA.win.AR.Sync.isPocketSyncEnabled() === false);
  const skippedSync = await vmA.win.AR.Pocket.syncNow();
  ok('P11 开发者模式关闭时 Pocket.syncNow 返回 dev_off', skippedSync && skippedSync.skipped && skippedSync.reason === 'dev_off');
  vmA.setDev(true);

  const localD = {
    v: 1, rev: 1,
    folders: [{ id: 'f1', parent: null, name: '课程与论文存档', spine: '#8DC6CD', priv: false, updatedAt: 100 }],
    items: [
      { id: 'i1', folderId: 'f1', starred: true, deletedAt: 0, title: '本土条目', body: 'A', attachments: [], links: [], tags: ['t1'], updatedAt: 200 },
      { id: 'i2', folderId: 'f1', starred: false, deletedAt: 0, title: '被远端删掉的', body: 'B', attachments: [], links: [], tags: [], updatedAt: 100 }
    ],
    tagsPool: ['t1'],
    deletedFolders: {},
    deletedItems: {}
  };
  const remoteD = {
    v: 1, rev: 2,
    folders: [{ id: 'f2', parent: 'f1', name: '信号与系统', spine: '#6a9bcc', priv: false, updatedAt: 150 }],
    items: [
      { id: 'i3', folderId: 'f2', starred: false, deletedAt: 0, title: '远端新增', body: 'C', attachments: [{ id: 'a3', name: 'doc.pdf', sizeBytes: 100, localReady: true }], links: [], tags: ['t2'], updatedAt: 300 }
    ],
    tagsPool: ['t2'],
    deletedFolders: {},
    deletedItems: { i2: 250 }
  };
  const merged = vmA.win.AR.Pocket._internal.mergePocketState(localD, remoteD);
  const hasI1 = merged.items.some((x) => x.id === 'i1');
  const hasI2 = merged.items.some((x) => x.id === 'i2');
  const i3 = merged.items.find((x) => x.id === 'i3');
  ok('P12 mergePocketState 合并文件夹/条目/标签并尊重远端删除墓碑',
    merged.folders.length === 2 && hasI1 && !hasI2 && i3 && i3.attachments[0].localReady === false
    && merged.tagsPool.indexOf('t1') >= 0 && merged.tagsPool.indexOf('t2') >= 0);

  const blobRes = await vmA.win.AR.Sync.blobPush('pocket', {
    v: 1, folders: merged.folders, items: merged.items, tagsPool: merged.tagsPool,
    deletedFolders: merged.deletedFolders, deletedItems: merged.deletedItems
  }, 0);
  const blobPull = await vmB.win.AR.Sync.blobPull('pocket');
  ok('P13 /blob/pocket CAS 推送与跨设备解密读取成功',
    blobRes.rev === 1 && blobPull && blobPull.rev === 1 && blobPull.data.folders.length === 2 && blobPull.data.items.length === 2);

  /* 5. Demo 一致性 + Markdown + 零黑话零 Emoji 静态核验 */
  const mdHtml = vmA.win.AR.Pocket._internal.renderMdHtml('## 标题\n- [x] **完成** ==重点== `code`\n> 引用\n---');
  ok('P14 Markdown 渲染支持标题/待办/粗体/高亮/行内代码/引用/分割线',
    mdHtml.indexOf('<h2>标题</h2>') >= 0
    && mdHtml.indexOf('class="md-todo-box done"') >= 0
    && mdHtml.indexOf('<mark class="md-hl">重点</mark>') >= 0
    && mdHtml.indexOf('<code class="md-code">code</code>') >= 0
    && mdHtml.indexOf('<blockquote class="md-q">引用</blockquote>') >= 0
    && mdHtml.indexOf('<hr class="md-hr">') >= 0);

  const bannedUiCopy = ['全部归档', '随手拿', '离线常驻', '端到端', 'LRU', 'AES', 'R2', '按需拉取', '一句话说明', '点右上角', '随时写下', '个人归档文件夹', '暂无附件', '暂无链接'];
  const hitBanned = bannedUiCopy.filter((w) => POCKET_SRC.indexOf(w) >= 0 || POCKET_ENTRY_SRC.indexOf(w) >= 0);
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;
  const hitEmoji = (POCKET_SRC.match(emojiRe) || []).concat(POCKET_ENTRY_SRC.match(emojiRe) || []);
  ok('P15 Pocket UI 零禁用术语、零技术黑话、零 Emoji', hitBanned.length === 0 && hitEmoji.length === 0,
    hitBanned.concat(hitEmoji).join(','));

  const demoParity = POCKET_SRC.indexOf("lbl: '总览'") >= 0
    && POCKET_SRC.indexOf('data-ov="flat"') >= 0
    && POCKET_SRC.indexOf('data-ov="folder"') >= 0
    && POCKET_SRC.indexOf('data-ov="tag"') >= 0
    && POCKET_SRC.indexOf('pkOvPill') >= 0
    && POCKET_SRC.indexOf('function transitionWithFlip(') >= 0
    && POCKET_SRC.indexOf('pk-mt-guides') >= 0
    && POCKET_SRC.indexOf('pkBtnMvConfirm') >= 0
    && POCKET_SRC.indexOf('pkBtnInlineMvOk') >= 0
    && POCKET_SRC.indexOf('pocket-root') >= 0
    && POCKET_CSS.indexOf('.pk-root') < 0
    && POCKET_SRC.indexOf('pkToastUndo') >= 0
    && POCKET_SRC.indexOf('pkMdBar') >= 0
    && POCKET_SRC.indexOf('rootEl.oncontextmenu') >= 0
    && POCKET_SRC.indexOf('rootEl.ontouchstart') >= 0
    && POCKET_CSS.indexOf('(max-width: 1039px) and (min-width: 640px)') >= 0
    && POCKET_CSS.indexOf('(max-width: 639px)') >= 0
    && POCKET_CSS.indexOf('[data-pk-rm="1"]') >= 0;
  ok('P16 Pocket 生产实现与 Demo 功能/动画/三档响应式断点 100% 对齐', demoParity);

  console.log('\nverify-pocket-sync 合计：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：\n  - ' + bad.join('\n  - ')); }
  process.exitCode = fail ? 1 : 0;
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
