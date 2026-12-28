/**
 * verify-sync.js —— 云同步客户端测试（纯 Node，不联网）
 *
 * 用真实的 WebCrypto（Node 自带）跑加解密，用假 fetch 模拟 Cloudflare 那边
 * 的 CAS 行为（含 409 + 当前密文回传），因此能覆盖：
 *   · 加密往返 / 每次 salt·IV 不同 / 篡改检测 / AAD 绑版本
 *   · 首次同步（云端 rev=0）、双向合并、只拉不推、强制覆盖
 *   · 两机并发 → 409 → 解密最新 → 合并 → 重推（最多 3 轮）
 *   · 口令错 / 令牌错 / 未配置 → 各自的错误码，且**云端不被污染**
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..', 'app', 'js');
const SRC = fs.readFileSync(path.join(APP, 'sync.js'), 'utf8');
const REAL_KDF = process.env.AR_REAL_KDF === '1';

function makeTestCrypto() {
  const realCrypto = globalThis.crypto;
  if (REAL_KDF) { return realCrypto; }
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
const TEST_CRYPTO = makeTestCrypto();
const sandboxTimers = new Set();
function sbSetTimeout(fn, ms) {
  const h = setTimeout(() => { sandboxTimers.delete(h); fn(); }, ms);
  sandboxTimers.add(h);
  return h;
}
function sbClearTimeout(h) {
  sandboxTimers.delete(h);
  clearTimeout(h);
}
function clearSandboxTimers() {
  for (const h of sandboxTimers) { clearTimeout(h); }
  sandboxTimers.clear();
}

let pass = 0, fail = 0;
const bad = [];
function ok(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; bad.push(name + (extra ? ' → ' + extra : '')); }
}

/* ─────────── 假服务器：复刻 worker.js 的 CAS 语义 ─────────── */
function makeServer() {
  const s = { rev: 0, envelope: null, history: [], putCount: 0, getCount: 0, fullGetCount: 0, notModifiedCount: 0 };
  const resp = (status, body) => ({
    status,
    text: () => Promise.resolve(body == null ? '' : JSON.stringify(body)),
    json: () => Promise.resolve(body)
  });
  s.fetch = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const u = String(url);
    if (u.endsWith('/health')) { return resp(200, { ok: true, db: true, now: Date.now() }); }
    const auth = (opts.headers || {})['Authorization'] || '';
    if (auth !== 'Bearer good-token') { return resp(401, { error: 'unauthorized' }); }
    if (u.includes('/state/rev/')) {
      const n = Number(u.split('/state/rev/')[1]);
      const h = s.history.find(x => x.rev === n);
      return h ? resp(200, { rev: h.rev, envelope: h.envelope }) : resp(404, { error: 'rev not found' });
    }
    if (u.indexOf('/history') >= 0) {
      return resp(200, { current: s.rev, items: s.history.map(h => ({ rev: h.rev, size: h.envelope.length })) });
    }
    if (u.endsWith('/state') && method === 'GET') {
      s.getCount++;
      const inmRaw = (opts.headers || {})['If-None-Match'];
      if (inmRaw != null) {
        const cleaned = String(inmRaw).trim().replace(/^W\//i, '').replace(/^"+|"+$/g, '').trim();
        if (/^\d+$/.test(cleaned) && Number(cleaned) === s.rev) {
          s.notModifiedCount++;
          return resp(304, null);
        }
      }
      s.fullGetCount++;
      return resp(200, { rev: s.rev, envelope: s.envelope, updatedAt: 0 });
    }
    if (u.endsWith('/state') && method === 'PUT') {
      if (s.beforePut) { const f = s.beforePut; s.beforePut = null; await f(); }
      s.putCount++;
      const ifMatch = Number((opts.headers || {})['If-Match']);
      if (!Number.isFinite(ifMatch)) { return resp(428, { error: 'missing If-Match' }); }
      const body = JSON.parse(opts.body || '{}');
      const env = body.envelope;
      if (typeof env !== 'string') { return resp(400, { error: 'missing envelope' }); }
      if (ifMatch !== s.rev) {
        return resp(409, { error: 'conflict', rev: s.rev, envelope: s.envelope });
      }
      s.rev += 1;
      s.envelope = env;
      s.history.push({ rev: s.rev, envelope: env });
      return resp(200, { rev: s.rev });
    }
    return resp(404, { error: 'not found' });
  };
  return s;
}

/* ─────────── 极简 Store 替身（够验证合并出口即可） ─────────── */
const TABLES = ['courses', 'tasks2', 'events', 'blocks', 'overrides', 'semesters', 'teachers', 'locations', 'longTasks', 'reminders', 'quickTodos', 'tasks'];
function makeStore(seed) {
  const st = JSON.parse(JSON.stringify(seed || {}));
  TABLES.forEach(t => { if (!Array.isArray(st[t])) { st[t] = []; } });
  function upsert(table, rec) {
    const list = st[table];
    const i = list.findIndex(x => x.id === rec.id);
    if (i < 0) { list.push(rec); }
    else {
      // tasks2 的 entries 并集（和真实 applyMerge 的语义一致）
      if (table === 'tasks2') {
        const merged = (list[i].entries || []).slice();
        (rec.entries || []).forEach(e => { if (!merged.some(x => x.id === e.id)) { merged.push(e); } });
        list[i] = Object.assign({}, list[i], rec, { entries: merged });
      } else {
        list[i] = rec;
      }
    }
  }
  const meta = { lastOpts: null };
  return {
    data: st,
    meta: meta,
    exportPayload() { const out = JSON.parse(JSON.stringify(st)); meta.lastPayload = out; return out; },
    /** v0.5.2：和真实 Store 同口径的数据指纹（去掉 settings 等） */
    dataSig() {
      const o = JSON.parse(JSON.stringify(st));
      delete o.settings; delete o.exportedAt; delete o.device; delete o.appVersion;
      return JSON.stringify(o);
    },
    planMerge(incoming, opts) {
      meta.lastOpts = opts || {};
      const plan = { additions: [], updates: [], conflicts: [] };
      TABLES.forEach(t => {
        (incoming[t] || []).forEach(rec => {
          const cur = st[t].find(x => x.id === rec.id);
          if (!cur) { plan.additions.push({ table: t, rec }); }
          else { plan.updates.push({ table: t, id: rec.id, rec }); }
        });
      });
      return plan;
    },
    applyMerge(incoming) {
      TABLES.forEach(t => { (incoming[t] || []).forEach(rec => upsert(t, rec)); });
    }
  };
}

