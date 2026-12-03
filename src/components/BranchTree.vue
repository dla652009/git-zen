<script setup lang="ts">
import { computed } from "vue";
import { ChevronDown, FolderGit2 } from "@lucide/vue";
import { Tooltip } from "@/components/ui";
import BranchSyncBadge from "./BranchSyncBadge.vue";
import { t } from "@/i18n";
import type { Branch } from "../gitApi";
import type { BNode } from "../branchTree";

// 树形分支列表：单击切换（对齐 VS Code / GitHub Desktop 惯例），右键出管理菜单
// （菜单项由 App 侧 ui/ContextMenu 统一渲染，本组件只上报事件）
//
// 层级只靠缩进表达（v4 稿）：每深一层 +STEP(10px)，而**同一层的目录名与分支名对齐在同一列**。
// 目录行自己带一个 12px chevron + 4px 间距（gap-1），所以它的起点必须比同级分支行退 16px：
// 退少了就是「同层的叶子反而落在目录名左边」，退多了就是「子项只挪了一两个像素」——
// 两种都会让「谁在谁里面」读不出来。
// 起点都按列表容器（App.vue 的 px-2 = 8px）量：组内分支名的文字在 8 + 40 = 48（稿里的分支名起点），
// 目录名同为 8 + 24 + 12 + 4 = 48；下一层的两者都是 58。chevron 列因此一列比一列深一格，
// 且组内第一层目录的 chevron（8 + 24 = 32）正落在**一级栏图标**那一列（8 + 6 + 12 + 6 = 32，
// 见 App.vue 组头的 pl-1.5 / size-3.5）—— 组标题的图标就是这一层目录的路标。
// 原先每层一条垂直引导线，v4 里删掉了：缩进变紧之后线与相邻行的圆角底色互相打架。
const STEP = 10;
/** 组内第一行分支的起点（文字 8 + 40 = 48） */
const ROW_BASE = 40;
/** 组内第一行目录的起点：比分支行退 16px（目录 chevron 12 + gap 4），文字因此与同级分支名同列 */
const DIR_BASE = 24;

const props = withDefaults(
  defineProps<{
    nodes: BNode[];
    depth?: number;
    /** 平铺模式：不渲染文件夹层，把所有叶子拉平成一列（显示完整分支名）。
     *  只有组件根实例需要关注它 —— 递归子节点不会再出现在平铺模式里。 */
    flat?: boolean;
    /** 分支名 → 在**别的目录**检出它的工作树路径。
     *  这类分支点一下就切不过去，先标出来比等用户撞上 fatal 强。 */
    ownedElsewhere?: ReadonlyMap<string, string>;
    /** 平铺模式下按传入顺序渲染（置顶区用），默认按完整分支名排序（原树用） */
    ordered?: boolean;
    /** 只给这个分支名的当前行打高亮锚点；不传 = 正常的当前分支行。
     *  置顶区与原树可能同时渲染同一个当前分支，高亮必须跟随用户实际点击的那一处。 */
    currentName?: string;
    /** 最近一次成功 Fetch 的相对时间文案（含空态「尚未获取」），进同步提示的 title */
    freshness?: string;
  }>(),
  { depth: 0, flat: false, ordered: false, freshness: "" },
);

/** 这一行是否是高亮层要量的当前行（重复渲染时由 currentName 指定归属） */
function marksCurrent(b: Branch): boolean {
  return b.current && (props.currentName === undefined || b.name === props.currentName);
}

/** 这个分支是否已被别的目录占用；返回占用路径或空串 */
function ownedBy(b: Branch): string {
  return props.ownedElsewhere?.get(b.name) ?? "";
}

