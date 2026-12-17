/**
 * 导出：把项目数据渲染成一个 xlsx，内含三张工作表。
 *
 * 现有 Excel 流程是「策划填表 + 表格公式规整」，其中的公式列由本模块接管：
 *
 *   文本ID   = "TXT_" + 对话ID（只有「对话」行有）
 *   指令     = 「指令」行写自己那一条；「选项」行写它名下所有选项的结果（多条换行隔开）
 *   选项列表 = 「选项」行把它挂着的选项按顺序列出来
 *
 * 对话表没有跳转列：对话按顺序执行，跳转只由选项决定。
 * 因此「下一对话ID」只出现在选项表里。
 *
 * 与旧流程的差异（已确认）：
 *   - 备注列不导出；空行不导出，分组改由「章节 / 段落」结构表达
 *   - 「指令（换行间隔）」「剧情选项（换行间隔）」两列不导出——它们原本只是
 *     给策划填、再由公式算出「指令」「选项列表」的中间产物，软件直接接管
 *   - 文本内容移出对话表，统一进本地化表
 *   - 选项行独立成表，跳转目标随之移入选项表
 *   - 三张表合并进同一个 xlsx，而不是三个 csv 文件
 *   - UI 本地化（TXT_Widget_* 这类界面文案）不单独成表，接在本地化表的
 *     对话 / 选项文本后面一起导出
 */

import ExcelJS from 'exceljs';

import { formatArrayLiteral } from './array-literal';
import {
  ATTRIBUTE_SHEET,
  CHARACTER_SHEET,
  EFFECT_SHEET,
  EVENT_SHEET,
  GAMEPLAY_TAGS_SHEET,
  SKILL_SHEET,
  WEAPON_SHEET,
  buildBattleRows,
} from './battle-export';
import {
  buildCommandText,
  buildPlayDialogueCommand,
  findCommandDef,
  isReferenceSource,
  parseCommandText,
  PLAY_DIALOGUE_BRANCH,
  PLAY_DIALOGUE_HEAD,
} from './command-build';
import { expressionIdOf } from './expression-images';
import { GOODS_HEADER, goodsInteger, goodsMaxGroups, goodsRowHasContent } from './goods';
import { IMAGE_SHEET, buildImageRows } from './image-export';
import { itemIconId } from './item-icons';
import { SPECIAL_COMMAND_SHEET, buildSpecialCommandRows } from './special-commands';
import { SOUND_SHEET, buildSoundRows } from './sound-export';
import {
  aliasNameKeyOf,
  characterNameKeyOf,
  firstLineIdOf,
  groupUidOfFirstLine,
  isContinueTarget,
  itemInfoKeyOf,
  itemNameKeyOf,
  nextReadableId,
  textIdOf,
} from './ids';
import {
  collectAttributeTextEntries,
  collectItemLocaleEntries,
  collectNameEntries,
  collectWeaponLocaleEntries,
} from './localization';
import { characterIdOf, collectRefMaps, textBoxIdOf, type UidToId } from './refs';
import {
  anchorFraction,
  rectToSlot,
  TEXT_BOX_PORTRAIT_MODE_LABELS,
} from './textbox';
import { familyAssetPath, fontRowId, fontRowIdOfDisplayName } from './font';
import type { Character, CommandDef, Group, Line, Project, StoryOption, TextBoxControl } from './types';

export const DIALOGUE_SHEET = '对话';
export const OPTION_SHEET = '选项';
export const LOCALE_SHEET = '本地化';
/** 剧情角色表；战斗那边的「GAS角色」是另一张（见 battle-export.ts） */
export const STORY_CHARACTER_SHEET = '角色';
/** 物品表；物品名称 / 物品详情两列写本地化 key，中文在「物品本地化」页 */
export const ITEM_SHEET = '物品';
/** 商品表：物品模块「商品」子模块，列顺序照 TB-商品.csv */
export const GOODS_SHEET = '商品';
/** 文本框表：一个文本框一行，给 Unreal 那边摆对话框用 */
export const TEXT_BOX_SHEET = '文本框';

export const DIALOGUE_HEADER: readonly string[] = [
  '',
  '文本类型',
  '角色ID',
  '角色显示名称',
  '强制自动播放下一对话',
  '文本ID',
  '选项列表',
  '指令',
  /* 「跳转到段落」行的可用条件（全部满足才跳）；其它行留空 */
  '可用条件列表',
];

