<script setup lang="ts">
// 文件变更历史双栏弹窗：左侧该文件的提交列表，右侧选中提交中此文件的 diff
import { ref, computed, onMounted, onUnmounted } from "vue";
import { X, Bot, PanelLeftClose, PanelLeftOpen, History } from "@lucide/vue";
import * as api from "../gitApi";
import type { LogEntry } from "../gitApi";
import { patchLines } from "../lib/patch";
import { useDiffSearch } from "../composables/useDiffSearch";
import { humanizeMsg } from "../lib/errors";
import { relDateText } from "../lib/relDate";
import {
  AI_PROMPTS,
  aiComplete,
  aiCacheRead,
  aiCacheWrite,
  clipForAI,
  isAbortError,
} from "../ai";
import { settings } from "../settings";
import { t } from "@/i18n";
import { Button, Spinner, Tooltip } from "@/components/ui";
import DiffSearchBar from "./DiffSearchBar.vue";
import DiffDialogActions from "./DiffDialogActions.vue";
import DiffLineText from "./DiffLineText.vue";

const props = defineProps<{ repo: string; path: string }>();
const emit = defineEmits<{
  close: [];
  fileBlame: [p: { path: string; rev: string | null }];
}>();

const loading = ref(true);
const err = ref("");
const commits = ref<LogEntry[]>([]);
const selected = ref("");

const diffLoading = ref(false);
const diffErr = ref("");
const diffText = ref("");

// 全屏：h/w/rounded 必须整组切换 —— 静态 class 与动态 :class 同时给这两组值的话，
// 两套都会留在 class 上，谁生效由产物 CSS 顺序决定（不是先写的赢）。
const fullscreen = ref(false);

// ---- 辅助列表（左栏提交名单）可收起 ----
// 左栏固定 256px 会占掉窗口宽度，而这份名单只是「换提交」的入口，
// 收起来不影响当前提交的阅读。纯本地展示状态，不落盘、不影响任何请求。
// 不按窗口宽度自动开合：窗口最小宽 860，任何小于它的阈值都不会成立（等同死代码），
// 收起与否完全交给自己点。
const listOpen = ref(true);

// diff 内搜索（单段：整份 diff 就是一个 section）
const rootEl = ref<HTMLElement | null>(null);
// 模板与搜索共用同一份解析结果，避免一次渲染里解析两遍 patch
const lines = computed(() => patchLines(diffText.value));
const { searchOpen, q, cur, count, hitRow, segsFor, goTo, toggleSearch, closeSearch } = useDiffSearch({
  sections: computed(() => [{ file: props.path, lines: lines.value }]),
  activeSection: computed(() => 0),
  root: rootEl,
  focusBackSelector: "[data-search-toggle]",
});

function onWinKeydown(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "f") return;
  // 可能同时开着别的 diff 弹窗：焦点不在本弹窗里就别抢。
  // 但焦点在 body 不算「别处在用」—— 点过 diff 文本之后焦点会落回 body，
  // 把它当成占用会让 Ctrl+F 静默失效（本组件挂载期间，它自己就是打开着的那个弹窗）。
  const act = document.activeElement as HTMLElement | null;
  if (act && act !== document.body && rootEl.value && !rootEl.value.contains(act)) return;
  e.preventDefault();
  toggleSearch();
}
onMounted(() => window.addEventListener("keydown", onWinKeydown));
onUnmounted(() => window.removeEventListener("keydown", onWinKeydown));

onMounted(async () => {
  try {
    // --follow：追踪重命名前的历史
    commits.value = await api.log(props.repo, 0, false, props.path);
    if (commits.value.length) await select(commits.value[0].hash);
  } catch (e) {
    err.value = humanizeMsg(e);
  } finally {
    loading.value = false;
  }
});

// 行 hover 提示：选中提交的改动人信息
const selectedMeta = computed(() => {
  const c = commits.value.find((x) => x.hash === selected.value);
  return c ? t("diff.history.commitMeta", { author: c.author, date: relDateText(c.date), hash: c.hash.slice(0, 8) }) : "";
});

// 当前是第几个提交 / 一共几个：收起左栏之后，「现在看的是哪一条、还有没有下一条」
// 仍然从头部读得到，不必为了确认位置把名单再展开
const selectedNo = computed(() => {
  const i = commits.value.findIndex((x) => x.hash === selected.value);
  return i < 0 ? 0 : i + 1;
});

async function select(hash: string) {
  if (selected.value === hash) return;
  selected.value = hash;
  diffLoading.value = true;
  diffErr.value = "";
  diffText.value = "";
  try {
    diffText.value = await api.showFile(props.repo, hash, props.path);
  } catch (e) {
    diffErr.value = humanizeMsg(e);
  } finally {
    diffLoading.value = false;
  }
}

// ---- AI 解读演进：这个文件为什么长成现在这样 ----
const evoId = computed(() => `${props.repo}::${props.path}`);
const evoOpen = ref(false);
const evoBusy = ref(false);
const evoErr = ref("");
const evoText = ref("");
onMounted(() => {
  const saved = aiCacheRead("evolve", evoId.value);
  if (saved !== undefined) {
    evoText.value = saved;
    evoOpen.value = true;
  }
});

