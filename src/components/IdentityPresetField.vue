<script setup lang="ts">
// 提交身份预设列表：增删改、选择当前仓库生效的预设。
//
// 预设库存在本机 localStorage（去重、坏数据回退见 lib/commitIdentity.ts）；
// 这里只维护草稿关联，真正的 git config 写入由设置弹窗的「保存」统一完成。
import { computed, nextTick, ref } from "vue";
import { Check, Pencil, Plus, Trash2 } from "@lucide/vue";
import { Button, Input, Tooltip } from "@/components/ui";
import { imeGuard } from "../lib/imeGuard";
import {
  addPreset,
  hasErrors,
  readIdentityStore,
  removePreset,
  updatePreset,
  validatePresetDraft,
  writeIdentityStore,
  type IdentityFieldErrors,
  type IdentityPreset,
  type IdentityStore,
} from "../lib/commitIdentity";

const props = defineProps<{
  repo: string;
  name: string;
  email: string;
  activeId: string;
}>();

const emit = defineEmits<{
  "update:name": [string];
  "update:email": [string];
  "update:activeId": [string];
  changed: [];
}>();

const store = ref<IdentityStore>(readIdentityStore());
const editing = ref<{
  id: string | null;
  label: string;
  name: string;
  email: string;
  errors: IdentityFieldErrors;
} | null>(null);
const labelInput = ref<{ $el: HTMLInputElement } | null>(null);
const notice = ref("");

const activePreset = computed(
  () => store.value.presets.find((p) => p.id === props.activeId) ?? null,
);
// 手改名称/邮箱后，关联不应再显示为「已生效」
const diverged = computed(
  () =>
    !!activePreset.value &&
    (props.name.trim() !== activePreset.value.name ||
      props.email.trim() !== activePreset.value.email),
);

function persist(next: IdentityStore) {
  store.value = next;
  writeIdentityStore(next);
  emit("changed");
}

function pick(p: IdentityPreset) {
  emit("update:name", p.name);
  emit("update:email", p.email);
  emit("update:activeId", p.id);
  notice.value = "";
}

function clearActive() {
  emit("update:activeId", "");
  notice.value = "";
}

function startAdd() {
  notice.value = "";
  editing.value = { id: null, label: "", name: "", email: "", errors: {} };
  nextTick(() => labelInput.value?.$el.focus());
}

function startEdit(p: IdentityPreset) {
  notice.value = "";
  editing.value = { id: p.id, label: p.label, name: p.name, email: p.email, errors: {} };
  nextTick(() => labelInput.value?.$el.focus());
}

function saveEdit() {
  const f = editing.value;
  if (!f) return;
  const errors = validatePresetDraft(f);
  f.errors = errors;
  if (hasErrors(errors)) return;
  const draft = { label: f.label, name: f.name, email: f.email };
  const next = f.id ? updatePreset(store.value, f.id, draft) : addPreset(store.value, draft);
  const saved = f.id
    ? next.presets.find((p) => p.id === f.id)!
    : next.presets[next.presets.length - 1]!;
  persist(next);
  // 编辑的就是当前生效的预设：把新值同步到草稿，保存时才会写成同一份身份
  if (f.id && f.id === props.activeId) {
    emit("update:name", saved.name);
    emit("update:email", saved.email);
  }
  if (!f.id) pick(saved);
  editing.value = null;
}

const saveOnEnter = imeGuard(saveEdit);

function remove(p: IdentityPreset) {
  const res = removePreset(store.value, p.id);
  persist(res.store);
  if (props.activeId === p.id) emit("update:activeId", "");
  notice.value = res.unlinked.length
    ? `已删除预设「${p.label}」并解除关联；仓库里已写入的提交身份没有被改动，保存后仍保持当前值。`
    : `已删除预设「${p.label}」。`;
}
</script>

