<script setup lang="ts">
// 工作树管理：列出 / 新建 / 移除 / 清理失效记录。
//
// 打开与数据都留在 App.vue：弹窗只负责渲染与 emit，
// 这样 overlayLayers.worktree 与 Esc 分层关闭才不会失联。
//
// 写操作的失败文案、确认框、切走再删的顺序全在 App —— 这里只管「用户想干什么」。
import { computed, ref, watch } from "vue";
import { open as pickDirectory } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, FolderGit2, GitBranch, Lock, Plus, Trash2 } from "@lucide/vue";
import { Badge, Button, Input, Select, Spinner, Tooltip } from "@/components/ui";
import { FLAG_LABEL, type WorktreeRow } from "@/lib/worktree";
import { t } from "@/i18n";

const open = defineModel<boolean>("open", { required: true });

const props = defineProps<{
  rows: WorktreeRow[];
  loading: boolean;
  /** 当前正在浏览的仓库路径（用来标「当前」并禁用它自己的切换按钮） */
  currentRepo: string;
  /** 已打开为选项卡的路径集合：这些行不去"添加"，直接切过去 */
  openedPaths: ReadonlySet<string>;
  /** 本地分支；occupiedBy 有值表示已在别的目录检出（这类不能选，选了必然失败） */
  branches: { name: string; occupiedBy?: string }[];
  /** 按分支名算默认目录（App 用 suggestWorktreePath 实现） */
  suggestFor: (branch: string) => string;
  /** 写操作进行中：新建 / 移除 / 清理期间禁用相关按钮 */
  busy: boolean;
}>();

const emit = defineEmits<{
  /** 切到该目录（App 负责：已打开就 activate，没打开就 addRepo + activate） */
  "open-worktree": [path: string];
  refresh: [];
  add: [{ path: string; branch: string; create: boolean; base: string; detach: boolean }];
  remove: [path: string];
  prune: [];
}>();

const live = computed(() => props.rows.filter((r) => !r.broken));
const broken = computed(() => props.rows.filter((r) => r.broken));

function isCurrent(r: WorktreeRow) {
  return props.openedPaths.has(r.path) && r.path === props.currentRepo;
}
function isMain(r: WorktreeRow) {
  return r.is_main === true;
}

// 分支格：detached 与 locked 要能同时看见 —— 它们是两件事，不能互相顶掉
function branchText(r: WorktreeRow) {
  if (r.occupiedBranch) return r.occupiedBranch;
  return r.detached ? t("history.worktree.noBranch") : "—";
}

// ---- 新建表单 ----
const formOpen = ref(false);
const fPath = ref("");
const fBranch = ref("");
const fCreate = ref(false);
const fBase = ref("");
const fDetach = ref(false);
// 用户手改过路径之后，就不再跟着分支名自动改 —— 否则改了分支会把刚填的目录冲掉
const pathTouched = ref(false);

const freeBranches = computed(() => props.branches.filter((b) => !b.occupiedBy));
const occupiedCount = computed(() => props.branches.length - freeBranches.value.length);
const branchOptions = computed(() => [
  { value: "", label: t("history.worktree.branchInfer") },
  ...freeBranches.value.map((b) => ({ value: b.name, label: b.name })),
]);

function openForm() {
  formOpen.value = true;
  fBranch.value = "";
  fCreate.value = false;
  fBase.value = "";
  fDetach.value = false;
  fPath.value = props.suggestFor("");
  pathTouched.value = false;
}
function closeForm() {
  formOpen.value = false;
}
// 分支 / 新建开关一变，默认目录跟着走（除非用户已经手填）
watch([fBranch, fCreate], () => {
  if (!pathTouched.value) fPath.value = props.suggestFor(fBranch.value.trim());
});

const canSubmit = computed(
  () =>
    !props.busy &&
    fPath.value.trim().length > 0 &&
    (fDetach.value || !fCreate.value || fBranch.value.trim().length > 0),
);

function submit() {
  if (!canSubmit.value) return;
  emit("add", {
    path: fPath.value.trim(),
    branch: fBranch.value.trim(),
    create: fCreate.value,
    base: fBase.value.trim(),
    detach: fDetach.value,
  });
}

