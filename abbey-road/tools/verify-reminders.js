/**
 * verify-reminders.js —— 提醒调度与内容（v0.5.1c）
 *
 * 覆盖：课程提醒（按课提前量）、每日提醒三种形式（汇总/按类型/每条单独）、
 * 任务专属时间点、作业「布置日起每天提醒」、目标量口径、各种开关语义、预览。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP = path.join(__dirname, '..', 'app', 'js');
const CORE = fs.readFileSync(path.join(APP, 'core.js'), 'utf8');
const REM = fs.readFileSync(path.join(APP, 'reminders.js'), 'utf8');

let pass = 0, fail = 0;
const bad = [];
function ok(name, cond, extra) {
  if (cond) { pass++; } else { fail++; bad.push(name + (extra ? ' → ' + extra : '')); }
}

function p2(n) { return n < 10 ? '0' + n : String(n); }
function dateKey(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
function addDays(d, n) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; }
function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function parseDateKey(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) { return null; }
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function makeEnv(opts) {
  opts = opts || {};
  const store = {};
  const sb = {
    console: { log() { }, warn() { }, error() { } },
    Date, JSON, Math, Number, String, Object, Array, Promise, Error, isFinite, parseInt, parseFloat, RegExp,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, btoa, atob,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; }
    }
  };
  sb.window = sb; sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(CORE, sb, { filename: 'core.js' });
  const AR = sb.window.AR;
  AR.Util = { dateKey, addDays, startOfDay, parseDateKey };
  AR.Schedule = {
    dayItems: function () {
      if (opts.noCourses) { return []; }
      return [{ blockId: 'b1', courseId: 'c1', start: '08:00', course: { id: 'c1', name: '高等数学' }, location: { raw: '305' } }];
    }
  };
  AR.Bridge = { hasAndroid: false, hasWebView2: false, notifyNow() { return Promise.resolve('ok'); }, scheduleReminders() { }, cancelReminders() { }, requestNotificationPermission() { return null; } };
  vm.runInContext(REM, sb, { filename: 'reminders.js' });
  const S = AR.Store;
  S.load();
  return { AR, S, R: AR.Reminders, sb, store };
}

const TODAY = new Date();
const BASE_T = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate(), 0, 5, 0);
const KEY_T = dateKey(BASE_T);

function setDaily(env, patch) {
  const st = env.S.get();
  st.settings.notifications.daily = Object.assign({
    enabled: true, times: ['21:00'], mode: 'pending', skipWhenDone: true,
    includeEvents: false, eventReminders: false, weekdaysOnly: false, form: 'summary',
    includeUnplanned: false, maxPerNotify: 3, maxEachItems: 8
  }, patch || {});
  env.S.save(true);
}
function dailyOnly(env) { return env.R.build(BASE_T).filter((x) => x.channel === 'daily'); }
/** 只取「今天」那一天的每日提醒（build 一次排 7 天） */
function todayOnly(env) {
  const from = new Date(BASE_T.getFullYear(), BASE_T.getMonth(), BASE_T.getDate()).getTime();
  const to = from + 86400000;
  return dailyOnly(env).filter((x) => x.atMs >= from && x.atMs < to);
}
function newTask(env, text, goalTarget, unit) {
  const t = env.S.todoUpsert({ text: text, goal: goalTarget ? { target: goalTarget, unit: unit || '' } : null, cadence: { type: 'daily', times: 1 } });
  return (t && t.id) || env.S.todoList()[0].id;
}

/* ══ 1. 总目标口径：无计划按累计量达标，有计划按当期次数 + 累计达标停止 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env);
  const id = env.S.todoUpsert({ text: '背单词', goal: { target: 30, unit: '页' }, cadence: { type: 'unlimited' } }).id;
  env.S.todoAddEntry(id, 12, '');
  const list = todayOnly(env);
  ok('N1 无计划总目标正文分母是目标量：12/30 页', list[0] && /12\/30 页/.test(list[0].text), list[0] && list[0].text);
  ok('N2 未达总目标仍算未完成', list[0] && (list[0].title.indexOf('还有 1 项') >= 0 || list[0].title.indexOf('还差 1 项') >= 0), list[0] && list[0].title);
  env.S.todoAddEntry(id, 18, '');
  const list2 = todayOnly(env);
  ok('N3 累计到 30 后判为彻底达标并停止提醒', list2.length === 0,
    JSON.stringify(list2.map((x) => x.title)));
}

/* ══ 2. 无目标任务：分母 = 当天次数 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'] });
  const id = newTask(env, '跑步', 0);
  ok('N4 没打时显示 0/1', /跑步 0\/1/.test((todayOnly(env)[0] || {}).text || ''), (todayOnly(env)[0] || {}).text);
  env.S.todoAddEntry(id, 1, '');
  ok('N5 打 1 次后不再提醒', todayOnly(env).length === 0);
}

/* ══ 3. 无计划任务默认不通知 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { includeUnplanned: false });
  env.S.todoUpsert({ text: '随手记', cadence: { type: 'unlimited' } });
  ok('N6 includeUnplanned=false → 无计划任务不出现', todayOnly(env).length === 0);
  setDaily(env, { includeUnplanned: true });
  ok('N7 打开后出现', todayOnly(env).length >= 1, '实际 ' + todayOnly(env).length);
}

/* ══ 4. 三种形式 ══ */
{
  const env = makeEnv();
  setDaily(env, { times: ['21:00'], form: 'summary', includeEvents: true });
  newTask(env, '背单词', 30, '页');
  newTask(env, '数学', 3, '题');
  env.S.get().events.push({ id: 'e1', title: '班会', date: KEY_T, start: '10:00' });
  env.S.save(true);
  const sum = todayOnly(env);
  ok('N8 汇总一条：每个时间点只 1 条', sum.length === 1, '实际 ' + sum.length);
  ok('N9 汇总正文含任务与明日课程预告', /背单词/.test(sum[0].text) && /1 节课/.test(sum[0].text), sum[0].text);

  setDaily(env, { times: ['08:00'], form: 'byType', includeEvents: true });
  const byType = todayOnly(env);
  ok('N10 按类型分条：任务 + 课程 + 日程 = 3 条', byType.length === 3, JSON.stringify(byType.map((x) => x.title)));
  ok('N11 不同类型标题不同', new Set(byType.map((x) => x.title)).size === 3);

  setDaily(env, { times: ['21:00'], form: 'each', includeEvents: false });
  const each = todayOnly(env);
  ok('N12 每条单独：2 个任务 = 2 条', each.length === 2, JSON.stringify(each.map((x) => x.title)));
  ok('N13 每条标题是任务名', each.some((x) => x.title === '背单词') && each.some((x) => x.title === '数学'));
}

/* ══ 5. 每条单单独的上限与「还有 N 项」══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'], form: 'each', maxEachItems: 2 });
  for (let i = 0; i < 5; i++) { newTask(env, '任务' + i, 10); }
  const each = todayOnly(env);
  ok('N14 最多 2 条 + 1 条「还有 N 项」', each.length === 3, JSON.stringify(each.map((x) => x.title)));
  ok('N15 汇总条目标题是「还有 3 项任务」', each.some((x) => x.title === '还有 3 项任务'), JSON.stringify(each.map((x) => x.title)));
}

/* ══ 6. maxPerNotify 生效 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'], form: 'summary', maxPerNotify: 2 });
  for (let i = 0; i < 4; i++) { newTask(env, 'T' + i, 10); }
  const line = todayOnly(env)[0].text;
  ok('N16 最多列 2 项且带「等 4 项」', /T\d/.test(line) && /等 4 项/.test(line), line);
}

/* ══ 7. 作业：布置日起每天提醒，直到勾掉（选项 B）══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'], form: 'summary' });
  const yday = dateKey(addDays(BASE_T, -1));
  env.S.get().tasks.push({ id: 'hw1', text: '线性代数作业', date: yday, done: false });
  env.S.save(true);
  const list = todayOnly(env);
  ok('N17 昨天布置、今天还没做 → 今天提醒', list.some((x) => /作业/.test(String(x.text)) || /作业/.test(String(x.title))),
    JSON.stringify(list.map((x) => x.title + '|' + x.text)));
  const tomorrowKey = dateKey(addDays(BASE_T, 1));
  env.S.get().tasks.push({ id: 'hw2', text: '明天的作业', date: tomorrowKey, done: false });
  env.S.save(true);
  const all = todayOnly(env);
  ok('N18 还没布置的作业不提醒', !all.some((x) => String(x.text).indexOf('明天的作业') >= 0),
    JSON.stringify(all.map((x) => x.text)));
  const hw = env.S.get().tasks.filter((x) => x.id === 'hw1')[0];
  hw.done = true;
  env.S.save(true);
  ok('N19 勾掉后不再提醒', !todayOnly(env).some((x) => String(x.text).indexOf('线性代数作业') >= 0),
    JSON.stringify(todayOnly(env).map((x) => x.text)));
  setDaily(env, { times: ['08:00', '21:00'], form: 'each' });
  hw.done = false; env.S.save(true);
  const eachHw = todayOnly(env).filter((x) => String(x.id).indexOf('hw-hw1') === 0);
  ok('N20 each 形式里作业当天只出现一次（第一个时间点）', eachHw.length === 1, JSON.stringify(eachHw.map((x) => x.atMs)));
}

/* ══ 8. 开关语义 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'], mode: 'always', skipWhenDone: true });
  const id = newTask(env, '唯一任务', 0);
  env.S.todoAddEntry(id, 1, '');
  ok('N21 mode=always：完成也提醒', todayOnly(env).length === 1);
  ok('N22 标题变「今日待办已全部完成」', todayOnly(env)[0] && /全部完成|都完成了/.test(todayOnly(env)[0].title), todayOnly(env)[0] && todayOnly(env)[0].title);

  setDaily(env, { times: ['21:00'], mode: 'pending', skipWhenDone: true });
  ok('N23 mode=pending + skipWhenDone：完成就不发', todayOnly(env).length === 0);
}
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'], weekdaysOnly: true });
  newTask(env, 'X', 1);
  const list = todayOnly(env);
  const weekendHit = list.some((x) => {
    const d = new Date(x.atMs);
    return d.getDay() === 0 || d.getDay() === 6;
  });
  /**
   * 用例本身依赖「今天是工作日还是周末」：只统计**今天**的通知，
   * 周末本来就该 0 条。以前固定写 list.length > 0，周末跑就会误报。
   */
  const wd = TODAY.getDay();
  const expectN = (wd === 0 || wd === 6) ? 0 : 1;
  ok('N24 weekdaysOnly：周末不发', !weekendHit && list.length === expectN,
    '条数 ' + list.length + '，期望 ' + expectN + '（今天 ' + wd + '）');
}

/* ══ 9. 课程提前量 / 关闭某课 ══ */
{
  const env = makeEnv();
  env.S.get().settings.notifications.enabled = true;
  env.S.get().settings.notifications.defaultOffset = 15;
  env.S.save(true);
  let c = env.R.build(BASE_T).filter((x) => x.channel === 'class');
  const startMs = new Date(BASE_T.getFullYear(), BASE_T.getMonth(), BASE_T.getDate(), 8, 0, 0, 0).getTime();
  ok('N25 课前提醒默认提前 15 分', c[0] && c[0].atMs === startMs - 15 * 60000, c[0] && (startMs - c[0].atMs) / 60000);
  env.S.notifOverrides().courses['c1'] = { leadMin: 30 };
  env.S.save(true);
  c = env.R.build(BASE_T).filter((x) => x.channel === 'class');
  ok('N26 课程覆盖 30 分', c[0] && c[0].atMs === startMs - 30 * 60000);
  env.S.notifOverrides().courses['c1'] = { leadMin: -1 };
  env.S.save(true);
  ok('N27 leadMin=-1 → 该课不排', env.R.build(BASE_T).filter((x) => x.channel === 'class').length === 0);
}

