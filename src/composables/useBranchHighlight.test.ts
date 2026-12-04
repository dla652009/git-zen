// useBranchHighlight 自检：node --experimental-strip-types src/composables/useBranchHighlight.test.ts
//
// 只测「会滑错、且错了不报」的状态机：什么时候落地、什么时候滑、许可有没有留下。
// 位置只用到 getBoundingClientRect / getClientRects / closest 三样，所以拿桩元素顶就行 ——
// 不需要浏览器，也不需要 jsdom。
//
// 钉的是三条：
//   · 鼠标切换被接受的那一刻就滑（和乐观加粗同一轮 DOM），不用等 checkout / refresh；
//   · checkout 还在飞时，陈旧刷新（窗口重新获得焦点的静默刷新）不能把高亮拉回旧行；
//   · 失败 / 换仓库 / 行不渲染之后，不许留下一次「等着下次落位就滑」的许可。
import assert from "node:assert";
import { useBranchHighlight } from "./useBranchHighlight.ts";

/** 一个「分支行 / 置顶胶囊」桩：top 是它在列表容器里的纵向位置，其余几何固定 */
function rowOf(top: number, rects = 1, collapsing = false, chip = false) {
  return {
    getClientRects: () => ({ length: rects }) as unknown as DOMRectList,
    getBoundingClientRect: () =>
      ({ top, left: chip ? 40 : 8, width: chip ? 72 : 300, height: chip ? 22 : 29 }) as DOMRect,
    closest: () => (collapsing ? {} : null),
    hasAttribute: (name: string) => chip && name === "data-branch-chip",
  };
}

let row = rowOf(100);
const box = {
  getBoundingClientRect: () => ({ top: 0, left: 0, width: 316, height: 600 }) as DOMRect,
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

// 2. 没有 beginSlide 的落位（键盘 / 工作流 / 打开仓库 / 取消确认）：跟量但不滑
row = rowOf(200);
hl.placeAfterChange();
assert.equal(hl.y.value, 200);
assert.equal(hl.sliding.value, false, "程序改状态要直接落位");

// 3. 指针切换：确认被接受后立刻滑 —— 这里没有解析任何 checkout promise
hl.beginSlide(); // 用户点了分支（脏改动确认框已通过），checkout 仍在 pending
row = rowOf(300); // 乐观更新把当前行标到新行
hl.placeAfterChange(); // 同一轮 DOM 更新后量位置
assert.equal(hl.y.value, 300, "接受的那一刻就落到新行，不等 checkout");
assert.equal(hl.sliding.value, true, "无需解析 checkout promise 就开始动效");

// 4. pending 期间的陈旧刷新（git 里还是旧分支）：不能把高亮拉回去
row = rowOf(200);
hl.placeAfterChange(); // 窗口重新获得焦点的静默刷新
assert.equal(hl.y.value, 300, "checkout 没回来之前，刷新不许提前改位置");
assert.equal(hl.sliding.value, true, "也不许中途取消这一次滑动");

// 5. 成功结算：最终刷新落在同一位置，不产生第二次滑动
hl.endSlide(true); // await api.checkout 成功之后的 finally
row = rowOf(300);
hl.placeAfterChange(); // run() 的最终 refresh
assert.equal(hl.y.value, 300, "成功后仍是新行");
assert.equal(hl.sliding.value, true, "滑动状态没有被额外改写（同位置是空操作）");
row = rowOf(350);
hl.placeAfterChange(); // 之后一次无关的程序落位
assert.equal(hl.sliding.value, false, "结算后没有留下滑动许可");

// 6. 失败回滚：直接落回旧行，不二次滑动，也不留许可
hl.beginSlide();
row = rowOf(450);
hl.placeAfterChange();
assert.equal(hl.y.value, 450);
hl.endSlide(); // checkout 抛错，catch 已回滚当前分支
row = rowOf(350);
hl.placeAfterChange(); // run() 的失败后刷新
assert.equal(hl.y.value, 350, "失败后回滚到旧行");
assert.equal(hl.sliding.value, false, "回滚是瞬时的，不播第二次滑动");
row = rowOf(360);
hl.placeAfterChange();
assert.equal(hl.sliding.value, false, "失败的切换不能在后面某次落位里偷偷滑一下");

// 7. 换仓库：许可跟着旧坐标一起作废（新的第一次落位是跳，不是滑）
hl.beginSlide();
hl.forget();
row = rowOf(500);
hl.placeAfterChange();
assert.equal(hl.shown.value, true);
assert.equal(hl.y.value, 500);
assert.equal(hl.sliding.value, false, "换仓库后第一次落位不滑");

// 8. pending 中行被搜索 / 折叠滤掉：仍然要藏，不能留一块幽灵底色
hl.beginSlide();
row = rowOf(500, 0);
hl.placeAfterChange();
assert.equal(hl.shown.value, false, "行不在了就藏起来（pending 也不例外）");
row = rowOf(600);
hl.placeAfterChange();
assert.equal(hl.y.value, 600);
assert.equal(hl.sliding.value, false, "重新出现时没有起点可滑");

// 9. 远程独有分支（目标本地行要等 checkout 后才出现）：切换期间原地保留，成功后补一次滑动
hl.beginSlide(true); // deferred：此刻 DOM 里没有当前行
row = rowOf(700, 0);
hl.placeAfterChange();
assert.equal(hl.shown.value, true, "目标行还不存在时不要把高亮藏掉");
assert.equal(hl.y.value, 600, "先停在原处，别凭空消失");
row = rowOf(600);
hl.placeAfterChange(); // pending 期间的陈旧刷新（旧行还在）
assert.equal(hl.y.value, 600, "延迟滑动期间同样不许落位");
hl.endSlide(true); // checkout 成功，新建的本地行出现
row = rowOf(700);
hl.placeAfterChange(); // run() 的最终刷新
assert.equal(hl.y.value, 700, "成功后落到新的本地行");
assert.equal(hl.sliding.value, true, "并且补上这一次滑动");

// 10. 延迟滑动失败：原地不动，也不留许可
hl.beginSlide(true);
row = rowOf(700, 0);
hl.placeAfterChange();
hl.endSlide(false);
row = rowOf(700);
hl.placeAfterChange();
assert.equal(hl.y.value, 700, "失败后高亮留在原处");
row = rowOf(710);
hl.placeAfterChange();
assert.equal(hl.sliding.value, false, "延迟滑动的失败不留许可");

// 11. 锚点换成置顶胶囊：横向偏移与尺寸一起跟过去（高亮层不是整行）
hl.beginSlide();
row = rowOf(740, 1, false, true);
hl.placeAfterChange();
assert.equal(hl.x.value, 40, "胶囊的横向位置");
assert.equal(hl.y.value, 740);
assert.equal(hl.w.value, 72, "宽度量胶囊本身");
assert.equal(hl.h.value, 22, "高度量胶囊本身");
assert.equal(hl.chipAnchor.value, true, "胶囊锚点要用全圆角");
assert.equal(hl.sliding.value, true, "从树行滑到胶囊也是一次滑动");

console.log("useBranchHighlight: 全部断言通过");
