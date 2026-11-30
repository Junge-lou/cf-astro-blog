/**
 * 前台页面的 Content-Security-Policy。
 *
 * 抽成纯函数的原因有两个：
 * 1. middleware 与预渲染页面共用同一份策略（预渲染页由 assets 层直出，
 *    不经过 middleware，只能在 `public/_headers` 里重复声明）；
 * 2. `tests/unit/static-headers.test.ts` 会断言 `_headers` 里的 CSP 与本函数
 *    输出逐字节一致，避免两处漂移。
 */
import { MOMO_COMMENT_API_URL, MOMO_COMMENT_CDN_HOSTS } from "@/lib/comment";
import { buildContentImgSrc } from "@/lib/csp";

function buildScriptSources(): string[] {
	return [
		"'self'",
		"'unsafe-inline'",
		// 评论区的无感验证会在**浏览器里**用 `new WebAssembly.Module()` 编译内联
		// WASM（HashWX 工作量证明）。Chrome 97+ / Firefox 103+ 要求 script-src
		// 明确列出 `'wasm-unsafe-eval'`，它只开放 WebAssembly 编译、不等于
		// `'unsafe-eval'`。缺了它的表现极具欺骗性：页面、列表、表单全部正常，
		// 只有点「发送」时评论发不出去，控制台是一行 WASM 编译被拒的 CSP 报错。
		"'wasm-unsafe-eval'",
		"https://challenges.cloudflare.com",
		"https://static.cloudflareinsights.com",
		// 评论组件已自托管在 /vendor/momo-comment/（同源），因此这里不再需要
		// jsDelivr —— 少一个能被前置的外域脚本源，也少一次跨域 TLS 握手。
	];
}

function buildConnectSources(): string[] {
	return [
		"'self'",
		"https://challenges.cloudflare.com",
		"https://static.cloudflareinsights.com",
		"https://cloudflareinsights.com",
		"https://webmention.io",
		MOMO_COMMENT_API_URL,
		...MOMO_COMMENT_CDN_HOSTS,
	];
}

export function buildPublicContentSecurityPolicy(options: {
	frameAncestors: "'self'" | "'none'";
}): string {
	return [
		"default-src 'self'",
		"base-uri 'self'",
		`frame-ancestors ${options.frameAncestors}`,
		"object-src 'none'",
		// `form-action` 限制的是**表单提交的目标**。Webmention 面板的「发送」
		// 表单直接 POST 到 webmention.io（无 JS 时的兜底路径）；只写 'self'
		// 会让它被静默拦掉，控制台报
		// "Refused to send form data ... form-action 'self'"。
		"form-action 'self' https://webmention.io",
		// 视频与音频统一由 media-src 管辖（CSP 里**没有** video-src 这个指令，
		// 写上去浏览器会丢弃整条并在控制台报 "Unrecognized directive"，
		// 结果 <video> 反而回落到 default-src 'self'，外链视频全被拦住）。
		"media-src 'self' https: data:",
		`script-src ${buildScriptSources().join(" ")}`,
		"style-src 'self' 'unsafe-inline'",
		`img-src ${buildContentImgSrc({ allowAnyHttps: true })}`,
		"font-src 'self' data: https:",
		`connect-src ${buildConnectSources().join(" ")}`,
		// 评论组件的 PoW 求解 Worker 由 Vite 内联成 Blob 构建（`?worker&inline`）。
		// 只放行 blob:，不放行任何外部脚本源；未放行时组件会退回主线程串行求解，
		// 功能仍可用但解题明显变慢（表现是「验证成功」要等到 1–2 秒）。
		"worker-src 'self' blob:",
		"frame-src 'self' https://challenges.cloudflare.com https://www.youtube.com https://player.bilibili.com https://webmention.io",
	].join("; ");
}
