/**
 * verify-batch-features.js —— 近期功能批次核心回归（零生产代码依赖）
 * 覆盖：课程空课时自动软删与恢复、孤立课程清理、回收站单条彻底删除、
 *       AR.History 快照回滚、云端拉取完全覆盖、Pocket 合并/偏好/导入导出、
 *       任务 DDL 徽章独立行结构、Android Widget 布局无非法 <View>。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');

function makeStorage() {
  const map = {};
  return {
    getItem(k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem(k, v) { map[k] = String(v); },
    removeItem(k) { delete map[k]; },
    clear() { Object.keys(map).forEach((k) => { delete map[k]; }); },
    key(i) { return Object.keys(map)[i] || null; },
    get length() { return Object.keys(map).length; }
  };
}

const ls = makeStorage();
const sandbox = {
  window: null,
  document: { body: { getAttribute: () => 'light' } },
  localStorage: ls,
  console,
  setTimeout,
  clearTimeout,
  navigator: { userAgent: 'node' },
  Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise,
  isFinite, isNaN, parseInt, parseFloat
};
sandbox.window = sandbox;
sandbox.AR = {};
vm.createContext(sandbox);

function loadJs(relPath) {
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  vm.runInContext(code, sandbox, { filename: relPath });
}

loadJs('app/js/core.js');
loadJs('app/js/pocket.js');

const Store = sandbox.AR.Store;
const History = sandbox.AR.History;
const Pocket = sandbox.AR.Pocket;
const PocketInt = Pocket._internal;

let pass = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  pass++;
}

(async () => {
  Store.load();
  Store.reset();
  const st = Store.get();
  const sem = Store.currentSemester();

  // 1. 课程末节删除自动软删 + 恢复级联还原
  const c1 = Store.upsertCourseMeta({ semesterId: sem.id, name: '高数A', teacher: '张老师', colorKey: 'blue' });
  ok(c1 && c1.id, 'upsertCourseMeta creates course');
  const b1 = {
    id: 'blk_test_1', courseId: c1.id, courseName: '高数A',
    weekday: 1, periodStart: 1, periodEnd: 2, weeks: [1, 2, 3],
    locationIds: [], teacherIds: [], updatedAt: new Date().toISOString()
  };
  st.blocks.push(b1);
  ok(Store.courseSlotStats(c1.id).total === 1, 'course has 1 slot');
  const rmRes = Store.removeBlock(b1.id);
  ok(rmRes.ok && rmRes.courseAutoDeleted, 'last slot delete auto-soft-deletes course');
  ok(Store.courseList().length === 0, '0-slot course removed from live list');
  ok(Store.restore('blocks', b1.id) === true && Store.courseList().length === 1, 'block restore cascades parent course');

  // 2. 空课程检测与一键清理
  Store.upsertCourseMeta({ semesterId: sem.id, name: '残留空课', colorKey: 'green' });
  ok(Store.orphanCourses(sem.id).length === 1, 'detects 1 orphan course');
  ok(Store.purgeOrphanCourses(sem.id) === 1 && Store.orphanCourses(sem.id).length === 0, 'purges orphan courses');

  // 3. 回收站单条彻底删除（保留 tombstone，不影响兄弟）
  const ev1 = Store.saveEvent({ title: '待删日程1', date: '2026-12-20', type: 'exam' });
  const ev2 = Store.saveEvent({ title: '待留日程2', date: '2026-12-21', type: 'lecture' });
  Store.removeEvent(ev1.id);
  Store.removeEvent(ev2.id);
  ok(Store.trashList().filter((x) => x.entity === 'events').length === 2, 'both events in trash');
  ok(Store.purgeTrashItem('events', ev1.id) === true, 'single trash purge succeeds');
  const remTrash = Store.trashList().filter((x) => x.entity === 'events');
  ok(remTrash.length === 1 && remTrash[0].id === ev2.id, 'sibling trash item untouched');
  ok((Store.get().tombstones || []).some((t) => t.entity === 'events' && t.id === ev1.id), 'tombstone retained');

  // 4. AR.History 快照、差异预览、回滚（同步安全 tombstone）
  await History.recordCheckpoint('基线1');
  const ev3 = Store.saveEvent({ title: '误操作新增日程', date: '2026-12-22', type: 'other' });
  const list1 = await History.list(10);
  ok(list1.length >= 1, 'history checkpoint recorded');
  const prevInfo = await History.previewSnapshot(list1[0].id);
  ok(prevInfo && prevInfo.diff && prevInfo.diff.totalChanges >= 1, 'diffSummary detects changes');
  const rbRes = await History.rollbackToSnapshot(list1[0].id);
  ok(rbRes.ok === true, 'rollbackToSnapshot succeeds');
  ok(Store.get().events.filter((x) => x.id === ev3.id && !x.deletedAt).length === 0, 'post-checkpoint event rolled back');
  ok((Store.get().tombstones || []).some((t) => t.entity === 'events' && t.id === ev3.id), 'rollback writes tombstone');

  // 5. replaceFromRemote 覆盖模式
  Store.get().settings.appearance.accent = '#112233';
  Store.save(true);
  const remoteSnap = Store.exportPayload();
  remoteSnap.settings.appearance.accent = '#445566';
  remoteSnap.events = [{ id: 'ev_remote', title: '云端日程', date: '2026-12-25', type: 'exam', updatedAt: new Date().toISOString() }];
  Store.replaceFromRemote(remoteSnap, { overwriteSettings: false });
  ok(Store.get().settings.appearance.accent === '#112233' && Store.get().events.length === 1, 'overwriteSettings:false keeps local settings');
  Store.replaceFromRemote(remoteSnap, { overwriteSettings: true });
  ok(Store.get().settings.appearance.accent === '#445566', 'overwriteSettings:true overwrites settings');

  // 6. Pocket 合并（图标/tagMeta/置顶/色标）
  const mergedPk = PocketInt.mergePocketState(
    {
      v: 1, rev: 1,
      folders: [{ id: 'f1', name: '课程', spine: '#5B8DEF', icon: 'book', updatedAt: 100 }],
      items: [{ id: 'i1', title: '笔记', folderId: 'f1', pinned: true, accent: '#E5484D', tags: ['期末'], updatedAt: 200 }],
      tagsPool: ['期末'], tagMeta: { '期末': { color: '#E5484D', updatedAt: 200 } }, deletedFolders: {}, deletedItems: {}
    },
    {
      v: 1, rev: 2,
      folders: [{ id: 'f2', name: '论文', spine: '#1FA8A0', icon: 'bookmark', updatedAt: 150 }],
      items: [], tagsPool: ['论文'], tagMeta: { '论文': { color: '#1FA8A0', updatedAt: 300 }, '期末': { color: '#7C6EE6', updatedAt: 100 } },
      deletedFolders: {}, deletedItems: {}
    }
  );
  ok(mergedPk.folders.length === 2 && mergedPk.folders[0].icon === 'book', 'pocket merge preserves folder icon');
  ok(mergedPk.items[0].pinned === true && mergedPk.items[0].accent === '#E5484D', 'pocket merge preserves pin and accent');
  ok(mergedPk.tagMeta['期末'].color === '#E5484D' && mergedPk.tagMeta['论文'].color === '#1FA8A0', 'pocket tagMeta LWW merge');

  // 7. Pocket 独立偏好设置 + 导入导出 + 移出开发者工具静态检查
  const pf = Pocket.setPrefs({
    themeMode: 'night', font: 'serif', defaultScope: 'smart:timeline',
    mdEnabled: false, mdToolbar: false, confirmExit: false, autoDownloadLimitMb: 25
  });
  ok(pf.themeMode === 'night' && pf.font === 'serif' && pf.defaultScope === 'smart:timeline', 'pocket setPrefs stores rich prefs');
  ok(pf.mdEnabled === false && pf.confirmExit === false && pf.autoDownloadLimitMb === 25, 'pocket setPrefs stores toggles & limit');
  const expPkg = Pocket.exportJson();
  ok(expPkg && expPkg.name.indexOf('pocket-backup-') === 0 && JSON.parse(expPkg.text).prefs.themeMode === 'night', 'pocket exportJson serializes prefs');
  const impRes = Pocket.importJson(JSON.stringify({
    data: { folders: [{ id: 'f_imp', name: '导入目录', updatedAt: 500 }], items: [{ id: 'i_imp', title: '导入条目', updatedAt: 600 }], tagsPool: ['导入'] }
  }));
  ok(impRes.ok === true && impRes.itemCount >= 1 && impRes.folderCount >= 1, 'pocket importJson merges backup');

  const pocketEntrySrc = fs.readFileSync(path.join(ROOT, 'app/js/pocket-entry.js'), 'utf8');
  ok(pocketEntrySrc.indexOf('isDevEnabled') < 0, 'pocket-entry.js has no devMode gate');
  const panelsSrc = fs.readFileSync(path.join(ROOT, 'app/js/panels.js'), 'utf8');
  ok(panelsSrc.indexOf("abbeyroad.pocket.seen") >= 0 && panelsSrc.indexOf("function panelPocketAppearance()") >= 0, 'panels.js registers standalone pocket settings with seen gate');
  ok(panelsSrc.indexOf("Pocket（仅开发者模式下可见、可用）") < 0, 'pocket removed from panelDev');

  // 8. 任务卡片 DDL 徽章独立行 + Android 小组件布局无非法 <View>
  const uiSrc = fs.readFileSync(path.join(ROOT, 'app/js/ui.js'), 'utf8');
  ok(uiSrc.indexOf('tk-t2inline-tags') >= 0, 'tkTaskLine renders dedicated .tk-t2inline-tags row for DDL/done badges');
  const widgetDir = path.join(ROOT, 'android/res/layout');
  const widgetFiles = fs.readdirSync(widgetDir).filter((f) => f.startsWith('widget_') && f.endsWith('.xml'));
  let badViews = 0;
  for (const wf of widgetFiles) {
    const xml = fs.readFileSync(path.join(widgetDir, wf), 'utf8');
    if (/<View[\s>/]/.test(xml)) { badViews++; }
  }
  ok(widgetFiles.length === 12 && badViews === 0, 'all 12 widget layouts free of illegal <View>');

  // 9. 共享 Mode A AR.MdEditor、Pocket ⋯ 菜单与全幅 FLIP 契约
  loadJs('app/js/mdeditor.js');
  const MdEd = sandbox.AR.MdEditor;
  ok(MdEd && typeof MdEd.attach === 'function' && typeof MdEd.toggleTodoAtLine === 'function', 'AR.MdEditor exported');
  const td1 = MdEd.toggleTodoAtLine('# T\n- [ ] task A\n- [x] task B', 1);
  ok(td1 === '# T\n- [x] task A\n- [x] task B', 'toggleTodoAtLine checks line');
  ok(MdEd.toggleTodoAtLine(td1, 1) === '# T\n- [ ] task A\n- [x] task B', 'toggleTodoAtLine unchecks line');

  // 模拟 Smart Enter / Tab / 选区包裹 / Undo
  const listeners = {};
  const fakeTa = {
    value: '- item 1',
    selectionStart: 8,
    selectionEnd: 8,
    hidden: false,
    style: {},
    scrollHeight: 160,
    focus() {},
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    addEventListener(ev, fn) { listeners[ev] = fn; },
    removeEventListener(ev) { delete listeners[ev]; }
  };
  let lastChange = '';
  MdEd.attach({ ta: fakeTa, showBar: false, minHeight: 120, onChange(v) { lastChange = v; } });
  listeners.keydown({ key: 'Enter', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, preventDefault() {} });
  ok(fakeTa.value === '- item 1\n- ' && lastChange === fakeTa.value, 'smart Enter continues unordered list');
  listeners.keydown({ key: 'Enter', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, preventDefault() {} });
  ok(fakeTa.value === '- item 1\n', 'smart Enter on empty list item exits list');
  fakeTa.value = 'hello'; fakeTa.selectionStart = 0; fakeTa.selectionEnd = 5;
  listeners.keydown({ key: '*', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, preventDefault() {} });
  ok(fakeTa.value === '*hello*', 'selection auto-wrap works with *');
  fakeTa.value = 'line1'; fakeTa.selectionStart = 0; fakeTa.selectionEnd = 0;
  listeners.keydown({ key: 'Tab', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, preventDefault() {} });
  ok(fakeTa.value === '  line1', 'Tab indents line by 2 spaces');
  listeners.keydown({ key: 'Tab', shiftKey: true, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, preventDefault() {} });
  ok(fakeTa.value === 'line1', 'Shift+Tab outdents line by 2 spaces');

  const pocketSrc = fs.readFileSync(path.join(ROOT, 'app/js/pocket.js'), 'utf8');
  const pocketCssSrc = fs.readFileSync(path.join(ROOT, 'app/css/pocket.css'), 'utf8');
  ok(pocketSrc.indexOf('pkBtnMoreMenu') >= 0 && pocketSrc.indexOf('pkBtnToggleDensity') < 0, 'Pocket replaced density button with three-dots menu');
  ok(pocketSrc.indexOf('function toggleFullWidthWithFlip()') >= 0 && pocketCssSrc.indexOf('.pocket-root.is-full .pk-paper { max-width: 880px; }') >= 0, 'Pocket full-width FLIP and 880px width configured');
  const whSrc = fs.readFileSync(path.join(ROOT, 'app/js/whisper.js'), 'utf8');
  ok(whSrc.indexOf('AR.MdEditor.attach') >= 0 && whSrc.indexOf('data-md-todo-line') >= 0, 'Whisper integrated AR.MdEditor and interactive todos');
  const pkHtmlCheck = PocketInt.renderMdHtml('- [ ] 待办\n[官网](https://example.com)');
  ok(pkHtmlCheck.indexOf('data-md-todo-line="0"') >= 0 && pkHtmlCheck.indexOf('class="md-link"') >= 0, 'Pocket markdown renders todo line index and safe link');

  console.log('批次功能回归：' + pass + ' 通过 / 0 失败');
})().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
