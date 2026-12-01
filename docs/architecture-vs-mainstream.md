# 技术路线全量对比：本项目 vs 主流博客架构

> 目的：把「这套博客到底偏离主流多远、偏离在哪里、代价是什么」写清楚，用于决策而不是自证。
> 数据全部来自 2026-11-30 ~ 12-01 的线上实测（`ffaff.fun`，未备案，Cloudflare 免费版，Edge 落点 LAX）。
> 相关文档：[国内访问性能](./china-access-performance.md)、[混合静态化计划与实施结果](./hybrid-static-plan.md)、[发文流程](./posting-workflows.md)、[官方建议核对](./official-guidance-astro-hono-workers.md)。

---

## 0. TL;DR

| 结论 | 说明 |
| :-- | :-- |
| 本项目的**骨架**是主流的 | Astro + Cloudflare Workers + D1/R2/KV + GitHub Actions，属于「Workers 原生 SSR」这一类，并不冷门 |
| 偏离主流最远的一条是**内容真源** | 主流博客把文章放在 Git（Markdown），本项目把 D1 当唯一真源，于是构建必须去数据库取数据 |
| 由此派生出一串偏差 | 构建期数据快照、混合渲染（预渲染 + SSR）、两条失效路径、双部署链路风险 |
| **稳态性能没有偏离** | 预渲染页与 SSR 缓存命中页的首字节都是 ≈0.70s，地板是跨境 RTT，不是渲染方式 |
| 预渲染唯一买到的 | 「冷启动 3.0–4.7s → 0」，即内容变更后每个 PoP 第一次访问不用等渲染 |
| 已发生过的故障 | 3 次都源自「构建期产物 + 多部署源」，不是 Workers 平台的问题 |

---

## 1. 本项目当前的请求拓扑

```
                      ┌──────────────────────────────────────────┐
  GET /friends  ─────▶│ Cloudflare 静态资源层（ASSETS 绑定）      │──▶ friends.html（构建产物，无 Worker 调用）
  GET /rss.xml  ─────▶│ 命中即返回，不经过 Worker                │──▶ rss.xml
                      └──────────────────────────────────────────┘
                                        │ 未命中（路径不存在 / SSR 路由）
                                        ▼
                      ┌──────────────────────────────────────────┐
  GET /blog     ─────▶│ Worker：Astro SSR + Hono（同一个 bundle） │
  GET /blog/:slug     │  ├─ middleware：CSP、媒体、边缘缓存      │
  GET /search         │  ├─ Cache API（键含内容版本号 __cv）      │── hit ──▶ 直接返回缓存 HTML
  GET /api/*          │  └─ miss ──▶ D1 查询 ──▶ 渲染 ──▶ 写缓存  │
                      └──────────────────────────────────────────┘
```

数据与写入：

```
/admin、/api/mcp ──写──▶ D1（唯一真源）
                     ├─▶ KV：内容版本号 +1        → SSR 边缘缓存键变化 → 立即失效
                     └─▶ GitHub repository_dispatch → 完整重建部署 → 预渲染页面 + RSS/sitemap 更新
```

关键配置（代码即事实）：

| 位置 | 关键点 |
| :-- | :-- |
| [astro.config.mjs](../astro.config.mjs) | `output: "server"`、`build.format: "file"`、`prefetch: false`、注入 `__BUILD_ID__` |
| [wrangler.jsonc](../wrangler.jsonc) | 未设置 `run_worker_first` → **assets 优先**；D1/R2/KV 三个绑定 |
| [src/lib/edge-cache-key.ts](../src/lib/edge-cache-key.ts) | `EDGE_CACHE_TTL_SECONDS = 300`、缓存键归一化、可缓存性判定 |
| [src/middleware.ts](../src/middleware.ts) | Cache API 读写、`isPrerendered` 时跳过缓存、CSP、404→410 兜底 |
| [public/_headers](../public/_headers) | **只管** assets 层直出的文件（预渲染 HTML、`/_astro/*`、rss/sitemap） |
| [scripts/export-build-data.ts](../scripts/export-build-data.ts) + [build-data-guard.ts](../scripts/lib/build-data-guard.ts) | 构建期快照导出与「空快照拒绝上线」闸门 |
| [src/admin/lib/public-refresh.ts](../src/admin/lib/public-refresh.ts) | 写操作统一刷新：版本号 +1 且触发重建 |

