// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import type { CommandTargets } from '../core/command-build';
import type { CommandDef, CommandParamDef, ParamSource } from '../core/types';
import { CommandListInput } from './CommandListInput';

afterEach(cleanup);

function param(
  uid: string,
  name: string,
  source: ParamSource,
  required = true,
  options: string[] = [],
): CommandParamDef {
  return { uid, name, source, options, required, note: '' };
}

const targets: CommandTargets = {
  characters: [
    { id: 'char-1', label: '角色1' },
    { id: 'char-2', label: '角色2' },
  ],
  items: [{ id: 'item-1', label: '金币（Item_Coin）' }],
  quests: [],
  images: [],
  sounds: [],
  lines: [{ id: 'line-1', label: '第一句' }],
  textBoxes: [],
  uids: new Set(),
};

function Harness({ defs, initial = [''] }: { defs: CommandDef[]; initial?: string[] }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <output data-testid="value">{value.join('\n')}</output>
      <CommandListInput
        value={value}
        defs={defs}
        category="指令"
        targets={targets}
        expressionsOf={(characterUid) => (characterUid === 'char-1' ? ['平静', '开心'] : [])}
        actionsOf={(characterUid) => (characterUid === 'char-1' ? ['站立', '挥手'] : [])}
        onChange={setValue}
      />
    </>
  );
}

function paramControl(name: string): HTMLSelectElement {
  const label = [...document.querySelectorAll('.command-param-name')].find(
    (element) => element.textContent === name,
  );
  const control = label?.nextElementSibling;
  if (!(control instanceof HTMLSelectElement)) throw new Error(`找不到参数控件：${name}`);
  return control;
}

const backpackDef: CommandDef = {
  uid: 'backpack',
  category: '指令',
  head: '背包',
  branch: '',
  note: '',
  params: [
    param('p-item', '物品', 'item'),
    param('p-op', '运算符', 'fixed', true, ['+', '-', '=']),
    param('p-count', '数量', 'number'),
    param('p-note', '备注', 'fixed', false, ['甲', '乙']),
  ],
};

describe('指令下拉的默认选项', () => {
  it('无分支指令：选完主指令，必填下拉默认项就写进指令文本', () => {
    render(<Harness defs={[backpackDef]} />);

    fireEvent.change(screen.getByTitle('选择指令（主指令）'), { target: { value: '背包' } });

    expect(paramControl('物品').value).toBe('item-1');
    expect(paramControl('运算符').value).toBe('+');
    expect(paramControl('备注').value).toBe('');
    expect(screen.getByTestId('value').textContent).toBe('背包||物品:item-1;运算符:+');
  });

  it('有分支指令：选完分支，必填的角色与依赖角色的表情默认项一并写入', () => {
    const storyDef: CommandDef = {
      uid: 'story',
      category: '指令',
      head: '剧情',
      branch: '演出',
      note: '',
      params: [
        param('p-role', '角色', 'character'),
        param('p-face', '表情', 'expression'),
        param('p-action', '动作', 'action', false),
      ],
    };
    render(<Harness defs={[storyDef]} />);

    fireEvent.change(screen.getByTitle('选择指令（主指令）'), { target: { value: '剧情' } });
    fireEvent.change(screen.getByTitle('分支'), { target: { value: '演出' } });

    expect(paramControl('角色').value).toBe('char-1');
    expect(paramControl('表情').value).toBe('平静');
    // 非必填的动作仍然显示「不填」，不替用户做决定
    expect(paramControl('动作').value).toBe('');
    expect(screen.getByTestId('value').textContent).toBe('剧情|演出|角色:char-1;表情:平静');
  });

  it('老数据里必填下拉为空时显示「请选择…」，不把第一项伪装成已选', () => {
    render(<Harness defs={[backpackDef]} initial={['背包||']} />);

    expect(screen.getByTestId('value').textContent).toBe('背包||');
    const itemSelect = paramControl('物品');
    expect(itemSelect.value).toBe('');
    expect(itemSelect.selectedOptions[0].textContent).toBe('请选择…');
  });
});
