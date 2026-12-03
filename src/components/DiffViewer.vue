<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from "vue";
import { Bot, ChevronDown, ListTree, List, Folder, PanelLeftClose, PanelLeftOpen, Plus, ListChecks } from "@lucide/vue";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import * as api from "../gitApi";
import { AI_PROMPTS, aiComplete, clipForAI, aiCacheRead, aiCacheWrite, isAbortError } from "../ai";
import { settings } from "../settings";
import { patchSections, type PatchLine, type PatchSection } from "../lib/patch";
import {
  buildStageHunks,
  emptyState,
  isRowSelected,
  isSelectable,
  rowIndexMaps,
  setHunkSelected,
  summarize,
  toRequest,
  toggleLine,
} from "../lib/lineStage";
import { useDiffSearch } from "../composables/useDiffSearch";
// 左侧文件列表的层级与「变更列表」共用一套逻辑：元素类型不同，但「这是不是一个文件列表」
// 的期待是一样的，第二份实现迟早会分叉
import { buildFileRows, type FileRow } from "../lib/fileTree";
import { humanizeMsg } from "../lib/errors";
import { relDateText, relFrom } from "../lib/relDate";
import { FileDown } from "@lucide/vue";
import { t } from "@/i18n";
import { STALE_PREVIEW_MARKER } from "@/i18n/messages/diff";

const savedTip = ref(false);
async function saveExplainToFile() {
  if (!explainText.value) return;
  const base = props.commit ? `AI-explain-${props.commit.hash.slice(0, 8)}` : `AI-explain-${props.file!.path.split(/[\/]/).pop()}`;
  // saveDialog 放进 try：插件调用失败会 reject，放外面就是一次静默的未处理 rejection
  try {
    const target = await saveDialog({
      title: t("diff.ai.saveTitle"),
      defaultPath: `${base}.md`,
      filters: [{ name: "Markdown", extensions: ["md"] }],
    });
    if (!target) return;
    await api.writeTextFile(target, explainText.value);
    savedTip.value = true;
    setTimeout(() => (savedTip.value = false), 2000);
  } catch (e) {
    err.value = humanizeMsg(e);
  }
}
import { Badge, Button, Spinner, Md, Tooltip, toast } from "@/components/ui";
import DiffSearchBar from "./DiffSearchBar.vue";
import DiffDialogActions from "./DiffDialogActions.vue";
import DiffLineText from "./DiffLineText.vue";

export interface DiffTarget {
  path: string;
  cached: boolean;
  untracked: boolean;
  conflict?: boolean; // 合并冲突（unmerged）：只看工作区合并 diff（--cached 对未合并路径无输出）
}

export interface CommitTarget {
  hash: string;
  subject: string;
  author: string;
  date: string;
  parents?: string[]; // HistoryGraph 传整个 LogEntry 时携带；根提交为空
}

// 二选一：单文件 diff 或整个 commit 的 patch
const props = defineProps<{
  repo: string;
  file?: DiffTarget;
  commit?: CommitTarget;
}>();
const emit = defineEmits<{ close: []; refresh: [] }>();

const text = ref("");
const loading = ref(true);
const err = ref("");
// 全屏查看：diff 经常又长又宽，80vw/80vh 在看单个文件时偏窄。
// 与「折行」一样是纯展示状态，关掉弹层即恢复默认尺寸，不持久化
const fullscreen = ref(false);

// 逐块暂存只对「已跟踪文本文件的工作区 diff」开放。预览与展示共用同一份后端 diff，
// 界面上的 hunk 标题与下方返回的下标天然对齐；cached / untracked / conflict 不取预览。
const hunkPreview = ref<api.HunkPreview | null>(null);
const stageBusy = ref<number | null>(null);
const stageNote = ref<{ kind: "ok" | "err"; text: string } | null>(null);
const diffScroll = ref<HTMLElement | null>(null);

const isWorktreeDiff = computed(
  () => !!props.file && !props.file.cached && !props.file.untracked && !props.file.conflict,
);

// 切仓库后这份 diff 已经不属于当前仓库：直接关闭，避免把 A 仓库的块按旧指纹暂存进 B 仓库
watch(() => props.repo, () => emit("close"));

async function reloadWorktreeDiff(keepScroll = false) {
  if (!props.file) return;
  const top = diffScroll.value?.scrollTop ?? 0;
  const p = await api.worktreePreview(props.repo, props.file.path);
  hunkPreview.value = p;
  text.value = p.text;
  // 预览变了，行下标与 token 一起失效；继续保留旧选中会把行暂存错位
  lineSel.value = emptyState();
  await nextTick();
  if (keepScroll && diffScroll.value) diffScroll.value.scrollTop = top;
}

