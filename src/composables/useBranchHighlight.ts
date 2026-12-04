// 分支侧栏「当前分支」高亮层。
//
// 选中底色不再由行自己画，而是列表容器里单独的一层（App.vue 的 .branch-indicator）：
// 只有这一层移动，文字与徽章原地不动。行一旦自己也画底色，滑动就会变成「两团色块交叉淡入」。
//
// 四条落地规则（对应 v4 视觉稿的动效要求）：
// 1. 鼠标点出来、切换被接受（脏改动确认已通过）的那一刻就滑：和乐观加粗同一轮 DOM 起步，
//    不等 checkout / refresh。结算前（beginSlide → endSlide）的刷新一律不落位，
//    否则陈旧的仓库状态会把高亮拉回旧行；失败回滚时直接落回，不播第二次滑动。
// 2. 键盘 / 程序改状态（命令面板、工作流步骤、打开仓库）：直接落位 —— 屏幕上没有「手」，
//    滑动只是延迟，还会让读者以为是自己点的那一下生效了。
// 3. 折叠 / 展开：行位在 170ms 里一直动，跟着量但不滑；被折叠容器裁住的行（还在 overflow:hidden 里）
//    整层先藏起来，否则会留下一块悬在动画区域上的幽灵底色。
// 4. 行根本不渲染（被搜索滤掉 / 所属组收起 / 侧栏折叠）：藏，并把旧坐标忘掉。
import { onBeforeUnmount, ref } from "vue";

/** 当前分支锚点：BranchTree 的叶子或置顶胶囊在 current 时打这个属性 */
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
  /** 高亮层的横向偏移与尺寸：树行是整行，置顶胶囊是胶囊本身（形状要跟着走） */
  const x = ref(0);
  const w = ref(0);
  const h = ref(0);
  /** 当前锚点是不是置顶胶囊（决定圆角：胶囊用全圆角） */
  const chipAnchor = ref(false);
  /** 当前是否有一行值得高亮 */
  const shown = ref(false);
  /** 这一帧是否允许滑动（只有「上一帧有位置」时才有起点可滑） */
  const sliding = ref(false);

  let lastY: number | undefined;
  let lastX = 0;
  let lastW = 0;
  let lastH = 0;
  let lastChip = false;
  /** 下一次落位允许滑动：beginSlide 发出，place 消费一次 */
  let motion = false;
  /** 指针切换从「乐观落位」到「结算」之间：这期间的刷新不许改位置（见 place） */
  let pending = false;
  /** 延迟滑动：目标行在切换期间根本不渲染（远程独有分支），成功后由最终刷新再滑 */
  let deferred = false;
  let raf = 0;
  let until = 0;

  /** 藏起来并忘掉旧位置：下次落位是「跳」，不会从一个已经不对的坐标滑过来 */
  function hide() {
    shown.value = false;
    sliding.value = false;
    lastY = undefined;
    lastX = 0;
    lastW = 0;
    lastH = 0;
    lastChip = false;
    // 许可与在飞状态跟着坐标一起作废：换仓库 / 行不渲染之后不该留下一次「等着滑」的许可
    motion = false;
    pending = false;
    deferred = false;
  }

  /**
   * 量一次当前分支行的位置并落位。
   * @param withMotion 允许这一帧滑动（无起点时自动降级为直接落位）
   */
  function place(withMotion = false) {
    const box = root.value;
    const row = box?.querySelector<HTMLElement>(CURRENT_ROW);
    const visible =
      !!box && !!row && row.getClientRects().length > 0 && !row.closest(COLLAPSING);
    // 行不渲染（搜索滤掉 / 组收起 / 被折叠容器裁住）：任何情况下都先藏 ——
    // 包括 pending。一块停在空处的底色比「稍后再落位」更显眼。
    // 例外是延迟滑动：远程独有分支要等 checkout 后在本地组里出现，这期间藏掉会先闪一下、
    // 成功后也没有起点可滑，所以原地保留旧位置，等结算后的刷新再滑过去。
    if (!box || !row || !visible) {
      if (pending && deferred) return;
      hide();
      return;
    }
    // 乐观落位之后、checkout 结算之前：陈旧刷新（git 里还是旧分支）会把这层拉回旧行。
    // 那一下既不该落地，也会让已经开始的滑动抖一下。只剩「行消失时藏」走上面那条。
    if (pending && !withMotion) return;
    // 树行与置顶胶囊都是锚点：树行量到整行，胶囊量到胶囊本身。
    // 高亮层因此要同时跟横向偏移与尺寸，否则从树行滑到胶囊时会顶着一条整行的色块。
    const boxRect = box.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    const top = Math.round(rect.top - boxRect.top);
    const left = Math.round(rect.left - boxRect.left);
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    const chip = row.hasAttribute("data-branch-chip");
    // 位置没变就别动：否则每次刷新都会白改一次 transform，滑动中途还会被重置。
    // 但「许可」要在这里清掉 —— 失败的那次切换走到这里就是「位置没变」，
    // 不清的话它会留给后面某次无关的落位。非许可的调用不动它：那可能是滑动进行中。
    if (
      shown.value &&
      top === lastY &&
      left === lastX &&
      width === lastW &&
      height === lastH &&
      chip === lastChip
    ) {
      if (withMotion) sliding.value = false;
      return;
    }
    sliding.value = withMotion && lastY !== undefined;
    x.value = left;
    y.value = top;
    w.value = width;
    h.value = height;
    chipAnchor.value = chip;
    shown.value = true;
    lastY = top;
    lastX = left;
    lastW = width;
    lastH = height;
    lastChip = chip;
  }

  /** 数据刷新后的落位：消费一次「鼠标切换」的滑动许可 */
  function placeAfterChange() {
    const withMotion = motion;
    motion = false;
    place(withMotion);
  }

  /**
   * 指针点出来的切换被接受（脏改动确认已通过）：从这一轮 DOM 更新开始滑。
   * 不等 checkout —— 乐观更新已经让「当前行」落到新行，高亮必须和加粗同一帧起步；
   * 切换期间锁住落位，陈旧的静默刷新才不会把它拉回去。
   * @param defer 目标行此刻不渲染（远程独有分支要等 checkout 后才在本地组出现）：
   *   先停在原处，成功后由最终刷新落位并滑一次。
   */
  function beginSlide(defer = false) {
    pending = true;
    deferred = defer;
    motion = !defer;
  }

  /**
   * checkout 结算：解除锁定。
   * @param succeeded 成功且是延迟滑动时才补一次许可（让最终 refresh 从旧位置滑到新行）；
   *   立即滑动在乐观落位时已经把许可用掉，失败则直接落回旧行，都不再滑。
   */
  function endSlide(succeeded = false) {
    pending = false;
    motion = succeeded && deferred;
    deferred = false;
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

  return {
    root,
    x,
    y,
    w,
    h,
    chipAnchor,
    shown,
    sliding,
    place,
    placeAfterChange,
    beginSlide,
    endSlide,
    track,
    forget,
  };
}
