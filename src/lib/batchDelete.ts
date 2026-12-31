// 批量删除分支的纯逻辑与状态类型（不碰 DOM / Tauri，供对话框与 App.vue 共用）。

import { metadataOf, type AliasMap } from "./branchAliases.ts";

export type BatchDeleteKind = "local" | "remote";

export function snapshotBatchDeleteAliases(aliases: AliasMap): AliasMap {
  return { ...aliases };
}

export function batchDeleteAlias(aliases: AliasMap, kind: BatchDeleteKind, name: string): string {
  return kind === "local" ? metadataOf(aliases, name) : "";
}

export interface BatchDeleteLocalTarget {
  name: string;
  merged: boolean;
}

export interface BatchDeleteRemoteTarget {
  /** 列表展示名，如 origin/feature/x */
  full: string;
  remote: string;
  short: string;
}

export interface BatchDeleteRequest {
  /** 是否勾选「同时删除未合并分支 (-D)」 */
  force: boolean;
  local: BatchDeleteLocalTarget[];
  remote: BatchDeleteRemoteTarget[];
}

export interface BatchDeleteResultRow {
  id: string;
  kind: BatchDeleteKind;
  /** 本地分支名 / 远程 full 名 */
  name: string;
  ok: boolean;
  /** 失败原因（已 humanize） */
  error?: string;
  /** 仅本地有意义：快照时是否已合并（重试时决定能否带 -D） */
  merged: boolean;
}

export type BatchDeletePendingItem = Pick<BatchDeleteResultRow, "id" | "kind" | "name">;

export interface BatchDeleteProgress {
  done: number;
  total: number;
  pending: BatchDeletePendingItem[];
}

export type BatchDeletePhase = "select" | "running" | "result";

export interface BatchDeleteSession {
  id: number;
  /** 打开对话框时的仓库快照：执行与清理都只作用于它，切库不串台 */
  path: string;
  /** 置顶/备注存储 key（pinKey 快照） */
  key: string;
  /** 独立的别名仓库键快照 */
  aliasKey: string;
  /** 只用于展示；本机存储清理和重试都不改变这份快照。 */
  aliases: AliasMap;
  repoName: string;
  localNames: string[];
  remoteNames: string[];
  currentBranch: string;
  /** 被其他 worktree 占用的本地分支 → 占用它的工作树路径 */
  ownedElsewhere: Record<string, string>;
  merged: string[];
  mergedLoaded: boolean;
  initialTab: BatchDeleteKind;
  phase: BatchDeletePhase;
  progress: BatchDeleteProgress | null;
  results: BatchDeleteResultRow[];
  failed: BatchDeleteResultRow[];
}

/** 从远程跟踪短名（如 origin/feature/x）拆出 remote 与远端分支名 */
export function splitRemoteBranch(full: string): { remote: string; short: string } | null {
  const i = full.indexOf("/");
  if (i <= 0 || i === full.length - 1) return null;
  const remote = full.slice(0, i);
  const short = full.slice(i + 1);
  if (!remote || !short || short.startsWith("/")) return null;
  return { remote, short };
}

/** 远程受保护名单：main / master / release/* 禁止批量删除 */
export function isProtectedRemoteBranch(short: string): boolean {
  return short === "main" || short === "master" || short.startsWith("release/");
}

export function batchDeleteItemId(kind: BatchDeleteKind, name: string): string {
  return `${kind}:${name}`;
}

/** 同名的本地分支是否存在（远程行标注「本地分支保留」用） */
export function hasLocalBranch(localNames: readonly string[], remoteShort: string): boolean {
  return localNames.includes(remoteShort);
}
