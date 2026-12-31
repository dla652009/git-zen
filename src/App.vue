<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from "vue";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  FolderOpen,
  RefreshCw,
  ArrowDownToLine,
  ArrowUpFromLine,
  Search,
  Settings as SettingsIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  GitBranchPlus,
  FolderGit2,
  Cloud,
  Tag,
  Workflow as WorkflowIcon,
  X,
  ExternalLink,
  History,
  LayoutGrid,
  ListTree,
  List,
  PanelLeft,
  PanelRight,
  MoreHorizontal,
  Pin,
  Trash2,
} from "@lucide/vue";
import * as api from "./gitApi";
import {
  defaultRemoteName,
  pullWithDefaultRemote,
  pushWithDefaultRemote,
} from "./remoteOps";
import { AI_PROMPTS, abortAi, aiComplete, aiUnavailableReason, clipForAI, isAbortError } from "./ai";
import type { Status, LogEntry, Branch, TagEntry, ReflogEntry } from "./gitApi";
import { parseBranchPrefixes, restoreSettings, settings } from "./settings";
import { workflows } from "./workflowStore";
import {
  Button,
  Input,
  Spinner,
  Select,
  Tooltip,
  Badge,
  Toast,
  ContextMenu,
  toast,
  type MenuItem,
} from "@/components/ui";
import HistoryGraph from "./components/HistoryGraph.vue";
import ChangesPanel from "./components/ChangesPanel.vue";
import DiffViewer from "./components/DiffViewer.vue";
import type { DiffTarget, CommitTarget } from "./components/DiffViewer.vue";
import RangeDiffDialog from "./components/RangeDiffDialog.vue";
import SettingsModal from "./components/SettingsModal.vue";
import FileHistoryModal from "./components/FileHistoryModal.vue";
import BlameViewer from "./components/BlameViewer.vue";
import BranchTree from "./components/BranchTree.vue";
import BranchSyncBadge from "./components/BranchSyncBadge.vue";
import CreateBranchDialog from "./components/CreateBranchDialog.vue";
import CreateTagDialog from "./components/CreateTagDialog.vue";
import TabRenameDialog from "./components/TabRenameDialog.vue";
import BranchRenameDialog from "./components/BranchRenameDialog.vue";
import BranchAliasDialog from "./components/BranchAliasDialog.vue";
import BranchBatchDeleteDialog from "./components/BranchBatchDeleteDialog.vue";
import RenameTagDialog from "./components/RenameTagDialog.vue";
import ErrorDialog from "./components/ErrorDialog.vue";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import GroupNameDialog from "./components/GroupNameDialog.vue";
import GroupManagerModal from "./components/GroupManagerModal.vue";
import FolderDropdown from "./components/FolderDropdown.vue";
import RepoBar from "./components/RepoBar.vue";
import SubmoduleGroup from "./components/SubmoduleGroup.vue";
import AiReviewDialog from "./components/AiReviewDialog.vue";
import MrPreviewDialog from "./components/MrPreviewDialog.vue";
import ReleaseNotesDialog from "./components/ReleaseNotesDialog.vue";
import RepoSwitcher from "./components/RepoSwitcher.vue";
import CommandPalette from "./components/CommandPalette.vue";
import BranchSwitcher from "./components/BranchSwitcher.vue";
import WorkflowConfirmDialog from "./components/WorkflowConfirmDialog.vue";
import WorkflowRunDialog from "./components/WorkflowRunDialog.vue";
import WorkflowAskMessage from "./components/WorkflowAskMessage.vue";
import UpdateDialog from "./components/UpdateDialog.vue";
import WorkflowRunBatchDialog from "./components/WorkflowRunBatchDialog.vue";
import ReflogModal from "./components/ReflogModal.vue";
import WorktreeModal from "./components/WorktreeModal.vue";
import ReposOverviewModal from "./components/ReposOverviewModal.vue";
import type { RepoOverviewRow } from "./components/ReposOverviewModal.vue";
import OpenRepoDialog from "./components/OpenRepoDialog.vue";
import TitleBar from "./components/TitleBar.vue";
import { buildNodes, fullName, groupRemotes, matchBranches, remoteNodesOf } from "./branchTree";
import type { BNode } from "./branchTree";
import { closeTop, type OverlayLayer, type OverlayName } from "./lib/overlays";
import { readJsonObject } from "./lib/safeJson";
import {
  NOTE_STORE_KEY,
  notesOf,
  parseNoteStore,
  removeNote,
  renameNote,
} from "./lib/branchNotes";
import {
  ALIAS_STORE_KEY, aliasScopeMatches, aliasesOf, metadataOf, parseAliasStore,
  persistAliasStore, removeAlias, renameAlias, repoAliasKey, setAlias, validateAlias, type AliasStore,
} from "./lib/branchAliases";
import {
  buildMrUrl,
  mrPrefillToClipboard,
  parseMrDraft,
} from "./lib/mrUrl";
import { readCommitConvention } from "./lib/repoDocs";
import {
  PIN_STORE_KEY,
  branchVisibleInTree,
  isPinned,
  parsePinStore,
  pinBranch,
  pinHighlightName,
  pinsOf,
  removePinned,
  renamePinned,
  repoPinKey,
  searchPinned,
  treeBranches,
  unpinBranch,
} from "./lib/pinnedBranches";
import { imeGuard } from "./lib/imeGuard";
import {
  batchDeleteItemId,
  snapshotBatchDeleteAliases,
  splitRemoteBranch,
  type BatchDeleteKind,
  type BatchDeleteLocalTarget,
  type BatchDeletePendingItem,
  type BatchDeleteRemoteTarget,
  type BatchDeleteRequest,
  type BatchDeleteResultRow,
  type BatchDeleteSession,
} from "./lib/batchDelete";
import { t, type MessageKey } from "@/i18n";

const repo = ref(localStorage.getItem("gz.repo") ?? "");
const status = ref<Status | null>(null);
const commits = ref<LogEntry[]>([]);
const branchList = ref<Branch[]>([]);
const busy = ref(false);
const error = ref("");

// ---- 错误确认框（替代 toast）：点确认才关 ----
const errDetail = ref("");

function showError(msg: string) {
  const h = humanize(msg);
  error.value = h.msg;
  errDetail.value = h.detail ?? "";
  retryFn.value = null; // 默认没有重试入口，只有 run() 失败时才挂上
  retryOnError.value = null;
  errorAction.value = null;
  errorActionText.value = "";
}

// 失败后能就地重试：过去错误框只有一个「确认」，网络抖动导致 fetch 失败也得先关窗、
// 再自己找回原来的入口重来一遍。只有 run() 包的操作用它——那是「重放一次同样的调用」，
// 而 showError 直调的地方（校验失败等）重试没有意义。
const retryFn = ref<null | (() => Promise<unknown>)>(null);
const retryName = ref("");
const retryOnError = ref<null | ((e: unknown) => void)>(null);
// 有些错误有比「重试」更直接的出口（如推送缺 origin → 设置里的远程页）
const errorActionText = ref("");
const errorAction = ref<null | (() => void)>(null);

function dismissError() {
  error.value = "";
  errDetail.value = "";
  retryFn.value = null;
  retryOnError.value = null;
  errorAction.value = null;
  errorActionText.value = "";
}

function runErrorAction() {
  const fn = errorAction.value;
  dismissError();
  fn?.();
}

function retryLast() {
  const fn = retryFn.value;
  const name = retryName.value;
  const onError = retryOnError.value;
  dismissError();
  if (fn) run(fn, name, onError ?? undefined);
}

// open 留在 App（overlayLayers.error 指向 error）；关闭走原来的 dismissError
const errorOpen = computed({
  get: () => !!error.value,
  set: (v) => {
    if (!v) dismissError();
  },
});

// git stderr -> 人话；实现放在 src/lib/errors.ts，组件内联错误提示也用同一份规则
import { humanize, needsRemoteConfig, stripUrlCredentials } from "./lib/errors";
import { relDateText, relFrom } from "./lib/relDate";
import {
  renameRemoteHint,
  tagMenuAvailability,
  validateTagRename,
  type RemoteTagsState,
} from "./lib/tags";
import { isUnmerged } from "./lib/conflict";
// 分支名的拼接/trim/前缀去重只有一份：弹窗预览与实际创建必须算出同一个名字
import { composeBranchName } from "./lib/branchName";
import { useSidebarResize } from "./composables/useSidebarResize";
import { useItemDrag } from "./composables/useItemDrag";
import { useRepoTabs, type BarRepo } from "./composables/useRepoTabs";
import { useRepoCache } from "./composables/useRepoCache";
import { useSwitcher } from "./composables/useSwitcher";
import { usePalette, type PaletteResult } from "./composables/usePalette";
import { useWorkflowRun } from "./composables/useWorkflowRun";
import { useAiPanel } from "./composables/useAiPanel";
import { useRepoSession } from "./composables/useRepoSession";
import { useUpdater } from "./composables/useUpdater";
import { useBranchHighlight } from "./composables/useBranchHighlight";
import {
  branchOwners,
  findSelf,
  normPath,
  samePath,
  suggestWorktreePath,
  tailName,
  toRows,
} from "./lib/worktree";
import type { WorktreeEntry } from "./gitApi";

// ---- 仓库数据 LRU 缓存：切回最近访问的仓库秒开，容量可在设置-个性化调节 ----
// 实现见 src/composables/useRepoCache.ts
const { cacheGet, cachePeek, cachePut, cacheDrop } = useRepoCache();
// 自动更新：启动时静默检查，有新版本弹窗。状态与下载逻辑都在 composable 里
const {
  phase: updatePhase,
  availableVersion: updateAvailableVersion,
  checkForUpdate,
  installUpdate,
  later: updateLater,
  reset: updateReset,
  start: updaterStart,
  stop: updaterStop,
} = useUpdater();

// 关于页用：版本号从 Tauri 取（唯一来源是 tauri.conf.json，不在前端再存一份）
const appVersion = ref("");
void getVersion()
  .then((v) => (appVersion.value = v))
  .catch(() => {});

/** 手动「检查更新」的即时回执。自动检查不写这里 —— 免得设置页突然冒出一句几小时前的结果 */
const updateCheckResult = ref<{ ok: boolean; text: string } | null>(null);
async function onManualCheckUpdate() {
  updateCheckResult.value = null;
  if (updatePhase.value.kind === "checking") return;
  const before = updatePhase.value;
  // 已经有待装的新版本：再查一次也不会变，直接提示去安装
  if (before.kind === "available") {
    updateCheckResult.value = {
      ok: true,
      text: t("app.update.foundInstallable", { version: before.version }),
    };
    return;
  }
  await checkForUpdate(false);
  const p = updatePhase.value;
  if (p.kind === "latest") {
    updateCheckResult.value = { ok: true, text: t("app.update.latest", { version: p.version }) };
    updateReset(); // 收掉内部状态，别让下次打开设置页还挂着这句话
    return;
  }
  if (p.kind === "available") {
    // 设置页开着时 UpdateDialog 被抑制，这里得给一句「发现了什么 + 下一步去哪」
    updateCheckResult.value = { ok: true, text: t("app.update.found", { version: p.version }) };
  }
  if (p.kind === "error") updateCheckResult.value = { ok: false, text: p.message };
}

// ---- 工作树（worktree）：只读表 + 切换。设计见 docs/design/DESIGN-WORKTREE.md ----
// 数据由 useRepoSession 的 refresh/activate 统一拉（git worktree list 是纯本地读，与 status
// 同级开销），这里只放空初值，注入 session 后用它派生弹窗行与「分支被谁占用」。
const worktrees = ref<WorktreeEntry[]>([]);
const worktreeRows = computed(() => toRows(worktrees.value));
// 分支名 → 占用它的工作树路径。切分支前就能判断「这分支在别处已检出」，
// 不必等 checkout 抛 fatal 才知道
const worktreeOwners = computed(() => branchOwners(worktrees.value));

// 历史视图范围：当前分支 / 所有分支
const historyMode = ref<"current" | "all">("current");
// 文件变更历史弹窗（单文件 --follow）
const fileHistoryModal = ref<string | null>(null);
// 独立 blame 视图：rev 为空 = 工作区；文件历史里打开时带上所选提交
const blameState = ref<{ path: string; rev: string | null } | null>(null);
function openBlame(p: { path: string; rev: string | null }) {
  blameState.value = p;
}
function openBlameWorktree(path: string) {
  blameState.value = { path, rev: null };
}
// blame 的分组只带提交元信息，没有 parents：打开 diff 时不显示逐行归属，但提交内容完整
function openCommitFromBlame(c: { hash: string; subject: string; author: string; time: number }) {
  blameState.value = null;
  // 文件历史（z-30）压着 diff（z-20）：从 blame 跳到提交时把它一并关掉，否则 diff 看不见
  fileHistoryModal.value = null;
  diffState.value = {
    kind: "commit",
    target: { hash: c.hash, subject: c.subject, author: c.author, date: relFrom(c.time), parents: [] },
  };
}
// 历史区按文件路径过滤（git log -- path）：文件右键进入，chip 退出
const historyFilePath = ref<string | null>(null);
const remoteRaw = ref(""); // origin 的 URL（git remote get-url）
const remoteLink = ref(""); // 用户在设置里自定义的网页链接（留空自动推断）

// 历史加载遮罩（切仓库、换历史范围时盖住历史区）
const historyLoading = ref(false);

// 窗口标题显示未推送数
// 自绘标题栏（TitleBar.vue）与任务栏标题共用同一个字符串，别在两处各拼一遍。
// core:window:allow-set-title 已由 src-tauri/capabilities/default.json 授权；
// setTitle 是跨 IPC 的 promise，异常仍需吞掉——标题属非关键路径，不该刷未捕获 rejection
const windowTitle = computed(() => {
  const a = status.value?.ahead ?? 0;
  return a > 0 ? `(↑${a}) Git Zen` : "Git Zen";
});
function updateTitle() {
  getCurrentWindow()
    .setTitle(windowTitle.value)
    .catch(() => {});
}
watch(status, updateTitle);

// 视图范围 / 文件路径过滤变化 → 重载当前历史（两段式：遮罩先盖）
// 仓库身份快照：fetchLog 期间用户可能已切走（Ctrl+Tab / Ctrl+数字绕过 busy），
// 过期结果会覆盖新仓库的历史、还会提前把遮罩关掉——切走就整个丢弃。
watch([repo, historyMode, historyFilePath], ([path], [previousPath], onCleanup) => {
  // 切库时清空文件过滤；新仓库的历史由 activate/refresh 负责。
  if (!path || path !== previousPath) return;
  let current = true;
  onCleanup(() => (current = false));
  historyLoading.value = true;
  const isCurrent = () => current && repo.value === path;
  nextTick().then(async () => {
    if (!isCurrent()) return;
    try {
      const l = await fetchLog(0, path);
      if (!isCurrent()) return;
      commits.value = l;
      canLoadMore.value = l.length >= 300;
    } catch (e) {
      if (isCurrent()) showError(String(e));
    } finally {
      // 已切走时不碰遮罩：新仓库的 activate() 正在自己管它
      if (isCurrent()) historyLoading.value = false;
    }
  });
});

// 远程网页链接：自定义优先，否则从 origin URL 推断（git@host:path → https://host/path）
const remoteWebUrl = computed(() => {
  const link = stripUrlCredentials(remoteLink.value.trim());
  if (link) return link;
  const u = stripUrlCredentials(remoteRaw.value);
  if (!u) return "";
  let m = u.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (m) return `https://${m[1]}/${m[2]}`;
  m = u.match(/^(https?:\/\/\S+?)(?:\.git)?$/);
  return m ? m[1] : "";
});
function openRemote() {
  if (remoteWebUrl.value) openUrl(remoteWebUrl.value).catch(() => {});
}

// MR / PR 新建页：源分支 = 当前本地分支，目标分支 = 右键点中的那个分支。
// 入口只有一处（分支右键菜单），所以两个分支都在点击时确定，不再推断 upstream。
const currentBranchName = computed(
  () =>
    branchList.value.find((x) => x.current && !x.remote)?.name ?? status.value?.branch ?? "",
);
const remoteCtx = ref<{ x: number; y: number } | null>(null);

/** 目标分支的短名：远程分支要剥掉 `origin/` 前缀，平台那边只认分支名 */
function branchShortName(b: Branch): string {
  return b.remote ? b.name.replace(/^[^/]+\//, "") : b.name;
}

/** 给某个分支构造 MR 链接；null = 当前主机不认识（GitHub/GitLab/Gitee/Bitbucket 之外） */
function mrUrlFor(target: Branch): string | null {
  return (
    buildMrUrl({
      originUrl: remoteRaw.value,
      srcBranch: currentBranchName.value,
      dstBranch: branchShortName(target),
    })?.url ?? null
  );
}

/**
 * 从分支右键菜单发起 MR。
 * 目标分支就是被右键的那个；源分支是当前分支，所以右键当前分支时没有意义（菜单里已禁用）。
 */
function openMrTo(target: Branch) {
  const dst = branchShortName(target);
  if (!currentBranchName.value || !dst) return;
  if (settings.mrAiGen === "on") {
    openMrPreview(currentBranchName.value, dst);
    return;
  }
  const url = mrUrlFor(target);
  if (!url) {
    toast(t("app.mr.unknownHostFromMenu"), "info");
    return;
  }
  openUrl(url).catch(() => {});
}

// ---- AI 生成 MR 标题/描述（设置 › AI 开关，默认关）----
// 点击菜单时把仓库与分支快照下来：生成期间用户可能切走选项卡，切走后本次生成作废；
// 「打开」始终针对发起时的那次 MR，不会被别的仓库状态串味。
const mrPreviewOpen = ref(false);
const mrPreviewRepo = ref("");
const mrPreviewOrigin = ref("");
const mrPreviewSrc = ref("");
const mrPreviewDst = ref("");
const mrPreviewTitle = ref("");
const mrPreviewBody = ref("");
const mrPreviewBusy = ref(false);
const mrPreviewErr = ref("");
const mrPreviewPrefill = ref(true);

/** AI 是否可用。判定收在 ai.ts（工作流执行器也要用同一套，两处判断迟早会分叉） */
function aiReady(): boolean {
  return aiUnavailableReason() === null;
}

function openMrPreview(src: string, dst: string) {
  mrPreviewRepo.value = repo.value;
  mrPreviewOrigin.value = remoteRaw.value;
  mrPreviewSrc.value = src;
  mrPreviewDst.value = dst;
  mrPreviewTitle.value = "";
  mrPreviewBody.value = "";
  mrPreviewBusy.value = false;
  mrPreviewErr.value = "";
  mrPreviewPrefill.value =
    buildMrUrl({
      originUrl: mrPreviewOrigin.value,
      srcBranch: src,
      dstBranch: dst,
    })?.supportsPrefill ?? true;
  mrPreviewOpen.value = true;
  genMrDescription();
}

async function genMrDescription() {
  if (mrPreviewBusy.value) return;
  const path = mrPreviewRepo.value;
  const src = mrPreviewSrc.value;
  const dst = mrPreviewDst.value;
  if (!path || !src || !dst) {
    mrPreviewErr.value = t("app.mr.missingBranches");
    return;
  }
  if (!aiReady()) {
    mrPreviewErr.value = t("app.mr.aiUnavailable");
    return;
  }
  mrPreviewBusy.value = true;
  mrPreviewErr.value = "";
  try {
    const d = await api.diffMr(path, src, dst);
    // 绑定仓库：diff / log / AI 之间用户可能切走选项卡，三处必须读同一个仓库
    if (repo.value !== path) {
      mrPreviewErr.value = t("app.mr.repoSwitched");
      return;
    }
    if (!d.trim()) {
      mrPreviewErr.value = t("app.mr.noDiff", { src, dst });
      return;
    }
    // 与 AI 生成提交信息一致：统一规范由提示词固定，只读仓库自己写明的规范文档
    const convention = await readCommitConvention(path);
    if (repo.value !== path) {
      mrPreviewErr.value = t("app.mr.repoSwitched");
      return;
    }
    const user = AI_PROMPTS.mrDescription.user(src, dst, clipForAI(d), convention);
    const text = await aiComplete(
      AI_PROMPTS.mrDescription.system(settings.aiCommitLang, convention),
      user,
    );
    if (repo.value !== path) {
      mrPreviewErr.value = t("app.mr.repoSwitched");
      return;
    }
    const draft = parseMrDraft(text);
    mrPreviewTitle.value = draft.title;
    mrPreviewBody.value = draft.body;
  } catch (e) {
    if (isAbortError(e)) return; // 关弹窗取消，不是失败
    mrPreviewErr.value = humanize(e).msg;
  } finally {
    mrPreviewBusy.value = false;
  }
}

function copyMrDraft() {
  const text = mrPrefillToClipboard(mrPreviewTitle.value, mrPreviewBody.value);
  if (!text) {
    toast(t("app.mr.emptyDraft"), "info");
    return;
  }
  copyText(text);
  toast(t("app.mr.copied"));
}

function confirmMrPreview() {
  const target = buildMrUrl({
    originUrl: mrPreviewOrigin.value,
    srcBranch: mrPreviewSrc.value,
    dstBranch: mrPreviewDst.value,
    title: mrPreviewTitle.value,
    body: mrPreviewBody.value,
  });
  if (!target) {
    toast(t("app.mr.unknownHost"), "info");
    return;
  }
  // 不支持 URL 预填的主机：复制标题正文，打开基础页后由用户粘贴
  if (!target.supportsPrefill && mrPrefillToClipboard(mrPreviewTitle.value, mrPreviewBody.value)) {
    copyText(mrPrefillToClipboard(mrPreviewTitle.value, mrPreviewBody.value));
    toast(t("app.mr.copiedPaste"));
  }
  openUrl(target.url).catch(() => {});
  mrPreviewOpen.value = false;
}

// 状态栏「远程」右键菜单：只剩主页与复制。新建 MR 挪到了分支右键（目标分支要明确指定）。
const remoteMenuItems = computed<MenuItem[]>(() => [
  { label: t("app.remoteMenu.openHome"), fn: openRemote, disabled: !remoteWebUrl.value },
  {
    label: t("app.remoteMenu.copyOriginUrl"),
    fn: () => copyText(remoteRaw.value),
    disabled: !remoteRaw.value,
  },
]);

const runningAction = ref("");

let inflight = 0;
async function run(
  fn: () => Promise<unknown>,
  name = "",
  onError?: (e: unknown) => void,
) {
  // 两路并发（双重确认、重试按钮）时，忙态只由最后收尾的那一次复位。
  // 注意不能记「谁最后开始」——后开始的先完成时，先开始的那一路还在跑，
  // 界面就会提前解锁（正是这条要防的双跑）。所以数的是在飞的数量。
  inflight += 1;
  busy.value = true;
  runningAction.value = name;
  try {
    await fn();
    await refresh();
    // 推送成功 → 清掉该分支的 AI Review 缓存（已推送不再保留）
    if (name === "push") dropReviewCache();
  } catch (e) {
    // 失败也要重拉：git 操作失败经常已经改了状态 —— merge 冲突会把冲突文件留在索引里、
    // pull 失败但 fetch 已经动了远程跟踪分支。只在成功时刷新，界面就会停在旧快照上
    // （症状：合并冲突后看不见冲突横幅，得手动点刷新才出现）。
    // refresh() 自带错误处理与仓库身份守卫，不会把下面这条真正的失败原因盖掉。
    await refresh();
    showError(String(e));
    // 挂上重试入口（放在 showError 之后，showError 会把它清掉）
    retryFn.value = fn;
    retryName.value = name;
    retryOnError.value = onError ?? null;
    // 错误出口由调用方按「这次操作属于哪个仓库 / 哪个远程」决定，
    // 不能在这里用当前仓库的 remoteRaw 猜（推送期间可以切仓库）
    onError?.(e);
  } finally {
    inflight -= 1;
    if (inflight === 0) {
      busy.value = false;
      runningAction.value = "";
    }
  }
}

// 头部 Pull/Push：成功给轻量 toast（失败仍走确认框）
function doPull() {
  run(async () => {
    await pullWithDefaultRemote(repo.value);
    toast(t("app.toast.pulled"));
  }, "pull");
}

// 推送前预览：推送是日常操作里唯一「做了就收不回」的一个（普通 push 没有撤销），
// 却偏偏是工具栏上唯一不看一眼就发出去的按钮。这里先把「这次推什么」摆出来。
// 已是最新（有上游且 ahead=0）时不拦 —— 没内容可推的弹框只会教人闭眼点确认。
function countDiffStat(diff: string): { add: number; del: number } {
  let add = 0;
  let del = 0;
  for (const line of diff.split("\n")) {
    // 文件头 +++/--- 不是增删行，先排除，否则每个文件白送一行
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) add++;
    else if (line.startsWith("-")) del++;
  }
  return { add, del };
}

