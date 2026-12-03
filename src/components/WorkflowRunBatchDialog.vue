<script setup lang="ts">
// 多仓库批次进度：一行一个仓库，展开看步骤。
// 执行期允许关掉弹窗（批次可能跑很久），状态留在 useWorkflowRun 的 wfBatch 里继续更新 ——
// 关窗必须走 closeWfBatch()，它在 busy 期间只收起、不置空。
//
// 布局分工：标题与总体计数固定，仓库列表单独滚动（长名单不会把动作挤出框外），
// 底部动作区固定并常驻「可以关窗、流程继续跑」的说明。
import { computed, ref, watch } from "vue";
import { Check, ChevronDown, Minus, FolderGit2, Workflow as WorkflowIcon, X } from "@lucide/vue";
import { describeStep } from "../workflow";
import type { Workflow } from "../workflow";
import { Button, Spinner } from "@/components/ui";
import { t } from "@/i18n";

interface StepView {
  state: "pending" | "running" | "done" | "skip" | "fail";
  note: string;
}

interface RowView {
  path: string;
  name: string;
  /** null = 还没取（游离 HEAD 的仓库取到的就是空串，不能用空串当哨兵） */
  startBranch: string | null;
  state: "pending" | "running" | "done" | "fail" | "skipped";
  states: StepView[];
  error: string;
  failIndex: number;
}

// 与 composables/useWorkflowRun.ts 的 wfBatch 结构一一对应
interface BatchView {
  wf: Workflow;
  rows: RowView[];
  stopOnFail: boolean;
  cur: number;
  done: boolean;
}

const props = defineProps<{ batch: BatchView | null; open: boolean; busy: boolean; repo: string }>();
const emit = defineEmits<{
  close: [];
  retry: [index: number];
  resume: [];
  switchTo: [path: string];
}>();

const expanded = ref<string[]>([]);
function toggle(path: string) {
  expanded.value = expanded.value.includes(path)
    ? expanded.value.filter((p) => p !== path)
    : [...expanded.value, path];
}
function show(path: string): boolean {
  return expanded.value.includes(path);
}

// 自动展开正在跑的仓库 —— 否则用户只看到一行「进行中」，不知道卡在哪一步。
// 与「换批次重置展开」合并成一个 watch：两个 watch 在同一个 flush 里按注册顺序执行，
// 重置那个注册在后就会把这里刚展开的第一行擦掉（新批次首行永远不展开）
let seenBatch: BatchView | null = null;
watch(
  () => [props.batch, props.batch?.cur ?? -1, props.batch?.rows.length ?? 0] as const,
  () => {
    const b = props.batch;
    if (b !== seenBatch) {
      seenBatch = b;
      expanded.value = [];
    }
    const row = b && b.cur >= 0 ? b.rows[b.cur] : null;
    if (row && !expanded.value.includes(row.path)) expanded.value = [...expanded.value, row.path];
  },
  { immediate: true },
);

const counts = computed(() => {
  const rows = props.batch?.rows ?? [];
  return {
    total: rows.length,
    done: rows.filter((r) => r.state === "done").length,
    fail: rows.filter((r) => r.state === "fail").length,
    skipped: rows.filter((r) => r.state === "skipped").length,
  };
});

const STATE_TEXT = computed<Record<RowView["state"], string>>(() => ({
  pending: t("workflow.batch.state.pending"),
  running: t("workflow.batch.state.running"),
  done: t("workflow.batch.state.done"),
  fail: t("workflow.batch.state.fail"),
  skipped: t("workflow.batch.state.skipped"),
}));

const repoCountText = computed(() => t("workflow.batch.repoCount", { count: counts.value.total }));

/** 进度摘要：执行中报已完成数，结束时报成功/失败/跳过。拼在同一个 p 里，保持原有排版 */
const progressText = computed(() => {
  const c = counts.value;
  if (!props.batch?.done) {
    return (
      t("workflow.batch.progress", { done: c.done, total: c.total }) +
      (c.fail ? t("workflow.batch.failedSuffix", { count: c.fail }) : "")
    );
  }
  let text = t("workflow.batch.allDone", { count: c.done });
  if (c.fail) text += t("workflow.batch.failedSuffix", { count: c.fail });
  if (c.skipped) text += t("workflow.batch.skippedSuffix", { count: c.skipped });
  return text;
});

function stepDone(r: RowView): string {
  const total = r.states.length;
  const done = r.states.filter((s) => s.state === "done" || s.state === "skip").length;
  return `${done}/${total}`;
}
</script>