export const OPTION_HEADER: readonly string[] = [
  '',
  '选项文本',
  '出现条件列表',
  '可用条件列表',
  '下一对话ID',
];

export const LOCALE_HEADER: readonly string[] = ['', '中文', '英文', '日文'];

/**
 * 角色表（剧情那一张）。
 *
 * 第一列是行名（角色 ID，「默认名称」在本地化表里，所以这一格写的是文本 key）；
 * 「文本框」写文本框表里的文本框 ID（不再是位置名）。
 */
export const STORY_CHARACTER_HEADER: readonly string[] = ['', '文本框', '显示名称', '表情差分列表'];

/** 物品表：行名是物品 ID，物品名称 / 物品详情写本地化 key；列顺序照 TB-Gal-物品.csv */
export const ITEM_HEADER: readonly string[] = [
  '---',
  '物品名称',
  '物品类型',
  '物品图标',
  '物品详情',
  '使用效果',
];

/** 文本框表：行名是文本框 ID，控件属性照 `TB_文本框示例.csv` 写成一列 */
export const TEXT_BOX_HEADER: readonly string[] = [
  '---',
  '文本框名称',
  '层级',
  '控件信息列表',
];

/** 字体表：行名是「族系名-字体命名」，第二列是 UE 里的 Font 资产路径 */
export const FONT_SHEET = '字体';
export const FONT_HEADER: readonly string[] = ['---', '字体族系', '字体命名'];

export interface ExportRowSets {
  dialogue: string[][];
  options: string[][];
  locale: string[][];
  characters: string[][];
}

/** uid → 可读 ID。导出时把内部引用翻译成 Unreal 需要的 ID。 */
function buildIdMap(project: Project): UidToId {
  return collectRefMaps(project).byUid;
}

/**
 * 表情名 → 图片 ID 标识（`ExpressionRow.id`，没填就用表情名）。
 *
 * 导出时表情一律写标识、不写中文显示名：角色表的「表情差分列表」与指令里的
 * `表情:` 参数都靠它翻。表情表里找不到的名字原样保留（老项目 / 手改的文本）。
 */
function buildExpressionIdMap(project: Project): Map<string, string> {
  return new Map(
    project.expressions
      .map((row) => [row.name.trim(), expressionIdOf(row)] as const)
      .filter(([name]) => name !== ''),
  );
}

/** 段落 uid → 段落。选项的「跳转到首句」和「跳转到段落」行都要按它现取第一句 */
function buildGroupMap(project: Project): Map<string, Group> {
  const map = new Map<string, Group>();
  for (const chapter of project.chapters) {
    for (const group of chapter.groups) map.set(group.uid, group);
  }
  return map;
}

type RefFn = (uid: string) => string;

