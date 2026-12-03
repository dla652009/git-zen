<script setup lang="ts">
import { computed, reactive, ref, nextTick, onMounted, watch, type Component } from "vue";
import {
  X, Palette, UserCog, Keyboard, User, Bot, Plus, Globe, Workflow as WorkflowIcon, ChevronDown,
  GripVertical, Pin, Pencil, Trash2, TriangleAlert, Copy,
  GitBranch, GitBranchPlus, GitMerge, ArrowDownToLine, ArrowUpFromLine, Undo2, Upload, CloudOff, CloudDownload, GitPullRequestCreate, Info, RefreshCw, Download, Sun, Moon, Monitor, Check,
  FileDown,
} from "@lucide/vue";
import { VueDraggable } from "vue-draggable-plus";
import {
  THEMES,
  settings,
  clampFontSize,
  schemesForMode,
  modeOfTheme,
  resolveScheme,
  type ThemeMode,
  previewAppearance,
  restoreSettings,
  parseBranchPrefixes,
  FONT_SIZE_MIN,
  FONT_SIZE_MAX,
  type Settings,
} from "../settings";
import * as api from "../gitApi";
import { aiVerify, isAbortError } from "../ai";
import { readJsonObject } from "../lib/safeJson";
import { humanizeMsg } from "../lib/errors";
import {
  ACCENT_FALLBACK,
  ACCENT_PRESETS,
  pickPrimaryForeground,
} from "../lib/accent";
import {
  remoteNameError,
  renameDefaultRemotePref,
  resolveDefaultRemote,
  setDefaultRemotePref,
} from "../lib/remotes";
import {
  readDefaultRemotePrefs,
  writeDefaultRemotePrefs,
} from "../remoteOps";
import {
  activePresetOf,
  hasErrors,
  readIdentityStore,
  setActivePreset,
  validateIdentity,
  writeIdentityStore,
  type IdentityFieldErrors,
} from "../lib/commitIdentity";
import { workflows } from "../workflowStore";
import { newFlowId, type BranchRef, type Workflow, type WorkflowStep } from "../workflow";
import { exportFileName, parseWorkflowFile, toFileText, uniqueName } from "../lib/workflowIO";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Badge, Button, Input, Spinner, Select, Switch, Tooltip } from "@/components/ui";
import CommitHeatmap from "./CommitHeatmap.vue";
import IdentityPresetField from "./IdentityPresetField.vue";

const props = defineProps<{
  repo: string;
  initialTab?: string;
  /** 当前应用版本（从 Tauri 拿，前端不另存一份避免与 package.json 不同步） */
  appVersion: string;
  /**
   * 待安装的新版本号（已经查到了、还没装）。
   * 空 = 没有新版本。设置页据此显示徽标与「安装」按钮 —— 不依赖「本次是否手动查过」，
   * 因为新版本可能是启动时的自动检查发现的。
   */
  updateAvailable: string;
  /** 检查/下载进行中，按钮要禁用并转圈 */
  updateBusy: boolean;
  /** 手动检查的即时结果（已是最新 / 出错）；null = 没有可说的 */
  checkResult: { ok: boolean; text: string } | null;
}>();
const emit = defineEmits<{
  close: [];
  /** 用户点了「检查更新」—— 由 App 侧驱动 updater（状态在那儿） */
  "check-update": [];
  /** 用户在「关于」页点了「安装 X」 */
  "install-update": [];
  "open-url": [url: string];
  /** origin 地址保存成功；App 侧按仓库校验后同步 remoteRaw 并刷新状态 */
  "remote-changed": [repo: string, url: string];
  /** 提交身份写入成功（或关联变化）：App 侧让提交面板重新读取实际身份 */
  "identity-changed": [repo: string];
}>();

// 草稿编辑，保存才写回（写回后 watcher 自动持久化+生效）
const draft = reactive<Settings>({ ...settings });

// ---- 外观实时预览 ----
// 主题/字体/字号改动立刻画到 DOM，但**不写 settings**（那会被 deep watch 持久化，
// 点错一次就改不回来）。取消或关闭一律还原成已保存的值。
// 只监听这四个字段：其它设置项（AI Key、工作流等）改动跟界面观感无关。
watch(
  () => [draft.themeMode, draft.themeScheme, draft.fontFamily, draft.fontSize, draft.accentColor],
  () => {
    previewAppearance({
      themeMode: draft.themeMode,
      themeScheme: draft.themeScheme,
      fontFamily: draft.fontFamily,
      fontSize: draft.fontSize,
      accentColor: draft.accentColor,
    });
  },
);

// ---- 模式 × 配色方案 ----
const MODE_OPTIONS: { id: Settings["themeMode"]; label: string; icon: Component }[] = [
  { id: "light", label: "浅色", icon: Sun },
  { id: "dark", label: "深色", icon: Moon },
  { id: "system", label: "跟随系统", icon: Monitor },
];

/** 当前生效的明暗（跟随系统时按系统偏好）—— 决定列出哪一组方案 */
const previewMode = computed<ThemeMode>(() =>
  draft.themeMode === "system"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light"
    : draft.themeMode,
);
const visibleSchemes = computed(() => schemesForMode(previewMode.value));

/**
 * 卡片是否高亮。跟随系统时两组的「第一个方案」都算选中 ——
 * 否则切到跟随系统后，当前用着的那套方案会没有任何一张卡片被选中，看起来像丢了配置。
 */
function isSchemeActive(id: string): boolean {
  if (draft.themeMode !== "system") return draft.themeScheme === id;
  return resolveScheme(previewMode.value, draft.themeScheme) === id;
}

/**
 * 切模式：如果当前方案不属于新模式，顺手换成新模式的第一套。
 * 不做这一步的话，深色模式下会留着一个浅色方案 id，界面靠 resolveScheme 兜底，
 * 但用户看到的选中态与自己点过的对不上。
 */
function pickMode(mode: Settings["themeMode"]) {
  draft.themeMode = mode;
  if (mode === "system") return; // 跟随系统保留用户原来的方案，运行时按系统明暗解析
  if (modeOfTheme(draft.themeScheme) !== mode) {
    draft.themeScheme = schemesForMode(mode)[0]?.id ?? draft.themeScheme;
  }
}
function pickScheme(id: string) {
  draft.themeScheme = id;
  // 在浅色模式里点了深色方案（理论上卡片已过滤，防御一下）：模式跟着走，
  // 否则会存进一个「深色方案 + 浅色模式」的组合，界面与选中态不一致
  const m = modeOfTheme(id);
  if (m && draft.themeMode !== "system") draft.themeMode = m;
}
/** 关窗时还原。取消按钮、X、Esc 都走这里 —— 三条路只留一个出口才不会漏 */
function closeWithoutSaving() {
  restoreSettings();
  emit("close");
}
const tab = ref<
  "user" | "ai" | "appearance" | "personal" | "workflow" | "remote" | "shortcuts" | "about"
>(
  (props.initialTab as
    | "user"
    | "ai"
    | "appearance"
    | "personal"
    | "workflow"
    | "remote"
    | "shortcuts"
    | "about") || "user"
);

// AI 连通性自测。原来这件事在「保存」里顺手做，结果是网络一断连设置都改不了——
// 连通性属于「想知道就问」的问题，改成显式按钮，保存只管保存。
const testing = ref(false);
const testResult = ref<{ ok: boolean; msg: string } | null>(null);

async function testConn() {
  if (testing.value || !draft.aiBaseUrl.trim()) return;
  testing.value = true;
  testResult.value = null;
  try {
    await aiVerify(draft.aiBaseUrl, draft.aiApiKey, draft.aiModel);
    testResult.value = { ok: true, msg: "连接成功" };
  } catch (e) {
    // 关弹窗会 abortAi()：那是用户自己的动作，不算失败
    if (isAbortError(e)) return;
    testResult.value = { ok: false, msg: humanizeMsg(e) };
  } finally {
    testing.value = false;
  }
}

// 仓库网页链接：按仓库存 localStorage（gz.remoteLinks），留空自动推断
const remoteLink = ref("");
const remoteLinkCustom = ref(false);
// 本次打开后用户是否亲手改过网页链接：保存 origin 时不能拿旧状态覆盖这份草稿
const remoteLinkDirty = ref(false);
const originUrl = ref("");
// 记录这份地址是从哪个仓库读出来的：切仓库后旧输入不能写到新仓库
const originRepo = ref("");
// Git 远程地址与网页链接分开：前者是 push/pull 真正用的 origin，后者只用于打开网页
const originInput = ref("");
const originSaving = ref(false);
const originMsg = ref("");
const originErr = ref("");
const originChanged = computed(() => originInput.value.trim() !== originUrl.value);
const originHasCredentials = computed(() =>
  /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]+@/i.test(originInput.value.trim()),
);

// ---- 多远程：列表 / 默认远程 / 重命名 / 删除 ----
// 这些动作直接写 git 配置（重命名/删除）或本机偏好（默认远程），
// 不藏在「保存」里 —— 它们与外观草稿无关，取消设置也不该把用户确认过的远程操作撤掉。
const remotes = ref<api.RemoteEntry[]>([]);
const remotesLoading = ref(false);
const remotesErr = ref("");
const defaultRemote = ref("");
const remoteBusy = ref(false);
const remoteMsg = ref("");
const remoteErr = ref("");
const renaming = ref<{ name: string; value: string; err: string } | null>(null);
const deleting = ref<string | null>(null);

function syncDefaultRemote() {
  const saved = readDefaultRemotePrefs()[props.repo] ?? "";
  defaultRemote.value = resolveDefaultRemote(
    remotes.value.map((r) => r.name),
    saved,
  );
}

async function loadRemotes() {
  if (!props.repo) return;
  const target = props.repo;
  remotesLoading.value = true;
  remotesErr.value = "";
  try {
    const list = await api.remoteList(target);
    if (target !== props.repo) return; // 读取期间切了仓库：旧结果不能盖到新仓库上
    remotes.value = list;
    syncDefaultRemote();
  } catch (e) {
    if (target !== props.repo) return;
    remotes.value = [];
    remotesErr.value = humanizeMsg(e);
  } finally {
    if (target === props.repo) remotesLoading.value = false;
  }
}

