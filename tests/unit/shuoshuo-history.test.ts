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

	test("气泡样式放在全局样式表，动态插入的历史卡片也能命中", async () => {
		const page = await readFile("src/pages/shuoshuo.astro", "utf8");
		const styles = await readFile("src/styles/shuoshuo.css", "utf8");

		assert.match(page, /import "@\/styles\/shuoshuo\.css";/u);
		// scoped <style> 会被编译成 .shuoshuo-card[data-astro-cid-…]，
		// 客户端用 createElement 生成的卡片没有该属性，因此不能再写在里面。
		assert.doesNotMatch(page, /<style>/u);
		for (const selector of [
			".shuoshuo-grid",
			".shuoshuo-card.glass-panel",
			".shuoshuo-card.right.glass-panel",
			".shuoshuo-card-content",
			".shuoshuo-card-time",
			".shuoshuo-history",
		]) {
			assert.match(styles, new RegExp(`^${selector.replaceAll(".", "\\.")}\\s*\\{`, "mu"));
		}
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
