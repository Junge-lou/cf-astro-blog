# 官方建议 vs 本项目：Astro × Hono × Cloudflare Workers

> 抓取日期：2026-12-01。只引**官方文档**原文（链接见 §10），不引博客/社区文章。
> 版本前提：`astro@7.4.2`、`@astrojs/cloudflare@14.4.2`、`hono@4.13.14`、`wrangler@4.154.0`（本项目 `package.json` / `node_modules` 实测）。
> 本文只回答一个问题：**三个官方各自建议怎么做，我们哪些地方没照做，照做会怎样。**

> **2026-12-01 执行修正**
>
> - P0 最终选择保留 **Cloudflare Workers Builds**，GitHub Actions 不再部署。
> - `@astrojs/cloudflare@14.4.2` 已提供 `astro/hono` 与 `@astrojs/cloudflare/hono`。因此“Astro 与 Hono 没有官方集成、`export default app` 在这里用不上”的结论不正确；当前只是尚未迁移。
> - `cacheCloudflare()` 可替代 Cache API 的边缘读写，但不自动等价于本站的查询串归一化、浏览器缓存与写后业务协议；不能无条件按“重复造轮子”处理。
> - Workers Builds 必须远程读取 D1；仅断开另一条部署链路而不改构建协议，会让预渲染内容停更或空站。
>
> 本次实际执行方案见 [Workers Builds 单一部署者改造计划](./workers-builds-single-deployer-plan.md)。

---

## 0. 一页速览

| # | 官方建议 | 本项目现状 | 判定 |
| :-- | :-- | :-- | :-- |
| 1 | Astro 默认**全静态**，需要动态时才 `prerender = false`；官方明确「先用 static，直到确认绝大多数页面需要按需渲染」 | `output: "server"`（全按需），再逐个 `prerender = true` | ⚠️ **反向用法**（官方说明这只改默认值、不加功能） |
| 2 | SSR 响应的缓存用 **Astro Route caching**：`cache: { provider: cacheCloudflare() }` + `routeRules` + `cache.invalidate()` | 自研 `middleware.ts` 里手写 **Cache API** + KV 版本号做键 | ⚠️ **官方已有等价物**，我们重复造轮子 |
| 3 | Worker 响应的缓存用 **Workers Cache**（`"cache": {"enabled": true}`），由 `Cache-Control` 驱动 | 未启用 | ❌ 未采用官方机制 |
| 4 | **zone 级缓存配置对 Worker 生成的响应完全无效**（Cache Rules / Page Rules / 默认扩展名都不生效） | 结论一致，已写进 `china-access-performance.md` | ✅ 与官方一致 |
| 5 | `_headers` 只作用于**静态资源**，不作用于 Worker 生成的响应 | 因此 CSP 写了两份（middleware + `_headers`） | ✅ 结论一致，代价已用测试锁住 |
| 6 | 静态资源**自动**跨网络缓存，命中时**不执行 Worker** | 依赖这一点做预渲染 | ✅ 与官方一致 |
| 7 | 部署可以来自本地或**任意一个** CI/CD（含 Workers Builds） | GitHub Actions 已移除生产部署；Workers Builds 独占 | ✅ 已收敛为单一部署者 |
| 8 | 静态资源按**版本清单**归属；上传成功 ≠ 该版本清单里有该文件（version skew） | 曾被误判为"平台 Bug" | ✅ 官方文档已解释，根因是双部署 |
| 9 | 资产名带哈希 → 可长缓存，adapter 会自动加头 | 一致（`/_astro/*` immutable） | ✅ |
| 10 | Hono 独立 Worker 示例使用 `export default app`，静态文件交给 **Static Assets** | 静态文件交给 ASSETS ✅；当前 Hono 挂在 Astro API catch-all 中 | ⚠️ 架构变体；Astro 适配器实际提供 Hono 桥接 |
| 11 | Hono 官方文档**没有** Astro 集成章节 | Astro 适配器提供 `astro/hono` + `@astrojs/cloudflare/hono`；项目尚未迁移 | ✅ 有官方桥接，当前属于待优化实现 |