<template>
  <Transition name="dlg">
  <div
    v-if="batch && open"
    v-trap
    class="fixed inset-0 z-30 grid place-items-center bg-scrim"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dlg-wf-batch-title"
    @click.self="emit('close')"
  >
    <div class="dialog-shell w-dlg-lg surface rounded-lg pop-in">
      <header class="dialog-header">
        <div class="flex items-center gap-2">
          <WorkflowIcon class="size-4 shrink-0 text-primary" aria-hidden="true" />
          <div id="dlg-wf-batch-title" class="dialog-title min-w-0 flex-1 truncate" :title="batch.wf.name">
            {{ batch.wf.name }}
          </div>
          <span class="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
            {{ repoCountText }}
          </span>
        </div>
        <p class="mt-1 text-xs text-muted-foreground tabular-nums">
          {{ progressText }}
          <span v-if="batch.stopOnFail" class="ml-1">{{ t("workflow.batch.stopOnFailHint") }}</span>
        </p>
      </header>

      <div class="dialog-body">
        <ul class="space-y-1.5 text-base">
          <li v-for="(r, i) in batch.rows" :key="r.path" class="rounded-md border border-border-soft">
            <!-- 窄窗（浮层被压在 100vw-32px 以内）时按钮组换到下一行，仓库名始终留得住宽度 -->
            <div class="flex flex-wrap items-start gap-2 px-2 py-1.5">
              <span class="flex w-4 shrink-0 justify-center pt-0.5">
                <Spinner v-if="r.state === 'running'" :size="13" />
                <Check v-else-if="r.state === 'done'" class="size-3.5 text-[var(--c-add)]" />
                <Minus v-else-if="r.state === 'skipped'" class="size-3.5 text-muted-foreground" />
                <X v-else-if="r.state === 'fail'" class="size-3.5 text-destructive" />
                <span v-else class="size-2 rounded-full border border-border" />
              </span>
              <button
                type="button"
                class="min-w-0 flex-1 basis-40 text-left"
                :aria-expanded="show(r.path)"
                @click="toggle(r.path)"
              >
                <div class="flex items-center gap-1.5">
                  <ChevronDown
                    class="size-3 shrink-0 text-muted-foreground transition-transform duration-110"
                    :class="show(r.path) ? '' : '-rotate-90'"
                  />
                  <span
                    class="min-w-0 flex-1 truncate font-medium"
                    :class="r.path === repo ? 'text-primary' : ''"
                    :title="r.name"
                    >{{ r.name }}</span
                  >
                  <span class="shrink-0 text-xs text-muted-foreground">{{ STATE_TEXT[r.state] }}</span>
                  <span v-if="r.states.length" class="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {{ stepDone(r) }}
                  </span>
                </div>
              </button>
              <!-- 失败原因可能带原始 stderr：限高滚动，不让一行仓库把整张名单撑开。
                   放在按钮外 —— 否则想选中/滚动这段错误文本就会把该仓库折叠掉 -->
              <div
                v-if="r.error"
                class="mb-1 w-full basis-full max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded-xs bg-destructive/5 px-1.5 py-1 font-mono text-xs text-destructive"
                tabindex="0"
              >
                {{ r.error }}
              </div>
              <div class="flex shrink-0 items-center gap-1">
                <!-- 失败与被「失败即停」跳过的行都能补跑；执行中不给（串行必须一次一个） -->
                <Button
                  v-if="(r.state === 'fail' || r.state === 'skipped') && !busy"
                  variant="quiet"
                  size="sm"
                  @click="emit('retry', i)"
                >
                  {{ t("common.retry") }}
                </Button>
                <!-- 切仓库是导航不是写操作：批次跑着的时候最需要跳过去看失败现场 -->
                <Button
                  v-if="r.path !== repo"
                  variant="quiet"
                  size="sm"
                  :title="t('workflow.batch.switchTo', { name: r.name })"
                  @click="emit('switchTo', r.path)"
                >
                  <FolderGit2 class="size-3.5" />
                </Button>
              </div>
            </div>
            <ul v-if="show(r.path)" class="space-y-1 pb-2 pl-8 pr-2 text-sm">
              <li v-for="(s, si) in r.states" :key="si" class="flex items-start gap-2">
                <span class="flex w-3.5 shrink-0 justify-center pt-0.5">
                  <Spinner v-if="s.state === 'running'" :size="11" />
                  <Check v-else-if="s.state === 'done'" class="size-3 text-[var(--c-add)]" />
                  <Minus v-else-if="s.state === 'skip'" class="size-3 text-muted-foreground" />
                  <X v-else-if="s.state === 'fail'" class="size-3 text-destructive" />
                  <span v-else class="size-1.5 rounded-full border border-border" />
                </span>
                <span class="min-w-0 flex-1 break-words" :class="s.state === 'fail' && 'text-destructive'">
                  {{ describeStep(batch.wf.steps[si]!, r.startBranch ?? "") }}
                  <span v-if="s.note" class="text-xs text-muted-foreground">· {{ s.note }}</span>
                </span>
              </li>
            </ul>
          </li>
        </ul>
      </div>

      <footer class="dialog-footer">
        <span class="mr-auto text-xs text-muted-foreground">{{ t("workflow.run.cancelHint") }}</span>
        <!-- 勾了「失败即停」之后剩下的仓库停在 skipped，给一个一次跑完的出口 -->
        <Button v-if="counts.skipped && !busy" variant="secondary" size="sm" class="tabular-nums" @click="emit('resume')">
          {{ t("workflow.batch.resume", { count: counts.skipped }) }}
        </Button>
        <Button variant="secondary" size="sm" @click="emit('close')">{{ t("common.close") }}</Button>
      </footer>
    </div>
  </div>
  </Transition>
</template>
