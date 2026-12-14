// 命名空间：分支相关组件（分支树、切换器、新建/重命名、子模块组）
import type { Message } from "../types";

export const branchesZh = {
  // ---- 分支树 ----
  "branches.tree.currentTitle": "{name}（当前分支）",
  "branches.tree.remoteTitle": "{name}（双击检出到本地 · 右键更多操作）",
  "branches.tree.localTitle": "{name}（单击切换 · 右键更多操作）",
  "branches.tree.checkedOutAt": "已在 {path} 检出",
  "branches.tree.folderTitle": "{name}（含 {count} 个分支）",
  "branches.tree.noteLine": "备注：{note}",
  "branches.tree.notePlaceholder": "这个分支在做什么",
  "branches.tree.noteEditLabel": "编辑 {name} 的备注",
  "branches.tree.noteSaved": "备注已保存",
  "branches.tree.noteRemoved": "备注已删除",

  // ---- 分支快速切换器 ----
  "branches.switcher.dialogLabel": "分支快速切换器",
  "branches.switcher.searchPlaceholder": "搜索分支或备注…",
  "branches.switcher.searchLabel": "搜索分支或备注",
  "branches.switcher.resultsLabel": "分支搜索结果",
  "branches.switcher.current": "当前",
  "branches.switcher.remote": "远程分支",
  "branches.switcher.ahead": "↑{count} 领先",
  "branches.switcher.behind": "↓{count} 落后",
  "branches.switcher.local": "本地分支",
  "branches.switcher.noMatch": "没有匹配的分支，试试其他关键词",
  "branches.switcher.empty": "暂无可切换的分支",
  "branches.switcher.footerKeys": "↑↓ 选择 · Enter 切换",
  "branches.switcher.footerEsc": "Esc 关闭",

  // ---- 新建分支 ----
  "branches.create.title": "新建分支",
  "branches.create.prefix": "分支前缀",
  "branches.create.noPrefix": "无前缀",
  "branches.create.name": "分支名称",
  "branches.create.namePlaceholder": "输入分支名称",
  "branches.create.basedOn": "基于当前分支",
  "branches.create.note": "创建成功后自动切换到新分支。",
  "branches.create.submit": "创建分支",

  // ---- 重命名分支 ----
  "branches.rename.title": "重命名分支",
  "branches.rename.oldName": "原分支名称",
  "branches.rename.newName": "新分支名称",
  "branches.rename.submit": "重命名分支",

  // ---- AI 生成分支名 ----
  "branches.ai.requirementLabel": "需求名（可选）",
  "branches.ai.requirementPlaceholder": "例如：优化订单列表筛选",
  "branches.ai.requirementAria": "{label}：需求名（可选）",
  "branches.ai.generateAria": "{label}：用需求名生成",
  "branches.ai.generateAriaBare": "用需求名生成",
  "branches.ai.generateTitle": "用需求名调用 AI，只把结果填进这个分支名",
  "branches.ai.generating": "生成中",
  "branches.ai.generate": "AI 生成",
  "branches.ai.ruleLabel": "命名规则（可选）",
  "branches.ai.rulePlaceholder": "例如：PROJ-123-功能简述，或保留需求单号",
  "branches.ai.ruleAria": "{label}：命名规则（可选）",
  "branches.ai.cancelled": "生成已取消，可重试",
  "branches.ai.failed": "生成失败：{message}",
  "branches.ai.filledByRule": "已按命名规则生成，可继续修改",
  "branches.ai.filledByRequirement": "已按需求名生成，可继续修改",
  "branches.ai.storageNote": "命名规则自动保存在本机；需求名不会保存。",

  // ---- 子模块组 ----
  "branches.submodule.group": "子模块",
  "branches.submodule.loadFailed": "子模块状态读取失败",
  "branches.submodule.retryingTitle": "正在重新读取子模块状态",
  "branches.submodule.retrying": "重试中…",
  "branches.submodule.empty": "暂无子模块",
  "branches.submodule.rowAria": "{path}，{label}，当前 {head}，父仓库记录 {recorded}",
} satisfies Record<string, Message>;

