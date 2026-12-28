/**
 * verify-all.js —— 并发执行全部核心测试套件（无源文件修改）
 *
 *   node tools/verify-all.js           # 并发跑完 8 项核心回归
 *   node tools/verify-all.js --with-e2e # 另附 verify-whisper-e2e.js
 */
const cp = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const withE2E = process.argv.indexOf('--with-e2e') >= 0;

const SCRIPTS = [
  'verify-compat-static.js',
  'test-logic.js',
  'verify-sync.js',
  'verify-whisper-sync.js',
  'verify-report.js',
  'verify-reminders.js',
  'verify-tasks-compat.js',
  'verify-panels-dom.js',
  'verify-batch-features.js'
];
if (withE2E) { SCRIPTS.push('verify-whisper-e2e.js'); }

let NEED_SQLITE_FLAG = false;
try { require('node:sqlite'); } catch (e) { NEED_SQLITE_FLAG = true; }
const SQLITE_SCRIPTS = new Set(['verify-whisper-sync.js', 'verify-pocket-sync.js', 'verify-whisper-e2e.js']);

function runOne(script) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const args = (NEED_SQLITE_FLAG && SQLITE_SCRIPTS.has(script))
      ? ['--experimental-sqlite', 'tools/' + script]
      : ['tools/' + script];
    const child = cp.spawn(process.execPath, args, {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (err) => { resolve({ script, code: 1, ms: Date.now() - t0, out: out + '\n' + err.message }); });
    child.on('close', (code) => { resolve({ script, code: code == null ? 1 : code, ms: Date.now() - t0, out }); });
  });
}

function summarize(out) {
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.filter((l) => /通过 \/ .*失败|通过\s+\d+\s+项，失败\s+\d+\s+项|E2E.*通过/.test(l))[0] || lines[lines.length - 1] || '（无输出）';
}

(async () => {
  const tStart = Date.now();
  const res = await Promise.all(SCRIPTS.map(runOne));
  let failed = 0;
  for (const r of res) {
    const ok = r.code === 0;
    if (!ok) { failed++; }
    console.log((ok ? 'PASS ' : 'FAIL ') + r.script.padEnd(25) + ('(' + (r.ms / 1000).toFixed(2) + 's)').padEnd(9) + ' → ' + summarize(r.out));
    if (!ok) {
      console.log('--- ' + r.script + ' 失败日志 ---\n' + r.out.trim() + '\n--- end ---');
    }
  }
  console.log('\n全套并发合计：' + (res.length - failed) + ' 通过 / ' + failed + ' 失败，总耗时 ' + ((Date.now() - tStart) / 1000).toFixed(2) + 's');
  process.exitCode = failed ? 1 : 0;
})();
