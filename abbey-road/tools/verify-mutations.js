/**
 * verify-mutations.js —— 把修过的错「放回去」，确认测试真的会红
 *
 *   node tools/verify-mutations.js          # 只跑快的（隔离副本并发，默认最多 6 并发）
 *   node tools/verify-mutations.js --e2e    # 再加上真浏览器 E2E 变异（返回栈/锁门禁/卡片流/层级）
 *   node tools/verify-mutations.js --jobs=4 # 指定并发数
 *   node tools/verify-mutations.js --no-final # 跳过末尾复原全量重跑（外层已跑过全绿时用）
 *
 * 一个从没红过的检查等于没加。这个脚本就是用来证明它红得起来。
 * 所有变异都在 /tmp 独立隔离副本中执行，绝不修改工作区源文件。
 */
const fs = require('fs');
const cp = require('child_process');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const SYNC = path.join(ROOT, 'app/js/sync.js');
const WORKER = path.join(ROOT, 'tools/cloudflare/worker.js');
const UPD_WORKER = path.join(ROOT, 'tools/cloudflare/update-worker.js');
const BOOT = path.join(ROOT, 'app/js/boot.js');
const WHISPER = path.join(ROOT, 'app/js/whisper.js');
const WHISPER_CSS = path.join(ROOT, 'app/css/whisper.css');
const APP_CSS = path.join(ROOT, 'app/css/app.css');
const CORE = path.join(ROOT, 'app/js/core.js');
const UI_JS = path.join(ROOT, 'app/js/ui.js');
const PANELS = path.join(ROOT, 'app/js/panels.js');
const WIDGET = path.join(ROOT, 'app/js/widgetdata.js');
const MAIN_JAVA = path.join(ROOT, 'android/src/com/etoilezzz/allegro/MainActivity.java');
const withE2E = process.argv.indexOf('--e2e') >= 0;
const skipFinal = process.argv.indexOf('--no-final') >= 0;
const jobsArg = process.argv.find((a) => a.indexOf('--jobs=') === 0);
const DEFAULT_JOBS = Math.min(6, Math.max(2, (os.cpus && os.cpus().length) || 4));
const JOBS = jobsArg ? Math.max(1, parseInt(jobsArg.slice(7), 10) || DEFAULT_JOBS) : DEFAULT_JOBS;

let NEED_SQLITE_FLAG = false;
try { require('node:sqlite'); } catch (e) { NEED_SQLITE_FLAG = true; }
const SQLITE_SCRIPTS = new Set(['verify-whisper-sync.js', 'verify-pocket-sync.js', 'verify-whisper-e2e.js']);

function runAsync(script, cwd) {
  return new Promise((resolve) => {
    const args = (NEED_SQLITE_FLAG && SQLITE_SCRIPTS.has(script))
      ? ['--experimental-sqlite', 'tools/' + script]
      : ['tools/' + script];
    const child = cp.spawn(process.execPath, args, {
      cwd: cwd || ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (err) => { resolve({ out: out + '\n' + err.message, code: 1 }); });
    child.on('close', (code) => { resolve({ out: out, code: code == null ? 1 : code }); });
  });
}
function summarize(out) {
  const lines = out.split(/\r?\n/);
  return (lines.filter((l) => /通过 \/ .*失败|通过\s+\d+\s+项，失败\s+\d+\s+项/.test(l))[0] || lines[0] || '（没有输出）').trim();
}

const cases = [];
function expect(label, file, broken, script) {
  const orig = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);
  cases.push({ label, rel, orig, broken, script, untouched: broken === orig });
}

const syncOrig = fs.readFileSync(SYNC, 'utf8');
const workerOrig = fs.readFileSync(WORKER, 'utf8');
const updWorkerOrig = fs.readFileSync(UPD_WORKER, 'utf8');
const bootOrig = fs.readFileSync(BOOT, 'utf8');
const whisperOrig = fs.readFileSync(WHISPER, 'utf8');
const whisperCssOrig = fs.readFileSync(WHISPER_CSS, 'utf8');
const appCssOrig = fs.readFileSync(APP_CSS, 'utf8');
const coreOrig = fs.readFileSync(CORE, 'utf8');
const uiOrig = fs.readFileSync(UI_JS, 'utf8');
const panelsOrig = fs.readFileSync(PANELS, 'utf8');
const widgetOrig = fs.readFileSync(WIDGET, 'utf8');
const javaOrig = fs.readFileSync(MAIN_JAVA, 'utf8');

