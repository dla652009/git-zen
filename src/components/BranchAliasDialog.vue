<script setup lang="ts">
import { nextTick } from "vue";
import { Button, Textarea } from "@/components/ui";
import { t } from "@/i18n";
import { ALIAS_MAX } from "../lib/branchAliases";

const open = defineModel<boolean>("open", { required: true });
const draft = defineModel<string>("draft", { required: true });
const props = defineProps<{
  branchName: string;
  alias: string;
  note: string;
  count: number;
  error: string;
  failure: string;
  canSave: boolean;
  pending: boolean;
}>();
const emit = defineEmits<{ save: []; remove: [] }>();

function onKeydown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) {
    // 不阻止输入法确认/取消候选词，也不让 Esc 到全局关闭弹窗。
    e.stopPropagation();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    if (props.canSave && !props.pending) emit("save");
  }
}

async function useNote() {
  draft.value = props.note;
  await nextTick();
  document.getElementById("branch-alias-input")?.focus();
}
</script>

<template>
  <Transition name="dlg">
    <div
      v-if="open"
      v-trap
      class="fixed inset-0 z-40 grid place-items-center bg-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-branch-alias-title"
      @click.self="open = false"
    >
      <div class="dialog-shell w-dlg-sm surface rounded-lg pop-in">
        <header class="dialog-header">
          <div id="dlg-branch-alias-title" class="dialog-title">{{ alias ? t('branches.alias.edit') : t('branches.alias.set') }}</div>
        </header>
        <div class="dialog-body space-y-4">
          <div class="space-y-1 text-xs">
            <span class="text-muted-foreground">{{ t('branches.alias.gitName') }}</span>
            <code class="block break-all select-text">{{ branchName }}</code>
          </div>
          <div class="space-y-1">
            <div class="flex items-baseline justify-between gap-2 text-xs">
              <label for="branch-alias-input" class="font-medium">{{ t('branches.alias.label') }}</label>
              <span class="shrink-0 tabular-nums" :class="count > ALIAS_MAX ? 'text-destructive' : 'text-muted-foreground'">{{ count }} / {{ ALIAS_MAX }}</span>
            </div>
            <!-- text input 会吞掉粘贴/旧备注中的换行；单行外观的 textarea 保留原文供校验。 -->
            <Textarea
              id="branch-alias-input"
              v-model="draft"
              rows="1"
              wrap="off"
              class="block h-8 resize-none leading-tight"
              :readonly="pending"
              :placeholder="t('branches.alias.placeholder')"
              :aria-invalid="!!error"
              aria-describedby="branch-alias-message"
              @keydown="onKeydown"
            />
            <p id="branch-alias-message" aria-live="polite" class="text-xs" :class="error ? 'text-destructive' : 'text-muted-foreground'">
              {{ error || t('branches.alias.hint') }}
            </p>
            <p v-if="failure" role="alert" class="text-xs text-destructive">{{ failure }}</p>
          </div>
          <section v-if="note" class="space-y-1 border-t border-border pt-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs text-muted-foreground">{{ t('branches.alias.oldNote') }}</span>
              <Button variant="ghost" size="sm" :disabled="pending" @click="useNote">{{ t('branches.alias.useNote') }}</Button>
            </div>
            <p class="whitespace-pre-wrap [overflow-wrap:anywhere] text-xs text-muted-foreground select-text">{{ note }}</p>
          </section>
        </div>
        <footer class="dialog-footer flex-wrap">
          <Button v-if="alias" variant="ghost" size="sm" class="mr-auto text-destructive" :disabled="pending" @click="emit('remove')">{{ t('branches.alias.remove') }}</Button>
          <Button variant="ghost" size="sm" @click="open = false">{{ t('common.cancel') }}</Button>
          <Button variant="default" size="sm" :disabled="!canSave || pending" @click="emit('save')">{{ t('branches.alias.save') }}</Button>
        </footer>
      </div>
    </div>
  </Transition>
</template>
