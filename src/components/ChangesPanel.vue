<script setup lang="ts">
import { ref, computed, reactive, watch, nextTick, onMounted, onBeforeUnmount, type Component } from "vue";
import {
  Plus,
  Minus,
  GitMerge,
  MoreHorizontal,
  RotateCcw,
  Eraser,
  Sparkles,
  Archive,
  ArchiveRestore,
  Trash2,
  ChevronDown,
  Folder,
  FilePlus,
  FilePen,
  FileMinus,
  FileQuestion,
  FileSymlink,
  ListTree,
  List,
  Inbox,
  Search,
  X,
} from "@lucide/vue";
import * as api from "../gitApi";
import { pushWithDefaultRemote } from "../remoteOps";
import type { Status, StatusFile, StashEntry } from "../gitApi";
import type { DiffTarget } from "./DiffViewer.vue";
import { AI_PROMPTS, aiComplete, clipForAI } from "../ai";
import { settings } from "../settings";
import { t, type MessageKey } from "@/i18n";
import { humanizeMsg } from "../lib/errors";
import { readCommitConvention } from "../lib/repoDocs";
import { isUnmerged } from "../lib/conflict";
import {
  activePresetOf,
  compareIdentity,
  readIdentityStore,
  type IdentityPreset,
  type IdentityValue,
} from "../lib/commitIdentity";
import { relDateText } from "../lib/relDate";
import { buildFileRows, displayPath, tailName, type FileRow } from "../lib/fileTree";
import {
  canDrop,
  dragActivated,
  hitTestSection,
  type ChangeSection,
} from "../lib/fileDrag";
import {
  Button,
  Textarea,
  Tooltip,
  Spinner,
  Input,
  ContextMenu,
  toast,
  type MenuItem,
} from "@/components/ui";

const props = defineProps<{
  repo: string;
  status: Status | null;
  busy: boolean;
  commitCount: number; // 已加载提交数：>0 才可 amend，>1 才可撤销（根提交无 HEAD~1）
  /** App 每改动一次 stash 就自增：菜单开着时据此重取列表（index 是位置，过期列表会点错记录） */
  stashRev?: number;
  /** 设置页保存身份预设后自增：据此重读实际生效的 user.name / user.email */
  identityRev?: number;
  /** 进行中的多步操作（合并/拣选/撤销/变基）：冲突全解决后要给「完成」出口 */
  op?: { operation: string; display?: string; conflicts: string[] };
}>();

// 所有操作都抛回 App.run() 统一执行+刷新；diff 打开事件抛给 App
const emit = defineEmits<{
  action: [fn: () => Promise<unknown>];
  openDiff: [target: DiffTarget];
  /** 点身份胶囊：App 侧打开设置里的身份预设（现有唯一入口） */
  openIdentity: [];
  discard: [target: DiffTarget]; // 右键丢弃更改（App 侧二次确认）
  fileHistory: [path: string]; // 右键查看该文件历史
  fileBlame: [path: string]; // 右键查看该文件 blame
  filterHistory: [path: string]; // 右键在历史区按此文件过滤
  amend: [p: { message: string; stagedCount: number; onDone: () => void }]; // 追加到上次提交（App 侧确认）
  undo: []; // 撤销上次提交（App 侧确认）
  stashDrop: [index: number, subject: string]; // 删除 stash 记录（App 侧确认）
  abortMerge: []; // 放弃合并（App 侧确认）
  opContinue: []; // 完成进行中的操作（App 侧调用 + 刷新）
  openExternal: [repo: string, path: string]; // 用系统默认应用打开冲突文件（App 侧调后端，只读）
  // 丢弃暂存区全部改动（App 侧确认：新增文件删不删要用户定）
  discardStaged: [p: { paths: string[]; count: number; newCount: number; conflictCount: number }];
  resetClean: []; // 重置到干净状态（App 侧确认：破坏面最大，文案要写清范围）
}>();

// 切仓库时收起 stash 菜单/弹窗，避免上一仓库的列表串到新仓库
watch(
  () => props.repo,
  () => {
    stashMenuOpen.value = false;
    stashPushOpen.value = false;
    stashPopConfirm.value = null;
    commitMenuPos.value = null;
    // 文件右键菜单也是按当时仓库打开的；切走后旧菜单不能继续操作新仓库
    fileCtx.value = null;
    // 拖拽过程中切仓库：这次拖拽属于旧仓库，立即取消，避免松手后操作到新仓库
    cancelDrag();
    // AI 报错属于上一个仓库的那次尝试，不该跟着新仓库继续挂着
    aiErr.value = "";
    aiHint.value = false;
  },
);

// ---- 提交身份：显示实际生效的 user.name / user.email ----
// git config 读的是合并后的有效值，所以被全局配置或环境覆盖时也会如实显示；
// 若仓库关联了预设而实际值对不上，明确标出「不来自预设」，不拿预设值冒充。
const identity = ref<IdentityValue | null>(null); // null = 读取中
const identityErr = ref("");
const identityPreset = ref<IdentityPreset | null>(null);

async function loadIdentity() {
  const repo = props.repo;
  identityErr.value = "";
  identity.value = null; // 切仓库/刷新期间显示「读取中」，不拿上一个仓库的值顶替
  identityPreset.value = null;
  if (!repo) {
    identity.value = { name: "", email: "" };
    return;
  }
  try {
    const [name, email] = await api.getUser(repo);
    if (repo !== props.repo) return; // 读取期间切走了：旧仓库结果不写回
    identity.value = { name, email };
  } catch (e) {
    if (repo !== props.repo) return;
    identity.value = { name: "", email: "" };
    identityErr.value = humanizeMsg(e);
  }
  if (repo === props.repo) identityPreset.value = activePresetOf(readIdentityStore(), repo);
}
onMounted(loadIdentity);
watch(() => props.repo, loadIdentity);
watch(() => props.identityRev, loadIdentity);

const identityCmp = computed(() =>
  compareIdentity(identity.value ?? { name: "", email: "" }, identityPreset.value),
);
const identityIncomplete = computed(() => {
  const c = identityCmp.value;
  return c.source === "none" || !c.name || !c.email;
});
const identityWarning = computed(() => !!identityErr.value || identityIncomplete.value);
const identityText = computed(() => {
  if (!props.repo) return t("changes.identity.noRepo");
  if (identityErr.value) return t("changes.identity.loadFailed");
  if (identity.value === null) return t("changes.identity.loading");
  const c = identityCmp.value;
  if (c.source === "none") return t("changes.identity.missing");
  const pair = `${c.name || t("changes.identity.missingName")} <${c.email || t("changes.identity.missingEmail")}>`;
  if (c.source === "preset") return pair;
  return c.presetLabel
    ? t("changes.identity.notFromPreset", { identity: pair, preset: c.presetLabel })
    : pair;
});
const identityTitle = computed(() => {
  if (identityErr.value) return identityErr.value;
  if (identity.value === null) return t("changes.identity.tipLoading");
  const c = identityCmp.value;
  const who = `${c.name || t("changes.identity.missingName")} <${c.email || t("changes.identity.missingEmail")}>`;
  const lines = [t("changes.identity.tipEffective", { identity: who })];
  if (c.source === "none") {
    lines.push(t("changes.identity.tipNone"));
  } else if (!c.name || !c.email) {
    lines.push(t("changes.identity.tipIncomplete"));
  }
  if (c.source === "preset") {
    lines.push(t("changes.identity.tipFromPreset", { preset: c.presetLabel ?? "" }));
  } else if (c.presetLabel) {
    lines.push(t("changes.identity.tipPresetMismatch", { preset: c.presetLabel ?? "" }));
  }
  return lines.join("\n");
});

// 胶囊里只放名字与邮箱；长邮箱靠 ellipsis 收尾，完整说明仍走 identityTitle
const identityDisplay = computed(() => {
  if (!props.repo) return { name: t("changes.identity.noRepo"), email: "" };
  if (identityErr.value) return { name: t("changes.identity.loadFailed"), email: "" };
  if (identity.value === null) return { name: t("changes.identity.loading"), email: "" };
  const c = identityCmp.value;
  return {
    name: c.name || t("changes.identity.missingName"),
    email: c.email || t("changes.identity.missingEmail"),
  };
});
// 警告行：缺身份 / 读取失败 / 与关联预设不一致都要看得见（不能只藏在 title 里）
const identityNotice = computed(() => {
  if (!props.repo || identity.value === null) return "";
  const c = identityCmp.value;
  if (identityErr.value || identityWarning.value) return identityText.value;
  if (c.source === "manual" && c.presetLabel) return identityText.value;
  return "";
});

// ---- amend / 撤销上次提交：改写历史，确认框在 App 侧 ----
function askAmend() {
  emit("amend", {
    message: message.value,
    stagedCount: staged.value.length,
    onDone: () => {
      if (message.value) message.value = ""; // 新信息已被 amend 使用，清空草稿
    },
  });
}

// 「⋯」菜单：两项都写历史，菜单项带说明比常驻图标更好认（图标看不出是在改历史）
const commitMenuPos = ref<{ x: number; y: number } | null>(null);
// amend 要有可并入的东西；根提交没有 HEAD~1，撤销至少要 2 条提交
const canAmend = computed(
  () => !props.busy && props.commitCount > 0 && (!!staged.value.length || !!message.value.trim()),
);
const canUndoCommit = computed(() => !props.busy && props.commitCount > 1);
function openCommitMenu(ev: MouseEvent) {
  const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  commitMenuPos.value = {
    // 右对齐到按钮；菜单宽度按 220px 估，贴右边缘时不会溢出
    x: Math.max(6, rect.right - 220),
    y: rect.bottom + 4,
  };
}
const commitMenuItems = computed<MenuItem[]>(() => [
  { label: t("changes.commitMenu.amend"), disabled: !canAmend.value, fn: askAmend },
  { label: t("changes.commitMenu.undo"), disabled: !canUndoCommit.value, fn: () => emit("undo") },
]);

// ---- stash（暂存架）：菜单打开时懒加载列表，收纳/恢复走 App.run() ----
const stashMenuOpen = ref(false);
const stashAnchor = ref({ x: 0, y: 0 });
const stashMenuEl = ref<HTMLElement | null>(null);
const stashEntries = ref<StashEntry[] | null>(null); // null = 加载中
const stashErr = ref("");
const stashPushOpen = ref(false);
const stashMsg = ref("");
const stashUntracked = ref(false);
// 「恢复并删除」会丢掉 stash 记录，先弹确认（与 App.vue 的危险确认同款：焦点默认落「取消」）
const stashPopConfirm = ref<StashEntry | null>(null);
const stashPopCancelBtn = ref<{ $el: HTMLButtonElement } | null>(null);

