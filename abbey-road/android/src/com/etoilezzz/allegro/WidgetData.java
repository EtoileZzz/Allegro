package com.etoilezzz.allegro;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 桌面卡片的数据源。
 *
 * 课表本体存在网页侧的 localStorage 里（两端共用同一套数据结构），
 * 网页每次数据变化都会把一份「渲染好的快照」通过 ARBridge.syncWidget() 写进
 * SharedPreferences；桌面卡片的进程只读这份快照，不解析业务规则。
 */
final class WidgetData {

    static final String PREFS = "abbeyroad_widget";
    private static final String KEY = "payload";
    private static final String TAG = "AbbeyRoadWidget";

    long updatedAtMs = 0L;
    long lastRefreshAtMs = 0L;
    String lastError = "";
    boolean hasPayload = false;
    int payloadLen = 0;

    /** 今日课程清单里的一行 */
    static final class Row {
        String time = "";
        String name = "";
        String place = "";
        String color = "#5B8DEF";
    }

    /** 迷你周表里的一个课程块 */
    static final class Cell {
        int day = 1;
        int start = 1;
        int end = 1;
        String color = "#5B8DEF";
        String name = "";
    }

    String dateText = "";        // 9月14日 周一
    int weekNo = 0;              // 第几周（0 = 未知）
    String weekRange = "";       // 9月14日 – 9月20日
    String todayTitle = "今天";
    String todaySub = "";
    String todayBadge = "";
    String nextLabel = "下一节课";
    String nextIn = "";
    String nextName = "";
    String nextTime = "";
    String nextPlace = "";
    String weekTotalText = "";
    int todayIdx = 0;            // 今天是一周里的第几天（1-7，0 = 不在本周）
    /**
     * v0.4.5（可选字段，网页还没传时都是 0 / 空）：
     * 下一节课的起止时间戳（毫秒）与快照生成当天（"yyyy-MM-dd"）。
     * 有了时间戳，卡片就能用 System.currentTimeMillis() 现算倒计时，
     * 而不是永远显示网页 syncWidget 那一刻算好的「23 分钟后」。
     */
    long nextStartMs = 0L;
    long nextEndMs = 0L;
    String dayKey = "";
    /** 用户主题色 / 主题模式 / 「我的」开关（由 setWidgetAppearance 或 payload 写入） */
    String accent = "";
    String theme = "system";
    boolean customTab = false;
    final List<String> dates = new ArrayList<String>();
    final List<Row> today = new ArrayList<Row>();
    final List<Cell> week = new ArrayList<Cell>();
    /** 0.4.1c：用户关掉的元素（headSub / headBadge / nextIn / nextTime / nextPlace / todayTime / todayPlace / weekSub） */
    final List<String> hide = new ArrayList<String>();

    boolean hidden(String key) { return hide.contains(key); }

    static boolean savePayload(Context ctx, String json) {
        if (ctx == null || json == null || json.length() == 0) { return false; }
        Context app = ctx.getApplicationContext();
        try {
            SharedPreferences sp = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            boolean ok = sp.edit()
                    .putString(KEY, json)
                    .putLong("updatedAt", System.currentTimeMillis())
                    .remove("lastError")
                    .commit();
            if (!ok) { Log.w(TAG, "savePayload commit returned false"); }
            return ok;
        } catch (Exception e) {
            Log.w(TAG, "savePayload failed", e);
            recordError(app, "savePayload: " + e.getMessage());
            return false;
        }
    }

    static boolean saveAppearance(Context ctx, String accentHex, String themeMode, boolean customTab) {
        if (ctx == null) { return false; }
        Context app = ctx.getApplicationContext();
        try {
            SharedPreferences.Editor ed = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
            if (accentHex != null && accentHex.length() > 0) { ed.putString("accent", accentHex); }
            if (themeMode != null && themeMode.length() > 0) { ed.putString("theme", themeMode); }
            ed.putBoolean("customTab", customTab);
            return ed.commit();
        } catch (Exception e) {
            Log.w(TAG, "saveAppearance failed", e);
            recordError(app, "saveAppearance: " + e.getMessage());
            return false;
        }
    }

