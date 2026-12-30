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

test("TweetWithVisibilityResults 包裹且缺少 __typename 的推文也能解析曝光量与流速", () => {
  const wrappedPayload = {
    data: {
      user: {
        result: {
          __typename: "User",
          timeline: {
            timeline: {
              instructions: [{
                entries: [{
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: "TweetWithVisibilityResults",
                          tweet: {
                            // 实机抓包: 内层 tweet 对象缺少 __typename: "Tweet"
                            rest_id: "2134673878127611910",
                            core: {
                              user_results: {
                                result: {
                                  __typename: "User",
                                  core: { screen_name: "laotan", name: "老谭" },
                                  legacy: { followers_count: 14580 },
                                },
                              },
                            },
                            views: { count: "7", state: "EnabledWithCount" },
                            legacy: {
                              id_str: "2134673878127611910",
                              favorite_count: 1,
                              retweet_count: 0,
                              reply_count: 0,
                              created_at: "Sun Dec 20 15:10:00 +0000 2026",
                            },
                          },
                        },
                      },
                    },
                  },
                }],
              }],
            },
          },
        },
      },
    },
  };
  const { users, tweets } = P.extract(wrappedPayload);
  assert.equal(users.length, 1);
  assert.equal(users[0].handle, "laotan");
  assert.equal(tweets.length, 1);
  assert.equal(tweets[0].id, "2134673878127611910");
  assert.equal(tweets[0].author, "laotan");
  assert.equal(tweets[0].views, 7);
});

test("inject.js 缓存早期 GraphQL 响应并在 ready 握手后重放,同时支持 XHR json 响应", async () => {
  const posted = [];
  const listeners = [];
  const response = { clone: () => ({ text: async () => '{"ok":1}' }) };
  class FakeXHR {
    constructor() { this._ev = []; this.responseType = "json"; this.response = { data: { ok: 2 } }; }
    open() {}
    addEventListener(type, fn) { if (type === "load") this._ev.push(fn); }
    fireLoad() { this._ev.forEach((fn) => fn()); }
  }
  const win = {
    fetch: async () => response,
    postMessage: (ev) => posted.push(ev),
    addEventListener: (type, fn) => { if (type === "message") listeners.push(fn); },
  };
  runScript("inject.js", { window: win, location: new URL("https://x.com/laotan"), URL, XMLHttpRequest: FakeXHR });

  await win.fetch("/i/api/graphql/key/UserTweets");
  const xhr = new FakeXHR();
  xhr.open("GET", "https://api.x.com/graphql/key/UserTweetsAndReplies");
  xhr.fireLoad();
  assert.equal(posted.length, 2);
  assert.equal(posted[1].body, '{"data":{"ok":2}}');

  // 模拟 content.js 晚加载发出 ready 握手,早期响应重放一次
  listeners.forEach((fn) => fn({ source: win, data: { source: "snow-x-assistant", kind: "ready" } }));
  assert.equal(posted.length, 4);
  assert.equal(posted[2].body, '{"ok":1}');
  assert.equal(posted[3].body, '{"data":{"ok":2}}');
});

