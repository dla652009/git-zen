<script setup lang="ts">
// 工作流执行确认：步骤预览 + 运行时输入槽（「新建分支」的槽带前缀下拉）。
// 从 App.vue 抽出来的第六批之一：状态与回调都留在 App（wfConfirm / wfInputs / wfPrefixes /
// flowInputsReady / confirmFlow 来自 composables/useWorkflowRun.ts），这里只渲染。
// inputs / prefixes 是模板直接写入的真双向数据（v-model 落在它们的属性上），用 defineModel；
// close / confirm 是动作，emit 回 App 走原来的代码路径。
//
// 布局分四层：范围（多仓库名单）→ 参数（运行时输入槽）→ 步骤（可滚动）→ 注意（风险单独一块），
// 读的人从上到下依次确认「动哪些仓库 / 要填什么 / 具体做什么 / 有什么不可逆的」。
import { computed } from "vue";
import { TriangleAlert, Workflow as WorkflowIcon } from "@lucide/vue";
import { imeGuard } from "../lib/imeGuard";
import { describeStep } from "../workflow";
import type { InputSlot, Workflow } from "../workflow";
import AiBranchNameField from "./AiBranchNameField.vue";
import { Button, Input, Select } from "@/components/ui";
import { t } from "@/i18n";

const props = defineProps<{
  confirm: { wf: Workflow; slots: InputSlot[] } | null;
  ready: boolean;
  busy?: boolean;
  statusBranch?: string;
  prefixOptions: string[];
  slotPlaceholder: (s: InputSlot) => string;
  /** 多仓库入口：要执行的仓库名（空 = 单仓库，行为与以前一致） */
  batchNames?: string[];
}>();

const inputs = defineModel<Record<number, string>>("inputs", { required: true });
const prefixes = defineModel<Record<number, string>>("prefixes", { required: true });
const stopOnFail = defineModel<boolean>("stopOnFail", { default: false });
const emit = defineEmits<{ close: []; confirm: [] }>();

// 删除类步骤不可逆：确认框里提前说一句，别等执行完才发现提交没了
const deletesBranch = computed(() =>
  !!props.confirm?.wf.steps.some(
    (s) => s.kind === "deleteBranch" || s.kind === "deleteRemoteBranch",
  ),
);

// Enter 提交走 keydown + isComposing：Chromium 里确认候选词那次 keyup 的 isComposing 已回 false
const imeConfirm = imeGuard(() => emit("confirm"));

const stepSummary = computed(() =>
  t("workflow.confirm.summary", { count: props.confirm?.wf.steps.length ?? 0 }),
);
const rangeText = computed(() =>
  t("workflow.confirm.rangeDesc", { count: props.batchNames?.length ?? 0 }),
);
const batchNamesText = computed(() => (props.batchNames ?? []).join(t("workflow.sep.list")));
</script>

