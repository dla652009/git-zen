// 变更列表拖拽的纯判定：何时算「开始拖」、指针落在哪个区。
//
// 不用 HTML5 DnD（WebView2 里不可靠，见 NOTES），所以坐标判定必须自己写；
// 抽成纯函数是为了能脱离 DOM 自检。

export type ChangeSection = "staged" | "unstaged";

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 移动超过阈值才算拖拽，避免单击时的 1–2px 抖动抢走 click */
export const DRAG_THRESHOLD = 5;

export function dragActivated(
  startX: number,
  startY: number,
  x: number,
  y: number,
  threshold = DRAG_THRESHOLD,
): boolean {
  const dx = x - startX;
  const dy = y - startY;
  return dx * dx + dy * dy >= threshold * threshold;
}

export function pointInRect(x: number, y: number, r: RectLike): boolean {
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

/**
 * 指针落在哪个投放区。边界算命中（列表最后一行的下沿也能放）；
 * 两个区不重叠，理论上只会命中一个，按固定顺序取第一个。
 */
export function hitTestSection(
  x: number,
  y: number,
  zones: { staged: RectLike | null; unstaged: RectLike | null },
): ChangeSection | null {
  if (zones.staged && pointInRect(x, y, zones.staged)) return "staged";
  if (zones.unstaged && pointInRect(x, y, zones.unstaged)) return "unstaged";
  return null;
}

/** 只有「拖到另一个区」才有意义；拖回原区 = 取消 */
export function canDrop(source: ChangeSection, target: ChangeSection | null): boolean {
  return target !== null && target !== source;
}