**一句话**：渲染骨架与 Hono 用法基本合官方口径；**偏离集中在「渲染默认值」「缓存实现」「部署数量」三处**，而这三处恰好都有官方现成方案。

---

## 1. Astro 官方怎么说

### 1.1 渲染模式：默认静态，按需才开

官方 On-demand rendering 文档原文：

> By default, Astro pages, routes, and API endpoints will be pre-rendered at build time as static pages.
>
> **Start with the default `'static'` mode until you are sure that most or all of your pages will be rendered on demand!** This ensures that your site is as performant as possible, not relying on a server function to render static content.
>
> The `'server'` output mode does not bring any additional functionality. It only switches the default rendering behavior.

三种形态的对应关系：

| 官方形态 | 配置 | 含义 |
| :-- | :-- | :-- |
| 全静态 | `output: 'static'`（默认），无需 adapter | 全部构建期生成 |
| 混合（官方推荐起点） | 默认 static + 个别路由 `export const prerender = false` | 绝大多数静态，少数按需 |
| 全按需 | `output: 'server'` + 个别路由 `prerender = true` | 反向：默认动态 |

**本项目**：用第三种（`output: "server"` + 6 个路由 `prerender = true`）。

- 官方没有禁止，且明确说明「`server` 只是切换默认值，不带来额外能力」→ 逻辑上等价。
- 但官方的**推荐起点**是第一种/第二种。两者差别的实际意义：前者的失效逻辑集中在构建，后者要求每个动态路由自己处理缓存与失效——这正是本项目复杂度上升的起点。
- 详见 [architecture-vs-mainstream.md](./architecture-vs-mainstream.md) 的 D2。

### 1.2 预渲染在 `workerd` 里执行（这解释了我们踩过的坑）

`@astrojs/cloudflare` 文档中有 `prerenderEnvironment` 选项：

> **Type:** `'workerd' | 'node'` **Default:** `'workerd'` — Controls which runtime is used for prerendering static pages at build time… By default, prerendered pages are built using Cloudflare's `workerd` runtime **to match the production environment as closely as possible**.

**本项目**：曾在预渲染时命中 workerd 的**本地缓存**（`.wrangler/state/v3/cache`），旧 HTML 被写进 `dist`。因为预渲染真的是"把页面请求跑一遍 Worker"，middleware 里的 Cache API 会生效。

→ 官方没有「预渲染时不要用缓存」这类警告；这是自建缓存与预渲染叠加才出现的问题。现在的处理（`context.isPrerendered` 跳过缓存读写）是必要的补丁，若改用 §1.3 的官方缓存机制则天然规避。

### 1.3 Route caching（Astro 7 新增）——官方版的"边缘缓存"

官方文档（Route caching，**Added in `astro@7.0.0`**）：

> Astro provides a platform-agnostic API for caching responses from on-demand rendered pages and endpoints… with support for **tag-based and path-based invalidation, config-level route rules, and pluggable cache providers** that adapters can set automatically.
>
> If you deploy to Netlify, Vercel, or Cloudflare, you can use their respective adapters' experimental **CDN cache provider**… Rather than storing responses in memory, these push your caching directives to the host's edge network, and **cache hits are served straight from the CDN without invoking your server function.**

Cloudflare 提供方（**Added in `@astrojs/cloudflare@14.0.0`**，本项目 14.4.2 满足）：

```js
// astro.config.mjs
import cloudflare from "@astrojs/cloudflare";
import { cacheCloudflare } from "@astrojs/cloudflare/cache";

export default defineConfig({
  adapter: cloudflare(),
  cache: { provider: cacheCloudflare() },
  routeRules: {
    "/blog/[slug]": { maxAge: 300, swr: 60, tags: ["posts"] },
    "/blog": { maxAge: 300 },
  },
});
```

用法要点（均出自官方文档）：

- 页面里 `Astro.cache.set({ maxAge, swr, tags })`；API/中间件里 `context.cache.set(...)`；
- `Astro.cache.enabled` 在开发模式恒为 `false`；
- `cache.invalidate({ tags })` / `cache.invalidate({ path })`（**path 是精确匹配，不支持 glob**）；
- provider 会设置 `Cloudflare-CDN-Cache-Control` 与 `Cache-Tag` 头；
- **「adapter 在使用 Cloudflare cache provider 时会以默认设置启用 Workers Cache」**。