watch([stashMenuOpen, stashEntries, stashErr], async () => {
  await nextTick();
  if (!stashMenuOpen.value || !stashMenuEl.value) return;
  stashAnchor.value = {
    x: Math.max(8, Math.min(stashAnchor.value.x, window.innerWidth - stashMenuEl.value.offsetWidth - 8)),
    y: Math.max(8, Math.min(stashAnchor.value.y, window.innerHeight - stashMenuEl.value.offsetHeight - 8)),
  };
});

// 每次打开菜单都重取：stash 列表会被别处改动（终端里的 git stash、App 自己的删除）
async function loadStash() {
  stashErr.value = "";
  stashEntries.value = null; // null = 加载中
  try {
    stashEntries.value = await api.stashList(props.repo);
  } catch (e) {
    stashErr.value = humanizeMsg(e);
  }
}
async function toggleStashMenu(ev: MouseEvent) {
  if (stashMenuOpen.value) {
    stashMenuOpen.value = false;
    return;
  }
  const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
  stashAnchor.value = {
    x: Math.min(rect.left, window.innerWidth - 320),
    y: rect.bottom + 4,
  };
  stashMenuOpen.value = true;
  await loadStash();
}
// 删除记录后 index 整体前移（stash@{0}、stash@{1}… 是位置，不是身份），所以列表必须重取：
// 留着旧列表不只是显示不对，下一次「恢复」会落到另一条记录上。列表是懒加载的、
// 不在 App 统一重拉的 status/log/branches 里，所以靠 stashRev 自增来通知。
watch(
  () => props.stashRev,
  () => {
    if (stashMenuOpen.value) void loadStash();
  },
);
// 恢复：pop=true 恢复并删除记录（冲突时 git 自动保留），pop=false 仅恢复
function stashRestore(index: number, pop: boolean) {
  stashMenuOpen.value = false;
  emit("action", async () => {
    await api.stashApply(props.repo, index, pop);
    toast(pop ? t("changes.stash.restoredRemoved") : t("changes.stash.restoredKept"));
  });
}
// pop=true 的入口先走这一步：确认按钮是破坏性红色，Esc/取消直接关掉
function askStashPop(e: StashEntry) {
  stashMenuOpen.value = false;
  stashPopConfirm.value = e;
  nextTick(() => stashPopCancelBtn.value?.$el.focus());
}
function closeStashPop() {
  stashPopConfirm.value = null;
}
function confirmStashPop() {
  const e = stashPopConfirm.value;
  if (!e) return;
  stashPopConfirm.value = null;
  stashRestore(e.index, true);
}
function onStashDialogKeydown(ev: KeyboardEvent) {
  if (ev.isComposing || ev.key !== "Escape") return;
  if (!stashPopConfirm.value && !stashPushOpen.value) return;
  ev.preventDefault();
  ev.stopPropagation();
  if (stashPopConfirm.value) closeStashPop();
  else stashPushOpen.value = false;
}
// 局部模态优先消费 Esc，避免同一次按键关闭下层窗口。
watch([stashPopConfirm, stashPushOpen], ([pop, push], _prev, onCleanup) => {
  if (!pop && !push) return;
  window.addEventListener("keydown", onStashDialogKeydown, true);
  onCleanup(() => window.removeEventListener("keydown", onStashDialogKeydown, true));
});
function openStashPush() {
  stashMenuOpen.value = false;
  stashMsg.value = "";
  stashUntracked.value = false;
  stashPushOpen.value = true;
}
function doStashPush() {
  stashPushOpen.value = false;
  const msg = stashMsg.value;
  const untracked = stashUntracked.value;
  emit("action", async () => {
    await api.stashPush(props.repo, msg || undefined, untracked);
    toast(t("changes.stash.pushed"));
  });
}
// 文件右键复制路径（rename 行取新路径）
function copyPath(p: string) {
  navigator.clipboard.writeText(p.split(" -> ").pop() ?? p).catch(() => {});
  toast(t("changes.copyPath.done"));
}

// 文件行单击选中、双击同一行才打开 diff——防扫视误触弹大窗（与 HistoryGraph 同策略）
const selKey = ref("");
// 拖拽结束会补发一次 click（mousedown/mouseup 不同元素时浏览器会这样派发），
// 用 setTimeout(0) 复位：click 在 mouseup 之后、定时器之前到达
let suppressClick = false;
function onRowClick(key: string, open: () => void) {
  if (suppressClick) return;
  if (selKey.value === key) open();
  else selKey.value = key;
}
function onDirClick(key: string) {
  if (suppressClick) return;
  toggleDir(key);
}

// ---- 拖拽文件到暂存 / 未暂存区 ----
// 不用 HTML5 DnD（WebView2 里不可靠，见 NOTES），用鼠标事件 + 阈值：
// 超过 5px 才算拖，松手落在另一个区才执行；不预先改列表，失败时状态本来就没动。
const stagedZone = ref<HTMLElement | null>(null);
const unstagedZone = ref<HTMLElement | null>(null);
const drag = ref<{
  source: ChangeSection;
  row: FileRow;
  repo: string;
  startX: number;
  startY: number;
  active: boolean;
  target: ChangeSection | null;
} | null>(null);

function stopDragListeners() {
  window.removeEventListener("mousemove", onDragMove);
  window.removeEventListener("mouseup", onDragEnd);
  window.removeEventListener("keydown", onDragKey, true);
  window.removeEventListener("blur", cancelDrag);
}

function cancelDrag() {
  if (!drag.value) return;
  const wasActive = drag.value.active;
  stopDragListeners();
  drag.value = null;
  if (wasActive) {
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
  }
}

function onRowMouseDown(ev: MouseEvent, row: FileRow, source: ChangeSection) {
  if (ev.button !== 0 || props.busy || drag.value) return;
  // 行内的按钮/链接有自己的点击语义，不从它们开始拖
  if ((ev.target as HTMLElement | null)?.closest("button,a,input,textarea,select")) return;
  // 阻止文字选中拖拽；click 仍会正常派发，拖拽结束后再用 suppressClick 吞掉
  ev.preventDefault();
  // preventDefault 会顺带阻止鼠标点击带来的聚焦；目录行靠键盘展开/收起，焦点不能丢
  const host = ev.currentTarget as HTMLElement | null;
  if (host && host.tabIndex >= 0) host.focus();
  drag.value = {
    source,
    row,
    repo: props.repo,
    startX: ev.clientX,
    startY: ev.clientY,
    active: false,
    target: null,
  };
  window.addEventListener("mousemove", onDragMove);
  window.addEventListener("mouseup", onDragEnd);
  window.addEventListener("keydown", onDragKey, true);
  // 窗口失焦（Alt+Tab、系统弹窗）时收不到 mouseup，不取消会一直停在拖拽态
  window.addEventListener("blur", cancelDrag);
}

function onDragMove(ev: MouseEvent) {
  const d = drag.value;
  if (!d) return;
  if (!d.active) {
    if (!dragActivated(d.startX, d.startY, ev.clientX, ev.clientY)) return;
    d.active = true;
  }
  const hit = hitTestSection(ev.clientX, ev.clientY, {
    staged: stagedZone.value?.getBoundingClientRect() ?? null,
    unstaged: unstagedZone.value?.getBoundingClientRect() ?? null,
  });
  d.target = canDrop(d.source, hit) ? hit : null;
}

function onDragKey(ev: KeyboardEvent) {
  if (ev.key !== "Escape" || !drag.value) return;
  // 拖拽中的 Esc 只取消拖拽，不要顺手关掉下层弹层
  ev.preventDefault();
  ev.stopPropagation();
  cancelDrag();
}

function onDragEnd() {
  const d = drag.value;
  stopDragListeners();
  drag.value = null;
  if (!d?.active) return;
  // 拖完浏览器会补发一次 click（可能落在行的最近共同祖先上）：吞掉它
  suppressClick = true;
  setTimeout(() => (suppressClick = false), 0);
  if (!d.target) return;
  const { repo, row, source, target } = d;
  if (source === "unstaged" && target === "staged") {
    emit("action", async () => {
      await api.stage(repo, [row.path]);
      toast(row.kind === "dir" ? t("changes.drag.stagedDir", { name: row.label }) : t("changes.drag.staged", { name: row.label }));
    });
  } else if (source === "staged" && target === "unstaged") {
    emit("action", async () => {
      await api.unstage(repo, [row.path]);
      toast(row.kind === "dir" ? t("changes.drag.unstagedDir", { name: row.label }) : t("changes.drag.unstaged", { name: row.label }));
    });
  }
}

onBeforeUnmount(() => {
  stopDragListeners();
  window.clearTimeout(stagedFlashTimer);
  window.clearTimeout(unstagedFlashTimer);
  window.clearTimeout(commitTextTimer);
  window.clearTimeout(commitLineTimer);
});

// 未暂存文件右键菜单
const fileCtx = ref<{
  x: number;
  y: number;
  f: StatusFile;
  cached: boolean;
  repo: string; // 打开菜单时的仓库，点击时不能改读 props.repo
} | null>(null);

// 提交信息草稿按仓库隔离（切选项卡互不串）。
// 注意必须是 reactive Map：computed setter 写入才能触发响应式失效，否则 AI 生成结果不会渲染
const drafts = reactive(new Map<string, string>());
const message = computed({
  get: () => drafts.get(props.repo) ?? "",
  set: (v: string) => drafts.set(props.repo, v),
});

const staged = computed(() =>
  (props.status?.files ?? []).filter((f) => f.x !== " " && f.x !== "?")
);
const unstaged = computed(() =>
  (props.status?.files ?? []).filter((f) => f.x === "?" || f.y !== " ")
);

// ---- 变更列表的目录树 ----
// 折叠状态只活在内存里（与分支树的折叠一致，都不跨重启保留）。
// key 自带 section 命名空间（"sd:src" / "uf:a.txt"），所以两个列表共用一个 Set 不会互相干扰。
const collapsedDirs = ref(new Set<string>());
function toggleDir(key: string) {
  const next = new Set(collapsedDirs.value);
  if (!next.delete(key)) next.add(key);
  collapsedDirs.value = next;
}

