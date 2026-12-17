<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { CheckCircle2, TriangleAlert, X } from "@lucide/vue";
import { Button, Input, Spinner } from "@/components/ui";
import { t } from "@/i18n";
import {
  hasLocalBranch,
  isProtectedRemoteBranch,
  splitRemoteBranch,
  type BatchDeleteKind,
  type BatchDeleteLocalTarget,
  type BatchDeleteRemoteTarget,
  type BatchDeleteRequest,
  type BatchDeleteSession,
} from "../lib/batchDelete";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{
  session: BatchDeleteSession | null;
  busy?: boolean;
}>();
const emit = defineEmits<{
  execute: [req: BatchDeleteRequest];
  retry: [force: boolean];
}>();

const activeTab = ref<BatchDeleteKind>("local");
const filter = ref("");
const selectedLocal = ref<string[]>([]);
const selectedRemote = ref<string[]>([]);
const force = ref(false);

// 每次打开（session.id 变化）重置本地交互状态，并按入口预选/定位
watch(
  () => props.session?.id,
  () => {
    activeTab.value = "local";
    filter.value = "";
    selectedLocal.value = [];
    selectedRemote.value = [];
    force.value = false;
    const s = props.session;
    const init = s?.initial;
    if (!s || !init) return;
    if (init.kind === "remote") {
      activeTab.value = "remote";
      const parts = splitRemoteBranch(init.name);
      if (s.remoteNames.includes(init.name) && parts && !isProtectedRemoteBranch(parts.short)) {
        selectedRemote.value = [init.name];
      }
      return;
    }
    activeTab.value = "local";
    const owned = Object.prototype.hasOwnProperty.call(s.ownedElsewhere, init.name);
    if (s.localNames.includes(init.name) && init.name !== s.currentBranch && !owned) {
      selectedLocal.value = [init.name];
    }
  },
  { immediate: true },
);

const phase = computed(() => props.session?.phase ?? "select");
const rootEl = ref<HTMLElement | null>(null);

// 执行/结果会卸载刚才持有焦点的按钮；把焦点拉回弹层，保证 Tab 仍被 v-trap 接管
watch(phase, async (next, prev) => {
  if (!open.value || next === prev) return;
  await nextTick();
  if (!open.value || !rootEl.value) return;
  if (next === "running") {
    rootEl.value.focus();
  } else if (next === "result") {
    rootEl.value.querySelector<HTMLButtonElement>(".dialog-footer button:not([disabled])")?.focus();
  }
});
const repoName = computed(() => props.session?.repoName ?? "");
const localNames = computed(() => props.session?.localNames ?? []);
const remoteNames = computed(() => props.session?.remoteNames ?? []);
const mergedLoaded = computed(() => props.session?.mergedLoaded ?? false);
const progress = computed(
  () => props.session?.progress ?? { done: 0, total: 0, pending: [] as { id: string; display: string }[] },
);
const results = computed(() => props.session?.results ?? []);
const okCount = computed(() => results.value.filter((r) => r.ok).length);
const failedCount = computed(() => results.value.filter((r) => !r.ok).length);
const failedLocal = computed(() => results.value.some((r) => !r.ok && r.kind === "local"));

const mergedSet = computed(() => new Set(props.session?.merged ?? []));
const ownedMap = computed(() => new Map(Object.entries(props.session?.ownedElsewhere ?? {})));
const localSet = computed(() => new Set(localNames.value));

type Tone = "muted" | "danger";
interface LocalRow {
  name: string;
  disabled: boolean;
  status: string;
  statusTitle: string;
  tone: Tone;
}

