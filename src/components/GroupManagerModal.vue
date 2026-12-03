<script setup lang="ts">
// 分组顺序、成员归属与持久化仍由 App 管理；此处只维护弹窗内的浏览和勾选状态。
import { computed, nextTick, ref, watch } from "vue";
import {
  Eye,
  EyeOff,
  Folder,
  FolderGit2,
  FolderPlus,
  GripVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "@lucide/vue";
import { VueDraggable } from "vue-draggable-plus";
import { Button, Input } from "@/components/ui";
import { t } from "@/i18n";

interface GroupRepo {
  path: string;
  name: string;
  group?: string;
}

const props = defineProps<{
  repos: GroupRepo[];
  currentRepo: string;
  highlighted: (group: string) => boolean;
  initialGroup?: string;
  /** 只隐藏标签栏入口，不改变分组和仓库归属。 */
  hidden: ReadonlySet<string>;
}>();

const emit = defineEmits<{
  close: [];
  create: [];
  rename: [group: string];
  delete: [group: string];
  "add-member": [group: string, path: string];
  "remove-member": [path: string];
  "add-members": [group: string, paths: string[]];
  "drag-member": [e: MouseEvent, path: string, name: string];
  "groups-change": [list: string[]];
  "toggle-hidden": [group: string];
}>();

const groups = defineModel<string[]>("groupList", { required: true });
type MemberView = "members" | "add";
const expanded = ref("");
const memberView = ref<MemberView>("members");
const search = ref("");
const picked = ref<Set<string>>(new Set());
const membersTab = ref<HTMLButtonElement | null>(null);
const addTab = ref<HTMLButtonElement | null>(null);

watch(
  () => groups.value,
  (list) => {
    if (list.includes(expanded.value)) return;
    const want = props.initialGroup;
    expanded.value = want && list.includes(want) ? want : (list[0] ?? "");
  },
  { immediate: true },
);
watch(expanded, () => {
  picked.value = new Set();
  search.value = "";
  memberView.value = "members";
});

const memberCount = (g: string) => props.repos.filter((r) => r.group === g).length;
const groupActive = (g: string) => props.repos.some((r) => r.group === g && r.path === props.currentRepo);
const ungrouped = computed(() => props.repos.filter((r) => !r.group).length);
const members = computed(() => props.repos.filter((r) => r.group === expanded.value));
const available = computed(() => props.repos.filter((r) => r.group !== expanded.value));
const matchSearch = (r: GroupRepo): boolean => {
  const q = search.value.trim().toLowerCase();
  return !q || r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q);
};
const candidates = computed(() => available.value.filter(matchSearch));
const membersShown = computed(() => members.value.filter(matchSearch));
// 选择与搜索独立：隐藏在其他搜索结果中的选择仍要参与数量与跨组提示。
const pickedRepos = computed(() => available.value.filter((r) => picked.value.has(r.path)));
const pickedFromOther = computed(() => pickedRepos.value.filter((r) => r.group).length);
const allPicked = computed(
  () => candidates.value.length > 0 && candidates.value.every((r) => picked.value.has(r.path)),
);
const somePicked = computed(
  () => !allPicked.value && candidates.value.some((r) => picked.value.has(r.path)),
);

