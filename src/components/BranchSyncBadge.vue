<script setup lang="ts">
import { Badge } from "@/components/ui";

// 分支行的同步徽章（↑ 待推送 / ↓ 待拉取），两个方向各自一枚。
//
// 尺寸固定成 --sync-pill-w × --sync-pill-h（稿 v4 的 36×18）：一列行的右边缘要对齐，
// 徽章一旦按内容撑宽，数字一变整列就跟着抖。装不下的大数字只缩字号不撑盒子，
// 完整数量留在 title 与读屏文本里（视觉紧凑、信息不丢）。
const props = withDefaults(defineProps<{ ahead?: number; behind?: number }>(), {
  ahead: 0,
  behind: 0,
});

/** 位数越多字号越小：1–2 位用正档，3 位降一档，4 位起再收紧字距 */
function fitClass(n: number) {
  if (n < 100) return "text-xs";
  return n < 1000 ? "text-2xs" : "text-2xs tracking-tighter";
}
</script>

<template>
  <span v-if="props.ahead || props.behind" class="flex shrink-0 items-center gap-1">
    <!-- 不加描边：徽章靠底色与文字色区分方向，描边会和行的选中底色抢注意力 -->
    <Badge
      v-if="props.ahead"
      variant="info"
      class="h-[var(--sync-pill-h)] w-[var(--sync-pill-w)] overflow-hidden rounded-full px-0"
      :class="fitClass(props.ahead)"
      :title="`待推送 ${props.ahead} 个提交`"
    >
      <span aria-hidden="true">↑</span><span class="sr-only">待推送 </span>{{ props.ahead }}
    </Badge>
    <Badge
      v-if="props.behind"
      variant="warning"
      class="h-[var(--sync-pill-h)] w-[var(--sync-pill-w)] overflow-hidden rounded-full px-0"
      :class="fitClass(props.behind)"
      :title="`待拉取 ${props.behind} 个提交`"
    >
      <span aria-hidden="true">↓</span><span class="sr-only">待拉取 </span>{{ props.behind }}
    </Badge>
  </span>
</template>