页面清单：

| 渲染方式 | 路由 | 数据来源 | 失效方式 |
| :-- | :-- | :-- | :-- |
| **预渲染** | `/`、`/friends`、`/shuoshuo`、`/rss.xml`、`/sitemap.xml`、`/robots.txt` | 构建期快照 `build-data.json` | 只有重新部署 |
| **SSR** | `/blog`、`/blog/[slug]`、`/search`、`/friends/apply`、`/404`、`/media/*`、`/api/*` | D1 / R2 实时 | KV 版本号 → 缓存键变化 |

---

## 2. 「标准博客」的五种主流路线

先定义清楚基准，否则「偏离」无从谈起。

| 代号 | 路线 | 典型技术栈 | 内容真源 | 谁在什么时候生成 HTML |
| :-- | :-- | :-- | :-- | :-- |
| **S1** | Git 驱动纯静态 | Hugo / Hexo / Astro SSG + GitHub Pages / Netlify / Cloudflare Pages | Git（Markdown） | CI 构建时，**一次性产出全部 HTML** |
| **S2** | 框架 + 增量再生成（ISR） | Next.js + Vercel、Nuxt + Netlify | Git 或 CMS | 首次请求时生成，之后按 `revalidate` 或 webhook 再生成 |
| **S3** | 全动态 CMS | WordPress / Ghost + 页面缓存插件 | MySQL/SQLite | 每次请求（HTML 由 PHP/Node 生成，靠反向代理缓存） |
| **S4** | Headless CMS + SSG/SSR | Astro/Next + Contentful/Sanity/Strapi | 外部 CMS API | 构建时或请求时 |
| **S5** | Workers 原生 SSR | Astro SSR / Hono / itty-router + D1/KV/R2 + Workers | 边缘数据库 | **每次请求**，靠 Cache API / 平台缓存 |
| **本项目** | S5 + S1 的构建期产物 + S4 的后台编辑 | Astro 7（server）+ @astrojs/cloudflare + Hono + D1/R2/KV | **D1** | 页面一半构建期、一半请求时 |

> 换句话说：本项目的**运行骨架**是 S5（主流），**发布模型**借了 S1（主流），**内容管理**借了 S4/S3（主流），但把三者拼在一起后，多出了一条主流路线都不需要处理的问题——**构建期要读数据库**。

---

## 3. 全量对比矩阵

维度按「对日常使用的影响」排序。

| 维度 | S1 纯静态 | S2 ISR | S3 全动态 CMS | S5 Workers 原生 | **本项目** |
| :-- | :-- | :-- | :-- | :-- | :-- |
| 内容真源 | Git | Git/CMS | 数据库 | 数据库/KV | **D1**（`content/` 只是本地产物） |
| 发布延迟（写完到线上可见） | 1 个构建周期（1–5 分钟） | 秒级（按需再生成） | **即时** | **即时** | 文章/说说等 SSR 页即时；**预渲染页 1–2 分钟** |
| 首访首字节（本项目实测） | 与 assets 层相同 ≈0.70s | ≈0.70s | 依赖源站，通常更慢 | 冷渲染 3.0–4.7s / 命中 0.70s | **0.68–0.90s（预渲染）** |
| 复访首字节 | 浏览器可长缓存 | 由 `revalidate` 决定 | 通常 `max-age` 很短 | `max-age=300`（本项目），5 分钟内 0 请求 | 预渲染 HTML 是 **`max-age=0, must-revalidate`**，每次导航都要 304 回源 |
| 缓存失效机制 | 重新构建（内容寻址天然失效） | `revalidate` / webhook | 清页面缓存 | **自己实现**（版本号 + 缓存键） | 版本号（SSR）+ 触发重建（预渲染），两套并存 |
| 部署链路数量 | 1 | 1（平台托管） | 1（或 rsync） | 1 | **曾为 2**（Actions + Workers Builds，已加防线） |
| 运行依赖 | 无（纯 CDN） | 平台构建/函数 | PHP+DB+缓存 | Workers + D1/R2/KV | Workers + D1/R2/KV |
| 成本模型 | 静态流量，最便宜 | 函数调用 + 带宽 | 服务器 | Worker 请求（免费版 10 万/天） | 同 S5；预渲染页**不消耗 Worker 请求** |
| 写作体验 | 编辑器 + Git | 同 S1 或后台 | 后台 | 需自建后台 | 后台 + MCP + 本地 Markdown 三条路径 |
| 搜索 | 客户端索引 | 同左 | 数据库 LIKE | D1 LIKE（本项目 `/search` SSR） | 同 S5（`publish_at` 格式坑已踩） |
| 定时发布 | ❌ | 依赖 `revalidate` | ✅ | ✅ | ⚠️ 文章页 ✅，列表页要等下一次重建（无 cron） |
| 中国访问（无备案） | 取决于 CDN 落点 | 同左 | 取决于服务器 | Workers 落点（本项目 LAX） | 同 S5，**已落 LAX，0.70s 是跨境地板** |
| 故障模式 | 构建失败 → 旧站继续服务 | 再生成失败 → 旧内容 | 数据库/缓存故障 | 冷启动慢、缓存键 Bug | 上述全部 + **空快照构建**、**双部署覆盖** |
| 迁移成本 | 最低 | 中 | 高（数据在 MySQL） | 中 | 中高（三套写入路径 + 构建期快照） |