**本项目**：手写 `src/middleware.ts` 的 Cache API + `X-Edge-Cache` 头 + KV 内容版本号塞进缓存键。功能等价，但：

| 维度 | 官方 `cacheCloudflare()` | 本项目自研 |
| :-- | :-- | :-- |
| 缓存命中是否执行 Worker | **不执行**（CDN 直出） | 执行（Cache API 在 Worker 内） |
| 失效方式 | `cache.invalidate({ tags \| path })` | 版本号改变缓存键 |
| 键的维护 | 平台 | 自己（曾出过"清空查询串导致串键"的 Bug） |
| 按路由批量配置 | `routeRules` | 手写 `canUseEdgeCache()` 分支 |
| 成熟度 | **experimental**（官方标注） | 自维护 |

→ 这是本次核对中**最值得行动的发现**：官方有现成机制，且比自研方案多拿一项「命中时不执行 Worker」。

### 1.4 `_headers` 的作用范围

`@astrojs/cloudflare` 文档：

> Add custom headers for static assets by creating a `_headers` file in your Astro project's `public/` folder… **Headers in `_headers` are not applied to responses generated by your Worker code.**
>
> Assets built by Astro are all named with a hash and, therefore, can be given long cache headers. **By default, Astro on Cloudflare will add such a header for these files.**

**本项目**：完全一致的理解——所以 CSP 必须写两份（middleware 管 Worker、`_headers` 管预渲染 HTML），并用 `tests/unit/static-headers.test.ts` 防漂移。这是官方限制带来的必然成本，不是设计失误。

### 1.5 prefetch

官方 Prefetch 文档：prefetch 是 **opt-in**（`prefetch: true` + 链接上的 `data-astro-prefetch`，或 `prefetchAll: true`），**默认策略 `hover`**，另有 `tap` / `viewport` / `load`；弱网或省流模式下自动降级为 `tap`。

**本项目**：`prefetch: false`。原因是 Cloudflare 对**会落到 Worker 的请求**拒绝 speculation prefetch，返回 `503` + `Cf-Speculation-Refused: prefetch refused: disabled for worker requests`（实测 `/blog` 首屏 4 个预取全失败）。

→ 属于「官方功能 × 平台限制」的冲突，官方文档未覆盖该组合。关闭是合理的工程决策，但要注意：**页面全部由 assets 层直出后**（不触发 Worker）才有机会恢复；届时官方也建议优先用 `astro:prefetch` 的 `prefetch()` API 而不是 `<link rel="prefetch">`（后者带 `Sec-Purpose`，会被同样拒绝）。

---

## 2. Cloudflare Workers 官方怎么说

### 2.1 Static Assets 的路由行为

> By default, if a requested URL matches a file in the static assets directory, that file will be served — **without invoking Worker code**. If no matching asset is found and a Worker script is present, the request will be processed by the Worker.
>
> If you want the Worker code to execute **before** serving assets, you can use the `run_worker_first` option（`true` 或路径数组）。

**本项目**：未设置 `run_worker_first` → **assets 优先**。这正是「预渲染 HTML 绕过 middleware」的官方依据，也是当初 404 排查时最容易忽略的一点。

### 2.2 Version skew：上传成功 ≠ 该版本清单里有它

官方 "Version skew and static assets" 原文：

> Each version has an **asset manifest** that maps request paths to uploaded files… **Uploading a file does not add it to other versions' manifests.** Reusing a previously uploaded file does not add it to every version either.
>
> Deployment changes take up to a few seconds to reach every location… Until the change reaches every location, locations can use different deployment configurations.
>
> The file can be missing from the selected manifest **even though its upload succeeded**.

**本项目**：曾把「部署日志显示 36 个 `/blog/*.html` 上传成功，但线上 404」归因为平台问题。官方文档给出的机制是 **version skew**（部署传播期 + 版本清单隔离）；而本项目的实证（线上 Worker 的 `build-id` 与 Actions 那次构建不一致）指向**第二条部署链路**在同一时间窗口内覆盖了部署。

结论：**两个因素都会导致同一现象**，但双部署把概率放大了无数倍。处置方式不变——先消灭第二个部署者，再谈其他。