/* ══ 10. 任务专属时间点 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: [], form: 'summary' });
  const id = newTask(env, '背单词', 30, '页');
  env.S.notifOverrides().tasks[id] = { times: ['09:00'], mute: false, onlyWhenPending: true };
  env.S.save(true);
  const own = dailyOnly(env);
  ok('N28 专属时间点产生条目', own.length >= 1, '实际 ' + own.length);
  ok('N29 标题是任务名、正文带进度', own[0].title === '背单词' && /0\/30 页/.test(own[0].text), own[0].title + '|' + own[0].text);
  env.S.notifOverrides().tasks[id] = { times: ['09:00'], mute: true, onlyWhenPending: true };
  env.S.save(true);
  ok('N30 mute 后不再出现', dailyOnly(env).length === 0);
}

/* ══ 11. 预览 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'], form: 'byType' });
  newTask(env, '背单词', 30, '页');
  const pv = env.R.preview(BASE_T.getTime());
  ok('N31 preview 返回同一时刻的条目', Array.isArray(pv) && pv.length === 1, JSON.stringify(pv && pv.length));
  ok('N32 preview 条目形状正确', pv[0] && pv[0].title && typeof pv[0].atMs === 'number' && pv[0].text !== undefined);
}

/* ══ 12. Batch 2 (B2-T-05): everyN 休息日不误报 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'], form: 'summary' });
  const twoDaysAgo = addDays(BASE_T, -2);
  const tEveryN = env.S.todoUpsert({
    text: '三天一练',
    cadence: { type: 'everyN', intervalDays: 3, times: 1 },
    goal: { target: 20, unit: '分' }
  });
  tEveryN.createdAt = new Date(twoDaysAgo.getFullYear(), twoDaysAgo.getMonth(), twoDaysAgo.getDate(), 9, 0, 0).toISOString();
  env.S.save(true);
  ok('N33 everyN 非间隔日（休息日）不产生虚构 pending 提醒', todayOnly(env).length === 0,
    JSON.stringify(todayOnly(env)));
}

/* ══ 13. Batch 2 (B2-T-05): hasOwnTimes 在 each/summary 中不污染剩余计数与空汇总 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'], form: 'each', maxEachItems: 1 });
  const shared1 = newTask(env, '公共任务1', 0);
  const own1 = newTask(env, '专属任务1', 0);
  const own2 = newTask(env, '专属任务2', 0);
  env.S.notifOverrides().tasks[own1] = { times: ['09:00'], mute: false, onlyWhenPending: true };
  env.S.notifOverrides().tasks[own2] = { times: ['10:00'], mute: false, onlyWhenPending: true };
  env.S.save(true);
  const eachList = todayOnly(env);
  ok('N34 each 模式有剩余提示时，rest 不把 hasOwnTimes 任务算进去',
    eachList.some((x) => x.id.indexOf('task-' + shared1 + '-') === 0)
    && !eachList.some((x) => /-more$/.test(String(x.id)) || String(x.title).indexOf('还有') >= 0),
    JSON.stringify(eachList));

  /* 全是 hasOwnTimes 且没有公共待办 → summary 不应发空正文汇总 */
  const env2 = makeEnv({ noCourses: true });
  setDaily(env2, { times: ['21:00'], form: 'summary' });
  const o1 = newTask(env2, '仅专属A', 0);
  const o2 = newTask(env2, '仅专属B', 0);
  env2.S.notifOverrides().tasks[o1] = { times: ['09:00'], mute: false, onlyWhenPending: true };
  env2.S.notifOverrides().tasks[o2] = { times: ['10:00'], mute: false, onlyWhenPending: true };
  env2.S.save(true);
  const dailySummary = todayOnly(env2).filter((x) => String(x.id).indexOf('daily-') === 0);
  ok('N35 summary 模式当所有未完成任务都有专属时间时，不发空正文汇总通知',
    dailySummary.length === 0, JSON.stringify(dailySummary));
}

/* ══ 14. Batch 2 (B2-T-05): >300 作业与 >40 任务专属提醒不被原始索引截断 ══ */
{
  const env = makeEnv({ noCourses: true });
  setDaily(env, { times: ['21:00'], form: 'summary' });
  const st = env.S.get();
  const todayK = dateKey(BASE_T);
  for (let i = 0; i < 310; i++) {
    st.tasks.push({ id: 'done_hw_' + i, text: '已完成' + i, date: todayK, done: true });
  }
  st.tasks.push({ id: 'tail_hw', text: '尾部未做作业', date: todayK, done: false });

  for (let j = 0; j < 90; j++) {
    env.S.todoUpsert({ text: '已归档' + j, archived: true, cadence: { type: 'daily', times: 1 } });
  }
  const activeTailId = env.S.todoUpsert({ text: '第91条活跃任务', cadence: { type: 'daily', times: 1 } }).id;
  env.S.notifOverrides().tasks[activeTailId] = { times: ['11:00'], mute: false, onlyWhenPending: true };
  env.S.save(true);

  const builtToday = todayOnly(env);
  ok('N36 assignmentsFor 在 310 条已完成作业之后仍能检出尾部未完成作业',
    builtToday.some((x) => String(x.id) === 'hw-tail_hw' || String(x.text).indexOf('尾部未做作业') >= 0),
    JSON.stringify(builtToday.map((x) => x.id + ':' + x.text)));
  ok('N37 build 在 90 条已归档任务之后仍能为第 91 条活跃任务排专属提醒',
    builtToday.some((x) => String(x.id).indexOf('task-' + activeTailId + '-') === 0),
    JSON.stringify(builtToday.map((x) => x.id)));
}

/* ══ 15. 权限被拒友好友节流提示 & 超大 payload 截断防护 ══ */
async function runAsyncChecks() {
  /* 15a. scheduleReminders 返回 denied / error: permission denied 不再弹原始「提醒排程失败：」且 6h 节流 */
  {
    const env = makeEnv({ noCourses: true });
    setDaily(env, { times: ['21:00'] });
    newTask(env, '测试任务', 1);
    const toasts = [];
    let schedResult = 'denied';
    env.AR.UI = { toast: (m) => toasts.push(String(m)) };
    env.AR.Bridge.platform = () => 'macos';
    env.AR.Bridge.scheduleReminders = () => Promise.resolve(schedResult);
    env.AR.Bridge.requestNotificationPermission = () => Promise.resolve('denied');

    env.R.sync(true);
    await new Promise((r) => setTimeout(r, 20));
    ok('N38 denied 返回值给出友好系统通知权限提示，不弹「提醒排程失败：」',
      toasts.length === 1 && toasts[0].indexOf('系统通知权限未开启') >= 0 && toasts[0].indexOf('提醒排程失败：') < 0,
      JSON.stringify(toasts));

    /* 6 小时冷却期内再次后台 sync 走静默，不再刷屏 */
    schedResult = 'error: permission denied';
    env.R.sync(true);
    await new Promise((r) => setTimeout(r, 20));
    ok('N39 6h 冷却期内后台重复 sync 不重复弹窗',
      toasts.length === 1, JSON.stringify(toasts));

    /* 用户主动调用 enable() 时绕过冷却立即提示 */
    env.R.enable();
    await new Promise((r) => setTimeout(r, 20));
    ok('N40 主动 enable() 绕过 6h 冷却立即提示权限未开启',
      toasts.length === 2 && toasts[1].indexOf('系统通知权限未开启') >= 0 && toasts[1].indexOf('提醒排程失败：') < 0,
      JSON.stringify(toasts));
  }

  /* 15b. 超大提醒列表（UTF-8 > 220KB）会被自动截断到 <= 220KB 再下发 */
  {
    const env = makeEnv({ noCourses: true });
    setDaily(env, { times: ['08:00', '12:00', '16:00', '20:00'], form: 'each', maxEachItems: 80 });
    const bigTitle = '超长任务名称'.repeat(80); // ~1440 bytes UTF-8
    for (let k = 0; k < 40; k++) {
      newTask(env, bigTitle + '-' + k, 1);
    }
    let sentPayload = '';
    env.AR.Bridge.hasAndroid = true;
    env.AR.Bridge.platform = () => 'android';
    env.AR.Bridge.scheduleReminders = (json) => {
      sentPayload = String(json || '');
      return Promise.resolve('ok');
    };
    const rawJson = JSON.stringify(env.R.build(BASE_T));
    const rawBytes = Buffer.byteLength(rawJson, 'utf8');
    env.R.sync(true);
    await new Promise((r) => setTimeout(r, 20));
    const sentBytes = Buffer.byteLength(sentPayload, 'utf8');
    let parsedOk = false;
    try { parsedOk = Array.isArray(JSON.parse(sentPayload)); } catch (e) { }
    ok('N41 原始提醒列表超过 220KB 时自动截断为有效 JSON 且 <= 220KB',
      rawBytes > 220 * 1024 && parsedOk && sentBytes > 0 && sentBytes <= 220 * 1024,
      'rawBytes=' + rawBytes + ' sentBytes=' + sentBytes);
  }
}

