/**
 * 文章浏览量的去重逻辑。
 *
 * 静态化后文章页不再在服务端计数，改用客户端 `POST /api/posts/:slug/view`，
 * 所以这段逻辑从页面搬到了这里，由接口调用。
 */
import { sanitizePlainText } from "@/lib/security";

export const VIEW_COUNT_DEDUP_TTL_SECONDS = 60 * 60;

export function getClientIpFromRequest(request: Request): string | null {
	const directIp = sanitizePlainText(request.headers.get("cf-connecting-ip"), 64);
	if (directIp) {
		return directIp;
	}

	const forwarded = sanitizePlainText(request.headers.get("x-forwarded-for"), 255);
	if (!forwarded) {
		return null;
	}

	const first = forwarded
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean)[0];
	return sanitizePlainText(first, 64) || null;
}

export function buildPostViewDedupKey(slug: string, clientIp: string): string {
	const safeSlug = sanitizePlainText(slug.toLowerCase(), 120)
		.replaceAll(/[^a-z0-9-]/gu, "-")
		.replaceAll(/-+/g, "-")
		.replaceAll(/^-|-$/g, "");
	const safeIp = sanitizePlainText(clientIp.toLowerCase(), 64).replaceAll(/[^a-z0-9:._-]/gu, "_");
	return `post:view:dedup:${safeSlug || "post"}:${safeIp || "unknown"}`;
}

/**
 * 同一 IP 对同一篇文章一小时只计一次。
 * 拿不到 IP 时按"可以计数"处理，避免反向代理场景下完全不计数。
 */
export async function shouldCountPostViewOnce(
	env: Env,
	options: { slug: string; request: Request },
): Promise<boolean> {
	const clientIp = getClientIpFromRequest(options.request);
	if (!clientIp) {
		return true;
	}

	const dedupKey = buildPostViewDedupKey(options.slug, clientIp);
	const existing = await env.SESSION.get(dedupKey);
	if (existing) {
		return false;
	}

	await env.SESSION.put(dedupKey, "1", { expirationTtl: VIEW_COUNT_DEDUP_TTL_SECONDS });
	return true;
}
