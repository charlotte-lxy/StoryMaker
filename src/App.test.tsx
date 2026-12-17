// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Line } from './core/types';
import {
  DEFAULT_PROJECT_PATH,
  clearFakeHost,
  renderApp,
  seedEmptyProject,
  seedProjectFile,
  type FakeHost,
} from './testing/app-harness';
import { createEmptyProject } from './state/operations';
import { DEFAULT_SETTINGS } from './state/prefs';
import { LINES_MIME } from './ui/script-blocks';
import { resetViewMemory } from './ui/view-memory';

/** 当前用例的假宿主：一块"磁盘" + 上次打开的项目路径 */
let host: FakeHost;

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
  // 界面上所有改动都直接写进项目文件，所以每个用例都得先有一个项目文件
  host = seedEmptyProject();
  // jsdom 没有实现 scrollIntoView，跳转测试里会用到
  Element.prototype.scrollIntoView = () => undefined;
  // jsdom 也没有 DragEvent / PointerEvent。用 MouseEvent 顶上，testing-library 才会把
  // clientY / clientX 一起塞进事件里——插入位置和分栏比例都是按指针坐标算的。
  (window as unknown as { DragEvent: typeof MouseEvent }).DragEvent = window.MouseEvent;
  (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = window.MouseEvent;
});

afterEach(() => {
  cleanup();
  clearFakeHost();
  // 主题写在 <html> 上，不清掉会串到下一个用例
  delete document.documentElement.dataset.theme;
  // 滚动位置与子页面选择记在模块级，用例之间也要清掉
  resetViewMemory();
});

/** 左侧模块导航 */
const rail = () => screen.getByRole('navigation');

/** 剧情模块左侧的子模块栏（脚本 / 角色 / 文本框） */
const storySide = () => screen.getByLabelText('剧情子模块');

/** 角色已经搬进剧情的子模块：先进剧情，再点子模块栏里的「角色」 */
function openCharacters(): void {
  fireEvent.click(within(rail()).getByText('剧情'));
  fireEvent.click(within(storySide()).getByText('角色'));
}

/** 合并面板默认停在「章节 / 段落」；要看流程图得先点页签 */
function openFlowTab(): void {
  fireEvent.click(screen.getByRole('tab', { name: '流程图' }));
}

/** 切回「章节 / 段落」页签 */
function openTreeTab(): void {
  fireEvent.click(screen.getByRole('tab', { name: '章节 / 段落' }));
}

/** 选项跳转目标第二级下拉的 title：好几条用例都要按它找 */
const LINE_SELECT_TITLE = '第二级：该段落内的对话；选「跳转到首句对话」表示跟着该段落的第一句走';

/** 造一条「对话」行：用例里只关心 uid / 对话ID / 台词时用它 */
function dialogueLine(uid: string, readableId: string, zh: string): Line {
  return {
    uid,
    readableId,
    kind: '对话',
    characterUid: '',
    displayAliasUid: '',
    text: { zh, en: '', ja: '' },
    autoAdvance: false,
    command: '',
    specialContent: null,
    jumpGroupUid: null,
    jumpConditions: [],
    optionIds: [],
    note: '',
  };
}

/** 假 dataTransfer：jsdom 里没有真实拖拽 */
function blockTransfer(kind: '对话' | '选项' | '指令') {
  return {
    types: ['application/x-storymaker-block'],
    getData: () => kind,
    setData: () => undefined,
    effectAllowed: 'copy',
    dropEffect: 'copy',
  };
}

/**
 * 派发一次拖放事件。
 *
 * jsdom 没有 DragEvent（见 beforeEach 里补的替身），走 testing-library 的封装，
 * 它会额外把 dataTransfer 挂到事件上。
 */
function fireDrag(
  type: 'dragover' | 'drop',
  target: HTMLElement,
  dataTransfer: unknown,
  clientY = 0,
): void {
  const init = { dataTransfer, clientY };
  if (type === 'dragover') fireEvent.dragOver(target, init);
  else fireEvent.drop(target, init);
}

/** 从脚本块区拖一个块到列表里（默认丢在末尾的追加区） */
function dropBlock(kind: '对话' | '选项' | '指令', target?: HTMLElement): void {
  const dataTransfer = blockTransfer(kind);
  const zone = target ?? screen.getByTitle('拖到这里追加到末尾');
  fireDrag('dragover', zone, dataTransfer);
  fireDrag('drop', zone, dataTransfer);
}

/** 单击脚本块（按标题找，避免和行里的类型标签撞名） */
function clickBlock(kind: '对话' | '选项' | '指令'): void {
  fireEvent.click(screen.getByTitle(`拖到列表里插入「${kind}」，或单击直接加到最后一行`));
}

/** 行内拖动排序用的 dataTransfer：不带脚本块标记 */
function rowTransfer() {
  return {
    types: [],
    getData: () => '',
    setData: () => undefined,
    effectAllowed: 'move',
    dropEffect: 'move',
  };
}

/** 给行卡片造出堆叠的真实几何：第 i 行占 [i*100, i*100+100] */
function stubCardRects(container: HTMLElement): void {
  const cards = [...container.querySelectorAll('.line-card')] as HTMLElement[];
  cards.forEach((card, index) => {
    card.getBoundingClientRect = () =>
      ({
        top: index * 100,
        bottom: index * 100 + 100,
        height: 100,
        left: 0,
        right: 800,
        width: 800,
        x: 0,
        y: index * 100,
        toJSON: () => ({}),
      }) as DOMRect;
  });
}