test("inject.js 支持从页面 Redux store 与 React Fiber 零请求兜底读取推文曝光量", () => {
  const posted = [];
  const listeners = [];
  const store = {
    getState: () => ({
      entities: {
        users: { entities: { "u1": { screen_name: "cgnot996" } } },
        tweets: {
          entities: {
            "2127173259900989510": {
              id_str: "2127173259900989510",
              user: "u1",
              ext_views: { count: "1155017", state: "EnabledWithCount" },
              favorite_count: 1268,
              retweet_count: 55,
              reply_count: 381,
              created_at: "Sun Nov 30 08:00:00 +0000 2026",
              full_text: "置顶推文",
            },
          },
        },
      },
    }),
  };
  const fiberArticle = {
    __reactFiber$test: {
      memoizedProps: {
        tweet: {
          rest_id: "2134195881452974108",
          views: { count: "13758" },
          legacy: { favorite_count: 61, created_at: "Sat Dec 19 10:00:00 +0000 2026", full_text: "Fiber 推文" },
          core: { user_results: { result: { legacy: { screen_name: "cgnot996" } } } },
          media_entities2: [{
            type: "video",
            media_url_https: "https://pbs.twimg.com/thumb.jpg",
            video_info: {
              duration_millis: 12000,
              variants: [{ content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/ext_tw_video/1/vid/1280x720/a.mp4" }],
            },
          }],
        },
      },
      return: null,
    },
  };
  const reactRoot = {
    __reactContainer$test: {
      child: { memoizedProps: { store }, child: null, sibling: null },
      sibling: null,
    },
  };
  const document = {
    getElementById: (id) => (id === "react-root" ? reactRoot : null),
    querySelector: () => null,
    querySelectorAll: (sel) => (sel.includes("2134195881452974108") ? [{ closest: () => fiberArticle }] : []),
  };
  const win = {
    fetch: async () => ({ clone: () => ({ text: async () => "" }) }),
    postMessage: (ev) => posted.push(ev),
    addEventListener: (type, fn) => { if (type === "message") listeners.push(fn); },
  };
  runScript("inject.js", { window: win, document, location: new URL("https://x.com/cgnot996"), URL, XMLHttpRequest: class {} });

  listeners.forEach((fn) => fn({
    source: win,
    data: { source: "snow-x-assistant", kind: "read-tweets", ids: ["2127173259900989510", "2134195881452974108"] },
  }));

  assert.equal(posted.length, 1);
  assert.equal(posted[0].kind, "page-tweets");
  assert.equal(posted[0].tweets.length, 2);
  assert.equal(posted[0].tweets[0].id, "2127173259900989510");
  assert.equal(posted[0].tweets[0].views, 1155017);
  assert.equal(posted[0].tweets[0].author, "cgnot996");
  assert.equal(posted[0].tweets[1].id, "2134195881452974108");
  assert.equal(posted[0].tweets[1].views, 13758);
  assert.equal(posted[0].tweets[1].videos.length, 1);
  assert.equal(posted[0].tweets[1].videos[0].variants[0].height, 720);
});

test("首屏兼容新版 application/json 数组格式 SSR 脚本(支持推文与关注页)", () => {
  const payloadObj = { data: { user_result_by_screen_name: { result: { __typename: "User", timeline: { post } } } } };
  const jsonScript = JSON.stringify([
    { kind: 0, requestId: 0, key: "k0", name: "ProfileQuery" },
    { kind: 1, requestId: 0, key: "k0", result: { kind: 0, value: payloadObj } },
  ]);
  const bodies = P.initialTweetBodies(jsonScript);
  assert.equal(bodies.length, 1);
  const { tweets, users } = P.extract(JSON.parse(bodies[0]));
  assert.equal(tweets.length, 1);
  assert.equal(tweets[0].views, 600);
  assert.equal(users[0].followers, 2100);

  // 整页 HTML 中的 <script type="application/json"> 也能提取
  const html = `<html><body><script type="application/json">${jsonScript}</script></body></html>`;
  const rec = P.fromSsrHtml(html, id);
  assert.ok(rec);
  assert.equal(rec.author, "alice");

  // 关注页 application/json SSR 同步兼容
  const followingScript = JSON.stringify([
    { kind: 1, requestId: 1, result: { kind: 0, value: { data: { user: { following_timeline: { timeline: { instructions: [] } } } } } } },
  ]);
  assert.equal(P.initialFollowingBodies(followingScript).length, 1);
});

test("inject.js 支持从新版 X Relay Store 内存零请求读取推文曝光量、互动数与视频", () => {
  const posted = [];
  const listeners = [];
  const tid = "2138096335891071424";
  const b64 = Buffer.from("Tweet:" + tid).toString("base64");
  const records = new Map([
    [b64, {
      __typename: "Tweet",
      rest_id: tid,
      core: { __ref: "c:core" },
      views: { __ref: "c:views" },
      counts: { __ref: "c:counts" },
      details: { __ref: "c:details" },
      legacy: { __ref: "c:legacy" },
      media_entities2: { __refs: ["c:m0"] },
    }],
    ["c:core", { user_results: { __ref: "c:ur" } }],
    ["c:ur", { result: { __ref: "c:user" } }],
    ["c:user", { core: { __ref: "c:ucore" } }],
    ["c:ucore", { screen_name: "xueyu1125" }],
    ["c:views", { count: "255" }],
    ["c:counts", { favorite_count: 8, reply_count: 6, retweet_count: 0, quote_count: 1, bookmark_count: 0 }],
    ["c:details", { full_text: "测试 Relay Store 兜底", created_at_ms: 1798596865000 }],
    ["c:legacy", { lang: "zh" }],
    ["c:m0", { type: "video", media_url_https: "https://pbs.twimg.com/t.jpg", video_info: { __ref: "c:vi" } }],
    ["c:vi", { duration_millis: 9000, variants: { __refs: ["c:v0"] } }],
    ["c:v0", { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/ext_tw_video/1/vid/1280x720/x.mp4" }],
  ]);
  const relayEnv = { getStore: () => ({ getSource: () => ({ get: (k) => records.get(k) }) }) };
  const articleEl = {
    __reactFiber$relay: {
      memoizedProps: {},
      dependencies: { firstContext: { memoizedValue: { environment: relayEnv }, next: null } },
      return: null,
    },
  };
  const document = {
    getElementById: () => null,
    querySelector: (sel) => (sel === "article" ? articleEl : null),
    querySelectorAll: () => [],
    body: null,
  };
  const win = {
    fetch: async () => ({ clone: () => ({ text: async () => "" }) }),
    postMessage: (ev) => posted.push(ev),
    addEventListener: (type, fn) => { if (type === "message") listeners.push(fn); },
  };
  runScript("inject.js", { window: win, document, location: new URL("https://x.com/xueyu1125"), URL, btoa: (s) => Buffer.from(s).toString("base64"), XMLHttpRequest: class {} });

  listeners.forEach((fn) => fn({
    source: win,
    data: { source: "snow-x-assistant", kind: "read-tweets", ids: [tid] },
  }));

  assert.equal(posted.length, 1);
  assert.equal(posted[0].kind, "page-tweets");
  assert.equal(posted[0].tweets.length, 1);
  assert.equal(posted[0].tweets[0].id, tid);
  assert.equal(posted[0].tweets[0].author, "xueyu1125");
  assert.equal(posted[0].tweets[0].views, 255);
  assert.equal(posted[0].tweets[0].likes, 8);
  assert.equal(posted[0].tweets[0].replies, 6);
  assert.equal(posted[0].tweets[0].videos.length, 1);
  assert.equal(posted[0].tweets[0].videos[0].variants[0].height, 720);
});
