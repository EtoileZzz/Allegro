/**
 * verify-events.js —— 审计修复纯 Node 回归测试（无浏览器/无公网/不写盘）
 *
 * 覆盖：
 *   A. 跨天日程 endDate：eventsOf 命中第 2..N 天、跨年区间、局部编辑星标/归档不抹 endDate
 *   B. 多学期隔离与 periods：pruneEmptySemesters 不误删有作业/日程/任务/速记/关键日期/假期的空课程学期、
 *      trashList 含 semesters、删学期恢复保留自定义 periods、periods 跨设备合并
 *   C. sync.js 状态机：clearConfig 清运行态缓存与 salt、scope 切换不走跳过 GET 的乐观直推、
 *      begin() 忙碌时不静默吞掉不同意图、onLocalSave 不误清 shouldClearCloud 的 dirty
 *   D. pickers.js：parseKey 拒绝平年 2025-02-29 溢出，允许闰年 2024-02-29
 *
 * 用法：node tools/verify-events.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const APP_JS = path.join(__dirname, '..', 'app', 'js');

let pass = 0, fail = 0;
const bad = [];
function ok(name, cond, detail) {
  if (cond) {
    pass++;
    console.log('[PASS] ' + name + (detail ? '  |  ' + detail : ''));
  } else {
    fail++;
    bad.push(name + (detail ? ' → ' + detail : ''));
    console.log('[FAIL] ' + name + (detail ? '  |  ' + detail : ''));
  }
}

function makeStorage() {
  const map = {};
  return {
    getItem(k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem(k, v) { map[k] = String(v); },
    removeItem(k) { delete map[k]; },
    clear() { Object.keys(map).forEach((k) => { delete map[k]; }); }
  };
}

function makeCoreHost() {
  const ls = makeStorage();
  const sb = {
    console, Date, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error, Promise,
    isFinite, isNaN, parseInt, parseFloat,
    setTimeout: (f) => { if (typeof f === 'function') { return 0; } return 0; },
    clearTimeout() {},
    localStorage: ls,
    navigator: { userAgent: 'node' },
    document: { body: { getAttribute: () => 'light' } }
  };
  sb.window = sb;
  sb.globalThis = sb;
  sb.AR = {};
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(APP_JS, 'core.js'), 'utf8'), sb, { filename: 'core.js' });
  sb.AR.Store.load();
  return { AR: sb.AR, ls, sb };
}

/* ═══════════ A. 跨天日程 endDate 与局部更新 ═══════════ */
{
  const { AR } = makeCoreHost();
  const S = AR.Store;
  const ev = S.saveEvent({
    title: '跨年音乐节',
    date: '2026-12-30',
    endDate: '2027-01-02',
    start: '18:00',
    end: '22:00',
    place: '体育馆',
    note: '带身份证',
    type: 'lecture'
  });
  ok('A1 创建跨天日程保留 endDate', ev && ev.endDate === '2027-01-02', JSON.stringify(ev && { date: ev.date, endDate: ev.endDate }));

  const hit = (dk) => S.eventsOf(AR.Util.parseDateKey(dk)).some((e) => e.id === ev.id);
  ok('A2 eventsOf 命中起始日 2026-12-30', hit('2026-12-30'));
  ok('A3 eventsOf 命中跨年中间日 2026-12-31 与 2027-01-01', hit('2026-12-31') && hit('2027-01-01'));
  ok('A4 eventsOf 命中结束日 2027-01-02', hit('2027-01-02'));
  ok('A5 eventsOf 不命中区间外 2026-12-29 与 2027-01-03', !hit('2026-12-29') && !hit('2027-01-03'));

  const span = S.eventsBetween('2027-01-01', '2027-01-05').filter((e) => e.id === ev.id);
  ok('A6 eventsBetween 跨年查询命中该事件', span.length === 1);

  S.saveEvent({ id: ev.id, star: true });
  const afterStar = (S.get().events || []).find((e) => e.id === ev.id);
  ok('A7 局部编辑 star 不抹除 endDate/place/note/start/end',
    !!afterStar && afterStar.star === true && afterStar.endDate === '2027-01-02' &&
    afterStar.place === '体育馆' && afterStar.note === '带身份证' &&
    afterStar.start === '18:00' && afterStar.end === '22:00',
    JSON.stringify(afterStar && { date: afterStar.date, star: afterStar.star, endDate: afterStar.endDate, place: afterStar.place }));

  S.saveEvent({ id: ev.id, archived: true });
  const afterArch = S.archivedEvents().find((e) => e.id === ev.id);
  ok('A8 局部编辑 archived 不抹除 endDate 且仍保留星标',
    !!afterArch && afterArch.archived === true && afterArch.star === true && afterArch.endDate === '2027-01-02',
    JSON.stringify(afterArch && { archived: afterArch.archived, star: afterArch.star, endDate: afterArch.endDate }));
}

