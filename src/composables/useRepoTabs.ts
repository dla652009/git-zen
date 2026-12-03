// 仓库选项卡与分组：数据模型、localStorage 持久化、标签栏顺序自愈、分组增删改。
//
// 从 App.vue 拆出来的第六批。取「数据层」不取「交互层」：分组下拉、管理弹窗的显隐、
// 拖拽高亮仍在 App —— 它们依赖 itemDrag 与 overlay 登记，留在一起比硬塞进这里清楚。
//
// 依赖方向是单向的：这里只认 `repo`（当前仓库路径），不认 activate / switchRepo。
// 「切到哪个仓库」是导航，属于会话层；这里只回答「标签栏该长什么样」。反过来做
// （composable 里调 activate）就会和 useRepoSession 互相依赖。
import { computed, ref, watch, type Ref } from "vue";
import { readJsonArray } from "../lib/safeJson.ts";
import { toast } from "../components/ui/toast.ts";
import { t } from "../i18n/index.ts";

/** 仓库选项卡。group 可选：扁平存进 gz.repos，无该字段 = 未分组 */
export interface RepoTab {
  path: string;
  name: string;
  group?: string;
}

export interface BarGroup {
  kind: "group";
  name: string;
}
export interface BarRepo {
  kind: "repo";
  path: string;
}
export type BarEntry = BarGroup | BarRepo;