// 设置弹窗开着时切仓库：远程列表必须跟着换，否则会拿上一个仓库的名字去操作新仓库
watch(
  () => props.repo,
  (r) => {
    renaming.value = null;
    deleting.value = null;
    remoteMsg.value = "";
    remoteErr.value = "";
    if (r) void loadRemotes();
    else remotes.value = [];
  },
);

function setDefaultRemote(name: string) {
  if (!props.repo || remoteBusy.value) return;
  const next = setDefaultRemotePref(readDefaultRemotePrefs(), props.repo, name);
  writeDefaultRemotePrefs(next);
  defaultRemote.value = name;
  remoteErr.value = "";
  remoteMsg.value = `默认远程已设为「${name}」。只影响本应用发起、且当前分支没有上游的操作。`;
}

/** 重命名/删除远程后，origin 地址与远程列表都可能变了；不覆盖用户正在编辑的草稿 */
async function refreshOriginAfterRemoteChange(target: string) {
  if (target !== props.repo) return; // 已经切走：旧仓库的地址不该写进新仓库的界面
  const before = originUrl.value;
  try {
    const url = await api.remoteUrl(target);
    if (target !== props.repo) return;
    originUrl.value = url;
    if (originInput.value.trim() === before.trim()) originInput.value = url;
  } catch {
    if (target !== props.repo) return;
    originUrl.value = "";
    if (originInput.value.trim() === before.trim()) originInput.value = "";
  }
}

function startRename(r: api.RemoteEntry) {
  remoteMsg.value = "";
  remoteErr.value = "";
  renaming.value = { name: r.name, value: r.name, err: "" };
  nextTick(() => document.getElementById("remote-rename-input")?.focus());
}

async function confirmRename() {
  const st = renaming.value;
  const target = props.repo;
  if (!st || !target || remoteBusy.value) return;
  const newName = st.value.trim();
  const err = remoteNameError(newName);
  if (err) {
    st.err = err;
    return;
  }
  if (newName === st.name) {
    renaming.value = null;
    return;
  }
  if (remotes.value.some((r) => r.name === newName)) {
    st.err = `已存在远程「${newName}」`;
    return;
  }
  remoteBusy.value = true;
  st.err = "";
  try {
    await api.remoteRename(target, st.name, newName);
    writeDefaultRemotePrefs(
      renameDefaultRemotePref(readDefaultRemotePrefs(), target, st.name, newName),
    );
    if (target !== props.repo) return;
    renaming.value = null;
    remoteErr.value = "";
    remoteMsg.value = `远程「${st.name}」已重命名为「${newName}」；指向它的上游已一并更新。`;
    await refreshOriginAfterRemoteChange(target);
    await loadRemotes();
  } catch (e) {
    if (target === props.repo) st.err = humanizeMsg(e);
  } finally {
    remoteBusy.value = false;
  }
}

function startDelete(name: string) {
  remoteMsg.value = "";
  remoteErr.value = "";
  deleting.value = name;
  nextTick(() => document.getElementById("remote-delete-cancel")?.focus());
}

async function confirmDelete() {
  const name = deleting.value;
  const target = props.repo;
  if (!name || !target || remoteBusy.value) return;
  remoteBusy.value = true;
  try {
    await api.remoteDelete(target, name);
    const prefs = readDefaultRemotePrefs();
    if (prefs[target] === name) {
      delete prefs[target];
      writeDefaultRemotePrefs(prefs);
    }
    if (target !== props.repo) return;
    deleting.value = null;
    remoteErr.value = "";
    remoteMsg.value = `已删除远程「${name}」及其远程跟踪引用。`;
    await refreshOriginAfterRemoteChange(target);
    await loadRemotes();
  } catch (e) {
    if (target === props.repo) remoteErr.value = humanizeMsg(e);
  } finally {
    remoteBusy.value = false;
  }
}

// 用户信息是仓库级 git config，不属于应用设置，单独存取
const userName = ref("");
const userEmail = ref("");
// 当前仓库关联的预设 id；空 = 自定义。关联本身也是本机偏好，保存时随身份一起落库
const activePresetId = ref("");
// 身份字段的行内校验结果（名字/邮箱成对：填了任意一项就必须两项齐全）
const userErrors = ref<IdentityFieldErrors>({});
// 手改身份即视为「不再关联预设」，避免保存后关联指向一份对不上的配置
function onUserIdentityInput() {
  activePresetId.value = "";
  userErrors.value = {};
}
// 选择预设、导入值时也把旧的行内错误清掉（保存时会重新校验）
watch([userName, userEmail], () => {
  userErrors.value = {};
});
// 预设库增删改即时落本机：让提交面板立刻按新的关联刷新显示
function onPresetLibraryChanged() {
  if (props.repo) emit("identity-changed", props.repo);
}
onMounted(async () => {
  if (props.repo) {
    originRepo.value = props.repo;
    try {
      originUrl.value = await api.remoteUrl(props.repo);
    } catch (e) {
      // 不再完全静默：无远程/命令失败时在输入框 placeholder 可见（空串 → placeholder 提示）
      originUrl.value = "";
      console.warn("[git-zen] 读取 origin 失败:", e);
    }
    originInput.value = originUrl.value;
  }
  const custom =
    readJsonObject<Record<string, string>>("gz.remoteLinks", {})[props.repo] ?? "";
  remoteLinkCustom.value = !!custom;
  // 默认填充 origin URL；用户改过则显示自定义值
  remoteLink.value = custom || originUrl.value;
  remoteLinkDirty.value = false;
  if (!props.repo) return;
  activePresetId.value = activePresetOf(readIdentityStore(), props.repo)?.id ?? "";
  try {
    const [n, e] = await api.getUser(props.repo);
    userName.value = n;
    userEmail.value = e;
  } catch (e) {
    // 后端已用 `config --default ""` 把「没配过」与真失败分开，走到这里说明仓库真的读不了；
    // 不再完全静默——留一条日志，输入框保持空的 placeholder 提示用户去配
    userName.value = "";
    userEmail.value = "";
    console.warn("[git-zen] 读取提交者信息失败:", e);
  }
  // 远程列表与 origin 地址互不依赖：origin 读失败时列表仍可能有别的远程
  await loadRemotes();
});

/** 保存 origin 地址。返回 true 表示可以继续关闭设置；false 时留在弹窗并就地显示原因。 */
async function saveOrigin(): Promise<boolean> {
  // 地址输入框属于打开设置时的仓库；异步期间即使切走，也只写回这个仓库
  const target = originRepo.value;
  if (!target) {
    originErr.value = "请先在左侧选择一个仓库";
    return false;
  }
  if (originSaving.value) return false;
  const url = originInput.value.trim();
  originErr.value = "";
  originMsg.value = "";
  // originUrl 来自 git remote get-url（已展开 insteadOf）；没改动时这里直接返回，
  // 不会把展开后的 URL 反写进 git 配置
  if (url === originUrl.value) {
    originMsg.value = "地址未变化";
    return true;
  }
  originSaving.value = true;
  try {
    await api.remoteSet(target, url);
    originUrl.value = url;
    // 网页链接若是自动推断（跟随 origin）且本次没被用户编辑，跟着换；
    // 用户自定义过或正在编辑的草稿不动
    if (!remoteLinkCustom.value && !remoteLinkDirty.value) remoteLink.value = url;
    emit("remote-changed", target, url);
    originMsg.value = "已保存。关闭设置后回到推送流程重新点击即可。";
    return true;
  } catch (e) {
    originErr.value = humanizeMsg(e);
    return false;
  } finally {
    originSaving.value = false;
  }
}

async function save() {
  // 地址属于独立配置：改了就先写 git，失败就别关窗，否则用户会以为保存成功了
  if (originRepo.value && originChanged.value) {
    const ok = await saveOrigin();
    if (!ok) {
      tab.value = "remote";
      return;
    }
  }
  // 提交身份按「打开设置时的仓库」写回：先校验，再 await 写入；失败留在用户页并就地报错
  const remoteRepo = originRepo.value;
  if (remoteRepo) {
    const errors = validateIdentity({ name: userName.value, email: userEmail.value });
    userErrors.value = errors;
    if (hasErrors(errors)) {
      tab.value = "user";
      return;
    }
    const n = userName.value.trim();
    const em = userEmail.value.trim();
    if (n || em) {
      try {
        await api.configUser(remoteRepo, n, em);
      } catch (e) {
        // 写入失败是事件，借邮箱下方那行就地显示；不关窗，避免用户以为已保存
        userErrors.value = { email: humanizeMsg(e) };
        tab.value = "user";
        return;
      }
    }
    // 只有「实际写进去的值就是这份预设」时才保留关联；手改或不一致一律解除，
    // 否则提交面板会长期显示「不来自预设」
    const store = readIdentityStore();
    const preset = store.presets.find((p) => p.id === activePresetId.value);
    const keep = !!preset && preset.name === n && preset.email === em;
    writeIdentityStore(setActivePreset(store, remoteRepo, keep ? preset.id : null));
    emit("identity-changed", remoteRepo);
  }
  // 保存不再顺手做网络验通：断网时连主题、字号都改不了是本末倒置，
  // 连通性交给 AI 页的「测试连接」按钮，结果就地显示。
  // 命名规则由 AI 生成面板直接写 settings，不在本弹窗的草稿里（draft 是打开时的快照）。
  // 整对象写回旧快照会覆盖掉期间在其他入口改过的规则；这里保留保存瞬间的实时值。
  Object.assign(settings, draft, { aiBranchRule: settings.aiBranchRule });
  // 外观可能早被 previewAppearance 画上去了，这里用权威值再画一次：
  // settings 的 watcher 只在「值真的变了」时触发，预览过的情况下它可能认为没变
  // （比如预览成 A → 又点回 B → 保存时 settings 里本来也是 B）
  restoreSettings();
  // 仓库链接写回 per-repo map
  const links = readJsonObject<Record<string, string>>("gz.remoteLinks", {});
  const link = remoteLink.value.trim();
  if (remoteRepo) {
    // 与 origin 相同 → 视为自动推断（存空）
    if (link && link !== originUrl.value) links[remoteRepo] = link;
    else delete links[remoteRepo];
    localStorage.setItem("gz.remoteLinks", JSON.stringify(links));
    remoteLink.value = link;
  }
  emit("close");
}