<template>
  <Transition name="dlg">
  <div
    v-if="confirm"
    v-trap
    class="fixed inset-0 z-40 grid place-items-center bg-scrim"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dlg-wf-confirm-title"
    @click.self="emit('close')"
  >
    <div class="dialog-shell w-dlg-md surface rounded-lg pop-in">
      <header class="dialog-header flex items-start gap-2">
        <WorkflowIcon class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <div id="dlg-wf-confirm-title" class="dialog-title">{{ t("workflow.confirm.title", { name: confirm.wf.name }) }}</div>
          <p class="mt-0.5 text-xs text-muted-foreground tabular-nums">
            {{ stepSummary }}
          </p>
        </div>
      </header>

      <div class="dialog-body space-y-3">
        <!-- 范围：多仓库入口才出现。名单可能很长，单独滚动，不把下面的步骤顶出视野 -->
        <section v-if="batchNames?.length" :aria-label="t('workflow.confirm.scopeLabel')">
          <div class="mb-1 flex flex-wrap items-baseline gap-x-1.5 text-xs">
            <span class="font-semibold text-foreground">{{ t("workflow.confirm.range") }}</span>
            <span class="text-muted-foreground tabular-nums">
              {{ rangeText }}
            </span>
          </div>
          <div class="rounded-md border border-border-soft bg-muted/30 px-3 py-2 text-xs">
            <div class="max-h-24 overflow-y-auto leading-relaxed text-foreground">{{ batchNamesText }}</div>
            <label class="mt-2 flex items-center gap-1.5 text-muted-foreground">
              <input
                id="wf-stop-on-fail"
                v-model="stopOnFail"
                type="checkbox"
                class="size-3.5 shrink-0 accent-[var(--primary)]"
              >
              <span>{{ t("workflow.confirm.stopOnFail") }}</span>
            </label>
            <p class="mt-1.5 text-muted-foreground">{{ t("workflow.confirm.aiPerRepo") }}</p>
          </div>
        </section>

        <!-- 参数：运行时输入槽。窄窗下靠容器查询改纵排（见文件末尾的 scoped 样式） -->
        <section v-if="confirm.slots.length" :aria-label="t('workflow.confirm.paramsLabel')">
          <div class="mb-1 text-xs font-semibold text-foreground">{{ t("workflow.confirm.params") }}</div>
          <div class="wf-confirm-params space-y-2">
            <!-- 整行不能再用 <label> 包：<button> 也是 labelable 元素，Select 的触发器会
                 把 label 的关联目标从输入框顶掉，点标签文字就会误开下拉。改成 for/id 显式关联 -->
            <!-- key 带上流程 id：同序号的两个槽分属不同流程时不能被当成同一个实例复用，
                 否则「切换工作流」后旧的生成结果会落进新流程的槽里 -->
            <div
              v-for="(slot, k) in confirm.slots"
              :key="`${confirm.wf.id}-${slot.index}`"
              class="wf-slot flex flex-wrap items-center gap-2"
            >
              <!-- 标签允许换行：长参数名被 truncate 掉就分不清是哪个槽位（窄窗更明显） -->
              <label
                :for="`wf-slot-${slot.index}`"
                class="wf-slot-label w-28 shrink-0 text-xs leading-snug break-words text-muted-foreground"
                >{{ slot.label }}</label
              >
              <!-- 新建分支的槽带一个前缀下拉：候选就是「个性化 → 分支前缀」里配的那些，
                   不必在流程里手写。没有可选项（没配前缀、步骤也没配）时不显示，
                   否则就是一个只有「无前缀」的下拉。
                   下拉触发器是 button，外层 <label for> 关联不到它，可访问名称走 label → aria-label；
                   旁边那行文字已经写清了是哪个参数，所以不再额外出可见的「前缀」字样 -->
              <Select
                v-if="slot.branch && (prefixOptions.length || slot.branch.prefix)"
                :id="`wf-slot-prefix-${slot.index}`"
                v-model="prefixes[slot.index]"
                class="wf-slot-prefix h-7 w-32 shrink-0 text-xs"
                :label="t('workflow.confirm.prefixLabel', { label: slot.label })"
                :options="[
                  { value: '', label: t('workflow.confirm.noPrefix') },
                  ...prefixOptions.map((p: string) => ({ value: p, label: p })),
                ]"
              />
              <Input
                :id="`wf-slot-${slot.index}`"
                v-model="inputs[slot.index]"
                v-focus="k === 0"
                class="h-7 min-w-32 flex-1 text-xs"
                :placeholder="slotPlaceholder(slot)"
                @keydown.enter.prevent="imeConfirm"
              />
              <!-- 只有「新建分支」槽有「需求名 + AI 生成」：写死名字的步骤不产生槽，
                   其它槽（切到/合并某分支）的分支名是既有名字，不是新造的，维持原样 -->
              <AiBranchNameField
                v-if="slot.branch"
                :name="inputs[slot.index] ?? ''"
                :disabled="busy"
                @update:name="inputs[slot.index] = $event"
                class="wf-slot-ai"
                :prefix="prefixes[slot.index]"
                :label="slot.label"
              />
            </div>
          </div>
        </section>

        <!-- 步骤：唯一一次通读整套动作的机会。长流程在框内滚动，标题与动作保持可见 -->
        <section :aria-label="t('workflow.confirm.stepsLabel')">
          <div class="mb-1 text-xs font-semibold text-foreground">{{ t("workflow.confirm.steps") }}</div>
          <ol class="max-h-56 space-y-1 overflow-y-auto rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
            <li v-for="(s, i) in confirm.wf.steps" :key="i" class="break-words">
              {{ i + 1 }}. {{ describeStep(s, statusBranch) }}
            </li>
            <li v-if="!confirm.wf.steps.length">{{ t("workflow.confirm.emptyFlow") }}</li>
          </ol>
        </section>

        <!-- 注意：常规说明与不可逆风险分开摆 —— 混成一段时，真正要命的那句会被读成顺带一提 -->
        <section :aria-label="t('workflow.confirm.notesLabel')" class="space-y-1.5">
          <div class="text-xs font-semibold text-foreground">{{ t("workflow.confirm.notes") }}</div>
          <p class="text-xs leading-relaxed text-muted-foreground">
            {{ t("workflow.confirm.commitNote") }}
          </p>
          <div
            v-if="deletesBranch"
            class="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-xs text-destructive"
          >
            <TriangleAlert class="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span class="min-w-0 flex-1 break-words">
              {{ t("workflow.confirm.deleteWarning") }}
            </span>
          </div>
        </section>
      </div>

      <footer class="dialog-footer">
        <span v-if="!ready" class="mr-auto text-xs text-muted-foreground">{{ t("workflow.confirm.fillParams") }}</span>
        <Button variant="ghost" size="sm" @click="emit('close')">{{ t("common.cancel") }}</Button>
        <Button variant="default" size="sm" :disabled="!ready" @click="emit('confirm')">{{ t("workflow.confirm.run") }}</Button>
      </footer>
    </div>
  </div>
  </Transition>
</template>

<style scoped>
/* 窄窗（浮层被 max-width: calc(100vw - 32px) 压窄）下槽位改纵排：
   标签独占一行，前缀下拉与输入框各占整宽，长占位符不会被挤成几个字。
   容器查询不支持时，上一行的 flex-wrap 仍会把输入框换到下一行，只是标签和下拉还同行。 */
.wf-confirm-params {
  container-type: inline-size;
}

/* 「需求名 + AI 生成」整块独占一行（flex-basis 100% 在 flex-wrap 下必然换行），
   宽度不够时挤在分支名输入框右边的下拉旁边只会都看不清 */
.wf-slot-ai {
  flex-basis: 100%;
}

/* 宽一点时缩进到分支名输入框那列的左侧：与上面的前缀下拉/输入框左对齐看着更整齐。
   7rem = 标签列 w-28，0.5rem = 行内 gap-2。basis 同时扣掉这段缩进，
   否则「整行宽 + 左缩进」会把内容顶出容器右边 */
@container (min-width: 22rem) {
  .wf-slot-ai {
    flex-basis: calc(100% - 7.5rem);
    margin-left: 7.5rem;
  }
}

@container (max-width: 22rem) {
  .wf-slot {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
  }
  .wf-slot-label {
    width: auto;
  }
  .wf-slot-prefix {
    width: 100%;
  }
}
</style>