async function doPush() {
  const path = repo.value;
  if (!path) return;
  // 只快照 origin 用于错误归类，不在推送前拦人：分支可能跟踪的是 upstream 等其他远程，
  // 原生 `git push` 本来就能正确路由。真实失败后再决定是否引导配置 origin。
  const originAtPush = remoteRaw.value;
  const branch = status.value?.branch ?? "";
  const ahead = status.value?.ahead ?? 0;
  const upstream =
    branchList.value.find((x) => x.current && !x.remote)?.upstream || "";

  // 异步期间用户可能切仓库：错误出口只能操作这次推送所属的仓库
  const onPushError = (e: unknown) => {
    if (!needsRemoteConfig(e, originAtPush)) return;
    errorActionText.value = t("app.toast.configureRemote");
    errorAction.value = () => {
      if (repo.value !== path) {
        toast(t("app.toast.repoSwitchedPush"), "info");
        return;
      }
      openRemoteSettings();
    };
  };
  const pushNow = () =>
    run(async () => {
      await pushWithDefaultRemote(path, branch);
      toast(t("app.toast.pushed"));
    }, "push", onPushError);

  if (!settings.pushPreview || (ahead === 0 && upstream)) {
    pushNow();
    return;
  }

  // 没有上游时要先知道会推到哪个远程：预览文案与后端兜底用的是同一个解析结果。
  // 有上游的时刻意不解析 —— 那时默认远程不参与，显示了反而误导。
  const fallbackRemote = upstream ? "" : await defaultRemoteName(path);
  if (repo.value !== path) return;

  // 预览失败（无上游、range 不合法等）一律不挡推送本身
  let details: { hash: string; text: string }[] = [];
  let stats: { add: number; del: number } | undefined;
  if (upstream) {
    try {
      const list = await api.commitsRange(path, "@{upstream}");
      details = list.slice(0, 100).map((c) => ({ hash: c.hash, text: c.subject }));
      // 提交多的时候整段 diff 可能很大，只在小批量时数增删行
      if (ahead <= 20) {
        const { add, del } = countDiffStat(await api.diffUnpushed(path));
        if (add || del) stats = { add, del };
      }
    } catch {
      /* 忽略：预览只是辅助信息 */
    }
  }
  // 期间切了仓库就别再问「要不要推上一个仓库」
  if (repo.value !== path) return;

  openConfirm({
    title: upstream
      ? t("app.pushPreview.titlePushed", { count: ahead })
      : t("app.pushPreview.titleFirst"),
    okText: t("app.pushPreview.ok"),
    okVariant: "default",
    action: "push",
    body: upstream
      ? `${branch} → ${upstream}`
      : fallbackRemote
        ? t("app.pushPreview.bodyNoUpstreamDefault", {
            branch,
            remote: fallbackRemote,
          })
        : t("app.pushPreview.bodyNoUpstreamNoRemote", { branch }),
    details,
    stats,
    note: t("app.pushPreview.note"),
    onError: onPushError,
    ok: () => pushWithDefaultRemote(path, branch).then(() => toast(t("app.toast.pushed"))),
  });
}

async function openRepo() {
  try {
    const dir = await open({ directory: true });
    if (!dir) return;
    // 与拖拽入口 openDropped 行为对齐：先校验是不是 Git 仓库，避免选错目录后落库成永久坏选项卡
    if (!(await api.checkRepo(dir))) {
      showError(t("app.repo.notGitRepo", { name: dir.split(/[\\/]/).pop() || dir }));
      return;
    }
    addRepo(dir);
    switchRepo(dir);
  } catch (e) {
    showError(String(e));
  }
}

// ---- 打开仓库：先选 本地目录 / 从远程克隆；克隆完成后自动加入选项卡并打开 ----
const openModal = ref<"choose" | "remote" | null>(null);
const remoteUrlInput = ref("");
const cloneParent = ref("");
const cloneName = ref("");
const cloneNameTouched = ref(false);
const cloneBusy = ref(false);
const cloneErr = ref("");
const cloneErrDetail = ref("");

// 从 URL 推断默认目录名：取最后一段并去掉 .git 后缀（scp 风格 git@host:path 也覆盖）
function deriveRepoName(url: string): string {
  const last = url.trim().replace(/\/+$/, "").split(/[\\/:]/).pop() ?? "";
  return last.replace(/\.git$/i, "");
}
watch(remoteUrlInput, () => {
  if (!cloneNameTouched.value) cloneName.value = deriveRepoName(remoteUrlInput.value);
});

// 弹窗内的两个入口：先关弹窗，再走原来的打开流程
function openLocalRepo() {
  openModal.value = null;
  openRepo();
}

function initRepoFromModal() {
  openModal.value = null;
  initRepo();
}

function openRemoteClone() {
  remoteUrlInput.value = "";
  cloneParent.value = "";
  cloneName.value = "";
  cloneNameTouched.value = false;
  cloneErr.value = "";
  cloneErrDetail.value = "";
  openModal.value = "remote";
}

async function pickCloneParent() {
  const dir = await open({ directory: true });
  if (dir) cloneParent.value = dir;
}

// 初始化新仓库：把选中的空目录 git init 后直接打开（新项目不必先去终端）
async function initRepo() {
  try {
    const dir = await open({ directory: true });
    if (!dir) return;
    await api.initRepo(dir);
    addRepo(dir);
    switchRepo(dir);
    toast(t("app.toast.initialized"));
  } catch (e) {
    showError(String(e));
  }
}

async function doClone() {
  const url = remoteUrlInput.value.trim();
  const parent = cloneParent.value;
  const name = cloneName.value.trim();
  if (!url || !parent || !name || cloneBusy.value) return;
  if (/[\\/:]/.test(name) || name === "." || name === "..") {
    cloneErr.value = t("app.clone.invalidName");
    return;
  }
  cloneBusy.value = true;
  cloneErr.value = "";
  cloneErrDetail.value = "";
  const dest = `${parent.replace(/[\\/]+$/, "")}/${name}`;
  try {
    await api.clone(url, dest);
    openModal.value = null;
    addRepo(dest);
    switchRepo(dest);
  } catch (e) {
    const h = humanize(String(e));
    cloneErr.value = h.msg;
    cloneErrDetail.value = h.detail ?? "";
  } finally {
    cloneBusy.value = false;
  }
}

// ---- 仓库选项卡与分组：状态、持久化、标签栏顺序、分组增删改 ----
// 实现见 src/composables/useRepoTabs.ts。这里只取「数据层」：分组下拉、管理弹窗的
// 显隐、拖拽高亮仍在本文件 —— 它们依赖 itemDrag 与 overlay 登记，留在一起更清楚。
const {
  repos,
  groupList,
  hiddenGroups,
  barOrder,
  visibleBarOrder,
  repoByPath,
  repoCrumb,
  groupCount,
  isGroupActive,
  addRepo,
  toggleGroupHidden,
  syncGroupBarOrder,
  deleteGroup,
  addMember,
  addMembers,
  removeMember,
  groupModal,
  groupNameDraft,
  groupModalErr,
  groupPicks,
  groupModalOpen,
  groupModalMode,
  openGroupCreate,
  openGroupRename,
  confirmGroupModal,
} = useRepoTabs({ repo });

// ---- 切换仓库选项卡的方向性入场动画 ----
// 方向看标签栏里的可见顺序（与 Ctrl+Tab 同一套取法）：新仓库在旧仓库右边 → 内容从右滑入，
// 左边则从左滑入；旧仓库不在标签栏（被收进分组 / 首次打开）或顺序未变时只淡入。
const repoSwitchDir = ref<-1 | 0 | 1>(0);
// 动画开着时非空：三块区域的 class 由它派生。先置空再在下一帧挂上，是为了让同名
// animation 重新起播 —— 只改数据不摘类，CSS 认为动画已经跑完，不会再触发。
// 不重挂载子树（:key 方案）是因为 HistoryGraph 的滚动位置和 ChangesPanel 的内部状态都要保留。
const repoAnimOn = ref(false);
const repoVisiblePaths = computed(() =>
  barOrder.value.filter((x): x is BarRepo => x.kind === "repo").map((x) => x.path),
);
const repoAnimClass = computed(() => {
  if (!repoAnimOn.value) return "";
  return repoSwitchDir.value > 0
    ? "repo-in-right"
    : repoSwitchDir.value < 0
      ? "repo-in-left"
      : "repo-in-fade";
});
let repoAnimSeq = 0;
let repoAnimTimer = 0;
watch(repo, async (next, prev) => {
  const seq = ++repoAnimSeq;
  clearTimeout(repoAnimTimer);
  repoAnimOn.value = false;
  repoSwitchDir.value = 0;
  // 关闭最后一个仓库：直接回空态，没有可播的内容
  if (!next) return;
  const order = repoVisiblePaths.value;
  const ni = order.indexOf(next);
  const oi = prev ? order.indexOf(prev) : -1;
  repoSwitchDir.value = ni >= 0 && oi >= 0 && ni !== oi ? (ni > oi ? 1 : -1) : 0;
  await nextTick(); // 等「摘类」这次渲染落到 DOM，再挂回去才能重新触发
  if (seq !== repoAnimSeq) return;
  repoAnimOn.value = true;
  // 170ms 时长 + 最大 40ms stagger，留一点余量后收掉 class，让元素回到无动画的常态
  repoAnimTimer = window.setTimeout(() => {
    if (seq === repoAnimSeq) repoAnimOn.value = false;
  }, 260);
});

// ---- 拖拽归组：仓库 tab 拖到文件夹上松手 = 收进该分组 ----
// 拖动期间用 elementFromPoint 命中检测文件夹并高亮；落在文件夹上时 Sortable 做的
// 中间排序会被 syncBar 修剪掉（仓库已带 group），无需回滚
const dragOverGroup = ref("");
const dragPointer = { x: 0, y: 0 };
function folderUnderPointer(x: number, y: number): string {
  const el = document.elementFromPoint(x, y);
  const folder = el?.closest("[data-group-folder]") as HTMLElement | null;
  return folder?.dataset.groupFolderName ?? "";
}
// ---- 手写「按住拖到某处松手」的指针拖拽（分组下拉成员 / 管理弹窗成员共用）----
// 不用 HTML5 DnD（WebView2 里不可靠），也不用 Sortable（这两处没有排序语义）。
// 标签栏那边的落点判定用元素矩形而不是 elementFromPoint：下拉浮层底下压着一层
// fixed inset-0 的背板（职责是接住「点外面关闭」），elementFromPoint 只会拿到背板。
// 拖拽机本体在 composables/useItemDrag.ts：松手补 click 的抑制、
// 5px 起拖阈值、拖拽中禁选文字都在那里，两个调用点共用一份。
const { itemDrag, itemDragged, startItemDrag } = useItemDrag({
  originOf: (path) => repoByPath.value.get(path)?.group ?? "",
});
// 标签栏上的落点：分组名 / ""（落在标签栏空白处 = 移出分组）/ null（没落在标签栏）
function folderAtPoint(x: number, y: number): string | null {
  const bar = document.querySelector("[data-tab-bar]");
  const r = bar?.getBoundingClientRect();
  if (!r || x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  for (const el of document.querySelectorAll<HTMLElement>("[data-group-folder-name]")) {
    const b = el.getBoundingClientRect();
    if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) {
      return el.dataset.groupFolderName ?? "";
    }
  }
  return "";
}
// 管理弹窗里的落点：弹窗内部没有竞争的背板，直接命中检测即可
function mgrGroupAtPoint(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  return el?.closest<HTMLElement>("[data-mgr-group]")?.dataset.mgrGroup ?? null;
}
// 管理弹窗成员行 mousedown：拖拽机在 App，子组件只把原始参数 emit 回来
function onMgrDragMember(e: MouseEvent, path: string, name: string) {
  startItemDrag(e, path, name, mgrGroupAtPoint, dropItem);
}
// 文件夹下拉成员行 mousedown：同样只做参数桥接
function onFolderDragMember(e: MouseEvent, path: string, name: string) {
  startItemDrag(e, path, name, folderAtPoint, dropItem);
}
// 统一的落点提交：null = 没落在任何能放的地方，什么都不做
function dropItem(path: string, target: string | null) {
  if (target === null) return;
  const r = repoByPath.value.get(path);
  if (!r) return;
  const to = target || null;
  if ((r.group ?? null) === to) return;
  if (to) addMember(to, path);
  else removeMember(path);
}
function onMemberClick(path: string) {
  if (itemDragged()) return;
  openFromFolder(path);
}
function onBarDragMove(e: MouseEvent) {
  dragPointer.x = e.clientX;
  dragPointer.y = e.clientY;
  dragOverGroup.value = folderUnderPointer(e.clientX, e.clientY);
}
// 仓库 tab 不允许排进文件夹的位置：悬停文件夹时 Sortable 不做任何腾位/换位，
// 松手归组完全交给 elementFromPoint 命中检测（否则 DOM 与 model 两次反向同步会打架）
function onBarMove(evt: { dragged?: HTMLElement; related?: HTMLElement }): boolean | void {
  const draggedIsRepo = !!evt.dragged?.dataset.repoPath;
  const relatedIsFolder = !!evt.related?.hasAttribute?.("data-group-folder");
  if (draggedIsRepo && relatedIsFolder) return false;
}
function onBarStart() {
  window.addEventListener("mousemove", onBarDragMove);
}
function onBarEnd(e: { item?: HTMLElement; originalEvent?: MouseEvent }) {
  window.removeEventListener("mousemove", onBarDragMove);
  dragOverGroup.value = "";
  const path = e.item?.dataset.repoPath;
  if (!path) return; // 拖的是文件夹（无 repo-path 标记）→ 纯排序
  const ev = e.originalEvent;
  const g = folderUnderPointer(ev?.clientX ?? dragPointer.x, ev?.clientY ?? dragPointer.y);
  if (g) {
    // 等 Sortable 的落子流程（含内部 model 同步与 DOM 复位）走完再归组，避免并发写坏 barOrder
    nextTick(() => addMember(g, path));
  }
}

// ---- 分组 CRUD（管理弹窗调用；成员变动后 syncBar 自动修标签栏）----
// 分组管理弹窗（渲染在 GroupManagerModal.vue）+ 文件夹下拉
const showGroupMgr = ref(false);
const folderDd = ref<{ x: number; y: number; group: string } | null>(null);
// 文件夹右键菜单：分组的新建/删除原先只能进管理弹窗做，而右键是这类「对象上的操作」
// 最顺手的入口，也补齐了「文件夹能点开却什么都不带」的空缺
const folderCtx = ref<{ x: number; y: number; group: string } | null>(null);
function openFolderCtx(e: MouseEvent, g: string) {
  folderDd.value = null;
  folderCtx.value = { x: e.clientX, y: e.clientY, group: g };
}
// 文件夹高亮：Sortable 拖仓库进来，或从下拉里拖成员出去悬停到某个文件夹时。
// 已经在这个分组里的不高亮 —— 落点没有变化，高亮会骗人
function folderHighlighted(name: string) {
  if (itemDrag.on && itemDrag.active && itemDrag.target === name) return itemDrag.from !== name;
  return dragOverGroup.value === name;
}
function mgrHighlighted(g: string) {
  if (!itemDrag.on || !itemDrag.active || itemDrag.target !== g) return false;
  return itemDrag.from !== g;
}
// 拖完松手时浏览器会在共同祖先上补一个 click：落在背板上会顺手把下拉/弹窗关掉。
// 这里挡一下，让用户能连着拖走好几个成员
function closeFolderDd() {
  if (itemDragged()) return;
  folderDd.value = null;
}
function closeGroupMgr() {
  if (itemDragged()) return;
  showGroupMgr.value = false;
}
// focus：从某个分组的入口（文件夹右键/下拉里的「管理分组」）进来时，
// 直接选中那个分组，省掉「打开弹窗再在左栏找它」的一步
const groupMgrFocus = ref("");
function openGroupMgr(focus = "") {
  folderDd.value = null;
  groupMgrFocus.value = focus;
  showGroupMgr.value = true;
}
function toggleFolder(g: string, ev: MouseEvent | KeyboardEvent) {
  if (folderDd.value?.group === g) {
    folderDd.value = null;
    return;
  }
  const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  folderDd.value = {
    x: Math.min(rect.left, window.innerWidth - 268),
    y: rect.bottom + 4,
    group: g,
  };
  // 打开后滚当前仓库进视野的逻辑在 FolderDropdown 内（nextTick + watch(dd)）
}
function openFromFolder(path: string) {
  folderDd.value = null;
  switchRepo(path);
}
function askDeleteGroup(g: string) {
  openConfirm({
    title: t("app.group.deleteTitle"),
    okText: t("app.group.deleteOk"),
    body: t("app.group.deleteBody", { group: g, count: groupCount(g) }),
    ok: async () => {
      deleteGroup(g);
      toast(t("app.group.deletedToast", { group: g }));
    },
  });
}

// ---- 分支别名：独立归一化主工作树身份；置顶和旧备注保留原仓库键 ----
const pinKey = computed(() => repoPinKey(worktrees.value, repo.value));
const aliasKey = computed(() => repoAliasKey(worktrees.value, repo.value));
const noteStore = ref(parseNoteStore(readJsonObject<Record<string, unknown>>(NOTE_STORE_KEY, {})));
watch(noteStore, (v) => localStorage.setItem(NOTE_STORE_KEY, JSON.stringify(v)), { deep: true });
const notes = computed(() => notesOf(noteStore.value, pinKey.value));
const aliasStore = ref(parseAliasStore(readJsonObject<Record<string, unknown>>(ALIAS_STORE_KEY, {})));
const aliases = computed(() => aliasesOf(aliasStore.value, aliasKey.value));

function aliasOf(b: Branch): string {
  return b.remote ? "" : metadataOf(aliases.value, b.name);
}
function pinnedChipTitle(b: Branch): string {
  const base = t("app.branch.pinnedChipTitle", { name: b.name });
  const alias = aliasOf(b);
  return alias ? `${t("branches.alias.aliasLine", { alias })}\n${base}` : base;
}
function pinnedChipLabel(b: Branch): string {
  const base = b.current
    ? t("app.branch.currentChipLabel", { name: b.name })
    : t("app.branch.switchChipLabel", { name: b.name });
  const alias = aliasOf(b);
  return alias ? `${t("branches.alias.aliasLine", { alias })} · ${base}` : base;
}

function writeAliases(next: AliasStore): boolean {
  if (next === aliasStore.value) return true;
  try {
    persistAliasStore(localStorage, next);
    aliasStore.value = next;
    return true;
  } catch {
    return false;
  }
}
function cleanupBranchAlias(key: string, name: string) {
  if (!key || !writeAliases(removeAlias(aliasStore.value, key, name))) {
    toast(t("branches.alias.cleanupFailed"), "warn");
  }
}

const branchAliasEdit = ref<{ name: string; draft: string; pending: boolean; failure: string; source?: HTMLElement } | null>(null);
const branchAliasOpen = computed({
  get: () => !!branchAliasEdit.value,
  set: (open) => { if (!open) branchAliasEdit.value = null; },
});
const branchAliasDraft = computed({
  get: () => branchAliasEdit.value?.draft ?? "",
  set: (draft) => {
    const edit = branchAliasEdit.value;
    if (edit && !edit.pending) {
      edit.draft = draft;
      edit.failure = "";
    }
  },
});
const branchAliasValidation = computed(() =>
  validateAlias(branchAliasDraft.value, branchAliasEdit.value?.name ?? "", aliases.value, branchList.value),
);
const branchAliasError = computed(() => aliasValidationMessage(branchAliasValidation.value.error));
const canSaveBranchAlias = computed(() => {
  const { value, error } = branchAliasValidation.value;
  return !error && value !== metadataOf(aliases.value, branchAliasEdit.value?.name ?? "");
});
function aliasValidationMessage(error: ReturnType<typeof validateAlias>["error"]): string {
  switch (error) {
    case "singleLine": return t("branches.alias.singleLine");
    case "tooLong": return t("branches.alias.tooLong");
    case "collision": return t("branches.alias.collision");
    default: return "";
  }
}
function hasLocalBranch(name: string, list = branchList.value) {
  return list.some((b) => !b.remote && b.name === name);
}
let aliasScopeVersion = 0;
watch([repo, aliasKey], () => {
  aliasScopeVersion++;
  branchAliasOpen.value = false;
}, { flush: "sync" });
watch(branchList, (list) => {
  if (branchAliasEdit.value && !hasLocalBranch(branchAliasEdit.value.name, list)) branchAliasOpen.value = false;
}, { flush: "sync" });

function openBranchAlias(b: Branch, source?: HTMLElement) {
  if (!aliasKey.value || busy.value || b.remote || !hasLocalBranch(b.name)) return;
  source?.focus({ preventScroll: true });
  branchAliasEdit.value = { name: b.name, draft: aliasOf(b), pending: false, failure: "", source };
}
// 空字符串表示实际落盘；undefined 表示请求已失效或无改动。
async function updateBranchAlias(name: string, remove: boolean, raw = "", isCurrent = () => true): Promise<string | undefined> {
  const scope = { path: repo.value, key: aliasKey.value };
  const version = aliasScopeVersion;
  if (!scope.key || busy.value || !hasLocalBranch(name)) return t("branches.alias.unavailable");
  // LRU / 刷新快照可能滞后于终端：提交前重读 refs，不用界面快照决定是否写入。
  let list: Branch[];
  try {
    list = await api.branches(scope.path);
  } catch {
    return t("branches.alias.unavailable");
  }
  if (!isCurrent() || version !== aliasScopeVersion
    || !aliasScopeMatches(scope, { path: repo.value, key: aliasKey.value })) return;
  if (busy.value || !hasLocalBranch(name, list)) return t("branches.alias.unavailable");
  const before = aliasStore.value;
  const values = aliasesOf(before, scope.key);
  if (!remove) {
    const { error } = validateAlias(raw, name, values, list);
    if (error) return aliasValidationMessage(error);
  }
  const next = remove ? removeAlias(before, scope.key, name) : setAlias(before, scope.key, name, raw, list);
  if (next === before) return;
  if (!writeAliases(next)) return t("branches.alias.storageFailed");
  toast(remove ? t("branches.alias.removed") : t("branches.alias.saved"), remove ? "info" : "success");
  return "";
}
async function submitBranchAlias(remove: boolean) {
  const edit = branchAliasEdit.value;
  if (!edit || edit.pending || (!remove && !canSaveBranchAlias.value)) return;
  edit.pending = true;
  edit.failure = "";
  const version = aliasScopeVersion;
  const failure = await updateBranchAlias(edit.name, remove, edit.draft, () => branchAliasEdit.value === edit);
  if (branchAliasEdit.value !== edit) return;
  if (failure) {
    edit.pending = false;
    edit.failure = failure;
    return;
  }
  const closingDialog = document.activeElement?.closest('[aria-labelledby="dlg-branch-alias-title"]');
  branchAliasOpen.value = false;
  if (failure === "") void restoreBranchSearchFocus(edit.name, edit.source, version, closingDialog);
}

async function restoreBranchSearchFocus(name: string, source: HTMLElement | undefined, version: number, closingDialog?: Element | null) {
  if (!source || !branchFilter.value.trim()) return;
  await nextTick();
  if (version !== aliasScopeVersion || leftFold.value || !branchFilter.value.trim()) return;
  // 最后一颗置顶仍可能在离场动画里，不能只看 source.isConnected。
  if (pinnedFiltered.value.some((b) => b.name === name) || localBranches.value.some((b) => b.name === name)) return;
  const active = document.activeElement;
  if (active !== document.body && active !== source && !closingDialog?.contains(active)) return;
  if (Object.values(overlayLayers).some((layer) => layer.open())
    || branchMenu.value || branchGroupMenu.value || tagMenu.value || tagHeaderMenu.value || aheadMenu.value || flowMenu.value
    || commitCtx.value || tabCtx.value || folderCtx.value || remoteCtx.value) return;
  branchSearchEl.value?.querySelector("input")?.focus({ preventScroll: true });
}

// ---- 快速切换器（Ctrl+P 切仓库 / Ctrl+B 切分支）----
// 实现见 src/composables/useSwitcher.ts；mruPaths 的写入点仍在下面（切仓库、关选项卡、启动播种）
const {
  mruPaths,
  showSwitcher,
  switcherQuery,
  switcherIndex,
  switcherResults,
  openSwitcher,
  pickSwitcher,
  onSwitcherKeydown,
  showBranchSwitcher,
  bsQuery,
  bsIndex,
  bsResults,
  openBranchSwitcher,
  pickBranch,
  onBranchSwitcherKeydown,
} = useSwitcher({
  repos,
  branchList,
  branchNotes: notes,
  branchAliases: aliases,
  hasRepo: () => !!repo.value,
  onPickRepo: (path) => switchRepo(path),
  onPickBranch: (b) => switchBranch(b),
});

// 切仓库是「导航」，不是「改动」，不该被正在跑的操作挡住。
// 之前这里是 `if (path === repo.value || busy.value) return;` —— 而 Ctrl+Tab / Ctrl+数字
// 一直走 activate() 直接切、根本不看 busy，于是鼠标点选项卡在操作期间毫无反应
// （而且没有任何提示，看起来就像「点了没生效」）。
// 两者现在对齐：都允许切。安全性由各处已有的仓库身份守卫保证 ——
// refresh / fetchLog / loadMorePage / activate 都做了 path 快照比对，
// executeFlow 也会在发现仓库变了时中止工作流。
function switchRepo(path: string) {
  if (path === repo.value) return;
  activate(path);
}

