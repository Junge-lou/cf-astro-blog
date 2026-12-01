/**
 * 构建期快照闸门。
 *
 * 空的 `build-data.json` 会让首页、友链、说说、RSS、sitemap 全部变成空页面——
 * 而这些页面是**预渲染**的，一旦用空快照构建并部署，线上就会整站「没文章」，
 * 且只有下一次部署才能恢复。
 *
 * 真正的风险不在本地开发（本地 D1 有数据或允许为空），而在生产构建：
 * Workers Builds 或任何人用普通 CI 环境执行生产构建时，如果误用了本地导出，
 * 就会退化成空快照。所以：
 *
 * - 本地（非 CI）：读不到数据时写空快照即可，方便开发；
 * - 普通 CI：默认拒绝空快照（让构建失败，避免空站上线）；
 * - Workers Builds：WORKERS_CI=1，自动走远程 D1；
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

export function resolveBuildDataMode(input: {
	explicitLocal: boolean;
	explicitRemote: boolean;
	workersCi: boolean;
}): BuildDataMode {
	if (input.explicitLocal && input.explicitRemote) {
		throw new Error("--local 与 --remote 不能同时使用");
	}
	if (input.explicitLocal) {
		return "--local";
	}
	if (input.explicitRemote || input.workersCi) {
		return "--remote";
	}
	return "--local";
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
			"  · Workers Builds 应通过 WORKERS_CI=1 自动执行远程 D1 导出；\n" +
			"  · 本地部署请使用 `npm run deploy`（会先执行 `npm run data:export`）；\n" +
			"  · 仅做类型检查/冒烟构建且不部署时，显式设置 ALLOW_EMPTY_BUILD_DATA=1。",
	};
}
