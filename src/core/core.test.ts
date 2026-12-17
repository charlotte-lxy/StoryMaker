import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import { createEmptyBattle } from './battle';

import { buildSpecialCommand } from './command-build';
import { escapeCsvField, parseCsv, toCsv, withBom, withoutBom } from './csv';
import { formatArrayLiteral, parseArrayLiteral } from './array-literal';
import {
  CONTINUE_TARGET,
  firstLineRef,
  makeLineId,
  makeOptionId,
  nextReadableId,
  renumberGroup,
  textIdOf,
} from './ids';
import {
  DIALOGUE_HEADER,
  buildFontRows,
  buildItemRows,
  buildRows,
  buildTextBoxRows,
  countLines,
  exportWorkbook,
  type ExportRowSets,
} from './export';
import { createDefaultTextBox, createPortraitControl } from './textbox';
import type {
  CommandDef,
  CommandParamDef,
  Group,
  Line,
  ParamSource,
  Project,
  StoryOption,
} from './types';

/** 造一个参数字典项 */
function paramDef(name: string, source: ParamSource, options: string[] = []): CommandParamDef {
  return { uid: `${name}-${source}`, name, source, options, required: true, note: '' };
}

/** 造一条指令字典项 */
function commandDef(
  category: '条件' | '指令',
  head: string,
  branch: string,
  params: CommandParamDef[],
): CommandDef {
  return { uid: `${category}-${head}-${branch}`, category, head, branch, params, note: '' };
}

function makeLine(uid: string, readableId: string, over: Partial<Line> = {}): Line {
  return {
    uid,
    readableId,
    kind: '对话',
    characterUid: '',
    displayAliasUid: '',
    text: { zh: '', en: '', ja: '' },
    autoAdvance: false,
    jumpGroupUid: null,
    jumpConditions: [],
    command: '',
    specialContent: null,
    optionIds: [],
    note: '',
    ...over,
  };
}

function makeOption(uid: string, readableId: string, over: Partial<StoryOption> = {}): StoryOption {
  return {
    uid,
    readableId,
    text: { zh: '', en: '', ja: '' },
    nextId: '',
    appearConditions: [],
    enableConditions: [],
    ...over,
  };
}

