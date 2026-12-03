// 命名空间：标签相关弹窗
import type { Message } from "../types";

// 校验与远程状态文案由 lib/tags.ts 提供（tags.err.* / tags.rename.* 在 lib 命名空间），这里只放弹窗自身文案。
export const tagsZh = {
  // ---- 新建标签 ----
  "tags.create.title": "新建标签",
  "tags.create.name": "标签名称",
  "tags.create.namePlaceholder": "例如 v1.0.0",
  "tags.create.message": "附注信息",
  "tags.create.optionalSuffix": "（可选）",
  "tags.create.messagePlaceholder": "填写后创建附注标签",
  "tags.create.target": "标签指向",
  "tags.create.currentHead": "当前 HEAD · {branch}",
  "tags.create.submit": "创建标签",

  // ---- 重命名标签 ----
  "tags.rename.title": "重命名标签",
  "tags.rename.oldName": "原标签名称",
  "tags.rename.newName": "新标签名称",
  "tags.rename.submit": "重命名标签",
} satisfies Record<string, Message>;

export const tagsEn: Record<keyof typeof tagsZh, Message> = {
  // ---- Create tag ----
  "tags.create.title": "New tag",
  "tags.create.name": "Tag name",
  "tags.create.namePlaceholder": "e.g. v1.0.0",
  "tags.create.message": "Annotation",
  "tags.create.optionalSuffix": "(optional)",
  "tags.create.messagePlaceholder": "Creates an annotated tag when filled in",
  "tags.create.target": "Tag target",
  "tags.create.currentHead": "Current HEAD · {branch}",
  "tags.create.submit": "Create tag",

  // ---- Rename tag ----
  "tags.rename.title": "Rename tag",
  "tags.rename.oldName": "Current tag name",
  "tags.rename.newName": "New tag name",
  "tags.rename.submit": "Rename tag",
};