/** 生成各张表的行数据，供导出与测试共用 */
export function buildRows(project: Project): ExportRowSets {
  const idOf = buildIdMap(project);
  const groupOf = buildGroupMap(project);
  const ref: RefFn = (uid) => (uid === '' ? '' : idOf.get(uid) ?? '');

  const dialogue: string[][] = [[...DIALOGUE_HEADER]];
  const options: string[][] = [[...OPTION_HEADER]];
  const locale: string[][] = [[...LOCALE_HEADER]];
  const characters: string[][] = [[...STORY_CHARACTER_HEADER]];
  const characterOf = new Map(project.characters.map((row) => [row.uid, row]));
  const expressionIds = buildExpressionIdMap(project);

  for (const chapter of project.chapters) {
    for (const group of chapter.groups) {
      for (const line of group.lines) {
        pushLine(project, line, ref, groupOf, idOf, expressionIds, characterOf, dialogue, locale);

        // 「选项」行的选项紧随该行输出，与现有本地化表的排列习惯一致
        if (line.kind !== '选项') continue;
        for (const optionUid of line.optionIds) {
          const option = group.options.find((o) => o.uid === optionUid);
          if (option === undefined) continue; // 悬空引用交由校验层报告
          pushOption(
            option,
            line.readableId,
            ref,
            groupOf,
            idOf,
            expressionIds,
            project.commands,
            options,
            locale,
          );
        }
      }
    }
  }

  // 文本框在角色身上存的是 uid，导出时翻回文本框 ID；
  // 手改过的文件里可能找不到，这时留空（校验条会提醒）
  for (const character of project.characters) {
    // 角色 ID 是这张表的行名，也是本地化 key 的一段；没填的行导出也没法命名，跳过
    const id = character.id.trim();
    if (id === '') continue;
    characters.push([
      id,
      textBoxIdOf(project, character.textBoxUid),
      // 显示名跟对话文本一样进本地化表，这一格写默认名称的 key（别名不导出）
      characterNameKeyOf(id),
      // 表情差分写图片 ID 标识（不是中文表情名）
      formatArrayLiteral(
        character.expressions.map((name) => expressionIds.get(name.trim()) ?? name.trim()),
      ),
    ]);
  }

  // UI 本地化接在对话 / 选项的文本后面，排在同一张本地化表里
  for (const row of project.uiTexts) {
    locale.push([row.key, row.text.zh, row.text.en, row.text.ja]);
  }

  // 角色名与别名也进本地化表（中文就是角色表里的默认名称 / 别名文字）
  for (const entry of collectNameEntries(project)) {
    locale.push([entry.key, entry.zh, entry.en, entry.ja]);
  }

  // 物品的名称与描述也进本地化表（中文就是物品表里那两段文字）
  for (const entry of collectItemLocaleEntries(project)) {
    locale.push([entry.key, entry.zh, entry.en, entry.ja]);
  }

  // 武器分组 / 攻击模式 / 插槽的导出名称也是本地化 key（中文就是它们的显示名称）
  for (const entry of collectWeaponLocaleEntries(project)) {
    locale.push([entry.key, entry.zh, entry.en, entry.ja]);
  }

  // 属性表的「显示文本」（key = TXT_Attribute_<属性名>）
  for (const entry of collectAttributeTextEntries(project)) {
    locale.push([entry.key, entry.zh, entry.en, entry.ja]);
  }

  return { dialogue, options, locale, characters };
}

/**
 * 「物品」子表：列顺序照 TB-Gal-物品.csv。
 *
 * 物品名称 / 物品详情写本地化 key（中文在本地化「物品本地化」页里看 / 改）；
 * 物品类型写类型配置的导出名称；物品图标按物品 ID 现算成 PIC_<物品ID>；
 * 使用效果是指令文本列表，按 Unreal 字符串数组字面量写出。
 */
export function buildItemRows(project: Project): string[][] {
  const rows = project.items.filter(
    (row) =>
      row.id.trim() !== '' ||
      row.name.trim() !== '' ||
      (row.description ?? '').trim() !== '' ||
      (row.itemTypeUid ?? '') !== '' ||
      (row.effects ?? []).length > 0,
  );
  const idOf = buildIdMap(project);
  const expressionIds = buildExpressionIdMap(project);
  const itemTypes = new Map(project.itemTypes.map((row) => [row.uid, row]));
  return [
    [...ITEM_HEADER],
    ...rows.map((row) => {
      const id = row.id.trim();
      const description = row.description ?? '';
      const typeName = itemTypes.get(row.itemTypeUid ?? '')?.exportName.trim() ?? '';
      const effects = (row.effects ?? [])
        .filter((text) => text.trim() !== '')
        .map((text) =>
          translateCommand(text, '指令', project.commands, idOf, expressionIds),
        );
      return [
        id,
        id === '' ? row.name : itemNameKeyOf(id),
        typeName,
        itemIconId(id),
        id === '' ? description : itemInfoKeyOf(id),
        formatArrayLiteral(effects),
      ];
    }),
  ];
}

/**
 * 「商品」子表：列顺序照 TB-商品.csv。
 *
 * 商品 ID 写第一列行名；「物品ID」「货币物品ID」导出时查回物品表里的物品 ID（引用存的是 uid）；
 * 每组数量 / 每组价格 / 可购组数写整数。
 */
export function buildGoodsRows(project: Project): string[][] {
  const items = new Map(project.items.map((row) => [row.uid, row]));
  return [
    [...GOODS_HEADER],
    ...project.goods.filter(goodsRowHasContent).map((row) => [
      row.id.trim(),
      items.get(row.itemUid)?.id.trim() ?? '',
      String(goodsInteger(row.groupQuantity)),
      String(goodsInteger(row.groupPrice)),
      String(goodsMaxGroups(row.maxGroups)),
      items.get(row.currencyItemUid)?.id.trim() ?? '',
    ]),
  ];
}

