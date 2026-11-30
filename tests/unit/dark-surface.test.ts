import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";

/**
 * 深色模式的阅读可读性契约
 * ─────────────────────────
 * 线上反馈是「透明背景 + 白字，完全看不清」。根因不在面板透明度，而在**背景图本身**：
 * 站点那张图 p50 ≈ 0.95（近乎纯白），深色主题的正文却是 #eef4ff（相对亮度 0.90）。
 * 73% 的背景不透明度下，白字压在白图上的实测对比度只有 1.2–1.5:1——面板的
 * 0.12（纯透明）到 0.45（磨砂）深色膜只是把白图压成浅灰，救不回来。
 *
 * 所以契约是：深色主题必须先把背景图压暗（brightness 乘在像素上，与用户设置的
 * 背景不透明度解耦），并按最坏情况兜住 AA：
 *   纯白背景图 × 不透明度 100% × 纯透明模式地板 → 白字仍 ≥ 4.5:1。
 * 浅色主题不动（压暗系数 1），因为深色文字压在同一张白图上是合格的。
 */

const GLOBAL_CSS = "src/styles/global.css";
const LOGIN_VIEW = "src/admin/views/login.ts";

/** 取出某个选择器的声明块；选择器按字面量处理（正则元字符会被转义）。 */
function declarations(css: string, selector: string): string {
	// 注释里可能出现花括号（例如 `img { max-width: 100% }`），必须先剥掉，否则会截断代码块
	const source = css.replace(/\/\*[\s\S]*?\*\//gu, "");
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
	const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, "u"));
	assert.ok(match, `找不到规则块：${selector}`);
	return match[1] as string;
}

function numericVar(block: string, token: string): number {
	const match = block.match(new RegExp(`${token}:\\s*([\\d.]+)`, "u"));
	assert.ok(match, `找不到变量：${token}`);
	return Number(match[1]);
}

function hexVar(block: string, token: string): [number, number, number] {
	const match = block.match(new RegExp(`${token}:\\s*#([0-9a-f]{6})`, "iu"));
	assert.ok(match, `找不到颜色：${token}`);
	const hex = match[1] as string;
	return [
		Number.parseInt(hex.slice(0, 2), 16),
		Number.parseInt(hex.slice(2, 4), 16),
		Number.parseInt(hex.slice(4, 6), 16),
	];
}

function rgbVar(block: string, token: string): [number, number, number] {
	const match = block.match(new RegExp(`${token}:\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)`, "u"));
	assert.ok(match, `找不到 RGB 三元组：${token}`);
	return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function channelLuminance(value: number): number {
	const s = value / 255;
	return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: readonly number[]): number {
	const [r, g, b] = rgb.map(channelLuminance) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function mix(fg: readonly number[], alpha: number, bg: readonly number[]): number[] {
	return fg.map((value, index) => alpha * value + (1 - alpha) * (bg[index] as number));
}

function contrastRatio(a: number, b: number): number {
	const [hi, lo] = a > b ? [a, b] : [b, a];
	return (hi + 0.05) / (lo + 0.05);
}

describe("深色模式：背景图必须压暗", () => {
	test("图片 filter 乘上 --bg-dark-brightness，且浅色主题保持原图", async () => {
		const css = await readFile(GLOBAL_CSS, "utf8");

		assert.match(
			declarations(css, ".site-background-image"),
			/brightness\(var\(--bg-dark-brightness/u,
			"背景图 filter 必须能按主题压暗，否则白图上的白字无法救",
		);
		assert.equal(numericVar(declarations(css, ":root"), "--bg-dark-brightness"), 1);
	});

	test("深色主题（含系统兜底）都压到 0.6 以下", async () => {
		const css = await readFile(GLOBAL_CSS, "utf8");
		const manual = numericVar(declarations(css, '[data-theme="dark"]'), "--bg-dark-brightness");
		const system = numericVar(
			declarations(css, ':root:not([data-theme="light"])'),
			"--bg-dark-brightness",
		);

		for (const value of [manual, system]) {
			assert.ok(value > 0, "压暗系数不能是 0（那会把背景图彻底删掉）");
			assert.ok(value <= 0.6, `压暗系数 ${value} 太大，白字仍会看不清`);
		}
	});

	test("纯白背景图 + 100% 不透明度下白字仍达 AA", async () => {
		const css = await readFile(GLOBAL_CSS, "utf8");
		const dark = declarations(css, '[data-theme="dark"]');
		const brightness = numericVar(dark, "--bg-dark-brightness");
		const pageBase = hexVar(dark, "--color-bg");
		const panel = rgbVar(dark, "--card-surface-rgb");
		const text = hexVar(dark, "--color-text");
		// 纯透明模式的地板（最薄的一层）
		const floor = numericVar(
			declarations(css, 'html[data-surface="clear"]'),
			"--surface-min-alpha",
		);

		const white = [255, 255, 255].map((value) => value * brightness);
		const overPage = mix(white, 1, pageBase);
		const backdrop = mix(panel, floor, overPage);
		const ratio = contrastRatio(relativeLuminance(text), relativeLuminance(backdrop));

		assert.ok(
			ratio >= 4.5,
			`最坏情况（纯白图 × brightness ${brightness} + 地板 ${floor}）对比度只有 ${ratio.toFixed(2)}:1`,
		);
	});

	test("纯透明模式下中间层文字也参与可读性（没有第三层级）", async () => {
		const css = await readFile(GLOBAL_CSS, "utf8");

		assert.match(
			declarations(css, 'html[data-surface="clear"]'),
			/--color-text-muted:\s*var\(--color-text-secondary\)/u,
			"日期/标签这些 muted 文字压在图上也必须过 AA，纯透明模式下不允许再留第三层级",
		);
	});

	test("登录页复用同一套压暗（它自带一份背景样式）", async () => {
		const source = await readFile(LOGIN_VIEW, "utf8");

		assert.match(source, /brightness\(var\(--bg-dark-brightness/u);
		assert.match(source, /--bg-dark-brightness:\s*0?\.\d+/u);
	});
});
