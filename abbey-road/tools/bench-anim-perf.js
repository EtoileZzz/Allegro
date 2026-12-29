/**
 * bench-anim-perf.js — Reproducible CDP Animation Performance Benchmark for Abbey Road
 *
 * Zero external dependencies: uses Node built-in HTTP + WebSocket + Edge/Chrome CDP,
 * matching the local server & browser launch pattern in tools/verify-whisper-e2e.js.
 *
 * Usage:
 *   node tools/bench-anim-perf.js
 *   node tools/bench-anim-perf.js --out tools/bench-baseline.json
 *   node tools/bench-anim-perf.js --out tools/bench-after.json --compare tools/bench-baseline.json
 *   node tools/bench-anim-perf.js --screenshot /abs/path/to/baseline.png
 *   node tools/bench-anim-perf.js --runs 2 --no-gpu
 */
'use strict';

const http = require('http');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = {
    out: path.join(__dirname, 'bench-baseline.json'),
    compare: '',
    screenshot: '',
    runs: 1,
    disableGpu: false,
    width: 430,
    height: 900,
    dpr: 2
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out' && argv[i + 1]) { opts.out = path.resolve(argv[++i]); }
    else if (a === '--compare' && argv[i + 1]) { opts.compare = path.resolve(argv[++i]); }
    else if (a === '--screenshot' && argv[i + 1]) { opts.screenshot = path.resolve(argv[++i]); }
    else if (a === '--runs' && argv[i + 1]) { opts.runs = Math.max(1, Number(argv[++i]) || 1); }
    else if (a === '--no-gpu') { opts.disableGpu = true; }
    else if (a === '--gpu') { opts.disableGpu = false; }
    else if (a === '--width' && argv[i + 1]) { opts.width = Number(argv[++i]) || 430; }
    else if (a === '--height' && argv[i + 1]) { opts.height = Number(argv[++i]) || 900; }
  }
  return opts;
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.EDGE_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) { return p; }
  }
  throw new Error('No Chromium/Chrome/Edge binary found. Set CHROME_PATH or EDGE_PATH.');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

function serveApp() {
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      let p = decodeURIComponent(url.pathname);
      if (p === '/') { p = '/index.html'; }
      const file = path.join(APP, p);
      if (file.indexOf(APP) !== 0 || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      res.end(fs.readFileSync(file));
    } catch (e) {
      res.writeHead(500);
      res.end('server error: ' + e.message);
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/* ───────────────── CDP Client with Tracing & Performance Support ───────────────── */
class CDPPage {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    this.traceEvents = [];
    this.traceDoneResolve = null;
    this._closed = false;

    ws.addEventListener('close', () => { this._closed = true; });
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const entry = this.pending.get(m.id);
        this.pending.delete(m.id);
        entry.resolve(m);
        return;
      }
      if (m.method === 'Tracing.dataCollected' && m.params && Array.isArray(m.params.value)) {
        for (let i = 0; i < m.params.value.length; i++) {
          this.traceEvents.push(m.params.value[i]);
        }
        return;
      }
      if (m.method === 'Tracing.tracingComplete') {
        if (this.traceDoneResolve) {
          const fn = this.traceDoneResolve;
          this.traceDoneResolve = null;
          fn();
        }
        return;
      }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        this.errors.push('EXCEPTION: ' + (d.exception && d.exception.description ? d.exception.description : d.text));
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        this.errors.push('CONSOLE.ERROR: ' + (m.params.args || []).map((a) => a.value || a.description || '').join(' '));
      }
    });
  }

  send(method, params) {
    if (this._closed) { return Promise.reject(new Error('CDP WebSocket closed: ' + method)); }
    const myId = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(myId)) {
          this.pending.delete(myId);
          reject(new Error('CDP timeout on ' + method));
        }
      }, 20000);
      this.pending.set(myId, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        }
      });
      this.ws.send(JSON.stringify({ id: myId, method, params: params || {} }));
    });
  }

  async ev(expr, opts) {
    const r = await this.send('Runtime.evaluate', Object.assign({
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    }, opts || {}));
    const res = r.result || {};
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error('Page eval error: ' + (d.exception && d.exception.description ? d.exception.description : d.text));
    }
    return res.result ? res.result.value : undefined;
  }

  async getMetricsMap() {
    const r = await this.send('Performance.getMetrics');
    const out = {};
    const list = (r.result && r.result.metrics) || [];
    for (let i = 0; i < list.length; i++) {
      out[list[i].name] = list[i].value;
    }
    return out;
  }

  async startTracing() {
    this.traceEvents = [];
    this.traceDoneResolve = null;
    await this.send('Tracing.start', {
      categories: [
        'devtools.timeline',
        'disabled-by-default-devtools.timeline',
        'disabled-by-default-devtools.timeline.frame',
        'blink.user_timing'
      ].join(','),
      transferMode: 'ReportEvents'
    });
  }

  async stopTracing() {
    const doneP = new Promise((resolve) => {
      this.traceDoneResolve = resolve;
      setTimeout(resolve, 4000);
    });
    await this.send('Tracing.end');
    await doneP;
    const evs = this.traceEvents;
    this.traceEvents = [];
    return evs;
  }

  async wheelScroll(x, y, deltaY) {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: Math.round(x),
      y: Math.round(y),
      deltaX: 0,
      deltaY: deltaY
    });
  }

  async screenshot(outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    if (!r.result || !r.result.data) { throw new Error('captureScreenshot returned no data'); }
    fs.writeFileSync(outPath, Buffer.from(r.result.data, 'base64'));
  }

  close() {
    try { this.ws.close(); } catch (e) { }
  }
}

async function launchBrowser(port, opts) {
  const browserBin = findBrowser();
  const dbg = await getFreePort();
  const profile = path.join(os.tmpdir(), 'ar-perf-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7));
  const args = [
    '--headless=new',
    '--remote-debugging-port=' + dbg,
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--disable-extensions',
    '--mute-audio',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--window-size=' + opts.width + ',' + opts.height
  ];
  if (opts.disableGpu) { args.push('--disable-gpu'); }
  args.push('http://127.0.0.1:' + port + '/index.html');

  const proc = spawn(browserBin, args, { stdio: 'ignore' });
  let target = null;
  let versionInfo = {};
  for (let i = 0; i < 100; i++) {
    await sleep(150);
    try {
      const list = await (await fetch('http://127.0.0.1:' + dbg + '/json/list')).json();
      target = list.find((t) => t.type === 'page' && t.url.indexOf('127.0.0.1:' + port) >= 0);
      if (target) {
        versionInfo = await (await fetch('http://127.0.0.1:' + dbg + '/json/version')).json().catch(() => ({}));
        break;
      }
    } catch (e) { }
  }
  if (!target) {
    try { proc.kill('SIGKILL'); } catch (e) { }
    throw new Error('Headless browser failed to start');
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
    setTimeout(() => rej(new Error('CDP WebSocket connect timeout')), 8000);
  });
  return { proc, page: new CDPPage(ws), profile, browserBin, versionInfo };
}

