import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { exportWorkbook } from './core/export';
import type { IdChange } from './core/ids';
import { collectCommandTargets } from './core/command-build';
import { displayNameOf, initialOf } from './core/collab/presence';
import { baseName, getHost, type HostApi } from './core/host';
import { normalizeProject, type NormalizeResult } from './core/migrate';
import { engineOf, isModuleVisible, visibleModules } from './core/modules';
import type {
  Character,
  CommandDef,
  CommandParamDef,
  EngineKind,
  ExpressionRow,
  LangKey,
  Line,
  LookupRow,
  ModuleId,
  Project,
  StoryOption,
  UiTextRow,
} from './core/types';
import { collabColorValue } from './state/prefs';
import {
  validateLocalization,
  validateProject,
  type Issue,
  type ValidationReport,
} from './core/validate';
import { validateBattle } from './core/battle-validate';
import {
  updateAttributeText,
  updateWeaponOptionNameText,
  updateWeaponText,
} from './state/battle-operations';
import type { BattlePage } from './state/battle-operations';
import type { SearchTarget } from './state/search';
import {
  addChapter,
  addCharacter,
  addCharacterAlias,
  addExpression,
  addCommandDef,
  addCommandModule,
  addCommandParam,
  addGoodsRow,
  addGroup,
  addAssetCategory,
  addItemType,
  addLookupRow,
  addOption,
  addUiText,
  collectGroupedLineRefs,
  createEmptyProject,
  insertLine,
  locateGroup,
  moveLines,
  moveLinesTogether,
  mutate,
  removeChapter,
  removeCharacter,
  removeCharacterAlias,
  removeExpression,
  removeGoodsRow,
  removeCommandDef,
  removeCommandModule,
  removeCommandParam,
  removeGroup,
  removeAssetCategory,
  removeLine,
  removeLines,
  removeLookupRow,
  removeItemType,
  removeOption,
  removeUiText,
  renameChapter,
  renameCommandBranch,
  renameCommandModule,
  renameCommandParam,
  renameGroup,
  renumberOneGroup,
  reorderCharacter,
  reorderCommandParam,
  reorderGoodsRow,
  reorderLine,
  reorderLookupRow,
  setGroupNote,
  updateCharacterAlias,
  updateCommandDef,
  updateExpression,
  updateGoodsRow,
  updateCommandParam,
  updateAssetCategory,
  updateItemText,
  updateItemType,
  updateItemTypeNameText,
  updateLookupRow,
  updateNameText,
  updateTextByUid,
  updateUiText,
  type InsertKind,
  type LookupKind,
} from './state/operations';
import {
  loadSettings,
  loadStoryLayout,
  loadUnrealPrefs,
  saveSettings,
  saveStoryLayout,
  saveUnrealPrefs,
  type Settings,
  type UnrealPrefs,
} from './state/prefs';
import { useProjectHistory } from './state/project-history';
import { BattleEditor } from './ui/BattleEditor';
import { BatchEditBar } from './ui/BatchEditBar';
import { ChapterFlow } from './ui/ChapterFlow';
import { CharacterEditor } from './ui/CharacterEditor';
import { CollabBadge } from './ui/CollabBadge';
import { CommandEditor } from './ui/CommandEditor';
import { ConflictPanel } from './ui/ConflictPanel';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { EngineBadge } from './ui/EngineBadge';
import { ExportEditor } from './ui/ExportEditor';
import { FileMenu } from './ui/FileMenu';
import { FirstContactDialog } from './ui/FirstContactDialog';
import { ForeignProjectDialog } from './ui/ForeignProjectDialog';
import { GlobalSearch } from './ui/GlobalSearch';
import { IssuePanel } from './ui/IssuePanel';
import { LineList } from './ui/LineList';
import { LocalizationEditor } from './ui/LocalizationEditor';
import { ImagesEditor } from './ui/ImagesEditor';
import { LookupEditor } from './ui/LookupEditor';
import { ModulePlaceholder } from './ui/ModulePlaceholder';
import { MoveLinesDialog } from './ui/MoveLinesDialog';
import { MergeSummaryDialog } from './ui/MergeSummaryDialog';
import { PreviewPlayer } from './ui/PreviewPlayer';
import { ProjectGate } from './ui/ProjectGate';
import { SettingsEditor } from './ui/SettingsEditor';
import { ScriptPalette } from './ui/ScriptPalette';
import { Sidebar } from './ui/Sidebar';
import { StoryOutline } from './ui/StoryOutline';
import { TextBoxEditor } from './ui/TextBoxEditor';
import { FontEditor } from './ui/FontEditor';
import { useFontFaces } from './ui/use-font-faces';
import { UpdatePrompt } from './ui/UpdatePanel';
import { ExportToUeDialog } from './ui/export/ExportToUeDialog';
import { useAssetLibrary } from './ui/use-asset-library';
import { useGodotConnection } from './ui/use-godot-connection';
import { useUnrealConnection } from './ui/use-unreal-connection';
import { useCollab } from './ui/useCollab';
import { useUpdater } from './ui/use-updater';
import { useRememberedChoice, useScrollMemory } from './ui/view-memory';

/** 一个模块的校验结果，右上角的总数弹层与模块底部的校验条都用它 */
interface ModuleCheck {
  key: Module;
  label: string;
  report: ValidationReport;
}

/**
 * 界面所处的阶段：
 *   loading —— 正在按上次的文件路径读项目
 *   gate    —— 还没确定项目文件，先把编辑界面挡住
 *   ready   —— 项目文件已确定，可以编辑，改动直接写回它
 */
type Phase = 'loading' | 'gate' | 'ready';

type Module = ModuleId | 'character' | 'export' | 'settings';

/** 剧情模块里的子模块：脚本（章节 / 段落 / 对话）/ 角色 / 文本框 */
type StoryPage = 'script' | 'characters' | 'textbox';

const STORY_PAGES: { key: StoryPage; label: string }[] = [
  { key: 'script', label: '脚本' },
  { key: 'characters', label: '角色' },
  { key: 'textbox', label: '文本框' },
];

/**
 * 解析项目文件内容。
 *
 * 记事本另存为会带上 BOM，而 JSON.parse 见到 BOM 会直接抛错；
 * 所以先剥掉它，再交给 normalizeProject 做老结构迁移。
 */
