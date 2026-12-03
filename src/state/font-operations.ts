/**
 * 字体模块的增删改：先有字体族系（一个族系对应 UE 里一个 Font 资产），
 * 字体挂在一个族系下面。文本框控件的 `fontFamily` 存字体的显示名称，
 * 所以改显示名称时要把它一起改掉。
 */

import { newUid } from '../core/ids';
import { DEFAULT_FONT_FAMILY } from '../core/textbox';
import type { FontFamilyRow, FontRow, Project } from '../core/types';
import { mutate } from './operations';

/** 项目里的字体族系；老项目还没归一化时按空表处理 */
export function familiesOf(project: Project): FontFamilyRow[] {
  return project.fontFamilies ?? [];
}

/** 项目里的字体表；老项目还没归一化时按空表处理 */
export function fontsOf(project: Project): FontRow[] {
  return project.fonts ?? [];
}

/** 新建一个字体族系，名字重复时自动加序号；返回新项目 */
export function addFontFamily(project: Project, name: string): Project {
  return mutate(project, (draft) => {
    const list = draft.fontFamilies ?? (draft.fontFamilies = []);
    list.push({ uid: newUid(), name: uniqueFamilyName(list, name) });
  });
}

/** 族系重名时往后排：正文体、正文体 2… */
function uniqueFamilyName(list: readonly FontFamilyRow[], name: string): string {
  const base = name.trim() === '' ? '字体族系' : name.trim();
  const taken = new Set(list.map((row) => row.name.trim()));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

/** 改族系名称 */
export function updateFontFamily(
  project: Project,
  uid: string,
  patch: Partial<Omit<FontFamilyRow, 'uid'>>,
): Project {
  return mutate(project, (draft) => {
    const row = draft.fontFamilies?.find((item) => item.uid === uid);
    if (row === undefined) return;
    if (patch.name !== undefined) row.name = patch.name;
  });
}

/** 改字体根目录（相对 /Game，如 GameContent/Asset/Font） */
export function updateFontFolder(project: Project, folder: string): Project {
  return mutate(project, (draft) => {
    draft.fontFolder = folder.trim().replace(/^\/?Game\//i, '').replace(/^\/+|\/+$/g, '');
  });
}

/** 删族系：族系里的字体一起删，用着这些字体的控件退回默认字体 */
export function removeFontFamily(project: Project, uid: string): Project {
  return mutate(project, (draft) => {
    const families = draft.fontFamilies ?? [];
    if (!families.some((item) => item.uid === uid)) return;
    draft.fontFamilies = families.filter((item) => item.uid !== uid);
    const removed = (draft.fonts ?? []).filter((item) => item.familyUid === uid);
    draft.fonts = (draft.fonts ?? []).filter((item) => item.familyUid !== uid);
    fallbackControls(draft.textBoxes ?? [], new Set(removed.map((item) => item.name)));
  });
}

/** 加一条字体；名字空着时用文件名兜底，字体命名默认 Default */
export function addFont(
  project: Project,
  familyUid: string,
  name: string,
  fileName: string,
  fontName = 'Default',
): Project {
  return mutate(project, (draft) => {
    const fallback = fileName.replace(/\.[^.]+$/, '');
    const row: FontRow = {
      uid: newUid(),
      familyUid,
      name: name.trim() === '' ? fallback : name.trim(),
      fontName: fontName.trim() === '' ? 'Default' : fontName.trim(),
      fileName,
    };
    const list = draft.fonts ?? (draft.fonts = []);
    list.push(row);
  });
}

/** 把一条字体挪到另一个族系（字体模块里拖到别的族系上） */
export function moveFont(project: Project, uid: string, familyUid: string): Project {
  return mutate(project, (draft) => {
    const row = draft.fonts?.find((item) => item.uid === uid);
    if (row === undefined || row.familyUid === familyUid) return;
    if (!(draft.fontFamilies ?? []).some((family) => family.uid === familyUid)) return;
    row.familyUid = familyUid;
  });
}

/**
 * 改一条字体的显示名称 / 字体命名 / 文件名 / 所属族系。
 *
 * 显示名称变了，文本框里所有用着旧名字的控件一起改，引用不会断。
 */
export function updateFont(
  project: Project,
  uid: string,
  patch: Partial<Omit<FontRow, 'uid'>>,
): Project {
  return mutate(project, (draft) => {
    const row = draft.fonts?.find((item) => item.uid === uid);
    if (row === undefined) return;

    const previous = row.name;
    if (patch.name !== undefined) row.name = patch.name;
    if (patch.familyUid !== undefined) row.familyUid = patch.familyUid;
    if (patch.fontName !== undefined) row.fontName = patch.fontName;
    if (patch.fileName !== undefined) row.fileName = patch.fileName;

    if (patch.name !== undefined && patch.name !== previous) {
      renameControls(draft.textBoxes ?? [], previous, patch.name);
    }
  });
}

/** 删一条字体；用着它的控件退回到默认字体，不至于导出成不存在的名字 */
export function removeFont(project: Project, uid: string): Project {
  return mutate(project, (draft) => {
    const row = draft.fonts?.find((item) => item.uid === uid);
    if (row === undefined) return;
    const name = row.name;
    draft.fonts = (draft.fonts ?? []).filter((item) => item.uid !== uid);
    fallbackControls(draft.textBoxes ?? [], new Set([name]));
  });
}

function renameControls(
  textBoxes: Project['textBoxes'],
  previous: string,
  next: string,
): void {
  for (const textBox of textBoxes) {
    for (const control of textBox.controls) {
      if (control.fontFamily === previous) control.fontFamily = next;
    }
  }
}

function fallbackControls(textBoxes: Project['textBoxes'], names: Set<string>): void {
  for (const textBox of textBoxes) {
    for (const control of textBox.controls) {
      if (names.has(control.fontFamily)) control.fontFamily = DEFAULT_FONT_FAMILY;
    }
  }
}