/* ═══════════ B. 多学期隔离、trashList、pruneEmptySemesters、periods 同步与恢复 ═══════════ */
{
  const { AR } = makeCoreHost();
  const S = AR.Store;
  const st = S.get();
  const mainSem = S.currentSemester();

  // B1-B2: 空课程但有作业/日程/任务/速记/关键日期/假期的默认名学期，不应被 pruneEmptySemesters 误删
  const mkEmptyNamed = (name, id) => {
    const s = { id, name, startDate: '2026-09-07', weekCount: 18, holidays: [], keyDates: [], updatedAt: new Date().toISOString() };
    st.semesters.push(s);
    return s;
  };
  const sTask = mkEmptyNamed('我的学期', 'sem_has_task');
  st.tasks.push({ id: 'tk_sem', semesterId: sTask.id, text: '学期作业', date: '2026-09-10', done: false, updatedAt: new Date().toISOString() });

  const sTodo = mkEmptyNamed('默认学期', 'sem_has_todo');
  (st.tasks2 = st.tasks2 || []).push({ id: 't2_sem', semesterId: sTodo.id, text: '学期任务', entries: [], updatedAt: new Date().toISOString() });

  const sEv = mkEmptyNamed('我的学期', 'sem_has_ev');
  (st.events = st.events || []).push({ id: 'ev_sem', semesterId: sEv.id, title: '学期日程', date: '2026-09-12', type: 'exam', updatedAt: new Date().toISOString() });

  const sQt = mkEmptyNamed('默认学期', 'sem_has_qt');
  (st.quickTodos = st.quickTodos || []).push({ id: 'qt_sem', semesterId: sQt.id, text: '学期速记', done: false, updatedAt: new Date().toISOString() });

  const sKd = mkEmptyNamed('我的学期', 'sem_has_kd');
  sKd.keyDates.push({ id: 'kd_1', title: '期末周', date: '2027-01-10', updatedAt: new Date().toISOString() });

  const sHol = mkEmptyNamed('默认学期', 'sem_has_hol');
  sHol.holidays.push({ id: 'hol_1', title: '国庆', start: '2026-10-01', end: '2026-10-07' });

  const sTrulyEmpty = mkEmptyNamed('我的学期', 'sem_truly_empty');
  S.save(true);

  const pruned = S.pruneEmptySemesters();
  const liveIds = S.semesterList().map((s) => s.id);
  ok('B1 pruneEmptySemesters 只删真正全空的默认名学期',
    pruned === 1 && liveIds.indexOf(sTrulyEmpty.id) < 0,
    'pruned=' + pruned + ' live=' + liveIds.join(','));
  ok('B2 有作业/任务/日程/速记/关键日期/假期的默认名学期均未被误删',
    [sTask.id, sTodo.id, sEv.id, sQt.id, sKd.id, sHol.id].every((id) => liveIds.indexOf(id) >= 0),
    'missing=' + [sTask.id, sTodo.id, sEv.id, sQt.id, sKd.id, sHol.id].filter((id) => liveIds.indexOf(id) < 0).join(','));

  // B3-B4: 删除带自定义节次作息的学期 → trashList 可见 → restore 还原作息
  const addRes = S.addSemester({ name: '自定义作息学期', startDate: '2027-02-22', weekCount: 16, switchTo: false });
  const customSem = (addRes && addRes.semester) ? addRes.semester : addRes;
  if (S.ensurePeriodsFor) { S.ensurePeriodsFor(customSem.id); }
  const customPeriods = (S.get().periods || []).filter((p) => p.semesterId === customSem.id);
  if (customPeriods.length > 0) {
    customPeriods[0].start = '07:45';
    customPeriods[0].end = '08:30';
    customPeriods[0].updatedAt = new Date(Date.now() + 1000).toISOString();
    S.save(true);
  }
  const hasCustomStart = (S.get().periods || []).some((p) => p.semesterId === customSem.id && p.start === '07:45');
  S.removeSemester(customSem.id);
  const trashSems = S.trashList().filter((x) => x.entity === 'semesters' && x.id === customSem.id);
  ok('B3 trashList() 包含已删除学期', trashSems.length === 1, 'found=' + trashSems.length);

  S.restore('semesters', customSem.id);
  const restoredP1 = (S.get().periods || []).find((p) => p.semesterId === customSem.id && p.index === 1 && !p.deletedAt);
  ok('B4 restore 学期后保留自定义节次作息(07:45)',
    hasCustomStart && !!restoredP1 && restoredP1.start === '07:45' && restoredP1.end === '08:30',
    JSON.stringify({ hasCustomStart, restored: restoredP1 && { start: restoredP1.start, end: restoredP1.end } }));

  // B5: periods 跨设备合并
  const devA = makeCoreHost();
  const devB = makeCoreHost();
  const semA = devA.AR.Store.currentSemester();
  const semB = devB.AR.Store.currentSemester();
  semA.startDate = '2026-09-07';
  semB.startDate = '2026-09-07';
  const pa1 = (devA.AR.Store.get().periods || []).find((p) => p.index === 1);
  pa1.start = '08:10';
  pa1.end = '08:55';
  pa1.updatedAt = new Date(Date.now() + 5000).toISOString();
  devA.AR.Store.save(true);
  const payloadA = devA.AR.Store.exportPayload();
  devB.AR.Store.applyMerge(payloadA, {});
  const pb1 = (devB.AR.Store.get().periods || []).find((p) => p.index === 1 && !p.deletedAt);
  ok('B5 periods 参与 applyMerge 同步自定义作息(08:10)',
    !!pb1 && pb1.start === '08:10' && pb1.end === '08:55',
    JSON.stringify(pb1 && { start: pb1.start, end: pb1.end }));

  // B6: semesterIsolation.events 隔离验证
  const isoHost = makeCoreHost();
  const iS = isoHost.AR.Store;
  const iso1 = iS.currentSemester();
  const iso2Res = iS.addSemester({ name: '第二学期', startDate: '2027-02-22', weekCount: 16, switchTo: false });
  const iso2 = (iso2Res && iso2Res.semester) ? iso2Res.semester : iso2Res;
  iS.get().settings.schedule.semesterIsolation.events = true;
  iS.saveEvent({ title: 'S1事件', date: '2026-10-10', semesterId: iso1.id });
  iS.saveEvent({ title: 'S2事件', date: '2026-10-10', semesterId: iso2.id });
  iS.save(true);
  const evsInS1 = iS.eventsOf(isoHost.AR.Util.parseDateKey('2026-10-10')).map((e) => e.title);
  ok('B6 开启 semesterIsolation.events 后 eventsOf 仅返回当前学期日程',
    iso1.id !== iso2.id && evsInS1.indexOf('S1事件') >= 0 && evsInS1.indexOf('S2事件') < 0,
    'evs=' + evsInS1.join(','));
}

