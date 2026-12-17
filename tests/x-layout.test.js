const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const P = require("../lib/parse.js");

function runScript(file, globals) {
  vm.runInNewContext(fs.readFileSync(require.resolve("../" + file), "utf8"), globals, { filename: file });
}

const created = Date.parse("2025-10-10T12:00:00Z");
const id = String((BigInt(created - 1288834974657) << 22n) + 12345n);
const author = { __typename: "User", core: { screen_name: "Alice" }, relationship_counts: { followers: 2100, following: 200 } };
const post = {
  __typename: "Tweet", rest_id: id, core: { user_results: { result: author } },
  counts: { favorite_count: 0, reply_count: 3, retweet_count: 2, quote_count: 1, bookmark_count: 8 },
  details: { created_at_ms: created, full_text: 'test "quoted"\n第二行' },
  legacy: { lang: "zh" }, views: { count: "600" }, quoted_tweet_results: { rest_id: "123" },
};

test("新版 GraphQL 的 counts、details 和引用帖可用于流速与账号标签", () => {
  const { users, tweets } = P.extract({ data: { result: post } });
  assert.equal(users[0].followers, 2100);
  const t = tweets[0];
  assert.equal(t.author, "alice");
  assert.equal(t.id, id);
  assert.equal(t.quotedId, "123");
  assert.equal(t.text, post.details.full_text);
  assert.deepEqual([t.likes, t.replies, t.retweets, t.quotes, t.bookmarks], [0, 3, 2, 1, 8]);
  assert.equal(P.velocityOf(t, created + 1800000), 1200);
});

test("作者精简字段不影响流速,没有粉丝数时不伪造账号标签", () => {
  const { users, tweets } = P.extract({ ...post, core: { user_results: { result: { core: author.core, __typename: "User" } } } });
  assert.equal(users.length, 0);
  assert.equal(tweets[0].views, 600);
});

test("首屏只解码完整的推文结果,跳过其它数据和不完整的流式脚本", () => {
  const body = JSON.stringify({ data: { search_by_raw_query: { result: post } } });
  const result = (s) => '{kind:"Result.Ok",value:' + JSON.stringify(s) + '}';
  const relay = (s) => '{kind:0,value:' + JSON.stringify(s) + '}';
  const source = "throw Error(); " + result('{"data":{"viewer":{}}}') + ";" + result(body);
  assert.deepEqual(P.initialTweetBodies(source.slice(0, -12)), []);
  assert.deepEqual(P.initialTweetBodies(source), [body]);
  assert.deepEqual(P.initialTweetBodies(result(body) + ";" + relay(body)), [body, body]);
});

test("资料页独立账号结果和带十六进制转义的推文可同时解析,不改动正文里的字面转义", () => {
  const profile = JSON.stringify({ data: { user_result_by_screen_name: { result: author } } });
  const body = JSON.stringify({ data: { post, text: "粉丝 < 1万，示例 \\x3C" } });
  const encode = (s) => '{kind:"Result.Ok",value:' + JSON.stringify(s).replaceAll("<", "\\x3C") + '}';
  const bodies = P.initialTweetBodies(encode(profile) + ";" + encode(body));
  assert.deepEqual(bodies, [profile, body]);
  assert.equal(P.extract(JSON.parse(bodies[0])).users[0].followers, 2100);
  assert.equal(P.extract(JSON.parse(bodies[1])).tweets[0].author, "alice");
});

test("自动布局忽略头像角标溢出,长用户名优先保留粉丝数,整行溢出才继续收起", () => {
  const window = { SnowXParse: P };
  runScript("lib/badge.js", { window });
  const avatar = { clientWidth: 40, scrollWidth: 48 };
  const handle = { clientWidth: 90, scrollWidth: 90, clientHeight: 20, scrollHeight: 20 };
  const items = ["sxa-v", "sxa-f", "sxa-r", "sxa-tag"];
  const row = {
    clientWidth: 440, scrollWidth: 440,
    querySelectorAll(sel) { return sel === "*" ? [avatar, handle] : [handle]; },
  };
  const badge = {
    get childElementCount() { return items.length; },
    get lastElementChild() {
      return { classList: { contains: (s) => items.at(-1) === s }, remove: () => items.pop() };
    },
  };
  const trim = () => window.SnowXBadge.trimAll([{ row, badge }]);
  trim();
  assert.equal(items.length, 4);
  Object.assign(handle, { clientWidth: 24, scrollWidth: 24, scrollHeight: 60 });
  trim();
  assert.deepEqual(items, ["sxa-v", "sxa-f"]);
  row.scrollWidth = 465;
  trim();
  assert.deepEqual(items, ["sxa-v"]);
});

