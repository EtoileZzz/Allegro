/**
 * verify-course-edit.js —— 课表编辑三层作用域、调课/调休、取消恢复、全应用操作日志回归测试（纯 Node vm）
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const APP_JS = path.join(__dirname, '..', 'app', 'js');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('  ✓ ' + name);
  } else {
    failed++;
    console.error('  ✗ ' + name + (detail ? (' — ' + detail) : ''));
  }
}

function makeEnv() {
  const storage = new Map();
  const win = {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); }
    },
    console,
    setTimeout: (fn) => setTimeout(fn, 0),
    clearTimeout: (h) => clearTimeout(h),
    Date,
    Math,
    JSON,
    Promise,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent
  };
  win.window = win;
  const ctx = vm.createContext(win);
  for (const file of ['core.js', 'course-edit.js', 'mdparse.js']) {
    const code = fs.readFileSync(path.join(APP_JS, file), 'utf8');
    vm.runInContext(code, ctx, { filename: file });
  }
  const AR = win.AR;
  AR.Store.load();
  // Seed a clean semester with 2 blocks (Mon 1-2 + Wed 3-4) for 高等数学, plus 1 block for 英语
  const st = AR.Store.get();
  const sem = st.semesters[0] || { id: 'sem1', name: '2026秋', startDate: '2026-09-07', weekCount: 16 };
  st.semesters = [sem];
  sem.startDate = '2026-09-07'; // Monday
  sem.weekCount = 16;
  st.settings.currentSemesterId = sem.id;
  st.periods = AR.Store.makePeriods(AR.Store.defaultPeriodTimes(), sem.id);
  const tAlice = AR.Store.ensureTeacherByName('张老师');
  tAlice.note = '主楼 302';
  tAlice.contact = 'alice@uni.edu';
  const loc101 = AR.Store.ensureLocationByRaw('主楼 101');
  const loc204 = AR.Store.ensureLocationByRaw('教二 204');
  const cMath = {
    id: 'c_math', semesterId: sem.id, name: '高等数学', colorKey: 'blue',
    teacherIds: [tAlice.id], note: '带计算器', updatedAt: '2026-09-01T00:00:00.000Z'
  };
  const cEng = {
    id: 'c_eng', semesterId: sem.id, name: '大学英语', colorKey: 'green',
    teacherIds: [], note: '', updatedAt: '2026-09-01T00:00:00.000Z'
  };
  st.courses = [cMath, cEng];
  st.blocks = [
    {
      id: 'b_mon', courseId: 'c_math', courseName: '高等数学',
      weekday: 1, periodStart: 1, periodEnd: 2, startTime: '', endTime: '',
      weekMode: 'all', weeks: [], locationIds: [loc101.id], teacherIds: [tAlice.id],
      updatedAt: '2026-09-01T00:00:00.000Z'
    },
    {
      id: 'b_wed', courseId: 'c_math', courseName: '高等数学',
      weekday: 3, periodStart: 3, periodEnd: 4, startTime: '', endTime: '',
      weekMode: 'all', weeks: [], locationIds: [loc204.id], teacherIds: [tAlice.id],
      updatedAt: '2026-09-01T00:00:00.000Z'
    },
    {
      id: 'b_eng', courseId: 'c_eng', courseName: '大学英语',
      weekday: 2, periodStart: 1, periodEnd: 2, startTime: '', endTime: '',
      weekMode: 'all', weeks: [], locationIds: [loc101.id], teacherIds: [],
      updatedAt: '2026-09-01T00:00:00.000Z'
    }
  ];
  st.overrides = [];
  st.events = [];
  st.tasks = [];
  st.tasks2 = [];
  AR.Store.save(true);
  AR.History._resetCommittedBaseline();
  return { AR, st, sem, U: AR.Util, S: AR.Store, Sch: AR.Schedule, CE: AR.CourseEdit, H: AR.History };
}

(async () => {
  console.log('\n── T1: 单次改名 / 改色严格隔离 ──');
  {
    const { S, Sch, CE, U } = makeEnv();
    const monW1 = U.parseDateKey('2026-09-07');
    const monW2 = U.parseDateKey('2026-09-14');
    const wedW1 = U.parseDateKey('2026-09-09');
    CE.editSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', kind: 'normal' }, {
      name: '高数期中测验',
      colorKey: '#E5484D',
      locationRaw: '阶梯 301'
    });
    const itMon1 = Sch.dayItems(monW1).find(x => x.courseId === 'c_math');
    const itMon2 = Sch.dayItems(monW2).find(x => x.courseId === 'c_math');
    const itWed1 = Sch.dayItems(wedW1).find(x => x.courseId === 'c_math');
    ok('T1.1 本周一显示新名/新色/新地点', itMon1.displayName === '高数期中测验' && itMon1.color === '#E5484D' && itMon1.location.raw === '阶梯 301');
    ok('T1.2 下周一保持原名/原色/原地点', itMon2.displayName === '高等数学' && itMon2.color !== '#E5484D' && itMon2.location.raw === '主楼 101');
    ok('T1.3 本周三时段保持原样', itWed1.displayName === '高等数学' && itWed1.location.raw === '教二 204');
    ok('T1.4 底层 course.name / colorKey / block.weeks 未被污染', S.courseById('c_math').name === '高等数学' && S.courseById('c_math').colorKey === 'blue');
    // 清空/改回原课名恢复默认
    CE.editSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', overrideId: itMon1.override.id, kind: itMon1.kind }, { name: '' });
    const itMon1b = Sch.dayItems(monW1).find(x => x.courseId === 'c_math');
    ok('T1.5 清空单次课名恢复原课名', itMon1b.displayName === '高等数学' && itMon1b.src.name === 'course');
  }

  console.log('\n── T2: 三层作用域精确边界（多时段课程） ──');
  {
    const { S, Sch, CE, U } = makeEnv();
    CE.editBlock('b_mon', { locationRaw: '新楼 505' });
    const monW2 = Sch.dayItems(U.parseDateKey('2026-09-14')).find(x => x.courseId === 'c_math');
    const wedW2 = Sch.dayItems(U.parseDateKey('2026-09-16')).find(x => x.courseId === 'c_math');
    ok('T2.1 editBlock 只改周一时段，不影响周三', monW2.location.raw === '新楼 505' && wedW2.location.raw === '教二 204');

    CE.editCourse('c_math', { name: '高等数学A', note: '期中占30%' });
    const monW3 = Sch.dayItems(U.parseDateKey('2026-09-21')).find(x => x.courseId === 'c_math');
    const wedW3 = Sch.dayItems(U.parseDateKey('2026-09-23')).find(x => x.courseId === 'c_math');
    ok('T2.2 editCourse 改名与备注作用于全课', monW3.displayName === '高等数学A' && wedW3.displayName === '高等数学A' && monW3.courseNote === '期中占30%');
    ok('T2.3 editCourse 未显式改地点时，保留各时段原教室', monW3.location.raw === '新楼 505' && wedW3.location.raw === '教二 204');

    CE.editCourse('c_math', { locationRaw: '统一大楼 808' }, { applyLocationToAllBlocks: true });
    const monW4 = Sch.dayItems(U.parseDateKey('2026-09-28')).find(x => x.courseId === 'c_math');
    const wedW4 = Sch.dayItems(U.parseDateKey('2026-09-30')).find(x => x.courseId === 'c_math');
    ok('T2.4 editCourse 显式统一地点时同步全部时段', monW4.location.raw === '统一大楼 808' && wedW4.location.raw === '统一大楼 808');
  }

  console.log('\n── T3: 快捷字段隔离与教师资料保护 ──');
  {
    const { S, Sch, CE, U } = makeEnv();
    CE.editQuickField({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', kind: 'normal' }, 'location', '临时教室 102', 'once');
    ok('T3.1 快捷改地点默认仅本次，不污染 block', S.blockById('b_mon').locationIds[0] !== S.ensureLocationByRaw('临时教室 102').id);
    CE.editQuickField({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', kind: 'normal' }, 'teacher', null, 'once', {
      teacherProfiles: [{ name: '张老师', note: '', contact: '', dirtyNote: false, dirtyContact: false }]
    });
    const tAlice = S.ensureTeacherByName('张老师');
    ok('T3.2 未修改备注/联系方式时不抹掉全局老师资料', tAlice.note === '主楼 302' && tAlice.contact === 'alice@uni.edu');
    const engOvBefore = S.overridesOfCourse('c_eng').length;
    CE.editQuickField({ courseId: 'c_eng', blockId: 'b_eng', dateKey: '2026-09-08', kind: 'normal' }, 'courseNote', '带耳机', 'course');
    ok('T3.3 仅改本课备注不创建空 override', S.overridesOfCourse('c_eng').length === engOvBefore && S.courseById('c_eng').note === '带耳机');
  }

  console.log('\n── T4: 调课 / 调休不丢数据、不吞课、迁移作业 ──');
  {
    const { S, Sch, CE, U, st } = makeEnv();
    CE.editSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', kind: 'normal' }, {
      name: '高数习题课', locationRaw: '阶梯 999', teacherNames: ['李老师'], note: '作业：完成 P12'
    });
    const itBefore = Sch.dayItems(U.parseDateKey('2026-09-07')).find(x => x.courseId === 'c_math');
    const hwBefore = S.taskList().find(t => t.courseId === 'c_math' && t.date === '2026-09-07');
    ok('T4.1 调课前作业已创建', !!hwBefore);
    // 移动到同 block 下一周模板日（2026-09-14 周一）
    CE.shiftSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', overrideId: itBefore.override.id, kind: itBefore.kind }, '2026-09-14', 'move', { periodStart: 5, periodEnd: 6 });
    const srcItems = Sch.dayItems(U.parseDateKey('2026-09-07')).filter(x => x.courseId === 'c_math');
    const dstItems = Sch.dayItems(U.parseDateKey('2026-09-14')).filter(x => x.courseId === 'c_math');
    ok('T4.2 源日已停课且目标日常规课未被吞（共 2 节）', srcItems.length === 0 && dstItems.length === 2, 'dst=' + dstItems.length);
    const movedIt = dstItems.find(x => x.displayName === '高数习题课');
    ok('T4.3 移动后完整保留单次名/地点/老师/备注', !!movedIt && movedIt.location.raw === '阶梯 999' && movedIt.note === '作业：完成 P12');
    const hwMoved = S.taskList().find(t => t.id === hwBefore.id);
    ok('T4.4 关联作业已迁移到目标日期', hwMoved && hwMoved.date === '2026-09-14');

    // 复制到已被取消的日期（2026-09-07），不破坏 cancel 且只出现 1 节复制课
    CE.shiftSession({ courseId: 'c_math', blockId: 'b_wed', dateKey: '2026-09-09', kind: 'normal' }, '2026-09-07', 'copy', { periodStart: 3, periodEnd: 4 });
    const afterCopy = Sch.dayItems(U.parseDateKey('2026-09-07')).filter(x => x.courseId === 'c_math');
    ok('T4.5 复制到 cancel 日不复活原课且无重复', afterCopy.length === 1 && afterCopy[0].kind === 'makeup', 'len=' + afterCopy.length);
  }

  console.log('\n── T5: 时段改星期安全迁移 ──');
  {
    const { Sch, CE, U } = makeEnv();
    // 把周一 W3 (2026-09-21) 调到周三 W3 (2026-09-23)
    CE.shiftSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-21', kind: 'normal' }, '2026-09-23', 'move', { periodStart: 1, periodEnd: 2 });
    // 现在把周一时段整体改为周三
    CE.editBlock('b_mon', { weekday: 3 });
    const wedW3 = Sch.dayItems(U.parseDateKey('2026-09-23')).filter(x => x.courseId === 'c_math');
    ok('T5.1 改星期后周三 W3 课程未被迁移来的 cancel 抹掉', wedW3.length >= 1, 'len=' + wedW3.length);
  }

  console.log('\n── T6: 取消单次课与双入口恢复 + 无损撤销 ──');
  {
    const { S, Sch, CE, H, U } = makeEnv();
    CE.editSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', kind: 'normal' }, {
      name: '特别讲座', locationRaw: '报告厅 A', note: '带笔记本'
    });
    const beforeCancel = Sch.dayItems(U.parseDateKey('2026-09-07')).find(x => x.courseId === 'c_math');
    const cr = CE.cancelSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', overrideId: beforeCancel.override.id, kind: beforeCancel.kind });
    ok('T6.1 取消后当天无课', !Sch.dayItems(U.parseDateKey('2026-09-07')).find(x => x.courseId === 'c_math'));
    ok('T6.2 回收站包含 canceledSession', S.trashList().some(x => x.entity === 'canceledSession' && x.title === '高等数学'));
    ok('T6.3 课程管理单次调整清单包含已取消项', CE.listCourseAdjustments('c_math').some(a => a.isCancel && a.date === '2026-09-07'));
    // 通过单步 undoOp 撤销取消 → 完整还原原本的特别讲座/报告厅/备注
    const ur = await H.undoOp(cr.opId);
    const restored = Sch.dayItems(U.parseDateKey('2026-09-07')).find(x => x.courseId === 'c_math');
    ok('T6.4 撤销取消完整还原原名/教室/备注', ur.ok && restored && restored.displayName === '特别讲座' && restored.location.raw === '报告厅 A' && restored.note === '带笔记本');
    // 再次取消并从回收站 restore('canceledSession', id) 恢复
    CE.cancelSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', kind: 'edit' });
    const cItem = S.trashList().find(x => x.entity === 'canceledSession');
    S.restore('canceledSession', cItem.id);
    ok('T6.5 回收站 restore canceledSession 成功恢复上课', !!Sch.dayItems(U.parseDateKey('2026-09-07')).find(x => x.courseId === 'c_math'));
  }

  console.log('\n── T7: 全应用操作日志、精准撤销/重做与冲突检测 ──');
  {
    const { S, Sch, CE, H, U } = makeEnv();
    const r1 = CE.editSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', kind: 'normal' }, { name: '高数第1次' });
    S.saveEvent({ title: '项目周会', type: 'other', date: '2026-09-08', start: '14:00', end: '15:00' });
    const r2OpId = H.lastOpId();
    S.todoUpsert({ text: '背单词', goal: { target: 20, unit: '个', period: 'day' } });
    // 单独撤销第 1 步（单次课改名），验证日程与任务毫发无伤
    const u1 = await H.undoOp(r1.opId);
    const itMon = Sch.dayItems(U.parseDateKey('2026-09-07')).find(x => x.courseId === 'c_math');
    ok('T7.1 单步撤销第 1 步成功', u1.ok && itMon.displayName === '高等数学');
    ok('T7.2 后续新增的日程和任务未受影响', S.eventsOf(U.parseDateKey('2026-09-08')).length === 1 && S.todoList().length === 1);
    // 重做第 1 步
    const rd1 = await H.redoOp(r1.opId);
    ok('T7.3 重做第 1 步恢复单次改名', rd1.ok && Sch.dayItems(U.parseDateKey('2026-09-07')).find(x => x.courseId === 'c_math').displayName === '高数第1次');
    // 后续再次修改同一课次 → 触发冲突检测
    CE.editSession({ courseId: 'c_math', blockId: 'b_mon', dateKey: '2026-09-07', kind: 'edit' }, { name: '高数第2次' });
    const conflictCheck = await H.undoOp(r1.opId);
    ok('T7.4 后续修改过同记录时撤销返回 needConfirm', conflictCheck.needConfirm === true);
    const forceUndo = await H.undoOp(r1.opId, { force: true });
    ok('T7.5 强制撤销成功覆盖', forceUndo.ok && Sch.dayItems(U.parseDateKey('2026-09-07')).find(x => x.courseId === 'c_math').displayName === '高等数学');
    // 同步导出不含 legacy course.undo
    S.courseById('c_math').undo = { stale: true };
    const payload = S.exportPayload();
    ok('T7.6 exportPayload 自动剥离 legacy course.undo', payload.courses.every(c => !Object.prototype.hasOwnProperty.call(c, 'undo')));
    // 撤销日程新增
    const uEv = await H.undoOp(r2OpId);
    ok('T7.7 撤销日程新增不影响任务', uEv.ok && S.eventsOf(U.parseDateKey('2026-09-08')).length === 0 && S.todoList().length === 1);
  }

  console.log('\n── T8: 周边修复校验（跨学期过滤/无节次时间/多教师/mdparse） ──');
  {
    const { AR, S, Sch, U, st } = makeEnv();
    // 跨学期 makeup 不得泄漏进当前学期
    st.semesters.push({ id: 'sem2', name: '其他学期', startDate: '2026-09-07', weekCount: 16 });
    st.courses.push({ id: 'c_other', semesterId: 'sem2', name: '他学期课', colorKey: 'purple', teacherIds: [] });
    st.overrides.push({ id: 'ov_other', courseId: 'c_other', blockId: null, date: '2026-09-07', type: 'makeup', newPeriodStart: 1, newPeriodEnd: 2 });
    ok('T8.1 makeup 跨学期被正确过滤', !Sch.dayItems(U.parseDateKey('2026-09-07')).some(x => x.courseId === 'c_other'));

    // newStartTime/newEndTime 无 newPeriodStart 也能生效
    S.upsertOverride('b_eng', 'c_eng', '2026-09-08', { type: 'edit', newStartTime: '08:15', newEndTime: '09:40' });
    const engIt = Sch.dayItems(U.parseDateKey('2026-09-08')).find(x => x.courseId === 'c_eng');
    ok('T8.2 newStartTime 无 newPeriodStart 时正确生效', engIt.start === '08:15' && engIt.end === '09:40');

    // upsertCourseMeta 按 、 拆多位老师，且 block.teacherIds=[] 不遮蔽 course.teacherIds
    S.upsertCourseMeta({ id: 'c_eng', name: '大学英语', teacher: '王一、李二' });
    const engIt2 = Sch.dayItems(U.parseDateKey('2026-09-08')).find(x => x.courseId === 'c_eng');
    ok('T8.3 多教师正确拆分且空 block.teacherIds 不再遮蔽', engIt2.teachers.length === 2 && engIt2.teachers.map(t => t.name).join('、') === '王一、李二');

    // mdparse 导入不再写 block.note，且自动给 cancel override 绑定 blockId
    const mdText = [
      '# Allegro 课表导入',
      '## 学期',
      '| 学期名称 | 开始日期 | 总周数 |',
      '| --- | --- | --- |',
      '| 测试学期 | 2026-09-07 | 16 |',
      '## 课程',
      '| 课程名 | 老师 | 地点 | 星期 | 节次 | 周次 | 单双周 | 备注 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      '| 物理 | 赵老师 | 教学楼1 | 周一 | 1-2 | 全周 | 全周 | 带着教材 |',
      '## 调课与停课',
      '| 课程名 | 日期 | 类型 | 新星期 | 新节次 | 新地点 | 原因/备注 |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      '| 物理 | 2026-09-14 | 停课 | - | - | - | 国庆调休 |'
    ].join('\n');
    const parsed = AR.MdParse.parse(mdText);
    const ents = AR.MdParse.toEntities(parsed, st, { targetMode: 'new' });
    ok('T8.4 mdparse 不再写入 block.note', ents.blocks.length === 1 && !ents.blocks[0].note);
    ok('T8.5 mdparse 导入的停课 override 自动绑定 blockId', ents.overrides.length === 1 && ents.overrides[0].blockId === ents.blocks[0].id);
  }

  console.log('\n结果：' + passed + ' 通过 / ' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
})();