function parseProjectFile(text: string): NormalizeResult | null {
  try {
    return normalizeProject(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch {
    return null;
  }
}

/** 把二进制存成本地文件（浏览器下载）：导出对照表这类一次性产物用它 */
function saveBlob(filename: string, blob: Blob): void {  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export default function App() {
  /** 当前宿主：桌面版走 Electron，本地服务版走 bat 起的服务；都没有时为 undefined */
  const [host, setHost] = useState<HostApi | undefined>(undefined);
  /** 自动更新：设置页的卡片和启动时的提示共用这一份状态 */
  const updater = useUpdater(host?.update);
  const [phase, setPhase] = useState<Phase>('loading');
  const [settings, setSettings] = useState<Settings>(loadSettings);
  /** 当前项目 + 最近的操作记录；Ctrl+Z / 顶部「撤回」回退内容改动，步数上限来自设置 */
  const { project, setProject, replaceProject, undo: undoProject, undoCount } =
    useProjectHistory(createEmptyProject, settings.undoSteps);
  /** 引擎连接的本机配置：Unreal / Godot 的工程路径、自动连接参数（都不进项目文件） */
  const [unrealPrefs, setUnrealPrefs] = useState<UnrealPrefs>(loadUnrealPrefs);
  /** 素材文件夹里的文件：立绘和音效的「素材管理」列共用这一份 */
  const assetLibrary = useAssetLibrary(host, unrealPrefs.assetFolder);
  /** 项目里导入的字体：注册成 @font-face，文本框与预览写 font-family 就能用 */
  useFontFaces(host, assetLibrary, project.fonts ?? []);
  /** 当前项目面向的引擎：决定侧边栏显示哪一组模块、顶部标签、自动探测哪个编辑器 */
  const engine = engineOf(project);
  /** 和 Unreal 编辑器的连接：导入设置页和「导出到 UE」弹窗共用 */
  const unrealConnection = useUnrealConnection(host, unrealPrefs.uprojectPath, {
    // 只有选中 Unreal 时才自动探测，别让两个引擎同时 ping
    autoConnect: unrealPrefs.autoConnect && engine === 'unreal',
    intervalSec: unrealPrefs.connectIntervalSec,
  });
  /** 和 Godot 编辑器的连接：设置页的插件安装与顶部标签共用 */
  const godotConnection = useGodotConnection(host, unrealPrefs.godotProjectPath, {
    autoConnect: unrealPrefs.autoConnect && engine === 'godot',
    intervalSec: unrealPrefs.connectIntervalSec,
  });
  /** 「导出到 UE」弹窗开着没有 */
  const [ueDialogOpen, setUeDialogOpen] = useState(false);
  const [module, setModule] = useState<Module>('story');
  /** 剧情模块的子模块；本机记住上次停在哪儿 */
  const [storyPage, setStoryPage] = useRememberedChoice<StoryPage>('story:page', 'script');
  const [activeGroupUid, setActiveGroupUid] = useState<string>('');
  /** 各模块底部的校验结果列表是否展开；平时收起，只在这条上显示条数 */
  const [panelOpen, setPanelOpen] = useState<Record<string, boolean>>({});
  /** 右上方「校验结果」的弹层是否打开 */
  const [summaryOpen, setSummaryOpen] = useState(false);
  /** 校验条里点过来的本地化行：滚过去高亮，过一会儿自动清掉 */
  const [focusLocaleUid, setFocusLocaleUid] = useState<string | null>(null);
  /** 校验条里点过来的战斗数据：切到哪个子页面、高亮哪一行 */
  const [focusBattle, setFocusBattle] = useState<{ page: BattlePage; uid: string } | null>(null);
  /** 全局搜索里点过来的表行（角色 / 物品任务立绘音效 / 指令字典）：滚到并高亮那一行 */
  const [focusRowUid, setFocusRowUid] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  /** 门槛页上的提示：上次的文件打不开、没检测到本地服务 */
  const [gateNote, setGateNote] = useState('');
  /** 正在等系统文件对话框，期间把门槛页的按钮禁用 */
  const [picking, setPicking] = useState(false);
  const [idChanges, setIdChanges] = useState<IdChange[] | null>(null);
  const [flashLineUid, setFlashLineUid] = useState<string | null>(null);
  /** 从章节流程图点选项标签跳过来的选项，短暂高亮 */
  const [flashOptionUid, setFlashOptionUid] = useState<string | null>(null);
  /** 正在看流程图的章节；空串表示用第一章 */
  const [activeChapterUid, setActiveChapterUid] = useState('');
  /** 剧情模块的布局：合并面板宽度（本机记住，不进项目文件） */
  const [storyLayout, setStoryLayout] = useState(loadStoryLayout);
  /** 预览面板是否展开；收起后流程图区占满合并面板 */
  const [previewOpen, setPreviewOpen] = useState(true);
  /** 预览的起点；null 表示还没开始播，面板显示空态 */
  const [previewStart, setPreviewStart] = useState<{
    groupUid: string;
    lineUid?: string;
  } | null>(null);
  /** 预览正在停住的那一行：对话列表描边高亮 */
  const [previewLineUid, setPreviewLineUid] = useState<string | null>(null);
  /** 锁定到对话：预览换行时让对话列表滚到中间；默认开 */
  const [lockToLine, setLockToLine] = useState(true);
  /** 当前项目对应的磁盘文件；还没确定时为 null */
  const [projectPath, setProjectPath] = useState<string | null>(null);
  /** 待确认的危险操作 */
  const [confirmRequest, setConfirmRequest] = useState<{
    message: string;
    onConfirm: () => void;
  } | null>(null);

  /** 多人同步。连不上时它只是个离线状态，不影响任何编辑 */
  // 协作那侧用无历史的替换入口：远端更新 / 接管项目与本地编辑不同，不能混进撤回栈
  const collab = useCollab({ project, setProject: replaceProject, projectPath, host, module });
  /** 对话列表是否处于批量编辑模式 */
  const [batchMode, setBatchMode] = useState(false);
  /** 批量编辑里勾中的对话行（跨段落无效，换段落时清空） */
  const [selectedLineUids, setSelectedLineUids] = useState<string[]>([]);
  /** 上一次点的那一行：按住 Shift 连选时，区间从这里算起 */
  const [selectAnchorUid, setSelectAnchorUid] = useState<string | null>(null);
  /**
   * 「移动至」弹窗开着的时候记着它：从工具栏点开时目标段落是空串，
   * 从流程图拖到某个段落块上时就是被拖到的那个段落。
   */
  const [moveTarget, setMoveTarget] = useState<{ groupUid: string } | null>(null);

  /** 撤回上一步内容改动；没有可撤回的步数时什么也不做 */
  const handleUndo = (): void => {
    if (undoCount === 0) return;
    undoProject();
    setToast(
      undoCount === 1 ? '已撤回上一步' : `已撤回上一步，还可撤回 ${undoCount - 1} 步`,
    );
  };

  // Ctrl+Z（macOS 的 ⌘Z 也认）：弹窗、选文件、协作冲突等场景不抢键盘，避免撤到一半状态错位
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (phase !== 'ready' || event.defaultPrevented || event.isComposing) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'z' && event.code !== 'KeyZ') return;
      if (
        confirmRequest !== null ||
        idChanges !== null ||
        moveTarget !== null ||
        ueDialogOpen ||
        picking ||
        collab.conflicts.length > 0 ||
        collab.firstContact !== null ||
        collab.foreignProject !== null
      ) {
        return;
      }
      if (undoCount === 0) return;
      event.preventDefault();
      handleUndo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  /**
   * 统一的确认入口。
   *
   * 刻意不用 window.confirm —— 它在 Electron 下会同步阻塞渲染进程，
   * 弹框关掉之后页面上的输入框、下拉框全部失去响应。
   */
  const askConfirm = (message: string, onConfirm: () => void): void => {
    setConfirmRequest({ message, onConfirm });
  };
  /** 对话列表那一栏的滚动位置（按段落记，见下面的 storyListRef） */

  /**
   * 启动：认出宿主 → 按上次记住的路径读项目文件 → 读不回来（或压根没有）就停在门槛页。
   *
   * 本机不再缓存项目内容，所以「读不回来」时没有兜底数据可用，
   * 只能让用户重新新建或打开一个项目文件。
   */
  useEffect(() => {
    let canceled = false;

    void (async () => {
      const api = getHost();
      if (api === undefined) {
        if (canceled) return;
        setGateNote(
          '没检测到本地服务。请不要直接双击 index.html，' +
            '改成双击同一个文件夹里的「启动StoryMaker.bat」，它会打开正确的地址。',
        );
        setPhase('gate');
        return;
      }
      setHost(api);

      const last = await api.lastProjectPath().catch(() => null);
      if (last !== null) {
        try {
          const content = await api.readProject(last);
          const parsed = content === null ? null : parseProjectFile(content);
          if (parsed !== null) {
            if (canceled) return;
            replaceProject(parsed.project);
            setProjectPath(last);
            setActiveGroupUid('');
            setActiveChapterUid('');
            if (parsed.changes.length > 0) {
              setIdChanges(parsed.changes);
              setToast(
                `已打开上次的项目「${baseName(last)}」，并按新结构迁移：指令、选项各自成行，` +
                  `${parsed.changes.length} 个对话 ID 有变化（见对照表）`,
              );
            } else {
              setToast(`已打开上次的项目「${baseName(last)}」`);
            }
            setPhase('ready');
            return;
          }
        } catch {
          // 被占用、内容损坏等：一律当成"打不开"，走下面的重新选择
        }
        await api.rememberProjectPath(null).catch(() => undefined);
        if (canceled) return;
        setGateNote(`上次的项目「${baseName(last)}」没能打开，请重新新建或打开一个项目文件。`);
      }

      if (!canceled) setPhase('gate');
    })();

    return () => {
      canceled = true;
    };
  }, []);

  // 自动保存：确定项目文件后，改动直接写回那个 .json（防抖 800ms）
  useEffect(() => {
    if (!settings.autoSave || phase !== 'ready' || host === undefined || projectPath === null) return;
    const api = host;
    const target = projectPath;
    const timer = window.setTimeout(() => {
      void api
        .writeProject(target, JSON.stringify(project, null, 2))
        .catch(() => setToast('自动保存失败，请手动点「保存」'));
    }, 800);
    return () => window.clearTimeout(timer);
  }, [project, projectPath, settings.autoSave, phase, host]);

  // 主题：项目文件里记了就用项目的（换机器打开也一样），没记过就用本机设置
  useEffect(() => {
    const saved = project.ui?.theme;
    if (saved !== 'light' && saved !== 'dark') return;
    setSettings((prev) => (prev.theme === saved ? prev : { ...prev, theme: saved }));
  }, [project.ui?.theme]);

  // 主题：写到 <html data-theme>，配色全部由 CSS 变量接管
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveUnrealPrefs(unrealPrefs);
  }, [unrealPrefs]);

  useEffect(() => {
    if (toast === '') return;
    const timer = window.setTimeout(() => setToast(''), 5200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const groupedLines = useMemo(() => collectGroupedLineRefs(project), [project]);

  /** 当前正在看流程图的章节 */
  const chapterUid = activeChapterUid === '' ? (project.chapters[0]?.uid ?? '') : activeChapterUid;
  const activeChapter = project.chapters.find((item) => item.uid === chapterUid);

  /**
   * 跳转目标下拉只列本章的段落：选项只能跳到同一章里，
   * 否则章节流程图里根本连不出这条线。
   */
  const chapterGroups = useMemo(
    () =>
      activeChapter === undefined
        ? []
        : collectGroupedLineRefs({ ...project, chapters: [activeChapter] }),
    [project, activeChapter],
  );

  /**
   * 「跳转到段落」行下拉里的候选：只列本章的段落。
   * 标签用段落名 + 行数——跳过去实际播的是它的第一句。
   */
  const chapterGroupChoices = useMemo(
    () =>
      activeChapter?.groups.map((item) => ({
        uid: item.uid,
        label: `${item.title || item.id}（${item.lines.length} 行）`,
      })) ?? [],
    [activeChapter],
  );

  /** 指令下拉的目标候选：把各数据表整理成 { id, label } */  const commandTargets = useMemo(
    () =>
      collectCommandTargets(
        project,
        groupedLines.flatMap((group) =>
          group.lines.map((line) => ({
            id: line.uid,
            label: `${line.readableId}${line.preview === '' ? '' : ` — ${line.preview}`}`,
          })),
        ),
      ),
    [project, groupedLines],
  );

  const firstGroupUid = activeChapter?.groups[0]?.uid ?? '';
  const activeUid = activeGroupUid === '' ? firstGroupUid : activeGroupUid;
  /**
   * 对话列表那一栏的滚动位置。
   *
   * 按段落分别记：切模块回来还在原处，切到别的段落再切回来也在原处
   * （同一个滚动元素，只换 key，所以不会互相冲掉）。
   */
  const storyListRef = useScrollMemory(`story:list:${activeUid}`);
  const location = locateGroup(project, activeUid);
  const group = location?.group;

  // 换段落之后，原来勾中的行已经不在跟前的列表里，把勾选和连选起点一起清掉
  useEffect(() => {
    setSelectedLineUids((prev) => (prev.length === 0 ? prev : []));
    setSelectAnchorUid(null);
  }, [activeUid]);

  const updateLine = (lineUid: string, patch: Partial<Line>): void => {
    setProject((prev) =>
      mutate(prev, (draft) => {
        const line = locateGroup(draft, activeUid)?.group.lines.find((l) => l.uid === lineUid);
        if (line !== undefined) Object.assign(line, patch);
      }),
    );
  };

  const updateOption = (optionUid: string, patch: Partial<StoryOption>): void => {
    setProject((prev) =>
      mutate(prev, (draft) => {
        const option = locateGroup(draft, activeUid)?.group.options.find((o) => o.uid === optionUid);
        if (option !== undefined) Object.assign(option, patch);
      }),
    );
  };

  const updateCharacter = (characterUid: string, patch: Partial<Character>): void => {
    setProject((prev) =>
      mutate(prev, (draft) => {
        const character = draft.characters.find((c) => c.uid === characterUid);
        if (character !== undefined) Object.assign(character, patch);
      }),
    );
  };

  const handleUpdateText = (uid: string, lang: LangKey, value: string): void => {
    setProject((prev) => updateTextByUid(prev, uid, lang, value));
  };

  const handleUpdateUiText = (uid: string, patch: Partial<UiTextRow>): void => {
    setProject((prev) => updateUiText(prev, uid, patch));
  };

  const handleLookup = {
    add: (kind: LookupKind) => setProject((prev) => addLookupRow(prev, kind)),
    remove: (kind: LookupKind, uid: string) =>
      setProject((prev) => removeLookupRow(prev, kind, uid)),
    update: (kind: LookupKind, uid: string, patch: Partial<LookupRow>) =>
      setProject((prev) => updateLookupRow(prev, kind, uid, patch)),
  };

  /** 拖拽排序后立刻重排该段落的 ID，让编号始终连续 */
  const handleReorderLine = (from: number, to: number): void => {
    setProject((prev) => renumberOneGroup(reorderLine(prev, activeUid, from, to), activeUid));
  };

  /** 脚本块拖进列表后插入一行（含「跳转到段落」）；新行的编号由重排统一给出 */
  const handleInsertLine = (index: number, blockId: InsertKind): void => {
    setProject((prev) => renumberOneGroup(insertLine(prev, activeUid, index, blockId), activeUid));
  };

  /** 单击脚本块：直接加到当前段落的最后一行 */
  const handlePickBlock = (blockId: InsertKind): void => {
    handleInsertLine(group?.lines.length ?? 0, blockId);
  };

  /** 删除一行：删完立刻重排，段内序号不留空洞 */
  const handleRemoveLine = (lineUid: string): void => {
    setProject((prev) =>
      renumberOneGroup(removeLine(prev, activeUid, lineUid), activeUid),
    );
  };

  /** 进出批量编辑模式：退出时把勾选和连选起点一起清掉，下次进来是干净的 */
  const toggleBatchMode = (): void => {
    if (batchMode) {
      setSelectedLineUids([]);
      setSelectAnchorUid(null);
    }
    setBatchMode(!batchMode);
  };

  /** 批量编辑：勾选 / 取消勾选一行，并把它记成 Shift 连选的起点 */
  const toggleLineSelected = (lineUid: string): void => {
    setSelectAnchorUid(lineUid);
    setSelectedLineUids((prev) =>
      prev.includes(lineUid) ? prev.filter((uid) => uid !== lineUid) : [...prev, lineUid],
    );
  };

  /**
   * 批量编辑：按住 Shift 点击 = 把"上一次点的那个"到这一行之间的条目全部勾上。
   *
   * 区间外已经勾着的不动（等于累加）；还没有"上一次"时，起点算第一行。
   * 点完把起点挪到这一次点的条目上，接着 Shift 点就从这个新区间往外连。
   */
  const selectLineRange = (lineUid: string): void => {
    const uids = group?.lines.map((line) => line.uid) ?? [];
    const to = uids.indexOf(lineUid);
    if (to < 0) return;

    const anchor = selectAnchorUid === null ? 0 : Math.max(0, uids.indexOf(selectAnchorUid));
    const start = Math.min(anchor, to);
    const end = Math.max(anchor, to);

    setSelectedLineUids((prev) => {
      const next = new Set(prev);
      for (let index = start; index <= end; index += 1) next.add(uids[index]);
      // 按列表顺序返回，顺带丢掉已经不在这一段里的残留
      return uids.filter((uid) => next.has(uid));
    });
    setSelectAnchorUid(lineUid);
  };

  /** 批量编辑：点左侧勾选区（Shift 决定是单点还是连选） */
  const handleToggleSelect = (lineUid: string, extendRange: boolean): void => {
    if (extendRange) selectLineRange(lineUid);
    else toggleLineSelected(lineUid);
  };

  /** 批量编辑：拖动勾中的行，整组按相对顺序插到插入点 */
  const handleMoveSelection = (insertAt: number): void => {
    setProject((prev) =>
      renumberOneGroup(moveLinesTogether(prev, activeUid, selectedLineUids, insertAt), activeUid),
    );
  };

  /** 批量编辑：全选当前段落的所有行 */
  const handleSelectAllLines = (): void => {
    setSelectedLineUids(group?.lines.map((line) => line.uid) ?? []);
  };

  /** 批量编辑：取消选择，但留在批量模式里——跟「退出批量编辑」不是一回事 */
  const handleDeselectAllLines = (): void => {
    setSelectedLineUids([]);
  };

  /** 批量移动：勾选的行搬到目标段落的开头或末尾，ID 由 moveLines 自己重排 */
  const handleMoveSelectedLines = (
    targetGroupUid: string,
    position: 'start' | 'end',
  ): void => {
    if (selectedLineUids.length === 0) return;
    const target = locateGroup(project, targetGroupUid);
    if (target === undefined) return;
    const count = selectedLineUids.length;
    setMoveTarget(null);
    setProject((prev) => moveLines(prev, activeUid, selectedLineUids, targetGroupUid, position));
    setSelectedLineUids([]);
    setToast(
      `已把 ${count} 行${position === 'start' ? '插到' : '追加到'}「` +
        `${target.chapter.title || target.chapter.id} / ${target.group.title || target.group.id}」` +
        `${position === 'start' ? '开头' : '末尾'}，涉及的两边对话 ID 都已重新编号`,
    );
  };

  /** 从流程图把勾中的行拖到某个段落块上：视为「移动至」那个段落 */
  const handleDropLinesOnGroup = (groupUid: string): void => {
    if (selectedLineUids.length === 0) return;
    setMoveTarget({ groupUid });
  };

  /** 批量删除：先二次确认，再把勾选的行连同它们的选项一起删掉 */
  const handleRemoveSelectedLines = (): void => {
    const count = selectedLineUids.length;
    if (count === 0 || group === undefined) return;
    const optionCount = group.lines
      .filter((line) => selectedLineUids.includes(line.uid))
      .reduce((sum, line) => sum + line.optionIds.length, 0);

    askConfirm(
      `确定删除勾选的 ${count} 行吗？\n\n` +
        (optionCount > 0 ? `其中挂着 ${optionCount} 个选项，会一并删除。` : '') +
        '删除后可以用 Ctrl+Z 撤回。',
      () => {
        setProject((prev) =>
          renumberOneGroup(removeLines(prev, activeUid, selectedLineUids), activeUid),
        );
        setSelectedLineUids([]);
        setToast(`已删除 ${count} 行`);
      },
    );
  };

  /** 打开某个段落的对话列表（会自动切到它所在的章节） */
  const openGroup = (groupUid: string): void => {
    for (const chapter of project.chapters) {
      if (chapter.groups.some((item) => item.uid === groupUid)) {
        setActiveChapterUid(chapter.uid);
        break;
      }
    }
    setActiveGroupUid(groupUid);
  };

  /**
   * 从某一行的「预览」按钮 / 段落行的 ▶ 开始预览：
   * 打开它所在的段落，把起点设成这一行（或段落第一行），预览面板收起时一并展开。
   */
  const handlePreviewGroup = (groupUid: string, lineUid?: string): void => {
    if (groupUid === '') return;
    openGroup(groupUid);
    setPreviewStart({ groupUid, lineUid });
    setPreviewOpen(true);
  };

  /** 预览播到哪一行：高亮它；锁定时自动切到那一行所在的段落 */
  const handlePreviewActiveLine = (lineUid: string, groupUid: string): void => {
    setPreviewLineUid(lineUid === '' ? null : lineUid);
    if (!lockToLine || lineUid === '' || groupUid === '' || groupUid === activeUid) return;
    openGroup(groupUid);
  };

  /** 结束预览：清掉播放起点与高亮 */
  const handlePreviewStop = (): void => {
    setPreviewStart(null);
    setPreviewLineUid(null);
  };

  /** 收起 / 展开预览：收起时只留标题栏，顺手清掉列表上的描边 */
  const handleTogglePreview = (): void => {
    if (previewOpen) setPreviewLineUid(null);
    setPreviewOpen(!previewOpen);
  };

  /** 点侧边栏的章节：看这一章的流程图；列表里的段落不属于本章就切到本章第一段 */
  const handleOpenChapter = (targetChapterUid: string): void => {
    setActiveChapterUid(targetChapterUid);
    const chapter = project.chapters.find((item) => item.uid === targetChapterUid);
    const inChapter = chapter?.groups.some((item) => item.uid === activeUid) ?? false;
    if (!inChapter) setActiveGroupUid(chapter?.groups[0]?.uid ?? '');
  };

  /** 点流程图上的选项标签：跳到那个选项 */
  const handleJumpToOption = (optionUid: string): void => {
    for (const chapter of project.chapters) {
      for (const item of chapter.groups) {
        const owner = item.lines.find((line) => line.optionIds.includes(optionUid));
        if (owner === undefined) continue;
        setModule('story');
        openGroup(item.uid);
        setFlashOptionUid(optionUid);
        return;
      }
    }
  };

  /** 校验条里点某一条：切到出问题的地方并高亮 */
  const handleJumpToIssue = (issue: Issue): void => {
    // 战斗数据的问题：切到战斗模块的对应子页面，滚到并高亮那一行
    if (issue.battlePage !== undefined && issue.battleUid !== undefined) {
      setModule('battle');
      setFocusBattle({ page: issue.battlePage as BattlePage, uid: issue.battleUid });
      return;
    }
    // 本地化的问题（缺译文、UI key 为空或重名）：切到本地化模块，滚到并高亮那一行
    if (issue.localeUid !== undefined && issue.localeUid !== '') {
      setModule('locale');
      setFocusLocaleUid(issue.localeUid);
      return;
    }
    // 字典的问题（重复定义、参数名不对）：切到「条件与指令」模块，滚到并高亮那一条
    if (issue.commandDefUid !== undefined && issue.commandDefUid !== '') {
      setModule('command');
      setFocusRowUid(issue.commandDefUid);
      return;
    }
    // 资源表的问题（立绘没选分类、音效类型重名）：切到对应模块，有具体行就高亮它
    if (issue.assetModule !== undefined) {
      setModule(issue.assetModule);
      setFocusRowUid(issue.assetUid === '' || issue.assetUid === undefined ? null : issue.assetUid);
      return;
    }
    if (issue.lineUid !== '') {
      handleJumpToLine(issue.lineUid);
      return;
    }
    if (issue.groupUid !== '') {
      setModule('story');
      openGroup(issue.groupUid);
    }
  };

  /** 全局搜索里点一条结果：切到它所在的模块，滚到并闪一下那一行 */
  const handleSearchJump = (target: SearchTarget): void => {
    switch (target.kind) {
      case 'chapter':
        setModule('story');
        handleOpenChapter(target.uid);
        return;
      case 'group':
        setModule('story');
        openGroup(target.uid);
        return;
      case 'line':
        handleJumpToLine(target.uid);
        return;
      case 'option':
        handleJumpToOption(target.uid);
        return;
      case 'battle':
        setModule('battle');
        setFocusBattle({ page: target.page, uid: target.uid });
        return;
      case 'locale':
        setModule('locale');
        setFocusLocaleUid(target.uid);
        return;
      case 'row':
        // 角色已经搬进剧情的子模块：搜索跳过去时先切到「剧情 → 角色」
        if (target.module === 'character') {
          setModule('story');
          setStoryPage('characters');
        } else {
          setModule(target.module);
        }
        setFocusRowUid(target.uid);
        return;
    }
  };

  /** 跳到某个对话行：切到它所在的段落，并短暂高亮 */
  const handleJumpToLine = (lineUid: string): void => {
    for (const chapter of project.chapters) {
      for (const item of chapter.groups) {
        if (item.lines.some((line) => line.uid === lineUid)) {
          setModule('story');
          openGroup(item.uid);
          setFlashLineUid(lineUid);
          return;
        }
      }
    }
  };

  useEffect(() => {
    if (flashLineUid === null) return;
    const timer = window.setTimeout(() => setFlashLineUid(null), 1800);
    return () => window.clearTimeout(timer);
  }, [flashLineUid]);

  useEffect(() => {
    if (flashOptionUid === null) return;
    const timer = window.setTimeout(() => setFlashOptionUid(null), 1800);
    return () => window.clearTimeout(timer);
  }, [flashOptionUid]);

  useEffect(() => {
    if (focusLocaleUid === null) return;
    const timer = window.setTimeout(() => setFocusLocaleUid(null), 1800);
    return () => window.clearTimeout(timer);
  }, [focusLocaleUid]);

  useEffect(() => {
    if (focusBattle === null) return;
    const timer = window.setTimeout(() => setFocusBattle(null), 1800);
    return () => window.clearTimeout(timer);
  }, [focusBattle]);

  // 全局搜索跳过来的表行：等目标模块渲染出来之后，把带 data-search-uid 的那一行滚到眼前。
  // 高亮由各自页面按 focusUid 渲出来，这里只管滚——省得往每个页面里塞一份滚动逻辑
  useEffect(() => {
    if (focusRowUid === null) return;
    for (const node of document.querySelectorAll<HTMLElement>('[data-search-uid]')) {
      if (node.dataset.searchUid !== focusRowUid) continue;
      node.scrollIntoView({ block: 'center' });
      return;
    }
  }, [focusRowUid, module]);

  useEffect(() => {
    if (focusRowUid === null) return;
    const timer = window.setTimeout(() => setFocusRowUid(null), 1800);
    return () => window.clearTimeout(timer);
  }, [focusRowUid]);

  // 布局尺寸不用每动一下就写：防抖 300ms，松手后再记
  useEffect(() => {
    const timer = window.setTimeout(() => saveStoryLayout(storyLayout), 300);
    return () => window.clearTimeout(timer);
  }, [storyLayout]);

  const handleRemoveGroup = (groupUid: string, title: string): void => {
    const target = locateGroup(project, groupUid);
    const lineCount = target?.group.lines.length ?? 0;
    const optionCount = target?.group.options.length ?? 0;
    askConfirm(
      `确定删除段落「${title}」吗？\n\n` +
        `将一并删除其中的 ${lineCount} 行内容、${optionCount} 个选项，删除后可以用 Ctrl+Z 撤回。`,
      () => setProject((prev) => removeGroup(prev, groupUid)),
    );
  };

  const handleRemoveChapter = (chapterUid: string, title: string): void => {
    const chapter = project.chapters.find((c) => c.uid === chapterUid);
    const groupCount = chapter?.groups.length ?? 0;
    let lineCount = 0;
    for (const item of chapter?.groups ?? []) lineCount += item.lines.length;
    askConfirm(
      `确定删除章节「${title}」吗？\n\n` +
        `将一并删除其中的 ${groupCount} 个段落、${lineCount} 行内容，删除后可以用 Ctrl+Z 撤回。`,
      () => setProject((prev) => removeChapter(prev, chapterUid)),
    );
  };

  const handleRemoveCharacter = (characterUid: string): void => {
    const character = project.characters.find((c) => c.uid === characterUid);
    if (character === undefined) return;
    askConfirm(
      `确定删除角色「${character.name || character.id}」吗？\n\n` +
        `已经写好、引用了该角色的对话不会变动，但它将不再出现在下拉框里。`,
      () => setProject((prev) => removeCharacter(prev, characterUid)),
    );
  };

  /** 把一个项目文件接管到界面上：新建、打开、启动自动加载都走这里 */
  const adoptProject = (next: Project, target: string): void => {
    // 换了项目文件就清空撤回记录：新项目的 Ctrl+Z 不能撤回到上一个项目的内容
    replaceProject(next);
    setProjectPath(target);
    setActiveGroupUid('');
    setActiveChapterUid('');
    setGateNote('');
    setPhase('ready');
  };

  /** 新建：先让用户选一个 .json 存到哪儿，再把空项目写进去 */
  const handleCreate = async (): Promise<void> => {
    // 换项目文件之前先退出协作。不然新文档会跟旧的基准做 diff，算出来的是
    // 「删光所有条目、再加一批新的」，广播出去等于把别人的项目洗掉了。
    collab.disconnect();
    if (host === undefined) return;
    setPicking(true);
    const target = await host.pickNewProjectPath(project.name).catch(() => null);
    setPicking(false);
    if (target === null) return;

    const fresh = createEmptyProject(undefined, settings.theme, unrealPrefs.engine);
    try {
      await host.writeProject(target, JSON.stringify(fresh, null, 2));
    } catch {
      setToast('这个位置写不进去，请换一个文件夹再试');
      return;
    }
    await host.rememberProjectPath(target).catch(() => undefined);
    adoptProject(fresh, target);
    setToast(`已新建项目文件 ${baseName(target)}，之后的改动都会直接存进它`);
  };

  /** 打开已有的项目 JSON */
  const handleOpen = async (): Promise<void> => {
    // 同上：换文档前先退出协作，免得把「整份替换」当成改动广播出去
    collab.disconnect();
    if (host === undefined) return;
    setPicking(true);
    const picked = await host.pickProject().catch(() => null);
    setPicking(false);
    if (picked === null) return;

    try {
      const parsed = parseProjectFile(picked.content);
      if (parsed === null) {
        setToast('这个文件不是 StoryMaker 项目文件');
        return;
      }
      await host.rememberProjectPath(picked.filePath).catch(() => undefined);
      adoptProject(parsed.project, picked.filePath);
      const name = baseName(picked.filePath);
      if (parsed.changes.length > 0) {
        setIdChanges(parsed.changes);
        setToast(
          `已打开「${name}」，并按新结构迁移：指令、选项各自成行，` +
            `${parsed.changes.length} 个对话 ID 有变化（见对照表）`,
        );
      } else {
        setToast(`已打开「${name}」`);
      }
    } catch {
      setToast('打开失败，请确认文件还在、并且没被别的程序占用');
    }
  };

  /**
   * 把服务端上那份项目拉下来另存，然后切过去用它。
   *
   * 换项目文件之前必须先退出协作——否则新文档会跟旧的基准做 diff，
   * 算出来的是「删光所有条目、再加一批新的」，广播出去就把别人洗掉了。
   */
  const handleAdoptForeignProject = async (): Promise<void> => {
    const foreign = collab.foreignProject;
    if (foreign === null || host === undefined) return;

    collab.dismissForeignProject();
    collab.disconnect();

    const target = await host.pickNewProjectPath(foreign.projectId).catch(() => null);
    if (target === null) return;

    try {
      await host.writeProject(target, JSON.stringify(foreign.doc, null, 2));
    } catch {
      setToast('服务端那份写不进去，请换一个文件夹再试');
      return;
    }
    await host.rememberProjectPath(target).catch(() => undefined);

    const parsed = parseProjectFile(JSON.stringify(foreign.doc));
    if (parsed === null) {
      setToast('服务端那份不是 StoryMaker 项目文件，没有换过去');
      return;
    }
    adoptProject(parsed.project, target);
    setToast(`已把服务端那份存成「${baseName(target)}」，现在用的是这一份`);
  };

  const handleExport = async (): Promise<void> => {
    // 校验是自动跑的，这里只用它的结果给提示，不弹确认框
    const buffer = await exportWorkbook(project);
    const filename = `${project.name}.xlsx`;
    const suffix =
      checkErrors > 0
        ? `，但有 ${checkErrors} 处必须修复的问题建议先处理（见下方校验结果）`
        : '，含剧情、GAS 与导入设置的全部子表';

    if (host === undefined) return;
    const filePath = await host.exportFile(filename, buffer);
    if (filePath === null) return;
    setToast(`已导出到 ${filePath}${suffix}`);
    void host.revealFile(filePath);
  };

  /** 保存：直接写回当前项目文件 */
  const handleSave = async (): Promise<void> => {
    if (host === undefined || projectPath === null) return;
    try {
      await host.writeProject(projectPath, JSON.stringify(project, null, 2));
      setToast(`已保存到 ${projectPath}`);
    } catch {
      setToast('保存失败，请确认这个文件还在、并且没被别的程序占用');
    }
  };

  /** 另存为：换一个项目文件，之后的改动都写进新文件 */
  const handleSaveAs = async (): Promise<void> => {
    if (host === undefined) return;
    setPicking(true);
    const target = await host.pickNewProjectPath(project.name).catch(() => null);
    setPicking(false);
    if (target === null) return;

    try {
      await host.writeProject(target, JSON.stringify(project, null, 2));
    } catch {
      setToast('这个位置写不进去，请换一个文件夹再试');
      return;
    }
    await host.rememberProjectPath(target).catch(() => undefined);
    setProjectPath(target);
    setToast(`已另存为 ${target}`);
  };

  /** 侧边栏实际显示的模块：引擎定候选集，项目里还能再关掉几个 */
  const visible = useMemo(() => visibleModules(project), [project]);
  /** 当前停在哪个 MCR 模块上；这一期只有占位页，具体功能后面再填 */
  const mcrModule = visible.find((item) => item.id === module && item.id.startsWith('mcr_'));

  /**
   * 换引擎：引擎记在项目文件里（决定侧边栏给哪组模块、顶部标签、自动探测谁），
   * 同时写回本机设置，下次新建项目默认还用它。
   */
  const handleChangeEngine = (next: EngineKind): void => {
    setProject((prev) => ({ ...prev, engine: next }));
    setUnrealPrefs((prev) => ({ ...prev, engine: next }));
  };

  /** 模块开关：关掉只是从侧边栏藏起来、不参与校验和导出，数据一条不删 */
  const handleToggleModule = (id: ModuleId, on: boolean): void => {
    setProject((prev) => {
      const disabled = new Set(prev.disabledModules ?? []);
      if (on) disabled.delete(id);
      else disabled.add(id);
      return { ...prev, disabledModules: [...disabled] };
    });
  };

  /**
   * 各模块的校验结果。
   *
   * 都在改动后自动重算（和项目状态一起 useMemo），所以右上角的总数与模块
   * 底部的条数永远是最新的，不需要手动点「校验」。
   * 只校验当前项目可见的模块：另一个引擎的模块、以及项目里关掉的模块都不该报错。
   */
  const checks = useMemo<ModuleCheck[]>(() => {
    const ids = new Set(visibleModules(project).map((item) => item.id));
    const list: ModuleCheck[] = [];
    if (ids.has('story')) {
      list.push({ key: 'story', label: '剧情', report: validateProject(project) });
    }
    if (ids.has('battle')) {
      list.push({ key: 'battle', label: '战斗', report: validateBattle(project) });
    }
    if (ids.has('locale')) {
      list.push({ key: 'locale', label: '本地化', report: validateLocalization(project) });
    }
    return list;
  }, [project]);

  /** 当前模块被关掉、或换了引擎不在候选集里了：回到剧情，别停在一个看不见的页面上 */
  useEffect(() => {
    if (module === 'export' || module === 'settings' || module === 'character') return;
    if (!isModuleVisible(project, module)) setModule('story');
  }, [module, project]);

  const checkTotal = checks.reduce((sum, item) => sum + item.report.issues.length, 0);
  const checkErrors = checks.reduce((sum, item) => sum + item.report.errors, 0);
  /** 徽标配色：有必须修复的用红，只有建议用黄，都没有用绿 */
  const checkLevel = checkErrors > 0 ? 'error' : checkTotal > 0 ? 'warn' : 'ok';
  /** 当前模块自己的那份校验结果；没有校验的模块不显示底部那条 */
  const activeCheck = checks.find((item) => item.key === module);

  /**
   * 剧情模块的子模块视图。
   *
   * 角色已经搬进剧情的子模块里，但搜索 / 旧跳转仍可能给出 'character'，
   * 所以这里把它当成「剧情 → 角色」，下面的渲染只认这一对值。
   */
  const storyActive = module === 'story' || module === 'character';
  const storySubPage: StoryPage = module === 'character' ? 'characters' : storyPage;

  const togglePanel = (key: Module): void =>
    setPanelOpen((prev) => ({ ...prev, [key]: !(prev[key] ?? false) }));

  // 项目文件还没确定：先把编辑界面挡在门槛后面
  if (phase !== 'ready') {
    return (
      <ProjectGate
        loading={phase === 'loading'}
        note={gateNote}
        busy={picking}
        onCreate={() => void handleCreate()}
        onOpen={() => void handleOpen()}
      >
        {toast !== '' && <div className="toast">{toast}</div>}
      </ProjectGate>
    );
  }

  /**
   * 侧边栏的模块按钮，右上角挂着「谁在这个模块」的小圆点。
   *
   * 名单里第一个永远是自己，自己不用在自己的屏幕上标自己，所以从第二个开始算。
   */
  const railButton = (key: Module, icon: string, label: string, extraClass = ''): ReactNode => {
    const here = collab.collaborators.filter((person, index) => index > 0 && person.module === key);
    const title =
      here.length === 0 ? label : `${label} —— ${here.map((person) => displayNameOf(person)).join('、')} 正在这里`;

    return (
      <button
        key={key}
        type="button"
        className={`rail-item${extraClass === '' ? '' : ` ${extraClass}`}${
          module === key ? ' active' : ''
        }`}
        title={title}
        onClick={() => {
          setModule(key);
          // 点模块栏的「剧情」总是回到脚本页；角色 / 文本框只记在上次停留的子页面里
          if (key === 'story') setStoryPage('script');
        }}
      >
        <span className="rail-icon">{icon}</span>
        <span>{label}</span>
        {here.length > 0 && (
          <span className="focus-dots">
            {/* 最多摆三个：模块栏窄，再多就压到隔壁按钮上了。谁在这儿，title 里有全名 */}
            {here.slice(0, 3).map((person) => (
              <span
                key={person.clientId}
                className="focus-dot"
                style={{ background: collabColorValue(person.color) }}
              >
                {initialOf(person)}
              </span>
            ))}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="app">
      <header className="toolbar">
        <span className="brand">
          <span className="brand-mark">SM</span>
          StoryMaker
        </span>

        <input
          className="project-name"
          value={project.name}
          title="项目名称，也是导出文件名"
          onChange={(event) =>
            setProject((prev) => mutate(prev, (draft) => void (draft.name = event.target.value)))
          }
        />

        <button
          type="button"
          className="undo-button"
          disabled={undoCount === 0}
          title={
            undoCount === 0
              ? '没有可以撤回的操作（Ctrl+Z）'
              : `撤回上一步（Ctrl+Z），还可撤回 ${undoCount} 步`
          }
          onClick={handleUndo}
        >
          ↶ 撤回
        </button>

        <FileMenu
          onNew={() =>
            askConfirm(
              '新建会换一个项目文件，并退出协作（别人不受影响），当前还没保存的改动也会丢失。确定吗？',
              () => void handleCreate(),
            )
          }
          onOpen={() =>
            askConfirm(
              '打开项目会退出协作（别人不受影响），当前还没保存的改动也会丢失。确定吗？',
              () => void handleOpen(),
            )
          }
          onSave={() => void handleSave()}
          onSaveAs={() => void handleSaveAs()}
        />

        {/* 全局搜索：靠 CSS 绝对居中摆在标题栏正中，位置不随左右两边的控件变化 */}
        <GlobalSearch project={project} onJump={handleSearchJump} />

        <span className="spacer" />

        {/* 当前项目文件名：和协作状态、校验结果一样是「现在什么情况」，因此归到右边一组，
            中间那块地方留给全局搜索框 */}
        <span className="file-chip" title={projectPath ?? '还没有项目文件'}>
          {projectPath === null ? '未指定项目文件' : baseName(projectPath)}
        </span>

        <CollabBadge
          status={collab.status}
          detail={collab.detail}
          url={collab.url}
          collaborators={collab.collaborators}
          myName={collab.myName}
          myColor={collab.myColor}
          onConnect={collab.connect}
          onDisconnect={collab.disconnect}
          onRename={collab.setMyName}
          onRecolor={collab.setMyColor}
        />

        {/* 编辑器连接状态：和「协作」一个样式。选 Unreal 时绿点=连上（点一下直接导出），
            选 Godot 时只显示连接状态（点一下去设置） */}
        <EngineBadge
          engine={engine}
          connection={unrealConnection}
          godotConnection={godotConnection}
          onExportToUe={() => setUeDialogOpen(true)}
          onOpenSettings={() => setModule('settings')}
        />

        <div className="check-summary">
          <button
            type="button"
            className={`check-badge ${checkLevel}`}
            title="各模块的校验结果总数，点开看明细"
            onClick={() => setSummaryOpen((current) => !current)}
          >
            校验结果 {checkTotal}
          </button>

          {summaryOpen && (
            <>
              <div className="check-mask" onClick={() => setSummaryOpen(false)} />
              <div className="check-pop">
                <table className="check-table">
                  <thead>
                    <tr>
                      <th>模块</th>
                      <th>建议</th>
                      <th>错误</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checks.map((item) => (
                      <tr
                        key={item.key}
                        className="check-row"
                        title={`跳到「${item.label}」模块`}
                        onClick={() => {
                          setModule(item.key);
                          setSummaryOpen(false);
                        }}
                      >
                        <td>{item.label}</td>
                        <td className={item.report.warnings > 0 ? 'warn-text' : ''}>
                          {item.report.warnings}
                        </td>
                        <td className={item.report.errors > 0 ? 'error-text' : ''}>
                          {item.report.errors}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="check-pop-hint">点一行跳到对应模块</div>
              </div>
            </>
          )}
        </div>
      </header>

      <div className="body">
        <nav className="rail">
          {/* 模块清单在 core/modules.ts：引擎决定这一组有哪些，项目里还能再关掉几个 */}
          {visible.map((item) => railButton(item.id, item.icon, item.label))}

          {/*
            置底的一组：靠 rail-item-bottom 的 margin-top:auto 顶到最下面，
            组内从上往下排（导出在设置上面）。以后再加置底按钮，加在这两个前面。
          */}
          {railButton('export', '⤓', '导出', 'rail-item-bottom')}
          {railButton('settings', '⚙', '设置')}
        </nav>

        {/*
          模块界面 = 侧边栏 + 内容区，底下的校验条横跨这一整片（但不盖到最左侧模块栏）。
          校验条放在这一层：它属于整个模块，而不是某一块内容。
        */}
        <div className="workspace">
          <div className="workspace-row">
            {storyActive && (
              <aside className="story-side" aria-label="剧情子模块">
                {STORY_PAGES.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={storySubPage === item.key ? 'story-nav active' : 'story-nav'}
                    onClick={() => {
                      setModule('story');
                      setStoryPage(item.key);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </aside>
            )}

            {storyActive && storySubPage === 'script' && (
              <StoryOutline
                width={storyLayout.outlineWidth}
                onResize={(width) =>
                  setStoryLayout((prev) => ({ ...prev, outlineWidth: width }))
                }
                preview={
                  <PreviewPlayer
                    project={project}
                    start={previewStart}
                    activeGroupUid={activeUid}
                    assets={{ library: assetLibrary, host }}
                    onPickStart={handlePreviewGroup}
                    collapsed={!previewOpen}
                    onToggleCollapsed={handleTogglePreview}
                    onStop={handlePreviewStop}
                    locked={lockToLine}
                    onToggleLocked={setLockToLine}
                    onActiveLine={handlePreviewActiveLine}
                  />
                }
                tree={
                  <Sidebar
                    project={project}
                    activeChapterUid={chapterUid}
                    activeGroupUid={activeUid}
                    onSelectChapter={handleOpenChapter}
                    onSelectGroup={openGroup}
                    onPreviewGroup={handlePreviewGroup}
                    onRenameChapter={(chapterUid, title) =>
                      setProject((prev) => renameChapter(prev, chapterUid, title))
                    }
                    onRenameGroup={(groupUid, title) =>
                      setProject((prev) => renameGroup(prev, groupUid, title))
                    }
                    onAddChapter={() => setProject((prev) => addChapter(prev))}
                    onAddGroup={(targetChapterUid) =>
                      setProject((prev) => addGroup(prev, targetChapterUid))
                    }
                    onRemoveChapter={handleRemoveChapter}
                    onRemoveGroup={handleRemoveGroup}
                  />
                }
                flow={
                  <ChapterFlow
                    project={project}
                    chapterUid={chapterUid}
                    activeGroupUid={activeUid}
                    onOpenGroup={openGroup}
                    onJumpToOption={handleJumpToOption}
                    onJumpToLine={handleJumpToLine}
                    onRenameGroup={(groupUid, title) =>
                      setProject((prev) => renameGroup(prev, groupUid, title))
                    }
                    onSetGroupNote={(groupUid, note) =>
                      setProject((prev) => setGroupNote(prev, groupUid, note))
                    }
                    onDropLines={handleDropLinesOnGroup}
                  />
                }
              />
            )}

            <main className="main">
              {storyActive && storySubPage === 'characters' && (
                <CharacterEditor
                  project={project}
                  focusUid={focusRowUid}
                  onAdd={() => setProject((prev) => addCharacter(prev))}
                  onRemove={handleRemoveCharacter}
                  onUpdate={updateCharacter}
                  onAddAlias={(characterUid) =>
                    setProject((prev) => addCharacterAlias(prev, characterUid))
                  }
                  onRemoveAlias={(characterUid, aliasUid) =>
                    setProject((prev) => removeCharacterAlias(prev, characterUid, aliasUid))
                  }
                  onUpdateAlias={(aliasUid, patch) =>
                    setProject((prev) => updateCharacterAlias(prev, aliasUid, patch))
                  }
                  onAddExpression={() => setProject((prev) => addExpression(prev))}
                  onRemoveExpression={(uid) => setProject((prev) => removeExpression(prev, uid))}
                  onUpdateExpression={(uid, patch: Partial<ExpressionRow>) =>
                    setProject((prev) => updateExpression(prev, uid, patch))
                  }
                  onReorder={(from, to) => setProject((prev) => reorderCharacter(prev, from, to))}
                />
              )}

              {storyActive && storySubPage === 'textbox' && (
                <TextBoxEditor
                  project={project}
                  assets={{ library: assetLibrary, host }}
                  onChange={setProject}
                />
              )}

              {module === 'fonts' && (
                <FontEditor
                  project={project}
                  assets={{ library: assetLibrary, host }}
                  onChange={setProject}
                />
              )}

              {module === 'battle' && (
                <BattleEditor
                  project={project}
                  onChange={setProject}
                  focusPage={focusBattle?.page ?? null}
                  focusUid={focusBattle?.uid ?? null}
                />
              )}

              {module === 'locale' && (
                <LocalizationEditor
                  project={project}
                  focusUid={focusLocaleUid}
                  onUpdateText={handleUpdateText}
                  onUpdateNameText={(uid, lang, value) =>
                    setProject((prev) => updateNameText(prev, uid, lang, value))
                  }
                  onUpdateWeaponOptionText={(uid, lang, value) =>
                    setProject((prev) => updateWeaponOptionNameText(prev, uid, lang, value))
                  }
                  onUpdateWeaponText={(uid, field, lang, value) =>
                    setProject((prev) => updateWeaponText(prev, uid, field, lang, value))
                  }
                  onUpdateAttributeText={(uid, lang, value) =>
                    setProject((prev) => updateAttributeText(prev, uid, lang, value))
                  }
                  onUpdateItemText={(uid, field, lang, value) =>
                    setProject((prev) => updateItemText(prev, uid, field, lang, value))
                  }
                  onUpdateItemTypeText={(uid, lang, value) =>
                    setProject((prev) => updateItemTypeNameText(prev, uid, lang, value))
                  }
                  onAddUiText={(key, text) => setProject((prev) => addUiText(prev, key, text))}
                  onRemoveUiText={(uid) => setProject((prev) => removeUiText(prev, uid))}
                  onUpdateUiText={handleUpdateUiText}
                />
              )}

              {(module === 'items' || module === 'quests' || module === 'sounds') && (
                <LookupEditor
                  project={project}
                  kind={module}
                  focusUid={focusRowUid}
                  onAdd={handleLookup.add}
                  onRemove={handleLookup.remove}
                  onUpdate={handleLookup.update}
                  onReorder={(kind, from, to) =>
                    setProject((prev) => reorderLookupRow(prev, kind, from, to))
                  }
                  onAddCategory={(kind) => setProject((prev) => addAssetCategory(prev, kind))}
                  onRemoveCategory={(kind, uid) =>
                    setProject((prev) => removeAssetCategory(prev, kind, uid))
                  }
                  onUpdateCategory={(kind, uid, patch) =>
                    setProject((prev) => updateAssetCategory(prev, kind, uid, patch))
                  }
                  onAddItemType={() => setProject((prev) => addItemType(prev))}
                  onRemoveItemType={(uid) => setProject((prev) => removeItemType(prev, uid))}
                  onUpdateItemType={(uid, patch) =>
                    setProject((prev) => updateItemType(prev, uid, patch))
                  }
                  onAddGoods={() => setProject((prev) => addGoodsRow(prev))}
                  onRemoveGoods={(uid) => setProject((prev) => removeGoodsRow(prev, uid))}
                  onUpdateGoods={(uid, patch) =>
                    setProject((prev) => updateGoodsRow(prev, uid, patch))
                  }
                  onReorderGoods={(from, to) =>
                    setProject((prev) => reorderGoodsRow(prev, from, to))
                  }
                  commandTargets={commandTargets}
                  assets={
                    module === 'items' || module === 'sounds'
                      ? { library: assetLibrary, host }
                      : undefined
                  }
                  onRenameAsset={(_uid, oldId, newId, kind) => {
                    // 素材跟条目走：ID 改完把文件也改名，导入时才认得出是同一个素材
                    void assetLibrary.rename(oldId, newId, kind).then((result) => {
                      if (!result.ok && result.message !== undefined) setToast(result.message);
                    });
                  }}
                />
              )}

              {/* 立绘模块拆成五个子模块：图片分类 / 自定义图片 / 表情立绘 / 武器图标 / 物品图标 */}
              {module === 'images' && (
                <ImagesEditor
                  project={project}
                  focusUid={focusRowUid}
                  assets={{ library: assetLibrary, host }}
                  onRenameAsset={(_uid, oldId, newId, kind) => {
                    void assetLibrary.rename(oldId, newId, kind).then((result) => {
                      if (!result.ok && result.message !== undefined) setToast(result.message);
                    });
                  }}
                  onAdd={() => handleLookup.add('images')}
                  onRemove={(kind, uid) => handleLookup.remove(kind, uid)}
                  onUpdate={(kind, uid, patch) => handleLookup.update(kind, uid, patch)}
                  onReorder={(kind, from, to) =>
                    setProject((prev) => reorderLookupRow(prev, kind, from, to))
                  }
                  onAddCategory={(kind) => setProject((prev) => addAssetCategory(prev, kind))}
                  onRemoveCategory={(kind, uid) =>
                    setProject((prev) => removeAssetCategory(prev, kind, uid))
                  }
                  onUpdateCategory={(kind, uid, patch) =>
                    setProject((prev) => updateAssetCategory(prev, kind, uid, patch))
                  }
                />
              )}

              {module === 'command' && (
                <CommandEditor
                  project={project}
                  focusUid={focusRowUid}
                  onJumpToLine={handleJumpToLine}
                  onAddModule={(category, head) =>
                    setProject((prev) => addCommandModule(prev, category, head))
                  }
                  onRemoveModule={(category, head) =>
                    setProject((prev) => removeCommandModule(prev, category, head))
                  }
                  onRenameModule={(category, from, to) =>
                    setProject((prev) => renameCommandModule(prev, category, from, to))
                  }
                  onAddDef={(category, head) =>
                    setProject((prev) => addCommandDef(prev, category, head))
                  }
                  onRemoveDef={(uid) => setProject((prev) => removeCommandDef(prev, uid))}
                  onRenameBranch={(defUid, to) =>
                    setProject((prev) => renameCommandBranch(prev, defUid, to))
                  }
                  onUpdateDef={(uid, patch: Partial<CommandDef>) =>
                    setProject((prev) => updateCommandDef(prev, uid, patch))
                  }
                  onAddParam={(defUid) => setProject((prev) => addCommandParam(prev, defUid))}
                  onRemoveParam={(defUid, paramUid) =>
                    setProject((prev) => removeCommandParam(prev, defUid, paramUid))
                  }
                  onUpdateParam={(defUid, paramUid, patch: Partial<CommandParamDef>) =>
                    setProject((prev) => updateCommandParam(prev, defUid, paramUid, patch))
                  }
                  onRenameParam={(defUid, paramUid, name) =>
                    setProject((prev) => renameCommandParam(prev, defUid, paramUid, name))
                  }
                  onReorderParam={(defUid, from, to) =>
                    setProject((prev) => reorderCommandParam(prev, defUid, from, to))
                  }
                />
              )}

              {/* MCR（Godot）独有的几张表：先占位，功能随后按模块补 */}
              {mcrModule !== undefined && <ModulePlaceholder module={mcrModule} />}

              {module === 'export' && (
                <ExportEditor
                  project={project}
                  onChange={setProject}
                  onExport={() => void handleExport()}
                  onExportToUe={() => setUeDialogOpen(true)}
                  connection={unrealConnection}
                />
              )}

              {module === 'settings' && (
                <SettingsEditor
                  settings={settings}
                  updater={updater}
                  unrealPrefs={unrealPrefs}
                  onChangeUnrealPrefs={(patch) => setUnrealPrefs((prev) => ({ ...prev, ...patch }))}
                  pickAssetFolder={host?.unreal?.pickAssetFolder}
                  pickUproject={host?.unreal?.pickUproject}
                  pickGodotProject={host?.godot?.pickProject}
                  connection={unrealConnection}
                  godotConnection={godotConnection}
                  engine={engine}
                  disabledModules={project.disabledModules ?? []}
                  onChangeEngine={handleChangeEngine}
                  onToggleModule={handleToggleModule}
                  onChange={(patch) => {
                    setSettings((prev) => ({ ...prev, ...patch }));
                    // 主题跟着项目文件走：换台机器打开还是同一个颜色
                    if (patch.theme !== undefined) {
                      const theme = patch.theme;
                      setProject((prev) => ({ ...prev, ui: { ...prev.ui, theme } }));
                    }
                  }}
                />
              )}

              {storyActive && storySubPage === 'script' && (
                <div className="list-pane">
                    <div className="editor" ref={storyListRef}>
                            {group === undefined ? (
                              <div className="empty-state">
                                这一章还没有段落，点章节名旁边的「＋」新增段落。
                              </div>
                            ) : (
                              <>
                                <div className="editor-head">
                                  <h2>
                                    {location?.chapter.title} / {group.title}
                                  </h2>
                                  <span className="hint">
                                    段落 {group.id} · {group.lines.length} 行 ·{' '}
                                    {group.options.length} 个选项
                                  </span>
                                  <button
                                    type="button"
                                    className={`mini batch-toggle${batchMode ? ' on' : ''}`}
                                    title="批量勾选对话行，整批删除或移动到别的段落"
                                    onClick={toggleBatchMode}
                                  >
                                    {batchMode ? '退出批量编辑' : '批量编辑'}
                                  </button>

                                  {/* 工具条放在标题栏里面（换到标题下面那行），这样它跟着标题栏一起冻结 */}
                                  {batchMode && (
                                    <BatchEditBar
                                      totalCount={group.lines.length}
                                      selectedCount={selectedLineUids.length}
                                      onSelectAll={handleSelectAllLines}
                                      onDeselectAll={handleDeselectAllLines}
                                      onMoveTo={() => setMoveTarget({ groupUid: '' })}
                                      onRemove={handleRemoveSelectedLines}
                                    />
                                  )}
                                </div>

                                <LineList
                                  group={group}
                                  groupedLines={chapterGroups}
                                  groupChoices={chapterGroupChoices}
                                  characters={project.characters}
                                  textBoxes={project.textBoxes}
                                  commandDefs={project.commands}
                                  commandTargets={commandTargets}
                                  flashLineUid={flashLineUid}
                                  flashOptionUid={flashOptionUid}
                                  batchMode={batchMode}
                                  selectedLineUids={selectedLineUids}
                                  onToggleSelect={handleToggleSelect}
                                  onMoveSelection={handleMoveSelection}
                                  activeLineUid={previewLineUid}
                                  lockToLine={lockToLine}
                                  onPreviewLine={(lineUid) => handlePreviewGroup(activeUid, lineUid)}
                                  onUpdateLine={updateLine}
                                  onUpdateOption={updateOption}
                                  onInsertLine={handleInsertLine}
                                  onRemoveLine={handleRemoveLine}
                                  onReorderLine={handleReorderLine}
                                  onJumpToLine={handleJumpToLine}
                                  onAddOption={(lineUid) =>
                                    setProject((prev) => addOption(prev, activeUid, lineUid))
                                  }
                                  onRemoveOption={(optionUid) =>
                                    setProject((prev) => removeOption(prev, activeUid, optionUid))
                                  }
                                />
                              </>
                            )}
                    </div>

                    {/* 脚本块固定在对话列表最下方，横向排布 */}
                    <ScriptPalette onPick={handlePickBlock} />
                  </div>
              )}
            </main>
          </div>

          {/* 校验条：贴在模块界面最下方，横跨侧边栏与内容区 */}
          {activeCheck !== undefined && (
            <IssuePanel
              label={activeCheck.label}
              report={activeCheck.report}
              expanded={panelOpen[activeCheck.key] ?? false}
              onToggle={() => togglePanel(activeCheck.key)}
              onJumpToIssue={handleJumpToIssue}
            />
          )}
        </div>
      </div>

      {toast !== '' && <div className="toast">{toast}</div>}

      {ueDialogOpen && (
        <ExportToUeDialog
          project={project}
          prefs={unrealPrefs}
          host={host}
          library={assetLibrary}
          connection={unrealConnection}
          onClose={() => setUeDialogOpen(false)}
        />
      )}

      <UpdatePrompt updater={updater} />

      {confirmRequest !== null && (
        <ConfirmDialog
          message={confirmRequest.message}
          onCancel={() => setConfirmRequest(null)}
          onConfirm={() => {
            const action = confirmRequest.onConfirm;
            setConfirmRequest(null);
            action();
          }}
        />
      )}

      {moveTarget !== null && (
        <MoveLinesDialog
          chapters={project.chapters}
          sourceGroupUid={activeUid}
          count={selectedLineUids.length}
          targetGroupUid={moveTarget.groupUid}
          onMove={handleMoveSelectedLines}
          onCancel={() => setMoveTarget(null)}
        />
      )}

      {idChanges !== null && (
        <div className="modal-mask" onClick={() => setIdChanges(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <header>ID 重排对照表</header>
            <div className="modal-body">
              {idChanges.length === 0 ? (
                <p>所有 ID 已经是连续的，无需改动。</p>
              ) : (
                <>
                  <p className="modal-note">
                    共 {idChanges.length} 项发生变化。请把下表交给本地化同事，同步本地化表的 key。
                  </p>
                  <table className="lines">
                    <thead>
                      <tr>
                        <th>原 ID</th>
                        <th>新 ID</th>
                      </tr>
                    </thead>
                    <tbody>
                      {idChanges.map((change) => (
                        <tr key={change.uid}>
                          <td className="cell-id">{change.oldId}</td>
                          <td className="cell-id">{change.newId}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </div>
            <footer>
              <button
                type="button"
                onClick={() => {
                  const body = idChanges
                    .map((change) => `${change.oldId},${change.newId}`)
                    .join('\r\n');
                  saveBlob(
                    'ID重排对照表.csv',
                    new Blob([`\uFEFF原ID,新ID\r\n${body}\r\n`], { type: 'text/csv;charset=utf-8' }),
                  );
                }}
              >
                导出对照表
              </button>
              <button type="button" className="primary" onClick={() => setIdChanges(null)}>
                关闭
              </button>
            </footer>
          </div>
        </div>
      )}

      {collab.conflicts.length > 0 && (
        <ConflictPanel
          project={project}
          conflicts={collab.conflicts}
          onApply={collab.applyConflictChoices}
          onCancel={collab.cancelMerge}
        />
      )}

      {collab.firstContact !== null && (
        <FirstContactDialog localName={project.name} onChoose={collab.chooseFirstContact} />
      )}

      {collab.mergeSummary !== null && (
        <MergeSummaryDialog
          project={project}
          patches={collab.mergeSummary}
          onClose={collab.dismissSummary}
        />
      )}

      {collab.foreignProject !== null && (
        <ForeignProjectDialog
          foreignName={collab.foreignProject.projectId}
          localName={projectPath === null ? project.name : baseName(projectPath)}
          onAdopt={() => void handleAdoptForeignProject()}
          onKeep={collab.dismissForeignProject}
        />
      )}
    </div>
  );
}
