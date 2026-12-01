# 混合静态化改造计划

> 状态：**代码部分已实施**（2026-12-01）。仍需手动完成的两项见文末「实施结果」。
> 基线：2026-12-01。目标站点 `https://ffaff.fun`。
> 背景与方案取舍见 [国内访问性能与部署方案](./china-access-performance.md)。
> 与主流博客架构的逐项对比、偏差清单与决策矩阵见 [技术路线全量对比](./architecture-vs-mainstream.md)。
> 本文只描述"做什么、怎么验收、怎么回滚"，不含已完成改动。

> **2026-12-01 部署链路更新**
>
> 本文早期版本曾计划以 GitHub Actions 作为唯一部署者。最终执行方案改为
> **Cloudflare Workers Builds 唯一部署**；GitHub Actions 只保留 CI 与 Webmention。
> 文内关于 `auto-deploy-from-admin.yml`、双部署和 GitHub 重建的段落属于历史记录，
> 当前协议以 [Workers Builds 单一部署者改造计划](./workers-builds-single-deployer-plan.md)
> 和代码为准。

## 0. 目标

把"读多写少"的页面从**运行时渲染**改成**构建期产物**，同时保留搜索、后台、媒体等必须动态的能力。

| 指标 | 现状（实测） | 目标 |
| --- | --- | --- |
| 文章页冷渲染 TTFB | 3.0–4.7 s | ≤ 200 ms（无 D1、无 Worker 渲染） |
| 边缘缓存未命中 | 每次都要 SSR | 不存在"未命中"概念（HTML 是文件） |
| 接香港节点的可行性 | 需反代 + 自行缓存 HTML | 直接拷贝 `dist/client` |
| 发布到可见 | 立即 | ≤ 5 分钟（自动重建） |
| 质量门禁 | `npm run check` + `npm test` | 不放松 |

**不追求**：把 `/search`、`/api/*`、`/media/*`、后台静态化——它们本来就是动态的。

## 1. 范围

| 路由 | 本次处理 | 备注 |
| --- | --- | --- |
| `/blog/[slug]` | ✅ 预渲染 | 收益最大 |
| `/` | ✅ 预渲染 | 首屏 |
| `/friends`、`/shuoshuo` | ✅ 预渲染 | 只读 D1 |
| `/rss.xml`、`/sitemap.xml`、`/robots.txt` | ✅ 预渲染 | 构建期生成 |
| `/blog`（`?page=` / `?category=`） | ❌ 保持 SSR | 查询串路由，见 §3.3 |
| `/search`、`/friends/apply` | ❌ 保持 SSR | 实时 query |
| `/api/*`、`/media/*`、后台 | ❌ 保持 SSR | 动态能力 |

---

## 2. 阶段 0：修复 4 个实测问题（约 1 天）

> 这一阶段不依赖静态化，可以单独上线、单独回滚。**建议先做完再动架构。**

### 0.1 Astro prefetch 全部 503

**证据**

```text
HTTP/1.1 503 Service Unavailable
Cf-Speculation-Refused: prefetch refused: disabled for worker requests
Vary: sec-purpose
```

浏览器 Network 面板里 `/`、`/friends`、`/search`、`/shuoshuo` 的 prefetch 全部 503。

**根因**：Cloudflare 拒绝对会触发 Worker 的请求做 speculation prefetch。`prefetchStrategy: "hover"` 从未生效。

**改法**

1. [`astro.config.mjs`](../astro.config.mjs)：`prefetch: false`（或直接删掉 `prefetch` 块）。
2. 观察一周请求量后再决定是否自建预取：用 `fetch(url, { priority: "low" })` 手动预取，**不要**用 `<link rel="prefetch">`（那会带 `Sec-Purpose` 又被拒）。
3. 注意：静态化完成后（§5），页面由 assets 层直接返回，prefetch 可能重新可用——届时用 §8 的验证命令复测后再决定是否开启。

**验收**

```bash
curl.exe -sS -o NUL -D - --max-time 20 -H "Sec-Purpose: prefetch" https://ffaff.fun/friends
# 期望：不再出现 503（静态化前可能仍是 503，但页面里已不再发起 prefetch）
```

