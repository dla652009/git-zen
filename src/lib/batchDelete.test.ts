// batchDelete.ts 自检：node --experimental-strip-types src/lib/batchDelete.test.ts
import assert from "node:assert";
import {
  batchDeleteItemId,
  hasLocalBranch,
  isProtectedRemoteBranch,
  splitRemoteBranch,
} from "./batchDelete.ts";

// ---- 远程分支名拆分：只按第一个 / 切 ----
assert.deepEqual(splitRemoteBranch("origin/main"), { remote: "origin", short: "main" });
assert.deepEqual(splitRemoteBranch("origin/feature/x"), { remote: "origin", short: "feature/x" });
assert.deepEqual(splitRemoteBranch("upstream/a/b/c"), { remote: "upstream", short: "a/b/c" });
assert.deepEqual(splitRemoteBranch("origin/中文/分支"), {
  remote: "origin",
  short: "中文/分支",
});
assert.equal(splitRemoteBranch("origin"), null, "无 / 不能拆");
assert.equal(splitRemoteBranch("/feature"), null, "remote 为空");
assert.equal(splitRemoteBranch("origin/"), null, "short 为空");
assert.equal(splitRemoteBranch("origin//x"), null, "short 以 / 开头");

// ---- 受保护远程分支 ----
for (const s of ["main", "master", "release/1.2", "release/2026/q1"]) {
  assert.equal(isProtectedRemoteBranch(s), true, `应受保护：${s}`);
}
for (const s of ["mainline", "feature/main", "release", "release-1", "develop", "Master"]) {
  assert.equal(isProtectedRemoteBranch(s), false, `不应受保护：${s}`);
}

// ---- 其他小工具 ----
assert.equal(batchDeleteItemId("local", "feature/x"), "local:feature/x");
assert.equal(batchDeleteItemId("remote", "origin/feature/x"), "remote:origin/feature/x");
assert.equal(hasLocalBranch(["main", "feature/x"], "feature/x"), true);
assert.equal(hasLocalBranch(["main", "feature/x"], "feature/y"), false);

console.log("batchDelete.test.ts 全部通过");