### 3.1 一个反直觉的实测结论

同一台机器、同一个 Edge（LAX）、复用连接、各采样 3 次：

| 页面 | 渲染方式 | TTFB（秒） |
| :-- | :-- | :-- |
| `/` | 预渲染（assets 直出） | 0.775 / 0.696 / 0.747 |
| `/friends` | 预渲染 | 0.904 / 0.729 / 0.702 |
| `/shuoshuo` | 预渲染 | 1.698（含 TLS）/ 0.684 / 0.741 |
| `/blog` | SSR + 缓存命中 | 1.336（含 TLS）/ 0.728 / 0.984 |
| `/blog/webmention` | SSR + 缓存命中 | 1.408（含 TLS）/ 0.704 / 0.906 |

**稳态下两者没有可分辨的差异。** 0.70s 是中国大陆 → LAX 的网络地板，预渲染与 SSR 缓存命中都贴着它跑。
预渲染唯一明确买到的是**冷启动**：一次未命中的 SSR 渲染实测 3.0–4.7s（D1 往返 + 渲染 + 跨境放大）。

所以「静态化 = 中国访问变快」这个直觉，只在「冷启动占比高」时成立；本项目内容变更频率低、PoP 数量少，**冷启动是少数事件**。

---

## 4. 偏差登记（Deviation Register）

每一条都写清：主流怎么做 → 本项目怎么做 → 为什么 → 代价 → 什么时候该回归。

### D1｜内容真源从 Git 搬到了 D1 ★影响最大

- **主流**：Markdown 进 Git，构建时读文件。构建是**纯函数**（输入代码 + 内容 → 输出 HTML），可重放、可复现。
- **本项目**：D1 是唯一真源，`content/` 只是 `sync:posts` 的工作副本（已 gitignore）。构建必须**先连数据库导出快照**。
- **为什么**：要有后台与 MCP 两条写作路径，文章必须能被程序写入。
- **代价**：构建不再是纯函数 → 需要 `build-data.json`、需要处理「导出失败」「导出为空」，还要防第二条链路用空快照构建。
- **回归条件**：如果接受「只有 Git 能写文章」，可以整体退回 S1，删掉整套快照机制。

### D2｜混合渲染：assets 优先 + 部分路由 SSR

- **主流**：一个站点一种渲染模式（要么全 SSG，要么全 SSR/ISR）。平台负责统一失效。
- **本项目**：6 个预渲染路由 + 若干 SSR 路由共存，且**预渲染 HTML 完全绕过 Worker**（未设 `run_worker_first`）→ middleware 管不到它。
- **为什么**：用预渲染消掉冷启动，用 SSR 保留实时性（浏览量、410、搜索、分页）。
- **代价**：
  1. 失效逻辑有两套（KV 版本号 / 触发重建），任何写操作都必须**同时**做，否则页面停更 → 已用 [public-refresh.ts](../src/admin/lib/public-refresh.ts) 统一；
  2. 安全头必须写两份（middleware + `_headers`）→ 已用 `tests/unit/static-headers.test.ts` 防漂移；
  3. 所有后台写操作都变成「一次 D1 写 + 一次部署」，故障面变大。