浏览器 Network 面板中不再出现 prefetch 请求。

**回滚**：恢复 `prefetch` 配置即可，无数据副作用。

### 0.2 浏览器缓存被改成 4 小时

**证据**：线上响应 `Cache-Control: public, max-age=14400, s-maxage=300`，而
[`src/middleware.ts`](../src/middleware.ts) 写的是 300。

**根因**：zone 级 **Browser Cache TTL**（或 Cache Rule 的 Browser TTL）覆盖了源站。

**改法**

1. Cloudflare Dashboard → Caching → Configuration → **Browser Cache TTL** → 改为
   `Respect Existing Headers`。
2. 如果使用了 Cache Rules，检查每条规则的 **Browser TTL** 是否为 `Respect origin`。
3. 代码侧不新增覆盖逻辑：一旦 zone 不再改写，`max-age=300` 就会生效。

**验收**

```bash
curl.exe -sS -o NUL -D - --compressed https://ffaff.fun/blog | Select-String "Cache-Control"
# 期望：public, s-maxage=300, max-age=300, stale-while-revalidate=86400
```

**回滚**：改回原来的 Browser Cache TTL 值。注意这是全局设置，改动前截图留档。

### 0.3 首屏背景图 188 KB PNG

**证据**：`/media/appearance/background/2026-08-05/73f10ca0-....png`，实测 188 061 B，
`Content-Type: image/png`。这张图早于后台上传自动转 WebP 的改造。

**改法**：按 [媒体优化运行手册](./media-optimization.md) ——**在后台重新上传一次原图**，
上传路径会自动转 WebP 并更新 D1 引用。不要直接覆盖 R2 同名对象（`immutable` 缓存会继续返回旧图）。

**验收**

- 首页背景 URL 变为 `.webp`；
- 响应头 `Cache-Control: public, max-age=31536000, s-maxage=31536000, immutable`；
- 体积 ≤ 200 KB（参考：同目录实测 3.8 MB → 167 KB）。

**回滚**：再次上传旧图即可。

### 0.4 CSP 拦截 `data:application/javascript`

**证据**：客户端导航后控制台报

```text
Loading the script 'data:application/javascript,' violates the following Content Security Policy
directive: "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' ..."
```

**根因（已定位）**：这是 **Astro ClientRouter 的哨兵脚本**，不是站点代码。构建产物
`dist/client/_astro/ClientRouter.*.js` 里有：

```js
t && document.body.insertAdjacentHTML(
  "beforeend",
  '<script type="module" src="data:application/javascript,"/>'
);
```

脚本内容为空，且后续监听同时挂了 `onload` 和 `onerror`，所以**被拦截后流程照常继续**。

**结论**：这是**控制台噪音，不是功能故障**。

**改法（二选一）**

- 方案 A（推荐）：**不改 CSP**。在 §8 的检查项里注明"已知噪音"，避免以后重复排查。
- 方案 B（可选）：在 `script-src` 中加入 `data:`。因为站点已允许 `'unsafe-inline'`，
  边际风险很小，但确实放宽了策略；只有在确认噪音影响排障时才做。

**验收**：控制台不再出现 `Refused to … script-src` 之外的**功能**异常（评论、主题、目录高亮仍正常）。

**回滚**：方案 B 回滚 = 移除 `data:`。

---

## 3. 阶段 1：构建期数据源（约 0.5 天）

### 3.1 新增导出脚本

新建 `scripts/export-build-data.mjs`：

- 调用 `wrangler d1 execute DB --remote --json`（本地用 `--local`）；
- 导出：已发布文章全字段、分类、`site_appearance_settings`、说说前 20 条、友链；
- 写入 **`src/generated/build-data.json`**（不要写 `.astro/`——Vite 对该目录的解析不稳定），
  并加入 `.gitignore`；
- 导出 0 篇文章时**退出码非 0**，防止误发布空站。

可见性条件必须与 [`src/lib/public-content.ts`](../src/lib/public-content.ts) 的
`getPublicPostVisibilityCondition()` 保持一致：

