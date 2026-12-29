/* ──────────────────────────────────────────────────────────────
   Allegro · 真实界面聚光灯导览（Spotlight）
   · 导入置顶：先带用户看「快捷导入课表 / 配置文件」
   · 按当前有无课表自适应（不造临时假数据）
   · 覆盖层吃掉 Android 返回键与桌面 Esc
   · 严格保持 ES5（兼容旧版 WebView 与静态回归 C217）
   ────────────────────────────────────────────────────────────── */

(function () {
  'use strict';

  var active = false;
  var steps = [];
  var idx = 0;
  var rafId = 0;
  var settleTimer = null;
  var followTimer = null;
  var prevFocus = null;
  var listenersBound = false;
  var dom = null;
  var layoutCache = null;
  var PASSIVE_CAPTURE = { capture: true, passive: true };

  function resetLayoutCache() {
    layoutCache = {
      hasRect: null,
      topTf: '',
      botTf: '',
      leftTf: '',
      rightTf: '',
      ringTf: '',
      ringW: -1,
      ringH: -1,
      cardTf: '',
      cardW: -1
    };
  }

  function $(id) { return document.getElementById(id); }

  function hasCourses() {
    try {
      var st = AR.Store && AR.Store.get ? AR.Store.get() : null;
      if (!st || !st.courses || !st.courses.length) { return false; }
      for (var i = 0; i < st.courses.length; i++) {
        if (st.courses[i] && !st.courses[i].deletedAt) { return true; }
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  function hasCustomPage() {
    try {
      var cfg = AR.UI && AR.UI.customTabCfg ? AR.UI.customTabCfg() : null;
      return !!(cfg && cfg.enabled);
    } catch (e) {
      return false;
    }
  }

  function findFirstVisible(selectors) {
    if (!selectors || !selectors.length) { return null; }
    for (var i = 0; i < selectors.length; i++) {
      var node = null;
      try { node = document.querySelector(selectors[i]); } catch (e) { node = null; }
      if (!node) { continue; }
      var rect = node.getBoundingClientRect();
      if (rect && rect.width > 8 && rect.height > 8) {
        return node;
      }
    }
    return null;
  }

  function findSettingsCatCard(key) {
    var grid = $('settingsGrid');
    if (!grid) { return null; }
    var cards = grid.querySelectorAll('[data-cat], .set-cat-card, .set-home-card');
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      if (c.getAttribute('data-cat') === key) { return c; }
    }
    // 兜底按标题关键字查找
    var label = key === 'about' ? '关于与帮助' : (key === 'syncdata' ? '数据与同步' : '');
    if (label) {
      var all = grid.querySelectorAll('button, .card, .set-cat, [role="button"]');
      for (var j = 0; j < all.length; j++) {
        if (all[j].textContent && all[j].textContent.indexOf(label) >= 0) {
          var r = all[j].getBoundingClientRect();
          if (r && r.width > 20 && r.height > 20) { return all[j]; }
        }
      }
    }
    return null;
  }

  function buildSteps() {
    var filled = hasCourses();
    var list = [];

    // 第 1 步（永远置顶）：导入（快捷导入课表 / 配置文件）
    list.push({
      id: 'import',
      view: 'import',
      title: '配置课表 · 快捷导入与配置文件',
      body: '先把课表装进来：可用「1 提示词 → 2 课表文本」快捷导入课表，或在右侧「手动导入 → 配置文件」导入备份。你可以直接点高亮区体验，或点「下一步」继续看。',
      resolveTarget: function () {
        return findFirstVisible(['#importTabs', '#importSubNav', '#view-import .view-head', '#view-import']);
      }
    });

    // 第 2 步：今日一屏
    list.push({
      id: 'today',
      view: 'today',
      title: '今日一屏 · 点击聚焦放大',
      body: filled
        ? '「本周概览」「今日日程」「最近的课」三大块都支持点击聚焦放大；点「最近的课」里的信息格还能直接编辑或一键导航。'
        : '导入课表后，这里会按「本周概览」「今日日程」「最近的课」三栏呈现，每一块都支持点击聚焦放大查看详情。',
      resolveTarget: function () {
        return filled
          ? findFirstVisible(['#zoneNext', '#zoneToday', '#todayLayout', '#view-today'])
          : findFirstVisible(['#todayLayout', '#view-today .view-head', '#view-today']);
      }
    });

    if (filled) {
      // 第 3 步：周表
      list.push({
        id: 'week',
        view: 'week',
        title: '完整周表 · 单节编辑与长按加课',
        body: '点击任意课程块可改「仅这次 / 所有时段」，支持精准调课与停补课冲突检测；长按空白格还能快速在对应时段新增课程或活动。',
        resolveTarget: function () {
          return findFirstVisible(['#weekGridWrap .wc', '#weekGridWrap .course-block', '#weekGridWrap', '#view-week']);
        }
      });

      // 可选第 4 步：我的（仅在启用自定义模块页时展示）
      if (hasCustomPage()) {
        list.push({
          id: 'custom',
          view: 'custom',
          title: '我的 · 作业与任务滑动打卡',
          body: '集中管理作业、日程与周期任务；任务卡片支持左/右滑或长按记次打卡，已完成内容会自动收纳进归档随时回看。',
          resolveTarget: function () {
            return findFirstVisible(['#customModules > *', '#customModules', '#view-custom']);
          }
        });
      }

      // 倒数第 2 步：设置与端到端加密云同步
      list.push({
        id: 'settings-sync',
        view: 'settings',
        title: '端到端加密云同步 & 个性化',
        body: '数据默认仅存本机；需要多端同步时可在「数据与同步」开启端到端加密云同步（服务器只见密文）。顶部搜索框可直达主题、提醒与桌面卡片等设置。',
        beforeShow: function () {
          if (AR.Panels && AR.Panels.settingsBackStep) {
            try { AR.Panels.settingsBackStep(); } catch (e) { }
          }
        },
        resolveTarget: function () {
          return findSettingsCatCard('syncdata') || findFirstVisible(['#setSearch', '#settingsGrid', '#view-settings']);
        }
      });
    }

    // 收尾步：关于与帮助 → 更多功能
    list.push({
      id: 'about-more',
      view: 'settings',
      title: '导览完成 · 探索更多功能',
      body: '核心入口已经带你走了一遍！之后随时可在「设置 → 关于与帮助」重新观看本导览；想发掘其他实用能力，记得去「关于与帮助 → 更多功能」看看。',
      beforeShow: function () {
        if (AR.Panels && AR.Panels.settingsBackStep) {
          try { AR.Panels.settingsBackStep(); } catch (e) { }
        }
      },
      resolveTarget: function () {
        return findSettingsCatCard('about') || findFirstVisible(['#settingsGrid', '#view-settings']);
      }
    });

    return list;
  }

  function initCompositedStyles(d) {
    var scrimBase = 'top:0;left:0;width:100%;height:100%;transform-origin:0 0;'
      + 'transition:transform 220ms var(--ease-standard);will-change:transform';
    if (d.top) { d.top.style.cssText = scrimBase; }
    if (d.bot) { d.bot.style.cssText = scrimBase; }
    if (d.left) { d.left.style.cssText = scrimBase; }
    if (d.right) { d.right.style.cssText = scrimBase; }
    if (d.ring) {
      d.ring.style.cssText = 'top:0;left:0;transform-origin:0 0;'
        + 'transition:transform 220ms var(--ease-standard);will-change:transform';
    }
    if (d.card) {
      d.card.style.cssText = 'top:0;left:0;'
        + 'transition:transform 220ms var(--ease-standard);will-change:transform';
    }
  }

  function ensureDom() {
    var root = $('spotlight');
    if (!root) { return null; }
    var created = false;
    if (!root.querySelector('.sp-card')) {
      created = true;
      root.innerHTML = ''
        + '<div class="sp-scrim sp-top"></div>'
        + '<div class="sp-scrim sp-bottom"></div>'
        + '<div class="sp-scrim sp-left"></div>'
        + '<div class="sp-scrim sp-right"></div>'
        + '<div class="sp-ring" aria-hidden="true"></div>'
        + '<div class="sp-card glass" role="dialog" aria-modal="true" aria-label="界面导览" tabindex="-1">'
        +   '<div class="sp-head">'
        +     '<span class="sp-step" id="spStepLabel"></span>'
        +     '<button class="chip-btn" type="button" id="spSkip">跳过</button>'
        +   '</div>'
        +   '<h3 class="sp-title" id="spTitle"></h3>'
        +   '<p class="sp-body" id="spBody"></p>'
        +   '<div class="sp-foot">'
        +     '<div class="sp-dots" id="spDots"></div>'
        +     '<div class="sp-actions">'
        +       '<button class="btn" type="button" id="spPrev">上一步</button>'
        +       '<button class="btn primary" type="button" id="spNext">下一步</button>'
        +     '</div>'
        +   '</div>'
        + '</div>';

      var skipBtn = root.querySelector('#spSkip');
      var prevBtn = root.querySelector('#spPrev');
      var nextBtn = root.querySelector('#spNext');
      skipBtn.addEventListener('click', function () {
        if (AR.Bridge && AR.Bridge.haptic) { AR.Bridge.haptic('light', skipBtn); }
        stop(true);
      });
      prevBtn.addEventListener('click', function () {
        if (AR.Bridge && AR.Bridge.haptic) { AR.Bridge.haptic('light', prevBtn); }
        prev();
      });
      nextBtn.addEventListener('click', function () {
        if (AR.Bridge && AR.Bridge.haptic) { AR.Bridge.haptic('light', nextBtn); }
        next();
      });
    }
    if (created || !dom || dom.root !== root) {
      dom = {
        root: root,
        top: root.querySelector('.sp-top'),
        bot: root.querySelector('.sp-bottom'),
        left: root.querySelector('.sp-left'),
        right: root.querySelector('.sp-right'),
        ring: root.querySelector('.sp-ring'),
        card: root.querySelector('.sp-card'),
        stepLabel: root.querySelector('#spStepLabel'),
        title: root.querySelector('#spTitle'),
        body: root.querySelector('#spBody'),
        dots: root.querySelector('#spDots'),
        prev: root.querySelector('#spPrev'),
        next: root.querySelector('#spNext')
      };
      initCompositedStyles(dom);
      resetLayoutCache();
    }
    return root;
  }

  function clamp(v, lo, hi) {
    if (v < lo) { return lo; }
    if (v > hi) { return hi; }
    return v;
  }

  function viewportSize() {
    var docEl = document.documentElement;
    var vw = (docEl && docEl.clientWidth) || window.innerWidth || 360;
    var vh = (docEl && docEl.clientHeight) || window.innerHeight || 640;
    return { w: vw, h: vh };
  }

  function layoutCurrent() {
    if (!active) { return; }
    var root = ensureDom();
    if (!root || root.hidden || !dom || !dom.card) { return; }
    var step = steps[idx];
    if (!step) { return; }
    if (!layoutCache) { resetLayoutCache(); }

    /* ── 阶段 1：集中完成全部 DOM 读取（此阶段零写入，彻底消除读写交错） ── */
    var vp = viewportSize();
    var vw = vp.w;
    var vh = vp.h;
    var target = step.resolveTarget ? step.resolveTarget() : null;
    var rawRect = target ? target.getBoundingClientRect() : null;
    var cardH = dom.card.offsetHeight || 196;

    /* ── 阶段 2：纯数学计算（不碰 DOM） ── */
    var rect = null;
    if (rawRect && rawRect.width > 8 && rawRect.height > 8) {
      var pad = 6;
      var l = clamp(Math.floor(rawRect.left - pad), 4, vw - 24);
      var t = clamp(Math.floor(rawRect.top - pad), 4, vh - 24);
      var ri = clamp(Math.ceil(rawRect.right + pad), l + 20, vw - 4);
      var b = clamp(Math.ceil(rawRect.bottom + pad), t + 20, vh - 4);
      // 防止高亮区域占满全屏把气泡挤出视口，高度超过 58% 时裁切展示上半核心区域
      if ((b - t) > vh * 0.56) {
        b = Math.round(t + vh * 0.50);
      }
      rect = { left: l, top: t, right: ri, bottom: b, width: ri - l, height: b - t };
    }

    var hasRect = !!rect;
    var topTf, botTf, leftTf, rightTf, ringTf;
    if (hasRect) {
      var syTop = Math.max(0, rect.top / vh);
      var syBot = Math.max(0, (vh - rect.bottom) / vh);
      var sxLeft = Math.max(0, rect.left / vw);
      var sxRight = Math.max(0, (vw - rect.right) / vw);
      var syMid = Math.max(0, rect.height / vh);
      topTf = 'translate3d(0,0,0) scale(1,' + syTop + ')';
      botTf = 'translate3d(0,' + rect.bottom + 'px,0) scale(1,' + syBot + ')';
      leftTf = 'translate3d(0,' + rect.top + 'px,0) scale(' + sxLeft + ',' + syMid + ')';
      rightTf = 'translate3d(' + rect.right + 'px,' + rect.top + 'px,0) scale(' + sxRight + ',' + syMid + ')';
      ringTf = 'translate3d(' + rect.left + 'px,' + rect.top + 'px,0)';
    } else {
      topTf = 'translate3d(0,0,0) scale(1,1)';
    }

    // 计算气泡卡片位置（优先放高亮区下方，放不下放上方，仍放不下居中悬浮）
    var cardW = Math.min(360, vw - 24);
    var needWidthUpdate = (layoutCache.cardW !== cardW);
    var margin = 12;
    var cardLeft = Math.round((vw - cardW) / 2);
    var cardTop = Math.round((vh - cardH) / 2);

    if (hasRect) {
      var idealLeft = Math.round(rect.left + (rect.width - cardW) / 2);
      cardLeft = clamp(idealLeft, margin, Math.max(margin, vw - cardW - margin));
      var spaceBelow = vh - rect.bottom - margin;
      var spaceAbove = rect.top - margin;
      if (spaceBelow >= cardH + 10) {
        cardTop = rect.bottom + 12;
      } else if (spaceAbove >= cardH + 10) {
        cardTop = rect.top - cardH - 12;
      } else {
        cardTop = clamp(vh - cardH - 16, margin, Math.max(margin, vh - cardH - margin));
      }
    }
    var cardTf = 'translate3d(' + cardLeft + 'px,' + cardTop + 'px,0)';

    /* ── 阶段 3：集中写入合成器属性（全走 transform: translate3d，无回流） ── */
    if (layoutCache.hasRect !== hasRect) {
      layoutCache.hasRect = hasRect;
      dom.bot.hidden = !hasRect;
      dom.left.hidden = !hasRect;
      dom.right.hidden = !hasRect;
      dom.ring.hidden = !hasRect;
    }

    if (layoutCache.topTf !== topTf) {
      layoutCache.topTf = topTf;
      dom.top.style.transform = topTf;
    }
    if (hasRect) {
      if (layoutCache.botTf !== botTf) {
        layoutCache.botTf = botTf;
        dom.bot.style.transform = botTf;
      }
      if (layoutCache.leftTf !== leftTf) {
        layoutCache.leftTf = leftTf;
        dom.left.style.transform = leftTf;
      }
      if (layoutCache.rightTf !== rightTf) {
        layoutCache.rightTf = rightTf;
        dom.right.style.transform = rightTf;
      }
      if (layoutCache.ringW !== rect.width) {
        layoutCache.ringW = rect.width;
        dom.ring.style.width = rect.width + 'px';
      }
      if (layoutCache.ringH !== rect.height) {
        layoutCache.ringH = rect.height;
        dom.ring.style.height = rect.height + 'px';
      }
      if (layoutCache.ringTf !== ringTf) {
        layoutCache.ringTf = ringTf;
        dom.ring.style.transform = ringTf;
      }
    }

    if (needWidthUpdate) {
      layoutCache.cardW = cardW;
      dom.card.style.width = cardW + 'px';
    }
    if (layoutCache.cardTf !== cardTf) {
      layoutCache.cardTf = cardTf;
      dom.card.style.transform = cardTf;
    }

    // 若视口宽度变化导致卡片换宽，延迟到下一帧再重测折行高度，绝不在本帧强制同步回流
    if (needWidthUpdate) {
      scheduleLayout();
    }
  }

  function scheduleLayout() {
    if (!active || rafId) { return; }
    rafId = requestAnimationFrame(function () {
      rafId = 0;
      layoutCurrent();
    });
  }

  function renderStep() {
    var root = ensureDom();
    if (!root || !dom) { return; }
    var step = steps[idx];
    if (!step) { stop(false); return; }

    if (step.view && AR.UI && AR.UI.show) {
      try { AR.UI.show(step.view); } catch (e) { }
    }
    if (step.beforeShow) {
      try { step.beforeShow(); } catch (e2) { }
    }

    if (dom.stepLabel) { dom.stepLabel.textContent = '界面导览 ' + (idx + 1) + ' / ' + steps.length; }
    if (dom.title) { dom.title.textContent = step.title; }
    if (dom.body) { dom.body.textContent = step.body; }

    if (dom.dots) {
      var dotsHtml = '';
      for (var i = 0; i < steps.length; i++) {
        dotsHtml += '<i class="' + (i === idx ? 'on' : '') + '"></i>';
      }
      dom.dots.innerHTML = dotsHtml;
    }

    if (dom.prev) { dom.prev.hidden = (idx <= 0); }
    if (dom.next) { dom.next.textContent = (idx >= steps.length - 1) ? '开始使用' : '下一步'; }

    // 在异步定位前先同步好卡片宽度，让 layoutCurrent 读取 offsetHeight 时无需先写 width 再读
    var vp = viewportSize();
    var cardW = Math.min(360, vp.w - 24);
    if (dom.card && (!layoutCache || layoutCache.cardW !== cardW)) {
      dom.card.style.width = cardW + 'px';
      if (layoutCache) { layoutCache.cardW = cardW; }
    }

    root.hidden = false;

    // 切页与列表渲染完成后定位并滚动目标进视口
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
    if (followTimer) { clearTimeout(followTimer); followTimer = null; }
    settleTimer = setTimeout(function () {
      settleTimer = null;
      if (!active) { return; }
      var target = step.resolveTarget ? step.resolveTarget() : null;
      if (target && typeof target.scrollIntoView === 'function') {
        try { target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e3) { }
      }
      scheduleLayout();
      followTimer = setTimeout(function () {
        followTimer = null;
        scheduleLayout();
      }, 160);
    }, 90);
  }

  function onViewportChange() {
    scheduleLayout();
  }

  function onKeyDown(ev) {
    if (!active) { return; }
    var key = ev && ev.key;
    if (key === 'Escape') {
      ev.preventDefault();
      stop(true);
    } else if (key === 'ArrowRight' || key === 'Enter') {
      // 避免用户在高亮区域输入框里敲回车误触下一步
      var tag = ev.target && ev.target.tagName ? String(ev.target.tagName).toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') { return; }
      ev.preventDefault();
      next();
    } else if (key === 'ArrowLeft') {
      var tag2 = ev.target && ev.target.tagName ? String(ev.target.tagName).toUpperCase() : '';
      if (tag2 === 'INPUT' || tag2 === 'TEXTAREA') { return; }
      ev.preventDefault();
      prev();
    }
  }

  function bindGlobalListeners() {
    if (listenersBound) { return; }
    listenersBound = true;
    window.addEventListener('resize', onViewportChange, PASSIVE_CAPTURE);
    window.addEventListener('scroll', onViewportChange, PASSIVE_CAPTURE);
    window.addEventListener('orientationchange', onViewportChange, PASSIVE_CAPTURE);
    document.addEventListener('keydown', onKeyDown, true);
  }

  function unbindGlobalListeners() {
    if (!listenersBound) { return; }
    listenersBound = false;
    window.removeEventListener('resize', onViewportChange, PASSIVE_CAPTURE);
    window.removeEventListener('scroll', onViewportChange, PASSIVE_CAPTURE);
    window.removeEventListener('orientationchange', onViewportChange, PASSIVE_CAPTURE);
    document.removeEventListener('keydown', onKeyDown, true);
  }

  function start(opts) {
    opts = opts || {};
    var st = AR.Store && AR.Store.get ? AR.Store.get() : null;
    if (!opts.force && st && st.settings && st.settings.spotlightCompletedAt) {
      return false;
    }
    var root = ensureDom();
    if (!root) { return false; }
    try { prevFocus = document.activeElement; } catch (e) { prevFocus = null; }
    steps = buildSteps();
    if (!steps.length) { return false; }
    idx = 0;
    active = true;
    resetLayoutCache();
    bindGlobalListeners();
    renderStep();
    return true;
  }

  function next() {
    if (!active) { return; }
    if (idx >= steps.length - 1) {
      stop(false);
      return;
    }
    idx++;
    renderStep();
  }

  function prev() {
    if (!active) { return; }
    if (idx <= 0) { return; }
    idx--;
    renderStep();
  }

  function stop(skipped) {
    if (!active) { return; }
    active = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
    if (followTimer) { clearTimeout(followTimer); followTimer = null; }
    unbindGlobalListeners();

    var root = $('spotlight');
    if (root) { root.hidden = true; }

    try {
      var st = AR.Store && AR.Store.get ? AR.Store.get() : null;
      if (st && st.settings) {
        st.settings.spotlightCompletedAt = new Date().toISOString();
        AR.Store.save(true);
      }
    } catch (e) { }

    if (!skipped && AR.UI && AR.UI.show) {
      try { AR.UI.show('today'); } catch (e2) { }
      if (AR.UI.toast) { AR.UI.toast('导览完成，可在「关于与帮助 → 更多功能」探索更多'); }
    }
    if (prevFocus && typeof prevFocus.focus === 'function') {
      try { prevFocus.focus(); } catch (e3) { }
    }
    prevFocus = null;
  }

  function isActive() {
    return active;
  }

  function handleBack() {
    if (!active) { return false; }
    var root = $('spotlight');
    if (!root || root.hidden) {
      active = false;
      unbindGlobalListeners();
      return false;
    }
    if (idx > 0) {
      prev();
    } else {
      stop(true);
    }
    return true;
  }

  AR.Spotlight = {
    start: start,
    next: next,
    prev: prev,
    stop: stop,
    isActive: isActive,
    handleBack: handleBack
  };
})();
