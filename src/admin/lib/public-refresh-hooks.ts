const PUBLIC_REFRESH_TIMEOUT_MS = 6000;

interface PublicRefreshPayload {
	event: string;
	postId?: number;
	postSlug?: string;
	postStatus?: string;
}

function isGitHubDispatchUrl(url: URL): boolean {
	return (
		url.hostname === "api.github.com" && /^\/repos\/[^/]+\/[^/]+\/dispatches$/u.test(url.pathname)
	);
}

function normalizeWebhookUrl(rawUrl: unknown): URL | null {
	if (typeof rawUrl !== "string") {
		return null;
	}

	const value = rawUrl.trim();
	if (!value) {
		return null;
	}

	try {
		const parsed = new URL(value);
		return ["http:", "https:"].includes(parsed.protocol) ? parsed : null;
	} catch {
		return null;
	}
}

function buildPayload(env: Env, payload: PublicRefreshPayload): Record<string, unknown> {
	return {
		source: "admin-posts",
		siteUrl: String(env.SITE_URL ?? ""),
		triggeredAt: new Date().toISOString(),
		...payload,
	};
}

async function postJson(url: URL, headers: Headers, body: unknown): Promise<boolean> {
	const abortController = new AbortController();
	const timeoutId = setTimeout(() => {
		abortController.abort();
	}, PUBLIC_REFRESH_TIMEOUT_MS);

	try {
		const response = await fetch(url, {
			method: "POST",
			headers,
			body: JSON.stringify(body),
			signal: abortController.signal,
		});

		if (!response.ok) {
			console.error(`[公开刷新] ${url.hostname} 请求失败，状态码：${response.status}`);
			return false;
		}

		return true;
	} catch (error) {
		console.error(`[公开刷新] ${url.hostname} 请求异常`, error);
		return false;
	} finally {
		clearTimeout(timeoutId);
	}
}

async function triggerWorkersBuild(env: Env, payload: PublicRefreshPayload): Promise<boolean> {
	const url = normalizeWebhookUrl(env.WORKERS_BUILD_DEPLOY_HOOK_URL);
	if (!url) {
		return false;
	}

	return postJson(
		url,
		new Headers({
			"content-type": "application/json",
			"user-agent": "cf-astro-blog-admin/1.0",
		}),
		buildPayload(env, payload),
	);
}

async function triggerWebmentionDispatch(
	env: Env,
	payload: PublicRefreshPayload,
): Promise<boolean> {
	// 只有文章事件需要出站 Webmention；说说、友链、外观等只重建页面。
	if (!payload.postSlug) {
		return false;
	}

	const url = normalizeWebhookUrl(env.WEBMENTION_DISPATCH_URL ?? env.AUTO_DEPLOY_WEBHOOK_URL);
	const token = String(
		env.WEBMENTION_DISPATCH_TOKEN ?? env.AUTO_DEPLOY_WEBHOOK_SECRET ?? "",
	).trim();

	if (!url || !isGitHubDispatchUrl(url)) {
		return false;
	}
	if (!token) {
		console.error("[公开刷新] Webmention dispatch 缺少 GitHub Token，已跳过。");
		return false;
	}

	return postJson(
		url,
		new Headers({
			accept: "application/vnd.github+json",
			authorization: `Bearer ${token}`,
			"content-type": "application/json",
			"user-agent": "cf-astro-blog-admin/1.0",
			"x-github-api-version": "2022-11-28",
		}),
		{
			event_type:
				String(
					env.WEBMENTION_DISPATCH_EVENT_TYPE ?? env.AUTO_DEPLOY_GITHUB_EVENT_TYPE ?? "",
				).trim() || "rebuild-search-index",
			client_payload: buildPayload(env, payload),
		},
	);
}

/**
 * 公开内容写入后的异步副作用：
 * - Workers Builds Deploy Hook：重建预渲染页面；
 * - GitHub repository_dispatch：只补发 Webmention。
 *
 * `AUTO_DEPLOY_*` 是旧 Secret 名，仅作为过渡回退；新部署应使用 `WEBMENTION_DISPATCH_*`。
 */
export async function triggerPublicRefreshHooks(
	env: Env,
	payload: PublicRefreshPayload,
): Promise<boolean> {
	const [buildTriggered, webmentionTriggered] = await Promise.all([
		triggerWorkersBuild(env, payload),
		triggerWebmentionDispatch(env, payload),
	]);

	return buildTriggered || webmentionTriggered;
}
