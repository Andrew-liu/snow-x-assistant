const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../lib/studio.js");
const P = require("../lib/parse.js");

test("tuesdayCutoffWindow 对齐发款日前最近的周二 UTC 14 天结算窗口", () => {
  // 2026-12-04 是周五 -> 最近周二是 2026-12-01, 向前 13 天起于 2026-11-18 (双端含共 14 天)
  assert.deepEqual(S.tuesdayCutoffWindow("2026-12-04"), {
    windowStart: "2026-11-18",
    windowEnd: "2026-12-01",
  });
  // 若发款日恰为周二(2026-12-08) -> 回推整 7 天到上周二 2026-12-01
  assert.deepEqual(S.tuesdayCutoffWindow("2026-12-08"), {
    windowStart: "2026-11-18",
    windowEnd: "2026-12-01",
  });
  assert.equal(S.tuesdayCutoffWindow("bad-date"), null);
});

test("parseOverviewBody 正确拆分每日总曝光、蓝V认证曝光与认证粉丝数", () => {
  const body = {
    data: {
      viewer_v2: {
        user_results: {
          result: {
            verified_follower_count: 680,
            relationship_counts: { followers: 12000 },
            current_time_series: [
              { timestamp: "2026-12-01T00:00:00Z", engagement_type: "Displayed", is_engaging_user_verified: true, count: 4000 },
              { timestamp: "2026-12-01T00:00:00Z", engagement_type: "Displayed", is_engaging_user_verified: false, count: 16000 },
              { timestamp: "2026-12-01T00:00:00Z", engagement_type: "Follow", count: 35 },
              { timestamp: "2026-12-02T00:00:00Z", engagement_type: "Displayed", is_engaging_user_verified: true, count: 5500 },
            ],
          },
        },
      },
    },
  };
  const ov = S.parseOverviewBody(body, 1700000000000);
  assert.equal(ov.kind, "overview");
  assert.deepEqual(ov.followers, { total: 12000, verified: 680 });
  assert.equal(ov.daily.length, 2);
  assert.deepEqual(ov.daily[0], {
    date: "2026-12-01",
    impressions: 20000,
    verifiedImpressions: 4000,
    follows: 35,
    unfollows: 0,
  });
  assert.equal(ov.daily[1].verifiedImpressions, 5500);
});

test("parseContentBody 识别原创与回复并计算回复曝光占比", () => {
  const body = {
    data: {
      viewer_v2: {
        user_results: {
          result: {
            tweets_results: [
              {
                result: {
                  rest_id: "1001",
                  details: { full_text: "原创干货长帖" },
                  organic_metrics_total: [{ metric_type: "Impressions", metric_value: 8000 }],
                },
              },
              {
                result: {
                  rest_id: "1002",
                  reply_to_results: { result: { rest_id: "999" } },
                  details: { full_text: "@someone 同意" },
                  organic_metrics_total: [{ metric_type: "Impressions", metric_value: 2000 }],
                },
              },
            ],
          },
        },
      },
    },
  };
  const ct = S.parseContentBody(body, 1700000000000);
  assert.equal(ct.originalCount, 1);
  assert.equal(ct.replyCount, 1);
  assert.equal(ct.originalImpressions, 8000);
  assert.equal(ct.replyImpressions, 2000);
  assert.equal(ct.replyImpressionShare, 0.2);
});

test("parseRewardsLines 兼容中英文奖励页文本提取累计金额、下次发放日与历史期数", () => {
  const zh = S.parseRewardsLines([
    "$328.40",
    "累计收益发放",
    "下次发放日期",
    "2026年12月18日",
    "$64.20",
    "2026年12月4日",
    "$48.00",
    "2026年11月20日",
  ]);
  assert.equal(zh.enrolled, true);
  assert.equal(zh.totalEarnedUsd, 328.4);
  assert.equal(zh.nextPayoutDate, "2026-12-18");
  assert.deepEqual(zh.payouts, [
    { payoutDate: "2026-12-04", amountUsd: 64.2 },
    { payoutDate: "2026-11-20", amountUsd: 48 },
  ]);

  const en = S.parseRewardsLines([
    "Total payouts",
    "$1,250.50",
    "Next payout date",
    "Dec 18, 2026",
    "$120.00",
    "Dec 4, 2026",
  ]);
  assert.equal(en.totalEarnedUsd, 1250.5);
  assert.equal(en.nextPayoutDate, "2026-12-18");
  assert.deepEqual(en.payouts, [{ payoutDate: "2026-12-04", amountUsd: 120 }]);

  const notElig = S.parseRewardsLines(["你目前不符合条件，需先满足门槛"]);
  assert.equal(notElig.enrolled, false);
  assert.deepEqual(notElig.payouts, []);
});

function makeDailyRange(startIso, days, verifiedPerDay, totalPerDay) {
  const s = Date.parse(startIso + "T00:00:00Z");
  return Array.from({ length: days }, (_, i) => ({
    date: new Date(s + i * 86400e3).toISOString().slice(0, 10),
    impressions: totalPerDay,
    verifiedImpressions: verifiedPerDay,
    follows: 10,
    unfollows: 2,
  }));
}