onMounted(async () => {
  try {
    if (props.commit) {
      text.value = await api.show(props.repo, props.commit.hash);
    } else if (props.file) {
      if (isWorktreeDiff.value) {
        // 预览接口同时给 diff 与暂存指纹，避免展示内容和可暂存内容来自两次不同的 git diff
        await reloadWorktreeDiff();
      } else {
        // 未跟踪文件没有 git diff，后端读文件内容合成“全新增”预览
        text.value = props.file.untracked
          ? await api.diffUntracked(props.repo, props.file.path)
          : await api.diff(props.repo, [props.file.path], props.file.cached);
      }
    }
  } catch (e) {
    err.value = humanizeMsg(e);
  } finally {
    loading.value = false;
  }
});

// 解释结果本地缓存：commit 用 hash 键（不可变，永久有效）；文件用 路径+模式 键（可能过期，可重生成）
function explainId(): string {
  return props.commit
    ? `${props.repo}::commit::${props.commit.hash}`
    : `${props.repo}::${props.file!.cached ? "s" : "w"}::${props.file!.path}`;
}
onMounted(() => {
  // 缓存命中：直接预填解释面板，diff 主区照常加载；可点 Bot 按钮重新生成覆盖
  const saved = aiCacheRead("explain", explainId());
  if (saved !== undefined) explainText.value = saved;
});

// AI 解释变更：直接消费已加载的 patch 文本；结果写入 localStorage 二次打开秒显
const explainBusy = ref(false);
const explainErr = ref("");
const explainText = ref("");
async function loadExplain() {
  if (settings.aiEnabled !== "on") {
    explainErr.value = t("diff.ai.disabled");
    return;
  }
  explainBusy.value = true;
  explainErr.value = "";
  explainText.value = "";
  try {
    // 冲突文件用专用提示词解读双方意图；普通变更用通用解释
    explainText.value = await aiComplete(
      props.file?.conflict
        ? AI_PROMPTS.conflictExplain.system
        : AI_PROMPTS.explainDiff.system,
      clipForAI(text.value),
    );
    aiCacheWrite("explain", explainId(), explainText.value);
  } catch (e) {
    // 弹层关闭会调 abortAi()：主动取消不算失败，静默收尾（busy 由 finally 复位）
    if (isAbortError(e)) return;
    explainErr.value = humanizeMsg(e);
  } finally {
    explainBusy.value = false;
  }
}
async function explain() {
  if (explainBusy.value || !text.value.trim()) return;
  explainErr.value = "";
  explainText.value = "";
  await loadExplain();
}

// Esc 关闭统一走 App 的 closeTopOverlay 分层链，本组件不再自挂 window 监听

// ---- 阅读细节：导出 patch ----
// 折行固定开着。原来这里有个折行开关（持久化在 gz.diffWrap），用户反馈用不上，已移除。
const savedPatchTip = ref(false);
async function exportPatch() {
  if (!text.value.trim()) return;
  const base = props.commit
    ? `patch-${props.commit.hash.slice(0, 8)}`
    : `patch-${props.file!.path.split(/[\\/]/).pop()}`;
  // 同上
  try {
    const target = await saveDialog({
      title: t("diff.export.dialogTitle"),
      defaultPath: `${base}.patch`,
      filters: [{ name: "Patch", extensions: ["patch", "diff"] }],
    });
    if (!target) return;
    await api.writeTextFile(target, text.value);
    savedPatchTip.value = true;
    setTimeout(() => (savedPatchTip.value = false), 2000);
  } catch (e) {
    err.value = humanizeMsg(e);
  }
}

// 按文件切段 + 行着色收敛到 lib/patch.ts（unified 与合并冲突的 combined 格式都支持）
const sections = computed(() => patchSections(text.value));

// 双栏：左文件列表选中项（默认第一个文件）
const selectedFile = ref("");
watch(sections, (list) => {
  if (!list.find((s) => s.file === selectedFile.value)) {
    selectedFile.value = list[0]?.file ?? "";
  }
}, { immediate: true });

// ---- 左侧文件列表的层级视图 ----
// 偏好与变更列表**共用** settings.changeView：我喜欢怎么看文件列表是一件事，
// 不该在两个地方各问一次（真要分开再加一个键即可）。
const collapsedDirs = ref(new Set<string>());
const flatView = computed(() => settings.changeView === "flat");
function toggleChangeView() {
  settings.changeView = flatView.value ? "tree" : "flat";
}
function toggleDir(key: string) {
  const s = new Set(collapsedDirs.value);
  if (s.has(key)) s.delete(key);
  else s.add(key);
  collapsedDirs.value = s;
}
// section 用 "d"（diff）：key 与变更列表的 "s"/"u" 分开，折叠状态互不影响。
// 这里不接 filter —— q 是「在 diff 里查找」，不是列表过滤，命中数仍然逐文件显示。
const viewRows = computed<FileRow<PatchSection>[]>(() =>
  buildFileRows(sections.value, (s) => s.file, {
    section: "d",
    collapsed: collapsedDirs.value,
    flat: flatView.value,
  })
);

