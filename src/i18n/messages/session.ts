// 命名空间：composables（仓库选项卡、会话、更新等）
import type { Message } from "../types";

export const sessionZh = {
  // ---- 仓库选项卡 / 分组操作 ----
  "session.toast.groupHidden": "当前仓库在「{name}」里：标签栏已隐藏该分组，从分组管理点眼睛图标可恢复",
  "session.toast.repoAddedToGroup": "已把「{name}」收进「{group}」",
  "session.toast.repoRemovedFromGroup": "已把「{name}」移出分组",
  "session.toast.reposAddedToGroup": "已把 {count} 个仓库收进「{group}」",
  "session.toast.reposAddedToGroupMoved": "已把 {count} 个仓库收进「{group}」（其中 {moved} 个来自其它分组）",
  "session.err.groupNameExists": "该分组名已存在",

  // ---- 自动更新 ----
  "session.updater.devNoCheck": "开发模式下不检查更新（请在打包后的版本中使用）",

  // ---- AI 面板（Review / Release Notes）----
  "session.ai.saveReviewTitle": "保存 AI Review 报告",
  "session.ai.saveNotesTitle": "保存 Release Notes",
  "session.ai.latestTag": "最近标签 {tag}",
  "session.ai.allCommitsNoTags": "全部提交（仓库还没有标签）",
  "session.ai.noCommitsInRange": "该范围内没有提交",
} satisfies Record<string, Message>;

export const sessionEn: Record<keyof typeof sessionZh, Message> = {
  "session.toast.groupHidden":
    "The current repo is in “{name}”. That group is hidden from the tab bar; restore it with the eye icon in group management.",
  "session.toast.repoAddedToGroup": "Moved “{name}” into “{group}”",
  "session.toast.repoRemovedFromGroup": "Moved “{name}” out of its group",
  "session.toast.reposAddedToGroup": {
    one: "Moved {count} repo into “{group}”",
    other: "Moved {count} repos into “{group}”",
  },
  "session.toast.reposAddedToGroupMoved": {
    one: "Moved {count} repo into “{group}” ({moved} from another group)",
    other: "Moved {count} repos into “{group}” ({moved} from another group)",
  },
  "session.err.groupNameExists": "A group with that name already exists",

  "session.updater.devNoCheck": "Update checks are disabled in development mode (use a packaged build).",

  "session.ai.saveReviewTitle": "Save AI review report",
  "session.ai.saveNotesTitle": "Save release notes",
  "session.ai.latestTag": "Latest tag {tag}",
  "session.ai.allCommitsNoTags": "All commits (no tags yet)",
  "session.ai.noCommitsInRange": "No commits in this range",
};
