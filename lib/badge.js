// 统一标签的 DOM 构建,内容脚本和弹窗预览共用,保证两边长得一模一样。
// 视觉由 data-sxa-skin 主题决定(样式在 content.css),结构对所有主题一致。
(function (root) {
  "use strict";
  const P = root.SnowXParse;
  const I = root.SnowXI18n;
  const tr = (k, v) => (I ? I.t(k, v) : k);
  const lang = () => (I ? I.lang() : "zh");

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  // X 原生风格 4 柱曝光量图标
  function viewsIcon() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "sxa-vw-ic");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M8.75 21V3h2v18h-2zM18 21V8.5h2V21h-2zM4 21l.004-10h2L6 21H4zm9.248 0v-7h2v7h-2z");
    svg.append(path);
    return svg;
  }

  // 档位图标:普通档不加图标,升温 / 热门 / 爆款三档统一前置 🚀(亮度由主题样式区分)
  // 返回 null 表示该档不显示图标
  function icon(level, big) {
    if (!(level > 0)) return null;
    const n = el("span", "sxa-rk" + (big ? " big" : ""), P.ROCKET);
    n.setAttribute("aria-hidden", "true");
    return n;
  }

  const LEVEL_NAMES = P.LEVEL_NAMES;

  const levelName = (lv) => tr("lv." + lv);
  const aiLevelName = (lv) => tr("ai.lv." + lv);
  const domainName = (d) => (!d ? "" : d.key && !d.key.startsWith("custom") && I ? I.t("dom." + d.key) : d.name || "");

  // opts: { user, stat, domScores, tweet, ai, settings, now, compact }
  // 曝光量受 showViews 控制(最高优先级,排在最前),流速受 showVelocity、AI 检测受 showAiText、账号部分受 tagsEnabled 控制。返回 { wrap, list } 或 null
  function build(opts) {
    const { stat, tweet, settings: s, compact } = opts;
    const u = s.tagsEnabled ? opts.user : null;
    const now = opts.now || Date.now();
    const doms = u && s.tags && s.tags.domain ? P.pickDomains(u.bio, opts.domScores, s.customDomains) : [];
    const list = u ? P.tags(u, stat, now, s, { domain: doms[0] || null }) : [];
    const wrap = el("span", "sxa-badge");
    wrap.dataset.sxaSkin = s.skin || "signal";
    const L = lang();

    if (tweet && s.showViews && s.viewsPlacement !== "actionBar" && tweet.views > 0) {
      const p = el("span", "sxa-p sxa-vw");
      p.title = tr("b.views", { n: Math.round(tweet.views).toLocaleString() });
      p.append(viewsIcon(), el("b", "sxa-n", P.fmt(Math.round(tweet.views), L)));
      wrap.append(p);
    }

    if (tweet && s.showVelocity) {
      const v = P.velocityOf(tweet, now);
      if (v !== null) {
        const shown = Math.round(v);
        const lv = P.velocityLevel(shown, s);
        const p = el("span", "sxa-p sxa-v");
        p.dataset.lv = String(lv);
        p.title = tr("b.vel", { n: shown.toLocaleString(), lv: levelName(lv) });
        const ic = icon(lv);
        if (ic) p.append(ic);
        p.append(el("b", "sxa-n", P.fmtVel(shown, L)), el("span", "sxa-u", "/h"));
        wrap.append(p);
      }
    }

    // AI 检测:分数 > 0 时在标签行显示 1-100%;0 分或正文太短(ai.short)直接隐藏
    if (opts.ai && s.showAiText && !opts.ai.short && opts.ai.score > 0) {
      const A = root.SnowXAiText;
      const sc = opts.ai.score;
      const lv = A ? A.levelOf(sc) : sc >= 75 ? 2 : sc >= 40 ? 1 : 0;
      const p = el("span", "sxa-p sxa-ai");
      p.dataset.lv = String(lv);
      const top = (opts.ai.hits || []).slice(0, 3).map((h) => (I ? I.ruleLabel(h.id, h.label) : h.label)).join(tr("sep"));
      p.title = tr("b.ai", { s: sc, lv: aiLevelName(lv) }) + (top ? " · " + top : "");
      p.append(el("span", "sxa-u", "AI"), el("b", "sxa-n", sc + "%"));
      wrap.append(p);
    }

    if (u && s.showFollowers) {
      const p = el("span", "sxa-p sxa-f");
      if (s.tierColors) p.dataset.tier = String(P.tier(u.followers));
      p.title = tr("b.followers", { n: u.followers.toLocaleString() });
      p.append(el("i", "sxa-dot"), el("b", "sxa-n", P.fmt(u.followers, L)), el("span", "sxa-u", tr("b.fUnit")));
      wrap.append(p);
    }

    if (u && s.showRatio) {
      const p = el("span", "sxa-p sxa-r");
      p.title = tr("b.ratio");
      p.append(el("span", "sxa-u", tr("b.rUnit")), el("b", "sxa-n", P.fmtFollowingRatio(P.followingRatioOf(u))));
      wrap.append(p);
    }

    if (!compact) {
      for (const t of list.slice(0, s.maxTags)) {
        const isCustomDom = !!(t.dom && t.dom.startsWith("custom"));
        const text = isCustomDom ? t.text : I ? I.t(t.dom ? "dom." + t.dom : "tag." + (t.tid || t.key)) : t.text;
        const tagEl = el("span", "sxa-p sxa-tag " + (t.cls || "n"), text);
        if (t.dom) {
          tagEl.dataset.dom = t.dom;
          if (isCustomDom) {
            let h = 0;
            for (const ch of t.text) h = (h * 31 + ch.charCodeAt(0)) % 360;
            tagEl.style.setProperty("--sxa-dom", `hsl(${h}, 62%, 42%)`);
          }
        }
        wrap.append(tagEl);
      }
    }

    if (!wrap.childElementCount) return null;
    return { wrap, list, doms };
  }

  // 自动布局只看整行和作者文字。头像上的角标即使溢出,收起标签也腾不出头像内部的空间。
  // 引用推文的作者名不在 <a> 内,且极窄时会被 flex 压成 clientWidth === 0,因此直接查所有 [dir="auto"]/[dir="ltr"]。
  function trimAll(checks) {
    let active = checks.filter(({ badge }) => badge.childElementCount > 1).map(({ row, badge }) => ({
      row,
      badge,
      text: Array.from(row.querySelectorAll('[dir="auto"], [dir="ltr"]')).filter((n) => !(badge.contains && badge.contains(n))),
    }));
    const tooWide = (n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1;
    // 作者显示名被压扁(clientWidth === 0 或不足 48px 且被截断)时视同整行溢出,继续收起直到显示名完整或达到可读宽度
    const isHandle = (n) => String(n.textContent || "").trim().startsWith("@");
    const nameCrushed = (n) =>
      !isHandle(n) && n.scrollWidth > 1 && n.scrollHeight > 0 &&
      (n.clientWidth === 0 || (n.clientWidth < 48 && n.scrollWidth > n.clientWidth + 1));
    // 作者显示名或 @用户名被挤压/压成 0 宽/折行时收起次要标签(优先保留曝光量、流速和粉丝数)。
    const clipped = (n) =>
      tooWide(n) ||
      (n.clientWidth === 0 && n.scrollWidth > 1 && n.scrollHeight > 0) ||
      (n.clientWidth > 0 && n.clientWidth < 64 && n.clientHeight > 0 && n.scrollHeight > n.clientHeight + 1);
    while (active.length) {
      const drop = active.filter(({ row, badge, text }) => {
        if (tooWide(row) || text.some(nameCrushed)) return true;
        if (!text.some(clipped)) return false;
        const last = badge.lastElementChild.classList;
        return !last.contains("sxa-f") && !last.contains("sxa-v") && !last.contains("sxa-vw");
      });
      for (const { badge } of drop) badge.lastElementChild.remove();
      active = drop.filter(({ badge }) => badge.childElementCount > 1);
    }
  }

  root.SnowXBadge = { build, trimAll, icon, el, LEVEL_NAMES, levelName, aiLevelName, domainName };
})(typeof window !== "undefined" ? window : globalThis);