// ---- diff 内搜索 ----
// 命中跨文件连续编号，跳转时自动切到命中所在的文件 —— 多文件 diff 里只搜当前文件
// 会让人以为没找到；左侧列表会显示每个文件各命中几处。
const rootEl = ref<HTMLElement | null>(null);
// 正在渲染的是第几段（左列表选中的文件）
const curSectionIdx = computed(() => sections.value.findIndex((s) => s.file === selectedFile.value));
const curLines = computed(() => sections.value[curSectionIdx.value]?.lines ?? []);

// hunk 标题行 → 后端 headers 的下标。只认标准 unified 的 `@@ -a,b +c,d @@`；
// stageable=false（二进制、冲突、重命名等）时一个都不标，界面不出现按钮。
const hunkIndexByLine = computed(() => {
  const m = new Map<number, number>();
  if (!hunkPreview.value?.stageable) return m;
  let n = 0;
  curLines.value.forEach((l, i) => {
    if (/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(l.text)) m.set(i, n++);
  });
  return m;
});
function hunkOrdinal(li: number): number | undefined {
  return hunkIndexByLine.value.get(li);
}
function hunkLabel(li: number): string {
  const n = hunkOrdinal(li);
  return n === undefined ? "" : t("diff.hunk.stageLabel", { n: n + 1 });
}

/** 只暂存某一块。成功后重取预览（该块会从工作区 diff 消失），并让 App 走统一刷新。 */
async function stageHunkAt(li: number) {
  const ordinal = hunkOrdinal(li);
  const p = hunkPreview.value;
  if (ordinal === undefined || !p || !p.stageable || stageBusy.value !== null) return;
  stageBusy.value = ordinal;
  stageNote.value = null;
  const top = diffScroll.value?.scrollTop ?? 0;
  let staged = false;
  try {
    await api.stageHunks(props.repo, props.file!.path, [ordinal], p.token);
    staged = true;
    emit("refresh");
    toast(t("diff.stage.done"));
    await reloadWorktreeDiff(true);
  } catch (e) {
    const msg = humanizeMsg(e);
    if (staged) {
      // 暂存已经成功，只是重新取预览失败：别让错误文案听起来像没暂存上
      stageNote.value = { kind: "err", text: t("diff.stage.refreshFailed", { msg }) };
    } else if (msg.includes(STALE_PREVIEW_MARKER)) {
      // 过期说明工作区/索引已变，直接载入最新预览；让用户看清后重新选择
      try {
        await reloadWorktreeDiff(true);
        stageNote.value = {
          kind: "err",
          text: t("diff.stage.stale"),
        };
      } catch (e2) {
        stageNote.value = { kind: "err", text: `${msg} ${humanizeMsg(e2)}` };
      }
    } else {
      stageNote.value = { kind: "err", text: msg };
    }
  } finally {
    stageBusy.value = null;
    await nextTick();
    if (diffScroll.value) {
      diffScroll.value.scrollTop = top;
      // 原按钮可能已随 hunk 消失，焦点交回 diff 区域，键盘用户不会掉到页面开头
      diffScroll.value.focus({ preventScroll: true });
    }
  }
}

async function refreshPreview() {
  if (!isWorktreeDiff.value || stageBusy.value !== null) return;
  stageNote.value = null;
  const top = diffScroll.value?.scrollTop ?? 0;
  try {
    await reloadWorktreeDiff(true);
  } catch (e) {
    stageNote.value = { kind: "err", text: humanizeMsg(e) };
  } finally {
    await nextTick();
    if (diffScroll.value) diffScroll.value.scrollTop = top;
  }
}
// ---- 逐行暂存 ----
// 行选择只在这里维护；补丁由后端按「块下标 + 块内行下标」用最新 diff 组装。
// 下标对齐靠 lib/lineStage 与 Rust `split_hunks` 的同一套规则（含 `\ No newline` 标记行）。
const lineMode = ref(false);
const lineSel = ref(emptyState());
const lineBusy = ref(false);
const lineHunks = computed(() =>
  isWorktreeDiff.value && hunkPreview.value?.stageable
    ? buildStageHunks(curLines.value, (i) => hunkOrdinal(i))
    : [],
);
const lineRowMap = computed(() => rowIndexMaps(lineHunks.value));
const lineSummary = computed(() => summarize(lineHunks.value, lineSel.value.sel));

function stageRowAt(li: number) {
  return lineRowMap.value.get(li);
}
function lineChecked(li: number): boolean {
  const hit = stageRowAt(li);
  return !!hit && isRowSelected(lineSel.value, hit.hunk.ordinal, hit.row.index);
}
function selectableAt(li: number): boolean {
  return isSelectable(stageRowAt(li)?.row);
}
function toggleLineMode() {
  lineMode.value = !lineMode.value;
  lineSel.value = emptyState();
}
function toggleStageRow(li: number, shift: boolean) {
  const hit = stageRowAt(li);
  if (!hit || !isSelectable(hit.row)) return;
  lineSel.value = toggleLine(lineSel.value, hit.hunk, hit.row.index, shift);
}
function hunkSelectAll(li: number, on: boolean) {
  const ordinal = hunkOrdinal(li);
  const h = lineHunks.value.find((x) => x.ordinal === ordinal);
  if (h) lineSel.value = setHunkSelected(lineSel.value, h, on);
}
// 可暂存状态消失（改动已全部暂存）时自动退出，避免停在一个点不动的模式里
watch(
  () => hunkPreview.value?.stageable,
  (ok) => {
    if (!ok) lineMode.value = false;
  },
);

