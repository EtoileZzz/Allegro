package com.etoilezzz.allegro;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

/**
 * 提醒的「响」的那一端。
 *
 * 网页通过 ARBridge.scheduleReminders(json) 把未来的提醒交给 ReminderScheduler，
 * 后者用 AlarmManager 在到点时把一条显式 Intent 丢给这里；
 * 这里只做三件事：按 extra 选/建通知渠道 → 按 extra 组装通知 → notify。
 *
 * 两个渠道（id 一旦发布就不能改，改了等于换新渠道、用户的设置会失效）：
 *   class_reminders：「课前提醒」，IMPORTANCE_HIGH（课程提醒，要打断用户）
 *   daily_reminders：「每日提醒」，IMPORTANCE_DEFAULT（每日汇总 / 任务 / 到期）
 *
 * 因为 targetSdk 34，没有 NotificationChannel 的通知会被系统直接丢掉，
 * 所以渠道在 Activity onCreate 时也会建一次（幂等），其余按需惰性创建。
 */
public class ReminderReceiver extends BroadcastReceiver {

    private static final String TAG = "AbbeyRoadReminder";

    static final String CHANNEL_URGENT = "urgent_reminders";
    static final String CHANNEL_CLASS = "class_reminders";
    static final String CHANNEL_DAILY = "daily_reminders";
    /** 兼容旧引用：默认（课前）渠道。 */
    static final String CHANNEL_ID = CHANNEL_CLASS;

    /** 排障自检通知的固定 id（见 postNow）；不参与闹钟 requestCode 体系。 */
    static final int ID_SELFTEST_URGENT = 99003;
    static final int ID_SELFTEST_CLASS = 99002;
    static final int ID_SELFTEST_DAILY = 99001;

