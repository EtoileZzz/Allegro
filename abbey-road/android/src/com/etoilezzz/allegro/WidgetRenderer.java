package com.etoilezzz.allegro;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import java.util.List;

/**
 * 5 种桌面卡片的渲染：
 *   ① head      —— 今日头（日期 / 周次 / 今天几节课）
 *   ② next      —— 下一节课（课程 / 时间 / 地点 / 倒计时）
 *   ③ today     —— 今日课程清单（最多 4 条）
 *   ④ week      —— 本周迷你课表（7 天 × 6 行色块）
 *   ⑤ shortcuts —— 快捷入口（今日 / 周表 / 导入 / 设置）
 *
 * 全部只用 RemoteViews 支持的控件（TextView / ImageView / LinearLayout），
 * 色块用 ImageView 的 setBackgroundColor，避免低版本宿主加载失败。
 */
final class WidgetRenderer {

    static final int STYLE_HEAD = 1;
    static final int STYLE_NEXT = 2;
    static final int STYLE_TODAY = 3;
    static final int STYLE_WEEK = 4;
    static final int STYLE_SHORTCUTS = 5;
    static final int STYLE_FOCUS = 6;
    private static final String TAG = "AbbeyRoadWidget";

    static final Class<?>[] PROVIDER_CLASSES = {
            WidgetHeadProvider.class, WidgetNextProvider.class, WidgetTodayProvider.class,
            WidgetWeekProvider.class, WidgetShortcutProvider.class, WidgetFocusProvider.class
    };
    static final int[] PROVIDER_STYLES = {
            STYLE_HEAD, STYLE_NEXT, STYLE_TODAY, STYLE_WEEK, STYLE_SHORTCUTS, STYLE_FOCUS
    };
    static final String[] PROVIDER_KINDS = {
            "head", "next", "today", "week", "shortcuts", "focus"
    };

    private static final int WEEK_ROWS = 6;
    private static final int[][] WEEK_CELLS = {
            {R.id.wc11, R.id.wc21, R.id.wc31, R.id.wc41, R.id.wc51, R.id.wc61, R.id.wc71},
            {R.id.wc12, R.id.wc22, R.id.wc32, R.id.wc42, R.id.wc52, R.id.wc62, R.id.wc72},
            {R.id.wc13, R.id.wc23, R.id.wc33, R.id.wc43, R.id.wc53, R.id.wc63, R.id.wc73},
            {R.id.wc14, R.id.wc24, R.id.wc34, R.id.wc44, R.id.wc54, R.id.wc64, R.id.wc74},
            {R.id.wc15, R.id.wc25, R.id.wc35, R.id.wc45, R.id.wc55, R.id.wc65, R.id.wc75},
            {R.id.wc16, R.id.wc26, R.id.wc36, R.id.wc46, R.id.wc56, R.id.wc66, R.id.wc76}
    };
    private static final int[] WEEK_DAY_LABEL = {
            R.id.wd1, R.id.wd2, R.id.wd3, R.id.wd4, R.id.wd5, R.id.wd6, R.id.wd7
    };

    private WidgetRenderer() { }

    static RemoteViews build(Context ctx, int style, WidgetData d) {
        if (style == STYLE_NEXT) { return buildNext(ctx, d); }
        if (style == STYLE_TODAY) { return buildToday(ctx, d); }
        if (style == STYLE_WEEK) { return buildWeek(ctx, d); }
        if (style == STYLE_SHORTCUTS) { return buildShortcuts(ctx, d); }
        if (style == STYLE_FOCUS) { return buildFocus(ctx, d); }
        return buildHead(ctx, d);
    }

    /* ── ① 今日头 ─────────────────────────────────────────────── */