```sql
WHERE deleted_at IS NULL
  AND (status = 'published'
       OR (status = 'scheduled' AND publish_at IS NOT NULL
           AND publish_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))
```

> `publish_at` 是 `toISOString()` 格式，不能用 `datetime('now')` 比较（格式不同，字符串比较会出错）。

### 3.2 提交空快照，保证 `npm run check` 可用

`astro check` / `tsc` 在 CI 里先于构建执行，需要该文件存在。
提交一份 `src/generated/build-data.json` 空快照（`{"posts":[],"categories":[],...}`），
CI 在构建前覆盖它。否则 `npm run check` 会因缺少模块失败。

### 3.3 为什么 `/blog` 不静态化

`?page=` / `?category=` 是查询串。静态化后 assets 层按路径匹配，无法命中这些变体；
改成 `/blog/page/2` 会破坏现有外链与 SEO。**本次保留 SSR**，它已有 300 秒边缘缓存，
且 Cache-Control 修复后（§0.2）浏览器缓存也会生效。

**验收**：本地 `node scripts/export-build-data.mjs --local` 生成的文件条数与 D1 一致；
`npm run check` 通过。

---

## 4. 阶段 2：布局去运行时化（约 1 天）

这是静态化里**最容易漏**的一块。目前
[`src/layouts/Base.astro`](../src/layouts/Base.astro) 在顶层：

```ts
import { env } from "cloudflare:workers";
siteAppearance = await getSiteAppearance(getDb(env.DB));
```

**预渲染时没有 `cloudflare:workers`**，必须把数据来源变成参数。

### 4.1 改法

1. `Base.astro` 增加可选 `appearance` prop；仅当未传入时才走运行时加载（SSR 页面行为不变）。
2. 新增 `src/lib/appearance-loader.ts`（**只有 SSR 页面 import**）：

   ```ts
   import { env } from "cloudflare:workers";
   import { getDb } from "@/lib/db";
   import { getSiteAppearance } from "@/lib/site-appearance";

   export function loadAppearance() {
     return getSiteAppearance(getDb(env.DB));
   }
   ```

3. SSR 页面（`/blog`、`/search`、`/friends/apply`、404）调用 `loadAppearance()` 并传入；
   预渲染页面从 `src/generated/build-data.json` 取。
4. 检查 `Header.astro` / `Footer.astro` 是否也需要同一份数据（目前它们通过 props 传递，预计无需改）。

### 4.2 验收

- 改动前后对 `/blog`、`/search` 抓取 HTML，做 `diff`，**除时间戳外应完全一致**；
- `npm run check` / `npm test` 通过。

**回滚**：恢复 `Base.astro` 内部加载逻辑。

---

## 5. 阶段 3：路由预渲染（约 1.5 天）

### 5.1 文章页

`src/pages/blog/[slug].astro`：

```ts
export const prerender = true;

export function getStaticPaths() {
  const data = buildData as BuildData;
  return data.posts.map((post) => ({
    params: { slug: post.slug },
    props: { post },
  }));
}
```

- 移除顶层 `import { env } from "cloudflare:workers"`；
- 正文渲染 `renderSafeMarkdownWithToc()` 保持原样（纯 JS，可在构建期跑）；
- 浏览量计数移到客户端（§6）。

**410 与未知 slug 的处理（必须显式决定）**

预渲染后，未在 `getStaticPaths` 里的 slug 不会被 Worker 命中，Astro 会由 assets 层返回 404。
但 Webmention 规范要求"已删除文章"返回 410。建议在
[`src/middleware.ts`](../src/middleware.ts) 兜底：

```ts
// 仅在 404 且路径形如 /blog/<slug> 时查一次 D1
if (response.status === 404 && /^\/blog\/[^/]+$/u.test(pathname)) {
  const [row] = await db.select({ deletedAt: blogPosts.deletedAt })
    .from(blogPosts).where(eq(blogPosts.slug, slug)).limit(1);
  if (row?.deletedAt) return new Response(GONE_HTML, { status: 410, headers: { "content-type": "text/html; charset=utf-8" } });
}
```