async function stageSelectedLines() {
  const p = hunkPreview.value;
  const req = toRequest(lineHunks.value, lineSel.value.sel);
  const n = lineSummary.value.total;
  if (!p || !p.stageable || !req.length || lineBusy.value || stageBusy.value !== null) return;
  lineBusy.value = true;
  stageNote.value = null;
  const top = diffScroll.value?.scrollTop ?? 0;
  let staged = false;
  try {
    await api.stageLines(props.repo, props.file!.path, req, p.token);
    staged = true;
    emit("refresh");
    toast(t("diff.lines.staged", { count: n }));
    await reloadWorktreeDiff(true);
  } catch (e) {
    const msg = humanizeMsg(e);
    if (staged) {
      stageNote.value = { kind: "err", text: t("diff.lines.refreshFailed", { msg }) };
    } else if (msg.includes(STALE_PREVIEW_MARKER)) {
      try {
        await reloadWorktreeDiff(true);
        stageNote.value = {
          kind: "err",
          text: t("diff.lines.stale"),
        };
      } catch (e2) {
        stageNote.value = { kind: "err", text: `${msg} ${humanizeMsg(e2)}` };
      }
    } else {
      stageNote.value = { kind: "err", text: msg };
    }
  } finally {
    lineBusy.value = false;
    await nextTick();
    if (diffScroll.value) {
      diffScroll.value.scrollTop = top;
      diffScroll.value.focus({ preventScroll: true });
    }
  }
}

const { searchOpen, q, cur, found, count, hitRow, segsFor, goTo, toggleSearch, closeSearch } =
  useDiffSearch({
    sections,
    activeSection: curSectionIdx,
    root: rootEl,
    // 命中在别的文件：先切过去，下一帧再滚（composable 内部已经 await nextTick）
    onHitInOtherSection: (i) => {
      const f = sections.value[i]?.file;
      if (f) selectedFile.value = f;
    },
    focusBackSelector: "[data-search-toggle]",
  });
// 每个文件命中几处：左侧列表按文件取，行里拿到的是 section 而不是下标
const hitCounts = computed(() => {
  const m = new Map<string, number>();
  found.value.sections.forEach((s, i) => {
    const n = s?.hits.length ?? 0;
    const f = sections.value[i]?.file;
    if (n && f) m.set(f, n);
  });
  return m;
});
const hitsOfFile = (file: string): number => hitCounts.value.get(file) ?? 0;

// 左列表手动切文件时把游标挪到该文件的第一个命中，否则计数还停在别的文件上、当前文件里却一个高亮都没有
function pickFile(file: string) {
  selectedFile.value = file;
  if (!count.value) return;
  const i = found.value.hits.findIndex((h) => sections.value[h.section]?.file === file);
  if (i >= 0 && i !== cur.value) cur.value = i;
}
// Ctrl+F 打开搜索。焦点在别的浮层里就不抢（两个 diff 弹层理论上不会同时开，
// 真同时开着时让焦点所在的那个响应）
function onFindKey(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "f") return;
  const act = document.activeElement as HTMLElement | null;
  // 焦点在 body 也算「没在别的浮层里」：点过右侧 diff 文本（select-text）之后焦点会落回 body，
  // 若把它当成「别处在用」，Ctrl+F 就会静默失效 —— 而这个组件挂载期间，它自己就是打开着的浮层
  if (act && act !== document.body && rootEl.value && !rootEl.value.contains(act)) return;
  e.preventDefault();
  toggleSearch();
}

// 行 hover 提示改动人信息（工作区文件无改动人 → 显示路径与模式）
// ---- 逐行归属（blame）：+ 行归属本次变更；context/- 行查该行真正的最后修改提交 ----
// commit 模式 blame 父版本（`<hash>^`，按旧文件行号查）；文件模式 blame 工作区（按新文件行号查）。
// 按选中的文件段懒加载，失败静默降级为通用提示
interface BlameEntry {
  author: string;
  hash: string;
  time: number;
}
const blameStore = ref<Map<string, Map<number, BlameEntry>>>(new Map());

watch(
  () => [sections.value, selectedFile.value] as const,
  async ([secs, sel]) => {
    const sec = secs.find((s) => s.file === sel);
    if (!sec || blameStore.value.has(sel)) return;
    if (!sec.lines.some((l) => l.oldLine !== undefined)) return; // 纯新增，无历史可归属
    let rev: string | null = null;
    if (props.commit) {
      if (!props.commit.parents?.length) return; // 根提交全部为新增
      rev = `${props.commit.hash}^`;
    } else if (props.file?.untracked) return;
    try {
      const rows = await api.blame(props.repo, rev, sec.file);
      const m = new Map<number, BlameEntry>();
      for (const r of rows) m.set(r.line, { author: r.author, hash: r.hash, time: r.time });
      blameStore.value = new Map(blameStore.value).set(sel, m);
    } catch {
      blameStore.value = new Map(blameStore.value).set(sel, new Map()); // 失败不再重试
    }
  },
  { immediate: true },
);