    private static RemoteViews buildHead(Context ctx, WidgetData d) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_head);
        v.setTextViewText(R.id.h_title, empty(d.dateText, "Allegro"));
        v.setTextViewText(R.id.h_sub, empty(d.todaySub, "还没有导入课表"));
        v.setTextViewText(R.id.h_badge, empty(d.todayBadge, "—"));
        v.setTextColor(R.id.h_badge, resolveAccent(ctx, d));
        // 0.4.1c：元素开关（关掉的直接隐藏，不留空位）
        v.setViewVisibility(R.id.h_sub, d.hidden("headSub") ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.h_badge, d.hidden("headBadge") ? View.GONE : View.VISIBLE);
        v.setOnClickPendingIntent(R.id.h_root, open(ctx, "today", 10));
        return v;
    }

    /* ── ② 下一节课 ───────────────────────────────────────────── */

    private static RemoteViews buildNext(Context ctx, WidgetData d) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_next);
        boolean has = d.nextName != null && d.nextName.length() > 0;
        long now = System.currentTimeMillis();

        String inText = has ? empty(d.nextIn, "") : "";
        String dayText = "";
        String dayRelText = "";
        String timeText = has ? empty(d.nextTime, "") : "导入课表后这里会显示下一节课";
        String placeText = has ? empty(d.nextPlace, "") : "";

        // A7：有 nextStartMs 就用「现在」现算，网页算好的静态文案只作兜底。
        if (has && d.nextStartMs > 0L) {
            inText = nextInCompactText(d, now);
            dayText = weekdayText(d.nextStartMs);
            dayRelText = nextRelDayOnly(d, now);
        } else if (has) {
            String lbl = empty(d.nextLabel, "下节");
            inText = inText.length() > 0 ? (lbl + " · " + inText) : lbl;
        } else {
            inText = "下一节课";
        }

        int accent = resolveAccent(ctx, d);
        int textCol = ctx.getResources().getColor(R.color.widget_text);
        v.setTextViewText(R.id.n_in, inText);
        v.setTextColor(R.id.n_in, accent);
        v.setTextViewText(R.id.n_day, dayText);
        v.setViewVisibility(R.id.n_day, dayText.length() > 0 ? View.VISIBLE : View.GONE);
        v.setTextViewText(R.id.n_name, has ? d.nextName : "最近没有安排");
        v.setTextViewText(R.id.n_place, placeText);
        v.setTextColor(R.id.n_place, accent);
        v.setTextViewText(R.id.n_day_rel, dayRelText);
        v.setViewVisibility(R.id.n_day_rel, dayRelText.length() > 0 ? View.VISIBLE : View.GONE);
        v.setTextViewText(R.id.n_time, timeText);
        v.setTextColor(R.id.n_time, textCol);
        // 0.4.1c：元素开关 —— 关掉的行隐藏
        v.setViewVisibility(R.id.n_in, d.hidden("nextIn") ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.n_time, d.hidden("nextTime") ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.n_place, (d.hidden("nextPlace") || placeText.length() == 0) ? View.GONE : View.VISIBLE);
        v.setOnClickPendingIntent(R.id.n_root, open(ctx, has ? "today" : "import", 11));
        return v;
    }

    /** 正在上课（有起止时间且当前落在区间内）。 */
    private static boolean isOngoing(WidgetData d, long now) {
        return d.nextStartMs > 0L && now >= d.nextStartMs
                && d.nextEndMs > d.nextStartMs && now < d.nextEndMs;
    }

    /** 倒计时/状态：N 分钟后 → 进行中 → 已开始；没有时间戳就沿用网页的静态文案。 */
    private static String nextInText(WidgetData d, long now) {
        long start = d.nextStartMs;
        if (start <= 0L) { return empty(d.nextIn, ""); }
        if (now < start) {
            long mins = (start - now + 59999L) / 60000L;   // 向上取整：差 1 秒也说「1 分钟后」
            if (mins < 1L) { mins = 1L; }
            if (mins < 60L) { return mins + " 分钟后"; }
            long hours = mins / 60L;
            long rest = mins % 60L;
            if (hours < 24L) {
                return rest == 0L ? (hours + " 小时后") : (hours + " 小时 " + rest + " 分后");
            }
            return (hours / 24L) + " 天后";
        }
        if (isOngoing(d, now)) {
            long left = (d.nextEndMs - now + 59999L) / 60000L;
            return left > 0L ? ("进行中 · 还剩 " + left + " 分钟") : "进行中";
        }
        return "已开始";
    }

    /** 上课中把标签从「下一节课」改成「正在上课」。 */
    private static String nextLabelText(WidgetData d, long now) {
        return isOngoing(d, now) ? "正在上课" : empty(d.nextLabel, "下一节课");
    }

    /** 时间行前面补「今天 / 明天 / 10月21日 周二」——跨天后不会再停在昨天。 */
    private static String withDayPrefix(WidgetData d, long now, String base) {
        String prefix = nextDayText(d, now);
        String b = base == null ? "" : base;
        if (prefix.length() == 0) { return b; }
        return b.length() == 0 ? prefix : (prefix + " · " + b);
    }

    private static String nextDayText(WidgetData d, long now) {
        long start = d.nextStartMs;
        if (start <= 0L) { return ""; }
        // dayKey 是网页生成快照那天；只有当 nextStartMs 早于 dayKey 时才算自相矛盾，
        // 明天/以后的课程 dayKeyOf(start) >= d.dayKey 属正常，必须正常显示「明天」。
        boolean consistent = true;
        if (d.dayKey != null && d.dayKey.length() > 0) {
            consistent = dayKeyOf(start).compareTo(d.dayKey) >= 0;
        }
        if (consistent) {
            String startKey = dayKeyOf(start);
            if (startKey.equals(dayKeyOf(now))) { return "今天"; }
            if (startKey.equals(dayKeyOfNextDay(now))) { return "明天"; }
        }
        return monthDayText(start);
    }

    private static String dayKeyOf(long ms) {
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.setTimeInMillis(ms);
        return dayKeyOf(c);
    }

    private static String dayKeyOfNextDay(long ms) {
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.setTimeInMillis(ms);
        c.add(java.util.Calendar.DAY_OF_MONTH, 1);
        return dayKeyOf(c);
    }

    private static String dayKeyOf(java.util.Calendar c) {
        return c.get(java.util.Calendar.YEAR) + "-" + two(c.get(java.util.Calendar.MONTH) + 1)
                + "-" + two(c.get(java.util.Calendar.DAY_OF_MONTH));
    }

    private static String two(int v) {
        return v < 10 ? ("0" + v) : String.valueOf(v);
    }

    private static final String[] WEEKDAY_CN = {"周日", "周一", "周二", "周三", "周四", "周五", "周六"};

    private static String monthDayText(long ms) {
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.setTimeInMillis(ms);
        int idx = c.get(java.util.Calendar.DAY_OF_WEEK) - 1;   // 1 = 周日
        if (idx < 0 || idx > 6) { idx = 0; }
        return (c.get(java.util.Calendar.MONTH) + 1) + "月" + c.get(java.util.Calendar.DAY_OF_MONTH)
                + "日 " + WEEKDAY_CN[idx];
    }

    private static String weekdayText(long ms) {
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.setTimeInMillis(ms);
        int idx = c.get(java.util.Calendar.DAY_OF_WEEK) - 1;
        if (idx < 0 || idx > 6) { idx = 0; }
        return WEEKDAY_CN[idx];
    }

    private static String nextRelDayOnly(WidgetData d, long now) {
        long start = d.nextStartMs;
        if (start <= 0L) { return ""; }
        boolean consistent = true;
        if (d.dayKey != null && d.dayKey.length() > 0) {
            consistent = dayKeyOf(start).compareTo(d.dayKey) >= 0;
        }
        if (consistent) {
            String startKey = dayKeyOf(start);
            if (startKey.equals(dayKeyOf(now))) { return "今天"; }
            if (startKey.equals(dayKeyOfNextDay(now))) { return "明天"; }
        }
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.setTimeInMillis(start);
        return (c.get(java.util.Calendar.MONTH) + 1) + "月" + c.get(java.util.Calendar.DAY_OF_MONTH) + "日";
    }

    private static String nextInCompactText(WidgetData d, long now) {
        long start = d.nextStartMs;
        if (start <= 0L) { return empty(d.nextIn, "下一节课"); }
        if (now < start) {
            long mins = (start - now + 59999L) / 60000L;
            if (mins < 1L) { mins = 1L; }
            if (mins < 60L) { return "下节 · " + mins + "分后"; }
            long hours = mins / 60L;
            long rest = mins % 60L;
            if (hours < 24L) {
                return rest == 0L ? ("下节 · " + hours + "时后") : ("下节 · " + hours + "时" + rest + "分后");
            }
            return "下节 · " + (hours / 24L) + "天后";
        }
        if (isOngoing(d, now)) {
            long left = (d.nextEndMs - now + 59999L) / 60000L;
            return left > 0L ? ("上课中 · 剩" + left + "分") : "正在上课";
        }
        return "下节 · 已开始";
    }

    /* ── ③ 今日课程清单 ───────────────────────────────────────── */

    private static RemoteViews buildToday(Context ctx, WidgetData d) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_today);
        int n = Math.min(d.today.size(), 4);
        int[] rows = {R.id.t_row1, R.id.t_row2, R.id.t_row3, R.id.t_row4};
        int[] bars = {R.id.t_bar1, R.id.t_bar2, R.id.t_bar3, R.id.t_bar4};
        int[] names = {R.id.t_name1, R.id.t_name2, R.id.t_name3, R.id.t_name4};
        int[] metas = {R.id.t_meta1, R.id.t_meta2, R.id.t_meta3, R.id.t_meta4};

        v.setTextViewText(R.id.t_title, empty(d.todayTitle, "今天"));
        v.setTextViewText(R.id.t_sub, d.today.size() > 0 ? (d.today.size() + " 节课") : "");
        v.setViewVisibility(R.id.t_empty, n == 0 ? View.VISIBLE : View.GONE);
        v.setTextViewText(R.id.t_empty, "今天没有课，好好休息 ☕");

        for (int i = 0; i < 4; i++) {
            if (i < n) {
                WidgetData.Row r = d.today.get(i);
                v.setViewVisibility(rows[i], View.VISIBLE);
                v.setInt(bars[i], "setColorFilter", color(r.color, 0xFF5B8DEF));
                v.setTextViewText(names[i], r.name);
                v.setTextViewText(metas[i], joinMeta(r.time, r.place));
                // 时间/地点都关掉（或本来就是空）时，整行 meta 隐藏，不留空行
                boolean metaHidden = d.hidden("todayTime") && d.hidden("todayPlace");
                v.setViewVisibility(metas[i], metaHidden ? View.GONE : View.VISIBLE);
            } else {
                v.setViewVisibility(rows[i], View.GONE);
            }
        }
        v.setOnClickPendingIntent(R.id.t_root, open(ctx, "today", 12));
        return v;
    }

    /* ── ④ 本周迷你课表 ───────────────────────────────────────── */

    private static RemoteViews buildWeek(Context ctx, WidgetData d) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_week);
        v.setTextViewText(R.id.w_title, d.weekNo > 0 ? ("第 " + d.weekNo + " 周") : "本周课表");
        v.setTextViewText(R.id.w_sub, empty(d.weekTotalText, ""));
        // 0.4.1c：总节数可以关掉
        v.setViewVisibility(R.id.w_sub, d.hidden("weekSub") ? View.GONE : View.VISIBLE);

        int slot = ctx.getResources().getColor(R.color.widget_slot);
        for (int row = 0; row < WEEK_ROWS; row++) {
            for (int day = 0; day < 7; day++) {
                v.setInt(WEEK_CELLS[row][day], "setColorFilter", slot);
            }
        }
        for (int i = 0; i < d.week.size(); i++) {
            WidgetData.Cell c = d.week.get(i);
            int day = c.day - 1;
            if (day < 0 || day > 6) { continue; }
            int from = Math.max(1, c.start) - 1;
            int to = Math.min(WEEK_ROWS, Math.max(c.end, c.start)) - 1;
            int col = color(c.color, 0xFF5B8DEF);
            for (int row = from; row <= to && row < WEEK_ROWS; row++) {
                v.setInt(WEEK_CELLS[row][day], "setColorFilter", col);
            }
        }
        // 日期行：今天是星期几就高亮哪一个（跟随用户主题色）
        int accent = resolveAccent(ctx, d);
        int dim = ctx.getResources().getColor(R.color.widget_dim);
        for (int day = 0; day < 7; day++) {
            String txt = day < d.dates.size() ? d.dates.get(day) : "";
            v.setTextViewText(WEEK_DAY_LABEL[day], txt);
            v.setTextColor(WEEK_DAY_LABEL[day], (d.todayIdx == day + 1) ? accent : dim);
        }
        v.setOnClickPendingIntent(R.id.w_root, open(ctx, "week", 13));
        return v;
    }

    /* ── ⑤ 快捷入口 ───────────────────────────────────────────── */

    private static RemoteViews buildShortcuts(Context ctx, WidgetData d) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_shortcuts);
        String title = d.today.size() > 0
                ? (empty(d.dateText, "今天") + " · " + d.today.size() + " 节课")
                : empty(d.dateText, "Allegro") + " · 今天没有课";
        v.setTextViewText(R.id.s_title, title);
        v.setTextViewText(R.id.s_import, d.customTab ? "我的" : "导入");
        v.setOnClickPendingIntent(R.id.s_today, open(ctx, "today", 20));
        v.setOnClickPendingIntent(R.id.s_week, open(ctx, "week", 21));
        v.setOnClickPendingIntent(R.id.s_import, open(ctx, d.customTab ? "custom" : "import", 22));
        v.setOnClickPendingIntent(R.id.s_settings, open(ctx, "settings", 23));
        return v;
    }

    /* ── ⑥ 聚焦看板 ───────────────────────────────────────────── */

    private static void bindFocusModule(RemoteViews v, String modKey, WidgetData d, long now, int accent, boolean isLeft) {
        int idK = isLeft ? R.id.f_l_k : R.id.f_r_k;
        int idBadge = isLeft ? R.id.f_l_badge : R.id.f_r_badge;
        int idL1 = isLeft ? R.id.f_l_line1 : R.id.f_r_line1;
        int idS1 = isLeft ? R.id.f_l_sub1 : R.id.f_r_sub1;
        int idL2 = isLeft ? R.id.f_l_line2 : R.id.f_r_line2;
        int idS2 = isLeft ? R.id.f_l_sub2 : R.id.f_r_sub2;

        v.setTextColor(idBadge, accent);
        v.setViewVisibility(idL2, View.GONE);
        v.setViewVisibility(idS2, View.GONE);

        if ("next".equals(modKey)) {
            boolean has = d.nextName != null && d.nextName.length() > 0;
            String lbl = (has && d.nextStartMs > 0L) ? nextLabelText(d, now) : empty(d.nextLabel, "下一节课");
            String inTxt = (has && d.nextStartMs > 0L) ? nextInText(d, now) : empty(d.nextIn, "");
            v.setTextViewText(idK, lbl);
            v.setTextViewText(idBadge, inTxt);
            v.setTextViewText(idL1, has ? d.nextName : "最近没有课");
            v.setTextViewText(idS1, has ? joinMeta(d.nextPlace, d.nextTime) : "可专注近期日程与待办");
            v.setViewVisibility(idS1, View.VISIBLE);
            if (!d.focusEvents.isEmpty()) {
                WidgetData.FocusEvent ev0 = d.focusEvents.get(0);
                v.setTextViewText(idL2, ev0.title);
                v.setTextViewText(idS2, ev0.time);
                v.setViewVisibility(idL2, View.VISIBLE);
                v.setViewVisibility(idS2, View.VISIBLE);
            }
        } else if ("events".equals(modKey)) {
            v.setTextViewText(idK, "日程与考试");
            v.setTextViewText(idBadge, d.focusEvents.size() + " 项");
            if (!d.focusEvents.isEmpty()) {
                WidgetData.FocusEvent e0 = d.focusEvents.get(0);
                v.setTextViewText(idL1, e0.title);
                v.setTextViewText(idS1, joinMeta(e0.tag, e0.time));
                v.setViewVisibility(idS1, View.VISIBLE);
            } else {
                v.setTextViewText(idL1, "暂无近期日程");
                v.setViewVisibility(idS1, View.GONE);
            }
            if (d.focusEvents.size() > 1) {
                WidgetData.FocusEvent e1 = d.focusEvents.get(1);
                v.setTextViewText(idL2, e1.title);
                v.setTextViewText(idS2, e1.time);
                v.setViewVisibility(idL2, View.VISIBLE);
                v.setViewVisibility(idS2, View.VISIBLE);
            }
        } else if ("homework".equals(modKey)) {
            v.setTextViewText(idK, "待交作业");
            v.setTextViewText(idBadge, d.focusHwCount + " 项");
            if (!d.focusHomework.isEmpty()) {
                WidgetData.FocusHw h0 = d.focusHomework.get(0);
                v.setTextViewText(idL1, h0.text);
                v.setTextViewText(idS1, h0.meta);
                v.setViewVisibility(idS1, View.VISIBLE);
            } else {
                v.setTextViewText(idL1, "作业已全部完成");
                v.setViewVisibility(idS1, View.GONE);
            }
            if (d.focusHomework.size() > 1) {
                WidgetData.FocusHw h1 = d.focusHomework.get(1);
                v.setTextViewText(idL2, h1.text);
                v.setTextViewText(idS2, h1.meta);
                v.setViewVisibility(idL2, View.VISIBLE);
                v.setViewVisibility(idS2, View.VISIBLE);
            }
        } else {
            v.setTextViewText(idK, "任务打卡");
            v.setTextViewText(idBadge, d.focusTaskDone + "/" + d.focusTaskTotal);
            if (!d.focusTasks.isEmpty()) {
                WidgetData.FocusTask t0 = d.focusTasks.get(0);
                v.setTextViewText(idL1, t0.text);
                v.setTextViewText(idS1, t0.done + "/" + t0.target + t0.unit + "（" + t0.pct + "%）");
                v.setViewVisibility(idS1, View.VISIBLE);
            } else {
                v.setTextViewText(idL1, "暂无今日任务");
                v.setViewVisibility(idS1, View.GONE);
            }
            if (d.focusTasks.size() > 1) {
                WidgetData.FocusTask t1 = d.focusTasks.get(1);
                v.setTextViewText(idL2, t1.text);
                v.setTextViewText(idS2, t1.done + "/" + t1.target + t1.unit);
                v.setViewVisibility(idL2, View.VISIBLE);
                v.setViewVisibility(idS2, View.VISIBLE);
            }
        }
    }

    private static String focusFootLine(String modKey, WidgetData d) {
        if ("next".equals(modKey) && d.nextName != null && d.nextName.length() > 0) {
            return "下节：" + d.nextName + (d.nextPlace != null && d.nextPlace.length() > 0 ? (" · " + d.nextPlace) : "");
        }
        if ("events".equals(modKey) && !d.focusEvents.isEmpty()) {
            return "日程：" + d.focusEvents.get(0).title + "（" + d.focusEvents.get(0).time + "）";
        }
        if ("homework".equals(modKey) && !d.focusHomework.isEmpty()) {
            return "作业：" + d.focusHomework.get(0).text + " · " + d.focusHomework.get(0).meta;
        }
        if ("tasks".equals(modKey) && !d.focusTasks.isEmpty()) {
            WidgetData.FocusTask t = d.focusTasks.get(0);
            return "任务：" + t.text + " " + t.done + "/" + t.target + t.unit;
        }
        return "";
    }

    private static RemoteViews buildFocus(Context ctx, WidgetData d) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_focus);
        int accent = resolveAccent(ctx, d);
        long now = System.currentTimeMillis();
        v.setTextViewText(R.id.f_title, "聚焦 · " + empty(d.dateText, "今天"));
        v.setTextViewText(R.id.f_badge, empty(d.focusSummary, (d.today.size() > 0 ? (d.today.size() + " 节课") : "无课")));
        v.setTextColor(R.id.f_badge, accent);

        List<String> order = d.focusActiveOrder;
        if (order == null || order.isEmpty()) {
            v.setViewVisibility(R.id.f_empty, View.VISIBLE);
            v.setViewVisibility(R.id.f_cols, View.GONE);
            v.setViewVisibility(R.id.f_foot, View.GONE);
        } else {
            v.setViewVisibility(R.id.f_empty, View.GONE);
            v.setViewVisibility(R.id.f_cols, View.VISIBLE);
            v.setViewVisibility(R.id.f_col_left, View.VISIBLE);
            bindFocusModule(v, order.get(0), d, now, accent, true);
            if (order.size() >= 2) {
                v.setViewVisibility(R.id.f_col_right, View.VISIBLE);
                bindFocusModule(v, order.get(1), d, now, accent, false);
            } else {
                v.setViewVisibility(R.id.f_col_right, View.GONE);
            }
            String foot = order.size() >= 3 ? focusFootLine(order.get(2), d) : "";
            v.setTextViewText(R.id.f_foot, foot);
            v.setViewVisibility(R.id.f_foot, foot.length() > 0 ? View.VISIBLE : View.GONE);
        }
        v.setOnClickPendingIntent(R.id.f_root, open(ctx, "today", 24));
        return v;
    }

    /* ── 公共 ─────────────────────────────────────────────────── */

    /** 当前桌面宿主是否处于系统深色模式 */
    private static boolean isSystemNight(Context ctx) {
        try {
            int uiMode = ctx.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
            return uiMode == Configuration.UI_MODE_NIGHT_YES;
        } catch (Exception ignored) {
            return false;
        }
    }

    /** 解析桌面卡片强调色：优先采用用户自定义 accent，并按系统深浅色微调对比度 */
    private static int resolveAccent(Context ctx, WidgetData d) {
        int fallback = ctx.getResources().getColor(R.color.accent);
        if (d == null || d.accent == null || d.accent.length() == 0) { return fallback; }
        int c = color(d.accent, fallback);
        int r = Color.red(c), g = Color.green(c), b = Color.blue(c);
        double lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0;
        if (isSystemNight(ctx)) {
            if (lum < 0.36) {
                float mix = 0.34f;
                r = Math.min(255, Math.round(r + (255 - r) * mix));
                g = Math.min(255, Math.round(g + (255 - g) * mix));
                b = Math.min(255, Math.round(b + (255 - b) * mix));
                c = Color.rgb(r, g, b);
            }
        } else if (lum > 0.72) {
            float scale = 0.74f;
            c = Color.rgb(Math.round(r * scale), Math.round(g * scale), Math.round(b * scale));
        }
        return c;
    }

    /** 打开 App 并直接切到某个视图（today / week / import / settings） */
    static PendingIntent open(Context ctx, String view, int req) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        i.putExtra(MainActivity.EXTRA_VIEW, view);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) { flags |= PendingIntent.FLAG_IMMUTABLE; }
        return PendingIntent.getActivity(ctx, req, i, flags);
    }

    /** 单个 Provider 回调统一渲染入口（支持 onUpdate / onAppWidgetOptionsChanged / onRestored） */
    static void updateProvider(Context ctx, AppWidgetManager mgr, int style, int[] ids) {
        if (ctx == null || mgr == null) { return; }
        Context app = ctx.getApplicationContext();
        try {
            WidgetData d = WidgetData.load(app);
            RemoteViews rv = build(app, style, d);
            if (ids != null && ids.length > 0) {
                mgr.updateAppWidget(ids, rv);
            } else {
                Class<?> cls = classForStyle(style);
                if (cls != null) {
                    mgr.updateAppWidget(new ComponentName(app, cls), rv);
                }
            }
            WidgetData.recordRefresh(app, null);
        } catch (Exception e) {
            Log.w(TAG, "updateProvider failed style=" + style, e);
            WidgetData.recordRefresh(app, "updateProvider(" + style + "): " + e.getMessage());
        }
    }

    /** 处理时间/日期/时区广播及 APPWIDGET_UPDATE */
    static void handleReceive(Context ctx, Intent intent, int style) {
        if (ctx == null || intent == null) { return; }
        String act = intent.getAction();
        if (Intent.ACTION_TIME_CHANGED.equals(act)
                || Intent.ACTION_DATE_CHANGED.equals(act)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(act)) {
            Context app = ctx.getApplicationContext();
            Class<?> cls = classForStyle(style);
            if (cls == null) { return; }
            AppWidgetManager mgr = AppWidgetManager.getInstance(app);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(app, cls));
            updateProvider(app, mgr, style, ids);
        }
    }

    static Class<?> classForStyle(int style) {
        for (int i = 0; i < PROVIDER_STYLES.length; i++) {
            if (PROVIDER_STYLES[i] == style) { return PROVIDER_CLASSES[i]; }
        }
        return null;
    }

    static Class<?> classForKind(String kind) {
        for (int i = 0; i < PROVIDER_KINDS.length; i++) {
            if (PROVIDER_KINDS[i].equals(kind)) { return PROVIDER_CLASSES[i]; }
        }
        return null;
    }

    static int styleForKind(String kind) {
        for (int i = 0; i < PROVIDER_KINDS.length; i++) {
            if (PROVIDER_KINDS[i].equals(kind)) { return PROVIDER_STYLES[i]; }
        }
        return STYLE_HEAD;
    }

    /** 本地自检全部 6 款小组件的 initialLayout / previewLayout / 动态 RemoteViews 是否能正常 inflate */
    static String selfTestInflate(Context ctx) {
        if (ctx == null) { return "no context"; }
        Context app = ctx.getApplicationContext();
        int[] initLayouts = {
                R.layout.widget_head, R.layout.widget_next, R.layout.widget_today,
                R.layout.widget_week, R.layout.widget_shortcuts, R.layout.widget_focus
        };
        int[] prevLayouts = {
                R.layout.widget_head_preview, R.layout.widget_next_preview, R.layout.widget_today_preview,
                R.layout.widget_week_preview, R.layout.widget_shortcuts_preview, R.layout.widget_focus_preview
        };
        WidgetData d = WidgetData.load(app);
        android.widget.LinearLayout dummy = new android.widget.LinearLayout(app);
        for (int i = 0; i < PROVIDER_KINDS.length; i++) {
            String kind = PROVIDER_KINDS[i];
            try {
                new RemoteViews(app.getPackageName(), initLayouts[i]).apply(app, dummy);
            } catch (Throwable t) {
                return kind + ".init: " + t.getClass().getSimpleName() + ": " + t.getMessage();
            }
            try {
                new RemoteViews(app.getPackageName(), prevLayouts[i]).apply(app, dummy);
            } catch (Throwable t) {
                return kind + ".preview: " + t.getClass().getSimpleName() + ": " + t.getMessage();
            }
            try {
                build(app, PROVIDER_STYLES[i], d).apply(app, dummy);
            } catch (Throwable t) {
                return kind + ".build: " + t.getClass().getSimpleName() + ": " + t.getMessage();
            }
        }
        return "";
    }

    /** 返回当前已放置在桌面上的卡片总数（不重建 RemoteViews，供异步刷新时快速返回） */
    static int count(Context ctx) {
        if (ctx == null) { return 0; }
        Context app = ctx.getApplicationContext();
        AppWidgetManager m = AppWidgetManager.getInstance(app);
        int totalIds = 0;
        for (int i = 0; i < PROVIDER_CLASSES.length; i++) {
            try {
                ComponentName cn = new ComponentName(app, PROVIDER_CLASSES[i]);
                int[] ids = m.getAppWidgetIds(cn);
                if (ids != null) { totalIds += ids.length; }
            } catch (Exception ignored) { }
        }
        return totalIds;
    }

    /** 数据变了：把 6 种卡片的实例全部重画一遍，返回当前已放置在桌面上的卡片总数 */
    static int refresh(Context ctx) {
        if (ctx == null) { return 0; }
        Context app = ctx.getApplicationContext();
        AppWidgetManager m = AppWidgetManager.getInstance(app);
        WidgetData d = WidgetData.load(app);
        int totalIds = 0;
        String firstErr = null;
        for (int i = 0; i < PROVIDER_CLASSES.length; i++) {
            try {
                ComponentName cn = new ComponentName(app, PROVIDER_CLASSES[i]);
                RemoteViews rv = build(app, PROVIDER_STYLES[i], d);
                int[] ids = m.getAppWidgetIds(cn);
                if (ids != null && ids.length > 0) {
                    totalIds += ids.length;
                    m.updateAppWidget(ids, rv);
                } else {
                    m.updateAppWidget(cn, rv);
                }
            } catch (Exception e) {
                Log.w(TAG, "refresh failed kind=" + PROVIDER_KINDS[i], e);
                if (firstErr == null) { firstErr = PROVIDER_KINDS[i] + ": " + e.getMessage(); }
            }
        }
        WidgetData.recordRefresh(app, firstErr);
        return totalIds;
    }

    static int color(String hex, int fallback) {
        try {
            if (hex == null || hex.length() == 0) { return fallback; }
            return Color.parseColor(hex.startsWith("#") ? hex : ("#" + hex));
        } catch (Exception e) {
            return fallback;
        }
    }

    private static String empty(String s, String fallback) {
        return (s == null || s.length() == 0) ? fallback : s;
    }

    private static String joinMeta(String time, String place) {
        if (time == null || time.length() == 0) { return place == null ? "" : place; }
        if (place == null || place.length() == 0) { return time; }
        return time + " · " + place;
    }

    /** 迷你周表和今日清单用不到的字段（留给后续样式扩展） */
    static List<WidgetData.Cell> cells(WidgetData d) { return d.week; }
}