如果不接受这次 D1 查询，替代方案是接受 404 —— 但会降低 Webmention 接收方的展示准确性。

### 5.2 首页 / 友链 / 说说

同样加 `export const prerender = true`，数据从构建快照取。
`/shuoshuo` 只取最近 20 条（与现状一致）。

### 5.3 订阅与站点文件

`src/pages/rss.xml.ts`、`sitemap.xml.ts`、`robots.txt.ts` 改为
`export const prerender = true`，数据同样来自快照。

> 注意 `Astro.site` 在构建期可用（`site: "https://ffaff.fun"` 已在配置里），无需运行时环境。

### 5.4 验收

```bash
npm run build
Get-ChildItem dist/client -Recurse -Filter *.html | Measure-Object   # 应 > 0
```

- `dist/client/blog/<slug>/index.html` 存在；
- 页面内容与线上 SSR 版本一致（可用 `diff` 对比正文部分）；
- 构建日志里没有 `cloudflare:workers` 相关报错。

**回滚**：移除 `prerender` 与 `getStaticPaths`，恢复 SSR 实现。

---

## 6. 阶段 4：浏览量统计移到客户端（约 0.5 天）

**现状**：`shouldCountPostViewOnce()` + `update(blogPosts).set({viewCount: +1})` 在请求时执行。

**改法**

1. 新增 `POST /api/public/posts/:slug/view`（Hono，沿用现有 KV 去重键
   `post:view:dedup:<slug>:<ip>`，TTL 1 小时）。
2. 文章页渲染完成后发一次 `fetch(..., { method: "POST", keepalive: true })`。
3. 接口必须：只对已发布文章计数、失败静默、限流（复用 `src/admin/middleware/rate-limit.ts` 的模式）。

**验收**

- 静态页加载后 D1 `view_count` 自增；
- 同一 IP 一小时内重复刷新只 +1；
- 接口返回 204，且不写入任何 Cookie。

**回滚**：删除客户端调用与接口，把计数放回页面（需同时撤销 §5.1 的预渲染）。

---

## 7. 阶段 5：发布后自动重建（约 0.5 天）

**现状**：[`auto-deploy-from-admin.yml`](../.github/workflows/auto-deploy-from-admin.yml) 中，
后台发文触发的 `repository_dispatch` 会设置 `WEBMENTION_ONLY=1`，**只发 Webmention，不构建不部署**。

**改法**

1. `repository_dispatch`（`source: admin-posts`）改为执行完整 `npm run deploy`；
   Webmention 步骤保留在部署之后。
2. 保留现有 `concurrency: cancel-in-progress: true`，连续发文只保留最后一次构建。
3. 构建失败时只影响静态页更新，Worker 仍是旧版本（Cloudflare 原子部署），不会出现半成品。

**验收**

1. 后台改一篇文章标题 → 观察 Actions 触发；
2. 5 分钟内线上文章页更新；
3. 连续改 3 次，只出现 1 次最终部署（前两次被 cancel）。

**回滚**：恢复 `WEBMENTION_ONLY=1` 分支（静态页会退回"只有重建代码才更新"的状态）。

---

## 8. 阶段 6：静态 HTML 的响应头与 CSP（约 0.5 天 + 0.5 天预研）

### 8.1 问题

`dist/server/wrangler.json` 生成后**没有** `run_worker_first`，默认"静态资源优先"。
预渲染 HTML 会由 assets 层直接返回，**不经过 middleware**，于是 CSP / `X-Frame-Options`
等头全部丢失。

### 8.2 两个方案

| 方案 | 做法 | 代价 |
| --- | --- | --- |
| A（推荐） | 把安全头写进 [`public/_headers`](../public/_headers)，覆盖预渲染路径 | CSP 字符串会出现两份，需防漂移 |
| B | `assets.run_worker_first` 配成路径数组（如 `["/", "/blog/*", "/friends", "/shuoshuo"]`） | 页面请求仍算一次 Worker 调用；需确认 Astro 入口能返回预渲染文件 |

