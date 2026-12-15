/**
 * verify-import-target.js —— 导入页显式「导入目标」全场景回归测试
 *
 * 覆盖：
 *   1. 新建独立学期：不覆盖旧学期、独立 ID、自动切过去、无节次表时继承原学期自定义作息、自动起名与重名去重
 *   2. preferFormSemester：文本框只写了开学日期时，不丢弃表单里的学期名称
 *   3. 追加合并交叉冲突检测（C230）：新课 vs 目标学期已有课冲突警告不阻断；幂等重复不误报；调课不跨学期误匹配
 *   4. 覆盖原课表（replace）：软删旧课程/时段/调课并记墓碑，保留作业 tasks、事件 events 和原节次表
 *   5. 一键撤销覆盖（undoReplace）：新数据软删记墓碑，旧课程/时段/调课与学期信息完整还原
 *   6. 定向追加到非当前已有学期：写入目标学期且不破坏当前激活学期
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_JS = path.join(__dirname, '..', 'app', 'js');
const CORE = fs.readFileSync(path.join(APP_JS, 'core.js'), 'utf8');
const MDPARSE = fs.readFileSync(path.join(APP_JS, 'mdparse.js'), 'utf8');

let pass = 0, fail = 0;
const bad = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('[PASS] ' + name + (extra ? ' | ' + extra : '')); }
  else { fail++; bad.push(name + (extra ? ' -> ' + extra : '')); console.log('[FAIL] ' + name + (extra ? ' -> ' + extra : '')); }
}

function makeHost() {
  const storage = {};
  const sb = {
    console: { log() { }, warn() { }, error() { } },
    Date, JSON, Math, Number, String, Object, Array, Promise, Error, isFinite, parseInt, parseFloat, RegExp,
    setTimeout, clearTimeout, encodeURIComponent, decodeURIComponent, btoa, atob,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: (k) => { delete storage[k]; }
    }
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.createContext(sb);
  vm.runInContext(CORE, sb, { filename: 'core.js' });
  vm.runInContext(MDPARSE, sb, { filename: 'mdparse.js' });
  sb.AR.Store.load();
  return { AR: sb.AR, Store: sb.AR.Store, Md: sb.AR.MdParse };
}

/* ── 1. 准备已有第一学期（含自定义作息、课程、调课、作业、事件） ── */
const h = makeHost();
const Store = h.Store;
const Md = h.Md;
const S0 = Store.get();
const sem1 = Store.currentSemester();
sem1.name = '2026 春季学期';
sem1.startDate = '2026-02-23';
sem1.weekCount = 18;
// 自定义第 1 节时间为 08:15-09:00，方便验证新学期是否继承作息
const sem1Periods = Store.periodsOf(sem1.id);
sem1Periods[0].start = '08:15';
sem1Periods[0].end = '09:00';
Store.save(true);

const txtSem1 = [
  'Allegro 课表 v1',
  '开学日期：2026-02-23',
  '总周数：18',
  '高等数学｜周一｜1-2｜1-16｜信息楼 305｜张三｜带教材',
  '大学物理｜周三｜3-4｜全周｜物理楼 101｜李四｜-',
  '调课｜高等数学｜2026-04-06｜周四｜5-6｜信息楼 201｜清明调休'
].join('\n');

const p1 = Md.parse(txtSem1, { weekCount: 18, semester: { name: '2026 春季学期', startDate: '2026-02-23', weekCount: 18 } });
const e1 = Md.toEntities(p1, S0, { mergeMode: 'auto', targetMode: 'merge', targetSemesterId: sem1.id });
Md.applyEntities(e1, S0);

// 挂上作业与特殊事件，验证后续 replace 时保留
const mathCrs1 = S0.courses.find((c) => !c.deletedAt && c.semesterId === sem1.id && c.name === '高等数学');
const mathBlk1 = S0.blocks.find((b) => !b.deletedAt && b.courseId === mathCrs1.id);
S0.tasks.push({
  id: 'task_sem1_1', courseId: mathCrs1.id, blockId: mathBlk1.id,
  semesterId: sem1.id, date: '2026-03-02', text: '习题集第一章', done: false, updatedAt: new Date().toISOString()
});
S0.events.push({
  id: 'ev_sem1_1', title: '高数期中考试', type: 'exam', date: '2026-04-20',
  start: '09:00', end: '11:00', updatedAt: new Date().toISOString()
});
Store.save(true);

ok('T1 初始第一学期准备就绪', Store.courseCountOfSemester(sem1.id) === 2 && Store.semesterList().length === 1);

