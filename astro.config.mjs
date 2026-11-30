// @ts-check
import cloudflare from "@astrojs/cloudflare";
import { defineConfig } from "astro/config";

export default defineConfig({
	output: "server",
	compressHTML: true,
	// 预渲染页面输出为 `blog/<slug>.html`（而不是 `blog/<slug>/index.html`）。
	// 静态资源层的默认路由（auto-trailing-slash）对 "文件" 形式的 URL 直接 200，
	// 对 "目录 index" 形式会 307 到带尾斜杠的地址 —— 而本站的规范 URL 不带尾斜杠，
	// 多一次跳转就多一次跨境往返。
	build: {
		format: "file",
	},
	// 关闭 Astro prefetch。
	//
	// 原因：Cloudflare 会拒绝对"会落到 Worker 的请求"做 speculation prefetch，
	// 响应是 503 + `Cf-Speculation-Refused: prefetch refused: disabled for worker requests`。
	// 也就是说 `prefetchStrategy: "hover"` 在本站从未生效，每次页面访问还额外发出
	// 4–10 个必然失败的请求（见 docs/china-access-performance.md）。
	//
	// 静态化完成后页面由 assets 层直接返回，届时可以复测 prefetch 是否恢复；
	// 若要恢复，优先用 fetch(url, { priority: "low" }) 自行预取，不要用
	// `<link rel="prefetch">`（它带 Sec-Purpose，会被同样拒绝）。
	prefetch: false,
	adapter: cloudflare({}),
	site: "https://ffaff.fun",
	vite: {
		resolve: {
			alias: {
				"@": "/src",
			},
		},
		// 每次构建生成一个唯一标识，渲染进 <meta name="build-id">。
		//
		// 两个用途：
		// 1. 预渲染 HTML 的内容因此每次部署都会变化。Cloudflare 静态资源上传按内容
		//    哈希去重，若某次部署被取消，已上传但未进入任何版本清单的文件会在后续
		//    部署里被误判为"已上传"而跳过，表现为线上 404（本次排查踩到过）。
		// 2. 排查"线上到底是哪个版本"时可以直接看页面头。
		define: {
			__BUILD_ID__: JSON.stringify(new Date().toISOString()),
		},
		build: {
			// 低于此大小的资源内联为 base64，减少额外 HTTP 请求
			assetsInlineLimit: 4096,
			// 启用 CSS 代码分割 (Astro 默认已开启，显式声明确保)
			cssCodeSplit: true,
			minify: "esbuild",
			// 说明：这里曾有一段 manualChunks，把 katex / marked / drizzle / hono
			// 拆成独立 chunk。该配置对 Cloudflare Workers 的 SSR 产物无效——Worker
			// 是一个整体 bundle，拆 chunk 既不减少上传体积也不减少解析量，只会让
			// astro.config 看起来在做优化。故移除。
		},
	},
});
