import { defineMiddleware } from "astro:middleware";
import { runInBackground } from "@/lib/background";
import { getContentCacheVersion } from "@/lib/content-version";
import { buildPublicContentSecurityPolicy } from "@/lib/csp-policy";
// 缓存键归一化、TTL 决策等纯逻辑都在这里，便于单元测试与跨文件共用同一规则。
// 注意：不要从 @/lib/security 引入任何东西——它顶层依赖 katex/marked/
// sanitize-html，会把整个 Markdown 渲染栈拖进中间件的模块图。
import {
	buildEdgeCacheKeyUrl,
	canUseEdgeCache,
	isMediaPath,
	normalizePathname,
	resolveEdgeCacheTtl,
} from "@/lib/edge-cache-key";

const CONTENT_VERSION_MEMO_TTL_MS = 15_000;

// 内容版本号进程级缓存：避免每次请求都读 KV。
// 15 秒的窗口意味着发文后全球各节点最多 15 秒内切换到新缓存键。
let contentVersionMemo: { value: string; expiresAt: number } | null = null;

async function resolveContentVersion(): Promise<string> {
	const now = Date.now();
	if (contentVersionMemo && contentVersionMemo.expiresAt > now) {
		return contentVersionMemo.value;
	}

	try {
		const { env } = await import("cloudflare:workers");
		const value = await getContentCacheVersion(env);
		contentVersionMemo = { value, expiresAt: now + CONTENT_VERSION_MEMO_TTL_MS };
		return value;
	} catch {
		return "0";
	}
}

function getEdgeCache(): Cache | null {
	if (typeof caches === "undefined") {
		return null;
	}

	const defaultCache = (caches as unknown as { default?: Cache }).default;
	return defaultCache || null;
}

function applySecurityHeaders(pathname: string, response: Response, isAdminPreview: boolean) {
	const normalizedPath = normalizePathname(pathname);

	response.headers.set("X-Content-Type-Options", "nosniff");
	response.headers.set("X-Frame-Options", isAdminPreview ? "SAMEORIGIN" : "DENY");
	response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
	response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
	response.headers.set("Cross-Origin-Opener-Policy", "same-origin");

	// 媒体资源跳过 Vary：图片已按目标格式编码，按 Accept-Encoding 拆分会
	// 产生多个缓存条目，降低边缘命中率且没有收益。
	if (!isMediaPath(normalizedPath)) {
		// 告知 CDN/浏览器响应可因 Accept-Encoding 和 Cookie 而不同
		const existingVary = response.headers.get("Vary") || "";
		const varySegments = new Set(
			existingVary
				.split(",")
				.map((s) => s.trim())
				.filter(Boolean),
		);
		varySegments.add("Accept-Encoding");
		if (response.headers.has("set-cookie")) {
			varySegments.add("Cookie");
		}
		response.headers.set("Vary", [...varySegments].join(", "));
	}

	// 媒体资源只写入边缘缓存，不改写 Cache-Control：
	// 媒体路由已设置了准确的 `immutable` 语义，此处覆盖会把它冲掉。
	if (!isMediaPath(normalizedPath) && !normalizedPath.startsWith("/api/")) {
		const frameAncestors: "'self'" | "'none'" = isAdminPreview ? "'self'" : "'none'";
		response.headers.set(
			"Content-Security-Policy",
			buildPublicContentSecurityPolicy({ frameAncestors }),
		);
	}
}

const GONE_PAGE_HTML =
	'<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>410 文章已删除</title></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#666;background:#f6f6f6"><div style="text-align:center"><h1 style="font-size:3rem;margin:0;color:#444">410</h1><p>这篇文章已被作者删除。</p><p><a href="/blog" style="color:#555">返回文章列表</a></p></div></body></html>';

function decodeSlugFromPath(pathname: string): string | null {
	if (!/^\/blog\/[^/]+$/u.test(pathname)) {
		return null;
	}

	try {
		return decodeURIComponent(pathname.slice("/blog/".length));
	} catch {
		return null;
	}
}

/**
 * 文章页预渲染后，Astro 不再为"未知 slug"提供 SSR 路由，它只会落到 404。
 * 但 W3C Webmention 3.1.5 要求已删除的 source 返回 410，因此这里对 404 成本兜底：
 * 只有 404 才动态加载 drizzle 与 schema，正常请求不承担这部分模块开销。
 */
