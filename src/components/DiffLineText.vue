<script setup lang="ts">
// diff 行正文的高亮渲染。
//
// DiffViewer（多文件分段）与 FileHistoryModal（单段）原本各写了一遍这段模板，
// 命中底色与「当前命中」的强调写法完全一样 —— 改成一处，改配色不用记两个文件。
// 搜索状态仍由 useDiffSearch 提供，这里只负责画。
import type { Segment } from "../lib/diffSearch";

defineProps<{
  /** 该行的片段；为 null 表示没有查询，走纯文本 */
  segs: Segment[] | null;
  /** 当前命中序号，用于把「当前这一处」加深一档 */
  current: number;
  /** 无查询时的原始文本 */
  text: string;
}>();
</script>

<template>
  <template v-if="segs">
    <span
      v-for="(g, k) in segs"
      :key="k"
      :class="g.hit && g.at === current ? 'rounded-xs bg-primary/40' : g.hit ? 'bg-primary/15' : ''"
      >{{ g.t }}</span
    >
  </template>
  <!-- 空行也要占住一个字符高，否则整行会塌成 0 高 -->
  <template v-else>{{ text || " " }}</template>
</template>