function switchView(view: MemberView) {
  if (memberView.value === view) return;
  memberView.value = view;
  search.value = "";
  nextTick(() => (view === "members" ? membersTab.value : addTab.value)?.focus());
}
function onSortKeydown(e: KeyboardEvent, group: string) {
  if (e.isComposing || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
  e.preventDefault();
  const from = groups.value.indexOf(group);
  const to = from + (e.key === "ArrowUp" ? -1 : 1);
  if (from < 0 || to < 0 || to >= groups.value.length) return;
  const next = [...groups.value];
  const moved = next.splice(from, 1)[0]!;
  next.splice(to, 0, moved);
  groups.value = next;
  emit("groups-change", next);
  const handle = e.currentTarget as HTMLElement | null;
  nextTick(() => handle?.focus());
}
function onViewKeydown(e: KeyboardEvent) {
  if (e.isComposing || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
  e.preventDefault();
  const next: MemberView = e.key === "Home" ? "members" : e.key === "End" ? "add" : memberView.value === "members" ? "add" : "members";
  switchView(next);
  (next === "members" ? membersTab.value : addTab.value)?.focus();
}
function togglePick(path: string) {
  const next = new Set(picked.value);
  next.has(path) ? next.delete(path) : next.add(path);
  picked.value = next;
}
function toggleAll() {
  const next = new Set(picked.value);
  for (const r of candidates.value) {
    if (allPicked.value) next.delete(r.path);
    else next.add(r.path);
  }
  picked.value = next;
}
function commitPicked() {
  const paths = pickedRepos.value.map((r) => r.path);
  if (!paths.length || !expanded.value) return;
  emit("add-members", expanded.value, paths);
  picked.value = new Set();
  search.value = "";
  memberView.value = "members";
  nextTick(() => membersTab.value?.focus());
}
</script>

<template>
  <div
    v-trap
    class="fixed inset-0 z-40 grid place-items-center bg-scrim"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dlg-group-mgr-title"
    @click.self="emit('close')"
  >
    <div class="group-manager surface pop-in flex h-[600px] max-h-[calc(100vh-4rem)] w-[840px] max-w-[95vw] flex-col overflow-hidden rounded-lg">
      <header class="flex shrink-0 items-center gap-3 border-b border-border px-5 py-3">
        <FolderPlus class="size-5 shrink-0 text-primary" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <div id="dlg-group-mgr-title" class="text-base font-semibold">{{ t('shell.groupManager.title') }}</div>
          <div class="mt-0.5 text-xs text-muted-foreground">{{ t('shell.groupManager.subtitle') }}</div>
        </div>
        <Button variant="quiet" size="icon" :aria-label="t('shell.groupManager.close')" @click="emit('close')">
          <X class="size-4" />
        </Button>
      </header>

      <div class="flex min-h-0 flex-1">
        <aside class="group-manager-sidebar flex w-[216px] max-w-[36%] shrink-0 flex-col border-r border-border bg-card" :aria-label="t('shell.groupManager.groupList')">
          <div class="flex shrink-0 items-center gap-2 px-3 py-2.5">
            <span class="text-xs font-semibold text-muted-foreground">{{ t('shell.groupManager.groups') }}</span>
            <span class="text-xs tabular-nums text-muted-foreground">{{ groups.length }}</span>
            <Button variant="ghost" size="sm" class="ml-auto h-7 gap-1 px-2 text-xs" @click="emit('create')">
              <Plus class="size-3.5" /> {{ t('shell.groupManager.create') }}
            </Button>
          </div>
          <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            <div v-if="!groups.length" class="px-2 py-6 text-center text-xs leading-relaxed text-muted-foreground">
              {{ t('shell.groupManager.emptyGroups') }}
            </div>
            <VueDraggable
              v-model="groups"
              :animation="150"
              :force-fallback="true"
              fallback-class="opacity-70"
              handle=".mgr-group-handle"
              tag="div"
              @update:model-value="emit('groups-change', $event)"
            >
              <div
                v-for="g in groups"
                :key="g"
                :data-mgr-group="g"
                class="mb-1 flex items-center gap-1 rounded-sm px-1 transition-colors duration-fast"
                :class="[expanded === g ? 'bg-row-selected' : 'hover:bg-hover', highlighted(g) && 'ring-1 ring-primary/60']"
              >
                <button type="button" class="mgr-group-handle grid size-5 shrink-0 cursor-grab place-items-center rounded-xs text-muted-foreground hover:text-foreground focus-visible:text-foreground" :title="t('shell.groupManager.dragTitle')" :aria-label="t('shell.groupManager.moveGroup', { name: g })" @keydown="onSortKeydown($event, g)">
                  <GripVertical class="size-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2 pr-1 text-left text-sm select-none"
                  :aria-pressed="expanded === g"
                  :title="hidden.has(g) ? t('shell.groupManager.hiddenGroupTitle', { name: g }) : g"
                  @click="expanded = g"
                >
                  <Folder class="size-4 shrink-0" :class="expanded === g ? 'text-primary' : 'text-muted-foreground'" aria-hidden="true" />
                  <span class="min-w-0 flex-1 truncate" :class="expanded === g && 'font-semibold'">{{ g }}</span>
                  <EyeOff v-if="hidden.has(g)" class="size-3 shrink-0" :aria-label="t('shell.groupManager.hidden')" />
                  <span v-if="groupActive(g)" class="size-1.5 shrink-0 rounded-full bg-primary" :title="t('shell.groupManager.currentGroup')" />
                  <span class="shrink-0 text-xs tabular-nums" :class="expanded === g ? 'text-foreground' : 'text-muted-foreground'">{{ memberCount(g) }}</span>
                </button>
              </div>
            </VueDraggable>
          </div>
          <div class="shrink-0 space-y-1 border-t border-border px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
            <div>{{ t('shell.groupManager.dragHint') }}</div>
            <div class="tabular-nums">{{ t('shell.groupManager.repoStats', { count: repos.length, ungrouped }) }}</div>
          </div>
        </aside>

        <section class="flex min-w-0 flex-1 flex-col" :aria-label="t('shell.groupManager.repoSection')">
          <template v-if="expanded">
            <div class="shrink-0 px-4 pt-4">
              <div class="flex items-start gap-2">
                <div class="min-w-0 flex-1">
                  <div class="truncate text-base font-semibold" :title="expanded">{{ expanded }}</div>
                  <div class="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {{ hidden.has(expanded) ? t('shell.groupManager.groupHiddenNote') : t('shell.groupManager.groupVisibleNote') }}
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-0.5">
                  <Button variant="quiet" size="icon" class="size-7" :title="t('shell.groupManager.renameTitle')" :aria-label="t('shell.groupManager.renameGroup', { name: expanded })" @click="emit('rename', expanded)">
                    <Pencil class="size-3.5" />
                  </Button>
                  <Button variant="quiet" size="icon" class="size-7" :title="hidden.has(expanded) ? t('shell.groupManager.showInBar') : t('shell.groupManager.hideInBar')" :aria-label="hidden.has(expanded) ? t('shell.groupManager.showGroup', { name: expanded }) : t('shell.groupManager.hideGroup', { name: expanded })" @click="emit('toggle-hidden', expanded)">
                    <EyeOff v-if="hidden.has(expanded)" class="size-3.5" />
                    <Eye v-else class="size-3.5" />
                  </Button>
                  <Button variant="quiet" size="icon" class="size-7 hover:text-destructive" :title="t('shell.groupManager.deleteTitle')" :aria-label="t('shell.groupManager.deleteGroup', { name: expanded })" @click="emit('delete', expanded)">
                    <Trash2 class="size-3.5" />
                  </Button>
                </div>
              </div>
              <div class="mt-3 flex gap-5 border-b border-border" role="tablist" :aria-label="t('shell.groupManager.tabs')">
                <button
                  id="group-manager-members-tab"
                  ref="membersTab"
                  type="button"
                  role="tab"
                  aria-controls="group-manager-repos"
                  :aria-selected="memberView === 'members'"
                  :tabindex="memberView === 'members' ? 0 : -1"
                  class="flex cursor-pointer items-center gap-1.5 border-b-2 py-2 text-sm transition-colors duration-fast"
                  :class="memberView === 'members' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
                  @click="switchView('members')"
                  @keydown="onViewKeydown"
                >
                  {{ t('shell.groupManager.membersTab') }} <span class="rounded-xs bg-muted px-1.5 text-xs tabular-nums">{{ members.length }}</span>
                </button>
                <button
                  id="group-manager-add-tab"
                  ref="addTab"
                  type="button"
                  role="tab"
                  aria-controls="group-manager-repos"
                  :aria-selected="memberView === 'add'"
                  :tabindex="memberView === 'add' ? 0 : -1"
                  class="flex cursor-pointer items-center gap-1.5 border-b-2 py-2 text-sm transition-colors duration-fast"
                  :class="memberView === 'add' ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
                  @click="switchView('add')"
                  @keydown="onViewKeydown"
                >
                  {{ t('shell.groupManager.addTab') }} <span class="rounded-xs bg-muted px-1.5 text-xs tabular-nums">{{ available.length }}</span>
                </button>
              </div>
              <div class="relative my-3">
                <Search class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input v-model="search" class="h-8 pr-8 pl-8 text-sm" :placeholder="memberView === 'members' ? t('shell.groupManager.searchMembers') : t('shell.groupManager.searchCandidates')" :aria-label="t('shell.groupManager.searchRepos')" />
                <button v-if="search" type="button" class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-xs p-0.5 text-muted-foreground hover:text-foreground" :aria-label="t('shell.groupManager.clearSearch')" @click="search = ''">
                  <X class="size-3.5" />
                </button>
              </div>
            </div>

            <div id="group-manager-repos" class="min-h-0 flex-1 overflow-y-auto px-4 pb-3" role="tabpanel" :aria-labelledby="memberView === 'members' ? 'group-manager-members-tab' : 'group-manager-add-tab'">
              <template v-if="memberView === 'members'">
                <div v-if="membersShown.length" class="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <span class="min-w-0 flex-1">{{ t('shell.groupManager.dragToGroup') }}</span>
                  <Button variant="ghost" size="sm" class="h-6 gap-1 px-1.5 text-xs" @click="switchView('add')"><Plus class="size-3" /> {{ t('shell.groupManager.addTab') }}</Button>
                </div>
                <div
                  v-for="r in membersShown"
                  :key="r.path"
                  class="mb-1 flex items-start gap-2.5 rounded-sm px-2.5 py-2.5 transition-colors duration-fast hover:bg-hover"
                  :title="t('shell.groupManager.dragMemberHint', { path: r.path })"
                  @mousedown="emit('drag-member', $event, r.path, r.name)"
                >
                  <FolderGit2 class="mt-0.5 size-4 shrink-0" :class="r.path === currentRepo ? 'text-primary' : 'text-muted-foreground'" aria-hidden="true" />
                  <div class="min-w-0 flex-1">
                    <div class="flex min-w-0 items-center gap-2">
                      <span class="min-w-0 truncate text-sm font-medium">{{ r.name }}</span>
                      <span v-if="r.path === currentRepo" class="shrink-0 rounded-xs bg-muted px-1.5 text-2xs text-muted-foreground">{{ t('shell.groupManager.current') }}</span>
                    </div>
                    <div class="mt-0.5 truncate text-xs text-muted-foreground" :title="r.path">{{ r.path }}</div>
                  </div>
                  <Button variant="quiet" size="icon" class="size-7 shrink-0" :title="t('shell.groupManager.removeTitle')" :aria-label="t('shell.groupManager.removeRepo', { name: r.name })" @mousedown.stop @click="emit('remove-member', r.path)">
                    <X class="size-3.5" />
                  </Button>
                </div>
                <div v-if="!membersShown.length" class="flex min-h-[180px] flex-col items-center justify-center gap-2 px-4 text-center">
                  <FolderGit2 class="mb-1 size-7 text-muted-foreground" aria-hidden="true" />
                  <div class="text-sm font-medium">{{ search.trim() ? t('shell.groupManager.noMatch') : t('shell.groupManager.noMembers') }}</div>
                  <div class="text-xs leading-relaxed text-muted-foreground">{{ search.trim() ? t('shell.groupManager.tryOther') : t('shell.groupManager.addFromRepos') }}</div>
                  <Button variant="ghost" size="sm" class="mt-1" @click="search.trim() ? search = '' : switchView('add')">{{ search.trim() ? t('shell.groupManager.clearSearch') : t('shell.groupManager.addTab') }}</Button>
                </div>
              </template>

              <template v-else>
                <div v-if="candidates.length" class="mb-2 flex items-center justify-between gap-2 px-2.5 text-xs text-muted-foreground">
                  <label class="flex cursor-pointer items-center gap-2 py-1">
                    <input type="checkbox" class="size-3.5 accent-[var(--primary)]" :checked="allPicked" :indeterminate="somePicked" :aria-label="t('shell.groupManager.selectAllResults')" @change="toggleAll" />
                    {{ search.trim() ? t('shell.groupManager.selectAllMatched') : t('shell.groupManager.selectAllAvailable') }}
                  </label>
                  <span class="shrink-0 tabular-nums">{{ t('shell.groupManager.resultCount', { count: candidates.length }) }}</span>
                </div>
                <label
                  v-for="r in candidates"
                  :key="r.path"
                  class="mb-1 flex cursor-pointer items-start gap-2.5 rounded-sm px-2.5 py-2.5 transition-colors duration-fast"
                  :class="picked.has(r.path) ? 'bg-row-selected' : 'hover:bg-hover'"
                >
                  <input type="checkbox" class="mt-1 size-3.5 shrink-0 accent-[var(--primary)]" :checked="picked.has(r.path)" :aria-label="t('shell.groupManager.selectRepo', { name: r.name })" @change="togglePick(r.path)" />
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-sm font-medium">{{ r.name }}</div>
                    <div class="mt-0.5 truncate text-xs" :class="picked.has(r.path) ? 'text-foreground' : 'text-muted-foreground'" :title="r.path">{{ r.path }}</div>
                  </div>
                  <span class="group-manager-origin mt-0.5 max-w-[110px] shrink-0 truncate rounded-xs bg-muted px-1.5 py-0.5 text-2xs" :class="picked.has(r.path) ? 'text-foreground' : 'text-muted-foreground'" :title="r.group ? t('shell.groupManager.willMoveFrom', { group: r.group }) : t('shell.groupManager.notGrouped')">{{ r.group ? t('shell.groupManager.fromGroup', { group: r.group }) : t('shell.groupManager.notGrouped') }}</span>
                </label>
                <div v-if="!candidates.length" class="flex min-h-[180px] flex-col items-center justify-center gap-2 px-4 text-center">
                  <FolderGit2 class="mb-1 size-7 text-muted-foreground" aria-hidden="true" />
                  <div class="text-sm font-medium">{{ search.trim() ? t('shell.groupManager.noMatch') : repos.length ? t('shell.groupManager.allInGroup') : t('shell.groupManager.noRepos') }}</div>
                  <div class="text-xs leading-relaxed text-muted-foreground">{{ search.trim() ? t('shell.groupManager.tryOther') : t('shell.groupManager.openMore') }}</div>
                  <Button v-if="search.trim()" variant="ghost" size="sm" class="mt-1" @click="search = ''">{{ t('shell.groupManager.clearSearch') }}</Button>
                </div>
              </template>
            </div>
          </template>

          <div v-else class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <FolderPlus class="size-8 text-muted-foreground" aria-hidden="true" />
            <div class="text-base font-semibold">{{ t('shell.groupManager.emptyTitle') }}</div>
            <div class="max-w-[280px] text-sm leading-relaxed text-muted-foreground">{{ t('shell.groupManager.emptyDesc') }}</div>
            <Button class="mt-1" @click="emit('create')"><Plus class="size-3.5" /> {{ t('shell.groupManager.createGroup') }}</Button>
          </div>
        </section>
      </div>

      <footer class="flex shrink-0 flex-wrap items-center gap-3 border-t border-border px-4 py-3">
        <div class="min-w-0 flex-1 text-xs leading-relaxed" aria-live="polite" aria-atomic="true">
          <template v-if="pickedRepos.length">
            <div class="flex flex-wrap items-center gap-x-2">
              <span class="font-medium tabular-nums">{{ t('shell.groupManager.pickedCount', { count: pickedRepos.length }) }}</span>
              <button type="button" class="cursor-pointer text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" @click="picked = new Set()">{{ t('shell.groupManager.clearPicked') }}</button>
            </div>
            <div v-if="pickedFromOther" class="mt-0.5 text-muted-foreground">{{ t('shell.groupManager.pickedFromOther', { count: pickedFromOther }) }}</div>
          </template>
          <span v-else class="text-muted-foreground">{{ memberView === 'add' && expanded ? t('shell.groupManager.addHint') : t('shell.groupManager.liveHint') }}</span>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <Button :variant="memberView === 'add' || pickedRepos.length ? 'secondary' : 'default'" @click="emit('close')">{{ t('common.close') }}</Button>
          <Button v-if="expanded && (memberView === 'add' || pickedRepos.length)" variant="default" :disabled="!pickedRepos.length" @click="commitPicked">{{ t('shell.groupManager.addSelected') }}<span v-if="pickedRepos.length" class="tabular-nums">{{ t('shell.groupManager.addSelectedCount', { count: pickedRepos.length }) }}</span></Button>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
@media (max-width: 640px) {
  .group-manager-sidebar {
    width: 168px;
  }
  .group-manager-origin {
    max-width: 76px;
  }
}
</style>
