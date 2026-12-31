// batchDelete.ts 自检：node --experimental-strip-types src/lib/batchDelete.test.ts
import assert from "node:assert";
import {
  batchDeleteAlias,
  batchDeleteItemId,
  snapshotBatchDeleteAliases,
  hasLocalBranch,
  isProtectedRemoteBranch,
  splitRemoteBranch,
} from "./batchDelete.ts";

import { aliasesOf, parseAliasStore, removeAlias } from "./branchAliases.ts";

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

// ---- 批删展示只读取当次仓库的本地别名快照 ----
let store = parseAliasStore({
  "/repo-a": { "feature/x": "A topic", "origin/feature/x": "Local full match" },
  "/repo-b": { "feature/x": "B topic" },
});
const source = aliasesOf(store, "/repo-a");
const sessionA = snapshotBatchDeleteAliases(source);
const sessionB = snapshotBatchDeleteAliases(aliasesOf(store, "/repo-b"));
assert.notEqual(sessionA, source);
assert.equal(batchDeleteAlias(sessionA, "local", "feature/x"), "A topic");
assert.equal(batchDeleteAlias(sessionB, "local", "feature/x"), "B topic");
assert.equal(batchDeleteAlias(sessionA, "remote", "origin/feature/x"), "");
assert.equal(batchDeleteAlias(sessionA, "remote", "feature/x"), "");
assert.equal(batchDeleteAlias(sessionA, "local", "toString"), "");

const failed = { kind: "local", name: "feature/x", merged: false } as const;
store = removeAlias(store, "/repo-a", failed.name);
const reopened = snapshotBatchDeleteAliases(aliasesOf(store, "/repo-a"));
assert.equal(batchDeleteAlias(reopened, failed.kind, failed.name), "");
// 重试从失败项拿真实 ref，仍用原 session 渲染待处理与结果。
assert.equal(batchDeleteItemId(failed.kind, failed.name), "local:feature/x");
assert.equal(batchDeleteAlias(sessionA, failed.kind, failed.name), "A topic");
assert.equal(batchDeleteAlias(sessionB, failed.kind, failed.name), "B topic");

console.log("batchDelete.test.ts 全部通过");
