// 分支侧栏「当前分支」高亮层。
//
// 选中底色不再由行自己画，而是列表容器里单独的一层（App.vue 的 .branch-indicator）：
// 只有这一层移动，文字与徽章原地不动。行一旦自己也画底色，滑动就会变成「两团色块交叉淡入」。
//
// 四条落地规则（对应 v4 视觉稿的动效要求）：
// 1. 鼠标点出来、且 checkout 真的成功：从旧位置滑到新位置（时长与曲线见 style.css 的 `.branch-indicator`）。
// 2. 键盘 / 程序改状态（命令面板、工作流步骤、打开仓库）：直接落位 —— 屏幕上没有「手」，
//    滑动只是延迟，还会让读者以为是自己点的那一下生效了。
// 3. 折叠 / 展开：行位在 170ms 里一直动，跟着量但不滑；被折叠容器裁住的行（还在 overflow:hidden 里）
//    整层先藏起来，否则会留下一块悬在动画区域上的幽灵底色。
// 4. 行根本不渲染（被搜索滤掉 / 所属组收起 / 侧栏折叠）：藏，并把旧坐标忘掉。
import { onBeforeUnmount, ref } from "vue";

/** 当前分支行：BranchTree 的叶子在 current 时打这个属性 */
const CURRENT_ROW = "[data-branch-current]";
/** 折叠过渡期间的外层（Vue 的 <Transition name="collapse">）：它的 overflow:hidden 会裁掉行 */
const COLLAPSING = ".collapse-enter-active, .collapse-leave-active";
/** 折叠过渡是 --dur-base（170ms），多跟一段再停手，覆盖 Vue 移除过渡类的那一帧 */
const TRACK_MS = 240;

export function useBranchHighlight() {
  /** 列表容器（绝对定位的基准，也是量 y 的原点） */
  const root = ref<HTMLElement | null>(null);
  /** 高亮层的纵向偏移（相对列表容器顶边） */
  const y = ref(0);
  /** 当前是否有一行值得高亮 */
  const shown = ref(false);
  /** 这一帧是否允许滑动（只有「上一帧有位置」时才有起点可滑） */
  const sliding = ref(false);

  let lastY: number | undefined;
  /** 鼠标点出来的那次切换，等数据到齐后允许滑一次 */
  let motion = false;
  /** 指针点出来的切换还在飞：这期间落位一律跳过（见 holdSlide） */
  let held = false;
  let raf = 0;
  let until = 0;

  /** 藏起来并忘掉旧位置：下次落位是「跳」，不会从一个已经不对的坐标滑过来 */
  function hide() {
    shown.value = false;
    sliding.value = false;
    lastY = undefined;
    // 许可跟着坐标一起作废：换仓库 / 行不渲染之后不该留下一次「等着滑」的许可
    motion = false;
  }

  /**
   * 量一次当前分支行的位置并落位。
   * @param withMotion 允许这一帧滑动（无起点时自动降级为直接落位）
   */
  function place(withMotion = false) {
    // 指针切换还在飞：乐观更新已经把「当前行」标到新行上了，但 checkout 还没成功。
    // 这时候落位等于先替一个可能被回滚的结果落位 —— 而且坐标一旦对上，
    // 成功后的那一次落位就没得滑了（症状：切成功却没有滑动）。
    if (held) return;
    const box = root.value;
    const row = box?.querySelector<HTMLElement>(CURRENT_ROW);
    if (!box || !row || !row.getClientRects().length || row.closest(COLLAPSING)) {
      hide();
      return;
    }
    const top = Math.round(row.getBoundingClientRect().top - box.getBoundingClientRect().top);
    // 位置没变就别动：否则每次刷新都会白改一次 transform，滑动中途还会被重置。
    // 但「许可」要在这里清掉 —— 失败的那次切换走到这里就是「位置没变」，
    // 不清的话它会留给后面某次无关的落位。非许可的调用不动它：那可能是滑动进行中。
    if (shown.value && top === lastY) {
      if (withMotion) sliding.value = false;
      return;
    }
    sliding.value = withMotion && lastY !== undefined;
    y.value = top;
    shown.value = true;
    lastY = top;
  }

  /** 数据刷新后的落位：消费一次「鼠标切换」的滑动许可 */
  function placeAfterChange() {
    const withMotion = motion;
    motion = false;
    place(withMotion);
  }

  /**
   * 指针点出来的切换：先按住，等 checkout 的结论。
   * 不按住的话，期间的任何一次刷新（窗口重新获得焦点的静默刷新、别的操作的 refresh）
   * 都会把高亮层落到乐观更新标出来的新行上 —— 那一次既不该落地，也让成功后没得滑。
   */
  function holdSlide() {
    held = true;
  }

  /** 鼠标点出来的切换：确认 checkout 成功后的那一次落位允许滑动 */
  function armSlide() {
    held = false;
    motion = true;
  }

  /** 折叠 / 展开期间持续跟量（不滑）—— 行位在过渡里一直在动 */
  function track(ms = TRACK_MS) {
    until = performance.now() + ms;
    if (raf) return;
    const step = () => {
      place();
      raf = performance.now() < until ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  }

  /** 换仓库：旧坐标属于另一个仓库，必须忘掉 */
  function forget() {
    hide();
  }

  onBeforeUnmount(() => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  });

  /** checkout 失败（已回滚）：解除按住，并且不留许可 —— 不能留给后面某次无关的落位 */
  function releaseSlide() {
    held = false;
    motion = false;
  }

  return {
    root,
    y,
    shown,
    sliding,
    place,
    placeAfterChange,
    armSlide,
    holdSlide,
    releaseSlide,
    track,
    forget,
  };
}