/* ═══════════ C. sync.js 状态机 regression ═══════════ */
async function runSyncTests() {
  function makeMockServer() {
    let rev = 0, env = null;
    const reqs = [];
    async function mockFetch(url, init) {
      init = init || {};
      const method = (init.method || 'GET').toUpperCase();
      const hdrs = init.headers || {};
      const p = String(url).replace(/^https?:\/\/[^/]+/, '');
      reqs.push({ method, path: p, headers: Object.assign({}, hdrs) });
      if (method === 'GET' && p === '/state') {
        const inm = hdrs['If-None-Match'] || hdrs['if-none-match'];
        if (inm && Number(String(inm).replace(/"/g, '')) === rev && rev > 0) {
          return { ok: true, status: 304, headers: { get: () => null }, text: async () => '' };
        }
        if (!env) {
          return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ rev: 0, envelope: null }) };
        }
        return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ rev, envelope: env }) };
      }
      if (method === 'PUT' && p === '/state') {
        const im = hdrs['If-Match'] || hdrs['if-match'];
        const want = Number(String(im || '').replace(/"/g, ''));
        if (want !== rev) {
          return { ok: false, status: 409, headers: { get: () => null }, text: async () => JSON.stringify({ rev, envelope: env }) };
        }
        const body = JSON.parse(init.body || '{}');
        rev += 1;
        env = body.envelope || body;
        return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ rev }) };
      }
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{}' };
    }
    return { mockFetch, reqs, getRev: () => rev, resetReqs: () => { reqs.length = 0; } };
  }

  function makeSyncDevice(srv, opts) {
    opts = opts || {};
    const ls = makeStorage();
    let clearCloud = !!opts.clearCloud;
    const timers = [];
    const sb = {
      console, Date, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error, Promise,
      Uint8Array, ArrayBuffer, DataView,
      isFinite, isNaN, parseInt, parseFloat,
      crypto: crypto.webcrypto,
      btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
      atob: (s) => Buffer.from(s, 'base64').toString('binary'),
      TextEncoder, TextDecoder,
      setTimeout: (f, ms) => { const id = timers.length + 1; timers.push({ id, f, ms }); return id; },
      clearTimeout() {},
      setInterval: () => 0,
      clearInterval() {},
      fetch: (...args) => srv.mockFetch(...args),
      localStorage: ls,
      navigator: { userAgent: 'node' },
      document: { body: { getAttribute: () => 'light' }, addEventListener() {}, hidden: false }
    };
    sb.window = sb;
    sb.globalThis = sb;
    sb.AR = {
      Vision: {
        exportForSync: () => null,
        shouldClearCloud: () => clearCloud,
        importFromSync: () => {}
      },
      Reminders: { sync() {} }
    };
    vm.createContext(sb);
    vm.runInContext(fs.readFileSync(path.join(APP_JS, 'core.js'), 'utf8'), sb, { filename: 'core.js' });
    vm.runInContext(fs.readFileSync(path.join(APP_JS, 'sync.js'), 'utf8'), sb, { filename: 'sync.js' });
    sb.AR.Store.load();
    return {
      AR: sb.AR, ls,
      setClearCloud: (v) => { clearCloud = !!v; }
    };
  }

  // C1: clearConfig() 清空 lastRev / salt 等运行态缓存，重连后不携带旧 If-Match
  const srv1 = makeMockServer();
  const srv2 = makeMockServer();
  let activeSrv = srv1;
  const router = {
    mockFetch: (...args) => activeSrv.mockFetch(...args),
    reqs: srv1.reqs
  };
  const d1 = makeSyncDevice(router);
  d1.AR.Sync.setConfig({ baseUrl: 'https://sync.test', token: 'tok', passphrase: 'pass', autoMode: 'off', scope: 'all' });
  d1.AR.Store.saveEvent({ title: '同步日程1', date: '2026-11-01' });
  await d1.AR.Sync.syncNow();
  const stBefore = d1.AR.Sync.status();
  d1.AR.Sync.clearConfig();
  const stAfter = d1.AR.Sync.status();
  const rawRun = JSON.parse(d1.ls.getItem('allegro.sync.state.v1') || '{}');
  activeSrv = srv2;
  d1.AR.Sync.setConfig({ baseUrl: 'https://sync2.test', token: 'tok2', passphrase: 'pass', autoMode: 'off', scope: 'all' });
  await d1.AR.Sync.syncNow();
  const firstReqOnSrv2 = srv2.reqs[0] || {};
  ok('C1 clearConfig 清空 lastRev/cloudSettings/salt 且重连新库先 GET 不带旧 rev',
    (Number(stBefore.lastRev) || 0) >= 1 &&
    (Number(rawRun.lastRev) || 0) === 0 &&
    rawRun.cloudSettings === undefined &&
    !rawRun.salt &&
    firstReqOnSrv2.method === 'GET' &&
    !(firstReqOnSrv2.headers && (firstReqOnSrv2.headers['If-None-Match'] || firstReqOnSrv2.headers['if-none-match'])),
    JSON.stringify({ lastRevBefore: stBefore.lastRev, lastRevAfter: rawRun.lastRev, saltAfter: rawRun.salt, firstMethod: firstReqOnSrv2.method }));

  // C2: scope='data' → 'all' 切换时，路径1乐观直推不得跳过 GET (!scopeChanged)
  const srvScope = makeMockServer();
  const ds = makeSyncDevice(srvScope);
  ds.AR.Sync.setConfig({ baseUrl: 'https://sync.test', token: 'tok', passphrase: 'pass', autoMode: 'off', scope: 'data' });
  ds.AR.Store.saveEvent({ title: 'S', date: '2026-11-02' });
  await ds.AR.Sync.syncNow();
  srvScope.resetReqs();
  ds.AR.Sync.setConfig({ scope: 'all' });
  ds.AR.Store.get().settings.appearance.accent = '#123456';
  ds.AR.Store.save(true);
  await ds.AR.Sync.syncNow();
  const firstAfterScope = srvScope.reqs[0] || {};
  ok('C2 scope 从 data 切回 all 后先 GET 合并而非乐观直推 PUT',
    firstAfterScope.method === 'GET',
    'first=' + firstAfterScope.method + ' seq=' + srvScope.reqs.map((r) => r.method).join(','));

  // C3: begin() 进行中时，不同意图(pullOverwrite/overwriteCloud)不应静默复用后台同步 Promise
  let releaseGet = null;
  const slowSrv = {
    mockFetch: (url, init) => {
      init = init || {};
      const m = (init.method || 'GET').toUpperCase();
      if (m === 'GET') {
        return new Promise((resolve) => {
          releaseGet = () => resolve({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ rev: 0, envelope: null }) });
        });
      }
      return Promise.resolve({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ rev: 1 }) });
    }
  };
  const db = makeSyncDevice(slowSrv);
  db.AR.Sync.setConfig({ baseUrl: 'https://sync.test', token: 'tok', passphrase: 'pass', autoMode: 'off', scope: 'all' });
  const pBg = db.AR.Sync.syncNow({ auto: true });
  let pForceRejected = false;
  let pForceSameRef = false;
  const pForce = db.AR.Sync.overwriteCloud ? db.AR.Sync.overwriteCloud() : db.AR.Sync.syncNow();
  pForceSameRef = (pForce === pBg);
  pForce.catch(() => { pForceRejected = true; });
  if (releaseGet) { releaseGet(); }
  await pBg.catch(() => {});
  await pForce.catch(() => {});
  ok('C3 同步进行中时 overwriteCloud 不静默复用后台同步 Promise',
    !pForceSameRef || pForceRejected,
    JSON.stringify({ sameRef: pForceSameRef, rejected: pForceRejected }));

  // C4: scope='data' 下 shouldClearCloud()===true 时，onLocalSave 不应误清 run.dirty
  const srvVis = makeMockServer();
  const dv = makeSyncDevice(srvVis, { clearCloud: true });
  dv.AR.Sync.setConfig({ baseUrl: 'https://sync.test', token: 'tok', passphrase: 'pass', autoMode: 'open', scope: 'data' });
  dv.AR.Sync.onVisionChange();
  dv.AR.Store.get().settings.appearance.accent = '#654321';
  dv.AR.Store.save(true);
  const visRun = JSON.parse(dv.ls.getItem('allegro.sync.state.v1') || '{}');
  ok('C4 scope=data 且 shouldClearCloud() 为真时 onLocalSave 不误清 run.dirty',
    visRun.dirty === true,
    'dirty=' + visRun.dirty);
}

