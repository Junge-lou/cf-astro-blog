/**
 * 构建期快照闸门。
 *
 * 空的 `build-data.json` 会让首页、友链、说说、RSS、sitemap 全部变成空页面——
 * 而这些页面是**预渲染**的，一旦用空快照构建并部署，线上就会整站「没文章」，
 * 且只有下一次部署才能恢复。
 *
 * 真正的风险不在本地开发（本地 D1 有数据或允许为空），而在于**第二条部署链路**：
 * 如果仓库同时连着 Cloudflare Workers Builds，那边的 `npm run build` 拿不到远程 D1，
 * 会退化成空快照并覆盖掉 GitHub Actions 部署好的版本。所以：
 *
 * - 本地（非 CI）：读不到数据时写空快照即可，方便开发；
 * - CI：默认拒绝空快照（让构建失败，避免空站上线）；
 * - 只有显式设置 `ALLOW_EMPTY_BUILD_DATA=1` 的 CI 任务（如 CI 工作流里的冒烟构建，
 *   它不部署）才允许空快照。
 */

export type BuildDataMode = "--remote" | "--local";

export interface SnapshotGateInput {
	mode: BuildDataMode;
	/** 快照里的文章数量 */
	postCount: number;
	/** 是否处于 CI 环境 */
	ci: boolean;
	/** 是否显式允许空快照（ALLOW_EMPTY_BUILD_DATA=1） */
	allowEmpty: boolean;
}

export interface SnapshotGateResult {
	/** 是否拒绝写入空快照 */
	reject: boolean;
	/** 拒绝时的说明（写进日志） */
	reason: string;
}

export function evaluateSnapshotGate(input: SnapshotGateInput): SnapshotGateResult {
	if (input.postCount > 0) {
		return { reject: false, reason: "" };
	}

	if (input.mode === "--remote") {
		return {
			reject: true,
			reason: "[build-data] 远程导出为 0 篇文章，拒绝写入（避免发布空站）",
		};
	}

	if (!input.ci) {
		return { reject: false, reason: "" };
	}

	if (input.allowEmpty) {
		return { reject: false, reason: "" };
	}

	return {
		reject: true,
		reason:
			"[build-data] CI 环境读不到本地 D1，快照为空，拒绝构建（避免部署空站）。\n" +
			"  · 正式部署请使用 `npm run deploy`（会先执行 `npm run data:export` 走远程 D1）；\n" +
			"  · 如果仓库同时连着 Cloudflare Workers Builds，请到 Dashboard 关闭该集成，\n" +
			"    否则它会在每次 push 后用空快照覆盖 GitHub Actions 的部署；\n" +
			"  · 仅做类型检查/冒烟构建且不部署时，显式设置 ALLOW_EMPTY_BUILD_DATA=1。",
	};
}