// 两个区块各自折叠（只活在内存里，与目录折叠一致）。折叠后区块只剩 26px 区块头，
// 列表不再占高；提交区仍然钉在底部。
const stagedCollapsed = ref(false);
const unstagedCollapsed = ref(false);

// 计数 0→1 时让胶囊底色闪一次：数字本身不滚动，背景是唯一的变化信号
const stagedFlash = ref(false);
const unstagedFlash = ref(false);
let stagedFlashTimer = 0;
let unstagedFlashTimer = 0;
function flashStaged() {
  stagedFlash.value = false;
  nextTick(() => {
    stagedFlash.value = true;
    window.clearTimeout(stagedFlashTimer);
    stagedFlashTimer = window.setTimeout(() => (stagedFlash.value = false), 160);
  });
}
function flashUnstaged() {
  unstagedFlash.value = false;
  nextTick(() => {
    unstagedFlash.value = true;
    window.clearTimeout(unstagedFlashTimer);
    unstagedFlashTimer = window.setTimeout(() => (unstagedFlash.value = false), 160);
  });
}
watch(
  () => staged.value.length,
  (n, prev) => {
    if (prev === 0 && n > 0) flashStaged();
  },
);
watch(
  () => unstaged.value.length,
  (n, prev) => {
    if (prev === 0 && n > 0) flashUnstaged();
  },
);

// 过滤框：树解决了「文件去哪了」，剩下的问题是「文件在哪」。
// 过滤在建树之前做，所以不会留下空目录；命中时目录一律展开，否则命中的文件会被藏起来。
const fileFilter = ref("");

// 视图切换：目录树 ↔ 平铺。偏好写在 settings 里而不是组件内 —— 能跨重启保留，
// 也和主题、字号这些界面偏好待在同一处。
const flatView = computed(() => settings.changeView === "flat");
function toggleChangeView() {
  settings.changeView = flatView.value ? "tree" : "flat";
}

// 文件行拆成「目录段 + 文件名」：目录段从右向左截断，保住离文件名最近的一段。
// 目录树视图里层级已经由缩进和目录行表达，不再重复显示目录段。
function pathParts(p: string): { dir: string; name: string } {
  const i = p.lastIndexOf("/");
  return i === -1 ? { dir: "", name: p } : { dir: p.slice(0, i), name: p.slice(i + 1) };
}
function rowDir(row: FileRow): string {
  return row.kind === "file" && flatView.value ? pathParts(displayPath(row.item)).dir : "";
}
function rowName(row: FileRow): string {
  if (row.kind !== "file") return row.label;
  return flatView.value ? pathParts(displayPath(row.item)).name : row.label;
}

// pathOf 给的是 git 认的新路径；matchOf 额外把 porcelain 的原始串（重命名是 "old -> new"）
// 也算进过滤 —— 用旧名也能搜到，这是它一直以来的行为，重构时别弄丢
const stagedRows = computed(() =>
  buildFileRows(staged.value, displayPath, {
    section: "s",
    collapsed: collapsedDirs.value,
    filter: fileFilter.value,
    flat: flatView.value,
    matchOf: (f) => f.path,
  })
);
const unstagedRows = computed(() =>
  buildFileRows(unstaged.value, displayPath, {
    section: "u",
    collapsed: collapsedDirs.value,
    filter: fileFilter.value,
    flat: flatView.value,
    matchOf: (f) => f.path,
  })
);

// 批量暂存：逐个 add 而不是一次全传。
// 一次全传时 git 遇到任何一个读不了的文件（Windows 保留名 CON/AUX/NUL……、
// 刚被别的程序删掉的、权限不足的）就会整批失败——其余正常的文件一个都没暂存上，
// 用户还得自己找出是哪个坏。逐个跑则坏文件只影响它自己。
async function stageAll(repo: string, files: string[]) {
  const failed: { path: string; msg: string }[] = [];
  let ok = 0;
  for (const path of files) {
    try {
      await api.stage(repo, [path]);
      ok += 1;
    } catch (e) {
      failed.push({ path, msg: humanizeMsg(e) });
    }
  }
  if (!failed.length) {
    toast(t("changes.stage.allDone", { count: ok }));
    return;
  }
  // 失败提示带上具体文件名：只说「3 个文件失败」用户还是不知道去改哪个
  const worst = failed[0];
  toast(
    ok
      ? t("changes.stage.allPartial", {
          ok,
          failed: failed.length,
          file: tailName(worst.path),
          msg: worst.msg,
        })
      : `${tailName(worst.path)} — ${worst.msg}`,
    "warn",
  );
}

// 区块头批量操作：无内容时不发空命令（按钮始终在 DOM 里，只是默认透明）
function unstageAll() {
  if (!staged.value.length) return;
  const repo = props.repo;
  const paths = staged.value.map((f) => filePath(f));
  const count = paths.length;
  emit("action", async () => {
    await api.unstage(repo, paths);
    toast(t("changes.action.unstageCount", { count }));
  });
}
function stageAllUnstaged() {
  if (!unstaged.value.length) return;
  const repo = props.repo;
  const paths = unstaged.value.map((f) => filePath(f));
  emit("action", () => stageAll(repo, paths));
}
function discardStagedAll() {
  if (!staged.value.length) return;
  askDiscardStaged();
}

// 目录行的暂存/取消暂存：git 的 pathspec 本来就认目录，把目录当路径传进去就会展开整棵子树
function stageDir(row: FileRow) {
  emit("action", async () => {
    await api.stage(props.repo, [row.path]);
    toast(t("changes.drag.staged", { name: row.label }));
  });
}
function unstageDir(row: FileRow) {
  emit("action", async () => {
    await api.unstage(props.repo, [row.path]);
    toast(t("changes.drag.unstaged", { name: row.label }));
  });
}

// 树里位置已经表达了目录，重命名行只显示两个**文件名**（完整路径在 tooltip 里）；
// 两个名字相同（整目录改名，位移已经说明了一切）时返回 null，退化成只显示文件名
function renameNames(f: StatusFile): [string, string] | null {
  const rp = renameParts(f.path);
  if (!rp) return null;
  const a = tailName(rp[0]);
  const b = tailName(rp[1]);
  return a === b ? null : [a, b];
}

function label(f: StatusFile): string {
  if (f.x === "?") return "?"; // 未跟踪
  return (f.y !== " " ? f.y : f.x).toUpperCase();
}

// 有未合并文件 = 合并/rebase 冲突进行中，此时必须给用户一个「放弃合并」的出口，
// 否则只能自己去终端 merge --abort（这是唯一会把用户踢出应用的高频场景）
const conflictFiles = computed(() => (props.status?.files ?? []).filter(isUnmerged));

// 横幅配色：语义色混进卡片底色，得到「同色系淡底 + 同色系边框」。
// 为什么不写成 Tailwind 的 bg-[var(--c-mod)]/10：那个类会先被编译成
// `background-color: var(--c-mod)`（全不透明！），再在 @supports 里覆盖成 color-mix。
// 一旦 @supports 判定不通过，横幅就变成一整块实心蓝，字全糊在里面 —— 之前那个
// 「蓝色空框」就是这么来的。这里用内联样式，两条声明各自独立回退：
// 先给 --muted（灰底，任何引擎都能读），浏览器支持 color-mix 时再覆盖成彩色底。
function bannerStyle(color: string) {
  const style: Record<string, string> = {
    borderColor: "var(--border-soft)",
    backgroundColor: "var(--muted)",
    borderLeft: `2px solid ${color}`,
  };
  if (typeof CSS !== "undefined" && CSS.supports?.("background-color", "color-mix(in srgb, red 10%, blue)")) {
    style.backgroundColor = `color-mix(in srgb, ${color} 12%, var(--card))`;
    style.borderColor = `color-mix(in srgb, ${color} 30%, var(--border-soft))`;
  }
  return style;
}

// 进行中的多步操作：冲突态不只是 merge，cherry-pick / revert 也会停在半路。
// 按后端真正支持的能力给动作：rebase / am 目前只能回终端收尾，就不显示会报错的「完成」。
const opInfo = computed(() => {
  const op = props.op?.display || props.op?.operation || "";
  const meta: Record<
    string,
    { title: string; noun: string; finishable: boolean; guide?: string }
  > = {
    merge: {
      title: t("changes.op.merge.title"),
      noun: t("changes.op.merge.noun"),
      finishable: true,
    },
    "cherry-pick": {
      title: t("changes.op.cherryPick.title"),
      noun: t("changes.op.cherryPick.noun"),
      finishable: true,
    },
    revert: {
      title: t("changes.op.revert.title"),
      noun: t("changes.op.revert.noun"),
      finishable: true,
    },
    rebase: {
      title: t("changes.op.rebase.title"),
      noun: t("changes.op.rebase.noun"),
      finishable: false,
      guide: t("changes.op.rebase.guide"),
    },
    am: {
      title: t("changes.op.am.title"),
      noun: t("changes.op.am.noun"),
      finishable: false,
      guide: t("changes.op.am.guide"),
    },
  };
  const m = meta[op];
  return m ? { ...m, left: props.op?.conflicts.length ?? 0 } : null;
});

// 状态 → 图标 + 颜色 + 文案键（descKey 在渲染时再取当前语言，模块级常量只建一次）。
// 图标与状态色使用同一批语义令牌：新增绿、修改蓝、删除红、重命名紫、冲突琥珀。
const STATUS_META: Record<string, { icon: Component; cls: string; descKey: MessageKey }> = {
  A: { icon: FilePlus, cls: "text-[var(--c-add)]", descKey: "changes.status.added" },
  M: { icon: FilePen, cls: "text-[var(--c-mod)]", descKey: "changes.status.modified" },
  D: { icon: FileMinus, cls: "text-[var(--c-del)]", descKey: "changes.status.deleted" },
  R: { icon: FileSymlink, cls: "text-[var(--c-ren)]", descKey: "changes.status.renamed" },
  "?": { icon: FileQuestion, cls: "text-[var(--c-conf)]", descKey: "changes.status.untracked" },
  U: { icon: GitMerge, cls: "text-[var(--c-conf)]", descKey: "changes.status.conflict" },
};
function statusMeta(f: StatusFile) {
  return (
    STATUS_META[label(f)] ?? {
      icon: FilePen,
      cls: "text-muted-foreground",
      descKey: "changes.status.changed" as MessageKey,
    }
  );
}