/**
 * 「文本框」子表：一个文本框一行，照 `TB_文本框示例.csv` 的写法。
 *
 * 行名是文本框 ID，第二列名称，第三列层级，第四列是控件列表：
 * `("子控件ID", (控件位置=(插槽锚点=…,插槽位置=…,插槽大小=…,插槽对齐=…),控件类型=<图片|台词|立绘|角色名称>,文本信息=(…),立绘信息=(…),图片信息=(…)))`。
 * 锚点是 16 格锚点归一化，位置 / 大小是 1920×1080 设计稿像素，对齐是 0–1 的比例；
 * 拉伸方向按 UMG 的习惯，位置写左 / 上边距，大小写负数（-右边距 / -下边距）。
 * 文本信息里的「水平排列 / 垂直排列」是整数：0 左对齐 / 上对齐，1 居中，2 右对齐 / 下对齐。
 */
export function buildTextBoxRows(project: Project): string[][] {
  const idOf = buildIdMap(project);
  return [
    [...TEXT_BOX_HEADER],
    ...project.textBoxes.map((row) => [
      row.id,
      row.name,
      String(row.layer),
      `(${row.controls.map((control) => controlTuple(project, control, idOf)).join(',')})`,
    ]),
  ];
}

/** 「字体」子表：一行一条字体，行名 = 族系名-字体命名 */
export function buildFontRows(project: Project): string[][] {
  const familyOf = new Map(project.fontFamilies.map((row) => [row.uid, row]));
  return [
    [...FONT_HEADER],
    ...project.fonts.map((font) => {
      const family = familyOf.get(font.familyUid);
      const familyName = family?.name ?? '';
      // Unreal 里的写法：/Script/Engine.Font'/Game/…/F_族系.F_族系'
      const asset =
        family === undefined ? '' : `/Script/Engine.Font'${familyAssetPath(project, family.name)}'`;
      return [fontRowId(familyName, font.fontName), asset, font.fontName];
    }),
  ];
}

/** 一种控件类型在导出里的名字 */
const CONTROL_TYPE_LABELS = {
  image: '图片',
  text: '台词',
  portrait: '立绘',
  name: '角色名称',
} as const;

/** 出现效果在导出里的名字；图片 / 立绘不参与出现效果，写 None */
const REVEAL_EXPORT_LABELS = {
  instant: '立即',
  fade: '淡入淡出',
  typewriter: '逐字',
} as const;

/** 立绘排列在导出里的名字 */
const PORTRAIT_LAYOUT_EXPORT_LABELS = {
  fill: '控件填充',
  pack: '紧贴并排',
} as const;

/** 水平排列在导出里写成整数：0 左对齐、1 居中、2 右对齐 */
const ALIGN_EXPORT_VALUES = {
  left: 0,
  center: 1,
  right: 2,
} as const;

/** 垂直排列在导出里写成整数：0 上对齐、1 居中、2 下对齐 */
const VERTICAL_ALIGN_EXPORT_VALUES = {
  top: 0,
  middle: 1,
  bottom: 2,
} as const;

