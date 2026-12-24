// 运行在页面主世界:只读 X 自己发出的 GraphQL 响应,不主动发任何请求,也不改动请求内容。
(() => {
  "use strict";
  if (window.__snowXAssistantHooked) return;
  window.__snowXAssistantHooked = true;

  const SOURCE = "snow-x-assistant";
  const EARLY_MAX = 30;
  let contentReady = false;
  const earlyQueue = [];

  function isGraphql(url) {
    if (typeof url !== "string" || !url.includes("/graphql/")) return false;
    try {
      const u = new URL(url, location.href);
      return (u.origin === location.origin && u.pathname.startsWith("/i/api/graphql/")) ||
        ((u.origin === "https://api.x.com" || u.origin === "https://api.twitter.com") && u.pathname.startsWith("/graphql/"));
    } catch (_) { return false; }
  }

  const emit = (text) => {
    if (typeof text !== "string" || !text.length) return;
    if (!contentReady) {
      earlyQueue.push(text);
      if (earlyQueue.length > EARLY_MAX) earlyQueue.shift();
    }
    window.postMessage({ source: SOURCE, body: text }, location.origin);
  };

  // ---------- 零请求页面内存兜底(只读 X 已加载到 Redux / React Fiber 的推文数据) ----------
  let cachedStore = null;

  function findReduxStore() {
    if (cachedStore && typeof cachedStore.getState === "function") return cachedStore;
    if (typeof document === "undefined") return null;
    const tryRoot = (el, upward) => {
      if (!el) return null;
      const key = Object.keys(el).find((k) =>
        k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")
      );
      if (!key) return null;
      const start = el[key];
      if (!start) return null;
      if (upward) {
        let f = start;
        for (let i = 0; i < 120 && f; i++, f = f.return) {
          const st = f.memoizedProps && f.memoizedProps.store;
          if (st && typeof st.getState === "function") return st;
        }
        return null;
      }
      const q = [start];
      const seen = new Set();
      let steps = 0;
      while (q.length && steps < 1500) {
        const cur = q.shift();
        if (!cur || seen.has(cur)) continue;
        seen.add(cur);
        steps++;
        const st = cur.memoizedProps && cur.memoizedProps.store;
        if (st && typeof st.getState === "function") {
          try {
            const s = st.getState();
            if (s && s.entities && s.entities.tweets) return st;
          } catch (_) {}
          return st;
        }
        if (cur.child) q.push(cur.child);
        if (cur.sibling) q.push(cur.sibling);
      }
      return null;
    };
    const art = document.querySelector("article");
    const found = tryRoot(art, true) || tryRoot(document.getElementById("react-root"), false);
    if (found) cachedStore = found;
    return found;
  }

  function rawViewsOf(raw) {
    if (!raw || typeof raw !== "object") return undefined;
    const leg = raw.legacy || {};
    return (
      raw.ext_views?.count ??
      raw.views?.count ??
      raw.ext?.views?.count ??
      raw.view_count_info?.count ??
      raw.counts?.view_count ??
      leg.ext_views?.count ??
      leg.views?.count
    );
  }

  function extractPageVideos(raw, leg) {
    const lists = [
      raw.media_entities2,
      raw.media_entities,
      raw.extended_entities && raw.extended_entities.media,
      leg && leg.extended_entities && leg.extended_entities.media,
      raw.entities && raw.entities.media,
      leg && leg.entities && leg.entities.media,
    ];
    for (const media of lists) {
      if (!Array.isArray(media) || !media.length) continue;
      const out = [];
      for (const m of media) {
        const type = m ? String(m.type || "").toLowerCase() : "";
        if (!m || (type !== "video" && type !== "animated_gif" && type !== "gif")) continue;
        const vi = m.video_info || {};
        const seen = new Set();
        const variants = [];
        for (const v of Array.isArray(vi.variants) ? vi.variants : []) {
          if (!v || String(v.content_type || "").toLowerCase() !== "video/mp4") continue;
          const url = v.url || v.src;
          if (!url || seen.has(url)) continue;
          try {
            const u = new URL(String(url));
            if (u.protocol !== "https:" || u.hostname !== "video.twimg.com") continue;
          } catch (_) { continue; }
          seen.add(url);
          const sz = String(url).match(/\/(\d{2,5})x(\d{2,5})\//);
          variants.push({
            url,
            bitrate: Number(v.bitrate) || 0,
            width: sz ? Number(sz[1]) : 0,
            height: sz ? Number(sz[2]) : 0,
          });
        }
        variants.sort((a, b) => b.bitrate - a.bitrate || b.height * b.width - a.height * a.width);
        if (!variants.length) continue;
        out.push({
          kind: type === "video" ? "video" : "gif",
          thumb: typeof m.media_url_https === "string" ? m.media_url_https : "",
          durationMs: Number(vi.duration_millis) || null,
          variants,
        });
      }
      if (out.length) return out;
    }
    return [];
  }

  function normalizePageTweet(raw, id, usersEnt) {
    if (!raw || typeof raw !== "object") return null;
    const leg = (raw.legacy && typeof raw.legacy === "object") ? raw.legacy : raw;
    const counts = raw.counts || {};
    const rv = rawViewsOf(raw);
    const views = rv !== undefined && rv !== null && rv !== "" ? Number(rv) || 0 : 0;
    const likes = Number(counts.favorite_count ?? leg.favorite_count) || 0;
    const videos = extractPageVideos(raw, leg);
    if (!views && (counts.favorite_count ?? leg.favorite_count) == null && !videos.length) return null;
    let author = "";
    const coreUser = raw.core?.user_results?.result;
    if (coreUser) author = coreUser.core?.screen_name || coreUser.legacy?.screen_name || "";
    if (!author && usersEnt) {
      const uid = String(raw.user || leg.user_id_str || "");
      if (uid && usersEnt[uid]) author = usersEnt[uid].screen_name || "";
    }
    const note = raw.note_tweet?.note_tweet_results?.result?.text || raw.note_tweet?.text;
    const fullText = note || raw.details?.full_text || leg.full_text || raw.text || "";
    const qRes = raw.quoted_tweet_results?.result || raw.quoted_status_result?.result;
    const qTweet = qRes && qRes.tweet ? qRes.tweet : qRes;
    const quotedId = leg.quoted_status_id_str || raw.quoted_tweet_results?.rest_id || (qTweet && (qTweet.rest_id || qTweet.legacy?.id_str)) || null;
    return {
      id: String(id),
      author: author ? String(author).toLowerCase() : "",
      views,
      likes,
      retweets: Number(counts.retweet_count ?? leg.retweet_count) || 0,
      replies: Number(counts.reply_count ?? leg.reply_count) || 0,
      quotes: Number(counts.quote_count ?? leg.quote_count) || 0,
      bookmarks: Number(counts.bookmark_count ?? leg.bookmark_count) || 0,
      createdAt: Number(raw.details?.created_at_ms) || leg.created_at || null,
      text: typeof fullText === "string" && fullText ? fullText.slice(0, 4000) : null,
      videos,
      quotedId: quotedId ? String(quotedId) : null,
    };
  }

  function findTweetInObj(root, targetId) {
    if (!root || typeof root !== "object") return null;
    const seen = new WeakSet();
    let visits = 0;
    function walk(n, depth) {
      if (!n || typeof n !== "object" || depth > 4 || visits > 80 || seen.has(n)) return null;
      seen.add(n);
      visits++;
      if (Array.isArray(n)) {
        for (const item of n) {
          const hit = walk(item, depth + 1);
          if (hit) return hit;
        }
        return null;
      }
      const rid = n.rest_id || n.id_str || (typeof n.id === "string" ? n.id : "");
      if (rid && String(rid) === targetId && (rawViewsOf(n) !== undefined || n.favorite_count != null || n.legacy?.favorite_count != null)) {
        return n;
      }
      for (const k of Object.keys(n)) {
        if (k === "children" || k === "_owner" || k === "_store" || k === "stateNode") continue;
        const hit = walk(n[k], depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    return walk(root, 0);
  }

  function readFromArticleFiber(id) {
    if (typeof document === "undefined") return null;
    let article = null;
    for (const a of document.querySelectorAll(`a[href*="/status/${id}"]`)) {
      const art = a.closest("article");
      if (art) { article = art; break; }
    }
    if (!article) return null;
    const key = Object.keys(article).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
    if (!key) return null;
    let f = article[key];
    for (let i = 0; i < 30 && f; i++, f = f.return) {
      const hit = findTweetInObj(f.memoizedProps, id);
      if (hit) return normalizePageTweet(hit, id, null);
    }
    return null;
  }

  function readTweetsFromPage(ids) {
    const out = [];
    if (!Array.isArray(ids) || !ids.length) return out;
    let tweetsEnt = null;
    let usersEnt = null;
    try {
      const st = findReduxStore();
      const state = st && st.getState();
      tweetsEnt = state?.entities?.tweets?.entities || null;
      usersEnt = state?.entities?.users?.entities || null;
    } catch (_) {}

    for (const rawId of ids.slice(0, 50)) {
      const id = String(rawId || "");
      if (!/^\d{5,25}$/.test(id)) continue;
      let rec = null;
      if (tweetsEnt && tweetsEnt[id]) rec = normalizePageTweet(tweetsEnt[id], id, usersEnt);
      if (!rec || !(rec.views > 0)) {
        const fibRec = readFromArticleFiber(id);
        if (fibRec && (!rec || fibRec.views > rec.views)) rec = fibRec;
      }
      if (rec) out.push(rec);
    }
    return out;
  }

  if (typeof window.addEventListener === "function") {
    window.addEventListener("message", (e) => {
      if (e.source !== window || !e.data || e.data.source !== SOURCE) return;
      if (e.data.kind === "ready") {
        contentReady = true;
        while (earlyQueue.length) {
          window.postMessage({ source: SOURCE, body: earlyQueue.shift() }, location.origin);
        }
        return;
      }
      if (e.data.kind === "read-tweets") {
        const list = readTweetsFromPage(e.data.ids);
        if (list.length) {
          window.postMessage({ source: SOURCE, kind: "page-tweets", tweets: list }, location.origin);
        }
      }
    });
  }

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const req = args[0];
      const url = typeof req === "string" ? req : req instanceof URL ? req.href : req && req.url;
      if (isGraphql(url)) res.clone().text().then(emit).catch(() => {});
    } catch (_) {}
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      const u = typeof url === "string" ? url : url instanceof URL ? url.href : "";
      if (isGraphql(u)) {
        this.addEventListener("load", () => {
          try {
            if (this.responseType === "" || this.responseType === "text") emit(this.responseText);
            else if (this.responseType === "json" && this.response) emit(JSON.stringify(this.response));
          } catch (_) {}
        });
      }
    } catch (_) {}
    return origOpen.call(this, method, url, ...rest);
  };
})();