// porcelain rename 行是 "old -> new" 整串，拆开显示
function renameParts(path: string): [string, string] | null {
  const i = path.indexOf(" -> ");
  return i === -1 ? null : [path.slice(0, i), path.slice(i + 4)];
}

// 传给 git 的必须是新路径（rename 整串 git 不认）；显示仍走 renameParts
function filePath(f: StatusFile): string {
  return f.path.split(" -> ").pop()!;
}

// 丢弃暂存区全部改动时要交给 git 的路径。重命名行必须**同时给旧名和新名** ——
// 旧名在 HEAD 里会被还原，新名不在 HEAD 里会被删除，只给一个会留下「D old.txt」这种残缺状态。
// 未跟踪文件不在暂存区，天生不会进这个列表。
function stagedPaths(): string[] {
  const out: string[] = [];
  for (const f of staged.value) {
    const rp = renameParts(f.path);
    if (rp) out.push(rp[0], rp[1]);
    else out.push(filePath(f));
  }
  return out;
}
function askDiscardStaged() {
  emit("discardStaged", {
    paths: stagedPaths(),
    // paths 里重命名算两个，所以文件数单独给，免得确认框报错数量
    count: staged.value.length,
    // x === "A" 的文件在 HEAD 里不存在，删不删磁盘上的文件得用户在确认框里定
    newCount: staged.value.filter((f) => f.x === "A").length,
    // 冲突文件按 HEAD 版本解决等于放弃已手动解决的内容，确认框要单独提示
    conflictCount: staged.value.filter(isUnmerged).length,
  });
}

const canCommit = computed(
  () => !props.busy && staged.value.length > 0 && message.value.trim().length > 0
);

// 勾选「提交后推送」时，提交完自动 push（无上游自动 -u）
const pushAfterCommit = ref(false);

// 提交成功反馈：按钮文案交叉淡出成「已提交 N 个文件」，600ms 后回原；
// 顶部 1px 分隔线同时闪一次。键盘 Ctrl+Enter 不触发这组动效。
const committedCount = ref(0);
const commitLineFlash = ref(false);
let commitTextTimer = 0;
let commitLineTimer = 0;
const submitText = computed(() =>
  committedCount.value
    ? t("changes.commit.doneCount", { count: committedCount.value })
    : staged.value.length
      ? t("changes.commit.submitCountFiles", { count: staged.value.length })
      : t("changes.commit.noStaged"),
);
const submitKey = computed(() =>
  committedCount.value ? "done" : staged.value.length ? "count" : "empty",
);
function flashCommit(count: number) {
  committedCount.value = count;
  window.clearTimeout(commitTextTimer);
  commitTextTimer = window.setTimeout(() => (committedCount.value = 0), 600);
  commitLineFlash.value = false;
  nextTick(() => (commitLineFlash.value = true));
  window.clearTimeout(commitLineTimer);
  commitLineTimer = window.setTimeout(() => (commitLineFlash.value = false), 300);
}

// 输入法组词中的 Ctrl+Enter 不该提交——此时 message 里还没有候选词
function onCommitKeydown(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (canCommit.value) doCommit();
}
// 主按钮不再 disabled：无暂存 / 无信息时点它得到明确提示，而不是一个点不动的假按钮
function onSubmitClick() {
  if (props.busy) return;
  if (!staged.value.length) {
    toast(t("changes.commit.noStaged"), "warn");
    return;
  }
  if (!message.value.trim()) {
    toast(t("changes.commit.needMessage"), "warn");
    return;
  }
  doCommit(true);
}
function doCommit(animate = false) {
  // 绑定仓库与分支：提交与推送之间用户可能切走选项卡（切仓库不拦 busy），
  // 而 props.repo 是响应式的 —— 第二次读取会拿到新仓库，改动就被推到别的仓库去了
  const repo = props.repo;
  const branch = props.status?.branch ?? "";
  const count = staged.value.length;
  emit("action", async () => {
    await api.commit(repo, message.value);
    drafts.set(repo, ""); // 清的是这个仓库的草稿，不是「当前」仓库的
    if (pushAfterCommit.value) await pushWithDefaultRemote(repo, branch);
    if (animate) flashCommit(count);
    toast(pushAfterCommit.value ? t("changes.commit.pushed") : t("changes.commit.committed"));
  });
}

// ---- B6：AI 生成的信息不静默覆盖已输入草稿——挂起待确认（覆盖 / 保留原内容）----
const pendingMsg = ref("");
function applyGenerated(text: string) {
  if (message.value.trim()) pendingMsg.value = text;
  else message.value = text;
}
function applyPending() {
  message.value = pendingMsg.value;
  pendingMsg.value = "";
}

// ---- AI 生成提交信息：暂存区 diff → 提交框，人工可改后再提交（不自动提交）----
const aiBusy = ref(false);
const aiErr = ref("");
// 这个位置承载两种东西，生命周期不同，不能混为一谈：
//   前置条件提示 —— 「你点了但什么都没发生」的原因，条件一满足就该自己退场
//     （给它关闭按钮等于把「没做的事」说成做了）；
//   请求失败 —— 常带可执行的解决办法（例如「换个模型代号」），交给用户点 × 收起。
//     不猜秒数自动消失：读到一半就没了比一直挂着更糟。
const aiHint = ref(false);

// 前置条件成立后提示自己退场，不需要用户动手
watch([() => settings.aiEnabled, () => staged.value.length], () => {
  if (aiHint.value) {
    aiErr.value = "";
    aiHint.value = false;
  }
});

async function genCommitMsg() {
  if (aiBusy.value) return;
  if (settings.aiEnabled !== "on") {
    aiHint.value = true;
    aiErr.value = t("changes.ai.disabled");
    return;
  }
  if (!staged.value.length) {
    aiHint.value = true;
    aiErr.value = t("changes.ai.needStaged");
    return;
  }
  aiBusy.value = true;
  aiErr.value = "";
  // 绑定仓库：diff / AI 之间用户可能切走选项卡，必须读同一个仓库
  const repo = props.repo;
  try {
    const d = await api.diff(
      repo,
      staged.value.map((f) => filePath(f)),
      true
    );
    // 不再取近期提交推断风格：统一规范由提示词固定（Conventional Commits），
    // 历史里的不规范提交不该被学过来。仓库自己写明的规范仍优先。
    const convention = await readCommitConvention(repo);
    const text = await aiComplete(
      AI_PROMPTS.commitMessage.system(settings.aiCommitLang, convention),
      AI_PROMPTS.commitMessage.user(clipForAI(d), convention),
    );
    if (props.repo !== repo) return; // 生成期间切走了：结果属于旧仓库，写进去会串草稿
    applyGenerated(text);
  } catch (e) {
    aiHint.value = false;
    aiErr.value = humanizeMsg(e);
  } finally {
    aiBusy.value = false;
  }
}
</script>

