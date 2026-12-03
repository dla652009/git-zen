// accent.ts 自检：node --experimental-strip-types src/lib/accent.test.ts
//
// 守四件事：
// 1. 七套预设色在六套主题的真实表面上，调整后都能 ≥4.5:1，且按钮前景色也 ≥4.5:1。
// 2. 非法/清空输入不会画出颜色。
// 3. 已经达标的颜色原样保留（不能因为 HSL 往返把用户选的色改掉）。
// 4. 没有用 oklch()。
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  ACCENT_MIN_CONTRAST,
  ACCENT_PRESETS,
  contrastRatio,
  hexToRgb,
  isHexColor,
  normalizeHex,
  pickPrimaryForeground,
  relativeLuminance,
  resolveAccent,
} from "./accent.ts";

// ---- 基础工具 ----

assert.equal(normalizeHex("#ABC"), "#aabbcc");
assert.equal(normalizeHex(" #8B7FF5 "), "#8b7ff5");
assert.equal(normalizeHex("#abcde"), null);
assert.equal(normalizeHex("red"), null);
assert.equal(isHexColor("#fff"), true);
assert.equal(isHexColor("fff"), false);

assert.ok(Math.abs(relativeLuminance([255, 255, 255]) - 1) < 1e-9);
assert.ok(Math.abs(relativeLuminance([0, 0, 0])) < 1e-9);
assert.ok(Math.abs(contrastRatio([0, 0, 0], [255, 255, 255]) - 21) < 1e-9);

// ---- 解析 style.css 的六套主题表面（与 check-contrast.mjs 同口径：root 继承 + 主题覆盖）----

const css = readFileSync(fileURLToPath(new URL("../style.css", import.meta.url)), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);
const rootTokens = new Map<string, string>();
const themeTokens = new Map<string, Map<string, string>>();
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const selector = m[1].split(";").pop()!.trim();
  const tokens = [...m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(
    (t) => [t[1], t[2].trim()] as const,
  );
  const names = [...selector.matchAll(/\[data-theme="([^"]+)"\]/g)].map((x) => x[1]);
  if (!names.length) {
    if (selector === ":root") for (const [k, v] of tokens) rootTokens.set(k, v);
    continue;
  }
  for (const name of names) {
    if (!themeTokens.has(name)) themeTokens.set(name, new Map());
    for (const [k, v] of tokens) themeTokens.get(name)!.set(k, v);
  }
}

assert.equal(themeTokens.size, 6, "应解析出 6 套主题");
const SURFACE_TOKENS = ["--background", "--card", "--elevated", "--muted"];

for (const [theme, own] of themeTokens) {
  const merged = new Map([...rootTokens, ...own]);
  const surfaces = SURFACE_TOKENS.map((k) => merged.get(k) ?? "").filter(Boolean);
  assert.equal(surfaces.length, SURFACE_TOKENS.length, `${theme} 缺少表面 token`);

  for (const preset of ACCENT_PRESETS) {
    const resolved = resolveAccent(preset.hex, surfaces);
    assert.ok(resolved, `${theme} / ${preset.label} 应能解析出可用强调色`);
    const primary = hexToRgb(resolved!.primary)!;
    for (const bgHex of surfaces) {
      const ratio = contrastRatio(primary, hexToRgb(bgHex)!);
      assert.ok(
        ratio >= ACCENT_MIN_CONTRAST - 1e-9,
        `${theme} / ${preset.label}: ${resolved!.primary} 压在 ${bgHex} 上只有 ${ratio.toFixed(2)}`,
      );
    }
    const fgRatio = contrastRatio(primary, hexToRgb(resolved!.foreground)!);
    assert.ok(
      fgRatio >= ACCENT_MIN_CONTRAST - 1e-9,
      `${theme} / ${preset.label}: 前景 ${resolved!.foreground} 对 ${resolved!.primary} 只有 ${fgRatio.toFixed(2)}`,
    );
    assert.equal(
      resolved!.foreground,
      pickPrimaryForeground(resolved!.primary),
      `${theme} / ${preset.label}: 前景应取白/近黑中对比更高的那个`,
    );
  }
}

// ---- 原色已达标就原样返回 ----

{
  // 深色主题表面：紫罗兰本身就有足够对比
  const darkSurfaces = ["#101014", "#17171d", "#24242d", "#1f1f27"];
  const r = resolveAccent("#8b7ff5", darkSurfaces);
  assert.ok(r);
  assert.equal(r!.primary, "#8b7ff5", "已达标时不应改色");
}

// ---- 浅色主题需要压暗：仍保留大致色相，且两对都达标 ----

{
  const lightSurfaces = ["#fafafa", "#ffffff", "#ffffff", "#f0f0f4"];
  const r = resolveAccent("#8b7ff5", lightSurfaces);
  assert.ok(r);
  assert.notEqual(r!.primary, "#8b7ff5", "浅色底上应压暗");
  for (const bg of lightSurfaces) {
    assert.ok(contrastRatio(hexToRgb(r!.primary)!, hexToRgb(bg)!) >= ACCENT_MIN_CONTRAST - 1e-9);
  }
  assert.ok(
    contrastRatio(hexToRgb(r!.primary)!, hexToRgb(r!.foreground)!) >= ACCENT_MIN_CONTRAST - 1e-9,
  );
  // 色相还在紫蓝区间：蓝分量最大、红次之、绿最小（明度调整不换色系）
  const [rr, gg, bb] = hexToRgb(r!.primary)!;
  assert.ok(bb >= rr && rr >= gg, `应仍是紫蓝色系，实际 ${r!.primary}`);
}

// ---- 非法输入 / 无表面 ----

assert.equal(resolveAccent("", ["#ffffff"]), null);
assert.equal(resolveAccent("not-a-color", ["#ffffff"]), null);
assert.equal(resolveAccent("#8b7ff5", []), null);

// ---- 不允许 oklch ----

const accentSrc = readFileSync(fileURLToPath(new URL("./accent.ts", import.meta.url)), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");
assert.ok(!/oklch\(/i.test(accentSrc), "accent.ts 不允许使用 oklch()");

console.log(
  `accent.test.ts 全部通过（${ACCENT_PRESETS.length} 个预设 × ${themeTokens.size} 套主题，最低 ${ACCENT_MIN_CONTRAST}:1）`,
);
