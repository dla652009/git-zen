// 每个仓库最近一次「成功 Fetch」的时间（纯函数，无 Vue 依赖，便于 node 自检）。
//
// 只存内存：这是「本次运行看到的远程状态有多新」，不是跨重启的业务数据。
// 仓库身份用归一化路径（worktree.ts 的 normPath），所以主目录与各 worktree 各记各的，
// 切库/切 worktree 不会串台。
//
// 失败只标 failed，不覆盖 lastSuccessAt —— 用户看到的仍是上一次真正成功的时刻，
// 再配合重试入口，比把时间抹掉更诚实。
import { relFrom } from "./relDate.ts";
import { normPath } from "./worktree.ts";
import { t } from "../i18n/index.ts";

export interface FetchFreshnessState {
  /** 最近一次成功 Fetch 的时刻（epoch ms）；从未成功为 null */
  lastSuccessAt: number | null;
  /** 最近一次 Fetch 是否失败；成功后清除 */
  failed: boolean;
}

export type FetchFreshnessStore = Map<string, FetchFreshnessState>;

export function createFetchFreshnessStore(): FetchFreshnessStore {
  return new Map();
}

function keyOf(repoPath: string): string {
  return normPath(repoPath.trim());
}

function emptyState(): FetchFreshnessState {
  return { lastSuccessAt: null, failed: false };
}

export function recordFetchSuccess(
  store: FetchFreshnessStore,
  repoPath: string,
  now = Date.now(),
): void {
  const key = keyOf(repoPath);
  if (!key) return;
  store.set(key, { lastSuccessAt: now, failed: false });
}

export function recordFetchFailure(
  store: FetchFreshnessStore,
  repoPath: string,
): void {
  const key = keyOf(repoPath);
  if (!key) return;
  const prev = store.get(key);
  store.set(key, { lastSuccessAt: prev?.lastSuccessAt ?? null, failed: true });
}

/** 读取时返回副本：调用方不能顺手改到 store 里那一份。 */
export function readFetchFreshness(
  store: FetchFreshnessStore,
  repoPath: string,
): FetchFreshnessState {
  const key = keyOf(repoPath);
  const rec = key ? store.get(key) : undefined;
  return rec ? { ...rec } : emptyState();
}

/** 失败时才需要就地重试入口。 */
export function shouldShowFetchRetry(state: FetchFreshnessState): boolean {
  return state.failed;
}

/**
 * 给同步提示用的相对时间文案。
 * 没有成功记录时给出「尚未获取」，不拿当前时间编一个假的「刚刚」。
 */
export function fetchFreshnessLabel(
  state: FetchFreshnessState,
  now = Date.now(),
): string {
  const base =
    state.lastSuccessAt === null
      ? t("lib.fetch.never")
      : t("lib.fetch.at", { time: relFrom(Math.floor(state.lastSuccessAt / 1000), now) });
  return state.failed ? t("lib.fetch.failed", { base }) : base;
}