/* ───────────────── Seed Realistic App + Whisper Data ───────────────── */
const SEED_SCRIPT = `(async function () {
  var S = AR.Store.get();
  S.settings.onboardingCompletedAt = Date.now();
  if (!S.settings.experimental) { S.settings.experimental = {}; }
  S.settings.experimental.customTab = {
    enabled: true,
    modules: ['focus', 'tasks', 'homework', 'events', 'weekgrid', 'todo']
  };
  var ob = document.getElementById('onboarding');
  if (ob) { ob.hidden = true; }
  var sp = document.getElementById('spotlight');
  if (sp) { sp.hidden = true; }

  await AR.Load.ensureMdParse();
  var U = AR.Util;
  var today = new Date();
  var mon = U.mondayOf(today);
  var startStr = U.dateKey(mon);
  var dayKey = function (offset) { return U.dateKey(U.addDays(mon, offset)); };

  var SEP = '｜';
  var lines = [
    AR.Const.FMT_HEADER,
    '开学日期：' + startStr,
    '总周数：20',
    ['高等数学A', '周一', '1-2', '1-16', 'XX大学 信息楼 305教室', '张明', '作业：完成第三章习题1-12'].join(SEP),
    ['数据结构与算法', '周一', '3-4', '1-16', 'XX大学 计算机楼 201', '陈华', '带电脑上机'].join(SEP),
    ['大学英语视听说', '周一', '5-6', '1-16', 'XX大学 外语楼 402', '林静', '准备3分钟演讲'].join(SEP),
    ['机器学习导论', '周一', '7-8', '1-16', 'XX大学 创新楼 108', '周远', '阅读论文笔记'].join(SEP),
    ['线性代数', '周二', '1-2', '1-16', 'XX大学 教学楼 104', '王磊', '作业：矩阵分解练习'].join(SEP),
    ['操作系统原理', '周二', '3-4', '1-16', 'XX大学 计算机楼 305', '刘强', '实验一截止周五'].join(SEP),
    ['大学物理B', '周二', '5-6', '1-16', 'XX大学 物理楼 203', '李四', '需带实验报告'].join(SEP),
    ['软件工程实践', '周二', '9-10', '1-16', 'XX大学 工程楼 501', '赵雪', '小组冲刺评审'].join(SEP),
    ['高等数学A', '周三', '1-2', '1-16', 'XX大学 信息楼 305教室', '张明', '习题课'].join(SEP),
    ['计算机网络', '周三', '3-4', '1-16', 'XX大学 计算机楼 208', '孙涛', '抓包实验'].join(SEP),
    ['概率论与数理统计', '周三', '5-6', '1-16', 'XX大学 教学楼 210', '吴敏', '作业：第四章分布题'].join(SEP),
    ['艺术鉴赏', '周三', '9-10', '1-16', 'XX大学 人文楼 101', '黄琳', '观影随笔'].join(SEP),
    ['数据结构与算法', '周四', '1-2', '1-16', 'XX大学 计算机楼 201', '陈华', '红黑树实现'].join(SEP),
    ['编译原理', '周四', '3-4', '1-16', 'XX大学 计算机楼 310', '郑凯', '词法分析器'].join(SEP),
    ['体育（羽毛球）', '周四', '7-8', '1-16', 'XX大学 体育馆 二楼', '马教练', '自带球拍'].join(SEP),
    ['数据库系统', '周四', '9-10', '1-16', 'XX大学 工程楼 404', '冯涛', 'SQL索引优化'].join(SEP),
    ['操作系统原理', '周五', '1-2', '1-16', 'XX大学 计算机楼 305', '刘强', '内存分页'].join(SEP),
    ['机器学习导论', '周五', '3-4', '1-16', 'XX大学 创新楼 108', '周远', '作业：手推梯度下降'].join(SEP),
    ['计算机网络', '周五', '5-6', '1-16', 'XX大学 计算机楼 208', '孙涛', '路由协议'].join(SEP),
    ['创新创业研讨', '周五', '7-8', '1-16', 'XX大学 报告厅 A', '徐峰', '路演排练'].join(SEP),
    ['算法竞赛训练', '周六', '3-4', '1-16', 'XX大学 机房 302', '陈华', '模拟赛3小时'].join(SEP),
    ['开放实验室', '周六', '5-6', '1-16', 'XX大学 创新楼 205', '周远', '项目联调'].join(SEP),
    ['交响乐团排练', '周日', '5-6', '1-16', 'XX大学 音乐厅', '林指挥', '带总谱'].join(SEP),
    ['调课', '高等数学A', dayKey(10), '周四', '1-2', 'XX大学 信息楼 201', '节假日调休'].join(SEP),
    ['停课', '大学物理B', dayKey(8)].join(SEP),
    ['补课', '体育（羽毛球）', dayKey(13), '周日', '7-8', 'XX大学 体育馆 二楼', '补课'].join(SEP)
  ];
  var parsed = AR.MdParse.parse(lines.join('\\n'), { weekCount: 20 });
  var entities = AR.MdParse.toEntities(parsed, S, { mergeMode: 'auto' });
  AR.MdParse.applyEntities(entities, S);

  // Seed 18 realistic events (including starred & timetable-visible)
  var evSpecs = [
    ['高等数学期中考试', 'exam', 0, '10:00', '12:00', '教学楼A101', true, true],
    ['数据结构上机测验', 'exam', 1, '14:00', '16:00', '机房302', true, true],
    ['AI 前沿学术讲座', 'lecture', 0, '19:00', '20:30', '创新报告厅', false, true],
    ['操作系统实验答辩', 'exam', 2, '15:00', '17:00', '计算机楼305', true, true],
    ['英语角口语交流', 'activity', 1, '18:30', '20:00', '外语楼咖啡厅', false, false],
    ['软件工程迭代评审', 'activity', 3, '16:00', '17:30', '工程楼501', true, true],
    ['图书馆文献检索培训', 'lecture', 4, '14:30', '16:00', '图书馆四楼', false, false],
    ['羽毛球校队友谊赛', 'activity', 5, '09:30', '11:30', '体育馆主馆', false, true],
    ['线性代数随堂测验', 'exam', 6, '08:00', '09:35', '教学楼104', true, true],
    ['开源社区技术沙龙', 'lecture', 7, '19:00', '21:00', '创新楼108', false, false],
    ['数据库课程设计选题', 'other', 8, '14:00', '15:00', '线上会议', false, false],
    ['编译原理期中论文提交', 'exam', 9, '23:00', '23:59', '教学平台', true, false],
    ['校园音乐会彩排', 'activity', 10, '18:00', '20:30', '大礼堂', false, false],
    ['算法竞赛热身赛', 'activity', 11, '13:00', '16:00', '机房302', false, true],
    ['概率论答疑课', 'lecture', 12, '15:30', '17:00', '教学楼210', false, false],
    ['奖学金材料递交截止', 'other', 3, '17:00', '', '学工办202', false, false],
    ['导师课题组周会', 'lecture', 4, '19:30', '21:00', '创新楼301', false, true],
    ['体检预约时段', 'other', 5, '08:30', '10:00', '校医院', false, false]
  ];
  var todayOffset = U.daysBetween(mon, today);
  for (var ei = 0; ei < evSpecs.length; ei++) {
    var spc = evSpecs[ei];
    AR.Store.saveEvent({
      title: spc[0], type: spc[1], date: dayKey(todayOffset + spc[2]),
      start: spc[3], end: spc[4], place: spc[5],
      star: spc[6], showOnTimetable: spc[7], note: '基准测试日程 #' + (ei + 1)
    });
  }

  // Seed 16 homework tasks
  var courses = AR.Store.courseList();
  var hwTitles = [
    '完成高数第三章极限证明 1-10 题', '实现平衡二叉树插入与旋转', '整理英语视听说 Unit 4 笔记',
    '推导逻辑回归对数似然梯度', '完成线代特征值与相似对角化习题', '编写多线程生产者消费者实验',
    '撰写大学物理光电效应实验报告', '提交软工需求规格说明书初稿', '完成 TCP 三次握手 Wireshark 抓包分析',
    '整理概率论条件期望例题', '写艺术鉴赏 800 字影评', '实现编译原理 DFA 最小化算法',
    '完成数据库 B+ 树查询优化作业', '复习操作系统虚拟内存置换算法', '准备机器学习期中展示 PPT',
    '补充算法竞赛动态规划题单'
  ];
  for (var hi = 0; hi < hwTitles.length; hi++) {
    var cObj = courses[hi % Math.max(1, courses.length)];
    var rec = AR.Store.taskUpsert({
      text: hwTitles[hi],
      courseId: cObj ? cObj.id : '',
      courseName: cObj ? cObj.name : '综合',
      date: dayKey(todayOffset),
      dueDate: dayKey(todayOffset + (hi % 6))
    });
    if (hi >= 11 && rec && rec.id) { AR.Store.setTaskDone(rec.id, true); }
  }

  // Seed 10 unified tasks (tasks2) with progress entries
  var todoSpecs = [
    ['背诵六级核心词汇', '个', 50, 'daily', 'blue', 32],
    ['LeetCode 每日刷题', '题', 3, 'daily', 'green', 2],
    ['阅读技术书籍', '页', 30, 'daily', 'purple', 18],
    ['跑步耐力训练', 'km', 15, 'weekly', 'orange', 9],
    ['英语听力精听', '分钟', 120, 'weekly', 'teal', 75],
    ['志愿服务时长积累', '小时', 40, 'total', 'pink', 24],
    ['开源项目 PR 贡献', '次', 10, 'total', 'indigo', 6],
    ['手写笔记整理归档', '篇', 12, 'weekly', 'amber', 5],
    ['早睡打卡', '天', 7, 'weekly', 'lime', 4],
    ['实验室论文精读', '篇', 8, 'total', 'red', 3]
  ];
  for (var ti = 0; ti < todoSpecs.length; ti++) {
    var ts = todoSpecs[ti];
    var td = AR.Store.todoUpsert({
      name: ts[0], unit: ts[1], target: ts[2], period: ts[3], colorKey: ts[4], showInToday: true
    });
    if (td && td.id) {
      AR.Store.todoAddEntry(td.id, ts[5], '基线进度');
    }
  }

  // Seed 10 quick todos
  var qItems = [
    '打印实验报告封面', '给图书馆续借《算法导论》', '买羽毛球拍手胶', '核对下周调课教室',
    '备份项目代码到云端', '预约下周四自习室座位', '整理桌面充电线', '回复社团邮件',
    '更新个人简历项目经历', '买笔记本和中性笔'
  ];
  for (var qi = 0; qi < qItems.length; qi++) {
    var q = AR.Store.quickTodoUpsert({ text: qItems[qi] });
    if (qi >= 7 && q && q.id) { AR.Store.quickTodoToggle(q.id); }
  }

  AR.Store.save();
  AR.UI.show('today');

  // Seed Whisper with 4 books, 4 personas, 60 rich diary entries across 4 months
  await AR.Load.ensureWhisper();
  await new Promise(function (resolve) { AR.Whisper.whenReady(resolve); });
  var ws = AR.Whisper.state();
  ws.lock = { enabled: false, hash: '', bio: false, optional: true };
  ws.opts.layout = 'C';
  ws.opts.grouped = true;
  ws.opts.enterFx = true;

  var personas = [
    { id: 'p_bench_1', n: '清醒', c: '#5B8DEF' },
    { id: 'p_bench_2', n: '漫游', c: '#2FB37A' },
    { id: 'p_bench_3', n: '思辨', c: '#E8843C' },
    { id: 'p_bench_4', n: '夜航', c: '#7C6EE6' }
  ];
  var books = [
    { id: 'b_bench_1', name: '秋日手记', cover: '#5B8DEF', created: Date.now() - 86400000 * 110, updatedAt: new Date().toISOString() },
    { id: 'b_bench_2', name: '阅读摘录', cover: '#2FB37A', created: Date.now() - 86400000 * 80, updatedAt: new Date().toISOString() },
    { id: 'b_bench_3', name: '灵感碎片', cover: '#E8843C', created: Date.now() - 86400000 * 50, updatedAt: new Date().toISOString() },
    { id: 'b_bench_4', name: '深夜随笔', cover: '#7C6EE6', created: Date.now() - 86400000 * 20, updatedAt: new Date().toISOString() }
  ];
  var entries = [];
  var sampleParas = [
    '清晨的阳光穿过图书馆落地窗，在木桌边缘投下细长的光斑。把今天要看的论文框架理顺之后，整个人都轻快了不少。',
    '下午在操场慢跑了五公里，耳机里循环着老专辑。风从树梢掠过的时候突然想到：好的界面动效应该像呼吸一样自然，既不抢戏也不卡顿。',
    '> 记录本身就是一种整理。\\n\\n- 完成阶段性复盘\\n- 梳理本周阅读书单\\n- 给重要事件加上清晰标记',
    '雨后的校园空气特别清澈。晚自习回来路上买了一杯热拿铁，顺手把刚才讨论的架构草图补完，准备明天继续验证。'
  ];
  var baseDate = new Date();
  for (var wi = 0; wi < 60; wi++) {
    var d = new Date(baseDate.getTime() - wi * 86400000 * 2);
    var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
    var hh = pad(8 + (wi * 3) % 14);
    var mm = pad((wi * 17) % 60);
    var at = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + hh + ':' + mm;
    var bid = wi < 48 ? 'b_bench_1' : books[(wi % 3) + 1].id;
    var pid = personas[wi % personas.length].id;
    var entry = {
      id: 'e_bench_' + wi,
      bid: bid,
      pid: pid,
      at: at,
      x: '### 记录 #' + (wi + 1) + '\\n\\n' + sampleParas[wi % sampleParas.length] + '\\n\\n' + sampleParas[(wi + 1) % sampleParas.length],
      updatedMs: d.getTime(),
      updatedAt: d.toISOString()
    };
    if (wi % 3 === 0) {
      entry.comments = [
        { id: 'cm_bench_' + wi + '_1', at: at, x: '回头再看这段记录，当时的判断依然很有参考价值。' }
      ];
    }
    entries.push(entry);
  }
  ws.personas = personas;
  ws.books = books;
  ws.entries = entries;
  ws.last = { view: 'shelf', bid: 'b_bench_1' };
  AR.Whisper.save(ws);

  return {
    courses: AR.Store.courseList().length,
    blocks: (S.blocks || []).length,
    events: (S.events || []).length,
    tasks: AR.Store.taskList().length,
    todos: AR.Store.todoList().length,
    whisperBooks: ws.books.length,
    whisperEntries: ws.entries.length
  };
})()`;

