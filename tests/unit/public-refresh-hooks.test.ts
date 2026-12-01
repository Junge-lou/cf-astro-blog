import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { triggerPublicRefreshHooks } from "../../src/admin/lib/public-refresh-hooks";

const originalFetch = globalThis.fetch;

function createEnv(overrides: Partial<Env> = {}): Env {
	return {
		DB: {} as D1Database,
		MEDIA_BUCKET: {} as R2Bucket,
		SESSION: {} as KVNamespace,
		ASSETS: {} as Fetcher,
		SITE_URL: "https://blog.example.com",
		TURNSTILE_SITE_KEY: "",
		JWT_SECRET: "jwt-secret",
		ADMIN_USERNAME: "",
		ADMIN_GITHUB_LOGIN: "",
		ADMIN_PASSWORD_HASH: "",
		TURNSTILE_SECRET_KEY: "",
		GITHUB_OAUTH_CLIENT_ID: "",
		GITHUB_OAUTH_CLIENT_SECRET: "",
		GITHUB_OAUTH_REDIRECT_URI: "",
		...overrides,
	};
}

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("公开刷新钩子", () => {
	test("未配置钩子地址时不发送请求", async () => {
		let called = false;
		globalThis.fetch = (async () => {
			called = true;
			return new Response("ok");
		}) as typeof fetch;

		const triggered = await triggerPublicRefreshHooks(createEnv(), {
			event: "post-created",
			postId: 1,
		});

		assert.equal(triggered, false);
		assert.equal(called, false);
	});

	test("Workers Builds Hook 发送公开刷新 payload 且不附加鉴权头", async () => {
		const calls: Array<{ input: string; init?: RequestInit }> = [];
		globalThis.fetch = (async (input, init) => {
			calls.push({ input: String(input), init });
			return new Response("accepted", { status: 202 });
		}) as typeof fetch;

		const triggered = await triggerPublicRefreshHooks(
			createEnv({
				WORKERS_BUILD_DEPLOY_HOOK_URL:
					"https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/hook",
			}),
			{
				event: "post-updated",
				postId: 2,
				postSlug: "hello-world",
				postStatus: "published",
			},
		);

		assert.equal(triggered, true);
		assert.equal(calls.length, 1);
		const requestInfo = calls[0];
		assert.ok(requestInfo);
		assert.equal(requestInfo.init?.method, "POST");
		assert.equal(new Headers(requestInfo.init?.headers).get("authorization"), null);

		const payload = JSON.parse(String(requestInfo.init?.body));
		assert.equal(payload.source, "admin-posts");
		assert.equal(payload.siteUrl, "https://blog.example.com");
		assert.equal(payload.event, "post-updated");
		assert.equal(payload.postId, 2);
		assert.equal(payload.postSlug, "hello-world");
		assert.ok(payload.triggeredAt);
	});

	test("Workers Builds 与 Webmention dispatch 并行触发", async () => {
		const calls: Array<{ input: string; init?: RequestInit }> = [];
		globalThis.fetch = (async (input, init) => {
			calls.push({ input: String(input), init });
			return new Response(JSON.stringify({ success: true }), { status: 202 });
		}) as typeof fetch;

		const triggered = await triggerPublicRefreshHooks(
			createEnv({
				WORKERS_BUILD_DEPLOY_HOOK_URL:
					"https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/hook",
				WEBMENTION_DISPATCH_URL: "https://api.github.com/repos/Junge-lou/cf-astro-blog/dispatches",
				WEBMENTION_DISPATCH_TOKEN: "ghp_test_token",
			}),
			{
				event: "post-updated",
				postSlug: "appearance-post",
			},
		);

		assert.equal(triggered, true);
		assert.equal(calls.length, 2);

		const buildCall = calls.find((call) => call.input.includes("/deploy_hooks/"));
		assert.ok(buildCall);
		assert.equal(new Headers(buildCall.init?.headers).get("authorization"), null);
		assert.equal(JSON.parse(String(buildCall.init?.body)).event, "post-updated");

		const webmentionCall = calls.find((call) => call.input.includes("api.github.com"));
		assert.ok(webmentionCall);
		assert.equal(
			new Headers(webmentionCall.init?.headers).get("authorization"),
			"Bearer ghp_test_token",
		);
		const webmentionPayload = JSON.parse(String(webmentionCall.init?.body));
		assert.equal(webmentionPayload.client_payload.event, "post-updated");
	});

	test("非文章内容只触发 Builds，不发送 Webmention", async () => {
		const calls: string[] = [];
		globalThis.fetch = (async (input) => {
			calls.push(String(input));
			return new Response("accepted", { status: 202 });
		}) as typeof fetch;

		const triggered = await triggerPublicRefreshHooks(
			createEnv({
				WORKERS_BUILD_DEPLOY_HOOK_URL:
					"https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/hook",
				WEBMENTION_DISPATCH_URL: "https://api.github.com/repos/Junge-lou/cf-astro-blog/dispatches",
				WEBMENTION_DISPATCH_TOKEN: "ghp_test_token",
			}),
			{
				event: "appearance-saved",
			},
		);

		assert.equal(triggered, true);
		assert.equal(calls.length, 1);
		assert.ok(calls[0]?.includes("/deploy_hooks/"));
	});

	test("旧 AUTO_DEPLOY Secret 名称仍可作为 Webmention 回退", async () => {
		const calls: Array<{ input: string; init?: RequestInit }> = [];
		globalThis.fetch = (async (input, init) => {
			calls.push({ input: String(input), init });
			return new Response(null, { status: 204 });
		}) as typeof fetch;

		const triggered = await triggerPublicRefreshHooks(
			createEnv({
				AUTO_DEPLOY_WEBHOOK_URL: "https://api.github.com/repos/Junge-lou/cf-astro-blog/dispatches",
				AUTO_DEPLOY_WEBHOOK_SECRET: "ghp_test_token",
				AUTO_DEPLOY_GITHUB_EVENT_TYPE: "rebuild-search-index",
			}),
			{
				event: "post-created",
				postId: 3,
				postSlug: "legacy-webmention",
			},
		);

		assert.equal(triggered, true);
		assert.equal(calls.length, 1);
		const body = JSON.parse(String(calls[0]?.init?.body));
		assert.equal(body.event_type, "rebuild-search-index");
		assert.equal(body.client_payload.event, "post-created");
	});
});