- **回归条件**：见 §6 的 A/B/C。

### D3｜自建边缘缓存（Cache API）而非平台缓存规则

- **主流**：`Cache Rules` / `Workers Cache` / ISR `revalidate`。
- **本项目**：[middleware](../src/middleware.ts) 里手写 Cache API，缓存键注入内容版本号 `__cv`。
- **为什么**：Cloudflare 的 **Cache Rules 不作用于 Worker 自身返回的响应**（只影响 Worker 内部的 `fetch()`）。纯 SSR 站点没有平台级的 HTML 边缘缓存可借。
- **代价**：TTL、键归一化、失效都要自己维护；键写错会造成「同键不同内容」这类隐蔽 Bug（历史上踩过一次，已用纯函数 + 单测锁住）。
- **替代方案**：把 Worker 放到**另一个 zone 的代理主机名**后面，让外层 zone 的 CDN 缓存 HTML（可拿到 Tiered Cache）。这是唯一能在 Workers 上「借到平台缓存」的做法，但多一层 DNS/证书配置。

### D4｜两条部署链路（已加防线，仍需人工收尾）

- **主流**：一个仓库一个部署者。
- **本项目**：GitHub Actions（`npm run deploy`）+ Cloudflare Workers Builds（`npm run build`）同时在跑。后者拿不到远程 D1，会产出**空快照站点**并覆盖前者。
- **实际后果**：线上首页 0 篇、RSS 0 条、sitemap 4 条；更早那批 `/blog/*.html` 404 也是同一机制（空快照 → `getStaticPaths` 返回 0 篇 → 那一版根本没有文章 HTML）。
- **已做**：[build-data-guard.ts](../scripts/lib/build-data-guard.ts) 让 CI 里的空快照**构建失败**；CI 工作流的冒烟构建显式 `ALLOW_EMPTY_BUILD_DATA=1`。
- **待办**：Dashboard → Workers & Pages → `astro-blog` → Settings → Build → **断开 Git 集成**。

### D5｜`build.format: "file"` 与规范 URL 归一化

- **主流**：默认 `directory` 形式（`/blog/x/index.html`），代价是访问 `/blog/x` 会 307 到 `/blog/x/`。
- **本项目**：`file` 形式（`/blog/x.html`）避免多一次跨境跳转，代价是构建期 `Astro.url` 带 `.html`，canonical/og:url/u-url 会写错 → 已加 [page-url.ts](../src/lib/page-url.ts) 归一化。
- **回归条件**：只影响预渲染路由，回退到全 SSR 后此偏差自动消失。

### D6｜关闭 Astro prefetch

- **主流**：Astro 默认 `prefetchStrategy: "hover"`。
- **本项目**：`prefetch: false`。Cloudflare 拒绝对落到 Worker 的请求做 speculation prefetch：返回 `503` + `Cf-Speculation-Refused: prefetch refused: disabled for worker requests`（实测 `/blog` 首屏 4 个预取全 503）。
- **代价**：站内跳转少了一层预取加速。
- **回归条件**：页面全部由 assets 层直出后可复测；即便恢复也要用 `fetch(url, { priority: "low" })`，不要用 `<link rel="prefetch">`。

### D7｜浏览量在服务端计数

- **主流**：静态博客用第三方计数或客户端上报。
- **本项目**：`/blog/[slug]` 是 SSR，服务端 D1 自增。
- **代价**：文章页因此**不能被静态化**（否则计数失效）。这是文章页最终保留 SSR 的真实原因之一。
- **回归条件**：若改成客户端上报 + 独立 API（曾实现过 `POST /api/posts/:slug/view`，随后回退），文章页可预渲染。

### D8｜物理约束：未备案 + 免费版