/* ── 2. 新建独立学期：不覆盖第一学期，自动切换，继承作息，表单优先 ── */
const txtSem2 = [
  'Allegro 课表 v1',
  '开学日期：2026-09-07',
  '总周数：20',
  '高等数学｜周二｜1-2｜1-16｜新楼 101｜王五｜-',
  '信号与系统｜周五｜3-4｜1-16｜电信楼 202｜陈六｜-'
].join('\n');

const p2 = Md.parse(txtSem2, {
  weekCount: 20,
  preferFormSemester: true,
  semester: { name: '大二秋（表单名）', startDate: '2026-09-07', weekCount: 20 }
});
ok('T2 preferFormSemester 生效，文本只有开学日期时不丢弃表单学期名',
  p2.semester && p2.semester.name === '大二秋（表单名）' && p2.semester.startDate === '2026-09-07');
ok('T2b textSemester 正确提取文本自带信息',
  p2.textSemester && p2.textSemester.startDate === '2026-09-07' && p2.textSemester.weekCount === 20);

const e2 = Md.toEntities(p2, S0, {
  mergeMode: 'auto',
  targetMode: 'new',
  clonePeriodsFromSemesterId: sem1.id
});
const r2 = Md.applyEntities(e2, S0);
const semsAfterNew = Store.semesterList();
const sem2 = Store.currentSemester();

ok('T3 新建后共有 2 个活学期且已自动切换到新学期',
  semsAfterNew.length === 2 && sem2.id !== sem1.id && sem2.name === '大二秋（表单名）');
ok('T4 第一学期的课程与元数据完全未受影响',
  sem1.name === '2026 春季学期' && Store.courseCountOfSemester(sem1.id) === 2);
ok('T5 跨学期同名课「高等数学」拥有独立 course.id，但沿用配色',
  (() => {
    const mathCrs2 = S0.courses.find((c) => !c.deletedAt && c.semesterId === sem2.id && c.name === '高等数学');
    return mathCrs2 && mathCrs2.id !== mathCrs1.id && mathCrs2.colorKey === mathCrs1.colorKey;
  })());
ok('T6 新学期未自带节次表时自动继承原学期的自定义作息（08:15）',
  (() => {
    const pds2 = Store.periodsOf(sem2.id);
    return pds2.length >= 12 && pds2[0].start === '08:15' && pds2[0].semesterId === sem2.id;
  })());

/* ── 2b. 新建学期未填名称时按开学日期自动起名并重名去重 ── */
const pAutoName1 = Md.parse('Allegro 课表 v1\n开学日期：2026-02-23\n线性代数｜周一｜5-6｜1-16｜教1-102', { weekCount: 16 });
const eAutoName1 = Md.toEntities(pAutoName1, S0, { mergeMode: 'auto', targetMode: 'new' });
ok('T7 未填学期名时按 2026-02-23 自动起名「2026 春季学期 (2)」避开重名',
  eAutoName1.semester && eAutoName1.semester.name === '2026 春季学期 (2)', eAutoName1.semester && eAutoName1.semester.name);

/* ── 3. 追加合并交叉冲突检测（C230）与幂等重复导入 ── */
const txtConflict = [
  'Allegro 课表 v1',
  '开学日期：2026-02-23',
  '高等数学｜周一｜1-2｜1-16｜信息楼 305｜张三｜带教材',
  '概率论｜周一｜1-2｜1-8｜教学楼 108｜赵老师｜-',
  '调课｜信号与系统｜2026-04-10｜周二｜1-2｜教202｜跨学期不该匹配'
].join('\n');
const pConf = Md.parse(txtConflict, {
  weekCount: 18,
  existingState: S0,
  targetSemesterId: sem1.id,
  checkExistingConflicts: true,
  semester: { name: sem1.name, startDate: sem1.startDate, weekCount: sem1.weekCount }
});
const c230List = pConf.conflicts.filter((c) => c.code === 'C230');
ok('T8a C230 精确检出「概率论」与已有「高等数学」冲突，且不把幂等重复的「高等数学」误报为 C230，同时不阻断导入',
  pConf.summary.errors === 0
  && c230List.length === 1
  && c230List[0].existingCourseName === '高等数学'
  && c230List[0].existingBlockId === mathBlk1.id,
  JSON.stringify(pConf.conflicts));

const txtIdempotent = 'Allegro 课表 v1\n高等数学｜周一｜1-2｜1-16｜信息楼 305｜张三｜带教材';
const pIdem = Md.parse(txtIdempotent, {
  weekCount: 18,
  existingState: S0,
  targetSemesterId: sem1.id,
  checkExistingConflicts: true
});
ok('T8b 仅幂等重导已有同课同时段时 0 冲突', pIdem.conflicts.length === 0, JSON.stringify(pIdem.conflicts));

