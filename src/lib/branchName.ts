// 分支名的两件小事：「前缀 + 名字」怎么拼、AI 生成的后缀怎么收。
//
// 为什么单独成文件：工具栏「新建分支」弹窗与工作流「新建分支」步骤都要
// ① 在界面上显示最终分支名 ② 真的去建那个分支。两处的拼接写法只要有一点点差别
// （trim 一边有一边没有、前缀去重判据不同），用户就会看到 feat/x 却建出 featfeat/x ——
// 这类事故光靠肉眼比不上一次共用函数。校验同理：一个入口收得下、另一个收不下，
// 等于同一份 AI 输出在两边行为不同。
import { t } from "../i18n/index.ts";

/** AI 后缀的合法形状：小写单词，单个连字符连接，可用数字；首尾与连续 - 都不允许 */
const SUFFIX_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * 自定义命名规则下允许的字符：Unicode 字母（含中文）、数字、- _ .。
 * 斜杠刻意不放开：前缀由界面单独选择并拼接，名字里再带路径段会和前缀去重逻辑打架。
 */
const GIT_SAFE_SUFFIX_RE = /^[\p{L}\p{N}._-]+$/u;

/** 分支名后缀的长度上限：够表达意图，又不至于把分支列表挤满 */
export const SUFFIX_MAX = 40;

/** 成对包裹的闭合字符表（键是开引号） */
const WRAPPERS: Record<string, string> = {
  "`": "`",
  '"': '"',
  "'": "'",
  // 中文弯引号：用码点拼，避免源码里出现需要逐字核对的全角标点
  [String.fromCharCode(0x201c)]: String.fromCharCode(0x201d),
  [String.fromCharCode(0x2018)]: String.fromCharCode(0x2019),
};

/**
 * 自定义命名规则下的 Git 合法性兜底（check-ref-format 的关键规则子集）。
 * 字符集之外还要挡「单段分支名」里会非法的位置：`-`/`.` 开头、`.` 或 `.lock` 结尾、连续点。
 */
function isGitSafeSuffix(s: string): boolean {
  if (s === "HEAD" || !GIT_SAFE_SUFFIX_RE.test(s)) return false;
  if (s.startsWith("-") || s.startsWith(".")) return false;
  if (s.endsWith(".") || /\.lock$/i.test(s)) return false;
  if (s.includes("..")) return false;
  return true;
}

/**
 * 清理 AI 返回文本的最小包裹，再严格校验成合法后缀。
 * 只收拾「模型习惯性加的东西」：代码块围栏、行内反引号、成对引号、末尾句号、多行。
 * 不做宽容纠错（不会把 `feat/` 剥掉、不会把下划线换成连字符）——越宽容，
 * 越容易把一个「模型没按要求来」的信号静默修成一个看似正常的分支名。
 * 传了非空 `customRule` 时保留大小写与分隔符，只按 Git 合法性校验（如 PROJ-123-功能简述）；
 * 否则沿用默认规则：统一转小写 + 小写 kebab-case。不合格直接抛，由界面把原因写在行内。
 */
export function cleanAiBranchSuffix(raw: string, customRule?: string): string {
  const custom = Boolean(customRule?.trim());
  let s = raw.replace(/\r\n?/g, "\n").trim();
  // 代码块围栏：``` 或 ```text，允许语言标记与收尾的 ```
  const fence = s.match(/^```[^\n]*\n([\s\S]*?)(?:\n```\s*)?$/);
  if (fence) s = (fence[1] ?? "").trim();
  // 多行时只认第一行非空内容：模型常在后面补一句解释
  s = (s.split("\n").find((l) => l.trim()) ?? "").trim();
  // 成对包裹：反引号 / 直引号 / 中文引号，最多剥两层（``x`` 这种）
  for (let i = 0; i < 2; i++) {
    const head = s[0];
    const tail = s[s.length - 1];
    const closer = head === undefined ? undefined : WRAPPERS[head];
    if (s.length < 2 || !closer || tail !== closer) break;
    s = s.slice(1, -1).trim();
  }
  // 末尾句号：句子里才会出现的东西，出现即说明模型当句子写了
  s = s.replace(/[.。]$/, "").trim();
  // 默认格式统一小写：git 分支名大小写敏感，同一个名字两种写法迟早对不上。
  // 自定义规则要保留用户要求的大小写，不能在这里改写。
  if (!custom) s = s.toLowerCase();

  const shown = raw.trim().slice(0, 80);
  if (!s) throw new Error(t("branchAi.err.empty", { raw: shown || t("common.none") }));
  if (s.length > SUFFIX_MAX)
    throw new Error(t("branchAi.err.tooLong", { len: s.length, max: SUFFIX_MAX, text: s.slice(0, 80) }));
  if (custom) {
    if (!isGitSafeSuffix(s))
      throw new Error(t("branchAi.err.invalid", { name: s }));
  } else if (!SUFFIX_RE.test(s)) {
    throw new Error(t("branchAi.err.notKebab", { name: s }));
  }
  return s;
}

/**
 * 「选中的前缀 + 名称」→ 最终分支名。界面上显示的与实际创建的必须是这一份结果。
 * - 两端都 trim：输入框里带的前后空格不该进 git（末尾空格在 Windows 上还会建出一个
 *   「看着一样但删不掉」的分支名）
 * - 名字已经以该前缀开头就不再补：从别处整段粘全名（feat/xxx）是常见操作，
 *   补一遍会变成 feat/feat/xxx
 * - 前缀或名字为空时直接返回名字：没前缀就是没有，别拼出个孤零零的分隔符
 */
export function composeBranchName(prefix: string, name: string): string {
  const n = name.trim();
  const p = prefix.trim();
  if (!p || !n || n.startsWith(p)) return n;
  return p + n;
}
