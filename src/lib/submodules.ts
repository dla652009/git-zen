// 子模块列表的行模型（纯函数，无 Vue 依赖，便于 node 自检）。
//
// 后端只回答「路径 + 当前提交 + 父仓库记录的提交 + 状态 + 层级」，
// 展示用的中文标签、徽标色、title 文案全部收在这里，保证侧栏与将来的其他入口口径一致。
import type { SubmoduleEntry } from "../gitApi";

export type SubmoduleState =
  | "uninitialized"
  | "clean"
  | "drift"
  | "dirty"
  | "conflict"
  | "missing";

export type SubmoduleBadge = "muted" | "default" | "info" | "warning" | "danger";

/** 后端状态串 → 展示状态；未知值按「无异常」处理，避免把新状态误读成危险 */
export function toState(status: string): SubmoduleState {
  switch (status) {
    case "uninitialized":
    case "clean":
    case "drift":
    case "dirty":
    case "conflict":
    case "missing":
      return status;
    default:
      return "clean";
  }
}

export const SUBMODULE_STATE_LABEL: Record<SubmoduleState, string> = {
  uninitialized: "未初始化",
  clean: "已同步",
  drift: "提交不一致",
  dirty: "有本地改动",
  conflict: "冲突",
  missing: "目录缺失",
};

export const SUBMODULE_STATE_DESC: Record<SubmoduleState, string> = {
  uninitialized: "尚未初始化，目录里没有检出内容",
  clean: "检出的提交与父仓库记录一致",
  drift: "检出的提交与父仓库记录不一致",
  dirty: "子模块目录内有未提交的改动",
  conflict: "子模块存在合并冲突",
  missing: "子模块目录不存在（可能被手动删除）",
};

export const SUBMODULE_STATE_BADGE: Record<SubmoduleState, SubmoduleBadge> = {
  uninitialized: "muted",
  clean: "muted",
  drift: "warning",
  dirty: "warning",
  conflict: "danger",
  missing: "danger",
};

export interface SubmoduleRow extends SubmoduleEntry {
  state: SubmoduleState;
  label: string;
  badge: SubmoduleBadge;
  /** 路径末段，窄栏里比完整路径好认 */
  name: string;
  /** 当前提交短 hash；全 0 / 空串显示为 "—" */
  shortHead: string;
  /** 父仓库记录短 hash；取不到时显示 "未记录" */
  shortRecorded: string;
  /** 悬停说明：状态 + 当前/期望提交 + 一句人话 */
  title: string;
}

const ZERO_HASH = /^0*$/;

export function shortHash(hash: string): string {
  const h = hash.trim();
  return !h || ZERO_HASH.test(h) ? "—" : h.slice(0, 7);
}

function tailName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1]! : path;
}

export function toSubmoduleRows(entries: SubmoduleEntry[]): SubmoduleRow[] {
  return entries.map((e) => {
    const state = toState(e.status);
    const label = SUBMODULE_STATE_LABEL[state];
    const shortHead = shortHash(e.head);
    const shortRecorded = e.recorded.trim() ? shortHash(e.recorded) : "未记录";
    const nesting = e.depth > 0 ? `\n嵌套层级 ${e.depth}` : "";
    return {
      ...e,
      state,
      label,
      badge: SUBMODULE_STATE_BADGE[state],
      name: tailName(e.path),
      shortHead,
      shortRecorded,
      title: `${e.path}\n${label} · ${SUBMODULE_STATE_DESC[state]}\n当前 ${shortHead} · 父仓库记录 ${shortRecorded}${nesting}`,
    };
  });
}
