/* ──────────────────────────────────────────────────────────────
   Allegro · 启动
   串起：数据加载 → 主题/毛玻璃/动效 → 界面渲染 → 首次引导
   并接好来自原生外壳的回调（文件、导出、返回键、尺寸变化）
   ────────────────────────────────────────────────────────────── */

(function () {
  'use strict';

  var U = AR.Util;

  /* 文件导入：JSON 与 Markdown 自动分流 */
  AR.onFileText = function (text, name) {
    var t = String(text == null ? '' : text);
    while (t.charCodeAt(0) === 0xFEFF) { t = t.slice(1); }     // 去掉 UTF-8 BOM
    if (AR.Whisper && AR.Whisper.consumePendingImport && AR.Whisper.consumePendingImport(t, name)) { return; }
    var head = t.replace(/^\s+/, '').charAt(0);
    // 只有「以 { 开头的配置文件」走 JSON 流程；以 [ 开头的是 AI 常给的 JSON 数组，
    // 交给课表文本解析器更合适（它认 JSON 数组）。
    var isJson = (/\.json$/i.test(name || '') && head === '{') || head === '{';
    AR.UI.show('import');
    var finishFileText = function () {
      if (isJson) {
        var tab = document.querySelector('[data-tab="json"]');
        if (tab) { tab.click(); }
        if (AR.ConfigIO) {
          AR.ConfigIO.importFromText(t, name || '导入的配置文件');
        } else if (AR.Panels && AR.Panels.handleJsonText) {
          AR.Panels.handleJsonText(t, name || '导入的配置文件');
        }
      } else {
        var tab2 = document.querySelector('[data-tab="md"]');
        if (tab2) { tab2.click(); }
        var input = document.getElementById('mdInput');
        if (input) {
          input.value = t;
          var ev = document.createEvent('Event');
          ev.initEvent('input', true, true);
          input.dispatchEvent(ev);
        }
        AR.UI.toast('已读取 ' + (name || '课表文本'));
      }
    };
    setTimeout(function () {
      if (AR.Load && AR.Load.ensureImport) {
        AR.Load.ensureImport().then(finishFileText, finishFileText);
      } else {
        finishFileText();
      }
    }, 140);
  };

  AR.onExported = function (name) {
    AR.UI.toast('已保存：' + name);
  };

  var VIEW_LABELS = {
    today: '今天',
    week: '周表',
    custom: '我的',
    mine: '我的',
    'import': '导入',
    settings: '设置'
  };

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** 桌面卡片点进来：直接切到对应的一屏 */
  AR.onOpenView = function (view) {
    if (!view) { return; }
    var ob = document.getElementById('onboarding');
    if (ob && !ob.hidden) { return; }
    var v = String(view);
    if (v === 'mine') { v = 'custom'; }
    if (v !== 'today' && v !== 'week' && v !== 'custom' && v !== 'import' && v !== 'settings') { return; }
    var go = function () {
      AR.UI.show(v);
      AR.UI.toast('已打开' + (VIEW_LABELS[v] || '今天'));
    };
    if (v === 'import' && AR.Load && AR.Load.ensureImport) {
      AR.Load.ensureImport().then(go, go);
      return;
    }
    go();
  };

  /** 点通知直达对应课程 / 日程 / 作业 / 任务详情 */
  AR.onOpenReminderTarget = function (target) {
    if (!target) { return; }
    if (AR.UI && AR.UI.openReminderTarget) {
      AR.UI.openReminderTarget(String(target));
    }
  };

  var lastBackExitAt = 0;

  /* Android 返回键 / Windows Esc / 侧滑返回 */
  AR.onBack = function () {
    /**
     * 自绘日期/时间选择器浮层：最优先拦截返回键。
     */
    if (AR.Pickers && AR.Pickers.closeTop && AR.Pickers.closeTop()) { lastBackExitAt = 0; return; }
    /**
     * 选色器（.cp-root / .pk-root）是独立全屏浮层（可从课程编辑器或 Whisper 内打开），
     * 必须最先拦截返回键，否则会误关底层的 Whisper 或主弹窗。
     */
    if (AR.UI.closeColorPicker && AR.UI.closeColorPicker()) { lastBackExitAt = 0; return; }
    var pkRoot = document.querySelector('.pk-root');
    if (pkRoot && pkRoot.parentNode) { pkRoot.parentNode.removeChild(pkRoot); lastBackExitAt = 0; return; }
    /**
     * 搜索浮层（Spotlight）与快速命令面板（#cmdMask）先于底层页面关闭。
     */
    if (AR.Spotlight && AR.Spotlight.handleBack && AR.Spotlight.handleBack()) { lastBackExitAt = 0; return; }
    var cmdMask = document.getElementById('cmdMask');
    if (cmdMask && !cmdMask.hidden) {
      if (AR.UI.closeCmdPalette) { AR.UI.closeCmdPalette(); }
      else { cmdMask.hidden = true; }
      lastBackExitAt = 0;
      return;
    }
    /**
     * 置顶主弹窗（如 Whisper/Pocket 之上的全局弹窗）先于覆盖层关闭。
     */
    var modalRoot = document.getElementById('modalRoot');
    if (modalRoot && modalRoot.classList && modalRoot.classList.contains('is-above-overlay')) {
      if (AR.UI.closeModal && AR.UI.closeModal()) { lastBackExitAt = 0; return; }
    }
    /**
     * 日记（Whisper）开着时先交给它逐级退：弹层 → 目录 → 上一屏 → 书架 → 关掉日记。
     * 以前这里直接按应用逻辑走，日记的 fixed 覆盖层不会被关掉，
     * 用户看到的就是「侧滑返回 = 直接退出应用」。
     */
    if (AR.Whisper && AR.Whisper.handleBack && AR.Whisper.handleBack()) { lastBackExitAt = 0; return; }
    if (AR.Pocket && AR.Pocket.handleBack && AR.Pocket.handleBack()) { lastBackExitAt = 0; return; }
    if (AR.UI.modalOpen()) { lastBackExitAt = 0; AR.UI.closeModal(); return; }
    var ob = document.getElementById('onboarding');
    if (ob && !ob.hidden) { lastBackExitAt = 0; return; }          // 引导中不退出
    /**
     * v0.4.0：设置的二级页要按「一层一层退」——
     * 停在某个分类页时，返回（含侧滑）先回设置首页，而不是一路弹回今日页。
     */
    if (AR.Panels && AR.Panels.settingsBackStep && AR.UI.currentView() === 'settings') {
      if (AR.Panels.settingsBackStep()) { lastBackExitAt = 0; return; }
    }
    if (AR.UI.currentView() !== 'today') {
      lastBackExitAt = 0;
      AR.UI.show('today');
      return;
    }
    var now = Date.now();
    if (!lastBackExitAt || (now - lastBackExitAt) > 2000) {
      lastBackExitAt = now;
      if (AR.UI && AR.UI.toast) { AR.UI.toast('再按一次退出'); }
      return;
    }
    lastBackExitAt = 0;
    AR.Bridge.exitApp();
  };

  function start() {
    try {
      AR.UI.init();
    } catch (e) {
      console.error('初始化失败', e);
      document.body.innerHTML = '<pre style="padding:24px;font-size:13px;white-space:pre-wrap">'
        + 'Allegro 启动失败：\n' + escHtml(e && e.stack ? e.stack : e) + '</pre>';
      return;
    }

    var S = AR.Store.get();
    S.device = S.device || {};
    var devName = AR.Bridge.deviceName() || '';
    var devPlat = AR.Bridge.platform() || '';
    var devChanged = false;
    if (devName && S.device.name !== devName) { S.device.name = devName; devChanged = true; }
    if (S.device.platform !== devPlat) { S.device.platform = devPlat; devChanged = true; }
    if (devChanged) { AR.Store.save(); }
    if (AR.Panels && AR.Panels.syncWidgetAppearance) { AR.Panels.syncWidgetAppearance(); }

    if (!S.settings.onboardingCompletedAt) {
      setTimeout(function () { AR.Panels.startOnboarding(false); }, 260);
    } else {
      AR.Panels.refreshAll({ skipToday: true });
      // 首屏已渲染完毕，空闲时预热 Whisper / 导入脚本（不阻塞冷启动第一帧）
      if (AR.Load && AR.Load.warmIdle) { AR.Load.warmIdle(); }
      // v0.4.1：开着「自动检查更新」时，启动后静默查一次（默认关闭）
      setTimeout(function () {
        /**
         * v0.4.7：冷启动也要按「自动同步」频率跑一次。
         * 以前只挂在 visibilitychange（回到前台）上 —— 冷启动不触发它，
         * 所以「每次打开 App 同步」看起来完全没生效。
         */
        try { if (AR.Sync && AR.Sync.maybeAuto) { AR.Sync.maybeAuto(); } } catch (e) { }
        try { if (AR.Reminders && AR.Reminders.sync) { AR.Reminders.sync(); } } catch (eR) { }
        try { if (AR.Panels.autoCheckUpdate) { AR.Panels.autoCheckUpdate(); } } catch (e) { }
      }, 2600);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
