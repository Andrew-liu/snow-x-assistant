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
  const source = "throw Error(); " + result('{"data":{"viewer":{}}}') + ";" + result(body);
  assert.deepEqual(P.initialTweetBodies(source.slice(0, -12)), []);
  assert.deepEqual(P.initialTweetBodies(source), [body]);
  assert.deepEqual(P.initialTweetBodies(result(body) + ";" + result(body)), [body, body]);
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
