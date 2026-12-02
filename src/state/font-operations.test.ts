import { describe, expect, it } from 'vitest';

import { createEmptyProject } from './operations';
import {
  addFont,
  addFontFamily,
  familiesOf,
  fontsOf,
  removeFont,
  removeFontFamily,
  updateFont,
  updateFontFamily,
} from './font-operations';

describe('字体模块的操作', () => {
  it('新建族系按默认路径，重名自动往后排', () => {
    const project = addFontFamily(createEmptyProject(), '思源黑体');
    const again = addFontFamily(project, '思源黑体');

    expect(familiesOf(project)).toHaveLength(1);
    expect(familiesOf(project)[0].name).toBe('思源黑体');
    expect(familiesOf(project)[0].path).toBe('/Game/GameContent/Asset/Font/思源黑体');
    expect(familiesOf(again).map((row) => row.name)).toEqual(['思源黑体', '思源黑体 2']);
  });

  it('族系改名时，默认路径跟着改；手改过的路径不动', () => {
    const project = addFontFamily(createEmptyProject(), '黑体');
    const uid = familiesOf(project)[0].uid;
    const renamed = updateFontFamily(project, uid, { name: '宋体' });
    expect(familiesOf(renamed)[0].path).toBe('/Game/GameContent/Asset/Font/宋体');

    const custom = updateFontFamily(project, uid, { path: '/Game/Fonts/Custom' });
    const renamedAgain = updateFontFamily(custom, uid, { name: '楷体' });
    expect(familiesOf(renamedAgain)[0].path).toBe('/Game/Fonts/Custom');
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
