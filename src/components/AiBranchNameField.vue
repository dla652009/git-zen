<script setup lang="ts">
// 「需求名（可选）+ 命名规则（可选）+ AI 生成」：两个「新建分支」入口共用同一块 UI。
// 工具栏「新建分支」弹窗与工作流执行确认里每个运行时 createBranch 槽都渲染它，
// 提示词、校验、回填与失败处理因此只有一份，不会两个入口两种行为。
//
// 只有点「AI 生成」才调 AI。需求名是纯草稿：只喂给模型，不进 git，不落盘，生成过也不清空。
// 命名规则则写回 settings（全局共用、自动存本机），清空即恢复默认生成规则。
// 生成结果只写回本组件绑定的那个 name（父层的某一个槽），不碰别处 ——
// 工作流里多个槽各自一个实例、各自 loading，互不串扰。
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import { Sparkles } from "@lucide/vue";
import { AI_PROMPTS, aiComplete, aiUnavailableReason, isAbortError } from "../ai";
import { cleanAiBranchSuffix, composeBranchName } from "../lib/branchName";
import { settings } from "../settings";
import { Button, Input, Spinner } from "@/components/ui";
import { t } from "@/i18n";

const name = defineModel<string>("name", { required: true });
const requirementId = useId();
const ruleId = useId();

const props = defineProps<{
  /** 当前选中的分支前缀：只用于「最终分支名」预览（拼接与创建同一份函数） */
  prefix?: string;
  /** 无障碍名称的补充说明：工作流里一个输入框对着一个槽，得能听出是哪个 */
  label?: string;
  /** 有操作进行中时不给点；已填内容不受影响 */
  disabled?: boolean;
}>();

// 需求名草稿（本实例独有，不持久化）
const requirement = ref("");
// 命名规则：全局共用，写 settings 即自动存本机；清空后回到默认小写 kebab-case。
// 两个入口 / 工作流多个槽读写同一个值，重开弹窗或应用都能回填
const rule = computed({
  get: () => settings.aiBranchRule,
  set: (v: string) => {
    settings.aiBranchRule = v;
  },
});
const loading = ref(false);
const error = ref("");
// 本次结果回填的那个值。界面上的「已生成」靠它判断 —— 用户一改分支名就不再成立
const filledValue = ref<string | null>(null);
const filled = computed(() => filledValue.value !== null && filledValue.value === name.value);
const filledText = computed(() =>
  rule.value.trim() ? t("branches.ai.filledByRule") : t("branches.ai.filledByRequirement"),
);

// 改动计数：需求名 / 命名规则 / 分支名被改过一次就 +1。在途结果回来时计数变了就丢弃。
// 用「改过没有」而不是「值一样吗」判断：改了又改回原值时，值判定会把旧结果盖回去。
let editSeq = 0;
// 关弹窗 / 切工作流会卸载本组件：在途请求回来时不许再回填
let disposed = false;

watch(requirement, () => {
  editSeq++;
  filledValue.value = null;
  error.value = "";
}, { flush: "sync" });
watch(() => settings.aiBranchRule, () => {
  editSeq++;
  filledValue.value = null;
  error.value = "";
}, { flush: "sync" });
watch(name, () => {
  editSeq++;
  if (name.value !== filledValue.value) filledValue.value = null;
  error.value = "";
}, { flush: "sync" });
onBeforeUnmount(() => {
  disposed = true;
});

// 最终分支名预览：空名字时整块不显示，不留一个孤零零的箭头
const preview = computed(() => composeBranchName(props.prefix ?? "", name.value ?? ""));

