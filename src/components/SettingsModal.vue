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
import { t } from "@/i18n";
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
const MODE_OPTIONS = computed<{ id: Settings["themeMode"]; label: string; icon: Component }[]>(
  () => [
    { id: "light", label: t("settings.mode.light"), icon: Sun },
    { id: "dark", label: t("settings.mode.dark"), icon: Moon },
    { id: "system", label: t("settings.mode.system"), icon: Monitor },
  ],
);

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
type SettingsTab =
  | "user"
  | "ai"
  | "appearance"
  | "personal"
  | "workflow"
  | "remote"
  | "shortcuts"
  | "about";
const tab = ref<SettingsTab>((props.initialTab as SettingsTab) || "user");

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
    testResult.value = { ok: true, msg: t("settings.connOk") };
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
  remoteMsg.value = t("settings.remote.defaultSet", { name });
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
    st.err = t("settings.remote.exists", { name: newName });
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
    remoteMsg.value = t("settings.remote.renamed", { old: st.name, new: newName });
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
    remoteMsg.value = t("settings.remote.deleted", { name });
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
    originErr.value = t("settings.remote.noRepoSelected");
    return false;
  }
  if (originSaving.value) return false;
  const url = originInput.value.trim();
  originErr.value = "";
  originMsg.value = "";
  // originUrl 来自 git remote get-url（已展开 insteadOf）；没改动时这里直接返回，
  // 不会把展开后的 URL 反写进 git 配置
  if (url === originUrl.value) {
    originMsg.value = t("settings.remote.unchanged");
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
    originMsg.value = t("settings.remote.saved");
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
  Object.assign(settings, draft, {
    aiBranchRule: settings.aiBranchRule,
    // 语言是立即生效的独立设置，draft 里存的是打开弹窗时的旧值，不能在这里覆盖回去
    language: settings.language,
  });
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
  const wf: Workflow = {
    id: newFlowId(),
    name: t("settings.wf.defaultName", { n: workflows.length + 1 }),
    steps: [],
  };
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
      filters: [{ name: t("settings.wf.configFilter"), extensions: ["json"] }],
    });
    if (!target) return;
    await api.writeTextFile(target, toFileText(list));
    ioMsg.value = {
      kind: "ok",
      text: t("settings.wf.exported", { count: list.length }),
    };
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
      title: t("settings.wf.importTitle"),
      multiple: false,
      filters: [{ name: t("settings.wf.configFilter"), extensions: ["json"] }],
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
      text:
        t("settings.wf.imported", { count: res.workflows.length }) +
        (res.skipped ? t("settings.wf.skipped", { count: res.skipped }) : ""),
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
  copy.name = t("settings.wf.copyName", { name: w.name });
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
  if (w.pinned) return t("settings.wf.pinHintUnpin");
  return pinnedCount.value >= PIN_LIMIT
    ? t("settings.wf.pinHintLimit", { count: PIN_LIMIT })
    : t("settings.wf.pinHintToolbar");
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
const DANGER_HINTS = computed<Partial<Record<WorkflowStep["kind"], string>>>(() => ({
  merge: t("settings.wf.dangerMerge"),
  commitPush: t("settings.wf.dangerCommitPush"),
  deleteBranch: t("settings.wf.dangerDeleteBranch"),
  deleteRemoteBranch: t("settings.wf.dangerDeleteRemoteBranch"),
}));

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
    return t("settings.wf.missingBranch");
  if (k === "commitPush" && newStepMsgSource.value === "fixed")
    return t("settings.wf.missingCommitMessage");
  if ((k === "deleteBranch" || k === "deleteRemoteBranch") && !newStepName.value.trim())
    return t("settings.wf.missingDeleteName");
  if (k === "deleteRemoteBranch" && isRefspec(newStepName.value))
    return t("settings.wf.missingRefspecRemote");
  if (k === "checkoutRemote" && !newStepName.value.trim())
    return t("settings.wf.missingRemoteBranch");
  if (k === "checkoutRemote" && isRefspec(newStepName.value))
    return t("settings.wf.missingRemoteRefspec");
  if (k === "createMr" && !newStepName.value.trim()) return t("settings.wf.missingMrTarget");
  return t("settings.wf.missingIncomplete");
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
const KIND_LABELS = computed<Record<WorkflowStep["kind"], string>>(() => ({
  checkout: t("settings.wf.kindCheckout"),
  checkoutRemote: t("settings.wf.kindCheckoutRemote"),
  pull: t("settings.wf.kindPull"),
  commitPush: t("settings.wf.kindCommitPush"),
  push: t("settings.wf.kindPush"),
  merge: t("settings.wf.kindMerge"),
  createBranch: t("settings.wf.kindCreateBranch"),
  switchBack: t("settings.wf.kindSwitchBack"),
  createMr: t("settings.wf.kindCreateMr"),
  deleteBranch: t("settings.wf.kindDeleteBranch"),
  deleteRemoteBranch: t("settings.wf.kindDeleteRemoteBranch"),
}));
const STEP_KIND_OPTIONS = computed(() =>
  Object.entries(KIND_LABELS.value).map(([value, label]) => ({ value, label })),
);
const REF_MODE_OPTIONS = computed(() => [
  { value: "fixed", label: t("settings.wf.refModeFixed") },
  { value: "start", label: t("settings.wf.refModeStart") },
  { value: "ask", label: t("settings.wf.refModeAsk") },
]);
const MSG_SOURCE_OPTIONS = computed(() => [
  { value: "ai", label: t("settings.wf.msgSourceAi") },
  { value: "fixed", label: t("settings.wf.msgSourceFixed") },
]);
function refOf(s: WorkflowStep): BranchRef | null {
  return s.kind === "checkout" || s.kind === "merge" ? s.ref : null;
}

