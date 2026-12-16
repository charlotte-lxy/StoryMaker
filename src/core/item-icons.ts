/**
 * 物品图标（每个物品一张图）。
 *
 * 物品表里不单独存图标 ID：它是按物品 ID 现算的 `PIC_<物品ID>`，
 * 立绘模块的「物品图标」页把它们收集起来，导出「图片」子表时接在手填图片、表情图片与武器图标后面。
 *
 *   分类 = 「物品图标」（立绘页的分类表里可以改名 / 改路径）
 *   路径 = `<分类存储路径>/<图片ID>.<图片ID>`（图标直接放在分类这一层）
 */

import { texturePath } from './asset-path';
import type { AssetCategoryRow, Project } from './types';

/** 物品图标默认用的分类名 */
export const ITEM_ICON_CATEGORY = '物品图标';

/** 物品图标分类的默认存储路径 */
export const ITEM_ICON_ROOT = '/Game/GameContent/Asset/Image/ItemIcon';

/** 一条物品图标 */
export interface ItemIcon {
  /** 图片 ID，也是导出「图片」子表的行名 */
  id: string;
  itemUid: string;
  itemId: string;
  itemName: string;
  categoryUid: string;
  categoryName: string;
  /** 完整的 Texture2D 资源路径；分类或物品 ID 缺一个时为空串 */
  path: string;
  /** 备注列：物品名 */
  note: string;
}

/** 物品图标的图片 ID：PIC_<物品ID> */
export function itemIconId(itemId: string): string {
  const id = itemId.trim();
  return id === '' ? '' : `PIC_${id}`;
}

/** 找物品图标那个分类（先认标记，老数据按名字兜底） */
export function itemIconCategoryOf(project: Project): AssetCategoryRow | undefined {
  return project.imageCategories.find(
    (row) => row.system === 'itemIcons' || row.name.trim() === ITEM_ICON_CATEGORY,
  );
}

/** 收集全部物品的图标（按物品表顺序） */
export function collectItemIcons(project: Project): ItemIcon[] {
  const category = itemIconCategoryOf(project);
  const out: ItemIcon[] = [];

  for (const item of project.items) {
    const itemId = item.id.trim();
    if (itemId === '') continue;
    const id = itemIconId(itemId);
    if (id === '') continue;
    const name = item.name.trim() === '' ? itemId : item.name.trim();
    out.push({
      id,
      itemUid: item.uid,
      itemId,
      itemName: name,
      categoryUid: category?.uid ?? '',
      categoryName: category?.name ?? '',
      path: texturePath(category?.path ?? '', id),
      note: name,
    });
  }

  return out;
}