/* ───────────────── In-Page Frame & Long-Task Recorder ───────────────── */
const START_RECORDER_JS = `(function () {
  var st = {
    active: true,
    rafTimes: [],
    longTasks: [],
    loafs: [],
    obs: []
  };
  window.__animBench = st;

  try {
    var lo1 = new PerformanceObserver(function (list) {
      var ents = list.getEntries();
      for (var i = 0; i < ents.length; i++) {
        st.longTasks.push({ dur: ents[i].duration, start: ents[i].startTime });
      }
    });
    lo1.observe({ type: 'longtask', buffered: false });
    st.obs.push(lo1);
  } catch (e) { }

  try {
    var lo2 = new PerformanceObserver(function (list) {
      var ents = list.getEntries();
      for (var i = 0; i < ents.length; i++) {
        st.loafs.push({
          dur: ents[i].duration,
          blocking: ents[i].blockingDuration || 0,
          renderStart: ents[i].renderStart || 0,
          styleAndLayoutStart: ents[i].styleAndLayoutStart || 0
        });
      }
    });
    lo2.observe({ type: 'long-animation-frame', buffered: false });
    st.obs.push(lo2);
  } catch (e) { }

  function tick(ts) {
    if (!st.active) { return; }
    st.rafTimes.push(ts);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  return true;
})()`;

