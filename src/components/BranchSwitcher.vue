<script setup lang="ts">
import { Cloud, GitBranch } from "@lucide/vue";
import { Badge, Input } from "@/components/ui";
import { t } from "@/i18n";
import type { Branch } from "../gitApi";

// 搜索、选中项与快捷键仍由 App/useSwitcher 管理。
const open = defineModel<boolean>("open", { required: true });
const query = defineModel<string>("query", { required: true });
const index = defineModel<number>("index", { required: true });
defineProps<{ results: (Branch & { originName?: string; alias?: string })[] }>();
const emit = defineEmits<{ pick: [b: Branch]; keydown: [e: KeyboardEvent] }>();
</script>

<template>
  <Transition name="dlg">
    <div v-if="open" v-trap class="quick-dialog-overlay fixed inset-0 z-50 flex items-start justify-center bg-scrim" role="dialog" aria-modal="true" :aria-label="t('branches.switcher.dialogLabel')" @click.self="open = false">
      <div class="dialog-shell quick-dialog-panel w-dlg-lg surface rounded-lg pop-in">
        <div class="quick-dialog-search relative">
          <GitBranch class="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input v-model="query" v-focus class="h-9 pl-8" :placeholder="t('branches.switcher.searchPlaceholder')" role="combobox" :aria-label="t('branches.switcher.searchLabel')" aria-autocomplete="list" aria-controls="branch-switcher-results" :aria-expanded="true" :aria-activedescendant="results[index] ? `bs-item-${index}` : undefined" @keydown="emit('keydown', $event)" />
        </div>
        <ul id="branch-switcher-results" class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2" role="listbox" :aria-label="t('branches.switcher.resultsLabel')">
          <li v-for="(b, idx) in results" :id="`bs-item-${idx}`" :key="b.remote ? 'remote:' + b.originName : 'local:' + b.name" role="option" :aria-selected="idx === index" class="flex cursor-pointer items-start gap-2.5 rounded-sm px-3 py-2.5 text-sm transition-colors duration-fast" :class="idx === index ? 'bg-row-selected' : 'hover:bg-hover'" :title="b.originName || b.name" @click="emit('pick', b)" @mousemove="index = idx">
            <Cloud v-if="b.remote" class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <GitBranch v-else class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div class="min-w-0 flex-1" :class="b.alias && 'grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2'">
              <div class="min-w-0" :class="b.alias ? 'col-start-1 row-start-1 truncate font-semibold text-foreground' : 'line-clamp-2 break-all font-medium'">{{ b.alias || b.name }}</div>
              <!-- 有别名时用字号与字重区分真名：muted 文字在部分主题的选中底上不够清晰。 -->
              <code v-if="b.alias" class="col-span-2 row-start-2 block break-all text-xs font-normal text-foreground">{{ b.name }}</code>
              <div class="flex flex-wrap items-center gap-2 text-xs" :class="b.alias ? 'col-start-2 row-start-1 justify-end text-foreground' : ['mt-1', idx === index ? 'text-foreground' : 'text-muted-foreground']">
                <Badge v-if="b.current" variant="muted">{{ t("branches.switcher.current") }}</Badge>
                <span v-if="b.remote">{{ t("branches.switcher.remote") }}</span>
                <span v-if="b.ahead" class="tabular-nums">{{ t("branches.switcher.ahead", { count: b.ahead }) }}</span>
                <span v-if="b.behind" class="tabular-nums">{{ t("branches.switcher.behind", { count: b.behind }) }}</span>
                <span v-if="!b.current && !b.remote && !b.ahead && !b.behind">{{ t("branches.switcher.local") }}</span>
              </div>
            </div>
          </li>
          <li v-if="!results.length" class="px-4 py-8 text-center text-sm text-muted-foreground">{{ query.trim() ? t('branches.switcher.noMatch') : t('branches.switcher.empty') }}</li>
        </ul>
        <footer class="quick-dialog-footer"><span>{{ t("branches.switcher.footerKeys") }}</span><span>{{ t("branches.switcher.footerEsc") }}</span></footer>
      </div>
    </div>
  </Transition>
</template>
