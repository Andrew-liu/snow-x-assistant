<div align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="Snow X Assistant Logo" />
  <h1>Snow X Assistant</h1>
  <p><strong>X (Twitter) 零请求推文曝光量、瞬时流速与账号洞察浏览器扩展</strong></p>
  <p>曝光量首位 / 原操作栏还原 · X 官方公式瞬时流速 &amp; 爆款分 · 创作者收益个人 RPM 校准 · X 长文 Markdown 一键导入 · 8 套明暗自适应主题 · 本地 AI 腔检测 · 可视化高级搜索 · 视频下载 · 原生虚拟列表互关清理</p>
  <p>
    <a href="https://chromewebstore.google.com/detail/snow-x-assistant/enehhepkjokjdkmehgjdalkmpdpgefjo?hl=zh-CN"><img src="https://img.shields.io/badge/Chrome%20Web%20Store-Install-1a73e8?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Web Store" /></a>
    <img src="https://img.shields.io/badge/Version-1.1.5-2563eb?style=flat-square" alt="Version 1.1.5" />
    <img src="https://img.shields.io/badge/Manifest-V3-1d9bf0?style=flat-square" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Extra%20Requests-0-16a34a?style=flat-square" alt="Extra Requests 0" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-0f172a?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <a href="#安装与更新">立即安装</a> |
    <a href="#宣传视频">宣传视频</a> |
    <a href="#实机界面预览">实机界面预览</a> |
    <a href="#流速算法与-x-官方公式">流速算法与 X 官方公式</a> |
    <a href="#核心功能">核心功能</a> |
    <a href="#隐私与工作原理">隐私与架构</a> |
    <a href="#许可与致谢">许可与致谢</a>
  </p>
</div>

## 宣传视频

<p align="center">
  <img src="docs/images/promo-demo.webp" width="100%" alt="Snow X Assistant v1.0.0 昼夜双极宣传视频" />
</p>
<p align="center">
  <sub><a href="docs/images/promo.mp4">观看完整 720p 高清宣传片（含 Gemini Lyria 原创配乐 · promo.mp4）</a></sub>
</p>

> 仅被动读取 X 页面已加载的 SSR 流式脚本与 GraphQL 响应：**0** 额外 API 请求、**0** 开发者服务器、**0** 统计遥测、**0** 构建混淆（仓库源码即运行代码）。独立开源项目，与 X Corp. 无隶属关系。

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
      <p>首位最高优先级还原 <strong>曝光量</strong>，紧随热度条与 <strong>瞬时流速</strong>（3h 1.21 万标为 <code>🚀 3.1k/h</code>，19h 1.02 万自然衰减为 <code>208/h</code>），视频推文自带下载按钮。</p>
    </td>
    <td>
      <img src="docs/images/preview-hovercard.png" width="100%" alt="Snow X Assistant 悬停详情卡实拍" />
      <p>悬停任意标签即显诊断卡：互关状态、粉丝与关粉比、内容方向、加权互动率、实时流速、<strong>0–100 爆款综合分</strong>及赞转评藏全量明细。</p>
    </td>
  </tr>
  <tr>
    <th>八套标签主题 × 浅/深色双模对照</th>
    <th>五页签设置弹窗（浅色标签 / 深色主题预览）</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/preview-themes.png" width="100%" alt="Snow X Assistant 八套标签主题浅色与深色实拍对照" />
      <p>内置 <strong>信号灯、徽章、贴纸、终端、热度条（默认）、霓虹、原生文字、极光</strong> 8 套主题，自动适配浅色 / 暗淡 / 纯黑背景及中英文界面。</p>
    </td>
    <td>
      <img src="docs/images/preview-popup.png" width="100%" alt="Snow X Assistant 设置弹窗浅色与深色实拍" />
      <p>按「标签 / 主题 / 下载 / 互关清理 / 通用」分区，支持实时预览、自定义三档流速阈值与各项独立开关，改动即时生效无需刷新。</p>
    </td>
  </tr>
  <tr>
    <th>可视化高级搜索筛选面板（<code>Ctrl+Shift+F</code>）</th>
    <th>原生虚拟列表互关清理工具栏</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/preview-search.png" width="100%" alt="Snow X Assistant 可视化高级搜索筛选面板实拍" />
      <p>无需背诵搜索语法，一键组合精确短语、排除词、账号、时间范围、最少赞转评与媒体类型，支持本地历史与收藏。</p>
    </td>
    <td>
      <img src="docs/images/preview-mutual.png" width="100%" alt="Snow X Assistant 互关清理工具栏与原生用户行实拍" />
      <p>100% 保留新版 X 虚拟关注列表样式与自动滚动加载；纯 CSS <code>1px</code> 折叠互关行杜绝闪烁与限频，强制每小时 50 人安全上限。</p>
    </td>
  </tr>
