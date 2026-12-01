/// <reference types="astro/client" />

/** 构建时注入的唯一标识（见 astro.config.mjs 的 vite.define） */
declare const __BUILD_ID__: string;

interface Env {
	DB: D1Database;
	MEDIA_BUCKET: R2Bucket;
	SESSION: KVNamespace;
	ASSETS: Fetcher;
	/**
	 * Cloudflare Images 绑定。适配器在构建时会自动把它写进生成的 wrangler 配置
	 * （构建日志可见 "Enabling image processing with Cloudflare Images ... IMAGES"）。
	 *
	 * 这里声明为可选：它取决于账号是否开通 Cloudflare Images，以及 image service 的
	 * 配置。调用处应当把"拿不到绑定"当成正常分支处理（回退为不转换），而不是抛错。
	 */
	IMAGES?: ImagesBinding;

	SITE_URL: string;
	TURNSTILE_SITE_KEY: string;
	/** Workers Builds Deploy Hook；后台内容变更时触发唯一生产部署。 */
	WORKERS_BUILD_DEPLOY_HOOK_URL?: string;
	/** GitHub repository_dispatch，仅用于补发 Webmention。 */
	WEBMENTION_DISPATCH_URL?: string;
	WEBMENTION_DISPATCH_TOKEN?: string;
	WEBMENTION_DISPATCH_EVENT_TYPE?: string;
	/** 旧 Webmention Secret 名，仅作过渡回退。 */
	AUTO_DEPLOY_WEBHOOK_URL?: string;
	/** 旧 Webmention Secret 名，仅作过渡回退。 */
	AUTO_DEPLOY_WEBHOOK_SECRET?: string;
	/** 旧 Webmention Secret 名，仅作过渡回退。 */
	AUTO_DEPLOY_GITHUB_EVENT_TYPE?: string;

	JWT_SECRET: string;
	ADMIN_USERNAME: string;
	ADMIN_GITHUB_LOGIN: string;
	ADMIN_PASSWORD_HASH: string;
	TURNSTILE_SECRET_KEY: string;
	GITHUB_OAUTH_CLIENT_ID: string;
	GITHUB_OAUTH_CLIENT_SECRET: string;
	GITHUB_OAUTH_REDIRECT_URI: string;

	AI_INTERNAL_API_KEY?: string;
	AI_PUBLIC_API_KEY?: string;
	PUBLIC_AI_RATE_LIMIT_PER_MINUTE?: string;
	PUBLIC_AI_DAILY_LIMIT_PER_IP?: string;
	MCP_BEARER_TOKEN?: string;
	MCP_RATE_LIMIT_PER_MINUTE?: string;
	MCP_AUTH_FAIL_LIMIT_PER_MINUTE?: string;
	MCP_AUTH_BLOCK_SECONDS?: string;
}

declare namespace Cloudflare {
	interface Env extends globalThis.Env {}
}

declare namespace App {
	interface Locals {
		cfContext: ExecutionContext;
	}
}