// 验证调课记录不跨学期匹配（信号与系统只在 sem2 中，append 到 sem1 时不得挂到 sem2）
const eCrossOv = Md.toEntities(pConf, S0, { mergeMode: 'auto', targetMode: 'merge', targetSemesterId: sem1.id });
ok('T9 merge 到 sem1 时调课记录绝不跨学期绑定到 sem2 的课程',
  eCrossOv.overrides.length === 0, 'overrides=' + eCrossOv.overrides.length);

// 切回 sem2，定向 merge 到非当前学期 sem1 时不破坏当前学期指向
const txtAppendSem1 = 'Allegro 课表 v1\n编译原理｜周四｜1-2｜1-16｜实验楼 401｜刘老师｜-';
const pAppSem1 = Md.parse(txtAppendSem1, { weekCount: 18 });
const eAppSem1 = Md.toEntities(pAppSem1, S0, { mergeMode: 'auto', targetMode: 'merge', targetSemesterId: sem1.id });
Md.applyEntities(eAppSem1, S0);
ok('T10 定向追加到非当前学期 sem1 成功且当前激活学期仍留在 sem2',
  Store.courseCountOfSemester(sem1.id) === 3 && Store.currentSemester().id === sem2.id);

/* ── 4. 覆盖原课表（replace）+ 保留作业/事件/节次表 ── */
const txtReplaceSem1 = [
  'Allegro 课表 v1',
  '开学日期：2026-02-23',
  '总周数：18',
  '操作系统｜周五｜1-2｜1-16｜主楼 501｜孙老师｜-'
].join('\n');
const pRep = Md.parse(txtReplaceSem1, { weekCount: 18, semester: { name: '2026 春（新课表）', startDate: '2026-02-23', weekCount: 18 } });
const eRep = Md.toEntities(pRep, S0, { mergeMode: 'auto', targetMode: 'replace', targetSemesterId: sem1.id });
const rRep = Md.applyEntities(eRep, S0);

const liveSem1Courses = S0.courses.filter((c) => !c.deletedAt && c.semesterId === sem1.id);
const liveSem1Blocks = S0.blocks.filter((b) => !b.deletedAt && liveSem1Courses.some((c) => c.id === b.courseId));
const liveSem1Ov = S0.overrides.filter((o) => !o.deletedAt && (o.courseId === mathCrs1.id || o.blockId === mathBlk1.id));
ok('T11 replace 覆盖后 sem1 只剩新课「操作系统」，旧课程/时段/调课全部软删除',
  liveSem1Courses.length === 1 && liveSem1Courses[0].name === '操作系统'
  && liveSem1Blocks.length === 1 && liveSem1Ov.length === 0 && sem1.name === '2026 春（新课表）');
ok('T12 replace 保留该学期的作业、特殊事件和原自定义节次表（08:15）',
  S0.tasks.some((t) => t.id === 'task_sem1_1' && !t.deletedAt)
  && S0.events.some((e) => e.id === 'ev_sem1_1' && !e.deletedAt)
  && Store.periodsOf(sem1.id)[0].start === '08:15');
ok('T13 replace 后旧课程与新课程均生成 tombstone / 保留撤销令牌',
  !!(rRep && rRep.undoToken && rRep.undoToken.deleted.courses.length === 3 && rRep.undoToken.added.courses.length === 1));

/* ── 5. 一键撤销覆盖（undoReplace） ── */
const undoOk = Md.undoReplace(rRep.undoToken, S0);
const restoredCourses = S0.courses.filter((c) => !c.deletedAt && c.semesterId === sem1.id);
const restoredBlocks = S0.blocks.filter((b) => !b.deletedAt && restoredCourses.some((c) => c.id === b.courseId));
const restoredOv = S0.overrides.filter((o) => !o.deletedAt && o.courseId === mathCrs1.id);
const osCourse = S0.courses.find((c) => c.semesterId === sem1.id && c.name === '操作系统');
ok('T14 undoReplace 完整恢复覆盖前 3 门课程、时段、调课及学期名称',
  undoOk && sem1.name === '2026 春季学期'
  && restoredCourses.length === 3 && restoredBlocks.length === 3 && restoredOv.length === 1);
ok('T15 撤销后覆盖写入的新课「操作系统」被软删除并记录 tombstone（同步安全）',
  !!(osCourse && osCourse.deletedAt && S0.tombstones.some((tb) => tb.entity === 'courses' && tb.id === osCourse.id)));

console.log('\n合计：' + pass + ' 通过 / ' + fail + ' 失败');
if (bad.length) { console.error('失败明细：\n' + bad.join('\n')); }
process.exitCode = fail ? 1 : 0;