// Esc 关闭统一走 App 的 closeTopOverlay 分层链（此前这里的监听从未清理，一并移除）

// ---- 工作流管理（M12：配置面在设置页，执行面在工具栏）----
const wfExpanded = ref("");
// 删除工作流：改用真确认框。原来的两段式按钮（点一次变「确认删除？」再点一次）
// 既容易被误点，也没说清删的是哪个工作流。
const delFlow = ref<Workflow | null>(null);
const delCancelBtn = ref<{ $el: HTMLButtonElement } | null>(null);
function openDeleteFlow(w: Workflow) {
  delFlow.value = w;
  // 危险操作的安全默认：焦点落「取消」
  nextTick(() => delCancelBtn.value?.$el.focus());
}
function confirmDeleteFlow() {
  const w = delFlow.value;
  delFlow.value = null;
  if (!w) return;
  workflows.splice(workflows.indexOf(w), 1);
  if (wfExpanded.value === w.id) wfExpanded.value = "";
}
function addFlow() {
  const wf: Workflow = { id: newFlowId(), name: `工作流 ${workflows.length + 1}`, steps: [] };
  workflows.push(wf);
  wfExpanded.value = wf.id;
}

// ---- 导入 / 导出：把配置当文件传给别人 ----
// 与「复制」的区别：复制留在本机同一个 store 里，导入导出跨机器、跨人。
const ioMsg = ref<{ kind: "ok" | "err"; text: string } | null>(null);
const ioBusy = ref(false);

async function exportFlows(list: Workflow[], title: string) {
  if (!list.length || ioBusy.value) return;
  ioBusy.value = true;
  ioMsg.value = null;
  try {
    const target = await saveDialog({
      title,
      defaultPath: exportFileName(list),
      filters: [{ name: "工作流配置", extensions: ["json"] }],
    });
    if (!target) return;
    await api.writeTextFile(target, toFileText(list));
    ioMsg.value = { kind: "ok", text: `已导出 ${list.length} 个工作流` };
  } catch (e) {
    ioMsg.value = { kind: "err", text: humanizeMsg(e) };
  } finally {
    ioBusy.value = false;
  }
}

async function importFlows() {
  if (ioBusy.value) return;
  ioBusy.value = true;
  ioMsg.value = null;
  try {
    const picked = await openDialog({
      title: "导入工作流配置",
      multiple: false,
      filters: [{ name: "工作流配置", extensions: ["json"] }],
    });
    // 取消对话框返回 null，不是错误
    if (!picked || Array.isArray(picked)) return;
    const text = await api.readTextFile(picked);
    const res = parseWorkflowFile(text, newFlowId);
    if (!res.ok) {
      ioMsg.value = { kind: "err", text: res.error };
      return;
    }
    // 重名加后缀而不是覆盖：导入是「加东西进来」，不该动到已有的
    const taken = workflows.map((w) => w.name);
    for (const wf of res.workflows) {
      wf.name = uniqueName(wf.name, taken);
      taken.push(wf.name); // 同一文件里两条同名也要各自区分
      workflows.push(wf);
    }
    ioMsg.value = {
      kind: "ok",
      text: `已导入 ${res.workflows.length} 个工作流${res.skipped ? `（跳过 ${res.skipped} 个无法识别）` : ""}`,
    };
  } catch (e) {
    ioMsg.value = { kind: "err", text: humanizeMsg(e) };
  } finally {
    ioBusy.value = false;
  }
}
// 复制：深拷贝后插在原工作流后面。步骤是嵌套结构，浅拷贝会让两份共用同一个 steps
// 数组（改一个另一个跟着变），所以走 JSON 往返 —— 工作流数据是纯 JSON，没有函数/Date。
function copyFlow(w: Workflow) {
  const i = workflows.indexOf(w);
  if (i < 0) return;
  const copy: Workflow = JSON.parse(JSON.stringify(w));
  copy.id = newFlowId();
  copy.name = `${w.name} 副本`;
  copy.pinned = false; // 钉住名额只有 3 个，副本不该悄悄占掉一个
  workflows.splice(i + 1, 0, copy);
  wfExpanded.value = copy.id;
}
// 复制步骤：同样深拷贝后插在下一步，省去重新配一遍参数
function copyStep(w: Workflow, i: number) {
  const s = w.steps[i];
  if (!s) return;
  w.steps.splice(i + 1, 0, JSON.parse(JSON.stringify(s)) as WorkflowStep);
}
function renameFlow(w: Workflow) {
  wfRename.value = { id: w.id, draft: w.name };
  // 打开即选中原名，改名不用先手动清空
  nextTick(() => wfRenameInput.value?.$el.select());
}
const wfRename = ref<{ id: string; draft: string } | null>(null);
const wfRenameInput = ref<{ $el: HTMLInputElement } | null>(null);
// 输入法组词中的 Enter 是确认候选词，不该顺手提交半成品名称
function onRenameEnter(e: KeyboardEvent) {
  if (e.isComposing) return;
  confirmFlowRename();
}
function confirmFlowRename() {
  const r = wfRename.value;
  const name = r?.draft.trim();
  wfRename.value = null;
  if (!r || !name) return;
  const wf = workflows.find((x) => x.id === r.id);
  if (wf) wf.name = name;
}
// workflows 是 store 里的 reactive 数组，不能整体赋值（会切断 App.vue 持有的引用），
// 拖拽的 v-model 赋值转成原地 splice
const flowList = computed<Workflow[]>({
  get: () => workflows,
  set: (v) => workflows.splice(0, workflows.length, ...v),
});

// 钉住：工具栏只渲染前 3 个，超出的按钮置灰（见 App.vue 的 pinnedFlows）
const PIN_LIMIT = 3;
const pinnedCount = computed(() => workflows.filter((w) => w.pinned).length);
function togglePin(w: Workflow) {
  if (w.pinned) w.pinned = false;
  else if (pinnedCount.value < PIN_LIMIT) w.pinned = true;
}
function pinHint(w: Workflow): string {
  if (w.pinned) return "取消钉住";
  return pinnedCount.value >= PIN_LIMIT ? `最多钉 ${PIN_LIMIT} 个` : "钉到工具栏";
}

// 步骤类型图标：流程骨架一眼可辨，不必读文字
const STEP_ICONS: Record<WorkflowStep["kind"], Component> = {
  checkout: GitBranch,
  checkoutRemote: CloudDownload,
  pull: ArrowDownToLine,
  push: ArrowUpFromLine,
  merge: GitMerge,
  createBranch: GitBranchPlus,
  switchBack: Undo2,
  createMr: GitPullRequestCreate,
  commitPush: Upload,
  deleteBranch: Trash2,
  deleteRemoteBranch: CloudOff,
};
// 会动到工作区或可能中途卡住的步骤，执行前先给个交代
const DANGER_HINTS: Partial<Record<WorkflowStep["kind"], string>> = {
  merge: "合并可能产生冲突，冲突时流程会停在这一步",
  commitPush: "有改动时会 git add -A 把工作区全部改动（含未跟踪文件）一起提交",
  deleteBranch: "强制 -D 删除：未合并的提交会直接丢失，只能靠时间线找回",
  deleteRemoteBranch: "直接删掉远程仓库上的分支，别人拉取后也会看到它消失",
};