**防漂移措施（方案 A）**：把 CSP 拼装逻辑抽成纯函数（如 `src/lib/security-headers.ts`），
新增单测断言 `public/_headers` 中的 CSP 与函数输出**逐字节一致**，
复用现有 [`tests/unit/static-headers.test.ts`](../tests/unit/static-headers.test.ts) 的模式。

方案 A 的 `_headers` 结构示例（注意本文件要求"每个路径紧跟自己的缩进块"）：

```text
/

  Content-Security-Policy: default-src 'self'; ...
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

/friends
  Content-Security-Policy: default-src 'self'; ...

/shuoshuo
  Content-Security-Policy: default-src 'self'; ...

/blog/*
  Content-Security-Policy: default-src 'self'; ...
```

`_headers` 只对静态资源生效，SSR 路由不受影响；这也是它安全的前提。

### 8.3 预研任务

花半天验证方案 B：本地 `wrangler dev` + 预渲染产物，确认：
`run_worker_first` 命中后，Worker 能否返回预渲染 HTML、且 middleware 的 CSP 生效。
若可行则用 B（少一份 CSP），否则落 A。

### 8.4 验收

```bash
curl.exe -sS -o NUL -D - https://ffaff.fun/blog/11月周记-其四 | Select-String "Content-Security-Policy|X-Frame-Options"
```

两个头都必须存在。

---

## 9. 阶段 7：验收与灰度（约 0.5 天）

### 9.1 上线顺序

1. 阶段 0 单独上线，观察 2–3 天（看 Cache-Control、请求量、控制台）。
2. 阶段 1–2 只改代码不改路由，合并后行为应完全不变。
3. 阶段 3 先只开 `/blog/[slug]`，观察 1 天，再开 `/`、`/friends`、`/shuoshuo`。
4. 阶段 4–6 完成后做一次完整发布演练。

### 9.2 验收清单

- [ ] `dist/client` 里有 HTML，且条数 = 已发布文章数 + 固定页
- [ ] 文章页响应带 `Content-Security-Policy` 与 `X-Frame-Options`
- [ ] `/blog?page=2`、`/blog?category=...` 内容正确
- [ ] `/search?q=...` 不被缓存
- [ ] 已删除文章的 slug 返回 410
- [ ] 浏览量：同一 IP 一小时内只 +1
- [ ] 后台发文 → 5 分钟内静态页更新
- [ ] `npm run check` && `npm test` 全绿
- [ ] 国内 HTTP 测试（itdog.cn）TTFB 对比改造前

### 9.3 回滚矩阵

| 阶段 | 回滚方式 | 影响面 |
| --- | --- | --- |
| 0.1 | 恢复 `prefetch` 配置 | 无 |
| 0.2 | 改回 Browser Cache TTL | 全局缓存头 |
| 0.3 | 重新上传旧图 | 首屏图 |
| 0.4 | 移除 `data:` | CSP |
| 1 | 删除导出脚本与快照 | 无 |
| 2 | 恢复 Base 内部加载 | 全站布局 |
| 3 | 移除 `prerender` | 静态页退回 SSR |
| 4 | 删除接口，计数回服务端 | 浏览量 |
| 5 | 恢复 `WEBMENTION_ONLY` | 发布链路 |
| 6 | 删除 `_headers` 规则 / `run_worker_first` | 安全头 |

---

## 10. 任务清单

| # | 任务 | 依赖 | 预估 | 产出 |
| --- | --- | --- | --- | --- |
| 0.1 | 关闭 prefetch | — | 0.5 h | 配置 |
| 0.2 | Browser Cache TTL 改为 Respect | — | 0.5 h | 控制台 |
| 0.3 | 背景图重传 WebP | — | 0.5 h | 后台操作 |
| 0.4 | 确认 CSP 噪音并记录 | — | 0.5 h | 文档 |
| 1 | 构建期数据导出脚本 | 0.1 | 4 h | `scripts/export-build-data.mjs` |
| 2 | Base 布局去运行时化 | 1 | 8 h | 布局 + loader |
| 3.1 | 文章页预渲染 + 410 兜底 | 2 | 8 h | 路由 |
| 3.2 | 首页/友链/说说预渲染 | 3.1 | 4 h | 路由 |
| 3.3 | RSS/Sitemap/robots 预渲染 | 1 | 2 h | 路由 |
| 4 | 浏览量接口 + 客户端上报 | 3.1 | 4 h | API + 页面 |
| 5 | 发布触发完整重建 | 3 | 4 h | workflow |
| 6 | 静态页安全头（含预研） | 3 | 8 h | `_headers` 或 `run_worker_first` |
| 7 | 灰度与验收 | 全部 | 4 h | 记录 |

