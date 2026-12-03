<script setup lang="ts">
import { computed } from "vue";
import { ArrowDown, ArrowUp } from "@lucide/vue";

// 分支行的同步提示（↑ 待推送 / ↓ 待拉取）：小箭头 + 右上角一个通知点。
// 不画胶囊、不常驻数字 —— 实心药丸读起来像按钮，数字一变整列宽度也会跟着抖。
//
// 单枚按 v6 稿排成 26×18 的独立定位容器：箭头固定 12px 落在 left:3（盒右边缘 15），
// 圆点 5px 落在 right:4（左边缘 17），两者之间固定留 2px，圆点不会咬到箭头。
// 完整方向、实际数量与远程状态新鲜度留在 title 与 aria-label 里（两者同文，键盘/读屏与鼠标一致）。
const props = withDefaults(
  defineProps<{ ahead?: number; behind?: number; freshness?: string }>(),
  { ahead: 0, behind: 0, freshness: "" },
);

const freshnessTip = computed(() =>
  props.freshness ? ` · 远程状态 ${props.freshness}` : "",
);
</script>

<template>
  <span v-if="props.ahead || props.behind" class="flex shrink-0 items-center">
    <span
      v-if="props.ahead"
      class="relative inline-block h-[18px] w-[26px] shrink-0 text-muted-foreground"
      role="img"
      :aria-label="`待推送 ${props.ahead} 个提交${freshnessTip}`"
      :title="`待推送 ${props.ahead} 个提交${freshnessTip}`"
    >
      <ArrowUp class="absolute left-[3px] top-[3px] size-[12px]" aria-hidden="true" />
      <span
        class="absolute right-[4px] top-[2px] size-[5px] rounded-full bg-[var(--badge-info-fg)]"
        aria-hidden="true"
      />
    </span>
    <span
      v-if="props.behind"
      class="relative inline-block h-[18px] w-[26px] shrink-0 text-muted-foreground"
      role="img"
      :aria-label="`待拉取 ${props.behind} 个提交${freshnessTip}`"
      :title="`待拉取 ${props.behind} 个提交${freshnessTip}`"
    >
      <ArrowDown class="absolute left-[3px] top-[3px] size-[12px]" aria-hidden="true" />
      <span
        class="absolute right-[4px] top-[2px] size-[5px] rounded-full bg-[var(--badge-warning-fg)]"
        aria-hidden="true"
      />
    </span>
  </span>
</template>
