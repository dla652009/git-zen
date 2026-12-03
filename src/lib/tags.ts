// 标签相关的纯函数：名称校验、重命名前置检查、远程状态与菜单可用性。
//
// 后端仍会用 `git check-ref-format` 再校验一次；这里先拦是为了：
// 1. 弹窗里即时给出中文原因，而不是等一次失败的命令；
// 2. 重命名前就能确认「新名字合法且不冲突」，失败时不会碰原标签。

export type RemoteTagsState = "idle" | "loading" | "ready" | "error";

const BAD_CHARS = /[\x00-\x20\x7f~^:?*[\\]/;

/**
 * 标签名是否合法（等价 `git check-ref-format refs/tags/<name>`）。
 * 额外拒绝以 `-` 开头：它会被 git 当成选项，后端 check_positional 也会拦。
 */
export function isValidTagName(name: string): boolean {
  return tagNameError(name) === "";
}

/** 返回空串表示合法；否则是给用户看的中文原因。 */
export function tagNameError(name: string): string {
  if (!name) return "请输入标签名";
  if (name.startsWith("-")) return "标签名不能以 - 开头";
  if (name !== name.trim() || name.includes(" ")) {
    return "标签名不能包含空格";
  }
  if (BAD_CHARS.test(name)) {
    return "标签名不能包含 ~ ^ : ? * [ \\ 或控制字符";
  }
  if (name.includes("..")) return "标签名不能包含 ..";
  if (name.includes("@{")) return "标签名不能包含 @{";
  if (name === "@") return "标签名不能是单独的 @";
  if (name.startsWith("/") || name.endsWith("/")) return "标签名不能以 / 开头或结尾";
  if (name.includes("//")) return "标签名不能包含连续的 /";
  if (name.endsWith(".")) return "标签名不能以 . 结尾";
  for (const part of name.split("/")) {
    if (part.startsWith(".")) return "以 / 分隔的每一段不能以 . 开头";
    if (part.endsWith(".lock")) return "以 / 分隔的每一段不能以 .lock 结尾";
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
  if (newName === oldName) return "新标签名与原名称相同";
  if (existingNames.includes(newName)) return `已存在同名标签「${newName}」`;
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
  let deleteRemoteLabel = "删除远程标签";
  if (!ctx.hasRemote) deleteRemoteLabel = "删除远程标签（未配置 origin）";
  else if (ctx.remoteState === "idle" || ctx.remoteState === "loading")
    deleteRemoteLabel = "删除远程标签（检查 origin 中…）";
  else if (ctx.remoteState === "error") deleteRemoteLabel = "删除远程标签（无法读取 origin）";
  else if (!ctx.remoteHas) deleteRemoteLabel = "删除远程标签（origin 无此标签）";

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
    return "该标签不在 origin 上，重命名只改本地即可。";
  }
  if (remoteHas) {
    return "该标签已存在于 origin。重命名只改本地，不会移动远程标签——完成后请推送新名，并删除远程旧名。";
  }
  if (state === "error") {
    return "无法读取 origin 状态。重命名只改本地；若它已推送过，请手动推送新名并删除远程旧名。";
  }
  return "正在检查 origin…";
}