describe('界面冒烟测试', () => {
  it('渲染主界面与三个模块入口', async () => {
    await renderApp();
    expect(screen.getByText(/StoryMaker/)).toBeTruthy();
    expect(within(rail()).getByText('剧情')).toBeTruthy();
    expect(within(rail()).queryByText('角色')).toBeNull();
    expect(within(storySide()).getByText('角色')).toBeTruthy();
    expect(within(rail()).getByText('本地化')).toBeTruthy();
  });

  it('空项目能渲染出默认的第一行对话', async () => {
    const { container } = await renderApp();
    // 列表里不再显示完整对话 ID，只在条目左侧标段内序号
    expect(container.querySelectorAll('.line-card')).toHaveLength(1);
    const seq = container.querySelector('.line-seq');
    expect(seq?.textContent).toBe('1');
    expect(seq?.getAttribute('title')).toBe('对话 ID：Dia_ch01_001-1');
    // 序号挂在整行容器上、在对话块外面（最左侧一列）
    expect(seq?.parentElement?.className).toBe('line-row');
    expect(container.querySelector('.line-card .line-seq')).toBeNull();
  });

  it('新增选项后，跳转目标默认是「继续对话」（导出时自动写下一句）', async () => {
    await renderApp();
    // 选项列表现在挂在「选项」行上，行里默认就带一个选项
    dropBlock('选项');
    const groupSelect = screen.getByTitle('第一级：目标段落') as HTMLSelectElement;
    expect(groupSelect.value).toBe('@continue');
    expect(screen.getByText('（继续对话）')).toBeTruthy();
    // 继续对话 / 对话结束时，第二级都禁用
    expect((screen.getByTitle(LINE_SELECT_TITLE) as HTMLSelectElement).disabled).toBe(true);
  });

  it('跳转目标可以选到具体段落与对话，再切回对话结束', async () => {
    await renderApp();
    dropBlock('选项');

    const groupSelect = screen.getByTitle('第一级：目标段落') as HTMLSelectElement;
    const groupOption = [...groupSelect.options].find(
      (option) => option.value !== '' && option.value !== '@continue',
    ) as HTMLOptionElement;
    fireEvent.change(groupSelect, { target: { value: groupOption.value } });

    const lineSelect = screen.getByTitle(LINE_SELECT_TITLE) as HTMLSelectElement;
    expect(lineSelect.disabled).toBe(false);
    // 选完段落默认落在「（跳转到首句对话）」上：记的是段落，不钉死具体某一句
    expect(lineSelect.value).toBe(`@first:${groupOption.value}`);
    expect(lineSelect.selectedOptions[0].textContent).toBe('（跳转到首句对话）');

    fireEvent.change(groupSelect, { target: { value: '' } });
    expect((screen.getByTitle(LINE_SELECT_TITLE) as HTMLSelectElement).disabled).toBe(true);
  });

  it('能切换到角色模块', async () => {
    await renderApp();
    openCharacters();
    expect(screen.getByText(/还没有角色/)).toBeTruthy();
  });

  it('剧情模块的子模块栏有脚本 / 角色 / 文本框，文本框页能新建', async () => {
    await renderApp();
    const side = storySide();
    expect([...side.querySelectorAll('button')].map((button) => button.textContent)).toEqual([
      '脚本',
      '角色',
      '文本框',
    ]);

    fireEvent.click(within(side).getByText('文本框'));
    expect(screen.getByText('＋ 新建文本框')).toBeTruthy();
    fireEvent.click(screen.getByText('＋ 新建文本框'));
    const list = screen.getByRole('tablist', { name: '文本框列表' });
    expect(within(list).getAllByRole('tab')).toHaveLength(2);
  });

  it('新增角色后出现默认的 ID 与名称', async () => {
    await renderApp();
    openCharacters();
    fireEvent.click(screen.getByText(/新增角色/));
    expect(screen.getByDisplayValue('CHA_角色1')).toBeTruthy();
    expect(screen.getByDisplayValue('角色1')).toBeTruthy();
  });

  it('改角色 ID 之后，对话行里的角色引用不会断', async () => {
    await renderApp();
    openCharacters();
    fireEvent.click(screen.getByText(/新增角色/));
    fireEvent.click(within(rail()).getByText('剧情'));

    const characterSelect = () =>
      screen.getByTitle('角色：导出时写入「角色ID」列') as HTMLSelectElement;
    // 下拉里存的是角色 uid，显示的是角色名
    const pickedUid = [...characterSelect().options].find((option) => option.value !== '')?.value;
    expect(pickedUid).toBeTruthy();
    fireEvent.change(characterSelect(), { target: { value: pickedUid } });

    // 把角色表里那一行的 ID 改掉：引用按 uid 找，所以这一行不该跟着断
    openCharacters();
    fireEvent.change(screen.getByPlaceholderText('CHA_'), { target: { value: 'CHA_改过的' } });

    fireEvent.click(within(rail()).getByText('剧情'));
    expect(characterSelect().value).toBe(pickedUid);
    expect(characterSelect().selectedOptions[0].textContent).toBe('角色1');
  });

  it('角色表有「文本框」一列，默认用第一个文本框，可改成别的', async () => {
    await renderApp();
    openCharacters();
    fireEvent.click(screen.getByText(/新增角色/));

    const position = screen.getByTitle(/文本框/) as HTMLSelectElement;
    // 下拉里存的是文本框的 uid，显示的是文本框名
    expect([...position.options].map((option) => option.textContent)).toEqual(['文本框 1']);
    expect(position.selectedOptions[0].textContent).toBe('文本框 1');

    // 再到文本框模块加一个，角色行下拉就能选到它
    fireEvent.click(within(storySide()).getByText('文本框'));
    fireEvent.click(screen.getByText(/新建文本框/));
    fireEvent.click(within(storySide()).getByText('角色'));

    const select = () => screen.getByTitle(/文本框/) as HTMLSelectElement;
    expect([...select().options].map((option) => option.textContent)).toEqual([
      '文本框 1',
      '文本框 2',
    ]);
    fireEvent.change(select(), { target: { value: select().options[1].value } });
    expect(select().selectedOptions[0].textContent).toBe('文本框 2');
  });

  it('对话列表里选好角色后，角色旁边标出这个角色的文本框', async () => {
    await renderApp();
    openCharacters();
    fireEvent.click(screen.getByText(/新增角色/));
    const position = screen.getByTitle(/文本框/) as HTMLSelectElement;
    const firstBoxUid = position.options[0]?.value ?? '';

    fireEvent.click(within(rail()).getByText('剧情'));
    const characterSelect = screen.getByTitle('角色：导出时写入「角色ID」列') as HTMLSelectElement;
    // 还没选角色：没有标记
    expect(document.querySelector('.textbox-chip')).toBeNull();

    const uid = [...characterSelect.options].find((option) => option.value !== '')?.value;
    fireEvent.change(characterSelect, { target: { value: uid } });
    expect(document.querySelector('.textbox-chip')?.textContent).toBe('文本框 1');
    expect(firstBoxUid).not.toBe('');
  });

  it('角色表的「显示名称」：一行默认名称，点「添加别名」加一行，能删', async () => {
    await renderApp();
    openCharacters();
    fireEvent.click(screen.getByText(/新增角色/));

    /** 显示名称那一格里各行的标签：默认名称 / 别名1 / 别名2… */
    const tags = () =>
      [...document.querySelectorAll('.name-list .name-tag')].map((el) => el.textContent);

    expect(tags()).toEqual(['默认名称']);

    fireEvent.click(screen.getByText('＋ 添加别名'));
    expect(tags()).toEqual(['默认名称', '别名1']);
    fireEvent.change(screen.getByPlaceholderText('这个角色的另一种写法'), {
      target: { value: 'unknown' },
    });
    expect(screen.getByDisplayValue('unknown')).toBeTruthy();

    fireEvent.click(screen.getByText('＋ 添加别名'));
    expect(tags()).toEqual(['默认名称', '别名1', '别名2']);

    // 删掉第一个：后面的顶上来变成「别名1」
    fireEvent.click(screen.getAllByTitle(/删除这个别名/)[0]);
    expect(tags()).toEqual(['默认名称', '别名1']);
  });

  it('对话行的显示名从角色的别名里挑，换角色就回到「（默认名称）」', async () => {
    await renderApp();
    openCharacters();
    fireEvent.click(screen.getByText(/新增角色/));
    fireEvent.click(screen.getByText('＋ 添加别名'));
    fireEvent.change(screen.getByPlaceholderText('这个角色的另一种写法'), {
      target: { value: 'HUD' },
    });

    fireEvent.click(within(rail()).getByText('剧情'));
    const characterSelect = screen.getByTitle('角色：导出时写入「角色ID」列') as HTMLSelectElement;
    const displaySelect = () =>
      screen.getByTitle(
        '显示名：默认用角色的默认名称，也可以挑他的某个别名（在「角色」模块里维护）',
      ) as HTMLSelectElement;

    // 还没选角色：显示名没得挑
    expect(displaySelect().disabled).toBe(true);

    const uid = [...characterSelect.options].find((option) => option.value !== '')?.value;
    fireEvent.change(characterSelect, { target: { value: uid } });
    expect([...displaySelect().options].map((option) => option.textContent)).toEqual([
      '（默认名称）',
      'HUD',
    ]);
    expect(displaySelect().value).toBe('');

    // 选别名
    fireEvent.change(displaySelect(), { target: { value: displaySelect().options[1].value } });
    expect(displaySelect().value).toBe(displaySelect().options[1].value);

    // 换角色（清空）→ 回到「（默认名称）」
    fireEvent.change(characterSelect, { target: { value: '' } });
    expect(displaySelect().value).toBe('');
  });

  it('能切换到本地化模块，并列出默认那行的文本 key', async () => {
    await renderApp();
    fireEvent.click(within(rail()).getByText('本地化'));
    expect(screen.getAllByText('TXT_Dia_ch01_001-1').length).toBeGreaterThan(0);
  });

  describe('本地化模块：剧情 / UI / 角色名 三页', () => {
    /** 一条剧情台词 + 两条 UI 文案 */
    function seedLocaleProject(): void {
      const project = createEmptyProject();
      project.chapters[0].groups[0].lines[0].text = { zh: '第一句台词', en: '', ja: '' };
      project.uiTexts = [
        {
          uid: 'ui-1',
          key: 'TXT_Widget_开始游戏',
          text: { zh: '开始游戏', en: 'Start Game', ja: 'ゲーム開始' },
        },
        { uid: 'ui-2', key: 'TXT_Widget_设置', text: { zh: '设置', en: '', ja: '' } },
      ];
      seedProjectFile(JSON.stringify(project));
    }

    /** 渲染界面并打开本地化模块 */
    async function openLocale(): Promise<void> {
      await renderApp();
      fireEvent.click(within(rail()).getByText('本地化'));
    }

    it('侧边栏分三页，默认停在自动收集的剧情本地化', async () => {
      seedLocaleProject();
      await openLocale();

      expect(screen.getByText('剧情本地化')).toBeTruthy();
      expect(screen.getByText('UI 本地化')).toBeTruthy();
      expect(screen.getByText('角色名本地化')).toBeTruthy();
      // 剧情这一页列出对话的文本 key，UI 的条目不在这一页
      expect(screen.getByText('TXT_Dia_ch01_001-1')).toBeTruthy();
      expect(screen.queryByDisplayValue('TXT_Widget_开始游戏')).toBeNull();

      fireEvent.click(screen.getByText('UI 本地化'));
      expect(screen.getByDisplayValue('TXT_Widget_开始游戏')).toBeTruthy();
      expect(screen.getByDisplayValue('TXT_Widget_设置')).toBeTruthy();
      expect(screen.queryByText('TXT_Dia_ch01_001-1')).toBeNull();
    });

    it('侧边栏分四页，「武器配置本地化」收武器页那三张表的导出名称', async () => {
      seedLocaleProject();
      await openLocale();

      fireEvent.click(screen.getByText('武器配置本地化'));

      // 分组默认三条：key 是导出名称，中文是显示名称
      expect(screen.getByText('TXT_WeaponTeam_火力')).toBeTruthy();
      expect(screen.getByText('TXT_WeaponTeam_光束')).toBeTruthy();
      expect(screen.getByText('TXT_WeaponTeam_点防')).toBeTruthy();
      expect(screen.getByDisplayValue('火力')).toBeTruthy();

      // 填英文：写回分组表那一行，key 不变
      const row = screen.getByText('TXT_WeaponTeam_火力').closest('tr') as HTMLElement;
      const english = row.querySelectorAll('textarea')[1] as HTMLTextAreaElement;
      fireEvent.change(english, { target: { value: 'Firepower' } });
      expect(screen.getByDisplayValue('Firepower')).toBeTruthy();

      // 切走再切回来，改的还在
      fireEvent.click(screen.getByText('剧情本地化'));
      fireEvent.click(screen.getByText('武器配置本地化'));
      expect(screen.getByDisplayValue('Firepower')).toBeTruthy();
    });

    it('属性本地化：收属性表的「显示文本」，key 按属性名现算', async () => {
      const project = createEmptyProject();
      project.battle.attributes = [
        {
          uid: 'at1',
          name: '生命值',
          note: '',
          tagNote: '',
          className: 'BP_GAS_AttributeBase',
          displayText: '生命',
          displayTextEn: '',
          displayTextJa: '',
        },
      ];
      seedProjectFile(JSON.stringify(project));

      await openLocale();
      fireEvent.click(screen.getByText('属性本地化'));

      expect(screen.getByText('TXT_Attribute_生命值')).toBeTruthy();
      expect(screen.getByDisplayValue('生命')).toBeTruthy();

      // 填英文：写回属性表那一行
      const row = screen.getByText('TXT_Attribute_生命值').closest('tr') as HTMLElement;
      fireEvent.change(row.querySelectorAll('textarea')[1], { target: { value: 'HP' } });
      expect(screen.getByDisplayValue('HP')).toBeTruthy();

      // 改中文：属性表的「显示文本」跟着变
      fireEvent.change(row.querySelectorAll('textarea')[0], { target: { value: '生命值显示' } });
      fireEvent.click(within(rail()).getByText('战斗'));
      expect(screen.getByDisplayValue('生命值显示')).toBeTruthy();
    });
    it('武器名与武器描述也收进这一页：key 按武器 ID 现算，中文是武器表里那两段文字', async () => {
      const project = createEmptyProject();
      project.battle.weapons = [
        {
          uid: 'w1',
          id: 'WEA_测试-手枪',
          name: '测试-手枪',
          nameEn: '',
          nameJa: '',
          description: '测试用直线远程武器',
          descriptionEn: '',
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
      seedProjectFile(JSON.stringify(project));

      await openLocale();
      fireEvent.click(screen.getByText('武器配置本地化'));

      expect(screen.getByText('TXT_WeaponName_WEA_测试-手枪')).toBeTruthy();
      expect(screen.getByText('TXT_WeaponInfo_WEA_测试-手枪')).toBeTruthy();
      // 中文就是武器表里的武器名 / 武器描述
      expect(screen.getByDisplayValue('测试-手枪')).toBeTruthy();
      expect(screen.getByDisplayValue('测试用直线远程武器')).toBeTruthy();

      // 改英文：写回武器表那一行
      const nameRow = screen.getByText('TXT_WeaponName_WEA_测试-手枪').closest('tr') as HTMLElement;
      fireEvent.change(nameRow.querySelectorAll('textarea')[1], {
        target: { value: 'Test Pistol' },
      });
      expect(screen.getByDisplayValue('Test Pistol')).toBeTruthy();

      // 改中文：武器表里的武器名跟着变（武器页的下拉里也能看到）
      fireEvent.change(nameRow.querySelectorAll('textarea')[0], {
        target: { value: '测试手枪' },
      });
      fireEvent.click(within(rail()).getByText('战斗'));
      fireEvent.click(screen.getByText('武器'));
      expect(screen.getByDisplayValue('测试手枪')).toBeTruthy();
    });

    it('物品本地化：收物品类型的导出名称与物品名称 / 详情，key 按规则现算', async () => {
      const project = createEmptyProject();
      project.items = [
        {
          uid: 'i1',
          id: 'Item_Coin',
          name: '金币',
          nameEn: '',
          nameJa: '',
          description: '通用货币',
          descriptionEn: '',
          descriptionJa: '',
        },
      ];
      seedProjectFile(JSON.stringify(project));

      await openLocale();
      fireEvent.click(screen.getByText('物品本地化'));

      // 默认四种物品类型的导出名称都是 key，中文就是显示名称
      expect(screen.getByText('TXT_ItemType_货币')).toBeTruthy();
      expect(screen.getByText('TXT_ItemType_道具')).toBeTruthy();
      expect(screen.getByText('TXT_ItemType_好感度')).toBeTruthy();
      expect(screen.getByText('TXT_ItemType_其他变量')).toBeTruthy();
      expect(screen.getByDisplayValue('货币')).toBeTruthy();

      expect(screen.getByText('TXT_ItemName_Item_Coin')).toBeTruthy();
      expect(screen.getByText('TXT_ItemInfo_Item_Coin')).toBeTruthy();
      // 中文就是物品类型显示名称 / 物品名称 / 物品详情
      expect(screen.getByDisplayValue('金币')).toBeTruthy();
      expect(screen.getByDisplayValue('通用货币')).toBeTruthy();

      // 改物品类型的英文与中文：写回类型配置表那一行的 nameEn / name，key 不变
      const typeRow = screen.getByText('TXT_ItemType_货币').closest('tr') as HTMLElement;
      fireEvent.change(typeRow.querySelectorAll('textarea')[1], {
        target: { value: 'Currency' },
      });
      fireEvent.change(typeRow.querySelectorAll('textarea')[0], {
        target: { value: '金钱' },
      });
      expect(screen.getByDisplayValue('Currency')).toBeTruthy();

      // 填英文：写回物品表那一行
      const nameRow = screen.getByText('TXT_ItemName_Item_Coin').closest('tr') as HTMLElement;
      fireEvent.change(nameRow.querySelectorAll('textarea')[1], { target: { value: 'Coin' } });
      expect(screen.getByDisplayValue('Coin')).toBeTruthy();

      // 改中文：物品表的「物品名称」跟着变
      fireEvent.change(nameRow.querySelectorAll('textarea')[0], {
        target: { value: '金币（新）' },
      });
      fireEvent.click(within(rail()).getByText('物品'));
      expect(screen.getByDisplayValue('金币（新）')).toBeTruthy();
      // 物品类型配置表的显示名称也跟着改成了新的中文
      expect(screen.getByDisplayValue('金钱')).toBeTruthy();
    });

    it('搜索框对着当前这一页模糊搜索 key 与三语文本', async () => {
      seedLocaleProject();
      await openLocale();

      const search = screen.getByPlaceholderText('搜索 key 或文本');

      // 剧情页里搜 UI 的 key：一条都不命中
      fireEvent.change(search, { target: { value: 'TXT_Widget' } });
      expect(screen.getByText(/没有匹配/)).toBeTruthy();

      // 切到 UI 页，同一个搜索框改成对着这一页的内容搜
      fireEvent.click(screen.getByText('UI 本地化'));
      expect(screen.getByDisplayValue('TXT_Widget_开始游戏')).toBeTruthy();
      expect(screen.getByDisplayValue('TXT_Widget_设置')).toBeTruthy();

      fireEvent.change(search, { target: { value: '设置' } });
      expect(screen.getByDisplayValue('TXT_Widget_设置')).toBeTruthy();
      expect(screen.queryByDisplayValue('TXT_Widget_开始游戏')).toBeNull();

      // 英文小写也能命中
      fireEvent.change(search, { target: { value: 'start game' } });
      expect(screen.getByDisplayValue('TXT_Widget_开始游戏')).toBeTruthy();
      expect(screen.queryByDisplayValue('TXT_Widget_设置')).toBeNull();
    });

    it('UI 本地化的新增表单在整个列表上方，key 必填且不能重名', async () => {
      seedLocaleProject();
      await openLocale();
      fireEvent.click(screen.getByText('UI 本地化'));

      /** 列表上方那一行新增表单 */
      const form = () => document.querySelector('.locale-add-form') as HTMLElement;
      const keyBox = () => within(form()).getByPlaceholderText('TXT_（必填，不能重名）');
      const addButton = () => within(form()).getByText('添加') as HTMLButtonElement;
      /** 列表里各行的 key */
      const keys = () =>
        [
          ...document.querySelectorAll('.locale-main tbody tr.line-row .loc-key input'),
        ].map((el) => (el as HTMLInputElement).value);

      // 表单在整张列表（含表头）上方，不是列表里的第一行
      expect(form().nextElementSibling?.tagName).toBe('TABLE');
      expect(form().closest('tbody')).toBeNull();
      // key 空着时点不了添加
      expect(addButton().disabled).toBe(true);

      // 和已有条目重名：当场报出来，还是点不了
      fireEvent.change(keyBox(), { target: { value: 'TXT_Widget_设置' } });
      expect(within(form()).getByText(/key 已存在/)).toBeTruthy();
      expect(addButton().disabled).toBe(true);

      // 换个没人用的 key，填上中文，点「添加」→ 插到第一行
      fireEvent.change(keyBox(), { target: { value: 'TXT_Widget_新游戏' } });
      fireEvent.change(within(form()).getByPlaceholderText('中文原文'), {
        target: { value: '新游戏' },
      });
      expect(addButton().disabled).toBe(false);
      fireEvent.click(addButton());

      expect(keys()).toEqual([
        'TXT_Widget_新游戏',
        'TXT_Widget_开始游戏',
        'TXT_Widget_设置',
      ]);
      // 表单清空，好接着填下一条
      expect((keyBox() as HTMLInputElement).value).toBe('');
      expect((within(form()).getByPlaceholderText('中文原文') as HTMLInputElement).value).toBe('');

      // 表单里按回车等同于点「添加」
      fireEvent.change(keyBox(), { target: { value: 'TXT_Widget_保存' } });
      fireEvent.keyDown(keyBox(), { key: 'Enter' });
      expect(keys()[0]).toBe('TXT_Widget_保存');

      // 删除：拿掉最上面那条
      const firstRow = document.querySelectorAll('.locale-main tbody tr.line-row')[0] as HTMLElement;
      fireEvent.click(within(firstRow).getByText('删除'));
      expect(keys()).not.toContain('TXT_Widget_保存');
    });

    it('UI 本地化一条都没有时，表单下面给出提示', async () => {
      await openLocale();
      fireEvent.click(screen.getByText('UI 本地化'));

      expect(
        screen.getByText(
          '还没有 UI 文本。在上面那个表单里填好 key 与译文，点「添加」就会插到列表最前面。',
        ),
      ).toBeTruthy();
    });
  });

  describe('本地化模块：角色名本地化', () => {
    /** 一个角色（带一个别名）+ 选了那个别名的对话 */
    function seedNameProject() {
      const project = createEmptyProject();
      project.characters = [
        {
          uid: 'ch1',
          id: 'CHA_伊芙',
          name: '伊芙',
          nameEn: '',
          nameJa: '',
          textBoxUid: '',
          aliases: [{ uid: 'al1', text: 'Q版伊芙', en: '', ja: '' }],
          expressions: ['微笑'],
          actions: [],        },
      ];
      project.chapters[0].groups[0].lines[0].characterUid = 'ch1';
      project.chapters[0].groups[0].lines[0].displayAliasUid = 'al1';
      return seedProjectFile(JSON.stringify(project));
    }

    it('收集角色表的默认名称与别名，key 自动生成', async () => {
      seedNameProject();
      await renderApp();
      fireEvent.click(within(rail()).getByText('本地化'));
      fireEvent.click(screen.getByText('角色名本地化'));

      expect(screen.getByText('TXT_CHA_伊芙_DefaultName')).toBeTruthy();
      expect(screen.getByText('TXT_CHA_伊芙_OtherName-1')).toBeTruthy();
      // 中文来自角色表里的默认名称与别名文字，不是另存一份
      expect(screen.getByDisplayValue('伊芙')).toBeTruthy();
      expect(screen.getByDisplayValue('Q版伊芙')).toBeTruthy();
    });

    it('改默认名称的中文写回角色表，改别名中文写回别名', async () => {
      const host = seedNameProject();
      await renderApp();
      fireEvent.click(within(rail()).getByText('本地化'));
      fireEvent.click(screen.getByText('角色名本地化'));

      const boxesOf = (index: number) => {
        const row = document.querySelectorAll('.locale-main tbody tr.line-row')[index];
        return [...row.querySelectorAll('textarea')] as HTMLTextAreaElement[];
      };

      // 第一行是默认名称，第二行是别名1
      fireEvent.change(boxesOf(0)[0], { target: { value: '伊芙（新）' } });
      fireEvent.change(boxesOf(0)[1], { target: { value: 'Eve' } });
      fireEvent.change(boxesOf(1)[0], { target: { value: 'Q版伊芙（新）' } });

      await waitFor(() => expect(host.written.length).toBeGreaterThan(0), { timeout: 3000 });
      const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
      expect(saved.characters[0].name).toBe('伊芙（新）');
      expect(saved.characters[0].nameEn).toBe('Eve');
      expect(saved.characters[0].aliases[0].text).toBe('Q版伊芙（新）');

      // 切到角色表核对：默认名称与别名都是刚改的
      openCharacters();
      expect(screen.getByDisplayValue('伊芙（新）')).toBeTruthy();
      expect(screen.getByDisplayValue('Q版伊芙（新）')).toBeTruthy();
    });
  });

  it('物品配置：有物品类型 / 物品图标 / 物品详情 / 使用效果（没有物品价格），改物品详情写回项目', async () => {
    const project = createEmptyProject();
    project.items = [{ uid: 'i1', id: 'Item_Coin', name: '金币', description: '通用货币' }];
    const host = seedProjectFile(JSON.stringify(project));

    await renderApp();
    fireEvent.click(within(rail()).getByText('物品'));

    expect(screen.getByText('物品名称')).toBeTruthy();
    // 物品类型配置表的表头也叫「物品类型」，和物品表的列名各出现一次
    expect(screen.getAllByText('物品类型')).toHaveLength(2);
    expect(screen.getAllByText('物品图标').length).toBeGreaterThan(0);
    expect(screen.queryByText('物品价格')).toBeNull();
    expect(screen.getByText('物品详情')).toBeTruthy();
    expect(screen.getByText('使用效果')).toBeTruthy();
    expect(screen.queryByDisplayValue('PIC_Item_Coin')).toBeNull();
    // 物品表的物品图标列复用立绘表的素材管理（没有桌面能力时给同样的提示）
    expect(screen.getByText('桌面版才能管素材')).toBeTruthy();
    expect(screen.getByText('＋ 新增使用效果')).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue('通用货币'), {
      target: { value: '到处都能用' },
    });

    await waitFor(() => expect(host.written.length).toBeGreaterThan(0), { timeout: 3000 });
    const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
    expect(saved.items[0].description).toBe('到处都能用');
  });

  it('物品配置：类型配置表在物品表上方，新增类型能选进物品行；使用效果按指令字典填写', async () => {
    const project = createEmptyProject();
    project.commands.push({
      uid: 'cmd-bag',
      category: '指令',
      head: '背包',
      branch: '',
      note: '',
      params: [
        { uid: 'p-item', name: '物品', source: 'item', options: [], required: true, note: '' },
        {
          uid: 'p-op',
          name: '运算符',
          source: 'fixed',
          options: ['+', '-', '='],
          required: true,
          note: '',
        },
        { uid: 'p-num', name: '数量', source: 'number', options: [], required: true, note: '' },
      ],
    });
    project.items = [{ uid: 'i1', id: 'Item_Coin', name: '金币' }];
    const host = seedProjectFile(JSON.stringify(project));

    const { container } = await renderApp();
    fireEvent.click(within(rail()).getByText('物品'));

    const editor = container.querySelector('.editor') as HTMLElement;
    const config = editor.querySelector('.config-panel') as HTMLElement;
    expect(config.querySelector('h3')?.textContent).toBe('物品类型');
    expect(config.querySelectorAll('tbody tr')).toHaveLength(4);
    // 物品类型配置表在物品表上方
    const tables = [...editor.querySelectorAll('table.lines')] as HTMLElement[];
    expect(tables[0]).toBe(config.querySelector('table.lines'));
    expect(tables[1].textContent).toContain('物品名称');
    expect(tables[1].textContent).not.toContain('物品价格');

    fireEvent.click(within(config).getByText('＋ 新增物品类型'));
    expect(config.querySelectorAll('tbody tr')).toHaveLength(5);
    const typeInputs = () =>
      [...config.querySelectorAll('tbody tr:last-child input')] as HTMLInputElement[];
    expect(typeInputs()[0].value).toBe('新物品类型');
    expect(typeInputs()[1].value).toBe('TXT_ItemType_新物品类型');
    fireEvent.change(typeInputs()[0], { target: { value: '装备' } });
    fireEvent.change(typeInputs()[1], { target: { value: 'TXT_ItemType_Equip' } });
    await waitFor(
      () => {
        const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
        expect(saved.itemTypes.at(-1)).toMatchObject({
          name: '装备',
          exportName: 'TXT_ItemType_Equip',
        });
      },
      { timeout: 3000 },
    );
    const addedUid = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}').itemTypes.at(-1)
      .uid as string;

    const itemTable = () => editor.querySelectorAll('table.lines')[1] as HTMLElement;
    const itemRow = () => itemTable().querySelector('tbody tr') as HTMLElement;
    const typeSelect = () => itemTable().querySelector('tbody tr select') as HTMLSelectElement;
    expect(typeSelect().value).toBe('');
    expect([...typeSelect().options].map((option) => option.textContent)).toContain('装备');
    fireEvent.change(typeSelect(), { target: { value: addedUid } });
    await waitFor(
      () => {
        const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
        expect(saved.items[0].itemTypeUid).toBe(addedUid);
      },
      { timeout: 3000 },
    );

    // 使用效果就是指令列表：选主指令 → 必填下拉的默认项直接写进文本，存回物品行
    fireEvent.click(within(itemRow()).getByText('＋ 新增使用效果'));
    const headSelect = screen.getByTitle('选择指令（主指令）') as HTMLSelectElement;
    expect([...headSelect.options].map((option) => option.value)).toContain('背包');
    fireEvent.change(headSelect, { target: { value: '背包' } });

    // 参数名旁边带默认说明，按参数名文字找它右边的那个控件
    const paramControl = (name: string) => {
      const label = [...document.querySelectorAll('.command-param-name')].find(
        (element) => element.textContent === name,
      );
      return label?.nextElementSibling as HTMLSelectElement | HTMLInputElement;
    };
    const itemSelect = paramControl('物品') as HTMLSelectElement;
    const itemOption = [...itemSelect.options].find((option) =>
      option.textContent?.includes('Item_Coin'),
    );
    expect(itemOption).toBeTruthy();
    const itemUid = itemOption?.value ?? '';
    // 下拉里一开始显示的默认项已经生效，不需要再点一次
    expect(itemSelect.value).toBe(itemUid);
    expect((paramControl('运算符') as HTMLSelectElement).value).toBe('+');
    await waitFor(
      () => {
        const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
        expect(saved.items[0].effects).toEqual([`背包||物品:${itemUid};运算符:+`]);
      },
      { timeout: 3000 },
    );
    fireEvent.change(paramControl('运算符'), { target: { value: '=' } });
    fireEvent.change(paramControl('数量'), { target: { value: '5' } });
    await waitFor(
      () => {
        const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
        expect(saved.items[0].effects).toEqual([`背包||物品:${itemUid};运算符:=;数量:5`]);
      },
      { timeout: 3000 },
    );
  });

  it('物品模块：原界面进「物品配置」，新增「商品」子模块；物品 / 货币下拉显示物品名称，货币默认选首个「货币」类型物品', async () => {
    const project = createEmptyProject();
    const currencyType = project.itemTypes.find((type) => type.name === '货币')!;
    const propType = project.itemTypes.find((type) => type.name === '道具')!;
    project.items = [
      { uid: 'i-prop', id: 'Item_Prop', name: '测试道具', itemTypeUid: propType.uid },
      { uid: 'i-gold', id: 'Item_Gold', name: '金币', itemTypeUid: currencyType.uid },
      { uid: 'i-gem', id: 'Item_Gem', name: '钻石', itemTypeUid: currencyType.uid },
    ];
    const host = seedProjectFile(JSON.stringify(project));

    const { container } = await renderApp();
    fireEvent.click(within(rail()).getByText('物品'));

    expect(screen.getByRole('heading', { name: '物品表' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '物品配置' }).className).toContain('active');
    expect(screen.getByRole('button', { name: '商品' }).className).not.toContain('active');

    fireEvent.click(screen.getByRole('button', { name: '商品' }));
    expect(screen.getByRole('heading', { name: '商品表' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '商品' }).className).toContain('active');
    expect(screen.queryByText('物品名称')).toBeNull();
    expect(screen.getByText('还没有商品。先添加商品，商品表里可以从物品表选物品与货币。')).toBeTruthy();

    fireEvent.click(screen.getByText('＋ 新增商品'));
    const row = () => container.querySelector('.goods-table tbody tr') as HTMLElement;
    const itemSelect = () => within(row()).getByLabelText('物品ID') as HTMLSelectElement;
    const currencySelect = () =>
      within(row()).getByLabelText('货币物品ID') as HTMLSelectElement;
    const numberInput = (title: string) =>
      within(row()).getByTitle(title) as HTMLInputElement;
    const maxGroupsMode = () =>
      within(row()).getByLabelText('可购组数限制') as HTMLSelectElement;
    const maxGroupsInput = () => within(row()).getByLabelText('可购组数') as HTMLInputElement;

    expect([...itemSelect().options].map((option) => option.textContent)).toEqual([
      '（未选物品）',
      '测试道具',
      '金币',
      '钻石',
    ]);
    expect([...currencySelect().options].map((option) => option.textContent)).toEqual([
      '（未选货币物品）',
      '测试道具',
      '金币',
      '钻石',
    ]);
    // 新增行的货币默认选物品表里第一个类型为「货币」的物品
    expect(currencySelect().value).toBe('i-gold');
    expect(itemSelect().value).toBe('');
    expect([...maxGroupsMode().options].map((option) => option.textContent)).toEqual([
      '无限',
      '有限',
    ]);
    expect(maxGroupsMode().value).toBe('limited');
    expect(maxGroupsInput().value).toBe('1');
    expect(maxGroupsInput().disabled).toBe(false);
    await waitFor(
      () => {
        const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
        expect(saved.goods[0]).toMatchObject({
          id: 'GOOD_1',
          itemUid: '',
          groupQuantity: 0,
          groupPrice: 0,
          maxGroups: 1,
          currencyItemUid: 'i-gold',
        });
      },
      { timeout: 3000 },
    );

    fireEvent.change(itemSelect(), { target: { value: 'i-prop' } });
    fireEvent.change(currencySelect(), { target: { value: 'i-gem' } });
    fireEvent.change(numberInput('每组数量（整数）'), { target: { value: '5.9' } });
    fireEvent.change(numberInput('每组价格（整数）'), { target: { value: '10.9' } });
    expect(numberInput('每组数量（整数）').value).toBe('5');
    expect(numberInput('每组价格（整数）').value).toBe('10');

    // 有限：至少为 1，小数取整，0 / 负数会被抬到 1
    fireEvent.change(maxGroupsInput(), { target: { value: '0' } });
    expect(maxGroupsInput().value).toBe('1');
    fireEvent.change(maxGroupsInput(), { target: { value: '-3' } });
    expect(maxGroupsInput().value).toBe('1');
    fireEvent.change(maxGroupsInput(), { target: { value: '2.9' } });
    expect(maxGroupsInput().value).toBe('2');

    // 无限：输入框固定 -1 且不可修改
    fireEvent.change(maxGroupsMode(), { target: { value: 'unlimited' } });
    expect(maxGroupsMode().value).toBe('unlimited');
    expect(maxGroupsInput().value).toBe('-1');
    expect(maxGroupsInput().disabled).toBe(true);
    fireEvent.change(maxGroupsInput(), { target: { value: '5' } });
    expect(maxGroupsInput().value).toBe('-1');
    await waitFor(
      () => {
        const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
        expect(saved.goods[0].maxGroups).toBe(-1);
      },
      { timeout: 3000 },
    );

    // 从无限切回有限：默认给最小有效值 1，输入框恢复可编辑
    fireEvent.change(maxGroupsMode(), { target: { value: 'limited' } });
    expect(maxGroupsMode().value).toBe('limited');
    expect(maxGroupsInput().value).toBe('1');
    expect(maxGroupsInput().disabled).toBe(false);
    fireEvent.change(maxGroupsInput(), { target: { value: '4.9' } });
    expect(maxGroupsInput().value).toBe('4');
    await waitFor(
      () => {
        const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
        expect(saved.goods[0]).toMatchObject({
          id: 'GOOD_1',
          itemUid: 'i-prop',
          groupQuantity: 5,
          groupPrice: 10,
          maxGroups: 4,
          currencyItemUid: 'i-gem',
        });
      },
      { timeout: 3000 },
    );

    // 切回「物品配置」：原来的物品表与类型配置表还在
    fireEvent.click(screen.getByRole('button', { name: '物品配置' }));
    expect(screen.getByRole('heading', { name: '物品表' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '商品表' })).toBeNull();
    expect(screen.getByDisplayValue('测试道具')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '商品' }));
    fireEvent.click(within(row()).getByText('删除'));
    await waitFor(
      () => {
        const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
        expect(saved.goods).toEqual([]);
      },
      { timeout: 3000 },
    );
    expect(screen.getByText('还没有商品。先添加商品，商品表里可以从物品表选物品与货币。')).toBeTruthy();
  });

  it('新增章节会出现在侧边栏', async () => {
    await renderApp();
    fireEvent.click(screen.getByText('＋ 章节'));
    expect(screen.getByText('第 2 章')).toBeTruthy();
  });

  it('删除章节走应用内确认框，不再用 window.confirm', async () => {
    // window.confirm 在 Electron 下会阻塞渲染进程、让输入控件失去响应，已全部替换
    const confirmSpy = vi.spyOn(window, 'confirm');
    await renderApp();
    fireEvent.click(screen.getAllByTitle('删除本章')[0]);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByText('请确认')).toBeTruthy();
  });

  it('删除章节时取消，则章节保留', async () => {
    await renderApp();
    fireEvent.click(screen.getAllByTitle('删除本章')[0]);
    fireEvent.click(screen.getByText('取消'));
    expect(screen.queryByText('请确认')).toBeNull();
    expect(screen.getByText('序章')).toBeTruthy();
  });

  it('确认后章节被删除', async () => {
    await renderApp();
    fireEvent.click(screen.getByText('＋ 章节'));
    fireEvent.click(screen.getAllByTitle('删除本章')[1]);
    fireEvent.click(screen.getByText('确定'));
    expect(screen.queryByText('第 2 章')).toBeNull();
  });

  it('删除段落时，确认文案会说明将丢失多少行', async () => {
    await renderApp();
    fireEvent.click(screen.getAllByTitle('删除本段落')[0]);
    expect(screen.getByText(/1 行内容/)).toBeTruthy();
  });

  it('确认框关掉之后，输入框和下拉框依然可用', async () => {
    await renderApp();
    fireEvent.click(screen.getAllByTitle('删除本章')[0]);
    fireEvent.click(screen.getByText('取消'));

    // 关掉确认框后随便改一个输入框，确认界面没被"冻住"
    const nameInput = screen.getByTitle('项目名称，也是导出文件名') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: '还能改' } });
    expect(nameInput.value).toBe('还能改');
  });
});

