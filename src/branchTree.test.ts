// branchTree.ts 自检：node --experimental-strip-types src/branchTree.test.ts
//
// 守三件事：
// 1. 模糊搜索只按完整分支名做子串匹配，空查询不过滤；
// 2. 远程分组要剔掉 origin/HEAD 这类符号引用（留着就是个切不动的空分支）；
// 3. 远程树副本剥掉前缀后，originName 必须保住完整引用名 ——
//    这里写错过一次：在已剥名的 name 上再剥一次，双击 release/dev 变成
//    checkout 'dev'，报 pathspec 不存在（docs/BUGS.md 远程分支切换）。
import assert from "node:assert";
import {
  fullName,
  groupRemotes,
  matchBranches,
  matchBranchesWithNotes,
  remoteNodesOf,
} from "./branchTree.ts";
import type { Branch } from "./gitApi";

const b = (name: string, extra: Partial<Branch> = {}): Branch =>
  ({ name, current: false, remote: false, ...extra }) as Branch;

// ---- 模糊搜索 ----
const list = [
  b("master"),
  b("dla-feature/free-text"),
  b("release/dev"),
  b("origin/release/dev", { remote: true }),
];
assert.equal(matchBranches(list, "").length, 4, "空查询不过滤");
assert.equal(matchBranches(list, "   ").length, 4, "纯空格视为空查询");
assert.deepEqual(
  matchBranches(list, "RELEASE").map((x) => x.name),
  ["release/dev", "origin/release/dev"],
  "不区分大小写，且匹配完整名",
);
assert.equal(matchBranches(list, "nope").length, 0, "无命中返回空");

// ---- 搜索同时匹配备注 ----
const notes = { "dla-feature/free-text": "价格页改版", master: "主线" };
assert.deepEqual(
  matchBranchesWithNotes(list, notes, "价格").map((x) => x.name),
  ["dla-feature/free-text"],
  "备注命中同样返回分支",
);
assert.deepEqual(
  matchBranchesWithNotes(list, notes, "RELEASE").map((x) => x.name),
  ["release/dev", "origin/release/dev"],
  "分支名匹配不变",
);
assert.equal(
  matchBranchesWithNotes(list, notes, "价格").length,
  1,
  "远程分支不参与备注匹配",
);
assert.equal(
  matchBranchesWithNotes(list, { "origin/release/dev": "价格" }, "价格").length,
  0,
  "即便备注表里有远程名也不匹配远程分支",
);

// ---- 远程分组 ----
const remotes = [
  b("origin/release/dev", { remote: true }),
  b("origin/release/sit", { remote: true }),
  b("origin/master", { remote: true }),
  b("origin/HEAD", { remote: true }), // 符号引用，必须剔掉
  b("upstream/main", { remote: true }),
  b("master"), // 本地分支不该进远程组
  b("no-slash", { remote: true }), // 没有 / 的无效名，也剔掉
];
const groups = groupRemotes(remotes);
assert.deepEqual(groups.map(([p]) => p).sort(), ["origin", "upstream"], "两个远程前缀");
const origin = groups.find(([p]) => p === "origin")!;
assert.equal(origin[1].length, 3, "origin 下 3 个（HEAD 与本地分支已排除）");
assert.ok(!origin[1].some((x) => x.name.endsWith("/HEAD")), "origin/HEAD 被剔除");
assert.equal(groups.find(([p]) => p === "upstream")![1].length, 1, "upstream 下 1 个");

// ---- 远程树：剥前缀但保住完整引用名 ----
const nodes = remoteNodesOf(origin[1], "origin");
const leaves = nodes.flatMap(function walk(n): typeof nodes {
  return n.branch ? [n] : n.children.flatMap(walk);
});
assert.ok(leaves.length > 0, "建出了树");
assert.equal(leaves[0]!.seg.startsWith("origin"), false, "展示名已剥掉前缀");
const devLeaf = leaves.find((n) => n.seg === "dev")!;
assert.equal(devLeaf.branch!.name, "release/dev", "展示名是剥过前缀的");
assert.equal(fullName(devLeaf.branch!), "origin/release/dev", "完整引用名没有被剥第二次");
assert.equal(devLeaf.branch!.originName, "origin/release/dev", "originName 落在副本上");

// 本地分支（没有 originName）原样返回，不能变成 undefined
assert.equal(fullName(b("master")), "master", "本地分支取 name 本身");

console.log("branchTree.test.ts: all assertions passed");
