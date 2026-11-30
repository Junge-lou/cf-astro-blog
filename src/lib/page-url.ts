/**
 * 预渲染页面的规范 URL。
 *
 * `build.format: "file"` 让预渲染输出变成 `<route>.html`，于是构建期的
 * `Astro.url` 也是 `/blog/x.html`。站点的规范 URL 不带 `.html`，
 * canonical、og:url、microformats 的 `u-url` 以及 Webmention 的 target
 * 都必须用它，否则会指向一个会被 307 重定向的地址。
 *
 * SSR 页面的 pathname 不含 `.html`，这个函数对它们是恒等变换。
 */
export function normalizePageUrl(href: string): string {
	const url = new URL(href);

	if (url.pathname.endsWith("/index.html")) {
		url.pathname = url.pathname.slice(0, -"index.html".length);
	} else if (url.pathname.endsWith(".html")) {
		url.pathname = url.pathname.slice(0, -".html".length);
	}

	return url.href;
}

/** 同上，但只返回路径（用于导航高亮等只关心 pathname 的场景）。 */
export function normalizePagePath(pathname: string): string {
	if (pathname.endsWith("/index.html")) {
		return pathname.slice(0, -"index.html".length) || "/";
	}

	if (pathname.endsWith(".html")) {
		return pathname.slice(0, -".html".length) || "/";
	}

	return pathname;
}