expect('M1  If-Match 传回对象（0.5.3a 的写法）',
  SYNC,
  syncOrig.replace(
    "return apiCall('PUT', '/blob/' + encodeURIComponent(ns), { envelope: JSON.stringify(env) }, rev);",
    "return apiCall('PUT', '/blob/' + encodeURIComponent(ns), { envelope: JSON.stringify(env) }, { 'If-Match': String(rev) });"
  ),
  'verify-whisper-sync.js');

expect('M2  Worker 不再给命名空间补种子行',
  WORKER,
  workerOrig.replace(/\n\s*await env\.DB\.prepare\(\s*\n\s*'INSERT OR IGNORE INTO blob_state[^;]*?\.run\(\);/, ''),
  'verify-whisper-sync.js');

expect('M3  whisper.js mergeBlob 忽略 remote.personas',
  WHISPER,
  whisperOrig.replace(
    "S.personas = mergeListLWW(S.personas, remote.personas, 'personas', tombMap);",
    "/* mutated: drop personas merge */"
  ),
  'verify-whisper-sync.js');

expect('M4  whisper.js mergeBlob 用本地 books 无条件覆盖远端',
  WHISPER,
  whisperOrig.replace(
    "S.books = mergeListLWW(S.books, remote.books, 'books', tombMap);",
    "var _bm = {}; (remote.books || []).forEach(function (b) { _bm[b.id] = b; }); (S.books || []).forEach(function (b) { _bm[b.id] = b; }); S.books = Object.keys(_bm).map(function (k) { return _bm[k]; });"
  ),
  'verify-whisper-sync.js');

expect('M5  whisper.js stampNow 不再写 updatedMs / updatedAt',
  WHISPER,
  whisperOrig.replace(
    "function stampNow(rec) {\n    if (!rec) { return rec; }",
    "function stampNow(rec) {\n    return rec;"
  ),
  'verify-whisper-sync.js');

expect('M6  whisper.css 重新引入 color-mix()',
  WHISPER_CSS,
  whisperCssOrig.replace(
    'var(--w-a1-22,rgba(141,198,205,.22))',
    'color-mix(in srgb,var(--w-a1) 22%,transparent)'
  ),
  'verify-compat-static.js');

expect('M7  update-worker.js 退回会丢建表语句的 indexOf("--") !== 0 切分',
  UPD_WORKER,
  updWorkerOrig.replace(
    "  const clean = String(sql || '')\n    .split(/\\r?\\n/)\n    .filter((l) => !/^\\s*--/.test(l))\n    .join('\\n');\n  return clean.split(';').map((s) => s.trim()).filter(Boolean);",
    "  return String(sql || '').split(';').map((s) => s.trim()).filter((s) => s && s.indexOf('--') !== 0);"
  ),
  'verify-whisper-sync.js');

expect('M8  whisper.js resetAll 清空时不再调用 pushCloudWipe()',
  WHISPER,
  whisperOrig.replace(
    "var canClearCloud = !!(opts.clearCloud && window.AR && AR.Sync && AR.Sync.status && AR.Sync.status().configured);",
    "var canClearCloud = false;"
  ),
  'verify-whisper-sync.js');

expect('M9  sync.js blobDecrypt 错口令不再标注 BAD_PASSPHRASE',
  SYNC,
  syncOrig.replace(
    "          e.code = 'BAD_PASSPHRASE';\n          throw e;",
    "          throw e;"
  ),
  'verify-whisper-sync.js');

if (withE2E) {
  expect('M10 boot.js 不再把返回交给日记',
    BOOT,
    bootOrig.replace(/\n\s*if \(AR\.Whisper && AR\.Whisper\.handleBack && AR\.Whisper\.handleBack\(\)\) \{ return; \}/, ''),
    'verify-whisper-e2e.js');

  expect('M11 客户端 If-Match 传回对象（真浏览器）',
    SYNC,
    syncOrig.replace(
      "return apiCall('PUT', '/blob/' + encodeURIComponent(ns), { envelope: JSON.stringify(env) }, rev);",
      "return apiCall('PUT', '/blob/' + encodeURIComponent(ns), { envelope: JSON.stringify(env) }, { 'If-Match': String(rev) });"
    ),
    'verify-whisper-e2e.js');

  expect('M12 whisper.js renderCards 去掉 data-eid',
    WHISPER,
    whisperOrig.replace(
      "h += '<div class=\"entry\" data-eid=\"' + e.id + '\"><div class=\"hd\">'",
      "h += '<div class=\"entry\"><div class=\"hd\">'"
    ),
    'verify-whisper-e2e.js');

  expect('M13 app.css 把 .cp-root z-index 降回 66（被 #whRoot 遮挡）',
    APP_CSS,
    appCssOrig.replace(
      'position: fixed; inset: 0; z-index: 9600;',
      'position: fixed; inset: 0; z-index: 66;'
    ),
    'verify-compat-static.js');

  expect('M14 whisper.js openTrash 绕过解锁门禁',
    WHISPER,
    whisperOrig.replace(
      "    trash: function () {\n      var fromOutside = !currentScreen();\n      requireUnlock(function () { openTrash(fromOutside ? 'close' : ''); });\n    },",
      "    trash: function () { openTrash(); },"
    ),
    'verify-whisper-e2e.js');
}

/* ── Batch 2 (M15–M22)：五大修复域变异反证 ── */
expect('M15 core.js applyMerge 把 return state; 移回清理逻辑之前（死代码回归）',
  CORE,
  coreOrig.replace(
    "    /* v0.5.1：合并可能给记录换 id（冲突副本），个性化通知的 key 要跟着搬，并清掉孤儿 */\n    try {\n      if (plan.maps && plan.maps.course) { remapCourseOverrides(plan.maps.course); }\n      pruneEmptySemesters();   // v0.5.1a：合并可能带进空学期\n      pruneDuplicateBuiltInTypes();\n      cleanOrphanOverrides();\n    } catch (e) { }\n    save(true);\n    return state;",
    "    save(true);\n    return state;\n    try {\n      if (plan.maps && plan.maps.course) { remapCourseOverrides(plan.maps.course); }\n      pruneEmptySemesters();\n      pruneDuplicateBuiltInTypes();\n      cleanOrphanOverrides();\n    } catch (e) { }"
  ),
  'test-logic.js');

expect('M16 core.js semesterList 不再过滤 deletedAt 软删学期',
  CORE,
  coreOrig.replace(
    "  function semesterList() {\n    var list = liveOnly(state.semesters || []);",
    "  function semesterList() {\n    var list = (state.semesters || []).slice();"
  ),
  'test-logic.js');

expect('M17 core.js reportStats(todo) 让 weekly 任务回退按每日 7x 累加',
  CORE,
  coreOrig.replace(
    "        if (cad.type === 'weekly') {",
    "        if (false && cad.type === 'weekly') {"
  ),
  'verify-report.js');

expect('M18 ui.js 日程年度柱状图退回读取 m0.count（恒为 0）',
  UI_JS,
  uiOrig.replace(
    "    return (m0.cls || 0) + (m0.ev || 0) + (m0.d || 0);",
    "    return m0.count || 0;"
  ),
  'verify-report.js');

expect('M19 core.js planMerge 不再检查本地 state.tombstones（清空回收站后旧备份复活）',
  CORE,
  coreOrig.replace(
    "          var ltDel = hadExplicitId ? localTomb[table + ':' + rec.id] : '';",
    "          var ltDel = '';"
  ),
  'verify-tasks-compat.js');

expect('M20 panels.js panelNotify 开启提醒开关脱钩 AR.Reminders',
  PANELS,
  panelsOrig.replace(
    "    box.appendChild(rowSwitch('开启提醒', '课程、日程、作业与任务统一提醒', anyOn, function (v) {\n      n.enabled = !!v;\n      if (!n.daily || typeof n.daily !== 'object') { n.daily = {}; }\n      n.daily.enabled = !!v;\n      AR.Store.save(true);",
    "    box.appendChild(rowSwitch('开启提醒', '课程、日程、作业与任务统一提醒', anyOn, function (v) {\n      n.enabled = !!v;\n      if (!n.daily || typeof n.daily !== 'object') { n.daily = {}; }\n      n.daily.enabled = !!v;\n      AR.Store.save(true);\n      return;"
  ),
  'verify-panels-dom.js');

expect('M21 widgetdata.js 模式 B 退回按原始下标 i < 4 截断',
  WIDGET,
  widgetOrig.replace(
    "    for (var i = 0; i < items.length && payload.today.length < 4; i++) {",
    "    for (var i = 0; i < items.length && i < 4; i++) {"
  ),
  'test-logic.js');

expect('M22 MainActivity.java 移除 1 参 beep(String kind) 重载',
  MAIN_JAVA,
  javaOrig.replace(/\r?\n\s*\/\*\*[^\n]*call\('beep'[^\n]*\r?\n\s*@JavascriptInterface\r?\n\s*public void beep\(final String kind\)\s*\{\r?\n\s*beep\(\);\r?\n\s*\}/, ''),
  'verify-compat-static.js');

/* ── v0.5.5 变异反证（M23–M26） ── */
expect('M23 sync.js onLocalSave 忽略 syncConfigEnabled === false（同步未真正解耦）',
  SYNC,
  syncOrig.replace(
    "if (!isConfigured() || cfg.syncConfigEnabled === false) { return; }",
    "if (!isConfigured()) { return; }"
  ),
  'verify-sync.js');

expect('M24 whisper.js mergeListLWW 丢失并发条目评论合并（r.comments 被覆盖）',
  WHISPER,
  whisperOrig.replace(
    "var mergedC = mergeListLWW(item.comments, r.comments, 'comments', tombMap);",
    "var mergedC = item.comments || [];"
  ),
  'verify-whisper-sync.js');

expect('M25 whisper.js visibleBooks 退回全量 aliveBooks（未解锁私密本泄漏）',
  WHISPER,
  whisperOrig.replace(
    "return aliveBooks().filter(function (b) { return session.secretUnlocked || !b.hidden; });",
    "return aliveBooks();"
  ),
  'verify-whisper-sync.js');

expect('M26 sync.js 忽略 syncWhisperMedia === false 开关',
  SYNC,
  syncOrig.replace(
    "function isWhisperMediaSyncEnabled() { return isWhisperSyncEnabled() && cfg.syncWhisperMedia !== false; }",
    "function isWhisperMediaSyncEnabled() { return isWhisperSyncEnabled(); }"
  ),
  'verify-whisper-sync.js');

expect('M30 MainActivity.java 破坏 WebChromeClient.onShowFileChooser 桥接（重现安卓选图失效）',
  MAIN_JAVA,
  javaOrig.replace(
    "public boolean onShowFileChooser(",
    "public boolean _brokenShowFileChooser("
  ),
  'verify-compat-static.js');

expect('M31 whisper.js 吞掉配图上传失败计数与错误信息',
  WHISPER,
  whisperOrig.replace(
    /failedUp\+\+;\r?\n\s+if \(!lastErr\) \{ lastErr = \(errUp && errUp\.message\) \|\| '配图上传失败'; \}/,
    "/* swallowed */"
  ),
  'verify-whisper-sync.js');

expect('M32 whisper.js 新建条目退回仅保存到分（丢秒）',
  WHISPER,
  whisperOrig.replace(
    "at: nowAtSec(), x: tx || '[图片]'",
    "at: nowAtSec().slice(0, 16), x: tx || '[图片]'"
  ),
  'verify-whisper-sync.js');

expect('M33 whisper.js AR.Whisper.save 忽略 hasPin/bio 直接拦截未解锁（重现无锁机改字体不落盘）',
  WHISPER,
  whisperOrig.replace(
    "if (ls && ls.enabled && !ls.unlocked && (ls.hasPin || ls.bio)) { return; }",
    "if (ls && ls.enabled && !ls.unlocked) { return; }"
  ),
  'verify-whisper-sync.js');

if (withE2E) {
  expect('M27 whisper.js trBack 不再在 trashReturnTo === close 时关闭（重现退回内部屏bug）',
    WHISPER,
    whisperOrig.replace(
      "if (ret === 'close') { closeRoot(); return; }",
      "if (ret === '__never__') { closeRoot(); return; }"
    ),
    'verify-whisper-e2e.js');

  expect('M28 whisper.css 去掉 .wh-root .toast 的 animation:none!important 与 visibility:hidden（重现中下方白点）',
    WHISPER_CSS,
    whisperCssOrig.replace(
      "visibility:hidden;pointer-events:none;transition:.2s;animation:none!important;",
      "pointer-events:none;transition:.2s;"
    ),
    'verify-whisper-e2e.js');

  expect('M29 whisper.css 去掉 .wh-root .sheet .row .ico 透明背景隔离（重现图标变色块）',
    WHISPER_CSS,
    whisperCssOrig.replace(
      "background:transparent!important;color:var(--w-mid)",
      "color:var(--w-mid)"
    ),
    'verify-whisper-e2e.js');

  expect('M34 whisper.js 去掉 mask 380ms 防误触穿透保护（重现手机端双击编辑瞬关）',
    WHISPER,
    whisperOrig.replace(
      "if (Date.now() - sheetOpenedAt < 380) { return; }",
      "/* no guard */"
    ),
    'verify-whisper-e2e.js');

  expect('M35 whisper.js 默认复制纯文本强行退回附带元信息与追记',
    WHISPER,
    whisperOrig.replace(
      "if (!includeMeta) { return bodyTxt; }",
      "/* always include meta */"
    ),
    'verify-whisper-e2e.js');

  expect('M36 whisper.js renderEntryBodyHTML 不再渲染 Markdown 格式',
    WHISPER,
    whisperOrig.replace(
      "return renderMarkdownHTML(raw || '');",
      "return esc(raw || '');"
    ),
    'verify-whisper-e2e.js');

  expect('M37 whisper.js 移除阅读页顶栏双击返回顶部绑定',
    WHISPER,
    whisperOrig.replace(
      /var bar = document\.querySelector\('#s-whisper \.topbar'\);\r?\n\s+if \(!bar\) \{ return; \}/,
      "var bar = null;\n    if (!bar) { return; }"
    ),
    'verify-whisper-e2e.js');
}

/* ─────────── 隔离副本并发调度器 ─────────── */
function createSandboxes(baseDir, count) {
  const includeDirs = ['app', 'tools', 'windows', 'android'];
  const includeFiles = ['README.md', 'CHANGELOG.md', 'LICENSE'];
  const macSrc = path.resolve(ROOT, '..', 'macos');
  const hasMac = fs.existsSync(macSrc);
  const dirs = [];
  for (let w = 0; w < count; w++) {
    const slotDir = path.join(baseDir, 'w' + w);
    const workRoot = path.join(slotDir, 'abbey-road');
    fs.mkdirSync(workRoot, { recursive: true });
    if (hasMac) {
      fs.symlinkSync(macSrc, path.join(slotDir, 'macos'), 'dir');
    }
    for (const d of includeDirs) {
      const srcDir = path.join(ROOT, d);
      if (!fs.existsSync(srcDir)) { continue; }
      fs.cpSync(srcDir, path.join(workRoot, d), {
        recursive: true,
        filter: (p) => {
          const base = path.basename(p);
          if (base === '.DS_Store' || base === '_build' || base === '.gradle' || base === 'bin' || base === 'obj') { return false; }
          if (d === 'android' && base === 'build') { return false; }
          return true;
        }
      });
    }
    for (const f of includeFiles) {
      const srcF = path.join(ROOT, f);
      if (fs.existsSync(srcF)) { fs.copyFileSync(srcF, path.join(workRoot, f)); }
    }
    dirs.push(workRoot);
  }
  return dirs;
}

(async () => {
  const tStart = Date.now();
  const workerCount = Math.min(JOBS, Math.max(1, cases.length));
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-mut-'));
  const cleanupTmp = () => { try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch (e) { } };
  process.on('SIGINT', () => { cleanupTmp(); process.exit(130); });
  process.on('SIGTERM', () => { cleanupTmp(); process.exit(143); });

  let allGood = true;
  try {
    const sandboxes = createSandboxes(tmpBase, workerCount);
    const results = new Array(cases.length);
    let cursor = 0;

    async function workerLoop(sbRoot) {
      while (true) {
        const idx = cursor++;
        if (idx >= cases.length) { break; }
        const c = cases[idx];
        if (c.untouched) {
          results[idx] = { ok: false, line: 'RED?  ' + c.label + ' → 变异没打上（找不到要改的片段）' };
          continue;
        }
        const targetFile = path.join(sbRoot, c.rel);
        let r;
        try {
          fs.writeFileSync(targetFile, c.broken);
          r = await runAsync(c.script, sbRoot);
        } finally {
          fs.writeFileSync(targetFile, c.orig);
        }
        const red = r.code !== 0;
        results[idx] = {
          ok: red,
          line: (red ? 'RED   ' : 'GREEN ') + c.label + ' → ' + summarize(r.out) + (red ? '' : '  ← 没红，检查是假的')
        };
      }
    }

    await Promise.all(sandboxes.map((sb) => workerLoop(sb)));

    for (const item of results) {
      console.log(item.line);
      if (!item.ok) { allGood = false; }
    }

    if (!skipFinal) {
      const checks = ['verify-compat-static.js', 'verify-sync.js', 'verify-whisper-sync.js', 'verify-report.js', 'verify-reminders.js', 'verify-tasks-compat.js', 'test-logic.js', 'verify-panels-dom.js'];
      const finalRes = await Promise.all(checks.map(async (chk) => {
        const back = await runAsync(chk, ROOT);
        return { chk, green: back.code === 0, sum: summarize(back.out) };
      }));
      for (const fr of finalRes) {
        console.log((fr.green ? 'GREEN ' : 'RED   ') + '复原后 (' + fr.chk + ') → ' + fr.sum);
        if (!fr.green) { allGood = false; }
      }
    }
    console.log('总耗时：' + ((Date.now() - tStart) / 1000).toFixed(2) + 's（并发度 ' + workerCount + '）');
    process.exitCode = allGood ? 0 : 1;
  } finally {
    cleanupTmp();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
