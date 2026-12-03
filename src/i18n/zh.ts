// 中文文案总表。各业务命名空间拆在 messages/ 下，这里只做汇总与键类型推导。
// en.ts 用 MessageKey 做完整映射：漏一个键或拼错键名，vue-tsc 会直接报错。
import type { Message } from "./types";
import { commonZh } from "./messages/common.ts";
import { appZh } from "./messages/app.ts";
import { shellZh } from "./messages/shell.ts";
import { branchesZh } from "./messages/branches.ts";
import { tagsZh } from "./messages/tags.ts";
import { changesZh } from "./messages/changes.ts";
import { diffZh } from "./messages/diff.ts";
import { settingsZh } from "./messages/settings.ts";
import { historyZh } from "./messages/history.ts";
import { dialogsZh } from "./messages/dialogs.ts";
import { workflowZh } from "./messages/workflow.ts";
import { aiZh } from "./messages/ai.ts";
import { uiZh } from "./messages/ui.ts";
import { sessionZh } from "./messages/session.ts";
import { libZh } from "./messages/lib.ts";

export const zh = {
  ...commonZh,
  ...appZh,
  ...shellZh,
  ...branchesZh,
  ...tagsZh,
  ...changesZh,
  ...diffZh,
  ...settingsZh,
  ...historyZh,
  ...dialogsZh,
  ...workflowZh,
  ...aiZh,
  ...uiZh,
  ...sessionZh,
  ...libZh,
} satisfies Record<string, Message>;

export type MessageKey = keyof typeof zh;
export type { Message };
