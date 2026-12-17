/**
 * 商品表（物品模块「商品」子模块）。
 *
 * 导出「商品」子表的列顺序照 TB-商品.csv；物品 / 货币引用都存物品的 uid，
 * 只有导出和读老数据时才会按物品 ID 翻译。
 */

import { ITEM_TYPE_EXPORT_PREFIX } from './item-types';
import type { GoodsRow, Project } from './types';

export const GOODS_ID_PREFIX = 'GOOD_';
/** 可购组数选「无限」时固定存 / 导出 -1 */
export const GOODS_MAX_GROUPS_UNLIMITED = -1;
export const GOODS_HEADER: readonly string[] = [
  '---',
  '物品ID',
  '每组数量',
  '每组价格',
  '可购组数',
  '货币物品ID',
];

/** 每组数量 / 每组价格的默认值与导出口径：整数，旧数据没有就按 0 */
export function goodsInteger(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
}

/**
 * 可购组数的有效值：-1 表示无限；有限时至少为 1。
 *
 * 旧数据里的 0、负数（-1 除外）和小数在这里统一归一；旧数据没有该字段时按有限的 1。
 */
export function goodsMaxGroups(value: unknown): number {
  const n = goodsInteger(value);
  return n === GOODS_MAX_GROUPS_UNLIMITED ? GOODS_MAX_GROUPS_UNLIMITED : Math.max(1, n);
}

/**
 * 新商品默认带的货币物品：物品表里类型为「货币」的第一个物品的 uid。
 *
 * 认类型时先看导出名称（TXT_ItemType_货币），显示名称被策划改了也还认得出；
 * 再退一步看显示名称「货币」。找不到就留空。
 */
export function defaultCurrencyItemUid(
  project: Pick<Project, 'items' | 'itemTypes'>,
): string {
  const currencyType =
    project.itemTypes.find(
      (row) => row.exportName.trim() === `${ITEM_TYPE_EXPORT_PREFIX}货币`,
    ) ?? project.itemTypes.find((row) => row.name.trim() === '货币');
  if (currencyType === undefined) return '';
  return project.items.find((item) => item.itemTypeUid === currencyType.uid)?.uid ?? '';
}

/** 商品行有没有可导出的内容（全是空值 / 默认值 0 与有限的 1 的行不占子表） */
export function goodsRowHasContent(row: GoodsRow): boolean {
  const maxGroups = goodsInteger(row.maxGroups);
  return (
    row.id.trim() !== '' ||
    row.itemUid !== '' ||
    row.currencyItemUid !== '' ||
    goodsInteger(row.groupQuantity) !== 0 ||
    goodsInteger(row.groupPrice) !== 0 ||
    maxGroups === GOODS_MAX_GROUPS_UNLIMITED ||
    maxGroups > 1
  );
}
