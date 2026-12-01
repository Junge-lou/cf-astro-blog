# 说说历史游标分页

> 状态：已实施（2026-12-01）

## 问题

`/shuoshuo` 原本只显示最近 20 条。原因是构建快照查询硬编码：

```sql
LIMIT 20
```

页面直接遍历这份快照，没有分页或继续加载入口。实测远程 D1 有 42 条已发布记录，
线上页面渲染 20 条。

## 协议

首屏仍由预渲染 HTML 提供最近 20 条。构建时额外查询第 21 条，仅用于判断是否还有历史。

后续页面通过 Hono 接口加载：

```text
GET /api/shuoshuo?before=<createdAt>&beforeId=<id>&limit=20
```

- `before`：上一页最后一条的 `created_at`
- `beforeId`：上一页最后一条的 `id`
- `limit`：1–50，默认 20

`createdAt` 和 `id` 必须同时提供，接口返回下一页游标：

```json
{
  "items": [
    {
      "id": 21,
      "content": "……",
      "createdAt": "2026-11-18 08:07:47",
      "createdAtLabel": "2026年11月18日"
    }
  ],
  "nextCursor": {
    "createdAt": "2026-11-18 08:07:47",
    "id": 21
  }
}
```

## 为什么用双字段游标

D1 默认时间是秒级精度，同一秒可能写入多条。如果只按 `created_at < ?` 翻页，
同一秒的记录会被整批跳过或重复。复合游标使用：

```sql
created_at < ?
OR (created_at = ? AND id < ?)
```

排序也固定为 `created_at DESC, id DESC`。

## 索引

迁移 `0035_shuoshuo_cursor_index.sql` 建立：

```sql
CREATE INDEX shuoshuo_status_created_id_idx
ON shuoshuo_posts(status, created_at DESC, id DESC);
```

## 客户端

- 首屏 HTML 可独立工作
- `加载更多` 使用渐进增强；脚本失败不影响首屏
- 新卡片使用 `textContent` 写入内容，不使用未转义 HTML
- 请求失败时按钮恢复，可重试
- 没有下一页时显示“已经加载全部说说”
- 历史接口按需查询 D1，并返回 `Cache-Control: no-store`，避免部署或内容更新后继续命中旧分页响应
- 客户端请求携带页面 `build-id` 作为 `v` 参数，跨部署时不会复用旧 URL 的缓存响应
- 气泡样式写在全局样式表 `src/styles/shuoshuo.css`，不放在页面 scoped `<style>`：
  Astro scoped 样式会编译成 `.shuoshuo-card[data-astro-cid-…]`，而脚本用
  `createElement` 追加的历史卡片没有该属性，会丢失气泡外观与左右交替布局

## 验收

- 远程迁移只应用 `0035`
- 查询计划使用 `shuoshuo_status_created_id_idx`
- API 拒绝不完整/非法游标
- API 默认每页 20 条，最多 50 条
- 静态页面包含首屏游标与加载按钮
- 追加的历史卡片保留气泡样式与左右交替布局
- 完整测试、构建和 Workers Builds 部署通过