/**
 * 挑有代表性的几次改动：首尾 + 均匀取样，最多 5 次。
 * 全量 diff 塞不进上下文，而只看最近几条又讲不清「为什么长成这样」——
 * 这份文件最早那次改动（创建）往往才是理解现状的钥匙。
 */
function pickEvoCommits(list: LogEntry[], n = 5): LogEntry[] {
  if (list.length <= n) return [...list];
  const idx = new Set<number>([0, list.length - 1]);
  if (n > 2) idx.add(1);
  const rest = n - idx.size;
  for (let k = 1; k <= rest; k++) {
    idx.add(Math.round(((list.length - 1) * k) / (rest + 1)));
  }
  return [...idx].sort((a, b) => a - b).map((i) => list[i]);
}

async function aiEvolution() {
  if (evoBusy.value || !commits.value.length) return;
  evoOpen.value = true;
  if (settings.aiEnabled !== "on") {
    evoErr.value = t("diff.ai.disabled");
    return;
  }
  evoBusy.value = true;
  evoErr.value = "";
  evoText.value = "";
  const repo = props.repo;
  const path = props.path;
  try {
    const timeline = commits.value
      .slice(0, 40)
      .map((c) => `${c.hash.slice(0, 7)} ${c.date} ${c.author} ${c.subject}`)
      .join("\n");
    // 取 diff 时按时间正序（旧→新），模型的「演进」叙述才不会倒着讲
    const picks = [...pickEvoCommits(commits.value)].reverse();
    const parts: string[] = [];
    for (const c of picks) {
      try {
        const d = await api.showFile(repo, c.hash, path);
        if (d.trim()) {
          parts.push(
            AI_PROMPTS.fileEvolution.entry(
              c.hash.slice(0, 7),
              c.date,
              c.subject,
              clipForAI(d, 1800),
            ),
          );
        }
      } catch {
        // 单个提交取不到 diff 不影响整体（例如改名前的路径差异）
      }
    }
    const user = AI_PROMPTS.fileEvolution.user(
      path,
      commits.value.length,
      timeline,
      parts.join("\n\n"),
    );
    const text = await aiComplete(AI_PROMPTS.fileEvolution.system, clipForAI(user));
    if (props.repo !== repo || props.path !== path) return;
    evoText.value = text;
    aiCacheWrite("evolve", evoId.value, text);
  } catch (e) {
    if (isAbortError(e)) return;
    evoErr.value = humanizeMsg(e);
  } finally {
    evoBusy.value = false;
  }
}

function closeEvo() {
  evoOpen.value = false;
  evoText.value = "";
  evoErr.value = "";
}
</script>

