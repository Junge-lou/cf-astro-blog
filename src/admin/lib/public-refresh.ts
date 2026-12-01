/**
 * 公开内容变更后的统一刷新。
 *
 * 站点里有两类公开内容：
 * - SSR：`/blog`、`/blog/<slug>`、`/search`、`/friends/apply` —— 直读 D1，
 *   只需要让边缘缓存失效；
 * - 预渲染：`/`、`/friends`、`/shuoshuo`、`/rss.xml`、`/sitemap.xml` —— 是构建期产物，
 *   只有重新部署才会更新。
 *
 * 所以任何会改变上面两类页面的写操作（文章、说说、友链、外观、票面）都必须同时：
 * 1. 递增内容版本号（KV）→ SSR 页面的边缘缓存立即失效；
 * 2. 触发 Workers Builds Deploy Hook → 预渲染页面与订阅文件随之更新；
 * 3. 可选触发 GitHub Webmention dispatch → 不参与部署。
 *
 * 钩子失败只记日志，不影响保存结果。Workers Builds 自己负责排队与构建历史。
 */
import { triggerDeployHook } from "@/admin/lib/deploy-hook";
import { runInBackground } from "@/lib/background";
import { bumpContentCacheVersion } from "@/lib/content-version";

export interface PublicRefreshPayload {
	event: string;
	postId?: number;
	postSlug?: string;
	postStatus?: string;
}

export async function refreshPublicContent(env: Env, payload: PublicRefreshPayload): Promise<void> {
	// 钩子最长等 6 秒，且只负责排队重建/通知；交给 waitUntil 在响应后继续跑。
	runInBackground(triggerDeployHook(env, payload));
	// 版本号递增留在关键路径上：它决定 SSR 页面何时对访客可见。
	await bumpContentCacheVersion(env);
}