<template>
  <div
    class="flex h-full flex-col"
    :class="drag?.active && 'cursor-grabbing select-none'"
  >
    <!-- 进行中的多步操作横幅。
         右栏本来就窄（默认 300px 上下），所以：标题一行说清「在做什么 + 还剩几个」，
         解释压成一行小字（只在有冲突时出现，解决完了就不必再教一遍），
         主操作做成实心按钮压在最下 —— 之前三样挤在一行，文字被按钮压得折行。 -->
    <div
      v-if="opInfo"
      class="mx-3 mt-3 shrink-0 overflow-hidden rounded-md border"
      :style="bannerStyle(opInfo.left ? 'var(--c-mod)' : 'var(--c-add)')"
    >
      <div class="flex items-center gap-1.5 px-2 pt-2">
        <GitMerge
          class="size-3.5 shrink-0"
          :class="opInfo.left ? 'text-[var(--c-mod)]' : 'text-[var(--c-add)]'"
        />
        <span class="min-w-0 flex-1 truncate text-xs font-semibold">
          {{ opInfo.title }}
        </span>
        <span
          v-if="opInfo.left"
          class="shrink-0 rounded-xs px-1 text-2xs font-semibold tabular-nums text-[var(--c-mod)]"
        >
          {{ t("changes.op.remaining", { count: opInfo.left }) }}
        </span>
      </div>
      <p class="mt-1 px-2 text-2xs leading-snug text-muted-foreground">
        <template v-if="opInfo.left">
          {{ opInfo.finishable ? t("changes.op.finishHint") : t("changes.op.manualHint") }}
        </template>
        <template v-else>{{ t("changes.op.allResolved") }}</template>
      </p>
      <p v-if="opInfo.guide" class="mt-0.5 px-2 text-2xs leading-snug text-muted-foreground">
        {{ opInfo.guide }}
      </p>
      <div v-if="opInfo.finishable" class="mt-1.5 flex justify-end px-2 pb-2">
        <Button
          v-if="opInfo.left"
          variant="ghost"
          size="sm"
          class="h-6 px-2 text-xs"
          @click="emit('abortMerge')"
        >
          {{ t("changes.op.abort", { op: opInfo.noun }) }}
        </Button>
        <Button v-else size="sm" class="h-6 px-2 text-xs" @click="emit('opContinue')">
          {{ t("changes.op.finish", { op: opInfo.noun }) }}
        </Button>
      </div>
    </div>

    <!-- 冲突态横幅：没有 op 状态时（例如外部操作留下的冲突）兜底给「放弃合并」出口 -->
    <div
      v-if="!opInfo && conflictFiles.length"
      class="mx-3 mt-3 shrink-0 overflow-hidden rounded-md border"
      :style="bannerStyle('var(--c-mod)')"
    >
      <div class="flex items-center gap-1.5 px-2 pt-2">
        <GitMerge class="size-3.5 shrink-0 text-[var(--c-mod)]" />
        <span class="min-w-0 flex-1 truncate text-xs font-semibold">{{ t("changes.conflict.title") }}</span>
        <span class="shrink-0 rounded-xs px-1 text-2xs font-semibold tabular-nums text-[var(--c-mod)]">
          {{ conflictFiles.length }}
        </span>
      </div>
      <p class="mt-1 px-2 text-2xs leading-snug text-muted-foreground">
        {{ t("changes.conflict.hint") }}
      </p>
      <div class="mt-1.5 flex justify-end px-2 pb-2">
        <Button variant="ghost" size="sm" class="h-6 px-2 text-xs" @click="emit('abortMerge')">
          {{ t("changes.conflict.abort") }}
        </Button>
      </div>
    </div>

    <!-- 过滤框：树解决了「文件去哪了」，剩下的问题是「文件在哪」—— 几十个文件在两个列表里
         各滚一遍太慢。放在面板顶部而不是「未暂存」标题行，因为一个词要同时过滤两个列表，
         而那两个标题行都已经挤满了（标签 + 徽标 + 两个按钮）。 -->
    <div v-if="staged.length + unstaged.length" class="mx-3 mt-2 flex shrink-0 items-center gap-1.5">
      <div class="relative flex-1">
        <Search
        class="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        v-model="fileFilter"
        class="h-7 pr-7 pl-7 text-xs"
        :placeholder="t('changes.filter.placeholder')"
        :aria-label="t('changes.filter.placeholder')"
      />
        <button
          v-if="fileFilter"
          class="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground transition-colors duration-fast hover:text-foreground"
          :aria-label="t('changes.filter.clear')"
          @click="fileFilter = ''"
        >
          <X class="size-3.5" />
        </button>
      </div>
      <!-- 视图切换：图标画的是「切过去会变成什么」，不是当前是什么 —— 配 tooltip 读才没有歧义 -->
      <Tooltip :text="flatView ? t('changes.view.toTree') : t('changes.view.toFlat')">
        <Button
          variant="ghost"
          size="icon"
          class="h-7 w-7 shrink-0 text-muted-foreground"
          :aria-label="flatView ? t('changes.view.toTree') : t('changes.view.toFlat')"
          @click="toggleChangeView"
        >
          <ListTree v-if="flatView" class="size-3.5" />
          <List v-else class="size-3.5" />
        </Button>
      </Tooltip>
      <!-- 重置：作用于整个工作区（暂存 + 未暂存 + 未跟踪），所以放在面板级而不是某个区段标题行 -->
      <Tooltip :text="t('changes.reset.clean')">
        <Button
          v-if="status?.files.length"
          variant="ghost"
          size="icon"
          class="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
          :disabled="busy"
          :aria-label="t('changes.reset.clean')"
          @click="emit('resetClean')"
        >
          <Eraser class="size-3.5" />
        </Button>
      </Tooltip>
    </div>

    <!-- 变更列表：两个区块共用一条滚动区，提交区钉在底部。
         区块头 32px 可折叠；文件行/目录行 30px，操作按钮 hover 或键盘聚焦时出现。 -->
    <div class="min-h-0 flex-1 overflow-y-auto pb-1">
      <!-- 已暂存（整块是拖拽投放区：把未暂存文件拖进来即 stage） -->
      <section ref="stagedZone" class="changes-section relative">
        <div class="changes-sec-head sec-head--bottom">
          <button
            type="button"
            class="sec-toggle"
            :aria-expanded="!stagedCollapsed"
            :aria-label="t('changes.section.toggleStaged')"
            @click="stagedCollapsed = !stagedCollapsed"
          >
            <ChevronDown class="section-chevron" :class="stagedCollapsed && 'is-collapsed'" />
            <span class="min-w-0 truncate">{{ t("changes.section.staged") }}</span>
            <span class="changes-count" :class="{ 'count-flash': stagedFlash }">{{ staged.length }}</span>
          </button>
          <span
            class="sec-actions"
            :class="staged.length ? 'has-items' : ''"
          >
            <Tooltip :text="t('changes.action.unstageAll')">
              <button
                type="button"
                class="mini-btn"
                :aria-label="t('changes.action.unstageAll')"
                @click="unstageAll"
              >
                <Minus class="size-3.5" />
              </button>
            </Tooltip>
            <Tooltip :text="t('changes.discardStaged.tooltip')">
              <button
                type="button"
                class="mini-btn hover:text-destructive"
                :aria-label="t('changes.discardStaged.aria')"
                @click="discardStagedAll"
              >
                <Trash2 class="size-3.5" />
              </button>
            </Tooltip>
          </span>
        </div>
        <Transition name="collapse">
          <div v-if="!stagedCollapsed" class="min-h-0">
            <!-- TransitionGroup 负责列表内重排的 FLIP 与行的进出场；relative 给离场行的
                 position:absolute 提供包含块（行宽在 .row-leave-active 里钉住） -->
            <TransitionGroup name="row" tag="ul" class="relative">
              <template v-for="row in stagedRows" :key="row.key">
                <!-- 目录行：点整行展开/收起，右侧按钮对整棵子树生效；拖拽按整目录处理 -->
                <li
                  v-if="row.kind === 'dir'"
                  class="changes-file group/li cursor-pointer"
                  :class="drag?.active && drag.row === row && 'opacity-60'"
                  :style="{ paddingLeft: 8 + row.depth * 12 + 'px' }"
                  :title="t('changes.dir.pathCount', { path: row.path, count: row.count })"
                  tabindex="0"
                  role="button"
                  :aria-expanded="!row.collapsed"
                  @mousedown="onRowMouseDown($event, row, 'staged')"
                  @click="onDirClick(row.key)"
                  @keydown.enter.prevent="toggleDir(row.key)"
                  @keydown.space.prevent="toggleDir(row.key)"
                >
                  <ChevronDown class="section-chevron" :class="row.collapsed && 'is-collapsed'" />
                  <Folder class="size-3.5 shrink-0 text-muted-foreground" />
                  <span class="truncate text-xs text-muted-foreground">{{ row.label }}</span>
                  <!-- 收起时才报数量：展开着就能看见里面有几个，再报一遍是噪音 -->
                  <span v-if="row.collapsed" class="shrink-0 text-2xs text-muted-foreground tabular-nums">{{ row.count }}</span>
                  <button
                    type="button"
                    class="changes-row-act group-hover/li:opacity-100 group-focus-within/li:opacity-100 focus-visible:opacity-100"
                    :title="t('changes.dir.unstageAll')"
                    :aria-label="t('changes.file.unstageAria', { path: row.path })"
                    @click.stop="unstageDir(row)"
                  >
                    <Minus class="size-3.5" />
                  </button>
                </li>
                <!-- 文件行：目录树里层级已由缩进表达；平铺视图补一段目录路径 -->
                <li
                  v-if="row.kind === 'file'"
                  class="changes-file changes-file--typed group/li"
                  :class="[selKey === row.key ? 'bg-row-selected' : 'hover:bg-hover', drag?.active && drag.row === row && 'opacity-60']"
                  :style="{ paddingLeft: `calc(12px - 0.3036rem + ${row.depth * 12}px)` }"
                  :title="`${t(statusMeta(row.item).descKey)} · ${row.item.path}`"
                  @mousedown="onRowMouseDown($event, row, 'staged')"
                  @click="onRowClick(row.key, () => emit('openDiff', { path: row.path, cached: !isUnmerged(row.item), untracked: false, conflict: isUnmerged(row.item) }))"
                  @contextmenu.prevent="fileCtx = { x: $event.clientX, y: $event.clientY, f: row.item, cached: true, repo: props.repo }"
                >
                  <component
                    :is="statusMeta(row.item).icon"
                    :class="statusMeta(row.item).cls"
                    class="size-3 shrink-0"
                    aria-hidden="true"
                  />
                  <span class="sr-only">{{ t(statusMeta(row.item).descKey) }}</span>
                  <span v-if="rowDir(row)" class="changes-dir">{{ rowDir(row) }}</span>
                  <span class="changes-name">
                    <template v-if="renameNames(row.item)">
                      <span class="line-through text-muted-foreground">{{ renameNames(row.item)![0] }}</span>
                      <span class="mx-0.5 text-muted-foreground">→</span>{{ renameNames(row.item)![1] }}
                    </template>
                    <template v-else>{{ rowName(row) }}</template>
                  </span>
                  <button
                    type="button"
                    class="changes-row-act group-hover/li:opacity-100 group-focus-within/li:opacity-100 focus-visible:opacity-100"
                    :title="t('changes.file.unstage')"
                    :aria-label="t('changes.file.unstageAria', { path: row.path })"
                    @click.stop="emit('action', () => api.unstage(repo, [row.path]))"
                  >
                    <Minus class="size-3.5" />
                  </button>
                </li>
              </template>
              <!-- TransitionGroup 要求子节点都有 key：空态行也用固定 key，进出场跟着淡入淡出 -->
              <li v-if="!staged.length" key="empty" class="changes-empty">
                <Inbox class="empty-icon" :stroke-width="1.4" aria-hidden="true" />
                <span>{{ t("changes.section.stagedEmpty") }}</span>
              </li>
              <li v-else-if="!stagedRows.length" key="nomatch" class="changes-empty">
                <Search class="empty-icon" :stroke-width="1.4" aria-hidden="true" />
                <span>{{ t("changes.empty.noMatch") }}</span>
              </li>
            </TransitionGroup>
          </div>
        </Transition>
        <div
          v-if="drag?.active && drag.target === 'staged'"
          class="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-sm bg-primary/[0.04] ring-2 ring-primary/60 ring-inset"
          aria-hidden="true"
        >
          <span class="rounded-xs bg-elevated px-2 py-0.5 text-xs font-medium text-primary shadow-elev-2">
            {{ t("changes.drag.releaseToStage") }}
          </span>
        </div>
      </section>

      <!-- 未暂存（整块是拖拽投放区：把已暂存文件拖回来即 unstage） -->
      <section ref="unstagedZone" class="changes-section relative">
        <div class="changes-sec-head" :class="stagedCollapsed ? '' : 'sec-head--top'">
          <button
            type="button"
            class="sec-toggle"
            :aria-expanded="!unstagedCollapsed"
            :aria-label="t('changes.section.toggleUnstaged')"
            @click="unstagedCollapsed = !unstagedCollapsed"
          >
            <ChevronDown class="section-chevron" :class="unstagedCollapsed && 'is-collapsed'" />
            <span class="min-w-0 truncate">{{ t("changes.section.unstaged") }}</span>
            <span class="changes-count" :class="{ 'count-flash': unstagedFlash }">{{ unstaged.length }}</span>
          </button>
          <!-- 全部暂存随计数/hover 出现；Stash 是常驻入口，不参与自动隐藏 -->
          <span
            class="sec-actions"
            :class="unstaged.length ? 'has-items' : ''"
          >
            <Tooltip :text="t('changes.action.stageAll')">
              <button
                type="button"
                class="mini-btn"
                :aria-label="t('changes.action.stageAll')"
                @click="stageAllUnstaged"
              >
                <Plus class="size-3.5" />
              </button>
            </Tooltip>
          </span>
          <Tooltip :text="t('changes.stash.menuTooltip')">
            <button
              type="button"
              class="mini-btn sec-stash"
              :aria-label="t('changes.stash.menuAria')"
              @click="toggleStashMenu"
            >
              <Archive class="size-3.5" />
            </button>
          </Tooltip>
        </div>
        <Transition name="collapse">
          <div v-if="!unstagedCollapsed" class="min-h-0">
            <TransitionGroup name="row" tag="ul" class="relative">
              <template v-for="row in unstagedRows" :key="row.key">
                <!-- 目录行：点整行展开/收起，右侧按钮对整棵子树生效；拖拽按整目录处理 -->
                <li
                  v-if="row.kind === 'dir'"
                  class="changes-file group/li cursor-pointer"
                  :class="drag?.active && drag.row === row && 'opacity-60'"
                  :style="{ paddingLeft: 8 + row.depth * 12 + 'px' }"
                  :title="t('changes.dir.pathCount', { path: row.path, count: row.count })"
                  tabindex="0"
                  role="button"
                  :aria-expanded="!row.collapsed"
                  @mousedown="onRowMouseDown($event, row, 'unstaged')"
                  @click="onDirClick(row.key)"
                  @keydown.enter.prevent="toggleDir(row.key)"
                  @keydown.space.prevent="toggleDir(row.key)"
                >
                  <ChevronDown class="section-chevron" :class="row.collapsed && 'is-collapsed'" />
                  <Folder class="size-3.5 shrink-0 text-muted-foreground" />
                  <span class="truncate text-xs text-muted-foreground">{{ row.label }}</span>
                  <!-- 收起时才报数量：展开着就能看见里面有几个，再报一遍是噪音 -->
                  <span v-if="row.collapsed" class="shrink-0 text-2xs text-muted-foreground tabular-nums">{{ row.count }}</span>
                  <button
                    type="button"
                    class="changes-row-act group-hover/li:opacity-100 group-focus-within/li:opacity-100 focus-visible:opacity-100"
                    :title="t('changes.dir.stageAll')"
                    :aria-label="t('changes.file.stageAria', { path: row.path })"
                    @click.stop="stageDir(row)"
                  >
                    <Plus class="size-3.5" />
                  </button>
                </li>
                <!-- 文件行：目录树里层级已由缩进表达；平铺视图补一段目录路径 -->
                <li
                  v-if="row.kind === 'file'"
                  class="changes-file changes-file--typed group/li"
                  :class="[selKey === row.key ? 'bg-row-selected' : 'hover:bg-hover', drag?.active && drag.row === row && 'opacity-60']"
                  :style="{ paddingLeft: `calc(12px - 0.3036rem + ${row.depth * 12}px)` }"
                  :title="`${t(statusMeta(row.item).descKey)} · ${row.item.path}`"
                  @mousedown="onRowMouseDown($event, row, 'unstaged')"
                  @click="onRowClick(row.key, () => emit('openDiff', { path: row.path, cached: false, untracked: row.item.x === '?', conflict: isUnmerged(row.item) }))"
                  @contextmenu.prevent="fileCtx = { x: $event.clientX, y: $event.clientY, f: row.item, cached: false, repo: props.repo }"
                >
                  <component
                    :is="statusMeta(row.item).icon"
                    :class="statusMeta(row.item).cls"
                    class="size-3 shrink-0"
                    aria-hidden="true"
                  />
                  <span class="sr-only">{{ t(statusMeta(row.item).descKey) }}</span>
                  <span v-if="rowDir(row)" class="changes-dir">{{ rowDir(row) }}</span>
                  <span class="changes-name">
                    <template v-if="renameNames(row.item)">
                      <span class="line-through text-muted-foreground">{{ renameNames(row.item)![0] }}</span>
                      <span class="mx-0.5 text-muted-foreground">→</span>{{ renameNames(row.item)![1] }}
                    </template>
                    <template v-else>{{ rowName(row) }}</template>
                  </span>
                  <button
                    type="button"
                    class="changes-row-act group-hover/li:opacity-100 group-focus-within/li:opacity-100 focus-visible:opacity-100"
                    :title="t('changes.file.stage')"
                    :aria-label="t('changes.file.stageAria', { path: row.path })"
                    @click.stop="emit('action', () => api.stage(repo, [row.path]))"
                  >
                    <Plus class="size-3.5" />
                  </button>
                </li>
              </template>
              <li v-if="!unstaged.length" key="empty" class="changes-empty">
                <List class="empty-icon" :stroke-width="1.4" aria-hidden="true" />
                <span>{{ t("changes.section.unstagedEmpty") }}</span>
              </li>
              <li v-else-if="!unstagedRows.length" key="nomatch" class="changes-empty">
                <Search class="empty-icon" :stroke-width="1.4" aria-hidden="true" />
                <span>{{ t("changes.empty.noMatch") }}</span>
              </li>
            </TransitionGroup>
          </div>
        </Transition>
        <div
          v-if="drag?.active && drag.target === 'unstaged'"
          class="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-sm bg-primary/[0.04] ring-2 ring-primary/60 ring-inset"
          aria-hidden="true"
        >
          <span class="rounded-xs bg-elevated px-2 py-0.5 text-xs font-medium text-primary shadow-elev-2">
            {{ t("changes.drag.releaseToUnstage") }}
          </span>
        </div>
      </section>
    </div>

    <!-- 文件右键菜单（ui/ContextMenu 统一渲染） -->
    <Transition name="dlg">
    <ContextMenu
      v-if="fileCtx"
      :x="fileCtx.x"
      :y="fileCtx.y"
      :items="[
        { label: t('changes.ctx.history'), fn: () => emit('fileHistory', filePath(fileCtx!.f)) },
        // 新增文件在 HEAD 里不存在，blame 没有归属可查；未跟踪同理
        ...(fileCtx!.f.x === '?' || fileCtx!.f.x === 'A'
          ? []
          : [{ label: t('changes.ctx.blame'), fn: () => emit('fileBlame', filePath(fileCtx!.f)) } as MenuItem]),
        { label: t('changes.ctx.filterHistory'), fn: () => emit('filterHistory', filePath(fileCtx!.f)) },
        { label: t('changes.ctx.copyPath'), fn: () => copyPath(fileCtx!.f.path) },
        ...(isUnmerged(fileCtx!.f)
          ? [{
              label: t('changes.ctx.openExternal'),
              fn: () => emit('openExternal', fileCtx!.repo, filePath(fileCtx!.f)),
            } as MenuItem]
          : []),
        ...(fileCtx!.f.x === '?'
          ? [{
              label: t('changes.ctx.gitignore'),
              fn: () => emit('action', () => api.ignoreAdd(repo, filePath(fileCtx!.f))),
            } as MenuItem]
          : []),
        ...(fileCtx!.cached
          ? []
          : [
              {
                label: fileCtx!.f.x === '?' ? t('changes.ctx.deleteFile') : t('changes.ctx.discard'),
                danger: true,
                fn: () =>
                  emit('discard', {
                    path: filePath(fileCtx!.f),
                    cached: false,
                    untracked: fileCtx!.f.x === '?',
                  }),
              } as MenuItem,
            ]),
      ]"
      @close="fileCtx = null"
    />
    </Transition>

    <!-- 提交区：钉在底部，不随列表滚动。
         第一行是身份胶囊 + AI；其余按 输入框 / 推送开关 + 更多 / 主按钮 四行排列。 -->
    <div
      class="changes-commit shrink-0 border-t bg-card"
      :class="{ 'commit-line-flash': commitLineFlash }"
    >
      <div class="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          class="identity-pill"
          :title="identityTitle"
          :aria-label="t('changes.commit.openIdentity', { name: identityDisplay.name })"
          @click="emit('openIdentity')"
        >
          <span class="identity-name">{{ identityDisplay.name }}</span>
          <span v-if="identityDisplay.email" class="identity-email">{{ identityDisplay.email }}</span>
          <ChevronDown class="identity-chev" />
        </button>
        <Tooltip :text="t('changes.commit.aiTooltip')">
          <button
            type="button"
            class="ai-chip"
            :disabled="aiBusy || !staged.length || busy"
            :aria-label="t('changes.commit.aiTooltip')"
            @click="genCommitMsg"
          >
            <Spinner v-if="aiBusy" :size="11" />
            <Sparkles v-else class="size-3 text-primary" />
            {{ t("changes.commit.aiButton") }}
          </button>
        </Tooltip>
      </div>
      <!-- 身份警告：缺失 / 读取失败 / 与预设不一致时始终可见，完整原因进 title -->
      <Transition name="notice">
        <p v-if="identityNotice" class="identity-notice" :title="identityTitle" aria-live="polite">
          {{ identityNotice }}
        </p>
      </Transition>
      <!-- 字号钉在 text-fixed（固定 px，不跟随「设置 → 字号」）：这里是右栏最大的文字，
           跟着字号放大到 16-17px 会挤掉可见行数 -->
      <Textarea
        v-model="message"
        rows="3"
        class="commit-textarea text-fixed"
        :placeholder="t('changes.commit.placeholder')"
        @keydown.ctrl.enter="onCommitKeydown"
      />
      <Transition name="notice">
        <div v-if="aiErr" class="flex items-start gap-1.5 text-xs leading-relaxed text-destructive">
          <span class="flex-1 break-words">{{ aiErr }}</span>
          <!-- 前置条件提示不给关闭按钮：它随条件达成自己消失，关掉反而把「没做的事」说成做了 -->
          <button
            v-if="!aiHint"
            class="shrink-0 rounded-xs p-1 text-destructive transition-opacity duration-fast hover:opacity-60"
            :aria-label="t('changes.commit.dismiss')"
            @click="aiErr = ''"
          >
            <X class="size-3.5" />
          </button>
        </div>
      </Transition>
      <!-- 已有草稿时不静默覆盖：覆盖 / 保留，二选一 -->
      <Transition name="notice">
        <div
          v-if="pendingMsg"
          class="flex items-center gap-2 rounded-md border border-[var(--c-conf)]/40 bg-[var(--c-conf)]/[0.12] px-2 py-1 text-xs"
        >
          <span class="flex-1">{{ t("changes.commit.overwritePrompt") }}</span>
          <Button variant="secondary" size="sm" class="h-[1.5714rem] px-1.5 text-xs" @click="applyPending">{{ t("changes.commit.overwrite") }}</Button>
          <Button variant="ghost" size="sm" class="h-[1.5714rem] px-1.5 text-xs" @click="pendingMsg = ''">{{ t("changes.commit.keep") }}</Button>
        </div>
      </Transition>
      <!-- 推送开关与「⋯」菜单：amend / 撤销上次提交收在菜单里，确认框仍在 App 侧 -->
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          role="switch"
          :aria-checked="pushAfterCommit"
          class="push-switch"
          @click="pushAfterCommit = !pushAfterCommit"
        >
          <span class="push-track" :class="pushAfterCommit && 'is-on'">
            <span class="push-thumb" />
          </span>
          <span>{{ t("changes.commit.pushAfter") }}</span>
        </button>
        <Tooltip :text="t('changes.commit.more')">
          <button
            type="button"
            class="mini-btn ml-auto shrink-0"
            :aria-label="t('changes.commit.more')"
            @click="openCommitMenu"
          >
            <MoreHorizontal class="size-4" />
          </button>
        </Tooltip>
      </div>
      <!-- 主按钮铺满整行：有暂存时实心主色；没有暂存时退成描边空态，但仍可点击并给出提示 -->
      <button
        type="button"
        class="submit-btn"
        :class="staged.length || committedCount ? 'submit-on' : 'submit-off'"
        :aria-busy="busy"
        @click="onSubmitClick"
      >
        <span v-if="busy" class="inline-flex items-center gap-1.5">
          <Spinner :size="14" />
          {{ t("changes.commit.busy") }}
        </span>
        <span v-else class="submit-label">
          <Transition name="commit-fade">
            <span :key="submitKey">{{ submitText }}</span>
          </Transition>
        </span>
      </button>
      <Transition name="dlg">
      <ContextMenu
        v-if="commitMenuPos"
        :x="commitMenuPos.x"
        :y="commitMenuPos.y"
        :items="commitMenuItems"
        @close="commitMenuPos = null"
      />
      </Transition>
    </div>

    <!-- stash 下拉菜单：收纳入口 + 记录列表（恢复/恢复并删除/删除） -->
    <Transition name="dlg">
    <div
      v-if="stashMenuOpen"
      class="fixed inset-0 z-30"
      @click="stashMenuOpen = false"
      @contextmenu.prevent="stashMenuOpen = false"
    >
      <div
        ref="stashMenuEl"
        class="bounded-menu pop-in surface-menu fixed w-[320px] rounded-sm py-1"
        :style="{ left: stashAnchor.x + 'px', top: stashAnchor.y + 'px', maxHeight: 'min(60vh, calc(100vh - 16px))' }"
      >
        <div class="px-3 py-1 text-2xs font-semibold tracking-wide text-muted-foreground">
          {{ t("changes.stash.menuTitle") }}
        </div>
        <button
          v-if="unstaged.length || staged.length"
          class="block w-full cursor-pointer px-3 py-1.5 text-left text-xs transition-colors duration-fast hover:bg-hover"
          @click.stop="openStashPush"
        >
          <Archive class="mr-1.5 inline size-3" />
          {{ t("changes.stash.pushEntry") }}
        </button>
        <div v-if="stashErr" class="px-3 py-2 text-xs text-destructive">{{ stashErr }}</div>
        <div v-else-if="stashEntries === null" class="px-3 py-2">
          <Spinner :label="t('common.loading')" />
        </div>
        <template v-else>
          <div
            v-for="e in stashEntries"
            :key="e.index"
            class="group/st flex items-center gap-2 px-3 py-1.5 text-xs transition-colors duration-fast hover:bg-hover"
            :title="t('changes.stash.entryTitle', { subject: e.subject, date: relDateText(e.date) })"
          >
            <Archive class="size-3 shrink-0 text-muted-foreground" />
            <div class="min-w-0 flex-1">
              <div class="truncate font-medium">{{ e.subject }}</div>
              <div class="mt-0.5 truncate text-2xs text-muted-foreground">stash@{ {{ e.index }} } · {{ relDateText(e.date) }}</div>
            </div>
            <span
              class="flex shrink-0 items-center gap-1 opacity-60 transition-opacity duration-fast group-hover/st:opacity-100 group-focus-within/st:opacity-100"
            >
              <Tooltip :text="t('changes.stash.restore')">
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-6 shrink-0 hover:text-primary"
                  :aria-label="t('changes.stash.restoreAria', { subject: e.subject })"
                  @click.stop="stashRestore(e.index, false)"
                >
                  <RotateCcw class="size-3.5" />
                </Button>
              </Tooltip>
              <Tooltip :text="t('changes.stash.restoreRemove')">
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-6 shrink-0 hover:text-primary"
                  :aria-label="t('changes.stash.restoreRemoveAria', { subject: e.subject })"
                  @click.stop="askStashPop(e)"
                >
                  <ArchiveRestore class="size-3.5" />
                </Button>
              </Tooltip>
              <Tooltip :text="t('changes.stash.drop')">
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-6 shrink-0 hover:text-destructive"
                  :aria-label="t('changes.stash.dropAria', { subject: e.subject })"
                  @click.stop="emit('stashDrop', e.index, e.subject)"
                >
                  <Trash2 class="size-3.5" />
                </Button>
              </Tooltip>
            </span>
          </div>
          <div v-if="!stashEntries.length" class="px-3 py-2 text-xs text-muted-foreground">
            {{ t("changes.stash.empty") }}
          </div>
        </template>
      </div>
    </div>
    </Transition>

    <!-- stash 收纳弹窗 -->
    <Transition name="dlg">
    <div
      v-if="stashPushOpen"
      v-trap
      class="fixed inset-0 z-40 grid place-items-center bg-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-stash-push-title"
      @click.self="stashPushOpen = false"
    >
      <div class="dialog-shell w-dlg-sm surface rounded-lg pop-in">
        <header class="dialog-header">
          <div id="dlg-stash-push-title" class="dialog-title">{{ t("changes.stashPush.title") }}</div>
        </header>
        <div class="dialog-body space-y-4">
          <label class="dialog-field text-xs">
            <span class="font-medium">{{ t("changes.stashPush.note") }} <span class="font-normal text-muted-foreground">{{ t("changes.stashPush.noteOptional") }}</span></span>
            <Input v-model="stashMsg" :placeholder="t('changes.stashPush.placeholder')" />
          </label>
          <label class="flex cursor-pointer items-start gap-2 text-sm">
            <input v-model="stashUntracked" type="checkbox" class="mt-1 shrink-0 accent-[var(--primary)]" />
            <span>{{ t("changes.stashPush.includeUntracked") }}</span>
          </label>
          <p class="text-xs leading-relaxed text-muted-foreground">
            {{ t("changes.stashPush.desc") }}
          </p>
        </div>
        <footer class="dialog-footer">
          <Button variant="ghost" size="sm" @click="stashPushOpen = false">{{ t("common.cancel") }}</Button>
          <Button variant="default" size="sm" :disabled="busy" @click="doStashPush">{{ t("changes.stashPush.submit") }}</Button>
        </footer>
      </div>
    </div>
    </Transition>

    <!-- 「恢复并删除」确认：pop 会丢掉这条 stash 记录，属破坏性操作 -->
    <Transition name="dlg">
    <div
      v-if="stashPopConfirm"
      v-trap
      class="fixed inset-0 z-40 grid place-items-center bg-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-stash-pop-title"
      @click.self="closeStashPop"
    >
      <div class="dialog-shell w-dlg-md surface rounded-lg pop-in">
        <header class="dialog-header">
          <div id="dlg-stash-pop-title" class="dialog-title">{{ t("changes.stashPop.title") }}</div>
        </header>
        <div class="dialog-body space-y-3 text-sm leading-relaxed">
          <div class="rounded-sm border border-border bg-muted p-3 break-words">{{ stashPopConfirm.subject }}</div>
          <p>{{ t("changes.stashPop.desc") }}</p>
          <p class="text-xs text-muted-foreground">{{ t("changes.stashPop.hint") }}</p>
        </div>
        <footer class="dialog-footer">
          <Button ref="stashPopCancelBtn" variant="ghost" size="sm" @click="closeStashPop">{{ t("common.cancel") }}</Button>
          <Button variant="destructive" size="sm" :disabled="busy" @click="confirmStashPop">{{ t("changes.stashPop.confirm") }}</Button>
        </footer>
      </div>
    </div>
    </Transition>
  </div>