async function generate() {
  const req = requirement.value.trim();
  if (!req || loading.value || props.disabled) return;
  // 没配置 / 已关闭就别去撞墙，直接把原因写在行内（与工作流「AI 生成提交信息」同一判定）
  const why = aiUnavailableReason();
  if (why) {
    error.value = why;
    return;
  }
  const at = editSeq;
  loading.value = true;
  error.value = "";
  try {
    // 业务输入只有需求名与命名规则：diff、分支列表一律不喂
    const raw = await aiComplete(
      AI_PROMPTS.branchName.system(rule.value),
      AI_PROMPTS.branchName.user(req),
    );
    // 有自定义规则时保留大小写与分隔符；留空时仍走原来的小写 kebab-case
    const suffix = cleanAiBranchSuffix(raw, rule.value); // 格式不合格在这里抛
    if (disposed || at !== editSeq) return; // 期间改过需求名 / 命名规则 / 分支名：结果已过期，静默丢弃
    filledValue.value = suffix;
    name.value = suffix;
  } catch (e) {
    if (disposed || at !== editSeq) return;
    // 超时 / 未配置 / 网络 / 格式错误都在行内说清楚，草稿一个都不清（直接能重试）
    error.value = isAbortError(e)
      ? t("branches.ai.cancelled")
      : t("branches.ai.failed", { message: e instanceof Error ? e.message : String(e) });
  } finally {
    if (!disposed) loading.value = false;
  }
}
</script>

<template>
  <!-- 单根：父层传进来的 class（工作流里用来控制换行与缩进）要能落在一个元素上 -->
  <div class="min-w-0">
    <label :for="requirementId" class="mb-1 block text-xs text-muted-foreground">{{ t("branches.ai.requirementLabel") }}</label>
    <div class="flex flex-wrap items-center gap-2">
      <!-- 回车在这里一律吞掉：填完需求名顺手一回车，不该把「创建分支 / 执行工作流」点了 -->
      <Input
        :id="requirementId"
        v-model="requirement"
        class="h-7 min-w-36 flex-1 text-xs"
        :placeholder="t('branches.ai.requirementPlaceholder')"
        :aria-label="label ? t('branches.ai.requirementAria', { label }) : t('branches.ai.requirementLabel')"
        @keydown.enter.prevent
      />
      <!-- 宽度写死：生成中换成 Spinner + 「生成中」时按钮不许变宽变窄 -->
      <Button
        type="button"
        variant="secondary"
        size="sm"
        class="h-7 w-22 shrink-0 px-0 text-xs"
        :disabled="loading || disabled || !requirement.trim()"
        :aria-label="label ? t('branches.ai.generateAria', { label }) : t('branches.ai.generateAriaBare')"
        :title="t('branches.ai.generateTitle')"
        @click="generate"
      >
        <Spinner v-if="loading" :size="12" />
        <Sparkles v-else class="size-3.5" aria-hidden="true" />
        <span>{{ loading ? t("branches.ai.generating") : t("branches.ai.generate") }}</span>
      </Button>
      <span v-if="preview" class="flex min-w-0 max-w-full items-center gap-1 text-xs text-muted-foreground">
        <span aria-hidden="true">→</span>
        <span class="truncate font-mono text-foreground" :title="preview">{{ preview }}</span>
      </span>
    </div>
    <label :for="ruleId" class="mt-2 mb-1 block text-xs text-muted-foreground">{{ t("branches.ai.ruleLabel") }}</label>
    <Input
      :id="ruleId"
      v-model="rule"
      class="h-7 w-full text-xs"
      :placeholder="t('branches.ai.rulePlaceholder')"
      :aria-label="label ? t('branches.ai.ruleAria', { label }) : t('branches.ai.ruleLabel')"
      @keydown.enter.prevent
    />
    <!-- 状态行固定高度：出现/消失不推挤上下内容；无状态时说明规则的保存范围 -->
    <p class="mt-1 min-h-4 text-xs leading-4" aria-live="polite">
      <span v-if="error" class="text-destructive">{{ error }}</span>
      <span v-else-if="filled" class="text-primary">{{ filledText }}</span>
      <span v-else class="text-muted-foreground">
        {{ t("branches.ai.storageNote") }}
      </span>
    </p>
  </div>
</template>
