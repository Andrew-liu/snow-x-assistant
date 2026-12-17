// 运行在页面主世界 (world: MAIN): X Articles 编辑器桥接层。
// 仅在 /compose/articles 路由或收到受 nonce 保护的导入指令时工作,对其余 X 页面零额外开销。
// 采用 O(B) 单趟 Draft.js 批量原子块替换 + rAF 响应式确认 + Redux 媒体水合,免刷新即时渲染。
(() => {
  "use strict";
  if (window.__sxaArticleMainLoaded) return;
  window.__sxaArticleMainLoaded = true;

  const SRC_IN = "sxa-md-ctrl";
  const SRC_OUT = "sxa-md-main";
  const NONCE = (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function")
    ? globalThis.crypto.randomUUID()
    : (Math.random().toString(36).slice(2) + Date.now().toString(36));

  const PUBLIC_BEARER = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
  const FALLBACK_OPS = Object.freeze({
    ArticleEntityUpdateContent: "FMC9CKP145f5wgXYCsmtiA",
    ArticleEntityResultByRestId: "eUiP53I_YemhBOI2TMCI3A",
    ArticleEntityUpdateTitle: "wTWiDSxOe1ZsImjXyuoiYw",
    ArticleEntityUpdateCoverMedia: "Rlvhkuecg1z_7O5vC2G1fQ",
  });
  const GQL_FEATURES = Object.freeze({
    profile_label_improvements_pcf_label_in_post_enabled: true,
    responsive_web_profile_redirect_enabled: false,
    rweb_tipjar_consumption_enabled: false,
    verified_phone_label_enabled: false,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
    responsive_web_graphql_timeline_navigation_enabled: true,
  });

  const EDITOR_SEL = [
    '[data-lexical-editor="true"]',
    '[data-article-part="body"]',
    ".x-article-editor",
    '[data-contents="true"] [contenteditable="true"]',
    '[contenteditable="true"].public-DraftEditor-content',
    '[contenteditable="true"][role="textbox"]',
    '[contenteditable="true"]',
  ].join(", ");

  const GQL_URL_RE = /\/i\/api\/graphql\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_]+)/;
  const SAVE_OP_RE = /Article(?:Entity)?Update.*Content/i;

  const ops = Object.create(null);
  let bearer = "";
  let chunkScanned = false;
  let aborted = false;
  const saveWaiters = new Set();

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nextFrame = () => new Promise((r) => (
    typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => r()) : setTimeout(r, 16)
  ));
  const checkAbort = () => { if (aborted) throw new DOMException("Import cancelled", "AbortError"); };

  function emit(kind, payload) {
    window.postMessage(Object.assign({ source: SRC_OUT, kind, nonce: NONCE }, payload || {}), location.origin);
  }

  function isArticleRoute() {
    return /^\/compose\/articles(?:$|[/?#])/.test(location.pathname || "");
  }

  function getArticleId() {
    const m = /\/articles\/edit\/(\d+)/.exec(location.href);
    return m ? m[1] : null;
  }

  function getCsrf() {
    const m = /(?:^|;\s*)ct0=([^;]+)/.exec(document.cookie || "");
    return m ? m[1] : "";
  }

  function extractBearer(val) {
    const m = /^Bearer\s+(.+)$/i.exec(String(val || ""));
    return m ? m[1].trim() : "";
  }

  function recordAuthHeader(headers) {
    if (!headers) return;
    try {
      let auth = "";
      if (headers instanceof Headers) auth = headers.get("authorization") || "";
      else if (Array.isArray(headers)) {
        for (const pair of headers) {
          if (pair && /^authorization$/i.test(pair[0])) { auth = pair[1]; break; }
        }
      } else if (typeof headers === "object") {
        for (const k of Object.keys(headers)) {
          if (/^authorization$/i.test(k)) { auth = headers[k]; break; }
        }
      }
      const token = extractBearer(auth);
      if (token && token !== bearer) bearer = token;
    } catch (_) {}
  }

  function recordGqlUrl(url) {
    if (typeof url !== "string" || !url.includes("/graphql/")) return;
    const m = GQL_URL_RE.exec(url);
    if (m && m[2].startsWith("ArticleEntity")) ops[m[2]] = m[1];
  }

  // 轻量被动监听:仅在文章页或命中 ArticleEntity 时提取 queryId 与保存信号
  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input, init) {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      const onArticle = isArticleRoute();
      if (onArticle || url.includes("ArticleEntity")) {
        recordGqlUrl(url);
        if (input instanceof Request) {
          try { const t = extractBearer(input.headers.get("authorization")); if (t) bearer = t; } catch (_) {}
        }
        if (init && init.headers) recordAuthHeader(init.headers);
      }
      const p = origFetch.apply(this, arguments);
      if (saveWaiters.size && SAVE_OP_RE.test(url) && p && typeof p.then === "function") {
        p.then((res) => {
          if (res && res.ok) {
            for (const fn of saveWaiters) { try { fn({ url, status: res.status }); } catch (_) {} }
          }
        }).catch(() => {});
      }
      return p;
    };
  }

  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrHeader = XMLHttpRequest.prototype.setRequestHeader;
  const origXhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    const u = typeof url === "string" ? url : "";
    if (isArticleRoute() || u.includes("ArticleEntity")) {
      this.__sxaArtUrl = u;
      recordGqlUrl(u);
    }
    return origXhrOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    if (this.__sxaArtUrl && /^authorization$/i.test(k)) {
      const t = extractBearer(v);
      if (t) bearer = t;
    }
    return origXhrHeader.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    if (saveWaiters.size && this.__sxaArtUrl && SAVE_OP_RE.test(this.__sxaArtUrl)) {
      this.addEventListener("load", () => {
        if (this.status >= 200 && this.status < 300) {
          for (const fn of saveWaiters) { try { fn({ url: this.__sxaArtUrl, status: this.status }); } catch (_) {} }
        }
      }, { once: true });
    }
    return origXhrSend.apply(this, arguments);
  };

  function scanWebpackOps() {
    if (chunkScanned) return;
    const chunks = window.webpackChunk_twitter_responsive_web;
    if (!Array.isArray(chunks) || !chunks.length) return;
    let found = 0;
    for (const chunk of chunks) {
      const mods = chunk && chunk[1];
      if (!mods || typeof mods !== "object") continue;
      for (const fn of Object.values(mods)) {
        if (typeof fn !== "function") continue;
        const src = String(fn);
        if (!src.includes("ArticleEntity")) continue;
        for (const m of src.matchAll(/queryId:"([^"]+)",operationName:"(ArticleEntity[^"]+)"/g)) {
          if (!ops[m[2]]) ops[m[2]] = m[1];
          found++;
        }
      }
    }
    if (found > 0) chunkScanned = true;
  }

  function queryIdOf(opName) {
    if (!ops[opName]) scanWebpackOps();
    return ops[opName] || FALLBACK_OPS[opName] || "";
  }

  function waitServerSave(timeoutMs = 5000) {
    return new Promise((resolve) => {
      let done = false;
      const onHit = (info) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        saveWaiters.delete(onHit);
        resolve(Object.assign({ ok: true }, info));
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        saveWaiters.delete(onHit);
        resolve({ ok: false, reason: "timeout" });
      }, timeoutMs);
      saveWaiters.add(onHit);
    });
  }

  // ---------- React Fiber & Redux 探测 ----------
  function findEditorEl() {
    let best = null;
    let bestScore = -1;
    for (const el of document.querySelectorAll(EDITOR_SEL)) {
      if (el.closest && el.closest("#sxa-md-modal, #sxa-md-toast")) continue;
      if (el.getAttribute && el.getAttribute("data-article-part") === "title") continue;
      const aria = ((el.getAttribute && el.getAttribute("aria-label")) || "").toLowerCase();
      if (/\btitle\b|标题|add title|输入标题/.test(aria)) continue;
      const cs = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
      if (cs && (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0")) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 180 || r.height < 16) continue;
      let sc = 0;
      if (el.matches && el.matches('[data-article-part="body"], .public-DraftEditor-content, [data-lexical-editor="true"], .x-article-editor')) sc += 10;
      if (r.height >= 60) sc += 4;
      if (r.top > 80) sc += 2;
      if (sc > bestScore) { bestScore = sc; best = el; }
    }
    return best;
  }

  function findDraftStateNode() {
    const el = findEditorEl();
    if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
    if (!key) return null;
    let fiber = el[key];
    for (let i = 0; i < 64 && fiber; i++) {
      const sn = fiber.stateNode;
      if (sn && sn.props && sn.props.editorState && typeof sn.props.onChange === "function") return sn;
      fiber = fiber.return;
    }
    return null;
  }

  function findReduxStore() {
    const root = findEditorEl() || document.getElementById("react-root");
    if (!root) return null;
    const key = Object.keys(root).find((k) =>
      k.startsWith("__reactFiber$") || k.startsWith("__reactContainer$") || k.startsWith("__reactInternalInstance$")
    );
    if (!key) return null;
    let fallback = null;
    let fiber = root[key];
    for (let i = 0; i < 1000 && fiber; i++) {
      const st = fiber.memoizedProps && fiber.memoizedProps.store;
      if (st && typeof st.dispatch === "function" && typeof st.getState === "function") {
        let state = null;
        try { state = st.getState(); } catch (_) {}
        if (state && typeof state === "object" && state.entities) return st;
        if (!fallback) fallback = st;
      }
      fiber = fiber.return;
    }
    return fallback;
  }

  // ---------- 合成粘贴 + O(B) 单趟 Draft.js 原子块替换 ----------
  function dispatchHtmlPaste(html, plain) {
    const el = findEditorEl();
    if (!el) return false;
    if (typeof el.focus === "function") el.focus();
    const dt = new DataTransfer();
    dt.setData("text/html", html);
    dt.setData("text/plain", plain || html.replace(/<[^>]*>/g, ""));
    const ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
    if (ev.clipboardData !== dt) Object.defineProperty(ev, "clipboardData", { value: dt });
    el.dispatchEvent(ev);
    return true;
  }

  // O(B) 统计当前 Draft.js blockMap 中已出现的标记数量
  function countPresentMarkers(contentState, markerSet) {
    let count = 0;
    contentState.getBlockMap().forEach((block) => {
      if (block.getType() === "atomic") return;
      const txt = (block.getText() || "").trim();
      if (markerSet.has(txt)) count++;
    });
    return count;
  }

  async function waitForMarkers(plan, timeoutMs = 3500) {
    const markerSet = new Set(plan.map((p) => p.marker));
    const deadline = performance.now() + timeoutMs;
    let best = { sn: null, present: 0 };
    while (true) {
      checkAbort();
      const sn = findDraftStateNode();
      const cs = sn && sn.props && sn.props.editorState && sn.props.editorState.getCurrentContent();
      const present = cs ? countPresentMarkers(cs, markerSet) : 0;
      if (sn && present >= best.present) best = { sn, present };
      if ((sn && present === markerSet.size) || performance.now() >= deadline) break;
      await nextFrame();
    }
    return best;
  }

  function registerPrevMediaKeys(entityKeys) {
    if (!entityKeys || !entityKeys.length) return false;
    const store = findReduxStore();
    if (!store) return false;
    try {
      const prev = (store.getState() && store.getState().articleEntities && store.getState().articleEntities.prevMediaEntityKeys) || [];
      const merged = Array.from(new Set(prev.concat(entityKeys.map(String))));
      store.dispatch({ type: "rweb/articleEntities/SET_PREV_MEDIA_ENTITY_KEYS", meta: { prevMediaEntityKeys: merged } });
      return true;
    } catch (_) {
      return false;
    }
  }

  // O(B) 单趟遍历 blockMap,将所有匹配标记一次性转换为 Draft.js atomic 实体块
  async function replaceMarkersBatch(sn, plan) {
    const editorState = sn.props.editorState;
    const EditorStateCtor = editorState.constructor;
    const SelectionCtor = editorState.getSelection().constructor;
    let cs = editorState.getCurrentContent();
    const blockMap = cs.getBlockMap();

    const sampleAtomic = blockMap.find((b) => b.getType() === "atomic");
    const sampleBlock = sampleAtomic || blockMap.find((b) => b.getCharacterList().get(0));
    if (!sampleBlock) return { okCount: 0, failMarkers: plan.map((p) => p.marker) };

    const CharListCtor = sampleBlock.getCharacterList().constructor;
    const sampleChar = sampleBlock.getCharacterList().get(0);
    if (!sampleChar || typeof sampleChar.set !== "function") {
      return { okCount: 0, failMarkers: plan.map((p) => p.marker) };
    }

    // 建立 marker -> op 的 O(1) 索引
    const planByMarker = new Map();
    for (const item of plan) planByMarker.set(item.marker, item.op);

    // 单趟扫描收集 (blockKey -> marker)
    const matched = [];
    blockMap.forEach((block, key) => {
      if (block.getType() === "atomic") return;
      const txt = (block.getText() || "").trim();
      if (planByMarker.has(txt)) matched.push({ key, marker: txt, op: planByMarker.get(txt), block });
    });

    if (!matched.length) return { okCount: 0, failMarkers: plan.map((p) => p.marker) };

    let nextBlockMap = cs.getBlockMap();
    const mediaKeys = [];
    const okSet = new Set();

    for (const item of matched) {
      const { key, marker, op, block } = item;
      cs = cs.createEntity(op.entityType, op.mutability || "IMMUTABLE", op.data || {});
      const ek = cs.getLastCreatedEntityKey();
      const ch = sampleChar.set("entity", ek);
      const charList = CharListCtor([ch]);
      const atomicBlock = (sampleAtomic || block).merge({
        key,
        type: "atomic",
        text: " ",
        characterList: charList,
        depth: 0,
      });
      nextBlockMap = nextBlockMap.set(key, atomicBlock);
      if (op.entityType === "MEDIA") {
        cs = cs.mergeEntityData(ek, { entityKey: ek });
        mediaKeys.push(String(ek));
      }
      okSet.add(marker);
    }

    cs = cs.set("blockMap", nextBlockMap);
    const lastKey = nextBlockMap.last().getKey();
    const sel = SelectionCtor.createEmpty(lastKey);
    cs = cs.set("selectionBefore", sel).set("selectionAfter", sel);

    let nextState = EditorStateCtor.push(editorState, cs, "insert-fragment");
    nextState = EditorStateCtor.moveSelectionToEnd(nextState);

    if (mediaKeys.length && registerPrevMediaKeys(mediaKeys)) {
      await nextFrame();
      await nextFrame();
      sn = findDraftStateNode() || sn;
    }

    sn.props.onChange(nextState);
    const failMarkers = plan.filter((p) => !okSet.has(p.marker)).map((p) => p.marker);
    return { okCount: okSet.size, failMarkers };
  }

  async function waitEditorCommit(sn, prevState, timeoutMs = 1500) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      if (sn.props.editorState !== prevState) return true;
      await nextFrame();
    }
    return false;
  }

  // O(B) 单趟回退或清理残留标记
  function cleanupMarkers(sn, prefix, fallbackByMarker) {
    const editorState = sn.props.editorState;
    const EditorStateCtor = editorState.constructor;
    const SelectionCtor = editorState.getSelection().constructor;
    const cs = editorState.getCurrentContent();
    let blockMap = cs.getBlockMap();
    let changed = 0;

    blockMap.forEach((block, key) => {
      if (block.getType() === "atomic") return;
      const txt = (block.getText() || "").trim();
      if (!txt.startsWith(prefix)) return;
      const fallback = fallbackByMarker && fallbackByMarker.get(txt);
      if (fallback) {
        const CharMeta = block.getCharacterList().get(0) && block.getCharacterList().get(0).constructor;
        const emptyChar = CharMeta ? CharMeta.create({}) : undefined;
        const cl = block.getCharacterList().clear().toArray().concat(new Array(fallback.length).fill(emptyChar));
        blockMap = blockMap.set(key, block.merge({ text: fallback, characterList: cl }));
      } else {
        blockMap = blockMap.delete(key);
      }
      changed++;
    });

    if (!changed) return 0;
    const lastKey = blockMap.last() ? blockMap.last().getKey() : null;
    const sel = lastKey ? SelectionCtor.createEmpty(lastKey) : editorState.getSelection();
    const nextCs = cs.set("blockMap", blockMap).set("selectionBefore", sel).set("selectionAfter", sel);
    let nextState = EditorStateCtor.push(editorState, nextCs, "remove-range");
    nextState = EditorStateCtor.moveSelectionToEnd(nextState);
    sn.props.onChange(nextState);
    return changed;
  }

  // ---------- 标题、封面与 Redux 水合 ----------
  async function gqlPost(opName, body) {
    const qid = queryIdOf(opName);
    if (!qid) return { ok: false, status: 0, body: "no queryId for " + opName };
    const res = await fetch(`https://x.com/i/api/graphql/${qid}/${opName}`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bearer || PUBLIC_BEARER}`,
        "x-csrf-token": getCsrf(),
        "x-twitter-active-user": "yes",
        "x-twitter-auth-type": "OAuth2Session",
      },
      body: JSON.stringify(Object.assign({}, body, { queryId: qid })),
    });
    const text = await res.text().catch(() => "");
    return { ok: res.ok, status: res.status, body: res.ok ? "" : text.slice(0, 200) };
  }

  function findCoverInObj(obj, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 8) return null;
    if (obj.cover_media && typeof obj.cover_media === "object" && obj.cover_media.media_id) return obj.cover_media;
    for (const v of Object.values(obj)) {
      const hit = findCoverInObj(v, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  async function fetchCoverEntity(articleId) {
    const qid = queryIdOf("ArticleEntityResultByRestId");
    if (!qid || !articleId) return null;
    try {
      const url = `https://x.com/i/api/graphql/${qid}/ArticleEntityResultByRestId?variables=${encodeURIComponent(JSON.stringify({ articleEntityId: String(articleId) }))}&features=${encodeURIComponent(JSON.stringify(GQL_FEATURES))}`;
      const res = await fetch(url, {
        credentials: "include",
        headers: {
          Authorization: `Bearer ${bearer || PUBLIC_BEARER}`,
          "x-csrf-token": getCsrf(),
          "x-twitter-active-user": "yes",
          "x-twitter-auth-type": "OAuth2Session",
        },
      });
      if (!res.ok) return null;
      return findCoverInObj(await res.json().catch(() => null));
    } catch (_) {
      return null;
    }
  }

  function readReduxArticle(store, articleId) {
    try {
      const slice = store.getState().entities.articleEntities;
      if (!slice || typeof slice !== "object") return null;
      const key = String(articleId);
      return (slice.entities && slice.entities[key]) || slice[key] || null;
    } catch (_) {
      return null;
    }
  }

  async function hydrateRedux(articleId, payload, verifyFn) {
    if (!articleId || !payload) return { ok: false };
    const store = findReduxStore();
    if (!store) return { ok: false, error: "redux_unavailable" };
    const delays = [80, 150, 250, 350, 450];
    for (let i = 0; i < delays.length; i++) {
      try {
        store.dispatch({
          type: "rweb/entities/articleEntities/UPDATE_ONE",
          meta: { entityId: String(articleId), entityNamespace: "articleEntities" },
          payload,
        });
      } catch (e) {
        return { ok: false, error: String(e && e.message || e) };
      }
      if (verifyFn(readReduxArticle(store, articleId))) return { ok: true, attempts: i + 1 };
      await sleep(delays[i]);
      checkAbort();
    }
    return { ok: false };
  }

  function isVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0";
  }

  function findTitleField() {
    const direct = document.querySelector('[data-article-part="title"]');
    if (direct && isVisible(direct)) return direct;
    const bodyEl = findEditorEl();
    const candidates = Array.from(document.querySelectorAll('input[type="text"], textarea, [contenteditable="true"]'))
      .filter((el) => el !== bodyEl && isVisible(el));
    let best = null, bestScore = 0;
    for (const el of candidates) {
      const meta = [
        el.getAttribute("aria-label") || "",
        el.getAttribute("placeholder") || "",
        el.getAttribute("data-testid") || "",
      ].join(" ").toLowerCase();
      const r = el.getBoundingClientRect();
      let score = 0;
      if (/title|标题|add title|输入标题/.test(meta)) score += 10;
      if (r.top < 420) score += 4;
      if (r.width > 240) score += 2;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    return best;
  }

  async function setTitleUi(title) {
    const el = findTitleField();
    if (!el) return false;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value") && Object.getOwnPropertyDescriptor(proto, "value").set;
      if (setter) setter.call(el, String(title));
      else el.value = String(title);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el.focus();
      await nextFrame();
      document.execCommand("selectAll", false);
      document.execCommand("insertText", false, String(title));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    await nextFrame();
    return true;
  }

  // ---------- 主执行流 ----------
  async function runImport(req) {
    aborted = false;
    const { html, plain, plan = [], markerPrefix, title, coverMediaId, serverSaved, mediaEntities } = req;
    const editorEl = findEditorEl();
    let sn = findDraftStateNode();
    const isLexical = !sn && !!(editorEl && (
      editorEl.matches('[data-lexical-editor="true"], [data-article-part="body"], .x-article-editor') ||
      editorEl.closest('[data-lexical-editor="true"], [data-article-part="body"], .x-article-editor')
    ));
    if (!sn && !isLexical) {
      emit("error", { error: "editor_not_found" });
      return;
    }

    const articleId = getArticleId();
    const summary = { atomicOk: 0, atomicFail: 0, imgOk: 0, imgFail: 0, mediaHydrated: 0, coverHydrated: false };
    const totalMedia = plan.filter((p) => p.op && p.op.entityType === "MEDIA").length;

    // Lexical 编辑器分支
    if (isLexical) {
      summary.editor = "lexical";
      const willReload = !!(serverSaved && (plan.length > 0 || coverMediaId));
      const lexTasks = [];
      if (title) {
        lexTasks.push((async () => {
          checkAbort();
          // 即将静默刷新从服务端加载完整草稿时,不要先改前端标题输入框(避免把页面标脏触发 beforeunload 确认框)
          if (!willReload || !articleId) await setTitleUi(title);
          if (articleId) {
            await gqlPost("ArticleEntityUpdateTitle", {
              variables: { articleEntityId: articleId, title: String(title) },
              features: GQL_FEATURES,
            });
          }
        })().catch(() => {}));
      }
      if (coverMediaId && articleId) {
        lexTasks.push((async () => {
          checkAbort();
          await gqlPost("ArticleEntityUpdateCoverMedia", {
            variables: { articleEntityId: articleId, coverMedia: { media_id: String(coverMediaId), media_category: "DraftTweetImage" } },
            features: GQL_FEATURES,
          });
        })().catch(() => {}));
      }
      if (lexTasks.length) await Promise.all(lexTasks);

      if (willReload) {
        summary.atomicOk = plan.length;
        summary.imgOk = totalMedia;
        summary.reloaded = true;
        emit("done", { summary });
        setTimeout(() => {
          try {
            window.onbeforeunload = null;
            window.addEventListener("beforeunload", (ev) => { ev.stopImmediatePropagation(); }, { capture: true, once: true });
          } catch (_) {}
          location.reload();
        }, 250);
        return;
      }
      dispatchHtmlPaste(html, plain);
      summary.atomicOk = serverSaved ? plan.length : 0;
      summary.atomicFail = serverSaved ? 0 : plan.length;
      emit("done", { summary });
      return;
    }

    // Draft.js 编辑器分支:高性能单趟批量水合
    emit("stage", { stage: "pasting" });
    dispatchHtmlPaste(html, plain);
    checkAbort();

    let failedPlan = plan;
    if (plan.length) {
      emit("stage", { stage: "hydrating", total: plan.length });
      const ready = await waitForMarkers(plan);
      if (ready.sn) sn = ready.sn;
      const prevState = sn.props.editorState;
      const res = await replaceMarkersBatch(sn, plan);
      summary.atomicOk = res.okCount;
      if (res.okCount > 0) await waitEditorCommit(sn, prevState);
      const failSet = new Set(res.failMarkers);
      failedPlan = plan.filter((p) => failSet.has(p.marker));
    }

    summary.atomicFail = failedPlan.length;
    summary.imgFail = failedPlan.filter((p) => p.op && p.op.entityType === "MEDIA").length;
    summary.imgOk = totalMedia - summary.imgFail;

    // 清理或回退任何未替换的标记
    if (markerPrefix) {
      const fbMap = new Map();
      for (const item of failedPlan) {
        if (item.op && item.op.fallbackText) fbMap.set(item.marker, item.op.fallbackText);
      }
      const prevState = sn.props.editorState;
      const cleaned = cleanupMarkers(sn, markerPrefix, fbMap);
      if (cleaned > 0) await waitEditorCommit(sn, prevState);
    }

    const savePromise = (serverSaved || !plan.length) ? null : waitServerSave(5000);

    // 并行同步标题与封面
    const sideTasks = [];
    let coverEntity = null;
    if (title) {
      sideTasks.push((async () => {
        checkAbort();
        await setTitleUi(title);
        if (articleId) {
          await gqlPost("ArticleEntityUpdateTitle", {
            variables: { articleEntityId: articleId, title: String(title) },
            features: GQL_FEATURES,
          });
        }
      })().catch(() => {}));
    }
    if (coverMediaId && articleId) {
      sideTasks.push((async () => {
        checkAbort();
        const r = await gqlPost("ArticleEntityUpdateCoverMedia", {
          variables: { articleEntityId: articleId, coverMedia: { media_id: String(coverMediaId), media_category: "DraftTweetImage" } },
          features: GQL_FEATURES,
        });
        if (r && r.ok) coverEntity = await fetchCoverEntity(articleId);
      })().catch(() => {}));
    }
    if (sideTasks.length) await Promise.all(sideTasks);
    if (savePromise) {
      checkAbort();
      const sv = await savePromise;
      summary.saveConfirmed = !!(sv && sv.ok);
    }

    // 并行水合 Redux media_entities 与 cover_media
    const hydrateTasks = [];
    if (articleId && Array.isArray(mediaEntities) && mediaEntities.length) {
      hydrateTasks.push(
        hydrateRedux(articleId, { media_entities: mediaEntities }, (ent) =>
          ent && Array.isArray(ent.media_entities) && ent.media_entities.length >= mediaEntities.length
        ).then((r) => { if (r && r.ok) summary.mediaHydrated = mediaEntities.length; })
      );
    }
    if (articleId && coverEntity && coverEntity.media_id) {
      const cid = String(coverEntity.media_id);
      hydrateTasks.push(
        hydrateRedux(articleId, { cover_media: coverEntity }, (ent) =>
          ent && ent.cover_media && String(ent.cover_media.media_id) === cid
        ).then((r) => { summary.coverHydrated = !!(r && r.ok); })
      );
    }
    if (hydrateTasks.length) await Promise.all(hydrateTasks);

    emit("done", { summary });
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const msg = e.data;
    if (!msg || msg.source !== SRC_IN) return;
    if (msg.kind === "ping") {
      scanWebpackOps();
      emit("ready", { bearer: bearer || PUBLIC_BEARER, ops: Object.assign({}, FALLBACK_OPS, ops) });
      return;
    }
    if (msg.nonce !== NONCE) return;
    if (msg.kind === "cancel") { aborted = true; return; }
    if (msg.kind === "query-auth") {
      scanWebpackOps();
      emit("auth", { bearer: bearer || PUBLIC_BEARER, ops: Object.assign({}, FALLBACK_OPS, ops) });
      return;
    }
    if (msg.kind === "run") {
      runImport(msg.payload || {}).catch((err) => {
        emit("error", { error: String(err && err.message || err), name: err && err.name || "Error" });
      });
    }
  });

  emit("ready", { bearer: bearer || PUBLIC_BEARER, ops: Object.assign({}, FALLBACK_OPS, ops) });
})();
