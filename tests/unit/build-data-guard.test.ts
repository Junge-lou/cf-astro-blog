import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { evaluateSnapshotGate, resolveBuildDataMode } from "../../scripts/lib/build-data-guard";

/**
 * 空快照闸门。
 *
 * 背景：预渲染页面（首页、友链、说说、RSS、sitemap）的数据来自构建期快照。
 * 一旦用空快照构建并部署，线上就整站「没文章」，而且只有下次部署能恢复——
 * 这类事故的唯一可靠防线是让构建直接失败。
 */
describe("构建期快照闸门", () => {
	test("构建模式优先识别显式参数，并在 Workers Builds 中自动使用远程 D1", () => {
		assert.equal(
			resolveBuildDataMode({ explicitLocal: true, explicitRemote: false, workersCi: true }),
			"--local",
		);
		assert.equal(
			resolveBuildDataMode({ explicitLocal: false, explicitRemote: true, workersCi: false }),
			"--remote",
		);
		assert.equal(
			resolveBuildDataMode({ explicitLocal: false, explicitRemote: false, workersCi: true }),
			"--remote",
		);
		assert.equal(
			resolveBuildDataMode({ explicitLocal: false, explicitRemote: false, workersCi: false }),
			"--local",
		);
		assert.throws(
			() =>
				resolveBuildDataMode({
					explicitLocal: true,
					explicitRemote: true,
					workersCi: false,
				}),
			/不能同时使用/u,
		);
	});

	test("有数据时从不拦截", () => {
		for (const mode of ["--local", "--remote"] as const) {
			const result = evaluateSnapshotGate({ mode, postCount: 3, ci: true, allowEmpty: false });

			assert.equal(result.reject, false);
			assert.equal(result.reason, "");
		}
	});

	test("本地开发允许空快照（方便没有本地 D1 的新环境启动）", () => {
		const result = evaluateSnapshotGate({
			mode: "--local",
			postCount: 0,
			ci: false,
			allowEmpty: false,
		});

		assert.equal(result.reject, false);
	});

	test("正式部署（远程导出为空）拒绝写入", () => {
		const result = evaluateSnapshotGate({
			mode: "--remote",
			postCount: 0,
			ci: true,
			allowEmpty: true,
		});

		assert.equal(result.reject, true);
		assert.match(result.reason, /远程导出为 0 篇文章/u);
	});

	test("CI 里的本地导出为空时拒绝构建，避免空站被部署", () => {
		const result = evaluateSnapshotGate({
			mode: "--local",
			postCount: 0,
			ci: true,
			allowEmpty: false,
		});

		assert.equal(result.reject, true);
		// 报错要能直接指出两条真实路径：改用 deploy，或关掉第二条构建链路
		assert.match(result.reason, /npm run deploy/u);
		assert.match(result.reason, /Workers Builds/u);
	});

	test("显式声明 ALLOW_EMPTY_BUILD_DATA=1 的 CI 冒烟构建放行", () => {
		const result = evaluateSnapshotGate({
			mode: "--local",
			postCount: 0,
			ci: true,
			allowEmpty: true,
		});

		assert.equal(result.reject, false);
	});
});
