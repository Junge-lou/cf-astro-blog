import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { AdminAppEnv } from "@/admin/middleware/auth";
import { blogPosts } from "@/db/schema";
import { getDb } from "@/lib/db";
import { shouldCountPostViewOnce } from "@/lib/post-view";
import { getPublicPostBySlugCondition } from "@/lib/public-content";
import { decodeRouteParam, sanitizeSlug } from "@/lib/security";

/**
 * 公开文章接口（无鉴权）。
 *
 * 目前只有一个用途：静态文章页的浏览量上报。
 * 恒返回 204，且不写 Cookie —— 失败、重复、非法 slug 都不应影响页面。
 */
export const publicPostRoutes = new Hono<AdminAppEnv>();

publicPostRoutes.post("/:slug/view", async (c) => {
	const slug = sanitizeSlug(decodeRouteParam(c.req.param("slug") ?? ""));
	if (!slug) {
		return c.body(null, 204);
	}

	try {
		const db = getDb(c.env.DB);
		const [row] = await db
			.select({ id: blogPosts.id })
			.from(blogPosts)
			.where(getPublicPostBySlugCondition(slug))
			.limit(1);

		if (!row) {
			return c.body(null, 204);
		}

		const shouldCount = await shouldCountPostViewOnce(c.env, { slug, request: c.req.raw });
		if (shouldCount) {
			await db
				.update(blogPosts)
				.set({ viewCount: sql`${blogPosts.viewCount} + 1` })
				.where(eq(blogPosts.id, row.id))
				.run();
		}
	} catch {
		// 计数失败不影响页面：静默返回 204
	}

	return c.body(null, 204);
});