test("曝光量默认开启且排在流速前面,空间不足时作为最高优先级最后保留", () => {
  const s = P.mergeSettings();
  assert.equal(s.showViews, true);
  assert.equal(P.mergeSettings({ showViews: false }).showViews, false);

  function mkNode(tag) {
    return {
      tagName: tag.toUpperCase(),
      className: "",
      textContent: "",
      dataset: {},
      children: [],
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; if (k === "class") this.className = v; },
      append(...nodes) { this.children.push(...nodes); },
      get childElementCount() { return this.children.length; },
    };
  }
  const window = { SnowXParse: P, SnowXI18n: require("../lib/i18n.js") };
  window.SnowXI18n.setLang("zh");
  const document = { createElement: mkNode, createElementNS: (_, tag) => mkNode(tag) };
  runScript("lib/badge.js", { window, document });

  const built = window.SnowXBadge.build({
    user: { handle: "a", bio: "", followers: 12000, following: 100, followedBy: true, iFollow: true },
    tweet: { id, views: 25600, createdAt: created },
    settings: s,
    now: created + 3600e3,
  });
  const classes = built.wrap.children.map((c) => c.className);
  assert.equal(classes[0], "sxa-p sxa-vw");
  assert.equal(classes[1], "sxa-p sxa-v");
  assert.equal(built.wrap.children[0].textContent || built.wrap.children[0].children[1].textContent, "2.56万");

  // 整行溢出时依次收起次要标签和流速,最后只保留曝光量
  const items = ["sxa-vw", "sxa-v", "sxa-f", "sxa-r", "sxa-tag"];
  const handle = { clientWidth: 24, scrollWidth: 24, clientHeight: 20, scrollHeight: 60 };
  const row = { clientWidth: 440, scrollWidth: 440, querySelectorAll: () => [handle] };
  const badge = {
    get childElementCount() { return items.length; },
    get lastElementChild() {
      return { classList: { contains: (c) => items.at(-1) === c }, remove: () => items.pop() };
    },
  };
  window.SnowXBadge.trimAll([{ row, badge }]);
  assert.deepEqual(items, ["sxa-vw", "sxa-v", "sxa-f"]);
  row.scrollWidth = 480;
  window.SnowXBadge.trimAll([{ row, badge }]);
  assert.deepEqual(items, ["sxa-vw"]);
});

test("引用推文作者名不在 a 标签内且被压成 0 宽时,自动收起标签恢复作者名显示", () => {
  const window = { SnowXParse: P };
  runScript("lib/badge.js", { window });
  const items = ["sxa-vw", "sxa-v", "sxa-f", "sxa-r", "sxa-tag", "sxa-tag"];
  const name = { textContent: "PixVerse", clientWidth: 0, scrollWidth: 63, clientHeight: 20, scrollHeight: 20 };
  const handle = { textContent: "@PixVerse", clientWidth: 0, scrollWidth: 13, clientHeight: 20, scrollHeight: 180 };
  const row = {
    clientWidth: 541, scrollWidth: 541,
    querySelectorAll(sel) {
      assert.equal(sel, '[dir="auto"], [dir="ltr"]');
      return [name, handle];
    },
  };
  const badge = {
    contains: () => false,
    get childElementCount() { return items.length; },
    get lastElementChild() {
      return {
        classList: { contains: (c) => items.at(-1) === c },
        remove: () => {
          items.pop();
          // 收起 3 个标签后作者名与 @handle 恢复完整宽度
          if (items.length <= 3) {
            Object.assign(name, { clientWidth: 63, scrollWidth: 63 });
            Object.assign(handle, { clientWidth: 75, scrollWidth: 75, scrollHeight: 20 });
          }
        },
      };
    },
  };
  window.SnowXBadge.trimAll([{ row, badge }]);
  assert.deepEqual(items, ["sxa-vw", "sxa-v", "sxa-f"]);
});

test("短中文昵称被挤到截断(小于 48px)时继续收起直到昵称完整显示", () => {
  const window = { SnowXParse: P };
  runScript("lib/badge.js", { window });
  const items = ["sxa-vw", "sxa-v", "sxa-f", "sxa-r", "sxa-tag"];
  const name = { textContent: "雪瑜", clientWidth: 15, scrollWidth: 30, clientHeight: 20, scrollHeight: 20 };
  const handle = { textContent: "@xueyu1125", clientWidth: 34, scrollWidth: 34, clientHeight: 20, scrollHeight: 60 };
  const row = { clientWidth: 385, scrollWidth: 385, querySelectorAll: () => [name, handle] };
  const badge = {
    contains: () => false,
    get childElementCount() { return items.length; },
    get lastElementChild() {
      return {
        classList: { contains: (c) => items.at(-1) === c },
        remove: () => {
          items.pop();
          if (items.length <= 2) Object.assign(name, { clientWidth: 30, scrollWidth: 30 });
          else if (items.length === 3) Object.assign(name, { clientWidth: 25, scrollWidth: 30 });
        },
      };
    },
  };
  window.SnowXBadge.trimAll([{ row, badge }]);
  assert.deepEqual(items, ["sxa-vw", "sxa-v"]);
});