export const branchesEn: Record<keyof typeof branchesZh, Message> = {
  // ---- Branch tree ----
  "branches.tree.currentTitle": "{name} (current branch)",
  "branches.tree.remoteTitle": "{name} (double-click to check out · right-click for more)",
  "branches.tree.localTitle": "{name} (click to switch · right-click for more)",
  "branches.tree.checkedOutAt": "Checked out at {path}",
  "branches.tree.folderTitle": {
    one: "{name} ({count} branch)",
    other: "{name} ({count} branches)",
  },
  "branches.tree.noteLine": "Note: {note}",
  "branches.tree.notePlaceholder": "What is this branch for?",
  "branches.tree.noteEditLabel": "Edit note for {name}",
  "branches.tree.noteSaved": "Note saved",
  "branches.tree.noteRemoved": "Note removed",

  // ---- Branch switcher ----
  "branches.switcher.dialogLabel": "Quick branch switcher",
  "branches.switcher.searchPlaceholder": "Search branches or notes…",
  "branches.switcher.searchLabel": "Search branches or notes",
  "branches.switcher.resultsLabel": "Branch search results",
  "branches.switcher.current": "Current",
  "branches.switcher.remote": "Remote branch",
  "branches.switcher.ahead": "↑{count} ahead",
  "branches.switcher.behind": "↓{count} behind",
  "branches.switcher.local": "Local branch",
  "branches.switcher.noMatch": "No matching branches. Try another keyword.",
  "branches.switcher.empty": "No branches to switch to",
  "branches.switcher.footerKeys": "↑↓ to select · Enter to switch",
  "branches.switcher.footerEsc": "Esc to close",

  // ---- Create branch ----
  "branches.create.title": "New branch",
  "branches.create.prefix": "Branch prefix",
  "branches.create.noPrefix": "No prefix",
  "branches.create.name": "Branch name",
  "branches.create.namePlaceholder": "Enter a branch name",
  "branches.create.basedOn": "Based on current branch",
  "branches.create.note": "The new branch will be checked out automatically.",
  "branches.create.submit": "Create branch",

  // ---- Rename branch ----
  "branches.rename.title": "Rename branch",
  "branches.rename.oldName": "Current branch name",
  "branches.rename.newName": "New branch name",
  "branches.rename.submit": "Rename branch",

  // ---- AI branch naming ----
  "branches.ai.requirementLabel": "Requirement (optional)",
  "branches.ai.requirementPlaceholder": "e.g. Improve order list filters",
  "branches.ai.requirementAria": "{label}: requirement (optional)",
  "branches.ai.generateAria": "{label}: generate from requirement",
  "branches.ai.generateAriaBare": "Generate from requirement",
  "branches.ai.generateTitle": "Call AI with the requirement and fill only this branch name",
  "branches.ai.generating": "Generating",
  "branches.ai.generate": "Generate",
  "branches.ai.ruleLabel": "Naming rule (optional)",
  "branches.ai.rulePlaceholder": "e.g. PROJ-123-short-summary, or keep the ticket number",
  "branches.ai.ruleAria": "{label}: naming rule (optional)",
  "branches.ai.cancelled": "Generation cancelled. You can try again.",
  "branches.ai.failed": "Generation failed: {message}",
  "branches.ai.filledByRule": "Generated from the naming rule. You can keep editing.",
  "branches.ai.filledByRequirement": "Generated from the requirement. You can keep editing.",
  "branches.ai.storageNote": "The naming rule is saved on this device; requirements are never saved.",

  // ---- Submodule group ----
  "branches.submodule.group": "Submodules",
  "branches.submodule.loadFailed": "Failed to read submodule status",
  "branches.submodule.retryingTitle": "Reloading submodule status",
  "branches.submodule.retrying": "Retrying…",
  "branches.submodule.empty": "No submodules",
  "branches.submodule.rowAria": "{path}, {label}, current {head}, parent records {recorded}",
};