/** 一个控件的属性元组 */
function controlTuple(project: Project, control: TextBoxControl, idOf: UidToId): string {
  const { col, row: anchorRow } = control.anchor;
  const stretchX = col === 3;
  const stretchY = anchorRow === 3;
  const anchorMinX = stretchX ? 0 : anchorFraction(col);
  const anchorMaxX = stretchX ? 1 : anchorFraction(col);
  const anchorMinY = stretchY ? 0 : anchorFraction(anchorRow);
  const anchorMaxY = stretchY ? 1 : anchorFraction(anchorRow);

  const slot = rectToSlot(control.rect, control.anchor, control.pivotX, control.pivotY);

  const hasText = control.kind === 'text' || control.kind === 'name';
  // 图片 / 立绘没有文字，数值一律写 0（Unreal 那边照读）
  const number = (value: number): string => fixed6(hasText ? value : 0);
  const textInfo =
    `(允许多行=${control.kind === 'text' && control.multiLine ? 'True' : 'False'},` +
    `字体样式ID="${hasText ? fontRowIdOfDisplayName(project, control.fontFamily) : ''}",` +
    `字体大小=${number(control.fontSize)},` +
    `字体颜色=${hasText ? colorLiteral(control.color) : EMPTY_COLOR},` +
    `行距=${number(control.lineHeight)},` +
    `水平排列=${hasText ? ALIGN_EXPORT_VALUES[control.align] : 0},` +
    `垂直排列=${hasText ? VERTICAL_ALIGN_EXPORT_VALUES[control.verticalAlign] : 0},` +
    `出现效果=${hasText && control.kind === 'text' ? REVEAL_EXPORT_LABELS[control.reveal] : control.kind === 'name' ? '立即' : 'None'},` +
    `速度=${number(control.typeSpeed)},` +
    `标点停顿=${number(control.punctuationPause)},` +
    `淡入时长=${number(control.fadeIn)},` +
    `淡出时长=${number(control.fadeOut)})`;

  const portraitInfo =
    control.kind === 'portrait'
      ? `(显示方式=${TEXT_BOX_PORTRAIT_MODE_LABELS[control.portraitMode]},排列方式=${PORTRAIT_LAYOUT_EXPORT_LABELS[control.portraitLayout]})`
      : '(显示方式=None,排列方式=None)';

  const imageInfo = `(背景图片ID="${control.kind === 'image' && control.imageUid !== '' ? idOf.get(control.imageUid) ?? '' : ''}")`;

  return (
    `("${control.subId.replace(/"/g, '')}", (控件位置=(` +
    `插槽锚点=(Minimum=(X=${fixed6(anchorMinX)},Y=${fixed6(anchorMinY)}),Maximum=(X=${fixed6(anchorMaxX)},Y=${fixed6(anchorMaxY)})),` +
    `插槽位置=(X=${fixed6(slot.posX)},Y=${fixed6(slot.posY)}),` +
    `插槽大小=(X=${fixed6(slot.sizeX)},Y=${fixed6(slot.sizeY)}),` +
    `插槽对齐=(X=${fixed6(control.pivotX)},Y=${fixed6(control.pivotY)})),` +
    `控件类型=${CONTROL_TYPE_LABELS[control.kind]},` +
    `文本信息=${textInfo},` +
    `立绘信息=${portraitInfo},` +
    `图片信息=${imageInfo}))`
  );
}

/** 图片 / 立绘没有文字，颜色与各项数值一律写 0（Unreal 那边照读） */
const EMPTY_COLOR = `(R=${fixed6(0)},G=${fixed6(0)},B=${fixed6(0)},A=${fixed6(0)})`;

/** `#RRGGBB` → Unreal 的 `(R=…,G=…,B=…,A=…)`（0–1，6 位小数） */
function colorLiteral(hex: string): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  const r = match === null ? 0 : Number.parseInt(match[1], 16) / 255;
  const g = match === null ? 0 : Number.parseInt(match[2], 16) / 255;
  const b = match === null ? 0 : Number.parseInt(match[3], 16) / 255;
  return `(R=${fixed6(r)},G=${fixed6(g)},B=${fixed6(b)},A=${fixed6(1)})`;
}

/** Unreal 那边按 6 位小数读槽位数值 */
function fixed6(value: number): string {
  return value.toFixed(6);
}

/**
 * 对话行「角色显示名称」那一格写什么。
 *
 * 选的是角色的默认名称 → `TXT_<角色ID>_DefaultName`；选的是别名 N →
 * `TXT_<角色ID>_OtherName-N`。两者都在本地化表里，中文不直接进这一列。
 * 没选角色、或选中的别名已经不在角色表里时留空（由校验条报出来）。
 */
function displayNameKeyOfLine(
  line: Line,
  characterOf: Map<string, Character>,
): string {
  if (line.kind !== '对话') return '';
  const character = characterOf.get(line.characterUid);
  if (character === undefined || character.id.trim() === '') return '';

  const ref = line.displayAliasUid.trim();
  if (ref === '') return characterNameKeyOf(character.id.trim());

  const index = character.aliases.findIndex((alias) => alias.uid === ref);
  return index < 0 ? '' : aliasNameKeyOf(character.id.trim(), index);
}

/**
 * 把一段指令文本里「指向各张表的参数」从 uid 翻成可读 ID。
 *
 * 翻译哪些参数由字典决定（值来源是表引用的才翻），所以不再靠 `#` 后面做字符串手术。
 */
