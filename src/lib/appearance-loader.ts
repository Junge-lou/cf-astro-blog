/**
 * 运行时（SSR）获取站点外观。
 *
 * 单独成文件的原因：`Base.astro` 要被预渲染页面复用，不能顶层 import
 * `cloudflare:workers`；只有 SSR 页面才允许 import 这里。
 */
import { env } from "cloudflare:workers";
import { getDb } from "@/lib/db";
import {
	DEFAULT_SITE_APPEARANCE,
	getSiteAppearance,
	type SiteAppearance,
} from "@/lib/site-appearance";

export async function loadSiteAppearance(): Promise<SiteAppearance> {
	try {
		return await getSiteAppearance(getDb(env.DB));
	} catch {
		// D1 未绑定时使用默认外观
		return DEFAULT_SITE_APPEARANCE;
	}
}
