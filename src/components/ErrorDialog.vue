<script setup lang="ts">
import { Button } from "@/components/ui";
import { t } from "@/i18n";

// open 由 App.vue 的 error 推导（overlayLayers.error 指向它）
const open = defineModel<boolean>("open", { required: true });

defineProps<{
  message: string;
  detail: string;
  // 只有 run() 包起来的操作才有重试入口，校验类错误不传
  canRetry: boolean;
  /** 比「重试」更直接的出口（如推送缺 origin → 打开设置里的远程页），空 = 不显示 */
  actionText?: string;
}>();

const emit = defineEmits<{ retry: []; action: [] }>();
</script>

<template>
  <Transition name="dlg">
    <div
      v-if="open"
      v-trap
      class="fixed inset-0 z-40 grid place-items-center bg-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-error-title"
      @click.self="open = false"
    >
      <div class="dialog-shell w-dlg-md rounded-lg border border-destructive/40 bg-elevated shadow-elev-4 pop-in">
        <header class="dialog-header">
          <div id="dlg-error-title" class="dialog-title text-destructive">{{ t('dialogs.error.title') }}</div>
        </header>
        <div class="dialog-body space-y-4 text-sm leading-relaxed">
          <p class="whitespace-pre-line break-words">{{ message }}</p>
          <details v-if="detail" class="rounded-sm border border-border p-3">
            <summary class="cursor-pointer text-xs text-muted-foreground">{{ t('dialogs.error.details') }}</summary>
            <pre class="mt-2 overflow-x-auto whitespace-pre-wrap break-words text-xs text-muted-foreground">{{ detail }}</pre>
          </details>
        </div>
        <footer class="dialog-footer">
          <Button v-if="actionText" variant="default" size="sm" @click="emit('action')">{{ actionText }}</Button>
          <Button v-if="canRetry" variant="secondary" size="sm" @click="emit('retry')">{{ t('common.retry') }}</Button>
          <Button variant="secondary" size="sm" @click="open = false">{{ t('dialogs.error.dismiss') }}</Button>
        </footer>
      </div>
    </div>
  </Transition>
</template>
