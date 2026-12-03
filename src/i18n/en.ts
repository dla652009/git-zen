// 英文文案总表。Record<MessageKey, Message> 强制与中文键一一对应：
// 少键、错键都会在 vue-tsc 阶段暴露，不需要等运行时。
import type { Message } from "./types";
import type { MessageKey } from "./zh";
import { commonEn } from "./messages/common.ts";
import { appEn } from "./messages/app.ts";
import { shellEn } from "./messages/shell.ts";
import { branchesEn } from "./messages/branches.ts";
import { tagsEn } from "./messages/tags.ts";
import { changesEn } from "./messages/changes.ts";
import { diffEn } from "./messages/diff.ts";
import { settingsEn } from "./messages/settings.ts";
import { historyEn } from "./messages/history.ts";
import { dialogsEn } from "./messages/dialogs.ts";
import { workflowEn } from "./messages/workflow.ts";
import { aiEn } from "./messages/ai.ts";
import { uiEn } from "./messages/ui.ts";
import { sessionEn } from "./messages/session.ts";
import { libEn } from "./messages/lib.ts";

export const en: Record<MessageKey, Message> = {
  ...commonEn,
  ...appEn,
  ...shellEn,
  ...branchesEn,
  ...tagsEn,
  ...changesEn,
  ...diffEn,
  ...settingsEn,
  ...historyEn,
  ...dialogsEn,
  ...workflowEn,
  ...aiEn,
  ...uiEn,
  ...sessionEn,
  ...libEn,
};
