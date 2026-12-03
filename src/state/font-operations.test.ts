import { describe, expect, it } from 'vitest';

import { familyAssetPath } from '../core/font';
import { createEmptyProject } from './operations';
import {
  addFont,
  addFontFamily,
  familiesOf,
  fontsOf,
  moveFont,
  removeFont,
  removeFontFamily,
  updateFont,
  updateFontFamily,
  updateFontFolder,
} from './font-operations';

describe('字体模块的操作', () => {
  it('新建族系只记名字，重名自动往后排', () => {
    const project = addFontFamily(createEmptyProject(), '思源黑体');
    const again = addFontFamily(project, '思源黑体');

    expect(familiesOf(project)).toHaveLength(1);
    expect(familiesOf(project)[0].name).toBe('思源黑体');
    expect(familiesOf(again).map((row) => row.name)).toEqual(['思源黑体', '思源黑体 2']);
  });

  it('族系可以改名，字体根目录跟着前缀配置走', () => {
    const project = addFontFamily(createEmptyProject(), '黑体');
    const uid = familiesOf(project)[0].uid;
    const renamed = updateFontFamily(project, uid, { name: '宋体' });
    expect(familiesOf(renamed)[0].name).toBe('宋体');
    expect(familyAssetPath(renamed, '宋体')).toBe(
      '/Game/GameContent/Asset/Font/宋体/F_宋体.F_宋体',
    );
    expect(familyAssetPath(updateFontFolder(renamed, 'StoryMaker/Font'), '宋体')).toBe(
      '/Game/StoryMaker/Font/宋体/F_宋体.F_宋体',
    );
  });

  it('字体挂在族系下，改显示名称会把用着它的控件一起改', () => {
    const base = addFontFamily(createEmptyProject(), '黑体');
    const familyUid = familiesOf(base)[0].uid;
    const withFont = addFont(base, familyUid, '黑体粗', 'simhei.ttf', 'Bold');
    const fontUid = fontsOf(withFont)[0].uid;

    expect(fontsOf(withFont)[0]).toMatchObject({
      familyUid,
      name: '黑体粗',
      fontName: 'Bold',
      fileName: 'simhei.ttf',
    });

    const project = structuredClone(withFont);
    project.textBoxes[0].controls[2].fontFamily = '黑体粗';
    const renamed = updateFont(project, fontUid, { name: '黑体粗体' });
    expect(renamed.textBoxes[0].controls[2].fontFamily).toBe('黑体粗体');
  });

  it('字体命名默认是 Default', () => {
    const base = addFontFamily(createEmptyProject(), '黑体');
    const familyUid = familiesOf(base)[0].uid;
    const withFont = addFont(base, familyUid, '黑体粗', 'simhei.ttf');

    expect(fontsOf(withFont)[0].fontName).toBe('Default');
  });

  it('能把字体挪到另一个族系，族系不存在时不动', () => {
    const base = addFontFamily(addFontFamily(createEmptyProject(), '黑体'), '宋体');
    const [first, second] = familiesOf(base);
    const withFont = addFont(base, first.uid, '黑体粗', 'simhei.ttf');
    const fontUid = fontsOf(withFont)[0].uid;

    const moved = moveFont(withFont, fontUid, second.uid);
    expect(fontsOf(moved)[0].familyUid).toBe(second.uid);

    const untouched = moveFont(moved, fontUid, 'missing');
    expect(fontsOf(untouched)[0].familyUid).toBe(second.uid);
  });

  it('删字体时，用着它的控件退回默认字体', () => {
    const base = addFontFamily(createEmptyProject(), '黑体');
    const familyUid = familiesOf(base)[0].uid;
    const withFont = addFont(base, familyUid, '黑体粗', 'simhei.ttf');
    const fontUid = fontsOf(withFont)[0].uid;

    const project = structuredClone(withFont);
    project.textBoxes[0].controls[2].fontFamily = '黑体粗';
    const removed = removeFont(project, fontUid);
    expect(fontsOf(removed)).toEqual([]);
    expect(removed.textBoxes[0].controls[2].fontFamily).toBe('微软雅黑');
  });

  it('删族系时，族系里的字体一起删，控件退回默认字体', () => {
    const base = addFontFamily(createEmptyProject(), '黑体');
    const familyUid = familiesOf(base)[0].uid;
    const withFont = addFont(base, familyUid, '黑体粗', 'simhei.ttf');

    const project = structuredClone(withFont);
    project.textBoxes[0].controls[2].fontFamily = '黑体粗';
    const removed = removeFontFamily(project, familyUid);
    expect(familiesOf(removed)).toEqual([]);
    expect(fontsOf(removed)).toEqual([]);
    expect(removed.textBoxes[0].controls[2].fontFamily).toBe('微软雅黑');
  });
});