test("calibrateRevenue: 0 期不猜单价, 1 期按 ±15% 区间, >=2 期按 P25-P75 四分位距并支持期末推演", () => {
  const now = Date.parse("2026-12-08T12:00:00Z"); // 当期 12-02 ~ 12-15 的第 7 天

  // 0 期:绝不瞎猜金额
  const zero = S.calibrateRevenue({
    daily: makeDailyRange("2026-12-02", 7, 10000, 50000),
    rewards: { enrolled: false, payouts: [] },
  }, now);
  assert.equal(zero.calibrated, false);
  assert.equal(zero.estimatedLowUsd, null);
  assert.equal(zero.estimatedHighUsd, null);

  // 1 期: 11-18 ~ 12-01 (14 天 * 10,000 = 140,000 蓝V展), 实发 $70 -> RPM = $0.50, ±15% -> [$0.43, $0.58]
  const oneDaily = [
    ...makeDailyRange("2026-11-18", 14, 10000, 40000),
    ...makeDailyRange("2026-12-02", 7, 10000, 40000), // 当期已累计 70,000 蓝V展 (7/14 天)
  ];
  const one = S.calibrateRevenue({
    daily: oneDaily,
    rewards: {
      enrolled: true,
      nextPayoutDate: "2026-12-18",
      payouts: [{ payoutDate: "2026-12-04", amountUsd: 70 }],
    },
  }, now);
  assert.equal(one.calibrated, true);
  assert.equal(one.sampleCycles, 1);
  assert.equal(one.rpmMedian, 0.5);
  assert.equal(one.rpmLow, 0.43);
  assert.equal(one.rpmHigh, 0.58);
  assert.equal(one.estimatedLowUsd, 30.1);
  assert.equal(one.estimatedHighUsd, 40.6);
  // 第 7/14 天按 2x 推演期末
  assert.equal(one.projectedLowUsd, 60.2);
  assert.equal(one.projectedHighUsd, 81.2);
  assert.equal(one.daysUntilNextPayout, 10);

  // 3 期: RPM 分别为 0.40, 0.60, 1.00 -> P25=0.50, P50=0.60, P75=0.80
  const threeDaily = [
    ...makeDailyRange("2026-10-21", 14, 10000, 40000), // 140K -> $56 => $0.40
    ...makeDailyRange("2026-11-04", 14, 10000, 40000), // 140K -> $84 => $0.60
    ...makeDailyRange("2026-11-18", 14, 10000, 40000), // 140K -> $140 => $1.00
    ...makeDailyRange("2026-12-02", 7, 10000, 40000),  // 当期 70K
  ];
  const three = S.calibrateRevenue({
    daily: threeDaily,
    rewards: {
      enrolled: true,
      nextPayoutDate: "2026-12-18",
      payouts: [
        { payoutDate: "2026-12-04", amountUsd: 140 },
        { payoutDate: "2026-11-20", amountUsd: 84 },
        { payoutDate: "2026-11-06", amountUsd: 56 },
      ],
    },
  }, now);
  assert.equal(three.sampleCycles, 3);
  assert.equal(three.rpmLow, 0.5);
  assert.equal(three.rpmMedian, 0.6);
  assert.equal(three.rpmHigh, 0.8);
  assert.equal(three.estimatedLowUsd, 35);
  assert.equal(three.estimatedHighUsd, 56);
});

test("computeEligibility 计算 90 天 50 万蓝V曝光达标进度与预计天数", () => {
  const now = Date.parse("2026-12-18T00:00:00Z");
  const data = {
    daily: makeDailyRange("2026-12-05", 14, 20000, 80000), // 14 天共 280,000, 日均 20,000, 差 220,000 -> 11 天
    followers: { total: 5000, verified: 350 },
  };
  const elig = S.computeEligibility(data, now);
  assert.equal(elig.verifiedViews90d, 280000);
  assert.equal(elig.dailyPace14d, 20000);
  assert.equal(elig.estimatedDaysToTarget, 11);
  assert.equal(elig.verifiedFollowers, 350);
  assert.equal(elig.followersRatio, 0.7);
});

test("mergeStudioData 合并历史数据去重且 showRevenueEst 默认开启", () => {
  assert.equal(P.mergeSettings().showRevenueEst, true);
  assert.equal(P.mergeSettings({ showRevenueEst: false }).showRevenueEst, false);

  let st = S.emptyStudioData();
  st = S.mergeStudioData(st, {
    kind: "overview",
    capturedAt: 1000,
    daily: [{ date: "2026-12-01", impressions: 1000, verifiedImpressions: 200, follows: 1, unfollows: 0 }],
    followers: { total: 100, verified: 20 },
  });
  st = S.mergeStudioData(st, {
    kind: "overview",
    capturedAt: 2000,
    daily: [{ date: "2026-12-01", impressions: 1500, verifiedImpressions: 350, follows: 2, unfollows: 0 }],
    followers: { total: 105, verified: 22 },
  });
  assert.equal(st.daily.length, 1);
  assert.equal(st.daily[0].verifiedImpressions, 350);
  assert.equal(st.followers.verified, 22);
});
