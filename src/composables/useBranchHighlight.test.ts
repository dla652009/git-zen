// useBranchHighlight 自检：node --experimental-strip-types src/composables/useBranchHighlight.test.ts
//
// 只测「会滑错、且错了不报」的状态机：什么时候落地、什么时候滑、许可有没有留下。
// 位置只用到 getBoundingClientRect / getClientRects / closest 三样，所以拿桩元素顶就行 ——
// 不需要浏览器，也不需要 jsdom。
//
// 钉的是独立验收抓出来的两条：
//   · checkout 还没成功时，一次刷新（窗口重新获得焦点的静默刷新）不能把高亮层提前落过去；
//   · 失败 / 换仓库之后不许留下一次「等着下次落位就滑」的许可。
import assert from "node:assert";
import { useBranchHighlight } from "./useBranchHighlight.ts";

/** 一个「分支行」桩：top 就是它在列表容器里的纵向位置 */
function rowOf(top: number, rects = 1, collapsing = false) {
  return {
    getClientRects: () => ({ length: rects }) as unknown as DOMRectList,
    getBoundingClientRect: () => ({ top }) as DOMRect,
    closest: () => (collapsing ? {} : null),
  };
}

let row = rowOf(100);
const box = {
  getBoundingClientRect: () => ({ top: 0 }) as DOMRect,
  querySelector: () => row,
};

// onBeforeUnmount 在组件外调用只会发一条 warn，测试里静音
const warn = console.warn;
console.warn = () => {};
const hl = useBranchHighlight();
console.warn = warn;
hl.root.value = box as unknown as HTMLElement;

// 1. 首帧：直接落位，没有起点可滑
hl.placeAfterChange();
assert.equal(hl.y.value, 100, "首帧落到当前分支行");
assert.equal(hl.shown.value, true);
assert.equal(hl.sliding.value, false, "首帧不该滑");

// 2. 没有许可的落位（键盘 / 工作流 / 打开仓库）：跟量但不滑
row = rowOf(200);
hl.placeAfterChange();
assert.equal(hl.y.value, 200);
assert.equal(hl.sliding.value, false, "程序改状态要直接落位");

// 3. 成功路径：先按住 → 乐观更新把行挪到 300 → 一次刷新 → checkout 成功 → 落位滑过去
hl.holdSlide();
row = rowOf(300);
hl.placeAfterChange(); // 期间的静默刷新（窗口重新获得焦点）
assert.equal(hl.y.value, 200, "checkout 没回来之前不许落到新行");
assert.equal(hl.sliding.value, false, "那一次既不该滑");
hl.armSlide(); // await api.checkout 成功之后
hl.placeAfterChange(); // run() 的最终 refresh
assert.equal(hl.y.value, 300, "成功后才落到新行");
assert.equal(hl.sliding.value, true, "并且是滑过去的");

// 4. 失败：解除按住、不留许可 —— 位置没变就不动，之后无关的落位也不许滑
hl.holdSlide();
hl.releaseSlide(); // checkout 抛错，已回滚
hl.placeAfterChange();
assert.equal(hl.y.value, 300, "回滚后位置没变，高亮原地");
row = rowOf(400);
hl.placeAfterChange();
assert.equal(hl.sliding.value, false, "失败的切换不能在后面某次落位里偷偷滑一下");

// 5. 换仓库：许可跟着旧坐标一起作废（新的第一次落位是跳，不是滑）
hl.armSlide();
hl.forget();
row = rowOf(500);
hl.placeAfterChange();
assert.equal(hl.shown.value, true);
assert.equal(hl.y.value, 500);
assert.equal(hl.sliding.value, false, "换仓库后第一次落位不滑");

// 6. 行不渲染（搜索滤掉 / 组收起 / 被折叠容器裁住）：藏起来 + 忘坐标 + 不留许可
hl.armSlide();
row = rowOf(500, 0);
hl.placeAfterChange();
assert.equal(hl.shown.value, false, "没有行就藏起来");
row = rowOf(600);
hl.placeAfterChange();
assert.equal(hl.y.value, 600);
assert.equal(hl.sliding.value, false, "重新出现时没有起点可滑");

console.log("useBranchHighlight: 全部断言通过");