<template>
  <div
    ref="rootEl"
    v-trap
    class="fixed inset-x-0 top-8 bottom-0 z-30 flex items-center justify-center bg-scrim"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dlg-file-history-title"
    @click.self="emit('close')"
  >
    <!-- dialog-shell 只在非全屏套用：它的 max-height 按屏幕算，套进 h-full 会把全屏顶掉 -->
    <div
      class="pop-in surface flex flex-col overflow-hidden"
      :class="fullscreen ? 'h-full w-full' : 'dialog-shell h-[80vh] w-[85vw] rounded-lg'"
    >
      <header class="flex shrink-0 items-start gap-2 border-b border-border px-4 py-2.5">
        <!-- 标题两行：第一行路径（超长截断，完整值走 title），第二行是文件身份与总数。
             这样收起左栏、标题被截断时，「这是哪个文件、一共几个提交」依然读得到 -->
        <div class="min-w-0 flex-1">
          <div id="dlg-file-history-title" class="truncate font-medium" :title="path">{{ path }}</div>
          <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground tabular-nums">
            <span class="shrink-0">{{ t("diff.history.title") }}</span>
            <span aria-hidden="true">·</span>
            <span class="shrink-0">{{ t("diff.history.commitCount", { count: commits.length }) }}</span>
            <template v-if="selected">
              <span aria-hidden="true">·</span>
              <span class="shrink-0">{{ t("diff.history.position", { no: selectedNo, total: commits.length }) }}</span>
            </template>
          </div>
        </div>
        <span class="flex shrink-0 items-center gap-0.5">
          <Tooltip :text="listOpen ? t('diff.history.listCollapse') : t('diff.history.listExpand')">
            <Button
              variant="quiet"
              size="icon"
              class="h-6 w-6"
              :aria-label="listOpen ? t('diff.history.listCollapse') : t('diff.history.listExpand')"
              :aria-pressed="listOpen"
              :disabled="!commits.length"
              @click="listOpen = !listOpen"
            >
              <PanelLeftClose v-if="listOpen" class="size-3.5" />
              <PanelLeftOpen v-else class="size-3.5" />
            </Button>
          </Tooltip>
          <!-- 搜索 / 全屏 / 关闭 三个按钮与 DiffViewer 共用一份实现 -->
          <DiffDialogActions
            :search-open="searchOpen"
            :fullscreen="fullscreen"
            @toggle-search="toggleSearch"
            @toggle-fullscreen="fullscreen = !fullscreen"
            @close="emit('close')"
          >
            <template #before-search>
              <Tooltip :text="t('diff.history.blameTooltip')">
                <Button
                  variant="quiet"
                  size="icon"
                  class="h-6 w-6"
                  :aria-label="t('diff.history.blameAria')"
                  :disabled="!selected"
                  @click="emit('fileBlame', { path, rev: selected || null })"
                >
                  <History class="size-3.5" />
                </Button>
              </Tooltip>
              <Tooltip :text="t('diff.history.aiTooltip')">
                <Button
                  variant="quiet"
                  size="icon"
                  class="h-6 w-6"
                  :aria-label="t('diff.history.aiAria')"
                  :disabled="!commits.length"
                  @click="aiEvolution"
                >
                  <Bot v-if="!evoBusy" class="size-3.5" :class="evoText ? 'text-primary' : ''" />
                  <Spinner v-else :size="14" :aria-label="t('diff.history.aiBusyAria')" />
                </Button>
              </Tooltip>
            </template>
          </DiffDialogActions>
        </span>
      </header>

      <!-- diff 内搜索：回车下一个、Shift+回车上一个、Esc 只关搜索栏（stop 掉，别连带关掉弹窗） -->
      <DiffSearchBar
        v-if="searchOpen"
        v-model:q="q"
        :count="count"
        :cur="cur"
        @go="goTo"
        @close="closeSearch"
      />

      <!-- AI 演进解读：与 diff 主区并列的一条可收起面板 -->
      <div
        v-if="evoOpen"
        class="max-h-[45%] shrink-0 overflow-auto border-b border-border bg-muted/25 px-4 py-2.5"
      >
        <div class="mb-1 flex items-center gap-2">
          <Bot class="size-3.5 shrink-0 text-primary" />
          <span class="text-xs font-medium">{{ t("diff.history.aiPanel") }}</span>
          <span class="flex-1" />
          <Button variant="quiet" size="icon" class="h-6 w-6" :aria-label="t('diff.history.aiCollapse')" @click="closeEvo">
            <X class="size-3.5" />
          </Button>
        </div>
        <Spinner v-if="evoBusy" :label="t('diff.history.aiLoading')" />
        <div v-else-if="evoErr" class="text-xs text-destructive">{{ evoErr }}</div>
        <div v-else-if="evoText" class="select-text whitespace-pre-wrap text-xs leading-relaxed">{{ evoText }}</div>
      </div>

      <div class="flex min-h-0 flex-1">
        <!-- 左：提交列表（默认展开，可手动收起；仅影响展示） -->
        <aside v-if="listOpen" class="w-64 shrink-0 overflow-y-auto border-r border-border">
          <Spinner v-if="loading" class="m-3" :label="t('common.loading')" />
          <div v-else-if="err" class="m-3 text-xs text-destructive">{{ err }}</div>
          <div v-else-if="!commits.length" class="m-3 text-xs text-muted-foreground">
            {{ t("diff.history.empty") }}
          </div>
          <ul v-else>
            <li
              v-for="c in commits"
              :key="c.hash"
              :class="[
                'cursor-pointer border-b border-border-soft px-3 py-2 transition-colors duration-fast hover:bg-hover',
                selected === c.hash && 'bg-row-selected',
              ]"
              @click="select(c.hash)"
            >
              <div class="truncate text-xs font-medium" :title="c.subject">{{ c.subject }}</div>
              <div
                class="mt-0.5 text-xs tabular-nums"
                :class="selected === c.hash ? 'text-foreground' : 'text-muted-foreground'"
              >
                <span class="font-mono">{{ c.hash.slice(0, 8) }}</span> · {{ c.author }} · {{ relDateText(c.date) }}
              </div>
            </li>
          </ul>
        </aside>

        <!-- 右：该提交中此文件的 diff（正文优先，占满剩余空间并自己滚动） -->
        <div class="min-w-0 flex-1 select-text overflow-auto p-3 font-mono text-xs leading-5">
          <Spinner v-if="loading || diffLoading" :label="t('common.loading')" />
          <div v-else-if="err || diffErr" class="font-sans text-destructive">{{ err || diffErr }}</div>
          <pre v-else-if="diffText" class="whitespace-pre-wrap [overflow-wrap:anywhere]"><span
            v-for="(l, li) in lines"
            :key="li"
            :class="l.cls"
            class="block"
            :title="selectedMeta"
            :data-hit="hitRow === li ? '1' : undefined"
          ><DiffLineText :segs="segsFor(li)" :current="cur" :text="l.text" /></span></pre>
          <div v-else class="font-sans text-muted-foreground">
            <template v-if="!commits.length">{{ t("diff.history.empty") }}</template>
            <template v-else-if="!selected">{{ t("diff.history.pickCommit") }}</template>
            <template v-else>{{ t("diff.history.noChanges") }}</template>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
