# 代码审查与清理记录（2026-12-01）

> 范围：Workers Builds 单一部署者迁移后的失效文件、兼容分支、重复刷新入口与命名遗留。
> 方法：引用检索、入口检查、严格 TypeScript 未使用符号扫描、单元/集成测试。

## 1. 已确认废弃并删除

| 项目 | 原因 |
| :-- | :-- |
| `scripts/bump-content-version.mjs` | 已无脚本、Workflow 或文档执行入口；部署级缓存失效改由 `__BUILD_ID__` 完成 |
| 非 GitHub URL 的“兼容部署 Hook”分支 | Workers Builds 已有专用 `WORKERS_BUILD_DEPLOY_HOOK_URL`，旧自定义部署回退不再需要 |
| `configSeparator` | `renderChat()` 中声明但从未使用；严格 TypeScript 扫描可稳定发现 |
| 首页 `isInternalHref()` 与两个未使用的 `index` 参数 | 页面模板中无调用/无读取 |
| `sync-local-posts.mjs` 的 `sqlInt()` | 无调用，且 SQL 生成路径已使用其他 helper |
| `diagram-render.js` 的 `parseYamlLike()` | Mermaid 渲染直接使用原始代码，解析器无调用 |

## 2. 已整理的重叠职责

### `deploy-hook.ts` → `public-refresh-hooks.ts`

旧名称暗示只负责部署，实际同时处理 Workers Builds 与 Webmention。现在：

- `triggerWorkersBuild()`：只触发预渲染重建；
- `triggerWebmentionDispatch()`：只处理文章 Webmention；
- `triggerPublicRefreshHooks()`：并行编排两者。

### MCP 写操作统一入口

MCP 的文章创建/删除此前手工调用：

```text
bumpContentCacheVersion()
triggerDeployHook()
```

现已统一为 `refreshPublicContent()`，与后台 Web 路由共用同一刷新协议，避免未来漏掉版本号或 Hook。

### Webmention 触发范围

此前说说、友链、外观、票面保存也会触发 GitHub dispatch，导致无意义地重扫最近文章。
现在只有带 `postSlug` 的文章事件发送 Webmention；所有公开内容事件仍会触发 Workers Builds。

## 3. 保留但标记为过渡兼容

以下环境变量仍被线上 Secret 使用：

```text
AUTO_DEPLOY_WEBHOOK_URL
AUTO_DEPLOY_WEBHOOK_SECRET
AUTO_DEPLOY_GITHUB_EVENT_TYPE
```

代码优先读取语义更准确的新名称：

```text
WEBMENTION_DISPATCH_URL
WEBMENTION_DISPATCH_TOKEN
WEBMENTION_DISPATCH_EVENT_TYPE
```

配置新 Secret 后即可删除旧名称及代码中的回退读取。

## 4. 保留的非产品代码

以下脚本看起来未接入 npm script，但属于票面/可读性设计的一次性或离线审查工具，
有对应设计文档与历史发布记录，不应按运行时代码删除：

- `scripts/export-bill-zones.ts`
- `scripts/grid-compare.py`
- `scripts/measure-bill-reference.py`
- `scripts/prepare-bill-reference.py`
- `scripts/prepare-bill-art.mjs`
- `scripts/readability-measure.py`

## 5. 后续可清理项

1. 将线上旧 `AUTO_DEPLOY_*` Worker Secret 迁移为 `WEBMENTION_DISPATCH_*`，随后删除回退分支。
2. 历史实施文档保留“双部署/旧 Actions”描述作为事故记录；当前操作以 README 和单一部署者计划为准。
3. 若 Hono 迁移到官方 `astro/hono` 根入口，可删除 API catch-all 与 `App.Locals.cfContext` 的手工传递。

## 6. 验证

- 严格 `tsc --noUnusedLocals --noUnusedParameters` 通过
- 公开刷新相关测试通过
- 完整质量门禁与构建结果见提交记录