// 拖拽之外的键盘路径：Alt+↑/↓（拖拽对纯键盘用户不可达）
function moveStep(w: Workflow, i: number, d: -1 | 1) {
  const j = i + d;
  if (j < 0 || j >= w.steps.length) return;
  const [s] = w.steps.splice(i, 1);
  w.steps.splice(j, 0, s!);
}
const newStepKind = ref<WorkflowStep["kind"]>("checkout");
const newStepMode = ref<BranchRef["mode"]>("fixed");
const newStepName = ref("");
const newStepMsgSource = ref<"ai" | "fixed">("ai");
const newStepMessage = ref("");
const newStepPrefix = ref("");
const newStepLabel = ref("");
// 「新建分支」写死名字：填了就不在运行时要输入
const newStepBranchName = ref("");
const addStepErr = ref("");
// 与执行期同一判据：refspec 会删到别的命名空间（如远程 tag），编辑时就不让存
function isRefspec(name: string): boolean {
  const n = name.trim();
  return /^refs\//.test(n) || n.includes(":") || n.startsWith("+");
}
// 静默失败会让人以为按钮坏了：说清缺哪一项
function missingHint(): string {
  const k = newStepKind.value;
  if ((k === "checkout" || k === "merge") && newStepMode.value === "fixed")
    return "请先填分支名，或把模式改成「起始分支」/「运行时输入」";
  if (k === "commitPush" && newStepMsgSource.value === "fixed")
    return "请先填固定提交信息，或把信息来源改成「AI 生成」";
  if ((k === "deleteBranch" || k === "deleteRemoteBranch") && !newStepName.value.trim())
    return "请先填要删除的分支名";
  if (k === "deleteRemoteBranch" && isRefspec(newStepName.value))
    return "远程删除只接受分支名本身（如 feat/x），refs/… / +… / foo:bar 会在执行时被拒";
  if (k === "checkoutRemote" && !newStepName.value.trim())
    return "请先填要检出的远程分支名（不带 origin/）";
  if (k === "checkoutRemote" && isRefspec(newStepName.value))
    return "只填分支名本身（如 release/dev），不要写 refs/… / +… / foo:bar";
  if (k === "createMr" && !newStepName.value.trim()) return "请先填 MR 的目标分支（如 dev）";
  return "当前配置不完整，请检查后再添加";
}
function addStep(w: Workflow) {
  const s = buildDraftStep();
  if (!s) {
    addStepErr.value = missingHint();
    return;
  }
  addStepErr.value = "";
  w.steps.push(s);
}
// 开始补配置就把提示收起来
watch(
  [
    newStepKind,
    newStepMode,
    newStepName,
    newStepMsgSource,
    newStepMessage,
    newStepLabel,
    newStepBranchName,
  ],
  () => (addStepErr.value = ""),
);
function buildDraftStep(): WorkflowStep | null {
  switch (newStepKind.value) {
    case "checkout":
    case "merge":
      if (newStepMode.value === "fixed" && !newStepName.value.trim()) return null;
      return {
        kind: newStepKind.value,
        ref: {
          mode: newStepMode.value,
          name: newStepName.value.trim(),
          // label 只对「运行时输入」有意义（describeStep / flowInputSlots 会用它）
          label: newStepMode.value === "ask" ? newStepLabel.value.trim() || undefined : undefined,
        },
      };
    case "checkoutRemote": {
      // 复用分支名输入框：这个节点的名字同样是写死的（不做运行时输入——
      // 「每次手打同一个远程分支名」与固定名的意图正好相反）
      const name = newStepName.value.trim();
      return name ? { kind: "checkoutRemote", name } : null;
    }
    case "createMr": {
      // newStepName = 目标分支，newStepLabel = 可选标题（复用现有两个输入框，
      // 不为一个节点再加一套字段）
      const dst = newStepName.value.trim();
      if (!dst) return null;
      const title = newStepLabel.value.trim();
      return { kind: "createMr", dst, ...(title ? { title } : {}) };
    }
    case "pull":
      return { kind: "pull" };
    case "push":
      return { kind: "push" };
    case "switchBack":
      return { kind: "switchBack" };
    case "createBranch":
      return {
        kind: "createBranch",
        prefix: newStepPrefix.value.trim() || undefined,
        name: newStepBranchName.value.trim() || undefined,
      };
    case "commitPush": {
      const message = newStepMessage.value.trim();
      if (newStepMsgSource.value === "fixed" && !message) return null;
      return { kind: "commitPush", msgSource: newStepMsgSource.value, message: message || undefined };
    }
    // 清理类：名字写死在流程里（「跑完就删掉 feature/xxx」是固定意图，不适合运行时再问）
    case "deleteBranch": {
      const name = newStepName.value.trim();
      return name ? { kind: "deleteBranch", name } : null;
    }
    case "deleteRemoteBranch": {
      const name = newStepName.value.trim();
      if (!name || isRefspec(name)) return null;
      return { kind: "deleteRemoteBranch", name };
    }
  }
}
const KIND_LABELS: Record<WorkflowStep["kind"], string> = {
  checkout: "切换分支",
  checkoutRemote: "检出远程分支",
  pull: "拉取",
  commitPush: "提交推送",
  push: "推送",
  merge: "合并",
  createBranch: "新建分支",
  switchBack: "切回起始分支",
  createMr: "提 MR",
  deleteBranch: "删除分支",
  deleteRemoteBranch: "删除远程分支",
};
const STEP_KIND_OPTIONS = Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }));
const REF_MODE_OPTIONS = [
  { value: "fixed", label: "固定名" },
  { value: "start", label: "起始分支" },
  { value: "ask", label: "运行时输入" },
];
const MSG_SOURCE_OPTIONS = [
  { value: "ai", label: "AI 生成" },
  { value: "fixed", label: "固定文本" },
];
function refOf(s: WorkflowStep): BranchRef | null {
  return s.kind === "checkout" || s.kind === "merge" ? s.ref : null;
}

// 固定快捷键，仅展示（后续可做成可配置）。
// 这份清单是「界面承诺」，必须与实现同步 —— 改键位时同时改这里。
// 别按记忆写：它曾经就与实现对不上（写着「双击分支」，而代码早已改成单击）。
const SHORTCUT_GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: "全局",
    items: [
      ["Ctrl + P", "仓库切换器（模糊搜索，按最近使用排序）"],
      ["Ctrl + B", "分支切换器（搜索切换，或新建跟踪分支）"],
      ["Ctrl + Tab / Ctrl + Shift + Tab", "下一个 / 上一个可见仓库选项卡（分组内的不参与）"],
      ["Ctrl + 1..9", "跳到第 N 个可见仓库选项卡（分组内的仓库不占号）"],
      ["Ctrl + Shift + L", "折叠 / 展开左侧栏"],
      ["Ctrl + Shift + R", "折叠 / 展开右侧栏"],
      ["F5", "刷新当前仓库"],
      ["Esc", "按层级关闭最上层的浮层（弹窗 → 菜单 → 切换器）"],
    ],
  },
  {
    title: "提交",
    items: [["Ctrl + Enter", "提交（光标在提交信息框里时）"]],
  },
  {
    title: "diff 阅读（单文件 diff 与「文件变更历史」通用）",
    items: [
      ["Ctrl + F", "打开 / 关闭搜索栏"],
      ["Enter / Shift + Enter", "下一个 / 上一个命中（跨文件连续编号）"],
      ["Esc", "只关搜索栏，不关弹窗"],
    ],
  },
  {
    title: "工作流与设置",
    items: [
      ["Alt + ↑ / Alt + ↓", "上移 / 下移当前的步骤卡"],
      ["Enter 或 ,", "在分支前缀输入框里添加一个前缀"],
    ],
  },
  {
    title: "鼠标",
    items: [
      ["单击分支", "切换到该分支（当前分支不响应）"],
      ["单击历史行 / 变更文件行", "第一次选中，再点一次才打开"],
      ["双击侧栏分隔条", "折叠 / 展开该侧栏"],
      ["右键", "仓库选项卡、分组文件夹、分支、标签、文件、提交各有各的菜单"],
      [
        "拖动",
        "仓库选项卡拖到分组文件夹上即收纳；分组下拉与「管理分组」里的仓库可拖动换组，拖到标签栏空白处即移出分组",
      ],
    ],
  },
];

// AI 开关（Switch 用 boolean，与 draft.aiEnabled 'on'/'off' 互转）
const aiOn = computed({
  get: () => draft.aiEnabled === "on",
  set: (v: boolean) => (draft.aiEnabled = v ? "on" : "off"),
});

// 新建 MR 时生成标题/描述（依赖 AI 总开关，关闭时灰显禁用）
const mrAiGenOn = computed({
  get: () => draft.mrAiGen === "on",
  set: (v: boolean) => (draft.mrAiGen = v ? "on" : "off"),
});

// 热门字体选项（未安装的字体浏览器会自动回退，不会白屏）
const FONT_OPTIONS = [
  { value: '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif', label: "默认（现代系统字体）" },
  { value: '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif', label: "Segoe UI Variable" },
  { value: '"Microsoft YaHei", "PingFang SC", sans-serif', label: "微软雅黑" },
  { value: '"Inter", "Noto Sans SC", sans-serif', label: "Inter" },
  { value: '"MiSans", "Segoe UI", sans-serif', label: "MiSans" },
  { value: '"HarmonyOS Sans SC", "Segoe UI", sans-serif', label: "HarmonyOS Sans" },
  { value: '"Source Han Sans SC", "Noto Sans SC", sans-serif', label: "思源黑体" },
  { value: 'Consolas, "Cascadia Code", monospace', label: "等宽 · Consolas" },
];

// 分支前缀：存储为逗号分隔字符串；tag 式编辑
const prefixInput = ref("");
const prefixList = computed(() => parseBranchPrefixes(draft.branchPrefix));
// 输入法组词中的 Enter 是确认候选词，不该顺手把半成品前缀加进去
function onPrefixEnter(e: KeyboardEvent) {
  if (e.isComposing) return;
  e.preventDefault();
  addPrefix();
}
function addPrefix() {
  const v = prefixInput.value.trim().replace(/[,，]/g, "");
  if (!v) return;
  const list = prefixList.value;
  if (!list.includes(v)) {
    list.push(v);
    draft.branchPrefix = list.join(",");
  }
  prefixInput.value = "";
}
function removePrefix(p: string) {
  draft.branchPrefix = prefixList.value
    .filter((x: string) => x !== p)
    .join(",");
}

const NAV = [
  { id: "user", label: "用户信息", icon: User },
  { id: "ai", label: "AI", icon: Bot },
  { id: "appearance", label: "外观", icon: Palette },
  { id: "personal", label: "个性化", icon: UserCog },
  { id: "workflow", label: "工作流", icon: WorkflowIcon },
  { id: "remote", label: "远程", icon: Globe },
  { id: "shortcuts", label: "快捷键", icon: Keyboard },
  { id: "about", label: "关于", icon: Info },
] as const;
</script>

