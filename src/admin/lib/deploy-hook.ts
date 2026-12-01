const DEPLOY_HOOK_TIMEOUT_MS = 6000;

interface DeployHookPayload {
	event: string;
	postId?: number;
	postSlug?: string;
	postStatus?: string;
}

interface HookTask {
	label: string;
	url: string;
	secret?: string;
	githubDispatch: boolean;
}

function isGitHubDispatchUrl(url: URL): boolean {
	return (
		url.hostname === "api.github.com" && /^\/repos\/[^/]+\/[^/]+\/dispatches$/u.test(url.pathname)
	);
}

function normalizeWebhookUrl(rawUrl: unknown): string | null {
	if (typeof rawUrl !== "string") {
		return null;
	}

	const value = rawUrl.trim();
	if (!value) {
		return null;
	}

	try {
		const parsed = new URL(value);
		if (!["http:", "https:"].includes(parsed.protocol)) {
			return null;
		}
		return parsed.toString();
	} catch {
		return null;
	}
}

function buildPublicRefreshBody(env: Env, payload: DeployHookPayload): Record<string, unknown> {
	return {
		source: "admin-posts",
		siteUrl: String(env.SITE_URL ?? ""),
		triggeredAt: new Date().toISOString(),
		...payload,
	};
}

async function postHook(env: Env, payload: DeployHookPayload, task: HookTask): Promise<boolean> {
	const headers = new Headers({
		"content-type": "application/json",
		"user-agent": "cf-astro-blog-admin/1.0",
	});
	let requestBody = buildPublicRefreshBody(env, payload);

	if (task.githubDispatch) {
		if (!task.secret) {
			console.error(`[公开刷新] ${task.label} 缺少 GitHub Token，已跳过。`);
			return false;
		}

		headers.set("accept", "application/vnd.github+json");
		headers.set("x-github-api-version", "2022-11-28");
		headers.set("authorization", `Bearer ${task.secret}`);
		requestBody = {
			event_type: String(env.AUTO_DEPLOY_GITHUB_EVENT_TYPE ?? "").trim() || "rebuild-search-index",
			client_payload: requestBody,
		};
	} else if (task.secret) {
		// Cloudflare Deploy Hook 不要求鉴权；保留该头用于兼容私人 webhook 代理。
		headers.set("x-deploy-token", task.secret);
	}

	const abortController = new AbortController();
	const timeoutId = setTimeout(() => {
		abortController.abort();
	}, DEPLOY_HOOK_TIMEOUT_MS);

	try {
		const response = await fetch(task.url, {
			method: "POST",
			headers,
			body: JSON.stringify(requestBody),
			signal: abortController.signal,
		});

		if (!response.ok) {
			console.error(`[公开刷新] ${task.label} 请求失败，状态码：${response.status}`);
			return false;
		}

		return true;
	} catch (error) {
		console.error(`[公开刷新] ${task.label} 请求异常`, error);
		return false;
	} finally {
		clearTimeout(timeoutId);
	}
}

/**
 * 触发公开内容刷新：
 * - Workers Builds Deploy Hook：唯一的预渲染页面重建入口；
 * - GitHub repository_dispatch：只补发 Webmention，不部署。
 *
 * 旧 AUTO_DEPLOY_WEBHOOK_URL 若仍是 GitHub dispatch URL，会继续作为 Webmention
 * 通知使用；若不是 GitHub URL，则作为 Build Hook 的兼容回退。
 */
export async function triggerDeployHook(env: Env, payload: DeployHookPayload): Promise<boolean> {
	const tasks: HookTask[] = [];
	const workersBuildUrl = normalizeWebhookUrl(env.WORKERS_BUILD_DEPLOY_HOOK_URL);
	const legacyUrl = normalizeWebhookUrl(env.AUTO_DEPLOY_WEBHOOK_URL);
	const legacyIsGitHub = legacyUrl ? isGitHubDispatchUrl(new URL(legacyUrl)) : false;

	if (workersBuildUrl) {
		tasks.push({
			label: "Workers Builds Deploy Hook",
			url: workersBuildUrl,
			secret: String(env.AUTO_DEPLOY_WEBHOOK_SECRET ?? "").trim(),
			githubDispatch: false,
		});
	} else if (legacyUrl && !legacyIsGitHub) {
		tasks.push({
			label: "兼容部署 Hook",
			url: legacyUrl,
			secret: String(env.AUTO_DEPLOY_WEBHOOK_SECRET ?? "").trim(),
			githubDispatch: false,
		});
	}

	if (legacyUrl && legacyIsGitHub) {
		tasks.push({
			label: "GitHub Webmention dispatch",
			url: legacyUrl,
			secret: String(env.AUTO_DEPLOY_WEBHOOK_SECRET ?? "").trim(),
			githubDispatch: true,
		});
	}

	if (tasks.length === 0) {
		return false;
	}

	const results = await Promise.allSettled(tasks.map((task) => postHook(env, payload, task)));
	return results.every((result) => result.status === "fulfilled" && result.value);
}