// 批次弹窗里「切到该仓库」：切完把弹窗收起来 —— 它是全屏遮罩，不收起就看不见刚切过去的
// 仓库。批次还在跑时 closeWfBatch 只隐藏；跑完若有失败会自己重新弹出来，成功则只留 toast
function switchRepoFromBatch(path: string) {
  switchRepo(path);
  closeWfBatch();
}

// 关闭选项卡会把仓库从 gz.repos（持久化列表）里摘掉，重开必须再走一次系统目录选择框——
// 恢复成本远高于一次确认。按项目既有约定（「丢失一条已保存记录」类操作都要确认，
// 例如删除分支、删除工作流），这里也走确认框；磁盘上的仓库本身不受影响。
function askCloseTab(path: string) {
  const r = repoByPath.value.get(path);
  if (!r) return;
  openConfirm({
    title: t("app.tab.closeTitle"),
    okText: t("app.tab.closeOk"),
    body: t("app.tab.closeBody", { name: r.name }),
    ok: async () => doCloseTab(path),
  });
}

function doCloseTab(path: string) {
  const i = repos.value.findIndex((r) => r.path === path);
  if (i === -1) return;
  const name = repos.value[i].name;
  const wasActive = repos.value[i].path === repo.value;
  cacheDrop(path); // 关闭的选项卡不占 LRU 名额
  mruPaths.value = mruPaths.value.filter((p) => p !== path);
  repos.value.splice(i, 1); // syncBar 自动修剪 barOrder 条目
  toast(t("app.tab.closedToast", { name }));
  if (wasActive) {
    // 关闭的是当前仓库：优先切到标签栏第一个可见仓库；都收进分组了就落到任一剩余仓库
    const firstBar = barOrder.value.find((e) => e.kind === "repo");
    const next =
      firstBar && repoByPath.value.has(firstBar.path) ? firstBar.path : (repos.value[0]?.path ?? "");
    return activate(next, { afterClose: true });
  }
}

// 选项卡重命名（右键菜单 → 弹窗输入）、右键菜单；拖动排序交给 vue-draggable-plus。
// 分组的增删改查集中在标签栏右侧按钮的弹窗里，选项卡右键只保留仓库自身操作
const renameTarget = ref(""); // 目标仓库 path
const renameDraft = ref("");
// 弹窗 open 由 renameTarget 推导（打开时非空，关闭即清空）：
// 状态留在 App.vue，overlayLayers.tabRename 与 Esc 分层关闭才不会失联
const tabRenameOpen = computed({
  get: () => !!renameTarget.value,
  set: (v) => {
    if (!v) renameTarget.value = "";
  },
});
const tabCtx = ref<{ x: number; y: number; path: string } | null>(null);
// 选项卡右键菜单的锚点：坐标由 MouseEvent 提供，菜单本身仍在 App 渲染
function openTabCtx(e: MouseEvent, path: string) {
  tabCtx.value = { x: e.clientX, y: e.clientY, path };
}

function openRenameModal() {
  const r = repoByPath.value.get(tabCtx.value!.path);
  if (!r) return;
  renameTarget.value = r.path;
  renameDraft.value = r.name;
  tabCtx.value = null;
}
function confirmRename() {
  const name = renameDraft.value.trim();
  const r = repoByPath.value.get(renameTarget.value);
  if (r && name) r.name = name;
  renameTarget.value = "";
}
// 关闭其他可见选项卡；分组内仓库是「归档」状态，不受影响。
// 一次可能关掉多个，且它们都会从 gz.repos 里消失，所以先确认（文案里给数量）
function askCloseOthers(path: string) {
  const keep = repoByPath.value.get(path);
  if (!keep) return;
  tabCtx.value = null;
  const n = repos.value.filter((r) => !r.group && r.path !== path).length;
  if (!n) {
    toast(t("app.tab.noOthers"), "info");
    return;
  }
  openConfirm({
    title: t("app.tab.closeOthersTitle"),
    okText: t("app.tab.closeOthersOk"),
    body: t("app.tab.closeOthersBody", { count: n }),
    ok: async () => doCloseOthers(path),
  });
}
function doCloseOthers(path: string) {
  const keep = repoByPath.value.get(path);
  if (!keep) return;
  repos.value = repos.value.filter((r) => r.group || r.path === path);
  if (keep.path !== repo.value) activate(keep.path);
  tabCtx.value = null;
}

// 窗口聚焦时自动刷新
const filter = ref("");
type DiffState = { kind: "file"; target: DiffTarget } | { kind: "commit"; target: CommitTarget };
const diffState = ref<DiffState | null>(null);
const showSettings = ref(false);
const showSettingsTab = ref<string | undefined>(undefined);
function openRemoteSettings() {
  showSettingsTab.value = "remote";
  showSettings.value = true;
}
// 右栏身份胶囊：身份预设目前只有设置页这一个入口，点胶囊直接落到「用户信息」
function openIdentitySettings() {
  showSettingsTab.value = "user";
  showSettings.value = true;
}
// 设置里保存了 origin：立即同步远程来源，再走统一刷新（上游/ahead 状态可能随之变化）。
// 保存是异步的，期间用户可能切走仓库，旧仓库的地址不能写进当前仓库。
function onRemoteChanged(savedRepo: string, url: string) {
  if (savedRepo !== repo.value) return;
  remoteRaw.value = url;
  refresh();
}
// 冲突文件用系统默认应用打开：只读动作，不需要刷新，失败直接给人话和操作方向。
// 用菜单所属仓库而不是当前仓库——切换选项卡后旧菜单仍可能残留。
function openConflictFile(fromRepo: string, path: string) {
  api.openRepoPath(fromRepo, path).catch((e) => showError(String(e)));
}
// per-repo 的远程链接 / MR 模板平时在 refresh 里读；设置保存后立刻同步一次，
// 否则刚配好的链接要等下一次仓库刷新才生效。
watch(showSettings, (open) => {
  if (open || !repo.value) return;
  remoteLink.value =
    readJsonObject<Record<string, string>>("gz.remoteLinks", {})[repo.value] ?? "";
});

// 历史行右键菜单：复制 hash / checkout / revert
const commitCtx = ref<{ x: number; y: number; c: LogEntry } | null>(null);
function copyText(text: string) {
  navigator.clipboard.writeText(text).catch(() => showError(t("common.copyFailed")));
}
function copyHash(hash: string) {
  copyText(hash);
}
function onCommitMenu(p: { x: number; y: number; c: LogEntry }) {
  commitCtx.value = p;
}

// ---- 历史区多选批量操作 ----
// 清单沿用推送预览的 details 结构；hash 截短给眼睛看，完整值留在事件参数里
function batchDetail(hash: string): { hash: string; text: string } {
  const c = commits.value.find((x) => x.hash === hash);
  return { hash: hash.slice(0, 10), text: c?.subject ?? "" };
}

// 顺序执行，遇错即停：中途失败通常意味着冲突，继续跑只会把索引搅得更乱。
// 已完成的个数写进 toast，随后把原始错误交给 run()（它负责刷新 + showError）
async function runBatch(
  hashes: string[],
  op: (hash: string) => Promise<unknown>,
  verb: string,
) {
  for (let i = 0; i < hashes.length; i++) {
    try {
      await op(hashes[i]);
    } catch (e) {
      toast(t("app.batch.partial", { verb, done: i, total: hashes.length }));
      throw e;
    }
  }
  toast(t("app.batch.complete", { verb, count: hashes.length }));
}

function onBatchCherryPick(hashes: string[]) {
  if (!hashes.length) return;
  openConfirm({
    title: t("app.batch.cherryTitle", { count: hashes.length }),
    okText: "Cherry-pick",
    okVariant: "default",
    body: t("app.batch.cherryBody", { branch: status.value?.branch ?? "" }),
    details: hashes.map(batchDetail),
    note: t("app.batch.stopOnConflict"),
    action: "batchCherryPick",
    ok: () =>
      runBatch(hashes, (h) => api.cherryPick(repo.value, h), t("app.batch.verbCherryPick")),
  });
}

function onBatchRevert(hashes: string[]) {
  if (!hashes.length) return;
  openConfirm({
    title: t("app.batch.revertTitle", { count: hashes.length }),
    okText: "Revert",
    body: t("app.batch.revertBody", { branch: status.value?.branch ?? "" }),
    details: hashes.map(batchDetail),
    note: t("app.batch.stopOnConflict"),
    action: "batchRevert",
    ok: () => runBatch(hashes, (h) => api.revert(repo.value, h), t("app.batch.verbRevert")),
  });
}

function onSquashRange(p: { base: string; hashes: string[]; subjects: string[] }) {
  if (!p.hashes.length) return;
  openConfirm({
    title: t("app.squash.title", { count: p.hashes.length }),
    okText: t("app.squash.ok"),
    body: t("app.squash.body", { count: p.hashes.length }),
    details: p.hashes.map((h, i) => ({ hash: h.slice(0, 10), text: p.subjects[i] ?? "" })),
    input: {
      label: t("app.squash.inputLabel"),
      placeholder: t("app.squash.inputPlaceholder"),
      initial: p.subjects.join("; "),
    },
    note: t("app.squash.note"),
    action: "squashRange",
    ok: () => api.squashRange(repo.value, p.base, confirmText.value),
  });
}

// 导出 patch：无损操作，不弹确认框，直接选保存位置。
// 先捕获仓库路径：原生保存对话框打开期间用户仍可能切走选项卡
async function onExportPatch(p: { base: string; head: string; count: number }) {
  const targetRepo = repo.value;
  try {
    const target = await saveDialog({
      title: t("app.exportPatch.dialogTitle"),
      defaultPath: `patch-${p.head.slice(0, 8)}-${p.count}.patch`,
      filters: [{ name: "Patch", extensions: ["patch", "diff"] }],
    });
    if (!target) return;
    const text = await api.diffRange(targetRepo, p.base, p.head);
    await api.writeTextFile(target, text);
    toast(t("app.exportPatch.toast", { count: p.count }));
  } catch (e) {
    showError(String(e));
  }
}

// 比较 A..B：数据由弹窗自己并行拉（diff + 提交清单），这里只存参数
const rangeDiff = ref<{ a: string; b: string; aSubject: string; bSubject: string } | null>(null);
function onCompareRange(p: { a: string; b: string; aSubject: string; bSubject: string }) {
  rangeDiff.value = p;
}

// Review / Release Notes 的生成、缓存与保存都抽到 composables/useAiPanel.ts
const {
  reviewBusy,
  reviewOpen,
  reviewText,
  reviewErr,
  reviewSaved,
  startReview,
  saveReviewToFile,
  notesOpen,
  notesBusy,
  notesText,
  notesErr,
  notesSaved,
  notesFrom,
  notesOptions,
  openReleaseNotes,
  genReleaseNotes,
  saveNotesToFile,
  dropReviewCache,
} = useAiPanel({
  repo,
  status,
  // tags 声明在下方「标签」一节，用取值函数传，避免初始化顺序依赖
  tags: () => tags.value,
  showSettingsTab,
  showSettings,
  showError,
});


// ---- 分支树：本地 / 按远程前缀分组，可折叠 ----
// 分支面板视图切换：目录树 ↔ 平铺。与变更列表的 changeView 各自独立
// （「变更想平铺、分支想分层」是很常见的组合），偏好同样存 settings 跨重启保留。
function toggleBranchView() {
  settings.branchView = settings.branchView === "flat" ? "tree" : "flat";
}
// "gz:tags"（侧栏标签组）默认收起，键带前缀避免与分支树节点撞名
const collapsedGroups = ref(new Set<string>(["gz:tags"]));
function toggleGroup(g: string) {
  const next = new Set(collapsedGroups.value);
  if (next.has(g)) next.delete(g);
  else next.add(g);
  collapsedGroups.value = next;
}
// 分支模糊搜索：过滤后建树（匹配叶子保留，祖先自动带上）。
// 建树与分组都是纯函数，实现与自检在 branchTree.ts，这里只接状态。
const branchFilter = ref("");
const branchSearchEl = ref<HTMLElement | null>(null);

// ---- 本地分支置顶：按主工作树身份保存，同一仓库的 worktree 共用一份 ----
// 存储只由用户动作（置顶/取消/重命名/删除）改写；切库加载中或读取失败的空气列表
// 不会修剪任何置顶项，外部删除的分支只是不再显示。
const pinStore = ref(parsePinStore(readJsonObject<Record<string, unknown>>(PIN_STORE_KEY, {})));
watch(pinStore, (v) => localStorage.setItem(PIN_STORE_KEY, JSON.stringify(v)), { deep: true });
const pins = computed(() => pinsOf(pinStore.value, pinKey.value));
// 置顶胶囊：按点选顺序显示仍存在的本地分支；搜索时只显示命中的
const pinnedFiltered = computed(() =>
  searchPinned(pins.value, branchList.value, branchFilter.value, notes.value, aliases.value),
);
// 搜索时同一分支只出现一次：已显示在置顶胶囊里的分支从原树剔除。
// 普通浏览保留原树中的完整位置（置顶只是顶部的快捷入口）。
const localBranches = computed(() =>
  treeBranches(pins.value, branchList.value, branchFilter.value, notes.value, aliases.value),
);
// 高亮锚点归属：点置顶胶囊走胶囊，树/远程/键盘/程序入口走原树。
// 两个区域会同时渲染当前分支的锚点，不能让 querySelector 永远选中置顶那一个。
const pinCurrentName = ref("");

function togglePinned(b: Branch) {
  const key = pinKey.value;
  if (!key || b.remote) return;
  pinStore.value = isPinned(pinStore.value, key, b.name)
    ? unpinBranch(pinStore.value, key, b.name)
    : pinBranch(pinStore.value, key, b.name);
}

// 当前分支在原树里是否真的渲染：搜索去重、组收起、目录折叠都会让它消失。
// 这时如果它仍在置顶胶囊里，高亮要交给胶囊，不能整块隐藏。
const currentLocalBranch = computed(() => branchList.value.find((b) => b.current && !b.remote));
const currentInTree = computed(() =>
  branchVisibleInTree(
    currentLocalBranch.value,
    localBranches.value,
    collapsedGroups.value,
    settings.branchView,
  ),
);
const pinMarkerName = computed(() =>
  pinHighlightName(pinCurrentName.value, currentLocalBranch.value, currentInTree.value),
);
// 置顶胶囊带在 DOM 中排在本地组之前：点胶囊时两处都会渲染当前分支，高亮层靠
// querySelector 取第一个锚点，因此命中胶囊。调整这些分组的渲染顺序时要同步复核。
// 当前分支在远程不存在（无上游）→ 状态栏提示，Push 时也会自动 -u 建立跟踪
const currentBranchNoUpstream = computed(() => {
  const b = branchList.value.find((x) => x.current && !x.remote);
  return !!b && !b.upstream;
});
const localNodes = computed(() => buildNodes(localBranches.value, "local:"));
const remoteGroups = computed(() =>
  groupRemotes(matchBranches(branchList.value, branchFilter.value)),
);
// 远程组默认收起：记「展开」集合而不是折叠集合
const openRemotes = ref(new Set<string>());
function toggleRemote(p: string) {
  const next = new Set(openRemotes.value);
  if (next.has(p)) next.delete(p);
  else next.add(p);
  openRemotes.value = next;
}
// 远程组内去掉远程前缀再建树：剥前缀与保留 originName 的规则在 branchTree.ts，
// 那条规则曾经写错过一次（双击 release/dev 被 checkout 成 pathspec 'dev'，见 BUGS.md）。
// 这里一次算好节点表：模板在 v-for 里直接调的话，每次重渲染都会把所有远程组重建一遍。
const remoteNodeMap = computed(() => {
  const map = new Map<string, BNode[]>();
  for (const [prefix, list] of remoteGroups.value) map.set(prefix, remoteNodesOf(list, prefix));
  return map;
});

// ---- 标签：侧栏标签组（推送/删除）+ 新建弹窗；历史行右键可对任意提交建 tag ----
const tags = ref<TagEntry[]>([]);
const tagsFiltered = computed(() => {
  const q = branchFilter.value.trim().toLowerCase();
  if (!q) return tags.value;
  return tags.value.filter((t) => t.name.toLowerCase().includes(q));
});
function tagTooltip(tag: TagEntry): string {
  const kind = tag.annotated ? t("app.branch.tagAnnotated") : t("app.branch.tagLightweight");
  return (
    t("app.branch.tagTooltipMain", {
      kind,
      date: relDateText(tag.date),
      target: tag.target.slice(0, 10),
    }) +
    (tag.message ? "\n" + tag.message : "") +
    t("app.branch.tagTooltipMore")
  );
}
const showCreateTag = ref(false);
const newTagName = ref("");
const newTagMsg = ref("");
const tagTarget = ref<string | null>(null); // null = 打在当前 HEAD

function openCreateTag(target?: string) {
  if (!repo.value) return;
  newTagName.value = "";
  newTagMsg.value = "";
  tagTarget.value = target ?? null;
  showCreateTag.value = true;
}
function confirmCreateTag() {
  const name = newTagName.value.trim();
  if (!name || busy.value) return;
  const t = tagTarget.value;
  showCreateTag.value = false;
  run(() => api.tagCreate(repo.value, name, newTagMsg.value || undefined, t || undefined));
}
function askDeleteTag(name: string) {
  openConfirm({
    title: t("app.tag.deleteTitle"),
    okText: t("app.tag.deleteOk"),
    body: t("app.tag.deleteBody", { name }),
    ok: () => api.tagDelete(repo.value, name),
  });
}
function pushTag(name: string) {
  if (busy.value || !repo.value) return;
  const path = repo.value;
  run(async () => {
    await api.tagPush(path, name);
    // 推送成功即证明远程有它，省掉下一次右键时的重复检查
    if (repo.value === path && remoteTagsState.value === "ready") {
      remoteTagNames.value = new Set([...remoteTagNames.value, name]);
    }
    toast(t("app.tag.pushed", { name }));
  }, "tagPush");
}

// ---- 标签：远程状态 / 推送全部 / 删除远程 / 重命名 ----
// 远程标签列表按需拉取：只在打开标签右键菜单时查一次，不做常驻网络请求。
const remoteTagNames = ref(new Set<string>());
const remoteTagsState = ref<RemoteTagsState>("idle");
let remoteTagsSeq = 0;

async function loadRemoteTags() {
  const path = repo.value;
  const seq = ++remoteTagsSeq;
  if (!path || !remoteRaw.value) {
    remoteTagNames.value = new Set();
    remoteTagsState.value = "ready";
    return;
  }
  remoteTagsState.value = "loading";
  try {
    const list = await api.tagRemoteList(path);
    // 仓库已切换 / 已有更新的一次检查：丢弃过期结果
    if (repo.value !== path || seq !== remoteTagsSeq) return;
    remoteTagNames.value = new Set(list);
    remoteTagsState.value = "ready";
  } catch {
    if (repo.value !== path || seq !== remoteTagsSeq) return;
    remoteTagsState.value = "error";
  }
}

// 切仓库时清空：上一个仓库的远程标签不能拿来判断新仓库的菜单
watch(repo, () => {
  remoteTagsSeq += 1;
  remoteTagNames.value = new Set();
  remoteTagsState.value = "idle";
});

function openTagMenu(e: MouseEvent, name: string) {
  tagMenu.value = { x: e.clientX, y: e.clientY, name };
  void loadRemoteTags();
}

function pushAllTags() {
  if (busy.value || !repo.value || !remoteRaw.value) return;
  const path = repo.value;
  run(async () => {
    await api.tagPushAll(path);
    // 远程标签集合可能变了：下次打开菜单重新检查
    if (repo.value === path) remoteTagsState.value = "idle";
    toast(t("app.tag.pushAllToast"));
  }, "tagPushAll");
}

function askDeleteRemoteTag(name: string) {
  openConfirm({
    title: t("app.tag.deleteRemoteTitle"),
    okText: t("app.tag.deleteRemoteOk"),
    body: t("app.tag.deleteRemoteBody", { name }),
    ok: async () => {
      const path = repo.value;
      await api.tagRemoteDelete(path, name);
      if (repo.value === path) {
        remoteTagNames.value = new Set([...remoteTagNames.value].filter((n) => n !== name));
      }
      toast(t("app.tag.deletedRemote", { name }));
    },
  });
}

const tagRename = ref<{ oldName: string; draft: string } | null>(null);
const tagRenameOpen = computed({
  get: () => !!tagRename.value,
  set: (v) => {
    if (!v) tagRename.value = null;
  },
});
const tagRenameDraft = computed({
  get: () => tagRename.value?.draft ?? "",
  set: (v) => {
    if (tagRename.value) tagRename.value.draft = v;
  },
});
const tagRenameError = computed(() => {
  const r = tagRename.value;
  if (!r) return "";
  return validateTagRename(r.oldName, r.draft.trim(), tags.value.map((t) => t.name));
});
const tagRenameHint = computed(() =>
  renameRemoteHint(
    remoteTagsState.value,
    tagRename.value ? remoteTagNames.value.has(tagRename.value.oldName) : false,
  ),
);

function openRenameTag(name: string) {
  tagRename.value = { oldName: name, draft: name };
}

function confirmTagRename() {
  const r = tagRename.value;
  if (!r) return;
  const newName = r.draft.trim();
  if (validateTagRename(r.oldName, newName, tags.value.map((t) => t.name))) return;
  const path = repo.value;
  const wasRemote = remoteTagNames.value.has(r.oldName);
  tagRename.value = null;
  run(async () => {
    await api.tagRename(path, r.oldName, newName);
    toast(
      wasRemote
        ? t("app.tag.renamedRemote", { name: newName, oldName: r.oldName })
        : t("app.tag.renamed", { name: newName }),
      wasRemote ? "warn" : "success",
    );
  }, "tagRename");
}

// ---- M11 交互手感：右键菜单 / 侧栏折叠 / 分支切换器 / 拖拽打开 ----
// 行主操作（单击切换）不进菜单；危险操作换入口不换确认

const branchMenu = ref<{ x: number; y: number; b: Branch; target: HTMLElement } | null>(null);
function openBranchMenu(b: Branch, event: MouseEvent) {
  const target = event.currentTarget as HTMLElement;
  const rect = target.getBoundingClientRect();
  const atPointer = event.clientX || event.clientY;
  branchMenu.value = { x: atPointer ? event.clientX : rect.left, y: atPointer ? event.clientY : rect.bottom, b, target };
}
watch(repo, () => (branchMenu.value = null), { flush: "sync" });
function branchMenuItems(b: Branch): MenuItem[] {
  // 新建 MR：源 = 当前分支，目标 = 右键的这个分支。
  // 右键当前分支自己没意义（合到自己），禁用；也没有远程仓库时构造不出链接。
  const mrItem: MenuItem = {
    label: t("app.branchMenu.newMr"),
    disabled: b.current || !remoteRaw.value || !currentBranchName.value,
    fn: () => openMrTo(b),
  };
  if (b.remote) {
    const full = fullName(b);
    return [
      // 主操作进菜单：远程分支单击不再切换，双击与菜单两个入口都要能到
      {
        label: t("app.branchMenu.checkoutLocal"),
        disabled: busy.value,
        fn: () => switchBranch(b),
      },
      { label: t("app.branchMenu.copyName"), fn: () => copyText(full) },
      { separator: true, label: "" },
      mrItem,
      { separator: true, label: "" },
      { label: t("app.branchMenu.deleteRemote"), danger: true, fn: () => askDelete(b) },
    ];
  }
  const cur = b.current;
  return [
    {
      label: isPinned(pinStore.value, pinKey.value, b.name)
        ? t("app.branchMenu.unpin")
        : t("app.branchMenu.pin"),
      disabled: !pinKey.value,
      fn: () => togglePinned(b),
    },
    {
      label: aliasOf(b) ? t("branches.alias.editMenu") : t("branches.alias.setMenu"),
      disabled: !aliasKey.value || busy.value,
      fn: () => {
        const menu = branchMenu.value;
        if (menu?.b === b) openBranchAlias(b, menu.target);
      },
    },
    ...(aliasOf(b) ? [{
      label: t("branches.alias.remove"),
      disabled: !aliasKey.value || busy.value,
      fn: async () => {
        const menu = branchMenu.value;
        if (menu?.b !== b) return;
        const source = menu.target;
        source.focus({ preventScroll: true });
        const version = aliasScopeVersion;
        const failure = await updateBranchAlias(b.name, true);
        if (failure) toast(failure, "warn");
        else if (failure === "") void restoreBranchSearchFocus(b.name, source, version);
      },
    }] : []),
    { label: t("app.branchMenu.copyName"), fn: () => copyText(b.name) },
    {
      label: t("app.branchMenu.rename"),
      disabled: cur || busy.value,
      fn: () => {
        const path = repo.value;
        if (!path || branchMenu.value?.b !== b || busy.value || !hasLocalBranch(b.name)) return;
        branchRename.value = { name: b.name, draft: b.name, path, key: pinKey.value, aliasKey: aliasKey.value };
      },
    },
    { separator: true, label: "" },
    { label: t("app.branchMenu.mergeIntoCurrent"), disabled: cur, fn: () => askMerge(b) },
    { label: t("app.branchMenu.mergeCurrentInto"), disabled: cur, fn: () => askMergeInto(b) },
    mrItem,
    { separator: true, label: "" },
    { label: t("app.branchMenu.delete"), danger: true, fn: () => askDelete(b) },
    {
      label: t("app.branchMenu.forceDelete"),
      danger: true,
      fn: () => {
        // 动作所属仓库与置顶身份在确认框打开时捕获，切库期间不会落到别的仓库头上
        const path = repo.value;
        const keys = { key: pinKey.value, aliasKey: aliasKey.value };
        openConfirm({
          title: t("app.branchMenu.forceDeleteTitle"),
          okText: t("app.branchMenu.forceDeleteOk"),
          body: t("app.branchMenu.forceDeleteBody", { name: b.name }),
          ok: () => deleteLocalBranch(path, b.name, true, keys),
        });
      },
    },
  ];
}
// 重命名：菜单触发 → 弹窗输入（替代原行内编辑）
const branchRename = ref<{ name: string; draft: string; path: string; key: string; aliasKey: string } | null>(null);
watch([repo, pinKey, aliasKey], () => (branchRename.value = null), { flush: "sync" });
watch(branchList, (list) => {
  if (branchRename.value && !hasLocalBranch(branchRename.value.name, list)) branchRename.value = null;
}, { flush: "sync" });
// 弹窗 open/draft 都由 branchRename 推导（状态留在 App.vue，
// overlayLayers.branchRename 与 Esc 分层关闭才不会失联）
const branchRenameOpen = computed({
  get: () => !!branchRename.value,
  set: (v) => {
    if (!v) branchRename.value = null;
  },
});
const branchRenameDraft = computed({
  get: () => branchRename.value?.draft ?? "",
  set: (v) => {
    if (branchRename.value) branchRename.value.draft = v;
  },
});
function confirmBranchRename() {
  const r = branchRename.value;
  const name = r?.draft.trim();
  branchRename.value = null;
  if (!r || !name || name === r.name || busy.value) return;
  const { path, key, name: oldName } = r;
  if (path !== repo.value || key !== pinKey.value || r.aliasKey !== aliasKey.value || !hasLocalBranch(oldName)) return;
  // Git 请求、成功后的本机记录和错误重试都使用打开弹窗时的仓库快照。
  run(async () => {
    await api.branchRename(path, oldName, name);
    if (key) {
      pinStore.value = renamePinned(pinStore.value, key, oldName, name);
      noteStore.value = renameNote(noteStore.value, key, oldName, name);
    }
    if (!r.aliasKey || !writeAliases(renameAlias(aliasStore.value, r.aliasKey, oldName, name))) {
      toast(t("branches.alias.cleanupFailed"), "warn");
    }
  });
}

