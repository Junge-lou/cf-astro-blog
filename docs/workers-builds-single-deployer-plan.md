# Workers Builds 单一部署者改造计划

> 状态：已完成（2026-12-01）
> 目标站点：`https://ffaff.fun`
> 决策：**Cloudflare Workers Builds 是唯一生产部署者。GitHub Actions 只承担 CI 与 Webmention 通知，不再部署 Worker。**

## 1. 背景与判断

此前 GitHub Actions 与 Cloudflare Workers Builds 都会向同一个 Worker 写入新版本。
其中 Workers Builds 默认执行 `npm run build`，而项目的 `prebuild` 只导出本地 D1，
在托管构建环境中会得到空快照，进而覆盖 GitHub Actions 部署的正常版本。

断开 GitHub Actions 部署链路的**方向正确**，但只做 Dashboard 操作并不完整：

- 仓库中的 Workflow 仍包含 `wrangler deploy`，以后可能被重新启用；
- Workers Builds 仍会使用本地快照构建，除非补齐远程 D1 构建协议；
- 后台写入仍通过 GitHub `repository_dispatch` 请求重建，Actions 停止部署后静态页会停更。

本次改造把这些问题一起收敛。

## 2. 目标

1. 生产部署只有一个写入者：Workers Builds。
2. GitHub Actions 只做质量门禁和 Webmention，不再持有 Cloudflare 部署凭据。
3. Workers Builds 在 `WORKERS_CI=1` 时从远程 D1 导出真实构建数据。
4. 后台保存内容后，由 Worker 调用 Cloudflare Deploy Hook 触发 Workers Builds。
5. Webmention 仍可通过 GitHub `repository_dispatch` 异步发送。
6. Worker 代码部署后自动切换 Cache API 命名空间，不依赖部署命令手写 KV 版本。
7. Hono 调用获得真实 `ExecutionContext`，并补齐预渲染 HTML 的浏览器缓存头。

## 3. 非目标

- 不启用 Workers Cache。
- 不迁移到 `cacheCloudflare()` Route caching。
- 不把 Hono 改成 Worker 根入口。
- 不反转 `output: "server"`。
- 不自动执行远程 D1 migration。

这些项目涉及计费、查询键规范、路由顺序或数据写入权限，应单独试点。

## 4. 目标部署拓扑

```text
代码 push
  └─ Cloudflare Workers Builds
       ├─ npm run build
       │    ├─ WORKERS_CI=1 → 远程 D1 导出
       │    ├─ astro build
       │    └─ 构建分析
       └─ npx wrangler deploy

后台/MCP 内容写入
  ├─ 内容版本号 +1 → SSR Cache API 立即换键
  ├─ Workers Builds Deploy Hook → 重新构建预渲染页面
  └─ GitHub repository_dispatch → 仅发送 Webmention

代码 push
  └─ GitHub Actions CI → 类型检查、测试、非部署冒烟构建
```

## 5. 实施阶段

### 阶段 A：仓库内禁止 GitHub Actions 部署

- 将原 `auto-deploy-from-admin.yml` 收窄为 Webmention 工作流。
- 移除 `wrangler deploy`、Cloudflare Token 刷新、部署后步骤。
- 保留 `repository_dispatch` 和手动 `workflow_dispatch`。
- 增加源码测试，确保 `.github/workflows` 中不存在生产部署命令。

### 阶段 B：Workers Builds 构建真实数据

- `npm run build` 的预构建数据在 `WORKERS_CI=1` 时自动使用 `--remote`。
- 本地开发与 GitHub CI 继续使用本地模式，GitHub CI 仍显式允许空快照。
- 支持 `BUILD_D1_API_TOKEN` 只向 D1 导出子进程注入读取凭据，避免干扰 Wrangler 部署使用的 Build Token。

### 阶段 C：内容写后重建

- 新增 `WORKERS_BUILD_DEPLOY_HOOK_URL`。
- 后台写操作同时触发 Workers Builds Deploy Hook 与既有 GitHub Webmention dispatch。
- Deploy Hook 失败只记录日志，不阻断数据库保存。
- 保留旧 `AUTO_DEPLOY_WEBHOOK_URL` 的 GitHub dispatch 语义，避免 Webmention 断档；若它指向普通 URL，则作为 Build Hook 的兼容回退。

### 阶段 D：部署和缓存正确性

- Cache API 键加入 `__BUILD_ID__`，每次 Worker 部署自动形成新命名空间。
- Hono 入口传入 Astro locals 中的 `ExecutionContext`。
- 为 `/`、`/friends`、`/shuoshuo` 增加明确的 HTML `Cache-Control`。

### 阶段 E：文档与回归

- 更新 README、发文流程、Webmention、维护手册和架构文档。
- 增加构建模式、Workflow 禁止部署、双钩子、HTML 缓存头测试。
- 运行 `npm run check`、`npm test`、`npm run build`。

## 6. Dashboard 手工前置条件

以下设置属于 Workers Builds 控制面，不在仓库内：

