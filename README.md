<div align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="Snow X Assistant Logo" />
  <h1>Snow X Assistant</h1>
  <p><strong>X (Twitter) 零请求推文曝光量、瞬时流速与账号洞察浏览器扩展</strong></p>
  <p>曝光量首位还原 · X 官方公式瞬时流速 &amp; 爆款分 · 8 套明暗自适应主题 · 本地 AI 腔检测 · 可视化高级搜索 · 推文视频下载 · 原生虚拟列表互关清理</p>
  <p>
    <img src="https://img.shields.io/badge/Version-1.0.0-2563eb?style=flat-square" alt="Version 1.0.0" />
    <img src="https://img.shields.io/badge/Manifest-V3-1d9bf0?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Extra%20Requests-0-16a34a?style=flat-square" alt="Extra Requests 0" />
    <img src="https://img.shields.io/badge/Build-None-1e293b?style=flat-square" alt="Build None" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0f172a?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <a href="#宣传视频">宣传视频</a> |
    <a href="#实机界面预览">实机界面预览</a> |
    <a href="#流速算法与-x-官方公式">流速算法与 X 官方公式</a> |
    <a href="#核心功能">核心功能</a> |
    <a href="#安装与更新">安装与更新</a> |
    <a href="#隐私与工作原理">隐私与工作原理</a> |
    <a href="#许可与致谢">许可与致谢</a>
  </p>
</div>

## 宣传视频

<p align="center">
  <img src="docs/images/promo-demo.webp" width="100%" alt="Snow X Assistant v0.9.10 昼夜双极宣传视频动态预览" />
</p>
<p align="center">
  <sub>动态预览（WebP 自动循环） · <a href="docs/images/promo.mp4">观看完整 720p 高清宣传片（含 Gemini Lyria 原创配乐与同调性音效 · promo.mp4）</a></sub>
</p>

> 仅被动读取 X 页面已加载的 SSR 流式脚本与 GraphQL 响应，不向 X 发起任何额外接口请求：**0** 额外 API 请求、**0** 开发者服务器、**0** 统计遥测、**0** 远程配置、**0** 构建混淆（仓库源码即运行代码）。独立开源项目，与 X Corp. 无隶属关系。

---

## 实机界面预览

> 以下全部画面均为 **Snow X Assistant v1.0.0 真实运行环境实拍**（零概念渲染图）。

<table>
  <tr>
    <th width="50%">时间线曝光量、瞬时流速与视频下载</th>
    <th width="50%">悬停详情卡（爆款分 / 互动率 / 账号画像）</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/preview-timeline-light.png" width="100%" alt="Snow X Assistant 时间线曝光量、瞬时流速与视频下载实拍" />
      <p>标签首位最高优先级还原 <strong>推文曝光量</strong>，紧随 5 格紧凑热度条与 <strong>瞬时流速</strong>（对比可见：发布 3 小时 1.21 万曝光自动标为 <code>🚀 3.1k/h</code>，而发布 19 小时 1.02 万曝光已自然衰减为灰色 <code>208/h</code>），视频推文操作栏自带直链下载按钮。</p>
    </td>
    <td>
      <img src="docs/images/preview-hovercard.png" width="100%" alt="Snow X Assistant 悬停详情卡实拍" />
      <p>悬停任意标签即弹出完整诊断卡：集中展示互关状态、粉丝 / 关注 / 关粉比、内容方向、加权互动率、实时流速与档位、<strong>0–100 爆款综合分</strong>、赞转评藏全量明细及精确发布时间。</p>
    </td>
  </tr>
  <tr>
    <th>八套标签主题 × 浅/深色双模对照</th>
    <th>五页签设置弹窗（浅色标签 / 深色主题预览）</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/preview-themes.png" width="100%" alt="Snow X Assistant 八套标签主题浅色与深色实拍对照" />
      <p>内置 <strong>信号灯、徽章、贴纸、终端、热度条（默认）、霓虹、原生文字、极光</strong> 八套不同结构与排版语言的主题，全量适配浅色 / 暗淡 / 纯黑背景及中英文界面。</p>
    </td>
    <td>
      <img src="docs/images/preview-popup.png" width="100%" alt="Snow X Assistant 设置弹窗浅色与深色实拍" />
      <p>按「标签 / 主题 / 下载 / 互关清理 / 通用」清晰分区，支持顶部实时标签预览、自定义三档流速阈值、独立功能开关与浅/深背景对比，所有改动即时生效无需刷新页面。</p>
    </td>
  </tr>
  <tr>
    <th>可视化高级搜索筛选面板（<code>Ctrl+Shift+F</code>）</th>
    <th>原生虚拟列表互关清理工具栏</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/preview-search.png" width="100%" alt="Snow X Assistant 可视化高级搜索筛选面板实拍" />
      <p>在 X 搜索框旁一键呼出（或按 <code>Ctrl+Shift+F</code>），无需背诵搜索语法即可可视化组合关键词、精确短语、排除词、账号、时间范围、最少赞转评与媒体类型，并支持本地历史与收藏。</p>
    </td>
    <td>
      <img src="docs/images/preview-mutual.png" width="100%" alt="Snow X Assistant 互关清理工具栏与原生用户行实拍" />
      <p>原生适配新版 X <code>ul &gt; li[data-index]</code> 虚拟关注列表，100% 保留原生用户行样式与向下滚动自动加载；仅通过纯 CSS <code>1px</code> 同步折叠互关行，彻底杜绝拉到底部闪烁与请求限频，并强制每小时 50 人安全上限。</p>
    </td>
  </tr>
