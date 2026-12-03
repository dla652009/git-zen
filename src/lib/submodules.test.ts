// submodules.ts 自检：node --experimental-strip-types src/lib/submodules.test.ts
//
// 守的是展示层最容易撒谎的三件事：
// 1. 状态文案/徽标与后端分类一一对应，未知值不能误报成危险。
// 2. 当前/父仓库记录两个短 hash 不能混；取不到记录值时明确写「未记录」。
// 3. 路径含空格、嵌套层级、全 0 hash 都不能把行模型弄坏。
import assert from "node:assert";
import {
  SUBMODULE_STATE_BADGE,
  SUBMODULE_STATE_DESC,
  SUBMODULE_STATE_LABEL,
  shortHash,
  toState,
  toSubmoduleRows,
} from "./submodules.ts";
import type { SubmoduleEntry } from "../gitApi.ts";

const HASH = "456a9fd3ca706b0c96d39d2760a2e024c72b1f00";
const OTHER = "a1b0db2395c14eff4b32760facc6434ccfe4c816";

const entry = (over: Partial<SubmoduleEntry> = {}): SubmoduleEntry => ({
  path: "sub",
  head: HASH,
  recorded: OTHER,
  status: "clean",
  depth: 0,
  ...over,
});

// ---- 状态映射 ----

for (const state of [
  "uninitialized",
  "clean",
  "drift",
  "dirty",
  "conflict",
  "missing",
] as const) {
  assert.equal(toState(state), state, `${state} 原样保留`);
  assert.ok(SUBMODULE_STATE_LABEL[state], `${state} 有中文标签`);
  assert.ok(SUBMODULE_STATE_DESC[state], `${state} 有说明`);
}
assert.equal(toState("nonsense"), "clean", "未知状态不误报危险");

assert.equal(SUBMODULE_STATE_BADGE.conflict, "danger");
assert.equal(SUBMODULE_STATE_BADGE.missing, "danger");
assert.equal(SUBMODULE_STATE_BADGE.drift, "warning");
assert.equal(SUBMODULE_STATE_BADGE.dirty, "warning");
assert.equal(SUBMODULE_STATE_BADGE.clean, "muted");
assert.equal(SUBMODULE_STATE_BADGE.uninitialized, "muted");

// ---- 短 hash ----

assert.equal(shortHash(HASH), "456a9fd");
assert.equal(shortHash(""), "—", "空串不显示空白");
assert.equal(shortHash("0".repeat(40)), "—", "全 0 不是真实提交");
assert.equal(shortHash(`  ${HASH}  `), "456a9fd", "容忍首尾空白");

// ---- 行模型 ----

const rows = toSubmoduleRows([
  entry({ path: "my lib", head: HASH, recorded: OTHER }),
  entry({
    path: "mid/inner",
    head: OTHER,
    recorded: "",
    status: "uninitialized",
    depth: 1,
  }),
  entry({
    path: "gone",
    head: "f".repeat(40),
    recorded: "0".repeat(40),
    status: "missing",
  }),
  entry({ path: "conflicted", status: "conflict" }),
  entry({ path: "dirty", status: "dirty" }),
  entry({ path: "drift", head: HASH, recorded: OTHER, status: "drift" }),
  entry({ path: "unknown", status: "something-new" }),
]);

assert.equal(rows[0]!.name, "my lib", "路径空格不被截断");
assert.equal(rows[0]!.shortHead, "456a9fd");
assert.equal(rows[0]!.shortRecorded, "a1b0db2", "父仓库记录与当前值分开显示");
assert.equal(rows[0]!.label, "已同步");
assert.ok(rows[0]!.title.includes("当前 456a9fd"), "title 带当前提交");
assert.ok(rows[0]!.title.includes("父仓库记录 a1b0db2"), "title 带记录提交");
assert.ok(!rows[0]!.title.includes("嵌套层级"), "顶层不额外标层级");

assert.equal(rows[1]!.name, "inner", "嵌套行末段是子模块名");
assert.equal(rows[1]!.depth, 1);
assert.equal(rows[1]!.shortRecorded, "未记录", "取不到记录值要明说");
assert.equal(rows[1]!.label, "未初始化");
assert.ok(rows[1]!.title.includes("嵌套层级 1"));

assert.equal(rows[2]!.shortRecorded, "—", "全 0 记录值不是真 hash");
assert.equal(rows[2]!.badge, "danger");

assert.equal(rows[3]!.badge, "danger", "冲突是危险状态");
assert.equal(rows[4]!.label, "有本地改动");
assert.equal(rows[5]!.label, "提交不一致");
assert.equal(rows[6]!.state, "clean", "未知状态按无异常展示");

assert.deepEqual(
  toSubmoduleRows([]),
  [],
  "空列表不崩",
);