### 2.3 Workers Cache：官方版的"缓存 Worker 响应"

官方 Workers Cache 文档原文（这是本项目最该补的一课）：

> Workers Cache lets Cloudflare return cached HTTP responses from your Worker **without executing your Worker code**… You control caching with standard HTTP `Cache-Control` directives on your responses.
>
> **No zone configuration for caching applies to Workers Caching.** Cache Rules, Cache Response Rules, Page Rules, cache level settings, the zone's default cached-file-extensions list, and every other zone-level cache control **have no effect** on a Worker's cache.
>
> **Your Worker is in full control.** You set `Cache-Control` headers on your responses, and Cloudflare honors them per RFC 9111. That is the entire configuration surface.
>
> The cache is keyed by the request path, entrypoint, `ctx.props`, and **by default the Worker version**, not by hostname.

启用方式：

```jsonc
{ "cache": { "enabled": true } }        // 需要 Wrangler ≥ 4.69.0
```

几个直接影响本项目的细节：

| 细节 | 官方说明 | 对本项目的含义 |
| :-- | :-- | :-- |
| 缓存键含 Worker 版本 | 默认「每个部署版本有独立缓存，新部署从空缓存开始」 | **每次部署后必然一轮冷缓存**（正是我们实测到的冷渲染 3.0–4.7s） |
| 跨版本复用 | `"cross_version_cache": true`（Wrangler ≥ 4.107.0） | 可以消除"部署即冷"，代价是可能拿到旧版本写下的响应 |
| 计费 | 「caching is on 时，所有请求按标准请求计费，**包括静态资源请求**」 | 启用后预渲染页面不再"免费"，需要重新算成本 |
| `s-maxage` 与 SWR | 「Workers Cache **不会**返回带 `s-maxage` 的陈旧响应，即使同时设了 `stale-while-revalidate`」 | 我们现在 middleware 里 `s-maxage=300, stale-while-revalidate=86400` 的语义在官方机制下不成立 |
| zone 配置 | Cache Rules / Page Rules 全部无效 | 印证 §2.4 |

### 2.4 Cache Rules 与 Worker 的关系（官方原文）

Workers 文档 "Migrate from Pages → Caching and Cache Rules"：

> Static assets on Workers are cached automatically across Cloudflare's network. By default, matching assets are served without invoking your Worker script.
>
> On Pages, zone-level Cache Rules on a custom domain can cache responses from Pages Functions… **On Workers, your Worker runs before the zone cache, so Cache Rules do not cache the responses it generates.** To cache eligible Worker-generated responses, **enable Workers Cache** with `"cache": { "enabled": true }` … and set appropriate `Cache-Control` headers.
>
> Cache Rules **still apply to subrequests made with `fetch()`**.

**本项目**：早期结论是「Cache Rules 对本站几乎无作用面，保留 Cache API」。这一条与官方一致；但当时**漏掉了官方推荐的正解 = Workers Cache**，属于信息不全下的次优选择。

### 2.5 浏览器缓存的 4 小时之谜

官方 Origin Cache Control / Browser Cache TTL：

> **Cloudflare respects whichever value is higher: the Browser Cache TTL in Cloudflare or the `max-age` header.**

**本项目**：代码里 `max-age=300`，线上却是 `max-age=14400` —— zone 上的 Browser Cache TTL 更高，按官方规则它赢。解决方式是 Dashboard 改成 `Respect Existing Headers`（或把 `max-age` 设得比它更高）。

### 2.6 Workers Builds：官方的 Git 集成

官方 Builds 文档：

> The Cloudflare **Git integration** lets you connect a new or existing Worker to a repository… enabling automated builds and deployments for your Worker on push.

Astro 框架指南同时写着：

> You can deploy your project… from your local machine or **any CI/CD system (including Workers Builds)**.

**本项目**：两种都开了 → 两个部署者对同一 Worker 交替写入。官方没有任何"可以同时用"的说法，客观上就是**单选**。

---

## 3. Hono 官方怎么说

### 3.1 Workers 上的标准写法

官方 Cloudflare Workers 指南：