<template>
  <section class="space-y-2">
    <div class="flex items-center gap-2">
      <h3 class="text-xs tracking-wide text-muted-foreground">身份预设</h3>
      <span class="flex-1" />
      <Button
        variant="quiet"
        size="sm"
        class="h-6 gap-1 px-1.5 text-xs font-medium"
        @click="startAdd"
      >
        <Plus class="size-3" />
        新增预设
      </Button>
    </div>
    <p class="text-xs text-muted-foreground">
      预设只保存在本机。选择预设后点「保存」，会把它的名称与邮箱写入当前仓库的 git config。
    </p>

    <p v-if="!props.repo" class="text-xs text-muted-foreground">先在左侧选择一个仓库。</p>
    <template v-else>
      <div v-if="!store.presets.length" class="rounded-md border border-border bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
        还没有预设，点「新增预设」创建一条。
      </div>
      <div v-else class="space-y-1">
        <div
          v-for="p in store.presets"
          :key="p.id"
          class="flex items-center gap-1 rounded-sm border border-border px-2 py-1.5"
          :class="p.id === props.activeId ? 'bg-row-selected' : 'bg-muted/15'"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xs text-left outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            :aria-pressed="p.id === props.activeId"
            :title="`${p.label} · ${p.name} <${p.email}>`"
            @click="pick(p)"
          >
            <Check v-if="p.id === props.activeId" class="size-3.5 shrink-0 text-primary" />
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-xs text-foreground" :title="p.label">{{ p.label }}</span>
              <span class="truncate text-xs text-muted-foreground" :title="`${p.name} <${p.email}>`">
                {{ p.name }} &lt;{{ p.email }}&gt;
              </span>
            </span>
          </button>
          <Tooltip :text="`编辑预设「${p.label}」`">
            <Button
              variant="quiet"
              size="icon"
              class="size-7 shrink-0"
              :aria-label="`编辑预设 ${p.label}`"
              @click="startEdit(p)"
            >
              <Pencil class="size-3.5" />
            </Button>
          </Tooltip>
          <Tooltip :text="`删除预设「${p.label}」`">
            <Button
              variant="quiet"
              size="icon"
              class="size-7 shrink-0"
              :aria-label="`删除预设 ${p.label}`"
              @click="remove(p)"
            >
              <Trash2 class="size-3.5" />
            </Button>
          </Tooltip>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <Button
          v-if="props.activeId"
          variant="ghost"
          size="sm"
          class="h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground"
          @click="clearActive"
        >
          不使用预设（保留当前填写值）
        </Button>
      </div>

      <!-- 选中了预设但手改过值：如实说明保存后的结果 -->
      <p v-if="diverged" class="text-xs text-[var(--c-conf)]">
        当前填写与预设「{{ activePreset?.label }}」不一致，保存后按当前填写值写入并解除关联。
      </p>

      <p v-if="notice" role="status" class="text-xs text-muted-foreground">{{ notice }}</p>

      <!-- 新增/编辑表单：行内校验，不弹错误框 -->
      <div
        v-if="editing"
        class="space-y-2 rounded-md border border-border bg-muted/25 p-2"
        @keydown.esc.stop="editing = null"
      >
        <div class="flex items-start gap-3">
          <label for="idp-label" class="w-16 shrink-0 pt-1.5 text-xs text-muted-foreground">预设名称</label>
          <div class="min-w-0 flex-1">
            <Input
              id="idp-label"
              ref="labelInput"
              v-model="editing.label"
              placeholder="例如：工作、个人"
              :aria-invalid="!!editing.errors.label"
              :aria-describedby="editing.errors.label ? 'idp-label-err' : undefined"
              @keydown.enter="saveOnEnter"
            />
            <p v-if="editing.errors.label" id="idp-label-err" class="mt-1 text-xs text-destructive">
              {{ editing.errors.label }}
            </p>
          </div>
        </div>
        <div class="flex items-start gap-3">
          <label for="idp-name" class="w-16 shrink-0 pt-1.5 text-xs text-muted-foreground">名字</label>
          <div class="min-w-0 flex-1">
            <Input
              id="idp-name"
              v-model="editing.name"
              placeholder="提交历史中显示的名字"
              :aria-invalid="!!editing.errors.name"
              :aria-describedby="editing.errors.name ? 'idp-name-err' : undefined"
              @keydown.enter="saveOnEnter"
            />
            <p v-if="editing.errors.name" id="idp-name-err" class="mt-1 text-xs text-destructive">
              {{ editing.errors.name }}
            </p>
          </div>
        </div>
        <div class="flex items-start gap-3">
          <label for="idp-email" class="w-16 shrink-0 pt-1.5 text-xs text-muted-foreground">邮箱</label>
          <div class="min-w-0 flex-1">
            <Input
              id="idp-email"
              v-model="editing.email"
              placeholder="you@example.com"
              :aria-invalid="!!editing.errors.email"
              :aria-describedby="editing.errors.email ? 'idp-email-err' : undefined"
              @keydown.enter="saveOnEnter"
            />
            <p v-if="editing.errors.email" id="idp-email-err" class="mt-1 text-xs text-destructive">
              {{ editing.errors.email }}
            </p>
          </div>
        </div>
        <div class="flex justify-end gap-1.5">
          <Button variant="ghost" size="sm" @click="editing = null">取消</Button>
          <Button variant="default" size="sm" @click="saveEdit">
            {{ editing.id ? "保存修改" : "添加预设" }}
          </Button>
        </div>
      </div>
    </template>
  </section>
</template>
