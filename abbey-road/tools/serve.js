/**
 * 开发用静态服务器：把 app/ 目录以 http://127.0.0.1:<port>/ 提供出去。
 * 用来在没有 WebView2 的环境里（CI / 沙箱）用无头 Edge 或浏览器子代理验证界面渲染。
 *
 * 新增快速 E2E 预置入口（仅本地 127.0.0.1 生效，不修改 app/ 生产代码）：
 *   http://127.0.0.1:<port>/__test-seed.html?preset=full&go=mine
 *   preset: full | fresh | no_pocket
 *   go:     today | week | mine | settings | settings:pocket | settings:widgets | pocket
 *   http://127.0.0.1:<port>/__demo/md  → 预览独立 Markdown 对比 Demo
 *
 * 用法：node tools/serve.js [port]
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const port = Number(process.argv[2] || 8123);
const root = path.join(__dirname, '..', 'app');
const DEMO_MD_PATH = '/Users/etoile/.gemini/antigravity/brain/c66f0118-391d-490d-9a0b-8c30d3a2c573/md-editor-demo.html';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function buildSeedHtml() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>Seeding Allegro…</title></head>
<body><p style="font:14px sans-serif;padding:24px">Seeding test state…</p>
<script>
(function () {
  var sp = new URLSearchParams(location.search);
  var preset = sp.get('preset') || 'full';
  var go = sp.get('go') || '';
  localStorage.clear();
  sessionStorage.clear();
  if (preset !== 'fresh') {
    var now = Date.now();
    var today = new Date();
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    var dk = today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate());
    var ddlDate = new Date(now + 5 * 86400000);
    var ddlKey = ddlDate.getFullYear() + '-' + pad(ddlDate.getMonth() + 1) + '-' + pad(ddlDate.getDate());
    var semId = 'sem_seed';
    var state = {
      kind: 'abbeyroad.sync',
      version: 1,
      updatedAt: new Date(now).toISOString(),
      semesters: [{ id: semId, name: '2026 秋', startDate: '2026-09-07', totalWeeks: 20, active: true }],
      activeSemesterId: semId,
      courses: [
        { id: 'c_math', semesterId: semId, name: '高等数学 A1', colorKey: 'blue', updatedAt: new Date(now).toISOString() },
        { id: 'c_sig', semesterId: semId, name: '信号与系统', colorKey: 'purple', updatedAt: new Date(now).toISOString() }
      ],
      blocks: [
        { id: 'b_math_1', semesterId: semId, courseId: 'c_math', courseName: '高等数学 A1', weekday: 1, periodStart: 1, periodEnd: 2, weeks: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20], locationIds: ['loc1'], teacherIds: ['t1'], updatedAt: new Date(now).toISOString() }
      ],
      overrides: [],
      locations: [{ id: 'loc1', name: '教二-301', updatedAt: new Date(now).toISOString() }],
      teachers: [{ id: 't1', name: '张老师', updatedAt: new Date(now).toISOString() }],
      events: [],
      tasks: [],
      tasks2: [
        {
          id: 'tk_ddl_done',
          text: '每周算法练习与复盘总结任务标题较长测试',
          colorKey: 'purple',
          cadence: { type: 'daily', times: 1 },
          goal: { target: 25, unit: '次' },
          due: ddlKey,
          entries: [
            { id: 'lg1', date: dk, day: dk, amount: 2, at: new Date(now).toISOString() },
            { id: 'lg2', date: dk, day: dk, amount: 20, at: new Date(now - 86400000).toISOString() }
          ],
          createdAt: new Date(now - 864000000).toISOString(),
          updatedAt: new Date(now).toISOString()
        },
        {
          id: 'tk_plain',
          text: '阅读',
          colorKey: 'green',
          cadence: { type: 'weekly', times: 3 },
          goal: { target: 100, unit: '小时' },
          entries: [],
          createdAt: new Date(now - 864000000).toISOString(),
          updatedAt: new Date(now).toISOString()
        }
      ],
      settings: {
        onboardingCompletedAt: new Date(now).toISOString(),
        appearance: { theme: 'light', accent: '#5B8DEF', devMode: false },
        schedule: { homework: { on: true, mode: 'line', groupByCourse: true } },
        experimental: {
          customTab: { enabled: true, modules: ['tasks', 'focus', 'homework', 'weekgrid'] }
        },
        tasks: { enabled: true }
      }
    };
    localStorage.setItem('abbeyroad.state.v1', JSON.stringify(state));
    localStorage.setItem('abbeyroad.whisper.seen', '1');
    if (preset !== 'no_pocket') {
      localStorage.setItem('abbeyroad.pocket.seen', '1');
      localStorage.setItem('allegro.pocket.v1', JSON.stringify({
        v: 1, rev: 1, lastSyncAt: now,
        folders: [
          { id: 'f_course', name: '课程与论文存档', parent: null, spine: '#5B8DEF', icon: 'book', priv: false, createdAt: now - 3600000, updatedAt: now },
          { id: 'f_sig', name: '信号与系统', parent: 'f_course', spine: '#7C6EE6', icon: 'code', priv: false, createdAt: now - 1800000, updatedAt: now },
          { id: 'f_priv', name: '私密资料', parent: null, spine: '#D4629B', icon: 'archive', priv: true, createdAt: now - 900000, updatedAt: now }
        ],
        items: [
          { id: 'it_1', title: '傅里叶变换复习笔记', body: '## 要点\\n- [x] 整理公式表\\n- [ ] 完成第 4 章习题\\n\\n> 直观理解：时域越窄频域越宽', folderId: 'f_sig', tags: ['期末', '重点'], starred: true, pinned: true, accent: '#5B8DEF', links: [{ title: 'MIT OCW', url: 'https://ocw.mit.edu' }], attachments: [], createdAt: now - 7200000, updatedAt: now - 1000, deletedAt: 0 },
          { id: 'it_2', title: '实验室安全守则', body: '进入实验室前完成设备点检。', folderId: 'f_course', tags: ['手册'], starred: false, pinned: false, accent: '', links: [], attachments: [], createdAt: now - 14400000, updatedAt: now - 50000, deletedAt: 0 },
          { id: 'it_3', title: '未归类速记清单', body: '- 买电池\\n- 打印报告', folderId: null, tags: [], starred: false, pinned: false, accent: '#1FA8A0', links: [], attachments: [], createdAt: now - 300000, updatedAt: now - 2000, deletedAt: 0 }
        ],
        tagsPool: ['期末', '重点', '手册'],
        tagMeta: { '期末': { color: '#E5484D', updatedAt: now }, '重点': { color: '#7C6EE6', updatedAt: now }, '手册': { color: '#1FA8A0', updatedAt: now } },
        deletedFolders: {}, deletedItems: {}
      }));
    }
  }
  if (go) { sessionStorage.setItem('__ar_test_go', go); }
  location.replace('/index.html?__test=1');
})();
</script></body></html>`;
}

const TEST_BOOT_JS = `(function () {
  var go = sessionStorage.getItem('__ar_test_go');
  if (!go) { return; }
  sessionStorage.removeItem('__ar_test_go');
  function clickNav(name) {
    var btns = document.querySelectorAll('.nav-btn[data-nav="' + name + '"]');
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].offsetParent !== null) { btns[i].click(); return true; }
    }
    if (btns.length) { btns[0].click(); return true; }
    return false;
  }
  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    if (tries > 120) { clearInterval(timer); return; }
    if (!(window.AR && AR.UI && AR.Store)) { return; }
    clearInterval(timer);
    setTimeout(function () {
      try {
        if (go === 'pocket') {
          if (AR.Pocket && AR.Pocket.open) { AR.Pocket.open(); }
        } else if (go.indexOf('settings:') === 0) {
          var cat = go.slice(9);
          clickNav('settings');
          setTimeout(function () {
            var btn = document.querySelector('.set-cat[data-cat="' + cat + '"] .set-cat-head');
            if (btn) { btn.click(); }
          }, 220);
        } else if (go === 'mine') {
          clickNav('custom');
        } else {
          clickNav(go);
        }
      } catch (e) { console.error('test-boot error', e); }
    }, 240);
  }, 60);
})();`;

http.createServer((req, res) => {
  const urlObj = new URL(req.url, 'http://127.0.0.1:' + port);
  const rel = decodeURIComponent(urlObj.pathname);
  if (rel === '/__test-seed.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(buildSeedHtml());
    return;
  }
  if (rel === '/__test-boot.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(TEST_BOOT_JS);
    return;
  }
  if (rel === '/__demo/md') {
    fs.readFile(DEMO_MD_PATH, (err, data) => {
      if (err) { res.writeHead(404); res.end('demo not found'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(data);
    });
    return;
  }
  const target = (rel === '/' || rel === '') ? '/index.html' : rel;
  const file = path.join(root, target.replace(/^\/+/, ''));
  if (!file.startsWith(root)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404'); return; }
    if (target === '/index.html' && urlObj.searchParams.get('__test') === '1') {
      const injected = String(data).replace('</body>', '<script src="/__test-boot.js"></script></body>');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(injected);
      return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(port, '127.0.0.1', () => console.log('serving ' + root + ' on http://127.0.0.1:' + port + '/'));
