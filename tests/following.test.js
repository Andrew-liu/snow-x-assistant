const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../lib/parse.js");

function makeFollowingPayload(users, bottomCursor) {
  const entries = users.map((u, i) => ({
    entry_id: "user-" + (i + 1),
    content: {
      __typename: "TimelineTimelineItem",
      content: {
        __typename: "TimelineUser",
        user_results: {
          result: {
            __typename: "User",
            core: { screen_name: u.screenName, name: u.name || u.screenName },
            avatar: u.avatar ? { image_url: u.avatar } : undefined,
            profile_bio: u.bio ? { description: u.bio } : undefined,
            is_followed_by: u.isFollowedBy,
            is_following: u.isFollowing,
            relationship_perspectives: {
              followed_by: u.followedBy === true,
              following: u.iFollow !== false,
            },
          },
        },
      },
    },
  }));
  if (bottomCursor !== undefined) {
    entries.push({
      entry_id: "cursor-bottom",
      content: {
        __typename: "TimelineTimelineCursor",
        cursor_type: "Bottom",
        value: bottomCursor,
      },
    });
  }
  return {
    data: {
      user_result_by_screen_name: {
        result: {
          __typename: "User",
          following_timeline: {
            timeline: {
              id: "FollowingProduct-Timeline",
              instructions: [{ __typename: "TimelineAddEntries", entries }],
            },
          },
        },
      },
    },
  };
}

test("initialFollowingBodies 解码新版 Relay SSR 的 kind:0 和 Result.Ok 首屏关注列表", () => {
  const payload = JSON.stringify(makeFollowingPayload([
    { screenName: "Alice_Dev", name: "Alice <AI>", followedBy: true, bio: "a < b \\x3C" },
    { screenName: "Bob", name: "Bob", followedBy: false },
  ], "12345|67890"));
  const encoded = JSON.stringify(payload).replaceAll("<", "\\x3C");
  const relayScript = `($R=>$R[33].next($R[36]={kind:1,result:$R[37]={kind:0,value:${encoded}}}))($R["tsr"]);`;
  const okScript = `({kind:"Result.Ok",value:${encoded}});`;

  assert.deepEqual(P.initialFollowingBodies(relayScript.slice(0, -40)), []);
  assert.deepEqual(P.initialFollowingBodies('({kind:0,value:"{\\"data\\":{}}"})'), []);

  const b1 = P.initialFollowingBodies(relayScript);
  assert.equal(b1.length, 1);
  assert.deepEqual(JSON.parse(b1[0]), JSON.parse(payload));

  const b2 = P.initialFollowingBodies(okScript);
  assert.equal(b2.length, 1);
  assert.deepEqual(JSON.parse(b2[0]), JSON.parse(payload));
});

test("extractFollowing 按顺序解析关注列表用户、过滤不安全头像并识别底部游标", () => {
  const json = makeFollowingPayload([
    {
      screenName: "Snake_W",
      name: "交易员",
      avatar: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
      bio: "bio 1",
      followedBy: true,
    },
    {
      screenName: "PixVerse",
      name: "PixVerse",
      avatar: "https://evil.example/x.png",
      bio: "bio 2",
      followedBy: false,
    },
    {
      screenName: "Snake_W", // 重复条目应去重
      name: "dup",
      followedBy: false,
    },
    {
      screenName: "OnlyIsField",
      name: "OnlyIs",
      isFollowedBy: true,
      followedBy: false,
    },
  ], "1882930582953513680|2132314632763736012");

  const res = P.extractFollowing(json);
  assert.equal(res.found, true);
  assert.equal(res.isEnd, false);
  assert.equal(res.bottomCursor, "1882930582953513680|2132314632763736012");
  assert.equal(res.users.length, 3);
  assert.deepEqual(res.users[0], {
    handle: "snake_w",
    screenName: "Snake_W",
    name: "交易员",
    avatar: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
    bio: "bio 1",
    followedBy: true,
    iFollow: true,
  });
  assert.equal(res.users[1].handle, "pixverse");
  assert.equal(res.users[1].avatar, "");
  assert.equal(res.users[1].followedBy, false);
  assert.equal(res.users[2].handle, "onlyisfield");
  assert.equal(res.users[2].followedBy, true);
});

test("extractFollowing 游标以 0| 开头或无用户条目时判定到达底部,避免继续触发请求", () => {
  const zeroCursor = P.extractFollowing(makeFollowingPayload([
    { screenName: "LastUser", followedBy: false },
  ], "0|2132314632763736012"));
  assert.equal(zeroCursor.found, true);
  assert.equal(zeroCursor.isEnd, true);

  const emptyPage = P.extractFollowing(makeFollowingPayload([], "999|888"));
  assert.equal(emptyPage.found, true);
  assert.equal(emptyPage.isEnd, true);

  const unrelated = P.extractFollowing({ data: { home: { timeline: {} } } });
  assert.equal(unrelated.found, false);
  assert.equal(unrelated.isEnd, false);
  assert.equal(unrelated.users.length, 0);
});
