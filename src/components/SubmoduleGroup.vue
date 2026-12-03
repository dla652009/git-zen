<script setup lang="ts">
// 侧栏「子模块」组：只读展示，不提供 update / sync / 初始化等写操作。
// 只在仓库确实有子模块（或读取失败、需要重试）时由 App 渲染。
import { computed, ref } from "vue";
import { AlertTriangle, Boxes, ChevronDown, RefreshCw } from "@lucide/vue";
import { Badge } from "@/components/ui";
import type { SubmoduleEntry } from "../gitApi";
import { toSubmoduleRows } from "../lib/submodules";
import { locale, t } from "@/i18n";

const props = defineProps<{
  entries: SubmoduleEntry[];
  /** 读取失败的说明；空串 = 没有失败。失败时保留 entries 里的旧快照 */
  error: string;
  retrying?: boolean;
}>();

const emit = defineEmits<{ retry: [] }>();

const open = ref(true);
const rows = computed(() => {
  // 行模型里的 label/title 是 getter 文案，语言切换后需重算
  void locale.value;
  return toSubmoduleRows(props.entries);
});
</script>

<template>
  <div class="mt-1.5">
    <!-- 用 button 而不是 div：折叠/展开必须能只靠键盘完成 -->
    <button
      type="button"
      class="flex h-[var(--row-h-group)] w-full cursor-pointer items-center gap-1.5 rounded-sm pr-2 pl-1.5 text-left text-sm font-semibold transition-colors duration-fast select-none hover:bg-hover"
      :aria-expanded="open"
      @click="open = !open"
    >
      <ChevronDown
        class="size-3 shrink-0 transition-transform duration-fast"
        :class="!open && '-rotate-90'"
        aria-hidden="true"
      />
      <Boxes class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      {{ t("branches.submodule.group") }}
      <!-- 与其它组一致：数量只在收起时显示，位子用 visibility 留着，展开不导致右边缘跳动 -->
      <span
        class="ml-auto shrink-0 pl-2 text-2xs font-normal text-muted-foreground tabular-nums"
        :class="open && 'invisible'"
      >{{ rows.length }}</span>
    </button>
    <Transition name="collapse">
      <div v-if="open">
        <ul class="pt-0.5">
          <li
            v-if="error"
            class="flex min-h-[var(--row-h-branch)] items-center gap-1.5 pr-2 pl-7 text-xs text-muted-foreground"
            :title="error"
          >
            <AlertTriangle class="size-3.5 shrink-0 text-[var(--c-conf)]" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{{ t("branches.submodule.loadFailed") }}</span>
            <button
              type="button"
              class="flex shrink-0 cursor-pointer items-center gap-1 rounded-xs px-1 py-0.5 text-2xs transition-colors duration-fast hover:bg-hover hover:text-foreground disabled:cursor-default disabled:opacity-70"
              :disabled="retrying"
              :title="retrying ? t('branches.submodule.retryingTitle') : error"
              @click="emit('retry')"
            >
              <RefreshCw
                class="size-3 shrink-0"
                :class="retrying && 'animate-spin'"
                aria-hidden="true"
              />
              {{ retrying ? t("branches.submodule.retrying") : t("common.retry") }}
            </button>
          </li>
          <li
            v-for="r in rows"
            :key="r.path"
            class="flex h-[var(--row-h-branch)] cursor-default items-center gap-1.5 rounded-sm pr-2 text-xs transition-colors duration-fast select-none hover:bg-hover"
            :style="{ paddingLeft: 28 + r.depth * 12 + 'px' }"
            :title="r.title"
            :aria-label="t('branches.submodule.rowAria', { path: r.path, label: r.label, head: r.shortHead, recorded: r.shortRecorded })"
            tabindex="0"
          >
            <Boxes class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate">{{ r.path }}</span>
            <Badge :variant="r.badge">{{ r.label }}</Badge>
          </li>
          <li
            v-if="!rows.length && !error"
            class="flex h-[var(--row-h-branch)] items-center pr-2 pl-7 text-xs text-muted-foreground"
          >
            {{ t("branches.submodule.empty") }}
          </li>
        </ul>
      </div>
    </Transition>
  </div>
</template>