function translateCommand(
  text: string,
  category: '条件' | '指令',
  commands: readonly CommandDef[],
  idOf: Map<string, string>,
  expressionIds: Map<string, string>,
): string {
  const parsed = parseCommandText(text);
  if (parsed === null) return text;
  const def = findCommandDef(commands, category, parsed.head, parsed.branch);
  if (def === undefined) return text;

  const values: Record<string, string> = {};
  for (const param of parsed.params) {
    const paramDef = def.params.find((item) => item.name.trim() === param.name);
    const source = paramDef?.source;
    if (source !== undefined && isReferenceSource(source)) {
      values[param.name] = idOf.get(param.value) ?? param.value;
    } else if (source === 'expression') {
      // 表情参数写图片 ID 标识，不写中文表情名
      values[param.name] = expressionIds.get(param.value) ?? param.value;
    } else {
      values[param.name] = param.value;
    }
  }
  return buildCommandText(def, values);
}

function pushLine(
  project: Project,
  line: Line,
  ref: RefFn,
  groupOf: Map<string, Group>,
  idOf: Map<string, string>,
  expressionIds: Map<string, string>,
  characterOf: Map<string, Character>,
  dialogue: string[][],
  locale: string[][],
): void {
  const isDialogue = line.kind === '对话';
  const translate = (text: string, category: '条件' | '指令'): string =>
    translateCommand(text, category, project.commands, idOf, expressionIds);

  dialogue.push([
    line.readableId,
    line.kind,
    // 角色那一格存的是角色 uid，这里翻回角色 ID；找不到对应行就原样写出
    isDialogue ? characterIdOf(project, line.characterUid) : '',
    // 显示名那一格写文本 key（默认名称 / 别名），中文在本地化表里
    displayNameKeyOfLine(line, characterOf),
    isDialogue && line.autoAdvance ? 'True' : '',
    isDialogue ? textIdOf(line.readableId) : '',
    formatArrayLiteral(line.kind === '选项' ? line.optionIds.map(ref).filter((id) => id !== '') : []),
    // 指令列是普通文本（跟 文本ID / 角色ID 一个写法），不是数组字面量
    commandsOf(line, project.commands, groupOf)
      .map((text) => translate(text, '指令'))
      .join('\n'),
    // 可用条件只有「跳转到段落」行有：全部满足才跳
    formatArrayLiteral(
      line.kind === '指令' && line.jumpGroupUid !== null
        ? line.jumpConditions.map((text) => translate(text, '条件'))
        : [],
    ),
  ]);

  // 只有「对话」行有文本，其余两种类型不进本地化表
  if (isDialogue) {
    locale.push([textIdOf(line.readableId), line.text.zh, line.text.en, line.text.ja]);
  }
}

/**
 * 一行要写进「指令」列的内容。
 *
 *   「指令」行     - 就是它自己那一条；「跳转到段落」行则是现拼出来的那一条
 *   「选项」/「对话」行 - 空（选项的结果已经下线，选完要执行指令就让选项跳到那个段落）
 */
function commandsOf(
  line: Line,
  commands: readonly CommandDef[],
  groupOf: Map<string, Group>,
): string[] {
  if (line.kind !== '指令') return [];
  // 「跳转到段落」：指令内容按所选段落当时的第一句现拼，段落重排后自动跟着走
  if (line.jumpGroupUid !== null) {
    const firstId = firstLineIdOfGroup(groupOf, line.jumpGroupUid);
    if (firstId === '') return [];
    const def = findCommandDef(commands, '指令', PLAY_DIALOGUE_HEAD, PLAY_DIALOGUE_BRANCH);
    const paramName = def?.params[0]?.name ?? '对话';
    return [buildPlayDialogueCommand(firstId, paramName)];
  }
  const command = line.command.trim();
  return command === '' ? [] : [command];
}

/** 某个段落的第一句对话 ID；段落不存在或还是空段落时返回空串 */
function firstLineIdOfGroup(groupOf: Map<string, Group>, groupUid: string): string {
  const group = groupOf.get(groupUid);
  return group === undefined ? '' : firstLineIdOf(group);
}

function pushOption(
  option: StoryOption,
  /** 挂着这个选项的那一行的可读 ID：选「继续对话」时按它算下一句 */
  ownerLineId: string,
  ref: RefFn,
  groupOf: Map<string, Group>,
  idOf: Map<string, string>,
  expressionIds: Map<string, string>,
  commands: readonly CommandDef[],
  options: string[][],
  locale: string[][],
): void {
  const translate = (text: string): string =>
    translateCommand(text, '条件', commands, idOf, expressionIds);

  options.push([
    option.readableId,
    textIdOf(option.readableId),
    // 条件是指令文本，原样写出；指向各表的参数把 uid 翻成可读 ID
    formatArrayLiteral(option.appearConditions.map(translate)),
    formatArrayLiteral(option.enableConditions.map(translate)),
    // 「继续对话」现算成「选项所在那一行的 ID 尾号 +1」；
    // 「跳转到首句对话」记的是段落，这里现取该段落当时的第一句
    isContinueTarget(option.nextId)
      ? nextReadableId(ownerLineId)
      : resolveNext(option.nextId, ref, groupOf),
  ]);

  locale.push([textIdOf(option.readableId), option.text.zh, option.text.en, option.text.ja]);
}