**总计约 6 个工作日**，其中阶段 0（1 天）可以立刻独立上线。

## 11. 风险登记

| 风险 | 概率 | 影响 | 缓解 |
| --- | --- | --- | --- |
| 构建期数据与运行时可见性不一致 | 中 | 草稿泄露 / 定时文章消失 | SQL 与 `getPublicPostVisibilityCondition` 对齐 + 构建条数断言 |
| 静态页丢失安全头 | 高（若不处理） | 安全策略失效 | §8 必须作为上线前置条件 |
| 后台改动不触发重建 | 中 | 内容不更新 | §7 + 发布后 5 分钟验收 |
| 构建时间增长 | 低 | 发布变慢 | 先只预渲染文章页；观察构建耗时 |
| 本地 `astro dev` 缺少快照 | 中 | 开发受阻 | `predev` 自动跑 `--local` 导出 |
| 410 / 404 行为退化 | 中 | Webmention 展示错误 | middleware 兜底 + 手动测试 |

## 12. 实施结果（2026-12-01）

### 已完成（代码）

| 阶段 | 结果 |
| --- | --- |
| 0.1 | `astro.config.mjs` 关闭 prefetch；静态化后可复测再决定是否恢复 |
| 0.4 | 定位为 Astro ClientRouter 的空哨兵脚本，未放宽 CSP，仅记录 |
| 1 | 新增 `scripts/export-build-data.ts`、`src/lib/build-data.ts`；快照写入 `src/generated/build-data.json`（已 gitignore） |
| 2 | `Base.astro` / `Post.astro` 改为接收 `appearance`；新增 `src/lib/appearance-loader.ts` 供 SSR 页面使用 |
| 3 | `/`、`/friends`、`/shuoshuo`、`/rss.xml`、`/sitemap.xml`、`/robots.txt` 已预渲染；`/blog/[slug]` 暂时保留 SSR（原因见下） |
| 4 | 曾新增浏览量上报接口，随文章页回退为 SSR 一并移除（SSR 保留服务端计数） |
| 5 | 后台 dispatch 改为完整构建部署；Webmention 传入具体 slug |
| 6 | CSP 抽到 `src/lib/csp-policy.ts`；`public/_headers` 用 `/*` 声明预渲染页面的安全头，并加单测防漂移 |
| 7 | 410 兜底进 middleware；`npm run check` / `npm test` / `npm run build` 通过 |

验证过的产物：`dist/client` 生成 6 篇示例文章页 + 首页 + 友链 + 说说 + 三个订阅文件；
构建日志 `Parsed 26 valid header rules`（无非法规则）。

### 仍需手动完成

1. **阶段 0.2**：Cloudflare Dashboard → Caching → Configuration → Browser Cache TTL
   改为 `Respect Existing Headers`。这是控制台设置，代码无法覆盖；改完用
   `curl -I https://ffaff.fun/blog` 确认 `max-age=300`。
2. **阶段 0.3**：在后台重新上传一次首页背景原图，让它走 WebP 管线。

### 已知限制

- 预渲染输出使用 `build.format: "file"`（`blog/<slug>.html`），因此规范 URL
  `/blog/<slug>`、`/friends` 直接 200，带尾斜杠的地址 307 到规范 URL。
  这是静态资源层的默认路由行为，不需要额外配置。
- 预渲染的 HTML 由 assets 层直出，**不再经过 middleware**；安全头依赖
  `public/_headers` 的 `/*` 规则，改动 CSP 时必须同步 `src/lib/csp-policy.ts`
  （`tests/unit/static-headers.test.ts` 会失败提醒）。
