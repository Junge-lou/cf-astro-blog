import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { describe, test } from "node:test";

/**
 * 后台写操作与预渲染页面的同步保护。
 *
 * 背景：站点同时存在 SSR 与预渲染页面。
 * - SSR（`/blog`、`/blog/<slug>`、`/search`、`/friends/apply`）直读 D1，
 *   只需递增 KV 内容版本号让边缘缓存失效；
 * - 预渲染（`/`、`/friends`、`/shuoshuo`、`/rss.xml`、`/sitemap.xml`）是构建期产物，
 *   **必须重新部署**才会更新。
 *
 * 因此任何改变公开内容的后台写操作都要调用 `refreshPublicContent()`。下面的测试
 * 是那道闸门：新增写操作却忘了刷新时，这里会先失败，而不是等线上内容停更才发现。
 */
const PUBLIC_WRITE_ROUTES: Array<{ route: string; minimumCalls: number }> = [
	// 创建 / 更新 / 删除
	{ route: "shuoshuo", minimumCalls: 3 },
	// 创建 / 审核 / 删除（/settings 只改申请页提示，属 SSR，无需刷新）
	{ route: "friends", minimumCalls: 3 },
	// 保存外观 / 上传背景 / 清除背景
	{ route: "appearance", minimumCalls: 3 },
	// 保存票面设置
	{ route: "bill", minimumCalls: 1 },
];

function countCalls(source: string, callee: string): number {
	return source.split(`${callee}(`).length - 1;
}

describe("公开内容刷新", () => {
	for (const { route, minimumCalls } of PUBLIC_WRITE_ROUTES) {
		test(`${route} 路由的写操作都会刷新公开内容`, async () => {
			const source = await readFile(`src/admin/routes/${route}.ts`, "utf8");
			const calls = countCalls(source, "refreshPublicContent");

			assert.ok(
				calls >= minimumCalls,
				`src/admin/routes/${route}.ts 期望至少 ${minimumCalls} 次 refreshPublicContent 调用，实际 ${calls}`,
			);
		});
	}

	test("刷新助手同时递增内容版本号并触发部署钩子", async () => {
		const source = await readFile("src/admin/lib/public-refresh.ts", "utf8");

		// 只递增版本号 → 预渲染页面停更；只触发部署 → 重建完成前 SSR 页面仍是旧缓存。
		assert.match(source, /bumpContentCacheVersion\(env\)/u);
		assert.match(source, /triggerPublicRefreshHooks\(env, payload\)/u);
	});

	test("文章路由复用同一刷新助手", async () => {
		const source = await readFile("src/admin/routes/posts.ts", "utf8");

		assert.match(source, /refreshPublicContent\(c\.env, hookPayload\)/u);
	});

	test("MCP 公开写操作复用同一刷新助手", async () => {
		const source = await readFile("src/admin/routes/mcp.ts", "utf8");

		assert.equal(source.split("refreshPublicContent(").length - 1, 2);
		assert.ok(!source.includes("triggerPublicRefreshHooks"));
		assert.ok(!source.includes("bumpContentCacheVersion"));
	});

	test("GitHub Actions 不包含生产部署命令", async () => {
		const workflows = await readdir(".github/workflows");

		for (const workflow of workflows.filter((file) => file.endsWith(".yml"))) {
			const source = await readFile(`.github/workflows/${workflow}`, "utf8");
			assert.doesNotMatch(source, /wrangler\s+deploy|npm\s+run\s+deploy/u);
		}
	});
});
