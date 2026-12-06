package com.etoilezzz.allegro;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** 桌面卡片 ⑥：聚焦看板（下节课 / 日程考试 / 作业 / 任务自定义优先级） */
public class WidgetFocusProvider extends AppWidgetProvider {
    @Override
    public void onEnabled(Context ctx) {
        super.onEnabled(ctx);
        WidgetRenderer.updateProvider(ctx, AppWidgetManager.getInstance(ctx), WidgetRenderer.STYLE_FOCUS, null);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        WidgetRenderer.updateProvider(ctx, mgr, WidgetRenderer.STYLE_FOCUS, ids);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(ctx, mgr, id, newOptions);
        WidgetRenderer.updateProvider(ctx, mgr, WidgetRenderer.STYLE_FOCUS, new int[]{id});
    }

    @Override
    public void onRestored(Context ctx, int[] oldIds, int[] newIds) {
        super.onRestored(ctx, oldIds, newIds);
        WidgetRenderer.updateProvider(ctx, AppWidgetManager.getInstance(ctx), WidgetRenderer.STYLE_FOCUS, newIds);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        WidgetRenderer.handleReceive(ctx, intent, WidgetRenderer.STYLE_FOCUS);
    }
}
