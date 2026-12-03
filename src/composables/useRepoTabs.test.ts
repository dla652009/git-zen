// useRepoTabs 自检：node --experimental-strip-types src/composables/useRepoTabs.test.ts
//
// 只测「会算错且错了不报」的部分 —— reactive 接线本身由 vue-tsc 与实机负责。
// 重点是 visibleBarOrder 的「隐藏分组恢复原位」算法：它曾经算错过一次
// （隐藏 G2、把 R1 拖到最前，恢复后 G2 跑到 R1 后面），这类错误界面上只是「位置怪」，
// 不会抛异常，只能靠断言钉住。
//
// node 里没有 localStorage：safeJson 用可选链容忍缺失，写入口在这里用一个内存桩顶上。
import assert from "node:assert";
import { ref, nextTick } from "vue";

// 必须在 import 组合式函数**之前**装好桩：模块顶层会读 gz.repos / gz.groups
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
} as unknown as Storage;

const { useRepoTabs } = await import("./useRepoTabs.ts");

const repo = ref("");
const t = useRepoTabs({ repo });

// ---- 基本增删 ----
t.addRepo("C:/w/a");
t.addRepo("C:/w/a"); // 重复加入不应产生第二条
assert.equal(t.repos.value.length, 1, "重复 addRepo 要幂等");
assert.equal(t.repos.value[0]!.name, "a", "名字取末段");

t.addRepo("C:/w/b");
assert.equal(t.repos.value.length, 2);

// ---- 分组：建 / 归组 / 移出 ----
assert.equal(t.createGroup("g1"), true);
assert.equal(t.createGroup("g1"), false, "重名要拒绝");
t.addMember("g1", "C:/w/a");
assert.equal(t.repoByPath.value.get("C:/w/a")!.group, "g1");

t.removeMember("C:/w/a");
assert.equal(t.repoByPath.value.get("C:/w/a")!.group, undefined, "移出后回到未分组");

// ---- 标签栏自愈：分组条目与仓库条目都要在 ----
t.addMember("g1", "C:/w/a");
await nextTick(); // 让 deep watcher 跑一次，等同真实使用路径
const kinds = t.barOrder.value.map((e) => (e.kind === "group" ? `g:${e.name}` : `r:${e.path}`));
assert.ok(kinds.includes("g:g1"), "分组要出现在标签栏");
assert.ok(!kinds.includes("r:C:/w/a"), "已归组的仓库不该再占标签栏");

// ---- 隐藏分组的恢复原位（曾经算错的那条）----
// 场景：G1、R_b、G2 三个条目；隐藏 G2 后把 R_b 拖到最前，恢复 G2 应该回到
// 「按 groupList 顺序排在它前面的最后一个可见分组之后」，也就是 G1 之后，而不是末尾。
t.createGroup("g2");
await nextTick(); // 让 deep watcher 跑一次，等同真实使用路径
t.visibleBarOrder.value = [
  { kind: "group", name: "g1" },
  { kind: "repo", path: "C:/w/b" },
  { kind: "group", name: "g2" },
];
assert.equal(t.visibleBarOrder.value.length, 3, "先摆好三格");

t.toggleGroupHidden("g2");
assert.equal(t.visibleBarOrder.value.length, 2, "隐藏后渲染列表少一格");
assert.ok(
  t.barOrder.value.some((e) => e.kind === "group" && e.name === "g2"),
  "隐藏的分组仍留在 barOrder 里（位置靠用户拖动，删掉就猜不回来了）",
);

// 用户把 G1 留在最前、R_b 排在后面拖动（此时渲染列表里只有 G1 和 R_b）
// 关键：R_b 在 G1 **之后**，这样「按 groupList 顺序插入」和「追加到末尾」才会给出不同结果 ——
// 如果只在末尾追加，G2 会跑到 R_b 后面，这正是之前那个 bug 的形态。
t.visibleBarOrder.value = [
  { kind: "group", name: "g1" },
  { kind: "repo", path: "C:/w/b" },
];

t.toggleGroupHidden("g2"); // 恢复
const order = t.visibleBarOrder.value.map((e) =>
  e.kind === "group" ? `g:${e.name}` : `r:${e.path}`,
);
assert.ok(order.includes("g:g2"), "恢复后要回到渲染列表");
const g1At = order.indexOf("g:g1");
const g2At = order.indexOf("g:g2");
const rbAt = order.indexOf("r:C:/w/b");
assert.ok(g2At > g1At, `g2 应排在 g1 之后，实际：${order.join(" → ")}`);
assert.ok(
  g2At < rbAt,
  `g2 要按 groupList 顺序插回 g1 之后、而不是被追加到末尾（R_b 之前），实际：${order.join(" → ")}`,
);

// ---- 删除分组：成员回到标签栏、隐藏标记一起清掉 ----
t.addMember("g2", "C:/w/b");
t.deleteGroup("g2");
assert.ok(!t.groupList.value.includes("g2"), "分组名要删掉");
assert.equal(t.repoByPath.value.get("C:/w/b")!.group, undefined, "成员要回到未分组");
await nextTick();
await nextTick(); // 让 deep watcher 跑一次，等同真实使用路径
assert.ok(
  t.barOrder.value.some((e) => e.kind === "repo" && e.path === "C:/w/b"),
  "回到标签栏的仓库要重新出现在 barOrder",
);

// ---- 重命名：成员与隐藏标记都要跟着走 ----
t.createGroup("old");
t.addMember("old", "C:/w/a");
t.toggleGroupHidden("old");
assert.equal(t.renameGroup("old", "new"), true);
assert.equal(t.repoByPath.value.get("C:/w/a")!.group, "new", "成员跟着改名");
assert.ok(t.hiddenGroups.value.has("new"), "隐藏标记跟着改名（否则一改就突然现身）");
assert.ok(!t.hiddenGroups.value.has("old"));

console.log("useRepoTabs.test.ts: all assertions passed");