const STOP_RECORDER_JS = `(function () {
  var st = window.__animBench;
  if (!st) { return null; }
  st.active = false;
  for (var i = 0; i < st.obs.length; i++) {
    try { st.obs[i].disconnect(); } catch (e) { }
  }
  var ts = st.rafTimes;
  var deltas = [];
  for (var j = 1; j < ts.length; j++) {
    deltas.push(+(ts[j] - ts[j - 1]).toFixed(3));
  }
  return {
    deltas: deltas,
    totalMs: ts.length > 1 ? +(ts[ts.length - 1] - ts[0]).toFixed(2) : 0,
    longTasks: st.longTasks,
    loafs: st.loafs
  };
})()`;

/* ───────────────── Metrics & Trace Aggregation ───────────────── */
function quantile(sorted, p) {
  if (!sorted.length) { return 0; }
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

function summarizeFrames(rec) {
  const deltas = (rec && rec.deltas) || [];
  const sorted = deltas.slice().sort((a, b) => a - b);
  let dropped16 = 0;
  let dropped33 = 0;
  let jankMs = 0;
  for (let i = 0; i < deltas.length; i++) {
    const d = deltas[i];
    if (d > 16.7) { dropped16++; }
    if (d > 33.3) { dropped33++; }
    if (d > 16.67) { jankMs += (d - 16.67); }
  }
  const lt = (rec && rec.longTasks) || [];
  const loaf = (rec && rec.loafs) || [];
  return {
    rafFrames: deltas.length,
    durationMs: rec ? rec.totalMs : 0,
    rafP50Ms: +quantile(sorted, 0.5).toFixed(2),
    rafP95Ms: +quantile(sorted, 0.95).toFixed(2),
    rafMaxMs: +(sorted.length ? sorted[sorted.length - 1] : 0).toFixed(2),
    dropped16: dropped16,
    dropped33: dropped33,
    jankMs: +jankMs.toFixed(2),
    longTaskCount: lt.length,
    longTaskTotalMs: +lt.reduce((s, x) => s + (x.dur || 0), 0).toFixed(2),
    longTaskMaxMs: +lt.reduce((m, x) => Math.max(m, x.dur || 0), 0).toFixed(2),
    loafCount: loaf.length,
    loafTotalMs: +loaf.reduce((s, x) => s + (x.dur || 0), 0).toFixed(2),
    loafMaxMs: +loaf.reduce((m, x) => Math.max(m, x.dur || 0), 0).toFixed(2),
    loafBlockingMs: +loaf.reduce((s, x) => s + (x.blocking || 0), 0).toFixed(2)
  };
}

function summarizeTrace(events) {
  const byName = new Map();
  let forcedReflowCount = 0;
  let forcedStyleCount = 0;

  // Match B/E pairs in addition to X (complete) events
  const openStack = new Map();
  const addDur = (name, durMs, ev) => {
    if (!Number.isFinite(durMs) || durMs < 0) { return; }
    let g = byName.get(name);
    if (!g) { g = { count: 0, totalMs: 0, maxMs: 0 }; byName.set(name, g); }
    g.count++;
    g.totalMs += durMs;
    if (durMs > g.maxMs) { g.maxMs = durMs; }

    const bd = ev && ev.args && ev.args.beginData;
    const hasStack = !!(bd && Array.isArray(bd.stackTrace) && bd.stackTrace.length > 0);
    if (hasStack) {
      if (name === 'Layout') { forcedReflowCount++; }
      else if (name === 'UpdateLayoutTree' || name === 'RecalculateStyles') { forcedStyleCount++; }
    }
  };

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.ph === 'X' && typeof e.dur === 'number') {
      addDur(e.name, e.dur / 1000, e);
    } else if (e.ph === 'B') {
      const k = e.pid + ':' + e.tid + ':' + e.name;
      let arr = openStack.get(k);
      if (!arr) { arr = []; openStack.set(k, arr); }
      arr.push(e);
    } else if (e.ph === 'E') {
      const k = e.pid + ':' + e.tid + ':' + e.name;
      const arr = openStack.get(k);
      if (arr && arr.length) {
        const b = arr.pop();
        if (typeof e.ts === 'number' && typeof b.ts === 'number') {
          addDur(e.name, (e.ts - b.ts) / 1000, b);
        }
      }
    }
  }

  const pick = (names) => {
    let count = 0;
    let totalMs = 0;
    let maxMs = 0;
    for (const n of names) {
      const g = byName.get(n);
      if (g) {
        count += g.count;
        totalMs += g.totalMs;
        if (g.maxMs > maxMs) { maxMs = g.maxMs; }
      }
    }
    return { count, totalMs: +totalMs.toFixed(2), maxMs: +maxMs.toFixed(2) };
  };

  const interesting = [
    'Layout', 'UpdateLayoutTree', 'RecalculateStyles', 'UpdateLayerTree', 'PrePaint',
    'Paint', 'CompositeLayers', 'Commit', 'RasterTask', 'FunctionCall', 'EvaluateScript',
    'FireAnimationFrame', 'AnimationFrame', 'EventDispatch', 'TimerFire', 'HitTest',
    'ParseHTML', 'MinorGC', 'MajorGC', 'V8.GCCompactor', 'GPUTask'
  ];
  const topEvents = Array.from(byName.entries())
    .filter(([name]) => interesting.indexOf(name) >= 0)
    .map(([name, g]) => ({
      name,
      count: g.count,
      totalMs: +g.totalMs.toFixed(2),
      maxMs: +g.maxMs.toFixed(2)
    }))
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, 10);

  return {
    eventCount: events.length,
    traceLayout: pick(['Layout']),
    traceRecalcStyle: pick(['UpdateLayoutTree', 'RecalculateStyles']),
    updateLayerTree: pick(['UpdateLayerTree', 'PrePaint']),
    paint: pick(['Paint']),
    composite: pick(['CompositeLayers', 'Commit']),
    raster: pick(['RasterTask']),
    forcedReflowCount,
    forcedStyleCount,
    topEvents
  };
}

