/**
 * 项目 JSON 的读取与老结构迁移。
 *
 * 早期版本的模型里，「指令」是挂在对话行上的一个字符串数组，「选项」挂在对话行的
 * optionIds 上，另外还有一种「其他」类型的演出行。现在三种东西各自占一行：
 *
 *   老结构                                新结构
 *   line.commands = [c1, c2]      →       紧挨着的两行「指令」
 *   line.text / 角色              →       一行「对话」（「其他」行没有文本时不再保留）
 *   line.optionIds = [o1, o2]     →       紧随其后的一行「选项」
 *
 * 迁移只改结构、不动内容：文本、角色、指令原文、选项本身全部原样保留。
 * 因为插入了新行，段内可读 ID 必须重排，重排的对照表会返回给界面，
 * 方便策划交给本地化同事同步 TXT_ 开头的 key。
 */

import {
  DEFAULT_ATTRIBUTE_CLASS_NAME,
  DEFAULT_ATTRIBUTE_CLASS_PREFIX,
  DEFAULT_EFFECT_CLASS_PREFIX,
  DEFAULT_SKILL_CLASS_PREFIX,
  DEFAULT_WEAPON_CLASS_PREFIX,
  DEFAULT_WEAPON_GROUPS,
} from './battle';
import {
  buildCommandText,
  findCommandDef,
  formatCommandText,
  isReferenceSource,
  parseCommandText,
} from './command-build';
import { defaultCommandDefs } from './default-commands';
import {
  EXPRESSION_IMAGE_CATEGORY,
  EXPRESSION_IMAGE_ROOT,
} from './expression-images';
import { WEAPON_ICON_CATEGORY, WEAPON_ICON_ROOT } from './weapon-icons';
import { ITEM_ICON_CATEGORY, ITEM_ICON_ROOT } from './item-icons';
import { createDefaultItemTypes } from './item-types';
import { goodsInteger, goodsMaxGroups } from './goods';
import { isModuleId } from './modules';
import { firstLineRef, groupUidOfFirstLine, makeLineId, newUid, renumberGroup, type IdChange } from './ids';
import { collectRefMaps, collectRefUids } from './refs';
import { DEFAULT_SPECIAL_COMMAND_CLASS_PREFIX } from './special-commands';
import { createDefaultTextBox, nextTextBoxId, normalizeTextBoxes } from './textbox';
import {
  type BattleData,
  type Chapter,
  type Character,
  type CommandDef,
  type CommandParamDef,
  type ExpressionRow,
  type FontFamilyRow,
  type FontRow,
  type GasModifier,
  type GasPair,
  type Group,
  type Line,
  type LineKind,
  type LocalizedText,
  type ParamSource,
  type Project,
  type StoryOption,
  type WeaponEntry,
  type WeaponGroupBinding,
} from './types';

export interface NormalizeResult {
  project: Project;
  /** 迁移造成的可读 ID 变化；空数组表示本来就是新结构 */
  changes: IdChange[];
}

/** 读取时用的宽松行：字段可能是任何类型，逐个收窄 */
interface RawLine extends Partial<Line> {
  commands?: unknown;
  /** 老字段：角色 ID。现在存的是角色 uid，读的时候要按表换过来 */
  characterId?: unknown;
  /** 老字段：显示名（自由文本）。现在存的是别名 uid，读的时候要收进角色表 */
  displayName?: unknown;
}

/**
 * 老结构的一行（指令挂在对话行上，「其他」还是合法的类型）。
 * 只给读取旧 CSV / xlsx 的脚本用，应用内部一律是新结构。
 */
