// 纯函数模块:设置合并、GraphQL 解析、质量标签、推文流速、页面路径判断。
// 内容脚本、弹窗和单元测试共用。X 改版时字段解析集中在这里修改。
(function (root) {
  "use strict";

  const num = (v) => (typeof v === "number" ? v : Number(v) || 0);

  const DEFAULTS = {
    // ---- 标签外观 ----
    skin: "heatbar",        // 标签主题,见 SKINS
    // ---- 推文曝光量(独立开关,最高优先级,排在流速前面) ----
    showViews: true,        // 显示单条推文总曝光量
    viewsPlacement: "badge",// 曝光量展示位置:badge(标签行) / actionBar(底部原操作栏)
    // ---- 推文流速(独立开关) ----
    showVelocity: true,     // 显示单条推文流速(浏览/小时)
    // ---- 账号标签 ----
    tagsEnabled: true,      // 账号标签总开关(粉丝数、比值、质量标签)
    showFollowers: true,    // 显示粉丝数
    showRatio: true,        // 显示关注/粉丝比
    tierColors: true,       // 粉丝量分级配色
    hoverCard: true,        // 悬停详情卡
    layout: "auto",         // 推文头部标签位置:auto / inline / below
    maxTags: 7,             // 最多显示几个质量标签(0 = 不显示,7 = 全部)
    velocityTrending: 1000, // 流速达到该值进入 🚀 第一档(升温)
    velocityHot: 5000,      // 流速达到该值进入 🚀 第二档(热门)
    velocityViral: 10000,   // 流速达到该值进入 🚀 第三档(爆款)
    // ---- AI 文本检测(独立开关) ----
    showAiText: false,      // 推文正文按中英文 AI 腔规则本地打分,在标签行显示 AI 概率
    tags: {
      relation: true,       // 互关 / 关注了你
      notFollowBack: true,  // 我关注了对方,对方未关注我
      domain: true,         // 内容方向(AI编程、智能体、出海变现……)
      bigV: true,
      farm: false,          // 疑似互粉号
      newAcct: false,
      oldAcct: false,
      engaged: true,        // 高互动
      lowActive: true,
    },
    customDomains: "",      // 自定义方向,每行一个:名称=关键词1,关键词2
    // ---- 视频下载(独立开关) ----
    showDownload: true,     // 在带视频的推文操作栏加下载按钮
    // ---- 高级搜索筛选(独立开关) ----
    showSearchFilter: true, // 在 X 搜索框显示「高级搜索」按钮与可视化过滤面板
    // ---- X 长文 Markdown 导入(独立开关) ----
    mdImportEnabled: true,  // 在 X 长文编辑器显示导入按钮与快捷键 (Ctrl+Shift+M)
    mdAutoPaste: true,      // 在 X 长文正文粘贴时自动识别并导入 Markdown
    mdTableMode: "image",   // 表格处理模式:image(渲染为高清 PNG) / markdown(代码块)
    mdExtractTitle: true,   // 自动从 frontmatter 或首行 H1 提取标题
    mdExtractCover: true,   // 自动从 frontmatter 或首图提取封面
    // ---- 创作者收益预估(独立开关) ----
    showRevenueEst: true,   // 在 X 创作者后台页显示基于本人历史实发校准的个人 RPM 与收益预估
    // ---- 互关清理(独立功能) ----
    mutualEnabled: true,
    mutualDelayMs: 1500,    // 每次取关之间的基础间隔
    // ---- 通用 ----
    theme: "auto",          // 深浅色:auto(弹窗跟随系统,页面跟随 X)/ light / dark
    lang: "auto",           // 界面语言:auto(跟随 X 界面语言)/ zh / en
    // ---- 其它 ----
    debug: false,
  };

  const LAYOUTS = ["auto", "inline", "below"];
  const VIEWS_PLACEMENTS = ["badge", "actionBar"];
  const THEMES = ["auto", "light", "dark"];
  const LANG_PREFS = ["auto", "zh", "en"];
  const MD_TABLE_MODES = ["image", "markdown"];
  // 标签主题:key -> 显示名
  const SKINS = {
    signal: "信号灯",
    shield: "徽章",
    sticker: "贴纸",
    terminal: "终端",
    heatbar: "热度条",
    neon: "霓虹",
    minimal: "原生文字",
    aurora: "极光",
  };

  function clampInt(v, min, max, fallback) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  // 只接受与默认值同类型的字段,丢弃未知字段和异常值
  function mergeSettings(saved) {
    const s = saved && typeof saved === "object" ? saved : {};
    const out = {};
    for (const k of Object.keys(DEFAULTS)) {
      if (k === "tags") continue;
      out[k] = s[k] !== undefined && typeof s[k] === typeof DEFAULTS[k] ? s[k] : DEFAULTS[k];
    }
    out.tags = Object.assign({}, DEFAULTS.tags);
    if (s.tags && typeof s.tags === "object") {
      for (const k of Object.keys(DEFAULTS.tags)) {
        if (typeof s.tags[k] === "boolean") out.tags[k] = s.tags[k];
      }
    }
    if (!LAYOUTS.includes(out.layout)) out.layout = DEFAULTS.layout;
    if (!VIEWS_PLACEMENTS.includes(out.viewsPlacement)) out.viewsPlacement = DEFAULTS.viewsPlacement;
    if (!THEMES.includes(out.theme)) out.theme = DEFAULTS.theme;
    if (!LANG_PREFS.includes(out.lang)) out.lang = DEFAULTS.lang;
    if (!MD_TABLE_MODES.includes(out.mdTableMode)) out.mdTableMode = DEFAULTS.mdTableMode;
    if (!Object.prototype.hasOwnProperty.call(SKINS, out.skin)) out.skin = DEFAULTS.skin;
    out.maxTags = clampInt(out.maxTags, 0, 7, DEFAULTS.maxTags);
    out.velocityTrending = clampInt(out.velocityTrending, 1, 1e9, DEFAULTS.velocityTrending);
    out.velocityHot = clampInt(out.velocityHot, 1, 1e9, DEFAULTS.velocityHot);
    out.velocityViral = clampInt(out.velocityViral, 1, 1e9, DEFAULTS.velocityViral);
    // 三档阈值需严格递增。存储里顺序乱了时只把冲突的高档往上抬,保留用户填的其它值
    if (out.velocityHot <= out.velocityTrending) out.velocityHot = out.velocityTrending + 1;
    if (out.velocityViral <= out.velocityHot) out.velocityViral = out.velocityHot + 1;
    out.mutualDelayMs = clampInt(out.mutualDelayMs, 800, 10000, DEFAULTS.mutualDelayMs);
    out.customDomains = String(out.customDomains || "").slice(0, 4000);
    return out;
  }

  // 弹窗校验用:返回不合法的字段名列表,空数组表示三档可以保存
  function thresholdErrors(t, h, v) {
    const bad = [];
    const ok = (n) => Number.isInteger(n) && n >= 1 && n <= 1e9;
    if (!ok(t)) bad.push("velocityTrending");
    if (!ok(h) || (ok(t) && h <= t)) bad.push("velocityHot");
    if (!ok(v) || (ok(h) && v <= h)) bad.push("velocityViral");
    return bad;
  }

  // ---------- GraphQL 解析 ----------
  function readUser(u) {
    const legacy = u.legacy || {};
    const core = u.core || {};
    const handle = core.screen_name || legacy.screen_name;
    if (!handle) return null;
    const rc = u.relationship_counts || {};
    const followers = rc.followers ?? legacy.followers_count ?? u.followers_count;
    const following = rc.following ?? legacy.friends_count ?? u.friends_count;
    if (followers === undefined) return null;
    const rp = u.relationship_perspectives || {};
    const tc = u.tweet_counts || {};
    const bio = (u.profile_bio && u.profile_bio.description) || legacy.description || "";
    return {
      handle: String(handle).toLowerCase(),
      name: core.name || legacy.name || "",
      bio: typeof bio === "string" ? bio : "",
      followers: num(followers),
      following: following == null ? null : num(following),
      tweets: tc.tweets ?? legacy.statuses_count ?? null,
      createdAt: core.created_at || legacy.created_at || Number(core.created_at_ms) || null,
      followedBy: rp.followed_by === true || u.is_followed_by === true || legacy.followed_by === true, // 对方关注了我
      iFollow: rp.following === true || u.is_following === true || legacy.following === true,        // 我关注了对方
    };
  }

  const TEXT_MAX = 4000;
  // 正文:长推在 note_tweet 里,普通推在 legacy.full_text;只留前 4000 字符给 AI 检测用
  function textOf(t, legacy) {
    const note = t.note_tweet && t.note_tweet.note_tweet_results && t.note_tweet.note_tweet_results.result;
    const s = (note && note.text) || t.details?.full_text || legacy.full_text || "";
    return typeof s === "string" && s ? s.slice(0, TEXT_MAX) : null;
  }

  function readTweet(t, author) {
    const legacy = t.legacy || {};
    const id = t.rest_id || legacy.id_str;
    const counts = t.counts || {};
    const rawViews = t.views?.count ?? t.view_count_info?.count ?? counts.view_count;
    const hasViews = rawViews !== undefined && rawViews !== null && rawViews !== "";
    const videos = videosOfTweet(t, legacy);
    if (!id || ((counts.favorite_count ?? legacy.favorite_count) == null && !hasViews && !videos.length)) return null;
    return {
      id: String(id),
      author: author || "",
      views: hasViews ? num(rawViews) : 0,
      likes: num(counts.favorite_count ?? legacy.favorite_count),
      retweets: num(counts.retweet_count ?? legacy.retweet_count),
      replies: num(counts.reply_count ?? legacy.reply_count),
      quotes: num(counts.quote_count ?? legacy.quote_count),
      bookmarks: num(counts.bookmark_count ?? legacy.bookmark_count),
      createdAt: Number(t.details?.created_at_ms) || legacy.created_at || snowflakeTime(String(id)) || null,
      text: textOf(t, legacy),
      videos,
      quotedId: quotedIdOf(t, legacy),
    };
  }

  function quotedIdOf(t, legacy) {
    if (legacy.quoted_status_id_str) return String(legacy.quoted_status_id_str);
    if (t.quoted_tweet_results?.rest_id) return String(t.quoted_tweet_results.rest_id);
    let q = (t.quoted_tweet_results && t.quoted_tweet_results.result) || (t.quoted_status_result && t.quoted_status_result.result);
    if (q && q.tweet) q = q.tweet;
    return q && (q.rest_id || q.legacy?.id_str) ? String(q.rest_id || q.legacy.id_str) : null;
  }

  // ---------- 视频 ----------
  // 只接受 video.twimg.com 上的 https 直链,下载和展示前都要过这一关
  function isVideoUrl(url) {
    try {
      const u = new URL(String(url));
      return u.protocol === "https:" && u.hostname === "video.twimg.com";
    } catch (_) { return false; }
  }

  // 直链路径里带分辨率,例如 /vid/avc1/1280x720/xxx.mp4
  function sizeFromUrl(url) {
    const m = String(url).match(/\/(\d{2,5})x(\d{2,5})\//);
    return m ? { width: Number(m[1]), height: Number(m[2]) } : { width: 0, height: 0 };
  }

  // 只留 mp4(m3u8 是播放列表,存下来没法直接播),按码率从高到低,去重
  function mp4Variants(list) {
    const out = [];
    const seen = new Set();
    for (const v of Array.isArray(list) ? list : []) {
      if (!v || String(v.content_type || "").toLowerCase() !== "video/mp4") continue;
      const url = v.url || v.src;
      if (!isVideoUrl(url) || seen.has(url)) continue;
      seen.add(url);
      out.push(Object.assign({ url, bitrate: num(v.bitrate) }, sizeFromUrl(url)));
    }
    return out.sort((a, b) => b.bitrate - a.bitrate || b.height * b.width - a.height * a.width);
  }

  // GraphQL 的 media_entities2 / extended_entities.media 和嵌入接口的 mediaDetails 结构相同
  function videosFromMedia(media) {
    const out = [];
    for (const m of Array.isArray(media) ? media : []) {
      const type = m ? String(m.type || "").toLowerCase() : "";
      if (!m || (type !== "video" && type !== "animated_gif" && type !== "gif")) continue;
      const vi = m.video_info || {};
      const variants = mp4Variants(vi.variants);
      if (!variants.length) continue;
      out.push({
        kind: type === "video" ? "video" : "gif",
        thumb: typeof m.media_url_https === "string" ? m.media_url_https : "",
        durationMs: num(vi.duration_millis) || null,
        variants,
      });
    }
    return out;
  }

  // 新版 X 把完整媒体移到顶层 media_entities2,旧版在 legacy.extended_entities.media
  function videosOfTweet(t, legacy) {
    const lists = [
      t.media_entities2,
      t.media_entities,
      t.extended_entities && t.extended_entities.media,
      legacy && legacy.extended_entities && legacy.extended_entities.media,
      t.entities && t.entities.media,
      legacy && legacy.entities && legacy.entities.media,
      t.mediaDetails,
    ];
    for (const list of lists) {
      if (!Array.isArray(list) || !list.length) continue;
      const vs = videosFromMedia(list);
      if (vs.length) return vs;
    }
    return [];
  }

  // 从粘贴的内容里取推文 ID:支持 x.com / twitter.com / 带参数的分享链接,或直接粘贴数字 ID
  function tweetIdFromInput(s) {
    const str = String(s || "").trim();
    if (/^\d{5,25}$/.test(str)) return str;
    const m = str.match(/\/status(?:es)?\/(\d{5,25})(?!\d)/);
    return m ? m[1] : null;
  }

  // X 官方嵌入组件请求 tweet-result 时附带的 token,由推文 ID 算出
  function syndicationToken(id) {
    return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
  }

  function syndicationUrl(id) {
    return `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(id)}&lang=en&token=${syndicationToken(id)}`;
  }

  function fxTwitterUrl(id) {
    return `https://api.fxtwitter.com/i/status/${encodeURIComponent(id)}`;
  }

  // 嵌入接口的返回统一成 { id, author, text, videos, quoted };推文不可见时返回 null
  function fromSyndication(json, depth = 0) {
    if (!json || typeof json !== "object" || json.__typename === "TweetTombstone") return null;
    const id = json.id_str ? String(json.id_str) : "";
    if (!id) return null;
    const user = json.user || {};
    return {
      id,
      author: user.screen_name ? String(user.screen_name).toLowerCase() : "",
      text: typeof json.text === "string" ? json.text.slice(0, 280) : "",
      videos: videosFromMedia(json.mediaDetails),
      quoted: depth < 1 && json.quoted_tweet ? fromSyndication(json.quoted_tweet, depth + 1) : null,
    };
  }

  // 从 x.com/i/status/:id 的 SSR HTML 流式脚本里提取目标推文及引用推文视频
  function fromSsrHtml(html, targetId) {
    if (!html || typeof html !== "string" || !targetId) return null;
    const tid = String(targetId);
    const byId = new Map();
    for (const body of initialTweetBodies(html)) {
      let json;
      try { json = JSON.parse(body); } catch (_) { continue; }
      const { tweets } = extract(json);
      for (const t of tweets) {
        const old = byId.get(t.id);
        if (!old) { byId.set(t.id, t); continue; }
        if (!old.author && t.author) old.author = t.author;
        if (!old.text && t.text) old.text = t.text;
        if (!old.videos.length && t.videos.length) old.videos = t.videos;
        if (!old.quotedId && t.quotedId) old.quotedId = t.quotedId;
      }
    }
    const main = byId.get(tid);
    if (!main) return null;
    const q = main.quotedId ? byId.get(main.quotedId) : null;
    return {
      id: main.id,
      author: main.author || "",
      text: (main.text || "").slice(0, 280),
      videos: main.videos || [],
      quoted: q ? { id: q.id, author: q.author || "", text: (q.text || "").slice(0, 280), videos: q.videos || [], quoted: null } : null,
    };
  }

  // 公开接口 api.fxtwitter.com 返回统一成 { id, author, text, videos, quoted };所有直链仍经 isVideoUrl 校验
  function fromFxTwitter(json, depth = 0) {
    const tw = depth === 0 ? (json && json.tweet) : json;
    if (!tw || typeof tw !== "object" || !tw.id) return null;
    const rawVids = (tw.media && Array.isArray(tw.media.videos) && tw.media.videos) ||
      (tw.media && Array.isArray(tw.media.all) && tw.media.all.filter((m) => m && (m.type === "video" || m.type === "gif"))) || [];
    const videos = [];
    for (const v of rawVids) {
      if (!v) continue;
      const list = Array.isArray(v.variants) && v.variants.length
        ? v.variants
        : (v.url ? [{ content_type: "video/mp4", url: v.url, bitrate: 0 }] : []);
      const variants = mp4Variants(list);
      if (!variants.length) continue;
      videos.push({
        kind: v.type === "gif" ? "gif" : "video",
        thumb: typeof v.thumbnail_url === "string" ? v.thumbnail_url : "",
        durationMs: typeof v.duration === "number" && v.duration > 0 ? Math.round(v.duration * 1000) : null,
        variants,
      });
    }
    const screen = (tw.author && tw.author.screen_name) || "";
    return {
      id: String(tw.id),
      author: screen ? String(screen).toLowerCase() : "",
      text: typeof tw.text === "string" ? tw.text.slice(0, 280) : "",
      videos,
      quoted: depth < 1 && tw.quote ? fromFxTwitter(tw.quote, depth + 1) : null,
    };
  }

  // 本条没有视频时退到引用推文
  function pickMedia(rec) {
    if (!rec) return null;
    if (rec.videos && rec.videos.length) return rec;
    if (rec.quoted && rec.quoted.videos && rec.quoted.videos.length) return rec.quoted;
    return null;
  }

  function qualityLabel(v, kind) {
    if (kind === "gif") return "GIF";
    const p = Math.min(v.width || 0, v.height || 0);
    if (p) return p + "p";
    return v.bitrate ? Math.round(v.bitrate / 1000) + "kbps" : "mp4";
  }

  function fmtBitrate(bps) {
    if (!bps) return "";
    return bps >= 1e6 ? (bps / 1e6).toFixed(1) + " Mbps" : Math.round(bps / 1000) + " kbps";
  }

  function fmtDuration(ms) {
    if (!ms) return "";
    const s = Math.round(ms / 1000);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  const DL_DIR = "SnowX";

  // 文件名只留字母数字下划线横线点,统一放进下载目录下的 SnowX 文件夹
  function safeFileName(name) {
    const base = String(name || "").split("/").pop().replace(/[^\w.-]+/g, "_").replace(/^[._]+/, "").slice(0, 120);
    return DL_DIR + "/" + (/\.mp4$/i.test(base) ? base : (base || "video") + ".mp4");
  }

  function videoFileName(author, id, index, total, variant, kind) {
    const parts = [author || "x", id];
    if (total > 1) parts.push(String(index + 1));
    parts.push(qualityLabel(variant, kind));
    return safeFileName(parts.join("_") + ".mp4");
  }

  // 下载相关错误码 -> 文案 key
  const DL_ERRORS = { bad_id: "dl.err.badUrl", not_found: "dl.err.notFound", no_video: "dl.err.noVideo", timeout: "dl.err.timeout", bad_url: "dl.err.badUrl" };
  function dlErrorKey(code) { return DL_ERRORS[code] || "dl.err.net"; }

  // 解析新版 X 的 <script type="application/json"> 流式 SSR 数据:
  // 结构为 [{"kind":1,"requestId":...,"result":{"kind":0,"value":{...}|"..."}}]。
  function parseJsonSsrChunk(chunk, want, bodies) {
    let parsed;
    try { parsed = JSON.parse(chunk); } catch (_) { return; }
    const list = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const res = item.result && typeof item.result === "object" ? item.result : item;
      const ok = res.kind === 0 || res.kind === "Result.Ok" || (res === item && item.data && typeof item.data === "object");
      if (!ok) continue;
      const val = res.value !== undefined ? res.value : (res === item && item.data ? item : null);
      if (typeof val === "string") {
        if (want(val)) bodies.push(val);
      } else if (val && typeof val === "object") {
        const s = JSON.stringify(val);
        if (want(s)) bodies.push(s);
      }
    }
  }

  function collectJsonSsrBodies(source, want, bodies) {
    const trimmed = source.trimStart();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      if (want(trimmed)) parseJsonSsrChunk(trimmed, want, bodies);
      return;
    }
    const marker = 'type="application/json"';
    let pos = 0;
    while ((pos = source.indexOf(marker, pos)) !== -1) {
      const gt = source.indexOf(">", pos + marker.length);
      if (gt === -1) break;
      const close = source.indexOf("</script>", gt + 1);
      if (close === -1) break;
      const chunk = source.slice(gt + 1, close).trim();
      pos = close + 9;
      if (chunk && (chunk.startsWith("[") || chunk.startsWith("{")) && want(chunk)) {
        parseJsonSsrChunk(chunk, want, bodies);
      }
    }
  }

  function isTweetSsrPayload(raw) {
    return raw.includes("favorite_count") || raw.includes("media_entities2") || raw.includes("video_info") ||
      (raw.includes("user_result_by_screen_name") && raw.includes("relationship_counts"));
  }

  // 首屏里独立的资料卡也可能包含粉丝数。兼容旧版 Result.Ok、JS Relay kind:0 与新版 application/json 流式脚本,不执行脚本。
  // 用线性 indexOf + 引号扫描替代大正则,避免数 MB 水合脚本上的长时主线程卡顿。
  function initialTweetBodies(source) {
    if (!source) return [];
    const bodies = [];
    collectJsonSsrBodies(source, isTweetSsrPayload, bodies);
    if (!source.includes('kind:"Result.Ok"') && !source.includes("kind:0,value:")) return bodies;
    const prefixes = ['kind:"Result.Ok",value:"', 'kind:0,value:"'];
    const len = source.length;
    for (const prefix of prefixes) {
      let pos = 0;
      while ((pos = source.indexOf(prefix, pos)) !== -1) {
        const start = pos + prefix.length - 1; // 指向开引号 "
        let i = start + 1;
        while (i < len) {
          const ch = source.charCodeAt(i);
          if (ch === 92) { i += 2; continue; } // 反斜杠转义
          if (ch === 34) break;                // 闭引号 "
          i++;
        }
        if (i >= len) break;
        const raw = source.slice(start, i + 1);
        pos = i + 1;
        if (!isTweetSsrPayload(raw)) continue;
        // JS 字符串里 X 会把 < 写成 \x3C。转换为 JSON 转义,保留正文中成对的反斜杠。
        const json = raw.includes("\\x") ? raw.replace(/\\\\|\\x([\da-fA-F]{2})/g, (s, hex) => hex ? "\\u00" + hex : s) : raw;
        try { bodies.push(JSON.parse(json)); } catch (_) {}
      }
    }
    return bodies;
  }

  // 新版关注页首屏由 SSR 流式脚本下发 FollowingProduct-Timeline(application/json、Relay kind:0 或 Result.Ok)。
  function initialFollowingBodies(source) {
    if (!source || !source.includes("following_timeline")) return [];
    const bodies = [];
    collectJsonSsrBodies(source, (raw) => raw.includes("following_timeline"), bodies);
    for (const m of source.matchAll(/kind:(?:"Result\.Ok"|0),value:("(?:[^"\\]|\\.)*")/g)) {
      const raw = m[1];
      if (!raw.includes("following_timeline")) continue;
      const json = raw.replace(/\\\\|\\x([\da-fA-F]{2})/g, (s, hex) => hex ? "\\u00" + hex : s);
      try { bodies.push(JSON.parse(json)); } catch (_) {}
    }
    return bodies;
  }

  // 只允许安全的推特头像直链
  function safeAvatarUrl(url) {
    if (typeof url !== "string") return "";
    return /^https:\/\/pbs\.twimg\.com\//.test(url) ? url : "";
  }

  // 解析新版/旧版关注列表接口(following_timeline),按顺序返回用户与底部分页游标状态。
  function extractFollowing(json) {
    const users = [];
    const seen = new Set();
    let found = false;
    let bottomCursor = null;

    function visitInstructions(instructions) {
      if (!Array.isArray(instructions)) return;
      for (const ins of instructions) {
        const entries = ins && Array.isArray(ins.entries) ? ins.entries : ins && ins.entry ? [ins.entry] : null;
        if (!entries) continue;
        for (const entry of entries) {
          const content = entry && entry.content;
          if (!content || typeof content !== "object") continue;
          const ctype = content.cursor_type || content.cursorType;
          if ((content.__typename === "TimelineTimelineCursor" || content.entryType === "TimelineTimelineCursor") && ctype === "Bottom") {
            bottomCursor = typeof content.value === "string" ? content.value : "";
            continue;
          }
          const item = content.content || content.itemContent;
          if (!item || typeof item !== "object") continue;
          const r = item.user_results && item.user_results.result;
          if (!r || typeof r !== "object" || r.__typename !== "User") continue;
          const core = r.core || {};
          const legacy = r.legacy || {};
          const screenName = core.screen_name || legacy.screen_name;
          if (!screenName) continue;
          const handle = String(screenName).toLowerCase();
          if (seen.has(handle)) continue;
          seen.add(handle);
          const rp = r.relationship_perspectives || {};
          const bio = (r.profile_bio && r.profile_bio.description) || legacy.description || "";
          users.push({
            handle,
            screenName: String(screenName),
            name: String(core.name || legacy.name || ""),
            avatar: safeAvatarUrl((r.avatar && r.avatar.image_url) || legacy.profile_image_url_https),
            bio: typeof bio === "string" ? bio : "",
            followedBy: rp.followed_by === true || r.is_followed_by === true || legacy.followed_by === true,
            iFollow: rp.following === true || r.is_following === true || legacy.following === true,
          });
        }
      }
    }

    const visited = new WeakSet();
    (function walk(node) {
      if (!node || typeof node !== "object" || visited.has(node)) return;
      visited.add(node);
      if (Array.isArray(node)) { node.forEach(walk); return; }
      if (node.following_timeline && typeof node.following_timeline === "object") {
        found = true;
        const tl = node.following_timeline.timeline || node.following_timeline;
        visitInstructions(tl && tl.instructions);
      }
      for (const k in node) walk(node[k]);
    })(json);

    const isEnd = found && (users.length === 0 || (typeof bottomCursor === "string" && /^0\|/.test(bottomCursor)));
    return { found, users, bottomCursor, isEnd };
  }

  // 新版时间链接没有 datetime,用帖子 Snowflake ID 中的毫秒时间兜底。
  function snowflakeTime(id) {
    if (!/^\d{15,20}$/.test(id)) return null;
    const ms = Number(BigInt(id) >> 22n) + 1288834974657;
    return ms <= Date.now() ? ms : null;
  }

  // 返回 { users: [...], tweets: [...] }
  function extract(json) {
    const users = [];
    const tweets = [];
    const seen = new WeakSet();

    (function walk(node) {
      if (!node || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) { node.forEach(walk); return; }

      if (node.__typename === "User") {
        const u = readUser(node);
        if (u) users.push(u);
      } else if (
        (node.__typename === "Tweet" || (!node.__typename && (node.rest_id || (node.legacy && node.legacy.id_str)))) &&
        ((node.core && node.core.user_results) || Array.isArray(node.media_entities2))
      ) {
        // 兼容 TweetWithVisibilityResults.tweet 等不带 __typename 的推文对象,以及精简作者节点
        const au = node.core && node.core.user_results && node.core.user_results.result;
        const handle = au?.core?.screen_name || au?.legacy?.screen_name || "";
        const t = readTweet(node, handle ? String(handle).toLowerCase() : "");
        if (t) tweets.push(t);
      }
      for (const k in node) walk(node[k]);
    })(json);

    return { users, tweets };
  }

  const interactionsOf = (t) => t.likes + t.retweets + t.replies + t.quotes;

  // ---------- 内存表 ----------
  // 有上限的 Map,按最近使用淘汰:get / set 都会把条目挪到最新,peek 只读不挪。
  class LruMap {
    constructor(max) { this.max = max; this.map = new Map(); }
    get size() { return this.map.size; }
    has(k) { return this.map.has(k); }
    peek(k) { return this.map.get(k); }
    get(k) {
      if (!this.map.has(k)) return undefined;
      const v = this.map.get(k);
      this.map.delete(k);
      this.map.set(k, v);
      return v;
    }
    set(k, v) {
      this.map.delete(k);
      this.map.set(k, v);
      while (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
      return this;
    }
    delete(k) { return this.map.delete(k); }
    keys() { return this.map.keys(); }
  }

  // 作者互动统计:每条推文只算一份(同一条再次出现时用更新后的数字替换),
  // 每个作者只保留最近 perAuthor 条,作者按最近使用淘汰,淘汰时连同统计一起删,不会重复计数。
  function createAuthorStats(maxAuthors = 3000, perAuthor = 200) {
    const authors = new LruMap(maxAuthors);
    return {
      get size() { return authors.size; },
      add(t) {
        if (!t || !t.author || !t.id) return;
        let a = authors.get(t.author);
        if (!a) { a = { views: 0, interactions: 0, weighted: 0, ids: new Map() }; authors.set(t.author, a); }
        const views = t.views || 0;
        const inter = interactionsOf(t) || 0;
        const w = weightedInteractionsOf(t) || 0;
        const old = a.ids.get(t.id);
        if (old) {
          if (views < old.views) return;
          a.views -= old.views;
          a.interactions -= old.interactions;
          a.weighted -= old.weighted || 0;
          a.ids.delete(t.id);
        }
        a.ids.set(t.id, { views, interactions: inter, weighted: w });
        a.views += views;
        a.interactions += inter;
        a.weighted += w;
        while (a.ids.size > perAuthor) {
          const [k, c] = a.ids.entries().next().value;
          a.ids.delete(k);
          a.views -= c.views;
          a.interactions -= c.interactions;
          a.weighted -= c.weighted || 0;
        }
      },
      get(author) { return author ? authors.get(author) || null : null; },
    };
  }

  // ---------- 推文流速与 X 推荐指标 ----------
  // 参考 xai-org/x-algorithm (home-mixer/util/popular_posts.rs 与 params/param.rs):
  // 1. 热门池浏览衰减模型:V(t) = A · (1 - e^(-λt)), 半衰期 8h (λ = ln2 / 8), t 下限 0.5h。
  //    年龄 <= 2h 用平均速度(不惩罚刚起飞的新帖), > 2h 用衰减导数 V'(t) = A·λ·e^(-λt)(不虚高老帖)。
  // 2. 动作加权互动:点赞 0.66、转发 1、回复 5、引用 5、收藏 2(回复/引用权重远高于点赞)。
  const DECAY_HALF_LIFE_H = 8;
  const DECAY_LAMBDA = Math.LN2 / DECAY_HALF_LIFE_H;
  const DECAY_FLOOR_H = 0.5;
  const PROJECTION_WINDOW_H = 24;
  const BREAKOUT_MIN_FOLLOWERS = 500;
  const VIRAL_VIEWS_FLOOR = 1000;
  const VIRAL_VIEWS_CAP = 1e6;
  const ENGAGEMENT_WEIGHTS = Object.freeze({ like: 0.66, retweet: 1, reply: 5, quote: 5, bookmark: 2 });

  function weightedInteractionsOf(t) {
    if (!t) return 0;
    const W = ENGAGEMENT_WEIGHTS;
    return (
      W.like * (t.likes || 0) +
      W.retweet * (t.retweets || 0) +
      W.reply * (t.replies || 0) +
      W.quote * (t.quotes || 0) +
      W.bookmark * (t.bookmarks || 0)
    );
  }

  function weightedEngagementOf(t) {
    if (!t || !(t.views > 0)) return null;
    return weightedInteractionsOf(t) / t.views;
  }

  function ageHoursOf(t, now) {
    if (!t || !t.createdAt || !Number.isFinite(now)) return null;
    const created = new Date(t.createdAt).getTime();
    if (!Number.isFinite(created) || now < created) return null;
    return (now - created) / 3600e3;
  }

  function elapsedShare(ageH) {
    return 1 - Math.exp(-DECAY_LAMBDA * Math.max(ageH, DECAY_FLOOR_H));
  }

  // 预计 24 小时浏览(X 热门帖子候选池同款公式):超过 24 小时返回实际浏览量
  function projectedViews24h(t, now) {
    if (!t || !(t.views > 0)) return null;
    const age = ageHoursOf(t, now);
    if (age === null) return null;
    if (age >= PROJECTION_WINDOW_H) return t.views;
    const sat = 1 - Math.exp(-DECAY_LAMBDA * PROJECTION_WINDOW_H);
    return Math.round(Math.max(t.views, (t.views * sat) / elapsedShare(age)));
  }

  // 破圈系数 = 浏览量 / max(作者粉丝数, 500)
  function breakoutRatioOf(t, followers) {
    if (!t || !(t.views > 0) || typeof followers !== "number" || !(followers >= 0)) return null;
    return t.views / Math.max(followers, BREAKOUT_MIN_FOLLOWERS);
  }

  function velocityOf(t, now) {
    if (!t || !t.views || !t.createdAt) return null;
    const created = new Date(t.createdAt).getTime();
    if (!Number.isFinite(created)) return null;
    const hours = Math.max((now - created) / 3600e3, 0.1);
    if (hours <= 2) return t.views / hours;
    const total = t.views / elapsedShare(hours);
    return total * DECAY_LAMBDA * Math.exp(-DECAY_LAMBDA * hours);
  }

  // 0 普通(无图标) / 1 升温 / 2 热门 / 3 爆款,后三档带 🚀
  function velocityLevel(v, cfg) {
    const c = cfg || DEFAULTS;
    if (v >= c.velocityViral) return 3;
    if (v >= (c.velocityHot ?? DEFAULTS.velocityHot)) return 2;
    if (v >= c.velocityTrending) return 1;
    return 0;
  }

  // 0-100 爆款综合分(参考 X 推荐机制):
  // - 有粉丝数时:预计 24h 浏览(45 分,log 刻度 1k~100w) + X 加权互动率(35 分) + 破圈系数(20 分,10 倍粉丝满分);
  // - 粉丝数未知时:预计 24h 浏览(55 分) + X 加权互动率(45 分)。
  function viralScore(t, now, followers) {
    const v = velocityOf(t, now);
    if (v === null || !(t.views > 0)) return null;
    const clamp01 = (x) => Math.min(1, Math.max(0, x));
    const proj = projectedViews24h(t, now) || t.views;
    const viewsPart = clamp01(
      (Math.log10(Math.max(proj, 1)) - Math.log10(VIRAL_VIEWS_FLOOR)) /
        (Math.log10(VIRAL_VIEWS_CAP) - Math.log10(VIRAL_VIEWS_FLOOR)),
    );
    const wer = weightedEngagementOf(t) || 0;
    const engPart = clamp01(wer / 0.12);
    const br = breakoutRatioOf(t, followers);
    if (br !== null) {
      const brPart = clamp01(br / 10);
      return Math.min(100, Math.round(viewsPart * 45 + engPart * 35 + brPart * 20));
    }
    return Math.min(100, Math.round(viewsPart * 55 + engPart * 45));
  }

  const ROCKET = "\u{1F680}";
  const LEVEL_NAMES = ["普通", "升温", "热门", "爆款"];

  function velocityTag(t, now, cfg) {
    const v = velocityOf(t, now);
    if (v === null) return null;
    const shown = Math.round(v);
    const level = velocityLevel(shown, cfg);
    const text = (level > 0 ? ROCKET + " " : "") + `${fmtVel(shown)}/h`;
    return { key: "velocity", text, cls: "v" + level, value: v, level };
  }

  // ---------- 账号质量 ----------
  const ratioOf = (u) => (u.following > 0 ? u.followers / u.following : u.followers);

  // 关注数 / 粉丝数,不代表实际互关人数占比。
  function followingRatioOf(u) {
    if (!Number.isFinite(u.followers) || !Number.isFinite(u.following) || u.followers < 0 || u.following < 0) return null;
    if (u.followers === 0) return u.following > 0 ? Infinity : null;
    return u.following / u.followers;
  }

  function fmtFollowingRatio(r) {
    if (r === null || Number.isNaN(r) || r < 0) return "—";
    if (r === Infinity) return "∞";
    const percent = r * 100;
    if (percent > 0 && percent < 0.01) return "<0.01%";
    return percent.toFixed(2).replace(/\.?0+$/, "") + "%";
  }

  function engagementOf(stat) {
    if (!stat || stat.views < 2000) return null;
    return stat.interactions / stat.views;
  }

  // ---------- 内容方向 ----------
  // 按账号简介(权重大)和刷到过的推文(累计)判断博主主要做什么。
  // weight < 1 的方向(泛词多)需要更多证据才显示。拉丁词按单词边界匹配,中文词按子串匹配。
  const DOMAINS = [
    { key: "code", name: "AI编程", weight: 1, kw: ["vibe coding", "vibecoding", "vibe coder", "cursor", "claude code", "codex", "copilot", "windsurf", "程序员", "开发者", "独立开发", "全栈", "前端", "后端", "coding", "developer", "software engineer", "软件工程师", "ai engineer", "engineering", "code", "coder", "programmer", "unity", "开源项目", "编程", "写代码", "程序猿", "github"] },
    { key: "agent", name: "智能体", weight: 1, kw: ["agent", "智能体", "工作流", "workflow", "mcp", "fde", "skills", "skill", "自动化", "n8n", "dify", "coze", "langchain", "openclaw", "multi-agent"] },
    { key: "video", name: "AI视频", weight: 1, kw: ["ai视频", "ai电影", "视频生成", "短视频", "可灵", "即梦", "sora", "veo", "runway", "kling", "seedance", "海螺", "剪辑", "影视", "视效", "分镜", "数字人", "video generation", "ai video", "电影"] },
    { key: "design", name: "AI设计", weight: 1, kw: ["设计师", "设计", "midjourney", "生图", "绘画", "绘图", "插画", "视觉", "海报", "comfyui", "stable diffusion", "flux", "nano banana", "figma", "ui", "ux", "design", "designer", "文生图", "美术"] },
    { key: "model", name: "大模型", weight: 1, kw: ["大模型", "llm", "研究员", "算法", "模型评测", "论文", "本地模型", "强化学习", "rl", "research", "researcher", "机器学习", "deep learning", "transformer", "预训练", "微调", "fine-tuning", "ai研究", "frontier"] },
    { key: "biz", name: "出海变现", weight: 1, kw: ["出海", "变现", "副业", "赚钱", "赚美金", "美金", "美刀", "saas", "增长黑客", "seo", "一人公司", "一人事业", "mrr", "月入", "创业", "startup", "indie", "build in public", "building in public", "arr", "营收"] },
    { key: "tools", name: "AI工具", weight: 1, fallback: true, kw: ["ai工具", "工具实战", "工具分享", "好用工具", "效率工具", "提效", "薅羊毛", "tools", "实用技巧", "教程", "横评", "实测"] },
    { key: "creator", name: "自媒体", weight: 1, kw: ["自媒体", "涨粉", "运营", "内容创作", "公众号", "小红书", "抖音", "社群", "博主", "创作者", "newsletter", "youtube", "youtuber", "播客", "写作"] },
    { key: "invest", name: "投资", weight: 1, kw: ["美股", "a股", "港股", "股票", "投资", "投研", "基金", "量化", "期权", "财经", "宏观", "财报", "交易", "investor", "invest", "stock", "trading", "全球资产"] },
    { key: "web3", name: "Web3", weight: 1, kw: ["web3", "crypto", "btc", "比特币", "eth", "以太坊", "defi", "nft", "链上", "solana", "空投", "airdrop", "铭文", "gamefi", "币圈", "meme", "加密", "dex", "alpha"] },
    { key: "product", name: "产品", weight: 0.8, kw: ["产品经理", "产品", "pm", "apm", "product manager", "product", "用户体验"] },
    { key: "life", name: "成长", weight: 0.5, fallback: true, kw: ["学习", "成长", "读书", "随笔", "日常", "生活", "思考", "复盘", "记录", "认知", "感悟", "长期主义", "life", "journal"] },
    { key: "ai", name: "AI", weight: 0.4, fallback: true, kw: ["ai", "aigc", "人工智能", "gpt", "chatgpt", "claude", "gemini", "deepseek", "grok", "openai", "anthropic"] },
  ];
  const DOMAIN_MIN = 3; // 加权得分达到才显示:简介命中 1 个词 = 3 分,推文命中 1 条 = 1 分

  const escRx = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function compileDomain(d) {
    return {
      key: d.key,
      name: d.name,
      weight: d.weight,
      fallback: !!d.fallback,
      rxs: d.kw.map((w) =>
        /^[\x00-\x7f]+$/.test(w)
          ? new RegExp("(?<![a-z0-9])" + escRx(w.toLowerCase()) + "(?![a-z0-9])")
          : new RegExp(escRx(w.toLowerCase())),
      ),
    };
  }
  const BUILTIN = DOMAINS.map(compileDomain);

  // 自定义方向:每行"名称=关键词1,关键词2"。排在内置之前,权重 1.2(用户写的优先)
  const customCache = { text: null, rows: [] };
  function parseCustomDomains(text) {
    if (customCache.text === text) return customCache.rows;
    const out = [];
    String(text || "").split(/\r?\n/).forEach((line, i) => {
      const m = line.match(/^\s*([^=＝]{1,8}?)\s*[=＝]\s*(.+)$/);
      if (!m) return;
      const kw = m[2].split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
      if (kw.length) out.push(compileDomain({ key: "custom" + i, name: m[1].trim(), weight: 1.2, kw }));
    });
    customCache.text = text;
    customCache.rows = out;
    return out;
  }

  // 每个方向命中了几个不同的词。先去掉链接和 @账号名,再把"ai 视频"这种中间的空格去掉
  function domainHits(text, domains) {
    const t = String(text || "")
      .toLowerCase()
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/@\w+/g, " ")
      .replace(/ai\s+(?=[\u4e00-\u9fff])/g, "ai");
    const out = {};
    for (const d of domains) {
      let n = 0;
      for (const rx of d.rxs) if (rx.test(t)) n++;
      if (n) out[d.key] = n;
    }
    return out;
  }

  // bio: 简介文本;tweetScores: { 方向key: 命中的推文条数 }(累计);custom: 自定义词典文本
  // 返回 [{ key, name, score }] 从高到低,只含够分数的
  function pickDomains(bio, tweetScores, custom) {
    const domains = [...parseCustomDomains(custom), ...BUILTIN];
    const hits = domainHits(bio, domains);
    const ts = tweetScores || {};
    const rows = [];
    domains.forEach((d, order) => {
      const raw = Math.min(hits[d.key] || 0, 2) * 3 + Math.min(ts[d.key] || 0, 6);
      const score = raw * d.weight;
      if (score >= DOMAIN_MIN) rows.push({ key: d.key, name: d.name, score, order, fallback: d.fallback });
    });
    // 兜底方向(AI工具、成长、泛 AI)只在没有更具体方向时才作数
    const specific = rows.filter((r) => !r.fallback);
    const list = specific.length ? specific : rows;
    return list.sort((a, b) => b.score - a.score || a.order - b.order).map(({ key, name, score }) => ({ key, name, score }));
  }

  // 一条推文属于哪些方向(用来累计 tweetScores);转推的正文不是作者写的,不算
  function tweetDomains(text, custom) {
    if (!text || /^RT @/.test(text)) return [];
    return Object.keys(domainHits(text, [...parseCustomDomains(custom), ...BUILTIN]));
  }

// 质量标签。阈值是经验值,按展示优先级排序。
  function tags(user, stat, now, cfg, extra) {
    const on = (cfg && cfg.tags) || DEFAULTS.tags;
    const out = [];
    const { followers, following } = user;
    const ratio = ratioOf(user);

    if (on.relation) {
      if (user.followedBy && user.iFollow) out.push({ key: "relation", tid: "mutual", text: "互关", cls: "rel" });
      else if (user.followedBy) out.push({ key: "relation", tid: "followsYou", text: "关注了你", cls: "rel" });
    }
    // 只标「我关注了对方但对方没关注我」。关系字段来自 X 已返回的数据;
    // 没关注的陌生人不标,否则几乎每条推文都会带上这个标签
    if (on.notFollowBack && user.iFollow && !user.followedBy)
      out.push({ key: "notFollowBack", text: "未回关", cls: "warn" });
    if (on.domain && extra && extra.domain)
      out.push({ key: "domain", text: extra.domain.name, cls: "dom", dom: extra.domain.key });
    if (on.bigV && followers >= 10000 && ratio >= 10) out.push({ key: "bigV", text: "大V", cls: "hi" });
    if (on.farm && following >= 1000 && ratio > 0.8 && ratio < 1.25 && followers < 5000)
      out.push({ key: "farm", text: "疑似互粉号", cls: "warn" });

    const days = user.createdAt ? (now - new Date(user.createdAt).getTime()) / 86400000 : null;
    if (on.newAcct && days !== null && days >= 0 && days < 90) out.push({ key: "newAcct", text: "新号", cls: "warn" });

    const er = engagementOf(stat);
    if (er !== null) {
      if (on.engaged && er >= 0.03) out.push({ key: "engaged", text: "高互动", cls: "hi" });
      else if (on.lowActive && er < 0.001 && followers >= 5000)
        out.push({ key: "lowActive", text: "低活跃", cls: "warn" });
    }
    if (on.oldAcct && days !== null && days > 365 * 8) out.push({ key: "oldAcct", text: "老号", cls: "" });
    return out;
  }

  // 粉丝量分级 0..4,用于配色
  function tier(followers) {
    if (followers >= 1e6) return 4;
    if (followers >= 1e5) return 3;
    if (followers >= 1e4) return 2;
    if (followers >= 1e3) return 1;
    return 0;
  }

  // 1 万以内显示精确值,以上中文用"万"、"亿",英文用 K / M / B
  function fmt(n, lang) {
    if (n < 10000) return String(n);
    const cut = (v, d) => v.toFixed(d).replace(/\.?0+$/, "");
    if (lang === "en") {
      if (n < 1e6) return cut(n / 1e3, n < 1e5 ? 1 : 0) + "K";
      if (n < 1e9) return cut(n / 1e6, n < 1e7 ? 2 : 1) + "M";
      return cut(n / 1e9, 2) + "B";
    }
    if (n < 1e8) return cut(n / 1e4, n < 1e5 ? 2 : 1) + "万";
    return cut(n / 1e8, 2) + "亿";
  }

  // 原操作栏曝光量格式:1 万以下带千分位逗号(如 6,028),1 万以上沿用万/K/M/B,贴近 X 原生展示
  function fmtActionViews(n, lang) {
    const v = Math.round(Number(n) || 0);
    if (v <= 0) return "0";
    if (v < 10000) return v.toLocaleString("en-US");
    return fmt(v, lang);
  }

  function fmtRatio(r) {
    return r >= 100 ? String(Math.round(r)) : r >= 10 ? r.toFixed(0) : r.toFixed(1);
  }

  // 流速:1000 以下精确值,1k-9.9k 用 k(向下取整,避免 4999 显示成 5k 看起来像跨档),1 万起中文沿用万/亿,英文继续用 k
  function fmtVel(n, lang) {
    if (n < 1000) return String(n);
    if (n < 10000) return String(Math.floor(n / 100) / 10) + "k";
    if (lang === "en" && n < 1e6) return String(Math.floor(n / 1000)) + "k";
    return fmt(n, lang);
  }

  // ---------- 取关小时配额 ----------
  const HOURLY_UNFOLLOW_LIMIT = 50;
  const HOUR_MS = 3600e3;

  // log: 成功取关的时间戳数组。返回 { recent, used, left, resetInMs }
  // resetInMs = 再过多久至少空出 1 个名额(未用满时为 0)
  function unfollowQuota(log, now, limit = HOURLY_UNFOLLOW_LIMIT) {
    const recent = (Array.isArray(log) ? log : [])
      .filter((t) => Number.isFinite(t) && t <= now && now - t < HOUR_MS)
      .sort((a, b) => a - b);
    const used = recent.length;
    const left = Math.max(0, limit - used);
    const resetInMs = left > 0 ? 0 : recent[used - limit] + HOUR_MS - now;
    return { recent, used, left, resetInMs };
  }

  // ---------- 页面路径(互关清理用) ----------
  const RESERVED = new Set(["home", "explore", "notifications", "messages", "compose", "search", "settings", "i", "jobs", "lists", "communities"]);

  function profilePathToHandle(pathname) {
    const m = String(pathname || "").match(/^\/@?([A-Za-z0-9_]{1,15})(?:\/|$)/);
    if (!m) return null;
    const h = m[1].toLowerCase();
    return RESERVED.has(h) ? null : h;
  }

  // 只认 /<handle>/following,不含 /followers、/verified_followers
  function followingPageHandle(pathname) {
    const m = String(pathname || "").match(/^\/([A-Za-z0-9_]{1,15})\/following\/?$/);
    if (!m) return null;
    const h = m[1].toLowerCase();
    return RESERVED.has(h) ? null : h;
  }

  // ---------- 高级搜索筛选(操作符与查询构建) ----------
  const SEARCH_CATEGORIES = ["query", "source", "filters", "type"];
  const SEARCH_LANGS = ["", "zh", "en", "ja", "ko", "es", "fr", "de", "ru", "pt", "ar", "hi"];
  const SEARCH_FIELDS = [
    { key: "exactPhrase", category: "query", type: "text", labelKey: "sf.f.exactPhrase", hintKey: "sf.h.exactPhrase" },
    { key: "orTerms", category: "query", type: "text", labelKey: "sf.f.orTerms", hintKey: "sf.h.orTerms" },
    { key: "exclude", category: "query", type: "text", labelKey: "sf.f.exclude", hintKey: "sf.h.exclude" },
    { key: "hashtag", category: "query", type: "text", labelKey: "sf.f.hashtag" },
    { key: "url", category: "query", type: "text", labelKey: "sf.f.url", hintKey: "sf.h.url" },
    { key: "from", category: "source", type: "text", labelKey: "sf.f.from", hintKey: "sf.h.from" },
    { key: "to", category: "source", type: "text", labelKey: "sf.f.to", hintKey: "sf.h.from" },
    { key: "filterVerified", category: "source", type: "bool", labelKey: "sf.f.filterVerified" },
    { key: "filterFollows", category: "source", type: "bool", labelKey: "sf.f.filterFollows" },
    { key: "near", category: "source", type: "text", labelKey: "sf.f.near", hintKey: "sf.h.near" },
    { key: "within", category: "source", type: "within", labelKey: "sf.f.within", hintKey: "sf.h.within" },
    { key: "withinTime", category: "filters", type: "withinTime", labelKey: "sf.f.withinTime", hintKey: "sf.h.withinTime" },
    { key: "since", category: "filters", type: "date", labelKey: "sf.f.since" },
    { key: "until", category: "filters", type: "date", labelKey: "sf.f.until" },
    { key: "minFaves", category: "filters", type: "number", labelKey: "sf.f.minFaves" },
    { key: "minRetweets", category: "filters", type: "number", labelKey: "sf.f.minRetweets" },
    { key: "minReplies", category: "filters", type: "number", labelKey: "sf.f.minReplies" },
    { key: "radioMedia", category: "type", type: "radioMedia", labelKey: "sf.f.mediaGroup" },
    { key: "filterLinks", category: "type", type: "bool", labelKey: "sf.f.filterLinks" },
    { key: "filterQuote", category: "type", type: "bool", labelKey: "sf.f.filterQuote" },
    { key: "filterReplies", category: "type", type: "bool", labelKey: "sf.f.excludeReplies" },
  ];

  function qIfNeeded(v) {
    if (v == null) return "";
    const s = String(v).trim();
    if (!s) return "";
    if (/^".*"$/.test(s)) return s;
    return /\s/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s;
  }

  function splitCSV(v) {
    if (!v) return [];
    return String(v).split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  }

  function toSearchInt(v) {
    if (v === "" || v == null) return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }

  function pushSearchOp(out, op, value) {
    if (value == null) return;
    const s = String(value).trim();
    if (s) out.push(`${op}${qIfNeeded(s)}`);
  }

  // 把面板状态组装成单行 X 搜索语法,并返回冲突提示 key 列表
  function buildSearchQuery(state) {
    const out = [];
    const warnings = [];
    const s = state || {};

    if (s.keywords && String(s.keywords).trim()) out.push(String(s.keywords).trim());
    if (s.exactPhrase && String(s.exactPhrase).trim()) {
      const p = String(s.exactPhrase).trim().replace(/^"|"$/g, "");
      if (p) out.push(`"${p}"`);
    }
    const ors = splitCSV(s.orTerms);
    if (ors.length >= 2) out.push("(" + ors.map(qIfNeeded).join(" OR ") + ")");
    else if (ors.length === 1) out.push(qIfNeeded(ors[0]));

    splitCSV(s.exclude).forEach((term) => out.push("-" + qIfNeeded(term)));

    if (s.hashtag && String(s.hashtag).trim()) {
      const h = String(s.hashtag).trim().replace(/^#/, "");
      if (h) out.push("#" + h);
    }
    if (s.cashtag && String(s.cashtag).trim()) {
      const c = String(s.cashtag).trim().replace(/^\$/, "");
      if (c) out.push("$" + c);
    }
    if (s.force && String(s.force).trim()) out.push("+" + String(s.force).trim());

    if (s.from) pushSearchOp(out, "from:", String(s.from).trim().replace(/^@/, ""));
    if (s.to) pushSearchOp(out, "to:", String(s.to).trim().replace(/^@/, ""));
    if (s.mention) {
      const m = String(s.mention).trim().replace(/^@/, "");
      if (m) out.push("@" + m);
    }
    if (s.filterVerified === "on") out.push("filter:verified");
    if (s.filterFollows === "on") out.push("filter:follows");

    const wtVal = s.withinTime && typeof s.withinTime.value === "number" && Number.isFinite(s.withinTime.value) ? Math.trunc(s.withinTime.value) : 0;
    if (wtVal > 0) {
      if (s.since || s.until) warnings.push("sf.conflictTime");
      const u = ["d", "h", "m", "s"].includes(s.withinTime.unit) ? s.withinTime.unit : "d";
      out.push(`within_time:${wtVal}${u}`);
    } else {
      if (s.since) out.push(`since:${s.since}`);
      if (s.until) out.push(`until:${s.until}`);
    }
    const st = toSearchInt(s.sinceTime);
    if (st !== null && st > 0) out.push(`since_time:${st}`);
    const ut = toSearchInt(s.untilTime);
    if (ut !== null && ut > 0) out.push(`until_time:${ut}`);

    for (const [k, op] of [["minFaves", "min_faves"], ["minRetweets", "min_retweets"], ["minReplies", "min_replies"]]) {
      const n = toSearchInt(s[k]);
      if (n !== null && n >= 0) out.push(`${op}:${n}`);
    }
    for (const [k, op] of [["maxFaves", "min_faves"], ["maxRetweets", "min_retweets"], ["maxReplies", "min_replies"]]) {
      const n = toSearchInt(s[k]);
      if (n !== null && n >= 0) out.push(`-${op}:${n + 1}`);
    }
    if (s.filterHasEngagement === "on") out.push("filter:has_engagement");
    if (s.filterHasEngagement === "exclude") out.push("-filter:has_engagement");

    const mediaOp = { media: "filter:media", images: "filter:images", videos: "filter:videos" }[s.radioMedia];
    if (mediaOp) out.push(mediaOp);
    if (s.filterLinks === "on") out.push("filter:links");
    if (s.filterQuote === "on") out.push("filter:quote");
    if (s.filterReplies === "on") out.push("-filter:replies");

    if (s.lang) out.push(`lang:${s.lang}`);
    if (s.near && String(s.near).trim()) {
      pushSearchOp(out, "near:", String(s.near).trim());
      const wVal = s.within && typeof s.within.value === "number" && Number.isFinite(s.within.value) ? Math.trunc(s.within.value) : 0;
      if (wVal > 0) {
        const u = s.within.unit === "mi" ? "mi" : "km";
        out.push(`within:${wVal}${u}`);
      }
    }
    if (s.geocode && String(s.geocode).trim()) out.push(`geocode:${String(s.geocode).trim()}`);
    if (s.url) pushSearchOp(out, "url:", String(s.url).trim());
    if (s.conversationId) pushSearchOp(out, "conversation_id:", String(s.conversationId).trim());
    if (s.quotedTweetId) pushSearchOp(out, "quoted_tweet_id:", String(s.quotedTweetId).trim());
    if (s.cardPoll === "on") out.push("card_name:poll*");

    return { query: out.join(" ").trim(), warnings };
  }

  const api = {
    DEFAULTS, SKINS, THEMES, LANG_PREFS, mergeSettings, thresholdErrors, extract, initialTweetBodies, initialFollowingBodies, extractFollowing, snowflakeTime, interactionsOf,
    ENGAGEMENT_WEIGHTS, weightedInteractionsOf, weightedEngagementOf, projectedViews24h, breakoutRatioOf,
    velocityOf, velocityLevel, viralScore, velocityTag, ROCKET, LEVEL_NAMES,
    tags, tier, fmt, fmtActionViews, fmtVel, fmtRatio, ratioOf, followingRatioOf, fmtFollowingRatio, engagementOf,
    DOMAINS, DOMAIN_MIN, parseCustomDomains, domainHits, pickDomains, tweetDomains,
    profilePathToHandle, followingPageHandle, HOURLY_UNFOLLOW_LIMIT, unfollowQuota,
    SEARCH_CATEGORIES, SEARCH_LANGS, SEARCH_FIELDS, buildSearchQuery,
    LruMap, createAuthorStats,
    isVideoUrl, mp4Variants, videosFromMedia, videosOfTweet, tweetIdFromInput, syndicationToken, syndicationUrl, fxTwitterUrl, fromSyndication, fromSsrHtml, fromFxTwitter,
    pickMedia, qualityLabel, fmtBitrate, fmtDuration, safeFileName, videoFileName, dlErrorKey,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SnowXParse = api;
})(typeof window !== "undefined" ? window : globalThis);
