<script setup lang="ts">
// diff 弹窗右上角那组「搜索 / 全屏 / 关闭」按钮。
//
// DiffViewer 与 FileHistoryModal 的这三个按钮是逐字复制的：同样的 Tooltip 文案、
// 同样的 aria-label / aria-pressed、同样的图标切换。之前已经因此漏过一次 ——
// FileHistoryModal 的关闭按钮少了 aria-label，DiffViewer 那侧有，界面上看不出差别，
// 只有读屏和自动检查能发现。收到一处，改一个按钮就不会只改到一半。
//
// 两侧各自特有的按钮（列表折叠、目录树切换、导出 patch、AI 入口）不硬塞成 props：
// 它们的可用条件与语义都不一样。留两个插槽按原顺序摆就好。
import { Maximize2, Minimize2, Search, X } from "@lucide/vue";
import { Button, Tooltip } from "@/components/ui";
import { t } from "@/i18n";

defineProps<{
  searchOpen: boolean;
  fullscreen: boolean;
}>();

const emit = defineEmits<{
  toggleSearch: [];
  toggleFullscreen: [];
  close: [];
}>();
</script>

<template>
  <!-- 搜索之前：FileHistoryModal 的 AI 解读在这里 -->
  <slot name="before-search" />

  <Tooltip :text="t('diff.actions.searchTooltip')">
    <Button
      variant="quiet"
      size="icon"
      class="h-6 w-6"
      data-search-toggle
      :aria-label="t('diff.actions.searchAria')"
      :aria-pressed="searchOpen"
      @click="emit('toggleSearch')"
    >
      <Search class="size-3.5" />
    </Button>
  </Tooltip>

  <!-- 搜索与全屏之间：DiffViewer 的目录树/平铺切换在这里 -->
  <slot />

  <Tooltip :text="fullscreen ? t('diff.actions.exitFullscreen') : t('diff.actions.fullscreen')">
    <Button
      variant="quiet"
      size="icon"
      class="h-6 w-6"
      :aria-label="fullscreen ? t('diff.actions.exitFullscreen') : t('diff.actions.fullscreen')"
      :aria-pressed="fullscreen"
      @click="emit('toggleFullscreen')"
    >
      <Minimize2 v-if="fullscreen" class="size-3.5" />
      <Maximize2 v-else class="size-3.5" />
    </Button>
  </Tooltip>

  <!-- 关闭之前：DiffViewer 的导出 patch、AI 解释与分隔线在这里 -->
  <slot name="before-close" />

  <Button variant="quiet" size="icon" class="h-6 w-6" :aria-label="t('common.close')" @click="emit('close')">
    <X class="size-4" />
  </Button>
</template>
