// 纯函数模块:高性能 Markdown 解析器、Obsidian/Notion 语法兼容与 X Articles Draft.js 编译器。
// 零 DOM 依赖,内容脚本与单元测试共用。
(function (root) {
  "use strict";

  const MAX_BODY_MEDIA = 25; // X Articles 平台单篇正文媒体上限

  const HTML_ENTITIES = Object.freeze({
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0",
    copy: "\u00A9", reg: "\u00AE", trade: "\u2122", mdash: "\u2014", ndash: "\u2013",
    hellip: "\u2026", middot: "\u00B7", bull: "\u2022", laquo: "\u00AB", raquo: "\u00BB",
    lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201C", rdquo: "\u201D",
    deg: "\u00B0", times: "\u00D7", divide: "\u00F7", euro: "\u20AC", pound: "\u00A3", yen: "\u00A5",
  });

  const CALLOUT_ICONS = Object.freeze({
    note: "📝", abstract: "📋", summary: "📋", info: "ℹ️", todo: "☑️",
    tip: "💡", hint: "💡", important: "🔥", success: "✅", check: "✅", done: "✅",
    question: "❓", help: "❓", faq: "❓", warning: "⚠️", caution: "⚠️", attention: "⚠️",
    failure: "❌", fail: "❌", missing: "❌", danger: "🚨", error: "🚨", bug: "🐞",
    example: "🧪", quote: "💬", cite: "💬",
  });

  const VIDEO_EXT_RE = /\.(?:mp4|m4v|mov|webm)(?:[?#]|$)/i;
  const TWEET_URL_RE = /^(?:https?:\/\/)?(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(?:i\/web|[A-Za-z0-9_]{1,30})\/status(?:es)?\/(\d{5,25})(?:[/?#].*)?$/i;

  function decodeEntities(str) {
    if (!str || !str.includes("&")) return str || "";
    return str.replace(/&(#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, body) => {
      if (body[0] !== "#") return HTML_ENTITIES[body] !== undefined ? HTML_ENTITIES[body] : m;
      const code = body[1] === "x" || body[1] === "X"
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return m;
      try { return String.fromCodePoint(code); } catch (_) { return m; }
    });
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/"/g, "&quot;");
  }

  function sanitizeUrl(url) {
    const s = String(url || "").trim();
    if (!s) return "";
    try {
      const u = new URL(s);
      if (u.protocol === "https:" || u.protocol === "http:" || u.protocol === "mailto:") return s;
    } catch (_) {}
    return "";
  }

  function isLocalSource(src) {
    const s = String(src || "").trim();
    if (!s) return false;
    if (/^(?:https?:|data:|blob:)/i.test(s)) return false;
    if (s.startsWith("//")) return false;
    return true;
  }

  function isVideoSource(src) {
    const s = String(src || "").trim();
    return /^data:video\//i.test(s) || VIDEO_EXT_RE.test(s);
  }

  function extractTweetId(line) {
    const s = String(line || "").trim();
    if (!s) return null;
    // 支持裸链接或 <https://x.com/...>
    const unwrapped = s.startsWith("<") && s.endsWith(">") ? s.slice(1, -1).trim() : s;
    const m = TWEET_URL_RE.exec(unwrapped);
    return m ? m[1] : null;
  }

  // ---------- 快速启发式:判断剪贴板纯文本是否为 Markdown ----------
  function looksLikeMarkdown(raw) {
    const text = String(raw || "").trim();
    if (text.length < 4) return false;
    // 明确强特征:YAML frontmatter、代码块、GFM 表格、图片、Obsidian 嵌入
    if (/^---\r?\n[\s\S]+?\r?\n---(?:\r?\n|$)/.test(text)) return true;
    if (/^```/m.test(text) || /^~~~/m.test(text)) return true;
    if (/!\[[^\]]*\]\([^)]+\)/.test(text) || /!\[\[[^\]]+\]\]/.test(text)) return true;
    if (/^\|.+\|\r?\n\|[\s:|-]+\|/m.test(text)) return true;

    let score = 0;
    if (/^#{1,6}\s+\S/m.test(text)) score += 2;
    if (/\*\*[^*\n]+\*\*/.test(text) || /__[^_\n]+__/.test(text)) score += 1;
    if (/\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/.test(text)) score += 2;
    if (/^>\s+\S/m.test(text)) score += 1;
    if (/^(?:[-*+]|\d+\.)\s+\S/m.test(text)) {
      const listLines = text.match(/^(?:[-*+]|\d+\.)\s+\S/gm);
      if (listLines && listLines.length >= 2) score += 2;
      else score += 1;
    }
    if (/^[-*_]{3,}\s*$/m.test(text)) score += 1;
    if (/`[^`\n]+`/.test(text)) score += 1;
    if (/~~[^~\n]+~~/.test(text)) score += 1;
    return score >= 2;
  }

  // ---------- YAML Frontmatter 解析 ----------
  function extractFrontmatter(text) {
    const m = /^---\n([\s\S]*?)\n---(?:\n+|$)/.exec(text);
    if (!m) return { meta: {}, body: text };
    const meta = {};
    for (const line of m[1].split("\n")) {
      const idx = line.indexOf(":");
      if (idx <= 0) continue;
      const key = line.slice(0, idx).trim().toLowerCase();
      let val = line.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && val) meta[key] = val;
    }
    return { meta, body: text.slice(m[0].length) };
  }

  function unwrapCoverValue(raw) {
    if (!raw) return null;
    const s = String(raw).trim();
    const wiki = /^!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(s);
    if (wiki) return wiki[1].trim();
    const md = /^!\[[^\]]*\]\(\s*<?([^>\s)]+)>?(?:\s+["'][^"']*["'])?\s*\)$/.exec(s);
    if (md) return md[1].trim();
    return s;
  }

  // ---------- 引用链接定义收集 ----------
  function collectReferences(text) {
    const refs = new Map();
    const lines = text.split("\n");
    const kept = [];
    let fence = null;
    for (const line of lines) {
      const fm = /^\s*(```+|~~~+)/.exec(line);
      if (fm) {
        const ch = fm[1][0];
        if (!fence) fence = ch;
        else if (fence === ch) fence = null;
        kept.push(line);
        continue;
      }
      if (fence) { kept.push(line); continue; }
      const rm = /^ {0,3}\[([^\]]+)\]:[ \t]*(\S+)(?:[ \t]+(?:["'][^"']*["']|\([^)]*\)))?[ \t]*$/.exec(line);
      if (rm) {
        let target = rm[2].trim();
        if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
        const key = rm[1].trim().replace(/\s+/g, " ").toLowerCase();
        if (target) refs.set(key, target);
        kept.push("");
      } else {
        kept.push(line);
      }
    }
    return { body: kept.join("\n"), refs };
  }

  // ---------- 行内语法解析 (单趟递归下降, O(n)) ----------
  function parseInline(src, refs) {
    const text = [];
    const styles = [];
    const links = [];
    let len = 0;

    function pushText(s) {
      if (!s) return;
      text.push(s);
      len += s.length;
    }

    function appendChild(child, wrapStyles) {
      const start = len;
      pushText(child.text);
      for (const r of child.inlineStyleRanges) {
        styles.push({ offset: start + r.offset, length: r.length, style: r.style });
      }
      for (const l of child.links) {
        links.push({ offset: start + l.offset, length: l.length, url: l.url });
      }
      if (child.text.length > 0 && wrapStyles) {
        for (const st of wrapStyles) {
          styles.push({ offset: start, length: child.text.length, style: st });
        }
      }
    }

    const s = String(src || "");
    const n = s.length;
    let i = 0;

    while (i < n) {
      const ch = s[i];

      // 1. 反斜杠转义
      if (ch === "\\" && i + 1 < n && /[\\`*_{}[\]()#+\-.!~|<>]/.test(s[i + 1])) {
        pushText(s[i + 1]);
        i += 2;
        continue;
      }

      // 2. 行内代码 `code`
      if (ch === "`") {
        let ticks = 1;
        while (i + ticks < n && s[i + ticks] === "`") ticks++;
        const closer = "`".repeat(ticks);
        const end = s.indexOf(closer, i + ticks);
        if (end !== -1) {
          let code = s.slice(i + ticks, end);
          if (code.length >= 2 && code[0] === " " && code[code.length - 1] === " " && code.trim()) {
            code = code.slice(1, -1);
          }
          const start = len;
          pushText(code);
          if (code.length > 0) styles.push({ offset: start, length: code.length, style: "Code" });
          i = end + ticks;
          continue;
        }
      }

      // 3. Obsidian 维基链接 [[target|alias]]
      if (ch === "[" && s[i + 1] === "[" && (i === 0 || s[i - 1] !== "!")) {
        const end = s.indexOf("]]", i + 2);
        if (end !== -1) {
          const inner = s.slice(i + 2, end);
          const pipe = inner.indexOf("|");
          const label = (pipe >= 0 ? inner.slice(pipe + 1) : inner).trim();
          pushText(decodeEntities(label));
          i = end + 2;
          continue;
        }
      }

      // 4. Markdown 链接 [text](url) 或引用链接 [text][ref]
      if (ch === "[") {
        const closeBracket = findMatchingBracket(s, i);
        if (closeBracket !== -1) {
          const labelRaw = s.slice(i + 1, closeBracket);
          // 行内链接 [label](url "title")
          if (s[closeBracket + 1] === "(") {
            const parsedParen = parseLinkTarget(s, closeBracket + 1);
            if (parsedParen) {
              const child = parseInline(labelRaw, refs);
              const start = len;
              appendChild(child);
              const clean = sanitizeUrl(parsedParen.url);
              if (clean && child.text.length > 0) {
                links.push({ offset: start, length: child.text.length, url: clean });
              }
              i = parsedParen.end;
              continue;
            }
          }
          // 引用链接 [label][ref] 或 [label][]
          if (s[closeBracket + 1] === "[" && refs && refs.size) {
            const refEnd = s.indexOf("]", closeBracket + 2);
            if (refEnd !== -1) {
              const refKey = (s.slice(closeBracket + 2, refEnd) || labelRaw).trim().replace(/\s+/g, " ").toLowerCase();
              const target = refs.get(refKey);
              if (target) {
                const child = parseInline(labelRaw, refs);
                const start = len;
                appendChild(child);
                const clean = sanitizeUrl(target);
                if (clean && child.text.length > 0) {
                  links.push({ offset: start, length: child.text.length, url: clean });
                }
                i = refEnd + 1;
                continue;
              }
            }
          }
        }
      }

      // 5. 自动链接 <https://...> / <u>underline</u> / <strong> / <em> / <s> / <br>
      if (ch === "<") {
        const auto = /^<(https?:\/\/[^\s<>]+)>/.exec(s.slice(i));
        if (auto) {
          const clean = sanitizeUrl(auto[1]);
          const start = len;
          pushText(auto[1]);
          if (clean) links.push({ offset: start, length: auto[1].length, url: clean });
          i += auto[0].length;
          continue;
        }
        const tag = /^<(u|ins|strong|b|em|i|s|del|mark)>([\s\S]*?)<\/\1>/i.exec(s.slice(i));
        if (tag) {
          const tname = tag[1].toLowerCase();
          const styleMap = {
            u: ["Underline"], ins: ["Underline"],
            strong: ["Bold"], b: ["Bold"],
            em: ["Italic"], i: ["Italic"],
            s: ["Strikethrough"], del: ["Strikethrough"],
            mark: ["Bold"],
          };
          appendChild(parseInline(tag[2], refs), styleMap[tname]);
          i += tag[0].length;
          continue;
        }
        const anchor = /^<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/i.exec(s.slice(i));
        if (anchor) {
          const href = sanitizeUrl(anchor[1] || anchor[2] || "");
          const child = parseInline(anchor[3], refs);
          const start = len;
          appendChild(child);
          if (href && child.text.length > 0) links.push({ offset: start, length: child.text.length, url: href });
          i += anchor[0].length;
          continue;
        }
        if (/^<br\s*\/?>/i.test(s.slice(i))) {
          const br = /^<br\s*\/?>/i.exec(s.slice(i));
          pushText(" ");
          i += br[0].length;
          continue;
        }
      }

      // 6. 粗斜体 ***...*** / ___...___
      if ((ch === "*" && s.slice(i, i + 3) === "***") || (ch === "_" && s.slice(i, i + 3) === "___")) {
        const delim = s.slice(i, i + 3);
        const end = findDelimEnd(s, i + 3, delim);
        if (end !== -1) {
          appendChild(parseInline(s.slice(i + 3, end), refs), ["Bold", "Italic"]);
          i = end + 3;
          continue;
        }
      }

      // 7. 粗体 **...** / __...__
      if ((ch === "*" && s[i + 1] === "*") || (ch === "_" && s[i + 1] === "_")) {
        const delim = ch + ch;
        const end = findDelimEnd(s, i + 2, delim);
        if (end !== -1) {
          appendChild(parseInline(s.slice(i + 2, end), refs), ["Bold"]);
          i = end + 2;
          continue;
        }
      }

      // 8. 删除线 ~~...~~
      if (ch === "~" && s[i + 1] === "~") {
        const end = findDelimEnd(s, i + 2, "~~");
        if (end !== -1) {
          appendChild(parseInline(s.slice(i + 2, end), refs), ["Strikethrough"]);
          i = end + 2;
          continue;
        }
      }

      // 9. 斜体 *...* 或 _..._ (下划线避免误伤 snake_case 变量名)
      if (ch === "*" || (ch === "_" && (i === 0 || !/[A-Za-z0-9]/.test(s[i - 1])))) {
        const end = findSingleDelimEnd(s, i + 1, ch);
        if (end !== -1 && (ch === "*" || end + 1 >= n || !/[A-Za-z0-9]/.test(s[end + 1]))) {
          appendChild(parseInline(s.slice(i + 1, end), refs), ["Italic"]);
          i = end + 1;
          continue;
        }
      }

      // 10. HTML 实体 &amp; 等
      if (ch === "&") {
        const ent = /^&(?:#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/.exec(s.slice(i));
        if (ent) {
          pushText(decodeEntities(ent[0]));
          i += ent[0].length;
          continue;
        }
      }

      // 普通字符批量吞入,减少数组拼接次数
      let j = i + 1;
      while (j < n && !"\\`[*_~<&".includes(s[j])) j++;
      pushText(s.slice(i, j));
      i = j;
    }

    return { text: text.join(""), inlineStyleRanges: styles, links };
  }

  function findMatchingBracket(s, openIdx) {
    let depth = 0;
    for (let i = openIdx; i < s.length; i++) {
      if (s[i] === "\\" && i + 1 < s.length) { i++; continue; }
      if (s[i] === "[") depth++;
      else if (s[i] === "]") {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function parseLinkTarget(s, openParenIdx) {
    let i = openParenIdx + 1;
    const n = s.length;
    while (i < n && (s[i] === " " || s[i] === "\t")) i++;
    if (i >= n) return null;
    let url = "";
    if (s[i] === "<") {
      const gt = s.indexOf(">", i + 1);
      if (gt === -1) return null;
      url = s.slice(i + 1, gt);
      i = gt + 1;
    } else {
      let depth = 0;
      const start = i;
      while (i < n) {
        const c = s[i];
        if (c === "\\" && i + 1 < n) { i += 2; continue; }
        if (c === "(") depth++;
        else if (c === ")") {
          if (depth === 0) break;
          depth--;
        } else if (c === " " || c === "\t" || c === "\n") break;
        i++;
      }
      url = s.slice(start, i);
    }
    while (i < n && (s[i] === " " || s[i] === "\t")) i++;
    // 跳过可选 title ("..." 或 '...')
    if (i < n && (s[i] === '"' || s[i] === "'")) {
      const q = s[i++];
      while (i < n && s[i] !== q) {
        if (s[i] === "\\") i++;
        i++;
      }
      if (i < n && s[i] === q) i++;
      while (i < n && (s[i] === " " || s[i] === "\t")) i++;
    }
    if (i >= n || s[i] !== ")") return null;
    return { url: url.trim(), end: i + 1 };
  }

  function findDelimEnd(s, from, delim) {
    const dlen = delim.length;
    let i = from;
    while (i <= s.length - dlen) {
      if (s[i] === "\\" && i + 1 < s.length) { i += 2; continue; }
      if (s[i] === "`") {
        const close = s.indexOf("`", i + 1);
        i = close !== -1 ? close + 1 : i + 1;
        continue;
      }
      if (s.startsWith(delim, i) && i > from) {
        // 处理 **bold *italic***: 末尾连续三个相同星号/下划线时,把第一个留给内层斜体闭合
        if (dlen === 2 && (delim === "**" || delim === "__") && s[i + 2] === delim[0]) {
          if (s.slice(from, i + 1).trim().length > 0) return i + 1;
        }
        const inner = s.slice(from, i);
        if (inner.trim().length > 0) return i;
      }
      i++;
    }
    return -1;
  }

  function findSingleDelimEnd(s, from, ch) {
    if (from >= s.length || s[from] === " " || s[from] === "\t") return -1;
    let i = from;
    while (i < s.length) {
      if (s[i] === "\\" && i + 1 < s.length) { i += 2; continue; }
      if (s[i] === "`") {
        const close = s.indexOf("`", i + 1);
        i = close !== -1 ? close + 1 : i + 1;
        continue;
      }
      if (s[i] === ch) {
        // 跳过双星号/双下划线 (内部嵌套粗体)
        if (s[i + 1] === ch) { i += 2; continue; }
        if (i > from && s[i - 1] !== " " && s[i - 1] !== "\t") return i;
      }
      i++;
    }
    return -1;
  }

  // ---------- GFM 表格解析 ----------
  function splitTableRow(line) {
    let s = line.trim();
    if (s.startsWith("|")) s = s.slice(1);
    if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
    const cells = [];
    let cur = "";
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "\\" && s[i + 1] === "|") {
        cur += "|";
        i++;
      } else if (s[i] === "|") {
        cells.push(cur.trim());
        cur = "";
      } else {
        cur += s[i];
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseTableAlignment(line) {
    if (!line || !line.includes("-")) return null;
    const cells = splitTableRow(line);
    if (!cells.length) return null;
    const aligns = [];
    for (const c of cells) {
      const m = /^(:?)-{2,}(:?)$/.exec(c.trim());
      if (!m) return null;
      if (m[1] && m[2]) aligns.push("center");
      else if (m[2]) aligns.push("right");
      else aligns.push("left");
    }
    return aligns;
  }

  function stripInlineMarkdown(s) {
    return parseInline(s, null).text;
  }

  function tableToMarkdown(table) {
    const hdr = table.headers || [];
    const aligns = table.alignments || hdr.map(() => "left");
    const sep = aligns.map((a) => (a === "center" ? ":---:" : a === "right" ? "---:" : ":---"));
    const lines = [
      "| " + hdr.join(" | ") + " |",
      "| " + sep.join(" | ") + " |",
    ];
    for (const row of table.rows || []) {
      const padded = hdr.map((_, i) => (row[i] !== undefined ? row[i] : ""));
      lines.push("| " + padded.join(" | ") + " |");
    }
    return lines.join("\n");
  }

  // ---------- 单行媒体检测(图片 / 视频 / Obsidian 嵌入 / HTML img) ----------
  function matchStandaloneMedia(line, refs) {
    const s = line.trim();
    if (!s) return null;

    // 1. Obsidian ![[file.png]] 或 ![[file.png|600]]
    const wiki = /^!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$/.exec(s);
    if (wiki) {
      const source = wiki[1].trim();
      const alt = (wiki[2] && !/^\d+(?:x\d+)?$/.test(wiki[2].trim())) ? wiki[2].trim() : "";
      return { type: isVideoSource(source) ? "video" : "image", source, alt };
    }

    // 2. Markdown 图片 ![alt](src "title") 或嵌套链接 [![alt](src)](href)
    let target = s;
    const linkedImg = /^\[(!\[[^\]]*\]\([^)]+\))\]\([^)]+\)$/.exec(s);
    if (linkedImg) target = linkedImg[1];
    const mdImg = /^!\[([^\]]*)\]\([ \t]*(<[^>\n]+>|[^)\s]+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?[ \t]*\)$/.exec(target);
    if (mdImg) {
      let source = mdImg[2].trim();
      if (source.startsWith("<") && source.endsWith(">")) source = source.slice(1, -1).trim();
      return { type: isVideoSource(source) ? "video" : "image", source, alt: mdImg[1].trim() };
    }

    // 3. 引用图片 ![alt][ref]
    const refImg = /^!\[([^\]]*)\]\[([^\]]*)\]$/.exec(s);
    if (refImg && refs && refs.size) {
      const key = (refImg[2] || refImg[1]).trim().replace(/\s+/g, " ").toLowerCase();
      const source = refs.get(key);
      if (source) return { type: isVideoSource(source) ? "video" : "image", source, alt: refImg[1].trim() };
    }

    // 4. HTML <img src="..." alt="...">
    const htmlImg = /^<img\b([^>]+)\/?>$/i.exec(s);
    if (htmlImg) {
      const attrs = htmlImg[1];
      const srcM = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const altM = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const source = srcM ? (srcM[1] || srcM[2] || srcM[3] || "").trim() : "";
      const alt = altM ? (altM[1] || altM[2] || altM[3] || "").trim() : "";
      if (source) return { type: isVideoSource(source) ? "video" : "image", source, alt };
    }

    return null;
  }

  // ---------- 块级主解析器 ----------
  function parseMarkdown(raw, opts) {
    const cfg = Object.assign({ extractTitle: true, extractCover: true }, opts || {});
    const normalized = String(raw || "").replace(/\r\n?/g, "\n");
    const { meta, body: afterFm } = extractFrontmatter(normalized);
    const { body, refs } = collectReferences(afterFm);

    let title = meta.title || meta["标题"] || null;
    let cover = unwrapCoverValue(meta.cover || meta["封面"] || meta.banner || meta.image || null);
    const titleFromFrontmatter = !!title;
    const coverFromFrontmatter = !!cover;

    const lines = body.split("\n");
    const segments = [];
    let i = 0;

    function pushTextSegment(kind, rawText) {
      const parsed = parseInline(rawText, refs);
      segments.push({
        type: "text",
        kind,
        text: parsed.text,
        inlineStyleRanges: parsed.inlineStyleRanges,
        links: parsed.links,
      });
    }

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      // 空行
      if (!trimmed) { i++; continue; }

      // 1. 围栏代码块 ```lang 或 ~~~lang
      const fenceM = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceM) {
        const fenceChar = fenceM[1][0];
        const fenceLen = fenceM[1].length;
        const lang = fenceM[2].trim().split(/\s+/)[0] || "";
        const codeLines = [];
        i++;
        while (i < lines.length) {
          const closeM = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`).exec(lines[i]);
          if (closeM) { i++; break; }
          codeLines.push(lines[i]);
          i++;
        }
        segments.push({ type: "code", language: lang, code: codeLines.join("\n") });
        continue;
      }

      // 2. 分割线 --- / *** / ___
      if (/^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) {
        segments.push({ type: "divider" });
        i++;
        continue;
      }

      // 3. ATX 标题 # ~ ######
      const hM = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(line);
      if (hM) {
        const level = hM[1].length;
        const kindMap = ["header-one", "header-two", "header-three", "header-four", "header-five", "header-six"];
        pushTextSegment(kindMap[level - 1] || "header-two", hM[2].trim());
        i++;
        continue;
      }

      // 4. 独立媒体行 (图片/视频/Obsidian 嵌入/HTML img)
      const media = matchStandaloneMedia(line, refs);
      if (media) {
        segments.push(media);
        i++;
        continue;
      }

      // 5. 独立推文链接 → 原生 TWEET 嵌入
      const tweetId = extractTweetId(trimmed);
      if (tweetId) {
        segments.push({ type: "tweet", tweetId, url: `https://x.com/i/web/status/${tweetId}` });
        i++;
        continue;
      }

      // 6. GFM 表格
      if (line.includes("|") && i + 1 < lines.length) {
        const aligns = parseTableAlignment(lines[i + 1]);
        if (aligns) {
          const headers = splitTableRow(line).map(stripInlineMarkdown);
          const colCount = Math.max(headers.length, aligns.length);
          while (headers.length < colCount) headers.push("");
          while (aligns.length < colCount) aligns.push("left");
          const rows = [];
          i += 2;
          while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
            const cells = splitTableRow(lines[i]).map(stripInlineMarkdown);
            while (cells.length < colCount) cells.push("");
            rows.push(cells.slice(0, colCount));
            i++;
          }
          segments.push({ type: "table", headers: headers.slice(0, colCount), alignments: aligns.slice(0, colCount), rows });
          continue;
        }
      }

      // 7. 引用块 / Obsidian Callout (> [!NOTE] 标题)
      if (/^ {0,3}>/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^ {0,3}> ?/, ""));
          i++;
        }
        const first = quoteLines[0] || "";
        const calloutM = /^\[!([A-Za-z0-9_-]+)\][+-]?(?:[ \t]+(.*))?$/.exec(first.trim());
        if (calloutM) {
          const kind = calloutM[1].toLowerCase();
          const icon = CALLOUT_ICONS[kind] || "📌";
          const label = (calloutM[2] && calloutM[2].trim()) || calloutM[1].toUpperCase();
          const rest = quoteLines.slice(1).map((l) => l.trim()).filter(Boolean);
          const combined = rest.length ? `${icon} **${label}** — ${rest.join(" ")}` : `${icon} **${label}**`;
          pushTextSegment("blockquote", combined);
        } else {
          // 连续引用中空行拆分为多段 blockquote
          let buf = [];
          const flushQ = () => {
            if (!buf.length) return;
            pushTextSegment("blockquote", buf.join(" "));
            buf = [];
          };
          for (const ql of quoteLines) {
            if (!ql.trim()) flushQ();
            else buf.push(ql.trim());
          }
          flushQ();
        }
        continue;
      }

      // 8. 无序列表 (含任务列表 - [x] / - [ ])
      const ulM = /^[ \t]*[-*+][ \t]+(.*)$/.exec(line);
      if (ulM) {
        let itemText = ulM[1].trim();
        const taskM = /^\[([ xX])\][ \t]+(.*)$/.exec(itemText);
        if (taskM) itemText = (taskM[1].toLowerCase() === "x" ? "☑ " : "☐ ") + taskM[2];
        pushTextSegment("unordered-list-item", itemText);
        i++;
        continue;
      }

      // 9. 有序列表
      const olM = /^[ \t]*\d+[.)][ \t]+(.*)$/.exec(line);
      if (olM) {
        pushTextSegment("ordered-list-item", olM[1].trim());
        i++;
        continue;
      }

      // 10. 普通段落 (收集连续普通行直到空行或新块结构)
      const paraLines = [trimmed];
      i++;
      while (i < lines.length) {
        const next = lines[i];
        const nt = next.trim();
        if (!nt) break;
        if (/^ {0,3}(?:```|~~~|#{1,6}[ \t]|>)/.test(next)) break;
        if (/^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(next)) break;
        if (/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/.test(next)) break;
        if (matchStandaloneMedia(next, refs) || extractTweetId(nt)) break;
        if (next.includes("|") && i + 1 < lines.length && parseTableAlignment(lines[i + 1])) break;
        paraLines.push(nt);
        i++;
      }
      pushTextSegment("unstyled", paraLines.join(" "));
    }

    // 自动提取标题:无 frontmatter 标题且首块为唯一 H1
    let titleTaken = false;
    if (cfg.extractTitle && !title && segments.length > 0) {
      const h1s = segments.filter((seg) => seg.type === "text" && seg.kind === "header-one" && seg.text);
      if (segments[0].type === "text" && segments[0].kind === "header-one" && segments[0].text && h1s.length === 1) {
        title = segments[0].text;
        segments.shift();
        titleTaken = true;
      }
    }

    // 标题层级归一化:X Articles 原生仅支持 header-one 与 header-two
    normalizeHeadingLevels(segments, titleTaken);

    // 自动提取封面:无 frontmatter 封面时取首张图片
    if (cfg.extractCover && !cover) {
      const firstImg = segments.find((seg) => seg.type === "image" && seg.source);
      if (firstImg) cover = firstImg.source;
    }

    return {
      title,
      cover,
      segments,
      titleFromFrontmatter,
      coverFromFrontmatter,
      stats: summarizeSegments(segments),
    };
  }

  function normalizeHeadingLevels(segments, titleTaken) {
    const rankOf = {
      "header-one": 1, "header-two": 2, "header-three": 3,
      "header-four": 4, "header-five": 5, "header-six": 6,
    };
    const used = new Set();
    for (const seg of segments) {
      if (seg.type === "text" && rankOf[seg.kind]) used.add(rankOf[seg.kind]);
    }
    if (!used.size) return;
    const minRank = Math.min(...used);
    for (const seg of segments) {
      if (seg.type !== "text") continue;
      const r = rankOf[seg.kind];
      if (!r) continue;
      if (titleTaken) {
        seg.kind = r <= 2 ? "header-one" : "header-two";
      } else {
        seg.kind = r === minRank ? "header-one" : "header-two";
      }
    }
  }

  function summarizeSegments(segments) {
    let words = 0, headings = 0, images = 0, videos = 0, tables = 0, codeBlocks = 0, tweets = 0, dividers = 0;
    for (const seg of segments) {
      if (seg.type === "text") {
        if (seg.kind && seg.kind.startsWith("header-")) headings++;
        const t = seg.text || "";
        // 中文字数 + 英文词数估算
        const cjk = (t.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
        const latin = (t.replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ").match(/[A-Za-z0-9_'-]+/g) || []).length;
        words += cjk + latin;
      } else if (seg.type === "image") images++;
      else if (seg.type === "video") videos++;
      else if (seg.type === "table") tables++;
      else if (seg.type === "code") codeBlocks++;
      else if (seg.type === "tweet") tweets++;
      else if (seg.type === "divider") dividers++;
    }
    return { blocks: segments.length, words, headings, images, videos, tables, codeBlocks, tweets, dividers };
  }

  // ---------- 平台 25 图上限裁剪 ----------
  function enforceMediaLimit(segments, tableMode, limit = MAX_BODY_MEDIA) {
    let mediaCount = 0;
    let dropped = 0;
    const out = segments.map((seg) => {
      const countsAsMedia = seg.type === "image" || seg.type === "video" || (seg.type === "table" && tableMode === "image");
      if (!countsAsMedia) return seg;
      mediaCount++;
      if (mediaCount <= limit) return seg;
      dropped++;
      const fallback = seg.type === "table"
        ? tableToMarkdown(seg)
        : seg.type === "video"
          ? `[video](${seg.source})`
          : `![${seg.alt || ""}](${seg.source})`;
      return { type: "text", kind: "unstyled", text: fallback, inlineStyleRanges: [], links: [] };
    });
    return { segments: out, dropped };
  }

  // ---------- UTF-16 索引 → Unicode Codepoint 索引 (修复 Emoji 偏移) ----------
  function utf16ToCodepointMap(str) {
    const map = new Int32Array(str.length + 1);
    let cp = 0;
    let i = 0;
    while (i < str.length) {
      map[i] = cp;
      const step = str.codePointAt(i) > 0xffff ? 2 : 1;
      if (step === 2) map[i + 1] = cp;
      i += step;
      cp += 1;
    }
    map[str.length] = cp;
    return map;
  }

  function toCodepointRange(cpMap, offset, length, maxLen) {
    const start = Math.max(0, Math.min(offset, maxLen));
    const end = Math.max(start, Math.min(offset + length, maxLen));
    return { offset: cpMap[start], length: cpMap[end] - cpMap[start] };
  }

  // ---------- 编译输出 1: X GraphQL ArticleEntityUpdateContent 的 content_state ----------
  const GQL_BLOCK_TYPES = Object.freeze({
    unstyled: "unstyled",
    "header-one": "header-one",
    "header-two": "header-two",
    blockquote: "blockquote",
    "unordered-list-item": "unordered-list-item",
    "ordered-list-item": "ordered-list-item",
  });
  const GQL_INLINE_STYLES = Object.freeze({
    Bold: "Bold",
    Italic: "Italic",
    Strikethrough: "Strikethrough",
    Underline: "Underline",
    Code: "Bold", // X Articles 行内代码映射到 Bold,与平台 schema 对齐
  });

  function randomBlockKey() {
    return Math.random().toString(36).slice(2, 7).padEnd(5, "0");
  }

  function buildContentState(segments, opts) {
    const cfg = opts || {};
    const mediaMap = cfg.mediaMap || new Map(); // seg -> { ok, mediaId, mediaCategory }
    const tableMode = cfg.tableMode === "markdown" ? "markdown" : "image";
    const coverSource = cfg.coverSource || "";
    const skipFirstCoverInBody = cfg.skipCoverInBody !== false;

    const blocks = [];
    const entityMap = [];
    const skipped = { images: 0, tables: 0 };
    let coverSkipped = false;
    let localMediaSeq = 0;

    function addEntity(type, mutability, data) {
      const key = entityMap.length;
      entityMap.push({ key, value: { type, mutability, data } });
      return key;
    }

    function addTextBlock(text, type, entityRanges = [], inlineRanges = []) {
      blocks.push({
        key: randomBlockKey(),
        text,
        type: GQL_BLOCK_TYPES[type] || "unstyled",
        data: {},
        entity_ranges: entityRanges,
        inline_style_ranges: inlineRanges,
      });
    }

    function addAtomicBlock(entityKey) {
      blocks.push({
        key: randomBlockKey(),
        text: " ",
        type: "atomic",
        data: {},
        entity_ranges: [{ key: entityKey, offset: 0, length: 1 }],
        inline_style_ranges: [],
      });
    }

    function addMediaBlock(mediaId, mediaCategory = "DraftTweetImage") {
      const key = addEntity("MEDIA", "Immutable", {
        media_items: [{
          local_media_id: localMediaSeq++,
          media_id: String(mediaId),
          media_category: mediaCategory,
        }],
      });
      addAtomicBlock(key);
    }

    for (const seg of segments) {
      if (seg.type === "text") {
        const text = seg.text || "";
        const cpMap = utf16ToCodepointMap(text);
        const inlineRanges = [];
        for (const r of seg.inlineStyleRanges || []) {
          const style = GQL_INLINE_STYLES[r.style];
          if (!style) continue;
          const mapped = toCodepointRange(cpMap, r.offset, r.length, text.length);
          if (mapped.length > 0) inlineRanges.push({ offset: mapped.offset, length: mapped.length, style });
        }
        const entityRanges = [];
        for (const l of seg.links || []) {
          const url = sanitizeUrl(l.url);
          if (!url) continue;
          const mapped = toCodepointRange(cpMap, l.offset, l.length, text.length);
          if (mapped.length > 0) {
            entityRanges.push({ key: addEntity("LINK", "Mutable", { url }), offset: mapped.offset, length: mapped.length });
          }
        }
        addTextBlock(text, seg.kind, entityRanges, inlineRanges);
        continue;
      }

      if (seg.type === "divider") {
        addAtomicBlock(addEntity("DIVIDER", "Immutable", {}));
        continue;
      }

      if (seg.type === "code") {
        const md = "```" + (seg.language || "") + "\n" + (seg.code || "") + "\n```";
        addAtomicBlock(addEntity("MARKDOWN", "Immutable", { markdown: md }));
        continue;
      }

      if (seg.type === "tweet") {
        addAtomicBlock(addEntity("TWEET", "Immutable", { tweet_id: String(seg.tweetId) }));
        continue;
      }

      if (seg.type === "image" || seg.type === "video") {
        const res = mediaMap.get(seg);
        if (res && res.ok && skipFirstCoverInBody && coverSource && !coverSkipped && seg.source === coverSource) {
          coverSkipped = true;
          continue;
        }
        if (res && res.ok && res.mediaId) {
          addMediaBlock(res.mediaId, res.mediaCategory || "DraftTweetImage");
        } else {
          skipped.images++;
          const label = seg.type === "video" ? `[video](${seg.source})` : `![${seg.alt || ""}](${seg.source})`;
          addTextBlock(label, "unstyled");
        }
        continue;
      }

      if (seg.type === "table") {
        if (tableMode === "markdown") {
          addAtomicBlock(addEntity("MARKDOWN", "Immutable", { markdown: tableToMarkdown(seg) }));
          continue;
        }
        const res = mediaMap.get(seg);
        if (res && res.ok && res.mediaId) {
          addMediaBlock(res.mediaId, res.mediaCategory || "DraftTweetImage");
        } else {
          skipped.tables++;
          addAtomicBlock(addEntity("MARKDOWN", "Immutable", { markdown: tableToMarkdown(seg) }));
        }
      }
    }

    if (!blocks.length) addTextBlock("", "unstyled");
    return { content_state: { blocks, entity_map: entityMap }, skipped };
  }

  // ---------- 编译输出 2: HTML 粘贴载荷 + Draft.js 原子块替换计划 ----------
  const HTML_TAGS = Object.freeze({
    unstyled: "p",
    "header-one": "h1",
    "header-two": "h2",
    "header-three": "h3",
    blockquote: "blockquote",
  });

  function renderInlineHtml(seg) {
    const text = seg.text || "";
    if (!text) return "";
    const opens = Array.from({ length: text.length + 1 }, () => []);
    const closes = Array.from({ length: text.length + 1 }, () => []);
    const tagOf = { Bold: "strong", Italic: "em", Strikethrough: "s", Underline: "u", Code: "code" };

    for (const r of seg.inlineStyleRanges || []) {
      const tag = tagOf[r.style];
      if (!tag) continue;
      const start = Math.max(0, Math.min(r.offset, text.length));
      const end = Math.max(start, Math.min(r.offset + r.length, text.length));
      if (end > start) {
        opens[start].push(tag);
        closes[end].push(tag);
      }
    }
    for (const l of seg.links || []) {
      const url = sanitizeUrl(l.url);
      if (!url) continue;
      const start = Math.max(0, Math.min(l.offset, text.length));
      const end = Math.max(start, Math.min(l.offset + l.length, text.length));
      if (end > start) {
        opens[start].push({ tag: "a", href: url });
        closes[end].push("a");
      }
    }

    let out = "";
    for (let i = 0; i <= text.length; i++) {
      for (let j = closes[i].length - 1; j >= 0; j--) out += `</${closes[i][j]}>`;
      for (const item of opens[i]) {
        out += typeof item === "string" ? `<${item}>` : `<${item.tag} href="${escapeAttr(item.href)}">`;
      }
      if (i < text.length) out += escapeHtml(text[i]);
    }
    return out;
  }

  function buildPlainText(segments) {
    const parts = [];
    for (const seg of segments) {
      if (seg.type === "text") parts.push(seg.text || "");
      else if (seg.type === "code") parts.push("```" + (seg.language || "") + "\n" + (seg.code || "") + "\n```");
      else if (seg.type === "divider") parts.push("---");
      else if (seg.type === "tweet") parts.push(seg.url || `https://x.com/i/web/status/${seg.tweetId}`);
      else if (seg.type === "image") parts.push(`![${seg.alt || ""}](${seg.source})`);
      else if (seg.type === "video") parts.push(`[video](${seg.source})`);
      else if (seg.type === "table") parts.push(tableToMarkdown(seg));
    }
    return parts.join("\n\n");
  }

  function buildPastePlan(segments, opts) {
    const cfg = opts || {};
    const mediaMap = cfg.mediaMap || new Map();
    const tableMode = cfg.tableMode === "markdown" ? "markdown" : "image";
    const coverSource = cfg.coverSource || "";
    const skipFirstCoverInBody = cfg.skipCoverInBody !== false;
    const sessionId = cfg.sessionId || Math.random().toString(36).slice(2, 8);
    const markerPrefix = `__SXA_MD_${sessionId}_`;

    const htmlParts = [];
    const plan = [];
    let markerSeq = 0;
    let localMediaSeq = 0;
    let coverSkipped = false;
    let listTag = null;
    let listItems = [];

    const nextMarker = (tag) => `${markerPrefix}${tag}_${markerSeq++}__`;
    const flushList = () => {
      if (!listTag || !listItems.length) return;
      htmlParts.push(`<${listTag}>${listItems.map((it) => `<li>${it}</li>`).join("")}</${listTag}>`);
      listTag = null;
      listItems = [];
    };

    for (const seg of segments) {
      if (seg.type === "text") {
        const inner = renderInlineHtml(seg) || "<br>";
        if (seg.kind === "unordered-list-item") {
          if (listTag && listTag !== "ul") flushList();
          listTag = "ul";
          listItems.push(inner);
          continue;
        }
        if (seg.kind === "ordered-list-item") {
          if (listTag && listTag !== "ol") flushList();
          listTag = "ol";
          listItems.push(inner);
          continue;
        }
        flushList();
        const tag = HTML_TAGS[seg.kind] || "p";
        htmlParts.push(`<${tag}>${inner}</${tag}>`);
        continue;
      }

      flushList();

      if (seg.type === "divider") {
        const marker = nextMarker("DIV");
        htmlParts.push(`<p>${marker}</p>`);
        plan.push({ marker, op: { entityType: "DIVIDER", data: {}, mutability: "IMMUTABLE", fallbackText: "---" } });
        continue;
      }

      if (seg.type === "code") {
        const marker = nextMarker("CODE");
        const md = "```" + (seg.language || "") + "\n" + (seg.code || "") + "\n```";
        htmlParts.push(`<p>${marker}</p>`);
        plan.push({ marker, op: { entityType: "MARKDOWN", data: { markdown: md }, mutability: "MUTABLE", fallbackText: md } });
        continue;
      }

      if (seg.type === "tweet") {
        const marker = nextMarker("TWEET");
        const url = seg.url || `https://x.com/i/web/status/${seg.tweetId}`;
        htmlParts.push(`<p>${marker}</p>`);
        plan.push({
          marker,
          op: {
            entityType: "TWEET",
            data: { tweet_id: String(seg.tweetId), tweetId: String(seg.tweetId), url },
            mutability: "IMMUTABLE",
            fallbackText: url,
          },
        });
        continue;
      }

      if (seg.type === "image" || seg.type === "video") {
        const res = mediaMap.get(seg);
        if (res && res.ok && skipFirstCoverInBody && coverSource && !coverSkipped && seg.source === coverSource) {
          coverSkipped = true;
          continue;
        }
        if (res && res.ok && res.mediaId) {
          const marker = nextMarker("IMG");
          htmlParts.push(`<p>${marker}</p>`);
          plan.push({
            marker,
            op: {
              entityType: "MEDIA",
              data: {
                mediaItems: [{
                  localMediaId: localMediaSeq++,
                  mediaId: String(res.mediaId),
                  mediaCategory: res.mediaCategory || "DraftTweetImage",
                }],
              },
              mutability: "IMMUTABLE",
              fallbackText: seg.type === "video" ? `[video](${seg.source})` : `![${seg.alt || ""}](${seg.source})`,
            },
          });
        } else {
          const label = seg.type === "video" ? `[video](${seg.source})` : `![${seg.alt || ""}](${seg.source})`;
          const err = res && res.error ? ` (${res.error})` : "";
          htmlParts.push(`<p>${escapeHtml(label + err)}</p>`);
        }
        continue;
      }

      if (seg.type === "table") {
        const md = tableToMarkdown(seg);
        if (tableMode === "markdown") {
          const marker = nextMarker("TABLE");
          htmlParts.push(`<p>${marker}</p>`);
          plan.push({ marker, op: { entityType: "MARKDOWN", data: { markdown: md }, mutability: "MUTABLE", fallbackText: md } });
          continue;
        }
        const res = mediaMap.get(seg);
        if (res && res.ok && res.mediaId) {
          const marker = nextMarker("TBLIMG");
          htmlParts.push(`<p>${marker}</p>`);
          plan.push({
            marker,
            op: {
              entityType: "MEDIA",
              data: {
                mediaItems: [{
                  localMediaId: localMediaSeq++,
                  mediaId: String(res.mediaId),
                  mediaCategory: res.mediaCategory || "DraftTweetImage",
                }],
              },
              mutability: "IMMUTABLE",
              fallbackText: md,
            },
          });
        } else {
          const marker = nextMarker("TABLE");
          htmlParts.push(`<p>${marker}</p>`);
          plan.push({ marker, op: { entityType: "MARKDOWN", data: { markdown: md }, mutability: "MUTABLE", fallbackText: md } });
        }
      }
    }

    flushList();
    return {
      html: htmlParts.join(""),
      plain: buildPlainText(segments),
      plan,
      markerPrefix,
    };
  }

  // ---------- 本地路径规范化与文件匹配 (用于拖拽/文件夹导入) ----------
  function normalizeRelPath(p) {
    let s = String(p || "").trim();
    const qIdx = s.search(/[?#]/);
    if (qIdx >= 0) s = s.slice(0, qIdx);
    try { s = decodeURIComponent(s); } catch (_) {}
    s = s.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
    return s;
  }

  function collectLocalMediaSources(parsed, opts) {
    const cfg = Object.assign({ extractCover: true }, opts || {});
    const seen = new Set();
    const out = [];
    const add = (src) => {
      const s = String(src || "").trim();
      if (!s || !isLocalSource(s) || seen.has(s)) return;
      seen.add(s);
      out.push(s);
    };
    if (parsed && cfg.extractCover && parsed.cover) add(parsed.cover);
    for (const seg of (parsed && parsed.segments) || []) {
      if ((seg.type === "image" || seg.type === "video") && seg.source) add(seg.source);
    }
    return out;
  }

  function matchLocalPathScore(source, candidateRelPath) {
    const raw = normalizeRelPath(source).toLowerCase();
    const cand = normalizeRelPath(candidateRelPath).toLowerCase();
    if (!raw || !cand) return 0;
    const srcParts = raw.split("/").filter((p) => p && p !== "." && p !== "..");
    const candParts = cand.split("/").filter((p) => p && p !== "." && p !== "..");
    if (!srcParts.length || !candParts.length) return 0;
    const cleanSrc = srcParts.join("/");
    const cleanCand = candParts.join("/");
    if (cleanCand === cleanSrc) return 4;
    if (srcParts.length > 1 && cleanCand.endsWith("/" + cleanSrc)) return 3;
    const srcBase = srcParts[srcParts.length - 1];
    const candBase = candParts[candParts.length - 1];
    if (cleanCand === srcBase) return 2;
    if (candBase === srcBase) return 1;
    return 0;
  }

  function matchLocalFile(source, fileIndex) {
    if (!fileIndex || !fileIndex.size || !source) return null;
    const raw = normalizeRelPath(source);
    if (!raw) return null;
    const lower = raw.toLowerCase();
    if (fileIndex.has(lower)) return fileIndex.get(lower);
    // 去掉 ../ 前缀或仅匹配文件名(Obsidian 简写 ![[pic.png]])
    const parts = lower.split("/").filter((p) => p && p !== "." && p !== "..");
    if (!parts.length) return null;
    const clean = parts.join("/");
    if (fileIndex.has(clean)) return fileIndex.get(clean);
    // 后缀路径匹配 (e.g. assets/pic.png 匹配 vault/assets/pic.png)
    const suffix = "/" + clean;
    for (const [k, file] of fileIndex.entries()) {
      if (k.endsWith(suffix)) return file;
    }
    const base = parts[parts.length - 1];
    if (fileIndex.has(base)) return fileIndex.get(base);
    for (const [k, file] of fileIndex.entries()) {
      if (k.endsWith("/" + base)) return file;
    }
    return null;
  }

  const api = {
    MAX_BODY_MEDIA,
    decodeEntities,
    escapeHtml,
    escapeAttr,
    sanitizeUrl,
    isLocalSource,
    isVideoSource,
    extractTweetId,
    looksLikeMarkdown,
    parseInline,
    parseMarkdown,
    tableToMarkdown,
    enforceMediaLimit,
    utf16ToCodepointMap,
    toCodepointRange,
    buildContentState,
    buildPastePlan,
    buildPlainText,
    normalizeRelPath,
    collectLocalMediaSources,
    matchLocalPathScore,
    matchLocalFile,
    summarizeSegments,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SnowXMarkdown = api;
})(typeof window !== "undefined" ? window : globalThis);
