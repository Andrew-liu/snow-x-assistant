// X 长文 (X Articles) 高性能 Markdown 一键导入模块(独立开关)。
// 核心优化:
//   1. 流水线并发(边拉取/渲染表格边上传 upload.x.com,无全局等待栅栏)+ URL/封面去重复用;
//   2. 零 Base64 传输路径(本地 File / Canvas toBlob / CORS 直连均直接二进制分片上传);
//   3. O(B) 单趟 Draft.js 批量原子块替换 + 自适应退避 Redux 水合,免刷新即时渲染;
//   4. 仅在 /compose/articles 路由激活,对其余 X 页面零 DOM 与事件开销。
(() => {
  "use strict";
  const P = window.SnowXParse;
  const C = window.SnowXCommon;
  const I = window.SnowXI18n;
  const B = window.SnowXBadge;
  const M = window.SnowXMarkdown;
  if (!P || !C || !I || !B || !M) return;

  const T = (k, v) => I.t(k, v);
  const E = (tag, cls, text) => B.el(tag, cls, text);

  const SRC_OUT = "sxa-md-ctrl";
  const SRC_IN = "sxa-md-main";
  const UPLOAD_URL = "https://upload.x.com/i/media/upload.json";
  const CHUNK_BYTES = 5 * 1024 * 1024;
  const IMG_CONCURRENCY = 6;
  const VID_CONCURRENCY = 2;
  const MAX_IMG_BYTES = 16 * 1024 * 1024;
  const MAX_VID_BYTES = 48 * 1024 * 1024;
  const PUBLIC_BEARER = "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
  const GQL_FEATURES = Object.freeze({
    profile_label_improvements_pcf_label_in_post_enabled: true,
    responsive_web_profile_redirect_enabled: true,
    rweb_tipjar_consumption_enabled: false,
    verified_phone_label_enabled: false,
    responsive_web_graphql_timeline_navigation_enabled: true,
  });
  const FALLBACK_OPS = Object.freeze({
    ArticleEntityUpdateContent: "FMC9CKP145f5wgXYCsmtiA",
    ArticleEntityResultByRestId: "eUiP53I_YemhBOI2TMCI3A",
    ArticleEntityUpdateTitle: "wTWiDSxOe1ZsImjXyuoiYw",
    ArticleEntityUpdateCoverMedia: "Rlvhkuecg1z_7O5vC2G1fQ",
  });
  const EDITOR_BODY_SEL = [
    '[data-article-part="body"]',
    ".public-DraftEditor-content",
    '[data-lexical-editor="true"]',
    ".x-article-editor",
    '[data-contents="true"] [contenteditable="true"]',
    'main [contenteditable="true"][role="textbox"]',
  ].join(", ");

  let settings = P.mergeSettings();
  let mainNonce = "";
  let mainBearer = PUBLIC_BEARER;
  let mainOps = Object.assign({}, FALLBACK_OPS);
  let mainReadyResolvers = [];
  let runCallbacks = null;
  let busy = false;
  let activeAbort = null;

  // 本地附件索引 (lowercase normalized path -> File) 与会话级只读目录句柄、封面选择状态
  const localFiles = new Map();
  let savedDirHandle = null;
  let skipMissingSignature = "";
  let customCoverFile = null;
  let coverChoice = "auto";
  let coverPreviewBlobUrl = "";

  // UI 节点
  let fabBtn = null;
  let modalEl = null;
  let modalUi = null;
  let modalOpen = false;
  let toastEl = null;
  let toastTimer = null;
  let dropOverlay = null;
  let dragDepth = 0;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isArticlePage() {
    return /^\/(?:compose\/articles|articles\/edit)(?:$|[/?#])/.test(location.pathname || "");
  }

  function getArticleId() {
    const m = /\/articles\/edit\/(\d+)/.exec(location.pathname || location.href || "");
    return m ? m[1] : "";
  }

  function syncTheme() {
    const dark = C.themeIsDark(settings);
    if (dark === null) return;
    const theme = dark ? "dark" : "light";
    if (document.documentElement.dataset.sxaTheme !== theme) document.documentElement.dataset.sxaTheme = theme;
  }

  // ---------- MAIN World 通信 ----------
  window.addEventListener("message", (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const msg = e.data;
    if (!msg || msg.source !== SRC_IN) return;
    if (msg.kind === "ready" || msg.kind === "auth") {
      if (msg.nonce) mainNonce = msg.nonce;
      if (msg.bearer) mainBearer = msg.bearer;
      if (msg.ops && typeof msg.ops === "object") mainOps = Object.assign({}, mainOps, msg.ops);
      if (msg.kind === "ready" && mainReadyResolvers.length) {
        const list = mainReadyResolvers.splice(0);
        for (const ok of list) ok(true);
      }
      return;
    }
    if (mainNonce && msg.nonce !== mainNonce) return;
    if (!runCallbacks) return;
    if (msg.kind === "stage") {
      runCallbacks.onStage && runCallbacks.onStage(msg);
    } else if (msg.kind === "done") {
      const cb = runCallbacks;
      runCallbacks = null;
      cb.resolve(msg.summary || {});
    } else if (msg.kind === "error") {
      const cb = runCallbacks;
      runCallbacks = null;
      const err = new Error(msg.error || "main_error");
      if (msg.name) err.name = msg.name;
      cb.reject(err);
    }
  });

  function ensureMainBridge(timeoutMs = 3000) {
    if (mainNonce) {
      window.postMessage({ source: SRC_OUT, kind: "query-auth", nonce: mainNonce }, location.origin);
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        mainReadyResolvers = mainReadyResolvers.filter((fn) => fn !== done);
        resolve(!!mainNonce);
      }, timeoutMs);
      const done = (ok) => { clearTimeout(timer); resolve(ok); };
      mainReadyResolvers.push(done);
      window.postMessage({ source: SRC_OUT, kind: "ping" }, location.origin);
    });
  }

  function sendMainRun(payload, signal, onStage) {
    return new Promise((resolve, reject) => {
      if (!mainNonce) { reject(new Error("main_bridge_unavailable")); return; }
      const onAbort = () => {
        window.postMessage({ source: SRC_OUT, kind: "cancel", nonce: mainNonce }, location.origin);
        if (runCallbacks) {
          const cb = runCallbacks;
          runCallbacks = null;
          cb.reject(new DOMException("Import cancelled", "AbortError"));
        }
      };
      if (signal) {
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener("abort", onAbort, { once: true });
      }
      runCallbacks = {
        onStage,
        resolve: (v) => { signal && signal.removeEventListener("abort", onAbort); resolve(v); },
        reject: (e) => { signal && signal.removeEventListener("abort", onAbort); reject(e); },
      };
      window.postMessage({ source: SRC_OUT, kind: "run", nonce: mainNonce, payload }, location.origin);
    });
  }

  // ---------- X Auth & GraphQL Helpers ----------
  function getCsrf() {
    const m = /(?:^|;\s*)ct0=([^;]+)/.exec(document.cookie || "");
    return m ? m[1] : "";
  }

  function xHeaders(extra) {
    const ct0 = getCsrf();
    if (!ct0) throw new Error(T("md.err.noLogin"));
    return Object.assign({
      Authorization: `Bearer ${mainBearer || PUBLIC_BEARER}`,
      "x-csrf-token": ct0,
      "x-twitter-auth-type": "OAuth2Session",
      "x-twitter-active-user": "yes",
    }, extra || {});
  }

  function mediaCategoriesFor(mime) {
    const m = String(mime || "").toLowerCase();
    if (m.startsWith("video/")) return { upload: "amplify_video", entity: "AmplifyVideo" };
    if (m === "image/gif") return { upload: "tweet_gif", entity: "DraftTweetGif" };
    return { upload: "tweet_image", entity: "DraftTweetImage" };
  }

  function guessMime(nameOrUrl) {
    const m = /\.(png|jpe?g|gif|webp|bmp|avif|mp4|m4v|mov|webm)(?:[?#]|$)/i.exec(String(nameOrUrl || ""));
    if (!m) return "image/png";
    const ext = m[1].toLowerCase();
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "mp4" || ext === "m4v") return "video/mp4";
    if (ext === "mov") return "video/quicktime";
    if (ext === "webm") return "video/webm";
    return "image/" + ext;
  }

  function base64ToBlob(base64, mime) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || "application/octet-stream" });
  }

  function sendBg(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r || null); });
      } catch (_) { resolve(null); }
    });
  }

  // ---------- 媒体获取 (本地 Blob → data URI → CORS 直连 → 后台兜底) ----------
  async function acquireMediaBlob(source, kind, signal) {
    const src = String(source || "").trim();
    if (!src) return { ok: false, error: "empty_source" };

    // 1. data: URI (浏览器原生解码,无 JS atob 循环)
    if (src.startsWith("data:")) {
      try {
        const res = await fetch(src, { signal });
        const blob = await res.blob();
        const limit = kind === "video" ? MAX_VID_BYTES : MAX_IMG_BYTES;
        if (blob.size > limit) return { ok: false, error: "too_large" };
        const mime = blob.type || "image/png";
        return { ok: true, blob, mime, fileName: "media." + (mime.split("/")[1] || "png") };
      } catch (e) {
        return { ok: false, error: String(e && e.message || e) };
      }
    }

    // 2. 本地相对/Vault 路径 → 直接返回原始 File (零 Base64)
    if (M.isLocalSource(src)) {
      const file = M.matchLocalFile(src, localFiles);
      if (!file) return { ok: false, error: "local_missing" };
      const limit = kind === "video" ? MAX_VID_BYTES : MAX_IMG_BYTES;
      if (file.size > limit) return { ok: false, error: "too_large" };
      const mime = file.type || guessMime(file.name);
      return { ok: true, blob: file, mime, fileName: file.name || "image.png" };
    }

    // 3. 远程 HTTPS: 先尝试高速直连 CORS fetch (直接产出 Blob, 零 Base64 / 零 IPC)
    const normalizedUrl = src.startsWith("//") ? "https:" + src : src;
    try {
      const ctrl = new AbortController();
      const onOuterAbort = () => ctrl.abort();
      if (signal) {
        if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        signal.addEventListener("abort", onOuterAbort, { once: true });
      }
      const timer = setTimeout(() => ctrl.abort(), kind === "video" ? 30000 : 12000);
      try {
        const res = await fetch(normalizedUrl, { mode: "cors", credentials: "omit", signal: ctrl.signal });
        if (res.ok) {
          const blob = await res.blob();
          const mime = (blob.type || "").split(";")[0].trim() || guessMime(normalizedUrl);
          const limit = kind === "video" ? MAX_VID_BYTES : MAX_IMG_BYTES;
          if (blob.size > 0 && blob.size <= limit && /^(?:image|video)\//i.test(mime)) {
            const name = decodeURIComponent(new URL(normalizedUrl).pathname.split("/").pop() || "image.png").slice(0, 80);
            return { ok: true, blob, mime, fileName: name };
          }
        }
      } finally {
        clearTimeout(timer);
        signal && signal.removeEventListener("abort", onOuterAbort);
      }
    } catch (e) {
      if (signal && signal.aborted) throw e;
      // CORS 阻止时走后台代理兜底
    }

    // 4. 后台代理拉取 (需要用户授予可选跨站权限,内置 SSRF/内网拦截)
    const bg = await sendBg({ type: "sxa-fetch-media", url: normalizedUrl, kind });
    if (bg && bg.ok && bg.base64) {
      const blob = base64ToBlob(bg.base64, bg.mime);
      const name = decodeURIComponent(new URL(normalizedUrl).pathname.split("/").pop() || "image.png").slice(0, 80);
      return { ok: true, blob, mime: bg.mime, fileName: name };
    }
    return { ok: false, error: (bg && bg.error) || "cors_blocked" };
  }

  // ---------- 高清自适应 Canvas 表格转 PNG (直接输出 Blob, 零 Base64) ----------
  function renderTableToBlob(table, isDark) {
    return new Promise((resolve) => {
      try {
        const headers = table.headers || [];
        const rows = table.rows || [];
        const aligns = table.alignments || [];
        const cols = headers.length;
        if (!cols) { resolve({ ok: false, error: "empty_table" }); return; }

        const dpr = 2;
        const fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
        const headFont = `700 14px ${fontFamily}`;
        const bodyFont = `400 13.5px ${fontFamily}`;
        const padX = 16;
        const headPadY = 12;
        const bodyPadY = 10;
        const lineH = 21;
        const outerPad = 16;
        const minColW = 72;
        const maxTableW = 1040;

        const palette = isDark
          ? { bg: "#0f1419", card: "#16181c", headBg: "#1e2732", stripeBg: "#1a1f25", border: "#2f3336", headInk: "#f7f9f9", bodyInk: "#e7e9ea" }
          : { bg: "#ffffff", card: "#ffffff", headBg: "#f0f4f8", stripeBg: "#f8fafc", border: "#cfd9de", headInk: "#0f1419", bodyInk: "#0f1419" };

        const measureCanvas = document.createElement("canvas");
        const mctx = measureCanvas.getContext("2d");

        function wrapText(text, maxW, font) {
          mctx.font = font;
          const raw = String(text || "").replace(/\r\n?/g, "\n");
          const out = [];
          for (const para of raw.split("\n")) {
            if (!para) { out.push(""); continue; }
            let line = "";
            for (const ch of para) {
              const cand = line + ch;
              if (line && mctx.measureText(cand).width > maxW) {
                out.push(line);
                line = ch === " " ? "" : ch;
              } else {
                line = cand;
              }
            }
            if (line) out.push(line);
          }
          return out.length ? out : [""];
        }

        // 估算每列自然宽度
        const natural = new Array(cols).fill(minColW);
        mctx.font = headFont;
        for (let c = 0; c < cols; c++) {
          natural[c] = Math.max(natural[c], Math.ceil(mctx.measureText(headers[c] || "").width));
        }
        mctx.font = bodyFont;
        for (const r of rows) {
          for (let c = 0; c < cols; c++) {
            const w = Math.ceil(mctx.measureText(r[c] || "").width);
            if (w > natural[c]) natural[c] = Math.min(w, 420);
          }
        }

        const innerBudget = maxTableW - outerPad * 2 - cols * padX * 2;
        let textWidths = natural.slice();
        const sumNatural = textWidths.reduce((a, b) => a + b, 0);
        if (sumNatural > innerBudget) {
          const scale = innerBudget / sumNatural;
          textWidths = textWidths.map((w) => Math.max(minColW, Math.floor(w * scale)));
        }
        const colWidths = textWidths.map((w) => w + padX * 2);
        const tableW = colWidths.reduce((a, b) => a + b, 0);

        const layoutRows = [];
        const hCells = headers.map((txt, c) => wrapText(txt, textWidths[c], headFont));
        const hLines = Math.max(1, ...hCells.map((l) => l.length));
        layoutRows.push({ head: true, cells: hCells, h: hLines * lineH + headPadY * 2 });

        for (const r of rows) {
          const bCells = headers.map((_, c) => wrapText(r[c] || "", textWidths[c], bodyFont));
          const bLines = Math.max(1, ...bCells.map((l) => l.length));
          layoutRows.push({ head: false, cells: bCells, h: bLines * lineH + bodyPadY * 2 });
        }

        const tableH = layoutRows.reduce((a, r) => a + r.h, 0);
        const W = Math.max(tableW + outerPad * 2, 420);
        const H = tableH + outerPad * 2;
        const startX = Math.floor((W - tableW) / 2);

        const canvas = document.createElement("canvas");
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        const ctx = canvas.getContext("2d");
        ctx.scale(dpr, dpr);
        ctx.textBaseline = "top";

        // 背景
        ctx.fillStyle = palette.bg;
        ctx.fillRect(0, 0, W, H);

        // 圆角裁剪绘制表格卡片
        const radius = 12;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(startX, outerPad, tableW, tableH, radius);
        ctx.clip();

        let y = outerPad;
        layoutRows.forEach((row, rIdx) => {
          ctx.fillStyle = row.head ? palette.headBg : (rIdx % 2 === 0 ? palette.stripeBg : palette.card);
          ctx.fillRect(startX, y, tableW, row.h);

          if (rIdx > 0) {
            ctx.fillStyle = palette.border;
            ctx.fillRect(startX, y, tableW, 1);
          }

          ctx.font = row.head ? headFont : bodyFont;
          ctx.fillStyle = row.head ? palette.headInk : palette.bodyInk;
          const py = row.head ? headPadY : bodyPadY;

          let x = startX;
          for (let c = 0; c < cols; c++) {
            const cw = colWidths[c];
            if (c > 0) {
              ctx.fillStyle = palette.border;
              ctx.fillRect(x, y, 1, row.h);
              ctx.fillStyle = row.head ? palette.headInk : palette.bodyInk;
            }
            const align = aligns[c] || "left";
            const lines = row.cells[c];
            lines.forEach((ln, li) => {
              let tx = x + padX;
              if (align === "center") tx = x + cw / 2;
              else if (align === "right") tx = x + cw - padX;
              ctx.textAlign = align;
              ctx.fillText(ln, tx, y + py + li * lineH);
            });
            x += cw;
          }
          y += row.h;
        });
        ctx.restore();

        // 外边框
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(startX + 0.5, outerPad + 0.5, tableW - 1, tableH - 1, radius);
        ctx.stroke();

        canvas.toBlob((blob) => {
          if (blob && blob.size > 0) {
            resolve({ ok: true, blob, mime: "image/png", fileName: "table.png" });
          } else {
            resolve({ ok: false, error: "canvas_blob_failed" });
          }
        }, "image/png");
      } catch (e) {
        resolve({ ok: false, error: String(e && e.message || e) });
      }
    });
  }

  // ---------- X 分片媒体上传 (upload.x.com) ----------
  function uploadEndpoint(params) {
    const u = new URL(UPLOAD_URL);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    return u.href;
  }

  async function readJsonOrThrow(step, res) {
    const txt = await res.text().catch(() => "");
    if (!res.ok) throw new Error(`${step} failed: ${res.status} ${txt.slice(0, 160)}`);
    if (!txt) return null;
    try { return JSON.parse(txt); } catch (_) { throw new Error(`${step} bad JSON`); }
  }

  async function pollMediaStatus(mediaId, info, isVideo, signal) {
    let cur = info;
    const maxTries = isVideo ? 240 : 12;
    for (let i = 0; i < maxTries; i++) {
      if (!cur || cur.state === "succeeded") return;
      if (cur.state === "failed") throw new Error("media_processing_failed");
      await sleep(Math.max(1, Number(cur.check_after_secs) || 1) * 1000);
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      const res = await fetch(uploadEndpoint({ command: "STATUS", media_id: mediaId }), {
        method: "GET",
        credentials: "include",
        headers: xHeaders(),
        signal,
      });
      const json = await readJsonOrThrow("STATUS", res);
      cur = json && json.processing_info;
    }
    throw new Error("media_processing_timeout");
  }

  async function uploadBlobOnce(blob, mime, fileName, uploadCategory, signal) {
    const isVideo = /^video\//i.test(mime);
    const initRes = await fetch(uploadEndpoint({
      command: "INIT",
      total_bytes: blob.size,
      media_type: mime,
      media_category: uploadCategory,
    }), {
      method: "POST",
      credentials: "include",
      headers: xHeaders(),
      signal,
    });
    const initJson = await readJsonOrThrow("INIT", initRes);
    const mediaId = (initJson && (initJson.media_id_string || (initJson.media_id !== undefined ? String(initJson.media_id) : ""))) || "";
    if (!mediaId) throw new Error("INIT returned no media_id");

    const segments = Math.max(1, Math.ceil(blob.size / CHUNK_BYTES));
    for (let idx = 0; idx < segments; idx++) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      const slice = blob.slice(idx * CHUNK_BYTES, Math.min((idx + 1) * CHUNK_BYTES, blob.size));
      const form = new FormData();
      form.set("media", slice, fileName || "media");
      const appRes = await fetch(uploadEndpoint({ command: "APPEND", media_id: mediaId, segment_index: idx }), {
        method: "POST",
        credentials: "include",
        headers: xHeaders(),
        body: form,
        signal,
      });
      if (!appRes.ok) {
        const errTxt = await appRes.text().catch(() => "");
        throw new Error(`APPEND failed: ${appRes.status} ${errTxt.slice(0, 120)}`);
      }
    }

    if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
    const finRes = await fetch(uploadEndpoint({ command: "FINALIZE", media_id: mediaId }), {
      method: "POST",
      credentials: "include",
      headers: xHeaders(),
      signal,
    });
    const finJson = await readJsonOrThrow("FINALIZE", finRes);
    if (finJson && finJson.processing_info) {
      await pollMediaStatus(mediaId, finJson.processing_info, isVideo, signal);
    }
    return mediaId;
  }

  function isRetryableUploadErr(err) {
    if (!err) return false;
    if (err.name === "AbortError") return false;
    const msg = String(err.message || err);
    if (/timed out/i.test(msg) || err instanceof TypeError) return true;
    const m = /failed: (\d{3})/.exec(msg);
    if (!m) return false;
    const code = Number(m[1]);
    return code >= 500 || code === 429 || code === 408;
  }

  async function uploadBlobWithRetry(blob, mime, fileName, uploadCategory, signal) {
    let lastErr;
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        return await uploadBlobOnce(blob, mime, fileName, uploadCategory, signal);
      } catch (e) {
        lastErr = e;
        if (attempt === 3 || !isRetryableUploadErr(e)) throw e;
        await sleep(500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200));
      }
    }
    throw lastErr;
  }

  // ---------- 流水线并发池 (边下载/渲染边上传 + 按 source 去重复用) ----------
  async function runPool(items, concurrency, signal, worker) {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) return;
        if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
        await worker(items[idx], idx);
      }
    });
    await Promise.all(runners);
  }

  async function normalizeCoverForUpload(file) {
    const mime = (file && file.type) || guessMime(file && file.name);
    if (mime === "image/png" || mime === "image/jpeg") {
      return { blob: file, mime, fileName: (file && file.name) || "cover.png" };
    }
    try {
      const bmp = await createImageBitmap(file);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = bmp.width;
        canvas.height = bmp.height;
        canvas.getContext("2d").drawImage(bmp, 0, 0);
        const png = await new Promise((r) => canvas.toBlob((b) => r(b), "image/png"));
        if (png && png.size > 0 && png.size <= MAX_IMG_BYTES) {
          return { blob: png, mime: "image/png", fileName: "cover.png" };
        }
      } finally {
        bmp.close && bmp.close();
      }
    } catch (_) {}
    return { blob: file, mime: mime || "image/png", fileName: (file && file.name) || "cover.png" };
  }

  async function runMediaPipeline(segments, coverSpec, tableMode, isDark, signal, onProgress) {
    const mediaMap = new Map();       // seg -> { ok, mediaId, mediaCategory, mime, error }
    const dedupPromises = new Map();  // source -> Promise<result>
    const imageJobs = [];
    const videoJobs = [];
    const tableJobs = [];

    for (const seg of segments) {
      if (seg.type === "image") imageJobs.push(seg);
      else if (seg.type === "video") videoJobs.push(seg);
      else if (seg.type === "table" && tableMode === "image") tableJobs.push(seg);
    }

    const coverFile = (coverSpec && typeof coverSpec === "object" && coverSpec.file) || null;
    const coverSource = typeof coverSpec === "string"
      ? coverSpec
      : ((coverSpec && !coverFile && coverSpec.source) || "");
    const coverInBody = !!(coverSource && imageJobs.some((seg) => seg.source === coverSource));
    const needSeparateCover = !!(coverFile || (coverSource && !coverInBody));
    const total = imageJobs.length + videoJobs.length + tableJobs.length + (needSeparateCover ? 1 : 0);
    let done = 0;
    const bump = () => { done++; onProgress && onProgress(done, total); };

    if (total > 0) onProgress && onProgress(0, total);

    function processSourceOnce(source, kind) {
      const key = `${kind}:${source}`;
      if (dedupPromises.has(key)) return dedupPromises.get(key);
      const p = (async () => {
        const fetched = await acquireMediaBlob(source, kind, signal);
        if (!fetched.ok) return { ok: false, error: fetched.error };
        const cats = mediaCategoriesFor(fetched.mime);
        const mediaId = await uploadBlobWithRetry(fetched.blob, fetched.mime, fetched.fileName, cats.upload, signal);
        return { ok: true, mediaId, mediaCategory: cats.entity, mime: fetched.mime };
      })().catch((e) => {
        if (e && e.name === "AbortError") throw e;
        return { ok: false, error: String(e && e.message || e) };
      });
      dedupPromises.set(key, p);
      return p;
    }

    // 所有图片 + 表格渲染 + 封面 进入同一高频流水线并行执行
    const fastTasks = [];
    for (const seg of imageJobs) {
      fastTasks.push(async () => {
        const res = await processSourceOnce(seg.source, "image");
        mediaMap.set(seg, res);
        bump();
      });
    }
    for (const seg of tableJobs) {
      fastTasks.push(async () => {
        try {
          const rendered = await renderTableToBlob(seg, isDark);
          if (!rendered.ok) {
            mediaMap.set(seg, { ok: false, error: rendered.error });
          } else {
            const mediaId = await uploadBlobWithRetry(rendered.blob, "image/png", "table.png", "tweet_image", signal);
            mediaMap.set(seg, { ok: true, mediaId, mediaCategory: "DraftTweetImage", mime: "image/png" });
          }
        } catch (e) {
          if (e && e.name === "AbortError") throw e;
          mediaMap.set(seg, { ok: false, error: String(e && e.message || e) });
        }
        bump();
      });
    }

    let coverResult = null;
    if (needSeparateCover) {
      fastTasks.push(async () => {
        if (coverFile) {
          try {
            if (coverFile.size > MAX_IMG_BYTES) {
              coverResult = { ok: false, error: "too_large" };
            } else {
              const norm = await normalizeCoverForUpload(coverFile);
              const mediaId = await uploadBlobWithRetry(norm.blob, norm.mime, norm.fileName, "tweet_image", signal);
              coverResult = { ok: true, mediaId, mediaCategory: "DraftTweetImage", mime: norm.mime };
            }
          } catch (e) {
            if (e && e.name === "AbortError") throw e;
            coverResult = { ok: false, error: String(e && e.message || e) };
          }
        } else {
          coverResult = await processSourceOnce(coverSource, "image");
        }
        bump();
      });
    }

    const pools = [];
    if (fastTasks.length) pools.push(runPool(fastTasks, IMG_CONCURRENCY, signal, (fn) => fn()));
    if (videoJobs.length) {
      pools.push(runPool(videoJobs, VID_CONCURRENCY, signal, async (seg) => {
        const res = await processSourceOnce(seg.source, "video");
        mediaMap.set(seg, res);
        bump();
      }));
    }
    if (pools.length) await Promise.all(pools);

    let coverMediaId = "";
    if (coverFile) {
      if (coverResult && coverResult.ok && coverResult.mediaId) coverMediaId = coverResult.mediaId;
    } else if (coverSource) {
      if (coverInBody) {
        const hit = imageJobs.find((seg) => seg.source === coverSource);
        const r = hit && mediaMap.get(hit);
        if (r && r.ok && r.mediaId && r.mime !== "image/gif") coverMediaId = r.mediaId;
      } else if (coverResult && coverResult.ok && coverResult.mediaId && coverResult.mime !== "image/gif") {
        coverMediaId = coverResult.mediaId;
      }
    }

    return { mediaMap, coverMediaId };
  }

  // ---------- 服务端直写与自适应 media_entities 解析 ----------
  async function saveArticleContentServer(articleId, contentState, signal) {
    const qid = mainOps.ArticleEntityUpdateContent || FALLBACK_OPS.ArticleEntityUpdateContent;
    if (!articleId || !qid) return { ok: false, error: "no_article_id" };
    try {
      const res = await fetch(`https://x.com/i/api/graphql/${qid}/ArticleEntityUpdateContent`, {
        method: "POST",
        credentials: "include",
        headers: xHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          variables: { article_entity: String(articleId), content_state: contentState },
          features: GQL_FEATURES,
          queryId: qid,
        }),
        signal,
      });
      const text = await res.text().catch(() => "");
      if (!res.ok) return { ok: false, error: `http_${res.status}` };
      const json = text ? JSON.parse(text) : {};
      if (Array.isArray(json.errors) && json.errors.length) {
        return { ok: false, error: json.errors.map((x) => x.message).join("; ") };
      }
      return { ok: true };
    } catch (e) {
      if (e && e.name === "AbortError") throw e;
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  function findMediaEntitiesDeep(obj, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 8) return null;
    if (Array.isArray(obj.media_entities)) return obj.media_entities;
    for (const v of Object.values(obj)) {
      const hit = findMediaEntitiesDeep(v, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  async function resolveMediaEntitiesAdaptive(articleId, wantedIds, signal) {
    if (!articleId || !wantedIds.size) return [];
    const qid = mainOps.ArticleEntityResultByRestId || FALLBACK_OPS.ArticleEntityResultByRestId;
    if (!qid) return [];
    const delays = [120, 200, 300, 450, 600];
    let latest = [];
    for (let i = 0; i < delays.length; i++) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        const url = `https://x.com/i/api/graphql/${qid}/ArticleEntityResultByRestId?variables=${encodeURIComponent(JSON.stringify({ articleEntityId: String(articleId) }))}&features=${encodeURIComponent(JSON.stringify(GQL_FEATURES))}`;
        const res = await fetch(url, { credentials: "include", headers: xHeaders(), signal });
        if (res.ok) {
          const arr = findMediaEntitiesDeep(await res.json().catch(() => null));
          if (Array.isArray(arr)) {
            latest = arr;
            const resolved = new Set(arr.filter((m) => m && m.media_key).map((m) => String(m.media_id)));
            let allReady = true;
            for (const id of wantedIds) {
              if (!resolved.has(id)) { allReady = false; break; }
            }
            if (allReady) return latest;
          }
        }
      } catch (e) {
        if (e && e.name === "AbortError") throw e;
      }
      if (i < delays.length - 1) await sleep(delays[i]);
    }
    return latest;
  }

  // ---------- 顶栏「文章 / 画笔」定位与自动新建草稿 ----------
  const ARTICLE_TITLE_RE = /^(?:文章|articles?)$/i;
  const CREATE_BTN_META_RE = /create|new\s*article|write|新建|撰写|撰寫|创作|创建|写文章|新規|作成|書く|작성/i;
  const CREATE_EXACT_RE = /^(?:create|compose|write|new\s*article|新建|撰写|撰寫|创作|创建|写文章|新規|作成|書く|작성)$/i;
  const EXCLUDE_ARIA_RE = /^(?:back|返回|more|更多|search|搜索|close|关闭|grok|menu|菜单)$/i;

  function isElVisible(el) {
    if (!el || !el.isConnected) return false;
    if ((modalEl && modalEl.contains(el)) || (toastEl && toastEl.contains(el))) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0";
  }

  function isExcludedNavButton(el) {
    if (!el || el === fabBtn || el.id === "sxa-md-fab") return true;
    if (!isElVisible(el)) return true;
    if (el.closest && el.closest('header[role="banner"], nav')) return true;
    if (el.getAttribute("data-slot") === "xds-menu-trigger") return true;
    const href = (el.getAttribute("href") || "").trim();
    if (href && /^\/compose\/(?:post|tweet|articles)(?:\/?(?:\?|#|$))/i.test(href)) return true;
    const aria = (el.getAttribute("aria-label") || "").trim();
    if (aria && EXCLUDE_ARIA_RE.test(aria)) return true;
    return false;
  }

  function findArticlesHeaderContext() {
    if (!isArticlePage()) return null;
    const titleCandidates = [];
    const seen = new Set();
    for (const sel of ['h1, h2, [role="heading"]', "span, div"]) {
      for (const el of document.querySelectorAll(sel)) {
        if (seen.has(el) || !isElVisible(el)) continue;
        seen.add(el);
        const txt = (el.textContent || "").trim();
        if (!ARTICLE_TITLE_RE.test(txt)) continue;
        // 避免匹配包裹了整页的大容器或外层重复包裹节点
        if (el.querySelector("button, a, [role='button'], [role='tab']")) continue;
        if (el.tagName === "DIV" && el.children.length > 0 && Array.from(el.children).some((ch) => ARTICLE_TITLE_RE.test((ch.textContent || "").trim()))) continue;
        const r = el.getBoundingClientRect();
        if (r.top < -10 || r.top > 180 || r.height < 14 || r.height > 64 || r.width > 240) continue;
        const isHeading = /^(?:H1|H2)$/.test(el.tagName) || el.getAttribute("role") === "heading";
        titleCandidates.push({ el, r, score: (isHeading ? 10 : 0) + (el.children.length === 0 ? 3 : 0) + (r.top < 100 ? 4 : 0) });
      }
      if (titleCandidates.length) break;
    }
    titleCandidates.sort((a, b) => b.score - a.score || a.r.top - b.r.top);

    for (const cand of titleCandidates) {
      const titleEl = cand.el;
      const tr = cand.r;
      const tcy = tr.top + tr.height / 2;
      let ancestor = titleEl.parentElement;
      for (let depth = 0; depth < 7 && ancestor && ancestor !== document.body; depth++, ancestor = ancestor.parentElement) {
        const btns = Array.from(ancestor.querySelectorAll('button, a, [role="button"]')).filter((b) => {
          if (b === fabBtn || b.id === "sxa-md-fab") return false;
          if (b.getAttribute("role") === "tab") return false;
          if (isExcludedNavButton(b)) return false;
          const br = b.getBoundingClientRect();
          const bcy = br.top + br.height / 2;
          return Math.abs(bcy - tcy) <= 28 && br.left > tr.right - 4 && br.width <= 160 && br.height <= 64;
        });
        if (!btns.length) continue;

        let createBtn = null;
        let bestBtnScore = -1;
        for (const b of btns) {
          const meta = [
            b.getAttribute("aria-label") || "",
            b.getAttribute("data-testid") || "",
            b.getAttribute("title") || "",
            b.getAttribute("href") || "",
            (b.textContent || "").trim(),
          ].join(" ");
          let sc = 0;
          if (b.querySelector('svg path[d^="M14.543"]')) sc += 20;
          if (b.querySelector("svg")) sc += 4;
          if (CREATE_BTN_META_RE.test(meta)) sc += 8;
          if (/\/compose\/articles\/(?:create|new|edit)/i.test(meta)) sc += 6;
          if (sc > bestBtnScore) { bestBtnScore = sc; createBtn = b; }
        }
        if (!createBtn) continue;

        // 找到 titleEl 和 createBtn 在 ancestor 下的直接子节点，保证在同一横向容器内
        let leftChild = titleEl;
        while (leftChild && leftChild.parentElement !== ancestor) leftChild = leftChild.parentElement;
        let rightChild = createBtn;
        while (rightChild && rightChild.parentElement !== ancestor) rightChild = rightChild.parentElement;
        if (!leftChild || !rightChild || leftChild === rightChild) continue;

        return { bar: ancestor, titleEl, createBtn, leftChild, rightChild };
      }
    }
    return null;
  }

  function findCreateArticleButton() {
    // 1. 空草稿页官方新建按钮
    const emptyBtn = document.querySelector('a[data-testid="empty_state_button_text"]');
    if (emptyBtn && !isExcludedNavButton(emptyBtn)) return emptyBtn;

    // 2. X Articles 官方画笔/鹅毛笔新建图标 (SVG path 以 M14.543 开头)
    const rootHeader = document.getElementById("root-header");
    const headerDiv = rootHeader && rootHeader.closest("div");
    const headerScope = (headerDiv && (headerDiv.parentElement && headerDiv.parentElement.parentElement || headerDiv.parentElement)) || null;
    for (const scope of headerScope ? [headerScope, document] : [document]) {
      for (const p of scope.querySelectorAll('button svg path[d^="M14.543"], a svg path[d^="M14.543"]')) {
        const btn = p.closest('button, a, [role="button"]');
        if (btn && !isExcludedNavButton(btn)) return btn;
      }
    }

    // 3. 新版 XDS 工具栏按钮 (紧邻 xds-menu-trigger 或匹配明确文案)
    for (const trigger of document.querySelectorAll('button[data-slot="xds-menu-trigger"]')) {
      const parent = trigger.parentElement;
      if (!parent) continue;
      for (const sib of parent.querySelectorAll(':scope > button[data-slot="xds-button"]')) {
        if (!isExcludedNavButton(sib)) return sib;
      }
    }
    for (const btn of document.querySelectorAll('button[data-slot="xds-button"]')) {
      if (isExcludedNavButton(btn)) continue;
      const txt = (btn.textContent || "").trim();
      const aria = (btn.getAttribute("aria-label") || "").trim();
      if (CREATE_EXACT_RE.test(txt) || CREATE_EXACT_RE.test(aria)) return btn;
    }

    // 4. 顶栏「文章」同行右侧按钮
    const ctx = findArticlesHeaderContext();
    if (ctx && ctx.createBtn && !isExcludedNavButton(ctx.createBtn)) return ctx.createBtn;

    // 5. 明确文案或子路由链接 (排除左侧导航栏与 /compose/post)
    for (const el of document.querySelectorAll('button, a, [role="button"]')) {
      if (isExcludedNavButton(el)) continue;
      const aria = (el.getAttribute("aria-label") || "").trim();
      const txt = (el.textContent || "").trim();
      const href = (el.getAttribute("href") || "").trim();
      if (CREATE_EXACT_RE.test(aria) || CREATE_EXACT_RE.test(txt)) return el;
      if (/\/compose\/articles\/(?:create|new|edit\/)/i.test(href)) return el;
    }
    return null;
  }

  function isTitleEditorEl(el) {
    if (!el || !el.getAttribute) return false;
    if (el.getAttribute("data-article-part") === "title") return true;
    const meta = [
      el.getAttribute("aria-label") || "",
      el.getAttribute("placeholder") || "",
      el.getAttribute("data-testid") || "",
    ].join(" ").toLowerCase();
    return /\btitle\b|标题|add title|输入标题/.test(meta);
  }

  function findEditorBody() {
    let best = null;
    let bestScore = -1;
    for (const el of document.querySelectorAll(EDITOR_BODY_SEL)) {
      if (!isElVisible(el) || isTitleEditorEl(el)) continue;
      const dlg = el.closest && el.closest('[role="dialog"]');
      if (dlg && !dlg.querySelector('[data-article-part="body"], [data-article-part="title"], .x-article-editor')) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 180 || r.height < 16) continue;
      let sc = 0;
      if (el.matches('[data-article-part="body"], .public-DraftEditor-content, [data-lexical-editor="true"], .x-article-editor')) sc += 10;
      if (r.height >= 60) sc += 4;
      if (r.top > 80) sc += 2;
      if (sc > bestScore) { bestScore = sc; best = el; }
    }
    return best;
  }

  function hasVisibleEditor() {
    return !!findEditorBody();
  }

  async function waitForEditorReady(timeoutMs, signal, waitArticleId) {
    const deadline = performance.now() + timeoutMs;
    const idDeadline = performance.now() + Math.max(2000, timeoutMs - 2000);
    while (performance.now() < deadline) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (hasVisibleEditor()) {
        if (!waitArticleId || getArticleId() || performance.now() >= idDeadline) return true;
      }
      await sleep(120);
    }
    return hasVisibleEditor();
  }

  async function ensureDraftReady(signal) {
    if (hasVisibleEditor()) return true;
    if (getArticleId()) {
      return await waitForEditorReady(8000, signal, false);
    }
    closeModal();
    let createBtn = null;
    for (let i = 0; i < 14; i++) {
      if (signal && signal.aborted) throw new DOMException("Aborted", "AbortError");
      if (hasVisibleEditor()) return true;
      createBtn = findCreateArticleButton();
      if (createBtn) break;
      await sleep(150);
    }
    if (!createBtn) return false;
    showToast(T("md.stage.creating"), "work", { onCancel: () => activeAbort && activeAbort.abort() });
    createBtn.click();
    const ok = await waitForEditorReady(15000, signal, true);
    if (!ok) return false;
    await sleep(320);
    await ensureMainBridge();
    return true;
  }

  // ---------- 完整导入编排 ----------
  async function importMarkdown(rawText, overrides) {
    if (busy) return;
    busy = true;
    const ctrl = new AbortController();
    activeAbort = ctrl;
    const t0 = performance.now();

    const cfg = Object.assign({
      tableMode: settings.mdTableMode || "image",
      extractTitle: settings.mdExtractTitle !== false,
      extractCover: settings.mdExtractCover !== false,
      coverSpec: null,
    }, overrides || {});

    try {
      const parsed = M.parseMarkdown(rawText, {
        extractTitle: cfg.extractTitle,
        extractCover: cfg.extractCover,
      });
      if (!parsed.segments.length && !parsed.title) {
        showToast(T("md.err.empty"), "warn", { autoHide: 3000 });
        return;
      }

      const ready = await ensureDraftReady(ctrl.signal);
      if (!ready) {
        showToast(T("md.err.openDraft"), "warn", { autoHide: 4500 });
        return;
      }

      showToast(T("md.stage.parsing"), "work", { onCancel: () => ctrl.abort() });
      await ensureMainBridge();

      const limited = M.enforceMediaLimit(parsed.segments, cfg.tableMode);
      const segments = limited.segments;
      const isDark = !!C.themeIsDark(settings);

      // 封面决策: 优先使用弹窗明确选定的封面; 非弹窗直贴时仅采用 frontmatter 明确声明的封面, 不擅自抓取正文首图
      const coverSpec = cfg.coverSpec !== null
        ? cfg.coverSpec
        : (cfg.extractCover && parsed.coverFromFrontmatter && parsed.cover
          ? { file: null, source: parsed.cover, skipInBody: false }
          : { file: null, source: "", skipInBody: false });

      const { mediaMap, coverMediaId } = await runMediaPipeline(
        segments,
        coverSpec,
        cfg.tableMode,
        isDark,
        ctrl.signal,
        (done, total) => {
          showToast(T("md.stage.media", { i: done, total }), "work", {
            progress: total > 0 ? Math.round((done / total) * 100) : 0,
            onCancel: () => ctrl.abort(),
          });
        },
      );

      if (ctrl.signal.aborted) throw new DOMException("Aborted", "AbortError");

      const articleId = getArticleId();
      const skipCoverInBody = !!(coverMediaId && coverSpec && coverSpec.skipInBody && coverSpec.source);
      const compiled = M.buildContentState(segments, {
        mediaMap,
        tableMode: cfg.tableMode,
        coverSource: (coverSpec && coverSpec.source) || "",
        skipCoverInBody,
      });
      const pastePlan = M.buildPastePlan(segments, {
        mediaMap,
        tableMode: cfg.tableMode,
        coverSource: (coverSpec && coverSpec.source) || "",
        skipCoverInBody,
      });

      // 服务端同步 + 自适应媒体实体解析
      let serverSaved = false;
      let mediaEntities = [];
      const uploadedIds = new Set();
      for (const r of mediaMap.values()) {
        if (r && r.ok && r.mediaId) uploadedIds.add(String(r.mediaId));
      }

      if (articleId && (pastePlan.plan.length > 0 || uploadedIds.size > 0)) {
        showToast(T("md.stage.saving"), "work", { onCancel: () => ctrl.abort() });
        const sv = await saveArticleContentServer(articleId, compiled.content_state, ctrl.signal);
        serverSaved = !!(sv && sv.ok);
        if (serverSaved && uploadedIds.size > 0) {
          mediaEntities = await resolveMediaEntitiesAdaptive(articleId, uploadedIds, ctrl.signal);
        }
      }

      showToast(T("md.stage.hydrating"), "work", { onCancel: () => ctrl.abort() });
      const summary = await sendMainRun({
        html: pastePlan.html,
        plain: pastePlan.plain,
        plan: pastePlan.plan,
        markerPrefix: pastePlan.markerPrefix,
        title: cfg.extractTitle ? (parsed.title || "") : "",
        coverMediaId,
        serverSaved,
        mediaEntities,
      }, ctrl.signal, (st) => {
        if (st.stage === "hydrating") {
          showToast(T("md.stage.hydrating"), "work", { onCancel: () => ctrl.abort() });
        }
      });

      // 若 Draft.js 原子块替换存在局部失败且此前服务端保存成功,重写一次确保草稿一致
      if (serverSaved && summary && summary.atomicFail > 0 && articleId) {
        await saveArticleContentServer(articleId, compiled.content_state, ctrl.signal);
      }

      const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
      const failedMedia = Array.from(mediaMap.values()).filter((r) => r && !r.ok);
      const needPerm = failedMedia.some((r) => r.error === "no_permission" || r.error === "cors_blocked");
      const localMissing = failedMedia.some((r) => r.error === "local_missing");

      const notes = [];
      if (failedMedia.length) notes.push(T("md.warn.mediaFail", { n: failedMedia.length }));
      if (limited.dropped) notes.push(T("md.warn.limit", { n: limited.dropped, max: M.MAX_BODY_MEDIA }));
      if (needPerm) notes.push(T("md.warn.corsPerm"));
      else if (localMissing) notes.push(T("md.warn.localMissing"));

      const msg = notes.length
        ? `${T("md.done", { sec: elapsed })} · ${notes.join(" · ")}`
        : T("md.done", { sec: elapsed });
      showToast(msg, notes.length ? "warn" : "ok", { autoHide: notes.length ? 7000 : 4000 });
      closeModal();
    } catch (e) {
      if (e && e.name === "AbortError") {
        showToast(T("md.cancelled"), "warn", { autoHide: 2500 });
      } else {
        showToast(T("md.err.failed", { e: String(e && e.message || e).slice(0, 120) }), "err", { autoHide: 6000 });
      }
    } finally {
      busy = false;
      activeAbort = null;
    }
  }

  // ---------- 本地文件 / 文件夹加载 (优先只读目录选择器按需精准匹配) ----------
  const MEDIA_FILE_RE = /\.(?:png|jpe?g|gif|webp|bmp|avif|mp4|m4v|mov|webm)$/i;
  const SKIP_DIR_RE = /^(?:\.git|\.obsidian|node_modules|dist|build|\.next|\.cache)$/i;

  function registerLocalFiles(files, neededSources) {
    let mdFile = null;
    let added = 0;
    const mediaCandidates = [];
    for (const f of Array.from(files || [])) {
      if (!f) continue;
      if (/\.(?:md|markdown|mdown|mkd)$/i.test(f.name) && !mdFile) {
        mdFile = f;
      } else if (/^(?:image|video)\//i.test(f.type) || MEDIA_FILE_RE.test(f.name)) {
        mediaCandidates.push(f);
      }
    }

    if (Array.isArray(neededSources) && neededSources.length) {
      // 按本文实际引用的本地路径精准筛选,不挂载文件夹里无关的媒体文件
      for (const src of neededSources) {
        let bestFile = null;
        let bestScore = 0;
        for (const f of mediaCandidates) {
          const rel = M.normalizeRelPath(f.webkitRelativePath || f.name);
          const sc = M.matchLocalPathScore(src, rel);
          if (sc > bestScore) { bestScore = sc; bestFile = f; }
        }
        if (bestFile) {
          const relKey = M.normalizeRelPath(bestFile.webkitRelativePath || bestFile.name).toLowerCase();
          localFiles.set(relKey, bestFile);
          localFiles.set(bestFile.name.toLowerCase(), bestFile);
          localFiles.set(M.normalizeRelPath(src).toLowerCase(), bestFile);
          added++;
        }
      }
    } else {
      for (const f of mediaCandidates) {
        const rel = M.normalizeRelPath(f.webkitRelativePath || f.name).toLowerCase();
        localFiles.set(rel, f);
        localFiles.set(f.name.toLowerCase(), f);
        added++;
      }
    }
    return { mdFile, added };
  }

  async function scanDirHandleForNeeded(dirHandle, neededSources) {
    if (!dirHandle || !Array.isArray(neededSources) || !neededSources.length) {
      return { matched: 0, total: (neededSources && neededSources.length) || 0 };
    }
    const bestBySource = new Map(); // src -> { score, relPath, handle }

    async function walk(handle, prefix, depth) {
      if (depth > 8) return;
      for await (const [name, entry] of handle.entries()) {
        if (!entry) continue;
        if (entry.kind === "directory") {
          if (SKIP_DIR_RE.test(name)) continue;
          await walk(entry, prefix ? `${prefix}/${name}` : name, depth + 1);
        } else if (entry.kind === "file") {
          if (!MEDIA_FILE_RE.test(name)) continue;
          const relPath = prefix ? `${prefix}/${name}` : name;
          for (const src of neededSources) {
            const sc = M.matchLocalPathScore(src, relPath);
            if (sc <= 0) continue;
            const prev = bestBySource.get(src);
            if (!prev || sc > prev.score) {
              bestBySource.set(src, { score: sc, relPath, handle: entry });
            }
          }
        }
      }
    }

    await walk(dirHandle, dirHandle.name || "", 0);

    let matched = 0;
    for (const [src, hit] of bestBySource.entries()) {
      try {
        const file = await hit.handle.getFile();
        localFiles.set(M.normalizeRelPath(hit.relPath).toLowerCase(), file);
        localFiles.set(file.name.toLowerCase(), file);
        localFiles.set(M.normalizeRelPath(src).toLowerCase(), file);
        matched++;
      } catch (_) {}
    }
    return { matched, total: neededSources.length };
  }

  function analyzeLocalMedia(rawText, extractCover) {
    const parsed = M.parseMarkdown(rawText || "", { extractTitle: true, extractCover: extractCover !== false });
    const needed = M.collectLocalMediaSources(parsed, { extractCover: extractCover !== false });
    const missing = needed.filter((src) => !M.matchLocalFile(src, localFiles));
    return { parsed, needed, missing };
  }

  function formatMissingSample(missing) {
    const names = missing.slice(0, 2).map((s) => M.normalizeRelPath(s).split("/").pop() || s);
    return missing.length > 2 ? `${names.join("、")}…` : names.join("、");
  }

  async function readFileEntryRecursive(entry, out) {
    if (!entry) return;
    if (entry.isFile) {
      await new Promise((resolve) => {
        entry.file((file) => {
          if (entry.fullPath) {
            try { Object.defineProperty(file, "webkitRelativePath", { value: entry.fullPath.replace(/^\/+/, "") }); } catch (_) {}
          }
          out.push(file);
          resolve();
        }, () => resolve());
      });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      await new Promise((resolve) => {
        const readBatch = () => {
          reader.readEntries(async (entries) => {
            if (!entries || !entries.length) { resolve(); return; }
            for (const sub of entries) await readFileEntryRecursive(sub, out);
            readBatch();
          }, () => resolve());
        };
        readBatch();
      });
    }
  }

  async function collectDroppedFiles(dt) {
    const out = [];
    if (dt && dt.items && dt.items.length) {
      const entries = [];
      for (const item of Array.from(dt.items)) {
        if (typeof item.webkitGetAsEntry === "function") {
          const ent = item.webkitGetAsEntry();
          if (ent) { entries.push(ent); continue; }
        }
        const f = item.getAsFile && item.getAsFile();
        if (f) out.push(f);
      }
      for (const ent of entries) await readFileEntryRecursive(ent, out);
    } else if (dt && dt.files) {
      out.push(...Array.from(dt.files));
    }
    return out;
  }

  // ---------- Toast 通知 ----------
  function hideToast() {
    clearTimeout(toastTimer);
    toastTimer = null;
    if (toastEl) toastEl.hidden = true;
  }

  function showToast(text, kind, opts) {
    const o = opts || {};
    clearTimeout(toastTimer);
    syncTheme();
    if (!toastEl || !toastEl.isConnected) {
      toastEl = E("div", "sxa-md-toast");
      toastEl.id = "sxa-md-toast";
      C.stopEvents(toastEl, ["mousedown", "pointerdown", "click"]);
      document.documentElement.append(toastEl);
    }
    toastEl.dataset.kind = kind || "work";
    toastEl.hidden = false;
    toastEl.replaceChildren();

    const row = E("div", "sxa-md-toast-row");
    row.append(E("span", "sxa-md-toast-dot"), E("span", "sxa-md-toast-msg", text));
    if (o.onCancel) {
      const stopBtn = E("button", "sxa-md-toast-act", T("md.cancel"));
      stopBtn.type = "button";
      stopBtn.addEventListener("click", o.onCancel);
      row.append(stopBtn);
    } else {
      const closeBtn = E("button", "sxa-md-toast-x", "✕");
      closeBtn.type = "button";
      closeBtn.addEventListener("click", hideToast);
      row.append(closeBtn);
    }
    toastEl.append(row);

    if (typeof o.progress === "number" && o.progress >= 0) {
      const rail = E("div", "sxa-md-prog");
      const bar = E("div", "sxa-md-prog-fill");
      bar.style.width = Math.min(100, Math.max(0, o.progress)) + "%";
      rail.append(bar);
      toastEl.append(rail);
    }
    if (o.autoHide) toastTimer = setTimeout(hideToast, o.autoHide);
  }

  // ---------- 导入弹窗 Modal ----------
  let statsTimer = null;
  let lastLocalState = { needed: [], missing: [] };

  function shortMediaName(src) {
    const clean = M.normalizeRelPath(src);
    const name = clean.split("/").pop() || clean || String(src || "");
    return name.length > 34 ? name.slice(0, 31) + "…" : name;
  }

  function listBodyCoverImages(parsed) {
    const seen = new Set();
    const out = [];
    for (const seg of (parsed && parsed.segments) || []) {
      if (seg.type !== "image" || !seg.source) continue;
      if (/\.gif(?:[?#]|$)/i.test(seg.source) || /^data:image\/gif/i.test(seg.source)) continue;
      if (seen.has(seg.source)) continue;
      seen.add(seg.source);
      out.push(seg.source);
    }
    return out;
  }

  function resolveCoverSpec(parsed) {
    if (coverChoice === "custom" && customCoverFile) {
      return { value: "custom", file: customCoverFile, source: "", skipInBody: false };
    }
    if (coverChoice === "none") {
      return { value: "none", file: null, source: "", skipInBody: false };
    }
    const bodyImgs = listBodyCoverImages(parsed);
    if (coverChoice.startsWith("src:")) {
      const src = coverChoice.slice(4);
      if (bodyImgs.includes(src)) {
        return { value: coverChoice, file: null, source: src, skipInBody: false };
      }
    }
    if ((coverChoice === "frontmatter" || coverChoice === "auto") && parsed && parsed.coverFromFrontmatter && parsed.cover) {
      return { value: "frontmatter", file: null, source: parsed.cover, skipInBody: false };
    }
    return { value: "none", file: null, source: "", skipInBody: false };
  }

  function revokeCoverPreview() {
    if (coverPreviewBlobUrl) {
      try { URL.revokeObjectURL(coverPreviewBlobUrl); } catch (_) {}
      coverPreviewBlobUrl = "";
    }
  }

  function updateCoverPreview(spec) {
    if (!modalUi) return;
    revokeCoverPreview();
    const box = modalUi.coverThumb;
    box.replaceChildren();
    let previewUrl = "";
    if (spec.file) {
      coverPreviewBlobUrl = URL.createObjectURL(spec.file);
      previewUrl = coverPreviewBlobUrl;
    } else if (spec.source) {
      if (M.isLocalSource(spec.source)) {
        const matched = M.matchLocalFile(spec.source, localFiles);
        if (matched) {
          coverPreviewBlobUrl = URL.createObjectURL(matched);
          previewUrl = coverPreviewBlobUrl;
        }
      } else if (/^(?:https?:|data:)/i.test(spec.source)) {
        previewUrl = spec.source;
      }
    }
    if (previewUrl) {
      const img = document.createElement("img");
      img.src = previewUrl;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      box.classList.add("has-img");
      box.append(img);
    } else {
      box.classList.remove("has-img");
      box.textContent = "—";
    }
  }

  function syncCoverUi(parsed) {
    if (!modalUi) return;
    const sel = modalUi.coverSel;
    const bodyImgs = listBodyCoverImages(parsed);
    const hasFmCover = !!(parsed && parsed.coverFromFrontmatter && parsed.cover);
    const spec = resolveCoverSpec(parsed);

    const options = [{ value: "none", label: T("md.cover.none") }];
    if (customCoverFile) {
      options.push({ value: "custom", label: T("md.cover.custom", { name: shortMediaName(customCoverFile.name) }) });
    }
    if (hasFmCover) {
      options.push({ value: "frontmatter", label: T("md.cover.frontmatter", { name: shortMediaName(parsed.cover) }) });
    }
    bodyImgs.forEach((src, idx) => {
      options.push({ value: "src:" + src, label: T("md.cover.bodyImg", { i: idx + 1, name: shortMediaName(src) }) });
    });

    sel.replaceChildren();
    for (const o of options) {
      const opt = document.createElement("option");
      opt.value = o.value;
      opt.textContent = o.label;
      sel.append(opt);
    }
    sel.value = spec.value;

    const hasCover = spec.value !== "none";
    modalUi.pickCoverBtn.textContent = T(hasCover ? "md.cover.change" : "md.cover.pick");
    modalUi.pickCoverBtn.classList.toggle("accent", !hasCover);
    modalUi.clearCoverBtn.hidden = !hasCover;
    updateCoverPreview(spec);
  }

  function updateLocalMediaBar(needed, missing) {
    if (!modalUi) return;
    lastLocalState = { needed, missing };
    if (!needed.length) {
      modalUi.localBar.hidden = true;
      return;
    }
    modalUi.localBar.hidden = false;
    if (missing.length > 0) {
      modalUi.localBar.dataset.state = "missing";
      modalUi.localMsg.textContent = T("md.local.need", {
        total: needed.length,
        missing: missing.length,
        sample: formatMissingSample(missing),
      });
      modalUi.pickDirBtn.textContent = T("md.pickFolder");
      modalUi.pickDirBtn.classList.add("accent");
    } else {
      modalUi.localBar.dataset.state = "ready";
      modalUi.localMsg.textContent = T("md.local.ready", { total: needed.length });
      modalUi.pickDirBtn.textContent = T("md.pickFolderAgain");
      modalUi.pickDirBtn.classList.remove("accent");
    }
  }

  function collectModalLocalMedia(rawText) {
    const parsed = M.parseMarkdown(rawText || "", {
      extractTitle: modalUi ? modalUi.chkTitle.checked : true,
      extractCover: true,
    });
    const spec = resolveCoverSpec(parsed);
    const includeFmCover = spec.value === "frontmatter";
    const needed = M.collectLocalMediaSources(parsed, { extractCover: includeFmCover });
    const missing = needed.filter((src) => !M.matchLocalFile(src, localFiles));
    return { parsed, spec, needed, missing };
  }

  function updateModalStats() {
    if (!modalUi) return;
    const raw = modalUi.ta.value || "";
    if (!raw.trim()) {
      modalUi.stats.textContent = T("md.stats.empty");
      modalUi.goBtn.disabled = true;
      updateLocalMediaBar([], []);
      syncCoverUi(null);
      return;
    }
    const { parsed, needed, missing } = collectModalLocalMedia(raw);
    updateLocalMediaBar(needed, missing);
    syncCoverUi(parsed);

    const st = parsed.stats;
    const parts = [T("md.stats.words", { n: st.words })];
    if (st.headings) parts.push(T("md.stats.headings", { n: st.headings }));
    if (st.images + st.videos) parts.push(T("md.stats.media", { n: st.images + st.videos }));
    if (st.tables) parts.push(T("md.stats.tables", { n: st.tables }));
    if (st.codeBlocks) parts.push(T("md.stats.code", { n: st.codeBlocks }));
    if (st.tweets) parts.push(T("md.stats.tweets", { n: st.tweets }));
    modalUi.stats.textContent = parts.join(" · ");
    modalUi.goBtn.disabled = busy;
  }

  function refreshAssetBadge() {
    if (!modalUi) return;
    const unique = new Set(localFiles.values()).size;
    modalUi.assetBadge.hidden = unique === 0;
    modalUi.assetBadge.textContent = T("md.assets", { n: unique });
  }

  async function tryAutoMatchSavedDir() {
    if (!modalUi || !savedDirHandle) return;
    const { needed, missing } = collectModalLocalMedia(modalUi.ta.value);
    if (!missing.length) return;
    try {
      await scanDirHandleForNeeded(savedDirHandle, needed);
      refreshAssetBadge();
      updateModalStats();
    } catch (_) {}
  }

  async function pickAssetDirectory(neededOverride) {
    const needed = Array.isArray(neededOverride) && neededOverride.length
      ? neededOverride
      : (modalUi ? collectModalLocalMedia(modalUi.ta.value).needed : []);
    if (typeof window.showDirectoryPicker === "function") {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: "read" });
        savedDirHandle = dirHandle;
        skipMissingSignature = "";
        const res = await scanDirHandleForNeeded(dirHandle, needed);
        refreshAssetBadge();
        updateModalStats();
        if (res.matched > 0) {
          showToast(T("md.local.matched", { matched: res.matched, total: res.total }), "ok", { autoHide: 3000 });
        } else {
          showToast(T("md.local.noneMatched"), "warn", { autoHide: 4000 });
        }
        return { cancelled: false, matched: res.matched, total: res.total };
      } catch (e) {
        if (e && e.name === "AbortError") return { cancelled: true, matched: 0, total: needed.length };
        // 若安全上下文限制导致 showDirectoryPicker 抛错，降级到传统目录选择器
      }
    }
    if (modalUi && modalUi.dirInput) {
      modalUi.dirInput.click();
    }
    return { cancelled: false, fallback: true, matched: 0, total: needed.length };
  }

  function ensureModal() {
    if (modalEl && modalEl.isConnected) return modalEl;
    modalEl = E("div", "sxa-md-backdrop");
    modalEl.id = "sxa-md-modal";
    modalEl.hidden = true;
    C.stopEvents(modalEl, ["mousedown", "mouseup", "pointerdown", "pointerup", "click"]);
    modalEl.addEventListener("click", (e) => { if (e.target === modalEl) closeModal(); });

    const card = E("div", "sxa-md-card");
    const head = E("div", "sxa-md-head");
    const title = E("b", "sxa-md-title");
    const kbd = E("span", "sxa-md-kbd", "Ctrl+Shift+M");
    const spacer = E("span", "sxa-md-spacer");
    const closeBtn = E("button", "sxa-md-ibtn", "✕");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeModal);
    head.append(title, kbd, spacer, closeBtn);

    const tools = E("div", "sxa-md-tools");
    const pickFileBtn = E("button", "sxa-md-btn");
    pickFileBtn.type = "button";
    const assetBadge = E("span", "sxa-md-assets");
    assetBadge.hidden = true;
    const clearBtn = E("button", "sxa-md-btn");
    clearBtn.type = "button";
    tools.append(pickFileBtn, assetBadge, E("span", "sxa-md-spacer"), clearBtn);

    // 本地素材按需提示条: 仅当导入的 Markdown 引用本地图片/视频时自动显示
    const localBar = E("div", "sxa-md-local-bar");
    localBar.hidden = true;
    const localMsg = E("span", "sxa-md-local-msg");
    const pickDirBtn = E("button", "sxa-md-btn accent");
    pickDirBtn.type = "button";
    localBar.append(localMsg, pickDirBtn);

    const ta = E("textarea", "sxa-md-ta");
    ta.spellcheck = false;
    ta.addEventListener("input", () => {
      skipMissingSignature = "";
      clearTimeout(statsTimer);
      statsTimer = setTimeout(() => {
        updateModalStats();
        tryAutoMatchSavedDir();
      }, 120);
    });

    // 封面可视化选择栏: 支持手动选本地封面图 / 选择正文图片 / 使用 Frontmatter 封面 / 不设封面
    const coverBar = E("div", "sxa-md-cover-bar");
    const coverThumb = E("div", "sxa-md-cover-thumb", "—");
    const coverLbl = E("span", "sxa-md-cover-lbl");
    const coverSel = E("select", "sxa-md-cover-sel");
    const pickCoverBtn = E("button", "sxa-md-btn accent");
    pickCoverBtn.type = "button";
    const clearCoverBtn = E("button", "sxa-md-ibtn", "✕");
    clearCoverBtn.type = "button";
    clearCoverBtn.hidden = true;
    coverBar.append(coverThumb, coverLbl, coverSel, pickCoverBtn, clearCoverBtn);

    const optsBar = E("div", "sxa-md-opts");
    const lblTable = E("label", "sxa-md-opt");
    const selTable = E("select", "sxa-md-sel");
    const optImg = E("option"); optImg.value = "image";
    const optMd = E("option"); optMd.value = "markdown";
    selTable.append(optImg, optMd);
    const lblTableTxt = E("span");
    lblTable.append(lblTableTxt, selTable);

    const lblTitle = E("label", "sxa-md-opt");
    const chkTitle = document.createElement("input"); chkTitle.type = "checkbox";
    const lblTitleTxt = E("span");
    lblTitle.append(chkTitle, lblTitleTxt);

    optsBar.append(lblTable, lblTitle);
    chkTitle.addEventListener("change", updateModalStats);

    const foot = E("div", "sxa-md-foot");
    const stats = E("span", "sxa-md-stats");
    const goBtn = E("button", "sxa-md-btn primary");
    goBtn.type = "button";
    foot.append(stats, goBtn);

    // 隐藏文件选择器 (主流程: 先选 .md 文件，再按本文引用提示选素材目录)
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".md,.markdown,.mdown,.mkd,.txt";
    fileInput.multiple = true;
    fileInput.hidden = true;
    fileInput.addEventListener("change", async () => {
      const picked = Array.from(fileInput.files || []);
      const hasMd = picked.some((f) => f && /\.(?:md|markdown|mdown|mkd)$/i.test(f.name));
      if (hasMd) {
        localFiles.clear();
        if (coverChoice !== "custom") coverChoice = "auto";
      }
      const { mdFile } = registerLocalFiles(picked);
      fileInput.value = "";
      skipMissingSignature = "";
      if (mdFile) {
        ta.value = await mdFile.text();
        await tryAutoMatchSavedDir();
      }
      refreshAssetBadge();
      updateModalStats();
      if (lastLocalState.missing.length > 0) {
        showToast(T("md.local.need", {
          total: lastLocalState.needed.length,
          missing: lastLocalState.missing.length,
          sample: formatMissingSample(lastLocalState.missing),
        }), "warn", { autoHide: 5000 });
        setTimeout(() => { try { pickDirBtn.focus(); } catch (_) {} }, 0);
      }
    });

    // 封面本地图片选择器 (仅静态图片, 避免误选 GIF)
    const coverInput = document.createElement("input");
    coverInput.type = "file";
    coverInput.accept = "image/png,image/jpeg,image/webp,image/bmp,image/avif";
    coverInput.hidden = true;
    coverInput.addEventListener("change", () => {
      const f = coverInput.files && coverInput.files[0];
      coverInput.value = "";
      if (!f) return;
      customCoverFile = f;
      coverChoice = "custom";
      updateModalStats();
    });

    // 降级目录选择器 (仅在浏览器不支持 showDirectoryPicker 时使用，同样按本文引用过滤)
    const dirInput = document.createElement("input");
    dirInput.type = "file";
    dirInput.webkitdirectory = true;
    dirInput.multiple = true;
    dirInput.hidden = true;
    dirInput.addEventListener("change", async () => {
      const { needed } = collectModalLocalMedia(ta.value);
      const { mdFile, added } = registerLocalFiles(dirInput.files, needed.length ? needed : null);
      dirInput.value = "";
      skipMissingSignature = "";
      if (mdFile && !ta.value.trim()) {
        ta.value = await mdFile.text();
      }
      refreshAssetBadge();
      updateModalStats();
      if (needed.length) {
        const after = collectModalLocalMedia(ta.value);
        const matched = needed.length - after.missing.length;
        showToast(
          matched > 0 ? T("md.local.matched", { matched, total: needed.length }) : T("md.local.noneMatched"),
          matched > 0 ? "ok" : "warn",
          { autoHide: 3500 },
        );
      } else if (added > 0) {
        showToast(T("md.assetsLoaded", { n: added }), "ok", { autoHide: 2500 });
      }
    });

    pickFileBtn.addEventListener("click", () => fileInput.click());
    pickDirBtn.addEventListener("click", () => { pickAssetDirectory(); });
    pickCoverBtn.addEventListener("click", () => coverInput.click());
    coverSel.addEventListener("change", () => {
      coverChoice = coverSel.value || "none";
      updateModalStats();
      tryAutoMatchSavedDir();
    });
    clearCoverBtn.addEventListener("click", () => {
      customCoverFile = null;
      coverChoice = "none";
      updateModalStats();
    });
    clearBtn.addEventListener("click", () => {
      ta.value = "";
      localFiles.clear();
      customCoverFile = null;
      coverChoice = "auto";
      skipMissingSignature = "";
      refreshAssetBadge();
      updateModalStats();
    });
    goBtn.addEventListener("click", async () => {
      const raw = ta.value || "";
      if (!raw.trim() || busy) return;
      const { spec, needed, missing } = collectModalLocalMedia(raw);
      const sig = `${raw.length}:${missing.join("|")}`;
      if (missing.length > 0 && skipMissingSignature !== sig) {
        const picked = await pickAssetDirectory(needed);
        if (picked.fallback) return;
        const after = collectModalLocalMedia(raw);
        if (after.missing.length > 0) {
          skipMissingSignature = `${raw.length}:${after.missing.join("|")}`;
          showToast(T("md.local.skipHint", { missing: after.missing.length }), "warn", { autoHide: 5000 });
          return;
        }
      }
      const finalSpec = collectModalLocalMedia(raw).spec || spec;
      importMarkdown(raw, {
        tableMode: selTable.value,
        extractTitle: chkTitle.checked,
        extractCover: finalSpec.value !== "none",
        coverSpec: finalSpec,
      });
    });

    card.append(head, tools, localBar, ta, coverBar, optsBar, foot, fileInput, coverInput, dirInput);
    modalEl.append(card);
    document.documentElement.append(modalEl);

    modalUi = {
      title, closeBtn, pickFileBtn, pickDirBtn, localBar, localMsg, assetBadge, clearBtn, ta,
      coverThumb, coverLbl, coverSel, pickCoverBtn, clearCoverBtn,
      lblTableTxt, selTable, optImg, optMd, chkTitle, lblTitleTxt,
      stats, goBtn, dirInput,
    };
    return modalEl;
  }

  function redrawModalText() {
    if (!modalUi) return;
    modalUi.title.textContent = T("md.modal.title");
    modalUi.closeBtn.title = T("sf.close");
    modalUi.pickFileBtn.textContent = T("md.pickFile");
    modalUi.clearBtn.textContent = T("sf.clear");
    modalUi.ta.placeholder = T("md.modal.ph");
    modalUi.coverLbl.textContent = T("md.cover.label");
    modalUi.clearCoverBtn.title = T("md.cover.clear");
    modalUi.lblTableTxt.textContent = T("md.opt.table");
    modalUi.optImg.textContent = T("md.table.image");
    modalUi.optMd.textContent = T("md.table.markdown");
    modalUi.lblTitleTxt.textContent = T("md.opt.title");
    modalUi.goBtn.textContent = T("md.go");
    refreshAssetBadge();
    updateModalStats();
  }

  function openModal(initialText) {
    if (!settings.mdImportEnabled) return;
    ensureModal();
    syncTheme();
    modalUi.selTable.value = settings.mdTableMode || "image";
    modalUi.chkTitle.checked = settings.mdExtractTitle !== false;
    if (typeof initialText === "string" && initialText.length) {
      modalUi.ta.value = initialText;
      skipMissingSignature = "";
      if (coverChoice !== "custom") coverChoice = "auto";
    }
    redrawModalText();
    modalOpen = true;
    modalEl.hidden = false;
    tryAutoMatchSavedDir();
    setTimeout(() => {
      try {
        if (lastLocalState.missing.length > 0) modalUi.pickDirBtn.focus();
        else modalUi.ta.focus();
      } catch (_) {}
    }, 0);
  }

  function closeModal() {
    modalOpen = false;
    if (modalEl) modalEl.hidden = true;
  }

  // ---------- 入口按钮: 优先内联到「文章」标题与「画笔」按钮中间, 找不到则回退悬浮 ----------
  function resetFabInlinePosition(btn) {
    btn.style.position = "";
    btn.style.left = "";
    btn.style.top = "";
    btn.style.transform = "";
    btn.style.marginRight = "";
  }

  function syncFab() {
    const show = !!(settings.mdImportEnabled && isArticlePage());
    if (!show) {
      if (fabBtn) {
        fabBtn.hidden = true;
        if (fabBtn.parentElement && fabBtn.parentElement !== document.documentElement) {
          fabBtn.remove();
        }
      }
      closeModal();
      return;
    }
    syncTheme();
    if (!fabBtn) {
      fabBtn = E("button", "sxa-md-fab");
      fabBtn.id = "sxa-md-fab";
      fabBtn.type = "button";
      C.stopEvents(fabBtn, ["mousedown", "pointerdown"]);
      fabBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (modalOpen) closeModal();
        else openModal();
      });
    }
    const label = "MD " + T("md.fab");
    if (fabBtn.textContent !== label) fabBtn.textContent = label;
    fabBtn.title = T("md.fabTip");
    fabBtn.hidden = false;

    const slot = findArticlesHeaderContext();
    if (slot) {
      fabBtn.classList.add("sxa-md-inline");
      if (fabBtn.parentElement !== slot.bar || fabBtn.nextSibling !== slot.rightChild) {
        slot.bar.insertBefore(fabBtn, slot.rightChild);
      }
      // 适配 React Native Web 标题容器 flex-grow:1 撑满空隙的情况,确保视觉上落在「文章」和「画笔」正中间
      const barRect = slot.bar.getBoundingClientRect();
      const titleRect = slot.titleEl.getBoundingClientRect();
      const btnRect = slot.createBtn.getBoundingClientRect();
      const leftChildRect = slot.leftChild.getBoundingClientRect();
      const gap = btnRect.left - titleRect.right;
      const barPos = getComputedStyle(slot.bar).position;
      const leftStretched = leftChildRect.right >= btnRect.left - 16 && leftChildRect.width > titleRect.width + 64;
      if (leftStretched && gap >= 110 && barPos !== "static") {
        const midX = Math.round((titleRect.right + btnRect.left) / 2 - barRect.left);
        fabBtn.style.position = "absolute";
        fabBtn.style.left = midX + "px";
        fabBtn.style.top = "50%";
        fabBtn.style.transform = "translate(-50%, -50%)";
        fabBtn.style.marginRight = "";
      } else {
        resetFabInlinePosition(fabBtn);
        if (leftStretched) fabBtn.style.marginRight = "8px";
      }
    } else {
      fabBtn.classList.remove("sxa-md-inline");
      resetFabInlinePosition(fabBtn);
      if (fabBtn.parentElement !== document.documentElement) {
        document.documentElement.append(fabBtn);
      }
    }
    ensureMainBridge();
  }

  // ---------- 拖拽提示层 ----------
  function showDropOverlay(on) {
    if (!on) {
      if (dropOverlay) dropOverlay.hidden = true;
      return;
    }
    syncTheme();
    if (!dropOverlay || !dropOverlay.isConnected) {
      dropOverlay = E("div", "sxa-md-drop");
      dropOverlay.append(E("div", "sxa-md-drop-box", T("md.dropHint")));
      document.documentElement.append(dropOverlay);
    }
    dropOverlay.firstChild.textContent = T("md.dropHint");
    dropOverlay.hidden = false;
  }

  // ---------- 全局交互监听(仅在 /compose/articles 生效) ----------
  document.addEventListener("paste", (e) => {
    if (!settings.mdImportEnabled || !settings.mdAutoPaste || busy || modalOpen) return;
    if (!isArticlePage()) return;
    const body = e.target && e.target.closest && e.target.closest(EDITOR_BODY_SEL);
    if (!body || isTitleEditorEl(body)) return;
    const r = body.getBoundingClientRect();
    if (r.width < 200) return;
    const text = (e.clipboardData && e.clipboardData.getData("text/plain")) || "";
    if (!M.looksLikeMarkdown(text)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    importMarkdown(text);
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modalOpen) { closeModal(); return; }
    if (!settings.mdImportEnabled || !isArticlePage()) return;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "M" || e.key === "m")) {
      e.preventDefault();
      e.stopPropagation();
      if (modalOpen) closeModal();
      else openModal();
    }
  });

  document.addEventListener("dragenter", (e) => {
    if (!settings.mdImportEnabled || !isArticlePage()) return;
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
    dragDepth++;
    showDropOverlay(true);
  }, true);

  document.addEventListener("dragover", (e) => {
    if (!settings.mdImportEnabled || !isArticlePage() || dragDepth <= 0) return;
    e.preventDefault();
  }, true);

  document.addEventListener("dragleave", () => {
    if (dragDepth <= 0) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) showDropOverlay(false);
  }, true);

  document.addEventListener("drop", async (e) => {
    if (!settings.mdImportEnabled || !isArticlePage() || dragDepth <= 0) return;
    dragDepth = 0;
    showDropOverlay(false);
    const files = await collectDroppedFiles(e.dataTransfer);
    const { mdFile, added } = registerLocalFiles(files);
    if (!mdFile && !added) return;
    e.preventDefault();
    e.stopPropagation();
    if (mdFile) {
      const text = await mdFile.text();
      skipMissingSignature = "";
      const { missing } = analyzeLocalMedia(text, settings.mdExtractCover !== false);
      if (modalOpen) {
        modalUi.ta.value = text;
        if (coverChoice !== "custom") coverChoice = "auto";
        await tryAutoMatchSavedDir();
        refreshAssetBadge();
        updateModalStats();
      } else if (missing.length > 0) {
        // 拖入的 .md 含缺失本地素材时自动打开弹窗并引导选择素材目录
        openModal(text);
        if (lastLocalState.missing.length > 0) {
          showToast(T("md.local.need", {
            total: lastLocalState.needed.length,
            missing: lastLocalState.missing.length,
            sample: formatMissingSample(lastLocalState.missing),
          }), "warn", { autoHide: 5000 });
        }
      } else {
        importMarkdown(text);
      }
    } else if (added > 0) {
      refreshAssetBadge();
      if (modalOpen) updateModalStats();
      showToast(T("md.assetsLoaded", { n: added }), "ok", { autoHide: 2500 });
    }
  }, true);

  // ---------- 轻量路由监听 ----------
  let lastPath = location.pathname;
  let routeQueued = false;
  function checkRoute() {
    const cur = location.pathname;
    if (cur !== lastPath) lastPath = cur;
    syncFab();
  }
  function queueRouteCheck() {
    if (routeQueued) return;
    routeQueued = true;
    requestAnimationFrame(() => {
      routeQueued = false;
      checkRoute();
    });
  }

  window.addEventListener("popstate", queueRouteCheck);
  window.addEventListener("hashchange", queueRouteCheck);
  window.addEventListener("resize", () => { if (isArticlePage()) queueRouteCheck(); });
  new MutationObserver(() => {
    if (
      location.pathname !== lastPath ||
      (isArticlePage() && (!fabBtn || !fabBtn.isConnected || !fabBtn.classList.contains("sxa-md-inline")))
    ) {
      queueRouteCheck();
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  C.loadSettings((s) => {
    settings = s;
    C.applyLang(s);
    syncFab();
  });
  C.onSettingsChange((s) => {
    settings = s;
    C.applyLang(s);
    syncFab();
    if (modalOpen) redrawModalText();
  });
})();