const localRows = computed<LocalRow[]>(() => {
  const s = props.session;
  if (!s) return [];
  return s.localNames.map((name) => {
    if (name === s.currentBranch) {
      return {
        name,
        disabled: true,
        status: t("branches.batchDelete.statusCurrent"),
        statusTitle: t("branches.batchDelete.statusCurrentTitle"),
        tone: "muted" as Tone,
      };
    }
    const owner = ownedMap.value.get(name);
    if (owner) {
      const title = t("branches.batchDelete.statusWorktreeTitle", { path: owner });
      return {
        name,
        disabled: true,
        status: t("branches.batchDelete.statusWorktree"),
        statusTitle: title,
        tone: "muted" as Tone,
      };
    }
    if (!mergedLoaded.value) {
      return {
        name,
        disabled: false,
        status: t("branches.batchDelete.statusLoading"),
        statusTitle: "",
        tone: "muted" as Tone,
      };
    }
    if (mergedSet.value.has(name)) {
      return {
        name,
        disabled: false,
        status: t("branches.batchDelete.statusMerged"),
        statusTitle: "",
        tone: "muted" as Tone,
      };
    }
    return {
      name,
      disabled: false,
      status: t("branches.batchDelete.statusUnmerged"),
      statusTitle: "",
      tone: "danger" as Tone,
    };
  });
});

interface RemoteRow {
  full: string;
  short: string;
  disabled: boolean;
  localKept: boolean;
  status: string;
}

const remoteRows = computed<RemoteRow[]>(() => {
  const rows: RemoteRow[] = [];
  for (const full of remoteNames.value) {
    const parts = splitRemoteBranch(full);
    if (!parts) continue;
    const protectedRow = isProtectedRemoteBranch(parts.short);
    rows.push({
      full,
      short: parts.short,
      disabled: protectedRow,
      localKept: hasLocalBranch(localNames.value, parts.short),
      status: protectedRow ? t("branches.batchDelete.protected") : "",
    });
  }
  return rows;
});

const query = computed(() => filter.value.trim().toLowerCase());
const filteredLocalRows = computed(() => {
  const q = query.value;
  if (!q) return localRows.value;
  return localRows.value.filter((r) => r.name.toLowerCase().includes(q));
});
const filteredRemoteRows = computed(() => {
  const q = query.value;
  if (!q) return remoteRows.value;
  return remoteRows.value.filter((r) => r.full.toLowerCase().includes(q));
});

const activeSelectable = computed(() =>
  activeTab.value === "local"
    ? filteredLocalRows.value.filter((r) => !r.disabled).map((r) => r.name)
    : filteredRemoteRows.value.filter((r) => !r.disabled).map((r) => r.full),
);
const activeSelectedSet = computed(
  () => new Set(activeTab.value === "local" ? selectedLocal.value : selectedRemote.value),
);
const allVisibleSelected = computed(
  () =>
    activeSelectable.value.length > 0 &&
    activeSelectable.value.every((x) => activeSelectedSet.value.has(x)),
);
const toggleLabel = computed(() =>
  allVisibleSelected.value ? t("branches.batchDelete.clearAll") : t("branches.batchDelete.selectAll"),
);

const selectedCount = computed(() => selectedLocal.value.length + selectedRemote.value.length);
const canSubmit = computed(
  () => phase.value === "select" && mergedLoaded.value && selectedCount.value > 0 && !props.busy,
);

function toggleVisible() {
  const visible = activeSelectable.value;
  if (!visible.length) return;
  const visibleSet = new Set(visible);
  if (activeTab.value === "local") {
    selectedLocal.value = allVisibleSelected.value
      ? selectedLocal.value.filter((x) => !visibleSet.has(x))
      : [...new Set([...selectedLocal.value, ...visible])];
    return;
  }
  selectedRemote.value = allVisibleSelected.value
    ? selectedRemote.value.filter((x) => !visibleSet.has(x))
    : [...new Set([...selectedRemote.value, ...visible])];
}

function onLocalChange(row: LocalRow, e: Event) {
  if (row.disabled) return;
  const on = (e.target as HTMLInputElement).checked;
  selectedLocal.value = on
    ? [...new Set([...selectedLocal.value, row.name])]
    : selectedLocal.value.filter((x) => x !== row.name);
}

function onRemoteChange(row: RemoteRow, e: Event) {
  if (row.disabled) return;
  const on = (e.target as HTMLInputElement).checked;
  selectedRemote.value = on
    ? [...new Set([...selectedRemote.value, row.full])]
    : selectedRemote.value.filter((x) => x !== row.full);
}

