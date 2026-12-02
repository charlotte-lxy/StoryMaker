// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Project } from '../core/types';
import { createEmptyProject } from '../state/operations';
import { FontEditor } from './FontEditor';
import type { AssetLibrary } from './use-asset-library';

afterEach(cleanup);

function makeLibrary(uploadResult: { ok: boolean; message?: string; filePath?: string }): {
  library: AssetLibrary;
  upload: ReturnType<typeof vi.fn>;
} {
  const upload = vi.fn(async () => uploadResult);
  return {
    upload,
    library: {
      available: true,
      folder: 'C:\\StoryMakerData\\Asset',
      loading: false,
      error: '',
      byId: new Map(),
      refresh: () => undefined,
      upload,
      remove: vi.fn(async () => ({ ok: true })),
      rename: vi.fn(async () => ({ ok: true })),
    },
  };
}

function renderEditor(project: Project, library: AssetLibrary | undefined) {
  const onChange = vi.fn();
  render(
    <FontEditor
      project={project}
      assets={library === undefined ? undefined : { library, host: undefined }}
      onChange={onChange}
    />,
  );
  return { onChange };
}

/** 取最后一次 onChange 的项目 */
function lastProject(onChange: ReturnType<typeof vi.fn>): Project {
  return onChange.mock.calls.at(-1)?.[0] as Project;
}

/** 一个有族系、两条字体的项目 */
function withFamily(): Project {
  const project = createEmptyProject();
  project.fontFamilies = [
    { uid: 'family-1', name: '思源黑体', path: '/Game/GameContent/Asset/Font/思源黑体' },
  ];
  project.fonts = [
    {
      uid: 'font-1',
      familyUid: 'family-1',
      name: '思源黑体',
      fontName: 'Regular',
      fileName: 'SourceHanSans.ttf',
    },
    {
      uid: 'font-2',
      familyUid: 'family-1',
      name: '宋体标题',
      fontName: 'Bold',
      fileName: 'b.ttf',
    },
  ];
  return project;
}

describe('字体模块', () => {
  it('还没有族系时给一句提示', () => {
    renderEditor(createEmptyProject(), makeLibrary({ ok: true }).library);
    expect(screen.getByText(/还没有字体族系/)).toBeTruthy();
  });

  it('新建族系会写进项目，默认路径跟着族系名走', () => {
    const { onChange } = renderEditor(createEmptyProject(), makeLibrary({ ok: true }).library);

    fireEvent.click(screen.getByText('＋ 新建字体族系'));

    const next = lastProject(onChange);
    expect(next.fontFamilies).toHaveLength(1);
    expect(next.fontFamilies[0]?.path).toBe(
      `/Game/GameContent/Asset/Font/${next.fontFamilies[0]?.name ?? ''}`,
    );
  });

  it('往族系里导入字体后按原文件名记一行', async () => {
    const { library, upload } = makeLibrary({
      ok: true,
      filePath: 'C:\\StoryMakerData\\Asset\\Fonts\\思源黑体-Regular.ttf',
    });
    const project = createEmptyProject();
    project.fontFamilies = [
      { uid: 'family-1', name: '思源黑体', path: '/Game/GameContent/Asset/Font/思源黑体' },
    ];
    const { onChange } = renderEditor(project, library);

    fireEvent.click(screen.getByText('＋ 添加字体'));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());

    expect(upload).toHaveBeenCalledWith('', 'font', false);
    const next = lastProject(onChange);
    expect(next.fonts).toHaveLength(1);
    expect(next.fonts[0]).toMatchObject({
      familyUid: 'family-1',
      fontName: 'Regular',
      name: '思源黑体-Regular',
      fileName: '思源黑体-Regular.ttf',
    });
  });

  it('改族系名称会连默认路径一起改', () => {
    const project = withFamily();
    const { onChange } = renderEditor(project, makeLibrary({ ok: true }).library);

    fireEvent.change(screen.getByLabelText('字体族系名称 family-1'), {
      target: { value: '正文黑体' },
    });

    const next = lastProject(onChange);
    expect(next.fontFamilies[0]?.name).toBe('正文黑体');
    expect(next.fontFamilies[0]?.path).toBe('/Game/GameContent/Asset/Font/正文黑体');
  });

  it('改字体显示名称会写回，并同步用着它的控件', () => {
    const project = withFamily();
    const first = project.textBoxes[0];
    const textControl = first.controls.find((control) => control.kind === 'text');
    if (textControl !== undefined) textControl.fontFamily = '思源黑体';
    const { onChange } = renderEditor(project, makeLibrary({ ok: true }).library);

    fireEvent.change(screen.getByLabelText('字体显示名称 SourceHanSans.ttf'), {
      target: { value: '正文黑体' },
    });

    const next = lastProject(onChange);
    expect(next.fonts[0]?.name).toBe('正文黑体');
    expect(
      next.textBoxes[0].controls.find((control) => control.kind === 'text')?.fontFamily,
    ).toBe('正文黑体');
  });

  it('删除字体就把那一行去掉', () => {
    const project = withFamily();
    const { onChange } = renderEditor(project, makeLibrary({ ok: true }).library);

    fireEvent.click(screen.getAllByText('删除')[0]);

    const next = lastProject(onChange);
    expect(next.fonts.map((row) => row.uid)).toEqual(['font-2']);
  });

  it('网页版（没有宿主）点添加字体只提示，不写项目', async () => {
    const project = createEmptyProject();
    project.fontFamilies = [
      { uid: 'family-1', name: '思源黑体', path: '/Game/GameContent/Asset/Font/思源黑体' },
    ];
    const { onChange } = renderEditor(project, undefined);

    fireEvent.click(screen.getByText('＋ 添加字体'));

    expect(await screen.findByText('网页版不能导入字体文件，请在桌面版里操作')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });
});
