// lineStage.ts 自检：node --experimental-strip-types src/lib/lineStage.test.ts
import assert from "node:assert";
import { patchLines } from "./patch.ts";
import {
  buildStageHunks,
  emptyState,
  isRowSelected,
  setHunkSelected,
  summarize,
  toRequest,
  toggleLine,
  type StageHunk,
} from "./lineStage.ts";

const DIFF = `diff --git a/f.txt b/f.txt
index 1..2 100644
--- a/f.txt
+++ b/f.txt
@@ -1,4 +1,5 @@
 a
-b
+B
+C
 d
@@ -10,3 +11,3 @@ fn tail
 x
-y
+Y
 z
`;

const lines = patchLines(DIFF);
// 与 DiffViewer 相同：只有标准 unified hunk 标题才算块
let ordinal = 0;
const ordinals = new Map<number, number>();
lines.forEach((l, i) => {
  if (/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(l.text)) ordinals.set(i, ordinal++);
});
const hunks = buildStageHunks(lines, (i) => ordinals.get(i));

// ---- 块内行下标必须与后端 split_hunks 的 body 下标对齐 ----

assert.equal(hunks.length, 2, "两个 hunk");
const [h0, h1] = hunks as [StageHunk, StageHunk];
assert.deepEqual(
  h0.rows.map((r) => [r.index, r.kind]),
  [
    [0, "ctx"],
    [1, "del"],
    [2, "add"],
    [3, "add"],
    [4, "ctx"],
  ],
  "第一块的行分类与下标",
);
assert.equal(h0.rows[1]!.oldLine, 2, "删除行带旧行号");
assert.equal(h0.rows[2]!.newLine, 2, "新增行带新行号");
assert.equal(h0.headerIndex, 4, "标题行下标");
assert.equal(h1.ordinal, 1);
assert.equal(h1.rows.length, 4, "第二块 body 行数（两块上下文 + 一删一增）");

// ---- 单击切换 ----

let st = emptyState();
st = toggleLine(st, h0, 1, false); // 选删除行
assert.equal(isRowSelected(st, 0, 1), true);
assert.deepEqual(summarize(hunks, st.sel), { adds: 0, dels: 1, total: 1 }, "只选删除行");
st = toggleLine(st, h0, 1, false);
assert.equal(isRowSelected(st, 0, 1), false, "再点取消");
assert.deepEqual(toRequest(hunks, st.sel), [], "空选择不产生请求");

// ---- Shift 连选：范围内可选中行一起选中，跳过上下文行 ----

st = toggleLine(emptyState(), h0, 1, false); // 锚点 = 删除行
st = toggleLine(st, h0, 3, true); // Shift 点到最后一个新增行
assert.deepEqual([...st.sel.get(0)!].sort(), [1, 2, 3], "区间内删除/新增都选中，上下文不动");
assert.deepEqual(summarize(hunks, st.sel), { adds: 2, dels: 1, total: 3 });
st = toggleLine(st, h0, 3, true); // 再 Shift 点同一行：整段取消
assert.deepEqual([...st.sel.get(0)!], [], "区间统一取消");
assert.deepEqual(toRequest(hunks, st.sel), [], "取消后无请求");

// ---- 跨 hunk 互不影响 ----

st = toggleLine(emptyState(), h0, 2, false);
st = toggleLine(st, h1, 1, true); // 第一个块里有锚点，但 h1 没有 → 只切换自己
assert.deepEqual([...st.sel.get(0)!], [2], "块 0 不受影响");
assert.deepEqual([...st.sel.get(1)!], [1], "块 1 只选中自己");

// ---- 全选 / 清空一块 ----

st = setHunkSelected(emptyState(), h1, true);
assert.deepEqual([...st.sel.get(1)!].sort(), [1, 2], "全选只选新增/删除行");
assert.deepEqual(toRequest(hunks, st.sel), [{ hunk: 1, rows: [1, 2] }]);
st = setHunkSelected(st, h1, false);
assert.deepEqual(toRequest(hunks, st.sel), [], "清空后无请求");

// ---- 请求按块顺序、行下标升序，且只含可选中行 ----

st = toggleLine(emptyState(), h1, 2, false);
st = toggleLine(st, h0, 3, false);
st = toggleLine(st, h0, 1, true); // Shift 从 3 连到 1
assert.deepEqual(toRequest(hunks, st.sel), [
  { hunk: 0, rows: [1, 2, 3] },
  { hunk: 1, rows: [2] },
]);

// ---- 文件末尾的「无换行」标记行：占下标但不可选 ----

const tailDiff = `diff --git a/t.txt b/t.txt
--- a/t.txt
+++ b/t.txt
@@ -1,2 +1,2 @@
 a
-b
\\ No newline at end of file
+B
`;
const tailLines = patchLines(tailDiff);
const tailHunk = buildStageHunks(tailLines, (i) => (i === 3 ? 0 : undefined))[0]!;
assert.deepEqual(
  tailHunk.rows.map((r) => [r.index, r.kind]),
  [
    [0, "ctx"],
    [1, "del"],
    [2, "meta"],
    [3, "add"],
  ],
  "标记行占一个下标，确保与 Rust 的 body 下标一致",
);
st = toggleLine(emptyState(), tailHunk, 2, false);
assert.equal(isRowSelected(st, 0, 2), false, "标记行不可选");
st = toggleLine(st, tailHunk, 1, false);
assert.deepEqual(toRequest([tailHunk], st.sel), [{ hunk: 0, rows: [1] }]);

// ---- 尾部空串（split("\n") 产物）不进 body ----

const plain = `diff --git a/f.txt b/f.txt
@@ -1 +1 @@
-a
+b
`;
const pHunk = buildStageHunks(patchLines(plain), (i) => (i === 1 ? 0 : undefined))[0]!;
assert.equal(pHunk.rows.length, 2, "末尾空行不应算进块内");

console.log("lineStage.test.ts 通过");
