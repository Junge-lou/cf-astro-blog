import { Hono } from "hono";
import { buildContentImgSrc } from "@/lib/csp";
import type { AdminAppEnv } from "./middleware/auth";
import { analyticsRoutes } from "./routes/analytics";
import { appearanceRoutes } from "./routes/appearance";
import { authRoutes } from "./routes/auth";
import { billRoutes } from "./routes/bill";
import { dashboardRoutes } from "./routes/dashboard";
import { friendLinksRoutes } from "./routes/friend-links";
import { friendsRoutes } from "./routes/friends";
import { mcpRoutes } from "./routes/mcp";
import { mediaRoutes } from "./routes/media";
import { postsRoutes } from "./routes/posts";
import { publicAiRoutes } from "./routes/public-ai";
import { publicAnalyticsRoutes } from "./routes/public-analytics";
import { publicShuoshuo } from "./routes/public-shuoshuo";
import { shuoshuoRoutes } from "./routes/shuoshuo";

const app = new Hono<AdminAppEnv>();

function applySecurityHeaders(pathname: string, response: Response) {
	response.headers.set("X-Content-Type-Options", "nosniff");
	response.headers.set("X-Frame-Options", "DENY");
	response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
	response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
	response.headers.set("Cross-Origin-Opener-Policy", "same-origin");

	const contentType = response.headers.get("content-type") ?? "";
	if (!contentType.includes("text/html")) {
		return;
	}

	response.headers.set("Cache-Control", "no-store");

	if (pathname.startsWith("/auth")) {
		response.headers.set(
			"Content-Security-Policy",
			[
				"default-src 'self'",
				"base-uri 'self'",
				"frame-ancestors 'none'",
				"object-src 'none'",
				"form-action 'self'",
				// 视频与音频统一由 media-src 管辖（CSP 里**没有** video-src 这个指令，
				// 写上去浏览器会直接丢弃整条并打印 "Unrecognized directive"）。
				// 这里放行 https: 是为了 MP4 直链与 B 站/腾讯视频的 iframe 源。
				"media-src 'self' https: data:",
				"script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com",
				"style-src 'self' 'unsafe-inline'",
				`img-src ${buildContentImgSrc()}`,
				"font-src 'self'",
				"connect-src 'self' https://challenges.cloudflare.com",
				"frame-src https://challenges.cloudflare.com https://www.youtube.com https://player.bilibili.com",
			].join("; "),
		);
		return;
	}

	if (pathname.startsWith("/admin")) {
		response.headers.set(
			"Content-Security-Policy",
			[
				"default-src 'self'",
				"base-uri 'self'",
				"frame-ancestors 'none'",
				"object-src 'none'",
				"form-action 'self'",
				"script-src 'self' https://static.cloudflareinsights.com",
				"style-src 'self' 'unsafe-inline'",
				// 后台比 /auth 更严格：只放行后台编辑器实际会引用的那一个图床，
				// 而不是复用 CONTENT_IMAGE_HOSTS 的整张表。这是有意的，别"顺手统一"。
				"img-src 'self' data: https://typora-piclists.oss-cn-shenzhen.aliyuncs.com",
				"font-src 'self'",
				"connect-src 'self'",
			].join("; "),
		);
	}
}

app.use("*", async (c, next) => {
	await next();
	applySecurityHeaders(c.req.path, c.res);
});

app.route("/auth", authRoutes);
app.route("/analytics", publicAnalyticsRoutes);
app.route("/ai", publicAiRoutes);
app.route("/shuoshuo", publicShuoshuo);
app.route("/mcp", mcpRoutes);
app.route("/admin", dashboardRoutes);
app.route("/admin/appearance", appearanceRoutes);
app.route("/admin/bill", billRoutes);
app.route("/admin/posts", postsRoutes);
app.route("/admin/shuoshuo", shuoshuoRoutes);
app.route("/admin/friends", friendsRoutes);
app.route("/admin/media", mediaRoutes);
app.route("/admin/analytics", analyticsRoutes);
app.route("/friend-links", friendLinksRoutes);

app.get("/health", (c) => c.json({ status: "ok", timestamp: new Date().toISOString() }));

export { app };
