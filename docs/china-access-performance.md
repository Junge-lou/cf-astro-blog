# 国内访问性能与部署方案（无 ICP 备案）

> 实测时间：2026-11-30（UTC）。目标站点：`https://ffaff.fun`。
> 前提：**没有 ICP 备案，不能使用中国大陆节点**。本文只分析"中国大陆访客慢"的成因，
> 并给出可按顺序执行的方案；执行任一步之前先读第 8 节的风险与回滚。

## 0. 结论

1. **只做 Astro 静态化，不会解决国内慢。** 静态化把 TTFB 从 3–5 秒压到百毫秒级，但 HTML
   仍然要从境外 Cloudflare 节点取，跨境 RTT 与丢包无法消除。
2. **只换 CDN 不静态化，也不会解决。** 回源跨境，缓存一过期就打回原形。
3. 无备案条件下真正有效的组合是：**静态化 + 香港/新加坡边缘（智能 DNS 分线路）+ 回源保护**。
4. 在动架构之前，先修 4 个当前就已经在拖慢站点的具体问题（第 6 节），成本最低、当天可见效。
5. "优选 CNAME / 优选 IP" 只能当实验，不能当方案（第 3.1 节）。

**推荐执行顺序**：第 6 节（低成本修复）→ 第 5 节（静态化）→ 第 4 节（香港边缘 + 智能 DNS）。
每一步都能独立验证、独立回滚，不要跳步一次性全上。

## 1. 实测数据

从境外节点（`CF-Ray` 显示 `LAX`，即请求被路由到洛杉矶）测得：

| 场景 | TTFB | 总耗时 | 说明 |
| --- | --- | --- | --- |
| `/blog` 边缘缓存命中 | ~1.0 s | 1.8 s | `CF-Cache-Status: HIT` + `X-Edge-Cache: HIT` |
| `/blog` 冷渲染 | 3.0–4.7 s | 4.7 s | 走 Worker + D1 + Markdown 渲染 |
| `/search?q=光纤` 实时查询 | 0.8–1.1 s | 1.6 s | 浏览器 h2 实测 |
| `/blog` 浏览器完整加载 | 3.6 s | 5.1 s（DCL）/ 5.4 s（load） | 首屏 |
| 背景图 `appearance/background/*.png` | — | **188 KB PNG** | 2026-08 的存量图，未走 WebP 管线 |
| Astro prefetch（4 个链接） | — | **全部 503** | 见下 |

关键响应头证据：

```text
Cache-Control: public, max-age=14400, s-maxage=300, stale-while-revalidate=86400
CF-Cache-Status: HIT
Age: 53
Vary: Accept-Encoding
```

```text
HTTP/1.1 503 Service Unavailable
Cf-Speculation-Refused: prefetch refused: disabled for worker requests
Vary: sec-purpose
```

浏览器控制台还会出现：

```text
Loading the script 'data:application/javascript,' violates the following
Content Security Policy directive: "script-src 'self' 'unsafe-inline' ..."
```

## 2. 根因排序

1. **跨境网络路径**：免费版 Cloudflare 没有中国大陆节点，国内流量常被 anycast 送到
   LAX/SJC/HKG。跨境 RTT 通常 150–300 ms，高峰期叠加丢包，TLS 握手 + 首字节很容易到 2–4 秒。
2. **Astro prefetch 完全失效**：Cloudflare 明确拒绝对 Worker 路由的 `prefetch`
   （`Cf-Speculation-Refused`）。[`astro.config.mjs`](../astro.config.mjs) 里的
   `prefetchStrategy: "hover"` 一次都没生效，反而每次页面都发出 4–10 个 503 请求。
3. **浏览器缓存被改成 4 小时**：线上实际返回 `max-age=14400`，而
   [`src/middleware.ts`](../src/middleware.ts) 写的是 300。这是 zone 的 **Browser Cache TTL**
   覆盖了源站。后果是 `bumpContentCacheVersion()` 只能失效边缘缓存，**失效不了访客浏览器**，
   发文后最长 4 小时仍可能看到旧页面。
4. **冷渲染成本高**：D1 查询 + Markdown/KaTeX 渲染 + 首次请求冷启动，实测 1–5 秒。
5. **首屏资源偏重**：背景图 188 KB（PNG）+ 头像 99 KB + 封面 72 KB。

## 3. 方案对比