</table>

---

## 流速算法与 X 官方公式

常见插件大多用 **「历史均速 = 总浏览 ÷ 发布小时数」**，导致发了 24 小时且早已停涨的老爆款依然显示极高流速，与真正**正在起飞的新帖**混为一谈。

Snow X Assistant 参考 X 开源推荐算法 **[`xai-org/x-algorithm`](https://github.com/xai-org/x-algorithm)**（`home-mixer/util/popular_posts.rs` 与 `params/param.rs`），将官方衰减与权重公式完整落地到本地计算（实现见 [`lib/parse.js`](lib/parse.js)）：

### 1. X 热门池 8 小时半衰期衰减饱和模型

X 热门候选池采用 **8 小时半衰期指数饱和曲线** 刻画推文生命周期：

$$V(t) = A \cdot \left(1 - e^{-\lambda t}\right), \qquad \lambda = \frac{\ln 2}{8} \approx 0.08664\text{ h}^{-1}$$

基于该曲线，Snow X Assistant 采用**分段瞬时流速公式**（`velocityOf`）：

- **发布 $\le 2$ 小时（起飞窗口期）**：采用线性均速，不压制刚起飞的新帖（`0.1h` 下限防瞬时毛刺）：

$$v(t) = \frac{\text{views}}{\max(t,\, 0.1)} \qquad (t \le 2\text{h})$$

- **发布 $> 2$ 小时（衰减期）**：反推生命周期饱和总量 $A$ 后求导，计算**此刻瞬时增速 $V'(t)$**：

$$v(t) = V'(t) = \frac{\text{views}}{1 - e^{-\lambda \max(t,\, 0.5)}} \cdot \lambda e^{-\lambda t} \qquad (t > 2\text{h})$$

| 帖龄 $t$ | 相对传统 `views/t` 的比例 | 阅读效果 |
| :---: | :---: | :--- |
| `0.5h – 2h` | **100%** | 保护刚起飞的新帖，第一时间点亮 🚀 |
| `4h` / `8h` | **~83%** / **~69%** | 温和回落，开始区分后劲与熄火 |
| `12h` / `24h` | **~57%** / **~30%** | 昨日旧爆款自然降温，聚焦当下正在起飞的帖子 |

### 2. 三项 X 官方同款推荐指标（悬停卡 & 爆款分）

1. **预计 24 小时浏览量（`projectedViews24h`）**：对标 X 热门候选池饱和外推公式（满 24h 后返回实际值）：

$$\widehat{V}_{24} = \text{views} \cdot \frac{1 - e^{-24\lambda}}{1 - e^{-\lambda \max(t,\, 0.5)}} \qquad (t < 24\text{h})$$

2. **动作加权互动率（`weightedEngagementOf`）**：对标 X 推荐权重，深度互动权重远高于随手点赞：

$$\text{WER} = \frac{0.66 \times \text{赞} + 1 \times \text{转} + 5 \times \text{评} + 5 \times \text{引用} + 2 \times \text{藏}}{\text{浏览量}}$$

3. **破圈系数 & 0–100 爆款综合分（`viralScore`）**：破圈系数 $= \dfrac{\text{views}}{\max(\text{followers},\, 500)}$（`10×` 粉丝满分）；综合分由 **预计 24h 浏览（45 分，1k–100w 对数刻度）+ 加权互动率（35 分）+ 破圈系数（20 分）** 合成（粉丝未知时按 55 / 45 合成）。

### 3. Snow X Assistant vs 普通插件

| 维度 | Snow X Assistant | 普通 X 流速插件 |
| :--- | :--- | :--- |
| **流速模型** | **X 官方 8h 半衰期瞬时导数**（新帖不压、老爆款自然降温） | 粗暴 `views / hours` 均值，旧爆款长期虚高 |
| **数据与延迟** | 首屏 **Relay SSR + 页面自带 GraphQL**，`rAF` 下一帧直出，**0 额外请求** | 额外轮询接口或刮 DOM，延迟高且易限频 |
| **时间精度** | 从 **Snowflake ID 还原精确毫秒级发布时间** | 依赖页面「3小时 / 1天」粗略文本 |
| **数值稳定** | 取消易跳变的跨接口缓存差分；`1k–9.9k` 向下取整防跨档误判 | 列表/详情缓存差分易出虚假峰值 |
| **曝光排版** | 首位还原曝光量，空间不足时优先保护作者昵称与引用帖头部 | 易挤占截断作者名或依赖已隐藏的原底栏 |

> 默认四档流速：**普通**（`< 1,000` 灰字） · **🚀 升温**（`≥ 1,000`） · **🚀 热门**（`≥ 5,000`） · **🚀 爆款**（`≥ 10,000`），三档阈值均可在弹窗自定义。

---

## 核心功能

- **曝光量双位置还原 & 防挤碎排版**：默认在推文最首位以标签还原曝光量，也支持切换至新版 X 推文底部原操作栏（点赞与收藏之间，像素级同步原生互动按钮字体与样式，老版 X 自动避让不重叠）；自动布局按 `曝光量 > 流速 > 粉丝数` 收起末尾标签，结合 `ResizeObserver` 与 `48px` 短名保护确保作者昵称与引用帖完整显示。
- **创作者收益预估与个人 RPM 校准**：弹窗「收益」页签零额外请求被动读取 X 创作者后台概览页、内容页与原创内容奖励页，拒绝猜测固定单价；按 14 天周二 UTC 截止窗口对齐本人历史实发与蓝V认证曝光，反推个人 RPM 区间（单期按 `±15%`，多期取 P25–P75 四分位距），输出当期已计预估、按日均推演期末、回复曝光水分提醒与逐期明细；未开通收益时展示 90 天 50 万蓝V曝光 + 500 蓝V粉丝达标冲刺进度，并在后台顶部附带紧凑校准条。
- **X 长文 Markdown 一键导入**（`/compose/articles`，`Ctrl+Shift+M`）：支持选文件 / 选文件夹、全屏拖入 `.md` 与本地素材、编辑器粘贴自动识别；支持 YAML frontmatter、标题 / 封面提取、代码块、引用 / Obsidian Callout、任务列表、GFM 表格高清 PNG 渲染、Obsidian 嵌入与推文嵌入；采用并发上传流水线直连页面原生 CORS，兼容 Draft.js 免刷新水合与新版 Lexical 静默加载。
- **8 套明暗双色主题**：热度条（默认）、信号灯、徽章、贴纸、终端、霓虹、原生文字、极光全量适配浅色 / 暗淡 / 纯黑背景及中英文界面。
- **本地 AI 文本检测**：中英文启发式规则识别 AI 高频套话、回复腔、排版与引流腔（自动剔除引号引用、口语降权），给出 `0%–100%` 评分与命中明细；纯本地计算、默认关闭按需开启。
- **账号标签与内容方向**：粉丝量级圆点、关/粉比、内容方向（支持 `名称=词1,词2` 自定义词典），以及互关、未回关、大V、高互动、低活跃、新号、老号、疑似互粉号等独立开关标签。
- **效率工具三件套**：可视化高级搜索（`Ctrl+Shift+F`）、推文视频/GIF 直链下载（优先页面缓存零请求，缺失时走无 Cookie 公开嵌入接口）、新版虚拟关注列表原生互关清理（`1px` 折叠防闪烁限频 + 每小时 50 人上限）。

---

## 安装与更新

> 支持 **Chrome** 及 **Edge / Brave / Arc / ego-lite** 等 Chromium 内核浏览器（Manifest V3）。

### 方式一：Chrome 网上应用店一键安装（推荐）

前往 **[Chrome 网上应用店 — Snow X Assistant](https://chromewebstore.google.com/detail/snow-x-assistant/enehhepkjokjdkmehgjdalkmpdpgefjo?hl=zh-CN)**，点击 **「添加至 Chrome」** 即可完成安装并自动获取后续版本更新。

### 方式二：手动加载（GitHub Release / 源码）

1. 从 [GitHub Releases](https://github.com/Andrew-liu/snow-x-assistant/releases) 下载最新版 `snow-x-assistant-X.Y.Z.zip` 解压到固定目录（或 `git clone https://github.com/Andrew-liu/snow-x-assistant.git`）。
2. 打开 `chrome://extensions`，开启右上角 **开发者模式**，点击 **加载已解压的扩展程序** 并选择包含 `manifest.json` 的目录（加载后勿移动或删除目录；商店版与本地版请勿同时启用）。
3. 刷新 [x.com](https://x.com) 生效；互关清理进入 `x.com/<你的用户名>/following`。

---

## 隐私与工作原理

Snow X Assistant 的设计底线：**不让你的数据离开浏览器**。

| 维度 | 说明 |
| :--- | :--- |
| **网络请求** | 标签、曝光量、流速、收益预估、AI 检测与高级搜索 **0 额外请求**；仅视频下载在页面无缓存时向公开接口 `cdn.syndication.twimg.com` 发起不带 Cookie 的解析请求并从 `video.twimg.com` 下载；长文导入外链图片仅在直连受 CORS 限制且用户主动授权后通过后台代理拉取。 |
| **最小权限** | 仅必选申请 `storage`（偏好、收益本地缓存与近 1h 取关计数）与 `downloads`（保存至 `SnowX/`）；`host_permissions` 仅限 `x.com`、`twitter.com` 与 `cdn.syndication.twimg.com`，跨站图床权限 `https://*/*` 仅作可选权限按需弹窗申请。 |
| **可审计性** | 不记录浏览历史、无统计遥测、无外部 CDN、无打包混淆，运行代码即仓库源码。 |

```mermaid
flowchart LR
  X["x.com 页面<br/>GraphQL 响应"] -->|"clone 副本"| I["inject.js<br/>页面主世界"]
  I -->|postMessage| C["content.js<br/>内容脚本"]
  I -->|postMessage| ST["studio.js<br/>创作者后台同步"]
  H["首屏 SSR 流式数据<br/>Relay kind:0 / Result.Ok"] -->|只读解析| C
  D["页面数字 &amp; Snowflake ID"] -.->|兜底| C
  C --> P["lib/parse.js<br/>X 衰减流速 · 爆款分 · 标签"]
  C --> A["lib/aitext.js<br/>本地 AI 文本检测"]
  P --> B["lib/badge.js<br/>8 套主题与悬停卡"]
  A --> B
  ST --> SL["lib/studio.js<br/>个人 RPM 校准与收益预估"]
  AR["article.js / article-main.js"] -->|"Markdown 并发导入"| X
  F["following.js"] -->|"真人节奏取关"| X
  SF["search.js"] -->|"前端拼接查询"| X
  S["popup 设置与收益看板"] <-->|chrome.storage.local| C
  S <-->|chrome.storage.local| SL
```

<details>
<summary><b>目录结构与本地单元测试（97 项用例）</b></summary>
<br>

```text
snow-x-assistant/
├── manifest.json       # MV3 清单（storage + downloads，可选跨站图床权限）
├── background.js       # 视频链接解析、chrome.downloads 与可选图床代理
├── inject.js           # 页面主世界克隆 X GraphQL 响应
├── content.js          # SSR/GraphQL 缓存、rAF 渲染、原操作栏曝光还原与悬停卡
├── content.css         # 八套标签主题、明暗变量、原操作栏曝光、导入弹窗与后台校准条样式
├── following.js        # 新版虚拟列表互关清理与安全取关队列
├── search.js           # 可视化高级搜索筛选面板（Ctrl+Shift+F）
├── article.js          # X 长文 Markdown 流水线并发导入与弹窗交互（Ctrl+Shift+M）
├── article-main.js     # X 长文页面主世界 Draft.js / Lexical 桥接与水合
├── studio.js           # 创作者后台被动同步、奖励页解析与个人 RPM 校准条
├── lib/                # parse.js / aitext.js / badge.js / common.js / i18n.js / markdown.js / studio.js
├── popup.html/js/css   # 六页签设置弹窗（含收益预估看板）
└── tests/              # node:test 单元测试（node --test tests/*.test.js）
```

</details>

<details>
<summary><b>常见问题（限频风险 / 收益预估 / AI 误判 / 视频合规）</b></summary>
<br>

- **会触发限频或账号受限吗？** 标签、流速、曝光量、收益预估与搜索功能完全只读且 **0 额外请求**；互关清理执行真实取关，已内置随机抖动间隔与每小时 50 人硬上限，建议分批进行。
- **为什么收益预估需要访问一次创作者后台与奖励页？** 扩展坚持零额外请求，不会主动调用 X 后台接口；仅在你打开创作者后台概览/内容页与「原创内容奖励」页时，在浏览器本地只读同步蓝V认证曝光与本人历史实发记录，用于反推真实个人 RPM 区间（所有数据仅存本地 `chrome.storage.local`，可随时一键清除）。
- **为什么 AI 检测标出了正常长文？** 规则基于本地启发式写法套路（非模型判定），结构化长文或教程也可能命中，建议以 `75%` 以上为高参考线，不需要可在弹窗关闭。
- **视频下载支持哪些内容？** 支持时间线与引用推文中的 mp4/GIF（受保护或已删除推文无法通过粘贴链接解析）。视频版权归原作者所有，请仅限个人学习保存并遵守 X 服务条款。

</details>

---

## 许可与致谢

本项目采用 **[MIT](LICENSE)** 开源协议，为独立开源作品，与 X Corp. 无任何隶属关系。账号质量标签、收益预估与 AI 腔指数仅作辅助参考，使用互关清理及视频下载功能产生的后果由使用者自行承担。

感谢以下开源项目的启发与参考：

- **[xai-org/x-algorithm](https://github.com/xai-org/x-algorithm)** — `popular_posts.rs` 8 小时半衰期衰减曲线与推荐互动权重设计参考。
- **[realchendahuang/feedsieve](https://github.com/realchendahuang/feedsieve)** — 创作者后台只读数据解析、14 天周二 UTC 截止窗口个人 RPM 区间校准、回复曝光水分提示与 90 天收益资格达标冲刺思路参考。
- **[yaohongan/x-follower-lens](https://github.com/yaohongan/x-follower-lens)** — 粉丝量级质量标签与「内容方向」识别思路。
- **[fengdu2077/x-search-filters](https://github.com/fengdu2077/x-search-filters)** — X 高级搜索操作符可视化筛选面板设计思路。

<div align="center">
  <br />
  <sub>为在 X 上认真阅读与创作的人而做。</sub>
</div>
