import { describe, expect, it } from 'vitest';

import { collectItemIcons, itemIconId } from './item-icons';
import { buildImageRows } from './image-export';
import { createEmptyProject } from '../state/operations';
import type { Project } from './types';

/** 两件物品 + 「物品图标」分类 */
function makeProject(): Project {
  const project = createEmptyProject();
  project.items = [
    { uid: 'i1', id: 'Item_Coin', name: '金币' },
    { uid: 'i2', id: 'Item_Key', name: '钥匙' },
  ];
  return project;
}

describe('物品图标', () => {
  it('图片 ID 是 PIC_<物品ID>', () => {
    expect(itemIconId('Item_Coin')).toBe('PIC_Item_Coin');
    expect(itemIconId('  ')).toBe('');
  });

  it('每个物品一条：分类「物品图标」，路径是分类路径 + 图片 ID', () => {
    const icons = collectItemIcons(makeProject());
    expect(icons.map((icon) => icon.id)).toEqual(['PIC_Item_Coin', 'PIC_Item_Key']);
    expect(icons[0]).toMatchObject({
      itemId: 'Item_Coin',
      itemName: '金币',
      categoryName: '物品图标',
      note: '金币',
    });
    expect(icons[0].path).toBe(
      "/Script/Engine.Texture2D'/Game/GameContent/Asset/Image/ItemIcon/PIC_Item_Coin.PIC_Item_Coin'",
    );
    // 没填名字的物品，备注用 ID
    expect(
      collectItemIcons({
        ...makeProject(),
        items: [{ uid: 'i1', id: 'Item_Coin', name: '' }],
      })[0].note,
    ).toBe('Item_Coin');
  });

  it('物品 ID 空着的不收', () => {
    const project = makeProject();
    project.items[0].id = '  ';
    expect(collectItemIcons(project).map((icon) => icon.id)).toEqual(['PIC_Item_Key']);
  });

  it('分类被改名 / 改路径：图标路径跟着分类走', () => {
    const project = makeProject();
    project.imageCategories = project.imageCategories.map((row) =>
      row.system === 'itemIcons'
        ? { ...row, name: '物品图标（旧）', path: '/Game/Art/Items' }
        : row,
    );
    const icons = collectItemIcons(project);
    expect(icons[0].categoryName).toBe('物品图标（旧）');
    expect(icons[0].path).toBe(
      "/Script/Engine.Texture2D'/Game/Art/Items/PIC_Item_Coin.PIC_Item_Coin'",
    );
  });

  it('接在「图片」子表最后（表情图片与武器图标之后），同 ID 手填行优先', () => {
    const project = makeProject();
    const ids = buildImageRows(project).slice(1).map((row) => row[0]);
    expect(ids).toEqual(['PIC_Item_Coin', 'PIC_Item_Key']);

    project.images = [
      {
        uid: 'img1',
        id: 'PIC_Item_Coin',
        name: '手填图片',
        categoryUid: project.imageCategories.find((row) => row.system === 'itemIcons')?.uid ?? '',
      },
    ];
    const rows = buildImageRows(project).slice(1);
    expect(rows.map((row) => row[0])).toEqual(['PIC_Item_Coin', 'PIC_Item_Key']);
    expect(rows[0][2]).toBe('手填图片');
  });
});
