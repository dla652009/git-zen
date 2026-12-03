// branchName.ts 自检：node --experimental-strip-types src/lib/branchName.test.ts
//
// 守三件事：
// 1. 前缀拼接是真「唯一实现」：预览与实际创建都调它，所以 trim / 已含前缀去重
//    只能有一种结论（用户看到的分支名必须等于建出来的）。
// 2. AI 输出只收「最小包裹」：代码块、反引号、引号、末尾句号、多行解释要能剥掉。
// 3. 不合格的输出必须抛错而不是被宽容修成看似合法的名字——模型没按要求来这件事
//    得让用户看见（行内报错、可重试），不能被静默吃掉。
import assert from "node:assert";
import { cleanAiBranchSuffix, composeBranchName, SUFFIX_MAX } from "./branchName.ts";

const eq = (actual: unknown, expected: unknown, what: string) =>
  assert.deepStrictEqual(actual, expected, what);

// ---- composeBranchName ----
eq(composeBranchName("feat/", "login"), "feat/login", "正常拼接");
eq(composeBranchName("feat", "login"), "featlogin", "前缀按原样拼（前缀下拉的值就是字面量）");
eq(composeBranchName("", "login"), "login", "无前缀");
eq(composeBranchName("  feat/  ", "  login  "), "feat/login", "两端 trim");
eq(composeBranchName("feat/", " feat/login "), "feat/login", "已含前缀不重复加");
eq(composeBranchName("feat/", "feat/login"), "feat/login", "已含前缀不重复加（无空格）");
eq(composeBranchName("feat/", ""), "", "名字为空就是空（不拼出孤零零的前缀）");
eq(composeBranchName("", "   "), "", "全空白等于空");

// ---- cleanAiBranchSuffix：正常与「最小包裹」----
eq(cleanAiBranchSuffix("fix-login-timeout"), "fix-login-timeout", "干净输出原样返回");
eq(cleanAiBranchSuffix("  Fix-Login-Timeout \n"), "fix-login-timeout", "trim + 转小写");
eq(cleanAiBranchSuffix("```\nfix-login\n```"), "fix-login", "代码块围栏");
eq(cleanAiBranchSuffix("```text\nfix-login\n```"), "fix-login", "带语言标记的围栏");
eq(cleanAiBranchSuffix("`fix-login`"), "fix-login", "行内反引号");
eq(cleanAiBranchSuffix('"fix-login"'), "fix-login", "直引号");
eq(cleanAiBranchSuffix("“fix-login”"), "fix-login", "中文引号");
eq(cleanAiBranchSuffix("fix-login。"), "fix-login", "末尾中文句号");
eq(cleanAiBranchSuffix("fix-login.\n这行是解释"), "fix-login", "多行只认第一行");
eq(cleanAiBranchSuffix("fix-429-rate-limit"), "fix-429-rate-limit", "数字可用");
// 大小写是「包裹」性质的东西：统一转小写（git 分支名大小写敏感，混合大小写迟早对不上）
eq(cleanAiBranchSuffix("FixLogin"), "fixlogin", "大小写统一转小写，不因此拒绝");

// ---- 命名规则留空：与加入自定义规则前的行为一致 ----
eq(cleanAiBranchSuffix("Fix-Login", ""), "fix-login", "空规则走默认小写 kebab-case");
eq(cleanAiBranchSuffix("Fix-Login", "   "), "fix-login", "纯空白规则走默认小写 kebab-case");
assert.throws(() => cleanAiBranchSuffix("Fix_Login"), Error, "不传规则仍拒绝下划线");
assert.throws(() => cleanAiBranchSuffix("Fix_Login", ""), Error, "空规则仍拒绝下划线");

// ---- 自定义命名规则：保留大小写与分隔符，只按 Git 合法性兜底 ----
const rule = "如 PROJ-123-功能简述，保留需求单号";
eq(cleanAiBranchSuffix("PROJ-123-功能简述", rule), "PROJ-123-功能简述", "大写单号与中文原样保留");
eq(cleanAiBranchSuffix("PROJ-123_order.login", rule), "PROJ-123_order.login", "下划线/点/大小写均不改写");
eq(cleanAiBranchSuffix("  PROJ-123-fix  \n", rule), "PROJ-123-fix", "自定义规则下仍 trim");
eq(cleanAiBranchSuffix("`PROJ-123-fix`", rule), "PROJ-123-fix", "自定义规则下仍剥行内包裹");
eq(cleanAiBranchSuffix("PROJ-123-fix.\n解释", rule), "PROJ-123-fix", "自定义规则下仍只认首行并去尾句号");

const customRejects: [string, string][] = [
  ["HEAD", "Git 保留名"],
  ["PROJ 123", "空格"],
  ["feat/PROJ-123", "斜杠（前缀由界面单独拼接）"],
  ["-PROJ-123", "以 - 开头"],
  [".PROJ-123", "以 . 开头"],
  ["PROJ-123.lock", "以 .lock 结尾"],
  ["PROJ..123", "连续点"],
  ["PROJ:123", "冒号"],
  ["", "空输出"],
  ["x".repeat(SUFFIX_MAX + 1), "超长"],
];
for (const [raw, what] of customRejects) {
  assert.throws(() => cleanAiBranchSuffix(raw, rule), Error, `自定义规则应拒绝：${what}`);
}

// ---- 自定义输出与「前缀拼接」的边界 ----
eq(composeBranchName("PROJ-", "PROJ-123-fix"), "PROJ-123-fix", "自定义大写单号已含前缀不重复");
eq(composeBranchName("feat/", "PROJ-123-fix"), "feat/PROJ-123-fix", "自定义名字与既有前缀正常拼接");
eq(composeBranchName("feat/", " PROJ-123-fix "), "feat/PROJ-123-fix", "拼接前仍 trim");

// ---- cleanAiBranchSuffix：必须拒绝的 ----
const rejects: [string, string][] = [
  ["", "空输出"],
  ["   \n ", "全空白"],
  ["feat/fix-login", "带前缀/斜杠"],
  ["fix_login", "下划线"],
  ["fix login", "空格"],
  ["-fix-login", "首字符连字符"],
  ["fix-login-", "尾字符连字符"],
  ["fix--login", "连续连字符"],
  ["修复登录", "中文"],
  ["feat: fix-login", "带说明前缀"],
  ["x".repeat(SUFFIX_MAX + 1), "超长"],
];
for (const [raw, what] of rejects) {
  assert.throws(() => cleanAiBranchSuffix(raw), Error, `应拒绝：${what}`);
}

console.log(
  `branchName.test.ts 全部通过（默认拒绝用例 ${rejects.length} 条，自定义规则拒绝用例 ${customRejects.length} 条）`,
);
