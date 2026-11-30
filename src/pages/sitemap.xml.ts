import type { APIRoute } from "astro";
import { BUILD_DATA } from "@/lib/build-data";
import { encodeRouteParam } from "@/lib/security";
import { siteConfig } from "@/lib/types";

// 站点地图是只读内容：构建期生成，随发布重建。
export const prerender = true;

export const GET: APIRoute = () => {
	const posts = [...BUILD_DATA.posts].sort(
		(a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
	);

	const staticPages = [
		{ url: "/", priority: "1.0" },
		{ url: "/blog", priority: "0.9" },
		{ url: "/friends", priority: "0.7" },
		{ url: "/search", priority: "0.5" },
	];

	const urls = [
		...staticPages.map(
			(page) => `
	<url>
		<loc>${siteConfig.url}${page.url}</loc>
		<priority>${page.priority}</priority>
	</url>`,
		),
		...posts.map(
			(post) => `
	<url>
		<loc>${siteConfig.url}/blog/${encodeRouteParam(post.slug)}</loc>
		<lastmod>${post.updatedAt}</lastmod>
		<priority>0.7</priority>
	</url>`,
		),
	].join("\n");

	const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
	${urls}
</urlset>`;

	return new Response(sitemap.trim(), {
		headers: {
			"Content-Type": "application/xml; charset=utf-8",
		},
	});
};
