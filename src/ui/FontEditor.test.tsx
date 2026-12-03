// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Project } from '../core/types';
import { familyAssetPath } from '../core/font';
import { createEmptyProject } from '../state/operations';
import { FontEditor } from './FontEditor';
import type { AssetLibrary } from './use-asset-library';

beforeEach(() => {
  localStorage.clear();
});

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

/** 两个族系、三条字体的项目（用来测拖拽换族系） */
function withFamilies(): Project {
  const project = createEmptyProject();
  project.fontFamilies = [
    { uid: 'family-1', name: '思源黑体' },
    { uid: 'family-2', name: '宋体' },
  ];
  project.fonts = [
    {
      uid: 'font-1',
      familyUid: 'family-1',
      name: '思源黑体',
      fontName: 'Default',
      fileName: 'SourceHanSans.ttf',
    },
    {
      uid: 'font-2',
      familyUid: 'family-1',
      name: '宋体标题',
      fontName: 'Bold',
      fileName: 'b.ttf',
    },
    {
      uid: 'font-3',
      familyUid: 'family-2',
      name: '宋体正文',
      fontName: 'Default',
      fileName: 'c.ttf',
    },
  ];
  return project;
}

describe('字体模块', () => {
  it('还没有族系时给一句提示', () => {
    renderEditor(createEmptyProject(), makeLibrary({ ok: true }).library);
    expect(screen.getByText(/还没有字体族系/)).toBeTruthy();
  });

  it('新建族系会写进项目，路径按字体根目录推算', () => {
    const { onChange } = renderEditor(createEmptyProject(), makeLibrary({ ok: true }).library);

    fireEvent.click(screen.getByText('＋ 新建字体族系'));

    const next = lastProject(onChange);
    expect(next.fontFamilies).toHaveLength(1);
    expect(next.fontFolder).toBe('GameContent/Asset/Font');
    expect(screen.getByText(/GameContent\/Asset\/Font/)).toBeTruthy();
  });

  it('不再显示族系资产、存放文件夹与 UE 字体资产', () => {
    renderEditor(withFamilies(), makeLibrary({ ok: true }).library);

    expect(screen.queryByText(/族系资产/)).toBeNull();
    expect(screen.queryByText(/存放文件夹/)).toBeNull();
    expect(screen.queryByText('UE 字体资产')).toBeNull();
    expect(screen.queryByText(/预览文字（每条/)).toBeNull();
  });

  it('往族系里导入字体后按原文件名记一行，字体命名默认 Default', async () => {
    const { library, upload } = makeLibrary({
      ok: true,
      filePath: 'C:\\StoryMakerData\\Asset\\Fonts\\思源黑体-Regular.ttf',
    });
    const project = createEmptyProject();
    project.fontFamilies = [{ uid: 'family-1', name: '思源黑体' }];
    const { onChange } = renderEditor(project, library);

    fireEvent.click(screen.getByText('＋ 添加字体'));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());

    expect(upload).toHaveBeenCalledWith('', 'font', false);
    const next = lastProject(onChange);
    expect(next.fonts).toHaveLength(1);
    expect(next.fonts[0]).toMatchObject({
      familyUid: 'family-1',
      fontName: 'Default',
      name: '思源黑体-Regular',
      fileName: '思源黑体-Regular.ttf',
    });
  });

  it('改族系名称会连字体资产路径一起变', () => {
    const project = withFamilies();
    const { onChange } = renderEditor(project, makeLibrary({ ok: true }).library);

    fireEvent.change(screen.getByLabelText('字体族系名称 family-1'), {
      target: { value: '正文黑体' },
    });

    const next = lastProject(onChange);
    expect(next.fontFamilies[0]?.name).toBe('正文黑体');
    expect(familyAssetPath(next, '正文黑体')).toBe(
      '/Game/GameContent/Asset/Font/正文黑体/F_正文黑体.F_正文黑体',
    );
  });

  it('改字体显示名称会写回，并同步用着它的控件', () => {
    const project = withFamilies();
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

  it('顶部预览文字改了之后，所有字体条目的预览都跟着换', () => {
    renderEditor(withFamilies(), makeLibrary({ ok: true }).library);

    expect(screen.getAllByText('这是字体预览 AaBbCc 0123')).toHaveLength(3);

    fireEvent.change(screen.getByLabelText('预览文字'), { target: { value: '甲乙丙' } });

    expect(screen.getAllByText('甲乙丙')).toHaveLength(3);
    expect(screen.queryByText('这是字体预览 AaBbCc 0123')).toBeNull();
  });

  it('把字体拖到另一个族系上，就换成那个族系', () => {
    const project = withFamilies();
    const { onChange } = renderEditor(project, makeLibrary({ ok: true }).library);

    const rows = screen.getAllByTitle('按住拖动，放到别的族系上');
    const target = document.querySelector('[data-family="family-2"]');
    if (target === null) throw new Error('找不到第二个族系');

    const dataTransfer = { effectAllowed: '', setData: vi.fn(), getData: vi.fn() };
    fireEvent.dragStart(rows[0] as HTMLElement, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });

    const next = lastProject(onChange);
    expect(next.fonts.find((row) => row.uid === 'font-1')?.familyUid).toBe('family-2');
    expect(next.fonts.find((row) => row.uid === 'font-3')?.familyUid).toBe('family-2');
  });

  it('从行的其他位置拖不会换族系，只有左侧拖动条能拖', () => {
    const project = withFamilies();
    const { onChange } = renderEditor(project, makeLibrary({ ok: true }).library);

    const nameInput = screen.getAllByDisplayValue('宋体标题')[0] as HTMLElement;
    const target = document.querySelector('[data-family="family-2"]');
    if (target === null) throw new Error('找不到第二个族系');

    fireEvent.dragStart(nameInput);
    fireEvent.dragOver(target);
    fireEvent.drop(target);

    expect(onChange).not.toHaveBeenCalled();
  });

  it('删除字体就把那一行去掉', () => {
    const project = withFamilies();
    const { onChange } = renderEditor(project, makeLibrary({ ok: true }).library);

    fireEvent.click(screen.getAllByText('删除')[0]);

    const next = lastProject(onChange);
    expect(next.fonts.map((row) => row.uid)).toEqual(['font-2', 'font-3']);
  });

  it('网页版（没有宿主）点添加字体只提示，不写项目', async () => {
    const project = createEmptyProject();
    project.fontFamilies = [{ uid: 'family-1', name: '思源黑体' }];
    const { onChange } = renderEditor(project, undefined);

    fireEvent.click(screen.getByText('＋ 添加字体'));

    expect(await screen.findByText('网页版不能导入字体文件，请在桌面版里操作')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });
});
