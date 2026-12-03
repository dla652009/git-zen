// 自定义强调色：把用户挑的十六进制色落到 --primary / --primary-foreground。
//
// 两条约束：
// 1. **不允许 oklch()**（项目统一 hex + color-mix(in srgb, …)）；这里只做 hex ↔ HSL。
// 2. 必须保证对比度。用户挑的颜色如果当文字/图标压在卡片上不够 4.5:1，
//    就沿 HSL 明度轴找到**离原色最近**的可行值；只动明度，不动色相与饱和度。
//    实心按钮的前景色（白 / 近黑）也一起挑，保证按钮上的字 ≥4.5:1。
//
// 搜索而不是公式：色相不同、背景不同时「该往亮还是往暗」没有统一答案，
// 枚举明度再取最近可行点最稳，也最容易在自检里断言死。
import { t } from "../i18n/index.ts";

export interface AccentPreset {
  id: string;
  label: string;
  hex: string;
}

/** 预设色板；取色器清空后用主题默认紫罗兰（不由这里决定）。label 用 getter 跟随界面语言。 */
export const ACCENT_PRESETS: AccentPreset[] = [
  { id: "violet", get label() { return t("accent.violet"); }, hex: "#8b7ff5" },
  { id: "indigo", get label() { return t("accent.indigo"); }, hex: "#6366f1" },
  { id: "azure", get label() { return t("accent.azure"); }, hex: "#0ea5e9" },
  { id: "teal", get label() { return t("accent.teal"); }, hex: "#14b8a6" },
  { id: "emerald", get label() { return t("accent.emerald"); }, hex: "#10b981" },
  { id: "rose", get label() { return t("accent.rose"); }, hex: "#f43f5e" },
  { id: "slate", get label() { return t("accent.slate"); }, hex: "#64748b" },
];

/** 取色器在没有自定义值时显示的默认紫罗兰 */
export const ACCENT_FALLBACK = "#8b7ff5";

const DARK_TEXT = "#12101c";
const LIGHT_TEXT = "#ffffff";
/** 文字/图标压在表面上的最低对比度（WCAG AA 正文） */
export const ACCENT_MIN_CONTRAST = 4.5;

export type Rgb = [number, number, number];

export function normalizeHex(input: string): string | null {
  if (typeof input !== "string") return null;
  const v = input.trim().toLowerCase();
  const m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return `#${h}`;
}

export function isHexColor(input: string): boolean {
  return normalizeHex(input) !== null;
}

export function hexToRgb(hex: string): Rgb | null {
  const clean = normalizeHex(hex);
  if (!clean) return null;
  return [1, 3, 5].map((i) => parseInt(clean.slice(i, i + 2), 16)) as Rgb;
}

export function rgbToHex([r, g, b]: Rgb): string {
  const part = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

export function relativeLuminance(rgb: Rgb): number {
  const lin = (c: number) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
  }
  return [h / 6, s, l];
}

function hue2rgb(p: number, q: number, t: number): number {
  let x = t;
  if (x < 0) x += 1;
  if (x > 1) x -= 1;
  if (x < 1 / 6) return p + (q - p) * 6 * x;
  if (x < 1 / 2) return q;
  if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    hue2rgb(p, q, h + 1 / 3) * 255,
    hue2rgb(p, q, h) * 255,
    hue2rgb(p, q, h - 1 / 3) * 255,
  ];
}

/** 白色 / 近黑里对比更高的那个；调用方仍需检查是否达到 4.5:1 */
export function pickPrimaryForeground(primary: string): string {
  const rgb = hexToRgb(primary);
  if (!rgb) return DARK_TEXT;
  const white = contrastRatio(rgb, hexToRgb(LIGHT_TEXT)!);
  const dark = contrastRatio(rgb, hexToRgb(DARK_TEXT)!);
  return white >= dark ? LIGHT_TEXT : DARK_TEXT;
}

/** 选出的主色与其前景色（前景保证 ≥ACCENT_MIN_CONTRAST） */
export interface ResolvedAccent {
  primary: string;
  foreground: string;
}

/**
 * 把用户选的颜色调整到「压在给定表面上都 ≥4.5:1、且按钮上的文字也 ≥4.5:1」，
 * 取离原色最近的明度。surfaces 传当前主题的 --background / --card / --elevated / --muted。
 * 解析不了 / 没有可用表面 / 无解（表面明暗混杂）时返回 null，调用方回退默认主题色。
 */
export function resolveAccent(
  input: string,
  surfaces: readonly string[],
  min = ACCENT_MIN_CONTRAST,
): ResolvedAccent | null {
  const rgb = hexToRgb(input);
  if (!rgb) return null;
  const bgs = surfaces
    .map((s) => hexToRgb(s))
    .filter((c): c is Rgb => c !== null);
  if (!bgs.length) return null;

  const white = hexToRgb(LIGHT_TEXT)!;
  const dark = hexToRgb(DARK_TEXT)!;
  const [h, s, l0] = rgbToHsl(rgb);

  // 原色已经全部达标就原样返回：HSL 往返可能差 1/255，没必要让「选了什么」变成另一个值
  if (
    bgs.every((bg) => contrastRatio(rgb, bg) >= min) &&
    Math.max(contrastRatio(rgb, white), contrastRatio(rgb, dark)) >= min
  ) {
    return { primary: normalizeHex(input)!, foreground: pickPrimaryForeground(input) };
  }

  let best: { primary: string; fg: string; delta: number } | null = null;
  const STEPS = 200; // 0.5% 的明度步长
  for (let i = 0; i <= STEPS; i++) {
    const l = i / STEPS;
    // 先量化成最终 hex 再判定：四舍五入可能把 4.50 压成 4.49，
    // 用浮点色判过、输出却差一点，是这类门禁最隐蔽的假绿。
    const candHex = rgbToHex(hslToRgb(h, s, l));
    const candRgb = hexToRgb(candHex)!;
    if (!bgs.every((bg) => contrastRatio(candRgb, bg) >= min)) continue;
    const whiteRatio = contrastRatio(candRgb, white);
    const darkRatio = contrastRatio(candRgb, dark);
    const ratio = Math.max(whiteRatio, darkRatio);
    if (ratio < min) continue;
    const delta = Math.abs(l - l0);
    if (!best || delta < best.delta - 1e-9) {
      best = {
        primary: candHex,
        fg: whiteRatio >= darkRatio ? LIGHT_TEXT : DARK_TEXT,
        delta,
      };
    }
  }
  return best ? { primary: best.primary, foreground: best.fg } : null;
}
