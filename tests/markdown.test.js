const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const M = require("../lib/markdown.js");
const P = require("../lib/parse.js");

test("looksLikeMarkdown 准确区分 Markdown 与普通纯文本", () => {
  assert.equal(M.looksLikeMarkdown("今天天气真不错，去喝杯咖啡"), false);
  assert.equal(M.looksLikeMarkdown("Just a regular sentence without markup."), false);
  assert.equal(M.looksLikeMarkdown("# 标题\n\n正文内容"), true);
  assert.equal(M.looksLikeMarkdown("```js\nconsole.log(1)\n```"), true);
  assert.equal(M.looksLikeMarkdown("![cover](https://example.com/a.png)"), true);
  assert.equal(M.looksLikeMarkdown("![[obsidian-pic.png]]"), true);
  assert.equal(M.looksLikeMarkdown("| A | B |\n| --- | --- |\n| 1 | 2 |"), true);
  assert.equal(M.looksLikeMarkdown("查看 [官网](https://x.com) 了解更多"), true);
});

test("parseMarkdown 解析 frontmatter、标题归一化、Obsidian Callout、任务列表、表格、代码块与推文嵌入", () => {
  const md = [
    "---",
    'title: "深度解析 X 算法"',
    "cover: ![[hero.png]]",
    "---",
    "",
    "## 第一章",
    "",
    "这是 **粗体 *嵌套斜体***、`inline_code` 与 ~~删除线~~，以及 snake_case_name 不应斜体。",
    "",
    "> [!TIP] 实用建议",
    "> 善用流水线并发可大幅提速。",
    "",
    "- [x] 已完成任务",
    "- [ ] 待办任务",
    "1. 有序条目一",
    "",
    "```ts",
    "const x: number = 42;",
    "// **代码块内不解析 Markdown**",
    "```",
    "",
    "| 指标 | 数值 | 对齐 |",
    "| :--- | :---: | ---: |",
    "| 并发 | **6** | 100% |",
    "",
    "---",
    "",
    "https://x.com/xueyu1125/status/1900000000000000000",
    "",
    "![[diagram.png|600]]",
    "![演示视频](https://cdn.example.com/demo.mp4)",
  ].join("\n");

  const res = M.parseMarkdown(md);
  assert.equal(res.title, "深度解析 X 算法");
  assert.equal(res.cover, "hero.png");
  assert.equal(res.titleFromFrontmatter, true);
  assert.equal(res.coverFromFrontmatter, true);

  const types = res.segments.map((s) => (s.type === "text" ? s.kind : s.type));
  assert.deepEqual(types, [
    "header-one",           // ## 归一化为 header-one
    "unstyled",
    "blockquote",           // Obsidian Callout
    "unordered-list-item",  // ☑
    "unordered-list-item",  // ☐
    "ordered-list-item",
    "code",
    "table",
    "divider",
    "tweet",
    "image",
    "video",
  ]);

  // snake_case_name 不触发斜体
  const para = res.segments[1];
  assert.ok(para.text.includes("snake_case_name"));
  assert.ok(para.inlineStyleRanges.some((r) => r.style === "Bold"));
  assert.ok(para.inlineStyleRanges.some((r) => r.style === "Italic"));
  assert.ok(para.inlineStyleRanges.some((r) => r.style === "Code"));
  assert.ok(para.inlineStyleRanges.some((r) => r.style === "Strikethrough"));
  assert.equal(
    para.inlineStyleRanges.some((r) => para.text.slice(r.offset, r.offset + r.length) === "case"),
    false,
  );

  // Callout 保留图标与加粗标题
  assert.ok(res.segments[2].text.startsWith("💡 实用建议"));
  assert.equal(res.segments[3].text, "☑ 已完成任务");
  assert.equal(res.segments[4].text, "☐ 待办任务");

  // 代码块内容原样保留
  assert.equal(res.segments[6].language, "ts");
  assert.ok(res.segments[6].code.includes("**代码块内不解析 Markdown**"));

  // 表格解析与对齐
  assert.deepEqual(res.segments[7].headers, ["指标", "数值", "对齐"]);
  assert.deepEqual(res.segments[7].alignments, ["left", "center", "right"]);
  assert.deepEqual(res.segments[7].rows, [["并发", "6", "100%"]]);

  // 推文与媒体
  assert.equal(res.segments[9].tweetId, "1900000000000000000");
  assert.equal(res.segments[10].source, "diagram.png");
  assert.equal(res.segments[11].type, "video");
});

test("首行唯一 H1 自动提取标题并归一化后续标题层级", () => {
  const md = "# 文章主标题\n\n## 章节一\n\n### 小节 1.1\n\n![首图](https://img.example.com/1.png)";
  const res = M.parseMarkdown(md);
  assert.equal(res.title, "文章主标题");
  assert.equal(res.cover, "https://img.example.com/1.png");
  assert.equal(res.segments[0].kind, "header-one");
  assert.equal(res.segments[1].kind, "header-two");
});

