/**
 * 物品类型配置。
 *
 * 显示名称给物品表的下拉用，导出名称写进「物品」子表的「物品类型」列，
 * 同时也是本地化表里的 key（如 TXT_ItemType_货币）。
 */

import { newUid } from './ids';
import type { GasOptionRow } from './types';

/** 物品类型导出名称前缀（同时也是本地化 key 前缀） */
export const ITEM_TYPE_EXPORT_PREFIX = 'TXT_ItemType_';

/** 新项目的默认物品类型 */
export const DEFAULT_ITEM_TYPES: readonly { name: string; exportName: string }[] = [
  { name: '货币', exportName: `${ITEM_TYPE_EXPORT_PREFIX}货币` },
  { name: '道具', exportName: `${ITEM_TYPE_EXPORT_PREFIX}道具` },
  { name: '好感度', exportName: `${ITEM_TYPE_EXPORT_PREFIX}好感度` },
  { name: '其他变量', exportName: `${ITEM_TYPE_EXPORT_PREFIX}其他变量` },
];

/** 给新项目 / 老项目用的默认物品类型（每次生成新的 uid） */
export function createDefaultItemTypes(): GasOptionRow[] {
  return DEFAULT_ITEM_TYPES.map((row) => ({
    uid: newUid(),
    name: row.name,
    exportName: row.exportName,
    nameEn: '',
    nameJa: '',
  }));
}
