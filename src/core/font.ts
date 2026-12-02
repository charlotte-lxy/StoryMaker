import type { FontRow, Project } from './types';

/**
 * 字体在 UE 里的存放位置。
 *
 * 根目录在「导出 → Unreal 导入设置 → 前缀配置」里配（`project.fontFolder`，
 * 相对 /Game，默认 `GameContent/Asset/Font`）。一个族系一个子文件夹：
 *
 *   <根目录>/<族系名>/F_<族系名>        ← 族系（UFont，CompositeFont 里挂字体样式）
 *   <根目录>/<族系名>/<字体文件名>       ← 每个字体文件一个 FontFace 资产
 */

/** 默认根目录（相对 /Game） */
export const DEFAULT_FONT_FOLDER = 'GameContent/Asset/Font';

/** 去掉开头的 /Game 与多余的斜杠，得到「相对 /Game」的那一段 */
export function fontFolderOf(project: Project): string {
  const raw = (project.fontFolder ?? '').trim();
  const trimmed = raw
    .replace(/^\/?Game\//i, '')
    .replace(/^\/+|\/+$/g, '')
    .trim();
  return trimmed === '' ? DEFAULT_FONT_FOLDER : trimmed;
}

/** 根目录的绝对路径，如 /Game/GameContent/Asset/Font */
export function fontRootPath(project: Project): string {
  return `/Game/${fontFolderOf(project)}`;
}

/** 某个族系所在的文件夹 */
export function familyFolderPath(project: Project, familyName: string): string {
  const name = familyName.trim();
  return name === '' ? fontRootPath(project) : `${fontRootPath(project)}/${name}`;
}

/** 族系对应的 UFont 资产路径（导出字体子表第二列用） */
export function familyAssetPath(project: Project, familyName: string): string {
  const name = familyName.trim();
  return `${familyFolderPath(project, name)}/F_${name}.F_${name}`;
}

/** 字体文件对应的 FontFace 资产路径（导入到 UE 时用） */
export function fontFaceAssetPath(project: Project, familyName: string, faceName: string): string {
  const face = faceName.trim();
  return `${familyFolderPath(project, familyName)}/${face}.${face}`;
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