| 方案 | 国内收益 | 成本 / 风险 | 结论 |
| --- | --- | --- | --- |
| Astro 静态化 | TTFB 3–5 s → 0.3–0.8 s | 中：需改数据源与发布流程 | ✅ 必做，但不单独解决跨境 |
| 优选 CNAME / IP | 不稳定，±10–20% | 第三方解析安全风险、随时失效、ToS 灰区 | ⚠️ 仅可试验 |
| 香港 / 新加坡边缘 + 智能 DNS | 国内 30–100 ms | 无备案可用的唯一现实路径 | ✅ 推荐 |
| EdgeOne / ESA 国际版 | 与香港节点相当 | 有免费额度，节点在境外 | ✅ 可选替代 |
| Cloudflare 中国网络 | 最好 | 仅 Enterprise，且需要备案 | ❌ 不适用 |
| 回国 CDN（阿里云/腾讯云/七牛） | 最好 | **必须 ICP 备案** | ❌ 不适用 |

### 3.1 优选 CNAME / IP 为什么不能作为方案

- 原理是把域名指向"到国内路由更好"的 Cloudflare anycast IP。它改变的是"进哪个门"，
  不改变"门后是哪个机房"；Cloudflare 仍按 SNI + anycast 决定落到哪个 PoP。
- 公开优选 IP 列表被大量滥用、随时失效；部分 IP 会直接返回 403。
- 第三方"加速 CNAME"服务等于把域名解析权交给别人，可以被静默劫持——比慢更危险。
- 可以自己花 1–2 小时测几个 IP 作为参考，但**不要写进长期方案，也不要使用不明第三方服务**。

### 3.2 静态化能解决什么、不能解决什么

能解决：

- 每次请求的 Worker + D1 + Markdown 渲染成本（1–5 秒）。
- 让 HTML 变成可以被任意 CDN 缓存的静态文件。
- 让 Astro prefetch 失效这件事不再重要（页面本身就是静态的）。

不能解决：

- 跨境 RTT、丢包、TLS 握手次数。
- 首屏图片体积。

所以静态化是**必要条件**，不是充分条件。

## 4. 推荐架构（无备案）

```text
                     ┌── 国内线路 ──> 香港 / 新加坡边缘（缓存静态 HTML 与资源）
访客 ── 智能 DNS ────┤
                     └── 默认线路 ──> Cloudflare Worker（现有逻辑不变）
```

### 4.1 智能 DNS 分线路

- 使用 DNSPod、阿里云云解析等支持"默认 + 国内/境外"线路的免费套餐即可。
- 国内线路指向香港节点（CNAME 或 A 记录），默认线路保留 Cloudflare。
- 根域名通常不允许 CNAME：优先把节点配成支持根域 CNAME 的服务，或用 A 记录；
  也可以把主域名固定为 `www` 并做 301。
- 切换前把 TTL 降到 60–120 秒，便于回滚。

### 4.2 香港 / 新加坡节点选型

| 选项 | 特点 | 备注 |
| --- | --- | --- |
| 阿里云香港 / 腾讯云香港轻量 | 国内直连质量稳定，30–60 ms（华南） | 需要自己装 Nginx/Caddy |
| CN2 GIA 线路 VPS | 北方也能到 60–100 ms | 价格高，注意商家资质 |
| 腾讯云 EdgeOne 国际版 | 免运维，节点在境外 | 不支持大陆节点，需确认当前套餐的区域 |
| 阿里云 ESA 国际版 | 同上 | 同上 |

### 4.3 节点上的缓存策略

- HTML：`proxy_cache` 遵循 `s-maxage=300`，并开启 `stale-while-revalidate` 与
  `proxy_cache_lock`（防击穿）。
- `/_astro/*`、`/vendor/*`、`/media/*`：长缓存（可以到 30 天）。
- 回源只允许节点的出网 IP：Cloudflare 侧用 WAF 规则校验共享密钥头，并开启
  Authenticated Origin Pulls。
- 节点证书用 Let's Encrypt 自动续期。

### 4.4 双部署（可选但更彻底）

静态化完成后，把 `dist/` 同时部署到 Cloudflare 和香港节点：

- 国内访客直接命中香港节点上的静态文件，**完全不跨境**。
- `/search`、`/api/*`、`/media/*` 由节点反代回 Cloudflare。
- 海外访客仍然走 Cloudflare，两套互不影响。

这是无备案条件下能做到的最好结果。

## 5. Astro 静态化落地方案

> 详细的阶段拆解、任务估算与回滚矩阵见 [混合静态化改造计划](./hybrid-static-plan.md)。

现状：[`astro.config.mjs`](../astro.config.mjs) 是 `output: "server"`，所有页面在请求时读 D1。
**不能简单加 `export const prerender = true`**，因为
[`src/layouts/Base.astro`](../src/layouts/Base.astro) 在顶层 `import { env } from "cloudflare:workers"`
并调用 `getSiteAppearance(env.DB)`——每个页面都依赖运行时环境。

### 5.1 第一步：造构建期数据源

在 `npm run deploy` 的 `astro build` 之前，把渲染需要的数据导出成 JSON：