/* ═══════════ D. pickers.js parseKey 拒绝平年 2025-02-29 溢出 ═══════════ */
function runPickerTests() {
  let confirmed = null;
  let modalOpts = null;
  function mkEl(tag) {
    const el = {
      tagName: String(tag || 'div').toUpperCase(),
      style: {}, attrs: {}, children: [], listeners: {}, dataset: {},
      className: '', value: '', textContent: '', innerHTML: '',
      classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] || null; },
      appendChild(c) { this.children.push(c); return c; },
      querySelector() { return mkEl('div'); },
      querySelectorAll() { return []; },
      addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
      removeEventListener() {},
      focus() {}, blur() {}
    };
    return el;
  }
  const sb = {
    console, Date, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error,
    setTimeout: () => 0, clearTimeout() {},
    document: {
      body: mkEl('body'),
      createElement: mkEl,
      addEventListener() {}, removeEventListener() {},
      querySelectorAll() { return []; }
    },
    navigator: { userAgent: 'node' },
    AR: {
      UI: {
        openModal(opts) { modalOpts = opts; },
        closeModal() {},
        topModal() { return null; }
      }
    }
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(APP_JS, 'pickers.js'), 'utf8'), sb, { filename: 'pickers.js' });

  const today = new Date();
  const todayK = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');

  confirmed = null; modalOpts = null;
  sb.AR.Pickers.openDate({ value: '2025-02-29', onConfirm: (v) => { confirmed = v; } });
  const okBtn1 = modalOpts && (modalOpts.actions || []).find((a) => a.label === '确定' || a.primary);
  if (okBtn1 && okBtn1.onClick) { okBtn1.onClick(); }
  ok('D1 openDate 拒绝平年 2025-02-29（不原样返回且不滚成 2025-03-01）',
    confirmed === todayK && confirmed !== '2025-02-29' && confirmed !== '2025-03-01',
    'confirmed=' + confirmed + ' today=' + todayK);

  confirmed = null; modalOpts = null;
  sb.AR.Pickers.openDate({ value: '2024-02-29', onConfirm: (v) => { confirmed = v; } });
  const okBtn2 = modalOpts && (modalOpts.actions || []).find((a) => a.label === '确定' || a.primary);
  if (okBtn2 && okBtn2.onClick) { okBtn2.onClick(); }
  ok('D2 openDate 正常接受闰年 2024-02-29',
    confirmed === '2024-02-29',
    'confirmed=' + confirmed);
}

