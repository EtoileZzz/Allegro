package com.etoilezzz.allegro;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** 桌面卡片 ⑤：快捷入口（今日 / 周表 / 导入 / 设置） */
public class WidgetShortcutProvider extends AppWidgetProvider {
    @Override
    public void onEnabled(Context ctx) {
        super.onEnabled(ctx);
        WidgetRenderer.updateProvider(ctx, AppWidgetManager.getInstance(ctx), WidgetRenderer.STYLE_SHORTCUTS, null);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        WidgetRenderer.updateProvider(ctx, mgr, WidgetRenderer.STYLE_SHORTCUTS, ids);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(ctx, mgr, id, newOptions);
        WidgetRenderer.updateProvider(ctx, mgr, WidgetRenderer.STYLE_SHORTCUTS, new int[]{id});
    }

    @Override
    public void onRestored(Context ctx, int[] oldIds, int[] newIds) {
        super.onRestored(ctx, oldIds, newIds);
        WidgetRenderer.updateProvider(ctx, AppWidgetManager.getInstance(ctx), WidgetRenderer.STYLE_SHORTCUTS, newIds);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        WidgetRenderer.handleReceive(ctx, intent, WidgetRenderer.STYLE_SHORTCUTS);
    }
}
