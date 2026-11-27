package com.etoilezzz.allegro;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** 桌面卡片 ④：本周迷你课表（7 天 × 6 行色块） */
public class WidgetWeekProvider extends AppWidgetProvider {
    @Override
    public void onEnabled(Context ctx) {
        super.onEnabled(ctx);
        WidgetRenderer.updateProvider(ctx, AppWidgetManager.getInstance(ctx), WidgetRenderer.STYLE_WEEK, null);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        WidgetRenderer.updateProvider(ctx, mgr, WidgetRenderer.STYLE_WEEK, ids);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(ctx, mgr, id, newOptions);
        WidgetRenderer.updateProvider(ctx, mgr, WidgetRenderer.STYLE_WEEK, new int[]{id});
    }

    @Override
    public void onRestored(Context ctx, int[] oldIds, int[] newIds) {
        super.onRestored(ctx, oldIds, newIds);
        WidgetRenderer.updateProvider(ctx, AppWidgetManager.getInstance(ctx), WidgetRenderer.STYLE_WEEK, newIds);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        WidgetRenderer.handleReceive(ctx, intent, WidgetRenderer.STYLE_WEEK);
    }
}
