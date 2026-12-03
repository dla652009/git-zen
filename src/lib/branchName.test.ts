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

console.log(`branchName.test.ts 全部通过（拒绝用例 ${rejects.length} 条）`);