function tipFor(l: PatchLine): string {
  const generic = props.commit
    ? t("diff.tip.commit", { author: props.commit.author, date: relDateText(props.commit.date) })
    : props.file
      ? t("diff.tip.file", {
          path: props.file.path,
          state: props.file.cached ? t("diff.tip.stagedState") : t("diff.tip.worktreeState"),
        })
      : "";
  const blameOf = (line?: number) =>
    line !== undefined ? blameStore.value.get(selectedFile.value)?.get(line) : undefined;
  const attribution = (b: BlameEntry) =>
    t("diff.tip.blame", { author: b.author, time: relFrom(b.time), hash: b.hash.slice(0, 8) });
  if (props.commit) {
    if (l.text.startsWith("+")) return generic; // 本次提交新增 → 归属当前提交作者
    const b = blameOf(l.oldLine);
    return b ? attribution(b) : generic;
  }
  if (l.text.startsWith("+")) return t("diff.tip.worktreeDirty");
  const b = blameOf(l.newLine);
  return b ? attribution(b) : generic;
}

// ---- 左侧文件列表拖宽 + 持久化（与主界面侧栏同款把手）----
const listW = ref(Number(localStorage.getItem("gz.diffListW")) || 256);
// 窄窗口下 560px 会把右侧 diff 挤没：上限随窗口收敛（同时用于拖拽钳制与渲染宽度）
const winW = ref(window.innerWidth);
const maxListW = computed(() => Math.min(560, Math.round(winW.value * 0.45)));
const listWShown = computed(() => Math.min(maxListW.value, Math.max(160, listW.value)));

// 左列表可手动收起：栏宽即使有上限也仍占窗口比例（最多 45%），想专注读 diff 时可以折起来。
// 只有「换文件」需要它，收起不影响正在读的内容。纯本地展示状态，不落盘。
// 不再按窗口宽度自动开合 —— 窗口最小宽 860，那个阈值永远不成立，等同死代码。
const listOpen = ref(true);
// 当前是第几个文件：左列表收起时，位置感只能从这里来
const selectedIdx = computed(() => sections.value.findIndex((s) => s.file === selectedFile.value));
const selectedNo = computed(() => (selectedIdx.value < 0 ? 0 : selectedIdx.value + 1));

const onWinResize = () => {
  winW.value = window.innerWidth;
};
let resizeStartX = 0;
let resizeStartW = 0;
function startListResize(e: MouseEvent) {
  resizeStartX = e.clientX;
  resizeStartW = listW.value;
  document.body.style.cursor = "col-resize";
  window.addEventListener("mousemove", onListResize);
  window.addEventListener("mouseup", endListResize);
}
function onListResize(e: MouseEvent) {
  listW.value = Math.min(maxListW.value, Math.max(160, resizeStartW + e.clientX - resizeStartX));
}
function endListResize() {
  window.removeEventListener("mousemove", onListResize);
  window.removeEventListener("mouseup", endListResize);
  document.body.style.cursor = "";
  localStorage.setItem("gz.diffListW", String(listW.value));
}
onMounted(() => {
  window.addEventListener("resize", onWinResize);
  window.addEventListener("keydown", onFindKey);
});
onUnmounted(() => {
  window.removeEventListener("mousemove", onListResize);
  window.removeEventListener("mouseup", endListResize);
  window.removeEventListener("resize", onWinResize);
  window.removeEventListener("keydown", onFindKey);
});
</script>