/** 选项的「下一对话ID」：普通跳转按 uid 翻译，跳到首句的按段落现取 */
function resolveNext(value: string, ref: RefFn, groupOf: Map<string, Group>): string {
  const groupUid = groupUidOfFirstLine(value);
  if (groupUid === null) return ref(value);
  return firstLineIdOfGroup(groupOf, groupUid);
}

/** 东亚宽字符按两个半角宽度估算，用于设置列宽 */
function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += /[\u1100-\u115f\u2e80-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(ch)
      ? 2
      : 1;
  }
  return width;
}

function addSheet(workbook: ExcelJS.Workbook, name: string, rows: string[][]): void {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  for (const row of rows) sheet.addRow(row);

  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FF3A4252' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF1F7' } };
  header.alignment = { vertical: 'middle' };
  header.height = 20;

  const columnCount = rows[0]?.length ?? 0;
  for (let column = 1; column <= columnCount; column += 1) {
    let widest = 8;
    for (const row of rows) {
      const cell = row[column - 1];
      if (cell === undefined) continue;
      for (const part of cell.split('\n')) {
        widest = Math.max(widest, displayWidth(part));
      }
    }
    sheet.getColumn(column).width = Math.min(widest + 2, 56);
  }

  // 数据区一律按文本写，避免 Excel 把 ID 或条件误判成数字/公式
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.numFmt = '@';
    });
  });
}

/** 一张要写进 xlsx 的子表 */
export interface ExportedSheet {
  name: string;
  rows: string[][];
}

/**
 * 全部子表的内容与顺序。
 *
 * 导出与界面上的「导出预览」都走这一处：预览里看到的就是导出去的东西，
 * 两边不会各写一份、也不会顺序对不上。
 */
export function buildAllSheets(project: Project): ExportedSheet[] {
  const story = buildRows(project);
  const battle = buildBattleRows(project);

  return [
    // 剧情表
    { name: DIALOGUE_SHEET, rows: story.dialogue },
    { name: OPTION_SHEET, rows: story.options },
    { name: LOCALE_SHEET, rows: story.locale },
    { name: STORY_CHARACTER_SHEET, rows: story.characters },
    { name: SPECIAL_COMMAND_SHEET, rows: buildSpecialCommandRows(project) },
    { name: IMAGE_SHEET, rows: buildImageRows(project) },
    { name: SOUND_SHEET, rows: buildSoundRows(project) },
    { name: ITEM_SHEET, rows: buildItemRows(project) },
    { name: GOODS_SHEET, rows: buildGoodsRows(project) },
    { name: TEXT_BOX_SHEET, rows: buildTextBoxRows(project) },
    { name: FONT_SHEET, rows: buildFontRows(project) },
    // 战斗模块（GAS）七张表
    { name: GAMEPLAY_TAGS_SHEET, rows: battle.gameplayTags },
    { name: ATTRIBUTE_SHEET, rows: battle.attributes },
    { name: EFFECT_SHEET, rows: battle.effects },
    { name: SKILL_SHEET, rows: battle.skills },
    { name: EVENT_SHEET, rows: battle.events },
    { name: CHARACTER_SHEET, rows: battle.characters },
    { name: WEAPON_SHEET, rows: battle.weapons },
  ];
}

/** 生成 xlsx 二进制内容 */
export async function exportWorkbook(project: Project): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StoryMaker';
  workbook.created = new Date();

  for (const sheet of buildAllSheets(project)) {
    addSheet(workbook, sheet.name, sheet.rows);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return buffer as ArrayBuffer;
}

/** 供界面显示的行数统计 */
export function countLines(project: Project): { lines: number; options: number } {
  let lines = 0;
  let options = 0;
  for (const chapter of project.chapters) {
    for (const group of chapter.groups) {
      lines += group.lines.length;
      options += group.options.length;
    }
  }
  return { lines, options };
}