/* ═══════════ E. 审查修复回归：演示学期 / batch 回滚 / widgetdata / reminders / mdparse+course-edit ═══════════ */
function runAuditFixTests() {
  // E1: 演示学期单双周 weekMode 正确 + 周一~周日任意一天无意外重复撞课
  {
    const baseMs = new Date(2026, 11, 28, 10, 0, 0).getTime(); // 周一 2026-12-28
    let badDays = [];
    let evenOddOk = true;
    for (let offset = 0; offset < 7; offset++) {
      const fakeNow = baseMs + offset * 86400000;
      const ls = makeStorage();
      const RealDate = Date;
      function FakeDate(...args) {
        if (!(this instanceof FakeDate)) { return new RealDate(...args).toString(); }
        if (args.length === 0) { return new RealDate(fakeNow); }
        return new RealDate(...args);
      }
      FakeDate.now = () => fakeNow;
      FakeDate.parse = RealDate.parse;
      FakeDate.UTC = RealDate.UTC;
      FakeDate.prototype = RealDate.prototype;

      const sb = {
        console, Date: FakeDate, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error, Promise,
        isFinite, isNaN, parseInt, parseFloat,
        setTimeout: () => 0, clearTimeout() {},
        localStorage: ls,
        navigator: { userAgent: 'node' },
        document: { body: { getAttribute: () => 'light' } }
      };
      sb.window = sb; sb.globalThis = sb; sb.AR = {};
      vm.createContext(sb);
      vm.runInContext(fs.readFileSync(path.join(APP_JS, 'core.js'), 'utf8'), sb, { filename: 'core.js' });
      sb.AR.Store.load();
      sb.AR.Store.loadDemoSemester();
      const st = sb.AR.Store.get();
      const demoSem = sb.AR.Store.currentSemester();
      const blks = (st.blocks || []).filter((b) => b && b.semesterId === demoSem.id);
      const evenBlk = blks.find((b) => b.weekMode === 'even');
      const oddBlk = blks.find((b) => b.weekMode === 'odd');
      if (!evenBlk || !oddBlk
          || sb.AR.Schedule.expandWeeks(evenBlk, 20).length !== 10
          || sb.AR.Schedule.expandWeeks(oddBlk, 20).length !== 10) {
        evenOddOk = false;
      }
      const slotMap = {};
      for (const b of blks) {
        const key = b.weekday + '|' + b.periodStart + '|' + b.periodEnd;
        const crs = st.courses.find((c) => c.id === b.courseId);
        const name = crs ? crs.name : b.courseId;
        // 周三 3-4 为刻意保留的 art + ai 重叠演示课
        if (b.weekday === 3 && b.periodStart === 3 && b.periodEnd === 4) { continue; }
        if (slotMap[key]) {
          badDays.push('wd=' + (offset + 1) + ':' + key + '(' + slotMap[key] + '+' + name + ')');
        }
        slotMap[key] = name;
      }
    }
    ok('E1 演示学期单双周 weekMode 展开为 10 周且周一~周日无意外撞课',
      evenOddOk && badDays.length === 0,
      'evenOddOk=' + evenOddOk + ' clashes=' + badDays.join(','));
  }

  // E2: fullSig / dataSig 不受演示学期影响 + courseList 双向隔离 + 删除返回原真实学期
  {
    const { AR } = makeCoreHost();
    const S = AR.Store;
    const realSem1 = S.currentSemester();
    const rAdd = S.addSemester({ name: '第二真实学期', startDate: '2027-02-22', weekCount: 18, switchTo: true });
    const realSem2 = rAdd.semester;
    S.addCourseWithBlock ? null : null;
    S.get().courses.push({
      id: 'real_c_1', semesterId: realSem2.id, name: '真实高数', colorKey: 'blue',
      updatedAt: new Date().toISOString()
    });
    S.save(true);
    const dataSigBefore = S.dataSig();
    const fullSigBefore = S.fullSig();
    const curMetaBefore = (S.get().settingsMeta || {})['schedule.currentSemesterId'];

    S.loadDemoSemester();
    const demoSem = S.currentSemester();
    const dataSigInDemo = S.dataSig();
    const fullSigInDemo = S.fullSig();
    const curMetaInDemo = (S.get().settingsMeta || {})['schedule.currentSemesterId'];
    const coursesInDemo = S.courseList().map((c) => c.name);
    const hasRealInDemo = coursesInDemo.includes('真实高数');

    // 切回真实学期时不应看到演示课程
    S.setCurrentSemester(realSem2.id);
    const coursesInReal = S.courseList().map((c) => c.name);
    const hasDemoInReal = S.courseList().some((c) => c.isDemo === true);

    // 再次从 realSem2 切入演示学期并删除，应切回 realSem2 而非 realSem1
    S.loadDemoSemester();
    const demoSem2 = S.currentSemester();
    const delRes = S.removeSemester(demoSem2.id);
    const afterDelSem = S.currentSemester();

    ok('E2 演示学期不影响 dataSig/fullSig 与 currentSemesterId 时间戳',
      dataSigBefore === dataSigInDemo && fullSigBefore === fullSigInDemo && curMetaBefore === curMetaInDemo,
      'dataEq=' + (dataSigBefore === dataSigInDemo) + ' fullEq=' + (fullSigBefore === fullSigInDemo) + ' metaEq=' + (curMetaBefore === curMetaInDemo));
    ok('E2b courseList 双向隔离演示与真实课程，删演示学期返回原真实学期',
      !hasRealInDemo && coursesInReal.includes('真实高数') && !hasDemoInReal && delRes.ok && afterDelSem && afterDelSem.id === realSem2.id,
      'after=' + (afterDelSem && afterDelSem.id) + ' expected=' + realSem2.id + ' realSem1=' + realSem1.id + ' demoId=' + (demoSem && demoSem.id));
  }

  // E3: batch() 异常时内存 state 完整回滚
  {
    const { AR } = makeCoreHost();
    const S = AR.Store;
    const beforeEvCount = (S.get().events || []).length;
    let threw = false;
    try {
      S.batch({ category: 'event', title: '测试异常' }, () => {
        S.saveEvent({ title: '半截脏日程', date: '2026-12-29', type: 'other' });
        throw new Error('simulated failure');
      });
    } catch (e) { threw = true; }
    const afterEvCount = (S.get().events || []).length;
    const hasDirty = (S.get().events || []).some((e) => e && e.title === '半截脏日程');
    ok('E3 batch() 内部抛错时内存 state 完整回滚',
      threw && afterEvCount === beforeEvCount && !hasDirty,
      'threw=' + threw + ' before=' + beforeEvCount + ' after=' + afterEvCount);
  }

  // E4: widgetdata.js 遇非法作业 due 不抛错且输出 focus
  {
    const { AR, sb } = makeCoreHost();
    AR.Store.get().tasks.push({
      id: 'bad_due_hw', text: '非法截止日作业', date: '2026-12-29', due: '2026-02-30',
      done: false, updatedAt: new Date().toISOString()
    });
    AR.Bridge = { syncWidget: () => {} };
    vm.runInContext(fs.readFileSync(path.join(APP_JS, 'widgetdata.js'), 'utf8'), sb, { filename: 'widgetdata.js' });
    const payload = sb.AR.WidgetData.build();
    ok('E4 widgetdata 遇非法作业 due 不清空 focus 且包含该作业',
      !!(payload && payload.focus && Array.isArray(payload.focus.homework) && payload.focus.homework.some((h) => h.id === 'bad_due_hw')),
      'hwCount=' + (payload && payload.focus && payload.focus.homework ? payload.focus.homework.length : -1));
  }

  // E5: reminders.js 在关闭跨学期日程隔离时，切回真实学期不排入演示日程
  {
    const { AR, sb } = makeCoreHost();
    const S = AR.Store;
    const realSem = S.currentSemester();
    S.setSemesterIsolation('events', false);
    const todayK = AR.Util.dateKey(new Date());
    S.saveEvent({
      title: '真实讲座提醒', type: 'lecture', date: todayK, start: '23:00', end: '23:30',
      semesterId: realSem.id
    });
    S.loadDemoSemester();
    S.setCurrentSemester(realSem.id);
    AR.Bridge = { scheduleReminders: () => Promise.resolve('ok') };
    vm.runInContext(fs.readFileSync(path.join(APP_JS, 'reminders.js'), 'utf8'), sb, { filename: 'reminders.js' });
    const builtList = sb.AR.Reminders.buildList ? sb.AR.Reminders.buildList() : (sb.AR.Reminders.preview ? sb.AR.Reminders.preview() : []);
    const serialized = JSON.stringify(builtList || []);
    const leakedDemo = serialized.indexOf('软件工程前沿') >= 0 || serialized.indexOf('宿舍消防安全检查') >= 0;
    ok('E5 reminders 在关闭跨学期日程隔离时切回真实学期不泄漏演示日程',
      !leakedDemo,
      'leakedDemo=' + leakedDemo);
  }

  // E6: mdparse 导入跨日 move 生成 cancel+move 成对记录，经 course-edit 二次改期后原模板日不复活
  {
    const { AR, sb } = makeCoreHost();
    vm.runInContext(fs.readFileSync(path.join(APP_JS, 'mdparse.js'), 'utf8'), sb, { filename: 'mdparse.js' });
    vm.runInContext(fs.readFileSync(path.join(APP_JS, 'course-edit.js'), 'utf8'), sb, { filename: 'course-edit.js' });
    const txt = [
      'Allegro 课表 v1',
      '开学日期：2026-09-07',
      '总周数：16',
      '高等数学｜周一｜1-2｜1-16｜教101｜张老师｜',
      '调课｜高等数学｜2026-09-14｜周三｜3-4｜教202｜调课演示'
    ].join('\n');
    const parsed = sb.AR.MdParse.parse(txt, { weekCount: 16 });
    const ent = sb.AR.MdParse.toEntities(parsed, AR.Store.get(), { mergeMode: 'auto' });
    const hasCancel = ent.overrides.some((o) => o.type === 'cancel' && o.date === '2026-09-14');
    const moveOv = ent.overrides.find((o) => o.type === 'move' && o.date === '2026-09-16' && o.origDate === '2026-09-14' && o.newDate === '2026-09-16');
    sb.AR.MdParse.applyEntities(ent, AR.Store.get());
    const st = AR.Store.get();
    const sem = AR.Store.currentSemester();
    const liveMove = (st.overrides || []).find((o) => !o.deletedAt && o.type === 'move' && o.newDate === '2026-09-16');
    // 将调入 09-16 的课二次改期到 09-18
    const editRes = sb.AR.CourseEdit.editSession({
      courseId: liveMove.courseId,
      blockId: liveMove.blockId,
      overrideId: liveMove.id,
      kind: 'moved-in',
      dateKey: '2026-09-16'
    }, { dateKey: '2026-09-18' });
    const monItems = AR.Schedule.dayItems(AR.Util.parseDateKey('2026-09-14'), sem);
    const wedItems = AR.Schedule.dayItems(AR.Util.parseDateKey('2026-09-16'), sem);
    const friItems = AR.Schedule.dayItems(AR.Util.parseDateKey('2026-09-18'), sem);
    ok('E6 mdparse 导入跨日 move 生成 cancel+move 且二次改期后原模板日不复活',
      hasCancel && !!moveOv && editRes && editRes.ok && monItems.length === 0 && wedItems.length === 0 && friItems.length === 1,
      JSON.stringify({ hasCancel, hasMove: !!moveOv, editOk: editRes && editRes.ok, mon: monItems.length, wed: wedItems.length, fri: friItems.length }));
  }
}

(async () => {
  await runSyncTests();
  runPickerTests();
  runAuditFixTests();
  console.log('\n合计：' + pass + ' 通过 / ' + fail + ' 失败');
  if (bad.length) {
    console.log('失败项：');
    bad.forEach((b) => console.log('  ✗ ' + b));
  }
  process.exitCode = fail ? 1 : 0;
})().catch((e) => {
  console.error('verify-events 异常:', e);
  process.exit(1);
});
