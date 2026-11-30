import type { APIRoute } from "astro";
import { BUILD_DATA, compareByPublishedDesc } from "@/lib/build-data";
import { absolutizeContentUrls, buildRssXml, type RssFeedItem, toRssDate } from "@/lib/rss-feed";
import { encodeRouteParam, renderSafeMarkdown } from "@/lib/security";
import { resolveSiteDescriptionFromAppearance } from "@/lib/site-appearance";
import { siteConfig } from "@/lib/types";

// 订阅源是只读内容：构建期生成，随发布重建。
export const prerender = true;

function buildDescription(post: {
	excerpt: string | null;
	content: string;
	title: string;
}): string {
	const raw = post.excerpt?.trim() || post.content.trim();
	const preview = raw.replace(/\s+/g, " ").slice(0, 220);
	return preview || post.title;
}

export const GET: APIRoute = async () => {
	const appearance = BUILD_DATA.appearance;
	const feedDescription = resolveSiteDescriptionFromAppearance(appearance, siteConfig.description);
	const posts = [...BUILD_DATA.posts].sort(compareByPublishedDesc).slice(0, 30);

	const now = new Date().toUTCString();
	const items: RssFeedItem[] = [];

	for (const post of posts) {
		const url = `${siteConfig.url}/blog/${encodeRouteParam(post.slug)}`;
		const pubDate = toRssDate(post.publishedAt) || toRssDate(post.updatedAt) || now;

		// 全文输出：复用站点同款渲染管线（含安全过滤）。
		// 构建期渲染失败时退化为仅摘要，不影响整个 Feed。
		let contentHtml: string | null = null;
		try {
			const html = await renderSafeMarkdown(post.content);
			contentHtml = absolutizeContentUrls(html, siteConfig.url);
		} catch {
			contentHtml = null;
		}

		items.push({
			title: post.title,
			url,
			description: buildDescription(post),
			contentHtml,
			coverImageUrl: post.featuredImageKey
				? `${siteConfig.url}/media/${post.featuredImageKey}`
				: null,
			pubDate,
		});
	}

	const rss = buildRssXml({
		siteName: siteConfig.name,
		siteUrl: siteConfig.url,
		description: feedDescription,
		language: siteConfig.language,
		feedUrl: `${siteConfig.url}/rss.xml`,
		iconUrl: `${siteConfig.url}/favicon.png`,
		lastBuildDate: now,
		items,
	});

	return new Response(rss, {
		headers: {
			"Content-Type": "application/rss+xml; charset=utf-8",
		},
	});
};