    static void recordRefresh(Context ctx, String err) {
        if (ctx == null) { return; }
        Context app = ctx.getApplicationContext();
        try {
            SharedPreferences.Editor ed = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
            ed.putLong("lastRefreshAt", System.currentTimeMillis());
            if (err != null && err.length() > 0) { ed.putString("lastError", err); }
            else { ed.remove("lastError"); }
            ed.commit();
        } catch (Exception ignored) { }
    }

    static void recordError(Context ctx, String err) {
        if (ctx == null || err == null) { return; }
        Context app = ctx.getApplicationContext();
        try {
            app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit().putString("lastError", err).commit();
        } catch (Exception ignored) { }
    }

    static WidgetData load(Context ctx) {
        WidgetData d = new WidgetData();
        if (ctx == null) { return d; }
        Context app = ctx.getApplicationContext();
        try {
            SharedPreferences sp = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            d.accent = sp.getString("accent", "");
            d.theme = sp.getString("theme", "system");
            d.customTab = sp.getBoolean("customTab", false);
            d.updatedAtMs = sp.getLong("updatedAt", 0L);
            d.lastRefreshAtMs = sp.getLong("lastRefreshAt", 0L);
            d.lastError = sp.getString("lastError", "");
            String raw = sp.getString(KEY, null);
            if (raw == null || raw.length() == 0) { return d; }
            d.hasPayload = true;
            d.payloadLen = raw.length();
            d.parse(new JSONObject(raw));
        } catch (Exception e) {
            Log.w(TAG, "WidgetData.load failed", e);
            d.lastError = "load: " + e.getMessage();
        }
        return d;
    }

    private void parse(JSONObject o) {
        dateText = o.optString("dateText", dateText);
        weekNo = o.optInt("weekNo", 0);
        weekRange = o.optString("weekRange", "");
        todayTitle = o.optString("todayTitle", todayTitle);
        todaySub = o.optString("todaySub", "");
        todayBadge = o.optString("todayBadge", "");
        nextLabel = o.optString("nextLabel", nextLabel);
        nextIn = o.optString("nextIn", "");
        nextName = o.optString("nextName", "");
        nextTime = o.optString("nextTime", "");
        nextPlace = o.optString("nextPlace", "");
        weekTotalText = o.optString("weekTotalText", "");
        todayIdx = o.optInt("todayIdx", 0);
        String pAccent = o.optString("accent", "");
        if (pAccent != null && pAccent.length() > 0 && !"null".equals(pAccent)) { accent = pAccent; }
        String pTheme = o.optString("theme", "");
        if (pTheme != null && pTheme.length() > 0 && !"null".equals(pTheme)) { theme = pTheme; }
        if (o.has("customTab")) { customTab = o.optBoolean("customTab", customTab); }
        // 可选：网页以后会传；取不到就是 0 / 空，卡片退回静态文案（向后兼容）
        nextStartMs = o.optLong("nextStartMs", 0L);
        nextEndMs = o.optLong("nextEndMs", 0L);
        dayKey = o.optString("dayKey", "");
        // JSON null 在 org.json 里会变成字符串 "null"，按「没有」处理
        if (dayKey == null || "null".equals(dayKey)) { dayKey = ""; }

        JSONArray ds = o.optJSONArray("dates");
        if (ds != null) {
            for (int i = 0; i < ds.length(); i++) { dates.add(ds.optString(i, "")); }
        }
        JSONArray hd = o.optJSONArray("hide");
        if (hd != null) {
            for (int i = 0; i < hd.length(); i++) { hide.add(hd.optString(i, "")); }
        }
        JSONArray rows = o.optJSONArray("today");
        if (rows != null) {
            for (int i = 0; i < rows.length(); i++) {
                JSONObject r = rows.optJSONObject(i);
                if (r == null) { continue; }
                Row row = new Row();
                row.time = r.optString("time", "");
                row.name = r.optString("name", "");
                row.place = r.optString("place", "");
                row.color = r.optString("color", row.color);
                today.add(row);
            }
        }
        JSONArray cells = o.optJSONArray("week");
        if (cells != null) {
            for (int i = 0; i < cells.length(); i++) {
                JSONObject c = cells.optJSONObject(i);
                if (c == null) { continue; }
                Cell cell = new Cell();
                cell.day = c.optInt("d", 1);
                cell.start = c.optInt("s", 1);
                cell.end = c.optInt("e", cell.start);
                cell.color = c.optString("color", cell.color);
                cell.name = c.optString("name", "");
                week.add(cell);
            }
        }
    }
}
