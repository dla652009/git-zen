<script setup lang="ts">
import { ref, computed, reactive, watch, nextTick, onMounted, onBeforeUnmount, type Component } from "vue";
import {
  Plus,
  Undo2,
  FilePlus,
  FilePen,
  FileMinus,
  FileQuestion,
  FileSymlink,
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
  ListTree,
  List,
  Search,
  X,
  User,
} from "@lucide/vue";
import * as api from "../gitApi";
import { pushWithDefaultRemote } from "../remoteOps";
import type { Status, StatusFile, StashEntry } from "../gitApi";
import type { DiffTarget } from "./DiffViewer.vue";
import { AI_PROMPTS, aiComplete, clipForAI } from "../ai";
import { settings } from "../settings";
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
  Badge,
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
  if (!props.repo) return "未选择仓库";
  if (identityErr.value) return "读取提交身份失败";
  if (identity.value === null) return "读取中…";
  const c = identityCmp.value;
  if (c.source === "none") return "未配置提交身份，提交可能失败";
  const pair = `${c.name || "（未配置姓名）"} <${c.email || "（未配置邮箱）"}>`;
  if (c.source === "preset") return pair;
  return c.presetLabel ? `${pair}（不来自预设「${c.presetLabel}」）` : pair;
});
const identityTitle = computed(() => {
  if (identityErr.value) return identityErr.value;
  if (identity.value === null) return "正在读取当前仓库的 user.name / user.email";
  const c = identityCmp.value;
  const lines = [`实际生效：${c.name || "（未配置姓名）"} <${c.email || "（未配置邮箱）"}>`];
  if (c.source === "none") {
    lines.push("仓库与全局都没有配置 user.name / user.email，提交会失败。请到设置 › 用户信息填写。");
  } else if (!c.name || !c.email) {
    lines.push("姓名或邮箱不完整，提交可能失败。");
  }
  if (c.source === "preset") lines.push(`来自预设「${c.presetLabel}」。`);
  else if (c.presetLabel) lines.push(`与预设「${c.presetLabel}」不一致，当前值来自其他配置。`);
  return lines.join("\n");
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
  { label: "追加到上次提交（amend）", disabled: !canAmend.value, fn: askAmend },
  { label: "撤销上次提交（改动回暂存区）", disabled: !canUndoCommit.value, fn: () => emit("undo") },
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
    toast(pop ? "已恢复并移除记录" : "已恢复，记录保留");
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
    toast("已收纳到 Stash");
  });
}
// 文件右键复制路径（rename 行取新路径）
function copyPath(p: string) {
  navigator.clipboard.writeText(p.split(" -> ").pop() ?? p).catch(() => {});
  toast("已复制路径");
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
      toast(row.kind === "dir" ? `已暂存目录 ${row.label}` : `已暂存 ${row.label}`);
    });
  } else if (source === "staged" && target === "unstaged") {
    emit("action", async () => {
      await api.unstage(repo, [row.path]);
      toast(row.kind === "dir" ? `已取消暂存目录 ${row.label}` : `已取消暂存 ${row.label}`);
    });
  }
}

onBeforeUnmount(stopDragListeners);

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

// 过滤框：树解决了「文件去哪了」，剩下的问题是「文件在哪」。
// 过滤在建树之前做，所以不会留下空目录；命中时目录一律展开，否则命中的文件会被藏起来。
const fileFilter = ref("");