> ```ts
> const app = new Hono()
> app.get('/', (c) => c.text('Hello Cloudflare Workers!'))
> export default app
> ```

需要多 handler（如 `scheduled`）时：

> ```ts
> export default {
>   fetch: app.fetch,
>   scheduled: async (batch, env) => {},
> }
> ```

绑定与类型：

> You can access them in `c.env`… pass the type definition for the bindings to the `Hono` as generics… 或用 `wrangler types --env-interface CloudflareBindings` 自动生成。

**本项目**：静态资源做法一致（`dist` 作为 assets 目录、`ASSETS` 绑定，没有用 Hono 自带的静态文件中间件）——**但入口组织方式与官方指南不同**，见 §3.2。

### 3.2 本项目实际的接法：Hono 挂在 Astro 的 API catch-all 里

官方指南的形态是「Hono 就是 Worker 入口」（`export default app`）。本项目的 Worker 入口是 **Astro 的 Cloudflare server**（`wrangler.jsonc` 里 `main: "@astrojs/cloudflare/entrypoints/server"`），Hono 通过一个 Astro API 路由被调用：

```ts
// src/pages/api/[...route].ts
import { env } from "cloudflare:workers";
import { app } from "@/admin/app";

export const ALL: APIRoute = async (context) => {
  const url = new URL(context.request.url);
  const path = url.pathname.replace(/^\/api/, "") || "/";
  const request = new Request(new URL(path + url.search, url.origin), context.request);
  return app.fetch(request, env, context.locals.cfContext);
};
```

```ts
// src/admin/app.ts
const app = new Hono<AdminAppEnv>();
// … app.route("/admin", …) 等
export { app };          // 不是 export default
```

由此产生三个**官方文档没有描述**的后果：

| 后果 | 说明 |
| :-- | :-- |
| 一次请求两套中间件 | Astro `middleware.ts`（CSP、缓存、410）先跑，`app.use("*")` 再补 Hono 侧安全头 → 顺序与去重都要自己保证 |
| `waitUntil` 的来源 | 已改为 `app.fetch(request, env, context.locals.cfContext)`，Hono 的 `c.executionCtx` 可用；模块级后台助手仍作为通用兼容层 |
| 路径前缀是手工 `replace(/^\/api/, "")` | 正则边界情况（如 `/api` 自身、`/apixxx`）需要自己兜 |

→ 这不是"错"，也不是官方空白。Astro 适配器的 Hono 桥接允许 Hono 作为入口并把剩余请求交给 Astro `pages()`；当前 catch-all 只是较手写的变体。

### 3.3 静态文件：官方让交给 Static Assets

> If you want to serve static files, you can use **the Static Assets feature** of Cloudflare Workers. Specify the directory for the files in `wrangler.jsonc`: `"assets": { "directory": "public" }`.

**本项目**：一致（`dist` 作为 assets 目录，`ASSETS` 绑定）。没有用 Hono 自己的静态文件中间件——符合官方建议。

### 3.4 Hono 官方没有 Astro 集成章节

Hono 官方文档的运行时清单没有单独的 Astro 章节；但 Astro 官方 Cloudflare 适配器从 14.x 起直接提供 `astro/hono` 与 `@astrojs/cloudflare/hono`。

也就是说，「Astro 负责页面、Hono 负责 `/api/*` 与后台，两者共用一个 Worker」这件事：

- Hono 侧没有单独章节，但 Astro 适配器已有官方桥接模块；
- 本项目采用的「Astro catch-all + Hono 子 app」属于较早的接入方式；
- 迁移到 Hono 根入口时，仍需验证路由插入顺序与 Astro middleware。

> 官方确实提供了 `hono/cache` 中间件（在 Cloudflare Cache API 示例中出现过），但那是 **Cache API 封装**，不是 Workers Cache，也不解决失效键问题。

---

## 4. 官方文档没覆盖的空白（本项目自造的部分）

这四件事三个官方都没有给出推荐做法，是本项目必须自己定义协议的：