async function browse() {
  try {
    const dir = await pickDirectory({ directory: true, multiple: false });
    if (typeof dir === "string" && dir) {
      fPath.value = dir;
      pathTouched.value = true;
    }
  } catch {
    /* 用户取消或对话框起不来：保持原值，不弹错误 */
  }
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
      aria-labelledby="dlg-worktree-title"
      @click.self="open = false"
    >
      <div class="dialog-shell w-dlg-xl surface rounded-lg pop-in">
        <header class="dialog-header flex flex-wrap items-start justify-between gap-3">
          <div id="dlg-worktree-title" class="dialog-title">{{ t("history.worktree.title") }}</div>
          <div class="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" :disabled="busy" @click="openForm">
              <Plus class="size-3.5" />
              {{ t("history.worktree.new") }}
            </Button>
            <Button variant="ghost" size="sm" :disabled="loading || busy" @click="emit('refresh')">
              <Spinner v-if="loading" :size="12" />
              {{ t("common.refresh") }}
            </Button>
          </div>
        </header>
        <div class="dialog-body">
        <p class="mt-1 text-xs leading-relaxed text-muted-foreground">
          {{ t("history.worktree.introBefore") }}<code>.git</code>{{ t("history.worktree.introAfter") }}
        </p>

        <!-- 新建表单：展开在列表上方，不另开弹窗（同一件事不该分两个窗口） -->
        <section v-if="formOpen" class="mt-3 rounded-md border border-border bg-muted/30 p-3">
          <div class="mb-2 text-xs font-semibold text-foreground">{{ t("history.worktree.newTitle") }}</div>

          <div class="space-y-2">
            <div class="dialog-field">
              <label for="wt-path" class="text-xs text-muted-foreground">{{ t("history.worktree.targetDir") }}</label>
              <div class="flex items-center gap-1.5">
                <Input
                  id="wt-path"
                  v-model="fPath"
                  class="min-w-0 flex-1 font-mono text-xs"
                  :placeholder="t('history.worktree.targetPathPlaceholder')"
                  @input="pathTouched = true"
                />
                <Button variant="secondary" size="sm" class="shrink-0" :disabled="busy" @click="browse">
                  {{ t("history.worktree.browse") }}
                </Button>
              </div>
            </div>

            <div class="dialog-field">
              <label for="wt-branch" class="text-xs text-muted-foreground">{{ t("common.branch") }}</label>
              <Select
                v-if="!fDetach && !fCreate"
                id="wt-branch"
                v-model="fBranch"
                :label="t('history.worktree.branchSelectLabel')"
                :disabled="busy"
                :options="branchOptions"
              />
              <Input
                v-else-if="fCreate && !fDetach"
                id="wt-branch"
                v-model="fBranch"
                class="text-xs"
                :placeholder="t('history.worktree.branchPlaceholder')"
                :disabled="busy"
              />
              <p v-if="occupiedCount" class="mt-1 text-2xs leading-relaxed text-muted-foreground">
                {{ t("history.worktree.occupied", { count: occupiedCount }) }}
              </p>
            </div>

            <div v-if="fCreate && !fDetach" class="dialog-field">
              <label for="wt-base" class="text-xs text-muted-foreground">{{ t("history.worktree.startPoint") }}</label>
              <Input
                id="wt-base"
                v-model="fBase"
                class="text-xs"
                :placeholder="t('history.worktree.basePlaceholder')"
                :disabled="busy"
              />
            </div>

            <div class="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
              <label class="flex cursor-pointer items-center gap-1.5">
                <input v-model="fCreate" type="checkbox" :disabled="busy || fDetach" class="accent-[var(--primary)]" />
                {{ t("history.worktree.createBranch") }}
              </label>
              <label class="flex cursor-pointer items-center gap-1.5">
                <input v-model="fDetach" type="checkbox" :disabled="busy || fCreate" class="accent-[var(--primary)]" />
                {{ t("history.worktree.detached") }}
              </label>
            </div>
          </div>

          <div class="mt-3 flex justify-end gap-1.5">
            <Button variant="ghost" size="sm" :disabled="busy" @click="closeForm">{{ t("common.cancel") }}</Button>
            <Button variant="default" size="sm" :disabled="!canSubmit" @click="submit">
              <Spinner v-if="busy" :size="12" />
              {{ t("history.worktree.create") }}
            </Button>
          </div>
        </section>

        <div v-if="loading && !rows.length" class="grid h-28 place-items-center">
          <Spinner :label="t('history.loading')" />
        </div>
        <div
          v-else-if="!live.length"
          class="mt-3 grid h-24 place-items-center rounded-md border border-border-soft bg-background/40 text-xs text-muted-foreground"
        >
          {{ t("history.worktree.empty") }}
        </div>

        <div v-else class="mt-3 space-y-1 rounded-md border border-border-soft bg-background/40 p-1">
          <div
            v-for="r in live"
            :key="r.path"
            class="group/wt flex items-center gap-2 rounded-sm px-2 py-1.5 transition-colors duration-fast"
            :class="isCurrent(r) ? 'bg-row-selected' : 'hover:bg-hover'"
          >
            <component
              :is="r.is_main ? FolderGit2 : GitBranch"
              class="size-3.5 shrink-0"
              :class="isCurrent(r) ? 'text-primary' : 'text-muted-foreground'"
            />
            <div class="min-w-0 flex-1">
              <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                <span class="truncate text-xs font-medium">{{ r.name }}</span>
                <Badge v-if="isCurrent(r)" variant="info" class="shrink-0">{{ t("history.current") }}</Badge>
                <Badge v-if="r.is_main" variant="muted" class="shrink-0">
                  {{ FLAG_LABEL.main }}
                </Badge>
                <Tooltip v-if="r.locked" :text="r.lock_reason || t('history.worktree.lockNoReason')">
                  <Badge variant="warning" class="shrink-0">
                    <Lock class="size-2.5" />
                    {{ FLAG_LABEL.locked }}
                  </Badge>
                </Tooltip>
              </div>
              <div class="mt-0.5 flex items-center gap-1.5 text-xs" :class="isCurrent(r) ? 'text-foreground' : 'text-muted-foreground'">
                <span class="truncate font-mono" :title="r.path">{{ r.path }}</span>
              </div>
              <div class="mt-0.5 flex items-center gap-2 text-xs" :class="isCurrent(r) ? 'text-foreground' : 'text-muted-foreground'">
                <span class="truncate" :class="r.occupiedBranch ? '' : 'italic'">
                  {{ branchText(r) }}
                </span>
                <code class="shrink-0 font-mono">{{ r.shortHead }}</code>
              </div>
            </div>
            <Button
              v-if="!isCurrent(r)"
              variant="secondary"
              size="sm"
              class="shrink-0"
              @click="emit('open-worktree', r.path)"
            >
              {{ openedPaths.has(r.path) ? t("history.worktree.switch") : t("common.open") }}
            </Button>
            <!-- 主工作树与当前目录不给移除按钮：git 一定拒绝，按钮存在只会让人白点 -->
            <Tooltip
              v-if="!isMain(r) && !isCurrent(r)"
              :text="r.locked ? t('history.worktree.removeLockedTip') : t('history.worktree.removeTip')"
            >
              <Button
                variant="quiet"
                size="icon"
                class="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                :aria-label="t('history.worktree.removeAria', { name: r.name })"
                :disabled="busy || r.locked"
                @click="emit('remove', r.path)"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </Tooltip>
          </div>
        </div>

        <!-- 失效记录单独一栏：它们点不动，但必须让用户看见，否则「为什么分支还被占用」永远无解 -->
        <div v-if="broken.length" class="mt-3">
          <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <AlertTriangle class="size-3.5" />
            {{ t("history.worktree.brokenTitle") }}
          </div>
          <div class="mt-1 space-y-1 rounded-md border border-border-soft bg-background/40 p-1">
            <div
              v-for="r in broken"
              :key="r.path"
              class="flex items-start gap-2 rounded-sm px-2 py-1.5"
            >
              <AlertTriangle class="mt-0.5 size-3 shrink-0 opacity-70" />
              <div class="min-w-0 flex-1">
                <div class="truncate text-xs" :title="r.path">{{ r.path }}</div>
                <div class="mt-0.5 text-2xs text-muted-foreground">
                  {{ r.missing ? t("history.worktree.missing") : r.prunable_reason || t("history.worktree.invalid") }}
                  · {{ t("history.worktree.brokenSuffix") }}
                </div>
              </div>
            </div>
          </div>
          <div class="mt-1.5 flex items-center gap-2">
            <p class="min-w-0 flex-1 text-2xs text-muted-foreground">
              {{ t("history.worktree.pruneNote") }}
            </p>
            <Button variant="secondary" size="sm" class="shrink-0" :disabled="busy" @click="emit('prune')">
              {{ t("history.worktree.prune") }}
            </Button>
          </div>
        </div>

        </div>
        <footer class="dialog-footer">
          <span class="mr-auto min-w-0 flex-1 text-xs text-muted-foreground">
            {{ t("history.worktree.total", { count: rows.length }) }}
          </span>
          <Button variant="ghost" size="sm" @click="open = false">{{ t("common.close") }}</Button>
        </footer>
      </div>
    </div>
  </Transition>
</template>