const tagMenu = ref<{ x: number; y: number; name: string } | null>(null);
function tagMenuItems(name: string): MenuItem[] {
  const av = tagMenuAvailability({
    hasRemote: !!remoteRaw.value,
    busy: busy.value,
    remoteState: remoteTagsState.value,
    remoteHas: remoteTagNames.value.has(name),
  });
  return [
    { label: t("app.tagMenu.copyName"), fn: () => copyText(name) },
    { label: t("app.tagMenu.rename"), disabled: !av.rename, fn: () => openRenameTag(name) },
    { label: t("app.tagMenu.pushToOrigin"), disabled: !av.push, fn: () => pushTag(name) },
    { label: t("app.tagMenu.pushAll"), disabled: !av.pushAll, fn: pushAllTags },
    { separator: true, label: "" },
    {
      label: av.deleteRemoteLabel,
      danger: true,
      disabled: !av.deleteRemote,
      fn: () => askDeleteRemoteTag(name),
    },
    { label: t("app.tagMenu.delete"), danger: true, fn: () => askDeleteTag(name) },
  ];
}
// 标签组头右键：原 hover 图标（AI Release Notes / 新建）迁入菜单
const tagHeaderMenu = ref<{ x: number; y: number } | null>(null);

// ↑N 徽标下拉：徽标回归「指示 + 汇总入口」，破坏动作藏进菜单（仍有确认框兜底）
const aheadMenu = ref<{ x: number; y: number } | null>(null);
function aheadMenuItems(): MenuItem[] {
  const behind = status.value?.behind ?? 0;
  const items: MenuItem[] = [];
  // 待拉取的提交不在这个菜单里可操作（拉取走 Pull / chip），只作为同步状态的补充信息露出
  if (behind > 0) {
    items.push({ label: t("app.header.pendingPull", { count: behind }), disabled: true });
    items.push({ separator: true, label: "" });
  }
  items.push(
    {
      label: t("app.ahead.aiReview", { count: status.value?.ahead ?? 0 }),
      fn: () => startReview(),
    },
    // amend / 撤销提交后本地与远程分叉，普通 push 必被拒（non-fast-forward）——安全强推出口
    { label: t("app.ahead.forcePush"), fn: askForcePush },
    { label: t("app.ahead.discard"), danger: true, fn: askDiscardUnpushed },
  );
  return items;
}

// 同步 chip：有未推送提交时打开列表，否则直接拉取（保留 doPull 自身的确认与错误处理）。
// 菜单坐标从按钮本身量，键盘 Enter（clientX/Y 为 0）也能落在正确位置。
function onSyncChipClick(e: MouseEvent) {
  const ahead = status.value?.ahead ?? 0;
  if (ahead > 0) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    aheadMenu.value = { x: r.left, y: r.bottom + 4 };
    return;
  }
  if ((status.value?.behind ?? 0) > 0) doPull();
}

// 侧栏折叠：双击把手 / Ctrl+Shift+L|R，状态持久化
const leftFold = ref(localStorage.getItem("gz.fold.left") === "1");
const rightFold = ref(localStorage.getItem("gz.fold.right") === "1");
function toggleFold(side: "l" | "r") {
  if (side === "l") {
    leftFold.value = !leftFold.value;
    localStorage.setItem("gz.fold.left", leftFold.value ? "1" : "0");
  } else {
    rightFold.value = !rightFold.value;
    localStorage.setItem("gz.fold.right", rightFold.value ? "1" : "0");
  }
}

// 拖拽仓库文件夹进窗口 = 打开（非仓库目录给出明确提示）
const dragOver = ref(false);
async function openDropped(path: string) {
  // 确认框/批量删除弹窗开着时拖文件夹进来同样能换仓库 —— 遮罩挡不住 OS 级拖放，
  // 换了仓库再点确认，重置的就成了另一个仓库。
  if (confirmState.value || showBatchDelete.value) return;
  try {
    if (!(await api.checkRepo(path))) {
      showError(t("app.repo.notGitRepo", { name: path.split(/[\\/]/).pop() || path }));
      return;
    }
    addRepo(path);
    await switchRepo(path);
  } catch (e) {
    showError(String(e));
  }
}
let unDrag: (() => void) | null = null;
onMounted(async () => {
  try {
    unDrag = await getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "drop") {
        dragOver.value = false;
        const p = e.payload.paths[0];
        if (p) openDropped(p);
      } else {
        dragOver.value = e.payload.type !== "leave";
      }
    });
  } catch {
    /* 拖拽事件不可用时静默降级，不影响其它功能 */
  }
});
onUnmounted(() => unDrag?.());

// ---- M12 工作流：多步 git 操作一键执行（配置存 workflowStore，管理在设置页）----

// 工具栏入口：下拉列出全部工作流一键执行
const flowMenu = ref<{ x: number; y: number } | null>(null);
function flowMenuItems(): MenuItem[] {
  return [
    ...workflows.map((w) => ({ label: w.name, fn: () => runFlow(w) })),
    { separator: true, label: "" },
    { label: t("app.flow.manage"), fn: () => { showSettingsTab.value = "workflow"; showSettings.value = true; } },
  ];
}

// 钉在工具栏上的工作流（最多 3 个，在设置页勾）：常用流程不必每次展开下拉
const pinnedFlows = computed(() => workflows.filter((w) => w.pinned).slice(0, 3));

// ---- 仓库会话：刷新 / 历史分页 / 后台 fetch / 切仓库 ----
// 实现见 src/composables/useRepoSession.ts
// 接线位置有讲究：注入项（repo / status / tags / filter / historyLoading…）都在上方，
// 而紧接着的 useWorkflowRun 需要 refresh —— 会话得建在这两者之间。
// setup 期间只是接线，真正的调用都在各个 handler 与 onMounted 之后。
const {
  branchSnapshotPath,
  refreshing,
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
  submodules,
  submoduleError,
  retryingSubmodules,
  retrySubmodules,
  activate,
} = useRepoSession({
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
});

// 确认弹窗、进度弹窗、逐步 execStep 与失败重试都抽到 composables/useWorkflowRun.ts
const {
  wfConfirm,
  wfInputs,
  wfPrefixes,
  wfStopOnFail,
  wfRun,
  wfRunOpen,
  wfBatch,
  wfBatchOpen,
  wfAsk,
  answerAsk,
  runFlow,
  runFlowForRepos,
  flowInputsReady,
  slotPlaceholder,
  confirmFlow,
  closeWfRun,
  retryFlow,
  retryBatchRow,
  resumeBatchSkipped,
  closeWfBatch,
} = useWorkflowRun({
  repo,
  status,
  busy,
  runningAction,
  refresh,
  onFetchSuccess: markFetchSuccess,
  onBatchDone: loadRepoRows,
  // 工作流里删掉本地分支后同步清理置顶和别名。当前仓库直接用已知身份；
  // 批量流程里是别的仓库（或执行期间已切走），现查一次工作树列表再解析。
  onBranchDeleted: async (path, name) => {
    let key = samePath(path, repo.value) ? pinKey.value : "";
    let branchAliasKey = path === repo.value ? aliasKey.value : "";
    if (!key || !branchAliasKey) {
      try {
        const list = await api.worktreeList(path);
        key ||= repoPinKey(list, path);
        branchAliasKey ||= repoAliasKey(list, path);
      } catch {
        // 身份未知：不猜 owner，也不把已成功的 Git 删除误报成失败。
      }
    }
    if (key) pinStore.value = removePinned(pinStore.value, key, name);
    cleanupBranchAlias(branchAliasKey, name);
  },
  // 工作流里的「提 MR」节点：按该仓库自己的 origin 构造新建页。
  // 不能复用 remoteRaw —— 那个只存当前仓库的 origin，批量跑别人家仓库时会拼错地址。
  openMr: async ({ repo: p, src, dst, title }) => {
    // 当前仓库能省一次 git 调用；别的仓库（批量）才真去读
    const origin = p === repo.value && remoteRaw.value ? remoteRaw.value : await api.remoteUrl(p);
    const url = buildMrUrl({ originUrl: origin, srcBranch: src, dstBranch: dst, title });
    if (!url) {
      throw new Error(t("app.mr.unknownHostWorkflow"));
    }
    await openUrl(url.url).catch(() => {});
  },
});

// 「所有仓库」总览里勾选仓库后跑工作流：名字 → Workflow，path → 行里的显示名
function runWorkflowOnRepos(name: string, paths: string[]) {
  const wf = workflows.find((w) => w.name === name);
  if (!wf) return;
  // 先判忙：否则总览被关掉、什么都没有发生，用户不知道点了没生效
  if (busy.value) {
    toast(t("app.flow.busy"));
    return;
  }
  const targets = paths.map((p) => ({
    path: p,
    name: repoRows.value.find((r) => r.path === p)?.name || p,
  }));
  if (!targets.length) return;
  // 先收起总览：确认框与它同为 z-40，且总览在 DOM 里排在后面，留着会被盖住
  showRepos.value = false;
  runFlowForRepos(wf, targets);
}
function openWorkflowManager() {
  showRepos.value = false;
  showSettingsTab.value = "workflow";
  showSettings.value = true;
}

// ---- 创建分支：工具栏按钮 → 弹窗（可选前缀，基于当前分支，创建即切换）----
const prefixes = computed(() => parseBranchPrefixes(settings.branchPrefix));
const showCreateBranch = ref(false);
const newBranchPrefix = ref("");
const newBranchName = ref("");

function openCreateBranch() {
  if (!repo.value) return;
  newBranchName.value = "";
  newBranchPrefix.value = prefixes.value[0] ?? "";
  showCreateBranch.value = true;
}
function confirmCreateBranch() {
  // 拼接与弹窗里那行「最终分支名」预览是同一份函数（lib/branchName.ts）：
  // 两处各写一遍 trim/去重，迟早会出现「看到 feat/x、建出来 featfeat/x」
  const full = composeBranchName(newBranchPrefix.value, newBranchName.value);
  if (!full || busy.value) return;
  showCreateBranch.value = false;
  run(() => api.branchCreate(repo.value, full));
}

// ---- 切换分支：单击触发（对齐主流客户端），但工作区有未提交改动时先确认——
// 兼容时 git 会把改动带到目标分支，用户常意识不到自己带着脏改动在写代码
/**
 * @param pointer 这一下是鼠标点出来的（分支列表的行）
 *   只有鼠标点出来的切换才滑，而且从「切换被接受」的那一刻就滑 ——
 *   和乐观加粗同一轮 DOM 起步，不等 checkout / refresh。键盘（命令面板 / Ctrl+B）
 *   与程序状态（工作流步骤、打开仓库）走直接落位 —— 屏幕上没有「手」，
 *   滑动只会让人以为是自己刚才那一下生效了。
 * @param pinned 这一下点在置顶行上：重复渲染时高亮要跟着置顶那一行走，
 *   而不是永远选中 DOM 里更靠前的同名行。
 */
async function switchBranch(b: Branch, pointer = false, pinned = false) {
  if (b.current || busy.value) return;
  // 目标分支已在**别的目录**检出：checkout 必然失败（同一个分支不能同时检出两次），
  // 与其让用户吃一个 `fatal: ... is already used by worktree at ...`，
  // 不如直接给唯一可行的下一步 —— 切到那个目录去。
  // 远程分支不查：它在本地的检出情况由 checkout 的 DWIM 决定，不在这张表里。
  const owner = !b.remote ? worktreeOwners.value.get(b.name) : undefined;
  if (owner && !samePath(owner, repo.value)) {
    openConfirm({
      title: t("app.switch.worktreeTitle"),
      okText: t("app.switch.worktreeOk"),
      okVariant: "default",
      body: t("app.switch.worktreeBody", { branch: b.name, path: owner }),
      note: t("app.switch.worktreeNote"),
      ok: async () => openWorktreeAt(owner),
    });
    return;
  }
  // doSwitch 只做乐观更新 + checkout，刷新交给外层 run（确认路径 run(ok) 已包裹，避免嵌套 run）
  const doSwitch = async () => {
    // 高亮锚点跟随点击入口：置顶行同名分支可能同时出现在原树里
    pinCurrentName.value = pinned ? b.name : "";
    // 乐观更新：先让界面切过去，不用等 git 返回。但 checkout 失败（工作区脏且冲突、
    // 分支被锁、目标分支已不存在…）必须回滚——否则界面停在一个从没切过去的分支名上，
    // run() 只弹错误框，用户却以为自己已经在目标分支了。
    const prevBranch = status.value?.branch ?? "";
    const prevCurrent = branchList.value.map((x) => x.current);
    // 远程叶子是剥前缀的浅拷贝：只有本地已有同名分支时，乐观更新才能标出一行真正渲染的当前行。
    // 远程独有分支（checkout 会 DWIM 新建本地跟踪分支）此刻没有当前行可落位，
    // 硬滑会先藏掉高亮、成功后凭空出现在本地组 —— 改为延迟到成功后的刷新再滑。
    const canSlideNow = !b.remote || branchList.value.some((x) => !x.remote && x.name === b.name);
    // 高亮层从「接受切换」这一刻就起步：beginSlide 发许可，下面的乐观更新把当前行标到新行，
    // 紧接着的 nextTick 在同一轮 DOM 落地后量位置 —— 滑动与加粗同时发生，不等 checkout。
    if (pointer) beginBranchSlide(!canSlideNow);
    if (status.value && !b.remote) status.value.branch = b.name;
    branchList.value.forEach((x) => (x.current = x.name === b.name));
    // 乐观更新只改了 branch.current，不会触发下面那个 watch（它盯的是数组/过滤结果）；
    // 显式排一次落位，才能保证许可在同一轮 DOM 更新里被消费。
    if (pointer && canSlideNow) void nextTick(placeBranchHighlight);
    historyLoading.value = true;
    let switched = false;
    try {
      // 远程叶子 name 已是剥掉远程前缀的 DWIM 名（release/dev），checkout 自动建同名本地跟踪分支；
      // 本地叶子 name 即分支名。不能用完整引用名（origin/xxx）checkout，那会进 detached HEAD
      await api.checkout(repo.value, b.name);
      switched = true;
    } catch (e) {
      if (status.value) status.value.branch = prevBranch;
      branchList.value.forEach((x, i) => (x.current = prevCurrent[i] ?? false));
      // 回滚后立刻落回旧行，不等 run() 的善后 refresh —— 那次 refresh 若自身失败，
      // 高亮会独自停在失败的目标行上。finally 的 endBranchSlide(false) 先于这次 nextTick 执行。
      if (pointer) void nextTick(placeBranchHighlight);
      throw e; // 交给 run() 弹错误框
    } finally {
      // 成功与否都在这里结算：解除落位锁定。
      // 成功后的 refresh 落回同一位置（空操作）；失败回滚后位置变回旧行，直接落回、不播第二次滑动。
      // 只有延迟滑动（远程独有分支）在成功时才补一次许可，让最终刷新从旧行滑到新建的本地行。
      if (pointer) endBranchSlide(switched);
      historyLoading.value = false;
    }
  };
  const dirty = status.value?.files.length ?? 0;
  if (dirty) {
    openConfirm({
      title: t("app.switch.title"),
      body: t("app.switch.dirtyBody", { count: dirty, branch: b.name }),
      // 动效在 doSwitch 里、用户确认之后才起步：点「取消」什么都不发生。
      // 失败回滚后 run() 会重拉状态，高亮直接落回旧行（不播第二次滑动，见 useBranchHighlight）。
      ok: () => {
        return doSwitch();
      },
    });
    return;
  }
  // 动效由 doSwitch 在鼠标路径里起步，这里不再另发许可
  await run(doSwitch);
}

// ---- 危险操作确认框（删分支/合并/推送预览），支持强制删除勾选项 ----
interface ConfirmState {
  title: string;
  body: string;
  checkbox?: string;
  // 按钮上直接写后果（「删除分支」而不是「确认」）：用户无法从「确认」预判会发生什么，
  // 而错误框里同一个「确认」意思是「我知道了」——同一个词两种相反语义最容易点错
  okText?: string;
  /** 只有真正的破坏性操作才用红色主按钮（默认）；推送预览这类「确认但不是破坏」传 default */
  okVariant?: "destructive" | "default";
  /** 结构化清单（待推送的提交列表） */
  details?: { hash: string; text: string }[];
  /** 清单下方的一行补充说明 */
  note?: string;
  /** 推送预览的增删行数（渲染成彩色胶囊，所以不能混进 body 字符串） */
  stats?: { add: number; del: number };
  /** 单行输入（压成一条时让用户改提交信息）；输入值走 confirmText */
  input?: { label: string; placeholder?: string; initial?: string };
  /** 透传给 run() 的动作名：run 靠它做副作用（如 push 成功后清 AI Review 缓存） */
  action?: string;
  /** 失败后的附加出口（如推送缺 origin → 配置远程），与 run() 的 onError 对应 */
  onError?: (e: unknown) => void;
  ok: (checked: boolean) => Promise<unknown>;
}
const confirmState = ref<ConfirmState | null>(null);
const confirmChecked = ref(false);
const confirmText = ref("");

function openConfirm(s: ConfirmState) {
  confirmChecked.value = false;
  confirmText.value = s.input?.initial ?? "";
  confirmState.value = s;
  // 危险操作的安全默认「焦点落取消」由 ConfirmDialog 的 v-focus 承担
}

// open 留在 App（overlayLayers.confirm 指向 confirmState）
const confirmOpen = computed({
  get: () => !!confirmState.value,
  set: (v) => {
    if (!v) confirmState.value = null;
  },
});

// 确认动作：ok 回调与 run() 留在 App，ConfirmDialog 只 emit
function confirmOk() {
  const s = confirmState.value;
  if (!s) return;
  if (busy.value) {
    toast(t("app.toast.busy"));
    return;
  }
  const ok = s.ok;
  const onError = s.onError;
  confirmState.value = null;
  run(() => ok(confirmChecked.value), s.action, onError);
}

/** Git 删除成功后才清理置顶、旧备注与别名。 */
async function deleteLocalBranch(path: string, name: string, force: boolean, { key, aliasKey }: { key: string; aliasKey: string }) {
  await api.branchDelete(path, name, force);
  if (key) {
    pinStore.value = removePinned(pinStore.value, key, name);
    noteStore.value = removeNote(noteStore.value, key, name);
  }
  cleanupBranchAlias(aliasKey, name);
}