- 本地 `npm run dev` / `npm run build` 会先跑 `data:export:local`；
  本地 D1 缺少迁移时会退化为空快照（先执行 `npm run db:migrate:local`）。
- `/blog` 的分页与分类仍是 SSR，本次未改动。
- 预渲染之后，**任何改变公开内容的后台写操作都必须触发重建**。已统一到
  `src/admin/lib/public-refresh.ts` 的 `refreshPublicContent()`（递增 KV 内容版本号 +
  触发 GitHub Actions），覆盖文章、说说、友链、外观、票面五类写操作；
  `tests/unit/public-refresh.test.ts` 会在新增写操作却漏掉刷新时失败。

### 实施中踩到的两个坑（已修复，勿回退）

1. **预渲染时不能走 middleware 的边缘缓存。**
   Astro 预渲染会真正把页面请求跑一遍 Worker，middleware 里的 Cache API 会把响应写进
   workerd 的本地缓存（`.wrangler/state/v3/cache`）。第二次构建时同一路径命中旧缓存，
   **旧 HTML 会被原样写进 `dist`**，表现为"改了模板但产物不变"。
   现在 middleware 用 `context.isPrerendered` 跳过缓存读写；若本地仍见产物不更新，
   先删 `.wrangler/state/v3/cache` 再构建。

2. **预渲染产物必须每次构建都不同。**
   Cloudflare 静态资源按内容哈希去重。若某次部署被取消，已上传但未进入任何版本清单的
   文件会在后续部署里被误判为"已上传"而跳过，线上表现为 404。
   现在 `astro.config.mjs` 通过 `vite.define` 注入 `__BUILD_ID__`，Base 布局把它写成
   `<meta name="build-id">`，保证每次部署的 HTML 内容都变化、都会重新上传。

### 结论修正：`/blog/*.html` 404 与「首页没文章」是同一个根因

之前的判断（Cloudflare 侧路由/资产清单问题）**是错的**。2026-12-01 复查线上时发现
更严重的现象：首页 0 篇文章、`/rss.xml` 0 个 `<item>`、`/sitemap.xml` 只有 4 条，
而 SSR 的 `/blog` 正常列出 32 篇。

**根因：存在第二条部署链路。** 仓库同时连着 Cloudflare Workers Builds（Dashboard 的
Git 集成），它在每次 push 后会用 `npm run build` 独立构建并部署，而那个环境里：

- 没有远程 D1 凭证 → `prebuild` 的 `data:export:local` 读不到本地 D1；
- 脚本当时"读不到就写空快照" → 用**空快照**构建，首页/RSS/sitemap/友链/说说全空；
- 它的部署**晚于** GitHub Actions（这次是 23:52:43 覆盖 23:47:16），于是线上是空的。

同一机制也解释了当初的 404：文章页还在预渲染时，空快照意味着 `getStaticPaths` 返回 0 篇，
那一版部署里根本不存在 `/blog/*.html`，而 `/friends` 等静态页仍在——与观察完全一致。

**已加的防线**：`scripts/lib/build-data-guard.ts` + `tests/unit/build-data-guard.test.ts`。
CI 环境下本地导出得到空快照时**直接让构建失败**（只有显式声明
`ALLOW_EMPTY_BUILD_DATA=1` 的冒烟构建放行，CI 工作流已声明），这样第二条链路即使还在，
也只会构建失败、不会再把空站推上线。

**仍需手动完成**：Cloudflare Dashboard → Workers & Pages → `astro-blog` → Settings →
Build（Workers Builds / Git 集成）**断开**。它和 `auto-deploy-from-admin.yml` 是重复的
部署者，且永远拿不到 D1 数据。断开后文章页预渲染可以再评估恢复。

自查命令（判断线上是否是"空快照构建"）：

```bash
curl -s https://ffaff.fun/ | grep -c 'href="/blog/'      # 0 = 空快照构建
curl -s https://ffaff.fun/blog | grep -c 'href="/blog/'  # SSR，正常应有值
curl -s https://ffaff.fun/sitemap.xml | grep -c '<loc>'  # 4 = 空快照，正常为 4+N
```

