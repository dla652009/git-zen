<script setup lang="ts">
// 独立 blame 视图：按提交分组显示整文件的逐行归属。
// 只读；大文件先由后端返回 too_large，用户确认后才真正跑 blame。
// 渲染采用「分段加载」而不是虚拟滚动：分组标题让可视窗口的行高不连续，
// 虚拟滚动的 spacer 计算要为每组标题单独补偿，复杂度明显更高；而分段加载
// 只需按行数把首屏限制在 800 行，剩余部分按需追加，主线程不会被上万节点压住。
import { ref, computed, onMounted, watch } from "vue";
import { X, GitCommitHorizontal, ChevronDown } from "@lucide/vue";
import * as api from "../gitApi";
import type { BlameBlock, BlameView } from "../gitApi";
import { humanizeMsg } from "../lib/errors";
import { relFrom } from "../lib/relDate";
import { Button, Spinner, Tooltip } from "@/components/ui";
import { t } from "@/i18n";

const props = defineProps<{ repo: string; path: string; rev?: string | null }>();
const emit = defineEmits<{
  close: [];
  openCommit: [commit: { hash: string; subject: string; author: string; time: number }];
}>();

const view = ref<BlameView | null>(null);
const loading = ref(true);
const err = ref("");
const forceLoading = ref(false);
const shown = ref(800);
const scrollEl = ref<HTMLElement | null>(null);

const PAGE = 800;

async function load(force = false) {
  loading.value = true;
  err.value = "";
  forceLoading.value = force;
  try {
    view.value = await api.blameView(props.repo, props.rev ?? null, props.path, force);
    shown.value = PAGE;
    scrollEl.value?.scrollTo?.({ top: 0 });
  } catch (e) {
    err.value = humanizeMsg(e);
  } finally {
    loading.value = false;
    forceLoading.value = false;
  }
}
onMounted(() => load(false));
// 切到别的仓库后这份 blame 已不属于当前仓库，直接关闭（与 DiffViewer 一致）
watch(() => props.repo, () => emit("close"));

const revLabel = computed(() => (props.rev ? props.rev.slice(0, 8) : t("diff.blame.worktree")));
const totalLines = computed(() => view.value?.total_lines ?? 0);
const blockCount = computed(() => view.value?.blocks.length ?? 0);

function fmtBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

interface VisibleBlock {
  block: BlameBlock;
  lines: { line: number; text: string }[];
  cut: boolean;
}

// 只渲染首屏 pageSize 行；分组标题随组出现，不占行预算
const visibleBlocks = computed<VisibleBlock[]>(() => {
  const blocks = view.value?.blocks ?? [];
  let budget = shown.value;
  const out: VisibleBlock[] = [];
  for (const block of blocks) {
    if (budget <= 0) break;
    const lines = block.lines.slice(0, budget);
    out.push({ block, lines, cut: lines.length < block.lines.length });
    budget -= lines.length;
  }
  return out;
});
const renderedLines = computed(() =>
  visibleBlocks.value.reduce((n, b) => n + b.lines.length, 0),
);
const remaining = computed(() =>
  Math.max(0, (view.value?.blocks.reduce((n, b) => n + b.lines.length, 0) ?? 0) - renderedLines.value),
);
function loadMore() {
  shown.value += PAGE;
}
function openCommit(block: BlameBlock) {
  emit("openCommit", {
    hash: block.hash,
    subject: block.subject,
    author: block.author,
    time: block.time,
  });
}
</script>