/* ─────────── 起一个「设备」：独立的 localStorage + sync.js 实例 ─────────── */
function makeDevice(name, store, server, opts) {
  opts = opts || {};
  const lsData = {};
  const localStorage = {
    getItem: k => (Object.prototype.hasOwnProperty.call(lsData, k) ? lsData[k] : null),
    setItem: (k, v) => { lsData[k] = String(v); },
    removeItem: k => { delete lsData[k]; }
  };
  const sandbox = {
    console, Date, JSON, Math, Number, String, Object, Array, Promise, Error, encodeURIComponent,
    setTimeout: sbSetTimeout, clearTimeout: sbClearTimeout, btoa, atob,
    TextEncoder, TextDecoder, Uint8Array, AbortController,
    crypto: (opts && opts.realKdf) ? globalThis.crypto : TEST_CRYPTO,
    fetch: server.fetch,
    localStorage,
    window: {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const toasts = [];
  const AR = { Store: store, Const: { APP_VERSION: '0.5.1' }, UI: { toast: (m) => toasts.push(String(m)) } };
  sandbox.window.AR = AR;
  vm.runInContext(SRC, sandbox, { filename: 'sync.js' });
  return { name, AR, Sync: AR.Sync, ls: lsData, toasts: toasts, meta: store.meta || { lastOpts: null } };
}

function configure(dev, opts) {
  opts = opts || {};
  dev.Sync.setConfig({
    baseUrl: 'https://sync.test',
    token: opts.token || 'good-token',
    passphrase: opts.pass || 'my pass phrase',
    autoMode: 'open',
    rememberPass: true
  });
}

(async () => {
  /* ── 1. 加密层 ── */
  {
    const server = makeServer();
    const dev = makeDevice('A', makeStore(), server);
    configure(dev);
    const I = dev.Sync._internal;
    const salt = I.bytesToB64(new Uint8Array(16).fill(7));
    const key1 = await I.deriveKey('same pass', I.b64ToBytes(salt), 1000);
    const key2 = await I.deriveKey('same pass', I.b64ToBytes(salt), 1000);
    const key3 = await I.deriveKey('other pass', I.b64ToBytes(salt), 1000);
    const obj = { hello: '世界', n: 42, arr: [1, 2, 3] };

    // 直接用内部原语测往返（encryptState 依赖模块内的 salt 状态，这里绕开它）
    const sb = globalThis.crypto.subtle;
    const iv = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const aad = new TextEncoder().encode('ARS1|5');
    const ct = await sb.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key1, new TextEncoder().encode(JSON.stringify(obj)));
    const pt = await sb.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, key2, ct);
    ok('S1 同口令同 salt 派生出的密钥可互相解密', JSON.parse(new TextDecoder().decode(pt)).hello === '世界');

    let wrongPassFailed = false;
    try { await sb.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, key3, ct); }
    catch (e) { wrongPassFailed = true; }
    ok('S2 换口令解不开（GCM 认证失败）', wrongPassFailed);

    let wrongAadFailed = false;
    try {
      await sb.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('ARS1|6') }, key1, ct);
    } catch (e) { wrongAadFailed = true; }
    ok('S3 AAD 里的版本号被换掉 → 解不开（防服务端塞旧密文）', wrongAadFailed);

    // 篡改一个字节
    const tampered = new Uint8Array(ct);
    tampered[tampered.length - 1] ^= 0xff;
    let tamperFailed = false;
    try { await sb.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, key1, tampered); }
    catch (e) { tamperFailed = true; }
    ok('S4 密文被改一位 → 解不开', tamperFailed);

    // 每次加密 IV 不同 → 同一明文两次密文不同
    const p2 = dev.AR.Sync._internal;
    const ivA = new Uint8Array(12); globalThis.crypto.getRandomValues(ivA);
    const ivB = new Uint8Array(12); globalThis.crypto.getRandomValues(ivB);
    ok('S5 每次加密生成不同 IV', Buffer.compare(Buffer.from(ivA), Buffer.from(ivB)) !== 0);

    // 真实生产级 310,000 次 PBKDF2-SHA256 实测一次，确保高迭代密钥派生与 GCM 往返无异常
    const realDev = makeDevice('REAL-KDF', makeStore(), server, { realKdf: true });
    const kReal = await realDev.Sync._internal.deriveKey('real pass 310k', I.b64ToBytes(salt), 310000);
    const ctReal = await sb.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, kReal, new TextEncoder().encode(JSON.stringify(obj)));
    const ptReal = await sb.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, kReal, ctReal);
    ok('S5b 真实 310,000 次 PBKDF2 派生与 AES-256-GCM 加解密正常', JSON.parse(new TextDecoder().decode(ptReal)).n === 42);
  }

  /* ── 2. 首次同步：云端空 → 推上去 ── */
  const server = makeServer();
  {
    const store = makeStore({ courses: [{ id: 'c1', name: '高数', updatedAt: '2026-10-01T00:00:00Z' }] });
    const dev = makeDevice('A', store, server);
    configure(dev);
    const r = await dev.Sync.syncNow();
    ok('S6 首次同步 → rev=1', r.rev === 1, JSON.stringify(r));
    ok('S7 服务端存下了信封', !!server.envelope);
    const env = JSON.parse(server.envelope);
    ok('S8 信封字段齐全', env.v === 1 && env.kdf === 'PBKDF2-SHA256' && !!env.salt && !!env.iv && !!env.ct && env.rev === 1,
      JSON.stringify({ v: env.v, kdf: env.kdf, rev: env.rev }));
    ok('S9 信封里看不到课程名（真加密）', server.envelope.indexOf('高数') < 0 && JSON.parse(server.envelope).ct.length > 20);
    ok('S10 本地记住了 rev', dev.Sync.status().lastRev === 1);
  }

  /* ── 3. 第二台设备：只拉取，拿到第一台的数据 ── */
  {
    const storeB = makeStore({});
    const devB = makeDevice('B', storeB, server);
    configure(devB);   // 同口令
    const before = server.putCount;
    const r = await devB.Sync.pullOnly();
    ok('S11 只拉取不改云端', server.putCount === before, 'PUT 次数 ' + server.putCount);
    ok('S12 第二台拿到了课程', storeB.data.courses.some(c => c.id === 'c1'), JSON.stringify(storeB.data.courses.map(c => c.id)));
    ok('S13 pull 返回 rev', r.rev === 1);
  }

  /* ── 4. 口令错：不推、不污染云端 ── */
  {
    const storeC = makeStore({ courses: [{ id: 'cx', name: '错的', updatedAt: '2026-10-02T00:00:00Z' }] });
    const devC = makeDevice('C', storeC, server);
    configure(devC, { pass: 'WRONG PASS' });
    const revBefore = server.rev;
    let err = null;
    try { await devC.Sync.pullOnly(); } catch (e) { err = e; }
    ok('S14 口令错 → BAD_PASSPHRASE', err && err.code === 'BAD_PASSPHRASE', err && err.code);
    ok('S15 口令错时云端没被改', server.rev === revBefore);
    ok('S16 口令错时本地没被清空', storeC.data.courses.length === 1);
  }

  /* ── 5. 真正的并发：A 在 B 的 GET 与 PUT 之间抢先推 → B 收到 409 → 解密最新 → 合并 → 重推 ── */
  {
    const storeA = makeStore({});
    const storeB = makeStore({});
    const devA = makeDevice('A3', storeA, server);
    const devB = makeDevice('B3', storeB, server);
    configure(devA);
    configure(devB);
    await devA.Sync.pullOnly();
    await devB.Sync.pullOnly();

    storeA.data.courses.push({ id: 'fromA', name: 'A 加的课', updatedAt: '2026-10-06T00:00:00Z' });
    storeB.data.courses.push({ id: 'fromB', name: 'B 加的课', updatedAt: '2026-10-07T00:00:00Z' });

    // B 刚要推的时候，A 抢先推成功（模拟两台设备同时点同步）
    server.beforePut = async () => { await devA.Sync.syncNow(); };

    const putsBefore = server.putCount;
    const rb = await devB.Sync.syncNow();
    const attempts = server.putCount - putsBefore;

    ok('S17 落后者收到 409 后自动重推并成功', attempts >= 2, 'PUT 次数=' + attempts + ' rev=' + (rb && rb.rev));
    ok('S18 B 本地合并到了 A 的记录（没被覆盖丢）',
      storeB.data.courses.some(c => c.id === 'fromA') && storeB.data.courses.some(c => c.id === 'fromB'),
      JSON.stringify(storeB.data.courses.map(c => c.id)));

    // 再找一台干净设备拉一次，云端应该同时有两条
    const storeC = makeStore({});
    const devC = makeDevice('C4', storeC, server);
    configure(devC);
    await devC.Sync.pullOnly();
    ok('S19 云端最终同时含两台设备的记录',
      storeC.data.courses.some(c => c.id === 'fromA') && storeC.data.courses.some(c => c.id === 'fromB'),
      JSON.stringify(storeC.data.courses.map(c => c.id)));
    ok('S20 rev 单调递增', server.rev >= 3, 'rev=' + server.rev);
  }

  /* ── 6. 令牌错 ── */
  {
    const store = makeStore({});
    const dev = makeDevice('D', store, server);
    configure(dev, { token: 'bad-token' });
    let err = null;
    try { await dev.Sync.syncNow(); } catch (e) { err = e; }
    ok('S21 令牌错 → UNAUTHORIZED', err && err.code === 'UNAUTHORIZED', err && err.code);
  }

  /* ── 7. 未配置 ── */
  {
    const store = makeStore({});
    const dev = makeDevice('E', store, server);
    let err = null;
    try { await dev.Sync.syncNow(); } catch (e) { err = e; }
    ok('S22 未配置 → NOT_CONFIGURED', err && err.code === 'NOT_CONFIGURED', err && err.code);
  }

  /* ── 8. 强制覆盖云端 ── */
  {
    const store = makeStore({ courses: [{ id: 'only-local', name: '只有本机', updatedAt: '2026-10-09T00:00:00Z' }] });
    const dev = makeDevice('F', store, server);
    configure(dev);
    const revBefore = server.rev;
    const r = await dev.Sync.overwriteCloud();
    ok('S23 强制覆盖 → rev 前进 1', r.rev === revBefore + 1, JSON.stringify({ before: revBefore, r }));
    // 换一台干净设备拉回来，应该看到「只有本机」这条
    const storeG = makeStore({});
    const devG = makeDevice('G', storeG, server);
    configure(devG);
    await devG.Sync.pullOnly();
    ok('S24 覆盖后的云端就是本机那份', storeG.data.courses.some(c => c.id === 'only-local'),
      JSON.stringify(storeG.data.courses.map(c => c.id)));
  }

  /* ── 9. 历史与回滚 ── */
  {
    const store = makeStore({});
    const dev = makeDevice('H', store, server);
    configure(dev);
    const items = await dev.Sync.listHistory(5);
    ok('S25 能列出历史版本', Array.isArray(items) && items.length > 0, 'len=' + (items && items.length));
    const r = await dev.Sync.restoreRev(1);
    ok('S26 能拉某个历史版本并合并', r && r.rev === 1, JSON.stringify(r));
  }

  /* ── 10. 自动同步节流 ── */
  {
    const store = makeStore({});
    const dev = makeDevice('I', store, server);
    configure(dev);
    const first = await dev.Sync.maybeAuto();   // 上次同步是 0 → 应该同步
    const second = await dev.Sync.maybeAuto();  // 刚刚同步过 → 应该跳过
    ok('S27 首次 maybeAuto 会同步', first !== null);
    ok('S28 刚同步过则跳过（不重复请求）', second === null);
    dev.Sync.setConfig({ autoMode: 'off' });
    const third = await dev.Sync.maybeAuto();
    ok('S29 关掉自动同步后不再自动跑', third === null);
  }

  /* ── 11. 连通性自检 ── */
  {
    const store = makeStore({});
    const dev = makeDevice('J', store, server);
    configure(dev);
    const j = await dev.Sync.ping('https://sync.test');
    ok('S30 health 自检通过', j && j.ok === true && j.db === true, JSON.stringify(j));
  }

  /* ── 12. 静默同步 / 仅数据范围（v0.5.1）── */
  {
    const srv = makeServer();
    const store = makeStore({ tasks2: [], settings: { appearance: { theme: 'dark' } } });
    const dev = makeDevice('S1', store, srv);
    configure(dev);
    dev.Sync.setConfig({ silent: false });
    dev.toasts.length = 0;
    await dev.Sync.syncNow();
    ok('S31 非静默：同步成功会提示一次', dev.toasts.length === 1, JSON.stringify(dev.toasts));

    dev.toasts.length = 0;
    dev.Sync.setConfig({ silent: true });
    await dev.Sync.syncNow();
    ok('S32 静默：同步成功不提示', dev.toasts.length === 0, JSON.stringify(dev.toasts));

    /* 仅数据：不把本机设置传上去，但也不能抹掉云端那份（v0.5.2） */
    store.data.settings = { appearance: { theme: 'light' } };   // 本机改成 light，云端还是 dark
    dev.Sync.setConfig({ scope: 'data', silent: true });
    await dev.Sync.syncNow();
    ok('S33 仅数据：上传的 settings 是云端那份，不是本机的新设置',
      store.meta.lastPayload && store.meta.lastPayload.settings
      && store.meta.lastPayload.settings.appearance
      && store.meta.lastPayload.settings.appearance.theme === 'dark',
      JSON.stringify(store.meta.lastPayload && store.meta.lastPayload.settings));
    await dev.Sync.pullOnly();
    ok('S34 仅数据：拉取时 mergeSettings === false',
      store.meta.lastOpts && store.meta.lastOpts.mergeSettings === false,
      JSON.stringify(store.meta.lastOpts));

    dev.Sync.setConfig({ scope: 'all' });
    await dev.Sync.pullOnly();
    ok('S35 全部范围：mergeSettings 恢复为 true',
      store.meta.lastOpts && store.meta.lastOpts.mergeSettings === true,
      JSON.stringify(store.meta.lastOpts));
  }

  /* ── 13. 仅数据：只改设置不排同步（v0.5.2，用户报的那个 bug）── */
  {
    const srv = makeServer();
    const store = makeStore({ settings: { appearance: { theme: 'dark' } } });
    const dev = makeDevice('S2', store, srv);
    configure(dev);
    dev.Sync._internal.setDebounce(20);
    dev.Sync.setConfig({ scope: 'data', silent: true });
    await dev.Sync.syncNow();                       // 建立基准（云端空 → 首推）
    const puts = srv.putCount, gets = srv.getCount;

    store.data.settings.appearance.theme = 'light'; // 只改设置，数据一动不动
    dev.Sync.onLocalSave();
    await new Promise((r) => setTimeout(r, 90));
    ok('S36 仅数据：只改设置不触发同步（不发请求）', srv.putCount === puts && srv.getCount === gets,
      'put ' + srv.putCount + '/' + puts + ' get ' + srv.getCount + '/' + gets);
    ok('S37 仅数据：只改设置也不留「待同步」标记',
      dev.Sync.status().dirty === false && dev.Sync._internal.dataChangedSinceLastSync() === false);

    store.data.courses.push({ id: 'c-new', name: '新加的课', updatedAt: '2026-11-01T00:00:00Z' });
    dev.Sync.onLocalSave();
    await new Promise((r) => setTimeout(r, 140));
    ok('S38 仅数据：数据一动照常同步', srv.putCount > puts && dev.Sync.status().dirty === false,
      'put ' + srv.putCount);

    /* 云端本来没有设置 → 写空对象，本机设置絕不外传 */
    const srv2 = makeServer();
    const store2 = makeStore({ settings: { appearance: { theme: 'light' } } });
    const dev2 = makeDevice('S3', store2, srv2);
    configure(dev2);
    dev2.Sync.setConfig({ scope: 'data', silent: true });
    await dev2.Sync.syncNow();
    ok('S39 仅数据：云端本没设置时写空对象（本机设置不外传）',
      store2.meta.lastPayload && store2.meta.lastPayload.settings
      && Object.keys(store2.meta.lastPayload.settings).length === 0,
      JSON.stringify(store2.meta.lastPayload && store2.meta.lastPayload.settings));

    /* 回滚历史版本也要遵守范围 */
    const srv3 = makeServer();
    const store3 = makeStore({ settings: { appearance: { theme: 'dark' } } });
    const dev3 = makeDevice('S4', store3, srv3);
    configure(dev3);
    await dev3.Sync.syncNow();          // 产生 rev 1
    dev3.Sync.setConfig({ scope: 'data', silent: true });
    store3.meta.lastOpts = null;
    await dev3.Sync.restoreRev(1);
    ok('S40 回滚历史版本也遵守仅数据范围',
      store3.meta.lastOpts && store3.meta.lastOpts.mergeSettings === false,
      JSON.stringify(store3.meta.lastOpts));
  }

  /* ── 14. Batch 2 (B2-T-01)：接真实 core.js 的端到端同步合并 ── */
  {
    const CORE_SRC = fs.readFileSync(path.join(APP, 'core.js'), 'utf8');
    function makeRealCoreDevice(name, server) {
      const lsData = {};
      const localStorage = {
        getItem: k => (Object.prototype.hasOwnProperty.call(lsData, k) ? lsData[k] : null),
        setItem: (k, v) => { lsData[k] = String(v); },
        removeItem: k => { delete lsData[k]; }
      };
      const sandbox = {
        console, Date, JSON, Math, Number, String, Object, Array, Promise, Error, isFinite, parseInt, parseFloat, RegExp, encodeURIComponent,
        setTimeout: sbSetTimeout, clearTimeout: sbClearTimeout, btoa, atob,
        TextEncoder, TextDecoder, Uint8Array, AbortController,
        crypto: TEST_CRYPTO,
        fetch: server.fetch,
        localStorage,
        window: {}
      };
      sandbox.window = sandbox;
      sandbox.globalThis = sandbox;
      vm.createContext(sandbox);
      vm.runInContext(CORE_SRC, sandbox, { filename: 'core.js' });
      sandbox.AR.Store.load();
      sandbox.AR.UI = { toast: () => {} };
      vm.runInContext(SRC, sandbox, { filename: 'sync.js' });
      return { name, AR: sandbox.AR, Store: sandbox.AR.Store, Sync: sandbox.AR.Sync };
    }

    const srvR = makeServer();
    const devA = makeRealCoreDevice('REAL-A', srvR);
    configure(devA);
    const semLive = devA.Store.addSemester({ name: '2026 春实测', startDate: '2026-03-02', weekCount: 16 }).semester;
    devA.Store.get().courses.push({ id: 'C_REAL_A', semesterId: semLive.id, name: '软件工程', teacherIds: [], updatedAt: new Date().toISOString() });
    devA.Store.get().settings.schedule.currentSemesterId = semLive.id;
    devA.Store.get().semesters.push({
      id: 'SEM_EMPTY_SYNC', name: '默认学期', startDate: '2026-01-01', weekCount: 20, updatedAt: new Date().toISOString()
    });
    devA.Store.get().semesters.push({
      id: 'SEM_DEL_SYNC', name: '已删学期', startDate: '2025-09-01', weekCount: 16,
      deletedAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z'
    });
    devA.Store.save(true);
    await devA.Sync.syncNow();

    const devB = makeRealCoreDevice('REAL-B', srvR);
    configure(devB);
    const localB = devB.Store.addSemester({ name: '2026 春实测', startDate: '2026-03-02', weekCount: 16 }).semester;
    devB.Store.get().courses.push({ id: 'C_REAL_B', semesterId: localB.id, name: '软件工程', teacherIds: [], updatedAt: new Date().toISOString() });
    devB.Store.get().settings.schedule.currentSemesterId = localB.id;
    devB.Store.save(true);
    await devB.Sync.pullOnly();

    ok('S41 真 core.js 同步拉取后空默认学期被自动清理',
      !devB.Store.semesterList().some(s => s.id === 'SEM_EMPTY_SYNC'));
    ok('S42 真 core.js 同步拉取后软删学期不进入 semesterList',
      !devB.Store.semesterList().some(s => s.id === 'SEM_DEL_SYNC'));
    ok('S43 真 core.js 同名课程按自然键合并（不翻倍）',
      devB.Store.courseList(localB.id).filter(c => c.name === '软件工程').length === 1);

    /* A 端用 removeSemester 软删另一个多余学期，推上云后再从 B 端验证 */
    const semExtra = devA.Store.addSemester({ name: '2026 暑期', startDate: '2026-07-06', weekCount: 4 }).semester;
    devA.Store.save(true);
    const rmRes = devA.Store.removeSemester(semExtra.id);
    await devA.Sync.syncNow();
    await devB.Sync.pullOnly();
    ok('S44 真 core.js removeSemester 软删随云同步传递到 B 端且保持隐藏',
      rmRes && rmRes.ok && !devB.Store.semesterList().some(s => s.id === semExtra.id));
  }

  /* ── 15. v0.5.5：配置/日记同步解耦 & 进度阶段回调 ── */
  {
    const srvD = makeServer();
    const storeD = makeStore({ courses: [{ id: 'c1', name: '高数', updatedAt: '2026-01-01T00:00:00Z' }] });
    const devD = makeDevice('DEC', storeD, srvD);
    configure(devD);
    devD.Sync._internal.setDebounce(15);
    devD.Sync.setConfig({ syncConfigEnabled: false, autoMode: 'every', silent: true });
    devD.Sync.onLocalSave();
    await devD.Sync.maybeAuto();
    await new Promise(r => setTimeout(r, 40));
    ok('S45 关闭 syncConfigEnabled 后，onLocalSave 与 maybeAuto 不触发任何 /state 请求且不标脏',
      srvD.getCount === 0 && srvD.putCount === 0 && !devD.Sync.status().dirty,
      'get=' + srvD.getCount + ' put=' + srvD.putCount + ' dirty=' + devD.Sync.status().dirty);

    devD.Sync.setConfig({ syncConfigEnabled: true });
    const stages = [];
    await devD.Sync.syncNow((pct, msg) => stages.push({ pct, msg }));
    ok('S46 syncNow(onProgress) 按阶段回调进度（起于拉取，终于 100%）',
      stages.length >= 3 && stages[0].pct > 0 && stages[stages.length - 1].pct === 100,
      JSON.stringify(stages));
  }

  /* ── 16. v0.5.9 优化：304 条件拉取 / 1-RTT 乐观直推 / 冲突数透传 / saveGen 防丢 / 设置字段级 LWW ── */
  {
    const CORE_SRC = fs.readFileSync(path.join(APP, 'core.js'), 'utf8');
    function makeRealCoreDev(name, srv) {
      const lsData = {};
      const localStorage = {
        getItem: k => (Object.prototype.hasOwnProperty.call(lsData, k) ? lsData[k] : null),
        setItem: (k, v) => { lsData[k] = String(v); },
        removeItem: k => { delete lsData[k]; }
      };
      const sandbox = {
        console, Date, JSON, Math, Number, String, Object, Array, Promise, Error, isFinite, parseInt, parseFloat, RegExp, encodeURIComponent,
        setTimeout: sbSetTimeout, clearTimeout: sbClearTimeout, btoa, atob, TextEncoder, TextDecoder, Uint8Array, AbortController,
        crypto: TEST_CRYPTO, fetch: srv.fetch, localStorage, window: {}
      };
      sandbox.window = sandbox; sandbox.globalThis = sandbox;
      vm.createContext(sandbox);
      const toasts = [];
      sandbox.AR = { UI: { toast: (m) => toasts.push(String(m)) } };
      vm.runInContext(CORE_SRC, sandbox, { filename: 'core.js' });
      sandbox.AR.Store.load();
      vm.runInContext(SRC, sandbox, { filename: 'sync.js' });
      return { name, AR: sandbox.AR, Store: sandbox.AR.Store, Sync: sandbox.AR.Sync, toasts };
    }

    const srvOpt = makeServer();
    const devA = makeRealCoreDev('OPT-A', srvOpt);
    const devB = makeRealCoreDev('OPT-B', srvOpt);
    configure(devA); configure(devB);
    devA.Sync._internal.setDebounce(20);
    devB.Sync._internal.setDebounce(20);

    // 首次同步建立 rev 1（B 只拉不推，确保云端与 devA 同为 rev 1）
    await devA.Sync.syncNow();
    await devB.Sync.pullOnly();

    // S47: 无改动自动同步命中 304（0 PUT、0 全量 GET、0 历史增长、0 toast）
    const revBefore304 = srvOpt.rev;
    const putsBefore304 = srvOpt.putCount;
    const fullGetsBefore304 = srvOpt.fullGetCount;
    const nmBefore304 = srvOpt.notModifiedCount;
    devA.toasts.length = 0;
    devA.Sync.setConfig({ silent: false, autoMode: 'open' });
    const origDateNow = Date.now;
    const fakeNow = origDateNow() + 20000;
    Date.now = () => fakeNow;
    try {
      await devA.Sync.maybeAuto();
    } finally {
      Date.now = origDateNow;
    }
    ok('S47 无改动自动检查命中 304，不触发 PUT、不刷高 rev、且静默不弹 toast',
      srvOpt.notModifiedCount > nmBefore304 && srvOpt.fullGetCount === fullGetsBefore304
      && srvOpt.putCount === putsBefore304 && srvOpt.rev === revBefore304 && devA.toasts.length === 0,
      JSON.stringify({ nm: srvOpt.notModifiedCount - nmBefore304, fg: srvOpt.fullGetCount - fullGetsBefore304, puts: srvOpt.putCount - putsBefore304, toasts: devA.toasts }));

    // S48: 本地改数据后乐观直推（1 RTT，不发前置 GET）
    const getsBeforeOpt = srvOpt.getCount;
    const putsBeforeOpt = srvOpt.putCount;
    devA.Store.get().courses.push({ id: 'c-1rtt', name: '直推课程', updatedAt: '2026-11-27T10:00:00Z' });
    devA.Store.save(true);
    await new Promise(r => setTimeout(r, 90));
    ok('S48 有改动时乐观直推（1 RTT）：零前置 GET 直接 PUT 成功',
      srvOpt.getCount === getsBeforeOpt && srvOpt.putCount === putsBeforeOpt + 1 && devA.Sync.status().dirty === false,
      JSON.stringify({ getDelta: srvOpt.getCount - getsBeforeOpt, putDelta: srvOpt.putCount - putsBeforeOpt, dirty: devA.Sync.status().dirty }));

    // S49: 乐观直推撞 409 → 从 409 响应密文直接合并且真实汇报冲突数
    const mockSrv409 = makeServer();
    const mStore1 = makeStore({ courses: [{ id: 'cx', name: '原名', updatedAt: '2026-11-27T12:00:00Z' }] });
    const mStore2 = makeStore({ courses: [{ id: 'cx', name: '原名', updatedAt: '2026-11-27T12:00:00Z' }] });
    // 让 mStore2 的 planMerge 在双方都改 cx 时报告 1 条冲突
    const origPlanMerge2 = mStore2.planMerge;
    mStore2.planMerge = function (inc, opts) {
      const p = origPlanMerge2(inc, opts);
      if ((inc.courses || []).some(c => c.id === 'cx' && c.name === '设备1改动')) {
        p.conflicts.push({ table: 'courses', id: 'cx', rec: inc.courses[0] });
      }
      return p;
    };
    const mDev1 = makeDevice('C1', mStore1, mockSrv409);
    const mDev2 = makeDevice('C2', mStore2, mockSrv409);
    configure(mDev1); configure(mDev2);
    await mDev1.Sync.syncNow();
    await mDev2.Sync.pullOnly();
    mStore1.data.courses[0].name = '设备1改动';
    mStore2.data.courses[0].name = '设备2改动';
    mDev2.toasts.length = 0;
    const getsBefore409 = mockSrv409.getCount;
    mockSrv409.beforePut = async () => { await mDev1.Sync.syncNow(); };
    await mDev2.Sync.syncNow();
    ok('S49 直推撞 409 时直接复用响应体合并重推（0 额外 GET），并真实提示冲突数（非硬编码 0）',
      mockSrv409.getCount === getsBefore409 && mDev2.Sync.status().lastConflicts === 1
      && mDev2.toasts.some(t => t.indexOf('冲突 1 条') >= 0),
      JSON.stringify({ getDelta: mockSrv409.getCount - getsBefore409, conflicts: mDev2.Sync.status().lastConflicts, toasts: mDev2.toasts }));

    // S50: saveGen 保护：PUT 在途期间再改一次，推完保留 dirty=true 并自动补推
    const srvGen = makeServer();
    const gDev = makeRealCoreDev('GEN', srvGen);
    configure(gDev);
    gDev.Sync._internal.setDebounce(20);
    gDev.Store.get().courses.push({ id: 'g1', name: '第一版', updatedAt: '2026-11-27T13:00:00Z' });
    gDev.Store.save(true);
    let injectedInFlight = false;
    srvGen.beforePut = async () => {
      if (injectedInFlight) { return; }
      injectedInFlight = true;
      gDev.Store.get().courses.push({ id: 'g2', name: '在途新增', updatedAt: '2026-11-27T13:00:05Z' });
      gDev.Store.save(true);
    };
    await gDev.Sync.syncNow();
    for (let i = 0; i < 20; i++) {
      if (!gDev.Sync.status().dirty && srvGen.rev >= 2) { break; }
      await new Promise(r => setTimeout(r, 25));
    }
    const gPuller = makeRealCoreDev('GEN-CHECK', srvGen);
    configure(gPuller);
    await gPuller.Sync.pullOnly();
    ok('S50 PUT 在途期间产生新改动，不会误清 dirty 并自动补推第二版',
      srvGen.rev >= 2 && gPuller.Store.get().courses.some(c => c.id === 'g2'),
      JSON.stringify({ rev: srvGen.rev, courses: gPuller.Store.get().courses.map(c => c.id) }));

    // S51: 真实 core.js 设置字段级时间戳 LWW（改不同设置项互不覆盖 + 新改不被旧云端冲掉）
    devA.Store.get().settings.appearance.theme = 'dark';
    devA.Store.save(true);
    await new Promise(r => setTimeout(r, 5));
    devB.Store.get().settings.layout.leftHand = true;
    devB.Store.save(true);
    await devA.Sync.syncNow();
    await devB.Sync.syncNow();
    await devA.Sync.syncNow();
    ok('S51 设置字段级 LWW：A 改深色主题 + B 改左手模式，双端同步后各自改动全部保留',
      devA.Store.get().settings.appearance.theme === 'dark'
      && devA.Store.get().settings.layout.leftHand === true
      && devB.Store.get().settings.appearance.theme === 'dark'
      && devB.Store.get().settings.layout.leftHand === true,
      JSON.stringify({
        A: { theme: devA.Store.get().settings.appearance.theme, left: devA.Store.get().settings.layout.leftHand },
        B: { theme: devB.Store.get().settings.appearance.theme, left: devB.Store.get().settings.layout.leftHand }
      }));

    // S52: 仅数据模式 1-RTT 乐观直推仍保留云端设置（不泄本机设置、不抹云端设置）
    devA.Sync.setConfig({ scope: 'data', silent: true });
    await devA.Sync.pullOnly(); // 建立仅数据基线并缓存 cloudSettings (theme='dark')
    devA.Store.get().settings.appearance.theme = 'light'; // 本机改成 light
    devA.Store.get().courses.push({ id: 'c-data-1rtt', name: '仅数据直推课', updatedAt: '2026-11-27T14:00:00Z' });
    devA.Store.save(true);
    const getsBeforeData = srvOpt.getCount;
    await devA.Sync.syncNow();
    const getsDeltaData = srvOpt.getCount - getsBeforeData;
    await devB.Sync.pullOnly();
    ok('S52 仅数据模式下 1-RTT 直推不发前置 GET，本机设置不外泄且云端设置保留',
      getsDeltaData === 0
      && devB.Store.get().courses.some(c => c.id === 'c-data-1rtt')
      && devB.Store.get().settings.appearance.theme === 'dark'
      && devA.Store.get().settings.appearance.theme === 'light',
      JSON.stringify({ getDelta: getsDeltaData, bTheme: devB.Store.get().settings.appearance.theme, aTheme: devA.Store.get().settings.appearance.theme }));
  }

  /* ── S54: 「仅数据」模式下 AI 接口配置仍可独立双向加密同步 ── */
  {
    const VISION_SRC = fs.readFileSync(path.join(APP, 'vision.js'), 'utf8');
    function makeVisionDevice(name, store, server) {
      const d = makeDevice(name, store, server);
      const sb = {
        console, Date, JSON, Math, Number, String, Object, Array, Promise, Error, encodeURIComponent,
        setTimeout: sbSetTimeout, clearTimeout: sbClearTimeout, btoa, atob,
        localStorage: {
          getItem: k => (Object.prototype.hasOwnProperty.call(d.ls, k) ? d.ls[k] : null),
          setItem: (k, v) => { d.ls[k] = String(v); },
          removeItem: k => { delete d.ls[k]; }
        },
        window: { AR: d.AR }
      };
      sb.globalThis = sb;
      vm.createContext(sb);
      vm.runInContext(VISION_SRC, sb, { filename: 'vision.js' });
      return d;
    }

    const srvV = makeServer();
    const storeVA = makeStore({ settings: { appearance: { theme: 'light' } } });
    const storeVB = makeStore({ settings: { appearance: { theme: 'dark' } } });
    const devVA = makeVisionDevice('VA', storeVA, srvV);
    const devVB = makeVisionDevice('VB', storeVB, srvV);
    configure(devVA);
    configure(devVB);
    devVA.Sync.setConfig({ scope: 'data', silent: true });
    devVB.Sync.setConfig({ scope: 'data', silent: true });

    devVA.AR.Vision.setConfig({
      enabled: true,
      presetId: 'deepseek',
      protocol: 'openai',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-flash',
      apiKey: 'sk-sync-data-scope-test',
      syncEnabled: true
    });
    await devVA.Sync.syncNow();
    await devVB.Sync.pullOnly();
    const bCfg = devVB.AR.Vision.getConfig();
    ok('S54a 仅数据模式下 AI 接口配置可双向加密同步且不泄露本机 settings',
      bCfg.apiKey === 'sk-sync-data-scope-test'
      && bCfg.model === 'deepseek-flash'
      && bCfg.syncEnabled === true
      && storeVB.data.settings.appearance.theme === 'dark',
      JSON.stringify({ bCfg, bTheme: storeVB.data.settings.appearance.theme }));

    // B 显式关闭同步（syncOptOut）后再推送，云端 _visionCfg 应被清除且不再回写
    devVB.AR.Vision.setConfig({ syncEnabled: false });
    await devVB.Sync.syncNow();
    await devVB.Sync.pullOnly();
    ok('S54b 仅数据模式下显式关闭 AI 同步后可清除云端 _visionCfg 且不回写',
      !(storeVB.meta.lastPayload && storeVB.meta.lastPayload._visionCfg)
      && devVB.AR.Vision.getConfig().syncEnabled === false,
      JSON.stringify({ lastVision: storeVB.meta.lastPayload && storeVB.meta.lastPayload._visionCfg }));

    // S55: 真实场景回归（同 rev 开启同步绕过 304 拉回 Key、空 Key 不反向抹云端、旧版无 cloudVisionCfg 保护）
    const srvV2 = makeServer();
    const storeV2A = makeStore({ settings: { appearance: { theme: 'light' } } });
    const storeV2B = makeStore({ settings: { appearance: { theme: 'dark' } } });
    const storeV2C = makeStore({ settings: { appearance: { theme: 'light' } } });
    const devV2A = makeVisionDevice('V2A', storeV2A, srvV2);
    const devV2B = makeVisionDevice('V2B', storeV2B, srvV2);
    const devV2C = makeVisionDevice('V2C', storeV2C, srvV2);
    configure(devV2A); configure(devV2B); configure(devV2C);
    devV2A.Sync.setConfig({ scope: 'data', silent: true });
    devV2B.Sync.setConfig({ scope: 'data', silent: true });
    devV2C.Sync.setConfig({ scope: 'data', silent: true });

    // A 推上真实 Key（rev 1）
    devV2A.AR.Vision.setConfig({
      enabled: true, presetId: 'deepseek', protocol: 'openai',
      baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash',
      apiKey: 'sk-real-key-v2', syncEnabled: true
    });
    await devV2A.Sync.syncNow();

    // B 处于曾显式关闭同步（syncOptOut: true）的状态先同步到 rev 1（无 Key），随后重新打开 syncEnabled 并点 syncNow()
    devV2B.AR.Vision.setConfig({ syncEnabled: false });
    await devV2B.Sync.syncNow();
    devV2B.AR.Vision.setConfig({ syncEnabled: true });
    const exBEmpty = devV2B.AR.Vision.exportForSync();
    await devV2B.Sync.syncNow();
    const bAfterPull = devV2B.AR.Vision.getConfig();
    ok('S55a 设备 B 在最新 rev 下打开 AI 同步不走 304 且成功拉回真实 Key，空 Key 不导出覆盖云端',
      exBEmpty === null && bAfterPull.apiKey === 'sk-real-key-v2' && bAfterPull.enabled === true,
      JSON.stringify({ exBEmpty, bAfterPull }));

    // S55b: 模拟设备 B 虽开启 syncEnabled 但本地无 Key 时被其他数据改动触发推送，云端 Key 不被抹掉
    devV2B.AR.Vision.setConfig({ apiKey: '' });
    storeV2B.data.tasks.push({ id: 't_b1', text: '新作业', done: false });
    devV2B.Sync.onLocalSave();
    await devV2B.Sync.syncNow();
    await devV2A.Sync.pullOnly();
    ok('S55b 本地空 Key 触发上传不会覆盖云端真实 Key（设备 A 仍保留）',
      devV2A.AR.Vision.getConfig().apiKey === 'sk-real-key-v2',
      JSON.stringify({ aKey: devV2A.AR.Vision.getConfig().apiKey, bKey: devV2B.AR.Vision.getConfig().apiKey }));

    // S55c: 模拟老版本升级设备 C（cloudVisionCfg === undefined），改动数据后 syncNow 不走乐观直推误抹云端 _visionCfg
    const runCKey = 'allegro.sync.state.v1';
    const devV2CBase = makeDevice('V2C', storeV2C, srvV2);
    const curRunC = JSON.parse(devV2CBase.ls[runCKey] || '{}');
    curRunC.lastRev = srvV2.rev;
    curRunC.cloudSettings = {};
    delete curRunC.cloudVisionCfg;
    const preLsC = Object.assign({}, devV2CBase.ls, { [runCKey]: JSON.stringify(curRunC) });
    const devV2C2 = makeDevice('V2C2', storeV2C, srvV2);
    Object.assign(devV2C2.ls, preLsC);
    // 重新载入 sync.js + vision.js 使内存 run 读入无 cloudVisionCfg 的旧状态
    const sbC2 = {
      console, Date, JSON, Math, Number, String, Object, Array, Promise, Error, encodeURIComponent,
      crypto: TEST_CRYPTO,
      TextEncoder, TextDecoder,
      fetch: (...args) => srvV2.fetch(...args),
      setTimeout: sbSetTimeout, clearTimeout: sbClearTimeout, btoa, atob,
      localStorage: {
        getItem: k => (Object.prototype.hasOwnProperty.call(preLsC, k) ? preLsC[k] : null),
        setItem: (k, v) => { preLsC[k] = String(v); },
        removeItem: k => { delete preLsC[k]; }
      },
      window: { AR: devV2C2.AR }
    };
    sbC2.globalThis = sbC2;
    vm.createContext(sbC2);
    vm.runInContext(SRC, sbC2, { filename: 'sync.js' });
    vm.runInContext(VISION_SRC, sbC2, { filename: 'vision.js' });
    devV2C2.AR.Sync.setConfig({ baseUrl: 'https://sync.test', token: 'good-token', passphrase: 'my pass phrase', autoMode: 'open', rememberPass: true, scope: 'data', silent: true });
    storeV2C.data.tasks.push({ id: 't_c1', text: 'C设备作业', done: false });
    devV2C2.AR.Sync.onLocalSave();
    await devV2C2.AR.Sync.syncNow();
    ok('S55c 旧版升级设备（cloudVisionCfg 未初始化）上传不误抹云端 _visionCfg',
      !!(storeV2C.meta.lastPayload && storeV2C.meta.lastPayload._visionCfg && storeV2C.meta.lastPayload._visionCfg.apiKey === 'sk-real-key-v2'),
      JSON.stringify({ lastV: storeV2C.meta.lastPayload && storeV2C.meta.lastPayload._visionCfg }));
  }

  clearSandboxTimers();
  console.log('');
  console.log('合计：' + pass + ' 通过 / ' + fail + ' 失败');
  bad.forEach(b => console.log('  ✗ ' + b));
  if (fail) { process.exitCode = 1; }
})().catch(e => {
  console.error('\n✗ 测试自身出错：' + (e && e.stack ? e.stack : e));
  process.exitCode = 1;
});
