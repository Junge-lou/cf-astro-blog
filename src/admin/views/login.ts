import { getDb } from "@/lib/db";
import { escapeAttribute, escapeHtml } from "@/lib/security";
import { buildBackgroundImageUrl, getSiteAppearance } from "@/lib/site-appearance";

interface LoginPageOptions {
	error?: string;
	oauthEnabled?: boolean;
	passwordEnabled?: boolean;
	csrfToken?: string;
	backgroundImageUrl?: string | null;
	backgroundOpacity?: number;
	backgroundBlur?: number;
	backgroundScale?: number;
	backgroundPositionX?: number;
	backgroundPositionY?: number;
}

function clampBackgroundValue(
	value: number | undefined,
	min: number,
	max: number,
	fallback: number,
): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return fallback;
	}

	return Math.min(max, Math.max(min, Math.round(value)));
}

export function loginPage(options: LoginPageOptions = {}): string {
	const {
		error,
		oauthEnabled = false,
		passwordEnabled = false,
		csrfToken,
		backgroundImageUrl,
		backgroundOpacity,
		backgroundBlur,
		backgroundScale,
		backgroundPositionX,
		backgroundPositionY,
	} = options;
	const hasBackgroundImage = Boolean(backgroundImageUrl);
	const escapedBackgroundImageUrl = backgroundImageUrl ? escapeAttribute(backgroundImageUrl) : "";
	const escapedCsrfToken = csrfToken ? escapeAttribute(csrfToken) : "";
	// 与 Base.astro 输出同一组变量：0–100 的焦点值是**无单位数字**，
	// 供 CSS 里的 calc((50 - var(--bg-focus-x)) × …) 直接参与运算。
	const backgroundVariables = hasBackgroundImage
		? [
				`--bg-focus-x: ${clampBackgroundValue(backgroundPositionX, 0, 100, 50)}`,
				`--bg-focus-y: ${clampBackgroundValue(backgroundPositionY, 0, 100, 50)}`,
				`--bg-blur: ${clampBackgroundValue(backgroundBlur, 0, 60, 0)}px`,
				`--bg-scale: ${clampBackgroundValue(backgroundScale, 100, 180, 112) / 100}`,
				`--bg-opacity: ${clampBackgroundValue(backgroundOpacity, 0, 100, 50) / 100}`,
			].join("; ")
		: "";
	const escapedBackgroundVariables = escapeAttribute(backgroundVariables);

	// Build the login description text
	const loginHint = (() => {
		if (passwordEnabled && oauthEnabled) {
			return "请使用账号密码或 GitHub 验证身份以继续访问后台。";
		}
		if (passwordEnabled) {
			return "请输入管理员账号密码以继续访问后台。";
		}
		return "请通过 GitHub 验证身份以继续访问后台。";
	})();

	return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
	<meta charset="UTF-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1.0" />
	<title>登录 · Junge-lou's Blog</title>
	<meta name="robots" content="noindex, nofollow" />
	<script src="/theme.js"></script>
	<style>
		:root {
			--color-bg: #dbe6f7;
			--color-text: #101828;
			--color-text-secondary: #3a4357;
			--color-text-muted: #4b5563;
			--color-border: rgb(0 71 171 / 0.14);
			--color-accent: #0047ab;
			--color-accent-hover: #003a8c;
			--color-accent-rgb: 0 71 171;
			--card-surface-rgb: 255, 255, 255;
			--card-sheen-rgb: 245, 250, 255;
			--glass-surface-rgb: 255, 255, 255;
			--glass-tint-rgb: 0 71 171;
			--glass-edge: rgb(var(--color-accent-rgb) / 0.18);
			--shadow-card:
				0 18px 40px -30px rgb(0 31 82 / 0.2),
				0 6px 18px -12px rgb(0 31 82 / 0.12);
			--radius-panel: 24px;
			--radius-pill: 999px;
			--font-sans:
				"SF Pro Display", "SF Pro Text", "PingFang SC", "Hiragino Sans GB",
				"Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
			--glow-a: rgb(0 86 179 / 0.34);
			--glow-b: rgb(0 71 171 / 0.24);
			--glass-opacity: 0.13;
			/* 与 global.css 同名的背景图压暗系数：登录页自带一份背景样式，必须同步 */
			--bg-dark-brightness: 1;
		}

		/* JS 设置 data-theme 的精确覆盖 */
		[data-theme="dark"] {
			--color-bg: #061424;
			--color-text: #eef4ff;
			--color-text-secondary: #cad4e6;
			--color-text-muted: #93a1bc;
			--color-border: rgb(107 155 255 / 0.2);
			--color-accent: #6b9bff;
			--color-accent-hover: #9dbdff;
			--color-accent-rgb: 107 155 255;
			--card-surface-rgb: 20, 34, 60;
			--card-sheen-rgb: 126, 170, 255;
			--glass-surface-rgb: 20, 34, 60;
			--glass-tint-rgb: 107 155 255;
			--glass-edge: rgb(var(--color-accent-rgb) / 0.22);
			--glow-a: rgb(107 155 255 / 0.34);
			--glow-b: rgb(60 105 205 / 0.38);
			--glass-opacity: 0.16;
			--bg-dark-brightness: 0.45;
		}

		/* 系统深色模式兜底（未访问博客/无 localStorage 时）*/
		@media (prefers-color-scheme: dark) {
			:root:not([data-theme="light"]) {
				--color-bg: #061424;
				--color-text: #eef4ff;
				--color-text-secondary: #cad4e6;
				--color-text-muted: #93a1bc;
				--color-border: rgb(107 155 255 / 0.2);
				--color-accent: #6b9bff;
				--color-accent-hover: #9dbdff;
				--color-accent-rgb: 107 155 255;
				--card-surface-rgb: 20, 34, 60;
				--card-sheen-rgb: 126, 170, 255;
				--glass-surface-rgb: 20, 34, 60;
				--glass-tint-rgb: 107 155 255;
				--glass-edge: rgb(var(--color-accent-rgb) / 0.22);
				--glow-a: rgb(107 155 255 / 0.34);
				--glow-b: rgb(60 105 205 / 0.38);
				--glass-opacity: 0.16;
			}
		}

		*,
		*::before,
		*::after {
			box-sizing: border-box;
		}

		html,
		body {
			margin: 0;
			min-height: 100vh;
		}

		@keyframes float-glow {
			0%, 100% { transform: translateY(0) scale(1); }
			33% { transform: translateY(-2rem) scale(1.05); }
			66% { transform: translateY(1.2rem) scale(0.96); }
		}

		body {
			display: grid;
			place-items: center;
			padding: 1.5rem 1rem;
			font-family: var(--font-sans);
			color: var(--color-text);
			background:
				radial-gradient(circle at 14% 10%, rgb(0 71 171 / 0.14), transparent 24%),
				radial-gradient(circle at 84% 12%, rgba(var(--card-sheen-rgb), 0.28), transparent 20%),
				radial-gradient(circle at 48% 100%, rgb(0 71 171 / 0.08), transparent 26%),
				linear-gradient(180deg, rgba(var(--card-sheen-rgb), 0.32), transparent 30%),
				var(--color-bg);
			position: relative;
			min-height: 100dvh;
			overflow: hidden;
		}

		/* 有背景图时 body 背景透明，让背景图层显示 */
		body.has-bg-image {
			background: transparent;
		}

		/* 深色背景渐变（JS 设置 data-theme 时生效）*/
		[data-theme="dark"] body {
			background:
				radial-gradient(circle at 14% 10%, rgb(107 155 255 / 0.16), transparent 28%),
				radial-gradient(circle at 84% 12%, rgba(var(--card-sheen-rgb), 0.16), transparent 24%),
				radial-gradient(circle at 48% 100%, rgb(107 155 255 / 0.1), transparent 30%),
				var(--color-bg);
		}

		/* 系统深色模式兜底（未访问博客 / 无 localStorage 时）*/
		@media (prefers-color-scheme: dark) {
			:root:not([data-theme="light"]) body {
				background:
					radial-gradient(circle at 14% 10%, rgb(107 155 255 / 0.16), transparent 28%),
					radial-gradient(circle at 84% 12%, rgba(10, 40, 100, 0.18), transparent 24%),
					radial-gradient(circle at 48% 100%, rgba(20, 60, 160, 0.16), transparent 30%),
					var(--color-bg);
			}
		}

		body::before,
		body::after {
			content: "";
			position: fixed;
			inset: auto;
			width: 24rem;
			height: 24rem;
			border-radius: 50%;
			filter: blur(70px);
			opacity: 0.24;
			pointer-events: none;
			z-index: -1;
			animation: float-glow 16s ease-in-out infinite;
		}

		body::before {
			top: -6rem;
			left: -6rem;
			background: var(--glow-a);
		}

		body::after {
			right: -8rem;
			bottom: 8rem;
			background: var(--glow-b);
			animation-delay: -6s;
		}

		.entry-shell {
			width: min(520px, calc(100vw - 1rem));
			display: grid;
			gap: 1.5rem;
		}

		/* ---- 背景图层 ----
		   与首页 .site-background-image 完全同一套几何：116% 出血 + scale + 焦点位移。
		   变量由 loginPage() 按站点外观输出（无单位 0–100），不要再改回
		   object-position——它需要「长度/百分比」，拿到无单位数字会让整条声明失效。 */
		.bg-image-layer {
			position: fixed;
			inset: 0;
			z-index: -2;
			overflow: hidden;
			background-color: var(--color-bg);
		}

		.bg-image-layer img {
			--bg-focus-x: 50;
			--bg-focus-y: 50;
			--bg-blur: 0px;
			--bg-scale: 1.12;
			--bg-focus-travel: max(
				0%,
				calc((var(--bg-scale) * 50% - 43.1%) * 0.94 - var(--bg-blur) * 1.5)
			);
			position: absolute;
			inset: -8%;
			width: 116%;
			height: 116%;
			max-width: none;
			object-fit: cover;
			object-position: center center;
			opacity: var(--bg-opacity, 0.5);
			filter: blur(var(--bg-blur)) saturate(1.2) brightness(var(--bg-dark-brightness, 1));
			transform-origin: center center;
			transform: translate3d(
					calc((50 - var(--bg-focus-x)) * 0.02 * var(--bg-focus-travel)),
					calc((50 - var(--bg-focus-y)) * 0.02 * var(--bg-focus-travel)),
					0
				)
				scale(var(--bg-scale));
		}

		/* ---- 顶部品牌栏 ---- */
		.entry-header {
			display: flex;
			align-items: center;
			justify-content: space-between;
		}

		.entry-brand {
			display: inline-flex;
			align-items: center;
			gap: 0.62rem;
			color: inherit;
			text-decoration: none;
			font-weight: 700;
			font-size: 0.95rem;
			letter-spacing: 0.01em;
			opacity: 0.9;
			transition: opacity 200ms ease;
		}

		.entry-brand:hover {
			opacity: 1;
		}

		.entry-brand-logo {
			width: 2rem;
			height: 2rem;
			border-radius: 0.48rem;
			object-fit: contain;
			flex-shrink: 0;
		}

		/* ---- 主卡片 ---- */
		.entry-panel {
			position: relative;
			overflow: hidden;
			background: transparent;
			border: 1px solid rgba(255, 255, 255, 0.2);
			border-radius: var(--radius-panel);
			box-shadow: var(--shadow-card);
		}

		[data-theme="dark"] .entry-panel {
			border-color: rgb(107 155 255 / 0.2);
		}

		/*
		 * 玻璃主卡片：与前台 .glass-panel 用同一套钴蓝染色变量与铺法。
		 * 渐变必须定义在 ::after 自身——var() 在定义它的元素上就完成替换，
		 * 写在 :root 会读不到这里的 --glass-opacity。
		 */
		.entry-panel::after {
			content: "";
			position: absolute;
			inset: 0;
			border-radius: inherit;
			--glass-tint-strong: linear-gradient(
				150deg,
				rgb(var(--glass-tint-rgb) / clamp(0.14, calc(var(--glass-opacity, 0.13) * 0.55), 0.3)),
				rgb(var(--glass-tint-rgb) / clamp(0.04, calc(var(--glass-opacity, 0.13) * 0.15), 0.12)) 58%,
				transparent
			);
			background:
				var(--glass-tint-strong),
				rgba(var(--card-surface-rgb), var(--glass-opacity, 0.13));
			backdrop-filter: blur(22px) saturate(148%);
			-webkit-backdrop-filter: blur(22px) saturate(148%);
			box-shadow:
				inset 0 0 0 1px var(--glass-edge),
				inset 0 1px 0 rgba(255, 255, 255, 0.16);
			pointer-events: none;
			z-index: 0;
		}

		.entry-panel::before {
			content: "";
			position: absolute;
			inset: 0;
			border-radius: inherit;
			background: linear-gradient(
				160deg,
				rgba(var(--card-sheen-rgb), 0.1) 0%,
				rgba(var(--card-sheen-rgb), 0.04) 36%,
				transparent 100%
			);
			box-shadow: inset 0 1px 0 rgb(var(--glass-tint-rgb) / 0.22);
			pointer-events: none;
			z-index: 1;
		}

		.entry-content {
			position: relative;
			z-index: 2;
			display: grid;
			gap: 1.1rem;
			padding: clamp(1.5rem, 1.2rem + 1.4vw, 2.1rem);
		}

		/* ---- 标题区 ---- */
		.entry-eyebrow {
			display: flex;
			align-items: center;
			gap: 0.45rem;
			font-size: 0.8rem;
			font-weight: 600;
			letter-spacing: 0.06em;
			text-transform: uppercase;
			color: var(--color-accent);
			opacity: 0.85;
		}

		.entry-eyebrow-dot {
			width: 0.36rem;
			height: 0.36rem;
			border-radius: 50%;
			background: currentColor;
		}

		.entry-title {
			margin: 0;
			font-size: clamp(1.55rem, 1.2rem + 1vw, 2rem);
			font-weight: 700;
			line-height: 1.22;
			letter-spacing: -0.02em;
		}

		.entry-subtitle {
			margin: 0;
			color: var(--color-text-secondary);
			font-size: 0.96rem;
			line-height: 1.7;
		}

		/* ---- 专属提示 ---- */
		.entry-notice {
			display: flex;
			align-items: flex-start;
			gap: 0.6rem;
			padding: 0.78rem 0.92rem;
			border-radius: 16px;
			border: 1px solid var(--color-border);
			background: rgba(var(--card-surface-rgb), 0.36);
			font-size: 0.875rem;
			line-height: 1.65;
			color: var(--color-text-muted);
		}

		.entry-notice-icon {
			flex-shrink: 0;
			width: 1rem;
			margin-top: 0.14rem;
			color: var(--color-accent);
			opacity: 0.7;
		}

		.entry-notice strong {
			color: var(--color-text-secondary);
			font-weight: 600;
		}

		/* ---- 错误提示 ---- */
		.entry-error {
			margin: 0;
			padding: 0.72rem 0.88rem;
			border-radius: 14px;
			border: 1px solid rgba(220, 38, 38, 0.25);
			background: rgba(220, 38, 38, 0.08);
			color: #dc2626;
			font-size: 0.9rem;
			line-height: 1.7;
		}

		[data-theme="dark"] .entry-error {
			color: #f87171;
		}

		/* ---- 登录表单 ---- */
		.entry-form {
			display: grid;
			gap: 0.8rem;
		}

		.entry-field {
			display: grid;
			gap: 0.32rem;
		}

		.entry-field-label {
			font-size: 0.82rem;
			font-weight: 600;
			color: var(--color-text-secondary);
			letter-spacing: 0.01em;
		}

		.entry-field-input {
			width: 100%;
			padding: 0.72rem 0.92rem;
			border: 1px solid var(--color-border);
			border-radius: 14px;
			background: rgba(var(--card-surface-rgb), 0.6);
			color: var(--color-text);
			font-size: 0.94rem;
			font-family: var(--font-sans);
			outline: none;
			transition: border-color 200ms ease, box-shadow 200ms ease;
		}

		.entry-field-input:focus {
			border-color: var(--color-accent);
			box-shadow: 0 0 0 3px rgb(var(--color-accent-rgb) / 0.12);
		}

		.entry-field-input::placeholder {
			color: var(--color-text-muted);
			opacity: 0.6;
		}

		/* ---- 分隔线 ---- */
		.entry-divider {
			display: flex;
			align-items: center;
			gap: 0.8rem;
			color: var(--color-text-muted);
			font-size: 0.78rem;
			font-weight: 500;
			opacity: 0.7;
		}

		.entry-divider::before,
		.entry-divider::after {
			content: "";
			flex: 1;
			height: 1px;
			background: var(--color-border);
		}
		.entry-actions {
			display: flex;
			flex-wrap: wrap;
			gap: 0.65rem;
			padding-top: 0.15rem;
		}

		.entry-btn {
			display: inline-flex;
			align-items: center;
			justify-content: center;
			gap: 0.45rem;
			padding: 0.85rem 1.25rem;
			border-radius: var(--radius-pill);
			text-decoration: none;
			font-size: 0.925rem;
			font-weight: 600;
			transition:
				transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1),
				box-shadow 220ms cubic-bezier(0.2, 0.8, 0.2, 1),
				opacity 220ms cubic-bezier(0.2, 0.8, 0.2, 1),
				background 220ms ease;
			cursor: pointer;
			border: none;
			white-space: nowrap;
		}

		.entry-btn:hover {
			transform: translateY(-1.5px);
		}

		.entry-btn-primary {
			border: 1px solid rgb(var(--color-accent-rgb) / 0.15);
			background: var(--color-accent);
			color: #f0f7ff;
			box-shadow: 0 12px 28px -20px rgb(var(--color-accent-rgb) / 0.5);
			flex: 1;
		}

		.entry-btn-primary:hover {
			color: #ffffff;
			background: var(--color-accent-hover);
			box-shadow: 0 16px 32px -20px rgb(var(--color-accent-rgb) / 0.45);
		}

		.entry-btn-primary[aria-disabled="true"] {
			opacity: 0.42;
			pointer-events: none;
			box-shadow: none;
		}

		.entry-btn-ghost {
			border: 1px solid var(--color-border);
			background: rgba(var(--card-surface-rgb), 0.55);
			color: var(--color-text-secondary);
		}

		.entry-btn-ghost:hover {
			background: rgba(var(--card-surface-rgb), 0.75);
		}

		.entry-btn svg {
			width: 1.05rem;
			height: 1.05rem;
			flex-shrink: 0;
		}

		/* ---- 底部分隔 ---- */
		.entry-footer {
			font-size: 0.8rem;
			color: var(--color-text-muted);
			text-align: center;
			opacity: 0.7;
		}

		@media (max-width: 480px) {
			.entry-actions {
				flex-direction: column;
			}

			.entry-btn {
				width: 100%;
			}
		}