</template>

<style scoped>
/* ── 区块头 ───────────────────────────────────────────────────────
   32px 编辑式一行：chevron + 11px 小标题 + 10px 裸计数；不铺色块，
   只用 0.5px hairline 分区。操作键默认 40% 透明，hover / 键盘聚焦提到 1，
   隐藏时只降透明度，按钮仍在 Tab 序列里。
   已暂存画底部分隔线、未暂存画顶部分隔线；staged 收起时两条 header 相邻，
   模板会去掉未暂存的顶线，避免叠成 1px。 */
.changes-sec-head {
  display: flex;
  height: 2.2857rem; /* 32px @14 */
  align-items: center;
  gap: 0.375rem; /* 6px */
  padding: 0 0.5714rem; /* 8px */
}
.sec-head--bottom {
  border-bottom: 0.5px solid var(--border);
}
.sec-head--top {
  border-top: 0.5px solid var(--border);
}
.sec-toggle {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  align-items: center;
  gap: 0.375rem; /* 6px */
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 0.8571rem; /* 12px */
  font-weight: 500;
  letter-spacing: 0.04em;
  text-align: left;
  cursor: pointer;
}
.sec-toggle:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--primary) 60%, transparent);
  outline-offset: 1px;
}
.section-chevron {
  width: 0.8571rem; /* 12px */
  height: 0.8571rem;
  flex: none;
  transition: transform var(--dur-base) var(--ease-out);
}
/* 区块头的 chevron 与 12px 图标同一档；它是折叠状态指示，不压透明度 */
.changes-sec-head .section-chevron {
  width: 0.8571rem; /* 12px */
  height: 0.8571rem;
  color: var(--muted-foreground);
}
.section-chevron.is-collapsed {
  transform: rotate(-90deg);
}
.changes-count {
  flex: none;
  color: var(--muted-foreground);
  font-size: 0.75rem; /* 10.5px */
  font-weight: 500;
  letter-spacing: 0;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.count-flash {
  animation: changes-count-flash var(--dur-fast) var(--ease-out);
}
@keyframes changes-count-flash {
  from {
    color: var(--primary);
  }
  to {
    color: var(--muted-foreground);
  }
}
/* 计数 > 0 时操作键常驻但压低到 40%，hover / focus-within 提到 1；
   计数为 0 时完全隐藏，仍在 Tab 序列里。 */
.sec-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 0.2857rem; /* 4px */
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-out);
}
.sec-actions.has-items {
  opacity: 0.4;
}
.changes-sec-head:focus-within .sec-actions {
  opacity: 1;
}
@media (hover: hover) and (pointer: fine) {
  .changes-sec-head:hover .sec-actions {
    opacity: 1;
  }
}

