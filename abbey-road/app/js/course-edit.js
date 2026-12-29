/**
 * Allegro — 课表编辑统一领域服务（严格 ES5，无 DOM 依赖）
 *
 * 所有课表写操作（仅本次 / 按时段每周 / 整门课 / 快捷字段 / 调课 / 全天调休 / 取消 / 恢复 / 单次加课）
 * 统一收口于此，确保：
 *   1. 三层作用域严格隔离（override / block / course），绝不互相串改；
 *   2. 全部包裹在 AR.Store.batch(meta, fn) 内原子保存，使用 AR.Store.stampAfter() 单调时间戳；
 *   3. 自动生成清晰的操作日志元信息，支持全应用「操作记录」精准单步撤销/重做。
 */
(function () {
  'use strict';

  var AR = window.AR = window.AR || {};

  function S() { return AR.Store; }
  function U() { return AR.Util; }

  function isOneOffKind(kind) {
    return kind === 'makeup' || kind === 'add';
  }

  function normKey(d) {
    if (!d) { return ''; }
    if (typeof d === 'string') { return d.slice(0, 10); }
    return U().dateKey(d);
  }

  function parseKey(k) {
    return U().parseDateKey(normKey(k));
  }

  function shortDate(dateKey) {
    var d = parseKey(dateKey);
    return d ? ((d.getMonth() + 1) + '/' + d.getDate()) : String(dateKey || '');
  }

  function isTemplateDay(block, dateKey, sem) {
    if (!block || !dateKey) { return false; }
    var d = parseKey(dateKey);
    if (!d) { return false; }
    var s = sem || S().currentSemester();
    var wk = AR.Schedule.weekNumber(d, s);
    var wd = U().weekdayOf(d);
    if (block.weekday !== wd) { return false; }
    var weeks = AR.Schedule.expandWeeks(block, (s && s.weekCount) || 20);
    return weeks.indexOf(wk) >= 0;
  }

  function resolveTeacherIdsFromNames(namesOrText) {
    var list = Array.isArray(namesOrText) ? namesOrText : S().splitTeacherNames(namesOrText);
    var out = [], seen = {};
    for (var i = 0; i < list.length; i++) {
      var n = String(list[i] == null ? '' : list[i]).trim();
      if (!n || seen[n]) { continue; }
      seen[n] = true;
      var t = S().ensureTeacherByName(n);
      if (t) { out.push(t.id); }
    }
    return out;
  }

  function resolveLocationIdsFromRaw(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) { return []; }
    var loc = S().ensureLocationByRaw(s);
    return loc ? [loc.id] : [];
  }

  function hasProp(obj, k) {
    return !!(obj && Object.prototype.hasOwnProperty.call(obj, k));
  }

  function cloneArrayOrNull(arr) {
    return Array.isArray(arr) ? arr.slice() : null;
  }

  /** 把一个 override 上的单次业务字段完整拷贝出来（用于调课 / 复制，绝不丢数据） */
  function extractOverrideFields(ov, fallback) {
    var fb = fallback || {};
    var out = {
      newName: (ov && typeof ov.newName === 'string' && ov.newName.trim()) ? ov.newName.trim() : null,
      newColorKey: (ov && ov.newColorKey) ? ov.newColorKey : null,
      newPeriodStart: (ov && ov.newPeriodStart) || fb.periodStart || null,
      newPeriodEnd: (ov && ov.newPeriodEnd) || (ov && ov.newPeriodStart) || fb.periodEnd || fb.periodStart || null,
      newStartTime: (ov && ov.newStartTime) || fb.startTime || '',
      newEndTime: (ov && ov.newEndTime) || fb.endTime || '',
      newLocationIds: (ov && Array.isArray(ov.newLocationIds) && ov.newLocationIds.length)
        ? ov.newLocationIds.slice()
        : (fb.locationIds && fb.locationIds.length ? fb.locationIds.slice() : null),
      newLocationCleared: ov ? !!ov.newLocationCleared : !!fb.locationCleared,
      newTeacherIds: (ov && Array.isArray(ov.newTeacherIds))
        ? ov.newTeacherIds.slice()
        : (Array.isArray(fb.teacherIds) && fb.teacherIds.length ? fb.teacherIds.slice() : null),
      newTeacherCleared: ov ? !!ov.newTeacherCleared : !!fb.teacherCleared,
      newNote: (ov && typeof ov.newNote === 'string' && ov.newNote !== '') ? ov.newNote : null,
      newNoteCleared: ov ? !!ov.newNoteCleared : false,
      hwSkip: (ov && Array.isArray(ov.hwSkip)) ? ov.hwSkip.slice() : null
    };
    if (out.newLocationCleared) { out.newLocationIds = null; }
    if (out.newTeacherCleared) { out.newTeacherIds = null; }
    return out;
  }

  /** 创建一个 override 单次字段快照（用于停课备份与无损恢复） */
  function snapshotOverride(ov) {
    if (!ov) { return null; }
    return {
      type: ov.type || 'edit',
      newWeekday: ov.newWeekday != null ? ov.newWeekday : null,
      newDate: ov.newDate ? normKey(ov.newDate) : null,
      origDate: ov.origDate ? normKey(ov.origDate) : null,
      newPeriodStart: ov.newPeriodStart || null,
      newPeriodEnd: ov.newPeriodEnd || null,
      newStartTime: ov.newStartTime || '',
      newEndTime: ov.newEndTime || '',
      newLocationIds: cloneArrayOrNull(ov.newLocationIds),
      newLocationCleared: !!ov.newLocationCleared,
      newTeacherIds: cloneArrayOrNull(ov.newTeacherIds),
      newTeacherCleared: !!ov.newTeacherCleared,
      newNote: (typeof ov.newNote === 'string' ? ov.newNote : null),
      newNoteCleared: !!ov.newNoteCleared,
      newName: (typeof ov.newName === 'string' && ov.newName.trim() ? ov.newName.trim() : null),
      newColorKey: ov.newColorKey || null,
      hwSkip: cloneArrayOrNull(ov.hwSkip),
      reason: ov.reason || ''
    };
  }

  /** 创建一个全新的独立 override 对象（用于 makeup/add 共存，绝不覆写目标日已有记录） */
  function pushNewOverride(fields) {
    var st = S().get();
    if (!Array.isArray(st.overrides)) { st.overrides = []; }
    var nowIso = S().stampAfter('');
    var ov = {
      id: U().uid(),
      courseId: fields.courseId || '',
      blockId: hasProp(fields, 'blockId') ? fields.blockId : null,
      date: normKey(fields.date),
      type: fields.type || 'makeup',
      newWeekday: fields.newWeekday != null ? fields.newWeekday : null,
      newDate: fields.newDate ? normKey(fields.newDate) : null,
      origDate: fields.origDate ? normKey(fields.origDate) : null,
      newPeriodStart: fields.newPeriodStart || null,
      newPeriodEnd: fields.newPeriodEnd || null,
      newStartTime: fields.newStartTime || '',
      newEndTime: fields.newEndTime || '',
      newLocationIds: cloneArrayOrNull(fields.newLocationIds),
      newLocationCleared: !!fields.newLocationCleared,
      newTeacherIds: cloneArrayOrNull(fields.newTeacherIds),
      newTeacherCleared: !!fields.newTeacherCleared,
      newNote: (typeof fields.newNote === 'string' ? fields.newNote : null),
      newNoteCleared: !!fields.newNoteCleared,
      newName: (typeof fields.newName === 'string' && fields.newName.trim() ? fields.newName.trim() : null),
      newColorKey: fields.newColorKey || null,
      hwSkip: cloneArrayOrNull(fields.hwSkip),
      reason: fields.reason || '',
      updatedAt: nowIso
    };
    st.overrides.push(ov);
    S().save(true);
    return ov;
  }

  /** 迁移挂在 (blockId, fromDateKey) 上未脱钩的作业到新日期（可选同时改绑 newBlockId） */
  function migrateTasksByDate(blockId, courseId, fromDateKey, toDateKey, newBlockId) {
    if (!fromDateKey || !toDateKey) { return 0; }
    var rebind = !!(newBlockId && newBlockId !== blockId);
    if (fromDateKey === toDateKey && !rebind) { return 0; }
    var st = S().get();
    var tasks = st.tasks || [];
    var moved = 0;
    for (var i = 0; i < tasks.length; i++) {
      var t = tasks[i];
      if (!t || t.deletedAt || t.detached || t.date !== fromDateKey) { continue; }
      var match = (blockId && t.blockId === blockId) || (!blockId && !t.blockId && courseId && t.courseId === courseId);
      if (match) {
        t.date = toDateKey;
        if (rebind) { t.blockId = newBlockId; }
        t.updatedAt = S().stampAfter(t.updatedAt);
        moved++;
      }
    }
    return moved;
  }

  /** 查找某个非 makeup/add 的存活 override（精确按 blockId+date） */
  function findLiveRegularOverride(blockId, dateKey) {
    var st = S().get();
    var ovs = st.overrides || [];
    for (var i = 0; i < ovs.length; i++) {
      var o = ovs[i];
      if (!o || o.deletedAt) { continue; }
      if (o.type === 'makeup' || o.type === 'add') { continue; }
      if (o.blockId === blockId && o.date === dateKey) { return o; }
    }
    return null;
  }

  function clearCancelAt(blockId, dateKey) {
    if (!blockId || !dateKey) { return; }
    var st = S().get();
    var ovs = st.overrides || [];
    for (var i = 0; i < ovs.length; i++) {
      var o = ovs[i];
      if (!o || o.deletedAt || o.type !== 'cancel') { continue; }
      if (o.blockId === blockId && o.date === dateKey) {
        S().softDelete('overrides', o);
      }
    }
  }

  function describeSessionChanges(course, patch, origDateKey, targetDateKey) {
    var parts = [];
    if (hasProp(patch, 'name')) {
      var nm = String(patch.name || '').trim();
      if (nm && nm !== (course && course.name)) { parts.push('改名「' + nm + '」'); }
      else if (!nm || nm === (course && course.name)) { /* 恢复默认或未改 */ }
    }
    if (hasProp(patch, 'colorKey') && patch.colorKey && course && patch.colorKey !== course.colorKey) {
      parts.push('单次换色');
    }
    if (targetDateKey && origDateKey && targetDateKey !== origDateKey) {
      parts.push('改期 ' + shortDate(origDateKey) + '→' + shortDate(targetDateKey));
    }
    if (hasProp(patch, 'periodStart')) { parts.push('第' + patch.periodStart + '-' + (patch.periodEnd || patch.periodStart) + '节'); }
    if (hasProp(patch, 'locationRaw')) { parts.push(patch.locationRaw ? ('地点 ' + patch.locationRaw) : '清空地点'); }
    if (hasProp(patch, 'teacherNames')) { parts.push('修改老师'); }
    if (hasProp(patch, 'note')) { parts.push(patch.note ? '更新本次备注' : '清空本次备注'); }
    return parts.join(' · ') || '单次调整';
  }

  /**
   * 1) 仅本次课编辑：严格只写 overrides，绝不碰 courses / blocks
   */
  function editSession(ref, patch) {
    ref = ref || {};
    patch = patch || {};
    var course = ref.courseId ? S().courseById(ref.courseId) : null;
    if (!course) { return { ok: false, message: '找不到这门课' }; }
    var realBlock = (ref.blockId && String(ref.blockId).indexOf('ov_') !== 0) ? S().blockById(ref.blockId) : null;
    var origDateKey = normKey(ref.dateKey);
    var targetDateKey = patch.dateKey ? normKey(patch.dateKey) : origDateKey;
    var targetDateObj = targetDateKey ? parseKey(targetDateKey) : null;
    if (targetDateKey && !targetDateObj) { return { ok: false, message: '请选择有效日期' }; }
    var oneOff = isOneOffKind(ref.kind);
    var existingOv = ref.overrideId ? S().overrideById(ref.overrideId) : null;
    var sem = S().currentSemester();
    var targetWd = targetDateObj ? U().weekdayOf(targetDateObj) : null;

    var meta = {
      category: 'schedule',
      scopeTag: '课表·单次',
      title: (course.name || '课程') + ' · ' + shortDate(targetDateKey || origDateKey) + ' 单次调整',
      summary: describeSessionChanges(course, patch, origDateKey, targetDateKey),
      courseId: course.id,
      target: {
        kind: 'session',
        courseId: course.id,
        blockId: realBlock ? realBlock.id : (ref.blockId || ''),
        overrideId: existingOv ? existingOv.id : '',
        date: targetDateKey || origDateKey
      }
    };

    var outOv = null;
    var noteForSync = null;
    var syncBlockId = '';

    S().batch(meta, function () {
      var ovPatch = {};
      if (hasProp(patch, 'name')) {
        var nm = String(patch.name == null ? '' : patch.name).trim();
        ovPatch.newName = (nm && nm !== course.name) ? nm : null;
      }
      if (hasProp(patch, 'colorKey')) {
        ovPatch.newColorKey = (patch.colorKey && patch.colorKey !== course.colorKey) ? patch.colorKey : null;
      }
      if (hasProp(patch, 'periodStart') && patch.periodStart) {
        ovPatch.newPeriodStart = Number(patch.periodStart);
        ovPatch.newPeriodEnd = Number(patch.periodEnd || patch.periodStart);
      }
      if (hasProp(patch, 'startTime')) { ovPatch.newStartTime = String(patch.startTime || '').trim(); }
      if (hasProp(patch, 'endTime')) { ovPatch.newEndTime = String(patch.endTime || '').trim(); }
      if (hasProp(patch, 'locationRaw')) {
        var locIds = resolveLocationIdsFromRaw(patch.locationRaw);
        ovPatch.newLocationIds = locIds.length ? locIds : null;
        ovPatch.newLocationCleared = !locIds.length;
      } else if (hasProp(patch, 'locationIds')) {
        var lIds = Array.isArray(patch.locationIds) ? patch.locationIds.filter(Boolean) : [];
        ovPatch.newLocationIds = lIds.length ? lIds : null;
        ovPatch.newLocationCleared = !lIds.length;
      }
      if (hasProp(patch, 'teacherNames')) {
        var tIds = resolveTeacherIdsFromNames(patch.teacherNames);
        ovPatch.newTeacherIds = tIds.length ? tIds : null;
        ovPatch.newTeacherCleared = !tIds.length;
      } else if (hasProp(patch, 'teacherIds')) {
        var tIds2 = Array.isArray(patch.teacherIds) ? patch.teacherIds.filter(Boolean) : [];
        ovPatch.newTeacherIds = tIds2.length ? tIds2 : null;
        ovPatch.newTeacherCleared = !tIds2.length;
      }
      if (hasProp(patch, 'note')) {
        var nt = String(patch.note == null ? '' : patch.note).trim();
        ovPatch.newNote = nt || null;
        ovPatch.newNoteCleared = !nt;
        noteForSync = nt;
      }

      var applyIntoOv = function (ovObj, srcPatch) {
        for (var k in srcPatch) {
          if (hasProp(srcPatch, k)) { ovObj[k] = srcPatch[k]; }
        }
        ovObj.updatedAt = S().stampAfter(ovObj.updatedAt);
      };

      var moved = !!(targetDateKey && origDateKey && targetDateKey !== origDateKey);

      if ((oneOff || ref.kind === 'moved-in') && existingOv) {
        // 精确按 overrideId 原地更新（不撞车）
        applyIntoOv(existingOv, ovPatch);
        if (moved) {
          var prevTaskBid = existingOv.blockId || ('ov_' + existingOv.id);
          if (oneOff) {
            existingOv.date = targetDateKey;
            existingOv.newWeekday = targetWd;
          } else {
            // moved-in 改到新日期：优先按持久化 origDate 判断是否回到真正原模板日；若目标日为模板日或已有常规覆盖，改成独立 makeup 避免吞课/撞车
            var tplHit = realBlock && isTemplateDay(realBlock, targetDateKey, sem);
            var origTplKey = existingOv.origDate
              ? normKey(existingOv.origDate)
              : ((realBlock && parseKey(origDateKey))
                ? normKey(U().addDays(U().mondayOf(parseKey(origDateKey)), realBlock.weekday - 1))
                : normKey(existingOv.date));
            var clashMoved = realBlock ? findLiveRegularOverride(realBlock.id, targetDateKey) : null;
            var hasOtherClash = !!(clashMoved && clashMoved.id !== existingOv.id && !(targetDateKey === origTplKey && clashMoved.type === 'cancel'));
            if ((tplHit && targetDateKey !== origTplKey) || hasOtherClash) {
              if (realBlock && origTplKey && normKey(existingOv.date) === origTplKey) {
                var origCancelCheck1 = findLiveRegularOverride(realBlock.id, origTplKey);
                if (!origCancelCheck1 || origCancelCheck1.type !== 'cancel') {
                  S().upsertOverride(realBlock.id, course.id, origTplKey, {
                    type: 'cancel', newDate: null, newNote: null, newNoteCleared: true, reason: '调课'
                  });
                }
              }
              var carried = extractOverrideFields(existingOv, realBlock);
              S().softDelete('overrides', existingOv);
              carried.courseId = course.id;
              carried.blockId = realBlock ? realBlock.id : null;
              carried.date = targetDateKey;
              carried.newWeekday = targetWd;
              carried.type = 'makeup';
              carried.reason = '调课';
              outOv = pushNewOverride(carried);
              var newMakeupTaskBid = 'ov_' + outOv.id;
              migrateTasksByDate(prevTaskBid, course.id, origDateKey, targetDateKey, newMakeupTaskBid);
              syncBlockId = newMakeupTaskBid;
              existingOv = null;
            } else {
              if (realBlock && targetDateKey !== origTplKey && origTplKey && normKey(existingOv.date) === origTplKey) {
                var origCancelCheck2 = findLiveRegularOverride(realBlock.id, origTplKey);
                if (!origCancelCheck2 || origCancelCheck2.type !== 'cancel') {
                  S().upsertOverride(realBlock.id, course.id, origTplKey, {
                    type: 'cancel', newDate: null, newNote: null, newNoteCleared: true, reason: '调课'
                  });
                }
              }
              existingOv.date = targetDateKey;
              existingOv.newWeekday = targetWd;
              if (targetDateKey === origTplKey) {
                clearCancelAt(existingOv.blockId, origTplKey);
                existingOv.type = 'edit';
                existingOv.newDate = null;
                existingOv.origDate = null;
              } else {
                existingOv.newDate = targetDateKey;
                if (!existingOv.origDate) { existingOv.origDate = origTplKey; }
              }
            }
          }
          if (existingOv) {
            migrateTasksByDate(prevTaskBid, course.id, origDateKey, targetDateKey);
            outOv = existingOv;
            syncBlockId = existingOv.blockId || ('ov_' + existingOv.id);
          }
        } else {
          outOv = existingOv;
          syncBlockId = existingOv.blockId || ('ov_' + existingOv.id);
        }
      } else if (realBlock && !moved) {
        // 同日修改常规模板课
        ovPatch.type = existingOv ? existingOv.type : 'edit';
        ovPatch.newWeekday = targetWd;
        outOv = S().upsertOverride(realBlock.id, course.id, origDateKey, ovPatch);
        syncBlockId = realBlock.id;
      } else if (realBlock && moved) {
        // 把常规模板课移到另一天：保留全部单次字段 + 迁移作业 + 防止吞掉目标日模板课
        var inherited = extractOverrideFields(existingOv, realBlock);
        for (var pk in ovPatch) { if (hasProp(ovPatch, pk)) { inherited[pk] = ovPatch[pk]; } }
        // 源日期写 cancel（清 newNote 避免 rebuildTasks 误扫描旧作业）
        S().upsertOverride(realBlock.id, course.id, origDateKey, {
          type: 'cancel', newDate: null, newNote: null, newNoteCleared: true, reason: '调课'
        });
        var targetIsTpl = isTemplateDay(realBlock, targetDateKey, sem);
        var clashAtTarget = findLiveRegularOverride(realBlock.id, targetDateKey);
        if (targetIsTpl || clashAtTarget) {
          inherited.courseId = course.id;
          inherited.blockId = realBlock.id;
          inherited.date = targetDateKey;
          inherited.newDate = null;
          inherited.newWeekday = targetWd;
          inherited.type = 'makeup';
          inherited.reason = '调课';
          outOv = pushNewOverride(inherited);
          var mkBid = 'ov_' + outOv.id;
          syncBlockId = mkBid;
          migrateTasksByDate(realBlock.id, course.id, origDateKey, targetDateKey, mkBid);
        } else {
          inherited.type = 'move';
          inherited.origDate = origDateKey;
          inherited.newDate = targetDateKey;
          inherited.newWeekday = targetWd;
          inherited.reason = '调课';
          outOv = S().upsertOverride(realBlock.id, course.id, targetDateKey, inherited);
          syncBlockId = realBlock.id;
          migrateTasksByDate(realBlock.id, course.id, origDateKey, targetDateKey);
        }
      }

      if (outOv && noteForSync !== null) {
        S().syncTasksFor(syncBlockId || (outOv.blockId || ('ov_' + outOv.id)), course.id, targetDateKey, noteForSync, true);
      }
      if (outOv) {
        meta.target.overrideId = outOv.id;
      }
      S().save(true);
    });

    return { ok: true, override: outOv, opId: AR.History ? AR.History.lastOpId() : '' };
  }

  /**
   * 2) 按时段每周编辑：只更新指定的单个 block，安全迁移 override / 作业
   */
  function editBlock(blockId, patch, opts) {
    opts = opts || {};
    patch = patch || {};
    var blk = S().blockById(blockId);
    if (!blk) { return { ok: false, message: '找不到这个每周时段' }; }
    var course = S().courseById(blk.courseId);
    var prevWd = blk.weekday;
    var nextWd = hasProp(patch, 'weekday') ? Number(patch.weekday) : prevWd;
    var blkPatch = {};

    if (hasProp(patch, 'weekday')) { blkPatch.weekday = nextWd; }
    if (hasProp(patch, 'periodStart')) { blkPatch.periodStart = Number(patch.periodStart); }
    if (hasProp(patch, 'periodEnd')) { blkPatch.periodEnd = Number(patch.periodEnd || patch.periodStart); }
    if (opts.clearCustomTime && !hasProp(patch, 'startTime')) { blkPatch.startTime = ''; }
    else if (hasProp(patch, 'startTime')) { blkPatch.startTime = String(patch.startTime || '').trim(); }
    if (opts.clearCustomTime && !hasProp(patch, 'endTime')) { blkPatch.endTime = ''; }
    else if (hasProp(patch, 'endTime')) { blkPatch.endTime = String(patch.endTime || '').trim(); }
    if (hasProp(patch, 'weekMode')) { blkPatch.weekMode = patch.weekMode; }
    if (hasProp(patch, 'weeks')) { blkPatch.weeks = Array.isArray(patch.weeks) ? patch.weeks.slice() : []; }

    var wdChanged = (prevWd !== nextWd);
    var meta = {
      category: 'schedule',
      scopeTag: '课表·时段',
      title: ((course && course.name) || blk.courseName || '课程') + ' · 更新每周时段',
      summary: (U().WEEKDAY_NAMES[nextWd] || '') + ' 第' + (blkPatch.periodStart || blk.periodStart) + '-' + (blkPatch.periodEnd || blk.periodEnd) + '节',
      courseId: blk.courseId || '',
      target: { kind: 'block', courseId: blk.courseId || '', blockId: blk.id }
    };

    S().batch(meta, function () {
      if (hasProp(patch, 'locationRaw')) {
        blkPatch.locationIds = resolveLocationIdsFromRaw(patch.locationRaw);
        blkPatch.locationCleared = !blkPatch.locationIds.length;
      } else if (hasProp(patch, 'locationIds')) {
        blkPatch.locationIds = Array.isArray(patch.locationIds) ? patch.locationIds.filter(Boolean) : [];
        blkPatch.locationCleared = !blkPatch.locationIds.length;
      }
      if (hasProp(patch, 'teacherNames')) {
        blkPatch.teacherIds = resolveTeacherIdsFromNames(patch.teacherNames);
        blkPatch.teacherCleared = !blkPatch.teacherIds.length;
      } else if (hasProp(patch, 'teacherIds')) {
        blkPatch.teacherIds = Array.isArray(patch.teacherIds) ? patch.teacherIds.filter(Boolean) : [];
        blkPatch.teacherCleared = !blkPatch.teacherIds.length;
      }

      S().updateBlock(blk.id, blkPatch);

      // 若在某天编辑时段模板，按需清除当天被覆盖字段，让修改立即可见（包含 move 调入课）
      var clearDate = opts.clearDayOverrideFieldsForDate ? normKey(opts.clearDayOverrideFieldsForDate) : '';
      if (clearDate) {
        var dayOv = findLiveRegularOverride(blk.id, clearDate);
        if (dayOv && (dayOv.type === 'edit' || dayOv.type === 'room' || dayOv.type === 'time' || dayOv.type === 'move')) {
          if (hasProp(blkPatch, 'periodStart')) { dayOv.newPeriodStart = null; dayOv.newPeriodEnd = null; }
          if (hasProp(blkPatch, 'startTime')) { dayOv.newStartTime = ''; }
          if (hasProp(blkPatch, 'endTime')) { dayOv.newEndTime = ''; }
          if (hasProp(blkPatch, 'locationIds')) { dayOv.newLocationIds = null; dayOv.newLocationCleared = false; }
          if (hasProp(blkPatch, 'teacherIds')) { dayOv.newTeacherIds = null; dayOv.newTeacherCleared = false; }
          dayOv.updatedAt = S().stampAfter(dayOv.updatedAt);
        }
      }

      // 安全迁移因星期改变受到影响的常规 override 与作业（绝不覆写目标日已存在的 move/edit）
      if (wdChanged) {
        var delta = nextWd - prevWd;
        var st = S().get();
        var ovs = (st.overrides || []).slice();
        for (var i = 0; i < ovs.length; i++) {
          var ov = ovs[i];
          if (!ov || ov.deletedAt || ov.blockId !== blk.id) { continue; }
          if (ov.type === 'makeup' || ov.type === 'add') { continue; }
          var od = parseKey(ov.date);
          if (!od || U().weekdayOf(od) !== prevWd) { continue; }
          var shifted = new Date(od.getFullYear(), od.getMonth(), od.getDate() + delta);
          var newDk = normKey(shifted);
          var targetClash = findLiveRegularOverride(blk.id, newDk);
          if (ov.type === 'cancel') {
            if (targetClash && targetClash.id !== ov.id && targetClash.type !== 'cancel') {
              // 目标日已有单次调入/改动课（例如周一 W3 已调到周三 W3），绝不能用 cancel 把它抹掉！
              S().softDelete('overrides', ov);
              continue;
            }
            ov.date = newDk;
            ov.newWeekday = nextWd;
            ov.updatedAt = S().stampAfter(ov.updatedAt);
          } else if (ov.type === 'move') {
            var oldDateKey = normKey(ov.date);
            var oldNewDateKey = ov.newDate ? normKey(ov.newDate) : '';
            if (oldNewDateKey === oldDateKey) {
              if (!targetClash || targetClash.id === ov.id) {
                ov.date = newDk;
                ov.newDate = newDk;
                ov.newWeekday = nextWd;
                ov.updatedAt = S().stampAfter(ov.updatedAt);
              }
            }
          } else {
            if (!targetClash || targetClash.id === ov.id) {
              ov.date = newDk;
              ov.newWeekday = nextWd;
              ov.updatedAt = S().stampAfter(ov.updatedAt);
            }
          }
        }
        // 迁移非脱钩作业日期
        var tasks = st.tasks || [];
        for (var ti = 0; ti < tasks.length; ti++) {
          var t = tasks[ti];
          if (!t || t.deletedAt || t.detached || t.blockId !== blk.id || !t.date) { continue; }
          var td = parseKey(t.date);
          if (!td || U().weekdayOf(td) !== prevWd) { continue; }
          var shiftedT = new Date(td.getFullYear(), td.getMonth(), td.getDate() + delta);
          t.date = normKey(shiftedT);
          t.updatedAt = S().stampAfter(t.updatedAt);
        }
      }

      S().save(true);
    });

    return { ok: true, block: S().blockById(blockId), opId: AR.History ? AR.History.lastOpId() : '' };
  }

  /**
   * 3) 整门课编辑：更新课程元数据，仅在显式要求时把老师/地点同步到全部时段
   */
  function editCourse(courseId, patch, opts) {
    opts = opts || {};
    patch = patch || {};
    var c = S().courseById(courseId);
    if (!c) { return { ok: false, message: '找不到这门课' }; }
    var targetCourse = c;
    var merged = false;
    var parts = [];
    if (hasProp(patch, 'name') && String(patch.name || '').trim() && String(patch.name).trim() !== c.name) {
      parts.push('改名「' + String(patch.name).trim() + '」');
    }
    if (hasProp(patch, 'colorKey') && patch.colorKey !== c.colorKey) { parts.push('换色'); }
    if (hasProp(patch, 'track')) { parts.push('更新分类'); }
    if (hasProp(patch, 'note')) { parts.push('更新本课备注'); }
    if (opts.applyTeachersToAllBlocks) { parts.push('统一全课老师'); }
    if (opts.applyLocationToAllBlocks) { parts.push('统一全课地点'); }

    var meta = {
      category: 'schedule',
      scopeTag: '课表·整门',
      title: (String(patch.name || '').trim() || c.name || '课程') + ' · 整门课更新',
      summary: parts.join(' · ') || '更新课程信息',
      courseId: courseId,
      target: { kind: 'course', courseId: courseId }
    };

    var resErr = null;
    S().batch(meta, function () {
      if (hasProp(patch, 'name')) {
        var newName = String(patch.name || '').trim();
        if (!newName) { resErr = '课程名不能为空'; return; }
        if (newName !== c.name) {
          var rn = S().renameCourse(courseId, newName);
          if (!rn || !rn.ok) { resErr = (rn && rn.message) || '改名失败'; return; }
          targetCourse = rn.course || c;
          merged = !!rn.merged;
          meta.courseId = targetCourse.id;
          meta.target.courseId = targetCourse.id;
        }
      }
      if (hasProp(patch, 'colorKey') && patch.colorKey) {
        targetCourse.colorKey = patch.colorKey;
        var allC = S().courseList();
        for (var ci = 0; ci < allC.length; ci++) {
          if (allC[ci] && allC[ci].name === targetCourse.name && allC[ci].colorKey !== patch.colorKey) {
            allC[ci].colorKey = patch.colorKey;
            allC[ci].updatedAt = S().stampAfter(allC[ci].updatedAt);
          }
        }
      }
      if (hasProp(patch, 'track')) {
        if (patch.track) { targetCourse.track = patch.track; } else { delete targetCourse.track; }
      }
      if (hasProp(patch, 'note')) {
        var nt = String(patch.note == null ? '' : patch.note);
        // 合并到已有课程且传入空备注时，保护目标课原备注
        if (!(merged && !nt && targetCourse.note)) {
          targetCourse.note = nt;
        }
      }
      if (hasProp(patch, 'teacherNames') || hasProp(patch, 'teacherIds')) {
        var resolvedT = hasProp(patch, 'teacherIds')
          ? (Array.isArray(patch.teacherIds) ? patch.teacherIds.filter(Boolean) : [])
          : resolveTeacherIdsFromNames(patch.teacherNames);
        if (!(merged && !resolvedT.length && targetCourse.teacherIds && targetCourse.teacherIds.length)) {
          targetCourse.teacherIds = resolvedT;
        }
        if (opts.applyTeachersToAllBlocks) {
          var blksT = S().blocksOfCourse(targetCourse.id);
          for (var bt = 0; bt < blksT.length; bt++) {
            S().updateBlock(blksT[bt].id, {
              teacherIds: resolvedT.slice(),
              teacherCleared: !resolvedT.length
            });
          }
        }
      }
      if (opts.applyLocationToAllBlocks && (hasProp(patch, 'locationRaw') || hasProp(patch, 'locationIds'))) {
        var resolvedL = hasProp(patch, 'locationIds')
          ? (Array.isArray(patch.locationIds) ? patch.locationIds.filter(Boolean) : [])
          : resolveLocationIdsFromRaw(patch.locationRaw);
        var blksL = S().blocksOfCourse(targetCourse.id);
        for (var bl = 0; bl < blksL.length; bl++) {
          S().updateBlock(blksL[bl].id, {
            locationIds: resolvedL.slice(),
            locationCleared: !resolvedL.length
          });
        }
      }
      if (Object.prototype.hasOwnProperty.call(targetCourse, 'undo')) { delete targetCourse.undo; }
      targetCourse.updatedAt = S().stampAfter(targetCourse.updatedAt);
      S().save(true);
    });

    if (resErr) { return { ok: false, message: resErr }; }
    return { ok: true, course: targetCourse, merged: merged, opId: AR.History ? AR.History.lastOpId() : '' };
  }

  /**
   * 4) 今日 / 下一节课快捷字段修改（始终需要显式 scope：'once' | 'block' | 'course'）
   */
  function editQuickField(ref, field, value, scope, extra) {
    ref = ref || {};
    extra = extra || {};
    var effScope = scope || 'once';
    var realBlock = (ref.blockId && String(ref.blockId).indexOf('ov_') !== 0) ? S().blockById(ref.blockId) : null;
    if (isOneOffKind(ref.kind) || !realBlock) {
      if (field !== 'courseNote') { effScope = 'once'; }
    }

    if (field === 'courseNote' || effScope === 'course') {
      return editCourse(ref.courseId, { note: String(value == null ? '' : value) });
    }

    // 仅在教师卡被显式改动时更新全局 teacher.note / teacher.contact（绝不用空值抹掉旧资料）
    if (field === 'teacher' && Array.isArray(extra.teacherProfiles)) {
      var qCourse = ref.courseId ? S().courseById(ref.courseId) : null;
      S().batch({
        category: 'schedule',
        scopeTag: effScope === 'block' ? '课表·时段' : '课表·单次',
        title: ((qCourse && qCourse.name) || '课程') + ' · 修改老师',
        summary: (effScope === 'block' ? '每周时段' : ('仅 ' + shortDate(ref.dateKey))),
        courseId: ref.courseId || '',
        target: { kind: effScope === 'block' ? 'block' : 'session', courseId: ref.courseId || '', blockId: ref.blockId || '', date: ref.dateKey || '' }
      }, function () {
        var ids = [];
        for (var i = 0; i < extra.teacherProfiles.length; i++) {
          var p = extra.teacherProfiles[i];
          var nm = String(p && p.name || '').trim();
          if (!nm) { continue; }
          var tr = S().ensureTeacherByName(nm);
          if (!tr) { continue; }
          var changed = false;
          if (p.dirtyNote) { tr.note = String(p.note || '').trim(); changed = true; }
          if (p.dirtyContact) { tr.contact = String(p.contact || '').trim(); changed = true; }
          if (changed) { tr.updatedAt = S().stampAfter(tr.updatedAt); }
          if (ids.indexOf(tr.id) < 0) { ids.push(tr.id); }
        }
        if (effScope === 'block' && realBlock) {
          editBlock(realBlock.id, { teacherIds: ids }, { clearDayOverrideFieldsForDate: ref.dateKey });
        } else {
          editSession(ref, { teacherIds: ids });
        }
        S().save(true);
      });
      return { ok: true, opId: AR.History ? AR.History.lastOpId() : '' };
    }

    if (effScope === 'block' && realBlock) {
      var bp = {};
      if (field === 'location') { bp.locationRaw = String(value == null ? '' : value); }
      else if (field === 'teacher') { bp.teacherNames = value; }
      return editBlock(realBlock.id, bp, { clearDayOverrideFieldsForDate: ref.dateKey });
    }

    var sp = {};
    if (field === 'location') { sp.locationRaw = String(value == null ? '' : value); }
    else if (field === 'teacher') { sp.teacherNames = value; }
    else if (field === 'note') { sp.note = String(value == null ? '' : value); }
    return editSession(ref, sp);
  }

  /**
   * 5) 单次调课 / 复制（mode: 'move' | 'copy'）
   *    - copy：永远创建独立 makeup，绝不覆写目标日 cancel/edit
   *    - move：完整保留单次名称/颜色/教室/老师/备注，迁移作业，避免吞课
   */
  function shiftSession(ref, targetDateKey, mode, targetSpec) {
    ref = ref || {};
    targetSpec = targetSpec || {};
    var srcKey = normKey(ref.dateKey);
    var dstKey = normKey(targetDateKey);
    var srcDateObj = srcKey ? parseKey(srcKey) : null;
    var dstDateObj = dstKey ? parseKey(dstKey) : null;
    if (!srcDateObj || !dstDateObj) { return { ok: false, message: '请选择有效日期' }; }
    var course = ref.courseId ? S().courseById(ref.courseId) : null;
    if (!course) { return { ok: false, message: '找不到这门课' }; }
    var realBlock = (ref.blockId && String(ref.blockId).indexOf('ov_') !== 0) ? S().blockById(ref.blockId) : null;
    var existingOv = ref.overrideId ? S().overrideById(ref.overrideId) : null;
    var oneOff = isOneOffKind(ref.kind);
    var sem = S().currentSemester();
    var dstWd = U().weekdayOf(dstDateObj);
    var ps = Number(targetSpec.periodStart || (existingOv && existingOv.newPeriodStart) || (realBlock && realBlock.periodStart) || 1);
    var pe = Number(targetSpec.periodEnd || (existingOv && existingOv.newPeriodEnd) || (realBlock && realBlock.periodEnd) || ps);
    var stTime = hasProp(targetSpec, 'startTime') ? String(targetSpec.startTime || '') : ((existingOv && existingOv.newStartTime) || (realBlock && realBlock.startTime) || '');
    var enTime = hasProp(targetSpec, 'endTime') ? String(targetSpec.endTime || '') : ((existingOv && existingOv.newEndTime) || (realBlock && realBlock.endTime) || '');

    var label = mode === 'copy' ? '复制课程' : '单次调课';
    var meta = {
      category: 'schedule',
      scopeTag: '课表·调课',
      title: (course.name || '课程') + ' · ' + label + ' ' + shortDate(srcKey) + '→' + shortDate(dstKey),
      summary: '第' + ps + '-' + pe + '节',
      courseId: course.id,
      target: { kind: 'session', courseId: course.id, blockId: realBlock ? realBlock.id : '', date: dstKey }
    };

    var outOv = null;
    S().batch(meta, function () {
      var carried = extractOverrideFields(existingOv, realBlock);
      carried.newPeriodStart = ps;
      carried.newPeriodEnd = pe;
      carried.newStartTime = stTime;
      carried.newEndTime = enTime;

      if (mode === 'copy') {
        carried.courseId = course.id;
        carried.blockId = realBlock ? realBlock.id : null;
        carried.date = dstKey;
        carried.newDate = null;
        carried.newWeekday = dstWd;
        carried.type = 'makeup';
        carried.reason = '复制';
        outOv = pushNewOverride(carried);
        if (carried.newNote) {
          S().syncTasksFor('ov_' + outOv.id, course.id, dstKey, carried.newNote, true);
        }
      } else if (oneOff && existingOv) {
        existingOv.date = dstKey;
        existingOv.newWeekday = dstWd;
        existingOv.newPeriodStart = ps;
        existingOv.newPeriodEnd = pe;
        existingOv.newStartTime = stTime;
        existingOv.newEndTime = enTime;
        existingOv.updatedAt = S().stampAfter(existingOv.updatedAt);
        migrateTasksByDate(existingOv.blockId || ('ov_' + existingOv.id), course.id, srcKey, dstKey);
        outOv = existingOv;
      } else if (dstKey === srcKey) {
        if (ref.kind === 'moved-in' && existingOv) {
          existingOv.newPeriodStart = ps;
          existingOv.newPeriodEnd = pe;
          existingOv.newStartTime = stTime;
          existingOv.newEndTime = enTime;
          existingOv.updatedAt = S().stampAfter(existingOv.updatedAt);
          outOv = existingOv;
        } else if (realBlock) {
          carried.type = (existingOv && existingOv.type === 'edit') ? 'edit' : 'time';
          carried.newWeekday = dstWd;
          carried.reason = '调时间';
          outOv = S().upsertOverride(realBlock.id, course.id, srcKey, carried);
        }
      } else {
        // 跨日移动
        if (ref.kind === 'moved-in' && existingOv) {
          var prevShiftBid = existingOv.blockId || ('ov_' + existingOv.id);
          var origTpl = existingOv.origDate
            ? normKey(existingOv.origDate)
            : ((realBlock && parseKey(srcKey))
              ? normKey(U().addDays(U().mondayOf(parseKey(srcKey)), realBlock.weekday - 1))
              : normKey(existingOv.date));
          var shiftClash = realBlock ? findLiveRegularOverride(realBlock.id, dstKey) : null;
          var hasShiftClash = !!(shiftClash && shiftClash.id !== existingOv.id && !(dstKey === origTpl && shiftClash.type === 'cancel'));
          if ((realBlock && isTemplateDay(realBlock, dstKey, sem) && dstKey !== origTpl) || hasShiftClash) {
            if (realBlock && origTpl && normKey(existingOv.date) === origTpl) {
              var origShiftCancel1 = findLiveRegularOverride(realBlock.id, origTpl);
              if (!origShiftCancel1 || origShiftCancel1.type !== 'cancel') {
                S().upsertOverride(realBlock.id, course.id, origTpl, {
                  type: 'cancel', newDate: null, newNote: null, newNoteCleared: true, reason: '调课'
                });
              }
            }
            S().softDelete('overrides', existingOv);
            carried.courseId = course.id;
            carried.blockId = realBlock ? realBlock.id : null;
            carried.date = dstKey;
            carried.newDate = null;
            carried.newWeekday = dstWd;
            carried.type = 'makeup';
            carried.reason = '调课';
            outOv = pushNewOverride(carried);
            migrateTasksByDate(prevShiftBid, course.id, srcKey, dstKey, 'ov_' + outOv.id);
          } else {
            if (realBlock && dstKey !== origTpl && origTpl && normKey(existingOv.date) === origTpl) {
              var origShiftCancel2 = findLiveRegularOverride(realBlock.id, origTpl);
              if (!origShiftCancel2 || origShiftCancel2.type !== 'cancel') {
                S().upsertOverride(realBlock.id, course.id, origTpl, {
                  type: 'cancel', newDate: null, newNote: null, newNoteCleared: true, reason: '调课'
                });
              }
            }
            existingOv.date = dstKey;
            existingOv.newWeekday = dstWd;
            existingOv.newPeriodStart = ps;
            existingOv.newPeriodEnd = pe;
            existingOv.newStartTime = stTime;
            existingOv.newEndTime = enTime;
            existingOv.updatedAt = S().stampAfter(existingOv.updatedAt);
            if (dstKey === origTpl) {
              clearCancelAt(existingOv.blockId, origTpl);
              existingOv.type = 'edit';
              existingOv.newDate = null;
              existingOv.origDate = null;
            } else {
              existingOv.newDate = dstKey;
              if (!existingOv.origDate) { existingOv.origDate = origTpl; }
            }
            outOv = existingOv;
            migrateTasksByDate(prevShiftBid, course.id, srcKey, dstKey);
          }
        } else if (realBlock) {
          S().upsertOverride(realBlock.id, course.id, srcKey, {
            type: 'cancel', newDate: null, newNote: null, newNoteCleared: true, reason: '调课'
          });
          var dstIsTpl = isTemplateDay(realBlock, dstKey, sem);
          var dstClash = findLiveRegularOverride(realBlock.id, dstKey);
          if (dstIsTpl || dstClash) {
            carried.courseId = course.id;
            carried.blockId = realBlock.id;
            carried.date = dstKey;
            carried.newDate = null;
            carried.newWeekday = dstWd;
            carried.type = 'makeup';
            carried.reason = '调课';
            outOv = pushNewOverride(carried);
            migrateTasksByDate(realBlock.id, course.id, srcKey, dstKey, 'ov_' + outOv.id);
          } else {
            carried.type = 'move';
            carried.origDate = srcKey;
            carried.newDate = dstKey;
            carried.newWeekday = dstWd;
            carried.reason = '调课';
            outOv = S().upsertOverride(realBlock.id, course.id, dstKey, carried);
            migrateTasksByDate(realBlock.id, course.id, srcKey, dstKey);
          }
        }
      }
      if (outOv) { meta.target.overrideId = outOv.id; }
      S().save(true);
    });

    return { ok: true, override: outOv, opId: AR.History ? AR.History.lastOpId() : '' };
  }

  /**
   * 6) 全天调休 / 借课（单一原子批处理 + 提前快照备份）
   */
  function shiftDay(srcDateKey, dstDateKey, mode) {
    var srcKey = normKey(srcDateKey);
    var dstKey = normKey(dstDateKey);
    var sd = parseKey(srcKey), dd = parseKey(dstKey);
    if (!sd || !dd) { return { ok: false, message: '请选择有效日期' }; }
    if (srcKey === dstKey) { return { ok: false, message: '源日期与目标日期不能相同' }; }
    var sem = S().currentSemester();
    var items = AR.Schedule.dayItems(sd, sem);
    if (!items.length) { return { ok: false, message: '这一天没有课程' }; }

    if (AR.History && AR.History.recordCheckpoint) {
      AR.History.recordCheckpoint('全天调休前备份');
    }

    var meta = {
      category: 'schedule',
      scopeTag: '课表·调休',
      title: '全天调休 ' + shortDate(srcKey) + ' → ' + shortDate(dstKey) + '（' + items.length + ' 节课）',
      summary: mode === 'copy' ? '复制整天课程，源日期保留' : '搬移整天课程，源日期停课',
      courseId: ''
    };

    var count = 0;
    S().batch(meta, function () {
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var ref = {
          courseId: it.courseId,
          blockId: it.blockId,
          dateKey: srcKey,
          overrideId: (it.override && it.override.id) || '',
          kind: it.kind
        };
        var ov = it.override;
        var blk = it.block;
        var spec = {
          periodStart: (ov && ov.newPeriodStart) || (blk && blk.periodStart) || 1,
          periodEnd: (ov && ov.newPeriodEnd) || (blk && blk.periodEnd) || 1,
          startTime: (ov && ov.newStartTime) || (blk && blk.startTime) || '',
          endTime: (ov && ov.newEndTime) || (blk && blk.endTime) || ''
        };
        var r = shiftSession(ref, dstKey, mode, spec);
        if (r && r.ok) { count++; }
      }
      S().save(true);
    });

    return { ok: true, count: count, opId: AR.History ? AR.History.lastOpId() : '' };
  }

  /**
   * 7) 取消单次课（保留 opId 供 5 秒撤销无损还原当天原本的备注/教室/时间/名称）
   */
  function cancelSession(ref) {
    ref = ref || {};
    var course = ref.courseId ? S().courseById(ref.courseId) : null;
    var dateKey = normKey(ref.dateKey);
    var isSingle = isOneOffKind(ref.kind) || ref.kind === 'moved-in';
    var realBlock = (ref.blockId && String(ref.blockId).indexOf('ov_') !== 0) ? S().blockById(ref.blockId) : null;

    var meta = {
      category: 'schedule',
      scopeTag: '课表·停课',
      title: ((course && course.name) || '课程') + ' · ' + (isSingle ? '删除 ' : '取消 ') + shortDate(dateKey) + ' 单次课',
      summary: isSingle ? '删除本次调入/加课记录' : '可在回收站或课程管理中恢复',
      courseId: ref.courseId || '',
      target: { kind: 'session', courseId: ref.courseId || '', blockId: realBlock ? realBlock.id : '', date: dateKey }
    };

    var res = { ok: false, courseAutoDeleted: false, opId: '' };
    S().batch(meta, function () {
      if (isSingle && ref.overrideId) {
        var r = S().removeOverride(ref.overrideId);
        res.ok = !!(r && r.ok);
        res.courseAutoDeleted = !!(r && r.courseAutoDeleted);
      } else if (realBlock && course && dateKey) {
        var prevOv = (ref.overrideId ? S().overrideById(ref.overrideId) : null) || findLiveRegularOverride(realBlock.id, dateKey);
        var cancelPatch = {
          type: 'cancel', newDate: null, newNote: null, newNoteCleared: true, reason: '停课',
          prevOverride: (prevOv && prevOv.type !== 'cancel' && !prevOv.deletedAt) ? snapshotOverride(prevOv) : null
        };
        S().upsertOverride(realBlock.id, course.id, dateKey, cancelPatch);
        res.ok = true;
      }
      S().save(true);
    });
    res.opId = AR.History ? AR.History.lastOpId() : '';
    return res;
  }

  function restoreCanceledSession(overrideId) {
    var cancelOv = S().overrideById(overrideId);
    var prev = (cancelOv && cancelOv.type === 'cancel' && cancelOv.prevOverride && typeof cancelOv.prevOverride === 'object')
      ? cancelOv.prevOverride : null;
    var ok = false;
    if (prev && cancelOv.blockId && cancelOv.date) {
      var c = cancelOv.courseId ? S().courseById(cancelOv.courseId) : null;
      S().batch({
        category: 'schedule',
        scopeTag: '课表·恢复',
        title: ((c && c.name) || '课程') + ' · 恢复 ' + shortDate(cancelOv.date) + ' 上课',
        summary: '移除取消记录并还原原单次调整',
        courseId: cancelOv.courseId || '',
        target: { kind: 'session', courseId: cancelOv.courseId || '', blockId: cancelOv.blockId || '', date: cancelOv.date || '' }
      }, function () {
        var restored = S().restore('canceledSession', overrideId);
        if (restored) {
          var rp = snapshotOverride(prev);
          rp.prevOverride = null;
          S().upsertOverride(cancelOv.blockId, cancelOv.courseId, cancelOv.date, rp);
          ok = true;
        }
        S().save(true);
      });
    } else {
      ok = S().restore('canceledSession', overrideId);
    }
    return { ok: !!ok, opId: AR.History ? AR.History.lastOpId() : '' };
  }

  function revertAdjustment(overrideId) {
    var ov = S().overrideById(overrideId);
    if (!ov) { return { ok: false }; }
    if (ov.type === 'cancel') { return restoreCanceledSession(overrideId); }
    var course = ov.courseId ? S().courseById(ov.courseId) : null;
    var res = null;
    S().batch({
      category: 'schedule',
      scopeTag: '课表·还原',
      title: ((course && course.name) || '课程') + ' · 还原 ' + shortDate(ov.newDate || ov.date) + ' 单次调整',
      summary: '移除单次覆盖，恢复默认排课',
      courseId: ov.courseId || '',
      target: { kind: 'course', courseId: ov.courseId || '' }
    }, function () {
      res = S().removeOverride(overrideId);
    });
    return { ok: !!(res && res.ok), courseAutoDeleted: !!(res && res.courseAutoDeleted), opId: AR.History ? AR.History.lastOpId() : '' };
  }

  /**
   * 8) 单次加课（供周表空白格快速添加「仅这一次」使用，不建整学期 block）
   */
  function addSingleSession(opts) {
    opts = opts || {};
    var name = String(opts.name || '').trim();
    var dateKey = normKey(opts.dateKey);
    var dateObj = dateKey ? parseKey(dateKey) : null;
    if (!name) { return { ok: false, message: '请输入课程名称' }; }
    if (!dateObj) { return { ok: false, message: '请选择有效上课日期' }; }
    var sem = S().currentSemester();
    var semId = (sem && sem.id) || '';
    var ps = Number(opts.periodStart || 1);
    var pe = Number(opts.periodEnd || ps);
    if (pe < ps) { var tmp = ps; ps = pe; pe = tmp; }

    var outOv = null, course = null;
    S().batch({
      category: 'schedule',
      scopeTag: '课表·加课',
      title: name + ' · ' + shortDate(dateKey) + ' 单次加课',
      summary: '第' + ps + '-' + pe + '节' + (opts.locationRaw ? (' · ' + opts.locationRaw) : ''),
      target: { kind: 'session', date: dateKey }
    }, function () {
      course = S().upsertCourseMeta({ name: name, semesterId: semId });
      var locIds = opts.locationRaw ? resolveLocationIdsFromRaw(opts.locationRaw) : [];
      var tIds = opts.teacherNames ? resolveTeacherIdsFromNames(opts.teacherNames) : [];
      outOv = pushNewOverride({
        courseId: course.id,
        blockId: null,
        date: dateKey,
        type: 'add',
        newWeekday: U().weekdayOf(dateObj),
        newPeriodStart: ps,
        newPeriodEnd: pe,
        newStartTime: opts.startTime || '',
        newEndTime: opts.endTime || '',
        newLocationIds: locIds.length ? locIds : null,
        newLocationCleared: !locIds.length && hasProp(opts, 'locationRaw'),
        newTeacherIds: tIds.length ? tIds : null,
        newTeacherCleared: false,
        newNote: opts.note ? String(opts.note).trim() : null,
        reason: '单次加课'
      });
      if (outOv.newNote) {
        S().syncTasksFor('ov_' + outOv.id, course.id, dateKey, outOv.newNote, true);
      }
      S().save(true);
    });
    return { ok: true, course: course, override: outOv, opId: AR.History ? AR.History.lastOpId() : '' };
  }

  function deleteBlock(blockId) {
    var blk = S().blockById(blockId);
    if (!blk) { return { ok: false }; }
    var course = blk.courseId ? S().courseById(blk.courseId) : null;
    var res = null;
    S().batch({
      category: 'schedule',
      scopeTag: '课表·时段',
      title: ((course && course.name) || blk.courseName || '课程') + ' · 删除每周时段',
      summary: (U().WEEKDAY_NAMES[blk.weekday] || '') + ' 第' + blk.periodStart + '-' + blk.periodEnd + '节',
      courseId: blk.courseId || ''
    }, function () {
      res = S().removeBlock(blockId);
    });
    return { ok: !!(res && res.ok), courseAutoDeleted: !!(res && res.courseAutoDeleted), opId: AR.History ? AR.History.lastOpId() : '' };
  }

  function deleteCourse(courseId) {
    var c = S().courseById(courseId);
    if (!c) { return { ok: false }; }
    var res = null;
    S().batch({
      category: 'schedule',
      scopeTag: '课表·整门',
      title: '删除课程「' + (c.name || '未命名') + '」',
      summary: '已移入回收站，可在回收站恢复',
      courseId: courseId
    }, function () {
      res = S().removeCourse(courseId);
    });
    return { ok: !!(res && res.ok), opId: AR.History ? AR.History.lastOpId() : '' };
  }

  /**
   * 汇总某门课所有生效中的单次调整与已取消日期（供「课程管理」展示/逐条编辑/恢复）
   */
  function hasRealScheduleChange(o) {
    if (!o || o.deletedAt) { return false; }
    if (o.type === 'cancel' || o.type === 'move' || o.type === 'makeup' || o.type === 'add') { return true; }
    if (o.newName || o.newColorKey || o.newPeriodStart || o.newPeriodEnd) { return true; }
    if (o.newStartTime || o.newEndTime) { return true; }
    if ((o.newLocationIds && o.newLocationIds.length) || o.newLocationCleared) { return true; }
    if ((Array.isArray(o.newTeacherIds) && o.newTeacherIds.length) || o.newTeacherCleared) { return true; }
    if (o.newDate && o.newDate !== o.date) { return true; }
    return false;
  }

  function listCourseAdjustments(courseId) {
    var ovs = S().overridesOfCourse ? S().overridesOfCourse(courseId) : [];
    var out = [];
    for (var i = 0; i < ovs.length; i++) {
      var o = ovs[i];
      if (!hasRealScheduleChange(o)) { continue; }
      var kind = 'modify';
      var badge = '改课';
      var tags = [];
      if (o.type === 'cancel') {
        kind = 'cancel';
        badge = '停课';
        tags.push('原定课次已取消');
      } else if (o.type === 'move') {
        kind = 'move';
        badge = '调课';
        var moveFrom = o.origDate || ((o.date && o.newDate && o.date !== o.newDate) ? o.date : '');
        var moveTo = o.newDate || o.date;
        if (moveFrom && moveTo && moveFrom !== moveTo) {
          tags.push('原 ' + shortDate(moveFrom) + ' → 调至 ' + shortDate(moveTo));
        } else {
          tags.push('调至 ' + shortDate(moveTo));
        }
      } else if (o.type === 'makeup') {
        kind = 'makeup';
        badge = '补课';
        tags.push('补课/复制');
      } else if (o.type === 'add') {
        kind = 'add';
        badge = '加课';
        tags.push('单次加课');
      }
      if (o.newName) { tags.push('改名「' + o.newName + '」'); }
      if (o.newColorKey) { tags.push('换色'); }
      if (o.newPeriodStart || o.newPeriodEnd) {
        var ps = o.newPeriodStart || o.newPeriodEnd;
        var pe = o.newPeriodEnd || o.newPeriodStart;
        tags.push('第' + ps + (pe !== ps ? ('-' + pe) : '') + '节');
      }
      if (o.newStartTime || o.newEndTime) {
        tags.push((o.newStartTime || '') + (o.newEndTime ? ('-' + o.newEndTime) : ''));
      }
      if (o.newLocationIds && o.newLocationIds.length) {
        var loc = S().locationById(o.newLocationIds[0]);
        if (loc && loc.raw) { tags.push(loc.raw); }
      } else if (o.newLocationCleared) { tags.push('清空地点'); }
      if (o.newTeacherCleared) { tags.push('清空老师'); }
      else if (Array.isArray(o.newTeacherIds) && o.newTeacherIds.length) { tags.push('换老师'); }
      out.push({
        id: o.id,
        courseId: o.courseId,
        blockId: o.blockId,
        type: o.type,
        kind: kind,
        badge: badge,
        date: o.type === 'move' ? (o.newDate || o.date) : o.date,
        origDate: o.date,
        isCancel: o.type === 'cancel',
        summary: tags.join(' · ') || '单次调整',
        override: o
      });
    }
    out.sort(function (a, b) { return String(b.date || '').localeCompare(String(a.date || '')); });
    return out;
  }

  AR.CourseEdit = {
    editSession: editSession,
    editBlock: editBlock,
    editCourse: editCourse,
    editQuickField: editQuickField,
    shiftSession: shiftSession,
    shiftDay: shiftDay,
    cancelSession: cancelSession,
    restoreCanceledSession: restoreCanceledSession,
    revertAdjustment: revertAdjustment,
    addSingleSession: addSingleSession,
    deleteBlock: deleteBlock,
    deleteCourse: deleteCourse,
    listCourseAdjustments: listCourseAdjustments
  };
})();