</style>
</head>
<body${hasBackgroundImage ? ' class="has-bg-image"' : ""}>
	${hasBackgroundImage ? `<div class="bg-image-layer" aria-hidden="true"><img src="${escapedBackgroundImageUrl}" alt="" loading="eager" decoding="async" style="${escapedBackgroundVariables}" /></div>` : ""}
	<main class="entry-shell">
		<header class="entry-header">
			<a href="/" class="entry-brand" aria-label="返回 Junge-lou's Blog 首页">
				<img
					src="https://ffaff-1387930382.cos.ap-guangzhou.myqcloud.com/piclist/9d8d2ef898734ec740c6b5b379494beb.gif"
					alt=""
					class="entry-brand-logo"
				/>
				<span>Junge-lou's Blog</span>
			</a>
		</header>

		<section class="entry-panel">
			<div class="entry-content">
				<div class="entry-eyebrow">
					<span class="entry-eyebrow-dot" aria-hidden="true"></span>
					<span>站点管理</span>
				</div>
				<h1 class="entry-title">欢迎回来</h1>
				<p class="entry-subtitle">${escapeHtml(loginHint)}</p>

				<div class="entry-notice" role="note">
					<svg class="entry-notice-icon" viewBox="0 0 20 20" fill="none" aria-hidden="true">
						<path d="M10 2a8 8 0 100 16A8 8 0 0010 2zm0 4a1 1 0 011 1v4a1 1 0 11-2 0V7a1 1 0 011-1zm0 8a1.25 1.25 0 110-2.5A1.25 1.25 0 0110 14z" fill="currentColor"/>
					</svg>
					<span>此后台仅供 <strong>@Junge-lou</strong> 登录使用，暂不对外开放。</span>
				</div>

				${error ? `<p class="entry-error" role="alert">${escapeHtml(error)}</p>` : ""}

				${
					passwordEnabled
						? `
				<form method="post" action="/api/auth/login" class="entry-form">
					<input type="hidden" name="_csrf" value="${escapedCsrfToken}" />
					<div class="entry-field">
						<label class="entry-field-label" for="login-username">用户名</label>
						<input
							id="login-username"
							name="username"
							type="text"
							class="entry-field-input"
							placeholder="请输入管理员用户名"
							autocomplete="username"
							required
						/>
					</div>
					<div class="entry-field">
						<label class="entry-field-label" for="login-password">密码</label>
						<input
							id="login-password"
							name="password"
							type="password"
							class="entry-field-input"
							placeholder="请输入密码"
							autocomplete="current-password"
							required
						/>
					</div>
					<div class="entry-actions">
						<button type="submit" class="entry-btn entry-btn-primary">
							登入后台
						</button>
						<a href="/" class="entry-btn entry-btn-ghost">返回首页</a>
					</div>
				</form>
				`
						: ""
				}

				${
					passwordEnabled && oauthEnabled
						? `
				<div class="entry-divider">或</div>
				`
						: ""
				}

				${
					oauthEnabled
						? `
				<div class="entry-actions">
					<a
						href="/api/auth/github"
						class="entry-btn entry-btn-primary"
						${!passwordEnabled ? "" : 'style="background:transparent;color:var(--color-text);border:1px solid var(--color-border);"'}>
						<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
							<path d="M12 2C6.477 2 2 6.477 2 12c0 4.42 2.865 8.17 6.839 9.49.5.092.682-.217.682-.482 0-.237-.008-.866-.013-1.7-2.782.603-3.369-1.342-3.369-1.342-.454-1.155-1.11-1.462-1.11-1.462-.908-.62.069-.608.069-.608 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.087 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.11-4.555-4.943 0-1.091.39-1.984 1.029-2.683-.103-.253-.446-1.27.098-2.647 0 0 .84-.269 2.75 1.025A9.578 9.578 0 0112 6.836c.85.004 1.705.114 2.504.336 1.909-1.294 2.747-1.025 2.747-1.025.546 1.377.202 2.394.1 2.647.64.699 1.028 1.592 1.028 2.683 0 3.842-2.339 4.687-4.566 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.578.688.48C19.138 20.167 22 16.418 22 12c0-5.523-4.477-10-10-10z"/>
						</svg>
						使用 GitHub 继续
					</a>
					${!passwordEnabled ? '<a href="/" class="entry-btn entry-btn-ghost">返回首页</a>' : ""}
				</div>
				`
						: ""
				}

				${
					!passwordEnabled && !oauthEnabled
						? `
				<div class="entry-actions">
					<a href="/" class="entry-btn entry-btn-ghost">返回首页</a>
				</div>
				`
						: ""
				}
			</div>
		</section>

		<p class="entry-footer">Junge-lou's Blog &mdash; 后台入口</p>
	</main>
</body>
</html>`;
}
/**
 * 渲染带站点背景参数的登录页。
 * 登录页和前台共用一份「背景图 + 透明度 / 模糊 / 缩放 / 焦点」，
 * 所以这里直接从站点外观读；D1 不可用时退回默认参数（不影响登录）。
 */
export async function renderLoginPage(env: Env, options: LoginPageOptions = {}): Promise<string> {
	if (options.backgroundImageUrl !== undefined) {
		return loginPage(options);
	}

	try {
		const appearance = await getSiteAppearance(getDb(env.DB));
		return loginPage({
			...options,
			backgroundImageUrl: buildBackgroundImageUrl(appearance.backgroundImageKey),
			backgroundOpacity: appearance.backgroundOpacity,
			backgroundBlur: appearance.backgroundBlur,
			backgroundScale: appearance.backgroundScale,
			backgroundPositionX: appearance.backgroundPositionX,
			backgroundPositionY: appearance.backgroundPositionY,
		});
	} catch {
		// 后端未绑定 D1 或查询失败时退化为纯色兜底
		return loginPage({ ...options, backgroundImageUrl: null });
	}
}