test("缺少 time 元素时从完整帖子 ID 恢复毫秒时间", () => {
  assert.equal(P.snowflakeTime(id), created);
  assert.equal(P.snowflakeTime("abc"), null);
  assert.equal(P.snowflakeTime("123"), null);
  assert.equal(P.snowflakeTime("99999999999999999999"), null);
});

test("页面钩子只复制 X 新旧 GraphQL 响应,不匹配第三方或查询参数", async () => {
  const bodies = [];
  const response = { clone: () => ({ text: async () => "copy" }) };
  const window = { fetch: async () => response, postMessage: (event) => bodies.push(event.body) };
  runScript("inject.js", { window, location: new URL("https://x.com/home"), URL, XMLHttpRequest: class {} });
  for (const url of ["/i/api/graphql/key/HomeTimeline", new URL("https://api.x.com/graphql/key/SearchTimeline"),
    "https://other.example/i/api/graphql/key/Other", "/other?url=/i/api/graphql/key/HomeTimeline"]) {
    assert.equal(await window.fetch(url), response);
  }
  assert.deepEqual(bodies, ["copy", "copy"]);
});

test("高级搜索按钮被 X 移除再创建时,同一搜索框仍能定位", () => {
  let button, onMutation, nextFrame;
  const input = {
    isConnected: true, getAttribute: () => "", matches: (sel) => sel.includes('form[role="search"]'),
    addEventListener() {}, getBoundingClientRect: () => ({ left: 100, right: 400, top: 20, bottom: 40, width: 300, height: 20 }),
  };
  const root = { dataset: {}, append(el) { button = el; el.isConnected = true; } };
  const document = { documentElement: root, querySelectorAll: () => [input], addEventListener() {} };
  const window = {
    SnowXParse: P, SnowXI18n: { t: k => k }, HTMLInputElement: class {}, addEventListener() {},
    SnowXBadge: { el: () => ({ style: {}, offsetWidth: 66, addEventListener() {} }) },
    SnowXCommon: { loadSettings: cb => cb(P.mergeSettings()), applyLang() {}, onSettingsChange() {}, stopEvents() {}, themeIsDark: () => false },
  };
  runScript("search.js", {
    window, document, innerWidth: 1200, innerHeight: 800, getComputedStyle: () => ({}),
    requestAnimationFrame: cb => { nextFrame = cb; },
    MutationObserver: class { constructor(cb) { onMutation = cb; } observe() {} },
  });
  const first = button;
  first.isConnected = false;
  onMutation([{ target: root, removedNodes: [first] }]);
  nextFrame();
  assert.notEqual(button, first);
  assert.equal(button.hidden, false);
  assert.equal(button.style.left, "300px");
  assert.equal(button.style.top, "18px");
});

test("曝光量展示位置开关:badge 在标签行展示,actionBar 从标签行隐藏并按 X 原生格式格式化数字", () => {
  assert.equal(P.mergeSettings().viewsPlacement, "badge");
  assert.equal(P.mergeSettings({ viewsPlacement: "actionBar" }).viewsPlacement, "actionBar");
  assert.equal(P.mergeSettings({ viewsPlacement: "bogus" }).viewsPlacement, "badge");
  assert.equal(P.fmtActionViews(6028, "zh"), "6,028");
  assert.equal(P.fmtActionViews(6028, "en"), "6,028");
  assert.equal(P.fmtActionViews(12345, "zh"), "1.23万");
  assert.equal(P.fmtActionViews(12345, "en"), "12.3K");

  const makeEl = (tag) => {
    const node = {
      tagName: String(tag).toUpperCase(), className: "", textContent: "", dataset: {}, children: [],
      setAttribute(k, v) { this[k] = v; },
      append(...items) { this.children.push(...items); },
      get childElementCount() { return this.children.length; },
    };
    return node;
  };
  const window = { SnowXParse: P };
  const document = { createElement: makeEl, createElementNS: (_, tag) => makeEl(tag) };
  runScript("lib/badge.js", { window, document });

  const now = Date.now();
  const tweet = { id, views: 6028, likes: 66, retweets: 12, replies: 42, quotes: 0, bookmarks: 83, createdAt: new Date(now - 2 * 3600e3).toISOString() };
  const inBadge = window.SnowXBadge.build({
    tweet, now, settings: P.mergeSettings({ tagsEnabled: false, showViews: true, viewsPlacement: "badge", showVelocity: true }),
  });
  assert.equal(inBadge.wrap.children.some((c) => c.className.includes("sxa-vw")), true);

  const inBar = window.SnowXBadge.build({
    tweet, now, settings: P.mergeSettings({ tagsEnabled: false, showViews: true, viewsPlacement: "actionBar", showVelocity: true }),
  });
  assert.equal(inBar.wrap.children.some((c) => c.className.includes("sxa-vw")), false);
  assert.equal(inBar.wrap.children.some((c) => c.className.includes("sxa-v")), true);
});