- **主流**：国内站点用大陆节点（需 ICP 备案）或付费 CDN 加速。
- **本项目**：只能落香港/新加坡/美西；无 Argo、无 Tiered Cache 调优、无「地区回源」。
- **代价**：0.70s 的跨境地板无法用代码消除。这属于「换供应商/签约」问题，不是架构问题。
- **可行动作**：智能 DNS 分线路（DNSPod/阿里云免费版）把大陆访客导向香港节点；背景图转 WebP；把 `max-age` 调回 300（zone 上的 Browser Cache TTL 曾覆盖成 14400）。

---

## 5. 与「一个标准静态博客」的直接对照

假设同样是这个博客内容，但用 S1（Hugo/Astro SSG + Cloudflare Pages）实现：

| 项目 | 标准静态博客 | 本项目 | 差异是可接受的吗 |
| :-- | :-- | :-- | :-- |
| 写完一篇文多久上线 | push 后 1–3 分钟 | 后台保存后 1–2 分钟（自动重建） | ✅ 相当 |
| 需要几条命令 | `git push` | 点保存（零命令） | ✅ 本项目更好 |
| 首访首字节 | ≈0.70s | 0.68–0.90s | ✅ 相同 |
| 复访首字节 | 浏览器长缓存，≈0 | `max-age=0` 每次 304 → ≈0.5–0.7s | ❌ **本项目更差**（可修，见 §6-A） |
| 换主题/改模板 | 改代码 → 重建 | 同左 | ✅ 相同 |
| 站内搜索 | 客户端索引（Pagefind 等） | D1 SSR 查询 | ⚠️ 本项目可搜全文但依赖 Worker |
| 浏览计数 | 第三方 | 服务端计数（阻碍静态化） | ✅ 差别不大 |
| 定时发布 | 定时 CI | 文章页可以，列表页要等重建 | ⚠️ 本项目缺 cron |
| 故障面 | 构建失败即停 | 构建 + 缓存键 + 双链路 | ❌ **本项目更大** |
| 内容备份 | Git 天然版本化 | D1 需要 `export:posts` 导出 | ❌ 本项目更弱 |

**一句话**：本项目在「写作体验、搜索、后台能力」上强于标准静态博客；在「复访缓存、故障面、可回滚性」上弱于它，且这些弱点**都能修，但不是免费的**（见下节）。

---

## 6. 三条候选路线与决策矩阵

| | **A 保持混合 + 补缓存头** | **B 全 SSR + 写后预热** | **C 折中：只预渲染订阅/站点文件** |
| :-- | :-- | :-- | :-- |
| 页面 | 现状不变 | `/`、`/friends`、`/shuoshuo` 改回 SSR | `/`、`/friends`、`/shuoshuo` 改回 SSR；保留 `rss/sitemap/robots` 预渲染 |
| 首访首字节 | 0.68–0.90s（零冷启动） | 冷 3.0–4.7s，预热后 0.70s | 页面同 B；订阅文件同 A |
| 复访 | 需补 `_headers` 才能长缓存 | `max-age=300` 已生效 | 同 B |
| 发布延迟 | 1–2 分钟（要重建） | **即时** | 页面即时，订阅文件 1–2 分钟 |
| 构建期数据依赖 | 保留 | **删除**（可删 `export-build-data.ts`、`build-data.json`） | 保留但范围更小 |
| 新增/保留的复杂度 | 双失效路径 + 快照 + 双链路防护 | 需要「写后预热」脚本/定时任务 | 介于两者 |
| 工时估算 | 0.5 天 | 1–2 天（回退预渲染 + 预热 + 回归测试） | 1 天 |
| 适合谁 | 内容更新不频繁、追求「任何首访都不等」 | 更在意「保存即上线」、想减少故障面 | 想给爬虫稳定的 sitemap/RSS，页面要实时 |

**A 的具体动作（最小改动，建议先做）**：

1. `public/_headers` 给预渲染 HTML 加浏览器缓存，例如
   `/friends`、`/shuoshuo`、`/` 各一条 `Cache-Control: public, max-age=60, stale-while-revalidate=86400`；
   内容更新由重建替换文件，60 秒内复访不再回源。
2. Dashboard 断开 Workers Builds。
3. Chrome Cache TTL 改回 `Respect Existing Headers`（否则 300 秒会被覆盖成 14400）。