/* ───────────────── Scenario Runner ───────────────── */
async function measureScenario(page, id, label, fn) {
  await sleep(220); // settle prior animations
  const errStart = page.errors.length;
  const mBefore = await page.getMetricsMap();
  await page.startTracing();
  await page.ev(START_RECORDER_JS);

  await fn(page);

  await sleep(160); // let final frame commit
  const frameRec = await page.ev(STOP_RECORDER_JS);
  const mAfter = await page.getMetricsMap();
  const traceEvents = await page.stopTracing();
  const errEnd = page.errors.length;

  const delta = (k) => Math.max(0, (mAfter[k] || 0) - (mBefore[k] || 0));
  const frames = summarizeFrames(frameRec);
  const trace = summarizeTrace(traceEvents);

  return {
    id,
    label,
    cdp: {
      layoutCount: Math.round(delta('LayoutCount')),
      layoutDurationMs: +(delta('LayoutDuration') * 1000).toFixed(2),
      recalcStyleCount: Math.round(delta('RecalcStyleCount')),
      recalcStyleDurationMs: +(delta('RecalcStyleDuration') * 1000).toFixed(2),
      scriptDurationMs: +(delta('ScriptDuration') * 1000).toFixed(2),
      taskDurationMs: +(delta('TaskDuration') * 1000).toFixed(2),
      nodesAfter: Math.round(mAfter.Nodes || 0),
      jsHeapUsedMB: +((mAfter.JSHeapUsedSize || 0) / (1024 * 1024)).toFixed(2)
    },
    trace,
    frames,
    consoleErrors: errEnd - errStart
  };
}

/* ───────────────── 6 Core Animation Scenarios ───────────────── */
async function clickNav(page, navKey) {
  await page.ev(`(function(){
    var btns = document.querySelectorAll('.nav-btn[data-nav="${navKey}"]');
    for (var i = 0; i < btns.length; i++) {
      var r = btns[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0) { btns[i].click(); return true; }
    }
    AR.UI.show('${navKey}');
    return true;
  })()`);
}

async function smoothWheelContainer(page, selector, totalDeltaY, steps, stepMs) {
  const pt = await page.ev(`(function(){
    var el = document.querySelector(${JSON.stringify(selector)});
    if (!el) { return null; }
    var r = el.getBoundingClientRect();
    return { x: r.left + r.width * 0.5, y: r.top + Math.min(r.height * 0.5, 260) };
  })()`);
  if (!pt) { return; }
  const perStep = totalDeltaY / steps;
  for (let i = 0; i < steps; i++) {
    await page.wheelScroll(pt.x, pt.y, perStep);
    await sleep(stepMs);
  }
}