</table>

---

## 流速算法与 X 官方公式

市面上大多数 X 插件计算流速的做法是粗暴的 **「历史平均速度 = 总浏览量 ÷ 发布小时数」**——一条 24 小时前发出的旧爆款即使现在已经完全停涨，依然会长期显示极高流速，与真正**正在起飞的新帖**混为一谈。

Snow X Assistant 的核心指标直接参考了 X 开源推荐算法仓库 **[`xai-org/x-algorithm`](https://github.com/xai-org/x-algorithm)**（`home-mixer/util/popular_posts.rs` 与 `params/param.rs`），将算法公式完整落地到纯前端本地计算（实现见 [`lib/parse.js`](lib/parse.js)）：

### 1. X 热门池 8 小时半衰期衰减饱和模型

X 热门帖子候选池采用 **8 小时半衰期指数饱和曲线** 描述推文的自然生命周期：

$$V(t) = A \cdot \left(1 - e^{-\lambda t}\right), \qquad \lambda = \frac{\ln 2}{8} \approx 0.08664\text{ h}^{-1}$$

基于该曲线，Snow X Assistant 采用**分段瞬时流速公式**（`velocityOf`）：

- **发布 $\le 2$ 小时（起飞窗口期）**：使用线性平均速度，**不压制刚起飞的新帖**，同时设置 `0.1h`（6 分钟）时间下限防止刚发几秒的帖子数值爆炸：

$$v(t) = \frac{\text{views}}{\max(t,\, 0.1)} \qquad (t \le 2\text{h})$$

- **发布 $> 2$ 小时（衰减期）**：先由累计浏览量反推整条生命周期的饱和总量 $A = \dfrac{\text{views}}{1 - e^{-\lambda \max(t,\, 0.5)}}$，再对时间求导计算**此刻的瞬时增速 $V'(t)$**：

$$v(t) = V'(t) = \frac{\text{views}}{1 - e^{-\lambda \max(t,\, 0.5)}} \cdot \lambda e^{-\lambda t} \qquad (t > 2\text{h})$$

**不同帖龄下「瞬时流速」相对传统「总浏览 ÷ 小时数」的衰减倍率：**

| 推文已发布时长 $t$ | 相对传统平均速度的比例 | 实际阅读效果 |
| :---: | :---: | :--- |
| `0.5h – 2h` | **100%** | 保护刚起飞的新帖，第一时间点亮 🚀 |
| `4h` | **~83%** | 仍处于热传播期，保持高敏锐度 |
| `8h`（1 个半衰期） | **~69%** | 温和回落，开始区分后劲与熄火 |
| `12h` | **~57%** | 半天前的旧帖不再霸占热榜视觉焦点 |
| `24h`（3 个半衰期） | **~30%** | 昨日爆款自然降温，把注意力留给当下正在起飞的帖子 |

### 2. 三项 X 官方同款推荐指标（悬停卡 & 爆款分）

除时间线瞬时流速外，悬停详情卡同时基于 X 推荐权重实时算出三项深度指标：

1. **预计 24 小时浏览量（`projectedViews24h`）**：采用 X 热门候选池同款饱和外推公式（发布满 24h 后直接返回实际浏览量）：

$$\widehat{V}_{24} = \text{views} \cdot \frac{1 - e^{-24\lambda}}{1 - e^{-\lambda \max(t,\, 0.5)}} \qquad (t < 24\text{h})$$

2. **动作加权互动率（`weightedEngagementOf`）**：参考 X 推荐排序对不同互动动作的权重差异，深度互动（回复、引用、收藏）权重远高于随手点赞：

$$\text{WER} = \frac{0.66 \times \text{点赞} + 1 \times \text{转发} + 5 \times \text{回复} + 5 \times \text{引用} + 2 \times \text{收藏}}{\text{浏览量}}$$

3. **破圈系数与 0–100 爆款综合分（`breakoutRatioOf` / `viralScore`）**：
   - **破圈系数** $= \dfrac{\text{views}}{\max(\text{followers},\, 500)}$，衡量帖子突破作者原有粉丝圈层的能力（`10×` 粉丝即满分，小号爆文加权显著）；
   - **爆款综合分（0–100）**：有粉丝数时按 **预计 24h 浏览（45 分，1k–100w 对数刻度）+ X 加权互动率（35 分）+ 破圈系数（20 分）** 合成；粉丝数未知时按 **55 / 45** 权重合成。

### 3. Snow X Assistant vs 普通插件

| 维度 | Snow X Assistant | 普通 X 流速插件 |
| :--- | :--- | :--- |
| **流速模型** | **X 官方 8h 半衰期衰减导数**（2h 内线性不压新帖，2h 后瞬时导数自然降温） | 简单 `views / hours` 历史均值，老爆款长期虚高 |
| **数据获取与延迟** | 首屏 **Relay SSR（兼容 `kind:0` 与 `Result.Ok`）+ 页面自带 GraphQL**，下一帧 `rAF` 直出，**0 额外请求** | 额外轮询接口或仅刮 DOM 文本，延迟高且易触发限频 |
| **发布时间精度** | 支持从推文 **Snowflake ID 还原精确毫秒级时间戳** | 依赖页面「3小时 / 1天」粗略文本，误差大 |
| **数值稳定性** | 取消易跳变的跨接口缓存差分；`1k–9.9k` 向下取整防四舍五入跨档误判 | 列表页缓存与详情页实时值做差分，常出现虚假峰值 |
| **曝光量展示** | 新版 X 隐藏曝光后仍以**最高优先级首位还原**，紧凑排版永不挤碎作者名 | 仅依赖 X 原生底栏或易挤占/截断作者昵称 |

**流速四档视觉分级（三档阈值均可在弹窗自定义，支持按圈子体量微调）：**

| 档位 | 默认阈值（浏览/小时） | 视觉表现 |
| :---: | :---: | :--- |
| 普通 | `< 1,000` | 灰色数字，无火箭图标 |
| 升温 | `≥ 1,000` | 🚀 第一档高亮 |
| 热门 | `≥ 5,000` | 🚀 第二档增强高亮 + 光晕 |
| 爆款 | `≥ 10,000` | 🚀 第三档最强高亮 + 呼吸/增强光晕 |

---

## 核心功能

- **最高优先级曝光量还原 & 智能防挤碎排版**：针对新版 X 时间线隐藏曝光量的问题，直接从页面已有数据在标签最首位（流速之前）还原曝光数；自动紧凑布局在空间紧张时按 **曝光量 > 流速 > 粉丝数** 优先级收起末尾标签，结合 `ResizeObserver` 与短名保护机制确保作者昵称与引用推文头部完整不被挤碎。
- **八套结构化标签主题（浅/深双色 + 中/英双语）**：包含 **热度条（默认）、信号灯、徽章、贴纸、终端、霓虹、原生文字、极光** 八套差异化视觉主题，同时作用于曝光量、流速、AI 标签、账号标签与悬停详情卡，自动同步 X 的浅色 / 暗淡 / 纯黑背景。
- **本地 AI 文本检测（中英文双规则）**：启发式识别中英文 AI 高频套话、回复腔、排版套路与引流腔（自动剔除引号与书名号内引用文本，口语表达自动降权），给出 `0%–100%` 评分与命中明细。完全本地计算、默认关闭，按需在弹窗开启。
- **账号标签与自定义内容方向**：展示粉丝量级圆点（千/万/十万/百万）、关注/粉丝比、内容方向（根据简介与刷到过的推文自动识别 AI编程 / 智能体 / AI视频 / 出海变现等，支持 `名称=词1,词2` 自定义词典），以及互关、未回关、大V、高互动、低活跃、新号、老号、疑似互粉号等独立开关标签。
- **可视化高级搜索筛选（`Ctrl+Shift+F`）**：无需记忆 X 搜索语法，可视化拼接精确短语、排除词、OR、标签、指定作者/回复对象、时间范围、最少赞转评、媒体类型与语言地区，内置本地历史与收藏。
- **推文视频直链下载**：视频/GIF 推文操作栏自带下载图标一键保存最高清 mp4；弹窗支持粘贴推文链接自选清晰度与码率（优先复用页面缓存零请求，缺失时才走无 Cookie 的公开嵌入接口 `cdn.syndication.twimg.com`）。
- **原生虚拟列表互关清理**：仅在自己的 `/following` 页面生效，100% 保留新版 X 原生用户行与自动滚动加载；采用纯 CSS `1px` 同步折叠互关行避免虚拟列表闪烁与限频；支持跨视口自动滚回批量取关、1–5 秒可调真人随机抖动间隔、二次确认、随时中断及跨标签页共享的 **每小时 50 人安全上限**。

---

## 安装与更新

> 支持 **Chrome** 及 **Edge / Brave / Arc / ego-lite** 等 Chromium 内核浏览器（Manifest V3，无构建步骤）。

### 方式一：下载 Release 压缩包（推荐）

1. 前往 [GitHub Releases](https://github.com/Andrew-liu/snow-x-assistant/releases) 下载最新版 `snow-x-assistant-vX.Y.Z.zip` 并解压到本地固定目录。
2. 浏览器地址栏打开 `chrome://extensions`，开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择解压后的目录（包含 `manifest.json` 的那一层）。
4. 打开或刷新 [x.com](https://x.com) 即可生效；互关清理请进入 `x.com/<你的用户名>/following`。

### 方式二：克隆源码安装（开发者）

```bash
git clone https://github.com/Andrew-liu/snow-x-assistant.git
```

在 `chrome://extensions` 中直接加载仓库根目录即可。更新版本时 `git pull` 或覆盖目录内容，再点击扩展卡片上的 **刷新** 按钮即可生效。

> [!IMPORTANT]
> 开发者模式加载后请勿删除或移动扩展目录，否则扩展会失效。

---

## 隐私与工作原理

Snow X Assistant 的设计底线是：**不让你的数据离开浏览器**。

| 维度 | 说明 |
| :--- | :--- |
| **网络请求** | 标签与曝光量/流速功能**零额外网络请求**，完全复用 X 页面已加载的 SSR 与 GraphQL 数据。唯一例外是视频下载：仅当页面缓存缺失时，向 X 公开嵌入接口 `cdn.syndication.twimg.com` 发起不带 Cookie 的解析请求，并从 `video.twimg.com` 下载你点击的视频。 |
| **权限最小化** | 仅申请 `storage`（保存偏好设置与近 1 小时取关时间戳）与 `downloads`（保存视频至 `SnowX/`）；`host_permissions` 仅限 `x.com`、`twitter.com` 与 `cdn.syndication.twimg.com`。 |
| **本地存储** | 不记录浏览历史、不上传账号数据、无统计遥测、无远程配置、无外部 CDN 依赖。 |
| **完全可审计** | 无打包构建、无压缩混淆，浏览器运行的即仓库中的原生源码。 |

### 数据流架构

```mermaid
flowchart LR
  X["x.com 页面<br/>GraphQL 响应"] -->|"clone 副本, 原响应不变"| I["inject.js<br/>页面主世界"]
  I -->|postMessage| C["content.js<br/>内容脚本"]
  H["X 首屏 SSR 流式数据<br/>Relay kind:0 / Result.Ok"] -->|只读解析 JSON| C
  D["页面已渲染数字 &amp; Snowflake ID"] -.->|精确兜底| C
  C --> P["lib/parse.js<br/>X 衰减流速 · 爆款分 · 标签规则"]
  C --> A["lib/aitext.js<br/>中英文 AI 文本检测"]
  P --> B["lib/badge.js<br/>8 套主题标签与悬停卡"]
  A --> B
  F["following.js"] -->|"模拟真人节奏点击 X 原生按钮"| X
  SF["search.js"] -->|"前端拼接高级搜索语法"| X
  S["popup 设置弹窗"] <-->|chrome.storage.local| C
```

### 目录结构与本地测试

```text
snow-x-assistant/
├── manifest.json       # MV3 清单（storage + downloads 最小权限）
├── background.js       # 后台：解析粘贴的视频链接、调用 chrome.downloads
├── inject.js           # 页面主世界：无侵入克隆 X 自身 GraphQL 响应
├── content.js          # 内容脚本：SSR/GraphQL 缓存、rAF 渲染、排版保护与悬停卡
├── content.css         # 八套标签主题、明暗变量与悬停详情卡样式
├── following.js        # 新版虚拟列表互关清理工具栏与安全取关队列
├── search.js           # 高级搜索可视化筛选面板（Ctrl+Shift+F）
├── lib/
│   ├── parse.js        # 纯函数：数据解析、X 8h 衰减流速、爆款分、账号标签规则
│   ├── aitext.js       # 纯函数：中英文 AI 文本启发式规则与打分
│   ├── badge.js        # 标签与悬停卡 DOM 构建（页面与弹窗共用）
│   ├── common.js       # 设置读写、明暗模式与语言同步
│   └── i18n.js         # 简体中文 / English 双语词表
├── popup.html/js/css   # 五页签设置弹窗
└── tests/              # node:test 单元测试（72 项用例）
```

```bash
# 运行全部单元测试（零外部依赖，Node.js 内置 test runner）
node --test tests/*.test.js
```

### 常见问题

<details>
<summary><b>为什么流速和其他插件算出来的数字不一样？</b></summary>
<br>
大多数插件直接用「总曝光量 ÷ 发布小时数」算历史平均流速，导致发了 24 小时但已经停涨的老爆款依然显示很高的流速。Snow X Assistant 参考 X 开源推荐算法 <code>xai-org/x-algorithm</code> 采用 <b>8 小时半衰期衰减模型</b>：2 小时内按平均速度算（不压制新帖），超过 2 小时按衰减导数推算此刻瞬时增速（越老的帖子自然衰减越明显），同时用 Snowflake ID 还原毫秒级发布时间并取消易跳变的跨接口缓存差分，更能真实反映「现在是不是还在起飞」。
</details>

<details>
<summary><b>会不会触发 X 限频或导致账号受限？</b></summary>
<br>
时间线曝光量、流速、AI 检测、账号标签与高级搜索功能完全只读且 <b>0 额外请求</b>，不会对账号造成任何影响。互关清理会执行真实取关操作，插件已内置随机抖动间隔与每小时 50 人硬上限，仍建议保持默认节奏并分批进行。
</details>

<details>
<summary><b>为什么有些推文暂时没有标签，或 AI 检测标出了正常长文？</b></summary>
<br>
插件只读取 X 已经下发给页面的数据，部分广告卡片或尚未回包的延迟卡片会等待页面有数据后再补齐。AI 检测为本地启发式写法规则（非模型判定），认真写的教程、公文或结构化长文也可能命中，建议以 <code>75%</code> 以上作为高参考线，不需要时可在弹窗一键关闭。
</details>

<details>
<summary><b>视频下载支持哪些内容？是否合规？</b></summary>
<br>
支持时间线普通推文与引用推文中的 mp4 视频及 GIF，自动保存至浏览器下载目录的 <code>SnowX/</code> 文件夹。受保护账号、已删除或需登录才可见的推文无法通过粘贴链接解析。视频版权归原作者所有，请仅限个人学习保存，遵守 X 服务条款及当地法规。
</details>

---

## 许可与致谢

本项目采用 **[MIT](LICENSE)** 开源协议，为独立开源作品，与 X Corp. 无任何隶属关系。账号质量标签与 AI 腔指数仅作阅读辅助参考，使用互关清理及视频下载功能产生的后果由使用者自行承担。

感谢以下开源项目的启发与参考：

- **[xai-org/x-algorithm](https://github.com/xai-org/x-algorithm)** — `popular_posts.rs` 8 小时半衰期衰减饱和曲线与推荐互动权重设计参考。
- **[yaohongan/x-follower-lens](https://github.com/yaohongan/x-follower-lens)** — 账号粉丝量级质量标签与基于简介/推文的「内容方向」识别思路。
- **[fengdu2077/x-search-filters](https://github.com/fengdu2077/x-search-filters)** — X 高级搜索操作符的可视化筛选面板设计与查询构建思路。

<div align="center">
  <br />
  <sub>为在 X 上认真阅读与创作的人而做。</sub>
</div>
