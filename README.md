# cf-astro-blog

> 基于 Astro 7 + Hono + Cloudflare Workers 的全栈博客站点，内置管理后台、Markdown 写作流、友链审核、Webmention、AI 端点与 MCP 服务。

[快速部署](#5-快速部署) · [日常使用](#6-日常使用) · [发文方式](./docs/posting-workflows.md) · [维护手册](./docs/maintenance-guide.md) · [部署链路改造](./docs/workers-builds-single-deployer-plan.md) · [代码清理记录](./docs/code-review-cleanup-2026-12-01.md) · [说说分页](./docs/shuoshuo-history-pagination.md) · [媒体优化](./docs/media-optimization.md) · [国内访问优化](./docs/china-access-performance.md) · [架构对比与偏差](./docs/architecture-vs-mainstream.md) · [官方建议核对](./docs/official-guidance-astro-hono-workers.md) · [发布记录](./docs/release-notes.md)

---

## 1. 项目简介

`cf-astro-blog` 是一个部署在 Cloudflare Workers 上的 **SSR 博客系统**，具备完整的后台管理能力。你可以通过 Markdown 文件编写文章，通过管理后台进行内容管理、媒体上传、友链审核与站点外观定制，无需搭建独立服务器。

**核心设计理念**：写作优先、界面克制、运维自动化。

---

## 2. 功能清单

### 📝 内容写作

- **Markdown 写作**：文章**真源是 D1**。`content/posts/` 只是 `scripts/sync-local-posts.mjs`
  从 D1 拉下来的**本地副本**（该目录已加入 `.gitignore`，不会提交）。支持 YAML frontmatter
  （分类、标签、SEO、封面图、置顶、背景覆盖等）；改动要经 `npm run sync:posts` 回写 D1 才生效
- **本地同步脚本**：`npm run sync:posts` 将 Markdown 同步到远程 D1 数据库
- **内置管理后台**：`/admin` 路径提供文章 CRUD、富文本编辑、状态管理（草稿/已发布/定时发布）
- **KaTeX 数学公式**：行内与块级公式渲染
- **代码块增强**：语法高亮、行号、复制按钮
- **Mermaid 图表**：通过 `diagram-render.js` 支持

### 🎨 站点外观

- **全局背景**：支持上传背景图，可调不透明度、模糊、缩放与焦点
- **Hero 区域**：自定义标题、副标题、引导按钮、信号卡片
- **导航栏**：支持静态链接或动态链接配置
- **卡片表面**：Hero 卡片、文章卡片、侧边栏面板的独立透明度与模糊控制
- **文章级背景覆盖**：单篇文章可独立设置背景模式（跟随全局 / 使用封面图 / 自定义背景）
- **明暗主题**：自动跟随系统偏好，支持手动切换

### 🔗 友链与社交

- **友链申请页**：`/friends` 提供公开申请表单（Turnstile 人机验证）
- **后台审核**：通过/拒绝，支持审核备注
- **头像代理**：安全代理外部头像，防止隐私泄露与 SSRF
- **友链展示**：审核通过后在前台展示

### 💬 互动

- **Webmention**：接收外部站点的引用与回应，渲染在文章页「回应」区块
- **自动外发**：发文后由 GitHub Actions 扫描正文外链并投递 Webmention
- 不内置评论区、无第三方评论服务、读者邮箱不入库

### 📊 数据与分析

- **访问统计**：文章阅读量、页面 PV/UV（基于 IP + UA 去重）
- **后台看板**：`/admin/dashboard` 展示关键指标
- **公开分析端点**：可选的公开统计数据接口

### 🤖 AI 与 MCP

- **OpenAI 兼容 API**：`/api/public-ai` 提供公开 AI 调用端点（可配速率限制）
- **内部 AI 端点**：管理后台集成的 AI 能力
- **MCP 服务器**：`/api/mcp` 提供 Model Context Protocol 服务端，支持 Bearer Token 认证与审计日志

### 🔐 安全

- **JWT 鉴权**：基于 `jose` 的密钥校验，启动时强制检测弱密钥
- **PBKDF2 密码哈希**：通过 `npm run hash:password` 生成
- **Turnstile 人机验证**：登录页与友链申请页可选启用
- **速率限制**：登录限流、AI 端点限流、MCP 限流
- **CSRF 防护**：管理后台 API 全部校验 Origin / Referer
- **安全头**：CSP、X-Content-Type-Options 等
- **Markdown 安全渲染**：使用 `sanitize-html` 过滤 XSS

### 🔍 搜索

- **服务端实时搜索**：`/search` 直查 D1 数据库，发文后立即可检索
- **多维筛选**：关键词、分类、标签、发布日期范围

### 📡 SEO 与 Feed

- **Sitemap**：`/sitemap.xml` 自动生成
- **RSS**：`/rss.xml` 提供全文订阅
- **Meta 标签**：每篇文章支持自定义 title / description / keywords
- **Canonical URL**：支持跨站转载规范链接

### 🛠️ 运维工具

- **发文免部署**：内容存于 D1，SSR 直读 + 内容版本号缓存失效，发文秒级生效
- **构建分析**：`npm run build:analyze` 输出各模块体积
- **数据库迁移**：手写 SQL 迁移（`drizzle/` 目录），`wrangler d1 migrations` 统一应用
- **种子数据**：`npm run db:seed:remote` 初始化基础数据
- **健康检查**：Worker 内置健康检查端点

---

## 3. 技术栈

| 层次 | 技术 |
| ------ | ------ |
| **框架** | Astro 7（SSR mode） |
| **API 层** | Hono（集成于 Astro 中间件） |
| **数据库** | Cloudflare D1（SQLite）+ Drizzle ORM |
| **文件存储** | Cloudflare R2 |
| **会话/KV** | Cloudflare Workers KV |
| **部署** | Cloudflare Workers（静态资源走 assets 层，不是 Pages） |
| **样式** | 原生 CSS（无框架依赖） |
| **字体** | 正文/标题：Times New Roman + 系统宋体；票面：Lora、Cormorant Garamond、Playfair Display、Space Grotesk |
| **数学** | KaTeX |
| **搜索** | D1 服务端检索（SSR） |
| **检查** | Biome（lint + format） |
| **类型** | TypeScript 7（`tsc` CLI，`npm run typecheck`）+ TypeScript 6 API（`@astrojs/check` 依赖）+ `@astrojs/check` |

---

## 4. 环境要求

| 依赖 | 版本要求 |
| ------ | ---------- |
| **Node.js** | ≥ 24（`package.json` 的 `engines` 已声明；CI 与部署工作流、`.nvmrc` 均用 26 LTS） |
| **npm** | ≥ 9 |
| **Cloudflare 账号** | 需开通 Workers Paid 计划（D1 / R2 / KV 均需） |
| **Wrangler CLI** | 建议最新版（`npx wrangler --version`） |

---

## 5. 快速部署

> **在开始之前**：请确保你已拥有 [Cloudflare 账号](https://dash.cloudflare.com/) 并开通 Workers Paid 计划（D1 / R2 / KV 均需付费计划）(日常访问量不高,不扣钱)。

---

### 5.1 克隆与安装

```bash
git clone https://github.com/Junge-lou/cf-astro-blog.git
cd cf-astro-blog
npm install
```

---

### 5.2 创建 Cloudflare 基础资源

项目依赖 3 个 Cloudflare 资源绑定，需先在账号下创建，再将 ID 填入 `wrangler.jsonc`。

#### 5.2.1 创建 D1 数据库

```bash
npx wrangler d1 create blog
```

输出示例：

```
✅ Successfully created DB 'blog' in region APAC
database_id = 94446958-b781-48c0-913f-4003e54c3f99
```

将输出的 `database_id` 填入 `wrangler.jsonc` → `d1_databases[0].database_id`。

#### 5.2.2 创建 R2 存储桶

```bash
npx wrangler r2 bucket create blog-media
```

将 `wrangler.jsonc` → `r2_buckets[0].bucket_name` 设为 `"blog-media"`（与你创建的桶名一致）。

#### 5.2.3 创建 KV 命名空间

```bash
npx wrangler kv namespace create SESSION
```

输出示例：

```
✅ Successfully created namespace 'SESSION'
id = 6e47bbd68a64499c8f26106a30e8a55b
```

将输出的 `id` 填入 `wrangler.jsonc` → `kv_namespaces[0].id`。

#### 5.2.4 资源绑定摘要

修改后 `wrangler.jsonc` 中应包含：

```jsonc
{
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "blog",
      "database_id": "<你的 D1 database_id>",
      "migrations_dir": "drizzle"
    }
  ],
  "r2_buckets": [
    {
      "binding": "MEDIA_BUCKET",
      "bucket_name": "blog-media"
    }
  ],
  "kv_namespaces": [
    {
      "binding": "SESSION",
      "id": "<你的 KV namespace id>"
    }
  ]
}
```

> **注意**：`binding` 名称 `DB`、`MEDIA_BUCKET`、`SESSION`、`ASSETS` 为项目硬编码，不可修改。

---

### 5.3 完整配置清单

项目运行时需要读取大量环境变量。以下按配置方式分类列出 **所有变量**。

#### 5.3.1 配置方式说明

| 配置途径 | 适用场景 | 安全性 |
| ---------- | ---------- | -------- |
| `wrangler.jsonc` → `vars` | 非敏感变量，可随代码提交 | 明文 |
| Cloudflare Dashboard → **Secrets** | 密钥、Token、密码哈希 | 加密存储 |
| `wrangler secret put` 命令 | 同上，命令行操作 | 加密存储 |
| 本地 `.dev.vars` 文件 | 仅本地开发，**已加入 .gitignore** | 明文（不提交） |

#### 5.3.2 全部变量一览

##### Cloudflare 资源绑定（在 `wrangler.jsonc` 中配置，非环境变量）

| 绑定名 | 类型 | 说明 | 必需 |
| -------- | ------ | ------ | :----: |
| `DB` | D1Database | 文章、分类、标签、设置等数据存储 | ✅ |
| `MEDIA_BUCKET` | R2Bucket | 媒体文件（图片、封面图）存储 | ✅ |
| `SESSION` | KVNamespace | 后台会话 Token 存储与登录限流 | ✅ |
| `ASSETS` | Fetcher | Cloudflare Pages 自动注入，无需手动配置 | ✅ |

##### 普通环境变量（配置在 `wrangler.jsonc` → `vars`，可随代码提交）

| 变量名 | 类型 | 说明 | 示例值 | 必需 |
|--------|------|------|--------|:----:|
| `SITE_URL` | string | 站点完整 URL，用于 RSS / Sitemap / OAuth 回调 | `"https://ffaff.fun"` | ✅ |
| `TURNSTILE_SITE_KEY` | string | Turnstile 人机验证的 Site Key（公开） | `"0x4AAAAAAD..."` | 可选 |

##### 机密变量（通过 Dashboard Secrets 或 `wrangler secret put` 配置）

###### 🔑 后台认证（核心必需）

| 变量名 | 说明 | 生成方式 | 必需 |
| -------- | ------ | ---------- | :----: |
| `JWT_SECRET` | JWT 签名密钥，长度必须 ≥ 32 字符 | `openssl rand -hex 32` | ✅ |
| `ADMIN_USERNAME` | 后台登录用户名 | 自定义，如 `"admin"` | ✅ |
| `ADMIN_PASSWORD_HASH` | 后台密码的 PBKDF2 哈希值 | `npm run hash:password -- 你的密码` | ✅ |

###### 🐙 GitHub OAuth 登录（可选，配置后可通过 GitHub 账号一键登录）

| 变量名 | 说明 | 生成方式 | 必需 |
| -------- | ------ | ---------- | :----: |
| `ADMIN_GITHUB_LOGIN` | 允许登录的 GitHub 用户名 | 你的 GitHub 用户名 | 可选 |
| `GITHUB_OAUTH_CLIENT_ID` | GitHub OAuth App 的 Client ID | 在 GitHub 创建 OAuth App 获取 | 可选 |
| `GITHUB_OAUTH_CLIENT_SECRET` | GitHub OAuth App 的 Client Secret | 在 GitHub 创建 OAuth App 获取 | 可选 |
| `GITHUB_OAUTH_REDIRECT_URI` | OAuth 回调地址 | 默认自动构建设为 `https://你的域名/api/auth/github/callback`，通常无需手动配置 | 可选 |

> **GitHub OAuth App 创建步骤**：
>
> 1. 访问 [GitHub → Settings → Developer settings → OAuth Apps](https://github.com/settings/developers)
> 2. 点击 **New OAuth App**
> 3. 填写：
>    - **Application name**：任意名称，如 `My Blog Admin`
>    - **Homepage URL**：你的站点 URL，如 `https://ffaff.fun`
>    - **Authorization callback URL**：`https://你的域名/api/auth/github/callback`
> 4. 创建后获取 **Client ID**，再点击 **Generate a new client secret** 获取 **Client Secret**

###### 🛡️ Turnstile 人机验证（可选）

| 变量名 | 说明 | 生成方式 | 必需 |
|--------|------|----------|:----:|
| `TURNSTILE_SECRET_KEY` | Turnstile 的 Secret Key | 在 Cloudflare Dashboard → Turnstile 创建站点获取 | 可选 |

> **Turnstile 创建步骤**：
>
> 1. 访问 [Cloudflare Dashboard → Turnstile](https://dash.cloudflare.com/?to=/:account/turnstile)
> 2. 点击 **Add Site**
> 3. 填写域名，选择 Widget Type（推荐 **Managed**）
> 4. 获取 **Site Key**（填入 `vars.TURNSTILE_SITE_KEY`）和 **Secret Key**（填入 Secrets `TURNSTILE_SECRET_KEY`）

###### 🤖 AI 端点（可选，用于后台 AI 写作辅助与公开 API）

| 变量名 | 说明 | 必需 |
| -------- | ------ | :----: |
| `AI_INTERNAL_API_KEY` | 后台内部 AI 调用的 API Key | 可选 |
| `AI_PUBLIC_API_KEY` | 公开 AI 端点 `/api/public-ai` 的鉴权 Key | 可选 |
| `PUBLIC_AI_RATE_LIMIT_PER_MINUTE` | 公开 AI 每分钟每 IP 限流次数（默认 10） | 可选 |
| `PUBLIC_AI_DAILY_LIMIT_PER_IP` | 公开 AI 每日每 IP 限额（默认 100） | 可选 |

> 公开 AI 端点提供 OpenAI 兼容的 Chat Completions 接口，可用于第三方客户端接入。

###### 🔌 MCP 服务（可选，Model Context Protocol 服务端）

| 变量名 | 说明 | 必需 |
| -------- | ------ | :----: |
| `MCP_BEARER_TOKEN` | MCP 服务的 Bearer Token 鉴权密钥 | 可选 |
| `MCP_RATE_LIMIT_PER_MINUTE` | MCP 每分钟限流次数（默认 30） | 可选 |
| `MCP_AUTH_FAIL_LIMIT_PER_MINUTE` | MCP 认证失败限流阈值（默认 10） | 可选 |
| `MCP_AUTH_BLOCK_SECONDS` | MCP 认证失败封禁时长（秒，默认 300） | 可选 |

> MCP 服务部署在 `/api/mcp`，可通过 VS Code、Claude Desktop 等 MCP 客户端连接。Bearer Token 建议使用 `openssl rand -hex 32` 生成。

###### 🚀 内容写入后的公开刷新

内容存于 D1，公开页面由 Worker SSR 直读数据库。发文 / 改文 / 删文时：

1. Worker 递增 KV 中的内容版本号，边缘缓存键随版本号变化，旧缓存立即失效（秒级生效）
2. 调用 Cloudflare Workers Builds Deploy Hook，让首页、友链、说说、RSS、sitemap 等预渲染内容重新构建
3. 可选触发 GitHub Actions 轻量任务，按 W3C Webmention 规范重发该文章正文全部外链（`scripts/send-webmentions.mjs --slug=xxx`）：
   - **发文/更新**（规范 3.1.4）：全文扫描外链（不再局限于摘要前 220 字符），重新发现 endpoint 并发送
   - **删除**（规范 3.1.5）：文章页返回 `410 Gone`，同时按原链接重发，接收方重新验证后自动移除展示

> Workers Builds 是唯一生产部署者。`WORKERS_BUILD_DEPLOY_HOOK_URL` 未配置时，SSR 内容仍立即生效，但预渲染页面不会自动更新。

---

### 5.4 密钥生成速查

在项目根目录执行以下命令生成所需密钥：

```bash
# ─── JWT 签名密钥（必需） ────────────────────────────────
openssl rand -hex 32

# ─── 后台密码哈希（必需） ────────────────────────────────
npm run hash:password -- 你的密码

# ─── MCP Bearer Token（可选） ─────────────────────────────
openssl rand -hex 32

# ─── Webhook Secret（可选） ──────────────────────────────
openssl rand -hex 32
```

---

### 5.5 互动（Webmention）

本站**没有内置评论区**，互动只走 [Webmention](https://www.w3.org/TR/webmention/)：
别人在各自站点引用你的文章，通知推过来后，互动会显示在文章页的「回应」区块。

> 协议依据、查询参数细节、CSP 与踩坑记录见 [`docs/webmention.md`](docs/webmention.md)。
> 手动测试步骤（含可直接复制的测试文章、负例与排错表）见 [`docs/webmention-manual-test.md`](docs/webmention-manual-test.md)。

#### 5.5.1 接收

前端 `src/components/WebmentionPanel.astro` 直接读 webmention.io 的 JF2 接口
（`https://webmention.io/api/mentions.jf2`），收件地址由 `BaseHead.astro` 里的
`<link rel="webmention">` 声明，因此**不需要任何额外部署**。面板是纯客户端渲染，
接口挂掉只会让区块空着，不影响文章本身。

#### 5.5.2 发送

`scripts/send-webmentions.mjs` 从 D1 读文章正文、渲染成临时 RSS，再用
`@remy/webmention` 扫描外链并逐个投递。GitHub Actions 只负责 Webmention：

- 后台写入触发 `repository_dispatch`：只补发这一篇（`--slug=xxx`）；
- 在 Actions 页面手动运行：默认补发最近 5 篇；
- GitHub Actions 不构建、不部署 Worker。

手动执行：

```bash
node scripts/send-webmentions.mjs --remote                  # 全部已发布文章
node scripts/send-webmentions.mjs --remote --slug=文章slug   # 单篇
```

投递失败只打日志、不影响发文；对方站点未实现 Webmention 端点时直接跳过。

#### 5.5.3 CSP

`src/middleware.ts` 的 `connect-src` 与 `frame-src` 必须放行 `https://webmention.io`，
且 `form-action` 需要允许它（无 JS 时的表单兜底会直接 POST 过去），
否则面板会静默空白或按钮点了没反应。

#### 5.5.4 审核（在 webmention.io 后台，不在本站）

本站**没有** Webmention 后台页面。审核开关在 webmention.io：登录后进入该站点的
设置页，看 **Moderation → Hold new webmentions for review**：

| 选项 | 含义 |
| --- | --- |
| publish at once | 验证通过立刻公开（默认）。任何人都能往你的页面写昵称、头像和链接 |
| hold first-time senders | 陌生来源域第一次要审，批准过一次后该域放行 |
| hold everything | 每条都要手动放行 |

**推荐 `hold first-time senders`**：全放开等于把页面交给陌生人；全锁死则很可能忘了
去审，导致「回应」区块永远是空的——这比不装 Webmention 还糟。

被 hold 的条目**不在 API、也不在 web hook 里**，所以文章页看不到，需要在
webmention.io 的 review 页面放行。在后台删除某条时会同时屏蔽它的 source URL，
可在 Settings → Blocklists 里解除。

同一个页面上另外两项建议保持默认：

- **Archive avatars（保持勾选）**：头像副本由 webmention.io 托管，读者浏览器不会
  直连作者站点，且作者换头像后旧提及不会裂图。
- **Web hook**：留空即可。若以后想让「有人提及我」发邮件通知，这里是唯一的回调
  接入点（本站目前没有这个端点）。

---

### 5.6 配置 Workers Builds 唯一部署链路

Cloudflare Workers Builds 是唯一生产部署者。GitHub Actions 只运行 CI 与 Webmention，
不得再执行 `wrangler deploy` 或 `npm run deploy`。

#### 5.6.1 Workers Builds 设置

在 Cloudflare Dashboard → Worker → **Settings → Builds** 中确认：

| 设置 | 值 |
| --- | --- |
| 生产分支 | `main` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |

Workers Builds 会注入 `WORKERS_CI=1`。项目的预构建脚本因此自动执行
`data:export`（远程 D1），而不是本地导出。

在 **Build variables and secrets** 中添加：

| 名称 | 说明 |
| --- | --- |
| `BUILD_D1_API_TOKEN` | 仅用于构建期读取 D1；至少需要目标数据库读取权限 |

该令牌只注入给 `wrangler d1 execute --remote` 子进程，不会覆盖部署阶段使用的
Workers Build Token。

#### 5.6.2 后台内容重建 Hook

在 **Settings → Builds → Deploy Hooks** 创建一个 `main` 分支 Hook，然后把 URL
保存为 Worker Secret：

```bash
npx wrangler secret put WORKERS_BUILD_DEPLOY_HOOK_URL
```

Deploy Hook URL 本身是凭据，不要提交到仓库。后台文章、说说、友链、外观和票面写操作
都会通过 `waitUntil()` 触发它。

#### 5.6.3 GitHub Actions 的剩余职责

`.github/workflows/ci.yml` 负责类型检查、Lint、测试和非部署冒烟构建。
`.github/workflows/webmention.yml` 只负责补发 Webmention。

Webmention 工作流需要：

| Secret 名 | 说明 |
| --- | --- |
| `CLOUDFLARE_D1_READ_TOKEN` | 仅允许读取 D1，不需要 Workers 部署权限 |

Worker 侧触发 Webmention 还需要：

| Secret 名 | 说明 |
| --- | --- |
| `WEBMENTION_DISPATCH_URL` | GitHub `repository_dispatch` 接口 |
| `WEBMENTION_DISPATCH_TOKEN` | 仅允许向该仓库发送 dispatch 的 GitHub Token |
| `WEBMENTION_DISPATCH_EVENT_TYPE` | 默认 `rebuild-search-index` |

旧 `AUTO_DEPLOY_WEBHOOK_URL` / `AUTO_DEPLOY_WEBHOOK_SECRET` /
`AUTO_DEPLOY_GITHUB_EVENT_TYPE` 继续作为过渡回退；配置新名称后可删除旧 Secret。
如果不需要自动 Webmention，可以不配置这些变量，不影响内容写入或 Workers Builds 重建。

---

### 5.7 初始化数据库

```bash
# 执行远程迁移（创建所有表）
npm run db:migrate:remote

# 可选：导入种子数据（初始化分类、标签等）
npm run db:seed:remote
```

---

### 5.8 本地开发环境配置

在项目根目录创建 `.dev.vars`（已加入 `.gitignore`，不会提交）：

```bash
# .dev.vars —— 仅用于本地 `wrangler dev` / `astro dev`
JWT_SECRET=你的JWT密钥
ADMIN_USERNAME=admin
ADMIN_PASSWORD_HASH=你的密码哈希
SITE_URL=http://localhost:4321

# 以下均为可选，按需配置
# ADMIN_GITHUB_LOGIN=你的GitHub用户名
# GITHUB_OAUTH_CLIENT_ID=你的ClientID
# GITHUB_OAUTH_CLIENT_SECRET=你的ClientSecret
# TURNSTILE_SITE_KEY=
# TURNSTILE_SECRET_KEY=
# AI_INTERNAL_API_KEY=
# AI_PUBLIC_API_KEY=
# MCP_BEARER_TOKEN=
```

本地开发：

```bash
npm run dev        # 启动 Astro 开发服务器（http://localhost:4321）
```

---

### 5.9 修改站点配置

编辑 `astro.config.mjs` 中的 `site` 字段：

```js
site: "https://your-domain.com",
```

`wrangler.jsonc` 中 `vars` 的 `SITE_URL` 也应同步更新（站点名称等展示信息在 `src/lib/types.ts` 的 `siteConfig` 中配置）。

---

### 5.10 首次部署

```bash
npm run deploy
```

此命令将依次执行（与 `package.json` 的 `deploy` 脚本一致）：

1. **远程数据库迁移** — `npm run db:migrate:remote`
2. **远程 D1 导出** — `npm run data:export`
3. **Astro 构建** — `astro build`
4. **构建分析** — `node scripts/analyze-build.mjs --json`
5. **部署到 Cloudflare** — `wrangler deploy`

> `npm run deploy` 只用于本地应急/首次部署。正常生产发布走 Workers Builds，
> 不要在 GitHub Actions 中重新启用该命令。

---

### 5.11 配置自定义域名

1. 在 Cloudflare Dashboard → Workers & Pages → 你的项目 → **Custom Domains** 中添加域名
2. 确保域名已接入 Cloudflare DNS（NS 指向 Cloudflare）
3. 更新 `vars.SITE_URL` 为你的域名（如 `https://ffaff.fun`）
4. 重新部署使配置生效

---

### 5.12 部署检查清单

部署完成后，逐项验证以下功能：

- [ ] 首页正常加载（`https://你的域名/`）
- [ ] 后台登录页可访问（`https://你的域名/admin/login`）
- [ ] 使用配置的用户名/密码可成功登录
- [ ] 可在后台创建/编辑文章
- [ ] 可上传媒体文件（R2 存储桶正常）
- [ ] 文章列表页正常显示（`https://你的域名/blog`）
- [ ] 搜索功能可用（`https://你的域名/search`）
- [ ] RSS Feed 可访问（`https://你的域名/rss.xml`）
- [ ] Sitemap 可访问（`https://你的域名/sitemap.xml`）
- [ ] 友链申请页正常（`https://你的域名/friends`）
- [ ] Workers Builds 最近一次生产构建成功
- [ ] `WORKERS_BUILD_DEPLOY_HOOK_URL` 已配置且能触发新构建
- [ ] 文章页「回应」区块正常渲染（Webmention 面板可加载）

---

## 6. 日常使用

### 6.1 写文章

**推荐：直接用管理后台 `/admin` 写作**，内容直接存入 D1，无需同步步骤。

如果偏好本地 Markdown 工作流，`.md` 文件的 frontmatter 格式如下：

```markdown
---
title: 我的第一篇文章
status: published
publishedAt: '2026-06-03'
excerpt: 这是一篇示例文章
authorName: Admin
category: 技术
tags: [Astro, Cloudflare]
---
文章正文...
```

两种本地工作流的区别（**真源都是 D1，不是文件**）：

| 方式 | 命令 | 说明 |
| --- | --- | --- |
| 从 D1 拉取后编辑 | `npm run export:posts` → 改 `content/posts/` → `npm run sync:posts` | `content/` 是本地副本，已被 `.gitignore` 忽略 |
| 直接回写 | 改 `content/posts/` → `npm run sync:posts` | 同步脚本只管理 `source='file'` 的文章 |

> ⚠️ 只改 `content/posts/` 里的文件、不执行 `sync:posts`，线上不会有任何变化。

### 6.2 本地开发

```bash
npm run dev
```

本地开发时会自动同步 Markdown 文章到本地 D1 数据库。

### 6.3 管理后台

部署后访问 `https://your-domain.com/admin`，使用配置的用户名和密码登录。

后台功能包括：

- **仪表盘**：关键数据概览
- **文章管理**：新建、编辑、删除、状态管理
- **分类/标签**：分类管理（支持父子层级）
- **媒体库**：上传图片到 R2，获取引用路径
- **友链审核**：审核友链申请
- **站点外观**：自定义背景、Hero、导航、卡片样式
- **说说**：发布短内容
- **AI 端点**：管理 AI 模型端点配置
- **MCP**：管理 MCP 开关与审计日志
- **分析**：查看访问统计

### 6.4 仅更新内容（不改数据库结构）

内容变更不触发部署（见 5.3.2「发文免部署」），同步完成即生效：

```bash
npm run sync:posts
```

### 6.5 更新数据库结构

```bash
# 1. 在 drizzle/ 下手写 00NN_描述.sql
#    （不要用 npm run db:generate——journal 未登记历史迁移，生成会整体重放导致线上失败，
#     详见 docs/maintenance-guide.md §1）
# 2. 部署后执行远程迁移
npm run db:migrate:remote
```

---

## 7. 项目结构速览

```
cf-astro-blog/
├── content/posts/        # 本地文章工作副本（D1 为真源，gitignore 不提交）
├── src/
│   ├── pages/            # 前端页面（Astro）
│   │   ├── index.astro   # 首页
│   │   ├── blog/         # 文章列表 & 详情
│   │   ├── friends.astro # 友链页
│   │   ├── search.astro  # 搜索页
│   │   ├── api/          # 公开 API
│   │   └── rss.xml.ts    # RSS
│   ├── admin/
│   │   ├── app.ts        # Hono 管理后台应用
│   │   └── routes/       # 后台 API 路由
│   ├── components/       # Astro 组件
│   ├── db/schema.ts      # Drizzle 数据库 Schema
│   ├── lib/              # 工具库
│   ├── layouts/          # 页面布局
│   └── styles/           # 全局样式
├── public/               # 静态资源 & 客户端 JS
├── drizzle/              # 数据库迁移文件
├── scripts/              # 运维脚本
├── wrangler.jsonc        # Cloudflare 部署配置
└── astro.config.mjs      # Astro 配置
```

---

## 8. 注意事项

1. **D1 数据不会因部署被清空**，仅 migration 会修改表结构。
2. **机密变量请用 Dashboard Secrets 或 `wrangler secret put` 配置**，不要写入 `wrangler.jsonc` 或 `.dev.vars` 并提交到仓库（`.dev.vars` 已加入 `.gitignore`）。
3. **资源绑定名称 `DB`、`MEDIA_BUCKET`、`SESSION`、`ASSETS` 不可修改**，否则运行时会因绑定名不匹配而报错。
4. **Turnstile 为可选功能**：不配置时登录无验证码，友链申请页会显示提示但不阻止提交。
5. **首次部署前**务必执行 `npm run db:migrate:remote` 创建表结构。
6. **`content/posts/` 不是文章的真源**：它是从 D1 同步下来的本地副本，且已被 `.gitignore` 忽略。
   直接改那里的文件不会有任何效果，必须执行 `npm run sync:posts` 回写 D1；也可以完全跳过它、
   直接用管理后台写作。
7. **自定义域名**需在 Cloudflare Dashboard → Workers & Pages → 你的 Worker → **Custom Domains** 中绑定，
   并更新 `SITE_URL`（`wrangler.jsonc` 的 `vars`）与 `astro.config.mjs` 中的 `site`。
8. **GitHub OAuth 登录与密码登录互不排斥**：配置了 OAuth 后登录页会显示 GitHub 登录按钮，同时保留密码登录表单。
9. **站点不内置评论区**，互动只走 Webmention（接收读 webmention.io，发送由 Actions 跑脚本）。
   不想外发 Webmention 时，删掉工作流里的投递步骤即可，文章页与其他功能不受影响。
10. **Workers Builds**需要配置 D1 读取 Build Secret；GitHub Actions 只运行 CI 与 Webmention，不再部署。

---

## 9. 常见问题

### Q: 登录后台提示"密钥强度不足"

检查 `JWT_SECRET` 是否已配置且长度 ≥ 32 字符。使用 `openssl rand -hex 32` 生成。

### Q: 后台登录页显示"允许访问账号：未配置"

检查 `ADMIN_GITHUB_LOGIN` 或 `ADMIN_USERNAME` 是否已正确配置在 Secrets 中（非 vars）。如果变量名前后有多余空格也会导致此问题。

### Q: 后台登录页样式异常 / 资源 404

确认 `wrangler.jsonc` 的 `assets` 绑定存在即可。**不要**照字面把 `assets.directory` 改成别的值：
`@astrojs/cloudflare` 会在构建时生成 `dist/server/wrangler.json` 并把资源目录指向 `dist/client`，
仓库里写的 `"./dist"` 并不是最终生效值。（另外 `public/_routes.json` 是 Pages 时代遗留文件，
在本项目的 Workers 部署下不生效，已删除。）

### Q: GitHub OAuth 登录回调报错

1. 确认 GitHub OAuth App 的 **Authorization callback URL** 与站点实际回调地址一致（`https://你的域名/api/auth/github/callback`）
2. 确认 `GITHUB_OAUTH_CLIENT_ID` 和 `GITHUB_OAUTH_CLIENT_SECRET` 均配置在 Secrets 中
3. 确认 `ADMIN_GITHUB_LOGIN` 的值是你的 GitHub 用户名（区分大小写）

### Q: 友链申请页提示"未配置 Turnstile"

在 Cloudflare Dashboard → Turnstile 创建站点，获取 Site Key 和 Secret Key，分别配置到 `TURNSTILE_SITE_KEY`（vars）和 `TURNSTILE_SECRET_KEY`（secrets）。

### Q: 媒体上传失败 / 图片不显示

1. 确认 R2 存储桶已创建且 `wrangler.jsonc` 中 `r2_buckets[0].bucket_name` 正确
2. 确认 `MEDIA_BUCKET` 绑定名未改动
3. 媒体文件由 Worker 从 R2 提供（`/media/*`），缓存头在 `src/lib/media.ts` 中设置，
   不经过 `public/_headers`；改媒体缓存策略请改代码而不是那个文件

### Q: 搜索结果不显示最新文章

搜索由服务端实时查询 D1，发文后立即可检索。如果结果滞后：

1. 检查文章状态是否为「已发布」（定时文章需到达发布时间）
2. 边缘缓存最多滞后 15 秒（内容版本号刷新窗口），可稍后重试

### Q: Workers Builds 构建失败

依次检查：

1. Worker 的 Build command 是否为 `npm run build`；
2. Build secrets 中是否有具备 D1 读取权限的 `BUILD_D1_API_TOKEN`；
3. 构建日志中的 `[build-data]` 是否显示 `--remote` 模式；
4. 远程文章数为 0 时是否被空快照闸门主动拒绝。

Workers Builds 是唯一生产部署者，排查时不要转而启用 GitHub Actions 部署。

### Q: 文章页「回应」区块是空的 / 一直在转圈

1. 浏览器控制台看 CSP 报错：`connect-src` 必须放行 `https://webmention.io`
2. 直接访问
   `https://webmention.io/api/mentions.jf2?target[]=https://你的域名/blog/文章slug&per-page=100`，
   返回 `{"type":"feed","children":[]}` 说明网络正常，只是还没人提及这篇文章
   （多个目标必须写成 `target[]=` 重复；写成 `target=A&target=B` 时服务端只认最后一个）
3. 确认文章页 `<head>` 里有 `<link rel="webmention" href="https://webmention.io/你的域名/webmention">`

### Q: 发文后对方没收到 Webmention

1. 确认 `WEBMENTION_DISPATCH_URL` / `WEBMENTION_DISPATCH_TOKEN` 已配置；
   未配置时只跳过投递，不影响发文
2. 到 GitHub Actions 看 `Webmention 自动发送` 最近一次运行日志
3. 手动跑 `node scripts/send-webmentions.mjs --remote --slug=文章slug` 看具体报错；
   对方站点未实现 Webmention 端点时，脚本会跳过而不会失败

### Q: 本地 `npm run dev` 报 D1 相关错误

本地开发需初始化本地 D1 数据库：

```bash
npx wrangler d1 execute DB --local --file=drizzle/0000_magical_hedge_knight.sql
npm run db:migrate:local
```

同时确保 `.dev.vars` 中已配置必需的 secrets 变量。

### Q: 如何更换字体

字体通过 `@fontsource` 包引入。在 `package.json` 中增删 `@fontsource/*` 依赖，修改 Astro 组件中对应的 CSS import 即可。

### Q: `npm run deploy` 报超时

部署命令包含多个步骤，在首次部署或依赖较多时可能较长。可单独执行各步骤排查具体失败位置：

```bash
npm run db:migrate:remote
npm run sync:posts
npm run build
npx wrangler deploy
```

---

## 10. 贡献与反馈

- 问题反馈：提交 GitHub Issue
- 功能建议：提交 GitHub Discussion

---

*发布记录见 [docs/release-notes.md](./docs/release-notes.md)。*