const SCENARIOS = [
  {
    id: 'tab_transitions',
    label: 'Tab transitions (Today -> Week -> Plan/Custom -> Settings -> Today x2)',
    run: async (page) => {
      await clickNav(page, 'today');
      await sleep(180);
      const seq = ['week', 'custom', 'settings', 'today', 'week', 'custom', 'settings', 'today'];
      for (const tab of seq) {
        await clickNav(page, tab);
        await sleep(420);
      }
    }
  },
  {
    id: 'modal_sheet',
    label: 'Modal & bottom-sheet open/close (Course detail, DayShift, Conflicts, Event)',
    run: async (page) => {
      await clickNav(page, 'week');
      await sleep(320);

      // 1. Course block modal open/close x2
      for (let i = 0; i < 2; i++) {
        await page.ev(`(function(){
          var blks = document.querySelectorAll('#view-week .wt-block');
          var el = blks[${i} % Math.max(1, blks.length)];
          if (el) { el.click(); return true; }
          return false;
        })()`);
        await sleep(380);
        await page.ev('AR.onBack(); true');
        await sleep(280);
      }

      // 2. DayShift modal open/close
      await page.ev("var b = document.getElementById('btnDayShift'); if (b) { b.click(); } true");
      await sleep(380);
      await page.ev('AR.onBack(); true');
      await sleep(280);

      // 3. Conflicts modal open/close
      await page.ev("var b = document.getElementById('btnConflicts'); if (b) { b.click(); } true");
      await sleep(380);
      await page.ev('AR.onBack(); true');
      await sleep(280);

      // 4. Custom tab agenda detail / overview modal
      await clickNav(page, 'custom');
      await sleep(300);
      await page.ev(`(function(){
        var row = document.querySelector('#view-custom .cm-line');
        if (row) { row.click(); return true; }
        return false;
      })()`);
      await sleep(380);
      await page.ev('AR.onBack(); true');
      await sleep(280);
    }
  },
  {
    id: 'settings_subpage',
    label: 'Settings subpage push & pop (4 categories)',
    run: async (page) => {
      await clickNav(page, 'settings');
      await sleep(300);
      const cats = ['appearance', 'layout', 'timetable', 'whisper'];
      for (const c of cats) {
        await page.ev(`(function(){
          var head = document.querySelector('#set-${c} .set-cat-head');
          if (head) { head.click(); return true; }
          if (AR.Panels && AR.Panels.openSettingsCat) { AR.Panels.openSettingsCat('${c}'); return true; }
          return false;
        })()`);
        await sleep(380);
        await page.ev(`(function(){
          var back = document.getElementById('settingsBackBtn');
          if (back && !back.hidden) { back.click(); return true; }
          AR.onBack();
          return true;
        })()`);
        await sleep(320);
      }
    }
  },
  {
    id: 'schedule_week_card',
    label: 'Schedule week switch, month toggle & Today zone/card expand-collapse',
    run: async (page) => {
      // Part A: Week switches & Week<->Month toggle
      await clickNav(page, 'week');
      await sleep(280);
      for (let i = 0; i < 3; i++) {
        await page.ev("document.getElementById('btnNextWeek').click(); true");
        await sleep(260);
      }
      for (let i = 0; i < 2; i++) {
        await page.ev("document.getElementById('btnPrevWeek').click(); true");
        await sleep(260);
      }
      await page.ev("var m = document.querySelector('#weekMode [data-mode=\"month\"]'); if (m) { m.click(); } true");
      await sleep(360);
      await page.ev("var w = document.querySelector('#weekMode [data-mode=\"week\"]'); if (w) { w.click(); } true");
      await sleep(340);
      await page.ev("document.getElementById('btnThisWeek').click(); true");
      await sleep(240);

      // Part B: Today 3-zone expand & collapse (morphRects / FLIP / ripple)
      await clickNav(page, 'today');
      await sleep(300);
      const zones = ['today', 'week', 'next'];
      for (const z of zones) {
        await page.ev(`(function(){
          var b = document.querySelector('.zone-toggle[data-zone-toggle="${z}"]');
          if (b) { b.click(); return true; }
          return false;
        })()`);
        await sleep(560);
        await page.ev(`(function(){
          var b = document.querySelector('.zone-toggle[data-zone-toggle="${z}"]');
          if (b) { b.click(); return true; }
          return false;
        })()`);
        await sleep(380);
      }

      // Part C: Collapsible card groups in Custom tab
      await clickNav(page, 'custom');
      await sleep(260);
      for (let t = 0; t < 2; t++) {
        await page.ev(`(function(){
          var heads = document.querySelectorAll('#view-custom .cm-group-head, #view-custom .fc-other-head');
          for (var i = 0; i < Math.min(2, heads.length); i++) { heads[i].click(); }
          return heads.length;
        })()`);
        await sleep(260);
      }
    }
  },
  {
    id: 'whisper_flow',
    label: 'Whisper overlay open, card scroll, TOC fold, action sheet, composer, close',
    run: async (page) => {
      await clickNav(page, 'today');
      await sleep(200);

      // Open Whisper overlay -> shelf
      await page.ev('AR.Whisper.open(); true');
      await sleep(420);

      // Click first book card -> reading view (.cards layout, 48 entries)
      await page.ev(`(function(){
        var bk = document.querySelector('#shelfList .book');
        if (bk) { bk.click(); return true; }
        if (window.__whisper && window.__whisper.openBook) { window.__whisper.openBook('b_bench_1'); return true; }
        return false;
      })()`);
      await sleep(400);

      // Smooth scroll down and back up through diary cards
      await smoothWheelContainer(page, '#wBody', 1400, 20, 22);
      await sleep(100);
      await smoothWheelContainer(page, '#wBody', -1400, 20, 22);
      await sleep(120);

      // Open TOC drawer -> fold/unfold month accordions -> close TOC
      await page.ev("window.__whisper.toc('right'); true");
      await sleep(360);
      for (let f = 0; f < 2; f++) {
        await page.ev(`(function(){
          var m = document.querySelector('#tocList .m-toggle');
          if (m) { m.click(); return true; }
          return false;
        })()`);
        await sleep(260);
      }
      await page.ev('AR.onBack(); true');
      await sleep(300);

      // Open entry bottom action sheet via long-press -> close sheet
      await page.ev(`(function(){
        var ent = document.querySelector('#wBody .entry[data-eid]');
        if (!ent) { return false; }
        var r = ent.getBoundingClientRect();
        var opt = { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + 24, pointerId: 31, isPrimary: true };
        ent.dispatchEvent(new PointerEvent('pointerdown', opt));
        return new Promise(function (res) {
          setTimeout(function () {
            ent.dispatchEvent(new PointerEvent('pointerup', opt));
            res(true);
          }, 580);
        });
      })()`);
      await sleep(300);
      await page.ev('AR.onBack(); true');
      await sleep(280);

      // Open composer sheet -> close composer
      await page.ev("var w = document.getElementById('wWrite'); if (w) { w.click(); } true");
      await sleep(360);
      await page.ev('AR.onBack(); true');
      await sleep(280);

      // Back to shelf -> close Whisper overlay
      await page.ev('AR.onBack(); true');
      await sleep(320);
      await page.ev('AR.onBack(); true');
      await sleep(340);
    }
  },
  {
    id: 'continuous_scroll',
    label: 'Continuous list/page scroll smoothness (Custom/Plan, Week grid, Today)',
    run: async (page) => {
      // 1. Custom / Plan dense module list scroll
      await clickNav(page, 'custom');
      await sleep(280);
      await smoothWheelContainer(page, '#view-custom .pane-scroll', 1400, 28, 18);
      await sleep(80);
      await smoothWheelContainer(page, '#view-custom .pane-scroll', -1400, 28, 18);
      await sleep(120);

      // 2. Week schedule grid scroll
      await clickNav(page, 'week');
      await sleep(280);
      await smoothWheelContainer(page, '#weekGridWrap', 700, 18, 18);
      await sleep(60);
      await smoothWheelContainer(page, '#weekGridWrap', -700, 18, 18);
      await sleep(120);

      // 3. Today timeline scroll
      await clickNav(page, 'today');
      await sleep(280);
      await smoothWheelContainer(page, '#todayBody', 600, 16, 18);
      await sleep(60);
      await smoothWheelContainer(page, '#todayBody', -600, 16, 18);
    }
  }
];

function computeAggregate(results) {
  const sum = (fn) => results.reduce((acc, r) => acc + fn(r), 0);
  const max = (fn) => results.reduce((acc, r) => Math.max(acc, fn(r)), 0);
  const avg = (fn) => results.length ? sum(fn) / results.length : 0;

  // Merge top trace events across all scenarios
  const traceAgg = new Map();
  for (const r of results) {
    for (const ev of r.trace.topEvents) {
      let g = traceAgg.get(ev.name);
      if (!g) { g = { name: ev.name, count: 0, totalMs: 0, maxMs: 0 }; traceAgg.set(ev.name, g); }
      g.count += ev.count;
      g.totalMs += ev.totalMs;
      if (ev.maxMs > g.maxMs) { g.maxMs = ev.maxMs; }
    }
  }
  const topTraceEvents = Array.from(traceAgg.values())
    .map((g) => ({ name: g.name, count: g.count, totalMs: +g.totalMs.toFixed(2), maxMs: +g.maxMs.toFixed(2) }))
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, 12);

  return {
    layoutCount: sum((r) => r.cdp.layoutCount),
    layoutDurationMs: +sum((r) => r.cdp.layoutDurationMs).toFixed(2),
    recalcStyleCount: sum((r) => r.cdp.recalcStyleCount),
    recalcStyleDurationMs: +sum((r) => r.cdp.recalcStyleDurationMs).toFixed(2),
    scriptDurationMs: +sum((r) => r.cdp.scriptDurationMs).toFixed(2),
    taskDurationMs: +sum((r) => r.cdp.taskDurationMs).toFixed(2),
    updateLayerTreeMs: +sum((r) => r.trace.updateLayerTree.totalMs).toFixed(2),
    paintMs: +sum((r) => r.trace.paint.totalMs).toFixed(2),
    compositeMs: +sum((r) => r.trace.composite.totalMs).toFixed(2),
    rasterMs: +sum((r) => r.trace.raster.totalMs).toFixed(2),
    forcedReflowCount: sum((r) => r.trace.forcedReflowCount),
    forcedStyleCount: sum((r) => r.trace.forcedStyleCount),
    rafFrames: sum((r) => r.frames.rafFrames),
    rafP50AvgMs: +avg((r) => r.frames.rafP50Ms).toFixed(2),
    rafP95MaxMs: +max((r) => r.frames.rafP95Ms).toFixed(2),
    rafMaxMs: +max((r) => r.frames.rafMaxMs).toFixed(2),
    dropped16: sum((r) => r.frames.dropped16),
    dropped33: sum((r) => r.frames.dropped33),
    jankMs: +sum((r) => r.frames.jankMs).toFixed(2),
    longTaskCount: sum((r) => r.frames.longTaskCount),
    longTaskTotalMs: +sum((r) => r.frames.longTaskTotalMs).toFixed(2),
    loafCount: sum((r) => r.frames.loafCount),
    loafTotalMs: +sum((r) => r.frames.loafTotalMs).toFixed(2),
    loafBlockingMs: +sum((r) => r.frames.loafBlockingMs).toFixed(2),
    consoleErrors: sum((r) => r.consoleErrors),
    topTraceEvents
  };
}

