// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LookupRow, Project } from '../core/types';
import { createEmptyProject } from '../state/operations';
import { LookupRowsTable } from './LookupEditor';
import type { AssetLibrary } from './use-asset-library';

afterEach(cleanup);

function makeProject(): Project {
  const project = createEmptyProject();
  project.imageCategories = [
    { uid: 'cat', name: '对话背景', path: '/Game/GameContent/Asset/Image/StoryBackground' },
  ];
  project.images = [{ uid: 'img-1', id: 'SCE_Black', name: '黑', categoryUid: 'cat' }];
  return project;
}

function makeLibrary(overrides: Partial<AssetLibrary> = {}): AssetLibrary {
  return {
    available: true,
    folder: 'C:\\素材',
    loading: false,
    error: '',
    byId: new Map(),
    refresh: () => undefined,
    upload: vi.fn(async () => ({ ok: true })),
    remove: vi.fn(async () => ({ ok: true })),
    rename: vi.fn(async () => ({ ok: true })),
    ...overrides,
  };
}

/** 包一层让它真的能改：受控输入要靠状态回写 */
function Harness({ onRenameAsset }: { onRenameAsset: (uid: string, oldId: string, newId: string, kind: 'image' | 'sound') => void }) {
  const [project, setProject] = useState(makeProject);

  return (
    <LookupRowsTable
      kind="images"
      project={project}
      rows={project.images}
      column="图片分类"
      categoryKind="imageCategories"
      onUpdate={(kind, uid, patch) =>
        setProject((prev) => ({
          ...prev,
          [kind]: (prev[kind] as LookupRow[]).map((row) =>
            row.uid === uid ? { ...row, ...patch } : row,
          ),
        }))
      }
      onRemove={() => undefined}
      onReorder={() => undefined}
      assets={{ library: makeLibrary(), host: undefined }}
      onRenameAsset={onRenameAsset}
    />
  );
}

describe('条目 ID 改名带动素材改名', () => {
  it('聚焦后改 ID 再离开，通知上层把素材文件跟着改名', () => {
    const onRenameAsset = vi.fn();
    render(<Harness onRenameAsset={onRenameAsset} />);

    const input = screen.getByDisplayValue('SCE_Black') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'SCE_New' } });
    fireEvent.blur(input);

    expect(onRenameAsset).toHaveBeenCalledWith('img-1', 'SCE_Black', 'SCE_New', 'image');
  });

  it('聚焦进来又原样出去，不触发改名', () => {
    const onRenameAsset = vi.fn();
    render(<Harness onRenameAsset={onRenameAsset} />);

    const input = screen.getByDisplayValue('SCE_Black') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.blur(input);

    expect(onRenameAsset).not.toHaveBeenCalled();
  });

  it('把 ID 清空不触发改名（拼不出素材名）', () => {
    const onRenameAsset = vi.fn();
    render(<Harness onRenameAsset={onRenameAsset} />);

    const input = screen.getByDisplayValue('SCE_Black') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '  ' } });
    fireEvent.blur(input);

    expect(onRenameAsset).not.toHaveBeenCalled();
  });
});

function ItemIconHarness({
  library,
  onRenameAsset,
}: {
  library: AssetLibrary;
  onRenameAsset?: (uid: string, oldId: string, newId: string, kind: 'image' | 'sound') => void;
}) {
  const [project, setProject] = useState(() => {
    const next = createEmptyProject();
    next.items = [{ uid: 'item-1', id: 'Item_Coin', name: '金币' }];
    return next;
  });

  return (
    <LookupRowsTable
      kind="items"
      project={project}
      rows={project.items}
      onUpdate={(kind, uid, patch) =>
        setProject((prev) => ({
          ...prev,
          [kind]: (prev[kind] as LookupRow[]).map((row) =>
            row.uid === uid ? { ...row, ...patch } : row,
          ),
        }))
      }
      onRemove={() => undefined}
      onReorder={() => undefined}
      assets={{ library, host: undefined }}
      onRenameAsset={onRenameAsset}
    />
  );
}

function iconFile(fileName: string) {
  return {
    filePath: `C:\\素材\\${fileName}`,
    fileName,
    baseName: fileName.slice(0, fileName.lastIndexOf('.')),
    kind: 'image' as const,
    size: 1024,
    mtimeMs: 1_700_000_000_000,
  };
}

describe('物品表的物品图标列等同于立绘表的素材管理', () => {
  it('图标 ID 不显示，也不多摆一列「素材管理」；没有文件时按 PIC_物品ID 上传', () => {
    const library = makeLibrary();
    render(<ItemIconHarness library={library} />);

    expect(screen.queryByText('素材管理')).toBeNull();
    expect(screen.queryByDisplayValue('PIC_Item_Coin')).toBeNull();
    expect(screen.queryByText(/PIC_Item_Coin/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '上传素材' }));
    expect(library.upload).toHaveBeenCalledWith('PIC_Item_Coin', 'image', false);
  });

  it('有图标文件时给预览 / 重选 / 删除，重选按同一个 PIC_物品ID 替换', () => {
    const library = makeLibrary({
      byId: new Map([['PIC_Item_Coin', [iconFile('PIC_Item_Coin.png')]]]),
    });
    render(<ItemIconHarness library={library} />);

    expect(screen.queryByText(/PIC_Item_Coin/)).toBeNull();
    expect(screen.getByRole('button', { name: '预览' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '…' })).toBeTruthy();
    // 一个是物品行的「删除」，一个是素材管理的「删除」
    expect(screen.getAllByRole('button', { name: '删除' })).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: '…' }));
    expect(library.upload).toHaveBeenCalledWith('PIC_Item_Coin', 'image', true);
  });

  it('改物品 ID 后，按新旧 PIC_物品ID 通知上层把图标素材跟着改名', () => {
    const onRenameAsset = vi.fn();
    render(<ItemIconHarness library={makeLibrary()} onRenameAsset={onRenameAsset} />);

    const input = screen.getByDisplayValue('Item_Coin') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Item_Gem' } });
    fireEvent.blur(input);

    expect(onRenameAsset).toHaveBeenCalledWith(
      'item-1',
      'PIC_Item_Coin',
      'PIC_Item_Gem',
      'image',
    );
  });
});