export function useRepoTabs(opts: { repo: Ref<string> }) {
  const { repo } = opts;

  // ---- 选项卡 ----
  // 读 localStorage 一律经 lib/safeJson：坏数据（手改坏 / 旧版本形状）不该让 setup 抛错白屏
  const repos = ref<RepoTab[]>(readJsonArray<RepoTab>("gz.repos"));
  watch(repos, (v) => localStorage.setItem("gz.repos", JSON.stringify(v)), { deep: true });

  // 启动时确保当前仓库在列表里
  if (repo.value && !repos.value.some((r) => r.path === repo.value)) {
    repos.value.push({
      path: repo.value,
      name: repo.value.split(/[\\/]/).pop() || repo.value,
    });
  }

  // ---- 分组（书签文件夹模式）----
  // 分组以文件夹形式常驻标签栏，组内仓库只在点击文件夹弹出的下拉里出现；
  // 分组名录 gz.groups，标签栏顺序（文件夹+未分组仓库）存 gz.barOrder
  const groupList = ref<string[]>(readJsonArray<string>("gz.groups"));
  watch(groupList, (v) => localStorage.setItem("gz.groups", JSON.stringify(v)));

  // 隐藏的分组：只影响**标签栏是否显示那个文件夹**，组本身和组内仓库都照旧存在。
  // 单独存一个列表而不并进 groupList 的结构，是为了让「顺序」这件事只有一份来源 ——
  // 分组的拖拽排序全按 groupList 走，加了隐藏标记只会让排序逻辑跟着复杂。
  // 与 groupList 求交集在读取时做：分组删掉后又新建同名时，旧标记不该诈尸。
  const hiddenGroupsRaw = ref<string[]>(readJsonArray<string>("gz.hiddenGroups"));
  watch(hiddenGroupsRaw, (v) => localStorage.setItem("gz.hiddenGroups", JSON.stringify(v)));
  const hiddenGroups = computed(() => {
    const live = new Set(groupList.value);
    return new Set(hiddenGroupsRaw.value.filter((g) => live.has(g)));
  });
  function toggleGroupHidden(name: string) {
    if (hiddenGroups.value.has(name)) {
      hiddenGroupsRaw.value = hiddenGroupsRaw.value.filter((g) => g !== name);
      return;
    }
    hiddenGroupsRaw.value = [...hiddenGroupsRaw.value, name];
    // 组内仓库不占标签栏（只有文件夹），所以隐藏文件夹 = 连当前仓库的入口一起没了。
    // 不阻止（有人就是想收拾干净的标签栏），但必须说一句，否则像点坏了
    const inside = repos.value.some((r) => r.group === name && r.path === repo.value);
    if (inside) toast(t("session.toast.groupHidden", { name }), "info");
  }

  // ---- 标签栏顺序 ----
  const barOrder = ref<BarEntry[]>(readJsonArray<BarEntry>("gz.barOrder"));
  watch(barOrder, (v) => localStorage.setItem("gz.barOrder", JSON.stringify(v)), { deep: true });

  /**
   * 标签栏实际渲染的条目：从 barOrder 里滤掉隐藏的分组。
   *
   * 为什么要过这一层而不是在 barOrder 里删掉隐藏项：barOrder 的顺序是用户拖出来的，
   * 删掉再补回只能靠猜（连续隐藏两个相邻分组后就再也猜不准原位）。
   * 所以 barOrder 保留全部条目、渲染时过滤，恢复后原位出现。
   *
   * 只有用户**拖动过**才会走 set（纯隐藏/恢复不动 barOrder，隐藏项待在原位）。
   * 拖过之后 barOrder 里的隐藏项已经和可见项错位，只能按 groupList 顺序重新安置它们。
   */
  const visibleBarOrder = computed<BarEntry[]>({
    get: () => barOrder.value.filter((e) => e.kind !== "group" || !hiddenGroups.value.has(e.name)),
    set: (list) => {
      const hidden = new Set(
        barOrder.value
          .filter((e): e is BarGroup => e.kind === "group" && hiddenGroups.value.has(e.name))
          .map((e) => e.name),
      );
      if (!hidden.size) {
        barOrder.value = list;
        return;
      }
      // 把隐藏的分组插回「它在 groupList 顺序里该在的位置」：
      // 找拖拽结果里最后一个「在 groupList 中排在它前面、且可见」的分组，插到那之后。
      // 找不到（它排在最前）就插到最前。
      // 不按「原本在几个可见项之后」定位：那个算法在用户拖走锚点后会把它丢到很意外的
      // 位置（实测隐藏 G2、把 R1 拖到最前，恢复后 G2 会跑到 R1 后面）。
      const order = new Map(groupList.value.map((n, i) => [n, i]));
      const next = [...list];
      const restore = [...hidden].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
      for (const name of restore) {
        const self = order.get(name) ?? 0;
        let at = 0; // 默认插到最前
        for (let i = next.length - 1; i >= 0; i--) {
          const e = next[i]!;
          if (e.kind !== "group") continue;
          const idx = order.get(e.name);
          if (idx !== undefined && idx < self) {
            at = i + 1;
            break;
          }
        }
        next.splice(at, 0, { kind: "group", name });
      }
      barOrder.value = next;
    },
  });

  // 逐项比较，代替两次 JSON.stringify 全量序列化——syncBar 挂在 deep watcher 上，
  // 拖拽/重命名时会被反复触发，序列化整表在仓库多时是白白烧掉的
  function sameBar(a: BarEntry[], b: BarEntry[]): boolean {
    if (a.length !== b.length) return false;
    return a.every((e, i) => {
      const y = b[i];
      return e.kind === "group"
        ? y.kind === "group" && y.name === e.name
        : y.kind === "repo" && y.path === e.path;
    });
  }

  // 自愈同步：修剪已关闭仓库/已删除分组的条目，补上漏掉的新分组/新仓库（放末尾）。
  // barOrder 与渲染列表 1:1，拖拽映射始终成立
  function syncBar() {
    const groups = new Set(groupList.value);
    const byPath = new Map(repos.value.map((r) => [r.path, r]));
    // !!e：拖拽库在极端时序下可能往数组里写入脏值，这里兜底过滤防模板读 kind 炸。
    // **隐藏的分组仍然留在 barOrder 里**（渲染时才跳过）：位置是用户拖出来的，
    // 从数据里删掉再补回只能靠猜，隐藏两个相邻分组后就再也猜不准了。
    const next = barOrder.value.filter(
      (e): e is BarEntry =>
        !!e &&
        (e.kind === "group" ? groups.has(e.name) : byPath.has(e.path) && !byPath.get(e.path)!.group),
    );
    for (const g of groupList.value) {
      if (!next.some((e) => e.kind === "group" && e.name === g)) next.push({ kind: "group", name: g });
    }
    for (const r of repos.value) {
      if (!r.group && !next.some((e) => e.kind === "repo" && e.path === r.path)) {
        next.push({ kind: "repo", path: r.path });
      }
    }
    if (!sameBar(next, barOrder.value)) barOrder.value = next;
  }
  // hiddenGroups 也要监听：隐藏/恢复后标签栏要立刻变
  watch([repos, groupList, hiddenGroups], syncBar, { deep: true });
  localStorage.removeItem("gz.tabGroupsCollapsed"); // 旧版折叠状态键，废弃
  syncBar();

  // 管理弹窗里拖完分组后，把 barOrder 里的文件夹条目按同一顺序原地回填。
  // 只改 groupList 是不够的：syncBar 会保留 barOrder 里已有的顺序，标签栏看不出任何变化。
  // 未分组仓库 tab 的位置不动，只有文件夹跟着新顺序排
  function syncGroupBarOrder(list: string[]) {
    const order = new Map(list.map((n, i) => [n, i]));
    const groups = barOrder.value
      .filter((e): e is BarGroup => e.kind === "group")
      .sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0));
    let k = 0;
    const next = barOrder.value.map((e) => (e.kind === "group" ? groups[k++]! : e));
    if (!sameBar(next, barOrder.value)) barOrder.value = next;
  }

  // ---- 派生 ----
  const repoByPath = computed(() => new Map(repos.value.map((r) => [r.path, r])));
  // 顶部只显示「父目录 › 仓库名」：整条路径太长会把右侧工具挤走，完整路径留给 tooltip
  const repoCrumb = computed(() => {
    const p = repo.value;
    if (!p) return null;
    const parts = p.split(/[\\/]/).filter(Boolean);
    return {
      parent: parts.length > 1 ? parts[parts.length - 2] : "",
      name: repoByPath.value.get(p)?.name ?? parts[parts.length - 1] ?? p,
    };
  });
  const groupCount = (g: string) => repos.value.filter((r) => r.group === g).length;
  const isGroupActive = (g: string) => repos.value.some((r) => r.group === g && r.path === repo.value);

  function addRepo(path: string) {
    if (!repos.value.some((r) => r.path === path)) {
      repos.value.push({ path, name: path.split(/[\\/]/).pop() || path });
    }
  }

  // ---- 分组增删改 ----
  function createGroup(name: string): boolean {
    const n = name.trim();
    if (!n || groupList.value.includes(n)) return false;
    groupList.value = [...groupList.value, n];
    return true;
  }
  function renameGroup(from: string, to: string): boolean {
    const n = to.trim();
    if (!n || (n !== from && groupList.value.includes(n))) return false;
    groupList.value = groupList.value.map((g) => (g === from ? n : g));
    repos.value.forEach((r) => {
      if (r.group === from) r.group = n;
    });
    const e = barOrder.value.find((x): x is BarGroup => x.kind === "group" && x.name === from);
    if (e) e.name = n;
    // 隐藏状态跟着走：正在隐藏的分组改名后不该突然现身（标记还挂在旧名字上就失效了）
    if (hiddenGroupsRaw.value.includes(from)) {
      hiddenGroupsRaw.value = hiddenGroupsRaw.value.map((g) => (g === from ? n : g));
    }
    return true;
  }
  function deleteGroup(name: string) {
    groupList.value = groupList.value.filter((g) => g !== name);
    // 隐藏标记一起清掉：否则以后新建同名分组时它会一出生就是隐藏的
    // （hiddenGroups 虽然按 groupList 求了交集，但那只挡得住「无法命中」，
    //  挡不住「删掉又新建同名」。）
    hiddenGroupsRaw.value = hiddenGroupsRaw.value.filter((g) => g !== name);
    repos.value.forEach((r) => {
      if (r.group === name) r.group = undefined; // syncBar 把成员补回标签栏末尾
    });
  }
  function addMember(group: string, path: string) {
    const r = repoByPath.value.get(path);
    if (r) r.group = group; // 一个仓库只属一个分组；syncBar 把它从标签栏移除
    // 归组是「东西去哪儿了」的动作：标签栏上的仓库会立刻消失，得说一句它去了哪，
    // 否则看起来就像点坏了。toast 放在这里而不是各调用点，几条入口才不会漏
    if (r) toast(t("session.toast.repoAddedToGroup", { name: r.name, group }));
  }
  // 批量归组（分组管理弹窗的勾选提交）：逐个 addMember 会刷一串 toast，
  // 这里一次写完只报一条；从别的分组抢人时在文案里点名，别让用户以为原分组没少人
  function addMembers(group: string, paths: string[]) {
    let moved = 0;
    for (const path of paths) {
      const r = repoByPath.value.get(path);
      if (!r || r.group === group) continue;
      if (r.group) moved += 1;
      r.group = group;
    }
    const n = paths.length;
    if (!n) return;
    toast(
      moved
        ? t("session.toast.reposAddedToGroupMoved", { count: n, moved, group })
        : t("session.toast.reposAddedToGroup", { count: n, group }),
    );
  }
  // 移出分组：仓库本身不会丢，只是回到标签栏——同一个面板下方的「添加仓库」列表
  // 一次点击就能加回来，属于完全可逆操作，故意不加确认框（危险操作到处确认会让确认失去意义）
  function removeMember(path: string) {
    const r = repoByPath.value.get(path);
    if (r) r.group = undefined;
    if (r) toast(t("session.toast.repoRemovedFromGroup", { name: r.name }));
  }

  // ---- 分组命名弹窗（新建 / 重命名共用）----
  // 渲染已拆到 GroupNameDialog，open 与草稿留在这里
  const groupModal = ref<{ mode: "create" } | { mode: "rename"; from: string } | null>(null);
  const groupNameDraft = ref("");
  const groupModalErr = ref("");
  // 新建时顺带归组的仓库：默认一个不选，免得「建了个空组，东西怎么全进去了」
  const groupPicks = ref<string[]>([]);
  // open 挂在这里（overlayLayers.groupModal 指向它）；弹窗只关心是新建还是重命名
  const groupModalOpen = computed({
    get: () => !!groupModal.value,
    set: (v) => {
      if (!v) groupModal.value = null;
    },
  });
  const groupModalMode = computed<"create" | "rename">(() =>
    groupModal.value?.mode === "rename" ? "rename" : "create",
  );
  function openGroupCreate() {
    groupNameDraft.value = "";
    groupModalErr.value = "";
    groupPicks.value = [];
    groupModal.value = { mode: "create" };
  }
  function openGroupRename(from: string) {
    groupNameDraft.value = from;
    groupModalErr.value = "";
    groupPicks.value = [];
    groupModal.value = { mode: "rename", from };
  }
  function confirmGroupModal() {
    const name = groupNameDraft.value.trim();
    const m = groupModal.value;
    if (!m || !name) return;
    const ok = m.mode === "create" ? createGroup(name) : renameGroup(m.from, name);
    if (!ok) {
      groupModalErr.value = t("session.err.groupNameExists");
      return;
    }
    const picks = [...groupPicks.value];
    groupModal.value = null;
    groupPicks.value = [];
    // 建组后把勾选的仓库逐个搬进来：addMember 自己会 toast，也顺带处理「原先在别的组」
    if (m.mode === "create") for (const p of picks) addMember(name, p);
  }

  return {
    repos,
    groupList,
    hiddenGroups,
    barOrder,
    visibleBarOrder,
    repoByPath,
    repoCrumb,
    groupCount,
    isGroupActive,
    addRepo,
    toggleGroupHidden,
    syncGroupBarOrder,
    createGroup,
    renameGroup,
    deleteGroup,
    addMember,
    addMembers,
    removeMember,
    groupModal,
    groupNameDraft,
    groupModalErr,
    groupPicks,
    groupModalOpen,
    groupModalMode,
    openGroupCreate,
    openGroupRename,
    confirmGroupModal,
  };
}