test("Emoji 代理对 UTF-16 → Unicode Codepoint 偏移映射准确无错位", () => {
  // 🚀 (UTF-16 长度 2, codepoint 长度 1) + 空格 (1) + **起飞** (2 字符) + 空格 (1) + ✨ (BMP 1) + [X](https://x.com)
  const parsed = M.parseMarkdown("🚀 **起飞** ✨ [链接](https://x.com)");
  const { content_state } = M.buildContentState(parsed.segments);
  const block = content_state.blocks[0];
  assert.equal(block.text, "🚀 起飞 ✨ 链接");
  // codepoint 索引: 0=🚀, 1=' ', 2='起', 3='飞', 4=' ', 5='✨', 6=' ', 7='链', 8='接'
  assert.deepEqual(block.inline_style_ranges, [{ offset: 2, length: 2, style: "Bold" }]);
  assert.deepEqual(block.entity_ranges, [{ key: 0, offset: 7, length: 2 }]);
  assert.deepEqual(content_state.entity_map[0], {
    key: 0,
    value: { type: "LINK", mutability: "Mutable", data: { url: "https://x.com" } },
  });
});

test("enforceMediaLimit 强制平台 25 媒体上限并将超出项降级为可读文本", () => {
  const segs = Array.from({ length: 30 }, (_, i) => ({
    type: "image",
    source: `https://example.com/${i}.png`,
    alt: `img${i}`,
  }));
  const limited = M.enforceMediaLimit(segs, "image");
  assert.equal(limited.dropped, 5);
  assert.equal(limited.segments.filter((s) => s.type === "image").length, 25);
  assert.equal(limited.segments[25].type, "text");
  assert.equal(limited.segments[25].text, "![img25](https://example.com/25.png)");
});

test("buildContentState 与 buildPastePlan 正确编译原子实体并跳过自动提取的封面首图", () => {
  const parsed = M.parseMarkdown([
    "![cover](https://cdn.example.com/cover.png)",
    "![body](https://cdn.example.com/body.png)",
    "| A | B |\n| --- | --- |\n| 1 | 2 |",
    "```py\nprint(1)\n```",
    "---",
  ].join("\n\n"));

  const mediaMap = new Map();
  mediaMap.set(parsed.segments[0], { ok: true, mediaId: "111", mediaCategory: "DraftTweetImage" });
  mediaMap.set(parsed.segments[1], { ok: true, mediaId: "222", mediaCategory: "DraftTweetImage" });
  mediaMap.set(parsed.segments[2], { ok: true, mediaId: "333", mediaCategory: "DraftTweetImage" });

  const gql = M.buildContentState(parsed.segments, {
    mediaMap,
    tableMode: "image",
    coverSource: parsed.cover,
    skipCoverInBody: true,
  });
  // cover.png 跳过,剩余 body.png + table.png + code + divider = 4 个原子块
  assert.equal(gql.content_state.blocks.length, 4);
  assert.deepEqual(
    gql.content_state.entity_map.map((e) => e.value.type),
    ["MEDIA", "MEDIA", "MARKDOWN", "DIVIDER"],
  );
  assert.equal(gql.content_state.entity_map[0].value.data.media_items[0].media_id, "222");

  const paste = M.buildPastePlan(parsed.segments, {
    mediaMap,
    tableMode: "markdown",
    coverSource: parsed.cover,
    skipCoverInBody: true,
    sessionId: "test1",
  });
  assert.equal(paste.plan.length, 4);
  assert.deepEqual(
    paste.plan.map((p) => p.op.entityType),
    ["MEDIA", "MARKDOWN", "MARKDOWN", "DIVIDER"],
  );
  assert.ok(paste.html.includes("__SXA_MD_test1_"));
});

test("matchLocalFile 支持相对路径、URL 编码与 Obsidian 裸文件名匹配", () => {
  const f1 = { name: "my shot.png" };
  const f2 = { name: "arch.webp" };
  const idx = new Map([
    ["vault/assets/my shot.png", f1],
    ["my shot.png", f1],
    ["docs/img/arch.webp", f2],
    ["arch.webp", f2],
  ]);
  assert.equal(M.matchLocalFile("./assets/my%20shot.png", idx), f1);
  assert.equal(M.matchLocalFile("my shot.png", idx), f1);
  assert.equal(M.matchLocalFile("../img/arch.webp", idx), f2);
  assert.equal(M.matchLocalFile("missing.png", idx), null);
});

