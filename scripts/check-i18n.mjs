#!/usr/bin/env node
// i18n 残留检查（纯 Node 内置模块，无第三方依赖）
//
// 目标：src/**/*.vue 与 src/**/*.ts 里，除注释、日志与测试期望外，不允许再出现中文字面量。
// 为什么不用普通 grep：模板/脚本里的中文与注释混在同一文件，注释里的中文是允许的；
// 而测试期望（*.test.ts）也不该被拦。这里按行剥掉注释后再匹配。
//
// 白名单（仅三类）：
//   1. 注释（//、/* */、<!-- --> 里的中文）—— 直接抹掉；
//   2. 日志（同一行含 console.*）—— 运行日志不属于界面文案；
//   3. 测试期望（*.test.ts）与 i18n 字典本身（src/i18n/**）。
// 另：src/ai.ts 的 AI_PROMPTS 是发给模型的提示词，不是界面文案，按对象块跳过。
//
// 用法：node scripts/check-i18n.mjs
// 退出码：0 = 干净；1 = 有残留（列出文件:行号与片段）

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SRC = join(ROOT, "src");
const HAN = /[一-鿿]/;
const CONSOLE = /\bconsole\.(?:log|warn|error|info|debug)\b/;

/** 递归收集 .vue / .ts（跳过 test 与 i18n 字典目录） */
function collect(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) {
      if (name === "node_modules" || name === "dist") continue;
      collect(path, out);
      continue;
    }
    if (!/\.(vue|ts)$/.test(name)) continue;
    if (/\.test\.ts$/.test(name)) continue;
    const rel = relative(ROOT, path).split(sep).join("/");
    if (rel.startsWith("src/i18n/")) continue;
    out.push({ path, rel });
  }
  return out;
}

/** Vue 单文件里的 <!-- --> 注释抹掉，保留换行以维持行号 */
function stripHtmlComments(src) {
  return src.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
}

/**
 * 找行注释起点：只认前面不是冒号的 //（避开 https://），返回 // 的下标；没有返回 -1。
 * 行内字符串里恰好出现 // 的情况极少，这里宁可漏掉注释也不会把 URL 当注释。
 */
function lineCommentAt(s) {
  const re = /(^|[^:])\/\//g;
  const m = re.exec(s);
  return m ? m.index + m[1].length : -1;
}

/** ai.ts 的提示词块按行跳过：从 `export const AI_PROMPTS` 到行首 `};` */
function maskAiPrompts(lines, rel) {
  if (rel !== "src/ai.ts") return lines;
  let inPrompts = false;
  return lines.map((line) => {
    if (!inPrompts && /^\s*export const AI_PROMPTS\s*=\s*\{/.test(line)) {
      inPrompts = true;
      return "";
    }
    if (inPrompts) {
      if (/^\};\s*$/.test(line)) inPrompts = false;
      return "";
    }
    return line;
  });
}

const files = collect(SRC);
const problems = [];

for (const { path, rel } of files) {
  let text = readFileSync(path, "utf8");
  if (rel.endsWith(".vue")) text = stripHtmlComments(text);
  const lines = maskAiPrompts(text.split(/\r?\n/), rel);
  let inBlock = false;

  lines.forEach((raw, idx) => {
    if (inBlock) {
      if (raw.includes("*/")) inBlock = false;
      return;
    }
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("<!--")) {
      return;
    }

    let s = raw;
    const blockAt = s.indexOf("/*");
    if (blockAt !== -1) {
      const endAt = s.indexOf("*/", blockAt + 2);
      if (endAt === -1) {
        inBlock = true;
        s = s.slice(0, blockAt);
      } else {
        s = s.slice(0, blockAt) + s.slice(endAt + 2);
      }
    }

    const lc = lineCommentAt(s);
    if (lc !== -1) {
      const head = s.slice(0, lc);
      const tail = s.slice(lc + 2);
      // 中文只出现在行尾注释里 → 整行视为注释
      if (!HAN.test(head) && HAN.test(tail)) return;
      s = head;
    }

    if (!HAN.test(s)) return;
    // 日志行允许中文
    if (CONSOLE.test(s)) return;
    problems.push({
      file: rel,
      line: idx + 1,
      text: s.trim().slice(0, 160),
    });
  });
}

if (problems.length) {
  console.error(`i18n 残留检查失败：发现 ${problems.length} 处中文字面量`);
  for (const p of problems) {
    console.error(`  ${p.file}:${p.line}  ${p.text}`);
  }
  console.error("\n只有注释、日志与测试期望可以保留中文；界面文案请走 src/i18n 的 t()。");
  process.exit(1);
}

console.log(`i18n 残留检查通过（扫描 ${files.length} 个文件）`);