**B 的具体动作**：`/`、`/friends`、`/shuoshuo` 去掉 `prerender = true`，改用 `src/lib/appearance-loader.ts` 直接读 D1；删除 `BUILD_DATA` 消费者与导出脚本；保存后 `waitUntil` 自请求 `/`、`/blog`、`/friends`、`/shuoshuo` 预热本 PoP 缓存。

---

## 7. 故障模式登记（真实的，不是假设）

| 时间 | 现象 | 根因 | 现在的防线 |
| :-- | :-- | :-- | :-- |
| 2026-11-30 | 改了模板但 `dist` 产物不变 | 预渲染时 middleware 命中 workerd **本地缓存**，旧 HTML 被写进产物 | `context.isPrerendered` 时跳过缓存读写 |
| 2026-11-30 | 线上 `/blog/*.html` 与 `/blog/<slug>` 全 404，`/friends` 正常 | **双部署链路**：Workers Builds 用空快照构建，那一版没有文章页 | 文章页回退 SSR；`build-data-guard` 阻断空快照构建 |
| 2026-12-01 | 线上首页 0 篇、RSS 0 条、sitemap 4 条 | 同上（Workers Builds 部署晚于 Actions 并覆盖） | 同上；**仍需 Dashboard 断开该集成** |
| 2026-11-30 | 浏览器缓存被写成 4 小时 | zone 级 Browser Cache TTL 覆盖了代码里的 300 | 待手动改为 `Respect Existing Headers` |
| 2026-11-30 | 站内跳转预取全部 503 | Cloudflare 拒绝 Worker 路由的 speculation prefetch | 关闭 `prefetch` |

**共性**：没有一条是「Workers 不能做」，全部是「构建期产物 × 多个写入方 / 多套失效路径」带来的协调问题。这也正是「更像我 Pages」的批评里成立的那部分。

---

## 8. 自查与验证命令

判断「线上究竟是哪一版构建」：

```bash
curl -s https://ffaff.fun/ | grep -o 'name="build-id" content="[^"]*"'   # 每次部署应不同
curl -s https://ffaff.fun/ | grep -c 'href="/blog/'                      # 0 = 空快照构建（异常）
curl -s https://ffaff.fun/blog | grep -c 'href="/blog/'                  # SSR，正常应有值
curl -s https://ffaff.fun/sitemap.xml | grep -c '<loc>'                  # 4 = 空快照，正常为 4+N
```

判断「预渲染 vs SSR 的首字节」：

```bash
for i in 1 2 3; do
  curl -s -o /dev/null -w 'friends(pre) %{time_starttransfer}\n' https://ffaff.fun/friends
  curl -s -o /dev/null -w 'blog(ssr)    %{time_starttransfer}\n' https://ffaff.fun/blog
done
```

判断缓存头：

```bash
curl -sI https://ffaff.fun/friends | grep -i 'cache-control\|cf-cache-status'
curl -sI https://ffaff.fun/blog    | grep -i 'cache-control\|x-edge-cache'
```

质量门禁（改动后必跑）：

```bash
npm run check && npm test && npm run build
```

---

## 9. 结论

1. **骨架不偏**：Astro SSR + Workers + D1 + 自建边缘缓存，是 Workers 平台上的正常选择；「Cache Rules 对本站无效」是平台事实，不是设计失误。
2. **偏差集中在「内容真源」**：D1 当唯一真源 → 构建必须读库 → 才有快照、空快照、双链路这一串问题。想彻底消除，只能回到「Git 为真源」。
3. **预渲染不是免费的加速**：稳态 0.70s 与 SSR 缓存命中相同，它买的是「零冷启动」；当前实现还因为 `max-age=0` 在**复访**上输给标准静态博客，这一条可以立刻修。
4. **当前最该做的三件事**（与代码无关的两件最要紧）：
   1. Dashboard 断开 Workers Builds（消除覆盖源）；
   2. 浏览器 Cache TTL 改回 `Respect Existing Headers`；
   3. 给预渲染 HTML 补 `Cache-Control`（方案 A）。
5. 若「保存即上线」比「零冷启动」更重要，再走方案 B；那会把本项目从「S5 + S1 拼装」收敛成**纯 S5**，偏差清单里 D1/D2/D5 会缩小，但 D3（自建缓存）仍然存在。