// 固定快捷键，仅展示（后续可做成可配置）。
// 这份清单是「界面承诺」，必须与实现同步 —— 改键位时同时改这里。
// 别按记忆写：它曾经就与实现对不上（写着「双击分支」，而代码早已改成单击）。
const SHORTCUT_GROUPS = computed<{ title: string; items: [string, string][] }[]>(() => [
  {
    title: t("settings.shortcuts.groupGlobal"),
    items: [
      ["Ctrl + P", t("settings.shortcuts.repoSwitcher")],
      ["Ctrl + B", t("settings.shortcuts.branchSwitcher")],
      ["Ctrl + Tab / Ctrl + Shift + Tab", t("settings.shortcuts.nextTab")],
      ["Ctrl + 1..9", t("settings.shortcuts.jumpTab")],
      ["Ctrl + Shift + L", t("settings.shortcuts.toggleLeft")],
      ["Ctrl + Shift + R", t("settings.shortcuts.toggleRight")],
      ["F5", t("settings.shortcuts.refresh")],
      ["Esc", t("settings.shortcuts.esc")],
    ],
  },
  {
    title: t("settings.shortcuts.groupCommit"),
    items: [["Ctrl + Enter", t("settings.shortcuts.commit")]],
  },
  {
    title: t("settings.shortcuts.groupDiff"),
    items: [
      ["Ctrl + F", t("settings.shortcuts.diffSearch")],
      ["Enter / Shift + Enter", t("settings.shortcuts.diffNext")],
      ["Esc", t("settings.shortcuts.diffEsc")],
    ],
  },
  {
    title: t("settings.shortcuts.groupWorkflow"),
    items: [
      ["Alt + ↑ / Alt + ↓", t("settings.shortcuts.stepMove")],
      [t("settings.shortcuts.keyEnterOrComma"), t("settings.shortcuts.prefixAdd")],
    ],
  },
  {
    title: t("settings.shortcuts.groupMouse"),
    items: [
      [t("settings.shortcuts.keyClickBranch"), t("settings.shortcuts.clickBranch")],
      [t("settings.shortcuts.keyClickRow"), t("settings.shortcuts.clickRow")],
      [t("settings.shortcuts.keyDblSplitter"), t("settings.shortcuts.dblSplitter")],
      [t("settings.shortcuts.keyRightClick"), t("settings.shortcuts.rightClick")],
      [t("settings.shortcuts.keyDrag"), t("settings.shortcuts.drag")],
    ],
  },
]);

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

// 界面语言：直接读写 settings（不走 draft/保存）—— settings 的 watch 会立即持久化
// 并 applySettings() → setLocale()，切换后无需重启。取消设置只回滚外观草稿，
// 不会回滚语言，这是有意行为。
const languageModel = computed({
  get: () => settings.language,
  set: (v: string) => (settings.language = v === "en" ? "en" : "zh"),
});
const languageOptions = computed(() => [
  { value: "zh", label: t("settings.personal.languageZh") },
  { value: "en", label: t("settings.personal.languageEn") },
]);

// 提交语言下拉的 model 只收 string，这里窄化成 "zh" | "en"
const aiCommitLangModel = computed({
  get: () => draft.aiCommitLang,
  set: (v: string) => (draft.aiCommitLang = v === "en" ? "en" : "zh"),
});
const AI_LANG_OPTIONS = computed(() => [
  { value: "zh", label: t("settings.ai.langZh") },
  { value: "en", label: t("settings.ai.langEn") },
]);

// 热门字体选项（未安装的字体浏览器会自动回退，不会白屏）
const FONT_OPTIONS = computed(() => [
  {
    value: '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif',
    label: t("settings.font.default"),
  },
  {
    value: '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
    label: "Segoe UI Variable",
  },
  {
    value: '"Microsoft YaHei", "PingFang SC", sans-serif',
    label: t("settings.font.yahei"),
  },
  { value: '"Inter", "Noto Sans SC", sans-serif', label: "Inter" },
  { value: '"MiSans", "Segoe UI", sans-serif', label: "MiSans" },
  { value: '"HarmonyOS Sans SC", "Segoe UI", sans-serif', label: "HarmonyOS Sans" },
  {
    value: '"Source Han Sans SC", "Noto Sans SC", sans-serif',
    label: t("settings.font.sourceHan"),
  },
  { value: 'Consolas, "Cascadia Code", monospace', label: t("settings.font.mono") },
]);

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