function buildRequest(): BatchDeleteRequest | null {
  const s = props.session;
  if (!s) return null;
  const localSet = new Set(selectedLocal.value);
  const remoteSet = new Set(selectedRemote.value);
  const local: BatchDeleteLocalTarget[] = s.localNames
    .filter(
      (n) =>
        localSet.has(n) &&
        n !== s.currentBranch &&
        !Object.prototype.hasOwnProperty.call(s.ownedElsewhere, n),
    )
    .map((n) => ({ name: n, merged: mergedSet.value.has(n) }));
  const remote: BatchDeleteRemoteTarget[] = [];
  for (const full of s.remoteNames) {
    if (!remoteSet.has(full)) continue;
    const parts = splitRemoteBranch(full);
    if (!parts || isProtectedRemoteBranch(parts.short)) continue;
    remote.push({ full, remote: parts.remote, short: parts.short });
  }
  return { force: force.value, local, remote };
}

function submit() {
  if (!canSubmit.value) return;
  const req = buildRequest();
  if (!req || req.local.length + req.remote.length === 0) return;
  emit("execute", req);
}

function retryFailed() {
  if (props.busy || failedCount.value === 0) return;
  emit("retry", force.value);
}

function requestClose() {
  if (phase.value === "running") return;
  open.value = false;
}
</script>

