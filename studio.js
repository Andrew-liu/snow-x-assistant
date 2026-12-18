// 创作者收益预估(独立开关,默认开启):
// 1. 零额外请求:复用 inject.js 克隆的 X 页面自带 GraphQL 响应(accountOverviewDailyQuery / contentPageQuery),
//    仅在包含特定字段时解析,对日常刷时间线零性能开销;
// 2. 在 /i/jf/creators/original_content_rewards 只读扫描实发记录与下次发放日;
// 3. 数据仅存本地 chrome.storage.local (sxa_studio),在创作者后台页顶部展示轻量个人 RPM 校准条。
(() => {
  "use strict";
  const P = window.SnowXParse;
  const C = window.SnowXCommon;
  const I = window.SnowXI18n;
  const B = window.SnowXBadge;
  const S = window.SnowXStudio;
  if (!P || !C || !I || !B || !S) return;

  const T = (k, v) => I.t(k, v);
  const E = (tag, cls, text) => B.el(tag, cls, text);
  const SOURCE = "snow-x-assistant";
  const STUDIO_KEY = "sxa_studio";
  const REWARDS_PATH_RE = /^\/i\/jf\/creators\/original_content_rewards(?:\/|$)/;
  const ANALYTICS_PATH_RE = /^\/i\/account_analytics(?:\/(?:content)?)?(?:\/|$)/;

  let settings = P.mergeSettings();
  let studioData = S.emptyStudioData();
  let saveQueue = Promise.resolve();
  let rewardsTimer = null;
  let lastRewardsSig = "";
  let barEl = null;
  let lastPath = location.pathname;

  function isRewardsPage() { return REWARDS_PATH_RE.test(location.pathname || ""); }
  function isAnalyticsPage() { return ANALYTICS_PATH_RE.test(location.pathname || ""); }
  function isStudioPage() { return isRewardsPage() || isAnalyticsPage(); }

  function syncTheme() {
    const dark = C.themeIsDark(settings);
    if (dark === null) return;
    const theme = dark ? "dark" : "light";
    if (document.documentElement.dataset.sxaTheme !== theme) document.documentElement.dataset.sxaTheme = theme;
  }

  function loadStudioData() {
    return new Promise((resolve) => {
      if (!C.storage) { resolve(studioData); return; }
      try {
        C.storage.get(STUDIO_KEY, (r) => {
          studioData = S.mergeStudioData(r && r[STUDIO_KEY], null);
          resolve(studioData);
        });
      } catch (_) { resolve(studioData); }
    });
  }

  function commitUpdate(update) {
    if (!update) return;
    saveQueue = saveQueue.then(async () => {
      await loadStudioData();
      studioData = S.mergeStudioData(studioData, update);
      if (C.storage) {
        await new Promise((ok) => {
          try { C.storage.set({ [STUDIO_KEY]: studioData }, () => ok()); } catch (_) { ok(); }
        });
      }
      renderBar();
    }).catch(() => {});
  }

  // ---------- 1. 被动监听 GraphQL 响应 (零额外请求) ----------
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.source !== SOURCE) return;
    const body = e.data.body;
    if (typeof body !== "string" || body.length < 40) return;
    const hasOverview = body.includes('"current_time_series"') || body.includes('"verified_follower_count"');
    const hasContent = body.includes('"organic_metrics_total"');
    if (!hasOverview && !hasContent) return;
    let json = null;
    try { json = JSON.parse(body); } catch (_) { return; }
    const now = Date.now();
    if (hasOverview) {
      const ov = S.parseOverviewBody(json, now);
      if (ov) commitUpdate(ov);
    }
    if (hasContent) {
      const ct = S.parseContentBody(json, now);
      if (ct) commitUpdate(ct);
    }
  });

  // ---------- 2. 奖励页只读 DOM 扫描 ----------
  function extractMainLines() {
    const root = document.querySelector("main") || document.body;
    if (!root) return [];
    const lines = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || el.closest(".sxa-st-bar")) continue;
      const txt = (node.nodeValue || "").trim();
      if (txt) lines.push(txt);
    }
    return lines;
  }

  function scanRewardsPage() {
    if (!isRewardsPage()) return;
    const parsed = S.parseRewardsLines(extractMainLines(), Date.now());
    if (!parsed) return;
    const sig = JSON.stringify([parsed.enrolled, parsed.totalEarnedUsd, parsed.nextPayoutDate, parsed.payouts]);
    if (sig === lastRewardsSig) return;
    lastRewardsSig = sig;
    commitUpdate(parsed);
  }

  function scheduleRewardsScan() {
    if (!isRewardsPage()) return;
    clearTimeout(rewardsTimer);
    rewardsTimer = setTimeout(() => {
      rewardsTimer = null;
      scanRewardsPage();
    }, 600);
  }

  // ---------- 3. 后台页顶部轻量校准条 ----------
  function fmtUsd(n) {
    return Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function removeBar() {
    if (barEl) { barEl.remove(); barEl = null; }
  }

  function renderBar() {
    if (!settings.showRevenueEst || !isStudioPage()) { removeBar(); return; }
    const host = document.querySelector('main [data-testid="primaryColumn"]') || document.querySelector("main");
    if (!host) return;
    syncTheme();

    if (!barEl || !barEl.isConnected) {
      barEl = E("div", "sxa-st-bar");
      barEl.id = "sxa-st-bar";
      C.stopEvents(barEl, ["mousedown", "pointerdown"]);
    }
    if (barEl.parentElement !== host || host.firstElementChild !== barEl) {
      host.prepend(barEl);
    }

    const now = Date.now();
    const cal = S.calibrateRevenue(studioData, now);
    const elig = S.computeEligibility(studioData, now);
    const L = I.lang();

    barEl.replaceChildren();
    const left = E("div", "sxa-st-meta");
    left.append(E("span", "sxa-st-brand", T("rev.bar.brand")));

    const right = E("div", "sxa-st-acts");

    if (cal.calibrated) {
      left.append(E("span", "sxa-st-pill", T("rev.rpmRange", { lo: fmtUsd(cal.rpmLow), hi: fmtUsd(cal.rpmHigh) })));
      if (cal.estimatedLowUsd !== null && cal.estimatedHighUsd !== null) {
        left.append(E("span", "sxa-st-pill hi", T("rev.cycleEst", { lo: fmtUsd(cal.estimatedLowUsd), hi: fmtUsd(cal.estimatedHighUsd) })));
      }
      if (cal.projectedLowUsd !== null && cal.projectedHighUsd !== null) {
        left.append(E("span", "sxa-st-pill", T("rev.projShort", { lo: fmtUsd(cal.projectedLowUsd), hi: fmtUsd(cal.projectedHighUsd) })));
      }
      if (cal.replyImpressionShare !== null && cal.replyImpressionShare >= 0.15) {
        left.append(E("span", "sxa-st-pill warn", T("rev.replyBadge", { pct: Math.round(cal.replyImpressionShare * 100) })));
      }
    } else if (studioData.rewards && studioData.rewards.payouts && studioData.rewards.payouts.length > 0 && !studioData.daily.length) {
      left.append(E("span", "sxa-st-hint", T("rev.needOverview")));
      const link = E("a", "sxa-st-link", T("rev.goOverview"));
      link.href = "/i/account_analytics";
      right.append(link);
    } else if (studioData.daily.length > 0 && !(studioData.rewards && studioData.rewards.payouts && studioData.rewards.payouts.length > 0)) {
      const pct = Math.round(elig.viewsRatio * 100);
      left.append(E("span", "sxa-st-pill", T("rev.sprintCompact", {
        v: P.fmt(elig.verifiedViews90d, L),
        t: P.fmt(elig.verifiedViewsTarget, L),
        pct,
      })));
      if (!isRewardsPage()) {
        const link = E("a", "sxa-st-link", T("rev.goRewards"));
        link.href = "/i/jf/creators/original_content_rewards";
        right.append(link);
      } else {
        left.append(E("span", "sxa-st-hint", T("rev.noPayoutYet")));
      }
    } else {
      left.append(E("span", "sxa-st-hint", T("rev.syncTip")));
      if (!isAnalyticsPage()) {
        const link = E("a", "sxa-st-link", T("rev.goOverview"));
        link.href = "/i/account_analytics";
        right.append(link);
      }
    }

    barEl.append(left);
    if (right.childElementCount) barEl.append(right);
  }

  // ---------- 4. 轻量路由与 DOM 观察 ----------
  let routeQueued = false;
  function onRouteTick() {
    routeQueued = false;
    const cur = location.pathname;
    if (cur !== lastPath) {
      lastPath = cur;
      lastRewardsSig = "";
    }
    if (isRewardsPage()) scheduleRewardsScan();
    renderBar();
  }
  function queueRoute() {
    if (routeQueued) return;
    routeQueued = true;
    requestAnimationFrame(onRouteTick);
  }

  window.addEventListener("popstate", queueRoute);
  window.addEventListener("hashchange", queueRoute);

  new MutationObserver((muts) => {
    if (location.pathname !== lastPath) { queueRoute(); return; }
    if (!isStudioPage()) return;
    for (const m of muts) {
      if (m.target && m.target.nodeType === 1 && (m.target.id === "sxa-st-bar" || (barEl && barEl.contains(m.target)))) continue;
      if (isRewardsPage()) scheduleRewardsScan();
      if (settings.showRevenueEst && (!barEl || !barEl.isConnected)) queueRoute();
      return;
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  // 监听其它标签页/弹窗同步或清空 sxa_studio
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[STUDIO_KEY]) {
        studioData = S.mergeStudioData(changes[STUDIO_KEY].newValue, null);
        renderBar();
      }
    });
  }

  C.loadSettings((s) => {
    settings = s;
    C.applyLang(s);
    loadStudioData().then(() => {
      if (isRewardsPage()) scheduleRewardsScan();
      renderBar();
    });
  });
  C.onSettingsChange((s) => {
    settings = s;
    C.applyLang(s);
    renderBar();
  });
})();