// 视图切换：目录树 ↔ 平铺。偏好写在 settings 里而不是组件内 —— 能跨重启保留，
// 也和主题、字号这些界面偏好待在同一处。
const flatView = computed(() => settings.changeView === "flat");
function toggleChangeView() {
  settings.changeView = flatView.value ? "tree" : "flat";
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
async function stageAll(files: string[]) {
  const failed: { path: string; msg: string }[] = [];
  let ok = 0;
  for (const path of files) {
    try {
      await api.stage(props.repo, [path]);
      ok += 1;
    } catch (e) {
      failed.push({ path, msg: humanizeMsg(e) });
    }
  }
  if (!failed.length) {
    toast(`已暂存 ${ok} 个文件`);
    return;
  }
  // 失败提示带上具体文件名：只说「3 个文件失败」用户还是不知道去改哪个
  const worst = failed[0];
  toast(
    ok
      ? `已暂存 ${ok} 个，${failed.length} 个失败：${tailName(worst.path)} — ${worst.msg}`
      : `${tailName(worst.path)} — ${worst.msg}`,
    "warn",
  );
}

// 目录行的暂存/取消暂存：git 的 pathspec 本来就认目录，把目录当路径传进去就会展开整棵子树
function stageDir(row: FileRow) {
  emit("action", async () => {
    await api.stage(props.repo, [row.path]);
    toast(`已暂存 ${row.label}`);
  });
}
function unstageDir(row: FileRow) {
  emit("action", async () => {
    await api.unstage(props.repo, [row.path]);
    toast(`已取消暂存 ${row.label}`);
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
    merge: { title: "正在合并", noun: "合并", finishable: true },
    "cherry-pick": { title: "正在拣选提交", noun: "拣选", finishable: true },
    revert: { title: "正在撤销提交", noun: "撤销", finishable: true },
    rebase: {
      title: "正在变基",
      noun: "变基",
      finishable: false,
      guide: "收尾运行 git rebase --continue；放弃本次变基运行 git rebase --abort",
    },
    am: {
      title: "正在应用补丁",
      noun: "补丁应用",
      finishable: false,
      guide: "收尾运行 git am --continue；放弃本次补丁应用运行 git am --abort",
    },
  };
  const m = meta[op];
  return m ? { ...m, left: props.op?.conflicts.length ?? 0 } : null;
});

// 状态 → 图标 + 颜色 + 中文说明（替代字母徽标）
const STATUS_META: Record<string, { icon: Component; cls: string; desc: string }> = {
  A: { icon: FilePlus, cls: "text-[var(--c-add)]", desc: "新增" },
  M: { icon: FilePen, cls: "text-[var(--c-mod)]", desc: "修改" },
  D: { icon: FileMinus, cls: "text-[var(--c-del)]", desc: "删除" },
  R: { icon: FileSymlink, cls: "text-[var(--c-ren)]", desc: "重命名" },
  "?": { icon: FileQuestion, cls: "text-[var(--c-conf)]", desc: "未跟踪" },
  U: { icon: GitMerge, cls: "text-[var(--c-conf)]", desc: "合并冲突" },
};
function statusMeta(f: StatusFile) {
  return (
    STATUS_META[label(f)] ?? { icon: FilePen, cls: "text-muted-foreground", desc: "变更" }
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

// 勾选「提交后推送到远程」时，提交完自动 push（无上游自动 -u）
const pushAfterCommit = ref(false);

// 输入法组词中的 Ctrl+Enter 不该提交——此时 message 里还没有候选词
function onCommitKeydown(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (canCommit.value) doCommit();
}
function doCommit() {
  // 绑定仓库与分支：提交与推送之间用户可能切走选项卡（切仓库不拦 busy），
  // 而 props.repo 是响应式的 —— 第二次读取会拿到新仓库，改动就被推到别的仓库去了
  const repo = props.repo;
  const branch = props.status?.branch ?? "";
  emit("action", async () => {
    await api.commit(repo, message.value);
    drafts.set(repo, ""); // 清的是这个仓库的草稿，不是「当前」仓库的
    if (pushAfterCommit.value) await pushWithDefaultRemote(repo, branch);
    toast(pushAfterCommit.value ? "已提交并推送" : "已提交");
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
    aiErr.value = "AI 功能已关闭：设置 → AI 页可开启";
    return;
  }
  if (!staged.value.length) {
    aiHint.value = true;
    aiErr.value = "先暂存文件，AI 才有 diff 可读";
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
    const user = `${
      convention ? `【仓库贡献规范】\n${convention}\n\n` : ""
    }【暂存区 diff】\n${clipForAI(d)}`;
    const text = await aiComplete(
      AI_PROMPTS.commitMessage.system(settings.aiCommitLang, convention),
      user,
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
      <div class="flex items-center gap-1.5 px-2.5 pt-2">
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
          还剩 {{ opInfo.left }}
        </span>
      </div>
      <p class="mt-1 px-2.5 text-2xs leading-snug text-muted-foreground">
        <template v-if="opInfo.left">
          {{ opInfo.finishable ? "解决冲突后暂存，全部暂存完即可收尾" : "解决冲突后暂存，再按下面命令收尾" }}
        </template>
        <template v-else>冲突已全部解决</template>
      </p>
      <p v-if="opInfo.guide" class="mt-0.5 px-2.5 text-2xs leading-snug text-muted-foreground">
        {{ opInfo.guide }}
      </p>
      <div v-if="opInfo.finishable" class="mt-1.5 flex justify-end px-2.5 pb-2">
        <Button
          v-if="opInfo.left"
          variant="ghost"
          size="sm"
          class="h-6 px-2 text-xs"
          @click="emit('abortMerge')"
        >
          放弃{{ opInfo.noun }}
        </Button>
        <Button v-else size="sm" class="h-6 px-2 text-xs" @click="emit('opContinue')">
          完成{{ opInfo.noun }}
        </Button>
      </div>
    </div>

    <!-- 冲突态横幅：没有 op 状态时（例如外部操作留下的冲突）兜底给「放弃合并」出口 -->
    <div
      v-if="!opInfo && conflictFiles.length"
      class="mx-3 mt-3 shrink-0 overflow-hidden rounded-md border"
      :style="bannerStyle('var(--c-mod)')"
    >
      <div class="flex items-center gap-1.5 px-2.5 pt-2">
        <GitMerge class="size-3.5 shrink-0 text-[var(--c-mod)]" />
        <span class="min-w-0 flex-1 truncate text-xs font-semibold">存在未解决的冲突</span>
        <span class="shrink-0 rounded-xs px-1 text-2xs font-semibold tabular-nums text-[var(--c-mod)]">
          {{ conflictFiles.length }}
        </span>
      </div>
      <p class="mt-1 px-2.5 text-2xs leading-snug text-muted-foreground">
        解决后暂存并提交即可完成合并
      </p>
      <div class="mt-1.5 flex justify-end px-2.5 pb-2">
        <Button variant="ghost" size="sm" class="h-6 px-2 text-xs" @click="emit('abortMerge')">
          放弃合并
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
        placeholder="过滤文件路径"
        aria-label="过滤文件路径"
      />
        <button
          v-if="fileFilter"
          class="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground transition-colors duration-fast hover:text-foreground"
          aria-label="清空过滤"
          @click="fileFilter = ''"
        >
          <X class="size-3.5" />
        </button>
      </div>
      <!-- 视图切换：图标画的是「切过去会变成什么」，不是当前是什么 —— 配 tooltip 读才没有歧义 -->
      <Tooltip :text="flatView ? '切换到目录树' : '切换到平铺列表'">
        <Button
          variant="ghost"
          size="icon"
          class="h-7 w-7 shrink-0 text-muted-foreground"
          :aria-label="flatView ? '切换到目录树' : '切换到平铺列表'"
          @click="toggleChangeView"
        >
          <ListTree v-if="flatView" class="size-3.5" />
          <List v-else class="size-3.5" />
        </Button>
      </Tooltip>
      <!-- 重置：作用于整个工作区（暂存 + 未暂存 + 未跟踪），所以放在面板级而不是某个区段标题行 -->
      <Tooltip text="重置到干净状态">
        <Button
          v-if="status?.files.length"
          variant="ghost"
          size="icon"
          class="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
          :disabled="busy"
          aria-label="重置到干净状态"
          @click="emit('resetClean')"
        >
          <Eraser class="size-3.5" />
        </Button>
      </Tooltip>
    </div>

    <!-- 已暂存（整块是拖拽投放区：把未暂存文件拖进来即 stage） -->
    <div ref="stagedZone" class="relative flex max-h-[34%] min-h-0 shrink-0 flex-col">
    <div class="flex shrink-0 items-center gap-2 px-3 pt-3 pb-1.5">
      <span class="text-xs font-semibold tracking-wide text-muted-foreground">已暂存</span>
      <!-- 计数只是数量，不是状态强调：暂存/未暂存都用中性徽标，
           颜色留给冲突、删除等真正需要注意的行 -->
      <Badge v-if="staged.length" variant="muted">{{ staged.length }}</Badge>
      <!-- 全部取消暂存 -->
      <Button
        v-if="staged.length"
        variant="ghost"
        size="sm"
        class="ml-auto h-6 px-1.5 text-xs font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
        @click="
          emit('action', async () => {
            await api.unstage(repo, staged.map((f) => filePath(f)));
            toast(`已取消暂存 ${staged.length} 个文件`);
          })
        "
      >
        全部取消暂存
      </Button>
      <Tooltip text="丢弃暂存区的全部改动（还原到上次提交）">
        <Button
          v-if="staged.length"
          variant="ghost"
          size="icon"
          class="h-6 w-6 text-muted-foreground hover:text-destructive"
          aria-label="丢弃暂存区的全部改动"
          @click="askDiscardStaged"
        >
          <Trash2 class="size-3.5" />
        </Button>
      </Tooltip>
    </div>
    <!-- TransitionGroup 负责列表内重排的 FLIP 与行的进出场；relative 给离场行的
         position:absolute 提供包含块（行宽在 .row-leave-active 里钉住） -->
    <TransitionGroup name="row" tag="ul" class="relative min-h-0 flex-1 overflow-y-auto px-1.5">
      <template v-for="row in stagedRows" :key="row.key">
        <!-- 目录行：点整行展开/收起，右侧按钮对整棵子树生效；拖拽按整目录处理 -->
        <li
          v-if="row.kind === 'dir'"
          class="group/li flex w-full cursor-pointer items-center gap-1 rounded-sm py-1.5 pr-2 text-xs whitespace-nowrap transition-colors duration-fast hover:bg-hover focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:-outline-offset-1"
          :class="drag?.active && drag.row === row && 'opacity-50'"
          :style="{ paddingLeft: 8 + row.depth * 12 + 'px' }"
          tabindex="0"
          role="button"
          :aria-expanded="!row.collapsed"
          @mousedown="onRowMouseDown($event, row, 'staged')"
          @click="onDirClick(row.key)"
          @keydown.enter.prevent="toggleDir(row.key)"
          @keydown.space.prevent="toggleDir(row.key)"
        >
          <ChevronDown
            class="size-3 shrink-0 text-muted-foreground transition-transform duration-fast"
            :class="row.collapsed && '-rotate-90'"
          />
          <Folder class="size-3.5 shrink-0 text-muted-foreground" />
          <Tooltip :text="`${row.path} · 共 ${row.count} 个文件`">
            <span class="truncate text-muted-foreground">{{ row.label }}</span>
          </Tooltip>
          <!-- 收起时才报数量：展开着就能看见里面有几个，再报一遍是噪音 -->
          <span v-if="row.collapsed" class="shrink-0 text-2xs text-muted-foreground tabular-nums">{{ row.count }}</span>
          <Tooltip text="取消暂存此目录下的全部改动">
            <Button
              variant="ghost"
              size="icon"
              class="ml-auto size-6 shrink-0 opacity-60 transition-opacity duration-fast group-hover/li:opacity-100 hover:!opacity-100 focus-visible:opacity-100"
              :aria-label="`取消暂存 ${row.path}`"
              @click.stop="unstageDir(row)"
            >
              <Undo2 class="size-3.5" />
            </Button>
          </Tooltip>
        </li>
        <!-- 文件行：位置已经表达了目录，名字只显示文件名（完整路径在 tooltip 里） -->
        <li
          v-if="row.kind === 'file'"
          class="group/li flex w-full cursor-pointer items-center gap-2 overflow-hidden rounded-sm py-1.5 pr-2 whitespace-nowrap transition-colors duration-fast"
          :class="[selKey === row.key ? 'bg-row-selected' : 'hover:bg-hover', drag?.active && drag.row === row && 'opacity-50']"
          :style="{ paddingLeft: 8 + row.depth * 12 + 'px' }"
          @mousedown="onRowMouseDown($event, row, 'staged')"
          @click="onRowClick(row.key, () => emit('openDiff', { path: row.path, cached: !isUnmerged(row.item), untracked: false, conflict: isUnmerged(row.item) }))"
          @contextmenu.prevent="fileCtx = { x: $event.clientX, y: $event.clientY, f: row.item, cached: true, repo: props.repo }"
        >
          <component :is="statusMeta(row.item).icon" :class="statusMeta(row.item).cls" class="size-4 shrink-0" />
          <Tooltip :text="`${statusMeta(row.item).desc} · ${row.item.path}`">
            <span class="truncate text-sm">
              <template v-if="renameNames(row.item)">
                <span class="line-through" :class="selKey === row.key ? 'text-foreground' : 'text-muted-foreground'">{{ renameNames(row.item)![0] }}</span>
                → {{ renameNames(row.item)![1] }}
              </template>
              <template v-else>{{ row.label }}</template>
            </span>
          </Tooltip>
          <Tooltip text="取消暂存">
            <Button
              variant="ghost"
              size="icon"
              class="ml-auto size-6 shrink-0 opacity-60 transition-opacity duration-fast group-hover/li:opacity-100 hover:!opacity-100 focus-visible:opacity-100"
              :aria-label="`取消暂存 ${row.path}`"
              @click.stop="emit('action', () => api.unstage(repo, [row.path]))"
            >
              <Undo2 class="size-3.5" />
            </Button>
          </Tooltip>
        </li>
      </template>
      <!-- TransitionGroup 要求子节点都有 key：空态行也用固定 key，进出场跟着淡入淡出 -->
      <li v-if="!staged.length" key="empty" class="px-3 py-1.5 text-xs text-muted-foreground">无</li>
      <li v-else-if="!stagedRows.length" key="nomatch" class="px-3 py-1.5 text-xs text-muted-foreground">
        没有匹配的文件
      </li>
    </TransitionGroup>
    <div
      v-if="drag?.active && drag.target === 'staged'"
      class="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-sm bg-primary/5 ring-2 ring-primary/60 ring-inset"
      aria-hidden="true"
    >
      <span class="rounded-xs bg-elevated px-2 py-0.5 text-xs font-medium text-primary shadow-elev-2">
        松开以暂存
      </span>
    </div>
    </div>

    <!-- 未暂存（整块是拖拽投放区：把已暂存文件拖回来即 unstage） -->
    <div ref="unstagedZone" class="relative mt-2 flex min-h-0 flex-1 flex-col border-t border-border">
    <div class="flex shrink-0 items-center gap-2 px-3 pt-3 pb-1.5">
      <span class="text-xs font-semibold tracking-wide text-muted-foreground">未暂存</span>
      <!-- 普通变更不是危险状态：数量用中性徽标，红色只留给冲突与删除 -->
      <Badge v-if="unstaged.length" variant="muted">{{ unstaged.length }}</Badge>
      <Button
        v-if="unstaged.length"
        variant="ghost"
        size="sm"
        class="ml-auto h-6 px-1.5 text-xs font-medium text-muted-foreground hover:bg-hover hover:text-foreground"
        @click="emit('action', () => stageAll(unstaged.map((f) => filePath(f))))"
      >
        全部暂存
      </Button>
      <Tooltip text="Stash：收纳/恢复改动">
        <Button
          variant="ghost"
          size="icon"
          class="h-6 w-6"
          :class="!unstaged.length && 'ml-auto'"
          aria-label="Stash 菜单"
          @click="toggleStashMenu"
        >
          <Archive class="size-3.5" />
        </Button>
      </Tooltip>
    </div>
    <TransitionGroup name="row" tag="ul" class="relative min-h-[80px] flex-1 overflow-y-auto px-1.5">
      <template v-for="row in unstagedRows" :key="row.key">
        <!-- 目录行：点整行展开/收起，右侧按钮对整棵子树生效；拖拽按整目录处理 -->
        <li
          v-if="row.kind === 'dir'"
          class="group/li flex w-full cursor-pointer items-center gap-1 rounded-sm py-1.5 pr-2 text-xs whitespace-nowrap transition-colors duration-fast hover:bg-hover focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:-outline-offset-1"
          :class="drag?.active && drag.row === row && 'opacity-50'"
          :style="{ paddingLeft: 8 + row.depth * 12 + 'px' }"
          tabindex="0"
          role="button"
          :aria-expanded="!row.collapsed"
          @mousedown="onRowMouseDown($event, row, 'unstaged')"
          @click="onDirClick(row.key)"
          @keydown.enter.prevent="toggleDir(row.key)"
          @keydown.space.prevent="toggleDir(row.key)"
        >
          <ChevronDown
            class="size-3 shrink-0 text-muted-foreground transition-transform duration-fast"
            :class="row.collapsed && '-rotate-90'"
          />
          <Folder class="size-3.5 shrink-0 text-muted-foreground" />
          <Tooltip :text="`${row.path} · 共 ${row.count} 个文件`">
            <span class="truncate text-muted-foreground">{{ row.label }}</span>
          </Tooltip>
          <!-- 收起时才报数量：展开着就能看见里面有几个，再报一遍是噪音 -->
          <span v-if="row.collapsed" class="shrink-0 text-2xs text-muted-foreground tabular-nums">{{ row.count }}</span>
          <Tooltip text="暂存此目录下的全部改动">
            <Button
              variant="ghost"
              size="icon"
              class="ml-auto size-6 shrink-0 opacity-60 transition-opacity duration-fast group-hover/li:opacity-100 hover:!opacity-100 focus-visible:opacity-100"
              :aria-label="`暂存 ${row.path}`"
              @click.stop="stageDir(row)"
            >
              <Plus class="size-3.5" />
            </Button>
          </Tooltip>
        </li>
        <!-- 文件行：位置已经表达了目录，名字只显示文件名（完整路径在 tooltip 里） -->
        <li
          v-if="row.kind === 'file'"
          class="group/li flex w-full cursor-pointer items-center gap-2 overflow-hidden rounded-sm py-1.5 pr-2 whitespace-nowrap transition-colors duration-fast"
          :class="[selKey === row.key ? 'bg-row-selected' : 'hover:bg-hover', drag?.active && drag.row === row && 'opacity-50']"
          :style="{ paddingLeft: 8 + row.depth * 12 + 'px' }"
          @mousedown="onRowMouseDown($event, row, 'unstaged')"
          @click="onRowClick(row.key, () => emit('openDiff', { path: row.path, cached: false, untracked: row.item.x === '?', conflict: isUnmerged(row.item) }))"
          @contextmenu.prevent="fileCtx = { x: $event.clientX, y: $event.clientY, f: row.item, cached: false, repo: props.repo }"
        >
          <component :is="statusMeta(row.item).icon" :class="statusMeta(row.item).cls" class="size-4 shrink-0" />
          <Tooltip :text="`${statusMeta(row.item).desc} · ${row.item.path}`">
            <span class="truncate text-sm">
              <template v-if="renameNames(row.item)">
                <span class="line-through" :class="selKey === row.key ? 'text-foreground' : 'text-muted-foreground'">{{ renameNames(row.item)![0] }}</span>
                → {{ renameNames(row.item)![1] }}
              </template>
              <template v-else>{{ row.label }}</template>
            </span>
          </Tooltip>
          <Tooltip text="暂存">
            <Button
              variant="ghost"
              size="icon"
              class="ml-auto size-6 shrink-0 opacity-60 transition-opacity duration-fast group-hover/li:opacity-100 hover:!opacity-100 focus-visible:opacity-100"
              :aria-label="`暂存 ${row.path}`"
              @click.stop="emit('action', () => api.stage(repo, [row.path]))"
            >
              <Plus class="size-3.5" />
            </Button>
          </Tooltip>
        </li>
      </template>
      <li v-if="!unstaged.length" key="empty" class="px-3 py-1.5 text-xs text-muted-foreground">无</li>
      <li v-else-if="!unstagedRows.length" key="nomatch" class="px-3 py-1.5 text-xs text-muted-foreground">
        没有匹配的文件
      </li>
    </TransitionGroup>
    <div
      v-if="drag?.active && drag.target === 'unstaged'"
      class="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-sm bg-primary/5 ring-2 ring-primary/60 ring-inset"
      aria-hidden="true"
    >
      <span class="rounded-xs bg-elevated px-2 py-0.5 text-xs font-medium text-primary shadow-elev-2">
        松开以取消暂存
      </span>
    </div>
    </div>

    <!-- 文件右键菜单（ui/ContextMenu 统一渲染） -->
    <Transition name="dlg">
    <ContextMenu
      v-if="fileCtx"
      :x="fileCtx.x"
      :y="fileCtx.y"
      :items="[
        { label: '查看文件变更历史', fn: () => emit('fileHistory', filePath(fileCtx!.f)) },
        // 新增文件在 HEAD 里不存在，blame 没有归属可查；未跟踪同理
        ...(fileCtx!.f.x === '?' || fileCtx!.f.x === 'A'
          ? []
          : [{ label: '查看文件 blame', fn: () => emit('fileBlame', filePath(fileCtx!.f)) } as MenuItem]),
        { label: '在历史区按此文件过滤', fn: () => emit('filterHistory', filePath(fileCtx!.f)) },
        { label: '复制路径', fn: () => copyPath(fileCtx!.f.path) },
        ...(isUnmerged(fileCtx!.f)
          ? [{
              label: '用默认应用打开',
              fn: () => emit('openExternal', fileCtx!.repo, filePath(fileCtx!.f)),
            } as MenuItem]
          : []),
        ...(fileCtx!.f.x === '?'
          ? [{
              label: '加入 .gitignore',
              fn: () => emit('action', () => api.ignoreAdd(repo, filePath(fileCtx!.f))),
            } as MenuItem]
          : []),
        ...(fileCtx!.cached
          ? []
          : [
              {
                label: fileCtx!.f.x === '?' ? '删除文件' : '丢弃更改（不可恢复）',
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

    <!-- 提交区：固定底部卡片 -->
    <div class="shrink-0 space-y-2 border-t border-border bg-card p-3">
      <!-- 标题行把「提交信息」和 AI 入口放在同一层：AI 按钮原先浮在输入框右上角，
           容易和正文抢注意力，也让输入区看起来没有标题。 -->
      <div class="flex items-center gap-1.5">
        <span class="text-xs font-semibold tracking-wide text-muted-foreground">提交信息</span>
        <span class="flex-1" />
        <Tooltip text="AI 生成提交信息">
          <Button
            variant="quiet"
            size="sm"
            class="h-6 gap-1 px-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            :disabled="aiBusy || !staged.length || busy"
            aria-label="AI 生成提交信息"
            @click="genCommitMsg"
          >
            <Spinner v-if="aiBusy" :size="12" />
            <Sparkles v-else class="size-3 text-primary" />
            AI 生成
          </Button>
        </Tooltip>
      </div>
      <!-- 实际生效的提交身份：不静默用空串；与预设不一致时如实标注来源 -->
      <div
        class="flex min-w-0 items-center gap-1.5 text-xs"
        :class="identityWarning ? 'text-[var(--c-conf)]' : 'text-muted-foreground'"
        :title="identityTitle"
        aria-live="polite"
      >
        <User class="size-3 shrink-0" aria-hidden="true" />
        <span class="shrink-0">提交身份</span>
        <span class="truncate" :class="identityWarning ? '' : 'text-foreground'">{{ identityText }}</span>
      </div>
      <!-- 字号钉在 text-fixed（固定 px，不跟随「设置 → 字号」）：这里是右栏最大的文字，
           跟着字号放大到 16-17px 会挤掉可见行数 -->
      <Textarea
        v-model="message"
        rows="4"
        class="text-fixed"
        placeholder="提交信息…"
        @keydown.ctrl.enter="onCommitKeydown"
      />
      <div v-if="aiErr" class="flex items-start gap-1.5 text-xs leading-relaxed text-destructive">
        <span class="flex-1 break-words">{{ aiErr }}</span>
        <!-- 前置条件提示不给关闭按钮：它随条件达成自己消失，关掉反而把「没做的事」说成做了 -->
        <button
          v-if="!aiHint"
          class="shrink-0 rounded-xs p-1 text-destructive transition-opacity duration-fast hover:opacity-60"
          aria-label="关闭提示"
          @click="aiErr = ''"
        >
          <X class="size-3.5" />
        </button>
      </div>
      <!-- 已有草稿时不静默覆盖：覆盖 / 保留，二选一 -->
      <div
        v-if="pendingMsg"
        class="flex items-center gap-2 rounded-md border border-[var(--c-conf)]/40 bg-[var(--c-conf)]/10 px-2 py-1 text-xs"
      >
        <span class="flex-1">已生成新的提交信息，覆盖已输入的内容？</span>
        <Button variant="secondary" size="sm" class="h-5 px-1.5 text-xs" @click="applyPending">覆盖</Button>
        <Button variant="ghost" size="sm" class="h-5 px-1.5 text-xs" @click="pendingMsg = ''">保留原内容</Button>
      </div>
      <!-- amend / 撤销上次提交都在改写历史，收进「⋯」菜单：图标常驻时认不出是干什么的，
           而菜单项能带说明；两者确认框仍在 App 侧 -->
      <div class="flex items-center gap-1.5">
        <label class="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
          <input v-model="pushAfterCommit" type="checkbox" class="accent-[var(--primary)]" />
          提交后推送到远程
        </label>
        <Tooltip text="更多提交操作">
          <Button
            variant="ghost"
            size="icon"
            class="ml-auto size-8 shrink-0"
            aria-label="更多提交操作"
            @click="openCommitMenu"
          >
            <MoreHorizontal class="size-4" />
          </Button>
        </Tooltip>
      </div>
      <!-- 主按钮铺满整行：提交是这块区域唯一的终点动作，独占一行更好点；
           快捷键不再写成按钮旁的小字（设置 › 快捷键里仍能查到）。 -->
      <Button
        variant="default"
        class="w-full min-w-[7rem] px-5 tabular-nums"
        :disabled="!canCommit"
        @click="doCommit"
      >
        <Spinner v-if="busy" :size="14" />
        {{ busy ? "处理中…" : `提交${staged.length ? ` (${staged.length})` : ""}` }}
      </Button>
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
          Stash · 暂存架
        </div>
        <button
          v-if="unstaged.length || staged.length"
          class="block w-full cursor-pointer px-3 py-1.5 text-left text-xs transition-colors duration-fast hover:bg-hover"
          @click.stop="openStashPush"
        >
          <Archive class="mr-1.5 inline size-3" />
          收纳当前改动…
        </button>
        <div v-if="stashErr" class="px-3 py-2 text-xs text-destructive">{{ stashErr }}</div>
        <div v-else-if="stashEntries === null" class="px-3 py-2">
          <Spinner label="加载中…" />
        </div>
        <template v-else>
          <div
            v-for="e in stashEntries"
            :key="e.index"
            class="group/st flex items-center gap-2 px-3 py-1.5 text-xs transition-colors duration-fast hover:bg-hover"
            :title="`${e.subject} · ${relDateText(e.date)}\n右侧图标：恢复改动 / 恢复并删除 / 删除记录`"
          >
            <Archive class="size-3 shrink-0 text-muted-foreground" />
            <div class="min-w-0 flex-1">
              <div class="truncate font-medium">{{ e.subject }}</div>
              <div class="mt-0.5 truncate text-2xs text-muted-foreground">stash@{ {{ e.index }} } · {{ relDateText(e.date) }}</div>
            </div>
            <span
              class="flex shrink-0 items-center gap-1 opacity-60 transition-opacity duration-fast group-hover/st:opacity-100 group-focus-within/st:opacity-100"
            >
              <Tooltip text="恢复改动">
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-6 shrink-0 hover:text-primary"
                  :aria-label="`恢复 stash 记录 ${e.subject}`"
                  @click.stop="stashRestore(e.index, false)"
                >
                  <RotateCcw class="size-3.5" />
                </Button>
              </Tooltip>
              <Tooltip text="恢复并删除记录">
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-6 shrink-0 hover:text-primary"
                  :aria-label="`恢复并删除 stash 记录 ${e.subject}`"
                  @click.stop="askStashPop(e)"
                >
                  <ArchiveRestore class="size-3.5" />
                </Button>
              </Tooltip>
              <Tooltip text="删除记录">
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-6 shrink-0 hover:text-destructive"
                  :aria-label="`删除 stash 记录 ${e.subject}`"
                  @click.stop="emit('stashDrop', e.index, e.subject)"
                >
                  <Trash2 class="size-3.5" />
                </Button>
              </Tooltip>
            </span>
          </div>
          <div v-if="!stashEntries.length" class="px-3 py-2 text-xs text-muted-foreground">
            暂无 stash 记录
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
          <div id="dlg-stash-push-title" class="dialog-title">收纳改动到 Stash</div>
        </header>
        <div class="dialog-body space-y-4">
          <label class="dialog-field text-xs">
            <span class="font-medium">备注 <span class="font-normal text-muted-foreground">（可选）</span></span>
            <Input v-model="stashMsg" placeholder="方便下次找回这批改动" />
          </label>
          <label class="flex cursor-pointer items-start gap-2 text-sm">
            <input v-model="stashUntracked" type="checkbox" class="mt-1 shrink-0 accent-[var(--primary)]" />
            <span>包含未跟踪文件</span>
          </label>
          <p class="text-xs leading-relaxed text-muted-foreground">
            收纳已暂存与未暂存的改动，稍后可从 Stash 菜单恢复。未跟踪文件按上方选项处理。
          </p>
        </div>
        <footer class="dialog-footer">
          <Button variant="ghost" size="sm" @click="stashPushOpen = false">取消</Button>
          <Button variant="default" size="sm" :disabled="busy" @click="doStashPush">收纳改动</Button>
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
          <div id="dlg-stash-pop-title" class="dialog-title">恢复并删除 Stash 记录</div>
        </header>
        <div class="dialog-body space-y-3 text-sm leading-relaxed">
          <div class="rounded-sm border border-border bg-muted p-3 break-words">{{ stashPopConfirm.subject }}</div>
          <p>恢复这条记录的改动，成功后删除记录。改动不会自动回到暂存区，需要重新暂存与提交。</p>
          <p class="text-xs text-muted-foreground">如果稍后还要使用这条记录，请取消并选择 Stash 菜单中的“仅恢复（记录保留）”。</p>
        </div>
        <footer class="dialog-footer">
          <Button ref="stashPopCancelBtn" variant="ghost" size="sm" @click="closeStashPop">取消</Button>
          <Button variant="destructive" size="sm" :disabled="busy" @click="confirmStashPop">恢复并删除</Button>
        </footer>
      </div>
    </div>
    </Transition>
  </div>
</template>
