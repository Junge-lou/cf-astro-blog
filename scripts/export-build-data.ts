/**
 * 导出构建期内容快照（`src/generated/build-data.json`）。
 *
 * 预渲染页面在构建期执行，拿不到 `cloudflare:workers`，所以数据必须先落成文件。
 * 这里直接调 wrangler 的 D1 查询，而不是在构建脚本里连数据库：
 * 保持"D1 是唯一事实来源"，同时不引入额外的 HTTP 驱动依赖。
 *
 * 用法：
 *   tsx scripts/export-build-data.ts --remote   生产（CI 部署前）
 *   tsx scripts/export-build-data.ts --local    本地开发
 *   tsx scripts/export-build-data.ts --ensure   仅在缺失时写入空快照
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseBillSettingsJson } from "../src/lib/bill-settings";
import {
	DEFAULT_SITE_APPEARANCE,
	normalizeSiteAppearanceInput,
	type SiteAppearance,
} from "../src/lib/site-appearance";

const OUTPUT_PATH = join(process.cwd(), "src", "generated", "build-data.json");
const EMPTY_SNAPSHOT = {
	generatedAt: "",
	posts: [],
	categories: [],
	friends: [],
	shuoshuo: [],
	appearance: null,
	billSettings: null,
};

function writeSnapshot(value: unknown): void {
	mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
	writeFileSync(OUTPUT_PATH, `${JSON.stringify(value)}\n`, "utf8");
}

const args = new Set(process.argv.slice(2));
const ensureOnly = args.has("--ensure");
const mode = args.has("--local") ? "--local" : "--remote";

if (ensureOnly) {
	if (!existsSync(OUTPUT_PATH)) {
		writeSnapshot(EMPTY_SNAPSHOT);
		console.log("[build-data] 已写入空快照（仅用于类型检查）");
	}
	process.exit(0);
}

const WRANGLER_ENTRY = join(process.cwd(), "node_modules", "wrangler", "bin", "wrangler.js");

type SqlRow = Record<string, unknown>;

function query(sql: string): SqlRow[] {
	const stdout = execFileSync(
		process.execPath,
		[WRANGLER_ENTRY, "d1", "execute", "DB", mode, "--json", "--command", sql],
		{ encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 },
	);

	// wrangler 偶尔会在 JSON 前打印提示信息，截取第一个 '[' 到最后一个 ']'
	const start = stdout.indexOf("[");
	const end = stdout.lastIndexOf("]");
	if (start < 0 || end <= start) {
		throw new Error(`wrangler 未返回可解析的 JSON：${stdout.slice(0, 400)}`);
	}

	const parsed = JSON.parse(stdout.slice(start, end + 1)) as Array<{ results?: SqlRow[] }>;
	return parsed[0]?.results ?? [];
}

function camelizeRow(row: SqlRow): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(row)) {
		const camelKey = key.replace(/_([a-z0-9])/gu, (_, char: string) => char.toUpperCase());
		result[camelKey] = value;
	}
	return result;
}

function toNumber(value: unknown): number {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : 0;
}

function toNullableString(value: unknown): string | null {
	return typeof value === "string" ? value : null;
}

// 可见性条件必须与 src/lib/public-content.ts 的 getPublicPostVisibilityCondition() 一致。
// publish_at 是 toISOString() 格式，只能用同格式的 strftime 比较。
const POSTS_SQL = `
SELECT p.title, p.slug, p.content, p.excerpt,
       p.published_at AS publishedAt, p.created_at AS createdAt, p.updated_at AS updatedAt,
       p.author_name AS authorName, p.meta_title AS metaTitle, p.meta_description AS metaDescription,
       p.canonical_url AS canonicalUrl, p.featured_image_key AS featuredImageKey,
       p.featured_image_alt AS featuredImageAlt, p.background_mode AS backgroundMode,
       p.background_image_key AS backgroundImageKey, p.background_opacity AS backgroundOpacity,
       p.background_blur AS backgroundBlur, p.background_scale AS backgroundScale,
       p.background_position_x AS backgroundPositionX, p.background_position_y AS backgroundPositionY,
       c.name AS categoryName, p.is_pinned AS isPinned, p.pinned_order AS pinnedOrder,
       p.interaction AS interaction, p.interaction_target AS interactionTarget,
       p.interaction_rsvp AS interactionRsvp
FROM blog_posts p
LEFT JOIN blog_categories c ON p.category_id = c.id
WHERE p.deleted_at IS NULL
  AND (p.status = 'published'
       OR (p.status = 'scheduled' AND p.publish_at IS NOT NULL
           AND p.publish_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))
ORDER BY p.published_at DESC
`;

const CATEGORIES_SQL = "SELECT id, name, slug FROM blog_categories ORDER BY name ASC";

const FRIENDS_SQL = `
SELECT id, name, site_url AS siteUrl, avatar_url AS avatarUrl, description, contact
FROM friend_links
WHERE status = 'approved'
ORDER BY name ASC
`;

const SHUOSHUO_SQL = `
SELECT content, created_at AS createdAt
FROM shuoshuo_posts
WHERE status = 'published'
ORDER BY created_at DESC
LIMIT 20
`;

const APPEARANCE_SQL = "SELECT * FROM site_appearance_settings WHERE id = 1 LIMIT 1";

let postRows: SqlRow[] = [];
try {
	postRows = query(POSTS_SQL);
} catch (error) {
	if (mode === "--local") {
		console.warn("[build-data] 本地 D1 读取失败，写入空快照：", (error as Error).message);
		writeSnapshot(EMPTY_SNAPSHOT);
		process.exit(0);
	}
	throw error;
}

const categories = query(CATEGORIES_SQL);
const friends = query(FRIENDS_SQL);
const shuoshuo = query(SHUOSHUO_SQL);
const appearanceRow = query(APPEARANCE_SQL)[0] ?? null;
const appearanceCamel = appearanceRow ? camelizeRow(appearanceRow) : null;

let appearance: SiteAppearance = DEFAULT_SITE_APPEARANCE;
if (appearanceCamel) {
	try {
		appearance = normalizeSiteAppearanceInput(appearanceCamel as never);
	} catch (error) {
		console.warn("[build-data] 外观归一化失败，使用默认值：", (error as Error).message);
	}
}

const billSettings = parseBillSettingsJson(
	appearanceCamel ? (appearanceCamel.homeBillJson as string | null) : null,
);

const posts = postRows.map((row) => ({
	title: String(row.title ?? ""),
	slug: String(row.slug ?? ""),
	content: String(row.content ?? ""),
	excerpt: toNullableString(row.excerpt),
	publishedAt: toNullableString(row.publishedAt),
	createdAt: String(row.createdAt ?? ""),
	updatedAt: String(row.updatedAt ?? ""),
	authorName: toNullableString(row.authorName),
	metaTitle: toNullableString(row.metaTitle),
	metaDescription: toNullableString(row.metaDescription),
	canonicalUrl: toNullableString(row.canonicalUrl),
	featuredImageKey: toNullableString(row.featuredImageKey),
	featuredImageAlt: toNullableString(row.featuredImageAlt),
	backgroundMode: String(row.backgroundMode ?? "global"),
	backgroundImageKey: toNullableString(row.backgroundImageKey),
	backgroundOpacity: toNumber(row.backgroundOpacity),
	backgroundBlur: toNumber(row.backgroundBlur),
	backgroundScale: toNumber(row.backgroundScale),
	backgroundPositionX: toNumber(row.backgroundPositionX),
	backgroundPositionY: toNumber(row.backgroundPositionY),
	categoryName: toNullableString(row.categoryName),
	isPinned: Boolean(Number(row.isPinned ?? 0)),
	pinnedOrder: toNumber(row.pinnedOrder),
	interaction: toNullableString(row.interaction),
	interactionTarget: toNullableString(row.interactionTarget),
	interactionRsvp: toNullableString(row.interactionRsvp),
}));

if (posts.length === 0 && mode === "--remote") {
	console.error("[build-data] 远程导出为 0 篇文章，拒绝写入（避免发布空站）");
	process.exit(1);
}

writeSnapshot({
	generatedAt: new Date().toISOString(),
	posts,
	categories,
	friends,
	shuoshuo,
	appearance,
	billSettings,
});

console.log(
	`[build-data] 已导出 ${posts.length} 篇文章、${categories.length} 个分类、${friends.length} 个友链、${shuoshuo.length} 条说说`,
);
