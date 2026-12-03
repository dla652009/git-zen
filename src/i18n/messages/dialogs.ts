// 命名空间：仓库/分组等小型弹窗
import type { Message } from "../types";

export const dialogsZh = {
  // 打开 / 克隆 / 初始化仓库
  "dialogs.openRepo.title": "打开仓库",
  "dialogs.openRepo.localTitle": "本地目录",
  "dialogs.openRepo.localDesc": "选择本机已有的 Git 仓库",
  "dialogs.openRepo.remoteTitle": "从远程克隆",
  "dialogs.openRepo.remoteDesc": "输入远程地址，克隆后自动打开",
  "dialogs.openRepo.initTitle": "初始化新仓库",
  "dialogs.openRepo.initDesc": "在选中的目录中创建 Git 仓库",
  "dialogs.openRepo.remoteUrl": "远程地址",
  "dialogs.openRepo.remoteUrlHint": "HTTPS 地址或 SSH 地址",
  "dialogs.openRepo.saveLocation": "保存位置",
  "dialogs.openRepo.chooseLocation": "选择位置…",
  "dialogs.openRepo.noLocation": "尚未选择位置",
  "dialogs.openRepo.folderName": "目录名称",
  "dialogs.openRepo.folderNameHint": "根据远程地址推断，也可自行修改",
  "dialogs.openRepo.target": "克隆目标",
  "dialogs.openRepo.targetHint": "选择位置并填写目录名后显示",
  "dialogs.openRepo.details": "详细信息",
  "dialogs.openRepo.cloningHint": "正在克隆，请稍候…",
  "dialogs.openRepo.cloning": "克隆中…",
  "dialogs.openRepo.cloneAndOpen": "克隆并打开",

  // 分组命名（新建 / 重命名共用）
  "dialogs.groupName.createTitle": "新建分组",
  "dialogs.groupName.renameTitle": "重命名分组",
  "dialogs.groupName.name": "分组名称",
  "dialogs.groupName.nameHint": "例如：前端 / 后端",
  "dialogs.groupName.addRepos": "同时加入仓库",
  "dialogs.groupName.optionalSuffix": "（可选）",
  "dialogs.groupName.picked": "已选 {count}",
  "dialogs.groupName.pickNote":
    "一个仓库只属于一个分组。选择已有分组的仓库，会将它移入新分组。",
  "dialogs.groupName.empty": "还没有打开的仓库，可先创建空分组。",
  "dialogs.groupName.notGrouped": "未分组",
  "dialogs.groupName.fromGroup": "来自「{group}」",
  "dialogs.groupName.createConfirm": "创建分组",
  "dialogs.groupName.saveName": "保存名称",

  // 选项卡重命名
  "dialogs.tabRename.title": "重命名仓库选项卡",
  "dialogs.tabRename.displayName": "显示名称",
  "dialogs.tabRename.note": "只修改标签栏中的名称，不改变仓库目录。",
  "dialogs.tabRename.location": "仓库位置",
  "dialogs.tabRename.saveName": "保存名称",

  // 错误框
  "dialogs.error.title": "操作失败",
  "dialogs.error.details": "查看详细信息",
  "dialogs.error.dismiss": "知道了",
} satisfies Record<string, Message>;

export const dialogsEn: Record<keyof typeof dialogsZh, Message> = {
  // 打开 / 克隆 / 初始化仓库
  "dialogs.openRepo.title": "Open repository",
  "dialogs.openRepo.localTitle": "Local folder",
  "dialogs.openRepo.localDesc": "Choose an existing Git repository on this computer",
  "dialogs.openRepo.remoteTitle": "Clone from remote",
  "dialogs.openRepo.remoteDesc": "Enter a remote URL; the repository opens after cloning",
  "dialogs.openRepo.initTitle": "Initialize new repository",
  "dialogs.openRepo.initDesc": "Create a Git repository in the selected folder",
  "dialogs.openRepo.remoteUrl": "Remote URL",
  "dialogs.openRepo.remoteUrlHint": "HTTPS or SSH URL",
  "dialogs.openRepo.saveLocation": "Save location",
  "dialogs.openRepo.chooseLocation": "Choose location…",
  "dialogs.openRepo.noLocation": "No location selected",
  "dialogs.openRepo.folderName": "Folder name",
  "dialogs.openRepo.folderNameHint": "Inferred from the remote URL; you can change it",
  "dialogs.openRepo.target": "Clone target",
  "dialogs.openRepo.targetHint": "Shown after choosing a location and entering a folder name",
  "dialogs.openRepo.details": "Details",
  "dialogs.openRepo.cloningHint": "Cloning, please wait…",
  "dialogs.openRepo.cloning": "Cloning…",
  "dialogs.openRepo.cloneAndOpen": "Clone and open",

  // 分组命名（新建 / 重命名共用）
  "dialogs.groupName.createTitle": "Create group",
  "dialogs.groupName.renameTitle": "Rename group",
  "dialogs.groupName.name": "Group name",
  "dialogs.groupName.nameHint": "e.g. Frontend / Backend",
  "dialogs.groupName.addRepos": "Add repositories",
  "dialogs.groupName.optionalSuffix": "(Optional)",
  "dialogs.groupName.picked": "{count} selected",
  "dialogs.groupName.pickNote":
    "A repository belongs to one group only. Adding a repository from another group moves it into the new group.",
  "dialogs.groupName.empty": "No repositories open. You can create an empty group first.",
  "dialogs.groupName.notGrouped": "Ungrouped",
  "dialogs.groupName.fromGroup": 'From "{group}"',
  "dialogs.groupName.createConfirm": "Create group",
  "dialogs.groupName.saveName": "Save name",

  // 选项卡重命名
  "dialogs.tabRename.title": "Rename repository tab",
  "dialogs.tabRename.displayName": "Display name",
  "dialogs.tabRename.note": "Only changes the name in the tab bar, not the repository folder.",
  "dialogs.tabRename.location": "Repository location",
  "dialogs.tabRename.saveName": "Save name",

  // 错误框
  "dialogs.error.title": "Operation failed",
  "dialogs.error.details": "View details",
  "dialogs.error.dismiss": "Got it",
};
