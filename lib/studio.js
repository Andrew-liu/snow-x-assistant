// 纯函数模块:X 创作者后台数据解析与个人 RPM 收益预估引擎(零 DOM / 零网络 / 可单测)。
// 设计底线:不猜测固定千次单价(RPM),完全基于账号自身历史实发记录与每日蓝V认证曝光反推个人单价区间。
(function (root) {
  "use strict";

  const DAY_MS = 24 * 3600 * 1000;
  const MIN_CYCLE_DAYS = 10;
  const MIN_CYCLE_VERIFIED_VIEWS = 1000;
  const SINGLE_CYCLE_SPREAD = 0.15;
  const MAX_DAILY_ROWS = 180;
  const ELIGIBILITY_VIEWS_TARGET = 500000;
  const ELIGIBILITY_FOLLOWERS_TARGET = 500;

  const USD_RE = /^\$([\d,]+(?:\.\d{1,2})?)$/;
  const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const ZH_DATE_RE = /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日$/;
  const EN_DATE_RE = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2}),\s*(\d{4})$/i;
  const MONTH_MAP = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  const TOTAL_LABEL_RE = /^(累计收益发放|total\s+payouts?|lifetime\s+payouts?|total\s+earned)$/i;
  const NEXT_DATE_LABEL_RE = /^(下次发放日期|next\s+payout\s+date)$/i;
  const NOT_ELIGIBLE_RE = /(not\s+eligible|不符合条件|尚未符合|join\s+now|get\s+verified)/i;

  function toNonNegInt(v) {
    if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.round(v));
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v.replace(/,/g, ""));
      if (Number.isFinite(n)) return Math.max(0, Math.round(n));
    }
    return 0;
  }

  function toOptInt(v) {
    if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v.replace(/,/g, ""));
      if (Number.isFinite(n) && n >= 0) return Math.round(n);
    }
    return null;
  }

  function round2(n) {
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  function parseUtcDateMs(str) {
    const m = ISO_DATE_RE.exec(String(str || "").trim());
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function formatUtcDate(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function utcDateKey(raw) {
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 1e12) {
      return formatUtcDate(raw);
    }
    if (typeof raw === "string" && raw.trim()) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms)) return formatUtcDate(ms);
    }
    return null;
  }

  // ---------- 1. GraphQL 响应解析 (accountOverviewDailyQuery & contentPageQuery) ----------
  function parseOverviewBody(body, now) {
    const res = body && body.data && body.data.viewer_v2 && body.data.viewer_v2.user_results && body.data.viewer_v2.user_results.result;
    if (!res || typeof res !== "object") return null;

    const byDate = new Map();
    const ensure = (date) => {
      let row = byDate.get(date);
      if (!row) {
        row = { date, impressions: 0, verifiedImpressions: 0, follows: 0, unfollows: 0 };
        byDate.set(date, row);
      }
      return row;
    };

    const series = Array.isArray(res.current_time_series) ? res.current_time_series : [];
    for (const pt of series) {
      const date = utcDateKey(pt && pt.timestamp);
      if (!date) continue;
      const count = toNonNegInt(pt && pt.count);
      if (!count) continue;
      const verified = pt.is_engaging_user_verified === true || pt.is_engaging_user_verified === "true" || pt.is_engaging_user_verified === 1;
      const row = ensure(date);
      const kind = pt.engagement_type;
      if (kind === "Displayed") {
        row.impressions += count;
        if (verified) row.verifiedImpressions += count;
      } else if (kind === "Follow") {
        row.follows += count;
      } else if (kind === "Unfollow") {
        row.unfollows += count;
      }
    }

    const legacy = Array.isArray(res.legacy_current_metrics) ? res.legacy_current_metrics : [];
    for (const day of legacy) {
      const date = utcDateKey(day && ((day.timestamp && day.timestamp.iso8601_time) || day.timestamp));
      if (!date) continue;
      const row = ensure(date);
      const vals = Array.isArray(day && day.metric_values) ? day.metric_values : [];
      for (const mv of vals) {
        const val = toNonNegInt(mv && mv.metric_value);
        if (mv && mv.metric_type === "Follows" && row.follows === 0) row.follows = val;
        if (mv && mv.metric_type === "Unfollows" && row.unfollows === 0) row.unfollows = val;
      }
    }

    const followers = {
      total: toOptInt(res.relationship_counts && res.relationship_counts.followers),
      verified: toOptInt(res.verified_follower_count),
    };
    const daily = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    if (!daily.length && followers.total === null && followers.verified === null) return null;

    return { kind: "overview", capturedAt: now || Date.now(), daily, followers };
  }

  function parseContentBody(body, now) {
    const res = body && body.data && body.data.viewer_v2 && body.data.viewer_v2.user_results && body.data.viewer_v2.user_results.result;
    const list = res && Array.isArray(res.tweets_results) ? res.tweets_results : null;
    if (!list || !list.length) return null;

    let originalCount = 0;
    let replyCount = 0;
    let originalImpressions = 0;
    let replyImpressions = 0;

    for (const entry of list) {
      const tw = (entry && entry.result) || entry;
      if (!tw || typeof tw !== "object") continue;
      const rawMetrics = Array.isArray(tw.organic_metrics_total) ? tw.organic_metrics_total : [];
      let impressions = 0;
      for (const m of rawMetrics) {
        if (m && m.metric_type === "Impressions") impressions = toNonNegInt(m.metric_value);
      }
      const details = tw.details || {};
      const fullText = typeof details.full_text === "string" ? details.full_text : "";
      const range = Array.isArray(details.display_text_range) ? details.display_text_range : null;
      const isReply = Boolean(
        tw.reply_to_results ||
        (tw.legacy && tw.legacy.in_reply_to_status_id_str) ||
        (range && typeof range[0] === "number" && range[0] > 0 && fullText.startsWith("@")),
      );
      if (isReply) {
        replyCount += 1;
        replyImpressions += impressions;
      } else {
        originalCount += 1;
        originalImpressions += impressions;
      }
    }

    if (originalCount + replyCount === 0) return null;
    const totalImpressions = originalImpressions + replyImpressions;
    return {
      kind: "content",
      capturedAt: now || Date.now(),
      originalCount,
      replyCount,
      originalImpressions,
      replyImpressions,
      replyImpressionShare: totalImpressions > 0 ? replyImpressions / totalImpressions : null,
    };
  }

  // ---------- 2. 原创内容奖励页 DOM 文本解析 (/i/jf/creators/original_content_rewards) ----------
  function parseUsd(line) {
    const m = USD_RE.exec(String(line || "").trim());
    if (!m) return null;
    const n = Number(m[1].replace(/,/g, ""));
    return Number.isFinite(n) && n >= 0 ? round2(n) : null;
  }

  function parseDisplayDate(line) {
    const s = String(line || "").trim();
    if (ISO_DATE_RE.test(s)) return s;
    const en = EN_DATE_RE.exec(s);
    if (en) {
      const mon = MONTH_MAP[en[1].toLowerCase()];
      const day = Number(en[2]);
      const year = Number(en[3]);
      if (mon && day >= 1 && day <= 31 && year >= 2020 && year <= 2100) {
        return `${year}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
    }
    const zh = ZH_DATE_RE.exec(s);
    if (zh) {
      const year = Number(zh[1]);
      const mon = Number(zh[2]);
      const day = Number(zh[3]);
      if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31 && year >= 2020 && year <= 2100) {
        return `${year}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
    }
    return null;
  }

  function parseRewardsLines(lines, now) {
    const cleaned = Array.isArray(lines) ? lines.map((l) => String(l || "").trim()).filter(Boolean) : [];
    if (!cleaned.length) return null;

    let totalEarnedUsd = null;
    let nextPayoutDate = null;
    const payouts = [];
    const seenDates = new Set();

    for (let i = 0; i < cleaned.length; i++) {
      const line = cleaned[i];
      if (TOTAL_LABEL_RE.test(line)) {
        const prev = i > 0 ? parseUsd(cleaned[i - 1]) : null;
        const next = i + 1 < cleaned.length ? parseUsd(cleaned[i + 1]) : null;
        if (prev !== null) totalEarnedUsd = prev;
        else if (next !== null) totalEarnedUsd = next;
        continue;
      }
      if (NEXT_DATE_LABEL_RE.test(line) && i + 1 < cleaned.length) {
        const d = parseDisplayDate(cleaned[i + 1]);
        if (d) nextPayoutDate = d;
        continue;
      }
      const usd = parseUsd(line);
      if (usd !== null && i + 1 < cleaned.length) {
        const nextLine = cleaned[i + 1];
        if (TOTAL_LABEL_RE.test(nextLine)) continue;
        const date = parseDisplayDate(nextLine);
        if (date && !seenDates.has(date)) {
          seenDates.add(date);
          payouts.push({ payoutDate: date, amountUsd: usd });
        }
      }
    }

    const enrolled = totalEarnedUsd !== null || payouts.length > 0 || nextPayoutDate !== null;
    const mentionsNotEligible = cleaned.some((l) => NOT_ELIGIBLE_RE.test(l));
    if (!enrolled && !mentionsNotEligible) return null;

    payouts.sort((a, b) => b.payoutDate.localeCompare(a.payoutDate));
    return {
      kind: "rewards",
      capturedAt: now || Date.now(),
      enrolled,
      totalEarnedUsd,
      nextPayoutDate,
      payouts,
    };
  }

  // ---------- 3. 本地数据合并 ----------
  function emptyStudioData() {
    return {
      daily: [],
      followers: { total: null, verified: null },
      rewards: null,
      content: null,
      overviewAt: 0,
      rewardsAt: 0,
      contentAt: 0,
    };
  }

  function mergeStudioData(prev, update) {
    const base = Object.assign(emptyStudioData(), prev && typeof prev === "object" ? prev : {});
    if (!update || typeof update !== "object") return base;

    if (update.kind === "overview") {
      const byDate = new Map();
      for (const r of Array.isArray(base.daily) ? base.daily : []) {
        if (r && r.date) byDate.set(r.date, Object.assign({}, r));
      }
      for (const r of Array.isArray(update.daily) ? update.daily : []) {
        if (!r || !r.date) continue;
        const old = byDate.get(r.date);
        if (!old) {
          byDate.set(r.date, Object.assign({}, r));
        } else {
          byDate.set(r.date, {
            date: r.date,
            impressions: Math.max(old.impressions || 0, r.impressions || 0),
            verifiedImpressions: Math.max(old.verifiedImpressions || 0, r.verifiedImpressions || 0),
            follows: Math.max(old.follows || 0, r.follows || 0),
            unfollows: Math.max(old.unfollows || 0, r.unfollows || 0),
          });
        }
      }
      const sorted = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
      base.daily = sorted.length > MAX_DAILY_ROWS ? sorted.slice(sorted.length - MAX_DAILY_ROWS) : sorted;
      base.followers = {
        total: update.followers && update.followers.total !== null && update.followers.total !== undefined
          ? update.followers.total : (base.followers ? base.followers.total : null),
        verified: update.followers && update.followers.verified !== null && update.followers.verified !== undefined
          ? update.followers.verified : (base.followers ? base.followers.verified : null),
      };
      base.overviewAt = update.capturedAt || Date.now();
    } else if (update.kind === "rewards") {
      const payoutMap = new Map();
      if (base.rewards && Array.isArray(base.rewards.payouts)) {
        for (const p of base.rewards.payouts) if (p && p.payoutDate) payoutMap.set(p.payoutDate, p.amountUsd);
      }
      for (const p of Array.isArray(update.payouts) ? update.payouts : []) {
        if (p && p.payoutDate && typeof p.amountUsd === "number") payoutMap.set(p.payoutDate, p.amountUsd);
      }
      const payouts = Array.from(payoutMap.entries())
        .map(([payoutDate, amountUsd]) => ({ payoutDate, amountUsd }))
        .sort((a, b) => b.payoutDate.localeCompare(a.payoutDate));
      base.rewards = {
        enrolled: !!(update.enrolled || payouts.length > 0),
        totalEarnedUsd: update.totalEarnedUsd !== null && update.totalEarnedUsd !== undefined
          ? update.totalEarnedUsd : (base.rewards ? base.rewards.totalEarnedUsd : null),
        nextPayoutDate: update.nextPayoutDate || (base.rewards ? base.rewards.nextPayoutDate : null),
        payouts,
      };
      base.rewardsAt = update.capturedAt || Date.now();
    } else if (update.kind === "content") {
      base.content = {
        originalCount: update.originalCount || 0,
        replyCount: update.replyCount || 0,
        originalImpressions: update.originalImpressions || 0,
        replyImpressions: update.replyImpressions || 0,
        replyImpressionShare: update.replyImpressionShare ?? null,
      };
      base.contentAt = update.capturedAt || Date.now();
    }
    return base;
  }

  // ---------- 4. 个人 RPM 区间校准与收益预估 ----------
  // X 原创内容奖励每两周发款(多为周五),结算窗口截止于发款日前 1-7 天内最近的周二 UTC 结束(双端含共 14 天)。
  function tuesdayCutoffWindow(payoutDate) {
    const payoutMs = parseUtcDateMs(payoutDate);
    if (payoutMs === null) return null;
    const dow = new Date(payoutMs).getUTCDay();
    let daysBack = (dow - 2 + 7) % 7;
    if (daysBack === 0) daysBack = 7;
    const endMs = payoutMs - daysBack * DAY_MS;
    const startMs = endMs - 13 * DAY_MS;
    return { windowStart: formatUtcDate(startMs), windowEnd: formatUtcDate(endMs) };
  }

  function quantile(sorted, q) {
    if (!sorted.length) return 0;
    if (sorted.length === 1) return sorted[0];
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  function calibrateRevenue(data, now) {
    const ts = now || Date.now();
    const daily = (data && Array.isArray(data.daily)) ? data.daily : [];
    const rewards = (data && data.rewards) || null;
    const payouts = (rewards && Array.isArray(rewards.payouts)) ? rewards.payouts : [];
    const nextPayoutDate = (rewards && rewards.nextPayoutDate) || null;

    const byDate = new Map();
    for (const r of daily) if (r && r.date) byDate.set(r.date, r);

    const sumWindow = (start, end) => {
      const sMs = parseUtcDateMs(start);
      const eMs = parseUtcDateMs(end);
      if (sMs === null || eMs === null) return { coveredDays: 0, verifiedImpressions: 0, totalImpressions: 0 };
      let coveredDays = 0, verifiedImpressions = 0, totalImpressions = 0;
      for (let ms = sMs; ms <= eMs; ms += DAY_MS) {
        const row = byDate.get(formatUtcDate(ms));
        if (!row) continue;
        coveredDays += 1;
        verifiedImpressions += row.verifiedImpressions || 0;
        totalImpressions += row.impressions || 0;
      }
      return { coveredDays, verifiedImpressions, totalImpressions };
    };

    const cycles = [];
    for (const p of payouts) {
      if (!(p && p.amountUsd > 0)) continue;
      const win = tuesdayCutoffWindow(p.payoutDate);
      if (!win) continue;
      const agg = sumWindow(win.windowStart, win.windowEnd);
      if (agg.coveredDays >= MIN_CYCLE_DAYS && agg.verifiedImpressions >= MIN_CYCLE_VERIFIED_VIEWS) {
        const rpmUsd = round2(p.amountUsd / (agg.verifiedImpressions / 1000));
        cycles.push({
          payoutDate: p.payoutDate,
          amountUsd: p.amountUsd,
          windowStart: win.windowStart,
          windowEnd: win.windowEnd,
          coveredDays: agg.coveredDays,
          verifiedImpressions: agg.verifiedImpressions,
          totalImpressions: agg.totalImpressions,
          rpmUsd,
        });
      }
    }
    cycles.sort((a, b) => b.payoutDate.localeCompare(a.payoutDate));

    let rpmLow = null, rpmMedian = null, rpmHigh = null;
    if (cycles.length === 1) {
      const r = cycles[0].rpmUsd;
      rpmMedian = r;
      rpmLow = round2(r * (1 - SINGLE_CYCLE_SPREAD));
      rpmHigh = round2(r * (1 + SINGLE_CYCLE_SPREAD));
    } else if (cycles.length >= 2) {
      const sorted = cycles.map((c) => c.rpmUsd).sort((a, b) => a - b);
      rpmLow = round2(quantile(sorted, 0.25));
      rpmMedian = round2(quantile(sorted, 0.5));
      rpmHigh = round2(quantile(sorted, 0.75));
    }

    const todayUtc = formatUtcDate(ts);
    const todayMs = parseUtcDateMs(todayUtc);
    let curWin = null;
    if (nextPayoutDate) {
      curWin = tuesdayCutoffWindow(nextPayoutDate);
    } else if (payouts.length > 0) {
      const latestDate = payouts.map((p) => p.payoutDate).sort((a, b) => b.localeCompare(a))[0];
      const latestWin = latestDate ? tuesdayCutoffWindow(latestDate) : null;
      const endMs = latestWin ? parseUtcDateMs(latestWin.windowEnd) : null;
      if (endMs !== null) {
        curWin = { windowStart: formatUtcDate(endMs + DAY_MS), windowEnd: formatUtcDate(endMs + 14 * DAY_MS) };
      }
    }
    if (!curWin) {
      curWin = { windowStart: formatUtcDate(todayMs - 13 * DAY_MS), windowEnd: todayUtc };
    }

    const curAgg = sumWindow(curWin.windowStart, curWin.windowEnd);
    const currentVerifiedShare = curAgg.totalImpressions > 0 ? curAgg.verifiedImpressions / curAgg.totalImpressions : null;

    const estimatedLowUsd = rpmLow !== null && curAgg.verifiedImpressions > 0
      ? round2((curAgg.verifiedImpressions / 1000) * rpmLow) : null;
    const estimatedHighUsd = rpmHigh !== null && curAgg.verifiedImpressions > 0
      ? round2((curAgg.verifiedImpressions / 1000) * rpmHigh) : null;

    // 期末节奏推演:当前周期已进行 2-13 天时,按当前日均蓝V曝光外推至第 14 天期末(与已累计金额明确区分)
    const curStartMs = parseUtcDateMs(curWin.windowStart);
    const elapsedDays = curStartMs !== null ? Math.min(14, Math.max(0, Math.floor((todayMs - curStartMs) / DAY_MS) + 1)) : 0;
    const paceDays = Math.max(curAgg.coveredDays, Math.min(elapsedDays, 14));
    let projectedLowUsd = null, projectedHighUsd = null;
    if (estimatedLowUsd !== null && estimatedHighUsd !== null && paceDays >= 2 && paceDays < 14) {
      const mult = 14 / paceDays;
      projectedLowUsd = round2(estimatedLowUsd * mult);
      projectedHighUsd = round2(estimatedHighUsd * mult);
    }

    let daysUntilNextPayout = null;
    if (nextPayoutDate) {
      const nextMs = parseUtcDateMs(nextPayoutDate);
      if (nextMs !== null) daysUntilNextPayout = Math.max(0, Math.round((nextMs - todayMs) / DAY_MS));
    }

    return {
      calibrated: cycles.length > 0,
      sampleCycles: cycles.length,
      rpmLow,
      rpmMedian,
      rpmHigh,
      currentCycleStart: curWin.windowStart,
      currentCycleEnd: curWin.windowEnd,
      currentCoveredDays: curAgg.coveredDays,
      currentVerifiedImpressions: curAgg.verifiedImpressions,
      currentTotalImpressions: curAgg.totalImpressions,
      currentVerifiedShare,
      estimatedLowUsd,
      estimatedHighUsd,
      projectedLowUsd,
      projectedHighUsd,
      daysUntilNextPayout,
      nextPayoutDate,
      totalEarnedUsd: rewards ? rewards.totalEarnedUsd : null,
      enrolled: !!(rewards && rewards.enrolled),
      replyImpressionShare: data && data.content ? data.content.replyImpressionShare : null,
      cycles,
    };
  }

  // ---------- 5. 未开通 / 冲刺账号 90 天达标进度 ----------
  function computeEligibility(data, now) {
    const ts = now || Date.now();
    const daily = (data && Array.isArray(data.daily)) ? data.daily : [];
    const todayMs = parseUtcDateMs(formatUtcDate(ts));
    const start90 = todayMs - 89 * DAY_MS;
    const start14 = todayMs - 13 * DAY_MS;

    let views90d = 0;
    let views14d = 0;
    let days14d = 0;
    for (const r of daily) {
      const ms = parseUtcDateMs(r && r.date);
      if (ms === null || ms > todayMs) continue;
      if (ms >= start90) views90d += r.verifiedImpressions || 0;
      if (ms >= start14) {
        views14d += r.verifiedImpressions || 0;
        days14d += 1;
      }
    }

    const dailyPace14d = days14d > 0 ? Math.round(views14d / days14d) : 0;
    const remaining = Math.max(0, ELIGIBILITY_VIEWS_TARGET - views90d);
    const estimatedDaysToTarget = remaining === 0
      ? 0
      : (dailyPace14d > 0 ? Math.ceil(remaining / dailyPace14d) : null);

    const verifiedFollowers = data && data.followers && data.followers.verified !== null && data.followers.verified !== undefined
      ? data.followers.verified : null;

    return {
      verifiedViews90d: views90d,
      verifiedViewsTarget: ELIGIBILITY_VIEWS_TARGET,
      viewsRatio: Math.min(1, views90d / ELIGIBILITY_VIEWS_TARGET),
      verifiedFollowers,
      verifiedFollowersTarget: ELIGIBILITY_FOLLOWERS_TARGET,
      followersRatio: verifiedFollowers !== null ? Math.min(1, verifiedFollowers / ELIGIBILITY_FOLLOWERS_TARGET) : null,
      dailyPace14d,
      estimatedDaysToTarget,
    };
  }

  const api = {
    MIN_CYCLE_DAYS,
    MIN_CYCLE_VERIFIED_VIEWS,
    SINGLE_CYCLE_SPREAD,
    ELIGIBILITY_VIEWS_TARGET,
    ELIGIBILITY_FOLLOWERS_TARGET,
    parseOverviewBody,
    parseContentBody,
    parseUsd,
    parseDisplayDate,
    parseRewardsLines,
    emptyStudioData,
    mergeStudioData,
    tuesdayCutoffWindow,
    calibrateRevenue,
    computeEligibility,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SnowXStudio = api;
})(typeof window !== "undefined" ? window : globalThis);
