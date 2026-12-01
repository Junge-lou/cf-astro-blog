import { and, desc, eq, lt, or } from "drizzle-orm";
import { Hono } from "hono";
import { shuoshuoPosts } from "@/db/schema";
import { getDb } from "@/lib/db";
import { formatDate } from "@/lib/format";
import type { AdminAppEnv } from "../middleware/auth";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const SQLITE_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/u;

const publicShuoshuo = new Hono<AdminAppEnv>();

function resolveLimit(rawValue: string | undefined): number {
	const value = Number(rawValue ?? DEFAULT_PAGE_SIZE);
	return Number.isInteger(value) && value >= 1 && value <= MAX_PAGE_SIZE
		? value
		: DEFAULT_PAGE_SIZE;
}

publicShuoshuo.get("/", async (c) => {
	const before = c.req.query("before")?.trim() || null;
	const beforeIdRaw = c.req.query("beforeId")?.trim() || null;
	const hasCursor = before !== null || beforeIdRaw !== null;
	const beforeId = beforeIdRaw ? Number(beforeIdRaw) : null;
	const validCursor =
		before !== null &&
		SQLITE_TIMESTAMP_RE.test(before) &&
		beforeId !== null &&
		Number.isInteger(beforeId) &&
		beforeId > 0;

	if (hasCursor && !validCursor) {
		return c.json({ error: "Invalid cursor" }, 400);
	}

	const limit = resolveLimit(c.req.query("limit"));
	const cursorCondition =
		before && beforeId
			? or(
					lt(shuoshuoPosts.createdAt, before),
					and(eq(shuoshuoPosts.createdAt, before), lt(shuoshuoPosts.id, beforeId)),
				)
			: undefined;
	const whereCondition = cursorCondition
		? and(eq(shuoshuoPosts.status, "published"), cursorCondition)
		: eq(shuoshuoPosts.status, "published");

	const rows = await getDb(c.env.DB)
		.select({
			id: shuoshuoPosts.id,
			content: shuoshuoPosts.content,
			createdAt: shuoshuoPosts.createdAt,
		})
		.from(shuoshuoPosts)
		.where(whereCondition)
		.orderBy(desc(shuoshuoPosts.createdAt), desc(shuoshuoPosts.id))
		.limit(limit + 1);

	const hasMore = rows.length > limit;
	const items = rows.slice(0, limit).map((item) => ({
		...item,
		createdAtLabel: formatDate(item.createdAt),
	}));
	const lastItem = items.at(-1);

	c.header("Cache-Control", "public, max-age=30, stale-while-revalidate=300");
	return c.json({
		items,
		nextCursor: hasMore && lastItem ? { createdAt: lastItem.createdAt, id: lastItem.id } : null,
	});
});

export { publicShuoshuo };
