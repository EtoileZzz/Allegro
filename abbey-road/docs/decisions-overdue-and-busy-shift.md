# 决策记录：逾期项纳入 AI 重点提醒 & 独立日程不避忙

- **日期**：2026-12-28
- **状态**：已确认并实施
- **强度**：4（深挖）

## 一、背景与暴露问题

1. **过期日程未进入提醒**：`upcomingImportant()` 仅包含今天及未来标星/考试日程，`build()` 仅扫描今天起日程，导致已过未归档日程在 AI 与本地提醒中完全消失。
2. **逾期作业与逾期任务存在时间截断**：`upcomingImportant()` 仅纳入逾期 `≤ 14` 天的作业/任务；本地每日提醒 `assignmentsFor()` 与「我的 · 聚焦」过期日程均存在 `30` 天截断。
3. **截图 `20:35 · 30 分钟后 · 终末地前瞻` 错乱**：AI 将 `19:30` 开播的直播提醒排在 `19:00`（撞 `18:00–19:35` 史纲课），客户端 `busyIvs` 避忙护栏机械向后顺延至 `20:35`，导致触发时间与标题「30 分钟后」严重脱节。
4. **跨天倒计时文案错位**：`importantItems[].daysLeft` 按 `now` 当天计算，AI 把提醒排在次日（如 `12-29`）时直接照抄「还有五天」（实际剩 4 天）。

## 二、已确定决策

### D1｜三类过期/逾期项不限天数，全链路口径一致
- **结论**：过期未归档且非静音的日程（含普通无星标）、逾期未完成作业、逾期未达标任务，**均取消 14/30 天截断**，只要未归档/未完成就一直纳入提醒与「我的 · 聚焦」。
- **防挤占**：`upcomingImportant()` 总上限从 12 提高至 **16**，排序固定为 **`nearUrgent`（未来 3 天内考试/星标）→ `overdueList`（最多 8 条，标星优先 → 类型优先级 → 近期逾期优先）→ `laterUpcoming`**，确保明天考试永远不被陈年逾期挤掉。
- **停响条件**：归档日程、勾选完成作业、任务总目标达标或归档、静音任一项后立即退出。

### D2｜逾期项采用「必保覆盖、允许 AI 合并清账」
- **结论**：`full` 模式（标准档与自由档统一）下，存在 `overdue: true` 项时，48h 内必须至少有一条有效提醒覆盖逾期项（匹配任一逾期项的 `targetRef`，或 `overdue:`/`proactive:overdue` 合并清账提醒）。
- **保底**：若 AI 主请求完全遗漏逾期项，客户端合成 1 条 `overdue:summary` 送入既有轻量补全轮（最多 3 轮，支持 `skipByPref: true`），仍漏则用本地模板兜底补回；通道走 **`daily`**（遵守夜间免打扰与避忙）。
- **理由**：保证绝不漏掉清账，同时避免 10 条陈年逾期导致通知栏连续轰炸。

### D3｜独立日程优先级高于其他，允许不同类型撞上
- **结论**：客户端 `busyIvs` 避忙顺延**仅作用于普通 `daily` 汇总与主动插空提醒**。正课（`class`）、考试/标星（`urgent`）以及**所有独立日程（`event:`/`eventpre:` 或 `target` 以 `event:` 开头）一律不因撞课而被顺延**。
- **Prompt 配合**：移除「备注时刻撞课改排开课前」的旧规则，允许日程按备注时刻前准点提醒。

### D4｜跨天倒计时重算约束
- **结论**：在 System Prompt 中补充要求——提醒落在明天或更晚时，须按 `at` 当天日期重算剩余天数，或直接写具体日期，不可照抄 `now` 当天的 `daysLeft`。

## 三、验证标准

1. `verify-compat-static.js`、`verify-reminders.js`（更新 N48，新增 N64）、`verify-panels-dom.js` 全部 0 失败。
2. 过期 40 天未归档普通日程、逾期作业与逾期任务均进入 `upcomingImportant` 且不挤掉明天考试。
3. 独立日程排在课中不被客户端 `busyIvs` 顺延；普通主动提醒撞课仍被顺延。
4. AI 主请求遗漏全部逾期项时自动触发 `overdue:summary` 补全；AI 已覆盖任一逾期项或给出 `proactive:overdue` 汇总时不重复补全。

## 四、实网复盘与职责重构补充（v2）

基于 DeepSeek 实网复杂期末周仿真测试暴露的 4 项问题，对 `app/js/reminders.js` 执行单文件职责与数据契约重构（不破坏 `AR.Reminders` 对外接口与 `upcomingImportant().daysLeft`，严格保持 ES5）：

1. **全天日程内联 `note` + `flexible: true`（不做正则解析）**：
   - 根因：原 `nearItems` 未带 `note` 且给全天日程硬填 `suggestedAt: 08:30`，导致 AI 保守照抄 `08:30`（如「终末地前瞻」备注 `19:30开播` 未按晚间排程）。
   - 改造：`full` 模式下无 `start` 的全天日程在 AI 视图中不再输出 `suggestedAt`，改标 `flexible: true`、`date`/`dateLabel` 并内联 `note`；由 AI 按语义决定是否准点提醒，离线/`anchor` 模式仍保留默认 `08:30`。
2. **AI 视图彻底去 `daysLeft` 化（根治 D4 跨天倒计时错位）**：
   - 根因：原 `importantItems` / `upcomingKeyDates` / `upcomingHolidays` 混传相对 `now` 的 `daysLeft`，跨天提醒（如次日提醒当天截止作业）易照抄前一天口径。
   - 改造：发给 AI 的 payload 新增 `calendar` 三日对照并移除 `daysLeft`，统一改为 `YYYY-MM-DD (周X)`；课前作业提示直接附带 `MM-DD截止`；内部 `built.rawImportant` 保留 `daysLeft` 供 `overdue:summary` 本地兜底文案准确计算「已过 N 天/逾期 N 天」。
3. **`proactive:*` 唯一后缀提示 + 客户端智能消歧**：
   - 根因：原 Prompt 建议复用 `proactive:overdue` 且客户端严格按 `seenSk[sk]` 去重，导致 AI 拆分的两批清账提醒后半批被静默丢弃。
   - 改造：Prompt 明确要求 `proactive:overdue_1 / _2` 唯一后缀；客户端 `disambiguateProactiveKey()` 对复用键的 `proactive:*` 做时间/文案判重（`≤30 分钟` 或同文案丢弃，错开且不同则自动补 `#2/#3` 保留，上限 4 条），非主动项仍严格去重。
4. **统一 `findComfortableSlot()` 避开 `<30` 分钟课间换场夹缝**：
   - 抽出 `isEventLikeItem`、`isProactiveKey`、`findComfortableSlot`、`validateAiItem`，合并原 3 处重复忙时循环。主动合成槽（`overdue:summary`、午后全天补槽）与实际撞忙后的顺延优先跳过 `<30` 分钟短空档（找不到时自动降级重试任意非忙时点）；未撞忙的原始时点与独立日程不额外挪动。
