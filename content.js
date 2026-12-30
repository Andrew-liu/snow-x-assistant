// 统一标签:账号粉丝数 + 质量标签 + 单条推文流速,渲染在推文头部和用户列表里。
(() => {
  "use strict";
  const P = window.SnowXParse;
  const C = window.SnowXCommon;
  const I = window.SnowXI18n;
  const T = (k, v) => I.t(k, v);
  const LEGACY_HIST_KEY = "sxa_hist"; // 0.2.x 的粉丝记录,功能已移除,启动时清掉
  const DOM_KEY = "sxa_dom";          // 累计刷到过的各博主推文内容方向得分
  const SOURCE = "snow-x-assistant";
  const MAX_BODY = 30 * 1024 * 1024;
  const USERS_MAX = 5000;
  const TWEETS_MAX = 5000;
  const AUTHORS_MAX = 3000;
  const TWEETS_PER_AUTHOR = 200;

  // 都按最近使用淘汰:屏幕上正在用的条目每次渲染都会被读到,不会被挤掉
  const users = new P.LruMap(USERS_MAX);      // handle -> user
  const tweets = new P.LruMap(TWEETS_MAX);    // tweetId -> tweet(取浏览数最大的一次)
  const stats = P.createAuthorStats(AUTHORS_MAX, TWEETS_PER_AUTHOR); // 作者互动统计
  const domScores = new Map();                // handle -> { n: 命中总数, ts: 最后更新时间, s: { 方向key: 命中的推文条数 } }
  const domTweetSeen = new P.LruMap(TWEETS_MAX); // 已计入内容方向的推文 ID,避免重复累计
  let domDirty = false;
  let saveTimer = null;
  const AI = window.SnowXAiText;
  const aiCache = new P.LruMap(TWEETS_MAX);   // tweetId -> { key, res },正文不变就不重算
  let settings = null;
  let lastCustom = "";
  let settingsVer = 0;
  let msgCount = 0;
  const pending = [];
  // 渲染状态(提前声明,数据包和设置回调都会用到)
  let fullPass = false;   // 下一次渲染处理视口附近的全部元素
  let timer = null;
  let rafId = null;

  // 供 following.js 读取 GraphQL 里的关注关系
  window.__sxaUsers = users;

  // ---------- 设置 ----------
  function init() {
    added.push(document.documentElement); // 脚本晚于页面注入时,补扫一次已有节点
    C.loadSettings((s) => {
      settings = s;
      lastCustom = s.customDomains || "";
      syncLang();
      syncLayout();
      syncTheme(true);
      applyDebug();
      flush();
    });
    if (C.storage) {
      try { C.storage.remove(LEGACY_HIST_KEY); } catch (_) {}
      try {
        C.storage.get(DOM_KEY, (r) => {
          const saved = (r && r[DOM_KEY]) || {};
          for (const h in saved) {
            const row = saved[h];
            if (!Array.isArray(row) || !row[1] || typeof row[1] !== "object") continue;
            const cur = domScores.get(h);
            const s = Object.assign({}, row[1]);
            if (cur && cur.s) {
              for (const k in cur.s) s[k] = (s[k] || 0) + cur.s[k];
            }
            const n = Object.values(s).reduce((a, b) => a + b, 0);
            domScores.set(h, { ts: Math.max(Number(row[0]) || 0, cur ? cur.ts : 0), s, n });
          }
          if (settings) { fullPass = true; scheduleRender(); }
        });
      } catch (_) {}
    }
    C.onSettingsChange((s) => {
      const prevCustom = lastCustom;
      settings = s;
      lastCustom = s.customDomains || "";
      if (lastCustom !== prevCustom) rescoreCachedCustomDomains();
      settingsVer++;
      fullPass = true;
      if (!s.showDownload) document.querySelectorAll(".sxa-dl-wrap").forEach((b) => b.remove());
      else document.querySelectorAll(".sxa-dl").forEach((b) => { if (!b.dataset.state) b.title = T("dl.btn"); });
      if (!s.showViews || s.viewsPlacement !== "actionBar") {
        document.querySelectorAll(".sxa-bar-vw-wrap").forEach((b) => b.remove());
      }
      syncLang();
      syncLayout();
      syncTheme(true);
      applyDebug();
      scheduleRender();
    });
  }

  // 语言写到 html[data-sxa-lang],shield 主题左侧的固定文字靠它切换
  function syncLang() {
    const l = C.applyLang(settings);
    if (document.documentElement.dataset.sxaLang !== l) document.documentElement.dataset.sxaLang = l;
  }

  // 「单独一行」靠 CSS 在推文头部预留空间,布局模式写到 html[data-sxa-layout];
  // 一个标签功能都没开时不预留
  function syncLayout() {
    const badgeViews = settings.showViews && settings.viewsPlacement !== "actionBar";
    const on = settings.tagsEnabled || badgeViews || settings.showVelocity || settings.showAiText;
    if (on) {
      if (document.documentElement.dataset.sxaLayout !== settings.layout)
        document.documentElement.dataset.sxaLayout = settings.layout;
    } else delete document.documentElement.dataset.sxaLayout;
  }

  function flush() {
    while (pending.length) handleMessage(pending.shift());
    fullPass = true;
    render();
  }

  // ---------- 数据包 ----------
  function receiveBody(body) {
    if (typeof body !== "string" || body.length > MAX_BODY) return;
    msgCount++;
    if (!settings) { pending.push(body); return; }
    handleMessage(body);
    if (fullPass) scheduleRender();
  }

  // 当页面通过 SPA 缓存或外部干扰未触发 GraphQL 捕获时,向主世界 inject.js 批量读取 X 内存(Redux / React Fiber)里已加载的推文数据(零额外网络请求)
  const pageTweetAsked = new P.LruMap(2000); // id -> { n, at }
  const pageTweetQueue = new Set();
  let pageTweetTimer = null;

  function requestPageTweet(id) {
    if (!id || !/^\d{5,25}$/.test(id)) return;
    const now = Date.now();
    const prev = pageTweetAsked.peek(id);
    if (prev && (prev.n >= 3 || now - prev.at < 1500)) return;
    pageTweetAsked.set(id, { n: prev ? prev.n + 1 : 1, at: now });
    pageTweetQueue.add(id);
    if (pageTweetTimer) return;
    pageTweetTimer = setTimeout(() => {
      pageTweetTimer = null;
      if (!pageTweetQueue.size) return;
      const ids = [...pageTweetQueue].slice(0, 50);
      for (const x of ids) pageTweetQueue.delete(x);
      window.postMessage({ source: SOURCE, kind: "read-tweets", ids }, location.origin);
    }, 80);
  }

  function receivePageTweets(list) {
    if (!Array.isArray(list) || !list.length) return;
    const now = Date.now();
    const cleaned = [];
    for (const raw of list) {
      if (!raw || !raw.id) continue;
      const id = String(raw.id);
      cleaned.push({
        id,
        author: raw.author ? String(raw.author).toLowerCase() : "",
        views: Number(raw.views) || 0,
        likes: Number(raw.likes) || 0,
        retweets: Number(raw.retweets) || 0,
        replies: Number(raw.replies) || 0,
        quotes: Number(raw.quotes) || 0,
        bookmarks: Number(raw.bookmarks) || 0,
        createdAt: raw.createdAt || P.snowflakeTime(id) || null,
        text: typeof raw.text === "string" && raw.text ? raw.text : null,
        videos: Array.isArray(raw.videos) ? raw.videos : [],
        quotedId: raw.quotedId ? String(raw.quotedId) : null,
      });
    }
    if (!cleaned.length) return;
    ingestTweets(cleaned, now);
    fullPass = true;
    if (settings) scheduleRender();
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.source !== SOURCE) return;
    if (e.data.kind === "ready" || e.data.kind === "read-tweets") return;
    if (e.data.kind === "page-tweets") { receivePageTweets(e.data.tweets); return; }
    receiveBody(e.data.body);
  });
  window.postMessage({ source: SOURCE, kind: "ready" }, location.origin);

  // 直接打开详情/搜索页时,首屏可能只随 HTML 下发。新增脚本时文本可能只有第一块,
  // 在脚本执行并自移除时读取完整内容,仍在页面中的脚本等 HTML 解析完成后再读。
  const seenScriptLen = new WeakMap();
  function readInitialScript(node) {
    if (!node || node.src) return;
    const source = node.textContent;
    if (!source || source.length > MAX_BODY) return;
    if (seenScriptLen.get(node) === source.length) return;
    seenScriptLen.set(node, source.length);
    for (const body of P.initialTweetBodies(source)) receiveBody(body);
  }

  function readInitialData() {
    for (const script of document.scripts) readInitialScript(script);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", readInitialData, { once: true });
  else readInitialData();

  function doSaveDom() {
    saveTimer = null;
    if (!domDirty || !C.storage) return;
    domDirty = false;
    const rows = [...domScores.entries()].sort((a, b) => b[1].ts - a[1].ts).slice(0, AUTHORS_MAX);
    const obj = {};
    for (const [h, v] of rows) obj[h] = [v.ts, v.s];
    try { C.storage.set({ [DOM_KEY]: obj }); } catch (_) {}
  }
  function scheduleSaveDom() {
    if (!C.storage || saveTimer) return;
    saveTimer = setTimeout(doSaveDom, 20000);
  }
  function flushSaveDom() {
    if (saveTimer) { clearTimeout(saveTimer); doSaveDom(); }
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) flushSaveDom(); });
  window.addEventListener("pagehide", flushSaveDom);

  function recordTweetDomains(id, author, text, now) {
    if (!id || !author || !text || domTweetSeen.has(id)) return;
    domTweetSeen.set(id, 1);
    const keys = P.tweetDomains(text, settings ? settings.customDomains : "");
    if (!keys.length) return;
    const d = domScores.get(author) || { n: 0, ts: 0, s: {} };
    for (const k of keys) d.s[k] = (d.s[k] || 0) + 1;
    d.n += keys.length;
    d.ts = now || Date.now();
    domScores.set(author, d);
    domDirty = true;
    scheduleSaveDom();
  }

  // 用户修改自定义方向词典后,用当前页面已缓存的推文重算自定义方向得分,无需刷新即可生效
  function rescoreCachedCustomDomains() {
    for (const [, d] of domScores) {
      for (const k of Object.keys(d.s)) {
        if (k.startsWith("custom")) delete d.s[k];
      }
      d.n = Object.values(d.s).reduce((a, b) => a + b, 0);
    }
    if (!settings || !settings.customDomains) return;
    const now = Date.now();
    for (const tid of tweets.keys()) {
      const t = tweets.peek(tid);
      if (!t || !t.author || !t.text) continue;
      const keys = P.tweetDomains(t.text, settings.customDomains).filter((k) => k.startsWith("custom"));
      if (!keys.length) continue;
      const d = domScores.get(t.author) || { n: 0, ts: 0, s: {} };
      for (const k of keys) d.s[k] = (d.s[k] || 0) + 1;
      d.n += keys.length;
      d.ts = now;
      domScores.set(t.author, d);
    }
    domDirty = true;
    scheduleSaveDom();
  }

  function ingestTweets(ts, now) {
    for (const t of ts) {
      const old = tweets.peek(t.id);
      if (old && !t.author && old.author) t.author = old.author;
      if (old && !t.text && old.text) t.text = old.text; // 有的接口不带正文,保留之前拿到的
      if (old && !t.videos.length && old.videos && old.videos.length) t.videos = old.videos;
      if (old && !t.quotedId && old.quotedId) t.quotedId = old.quotedId;
      if (old && !t.createdAt && old.createdAt) t.createdAt = old.createdAt;
      if (!old || (old.fromDom && t.views > 0) || t.views >= old.views) tweets.set(t.id, t);
      else {
        if ((!old.videos || !old.videos.length) && t.videos && t.videos.length) old.videos = t.videos;
        if (!old.quotedId && t.quotedId) old.quotedId = t.quotedId;
        tweets.get(t.id);
      }
      stats.add(t);
      if (t.text) recordTweetDomains(t.id, t.author, t.text, now);
    }
  }

  function handleMessage(body) {
    let json;
    try { json = JSON.parse(body); } catch (_) { return; }
    const { users: us, tweets: ts } = P.extract(json);
    for (const u of us) {
      const old = users.peek(u.handle);
      // 有的接口不带关系字段或简介,别把已知数据覆盖掉
      if (old) {
        u.followedBy = u.followedBy || old.followedBy;
        u.iFollow = u.iFollow || old.iFollow;
        if (!u.bio && old.bio) u.bio = old.bio;
      }
      users.set(u.handle, u);
    }
    ingestTweets(ts, Date.now());
    if (us.length || ts.length) fullPass = true;
  }

  // ---------- DOM 辅助 ----------
  function handleOf(container) {
    for (const a of container.querySelectorAll('a[href^="/"]')) {
      const m = a.getAttribute("href").match(/^\/([A-Za-z0-9_]{1,15})$/);
      if (m && a.textContent.trim().startsWith("@")) return m[1].toLowerCase();
    }
    return null;
  }

  const statusIdOf = (a) => {
    const m = a && (a.getAttribute("href") || a.getAttribute("data-href") || "").match(/\/status\/(\d+)/);
    return m ? m[1] : null;
  };

  // 新版时间线和引用各有独立的 article,详情页主帖的永久链接在正文下方。
  function tweetIdFor(un, article) {
    const link = un.querySelector('a[href*="/status/"]');
    if (link) return statusIdOf(link);
    if (!article) return null;
    if (article.querySelector(HEAD_SEL) !== un) return null;
    const cardId = statusIdOf(article.parentElement);
    if (cardId) return cardId;
    for (const a of article.querySelectorAll('a[href^="/"][href*="/status/"]')) {
      if (a.closest("article") !== article || article.contains(a.closest('div[role="link"]'))) continue;
      if (a.querySelector("time") || a.hasAttribute("data-base-ui-tooltip-trigger") || a.pathname.endsWith("/analytics"))
        return statusIdOf(a);
    }
    return null;
  }

  const countIn = (el) => {
    const m = String((el && el.getAttribute("aria-label")) || "").match(/\d[\d,.\s\u00a0\u202f]*/);
    return m ? Number.parseInt(m[0].replace(/\D/g, ""), 10) || 0 : 0;
  };

  // GraphQL 没拿到时从页面已渲染的数字兜底(纯读 DOM,不发请求)
  function domTweet(article, id, author) {
    if (!article) return null;
    const own = (sel) => Array.from(article.querySelectorAll(sel)).find((n) => n.closest("article") === article);
    const analytics = own(`a[href*="/status/${id}/analytics"]`);
    const time = own(`a[href*="/status/${id}"] time`);
    const createdAt = time?.getAttribute("datetime") || P.snowflakeTime(id);
    if (!analytics || !createdAt) return null;
    // 详情页的分析链接没有精确数字,操作栏的无障碍文案仍包含完整浏览数。
    const group = own('[role="group"][aria-label]')?.getAttribute("aria-label") || "";
    const viewLabel = group.match(/(\d[\d,.\s]*)(?:次观看|次浏览|views?\b)/i);
    const views = countIn(analytics) || (viewLabel && Number(viewLabel[1].replace(/\D/g, "")));
    const action = (name) => own(`[data-engagement-action="${name}"] button`);
    const t = {
      id, author: author || "",
      views,
      likes: countIn(action("like") || own('button[data-testid="like"], button[data-testid="unlike"]')),
      retweets: countIn(action("retweet") || own('button[data-testid="retweet"], button[data-testid="unretweet"]')),
      replies: countIn(action("reply") || own('button[data-testid="reply"]')),
      quotes: 0,
      bookmarks: countIn(action("bookmark") || own('button[data-testid="bookmark"], button[data-testid="removeBookmark"]')),
      createdAt,
      fromDom: true,
    };
    return t.views ? t : null;
  }

  // GraphQL 没有正文时读页面上已渲染的正文(只取本条,跳过引用推文);表情图片取 alt
  function domText(article, un) {
    if (!article || article.querySelector(HEAD_SEL) !== un) return null;
    for (const n of article.querySelectorAll('[data-testid="tweetText"], div[lang][dir="auto"]')) {
      if (n.closest("article") !== article) continue;
      const quote = n.closest('div[role="link"]');
      if (quote && article.contains(quote)) continue;
      let s = "";
      const walker = document.createTreeWalker(n, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      for (let cur = walker.nextNode(); cur; cur = walker.nextNode()) {
        if (cur.nodeType === 3) s += cur.nodeValue;
        else if (cur.tagName === "IMG") s += cur.getAttribute("alt") || "";
        else if (cur.tagName === "BR") s += "\n";
      }
      s = s.trim();
      return s ? s.slice(0, 4000) : null;
    }
    return null;
  }

  const AI_SHORT = Object.freeze({ short: true });

  function aiFor(id, text) {
    if (!AI || !id || !text) return null;
    const key = text.length + ":" + text.slice(0, 48);
    const hit = aiCache.get(id);
    if (hit && hit.key === key) return hit.res || AI_SHORT;
    const res = AI.detect(text);
    aiCache.set(id, { key, res });
    return res || AI_SHORT;
  }

  // ---------- 标签构建 ----------
  function buildBadge(handle, tweet, compact, ai, tweetId) {
    const u = handle ? users.get(handle) : null;
    const d = handle ? domScores.get(handle) : null;
    const built = window.SnowXBadge.build({
      user: u, stat: handle ? stats.get(handle) : null, domScores: d ? d.s : null, tweet, ai, settings, now: Date.now(), compact,
    });
    if (!built) return null;
    const wrap = built.wrap;
    if (handle) wrap.dataset.sxaHandle = handle;
    const tid = tweet ? tweet.id : tweetId;
    if (tid) wrap.dataset.sxaTweet = tid;
    // 不让悬停事件冒泡给 X,避免触发 X 自带的资料悬浮卡
    C.stopEvents(wrap, ["mouseover", "mouseout", "pointerover", "pointerout", "mousemove", "pointermove"]);
    wrap.addEventListener("mouseenter", () => showTip(wrap));
    wrap.addEventListener("mouseleave", hideTip);
    return built;
  }

  function sigOf(handle, tweet, compact, ai) {
    const u = handle ? users.get(handle) : null;
    const s = handle ? stats.get(handle) : null;
    const d = handle ? domScores.get(handle) : null;
    const vt = tweet && settings.showVelocity ? P.velocityTag(tweet, Date.now(), settings) : null;
    return [
      u ? u.followers : "-", s ? s.views : 0, u ? u.followedBy : "", u ? u.iFollow : "", u && u.bio ? u.bio.length : 0, d ? d.n : 0,
      tweet ? tweet.id : "", tweet ? tweet.views : "", vt ? vt.text : "", ai ? (ai.short ? "s" : ai.score) : "", settingsVer, compact ? 1 : 0,
    ].join("|");
  }

  // ----- 推文头部 -----
  const placed = new WeakMap(); // User-Name 元素 -> { badge, sig }
  const roWatched = new Set();
  const rowRo = typeof ResizeObserver === "function" ? new ResizeObserver((entries) => {
    if (!settings || settings.layout === "inline") return;
    const checks = [];
    for (const en of entries) {
      const un = en.target;
      const rec = placed.get(un);
      if (!rec || !rec.badge.isConnected) { unwatchRow(un); continue; }
      if (rec.badge.classList.contains("sxa-below")) continue;
      if (rec.badge.childElementCount > 1) checks.push({ row: un, badge: rec.badge });
    }
    if (checks.length) window.SnowXBadge.trimAll(checks);
  }) : null;
  function watchRow(un) {
    if (!rowRo || roWatched.has(un)) return;
    roWatched.add(un);
    rowRo.observe(un);
  }
  function unwatchRow(un) {
    if (!rowRo || !roWatched.has(un)) return;
    roWatched.delete(un);
    rowRo.unobserve(un);
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { if (settings) { fullPass = true; scheduleRender(); } }).catch(() => {});
  }

  // 被替换的标签如果正挂着悬停卡,一起收起,免得卡片悬空
  function dropBadge(b) {
    if (tipFor === b) hideTip();
    b.remove();
  }

  function removePlaced(un) {
    unwatchRow(un);
    const rec = placed.get(un);
    if (!rec) return;
    dropBadge(rec.badge);
    placed.delete(un);
  }

  // 只做 DOM 写入;自动模式下需要量尺寸收起标签的返回给 render 统一处理
  function decorateTweet(un) {
    const article = un.closest("article");
    const q = un.closest('div[role="link"]');
    const inQuote = !!(q && article && (article.contains(q) || q.matches('[data-slot="embedded-tweet-frame"]')));
    const id = tweetIdFor(un, article);
    const isMainHead = !inQuote && article && article.querySelector(HEAD_SEL) === un;
    if (isMainHead) placeDownload(article, id);
    let tweet = id ? tweets.get(id) : null;
    const handle = handleOf(un) || tweet?.author;
    if (!tweet && id && (settings.showViews || settings.showVelocity)) {
      tweet = domTweet(article, id, handle);
      if (tweet) tweets.set(id, tweet);
    }
    if (id && (settings.showViews || settings.showVelocity) && (!tweet || !(tweet.views > 0))) {
      requestPageTweet(id);
    }
    if (isMainHead) placeViews(article, id, tweet, handle);
    const hasUser = settings.tagsEnabled && handle && users.has(handle);
    const hasViews = !!(settings.showViews && settings.viewsPlacement !== "actionBar" && tweet && tweet.views > 0);
    const hasVel = settings.showVelocity && tweet;
    let ai = null;
    const text = (tweet && tweet.text) || ((settings.showAiText || (settings.tagsEnabled && settings.tags.domain)) ? domText(article, un) : null);
    if (id && handle && text && !domTweetSeen.has(id)) recordTweetDomains(id, handle, text, Date.now());
    if (settings.showAiText && id) ai = aiFor(id, text);
    const hasAi = !!(ai && !ai.short && ai.score > 0);
    if (!hasUser && !hasViews && !hasVel && !hasAi) { removePlaced(un); return null; }

    const sig = sigOf(handle, tweet, false, ai);
    const rec = placed.get(un);
    if (rec && rec.badge.isConnected && rec.sig === sig) {
      if (settings.layout !== "inline" && !rec.badge.classList.contains("sxa-below") && rec.badge.childElementCount > 1) {
        watchRow(un);
        return { row: un, badge: rec.badge };
      }
      return null;
    }
    removePlaced(un);

    const built = buildBadge(handle, tweet, false, ai, id);
    if (!built) return null;
    un.append(built.wrap);
    placed.set(un, { badge: built.wrap, sig });
    // 单独一行:CSS 已在头部预留一行,标签绝对定位进去;引用推文里的头部不预留,退回自动模式
    if (settings.layout === "below" && !inQuote) { built.wrap.classList.add("sxa-below"); return null; }
    if (settings.layout === "inline") return null;
    watchRow(un);
    return { row: un, badge: built.wrap };
  }

  // ----- 关注 / 粉丝列表里的用户行 -----
  function decorateCell(cell) {
    if (!settings.tagsEnabled) { cell.querySelectorAll(".sxa-badge").forEach(dropBadge); return; }
    const handle = handleOf(cell);
    if (!handle || !users.has(handle)) return;
    const compact = !!cell.closest('[data-testid="sidebarColumn"]');
    const sig = sigOf(handle, null, compact);
    const old = cell.querySelector(".sxa-badge");
    if (old && old.dataset.sxaHandle === handle && old.dataset.sxaSig === sig) return;
    if (old) dropBadge(old);
    const nameBlock = cell.querySelector('[dir="ltr"]')?.closest("div");
    const anchor = nameBlock && nameBlock.parentElement;
    if (!anchor) return;
    const built = buildBadge(handle, null, compact);
    if (!built) return;
    built.wrap.dataset.sxaSig = sig;
    anchor.append(built.wrap);
  }

  function cleanup() {
    for (const un of [...roWatched]) unwatchRow(un);
    document.querySelectorAll(".sxa-badge, .sxa-bar-vw-wrap").forEach((b) => b.remove());
    hideTip();
  }

  // 自动模式跟随 X 的页面主题,显式设置优先。
  let themeSynced = false;
  let themeWatching = false;
  function syncTheme(force) {
    if (!themeWatching) {
      themeWatching = true;
      C.watchPageTheme(() => {
        if (settings && settings.theme === "auto") syncTheme(true);
      });
    }
    if (!force && themeSynced && document.documentElement.dataset.sxaTheme) return;
    const dark = C.themeIsDark(settings);
    if (dark === null) return;
    themeSynced = true;
    const theme = dark ? "dark" : "light";
    if (document.documentElement.dataset.sxaTheme !== theme) {
      document.documentElement.dataset.sxaTheme = theme;
      barMetricsCache.clear();
      document.querySelectorAll(".sxa-bar-vw-wrap").forEach((w) => {
        delete w.dataset.sxaBvwStyled;
        w.style.removeProperty("--sxa-bvw-color");
      });
    }
  }

  // ---------- 增量渲染 ----------
  // 1. MutationObserver 只收集新增节点,从中找出推文头部 / 用户行;
  // 2. IntersectionObserver 维护"视口附近"的元素,只处理这些,屏幕外的等滚到附近再画;
  // 3. 新数据、设置变化、每分钟刷新时只重扫视口附近的元素,不再全页 querySelectorAll。
  // 时间线以包含时间链接的整行定位。直播头像等变体不一定有悬停锚点,详情页则没有时间行。
  const HEAD_SEL = [
    '[data-testid="User-Name"]',
    'article .x-middot-group:has(> [data-anchor-to-hovered-child], a[href*="/status/"])',
    'article [data-anchor-to-hovered-child]:not(.x-middot-group *)',
  ].join(", ");
  const CELL_SEL = '[data-testid="UserCell"]';
  const TARGET_SEL = `${HEAD_SEL}, ${CELL_SEL}`;
  const OWN_SEL = ".sxa-badge, #sxa-tip, #sxa-hud, .sxa-mc-bar, .sxa-dl-wrap, .sxa-bar-vw-wrap, .sxa-st-bar, #sxa-sf-btn, #sxa-sf-panel";
  const VIDEO_SEL = '[data-testid="videoPlayer"], [data-testid="videoComponent"], video';
  const added = [];            // 待检查的新增节点
  const tracked = new Set();   // 已交给 IntersectionObserver 的元素
  const visible = new Set();   // 视口上下 800px 内的元素
  const dirty = new Set();     // 下次渲染需要处理的元素
  const justTracked = new WeakSet(); // 刚在同步阶段挂载并处理的元素,首次 io 回调若已渲染则跳过重复调度
  const io = new IntersectionObserver((entries) => {
    let needRender = false;
    for (const en of entries) {
      const t = en.target;
      if (en.isIntersecting) {
        visible.add(t);
        if (justTracked.has(t)) {
          justTracked.delete(t);
          const alreadyRendered = placed.has(t) || (t.matches(CELL_SEL) && !!t.querySelector(".sxa-badge"));
          if (!alreadyRendered) { dirty.add(t); needRender = true; }
        } else {
          dirty.add(t);
          needRender = true;
        }
      } else {
        justTracked.delete(t);
        visible.delete(t);
      }
    }
    if (needRender) scheduleRender();
  }, { rootMargin: "800px 0px" });

  function track(el) {
    if (el.matches(HEAD_SEL) && !el.closest("article")) return;
    if (!tracked.has(el)) { tracked.add(el); justTracked.add(el); io.observe(el); dirty.add(el); return; }
    if (visible.has(el)) dirty.add(el); // 已在视口附近的元素内容变了,重新检查
  }

  function untrack(el) {
    io.unobserve(el);
    unwatchRow(el);
    tracked.delete(el);
    visible.delete(el);
  }

  function discover(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || !el.isConnected || el.closest(OWN_SEL)) return;
    const up = el.closest(TARGET_SEL);
    if (up) track(up);
    if (el.childElementCount > 0) {
      for (const n of el.querySelectorAll(TARGET_SEL)) track(n);
    }
    // 视频播放器常晚于推文头部挂载:出现时让所在推文的头部重查一次下载按钮
    if (settings && settings.showDownload) {
      const v = el.matches(VIDEO_SEL) ? el : (el.childElementCount > 0 ? el.querySelector(VIDEO_SEL) : null);
      const art = v && v.closest("article");
      const head = art && art.querySelector(HEAD_SEL);
      if (head && !art.querySelector(".sxa-dl-wrap")) track(head);
    }
  }

  // ---------- 防跳动 ----------
  // X 在 React 提交时就给每条推文量好高度,早于 MutationObserver,所以插件不能改变推文高度:
  // 「单独一行」由 CSS 给推文头部固定预留 24px,标签绝对定位进去,X 量到的就是最终高度;
  // 「自动」和「跟在名字后」只把标签放在名字后(负外边距不占高度),太挤就从末尾收起标签;
  // 不再做滚动补偿。

  function render() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    for (const n of added.splice(0)) discover(n);
    for (const el of tracked) if (!el.isConnected) untrack(el);
    if (!settings) return;
    if (!document.documentElement.dataset.sxaLang) syncLang();
    if (!document.documentElement.dataset.sxaLayout) syncLayout();
    syncTheme();
    if (!settings.tagsEnabled && !settings.showViews && !settings.showVelocity && !settings.showAiText && !settings.showDownload) {
      dirty.clear();
      fullPass = false;
      cleanup();
      updateHud();
      return;
    }
    const work = fullPass ? new Set([...visible, ...dirty]) : new Set(dirty);
    fullPass = false;
    dirty.clear();
    if (!work.size) { updateHud(); return; }

    // 先统一写入 DOM,再统一测量收起放不下的标签:每轮布局计算次数固定,且都不改变推文高度
    const checks = [];
    for (const el of work) {
      if (!el.isConnected) continue;
      if (el.matches(CELL_SEL)) decorateCell(el);
      else { const c = decorateTweet(el); if (c) checks.push(c); }
    }
    if (checks.length) window.SnowXBadge.trimAll(checks);
    updateHud();
  }

  function scheduleRender() {
    if (timer || rafId) return;
    if (!document.hidden && typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(() => { rafId = null; render(); });
    } else {
      timer = setTimeout(() => { timer = null; render(); }, 16);
    }
  }

  new MutationObserver((muts) => {
    let any = false;
    for (const m of muts) {
      for (const n of m.removedNodes) {
        if (n.nodeName === "SCRIPT") readInitialScript(n);
        // X 有时只重写作者栏的子节点。仅补回仍登记在该行的标签,跳过插件主动替换。
        if (placed.get(m.target)?.badge === n && m.target.isConnected) {
          added.push(m.target);
          any = true;
        }
      }
      for (const n of m.addedNodes) {
        if (n.nodeName === "SCRIPT") {
          if (n.type === "application/json") readInitialScript(n);
          continue;
        }
        // 自己插入的标签 / 悬停卡 / 工具栏不触发重绘,避免自激
        if (n.nodeType === 1 && n.matches(OWN_SEL)) continue;
        added.push(n);
        any = true;
      }
    }
    if (!any) return;
    // 合帧到下一帧渲染,避免首屏水合阶段在 MutationObserver 里反复同步重排(Layout Thrashing)
    scheduleRender();
  }).observe(document.documentElement, { childList: true, subtree: true });

  // 浏览数不变时流速也会随时间下降;每分钟检查一次视口附近的推文,显示值变了才重建
  setInterval(() => {
    if (!settings || !settings.showVelocity || document.hidden) return;
    fullPass = true;
    scheduleRender();
  }, 60e3);

  // ---------- 视频下载 ----------
  // 优先用 GraphQL 里已缓存的视频直链;没有时让后台请求 X 公开嵌入接口。下载交给后台调用 chrome.downloads。
  function mediaRecord(id) {
    const t = id ? tweets.peek(id) : null;
    if (!t) return null;
    const q = t.quotedId ? tweets.peek(t.quotedId) : null;
    const rec = {
      id: t.id, author: t.author || "", text: (t.text || "").slice(0, 280), videos: t.videos || [],
      quoted: q ? { id: q.id, author: q.author || "", text: (q.text || "").slice(0, 280), videos: q.videos || [], quoted: null } : null,
    };
    return P.pickMedia(rec) ? rec : null;
  }

  function send(msg) {
    return new Promise((ok, fail) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          const err = chrome.runtime.lastError;
          if (err) fail(new Error(err.message || "failed"));
          else ok(r);
        });
      } catch (e) { fail(e); } // 扩展被刷新后旧页面的上下文会失效
    });
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  // 与 X 原生「分享(上传)」图标同款圆角托盘与线宽,仅将箭头方向反转为向下
  function dlIcon() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M12 16 6.3 10.3l1.42-1.42L11 12.18V2.59h2v9.59l3.3-3.3 1.41 1.42L12 16zM21 15l-.02 3.51c0 1.38-1.12 2.49-2.5 2.49H5.5C4.11 21 3 19.88 3 18.5V15h2v3.5c0 .28.22.5.5.5h12.98c.28 0 .5-.22.5-.5L19 15h2z");
    svg.append(path);
    return svg;
  }

  function setDlState(btn, state, title) {
    clearTimeout(btn.__sxaTimer);
    if (state) btn.dataset.state = state; else delete btn.dataset.state;
    btn.title = title || T("dl.btn");
    btn.setAttribute("aria-label", btn.title);
    if (state === "done" || state === "err") btn.__sxaTimer = setTimeout(() => setDlState(btn, null), 3500);
  }

  function dlErrorText(code) {
    return T(P.dlErrorKey(code), { e: code });
  }

  async function runDownload(btn, id) {
    if (btn.dataset.state === "busy") return;
    setDlState(btn, "busy", T("dl.btnBusy"));
    try {
      let rec = mediaRecord(id);
      if (!rec) {
        const r = await send({ type: "sxa-resolve", id });
        if (!r || !r.ok) throw new Error((r && r.error) || "failed");
        rec = r.rec;
      }
      const m = P.pickMedia(rec);
      if (!m) throw new Error("no_video");
      const labels = [];
      for (let i = 0; i < m.videos.length; i++) {
        const v = m.videos[i];
        const best = v.variants[0];
        const r = await send({ type: "sxa-download", url: best.url, filename: P.videoFileName(m.author, m.id, i, m.videos.length, best, v.kind) });
        if (!r || !r.ok) throw new Error((r && r.error) || "failed");
        labels.push(P.qualityLabel(best, v.kind));
      }
      setDlState(btn, "done", T("dl.btnDone") + " · " + labels.join(" / "));
    } catch (e) {
      setDlState(btn, "err", dlErrorText(e && e.message));
    }
  }

  function makeDlButton(id) {
    const wrap = E("div", "sxa-dl-wrap");
    wrap.dataset.sxaTweet = id;
    const btn = E("button", "sxa-dl");
    btn.type = "button";
    btn.title = T("dl.btn");
    btn.setAttribute("aria-label", btn.title);
    btn.append(dlIcon());
    // 不让点击冒泡给 X,否则会打开推文详情
    C.stopEvents(wrap, ["mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend"]);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      runDownload(btn, id);
    });
    wrap.append(btn);
    return wrap;
  }

  // 本条推文自己的操作栏(跳过引用推文),取最后一个带回复按钮的 group
  function actionBarOf(article) {
    let bar = null;
    for (const g of article.querySelectorAll('[role="group"]')) {
      if (g.closest("article") !== article) continue;
      if (!g.querySelector('[data-testid="reply"], [data-engagement-action="reply"]')) continue;
      bar = g;
    }
    return bar;
  }

  const hasVideoDom = (article) => !!article.querySelector(VIDEO_SEL);

  // 按同操作栏原生图标实际尺寸同步下载图标大小(时间线 18.75px / 帖子详情页 22.5px)
  function syncDlSize(bar, wrap) {
    if (!bar || !wrap || wrap.dataset.sxaDlH) return;
    const refSvg = bar.querySelector('[data-testid="reply"] svg') || bar.querySelector('button:not(.sxa-dl) svg');
    if (!refSvg) return;
    const raw = parseFloat(getComputedStyle(refSvg).height) || refSvg.getBoundingClientRect().height;
    const h = Math.round(raw * 100) / 100;
    if (!(h >= 12 && h <= 40)) return;
    wrap.dataset.sxaDlH = String(h);
    wrap.style.setProperty("--sxa-dl-icon", h + "px");
    wrap.style.setProperty("--sxa-dl-btn", (h + 16) + "px");
  }

  function placeDownload(article, id) {
    const old = article.querySelector(".sxa-dl-wrap");
    const want = settings.showDownload && id && (mediaRecord(id) || hasVideoDom(article));
    if (!want) { if (old) old.remove(); return; }
    if (old && old.dataset.sxaTweet === id) {
      if (!old.dataset.sxaDlH) syncDlSize(old.parentElement, old);
      return;
    }
    if (old) old.remove();
    const bar = actionBarOf(article);
    if (bar) {
      const wrap = makeDlButton(id);
      bar.append(wrap);
      syncDlSize(bar, wrap);
    }
  }

  // ---------- 原操作栏曝光量还原(兼容新老版 X UI) ----------
  // 只要操作栏尚无原生曝光项(无论是新版 data-engagement-action 还是老版 data-testid 隐藏了原生浏览量),都还原到点赞与书签之间;
  // 若操作栏已有原生曝光项(hasNativeViewsInBar),绝不重复插入。
  // 通过遍历同行按钮内真实数字文本节点的计算样式(字体/字号/字重/行高/字距/间距/配色),实现与点赞/回复像素级一致。
  const barMetricsCache = new Map(); // `${theme}|${iconH}` -> { ff, fs, fw, lh, ls, fvn, color, gap, ic, circle }

  function viewsBarIcon() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M8.75 21V3h2v18h-2zM18 21V8.5h2V21h-2zM4 21l.004-10h2L6 21H4zm9.248 0v-7h2v7h-2z");
    svg.append(path);
    return svg;
  }

  function directChildOf(bar, el) {
    let cur = el;
    while (cur && cur.parentElement && cur.parentElement !== bar) cur = cur.parentElement;
    return cur && cur.parentElement === bar ? cur : null;
  }

  function hasNativeViewsInBar(bar) {
    if (!bar) return false;
    if (bar.querySelector('[data-engagement-action="views"], [data-engagement-action="analytics"]')) return true;
    for (const a of bar.querySelectorAll('a[href*="/analytics"]')) {
      if (a.closest(".sxa-bar-vw-wrap")) continue;
      const r = a.getBoundingClientRect();
      if (r.width > 4 && r.height > 4) return true;
    }
    return false;
  }

  const BAR_ACTION_SELS = {
    reply: '[data-engagement-action="reply"], [data-testid="reply"]',
    retweet: '[data-engagement-action="retweet"], [data-testid="retweet"], [data-testid="unretweet"]',
    like: '[data-engagement-action="like"], [data-testid="like"], [data-testid="unlike"]',
    bookmark: '[data-engagement-action="bookmark"], [data-testid="bookmark"], [data-testid="removeBookmark"]',
  };

  // 定位操作栏按钮里直接承载数字的叶子元素(避免取到外层容器偏大的继承字号/字体)
  function findDigitLeaf(container) {
    if (!container) return null;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const txt = (node.nodeValue || "").trim();
      if (!txt || !/\d/.test(txt)) continue;
      const el = node.parentElement;
      if (!el || el.closest(".sxa-bar-vw-wrap")) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
    return null;
  }

  function applyBarMetrics(wrap, m) {
    if (!wrap || !m) return;
    if (m.ic) {
      wrap.dataset.sxaBvwH = String(m.ic);
      wrap.style.setProperty("--sxa-bvw-ic", m.ic + "px");
      wrap.style.setProperty("--sxa-bvw-circle", (m.ic + 16) + "px");
    }
    if (m.ff) wrap.style.setProperty("--sxa-bvw-ff", m.ff);
    if (m.fs) wrap.style.setProperty("--sxa-bvw-fs", m.fs);
    if (m.fw) wrap.style.setProperty("--sxa-bvw-fw", m.fw);
    if (m.lh) wrap.style.setProperty("--sxa-bvw-lh", m.lh);
    if (m.ls) wrap.style.setProperty("--sxa-bvw-ls", m.ls);
    if (m.fvn) wrap.style.setProperty("--sxa-bvw-fvn", m.fvn);
    if (m.color) wrap.style.setProperty("--sxa-bvw-color", m.color);
    if (m.gap !== undefined && m.gap !== null) wrap.style.setProperty("--sxa-bvw-gap", m.gap + "px");
    if (m.hasText) wrap.dataset.sxaBvwStyled = "1";
  }

  function syncBarViewsStyle(bar, wrap, refSlot) {
    if (!bar || !wrap) return;
    const replyBox = bar.querySelector(BAR_ACTION_SELS.reply);
    const refSvg =
      (replyBox && replyBox.querySelector("svg")) ||
      (refSlot && refSlot.querySelector("svg")) ||
      bar.querySelector('button:not(.sxa-dl):not(.sxa-bar-vw) svg');

    let ic = 0;
    if (refSvg) {
      const raw = parseFloat(getComputedStyle(refSvg).height) || refSvg.getBoundingClientRect().height;
      const h = Math.round(raw * 100) / 100;
      if (h >= 12 && h <= 40) ic = h;
    }

    const themeKey = (document.documentElement.dataset.sxaTheme || "light") + "|" + (ic || 18.75);
    const metrics = Object.assign({}, barMetricsCache.get(themeKey) || {});
    if (ic) metrics.ic = ic;

    // 按回复 → 转发 → 点赞 → 收藏顺序找第一个带真实数字的按钮,提取其字体/字号/字重/行高/间距与中性色
    for (const act of ["reply", "retweet", "like", "bookmark"]) {
      const box = bar.querySelector(BAR_ACTION_SELS[act]);
      if (!box) continue;
      const leaf = findDigitLeaf(box);
      if (!leaf) continue;
      const cs = getComputedStyle(leaf);
      const fs = parseFloat(cs.fontSize);
      if (cs.fontFamily) metrics.ff = cs.fontFamily;
      if (fs >= 10 && fs <= 24) metrics.fs = cs.fontSize;
      if (cs.fontWeight) metrics.fw = cs.fontWeight;
      if (cs.lineHeight && cs.lineHeight !== "normal") metrics.lh = cs.lineHeight;
      if (cs.letterSpacing) metrics.ls = cs.letterSpacing;
      if (cs.fontVariantNumeric) metrics.fvn = cs.fontVariantNumeric;
      const btn = leaf.closest("button");
      const tid = (btn && btn.getAttribute("data-testid")) || "";
      const active = !!(btn && (
        btn.getAttribute("aria-pressed") === "true" ||
        btn.getAttribute("data-active") === "true" ||
        tid === "unlike" || tid === "unretweet" || tid === "removeBookmark"
      ));
      if (!active && act === "reply" && cs.color && !/rgba?\(0,\s*0,\s*0,\s*0\)/.test(cs.color)) {
        metrics.color = cs.color;
      } else if (!metrics.color && !active && cs.color && !/rgba?\(0,\s*0,\s*0,\s*0\)/.test(cs.color)) {
        metrics.color = cs.color;
      }
      const boxSvg = box.querySelector("svg");
      if (boxSvg) {
        const sr = boxSvg.getBoundingClientRect();
        const lr = leaf.getBoundingClientRect();
        const g = Math.round((lr.left - sr.right) * 10) / 10;
        if (g >= 1 && g <= 14) metrics.gap = g;
        else if (g >= 0 && g < 1) metrics.gap = 4;
      }
      metrics.hasText = true;
      barMetricsCache.set(themeKey, metrics);
      // 回填本页此前因 0 互动尚未拿到真实字体的曝光节点
      document.querySelectorAll('.sxa-bar-vw-wrap:not([data-sxa-bvw-styled="1"])').forEach((w) => {
        if (w !== wrap && (!w.dataset.sxaBvwH || Number(w.dataset.sxaBvwH) === metrics.ic)) applyBarMetrics(w, metrics);
      });
      break;
    }

    // 若本条全为 0 互动,取 reply 内层 [dir="ltr"] 或图标颜色作为中性灰兜底(避免取到老版 button 黑色继承色)
    if (!metrics.color && replyBox) {
      const colorHost = replyBox.querySelector('[dir="ltr"]') || replyBox.querySelector("svg") || replyBox.querySelector("button") || replyBox;
      const c = getComputedStyle(colorHost).color;
      if (c && !/rgba?\(0,\s*0,\s*0,\s*0\)/.test(c)) metrics.color = c;
    }

    applyBarMetrics(wrap, metrics);

    if (refSlot) {
      const fg = parseFloat(getComputedStyle(refSlot).flexGrow);
      wrap.classList.toggle("sxa-bar-vw-grow", Number.isFinite(fg) && fg > 0);
    }
  }

  function makeBarViews(id, handle, numText, tipText) {
    const wrap = E("div", "sxa-bar-vw-wrap");
    wrap.dataset.sxaTweet = id;
    const btn = E("button", "sxa-bar-vw");
    btn.type = "button";
    btn.title = tipText;
    btn.setAttribute("aria-label", tipText);
    if (handle) btn.dataset.sxaHandle = handle;
    btn.dataset.sxaTweet = id;
    const ic = E("span", "sxa-bar-vw-ic");
    ic.append(viewsBarIcon());
    const num = E("span", "sxa-bar-vw-n", numText);
    btn.append(ic, num);
    C.stopEvents(wrap, ["mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend", "mouseover", "mouseout", "pointerover", "pointerout"]);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    btn.addEventListener("mouseenter", () => showTip(btn));
    btn.addEventListener("mouseleave", hideTip);
    wrap.append(btn);
    return wrap;
  }

  function ownBarViews(article) {
    for (const el of article.querySelectorAll(".sxa-bar-vw-wrap")) {
      if (el.closest("article") === article) return el;
    }
    return null;
  }

  function placeViews(article, id, tweet, handle) {
    const old = ownBarViews(article);
    const want = !!(settings.showViews && settings.viewsPlacement === "actionBar" && id && tweet && tweet.views > 0);
    if (!want) { if (old) old.remove(); return; }
    const bar = actionBarOf(article);
    // 只要操作栏尚无原生曝光项就还原(同时兼容新版 data-engagement-action 与老版 data-testid),有原生项绝不重复插入
    if (!bar || hasNativeViewsInBar(bar)) { if (old) old.remove(); return; }

    const numText = P.fmtActionViews(tweet.views, I.lang());
    const tipText = T("b.views", { n: Math.round(tweet.views).toLocaleString() });
    const likeEl = bar.querySelector(BAR_ACTION_SELS.like);
    const replyEl = bar.querySelector(BAR_ACTION_SELS.reply);
    const bmEl = bar.querySelector(BAR_ACTION_SELS.bookmark);
    const likeSlot = directChildOf(bar, likeEl);
    const replySlot = directChildOf(bar, replyEl);
    const bmSlot = directChildOf(bar, bmEl);

    if (old && old.dataset.sxaTweet === id && old.parentElement === bar) {
      const btn = old.querySelector(".sxa-bar-vw");
      const num = old.querySelector(".sxa-bar-vw-n");
      if (num && num.textContent !== numText) num.textContent = numText;
      if (btn) {
        if (btn.title !== tipText) { btn.title = tipText; btn.setAttribute("aria-label", tipText); }
        if (handle) btn.dataset.sxaHandle = handle;
      }
      if (!old.dataset.sxaBvwStyled) syncBarViewsStyle(bar, old, replySlot || likeSlot);
      return;
    }

    if (old) old.remove();
    const wrap = makeBarViews(id, handle, numText, tipText);
    if (likeSlot) likeSlot.after(wrap);
    else if (bmSlot) bar.insertBefore(wrap, bmSlot);
    else {
      const dl = bar.querySelector(".sxa-dl-wrap");
      if (dl && dl.parentElement === bar) bar.insertBefore(wrap, dl);
      else bar.append(wrap);
    }
    syncBarViewsStyle(bar, wrap, replySlot || likeSlot);
  }

  // 弹窗粘贴链接后先问页面缓存
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (!msg || msg.type !== "sxa-media" || sender.id !== chrome.runtime.id) return;
      reply(mediaRecord(String(msg.id || "")));
    });
  }

  // ---------- 调试条 ----------
  let hud = null;
  function applyDebug() {
    if (settings.debug && !hud) {
      hud = document.createElement("div");
      hud.id = "sxa-hud";
      document.documentElement.append(hud);
    } else if (!settings.debug && hud) {
      hud.remove();
      hud = null;
    }
    updateHud();
  }
  function updateHud() {
    if (!hud) return;
    const shown = document.querySelectorAll(".sxa-badge").length;
    const text = `SXA 数据包:${msgCount} 用户:${users.size} 推文:${tweets.size} 作者:${stats.size} 视口:${visible.size} 已显示:${shown}`;
    if (hud.textContent !== text) hud.textContent = text;
  }

  // ---------- 悬停详情卡(安全 DOM 构建,不用 innerHTML) ----------
  let tip = null;
  let tipFor = null; // 当前悬停卡对应的标签

  function accountAge(createdAt, now) {
    const d = new Date(createdAt);
    if (isNaN(d)) return "";
    const months = Math.floor((now - d.getTime()) / (30.44 * 86400e3));
    const y = Math.floor(months / 12), m = months % 12;
    const span = y > 0 ? T(m ? "tip.ageYM" : "tip.ageY", { y, m }) : T("tip.ageM", { m });
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")} · ${span}`;
  }

  function fmtTime(s) {
    const d = new Date(s);
    if (isNaN(d)) return "";
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  const E = (tag, cls, text) => window.SnowXBadge.el(tag, cls, text);

  function stat(label, value, cls) {
    const c = E("div", "sxa-st" + (cls ? " " + cls : ""));
    c.append(E("b", "sxa-n", value), E("span", null, label));
    return c;
  }

  function kv(label, value, cls) {
    const r = E("div", "sxa-kv");
    r.append(E("span", null, label), E("b", cls || null, value));
    return r;
  }

  function fillTip(box, handle, tweetId) {
    box.replaceChildren();
    const now = Date.now();
    const u = handle && settings.tagsEnabled ? users.get(handle) : null;
    if (u) {
      const head = E("div", "sxa-tip-head");
      const who = E("div", "sxa-who");
      who.append(E("b", null, u.name || handle), E("span", null, "@" + handle));
      head.append(who);
      const rel = u.followedBy && u.iFollow ? T("tag.mutual") : u.followedBy ? T("tag.followsYou") : u.iFollow ? T("tip.following") + " · " + T("tag.notFollowBack") : "";
      if (rel) head.append(E("span", "sxa-pill", rel));
      box.append(head);

      const L = I.lang();
      const grid = E("div", "sxa-stats");
      grid.append(
        stat(T("tip.followers"), P.fmt(u.followers, L)),
        stat(T("tip.followingN"), u.following === null ? "—" : P.fmt(u.following, L)),
        stat(T("tip.ratio"), P.fmtFollowingRatio(P.followingRatioOf(u))),
      );
      box.append(grid);

      const list = E("div", "sxa-kvs");
      if (settings.tags && settings.tags.domain) {
        const d = domScores.get(handle);
        const doms = P.pickDomains(u.bio, d ? d.s : null, settings.customDomains).slice(0, 2);
        list.append(
          doms.length
            ? kv(T("tip.domain"), doms.map((x) => window.SnowXBadge.domainName(x)).join(" · "))
            : kv(T("tip.domain"), T("tip.domainUnknown"), "dim"),
        );
      }
      const er = P.engagementOf(stats.get(handle));
      list.append(er === null ? kv(T("tip.er"), T("tip.lowSample"), "dim") : kv(T("tip.er"), `${(er * 100).toFixed(2)}%`));
      if (u.tweets !== null && u.tweets !== undefined) list.append(kv(T("tip.tweets"), Number(u.tweets).toLocaleString()));
      if (u.createdAt) list.append(kv(T("tip.joined"), accountAge(u.createdAt, now)));
      box.append(list);
    }

    const t = tweetId ? tweets.get(tweetId) : null;
    const v = t && settings.showVelocity ? P.velocityOf(t, now) : null;
    if (t && v !== null) {
      const sec = E("div", "sxa-tw");
      const shown = Math.round(v);
      const lv = P.velocityLevel(shown, settings);
      const read = E("div", "sxa-read");
      read.dataset.lv = String(lv);
      const num = E("div", "sxa-read-n");
      const ic = window.SnowXBadge.icon(lv, true);
      if (ic) num.append(ic);
      num.append(E("b", "sxa-n", shown.toLocaleString()), E("span", null, T("tip.vph")));
      read.append(num, E("span", "sxa-pill lv", window.SnowXBadge.levelName(lv)));
      sec.append(read);

      const score = P.viralScore(t, now, u ? u.followers : undefined);
      const bar = E("div", "sxa-score");
      const track = E("i", "sxa-track");
      const fill = E("i");
      fill.style.width = (100 - score) + "%";
      track.append(fill);
      bar.append(E("span", null, T("tip.viral")), track, E("b", "sxa-n", String(score)));
      sec.append(bar);

      const L = I.lang();
      const nums = E("div", "sxa-stats five");
      nums.append(
        stat(T("tip.views"), P.fmt(t.views, L)), stat(T("tip.likes"), P.fmt(t.likes, L)), stat(T("tip.rts"), P.fmt(t.retweets, L)),
        stat(T("tip.replies"), P.fmt(t.replies, L)), stat(T("tip.bms"), P.fmt(t.bookmarks, L)),
      );
      sec.append(nums);

      const foot = [t.createdAt ? T("tip.posted", { t: fmtTime(t.createdAt) }) : "", t.fromDom ? T("tip.fromDom") : ""].filter(Boolean).join(" · ");
      if (foot) sec.append(E("div", "sxa-foot", foot));
      box.append(sec);
    }

    const air = tweetId && settings.showAiText ? aiCache.peek(tweetId) : null;
    if (air && air.res && air.res.score > 0) box.append(aiSection(air.res));
  }

  // AI 检测明细:总分、档位、命中最多的 4 条规则和命中片段
  function aiSection(r) {
    const sec = E("div", "sxa-tw sxa-ai-sec");
    sec.dataset.ai = String(r.level);
    const head = E("div", "sxa-ai-head");
    const num = E("div", "sxa-read-n");
    num.append(E("b", "sxa-n", r.score + "%"), E("span", null, T("tip.ai", { lang: T(r.lang === "zh" ? "tip.zh" : "tip.en") })));
    head.append(num, E("span", "sxa-pill ai", window.SnowXBadge.aiLevelName(r.level)));
    sec.append(head);
    const row = (h) => {
      const el = E("div", "sxa-ai-hit");
      el.append(E("span", null, I.ruleLabel(h.id, h.label) + (h.n > 1 ? ` ×${h.n}` : "")), E("q", null, h.sample || ""));
      return el;
    };
    if (r.hits.length) {
      const list = E("div", "sxa-ai-hits");
      for (const h of r.hits.slice(0, 4)) list.append(row(h));
      sec.append(list);
    } else {
      sec.append(E("div", "sxa-foot", T("tip.aiNone")));
    }
    const bait = r.bait || [];
    if (bait.length) {
      sec.append(E("div", "sxa-foot", T("tip.aiBait")));
      const list = E("div", "sxa-ai-hits");
      for (const h of bait.slice(0, 2)) list.append(row(h));
      sec.append(list);
    }
    sec.append(E("div", "sxa-foot", T("tip.aiNote")));
    return sec;
  }

  function showTip(badge) {
    if (!settings || !settings.hoverCard) return;
    if (!tip) {
      tip = document.createElement("div");
      tip.id = "sxa-tip";
      document.documentElement.append(tip);
    }
    tip.dataset.sxaSkin = settings.skin;
    fillTip(tip, badge.dataset.sxaHandle, badge.dataset.sxaTweet);
    if (!tip.childElementCount) return;
    tipFor = badge;
    syncTheme();
    tip.style.display = "block";
    const r = badge.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - tw - 8);
    let top = r.bottom + 8;
    if (top + th > window.innerHeight - 8) top = Math.max(8, r.top - th - 8);
    tip.style.left = left + "px";
    tip.style.top = top + "px";
    tip.classList.remove("in");
    void tip.offsetWidth;
    tip.classList.add("in");
  }
  function hideTip() { tipFor = null; if (tip) { tip.style.display = "none"; tip.classList.remove("in"); } }

  window.addEventListener("scroll", hideTip, { passive: true });

  init();
})();