<template>
  <div
    v-trap
    class="fixed inset-0 z-30 flex items-center justify-center bg-scrim"
    role="dialog"
    aria-modal="true"
    aria-labelledby="dlg-settings-title"
    @click.self="closeWithoutSaving()"
  >
    <!-- 880x520：热力图满幅 + 各页留白；窗口过小时回退 95vw/95vh（热力图横向滚动，内容区滚动） -->
    <div class="settings-frame pop-in surface flex overflow-hidden rounded-lg">
      <!-- 左侧导航 -->
      <nav class="settings-nav shrink-0 space-y-0.5 border-r border-border bg-muted/30 p-2">
        <button
          v-for="item in NAV"
          :key="item.id"
          :class="[
            'flex w-full cursor-pointer items-center gap-2 rounded-sm px-3 py-1.5 text-left text-base transition-colors duration-fast',
            tab === item.id ? 'bg-row-selected font-medium text-foreground' : 'text-muted-foreground hover:bg-hover',
          ]"
          @click="tab = item.id"
        >
          <component :is="item.icon" class="size-4" :class="tab === item.id ? 'text-primary' : ''" />
          {{ item.label }}
        </button>
      </nav>

      <!-- 右侧内容 -->
      <div class="flex min-w-0 flex-1 flex-col">
        <header class="dialog-header flex shrink-0 items-center">
          <span id="dlg-settings-title" class="dialog-title">设置</span>
          <span class="flex-1" />
          <Button variant="ghost" size="icon" aria-label="关闭设置且不保存" @click="closeWithoutSaving()"><X class="size-4" /></Button>
        </header>

        <div class="settings-content min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <!-- 用户信息（仓库级） -->
          <template v-if="tab === 'user'">
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">提交者信息</h3>
              <div class="space-y-3">
                <div class="settings-field-row flex items-start gap-3">
                  <label for="settings-user-name" class="w-16 shrink-0 pt-1.5 text-xs text-muted-foreground">名字</label>
                  <div class="min-w-0 flex-1">
                    <Input
                      id="settings-user-name"
                      v-model="userName"
                      placeholder="提交历史中显示的名字"
                      :aria-invalid="!!userErrors.name"
                      :aria-describedby="userErrors.name ? 'settings-user-name-err' : undefined"
                      @input="onUserIdentityInput"
                    />
                    <p v-if="userErrors.name" id="settings-user-name-err" class="mt-1 text-xs text-destructive">
                      {{ userErrors.name }}
                    </p>
                  </div>
                </div>
                <div class="settings-field-row flex items-start gap-3">
                  <label for="settings-user-email" class="w-16 shrink-0 pt-1.5 text-xs text-muted-foreground">邮箱</label>
                  <div class="min-w-0 flex-1">
                    <Input
                      id="settings-user-email"
                      v-model="userEmail"
                      placeholder="you@example.com"
                      :aria-invalid="!!userErrors.email"
                      :aria-describedby="userErrors.email ? 'settings-user-email-err' : undefined"
                      @input="onUserIdentityInput"
                    />
                    <p v-if="userErrors.email" id="settings-user-email-err" class="mt-1 text-xs text-destructive">
                      {{ userErrors.email }}
                    </p>
                  </div>
                </div>
              </div>
              <p class="mt-2 text-xs text-muted-foreground">
                保存到当前仓库的 git config（{{ props.repo || "未选择仓库" }}）
              </p>
            </section>

            <section v-if="props.repo">
              <IdentityPresetField
                :repo="props.repo"
                v-model:name="userName"
                v-model:email="userEmail"
                v-model:active-id="activePresetId"
                @changed="onPresetLibraryChanged"
              />
            </section>

            <!-- 提交热力图（只统计上方邮箱名下的提交） -->
            <section v-if="props.repo">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">提交热力图</h3>
              <CommitHeatmap :repo="props.repo" :author-email="userEmail" />
            </section>
          </template>

          <!-- AI -->
          <template v-else-if="tab === 'ai'">
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">AI 服务（OpenAI 兼容协议）</h3>
              <div class="mb-4 flex items-center justify-between rounded-md border border-border bg-muted/25 px-3 py-2">
                <span class="text-xs">启用 AI 功能</span>
                <Switch aria-label="启用 AI 功能" v-model="aiOn" />
              </div>
              <div
                :class="[
                  'mb-4 flex items-center justify-between rounded-md border border-border bg-muted/25 px-3 py-2',
                  aiOn ? '' : 'pointer-events-none opacity-40',
                ]"
              >
                <div class="min-w-0 pr-3">
                  <span class="text-xs">生成 MR 标题与描述</span>
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    右键「远程」新建 MR 时，先按 merge-base diff 生成标题与描述供预览确认
                  </p>
                </div>
                <Switch aria-label="生成 MR 标题与描述" v-model="mrAiGenOn" :disabled="!aiOn" />
              </div>
              <div :class="['space-y-3', aiOn ? '' : 'pointer-events-none opacity-40']">
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-ai-url" class="w-16 shrink-0 text-xs text-muted-foreground">Base URL</label>
                  <Input id="settings-ai-url" v-model="draft.aiBaseUrl" placeholder="https://api.openai.com/v1" />
                </div>
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-ai-key" class="w-16 shrink-0 text-xs text-muted-foreground">API Key</label>
                  <Input id="settings-ai-key" v-model="draft.aiApiKey" type="password" placeholder="sk-…（本地 Ollama 可留空）" />
                </div>
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-ai-model" class="w-16 shrink-0 text-xs text-muted-foreground">模型</label>
                  <Input id="settings-ai-model" v-model="draft.aiModel" placeholder="gpt-4o-mini / deepseek-chat / qwen2.5 …" />
                </div>
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-ai-language" class="w-16 shrink-0 text-xs text-muted-foreground">提交语言</label>
                  <Select
                    id="settings-ai-language" v-model="draft.aiCommitLang"
                    class="w-40"
                    :options="[
                      { value: '中文', label: '中文' },
                      { value: 'English', label: 'English' },
                    ]"
                  />
                </div>
              </div>
              <div class="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  variant="quiet"
                  size="sm"
                  :disabled="testing || !draft.aiBaseUrl.trim()"
                  @click="testConn"
                >
                  <Spinner v-if="testing" :size="14" />
                  {{ testing ? "测试中…" : "测试连接" }}
                </Button>
                <span
                  v-if="testResult"
                  class="break-words text-xs"
                  :class="testResult.ok ? 'text-foreground' : 'text-destructive'"
                >
                  <template v-if="testResult.ok">✓ </template>{{ testResult.msg }}
                </span>
              </div>
              <p class="mt-2 text-xs text-muted-foreground">
                兼容 OpenAI/DeepSeek/Kimi 等任意兼容服务；本地 Ollama 填
                http://localhost:11434/v1 且 Key 留空。Key 存本机 localStorage，不会上传。
              </p>
            </section>
          </template>

          <!-- 外观 -->
          <template v-else-if="tab === 'appearance'">
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">模式</h3>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="m in MODE_OPTIONS"
                  :key="m.id"
                  :class="[
                    'flex cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-xs transition-colors duration-fast',
                    draft.themeMode === m.id
                      ? 'border-primary/60 bg-row-selected text-foreground'
                      : 'border-border hover:bg-hover',
                  ]"
                  @click="pickMode(m.id)"
                >
                  <component :is="m.icon" class="size-3.5" :class="draft.themeMode === m.id ? 'text-primary' : ''" />
                  {{ m.label }}
                </button>
              </div>
            </section>

            <section class="mt-5">
              <div class="mb-2 flex items-baseline gap-2">
                <h3 class="text-xs tracking-wide text-muted-foreground">配色方案</h3>
                <span class="text-2xs text-muted-foreground">
                  {{ draft.themeMode === "system" ? "跟随系统时按系统明暗自动选择" : "" }}
                </span>
              </div>
              <!-- 卡片列出核心配色：纯文字标签认不出「这套是什么感觉」，
                   而选主题这件事本来就是看颜色决定的 -->
              <div class="settings-theme-grid grid grid-cols-2 gap-2">
                <button
                  v-for="s in visibleSchemes"
                  :key="s.id"
                  :class="[
                    'group relative cursor-pointer rounded-lg border p-2.5 text-left transition-colors duration-fast',
                    isSchemeActive(s.id)
                      ? 'border-primary/60 bg-row-selected'
                      : 'border-border hover:bg-hover',
                  ]"
                  :aria-pressed="isSchemeActive(s.id)"
                  @click="pickScheme(s.id)"
                >
                  <!-- 色块：画布 / 卡片 / 主色 / 前景 / 成功 / 修改 -->
                  <div class="flex items-center gap-1">
                    <span
                      v-for="(c, i) in s.swatches"
                      :key="i"
                      class="size-3.5 rounded-full ring-1 ring-inset ring-black/10"
                      :style="{ background: c }"
                    />
                  </div>
                  <div class="mt-2 flex items-center gap-1">
                    <span class="min-w-0 flex-1 truncate text-xs font-medium">{{ s.label }}</span>
                    <Check
                      v-if="isSchemeActive(s.id)"
                      class="size-3.5 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                  </div>
                </button>
              </div>
              <p v-if="!visibleSchemes.length" class="py-6 text-center text-xs text-muted-foreground">
                该模式暂无可选配色方案。
              </p>
            </section>

            <section class="mt-5">
              <div class="mb-2 flex items-baseline gap-2">
                <h3 class="text-xs tracking-wide text-muted-foreground">强调色</h3>
                <span class="text-2xs text-muted-foreground">深浅主题下自动微调明度，保证可读</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button
                  v-for="p in ACCENT_PRESETS"
                  :key="p.id"
                  type="button"
                  class="grid size-7 cursor-pointer place-items-center rounded-full ring-1 ring-black/15 ring-inset transition-transform duration-fast hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary/60"
                  :style="{ background: p.hex }"
                  :aria-label="`强调色：${p.label}`"
                  :aria-pressed="draft.accentColor === p.hex"
                  :title="p.label"
                  @click="draft.accentColor = p.hex"
                >
                  <Check
                    v-if="draft.accentColor === p.hex"
                    class="size-3.5"
                    :style="{ color: pickPrimaryForeground(p.hex) }"
                    aria-hidden="true"
                  />
                </button>
                <label
                  class="relative flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border px-2 text-xs transition-colors duration-fast hover:bg-hover focus-within:ring-2 focus-within:ring-focus-ring"
                  title="用取色器选择任意颜色"
                >
                  <span
                    class="size-4 rounded-full ring-1 ring-black/15 ring-inset"
                    :style="{ background: draft.accentColor || ACCENT_FALLBACK }"
                    aria-hidden="true"
                  />
                  <span>自定义</span>
                  <input
                    type="color"
                    class="absolute inset-0 cursor-pointer opacity-0"
                    :value="draft.accentColor || ACCENT_FALLBACK"
                    aria-label="自定义强调色"
                    @input="draft.accentColor = ($event.target as HTMLInputElement).value"
                  />
                </label>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-7 text-xs"
                  :disabled="!draft.accentColor"
                  title="恢复当前主题自带的紫罗兰"
                  @click="draft.accentColor = ''"
                >
                  恢复默认
                </Button>
              </div>
              <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
                只改强调色，不动画布、卡片与语义色；选中后立即预览，保存后生效。清空即恢复默认。
              </p>
            </section>

            <section class="mt-5">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">字体</h3>
              <div class="space-y-3">
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-font-family" class="w-16 shrink-0 text-xs text-muted-foreground">UI 字体</label>
                  <Select
                    id="settings-font-family" v-model="draft.fontFamily"
                    :options="FONT_OPTIONS"
                  />
                </div>
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-font-size" class="w-16 shrink-0 text-xs text-muted-foreground">字号</label>
                  <!-- 数字框而不是滑杆：滑杆滑不出精确值，也没法一眼看出当前是几号。
                       夹取放在 change（失焦/回车）而不是 input —— 边打字边夹会把
                       「1」→ 14、「16」打成「146」→ 17，根本没法输。 -->
                  <Input
                    id="settings-font-size" v-model.number="draft.fontSize"
                    type="number"
                    :min="FONT_SIZE_MIN"
                    :max="FONT_SIZE_MAX"
                    step="1"
                    class="h-7 w-16 text-sm"
                    @change="draft.fontSize = clampFontSize(draft.fontSize)"
                  />
                  <span class="text-xs text-muted-foreground"
                    >px（{{ FONT_SIZE_MIN }}–{{ FONT_SIZE_MAX }}）</span
                  >
                </div>
              </div>
            </section>
          </template>

          <!-- 个性化 -->
          <template v-else-if="tab === 'personal'">
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">分支前缀（可多个）</h3>
              <!-- tag 式编辑：回车/逗号添加，点 × 删除；存储仍是逗号分隔字符串，创建弹窗下拉自动同步 -->
              <div class="flex min-h-[32px] flex-wrap items-center gap-1.5 rounded-md border border-border bg-input-bg px-2 py-1.5">
                <span
                  v-for="p in prefixList"
                  :key="p"
                  class="flex items-center gap-1 rounded-xs bg-primary-soft px-1.5 py-0.5 font-mono text-xs text-foreground"
                >
                  {{ p }}
                  <X class="size-3 cursor-pointer hover:text-destructive" @click="removePrefix(p)" />
                </span>
                <input
                  v-model="prefixInput"
                  placeholder="输入前缀后回车，如 feat/"
                  class="min-w-[140px] flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                  @keydown.enter="onPrefixEnter"
                  @keydown.,.prevent="addPrefix"
                  @blur="addPrefix"
                />
              </div>
              <p class="mt-2 text-xs text-muted-foreground">
                新建分支弹窗的前缀下拉会同步这里；名字已含前缀时不重复加。
              </p>
            </section>

            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">性能</h3>
              <div class="settings-field-row flex items-center gap-3">
                <label for="settings-cache-size" class="w-16 shrink-0 text-xs text-muted-foreground">切换缓存</label>
                <input
                  id="settings-cache-size" v-model.number="draft.repoCacheSize"
                  type="range"
                  min="1"
                  max="30"
                  class="flex-1 accent-[var(--primary)]"
                />
                <span class="w-14 text-right text-xs">{{ draft.repoCacheSize }} 个仓库</span>
              </div>
              <p class="mt-2 text-xs text-muted-foreground">
                最近打开的仓库切换时直接恢复快照秒开；开了很多仓库时调大更顺。只存内存不落盘，调大对内存影响很小。
              </p>
            </section>

            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">交互</h3>
              <div class="flex items-start justify-between gap-3 rounded-md border border-border bg-muted/25 px-3 py-2">
                <div class="min-w-0">
                  <div class="text-xs">推送前预览</div>
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    点推送时先列出这次要推哪些提交。推送发出去就没有撤销，建议保留。
                  </p>
                </div>
                <Switch aria-label="推送前预览" v-model="draft.pushPreview" />
              </div>
            </section>

          </template>

          <!-- 工作流 -->
          <template v-else-if="tab === 'workflow'">
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">什么是工作流</h3>
              <p class="mb-4 text-xs leading-relaxed text-muted-foreground">
                把「切分支 → 拉取 → 合并 → 推送」这类固定套路串起来，工具栏
                <WorkflowIcon class="inline size-3.5 align-[-2px] text-primary" /> 按钮下拉一键执行。
                步骤自上而下顺序执行，任一步失败立即中止；「提交推送」在有改动时自动全部暂存，无改动时跳过。
              </p>
              <div class="mb-3 flex flex-wrap items-center gap-1.5">
                <Button variant="secondary" size="sm" @click="addFlow">
                  <Plus class="size-3.5" /> 新建工作流
                </Button>
                <Button variant="ghost" size="sm" :disabled="ioBusy" @click="importFlows">
                  <ArrowDownToLine class="size-3.5" /> 导入…
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  :disabled="ioBusy || !workflows.length"
                  title="把全部工作流存成一个文件，可发给别人导入"
                  @click="exportFlows([...workflows], '导出全部工作流')"
                >
                  <ArrowUpFromLine class="size-3.5" /> 导出全部
                </Button>
                <span
                  v-if="ioMsg"
                  class="min-w-0 flex-1 truncate text-xs"
                  :class="ioMsg.kind === 'ok' ? 'text-muted-foreground' : 'text-destructive'"
                  :title="ioMsg.text"
                >
                  {{ ioMsg.text }}
                </span>
              </div>
              <div v-if="!workflows.length" class="py-10 text-center text-xs text-muted-foreground">
                还没有工作流。新建一个试试——先从「切 master → 拉取 → 新建分支」开始。
              </div>
              <VueDraggable
                v-model="flowList"
                :animation="150"
                :force-fallback="true"
                fallback-class="opacity-70"
                handle=".flow-handle"
                tag="div"
              >
                <div v-for="w in workflows" :key="w.id" class="mb-3 rounded-md border border-border">
                  <div class="settings-workflow-header flex flex-wrap items-center gap-2 px-3 py-2">
                    <GripVertical
                      class="flow-handle size-3.5 shrink-0 cursor-grab text-muted-foreground"
                      @click.stop
                    />
                    <button
                      class="settings-workflow-title flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-base" :title="w.name"
                      @click="wfExpanded = wfExpanded === w.id ? '' : w.id"
                    >
                      <ChevronDown
                        class="size-3 shrink-0 text-muted-foreground transition-transform duration-fast"
                        :class="wfExpanded !== w.id && '-rotate-90'"
                      />
                      <WorkflowIcon class="size-3.5 shrink-0 text-primary" />
                      <span class="truncate font-medium">{{ w.name }}</span>
                      <span class="shrink-0 text-xs text-muted-foreground tabular-nums">{{ w.steps.length }} 步</span>
                    </button>
                    <Tooltip :text="pinHint(w)">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7"
                        :class="w.pinned ? 'text-primary' : 'text-muted-foreground'"
                        :disabled="!w.pinned && pinnedCount >= PIN_LIMIT"
                        :aria-pressed="!!w.pinned"
                        :aria-label="`${w.pinned ? '取消钉住' : '钉住'} ${w.name}`"
                        @click="togglePin(w)"
                      >
                        <Pin class="size-3.5" :fill="w.pinned ? 'currentColor' : 'none'" />
                      </Button>
                    </Tooltip>
                    <Tooltip text="复制">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7 text-muted-foreground hover:text-primary"
                        :aria-label="`复制 ${w.name}`"
                        @click="copyFlow(w)"
                      >
                        <Copy class="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip text="导出为文件">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7 text-muted-foreground hover:text-primary"
                        :disabled="ioBusy"
                        :aria-label="`导出 ${w.name}`"
                        @click="exportFlows([w], `导出「${w.name}」`)"
                      >
                        <FileDown class="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip text="重命名">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7 text-muted-foreground hover:text-primary"
                        :aria-label="`重命名 ${w.name}`"
                        @click="renameFlow(w)"
                      >
                        <Pencil class="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip text="删除">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7 text-muted-foreground hover:text-destructive"
                        :aria-label="`删除 ${w.name}`"
                        @click="openDeleteFlow(w)"
                      >
                        <Trash2 class="size-3.5" />
                      </Button>
                    </Tooltip>
                  </div>
                <div v-if="wfExpanded === w.id" class="border-t border-border/60 px-3 py-2.5">
                  <!-- 步骤卡：拖拽排序（键盘走 Alt+↑/↓）+ 类型图标 + 参数行内编辑 -->
                  <VueDraggable
                    v-model="w.steps"
                    :animation="150"
                    :force-fallback="true"
                    fallback-class="opacity-70"
                    handle=".step-handle"
                    tag="div"
                  >
                    <div
                      v-for="(s, si) in w.steps"
                      :key="si"
                      tabindex="0"
                      role="group"
                      :aria-label="`第 ${si + 1} 步：${KIND_LABELS[s.kind]}，Alt+↑/↓ 可调整顺序`"
                      class="mb-1.5 rounded-md border border-border/70 bg-muted/20 px-2.5 py-2 outline-none focus-visible:border-primary/60"
                      @keydown.alt.up.prevent="moveStep(w, si, -1)"
                      @keydown.alt.down.prevent="moveStep(w, si, 1)"
                    >
                      <div class="settings-step-row flex flex-wrap items-center gap-2">
                        <GripVertical
                          class="step-handle size-3.5 shrink-0 cursor-grab text-muted-foreground"
                          @click.stop
                        />
                        <span
                          class="grid size-5 shrink-0 place-items-center rounded-xs bg-primary-soft text-2xs font-medium text-foreground"
                        >{{ si + 1 }}</span>
                        <component :is="STEP_ICONS[s.kind]" class="size-3.5 shrink-0 text-muted-foreground" />
                        <span class="w-16 shrink-0 text-xs font-medium">{{ KIND_LABELS[s.kind] }}</span>
                        <Tooltip v-if="DANGER_HINTS[s.kind]" :text="DANGER_HINTS[s.kind]!">
                          <TriangleAlert class="size-3.5 shrink-0 text-[var(--c-mod)]" />
                        </Tooltip>
                        <div class="settings-step-params flex min-w-0 flex-1 items-center gap-1.5">
                          <template v-if="refOf(s)">
                            <Select
                              :model-value="refOf(s)!.mode"
                              class="h-7 w-28 shrink-0 text-xs"
                              :options="REF_MODE_OPTIONS"
                              @update:model-value="(m: string | number) => { const r = refOf(s); if (r) r.mode = m as BranchRef['mode']; }"
                            />
                            <Input
                              v-if="refOf(s)!.mode === 'fixed'"
                              :model-value="refOf(s)!.name ?? ''"
                              class="h-7 min-w-0 flex-1 text-xs"
                              placeholder="分支名"
                              @update:model-value="(v: string | number) => { const r = refOf(s); if (r) r.name = String(v); }"
                            />
                            <Input
                              v-else-if="refOf(s)!.mode === 'ask'"
                              :model-value="refOf(s)!.label ?? ''"
                              class="h-7 min-w-0 flex-1 text-xs"
                              placeholder="提示文字（可选，如「发布分支」）"
                              @update:model-value="(v: string | number) => { const r = refOf(s); if (r) r.label = String(v) || undefined; }"
                            />
                            <span v-else class="min-w-0 flex-1 text-xs text-muted-foreground">
                              使用执行开始时的当前分支
                            </span>
                          </template>
                          <template v-else-if="s.kind === 'commitPush'">
                            <Select
                              :model-value="s.msgSource"
                              class="h-7 w-28 shrink-0 text-xs"
                              :options="MSG_SOURCE_OPTIONS"
                              @update:model-value="(m: string | number) => (s.msgSource = m as 'ai' | 'fixed')"
                            />
                            <Input
                              v-if="s.msgSource === 'fixed'"
                              :model-value="s.message ?? ''"
                              class="h-7 min-w-0 flex-1 text-xs"
                              placeholder="固定提交信息"
                              @update:model-value="(v: string | number) => (s.message = String(v))"
                            />
                            <span v-else class="min-w-0 flex-1 text-xs text-muted-foreground">执行时由 AI 读取暂存区 diff 生成</span>
                          </template>
                          <template v-else-if="s.kind === 'createBranch'">
                            <Input
                              :model-value="s.name ?? ''"
                              class="h-7 min-w-0 flex-1 text-xs"
                              placeholder="固定分支名（留空 = 运行时输入）"
                              @update:model-value="(v: string | number) => (s.name = String(v) || undefined)"
                            />
                            <Input
                              :model-value="s.prefix ?? ''"
                              class="h-7 w-28 shrink-0 text-xs"
                              placeholder="前缀"
                              @update:model-value="(v: string | number) => (s.prefix = String(v) || undefined)"
                            />
                          </template>
                          <template v-else-if="s.kind === 'deleteBranch' || s.kind === 'deleteRemoteBranch'">
                            <Input
                              :model-value="s.name"
                              class="h-7 min-w-0 flex-1 text-xs"
                              :placeholder="
                                s.kind === 'deleteRemoteBranch'
                                  ? '远程上的分支名（不带 origin/）'
                                  : '要删除的本地分支名'
                              "
                              @update:model-value="(v: string | number) => (s.name = String(v))"
                            />
                          </template>
                          <Input
                            v-else-if="s.kind === 'checkoutRemote'"
                            :model-value="s.name"
                            class="h-7 min-w-0 flex-1 text-xs"
                            placeholder="远程分支名（不带 origin/，如 release/dev）"
                            @update:model-value="(v: string | number) => (s.name = String(v))"
                          />
                          <template v-else-if="s.kind === 'createMr'">
                            <Input
                              :model-value="s.dst"
                              class="h-7 min-w-0 flex-1 text-xs"
                              placeholder="目标分支"
                              @update:model-value="(v: string | number) => (s.dst = String(v))"
                            />
                            <Input
                              :model-value="s.title ?? ''"
                              class="h-7 min-w-0 flex-1 text-xs"
                              placeholder="标题（可选）"
                              @update:model-value="
                                (v: string | number) => (s.title = String(v) || undefined)
                              "
                            />
                          </template>
                          <span
                            v-else
                            class="min-w-0 flex-1 text-xs text-muted-foreground"
                          >{{ s.kind === "pull" ? "拉取并合并远程更新" : s.kind === "push" ? "推送当前分支（无上游自动 -u）" : "回到执行开始时所在的分支" }}</span>
                        </div>
                        <Tooltip text="复制步骤">
                          <Button
                            variant="ghost"
                            size="icon"
                            class="ml-auto h-7 w-7 text-muted-foreground hover:text-primary"
                            aria-label="复制步骤"
                            @click="copyStep(w, si)"
                          >
                            <Copy class="size-3.5" />
                          </Button>
                        </Tooltip>
                        <Button
                          variant="ghost"
                          size="icon"
                          class="h-7 w-7 text-muted-foreground hover:text-destructive"
                          aria-label="删除步骤"
                          @click="w.steps.splice(si, 1)"
                        >
                          <X class="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  </VueDraggable>
                  <div
                    v-if="!w.steps.length"
                    class="mb-2 rounded-md border border-dashed border-border px-3 py-3 text-center text-xs text-muted-foreground"
                  >
                    还没有步骤，从下面添加第一步。
                  </div>
                  <!-- 添加步骤 -->
                  <div class="rounded-md border border-dashed border-border px-2.5 py-2.5">
                    <div class="mb-2 text-xs text-muted-foreground">添加步骤</div>
                    <div class="settings-add-step flex flex-wrap items-center gap-1.5">
                      <Select v-model="newStepKind" class="h-8 w-36 shrink-0 text-xs" :options="STEP_KIND_OPTIONS" />
                      <template v-if="newStepKind === 'checkout' || newStepKind === 'merge'">
                        <Select v-model="newStepMode" class="h-8 w-28 shrink-0 text-xs" :options="REF_MODE_OPTIONS" />
                        <Input
                          v-if="newStepMode === 'fixed'"
                          v-model="newStepName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          placeholder="分支名"
                        />
                        <Input
                          v-else-if="newStepMode === 'ask'"
                          v-model="newStepLabel"
                          class="h-8 min-w-0 flex-1 text-xs"
                          placeholder="提示文字（可选，如「发布分支」）"
                        />
                      </template>
                      <template v-else-if="newStepKind === 'commitPush'">
                        <Select v-model="newStepMsgSource" class="h-8 w-28 shrink-0 text-xs" :options="MSG_SOURCE_OPTIONS" />
                        <Input
                          v-if="newStepMsgSource === 'fixed'"
                          v-model="newStepMessage"
                          class="h-8 min-w-0 flex-1 text-xs"
                          placeholder="固定提交信息"
                        />
                      </template>
                      <template v-else-if="newStepKind === 'createBranch'">
                        <Input
                          v-model="newStepBranchName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          placeholder="固定分支名（留空 = 运行时输入）"
                        />
                        <Input
                          v-model="newStepPrefix"
                          class="h-8 w-32 shrink-0 text-xs"
                          placeholder="前缀，如 feat/"
                        />
                      </template>
                      <template v-else-if="newStepKind === 'deleteBranch' || newStepKind === 'deleteRemoteBranch'">
                        <Input
                          v-model="newStepName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          :placeholder="
                            newStepKind === 'deleteRemoteBranch'
                              ? '远程上的分支名（不带 origin/）'
                              : '要删除的本地分支名'
                          "
                        />
                      </template>
                      <template v-else-if="newStepKind === 'checkoutRemote'">
                        <Input
                          v-model="newStepName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          placeholder="远程分支名（不带 origin/，如 release/dev）"
                        />
                      </template>
                      <template v-else-if="newStepKind === 'createMr'">
                        <Input
                          v-model="newStepName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          placeholder="目标分支（如 dev / master）"
                        />
                        <Input
                          v-model="newStepLabel"
                          class="h-8 min-w-0 flex-1 text-xs"
                          placeholder="标题（可选，留空由 MR 页自己取）"
                        />
                      </template>
                      <Button variant="default" size="sm" class="ml-auto h-8 shrink-0" @click="addStep(w)">
                        <Plus class="size-3.5" /> 添加
                      </Button>
                    </div>
                    <p v-if="addStepErr" class="mt-1.5 text-xs text-destructive">{{ addStepErr }}</p>
                  </div>
                </div>
              </div>
              </VueDraggable>
            </section>
          </template>

          <!-- 远程 -->
          <template v-else-if="tab === 'remote'">
            <section>
              <div class="mb-2 flex items-center gap-2">
                <h3 class="text-xs tracking-wide text-muted-foreground">远程</h3>
                <span v-if="remotes.length" class="text-2xs text-muted-foreground">
                  {{ remotes.length }} 个
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  class="ml-auto h-6 w-6 text-muted-foreground"
                  :disabled="remotesLoading || remoteBusy"
                  aria-label="刷新远程列表"
                  title="刷新远程列表"
                  @click="loadRemotes"
                >
                  <RefreshCw class="size-3.5" :class="remotesLoading && 'animate-spin'" />
                </Button>
              </div>
              <p class="mb-2 text-xs leading-relaxed text-muted-foreground">
                点圆圈把某个远程设为「默认远程」。默认远程只影响本应用发起、且当前分支还没有上游的
                push / pull；已有上游不会被改写。
              </p>
              <p v-if="remotesLoading" class="py-3 text-xs text-muted-foreground">读取中…</p>
              <p v-else-if="remotesErr" class="py-3 text-xs text-destructive" role="alert">
                {{ remotesErr }}
              </p>
              <p v-else-if="!remotes.length" class="py-3 text-xs text-muted-foreground">
                还没有远程。可在下方「origin 地址」新建一个。
              </p>
              <ul v-else class="divide-y divide-border rounded-md border border-border">
                <li v-for="r in remotes" :key="r.name" class="px-2.5 py-2">
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      class="flex min-w-0 shrink-0 items-center gap-1.5 rounded-xs px-1 py-0.5 text-left hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary/60"
                      role="button"
                      :aria-pressed="defaultRemote === r.name"
                      :disabled="remoteBusy"
                      :title="defaultRemote === r.name ? '当前默认远程' : `把「${r.name}」设为默认远程`"
                      @click="setDefaultRemote(r.name)"
                    >
                      <span
                        class="grid size-3.5 shrink-0 place-items-center rounded-full border"
                        :class="defaultRemote === r.name ? 'border-primary' : 'border-border'"
                        aria-hidden="true"
                      >
                        <span
                          v-if="defaultRemote === r.name"
                          class="size-2 rounded-full bg-primary"
                        />
                      </span>
                      <span class="truncate font-mono text-xs">{{ r.name }}</span>
                    </button>
                    <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground" :title="r.url">
                      {{ r.url }}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="size-6 shrink-0 text-muted-foreground"
                      :disabled="remoteBusy"
                      :aria-label="`重命名远程 ${r.name}`"
                      title="重命名远程（上游与远程跟踪引用会一起更新）"
                      @click="startRename(r)"
                    >
                      <Pencil class="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                      :disabled="remoteBusy"
                      :aria-label="`删除远程 ${r.name}`"
                      title="删除远程（本地分支与提交保留）"
                      @click="startDelete(r.name)"
                    >
                      <Trash2 class="size-3.5" />
                    </Button>
                  </div>

                  <div v-if="renaming?.name === r.name" class="mt-2 flex items-start gap-2">
                    <div class="min-w-0 flex-1">
                      <Input
                        id="remote-rename-input"
                        v-model="renaming.value"
                        class="h-7 font-mono text-xs"
                        spellcheck="false"
                        :aria-invalid="!!renaming.err"
                        @keydown.enter.prevent="confirmRename"
                        @keydown.esc.prevent.stop="renaming = null"
                      />
                      <p v-if="renaming.err" class="mt-1 text-xs text-destructive" role="alert">
                        {{ renaming.err }}
                      </p>
                    </div>
                    <Button size="sm" class="h-7 text-xs" :disabled="remoteBusy" @click="confirmRename">
                      重命名
                    </Button>
                    <Button variant="ghost" size="sm" class="h-7 text-xs" @click="renaming = null">
                      取消
                    </Button>
                  </div>

                  <div
                    v-if="deleting === r.name"
                    class="mt-2 rounded-md border border-destructive/40 bg-destructive/5 p-2"
                  >
                    <p class="text-xs leading-relaxed text-destructive">
                      删除远程「{{ r.name }}」？它的远程跟踪分支和指向它的上游配置会一并清除；
                      本地分支与提交不受影响。
                    </p>
                    <div class="mt-1.5 flex justify-end gap-1.5">
                      <Button
                        id="remote-delete-cancel"
                        variant="ghost"
                        size="sm"
                        class="h-6 text-xs"
                        @click="deleting = null"
                      >
                        取消
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        class="h-6 text-xs"
                        :disabled="remoteBusy"
                        @click="confirmDelete"
                      >
                        删除远程
                      </Button>
                    </div>
                  </div>
                </li>
              </ul>
              <p
                v-if="!defaultRemote && remotes.length"
                class="mt-1.5 text-xs leading-relaxed text-muted-foreground"
              >
                当前没有 origin，也没有显式默认远程：没有上游的首次推送 / 拉取会失败，请点选一个远程。
              </p>
              <p v-if="remoteMsg" class="mt-1.5 text-xs text-muted-foreground" role="status">
                {{ remoteMsg }}
              </p>
              <p v-if="remoteErr" class="mt-1.5 text-xs text-destructive" role="alert">
                {{ remoteErr }}
              </p>
            </section>

            <section class="mt-5">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">Git 远程地址（origin）</h3>
              <div class="flex gap-2">
                <Input
                  v-model="originInput"
                  class="min-w-0 flex-1"
                  placeholder="https://… 或 git@…（未配置则留空）"
                  spellcheck="false"
                  @keydown.enter.prevent="saveOrigin"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  class="shrink-0"
                  :disabled="originSaving || !props.repo"
                  @click="saveOrigin"
                >
                  <Spinner v-if="originSaving" :size="12" />
                  <span>{{ originSaving ? "保存中" : "保存地址" }}</span>
                </Button>
              </div>
              <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
                用于 push / pull。没有 origin 时新建，已有时只改地址；认证继续沿用系统 Git 的
                SSH key 或凭据配置。保存后回到推送流程主动重试，首次推送会自动建立上游。
              </p>
              <p v-if="originHasCredentials" class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                地址中的账号或令牌只写入本机 Git 配置，网页链接和错误提示不会显示这部分。
              </p>
              <p v-if="originMsg" class="mt-1.5 text-xs text-muted-foreground" role="status">
                {{ originMsg }}
              </p>
              <p v-if="originErr" class="mt-1.5 text-xs text-destructive" role="alert">
                {{ originErr }}
              </p>
            </section>
            <section class="mt-5">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">仓库网页链接</h3>
              <Input v-model="remoteLink" :placeholder="originUrl || '未配置 origin 远程'" @input="remoteLinkDirty = true" />
              <p class="mt-2 text-xs text-muted-foreground">
                默认跟随 origin 地址，可改为任意网页链接；主页状态栏「远程」按钮会打开它。
                清空保存则恢复自动推断。
              </p>
            </section>
            <section class="mt-5">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">新建 MR</h3>
              <p class="text-xs leading-relaxed text-muted-foreground">
                入口在分支右键菜单：源分支 = 当前分支，目标分支 = 被右键的那个分支。
                支持 GitHub / GitLab / Gitee / Bitbucket。
              </p>
            </section>
          </template>

          <!-- 快捷键 -->
          <template v-else-if="tab === 'shortcuts'">
            <div class="space-y-4">
              <section v-for="g in SHORTCUT_GROUPS" :key="g.title">
                <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ g.title }}</h3>
                <div class="divide-y divide-border rounded-md border border-border">
                  <div
                    v-for="[keys, desc] in g.items"
                    :key="keys"
                    class="settings-shortcut-row flex flex-wrap items-center justify-between gap-4 px-3 py-2"
                  >
                    <span class="shrink-0 rounded-xs bg-muted px-1.5 py-0.5 font-mono text-xs">{{ keys }}</span>
                    <span class="text-right text-xs text-muted-foreground">{{ desc }}</span>
                  </div>
                </div>
              </section>
            </div>
            <p class="mt-4 text-xs leading-relaxed text-muted-foreground">
              光标在输入框里时，全局键让给输入法与文本编辑：只保留 Esc、Ctrl + Tab，以及在切换器的搜索框里按
              Ctrl + P / Ctrl + B 把它自己关掉。
            </p>
          </template>

          <!-- 关于 -->
          <template v-else>
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">版本</h3>
              <div class="flex items-center gap-2">
                <span class="text-sm font-medium tabular-nums">Git Zen {{ appVersion || "—" }}</span>
                <Badge v-if="updateAvailable" variant="info">{{ updateAvailable }}</Badge>
              </div>
              <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
                启动时自动检查更新，之后每 6 小时复查一次。检查失败不会打扰你。
              </p>
              <div class="mt-3 flex flex-wrap items-center gap-2">
                <!-- 有待装版本时，主操作是「安装」而不是「检查」 -->
                <Button
                  v-if="updateAvailable && !updateBusy"
                  variant="default"
                  size="sm"
                  @click="emit('install-update')"
                >
                  <Download class="size-3.5" /> 安装 {{ updateAvailable }}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  :disabled="updateBusy"
                  @click="emit('check-update')"
                >
                  <Spinner v-if="updateBusy" :size="12" />
                  <RefreshCw v-else class="size-3.5" />
                  {{ updateBusy ? "检查中…" : "检查更新" }}
                </Button>
                <span
                  v-if="checkResult"
                  class="min-w-0 flex-1 truncate text-xs"
                  :class="checkResult.ok ? 'text-muted-foreground' : 'text-destructive'"
                  :title="checkResult.text"
                >
                  {{ checkResult.text }}
                </span>
              </div>
            </section>

            <section class="mt-5">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">链接</h3>
              <div class="flex flex-col items-start gap-1.5">
                <button
                  class="cursor-pointer text-xs text-primary hover:underline"
                  @click="emit('open-url', 'https://github.com/dla652009/git-zen')"
                >
                  GitHub 仓库
                </button>
                <button
                  class="cursor-pointer text-xs text-primary hover:underline"
                  @click="emit('open-url', 'https://github.com/dla652009/git-zen/releases')"
                >
                  更新日志 / 历史版本
                </button>
                <button
                  class="cursor-pointer text-xs text-primary hover:underline"
                  @click="emit('open-url', 'https://github.com/dla652009/git-zen/issues')"
                >
                  问题反馈
                </button>
              </div>
            </section>
          </template>
        </div>

        <!-- 底部操作条 -->
        <footer class="dialog-footer">
          <Button variant="ghost" size="sm" @click="closeWithoutSaving()">取消</Button>
          <Button variant="default" size="sm" @click="save">保存</Button>
        </footer>
      </div>
    </div>

    <!-- 删除工作流确认：组件内独立浮层，风格对齐 App.vue 的危险操作确认框。
         不进 overlays 的 overlayOrder —— 那张表是 App.vue 顶层浮层的，登记它得同步改 App.vue；
         Esc 因此由自己捕获（同 ContextMenu 的做法）。 -->
    <Transition name="dlg">
    <div
      v-if="delFlow"
      v-trap
      class="fixed inset-0 z-50 grid place-items-center bg-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-wf-del-title"
      @click.self="delFlow = null"
      @keydown.esc.stop="!$event.isComposing && (delFlow = null)"
    >
      <div class="dialog-shell w-dlg-md surface rounded-lg pop-in">
        <header class="dialog-header"><div id="dlg-wf-del-title" class="dialog-title">删除工作流</div></header>
        <div class="dialog-body text-sm leading-relaxed">确定删除「{{ delFlow.name }}」？删除后不可恢复。</div>
        <footer class="dialog-footer">
          <Button ref="delCancelBtn" variant="ghost" size="sm" @click="delFlow = null">取消</Button>
          <Button variant="destructive" size="sm" @click="confirmDeleteFlow">确认删除</Button>
        </footer>
      </div>
    </div>
    </Transition>

    <!-- 重命名工作流：pencil 按钮此前只写 wfRename、模板里没有对应 UI（点了没反应），这里补上输入框。
         同样不进 overlayOrder，Esc 自己捕获（同上面的删除确认框）。 -->
    <Transition name="dlg">
    <div
      v-if="wfRename"
      v-trap
      class="fixed inset-0 z-50 grid place-items-center bg-scrim"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-wf-rename-title"
      @click.self="wfRename = null"
      @keydown.esc.stop="!$event.isComposing && (wfRename = null)"
    >
      <div class="dialog-shell w-dlg-md surface rounded-lg pop-in">
        <header class="dialog-header"><div id="dlg-wf-rename-title" class="dialog-title">重命名工作流</div></header>
        <div class="dialog-body"><label class="dialog-field text-xs"><span class="font-medium">工作流名称</span>
        <Input
          ref="wfRenameInput"
          v-model="wfRename.draft"
          placeholder="工作流名称"
          @keydown.enter="onRenameEnter"
        /></label></div>
        <footer class="dialog-footer">
          <Button variant="ghost" size="sm" @click="wfRename = null">取消</Button>
          <Button variant="default" size="sm" :disabled="!wfRename.draft.trim()" @click="confirmFlowRename">保存</Button>
        </footer>
      </div>
    </div>
    </Transition>
  </div>
</template>