    private static final String NAME_URGENT = "重要与紧急提醒";
    private static final String DESC_URGENT = "考试、星标日程与紧急截止提醒";
    private static final String NAME_CLASS = "课前提醒";
    private static final String DESC_CLASS = "每节课开始前的提醒";
    private static final String NAME_DAILY = "每日提醒";
    private static final String DESC_DAILY = "每日待办、任务与作业到期提醒";
    static final String CHANNEL_QUIET = "quiet_reminders";
    private static final String NAME_QUIET = "静默回执";
    private static final String DESC_QUIET = "重排结果等低打扰无声回执";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) { return; }
        try {
            String action = intent.getAction();
            String kind = intent.getStringExtra(ReminderScheduler.EXTRA_CHANNEL);
            String title = clamp(intent.getStringExtra(ReminderScheduler.EXTRA_TITLE), "上课提醒", 120);
            String text = clamp(intent.getStringExtra(ReminderScheduler.EXTRA_TEXT), "", 800);
            String target = clamp(intent.getStringExtra(ReminderScheduler.EXTRA_TARGET), "", 128);
            String sourceKey = clamp(intent.getStringExtra(ReminderScheduler.EXTRA_SOURCE_KEY), "", 160);
            long atMs = intent.getLongExtra(ReminderScheduler.EXTRA_AT_MS, 0L);
            int id = intent.getIntExtra(ReminderScheduler.EXTRA_CODE, 1001);

            if (ReminderScheduler.ACTION_SNOOZE.equals(action)) {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) { nm.cancel(id); }
                ReminderScheduler.scheduleSnooze(context, kind, title, text, target, 10L * 60L * 1000L);
                return;
            }
            if (ReminderScheduler.ACTION_BUSY.equals(action) || ReminderScheduler.ACTION_DONE.equals(action)) {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) { nm.cancel(id); }
                String actName = ReminderScheduler.ACTION_BUSY.equals(action) ? "busy" : "done";
                org.json.JSONObject payload = new org.json.JSONObject();
                payload.put("action", actName);
                payload.put("kind", kind == null ? ReminderScheduler.CHANNEL_DAILY : kind);
                payload.put("channel", kind == null ? ReminderScheduler.CHANNEL_DAILY : kind);
                payload.put("title", title);
                payload.put("text", text);
                payload.put("target", target);
                payload.put("sourceKey", sourceKey);
                String pJson = payload.toString();
                boolean dispatched = MainActivity.dispatchNotificationAction(pJson);
                if (!dispatched) {
                    MainActivity.queuePendingNotificationAction(context, pJson);
                    if ("busy".equals(actName)) {
                        long delayMs = 30L * 60L * 1000L;
                        ReminderScheduler.scheduleFallbackBusy(context, kind, title, text, target, sourceKey, delayMs);
                        java.text.SimpleDateFormat fmt = new java.text.SimpleDateFormat("HH:mm", java.util.Locale.CHINA);
                        String hm = fmt.format(new java.util.Date(System.currentTimeMillis() + delayMs));
                        postQuietReceipt(context, "已重新安排提醒", "将在 " + hm + " 再提醒你：" + clamp(title, "提醒", 24));
                    }
                }
                return;
            }

            String channelId = channelIdOf(kind);
            ensureChannel(context, kind);
            post(context, channelId, kind, id, title, text, target, sourceKey, atMs);
        } catch (Throwable t) {
            // 闹钟到点时进程可能刚被拉起，任何异常都不能让系统弹「应用已停止运行」
            Log.w(TAG, "显示提醒失败", t);
        }
    }

    private static String channelIdOf(String kind) {
        if (ReminderScheduler.CHANNEL_URGENT.equals(kind) || CHANNEL_URGENT.equals(kind)) { return CHANNEL_URGENT; }
        if (ReminderScheduler.CHANNEL_DAILY.equals(kind) || CHANNEL_DAILY.equals(kind)) { return CHANNEL_DAILY; }
        if (ReminderScheduler.CHANNEL_QUIET.equals(kind) || CHANNEL_QUIET.equals(kind)) { return CHANNEL_QUIET; }
        return CHANNEL_CLASS;
    }

    /** 低打扰无声回执通知（不带按钮）。 */
    public static boolean postQuietReceipt(Context ctx, String title, String text) {
        if (ctx == null) { return false; }
        try {
            ensureChannel(ctx, ReminderScheduler.CHANNEL_QUIET);
            int id = 8800 + (int) ((System.currentTimeMillis() / 1000L) % 200);
            return post(ctx, CHANNEL_QUIET, ReminderScheduler.CHANNEL_QUIET, id,
                    clamp(title, "已重新安排提醒", 120), clamp(text, "", 800), "", "", System.currentTimeMillis());
        } catch (Throwable t) {
            Log.w(TAG, "静默回执通知发送失败", t);
            return false;
        }
    }

    /** 启动时幂等创建全部三级提醒渠道。 */
    static void ensureChannel(Context ctx) {
        ensureAllChannels(ctx);
    }

    static void ensureAllChannels(Context ctx) {
        ensureChannel(ctx, ReminderScheduler.CHANNEL_URGENT);
        ensureChannel(ctx, ReminderScheduler.CHANNEL_CLASS);
        ensureChannel(ctx, ReminderScheduler.CHANNEL_DAILY);
        ensureChannel(ctx, ReminderScheduler.CHANNEL_QUIET);
    }

    /**
     * 立即发一条通知，**不经过 AlarmManager**。
     *
     * @param kind urgent / class / daily（也接受渠道 id；未知值按 class）
     * @return true 表示 notify() 已提交给系统；false 表示抛异常或参数不可用
     */
    public static boolean postNow(Context ctx, String kind, String title, String text) {
        if (ctx == null) { return false; }
        String normKind = ReminderScheduler.CHANNEL_CLASS;
        int id = ID_SELFTEST_CLASS;
        if (isUrgent(kind)) {
            normKind = ReminderScheduler.CHANNEL_URGENT;
            id = ID_SELFTEST_URGENT;
        } else if (isDaily(kind)) {
            normKind = ReminderScheduler.CHANNEL_DAILY;
            id = ID_SELFTEST_DAILY;
        }
        String channelId = channelIdOf(normKind);
        try {
            ensureChannel(ctx, normKind);
            String t = clamp(title, "Allegro", 120);
            String x = clamp(text, "", 800);
            return post(ctx, channelId, normKind, id, t, x, "", "", System.currentTimeMillis());
        } catch (Throwable t) {
            Log.w(TAG, "自检通知发送失败", t);
            return false;
        }
    }

    private static boolean isUrgent(String kind) {
        if (kind == null) { return false; }
        String v = kind.trim().toLowerCase(java.util.Locale.US);
        return ReminderScheduler.CHANNEL_URGENT.equals(v) || CHANNEL_URGENT.equals(v);
    }

    /** "daily" / "daily_reminders" → true；其余（含 null / 空 / 未知）→ false（按课前提醒）。 */
    private static boolean isDaily(String kind) {
        if (kind == null) { return false; }
        String v = kind.trim().toLowerCase(java.util.Locale.US);
        return ReminderScheduler.CHANNEL_DAILY.equals(v) || CHANNEL_DAILY.equals(v);
    }

    /** 按 kind（class / daily）建对应渠道；已存在时是空操作，不会覆盖用户改过的重要性。 */
    static void ensureChannel(Context ctx, String kind) {
        if (ctx == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) { return; }
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) { return; }
            if (ReminderScheduler.CHANNEL_URGENT.equals(kind)) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_URGENT, NAME_URGENT, NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription(DESC_URGENT);
                ch.enableVibration(true);
                ch.setShowBadge(true);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            } else if (ReminderScheduler.CHANNEL_DAILY.equals(kind)) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_DAILY, NAME_DAILY, NotificationManager.IMPORTANCE_DEFAULT);
                ch.setDescription(DESC_DAILY);
                ch.setShowBadge(true);
                nm.createNotificationChannel(ch);
            } else if (ReminderScheduler.CHANNEL_QUIET.equals(kind)) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_QUIET, NAME_QUIET, NotificationManager.IMPORTANCE_LOW);
                ch.setDescription(DESC_QUIET);
                ch.setSound(null, null);
                ch.enableVibration(false);
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            } else {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_CLASS, NAME_CLASS, NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription(DESC_CLASS);
                ch.enableVibration(true);
                ch.setShowBadge(true);
                ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(ch);
            }
        } catch (Throwable t) {
            Log.w(TAG, "创建通知渠道失败", t);
        }
    }

    /** 组装并投递通知。返回 false 表示系统没接（没有 NotificationManager）。 */
    private static boolean post(Context ctx, String channelId, String kind, int id, String title, String text, String target, String sourceKey, long atMs) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) { return false; }

        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            b = new Notification.Builder(ctx, channelId);
        } else {
            b = new Notification.Builder(ctx);
        }
        // 小图标必须是「单色」资源；这里复用现有的 drawable，不额外塞 png。
        b.setSmallIcon(R.drawable.widget_chip)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setShowWhen(true)
                .setWhen(atMs > 0L ? atMs : System.currentTimeMillis())
                .setCategory(Notification.CATEGORY_REMINDER)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(contentIntent(ctx, id, target));

        boolean isQuiet = ReminderScheduler.CHANNEL_QUIET.equals(kind);
        boolean isClass = (kind == null || kind.length() == 0 || ReminderScheduler.CHANNEL_CLASS.equals(kind));
        if (isQuiet) {
            b.setSound(null);
        }
        /* 仅非课程、非静默回执且非自检通知挂载「现在没空 / 已完成」 */
        if (id != ID_SELFTEST_CLASS && id != ID_SELFTEST_DAILY && id != ID_SELFTEST_URGENT && !isClass && !isQuiet) {
            Intent busy = new Intent(ctx, ReminderReceiver.class);
            busy.setAction(ReminderScheduler.ACTION_BUSY);
            busy.putExtra(ReminderScheduler.EXTRA_CODE, id);
            busy.putExtra(ReminderScheduler.EXTRA_CHANNEL, kind);
            busy.putExtra(ReminderScheduler.EXTRA_TITLE, title);
            busy.putExtra(ReminderScheduler.EXTRA_TEXT, text);
            busy.putExtra(ReminderScheduler.EXTRA_TARGET, target == null ? "" : target);
            busy.putExtra(ReminderScheduler.EXTRA_SOURCE_KEY, sourceKey == null ? "" : sourceKey);
            int bFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) { bFlags |= PendingIntent.FLAG_IMMUTABLE; }
            PendingIntent piBusy = PendingIntent.getBroadcast(ctx, id ^ 0x3C3C, busy, bFlags);
            b.addAction(new Notification.Action.Builder(0, "现在没空", piBusy).build());

            Intent done = new Intent(ctx, ReminderReceiver.class);
            done.setAction(ReminderScheduler.ACTION_DONE);
            done.putExtra(ReminderScheduler.EXTRA_CODE, id);
            done.putExtra(ReminderScheduler.EXTRA_CHANNEL, kind);
            done.putExtra(ReminderScheduler.EXTRA_TITLE, title);
            done.putExtra(ReminderScheduler.EXTRA_TEXT, text);
            done.putExtra(ReminderScheduler.EXTRA_TARGET, target == null ? "" : target);
            done.putExtra(ReminderScheduler.EXTRA_SOURCE_KEY, sourceKey == null ? "" : sourceKey);
            int dFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) { dFlags |= PendingIntent.FLAG_IMMUTABLE; }
            PendingIntent piDone = PendingIntent.getBroadcast(ctx, id ^ 0x6D6D, done, dFlags);
            b.addAction(new Notification.Action.Builder(0, "已完成", piDone).build());
        }

        Notification n = b.build();
        nm.notify(id, n);
        return true;
    }

    /** 点通知 → 打开 App 并按 target 直达对应详情 */
    private static PendingIntent contentIntent(Context ctx, int id, String target) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (target != null && target.length() > 0) {
            i.putExtra(MainActivity.EXTRA_REMINDER_TARGET, target);
        } else {
            i.putExtra(MainActivity.EXTRA_VIEW, "today");
        }
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) { flags |= PendingIntent.FLAG_IMMUTABLE; }
        return PendingIntent.getActivity(ctx, id, i, flags);
    }

    private static String clamp(String s, String fallback, int max) {
        if (s == null) { return fallback; }
        String v = s.trim();
        if (v.length() == 0) { return fallback; }
        return v.length() > max ? v.substring(0, max) : v;
    }
}