describe('设置、自动保存与自动加载', () => {
  /** 项目名称输入框：改它就是"编辑了一下项目" */
  const nameInput = () => screen.getByTitle('项目名称，也是导出文件名');

  it('左侧栏左下角有设置入口，点进去是设置页', async () => {
    await renderApp();
    fireEvent.click(within(rail()).getByText('设置'));
    expect(screen.getByText('自动保存')).toBeTruthy();
    expect(screen.getByText('深色')).toBeTruthy();
  });

  it('设置页分「引擎连接 / 模块 / 通用」三栏；选 Godot 后顶部标签变 Godot 并多出装插件的条目', async () => {
    await renderApp();
    fireEvent.click(within(rail()).getByText('设置'));

    // 默认停在「通用」：自动保存、主题这些老条目还在原处
    expect(screen.getByText('自动保存')).toBeTruthy();
    expect(document.querySelector('.ue-badge')?.textContent).toBe('UE');
    // 左栏多出「模块」一栏
    expect(screen.getByRole('button', { name: '模块' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '引擎连接' }));
    expect(screen.getByText('Unreal 连接')).toBeTruthy();

    const select = document.querySelector('.settings-sections select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'godot' } });

    // 顶部那个 UE 标签跟着换成 Godot
    expect(document.querySelector('.ue-badge')?.textContent).toBe('Godot');
    // Godot 那一栏：工程路径、连接按钮、安装插件
    expect(screen.getByText('Godot 连接')).toBeTruthy();
    expect(screen.getByRole('button', { name: '安装插件' })).toBeTruthy();
    // 自动连接还在这一栏，并且文案跟着引擎走
    expect(screen.getByText(/定时探测 Godot 编辑器/)).toBeTruthy();

    // 引擎记在项目文件里（侧边栏跟着变），本机只记「上次选的」给新建项目当默认
    await waitFor(() => {
      const savedProject = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}') as {
        engine?: string;
      };
      expect(savedProject.engine).toBe('godot');
    });
    await waitFor(() => {
      const saved = JSON.parse(window.localStorage.getItem('storymaker.unreal.v1') ?? '{}') as {
        engine?: string;
      };
      expect(saved.engine).toBe('godot');
    });
  });

  it('切到 Godot 后侧边栏换成 MCR 那套；关掉模块只是藏起来，数据仍写回项目文件', async () => {
    await renderApp();
    const railEl = () => document.querySelector('.rail') as HTMLElement;

    fireEvent.click(within(railEl()).getByText('设置'));
    fireEvent.click(screen.getByRole('button', { name: '引擎连接' }));
    fireEvent.change(document.querySelector('.settings-sections select') as HTMLSelectElement, {
      target: { value: 'godot' },
    });

    // 通用五个 + MCR 五项；Unreal 独有的任务、物品、战斗让位
    expect(within(railEl()).getByText('物品（MCR）')).toBeTruthy();
    expect(within(railEl()).getByText('房间（MCR）')).toBeTruthy();
    expect(within(railEl()).queryByText('任务')).toBeNull();
    expect(within(railEl()).queryByText('物品')).toBeNull();

    // 点进 MCR 模块是占位页：入口先就位，功能还没做
    fireEvent.click(within(railEl()).getByText('房间（MCR）'));
    expect(screen.getByText('功能还没做')).toBeTruthy();

    // 设置 → 模块：剧情是必需模块，没有开关；音效可以关，关掉侧边栏立刻少一项
    fireEvent.click(within(railEl()).getByText('设置'));
    fireEvent.click(screen.getByRole('button', { name: '模块' }));
    expect(screen.queryByRole('checkbox', { name: '启用剧情' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: '启用音效' }));
    expect(within(railEl()).queryByText('音效')).toBeNull();

    await waitFor(() => {
      const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}') as {
        disabledModules?: string[];
      };
      expect(saved.disabledModules).toContain('sounds');
    });
  });

  it('自动保存默认开启：编辑后自动写回项目文件', async () => {
    await renderApp();
    fireEvent.change(nameInput(), { target: { value: '序章改名' } });

    // 自动保存是防抖 800ms 的
    await waitFor(() => expect(host.written.length).toBeGreaterThan(0), { timeout: 3000 });
    expect(host.written[host.written.length - 1]?.content).toContain('序章改名');
    expect(host.disk.get('D:\\策划\\项目.json')).toContain('序章改名');
  });

  it('关掉自动保存后，编辑不再写项目文件', async () => {
    await renderApp();
    fireEvent.click(within(rail()).getByText('设置'));
    // 「自动保存」那个开关：按标题定位，别按序号（设置页现在有好几个开关）
    const autoSaveItem = screen.getByText('自动保存').closest('.settings-item') as HTMLElement;
    fireEvent.click(autoSaveItem.querySelector('input') as HTMLInputElement);
    expect(screen.getAllByText(/不会自动写回项目文件/).length).toBeGreaterThan(0);

    fireEvent.change(nameInput(), { target: { value: '不该被自动保存' } });
    await new Promise((done) => setTimeout(done, 1000));
    expect(host.written).toHaveLength(0);
  });

  it('切到深色会写到 <html data-theme>，并把设置记下来（本机设置 + 项目文件各存一份）', async () => {
    const seeded = seedProjectFile(JSON.stringify(createEmptyProject()));
    await renderApp();
    fireEvent.click(within(rail()).getByText('设置'));
    fireEvent.click(screen.getByText('深色'));

    expect(document.documentElement.dataset.theme).toBe('dark');
    const saved = JSON.parse(window.localStorage.getItem('storymaker.settings.v1') ?? '{}') as {
      theme?: string;
    };
    expect(saved.theme).toBe('dark');

    // 项目文件里也记一份：换台机器打开还是深色
    await waitFor(() => expect(seeded.written.length).toBeGreaterThan(0), { timeout: 3000 });
    const project = JSON.parse(seeded.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
    expect(project.ui.theme).toBe('dark');
  });

  it('启动时按上次的设置恢复深色主题', async () => {
    window.localStorage.setItem(
      'storymaker.settings.v1',
      JSON.stringify({ autoSave: true, theme: 'dark' }),
    );
    await renderApp();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('项目文件里记了主题就以项目为准（哪怕本机设置是浅色）', async () => {
    const project = createEmptyProject(undefined, 'dark');
    seedProjectFile(JSON.stringify(project));
    await renderApp();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('启动时按上次打开的项目文件把内容读回来', async () => {
    seedProjectFile(JSON.stringify({ version: 1, name: '上次的项目', chapters: [] }));
    await renderApp();
    expect(screen.getByDisplayValue('上次的项目')).toBeTruthy();
  });
});

describe('操作记录与撤回（Ctrl+Z）', () => {
  const nameInput = () => screen.getByTitle('项目名称，也是导出文件名') as HTMLInputElement;
  const undoButton = () => screen.getByRole('button', { name: /撤回/ }) as HTMLButtonElement;
  const pressUndo = () => fireEvent.keyDown(window, { key: 'z', ctrlKey: true });

  it('顶部「撤回」按钮默认禁用；编辑后可用，Ctrl+Z 能逐步撤回', async () => {
    await renderApp();
    expect(undoButton().disabled).toBe(true);
    expect(undoButton().title).toContain('没有可以撤回的操作');

    fireEvent.change(nameInput(), { target: { value: '第一步' } });
    fireEvent.change(nameInput(), { target: { value: '第二步' } });
    expect(undoButton().disabled).toBe(false);
    expect(undoButton().title).toContain('还可撤回 2 步');

    pressUndo();
    expect(nameInput().value).toBe('第一步');
    expect(screen.getByText('已撤回上一步，还可撤回 1 步')).toBeTruthy();

    fireEvent.click(undoButton());
    expect(nameInput().value).toBe('未命名项目');
    expect(screen.getByText('已撤回上一步')).toBeTruthy();
    expect(undoButton().disabled).toBe(true);

    // 已经回到最初、没有记录时再按 Ctrl+Z 不会改坏内容
    pressUndo();
    expect(nameInput().value).toBe('未命名项目');
  });

  it('设置里能调撤回步数（默认 20，1–100），调小立即裁剪旧记录并记在本机', async () => {
    await renderApp();
    fireEvent.change(nameInput(), { target: { value: '改 1' } });
    fireEvent.change(nameInput(), { target: { value: '改 2' } });
    fireEvent.change(nameInput(), { target: { value: '改 3' } });
    expect(undoButton().title).toContain('还可撤回 3 步');

    fireEvent.click(within(rail()).getByText('设置'));
    const steps = screen.getByLabelText('撤回步数') as HTMLInputElement;
    expect(steps.value).toBe('20');

    fireEvent.change(steps, { target: { value: '2' } });
    expect(steps.value).toBe('2');
    expect(undoButton().title).toContain('还可撤回 2 步');
    expect(
      (JSON.parse(window.localStorage.getItem('storymaker.settings.v1') ?? '{}') as {
        undoSteps?: number;
      }).undoSteps,
    ).toBe(2);

    // 调小后最旧的「未命名项目」已被裁掉：只能依次回到 改 2 → 改 1，回不到最初
    pressUndo();
    expect(nameInput().value).toBe('改 2');
    pressUndo();
    expect(nameInput().value).toBe('改 1');
    pressUndo();
    expect(nameInput().value).toBe('改 1');
  });

  it('设置里的撤回步数输入会夹在 1–100', async () => {
    await renderApp();
    fireEvent.click(within(rail()).getByText('设置'));
    const steps = screen.getByLabelText('撤回步数') as HTMLInputElement;
    expect(steps.value).toBe('20');

    fireEvent.change(steps, { target: { value: '999' } });
    expect(steps.value).toBe('100');
    fireEvent.change(steps, { target: { value: '0' } });
    expect(steps.value).toBe('1');
    fireEvent.change(steps, { target: { value: '8' } });
    expect(steps.value).toBe('8');
  });

  it('按设置保留最近 N 步：把上限设为 2 后连改 3 次，只能撤回 2 步', async () => {
    window.localStorage.setItem(
      'storymaker.settings.v1',
      JSON.stringify({ ...DEFAULT_SETTINGS, undoSteps: 2 }),
    );
    await renderApp();
    fireEvent.change(nameInput(), { target: { value: 'v1' } });
    fireEvent.change(nameInput(), { target: { value: 'v2' } });
    fireEvent.change(nameInput(), { target: { value: 'v3' } });
    expect(undoButton().title).toContain('还可撤回 2 步');

    pressUndo();
    expect(nameInput().value).toBe('v2');
    pressUndo();
    expect(nameInput().value).toBe('v1');
    expect(undoButton().disabled).toBe(true);
    pressUndo();
    expect(nameInput().value).toBe('v1');
  });

  it('改主题这类界面设置不占撤回步数，撤回内容也不会把主题改回去', async () => {
    const seeded = seedProjectFile(JSON.stringify(createEmptyProject()));
    await renderApp();
    fireEvent.change(nameInput(), { target: { value: '改过名' } });
    fireEvent.click(within(rail()).getByText('设置'));
    expect(undoButton().title).toContain('还可撤回 1 步');

    fireEvent.click(screen.getByText('深色'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(undoButton().title).toContain('还可撤回 1 步');

    pressUndo();
    expect(nameInput().value).toBe('未命名项目');
    // 主题（html 上的属性 + 设置页选中态）保持深色，不跟着内容快照倒回浅色
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: '深色' }).getAttribute('aria-pressed')).toBe('true');
    expect(undoButton().disabled).toBe(true);

    // 写回的项目文件里也是：内容已撤回，但 ui.theme 仍是深色
    await waitFor(
      () => {
        const saved = JSON.parse(seeded.disk.get(DEFAULT_PROJECT_PATH) ?? '{}') as {
          name?: string;
          ui?: { theme?: string };
        };
        expect(saved.name).toBe('未命名项目');
        expect(saved.ui?.theme).toBe('dark');
      },
      { timeout: 3000 },
    );
  });

  it('确认框开着时 Ctrl+Z 不会在背后撤回；删除后能撤回恢复，并提示可用 Ctrl+Z', async () => {
    await renderApp();
    fireEvent.change(nameInput(), { target: { value: '改过名' } });

    fireEvent.click(screen.getAllByTitle('删除本章')[0]);
    expect(screen.getByText(/可以用 Ctrl\+Z 撤回/)).toBeTruthy();
    pressUndo();
    // 确认框还开着，背后的项目名不能被撤回去
    expect(nameInput().value).toBe('改过名');
    fireEvent.click(screen.getByText('取消'));
    expect(nameInput().value).toBe('改过名');

    // 确认删除章节后再撤回：章节回来了，上一步改名仍然保留
    fireEvent.click(screen.getAllByTitle('删除本章')[0]);
    fireEvent.click(screen.getByText('确定'));
    expect(screen.queryByText('序章')).toBeNull();
    pressUndo();
    expect(screen.getByText('序章')).toBeTruthy();
    expect(nameInput().value).toBe('改过名');
  });

  it('换项目文件后清空撤回记录：新项目里的 Ctrl+Z 不会回到上一个项目', async () => {
    await renderApp();
    fireEvent.change(nameInput(), { target: { value: '旧项目改过' } });
    host.nextOpen = {
      filePath: 'D:\\策划\\另一个.json',
      content: JSON.stringify(createEmptyProject('另一个项目')),
    };

    fireEvent.click(screen.getByTitle('项目文件：新建 / 打开 / 保存 / 另存为'));
    fireEvent.click(screen.getByRole('button', { name: '打开项目' }));
    fireEvent.click(screen.getByText('确定'));
    await screen.findByDisplayValue('另一个项目');

    expect(undoButton().disabled).toBe(true);
    pressUndo();
    expect(nameInput().value).toBe('另一个项目');
  });
});

describe('脚本块与三种类型的行', () => {
  /** 列表里每一行的类型标签与对话 ID */
  const rows = (container: HTMLElement) => ({
    kinds: [...container.querySelectorAll('.line-card .type-tag')].map((el) => el.textContent),
    // 序号在对话块外面（最左侧一列），所以不从 .line-card 里找
    seqs: [...container.querySelectorAll('.line-seq')].map((el) => el.textContent),
  });

  it('拖入「选项」行：默认带一个选项，ID 接着上一行连续编号', async () => {
    const { container } = await renderApp();
    dropBlock('选项');

    expect(rows(container)).toEqual({ kinds: ['对话', '选项'], seqs: ['1', '2'] });
    // 选项 ID 是所属行 ID 加字母后缀
    expect(screen.getByText('Dia_ch01_001-2A')).toBeTruthy();
    expect(screen.getByTitle('第一级：目标段落')).toBeTruthy();
  });

  it('把块拖到某一行上，就插在那一行之后', async () => {
    const { container } = await renderApp();
    dropBlock('指令', container.querySelector('[data-line-uid]') as HTMLElement);
    expect(rows(container).kinds).toEqual(['对话', '指令']);
  });

  it('「指令」行只放一条指令：先只摆主指令下拉，选完才出分支与参数', async () => {
    await renderApp();
    dropBlock('指令');

    // 一行只有一条指令，没有"再加一条"的按钮，也没有手写原文的输入框
    expect(screen.getByTitle('选择指令（主指令）')).toBeTruthy();
    expect(screen.queryByText('＋ 新增指令')).toBeNull();
    // 还没选主指令时，只有一个「选择指令…」的占位项
    const select = screen.getByTitle('选择指令（主指令）') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect([...select.options].map((option) => option.value)).toContain('剧情');
  });

  it('老格式的指令打开就迁成新写法，下拉里能正常显示', async () => {
    const project = createEmptyProject();
    project.chapters[0].groups[0].lines = [
      { ...dialogueLine('a1', 'Dia_ch01_001-1', ''), kind: '指令', command: '剧情.音效# S_1' },
    ];
    seedProjectFile(JSON.stringify(project));

    const { container } = await renderApp();

    // 主指令 / 分支 / 参数都按新写法显示出来
    expect((screen.getByTitle('选择指令（主指令）') as HTMLSelectElement).value).toBe('剧情');
    expect((screen.getByTitle('分支') as HTMLSelectElement).value).toBe('音效');
    const label = [...container.querySelectorAll('.command-param-name')].find(
      (el) => el.textContent === '音效',
    );
    const input = label?.parentElement?.querySelector('select') as HTMLSelectElement;
    expect(input.value).toBe('S_1');
  });

  it('字典里没有这条指令时，把原文亮出来，不藏起来', async () => {
    const project = createEmptyProject();
    // 已经是新写法，但字典里删掉了「剧情 / 拍摄」这一条
    project.chapters[0].groups[0].lines = [
      { ...dialogueLine('a1', 'Dia_ch01_001-1', ''), kind: '指令', command: '剧情|拍摄|参数1:CAM_1' },
    ];
    seedProjectFile(JSON.stringify(project));

    const { container } = await renderApp();

    expect(container.querySelector('.command-raw')?.textContent).toBe('剧情|拍摄|参数1:CAM_1');
  });

  it('行可以删除', async () => {
    await renderApp();
    dropBlock('指令');
    expect(screen.getAllByText('删除')).toHaveLength(2);

    fireEvent.click(screen.getAllByText('删除')[1]);
    expect(screen.getAllByText('删除')).toHaveLength(1);
  });

  it('备注：点开能写，写过的条目标出来，悬浮时显示内容', async () => {
    await renderApp();
    fireEvent.click(screen.getByText('备注'));

    const input = screen.getByPlaceholderText('例如：这句要等 BGM 淡出后再进');
    fireEvent.change(input, { target: { value: '等 BGM 淡出再进' } });

    const button = screen.getByText('备注');
    expect(button.className).toContain('has-note');
    expect(button.getAttribute('data-note')).toBe('等 BGM 淡出再进');
  });

  it('单击脚本块直接加到最后一行', async () => {
    const { container } = await renderApp();
    clickBlock('选项');
    expect(rows(container)).toEqual({
      kinds: ['对话', '选项'],
      seqs: ['1', '2'],
    });
  });

  it('「选项」行的字段顺序：选项文本 → 跳转目标 → 出现条件 → 可用条件', async () => {
    const { container } = await renderApp();
    dropBlock('选项');

    const labels = [...container.querySelectorAll('.option-item .field > span')].map(
      (el) => el.textContent,
    );
    // 选项的「结果」已经下线：选完要执行指令就让选项跳到那个段落
    expect(labels).toEqual(['选项文本（中文）', '跳转目标', '出现条件', '可用条件']);
  });

  it('拖到两行之间的分界线上也能插入（不必躲开那条线）', async () => {
    const { container } = await renderApp();
    clickBlock('指令');
    expect(rows(container).kinds).toEqual(['对话', '指令']);

    stubCardRects(container);

    const list = container.querySelector('.line-list') as HTMLElement;
    const dataTransfer = blockTransfer('对话');
    // clientY = 100 正好是那条横线所在的位置
    fireDrag('dragover', list, dataTransfer, 100);
    fireDrag('drop', list, dataTransfer, 100);

    expect(rows(container).kinds).toEqual(['对话', '对话', '指令']);
  });

  it('整行空白处都能按住拖动排序', async () => {
    const { container } = await renderApp();
    clickBlock('指令');
    stubCardRects(container);

    const list = container.querySelector('.line-list') as HTMLElement;
    const cards = [...container.querySelectorAll('.line-card')] as HTMLElement[];

    // 从第二行的空白处起拖（没有先点进任何输入框）
    fireEvent.dragStart(cards[1], { dataTransfer: rowTransfer() });
    expect(cards[1].className).toContain('dragging');

    // 丢到最上面
    fireDrag('dragover', list, rowTransfer(), 0);
    fireDrag('drop', list, rowTransfer(), 0);
    expect(rows(container).kinds).toEqual(['指令', '对话']);
  });

  it('在输入框里起拖是选文字，不会把整行搬走', async () => {
    const { container } = await renderApp();
    clickBlock('指令');
    const card = container.querySelector('.line-card') as HTMLElement;
    const textarea = card.querySelector('textarea') as HTMLTextAreaElement;

    fireEvent.mouseDown(textarea);
    fireEvent.dragStart(card, { dataTransfer: rowTransfer() });

    expect(card.className).not.toContain('dragging');
  });

  it('正在编辑的行会整块换色', async () => {
    const { container } = await renderApp();
    const card = container.querySelector('.line-card') as HTMLElement;
    const textarea = card.querySelector('textarea') as HTMLTextAreaElement;

    fireEvent.focusIn(textarea);
    expect(card.className).toContain('editing');

    fireEvent.focusOut(textarea);
    expect(card.className).not.toContain('editing');
  });

  it('切模块回来之后，主指令 / 分支 / 参数仍然显示选好的项', async () => {
    const { container } = await renderApp();

    // 先加个角色，参数里才有角色可选
    openCharacters();
    fireEvent.click(screen.getByText(/新增角色/));
    fireEvent.click(within(rail()).getByText('剧情'));

    dropBlock('指令');
    // 第一步：只选主指令
    const headSelect = screen.getByTitle('选择指令（主指令）') as HTMLSelectElement;
    fireEvent.change(headSelect, { target: { value: '剧情' } });
    // 该主指令有分支 → 出现分支下拉
    const branchSelect = screen.getByTitle('分支') as HTMLSelectElement;
    fireEvent.change(branchSelect, { target: { value: '演出' } });

    /** 按参数名找到那一格控件（标题里带说明，这里只认名字） */
    const paramControl = (name: string): HTMLSelectElement => {
      const label = [...container.querySelectorAll('.command-param-name')].find(
        (el) => el.textContent === name,
      );
      return label?.parentElement?.querySelector('select') as HTMLSelectElement;
    };

    // 参数按字典顺序出来：角色（必填）
    const roleSelect = paramControl('角色');
    const pickedRole = roleSelect.value;
    expect(pickedRole).not.toBe('');
    expect(roleSelect.selectedOptions[0].textContent).toContain('CHA_角色1');

    // 切走再回来：按指令文本重新解析出来
    openCharacters();
    fireEvent.click(within(rail()).getByText('剧情'));

    expect((screen.getByTitle('选择指令（主指令）') as HTMLSelectElement).value).toBe('剧情');
    expect((screen.getByTitle('分支') as HTMLSelectElement).value).toBe('演出');
    expect(paramControl('角色').value).toBe(pickedRole);
  });
});

describe('章节流程图与分栏', () => {
  /** 两个段落，段落 001 的选项跳到段落 002 */
  function seedJumpProject(): void {
    seedProjectFile(
      JSON.stringify({
        version: 1,
        name: '流程测试',
        characters: [
          {
            uid: 'ch1',
            id: 'CHA_旁白',
            name: '旁白',
            textBoxUid: 'box-1',
            aliases: [],
            expressions: [],
            actions: [],
          },
        ],
        textBoxes: [{ uid: 'box-1', id: 'TB_旁白', name: '旁白框' }],
        items: [],
        quests: [],
        images: [],
        sounds: [],
        commands: [],
        variables: [],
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
                lines: [
                  {
                    uid: 'l1',
                    readableId: 'Dia_ch01_001-1',
                    kind: '选项',
                    characterId: '',
                    displayAliasUid: '',
                    text: { zh: '', en: '', ja: '' },
                    autoAdvance: false,
                    command: '',
                    optionIds: ['o1'],
                    note: '',
                  },
                ],
                options: [
                  {
                    uid: 'o1',
                    readableId: 'Dia_ch01_001-1A',
                    text: { zh: '去码头', en: '', ja: '' },
                    nextId: 'l2',
                    appearConditions: [],
                    enableConditions: [],
                    results: [],
                  },
                ],
              },
              {
                uid: 'g2',
                id: '002',
                title: '码头',
                lines: [
                  {
                    uid: 'l2',
                    readableId: 'Dia_ch01_002-1',
                    kind: '对话',
                    characterUid: 'ch1',
                    displayAliasUid: '',
                    text: { zh: '海风很大', en: '', ja: '' },
                    autoAdvance: false,
                    command: '',
                    optionIds: [],
                    note: '',
                  },
                ],
                options: [],
              },
            ],
          },
        ],
      }),
      'D:\\策划\\流程测试.json',
    );
  }

  it('每个段落一个块，选项跳转连成一条带标签的线', async () => {
    seedJumpProject();
    const { container } = await renderApp();
    openFlowTab();

    const blocks = [...container.querySelectorAll('.flow-block-title')].map((el) => el.textContent);
    expect(blocks).toEqual(['开场', '码头']);
    expect(container.querySelectorAll('.flow-line')).toHaveLength(1);
    // 线中间那个标签就是选项文本（选项编辑器里也有同样的文字，所以按类名取）
    expect(container.querySelector('.flow-edge-label')?.textContent).toBe('去码头');
  });

  it('点流程图上的选项标签跳到那个选项', async () => {
    seedJumpProject();
    const { container } = await renderApp();
    openFlowTab();

    // 先切到段落 002，让列表停在别处
    fireEvent.click(screen.getByTitle('打开「码头」的对话列表'));
    expect(container.querySelector('.line-card')?.getAttribute('data-line-uid')).toBe('l2');

    fireEvent.click(screen.getByTitle(/去码头/));
    expect(container.querySelector('.line-card')?.getAttribute('data-line-uid')).toBe('l1');
    expect(container.querySelector('.option-item.flash')).toBeTruthy();
  });

  it('拖左侧分隔线改变合并面板的宽度', async () => {
    seedJumpProject();
    // 面板宽度上限跟着窗口走，给一个够宽的窗口才拖得到 640
    const original = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 1600, configurable: true });
    try {
      const { container } = await renderApp();

      expect((container.querySelector('.story-outline') as HTMLElement).style.width).toBe('560px');

      const handle = container.querySelector('.outline-handle') as HTMLElement;
      fireEvent.pointerDown(handle, { clientX: 560 });
      fireEvent.pointerMove(window, { clientX: 640 });
      fireEvent.pointerUp(window);

      expect((container.querySelector('.story-outline') as HTMLElement).style.width).toBe('640px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: original, configurable: true });
    }
  });

  it('可以收起预览（标题栏保留），再展开接着看', async () => {
    seedJumpProject();
    const { container } = await renderApp();
    expect(container.querySelector('.outline-preview')).not.toBeNull();

    // 先播一段
    fireEvent.click(screen.getByTitle('从「码头」的第一句开始预览'));
    expect(container.querySelector('.preview-textbox-text[data-content="line"]')?.textContent).toBe('海风很大');

    // 收起：面板和标题栏都在，只是画面 / 控制条藏起来
    fireEvent.click(screen.getByTitle('收起预览面板，把地方让给流程图'));
    expect(container.querySelector('.outline-preview')).not.toBeNull();
    expect(container.querySelector('.preview-textbox-text[data-content="line"]')).toBeNull();
    expect(screen.getByText('展开 ⏷')).toBeTruthy();

    // 展开后播放状态还在，能接着看
    fireEvent.click(screen.getByText('展开 ⏷'));
    expect(container.querySelector('.preview-textbox-text[data-content="line"]')?.textContent).toBe('海风很大');
  });

  it('对话列表每行的「预览」从这一行开始播，并描边高亮那一行', async () => {
    seedJumpProject();
    const { container } = await renderApp();

    openFlowTab();
    fireEvent.click(screen.getByTitle('打开「码头」的对话列表'));

    fireEvent.click(screen.getByTitle('从这一行开始预览'));
    expect(container.querySelector('.preview-textbox-text[data-content="line"]')?.textContent).toBe('海风很大');
    expect(container.querySelector('.line-card.previewing')?.getAttribute('data-line-uid')).toBe(
      'l2',
    );
  });

  it('锁定到对话：选项跳到别的段落时，对话列表跟着切过去并高亮', async () => {
    seedJumpProject();
    const { container } = await renderApp();

    // 从「开场」第一行播：那一行是选项
    fireEvent.click(screen.getByTitle('从「开场」的第一句开始预览'));
    expect(container.querySelector('.preview-option')).not.toBeNull();

    fireEvent.click(container.querySelector('.preview-option') as HTMLElement);

    expect(container.querySelector('.preview-textbox-text[data-content="line"]')?.textContent).toBe('海风很大');
    expect(container.querySelector('.editor-head h2')?.textContent).toContain('码头');
    expect(container.querySelector('.line-card.previewing')?.getAttribute('data-line-uid')).toBe(
      'l2',
    );
  });

  it('关掉「锁定到对话」后，预览跳段不会抢走对话列表', async () => {
    seedJumpProject();
    const { container } = await renderApp();

    // 先开播，锁定框这时才在面板下方出现
    fireEvent.click(screen.getByTitle('从「开场」的第一句开始预览'));
    const lock = screen.getByRole('checkbox', { name: '锁定到对话' }) as HTMLInputElement;
    expect(lock.checked).toBe(true);
    fireEvent.click(lock);

    fireEvent.click(container.querySelector('.preview-option') as HTMLElement);

    expect(container.querySelector('.preview-textbox-text[data-content="line"]')?.textContent).toBe('海风很大');
    // 列表还停在「开场」，也没有那一行可以高亮
    expect(container.querySelector('.editor-head h2')?.textContent).toContain('开场');
    expect(container.querySelector('.line-card.previewing')).toBeNull();
  });

  it('结束预览后画面与高亮一起清掉', async () => {
    seedJumpProject();
    const { container } = await renderApp();

    fireEvent.click(screen.getByTitle('从「码头」的第一句开始预览'));
    expect(container.querySelector('.line-card.previewing')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '结束预览' }));
    expect(container.querySelector('.preview-textbox-text[data-content="line"]')).toBeNull();
    expect(container.querySelector('.line-card.previewing')).toBeNull();
  });

  it('点 ✎ 能改章节名和段落名（侧边栏）', async () => {
    seedJumpProject();
    const { container } = await renderApp();

    fireEvent.click(screen.getByTitle('重命名章节「序章」'));
    const chapterInput = container.querySelector('.tree-chapter .rename-input') as HTMLInputElement;
    fireEvent.change(chapterInput, { target: { value: '序章改名' } });
    fireEvent.keyDown(chapterInput, { key: 'Enter' });

    expect(container.querySelector('.tree-chapter .chapter-title')?.textContent).toBe('序章改名');
    // 流程图标题跟着一起变（切过去看）
    openFlowTab();
    expect(screen.getByText('序章改名 · 段落流程')).toBeTruthy();
    openTreeTab();

    // 页签切回来时侧边栏是重新挂载的，要重新取
    const tree = within(container.querySelector('.sidebar') as HTMLElement);
    fireEvent.click(tree.getByTitle('重命名段落「开场」'));
    const groupInput = container.querySelector('.tree-group .rename-input') as HTMLInputElement;
    fireEvent.change(groupInput, { target: { value: '开场改名' } });
    fireEvent.keyDown(groupInput, { key: 'Enter' });

    expect(container.querySelector('.tree-group .group-title')?.textContent).toBe('开场改名');
    openFlowTab();
    expect(container.querySelector('.flow-block-title')?.textContent).toBe('开场改名');
  });

  it('流程图块里也能改名、写段落注释', async () => {
    seedJumpProject();
    const { container } = await renderApp();
    openFlowTab();
    const block = container.querySelectorAll('.flow-block')[0] as HTMLElement;

    // 改名：回车生效
    fireEvent.click(within(block).getByTitle('重命名段落「开场」'));
    const nameInput = container.querySelector('.flow-block .rename-input') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: '开场（图上改的）' } });
    fireEvent.keyDown(nameInput, { key: 'Enter' });
    expect(container.querySelector('.flow-block-title')?.textContent).toBe('开场（图上改的）');

    // 侧边栏（另一个页签）也同步
    openTreeTab();
    expect(container.querySelector('.tree-group .group-title')?.textContent).toBe('开场（图上改的）');

    // 写注释：失焦保存，块上直接显示出来
    openFlowTab();
    fireEvent.click(within(container.querySelectorAll('.flow-block')[0] as HTMLElement).getByTitle('加段落注释'));
    const noteInput = container.querySelector('.flow-block-note-input') as HTMLTextAreaElement;
    fireEvent.change(noteInput, { target: { value: '这里要接一场雨戏' } });
    fireEvent.blur(noteInput);
    expect(container.querySelector('.flow-block-note')?.textContent).toBe('这里要接一场雨戏');
  });

  it('段落注释写长了，块会跟着变高', async () => {
    const { container } = await renderApp();
    openFlowTab();
    const block = container.querySelector('.flow-block') as HTMLElement;
    const baseHeight = Number.parseInt(block.style.minHeight, 10);

    fireEvent.click(within(block).getByTitle('加段落注释'));
    const noteInput = container.querySelector('.flow-block-note-input') as HTMLTextAreaElement;
    fireEvent.change(noteInput, {
      target: { value: '这是一段很长的段落注释，用来看块会不会随着内容自动向下延伸，而不是把文字截掉。' },
    });
    fireEvent.blur(noteInput);

    const height = Number.parseInt(
      (container.querySelector('.flow-block') as HTMLElement).style.minHeight,
      10,
    );
    expect(height).toBeGreaterThan(baseHeight);
  });

  it('改名字时 Esc 取消，空名字不生效', async () => {
    seedJumpProject();
    const { container } = await renderApp();
    const sidebar = within(container.querySelector('.sidebar') as HTMLElement);

    fireEvent.click(sidebar.getByTitle('重命名段落「开场」'));
    const input = container.querySelector('.tree-group .rename-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '不要这个名字' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(container.querySelector('.tree-group .group-title')?.textContent).toBe('开场');

    fireEvent.click(sidebar.getByTitle('重命名段落「开场」'));
    const again = container.querySelector('.tree-group .rename-input') as HTMLInputElement;
    fireEvent.change(again, { target: { value: '   ' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    expect(container.querySelector('.tree-group .group-title')?.textContent).toBe('开场');
  });

  it('鼠标悬浮某条选项线时它加粗，其他线淡化，两端段落块保持清楚', async () => {
    seedJumpProject();
    const { container } = await renderApp();
    openFlowTab();

    const board = () => container.querySelector('.flow-board') as HTMLElement;
    const label = container.querySelector('.flow-edge-label') as HTMLElement;
    expect(board().className).not.toContain('dimming');

    fireEvent.mouseEnter(label);
    expect(board().className).toContain('dimming');
    expect(container.querySelector('.flow-edge-label')?.className).toContain('active');
    // SVG 元素的 className 不是字符串，要用 getAttribute
    expect(container.querySelector('.flow-line')?.getAttribute('class')).toContain('active');
    // 线两端的段落块（开场、码头）保持清楚，其他块被淡化
    const highlighted = [...container.querySelectorAll('.flow-block')].filter((block) =>
      block.className.includes('active'),
    );
    expect(highlighted.map((block) => block.getAttribute('data-block-uid'))).toEqual(['g1', 'g2']);

    fireEvent.mouseLeave(label);
    expect(board().className).not.toContain('dimming');
  });

  it('鼠标悬浮段落块时，与它有关的选项线高亮', async () => {
    seedJumpProject();
    const { container } = await renderApp();
    openFlowTab();

    // 悬停「码头」（只有一条线指向它）
    const target = container.querySelectorAll('.flow-block')[1] as HTMLElement;
    fireEvent.mouseEnter(target);

    expect(container.querySelector('.flow-line')?.getAttribute('class')).toContain('active');
    const highlighted = [...container.querySelectorAll('.flow-block')].filter((block) =>
      block.className.includes('active'),
    );
    expect(highlighted).toHaveLength(2); // 自己 + 线另一端的「开场」

    fireEvent.mouseLeave(target);
    expect(container.querySelector('.flow-line')?.getAttribute('class')).not.toContain('active');
  });

  it('跳转目标下拉只列本章的段落', async () => {    await renderApp();
    fireEvent.click(screen.getByText('＋ 章节'));
    dropBlock('选项');

    const groupSelect = screen.getByTitle('第一级：目标段落') as HTMLSelectElement;
    expect([...groupSelect.options].map((option) => option.textContent)).toEqual([
      '（继续对话）',
      '（对话结束）',
      '序章 / 开场',
    ]);
  });
});

describe('对话列表的批量编辑', () => {
  const WORDS = ['第一句', '第二句', '第三句', '第四句', '第五句'];

  /** 段落 001 若干行，段落 002 一行，够试勾选、连选、拖动、移动与删除 */
  function lineOf(uid: string, readableId: string, zh: string): Line {
    return {
      uid,
      readableId,
      kind: '对话',
      characterUid: '',
      displayAliasUid: '',
      text: { zh, en: '', ja: '' },
      autoAdvance: false,
      command: '',
      specialContent: null,
      jumpGroupUid: null,
      jumpConditions: [],
      optionIds: [],
      note: '',
    };
  }

  function seedBatchProject(count = 3): void {
    const project = createEmptyProject();
    const chapter = project.chapters[0];
    chapter.groups[0].lines = Array.from({ length: count }, (_, index) =>
      lineOf(`l${index + 1}`, `Dia_ch01_001-${index + 1}`, WORDS[index]),
    );
    chapter.groups.push({
      uid: 'g2',
      id: '002',
      title: '码头',
      note: '',
      lines: [lineOf('m1', 'Dia_ch01_002-1', '码头的一句')],
      options: [],
    });
    seedProjectFile(JSON.stringify(project));
  }

  /** 进入批量编辑模式 */
  async function openBatch(): Promise<HTMLElement> {
    const { container } = await renderApp();
    expect(container.querySelectorAll('.line-select')).toHaveLength(0);
    fireEvent.click(screen.getByText('批量编辑'));
    return container.querySelector('.list-pane') as HTMLElement;
  }

  /** 列表里每行勾没勾上 */
  function checkedOf(pane: HTMLElement): boolean[] {
    return [...pane.querySelectorAll('.line-select')].map((box) => (box as HTMLInputElement).checked);
  }

  /** 列表里每行的中文台词，按当前顺序 */
  function wordsOf(pane: HTMLElement): string[] {
    return [...pane.querySelectorAll('.line-card textarea')].map(
      (area) => (area as HTMLTextAreaElement).value,
    );
  }

  it('点「批量编辑」后每行左边出现选择框，勾中的行整块高亮', async () => {
    seedBatchProject();
    const pane = await openBatch();

    const boxes = pane.querySelectorAll('.line-select');
    expect(boxes).toHaveLength(3);

    fireEvent.click(boxes[1]);
    expect(pane.querySelectorAll('.line-row')[1].className).toContain('selected');
    expect(screen.getByText('已选 1 / 3 行')).toBeTruthy();

    // 再点一次就是取消勾选
    fireEvent.click(pane.querySelectorAll('.line-select')[1]);
    expect(pane.querySelectorAll('.line-row')[1].className).not.toContain('selected');

    // 退出批量编辑后选择框收起来
    fireEvent.click(screen.getByText('退出批量编辑'));
    expect(pane.querySelectorAll('.line-select')).toHaveLength(0);
  });

  it('「全选」勾上当前段落的每一行', async () => {
    seedBatchProject();
    const pane = await openBatch();

    fireEvent.click(screen.getByText('全选'));
    expect(screen.getByText('已选 3 / 3 行')).toBeTruthy();
    expect(
      [...pane.querySelectorAll('.line-row')].every((row) => row.className.includes('selected')),
    ).toBe(true);
  });

  it('「取消选择」清掉勾选，但留在批量编辑模式里', async () => {
    seedBatchProject();
    const pane = await openBatch();

    fireEvent.click(screen.getByText('全选'));
    expect(screen.getByText('已选 3 / 3 行')).toBeTruthy();

    fireEvent.click(screen.getByText('取消选择'));
    expect(screen.getByText('已选 0 / 3 行')).toBeTruthy();
    // 还在批量模式：每行的选择框没收起来（跟「退出批量编辑」不是一回事）
    expect(pane.querySelectorAll('.line-select').length).toBeGreaterThan(0);
  });

  it('「移动至」弹窗里选目标段落，再选插到开头或末尾', async () => {
    seedBatchProject();
    const pane = await openBatch();

    fireEvent.click(pane.querySelectorAll('.line-select')[1]);
    fireEvent.click(screen.getByText('移动至'));

    // 弹窗里两级下拉 + 两个竖排按钮
    const groupSelect = screen.getByTitle('目标段落（该章节内）') as HTMLSelectElement;
    expect(screen.getByTitle('目标章节')).toBeTruthy();
    expect(screen.getByText('移动 1 行到')).toBeTruthy();
    expect(screen.getByText('插入到开头')).toBeTruthy();
    expect(screen.getByText('插入到末尾')).toBeTruthy();

    const dock = [...groupSelect.options].find((option) => option.textContent?.startsWith('码头'));
    fireEvent.change(groupSelect, { target: { value: dock?.value ?? '' } });
    fireEvent.click(screen.getByText('插入到开头'));

    // 搬走的那行不在当前列表里了，留下的两行编号接着排
    expect(pane.querySelectorAll('.line-card')).toHaveLength(2);
    expect(
      [...pane.querySelectorAll('.line-seq')].map((seq) => seq.getAttribute('title')),
    ).toEqual(['对话 ID：Dia_ch01_001-1', '对话 ID：Dia_ch01_001-2']);

    // 切到「码头」：插到了开头，ID 按新段落重排
    openFlowTab();
    fireEvent.click(screen.getByTitle('打开「码头」的对话列表'));
    expect(
      [...document.querySelectorAll('.list-pane .line-card textarea')].map(
        (area) => (area as HTMLTextAreaElement).value,
      ),
    ).toEqual(['第二句', '码头的一句']);
    expect(
      [...document.querySelectorAll('.list-pane .line-seq')].map((seq) => seq.getAttribute('title')),
    ).toEqual(['对话 ID：Dia_ch01_002-1', '对话 ID：Dia_ch01_002-2']);
  });

  it('「移动至」弹窗选「插入到末尾」时追加在目标段落后面', async () => {
    seedBatchProject();
    const pane = await openBatch();

    fireEvent.click(pane.querySelectorAll('.line-select')[1]);
    fireEvent.click(screen.getByText('移动至'));

    const groupSelect = screen.getByTitle('目标段落（该章节内）') as HTMLSelectElement;
    const dock = [...groupSelect.options].find((option) => option.textContent?.startsWith('码头'));
    fireEvent.change(groupSelect, { target: { value: dock?.value ?? '' } });
    fireEvent.click(screen.getByText('插入到末尾'));

    openFlowTab();
    fireEvent.click(screen.getByTitle('打开「码头」的对话列表'));
    expect(
      [...document.querySelectorAll('.list-pane .line-card textarea')].map(
        (area) => (area as HTMLTextAreaElement).value,
      ),
    ).toEqual(['码头的一句', '第二句']);
  });

  it('「批量删除」要先确认，取消不动、确定才删干净', async () => {
    seedBatchProject();
    const pane = await openBatch();

    fireEvent.click(screen.getByText('全选'));
    fireEvent.click(screen.getByText('批量删除'));
    expect(screen.getByText(/确定删除勾选的 3 行吗/)).toBeTruthy();

    fireEvent.click(screen.getByText('取消'));
    expect(pane.querySelectorAll('.line-card')).toHaveLength(3);

    fireEvent.click(screen.getByText('批量删除'));
    fireEvent.click(screen.getByText('确定'));
    expect(pane.querySelectorAll('.line-card')).toHaveLength(0);
    expect(pane.querySelector('.line-empty')).toBeTruthy();
  });

  it('点条目左边整块区域（含段内序号）也能勾选／取消', async () => {
    seedBatchProject();
    const pane = await openBatch();

    const areas = pane.querySelectorAll('.line-select-area');
    expect(areas).toHaveLength(3);
    // 选择框和序号都在这块区域里，点哪儿都算
    expect(areas[1].querySelector('.line-select')).toBeTruthy();
    expect(areas[1].querySelector('.line-seq')?.textContent).toBe('2');

    fireEvent.click(areas[1]);
    expect(checkedOf(pane)).toEqual([false, true, false]);
    expect(pane.querySelectorAll('.line-row')[1].className).toContain('selected');

    fireEvent.click(pane.querySelectorAll('.line-select-area')[1]);
    expect(checkedOf(pane)).toEqual([false, false, false]);
  });

  it('按住 Shift 点：把两次点击之间的行全部勾上，区间外已经勾着的保留', async () => {
    seedBatchProject(5);
    const pane = await openBatch();

    const areas = () => pane.querySelectorAll('.line-select-area');

    // 还没点过任何一行时，起点算第一行：Shift 点第 3 行 = 前 3 行全勾上
    fireEvent.click(areas()[2], { shiftKey: true });
    expect(checkedOf(pane)).toEqual([true, true, true, false, false]);

    // 点第 1 行、再点第 5 行（起点跟着挪到第 5 行）
    fireEvent.click(areas()[0]);
    fireEvent.click(areas()[4]);
    expect(checkedOf(pane)).toEqual([false, true, true, false, true]);

    // Shift 点第 3 行：只补上 3、4 两行，区间外的第 1、5 行保持原样
    fireEvent.click(areas()[2], { shiftKey: true });
    expect(checkedOf(pane)).toEqual([false, true, true, true, true]);

    // 退出再进来：连选起点跟着一起清，Shift 点第 3 行又回到「从第一行算起」
    fireEvent.click(screen.getByText('退出批量编辑'));
    fireEvent.click(screen.getByText('批量编辑'));
    fireEvent.click(areas()[2], { shiftKey: true });
    expect(checkedOf(pane)).toEqual([true, true, true, false, false]);
  });

  it('拖动勾中的行：整组按相对顺序搬到插入点（ABCDE 勾 C、E 拖到 A 后 = ACEBD）', async () => {
    seedBatchProject(5);
    const pane = await openBatch();
    stubCardRects(pane);

    const boxes = pane.querySelectorAll('.line-select');
    fireEvent.click(boxes[2]);
    fireEvent.click(boxes[4]);
    expect(screen.getByText('已选 2 / 5 行')).toBeTruthy();

    const list = pane.querySelector('.line-list') as HTMLElement;
    const cards = [...pane.querySelectorAll('.line-card')] as HTMLElement[];

    // 从勾中的第 3 行起拖：勾上的两行一起淡下去，提示整组都会跟着走
    fireEvent.dragStart(cards[2], { dataTransfer: rowTransfer() });
    expect(cards[2].className).toContain('dragging');
    expect(cards[4].className).toContain('dragging');

    // clientY = 100 是第 1 行与第 2 行之间的那条线
    fireDrag('dragover', list, rowTransfer(), 100);
    fireDrag('drop', list, rowTransfer(), 100);

    expect(wordsOf(pane)).toEqual(['第一句', '第三句', '第五句', '第二句', '第四句']);
    // 编号跟着新顺序重排
    expect([...pane.querySelectorAll('.line-seq')].map((seq) => seq.textContent)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);
  });

  it('拖动没有勾中的行时，只搬它自己，勾选不动', async () => {
    seedBatchProject(5);
    const pane = await openBatch();
    stubCardRects(pane);

    fireEvent.click(pane.querySelectorAll('.line-select')[1]);
    const list = pane.querySelector('.line-list') as HTMLElement;
    const cards = [...pane.querySelectorAll('.line-card')] as HTMLElement[];

    fireEvent.dragStart(cards[4], { dataTransfer: rowTransfer() });
    fireDrag('dragover', list, rowTransfer(), 0);
    fireDrag('drop', list, rowTransfer(), 0);

    expect(wordsOf(pane)).toEqual(['第五句', '第一句', '第二句', '第三句', '第四句']);
    // 勾选跟着那一行走：原来勾的是「第二句」，它现在排在第 3 位
    expect(checkedOf(pane)).toEqual([false, false, true, false, false]);
  });

  it('把勾中的行拖到流程图上的段落块：弹出同一个「移动至」弹窗，目标预先选好', async () => {
    seedBatchProject();
    const pane = await openBatch();

    fireEvent.click(pane.querySelectorAll('.line-select')[0]);
    openFlowTab();
    const block = [...document.querySelectorAll('.flow-block')].find(
      (item) => item.getAttribute('data-block-uid') === 'g2',
    ) as HTMLElement;
    expect(block).toBeTruthy();

    const linesTransfer = {
      types: [LINES_MIME],
      getData: () => '',
      setData: () => undefined,
      effectAllowed: 'move',
      dropEffect: 'move',
    };

    fireEvent.dragOver(block, { dataTransfer: linesTransfer });
    expect(block.className).toContain('drop-lines');

    fireEvent.drop(block, { dataTransfer: linesTransfer });
    expect(screen.getByText('移动 1 行到')).toBeTruthy();
    // 拖到哪个块，弹窗里的目标段落就是哪个
    expect((screen.getByTitle('目标段落（该章节内）') as HTMLSelectElement).value).toBe('g2');

    fireEvent.click(screen.getByText('插入到末尾'));
    fireEvent.click(screen.getByTitle('打开「码头」的对话列表'));
    expect(
      [...document.querySelectorAll('.list-pane .line-card textarea')].map(
        (area) => (area as HTMLTextAreaElement).value,
      ),
    ).toEqual(['码头的一句', '第一句']);
  });

  it('删掉中间一行后，段内序号立刻补上，不留空洞', async () => {
    const { container } = await renderApp();
    clickBlock('指令');
    clickBlock('指令');
    expect([...container.querySelectorAll('.line-seq')].map((seq) => seq.textContent)).toEqual([
      '1',
      '2',
      '3',
    ]);

    fireEvent.click(screen.getAllByTitle('删除这一行')[1]);

    expect(container.querySelectorAll('.line-card')).toHaveLength(2);
    expect([...container.querySelectorAll('.line-seq')].map((seq) => seq.textContent)).toEqual([
      '1',
      '2',
    ]);
    expect(
      [...container.querySelectorAll('.line-seq')].map((seq) => seq.getAttribute('title')),
    ).toEqual(['对话 ID：Dia_ch01_001-1', '对话 ID：Dia_ch01_001-2']);
  });
});

describe('「跳转到段落」脚本块', () => {
  const JUMP_TITLE = '跳转到本章的哪个段落：导出成「剧情.播放对话# 该段落第一句的对话ID」';

  it('单击块插入一条「指令」行，下拉里能选本章段落', async () => {
    const { container } = await renderApp();
    fireEvent.click(screen.getByTitle('拖到列表里插入「跳转到段落」，或单击直接加到最后一行'));

    // 块插出来的是「指令」行（导出时文本类型也是指令）
    expect(container.querySelector('.type-card-指令')).toBeTruthy();
    const select = () => screen.getByTitle(JUMP_TITLE) as HTMLSelectElement;
    expect(select().value).toBe('');
    // 只有一行的时候，下拉里就是它自己所在的这一段（插进来的这条指令也算一行）
    expect([...select().options].map((option) => option.textContent)).toEqual([
      '（选择段落）',
      '开场（2 行）',
    ]);

    // 再加一段，下拉里就能选到别的段落了
    fireEvent.click(screen.getByTitle('在本章新增段落'));
    const other = [...select().options].find((option) => option.textContent?.includes('段落 2'));
    expect(other).toBeTruthy();
    fireEvent.change(select(), { target: { value: other?.value ?? '' } });
    expect(select().value).toBe(other?.value);
  });

  it('这一行带一份「可用条件」，和选项里的可用条件是同一种填写方式', async () => {
    const { container } = await renderApp();
    fireEvent.click(screen.getByTitle('拖到列表里插入「跳转到段落」，或单击直接加到最后一行'));

    // 字段名是「可用条件」，与选项里的那栏同名
    const names = [...container.querySelectorAll('.line-field-name')].map((el) => el.textContent);
    expect(names).toContain('可用条件');

    fireEvent.click(screen.getByText('＋ 新增条件'));
    // 条件也是一样的逐级下拉：先选主指令，再按参数填
    const headSelect = screen.getByTitle('选择条件（主指令）') as HTMLSelectElement;
    fireEvent.change(headSelect, { target: { value: '任务' } });
    // 任务条件没有分支，直接出参数：任务（必填）
    const paramLabels = [...container.querySelectorAll('.command-param-name')].map(
      (el) => el.textContent,
    );
    expect(paramLabels).toEqual(['任务', '运算符', '结果']);
  });

  it('流程图里也连一条线，点它会跳到那一条对话条目', async () => {
    const project = createEmptyProject();
    const first = project.chapters[0].groups[0];
    first.lines = [
      dialogueLine('a1', 'Dia_ch01_001-1', '开场白'),
      {
        ...dialogueLine('a2', 'Dia_ch01_001-2', ''),
        kind: '指令',
        jumpGroupUid: 'g2',
      },
    ];
    project.chapters[0].groups.push({
      uid: 'g2',
      id: '002',
      title: '码头',
      note: '',
      lines: [dialogueLine('b1', 'Dia_ch01_002-1', '码头的一句')],
      options: [],
    });
    seedProjectFile(JSON.stringify(project));

    const { container } = await renderApp();
    openFlowTab();

    // 线的标签是那条指令的段内序号
    const labels = [...container.querySelectorAll('.flow-edge-label')];
    expect(labels).toHaveLength(1);
    expect(labels[0].textContent).toBe('2');

    // 先切到别的段落，再点线：应该切回来并高亮到那一条
    fireEvent.click(screen.getByTitle('打开「码头」的对话列表'));
    expect(container.querySelector('.line-card')?.getAttribute('data-line-uid')).toBe('b1');

    fireEvent.click(container.querySelector('.flow-edge-label') as HTMLElement);
    expect(container.querySelector('.line-card')?.getAttribute('data-line-uid')).toBe('a1');
    // 高亮的正是那条「跳转到段落」条目
    expect(container.querySelector('.line-card.flash')?.getAttribute('data-line-uid')).toBe('a2');
  });
});

describe('「特殊演出效果」脚本块', () => {
  const TITLE = '拖到列表里插入「特殊演出效果」，或单击直接加到最后一行';

  /** 列表里最后一张卡片上的字段名 */
  const fieldNames = (container: HTMLElement): (string | null)[] => {
    const cards = container.querySelectorAll('.line-card');
    const card = cards[cards.length - 1];
    return [...card.querySelectorAll('.line-field-name')].map((el) => el.textContent);
  };

  it('单击块插入一条「指令」行，只有两个输入框、没有指令下拉', async () => {
    const { container } = await renderApp();
    fireEvent.click(screen.getByTitle(TITLE));

    expect(container.querySelector('.type-card-指令')).toBeTruthy();
    expect(fieldNames(container)).toEqual(['脚本类型', '特殊指令名称', '指令内容', '操作']);
    // 普通「指令」行那一排字典下拉不出现
    expect(screen.queryByTitle('选择指令（主指令）')).toBeNull();
  });

  it('「特殊指令名称」拼成「特殊||特殊指令:名称」，「指令内容」存下来但不进指令', async () => {
    await renderApp();
    fireEvent.click(screen.getByTitle(TITLE));

    fireEvent.change(screen.getByPlaceholderText('例如 SP_CameraShake'), {
      target: { value: 'SP_CameraShake' },
    });
    fireEvent.change(screen.getByPlaceholderText('这条指令做什么（只给自己看，不导出）'), {
      target: { value: '屏幕震一下' },
    });

    await waitFor(() => expect(host.written.length).toBeGreaterThan(0), { timeout: 3000 });
    const saved = JSON.parse(host.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
    const lines = saved.chapters[0].groups[0].lines;
    const line = lines[lines.length - 1];
    expect(line.kind).toBe('指令');
    expect(line.command).toBe('其他|特殊|特殊指令ID:SP_CameraShake');
    expect(line.specialContent).toBe('屏幕震一下');
  });
});

describe('「延时」脚本块', () => {
  const TITLE = '拖到列表里插入「延时」，或单击直接加到最后一行';

  it('单击块插入一条「指令」行，只有一个秒数输入框', async () => {
    const { container } = await renderApp();
    fireEvent.click(screen.getByTitle(TITLE));

    expect(container.querySelector('.type-card-指令')).toBeTruthy();
    const cards = [...container.querySelectorAll('.line-card')];
    const card = cards[cards.length - 1] as HTMLElement;
    expect([...card.querySelectorAll('.line-field-name')].map((el) => el.textContent)).toEqual([
      '脚本类型',
      '秒数',
      '操作',
    ]);
    // 不出普通「指令」行的字典下拉
    expect(screen.queryByTitle('选择指令（主指令）')).toBeNull();
    expect(screen.getByPlaceholderText('例如 0.5')).toBeTruthy();
  });

  it('填了秒数就导出成「其他|延时|时长:0.5」', async () => {
    const seeded = seedProjectFile(JSON.stringify(createEmptyProject()));
    await renderApp();
    fireEvent.click(screen.getByTitle(TITLE));

    fireEvent.change(screen.getByPlaceholderText('例如 0.5'), { target: { value: '0.5' } });

    await waitFor(() => expect(seeded.written.length).toBeGreaterThan(0), { timeout: 3000 });
    const saved = JSON.parse(seeded.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
    const lines = saved.chapters[0].groups[0].lines;
    const line = lines[lines.length - 1];
    expect(line.kind).toBe('指令');
    expect(line.command).toBe('其他|延时|时长:0.5');
  });
});

describe('校验面板', () => {
  it('默认收起只显示条数，点「校验」展开，点一条问题会跳到出问题的那一行', async () => {
    const { container } = await renderApp();

    // 校验是自动跑的：还没点就已有条数，但列表是收起的
    expect(container.querySelectorAll('.issue-row')).toHaveLength(0);
    expect(container.querySelector('.issues .badge.warn')?.textContent).toBe('建议检查 2');

    fireEvent.click(screen.getByRole('button', { name: '校验' }));
    const issues = [...container.querySelectorAll('.issue-row')];
    expect(issues.length).toBeGreaterThan(0);

    fireEvent.click(issues[0]);
    expect(container.querySelector('.line-card.flash')).toBeTruthy();
  });

  it('校验结果能收起、能再展开', async () => {
    const { container } = await renderApp();

    fireEvent.click(screen.getByTitle('展开校验结果'));
    expect(container.querySelectorAll('.issue-row').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByTitle('收起校验结果'));
    expect(container.querySelectorAll('.issue-row')).toHaveLength(0);

    fireEvent.click(screen.getByTitle('展开校验结果'));
    expect(container.querySelectorAll('.issue-row').length).toBeGreaterThan(0);
  });

  it('改动之后自动重算，条数跟着变', async () => {
    const { container } = await renderApp();
    expect(container.querySelector('.issues .badge.warn')?.textContent).toBe('建议检查 2');

    // 填上台词：少一条「空台词」的建议
    fireEvent.change(screen.getByPlaceholderText('中文台词'), { target: { value: '你好。' } });
    expect(container.querySelector('.issues .badge.warn')?.textContent).toBe('建议检查 1');
  });
});

describe('本地化模块的校验条', () => {
  /** 一条有中文、缺英文日文的台词 */
  function seedUntranslated(): void {
    const project = createEmptyProject();
    project.chapters[0].groups[0].lines[0].text = { zh: '你好。', en: '', ja: '' };
    seedProjectFile(JSON.stringify(project));
  }

  it('贴在本地化界面最下方：校验自动跑好，平时只显示条数', async () => {
    seedUntranslated();
    await renderApp();
    fireEvent.click(within(rail()).getByText('本地化'));

    const panel = document.querySelector('.issues') as HTMLElement;
    expect(panel.textContent).toContain('本地化校验结果');
    expect(panel.querySelector('.badge.warn')?.textContent).toBe('建议检查 1');
    expect(panel.querySelectorAll('.issue-row')).toHaveLength(0);
  });

  it('点条目定位到本地化表里的那一行，补上译文后条数自动清零', async () => {
    seedUntranslated();
    await renderApp();
    fireEvent.click(within(rail()).getByText('本地化'));

    fireEvent.click(screen.getByRole('button', { name: '校验' }));
    const rows = [...document.querySelectorAll('.issue-row')];
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('TXT_Dia_ch01_001-1');
    expect(rows[0].textContent).toContain('缺英文、日文');

    // 点它就滚到并高亮本地化表里的那一行
    fireEvent.click(rows[0]);
    expect(document.querySelector('.locale-main tr.flash')).toBeTruthy();

    // 补上英文：还缺日文，条数不变
    const translated = screen.getAllByPlaceholderText('待翻译');
    fireEvent.change(translated[0], { target: { value: 'Hi.' } });
    expect(document.querySelector('.issues .badge.warn')?.textContent).toBe('建议检查 1');

    // 补上日文：这一条没问题了
    fireEvent.change(translated[1], { target: { value: 'こんにちは。' } });
    expect(document.querySelector('.issues .badge.ok')?.textContent).toBe('没有问题');
  });
});

describe('战斗模块', () => {
  /** 打开战斗模块 */
  async function openBattle(): Promise<void> {
    await renderApp();
    fireEvent.click(within(rail()).getByText('战斗'));
  }

  it('前缀只在导入设置里配：GA / GE 页不再摆前缀框，导入设置里五条竖着排在数据表之后', async () => {
    await openBattle();

    // 技能页 / 效果页都不再有前缀输入
    fireEvent.click(screen.getByText('技能（GA）'));
    expect(screen.queryByText('类名路径前缀')).toBeNull();
    fireEvent.click(screen.getByText('效果（GE）'));
    expect(screen.queryByText('类名路径前缀')).toBeNull();

    // 导入设置里：数据表在前，五条前缀竖着排在后面
    fireEvent.click(within(rail()).getByText('导出'));
    // 打开「Unreal导入设置」工具页
    fireEvent.click(screen.getByText('Unreal导入设置'));

    // 新建项目里还没有数据表：先加一条，方便比对顺序
    fireEvent.click(screen.getByText('＋ 新增数据表'));

    const labels = [...document.querySelectorAll('.import-prefix-wrap tbody tr')].map(
      (tr) => tr.querySelector('.prefix-name')?.textContent,
    );
    expect(labels).toEqual([
      '技能表的 GA类',
      '效果表的 GE类',
      '属性表的 属性类',
      '武器表的 武器类',
      '特殊指令表的 Command类',
      '字体表的 字体',
    ]);
    // 前缀区块排在数据表表格之后
    const table = document.querySelector('.battle-table') as HTMLElement;
    const prefixes = document.querySelector('.import-prefix-wrap') as HTMLElement;
    expect(
      table.compareDocumentPosition(prefixes) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
  it('属性表有「显示文本」与「属性类」两列，改了之后进导出预览', async () => {
    await openBattle();
    fireEvent.click(screen.getByText('＋ 新增属性'));
    fireEvent.change(screen.getByPlaceholderText('属性名'), { target: { value: '生命值' } });

    const headers = [...document.querySelectorAll('.battle-main thead th')].map(
      (th) => th.textContent,
    );
    expect(headers).toContain('显示文本');
    expect(headers).toContain('属性类');

    // 新建属性默认属性类 BP_GAS_AttributeBase
    const className = screen.getByPlaceholderText('BP_GAS_AttributeBase') as HTMLInputElement;
    expect(className.value).toBe('BP_GAS_AttributeBase');

    fireEvent.change(screen.getByPlaceholderText('界面上显示的名字（中文）'), {
      target: { value: '生命' },
    });
    fireEvent.change(className, { target: { value: 'BP_GAS_Attribute_HP' } });

    fireEvent.click(within(rail()).getByText('导出'));
    const tab = [...document.querySelectorAll('.export-nav')].find((item) =>
      item.textContent?.startsWith('GAS属性'),
    ) as HTMLElement;
    fireEvent.click(tab);
    const cells = [...document.querySelectorAll('.preview-table tbody tr.line-row td')].map(
      (td) => td.textContent,
    );
    expect(cells).toEqual([
      'GAS.属性.生命值',
      '(TagName="GAS.属性.生命值")',
      // 显示文本导出本地化 key，属性类 = 前缀 + 类名
      'TXT_Attribute_生命值',
      "/Script/Engine.BlueprintGeneratedClass'/Game/GameContent/BP/GAS/AS/AttributeBlueprint/BP_GAS_Attribute_HP.BP_GAS_Attribute_HP_C'",
    ]);
  });

  it('侧边栏有七个子模块，默认停在属性表', async () => {
    await openBattle();

    expect([...document.querySelectorAll('.battle-nav')].map((nav) => nav.textContent)).toEqual([
      '属性（AS）0',
      '事件（Event）0',
      '效果（GE）0',
      '技能（GA）0',
      '角色预设0',
      '武器0',
      'GameplayTags管理器',
    ]);
    expect(screen.getByText('属性表（AS）')).toBeTruthy();
  });

  it('新增属性后，GameplayTags 管理器里出现合成好的 Tag，备注能改', async () => {
    await openBattle();
    fireEvent.click(screen.getByText('＋ 新增属性'));
    fireEvent.change(screen.getByPlaceholderText('属性名'), { target: { value: '生命值' } });

    fireEvent.click(screen.getByText('GameplayTags管理器'));

    expect(screen.getByText('GAS.属性.生命值')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('给自己看的备注'), { target: { value: '血量' } });
    expect(screen.getByDisplayValue('血量')).toBeTruthy();
  });

  it('效果页能加修改器：属性名从属性表里选，运算符可选', async () => {
    await openBattle();
    fireEvent.click(screen.getByText('＋ 新增属性'));
    fireEvent.change(screen.getByPlaceholderText('属性名'), { target: { value: '生命值' } });

    fireEvent.click(screen.getByText('效果（GE）'));
    fireEvent.click(screen.getByText('＋ 新增效果'));
    fireEvent.click(screen.getByText('＋ 添加修改器'));

    const attribute = screen.getByTitle('属性名') as HTMLSelectElement;
    // 候选里第二项就是刚建的属性：值是 uid，显示的是属性名
    expect(attribute.options).toHaveLength(2);
    expect(attribute.options[1].textContent).toBe('生命值');
    expect(attribute.value).toBe(attribute.options[1].value);
    expect(attribute.value).not.toBe('生命值');

    fireEvent.change(screen.getByTitle('运算符'), { target: { value: '-' } });
    fireEvent.change(screen.getByPlaceholderText('参数名或数值'), { target: { value: 'Damage' } });
    expect((screen.getByTitle('运算符') as HTMLSelectElement).value).toBe('-');
  });

  it('技能页的锁定 GA 与监听事件是多选，勾完按钮上能看到选了谁', async () => {
    await openBattle();

    // 两个技能 + 一个事件
    fireEvent.click(screen.getByText('技能（GA）'));
    fireEvent.click(screen.getByText('＋ 新增技能'));
    fireEvent.click(screen.getByText('＋ 新增技能'));
    const skillNames = screen.getAllByPlaceholderText('技能名');
    fireEvent.change(skillNames[0], { target: { value: '回血' } });
    fireEvent.change(skillNames[1], { target: { value: '防御' } });

    fireEvent.click(screen.getByText('事件（Event）'));
    fireEvent.click(screen.getByText('＋ 新增事件'));
    fireEvent.change(screen.getByPlaceholderText('事件名'), { target: { value: '受击' } });

    fireEvent.click(screen.getByText('技能（GA）'));
    const listens = screen.getAllByTitle('勾选这个技能要监听的事件');
    fireEvent.click(listens[0]);

    // 菜单挂在 body 上，不在表格里：表格外面套着横向滚动容器，挂在里面会被裁掉
    const menu = document.querySelector('.multi-menu') as HTMLElement;
    expect(menu.parentElement).toBe(document.body);
    expect(document.querySelector('table .multi-menu')).toBeNull();

    fireEvent.click(screen.getByText('受击'));

    // 菜单里勾上之后，按钮上也会显示已选的事件
    expect(within(listens[0]).getByText('受击')).toBeTruthy();

    const locks = screen.getAllByTitle('勾选这个技能要锁定的其他技能');
    fireEvent.click(locks[0]);
    fireEvent.click(screen.getByText('防御'));
    expect(within(locks[0]).getByText('防御')).toBeTruthy();
  });

  it('属性表的行可以拖动排序，导出顺序跟着变', async () => {
    await openBattle();
    fireEvent.click(screen.getByText('＋ 新增属性'));
    fireEvent.click(screen.getByText('＋ 新增属性'));

    const names = screen.getAllByPlaceholderText('属性名');
    fireEvent.change(names[0], { target: { value: '生命值' } });
    fireEvent.change(names[1], { target: { value: '攻击力' } });

    // 只有最左边那格有把手：整行都是输入框，整行可拖会抢掉选文字
    const handles = [...document.querySelectorAll('.drag-handle')];
    expect(handles).toHaveLength(2);
    const rows = [...document.querySelectorAll('tbody tr')];

    fireEvent.dragStart(handles[0], { dataTransfer: rowTransfer() });
    expect(rows[0].className).toContain('dragging');
    fireEvent.dragOver(rows[1], { dataTransfer: rowTransfer() });
    expect(rows[1].className).toContain('drop-target');
    fireEvent.drop(rows[1], { dataTransfer: rowTransfer() });

    const after = screen.getAllByPlaceholderText('属性名') as HTMLInputElement[];
    expect(after.map((input) => input.value)).toEqual(['攻击力', '生命值']);
    expect(document.querySelector('tr.dragging')).toBeNull();
  });

  it('底部有战斗校验条：属性名重复报「必须修复」，点它能跳到那一行', async () => {
    await openBattle();
    fireEvent.click(screen.getByText('＋ 新增属性'));
    fireEvent.click(screen.getByText('＋ 新增属性'));

    const names = screen.getAllByPlaceholderText('属性名');
    fireEvent.change(names[0], { target: { value: '生命值' } });
    fireEvent.change(names[1], { target: { value: '生命值' } });

    const panel = document.querySelector('.issues') as HTMLElement;
    expect(panel.textContent).toContain('战斗校验结果');
    expect(panel.querySelector('.badge.error')?.textContent).toBe('必须修复 1');
    expect(panel.querySelectorAll('.issue-row')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: '校验' }));
    const rows = [...document.querySelectorAll('.issue-row')];
    expect(rows[0].textContent).toContain('属性名「生命值」');

    fireEvent.click(rows[0]);
    expect(document.querySelector('.battle-nav.active')?.textContent).toContain('属性');
    expect(document.querySelector('tr.line-row.flash')).toBeTruthy();
  });
});

describe('全局搜索', () => {
  const searchBox = () =>
    screen.getByPlaceholderText('全局搜索：对话、角色、数据表、GAS、本地化…');

  /** 搜索页最上面那排模块筛选 */
  const filterBox = () => document.querySelector('.search-filters') as HTMLElement;

  it('搜索框点开后是模块筛选：「全部」在最左边，一次只选中一个', async () => {
    await renderApp();
    fireEvent.focus(searchBox());

    expect([...document.querySelectorAll('.search-filter')].map((item) => item.textContent)).toEqual([
      '全部',
      '剧情',
      '角色',
      '物品',
      '任务',
      '立绘',
      '音效',
      '条件与指令',
      '战斗',
      '本地化',
    ]);
    expect(document.querySelector('.search-filter.active')?.textContent).toBe('全部');

    fireEvent.click(within(filterBox()).getByText('战斗'));
    const active = [...document.querySelectorAll('.search-filter.active')];
    expect(active).toHaveLength(1);
    expect(active[0].textContent).toBe('战斗');

    // 点旁边空白处收起下拉页
    fireEvent.click(document.querySelector('.search-mask') as HTMLElement);
    expect(document.querySelector('.search-panel')).toBeNull();

    // 再点一下输入框又能展开（焦点本来就还在输入框上，不会走 onFocus）
    fireEvent.click(searchBox());
    expect(document.querySelector('.search-panel')).toBeTruthy();
  });

  it('输入关键词后按模块两层列结果，每条左边标着子模块与行号，点一条跳到那一行', async () => {
    await renderApp();
    fireEvent.change(screen.getByPlaceholderText('中文台词'), { target: { value: '我们该走了' } });

    fireEvent.change(searchBox(), { target: { value: '该走' } });

    // 两层：第一层是模块，第二层是这个模块里的命中
    const groups = [...document.querySelectorAll('.search-group')];
    expect(groups.map((group) => group.querySelector('.search-group-head')?.textContent)).toEqual([
      '剧情1 条',
      '本地化1 条',
    ]);

    const hit = groups[0].querySelector('.search-hit') as HTMLElement;
    expect(hit.querySelector('.search-hit-where')?.textContent).toBe(
      '序章 / 开场 · 第 1 行 · Dia_ch01_001-1',
    );
    expect(hit.querySelector('.search-hit-text')?.textContent).toBe('我们该走了');

    fireEvent.click(hit);
    expect(document.querySelector('.search-panel')).toBeNull();
    expect(document.querySelector('.line-card.flash')).toBeTruthy();
  });

  it('模块筛选把结果限制在选中的模块里', async () => {
    await renderApp();
    fireEvent.change(screen.getByPlaceholderText('中文台词'), { target: { value: '该走' } });
    fireEvent.change(searchBox(), { target: { value: '该走' } });

    // 剧本里没有这个词
    fireEvent.click(within(filterBox()).getByText('角色'));
    expect(document.querySelectorAll('.search-group')).toHaveLength(0);
    expect(screen.getByText('没有匹配「该走」的条目。')).toBeTruthy();
  });

  it('点数据表的结果会切到那个模块，并高亮那一行', async () => {    await renderApp();
    fireEvent.click(within(rail()).getByText('物品'));
    fireEvent.click(screen.getByText('＋ 新增一行'));
    fireEvent.change(screen.getByPlaceholderText('例如：金币'), { target: { value: '金币' } });

    // 先换到别的模块，确认跳转会自己切回来
    fireEvent.click(within(rail()).getByText('设置'));

    fireEvent.change(searchBox(), { target: { value: '金币' } });
    const hit = document.querySelector('.search-hit') as HTMLElement;
    expect(hit.querySelector('.search-hit-where')?.textContent).toBe('物品表 · 第 1 行 · Item_1');
    fireEvent.click(hit);

    expect(document.querySelector('.rail-item.active')?.textContent).toContain('物品');
    const row = document.querySelector('tr.line-row.flash') as HTMLElement;
    expect(row).toBeTruthy();
    expect(row.dataset.searchUid).toBeTruthy();
  });

  it('多个关键词用空格隔开：都要命中，命中的字标黄', async () => {
    await renderApp();
    fireEvent.click(within(rail()).getByText('战斗'));
    fireEvent.click(screen.getByText('＋ 新增属性'));
    fireEvent.change(screen.getByPlaceholderText('属性名'), { target: { value: 'Like_田中美代子' } });
    fireEvent.click(within(rail()).getByText('剧情'));

    fireEvent.change(searchBox(), { target: { value: 'Like 中' } });
    const hit = document.querySelector('.search-hit') as HTMLElement;
    expect(hit.querySelector('.search-hit-where')?.textContent).toBe(
      '属性表（AS） · 第 1 行 · Like_田中美代子',
    );
    // 两个词各自标黄，不是一个整段
    expect([...hit.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['Like', '中']);

    // 只命中一半的词就搜不出来
    fireEvent.change(searchBox(), { target: { value: 'Like 中村' } });
    expect(document.querySelectorAll('.search-hit')).toHaveLength(0);
    expect(screen.getByText('没有匹配「Like 中村」的条目。')).toBeTruthy();
  });

  it('跳指令字典的行：停在「使用情况」页也会切回字典页，并定位到那一行', async () => {
    await renderApp();
    fireEvent.click(within(rail()).getByText('条件与指令'));
    fireEvent.click(screen.getByRole('button', { name: /使用情况/ }));
    expect(document.querySelector('.tab.active')?.textContent).toContain('使用情况');

    fireEvent.change(searchBox(), { target: { value: '背包' } });
    const hit = document.querySelector('.search-hit') as HTMLElement;
    expect(hit.querySelector('.search-hit-where')?.textContent).toBe('指令字典 · 条件 · 第 1 行 · 背包');
    fireEvent.click(hit);

    // 切回「条件」页的字典页签，并高亮那一条定义
    expect(document.querySelector('.tab.active')?.textContent).toContain('条件字典');
    const card = document.querySelector('.command-def-card.flash') as HTMLElement;
    expect(card?.dataset.searchUid).toBeTruthy();
  });
});

describe('条件与指令模块：按模块分组', () => {
  /** 进到字典页（默认停在「指令」） */
  const openDict = async (): Promise<HTMLElement> => {
    const { container } = await renderApp();
    fireEvent.click(within(rail()).getByText('条件与指令'));
    return container;
  };

  it('字典按模块分组：分组名是主指令，条目里只有分支与参数（参数默认全展开）', async () => {
    const container = await openDict();

    // 默认那套字典：剧情、背包、任务、地图、特殊
    const groups = [...container.querySelectorAll('.command-group')];
    expect(groups.map((group) => (group.querySelector('.command-group-name') as HTMLInputElement).value)).
      toEqual(['剧情', '背包', '任务', '地图', '其他']);

    // 剧情那组里有 5 条条目（演出 / 图片 / CG / 播放对话 / 音效）
    const first = groups[0];
    expect(first.querySelectorAll('.command-def-card')).toHaveLength(5);
    // 条目抬头只有「分支」和「指令说明」，没有主指令输入框
    const labels = [...first.querySelectorAll('.command-def-card .command-def-field > span')].map(
      (el) => el.textContent,
    );
    expect(labels).not.toContain('主指令');
    expect(labels).toContain('分支');
    // 参数表默认就在，不需要点开
    expect(first.querySelectorAll('.param-table').length).toBeGreaterThan(0);
  });

  it('分组下面能新增分组：填模块名 → 出现新分组，重名时不让加', async () => {
    const container = await openDict();

    fireEvent.click(screen.getByText('＋ 新增分组'));
    const input = screen.getByPlaceholderText('新模块名，比如 剧情') as HTMLInputElement;

    // 重名：按钮禁用
    fireEvent.change(input, { target: { value: '剧情' } });
    expect((screen.getByText('添加') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('模块名重复了，换一个')).toBeTruthy();

    fireEvent.change(input, { target: { value: '系统' } });
    fireEvent.click(screen.getByText('添加'));

    const heads = [...container.querySelectorAll('.command-group-name')].map(
      (el) => (el as HTMLInputElement).value,
    );
    expect(heads).toEqual(['剧情', '背包', '任务', '地图', '其他', '系统']);
    // 新分组里先有一条分支留空的条目
    const groups2 = [...container.querySelectorAll('.command-group')];
    const group = groups2[groups2.length - 1] as HTMLElement;
    expect(group.querySelectorAll('.command-def-card')).toHaveLength(1);
  });

  it('改参数名会把剧情里用到它的指令一起改掉', async () => {
    // 先放一条用「背包」的指令
    const project = createEmptyProject();
    project.chapters[0].groups[0].lines = [
      {
        ...dialogueLine('a1', 'Dia_ch01_001-1', ''),
        kind: '指令',
        command: '背包||物品:Item_Coin;运算符:+;数量:1',
      },
    ];
    const seeded = seedProjectFile(JSON.stringify(project));

    await renderApp();
    fireEvent.click(within(rail()).getByText('条件与指令'));

    // 背包分组里那条条目的「运算符」参数
    const group = [...document.querySelectorAll('.command-group')].find(
      (item) => (item.querySelector('.command-group-name') as HTMLInputElement).value === '背包',
    ) as HTMLElement;
    const nameInputs = [
      ...group.querySelectorAll('input[placeholder="参数名"]'),
    ] as HTMLInputElement[];
    const opInput = nameInputs.find((input) => input.value === '运算符') as HTMLInputElement;

    fireEvent.change(opInput, { target: { value: '运算' } });
    fireEvent.blur(opInput);

    // 回剧情看那条指令：参数名跟着改了
    fireEvent.click(within(rail()).getByText('剧情'));
    await waitFor(() => expect(seeded.written.length).toBeGreaterThan(0), { timeout: 3000 });
    const saved = JSON.parse(seeded.disk.get(DEFAULT_PROJECT_PATH) ?? '{}');
    expect(saved.chapters[0].groups[0].lines[0].command).toBe('背包||物品:Item_Coin;运算:+;数量:1');
  });
});

describe('导出模块', () => {
  /** 打开导出模块 */
  async function openExport(): Promise<void> {
    await renderApp();
    fireEvent.click(within(rail()).getByText('导出'));
  }

  it('侧边栏：子表垂直排在工具列表上方，工具里有「Unreal导入设置」和「导出 Excel」', async () => {
    const { container } = await renderApp();

    // 顶部工具条上不再有导出按钮
    const toolbarButtons = [...container.querySelectorAll('.toolbar button')].map((button) =>
      button.textContent?.trim(),
    );
    expect(toolbarButtons).not.toContain('导出 Excel');

    fireEvent.click(within(rail()).getByText('导出'));

    // 子表按钮一条条竖着排，全部子表都在里面
    expect(
      [...document.querySelectorAll('.export-nav')].map((nav) =>
        nav.textContent?.replace(/\d+$/, ''),
      ),
    ).toEqual([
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

    // 工具列表在子表列表下面：「Unreal导入设置」→「导出到 UE」→「导出 Excel」
    expect([...document.querySelectorAll('.export-tool')].map((button) => button.textContent)).toEqual([
      'Unreal导入设置',
      '导出到 UE',
      '导出 Excel',
    ]);
    // 没连编辑器时「导出到 UE」是灰的
    const exportToUe = [...document.querySelectorAll('.export-tool')].find(
      (button) => button.textContent === '导出到 UE',
    ) as HTMLButtonElement;
    expect(exportToUe.disabled).toBe(true);
    const sheetList = document.querySelector('.export-sheets') as HTMLElement;
    const tools = document.querySelector('.export-tools') as HTMLElement;
    expect(sheetList.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // 默认打开设置页
    expect(screen.getByText('Unreal 导入设置')).toBeTruthy();
  });

  it('工具按钮能真的导出：点了会走导出流程', async () => {
    await openExport();
    fireEvent.click(screen.getByText('导出 Excel'));
    await waitFor(() => expect(host.bridge.exportFile).toHaveBeenCalled());
  });

  it('前缀不能手填：没连编辑器时是只读的，示例路径按当前前缀拼出来', async () => {
    await openExport();

    const input = screen.getByDisplayValue(
      "/Script/Engine.BlueprintGeneratedClass'/Game/GameContent/BP/Weapon/WeaponActors/",
    ) as HTMLInputElement;
    expect(input.readOnly).toBe(true);
    expect(screen.getByText(/BP_Weapon_Test_Sniper\.BP_Weapon_Test_Sniper_C/)).toBeTruthy();

    // 每一项前缀都有「选择文件夹…」，但没连编辑器时点不了
    const pickers = screen.getAllByRole('button', { name: '选择文件夹…' }) as HTMLButtonElement[];
    expect(pickers).toHaveLength(6);
    for (const button of pickers) expect(button.disabled).toBe(true);
  });

  it('数据表配置只能选编辑器里的表：没连编辑器时下拉是禁用的', async () => {
    await openExport();
    fireEvent.click(screen.getByText('＋ 新增数据表'));

    const tablePicker = screen.getByTitle('连接编辑器后才能选') as HTMLSelectElement;
    expect(tablePicker.disabled).toBe(true);

    const subTable = screen.getByTitle('这张数据表的内容来自哪个子表') as HTMLSelectElement;
    expect([...subTable.options].map((option) => option.value)).toEqual([
      '',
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
    fireEvent.change(subTable, { target: { value: 'GAS技能' } });
    expect(subTable.value).toBe('GAS技能');
  });

  it('导出预览：点左边的子表就显示那一张', async () => {
    await openExport();
    fireEvent.click(document.querySelectorAll('.export-nav')[0] as HTMLElement);

    const tabs = [...document.querySelectorAll('.export-nav')].map((tab) =>
      tab.textContent?.replace(/\d+$/, ''),
    );
    expect(tabs).toEqual([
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

    // 默认停在第一张：对话表，表头就是导出用的那一行
    const headers = () =>
      [...document.querySelectorAll('.preview-table thead th')].map((th) => th.textContent);
    expect(headers()).toEqual([
      '（行名）',
      '文本类型',
      '角色ID',
      '角色显示名称',
      '强制自动播放下一对话',
      '文本ID',
      '选项列表',
      '指令',
      '可用条件列表',
    ]);
  });

  it('「特殊指令」子表：收集剧情里用到的特殊指令，类名按前缀拼出来', async () => {
    const project = createEmptyProject();
    project.chapters[0].groups[0].lines = [
      {
        ...dialogueLine('a1', 'Dia_ch01_001-1', ''),
        kind: '指令',
        command: '特殊||特殊指令:SP_001',
        specialContent: '屏幕震一下',
      },
    ];
    // 前缀现在只能从编辑器目录树里选，这里直接在项目文件里给它一个值
    project.specialCommandClassPrefix = "/Script/Engine.BlueprintGeneratedClass'/Game/BP/Cmd/";
    seedProjectFile(JSON.stringify(project));

    await openExport();

    /** 预览页上点某张子表 */
    const openSheet = (name: string): void => {
      const tab = [...document.querySelectorAll('.export-nav')].find((item) =>
        item.textContent?.startsWith(name),
      ) as HTMLElement;
      fireEvent.click(tab);
    };
    const firstRow = (): (string | null)[] => [
      ...document.querySelectorAll('.preview-table tbody tr.line-row td'),
    ].map((td) => td.textContent);

    openSheet('特殊指令');
    expect(firstRow()).toEqual([
      'SP_001',
      "/Script/Engine.BlueprintGeneratedClass'/Game/BP/Cmd/BP_Command_SP_001.BP_Command_SP_001_C'",
      '屏幕震一下',
    ]);
  });
});

describe('立绘：图片分类与「图片」子表', () => {
  const openImages = async (): Promise<HTMLElement> => {
    const { container } = await renderApp();
    fireEvent.click(within(rail()).getByText('立绘'));
    return container;
  };

  /** 侧栏切到哪一个子模块（按钮里还带着条数，所以用 startsWith） */
  const goPage = (name: string): void => {
    const nav = [...document.querySelectorAll('.battle-nav')].find((item) =>
      item.textContent?.startsWith(name),
    ) as HTMLElement;
    fireEvent.click(nav);
  };

  it('侧栏分五个子模块；「图片分类」里新项目自带角色立绘 / 武器图标 / 物品图标，新增分类会填好默认路径', async () => {
    const container = await openImages();

    // 五个子模块竖着排
    expect([...container.querySelectorAll('.battle-nav')].map((nav) => nav.textContent?.replace(/\d+$/, ''))).toEqual([
      '图片分类',
      '自定义图片',
      '表情立绘',
      '武器图标',
      '物品图标',
    ]);

    goPage('图片分类');
    const categories = container.querySelector('.image-categories') as HTMLElement;
    expect(categories).toBeTruthy();
    expect(categories.querySelector('h3')?.textContent).toBe('图片分类');
    const categoryRows = () => [...categories.querySelectorAll('tbody tr')];
    const inputsOf = (index: number) => [...categoryRows()[index].querySelectorAll('input')] as HTMLInputElement[];

    // 感情图片要用它：新项目已经建好了这个分类
    expect(inputsOf(0)[0].value).toBe('角色立绘');
    expect(inputsOf(0)[1].value).toBe('/Game/GameContent/Asset/Image/CharacterIllusion');
    // 武器图标这个分类也是预置的
    expect(inputsOf(1)[0].value).toBe('武器图标');
    expect(inputsOf(1)[1].value).toBe('/Game/GameContent/Asset/Image/WeaponIcon');
    // 物品图标这个分类也是预置的
    expect(inputsOf(2)[0].value).toBe('物品图标');
    expect(inputsOf(2)[1].value).toBe('/Game/GameContent/Asset/Image/ItemIcon');

    fireEvent.click(screen.getByText('＋ 新增分类'));
    const added = inputsOf(3);
    // 两条预置分类之后，新增的叫「新分类」
    expect(added[0].value).toBe('新分类');
    expect(added[1].value).toBe('/Game/GameContent/Asset/Image/新分类');

    // 改分类名：没动过的默认路径跟着改
    fireEvent.change(added[0], { target: { value: '对话背景' } });
    expect(added[1].value).toBe('/Game/GameContent/Asset/Image/对话背景');
  });

  it('图片行有「图片分类」下拉，能选分类表中的一项', async () => {
    const container = await openImages();

    // 再建一个分类，然后加一张图
    goPage('图片分类');
    fireEvent.click(screen.getByText('＋ 新增分类'));
    const categories = container.querySelector('.image-categories') as HTMLElement;
    const rows = [...categories.querySelectorAll('tbody tr')];
    const nameInput = rows[rows.length - 1].querySelectorAll('input')[0] as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: '对话背景' } });
    goPage('自定义图片');
    fireEvent.click(screen.getByText('＋ 新增一行'));

    const imageTable = [...container.querySelectorAll('table')].pop() as HTMLElement;
    const select = imageTable.querySelector('select') as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      '（未选图片分类）',
      '角色立绘',
      '武器图标',
      '物品图标',
      '对话背景',
    ]);
    // 新加的图默认选第一个分类
    expect(select.selectedOptions[0].textContent).toBe('角色立绘');
  });

  it('「武器图标」页：每把武器自动一条 PIC_武器ID，路径挂在「武器图标」分类下', async () => {
    const project = createEmptyProject();
    project.battle.weapons = [
      {
        uid: 'w1',
        id: 'WEA_测试-手枪',
        name: '测试-手枪',
        description: '',
        nameEn: '',
        nameJa: '',
        descriptionEn: '',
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
    seedProjectFile(JSON.stringify(project));

    const container = await openImages();
    goPage('武器图标');

    const section = container.querySelector('.expression-images') as HTMLElement;
    expect(section.querySelector('h3')?.textContent).toBe('武器图标（自动收集）');
    const row = [...section.querySelectorAll('tbody tr')][0] as HTMLElement;
    // 这三列是只读输入框（样式跟自定义图片一致），值要读 input 而不是 textContent
    const values = [...row.querySelectorAll('input')].map(
      (input) => (input as HTMLInputElement).value,
    );
    expect(values).toContain('PIC_WEA_测试-手枪');
    expect(values).toContain('测试-手枪');
    expect(values).toContain('武器图标');
    // 路径不再单独成列：改成与自定义图片一致的「素材管理」
    expect(section.textContent).toContain('素材管理');
    expect(row.textContent).toContain('桌面版才能管素材');
  });

  it('导出预览的「图片」子表按分类路径拼出资源路径', async () => {
    const project = createEmptyProject();
    project.imageCategories = [
      { uid: 'cat-bg', name: '对话背景', path: '/Game/GameContent/Asset/Image/StoryBackground' },
    ];
    project.images = [
      { uid: 'img-1', id: 'SCE_Black', name: '无背景-黑', categoryUid: 'cat-bg' },
    ];
    seedProjectFile(JSON.stringify(project));

    await renderApp();
    fireEvent.click(within(rail()).getByText('导出'));

    const tab = [...document.querySelectorAll('.export-nav')].find((item) =>
      item.textContent?.startsWith('图片'),
    ) as HTMLElement;
    fireEvent.click(tab);

    expect([...document.querySelectorAll('.preview-table thead th')].map((th) => th.textContent)).toEqual([
      '（行名）',
      '图片分类',
      '备注',
      '图片',
    ]);
    expect([...document.querySelectorAll('.preview-table tbody tr.line-row td')].map((td) => td.textContent)).
      toEqual([
        'SCE_Black',
        '对话背景',
        '无背景-黑',
        "/Script/Engine.Texture2D'/Game/GameContent/Asset/Image/StoryBackground/SCE_Black.SCE_Black'",
      ]);
  });
});

describe('音效：音效类型与「音频」子表', () => {
  const openSounds = async (): Promise<HTMLElement> => {
    const { container } = await renderApp();
    fireEvent.click(within(rail()).getByText('音效'));
    return container;
  };

  it('音效类型表在音效表上方，新增类型默认填好 /Game/GameContent/Asset/Sound/类型名', async () => {
    const container = await openSounds();

    const categories = container.querySelector('.image-categories') as HTMLElement;
    expect(categories.querySelector('h3')?.textContent).toBe('音效类型');
    expect(screen.getByText(/还没有音效类型/)).toBeTruthy();

    fireEvent.click(screen.getByText('＋ 新增分类'));

    const nameInput = screen.getByPlaceholderText('例如：对话背景') as HTMLInputElement;
    const pathInput = screen.getByPlaceholderText('/Game/GameContent/Asset/…') as HTMLInputElement;
    expect(pathInput.value).toBe('/Game/GameContent/Asset/Sound/新分类');

    fireEvent.change(nameInput, { target: { value: '背景音乐' } });
    expect(pathInput.value).toBe('/Game/GameContent/Asset/Sound/背景音乐');
  });

  it('音效行有「音效类型」下拉，能选类型表中的一项', async () => {
    const container = await openSounds();

    fireEvent.click(screen.getByText('＋ 新增分类'));
    fireEvent.change(screen.getByPlaceholderText('例如：对话背景'), {
      target: { value: '背景音乐' },
    });
    fireEvent.click(screen.getByText('＋ 新增一行'));

    const soundTable = [...container.querySelectorAll('table')].pop() as HTMLElement;
    const select = soundTable.querySelector('select') as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(['（未选音效类型）', '背景音乐']);
    expect(select.selectedOptions[0].textContent).toBe('背景音乐');
  });

  it('导出预览的「音频」子表：音频路径 + 音效类型 + 备注', async () => {
    const project = createEmptyProject();
    project.soundCategories = [
      { uid: 'snd-bgm', name: '背景音乐', path: '/Game/GameContent/Asset/Sound/BackgroundMusic' },
    ];
    project.sounds = [
      { uid: 'snd-1', id: 'S_dididi', name: '滴滴滴效果音', categoryUid: 'snd-bgm' },
    ];
    seedProjectFile(JSON.stringify(project));

    await renderApp();
    fireEvent.click(within(rail()).getByText('导出'));

    const tab = [...document.querySelectorAll('.export-nav')].find((item) =>
      item.textContent?.startsWith('音频'),
    ) as HTMLElement;
    fireEvent.click(tab);

    expect([...document.querySelectorAll('.preview-table thead th')].map((th) => th.textContent)).toEqual([
      '（行名）',
      '音频',
      '音效类型',
      '备注',
    ]);
    expect([...document.querySelectorAll('.preview-table tbody tr.line-row td')].map((td) => td.textContent)).
      toEqual([
        'S_dididi',
        "/Script/Engine.SoundWave'/Game/GameContent/Asset/Sound/BackgroundMusic/S_dididi.S_dididi'",
        '背景音乐',
        '滴滴滴效果音',
      ]);
  });
});

describe('滚动位置记忆', () => {
  /** jsdom 不做排版，scrollTop 永远是 0：临时把它换成真能存取的，测完还原 */
  function stubScrollTop(): () => void {
    const tops = new WeakMap<HTMLElement, number>();
    Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
      configurable: true,
      get(this: HTMLElement) {
        // 真浏览器里，已经从文档摘掉的元素读出来就是 0，桩也照这个来
        return this.isConnected ? (tops.get(this) ?? 0) : 0;
      },
      set(this: HTMLElement, value: number) {
        tops.set(this, value);
      },
    });
    return () => {
      delete (HTMLElement.prototype as unknown as { scrollTop?: unknown }).scrollTop;
    };
  }

  it('对话列表滚动后切到别的模块再回来，还停在原处', async () => {
    const { container } = await renderApp();
    const restore = stubScrollTop();

    try {
      const editor = container.querySelector('.list-pane .editor') as HTMLElement;
      editor.scrollTop = 320;
      fireEvent.scroll(editor);

      openCharacters();
      expect(container.querySelector('.list-pane')).toBeNull();

      fireEvent.click(within(rail()).getByText('剧情'));
      const back = container.querySelector('.list-pane .editor') as HTMLElement;
      expect(back.scrollTop).toBe(320);
    } finally {
      restore();
    }
  });

  it('切到别的段落再切回来，对话列表还停在原来的位置', async () => {
    const project = createEmptyProject();
    project.chapters[0].groups.push({
      uid: 'g2',
      id: '002',
      title: '码头',
      note: '',
      lines: [],
      options: [],
    });
    seedProjectFile(JSON.stringify(project));

    const { container } = await renderApp();
    const restore = stubScrollTop();

    try {
      const editor = () => container.querySelector('.list-pane .editor') as HTMLElement;
      editor().scrollTop = 260;
      fireEvent.scroll(editor());

      const groups = [...container.querySelectorAll<HTMLElement>('.tree-group')];
      expect(groups).toHaveLength(2);

      // 换成按段落记之后，两段各记各的
      fireEvent.click(groups[1]);
      expect(editor().scrollTop).toBe(0);

      fireEvent.click(groups[0]);
      expect(editor().scrollTop).toBe(260);

      fireEvent.click(groups[1]);
      expect(editor().scrollTop).toBe(0);
    } finally {
      restore();
    }
  });

  it('角色表滚动后切走再回来，也停在原处', async () => {
    const { container } = await renderApp();
    const restore = stubScrollTop();

    try {
      openCharacters();
      const table = container.querySelector('.editor') as HTMLElement;
      table.scrollTop = 180;
      fireEvent.scroll(table);

      fireEvent.click(within(rail()).getByText('剧情'));
      openCharacters();

      expect((container.querySelector('.editor') as HTMLElement).scrollTop).toBe(180);
    } finally {
      restore();
    }
  });

  it('战斗模块里选的子页面也记着：离开再回来还在那一页', async () => {
    await renderApp();
    fireEvent.click(within(rail()).getByText('战斗'));
    fireEvent.click(screen.getByText('效果（GE）'));
    expect(document.querySelector('.battle-nav.active')?.textContent).toContain('效果');

    fireEvent.click(within(rail()).getByText('剧情'));
    fireEvent.click(within(rail()).getByText('战斗'));

    expect(document.querySelector('.battle-nav.active')?.textContent).toContain('效果');
  });
});

describe('右上角的校验结果', () => {
  const badge = () => screen.getByRole('button', { name: /校验结果/ });

  it('显示所有模块的合计条数，点开是「模块 / 建议 / 错误」的列表', async () => {
    await renderApp();

    // 默认那行缺台词、又没指定角色 → 剧情 2 条建议
    expect(badge().textContent).toBe('校验结果 2');

    fireEvent.click(badge());
    expect([...document.querySelectorAll('.check-table th')].map((th) => th.textContent)).toEqual([
      '模块',
      '建议',
      '错误',
    ]);
    expect([...document.querySelectorAll('.check-row')].map((row) => row.textContent)).toEqual([
      '剧情20',
      '战斗00',
      '本地化00',
    ]);
  });

  it('点列表里的一行跳到对应模块', async () => {
    await renderApp();
    openCharacters();

    fireEvent.click(badge());
    const rows = [...document.querySelectorAll('.check-row')];
    fireEvent.click(rows[1]); // 战斗

    expect(document.querySelector('.battle-side')).toBeTruthy();
    expect(document.querySelector('.check-pop')).toBeNull();

    fireEvent.click(badge());
    fireEvent.click([...document.querySelectorAll('.check-row')][2]); // 本地化
    expect(screen.getByText('剧情本地化')).toBeTruthy();
  });
});


describe('角色页的配置区与表情图片', () => {
  const openCharacterPage = async (): Promise<HTMLElement> => {
    const { container } = await renderApp();
    fireEvent.click(within(rail()).getByText('剧情'));
    fireEvent.click(within(storySide()).getByText('角色'));
    return container;
  };

  it('播放位置配置表已经下线，配置区只剩表情差分', async () => {
    const container = await openCharacterPage();

    const config = container.querySelector('.char-config') as HTMLElement;
    expect(config).toBeTruthy();
    const panels = [...config.querySelectorAll('.config-panel')] as HTMLElement[];
    expect(panels.map((panel) => panel.querySelector('h3')?.textContent)).toEqual(['表情差分']);

    // 角色表的列名改成「文本框」，下拉里是文本框模块里的那些框
    fireEvent.click(screen.getByText(/新增角色/));
    const headers = [...container.querySelectorAll('th')].map((cell) => cell.textContent);
    expect(headers).toContain('文本框');
    const textBoxSelect = screen.getByTitle(/文本框/) as HTMLSelectElement;
    expect([...textBoxSelect.options].map((option) => option.textContent)).toEqual(['文本框 1']);
  });

  it('表情表新增表情后，角色行能加它，立绘页自动收出 PIC_ 图片', async () => {
    const container = await openCharacterPage();

    const config = container.querySelector('.char-config') as HTMLElement;
    const expressionPanel = ([...config.querySelectorAll('.config-panel')] as HTMLElement[])[0];
    fireEvent.click(within(expressionPanel).getByText('＋ 新增表情'));
    const rows = [...expressionPanel.querySelectorAll('tbody tr')];
    const [nameInput, idInput] = [...rows[0].querySelectorAll('input')] as HTMLInputElement[];
    fireEvent.change(nameInput, { target: { value: '微笑' } });
    fireEvent.change(idInput, { target: { value: 'smile' } });

    // 加个角色并勾上「微笑」
    fireEvent.click(screen.getByText(/新增角色/));
    const expressionSelect = screen.getByTitle(
      '从表情差分配置表里选一个加到这个角色上',
    ) as HTMLSelectElement;
    expect([...expressionSelect.options].some((option) => option.value === '微笑')).toBe(true);
    fireEvent.change(expressionSelect, { target: { value: '微笑' } });

    // 立绘页的「表情立绘」：表情图片自动出来
    fireEvent.click(within(rail()).getByText('立绘'));
    const expressionNav = [...document.querySelectorAll('.battle-nav')].find((item) =>
      item.textContent?.startsWith('表情立绘'),
    ) as HTMLElement;
    fireEvent.click(expressionNav);
    const section = container.querySelector('.expression-images') as HTMLElement;
    expect(section.querySelector('h3')?.textContent).toBe('表情立绘（自动收集）');
    const assetRows = [...section.querySelectorAll('tbody tr')] as HTMLElement[];
    const cellValues = (row: HTMLElement): string[] =>
      [...row.querySelectorAll('input')].map((input) => (input as HTMLInputElement).value);
    // 角色刚建时自带「默认」这些表情，这里找手动加的「微笑」那一条
    const smileRow = assetRows.find((row) => cellValues(row).includes('PIC_CHA_角色1-smile'));
    expect(smileRow).toBeTruthy();
    expect(cellValues(smileRow!).some((value) => value.includes('微笑'))).toBe(true);
    // 路径不再单独成列：改成与自定义图片一致的「素材管理」
    expect(section.textContent).toContain('素材管理');
  });

  it('角色表、立绘表都能拖拽排序', async () => {
    const container = await openCharacterPage();
    fireEvent.click(screen.getByText(/新增角色/));
    fireEvent.click(screen.getByText(/新增角色/));

    const idInputs = () => screen.getAllByPlaceholderText('CHA_') as HTMLInputElement[];
    fireEvent.change(idInputs()[0], { target: { value: 'CHA_A' } });
    fireEvent.change(idInputs()[1], { target: { value: 'CHA_B' } });

    const handles = [...container.querySelectorAll('.drag-handle')];
    const firstRow = handles[0].closest('tr') as HTMLElement;
    const secondRow = handles[1].closest('tr') as HTMLElement;
    fireEvent.dragStart(handles[0], { dataTransfer: rowTransfer() });
    fireEvent.dragOver(secondRow, { dataTransfer: rowTransfer() });
    fireEvent.drop(secondRow, { dataTransfer: rowTransfer() });
    expect(firstRow.className).not.toContain('dragging');
    expect(idInputs().map((input) => input.value)).toEqual(['CHA_B', 'CHA_A']);

    // 立绘表同样能拖
    fireEvent.click(within(rail()).getByText('立绘'));
    fireEvent.click(screen.getByText('＋ 新增一行'));
    fireEvent.click(screen.getByText('＋ 新增一行'));
    const imageIds = () => screen.getAllByDisplayValue(/^SCE_/) as HTMLInputElement[];
    fireEvent.change(imageIds()[0], { target: { value: 'SCE_A' } });
    fireEvent.change(imageIds()[1], { target: { value: 'SCE_B' } });

    const imageHandles = [...container.querySelectorAll('.drag-handle')];
    const imageSecond = imageHandles[1].closest('tr') as HTMLElement;
    fireEvent.dragStart(imageHandles[0], { dataTransfer: rowTransfer() });
    fireEvent.dragOver(imageSecond, { dataTransfer: rowTransfer() });
    fireEvent.drop(imageSecond, { dataTransfer: rowTransfer() });
    expect(imageIds().map((input) => input.value)).toEqual(['SCE_B', 'SCE_A']);
  });
});


  it('角色预设的属性列表：多选框勾属性 → 下面自动出行，初始值默认 0、可以绑属性', async () => {
    const project = createEmptyProject();
    project.battle.attributes = ['生命值', '攻击'].map((name, index) => ({
      uid: `at${index + 1}`,
      name,
      note: '',
      tagNote: '',
      className: 'BP_GAS_AttributeBase',
      displayText: '',
      displayTextEn: '',
      displayTextJa: '',
    }));
    project.battle.characters = [
      {
        uid: 'ch1',
        id: 'CHA_伊芙',
        name: '伊芙',
        attributes: [],
        skillUids: [],
        weapons: [],
        weaponBindings: [],
      },
    ];
    seedProjectFile(JSON.stringify(project));

    await renderApp();
    fireEvent.click(within(rail()).getByText('战斗'));
    fireEvent.click(screen.getByText('角色预设'));

    // 多选框里勾两个属性
    const toggle = screen.getByTitle('勾选这个角色有哪些属性');
    fireEvent.click(toggle);
    fireEvent.click(screen.getByText('生命值'));
    fireEvent.click(screen.getByText('攻击'));

    // 下面自动出两行，默认 0
    const rows = [...document.querySelectorAll('.attribute-row')] as HTMLElement[];
    expect(rows).toHaveLength(2);
    expect((rows[0].querySelector('input') as HTMLInputElement).value).toBe('0');

    // 第二行绑定第一行：输入框置灰，显示对方的数
    const source = rows[1].querySelector('select') as HTMLSelectElement;
    fireEvent.change(source, { target: { value: 'at1' } });
    fireEvent.change(rows[0].querySelector('input') as HTMLInputElement, {
      target: { value: '120' },
    });
    const bound = rows[1].querySelector('input') as HTMLInputElement;
    expect(bound.disabled).toBe(true);
    expect(bound.value).toBe('120');

    // 导出：绑定的那一行写和对方一样的数
    fireEvent.click(within(rail()).getByText('导出'));
    const tab = [...document.querySelectorAll('.export-nav')].find((item) =>
      item.textContent?.startsWith('GAS角色'),
    ) as HTMLElement;
    fireEvent.click(tab);
    const cells = [...document.querySelectorAll('.preview-table tbody tr.line-row td')].map(
      (td) => td.textContent,
    );
    expect(cells[2]).toBe('(("GAS.属性.生命值","120"),("GAS.属性.攻击","120"))');
  });
  it('角色预设的技能列表：已选技能竖着排，一个一行', async () => {
    const project = createEmptyProject();
    project.battle.skills = ['回血', '防御', '加速'].map((name, index) => ({
      uid: `s${index + 1}`,
      name,
      className: '',
      lockSkillUids: [],
      listenEventUids: [],
      parameters: [],
      tagNote: '',
    }));
    project.battle.characters = [
      {
        uid: 'ch1',
        id: 'CHA_伊芙',
        name: '伊芙',
        attributes: [],
        skillUids: ['s1', 's2', 's3'],
        weapons: [],
        weaponBindings: [],
      },
    ];
    seedProjectFile(JSON.stringify(project));

    await renderApp();
    fireEvent.click(within(rail()).getByText('战斗'));
    fireEvent.click(screen.getByText('角色预设'));

    const button = screen.getByTitle('勾选这个角色会的技能');
    const values = button.querySelector('.multi-values.stacked') as HTMLElement;
    expect(values).toBeTruthy();
    // 一个名字一个元素（竖排），而不是一串「、」连起来的文字
    expect(
      [...values.querySelectorAll('.multi-value-line')].map((node) => node.textContent),
    ).toEqual(['回血', '防御', '加速']);
  });

  it('角色预设：武器列编号 + 绑定关系列（分组行里按插槽装武器、选攻击模式）', async () => {
    const project = createEmptyProject();
    const weapon = (uid: string, id: string, name: string, slots: string[], modes: string[]) => ({
      uid,
      id,
      name,
      description: '',
      nameEn: '',
      nameJa: '',
      descriptionEn: '',
      descriptionJa: '',
      magazine: '10',
      attackSpeed: '1',
      energyCost: '0',
      baseDamage: '0',
      attackRange: '0',
      attackModeUids: modes,
      slotUids: slots,
    });
    project.battle.weapons = [
      weapon('w1', 'WEA_测试-手枪', '测试-手枪', ['sl1', 'sl2'], ['am1', 'am2']),
      weapon('w2', 'WEA_测试-刀', '测试-刀', ['sl2'], ['am2']),
    ];
    project.battle.slots = [
      { uid: 'sl1', name: '右手', exportName: 'TXT_WeaponTeamSlot_右手', nameEn: '', nameJa: '' },
      { uid: 'sl2', name: '后背', exportName: 'TXT_WeaponTeamSlot_后背', nameEn: '', nameJa: '' },
    ];
    project.battle.attackModes = [
      { uid: 'am1', name: '手动攻击', exportName: 'TXT_AttackMode_手动攻击', nameEn: '', nameJa: '' },
      { uid: 'am2', name: '自动攻击', exportName: 'TXT_AttackMode_自动攻击', nameEn: '', nameJa: '' },
    ];
    project.battle.characters = [
      {
        uid: 'ch1',
        id: 'CHA_伊芙',
        name: '伊芙',
        attributes: [],
        skillUids: [],
        weapons: [],
        weaponBindings: [],
      },
    ];
    seedProjectFile(JSON.stringify(project));

    await renderApp();
    fireEvent.click(within(rail()).getByText('战斗'));
    fireEvent.click(screen.getByText('角色预设'));

    // 加两条武器：编号 1、2 只给选了武器的条目
    fireEvent.click(screen.getByText('＋ 添加武器'));
    fireEvent.click(screen.getByText('＋ 添加武器'));
    const items = () => [...document.querySelectorAll('.weapon-item')] as HTMLElement[];
    const selectOf = (row: HTMLElement) => row.querySelector('select') as HTMLSelectElement;
    expect(items()).toHaveLength(2);
    const indexOf = (row: HTMLElement) =>
      row.querySelector('.weapon-index')?.textContent ?? '';
    expect(indexOf(items()[0])).toBe('—');

    fireEvent.change(selectOf(items()[0]), { target: { value: 'w1' } });
    fireEvent.change(selectOf(items()[1]), { target: { value: 'w2' } });
    expect(indexOf(items()[0])).toBe('1');
    expect(indexOf(items()[1])).toBe('2');

    // 绑定关系列初始为空，加一个分组
    expect(document.querySelectorAll('.binding-group')).toHaveLength(0);
    fireEvent.click(document.querySelector('.weapon-bindings > button') as HTMLElement);
    const groups = () => [...document.querySelectorAll('.binding-group')] as HTMLElement[];
    expect(groups()).toHaveLength(1);
    // 默认分组是「火力」
    const groupSelect = groups()[0].querySelector('select') as HTMLSelectElement;
    expect(groupSelect.selectedOptions[0].textContent).toBe('火力');

    // 每个插槽一格下拉（插槽表两条 → 两格）
    const slotsOf = (group: HTMLElement) =>
      [...group.querySelectorAll('.binding-slot')] as HTMLElement[];
    expect(slotsOf(groups()[0])).toHaveLength(2);
    expect(slotsOf(groups()[0]).map((row) => row.querySelector('.binding-slot-name')?.textContent)).toEqual([
      '右手',
      '后背',
    ]);

    // 右手：刀不支持右手（禁用），选第 1 条（手枪）
    const slotSelect = (group: HTMLElement, index: number) =>
      slotsOf(group)[index].querySelector('select') as HTMLSelectElement;
    const rightHand = slotSelect(groups()[0], 0);
    expect([...rightHand.options].map((option) => option.textContent)).toEqual([
      '（空）',
      '1 - 测试-手枪',
      '2 - 测试-刀（不支持此插槽）',
    ]);
    expect(([...rightHand.options][2] as HTMLOptionElement).disabled).toBe(true);

    // 选项的 value 是武器列条目的 uid，按选项文字挑「1 - テスト…」那条
    const pick = (select: HTMLSelectElement, prefix: string) => {
      const option = [...select.options].find((item) => item.textContent?.startsWith(prefix));
      fireEvent.change(select, { target: { value: option?.value ?? '' } });
    };
    pick(rightHand, '1 - 测试-手枪');
    // 选完武器后出现攻击模式的单选按钮（按攻击模式表、只列它支持的）
    const radios = () =>
      [...slotsOf(groups()[0])[0].querySelectorAll('.attack-modes label')].map(
        (label) => label.textContent?.trim(),
      );
    expect(radios()).toEqual(['手动攻击', '自动攻击']);
    expect(
      (slotsOf(groups()[0])[0].querySelector('input[type="radio"]') as HTMLInputElement).checked,
    ).toBe(true);

    // 换攻击模式
    const secondRadio = slotsOf(groups()[0])[0].querySelectorAll('input[type="radio"]')[1];
    fireEvent.click(secondRadio);

    // 后背：手枪与刀都支持，但手枪已经装在「右手」了 → 该选项禁用
    const back = slotSelect(groups()[0], 1);
    const backOptions = [...back.options] as HTMLOptionElement[];
    expect(backOptions.map((option) => option.textContent)).toEqual([
      '（空）',
      '1 - 测试-手枪（本组已用）',
      '2 - 测试-刀',
    ]);
    expect(backOptions[1].disabled).toBe(true);

    // 导出：武器列按顺序、绑定关系写 分组|插槽|下标|攻击模式
    fireEvent.click(within(rail()).getByText('导出'));
    const tab = [...document.querySelectorAll('.export-nav')].find((node) =>
      node.textContent?.startsWith('GAS角色'),
    ) as HTMLElement;
    fireEvent.click(tab);
    const cells = [...document.querySelectorAll('.preview-table tbody tr.line-row td')].map(
      (td) => td.textContent,
    );
    expect(cells[4]).toBe('("WEA_测试-手枪","WEA_测试-刀")');
    expect(cells[5]).toBe(
      '("TXT_WeaponTeam_火力|TXT_WeaponTeamSlot_右手|1|TXT_AttackMode_自动攻击")',
    );
  });
describe('武器页：攻击模式与插槽', () => {
  const openWeapons = async (): Promise<HTMLElement> => {
    const { container } = await renderApp();
    fireEvent.click(within(rail()).getByText('战斗'));
    fireEvent.click(screen.getByText('武器'));
    return container;
  };

  it('武器表上方是三张配置表（分组 / 攻击模式 / 插槽），都能新增与改名', async () => {
    const container = await openWeapons();

    const config = container.querySelector('.char-config') as HTMLElement;
    const panels = [...config.querySelectorAll('.config-panel')] as HTMLElement[];
    expect(panels.map((panel) => panel.querySelector('h3')?.textContent)).toEqual([
      '武器分组',
      '攻击模式',
      '插槽',
    ]);

    // 分组表默认就有三条（导出名称是固定的 TXT_WeaponTeam_*）
    const groupRows = [...panels[0].querySelectorAll('tbody tr')] as HTMLElement[];
    expect(groupRows.map((row) => (row.querySelector('input') as HTMLInputElement).value)).toEqual([
      '火力',
      '光束',
      '点防',
    ]);

    fireEvent.click(within(panels[1]).getByText('＋ 新增攻击模式'));
    const inputs = () => [...panels[1].querySelectorAll('tbody tr input')] as HTMLInputElement[];
    expect(inputs().map((input) => input.value)).toEqual(['新攻击模式', '新攻击模式']);

    // 显示名称与导出名称各改各的
    fireEvent.change(inputs()[0], { target: { value: '手动攻击' } });
    fireEvent.change(inputs()[1], { target: { value: 'TXT_AttackMode_手动攻击' } });
    expect(inputs().map((input) => input.value)).toEqual(['手动攻击', 'TXT_AttackMode_手动攻击']);

    fireEvent.click(within(panels[2]).getByText('＋ 新增插槽'));
    const slotInputs = [...panels[2].querySelectorAll('tbody tr input')] as HTMLInputElement[];
    expect(slotInputs.map((input) => input.value)).toEqual(['新插槽', '新插槽']);
  });

  it('武器行能多选攻击模式与插槽，下拉里显示的是显示名称', async () => {
    const container = await openWeapons();
    const config = container.querySelector('.char-config') as HTMLElement;
    const panels = [...config.querySelectorAll('.config-panel')] as HTMLElement[];
    fireEvent.click(within(panels[1]).getByText('＋ 新增攻击模式'));
    const nameInput = panels[1].querySelector('tbody tr input') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: '手动攻击' } });
    fireEvent.click(within(panels[2]).getByText('＋ 新增插槽'));
    const slotInput = panels[2].querySelector('tbody tr input') as HTMLInputElement;
    fireEvent.change(slotInput, { target: { value: '主武器槽' } });

    fireEvent.click(screen.getByText('＋ 新增武器'));

    const toggles = screen.getAllByTitle(/勾选这把武器/);
    expect(toggles).toHaveLength(2); // 攻击模式 / 插槽
    fireEvent.click(toggles[0]);
    fireEvent.click(screen.getByText('手动攻击'));
    fireEvent.click(toggles[1]);
    fireEvent.click(screen.getByText('主武器槽'));

    expect(toggles[0].textContent).toContain('手动攻击');
    expect(toggles[1].textContent).toContain('主武器槽');
  });

  it('武器表有「基础伤害」列：新武器默认 0，改了会进导出', async () => {
    await openWeapons();
    fireEvent.click(screen.getByText('＋ 新增武器'));

    const headers = [...document.querySelectorAll('.battle-table thead th')].map(
      (th) => th.textContent,
    );
    expect(headers).toContain('基础伤害');

    const damage = screen.getByTitle('基础伤害：这把武器一发的伤害') as HTMLInputElement;
    expect(damage.value).toBe('0');
    fireEvent.change(damage, { target: { value: '25' } });

    // 导出预览里那一列跟着变
    fireEvent.click(within(rail()).getByText('导出'));
    const tab = [...document.querySelectorAll('.export-nav')].find((item) =>
      item.textContent?.startsWith('GAS武器'),
    ) as HTMLElement;
    fireEvent.click(tab);
    const cells = [...document.querySelectorAll('.preview-table tbody tr.line-row td')].map(
      (td) => td.textContent,
    );
    expect(cells[5]).toBe('25');
  });

  it('武器表有「攻击范围」列：新武器默认 0，改了会进导出', async () => {
    await openWeapons();
    fireEvent.click(screen.getByText('＋ 新增武器'));

    const headers = [...document.querySelectorAll('.battle-table thead th')].map(
      (th) => th.textContent,
    );
    expect(headers).toContain('攻击范围');

    const range = screen.getByTitle('攻击范围：这把武器的有效射程') as HTMLInputElement;
    expect(range.value).toBe('0');
    fireEvent.change(range, { target: { value: '500' } });

    fireEvent.click(within(rail()).getByText('导出'));
    const tab = [...document.querySelectorAll('.export-nav')].find((item) =>
      item.textContent?.startsWith('GAS武器'),
    ) as HTMLElement;
    fireEvent.click(tab);
    const cells = [...document.querySelectorAll('.preview-table tbody tr.line-row td')].map(
      (td) => td.textContent,
    );
    expect(cells[7]).toBe('500');
  });

  it('导出预览的 GAS武器 表多了两列，格式照着样例来', async () => {
    const project = createEmptyProject();
    project.battle.attackModes = [
      { uid: 'am1', name: '手动攻击', exportName: 'TXT_AttackMode_手动攻击', nameEn: '', nameJa: '' },
    ];
    project.battle.slots = [{ uid: 'sl1', name: '主武器槽', exportName: '111', nameEn: '', nameJa: '' }];
    project.battle.weapons = [
      {
        uid: 'w1',
        id: 'WEA_测试-手枪',
        name: '测试-手枪',
        description: '',
        nameEn: '',
        nameJa: '',
        descriptionEn: '',
        descriptionJa: '',
        magazine: '10',
        attackSpeed: '1.000000',
        energyCost: '0',
        baseDamage: '0',
        attackRange: '500',
        attackModeUids: ['am1'],
        slotUids: ['sl1'],
      },
    ];
    seedProjectFile(JSON.stringify(project));

    await renderApp();
    fireEvent.click(within(rail()).getByText('导出'));
    const tab = [...document.querySelectorAll('.export-nav')].find((item) =>
      item.textContent?.startsWith('GAS武器'),
    ) as HTMLElement;
    fireEvent.click(tab);

    const headers = [...document.querySelectorAll('.preview-table thead th')].map(
      (th) => th.textContent,
    );
    // 技能列表 / 修改器列表已经删掉，换成能量消耗
    expect(headers).toEqual([
      '（行名）',
      '武器名',
      '武器描述',
      '弹匣容量',
      '攻击速度',
      '基础伤害',
      '能量消耗',
      '攻击范围',
      '支持攻击模式列表',
      '支持插槽列表',
      '武器图标',
      '武器类',
    ]);

    const cells = [...document.querySelectorAll('.preview-table tbody tr.line-row td')].map(
      (td) => td.textContent,
    );
    expect(cells).toEqual([
      'WEA_测试-手枪',
      // 武器名 / 武器描述导出的是文本 key（中文在「武器配置本地化」页里看）
      'TXT_WeaponName_WEA_测试-手枪',
      'TXT_WeaponInfo_WEA_测试-手枪',
      '10',
      '1.000000',
      '0',
      '0',
      '500',
      '(TXT_AttackMode_手动攻击)',
      '("111")',
      'PIC_WEA_测试-手枪',
      "/Script/Engine.BlueprintGeneratedClass'/Game/GameContent/BP/Weapon/WeaponActors/BP_Weapon_测试-手枪.BP_Weapon_测试-手枪_C'",
    ]);
  });
});
