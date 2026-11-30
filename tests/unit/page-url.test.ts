import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { normalizePagePath, normalizePageUrl } from "../../src/lib/page-url";

describe("预渲染页面的规范 URL", () => {
	test("去掉文件格式产物里的 .html", () => {
		assert.equal(
			normalizePageUrl("https://ffaff.fun/blog/webmention.html"),
			"https://ffaff.fun/blog/webmention",
		);
		assert.equal(normalizePageUrl("https://ffaff.fun/friends.html"), "https://ffaff.fun/friends");
	});

	test("index.html 归一化为站点根", () => {
		assert.equal(normalizePageUrl("https://ffaff.fun/index.html"), "https://ffaff.fun/");
		assert.equal(normalizePagePath("/index.html"), "/");
	});

	test("SSR 路径不受影响", () => {
		assert.equal(normalizePageUrl("https://ffaff.fun/blog"), "https://ffaff.fun/blog");
		assert.equal(normalizePageUrl("https://ffaff.fun/search?q=x"), "https://ffaff.fun/search?q=x");
		assert.equal(normalizePagePath("/blog"), "/blog");
	});

	test("中文 slug 保持编码形式", () => {
		assert.equal(
			normalizePageUrl("https://ffaff.fun/blog/11%E6%9C%88%E5%91%A8%E8%AE%B0.html"),
			"https://ffaff.fun/blog/11%E6%9C%88%E5%91%A8%E8%AE%B0",
		);
	});
});
