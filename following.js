// 互关清理(独立开关):只在你自己的 /<你>/following 页面生效。
// 工具栏吸顶插在“正在关注”tab 下方,勾选框放在左侧 52px 列,取关前弹确认框。
// 通过点击 X 页面自带的“正在关注 → 取消关注”按钮完成,不直接调用 X 接口。
// 兼容旧版 UserCell 与新版虚拟列表(main section ul > li[data-index]):
// 新版虚拟列表的 ResizeObserver/TanStack Virtual 会忽略 0px(display:none)导致反复按估算高度重测、
// 底部闪烁与连续触发分页限频;「仅未回关」模式改用纯 CSS 同步将互关行折叠为 1px(Math.round 后为稳定非零缓存),
// 保留 100% 原生用户行样式与自然向下滚动自动加载。
(() => {
  "use strict";
  const P = window.SnowXParse;
  const C = window.SnowXCommon;
  const I = window.SnowXI18n;
  const T = (k, v) => I.t(k, v);
  const SOURCE = "snow-x-assistant";
  const LOG_KEY = "sxa_unfollow_log";       // 最近一小时成功取关的时间戳,跨刷新、跨标签页共享
  const LIMIT = P.HOURLY_UNFOLLOW_LIMIT;    // 每小时最多取关人数,到量自动暂停
  const LEGACY_COL = '[data-testid="primaryColumn"]';
  const CELL_SEL = '[data-testid="UserCell"]';
  const FOLLOWS_YOU = '[data-testid="userFollowIndicator"]';
  const FOLLOWS_YOU_TEXT = /^(Follows you|关注了你|フォローされています)$/u;
  const NEW_FOLLOWS_YOU_CSS = 'a[href^="/"] + div.bg-fg-alpha-08';
  const UNFOLLOW_BTN = '[data-testid$="-unfollow"]';
  const CONFIRM_BTN = '[data-testid="confirmationSheetConfirm"]';
  const NEW_CONFIRM_BTN = '[role="dialog"][data-open] button[data-slot="xds-button"][class*="bg-btn-destructive"], [role="dialog"] button[data-slot="xds-button"][class*="bg-btn-destructive"]';
  const PROFILE_LINKS = [
    'a[data-testid="AppTabBar_Profile_Link"]',
    'a[data-testid="SideNav_AccountSwitcher_Button"]',
    'a[data-testid="DashButton_ProfileIcon_Link"]',
  ];
  // 新版 X 侧栏可能出现的一级保留路径,识别登录用户名时排除
  const NAV_RESERVED = new Set([
    "home", "explore", "notifications", "messages", "compose", "search", "settings", "i",
    "jobs", "lists", "communities", "bookmarks", "grok", "premium", "money", "history",
    "calls", "chat", "articles", "verified", "analytics", "ads", "business", "logout",
    "login", "tos", "privacy", "help", "about", "download",
  ]);
  const HOST_ATTR = "data-sxa-mc-host";
  const HIT_ATTR = "data-sxa-mc-hit";
  const ROW_ATTR = "data-sxa-mc-row";
  const NATIVE_ATTR = "data-sxa-mc-native";
  const PAGE_STYLE_ID = "sxa-mc-page-style";
  const HIT_W = 52;

  let settings = P.mergeSettings();
  let mounted = false;
  let listKind = null;            // "legacy" | "virtual" | null
  let mode = "oneway";            // oneway | all,默认只看未回关
  const selected = new Set();
  const done = new Set();         // 本次会话已取关
  const loadedUsers = new Map();  // handle -> { handle, mutual, order, index, y }
  let storeOwner = null;
  let nextOrder = 0;
  let running = false;
  let stopFlag = false;
  let phase = "normal";           // normal | progress | complete
  let progress = null;            // { done, total, log: [{h, ok}] }
  let result = null;              // { ok, fail, missing, stopped, paused }
  let ui = null;
  let timer = null;
  let unfollowLog = [];

  C.loadSettings((s) => { settings = s; C.applyLang(s); schedule(); });
  C.onSettingsChange((s) => { settings = s; C.applyLang(s); schedule(); });
  if (C.storage) {
    C.storage.get(LOG_KEY, (r) => { unfollowLog = P.unfollowQuota(r && r[LOG_KEY], Date.now()).recent; schedule(); });
    chrome.storage.onChanged.addListener((c, area) => {
      if (area === "local" && c[LOG_KEY]) { unfollowLog = P.unfollowQuota(c[LOG_KEY].newValue, Date.now()).recent; if (mounted) updateBar(); }
    });
  }

  const quota = () => P.unfollowQuota(unfollowLog, Date.now(), LIMIT);
  function recordUnfollow() {
    unfollowLog = quota().recent.concat(Date.now());
    if (C.storage) C.storage.set({ [LOG_KEY]: unfollowLog });
  }
  const minutesLeft = (ms) => Math.max(1, Math.ceil(ms / 60e3));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------- 页面与列表类型判断 ----------
  function findCol() {
    return document.querySelector(LEGACY_COL) || document.querySelector("main");
  }

  function loggedInHandle() {
    for (const sel of PROFILE_LINKS) {
      for (const a of document.querySelectorAll(sel)) {
        const h = P.profilePathToHandle(a.pathname);
        if (h) return h;
      }
    }
    // 新版 X 侧栏无 data-testid:从包含 /home 的主导航 nav 中找唯一的个人资料链接 /<handle>
    const navs = Array.from(document.querySelectorAll("nav")).filter((n) => !n.closest("main"));
    navs.sort((a, b) => (b.querySelector('a[href="/home"]') ? 1 : 0) - (a.querySelector('a[href="/home"]') ? 1 : 0));
    for (const nav of navs) {
      for (const a of nav.querySelectorAll('a[href^="/"]')) {
        const raw = (a.getAttribute("href") || "").split(/[?#]/)[0];
        if (!/^\/[A-Za-z0-9_]{1,15}\/?$/.test(raw)) continue;
        const h = P.profilePathToHandle(raw);
        if (h && !NAV_RESERVED.has(h)) return h;
      }
    }
    return null;
  }

  function onOwnFollowingPage() {
    const page = P.followingPageHandle(location.pathname);
    if (!page) return false;
    const me = loggedInHandle();
    return !!me && me === page; // 识别不到自己时宁可不启用
  }

  function findVirtualSection(col) {
    if (!col) return null;
    for (const sec of col.querySelectorAll("section")) {
      if (sec.querySelector("ul > li[data-index]")) return sec;
    }
    if (mounted && listKind === "virtual") {
      const marked = col.querySelector(`section[${NATIVE_ATTR}]`);
      if (marked && marked.querySelector("ul")) return marked;
    }
    return null;
  }

  function detectListKind() {
    const col = findCol();
    if (!col) return null;
    if (findVirtualSection(col)) return "virtual";
    if (col.matches(LEGACY_COL) && col.querySelector(CELL_SEL)) return "legacy";
    return null;
  }

  const isDark = () => C.themeIsDark(settings) === true;

  // ---------- 关注列表数据被动收集(SSR + GraphQL + DOM) ----------
  function syncStoreOwner() {
    const page = P.followingPageHandle(location.pathname);
    if (page !== storeOwner) {
      storeOwner = page;
      loadedUsers.clear();
      nextOrder = 0;
    }
    return page;
  }

  function upsertUser(u) {
    if (!u || !u.handle) return;
    const prev = loadedUsers.get(u.handle);
    if (prev) {
      if (typeof u.mutual === "boolean") prev.mutual = u.mutual;
      if (typeof u.index === "number" && Number.isFinite(u.index)) prev.index = u.index;
      if (typeof u.y === "number" && Number.isFinite(u.y)) prev.y = u.y;
    } else {
      loadedUsers.set(u.handle, {
        handle: u.handle,
        mutual: Boolean(u.mutual),
        order: nextOrder++,
        index: typeof u.index === "number" && Number.isFinite(u.index) ? u.index : null,
        y: typeof u.y === "number" && Number.isFinite(u.y) ? u.y : null,
      });
    }
  }

  function ingestFollowingBody(body) {
    if (typeof body !== "string" || !body.includes("following_timeline")) return;
    const owner = syncStoreOwner();
    if (!owner) return;
    let json;
    try { json = JSON.parse(body); } catch (_) { return; }
    const res = P.extractFollowing(json);
    if (!res.found) return;
    for (const u of res.users) {
      upsertUser({ handle: u.handle, mutual: u.followedBy });
      if (u.iFollow === false) done.add(u.handle);
    }
    if (mounted) schedule();
  }

  function readInitialFollowingScript(node) {
    if (!node || node.src) return;
    const text = node.textContent;
    if (!text || text.length > 30 * 1024 * 1024 || !text.includes("following_timeline")) return;
    for (const body of P.initialFollowingBodies(text)) ingestFollowingBody(body);
  }

  function scanInitialScripts() {
    for (const s of document.scripts) readInitialFollowingScript(s);
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.source !== SOURCE) return;
    ingestFollowingBody(e.data.body);
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scanInitialScripts, { once: true });
  else scanInitialScripts();

  // ---------- 用户行(兼容旧版 UserCell 与新版 li[data-index]) ----------
  function cellHandle(cell) {
    const freq = new Map();
    for (const a of cell.querySelectorAll('a[href^="/"]')) {
      const path = (a.getAttribute("href") || "").split(/[?#]/)[0];
      if (!/^\/@?[A-Za-z0-9_]{1,15}\/?$/.test(path)) continue;
      const h = P.profilePathToHandle(path);
      if (h) freq.set(h, (freq.get(h) || 0) + 1);
    }
    let best = null, n = 0;
    for (const [h, c] of freq) if (c > n) { best = h; n = c; }
    return best;
  }

  function virtualCardOf(li) {
    return li.querySelector(':scope > div[role="link"][data-href^="/"]') || li.querySelector('div[role="link"][data-href^="/"]');
  }

  function virtualHandle(li) {
    const card = virtualCardOf(li);
    const href = card && card.getAttribute("data-href");
    const h = href ? P.profilePathToHandle(href.split(/[?#]/)[0]) : null;
    return h || cellHandle(li);
  }

  function parseTranslateY(el) {
    const m = String(el && el.style && el.style.transform || "").match(/translateY\(\s*([-\d.]+)px\s*\)/);
    return m ? Number(m[1]) : null;
  }

  function followsYou(cell, handle) {
    if (cell.querySelector(FOLLOWS_YOU) || cell.querySelector(NEW_FOLLOWS_YOU_CSS)) return true;
    for (const el of cell.querySelectorAll("span, div")) {
      if (el.childElementCount > 0 || el.closest("button")) continue;
      if (FOLLOWS_YOU_TEXT.test((el.textContent || "").trim())) return true;
    }
    const u = window.__sxaUsers && window.__sxaUsers.get(handle);
    if (u && u.followedBy) return true;
    const rec = loadedUsers.get(handle);
    return !!(rec && rec.mutual);
  }

  function findUnfollowBtn(row) {
    if (!row) return null;
    const legacy = row.querySelector(UNFOLLOW_BTN);
    if (legacy) return legacy;
    for (const btn of row.querySelectorAll('button[aria-haspopup="dialog"]')) {
      if (!btn.closest(`[${HIT_ATTR}]`)) return btn;
    }
    return null;
  }

  function findConfirmBtn() {
    return document.querySelector(CONFIRM_BTN) || document.querySelector(NEW_CONFIRM_BTN);
  }

  const legacyCells = () => Array.from(document.querySelectorAll(`${LEGACY_COL} ${CELL_SEL}`));

  function virtualRows() {
    const col = findCol();
    const sec = findVirtualSection(col);
    if (!sec) return [];
    return Array.from(sec.querySelectorAll("ul > li[data-index]"));
  }

  function findLegacyCell(handle) {
    for (const c of legacyCells()) if (cellHandle(c) === handle) return c;
    return null;
  }

  function findVirtualRow(handle) {
    for (const li of virtualRows()) if (virtualHandle(li) === handle) return li;
    return null;
  }

  const stopAll = (el) => C.stopEvents(el, ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend", "keydown", "keyup"]);

  // 页面级样式:
  // - 旧版 UserCell:继续用 display:none 隐藏互关行;
  // - 新版虚拟列表(ul > li[data-index]):绝不使用 display:none / height:0(TanStack Virtual 会忽略 0px 导致反复重测与闪烁);
  //   改为纯 CSS 同步将互关行折叠为 1px(Math.round(1) === 1 被虚拟列表稳定缓存),保留 100% 原生行样式与自然滚动加载。
  function injectPageStyle() {
    if (document.getElementById(PAGE_STYLE_ID)) return;
    const st = document.createElement("style");
    st.id = PAGE_STYLE_ID;
    st.textContent = `
${LEGACY_COL} :has(> ${CELL_SEL}){padding-left:${HIT_W}px!important;position:relative}
html[data-sxa-mc-kind="virtual"] main section[${NATIVE_ATTR}] ul > li[data-index] > div[role="link"]{padding-left:${HIT_W}px!important;position:relative}
:root{--sxa-cb-border:rgba(0,0,0,.22);--sxa-cb-on:rgba(0,0,0,.88);--sxa-cb-glow:rgba(0,0,0,.08)}
html[data-sxa-theme="dark"]{--sxa-cb-border:rgba(255,255,255,.22);--sxa-cb-on:#818cf8;--sxa-cb-glow:rgba(99,102,241,.35)}
[${HIT_ATTR}]{position:absolute;left:0;top:12px;width:${HIT_W}px;height:40px;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:2;-webkit-tap-highlight-color:transparent}
[${HIT_ATTR}] input{position:absolute;opacity:0;width:1px;height:1px;margin:0;pointer-events:none}
[${HIT_ATTR}] i{width:20px;height:20px;box-sizing:border-box;border-radius:5px;border:1.5px solid var(--sxa-cb-border);display:flex;align-items:center;justify-content:center;font:700 12px/1 sans-serif;font-style:normal;color:transparent;transition:all .15s cubic-bezier(.34,1.56,.64,1);pointer-events:none}
[${HIT_ATTR}]:hover i{border-color:var(--sxa-cb-on)}
[${HIT_ATTR}][aria-checked="true"] i{background:var(--sxa-cb-on);border-color:var(--sxa-cb-on);color:#fff;box-shadow:0 0 18px var(--sxa-cb-glow)}
[${HIT_ATTR}][aria-disabled="true"]{cursor:not-allowed;opacity:.35}
[${HIT_ATTR}]:focus-visible{outline:2px solid #1d9bf0;outline-offset:-4px;border-radius:8px}
html[data-sxa-mc-kind="legacy"][data-sxa-mc-filter="oneway"] [${ROW_ATTR}="mutual"]{display:none!important}
html[data-sxa-mc-kind="legacy"][data-sxa-mc-filter="oneway"] ${LEGACY_COL} :not(section):not(${LEGACY_COL}):has(> ${CELL_SEL}:only-child ${FOLLOWS_YOU}){display:none!important}
html[data-sxa-mc-kind="legacy"][data-sxa-mc-filter="oneway"] ${LEGACY_COL} :has(> [${HIT_ATTR}] + ${CELL_SEL} ${FOLLOWS_YOU}){display:none!important}
html[data-sxa-mc-kind="virtual"][data-sxa-mc-filter="oneway"] main section[${NATIVE_ATTR}] ul > li[data-index][${ROW_ATTR}="mutual"],
html[data-sxa-mc-kind="virtual"][data-sxa-mc-filter="oneway"] main section[${NATIVE_ATTR}] ul > li[data-index]:has(${NEW_FOLLOWS_YOU_CSS}){height:1px!important;min-height:0!important;max-height:1px!important;overflow:hidden!important;visibility:hidden!important;pointer-events:none!important;margin:0!important;padding:0!important}
[${ROW_ATTR}="done"] > ${CELL_SEL}, li[${ROW_ATTR}="done"] > div[role="link"]{opacity:.4}
`;
    (document.head || document.documentElement).append(st);
  }

  function setAttrIf(el, k, v) {
    if (el.getAttribute(k) !== v) el.setAttribute(k, v);
  }

  function ensureCheckbox(container, beforeNode, handle) {
    if (!container) return;
    let hit = container.querySelector(`:scope > [${HIT_ATTR}]`);
    if (!hit) {
      hit = document.createElement("label");
      hit.setAttribute(HIT_ATTR, "");
      hit.setAttribute("role", "checkbox");
      hit.tabIndex = 0;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.tabIndex = -1;
      hit.append(input, document.createElement("i"));
      const toggle = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const h = hit.dataset.handle;
        if (!h || running || done.has(h)) return;
        if (selected.has(h)) selected.delete(h); else selected.add(h);
        refresh();
      };
      for (const ev of ["pointerdown", "mousedown", "mouseup", "pointerup"]) hit.addEventListener(ev, (e) => { e.stopPropagation(); }, true);
      hit.addEventListener("click", toggle, true);
      hit.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") toggle(e); });
      if (beforeNode) container.insertBefore(hit, beforeNode);
      else container.prepend(hit);
    }
    if (hit.dataset.handle !== handle) hit.dataset.handle = handle;
    const on = selected.has(handle);
    const mark = on ? "✓" : "";
    const icon = hit.querySelector("i");
    if (icon.textContent !== mark) icon.textContent = mark;
    if (hit.firstElementChild.checked !== on) hit.firstElementChild.checked = on;
    setAttrIf(hit, "aria-checked", String(on));
    setAttrIf(hit, "aria-label", T("mc.select", { h: handle }));
    setAttrIf(hit, "aria-disabled", String(running || done.has(handle)));
  }

  function decorateVirtualRow(li) {
    const handle = virtualHandle(li);
    const card = virtualCardOf(li);
    if (!handle || !card) return;
    const idx = Number(li.getAttribute("data-index"));
    const y = parseTranslateY(li);
    const mutual = followsYou(li, handle);
    upsertUser({ handle, mutual, index: Number.isFinite(idx) ? idx : null, y });
    if (!findUnfollowBtn(li)) done.add(handle);
    setAttrIf(li, ROW_ATTR, done.has(handle) ? "done" : mutual ? "mutual" : "oneway");
    ensureCheckbox(card, card.firstChild, handle);
  }

  function decorateCells() {
    if (listKind === "virtual") {
      const col = findCol();
      const sec = findVirtualSection(col);
      if (sec && sec.getAttribute(NATIVE_ATTR) !== "1") sec.setAttribute(NATIVE_ATTR, "1");
      for (const li of virtualRows()) decorateVirtualRow(li);
      let oneway = 0;
      for (const u of loadedUsers.values()) if (!u.mutual) oneway++;
      return { loaded: loadedUsers.size, oneway };
    }

    let loaded = 0, oneway = 0;
    for (const cell of legacyCells()) {
      const handle = cellHandle(cell);
      const row = cell.parentElement;
      if (!handle || !row) continue;
      loaded++;
      const mutual = followsYou(cell, handle);
      if (!mutual) oneway++;
      setAttrIf(row, ROW_ATTR, done.has(handle) ? "done" : mutual ? "mutual" : "oneway");
      ensureCheckbox(row, cell, handle);
    }
    return { loaded, oneway };
  }

  // ---------- 工具栏挂载位置(tab 横线下方、列表上方,吸顶) ----------
  function findTablist() {
    const col = findCol();
    return col ? col.querySelector('[role="tablist"]') : null;
  }

  function stickyStrip(tablist) {
    const col = findCol();
    let node = tablist, strip = tablist;
    for (let d = 0; d < 12 && node; d++) {
      const pos = getComputedStyle(node).position;
      if (pos === "sticky" || pos === "-webkit-sticky") strip = node;
      if (col && node.parentElement === col) break;
      node = node.parentElement;
    }
    return strip;
  }

  function insertHost(host) {
    const col = findCol();
    if (!col) return false;
    const tablist = findTablist();
    if (tablist) {
      let after = stickyStrip(tablist);
      let next = after.nextElementSibling;
      if (next === host) next = host.nextElementSibling;
      if (next && next.tagName !== "SECTION" && !next.querySelector(CELL_SEL) && next.getBoundingClientRect().height <= 8) after = next;
      after.after(host);
      return true;
    }
    const section = col.querySelector("section");
    if (section) section.before(host);
    else col.prepend(host);
    return true;
  }

  function hostPlaced(host) {
    const col = findCol();
    if (!col || !col.contains(host)) return false;
    const tablist = findTablist();
    if (!tablist) return true;
    const strip = stickyStrip(tablist);
    const prev = host.previousElementSibling;
    if (prev === strip) return true;
    return !!prev && prev.previousElementSibling === strip && !prev.querySelector(CELL_SEL) && prev.getBoundingClientRect().height <= 8;
  }

  function stickyTop() {
    const tablist = findTablist();
    if (!tablist) return 0;
    const strip = stickyStrip(tablist);
    const st = getComputedStyle(strip);
    const top = st.position.includes("sticky") ? parseFloat(st.top) || 0 : 0;
    return top + strip.offsetHeight;
  }

  function opaqueBg(nodes) {
    for (const n of nodes) {
      if (!n) continue;
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== "transparent" && c !== "rgba(0, 0, 0, 0)") return c;
    }
    return "";
  }

  // ---------- 工具栏 ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const tx = (k, v) => esc(T(k, Object.assign({ limit: LIMIT }, v)));
  const stat = (k, b) => tx(k).replace("{b}", b);
  const template = () => `
<style>
:host{all:initial;display:block;font-family:TwitterChirp,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased;
  --surface:rgba(255,255,255,.88);--border:rgba(0,0,0,.08);--pri:rgba(0,0,0,.88);--sec:rgba(0,0,0,.55);--dim:rgba(0,0,0,.35);
  --accent:#1a1a2e;--danger:#dc2626;--danger-glow:rgba(220,38,38,.22);--success:#059669;
  --btn-bg:rgba(0,0,0,.05);--btn-border:rgba(0,0,0,.08);--btn-hover:rgba(0,0,0,.08);--seg-bg:rgba(0,0,0,.05);--seg-on:rgba(0,0,0,.88);
  --badge-bg:rgba(0,0,0,.06);--glow:rgba(0,0,0,.03);--track:rgba(0,0,0,.08);--complete-bg:rgba(16,185,129,.1);--complete-border:rgba(5,150,105,.45);
  --overlay:rgba(0,0,0,.35);--panel:rgba(255,255,255,.96);--panel-border:rgba(0,0,0,.08);--panel-shadow:0 40px 80px rgba(0,0,0,.15);--icon-bg:rgba(220,38,38,.1);
  --danger-bg:linear-gradient(135deg,#f43f3f,#e01d1d);--danger-border:rgba(220,38,38,.32)}
:host(.dark){--surface:rgba(18,18,32,.84);--border:rgba(255,255,255,.08);--pri:rgba(255,255,255,.9);--sec:rgba(255,255,255,.55);--dim:rgba(255,255,255,.35);
  --accent:#818cf8;--danger:#ef4444;--danger-glow:rgba(239,68,68,.3);--success:#10b981;
  --btn-bg:rgba(255,255,255,.06);--btn-border:rgba(255,255,255,.08);--btn-hover:rgba(255,255,255,.1);--seg-bg:rgba(255,255,255,.06);--seg-on:rgba(129,140,248,.28);
  --badge-bg:rgba(255,255,255,.06);--glow:rgba(99,102,241,.1);--track:rgba(255,255,255,.07);--complete-bg:rgba(10,25,15,.6);--complete-border:rgba(16,185,129,.5);
  --overlay:rgba(0,0,0,.6);--panel:rgba(24,24,44,.94);--panel-border:rgba(255,255,255,.08);--panel-shadow:0 40px 80px rgba(0,0,0,.6);--icon-bg:rgba(239,68,68,.14);
  --danger-bg:linear-gradient(135deg,rgba(239,68,68,.75),rgba(220,38,38,.65));--danger-border:rgba(239,68,68,.25)}
*{box-sizing:border-box}
.bar{position:relative;display:flex;flex-direction:column;gap:12px;padding:14px 16px;background:var(--surface);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border-bottom:1px solid var(--border);color:var(--pri);overflow:hidden}
.bar::before{content:"";position:absolute;top:-30px;right:-20px;width:120px;height:120px;border-radius:50%;background:radial-gradient(circle,var(--glow),transparent 70%);pointer-events:none}
.head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.title{display:flex;align-items:center;gap:6px;font-size:14px;font-weight:700;letter-spacing:-.01em}
.badge{font-size:10px;font-weight:500;color:var(--dim);background:var(--badge-bg);padding:2px 7px;border-radius:100px}
.stats{display:flex;gap:14px;font-size:11px;flex-shrink:0;color:var(--sec);white-space:nowrap}
.stats b{font-weight:600;color:var(--pri)} .stats b.accent{color:var(--accent)} .stats b.danger{color:var(--danger)} .stats b.ok{color:var(--success)}
.actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.seg{display:flex;gap:2px;background:var(--seg-bg);border-radius:10px;padding:2px}
.seg button{border:none;padding:7px 14px;border-radius:8px;font:500 12px/1 inherit;font-family:inherit;color:var(--sec);background:transparent;cursor:pointer;transition:all .2s;white-space:nowrap}
.seg button.on{background:var(--seg-on);color:#fff;font-weight:600}
.spacer{flex:1}
.btn{border:1px solid var(--btn-border);border-radius:8px;background:var(--btn-bg);color:var(--sec);font:500 12px/1 inherit;font-family:inherit;padding:7px 14px;cursor:pointer;transition:all .15s;white-space:nowrap}
.btn:hover:not(:disabled){background:var(--btn-hover);color:var(--pri)}
.btn:disabled,.seg button:disabled{opacity:.4;cursor:not-allowed}
.btn:focus-visible,.seg button:focus-visible{outline:2px solid #1d9bf0;outline-offset:2px}
.btn-danger{border-color:var(--danger-border);background:var(--danger-bg);color:#fff;font-weight:600;box-shadow:0 4px 16px var(--danger-glow)}
.btn-danger:hover:not(:disabled){background:var(--danger-bg);color:#fff;filter:brightness(1.05)}
.tip{display:flex;align-items:center;gap:8px;font-size:11px;min-height:16px}
.status{color:var(--dim)} .warn{color:var(--danger)}
.prog{display:none;flex-direction:column;gap:8px} .prog.show{display:flex}
.prog-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--sec)}
.prog-head .btn{padding:4px 10px;font-size:11px}
.track{height:4px;background:var(--track);border-radius:2px;overflow:hidden}
.fill{position:relative;height:100%;width:0;background:linear-gradient(90deg,rgba(239,68,68,.5),rgba(239,68,68,.85),rgba(248,113,113,.95));border-radius:2px;transition:width .3s ease-out}
.log{display:flex;flex-wrap:wrap;gap:8px;font:11px/1.4 ui-monospace,"SF Mono",Consolas,monospace;color:var(--dim)}
.log .ok{color:rgba(16,185,129,.85)} .log .fail{color:rgba(239,68,68,.85)}
.done{display:none;align-items:center;gap:12px;padding:10px 14px;background:var(--complete-bg);border-left:3px solid var(--complete-border);border-radius:0 8px 8px 0}
.done.show{display:flex}
.done-text{flex:1;font-size:12px;color:var(--sec)} .done-text b{color:var(--success);font-weight:600}
.overlay{display:none;position:fixed;inset:0;z-index:2147483646;background:var(--overlay);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);align-items:center;justify-content:center}
.overlay.show{display:flex}
.panel{width:360px;max-width:90vw;padding:24px;border-radius:20px;background:var(--panel);border:1px solid var(--panel-border);box-shadow:var(--panel-shadow);display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center;color:var(--pri);animation:pop .2s cubic-bezier(.16,1,.3,1)}
@keyframes pop{from{opacity:0;transform:scale(.9)}to{opacity:1;transform:none}}
.icon{width:48px;height:48px;border-radius:50%;background:var(--icon-bg);display:flex;align-items:center;justify-content:center;font-size:22px}
.p-title{font-size:15px;font-weight:700} .p-desc{font-size:13px;color:var(--sec)} .p-desc b{color:var(--danger)} .p-note{font-size:12px;color:var(--dim)}
.p-actions{display:flex;gap:8px;width:100%;margin-top:4px}
.p-actions .btn{flex:1;padding:10px;border-radius:10px;font-size:13px}
.p-actions .confirm{background:linear-gradient(135deg,#ef4444,#dc2626);border:none;color:#fff;font-weight:600}
@media (prefers-reduced-motion:reduce){.panel{animation:none}.fill{transition:none}}
</style>
<div class="overlay" data-r="overlay" role="dialog" aria-modal="true" aria-labelledby="sxa-p-title">
  <div class="panel">
    <div class="icon">⚠️</div>
    <div class="p-title" id="sxa-p-title">${tx("mc.confirmTitle")}</div>
    <div class="p-desc" data-r="desc"></div>
    <div class="p-note" data-r="note"></div>
    <div class="p-actions">
      <button class="btn" data-a="cancel">${tx("mc.cancel")}</button>
      <button class="btn confirm" data-a="confirm">${tx("mc.confirm")}</button>
    </div>
  </div>
</div>
<div class="bar" role="region" aria-label="${tx("mc.title")}">
  <div class="head">
    <div class="title">${tx("mc.title")}<span class="badge">SNOW X</span></div>
    <div class="stats">
      <span>${stat("mc.loaded", '<b data-r="loaded">0</b>')}</span>
      <span>${stat("mc.sel", '<b class="accent" data-r="sel">0</b>')}</span>
      <span>${stat("mc.oneway", '<b class="danger" data-r="oneway">0</b>')}</span>
      <span>${stat("mc.quota", '<b data-r="quota">0</b>')}</span>
      <span data-r="doneWrap" hidden>${stat("mc.done", '<b class="ok" data-r="doneN">0</b>')}</span>
    </div>
  </div>
  <div class="actions">
    <div class="seg">
      <button data-a="oneway">${tx("mc.onlyOneway")}</button>
      <button data-a="all">${tx("mc.all")}</button>
    </div>
    <div class="spacer"></div>
    <button class="btn" data-a="selAll">${tx("mc.selAll")}</button>
    <button class="btn" data-a="clear">${tx("mc.clear")}</button>
    <button class="btn btn-danger" data-a="go">${tx("mc.go")}</button>
  </div>
  <div class="tip">
    <span class="status" data-r="status" aria-live="polite"></span>
    <div class="spacer"></div>
    <span class="warn">${tx("mc.warn")}</span>
  </div>
  <div class="prog" data-r="prog">
    <div class="prog-head"><span data-r="progText">${tx("mc.progress")}</span><span><span data-r="progN">0 / 0</span> <button class="btn" data-a="stop">${tx("mc.stop")}</button></span></div>
    <div class="track"><div class="fill" data-r="fill"></div></div>
    <div class="log" data-r="log"></div>
  </div>
  <div class="done" data-r="done">
    <span>✅</span><span class="done-text" data-r="doneText"></span>
    <button class="btn" data-a="dismiss">${tx("mc.dismiss")}</button>
  </div>
</div>`;

  let mountedLang = null;
  function mount(kind) {
    mounted = true;
    listKind = kind;
    mountedLang = I.lang();
    injectPageStyle();
    document.documentElement.setAttribute("data-sxa-mc-kind", kind);
    document.documentElement.setAttribute("data-sxa-mc-filter", mode);
    const host = document.createElement("div");
    host.setAttribute(HOST_ATTR, "");
    host.style.cssText = "position:sticky;z-index:9;display:block";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = template();
    stopAll(host);
    const r = (k) => shadow.querySelector(`[data-r="${k}"]`);
    const a = (k) => shadow.querySelector(`[data-a="${k}"]`);
    ui = {
      host, shadow,
      loaded: r("loaded"), sel: r("sel"), oneway: r("oneway"), doneWrap: r("doneWrap"), doneN: r("doneN"), quota: r("quota"),
      status: r("status"), prog: r("prog"), progText: r("progText"), progN: r("progN"), fill: r("fill"), log: r("log"),
      done: r("done"), doneText: r("doneText"), overlay: r("overlay"), desc: r("desc"), note: r("note"),
      bOneway: a("oneway"), bAll: a("all"), selAll: a("selAll"), clear: a("clear"), go: a("go"), stop: a("stop"),
    };
    ui.bOneway.addEventListener("click", () => setMode("oneway"));
    ui.bAll.addEventListener("click", () => setMode("all"));
    ui.selAll.addEventListener("click", selectOneway);
    ui.clear.addEventListener("click", () => { selected.clear(); refresh(); });
    ui.go.addEventListener("click", askConfirm);
    ui.stop.addEventListener("click", () => { stopFlag = true; ui.stop.disabled = true; });
    a("dismiss").addEventListener("click", () => { phase = "normal"; result = null; refresh(); });
    a("cancel").addEventListener("click", () => closeDialog(false));
    a("confirm").addEventListener("click", () => closeDialog(true));
    ui.overlay.addEventListener("click", (e) => { if (e.target === ui.overlay) closeDialog(false); });
    shadow.addEventListener("keydown", (e) => { if (e.key === "Escape" && ui.overlay.classList.contains("show")) closeDialog(false); });
    insertHost(host);
    ui.clock = setInterval(() => { if (!running) updateBar(); }, 30e3);
    setStatus(T("mc.hint"));
  }

  function placeHost() {
    if (!ui) return;
    if (!hostPlaced(ui.host)) insertHost(ui.host);
    if (!ui.host.isConnected) return;
    const top = stickyTop() + "px";
    if (ui.host.style.top !== top) ui.host.style.top = top;
    const tablist = findTablist();
    const strip = tablist ? stickyStrip(tablist) : null;
    const bg = opaqueBg([strip, document.body, document.documentElement]);
    if (ui.host.style.background !== bg) ui.host.style.background = bg;
    ui.host.classList.toggle("dark", isDark());
  }

  function unmount() {
    mounted = false;
    listKind = null;
    stopFlag = true;
    if (ui) { clearInterval(ui.clock); ui.host.remove(); }
    ui = null;
    document.querySelectorAll(`[${HIT_ATTR}]`).forEach((n) => n.remove());
    document.querySelectorAll(`[${ROW_ATTR}]`).forEach((n) => n.removeAttribute(ROW_ATTR));
    document.querySelectorAll(`[${NATIVE_ATTR}]`).forEach((n) => n.removeAttribute(NATIVE_ATTR));
    document.getElementById(PAGE_STYLE_ID)?.remove();
    document.documentElement.removeAttribute("data-sxa-mc-filter");
    document.documentElement.removeAttribute("data-sxa-mc-kind");
    selected.clear();
    phase = "normal";
  }

  function setMode(m) {
    mode = m;
    document.documentElement.setAttribute("data-sxa-mc-filter", m);
    refresh();
  }

  function selectOneway() {
    if (listKind === "virtual") {
      for (const u of loadedUsers.values()) {
        if (!u.mutual && !done.has(u.handle)) selected.add(u.handle);
      }
      refresh();
      return;
    }
    for (const c of legacyCells()) {
      const h = cellHandle(c);
      if (h && c.parentElement && c.parentElement.getAttribute(ROW_ATTR) === "oneway") selected.add(h);
    }
    refresh();
  }

  function setStatus(text) { if (ui) ui.status.textContent = text; }
  const pending = () => [...selected].filter((h) => !done.has(h));

  // ---------- 确认弹窗 ----------
  let dialogResolve = null;
  function askConfirm() {
    const list = pending();
    const q = quota();
    if (!list.length || running || !q.left) return;
    const n = Math.min(list.length, q.left);
    ui.desc.replaceChildren(...I.parts("mc.desc", null, [Object.assign(document.createElement("b"), { textContent: String(n) })]));
    const sec = (settings.mutualDelayMs / 1000).toFixed(1);
    ui.note.textContent = list.length > q.left
      ? T("mc.noteOver", { left: q.left, sec })
      : T("mc.note", { sec });
    ui.overlay.classList.add("show");
    ui.shadow.querySelector('[data-a="cancel"]').focus();
    dialogResolve = (ok) => { if (ok) runBatch(); };
  }
  function closeDialog(ok) {
    if (!ui) return;
    ui.overlay.classList.remove("show");
    const fn = dialogResolve;
    dialogResolve = null;
    if (fn) fn(ok);
  }

  let lastCounts = { loaded: 0, oneway: 0 };
  function updateBar() {
    if (!ui) return;
    const sel = pending().length;
    ui.loaded.textContent = String(lastCounts.loaded);
    ui.sel.textContent = String(sel);
    ui.oneway.textContent = String(lastCounts.oneway);
    ui.doneN.textContent = String(done.size);
    ui.doneWrap.hidden = done.size === 0;
    ui.bOneway.classList.toggle("on", mode === "oneway");
    ui.bAll.classList.toggle("on", mode === "all");
    ui.bOneway.setAttribute("aria-pressed", String(mode === "oneway"));
    ui.bAll.setAttribute("aria-pressed", String(mode === "all"));
    for (const b of [ui.bOneway, ui.bAll, ui.selAll]) b.disabled = running;
    const q = quota();
    ui.quota.textContent = String(q.used);
    ui.quota.className = q.left ? "" : "danger";
    ui.clear.disabled = running || sel === 0;
    ui.go.disabled = running || sel === 0 || !q.left;
    ui.go.textContent = !q.left && !running
      ? T("mc.full", { limit: LIMIT, m: minutesLeft(q.resetInMs) })
      : sel ? T("mc.goN", { n: Math.min(sel, q.left) }) : T("mc.go");

    ui.prog.classList.toggle("show", phase === "progress");
    if (phase === "progress" && progress) {
      ui.progN.textContent = `${progress.done} / ${progress.total}`;
      ui.fill.style.width = `${progress.total ? (progress.done / progress.total) * 100 : 0}%`;
      ui.log.replaceChildren();
      progress.log.slice(-6).forEach((e, i) => {
        if (i) ui.log.append(" · ");
        ui.log.append(Object.assign(document.createElement("span"), { className: e.ok ? "ok" : "fail", textContent: `${e.ok ? "✓" : "✗"} @${e.h}` }));
      });
    }
    ui.done.classList.toggle("show", phase === "complete" && !!result);
    if (phase === "complete" && result) {
      const b = (n) => Object.assign(document.createElement("b"), { textContent: String(n) });
      const parts = I.parts("mc.resOk", null, [b(result.ok)]);
      if (result.fail) parts.push(...I.parts("mc.resFail", null, [b(result.fail)]));
      if (result.missing) parts.push(T("mc.resMissing", { n: result.missing }));
      if (result.stopped) parts.push(T("mc.resStopped"));
      if (result.paused) parts.push(T("mc.resPaused", { limit: LIMIT, m: minutesLeft(quota().resetInMs) }));
      ui.doneText.replaceChildren(...parts);
    }
  }

  function refresh() {
    if (!mounted) return;
    placeHost();
    lastCounts = decorateCells();
    updateBar();
  }

  // ---------- 批量取关 ----------
  async function waitFor(fn, timeout) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(120);
    }
    return null;
  }

  // 新版虚拟列表只渲染视口附近的行:按已记录的位置/序号把目标行滚入视口
  async function locateVirtualRow(handle) {
    let row = findVirtualRow(handle);
    if (row) return row;
    const col = findCol();
    const sec = findVirtualSection(col);
    const ul = sec && sec.querySelector("ul");
    if (!ul) return null;
    const rec = loadedUsers.get(handle);
    const ulTop = ul.getBoundingClientRect().top + window.scrollY;
    const ulH = ul.offsetHeight || parseFloat(ul.style.height) || 0;
    const total = Math.max(1, loadedUsers.size);
    const targetIdx = rec ? (rec.index != null ? rec.index : rec.order) : 0;
    const safeMaxY = targetIdx < total - 6
      ? Math.max(0, ulTop + ulH - window.innerHeight - 360)
      : Math.max(0, ulTop + ulH - window.innerHeight + 60);

    let estY = rec && rec.y != null
      ? ulTop + rec.y - 240
      : ulTop + (targetIdx / total) * ulH - 240;

    for (let step = 0; step < 6; step++) {
      if (stopFlag || !mounted) return null;
      window.scrollTo(0, Math.min(safeMaxY, Math.max(0, Math.round(estY))));
      await sleep(260);
      row = findVirtualRow(handle);
      if (row) return row;
      const mountedRows = virtualRows();
      if (!mountedRows.length) break;
      const idxs = mountedRows.map((l) => Number(l.getAttribute("data-index"))).filter(Number.isFinite);
      if (!idxs.length) break;
      const minI = Math.min(...idxs);
      const maxI = Math.max(...idxs);
      const midI = (minI + maxI) / 2;
      const diff = targetIdx - midI;
      if (Math.abs(diff) < 1) break;
      const curTop = parseTranslateY(mountedRows[0]);
      const curBot = parseTranslateY(mountedRows[mountedRows.length - 1]);
      const avgH = idxs.length > 1 && curTop != null && curBot != null && maxI > minI
        ? Math.max(20, Math.min(240, (curBot - curTop) / (maxI - minI)))
        : 80;
      estY = window.scrollY + diff * avgH;
    }
    return findVirtualRow(handle);
  }

  async function unfollowRow(row) {
    const b = findUnfollowBtn(row);
    if (!b) return "not-following";
    b.click();
    const confirmBtn = await waitFor(findConfirmBtn, 4000);
    if (!confirmBtn) return "no-confirm";
    confirmBtn.click();
    const ok = await waitFor(() => !row.isConnected || !findUnfollowBtn(row), 4000);
    return ok ? "ok" : "unconfirmed";
  }

  async function runBatch() {
    if (running) return;
    let list = pending().slice(0, quota().left);
    if (!list.length) return;
    if (listKind === "virtual") {
      list = list.slice().sort((a, b) => {
        const ra = loadedUsers.get(a), rb = loadedUsers.get(b);
        const ia = ra ? (ra.index != null ? ra.index : ra.order) : 1e9;
        const ib = rb ? (rb.index != null ? rb.index : rb.order) : 1e9;
        return ia - ib;
      });
    }
    running = true;
    stopFlag = false;
    ui.stop.disabled = false;
    phase = "progress";
    progress = { done: 0, total: list.length, log: [] };
    result = null;
    refresh();
    let ok = 0, fail = 0, missing = 0, paused = false;
    for (let i = 0; i < list.length; i++) {
      if (stopFlag || !mounted) break;
      if (!quota().left) { paused = true; break; }
      const h = list[i];
      ui.progText.textContent = T("mc.progressH", { h });
      const row = listKind === "virtual" ? await locateVirtualRow(h) : findLegacyCell(h);
      if (!row) { missing++; progress.done = i + 1; refresh(); continue; }
      row.scrollIntoView({ block: "center" });
      await sleep(300);
      const r = await unfollowRow(row);
      const good = r === "ok" || r === "not-following";
      if (r === "ok") recordUnfollow();
      if (good) { ok++; done.add(h); selected.delete(h); } else fail++;
      progress.done = i + 1;
      progress.log.push({ h, ok: good });
      refresh();
      if (i < list.length - 1) await sleep(settings.mutualDelayMs + Math.floor(Math.random() * 600));
    }
    running = false;
    if (!mounted) return;
    if (!quota().left && pending().length) paused = true;
    result = { ok, fail, missing, stopped: stopFlag, paused };
    phase = "complete";
    progress = null;
    const left = pending().length;
    setStatus(left ? T("mc.left", { n: left }) : T("mc.hint"));
    refresh();
  }

  // ---------- 调度 ----------
  function tick() {
    syncStoreOwner();
    const kind = settings.mutualEnabled && onOwnFollowingPage() ? detectListKind() : null;
    if (!kind) { if (mounted) unmount(); return; }
    if (mounted && !running && (mountedLang !== I.lang() || listKind !== kind)) unmount();
    if (!mounted) mount(kind);
    refresh();
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; tick(); }, 200);
  }

  function isOwnNode(node) {
    if (!node || node.nodeType !== 1) return false;
    return node.hasAttribute(HOST_ATTR) || node.hasAttribute(HIT_ATTR)
      || node.id === PAGE_STYLE_ID || node.id === "sxa-tip" || node.id === "sxa-hud"
      || node.classList.contains("sxa-badge");
  }

  new MutationObserver((muts) => {
    let relevant = false;
    const addedLis = [];
    for (const m of muts) {
      for (const n of m.removedNodes) {
        if (n.nodeName === "SCRIPT") readInitialFollowingScript(n);
      }
      if (mounted && listKind === "virtual") {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.tagName === "LI" && n.hasAttribute("data-index")) addedLis.push(n);
          else if (n.querySelectorAll) {
            const sub = n.querySelectorAll("li[data-index]");
            if (sub.length) addedLis.push(...sub);
          }
        }
      }
      if (relevant) continue;
      const t = m.target;
      if (t.nodeType === 1 && (isOwnNode(t) || t.closest(`[${HOST_ATTR}], [${HIT_ATTR}], .sxa-badge, #sxa-tip, #sxa-hud`))) continue;
      const changed = [...m.addedNodes, ...m.removedNodes];
      if (changed.length && changed.every(isOwnNode)) continue;
      relevant = true;
    }
    // 新挂载的虚拟列表行在浏览器绘制/ResizeObserver 之前同步打标与挂勾选框,避免二次测高闪烁
    if (addedLis.length) {
      for (const li of addedLis) decorateVirtualRow(li);
    }
    if (!relevant) return;
    if (!settings.mutualEnabled) return;
    if (!mounted && !onOwnFollowingPage()) return;
    schedule();
  }).observe(document.documentElement || document, { childList: true, subtree: true });
  window.addEventListener("popstate", schedule);
})();