| 空白 | 本项目现在的做法 | 风险等级 |
| :-- | :-- | :-- |
| **构建期如何拿到数据库内容** | `scripts/export-build-data.ts` 用 `wrangler d1 execute --remote` 导出 JSON 快照 | 🔴 高（空快照 → 空站；已在 [build-data-guard.ts](../scripts/lib/build-data-guard.ts) 加闸门） |
| **预渲染页面 + 写后重建的失效协议** | `refreshPublicContent()`：KV 版本号 + Workers Builds Hook + 可选 Webmention dispatch | 🟠 中（发布延迟 1–2 分钟；Workers Builds 负责构建排队） |
| **Astro 与 Hono 的路由边界** | Astro 页面优先，`/api/*` 交给 Hono | 🟠 中（无官方保证，升级需回归） |
| **CSP 的单一事实来源** | `src/lib/csp-policy.ts` 生成，middleware 与 `_headers` 双写 | 🟢 低（已有逐字节一致性测试） |

官方唯一间接相关的一句是 Workers 文档里的（"prerender pages that do not change between deploys… or use the Cache API from your server code"）——把预渲染与 Cache API 都列为合法选项，但**没有描述二者叠加时的失效协调**。

---

## 5. 若严格照官方建议，这个站会是什么样

```
内容：Markdown 进 Git（官方 S1 路线）或后台写 D1（保持现状）
构建：单一 CI（当前为 Workers Builds）
渲染：output: 'static' 为默认值，只有 /search、/api/*、/media/* 等真正动态的路由 prerender = false
缓存：cache: { provider: cacheCloudflare() } + routeRules + cache.invalidate({ tags })
     （Wrangler 侧自动启用 Workers Cache，命中不执行 Worker）
头：  _headers 负责静态资源与预渲染页；middleware 只负责 Worker 响应
Hono：export default app 作为 Worker 入口，静态资源交给 ASSETS
```

对照现状需要动的地方（按收益/成本排序）：

| 优先级 | 动作 | 依据 | 成本 |
| :-- | :-- | :-- | :-- |
| **P0** | 保留 Workers Builds，移除 GitHub Actions 部署与旧空快照构建 | §2.6「任意一个 CI/CD」 | ✅ 2026-12-01 完成 |
| **P1** | 暂缓整体替换 Cache API；先单独评估 Workers Cache 计费与查询串键规范 | §1.3 | 试点另行立项 |
| **P2** | 给预渲染 HTML 在 `_headers` 声明 `Cache-Control` | §1.4 + 实测 | ✅ 2026-12-01 完成 |
| **P3** | 暂不反转 `output`；server/static 只改变默认值，没有独立性能收益 | §1.1 | 长期可选，不执行 |
| **P4** | 暂不启用 `cross_version_cache` | §2.3 | 等 Workers Cache 试点后决定 |

> P1 有一个前提要注意：官方标注 CDN cache provider 为 **experimental**，且「cache 命中不执行 Worker」意味着**预渲染之外的渲染逻辑（含浏览量自增）在缓存有效期内不会执行**。若保留服务端浏览量，必须让它脱离被缓存的响应路径。

---

## 6. 与本项目文档的关系

| 文档 | 关系 |
| :-- | :-- |
| [architecture-vs-mainstream.md](./architecture-vs-mainstream.md) | 与**主流架构**的横向对比（S1–S5）；本文是它的「官方依据」版 |
| [hybrid-static-plan.md](./hybrid-static-plan.md) | 混合静态化的实施记录与踩坑；本文 §1.2 / §2.2 是这些坑的官方解释 |
| [china-access-performance.md](./china-access-performance.md) | 跨境延迟与缓存策略实测；§2.4 / §2.5 是其中缓存结论的官方出处 |
| [posting-workflows.md](./posting-workflows.md) | 发文与重建协议（本文 §4 的"自造协议"使用者） |

---

## 7. 结论

1. **Hono 用法、静态资源交给 ASSETS、`_headers` 的作用范围、Cache Rules 对 Worker 无效**——这四条本项目的理解与官方一致。
2. **三处明确偏离**，且都有官方现成方案：
   - 渲染默认值反了（官方：static-first；本项目：server-first）；
   - 缓存自己写（官方：`cacheCloudflare()` + Workers Cache）；
   - 部署者有两个（官方：任意**一个** CI/CD）。