function averageRuns(runReports) {
  if (runReports.length === 1) { return runReports[0]; }
  const first = runReports[0];
  const n = runReports.length;
  const avgNum = (arr) => +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2);
  const avgInt = (arr) => Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);

  const scenarios = first.scenarios.map((sc, idx) => {
    const group = runReports.map((rr) => rr.scenarios[idx]);
    return {
      id: sc.id,
      label: sc.label,
      cdp: {
        layoutCount: avgInt(group.map((g) => g.cdp.layoutCount)),
        layoutDurationMs: avgNum(group.map((g) => g.cdp.layoutDurationMs)),
        recalcStyleCount: avgInt(group.map((g) => g.cdp.recalcStyleCount)),
        recalcStyleDurationMs: avgNum(group.map((g) => g.cdp.recalcStyleDurationMs)),
        scriptDurationMs: avgNum(group.map((g) => g.cdp.scriptDurationMs)),
        taskDurationMs: avgNum(group.map((g) => g.cdp.taskDurationMs)),
        nodesAfter: avgInt(group.map((g) => g.cdp.nodesAfter)),
        jsHeapUsedMB: avgNum(group.map((g) => g.cdp.jsHeapUsedMB))
      },
      trace: {
        eventCount: avgInt(group.map((g) => g.trace.eventCount)),
        traceLayout: {
          count: avgInt(group.map((g) => g.trace.traceLayout.count)),
          totalMs: avgNum(group.map((g) => g.trace.traceLayout.totalMs)),
          maxMs: avgNum(group.map((g) => g.trace.traceLayout.maxMs))
        },
        traceRecalcStyle: {
          count: avgInt(group.map((g) => g.trace.traceRecalcStyle.count)),
          totalMs: avgNum(group.map((g) => g.trace.traceRecalcStyle.totalMs)),
          maxMs: avgNum(group.map((g) => g.trace.traceRecalcStyle.maxMs))
        },
        updateLayerTree: {
          count: avgInt(group.map((g) => g.trace.updateLayerTree.count)),
          totalMs: avgNum(group.map((g) => g.trace.updateLayerTree.totalMs)),
          maxMs: avgNum(group.map((g) => g.trace.updateLayerTree.maxMs))
        },
        paint: {
          count: avgInt(group.map((g) => g.trace.paint.count)),
          totalMs: avgNum(group.map((g) => g.trace.paint.totalMs)),
          maxMs: avgNum(group.map((g) => g.trace.paint.maxMs))
        },
        composite: {
          count: avgInt(group.map((g) => g.trace.composite.count)),
          totalMs: avgNum(group.map((g) => g.trace.composite.totalMs)),
          maxMs: avgNum(group.map((g) => g.trace.composite.maxMs))
        },
        raster: {
          count: avgInt(group.map((g) => g.trace.raster.count)),
          totalMs: avgNum(group.map((g) => g.trace.raster.totalMs)),
          maxMs: avgNum(group.map((g) => g.trace.raster.maxMs))
        },
        forcedReflowCount: avgInt(group.map((g) => g.trace.forcedReflowCount)),
        forcedStyleCount: avgInt(group.map((g) => g.trace.forcedStyleCount)),
        topEvents: sc.trace.topEvents
      },
      frames: {
        rafFrames: avgInt(group.map((g) => g.frames.rafFrames)),
        durationMs: avgNum(group.map((g) => g.frames.durationMs)),
        rafP50Ms: avgNum(group.map((g) => g.frames.rafP50Ms)),
        rafP95Ms: avgNum(group.map((g) => g.frames.rafP95Ms)),
        rafMaxMs: avgNum(group.map((g) => g.frames.rafMaxMs)),
        dropped16: avgInt(group.map((g) => g.frames.dropped16)),
        dropped33: avgInt(group.map((g) => g.frames.dropped33)),
        jankMs: avgNum(group.map((g) => g.frames.jankMs)),
        longTaskCount: avgInt(group.map((g) => g.frames.longTaskCount)),
        longTaskTotalMs: avgNum(group.map((g) => g.frames.longTaskTotalMs)),
        longTaskMaxMs: avgNum(group.map((g) => g.frames.longTaskMaxMs)),
        loafCount: avgInt(group.map((g) => g.frames.loafCount)),
        loafTotalMs: avgNum(group.map((g) => g.frames.loafTotalMs)),
        loafMaxMs: avgNum(group.map((g) => g.frames.loafMaxMs)),
        loafBlockingMs: avgNum(group.map((g) => g.frames.loafBlockingMs))
      },
      consoleErrors: group.reduce((a, g) => a + g.consoleErrors, 0)
    };
  });

  return Object.assign({}, first, {
    runsAveraged: n,
    scenarios,
    aggregate: computeAggregate(scenarios),
    totalConsoleErrors: runReports.reduce((a, r) => a + r.totalConsoleErrors, 0)
  });
}

function formatRatio(before, after) {
  if (!before && !after) { return '1.00x (0%)'; }
  if (!after) { return 'inf (-100%)'; }
  const ratio = before / after;
  const pct = ((before - after) / Math.max(0.0001, before)) * 100;
  const sign = pct >= 0 ? '-' : '+';
  return ratio.toFixed(2) + 'x (' + sign + Math.abs(pct).toFixed(1) + '%)';
}