```bash
npx wrangler d1 execute DB --remote --json \
  --command "SELECT title, slug, content, excerpt, published_at, author_name,
                    featured_image_key, featured_image_alt, meta_title, meta_description,
                    canonical_url, background_mode, background_image_key, background_opacity,
                    background_blur, background_scale, background_position_x,
                    background_position_y, category_id, interaction, interaction_target,
                    interaction_rsvp
             FROM blog_posts
             WHERE deleted_at IS NULL
               AND (status = 'published'
                    OR (status = 'scheduled' AND publish_at IS NOT NULL
                        AND publish_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))
             ORDER BY published_at DESC" \
  > .astro/cache/posts.json
```

> `publish_at` 存的是 JS `toISOString()` 的格式（`2026-11-30T16:00:00.000Z`）。
> 不要用 `datetime('now')` 比较——它输出 `2026-11-30 16:00:00`，字符串比较会因为
> `T` 与空格的大小关系给出错误结果。`strftime('%Y-%m-%dT%H:%M:%fZ','now')` 才是同格式。

> ⚠️ 这里的可见性条件必须与
> [`src/lib/public-content.ts`](../src/lib/public-content.ts) 的
> `getPublicPostVisibilityCondition()` 保持一致。写错方向很危险：
> 放宽会把草稿 / 已删除文章带进静态页，收紧会让定时文章在发布后消失。
> 改动任一侧时同步另一侧，并在构建日志里打印导出条数。

同一份导出里再取分类与站点外观（`site_appearance_settings`），因为
`Base.astro` 的导航、背景图、描述都来自它。

> `wrangler d1 execute --json` 的输出是 `[{ "results": [...] }]`，需要取 `[0].results`。
> CI 里已经有 `CLOUDFLARE_API_TOKEN`，不需要额外凭据。

### 5.2 第二步：路由矩阵

| 路由 | 处理 | 理由 |
| --- | --- | --- |
| `/blog/[slug]` | `prerender = true` + `getStaticPaths()` | 收益最大，32 篇文章就是 32 个静态 HTML |
| `/` | 静态化 | 首屏最关键 |
| `/friends`、`/shuoshuo` | 静态化 | 只读 D1，无个性化 |
| `/rss.xml`、`/sitemap.xml`、`/robots.txt` | 静态化 | 天然适合 |
| `/blog`（分页 / 分类） | **保留 SSR** | `?page=` / `?category=` 是查询串，静态化后无法由 assets 命中 |
| `/search`、`/friends/apply` | 保留 SSR | 依赖实时查询参数 |
| `/api/*`、`/media/*` | 保留 | 本来就是动态 |

分页与分类如果一定要静态化，需要改成路径形式（`/blog/page/2`、`/blog/category/xxx`），
这会影响现有外链与 SEO，建议单独评估，不要和本次改动混在一起。

### 5.3 第三步：必须同步改的代码点

1. **布局去运行时化**
   [`src/layouts/Base.astro`](../src/layouts/Base.astro) 改为接收 `appearance` 参数，
   页面层负责提供：SSR 页面从 D1 取，静态页面从 5.1 的 JSON 取。
   这是静态化里工作量最大、最容易漏的一块。

2. **浏览量统计**
   [`src/pages/blog/[slug].astro`](<../src/pages/blog/[slug].astro>) 里的
   `shouldCountPostViewOnce()` 是服务端写的。静态化后要挪到客户端：

   ```ts
   // 页面内
   fetch(`/api/public/posts/${encodeURIComponent(slug)}/view`, {
     method: "POST",
     keepalive: true,
   });
   ```

   并在 Hono 侧新增对应路由（带上现有的 KV 去重逻辑）。

3. **发布后自动重建**
   [`.github/workflows/auto-deploy-from-admin.yml`](../.github/workflows/auto-deploy-from-admin.yml)
   目前后台发文触发的 `repository_dispatch` 会设置 `WEBMENTION_ONLY=1`，
   **只发 Webmention，不构建不部署**。静态化后必须改成完整重建，否则后台发的文章
   永远不会出现在静态页里。工作流已有 `concurrency.cancel-in-progress`，
   连续发文不会堆积。

4. **安全响应头**
   SSR 时由 [`src/middleware.ts`](../src/middleware.ts) 统一加 CSP 等头。
   注意：`dist/server/wrangler.json` 生成的 `assets` 配置**没有** `run_worker_first`，
   即默认"静态资源优先"——预渲染出来的 HTML 会由 assets 层直接返回，**不会经过 Worker，
   也就不会经过 middleware**。因此必须在 [`public/_headers`](../public/_headers)
   为预渲染 HTML 补一套 CSP/安全头（或显式开启 `run_worker_first: true`，
   代价是每次页面请求仍然消耗一次 Worker 调用）。两种方式二选一，**不要两边都不做**。