<template>
  <Transition name="dlg">
    <div
      v-if="open && session"
      ref="rootEl"
      v-trap
      class="fixed inset-0 z-40 grid place-items-center bg-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-batch-delete-title"
      @click.self="requestClose"
    >
      <div class="dialog-shell w-dlg-lg surface rounded-lg pop-in">
        <header class="dialog-header flex items-start gap-3">
          <div class="min-w-0 flex-1">
            <div id="dlg-batch-delete-title" class="dialog-title">{{ t("branches.batchDelete.title") }}</div>
            <div class="mt-1 truncate text-xs text-muted-foreground" :title="repoName">{{ repoName }}</div>
          </div>
          <Button
            variant="quiet"
            size="sm"
            class="h-7 w-7 shrink-0 px-0"
            :aria-label="t('branches.batchDelete.close')"
            :disabled="phase === 'running'"
            @click="requestClose"
          >
            <X class="size-3.5" aria-hidden="true" />
          </Button>
        </header>

        <!-- 选择清单 -->
        <div v-if="phase === 'select'" class="dialog-body flex flex-col gap-3">
          <div class="flex items-center gap-1 border-b border-border" role="tablist" :aria-label="t('branches.batchDelete.tabListLabel')">
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'local'"
              class="-mb-px h-7 cursor-pointer border-b-2 px-2 text-sm transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1"
              :class="activeTab === 'local' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
              @click="activeTab = 'local'"
            >
              {{ t("branches.batchDelete.tabLocal", { count: localNames.length }) }}
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeTab === 'remote'"
              class="-mb-px h-7 cursor-pointer border-b-2 px-2 text-sm transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1"
              :class="activeTab === 'remote' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
              @click="activeTab = 'remote'"
            >
              {{ t("branches.batchDelete.tabRemote", { count: remoteNames.length }) }}
            </button>
          </div>

          <div
            v-if="activeTab === 'remote'"
            class="flex items-start gap-2 rounded-sm border border-destructive/40 px-3 py-2 text-xs leading-relaxed text-foreground"
            :style="{ backgroundColor: 'color-mix(in srgb, var(--destructive) 12%, transparent)' }"
          >
            <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden="true" />
            <span>{{ t("branches.batchDelete.remoteWarning") }}</span>
          </div>

          <div class="flex items-center gap-2">
            <Input
              v-focus
              v-model="filter"
              class="min-w-0 flex-1"
              :aria-label="t('branches.batchDelete.filterLabel')"
              :placeholder="t('branches.batchDelete.filterPlaceholder')"
            />
            <Button variant="secondary" size="sm" :disabled="activeSelectable.length === 0" @click="toggleVisible">
              {{ toggleLabel }}
            </Button>
          </div>

          <!-- 本地列表 -->
          <div
            v-if="activeTab === 'local'"
            class="max-h-[min(46vh,360px)] overflow-y-auto rounded-sm border border-border"
            role="group"
            :aria-label="t('branches.batchDelete.localListLabel')"
          >
            <div
              v-if="filteredLocalRows.length === 0"
              class="grid h-[calc(var(--row-h-group)*2)] place-items-center px-3 text-xs text-muted-foreground"
            >
              {{ localRows.length ? t("branches.batchDelete.noMatch") : t("branches.batchDelete.emptyLocal") }}
            </div>
            <template v-else>
              <label
                v-for="row in filteredLocalRows"
                :key="row.name"
                class="flex h-[var(--row-h-group)] items-center gap-2 border-b border-border/60 px-2 text-sm last:border-b-0"
                :class="row.disabled ? 'cursor-default text-muted-foreground' : 'cursor-pointer hover:bg-hover'"
                :title="row.statusTitle || row.name"
              >
                <input
                  type="checkbox"
                  class="size-3.5 shrink-0 cursor-pointer accent-[var(--primary)] focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1 disabled:cursor-not-allowed"
                  :checked="selectedLocal.includes(row.name)"
                  :disabled="row.disabled"
                  @change="onLocalChange(row, $event)"
                />
                <span class="min-w-0 flex-1 truncate" :title="row.name">{{ row.name }}</span>
                <span
                  v-if="row.status"
                  class="shrink-0 text-2xs"
                  :class="row.tone === 'danger' ? 'text-destructive' : 'text-muted-foreground'"
                  :title="row.statusTitle"
                >
                  {{ row.status }}
                </span>
              </label>
            </template>
          </div>

          <!-- 远程列表 -->
          <div
            v-else
            class="max-h-[min(46vh,360px)] overflow-y-auto rounded-sm border border-border"
            role="group"
            :aria-label="t('branches.batchDelete.remoteListLabel')"
          >
            <div
              v-if="filteredRemoteRows.length === 0"
              class="grid h-[calc(var(--row-h-group)*2)] place-items-center px-3 text-xs text-muted-foreground"
            >
              {{ remoteRows.length ? t("branches.batchDelete.noMatch") : t("branches.batchDelete.emptyRemote") }}
            </div>
            <template v-else>
              <label
                v-for="row in filteredRemoteRows"
                :key="row.full"
                class="flex h-[var(--row-h-group)] items-center gap-2 border-b border-border/60 px-2 text-sm last:border-b-0"
                :class="row.disabled ? 'cursor-default text-muted-foreground' : 'cursor-pointer hover:bg-hover'"
                :title="row.full"
              >
                <input
                  type="checkbox"
                  class="size-3.5 shrink-0 cursor-pointer accent-[var(--primary)] focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1 disabled:cursor-not-allowed"
                  :checked="selectedRemote.includes(row.full)"
                  :disabled="row.disabled"
                  @change="onRemoteChange(row, $event)"
                />
                <span class="min-w-0 flex-1 truncate" :title="row.full">{{ row.full }}</span>
                <span
                  v-if="selectedRemote.includes(row.full) && row.localKept"
                  class="shrink-0 text-2xs text-muted-foreground"
                >
                  {{ t("branches.batchDelete.localKept") }}
                </span>
                <span v-if="row.status" class="shrink-0 text-2xs text-muted-foreground">{{ row.status }}</span>
              </label>
            </template>
          </div>
        </div>

        <!-- 执行进度 -->
        <div v-else-if="phase === 'running'" class="dialog-body flex flex-col gap-3">
          <div class="flex items-center gap-2 text-sm">
            <Spinner :size="14" />
            <span class="font-medium">{{ t("branches.batchDelete.runningHeading") }}</span>
          </div>
          <div class="max-h-[min(46vh,360px)] overflow-y-auto rounded-sm border border-border">
            <div
              v-for="item in progress.pending"
              :key="item.id"
              class="flex h-[var(--row-h-group)] items-center gap-2 border-b border-border/60 px-2 text-sm text-muted-foreground last:border-b-0"
            >
              <span class="min-w-0 flex-1 truncate" :title="item.display">{{ item.display }}</span>
            </div>
          </div>
        </div>

        <!-- 结果 -->
        <div v-else class="dialog-body flex flex-col gap-3">
          <div class="flex items-baseline justify-between gap-2">
            <div class="text-sm font-medium">{{ t("branches.batchDelete.resultHeading") }}</div>
            <span class="text-xs tabular-nums text-muted-foreground">
              {{ t("branches.batchDelete.resultSummary", { ok: okCount, failed: failedCount }) }}
            </span>
          </div>
          <div
            class="max-h-[min(46vh,360px)] overflow-y-auto rounded-sm border border-border"
            role="list"
            :aria-label="t('branches.batchDelete.resultListLabel')"
          >
            <div
              v-for="row in results"
              :key="row.id"
              role="listitem"
              class="flex min-h-[var(--row-h-group)] items-center gap-2 border-b border-border/60 px-2 py-1 last:border-b-0 text-sm"
            >
              <CheckCircle2 v-if="row.ok" class="size-3.5 shrink-0 text-[var(--c-add)]" aria-hidden="true" />
              <TriangleAlert v-else class="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <div class="truncate" :title="row.display">{{ row.display }}</div>
                <div v-if="!row.ok && row.error" class="break-words text-2xs text-destructive">{{ row.error }}</div>
              </div>
              <span v-if="row.ok" class="shrink-0 text-2xs text-muted-foreground">
                {{ t("branches.batchDelete.resultOk") }}
              </span>
            </div>
          </div>
        </div>

        <!-- 底部固定区：选择态 -->
        <footer v-if="phase === 'select'" class="dialog-footer">
          <div class="mr-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <span class="text-xs tabular-nums text-muted-foreground">
              {{ t("branches.batchDelete.selectedCount", { count: selectedCount }) }}
            </span>
            <label
              v-if="activeTab === 'local'"
              class="flex cursor-pointer items-center gap-1.5 text-xs leading-relaxed"
            >
              <input
                v-model="force"
                type="checkbox"
                class="size-3.5 shrink-0 cursor-pointer accent-[var(--primary)] focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1"
              />
              <span>{{ t("branches.batchDelete.forceCheckbox") }}</span>
            </label>
          </div>
          <Button
            :variant="selectedCount ? 'destructive' : 'secondary'"
            size="sm"
            :disabled="!canSubmit"
            @click="submit"
          >
            {{ t("branches.batchDelete.deleteButton", { count: selectedCount }) }}
          </Button>
        </footer>

        <!-- 底部固定区：执行中 -->
        <footer v-else-if="phase === 'running'" class="dialog-footer">
          <span class="mr-auto text-xs tabular-nums text-muted-foreground">
            {{ t("branches.batchDelete.progress", { done: progress.done, total: progress.total }) }}
          </span>
        </footer>

        <!-- 底部固定区：结果态 -->
        <footer v-else class="dialog-footer">
          <label
            v-if="failedLocal"
            class="mr-auto flex cursor-pointer items-center gap-1.5 text-xs leading-relaxed"
          >
            <input
              v-model="force"
              type="checkbox"
              class="size-3.5 shrink-0 cursor-pointer accent-[var(--primary)] focus-visible:outline-2 focus-visible:outline-primary/60 focus-visible:outline-offset-1"
            />
            <span>{{ t("branches.batchDelete.forceCheckbox") }}</span>
          </label>
          <Button variant="ghost" size="sm" @click="requestClose">
            {{ t("branches.batchDelete.close") }}
          </Button>
          <Button
            v-if="failedCount > 0"
            variant="destructive"
            size="sm"
            :disabled="busy"
            @click="retryFailed"
          >
            {{ t("branches.batchDelete.retryFailed", { count: failedCount }) }}
          </Button>
        </footer>
      </div>
    </div>
  </Transition>
</template>
