<script setup lang="ts">
import { imeGuard } from "../lib/imeGuard";
import { Button, Input } from "@/components/ui";

// open 与草稿留在 App.vue（overlayLayers.tagRename 与 Esc 分层关闭才不会失联）
const open = defineModel<boolean>("open", { required: true });
const draft = defineModel<string>("draft", { required: true });

defineProps<{
  tagName: string;
  error: string;
  hint: string;
  busy: boolean;
}>();

const emit = defineEmits<{ confirm: [] }>();

// IME 守卫：键盘事件在本组件模板上，守卫也就得在这。只能挂 keydown（见 lib/imeGuard.ts）
const imeConfirm = imeGuard(() => emit("confirm"));
const imeClose = imeGuard(() => {
  open.value = false;
});
</script>

<template>
  <Transition name="dlg">
    <div
      v-if="open"
      v-trap
      class="fixed inset-0 z-40 grid place-items-center bg-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-rename-tag-title"
      @click.self="open = false"
    >
      <div class="dialog-shell w-dlg-sm surface rounded-lg pop-in">
        <header class="dialog-header">
          <div id="dlg-rename-tag-title" class="dialog-title">重命名标签</div>
        </header>
        <div class="dialog-body space-y-4">
          <div class="rounded-sm border border-border bg-muted p-3 text-xs">
            <span class="text-muted-foreground">原标签名称</span>
            <div class="mt-1 break-all font-mono">{{ tagName }}</div>
          </div>
          <label class="dialog-field text-xs">
            <span class="font-medium">新标签名称</span>
            <Input v-model="draft" v-focus @keydown.enter.prevent="imeConfirm" @keydown.esc="imeClose" />
            <span v-if="error" class="mt-1 block text-destructive">{{ error }}</span>
          </label>
          <div class="rounded-sm border border-border bg-muted p-3 text-xs leading-relaxed text-muted-foreground">
            {{ hint }}
          </div>
        </div>
        <footer class="dialog-footer">
          <Button variant="ghost" size="sm" @click="open = false">取消</Button>
          <Button
            variant="default"
            size="sm"
            :disabled="!!error || !draft.trim() || busy"
            @click="emit('confirm')"
          >
            重命名标签
          </Button>
        </footer>
      </div>
    </div>
  </Transition>
</template>
