import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";

/**
 * 纯透明模式的可读性契约。
 *
 * 背景：这个模式最初把面板底色的 alpha 放开到 0，可读性全交给
 * `text-shadow: 0 0 0.5em` 的「文字光晕」。实际效果是正文每个像素都直接压在
 * 背景图上（移动端连 backdrop-filter 都关了），而 8px 半径的光晕会把中文衬线的
 * 字腔糊成灰雾——长段落整片发虚，比「淡淡的磨砂」难受得多。
 *
 * 现在的契约是两条：
 *   1. 底色保留一条 0.12 的地板（面板与卡片都要有），光晕只做补充；
 *   2. 光晕是多层紧阴影，单层半径不许超过 0.35em。
 * 下面这些断言就是防止它被改回「归零 + 大模糊」的闸门。
 */

const GLOBAL_CSS = "src/styles/global.css";
const POST_CARD_CSS = "src/styles/post-card.css";

/** 取出某个选择器的声明块内容；选择器按字面量处理（正则元字符会被转义）。 */
function declarations(css: string, selector: string): string {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
	const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "u"));
	assert.ok(match, `找不到规则块：${selector}`);
	return match[1] as string;
}

function alphaOf(declaration: string, token: string): number {
	const match = declaration.match(new RegExp(`${token}:\\s*([\\d.]+)`, "u"));
	assert.ok(match, `${token} 缺失`);
	return Number(match[1]);
}

describe("纯透明模式：正文可读性", () => {
	test("面板底色不归零，保留读纸地板", async () => {
		const css = await readFile(GLOBAL_CSS, "utf8");
		const alpha = alphaOf(declarations(css, 'html[data-surface="clear"]'), "--surface-min-alpha");

		assert.ok(alpha > 0, "填充归零会让正文直接压在背景图上，必须保留一层地板");
		assert.ok(alpha <= 0.2, `地板 ${alpha} 太厚，纯透明模式会退化成磨砂`);
	});

	test("卡片走同一条地板（标题没有光晕可依赖）", async () => {
		const css = await readFile(POST_CARD_CSS, "utf8");
		const card = declarations(css, ".post-card.glass-panel");

		assert.match(
			card,
			/--surface-floor-alpha/u,
			"卡片填充必须参与地板，否则纯透明模式下卡片标题/摘要无处可依",
		);
	});

	test("光晕是多层紧阴影，不是单层大模糊", async () => {
		const css = await readFile(GLOBAL_CSS, "utf8");
		const halo = declarations(
			css,
			'html[data-surface="clear"] :is(.prose, .article-hero, .momo-comment-root)',
		);

		assert.match(halo, /text-shadow:/u, "正文光晕应当用 text-shadow 实现");

		const radii = [...halo.matchAll(/([\d.]+)em/gu)].map((match) => Number(match[1]));
		assert.ok(radii.length >= 2, "光晕至少两层：实心内核 + 外沿，单层会形成雾");
		assert.ok(
			Math.max(...radii) <= 0.35,
			`最大模糊半径 ${Math.max(...radii)}em 会让中文衬线字腔糊成灰雾`,
		);
	});

	test("正文在纯透明模式下用主文本色（次要灰色压不住照片）", async () => {
		const css = await readFile(GLOBAL_CSS, "utf8");
		const prose = declarations(css, 'html[data-surface="clear"] :is(.prose, .prose blockquote)');

		// 多端实测：secondary 在照片上只有 45% 像素达 AA，主文本色能到 96%+
		assert.match(prose, /color:\s*var\(--color-text\)/u, "正文必须换成 --color-text");
	});

	test("移动端仍然关掉面板模糊（GPU 代价由地板兜底）", async () => {
		const css = await readFile(GLOBAL_CSS, "utf8");
		const media = css.indexOf("@media (max-width: 720px)");
		assert.ok(media >= 0, "移动端媒体查询丢失");

		const panel = css.indexOf(".glass-panel::after", media);
		const disabled = css.indexOf("backdrop-filter: none", panel);
		assert.ok(
			panel > media && disabled > panel,
			"移动端不应重新启用 glass-panel 的 backdrop-filter",
		);
	});
});