runAsyncChecks().then(() => {
  /* ══ 16. 审计修复回归用例（P1-8/9/10/11/12 + 跨天/长期/weekly） ══ */
  {
    // N42 总开关全关时 build() 不输出日程/考试
    const env = makeEnv({ noCourses: true });
    env.S.get().settings.notifications.enabled = false;
    env.S.get().settings.notifications.daily = { enabled: false, times: ['21:00'], eventReminders: true };
    env.S.get().events.push({ id: 'ev_off', title: '闭关考试', date: KEY_T, start: '14:00', type: 'exam' });
    env.S.save(true);
    ok('N42 总开关全关时不排日程与考试提醒', env.R.build(BASE_T).length === 0, JSON.stringify(env.R.build(BASE_T)));
  }

  {
    // N43 taskown 受夜间免打扰约束 + 无计划但近期截止放行
    const env = makeEnv({ noCourses: true });
    setDaily(env, { times: [], quietEnabled: true, quietStart: '23:00', quietEnd: '07:30', quietPierce: false, includeUnplanned: false });
    const tQuiet = env.S.todoUpsert({ text: '深夜任务', cadence: { type: 'daily', times: 1 } });
    env.S.notifOverrides().tasks[tQuiet.id] = { times: ['23:30'], mute: false, onlyWhenPending: true };
    const tDue = env.S.todoUpsert({ text: '临期无计划', due: KEY_T, cadence: { type: 'unlimited' } });
    env.S.notifOverrides().tasks[tDue.id] = { times: ['10:00'], mute: false, onlyWhenPending: true };
    env.S.save(true);
    const list = todayOnly(env);
    ok('N43 taskown 遵守夜间免打扰，且无计划但今日截止任务可触发',
      !list.some((x) => x.id.indexOf(tQuiet.id) >= 0) && list.some((x) => x.id.indexOf(tDue.id) >= 0),
      JSON.stringify(list.map((x) => x.id)));
  }

  {
    // N44 each 模式第 1 时间点在静默时段内，作业顺延至第 2 个有效槽
    const env = makeEnv({ noCourses: true });
    setDaily(env, { times: ['06:00', '10:00'], form: 'each', quietEnabled: true, quietStart: '23:00', quietEnd: '07:30', weekdaysOnly: false });
    env.S.get().tasks.push({ id: 'hw_shift', text: '顺延作业', date: KEY_T, done: false });
    env.S.save(true);
    const list = todayOnly(env).filter((x) => String(x.id).indexOf('hw-hw_shift') === 0);
    const h = list.length ? new Date(list[0].atMs).getHours() : -1;
    ok('N44 each 模式首槽被静默时作业顺延至下一有效槽', list.length === 1 && h === 10, 'len=' + list.length + ' h=' + h);
  }

  {
    // N45 weekdaysOnly 在周末约束 each/byType 作业，但不拦周末考试
    const env = makeEnv({ noCourses: true });
    const sat = new Date(2027, 0, 2, 0, 5, 0); // 周六
    const satKey = dateKey(sat);
    setDaily(env, { times: ['10:00'], form: 'byType', weekdaysOnly: true, eventReminders: true });
    env.S.get().tasks.push({ id: 'hw_wk', text: '周末作业', date: satKey, done: false });
    env.S.get().events.push({ id: 'ex_wk', title: '周末考试', date: satKey, start: '14:00', type: 'exam' });
    env.S.save(true);
    const all = env.R.build(sat);
    const satEnd = new Date(2027, 0, 2, 23, 59, 59).getTime();
    const satItems = all.filter((x) => x.atMs >= sat.getTime() && x.atMs <= satEnd);
    ok('N45 weekdaysOnly 周末屏蔽作业汇总但保留周末考试',
      !satItems.some((x) => x.id.indexOf('-a') > 0) && satItems.some((x) => x.id.indexOf('ev-ex_wk-') === 0),
      JSON.stringify(satItems.map((x) => x.id)));
  }

  {
    // N46 长期量化任务累计进度 & weekly 单位为「次」
    const env = makeEnv({ noCourses: true });
    setDaily(env, { times: ['08:30'], form: 'summary' });
    const paper = env.S.todoUpsert({ text: '课程论文', cadence: { type: 'unlimited' }, goal: { target: 5000, unit: '字' } });
    const yKey = dateKey(addDays(BASE_T, -1));
    env.S.todoAddEntry(paper.id, 1000, '', { k: yKey, at: new Date(addDays(BASE_T, -1).getTime() + 9 * 3600000) });
    const run = env.S.todoUpsert({ text: '校园跑', cadence: { type: 'weekly', times: 3 }, goal: { target: 3, unit: '公里' } });
    env.S.todoAddEntry(run.id, 1, '', { k: KEY_T });
    env.S.save(true);
    const paperLine = env.R.taskLine(env.S.todoById(paper.id), BASE_T);
    const runLine = env.R.taskLine(env.S.todoById(run.id), BASE_T);
    ok('N46 长期量化任务保留累计进度且 weekly 当期使用「次」并附带累计目标',
      /1000\/5000 字/.test(paperLine) && /累计/.test(paperLine) && /本周 1\/3 次/.test(runLine) && /累计 1\/3 公里/.test(runLine),
      paperLine + ' || ' + runLine);
  }

  {
    // N47 跨天 endDate 日程连续多日出现
    const env = makeEnv({ noCourses: true });
    setDaily(env, { times: [], eventReminders: true });
    const d1 = dateKey(addDays(BASE_T, 1));
    const d3 = dateKey(addDays(BASE_T, 3));
    env.S.get().events.push({ id: 'hack', title: '黑客松', date: d1, endDate: d3, start: '09:00', type: 'event' });
    env.S.save(true);
    const evs = env.R.build(BASE_T).filter((x) => String(x.id).indexOf('ev-hack-') === 0);
    ok('N47 跨 3 天日程连续生成 3 条每日提醒', evs.length === 3, JSON.stringify(evs.map((x) => x.id)));
  }

  {
    // N48 upcomingImportant 统一不限天数纳入逾期项（最多 8 条逾期、总上限 16），且明天考试排首位不被挤掉
    const env = makeEnv({ noCourses: true });
    const st = env.S.get();
    st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { radarDays: 30 });
    for (let i = 0; i < 15; i++) {
      st.tasks.push({ id: 'old_hw_' + i, text: '陈年作业' + i, date: dateKey(addDays(BASE_T, -25)), due: dateKey(addDays(BASE_T, -20)), done: false });
    }
    st.tasks.push({ id: 'recent_hw', text: '近期逾期作业', date: dateKey(addDays(BASE_T, -5)), due: dateKey(addDays(BASE_T, -2)), done: false });
    st.events.push({ id: 'tmr_exam', title: '高数期末', date: dateKey(addDays(BASE_T, 1)), start: '09:00', type: 'exam' });
    env.S.save(true);
    const imp = env.R.upcomingImportant(BASE_T);
    const overCount = imp.filter((x) => x.overdue).length;
    ok('N48 30 天雷达不限天数纳入逾期（最多 8 条、总上限 16）且明天考试排首位不被挤掉',
      imp.length > 0 && imp.length <= 16 && overCount === 8 && imp[0].id === 'tmr_exam'
      && imp.some((x) => x.id === 'recent_hw' && x.overdue === true)
      && imp.some((x) => String(x.id).indexOf('old_hw_') === 0 && x.overdue === true),
      JSON.stringify({ len: imp.length, overCount, ids: imp.map((x) => x.id + ':' + x.daysLeft) }));
  }

  {
    // N49 clearSkipLedger 不清空 FIRED_KEY，且 skipItem 支持批量跳过合并子键
    const env = makeEnv({ noCourses: true });
    env.store['allegro.reminders.fired.v1'] = JSON.stringify({ keepme: Date.now() });
    env.R.skipItem({ _mergedKeys: [{ sourceKey: 'm1', eventAtMs: BASE_T.getTime() }, { sourceKey: 'm2', eventAtMs: BASE_T.getTime() }] }, '已跳过');
    env.R.clearSkipLedger();
    ok('N49 clearSkipLedger 仅清跳过账本，保留 FIRED_KEY',
      !!env.store['allegro.reminders.fired.v1'] && !env.store['allegro.reminders.ledger.v1'],
      JSON.stringify({ fired: env.store['allegro.reminders.fired.v1'], ledger: env.store['allegro.reminders.ledger.v1'] }));
  }

  {
    // N50 普通日程独立提醒正常触发且 scheduleReminders 序列化剥离内部字段
    const env = makeEnv({ noCourses: true });
    setDaily(env, { times: [], eventReminders: true });
    const keyTmr = dateKey(addDays(BASE_T, 1));
    env.S.get().events.push({ id: 'ev_norm', title: '班会', date: keyTmr, start: '10:00', type: 'event' });
    env.S.save(true);
    let sentArr = [];
    env.AR.Bridge.hasAndroid = true;
    env.AR.Bridge.platform = () => 'android';
    env.AR.Bridge.scheduleReminders = (json) => {
      try { sentArr = JSON.parse(String(json || '[]')); } catch (e) { sentArr = []; }
      return Promise.resolve('ok');
    };
    const evList = env.R.build(BASE_T).filter((x) => x.id === 'ev-ev_norm-' + keyTmr);
    env.R.sync(true);
    const leaked = sentArr.some((x) => x && ('_fromAi' in x || 'eventStartMs' in x || '_mergedKeys' in x));
    const hasSourceKey = sentArr.length >= 1 && ('sourceKey' in sentArr[0]);
    ok('N50 普通日程生成 30 分钟前独立提醒且下发 payload 透传 sourceKey 并剥离内部字段',
      evList.length === 1 && /30 分钟后 · 班会/.test(evList[0].title) && hasSourceKey && !leaked,
      JSON.stringify({ evList, sentKeys: sentArr[0] && Object.keys(sentArr[0]) }));
  }

  /* ══ 17. Q1–Q5 回归：总目标达标停止、AI 缓存实时剔除、新上下文、分层哈希与硬拦截 ══ */
  const n51To57 = (async () => {
    // N51: daily + goal 任务今天打卡 1 次（量 < 总目标）→ 当天停止提醒
    {
      const env = makeEnv({ noCourses: true });
      setDaily(env, { times: ['21:00'], form: 'summary' });
      const id = env.S.todoUpsert({ text: '精读论文', goal: { target: 500, unit: '页' }, cadence: { type: 'daily', times: 1 } }).id;
      ok('N51a 未打卡时 daily+goal 按当期次数提示 0/1 次', todayOnly(env).length === 1 && /0\/1 次/.test(todayOnly(env)[0].text), JSON.stringify(todayOnly(env)));
      env.S.todoAddEntry(id, 10, '');
      ok('N51b daily+goal 打卡 1 次（10/500 页）当天即停止提醒', todayOnly(env).length === 0, JSON.stringify(todayOnly(env)));
    }

    // N52: daily / weekly / unlimited + goal 累计达标后，次日/下周/onlyWhenPending=false/30天雷达全部无条件停止
    {
      const env = makeEnv({ noCourses: true });
      setDaily(env, { times: ['21:00'], mode: 'always', skipWhenDone: false });
      const st = env.S.get();
      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { radarDays: 30 });
      const futureDue = dateKey(addDays(BASE_T, 5));
      const dId = env.S.todoUpsert({ text: '每日达标项', due: futureDue, goal: { target: 10, unit: '页' }, cadence: { type: 'daily', times: 1 } }).id;
      const wId = env.S.todoUpsert({ text: '每周达标项', due: futureDue, goal: { target: 10, unit: '次' }, cadence: { type: 'weekly', times: 3 } }).id;
      const uId = env.S.todoUpsert({ text: '累计达标项', due: futureDue, goal: { target: 10, unit: '小时' }, cadence: { type: 'unlimited' } }).id;
      env.S.todoAddEntry(dId, 10, '');
      env.S.todoAddEntry(wId, 10, '');
      env.S.todoAddEntry(uId, 10, '');
      env.S.notifOverrides().tasks[dId] = { times: ['10:00'], mute: false, onlyWhenPending: false };
      env.S.notifOverrides().tasks[wId] = { times: ['11:00'], mute: false, onlyWhenPending: false };
      env.S.notifOverrides().tasks[uId] = { times: ['12:00'], mute: false, onlyWhenPending: false };
      env.S.save(true);
      const tmr = new Date(BASE_T.getFullYear(), BASE_T.getMonth(), BASE_T.getDate() + 1, 0, 5, 0);
      const builtTmr = env.R.build(tmr);
      const imp = env.R.upcomingImportant(BASE_T);
      ok('N52 总目标达标任务在次日/下周/onlyWhenPending=false/mode=always/雷达中全部无条件停止',
        builtTmr.length === 0 && imp.length === 0,
        JSON.stringify({ builtTmr, imp }));
    }

    // N53: effectiveList() 读 AI 缓存时实时剔除刚达标任务、刚勾选作业与刚静音课程
    {
      const env = makeEnv();
      setDaily(env, { times: ['21:00'] });
      const st = env.S.get();
      st.settings.notifications.enabled = true;
      const tId = env.S.todoUpsert({ text: '缓存任务', goal: { target: 5, unit: '页' }, cadence: { type: 'unlimited' } }).id;
      st.tasks.push({ id: 'hw_c', text: '缓存作业', date: KEY_T, done: false });
      env.S.save(true);
      env.AR.Vision = { isTextConfigured: () => true, getConfig: () => ({ model: 'm' }), completeText: () => Promise.resolve('[]') };
      const soon = BASE_T.getTime() + 2 * 3600000;
      env.store['allegro.reminders.aiCache.v1'] = JSON.stringify({
        hash: 'h1',
        generatedAt: BASE_T.getTime(),
        horizonMs: BASE_T.getTime() + 48 * 3600000,
        items: [
          { id: 'ai-t', sourceKey: 'taskown:' + tId + ':' + KEY_T + ':1000', atMs: soon, title: '任务', text: '做任务', channel: 'daily', target: 'task:' + tId },
          { id: 'ai-h', sourceKey: 'hw:hw_c:' + KEY_T, atMs: soon + 60000, title: '作业', text: '做作业', channel: 'daily', target: 'hw:hw_c' },
          { id: 'ai-c', sourceKey: 'course:c1:' + KEY_T + ':b1', atMs: soon + 120000, title: '课程', text: '上课', channel: 'class', target: 'course:c1' },
          { id: 'ai-ok', sourceKey: 'daily-ok', atMs: soon + 180000, title: '保留项', text: '保留', channel: 'daily', target: 'view:today' }
        ]
      });
      // 现在让任务达标、作业勾选、课程静音
      env.S.todoAddEntry(tId, 5, '');
      st.tasks.filter((x) => x.id === 'hw_c')[0].done = true;
      env.S.notifOverrides().courses['c1'] = { leadMin: -1 };
      env.S.save(true);
      const eff = env.R.effectiveList(BASE_T);
      ok('N53 effectiveList 实时剔除刚达标任务/已勾作业/静音课程的 AI 缓存项',
        !eff.some((x) => x.id === 'ai-t' || x.id === 'ai-h' || x.id === 'ai-c') && eff.some((x) => x.id === 'ai-ok'),
        JSON.stringify(eff.map((x) => x.id)));
    }

    // N54 & N55: previewAiContext 内容完整（含静音课占位无备注、跨楼、空档、streak、积压作业、跳过偏好）且 4 个开关可关
    {
      const env = makeEnv({ noCourses: true });
      setDaily(env, { times: ['21:00'], quietEnabled: true, quietStart: '23:00', quietEnd: '07:30' });
      const st = env.S.get();
      st.settings.notifications.enabled = true;
      const sem = env.S.currentSemester();
      sem.name = '春季学期';
      sem.weekCount = 16;
      sem.holidays = [{ date: dateKey(addDays(BASE_T, 2)), name: '校庆放假' }];
      sem.keyDates = [{ id: 'kd1', title: '期中答辩', type: 'midterm', date: dateKey(addDays(BASE_T, 7)) }];
      env.AR.Schedule.weekNumber = () => 6;
      env.AR.Schedule.dayItems = () => [
        { blockId: 'b1', courseId: 'c_loud', start: '08:00', end: '09:35', displayName: '高等数学', location: { raw: '一教101' }, course: { id: 'c_loud', name: '高等数学', note: '带练习册' }, note: '讲第四章' },
        { blockId: 'b2', courseId: 'c_mute', start: '09:50', end: '11:25', displayName: '体育选修', location: { raw: '南操场' }, course: { id: 'c_mute', name: '体育选修', note: '机密体育备注' }, note: '静音课备注' }
      ];
      env.S.notifOverrides().courses['c_mute'] = { leadMin: -1 };
      const tDone = env.S.todoUpsert({ text: '已打卡任务', cadence: { type: 'daily', times: 1 } }).id;
      env.S.todoAddEntry(tDone, 1, '');
      const tStall = env.S.todoUpsert({ text: '断档任务', cadence: { type: 'daily', times: 1 } }).id;
      const oldDay = addDays(BASE_T, -4);
      env.S.todoAddEntry(tStall, 1, '', { k: dateKey(oldDay), at: new Date(oldDay.getTime() + 9 * 3600000) });
      st.tasks.push({ id: 'hw_back', text: '无DDL积压实验', date: dateKey(addDays(BASE_T, -5)), done: false });
      env.R.skipSource('ev:s1', BASE_T.getTime(), '已跳过', '社团例会');
      env.S.save(true);

      const pv = env.R.previewAiContext(BASE_T);
      const p = pv.payload;
      const todaySch = p.context && p.context.schedule && p.context.schedule.today;
      const muteBlock = todaySch && todaySch.busyBlocks.filter((b) => b.muted)[0];
      const hasMuteNote = pv.jsonText.indexOf('机密体育备注') >= 0 || pv.jsonText.indexOf('静音课备注') >= 0;
      const hasLoudNote = pv.jsonText.indexOf('带练习册') >= 0;
      ok('N54 previewAiContext 含学期/全课表(静音占位无备注)/换楼/空档/任务画像/积压作业/跳过偏好',
        p.weekday && p.context.semester.week === 6 && p.context.semester.upcomingHolidays.length === 1 && p.context.semester.upcomingKeyDates.length === 1
        && !!muteBlock && !hasMuteNote && hasLoudNote
        && todaySch.transitions.length === 1 && todaySch.freeGaps.length >= 1
        && p.context.taskProfile.completedToday.some((x) => x.text === '已打卡任务')
        && p.context.taskProfile.activeTasks.some((x) => x.text === '断档任务' && x.stalled === true)
        && p.context.taskProfile.backlogHomework.some((x) => x.id === 'hw_back')
        && p.context.skipFeedback.some((x) => x.title === '社团例会'),
        JSON.stringify({ sem: p.context.semester, todaySch, tp: p.context.taskProfile, sf: p.context.skipFeedback }));

      // N55: 关闭 4 个 ctx* 开关后字段消失
      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), {
        ctxSemester: false, ctxSchedule: false, ctxTaskProfile: false, ctxSkipFeedback: false
      });
      env.S.save(true);
      const pvOff = env.R.previewAiContext(BASE_T);
      ok('N55 关闭全部 ctx* 开关后 context 为空且保留基础 weekday',
        !!pvOff.payload.weekday && Object.keys(pvOff.payload.context || {}).length === 0,
        JSON.stringify(pvOff.payload.context));
    }

    // N56: 分层哈希：skipItem 不变哈希；改备注或开关 ctx* 必变哈希
    {
      const env = makeEnv({ noCourses: true });
      setDaily(env, { times: ['21:00'] });
      const st = env.S.get();
      let curNote = '原备注';
      st.settings.notifications.enabled = true;
      env.AR.Schedule.dayItems = () => [{ blockId: 'b1', courseId: 'c1', start: '08:00', end: '09:35', displayName: '线代', location: { raw: 'A101' }, course: { id: 'c1', name: '线代', note: curNote } }];
      const hashes = [];
      env.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: () => Promise.resolve(JSON.stringify([{ sourceKey: 'daily-' + KEY_T + '-2100', at: KEY_T + ' 21:00', channel: 'daily', title: '晚间', text: '测试', target: 'view:today' }]))
      };
      await env.R.refreshAi({ force: true });
      hashes.push(JSON.parse(env.store['allegro.reminders.aiCache.v1']).hash);

      // 跳过反馈变化不应使哈希失效（缓存命中 cached:true）
      env.R.skipSource('skip:test', BASE_T.getTime(), '已跳过', '测试项');
      const rSkip = await env.R.refreshAi({ force: false });
      ok('N56a 调用 skipSource 不触发哈希失效（命中缓存）', rSkip.ok && rSkip.cached === true, JSON.stringify(rSkip));

      // 修改课程备注应触发哈希变化
      curNote = '带计算器';
      const rNote = await env.R.refreshAi({ force: false });
      hashes.push(JSON.parse(env.store['allegro.reminders.aiCache.v1']).hash);
      ok('N56b 修改课程备注触发哈希变化并刷新', rNote.ok && !rNote.cached && hashes[0] !== hashes[1], JSON.stringify({ rNote, hashes }));
    }

    // N57: 客户端硬拦截（丢弃静音课/已达标任务/伪造 class 假课；full 不设主动上限、撞课顺延 +5m；anchor 拦主动新增；force:true 合并当前缓存进 recentCopy）
    {
      const env = makeEnv({ noCourses: true });
      const tomKey = dateKey(addDays(new Date(), 1));
      setDaily(env, { times: ['21:00'], quietEnabled: true, quietStart: '23:00', quietEnd: '07:30' });
      const st = env.S.get();
      st.settings.notifications.enabled = true;
      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'full', freedom: 'standard', tone: 'warm' });
      const defFreedom = env.S.notifSmart().freedom;
      env.AR.Schedule.dayItems = () => [{ blockId: 'bm', courseId: 'c_mute', start: '14:00', end: '15:30', displayName: '静音课', location: { raw: '操场' }, course: { id: 'c_mute', name: '静音课' } }];
      env.S.notifOverrides().courses['c_mute'] = { leadMin: -1 };
      const doneId = env.S.todoUpsert({ text: '已满任务', goal: { target: 2, unit: '次' }, cadence: { type: 'unlimited' } }).id;
      env.S.todoAddEntry(doneId, 2, '');
      env.S.save(true);
      let seenTemps = [];
      let seenPayloads = [];
      env.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: (_sys, userJson, _img, opts) => {
          seenTemps.push(opts && opts.temperature);
          seenPayloads.push(JSON.parse(userJson));
          return Promise.resolve(JSON.stringify([
            { sourceKey: 'course:c_mute:' + tomKey + ':bm', at: tomKey + ' 13:45', channel: 'class', title: '静音课', text: '不该出现', target: 'course:c_mute' },
            { sourceKey: 'course:fake_halluc:' + tomKey + ':x', at: tomKey + ' 09:00', channel: 'class', title: '伪造假课', text: '不在nearItems中应拦截', target: 'course:fake_halluc' },
            { sourceKey: 'taskown:' + doneId + ':' + tomKey + ':1000', at: tomKey + ' 10:00', channel: 'daily', title: '已满', text: '不该出现', target: 'task:' + doneId },
            { sourceKey: 'proactive-1', at: tomKey + ' 14:30', channel: 'daily', title: '撞课主动1', text: '应顺延至15:35', target: 'view:today' },
            { sourceKey: 'proactive-2', at: tomKey + ' 16:00', channel: 'daily', title: '主动2', text: '不设上限应放行', target: 'view:today' },
            { sourceKey: 'proactive-3', at: tomKey + ' 17:00', channel: 'daily', title: '主动3', text: '不设上限也应放行', target: 'view:today' }
          ]));
        }
      };
      const res = await env.R.refreshAi({ force: true });
      const items = JSON.parse(env.store['allegro.reminders.aiCache.v1'] || '{"items":[]}').items;
      const p1 = items.filter((x) => x.sourceKey === 'proactive-1')[0];
      const p1Date = p1 ? new Date(p1.atMs) : null;
      ok('N57a 客户端硬拦截：丢弃静音/已达标/伪造class、warm温度0.60、full不设主动上限且撞课顺延至 15:35',
        defFreedom === 'standard' && seenTemps[0] === 0.60
        && res.ok && items.length === 3 && !!p1 && p1Date.getHours() === 15 && p1Date.getMinutes() === 35
        && !items.some((x) => x.sourceKey === 'course:fake_halluc:' + tomKey + ':x'),
        JSON.stringify({ defFreedom, seenTemps, res, items }));

      // 再次 force:true（「换种说法」）应把当前缓存前几条临时并入 recentCopy
      await env.R.refreshAi({ force: true });
      const secondRecent = (seenPayloads[1] && seenPayloads[1].recentCopy) || [];
      // anchor 模式仍拦截主动新增
      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'anchor' });
      await env.R.refreshAi({ force: true });
      const itemsAnchor = JSON.parse(env.store['allegro.reminders.aiCache.v1'] || '{"items":[]}').items;
      ok('N57b 换种说法临时注入当前文案至 recentCopy 且 anchor 模式仍拦截主动新增',
        secondRecent.some((x) => x.title === '撞课主动1') && itemsAnchor.length === 0,
        JSON.stringify({ secondRecent, anchorLen: itemsAnchor.length }));
    }

    // N58: 4 处补传上下文（typeLabel+star、allDayEvents过滤静音项、courseName、periodProgress）与 freedom 反映在 prompt/payload
    {
      const env = makeEnv({ noCourses: true });
      setDaily(env, { times: ['18:00'], form: 'byType', includeEvents: true, eventReminders: true });
      const st = env.S.get();
      st.settings.notifications.enabled = true;
      st.types = st.types || [];
      st.types.push({ key: 'club_custom', label: '社团', hex: '#3399ff', mark: '社' });
      st.courses = st.courses || [];
      st.courses.push({ id: 'c_math', name: '高等数学', colorKey: 'blue', teacherIds: [] });
      st.events = [
        { id: 'ev_timed', title: '乐队排练', type: 'club_custom', date: KEY_T, start: '19:00', end: '20:30', star: true },
        { id: 'ev_allday', title: '运动会报名截止', type: 'club_custom', date: KEY_T, star: true, note: '填表交团支书' },
        { id: 'ev_allday_mute', title: '静音全天项', type: 'club_custom', date: KEY_T, note: '绝不可传入' }
      ];
      env.S.notifOverrides().events['ev_allday_mute'] = { leadMin: -1 };
      st.tasks = [
        { id: 'hw_due', text: '第三章习题', courseId: 'c_math', date: KEY_T, due: KEY_T, done: false },
        { id: 'hw_old', text: '第四章预习', courseId: 'c_math', date: '2026-12-01', due: '', done: false }
      ];
      const wkTodo = env.S.todoUpsert({ text: '跑步锻炼', cadence: { type: 'weekly', times: 3 } });
      env.S.todoAddEntry(wkTodo.id, 1, '');
      env.S.save(true);

      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'full', freedom: 'standard' });
      const prevStd = env.R.previewAiContext(BASE_T);
      const sch = prevStd.payload.context.schedule.today;
      const evTimed = (sch.busyBlocks || []).filter((x) => x.name === '乐队排练')[0];
      const evAll = (sch.allDayEvents || []).filter((x) => x.title === '运动会报名截止')[0];
      const evAllMute = (sch.allDayEvents || []).filter((x) => x.title === '静音全天项')[0];
      const impEv = (prevStd.payload.importantItems || []).filter((x) => x.id === 'ev_timed')[0];
      const impHw = (prevStd.payload.importantItems || []).filter((x) => x.id === 'hw_due')[0];
      const backHw = (prevStd.payload.context.taskProfile.backlogHomework || []).filter((x) => x.id === 'hw_old')[0];
      const actTk = (prevStd.payload.context.taskProfile.activeTasks || []).filter((x) => x.id === wkTodo.id)[0];

      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'full', freedom: 'free' });
      const prevFree = env.R.previewAiContext(BASE_T);

      ok('N58 补传 typeLabel+star/allDayEvents(过滤静音)/courseName/periodProgress 且 freedom 反映在 prompt 与 payload',
        !!evTimed && evTimed.typeLabel === '社团' && evTimed.star === true
        && !!evAll && evAll.typeLabel === '社团' && evAll.star === true
        && !evAllMute && prevStd.jsonText.indexOf('静音全天项') < 0
        && (sch.notes || []).some((n) => n.name === '运动会报名截止' && n.note === '填表交团支书')
        && !!impEv && impEv.typeLabel === '社团' && impEv.star === true
        && !!impHw && impHw.courseName === '高等数学'
        && !!backHw && backHw.courseName === '高等数学'
        && !!actTk && /本周 1\/3 次/.test(actTk.periodProgress)
        && prevStd.payload.freedom === 'standard' && prevStd.payload.proactiveLimit === undefined
        && prevStd.systemPrompt.indexOf('标准档') >= 0 && prevStd.systemPrompt.indexOf('不设固定主动新增上限') >= 0
        && prevFree.payload.freedom === 'free'
        && prevFree.systemPrompt.indexOf('自由档') >= 0 && prevFree.systemPrompt.indexOf('不设固定主动新增上限') >= 0,
        JSON.stringify({ evTimed, evAll, evAllMute, impEv, impHw, backHw, actTk }));
    }

    // N59: 当天全天日程过 08:30 自动补入并避开正在上的课、byType 仅过滤已结束课表、ongoingNow 防幻觉
    {
      const env = makeEnv({ noCourses: true });
      const midDay = new Date(BASE_T.getFullYear(), BASE_T.getMonth(), BASE_T.getDate(), 14, 51, 0);
      setDaily(env, { times: ['18:00', '22:00'], form: 'byType', includeEvents: true, eventReminders: true, quietEnabled: true, quietStart: '00:00', quietEnd: '07:00' });
      const st = env.S.get();
      st.settings.notifications.enabled = true;
      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'full', freedom: 'standard' });
      env.AR.Schedule.dayItems = (day) => {
        if (day.getDate() !== midDay.getDate()) { return []; }
        return [
          { blockId: 'b1', courseId: 'c1', start: '08:00', end: '09:35', displayName: '英语口语', location: { raw: '210' }, course: { id: 'c1', name: '英语口语' } },
          { blockId: 'b2', courseId: 'c2', start: '13:30', end: '15:55', displayName: '大学物理B1', location: { raw: '102' }, course: { id: 'c2', name: '大学物理B1' } }
        ];
      };
      st.events = [
        { id: 'ev_pen', title: '钢笔上墨', date: KEY_T, type: 'other' },
        { id: 'ev_lib', title: '图书馆4-620', date: KEY_T, start: '19:00', end: '21:00', type: 'other' }
      ];
      env.S.save(true);
      const list = env.R.build(midDay);
      const pen = list.filter((x) => x.sourceKey === 'event:ev_pen:' + KEY_T)[0];
      const penD = pen ? new Date(pen.atMs) : null;
      const cls1800 = list.filter((x) => x.sourceKey === 'daily-' + KEY_T + '-1800-c');
      const ev1800 = list.filter((x) => x.sourceKey === 'daily-' + KEY_T + '-1800-e');
      const prev = env.R.previewAiContext(midDay);
      const keys = Object.keys(prev.payload);
      ok('N59 全天日程过 08:30 顺延避课补入、byType 18:00 仅过滤已结束课表、ongoingNow 置底且含防幻觉约束',
        !!pen && penD.getHours() === 16 && penD.getMinutes() === 0
        && cls1800.length === 0 && ev1800.length === 1
        && Array.isArray(prev.payload.ongoingNow) && prev.payload.ongoingNow.length === 1 && prev.payload.ongoingNow[0].name === '大学物理B1'
        && keys.indexOf('ongoingNow') > keys.indexOf('nearItems')
        && prev.systemPrompt.indexOf('ongoingNow') >= 0
        && prev.systemPrompt.indexOf('不可整批删光') >= 0,
        JSON.stringify({ penAt: penD && (penD.getHours() + ':' + penD.getMinutes()), cls1800: cls1800.length, ev1800: ev1800.length, ongoingNow: prev.payload.ongoingNow }));
    }

    // N60: 子代理审计修复回归（upcomingImportant/daySnapshot/ongoingNow 过滤静音与 scope*、关闭总开关 effectiveList 为空、each 周目标文案）
    {
      const env = makeEnv({ noCourses: true });
      const midDay = new Date(BASE_T.getFullYear(), BASE_T.getMonth(), BASE_T.getDate(), 14, 10, 0);
      setDaily(env, { times: ['08:00', '18:00'], form: 'byType', includeEvents: true, eventReminders: true, quietEnabled: true, quietStart: '00:00', quietEnd: '07:00' });
      const st = env.S.get();
      st.settings.notifications.enabled = true;
      st.courses = [
        { id: 'c_ok', name: '高数', colorKey: 'blue', teacherIds: [] },
        { id: 'c_m', name: '静音体育', colorKey: 'gray', teacherIds: [] }
      ];
      env.AR.Schedule.dayItems = (day) => {
        if (day.getDate() !== midDay.getDate()) { return []; }
        return [
          { blockId: 'b_m', courseId: 'c_m', start: '14:00', end: '15:30', displayName: '静音体育', location: { raw: '操场' }, course: st.courses[1] },
          { blockId: 'b_ok', courseId: 'c_ok', start: '19:00', end: '20:30', displayName: '高数', location: { raw: '101' }, course: st.courses[0] }
        ];
      };
      env.S.notifOverrides().courses['c_m'] = { leadMin: -1 };
      st.events = [
        { id: 'ev_imp_m', title: '静音考试', type: 'exam', date: KEY_T, start: '14:00', end: '16:00', star: true },
        { id: 'ev_imp_ok', title: '正常考试', type: 'exam', date: KEY_T, start: '19:00', end: '21:00', star: true }
      ];
      env.S.notifOverrides().events['ev_imp_m'] = { leadMin: -1 };
      const tdMute = env.S.todoUpsert({ text: '静音目标任务', goal: { target: 10, unit: '次' }, cadence: { type: 'unlimited' } });
      env.S.notifOverrides().tasks[tdMute.id] = { mute: true };
      const tdWk = env.S.todoUpsert({ text: '每周阅读', cadence: { type: 'weekly', times: 3 } });
      env.S.todoAddEntry(tdWk.id, 1, '');
      env.S.save(true);

      const imp = env.R.upcomingImportant(midDay);
      const prev = env.R.previewAiContext(midDay);
      const cls18 = env.R.build(midDay).filter((x) => x.sourceKey === 'daily-' + KEY_T + '-1800-c');
      setDaily(env, { times: ['18:00'], form: 'each', includeEvents: false });
      const wkItem = env.R.build(midDay).filter((x) => x.target === 'task:' + tdWk.id)[0];

      // 关闭总开关后 effectiveList 返回空
      st.settings.notifications.enabled = false;
      st.settings.notifications.daily.enabled = false;
      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { aiEnabled: true });
      env.S.save(true);
      env.store['allegro.reminders.aiCache.v1'] = JSON.stringify({ generatedAt: Date.now(), items: [{ id: 'stale', atMs: Date.now() + 60000, title: '旧缓存', text: '', channel: 'daily' }] });
      const offList = env.R.effectiveList(midDay);

      ok('N60 upcomingImportant/daySnapshot/ongoingNow 全量过滤静音项、each 周目标标「本周」、关闭总开关 effectiveList 返回空',
        !imp.some((x) => x.id === 'ev_imp_m' || x.id === tdMute.id)
        && imp.some((x) => x.id === 'ev_imp_ok')
        && (prev.payload.ongoingNow || []).length === 0
        && cls18.length === 1 && cls18[0].text.indexOf('静音体育') < 0
        && !!wkItem && /本周 1\/3 次/.test(wkItem.text)
        && offList.length === 0,
        JSON.stringify({ impIds: imp.map((x) => x.id), ongoingNow: prev.payload.ongoingNow, cls18, wkText: wkItem && wkItem.text, offLen: offList.length }));
    }

    // N61: System Prompt 精简与按模式裁剪 + natural/warm soul.md 去冲突
    {
      const env = makeEnv({ noCourses: true });
      setDaily(env, { times: ['18:00'], form: 'byType', includeEvents: true, eventReminders: true });
      const st = env.S.get();
      st.settings.notifications.enabled = true;
      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'anchor', freedom: 'standard', tone: 'natural', soulMd: '' });
      env.S.save(true);
      const pvAnchor = env.R.previewAiContext(BASE_T);

      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'full', freedom: 'standard', tone: 'natural', soulMd: '' });
      env.S.save(true);
      const pvStd = env.R.previewAiContext(BASE_T);

      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'full', freedom: 'free', tone: 'warm', soulMd: '' });
      env.S.save(true);
      const pvFree = env.R.previewAiContext(BASE_T);

      ok('N61 Prompt 按模式裁剪、置顶 sourceKey 铁律、natural/warm soul.md 去除擅自跳过冲突',
        pvAnchor.systemPrompt.indexOf('sourceKey 铁律') >= 0
        && pvAnchor.systemPrompt.indexOf('自由档') < 0 && pvAnchor.systemPrompt.indexOf('标准档') < 0
        && pvStd.systemPrompt.indexOf('标准档') >= 0 && pvStd.systemPrompt.indexOf('自由档') < 0
        && pvStd.systemPrompt.indexOf('直接跳过') < 0
        && pvFree.systemPrompt.indexOf('自由档') >= 0 && pvFree.systemPrompt.indexOf('标准档') < 0
        && pvFree.systemPrompt.indexOf('最多挑一次') < 0,
        JSON.stringify({
          anchorHasKey: pvAnchor.systemPrompt.indexOf('sourceKey 铁律') >= 0,
          stdLen: pvStd.systemPrompt.length,
          freeLen: pvFree.systemPrompt.length
        }));
    }

    // N62: 漏项检测 + 轻量补全（最多 3 轮）+ skipByPref:true 显式跳过 + 报错/超轮本地兜底
    {
      function makePatchEnv() {
        const env = makeEnv({ noCourses: true });
        const tomKey = dateKey(addDays(new Date(), 1));
        setDaily(env, { times: ['18:00'], form: 'each', includeEvents: true, eventReminders: true, quietEnabled: true, quietStart: '00:00', quietEnd: '07:00' });
        const st = env.S.get();
        st.settings.notifications.enabled = true;
        st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'full', freedom: 'standard', tone: 'natural', prefText: 'ev_skip 不要提醒' });
        env.AR.Schedule.dayItems = (day) => {
          if (dateKey(day) !== tomKey) { return []; }
          return [{ blockId: 'b1', courseId: 'c_math', start: '10:00', end: '11:35', displayName: '高数', location: { raw: '101' }, course: { id: 'c_math', name: '高数' } }];
        };
        st.events = [
          { id: 'ev_keep', title: '保留日程', date: tomKey, start: '14:00', end: '15:00', type: 'other' },
          { id: 'ev_skip', title: '跳过日程', date: tomKey, start: '16:00', end: '17:00', type: 'other' }
        ];
        st.tasks = [
          { id: 'hw_m', text: '高数作业', courseId: 'c_math', date: tomKey, due: tomKey, done: false }
        ];
        env.S.save(true);
        return { env, tomKey };
      }

      function mainAckWithoutEvents(envObj, tomKey) {
        const nearMax = Date.now() + 48 * 3600000;
        const out = [{ sourceKey: 'course:c_math:' + tomKey + ':b1', at: tomKey + ' 09:30', channel: 'class', title: '高数', text: '10:00 101', target: 'course:c_math' }];
        const built = envObj.R.build(new Date());
        for (const it of built) {
          if (it.atMs <= nearMax && String(it.sourceKey || '').indexOf('hw:') === 0) {
            const d = new Date(it.atMs);
            const p2 = (n) => (n < 10 ? '0' + n : String(n));
            const atStr = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
            out.push({ sourceKey: it.sourceKey, at: atStr, channel: 'daily', title: '高数作业', text: '记得写', target: it.target });
          }
        }
        return out;
      }

      // 场景 A：第 1 轮补全补回 ev_keep + 显式 skipByPref 跳过 ev_skip
      const a = makePatchEnv();
      let callsA = 0;
      let patchPayloadA = null;
      a.env.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: (_sys, userJson) => {
          callsA++;
          if (callsA === 1) {
            return Promise.resolve(JSON.stringify(mainAckWithoutEvents(a.env, a.tomKey)));
          }
          patchPayloadA = JSON.parse(userJson);
          return Promise.resolve(JSON.stringify([
            { sourceKey: 'event:ev_keep:' + a.tomKey, at: a.tomKey + ' 13:30', channel: 'daily', title: '保留日程', text: '14:00 开始', target: 'event:ev_keep' },
            { sourceKey: 'event:ev_skip:' + a.tomKey, skipByPref: true }
          ]));
        }
      };
      const resA = await a.env.R.refreshAi({ force: true });
      const itemsA = JSON.parse(a.env.store['allegro.reminders.aiCache.v1'] || '{"items":[]}').items;
      const keepA = itemsA.filter((x) => x.sourceKey === 'event:ev_keep:' + a.tomKey)[0];
      const skipA = itemsA.filter((x) => x.sourceKey === 'event:ev_skip:' + a.tomKey)[0];

      // 场景 B：补全第 1 轮报错 → 立即停重试并本地兜底补回
      const b = makePatchEnv();
      let callsB = 0;
      b.env.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: () => {
          callsB++;
          if (callsB === 1) {
            return Promise.resolve(JSON.stringify(mainAckWithoutEvents(b.env, b.tomKey)));
          }
          return Promise.reject(new Error('network error'));
        }
      };
      const resB = await b.env.R.refreshAi({ force: true });
      const itemsB = JSON.parse(b.env.store['allegro.reminders.aiCache.v1'] || '{"items":[]}').items;
      const keepB = itemsB.filter((x) => x.sourceKey === 'event:ev_keep:' + b.tomKey)[0];

      // 场景 C：补全 3 轮均返回空数组 → 最多 3 轮后本地兜底补回
      const c = makePatchEnv();
      let callsC = 0;
      c.env.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: () => {
          callsC++;
          if (callsC === 1) {
            return Promise.resolve(JSON.stringify(mainAckWithoutEvents(c.env, c.tomKey)));
          }
          return Promise.resolve('[]');
        }
      };
      const resC = await c.env.R.refreshAi({ force: true });
      const itemsC = JSON.parse(c.env.store['allegro.reminders.aiCache.v1'] || '{"items":[]}').items;
      const keepC = itemsC.filter((x) => x.sourceKey === 'event:ev_keep:' + c.tomKey)[0];

      ok('N62 轻量补全 1 轮补回+skipByPref放行、报错立即停止重试转兜底、3 轮仍漏转本地兜底',
        resA.ok && callsA === 2 && resA.patchRounds === 1 && resA.fallbackCount === 0
        && !!patchPayloadA && patchPayloadA.missingItems.length === 2
        && !!keepA && keepA._fromAi === true && !skipA
        && resB.ok && callsB === 2 && resB.fallbackCount >= 2 && !!keepB && !keepB._fromAi
        && resC.ok && callsC === 4 && resC.patchRounds === 3 && resC.fallbackCount >= 2 && !!keepC && !keepC._fromAi,
        JSON.stringify({
          A: { resA, callsA, missingLen: patchPayloadA && patchPayloadA.missingItems.length, hasKeep: !!keepA, hasSkip: !!skipA },
          B: { resB, callsB, hasKeep: !!keepB },
          C: { resC, callsC, hasKeep: !!keepC }
        }));
    }

    // N63: 审计修复回归（同步抛错不锁死 aiInFlight、eventpre 改写不重复、空 prefText 拒收 skipByPref、全员跳过不回退本地、freeGaps 跨午夜边界、nearClassKeys 锁 class）
    {
      const tom = addDays(new Date(), 1);
      const tomKey = dateKey(tom);
      const dayAfterKey = dateKey(addDays(new Date(), 2));

      // 1) completeText 同步抛错时 aiInFlight 必须复位
      const eThrow = makeEnv({ noCourses: true });
      setDaily(eThrow, { times: ['18:00'] });
      eThrow.S.get().settings.notifications.enabled = true;
      eThrow.S.get().settings.notifications.smart = Object.assign(eThrow.S.notifSmart(), { mode: 'full', freedom: 'standard' });
      eThrow.S.save(true);
      let throwOnce = true;
      eThrow.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: () => {
          if (throwOnce) { throwOnce = false; throw new Error('sync boom'); }
          return Promise.resolve(JSON.stringify([{ sourceKey: 'daily-' + tomKey + '-1800', at: tomKey + ' 18:00', channel: 'daily', title: '恢复', text: 'ok', target: 'view:today' }]));
        }
      };
      const r1 = await eThrow.R.refreshAi({ force: true });
      const r2 = await eThrow.R.refreshAi({ force: true });

      // 2) eventpre 日期后缀被改写为前一天时判定已覆盖不重复补全 + nearClassKeys 强锁 class
      const ePre = makeEnv({ noCourses: true });
      setDaily(ePre, { times: [], eventReminders: true, quietEnabled: true, quietStart: '00:00', quietEnd: '07:00' });
      ePre.S.get().settings.notifications.enabled = true;
      ePre.S.get().settings.notifications.smart = Object.assign(ePre.S.notifSmart(), { mode: 'full', freedom: 'standard', prefText: '' });
      ePre.AR.Schedule.dayItems = (day) => dateKey(day) === tomKey
        ? [{ blockId: 'b1', courseId: 'c_cls', start: '10:00', end: '11:35', displayName: '高数', location: { raw: '101' }, course: { id: 'c_cls', name: '高数' } }]
        : [];
      ePre.S.get().events = [{ id: 'ev_ex', title: '线代考', type: 'exam', date: dayAfterKey, start: '23:00', end: '23:30', star: true }];
      ePre.S.save(true);
      let callsPre = 0;
      ePre.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: () => {
          callsPre++;
          return Promise.resolve(JSON.stringify([
            { sourceKey: 'course:c_cls:' + tomKey + ':b1', at: tomKey + ' 09:30', channel: 'daily', title: '高数', text: '被误降级为daily', target: 'course:c_cls' },
            { sourceKey: 'eventpre:ev_ex:' + tomKey, at: tomKey + ' 20:00', channel: 'urgent', title: '明早考试', text: '预热', target: 'event:ev_ex' }
          ]));
        }
      };
      const rPre = await ePre.R.refreshAi({ force: true });
      const itemsPre = JSON.parse(ePre.store['allegro.reminders.aiCache.v1'] || '{"items":[]}').items;
      const clsLocked = itemsPre.filter((x) => x.sourceKey === 'course:c_cls:' + tomKey + ':b1')[0];

      // 3) prefText 为空时拒收 skipByPref:true
      const eEmptyPref = makeEnv({ noCourses: true });
      setDaily(eEmptyPref, { times: [], eventReminders: true, quietEnabled: true, quietStart: '00:00', quietEnd: '07:00' });
      eEmptyPref.S.get().settings.notifications.enabled = true;
      eEmptyPref.S.get().settings.notifications.smart = Object.assign(eEmptyPref.S.notifSmart(), { mode: 'full', freedom: 'standard', prefText: '' });
      eEmptyPref.S.get().events = [{ id: 'ev_must', title: '必保日程', date: tomKey, start: '15:00', end: '16:00', type: 'other' }];
      eEmptyPref.S.save(true);
      let callsEP = 0;
      eEmptyPref.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: () => {
          callsEP++;
          if (callsEP === 1) { return Promise.resolve('[]'); }
          return Promise.resolve(JSON.stringify([{ sourceKey: 'event:ev_must:' + tomKey, skipByPref: true }]));
        }
      };
      const rEP = await eEmptyPref.R.refreshAi({ force: true });
      const itemsEP = JSON.parse(eEmptyPref.store['allegro.reminders.aiCache.v1'] || '{"items":[]}').items;

      // 4) 全员合法 skipByPref:true 时 effectiveList 不回退本地复活被跳过项
      const eAllSkip = makeEnv({ noCourses: true });
      setDaily(eAllSkip, { times: [], eventReminders: true, quietEnabled: true, quietStart: '00:00', quietEnd: '07:00' });
      eAllSkip.S.get().settings.notifications.enabled = true;
      eAllSkip.S.get().settings.notifications.smart = Object.assign(eAllSkip.S.notifSmart(), { mode: 'full', freedom: 'standard', prefText: '全部跳过' });
      eAllSkip.S.get().events = [{ id: 'ev_only', title: '唯一日程', date: tomKey, start: '15:00', end: '16:00', type: 'other' }];
      eAllSkip.S.save(true);
      let callsAS = 0;
      eAllSkip.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: () => {
          callsAS++;
          if (callsAS === 1) { return Promise.resolve('[]'); }
          return Promise.resolve(JSON.stringify([{ sourceKey: 'event:ev_only:' + tomKey, skipByPref: true }]));
        }
      };
      const rAS = await eAllSkip.R.refreshAi({ force: true });
      const effAS = eAllSkip.R.effectiveList(new Date());

      // 5) freeGaps 跨午夜免打扰边界
      const eGap = makeEnv({ noCourses: true });
      setDaily(eGap, { times: [], quietEnabled: true, quietStart: '23:00', quietEnd: '07:30' });
      eGap.S.get().settings.notifications.enabled = true;
      eGap.S.save(true);
      const pvGap1 = eGap.R.previewAiContext(BASE_T);
      const fg1 = pvGap1.payload.context.schedule.today.freeGaps || [];
      setDaily(eGap, { times: [], quietEnabled: true, quietStart: '07:00', quietEnd: '06:00' });
      eGap.S.save(true);
      const pvGap2 = eGap.R.previewAiContext(BASE_T);
      const fg2 = pvGap2.payload.context.schedule.today.freeGaps || [];

      ok('N63 同步抛错防死锁、eventpre不重复、空pref拒skipByPref、全员跳过不复活、freeGaps边界、class通道锁定',
        !r1.ok && r2.ok && r2.reason !== 'busy'
        && rPre.ok && callsPre === 1 && rPre.patchRounds === 0 && !!clsLocked && clsLocked.channel === 'class'
        && rEP.ok && rEP.fallbackCount === 1 && itemsEP.some((x) => x.sourceKey === 'event:ev_must:' + tomKey)
        && rAS.ok && rAS.allSkipped === true && !effAS.some((x) => x.sourceKey === 'event:ev_only:' + tomKey)
        && fg1.length === 1 && fg1[0] === '08:00-22:30'
        && fg2.length === 0,
        JSON.stringify({
          r1, r2, callsPre, clsCh: clsLocked && clsLocked.channel,
          rEP, epLen: itemsEP.length, rAS, asEffLen: effAS.length, fg1, fg2
        }));
    }

    // N64: 三类逾期不限天数纳入重点提醒 + 逾期汇总必保补全 + 独立日程不避忙 + Prompt 跨天倒计时约束
    {
      const env = makeEnv({ noCourses: true });
      const tomKey = dateKey(addDays(new Date(), 1));
      const old40 = dateKey(addDays(new Date(), -40));
      setDaily(env, { times: [], eventReminders: true, quietEnabled: true, quietStart: '00:00', quietEnd: '07:00' });
      const st = env.S.get();
      st.settings.notifications.enabled = true;
      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'full', freedom: 'standard', prefText: '' });
      env.AR.Schedule.dayItems = (day) => dateKey(day) === tomKey
        ? [{ blockId: 'b_sg', courseId: 'c_sg', start: '18:00', end: '19:35', displayName: '史纲', location: { raw: '306' }, course: { id: 'c_sg', name: '史纲' } }]
        : [];
      st.events = [
        { id: 'ev_past40', title: '过期40天普通日程', date: old40, type: 'other' },
        { id: 'ev_past_arch', title: '已归档过期日程', date: old40, type: 'other', archived: true },
        { id: 'ev_ark', title: '终末地前瞻', date: tomKey, place: 'Bilibili', note: '19:30开播' }
      ];
      st.tasks = [
        { id: 'hw_past40', text: '过期40天作业', date: old40, due: old40, done: false }
      ];
      const tdPast = env.S.todoUpsert({ text: '过期40天任务', due: old40, cadence: { type: 'daily', times: 1 } });
      env.S.save(true);

      const imp = env.R.upcomingImportant(new Date());
      const pv = env.R.previewAiContext(new Date());

      // 场景 A：主请求漏全部逾期项 → 触发 overdue:summary 补全；且独立日程 ev_ark 排在课中 19:00 不被顺延，普通 proactive 撞课仍顺延
      let callsA = 0;
      let patchMissingA = [];
      env.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: (_sys, userJson) => {
          callsA++;
          if (callsA === 1) {
            return Promise.resolve(JSON.stringify([
              { sourceKey: 'course:c_sg:' + tomKey + ':b_sg', at: tomKey + ' 17:30', channel: 'class', title: '史纲', text: '18:00', target: 'course:c_sg' },
              { sourceKey: 'event:ev_ark:' + tomKey, at: tomKey + ' 19:00', channel: 'daily', title: '30分钟后·终末地', text: '19:30开播', target: 'event:ev_ark' },
              { sourceKey: 'proactive:busy-test', at: tomKey + ' 18:30', channel: 'daily', title: '撞课主动', text: '应顺延至19:40', target: 'view:today' }
            ]));
          }
          patchMissingA = (JSON.parse(userJson).missingItems || []).map((x) => x.sourceKey);
          return Promise.resolve(JSON.stringify([
            { sourceKey: 'overdue:summary', at: tomKey + ' 10:00', channel: 'daily', title: '逾期清账', text: '过期40天日程等3项', target: 'view:custom' }
          ]));
        }
      };
      const resA = await env.R.refreshAi({ force: true });
      const itemsA = JSON.parse(env.store['allegro.reminders.aiCache.v1'] || '{"items":[]}').items;
      const arkA = itemsA.filter((x) => x.sourceKey === 'event:ev_ark:' + tomKey)[0];
      const proA = itemsA.filter((x) => x.sourceKey === 'proactive:busy-test')[0];
      const arkD = arkA ? new Date(arkA.atMs) : null;
      const proD = proA ? new Date(proA.atMs) : null;

      // 场景 B：主请求已给 proactive:overdue 合并提醒 → 不重复触发补全
      let callsB = 0;
      env.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: () => {
          callsB++;
          return Promise.resolve(JSON.stringify([
            { sourceKey: 'course:c_sg:' + tomKey + ':b_sg', at: tomKey + ' 17:30', channel: 'class', title: '史纲', text: '18:00', target: 'course:c_sg' },
            { sourceKey: 'event:ev_ark:' + tomKey, at: tomKey + ' 19:00', channel: 'daily', title: '30分钟后·终末地', text: '19:30开播', target: 'event:ev_ark' },
            { sourceKey: 'proactive:overdue-clean', at: tomKey + ' 10:00', channel: 'daily', title: '清理逾期', text: '3项', target: 'view:custom' }
          ]));
        }
      };
      const resB = await env.R.refreshAi({ force: true });

      ok('N64 三类逾期不限天数进 importantItems、overdue:summary 必保补全、独立日程不避忙而主动项避忙、跨天倒计时 Prompt 生效',
        imp.some((x) => x.id === 'ev_past40' && x.overdue === true)
        && !imp.some((x) => x.id === 'ev_past_arch')
        && imp.some((x) => x.id === 'hw_past40' && x.overdue === true)
        && imp.some((x) => x.id === tdPast.id && x.overdue === true)
        && pv.systemPrompt.indexOf('重算剩余天数') >= 0
        && pv.systemPrompt.indexOf('overdue:true') >= 0
        && resA.ok && callsA === 2 && patchMissingA.indexOf('overdue:summary') >= 0
        && !!arkD && arkD.getHours() === 19 && arkD.getMinutes() === 0
        && !!proD && proD.getHours() === 19 && proD.getMinutes() === 40
        && resB.ok && callsB === 1 && resB.patchRounds === 0,
        JSON.stringify({
          impIds: imp.map((x) => x.id),
          callsA, patchMissingA,
          arkAt: arkD && (arkD.getHours() + ':' + arkD.getMinutes()),
          proAt: proD && (proD.getHours() + ':' + proD.getMinutes()),
          callsB, resB
        }));
    }

    // N65: v2 职责重构契约（AI视图去daysLeft/日历对照/全天flexible+内联note/课前作业绝对截止日/proactive消歧/跳过<30分课间夹缝）
    {
      const env = makeEnv({ noCourses: true });
      const midDay = new Date(BASE_T.getFullYear(), BASE_T.getMonth(), BASE_T.getDate(), 13, 30, 0);
      const todayKey = dateKey(midDay);
      const tomKey = dateKey(addDays(midDay, 1));
      const old40 = dateKey(addDays(midDay, -40));
      setDaily(env, { times: [], eventReminders: true, quietEnabled: true, quietStart: '23:00', quietEnd: '07:30' });
      const st = env.S.get();
      st.settings.notifications.enabled = true;
      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'full', freedom: 'standard', prefText: '' });
      st.semesters = [{
        id: 's1', name: '2026秋', startDate: '2026-09-07', weekCount: 18,
        holidays: [{ date: tomKey, name: '模拟假' }],
        keyDates: [{ id: 'kd1', title: '模拟考试周', type: 'exam', date: dateKey(addDays(midDay, 3)) }]
      }];
      st.settings.schedule = Object.assign(st.settings.schedule || {}, { currentSemesterId: 's1' });
      st.courses = [
        { id: 'c_sg', name: '史纲', colorKey: 'blue', teacherIds: [], note: '课前带教材' },
        { id: 'c_en', name: '英语', colorKey: 'green', teacherIds: [] }
      ];
      env.AR.Schedule.dayItems = (day) => {
        if (dateKey(day) === todayKey) {
          return [
            { blockId: 'b1', courseId: 'c_sg', start: '14:00', end: '15:35', displayName: '史纲', location: { raw: '306' }, course: st.courses[0], note: '讲第四章' },
            { blockId: 'b2', courseId: 'c_en', start: '15:50', end: '17:25', displayName: '英语', location: { raw: '102' }, course: st.courses[1] }
          ];
        }
        return [];
      };
      st.events = [
        { id: 'ev_ark', title: '终末地前瞻', date: tomKey, type: 'other', place: 'Bilibili', note: '19:30开播，提前30分钟' },
        { id: 'ev_od', title: '过期40天旧日程', date: old40, type: 'other' }
      ];
      st.tasks = [
        { id: 'hw_sg', text: '读书笔记', courseId: 'c_sg', date: todayKey, due: tomKey, done: false }
      ];
      env.S.save(true);

      // 1) AI 数据契约校验
      const impRaw = env.R.upcomingImportant(midDay);
      const pvFull = env.R.previewAiContext(midDay);
      const arkNearFull = (pvFull.payload.nearItems || []).filter((x) => x.sourceKey === 'event:ev_ark:' + tomKey)[0];
      const sgNear = (pvFull.payload.nearItems || []).filter((x) => x.sourceKey === 'course:c_sg:' + todayKey + ':b1')[0];
      const impHasDaysLeft = (pvFull.payload.importantItems || []).some((x) => Object.prototype.hasOwnProperty.call(x, 'daysLeft'));
      const impAllHaveLabel = (pvFull.payload.importantItems || []).every((x) => !x.date || !!x.dateLabel);
      const semHols = (pvFull.payload.context.semester && pvFull.payload.context.semester.upcomingHolidays) || [];
      const semKds = (pvFull.payload.context.semester && pvFull.payload.context.semester.upcomingKeyDates) || [];
      const semNoDaysLeft = semHols.concat(semKds).every((x) => !Object.prototype.hasOwnProperty.call(x, 'daysLeft') && !!x.dateLabel);
      const tomMd = tomKey.slice(5, 10);

      st.settings.notifications.smart = Object.assign(env.S.notifSmart(), { mode: 'anchor' });
      env.S.save(true);
      const pvAnchor = env.R.previewAiContext(midDay);
      const arkNearAnchor = (pvAnchor.payload.nearItems || []).filter((x) => x.sourceKey === 'event:ev_ark:' + tomKey)[0];

      // 2) proactive:* 消歧 + 非 proactive 严格去重 + 舒适空档跳过 15 分钟课间夹缝 + overdue:summary 天数准确
      const envRun = makeEnv({ noCourses: true });
      const rNow = new Date();
      const rTodayK = dateKey(rNow);
      const rTomK = dateKey(addDays(rNow, 1));
      const rOld40 = dateKey(addDays(rNow, -40));
      setDaily(envRun, { times: [], eventReminders: true, quietEnabled: true, quietStart: '00:00', quietEnd: '07:00' });
      const stR = envRun.S.get();
      stR.settings.notifications.enabled = true;
      stR.settings.notifications.smart = Object.assign(envRun.S.notifSmart(), { mode: 'full', freedom: 'standard', prefText: '' });
      envRun.AR.Schedule.dayItems = (day) => {
        if (dateKey(day) === rTomK) {
          return [
            { blockId: 'b1', courseId: 'c_sg', start: '14:00', end: '15:35', displayName: '史纲', location: { raw: '306' }, course: { id: 'c_sg', name: '史纲' } },
            { blockId: 'b2', courseId: 'c_en', start: '15:50', end: '17:25', displayName: '英语', location: { raw: '102' }, course: { id: 'c_en', name: '英语' } }
          ];
        }
        return [];
      };
      stR.events = [
        { id: 'ev_ark', title: '终末地前瞻', date: rTomK, place: 'Bilibili', note: '19:30开播' },
        { id: 'ev_od', title: '过期40天旧日程', date: rOld40, type: 'other' }
      ];
      envRun.S.save(true);

      let callsRun = 0;
      envRun.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: () => {
          callsRun++;
          return Promise.resolve(JSON.stringify([
            { sourceKey: 'course:c_sg:' + rTomK + ':b1', at: rTomK + ' 13:45', channel: 'class', title: '史纲1', text: '正课', target: 'course:c_sg' },
            { sourceKey: 'course:c_sg:' + rTomK + ':b1', at: rTomK + ' 13:50', channel: 'class', title: '史纲2重复', text: '应丢弃', target: 'course:c_sg' },
            { sourceKey: 'course:c_en:' + rTomK + ':b2', at: rTomK + ' 15:35', channel: 'class', title: '英语', text: '正课', target: 'course:c_en' },
            { sourceKey: 'event:ev_ark:' + rTomK, at: rTomK + ' 14:30', channel: 'daily', title: '终末地', text: '课中不避忙', target: 'event:ev_ark' },
            { sourceKey: 'proactive:overdue', at: rTomK + ' 10:00', channel: 'daily', title: '逾期第一批', text: '清理旧日程A', target: 'view:today' },
            { sourceKey: 'proactive:overdue', at: rTomK + ' 10:20', channel: 'daily', title: '逾期太近重复', text: '应丢弃B', target: 'view:today' },
            { sourceKey: 'proactive:overdue', at: rTomK + ' 14:30', channel: 'daily', title: '逾期第二批', text: '撞课应跳过15分钟夹缝到17:30', target: 'view:today' },
            { sourceKey: 'proactive:unshifted', at: rTomK + ' 15:40', channel: 'daily', title: '未撞忙夹缝项', text: '原排15:40不额外挪动', target: 'view:today' }
          ]));
        }
      };
      const resRun = await envRun.R.refreshAi({ force: true });
      const itemsRun = JSON.parse(envRun.store['allegro.reminders.aiCache.v1'] || '{"items":[]}').items;
      const odItems = itemsRun.filter((x) => x.sourceKey === 'proactive:overdue' || x.sourceKey.indexOf('proactive:overdue#') === 0);
      const od2 = itemsRun.filter((x) => x.sourceKey === 'proactive:overdue#2')[0];
      const od2D = od2 ? new Date(od2.atMs) : null;
      const sgItems = itemsRun.filter((x) => x.sourceKey === 'course:c_sg:' + rTomK + ':b1');
      const unshift = itemsRun.filter((x) => x.sourceKey === 'proactive:unshifted')[0];
      const unshiftD = unshift ? new Date(unshift.atMs) : null;
      const arkR = itemsRun.filter((x) => x.sourceKey === 'event:ev_ark:' + rTomK)[0];
      const arkRD = arkR ? new Date(arkR.atMs) : null;

      // 3) 验证 rawImportant 保留天数：AI 漏掉逾期时，overdue:summary 正文仍精确包含「已过40天」
      let patchSummaryText = '';
      let callsOd = 0;
      envRun.AR.Vision = {
        isTextConfigured: () => true,
        getConfig: () => ({ model: 'm' }),
        completeText: (_s, uJson) => {
          callsOd++;
          if (callsOd === 1) {
            return Promise.resolve(JSON.stringify([
              { sourceKey: 'course:c_sg:' + rTomK + ':b1', at: rTomK + ' 13:45', channel: 'class', title: '史纲', text: '正课', target: 'course:c_sg' },
              { sourceKey: 'course:c_en:' + rTomK + ':b2', at: rTomK + ' 15:35', channel: 'class', title: '英语', text: '正课', target: 'course:c_en' },
              { sourceKey: 'event:ev_ark:' + rTomK, at: rTomK + ' 19:00', channel: 'daily', title: '终末地', text: '19:30开播', target: 'event:ev_ark' }
            ]));
          }
          const miss = JSON.parse(uJson).missingItems || [];
          const odM = miss.filter((m) => m.sourceKey === 'overdue:summary')[0];
          patchSummaryText = odM ? odM.text : '';
          return Promise.resolve('[]');
        }
      };
      const resOd = await envRun.R.refreshAi({ force: true });

      ok('N65 AI去daysLeft/日历对照/全天flexible+内联note/课前作业截止日/proactive消歧/跳过<30分夹缝/overdue:summary天数保留',
        impRaw.some((x) => typeof x.daysLeft === 'number')
        && !impHasDaysLeft && impAllHaveLabel && semNoDaysLeft
        && pvFull.payload.calendar && pvFull.payload.calendar.today && pvFull.payload.calendar.tomorrow && pvFull.payload.calendar.dayAfter
        && !!arkNearFull && arkNearFull.flexible === true && !arkNearFull.suggestedAt && arkNearFull.date === tomKey && arkNearFull.note.indexOf('19:30开播') >= 0
        && !!arkNearAnchor && !!arkNearAnchor.suggestedAt && !arkNearAnchor.flexible
        && !!sgNear && sgNear.text.indexOf(tomMd + '截止') >= 0 && sgNear.note && sgNear.note.indexOf('课前带教材') >= 0
        && resRun.ok && callsRun === 1
        && odItems.length === 2 && !!od2 && !!od2D && od2D.getHours() === 17 && od2D.getMinutes() === 30
        && sgItems.length === 1 && sgItems[0].title === '史纲1'
        && !!unshift && !!unshiftD && unshiftD.getHours() === 15 && unshiftD.getMinutes() === 40
        && !!arkR && !!arkRD && arkRD.getHours() === 14 && arkRD.getMinutes() === 30
        && resOd.ok && patchSummaryText.indexOf('已过40天') >= 0,
        JSON.stringify({
          impHasDaysLeft, impAllHaveLabel, semNoDaysLeft,
          arkNearFull, arkNearAnchor, sgNear: sgNear && { text: sgNear.text, note: sgNear.note },
          odItems: odItems.map((x) => x.sourceKey),
          od2At: od2D && (od2D.getHours() + ':' + od2D.getMinutes()),
          sgLen: sgItems.length,
          unshiftAt: unshiftD && (unshiftD.getHours() + ':' + unshiftD.getMinutes()),
          arkRAt: arkRD && (arkRD.getHours() + ':' + arkRD.getMinutes()),
          patchSummaryText
        }));
    }

    // N66：通知操作「现在没空 / 已完成」+ AI 重排 + 本地避课/跨天兜底 + 每日 3 次上限 + 静默回执
    {
      const envAct = makeEnv({ noCourses: true });
      const stAct = envAct.S.get();
      stAct.events = [{ id: 'ev_mtg', title: '组会', date: '2026-12-29', start: '14:30', end: '15:30', type: 'meeting' }];
      stAct.tasks = [{ id: 'hw_a', text: '写实验报告', date: '2026-12-29', due: '2026-12-30', done: false }];
      stAct.tasks2 = [{ id: 'tk_a', text: '背单词', swipeTimes: 1, entries: [], plan: { kind: 'daily', times: 1 } }];
      stAct.quickTodos = [{ id: 'qt_a', text: '买牛奶', done: false }];
      stAct.settings.notifications = {
        enabled: true,
        daily: { enabled: true, quietEnabled: true, quietStart: '23:00', quietEnd: '07:30' }
      };
      envAct.S.save(true);
      const quietCalls = [];
      let hwDoneCalled = null;
      let tkEntryCalled = null;
      let qtDoneCalled = null;
      envAct.AR.Bridge.sendQuietNotification = (t, b) => {
        quietCalls.push({ title: t, text: b });
        return Promise.resolve('ok');
      };
      envAct.AR.Store.setTaskDone = (id, d) => { hwDoneCalled = { id, d }; };
      envAct.AR.Store.todoById = (id) => (id === 'tk_a' ? { id: 'tk_a', swipeTimes: 1 } : null);
      envAct.AR.Store.todoSettled = () => false;
      envAct.AR.Store.todoAddEntry = (id, amt) => { tkEntryCalled = { id, amt }; };
      envAct.AR.Store.quickTodoToggle = (id, d) => { qtDoneCalled = { id, d }; };

      // 1) 夜间临近安静时段 → findNextFreeSlot 跨天顺延到次日上午 ≥08:30
      const lateNow = new Date(2026, 11, 29, 22, 50, 0, 0).getTime();
      const lateSlot = envAct.R.findNextFreeSlot(lateNow, { minDelayMin: 30, slotDurMin: 30 });
      const lateDt = new Date(lateSlot.atMs);

      // 2) 白天 AI 正常返回合法时间，且校验请求上下文含 HH:mm、定时日程、due、busyCountToday 与 soul.md
      const dayNow = new Date(2026, 11, 29, 14, 0, 0, 0).getTime();
      let capturedSys = '';
      let capturedUser = null;
      envAct.AR.Vision = {
        completeText: (sysP, usrP) => {
          capturedSys = String(sysP || '');
          try { capturedUser = JSON.parse(String(usrP || '{}')); } catch (e) { capturedUser = null; }
          return Promise.resolve('{"at":"2026-12-29 16:20","body":"下午空档记得完成"}');
        }
      };
      const b1 = await envAct.R.onNotificationAction({
        action: 'busy', sourceKey: 'hw:hw_a', target: 'hw:hw_a', title: '写实验报告', text: '原正文', channel: 'daily', nowMs: dayNow, _forceAi: true
      });
      const b1Dt = new Date(b1.atMs);
      const ctxOk = !!(capturedUser
        && capturedUser.busyCountToday === 1
        && capturedUser.maxBusyPerDay === 3
        && capturedUser.item && capturedUser.item.due === '2026-12-30'
        && Array.isArray(capturedUser.todayBusy)
        && capturedUser.todayBusy.some((x) => x.start === '14:30' && x.end === '15:30' && x.label === '组会')
        && capturedSys.indexOf('soul.md') >= 0);

      // 3) AI 返回报错 → 降级本地空档兜底
      envAct.AR.Vision = {
        completeText: () => Promise.reject(new Error('network'))
      };
      const b2 = await envAct.R.onNotificationAction({
        action: 'busy', sourceKey: 'hw:hw_a', target: 'hw:hw_a', title: '写实验报告', text: '原正文', channel: 'daily', nowMs: dayNow, _forceAi: true
      });

      // 4) 第 3 次成功，第 4 次触发每日上限 capped
      const b3 = await envAct.R.onNotificationAction({
        action: 'busy', sourceKey: 'hw:hw_a', target: 'hw:hw_a', title: '写实验报告', text: '原正文', channel: 'daily', nowMs: dayNow
      });
      const b4 = await envAct.R.onNotificationAction({
        action: 'busy', sourceKey: 'hw:hw_a', target: 'hw:hw_a', title: '写实验报告', text: '原正文', channel: 'daily', nowMs: dayNow
      });

      // 5) 「已完成」按类型精准落库
      const dHw = await envAct.R.onNotificationAction({ action: 'done', target: 'hw:hw_a', title: '写实验报告', nowMs: dayNow });
      const dTk = await envAct.R.onNotificationAction({ action: 'done', target: 'task:tk_a', title: '背单词', nowMs: dayNow });
      const dQt = await envAct.R.onNotificationAction({ action: 'done', target: 'qt:qt_a', title: '买牛奶', nowMs: dayNow });
      const dGen = await envAct.R.onNotificationAction({ action: 'done', sourceKey: 'daily:sum:2026-12-29', title: '晚间摘要', nowMs: dayNow });

      ok('N66 现在没空(AI重排/上下文增强/降级兜底/跨天顺延/每日3次上限/静默回执)与已完成按类型落库',
        ctxOk && lateSlot.crossDay === true && lateDt.getDate() === 30 && lateDt.getHours() >= 8
        && b1.ok && b1.usedAi === true && b1Dt.getHours() === 16 && b1Dt.getMinutes() === 20 && b1.count === 1
        && b2.ok && b2.usedAi === false && b2.atMs >= dayNow + 30 * 60000 && b2.count === 2
        && b3.ok && b3.count === 3
        && b4.ok && b4.capped === true
        && quietCalls.length === 4 && quietCalls[0].text.indexOf('16:20') >= 0 && quietCalls[3].title.indexOf('上限') >= 0
        && dHw.kind === 'hw' && hwDoneCalled && hwDoneCalled.id === 'hw_a'
        && dTk.kind === 'task' && tkEntryCalled && tkEntryCalled.id === 'tk_a'
        && dQt.kind === 'qt' && qtDoneCalled && qtDoneCalled.id === 'qt_a'
        && dGen.kind === 'generic',
        JSON.stringify({ ctxOk, capturedUser, lateCross: lateSlot.crossDay, lateH: lateDt.getHours(), b1, b2UsedAi: b2.usedAi, b3C: b3.count, b4Cap: b4.capped, quietLen: quietCalls.length, hwDoneCalled, tkEntryCalled, qtDoneCalled }));
    }
  })();

  n51To57.then(() => {
    console.log('');
    console.log('合计：' + pass + ' 通过 / ' + fail + ' 失败');
    bad.forEach((b) => console.log('  ✗ ' + b));
    if (fail) { process.exitCode = 1; }
  }, (err) => {
    console.error(err);
    process.exitCode = 1;
  });
}, (err) => {
  console.error(err);
  process.exitCode = 1;
});