### 5.4 第四步：验收

```bash
# 静态页应不再触发 D1：查看 Worker 日志或观察 TTFB
curl -o NUL -w "ttfb:%{time_starttransfer}s total:%{time_total}s\n" https://ffaff.fun/blog/<slug>

# 只在 SSR 路由上出现 X-Edge-Cache
curl -I https://ffaff.fun/blog
curl -I https://ffaff.fun/blog?page=2
```

## 6. 低成本修复（建议先做，不依赖静态化）

### P0-1 关掉失效的 prefetch

Cloudflare 拒绝 Worker 路由的 prefetch，当前配置只会产生 503 噪音。
在 [`astro.config.mjs`](../astro.config.mjs) 里先设为 `prefetch: false`，
再决定是否用 `fetch()` 自己实现 hover 预取（`fetch` 不带 `Sec-Purpose`，不会被拒）。

### P0-2 把 Browser Cache TTL 改成 Respect Existing Headers

Cloudflare Dashboard → Caching → Configuration → Browser Cache TTL。
改完后 `/blog` 应返回 `max-age=300`，发文的版本号失效才会对浏览器生效。

### P0-3 背景图转 WebP

当前首屏背景是 2026-08 的存量 PNG（188 KB）。按
[`docs/media-optimization.md`](./media-optimization.md) 的说明，**在后台重新上传一次原图**
即可自动转 WebP（同目录实测 3.8 MB → 167 KB）。不要直接覆盖 R2 同名对象。

### P0-4 修 CSP 的 `data:` 脚本

浏览器在客户端导航后报 `data:application/javascript` 被 `script-src` 拦截，
说明 ClientRouter 重执行的内联脚本被 CSP 挡掉。要么在 `script-src` 放行 `data:`（不推荐），
要么定位到具体脚本改为同源文件。先复现再决定，不要盲目放宽 CSP。

## 7. 验证清单

- [ ] `curl -I https://ffaff.fun/blog` 返回 `max-age=300`
- [ ] 浏览器 Network 面板不再出现 prefetch 503
- [ ] 首屏背景图体积 < 200 KB 且为 WebP
- [ ] 国内测试（itdog.cn / 17ce 的 HTTP 测试）TTFB 与全国平均
- [ ] `/blog?page=2`、`/blog?category=...` 内容正确（缓存键没有串页）
- [ ] `/search?q=...` 不被缓存
- [ ] 发文后 5 分钟内首页 / 文章页更新
- [ ] `npm test -- tests/unit/edge-cache-key.test.ts tests/unit/static-headers.test.ts`

## 8. 风险与回滚

| 改动 | 风险 | 回滚 |
| --- | --- | --- |
| 关闭 prefetch | 导航少一次预取，可能略慢 | 恢复 `prefetch` 配置 |
| 静态化 | 发布延迟、后台改动不实时、浏览量统计失效 | 移除 `prerender` 与 `getStaticPaths`，恢复 SSR |
| 智能 DNS 分线路 | 线路判断错误导致部分用户回源失败 | 删除线路记录，TTL 已提前降到 60–120 s |
| 香港节点反代 | 节点故障即国内不可用 | 保留 Cloudflare 默认线路，切换 TTL 后立即生效 |

**不要做的事**：

- 不要开全站 Cache Everything。
- 不要开 Workers Cache（会把原本免费的静态资源请求计费，且默认按 Worker 版本清空缓存）。
- 不要用第三方"优选 CNAME"服务。
- 不要在根域上强行 CNAME（除非服务商明确支持）。

## 9. 实测命令

```powershell
# 首字节与总耗时
curl.exe -sS -o NUL --compressed --max-time 40 `
  -w "code:%{http_code} ttfb:%{time_starttransfer}s total:%{time_total}s size:%{size_download}`n" `
  "https://ffaff.fun/blog"

# 缓存状态与边缘节点
curl.exe -sS -o NUL -D - --compressed --max-time 40 "https://ffaff.fun/blog" |
  Select-String "HTTP/|CF-Cache-Status|Age:|CF-Ray|X-Edge-Cache|Cache-Control"

# 复现 prefetch 503
curl.exe -sS -o NUL -D - --max-time 30 -H "Sec-Purpose: prefetch" "https://ffaff.fun/friends"
```

> 注意：用 HTTP/1.1 且不带 `Accept-Encoding` 时，曾观察到部分 SSR 响应体不结束
> （浏览器 h2 正常）。排查时优先用浏览器或带 `--compressed` 的 curl，
> 但也应关注非浏览器客户端（爬虫、RSS 阅读器）是否受影响。