async function buildGoneResponse(pathname: string): Promise<Response | null> {
	const slug = decodeSlugFromPath(pathname);
	if (!slug) {
		return null;
	}

	try {
		const [{ env }, { getDb }, { blogPosts }, { eq }] = await Promise.all([
			import("cloudflare:workers"),
			import("@/lib/db"),
			import("@/db/schema"),
			import("drizzle-orm"),
		]);
		const db = getDb(env.DB);
		const [row] = await db
			.select({ deletedAt: blogPosts.deletedAt })
			.from(blogPosts)
			.where(eq(blogPosts.slug, slug))
			.limit(1);

		if (!row?.deletedAt) {
			return null;
		}

		return new Response(GONE_PAGE_HTML, {
			status: 410,
			headers: { "content-type": "text/html; charset=utf-8" },
		});
	} catch {
		return null;
	}
}

export const onRequest = defineMiddleware(async (context, next) => {
	const isAdminPreview = context.url.searchParams.get("adminPreview") === "1";
	const pathname = normalizePathname(context.url.pathname);
	const shouldUseEdgeCache =
		!context.isPrerendered &&
		canUseEdgeCache({
			method: context.request.method.toUpperCase(),
			isAdminPreview,
			pathname,
			hasAuthorization: context.request.headers.has("authorization"),
		});
	const edgeCache = getEdgeCache();
	const edgeCacheTtl = resolveEdgeCacheTtl(pathname);
	// 媒体资源不参与内容版本号，避免白白读取一次 KV
	const shouldResolveVersion = shouldUseEdgeCache && !isMediaPath(pathname);
	const contentVersion = shouldResolveVersion ? await resolveContentVersion() : "0";
	// 每次构建注入的 BUILD_ID 也进入缓存命名空间。这样即使部署命令没有额外写 KV，
	// 新 Worker 版本也不会命中旧版本通过 Cache API 写入的页面。
	const cacheNamespace = `${contentVersion}:${__BUILD_ID__}`;
	const cacheKeyUrl = buildEdgeCacheKeyUrl(context.url, cacheNamespace);
	const cacheKey = new Request(cacheKeyUrl.toString(), { method: "GET" });

	if (shouldUseEdgeCache && edgeCache) {
		try {
			const cachedResponse = await edgeCache.match(cacheKey);
			if (cachedResponse) {
				// Cloudflare 的 cache.match() 返回的 Response（含 clone）headers 不可变，
				// 直接 set 会抛 "Can't modify immutable headers"，
				// 需用 new Response(body, init) 重建可变副本
				const response = new Response(cachedResponse.body, cachedResponse);
				response.headers.set("X-Edge-Cache", "HIT");
				applySecurityHeaders(pathname, response, isAdminPreview);
				return response;
			}
		} catch (error) {
			// 边缘缓存读取失败时回退实时渲染，避免影响主链路
			console.error("[edge-cache] match 失败", cacheKey.url, error);
		}
	}

	const response = await next();
	applySecurityHeaders(pathname, response, isAdminPreview);

	if (response.status === 404) {
		const gone = await buildGoneResponse(pathname);
		if (gone) {
			applySecurityHeaders(pathname, gone, isAdminPreview);
			return gone;
		}
	}

	if (
		shouldUseEdgeCache &&
		edgeCache &&
		edgeCacheTtl > 0 &&
		response.status === 200 &&
		!response.headers.has("set-cookie")
	) {
		const existingCacheControl = response.headers.get("cache-control") || "";
		if (!/no-store|private/iu.test(existingCacheControl)) {
			const cacheControl = isMediaPath(pathname)
				? existingCacheControl
				: // max-age 与 s-maxage 保持一致：
					// 浏览器缓存使 Astro prefetch 预取的内容可以被 ClientRouter 的 fetch() 直接命中，
					// 避免每次导航都需要服务器往返，彻底消除点击延迟。
					`public, s-maxage=${edgeCacheTtl}, max-age=${edgeCacheTtl}, stale-while-revalidate=86400`;
			response.headers.set("Cache-Control", cacheControl);
			response.headers.set("X-Edge-Cache", "MISS");

			const responseForCache = response.clone();
			responseForCache.headers.set("Cache-Control", cacheControl);
			// 写缓存不需要挡在响应前面：它对本请求的结果没有任何影响，
			// 失败只会让下一次请求重新渲染（与今天 put 抛错时的行为一致）。
			// 交给 waitUntil 后，缓存未命中的请求可以立刻把正文交给客户端。
			runInBackground(
				edgeCache.put(cacheKey, responseForCache).catch((error) => {
					console.error("[edge-cache] put 失败", cacheKey.url, error);
				}),
			);
		}
	}

	return response;
});
