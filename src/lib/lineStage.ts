// 逐行暂存的前端纯逻辑：把当前文件的 diff 行映射成「块内行」，维护选中集合，
// 并转成后端要的 { hunk, rows } 请求。
//
// 行下标必须与 Rust 侧 `split_hunks` 的 hunk body 下标逐一对齐（含 `\ No newline`
// 标记行），否则选中的行和实际暂存的行会错位。补丁文本始终由后端用本次 diff 组装，
// 前端只决定「选哪些行」。

import type { PatchLine } from "./patch";

export type StageRowKind = "ctx" | "add" | "del" | "meta";

export interface StageRow {
  /** 块内行下标（0-based，从 hunk 标题下一行开始，标记行也占一个下标） */
  index: number;
  /** 该行在 section.lines 里的下标 */
  lineIndex: number;
  kind: StageRowKind;
  oldLine?: number;
  newLine?: number;
  text: string;
}

export interface StageHunk {
  ordinal: number;
  /** hunk 标题行在 section.lines 里的下标 */
  headerIndex: number;
  header: string;
  rows: StageRow[];
}

export interface LineStageState {
  /** hunk 序号 → 选中的块内行下标 */
  sel: Map<number, Set<number>>;
  /** hunk 序号 → Shift 连选的锚点行下标 */
  anchors: Map<number, number>;
}

export function emptyState(): LineStageState {
  return { sel: new Map(), anchors: new Map() };
}

export function isSelectable(row: StageRow | undefined): boolean {
  return row?.kind === "add" || row?.kind === "del";
}

function kindOf(text: string): StageRowKind | null {
  if (text.startsWith("+")) return "add";
  if (text.startsWith("-")) return "del";
  if (text.startsWith("\\")) return "meta";
  if (text.startsWith(" ")) return "ctx";
  return null;
}

/**
 * 按 `hunkOrdinalAt`（来自 hunk 标题行下标 → 块序号）切出各块的 body 行。
 * 只认 ` ` / `+` / `-` / `\` 开头的行：遇到空串、下一个 hunk 标题或文件头就收尾，
 * 这样末尾 `split("\n")` 产生的空行不会被算成 body，避免与后端下标错位。
 */
export function buildStageHunks(
  lines: PatchLine[],
  hunkOrdinalAt: (lineIndex: number) => number | undefined,
): StageHunk[] {
  const hunks: StageHunk[] = [];
  let cur: StageHunk | null = null;
  lines.forEach((l, i) => {
    const ordinal = hunkOrdinalAt(i);
    if (ordinal !== undefined) {
      cur = { ordinal, headerIndex: i, header: l.text, rows: [] };
      hunks.push(cur);
      return;
    }
    if (!cur) return;
    const kind = kindOf(l.text);
    if (!kind) {
      cur = null; // 块已结束（尾部空行、下一文件头等）
      return;
    }
    cur.rows.push({
      index: cur.rows.length,
      lineIndex: i,
      kind,
      oldLine: l.oldLine,
      newLine: l.newLine,
      text: l.text,
    });
  });
  return hunks;
}

/** diff 行下标 → 所属块与块内行，供模板按行取选中态 */
export function rowIndexMaps(hunks: StageHunk[]): Map<number, { hunk: StageHunk; row: StageRow }> {
  const m = new Map<number, { hunk: StageHunk; row: StageRow }>();
  for (const h of hunks) for (const r of h.rows) m.set(r.lineIndex, { hunk: h, row: r });
  return m;
}

function copySel(sel: Map<number, Set<number>>): Map<number, Set<number>> {
  const next = new Map<number, Set<number>>();
  for (const [k, v] of sel) next.set(k, new Set(v));
  return next;
}

export function isRowSelected(state: LineStageState, hunk: number, row: number): boolean {
  return state.sel.get(hunk)?.has(row) ?? false;
}

/**
 * 点行切换选中。`shift` 时从锚点连选到当前行（范围内可选中行统一设为「当前行切换后」的值），
 * 否则只切换当前行。锚点只记录单击的位置。
 */
export function toggleLine(
  state: LineStageState,
  hunk: StageHunk,
  rowIndex: number,
  shift: boolean,
): LineStageState {
  const target = hunk.rows.find((r) => r.index === rowIndex);
  if (!isSelectable(target)) return state;

  const sel = copySel(state.sel);
  const anchors = new Map(state.anchors);
  const cur = sel.get(hunk.ordinal) ?? new Set<number>();
  const next = !cur.has(rowIndex);
  const anchor = shift ? state.anchors.get(hunk.ordinal) : undefined;

  if (shift && anchor !== undefined) {
    const lo = Math.min(anchor, rowIndex);
    const hi = Math.max(anchor, rowIndex);
    for (const r of hunk.rows) {
      if (!isSelectable(r) || r.index < lo || r.index > hi) continue;
      if (next) cur.add(r.index);
      else cur.delete(r.index);
    }
  } else {
    if (next) cur.add(rowIndex);
    else cur.delete(rowIndex);
    anchors.set(hunk.ordinal, rowIndex);
  }

  sel.set(hunk.ordinal, cur);
  return { sel, anchors };
}

/** 全选/清空一块里的可选中行 */
export function setHunkSelected(
  state: LineStageState,
  hunk: StageHunk,
  selected: boolean,
): LineStageState {
  const sel = copySel(state.sel);
  const set = new Set<number>();
  if (selected) for (const r of hunk.rows) if (isSelectable(r)) set.add(r.index);
  sel.set(hunk.ordinal, set);
  const anchors = new Map(state.anchors);
  anchors.delete(hunk.ordinal);
  return { sel, anchors };
}

export interface SelectionSummary {
  adds: number;
  dels: number;
  total: number;
}

export function summarize(hunks: StageHunk[], sel: Map<number, Set<number>>): SelectionSummary {
  let adds = 0;
  let dels = 0;
  for (const h of hunks) {
    const set = sel.get(h.ordinal);
    if (!set?.size) continue;
    for (const r of h.rows) {
      if (!set.has(r.index)) continue;
      if (r.kind === "add") adds++;
      else if (r.kind === "del") dels++;
    }
  }
  return { adds, dels, total: adds + dels };
}

/** 转成后端请求：只保留有选中行的块，行下标升序 */
export function toRequest(
  hunks: StageHunk[],
  sel: Map<number, Set<number>>,
): { hunk: number; rows: number[] }[] {
  const out: { hunk: number; rows: number[] }[] = [];
  for (const h of hunks) {
    const set = sel.get(h.ordinal);
    if (!set?.size) continue;
    const rows = h.rows.filter((r) => set.has(r.index) && isSelectable(r)).map((r) => r.index);
    if (rows.length) out.push({ hunk: h.ordinal, rows });
  }
  return out;
}