export interface LegacyLine {
  uid: string;
  readableId: string;
  kind: '对话' | '其他';
  characterId: string;
  displayName: string;
  text: LocalizedText;
  autoAdvance: boolean;
  commands: string[];
  optionIds: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asUid(value: unknown): string {
  const uid = asString(value);
  return uid === '' ? newUid() : uid;
}

function asLocalized(value: unknown): LocalizedText {
  const raw = isRecord(value) ? value : {};
  return { zh: asString(raw.zh), en: asString(raw.en), ja: asString(raw.ja) };
}

function makeLine(kind: LineKind, over: Partial<Line> = {}): Line {
  return {
    uid: newUid(),
    readableId: '',
    kind,
    characterUid: '',
    // 老结构里的「显示名」文本先原样放这儿，等角色表补齐后由 migrateDisplayNames 收进别名
    displayAliasUid: '',
    text: { zh: '', en: '', ja: '' },
    autoAdvance: false,
    command: '',
    // 老项目里没有这个字段：null = 普通行（不是「特殊演出效果」行）
    specialContent: null,
    // 老项目里没有这个字段：null = 普通行（不是「跳转到段落」行）
    jumpGroupUid: null,
    jumpConditions: [],
    optionIds: [],
    note: '',
    ...over,
  };
}

/**
 * 读取一个项目 JSON。
 *
 * 缺字段、老结构、个别字段类型不对都不应该让界面白屏，所以这里一律宽容处理；
 * 返回值里的 changes 是迁移造成的 ID 变化，没有迁移时为空数组。
 */
export function normalizeProject(input: unknown): NormalizeResult | null {
  if (!isRecord(input)) return null;
  if (input.version !== 1 || !Array.isArray(input.chapters)) return null;

  const project = input as unknown as Project;

  if (!Array.isArray(project.characters)) project.characters = [];
  for (const key of ['items', 'quests', 'images', 'sounds', 'commands', 'goods'] as const) {
    if (!Array.isArray(project[key])) project[key] = [];
  }
  if (!Array.isArray(project.variables)) project.variables = [];

  // 引擎与模块是后加的：老项目没有这两栏，按「Unreal + 模块全开」处理；
  // 手改过的 JSON 里 disabledModules 可能写着不认识的 ID，读的时候就滤掉。
  project.engine = project.engine === 'godot' ? 'godot' : 'unreal';
  const rawDisabled: unknown = project.disabledModules;
  project.disabledModules = (Array.isArray(rawDisabled) ? rawDisabled : []).filter(isModuleId);

  // 物品表后来多了「物品名称 / 物品详情」的三语字段（中文就是 name / description），
  // 又加了物品类型 / 使用效果；老项目里没有，补成空值，免得界面读到 undefined。
  // 物品价格已经删掉（挪到商品表的「每组价格」），老项目里残留的 price 读进来直接丢弃。
  project.items = (Array.isArray(project.items) ? project.items : [])
    .filter(isRecord)
    .map((row) => ({
      uid: asUid(row.uid),
      id: asString(row.id),
      name: asString(row.name),
      nameEn: asString(row.nameEn),
      nameJa: asString(row.nameJa),
      description: asString(row.description),
      descriptionEn: asString(row.descriptionEn),
      descriptionJa: asString(row.descriptionJa),
      itemTypeUid: asString(row.itemTypeUid),
      effects: Array.isArray(row.effects)
        ? row.effects.filter((item): item is string => typeof item === 'string')
        : [],
    }));

  // 物品类型配置表也是后加的：老项目没有就给默认四类，已有的行补齐字段
  const rawItemTypes: unknown = project.itemTypes;
  project.itemTypes = Array.isArray(rawItemTypes)
    ? rawItemTypes.filter(isRecord).map((row) => ({
        uid: asUid(row.uid),
        name: asString(row.name),
        exportName: asString(row.exportName),
        nameEn: asString(row.nameEn),
        nameJa: asString(row.nameJa),
      }))
    : createDefaultItemTypes();

  // 商品表是后加的：老项目没有就给空表；已有的行补齐字段、数字统一取整
  const rawGoods: unknown = project.goods;
  project.goods = (Array.isArray(rawGoods) ? rawGoods : [])
    .filter(isRecord)
    .map((row) => ({
      uid: asUid(row.uid),
      id: asString(row.id),
      itemUid: asString(row.itemUid),
      groupQuantity: goodsInteger(row.groupQuantity),
      groupPrice: goodsInteger(row.groupPrice),
      maxGroups: goodsMaxGroups(row.maxGroups),
      currencyItemUid: asString(row.currencyItemUid),
    }));

  // 图片分类 / 音效类型是后加的表：老项目没有就补空表；已有的行补齐字段
  for (const key of ['imageCategories', 'soundCategories'] as const) {
    const rawCategories: unknown = project[key];
    project[key] = (Array.isArray(rawCategories) ? rawCategories : [])
      .filter(isRecord)
      .map((row) => ({
        uid: asUid(row.uid),
        name: asString(row.name),
        path: asString(row.path),
        // 系统保留的分类（表情图片用的「角色立绘」）——名字可以改，靠这个标记认
        ...(row.system === 'expressionImages' ||
        row.system === 'weaponIcons' ||
        row.system === 'itemIcons'
          ? { system: row.system }
          : {}),
      }));
  }

  // 播放位置已经并进文本框：老项目里那张表要换成同名文本框，角色才不丢配置
  project.textBoxes = normalizeTextBoxes(project.textBoxes);
  migratePlayPositionsToTextBoxes(project);
  project.expressions = readExpressions(project);
  ensureExpressionImageCategory(project);
  ensureWeaponIconCategory(project);
  ensureItemIconCategory(project);

  // UI 本地化：老项目里没有这栏，给个空表；已有的行也补齐字段，
  // 免得手改过的 JSON 让界面读到 undefined 的文本对象。
  const rawUiTexts: unknown = project.uiTexts;
  project.uiTexts = (Array.isArray(rawUiTexts) ? rawUiTexts : [])
    .filter(isRecord)
    .map((row) => ({
      uid: asUid(row.uid),
      key: asString(row.key),
      text: asLocalized(row.text),
    }));

  // 角色名 / 显示名的译文是老版本单独存的（nameTexts，按 uid 挂）；
  // 现在译文就挂在角色和别名自己身上，这里先把老表读出来备用，最后不再保留
  const rawNameTexts: unknown = (project as unknown as Record<string, unknown>).nameTexts;
  const legacyNameTexts = new Map<string, { en: string; ja: string }>();
  for (const row of (Array.isArray(rawNameTexts) ? rawNameTexts : []).filter(isRecord)) {
    const uid = asString(row.uid);
    if (uid !== '') legacyNameTexts.set(uid, { en: asString(row.en), ja: asString(row.ja) });
  }
  delete (project as unknown as Record<string, unknown>).nameTexts;

  // 战斗模块也是后加的：缺哪张表补哪张，路径前缀缺了就用默认值
  project.battle = normalizeBattle(project.battle);

  // 「特殊指令」子表的 Command类 前缀同样是后加的，缺了就用默认值
  const rawSpecialPrefix: unknown = project.specialCommandClassPrefix;
  project.specialCommandClassPrefix =
    typeof rawSpecialPrefix === 'string' && rawSpecialPrefix !== ''
      ? rawSpecialPrefix
      : DEFAULT_SPECIAL_COMMAND_CLASS_PREFIX;

  // 界面配置（主题）也是后加的：老项目里没有，空串表示用本机设置
  const rawUi: unknown = project.ui;
  const rawTheme =
    isRecord(rawUi) && typeof rawUi.theme === 'string' ? rawUi.theme : '';
  const rawTextBoxUid =
    isRecord(rawUi) && typeof rawUi.textBoxUid === 'string' ? rawUi.textBoxUid : '';
  project.ui = {
    theme: rawTheme === 'dark' ? 'dark' : rawTheme === 'light' ? 'light' : '',
    ...(rawTextBoxUid === '' ? {} : { textBoxUid: rawTextBoxUid }),
  };

  // 预览文本框也是后加的：老项目里没有这一栏，补一条默认的
  project.textBoxes = normalizeTextBoxes(project.textBoxes);

  // 字体模块同样是后加的：老项目里没有这一栏，给个空表
  const fontData = readFonts(project);
  project.fontFamilies = fontData.families;
  project.fonts = fontData.fonts;
  project.fontFolder = asString(project.fontFolder).trim();

  // 导入设置同样是后加的：老项目里没有这栏
  const rawExportSettings: unknown = project.exportSettings;
  project.exportSettings = (Array.isArray(rawExportSettings) ? rawExportSettings : [])
    .filter(isRecord)
    .map((row) => ({
      uid: asUid(row.uid),
      tableName: asString(row.tableName),
      folder: asString(row.folder),
      subTable: asString(row.subTable),
    }));

  const rawCharacters = project.characters as unknown as Record<string, unknown>[];
  project.characters = rawCharacters.filter(isRecord).map((row) => {
    const uid = asUid(row.uid);
    const legacy = legacyNameTexts.get(uid);
    return {
      uid,
      id: asString(row.id),
      name: asString(row.name),
      // 默认名称的译文：老版本存在 nameTexts 里，现在挂在角色上
      nameEn: asString(row.nameEn) || (legacy?.en ?? ''),
      nameJa: asString(row.nameJa) || (legacy?.ja ?? ''),
      // 文本框：老项目里这个字段叫 playPosition，存的是位置名或位置 uid，
      // 下面 remapCharacterTextBoxes 统一换成文本框 uid
      textBoxUid: asString(row.textBoxUid) || asString(row.playPosition),
      aliases: (Array.isArray(row.aliases) ? row.aliases : [])
        .filter(isRecord)
        .map((item) => ({
          uid: asUid(item.uid),
          text: asString(item.text),
          en: asString(item.en),
          ja: asString(item.ja),
        })),
      expressions: Array.isArray(row.expressions)
        ? row.expressions.filter((item): item is string => typeof item === 'string')
        : [],
      actions: Array.isArray(row.actions)
        ? row.actions.filter((item): item is string => typeof item === 'string')
        : [],
    };
  });

  // 角色收窄之后再换文本框：老数据里存的是位置名 / 位置 uid，换成对应文本框的 uid
  remapCharacterTextBoxes(project);

  const changes: IdChange[] = [];
  for (const chapter of project.chapters as (Chapter & { groups?: Group[] })[]) {
    if (!Array.isArray(chapter.groups)) chapter.groups = [];
    for (const group of chapter.groups) {
      if (!Array.isArray(group.lines)) group.lines = [];
      if (!Array.isArray(group.options)) group.options = [];
      // 段落注释是后加的字段，老项目里没有
      group.note = asString(group.note);
      migrateGroup(group, chapter.id, changes);
    }
  }

  // 指令字典与指令文本统一换成「主指令|分支|参数」：先换字典（老默认字典合并成新条目），
  // 再把选项里的老「结果」搬成指令行，最后改写所有指令 / 条件文本
  normalizeCommandDict(project);
  migrateOptionResults(project);
  migrateCommandTexts(project);
  // 「剧情|文本框」的对话框参数原来是写死的两个位置名，改成从文本框表里选
  migrateTextBoxCommandParams(project);

  // 各张表都补齐之后再统一换引用（角色 uid 也在这时候定下来），
  // 然后才能把对话行的显示名收进角色表的别名里
  migrateRefs(project);
  migrateDisplayNames(project, legacyNameTexts);

  return { project, changes };
}

/**
 * 把对话行里原来的「显示名」收进角色表的别名里。
 *
 *   - 与角色的默认名称相同  → 这一行改成「（默认名称）」
 *   - 别的写法            → 给该角色建一个别名（同一个写法只建一个，多行共用），
 *                          行里改成选这个别名
 *   - 没选角色 / 角色已删   → 收不进去，原样留着，交给校验条报出来
 *
 * 老的 TXT_<对话ID>_DisplayName 译文一并搬到新别名上（同一个别名多行都有译文时取第一条非空的），
 * 免得本地化同事白填一遍。
 */
function migrateDisplayNames(
  project: Project,
  legacyNameTexts: Map<string, { en: string; ja: string }>,
): void {
  const byUid = new Map(project.characters.map((row) => [row.uid, row]));
  /** 老数据里按角色 ID 写的也算，跟校验层一个口径 */
  const findCharacter = (ref: string): Character | undefined =>
    byUid.get(ref) ?? project.characters.find((row) => row.id.trim() === ref.trim());

  for (const chapter of project.chapters) {
    for (const group of chapter.groups) {
      for (const line of group.lines) {
        // 已经迁过的（uid 指得到别名）不再动
        const character = findCharacter(line.characterUid);
        const current = line.displayAliasUid.trim();
        if (
          character !== undefined &&
          (current === '' || character.aliases.some((alias) => alias.uid === current))
        ) {
          continue;
        }

        // 这一格现在是别名 uid；老结构里放的是显示名文本（migrateGroup 原样搬过来的）
        const text = line.displayAliasUid.trim();
        const translation = legacyNameTexts.get(line.uid);

        if (character === undefined) {
          // 没角色可归：文本原样留着（界面上显示成「不在别名里」），校验条会提醒
          line.displayAliasUid = text;
          continue;
        }
        if (text === '' || text === character.name.trim()) {
          line.displayAliasUid = '';
          continue;
        }

        let alias = character.aliases.find((item) => item.text.trim() === text);
        if (alias === undefined) {
          alias = { uid: newUid(), text, en: '', ja: '' };
          character.aliases.push(alias);
        }
        // 译文只填一次：同一个别名被多行用到时，取第一条非空的
        if (alias.en === '' && alias.ja === '') {
          alias.en = translation?.en ?? '';
          alias.ja = translation?.ja ?? '';
        }
        line.displayAliasUid = alias.uid;
      }
    }
  }
}

/** 战斗模块：缺的表补空、缺的字段给默认值，手改过的 JSON 也不至于让界面拿到 undefined */
function normalizeBattle(input: unknown): BattleData {
  const raw: Record<string, unknown> = isRecord(input) ? input : {};

  const rows = (key: string): Record<string, unknown>[] =>
    Array.isArray(raw[key]) ? (raw[key] as unknown[]).filter(isRecord) : [];

  const modifiers = (value: unknown): GasModifier[] =>
    (Array.isArray(value) ? value : []).filter(isRecord).map((row) => ({
      uid: asUid(row.uid),
      duration: asString(row.duration) || '基础',
      // 老字段 attribute 存的是属性名，后面统一按表换过来
      attributeUid: asString(row.attributeUid) || asString(row.attribute),
      operator: asString(row.operator) || '+',
      value: asString(row.value),
    }));

  const pairs = (value: unknown): GasPair[] =>
    (Array.isArray(value) ? value : []).filter(isRecord).map((row) => ({
      uid: asUid(row.uid),
      key: asString(row.key),
      value: asString(row.value),
    }));

  const names = (value: unknown): string[] =>
    (Array.isArray(value) ? value : []).filter((item): item is string => typeof item === 'string');

  /** 引用列表：优先读新字段（uid），没有就退回老字段（名字 / ID），后面统一换 */
  const refs = (row: Record<string, unknown>, key: string, legacyKey: string): string[] => {
    const next = names(row[key]);
    return next.length > 0 ? next : names(row[legacyKey]);
  };

  const text = (row: Record<string, unknown>, key: string): string => asString(row[key]);
  const flag = (row: Record<string, unknown>, key: string): boolean => row[key] === true;

  /**
   * 角色预设的两列武器数据：
   *   weapons        —— 武器列（只记武器 uid，界面按顺序编号）
   *   weaponBindings —— 绑定关系列（每个分组一行，行里每个插槽装了什么）
   *
   * 老版本的形状是「一条武器带着若干条（分组 / 插槽 / 攻击模式）绑定」，
   * 读进来时拆成这两份：武器进武器列，绑定按分组归并成「分组 → 插槽 → 武器下标」。
   */
  const weaponEntriesOf = (value: unknown): WeaponEntry[] =>
    (Array.isArray(value) ? value : []).filter(isRecord).map((row) => ({
      uid: asUid(row.uid),
      weaponUid: asString(row.weaponUid),
    }));

  /** 老形状里挂在武器上的那些绑定关系（新版已经不用），拿出来转成 weaponBindings */
  const legacyBindingsOf = (value: unknown): Record<string, unknown>[] => {
    const out: Record<string, unknown>[] = [];
    for (const row of Array.isArray(value) ? value : []) {
      if (!isRecord(row)) continue;
      const uid = asUid(row.uid);
      const weaponUid = asString(row.weaponUid);

      if (Array.isArray(row.bindings)) {
        for (const item of row.bindings) {
          if (!isRecord(item)) continue;
          out.push({ ...item, entryUid: uid, weaponUid });
        }
        continue;
      }
      // 更老的形状：条目上直接写着单个分组 / 插槽 / 攻击模式
      if (
        asString(row.groupUid) !== '' ||
        asString(row.slotUid) !== '' ||
        asString(row.attackModeUid) !== ''
      ) {
        out.push({ ...row, entryUid: uid, weaponUid });
      }
    }
    return out;
  };

  const weaponBindingsOf = (
    value: unknown,
    weapons: readonly WeaponEntry[],
    legacyBindings: readonly Record<string, unknown>[],
  ): WeaponGroupBinding[] => {
    const groups = new Map<string, WeaponGroupBinding>();

    const mount = (
      groupUid: string,
      slotUid: string,
      weaponEntryUid: string,
      attackModeUid: string,
    ): void => {
      if (groupUid === '' || slotUid === '' || weaponEntryUid === '') return;
      const existing = groups.get(groupUid) ?? { uid: newUid(), groupUid, mounts: [] };
      // 同一个分组里同一个插槽只留第一个
      if (existing.mounts.some((item) => item.slotUid === slotUid)) return;
      existing.mounts.push({ slotUid, weaponEntryUid, attackModeUid });
      groups.set(groupUid, existing);
    };

    // 新形状
    for (const row of Array.isArray(value) ? value : []) {
      if (!isRecord(row)) continue;
      const groupUid = asString(row.groupUid);
      const mounts = Array.isArray(row.mounts) ? row.mounts.filter(isRecord) : [];
      for (const item of mounts) {
        mount(
          groupUid,
          asString(item.slotUid),
          asString(item.weaponEntryUid),
          asString(item.attackModeUid),
        );
      }
    }

    // 老形状：按武器列的顺序，逐条折成「分组 → 该武器的插槽」
    const entryByWeapon = new Map(weapons.map((item) => [item.weaponUid, item.uid]));
    for (const row of legacyBindings) {
      const entryUid = entryByWeapon.get(asString(row.weaponUid)) ?? asString(row.entryUid);
      mount(
        asString(row.groupUid),
        asString(row.slotUid),
        entryUid,
        asString(row.attackModeUid),
      );
    }

    return [...groups.values()];
  };

  return {
    skillClassPrefix: asString(raw.skillClassPrefix) || DEFAULT_SKILL_CLASS_PREFIX,
    effectClassPrefix: asString(raw.effectClassPrefix) || DEFAULT_EFFECT_CLASS_PREFIX,
    weaponClassPrefix: asString(raw.weaponClassPrefix) || DEFAULT_WEAPON_CLASS_PREFIX,
    attributeClassPrefix: asString(raw.attributeClassPrefix) || DEFAULT_ATTRIBUTE_CLASS_PREFIX,
    attributes: rows('attributes').map((row) => ({
      uid: asUid(row.uid),
      name: text(row, 'name'),
      note: text(row, 'note'),
      tagNote: text(row, 'tagNote'),
      className: text(row, 'className') || DEFAULT_ATTRIBUTE_CLASS_NAME,
      displayText: text(row, 'displayText'),
      displayTextEn: text(row, 'displayTextEn'),
      displayTextJa: text(row, 'displayTextJa'),
    })),
    effects: rows('effects').map((row) => ({
      uid: asUid(row.uid),
      name: text(row, 'name'),
      note: text(row, 'note'),
      className: text(row, 'className'),
      duration: text(row, 'duration'),
      period: text(row, 'period'),
      periodImmediate: flag(row, 'periodImmediate'),
      reduceStacks: text(row, 'reduceStacks'),
      maxStacks: text(row, 'maxStacks'),
      refreshDuration: flag(row, 'refreshDuration'),
      refreshPeriod: flag(row, 'refreshPeriod'),
      modifiers: modifiers(row.modifiers),
      tagNote: text(row, 'tagNote'),
    })),
    skills: rows('skills').map((row) => ({
      uid: asUid(row.uid),
      name: text(row, 'name'),
      className: text(row, 'className'),
      lockSkillUids: refs(row, 'lockSkillUids', 'lockSkills'),
      listenEventUids: refs(row, 'listenEventUids', 'listenEvents'),
      parameters: pairs(row.parameters),
      tagNote: text(row, 'tagNote'),
    })),
    events: rows('events').map((row) => ({
      uid: asUid(row.uid),
      name: text(row, 'name'),
      note: text(row, 'note'),
      tagNote: text(row, 'tagNote'),
    })),
    characters: rows('characters').map((row) => ({
      uid: asUid(row.uid),
      id: text(row, 'id'),
      name: text(row, 'name'),
      attributes: pairs(row.attributes),
      skillUids: refs(row, 'skillUids', 'skills'),
      // 角色预设带的武器：每把存四个 uid（武器 / 分组 / 插槽 / 攻击模式）
      weapons: weaponEntriesOf(row.weapons),
      weaponBindings: weaponBindingsOf(
        row.weaponBindings,
        weaponEntriesOf(row.weapons),
        legacyBindingsOf(row.weapons),
      ),
    })),
    weapons: rows('weapons').map((row) => ({
      uid: asUid(row.uid),
      id: text(row, 'id'),
      name: text(row, 'name'),
      nameEn: text(row, 'nameEn'),
      nameJa: text(row, 'nameJa'),
      description: text(row, 'description'),
      descriptionEn: text(row, 'descriptionEn'),
      descriptionJa: text(row, 'descriptionJa'),
      magazine: text(row, 'magazine'),
      attackSpeed: text(row, 'attackSpeed'),
      baseDamage: text(row, 'baseDamage'),
      // 武器表改成「能量消耗」之后，老数据里的修改器 / 技能列表不再读
      energyCost: text(row, 'energyCost'),
      attackRange: text(row, 'attackRange'),
      attackModeUids: names(row.attackModeUids),
      slotUids: names(row.slotUids),
    })),
    // 分组 / 攻击模式 / 插槽配置表都是后加的：老项目没有就空表（分组会补上默认三条）
    weaponGroups: Array.isArray(raw.weaponGroups)
      ? rows('weaponGroups').map((row) => ({
          uid: asUid(row.uid),
          name: text(row, 'name'),
          exportName: text(row, 'exportName'),
          nameEn: text(row, 'nameEn'),
          nameJa: text(row, 'nameJa'),
        }))
      : DEFAULT_WEAPON_GROUPS.map((row) => ({
          uid: newUid(),
          name: row.name,
          exportName: row.exportName,
          nameEn: '',
          nameJa: '',
        })),
    attackModes: rows('attackModes').map((row) => ({
      uid: asUid(row.uid),
      name: text(row, 'name'),
      exportName: text(row, 'exportName'),
      nameEn: text(row, 'nameEn'),
      nameJa: text(row, 'nameJa'),
    })),
    slots: rows('slots').map((row) => ({
      uid: asUid(row.uid),
      name: text(row, 'name'),
      exportName: text(row, 'exportName'),
      nameEn: text(row, 'nameEn'),
      nameJa: text(row, 'nameJa'),
    })),
  };
}

/**
 * 把按「ID / 名字」存的引用换成 uid。
 *
 * 新写的文件里引用本来就是 uid，这里对它们是空操作；老文件、手改过的 JSON、
 * 以及策划手敲进参数里的 `背包||物品:Item_Coin;…` 都会在这一步归一到 uid。
 * 表里找不到对应行时**原样保留**（可能只是那一行还没建），交给校验条去报悬空。
 */
function migrateRefs(project: Project): void {
  const maps = collectRefMaps(project);
  const battle = project.battle;

  /** 已经是已知 uid 就留着，否则按可读 ID 换一次 */
  const toUid = (value: string): string => {
    const trimmed = value.trim();
    if (trimmed === '' || maps.byUid.has(trimmed)) return value;
    return maps.byId.get(trimmed) ?? value;
  };

  /** 战斗表里的引用：已经是那一行的 uid 就留着，否则按名字找那一行 */
  const toRowUid = (value: string, uids: Set<string>, byName: Map<string, string>): string => {
    const trimmed = value.trim();
    if (trimmed === '' || uids.has(trimmed)) return value;
    return byName.get(trimmed) ?? value;
  };

  const nameMap = (rows: { uid: string; name: string }[]): Map<string, string> => {
    const map = new Map<string, string>();
    for (const row of rows) {
      const name = row.name.trim();
      if (name !== '' && !map.has(name)) map.set(name, row.uid);
    }
    return map;
  };

  const attributeByName = nameMap(battle.attributes);
  const skillByName = nameMap(battle.skills);
  const eventByName = nameMap(battle.events);
  const attributeUids = new Set(battle.attributes.map((row) => row.uid));
  const skillUids = new Set(battle.skills.map((row) => row.uid));
  const eventUids = new Set(battle.events.map((row) => row.uid));

  /** 指令文本里「指向某张表的参数」按参数定义把可读 ID 换成 uid，别的参数原样保留 */
  const translateCommand = (text: string, category: '条件' | '指令'): string => {
    const parsed = parseCommandText(text);
    if (parsed === null) return text;
    const def = findCommandDef(project.commands, category, parsed.head, parsed.branch);
    if (def === undefined) return text;
    const values: Record<string, string> = {};
    for (const param of parsed.params) {
      const paramDef = def.params.find((item) => item.name.trim() === param.name);
      const reference = paramDef !== undefined && isReferenceSource(paramDef.source);
      values[param.name] = reference ? toUid(param.value) : param.value;
    }
    return buildCommandText(def, values);
  };

  for (const chapter of project.chapters) {
    for (const group of chapter.groups) {
      for (const line of group.lines) {
        line.characterUid = toUid(line.characterUid);
        // 「跳转到段落」行的指令是按段落现拼的，数据里那格是空的，不用翻译
        if (line.jumpGroupUid === null) line.command = translateCommand(line.command, '指令');
        line.jumpConditions = line.jumpConditions.map((text) => translateCommand(text, '条件'));
      }
      for (const option of group.options) {
        option.appearConditions = option.appearConditions.map((text) =>
          translateCommand(text, '条件'),
        );
        option.enableConditions = option.enableConditions.map((text) =>
          translateCommand(text, '条件'),
        );
      }
    }
  }

  // 物品的使用效果也是指令文本；物品类型若手写的是名字 / 导出名，归一成 uid
  const itemTypeUids = new Set(project.itemTypes.map((row) => row.uid));
  const itemTypeRefs = new Map<string, string>();
  for (const row of project.itemTypes) {
    for (const ref of [row.name.trim(), row.exportName.trim()]) {
      if (ref !== '' && !itemTypeRefs.has(ref)) itemTypeRefs.set(ref, row.uid);
    }
  }
  for (const item of project.items) {
    item.itemTypeUid = toRowUid(item.itemTypeUid ?? '', itemTypeUids, itemTypeRefs);
    item.effects = (item.effects ?? []).map((text) => translateCommand(text, '指令'));
  }

  // 商品表的物品 / 货币引用：手写的物品 ID 归一成物品 uid（正常存盘本来就是 uid）
  for (const row of project.goods) {
    row.itemUid = toUid(row.itemUid);
    row.currencyItemUid = toUid(row.currencyItemUid);
  }

  for (const effect of battle.effects) {
    for (const modifier of effect.modifiers) {
      modifier.attributeUid = toRowUid(modifier.attributeUid, attributeUids, attributeByName);
    }
  }
  for (const skill of battle.skills) {
    skill.lockSkillUids = skill.lockSkillUids.map((ref) => toRowUid(ref, skillUids, skillByName));
    skill.listenEventUids = skill.listenEventUids.map((ref) =>
      toRowUid(ref, eventUids, eventByName),
    );
  }
  for (const character of battle.characters) {
    for (const pair of character.attributes) {
      pair.key = toRowUid(pair.key, attributeUids, attributeByName);
    }
    character.skillUids = character.skillUids.map((ref) => toRowUid(ref, skillUids, skillByName));
  }

}

function migrateGroup(group: Group, chapterId: string, changes: IdChange[]): void {  let migrated = false;
  const lines: Line[] = [];

  for (const raw of group.lines as RawLine[]) {
    const legacyCommands = Array.isArray(raw.commands) ? raw.commands : null;
    const optionIds = Array.isArray(raw.optionIds)
      ? raw.optionIds.filter((uid): uid is string => typeof uid === 'string' && uid !== '')
      : [];
    const rawKind: string = typeof raw.kind === 'string' ? raw.kind : '';
    const isNewKind = rawKind === '对话' || rawKind === '选项' || rawKind === '指令';
    // 老结构：带 commands 字段、非「选项」行上还挂着 optionIds，或类型是已取消的「其他」
    const isLegacy =
      legacyCommands !== null || !isNewKind || (rawKind !== '选项' && optionIds.length > 0);

    // 已经是新结构：补齐字段就够，不动 ID
    if (!isLegacy) {
      lines.push(
        makeLine(rawKind as LineKind, {
          uid: asUid(raw.uid),
          readableId: asString(raw.readableId),
          // 新结构存的是角色 uid；老结构存的是角色 ID，后面统一按表换过来
          characterUid: asString(raw.characterUid) || asString(raw.characterId),
          // 新结构存的是别名 uid；老结构里是显示名文本，先原样放这儿，
          // 后面由 migrateDisplayNames 收进角色表的别名里
          displayAliasUid: asString(raw.displayAliasUid) || asString(raw.displayName),
          text: asLocalized(raw.text),
          autoAdvance: raw.autoAdvance === true,
          command: asString(raw.command),
          // 后加的字段：字符串就是它的「指令内容」，其它（含老项目里的 undefined）当普通行
          specialContent: typeof raw.specialContent === 'string' ? raw.specialContent : null,
          // 后加的字段：字符串就是它引用的段落 uid，其它（含老项目里的 undefined）当普通行
          jumpGroupUid: typeof raw.jumpGroupUid === 'string' ? raw.jumpGroupUid : null,
          jumpConditions: Array.isArray(raw.jumpConditions)
            ? raw.jumpConditions.filter((item): item is string => typeof item === 'string')
            : [],
          optionIds: rawKind === '选项' ? optionIds : [],
          note: asString(raw.note),
        }),
      );
      continue;
    }

    migrated = true;

    // 挂在对话行上的指令，拆成紧挨在本行之前的「指令」行
    for (const item of legacyCommands ?? []) {
      const command = asString(item).trim();
      if (command !== '') lines.push(makeLine('指令', { command }));
    }

    const text = asLocalized(raw.text);
    const hasText = text.zh.trim() !== '' || text.en.trim() !== '' || text.ja.trim() !== '';
    // 老的「其他」行是演出 / 旁白行：有文本就留成对话行，
    // 只有指令、没有文本的那种就不再单独占一行。
    // 保留原可读 ID，好让重排时能算出对照表。
    if (rawKind !== '其他' || hasText) {
      lines.push(
        makeLine('对话', {
          uid: asUid(raw.uid),
          readableId: asString(raw.readableId),
          characterUid: asString(raw.characterUid) || asString(raw.characterId),
          displayAliasUid: asString(raw.displayAliasUid) || asString(raw.displayName),
          text,
          autoAdvance: raw.autoAdvance === true,
          note: asString(raw.note),
        }),
      );
    }

    // 挂在对话行上的选项，拆成紧随其后的一行「选项」
    if (optionIds.length > 0) lines.push(makeLine('选项', { optionIds }));
  }

  // 补齐过字段的行一定要装回去：老项目里没有后加的字段（比如「跳转到段落」的
  // jumpGroupUid），不装回去读到的就是 undefined，会被当成跳转行
  group.lines = lines;

  if (!migrated) return;

  // 插入了新行，段内编号必须重排；对照表交给界面提示本地化同事同步 key。
  // 新插入的行本来就没有旧 ID，不进对照表。
  changes.push(...renumberGroup(group, chapterId).filter((change) => change.oldId !== ''));
}
/* ---------- 指令字典：老格式 → 新格式 ---------- */

/** 老格式的一条字典定义（旧版 JSON 里的字段） */
interface OldCommandDef {
  uid: string;
  category: '条件' | '指令';
  head: string;
  branch: string;
  target: string;
  attribute: string;
  operator: string;
  value: string;
  fixedValues: string[];
  note: string;
}

/**
 * 老指令头（含点号的那一段）→ 新字典里的「主指令 + 分支」。
 *
 * 老字典靠 head 与 branch 两栏区分动作（剧情.演出 + 设置表情），新字典把它们
 * 合并成「剧情 / 演出」一条、动作变成参数，所以这里只需要一张 head 对照表。
 */
const OLD_HEAD_TO_NEW: Record<string, [string, string]> = {
  '剧情.演出': ['剧情', '演出'],
  '剧情.图片': ['剧情', '图片'],
  '剧情.CG': ['剧情', 'CG'],
  '剧情.播放对话': ['剧情', '播放对话'],
  '剧情.音效': ['剧情', '音效'],
  剧情: ['剧情', ''],
  '任务.接取': ['任务', '接取'],
  任务: ['任务', ''],
  背包: ['背包', ''],
  '地图.进入': ['地图', '进入'],
  '地图.时间': ['地图', '时间'],
  '地图.天数': ['地图', '天数'],
  特殊: ['特殊', ''],
};

/** 按第一个点号拆「主指令 / 分支」；没有点号时分支为空 */
function splitHead(head: string): [string, string] {
  const text = head.trim();
  const at = text.indexOf('.');
  if (at < 0) return [text, ''];
  return [text.slice(0, at).trim(), text.slice(at + 1).trim()];
}

function readOldDef(item: Record<string, unknown>): OldCommandDef {
  const category = item.category === '条件' ? '条件' : '指令';
  return {
    uid: asUid(item.uid),
    category,
    head: asString(item.head),
    branch: asString(item.branch),
    target: asString(item.target),
    attribute: asString(item.attribute),
    operator: asString(item.operator),
    value: asString(item.value),
    fixedValues: Array.isArray(item.fixedValues)
      ? item.fixedValues.filter((value): value is string => typeof value === 'string')
      : [],
    note: asString(item.note),
  };
}

const PARAM_SOURCES: readonly ParamSource[] = [
  'character',
  'item',
  'quest',
  'image',
  'sound',
  'line',
  'textbox',
  'expression',
  'action',
  'number',
  'text',
  'fixed',
];

function readNewDef(item: Record<string, unknown>): CommandDef {
  const rawParams: unknown = item.params;
  return {
    uid: asUid(item.uid),
    category: item.category === '条件' ? '条件' : '指令',
    head: asString(item.head),
    branch: asString(item.branch),
    params: (Array.isArray(rawParams) ? rawParams : []).filter(isRecord).map((param) => ({
      uid: asUid(param.uid),
      name: asString(param.name),
      source: PARAM_SOURCES.includes(param.source as ParamSource)
        ? (param.source as ParamSource)
        : 'text',
      options: Array.isArray(param.options)
        ? param.options.filter((value): value is string => typeof value === 'string')
        : [],
      required: param.required !== false,
      note: asString(param.note),
    })),
    note: asString(item.note),
  };
}

/** 老字段里目标来源对应哪张表、叫什么参数名 */
const OLD_TARGET_SOURCE: Record<string, [ParamSource, string]> = {
  character: ['character', '角色'],
  item: ['item', '物品'],
  quest: ['quest', '任务'],
  image: ['image', '图片'],
  sound: ['sound', '音效'],
  line: ['line', '对话'],
  manual: ['text', '参数1'],
};

/** 老的「结果来源」对应哪种参数来源 */
function oldValueSource(value: string): ParamSource {
  switch (value) {
    case 'expression':
      return 'expression';
    case 'action':
      return 'action';
    case 'number':
      return 'number';
    case 'fixed':
      return 'fixed';
    default:
      return 'text';
  }
}

/** 自定义的老条目：按老字段尽力凑出一份新参数表 */
function oldDefToNew(old: OldCommandDef, head: string, branch: string): CommandDef {
  const params: CommandParamDef[] = [];
  const add = (
    name: string,
    source: ParamSource,
    options: string[] = [],
    required = true,
  ): void => {
    if (params.some((param) => param.name === name)) return;
    params.push({ uid: newUid(), name, source, options, required, note: '' });
  };

  const target = OLD_TARGET_SOURCE[old.target];
  if (target !== undefined && old.target !== 'manual') {
    add(target[1], target[0]);
  } else if (old.target === 'manual' && old.attribute === '' && old.operator === '') {
    add('参数1', 'text');
  }

  if (old.attribute !== '') {
    add(old.attribute, oldValueSource(old.value), [...old.fixedValues]);
  } else if (old.operator !== '') {
    add('运算符', 'fixed', [old.operator]);
  }

  if (old.attribute === '' && old.operator === '') {
    if (old.value === 'number') add('数量', 'number');
    else if (old.value === 'fixed' && old.fixedValues.length > 0) {
      add('结果', 'fixed', [...old.fixedValues]);
    }
  }

  return {
    uid: old.uid === '' ? newUid() : old.uid,
    category: old.category,
    head,
    branch,
    params,
    note: old.note,
  };
}

/**
 * 把老字典换成新字典。
 *
 * 老默认字典的每一条都能对上新的默认条目（见 OLD_HEAD_TO_NEW），直接换成那一份，
 * 这样迁移后文本里的参数名和字典里的参数名一定对得上；对不上的（用户自己加的）
 * 按老字段尽力凑一份参数表。
 */
function normalizeCommandDict(project: Project): void {
  const defaults = defaultCommandDefs();
  const raw = project.commands as unknown as Record<string, unknown>[];
  const out: CommandDef[] = [];

  for (const item of raw.filter(isRecord)) {
    // 已经是新格式：补齐字段就行
    if (Array.isArray(item.params)) {
      out.push(readNewDef(item));
      continue;
    }
    const old = readOldDef(item);
    const [head, branch] = newHeadOf(old);
    const fallback = defaults.find(
      (def) => def.category === old.category && def.head === head && def.branch === branch,
    );
    out.push(
      fallback === undefined
        ? oldDefToNew(old, head, branch)
        : { ...structuredClone(fallback), uid: old.uid === '' ? newUid() : old.uid },
    );
  }

  // 特殊指令的位置换过一次：老项目里「指令 特殊 / 无分支」现在挂在「其他 / 特殊」下面
  for (const def of out) {
    if (def.category !== '指令') continue;
    if (def.head.trim() !== '特殊' || def.branch.trim() !== '') continue;
    def.head = '其他';
    def.branch = '特殊';
    if (def.params[0]?.name.trim() === '特殊指令') def.params[0].name = '特殊指令ID';
  }

  // 同一个「类别 + 主指令 + 分支」只留一条：老字典里靠 branch 区分的那几条会合并到这里
  const seen = new Set<string>();
  project.commands = out.filter((def) => {
    const key = `${def.category}|${def.head.trim()}|${def.branch.trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // 新脚本块（特殊演出效果 / 延时）要用到这两条；老字典里没有就补上
  ensureDefaultDef(project, '其他', '特殊');
  ensureDefaultDef(project, '其他', '延时');
}

/** 老指令头 → 新字典里的「主指令 + 分支」（条件与指令里的「特殊」落在不同位置） */
function newHeadOf(old: OldCommandDef): [string, string] {
  if (old.category === '指令' && old.head.trim() === '特殊') return ['其他', '特殊'];
  return OLD_HEAD_TO_NEW[old.head.trim()] ?? splitHead(old.head);
}

/** 字典里缺这条指令时，从默认字典补一条 */
function ensureDefaultDef(project: Project, head: string, branch: string): void {
  const exists = project.commands.some(
    (def) => def.category === '指令' && def.head.trim() === head && def.branch.trim() === branch,
  );
  if (exists) return;
  const def = defaultCommandDefs().find(
    (item) => item.category === '指令' && item.head === head && item.branch === branch,
  );
  if (def !== undefined) project.commands.push(def);
}

/* ---------- 文本框（老数据里的播放位置） / 表情差分 ---------- */

/**
 * 老项目的「播放位置」表并进文本框：每个位置建一个同名文本框，
 * 位置 uid 直接沿用成文本框 uid，角色的 textBoxUid 就不用再换一次。
 * 新项目没有这张表，这里是空操作。
 */
function migratePlayPositionsToTextBoxes(project: Project): void {
  const raw: unknown = (project as unknown as Record<string, unknown>).playPositions;
  delete (project as unknown as Record<string, unknown>).playPositions;
  const positions = (Array.isArray(raw) ? raw : [])
    .filter(isRecord)
    .map((row) => ({ uid: asUid(row.uid), name: asString(row.name).trim() }))
    .filter((row) => row.name !== '');
  if (positions.length === 0) return;

  const byUid = new Set(project.textBoxes.map((row) => row.uid));
  const byName = new Map(project.textBoxes.map((row) => [row.name.trim(), row]));
  for (const position of positions) {
    // 已经有一个同名文本框就用它（比如用户先建好了）
    if (byName.has(position.name) || (position.uid !== '' && byUid.has(position.uid))) continue;
    const row = createDefaultTextBox(position.name, nextTextBoxId(project.textBoxes));
    if (position.uid !== '') row.uid = position.uid;
    project.textBoxes.push(row);
    byUid.add(row.uid);
    byName.set(row.name.trim(), row);
  }
}

/**
 * 表情差分配置：老项目里表情是挂在角色身上的一串名字，
 * 这里把它们收进全局表情表（图片 ID 标识先等于表情名）。
 */
/** 字体模块：读字体族系与字体，老项目里没有族系的字体各自补一个同名族系 */
function readFonts(project: Project): { families: FontFamilyRow[]; fonts: FontRow[] } {
  const rawFamilies: unknown = project.fontFamilies;
  const families = (Array.isArray(rawFamilies) ? rawFamilies : [])
    .filter(isRecord)
    .map((row) => ({ uid: asUid(row.uid), name: asString(row.name).trim() }))
    .filter((row) => row.name !== '');

  const rawFonts: unknown = project.fonts;
  const fonts = (Array.isArray(rawFonts) ? rawFonts : [])
    .filter(isRecord)
    .map((row) => ({
      uid: asUid(row.uid),
      familyUid: asString(row.familyUid).trim(),
      name: asString(row.name).trim(),
      fontName: asString(row.fontName).trim(),
      fileName: asString(row.fileName).trim(),
    }))
    .filter((row) => row.name !== '' && row.fileName !== '');

  const familyByUid = new Map(families.map((row) => [row.uid, row]));
  for (const font of fonts) {
    if (familyByUid.has(font.familyUid)) {
      if (font.fontName === '') font.fontName = 'Regular';
      continue;
    }
    // 老数据：没有族系，按字体自己的显示名称补一个
    let family = families.find((row) => row.name === font.name);
    if (family === undefined) {
      family = { uid: newUid(), name: font.name };
      families.push(family);
      familyByUid.set(family.uid, family);
    }
    font.familyUid = family.uid;
    if (font.fontName === '') font.fontName = 'Regular';
  }

  return { families, fonts };
}

function readExpressions(project: Project): ExpressionRow[] {  const raw: unknown = project.expressions;
  const rows = (Array.isArray(raw) ? raw : [])
    .filter(isRecord)
    .map((row) => ({
      uid: asUid(row.uid),
      name: asString(row.name).trim(),
      id: asString(row.id).trim(),
    }))
    .filter((row) => row.name !== '');

  const names = new Set(rows.map((row) => row.name));
  for (const character of project.characters) {
    if (!Array.isArray(character.expressions)) {
      character.expressions = [];
      continue;
    }
    character.expressions = character.expressions
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item !== '');
    for (const name of character.expressions) {
      if (names.has(name)) continue;
      names.add(name);
      rows.push({ uid: newUid(), name, id: name });
    }
  }
  return rows;
}

/** 角色的文本框：老数据里存的是位置名 / 位置 uid，换成对应文本框的 uid */
function remapCharacterTextBoxes(project: Project): void {
  const boxes = project.textBoxes;
  const byUid = new Set(boxes.map((row) => row.uid));
  const byName = new Map(boxes.map((row) => [row.name.trim(), row]));

  for (const character of project.characters) {
    const value = asString(character.textBoxUid).trim();
    // 空串：指到第一个文本框（和新建角色一样）
    if (value === '') {
      character.textBoxUid = boxes[0]?.uid ?? '';
      continue;
    }
    if (byUid.has(value)) continue;
    const matched = byName.get(value);
    if (matched !== undefined) {
      character.textBoxUid = matched.uid;
      continue;
    }
    // 手改过的、或以前自己起的位置名：补一条同名文本框再指过去
    const row = createDefaultTextBox(value, nextTextBoxId(boxes));
    boxes.push(row);
    byUid.add(row.uid);
    byName.set(row.name.trim(), row);
    character.textBoxUid = row.uid;
  }
}

/**
 * 「剧情|文本框」的对话框参数：原来值来源是写死的两个位置名（屏幕中间 / 屏幕左上），
 * 改成从文本框表里选，并把剧情里已经写下的位置名换成文本框 uid。
 */
function migrateTextBoxCommandParams(project: Project): void {
  const boxes = project.textBoxes;
  if (boxes.length === 0) return;
  const byName = new Map(boxes.map((row) => [row.name.trim(), row]));

  /** 参数定义改来源：值来源改为文本框，写死的候选值清掉 */
  const convertDefs = (defs: CommandDef[]): boolean => {
    let changed = false;
    for (const def of defs) {
      for (const param of def.params) {
        // 只认「候选值里有某个文本框名字」的固定选项参数：
        // 别的固定选项（弹出 / 清空 / 隐藏、运算符之类）跟文本框没关系
        if (param.source !== 'fixed') continue;
        if (!param.options.some((option) => byName.has(option.trim()))) continue;
        param.source = 'textbox';
        param.options = [];
        changed = true;
      }
    }
    return changed;
  };

  /** 指令文本里这个参数的值：位置名 → 文本框 uid（已经是 uid 的不动） */
  const convertText = (text: string, category: '条件' | '指令'): string => {
    const parsed = parseCommandText(text);
    if (parsed === null) return text;
    const def = findCommandDef(project.commands, category, parsed.head, parsed.branch);
    if (def === undefined) return text;
    const values: Record<string, string> = {};
    let changed = false;
    for (const param of parsed.params) {
      const paramDef = def.params.find((item) => item.name.trim() === param.name);
      const box = paramDef?.source === 'textbox' ? byName.get(param.value.trim()) : undefined;
      values[param.name] = box === undefined ? param.value : box.uid;
      if (box !== undefined) changed = true;
    }
    return changed ? buildCommandText(def, values) : text;
  };

  const defsChanged = convertDefs(project.commands);
  if (!defsChanged) return;

  for (const chapter of project.chapters) {
    for (const group of chapter.groups) {
      for (const line of group.lines) {
        if (line.jumpGroupUid === null) line.command = convertText(line.command, '指令');
        line.jumpConditions = line.jumpConditions.map((text) => convertText(text, '条件'));
      }
      for (const option of group.options) {
        option.appearConditions = option.appearConditions.map((text) => convertText(text, '条件'));
        option.enableConditions = option.enableConditions.map((text) => convertText(text, '条件'));
      }
    }
  }
}

/** 武器图标要用「武器图标」这个分类，缺了补上（已经有了就不动，名字/路径可以自己改） */
function ensureWeaponIconCategory(project: Project): void {
  const existing = project.imageCategories.find(
    (row) => row.system === 'weaponIcons' || row.name.trim() === WEAPON_ICON_CATEGORY,
  );
  if (existing !== undefined) {
    existing.system = 'weaponIcons';
    return;
  }
  project.imageCategories.push({
    uid: newUid(),
    name: WEAPON_ICON_CATEGORY,
    path: WEAPON_ICON_ROOT,
    system: 'weaponIcons',
  });
}

/** 物品图标要用「物品图标」这个分类，缺了补上（已经有了就不动，名字/路径可以自己改） */
function ensureItemIconCategory(project: Project): void {
  const existing = project.imageCategories.find(
    (row) => row.system === 'itemIcons' || row.name.trim() === ITEM_ICON_CATEGORY,
  );
  if (existing !== undefined) {
    existing.system = 'itemIcons';
    return;
  }
  project.imageCategories.push({
    uid: newUid(),
    name: ITEM_ICON_CATEGORY,
    path: ITEM_ICON_ROOT,
    system: 'itemIcons',
  });
}

/** 表情图片要用「角色立绘」这个分类，缺了补上（已经有了就不动，名字/路径可以自己改） */
function ensureExpressionImageCategory(project: Project): void {
  const existing = project.imageCategories.find(
    (row) => row.system === 'expressionImages' || row.name.trim() === EXPRESSION_IMAGE_CATEGORY,
  );
  if (existing !== undefined) {
    existing.system = 'expressionImages';
    return;
  }
  project.imageCategories.push({
    uid: newUid(),
    name: EXPRESSION_IMAGE_CATEGORY,
    path: EXPRESSION_IMAGE_ROOT,
    system: 'expressionImages',
  });
}

/* ---------- 指令文本：老格式 → E2 ---------- */

interface LegacyCommand {
  name: string;
  branch: string;
  target: string;
  attribute: string;
  operator: string;
  value: string;
}

/**
 * 解析老格式的指令：主指令[.分支]# 目标对象[.目标属性][运算符 目标结果]
 *
 * 只给迁移用。老格式的三处歧义（uid / ID 里的 `-`、属性前的点）都要小心处理，
 * 这里先按已知 uid 切目标，再用一条「ID 形态 + 运算符」的正则兜住
 * `剧情# Dia_ch01_001-2=1` 这种把 `-` 吃成减号的情况。
 */
function parseLegacyCommand(
  text: string,
  isUid: (value: string) => boolean,
): LegacyCommand | null {
  const head = /^\s*([^.#]+)(?:\.([^#]+))?#\s*(.*?)\s*$/.exec(text);
  if (head === null) return null;

  const name = head[1].trim();
  const branch = (head[2] ?? '').trim();
  const rest = head[3];

  for (let end = rest.length; end > 0; end -= 1) {
    const candidate = rest.slice(0, end);
    if (isUid(candidate)) {
      const tail = legacyTailOf(rest.slice(candidate.length));
      return { name, branch, target: candidate, ...tail };
    }
  }

  const base: LegacyCommand = { name, branch, target: '', attribute: '', operator: '', value: '' };

  // 整体就是一个带尾号的 ID，例如 P_Test_001-1、Task_Test_01
  const plainId = /^([A-Za-z][A-Za-z0-9_]*-\d+)$/.exec(rest);
  if (plainId !== null) return { ...base, target: plainId[1] };

  // ID 后面直接跟运算符：剧情# Dia_ch01_001-2=1 里的 `-` 是 ID 的一部分
  const idWithValue = /^([A-Za-z][A-Za-z0-9_]*-\d+)\s*(>=|<=|==|!=|>|<|\+|-|=)\s*(.*?)$/.exec(rest);
  if (idWithValue !== null) {
    return {
      name,
      branch,
      target: idWithValue[1],
      attribute: '',
      operator: idWithValue[2],
      value: idWithValue[3],
    };
  }

  // 整条只有「运算符 + 数字」：地图.时间# +1、地图.天数# =3
  const operatorOnly = /^(>=|<=|==|!=|>|<|\+|-|=)\s*(.*?)$/.exec(rest);
  if (operatorOnly !== null) {
    return {
      name,
      branch,
      target: '',
      attribute: '',
      operator: operatorOnly[1],
      value: operatorOnly[2],
    };
  }

  const withValue = /^([^.\s]+?)(?:\.([^\s=+\-]+))?\s*(>=|<=|==|!=|>|<|\+|-|=)\s*(.*?)$/.exec(
    rest,
  );
  if (withValue !== null) {
    return {
      name,
      branch,
      target: withValue[1],
      attribute: withValue[2] ?? '',
      operator: withValue[3],
      value: withValue[4],
    };
  }

  const targetOnly = /^([^.\s]+?)(?:\.([^\s=+\-]+))?$/.exec(rest);
  if (targetOnly !== null) {
    return { ...base, target: targetOnly[1], attribute: targetOnly[2] ?? '' };
  }

  return null;
}

/** 目标已经被切掉，剩下的只有「.属性」与「运算符 结果」 */
function legacyTailOf(
  tail: string,
): Pick<LegacyCommand, 'attribute' | 'operator' | 'value'> {
  const withValue = /^(?:\.([^\s=+\-]+))?\s*(>=|<=|==|!=|>|<|\+|-|=)\s*(.*?)$/.exec(tail);
  if (withValue !== null) {
    return { attribute: withValue[1] ?? '', operator: withValue[2], value: withValue[3] };
  }
  const attributeOnly = /^\.([^\s=+\-]+)$/.exec(tail);
  return { attribute: attributeOnly?.[1] ?? '', operator: '', value: '' };
}

interface NewCommandText {
  head: string;
  branch: string;
  params: { name: string; value: string }[];
}

/** 拼回 E2 文本；参数名为空或值为空的那一项不写 */
function joinCommandText(text: NewCommandText): string {
  const rest = text.params
    .filter((param) => param.name.trim() !== '' && param.value.trim() !== '')
    .map((param) => `${param.name.trim()}:${param.value.trim()}`)
    .join(';');
  return `${text.head.trim()}|${text.branch.trim()}|${rest}`;
}

/** 老文本对应到新格式：主指令 / 分支 / 参数（参数名按新默认字典的写法） */
function legacyCommandToText(
  legacy: LegacyCommand,
  category: '条件' | '指令',
): NewCommandText {
  const full = legacy.branch === '' ? legacy.name : `${legacy.name}.${legacy.branch}`;
  const target = legacy.target.trim();
  const attribute = legacy.attribute.trim();
  const operator = legacy.operator.trim();
  const value = legacy.value.trim();
  const params: { name: string; value: string }[] = [];
  const add = (name: string, text: string): void => {
    if (text !== '') params.push({ name, value: text });
  };

  switch (full) {
    case '剧情.演出': {
      add('角色', target);
      if (attribute === '进入' || attribute === '退出') add('立绘位移', attribute);
      else if (attribute === '表情') add('表情', value);
      else if (attribute === '动作') add('动作', value);
      else add(attribute, value);
      return { head: '剧情', branch: '演出', params };
    }
    case '剧情.图片':
      add('图片', target === '移除' ? '' : target);
      return { head: '剧情', branch: '图片', params };
    case '剧情.CG':
      add('CG', target === '移除' ? '' : target);
      return { head: '剧情', branch: 'CG', params };
    case '剧情.播放对话':
      add('对话', target);
      return { head: '剧情', branch: '播放对话', params };
    case '剧情.音效':
      add('音效', target);
      return { head: '剧情', branch: '音效', params };
    case '背包':
      add('物品', target);
      add('运算符', operator);
      add('数量', value);
      return { head: '背包', branch: '', params };
    case '任务.接取':
      add('任务', target);
      return { head: '任务', branch: '接取', params };
    case '任务':
      add('任务', target);
      add('运算符', operator);
      add('结果', value);
      return { head: '任务', branch: '', params };
    case '剧情':
      add('对话', target);
      add('运算符', operator);
      add('结果', value);
      return { head: '剧情', branch: '', params };
    case '特殊':
      if (category === '条件') {
        add('特殊条件', target);
        add('运算符', operator);
        add('结果', value);
        return { head: '特殊', branch: '', params };
      }
      // 特殊指令现在挂在「其他 / 特殊」下面
      add('特殊指令ID', target);
      return { head: '其他', branch: '特殊', params };
    case '地图.进入':
      add('地图', target);
      return { head: '地图', branch: '进入', params };
    case '地图.时间':
      add('运算符', operator);
      add('小时', value);
      return { head: '地图', branch: '时间', params };
    case '地图.天数':
      add('运算符', operator);
      add('天数', value);
      return { head: '地图', branch: '天数', params };
    default: {
      // 字典里没有的老指令：参数原样兜住，条目由 ensureCommandDef 补
      const [head, branch] = splitHead(full);
      const rest = `${target}${attribute === '' ? '' : `.${attribute}`}${operator}${value}`;
      return { head, branch, params: [{ name: '参数1', value: rest }] };
    }
  }
}

/** 字典里没有这条（主指令 + 分支）时补一条，参数按迁移时用到的名字各建一个 */
function ensureCommandDef(
  project: Project,
  category: '条件' | '指令',
  text: NewCommandText,
): void {
  const exists = findCommandDef(project.commands, category, text.head, text.branch);
  if (exists !== undefined) return;
  project.commands.push({
    uid: newUid(),
    category,
    head: text.head,
    branch: text.branch,
    params: text.params.map((param) => ({
      uid: newUid(),
      name: param.name,
      source: 'text' as ParamSource,
      options: [],
      required: true,
      note: '自动迁移出来的参数，请核对值来源',
    })),
    note: '自动迁移出来的指令，请核对参数',
  });
}

/** 把剧情里所有指令 / 条件文本从老格式改写成 E2；已经是新格式的原样保留 */
function migrateCommandTexts(project: Project): void {
  const uids = collectRefUids(project);
  const isUid = (value: string): boolean => uids.has(value);

  const convert = (text: string, category: '条件' | '指令'): string => {
    const trimmed = text.trim();
    if (trimmed === '') return text;
    const parsed = parseCommandText(trimmed);
    if (parsed !== null) {
      // 已经是新格式；只有「特殊指令」换过位置（特殊||特殊指令:X → 其他|特殊|特殊指令ID:X）
      if (category === '指令' && parsed.head === '特殊' && parsed.branch === '') {
        return formatCommandText(
          '其他',
          '特殊',
          parsed.params.map((param) => ({
            name: param.name === '特殊指令' ? '特殊指令ID' : param.name,
            value: param.value,
          })),
        );
      }
      return text;
    }
    const legacy = parseLegacyCommand(trimmed, isUid);
    if (legacy === null) return text;
    const mapped = legacyCommandToText(legacy, category);
    ensureCommandDef(project, category, mapped);
    return joinCommandText(mapped);
  };

  for (const chapter of project.chapters) {
    for (const group of chapter.groups) {
      for (const line of group.lines) {
        if (line.kind === '指令' && line.jumpGroupUid === null) {
          line.command = convert(line.command, '指令');
        }
        line.jumpConditions = line.jumpConditions.map((text) => convert(text, '条件'));
      }
      for (const option of group.options) {
        option.appearConditions = option.appearConditions.map((text) => convert(text, '条件'));
        option.enableConditions = option.enableConditions.map((text) => convert(text, '条件'));
      }
    }
  }
}

/* ---------- 选项的「结果」：换成新段落里的指令行 ---------- */

/** 选项下一段的数字 ID（001、002…） */
function nextGroupId(chapter: Chapter): string {
  let max = 0;
  for (const group of chapter.groups) {
    const n = Number.parseInt(group.id, 10);
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  return String(max + 1).padStart(3, '0');
}

/**
 * 老版本的「选项结果」搬成新段落。
 *
 * 新版本里选项不再带结果：选完要执行一串指令，就让选项跳到那个段落。
 * 所以这里给每个带结果的选项建一个段落（每个结果一条指令行），末尾再用
 * 「跳转到段落」指回它原来要去的段落；选项的跳转改成指向这个新段落。
 */
function migrateOptionResults(project: Project): void {
  for (const chapter of project.chapters) {
    const lineGroup = new Map<string, Group>();
    for (const group of chapter.groups) {
      for (const line of group.lines) lineGroup.set(line.uid, group);
    }

    for (const group of [...chapter.groups]) {
      for (const option of group.options as (StoryOption & { results?: unknown })[]) {
        const raw: unknown = option.results;
        const results = (Array.isArray(raw) ? raw : []).filter(
          (text): text is string => typeof text === 'string' && text.trim() !== '',
        );
        delete option.results;
        if (results.length === 0) continue;

        const id = nextGroupId(chapter);
        const target =
          option.nextId === ''
            ? undefined
            : (lineGroup.get(option.nextId) ??
              (groupUidOfFirstLine(option.nextId) === null
                ? undefined
                : chapter.groups.find((item) => item.uid === groupUidOfFirstLine(option.nextId))));

        const next: Group = {
          uid: newUid(),
          id,
          title: '（选项结果）',
          note: '',
          lines: results.map((text, index) =>
            makeLine('指令', {
              readableId: makeLineId(chapter.id, id, index + 1),
              command: text.trim(),
            }),
          ),
          options: [],
        };
        // 原来的跳转目标还在本章里：末尾补一条「跳转到段落」接回去
        if (target !== undefined) {
          next.lines.push(
            makeLine('指令', {
              readableId: makeLineId(chapter.id, id, results.length + 1),
              jumpGroupUid: target.uid,
            }),
          );
        }
        option.nextId = firstLineRef(next.uid);
        chapter.groups.push(next);
      }
    }
  }
}
