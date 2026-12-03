// 标签相关的纯函数：名称校验、重命名前置检查、远程状态与菜单可用性。
//
// 后端仍会用 `git check-ref-format` 再校验一次；这里先拦是为了：
// 1. 弹窗里即时给出中文原因，而不是等一次失败的命令；
// 2. 重命名前就能确认「新名字合法且不冲突」，失败时不会碰原标签。
import { t } from "../i18n/index.ts";

export type RemoteTagsState = "idle" | "loading" | "ready" | "error";

const BAD_CHARS = /[\x00-\x20\x7f~^:?*[\\]/;

/**
 * 标签名是否合法（等价 `git check-ref-format refs/tags/<name>`）。
 * 额外拒绝以 `-` 开头：它会被 git 当成选项，后端 check_positional 也会拦。
 */
export function isValidTagName(name: string): boolean {
  return tagNameError(name) === "";
}

/** 返回空串表示合法；否则是给用户看的原因（按当前界面语言）。 */
export function tagNameError(name: string): string {
  if (!name) return t("tags.err.empty");
  if (name.startsWith("-")) return t("tags.err.startDash");
  if (name !== name.trim() || name.includes(" ")) {
    return t("tags.err.space");
  }
  if (BAD_CHARS.test(name)) {
    return t("tags.err.badChars");
  }
  if (name.includes("..")) return t("tags.err.dotDot");
  if (name.includes("@{")) return t("tags.err.atBrace");
  if (name === "@") return t("tags.err.atOnly");
  if (name.startsWith("/") || name.endsWith("/")) return t("tags.err.slashEnds");
  if (name.includes("//")) return t("tags.err.doubleSlash");
  if (name.endsWith(".")) return t("tags.err.dotEnd");
  for (const part of name.split("/")) {
    if (part.startsWith(".")) return t("tags.err.segmentDot");
    if (part.endsWith(".lock")) return t("tags.err.segmentLock");
  }
  return "";
}

/** 重命名前置检查：新名字合法、与原名字不同、且不与现有标签冲突。 */
export function validateTagRename(
  oldName: string,
  newName: string,
  existingNames: readonly string[],
): string {
  const bad = tagNameError(newName);
  if (bad) return bad;
  if (newName === oldName) return t("tags.err.same");
  if (existingNames.includes(newName)) return t("tags.err.duplicate", { name: newName });
  return "";
}

export interface TagMenuContext {
  hasRemote: boolean;
  busy: boolean;
  remoteState: RemoteTagsState;
  remoteHas: boolean;
}

export interface TagMenuAvailability {
  rename: boolean;
  push: boolean;
  pushAll: boolean;
  deleteRemote: boolean;
  /** 删除远程菜单项的文案：不可用时把原因写在菜单里，而不是留给用户猜 */
  deleteRemoteLabel: string;
}

/** 标签右键菜单的可用性。纯函数，便于把「检查中 / 检查失败 / 远程没有」三种情形钉死。 */
export function tagMenuAvailability(ctx: TagMenuContext): TagMenuAvailability {
  const push = ctx.hasRemote && !ctx.busy;
  let deleteRemoteLabel = t("tags.menu.deleteRemote");
  if (!ctx.hasRemote) deleteRemoteLabel = t("tags.menu.noRemote");
  else if (ctx.remoteState === "idle" || ctx.remoteState === "loading")
    deleteRemoteLabel = t("tags.menu.checking");
  else if (ctx.remoteState === "error") deleteRemoteLabel = t("tags.menu.readError");
  else if (!ctx.remoteHas) deleteRemoteLabel = t("tags.menu.remoteMissing");

  return {
    rename: !ctx.busy,
    push,
    pushAll: push,
    deleteRemote:
      ctx.hasRemote && !ctx.busy && ctx.remoteState === "ready" && ctx.remoteHas,
    deleteRemoteLabel,
  };
}

/** 重命名弹窗里的说明：明确「只改本地」，已推送过时给出后续步骤。 */
export function renameRemoteHint(state: RemoteTagsState, remoteHas: boolean): string {
  if (!remoteHas && state === "ready") {
    return t("tags.rename.onlyLocal");
  }
  if (remoteHas) {
    return t("tags.rename.pushed");
  }
  if (state === "error") {
    return t("tags.rename.readError");
  }
  return t("tags.rename.checking");
}
