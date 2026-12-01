import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";

describe("说说历史加载", () => {
	test("预渲染页面提供加载更多游标并加载外部脚本", async () => {
		const source = await readFile("src/pages/shuoshuo.astro", "utf8");

		assert.match(source, /data-shuoshuo-list/u);
		assert.match(source, /data-shuoshuo-load-more/u);
		assert.match(source, /data-api-version=\{__BUILD_ID__\}/u);
		assert.match(source, /data-before=\{nextCursor\.createdAt\}/u);
		assert.match(source, /data-before-id=\{nextCursor\.id\}/u);
		assert.match(source, /src="\/shuoshuo-history\.js"/u);
	});

	test("客户端追加历史时使用 textContent，不拼接未转义 HTML", async () => {
		const source = await readFile("public/shuoshuo-history.js", "utf8");

		assert.match(source, /url\.searchParams\.set\("before", before\)/u);
		assert.match(source, /url\.searchParams\.set\("beforeId", beforeId\)/u);
		assert.match(source, /url\.searchParams\.set\("v", button\.dataset\.apiVersion\)/u);
		assert.match(source, /payload\.nextCursor/u);
		assert.match(source, /content\.textContent = item\.content/u);
		assert.doesNotMatch(source, /innerHTML/u);
		assert.match(source, /astro:page-load/u);
	});
});