test("collectLocalMediaSources 与 matchLocalPathScore 仅提取本文本地素材并优先匹配精确路径", () => {
  const md = [
    "---",
    "cover: ./image/cover.png",
    "---",
    "",
    "# 标题",
    "",
    "![远程图](https://cdn.example.com/a.png)",
    "![本地图1](./image/fig1.png?v=2)",
    "![[diagram.webp]]",
    "![重复图](./image/fig1.png?v=2)",
  ].join("\n");
  const parsed = M.parseMarkdown(md);
  const localWithCover = M.collectLocalMediaSources(parsed, { extractCover: true });
  assert.deepEqual(localWithCover, ["./image/cover.png", "./image/fig1.png?v=2", "diagram.webp"]);

  const localNoCover = M.collectLocalMediaSources(parsed, { extractCover: false });
  assert.deepEqual(localNoCover, ["./image/fig1.png?v=2", "diagram.webp"]);

  // 路径精准度评分: 同名文件优先匹配含目录后缀的精确路径
  assert.ok(M.matchLocalPathScore("./image/fig1.png?v=2", "image/fig1.png") > M.matchLocalPathScore("./image/fig1.png?v=2", "other/fig1.png"));
  assert.ok(M.matchLocalPathScore("diagram.webp", "image/sub/diagram.webp") > 0);
  assert.equal(M.matchLocalPathScore("diagram.webp", "image/other.webp"), 0);
});

test("mergeSettings 正确校验 Markdown 导入相关设置", () => {
  const def = P.mergeSettings();
  assert.equal(def.mdImportEnabled, true);
  assert.equal(def.mdAutoPaste, true);
  assert.equal(def.mdTableMode, "image");
  assert.equal(def.mdExtractTitle, true);
  assert.equal(def.mdExtractCover, true);

  assert.equal(P.mergeSettings({ mdTableMode: "markdown", mdAutoPaste: false }).mdTableMode, "markdown");
  assert.equal(P.mergeSettings({ mdTableMode: "invalid" }).mdTableMode, "image");
});

test("article-main.js 在非文章页零干扰透传 fetch 且支持 nonce 握手", async () => {
  const posted = [];
  const origResp = { ok: true, status: 200 };
  const listeners = [];
  const win = {
    fetch: async () => origResp,
    postMessage: (data) => posted.push(data),
    addEventListener: (ev, fn) => { if (ev === "message") listeners.push(fn); },
    webpackChunk_twitter_responsive_web: [],
  };
  const src = fs.readFileSync(path.join(__dirname, "../article-main.js"), "utf8");
  vm.runInNewContext(src, {
    window: win,
    globalThis: win,
    location: new URL("https://x.com/home"),
    document: { cookie: "", querySelectorAll: () => [], getElementById: () => null },
    XMLHttpRequest: class { open() {} setRequestHeader() {} send() {} },
    Headers: globalThis.Headers,
    Request: globalThis.Request,
    DOMException: globalThis.DOMException,
    URL,
    setTimeout,
    clearTimeout,
  });

  // 初始化立即发出 ready + nonce
  assert.equal(posted.length, 1);
  assert.equal(posted[0].source, "sxa-md-main");
  assert.equal(posted[0].kind, "ready");
  assert.ok(posted[0].nonce);

  // 非文章页 fetch 原样透传
  const r = await win.fetch("/i/api/graphql/abc/HomeTimeline");
  assert.equal(r, origResp);

  // ping 握手再次响应 ready
  listeners[0]({ source: win, origin: "https://x.com", data: { source: "sxa-md-ctrl", kind: "ping" } });
  assert.equal(posted.length, 2);
  assert.equal(posted[1].kind, "ready");
});

test("性能基准: 500 块大文档解析 + 双编译耗时 < 80ms", () => {
  const chunks = ["# 超长性能测试文档\n"];
  for (let i = 0; i < 220; i++) {
    chunks.push(`## 第 ${i} 节\n\n🚀 第 **${i}** 段正文包含 *斜体*、[链接](https://x.com/${i}) 与 \`code_${i}\`。\n`);
    if (i % 9 === 0) chunks.push(`![图${i}](https://img.example.com/${i}.png)\n`);
    if (i % 20 === 0) chunks.push(`| 列A | 列B | 列C |\n| --- | :---: | ---: |\n| ${i} | 数据 | 99% |\n`);
    if (i % 15 === 0) chunks.push("```js\nfunction f(x) { return x * 2; }\n```\n");
  }
  const bigMd = chunks.join("\n");
  const t0 = performance.now();
  const parsed = M.parseMarkdown(bigMd);
  const limited = M.enforceMediaLimit(parsed.segments, "image");
  const gql = M.buildContentState(limited.segments);
  const paste = M.buildPastePlan(limited.segments);
  const elapsed = performance.now() - t0;

  assert.ok(parsed.segments.length >= 480, `blocks=${parsed.segments.length}`);
  assert.ok(gql.content_state.blocks.length >= 480);
  assert.ok(paste.html.length > 20000);
  assert.ok(elapsed < 80, `解析与编译耗时过长: ${elapsed.toFixed(1)}ms`);
});
