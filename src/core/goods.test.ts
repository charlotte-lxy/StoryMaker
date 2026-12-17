import { describe, expect, it } from 'vitest';

import { createEmptyProject } from '../state/operations';
import { GOODS_SHEET, ITEM_HEADER, buildAllSheets, buildGoodsRows } from './export';
import {
  GOODS_HEADER,
  GOODS_ID_PREFIX,
  GOODS_MAX_GROUPS_UNLIMITED,
  defaultCurrencyItemUid,
  goodsInteger,
  goodsMaxGroups,
  goodsRowHasContent,
} from './goods';
import type { GoodsRow } from './types';

function goodsRow(patch: Partial<GoodsRow> = {}): GoodsRow {
  return {
    uid: 'g1',
    id: 'GOOD_Test_01',
    itemUid: '',
    groupQuantity: 0,
    groupPrice: 0,
    maxGroups: 1,
    currencyItemUid: '',
    ...patch,
  };
}

describe('商品表', () => {
  it('列顺序照 TB-商品.csv，商品ID 默认前缀 GOOD_；物品表不再有物品价格', () => {
    expect(GOODS_HEADER).toEqual([
      '---',
      '物品ID',
      '每组数量',
      '每组价格',
      '可购组数',
      '货币物品ID',
    ]);
    expect(GOODS_ID_PREFIX).toBe('GOOD_');
    expect(ITEM_HEADER).toEqual([
      '---',
      '物品名称',
      '物品类型',
      '物品图标',
      '物品详情',
      '使用效果',
    ]);
    expect(ITEM_HEADER).not.toContain('物品价格');
  });

  it('三个数值字段都是整数，非数字 / 无限值按 0', () => {
    expect(goodsInteger(5.9)).toBe(5);
    expect(goodsInteger(-1.9)).toBe(-1);
    expect(goodsInteger(0)).toBe(0);
    expect(goodsInteger(Number.POSITIVE_INFINITY)).toBe(0);
    expect(goodsInteger(Number.NaN)).toBe(0);
    expect(goodsInteger('5')).toBe(0);
    expect(goodsInteger(undefined)).toBe(0);
  });

  it('可购组数：-1 表示无限，有限时至少为 1', () => {
    expect(GOODS_MAX_GROUPS_UNLIMITED).toBe(-1);
    expect(goodsMaxGroups(-1)).toBe(-1);
    expect(goodsMaxGroups(-1.9)).toBe(-1);
    expect(goodsMaxGroups(0)).toBe(1);
    expect(goodsMaxGroups(-5)).toBe(1);
    expect(goodsMaxGroups(0.9)).toBe(1);
    expect(goodsMaxGroups(1)).toBe(1);
    expect(goodsMaxGroups(4.9)).toBe(4);
    expect(goodsMaxGroups(Number.NaN)).toBe(1);
    expect(goodsMaxGroups(undefined)).toBe(1);
  });

  it('商品行有任意非空 / 非默认值内容才算有内容', () => {
    expect(goodsRowHasContent(goodsRow({ id: '', uid: 'g-empty' }))).toBe(false);
    expect(goodsRowHasContent(goodsRow({ id: '   ' }))).toBe(false);
    expect(goodsRowHasContent(goodsRow({ currencyItemUid: 'i-coin' }))).toBe(true);
    expect(goodsRowHasContent(goodsRow({ id: '', maxGroups: -1 }))).toBe(true);
    expect(goodsRowHasContent(goodsRow({ id: '', maxGroups: 2 }))).toBe(true);
    expect(goodsRowHasContent(goodsRow({ id: '', maxGroups: 1 }))).toBe(false);
    expect(goodsRowHasContent(goodsRow({ id: '', maxGroups: 0 }))).toBe(false);
    expect(goodsRowHasContent(goodsRow({ id: '', groupPrice: 0.9 }))).toBe(false);
  });

  it('导出按物品 ID 翻译 uid；空行不占子表；未知引用留空；数值取整；空单元格用空字符串', () => {
    const project = createEmptyProject();
    project.items = [
      { uid: 'i-sword', id: 'Item_Sword', name: '剑' },
      { uid: 'i-coin', id: 'Item_Coin', name: '金币' },
    ];
    project.goods = [
      goodsRow({
        uid: 'g1',
        id: 'GOOD_Test_01',
        itemUid: 'i-sword',
        groupQuantity: 5,
        groupPrice: 10,
        maxGroups: -1,
        currencyItemUid: 'i-coin',
      }),
      goodsRow({ uid: 'g-empty', id: '' }),
      goodsRow({
        uid: 'g2',
        id: 'GOOD_2',
        itemUid: 'missing-item',
        groupQuantity: 2.9,
        groupPrice: 3.9,
        maxGroups: 4.9,
        currencyItemUid: 'missing-currency',
      }),
      goodsRow({ uid: 'g3', id: 'GOOD_3' }),
    ];

    expect(buildGoodsRows(project)).toEqual([
      [...GOODS_HEADER],
      ['GOOD_Test_01', 'Item_Sword', '5', '10', '-1', 'Item_Coin'],
      ['GOOD_2', '', '2', '3', '4', ''],
      ['GOOD_3', '', '0', '0', '1', ''],
    ]);

    const sheets = buildAllSheets(project);
    const goods = sheets.find((sheet) => sheet.name === GOODS_SHEET);
    expect(goods).toEqual({ name: '商品', rows: buildGoodsRows(project) });
    expect(sheets.find((sheet) => sheet.name === '物品')?.rows[0]).not.toContain('物品价格');
  });

  it('货币物品默认选物品表里类型为「货币」的首个物品；改显示名称仍认导出名称；找不到留空', () => {
    const project = createEmptyProject();
    const currencyType = project.itemTypes.find((type) => type.name === '货币')!;
    const propType = project.itemTypes.find((type) => type.name === '道具')!;
    project.items = [
      { uid: 'i-prop', id: 'Item_Prop', name: '道具', itemTypeUid: propType.uid },
      { uid: 'i-gold', id: 'Item_Gold', name: '金币', itemTypeUid: currencyType.uid },
      { uid: 'i-gem', id: 'Item_Gem', name: '钻石', itemTypeUid: currencyType.uid },
    ];
    expect(defaultCurrencyItemUid(project)).toBe('i-gold');

    // 显示名称改成「金钱」，导出名称仍是 TXT_ItemType_货币 → 仍能认出
    project.itemTypes = project.itemTypes.map((type) =>
      type.uid === currencyType.uid ? { ...type, name: '金钱' } : type,
    );
    expect(defaultCurrencyItemUid(project)).toBe('i-gold');

    // 没有带「货币」标记的类型 → 留空
    project.itemTypes = project.itemTypes.filter((type) => type.uid !== currencyType.uid);
    expect(defaultCurrencyItemUid(project)).toBe('');

    // 只有「道具」类型的物品 → 留空
    const onlyProps = createEmptyProject();
    onlyProps.items = [
      { uid: 'i-prop', id: 'Item_Prop', name: '道具', itemTypeUid: onlyProps.itemTypes[1].uid },
    ];
    expect(defaultCurrencyItemUid(onlyProps)).toBe('');
  });
});