/* 24px 小图标按钮：区块头、文件行、目录行共用 */
.mini-btn,
.changes-row-act {
  display: grid;
  width: 1.7143rem; /* 24px */
  height: 1.7143rem;
  flex: none;
  place-items: center;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  transition:
    opacity var(--dur-fast) var(--ease-out),
    background-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
/* 区块头的操作键 24×24、图标 12px，32px 头里留出上下 4px */
.changes-sec-head .mini-btn {
  width: 1.7143rem; /* 24px */
  height: 1.7143rem;
}
.changes-sec-head .mini-btn :deep(svg) {
  width: 0.8571rem; /* 12px */
  height: 0.8571rem;
}
/* Stash 常驻，但和另外三颗键同一档视觉重量 */
.changes-sec-head .sec-stash {
  opacity: 0.4;
}
.changes-sec-head:focus-within .sec-stash {
  opacity: 1;
}
@media (hover: hover) and (pointer: fine) {
  .changes-sec-head:hover .sec-stash {
    opacity: 1;
  }
}
.mini-btn:focus-visible,
.changes-row-act:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--primary) 60%, transparent);
  outline-offset: 1px;
}
/* 行尾操作：默认透明，hover / 聚焦时才出现，但始终占位、始终可聚焦 */
.changes-row-act {
  margin-left: auto;
  opacity: 0;
}