const NAV = computed<{ id: SettingsTab; label: string; icon: Component }[]>(() => [
  { id: "user", label: t("settings.nav.user"), icon: User },
  { id: "ai", label: t("settings.nav.ai"), icon: Bot },
  { id: "appearance", label: t("settings.nav.appearance"), icon: Palette },
  { id: "personal", label: t("settings.nav.personal"), icon: UserCog },
  { id: "workflow", label: t("settings.nav.workflow"), icon: WorkflowIcon },
  { id: "remote", label: t("settings.nav.remote"), icon: Globe },
  { id: "shortcuts", label: t("settings.nav.shortcuts"), icon: Keyboard },
  { id: "about", label: t("settings.nav.about"), icon: Info },
]);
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
          :title="item.label"
          :class="[
            'flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-sm px-3 py-1.5 text-left text-base transition-colors duration-fast',
            tab === item.id ? 'bg-row-selected font-medium text-foreground' : 'text-muted-foreground hover:bg-hover',
          ]"
          @click="tab = item.id"
        >
          <component :is="item.icon" class="size-4 shrink-0" :class="tab === item.id ? 'text-primary' : ''" />
          <span class="truncate">{{ item.label }}</span>
        </button>
      </nav>

      <!-- 右侧内容 -->
      <div class="flex min-w-0 flex-1 flex-col">
        <header class="dialog-header flex shrink-0 items-center">
          <span id="dlg-settings-title" class="dialog-title">{{ t("settings.title") }}</span>
          <span class="flex-1" />
          <Button variant="ghost" size="icon" :aria-label="t('settings.closeNoSave')" @click="closeWithoutSaving()"><X class="size-4" /></Button>
        </header>

        <div class="settings-content min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <!-- 用户信息（仓库级） -->
          <template v-if="tab === 'user'">
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.user.section") }}</h3>
              <div class="space-y-3">
                <div class="settings-field-row flex items-start gap-3">
                  <label for="settings-user-name" class="w-16 shrink-0 pt-1.5 text-xs text-muted-foreground" :title="t('settings.user.name')">{{ t("settings.user.name") }}</label>
                  <div class="min-w-0 flex-1">
                    <Input
                      id="settings-user-name"
                      v-model="userName"
                      :placeholder="t('settings.user.namePlaceholder')"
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
                  <label for="settings-user-email" class="w-16 shrink-0 pt-1.5 text-xs text-muted-foreground" :title="t('settings.user.email')">{{ t("settings.user.email") }}</label>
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
                {{ t("settings.user.gitConfigHint", { repo: props.repo || t("settings.user.noRepo") }) }}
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
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.user.heatmap") }}</h3>
              <CommitHeatmap :repo="props.repo" :author-email="userEmail" />
            </section>
          </template>

          <!-- AI -->
          <template v-else-if="tab === 'ai'">
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.ai.service") }}</h3>
              <div class="mb-4 flex items-center justify-between rounded-md border border-border bg-muted/25 px-3 py-2">
                <span class="text-xs">{{ t("settings.ai.enable") }}</span>
                <Switch :aria-label="t('settings.ai.enable')" v-model="aiOn" />
              </div>
              <div
                :class="[
                  'mb-4 flex items-center justify-between rounded-md border border-border bg-muted/25 px-3 py-2',
                  aiOn ? '' : 'pointer-events-none opacity-40',
                ]"
              >
                <div class="min-w-0 pr-3">
                  <span class="text-xs">{{ t("settings.ai.mrGen") }}</span>
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    {{ t("settings.ai.mrGenHint") }}
                  </p>
                </div>
                <Switch :aria-label="t('settings.ai.mrGen')" v-model="mrAiGenOn" :disabled="!aiOn" />
              </div>
              <div :class="['space-y-3', aiOn ? '' : 'pointer-events-none opacity-40']">
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-ai-url" class="w-16 shrink-0 text-xs text-muted-foreground">Base URL</label>
                  <Input id="settings-ai-url" v-model="draft.aiBaseUrl" placeholder="https://api.openai.com/v1" />
                </div>
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-ai-key" class="w-16 shrink-0 text-xs text-muted-foreground">API Key</label>
                  <Input id="settings-ai-key" v-model="draft.aiApiKey" type="password" :placeholder="t('settings.ai.apiKeyPlaceholder')" />
                </div>
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-ai-model" class="w-16 shrink-0 text-xs text-muted-foreground" :title="t('settings.ai.model')">{{ t("settings.ai.model") }}</label>
                  <Input id="settings-ai-model" v-model="draft.aiModel" placeholder="gpt-4o-mini / deepseek-chat / qwen2.5 …" />
                </div>
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-ai-language" class="w-16 shrink-0 text-xs text-muted-foreground" :title="t('settings.ai.commitLang')">{{ t("settings.ai.commitLang") }}</label>
                  <Select
                    id="settings-ai-language" v-model="aiCommitLangModel"
                    class="w-40"
                    :options="AI_LANG_OPTIONS"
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
                  {{ testing ? t("settings.ai.testing") : t("settings.ai.testConn") }}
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
                {{ t("settings.ai.footnote") }}
              </p>
            </section>
          </template>

          <!-- 外观 -->
          <template v-else-if="tab === 'appearance'">
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.appearance.mode") }}</h3>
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
                <h3 class="text-xs tracking-wide text-muted-foreground">{{ t("settings.appearance.scheme") }}</h3>
                <span class="text-2xs text-muted-foreground">
                  {{ draft.themeMode === "system" ? t("settings.appearance.schemeFollowHint") : "" }}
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
                {{ t("settings.appearance.schemeEmpty") }}
              </p>
            </section>

            <section class="mt-5">
              <div class="mb-2 flex items-baseline gap-2">
                <h3 class="text-xs tracking-wide text-muted-foreground">{{ t("settings.appearance.accent") }}</h3>
                <span class="text-2xs text-muted-foreground">{{ t("settings.appearance.accentHint") }}</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button
                  v-for="p in ACCENT_PRESETS"
                  :key="p.id"
                  type="button"
                  class="grid size-7 cursor-pointer place-items-center rounded-full ring-1 ring-black/15 ring-inset transition-transform duration-fast hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary/60"
                  :style="{ background: p.hex }"
                  :aria-label="t('settings.appearance.accentAria', { name: p.label })"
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
                  :title="t('settings.appearance.pickColor')"
                >
                  <span
                    class="size-4 rounded-full ring-1 ring-black/15 ring-inset"
                    :style="{ background: draft.accentColor || ACCENT_FALLBACK }"
                    aria-hidden="true"
                  />
                  <span>{{ t("settings.appearance.custom") }}</span>
                  <input
                    type="color"
                    class="absolute inset-0 cursor-pointer opacity-0"
                    :value="draft.accentColor || ACCENT_FALLBACK"
                    :aria-label="t('settings.appearance.customAccentAria')"
                    @input="draft.accentColor = ($event.target as HTMLInputElement).value"
                  />
                </label>
                <Button
                  variant="ghost"
                  size="sm"
                  class="h-7 text-xs"
                  :disabled="!draft.accentColor"
                  :title="t('settings.appearance.restoreDefaultTitle')"
                  @click="draft.accentColor = ''"
                >
                  {{ t("settings.appearance.restoreDefault") }}
                </Button>
              </div>
              <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
                {{ t("settings.appearance.accentFootnote") }}
              </p>
            </section>

            <section class="mt-5">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.appearance.font") }}</h3>
              <div class="space-y-3">
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-font-family" class="w-16 shrink-0 text-xs text-muted-foreground" :title="t('settings.appearance.uiFont')">{{ t("settings.appearance.uiFont") }}</label>
                  <Select
                    id="settings-font-family" v-model="draft.fontFamily"
                    :options="FONT_OPTIONS"
                  />
                </div>
                <div class="settings-field-row flex items-center gap-3">
                  <label for="settings-font-size" class="w-16 shrink-0 text-xs text-muted-foreground" :title="t('settings.appearance.fontSize')">{{ t("settings.appearance.fontSize") }}</label>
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
                    >{{ t("settings.appearance.fontSizeUnit", { min: FONT_SIZE_MIN, max: FONT_SIZE_MAX }) }}</span
                  >
                </div>
              </div>
            </section>
          </template>

          <!-- 个性化 -->
          <template v-else-if="tab === 'personal'">
            <section>
              <div class="settings-field-row flex items-center gap-3">
                <label for="settings-language" class="w-24 shrink-0 text-xs text-muted-foreground" :title="t('settings.personal.language')">{{ t("settings.personal.language") }}</label>
                <Select
                  id="settings-language"
                  v-model="languageModel"
                  class="w-40"
                  :options="languageOptions"
                />
              </div>
              <p class="mt-2 text-xs text-muted-foreground">
                {{ t("settings.personal.languageHint") }}
              </p>
            </section>

            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.personal.prefixSection") }}</h3>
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
                  :placeholder="t('settings.personal.prefixPlaceholder')"
                  class="min-w-[140px] flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                  @keydown.enter="onPrefixEnter"
                  @keydown.,.prevent="addPrefix"
                  @blur="addPrefix"
                />
              </div>
              <p class="mt-2 text-xs text-muted-foreground">
                {{ t("settings.personal.prefixHint") }}
              </p>
            </section>

            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.personal.perf") }}</h3>
              <div class="settings-field-row flex items-center gap-3">
                <label for="settings-cache-size" class="w-16 shrink-0 text-xs text-muted-foreground" :title="t('settings.personal.cacheSize')">{{ t("settings.personal.cacheSize") }}</label>
                <input
                  id="settings-cache-size" v-model.number="draft.repoCacheSize"
                  type="range"
                  min="1"
                  max="30"
                  class="flex-1 accent-[var(--primary)]"
                />
                <span class="w-14 text-right text-xs">{{ t("settings.personal.repoCount", { count: draft.repoCacheSize }) }}</span>
              </div>
              <p class="mt-2 text-xs text-muted-foreground">
                {{ t("settings.personal.perfHint") }}
              </p>
            </section>

            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.personal.interaction") }}</h3>
              <div class="flex items-start justify-between gap-3 rounded-md border border-border bg-muted/25 px-3 py-2">
                <div class="min-w-0">
                  <div class="text-xs">{{ t("settings.personal.pushPreview") }}</div>
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    {{ t("settings.personal.pushPreviewHint") }}
                  </p>
                </div>
                <Switch :aria-label="t('settings.personal.pushPreview')" v-model="draft.pushPreview" />
              </div>
            </section>

          </template>

          <!-- 工作流 -->
          <template v-else-if="tab === 'workflow'">
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.wf.whatTitle") }}</h3>
              <p class="mb-4 text-xs leading-relaxed text-muted-foreground">
                {{ t("settings.wf.whatBefore") }}
                <WorkflowIcon class="inline size-3.5 align-[-2px] text-primary" />
                {{ t("settings.wf.whatAfter") }}
              </p>
              <div class="mb-3 flex flex-wrap items-center gap-1.5">
                <Button variant="secondary" size="sm" @click="addFlow">
                  <Plus class="size-3.5" /> {{ t("settings.wf.new") }}
                </Button>
                <Button variant="ghost" size="sm" :disabled="ioBusy" @click="importFlows">
                  <ArrowDownToLine class="size-3.5" /> {{ t("settings.wf.import") }}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  :disabled="ioBusy || !workflows.length"
                  :title="t('settings.wf.exportAllTitle')"
                  @click="exportFlows([...workflows], t('settings.wf.exportAllDialogTitle'))"
                >
                  <ArrowUpFromLine class="size-3.5" /> {{ t("settings.wf.exportAll") }}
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
                {{ t("settings.wf.empty") }}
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
                      <span class="shrink-0 text-xs text-muted-foreground tabular-nums">{{ t("settings.wf.steps", { count: w.steps.length }) }}</span>
                    </button>
                    <Tooltip :text="pinHint(w)">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7"
                        :class="w.pinned ? 'text-primary' : 'text-muted-foreground'"
                        :disabled="!w.pinned && pinnedCount >= PIN_LIMIT"
                        :aria-pressed="!!w.pinned"
                        :aria-label="w.pinned ? t('settings.wf.unpinAria', { name: w.name }) : t('settings.wf.pinAria', { name: w.name })"
                        @click="togglePin(w)"
                      >
                        <Pin class="size-3.5" :fill="w.pinned ? 'currentColor' : 'none'" />
                      </Button>
                    </Tooltip>
                    <Tooltip :text="t('common.copy')">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7 text-muted-foreground hover:text-primary"
                        :aria-label="`${t('common.copy')} ${w.name}`"
                        @click="copyFlow(w)"
                      >
                        <Copy class="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip :text="t('settings.wf.exportFile')">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7 text-muted-foreground hover:text-primary"
                        :disabled="ioBusy"
                        :aria-label="t('settings.wf.exportAria', { name: w.name })"
                        @click="exportFlows([w], t('settings.wf.exportOneTitle', { name: w.name }))"
                      >
                        <FileDown class="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip :text="t('common.rename')">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7 text-muted-foreground hover:text-primary"
                        :aria-label="t('settings.wf.renameAria', { name: w.name })"
                        @click="renameFlow(w)"
                      >
                        <Pencil class="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip :text="t('common.delete')">
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-7 w-7 text-muted-foreground hover:text-destructive"
                        :aria-label="t('settings.wf.deleteAria', { name: w.name })"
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
                      :aria-label="t('settings.wf.stepAria', { n: si + 1, kind: KIND_LABELS[s.kind] })"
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
                        <span class="w-24 shrink-0 truncate text-xs font-medium" :title="KIND_LABELS[s.kind]">{{ KIND_LABELS[s.kind] }}</span>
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
                              :placeholder="t('settings.wf.branchName')"
                              @update:model-value="(v: string | number) => { const r = refOf(s); if (r) r.name = String(v); }"
                            />
                            <Input
                              v-else-if="refOf(s)!.mode === 'ask'"
                              :model-value="refOf(s)!.label ?? ''"
                              class="h-7 min-w-0 flex-1 text-xs"
                              :placeholder="t('settings.wf.askLabel')"
                              @update:model-value="(v: string | number) => { const r = refOf(s); if (r) r.label = String(v) || undefined; }"
                            />
                            <span v-else class="min-w-0 flex-1 text-xs text-muted-foreground">
                              {{ t("settings.wf.useCurrent") }}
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
                              :placeholder="t('settings.wf.fixedMessage')"
                              @update:model-value="(v: string | number) => (s.message = String(v))"
                            />
                            <span v-else class="min-w-0 flex-1 text-xs text-muted-foreground">{{ t("settings.wf.aiMessage") }}</span>
                          </template>
                          <template v-else-if="s.kind === 'createBranch'">
                            <Input
                              :model-value="s.name ?? ''"
                              class="h-7 min-w-0 flex-1 text-xs"
                              :placeholder="t('settings.wf.fixedBranchName')"
                              @update:model-value="(v: string | number) => (s.name = String(v) || undefined)"
                            />
                            <Input
                              :model-value="s.prefix ?? ''"
                              class="h-7 w-28 shrink-0 text-xs"
                              :placeholder="t('settings.wf.prefix')"
                              @update:model-value="(v: string | number) => (s.prefix = String(v) || undefined)"
                            />
                          </template>
                          <template v-else-if="s.kind === 'deleteBranch' || s.kind === 'deleteRemoteBranch'">
                            <Input
                              :model-value="s.name"
                              class="h-7 min-w-0 flex-1 text-xs"
                              :placeholder="
                                s.kind === 'deleteRemoteBranch'
                                  ? t('settings.wf.remoteBranchName')
                                  : t('settings.wf.localBranchToDelete')
                              "
                              @update:model-value="(v: string | number) => (s.name = String(v))"
                            />
                          </template>
                          <Input
                            v-else-if="s.kind === 'checkoutRemote'"
                            :model-value="s.name"
                            class="h-7 min-w-0 flex-1 text-xs"
                            :placeholder="t('settings.wf.checkoutRemote')"
                            @update:model-value="(v: string | number) => (s.name = String(v))"
                          />
                          <template v-else-if="s.kind === 'createMr'">
                            <Input
                              :model-value="s.dst"
                              class="h-7 min-w-0 flex-1 text-xs"
                              :placeholder="t('settings.wf.targetBranch')"
                              @update:model-value="(v: string | number) => (s.dst = String(v))"
                            />
                            <Input
                              :model-value="s.title ?? ''"
                              class="h-7 min-w-0 flex-1 text-xs"
                              :placeholder="t('settings.wf.titleOptional')"
                              @update:model-value="
                                (v: string | number) => (s.title = String(v) || undefined)
                              "
                            />
                          </template>
                          <span
                            v-else
                            class="min-w-0 flex-1 text-xs text-muted-foreground"
                          >{{ s.kind === "pull" ? t("settings.wf.pullHint") : s.kind === "push" ? t("settings.wf.pushHint") : t("settings.wf.switchBackHint") }}</span>
                        </div>
                        <Tooltip :text="t('settings.wf.copyStep')">
                          <Button
                            variant="ghost"
                            size="icon"
                            class="ml-auto h-7 w-7 text-muted-foreground hover:text-primary"
                            :aria-label="t('settings.wf.copyStep')"
                            @click="copyStep(w, si)"
                          >
                            <Copy class="size-3.5" />
                          </Button>
                        </Tooltip>
                        <Button
                          variant="ghost"
                          size="icon"
                          class="h-7 w-7 text-muted-foreground hover:text-destructive"
                          :aria-label="t('settings.wf.deleteStep')"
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
                    {{ t("settings.wf.noSteps") }}
                  </div>
                  <!-- 添加步骤 -->
                  <div class="rounded-md border border-dashed border-border px-2.5 py-2.5">
                    <div class="mb-2 text-xs text-muted-foreground">{{ t("settings.wf.addStep") }}</div>
                    <div class="settings-add-step flex flex-wrap items-center gap-1.5">
                      <Select v-model="newStepKind" class="h-8 w-36 shrink-0 text-xs" :options="STEP_KIND_OPTIONS" />
                      <template v-if="newStepKind === 'checkout' || newStepKind === 'merge'">
                        <Select v-model="newStepMode" class="h-8 w-28 shrink-0 text-xs" :options="REF_MODE_OPTIONS" />
                        <Input
                          v-if="newStepMode === 'fixed'"
                          v-model="newStepName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          :placeholder="t('settings.wf.branchName')"
                        />
                        <Input
                          v-else-if="newStepMode === 'ask'"
                          v-model="newStepLabel"
                          class="h-8 min-w-0 flex-1 text-xs"
                          :placeholder="t('settings.wf.askLabel')"
                        />
                      </template>
                      <template v-else-if="newStepKind === 'commitPush'">
                        <Select v-model="newStepMsgSource" class="h-8 w-28 shrink-0 text-xs" :options="MSG_SOURCE_OPTIONS" />
                        <Input
                          v-if="newStepMsgSource === 'fixed'"
                          v-model="newStepMessage"
                          class="h-8 min-w-0 flex-1 text-xs"
                          :placeholder="t('settings.wf.fixedMessage')"
                        />
                      </template>
                      <template v-else-if="newStepKind === 'createBranch'">
                        <Input
                          v-model="newStepBranchName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          :placeholder="t('settings.wf.fixedBranchName')"
                        />
                        <Input
                          v-model="newStepPrefix"
                          class="h-8 w-32 shrink-0 text-xs"
                          :placeholder="t('settings.wf.stepPrefix')"
                        />
                      </template>
                      <template v-else-if="newStepKind === 'deleteBranch' || newStepKind === 'deleteRemoteBranch'">
                        <Input
                          v-model="newStepName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          :placeholder="
                            newStepKind === 'deleteRemoteBranch'
                              ? t('settings.wf.remoteBranchName')
                              : t('settings.wf.localBranchToDelete')
                          "
                        />
                      </template>
                      <template v-else-if="newStepKind === 'checkoutRemote'">
                        <Input
                          v-model="newStepName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          :placeholder="t('settings.wf.checkoutRemote')"
                        />
                      </template>
                      <template v-else-if="newStepKind === 'createMr'">
                        <Input
                          v-model="newStepName"
                          class="h-8 min-w-0 flex-1 text-xs"
                          :placeholder="t('settings.wf.mrTarget')"
                        />
                        <Input
                          v-model="newStepLabel"
                          class="h-8 min-w-0 flex-1 text-xs"
                          :placeholder="t('settings.wf.mrTitle')"
                        />
                      </template>
                      <Button variant="default" size="sm" class="ml-auto h-8 shrink-0" @click="addStep(w)">
                        <Plus class="size-3.5" /> {{ t("common.add") }}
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
                <h3 class="text-xs tracking-wide text-muted-foreground">{{ t("settings.remote.section") }}</h3>
                <span v-if="remotes.length" class="text-2xs text-muted-foreground">
                  {{ t("settings.remote.count", { count: remotes.length }) }}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  class="ml-auto h-6 w-6 text-muted-foreground"
                  :disabled="remotesLoading || remoteBusy"
                  :aria-label="t('settings.remote.refresh')"
                  :title="t('settings.remote.refresh')"
                  @click="loadRemotes"
                >
                  <RefreshCw class="size-3.5" :class="remotesLoading && 'animate-spin'" />
                </Button>
              </div>
              <p class="mb-2 text-xs leading-relaxed text-muted-foreground">
                {{ t("settings.remote.hint") }}
              </p>
              <p v-if="remotesLoading" class="py-3 text-xs text-muted-foreground">{{ t("settings.remote.loading") }}</p>
              <p v-else-if="remotesErr" class="py-3 text-xs text-destructive" role="alert">
                {{ remotesErr }}
              </p>
              <p v-else-if="!remotes.length" class="py-3 text-xs text-muted-foreground">
                {{ t("settings.remote.empty") }}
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
                      :title="defaultRemote === r.name ? t('settings.remote.currentDefault') : t('settings.remote.setDefaultTitle', { name: r.name })"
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
                      :aria-label="t('settings.remote.renameAria', { name: r.name })"
                      :title="t('settings.remote.renameTitle')"
                      @click="startRename(r)"
                    >
                      <Pencil class="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="size-6 shrink-0 text-muted-foreground hover:text-destructive"
                      :disabled="remoteBusy"
                      :aria-label="t('settings.remote.deleteAria', { name: r.name })"
                      :title="t('settings.remote.deleteTitle')"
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
                      {{ t("common.rename") }}
                    </Button>
                    <Button variant="ghost" size="sm" class="h-7 text-xs" @click="renaming = null">
                      {{ t("common.cancel") }}
                    </Button>
                  </div>

                  <div
                    v-if="deleting === r.name"
                    class="mt-2 rounded-md border border-destructive/40 bg-destructive/5 p-2"
                  >
                    <p class="text-xs leading-relaxed text-destructive">
                      {{ t("settings.remote.deleteConfirm", { name: r.name }) }}
                    </p>
                    <div class="mt-1.5 flex justify-end gap-1.5">
                      <Button
                        id="remote-delete-cancel"
                        variant="ghost"
                        size="sm"
                        class="h-6 text-xs"
                        @click="deleting = null"
                      >
                        {{ t("common.cancel") }}
                      </Button>
                      <Button
                        variant="destructive"
                        size="sm"
                        class="h-6 text-xs"
                        :disabled="remoteBusy"
                        @click="confirmDelete"
                      >
                        {{ t("settings.remote.deleteButton") }}
                      </Button>
                    </div>
                  </div>
                </li>
              </ul>
              <p
                v-if="!defaultRemote && remotes.length"
                class="mt-1.5 text-xs leading-relaxed text-muted-foreground"
              >
                {{ t("settings.remote.noDefaultHint") }}
              </p>
              <p v-if="remoteMsg" class="mt-1.5 text-xs text-muted-foreground" role="status">
                {{ remoteMsg }}
              </p>
              <p v-if="remoteErr" class="mt-1.5 text-xs text-destructive" role="alert">
                {{ remoteErr }}
              </p>
            </section>

            <section class="mt-5">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.remote.originSection") }}</h3>
              <div class="flex gap-2">
                <Input
                  v-model="originInput"
                  class="min-w-0 flex-1"
                  :placeholder="t('settings.remote.originPlaceholder')"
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
                  <span>{{ originSaving ? t("settings.remote.saving") : t("settings.remote.saveAddress") }}</span>
                </Button>
              </div>
              <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
                {{ t("settings.remote.originHint") }}
              </p>
              <p v-if="originHasCredentials" class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                {{ t("settings.remote.credentialsHint") }}
              </p>
              <p v-if="originMsg" class="mt-1.5 text-xs text-muted-foreground" role="status">
                {{ originMsg }}
              </p>
              <p v-if="originErr" class="mt-1.5 text-xs text-destructive" role="alert">
                {{ originErr }}
              </p>
            </section>
            <section class="mt-5">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.remote.webLink") }}</h3>
              <Input v-model="remoteLink" :placeholder="originUrl || t('settings.remote.webLinkPlaceholder')" @input="remoteLinkDirty = true" />
              <p class="mt-2 text-xs text-muted-foreground">
                {{ t("settings.remote.webLinkHint") }}
              </p>
            </section>
            <section class="mt-5">
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.remote.newMrSection") }}</h3>
              <p class="text-xs leading-relaxed text-muted-foreground">
                {{ t("settings.remote.newMrHint") }}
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
              {{ t("settings.shortcuts.footnote") }}
            </p>
          </template>

          <!-- 关于 -->
          <template v-else>
            <section>
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.about.version") }}</h3>
              <div class="flex items-center gap-2">
                <span class="text-sm font-medium tabular-nums">Git Zen {{ appVersion || "—" }}</span>
                <Badge v-if="updateAvailable" variant="info">{{ updateAvailable }}</Badge>
              </div>
              <p class="mt-2 text-xs leading-relaxed text-muted-foreground">
                {{ t("settings.about.autoCheck") }}
              </p>
              <div class="mt-3 flex flex-wrap items-center gap-2">
                <!-- 有待装版本时，主操作是「安装」而不是「检查」 -->
                <Button
                  v-if="updateAvailable && !updateBusy"
                  variant="default"
                  size="sm"
                  @click="emit('install-update')"
                >
                  <Download class="size-3.5" /> {{ t("settings.about.install", { version: updateAvailable }) }}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  :disabled="updateBusy"
                  @click="emit('check-update')"
                >
                  <Spinner v-if="updateBusy" :size="12" />
                  <RefreshCw v-else class="size-3.5" />
                  {{ updateBusy ? t("settings.about.checking") : t("settings.about.check") }}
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
              <h3 class="mb-2 text-xs tracking-wide text-muted-foreground">{{ t("settings.about.links") }}</h3>
              <div class="flex flex-col items-start gap-1.5">
                <button
                  class="cursor-pointer text-xs text-primary hover:underline"
                  @click="emit('open-url', 'https://github.com/dla652009/git-zen')"
                >
                  {{ t("settings.about.github") }}
                </button>
                <button
                  class="cursor-pointer text-xs text-primary hover:underline"
                  @click="emit('open-url', 'https://github.com/dla652009/git-zen/releases')"
                >
                  {{ t("settings.about.changelog") }}
                </button>
                <button
                  class="cursor-pointer text-xs text-primary hover:underline"
                  @click="emit('open-url', 'https://github.com/dla652009/git-zen/issues')"
                >
                  {{ t("settings.about.feedback") }}
                </button>
              </div>
            </section>
          </template>
        </div>

        <!-- 底部操作条 -->
        <footer class="dialog-footer">
          <Button variant="ghost" size="sm" @click="closeWithoutSaving()">{{ t("common.cancel") }}</Button>
          <Button variant="default" size="sm" @click="save">{{ t("common.save") }}</Button>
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
        <header class="dialog-header"><div id="dlg-wf-del-title" class="dialog-title">{{ t("settings.wf.deleteTitle") }}</div></header>
        <div class="dialog-body text-sm leading-relaxed">{{ t("settings.wf.deleteConfirm", { name: delFlow.name }) }}</div>
        <footer class="dialog-footer">
          <Button ref="delCancelBtn" variant="ghost" size="sm" @click="delFlow = null">{{ t("common.cancel") }}</Button>
          <Button variant="destructive" size="sm" @click="confirmDeleteFlow">{{ t("settings.wf.confirmDelete") }}</Button>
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
        <header class="dialog-header"><div id="dlg-wf-rename-title" class="dialog-title">{{ t("settings.wf.renameTitle") }}</div></header>
        <div class="dialog-body"><label class="dialog-field text-xs"><span class="font-medium">{{ t("settings.wf.name") }}</span>
        <Input
          ref="wfRenameInput"
          v-model="wfRename.draft"
          :placeholder="t('settings.wf.name')"
          @keydown.enter="onRenameEnter"
        /></label></div>
        <footer class="dialog-footer">
          <Button variant="ghost" size="sm" @click="wfRename = null">{{ t("common.cancel") }}</Button>
          <Button variant="default" size="sm" :disabled="!wfRename.draft.trim()" @click="confirmFlowRename">{{ t("common.save") }}</Button>
        </footer>
      </div>
    </div>
    </Transition>
  </div>
</template>