function printReport(report, baseline) {
  console.log('\n=== Abbey Road Animation Performance Benchmark ===');
  console.log('Browser:', report.meta.browserProduct || report.meta.browserBin,
    '| Viewport:', report.meta.viewport, '| GPU:', report.meta.disableGpu ? 'disabled' : 'enabled');
  console.log('Seeded:', JSON.stringify(report.seed));
  console.log('');

  const header = '| Scenario | Layout (# / ms) | RecalcStyle (# / ms) | Script ms | Layer+Paint+Comp ms | rAF P50 / P95 / Max ms | Drop >16.7 / >33.3 | Jank ms | LoAF / LT | Err |';
  const sep    = '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|';
  console.log(header);
  console.log(sep);
  for (const s of report.scenarios) {
    const lpc = +(s.trace.updateLayerTree.totalMs + s.trace.paint.totalMs + s.trace.composite.totalMs).toFixed(2);
    console.log(
      `| ${s.id} `
      + `| ${s.cdp.layoutCount} / ${s.cdp.layoutDurationMs} `
      + `| ${s.cdp.recalcStyleCount} / ${s.cdp.recalcStyleDurationMs} `
      + `| ${s.cdp.scriptDurationMs} `
      + `| ${lpc} (${s.trace.updateLayerTree.totalMs}+${s.trace.paint.totalMs}+${s.trace.composite.totalMs}) `
      + `| ${s.frames.rafP50Ms} / ${s.frames.rafP95Ms} / ${s.frames.rafMaxMs} `
      + `| ${s.frames.dropped16} / ${s.frames.dropped33} `
      + `| ${s.frames.jankMs} `
      + `| ${s.frames.loafCount} / ${s.frames.longTaskCount} `
      + `| ${s.consoleErrors} |`
    );
  }
  const a = report.aggregate;
  const aggLpc = +(a.updateLayerTreeMs + a.paintMs + a.compositeMs).toFixed(2);
  console.log(
    `| **TOTAL** `
    + `| **${a.layoutCount} / ${a.layoutDurationMs}** `
    + `| **${a.recalcStyleCount} / ${a.recalcStyleDurationMs}** `
    + `| **${a.scriptDurationMs}** `
    + `| **${aggLpc}** (${a.updateLayerTreeMs}+${a.paintMs}+${a.compositeMs}) `
    + `| **${a.rafP50AvgMs} / ${a.rafP95MaxMs} / ${a.rafMaxMs}** `
    + `| **${a.dropped16} / ${a.dropped33}** `
    + `| **${a.jankMs}** `
    + `| **${a.loafCount} / ${a.longTaskCount}** `
    + `| **${report.totalConsoleErrors}** |`
  );

  console.log('\nTop Trace Events (Aggregate):');
  for (const ev of a.topTraceEvents) {
    console.log(`  - ${ev.name.padEnd(22)} total=${String(ev.totalMs).padStart(8)} ms  count=${String(ev.count).padStart(5)}  max=${String(ev.maxMs).padStart(7)} ms`);
  }
  console.log(`Forced sync reflows (trace stack): Layout=${a.forcedReflowCount}, Style=${a.forcedStyleCount}`);
  console.log(`Total console errors: ${report.totalConsoleErrors}`);

  if (baseline && baseline.aggregate) {
    const b = baseline.aggregate;
    console.log('\n=== BEFORE vs AFTER Comparison ===');
    const rows = [
      ['LayoutDuration (ms)', b.layoutDurationMs, a.layoutDurationMs],
      ['LayoutCount', b.layoutCount, a.layoutCount],
      ['RecalcStyleDuration (ms)', b.recalcStyleDurationMs, a.recalcStyleDurationMs],
      ['RecalcStyleCount', b.recalcStyleCount, a.recalcStyleCount],
      ['ScriptDuration (ms)', b.scriptDurationMs, a.scriptDurationMs],
      ['UpdateLayerTree (ms)', b.updateLayerTreeMs, a.updateLayerTreeMs],
      ['Paint (ms)', b.paintMs, a.paintMs],
      ['Composite (ms)', b.compositeMs, a.compositeMs],
      ['Total Jank >16.67ms (ms)', b.jankMs, a.jankMs],
      ['Dropped Frames >16.7ms', b.dropped16, a.dropped16],
      ['Dropped Frames >33.3ms', b.dropped33, a.dropped33],
      ['Max Frame Delta (ms)', b.rafMaxMs, a.rafMaxMs],
      ['Long Animation Frames', b.loafCount, a.loafCount]
    ];
    console.log('| Metric | Before | After | Speedup / Change |');
    console.log('|---|---:|---:|---:|');
    for (const [name, bv, av] of rows) {
      console.log(`| ${name} | ${bv} | ${av} | ${formatRatio(bv, av)} |`);
    }
  }
}

async function runSinglePass(opts, captureScreenshotPath) {
  const server = await serveApp();
  const port = server.address().port;
  const { proc, page, profile, browserBin, versionInfo } = await launchBrowser(port, opts);

  try {
    await page.send('Runtime.enable');
    await page.send('Page.enable');
    await page.send('Log.enable');
    await page.send('Performance.enable', { timeDomain: 'timeTicks' });
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: opts.dpr,
      mobile: true
    });

    const READY = "!!(window.AR && window.AR.Store && window.AR.UI && window.AR.Load && window.AR.Whisper)";
    let ready = false;
    for (let i = 0; i < 60; i++) {
      if (await page.ev(READY).catch(() => false)) { ready = true; break; }
      await sleep(150);
    }
    if (!ready) { throw new Error('Abbey Road app failed to initialize'); }

    // Prevent exitApp side effects during back-key sweeps
    await page.ev("try { AR.Bridge.exitApp = function () {}; } catch (e) {} true");

    // Seed rich realistic dataset
    const seedInfo = await page.ev(SEED_SCRIPT);
    await sleep(450);

    // Capture baseline/after screenshot on seeded Today view before warmup
    if (captureScreenshotPath) {
      await clickNav(page, 'today');
      await sleep(450);
      await page.screenshot(captureScreenshotPath);
    }

    // Short warmup pass so JIT/fonts/lazy modules are warm before measurement
    await clickNav(page, 'week');
    await sleep(220);
    await clickNav(page, 'custom');
    await sleep(220);
    await clickNav(page, 'settings');
    await sleep(220);
    await clickNav(page, 'today');
    await sleep(300);

    const scenarioResults = [];
    for (const sc of SCENARIOS) {
      const res = await measureScenario(page, sc.id, sc.label, sc.run);
      scenarioResults.push(res);
    }

    return {
      meta: {
        timestamp: new Date().toISOString(),
        browserBin,
        browserProduct: versionInfo.Browser || '',
        viewport: `${opts.width}x${opts.height}@${opts.dpr}x`,
        disableGpu: opts.disableGpu
      },
      seed: seedInfo,
      scenarios: scenarioResults,
      aggregate: computeAggregate(scenarioResults),
      totalConsoleErrors: page.errors.length,
      errors: page.errors.slice()
    };
  } finally {
    page.close();
    try { proc.kill('SIGTERM'); } catch (e) { }
    await sleep(150);
    try { proc.kill('SIGKILL'); } catch (e) { }
    try { server.close(); } catch (e) { }
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const reports = [];
  for (let r = 0; r < opts.runs; r++) {
    const shotPath = (r === 0 && opts.screenshot) ? opts.screenshot : '';
    reports.push(await runSinglePass(opts, shotPath));
  }
  const finalReport = averageRuns(reports);

  let baseline = null;
  if (opts.compare && fs.existsSync(opts.compare)) {
    baseline = JSON.parse(fs.readFileSync(opts.compare, 'utf8'));
  }

  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, JSON.stringify(finalReport, null, 2));
  printReport(finalReport, baseline);
  console.log('\nSaved JSON report -> ' + opts.out);
  if (opts.screenshot) {
    console.log('Saved screenshot  -> ' + opts.screenshot);
  }
  if (finalReport.totalConsoleErrors > 0) {
    console.error('\nFAIL: Console errors detected:\n' + finalReport.errors.join('\n'));
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
