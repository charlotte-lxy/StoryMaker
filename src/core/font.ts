import type { FontFamilyRow, FontRow, Project } from './types';

/** 字体落在 UE 里的根目录：一个族系一个子文件夹，里面一个 Font 资产 */
export const FONT_ROOT = '/Game/GameContent/Asset/Font';

/** 族系的默认存储路径：根目录 / 族系名 */
export function defaultFamilyPath(name: string): string {
  return `${FONT_ROOT}/${name.trim()}`;
}

/** 族系对应的 Font 资产路径（导出字体子表第二列用） */
export function familyAssetPath(family: FontFamilyRow): string {
  const base = family.path.trim() === '' ? defaultFamilyPath(family.name) : family.path.trim();
  const name = family.name.trim();
  return `${base}/F_${name}.F_${name}`;
}

/** 字体子表的行名：族系名-字体命名 */
export function fontRowId(familyName: string, fontName: string): string {
  return `${familyName.trim()}-${fontName.trim()}`;
}

/** 按显示名称找那条字体（文本控件里存的是显示名称） */
export function fontByDisplayName(project: Project, displayName: string): FontRow | undefined {
  const name = displayName.trim();
  if (name === '') return undefined;
  return project.fonts.find((row) => row.name.trim() === name);
}

/** 显示名称 → 字体子表的行名；找不到返回空串 */
export function fontRowIdOfDisplayName(project: Project, displayName: string): string {
  const font = fontByDisplayName(project, displayName);
  if (font === undefined) return '';
  const family = project.fontFamilies.find((row) => row.uid === font.familyUid);
  return fontRowId(family?.name ?? '', font.fontName);
}