function askDelete(b: Branch) {
  if (b.remote) {
    // 远程叶子用完整引用名拆 远程名/分支名（origin/release/dev → origin + release/dev）
    const full = fullName(b);
    const remote = full.split("/")[0];
    const short = full.replace(/^[^/]+\//, "");
    openConfirm({
      title: t("app.branchDelete.remoteTitle"),
      okText: t("app.branchDelete.remoteOk"),
      body: t("app.branchDelete.remoteBody", { name: full }),
      ok: () => api.pushDelete(repo.value, remote, short),
    });
    return;
  }
  const path = repo.value;
  const keys = { key: pinKey.value, aliasKey: aliasKey.value };
  openConfirm({
    title: t("app.branchDelete.localTitle"),
    okText: t("app.branchDelete.localOk"),
    body: t("app.branchDelete.localBody", { name: b.name }),
    checkbox: t("app.branchDelete.forceCheckbox"),
    ok: (force) => deleteLocalBranch(path, b.name, force, keys),
  });
}
function askMerge(b: Branch) {
  // 合并远程分支 = 合并其完整跟踪引用（origin/release/dev）；本地分支直接用名字
  const target = b.remote ? fullName(b) : b.name;
  openConfirm({
    title: t("app.merge.title"),
    body: t("app.merge.body", { target, branch: status.value?.branch ?? "" }),
    ok: async () => {
      try {
        await api.merge(repo.value, target);
        toast(t("app.merge.done", { target }));
      } catch (e) {
        // 冲突不是「操作失败」：git 有意停在中途等用户解决，这是合并的正常一步，
        // 不该弹红色错误框。必须先把状态拉回来再判断 —— 冲突文件只在重拉之后才看得见，
        // 这也是「合并冲突后界面没反应」的根因。
        await refresh();
        const n = (status.value?.files ?? []).filter(isUnmerged).length;
        if (!n) throw e; // 没有冲突文件 = 真失败（分支名不存在、本地改动会被覆盖…），照旧报错
        toast(t("app.merge.conflicts", { count: n }), "warn");
      }
    },
  });
}
// 放弃未推送的提交：硬重置回上游。工作区未提交改动会被一并丢弃——确认框必须明示（含数量），
// reflog 提示给后悔药；成功后清掉该分支的 AI Review 缓存（未推送的提交已变）
function askDiscardUnpushed() {
  const ahead = status.value?.ahead ?? 0;
  if (!ahead) return;
  const upstream =
    branchList.value.find((x) => x.current && !x.remote)?.upstream ||
    t("app.discard.upstreamFallback");
  const dirty = status.value?.files.length ?? 0;
  openConfirm({
    title: t("app.discard.title"),
    okText: t("app.discard.ok"),
    body:
      t("app.discard.body", {
        count: ahead,
        branch: status.value?.branch ?? "",
        upstream,
      }) +
      (dirty ? t("app.discard.dirtySuffix", { count: dirty }) : "") +
      t("app.discard.irreversible"),
    ok: async () => {
      await api.resetUnpushed(repo.value);
      dropReviewCache();
    },
  });
}

// ---- 工作树：打开列表 / 切到某个工作目录 ----
// 第一期只读：不建目录、不删目录。打开时重新拉一次列表，因为用户完全可能在
// 资源管理器或终端里建/删工作树 —— 缓存里那份只用于首屏不闪空。
const showWorktree = ref(false);
const worktreeLoading = ref(false);

async function openWorktree() {
  if (!repo.value) return;
  showWorktree.value = true;
  worktreeLoading.value = true;
  const path = repo.value;
  try {
    const list = await api.worktreeList(path);
    // 读取期间可能已切走仓库：上一仓库的工作树列表挂在新仓库上会点错目录
    if (repo.value === path) worktrees.value = list;
  } catch (e) {
    showError(String(e));
    showWorktree.value = false;
  } finally {
    worktreeLoading.value = false;
  }
}

// 切到某个工作目录：已作为选项卡打开就切过去，没打开就先加进选项卡再切。
// 与 git_clone 完成后的行为一致 —— 用户不需要关心「它有没有被打开过」。
function openWorktreeAt(path: string) {
  showWorktree.value = false;
  // 列表里的路径是 git 输出的绝对路径，按归一化比对找已打开的选项卡
  const t = normPath(path);
  const known = repos.value.find((r) => normPath(r.path) === t);
  if (!known) addRepo(path);
  switchRepo(known ? known.path : path);
}

// 弹窗里判「这行是否已经开在选项卡里」：按归一化路径，斜杠方向不同也算同一个
const worktreeOpenedPaths = computed(
  () => new Set(repos.value.map((r) => normPath(r.path))) as ReadonlySet<string>,
);
// 标签栏与顶栏共用：工作树路径 → 身份（是否主工作树 / 归属的主工作树路径）。
// 主工作树也要进表 —— 只标从属的话，用户看到两个 tab 一个好认一个不好认，
// 仍然没法回答「哪个是我 clone 的原始目录」。
const worktreeInfoMap = computed(() => {
  const main = worktrees.value.find((w) => w.is_main);
  const mainPath = main?.path ?? "";
  const map = new Map<string, { isMain: boolean; mainPath: string }>();
  for (const w of worktrees.value) {
    map.set(normPath(w.path), { isMain: w.is_main, mainPath });
  }
  return map;
});

// 只统计「别的目录占着」的分支：当前目录自己的分支不该在分支树上被标成占用
const branchOwnedElsewhere = computed(() => {
  const self = normPath(repo.value);
  const map = new Map<string, string>();
  for (const [name, path] of worktreeOwners.value) {
    if (normPath(path) !== self) map.set(name, path);
  }
  return map;
});

// ---- 批量删除分支：勾选清单 → 确认摘要 → 串行执行 → 结果/重试 ----
// 打开时快照仓库路径/分支/占用/置顶身份，执行与清理都只作用于快照，切库不串台。
const batchDelete = ref<BatchDeleteSession | null>(null);
const showBatchDelete = ref(false);
let batchDeleteSeq = 0;

const batchDeleteLocalNames = computed(() => branchList.value.filter((b) => !b.remote).map((b) => b.name));
const batchDeleteRemoteNames = computed(() => branchList.value
  .filter((b) => b.remote && !b.name.endsWith("/HEAD") && splitRemoteBranch(b.name))
  .map((b) => b.name));
const canOpenBatchDelete = computed(() =>
  !!repo.value && branchSnapshotPath.value === repo.value && !busy.value &&
  !confirmState.value && !showBatchDelete.value &&
  (batchDeleteLocalNames.value.length > 0 || batchDeleteRemoteNames.value.length > 0),
);

const branchGroupMenu = ref<{
  x: number;
  y: number;
  path: string;
  kind: BatchDeleteKind;
  prefix?: string;
  target: HTMLButtonElement;
} | null>(null);
const branchGroupMenuBlocked = computed(() =>
  !canOpenBatchDelete.value || leftFold.value || Object.values(overlayLayers).some((layer) => layer.open()),
);

function branchGroupHasBranches(kind: BatchDeleteKind, prefix?: string) {
  return kind === "local"
    ? batchDeleteLocalNames.value.length > 0
    : batchDeleteRemoteNames.value.some((name) => name.startsWith(`${prefix}/`));
}

function openBranchGroupMenu(kind: BatchDeleteKind, event: MouseEvent, prefix?: string) {
  if (branchGroupMenuBlocked.value || !branchGroupHasBranches(kind, prefix)) return;
  const target = event.currentTarget as HTMLButtonElement;
  const rect = target.getBoundingClientRect();
  target.focus({ preventScroll: true });
  branchGroupMenu.value = { x: rect.left, y: rect.bottom + 4, path: repo.value, kind, prefix, target };
}

const branchGroupMenuItems = computed<MenuItem[]>(() => {
  const menu = branchGroupMenu.value;
  if (!menu) return [];
  return [{
    label: t("app.branchMenu.batchDelete"),
    fn: () => {
      if (branchGroupMenu.value !== menu || menu.path !== repo.value || branchGroupMenuBlocked.value) return;
      if (!branchGroupHasBranches(menu.kind, menu.prefix)) return;
      if (!menu.target.isConnected) return;
      menu.target.focus({ preventScroll: true });
      openBatchDelete(menu.kind);
    },
  }];
});

function openBatchDelete(initialTab: BatchDeleteKind = "local") {
  if (!canOpenBatchDelete.value) return;
  const path = repo.value;
  const id = ++batchDeleteSeq;
  const ownedElsewhere: Record<string, string> = {};
  for (const [name, wpath] of branchOwnedElsewhere.value) ownedElsewhere[name] = wpath;
  batchDelete.value = {
    id,
    path,
    key: pinKey.value,
    aliasKey: aliasKey.value,
    aliases: snapshotBatchDeleteAliases(aliases.value),
    repoName: repos.value.find((r) => r.path === path)?.name || tailName(path),
    localNames: [...batchDeleteLocalNames.value],
    remoteNames: [...batchDeleteRemoteNames.value],
    currentBranch: currentLocalBranch.value?.name ?? status.value?.branch ?? "",
    ownedElsewhere,
    merged: [],
    mergedLoaded: false,
    initialTab,
    phase: "select",
    progress: null,
    results: [],
    failed: [],
  };
  showBatchDelete.value = true;
  const reqId = id;
  api.mergedBranches(path).then(
    (list) => {
      const s = batchDelete.value;
      if (!s || s.id !== reqId) return;
      s.merged = list;
      s.mergedLoaded = true;
    },
    () => {
      // 读不到就按「全部未合并」保守处理：-d 会拒绝，不会误删提交
      const s = batchDelete.value;
      if (!s || s.id !== reqId) return;
      s.merged = [];
      s.mergedLoaded = true;
    },
  );
}

function askBatchDelete(req: BatchDeleteRequest) {
  const s = batchDelete.value;
  if (!s) return;
  const unmerged = req.local.filter((x) => !x.merged).length;
  const total = req.local.length + req.remote.length;
  const notes: string[] = [];
  if (req.remote.length > 0) notes.push(t("branches.batchDelete.confirmRemoteNote"));
  if (unmerged > 0) {
    notes.push(
      req.force
        ? t("branches.batchDelete.confirmForceNote")
        : t("branches.batchDelete.confirmNoForceNote", { count: unmerged }),
    );
  }
  openConfirm({
    title: t("branches.batchDelete.confirmTitle"),
    okText: t("branches.batchDelete.confirmOk"),
    body: t("branches.batchDelete.confirmBody", {
      total,
      local: req.local.length,
      remote: req.remote.length,
      unmerged,
    }),
    note: notes.join(" ") || undefined,
    ok: () => runBatchDelete(s.id, req),
  });
}

function retryBatchDelete(force: boolean) {
  const s = batchDelete.value;
  if (!s || s.phase !== "result" || busy.value) return;
  const failed = s.failed.slice();
  if (failed.length === 0) return;
  const local: BatchDeleteLocalTarget[] = failed
    .filter((r) => r.kind === "local")
    .map((r) => ({ name: r.name, merged: r.merged }));
  const remote: BatchDeleteRemoteTarget[] = [];
  for (const r of failed) {
    if (r.kind !== "remote") continue;
    const parts = splitRemoteBranch(r.name);
    if (parts) remote.push({ full: r.name, remote: parts.remote, short: parts.short });
  }
  if (local.length + remote.length === 0) return;
  run(() => runBatchDelete(s.id, { force, local, remote }), "batchDelete");
}

async function runBatchDelete(sessionId: number, req: BatchDeleteRequest) {
  const s = batchDelete.value;
  if (!s || s.id !== sessionId) return;
  type Target = BatchDeletePendingItem & { merged: boolean };
  const targets: Target[] = [
    ...req.local.map(
      (x): Target => ({
        id: batchDeleteItemId("local", x.name),
        kind: "local",
        name: x.name,
        merged: x.merged,
      }),
    ),
    ...req.remote.map(
      (x): Target => ({
        id: batchDeleteItemId("remote", x.full),
        kind: "remote",
        name: x.full,
        merged: false,
      }),
    ),
  ];
  const total = targets.length;
  const pending = new Map<string, BatchDeletePendingItem>();
  for (const target of targets) pending.set(target.id, target);
  s.phase = "running";
  s.progress = { done: 0, total, pending: [...pending.values()] };
  let done = 0;
  for (const target of targets) {
    let row: BatchDeleteResultRow;
    try {
      if (target.kind === "local") {
        // 已合并的分支永远用 -d；只有勾了 -D 且该分支未合并时才传 force
        await deleteLocalBranch(s.path, target.name, req.force && !target.merged, s);
      } else {
        const parts = splitRemoteBranch(target.name);
        if (!parts) throw new Error(t("branches.batchDelete.remoteInvalid"));
        await api.pushDelete(s.path, parts.remote, parts.short);
      }
      row = {
        id: target.id,
        kind: target.kind,
        name: target.name,
        ok: true,
        merged: target.merged,
      };
    } catch (e) {
      const raw = String(e);
      // 普通 -d 拒绝未合并分支时，humanize 的通用文案会让用户去终端用 -D；
      // 批量结果页本身就能勾选 -D 重试，这里换成与当前界面一致的原因
      const unmergedRefused =
        target.kind === "local" && !target.merged && !req.force && /not fully merged/i.test(raw);
      row = {
        id: target.id,
        kind: target.kind,
        name: target.name,
        ok: false,
        error: unmergedRefused
          ? t("branches.batchDelete.unmergedError")
          : humanize(raw).msg,
        merged: target.merged,
      };
    }
    pending.delete(target.id);
    done += 1;
    const cur = batchDelete.value;
    if (!cur || cur.id !== sessionId) return;
    const idx = cur.results.findIndex((r) => r.id === row.id);
    if (idx >= 0) cur.results.splice(idx, 1, row);
    else cur.results.push(row);
    cur.failed = cur.results.filter((r) => !r.ok);
    cur.progress = { done, total, pending: [...pending.values()] };
  }
  const cur = batchDelete.value;
  if (cur && cur.id === sessionId) {
    cur.progress = { done: total, total, pending: [] };
    cur.failed = cur.results.filter((r) => !r.ok);
    cur.phase = "result";
  }
}
/** 置顶胶囊里标出「已在别的目录检出」的分支；返回空串表示不标 */
function ownedElsewhere(b: Branch): string {
  return branchOwnedElsewhere.value.get(b.name) ?? "";
}

// 当前仓库的工作树身份（顶栏用）：null = 这个仓库没有工作树信息（单目录仓库）
const currentWorktreeInfo = computed(() => {
  const info = worktreeInfoMap.value.get(normPath(repo.value));
  if (!info) return null;
  // 数量与「是不是唯一」要现算：只有一个目录时不该大张旗鼓地标「主」
  return { ...info, count: worktrees.value.length };
});
// 选项卡右键里的「工作树…」：目标可能不是当前仓库。切过去再打开是最省事的语义
// （用户点的是那个 tab 的菜单，期待看到的就是它的工作树），但切仓库是导航、不是写操作，
// 不需要确认。切完立刻查列表，避免用户看到上一个仓库的残留行。
async function openWorktreeOf(path: string) {
  if (path !== repo.value) switchRepo(path);
  await openWorktree();
}

// 工作树选项卡的身份色：键是归一化路径，tab 栏与弹窗共用
const worktreePathSet = computed(() => new Set(worktrees.value.map((w) => normPath(w.path))));

// ---- 工作树的写操作：新建 / 移除 / 清理记录 ----
const worktreeBusy = ref(false);

// 新建表单的分支候选。occupiedBy 有值的分支**不给选** —— 同一个分支不可能在两个目录里
// 同时检出，选了必然失败；与其让用户点完再吃一个 fatal，不如一开始就不列出来。
const worktreeBranchChoices = computed(() =>
  branchList.value
    .filter((b) => !b.remote)
    .map((b) => ({ name: b.name, occupiedBy: worktreeOwners.value.get(b.name) })),
);

// 默认新建目录：以**主工作树**的同级为准（拿不到就退回当前仓库），
// 并把已有工作树传进去避免重名
function suggestWorktreePathFor(branch: string): string {
  const main = worktrees.value.find((w) => w.is_main)?.path || repo.value;
  if (!main) return "";
  return suggestWorktreePath(main, branch, worktrees.value.map((w) => w.path));
}

// 只刷新列表、不动弹窗开关：新建/移除/清理之后都要重读一次
async function refreshWorktrees() {
  const path = repo.value;
  if (!path) return;
  try {
    const list = await api.worktreeList(path);
    if (repo.value === path) worktrees.value = list;
  } catch (e) {
    showError(String(e));
  }
}

async function addWorktree(p: {
  path: string;
  branch: string;
  create: boolean;
  base: string;
  detach: boolean;
}) {
  const path = repo.value;
  if (!path || worktreeBusy.value) return;
  worktreeBusy.value = true;
  try {
    await api.worktreeAdd({ repo: path, ...p });
    await refreshWorktrees();
    toast(t("app.worktree.created", { name: tailName(p.path) }));
    // 建完直接切过去：和 clone 完成后的行为一致，用户不必再回列表点一次
    openWorktreeAt(p.path);
  } catch (e) {
    showError(String(e));
  } finally {
    worktreeBusy.value = false;
  }
}

async function askRemoveWorktree(target: string) {
  const path = repo.value;
  if (!path || worktreeBusy.value) return;
  // 弹窗里已经不给「当前目录」和「主工作树」按钮，这里再挡一次：
  // 真删掉当前目录的话，删完界面还停在一个不存在的仓库上
  if (samePath(target, path)) return;
  const row = worktreeRows.value.find((r) => samePath(r.path, target));
  if (!row || row.is_main) return;

  // 有没有未提交改动，决定要不要带 --force。不带 force 时 git 会直接拒绝，
  // 而那条英文原文里并不会说清楚「你有未提交的改动」——先自己问一次 status。
  let dirty = 0;
  try {
    dirty = (await api.status(target)).files.length;
  } catch {
    // 目录已经读不到就按干净处理，让 git 自己拒绝并给出原文，不在这里猜
    dirty = 0;
  }

  openConfirm({
    title: t("app.worktree.removeTitle"),
    okText: dirty ? t("app.worktree.removeForce") : t("app.worktree.removeOk"),
    okVariant: dirty ? "destructive" : "default",
    body: dirty
      ? t("app.worktree.removeBodyDirty", { name: row.name, count: dirty })
      : t("app.worktree.removeBodyClean", { name: row.name, path: row.path }),
    ok: async () => {
      worktreeBusy.value = true;
      try {
        await api.worktreeRemove(path, target, dirty > 0);
        // 目录如果开在选项卡里就一起摘掉，否则点开是个已经不存在的路径
        const opened = repos.value.find((r) => samePath(r.path, target));
        if (opened) doCloseTab(opened.path);
        await refreshWorktrees();
        toast(t("app.worktree.removed", { name: row.name }));
      } finally {
        worktreeBusy.value = false;
      }
    },
  });
}

function askPruneWorktrees() {
  const path = repo.value;
  if (!path || worktreeBusy.value) return;
  const count = worktreeRows.value.filter((r) => r.broken).length;
  if (!count) return;
  openConfirm({
    title: t("app.worktree.pruneTitle"),
    okText: t("app.worktree.pruneOk"),
    body: t("app.worktree.pruneBody", { count }),
    ok: async () => {
      worktreeBusy.value = true;
      try {
        await api.worktreePrune(path);
        await refreshWorktrees();
        toast(t("app.worktree.pruned"));
      } finally {
        worktreeBusy.value = false;
      }
    },
  });
}

// ---- 时间线（reflog）：reset / amend / 覆盖掉的提交都还留在这里，是界面内的后悔药 ----
const showReflog = ref(false);
const reflogEntries = ref<ReflogEntry[]>([]);
const reflogLoading = ref(false);

async function openReflog() {
  const path = repo.value;
  if (!path) return;
  showReflog.value = true;
  reflogLoading.value = true;
  try {
    const list = await api.reflog(path);
    // 读取期间可能已切走仓库：上一仓库的时间线挂在新仓库上会点错提交
    if (repo.value === path) reflogEntries.value = list;
  } catch (e) {
    showError(String(e));
    showReflog.value = false;
  } finally {
    reflogLoading.value = false;
  }
}

function askResetTo(hash: string) {
  const path = repo.value;
  const dirty = status.value?.files.length ?? 0;
  showReflog.value = false;
  openConfirm({
    title: t("app.reflog.resetTitle"),
    okText: t("app.reflog.resetOk"),
    body:
      t("app.reflog.body", {
        branch: status.value?.branch || t("app.currentBranch"),
        hash: hash.slice(0, 7),
      }) +
      (dirty ? t("app.reflog.dirtySuffix", { count: dirty }) : "") +
      t("app.reflog.bodyTail"),
    ok: () => api.resetTo(path, hash, "hard"),
  });
}

// ---- 所有仓库总览：多仓库时一屏看完谁落后、谁有未提交改动 ----
const showRepos = ref(false);
const reposLoading = ref(false);
const repoRows = ref<RepoOverviewRow[]>([]);

async function loadRepoRows() {
  reposLoading.value = true;
  try {
    const list = await Promise.all(
      repos.value.map(async (r) => {
        const s = await api.status(r.path).catch(() => null);
        return {
          path: r.path,
          name: r.name,
          // group 只在总览里用来分组展示；未分组时留空
          group: r.group,
          branch: s?.branch ?? "",
          ahead: s?.ahead ?? 0,
          behind: s?.behind ?? 0,
          dirty: s?.files.length ?? 0,
        } satisfies RepoOverviewRow;
      }),
    );
    repoRows.value = list;
  } finally {
    reposLoading.value = false;
  }
}

function openReposOverview() {
  showRepos.value = true;
  void loadRepoRows();
}

// ---- 命令面板（Ctrl+K）：仓库 / 分支 / 动作混排 ----
// 状态、过滤与键盘交互在 composables/usePalette.ts；这里只组装条目与执行动作。
// 仓库按 MRU 排序（与 Ctrl+P 一致，但独立实现，不读 useSwitcher 内部状态）；
// 空查询时面板只取前 5 个仓库 + 全部动作，分支靠输入过滤。
const paletteItems = computed<PaletteResult[]>(() => {
  const mru = (p: string) => {
    const i = mruPaths.value.indexOf(p);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  const repoItems = [...repos.value]
    .sort((a, b) => mru(a.path) - mru(b.path))
    .map(
      (r): PaletteResult => ({
        kind: "repo",
        id: `repo:${r.path}`,
        label: r.name,
        detail: r.path,
        icon: FolderOpen,
        run: () => switchRepo(r.path),
      }),
    );

  // 远程分支剥前缀成 DWIM 名（switchBranch 直接 checkout 该名建跟踪分支），与 Ctrl+B 同构
  const branchItems = branchList.value
    .filter((b) => !b.name.endsWith("/HEAD"))
    .map((b): PaletteResult => {
      const name = b.remote ? b.name.replace(/^[^/]+\//, "") : b.name;
      const target: Branch = b.remote ? { ...b, name } : b;
      return {
        kind: "branch",
        id: `branch:${b.name}`,
        label: name,
        detail: b.remote ? t("app.palette.remoteDetail", { name: b.name }) : t("app.palette.localBranch"),
        icon: b.remote ? Cloud : GitBranch,
        run: () => switchBranch(target),
      };
    });

  const hasRepo = !!repo.value;
  const actionItems: PaletteResult[] = [
    {
      kind: "action",
      id: "action:refresh",
      label: t("common.refresh"),
      detail: "F5",
      icon: RefreshCw,
      disabled: !hasRepo || busy.value || refreshing.value,
      run: doRefresh,
    },
    {
      kind: "action",
      id: "action:create-branch",
      label: t("app.header.newBranch"),
      icon: GitBranchPlus,
      disabled: !hasRepo || busy.value,
      run: openCreateBranch,
    },
    {
      kind: "action",
      id: "action:batch-delete-branches",
      label: t("app.branchMenu.batchDelete"),
      icon: Trash2,
      disabled: !canOpenBatchDelete.value,
      run: () => openBatchDelete(),
    },
    {
      kind: "action",
      id: "action:create-tag",
      label: t("app.tag.create"),
      icon: Tag,
      disabled: !hasRepo || busy.value,
      run: () => openCreateTag(),
    },
    {
      kind: "action",
      id: "action:open-repo",
      label: t("app.header.openRepo"),
      detail: t("app.palette.openRepoDetail"),
      icon: FolderOpen,
      run: () => (openModal.value = "choose"),
    },
    {
      kind: "action",
      id: "action:repos",
      label: t("app.palette.reposOverview"),
      icon: LayoutGrid,
      disabled: !hasRepo,
      run: openReposOverview,
    },
    {
      kind: "action",
      id: "action:worktree",
      label: t("app.worktree.label"),
      detail: t("app.palette.worktreeDetail"),
      icon: GitBranch,
      disabled: !hasRepo,
      run: openWorktree,
    },
    {
      kind: "action",
      id: "action:reflog",
      label: t("app.reflog.title"),
      icon: History,
      disabled: !hasRepo || busy.value,
      run: openReflog,
    },
    {
      kind: "action",
      id: "action:settings",
      label: t("app.header.settings"),
      icon: SettingsIcon,
      run: () => (showSettings.value = true),
    },
    {
      kind: "action",
      id: "action:toggle-left",
      label: leftFold.value ? t("app.palette.expandLeft") : t("app.palette.collapseLeft"),
      detail: "Ctrl+Shift+L",
      icon: PanelLeft,
      run: () => toggleFold("l"),
    },
    {
      kind: "action",
      id: "action:toggle-right",
      label: rightFold.value ? t("app.palette.expandRight") : t("app.palette.collapseRight"),
      detail: "Ctrl+Shift+R",
      icon: PanelRight,
      run: () => toggleFold("r"),
    },
  ];

  return [...repoItems, ...branchItems, ...actionItems];
});

const {
  showPalette,
  paletteQuery,
  paletteIndex,
  paletteResults,
  openPalette,
  pickPalette,
  onPaletteKeydown,
} = usePalette({ items: paletteItems });

// 顺序拉：并发 pull 在多仓库上是同一条网络与同一把索引锁，串行反而更快也更稳
async function pullAllRepos() {
  // 批次/单仓库流程跑着的时候不能再并发 pull —— 会同一批仓库两边同时写
  if (busy.value) {
    toast(t("app.toast.workflowRunning"));
    return;
  }
  const targets = repoRows.value.filter((r) => r.behind > 0);
  if (!targets.length) return;
  busy.value = true;
  runningAction.value = "pullAll";
  reposLoading.value = true;
  let ok = 0;
  try {
    for (const t of targets) {
      try {
        await pullWithDefaultRemote(t.path);
        ok += 1;
      } catch {
        // 单个失败不打断整批：失败的那个留在列表里仍然是「落后」，用户能看出来
      }
    }
  } finally {
    reposLoading.value = false;
    busy.value = false;
    runningAction.value = "";
  }
  await loadRepoRows();
  if (ok) {
    await refresh();
    toast(t("app.pullAll.done", { count: ok }));
  }
}

// ---- 进行中的多步操作（合并/拣选/撤销）：冲突全解决后一键收尾 ----
function doOpContinue() {
  const path = repo.value;
  openConfirm({
    title: t("app.op.continueTitle"),
    okText: t("common.done"),
    body: t("app.op.continueBody"),
    ok: () => api.opContinue(path),
  });
}

// 把当前分支合并进目标分支：切过去合并后就留在目标分支（用户要求不切回）
function askMergeInto(b: Branch) {
  const target = b.name;
  const cur = status.value?.branch ?? "";
  if (!cur || cur === target) return;
  // 绑定仓库：确认框里的 checkout 与 merge 之间用户仍可能切走选项卡（Ctrl+Tab 一直能切），
  // 现读 repo.value 会变成「在 A 里 checkout、在 B 里 merge」
  const path = repo.value;
  openConfirm({
    title: t("app.mergeInto.title"),
    body: t("app.mergeInto.body", { current: cur, target }),
    ok: async () => {
      await api.checkout(path, target);
      await api.merge(path, cur);
    },
  });
}

// 强制推送：--force-with-lease 只在远程分支仍停在本地已知位置时才覆盖，
// 比 --force 安全——他人推过新提交时本次会失败，而不是静默覆盖别人的工作
function askForcePush() {
  const upstream = branchList.value.find((x) => x.current && !x.remote)?.upstream;
  if (!upstream) {
    showError(t("app.forcePush.noUpstream"));
    return;
  }
  openConfirm({
    title: t("app.forcePush.title"),
    okText: t("app.forcePush.ok"),
    body:
      t("app.forcePush.body", {
        branch: status.value?.branch ?? t("app.currentBranch"),
        upstream,
      }) + t("app.forcePush.bodyTail"),
    ok: async () => {
      // branch 留空 = 推当前分支的上游；不能传分支名，否则后端会显式落到 origin，
      // 上游在别的远程（例如 upstream）时就推错了地方。
      await api.pushForce(repo.value, "");
    },
  });
}

// 放弃合并：冲突态下唯一的退出通道（git 会在没有合并进行中时拒绝）
function askAbortMerge() {
  openConfirm({
    title: t("app.abortMerge.title"),
    okText: t("app.abortMerge.ok"),
    body: t("app.abortMerge.body"),
    ok: () => api.mergeAbort(repo.value),
  });
}

// 丢弃暂存区的全部改动：暂存内容与工作区一起还原到 HEAD。
// 新增文件（HEAD 里没有）默认只取消暂存、文件留在磁盘上 —— 它们往往是从未提交过的工作成果，
// 删掉不可恢复，所以"连文件一起删"做成显式勾选，而不是默认行为。
function askDiscardStaged(p: {
  paths: string[];
  count: number;
  newCount: number;
  conflictCount: number;
}) {
  if (!p.paths.length) return;
  const parts = [t("app.discardStaged.body", { count: p.count })];
  if (p.newCount) {
    parts.push(t("app.discardStaged.newFiles", { count: p.newCount }));
  }
  if (p.conflictCount) {
    parts.push(t("app.discardStaged.conflicts", { count: p.conflictCount }));
  }
  openConfirm({
    title: t("app.discardStaged.title"),
    okText: t("app.discardStaged.ok"),
    body: parts.join(""),
    // 没有新增文件时不给这个勾选：一个没有作用的开关只会让人犹豫
    checkbox: p.newCount
      ? t("app.discardStaged.checkbox", { count: p.newCount })
      : undefined,
    ok: async (deleteNew) => {
      await api.discardStaged(repo.value, p.paths, deleteNew);
      const kept =
        p.newCount && !deleteNew ? t("app.discardStaged.kept", { count: p.newCount }) : "";
      toast(t("app.discardStaged.toast", { count: p.count, kept }));
    },
  });
}

// 重置到干净状态：工作区 + 暂存全部回到 HEAD，未跟踪文件与目录删掉，进行中的多步操作先放弃。
// 这是产品里破坏面最大的一个出口（一键回到刚 clone），确认框必须把范围、仓库和后果都写死；
// git 侧刻意不带 -x：被 .gitignore 忽略的不动，删了要重装重编。
const RESET_OP_LABEL: Record<string, MessageKey> = {
  merge: "app.op.merge",
  rebase: "app.op.rebase",
  "cherry-pick": "app.op.cherryPick",
  revert: "app.op.revert",
  am: "app.op.am",
};

function resetOpLabel(key: string, fallback = ""): string {
  const k = (RESET_OP_LABEL as Record<string, MessageKey | undefined>)[key];
  return k ? t(k) : fallback;
}

function askResetClean() {
  // 捕获仓库路径：确认框是模态的，但 Ctrl+Tab 在它开着时仍能切仓库，
  // 现读 repo.value 会让「丢弃并清理」作用到用户切换后看到的另一个仓库上。
  const path = repo.value;
  if (!path) return;
  const name = path.split(/[\\/]/).pop() || path;
  const files = status.value?.files ?? [];
  const untracked = files.filter((f) => f.x === "?" && f.y === "?").length;
  const tracked = files.length - untracked;
  const branch = status.value?.branch || t("app.currentBranch");
  const branchNow = status.value?.branch || "";
  // 空仓库没有 HEAD，此时所有文件都会不见，口径要跟后端 read-tree --empty 对齐
  const noCommits = !commits.value.length;
  const opKey = op.value?.display || op.value?.operation || "";
  const opLabel = resetOpLabel(opKey);
  openConfirm({
    title: t("app.reset.title"),
    okText: t("app.reset.ok"),
    body:
      (noCommits
        ? t("app.reset.noCommits", { name, count: files.length })
        : t("app.reset.head", { name, branch }) +
          (tracked ? t("app.reset.tracked", { count: tracked }) : t("app.reset.noTracked")) +
          (untracked ? t("app.reset.untracked", { count: untracked }) : "") +
          t("app.reset.period")) +
      (opLabel ? t("app.reset.opAbort", { op: opLabel }) : "") +
      t("app.reset.ignored"),
    note: t("app.reset.note"),
    ok: async () => {
      // 兜底：切分支/切仓库的入口都拦住了，但状态可能被后台刷新改掉，动手前再核一次。
      // 只核分支名不够 —— 同名分支的另一个仓库同样能通过。
      if (repo.value !== path) {
        toast(t("app.reset.repoSwitched"));
        return;
      }
      if (branchNow && (status.value?.branch || "") !== branchNow) {
        toast(t("app.reset.branchSwitched"));
        return;
      }
      const r = await api.resetClean(path);
      const bits: string[] = [];
      if (r.aborted)
        bits.push(t("app.reset.aborted", { op: resetOpLabel(r.aborted, r.aborted) }));
      if (r.discarded) bits.push(t("app.reset.discarded", { count: r.discarded }));
      if (r.removed) bits.push(t("app.reset.removed", { count: r.removed }));
      // 嵌套仓库 / 子模块 / 长路径 / 刚被删掉的 .gitignore 保护的目录，clean 都删不掉，
      // 必须说出来：谎报「干净」比不报更糟。
      if (r.leftover)
        bits.push(t("app.reset.leftover", { count: r.leftover }));
      if (r.note) bits.push(r.note);
      toast(
        bits.length
          ? t("app.reset.done", { parts: bits.join(t("app.listSeparator")) })
          : t("app.reset.alreadyClean"),
      );
    },
  });
}

// ---- amend / 撤销上次提交（都在改写历史，确认框负责安全提示）----
// "已推送"判定：分支有上游且 ahead==0，即本地与远程一致，最近一次提交就在远程
function pushedHead(): boolean {
  const upstream = branchList.value.find((x) => x.current && !x.remote)?.upstream;
  return !!upstream && (status.value?.ahead ?? 0) === 0;
}
function askAmend(p: { message: string; stagedCount: number; onDone: () => void }) {
  openConfirm({
    title: t("app.amend.title"),
    body:
      (p.stagedCount
        ? t("app.amend.withStaged", { count: p.stagedCount })
        : t("app.amend.withoutStaged")) +
      (p.message ? t("app.amend.messageUpdated") : t("app.amend.messageKept")) +
      (pushedHead() ? t("app.amend.pushedNote") : ""),
    ok: async () => {
      await api.amend(repo.value, p.message || undefined);
      p.onDone();
    },
  });
}
function askUndoCommit() {
  openConfirm({
    title: t("app.undo.title"),
    body:
      t("app.undo.body") +
      (pushedHead() ? t("app.undo.pushedNote") : ""),
    ok: () => api.undoCommit(repo.value),
  });
}
// stash 列表由 ChangesPanel 在打开菜单时才懒加载，不在 run() 重拉的 status/log/branches 里。
// 而 stash 的 index 是**位置**（stash@{0}、stash@{1}…）：删掉一条之后其余记录整体前移，
// 列表若不跟着重取，下一次「恢复」就会落到另一条记录上 —— 不只是显示不对。
const stashRev = ref(0);
// 提交身份预设保存成功后自增，让提交面板重读实际生效的身份（它不在 run() 的重拉列表里）
const identityRev = ref(0);
// 删除 stash 记录（不恢复内容，不可找回）
function askStashDrop(index: number, subject: string) {
  openConfirm({
    title: t("app.stash.deleteTitle"),
    okText: t("app.stash.deleteOk"),
    body: t("app.stash.deleteBody", { subject }),
    ok: async () => {
      await api.stashDrop(repo.value, index);
      stashRev.value++;
    },
  });
}

// ---- 全局快捷键 ----
// Ctrl+Tab / Ctrl+Shift+Tab：下一个/上一个仓库选项卡
// Ctrl+1..9：跳到第 N 个选项卡
// Ctrl+P：仓库切换器；Ctrl+B：分支切换器
// Ctrl+Shift+L / R：折叠/展开左右侧栏；F5：刷新；Esc：按层级关闭最上层浮层
// 浮层优先级表（顺序在 src/lib/overlays.ts 的 overlayOrder 里，只有那一个地方定义）。
// 这里的类型是 Record<OverlayName, OverlayLayer>：往 overlayOrder 里加一个新浮层后，
// 如果忘了在这里补对应的层，vue-tsc 会直接报缺键 —— 不再靠「记得改 if 链」。
const overlayLayers: Record<OverlayName, OverlayLayer> = {
  folderDd: { open: () => !!folderDd.value, close: () => (folderDd.value = null) },
  palette: { open: () => showPalette.value, close: () => (showPalette.value = false) },
  error: { open: () => !!error.value, close: () => dismissError() },
  confirm: { open: () => !!confirmState.value, close: () => (confirmState.value = null) },
  mrPreview: {
    open: () => mrPreviewOpen.value,
    close: () => (mrPreviewOpen.value = false),
  },
  repoSwitcher: { open: () => showSwitcher.value, close: () => (showSwitcher.value = false) },
  branchSwitcher: {
    open: () => showBranchSwitcher.value,
    close: () => (showBranchSwitcher.value = false),
  },
  createBranch: { open: () => showCreateBranch.value, close: () => (showCreateBranch.value = false) },
  createTag: { open: () => showCreateTag.value, close: () => (showCreateTag.value = false) },
  openRepo: {
    open: () => !!openModal.value,
    close: () => (openModal.value = null),
    // 克隆中保留进度与错误入口；遮罩和按键关闭也走忙碌守卫。
    locked: () => cloneBusy.value,
  },
  releaseNotes: { open: () => notesOpen.value, close: () => (notesOpen.value = false) },
  aiReview: { open: () => reviewOpen.value, close: () => (reviewOpen.value = false) },
  groupManager: { open: () => showGroupMgr.value, close: () => (showGroupMgr.value = false) },
  groupModal: { open: () => !!groupModal.value, close: () => (groupModal.value = null) },
  tabRename: { open: () => !!renameTarget.value, close: () => (renameTarget.value = "") },
  branchAlias: { open: () => branchAliasOpen.value, close: () => (branchAliasOpen.value = false) },
  branchRename: { open: () => !!branchRename.value, close: () => (branchRename.value = null) },
  branchBatchDelete: {
    open: () => showBatchDelete.value,
    close: () => (showBatchDelete.value = false),
    // 执行中不可关：串行删除还在跑，关掉会把进行中的状态藏起来
    locked: () => batchDelete.value?.phase === "running",
  },
  tagRename: { open: () => !!tagRename.value, close: () => (tagRename.value = null) },
  flowConfirm: { open: () => !!wfConfirm.value, close: () => (wfConfirm.value = null) },
  // 关进度弹窗必须走 closeWfRun()：它带 busy 守卫，执行期间只把弹窗藏起来、不动 wfRun。
  // 这里曾经直接置空 wfRun —— 执行中按 Esc 会让循环里的状态写入抛 TypeError，
  // 整个流程半路无声死掉（「点背景」那条路修过，Esc 这条漏了）。
  // open 只看「弹窗是否可见」而不是「状态是否存在」：执行中被关掉之后，状态还要留着
  // 继续更新，但此时 Esc 不该再命中这一层（否则后面的设置页/总览永远关不掉）
  // Esc 关手填框 = 取消执行（与点「取消执行」同义），不能只是把它藏起来：
  // 那个 await 还挂着，执行器永远停在半路
  flowAsk: { open: () => !!wfAsk.value, close: () => answerAsk(null) },
  // Esc 关更新框 = 稍后再说（下载中不给关，半截文件更麻烦）
  update: {
    open: () => ["available", "error", "ready"].includes(updatePhase.value.kind),
    close: () => (updatePhase.value.kind === "available" ? updateLater() : updateReset()),
  },
  flowRun: { open: () => wfRunOpen.value, close: () => closeWfRun() },
  // 批次弹窗同理：执行中 Esc 只收起，不置空 wfBatch
  flowBatch: { open: () => wfBatchOpen.value, close: () => closeWfBatch() },
  // Esc 关设置 = 取消：外观预览（主题/字体改了但没保存）要还原，
  // 否则界面会停在一个不会被持久化的样子上，看起来像「改了又变回去」
  settings: {
    open: () => showSettings.value,
    close: () => {
      restoreSettings();
      showSettings.value = false;
    },
  },
  fileHistory: {
    open: () => !!fileHistoryModal.value,
    close: () => (fileHistoryModal.value = null),
  },
  blame: {
    open: () => !!blameState.value,
    close: () => (blameState.value = null),
  },
  reflog: { open: () => showReflog.value, close: () => (showReflog.value = false) },
  worktree: { open: () => showWorktree.value, close: () => (showWorktree.value = false) },
  repos: { open: () => showRepos.value, close: () => (showRepos.value = false) },
  rangeDiff: { open: () => !!rangeDiff.value, close: () => (rangeDiff.value = null) },
  diff: { open: () => !!diffState.value, close: () => (diffState.value = null) },
};

function closeTopOverlay() {
  // 菜单类（右键/下拉）由 ContextMenu 自身捕获 Esc，这里兜底的是上面这些
  closeTop(overlayLayers);
}

// AI 请求没有「后台完成还有用」的场景：弹窗一关结果就没人看，但请求会继续跑满 30s 超时。
// 这里统一收口——任何一条关闭路径（Esc / 点遮罩 / 叉 / 关闭按钮）都会走到 flag 变化，
// 比在 6 个关闭点上各调一次 abortAi() 更不容易漏。取消属于正常操作，不弹错误。
watch(
  [reviewOpen, notesOpen, showSettings, mrPreviewOpen, () => !!diffState.value],
  ([r, n, s, mp, d], [pr, pn, ps, pmp, pd]) => {
    if ((pr && !r) || (pn && !n) || (ps && !s) || (pmp && !mp) || (pd && !d))
      abortAi();
  },
);

// 切库同步作废菜单（切回同一路径也不能复活）；其他阻塞状态出现时也关闭。
watch(repo, () => (branchGroupMenu.value = null), { flush: "sync" });
watch(branchGroupMenuBlocked, (blocked) => {
  if (blocked) branchGroupMenu.value = null;
});

function onGlobalKeydown(e: KeyboardEvent) {
  if (e.isComposing) return; // 中文输入法组合中：Esc/Enter 是候选词操作，不碰任何快捷键/浮层

  // 别名框内的按钮也不应触发其他浮层；Ctrl+Tab 仍能切库并丢弃草稿。
  if (branchAliasOpen.value && e.key !== "Escape" && !(e.ctrlKey && e.key === "Tab")) return;

  // 普通 Tab 离开分组菜单；Ctrl+Tab 仍由下方的仓库导航处理。
  if (branchGroupMenu.value && e.key === "Tab" && !e.ctrlKey) branchGroupMenu.value = null;

  // 输入框里不抢键。Ctrl+1..9 / Ctrl+B / Ctrl+Shift+L/R / F5 在输入法与编辑器里都有别的含义；
  // 更糟的是 Ctrl+B 会把分支切换器（z-50）盖到设置弹窗（z-30）之上，层级瞬间混乱。
  // 只放行三件事：Esc（仍要能关弹层）、Ctrl+Tab（切标签是全局导航）、
  // 以及「关掉自己正待着的那个切换器」——在切换器搜索框里按 Ctrl+P / Ctrl+B 得能关掉它。
  const el = document.activeElement as HTMLElement | null;
  const typing =
    !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
  if (typing) {
    const toggleSelf =
      (e.ctrlKey && (e.key === "p" || e.key === "P") && showSwitcher.value) ||
      (e.ctrlKey && (e.key === "b" || e.key === "B") && showBranchSwitcher.value) ||
      (e.ctrlKey && (e.key === "k" || e.key === "K") && showPalette.value);
    if (e.key !== "Escape" && !(e.ctrlKey && e.key === "Tab") && !toggleSelf) return;
  }

  // 下面每条都先确认「确实有可做的事」再 preventDefault——否则就是纯按键吞噬
  // （过去在最前面 preventDefault，没有仓库时 Ctrl+P / Ctrl+1 也被吃掉，用户毫无反馈）。
  if (e.ctrlKey && e.key === "Tab") {
    // 模态确认框/批量删除弹窗开着时不许切仓库：框里写着 A 的数字，点下去却作用到 B
    if (confirmState.value || showBatchDelete.value) return;
    // 在标签栏可见仓库间循环（文件夹不参与）
    const vis = barOrder.value.filter((x): x is BarRepo => x.kind === "repo");
    const n = vis.length;
    if (!n) return;
    e.preventDefault();
    const i = vis.findIndex((x) => x.path === repo.value);
    const d = e.shiftKey ? -1 : 1;
    activate(vis[(i + d + n) % n].path);
  } else if (e.ctrlKey && /^[1-9]$/.test(e.key)) {
    if (confirmState.value || showBatchDelete.value) return;
    // 第 N 个可见仓库选项卡，分组内的仓库不占号
    const t = barOrder.value.filter((x): x is BarRepo => x.kind === "repo")[Number(e.key) - 1];
    if (!t) return;
    e.preventDefault();
    activate(t.path);
  } else if (e.ctrlKey && (e.key === "p" || e.key === "P")) {
    // 模态确认框/批量删除弹窗开着时不许切仓库/切分支：框里写的是 A 的文件数与分支名
    if (confirmState.value || showBatchDelete.value) return;
    if (!showSwitcher.value && !repos.value.length) return; // 一个仓库都没有：切换器没内容，别吞按键
    e.preventDefault();
    if (showSwitcher.value) showSwitcher.value = false;
    else openSwitcher();
  } else if (e.ctrlKey && (e.key === "b" || e.key === "B")) {
    if (confirmState.value || showBatchDelete.value) return;
    if (!showBranchSwitcher.value && !repo.value) return;
    e.preventDefault();
    if (showBranchSwitcher.value) showBranchSwitcher.value = false;
    else openBranchSwitcher();
  } else if (e.ctrlKey && (e.key === "k" || e.key === "K")) {
    // 模态确认框/批量删除弹窗开着时不许唤起：框里写的是当前仓库的状态，操作可能作用到别的仓库
    if (confirmState.value || showBatchDelete.value) return;
    e.preventDefault();
    if (showPalette.value) showPalette.value = false;
    else openPalette();
  } else if (e.ctrlKey && e.shiftKey && (e.key === "L" || e.key === "l")) {
    e.preventDefault();
    toggleFold("l");
  } else if (e.ctrlKey && e.shiftKey && (e.key === "R" || e.key === "r")) {
    e.preventDefault();
    toggleFold("r");
  } else if (e.key === "Escape") {
    closeTopOverlay();
  } else if (e.key === "F5") {
    e.preventDefault();
    doRefresh();
  }
}

// ---- 分支侧栏：当前分支的高亮层 ----
// 底色是列表容器里单独的一层（.branch-indicator），只有它移动，行里的文字与徽章原地不动。
// 量位置、滑动许可、折叠期间跟量都在 composables/useBranchHighlight.ts，这里只负责「什么时候量」。
const {
  root: branchListEl,
  x: branchHighlightX,
  y: branchHighlightY,
  w: branchHighlightW,
  h: branchHighlightH,
  chipAnchor: branchHighlightChip,
  shown: branchHighlightShown,
  sliding: branchHighlightSliding,
  placeAfterChange: placeBranchHighlight,
  beginSlide: beginBranchSlide,
  endSlide: endBranchSlide,
  track: trackBranchHighlight,
  forget: forgetBranchHighlight,
} = useBranchHighlight();

// 换仓库：旧的 y 属于另一个仓库的分支列表，先忘掉，落位时直接跳（不从一个失效的坐标滑过来）
watch(repo, () => {
  forgetBranchHighlight();
  pinCurrentName.value = "";
});
// 行位置会因为数据刷新、搜索、视图切换、字号、侧栏折叠而整体变化 —— 到齐后重新量一次。
// 到 DOM 落地才量：refresh 里 branchList 换了新数组，但行要等下一次渲染才挪位。
watch(
  () => [
    branchList.value,
    localBranches.value,
    pinnedFiltered.value,
    aliases.value,
    pinCurrentName.value,
    pinMarkerName.value,
    branchFilter.value,
    settings.branchView,
    settings.fontSize,
    repo.value,
    leftFold.value,
  ],
  () => nextTick(placeBranchHighlight),
);
// 折叠 / 展开：行位在 170ms 的过渡里一直在动，跟着量（不滑），否则高亮会停在半空
watch([collapsedGroups, openRemotes], () => trackBranchHighlight());

// ---- 侧边栏拖宽 + 持久化 ----
// 实现见 src/composables/useSidebarResize.ts（上限跟窗口宽度联动，避免挤没中间区）
const { leftW, rightW, startResize, endResize, clampSidebars } = useSidebarResize();

// v-focus 已提到 src/lib/focus.ts 并在 main.ts 全局注册
// （浮层正在逐个拆成子组件，局部指令在子组件模板里会静默失效）

// ---- IME 守卫：输入法组词期间 Enter/Esc 属于输入法，不触发弹窗动作 ----
// 守卫实现见 src/lib/imeGuard.ts。下面这些是给模板直接引用的处理器常量（不是函数调用），
// 模板里写 @keydown.enter.prevent="imeDoClone" 这样的裸标识符，
// 避免内联表达式 imeGuard(fn) 把返回的函数当语句丢掉。
// 已拆出去的弹窗（新建分支/新建标签/重命名选项卡/重命名分支/分组命名/工作流执行确认）
// 在各自模块里自带守卫。OpenRepoDialog 把键盘事件 emit 回来，守卫仍在这两个常量上。
const imeDoClone = imeGuard(doClone);
const imeCloseOpenModal = imeGuard(() => {
  if (cloneBusy.value) return;
  openModal.value = null;
});

// 窗口重新获得焦点时静默刷新（切回来看到的就是最新状态）
const onWindowFocus = () => refresh();

// 窗口尺寸变化可能把侧栏收窄到换行 / 让分组落位不同 —— 高亮层重新量一次（位置没变时是空操作）
const onWindowResize = () => {
  clampSidebars();
  placeBranchHighlight();
};

onMounted(async () => {
  window.addEventListener("focus", onWindowFocus);
  window.addEventListener("keydown", onGlobalKeydown);
  window.addEventListener("resize", onWindowResize);
  clampSidebars(); // 存下来的侧栏宽度可能来自更宽的窗口
  // MRU 种子：当前仓库优先，其余按选项卡顺序
  mruPaths.value = repo.value
    ? [repo.value, ...repos.value.map((r) => r.path).filter((p) => p !== repo.value)]
    : [];
  if (repo.value) {
    await refresh();
    fetchOnce();
  }
  // 更新检查放在最后且不 await：仓库已经能用了才去问服务器，
  // 网络慢也挡不住用户干活（dev 模式下这个调用内部会直接返回）。
  // start() 同时挂上 6 小时一次的定时复查
  updaterStart();
});

onUnmounted(() => {
  window.removeEventListener("focus", onWindowFocus);
  window.removeEventListener("keydown", onGlobalKeydown);
  window.removeEventListener("resize", onWindowResize);
  endResize(); // 拖动中途卸载（热更新/退出）别把监听和 col-resize 光标留下
  updaterStop(); // 定时复查也要停，否则热更新后旧实例还在偷偷查
});
</script>

<template>
  <div class="relative flex h-full flex-col">
    <Toast />
    <!-- 刷新反馈收敛到按钮本体（图标旋转 + 禁用），不再盖全页遮罩：
         手动刷新频率高，每次糊半秒全屏反而比慢更难受；fetch 的结果
         直接体现在 ↓N 徽标与列表内容上，不另加反馈。 -->
    <!-- 自绘标题栏（decorations:false 之后窗口没有系统镶边）：拖动、双击最大化、三键都在这里 -->
    <TitleBar :title="windowTitle" />
    <!-- 窗口镶边（header / 标签栏 / footer）统一用卡片色，工作区回落画布色：
         激活选项卡靠边框与顶部主色线表达选中，不再用底色接回内容区 -->
    <header class="flex h-10 items-center gap-1.5 border-b border-border bg-card px-3">
      <!-- 「打开仓库」收成图标按钮；面包屑本身可点，省下一颗文字按钮的宽度 -->
      <Tooltip :text="t('app.header.openRepo')">
        <Button
          variant="ghost"
          size="icon"
          class="h-7 w-7"
          :aria-label="t('app.header.openRepo')"
          @click="openModal = 'choose'"
        >
          <FolderOpen class="size-3.5" />
        </Button>
      </Tooltip>
      <Tooltip v-if="repoCrumb" :text="`${t('app.header.switchRepo')}\n${repo}`">
        <button
          type="button"
          class="topbar-crumb ml-0.5 flex min-w-0 cursor-pointer items-baseline gap-1.5 rounded-[var(--radius-sm)] border-0 bg-transparent px-1.5 py-0.5 text-xs focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1"
          :aria-label="t('app.header.switchRepo')"
          @click="openModal = 'choose'"
        >
          <span v-if="repoCrumb.parent" class="max-w-[120px] min-w-0 shrink-[3] truncate text-muted-foreground">{{ repoCrumb.parent }}</span>
          <span v-if="repoCrumb.parent" class="shrink-0 text-muted-foreground">›</span>
          <!-- 父级优先省略，仓库名保留到 220px：扫读时先认清当前仓库 -->
          <span class="max-w-[220px] min-w-0 truncate font-medium text-foreground">{{ repoCrumb.name }}</span>
          <!-- 工作树身份：切到哪个目录后，顶栏必须能立刻回答「我现在在哪一份里」。
               只有真的有多份（count > 1）时才标 —— 单目录仓库标「主工作树」是噪音 -->
          <template v-if="currentWorktreeInfo && currentWorktreeInfo.count > 1">
            <FolderGit2
              v-if="currentWorktreeInfo.isMain"
              class="size-3 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <GitBranch
              v-else
              class="size-3 shrink-0 text-[var(--badge-info-fg)]"
              aria-hidden="true"
            />
            <span
              class="shrink-0 self-center max-w-[7rem] truncate rounded-xs px-1 text-2xs leading-4"
              :class="
                currentWorktreeInfo.isMain
                  ? 'bg-muted text-muted-foreground'
                  : 'bg-[var(--badge-info-bg)] text-[var(--badge-info-fg)]'
              "
              :title="
                currentWorktreeInfo.isMain
                  ? t('app.header.mainWorktreeTitle')
                  : t('app.header.worktreeTitle', { path: currentWorktreeInfo.mainPath })
              "
            >{{ currentWorktreeInfo.isMain ? t("app.header.mainWorktree") : t("app.header.worktree") }}</span>
          </template>
        </button>
      </Tooltip>
      <span v-else class="text-xs text-muted-foreground">{{ t("app.header.noRepo") }}</span>
      <span class="flex-1" />
      <!-- 同步 chip：↑ 与 ↓ 合成一颗，有未推送看列表，否则触发拉取 -->
      <button
        v-if="(status?.ahead ?? 0) > 0 || (status?.behind ?? 0) > 0"
        type="button"
        class="sync-chip flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-muted px-2 text-2xs tabular-nums text-foreground focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1"
        :aria-label="t('app.header.syncChip', { ahead: status?.ahead ?? 0, behind: status?.behind ?? 0 })"
        @click.stop="onSyncChipClick"
      >
        <span v-if="status?.ahead" class="font-medium text-primary">↑{{ status.ahead }}</span>
        <span v-if="status?.behind" class="text-muted-foreground">↓{{ status.behind }}</span>
      </button>
      <Tooltip :text="t('app.header.pullTooltip')">
        <Button variant="secondary" size="sm" :disabled="!repo || busy" @click="doPull">
          <Spinner v-if="runningAction === 'pull'" :size="14" />
          <ArrowDownToLine v-else class="size-3.5" />
          Pull
        </Button>
      </Tooltip>
      <!-- 推送是唯一把改动送出去的动作用主色；其余按钮保持描边 -->
      <Tooltip :text="t('app.header.pushTooltip')">
        <Button variant="default" size="sm" :disabled="!repo || busy" @click="doPush">
          <Spinner v-if="runningAction === 'push'" :size="14" />
          <ArrowUpFromLine v-else class="size-3.5" />
          Push
        </Button>
      </Tooltip>
      <!-- 钉住的工作流（最多 3 个，在设置页勾）：常用流程不必每次展开下拉再点一次 -->
      <Tooltip v-for="w in pinnedFlows" :key="w.id" :text="t('app.header.runFlow', { name: w.name })">
        <Button size="sm" :disabled="!repo || busy" @click="runFlow(w)">
          <WorkflowIcon class="size-3.5 shrink-0" />
          <span class="max-w-[7rem] truncate">{{ w.name }}</span>
        </Button>
      </Tooltip>
      <!-- 仓库内三颗图标裹进浅底容器，分组靠容器而不是裸竖线 -->
      <div
        class="flex shrink-0 items-center gap-0.5 rounded-[var(--radius-sm)] p-px"
        :style="{ backgroundColor: 'color-mix(in srgb, var(--foreground) 4%, transparent)' }"
      >
        <Tooltip :text="t('app.header.newBranch')">
          <Button
            variant="quiet"
            size="icon"
            class="h-7 w-7"
            :disabled="!repo || busy"
            :aria-label="t('app.header.newBranch')"
            @click="openCreateBranch"
          >
            <GitBranchPlus class="size-4" />
          </Button>
        </Tooltip>
        <Tooltip :text="t('app.header.workflow')">
          <Button
            variant="quiet"
            size="icon"
            class="h-7 w-7"
            :disabled="!repo || busy"
            :aria-label="t('app.header.workflow')"
            @click.stop="flowMenu = { x: $event.clientX, y: $event.clientY }"
          >
            <WorkflowIcon class="size-4" />
          </Button>
        </Tooltip>
        <Tooltip :text="t('common.refresh')">
          <Button
            variant="quiet"
            size="icon"
            class="h-7 w-7"
            :disabled="!repo || busy || refreshing"
            :aria-label="t('common.refresh')"
            @click="doRefresh"
          >
            <RefreshCw class="size-4" :class="refreshing && 'animate-spin'" />
          </Button>
        </Tooltip>
      </div>
      <!-- 设置独立：竖线两侧各 4px -->
      <span class="mx-1.5 h-4 w-px shrink-0 bg-border" />
      <Tooltip :text="t('app.header.settings')">
        <Button variant="quiet" size="icon" class="h-7 w-7" :aria-label="t('app.header.settings')" @click="showSettings = true">
          <SettingsIcon class="size-4" />
        </Button>
      </Tooltip>
    </header>

    <!-- 仓库标签栏：文件夹（分组）+ 未分组仓库，可拖动排序；最右侧按钮打开分组管理（渲染在 RepoBar.vue） -->
    <RepoBar
      v-model:bar-order="visibleBarOrder"
      :current-repo="repo"
      :repo-by-path="repoByPath"
      :open-folder="folderDd?.group ?? ''"
      :group-count="groupCount"
      :is-group-active="isGroupActive"
      :folder-highlighted="folderHighlighted"
      :on-bar-move="onBarMove"
      :worktree-info="worktreeInfoMap"
      @switch-repo="switchRepo"
      @close-tab="askCloseTab"
      @folder-toggle="toggleFolder"
      @folder-menu="openFolderCtx"
      @tab-menu="openTabCtx"
      @open-overview="openReposOverview"
      @open-group-mgr="openGroupMgr"
      @bar-start="onBarStart"
      @bar-end="onBarEnd"
    />

    <div class="flex min-h-0 flex-1">
      <!-- 分支侧栏（可拖宽 / 双击把手折叠） -->
      <aside
        v-show="!leftFold"
        class="shrink-0 overflow-y-auto border-r border-border [container:branch-sidebar/inline-size]"
        :class="[repoAnimOn && !leftFold ? repoAnimClass : '', 'repo-anim-1']"
        :style="{ width: leftW + 'px' }"
      >
        <div class="flex items-center gap-1 px-3 pt-3 pb-2 text-xs font-semibold tracking-wide text-muted-foreground">
          <span>{{ t("common.branch") }}</span>
          <!-- 远程 Fetch 失败的就地重试：只在失败时出现，不常驻错误条、不新开弹窗。
               放在标题右侧（不是列表上方），成功即消失，不挤动下方分支行。 -->
          <button
            v-if="fetchFreshness.failed"
            type="button"
            class="ml-1 flex min-w-0 cursor-pointer items-center gap-1 rounded-xs px-0.5 text-2xs font-normal tracking-normal text-muted-foreground transition-colors duration-fast hover:bg-hover hover:text-foreground disabled:cursor-default disabled:opacity-60"
            :disabled="fetchingRemote"
            :title="fetchingRemote ? t('app.branch.fetchingRemote') : t('app.branch.fetchFailed')"
            :aria-label="fetchingRemote ? t('app.branch.fetchingRemote') : t('app.branch.fetchFailed')"
            @click="fetchOnce()"
          >
            <RefreshCw
              class="size-3 shrink-0"
              :class="fetchingRemote && 'animate-spin'"
              aria-hidden="true"
            />
            <span class="truncate">{{ fetchingRemote ? t("app.branch.fetchingShort") : t("app.branch.fetchFailedShort") }}</span>
          </button>
          <!-- 视图切换：目录树（按 / 分层）/ 平铺（一行一个完整分支名）。
               偏好存设置里跨重启保留；与变更列表的 tree/flat 相互独立。 -->
          <Tooltip :text="settings.branchView === 'flat' ? t('app.branch.switchToTree') : t('app.branch.switchToFlat')">
            <button
              class="ml-auto cursor-pointer rounded-xs p-0.5 text-muted-foreground transition-colors duration-fast hover:bg-hover hover:text-foreground"
              :aria-label="settings.branchView === 'flat' ? t('app.branch.switchToTree') : t('app.branch.switchToFlat')"
              @click="toggleBranchView"
            >
              <ListTree v-if="settings.branchView === 'flat'" class="size-3.5" />
              <List v-else class="size-3.5" />
            </button>
          </Tooltip>
        </div>
        <!-- 分支模糊搜索（创建分支在工具栏按钮） -->
        <div ref="branchSearchEl" class="px-2 pb-2">
          <!-- relative 只包住 Input、不跟外层合并：外层带 pb-2，若让图标相对外层定位，
               top-1/2 算的是「输入框 + 下边距」的一半，图标会比输入框中心低 4px -->
          <div class="relative">
            <Search
              class="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input v-model="branchFilter" :placeholder="t('app.branch.searchPlaceholder')" class="h-7 pl-7 text-xs" />
          </div>
        </div>
        <!-- 分支列表：一层高亮 + 三组（本地 / 各远程 / 标签）。
             外层的 px-2 就是选中底色「两侧的留白」：底色层左右各让出 8px，行的圆角不贴侧栏边框。 -->
        <div ref="branchListEl" class="relative px-2 pb-2">
          <!-- 当前分支的高亮层：位置与尺寸由 composables/useBranchHighlight.ts 量出来后写进 style。
               行/胶囊自己不画选中底色 —— 只有这一层移动，文字与徽章原地不动。
               锚点可能是整行（本地/远程树）或置顶胶囊，所以横向偏移、宽高也一起量：
               从树行滑到胶囊时，底色要收成胶囊大小，而不是拖着一条整行色块。 -->
          <div
            class="branch-indicator pointer-events-none absolute top-0 left-0 bg-row-selected"
            :class="[
              branchHighlightShown ? 'opacity-100' : 'opacity-0',
              branchHighlightChip ? 'rounded-full' : 'rounded-sm',
            ]"
            :data-slide="branchHighlightSliding ? '' : undefined"
            :style="{
              transform: `translate(${branchHighlightX}px, ${branchHighlightY}px)`,
              width: `${branchHighlightW}px`,
              height: `${branchHighlightH}px`,
            }"
            aria-hidden="true"
          />

          <!-- 置顶胶囊带：没有组头，只用 12px Pin 做语义锚点；按点选顺序排列、显示完整分支名。
               搜索时已出现在这里的同名分支会从下方原树中剔除，避免一次搜索出现两行。
               没有可见项时整条不渲染，并用 collapse 过渡避免下方分组跳动。 -->
          <Transition name="collapse">
            <div v-if="pinnedFiltered.length">
              <div class="pinned-band" role="group" :aria-label="t('app.branch.pinned')">
                <Pin aria-hidden="true" />
                <button
                  v-for="b in pinnedFiltered"
                  :key="b.name"
                  type="button"
                  class="pinned-chip"
                  :class="{ on: b.current }"
                  :data-branch-current="(b.current && b.name === pinMarkerName) || undefined"
                  :data-branch-chip="(b.current && b.name === pinMarkerName) || undefined"
                  :title="pinnedChipTitle(b)"
                  :aria-label="pinnedChipLabel(b)"
                  @click="switchBranch(b, true, true)"
                  @contextmenu.prevent="openBranchMenu(b, $event)"
                >
                  <span class="min-w-0 truncate" :class="!b.current && aliasOf(b) && 'font-medium'">{{ aliasOf(b) || b.name }}</span>
                  <span
                    v-if="ownedElsewhere(b)"
                    class="shrink-0 text-muted-foreground"
                    :title="t('branches.tree.checkedOutAt', { path: ownedElsewhere(b) })"
                  >
                    <FolderGit2 class="size-3" aria-hidden="true" />
                  </span>
                  <BranchSyncBadge
                    :ahead="b.ahead"
                    :behind="b.behind"
                    :freshness="fetchFreshnessText"
                  />
                </button>
              </div>
            </div>
          </Transition>

          <!-- 本地分支组：一级栏。菜单与折叠分开，空/忙时仍保留相同的组头布局。 -->
          <div class="flex h-[var(--row-h-group)] items-center gap-1.5 rounded-sm pr-2 text-sm font-semibold select-none transition-colors duration-fast hover:bg-hover">
            <button
              type="button"
              class="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm pl-1.5 text-left focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:-outline-offset-1"
              :aria-expanded="!collapsedGroups.has('local')"
              @click="toggleGroup('local')"
            >
              <ChevronDown class="size-3 shrink-0 transition-transform duration-fast" :class="collapsedGroups.has('local') && '-rotate-90'" aria-hidden="true" />
              <GitBranch class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="min-w-0 truncate">{{ t("app.branch.local") }}</span>
              <!-- 数量只在组收起时显示，保留位置，展开/收起时菜单按钮不移位。 -->
              <span
                class="ml-auto shrink-0 pl-2 text-2xs font-normal text-muted-foreground tabular-nums"
                :class="!collapsedGroups.has('local') && 'invisible'"
              >{{ localBranches.length }}</span>
            </button>
            <Tooltip :text="t('app.branch.localActions')">
              <Button
                type="button"
                variant="quiet"
                size="icon"
                class="h-6 w-6 shrink-0"
                :aria-label="t('app.branch.localActions')"
                :aria-expanded="branchGroupMenu?.kind === 'local'"
                :aria-disabled="branchGroupMenuBlocked || undefined"
                :disabled="!branchGroupHasBranches('local')"
                @click="openBranchGroupMenu('local', $event)"
              >
                <MoreHorizontal class="size-3.5" aria-hidden="true" />
              </Button>
            </Tooltip>
          </div>
          <!-- Transition 的外层是高度动画容器，内层是唯一 grid item（overflow:hidden 见 style.css）；
               BranchTree 是多根 fragment，必须再包一层，否则 0fr 只作用于第一行 -->
          <Transition name="collapse">
            <div v-if="!collapsedGroups.has('local')">
              <div class="pt-0.5">
                <BranchTree
                  v-model="collapsedGroups"
                  :nodes="localNodes"
                  :flat="settings.branchView === 'flat'"
                  :owned-elsewhere="branchOwnedElsewhere"
                  :freshness="fetchFreshnessText"
                  :aliases="aliases"
                  @switch="(b) => switchBranch(b, true)"
                  @menu="openBranchMenu"
                />
              </div>
            </div>
          </Transition>

          <!-- 远程分组：一级栏图标+强调，默认收起。组与组之间留 6px（稿 v4 的间距）：
               间距是「换了一个组」的唯一信号，比缩进更早被读到 -->
          <template v-for="[prefix, list] in remoteGroups" :key="prefix">
            <div class="mt-1.5 flex h-[var(--row-h-group)] items-center gap-1.5 rounded-sm pr-2 text-sm font-semibold select-none transition-colors duration-fast hover:bg-hover">
              <button
                type="button"
                class="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm pl-1.5 text-left focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:-outline-offset-1"
                :aria-expanded="openRemotes.has(prefix)"
                @click="toggleRemote(prefix)"
              >
                <ChevronDown class="size-3 shrink-0 transition-transform duration-fast" :class="!openRemotes.has(prefix) && '-rotate-90'" aria-hidden="true" />
                <Cloud class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span class="min-w-0 truncate" :title="prefix">{{ prefix }}</span>
                <span
                  class="ml-auto shrink-0 pl-2 text-2xs font-normal text-muted-foreground tabular-nums"
                  :class="openRemotes.has(prefix) && 'invisible'"
                >{{ list.length }}</span>
              </button>
              <Tooltip :text="t('app.branch.remoteActions', { remote: prefix })">
                <Button
                  type="button"
                  variant="quiet"
                  size="icon"
                  class="h-6 w-6 shrink-0"
                  :aria-label="t('app.branch.remoteActions', { remote: prefix })"
                  :aria-expanded="branchGroupMenu?.prefix === prefix"
                  :aria-disabled="branchGroupMenuBlocked || undefined"
                  :disabled="!branchGroupHasBranches('remote', prefix)"
                  @click="openBranchGroupMenu('remote', $event, prefix)"
                >
                  <MoreHorizontal class="size-3.5" aria-hidden="true" />
                </Button>
              </Tooltip>
            </div>
            <Transition name="collapse">
              <div v-if="openRemotes.has(prefix)">
                <div class="pt-0.5">
                  <BranchTree
                    v-model="collapsedGroups"
                    :nodes="remoteNodeMap.get(prefix) ?? []"
                    :flat="settings.branchView === 'flat'"
                    :freshness="fetchFreshnessText"
                    @switch="(b) => switchBranch(b, true)"
                    @menu="openBranchMenu"
                  />
                </div>
              </div>
            </Transition>
          </template>

          <!-- 标签组：右键组头出 新建/AI Release Notes，右键行出 推送/删除/复制 -->
          <div
            class="mt-1.5 flex h-[var(--row-h-group)] cursor-pointer items-center gap-1.5 rounded-sm pr-2 pl-1.5 text-sm font-semibold select-none transition-colors duration-fast hover:bg-hover"
            :title="t('app.branch.tagsTitle')"
            @click="toggleGroup('gz:tags')"
            @contextmenu.prevent="tagHeaderMenu = { x: $event.clientX, y: $event.clientY }"
          >
            <ChevronDown class="size-3 shrink-0 transition-transform duration-fast" :class="collapsedGroups.has('gz:tags') && '-rotate-90'" />
            <Tag class="size-3.5 shrink-0 text-muted-foreground" />
            {{ t("app.branch.tags") }}
            <span
              class="ml-auto shrink-0 pl-2 text-2xs font-normal text-muted-foreground tabular-nums"
              :class="!collapsedGroups.has('gz:tags') && 'invisible'"
            >{{ tags.length }}</span>
          </div>
          <Transition name="collapse">
            <div v-if="!collapsedGroups.has('gz:tags')">
              <ul class="pt-0.5">
                <!-- 标签行与分支行同一套行高与左起点（28px）：它们读起来是同一种东西 ——
                     叶子。字号仍小一档：标签是标注，不是工作分支 -->
                <li
                  v-for="tag in tagsFiltered"
                  :key="tag.name"
                  class="flex h-[var(--row-h-branch)] cursor-pointer items-center gap-1.5 rounded-sm pr-2 pl-7 transition-colors duration-fast hover:bg-hover"
                  :title="tagTooltip(tag)"
                  @contextmenu.prevent="openTagMenu($event, tag.name)"
                >
                  <Tag class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span class="truncate text-xs">{{ tag.name }}</span>
                </li>
                <li v-if="!tagsFiltered.length" class="flex h-[var(--row-h-branch)] items-center pr-2 pl-7 text-xs text-muted-foreground">
                  {{ tags.length ? t("app.branch.noMatchingTags") : t("app.branch.noTags") }}
                </li>
              </ul>
            </div>
          </Transition>

          <!-- 子模块组：只读状态。无子模块时整组不渲染；读取失败时保留旧列表并给一行重试入口 -->
          <SubmoduleGroup
            v-if="submodules.length || submoduleError"
            :entries="submodules"
            :error="submoduleError"
            :retrying="retryingSubmodules"
            @retry="retrySubmodules"
          />
        </div>
      </aside>

      <!-- 左把手：拖宽 / 双击折叠（Ctrl+Shift+L）；折叠后点箭头展开 -->
      <div
        class="flex shrink-0 cursor-col-resize items-center justify-center transition-colors duration-fast hover:bg-primary/40"
        :class="leftFold ? 'w-3' : 'w-1'"
        :title="leftFold ? t('app.sidebar.expand', { key: 'Ctrl+Shift+L' }) : t('app.sidebar.resizeHint')"
        @dblclick="toggleFold('l')"
        @mousedown="!leftFold && startResize('l')"
      >
        <ChevronRight
          v-if="leftFold"
          class="size-3 text-muted-foreground"
          :aria-label="t('app.sidebar.expandLeft')"
          @click.stop="toggleFold('l')"
          @dblclick.stop
        />
      </div>

      <!-- 历史（滚动与虚拟化内聚在 HistoryGraph，App 只接加载更多） -->
      <section class="flex min-w-0 flex-1 flex-col" :class="[repoAnimOn ? repoAnimClass : '', 'repo-anim-2']">
        <div class="flex items-center gap-2 border-b border-border px-2.5 py-2">
          <!-- 视图范围：当前分支 / 所有分支 -->
          <Select
            v-model="historyMode"
            class="h-7 w-28 shrink-0 text-xs"
            :options="[
              { value: 'current', label: t('app.history.currentBranch') },
              { value: 'all', label: t('app.history.allBranches') },
            ]"
          />
          <!-- 文件路径过滤 chip，× 退出 -->
          <div
            v-if="historyFilePath"
            class="flex shrink-0 cursor-default items-center gap-1 rounded-xs bg-muted px-2 py-1 text-xs"
            :title="t('app.history.filteredByFile', { path: historyFilePath })"
          >
            {{ historyFilePath.split(/[\\/]/).pop() }}
            <X class="size-3 cursor-pointer transition-colors duration-fast hover:text-destructive" @click="historyFilePath = null" />
          </div>
          <div class="relative min-w-0 flex-1">
            <Search class="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input v-model="filter" :placeholder="t('app.history.searchPlaceholder')" class="h-7 pl-8 text-xs" />
          </div>
          <!-- 时间线放在历史区：用户在这里看提交，「找回被覆盖的提交」才想得起来。
               它只记录 HEAD 的移动，救不了未提交的改动 —— 这点在弹窗和确认框里都写明 -->
          <Tooltip :text="t('app.history.reflogTooltip')">
            <Button
              variant="quiet"
              size="icon"
              class="size-7 shrink-0"
              :disabled="!repo || busy"
              :aria-label="t('app.history.reflog')"
              @click="openReflog"
            >
              <History class="size-3.5" />
            </Button>
          </Tooltip>
        </div>
        <div class="relative min-h-0 flex-1">
          <!-- 切换分支时的 loading 遮罩 -->
          <Transition name="fade">
            <div
              v-if="historyLoading"
              class="absolute inset-0 z-10 grid place-items-center bg-background/60 text-sm backdrop-blur-[2px]"
            >
              <Spinner :label="t('common.loading')" />
            </div>
          </Transition>
          <HistoryGraph
            v-if="commits.length"
            :commits="commits"
            :filter="filter"
            :loading-more="loadingMore"
            :can-load-more="canLoadMore"
            @open-commit="(c: LogEntry) => (diffState = { kind: 'commit', target: c })"
            @commit-menu="onCommitMenu"
            @load-more="loadMorePage"
            @batch-cherry-pick="onBatchCherryPick"
            @batch-revert="onBatchRevert"
            @squash-range="onSquashRange"
            @export-patch="onExportPatch"
            @compare-range="onCompareRange"
          />
          <!-- 空态：这是用户看到的第一屏，值得比别的空态多花一点功夫 -->
          <div v-else-if="repo" class="grid h-full place-items-center">
            <div class="flex flex-col items-center gap-2.5 text-center">
              <div class="grid size-12 place-items-center rounded-lg bg-primary-soft">
                <GitBranch class="size-6 text-primary" />
              </div>
              <div class="text-sm text-muted-foreground">{{ t("app.history.emptyTitle") }}</div>
              <div class="text-xs text-muted-foreground">{{ t("app.history.emptyHint") }}</div>
            </div>
          </div>
          <!-- 首屏：欢迎 + 最近仓库 + 拖拽提示 -->
          <div v-else class="grid h-full place-items-center">
            <div class="flex w-[420px] flex-col items-center gap-5 text-center">
              <div class="grid size-14 place-items-center rounded-lg bg-primary-soft">
                <GitBranch class="size-7 text-primary" />
              </div>
              <div>
                <div class="text-lg font-semibold">{{ t("app.welcome.title") }}</div>
                <div class="mt-1.5 text-xs text-muted-foreground">
                  {{ t("app.welcome.hint") }}
                </div>
              </div>
              <Button size="sm" @click="openModal = 'choose'">
                <FolderOpen class="size-3.5" />
                {{ t("app.welcome.openRepo") }}
              </Button>
              <ul v-if="repos.length" class="max-h-44 w-full space-y-0.5 overflow-y-auto text-left">
                <li v-for="r in repos.slice(0, 8)" :key="r.path">
                  <button
                    class="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-xs transition-colors duration-fast hover:bg-hover"
                    :title="r.path"
                    @click="switchRepo(r.path)"
                  >
                    <span class="size-1.5 shrink-0 rounded-full bg-primary/40" />
                    <span class="shrink-0 font-medium">{{ r.name }}</span>
                    <span class="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">{{ r.path }}</span>
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      <!-- 右把手：拖宽 / 双击折叠（Ctrl+Shift+R）；折叠后点箭头展开 -->
      <div
        class="flex shrink-0 cursor-col-resize items-center justify-center transition-colors duration-fast hover:bg-primary/40"
        :class="rightFold ? 'w-3' : 'w-1'"
        :title="rightFold ? t('app.sidebar.expand', { key: 'Ctrl+Shift+R' }) : t('app.sidebar.resizeHint')"
        @dblclick="toggleFold('r')"
        @mousedown="!rightFold && startResize('r')"
      >
        <ChevronLeft
          v-if="rightFold"
          class="size-3 text-muted-foreground"
          :aria-label="t('app.sidebar.expandRight')"
          @click.stop="toggleFold('r')"
          @dblclick.stop
        />
      </div>

      <!-- 变更 -->
      <aside
        class="shrink-0 overflow-y-auto border-l border-border"
        :class="[repoAnimOn ? repoAnimClass : '', 'repo-anim-3']"
        :style="{ width: rightW + 'px' }"
      >
        <ChangesPanel
          :repo="repo"
          :status="status"
          :busy="busy"
          :commit-count="commits.length"
          :stash-rev="stashRev"
          :identity-rev="identityRev"
          :op="op ?? undefined"
          @op-continue="doOpContinue"
          @action="(fn: () => Promise<unknown>) => run(fn)"
          @open-diff="(t: DiffTarget) => (diffState = { kind: 'file', target: t })"
          @open-identity="openIdentitySettings"
          @file-history="(p: string) => (fileHistoryModal = p)"
          @file-blame="openBlameWorktree"
          @filter-history="(p: string) => (historyFilePath = p)"
          @amend="askAmend"
          @undo="askUndoCommit"
          @stash-drop="askStashDrop"
          @abort-merge="askAbortMerge"
          @discard-staged="askDiscardStaged"
          @reset-clean="askResetClean"
          @open-external="openConflictFile"
          @discard="(target: DiffTarget) =>
            openConfirm({
              title: target.untracked
                ? t('app.changes.deleteUntrackedTitle')
                : t('app.changes.discardTitle'),
              okText: target.untracked
                ? t('app.changes.deleteFile')
                : t('app.changes.discard'),
              body: target.untracked
                ? t('app.changes.deleteUntrackedBody', { path: target.path })
                : t('app.changes.discardBody', { path: target.path }),
              ok: () => api.discard(repo, target.path, target.untracked),
            })"
        />
      </aside>
    </div>

    <!-- 创建分支弹窗 -->
    <CreateBranchDialog
      v-model:open="showCreateBranch"
      v-model:prefix="newBranchPrefix"
      v-model:name="newBranchName"
      :prefixes="prefixes"
      :status="status"
      :busy="busy"
      @confirm="confirmCreateBranch()"
    />

    <!-- 打开仓库：本地 / 从远程克隆 -->
    <Transition name="dlg">
    <OpenRepoDialog
      v-if="openModal"
      :open="openModal"
      v-model:remote-url-input="remoteUrlInput"
      v-model:clone-name="cloneName"
      :clone-parent="cloneParent"
      :clone-busy="cloneBusy"
      :clone-err="cloneErr"
      :clone-err-detail="cloneErrDetail"
      @close="imeCloseOpenModal"
      @confirm-clone="imeDoClone"
      @start-clone="doClone"
      @pick-parent="pickCloneParent"
      @choose-local="openLocalRepo()"
      @remote="openRemoteClone"
      @init-repo="initRepoFromModal()"
      @touch-name="cloneNameTouched = true"
    />
    </Transition>

    <!-- 新建标签弹窗（target 为空 = 打在当前 HEAD） -->
    <CreateTagDialog
      v-model:open="showCreateTag"
      v-model:name="newTagName"
      v-model:msg="newTagMsg"
      :tag-target="tagTarget"
      :status="status"
      :busy="busy"
      @confirm="confirmCreateTag()"
    />

    <!-- 历史行右键菜单（ui/ContextMenu 统一渲染：Esc/键盘/外点关闭） -->
    <Transition name="dlg">
    <ContextMenu
      v-if="commitCtx"
      :x="commitCtx.x"
      :y="commitCtx.y"
      :items="[
        { label: t('app.commitMenu.copyShortHash'), fn: () => copyHash(commitCtx!.c.hash.slice(0, 10)) },
        { label: t('app.commitMenu.copyFullHash'), fn: () => copyHash(commitCtx!.c.hash) },
        { label: t('app.commitMenu.copyMessage'), fn: () => copyText(commitCtx!.c.subject) },
        { label: t('app.commitMenu.copyAuthor'), fn: () => copyText(commitCtx!.c.author) },
        { separator: true, label: '' },
        { label: t('app.commitMenu.createTag'), fn: () => openCreateTag(commitCtx!.c.hash) },
        {
          label: t('app.commitMenu.checkout'),
          fn: () =>
            openConfirm({
              title: t('app.commitMenu.checkoutTitle'),
              body: t('app.commitMenu.checkoutBody', {
                hash: commitCtx!.c.hash.slice(0, 10),
              }),
              ok: () => api.checkout(repo, commitCtx!.c.hash.slice(0, 10)),
            }),
        },
        {
          label: t('app.commitMenu.revert'),
          fn: () =>
            openConfirm({
              title: t('app.commitMenu.revertTitle'),
              body: t('app.commitMenu.revertBody', { subject: commitCtx!.c.subject }),
              ok: () => api.revert(repo, commitCtx!.c.hash),
            }),
        },
        {
          label: t('app.commitMenu.cherryPick'),
          fn: () =>
            openConfirm({
              title: t('app.commitMenu.cherryPickTitle'),
              body: t('app.commitMenu.cherryPickBody', {
                subject: commitCtx!.c.subject,
                branch: status?.branch ?? '',
              }),
              ok: () => api.cherryPick(repo, commitCtx!.c.hash),
            }),
        },
      ]"
      @close="commitCtx = null"
    />
    </Transition>

    <!-- 分支右键菜单：管理操作（切换在行单击） -->
    <Transition name="dlg">
    <ContextMenu
      v-if="branchMenu"
      :x="branchMenu.x"
      :y="branchMenu.y"
      :items="branchMenuItems(branchMenu.b)"
      @close="branchMenu = null"
    />
    </Transition>
    <!-- 标签行右键菜单 -->
    <Transition name="dlg">
    <ContextMenu
      v-if="tagMenu"
      :x="tagMenu.x"
      :y="tagMenu.y"
      :items="tagMenuItems(tagMenu.name)"
      @close="tagMenu = null"
    />
    </Transition>
    <!-- 分支组头菜单：和单条分支右键菜单分开，不会预选分支。 -->
    <ContextMenu
      v-if="branchGroupMenu"
      :x="branchGroupMenu.x"
      :y="branchGroupMenu.y"
      :items="branchGroupMenuItems"
      @close="branchGroupMenu = null"
    />
    <!-- 标签组头右键菜单 -->
    <Transition name="dlg">
    <ContextMenu
      v-if="tagHeaderMenu"
      :x="tagHeaderMenu.x"
      :y="tagHeaderMenu.y"
      :items="[
        { label: t('app.tagHeader.createTag'), fn: () => openCreateTag() },
        { label: t('app.tagHeader.releaseNotes'), fn: openReleaseNotes },
      ]"
      @close="tagHeaderMenu = null"
    />
    </Transition>
    <!-- ↑N 徽标下拉：Review / 放弃未推送 -->
    <Transition name="dlg">
    <ContextMenu
      v-if="aheadMenu"
      :x="aheadMenu.x"
      :y="aheadMenu.y"
      :items="aheadMenuItems()"
      @close="aheadMenu = null"
    />
    </Transition>
    <!-- 工作流入口下拉 -->
    <Transition name="dlg">
    <ContextMenu
      v-if="flowMenu"
      :x="flowMenu.x"
      :y="flowMenu.y"
      :items="flowMenuItems()"
      @close="flowMenu = null"
    />
    </Transition>

    <!-- 设置弹窗 -->
    <!-- 文件变更历史弹窗（左提交列表 / 右文件diff） -->
    <Transition name="dlg">
    <FileHistoryModal
      v-if="fileHistoryModal"
      :repo="repo"
      :path="fileHistoryModal"
      @close="fileHistoryModal = null"
      @file-blame="openBlame"
    />
    </Transition>

    <!-- 独立 blame 视图：可叠在文件历史之上；跳到提交时先关掉自己，避免两层遮挡 -->
    <BlameViewer
      v-if="blameState"
      :key="blameState.path + '::' + (blameState.rev ?? '')"
      :repo="repo"
      :path="blameState.path"
      :rev="blameState.rev"
      @close="blameState = null"
      @open-commit="openCommitFromBlame"
    />

    <!-- 新建 MR 预览（AI 生成标题/描述，可编辑）：渲染在 MrPreviewDialog.vue -->
    <MrPreviewDialog
      v-model:open="mrPreviewOpen"
      v-model:title="mrPreviewTitle"
      v-model:body="mrPreviewBody"
      :src="mrPreviewSrc"
      :dst="mrPreviewDst"
      :busy="mrPreviewBusy"
      :err="mrPreviewErr"
      :supports-prefill="mrPreviewPrefill"
      @regen="genMrDescription()"
      @copy="copyMrDraft()"
      @confirm="confirmMrPreview()"
    />

    <!-- AI Review 报告弹窗：渲染在 AiReviewDialog.vue -->
    <AiReviewDialog
      v-model:open="reviewOpen"
      :ahead="status?.ahead"
      :busy="reviewBusy"
      :err="reviewErr"
      :text="reviewText"
      :saved="reviewSaved"
      @save="saveReviewToFile()"
      @regen="startReview(true)"
    />

    <!-- AI Release Notes 弹窗（复用 Review 骨架）：渲染在 ReleaseNotesDialog.vue -->
    <ReleaseNotesDialog
      v-model:open="notesOpen"
      v-model:from="notesFrom"
      :options="notesOptions"
      :busy="notesBusy"
      :err="notesErr"
      :text="notesText"
      :saved="notesSaved"
      @save="saveNotesToFile()"
      @generate="genReleaseNotes()"
    />

    <Transition name="dlg">
    <SettingsModal
      v-if="showSettings"
      :repo="repo"
      :initial-tab="showSettingsTab"
      :app-version="appVersion"
      :update-available="updateAvailableVersion"
      :update-busy="updatePhase.kind === 'checking' || updatePhase.kind === 'downloading'"
      :check-result="updateCheckResult"
      @check-update="onManualCheckUpdate"
      @install-update="installUpdate()"
      @open-url="(u: string) => openUrl(u).catch(() => {})"
      @remote-changed="onRemoteChanged"
      @identity-changed="identityRev++"
      @close="showSettings = false"
    />
    </Transition>

    <!-- 高度固定：切仓库时 remoteWebUrl 与 status 都是异步回来的，用 v-if 会让
         按钮/文字先后出现并把底栏撑高（界面跳动）。这里统一 fixed 行高 + 占位不可见。 -->
    <footer class="flex h-8 shrink-0 items-center gap-3 border-t border-border bg-card px-3 text-xs text-muted-foreground">
      <span class="font-medium text-foreground">{{ status?.branch ?? "—" }}</span>
      <span class="flex-1" />
      <span
        class="tabular-nums transition-opacity duration-base"
        :class="status ? 'opacity-100' : 'opacity-0'"
        :aria-hidden="!status"
      >
        {{ status ? t("app.footer.changedFiles", { count: status.files.length }) : t("app.footer.changedFiles", { count: 0 }) }}
      </span>
      <!-- 不用 v-if 是为了不撑高底栏（见上）；淡入而不是突然 visible：
           远程信息是异步到的，硬切一帧就显得突兀。
           过渡包在外层 span 上，避免和 Button 自带的 transition-colors 抢同一属性
           （两者的声明顺序由产物 CSS 决定，不可控）。 -->
      <span
        class="transition-opacity duration-base"
        :class="remoteWebUrl ? 'opacity-100' : 'opacity-0'"
        :aria-hidden="!remoteWebUrl"
      >
        <Tooltip :text="remoteWebUrl ? t('app.footer.openRemoteTooltip') : t('app.footer.readingRemote')">
          <Button
            variant="ghost"
            size="sm"
            class="h-5 gap-1 px-1.5 text-xs"
            :disabled="!remoteWebUrl"
            :tabindex="remoteWebUrl ? undefined : -1"
            @click="openRemote"
            @contextmenu.prevent="remoteCtx = { x: $event.clientX, y: $event.clientY }"
          >
          <ExternalLink class="size-3" />
          {{ t("app.footer.remote") }}
          </Button>
        </Tooltip>
      </span>
      <Badge
        v-if="currentBranchNoUpstream"
        variant="warning"
        class="max-w-[24rem] cursor-default truncate"
        :title="t('app.footer.noUpstream')"
      >
         {{ t("app.footer.noUpstream") }}
      </Badge>
    </footer>

    <!-- diff 弹层 -->
    <Transition name="dlg">
    <DiffViewer
      v-if="diffState?.kind === 'file'"
      :key="diffState.target.path + diffState.target.cached"
      :repo="repo"
      :file="diffState.target"
      @refresh="refresh()"
      @close="diffState = null"
    />
    <DiffViewer
      v-else-if="diffState?.kind === 'commit'"
      :key="diffState.target.hash"
      :repo="repo"
      :commit="diffState.target"
      @close="diffState = null"
    />
    </Transition>

    <!-- 比较 A..B：提交清单 + 合并 diff 汇总 -->
    <Transition name="dlg">
      <RangeDiffDialog
        v-if="rangeDiff"
        :key="rangeDiff.a + rangeDiff.b"
        :repo="repo"
        :a="rangeDiff.a"
        :b="rangeDiff.b"
        :a-subject="rangeDiff.aSubject"
        :b-subject="rangeDiff.bSubject"
        @close="rangeDiff = null"
      />
    </Transition>

    <!-- 选项卡右键菜单（重命名 / 关闭；分组操作在右侧管理按钮里） -->
    <Transition name="dlg">
    <ContextMenu
      v-if="tabCtx"
      :x="tabCtx.x"
      :y="tabCtx.y"
      :items="[
        { label: t('app.tabMenu.rename'), fn: openRenameModal },
        { label: t('app.tabMenu.worktree'), fn: () => openWorktreeOf(tabCtx!.path) },
        { separator: true, label: '' },
        { label: t('common.close'), danger: true, fn: () => askCloseTab(tabCtx!.path) },
        { label: t('app.tabMenu.closeOthers'), fn: () => askCloseOthers(tabCtx!.path) },
      ]"
      @close="tabCtx = null"
    />
    </Transition>

    <!-- 分组文件夹右键菜单（重命名 / 管理 / 删除） -->
    <Transition name="dlg">
    <ContextMenu
      v-if="folderCtx"
      :x="folderCtx.x"
      :y="folderCtx.y"
      :items="[
        { label: t('app.folderMenu.rename'), fn: () => openGroupRename(folderCtx!.group) },
        { label: t('app.folderMenu.manage'), fn: () => openGroupMgr(folderCtx!.group) },
        { label: t('app.folderMenu.delete'), danger: true, fn: () => askDeleteGroup(folderCtx!.group) },
      ]"
      @close="folderCtx = null"
    />
    </Transition>

    <!-- 状态栏「远程」右键菜单：主页 / 新建 MR / 复制 origin -->
    <Transition name="dlg">
    <ContextMenu
      v-if="remoteCtx"
      :x="remoteCtx.x"
      :y="remoteCtx.y"
      :items="remoteMenuItems"
      @close="remoteCtx = null"
    />
    </Transition>

    <!-- 拖拽跟手标签（分组下拉 / 管理弹窗共用） -->
    <div
      v-if="itemDrag.on && itemDrag.active"
      class="pointer-events-none fixed z-[80] surface-menu rounded-sm px-2 py-1 text-xs"
      :style="{ left: itemDrag.x + 12 + 'px', top: itemDrag.y + 12 + 'px' }"
    >
      {{ itemDrag.name }}
    </div>

    <!-- 分组文件夹下拉：成员仓库列表，点击激活（渲染在 FolderDropdown.vue） -->
    <Transition name="dlg">
    <FolderDropdown
      v-if="folderDd"
      :dd="folderDd"
      :repos="repos"
      :current-repo="repo"
      @close="closeFolderDd"
      @close-force="folderDd = null"
      @open-mgr="(g: string) => openGroupMgr(g)"
      @member-activate="onMemberClick"
      @remove-member="removeMember"
      @drag-member="onFolderDragMember"
    />
    </Transition>

    <!-- 分组管理弹窗：新建 / 重命名 / 删除 / 分配仓库（渲染在 GroupManagerModal.vue） -->
    <Transition name="dlg">
    <GroupManagerModal
      v-if="showGroupMgr"
      v-model:group-list="groupList"
      :repos="repos"
      :current-repo="repo"
      :highlighted="mgrHighlighted"
      :initial-group="groupMgrFocus"
      :hidden="hiddenGroups"
      @toggle-hidden="toggleGroupHidden"
      @groups-change="syncGroupBarOrder"
      @close="closeGroupMgr"
      @create="openGroupCreate"
      @rename="openGroupRename"
      @delete="askDeleteGroup"
      @add-member="addMember"
      @add-members="addMembers"
      @remove-member="removeMember"
      @drag-member="onMgrDragMember"
    />
    </Transition>

    <!-- 分组命名弹窗（新建 / 重命名共用）：渲染在 GroupNameDialog.vue -->
    <GroupNameDialog
      v-model:open="groupModalOpen"
      v-model:name="groupNameDraft"
      v-model:picks="groupPicks"
      :mode="groupModalMode"
      :err="groupModalErr"
      :repos="repos"
      @confirm="confirmGroupModal()"
    />

    <!-- 仓库快速切换器（Ctrl+P）：渲染在 RepoSwitcher.vue -->
    <RepoSwitcher
      v-model:open="showSwitcher"
      v-model:query="switcherQuery"
      v-model:index="switcherIndex"
      :results="switcherResults"
      :current="repo"
      @pick="pickSwitcher"
      @keydown="onSwitcherKeydown"
    />

    <!-- 命令面板（Ctrl+K）：渲染在 CommandPalette.vue -->
    <CommandPalette
      v-model:open="showPalette"
      v-model:query="paletteQuery"
      v-model:index="paletteIndex"
      :results="paletteResults"
      @pick="pickPalette"
      @keydown="onPaletteKeydown"
    />

    <!-- 选项卡重命名弹窗 -->
    <TabRenameDialog
      v-model:open="tabRenameOpen"
      v-model:draft="renameDraft"
      :path="renameTarget"
      @confirm="confirmRename()"
    />

    <BranchAliasDialog
      v-model:open="branchAliasOpen"
      v-model:draft="branchAliasDraft"
      :branch-name="branchAliasEdit?.name ?? ''"
      :alias="metadataOf(aliases, branchAliasEdit?.name ?? '')"
      :note="metadataOf(notes, branchAliasEdit?.name ?? '')"
      :count="branchAliasValidation.count"
      :error="branchAliasError"
      :failure="branchAliasEdit?.failure ?? ''"
      :can-save="canSaveBranchAlias"
      :pending="branchAliasEdit?.pending ?? false"
      @save="submitBranchAlias(false)"
      @remove="submitBranchAlias(true)"
    />

    <!-- 分支重命名弹窗（右键菜单触发） -->
    <BranchRenameDialog
      v-model:open="branchRenameOpen"
      v-model:draft="branchRenameDraft"
      :branch-name="branchRename?.name ?? ''"
      @confirm="confirmBranchRename()"
    />

    <!-- 标签重命名弹窗（右键菜单触发）：只改本地，已推送过时提示手动处理远程 -->
    <RenameTagDialog
      v-model:open="tagRenameOpen"
      v-model:draft="tagRenameDraft"
      :tag-name="tagRename?.oldName ?? ''"
      :error="tagRenameError"
      :hint="tagRenameHint"
      :busy="busy"
      @confirm="confirmTagRename()"
    />

    <!-- 分支快速切换器（Ctrl+B）：渲染在 BranchSwitcher.vue -->
    <BranchSwitcher
      v-model:open="showBranchSwitcher"
      v-model:query="bsQuery"
      v-model:index="bsIndex"
      :results="bsResults"
      @pick="pickBranch"
      @keydown="onBranchSwitcherKeydown"
    />

    <!-- 工作流执行确认：渲染在 WorkflowConfirmDialog.vue -->
    <WorkflowConfirmDialog
      v-model:inputs="wfInputs"
      v-model:prefixes="wfPrefixes"
      v-model:stop-on-fail="wfStopOnFail"
      :confirm="wfConfirm"
      :ready="flowInputsReady()"
      :busy="busy"
      :status-branch="status?.branch"
      :prefix-options="prefixes"
      :slot-placeholder="slotPlaceholder"
      :batch-names="wfConfirm?.targets?.map((t) => t.name)"
      @close="wfConfirm = null"
      @confirm="confirmFlow()"
    />

    <!-- 自动更新：有新版本 / 下载中 / 安装失败。
         设置页开着时不弹：用户正在「关于」页里主动查，结果该在那一页里显示，
         再盖一个大窗等于让他关两次。下载/安装中仍然要弹（进度必须看得见）。 -->
    <UpdateDialog
      v-if="!showSettings || updatePhase.kind === 'downloading' || updatePhase.kind === 'ready'"
      v-model:phase="updatePhase"
      @install="installUpdate()"
      @later="updateLater()"
      @retry="installUpdate()"
      @close="updateReset()"
    />

    <!-- AI 生成不了提交信息时的手填输入框：执行流此刻真的停住等这一句 -->
    <WorkflowAskMessage v-model:ask="wfAsk" @answer="answerAsk" />

    <!-- 工作流执行进度：渲染在 WorkflowRunDialog.vue -->
    <WorkflowRunDialog
      :run="wfRun"
      :open="wfRunOpen"
      :busy="busy"
      @close="closeWfRun()"
      @retry="retryFlow()"
    />

    <!-- 多仓库批次进度：渲染在 WorkflowRunBatchDialog.vue -->
    <WorkflowRunBatchDialog
      :batch="wfBatch"
      :open="wfBatchOpen"
      :busy="busy"
      :repo="repo"
      @close="closeWfBatch()"
      @retry="retryBatchRow($event)"
      @resume="resumeBatchSkipped()"
      @switch-to="switchRepoFromBatch"
    />

    <!-- 拖拽仓库进窗口的提示遮罩 -->
    <div
      v-if="dragOver"
      class="pointer-events-none fixed inset-0 z-[70] grid place-items-center border-2 border-dashed border-primary/60 bg-primary/[0.04] text-sm text-primary"
    >
      {{ t("app.dropHint") }}
    </div>

    <!-- 批量删除分支：渲染在 BranchBatchDeleteDialog.vue -->
    <!-- 挂载顺序在 ErrorDialog 之前，错误框出现时才能压在其上（confirm 仍在最后） -->
    <BranchBatchDeleteDialog
      v-model:open="showBatchDelete"
      :session="batchDelete"
      :busy="busy"
      @execute="askBatchDelete"
      @retry="retryBatchDelete"
    />

    <!-- 错误确认框：渲染在 ErrorDialog.vue -->
    <ErrorDialog
      v-model:open="errorOpen"
      :message="error"
      :detail="errDetail"
      :can-retry="!!retryFn"
      :action-text="errorActionText"
      @retry="retryLast()"
      @action="runErrorAction()"
    />

    <!-- 时间线（reflog）：渲染在 ReflogModal.vue -->
    <ReflogModal
      v-model:open="showReflog"
      :entries="reflogEntries"
      :loading="reflogLoading"
      @pick="askResetTo"
    />

    <!-- 工作树：列表 + 切换 + 新建 / 移除 / 清理记录 -->
    <WorktreeModal
      v-model:open="showWorktree"
      :rows="worktreeRows"
      :loading="worktreeLoading"
      :current-repo="repo"
      :opened-paths="worktreeOpenedPaths"
      :branches="worktreeBranchChoices"
      :suggest-for="suggestWorktreePathFor"
      :busy="worktreeBusy"
      @open-worktree="openWorktreeAt"
      @refresh="openWorktree"
      @add="addWorktree"
      @remove="askRemoveWorktree"
      @prune="askPruneWorktrees"
    />

    <!-- 所有仓库总览：渲染在 ReposOverviewModal.vue -->
    <ReposOverviewModal
      v-model:open="showRepos"
      :rows="repoRows"
      :loading="reposLoading"
      :workflows="workflows.map((w) => w.name)"
      :group-order="groupList"
      :view="settings.repoView"
      @set-view="(v: 'group' | 'flat') => (settings.repoView = v)"
      @open-repo="switchRepo"
      @pull-all="pullAllRepos"
      @refresh="loadRepoRows"
      @run-workflow="runWorkflowOnRepos"
      @manage-workflows="openWorkflowManager"
    />

    <!-- 确认框（删除分支/丢弃/强推/推送预览）：渲染在 ConfirmDialog.vue -->
    <ConfirmDialog
      v-model:open="confirmOpen"
      v-model:checked="confirmChecked"
      v-model:text="confirmText"
      :title="confirmState?.title ?? ''"
      :body="confirmState?.body ?? ''"
      :input="confirmState?.input"
      :checkbox="confirmState?.checkbox"
      :ok-text="confirmState?.okText"
      :ok-variant="confirmState?.okVariant"
      :details="confirmState?.details"
      :note="confirmState?.note"
      :stats="confirmState?.stats"
      @confirm="confirmOk()"
    />
  </div>
</template>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity var(--dur-slow) var(--ease-out);
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* 顶栏：只过渡颜色/背景/边框，且悬停只在精细指针下生效 */
.topbar-crumb,
.sync-chip {
  transition:
    background-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out),
    border-color var(--dur-fast) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .topbar-crumb:hover,
  .sync-chip:hover {
    background-color: var(--hover);
  }
}
/* 顶栏按钮不做按下缩放；时长与曲线统一走令牌 */
header :deep(.gz-btn) {
  transition-property: color, background-color, border-color;
  transition-duration: var(--dur-fast);
  transition-timing-function: var(--ease-out);
}
header :deep(.gz-btn:active) {
  transform: none;
}
</style>
