#!/usr/bin/env python3
"""多端可读性实测：手机 / 平板 / 桌面 × 浅色 / 深色 × 磨砂 / 纯透明。

为什么需要它
------------
面板透明度、文字光晕这些参数，光看截图判断不了「读起来累不累」。
真正可以量的是：文字最终渲染出的颜色，与它脚下那个像素之间的 WCAG 对比度。

做法
----
1. 起一个 vite dev server，用**真实的** src/styles/global.css 渲染
   tests/visual/readability-harness.html（只复刻与阅读有关的 DOM 层级）；
2. 每个配置截两张图：文字帧 + 同一布局但文字全透明的背景帧；
3. 逐像素对比，只统计「核心笔画像素」（覆盖率 ≥ 0.55 × p99），
   避免抗锯齿边缘把 p5 拉到没有意义的低值。

用法
----
    py scripts/readability-measure.py                      # 合成 fixture + 50% 背景
    py scripts/readability-measure.py --keep-shots
    py scripts/readability-measure.py --background <线上背景图> --opacity 0.73

`--background` 用来复现线上真实配置：内置 fixture 是**深色**压力图（考浅色主题），
而站点换成一张近乎纯白的背景图后，深色主题才是出问题的那一侧，
用 fixture 根本量不出来（白字压白图，对比度 1.2:1）。

依赖：pillow、numpy、本机 Edge（无头截图）。
注意 `.venv` 里没有装 numpy，实测请直接用系统 Python（`py`）。
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "tests" / "visual" / ".cache"
FIXTURE = ROOT / "tests" / "visual" / "fixtures" / "background.png"
HARNESS_URL = "http://127.0.0.1:4399/tests/visual/readability-harness.html"
PORT = 4399

EDGE_CANDIDATES = [
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
]

# 三档设备。宽度决定字号刻度与内边距，高度只影响能截到多少行。
VIEWPORTS = [
    ("手机", 390, 844),
    ("平板", 768, 1024),
    ("桌面", 1280, 900),
]
THEMES = ["light", "dark"]
# frost = 默认磨砂（面板 opacity 14）；clear = 纯透明模式（opacity 0 + data-surface="clear"）
MODES = ["frost", "clear"]


# ── 底图 ────────────────────────────────────────────────────────────────


def value_noise(height: int, width: int, cell: int, rng: np.random.Generator) -> np.ndarray:
    """低频到高频的平滑噪声，用来模拟照片里的明暗与纹理。"""
    small = rng.random((max(2, height // cell), max(2, width // cell)))
    img = Image.fromarray((small * 255).astype(np.uint8), "L").resize((width, height), Image.BICUBIC)
    return np.asarray(img, dtype=np.float32) / 255.0


def build_fixture(path: Path) -> None:
    """合成一张「照片感」的背景图。

    亮度分布对齐迁移 0028 里记录的线上背景图（800×1066，中位 79、p5 9.3）：
    整体偏暗、局部极暗。这是最不利于透明面板的情况，用来做压力测试。
    """
    if path.exists():
        return

    rng = np.random.default_rng(20261130)
    height, width = 1800, 1400

    low = value_noise(height, width, 90, rng)
    mid = value_noise(height, width, 18, rng)
    high = value_noise(height, width, 2, rng)

    yy, xx = np.mgrid[0:height, 0:width]
    # 右上角一块亮窗（照片里常见的高光区）
    glow = np.exp(
        -(((xx - width * 0.78) / (width * 0.30)) ** 2 + ((yy - height * 0.12) / (height * 0.22)) ** 2)
    )
    # 暗角
    vignette = 1.0 - 0.55 * (((xx - width / 2) / (width * 0.75)) ** 2 + ((yy - height / 2) / (height * 0.85)) ** 2)

    lum = 0.55 * low + 0.30 * mid + 0.10 * high + 0.50 * glow
    lum = lum * np.clip(vignette, 0.25, 1.0)

    # 按秩映射到目标亮度分布：中位 79/255、p5 9.3/255（与迁移 0028 记录的线上图一致），
    # 而不是把生成的图硬拉伸——幂次变换压不住暗部尾巴，p5 会差出一倍。
    ranks = (np.argsort(np.argsort(lum, axis=None), axis=None).reshape(lum.shape) + 0.5) / lum.size
    target_rank = [0.0, 0.05, 0.25, 0.5, 0.75, 0.95, 1.0]
    target_value = [0.0, 9.3 / 255, 0.18, 79 / 255, 0.45, 0.80, 1.0]
    lum = np.interp(ranks, target_rank, target_value)

    rgb = (lum * 255).astype(np.uint8)
    image = Image.fromarray(np.dstack([rgb, rgb, np.clip(rgb * 1.02, 0, 255).astype(np.uint8)]), "RGB")

    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path)

    p5, med, p95 = (np.percentile(lum, q) * 255 for q in (5, 50, 95))
    print(f"底图已生成：{path.relative_to(ROOT)}  中位 {med:.0f}/255  p5 {p5:.1f}  p95 {p95:.0f}")


# ── 截图 ────────────────────────────────────────────────────────────────


def find_browser() -> Path:
    for candidate in EDGE_CANDIDATES:
        if candidate.exists():
            return candidate
    raise SystemExit("找不到 Edge / Chrome，无法无头截图")


def shot(browser: Path, url: str, size: tuple[int, int], out: Path, profile: Path) -> None:
    """无头截图。

    注意：Edge 的启动器会先退出、截图随后才异步落盘（实测约 5 秒），
    所以这里不能看退出码就判定成败，必须轮询文件。
    """
    width, height = size
    args = [
        str(browser),
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        f"--user-data-dir={profile}",
        f"--window-size={width},{height}",
        "--force-device-scale-factor=1",
        "--force-color-profile=srgb",
        # 关掉次像素抗锯齿：手机与桌面的抗锯齿模型不同，逐像素比较需要一致的灰度 AA
        "--disable-lcd-text",
        "--hide-scrollbars",
        "--virtual-time-budget=4000",
        f"--screenshot={out}",
        url,
    ]
    if out.exists():
        out.unlink()

    result = subprocess.run(args, capture_output=True, text=True, timeout=120)

    deadline = time.time() + 90
    while time.time() < deadline:
        if out.exists() and out.stat().st_size > 0:
            time.sleep(0.2)  # 让写盘结束，避免读到半个文件
            shutil.rmtree(profile, ignore_errors=True)  # 单次 profile 几十 MB，用完即删
            return
        time.sleep(0.2)

    raise RuntimeError(f"截图超时 {url}（退出码 {result.returncode}）\n{result.stderr[-500:]}")


# ── 像素分析 ────────────────────────────────────────────────────────────


def relative_luminance(rgb: np.ndarray) -> np.ndarray:
    channel = rgb / 255.0
    channel = np.where(channel <= 0.03928, channel / 12.92, ((channel + 0.055) / 1.055) ** 2.4)
    return 0.2126 * channel[..., 0] + 0.7152 * channel[..., 1] + 0.0722 * channel[..., 2]


def dilate(layer: np.ndarray, iterations: int = 4) -> np.ndarray:
    """四邻域最大值滤波近似（4 次 ≈ 9×9 菱形窗口）。用于找局部最强墨迹。"""
    for _ in range(iterations):
        grown = layer.copy()
        grown[1:, :] = np.maximum(grown[1:, :], layer[:-1, :])
        grown[:-1, :] = np.maximum(grown[:-1, :], layer[1:, :])
        grown[:, 1:] = np.maximum(grown[:, 1:], layer[:, :-1])
        grown[:, :-1] = np.maximum(grown[:, :-1], layer[:, 1:])
        layer = grown
    return layer


def measure(ink_png: Path, plain_png: Path) -> dict[str, float] | None:
    """ink_png 是「无光晕帧」：保留字色、去掉 text-shadow。

    为什么要去掉光晕：光晕是环绕在字形外面的装饰，把它算进「文字」会把
    本来读不清的字面掩盖成一个看起来很高的对比度。它还让「什么算墨迹」
    变得取决于底色亮暗（深底上光晕比字还亮），无法用方向判断。

    覆盖率用局部最大值估计而不用全局阈值：同一笔画的相邻像素底色相近，
    笔画中心必然接近局部最大值，这个比值与底色亮暗无关。
    """
    ink = np.asarray(Image.open(ink_png).convert("RGB"), dtype=np.float32)
    plain = np.asarray(Image.open(plain_png).convert("RGB"), dtype=np.float32)

    delta = np.abs(ink - plain).sum(axis=-1)
    coverage = delta / (dilate(delta) + 1e-6)
    mask = (delta > 6) & (coverage >= 0.8)
    if mask.sum() < 500:
        return None

    lum_ink = relative_luminance(ink)[mask]
    lum_bg = relative_luminance(plain)[mask]
    contrast = (np.maximum(lum_ink, lum_bg) + 0.05) / (np.minimum(lum_ink, lum_bg) + 0.05)

    return {
        "pixels": int((delta > 6).sum()),
        "core": int(mask.sum()),
        "min": float(contrast.min()),
        "p5": float(np.percentile(contrast, 5)),
        "median": float(np.median(contrast)),
        "pass45": float((contrast >= 4.5).mean() * 100),
        "pass3": float((contrast >= 3.0).mean() * 100),
    }


# ── 主流程 ──────────────────────────────────────────────────────────────


def start_vite() -> subprocess.Popen[str]:
    binary = ROOT / "node_modules" / ".bin" / ("vite.cmd" if sys.platform == "win32" else "vite")
    if not binary.exists():
        raise SystemExit(f"找不到 vite：{binary}")

    process = subprocess.Popen(
        [str(binary), "--port", str(PORT), "--strictPort", "--host", "127.0.0.1"],
        cwd=ROOT,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        text=True,
        creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
    )

    deadline = time.time() + 60
    while time.time() < deadline:
        if process.poll() is not None:
            raise SystemExit("vite 启动失败")
        try:
            with urllib.request.urlopen(HARNESS_URL, timeout=2) as response:
                if response.status == 200:
                    return process
        except (urllib.error.URLError, TimeoutError):
            time.sleep(0.4)

    stop_vite(process)
    raise SystemExit("vite 启动超时")


def stop_vite(process: subprocess.Popen[str]) -> None:
    if process.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(process.pid)],
            capture_output=True,
            check=False,
        )
    else:
        process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()


def main() -> int:
    parser = argparse.ArgumentParser(description="多端可读性实测")
    parser.add_argument("--keep-shots", action="store_true", help="保留截图以便肉眼复核")
    parser.add_argument(
        "--background",
        type=Path,
        help="用真实背景图代替合成 fixture（要复现线上问题必须用它）",
    )
    parser.add_argument(
        "--opacity",
        type=float,
        default=0.5,
        help="背景图不透明度 0–1，对应站点外观里「透明度」的反值（默认 0.5）",
    )
    args = parser.parse_args()

    CACHE.mkdir(parents=True, exist_ok=True)
    shots = CACHE / "shots"
    profiles = CACHE / "profiles"
    if shots.exists() and not args.keep_shots:
        shutil.rmtree(shots, ignore_errors=True)
    shots.mkdir(parents=True, exist_ok=True)
    shutil.rmtree(profiles, ignore_errors=True)
    profiles.mkdir(parents=True, exist_ok=True)

    if args.background:
        # 真实图放在缓存目录并由 vite 直接托管（fixtures/ 与 .cache/ 都在 gitignore 里）
        served = CACHE / f"background{args.background.suffix.lower() or '.png'}"
        shutil.copyfile(args.background, served)
        bg_param = f"/tests/visual/.cache/{served.name}"
        background_note = f"真实背景图 {args.background.name}"
    else:
        build_fixture(FIXTURE)
        bg_param = "/tests/visual/fixtures/background.png"
        background_note = "合成 fixture（深色调压力图）"

    browser = find_browser()
    server = start_vite()

    rows: list[dict[str, object]] = []
    try:
        for device, width, height in VIEWPORTS:
            for theme in THEMES:
                for mode in MODES:
                    tag = f"{device}-{theme}-{mode}"
                    ink_png = shots / f"{tag}-ink.png"
                    plain_png = shots / f"{tag}-plain.png"
                    full_png = shots / f"{tag}-full.png"
                    base = (
                        f"{HARNESS_URL}?mode={mode}&theme={theme}"
                        f"&bg={urllib.parse.quote(bg_param)}&opacity={args.opacity}"
                    )
                    # 实测帧：去光晕（只看墨迹）；基准帧：文字全透明；另拍一张完整渲染供人眼复核
                    shot(browser, f"{base}&halo=0", (width, height), ink_png, profiles / f"{tag}-a")
                    shot(browser, f"{base}&plain=1", (width, height), plain_png, profiles / f"{tag}-b")
                    shot(browser, base, (width, height), full_png, profiles / f"{tag}-c")

                    stats = measure(ink_png, plain_png)
                    if stats is None:
                        print(f"  ! {tag} 没有采集到文字像素")
                        continue
                    rows.append({"device": device, "width": width, "theme": theme, "mode": mode, **stats})
                    print(
                        f"  {device:<6}{width:>5}px  {theme:<6}{mode:<6}"
                        f"AA {stats['pass45']:6.2f}%  min {stats['min']:.2f}  p5 {stats['p5']:.2f}"
                    )
    finally:
        stop_vite(server)

    report = render_report(rows, background_note, args.opacity)
    report_path = CACHE / "report.md"
    report_path.write_text(report, encoding="utf-8")
    print()
    print(report)
    print(f"（报告已写入 {report_path.relative_to(ROOT)}；截图在 {shots.relative_to(ROOT)}）")
    return 0


def render_report(rows: list[dict[str, object]], background_note: str, opacity: float) -> str:
    if not rows:
        return "没有采集到任何数据。"

    lines = [
        "# 多端阅读可读性实测",
        "",
        f"底图：{background_note}，背景不透明度 {opacity:.2f}。",
        "",
        "指标：文字帧（去光晕，只看墨迹）与同布局背景帧逐像素对比。",
        "核心笔画按「局部最强墨迹的 ≥80%」选出（覆盖率与底色亮暗无关），",
        "再算这些像素与脚下背景的 WCAG 对比度；AA 按 4.5:1（正文标准）。",
        "",
        "| 设备 | 视口 | 主题 | 模式 | 核心像素 | AA 达标率 | ≥3:1 | 最低 | p5 | 中位 |",
        "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for row in rows:
        lines.append(
            f"| {row['device']} | {row['width']}px | {row['theme']} | {row['mode']} | "
            f"{row['core']} | {row['pass45']:.2f}% | {row['pass3']:.2f}% | "
            f"{row['min']:.2f} | {row['p5']:.2f} | {row['median']:.2f} |"
        )

    worst = min(rows, key=lambda row: row["pass45"])  # type: ignore[arg-type,return-value]
    lines += [
        "",
        f"最差组合：{worst['device']} {worst['width']}px / {worst['theme']} / {worst['mode']}，"
        f"AA 达标率 {worst['pass45']:.2f}%，最低 {worst['min']:.2f}。",
    ]
    return "\n".join(lines)


if __name__ == "__main__":
    raise SystemExit(main())
