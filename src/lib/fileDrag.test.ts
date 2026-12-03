// fileDrag.ts 自检：node --experimental-strip-types src/lib/fileDrag.test.ts
import assert from "node:assert";
import {
  canDrop,
  dragActivated,
  hitTestSection,
  pointInRect,
  type RectLike,
} from "./fileDrag.ts";

// ---- 拖拽阈值 ----

assert.equal(dragActivated(10, 10, 10, 10), false, "原地按下不算拖拽");
assert.equal(dragActivated(10, 10, 12, 10), false, "2px 抖动不算");
assert.equal(dragActivated(10, 10, 14, 10), false, "4px < 5px 阈值");
assert.equal(dragActivated(10, 10, 15, 10), true, "恰好 5px 算开始拖");
assert.equal(dragActivated(10, 10, 13, 14), true, "斜向 5px 也算");
assert.equal(dragActivated(10, 10, 13, 14, 10), false, "阈值可调");

// ---- 命中矩形（边界含）----

const rect: RectLike = { left: 10, top: 20, right: 110, bottom: 220 };
assert.equal(pointInRect(10, 20, rect), true, "左上角命中");
assert.equal(pointInRect(110, 220, rect), true, "右下角命中");
assert.equal(pointInRect(9, 20, rect), false, "左边界外");
assert.equal(pointInRect(10, 219.9, rect), true, "内部");
assert.equal(pointInRect(10, 221, rect), false, "下边界外");

// ---- 投放区判定 ----

const staged: RectLike = { left: 0, top: 0, right: 300, bottom: 100 };
const unstaged: RectLike = { left: 0, top: 120, right: 300, bottom: 500 };

assert.equal(hitTestSection(50, 50, { staged, unstaged }), "staged");
assert.equal(hitTestSection(50, 300, { staged, unstaged }), "unstaged");
assert.equal(hitTestSection(50, 110, { staged, unstaged }), null, "两区之间的空隙不算落点");
assert.equal(hitTestSection(350, 50, { staged, unstaged }), null, "横向超出不算");
assert.equal(hitTestSection(50, 50, { staged: null, unstaged }), null, "区还没渲染出来时不能误判");
assert.equal(
  hitTestSection(50, 50, { staged, unstaged: { ...unstaged, top: 0 } }),
  "staged",
  "极端重叠时按固定顺序取第一个",
);

// ---- 是否允许投放 ----

assert.equal(canDrop("unstaged", "staged"), true, "未暂存 → 已暂存：stage");
assert.equal(canDrop("staged", "unstaged"), true, "已暂存 → 未暂存：unstage");
assert.equal(canDrop("staged", "staged"), false, "拖回原区 = 取消");
assert.equal(canDrop("unstaged", null), false, "没落在任何区 = 取消");

console.log("fileDrag.test.ts 全部通过（阈值 / 命中 / 投放判定）");