// 平铺：递归收集所有叶子，按完整分支名排序。
// 用完整名（feature/login 而不是叶子段 login）——平铺时没有层级上下文，
// 只显示末段会出现两个同名 login 分不清谁是谁。
function flatten(list: BNode[], out: BNode[] = []): BNode[] {
  for (const n of list) {
    if (n.children.length) flatten(n.children, out);
    else out.push(n);
  }
  return out;
}
const flatLeaves = computed(() => {
  const leaves = flatten(props.nodes).filter((n) => !!n.branch);
  // 置顶区按用户点选的顺序；原树平铺按完整分支名排序
  if (props.ordered) return leaves;
  return leaves.sort((a, b) =>
    a.branch!.name.localeCompare(b.branch!.name, undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );
});
const emit = defineEmits<{
  switch: [b: Branch];
  menu: [b: Branch, x: number, y: number];
}>();

// 本地分支：单击切换（原有手感）。远程分支：单击不动作，双击才 checkout 到本地 ——
// 远程分支是「别人那边的」参照物，误点一下就切走代价太大；双击是有意的动作。
function branchTitle(b: Branch): string {
  if (b.current) return t("branches.tree.currentTitle", { name: b.name });
  if (b.remote) return t("branches.tree.remoteTitle", { name: b.name });
  return t("branches.tree.localTitle", { name: b.name });
}
function onBranchClick(b: Branch) {
  if (b.current || b.remote) return;
  emit("switch", b);
}
function onBranchDblClick(b: Branch) {
  // 双击只在远程分支上生效；本地的双击会触发两次 click，行为已由 click 处理
  if (b.current || !b.remote) return;
  emit("switch", b);
}
// 折叠集合由根共享（v-model），跨层级一致
const collapsed = defineModel<Set<string>>({ required: true });

const depth = computed(() => props.depth ?? 0);
/** 分支 / 标签行的起点：组内 40px（文字 x=48），每深一层 +STEP */
const rowPad = computed(() => ROW_BASE + depth.value * STEP);
/** 目录行的起点：组内 24px（文字同为 x=48），每深一层 +STEP */
const dirPad = computed(() => DIR_BASE + depth.value * STEP);

function toggle(path: string) {
  const next = new Set(collapsed.value);
  next.has(path) ? next.delete(path) : next.add(path);
  collapsed.value = next;
}
</script>

<template>
  <!-- 平铺模式：只有根实例会用（flat 由 App 传给一级树），一列到底、没有文件夹行。
       缩进取分支行的起点，与目录树的叶子对齐（层级没了，缩进也就不该有）。 -->
  <template v-if="flat">
    <li
      v-for="n in flatLeaves"
      :key="n.path"
      class="relative flex h-[var(--row-h-branch)] cursor-pointer items-center gap-1 rounded-sm pr-2 text-sm transition-colors duration-fast select-none"
      :class="
        n.branch!.current ? 'font-semibold text-foreground' : 'hover:bg-hover'
      "
      :style="{ paddingLeft: rowPad + 'px' }"
      :data-branch-current="marksCurrent(n.branch!) || undefined"
      :title="branchTitle(n.branch!)"
      @click="onBranchClick(n.branch!)"
      @dblclick="onBranchDblClick(n.branch!)"
      @contextmenu.prevent="emit('menu', n.branch!, $event.clientX, $event.clientY)"
    >
      <span class="min-w-0 flex-1 truncate">{{ n.branch!.name }}</span>
      <!-- 已在别的目录检出：点一下切不过去，先标出来 -->
      <Tooltip v-if="ownedBy(n.branch!)" :text="t('branches.tree.checkedOutAt', { path: ownedBy(n.branch!) })">
        <FolderGit2 class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Tooltip>
      <BranchSyncBadge
        :ahead="n.branch!.ahead"
        :behind="n.branch!.behind"
        :freshness="props.freshness"
      />
    </li>
  </template>
  <template v-else v-for="n in nodes" :key="n.path">
    <!-- 中间节点：可折叠。字号比分支小一档、颜色退到次要 —— 目录名是路标，不是内容 -->
    <template v-if="n.children.length">
      <div
        class="relative flex h-[var(--row-h-group)] cursor-pointer items-center gap-1 rounded-sm pr-2 text-xs text-muted-foreground transition-colors duration-fast select-none hover:bg-hover"
        :style="{ paddingLeft: dirPad + 'px' }"
        @click="toggle(n.path)"
      >
        <ChevronDown class="size-3 shrink-0 transition-transform duration-fast" :class="collapsed.has(n.path) && '-rotate-90'" />
        <span class="min-w-0 flex-1 truncate" :title="t('branches.tree.folderTitle', { name: n.seg, count: n.count })">{{ n.seg }}</span>
        <!-- 数量只在收起时显示，展开时用 visibility 占着位（见 style.css 的尺寸稳定性约定：
             数字进出不该让名字右边缘跳一格） -->
        <span
          class="ml-auto shrink-0 pl-2 text-2xs tabular-nums"
          :class="!collapsed.has(n.path) && 'invisible'"
        >{{ n.count }}</span>
      </div>
      <!-- 文件夹的展开/收起与一级分组同一套高度动画（class 见 style.css 的 .collapse-*）。
           内层 div 是唯一 grid item：BranchTree 是多根 fragment，直接做 0fr 只压得动第一行。
           树里的行没有拖拽/键盘导航（只有 click / contextmenu），包一层不影响交互。 -->
      <Transition name="collapse">
        <div v-if="!collapsed.has(n.path)">
          <div class="pt-0.5">
            <BranchTree
              v-model="collapsed"
              :nodes="n.children"
              :depth="depth + 1"
              :owned-elsewhere="props.ownedElsewhere"
              :current-name="props.currentName"
              :freshness="props.freshness"
              @switch="emit('switch', $event)"
              @menu="(b, x, y) => emit('menu', b, x, y)"
            />
          </div>
        </div>
      </Transition>
    </template>

    <!-- 叶子：真实分支。选中底色不在这里画：它由 App 的高亮层统一负责，
         这样切换分支时只有那块底色在滑动，名字与徽章原地不动。 -->
    <li
      v-else
      class="relative flex h-[var(--row-h-branch)] cursor-pointer items-center gap-1 rounded-sm pr-2 text-sm transition-colors duration-fast select-none"
      :class="
        n.branch?.current ? 'font-semibold text-foreground' : 'hover:bg-hover'
      "
      :style="{ paddingLeft: rowPad + 'px' }"
      :data-branch-current="marksCurrent(n.branch!) || undefined"
      :title="branchTitle(n.branch!)"
      @click="onBranchClick(n.branch!)"
      @dblclick="onBranchDblClick(n.branch!)"
      @contextmenu.prevent="emit('menu', n.branch!, $event.clientX, $event.clientY)"
    >
      <span class="min-w-0 flex-1 truncate">{{ n.seg }}</span>
      <Tooltip v-if="ownedBy(n.branch!)" :text="t('branches.tree.checkedOutAt', { path: ownedBy(n.branch!) })">
        <FolderGit2 class="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Tooltip>
      <BranchSyncBadge
        :ahead="n.branch!.ahead"
        :behind="n.branch!.behind"
        :freshness="props.freshness"
      />
    </li>
  </template>
</template>
