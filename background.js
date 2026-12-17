// 后台:只做两件事,都只响应本扩展自己的消息。
// 1. sxa-resolve:页面缓存里没有视频信息时,请求 X 官方嵌入组件用的公开接口 tweet-result 取视频直链;
// 2. sxa-download:把 video.twimg.com 上的 mp4 交给浏览器下载,存到下载目录的 SnowX 文件夹。
importScripts("lib/parse.js");

(() => {
  "use strict";
  const P = self.SnowXParse;
  const CACHE_MAX = 200;
  const CACHE_TTL = 10 * 60e3;
  const TIMEOUT_MS = 12000;
  const cache = new Map(); // tweetId -> { at, rec }

  async function resolve(id) {
    if (!/^\d{5,25}$/.test(id)) throw new Error("bad_id");
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < CACHE_TTL) return hit.rec;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
      res = await fetch(P.syndicationUrl(id), { signal: ctrl.signal, credentials: "omit", cache: "no-store" });
    } catch (e) {
      throw new Error(e && e.name === "AbortError" ? "timeout" : "network");
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 404) throw new Error("not_found");
    if (!res.ok) throw new Error("http_" + res.status);
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) {}
    const rec = P.fromSyndication(json);
    if (!rec) throw new Error("not_found");
    cache.set(id, { at: Date.now(), rec });
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return rec;
  }

  function download(url, filename) {
    return new Promise((ok, fail) => {
      if (!P.isVideoUrl(url)) { fail(new Error("bad_url")); return; }
      chrome.downloads.download(
        { url, filename: P.safeFileName(filename), conflictAction: "uniquify", saveAs: false },
        (downloadId) => {
          const err = chrome.runtime.lastError;
          if (err || downloadId === undefined) fail(new Error((err && err.message) || "failed"));
          else ok(downloadId);
        },
      );
    });
  }

  const MAX_IMG_BYTES = 16 * 1024 * 1024;
  const MAX_VID_BYTES = 48 * 1024 * 1024;
  const IMG_MIME_RE = /^image\/(?:png|jpe?g|gif|webp|bmp|avif)$/i;
  const VID_MIME_RE = /^video\/(?:mp4|quicktime|webm|x-m4v)$/i;

  function isPrivateHost(host) {
    const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
    if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") ||
        h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")) return true;
    if (!/^(\d{1,3})(?:\.(\d{1,3})){3}$/.test(h)) return false;
    const parts = h.split(".").map(Number);
    if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }

  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = "";
    const step = 32768;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  function guessMediaMime(url) {
    const m = /\.(png|jpe?g|gif|webp|bmp|avif|mp4|m4v|mov|webm)(?:[?#]|$)/i.exec(String(url || ""));
    if (!m) return "image/png";
    const ext = m[1].toLowerCase();
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
    if (ext === "mp4" || ext === "m4v") return "video/mp4";
    if (ext === "mov") return "video/quicktime";
    if (ext === "webm") return "video/webm";
    return "image/" + ext;
  }

  function hasHostPerm(originPattern) {
    return new Promise((ok) => {
      if (!chrome.permissions || !chrome.permissions.contains) { ok(false); return; }
      chrome.permissions.contains({ origins: [originPattern] }, (r) => {
        void chrome.runtime.lastError;
        ok(!!r);
      });
    });
  }

  async function fetchExternalMedia(url, kind) {
    const isVid = kind === "video";
    let u;
    try { u = new URL(String(url || "")); } catch (_) { return { ok: false, error: "bad_url" }; }
    if (u.protocol !== "https:") return { ok: false, error: "unsupported_scheme" };
    if (isPrivateHost(u.hostname)) return { ok: false, error: "blocked_host" };

    const granted = await hasHostPerm("https://*/*");
    if (!granted) return { ok: false, error: "no_permission" };

    const limit = isVid ? MAX_VID_BYTES : MAX_IMG_BYTES;
    const mimeRe = isVid ? VID_MIME_RE : IMG_MIME_RE;
    const timeout = isVid ? 60000 : 18000;

    for (let attempt = 1; attempt <= 3; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      try {
        const res = await fetch(u.href, { signal: ctrl.signal, credentials: "omit", redirect: "follow" });
        if (!res.ok) {
          const retryable = res.status >= 500 || res.status === 429 || res.status === 408;
          if (!retryable || attempt === 3) return { ok: false, error: "http_" + res.status };
        } else {
          const mime = (res.headers.get("content-type") || "").split(";")[0].trim() || guessMediaMime(u.href);
          if (!mimeRe.test(mime)) return { ok: false, error: "unsupported_mime" };
          const cl = Number(res.headers.get("content-length") || 0);
          if (cl > limit) return { ok: false, error: "too_large" };
          const buf = await res.arrayBuffer();
          if (buf.byteLength > limit) return { ok: false, error: "too_large" };
          return { ok: true, mime, base64: arrayBufferToBase64(buf), bytes: buf.byteLength };
        }
      } catch (e) {
        if (attempt === 3) return { ok: false, error: e && e.name === "AbortError" ? "timeout" : "network" };
      } finally {
        clearTimeout(timer);
      }
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt - 1)));
    }
    return { ok: false, error: "network" };
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || sender.id !== chrome.runtime.id) return;
    if (msg.type === "sxa-resolve") {
      resolve(String(msg.id || "")).then(
        (rec) => reply({ ok: true, rec }),
        (e) => reply({ ok: false, error: e.message }),
      );
      return true;
    }
    if (msg.type === "sxa-download") {
      download(String(msg.url || ""), String(msg.filename || "")).then(
        (id) => reply({ ok: true, id }),
        (e) => reply({ ok: false, error: e.message }),
      );
      return true;
    }
    if (msg.type === "sxa-fetch-media") {
      fetchExternalMedia(msg.url, msg.kind).then(
        (r) => reply(r),
        (e) => reply({ ok: false, error: String(e && e.message || e) }),
      );
      return true;
    }
  });
})();
