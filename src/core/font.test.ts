import { describe, expect, it } from 'vitest';

import {
  assetNameOf,
  familyAssetPath,
  familyFolderPath,
  familyPackagePath,
  fontFaceAssetPath,
  fontFacePackagePath,
  fontRowId,
} from './font';
import { createEmptyProject } from '../state/operations';

function makeProject() {
  const project = createEmptyProject();
  project.fontFolder = 'GameContent/Asset/Font';
  return project;
}

describe('字体在 UE 里的路径', () => {
  it('名字里的空格与括号换成下划线，中文和连字符保留', () => {
    expect(assetNameOf('OPPO Sans20-光(OPPOSans20-Light)')).toBe(
      'OPPO_Sans20-光_OPPOSans20-Light',
    );
    expect(assetNameOf('  两侧有空格  ')).toBe('两侧有空格');
    expect(assetNameOf('思源黑体-Bold')).toBe('思源黑体-Bold');
  });

  it('族系名带空格时，文件夹与 F_ 资产名都用下划线', () => {
    const project = makeProject();
    expect(familyFolderPath(project, 'My Family')).toBe(
      '/Game/GameContent/Asset/Font/My_Family',
    );
    expect(familyPackagePath(project, 'My Family')).toBe(
      '/Game/GameContent/Asset/Font/My_Family/F_My_Family',
    );
    expect(familyAssetPath(project, 'My Family')).toBe(
      '/Game/GameContent/Asset/Font/My_Family/F_My_Family.F_My_Family',
    );
  });

  it('字体文件名带空格时，FontFace 资产名也用下划线', () => {
    const project = makeProject();
    expect(fontFacePackagePath(project, 'SourceHanSansCN', 'OPPO Sans20-光')).toBe(
      '/Game/GameContent/Asset/Font/SourceHanSansCN/OPPO_Sans20-光',
    );
    expect(fontFaceAssetPath(project, 'SourceHanSansCN', 'OPPO Sans20-光')).toBe(
      '/Game/GameContent/Asset/Font/SourceHanSansCN/OPPO_Sans20-光.OPPO_Sans20-光',
    );
  });

  it('字体子表的行名保留原样的族系名与字体命名', () => {
    expect(fontRowId('My Family', 'Extra Bold')).toBe('My Family-Extra Bold');
  });
});
