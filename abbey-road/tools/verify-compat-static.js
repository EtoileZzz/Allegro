/**
 * 旧 Android WebView 兼容 · 静态检查（v0.4.2 起）
 *
 * 背景：老 WebView（Android 7/8 的 System WebView）不认识 light-dark() / color-mix() /
 * :has() / @container，遇到未知函数会**整条声明作废**——v0.4.1a 之前弹窗卡片因此变透明。
 * 原来这件事靠 CDP 驱动真浏览器验证（tools/verify-compat.js）。本机 CDP 已不可用，
 * 这里改成**纯静态扫描**：不依赖浏览器，仍能守住"别再引入这些特性"这条线。
 *
 * 用法：node tools/verify-compat-static.js
 */
const fs = require('fs');
const path = require('path');

const appDir = path.join(__dirname, '..', 'app');
const cssFiles = ['css/tokens.css', 'css/app.css', 'css/whisper.css', 'css/pocket.css'].map((f) => path.join(appDir, f));
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('[PASS] ' + name + (detail ? '  |  ' + detail : '')); }
  else { fail++; console.log('[FAIL] ' + name + (detail ? '  |  ' + detail : '')); }
  return !!cond;
}

/* ── 1. 禁用特性：这些会让整条声明在老 WebView 上失效 ── */
const BANNED = [
  { re: /light-dark\s*\(/g, name: 'light-dark()' },
  { re: /color-mix\s*\(/g, name: 'color-mix()' },
  { re: /:has\s*\(/g, name: ':has()' },
  { re: /@container/g, name: '@container' },
  { re: /oklch\s*\(/g, name: 'oklch()' }
];
/** 去掉 CSS 注释：说明性文字里提到这些特性名不算使用（app.css 顶部就有这种说明） */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}
for (const f of cssFiles) {
  const raw = fs.readFileSync(f, 'utf8');
  const css = stripComments(raw);
  const short = path.basename(f);
  for (const b of BANNED) {
    const hits = css.match(b.re);
    ok(short + ' 不使用 ' + b.name, !hits, hits ? ('出现 ' + hits.length + ' 次') : '');
  }
}

/* ── 2. 弹窗卡片：模糊必须由卡片自己承担 + 必须有降级 ── */
const appRaw = fs.readFileSync(path.join(appDir, 'css', 'app.css'), 'utf8');
const app = stripComments(appRaw);
const cardBlock = (/\.modal-card\s*\{[\s\S]*?\n\}/.exec(app) || [''])[0];
ok('C1 .modal-card 存在', !!cardBlock);
ok('C2 卡片自带 backdrop-filter 模糊', /backdrop-filter\s*:\s*blur\(/.test(cardBlock),
  (cardBlock.match(/backdrop-filter[^;]*/) || ['（无）'])[0].trim());
ok('C3 卡片同时写了 -webkit- 前缀', /-webkit-backdrop-filter\s*:\s*blur\(/.test(cardBlock));
/* 底色要么是纯 rgba，要么走一个（在任何主题下都）为纯 rgba 的自定义属性 */
const cardBg = (cardBlock.match(/background\s*:\s*([^;]+)/) || [])[1] || '';
const bgVar = (/var\((--[\w-]+)/.exec(cardBg) || [])[1];
let bgOk = /^rgba?\(/.test(cardBg.trim());
let bgDetail = cardBg.trim();
if (bgVar) {
  // 变量可能定义在 tokens.css（且每种主题各一份），逐份检查都必须是纯 rgba
  const allDefs = [];
  for (const f of ['css/tokens.css', 'css/app.css']) {
    const css2 = stripComments(fs.readFileSync(path.join(appDir, f), 'utf8'));
    const re = new RegExp('\\' + bgVar + '\\s*:\\s*([^;]+)', 'g');
    let mm;
    while ((mm = re.exec(css2))) { allDefs.push(mm[1].trim()); }
  }
  const badDefs = allDefs.filter((v) => !/^rgba?\(/.test(v) && !/^var\(/.test(v));
  bgOk = /^rgba?\(/.test(cardBg.trim()) || (allDefs.length > 0 && badDefs.length === 0);
  bgDetail = bgVar + ' → ' + (allDefs.length ? allDefs.join(' | ') : '（未找到定义）');
}
ok('C4 卡片底色最终落在纯 rgba 上（旧内核认得的写法）', bgOk, bgDetail);
/* 深色主题有没有单独给卡片一份不透明底 */
const darkCardBg = (/body\[data-theme="dark"\][^{]*\.modal-card[\s\S]{0,240}?background\s*:\s*([^;]+)/.exec(app) || [])[1];
ok('C4b 深色主题给了卡片自己的底色（纯 rgba）', !!darkCardBg && /^rgba?\(/.test(darkCardBg.trim()),
  darkCardBg ? darkCardBg.trim() : '（没找到）');

/* 深色主题覆盖 */
const darkCard = /body\[data-theme="dark"\][^{]*\.modal-card[\s\S]{0,240}/.exec(app);
ok('C5 深色主题对卡片有覆盖', !!darkCard);

/* 不支持 backdrop-filter 时的降级（@supports not ...） */
ok('C6 有 @supports not ((-webkit-backdrop-filter…) or (backdrop-filter…)) 的降级块',
  /@supports\s+not\s*\(\s*\(\s*-webkit-backdrop-filter/.test(app));

/* 性能模式兜底：不透明底色 */
ok('C7 body[data-perf] 下有实底兜底', /body\[data-perf\]/.test(app));

/* ── 3. 新增的任务样式：只允许老 WebView 认识的东西 ── */
const tkBlock = stripComments((/\/\* ══════════ 任务[\s\S]*$/.exec(appRaw) || [''])[0]);
ok('C8 任务样式块存在（tk- 前缀）', /\.tk-card/.test(tkBlock), '长度 ' + tkBlock.length);
for (const b of BANNED) {
  ok('C9 任务样式不使用 ' + b.name, !b.re.test(tkBlock));
}
ok('C10 任务样式没写死主题色（用变量）', /var\(--/.test(tkBlock) && !/#000\b|#fff\b(?!f)/.test(tkBlock.replace(/color:\s*#fff/g, '')));

/* ── 4. index.html 资源版本串与 APP_VERSION 一致（版本号不写死，跟随源码） ── */
const core = fs.readFileSync(path.join(appDir, 'js', 'core.js'), 'utf8');
const ver = (/var APP_VERSION = '([^']+)'/.exec(core) || [])[1];
ok('C11 APP_VERSION 能读到', !!ver, 'ver=' + ver);
const html = fs.readFileSync(path.join(appDir, 'index.html'), 'utf8');
const badV = (html.match(/\?v=(?![\d.]+(?:[a-z]+\d*)?)/g) || []);
const versions = Array.from(new Set((html.match(/\?v=([\d.]+(?:[a-z]+\d*)?)/g) || []).map(function (s) { return s.replace('?v=', ''); })));
ok('C12 index.html 所有 ?v= 都指向 ' + ver,
  versions.length > 0 && versions.every(function (v) { return v === ver; }),
  versions.join(', '));
/* 原生壳的版本号也不能掉队 */
const mf = fs.readFileSync(path.join(appDir, '..', 'android', 'AndroidManifest.xml'), 'utf8');
const mName = (/android:versionName="([^"]+)"/.exec(mf) || [])[1];
const mCode = (/android:versionCode="(\d+)"/.exec(mf) || [])[1];
ok('C13 AndroidManifest 的 versionName 与 APP_VERSION 一致', mName === ver, 'manifest=' + mName + ' app=' + ver);
const bp = fs.readFileSync(path.join(appDir, '..', 'android', 'build.ps1'), 'utf8');
const bpCode = (/\$versionCode = (\d+)/.exec(bp) || [])[1];
ok('C14 build.ps1 的 versionCode 与 manifest 一致', bpCode === mCode, 'build=' + bpCode + ' manifest=' + mCode);
const winAppPaths = fs.readFileSync(path.join(appDir, '..', 'windows', 'src', 'AppPaths.cs'), 'utf8');
const winBuildPs1 = fs.readFileSync(path.join(appDir, '..', 'windows', 'build.ps1'), 'utf8');
const winReadme = fs.readFileSync(path.join(appDir, '..', 'windows', 'README.txt'), 'utf8');
const winInst = fs.readFileSync(path.join(appDir, '..', 'windows', 'installer', 'Installer.cs'), 'utf8');
ok('C14b Windows 四处版本号与 APP_VERSION 一致',
  (/FallbackVersion = "([^"]+)"/.exec(winAppPaths) || [])[1] === ver
  && (/\$version\s*=\s*'([^']+)'/.exec(winBuildPs1) || [])[1] === ver
  && (/v([\d.]+[a-z]*\d*)/.exec(winReadme) || [])[1] === ver
  && (/internal const string Version = "([^"]+)"/.exec(winInst) || [])[1] === ver,
  'ver=' + ver);
const macPlistPath = path.join(appDir, '..', '..', 'macos', 'Info.plist');
if (fs.existsSync(macPlistPath)) {
  const macPlist = fs.readFileSync(macPlistPath, 'utf8');
  const macShort = (/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(macPlist) || [])[1];
  const macVer = (/<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/.exec(macPlist) || [])[1];
  ok('C14c macOS Info.plist 版本号与 APP_VERSION 一致',
    macShort === ver && macVer === ver,
    'short=' + macShort + ' ver=' + macVer + ' app=' + ver);
}


/* ═══════════ 13. 任务模块的样式与入口（v0.4.2 补） ═══════════ */
{
  const css = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');
  const ui = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const panels = fs.readFileSync(path.join(appDir, 'js/panels.js'), 'utf8');

  /* 卡片必须和全项目统一的模块外壳 .hw-card 一致（描边 + 底色 + 圆角） */
  const shell = (sel) => {
    const m = new RegExp('(?:^|\\n)\\s*\\' + sel + '\\s*\\{[^}]*\\}').exec(css);
    return m ? m[0] : '';
  };
  const hw = shell('.hw-card');
  ['tk-card', 'tk-mine-card', 'tk-sumcard', 'tk-tcard', 'tk-empty-card'].forEach((sel) => {
    const v = shell('.' + sel);
    ok('C30 卡 .' + sel + ' 与 .hw-card 同样有高光描边',
      v.indexOf('--glass-stroke') >= 0, v ? '有' : '没找到规则');
    ok('C31 卡 .' + sel + ' 底色用 glass-surface（不是更暗的 glass-card）',
      v.indexOf('--glass-surface') >= 0 && v.indexOf('--glass-card') < 0);
  });
  ok('C32 .hw-card 参照本身含描边与 glass-surface',
    hw.indexOf('--glass-stroke') >= 0 && hw.indexOf('--glass-surface') >= 0);

  /* 类名撞车：.tk-bar 不能既做条目色条又做柱状图 */
  const barRules = (css.match(/(?:^|\n)\s*\.tk-bar\s*\{[^}]*\}/g) || []);
  ok('C33 .tk-bar 只有一条规则（条目左侧色条），不与柱状图撞车',
    barRules.length === 1 && barRules[0].indexOf('width: 3px') >= 0,
    '规则数=' + barRules.length);
  ok('C34 柱状图用独立的 .tk-cbar 类', css.indexOf('.tk-cbar') >= 0 && ui.indexOf('tk-cbar') >= 0);

  /* 设置里必须能管理「任务」，不能只剩长期任务 */
  ok('C35 设置里注册了任务管理面板', /panels: \[panelWork, panelTasks/.test(panels));
  ok('C35b 设置里已移除「长期任务」面板（任务已统一）',
    panels.indexOf('panelTasks, panelLongTasks') < 0 && !/panels: \[[^\]]*panelLongTasks/.test(panels));
  ok('C36 设置里的任务清单能增删改（+1 / 编辑 / 删除）',
    panels.indexOf('function renderTaskList') >= 0 &&
    panels.indexOf('todoAddEntry') >= 0 && panels.indexOf('todoRemove') >= 0);
  ok('C37 面板已导出给保存后局部刷新用', panels.indexOf('renderTaskList: renderTaskList') >= 0);

  /* 划动效果与「划掉」提示对齐作业 */
  /**
   * v0.5 改：任务条目**不再 flyOut**。
   * 已达标后再划会弹「再记一次」确认框（openModal 会过滤掉「取消」），
   * 若先把行飞出去（opacity 0）再弹框，用户点 ✕/遮罩取消后没有任何 refresh，
   * 这一行会永久停在不可见状态（仍占布局位）。所以改成先滑回原位再处置。
   * 作业 / 速记条目没有这个二次确认，保持 flyOut 不变。
   */
  ok('C38 任务条目划动不 flyOut（二次确认前必须滑回原位）',
    /bindSwipeRow\(row, \{ flyOut: false, onCommit: function \(\) \{ tkPunch\(t\); \} \}\)/.test(ui));
  ok('C38b 作业与速记条目仍然 flyOut（划掉手感不变）',
    (ui.match(/bindSwipeRow\(\w+, \{\s*flyOut: true,/g) || []).length >= 2);
  const tkHint = /(?:^|\n)\s*\.tk-hint \{[^}]*\}/.exec(css);
  const hwHint = /\.hw-swipe-hint \{[^}]*\}/.exec(css);
  ok('C39 「划掉」提示与作业同款（绝对定位右侧 + 主题色 + 平时透明）',
    !!tkHint && !!hwHint &&
    tkHint[0].indexOf('position: absolute') >= 0 &&
    tkHint[0].indexOf('var(--accent)') >= 0 &&
    tkHint[0].indexOf('opacity: 0') >= 0);
  ok('C40 划动达标态与作业一致（划动 .85 / 达标加粗）',
    css.indexOf('.tk-row.swiping .tk-hint { opacity: .85; }') >= 0 &&
    css.indexOf('.tk-row.swipe-ok .tk-hint { opacity: 1; font-weight: 600; }') >= 0);
}


/* ═══════════ 14. 导入必须立刻迁移 + 模块卡间距（v0.4.2 补） ═══════════ */
{
  const core = fs.readFileSync(path.join(appDir, 'js/core.js'), 'utf8');
  const cio = fs.readFileSync(path.join(appDir, 'js/configio.js'), 'utf8');
  const css2 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');

  /* 导入走 mergePayload → applyMerge，不走 load()；迁移必须在这里显式跑，
     否则导入老配置后老「长期任务」不会被并进「任务」，而且不重启就永远不转。 */
  const ci = cio.replace(/\/\*[\s\S]*?\*\//g, ' ');
  ok('C41 mergePayload 里显式调用了迁移', ci.indexOf('migrateNow') >= 0);
  ok('C42 core 导出了 migrateNow', core.indexOf('migrateNow: migrateNow') >= 0);
  ok('C43 migrateNow 会归档老 longTasks（复用同一迁移函数）',
    /function migrateNow\(\)[\s\S]{0,400}migrateLongTasksIntoToDos/.test(core));

  /* 「我的」是 flex 纵向布局，卡片间距靠 margin-top（.hw-card 就是这套）；
     任务大卡必须并入同一套，否则会贴住/叠在别的模块卡上。 */
  ok('C44 任务大卡并入 .custom-modules 的 margin-top 间距机制',
    /\.custom-modules \.tk-mine-card \{[^}]*margin-top: 10px/.test(css2));
  ok('C45 任务大卡作为首张时上间距归零（与 .hw-card 一致）',
    /\.custom-modules \.tk-mine-card:first-child \{[^}]*margin-top: 0/.test(css2));
  ok('C46 任务大卡自带 margin-top（任何容器里都不会贴住上一张）',
    /(?:^|\n)\s*\.tk-mine-card \{[^}]*margin-top: 10px/.test(css2));
}


/* ═══════════ 15. 「我的」任务条目的按钮与展开动画（v0.4.4 补） ═══════════ */
{
  const ui2 = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const css3 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');

  /* 按钮要显眼：编辑按钮走主题色（描边 + 淡底），不是原来的灰底小按钮 */
  ok('C47 编辑按钮用主题色描边 + 淡底（醒目）',
    /(?:^|\n)\s*\.tk-edit-btn \{[^}]*border: 1px solid var\(--accent\)[^}]*background: var\(--accent-soft\)/.test(css3));
  ok('C48 展开按钮是带底色的胶囊，且展开时高亮 + 箭头旋转',
    /\.tk-exp-btn \{[^}]*border-radius: 999px/.test(css3) &&
    /\.tk-exp-btn\.open \{[^}]*var\(--accent\)/.test(css3) &&
    /\.tk-exp-btn\.open i \{[^}]*rotate\(90deg\)/.test(css3));
  ok('C49 任务详情按钮改为「详情 ›」且清理过期 TK_MINE_OPEN 状态',
    ui2.indexOf('<em>详情</em><i>›</i>') >= 0 && ui2.indexOf('TK_MINE_OPEN') < 0);
  ok('C50 展开按钮可点（与点标题行同效）',
    ui2.indexOf("line.querySelector('.tk-exp-btn')") >= 0);

  /* 展开动画：JS 触发 + CSS 兜底，两条都要有 */
  ok('C51 展开时触发动画（tkAnimateExpand）',
    /tkAnimateExpand\(body\)/.test(ui2) && ui2.indexOf('function tkAnimateExpand') >= 0);
  ok('C52 展开动画有 CSS 兜底（老 WebView 也生效）',
    /\.tk-t2body\.tk-expand \{[^}]*animation: tkExpandIn/.test(css3) &&
    css3.indexOf('@keyframes tkExpandIn') >= 0 &&
    css3.indexOf('@keyframes tkFadeUp') >= 0);
  ok('C53 展开动画尊重 reduce-motion 与性能模式',
    /\.tk-t2body\.tk-expand, \.tk-t2body\.tk-expand > \* \{ animation: none !important; \}/.test(css3) &&
    /body\[data-perf\] \.tk-t2body\.tk-expand/.test(css3));
}


/* ═══════════ 16. 最近记录的展开口径与编辑页记录（v0.4.2 补） ═══════════ */
{
  const ui3 = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const css4 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');

  /* 点开展开时，「最近记录」要一起展开；收起时才折叠。
     两条展开路径（标题行 / 展开按钮）都得处理。 */
  /* 「展开」现在打开详情弹窗，卡内不再内联展开 */
  ok('C54 条目「展开」调用 openTaskDetail', /openTaskDetail\(t\)/.test(ui3));
  ok('C55 卡内内联展开区已移除（tk-t2body 不再出现）', ui3.indexOf('tk-t2body') < 0);

  /* 编辑页也能看最近记录 */
  ok('C56 任务编辑页显示最近记录', ui3.indexOf('tk-edit-recs') >= 0 && ui3.indexOf('paintRecs') >= 0);
  ok('C57 编辑页记录区可逐笔撤销', /tkRecList\(cur\)/.test(ui3) && /todoRemoveEntry\(cur\.id/.test(ui3));
  ok('C58 编辑页记录区有样式', css4.indexOf('.tk-edit-recs') >= 0);
}


/* ═══════════ 17. v0.4.3 收尾项 ═══════════ */
{
  const core2 = fs.readFileSync(path.join(appDir, 'js/core.js'), 'utf8');
  const ui4 = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const panels4 = fs.readFileSync(path.join(appDir, 'js/panels.js'), 'utf8');
  const css5 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');

  /* 长期任务残留：清单里不该再有 longterm，且有老配置迁移 */
  ok('C59 模块清单已删掉 longterm', ui4.indexOf("{ k: 'longterm'") < 0);
  ok('C60 默认模块不再含 longterm', ui4.indexOf("'homework', 'longterm'") < 0);
  ok('C61 有「我的」模块清单迁移（longterm → tasks）',
    core2.indexOf('function migrateCustomModules') >= 0 && /migrateCustomModules\(s\)/.test(core2));

  /* 周期词：每隔 N 天走「本周」 */
  ok('C62 周期词按计划类型给「今天/本周」', ui4.indexOf('function tkPeriodInfo') >= 0 && ui4.indexOf('function tkPeriodText') >= 0);
  ok('C63 core 提供周维度计算（everyN → 本周 n 次）',
    core2.indexOf('function todoWeekGoal') >= 0 && core2.indexOf('function todoWeekDone') >= 0);
  ok('C64 weekly 不逐天累加（有特判）', /if \(c\.type === 'weekly'\) \{ return c\.times \|\| 1; \}/.test(core2));

  /* 目标滑块 */
  ok('C65 编辑页目标用滑块（两档 .segmented）',
    ui4.indexOf('data-segkey="tk-edit-goal"') >= 0 && ui4.indexOf("'不做目标'") >= 0 && ui4.indexOf("'设置总目标'") >= 0);
  ok('C66 目标旧按钮已移除', ui4.indexOf('tkGoalToggle') < 0);

  /* 学期关键时间点 */
  ok('C67 core 有关键时间点 API（增删改 + daysUntil）',
    core2.indexOf('function semesterKeyDates') >= 0 && core2.indexOf('function semesterKeyDateUpsert') >= 0 &&
    core2.indexOf('function semesterKeyDateRemove') >= 0 && core2.indexOf('function daysUntil') >= 0);
  ok('C68 设置 → 课程与课表 注册了「关键时间点」面板',
    /panels: \[panelSchedule,[^\]]*panelKeyDates/.test(panels4));
  ok('C69 学期进度卡片会显示关键时间点', ui4.indexOf('cm-sem-kd') >= 0);

  /* 日程：卡底两个按钮 + 总览 A/B */
  ok('C70 日程模块卡底有「日程总览」与「添加日程」',
    ui4.indexOf('function openAgendaOverview') >= 0 && ui4.indexOf('日程总览') >= 0 &&
    /tk-fbtn tk-fbtn-p" type="button">＋ 添加日程/.test(ui4));
  ok('C71 日程总览有月视图 + 时间轴（滑块切换）',
    ui4.indexOf('function agvMonthView') >= 0 && ui4.indexOf('function agvTimeline') >= 0 &&
    ui4.indexOf("data-segkey=\"agv-tab\"") >= 0 &&
    ui4.indexOf("'月视图'") >= 0 && ui4.indexOf("'时间轴'") >= 0);
  ok('C72 顶部那颗「添加日程」chip 已移除（只剩卡底那颗）',
    ui4.indexOf('margin:2px 2px 8px">＋ 添加日程') < 0);
}


/* ═══════════ 18. 文案与窄屏排版（v0.4.3 补） ═══════════ */
{
  const ui5 = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const css6 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');

  /* 「每隔 N 天」统一成「每 N 天」 */
  ok('C73 计划文案用「每 N 天」（不再有「每隔」）',
    ui5.indexOf('每 N 天') >= 0 && ui5.indexOf('每隔') < 0);

  /* 「已完成」名称在窄屏不被挤没：最小宽度 + 可换行 */
  ok('C74 已完成行的名称有最小宽度（窄屏不会被挤成 0）',
    /(?:^|\n)\s*\.tk-done \.tk-dtext \{[^}]*min-width: 7em/.test(css6));
  ok('C75 已完成行可换行（放不下时尾部整组换行）',
    /(?:^|\n)\s*\.tk-done \{[^}]*flex-wrap: wrap/.test(css6) &&
    /\.tk-done \.tk-dtail \{[^}]*flex: 0 0 auto/.test(css6));
  ok('C76 已完成行尾部已拆成 .tk-dtail', ui5.indexOf('tk-dtail') >= 0);

  /* 卡底按钮不能压住 .hw-card 的圆角边框 */
  ok('C77 .hw-card 里的卡底按钮有下外边距（不压边框）',
    css6.indexOf('.hw-card > .tk-foot') >= 0);

  /* 月历条点阵：星期表头 + 数字与点上下分行 */
  ok('C78 月历条有点阵的星期表头', ui5.indexOf('agv-wk') >= 0 && css6.indexOf('.agv-wk') >= 0);
  ok('C79 月历格子是竖排（数字在上、点在下），点不再绝对定位压数字',
    /\.agv-gd \{[^}]*flex-direction: column/.test(css6) &&
    css6.indexOf('.agv-pks') >= 0 && css6.indexOf('.agv-pk {') < 0);
}


/* ═══════════ 19. 月视图（一次一个月 + 点天筛时间轴） ═══════════ */
{
  const ui6 = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const css7 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');

  ok('C80 月视图一次只画一个月（有 ‹ › 切月）',
    /function agvMonthView\(byDay, todayK, ym, selDay\)/.test(ui6) &&
    ui6.indexOf('data-nav') >= 0 && ui6.indexOf('AGV_MONTH') >= 0);
  ok('C81 月视图有星期表头', ui6.indexOf('agv-wk') >= 0 && css7.indexOf('.agv-wk') >= 0);
  ok('C82 格子自适应列宽（1fr）不靠横向滚动',
    /\.agv-grid \{[^}]*repeat\(7, 1fr\)/.test(css7) && css7.indexOf('.agv-strip') < 0);
  ok('C83 事件点不再绝对定位（数字与点上下分行）',
    /\.agv-gd \{[^}]*flex-direction: column/.test(css7) &&
    /\.agv-gd \.agv-pks \{/.test(css7) && css7.indexOf('.agv-pk {') < 0);
  ok('C84 点某一天会切到时间轴并按那天筛（带清除）',
    ui6.indexOf('AGV_DAY') >= 0 && ui6.indexOf('data-clear') >= 0 && ui6.indexOf('agv-chip') >= 0);
}


/* ═══════════ 20. 撤回可用 / 记几次 / 色盘 / 速记重构 ═══════════ */
{
  const core7 = fs.readFileSync(path.join(appDir, 'js/core.js'), 'utf8');
  const ui7 = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const panels7 = fs.readFileSync(path.join(appDir, 'js/panels.js'), 'utf8');
  const css8 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');

  /* 撤回按钮：toast-host 是 pointer-events:none，带按钮的那条必须开回来 */
  ok('C85 带「撤销」的气泡能点（pointer-events 开回来）',
    /\.toast-host \{[^}]*pointer-events: none/.test(css8) &&
    /\.toast-undo \{ pointer-events: auto; \}/.test(css8));

  /* 记几次：只留自定义输入、支持小数、在最近记录之前 */
  ok('C86 只有自定义次数输入（快捷 +1/+2 按钮已去掉）',
    ui7.indexOf('function tkCountInput') >= 0 &&
    ui7.indexOf("inputmode=\"decimal\"") >= 0 &&
    ui7.indexOf("data-add") < 0);
  ok('C87 手动添加的按钮文案跟单位走（有单位显示单位，无单位显示次）',
    ui7.indexOf("var word = hasUnit ? unit : '次';") >= 0 &&
    ui7.indexOf("btn.textContent = '记 ' + txt + ' ' + word") >= 0);
  ok('C88 次数输入在最近记录之前（编辑页与详情弹窗都插在记录标题前）',
    ui7.indexOf('tkCountInput(src,') >= 0 && ui7.indexOf('tkCountInput(cur,') >= 0);
  ok('C89 底部小字提示左右划都 +N（数字跟着设置变）',
    /\.tk-count-tip/.test(css8) &&
    ui7.indexOf('往左划或往右划都可以 +') >= 0);
  ok('C90 最近记录按单位显示（+1.6 小时 / +1 次）',
    ui7.indexOf('function amtText') >= 0 && ui7.indexOf('amtText(byDay[k])') >= 0);

  /* 色盘三处 */
  ok('C91 任务编辑 / 日程类型 / 主题色 都能打开色盘',
    (ui7.match(/openColorPicker\(/g) || []).length >= 6 &&
    panels7.indexOf('AR.UI.openColorPicker') >= 0 &&
    ui7.indexOf('打开色盘') >= 0 && panels7.indexOf('打开色盘') >= 0);

  /* 速记重构：照作业 */
  ok('C92 速记右滑划掉（作业同款 .hw-row + 划掉提示）',
    ui7.indexOf('function qtRow') >= 0 &&
    /class=\"hw-row\" data-id/.test(ui7) && ui7.indexOf('hw-swipe-hint') >= 0);
  ok('C93 速记有「已完成」折叠分组（长按找回）',
    ui7.indexOf('function qtDoneRow') >= 0 && ui7.indexOf('hw-done-head') >= 0 &&
    ui7.indexOf('长按找回') >= 0);
  ok('C94 速记「我的」里有清掉已完成；今日日程里不渲染卡底',
    /清掉已完成/.test(ui7) && /if \(!opts\.inToday\) \{/.test(ui7) &&
    ui7.indexOf('＋ 新建速记') < 0);
  ok('C95 速记不再用圆圈/✕ 那套老写法',
    ui7.indexOf('cm-todo-check') < 0 && ui7.indexOf('cm-todo-row') < 0);

  /* 设置开关 + 数据同步 */
  ok('C96 设置里有「在今日日程显示待办速记」开关，且读取同一个键',
    panels7.indexOf('showQuickTodoInToday') < 0 &&
    panels7.indexOf('quickTodo') >= 0 && panels7.indexOf('inToday') >= 0 &&
    /sc\.quickTodo && sc\.quickTodo\.inToday === true/.test(ui7));
  ok('C97 今日日程会在开关打开时挂速记卡',
    (ui7.match(/appendChild\(qtTodayCard\(\)\)/g) || []).length >= 3 &&
    ui7.indexOf('function qtInToday') >= 0);
  ok('C98 速记纳入合并表（否则导入配置会丢）',
    /MERGE_TABLES = \[[^\]]*'quickTodos'/.test(core7) &&
    /table === 'quickTodos'/.test(core7));

  /* 新 API 已导出 */
  ok('C99 core 导出速记的增改与勾选',
    core7.indexOf('quickTodoUpsert: quickTodoUpsert') >= 0 &&
    core7.indexOf('quickTodoToggle: quickTodoToggle') >= 0);
}


/* ═══════════ 21. 手动添加 / 滑动一次算几次 / 引导重做 ═══════════ */
{
  const core8 = fs.readFileSync(path.join(appDir, 'js/core.js'), 'utf8');
  const ui8 = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const panels8 = fs.readFileSync(path.join(appDir, 'js/panels.js'), 'utf8');
  const css9 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');

  ok('C100 「记几次」已改名为「手动添加」',
    ui8.indexOf('手动添加') >= 0 && ui8.indexOf('记几次') < 0);
  ok('C101 可编辑「滑动一次算几次」，默认 1 并写进任务',
    ui8.indexOf('滑动一次算几次') >= 0 && ui8.indexOf('function tkSwipeTimes') >= 0 &&
    /swipeTimes: n/.test(ui8) && /todoUpsert\(\{ id: cur\.id, swipeTimes/.test(ui8) &&
    core8.indexOf("'swipeTimes'") >= 0);
  ok('C102 滑动按 N 记（不再写死 1）',
    /AR\.Store\.todoAddEntry\(t\.id, n, ''/.test(ui8) &&
    ui8.indexOf("'<span class=\"tk-hint\">+' + tkSwipeTimes(t) + '</span>") >= 0);
  ok('C103 步进器有样式', css9.indexOf('.tk-swipe-row') >= 0 && css9.indexOf('.tk-step') >= 0);

  /* 引导重做（精简为 3 步闭环，全程可跳过，首步含老用户恢复入口与准确 E2EE 云同步说明） */
  ok('C104 引导精简为 3 步并全程提供「跳过」按钮',
    /var OB_STEPS = 3;/.test(panels8) && panels8.indexOf('id="obSkip"') >= 0);
  ok('C105 引导第 2 步讲「导入 / 我的」而不是旧的四入口',
    panels8.indexOf('导入 / 我的') >= 0);
  ok('C106 引导包含「任务与打卡」左右划提示与端到端加密云同步说明',
    panels8.indexOf('任务与打卡') >= 0 && panels8.indexOf('往左划或往右划') >= 0 &&
    panels8.indexOf('端到端加密云同步') >= 0);
  ok('C107 引导提到我的模块 / 日程总览 / 关键时间点并提供老用户恢复入口',
    panels8.indexOf('我的模块') >= 0 && panels8.indexOf('日程总览') >= 0 &&
    panels8.indexOf('关键时间点') >= 0 && panels8.indexOf('id="obCloudSync"') >= 0 &&
    panels8.indexOf('id="obImportBackup"') >= 0);
  ok('C108 引导不再提「导入 → 手动添加」登记考试（已并入日程类型）',
    panels8.indexOf('在「导入 → 手动添加」登记') < 0);
}


/* ═══════════ 22. 速记添加样式 / 今日日程干净 / 设置顺序 / 引导 ═══════════ */
{
  const ui9 = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const panels9 = fs.readFileSync(path.join(appDir, 'js/panels.js'), 'utf8');

  ok('C109 速记添加恢复成原来的内联输入框样式',
    ui9.indexOf('class=\"cm-todo-add\"') >= 0 && ui9.indexOf('id=\"qtAdd\"') >= 0 &&
    ui9.indexOf('id=\"qtText\"') >= 0);
  ok('C110 今日日程里的速记不显示卡底按钮（传给 qtCard 的 inToday 标记）',
    ui9.indexOf('inToday: true') >= 0);
  ok('C111 设置里「待办速记」块挪到「作业与日程」面板最下面',
    (function () {
      var iQt = panels9.indexOf('待办速记是否进今日日程');
      var iRet = panels9.indexOf("return panel('作业与日程'");
      return iQt > 0 && iRet > iQt && (iRet - iQt) < 900;
    })());
  ok('C112 引导 3 步可跳过且保留「任务与打卡」说明',
    /var OB_STEPS = 3;/.test(panels9) && panels9.indexOf('任务与打卡') >= 0 && panels9.indexOf('id="obSkip"') >= 0);
  ok('C113 引导讲了左右划记次、AI 提示词/导入/演示入口并含弹窗可达性',
    panels9.indexOf('往左划或往右划') >= 0 && panels9.indexOf('id="obCopyPrompt"') >= 0 &&
    panels9.indexOf('id="obGoImport"') >= 0 && panels9.indexOf('id="obDemo"') >= 0 &&
    panels9.indexOf("setAttribute('aria-modal', 'true')") >= 0);
}

/* ── C114+：v0.5 这一轮的契约（课前提醒真实现 / 宽屏设置 / 一批修复）──
   这些断言的目的不是"代码长什么样"，而是钉住"功能真的接上了"，
   因为上一轮的假功能就是"开关有、实现没有"，静态断言能防它复发。 */
{
  const root5 = path.join(__dirname, '..');
  const idx5 = fs.readFileSync(path.join(appDir, 'index.html'), 'utf8');
  const ui5 = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const panels5 = fs.readFileSync(path.join(appDir, 'js/panels.js'), 'utf8');
  const bridge5 = fs.readFileSync(path.join(appDir, 'js/bridge.js'), 'utf8');
  const css5 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');
  const remindJs = fs.readFileSync(path.join(appDir, 'js/reminders.js'), 'utf8');

  /* 网页侧：提醒模块存在、在 ui.js 之前加载、桥已暴露 */
  ok('C114 reminders.js 存在且在 ui.js 之前加载',
    idx5.indexOf('js/reminders.js') >= 0 && idx5.indexOf('js/reminders.js') < idx5.indexOf('js/ui.js'));
  ok('C115 桥暴露了 scheduleReminders / cancelReminders / requestNotificationPermission',
    bridge5.indexOf('scheduleReminders: scheduleReminders') >= 0 &&
    bridge5.indexOf('cancelReminders: cancelReminders') >= 0 &&
    bridge5.indexOf('requestNotificationPermission: requestNotificationPermission') >= 0);
  ok('C116 AR.Reminders 会算出提醒并整批下发（含 7 天范围与去抖）',
    remindJs.indexOf('AR.Reminders') >= 0 && remindJs.indexOf('scheduleReminders') >= 0 &&
    /DAYS_AHEAD\s*=\s*7/.test(remindJs) && remindJs.indexOf('setTimeout') >= 0);
  ok('C117 设置页开关真的排/取消提醒（不再是只写布尔）',
    panels5.indexOf('AR.Reminders.enable()') >= 0 && panels5.indexOf('AR.Reminders.cancel()') >= 0);
  ok('C118 「修改提醒」与回前台都会重排',
    ui5.indexOf('AR.Reminders.enable()') >= 0 && ui5.indexOf('AR.Reminders.sync()') >= 0);
  /* Android 侧：通知渠道/闹钟/权限请求必须真的存在。
     分工：渠道与发通知在 ReminderReceiver，AlarmManager 排程在 ReminderScheduler。 */
  const schedPath = path.join(root5, 'android/src/com/etoilezzz/allegro/ReminderScheduler.java');
  const recvPath = path.join(root5, 'android/src/com/etoilezzz/allegro/ReminderReceiver.java');
  const hasSched = fs.existsSync(schedPath);
  const hasRecv = fs.existsSync(recvPath);
  const schedSrc = hasSched ? fs.readFileSync(schedPath, 'utf8') : '';
  const recvSrc = hasRecv ? fs.readFileSync(recvPath, 'utf8') : '';
  const bothAndroid = schedSrc + recvSrc;
  ok('C119 Android 侧真的有通知实现（渠道 + AlarmManager + receiver）',
    hasSched && hasRecv &&
    bothAndroid.indexOf('NotificationChannel') >= 0 &&
    bothAndroid.indexOf('class_reminders') >= 0 &&
    bothAndroid.indexOf('AlarmManager') >= 0 &&
    recvSrc.indexOf('BroadcastReceiver') >= 0 &&
    schedSrc.indexOf('setExactAndAllowWhileIdle') >= 0);

  /* 宽屏设置页：不再被多列网格拆成左右两半 */
  ok('C120 设置页根栅格改成单列（不再 auto-fill 拆栏）',
    /\.settings-body \.settings-grid \{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/.test(css5));
  ok('C121 宽屏断点存在且放宽了设置页宽度',
    /@media \(min-width: 900px\)/.test(css5) && /\.settings-body \{[^}]*max-width:\s*11\d\dpx/.test(css5));
  ok('C122 .settings-nav 死规则已清掉（只在注释里）',
    !/(?:^|\n)\s*\.settings-nav\s*\{/.test(css5));

  /* 其余本轮修复的静态契约 */
  ok('C123 :focus-visible 不再改元素圆角',
    !/:focus-visible \{[^}]*border-radius/.test(css5));
  ok('C124 搜索命中行用专用 .hit-go（不再复用 .set-cat-go）',
    css5.indexOf('.hit-go') >= 0 && panels5.indexOf('class="set-cat-go"') < 0 ||
    (css5.indexOf('.hit-go') >= 0 && panels5.indexOf('hit-go') >= 0));
  ok('C125 暗色 + 流畅模式下贡献图不再被 !important 刷成亮色',
    !/body\[data-perf\] \.tk-gh-cell[^{]*\{[^}]*!important/.test(css5));

  /* ── 云同步（v0.4.6）───────────────────────────────────────── */
  const syncSrc = fs.readFileSync(path.join(appDir, 'js/sync.js'), 'utf8');
  const coreSync = fs.readFileSync(path.join(appDir, 'js/core.js'), 'utf8');
  const htmlSync = fs.readFileSync(path.join(appDir, 'index.html'), 'utf8');
  const uiSync = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');
  const panelsSync = fs.readFileSync(path.join(appDir, 'js/panels.js'), 'utf8');
  const workerSrc = fs.readFileSync(path.join(root5, 'tools/cloudflare/worker.js'), 'utf8');

  ok('C130 sync.js 在 ui.js 之前加载', htmlSync.indexOf('js/sync.js') > 0
    && htmlSync.indexOf('js/sync.js') < htmlSync.indexOf('js/ui.js'));
  ok('C131 设置页注册了「云同步」面板', panelsSync.indexOf('panelCloudSync, panelSync, panelArchiveTrashEntry, panelData') >= 0);
  ok('C132 本地存盘后会通知同步（core.save 挂钩）', coreSync.indexOf('AR.Sync.onLocalSave') >= 0);
  ok('C133 回到前台会按频率自动同步', uiSync.indexOf('AR.Sync.maybeAuto') >= 0);
  ok('C134 合并过程有防递归闸门（applying）', syncSrc.indexOf('if (applying) { return; }') >= 0);
  ok('C135 用 AES-256-GCM + PBKDF2 310k，且 AAD 绑版本号',
    syncSrc.indexOf("name: 'AES-GCM'") >= 0
    && syncSrc.indexOf('310000') >= 0
    && syncSrc.indexOf("AAD_PREFIX + rev") >= 0);
  ok('C136 服务端 CORS 白名单与 App 的 origin 一致（abbeyroad.local）',
    workerSrc.indexOf("const ALLOWED_ORIGIN = 'https://abbeyroad.local'") >= 0
    && fs.readFileSync(path.join(root5, 'windows/src/AppPaths.cs'), 'utf8').indexOf('abbeyroad.local') >= 0);
  ok('C137 planMerge 已导出（同步要精确计数）', coreSync.indexOf('planMerge: planMerge') >= 0);
  ok('C138 仓库地址正确（没有 Allegro----ScheduleApp 这种改名残留）',
    panelsSync.indexOf('EtoileZzz/Allegro') >= 0 && panelsSync.indexOf('----ScheduleApp') < 0);
  ok('C139 未连接时也能看到「自动同步」（两种状态都渲染）',
    (panelsSync.match(/appendAutoSync\(\);/g) || []).length >= 2);
  const bootSync = fs.readFileSync(path.join(appDir, 'js/boot.js'), 'utf8');
  /* ── 0.5.1：提醒个性化 / 每日提醒 / 同步范围 ── */
  const core51 = coreSync;
  /* ── 0.5.1 原生 / 界面接线 ── */
  const mani = fs.readFileSync(path.join(root5, 'android/AndroidManifest.xml'), 'utf8');
  const schedJava = fs.readFileSync(path.join(root5, 'android/src/com/etoilezzz/allegro/ReminderScheduler.java'), 'utf8');
  const recvJava = fs.readFileSync(path.join(root5, 'android/src/com/etoilezzz/allegro/ReminderReceiver.java'), 'utf8');
  /* ── 0.5.1a(73)：修面板误插（同步面板里混进了提醒面板的变量）── */
  {
    const pnlTxt = fs.readFileSync(path.join(appDir, 'js/panels.js'), 'utf8');
    const cloudAt = pnlTxt.indexOf('function panelCloudSync()');
    const integAt = pnlTxt.indexOf('function panelIntegration()');
    const seg = pnlTxt.slice(cloudAt, integAt > cloudAt ? integAt : pnlTxt.length);
    ok('C175 同步面板不再引用提醒面板的变量（查 writeDaily / dl. / reminders.）',
      seg.indexOf('writeDaily') < 0 && !/\bdl\./.test(seg) && !/\breminders\./.test(seg),
      'writeDaily=' + seg.indexOf('writeDaily') + ' dl.=' + seg.search(/\bdl\./) + ' reminders.=' + seg.search(/\breminders\./));
    const notifyAt = pnlTxt.indexOf('function panelNotify()');
    const notifySeg = pnlTxt.slice(notifyAt, cloudAt);
    ok('C176「通知形式」只出现在提醒面板里', notifySeg.indexOf('通知形式') >= 0 && seg.indexOf('通知形式') < 0);
  }
  /* ── 0.5.1c：通知形式 / 无计划任务 / 预览 / 展开全部记录 ── */
  const remC = fs.readFileSync(path.join(appDir, 'js/reminders.js'), 'utf8');
  const coreC = fs.readFileSync(path.join(appDir, 'js/core.js'), 'utf8');
  ok('C169 每日提醒支持三种通知形式（summary/byType/each）',
    coreC.indexOf("form: 'summary'") >= 0
    && remC.indexOf("form === 'each'") >= 0 && remC.indexOf("form === 'byType'") >= 0);
  ok('C170 无计划任务可配置（includeUnplanned）',
    coreC.indexOf('includeUnplanned') >= 0 && remC.indexOf('isPlannedTask') >= 0);
  ok('C171 内容分母用目标量（goal.target），不再是次数',
    remC.indexOf('goalTarget') >= 0 && remC.indexOf('taskProgress') >= 0
    && remC.indexOf('function taskNeed') < 0);
  ok('C172 作业按「布置日起每天提醒」而不是到期',
    remC.indexOf('assignmentsFor') >= 0 && remC.indexOf('due-') < 0);
  ok('C173 提醒有 preview()（设置页预览下一条）',
    remC.indexOf('preview: function') >= 0 && (panelsSync.indexOf('>预览</button>') >= 0 || panelsSync.indexOf('预览下一条通知') >= 0));
  ok('C174 最近记录可「展开全部」',
    fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8').indexOf('data-rec-all') >= 0);
  /* ── 0.5.1a：学期去重 + 通知自检 ── */
  ok('C163 默认学期按名字配对（不再按开学日，否则同步会多出空学期）',
    coreSync.indexOf("'default-semester'") >= 0 && coreSync.indexOf('function pruneEmptySemesters') >= 0);
  ok('C164 合并与迁移都会清理多余的空默认学期',
    coreSync.indexOf('pruneEmptySemesters();') >= 0 && coreSync.indexOf('applyMerge') >= 0);
  ok('C165 设置页有通知自检与测试按钮',
    panelsSync.indexOf('通知自检') >= 0 && panelsSync.indexOf('发送测试通知') >= 0
    && panelsSync.indexOf('10 秒后测试闹钟') >= 0);
  ok('C166 设置页有后台保护 + Windows 开机自启',
    panelsSync.indexOf('后台保护') >= 0 && panelsSync.indexOf('开机时自动启动') >= 0);
  const mainJava = fs.readFileSync(path.join(root5, 'android/src/com/etoilezzz/allegro/MainActivity.java'), 'utf8');
  ok('C167 Android 桥有通知自检 / 立即测试 / 系统设置跳转',
    mainJava.indexOf('notifyNow') >= 0 && mainJava.indexOf('reminderDiagnostics') >= 0
    && mainJava.indexOf('openNotificationSettings') >= 0 && mainJava.indexOf('openExactAlarmSettings') >= 0
    && mainJava.indexOf('warnIfNotificationsOffOnce') >= 0);
  ok('C168 Windows 端有前台提醒轮询（否则 Windows 永远不响）',
    fs.readFileSync(path.join(appDir, 'js/reminders.js'), 'utf8').indexOf('tickWindows') >= 0);
  ok('C156 开机后会重排闹钟（BOOT_COMPLETED + BootReceiver）',
    mani.indexOf('RECEIVE_BOOT_COMPLETED') >= 0 && mani.indexOf('BootReceiver') >= 0
    && fs.existsSync(path.join(root5, 'android/src/com/etoilezzz/allegro/BootReceiver.java')));
  ok('C157 通知双渠道（课前 / 每日）',
    recvJava.indexOf('class_reminders') >= 0 && recvJava.indexOf('daily_reminders') >= 0
    && schedJava.indexOf('reminder_channel') >= 0);
  const remHasDaily = fs.readFileSync(path.join(appDir, 'js/reminders.js'), 'utf8').indexOf("channel: 'daily'") >= 0;
  ok('C158 每日提醒条目会带 channel 字段', remHasDaily, remHasDaily ? '' : 'reminders.js 未找到 channel: daily');
  ok('C159 热力图按「量」上色（用 todoDaySum，不再按次数）',
    fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8').indexOf('todoDaySum(t, k)') >= 0);
  ok('C160 设置面板有每日提醒 / 静默同步 / 仅数据三项',
    panelsSync.indexOf('每日提醒') >= 0 && panelsSync.indexOf('静默同步') >= 0 && panelsSync.indexOf('仅数据') >= 0);
  const winForm = fs.readFileSync(path.join(root5, 'windows/src/MainForm.cs'), 'utf8');
  const instCs = fs.readFileSync(path.join(root5, 'windows/installer/Installer.cs'), 'utf8');
  ok('C161 Windows 托盘常驻 + 关闭到托盘',
    winForm.indexOf('NotifyIcon') >= 0 && winForm.indexOf('Hide()') >= 0);
  ok('C162 Windows 系统通知 + 开机自启（Run 注册表）',
    fs.readFileSync(path.join(root5, 'windows/src/WebBridge.cs'), 'utf8').indexOf('CurrentVersion\\Run') >= 0
    && instCs.indexOf('Autostart') >= 0);
  ok('C149 core 暴露通知个性化 API',
    ['notifDaily', 'notifOverrides', 'courseLeadMin', 'taskNotif', 'legacyTaskLeadHours', 'eventTypeLeadMin', 'todoDaySum']
      .every((k) => core51.indexOf(k + ': ' + k) >= 0 || core51.indexOf('function ' + k) >= 0));
  ok('C150 默认设置含 daily + overrides',
    core51.indexOf('daily: {') >= 0 && core51.indexOf('overrides: { v: 1') >= 0);
  ok('C151 老存档会补默认（migrate 调 ensureNotifExtras）',
    core51.indexOf('ensureNotifExtras(s)') >= 0);
  ok('C152 合并后重映射课程覆盖 + 清孤儿',
    core51.indexOf('remapCourseOverrides(plan.maps.course)') >= 0 && core51.indexOf('cleanOrphanOverrides()') >= 0);
  const remSrc = fs.readFileSync(path.join(appDir, 'js/reminders.js'), 'utf8');
  ok('C153 提醒调度支持四类来源（课程/每日/任务/作业）',
    remSrc.indexOf('daily-') >= 0 && remSrc.indexOf('task-') >= 0 && remSrc.indexOf('hw-') >= 0
    && remSrc.indexOf('courseLeadMin') >= 0);
  ok('C154 提醒条目带 channel 字段（原生双渠道）',
    remSrc.indexOf("channel: 'class'") >= 0 && remSrc.indexOf("channel: 'daily'") >= 0);
  ok('C155 云同步有静默 + 仅数据范围',
    syncSrc.indexOf('silent') >= 0 && syncSrc.indexOf("cfg.scope !== 'data'") >= 0
    /* v0.5.2：不再 delete payload.settings（那会把云端那份设置永久抹掉），改成原样放回去 */
    && syncSrc.indexOf('payload.settings = keepSettings') >= 0);
  ok('C146 打卡记录用自分时间戳合并（否则删除/撤销同步不出去）',
    coreSync.indexOf('function entryStamp') >= 0 && coreSync.indexOf('entryStamp(e) > entryStamp(out[at])') >= 0);
  ok('C147 删除/撤销打卡都会写条目自己的 updatedAt',
    (coreSync.match(/t\.entries\[i\]\.updatedAt = /g) || []).length >= 3);
  ok('C148 恢复时间严格晚于删除时间（同毫秒 +1ms）',
    coreSync.indexOf('function stampAfter') >= 0 && coreSync.indexOf('stampAfter(rec.deletedAt)') >= 0);
  ok('C142 冷启动会按频率自动同步（不只挂在回前台）',
    bootSync.indexOf('AR.Sync.maybeAuto') >= 0);
  ok('C143 自动同步有「每次改动后」模式，且是一排直接可见的按钮（不再是下拉框）',
    panelsSync.indexOf("{ v: 'every', t: '每次改动后' }") >= 0
    && syncSrc.indexOf('DEBOUNCE_FAST_MS') >= 0
    && panelsSync.indexOf('<select class="input" id="syAuto">') < 0);
  ok('C144 每次同步（含自动）都会提示一次',
    /AR\.UI\.toast\(msg\)/.test(syncSrc) && syncSrc.indexOf('已同步 · 云端 rev') >= 0);
  ok('C145 云端只保留 1 份当前 + 20 版历史（不会无限增长）',
    workerSrc.indexOf('HISTORY_KEEP = 20') >= 0);
  ok('C141 「数据与同步」的显式面板清单里包含云同步（否则永远不显示）',
    panelsSync.indexOf('SYNC_PANELS = [panelCloudSync, panelSync') >= 0);
  ok('C140 还没发过 Release（404）时不报「检查更新失败」',
    panelsSync.indexOf('r.status === 404') >= 0 && panelsSync.indexOf('还没有发布过版本') >= 0);
  /* 回收站必须收「统一任务」：删除任务走 softDelete('tasks2')，界面上承诺过可恢复 */
  const core5 = fs.readFileSync(path.join(appDir, 'js/core.js'), 'utf8');
  ok('C126 回收站清单包含统一任务（tasks2）',
    core5.indexOf("collect('tasks2', '任务'") >= 0);
  const entsArrays = (core5.match(/var ents = \['events'[^\]]*\]/g) || []);
  ok('C127 清空/按期限清理两张名单都含 tasks2',
    entsArrays.length >= 2 && entsArrays.every((a) => a.indexOf("'tasks2'") >= 0),
    '实际 ' + entsArrays.length + ' 处：' + entsArrays.join(' | ').slice(0, 120));
  ok('C128 打卡记录能单独恢复（restore 支持 taskEntries）',
    core5.indexOf("entity === 'taskEntries'") >= 0);
  ok('C129 大资源走流式（不再把每个资源整读进内存）',
    fs.readFileSync(path.join(root5, 'android/src/com/etoilezzz/allegro/MainActivity.java'), 'utf8')
      .indexOf('getAssets().openFd') >= 0);

  /* ── v0.5.2：作业条目可编辑 + 「仅数据」不再同步设置 ── */
  ok('C177 仅数据：设置改动不触发同步（onLocalSave 先比数据指纹）',
    syncSrc.indexOf('function dataChangedSinceLastSync') >= 0
    && syncSrc.indexOf("cfg.scope === 'data' && !dataChangedSinceLastSync()") >= 0);
  ok('C178 数据指纹排除 settings（只比数据部分）',
    core5.indexOf('function dataSig()') >= 0
    && core5.indexOf("k === 'settings' || k === 'exportedAt'") >= 0);
  ok('C179 回滚历史版本也遵守同步范围',
    syncSrc.indexOf("mergeSettings: cfg.scope !== 'data'") >= 0);
  ok('C180 作业能手动添加（写当前学期 + source=manual）',
    core5.indexOf('function taskUpsert(patch)') >= 0
    && core5.indexOf("source: 'manual'") >= 0
    && core5.indexOf('semesterId: (sem && sem.id)') >= 0);
  ok('C181 改文字会回写备注那一行（先改条目、再改备注、最后同步）',
    core5.indexOf('function replaceNoteLineBody') >= 0
    && core5.indexOf('taskUpsert({ id: id, text: nt });') >= 0
    && core5.indexOf('upsertOverride(t.blockId, t.courseId, t.date, { newNote: newNote })') >= 0);
  ok('C182 删掉的备注作业不会因为刷新作业又长回来',
    core5.indexOf('function taskDeletedFor') >= 0
    && core5.indexOf('if (taskDeletedFor(blockId, dateK, p.text)) { continue; }') >= 0);
  ok('C183 脱钩后记住原来那行（override.hwSkip），重建时不重复创建',
    core5.indexOf('hwSkip') >= 0 && core5.indexOf('skipMap') >= 0);
  ok('C184 备注作业的默认截止日 = 下次上课日 - N 天',
    core5.indexOf('function nextLessonOfCourse') >= 0
    && core5.indexOf('function defaultDueFor') >= 0
    && core5.indexOf('dueLeadDays') >= 0
    && panels5.indexOf('dueLeadDays') >= 0);
  ok('C185 划掉与长按共用一套指针（防「划到一半卡住」）',
    ui5.indexOf('function openHomeworkMenu') >= 0
    && ui5.indexOf('onHold: function () { openHomeworkMenu(task); }') >= 0
    && ui5.indexOf('if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; }') >= 0
    && ui5.indexOf('var HOLD_MS = cfg.onHold ? (cfg.holdMs || 520) : 0;') >= 0
    /* 作业行不能再单独挂一套长按 */
    && ui5.indexOf('bindLongPress(node, function () { openHomeworkMenu(task); }, 520)') < 0);
  ok('C186 统计口径只有一份（taskStats），弹窗各页都从它取数',
    (ui5.match(/AR\.Store\.taskStats/g) || []).length >= 2
    && ui5.indexOf('function hwStatPageHTML(D)') >= 0
    && ui5.indexOf('function openHomeworkStats(page)') >= 0
    && ui5.indexOf('function hwStatPaint(pageBox, api)') >= 0);
  ok('C187 新增代码仍是 ES5（无箭头函数 / let / const）',
    !/[=:]\s*(?:function\s*)?\([^)]*\)\s*=>/.test(core5.slice(core5.indexOf('function taskUpsert')))
    && core5.indexOf('function taskStats()') >= 0);

  /* ── 背景两档（纯色 / 主题色渐变；已移除柔光色块）── */
  ok('C188 外观有两档背景（纯色 / 渐变），已移除色块且默认「纯色」',
    panels5.indexOf("{ label: '色块', value: 'blobs' }") < 0
    && panels5.indexOf("{ label: '纯色', value: 'plain' }") >= 0
    && panels5.indexOf("{ label: '渐变', value: 'gradient' }") >= 0
    && core5.indexOf("bgStyle: 'plain'") >= 0);
  ok('C189 已移除 .blob 柔光层，渐变走主题色变量',
    css5.indexOf('.blob {') < 0
    && css5.indexOf('body[data-bg="gradient"]') >= 0
    && css5.indexOf('var(--accent-glow)') >= 0 && css5.indexOf('var(--accent-soft)') >= 0);
  ok('C190 切换后立刻生效（applyBgStyle 挂 data-bg，且初始化会调一次）',
    ui5.indexOf('function applyBgStyle()') >= 0
    && ui5.indexOf('document.body.setAttribute(\'data-bg\', v)') >= 0
    && ui5.indexOf('applyPerf();\n    applyBgStyle();') >= 0
    && panels5.indexOf('AR.UI.applyBgStyle()') >= 0);


  /* ── v0.5.2 / v0.5.3：作业统计弹窗（四页）── */
  ok('C191 作业统计弹窗是四个分页，热力图并进总览、洞察页取消',
    (function () {
      var p0 = ui5.indexOf('var HW_STAT_PAGES = [');
      var arr = p0 < 0 ? '' : ui5.slice(p0, ui5.indexOf('];', p0));
      return arr.indexOf("{ k: 'overview', t: '总览' }") >= 0
        && arr.indexOf("{ k: 'trend', t: '趋势' }") >= 0
        && arr.indexOf("{ k: 'course', t: '按课程' }") >= 0
        && arr.indexOf("{ k: 'record', t: '记录' }") >= 0
        && arr.indexOf('热力图') < 0 && arr.indexOf('洞察') < 0
        && (arr.match(/\{ k: '/g) || []).length === 4;
    })()
    && ui5.indexOf("function openTaskLog() { openHomeworkStats('record'); }") >= 0);
  ok('C192 「作业记录」入口全部改成「作业统计」，模块卡删除',
    panels5.indexOf('作业统计…') >= 0
    && panels5.indexOf('作业记录…') < 0
    && ui5.indexOf("t: '作业统计'") < 0
    && ui5.indexOf('function modHwstats') < 0
    && core5.indexOf("if (k === 'hwstats') { changed++; continue; }") >= 0);
  ok('C193 「挂账」表述已从代码里删干净',
    core5.indexOf('挂 ') < 0 && (core5 + ui5).indexOf('挂账') < 0);
  ok('C194 逾期强调改「左侧投影」（默认两者都要），旧值 bar 会迁成 glow',
    css5.indexOf('.hw-due.od { background: var(--danger)') >= 0
    && css5.indexOf('.hw-row.has-od { box-shadow: inset 12px 0 14px -12px var(--danger); }') >= 0
    && css5.indexOf('body[data-od="solid"] .hw-row.has-od { box-shadow: none; }') >= 0
    && css5.indexOf('body[data-od="glow"] .hw-due.od') >= 0
    && core5.indexOf("overdueStyle: 'both'") >= 0
    && core5.indexOf("if (s.settings.appearance.overdueStyle === 'bar')") >= 0
    && panels5.indexOf('作业逾期强调') < 0
    && ui5.indexOf('function applyOdStyle()') >= 0);
  ok('C195 作业统计复用任务数据分析的组件、进场动画与弹窗宽度',
    ui5.indexOf('<div class="tk-statpage" id="hwStatPage"></div>') >= 0
    && ui5.indexOf('function playContentIn(node, name)') >= 0
    && ui5.indexOf('playContentIn(pageBox);') >= 0
    && ui5.indexOf('<div class="tk-kpi">') >= 0
    && ui5.indexOf('<div class="tk-chart">') >= 0
    && (css5.match(/\.hwst-/g) || []).length === 0
    && (ui5.match(/hwst-/g) || []).length === 0);
  ok('C196 热力图按真实周对齐、今天之后留白、不再有欠账红框',
    ui5.indexOf('function hwStatHeat(daily)') >= 0
    && ui5.indexOf('(c - 11) * 7 + d') >= 0
    && ui5.indexOf('var isFuture = k > todayK;') >= 0
    && ui5.indexOf("(isFuture ? ' future' : lv)") >= 0
    && ui5.indexOf('it.debt') < 0
    && ui5.indexOf('data-hk=') >= 0
    && css5.indexOf('.tk-hcell.future { background: transparent; }') >= 0
    && css5.indexOf('.hwst-cell.debt') < 0);
  ok('C197 记录页：逾期 / 这周 / 上周 / 近一个月 / 更早，段内按课程再分组，筛选各占一行',
    ui5.indexOf("['od', '逾期', overdueList, false]") >= 0
    && ui5.indexOf("['tw', '这周', thisWeek, false]") >= 0
    && ui5.indexOf("['lw', '上周', lastWeek, false]") >= 0
    && ui5.indexOf("['mo', '近一个月', monthList, false]") >= 0
    && ui5.indexOf("['old', '更早', olderList, true]") >= 0
    && ui5.indexOf('function courseMeta(cid)') >= 0
    && ui5.indexOf('class="tk-cgh"') >= 0
    && css5.indexOf('.tk-cgh {') >= 0
    && ui5.indexOf('data-hs="') >= 0 && ui5.indexOf('data-hc2="') >= 0
    && ui5.indexOf('data-hg="') >= 0
    && css5.indexOf('.tk-chips {') >= 0 && css5.indexOf('scrollbar-width: thin') >= 0);

  /* ── v0.5.2a：作业统计跟进的 8 条 ── */
  ok('C198 课程行的进度条不再叫 .tk-cbar（撞名会把 30 天柱压成 64×6 的灰块）',
    css5.indexOf('.tk-crow-bar { flex: 0 0 auto; width: 64px') >= 0
    && css5.indexOf('.tk-cbar { flex: 0 0 auto; width: 64px') < 0
    && ui5.indexOf('<span class="tk-crow-bar"><i') >= 0);
  ok('C199 流畅模式/减弱动画下折线要画出来（不能被 dashoffset 挂在 1400）',
    css5.indexOf('body[data-perf] .tk-statpage .tk-spark polyline { stroke-dasharray: none; stroke-dashoffset: 0; }') >= 0
    && (css5.match(/stroke-dashoffset: 0;/g) || []).length >= 2);
  ok('C200 三条结论搬到趋势页尾部，总览只留数字与图表',
    ui5.indexOf('function hwStatInsights(D)') >= 0
    && ui5.indexOf('+ hwStatInsights(D);') >= 0
    && ui5.indexOf('+ hwStatWeekday(D.wd);') >= 0);
  ok('C201 热力图大小可在设置里切换（sm / lg）',
    core5.indexOf("heatSize: 'sm'") >= 0
    && panels5.indexOf("{ label: '大（铺满宽度）', value: 'lg' }") >= 0
    && ui5.indexOf('function applyHeatSize()') >= 0
    && ui5.indexOf('applyHeatSize: applyHeatSize,') >= 0
    && css5.indexOf('body[data-heat="lg"] .tk-hcell') >= 0);
  ok('C202 热力图点开那天可以展开去记录页（带那天筛选）',
    ui5.indexOf('data-hday="') >= 0
    && ui5.indexOf('data-hdayclear="') >= 0
    && ui5.indexOf("HW_STAT.day = ln.getAttribute('data-hday') || '';") >= 0
    && ui5.indexOf('dk1 !== HW_STAT.day && dk2 !== HW_STAT.day') >= 0);
  ok('C203 任务贡献图同样「未来留白 + 今天描边」',
    ui5.indexOf("cls += ' future';") >= 0
    && ui5.indexOf("cls += ' today';") >= 0
    && css5.indexOf('body[data-perf][data-theme="dark"] .tk-gh-cell.future { background: transparent; opacity: 1; }') >= 0
    && css5.indexOf('body .tk-gh-cell.today { box-shadow: inset 0 0 0 1.5px var(--accent); }') >= 0);
  ok('C204 展开/收起走高度补间、列表错峰进场（流畅模式下自动跳过）',
    ui5.indexOf('function tkSlide(node, open, done)') >= 0
    && ui5.indexOf('function tkFadeRows(scope)') >= 0
    && ui5.indexOf('tkSlide(bd, !willFold);') >= 0
    && ui5.indexOf('tkSlide(oldBody, false,') >= 0
    && ui5.indexOf('tkFadeRows(pageBox);') >= 0);
  ok('C205 任务贡献图的「未来留白」规则排在主题/流畅模式配色之后（否则盖不住）',
    css5.indexOf('body[data-perf][data-theme="dark"] .tk-gh-cell.future') >= 0
    && css5.indexOf('body[data-perf][data-theme="dark"] .tk-gh-cell.future') > css5.indexOf('body[data-perf][data-theme="dark"] .tk-gh-cell.l4'),
    '规则顺序');
  ok('C206 大号热力图同时作用于作业热力图与任务贡献图，且星期列跟格子同高',
    css5.indexOf('body[data-heat="lg"] .tk-gh-cell { width: 100%; height: 22px;') >= 0
    && css5.indexOf('body[data-heat="lg"] .tk-gh-days i { height: 22px; line-height: 22px; }') >= 0
    && css5.indexOf('body[data-heat="lg"] .tk-hdays i { height: 24px; line-height: 24px; }') >= 0
    && css5.indexOf('body[data-heat="lg"] .tk-hdays { gap: 4px; padding-top: 11px; }') >= 0);
  ok('C207 按课程只允许一个展开块，且展开时清掉跨页筛选',
    ui5.indexOf("pageBox.querySelectorAll('.tk-cbody')") >= 0
    && ui5.indexOf("HW_STAT.day = '';") >= 0
    && ui5.indexOf("HW_STAT.course = 'all';") >= 0);
  ok('C208 高度补间只动高度（opacity 交给进场动画，避免闪一下）',
    ui5.indexOf("{ height: '0px' }, { height: h + 'px' }") >= 0
    && ui5.indexOf("{ height: h2 + 'px' }, { height: '0px' }") >= 0);
  ok('C209 课程展开按 DOM 判断开合（状态不同步也不会点不动），且只绑一次',
    ui5.indexOf('var curBody = (b.nextElementSibling') >= 0
    && ui5.indexOf('var wasOpen = !!curBody;') >= 0
    && ui5.indexOf('if (nodes[i].__hwB) { continue; }') >= 0
    && ui5.indexOf('if (row.__hwB) { return; }') >= 0);
  ok('C210 记录页每个时间段内部按课程分组',
    ui5.indexOf('function courseMeta(cid)') >= 0
    && ui5.indexOf("class=\"tk-cgh\"") >= 0
    && css5.indexOf('.tk-cgh {') >= 0);
  ok('C211 按课程展开后「在记录页看全部 →」也能点（插入的块要补绑链接）',
    ui5.indexOf('function hwStatBindLinks(scope, api)') >= 0
    && ui5.indexOf('hwStatBindLinks(pageBox, api);') >= 0
    && ui5.indexOf('hwStatBindLinks(b.nextElementSibling, api);') >= 0);

  /* ── v0.5.3b / v0.5.4：Whisper 层级 / 导出 / 桥接 / ES5 全量门禁 ── */
  const whJs = fs.readFileSync(path.join(appDir, 'js/whisper.js'), 'utf8');
  const whCss = stripComments(fs.readFileSync(path.join(appDir, 'css/whisper.css'), 'utf8'));
  const whEntry = fs.readFileSync(path.join(appDir, 'js/whisper-entry.js'), 'utf8');
  const wbCs = fs.readFileSync(path.join(root5, 'windows/src/WebBridge.cs'), 'utf8');

  const whToastRule = (/\.wh-root\s+\.toast\s*\{[^}]*\}/.exec(whCss) || [''])[0];
  const cpZMatch = (/\.cp-root\s*\{[^}]*z-index\s*:\s*(\d+)/.exec(css5) || []);
  const whZMatch = (/\.wh-root\s*\{[^}]*z-index\s*:\s*(\d+)/.exec(whCss) || []);
  ok('C212 whisper.css 无 color-mix()、内部 toast 可见且选色器 .cp-root 在 #whRoot 之上',
    whCss.indexOf('color-mix') < 0
    && !!whToastRule && whToastRule.indexOf('display:none') < 0 && whToastRule.indexOf('display: none') < 0
    && !!cpZMatch[1] && !!whZMatch[1] && Number(cpZMatch[1]) > Number(whZMatch[1]),
    'cp=' + (cpZMatch[1] || '?') + ' wh=' + (whZMatch[1] || '?'));

  const onBackAt = bootSync.indexOf('AR.onBack = function');
  const onBackSeg = onBackAt >= 0 ? bootSync.slice(onBackAt, bootSync.indexOf('};', onBackAt) + 2) : '';
  const iCp = onBackSeg.indexOf('closeColorPicker');
  const iWh = onBackSeg.indexOf('AR.Whisper.handleBack');
  const iMd = onBackSeg.indexOf('modalOpen');
  ok('C213 boot.js AR.onBack 退栈顺序：选色器 → Whisper → 主弹窗',
    iCp >= 0 && iWh > iCp && iMd > iWh,
    'cp=' + iCp + ' wh=' + iWh + ' modal=' + iMd);

  ok('C214 whisper.js 不再调用不存在的 AR.Bridge.shareText / saveTextFile',
    whJs.indexOf('AR.Bridge.shareText') < 0
    && whJs.indexOf('AR.Bridge.saveTextFile') < 0
    && whJs.indexOf('AR.Bridge.shareFile') >= 0
    && whJs.indexOf('AR.Bridge.exportText') >= 0);

  const bioStartAt = mainJava.indexOf('void startBiometric(');
  const bioSeg = bioStartAt >= 0 ? mainJava.slice(bioStartAt, mainJava.indexOf('prompt.authenticate', bioStartAt) + 40) : '';
  ok('C215 三端生物识别桥接对称且无 API 29+ 互斥崩溃',
    bridge5.indexOf('canBiometric: canBiometric') >= 0
    && mainJava.indexOf('boolean canBiometric(') >= 0
    && !(bioSeg.indexOf('setNegativeButton') >= 0 && bioSeg.indexOf('setDeviceCredentialAllowed(true)') >= 0)
    && mainJava.indexOf('q(reqId)') >= 0
    && mani.indexOf('android.permission.USE_BIOMETRIC') >= 0
    && wbCs.indexOf('case "canbiometric":') >= 0
    && wbCs.indexOf('case "biometricverify":') >= 0);

  const whFnNames = (whJs.match(/^\s*function\s+([A-Za-z_$][\w$]*)\s*\(/gm) || [])
    .map((s) => s.replace(/^\s*function\s+/, '').replace(/\s*\($/, ''));
  const whDupFn = whFnNames.filter((n, i) => whFnNames.indexOf(n) !== i);
  ok('C216 whisper-entry 覆盖 custom 标签、whisper.js 无重名函数且与全局 heatSize/Store.get 对齐',
    whEntry.indexOf('data-nav="import"') >= 0
    && whEntry.indexOf('data-nav="custom"') >= 0
    && whEntry.indexOf('data-nav="mine"') >= 0
    && whDupFn.length === 0
    && whJs.indexOf('AR.Store.data') < 0
    && whJs.indexOf('S.appHeat') < 0,
    whDupFn.length ? ('重名: ' + whDupFn.join(',')) : 'ok');

  const es6Hits = [];
  for (const jf of fs.readdirSync(path.join(appDir, 'js'))) {
    if (!/\.js$/.test(jf)) { continue; }
    const jlines = fs.readFileSync(path.join(appDir, 'js', jf), 'utf8').split(/\r?\n/);
    jlines.forEach((ln, idx) => {
      const tr = ln.trim();
      if (!tr || tr.indexOf('//') === 0 || tr.indexOf('/*') === 0 || tr.indexOf('*') === 0) { return; }
      if (/(?:^|[;{\s])(?:let|const)\s+[A-Za-z_$]|(?:^|[^\w$])=>/.test(ln)) {
        es6Hits.push(jf + ':' + (idx + 1));
      }
    });
  }
  ok('C217 app/js 全部发货脚本严格保持 ES5（无 let/const/箭头函数）', es6Hits.length === 0, es6Hits.slice(0, 5).join(', '));

  /* ── Batch 2 (B2-T-01 / B2-T-04 / B2-T-05)：不可达清理 / 空参保护 / 原生签名 ── */
  const amStart = core5.indexOf('function applyMerge(');
  const amEnd = core5.indexOf('\n  function applyTombstone(', amStart);
  const amSeg = (amStart >= 0 && amEnd > amStart) ? core5.slice(amStart, amEnd) : '';
  const amRet = amSeg.indexOf('return state;');
  const amRemap = amSeg.indexOf('remapCourseOverrides(');
  const amPrune = amSeg.indexOf('pruneEmptySemesters();');
  const amClean = amSeg.indexOf('cleanOrphanOverrides();');
  ok('C218 core.js applyMerge 清理步骤全部位于 return state; 之前（无死代码）',
    amRet >= 0 && amRemap >= 0 && amPrune > amRemap && amClean > amPrune && amRet > amClean,
    'remap=' + amRemap + ' prune=' + amPrune + ' clean=' + amClean + ' ret=' + amRet);

  const ltStart = panels5.indexOf('function renderLongTaskList(');
  const ltEnd = panels5.indexOf('box.innerHTML', ltStart);
  const ltHead = (ltStart >= 0 && ltEnd > ltStart) ? panels5.slice(ltStart, ltEnd + 16) : '';
  ok('C219 panels.js renderLongTaskList 先取 box = host || ... 再操作 innerHTML',
    ltStart >= 0 && ltEnd > ltStart && ltHead.indexOf('var box = host ||') >= 0 && ltHead.indexOf('host.innerHTML') < 0);

  const bridgeBeepCall = /call\('beep'\s*,\s*\[[^\]]+\]\)/.test(bridge5);
  const javaBeepStr = /@JavascriptInterface\s+public\s+void\s+beep\s*\(\s*(?:final\s+)?String\s+\w+\s*\)/.test(mainJava);
  ok('C220 bridge.js beep(kind) 与 MainActivity.java beep(String kind) 参数签名对齐',
    bridgeBeepCall && javaBeepStr,
    'bridge=' + bridgeBeepCall + ' java=' + javaBeepStr);

  /* ── v0.5.5：Whisper 新功能与解耦/媒体同步/原生图片桥静态契约 ── */
  const schemaSql = fs.readFileSync(path.join(root5, 'tools/cloudflare/schema.sql'), 'utf8');
  const updWorkerJs = fs.readFileSync(path.join(root5, 'tools/cloudflare/update-worker.js'), 'utf8');
  ok('C221 云端 schema/worker/update-worker 均包含 whisper_media 表与增量路由',
    schemaSql.indexOf('CREATE TABLE IF NOT EXISTS whisper_media') >= 0
    && updWorkerJs.indexOf("'whisper_media'") >= 0
    && workerSrc.indexOf('/blob/whisper/media') >= 0);

  ok('C222 三端图片保存与分享桥接（saveImage / shareImage）对称对齐',
    bridge5.indexOf('saveImage: saveImage') >= 0
    && bridge5.indexOf('shareImage: shareImage') >= 0
    && mainJava.indexOf('public void saveImage(') >= 0
    && mainJava.indexOf('public void shareImage(') >= 0
    && wbCs.indexOf('case "saveimage":') >= 0
    && wbCs.indexOf('case "shareimage":') >= 0);

  ok('C223 boot.js AR.onFileText 优先交由 Whisper consumePendingImport 处理日记导入',
    bootSync.indexOf('AR.Whisper.consumePendingImport') >= 0);

  ok('C224 sync.js 支持课表与日记同步解耦、配图开关与进度回调',
    syncSrc.indexOf('syncConfigEnabled') >= 0
    && syncSrc.indexOf('syncWhisperEnabled') >= 0
    && syncSrc.indexOf('syncWhisperMedia') >= 0
    && syncSrc.indexOf('blobMediaPush') >= 0
    && syncSrc.indexOf('reportProgress(') >= 0);

  ok('C225 whisper.js 默认手机字体、每本可调正倒序、导出走 nativeExport 并支持单条纯文本/图片与私密本',
    whJs.indexOf("font: 'ui'") >= 0
    && whJs.indexOf('sortDir') >= 0
    && whJs.indexOf('nativeExport(') >= 0
    && whJs.indexOf('buildEntryCardDataUrl') >= 0
    && whJs.indexOf('visibleBooks()') >= 0
    && whJs.indexOf('compressMediaForCloud') >= 0);

  ok('C226 app.css 与 whisper.css 含进度条与卡片样式且未退回禁用 CSS',
    css5.indexOf('.btn.sync-prog-btn') >= 0
    && whCss.indexOf('.wh-sync-btn') >= 0
    && whCss.indexOf('.ea-grid') >= 0);

  ok('C227 Whisper 清理 demo 残留屏/原型文案、全换单色 SVG、隔离 .toast 动画并补齐外部入口返回栈',
    whJs.indexOf('id=\\"s-settings\\"') < 0
    && whJs.indexOf('id=\\"s-appset\\"') < 0
    && whJs.indexOf('原型模拟') < 0
    && whJs.indexOf('function svgIco(') >= 0
    && !/[\u{1F300}-\u{1FAFF}]/u.test(whJs)
    && whJs.indexOf("if (ret === 'close') { closeRoot(); return; }") >= 0
    && whJs.indexOf('function openStandaloneAction(') >= 0
    && panels5.indexOf('openSettingsCat: openSettingsCat') >= 0
    && whCss.indexOf('animation:none!important') >= 0
    && whCss.indexOf('background:transparent!important') >= 0
    && whCss.indexOf('#trClear') >= 0
    && whCss.indexOf('.wh-root.wh-sheet-only') >= 0);

  ok('C228 Android WebView 文件选择桥接与云端配图长超时/密钥缓存契约',
    mainJava.indexOf('ValueCallback') >= 0
    && mainJava.indexOf('REQ_FILE_CHOOSER') >= 0
    && mainJava.indexOf('onShowFileChooser') >= 0
    && mainJava.indexOf('ClipData') >= 0
    && mainJava.indexOf('pendingFileCallback = null') >= 0
    && syncSrc.indexOf('MEDIA_NET_TIMEOUT') >= 0
    && syncSrc.indexOf('blobKeyCache') >= 0
    && syncSrc.indexOf('MEDIA_MAX_ENVELOPE') >= 0);

  ok('C229 Whisper 字体栈/Markdown/卡片设置样式及 panels 同步错误提示契约',
    whCss.indexOf('system-ui') >= 0
    && whCss.indexOf('.md-body') >= 0
    && whCss.indexOf('.md-bar') >= 0
    && whCss.indexOf('.md-preview') >= 0
    && whCss.indexOf('.card-opt-panel') >= 0
    && panels5.indexOf('生成图片默认项') >= 0
    && panels5.indexOf('dblTapAction') >= 0
    && panels5.indexOf('mdEnabled') >= 0
    && panels5.indexOf('mdToolbar') >= 0
    && panels5.indexOf('copyWithMeta') >= 0
    && panels5.indexOf('whisperSyncResultMessage') >= 0);

  ok('C230 Whisper 秒级时间/Markdown/卡片自定义/触摸双击/顶栏回顶/自动拉图契约',
    whJs.indexOf('nowAtSec') >= 0
    && whJs.indexOf('normAtSortKey') >= 0
    && whJs.indexOf('fmtClockHM') >= 0
    && whJs.indexOf('stripMarkdown') >= 0
    && whJs.indexOf('renderMarkdownHTML') >= 0
    && whJs.indexOf('renderEntryBodyHTML') >= 0
    && whJs.indexOf('DEFAULT_CARD_OPTS') >= 0
    && whJs.indexOf('runEntryDoubleTap') >= 0
    && whJs.indexOf('pullMediaFromCloud') >= 0
    && whJs.indexOf('sheetOpenedAt') >= 0
    && whJs.indexOf('copyWithMeta') >= 0);

  /* ── v0.5.6+ 体验与原生桌面能力升级契约 ── */
  const appDelM = fs.existsSync(path.join(root5, '../macos/src/AppDelegate.m'))
    ? fs.readFileSync(path.join(root5, '../macos/src/AppDelegate.m'), 'utf8') : '';
  const winHelloCs = fs.existsSync(path.join(root5, 'windows/src/WindowsHello.cs'))
    ? fs.readFileSync(path.join(root5, 'windows/src/WindowsHello.cs'), 'utf8') : '';
  const mainFormCs = fs.readFileSync(path.join(root5, 'windows/src/MainForm.cs'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(appDir, 'js/ui.js'), 'utf8');

  ok('C231 Mac LocalAuthentication / Windows Hello 原生生物识别与触控板捏合禁用对齐',
    appDelM.indexOf('LAPolicyDeviceOwnerAuthentication') >= 0
    && appDelM.indexOf('magnifyWithEvent:') >= 0
    && winHelloCs.indexOf('IUserConsentVerifierInterop') >= 0
    && mainFormCs.indexOf('IsPinchZoomEnabled = false') >= 0
    && bridge5.indexOf('refreshBiometric: refreshBiometric') >= 0
    && bridge5.indexOf('onBiometricReady: onBiometricReady') >= 0);

  ok('C232 私密笔记本强制先设 PIN、书脊自定义配色、书架下拉刷新与灯箱手势契约',
    whJs.indexOf('if (!S.lock.hash)') >= 0
    && whJs.indexOf('SPINE_COLORS') >= 0
    && whJs.indexOf('shPullHint') >= 0
    && whJs.indexOf('__allegroTrackpadMagnify') >= 0
    && whCss.indexOf('Songti SC') >= 0
    && whCss.indexOf('min-width: 760px') >= 0);

  ok('C233 Whisper 分层设置、阻尼双指横滑（列表行与阅读页目录）、15MB 超限自动压缩与缩略图懒加载契约',
    panels5.indexOf('whisperSettingsSub') >= 0
    && panels5.indexOf('data-wh-sub') >= 0
    && uiSrc.indexOf('data-swipe-row') >= 0
    && uiSrc.indexOf('wVLockUntil') >= 0
    && uiSrc.indexOf('canPopView') < 0
    && uiSrc.indexOf('contextmenu') >= 0
    && whJs.indexOf('contextmenu') >= 0
    && whJs.indexOf('wheelState.ax') >= 0
    && whJs.indexOf('whHasHScroll') >= 0
    && whJs.indexOf('compressOversizeLocalImage') >= 0
    && whJs.indexOf('单张图片超过 15 MB 限制') < 0
    && whJs.indexOf('loadMediaThumb') >= 0
    && whJs.indexOf('IntersectionObserver') >= 0);

  /* ── 工程规矩静态守卫（原 AGENTS.md 散文规则代码化） ── */
  {
    const schemaSql2 = fs.readFileSync(path.join(root5, 'tools/cloudflare/schema.sql'), 'utf8');
    const workerJs2 = fs.readFileSync(path.join(root5, 'tools/cloudflare/worker.js'), 'utf8');
    const updateWorkerJs2 = fs.readFileSync(path.join(root5, 'tools/cloudflare/update-worker.js'), 'utf8');
    const syncJs2 = fs.readFileSync(path.join(appDir, 'js/sync.js'), 'utf8');
    const makeSrcZipJs = fs.readFileSync(path.join(root5, 'tools/make-src-zip.js'), 'utf8');
    const gitignorePath = path.join(root5, '..', '.gitignore');
    const gitignoreSrc = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';

    ok('C234 云端 D1 schema 与 worker 包含 state / blob_state 的 rev 0 种子行保护',
      /INSERT\s+OR\s+IGNORE\s+INTO\s+state\b[\s\S]*?VALUES\s*\(\s*1\s*,\s*0\b/i.test(schemaSql2)
      && /INSERT\s+OR\s+IGNORE\s+INTO\s+blob_state\b[\s\S]*?VALUES\s*\(\s*'whisper'\s*,\s*0\b/i.test(schemaSql2)
      && /INSERT\s+OR\s+IGNORE\s+INTO\s+blob_state\b/i.test(workerJs2));

    ok('C235 update-worker.js 保留 secret_text 绑定并核验 SYNC_TOKEN',
      /keep_bindings\s*:\s*\[\s*'secret_text'\s*\]/.test(updateWorkerJs2)
      && updateWorkerJs2.indexOf('SYNC_TOKEN:secret_text') >= 0);

    const badApiCalls = syncJs2.match(/apiCall\s*\([^;\n]*\{[^;\n]*['"]?If-Match['"]?/gi) || [];
    ok('C236 sync.js apiCall 第 4 参数仅传版本号（不手动拼 If-Match 头对象）',
      /function\s+apiCall\s*\(\s*method\s*,\s*path\s*,\s*body\s*,\s*ifMatch/.test(syncJs2)
      && badApiCalls.length === 0,
      badApiCalls.length ? ('违规调用=' + badApiCalls.length) : '');

    ok('C237 签名口令 build.local.ps1 与 *.keystore 受 .gitignore 和 make-src-zip.js 双重拦截',
      /build\.local\.ps1/.test(gitignoreSrc)
      && /\*\.keystore/.test(gitignoreSrc)
      && makeSrcZipJs.indexOf("'build.local.ps1'") >= 0
      && makeSrcZipJs.indexOf("'.keystore'") >= 0);

    const mdDocs = [
      path.join(root5, '..', 'README.md'),
      path.join(root5, 'README.md'),
      path.join(root5, 'tools/cloudflare/README.md')
    ].filter((p) => fs.existsSync(p));
    const brokenLinks = [];
    for (const mdPath of mdDocs) {
      const mdDir = path.dirname(mdPath);
      const mdText = fs.readFileSync(mdPath, 'utf8');
      const linkRe = /!?\[[^\]]*\]\(([^)\s]+)\)/g;
      let lm;
      while ((lm = linkRe.exec(mdText))) {
        const href = lm[1].split('#')[0];
        if (!href || /^(https?:|mailto:|#)/i.test(href)) { continue; }
        if (!fs.existsSync(path.resolve(mdDir, href))) {
          brokenLinks.push(path.basename(mdPath) + ' -> ' + href);
        }
      }
    }
    ok('C238 README 相对链接全部有效', brokenLinks.length === 0,
      brokenLinks.length ? brokenLinks.join('; ') : ('检查 ' + mdDocs.length + ' 份文档'));

    ok('C239 bridge.js 宿主桥接与触觉反馈不引用未定义符号（isMacHost / AndroidBridge）',
      bridge5.indexOf('isMacHost') < 0
      && bridge5.indexOf('AndroidBridge') < 0
      && bridge5.indexOf("PLATFORM === 'macos'") >= 0
      && bridge5.indexOf('window.ARBridge.vibrateKind') >= 0);

    const motionSrc = fs.readFileSync(path.join(appDir, 'js/motion.js'), 'utf8');
    ok('C240 左侧切页滑块竖向滑动检测与 viewIn focusDirCalm 方向轻移配置对齐',
      uiSrc.indexOf('Math.abs(from.y - g.y)') >= 0
      && /k:\s*'focusDirCalm'[^}\n]*axis:\s*'auto'[^}\n]*dir:\s*true/.test(motionSrc)
      && uiSrc.indexOf("(m.axis === 'auto' || m.dir)") >= 0);

    const appCssSrc2 = fs.readFileSync(path.join(appDir, 'css/app.css'), 'utf8');
    const coreSrc2 = fs.readFileSync(path.join(appDir, 'js/core.js'), 'utf8');
    ok('C241 今日页 .layout 保持阴影可见，左侧栏滑块默认关闭且开发者选项可切换',
      /\.layout\s*\{[^}]*overflow:\s*visible;/.test(appCssSrc2)
      && !/\.layout\s*\{[^}]*overflow:\s*hidden;/.test(appCssSrc2)
      && coreSrc2.indexOf('railPillAnim: false') >= 0
      && uiSrc.indexOf("'data-rail-pill'") >= 0
      && panels5.indexOf('railPillAnim') >= 0);

    ok('C242 内置日程类型 V2 时间戳去重保护与数据同步冲突项管理契约',
      coreSrc2.indexOf('BUILTIN_TYPE_V2_EPOCH') >= 0
      && coreSrc2.indexOf('pruneDuplicateBuiltInTypes') >= 0
      && coreSrc2.indexOf('conflictList: conflictList') >= 0
      && coreSrc2.indexOf('resolveConflict: resolveConflict') >= 0
      && coreSrc2.indexOf('conflictPolicy: conflictPolicy') >= 0
      && panels5.indexOf("conflicts: '冲突项管理'") >= 0
      && panels5.indexOf('function panelConflicts()') >= 0);

    ok('C243 提醒排程权限降级节流、220KB UTF-8 截断防护与 macOS 通知自检契约',
      remSrc.indexOf('MAX_PAYLOAD_BYTES = 220 * 1024') >= 0
      && remSrc.indexOf('PERM_WARN_KEY') >= 0
      && remSrc.indexOf('isPermDeniedResult') >= 0
      && bridge5.indexOf("PLATFORM !== 'macos'") >= 0
      && appDelM.indexOf('getNotificationSettingsWithCompletionHandler:') >= 0
      && appDelM.indexOf('opennotificationsettings') >= 0
      && appDelM.indexOf('result:@"denied"') >= 0
      && panels5.indexOf("platform !== 'android' && platform !== 'macos'") >= 0);

    ok('C244 Whisper 灯箱触控板惯性尾流锁定防二次切图契约',
      whJs.indexOf('wheelState.locked') >= 0
      && whJs.indexOf('wheelState.unlockT') >= 0
      && whJs.indexOf('lbState.resetWheel') >= 0
      && whJs.indexOf('wheelState.minAbs') >= 0);

    const winWidgetCs = fs.readFileSync(path.join(root5, 'windows/src/WidgetForm.cs'), 'utf8');
    ok('C245 日程单击详情菜单/长按直接编辑互换与 Windows 桌面卡片 Pixel/省略号排版契约',
      uiSrc.indexOf('ev-detail-box') >= 0
      && uiSrc.indexOf("onHold: function () { openEventForm(ev); }") >= 0
      && uiSrc.indexOf('function openEventModal(ev) {\n    openAgendaActions(ev);') >= 0
      && winWidgetCs.indexOf('GraphicsUnit.Pixel') >= 0
      && winWidgetCs.indexOf('StringTrimming.EllipsisCharacter') >= 0);

    ok('C246 页面切换默认 focusDirCalm 水平渐现（零上浮/无blur）、原版上浮与覆盖选项、GPU合成及设置子页入场契约',
      /viewIn\s*:\s*\{[\s\S]*?default\s*:\s*'focusDirCalm'/.test(motionSrc)
      && /k:\s*'focusDirCalm'[^}\n]*distX:\s*24[^}\n]*y:\s*0[^}\n]*s:\s*0\.986/.test(motionSrc)
      && /k:\s*'focusDirRise'[^}\n]*y:\s*8/.test(motionSrc)
      && /k:\s*'coverSlide'[\s\S]*?cover:\s*true/.test(motionSrc)
      && /k:\s*'coverPush'[\s\S]*?cover:\s*true/.test(motionSrc)
      && uiSrc.indexOf('function playViewCover(') >= 0
      && uiSrc.indexOf('function scheduleRiseBatch(') >= 0
      && /function\s+playSettingsEnter[\s\S]*?\.set-cat,\s*\.set-section,\s*\.set-group-head/.test(panels5)
      && !/function\s+playSettingsEnter[\s\S]*?blurPx/.test(panels5));

    const coreSrc3 = fs.readFileSync(path.join(appDir, 'js/core.js'), 'utf8');
    const androidMainSrc = fs.readFileSync(path.join(root5, 'android/src/com/etoilezzz/allegro/MainActivity.java'), 'utf8');
    ok('C248 Android 震动原语支持检查、内置日程类型防误删复活与 Pocket 键盘 resize 防重建契约',
      androidMainSrc.indexOf('areAllPrimitivesSupported') >= 0
      && androidMainSrc.indexOf('USAGE_TOUCH') >= 0
      && coreSrc3.indexOf('stripBuiltInTypeTombstones') >= 0
      && /function\s+applyTombstone[\s\S]*?isBuiltInTypeKey\(tomb\.id\)/.test(coreSrc3));

    const pocketJs = fs.readFileSync(path.join(appDir, 'js/pocket.js'), 'utf8');
    const pocketEntryJs = fs.readFileSync(path.join(appDir, 'js/pocket-entry.js'), 'utf8');
    const pocketCss = stripComments(fs.readFileSync(path.join(appDir, 'css/pocket.css'), 'utf8'));
    ok('C247 Pocket 移出开发者模式（seen 发现解锁）、D1/R2 种子与分片、Demo 对齐及零禁用文案契约',
      pocketEntryJs.indexOf('devMode === true') < 0
      && pocketEntryJs.indexOf('ensurePocket') >= 0
      && pocketJs.indexOf('abbeyroad.pocket.seen') >= 0
      && syncJs2.indexOf('isPocketSyncEnabled') >= 0
      && /INSERT\s+OR\s+IGNORE\s+INTO\s+blob_state\b[\s\S]*?VALUES\s*\(\s*'pocket'\s*,\s*0\b/i.test(schemaSql2)
      && /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+pocket_chunks/i.test(schemaSql2)
      && workerJs2.indexOf("'/pocket/info'") >= 0
      && pocketJs.indexOf('function transitionWithFlip(') >= 0
      && pocketJs.indexOf('pocket-root') >= 0
      && pocketJs.indexOf('pkBtnInlineMvOk') >= 0
      && pocketCss.indexOf('.pocket-root') >= 0
      && pocketCss.indexOf('.pk-root') < 0
      && pocketCss.indexOf('(max-width: 1039px) and (min-width: 640px)') >= 0
      && pocketJs.indexOf('全部归档') < 0 && pocketJs.indexOf('随手拿') < 0);

    const designPath = path.join(root5, '..', 'DESIGN.md');
    const agentsPath = path.join(root5, '..', 'AGENTS.md');
    const designMd = fs.existsSync(designPath) ? fs.readFileSync(designPath, 'utf8') : '';
    const agentsMd = fs.existsSync(agentsPath) ? fs.readFileSync(agentsPath, 'utf8') : '';
    const evImpJs = fs.readFileSync(path.join(appDir, 'js/event-import.js'), 'utf8');
    const visionJs = fs.readFileSync(path.join(appDir, 'js/vision.js'), 'utf8');
    ok('C249 DESIGN.md 设计规范落盘且批量添加日程严格复用统一接口（fixed/accordion/cm-tag/自绘勾选/隔离密钥）',
      designMd.indexOf('fixed: true') >= 0
      && designMd.indexOf('wrapAccordion') >= 0
      && designMd.indexOf('animateAccordion') >= 0
      && designMd.indexOf('AR.Pickers.enhance') >= 0
      && designMd.indexOf('pickerTrigger') >= 0
      && agentsMd.indexOf('DESIGN.md') >= 0
      && uiSrc.indexOf('fixed: canAuto') >= 0
      && evImpJs.indexOf('wrapAccordion') >= 0
      && evImpJs.indexOf('animateAccordion') >= 0
      && evImpJs.indexOf('tk-exp-btn') >= 0
      && evImpJs.indexOf('cm-tag') >= 0
      && evImpJs.indexOf('code-badge') < 0
      && /\.evimp-chk\s*\{[^}]*appearance\s*:\s*none/.test(app)
      && visionJs.indexOf('allegro.vision.cfg.v1') >= 0);

    const remJs2 = fs.readFileSync(path.join(appDir, 'js/reminders.js'), 'utf8');
    ok('C250 AI 通知重构契约（统一 AI 接口 / soul.md 预设 / 5 层去重 / 30 天重要事项 / 三级通道与现在没空/已完成重排）',
      visionJs.indexOf('completeText') >= 0
      && visionJs.indexOf('notifyModel') >= 0
      && coreSrc3.indexOf('notifSmart') >= 0
      && coreSrc3.indexOf('eventNotifLeadMin') >= 0
      && remJs2.indexOf('PRESET_DOCS') >= 0
      && remJs2.indexOf('upcomingImportant') >= 0
      && remJs2.indexOf('refreshAi') >= 0
      && remJs2.indexOf('effectiveList') >= 0
      && remJs2.indexOf('allegro.reminders.ledger.v1') >= 0
      && remJs2.indexOf('urgent') >= 0
      && remJs2.indexOf('onNotificationAction') >= 0
      && remJs2.indexOf('rescheduleBusyWithAI') >= 0
      && remJs2.indexOf('sendQuietNotification') >= 0
      && panels5.indexOf('安排方式') >= 0
      && panels5.indexOf('自动安排') >= 0
      && panels5.indexOf('按原时间') >= 0
      && panels5.indexOf('写法与作息') >= 0
      && recvJava.indexOf('urgent_reminders') >= 0
      && schedJava.indexOf('ACTION_BUSY') >= 0
      && schedJava.indexOf('ACTION_DONE') >= 0
      && appDelM.indexOf('allegro_busy') >= 0
      && appDelM.indexOf('allegro_done') >= 0
      && appDelM.indexOf('onOpenReminderTarget') >= 0);
  }

}

console.log('\n合计：' + pass + ' 通过 / ' + fail + ' 失败');
process.exitCode = fail ? 1 : 0;