1. Workers Builds 连接生产分支 `main`。
2. Build command 使用 `npm run build`。
3. Deploy command 使用 `npx wrangler deploy`。
4. 在 Build variables and secrets 中配置 `BUILD_D1_API_TOKEN`，权限至少包含目标 D1 数据库的读取权限；若使用自定义 Token 部署，再补齐 Workers Scripts、KV、R2 和路由所需权限。
5. 在 **Settings → Builds → Deploy Hooks** 创建 `main` 分支钩子，并把 URL 配置为 Worker Secret `WORKERS_BUILD_DEPLOY_HOOK_URL`。
6. 若继续自动发送 Webmention，保留现有 GitHub dispatch URL 与 Token；否则删除对应环境变量，内容保存会只触发构建。
7. Cloudflare Browser Cache TTL 设为 `Respect Existing Headers`。

## 7. 验收标准

- GitHub Actions 工作流文件中不存在 `wrangler deploy`、`npm run deploy` 或生产部署 Token；只允许 D1 只读 Token 用于 Webmention。
- 本地 `npm run build` 不访问远程 D1。
- `WORKERS_CI=1` 时构建数据模式为远程；远程导出 0 篇仍直接失败。
- 后台写入会同时尝试 Workers Builds Hook 和 Webmention dispatch。
- 任一 Hook 失败不影响写操作返回。
- 新部署的 HTML `build-id` 发生变化后，Cache API 不会继续命中旧键。
- `/`、`/friends`、`/shuoshuo` 的静态 HTML 响应带页面缓存头。
- `npm run check`、`npm test`、`npm run build` 全部通过。

## 8. 回滚

| 变更 | 回滚 |
| :-- | :-- |
| Workers Builds Deploy Hook | 删除 `WORKERS_BUILD_DEPLOY_HOOK_URL`；静态页等待下次代码部署 |
| Webmention dispatch | 删除旧 `AUTO_DEPLOY_WEBHOOK_URL` 或恢复独立通知工作流 |
| 远程 D1 构建 | 撤销 `WORKERS_CI` 自动模式；但不得重新启用空快照生产构建 |
| Build ID 缓存命名空间 | 恢复仅 KV 内容版本；同时必须在部署命令前递增 KV |
| HTML Cache-Control | 删除 `_headers` 中三个页面规则 |

## 9. 执行结果

### 已完成

- GitHub Actions 部署工作流已删除，替换为 Webmention-only 工作流。
- Workers Builds 的 `WORKERS_CI=1` 自动远程 D1 模式已接入。
- `BUILD_D1_API_TOKEN` 只作用于 D1 导出子进程。
- 后台写操作已切换为 Workers Builds Deploy Hook + 可选 Webmention dispatch。
- Cache API 键已加入 `__BUILD_ID__`。
- Hono catch-all 已传入 `context.locals.cfContext`。
- 预渲染 HTML 已增加 60 秒浏览器缓存。
- `npm run check`、`npm test`（360 项）、`npm run build` 均通过。
- 构建日志确认 `_headers` 解析出 29 条有效规则。
- Workers Builds 已重新连接 GitHub `main`。
- Production Build command 为 `npm run build`，Deploy command 为 `npx wrangler deploy`。
- `BUILD_D1_API_TOKEN` 已写入 Build Secret。
- `Admin content refresh` Deploy Hook 已创建并写入 Worker Secret。

### 远程配置核对结果

2026-12-01 已使用 Wrangler OAuth 核对：

- 登录账号：`Loujinshang.jmsu@vip.163.com's Account`
- Account ID：`b9d8696a386965e0022d4c9fee1cb857`
- Worker：`astro-blog`
- Worker tag：`4eb585c953a1466f8150748e13eceedd`
- 当前生产部署仍是 2026-12-01T00:36:58Z 的旧版本
- Worker Secret 中尚无 `WORKERS_BUILD_DEPLOY_HOOK_URL`

已通过 user-owned API Token 和官方 `cf` CLI 完成：

1. 重新连接 GitHub `main`，Previews 保持关闭。
2. Build command：`npm run build`。
3. Deploy command：`npx wrangler deploy`。
4. Build Secret：`BUILD_D1_API_TOKEN`。
5. Deploy Hook：`Admin content refresh`。
6. Worker Secret：`WORKERS_BUILD_DEPLOY_HOOK_URL`。

### 首次生产构建结果

- Build UUID：`7d1db8bb-60bd-403b-ad90-b06e7617a0c8`
- 构建结果：`success`
- 远程 D1 导出：32 篇文章、11 个分类、7 个友链、20 条说说
- 静态头规则：29 条有效
- Worker Version：`adb097e4-7528-4ebc-8cb8-a55059106e25`
- 线上首页 `build-id`：`2026-12-01T02:25:25.510Z`
- `/friends` 返回 `max-age=60` 与 CSP
- `/api/health` 返回 200
- GitHub CI：`success`
- GitHub 远端仅保留 `CI` 与 `Webmention 自动发送`

仍需人工完成：

1. 在 GitHub 仓库 Secrets 中添加 `CLOUDFLARE_D1_READ_TOKEN`，供 Webmention 工作流读取 D1。