<template>
  <div
    v-trap
    class="fixed inset-x-0 top-8 bottom-0 z-40 flex items-center justify-center bg-scrim"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dlg-blame-title"
    @click.self="emit('close')"
  >
    <div class="pop-in surface dialog-shell flex h-[80vh] w-[80vw] flex-col rounded-lg">
      <header class="flex shrink-0 items-start gap-2 border-b border-border px-3 py-2">
        <div class="min-w-0 flex-1">
          <div id="dlg-blame-title" class="truncate font-medium" :title="path">
            {{ t("diff.blame.title", { path }) }}
          </div>
          <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span class="shrink-0">{{ revLabel }}</span>
            <template v-if="view">
              <span aria-hidden="true">·</span>
              <span class="shrink-0">{{ t("diff.blame.lines", { count: totalLines }) }}</span>
              <span aria-hidden="true">·</span>
              <span class="shrink-0">{{ t("diff.blame.blocks", { count: blockCount }) }}</span>
            </template>
          </div>
        </div>
        <Tooltip :text="t('diff.blame.closeTooltip')">
          <Button variant="quiet" size="icon" class="h-6 w-6" :aria-label="t('diff.blame.closeAria')" @click="emit('close')">
            <X class="size-3.5" />
          </Button>
        </Tooltip>
      </header>

      <div ref="scrollEl" class="min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-xs">
        <Spinner v-if="loading" :label="t('diff.blame.loading')" />
        <div v-else-if="err" class="space-y-2">
          <div class="text-destructive">{{ err }}</div>
          <Button variant="ghost" size="sm" class="h-6 px-2 text-xs" @click="load(false)">{{ t("common.retry") }}</Button>
        </div>

        <!-- 大文件先确认：不让一次点击把界面卡住几十秒 -->
        <div v-else-if="view?.too_large" class="max-w-xl space-y-3 py-6">
          <p class="text-foreground">
            {{ t("diff.blame.tooLarge", { lines: totalLines, size: fmtBytes(view.bytes) }) }}
          </p>
          <p class="text-muted-foreground">
            {{ t("diff.blame.tooLargeHint", { page: PAGE }) }}
          </p>
          <Button size="sm" :disabled="forceLoading" @click="load(true)">
            <Spinner v-if="forceLoading" :size="12" />
            {{ t("diff.blame.loadAnyway") }}
          </Button>
        </div>

        <div v-else-if="!view || !blockCount" class="text-muted-foreground">
          {{ t("diff.blame.empty") }}
        </div>

        <template v-else>
          <section v-for="v in visibleBlocks" :key="v.block.hash + ':' + v.block.start">
            <!-- 分组标题：短 hash / 作者 / 相对时间 / 行区间 / 提交标题，右侧直达该提交 -->
            <div
              class="sticky top-0 z-10 flex items-center gap-2 border-y border-border bg-elevated px-2 py-1.5 text-xs first:border-t-0"
            >
              <GitCommitHorizontal class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="shrink-0 font-mono text-muted-foreground">{{ v.block.hash.slice(0, 8) }}</span>
              <span class="max-w-[12em] shrink-0 truncate text-foreground" :title="v.block.author">{{ v.block.author }}</span>
              <span class="shrink-0 text-muted-foreground">{{ relFrom(v.block.time) }}</span>
              <span class="shrink-0 text-muted-foreground tabular-nums">
                {{ v.block.start === v.block.end ? t("diff.blame.rangeSingle", { count: v.block.start }) : t("diff.blame.range", { start: v.block.start, end: v.block.end }) }}
              </span>
              <span class="min-w-0 flex-1 truncate text-muted-foreground" :title="v.block.subject">{{ v.block.subject }}</span>
              <Tooltip :text="t('diff.blame.openDiff')">
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-5 shrink-0 whitespace-nowrap px-1.5 text-xs"
                  :aria-label="t('diff.blame.viewCommitAria', { hash: v.block.hash.slice(0, 8) })"
                  @click="openCommit(v.block)"
                >
                  {{ t("diff.blame.viewCommit") }}
                </Button>
              </Tooltip>
            </div>
            <div
              v-for="l in v.lines"
              :key="l.line"
              class="flex leading-5 hover:bg-hover"
            >
              <span class="w-12 shrink-0 select-none pr-2 text-right text-muted-foreground tabular-nums">{{ l.line }}</span>
              <span class="whitespace-pre">{{ l.text === "" ? " " : l.text }}</span>
            </div>
            <!-- 当前分组被截断时，把「继续加载」放在这一组末尾，读到这里再决定 -->
            <div v-if="v.cut" class="flex justify-center border-b border-border-soft py-2">
              <Button variant="ghost" size="sm" class="h-6 gap-1 whitespace-nowrap px-2 text-xs" @click="loadMore">
                <ChevronDown class="size-3" />{{ t("diff.blame.loadMore", { count: remaining }) }}
              </Button>
            </div>
          </section>
          <div v-if="remaining > 0 && !visibleBlocks.some((b) => b.cut)" class="flex justify-center py-2">
            <Button variant="ghost" size="sm" class="h-6 gap-1 whitespace-nowrap px-2 text-xs" @click="loadMore">
              <ChevronDown class="size-3" />{{ t("diff.blame.loadMore", { count: remaining }) }}
            </Button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