/* ── 空态 ─────────────────────────────────────────────────────────
   48px 居中「图标 + 文案」：空区块也要像一句话，而不是一块待填的空白。
   离场/进场只留透明度，不跟着文件行动画上下滑。 */
.changes-empty {
  display: flex;
  height: 3.4286rem; /* 48px */
  align-items: center;
  justify-content: center;
  gap: 0.375rem; /* 6px */
  padding: 0;
  color: var(--muted-foreground);
  font-size: 0.8571rem; /* 12px */
  letter-spacing: 0.04em;
}
.changes-empty > span {
  opacity: 0.6;
}
.empty-icon {
  width: 1.4286rem; /* 20px */
  height: 1.4286rem;
  flex: none;
  color: var(--muted-foreground);
}
.changes-empty.row-enter-active,
.changes-empty.row-leave-active {
  transition: opacity var(--dur-fast) var(--ease-out);
}
.changes-empty.row-enter-from,
.changes-empty.row-leave-to {
  transform: none;
}

/* ── 文件 / 目录行 ───────────────────────────────────────────────── */
.changes-file {
  display: flex;
  height: 2.1429rem; /* 30px */
  align-items: center;
  gap: 0.375rem; /* 6px */
  margin: 0 0.2857rem; /* 4px */
  padding: 0 0.4286rem 0 0.5714rem; /* 6px / 8px，行首另有 depth 缩进 */
  border-radius: var(--radius-sm);
  overflow: hidden;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-out);
}
.changes-file--typed {
  /* 按状态的文件图标 12px，比原 6px 色点宽；行首缩进在模板里用 calc 补偿，
     文件名 / 目录段的起始 x 与改版前一致。目录行不带这个类，间距不变。 */
  gap: 0.4286rem; /* 6px */
}
.changes-dir {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 6.8571rem; /* 96px */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  /* 从右向左截断：保住离文件名最近的一段（…/modules/web） */
  direction: rtl;
  text-align: left;
  color: var(--muted-foreground);
  font-size: 0.8571rem; /* 12px */
}
.changes-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--foreground);
  font-size: 0.9286rem; /* 13px */
}

/* ── 提交区 ──────────────────────────────────────────────────────── */
.changes-commit {
  display: flex;
  flex-direction: column;
  gap: 0.4286rem; /* 6px */
  padding: 0.5714rem 0.7143rem 0.7143rem; /* 8px 10px 10px */
  border-top: 1px solid var(--border-soft);
}
.commit-line-flash {
  animation: changes-commit-line 300ms var(--ease-out);
}
@keyframes changes-commit-line {
  from {
    border-top-color: color-mix(in srgb, var(--primary) 25%, transparent);
  }
}

/* 身份胶囊：名字 → 邮箱（等宽、可省略）→ chevron */
.identity-pill {
  display: inline-flex;
  flex: 1 1 auto;
  min-width: 0;
  height: 1.5714rem; /* 22px */
  align-items: center;
  padding: 0 0.4286rem 0 0.5714rem; /* 6px / 8px */
  border: 0;
  border-radius: 999px;
  background: var(--muted);
  color: var(--foreground);
  text-align: left;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-out);
}
.identity-pill:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--primary) 60%, transparent);
  outline-offset: 1px;
}
.identity-name {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.8571rem; /* 12px */
}
.identity-email {
  flex: 1 1 auto;
  min-width: 0;
  margin-left: 0.4286rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted-foreground);
  font-family: var(--font-mono);
  font-size: 0.75rem; /* 10.5px */
}
.identity-chev {
  width: 0.8571rem; /* 12px */
  height: 0.8571rem;
  flex: none;
  margin-left: 0.4286rem;
  opacity: 0.6;
}
.ai-chip {
  display: inline-flex;
  height: 1.5714rem; /* 22px */
  flex: none;
  align-items: center;
  gap: 0.2857rem; /* 4px */
  padding: 0 0.5rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 0.8571rem; /* 12px */
  cursor: pointer;
  transition:
    background-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out);
}
.ai-chip:disabled {
  opacity: 0.6;
  cursor: default;
}
.ai-chip:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--primary) 60%, transparent);
  outline-offset: 1px;
}
.identity-notice {
  margin: 0;
  overflow: hidden;
  color: var(--c-conf);
  font-size: 0.75rem; /* 10.5px */
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 提交信息框：安静的内嵌底色，聚焦才抬起成卡片 */
.commit-textarea {
  min-height: 4.4286rem; /* 62px */
  max-height: 10.7143rem; /* 150px */
  padding: 0.5714rem; /* 8px */
  resize: none;
  border-color: transparent;
  background: var(--muted);
}
.commit-textarea:focus-visible {
  border-color: var(--primary);
  background: var(--card);
}

/* 自绘开关：原生 button + role="switch"，Space / Enter 都能切 */
.push-switch {
  display: inline-flex;
  align-items: center;
  gap: 0.4286rem;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 0.8571rem; /* 12px */
  cursor: pointer;
}
.push-switch:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--primary) 60%, transparent);
  outline-offset: 1px;
  border-radius: var(--radius-xs);
}
.push-track {
  position: relative;
  width: 1.8571rem; /* 26px */
  height: 1.0714rem; /* 15px */
  flex: none;
  border-radius: 999px;
  background: var(--switch-off-bg);
  transition: background-color var(--dur-fast) var(--ease-out);
}
.push-track.is-on {
  background: var(--primary);
}
.push-thumb {
  position: absolute;
  top: 0.1429rem; /* 2px */
  left: 0.1429rem;
  width: 0.7857rem; /* 11px */
  height: 0.7857rem;
  border-radius: 999px;
  background: var(--card);
  transition: transform var(--dur-base) var(--ease-out);
}
.push-track.is-on .push-thumb {
  transform: translateX(0.7857rem); /* 11px */
}

/* 提交按钮：有暂存实心主色；无暂存描边空态但仍可点击 */
.submit-btn {
  display: flex;
  width: 100%;
  height: 2.2857rem; /* 32px */
  align-items: center;
  justify-content: center;
  gap: 0.4286rem;
  border: 0;
  border-radius: var(--radius-sm);
  font-size: 0.9286rem; /* 13px */
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition:
    background-color var(--dur-fast) var(--ease-out),
    color var(--dur-fast) var(--ease-out),
    box-shadow var(--dur-fast) var(--ease-out),
    filter var(--dur-fast) var(--ease-out);
}
.submit-btn:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--primary) 60%, transparent);
  outline-offset: 1px;
}
.submit-on {
  background: var(--primary);
  color: var(--primary-foreground);
}
.submit-off {
  background: transparent;
  color: var(--muted-foreground);
  box-shadow: inset 0 0 0 1px var(--border);
  font-weight: 500;
}
.submit-label {
  display: grid;
  place-items: center;
}
.submit-label > * {
  grid-area: 1 / 1;
}
.commit-fade-enter-active,
.commit-fade-leave-active {
  transition: opacity var(--dur-fast) var(--ease-out);
}
.commit-fade-enter-from,
.commit-fade-leave-to {
  opacity: 0;
}

/* 错误 / 警告行：淡入 + 轻微下移，退出反向 */
.notice-enter-active,
.notice-leave-active {
  transition:
    opacity var(--dur-base) var(--ease-out),
    transform var(--dur-base) var(--ease-out);
}
.notice-enter-from,
.notice-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

/* hover 只在真有指针的设备上生效 */
@media (hover: hover) and (pointer: fine) {
  .mini-btn:hover,
  .changes-row-act:hover {
    background: var(--hover);
    color: var(--foreground);
  }
  .identity-pill:hover {
    background: var(--hover);
  }
  .ai-chip:not(:disabled):hover {
    background: var(--primary-soft);
    color: var(--primary);
  }
  .submit-on:hover {
    filter: brightness(1.06);
  }
  .submit-off:hover {
    background: var(--hover);
  }
}

/* 减少动效：只保留颜色与透明度，不保留位移 */
@media (prefers-reduced-motion: reduce) {
  .notice-enter-from,
  .notice-leave-to {
    transform: none;
  }
}
</style>