<template>
  <!-- 固定高度，避免加载前后高度跳动 -->
  <!-- top-8 而不是 inset-0：标题栏(TitleBar)是常驻 z-[90]，全屏 surface h-full 会顶到 y=0 被它盖掉 32px 头部；
       浮层从标题栏下方开始（标题栏本来就在遮罩之上，视觉无变化）。其余弹窗都是居中盒子，
       最高点离窗口顶 ≥52px（minHeight 520），不需要同样处理。 -->
  <div
    v-trap
    ref="rootEl"
    class="fixed inset-x-0 top-8 bottom-0 z-20 flex items-center justify-center bg-scrim"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dlg-diff-title"
    @click.self="emit('close')"
  >
    <!-- 尺寸走 :class 而不是叠一个 class：rounded-lg 与 h/w 必须整组切换，
         否则两个 rounded 会同时留在 class 上、由产物 CSS 顺序决定谁赢 -->
    <div
      class="pop-in surface flex flex-col"
      :class="fullscreen ? 'h-full w-full' : 'dialog-shell h-[80vh] w-[80vw] rounded-lg'"
    >
      <header class="flex shrink-0 items-start gap-2 border-b border-border px-3 py-2">
        <!-- 标题两行：第一行标题 / 路径（超长截断，完整值走 title），第二行是身份与位置。
             收起左列表、标题被截断时，「看的是哪个文件、第几个 / 共几个」仍读得到 -->
        <div class="min-w-0 flex-1">
          <div
            id="dlg-diff-title"
            class="truncate font-medium"
            :title="commit ? commit.subject : file?.path"
          >
            {{ commit ? commit.subject : file?.path }}
          </div>
          <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span class="shrink-0">
              {{ commit ? `${commit.author} · ${relDateText(commit.date)}` : file?.cached ? t("diff.title.cached") : t("diff.title.worktree") }}
            </span>
            <template v-if="sections.length">
              <span aria-hidden="true">·</span>
              <span class="shrink-0">{{ t("diff.filePosition", { no: selectedNo, total: sections.length }) }}</span>
            </template>
            <Badge v-if="file?.conflict" variant="warning">{{ t("diff.badge.conflict") }}</Badge>
          </div>
        </div>
        <span class="flex shrink-0 items-center gap-0.5">
          <!-- 收起左列表：栏宽上限仍会吃掉近半数窗口宽，折行后的 diff 很难读 -->
          <Tooltip v-if="sections.length > 1" :text="listOpen ? t('diff.list.collapse') : t('diff.list.expand')">
            <Button
              variant="quiet"
              size="icon"
              class="h-6 w-6"
              :aria-label="listOpen ? t('diff.list.collapse') : t('diff.list.expand')"
              :aria-pressed="listOpen"
              @click="listOpen = !listOpen"
            >
              <PanelLeftClose v-if="listOpen" class="size-3.5" />
              <PanelLeftOpen v-else class="size-3.5" />
            </Button>
          </Tooltip>
          <!-- 搜索 / 全屏 / 关闭 三个按钮与 FileHistoryModal 共用一份实现 -->
          <DiffDialogActions
            :search-open="searchOpen"
            :fullscreen="fullscreen"
            @toggle-search="toggleSearch"
            @toggle-fullscreen="fullscreen = !fullscreen"
            @close="emit('close')"
          >
            <!-- 逐行暂存：点行选中，Shift 连选；只在可暂存的工作区 diff 上出现 -->
            <Tooltip
              v-if="isWorktreeDiff && hunkPreview?.stageable && !loading && !err"
              :text="lineMode ? t('diff.lineMode.exit') : t('diff.lineMode.enterTooltip')"
            >
              <Button
                variant="quiet"
                size="icon"
                class="h-6 w-6"
                :aria-label="lineMode ? t('diff.lineMode.exit') : t('diff.lineMode.enterAria')"
                :aria-pressed="lineMode"
                @click="toggleLineMode"
              >
                <ListChecks class="size-3.5" :class="lineMode && 'text-primary'" />
              </Button>
            </Tooltip>
            <!-- 视图切换：只有一个文件时没有层级可省，按钮就不出现。
                 图标画的是「切过去会变成什么」，不是当前是什么 -->
            <Tooltip v-if="sections.length > 1" :text="flatView ? t('diff.view.tree') : t('diff.view.flat')">
              <Button
                variant="quiet"
                size="icon"
                class="h-6 w-6"
                :aria-label="flatView ? t('diff.view.tree') : t('diff.view.flat')"
                @click="toggleChangeView"
              >
                <ListTree v-if="flatView" class="size-3.5" />
                <List v-else class="size-3.5" />
              </Button>
            </Tooltip>
            <template #before-close>
              <Tooltip :text="savedPatchTip ? t('diff.export.done') : t('diff.export.tooltip')">
                <Button variant="quiet" size="icon" class="h-6 w-6" :aria-label="t('diff.export.aria')" @click="exportPatch">
                  <FileDown class="size-3.5" />
                </Button>
              </Tooltip>
              <Tooltip v-if="settings.aiEnabled === 'on'" :text="t('diff.ai.explainTooltip')">
                <Button
                  variant="quiet"
                  size="sm"
                  class="h-6 gap-1 px-2 text-xs whitespace-nowrap text-muted-foreground hover:text-foreground"
                  :aria-label="t('diff.ai.explainAria')"
                  :disabled="explainBusy"
                  @click="explain"
                >
                  <Spinner v-if="explainBusy" :size="12" />
                  <Bot v-else class="size-3.5 text-primary" />
                {{ t("diff.ai.explain") }}
                </Button>
              </Tooltip>
              <span class="mx-0.5 h-4 w-px shrink-0 bg-border" />
            </template>
          </DiffDialogActions>
        </span>
      </header>

      <!-- 搜索栏：常驻会白占 36px 高，所以由 header 的按钮或 Ctrl+F 开关 -->
      <DiffSearchBar
        v-if="searchOpen"
        v-model:q="q"
        :count="count"
        :cur="cur"
        @go="goTo"
        @close="closeSearch"
      />

      <!-- 逐块暂存的就地反馈：过期时可直接重取预览，避免用户只能关窗重开 -->
      <div
        v-if="stageNote"
        class="flex shrink-0 items-start gap-2 border-b border-border px-3 py-1.5 text-xs"
        :class="stageNote.kind === 'err' ? 'text-destructive' : 'text-muted-foreground'"
        role="status"
        aria-live="polite"
      >
        <span class="min-w-0 flex-1 leading-relaxed">{{ stageNote.text }}</span>
        <Button
          v-if="stageNote.kind === 'err' && isWorktreeDiff"
          variant="ghost"
          size="sm"
          class="h-5 shrink-0 px-1.5 text-xs"
          @click="refreshPreview"
        >
          {{ t("diff.preview.refresh") }}
        </Button>
      </div>

        <!-- 双栏：左文件列表 / 右选中文件的 diff（参考 FileHistoryModal 布局） -->
        <div class="flex min-h-0 flex-1">
        <aside
          v-if="listOpen && sections.length > 1"
          class="shrink-0 overflow-y-auto border-r border-border"
          :style="{ width: listWShown + 'px' }"
        >
          <ul>
            <template v-for="row in viewRows" :key="row.key">
              <!-- 目录行：点整行展开/收起（与变更列表同一套交互） -->
              <li
                v-if="row.kind === 'dir'"
                class="flex cursor-pointer items-center gap-1 border-b border-border-soft py-2 pr-3 text-xs whitespace-nowrap transition-colors duration-fast select-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:-outline-offset-1"
                :style="{ paddingLeft: 12 + row.depth * 12 + 'px' }"
                tabindex="0"
                role="button"
                :aria-expanded="!row.collapsed"
                @click="toggleDir(row.key)"
                @keydown.enter.prevent="toggleDir(row.key)"
                @keydown.space.prevent="toggleDir(row.key)"
              >
                <ChevronDown
                  class="size-3 shrink-0 text-muted-foreground transition-transform duration-fast"
                  :class="row.collapsed && '-rotate-90'"
                />
                <Folder class="size-3 shrink-0 text-muted-foreground" />
                <span class="truncate text-muted-foreground" :title="row.path">{{ row.label }}</span>
                <!-- 收起时才报数量：展开着就能看见里面有几个，再报一遍是噪音 -->
                <span v-if="row.collapsed" class="shrink-0 text-2xs text-muted-foreground">{{
                  row.count
                }}</span>
              </li>
              <!-- 文件行：位置已经表达了目录，树模式只显示文件名（完整路径在 tooltip 里）；
                   平铺模式 label 就是完整路径 -->
              <li
                v-if="row.kind === 'file'"
                class="cursor-pointer border-b border-border-soft py-2 pr-3 transition-colors duration-fast"
                :class="selectedFile === row.item.file ? 'bg-row-selected' : 'hover:bg-hover'"
                :style="{ paddingLeft: 12 + row.depth * 12 + 'px' }"
                :title="row.item.file"
                @click="pickFile(row.item.file)"
              >
                <div class="truncate text-xs font-medium">{{ row.label }}</div>
                <div
                  class="mt-0.5 flex items-center gap-2 text-xs"
                  :class="selectedFile === row.item.file ? 'text-foreground' : 'text-muted-foreground'"
                >
                  <span class="tabular-nums">{{ t("diff.lines", { count: row.item.lines.length }) }}</span>
                  <span
                    v-if="q.trim() && hitsOfFile(row.item.file)"
                    class="shrink-0 rounded-xs bg-primary-soft px-1 text-2xs text-foreground tabular-nums"
                    >{{ t("diff.hits", { count: hitsOfFile(row.item.file) }) }}</span
                  >
                </div>
              </li>
            </template>
          </ul>
        </aside>
        <!-- 文件列表拖宽把手 -->
        <div v-if="listOpen && sections.length > 1" class="w-1 shrink-0 cursor-col-resize transition-colors duration-fast hover:bg-primary/40" @mousedown="startListResize" />
        <div ref="diffScroll" tabindex="-1" class="min-w-0 flex-1 select-text overflow-auto p-3 font-mono text-xs leading-5 focus:outline-none">
          <Spinner v-if="loading" :label="t('common.loading')" />
          <div v-else-if="err" class="text-destructive">{{ err }}</div>
          <div v-else-if="!sections.length" class="text-muted-foreground">
            {{ isWorktreeDiff ? t("diff.empty.worktree") : t("diff.empty.none") }}
          </div>
          <template v-else>
            <div
              class="mb-2 truncate rounded-md bg-muted/60 px-2 py-1 font-mono text-xs text-muted-foreground"
              :title="selectedFile"
            >
              {{ selectedFile }}
            </div>
            <pre
              class="whitespace-pre-wrap font-mono text-xs leading-5 [overflow-wrap:anywhere]"
            ><span
              v-for="(l, li) in curLines"
              :key="li"
              :class="[
                l.cls,
                lineChecked(li) ? 'ring-1 ring-inset ring-primary/50' : '',
                lineMode && selectableAt(li) ? 'cursor-pointer' : '',
              ]"
              class="flex"
              :title="tipFor(l)"
              @click="lineMode && toggleStageRow(li, $event.shiftKey)"
            ><span v-if="lineMode" class="flex w-5 shrink-0 items-center justify-center select-none"><button
              v-if="selectableAt(li)"
              type="button"
              role="checkbox"
              :aria-checked="lineChecked(li)"
              :aria-label="(l.text.startsWith('+') ? t('diff.line.selectAdd') : t('diff.line.selectDelete')) + ' ' + (l.newLine ?? l.oldLine ?? '')"
              class="flex size-4 items-center justify-center rounded-xs border text-[10px] leading-none focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1"
              :class="lineChecked(li) ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-transparent hover:border-primary/60'"
              @click.stop="toggleStageRow(li, $event.shiftKey)"
            >✓</button><span v-else class="size-4" /></span><span class="w-10 shrink-0 select-none pr-1.5 text-right tabular-nums opacity-45">{{ l.oldLine ?? "" }}</span><span class="w-10 shrink-0 select-none pr-2 text-right tabular-nums opacity-45">{{ l.newLine ?? "" }}</span><span class="min-w-0 flex-1" :data-hit="hitRow === li ? '1' : undefined"><DiffLineText
              :segs="segsFor(li)"
              :current="cur"
              :text="l.text"
            /></span><template v-if="lineMode && hunkOrdinal(li) !== undefined"><button
              type="button"
              class="ml-2 shrink-0 rounded-xs border border-border px-1.5 py-0.5 text-2xs text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary/60"
              @click.stop="hunkSelectAll(li, true)"
            >{{ t("diff.hunk.selectAll") }}</button><button
              type="button"
              class="shrink-0 rounded-xs border border-border px-1.5 py-0.5 text-2xs text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary/60"
              @click.stop="hunkSelectAll(li, false)"
            >{{ t("diff.hunk.clear") }}</button></template><Button
              v-if="hunkOrdinal(li) !== undefined"
              variant="ghost"
              size="icon"
              class="ml-2 size-5 shrink-0 text-foreground"
              :disabled="stageBusy !== null"
              :aria-label="hunkLabel(li)"
              :title="t('diff.hunk.stageOnly')"
              @click.stop="stageHunkAt(li)"
            ><Spinner v-if="stageBusy === hunkOrdinal(li)" :size="12" /><Plus v-else class="size-3.5" /></Button></span></pre>
          </template>
        </div>
      </div>

      <!-- 逐行暂存操作条：只在模式内出现，选中变化不改变高度 -->
      <div
        v-if="lineMode"
        class="flex h-9 shrink-0 items-center gap-2 border-t border-border px-3 text-xs"
      >
        <span class="text-muted-foreground">
          {{ t("diff.line.selectedPrefix") }} <span class="text-foreground tabular-nums">{{ lineSummary.total }}</span> {{ t("diff.line.selectedSuffix", { count: lineSummary.total }) }}
        </span>
        <span class="text-muted-foreground tabular-nums" aria-hidden="true">
          +{{ lineSummary.adds }} / −{{ lineSummary.dels }}
        </span>
        <span class="flex-1" />
        <Button
          variant="ghost"
          size="sm"
          class="h-6 whitespace-nowrap px-2 text-xs"
          :disabled="lineBusy || !lineSummary.total"
          @click="lineSel = emptyState()"
        >
          {{ t("diff.line.clearSelection") }}
        </Button>
        <Button variant="ghost" size="sm" class="h-6 whitespace-nowrap px-2 text-xs" :disabled="lineBusy" @click="toggleLineMode">
          {{ t("diff.line.exit") }}
        </Button>
        <Button
          size="sm"
          class="h-6 gap-1 whitespace-nowrap px-2 text-xs"
          :disabled="lineBusy || stageBusy !== null || !lineSummary.total"
          @click="stageSelectedLines"
        >
          <Spinner v-if="lineBusy" :size="12" />
          <Plus v-else class="size-3" />
          {{ t("diff.line.stageSelected") }}
        </Button>
      </div>

      <!-- AI 解释面板 -->
      <div
        v-if="explainBusy || explainErr || explainText"
        class="max-h-[35%] shrink-0 overflow-y-auto border-t border-border px-3 py-2"
      >
        <div class="mb-1 flex items-center gap-2">
          <span class="text-xs tracking-wide text-muted-foreground">{{ t("diff.ai.panelTitle") }}</span>
          <Button variant="ghost" size="sm" class="h-5 whitespace-nowrap px-1.5 text-xs" :disabled="!explainText" @click="saveExplainToFile">
            <FileDown class="size-3" />{{ savedTip ? t("diff.ai.saved") : t("diff.ai.saveToFile") }}
          </Button>
          <span class="flex-1" />
        </div>
        <Spinner v-if="explainBusy" :label="t('diff.ai.analyzing')" />
        <div v-else-if="explainErr" class="text-xs text-destructive">{{ explainErr }}</div>
        <Md v-else :source="explainText" class="text-xs" />
      </div>
    </div>
  </div>
</template>