3. **三处自造协议**是真正的风险来源（构建期读库、写后重建、Astro/Hono 路由边界），官方没有覆盖，只能靠闸门与测试兜住——目前已有 3 道：`build-data-guard`、`public-refresh` 覆盖测试、`static-headers` 漂移测试。
4. 如果只做一件事：**断开第二条部署链路**。它是唯一已经造成生产事故、且官方文档一句话就能定性的问题（"任意一个 CI/CD"）。

---

## 8. 版本前置条件速查

| 能力 | 最低版本 | 本项目 |
| :-- | :-- | :-- |
| Astro Route caching（`Astro.cache` / `routeRules`） | `astro@7.0.0` | 7.4.2 ✅ |
| Cloudflare CDN cache provider（`cacheCloudflare()`） | `@astrojs/cloudflare@14.0.0` | 14.4.2 ✅ |
| Workers Cache（`"cache": {"enabled": true}`） | `wrangler@4.69.0` | 4.154.0 ✅ |
| `cross_version_cache` | `wrangler@4.107.0` | 4.154.0 ✅ |
| 预渲染运行时选择（`prerenderEnvironment`） | `@astrojs/cloudflare@13.1.0` | 14.4.2 ✅ |
| `_headers` 格式自检 | `wrangler dev` 打印 `Parsed N valid header rules` | 构建日志 26 条 ✅ |

---

## 9. 自查命令

```bash
# 1) 是否只有一个部署者（人工）：Dashboard → Workers & Pages → astro-blog → Settings → Builds
# 2) 预渲染 HTML 的缓存头（当前应为 max-age=60, stale-while-revalidate=86400）
curl -sI https://ffaff.fun/friends | grep -i 'cache-control\|cf-cache-status'
# 3) Worker 响应的缓存头（自研 middleware）
curl -sI https://ffaff.fun/blog | grep -i 'cache-control\|x-edge-cache'
# 4) version skew 自查：HTML 与子资源是否同一构建
curl -s https://ffaff.fun/ | grep -o 'name="build-id" content="[^"]*"'
# 5) 是否启用了 Workers Cache（wrangler 配置里是否有 cache.enabled）
Select-String -Path wrangler.jsonc -Pattern '"cache"'
```

---

## 10. 引用清单

| # | 文档 | URL |
| :-- | :-- | :-- |
| 1 | Astro — On-demand rendering | https://docs.astro.build/en/guides/on-demand-rendering/ |
| 2 | Astro — Route caching（`astro@7.0.0`） | https://docs.astro.build/en/guides/caching/ |
| 3 | Astro — `@astrojs/cloudflare` adapter | https://docs.astro.build/en/guides/integrations-guide/cloudflare/ |
| 4 | Cloudflare — Static Assets | https://developers.cloudflare.com/workers/static-assets/ |
| 5 | Cloudflare — Version skew and static assets | https://developers.cloudflare.com/workers/versions-and-deployments/version-skew/ |
| 6 | Cloudflare — Workers Cache | https://developers.cloudflare.com/workers/cache/ |
| 7 | Cloudflare — Workers Cache configuration（含 `cross_version_cache`） | https://developers.cloudflare.com/workers/cache/configuration/ |
| 8 | Cloudflare — Migrate from Pages：Caching and Cache Rules | https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/ |
| 9 | Cloudflare — Migrate from Vercel：Replace ISR and edge caching（计费与 SWR 说明） | https://developers.cloudflare.com/workers/static-assets/migration-guides/vercel-to-workers/ |
| 10 | Cloudflare — Workers Builds（Git 集成） | https://developers.cloudflare.com/workers/ci-cd/builds/ |
| 11 | Cloudflare — Astro framework guide | https://developers.cloudflare.com/workers/framework-guides/web-apps/astro/ |
| 12 | Cloudflare — Origin Cache Control / Browser Cache TTL | https://developers.cloudflare.com/cache/concepts/cache-control/ |
| 13 | Cloudflare — Cache interaction with Workers | https://developers.cloudflare.com/cache/interaction-cloudflare-products/workers/ |
| 14 | Hono — Cloudflare Workers | https://hono.dev/docs/getting-started/cloudflare-workers |
| 15 | Hono — 文档首页（运行时清单） | https://hono.dev/docs |
