// 仓库会话：刷新（静默 fetch + 竞态序号）、历史分页、打开仓库时的后台 fetch、切仓库。
// 从 App.vue 抽出来的第五批：注入当前仓库与历史/视图相关的 ref、缓存函数与报错回调，
// git 调用、localStorage 读取都是无状态模块，直接 import。

import { computed, nextTick, onScopeDispose, reactive, ref, watch } from "vue";
import type { Ref } from "vue";
import * as api from "../gitApi.ts";
import type { Branch, LogEntry, Status, SubmoduleEntry, TagEntry, WorktreeEntry } from "../gitApi";
import { readJsonObject } from "../lib/safeJson.ts";
import {
  createFetchFreshnessStore,
  fetchFreshnessLabel,
  readFetchFreshness,
  recordFetchFailure,
  recordFetchSuccess,
} from "../lib/fetchFreshness.ts";

import type { RepoCache } from "./useRepoCache";

export function useRepoSession(opts: {
  repo: Ref<string>;
  status: Ref<Status | null>;
  commits: Ref<LogEntry[]>;
  branchList: Ref<Branch[]>;
  tags: Ref<TagEntry[]>;
  worktrees: Ref<WorktreeEntry[]>;
  busy: Ref<boolean>;
  historyMode: Ref<"current" | "all">;
  historyFilePath: Ref<string | null>;
  fileHistoryModal: Ref<string | null>;
  filter: Ref<string>;
  historyLoading: Ref<boolean>;
  mruPaths: Ref<string[]>;
  remoteRaw: Ref<string>;
  remoteLink: Ref<string>;
  cacheGet: (path: string) => RepoCache | null;
  cachePeek: (path: string) => RepoCache | undefined;
  cachePut: (path: string, data: RepoCache) => void;
  showError: (msg: string) => void;
}) {
  const {
    repo,
    status,
    commits,
    branchList,
    tags,
    worktrees,
    busy,
    historyMode,
    historyFilePath,
    fileHistoryModal,
    filter,
    historyLoading,
    mruPaths,
    remoteRaw,
    remoteLink,
    cacheGet,
    cachePeek,
    cachePut,
    showError,
  } = opts;

  // 危险操作只消费当前仓库已经发布的分支快照。
  const branchSnapshotPath = ref("");
  watch(repo, () => (branchSnapshotPath.value = ""), { flush: "sync" });
  function publishBranches(path: string, list: Branch[]) {
    branchList.value = list;
    branchSnapshotPath.value = path;
  }

  // 每个仓库最近一次成功 Fetch 的时间（只存内存，按归一化路径隔离仓库与 worktree）。
  // reactive Map：入队/更新后，分支同步提示里的相对时间会跟着刷新。
  const fetchStore = reactive(createFetchFreshnessStore());
  const fetchFreshness = computed(() => readFetchFreshness(fetchStore, repo.value));
  // 相对时间只靠本地时钟推进，不触发任何网络请求；30 秒足够让「刚刚」变成「1 分钟前」。
  const freshnessNow = ref(Date.now());
  const freshnessTimer = setInterval(() => {
    freshnessNow.value = Date.now();
  }, 30_000);
  onScopeDispose(() => clearInterval(freshnessTimer));
  const fetchFreshnessText = computed(() =>
    fetchFreshnessLabel(fetchFreshness.value, freshnessNow.value),
  );

  // 每次导航（含关闭活动标签）都使上一轮会话失效，切回同一路径也不例外。
  let activateSeq = 0;
  function isActive(path: string, seq: number) {
    return repo.value === path && seq === activateSeq;
  }

  // 刷新按钮动画 + 整页刷新遮罩
  const refreshing = ref(false);
  async function doRefresh() {
    if (busy.value) return; // 操作进行中不并发刷新
    const activation = activateSeq;
    refreshing.value = true;
    try {
      await refresh({ fetch: true });
    } finally {
      if (activation === activateSeq) refreshing.value = false;
    }
  }

  /**
   * 执行一次 Fetch 并记录结果。失败不打扰界面，但保留失败标记供就地重试。
   * 同一仓库可能重叠（后台 fetchOnce + 手动刷新）：失败只认该仓库最新一次尝试，
   * 否则「先发起、后返回」的旧失败会把新一次成功覆盖成失败。成功总是记 —— refs 确实更新了。
   */
  const fetchAttempts = new Map<string, number>();
  let fetchAttemptSeq = 0;
  async function fetchRemote(path: string): Promise<boolean> {
    const attempt = ++fetchAttemptSeq;
    fetchAttempts.set(path, attempt);
    try {
      await api.fetchAll(path);
      recordFetchSuccess(fetchStore, path);
      return true;
    } catch {
      if (fetchAttempts.get(path) === attempt) recordFetchFailure(fetchStore, path);
      return false;
    }
  }

  /** 其他入口（如工作流的 checkoutRemote）成功 Fetch 后同步新鲜度，避免界面低估远程状态。 */
  function markFetchSuccess(path: string) {
    recordFetchSuccess(fetchStore, path);
  }

  // 统一的历史拉取入口：带上 视图范围（--all）、文件历史（--follow -- path）与文件路径过滤。
  // path 显式传入（默认当前仓库）——await 期间仓库可能已切走，隐式读 repo.value 会让调用方
  // 很难把「这次请求属于哪个仓库」和结果对应起来（历史范围 watcher 的串台就出在这里）。
  function fetchLog(skip = 0, path = repo.value) {
    return api.log(
      path,
      skip,
      historyMode.value === "all" ? true : undefined,
      historyFilePath.value ?? undefined,
    );
  }

  // fetch=true 时先静默 fetch 远程再拉数据——ahead/behind 基于本地 remote-tracking refs，
  // 不 fetch 就永远看不到「远程有新提交可拉」；离线时 fetch 失败不打扰，仍刷新本地状态。
  // 操作后的刷新（run()）不带 fetch：pull/push 已更新过 refs，无需重复网络请求
  // 刷新序号：窗口聚焦、F5、操作后刷新可能并发（focus 那条不看 busy），
  // 让「后发起的那次」胜出——否则先发起的旧请求晚回来会把提交后的新状态覆盖回旧值
  // 进行中的多步操作（合并/拣选/撤销/变基）与剩余冲突数。冲突文件是「暂存即减少」的，
  // 所以它必须跟 status 一起刷新，否则右侧那条进度永远停在第一次的数字上。
  const op = ref<api.OpState | null>(null);

  // 子模块列表与读取状态。列表按仓库隔离：切仓库先清空，结果按 path + 序号双重守卫。
  // 失败不清空已有列表（保留上一份只读快照），只在组内显示一行可重试的说明。
  const submodules = ref<SubmoduleEntry[]>([]);
  const submoduleError = ref("");
  const retryingSubmodules = ref(false);
  let submoduleSeq = 0;

  type SubmoduleResult =
    | { ok: true; list: SubmoduleEntry[] }
    | { ok: false; error: string };

  // 一次读取带一个序号：重试 / 新刷新会让旧请求的结果失效（只是丢弃，不影响已显示的列表）。
  function submoduleRequest(path: string): {
    token: number;
    result: Promise<SubmoduleResult>;
  } {
    const token = ++submoduleSeq;
    return {
      token,
      result: api.submoduleList(path).then(
        (list) => ({ ok: true as const, list }),
        (e: unknown) => ({ ok: false as const, error: String(e) }),
      ),
    };
  }

  /** 组内「重试」：只重读子模块，不打扰 status / 历史，也不弹错误框。 */
  async function retrySubmodules() {
    const path = repo.value;
    if (!path || retryingSubmodules.value) return;
    const activation = activateSeq;
    retryingSubmodules.value = true;
    const { token, result } = submoduleRequest(path);
    try {
      const r = await result;
      if (!isActive(path, activation) || token !== submoduleSeq) return;
      if (r.ok) {
        submodules.value = r.list;
        submoduleError.value = "";
      } else {
        submoduleError.value = r.error;
      }
    } finally {
      if (isActive(path, activation)) retryingSubmodules.value = false;
    }
  }

  let refreshSeq = 0;
  async function refresh(opts: { fetch?: boolean } = {}) {
    // 仓库身份快照：await 期间用户可能已切走（Ctrl+Tab / Ctrl+数字绕过 busy 检查）
    const path = repo.value;
    if (!path) return;
    const activation = activateSeq;
    const seq = ++refreshSeq;
    if (opts.fetch) {
      await fetchRemote(path);
      if (!isActive(path, activation) || seq !== refreshSeq) return;
    }
    remoteLink.value = readJsonObject<Record<string, string>>("gz.remoteLinks", {})[path] ?? "";
    try {
      // 子模块与其它数据同批发起，但失败被单独包住：它读不到不该让整次刷新报错
      const sub = submoduleRequest(path);
      const [s, l, b, tg, o, wt, sm] = await Promise.all([
        api.status(path),
        fetchLog(0, path),
        api.branches(path),
        api.tagList(path),
        api.opState(path),
        // 工作树列表：分支被哪个目录占用只有这条命令能回答（branch --format 没有对应原子），
        // 所以它必须跟 status 一起刷新 —— 否则分支树上的占用标识会停在旧快照
        api.worktreeList(path),
        sub.result,
      ]);
      // 结果属于已切走的仓库：丢弃，别写进新仓库的视图与 LRU 槽（否则切回来还是错数据）
      // seq 过期同理丢弃：已有更新的一次刷新在跑，它的结果才是真相
      if (!isActive(path, activation) || seq !== refreshSeq) return;
      status.value = s;
      commits.value = l;
      publishBranches(path, b);
      tags.value = tg;
      op.value = o;
      worktrees.value = wt;
      // 子模块请求可能已被一次更晚的重试顶掉：只让最新那次写结果
      if (sub.token === submoduleSeq) {
        if (sm.ok) {
          submodules.value = sm.list;
          submoduleError.value = "";
        } else {
          submoduleError.value = sm.error;
        }
      }
      canLoadMore.value = l.length >= 300;
      cachePut(path, {
        status: s,
        commits: l,
        branchList: b,
        tags: tg,
        worktrees: wt,
        submodules: submodules.value,
      });
    } catch (e) {
      if (isActive(path, activation) && seq === refreshSeq) showError(String(e));
    }
  }

  const canLoadMore = ref(false);
  const loadingMore = ref(false);

  async function loadMorePage() {
    if (!repo.value || !canLoadMore.value || filter.value || loadingMore.value) return;
    const path = repo.value; // 仓库身份快照：翻页期间可能已切走
    const activation = activateSeq;
    loadingMore.value = true;
    try {
      const next = await fetchLog(commits.value.length, path);
      // 仓库已切走：丢弃过期分页，别把上一仓库的提交 push 进新仓库的历史数组
      if (!isActive(path, activation)) return;
      commits.value.push(...next);
      canLoadMore.value = next.length >= 300;
    } catch (e) {
      if (isActive(path, activation)) showError(String(e));
    } finally {
      if (isActive(path, activation)) loadingMore.value = false;
    }
  }

  // 打开/切回仓库时后台 fetch 一次，成功后把 status 一并重拉——
  // 否则 refs 已更新而头部 ahead/behind 徽标还停在 fetch 前的旧值（分支树与徽标不一致）。
  // 静默失败（离线时保留本地视图），失败标记留给侧栏的就地重试入口；切换期间的过期结果按 path 守卫丢弃。
  const fetchingRemote = ref(false);
  function readRemoteUrl(path: string, isCurrent: () => boolean) {
    void api.remoteUrl(path)
      .then((u) => {
        if (isCurrent()) remoteRaw.value = u;
      })
      .catch(() => {});
  }

  let fetchSeq = 0;
  async function fetchOnce() {
    const path = repo.value;
    if (!path) return;
    const activation = activateSeq;
    const seq = ++fetchSeq;
    const isCurrent = () => isActive(path, activation) && seq === fetchSeq;
    fetchingRemote.value = true;
    // 远程地址与 fetch 并行，fetch 失败也照常更新
    readRemoteUrl(path, isCurrent);
    try {
      const ok = await fetchRemote(path);
      if (!ok) return;
      if (!isCurrent() || busy.value) return;
      const [s, b] = await Promise.all([api.status(path), api.branches(path)]);
      // 重叠的 fetchOnce 只让最后发起的那次回写，旧的晚返回不能覆盖新状态
      if (!isCurrent()) return;
      status.value = s;
      publishBranches(path, b);
      // 缓存快照同步更新，避免切回时又恢复 fetch 前的旧 status
      const c = cachePeek(path);
      if (c) cachePut(path, { ...c, status: s, branchList: b });
    } catch {
      // fetch 成功但本地重拉失败：保留现有视图，下一次刷新再补
    } finally {
      // 切到别的仓库后，旧请求不能关掉新仓库的「获取中」状态
      if (isCurrent()) fetchingRemote.value = false;
    }
  }

  // 切换仓库：两段式刷新——先拉轻量数据（status/branches）让侧栏/状态栏立即就位，
  // 再拉 log 渲染泳道图，期间盖 loading 遮罩。避免等全部数据才响应。
  // seq token：频繁切换时旧请求直接作废，不互相覆盖（防抖+防竞态）
  async function activate(path: string, { afterClose = false } = {}) {
    const seq = ++activateSeq;
    const isCurrent = () => isActive(path, seq);
    // 先复位遮罩再进分支：上一次 activate 若在 await 期间被新切换作废，
    // 它的 finally 因 seq 不匹配不会关遮罩 —— 旧的 true 就漏在这里，
    // 而新 activate 若走 LRU 秒开路径（提前 return）也没人关 → 历史区被遮罩永久盖住。
    // 每次入口统一置 false，让「这一次激活」自己决定要不要再开。
    historyLoading.value = false;
    refreshing.value = false;
    fetchingRemote.value = false;
    loadingMore.value = false;
    repo.value = path;
    localStorage.setItem("gz.repo", path);
    filter.value = "";
    // 最近使用排序（Ctrl+P 切换器用）
    if (path && !afterClose) mruPaths.value = [path, ...mruPaths.value.filter((p) => p !== path)];
    // 先切换：立刻清掉旧仓库数据，UI 马上呈现新选项卡的空态+loading
    status.value = null;
    commits.value = [];
    publishBranches("", []);
    tags.value = [];
    op.value = null;
    worktrees.value = [];
    submodules.value = [];
    submoduleError.value = "";
    retryingSubmodules.value = false;
    canLoadMore.value = false;
    fileHistoryModal.value = null;
    historyFilePath.value = null;
    remoteRaw.value = "";
    remoteLink.value = "";
    if (!path) return;

    // 关闭活动标签仍只做完整本地刷新，不触发后台 fetch。
    if (afterClose) {
      historyLoading.value = true;
      try {
        await nextTick();
        if (!isCurrent()) return;
        readRemoteUrl(path, isCurrent);
        await refresh();
      } finally {
        if (isCurrent()) historyLoading.value = false;
      }
      return;
    }

    // LRU 命中：秒开缓存快照，后台静默刷新轻量数据
    const cached = cacheGet(path);
    if (cached) {
      status.value = cached.status;
      commits.value = cached.commits;
      publishBranches(path, cached.branchList);
      tags.value = cached.tags;
      worktrees.value = cached.worktrees;
      submodules.value = cached.submodules ?? [];
      canLoadMore.value = cached.commits.length >= 300;
      fetchOnce();
      // 子模块沿用缓存快照，同时静默重读一次：失败只留组内提示，不弹框
      const sub = submoduleRequest(path);
      void sub.result.then((sm) => {
        if (!isCurrent() || sub.token !== submoduleSeq) return;
        if (sm.ok) {
          submodules.value = sm.list;
          submoduleError.value = "";
        } else {
          submoduleError.value = sm.error;
        }
      });
      api.branches(path)
        .then((b) => {
          if (isCurrent()) publishBranches(path, b);
        })
        .catch(() => {});
      api.opState(path)
        .then((o) => {
          if (isCurrent()) op.value = o;
        })
        .catch(() => {});
      return;
    }

    historyLoading.value = true;
    await nextTick();
    if (!isCurrent()) return;
    try {
      const sub = submoduleRequest(path);
      const [s, b, tg, o, wt, sm] = await Promise.all([
        api.status(path),
        api.branches(path),
        api.tagList(path),
        api.opState(path),
        api.worktreeList(path).catch(() => [] as WorktreeEntry[]),
        sub.result,
      ]);
      if (!isCurrent()) return;
      status.value = s;
      publishBranches(path, b);
      tags.value = tg;
      op.value = o;
      worktrees.value = wt;
      if (sub.token === submoduleSeq) {
        if (sm.ok) {
          submodules.value = sm.list;
          submoduleError.value = "";
        } else {
          submoduleError.value = sm.error;
        }
      }
      commits.value = [];
      canLoadMore.value = false;
      await nextTick();
      if (!isCurrent()) return;
      const l = await fetchLog(0, path);
      if (!isCurrent()) return;
      commits.value = l;
      canLoadMore.value = l.length >= 300;
    } catch (e) {
      if (isCurrent()) showError(String(e));
    } finally {
      if (isCurrent()) historyLoading.value = false;
    }
    if (isCurrent()) void fetchOnce();
  }

  return {
    branchSnapshotPath,
    refreshing,
    worktrees,
    submodules,
    submoduleError,
    retryingSubmodules,
    retrySubmodules,
    doRefresh,
    fetchLog,
    refresh,
    op,
    canLoadMore,
    loadingMore,
    loadMorePage,
    fetchOnce,
    fetchFreshness,
    fetchFreshnessText,
    fetchingRemote,
    markFetchSuccess,
    activate,
  };
}
