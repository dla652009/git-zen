<script setup lang="ts">
import { ArrowDown, ArrowUp } from "@lucide/vue";

// 分支行的同步提示（↑ 待推送 / ↓ 待拉取）：小箭头 + 右上角一个通知点。
// 不画胶囊、不常驻数字 —— 实心药丸读起来像按钮，数字一变整列宽度也会跟着抖。
// 完整方向与实际数量留在 title 与 aria-label 里；两个方向都在时并排显示，整体约 26px。
const props = withDefaults(defineProps<{ ahead?: number; behind?: number }>(), {
  ahead: 0,
  behind: 0,
});
</script>

<template>
  <span v-if="props.ahead || props.behind" class="flex shrink-0 items-center gap-0.5">
    <span
      v-if="props.ahead"
      class="relative inline-flex size-3 items-center justify-center text-muted-foreground"
      role="img"
      :aria-label="`待推送 ${props.ahead} 个提交`"
      :title="`待推送 ${props.ahead} 个提交`"
    >
      <ArrowUp class="size-3" aria-hidden="true" />
      <span
        class="absolute right-0 top-0 size-[5px] rounded-full bg-[var(--badge-info-fg)]"
        aria-hidden="true"
      />
    </span>
    <span
      v-if="props.behind"
      class="relative inline-flex size-3 items-center justify-center text-muted-foreground"
      role="img"
      :aria-label="`待拉取 ${props.behind} 个提交`"
      :title="`待拉取 ${props.behind} 个提交`"
    >
      <ArrowDown class="size-3" aria-hidden="true" />
      <span
        class="absolute right-0 top-0 size-[5px] rounded-full bg-[var(--badge-warning-fg)]"
        aria-hidden="true"
      />
    </span>
  </span>
</template>
