// 手写「按住拖到某处松手」的指针拖拽（分组下拉成员 / 管理弹窗成员共用）。
//
// 为什么不用 HTML5 DnD：WebView2 里不可靠。
// 为什么不用 Sortable：这两处没有排序语义，只是「挪到某个分组」。
//
// 落点判定交给调用方注入 —— 标签栏那边的落点用元素矩形而不是 elementFromPoint，
// 因为下拉浮层底下压着一层 fixed inset-0 的背板（负责接住「点外面关闭」），
// elementFromPoint 只会拿到背板；管理弹窗里没有竞争元素，直接命中检测即可。
import { reactive } from "vue";

export interface ItemDragState {
  on: boolean;
  active: boolean;
  path: string;
  name: string;
  from: string;
  x: number;
  y: number;
  target: string | null;
}

export function useItemDrag(opts: {
  /** 拖起时用来记下「原本在哪个分组」，只用于显示 */
  originOf?: (path: string) => string;
}) {
  const itemDrag = reactive<ItemDragState>({
    on: false,
    active: false,
    path: "",
    name: "",
    from: "",
    x: 0,
    y: 0,
    target: null,
  });

  // 松手后浏览器还会补一个 click：拖完不该顺手把仓库切走
  let justEnded = false;
  const itemDragged = () => justEnded;

  function startItemDrag(
    e: MouseEvent,
    path: string,
    name: string,
    hit: (x: number, y: number) => string | null,
    commit: (path: string, target: string | null) => void,
  ) {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const s = itemDrag;
    s.on = true;
    s.active = false;
    s.path = path;
    s.name = name;
    s.x = x0;
    s.y = y0;
    s.target = null;
    s.from = opts.originOf?.(path) ?? "";

    const onMove = (ev: MouseEvent) => {
      // 先要求真的移动了才算拖拽，否则手一抖「点击打开」就变成「拖拽」
      if (!s.active) {
        if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 5) return;
        s.active = true;
      }
      // 拖拽期间别顺手把行里的文字选中
      ev.preventDefault();
      s.x = ev.clientX;
      s.y = ev.clientY;
      s.target = hit(ev.clientX, ev.clientY);
    };
    const onUp = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      s.on = false;
      if (!s.active) return;
      justEnded = true;
      setTimeout(() => (justEnded = false), 0);
      commit(path, hit(ev.clientX, ev.clientY));
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  return { itemDrag, itemDragged, startItemDrag };
}
