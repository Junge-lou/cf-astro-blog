/**
 * 构建期内容快照。
 *
 * 只有需要预渲染的页面才 import 这个模块；SSR 页面走 D1，不能从这里取数据，
 * 否则整份文章正文会被打进 Worker bundle。
 *
 * 数据由 `scripts/export-build-data.ts` 生成（CI 在 `astro build` 前执行）。
 * 该文件被 .gitignore 忽略；本地缺失时 `npm run data:ensure` 会写入一个空快照，
 * 保证 `astro check` / `tsc` 能通过。
 */
import raw from "@/generated/build-data.json";
import { type BillSettings, DEFAULT_BILL_SETTINGS } from "@/lib/bill-settings";
import { DEFAULT_SITE_APPEARANCE, type SiteAppearance } from "@/lib/site-appearance";

export interface BuildPost {
	title: string;
	slug: string;
	content: string;
	excerpt: string | null;
	publishedAt: string | null;
	createdAt: string;
	updatedAt: string;
	authorName: string | null;
	metaTitle: string | null;
	metaDescription: string | null;
	canonicalUrl: string | null;
	featuredImageKey: string | null;
	featuredImageAlt: string | null;
	backgroundMode: string;
	backgroundImageKey: string | null;
	backgroundOpacity: number;
	backgroundBlur: number;
	backgroundScale: number;
	backgroundPositionX: number;
	backgroundPositionY: number;
	categoryName: string | null;
	isPinned: boolean;
	pinnedOrder: number;
	interaction: string | null;
	interactionTarget: string | null;
	interactionRsvp: string | null;
}

export interface BuildCategory {
	id: number;
	name: string;
	slug: string;
}

export interface BuildFriend {
	id: number;
	name: string;
	siteUrl: string;
	avatarUrl: string | null;
	description: string;
	contact: string;
}

export interface BuildShuoshuo {
	id: number;
	content: string;
	createdAt: string;
}

interface RawBuildData {
	generatedAt?: string;
	posts?: BuildPost[];
	categories?: BuildCategory[];
	friends?: BuildFriend[];
	shuoshuo?: BuildShuoshuo[];
	shuoshuoHasMore?: boolean;
	appearance?: SiteAppearance | null;
	billSettings?: BillSettings | null;
}

const rawData = raw as RawBuildData;

export const BUILD_DATA = {
	generatedAt: rawData.generatedAt ?? "",
	posts: rawData.posts ?? [],
	categories: rawData.categories ?? [],
	friends: rawData.friends ?? [],
	shuoshuo: rawData.shuoshuo ?? [],
	shuoshuoHasMore: rawData.shuoshuoHasMore ?? false,
	appearance: rawData.appearance ?? DEFAULT_SITE_APPEARANCE,
	billSettings: rawData.billSettings ?? DEFAULT_BILL_SETTINGS,
} as const;

/** 快照为空说明导出步骤没跑（本地开发常见）。构建仍会继续，只是产出空页面。 */
export const hasBuildContent = BUILD_DATA.posts.length > 0;

function toTimestamp(value: string | null | undefined): number {
	if (!value) {
		return 0;
	}

	const parsed = Date.parse(value);
	return Number.isNaN(parsed) ? 0 : parsed;
}

/** 与首页/归档的排序一致：发布时间倒序，其次创建时间倒序。 */
export function compareByPublishedDesc(
	a: Pick<BuildPost, "publishedAt" | "createdAt">,
	b: Pick<BuildPost, "publishedAt" | "createdAt">,
): number {
	return (
		toTimestamp(b.publishedAt) - toTimestamp(a.publishedAt) ||
		toTimestamp(b.createdAt) - toTimestamp(a.createdAt)
	);
}

/** 置顶排序：pinnedOrder 升序，其次发布时间倒序、创建时间倒序。 */
export function compareByPinnedOrder(
	a: Pick<BuildPost, "pinnedOrder" | "publishedAt" | "createdAt">,
	b: Pick<BuildPost, "pinnedOrder" | "publishedAt" | "createdAt">,
): number {
	return a.pinnedOrder - b.pinnedOrder || compareByPublishedDesc(a, b);
}

export function findBuildPost(slug: string): BuildPost | undefined {
	return BUILD_DATA.posts.find((post) => post.slug === slug);
}