describe('CSV 序列化', () => {
  it('只在必要时加引号', () => {
    expect(escapeCsvField('普通文本')).toBe('普通文本');
    expect(escapeCsvField('')).toBe('');
    expect(escapeCsvField('含,逗号')).toBe('"含,逗号"');
  });

  it('复现样例中的嵌套引号转义', () => {
    // 样例原文： ("剧情.特殊# SP_ch01_001")
    // 在 CSV 中写成： "(""剧情.特殊# SP_ch01_001"")"
    expect(escapeCsvField('("剧情.特殊# SP_ch01_001")')).toBe(
      '"(""剧情.特殊# SP_ch01_001"")"',
    );
  });

  it('多行字段被引号包裹', () => {
    const commands = '剧情.人物# CHA_Q版伊芙.进入 = 1\n剧情.人物# CHA_Q版伊芙.差分 = 挥手';
    expect(escapeCsvField(commands)).toBe(`"${commands}"`);
  });

  it('往返解析一致', () => {
    const rows = [
      ['a', 'b,c', '含"引号"', '多\n行'],
      ['', 'x', '', ''],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('BOM 可加可去', () => {
    expect(withBom('abc')).toBe('\uFEFFabc');
    expect(withoutBom('\uFEFFabc')).toBe('abc');
  });
});

describe('数组字面量', () => {
  it('复现样例：单条指令', () => {
    expect(formatArrayLiteral(['剧情.特殊# SP_ch01_001'])).toBe('("剧情.特殊# SP_ch01_001")');
  });

  it('复现样例：同一行的两条指令', () => {
    // 样例 Dia_ch01_001-16 的「指令列表」列原文
    expect(
      formatArrayLiteral([
        '剧情.人物# CHA_Q版伊芙.进入 = 1',
        '剧情.人物# CHA_Q版伊芙.差分 = 挥手',
      ]),
    ).toBe(
      '("剧情.人物# CHA_Q版伊芙.进入 = 1","剧情.人物# CHA_Q版伊芙.差分 = 挥手")',
    );
  });

  it('复现样例：两个选项', () => {
    expect(formatArrayLiteral(['Dia_ch01_001-16A', 'Dia_ch01_001-16B'])).toBe(
      '("Dia_ch01_001-16A","Dia_ch01_001-16B")',
    );
  });

  it('空列表输出空串，而不是 ()', () => {
    // 样例中「指令」列为空的行，其「指令列表」列也是空的
    expect(formatArrayLiteral([])).toBe('');
  });

  it('往返解析一致', () => {
    expect(parseArrayLiteral('("a","b")')).toEqual(['a', 'b']);
    expect(parseArrayLiteral('')).toEqual([]);
    expect(parseArrayLiteral('()')).toEqual([]);
  });
});

describe('ID 生成', () => {
  it('生成样例形式的 ID', () => {
    expect(makeLineId('ch01', '001', 1)).toBe('Dia_ch01_001-1');
    expect(makeLineId('ch01', '001', 16)).toBe('Dia_ch01_001-16');
    expect(makeOptionId('Dia_ch01_001-16', 0)).toBe('Dia_ch01_001-16A');
    expect(makeOptionId('Dia_ch01_001-16', 1)).toBe('Dia_ch01_001-16B');
    expect(makeOptionId('Dia_ch01_001-16', 26)).toBe('Dia_ch01_001-16AA');
    expect(textIdOf('Dia_ch01_001-1')).toBe('TXT_Dia_ch01_001-1');
  });
});

describe('重排 ID', () => {
  function makeGroup(): Group {
    const line1 = makeLine('u1', 'Dia_ch01_001-1');
    // 「选项」行挂着两个选项
    const line2 = makeLine('u2', 'Dia_ch01_001-2', {
      kind: '选项',
      optionIds: ['o-a', 'o-b'],
    });
    const line3 = makeLine('u3', 'Dia_ch01_001-3');
    return {
      uid: 'g1',
      id: '001',
      title: '序章',
      note: '',
      lines: [line1, line2, line3],
      options: [
        makeOption('o-a', 'Dia_ch01_001-2A', { nextId: 'u3' }),
        makeOption('o-b', 'Dia_ch01_001-2B', { nextId: 'u3' }),
      ],
    };
  }

  it('在开头插入一行后，后续 ID 位移但引用不断', () => {
    const group = makeGroup();
    group.lines.unshift(makeLine('u0', 'Dia_ch01_001-999'));

    const changes = renumberGroup(group, 'ch01');

    expect(group.lines.map((l) => l.readableId)).toEqual([
      'Dia_ch01_001-1',
      'Dia_ch01_001-2',
      'Dia_ch01_001-3',
      'Dia_ch01_001-4',
    ]);
    // 选项跟随宿主行的序号
    expect(group.options.map((o) => o.readableId)).toEqual([
      'Dia_ch01_001-3A',
      'Dia_ch01_001-3B',
    ]);
    // 引用走 uid，因此选项的跳转仍然指向原来那一行（现在是第 4 行）
    const optionA = group.options[0];
    expect(optionA.nextId).toBe('u3');
    const target = group.lines.find((l) => l.uid === optionA.nextId);
    expect(target?.readableId).toBe('Dia_ch01_001-4');
    // 对照表可用于同步本地化表
    expect(changes).toContainEqual({
      uid: 'u2',
      oldId: 'Dia_ch01_001-2',
      newId: 'Dia_ch01_001-3',
    });
  });

  it('无变化时不产生对照项', () => {
    const group = makeGroup();
    expect(renumberGroup(group, 'ch01')).toEqual([]);
  });
});

describe('导出：跳到首句与跳到段落', () => {
  /** 段落 001：一句台词 + 一个「选项」行 + 一条「跳转到段落」；段落 002 是目标 */
  function makeJumpProject(): Project {
    const talk = makeLine('u1', 'Dia_ch01_001-1', { text: { zh: '开场', en: '', ja: '' } });
    const chose = makeLine('u2', 'Dia_ch01_001-2', { kind: '选项', optionIds: ['o-a'] });
    const jump = makeLine('u3', 'Dia_ch01_001-3', { kind: '指令', jumpGroupUid: 'g2' });
    // 选项的跳转目标记的是"段落 002 的第一句"，不是具体某一行
    const optA = makeOption('o-a', 'Dia_ch01_001-2A', { nextId: firstLineRef('g2') });

    return {
      version: 1,
      textBoxes: [],
      fontFamilies: [],
      fontFolder: '',
      fonts: [],
      expressions: [],
      name: '跳转测试',
      characters: [],
      sounds: [],
      commands: [
        commandDef('指令', '剧情', '播放对话', [paramDef('对话', 'line')]),
        commandDef('条件', '背包', '', [
          paramDef('物品', 'item'),
          paramDef('运算符', 'fixed', ['>=', '<=', '==', '>', '<']),
          paramDef('数量', 'number'),
        ]),
        commandDef('条件', '任务', '', [
          paramDef('任务', 'quest'),
          paramDef('运算符', 'fixed', ['=']),
          paramDef('结果', 'number'),
        ]),
        commandDef('条件', '剧情', '', [
          paramDef('对话', 'line'),
          paramDef('运算符', 'fixed', ['=']),
          paramDef('结果', 'number'),
        ]),
      ],
      items: [],
      itemTypes: [],
      goods: [],
      quests: [],
      images: [],
      imageCategories: [],
      soundCategories: [],
      variables: [],
      uiTexts: [],
      battle: createEmptyBattle(),
      specialCommandClassPrefix: '',
      exportSettings: [],
      chapters: [
        {
          uid: 'c1',
          id: 'ch01',
          title: '序章',
          groups: [
            { uid: 'g1', id: '001', title: '开场', note: '', lines: [talk, chose, jump], options: [optA] },
            {
              uid: 'g2',
              id: '002',
              title: '码头',
              note: '',
              lines: [
                makeLine('u4', 'Dia_ch01_002-1', { text: { zh: 'A', en: '', ja: '' } }),
                makeLine('u5', 'Dia_ch01_002-2', { text: { zh: 'B', en: '', ja: '' } }),
              ],
              options: [],
            },
          ],
        },
      ],
    };
  }

  const optionRow = (project: Project): string[] => {
    const row = buildRows(project).options.slice(1).find((item) => item[0] === 'Dia_ch01_001-2A');
    if (row === undefined) throw new Error('选项表里没有这一条');
    return row;
  };

  it('选项选了「跳转到首句对话」：导出的下一对话ID 是目标段落当时的第一句', () => {
    expect(optionRow(makeJumpProject())[4]).toBe('Dia_ch01_002-1');
  });

  it('选项选了「继续对话」：下一对话ID 是选项所在那一行的 ID 尾号 +1', () => {
    const project = makeJumpProject();
    project.chapters[0].groups[0].options[0].nextId = CONTINUE_TARGET;

    // 选项所在行是 Dia_ch01_001-2 → 下一句 Dia_ch01_001-3
    expect(optionRow(project)[4]).toBe('Dia_ch01_001-3');
  });

  it('「继续对话」不跟具体某一句绑死：段落里插行重排之后跟着新的尾号走', () => {
    const project = makeJumpProject();
    const group = project.chapters[0].groups[0];
    group.options[0].nextId = CONTINUE_TARGET;
    group.lines.unshift(makeLine('u0', 'Dia_ch01_001-9', { text: { zh: '插在最前面', en: '', ja: '' } }));
    renumberGroup(group, 'ch01');

    // 选项行现在是 Dia_ch01_001-3 → 下一句 Dia_ch01_001-4
    const rows = buildRows(project).options.slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0][4]).toBe('Dia_ch01_001-4');
  });

  it('选项选「对话结束」（空串）：下一对话ID 留空', () => {
    const project = makeJumpProject();
    project.chapters[0].groups[0].options[0].nextId = '';
    expect(optionRow(project)[4]).toBe('');
  });

  it('可读 ID 尾号 +1：Dia_ch01_001-2 → Dia_ch01_001-3，尾号不是数字就留空', () => {
    expect(nextReadableId('Dia_ch01_001-2')).toBe('Dia_ch01_001-3');
    expect(nextReadableId('Dia_ch01_001-9')).toBe('Dia_ch01_001-10');
    // 选项 ID 的尾巴是字母，算不出来
    expect(nextReadableId('Dia_ch01_001-2A')).toBe('');
    expect(nextReadableId('')).toBe('');
  });

  it('目标段落里插了一行之后，不用改选项，导出的首句跟着变', () => {
    const project = makeJumpProject();
    const group = project.chapters[0].groups[1];
    // 和界面上插入一行一样：插进去再重排
    group.lines.unshift(makeLine('u6', 'Dia_ch01_002-3', { text: { zh: '新插的第一句', en: '', ja: '' } }));
    renumberGroup(group, 'ch01');

    expect(optionRow(project)[4]).toBe('Dia_ch01_002-1');
    expect(project.chapters[0].groups[1].lines[0].uid).toBe('u6');
  });

  it('「跳转到段落」行导出成「剧情|播放对话|对话:该段落第一句的对话ID」', () => {
    const rows = buildRows(makeJumpProject());
    const row = rows.dialogue.slice(1).find((item) => item[0] === 'Dia_ch01_001-3');
    expect(row?.[1]).toBe('指令'); // 文本类型还是「指令」
    expect(row?.[7]).toBe('剧情|播放对话|对话:Dia_ch01_002-1');
  });

  it('「跳转到段落」的可用条件写进新增的「可用条件列表」列，其它行留空', () => {
    const project = makeJumpProject();
    project.chapters[0].groups[0].lines[2].jumpConditions = [
      '背包||物品:Item_Coin;运算符:>=;数量:10',
      '任务||任务:Task_Test_01;运算符:=;结果:1',
    ];
    const rows = buildRows(project);
    const header = rows.dialogue[0];
    expect(header[header.length - 1]).toBe('可用条件列表');

    const jumpRow = rows.dialogue.slice(1).find((item) => item[0] === 'Dia_ch01_001-3');
    expect(jumpRow?.[8]).toBe(
      '("背包||物品:Item_Coin;运算符:>=;数量:10","任务||任务:Task_Test_01;运算符:=;结果:1")',
    );
    // 指令内容照旧只有那条跳转指令，条件不混进去
    expect(jumpRow?.[7]).toBe('剧情|播放对话|对话:Dia_ch01_002-1');

    // 其它行（对话 / 选项）这一列是空的
    for (const id of ['Dia_ch01_001-1', 'Dia_ch01_001-2', 'Dia_ch01_002-1']) {
      expect(rows.dialogue.slice(1).find((item) => item[0] === id)?.[8]).toBe('');
    }
  });

  it('可用条件里指向对话行的目标同样翻成对话 ID', () => {
    const project = makeJumpProject();
    project.chapters[0].groups[0].lines[2].jumpConditions = ['剧情||对话:u1;运算符:=;结果:1'];
    const rows = buildRows(project);
    const jumpRow = rows.dialogue.slice(1).find((item) => item[0] === 'Dia_ch01_001-3');
    expect(jumpRow?.[8]).toBe('("剧情||对话:Dia_ch01_001-1;运算符:=;结果:1")');
  });

  it('还没选段落、或指到的段落不在了：这一格留空，不写半截指令', () => {
    const unset = makeJumpProject();
    unset.chapters[0].groups[0].lines[2].jumpGroupUid = '';
    expect(
      buildRows(unset).dialogue.slice(1).find((item) => item[0] === 'Dia_ch01_001-3')?.[7],
    ).toBe('');

    const lost = makeJumpProject();
    lost.chapters[0].groups[0].lines[2].jumpGroupUid = '已经删掉的段落';
    expect(
      buildRows(lost).dialogue.slice(1).find((item) => item[0] === 'Dia_ch01_001-3')?.[7],
    ).toBe('');
  });
});

describe('导出：指令里指向对话行的目标翻译成对话 ID', () => {
  /** 一条真正的 uid：uid 里带 `-` */
  const LINE_UID = '8f3c1b2a-1234-4abc-9def-0123456789ab';
  /** 段落 001：一条指向对话行的指令 + 一个选项行；段落 002 是被指向的那一句 */
  function makeProject(): Project {
    return {
      version: 1,
      textBoxes: [],
      fontFamilies: [],
      fontFolder: '',
      fonts: [],
      expressions: [],
      name: '指令目标翻译',
      characters: [],
      sounds: [],
      commands: [
        commandDef('指令', '剧情', '播放对话', [paramDef('对话', 'line')]),
        commandDef('指令', '背包', '', [
          paramDef('物品', 'item'),
          paramDef('运算符', 'fixed', ['+', '-', '=']),
          paramDef('数量', 'number'),
        ]),
        commandDef('条件', '剧情', '', [
          paramDef('对话', 'line'),
          paramDef('运算符', 'fixed', ['=']),
          paramDef('结果', 'number'),
        ]),
        commandDef('条件', '背包', '', [
          paramDef('物品', 'item'),
          paramDef('运算符', 'fixed', ['>=', '<=', '==', '>', '<']),
          paramDef('数量', 'number'),
        ]),
      ],
      items: [],
      itemTypes: [],
      goods: [],
      quests: [],
      images: [],
      imageCategories: [],
      soundCategories: [],
      variables: [],
      uiTexts: [],
      battle: createEmptyBattle(),
      specialCommandClassPrefix: '',
      exportSettings: [],
      chapters: [
        {
          uid: 'c1',
          id: 'ch01',
          title: '序章',
          groups: [
            {
              uid: 'g1',
              id: '001',
              title: '开场',
              note: '',
              lines: [
                makeLine('u1', 'Dia_ch01_001-1', {
                  kind: '指令',
                  command: `剧情|播放对话|对话:${LINE_UID}`,
                }),
                // 手写进去了一个物品 ID（不是 uid）：导出原样保留
                makeLine('u2', 'Dia_ch01_001-2', {
                  kind: '指令',
                  command: '背包||物品:Item_Coin;运算符:=;数量:10',
                }),
                makeLine('u3', 'Dia_ch01_001-3', { kind: '选项', optionIds: ['o-a'] }),
              ],
              options: [
                makeOption('o-a', 'Dia_ch01_001-3A', {
                  nextId: LINE_UID,
                  appearConditions: [`剧情||对话:${LINE_UID};运算符:=;结果:1`],
                  enableConditions: ['背包||物品:Item_Coin;运算符:>=;数量:10'],
                }),
              ],
            },
            {
              uid: 'g2',
              id: '002',
              title: '码头',
              note: '',
              lines: [
                makeLine(LINE_UID, 'Dia_ch01_002-1', { text: { zh: '码头', en: '', ja: '' } }),
              ],
              options: [],
            },
          ],
        },
      ],
    };
  }

  const commandCell = (rows: ExportRowSets, id: string): string =>
    rows.dialogue.slice(1).find((row) => row[0] === id)?.[7] ?? '';

  it('指向对话行的参数从 uid 翻成对话 ID（uid 里的 - 不会再被误解）', () => {
    expect(commandCell(buildRows(makeProject()), 'Dia_ch01_001-1')).toBe(
      '剧情|播放对话|对话:Dia_ch01_002-1',
    );
  });

  it('选项的条件里指向对话行的目标同样翻成对话 ID', () => {
    const row = buildRows(makeProject()).options.slice(1).find((item) => item[0] === 'Dia_ch01_001-3A');
    expect(row?.[2]).toBe(`("剧情||对话:Dia_ch01_002-1;运算符:=;结果:1")`);
    // 不是对话行的目标不动：物品 ID 原样保留
    expect(row?.[3]).toBe('("背包||物品:Item_Coin;运算符:>=;数量:10")');
  });

  it('没有 uid 的手写指令原样输出，一个字符都不改', () => {
    expect(commandCell(buildRows(makeProject()), 'Dia_ch01_001-2')).toBe(
      '背包||物品:Item_Coin;运算符:=;数量:10',
    );
  });

  it('引用已经被删掉时（uid 对不上了）保持原样，不把文本改坏', () => {
    const project = makeProject();
    project.chapters[0].groups[0].lines[0].command = '剧情|播放对话|对话:某个不存在的-uid-0000';
    expect(commandCell(buildRows(project), 'Dia_ch01_001-1')).toBe(
      '剧情|播放对话|对话:某个不存在的-uid-0000',
    );
  });
});

describe('导出：特殊演出效果', () => {
  /** 一条「特殊演出效果」行：指令是现拼的「其他|特殊|特殊指令ID:名称」，「指令内容」只给自己看 */
  function makeProject(): Project {
    return {
      version: 1,
      textBoxes: [],
      fontFamilies: [],
      fontFolder: '',
      fonts: [],
      expressions: [],
      name: '特殊演出效果',
      characters: [],
      sounds: [],
      commands: [commandDef('指令', '其他', '特殊', [paramDef('特殊指令ID', 'text')])],
      items: [],
      itemTypes: [],
      goods: [],
      quests: [],
      images: [],
      imageCategories: [],
      soundCategories: [],
      variables: [],
      uiTexts: [],
      battle: createEmptyBattle(),
      specialCommandClassPrefix: '',
      exportSettings: [],
      chapters: [
        {
          uid: 'c1',
          id: 'ch01',
          title: '序章',
          groups: [
            {
              uid: 'g1',
              id: '001',
              title: '开场',
              note: '',
              lines: [
                makeLine('u1', 'Dia_ch01_001-1', {
                  kind: '指令',
                  command: buildSpecialCommand('SP_CameraShake'),
                  specialContent: '屏幕震一下，只给自己看',
                }),
              ],
              options: [],
            },
          ],
        },
      ],
    };
  }

  it('文本类型还是「指令」，指令列写「其他|特殊|特殊指令ID:名称」', () => {
    const row = buildRows(makeProject()).dialogue[1];
    expect(row[1]).toBe('指令');
    expect(row[7]).toBe('其他|特殊|特殊指令ID:SP_CameraShake');
  });

  it('「指令内容」不进导出：本地化表里没有它', () => {
    const rows = buildRows(makeProject());
    expect(rows.locale.flat().some((cell) => cell.includes('屏幕震一下'))).toBe(false);
  });
});

describe('导出三张表', () => {
  function makeProject(): Project {
    const talk = makeLine('u1', 'Dia_ch01_001-1', {
      kind: '对话',
      // 角色表是空的：这一格原样写出，导出结果跟改之前一样
      characterUid: 'CHA_Q版伊芙',
      displayAliasUid: 'Q版伊芙',
      text: { zh: '你好', en: 'Hello', ja: 'こんにちは' },
    });
    const optionLine = makeLine('u2', 'Dia_ch01_001-2', {
      kind: '选项',
      optionIds: ['o-a', 'o-b'],
    });
    const commandLine = makeLine('u3', 'Dia_ch01_001-3', {
      kind: '指令',
      command: '其他|特殊|特殊指令ID:SP_ch01_001',
    });
    const branchA = makeLine('u4', 'Dia_ch01_002-1', {
      text: { zh: '路线A', en: 'Route A', ja: 'ルートA' },
    });
    const branchB = makeLine('u5', 'Dia_ch01_003-1', {
      text: { zh: '路线B', en: 'Route B', ja: 'ルートB' },
    });
    const optA = makeOption('o-a', 'Dia_ch01_001-2A', {
      text: { zh: '这地方到底是哪？', en: 'Where is this?', ja: 'ここはどこ？' },
      nextId: 'u4',
      // 条件与指令格式一样，只是可选范围不同
      appearConditions: ['背包||物品:Item_Coin;运算符:>;数量:0'],
      enableConditions: ['背包||物品:Item_Coin;运算符:>=;数量:10'],
    });
    const optB = makeOption('o-b', 'Dia_ch01_001-2B', {
      nextId: 'u5',
    });

    return {
      version: 1,
      textBoxes: [],
      fontFamilies: [],
      fontFolder: '',
      fonts: [],
      expressions: [],
      name: '测试项目',
      characters: [],
      sounds: [],
      commands: [
        commandDef('指令', '其他', '特殊', [paramDef('特殊指令ID', 'text')]),
        commandDef('条件', '背包', '', [
          paramDef('物品', 'item'),
          paramDef('运算符', 'fixed', ['>=', '<=', '==', '>', '<']),
          paramDef('数量', 'number'),
        ]),
      ],
      items: [],
      itemTypes: [],
      goods: [],
      quests: [],
      images: [],
      imageCategories: [],
      soundCategories: [],
      variables: [],
      uiTexts: [],
      battle: createEmptyBattle(),
      specialCommandClassPrefix: '',
      exportSettings: [],
      chapters: [
        {
          uid: 'c1',
          id: 'ch01',
          title: '序章',
          groups: [
            {
              uid: 'g1',
              id: '001',
              title: '开场',
              note: '',
              lines: [talk, optionLine, commandLine, branchA, branchB],
              options: [optA, optB],
            },
          ],
        },
      ],
    };
  }

  const project = makeProject();
  const rows = buildRows(project);
  const byId = (id: string): string[] => {
    const row = rows.dialogue.slice(1).find((item) => item[0] === id);
    if (row === undefined) throw new Error(`对话表里没有 ${id}`);
    return row;
  };

  it('对话表表头不变，三种类型的行都写进对话表', () => {
    expect(rows.dialogue[0]).toEqual([...DIALOGUE_HEADER]);
    expect(rows.dialogue).toHaveLength(6); // 表头 + 5 行
    expect(rows.dialogue.slice(1).map((row) => row[1])).toEqual([
      '对话',
      '选项',
      '指令',
      '对话',
      '对话',
    ]);
    for (const row of rows.dialogue) expect(row).toHaveLength(9);
  });

  it('「对话」行填角色与文本ID，两个列表都留空；显示名那一格写名称的文本 key', () => {
    const withAlias = makeProject();
    withAlias.characters = [
      {
        uid: 'ch1',
        id: 'CHA_Q版伊芙',
        name: '伊芙',
        nameEn: '',
        nameJa: '',
        textBoxUid: '',
        aliases: [{ uid: 'al1', text: 'Q版伊芙', en: '', ja: '' }],
        expressions: [],
        actions: [],
      },
    ];
    withAlias.chapters[0].groups[0].lines[0].characterUid = 'ch1';
    withAlias.chapters[0].groups[0].lines[0].displayAliasUid = 'al1';

    const pick = (project: Project): string[] =>
      buildRows(project).dialogue.find((item) => item[0] === 'Dia_ch01_001-1') ?? [];

    const row = pick(withAlias);
    expect(row[2]).toBe('CHA_Q版伊芙'); // 角色ID
    // 选了别名1 → 这一格写它的 key，中文在本地化表里
    expect(row[3]).toBe('TXT_CHA_Q版伊芙_OtherName-1');
    expect(row[5]).toBe('TXT_Dia_ch01_001-1'); // 文本ID
    expect(row[6]).toBe(''); // 选项列表
    expect(row[7]).toBe(''); // 指令

    // 选「（默认名称）」时写默认名称的 key
    withAlias.chapters[0].groups[0].lines[0].displayAliasUid = '';
    expect(pick(withAlias)[3]).toBe('TXT_CHA_Q版伊芙_DefaultName');
  });

  it('「选项」行只填选项列表；指令列只属于「指令」行（选项的结果已经下线）', () => {
    const row = byId('Dia_ch01_001-2');
    expect(row[2]).toBe('');
    expect(row[5]).toBe(''); // 选项行本身没有文本
    expect(row[6]).toBe('("Dia_ch01_001-2A","Dia_ch01_001-2B")');
    expect(row[7]).toBe('');
  });

  it('「指令」行只填指令列', () => {
    const row = byId('Dia_ch01_001-3');
    expect(row[5]).toBe('');
    expect(row[6]).toBe('');
    expect(row[7]).toBe('其他|特殊|特殊指令ID:SP_ch01_001');
  });

  it('「对话」行写不填强制自动播放时留空', () => {
    expect(byId('Dia_ch01_001-1')[4]).toBe('');
    expect(byId('Dia_ch01_002-1')[4]).toBe('');
  });

  it('对话表没有跳转列，跳转只由选项承担', () => {
    expect(rows.dialogue[0]).not.toContain('下一对话ID');
    expect(rows.dialogue[0]).not.toContain('下一对话ID（默认为ID尾号+1）');
  });

  it('不再导出「指令（换行间隔）」与「剧情选项（换行间隔）」这两个中间列', () => {
    expect(rows.dialogue[0]).not.toContain('指令（换行间隔）');
    expect(rows.dialogue[0]).not.toContain('剧情选项（换行间隔）');
  });

  it('对话表不含文本内容，文本只在本地化表', () => {
    const flat = rows.dialogue.flat();
    expect(flat).not.toContain('你好');
    expect(rows.locale.flat()).toContain('你好');
  });

  it('选项表带条件与跳转目标，文本列是本地化 key', () => {
    expect(rows.options).toHaveLength(3); // 表头 + 2 个选项
    const optA = rows.options[1];
    expect(optA[0]).toBe('Dia_ch01_001-2A');
    expect(optA[1]).toBe('TXT_Dia_ch01_001-2A');
    expect(optA[2]).toBe('("背包||物品:Item_Coin;运算符:>;数量:0")');
    expect(optA[3]).toBe('("背包||物品:Item_Coin;运算符:>=;数量:10")');
    expect(optA[4]).toBe('Dia_ch01_002-1');
  });

  it('本地化表覆盖「对话」行与选项，顺序为选项行后紧跟其选项', () => {
    expect(rows.locale.slice(1).map((r) => r[0])).toEqual([
      'TXT_Dia_ch01_001-1',
      'TXT_Dia_ch01_001-2A',
      'TXT_Dia_ch01_001-2B',
      'TXT_Dia_ch01_002-1',
      'TXT_Dia_ch01_003-1',
      // 武器分组默认三条：导出名称就是本地化 key
      'TXT_WeaponTeam_火力',
      'TXT_WeaponTeam_光束',
      'TXT_WeaponTeam_点防',
    ]);
  });

  it('UI 本地化接在对话 / 选项的文本后面，排在同一张本地化表里', () => {
    const withUi = makeProject();
    withUi.uiTexts = [
      {
        uid: 'ui-1',
        key: 'TXT_Widget_开始游戏',
        text: { zh: '开始游戏', en: 'Start Game', ja: 'ゲーム開始' },
      },
      {
        uid: 'ui-2',
        key: 'TXT_Widget_设置',
        text: { zh: '设置', en: 'Setting', ja: '設定' },
      },
    ];

    const uiRows = buildRows(withUi);

    // 表头不变：5 条对话 / 选项文本 + 2 条 UI + 3 条武器分组（角色名走的是「角色」子表那一套）
    expect(uiRows.locale).toHaveLength(11);
    expect(uiRows.locale.slice(6, 8)).toEqual([
      ['TXT_Widget_开始游戏', '开始游戏', 'Start Game', 'ゲーム開始'],
      ['TXT_Widget_设置', '设置', 'Setting', '設定'],
    ]);
    // UI 文本不进对话表与选项表
    expect(uiRows.dialogue.flat()).not.toContain('开始游戏');
    expect(uiRows.options.flat()).not.toContain('开始游戏');
  });

  it('角色子表：行名是角色 ID，写着文本框 ID、显示名称的文本 key 与表情差分的图片 ID 标识', () => {
    const withCharacters = makeProject();
    withCharacters.textBoxes = [createDefaultTextBox('战斗框', 'TB_战斗')];
    // 表情表里配了图片 ID 标识：这一列写标识，不写中文表情名
    withCharacters.expressions = [
      { uid: 'ex1', name: '默认', id: 'Default' },
      { uid: 'ex2', name: '开心', id: 'Happy' },
      // 标识留空时按约定回退成表情名
      { uid: 'ex3', name: '生气', id: '' },
    ];
    withCharacters.characters = [
      {
        uid: 'ch1',
        id: 'CHA_Q版伊芙',
        name: 'Q版伊芙',
        textBoxUid: withCharacters.textBoxes[0].uid,
        nameEn: '',
        nameJa: '',
        aliases: [{ uid: 'al1', text: 'unknown', en: '', ja: '' }],
        expressions: ['默认', '开心', '生气'],
        actions: ['默认'],
      },
    ];

    const tables = buildRows(withCharacters);
    expect(tables.characters[0]).toEqual(['', '文本框', '显示名称', '表情差分列表']);
    expect(tables.characters[1]).toEqual([
      'CHA_Q版伊芙',
      'TB_战斗',
      'TXT_CHA_Q版伊芙_DefaultName',
      '("Default","Happy","生气")',
    ]);
    // 默认名称的中文进本地化表，这一格只放 key；别名不进这张子表
    expect(tables.characters.flat()).not.toContain('Q版伊芙');
    expect(tables.characters.flat().some((cell) => cell.includes('OtherName'))).toBe(false);
    expect(tables.locale).toContainEqual(['TXT_CHA_Q版伊芙_DefaultName', 'Q版伊芙', '', '']);
    expect(tables.locale).toContainEqual(['TXT_CHA_Q版伊芙_OtherName-1', 'unknown', '', '']);
  });

  it('指令里的表情参数导出成图片 ID 标识，不写中文表情名', () => {
    const project = makeProject();
    project.expressions = [{ uid: 'ex-face', name: '开心', id: 'Happy' }];
    project.characters = [
      {
        uid: 'ch-player',
        id: 'CHA_Player',
        name: '玩家',
        nameEn: '',
        nameJa: '',
        textBoxUid: '',
        aliases: [],
        expressions: ['开心'],
        actions: [],
      },
    ];
    project.commands.push(
      commandDef('指令', '剧情', '演出', [
        paramDef('角色', 'character'),
        paramDef('表情', 'expression'),
      ]),
    );
    project.chapters[0].groups[0].lines.push(
      makeLine('u-face', 'Dia_ch01_001-4', {
        kind: '指令',
        command: '剧情|演出|角色:ch-player;表情:开心',
      }),
      // 表情表里没有的名字（手改 / 老项目）原样保留，不硬翻
      makeLine('u-face-2', 'Dia_ch01_001-5', {
        kind: '指令',
        command: '剧情|演出|角色:ch-player;表情:害羞',
      }),
    );

    const rows = buildRows(project).dialogue;
    expect(rows.find((item) => item[0] === 'Dia_ch01_001-4')?.[7]).toBe(
      '剧情|演出|角色:CHA_Player;表情:Happy',
    );
    expect(rows.find((item) => item[0] === 'Dia_ch01_001-5')?.[7]).toBe(
      '剧情|演出|角色:CHA_Player;表情:害羞',
    );
  });

  it('文本框子表：一行一个框，每个控件的属性写成一列', () => {
    const project = makeProject();
    const center = createDefaultTextBox('屏幕中间', 'TB_Center');
    center.controls[0].rect = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
    center.controls[0].anchor = { col: 1, row: 1 };
    const full = createDefaultTextBox('全屏', 'TB_Full');
    full.controls[0].rect = { x: 0.1, y: 0.2, w: 0.8, h: 0.5 };
    full.controls[0].anchor = { col: 3, row: 3 };
    project.textBoxes = [center, full];

    const rows = buildTextBoxRows(project);
    expect(rows[0]).toEqual(['---', '文本框名称', '层级', '控件信息列表']);
    expect(rows[1]?.[0]).toBe('TB_Center');
    expect(rows[1]?.[1]).toBe('屏幕中间');

    expect(rows[1]?.[2]).toBe('0');

    const cell = rows[1]?.[3] ?? '';
    // 三个控件各一条，键是子控件 ID，类型照示例
    expect(cell.startsWith('(("子控件1", (控件位置=(插槽锚点=')).toBe(true);
    expect(cell).toContain('控件类型=图片');
    expect(cell).toContain('("子控件2", (');
    expect(cell).toContain('控件类型=角色名称');
    expect(cell).toContain('("子控件3", (');
    expect(cell).toContain('控件类型=台词');
    // 居中锚点 + 默认对齐 0.5/0.5：控件的中心正好落在画面中心，位置是 0
    expect(cell).toContain('插槽锚点=(Minimum=(X=0.500000,Y=0.500000),Maximum=(X=0.500000,Y=0.500000))');
    expect(cell).toContain('插槽位置=(X=0.000000,Y=0.000000)');
    expect(cell).toContain('插槽大小=(X=960.000000,Y=540.000000)');
    expect(cell).toContain('插槽对齐=(X=0.500000,Y=0.500000)');
    // 台词默认白色、42 号字
    expect(cell).toContain('字体大小=42.000000');
    expect(cell).toContain('字体颜色=(R=1.000000,G=1.000000,B=1.000000,A=1.000000)');

    // 全拉伸：锚点满一圈，位置写左边距 / 上边距，大小写负数（-右边距 / -下边距）
    const fullCell = rows[2]?.[3] ?? '';
    expect(fullCell).toContain(
      '插槽锚点=(Minimum=(X=0.000000,Y=0.000000),Maximum=(X=1.000000,Y=1.000000)),插槽位置=(X=192.000000,Y=216.000000),插槽大小=(X=192.000000,Y=324.000000),插槽对齐=(X=0.500000,Y=0.500000)',
    );
    expect(fullCell).toContain('文本信息=(允许多行=False,字体样式ID="",字体大小=0.000000');
  });

  it('文本框子表：对齐改成左上（0,0）之后位置跟着变', () => {
    const project = makeProject();
    const row = createDefaultTextBox('屏幕中间', 'TB_Center');
    row.controls[0].rect = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
    row.controls[0].anchor = { col: 1, row: 1 };
    row.controls[0].pivotX = 0;
    row.controls[0].pivotY = 0;
    project.textBoxes = [row];

    const cell = buildTextBoxRows(project)[1]?.[3] ?? '';
    expect(cell).toContain('插槽位置=(X=-480.000000,Y=-270.000000)');
    expect(cell).toContain('插槽对齐=(X=0.000000,Y=0.000000)');
  });

  it('文本框子表：子控件 ID 就是键，字体样式ID 写字体行名', () => {
    const project = makeProject();
    project.fontFamilies = [
      { uid: 'fam1', name: '思源黑体' },
    ];
    project.fonts = [
      {
        uid: 'f1',
        familyUid: 'fam1',
        name: '思源黑体粗',
        fontName: 'Bold',
        fileName: 'SourceHanSansCN-Bold.otf',
      },
    ];
    const row = createDefaultTextBox('对话框', 'TB_对话');
    row.controls[2].subId = '台词1';
    row.controls[2].fontFamily = '思源黑体粗';
    project.textBoxes = [row];

    const cell = buildTextBoxRows(project)[1]?.[3] ?? '';
    expect(cell).toContain('("台词1", (');
    expect(cell).toContain('字体样式ID="思源黑体-Bold"');
    expect(cell).toContain('行距=1.500000');
    expect(cell).toContain('出现效果=立即');
  });

  it('文本框子表：水平 / 垂直排列导出成整数（0 左/上、1 居中、2 右/下）', () => {
    const project = makeProject();
    const row = createDefaultTextBox('对齐测试', 'TB_Align');
    const [image, name, text] = row.controls;
    image.align = 'right';
    image.verticalAlign = 'bottom';
    name.align = 'left';
    name.verticalAlign = 'top';
    text.align = 'center';
    text.verticalAlign = 'middle';
    project.textBoxes = [row];

    const cell = buildTextBoxRows(project)[1]?.[3] ?? '';
    const nameStart = cell.indexOf('("子控件2"');
    const textStart = cell.indexOf('("子控件3"');
    const imageCell = cell.slice(0, nameStart);
    const nameCell = cell.slice(nameStart, textStart);
    const textCell = cell.slice(textStart);
    // 图片没有文字：两项都写 0（也就是左对齐 / 上对齐）
    expect(imageCell).toContain('控件类型=图片');
    expect(imageCell).toContain('水平排列=0,垂直排列=0');
    // 角色名称：左对齐 + 上对齐
    expect(nameCell).toContain('控件类型=角色名称');
    expect(nameCell).toContain('水平排列=0,垂直排列=0');
    // 台词：居中 + 居中
    expect(textCell).toContain('控件类型=台词');
    expect(textCell).toContain('水平排列=1,垂直排列=1');
  });

  it('字体子表：行名是「族系-字体命名」，第二列指向族系里的 Font 资产', () => {
    const project = makeProject();
    project.fontFamilies = [
      { uid: 'fam1', name: '思源黑体' },
    ];
    project.fonts = [
      {
        uid: 'f1',
        familyUid: 'fam1',
        name: '思源黑体粗',
        fontName: 'Bold',
        fileName: 'SourceHanSansCN-Bold.otf',
      },
    ];

    const rows = buildFontRows(project);
    expect(rows[0]).toEqual(['---', '字体族系', '字体命名']);
    expect(rows[1]).toEqual([
      '思源黑体-Bold',
      "/Script/Engine.Font'/Game/GameContent/Asset/Font/思源黑体/F_思源黑体.F_思源黑体'",
      'Bold',
    ]);
  });

  it('文本框子表：图片写图片 ID，立绘弹窗写显示方式且不导出预览角色', () => {
    const project = makeProject();
    const row = createDefaultTextBox('旁白框', 'TB_旁白');
    project.textBoxes = [row];
    project.images = [{ uid: 'img1', id: 'IMG_底', name: '底图' }];
    row.controls[0].imageUid = 'img1';
    const portrait = createPortraitControl({ x: 0.3, y: 0.1, w: 0.4, h: 0.8 });
    portrait.portraitMode = 'multi';
    portrait.portraits = [{ characterUid: 'ch1', expression: '开心' }];
    row.controls.push(portrait);

    const cell = buildTextBoxRows(project)[1]?.[3] ?? '';
    expect(cell).toContain('背景图片ID="IMG_底"');
    expect(cell).toContain('控件类型=立绘');
    expect(cell).toContain('立绘信息=(显示方式=多张同时展示,排列方式=控件填充)');
    expect(cell).not.toContain('ch1');
  });

  it('武器配置的导出名称也进本地化表，中文就是它们的显示名称', () => {
    const project = makeProject();
    const fire = project.battle.weaponGroups.find((row) => row.name === '火力')!;
    fire.nameEn = 'Firepower';
    fire.nameJa = '火力';

    const rows = buildRows(project).locale;
    expect(rows).toContainEqual(['TXT_WeaponTeam_火力', '火力', 'Firepower', '火力']);
    expect(rows).toContainEqual(['TXT_WeaponTeam_光束', '光束', '', '']);
  });

  it('属性的显示文本按属性名生成 key（TXT_Attribute_），没填的不列进来', () => {
    const project = makeProject();
    project.battle.attributes = [
      {
        uid: 'at1',
        name: '生命值',
        note: '',
        tagNote: '',
        className: 'BP_GAS_AttributeBase',
        displayText: '生命',
        displayTextEn: 'HP',
        displayTextJa: '',
      },
      {
        uid: 'at2',
        name: '攻击',
        note: '',
        tagNote: '',
        className: 'BP_GAS_AttributeBase',
        displayText: '',
        displayTextEn: '',
        displayTextJa: '',
      },
    ];

    const rows = buildRows(project).locale;
    expect(rows).toContainEqual(['TXT_Attribute_生命值', '生命', 'HP', '']);
    // 没填显示文本（三语都空）的不列进来
    expect(rows.some((row) => row[0] === 'TXT_Attribute_攻击')).toBe(false);
  });
  it('武器名 / 武器描述按武器 ID 生成文本 key，中文就是武器表里那两段文字', () => {
    const project = makeProject();
    project.battle.weapons = [
      {
        uid: 'w1',
        id: 'WEA_测试-手枪',
        name: '测试-手枪',
        nameEn: 'Test Pistol',
        nameJa: 'テストピストル',
        description: '测试用直线远程武器',
        descriptionEn: 'A test pistol',
        descriptionJa: '',
        magazine: '10',
        attackSpeed: '1',
        energyCost: '0',
        baseDamage: '0',
        attackRange: '0',
        attackModeUids: [],
        slotUids: [],
      },
    ];

    const rows = buildRows(project).locale;
    expect(rows).toContainEqual([
      'TXT_WeaponName_WEA_测试-手枪',
      '测试-手枪',
      'Test Pistol',
      'テストピストル',
    ]);
    expect(rows).toContainEqual([
      'TXT_WeaponInfo_WEA_测试-手枪',
      '测试用直线远程武器',
      'A test pistol',
      '',
    ]);
  });

  it('物品子表写名称 / 类型 / 图标 / 价格 / 详情 / 使用效果，并把物品类型的导出名称收进本地化', () => {
    const project = makeProject();
    project.commands.push(
      commandDef('指令', '背包', '', [
        paramDef('物品', 'item'),
        paramDef('运算符', 'fixed', ['+', '-', '=']),
        paramDef('数量', 'number'),
      ]),
    );
    project.itemTypes = [
      {
        uid: 't-coin',
        name: '货币',
        exportName: 'TXT_ItemType_货币',
        nameEn: 'Currency',
        nameJa: '通貨',
      },
      { uid: 't-empty', name: '未配置导出名', exportName: '', nameEn: '', nameJa: '' },
    ];
    project.items = [
      {
        uid: 'i1',
        id: 'Item_Coin',
        name: '金币',
        nameEn: 'Coin',
        nameJa: 'コイン',
        description: '通用货币',
        descriptionEn: 'Common currency',
        descriptionJa: '',
        itemTypeUid: 't-coin',
        effects: [
          '背包||物品:i1;运算符:=;数量:5',
          '背包||物品:Item_Coin;运算符:+;数量:1',
        ],
      },
      { uid: 'i2', id: '', name: '没 ID 的物品', effects: [] },
    ];

    const rows = buildItemRows(project);
    expect(rows[0]).toEqual([
      '---',
      '物品名称',
      '物品类型',
      '物品图标',
      '物品详情',
      '使用效果',
    ]);
    expect(rows[1]).toEqual([
      'Item_Coin',
      'TXT_ItemName_Item_Coin',
      'TXT_ItemType_货币',
      'PIC_Item_Coin',
      'TXT_ItemInfo_Item_Coin',
      formatArrayLiteral([
        '背包||物品:Item_Coin;运算符:=;数量:5',
        '背包||物品:Item_Coin;运算符:+;数量:1',
      ]),
    ]);
    // 没填物品 ID 的行拼不出文本 key 与图标，原样写文字、其余留空
    expect(rows[2]).toEqual(['', '没 ID 的物品', '', '', '', '']);

    const locale = buildRows(project).locale;
    expect(locale).toContainEqual(['TXT_ItemType_货币', '货币', 'Currency', '通貨']);
    expect(locale).toContainEqual(['TXT_ItemName_Item_Coin', '金币', 'Coin', 'コイン']);
    expect(locale).toContainEqual(['TXT_ItemInfo_Item_Coin', '通用货币', 'Common currency', '']);
    // 导出名称为空的物品类型拼不出文本 key，不进本地化表
    expect(locale.some((row) => row[1] === '未配置导出名')).toBe(false);
  });

  it('生成含各张子表的 xlsx', async () => {
    const buffer = await exportWorkbook(project);
    const workbook = new ExcelJS.Workbook();
    // exceljs 自己声明的 Buffer 类型与 DOM 的 ArrayBuffer 名义不同，运行时可互换
    await workbook.xlsx.load(buffer as never);

    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      '对话',
      '选项',
      '本地化',
      '角色',
      '特殊指令',
      '图片',
      '音频',
      '物品',
      '商品',
      '文本框',
      '字体',
      'GASGameplayTags',
      'GAS属性',
      'GAS效果',
      'GAS技能',
      'GAS事件',
      'GAS角色',
      'GAS武器',
    ]);

    const dialogue = workbook.getWorksheet('对话');
    expect(dialogue?.getRow(2).getCell(1).value).toBe('Dia_ch01_001-1');
    expect(dialogue?.getRow(2).getCell(2).value).toBe('对话');
    expect(dialogue?.getRow(2).getCell(6).value).toBe('TXT_Dia_ch01_001-1');
    expect(dialogue?.getRow(3).getCell(2).value).toBe('选项');
    expect(dialogue?.getRow(4).getCell(8).value).toBe('其他|特殊|特殊指令ID:SP_ch01_001');

    const options = workbook.getWorksheet('选项');
    expect(options?.getRow(2).getCell(3).value).toBe('("背包||物品:Item_Coin;运算符:>;数量:0")');

    const locale = workbook.getWorksheet('本地化');
    expect(locale?.getRow(2).getCell(2).value).toBe('你好');
    expect(workbook.getWorksheet('商品')?.getRow(1).values).toEqual([
      undefined,
      '---',
      '物品ID',
      '每组数量',
      '每组价格',
      '可购组数',
      '货币物品ID',
    ]);
  });

  it('备注只在软件里显示，不进任何一张导出表', () => {
    const withNote = makeProject();
    withNote.chapters[0].groups[0].lines[0].note = '这句要等 BGM 淡出';
    const noteRows = buildRows(withNote);

    for (const table of [noteRows.dialogue, noteRows.options, noteRows.locale]) {
      expect(table.flat().some((cell) => cell.includes('BGM'))).toBe(false);
    }
  });

  it('统计行数', () => {
    expect(countLines(project)).toEqual({ lines: 5, options: 2 });
  });
});
