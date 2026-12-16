import { describe, expect, it } from 'vitest';

import type { Project, TextBoxRow } from '../core/types';
import { createEmptyProject, mutate } from './operations';
import {
  hasProjectContentChange,
  mergeRestoredProject,
  projectHistoryReducer,
  type ProjectHistoryState,
} from './project-history';

const named = (name: string): Project => createEmptyProject(name);

const box = (uid: string): TextBoxRow => ({
  uid,
  id: uid,
  name: uid,
  layer: 0,
  rectSpace: 'canvas',
  controls: [],
});

describe('撤回历史：内容变化判定', () => {
  it('改名等内容变化算一步；主题、引擎、模块开关、文本框选中不算', () => {
    const base = named('原项目');
    expect(hasProjectContentChange(base, base)).toBe(false);
    expect(hasProjectContentChange(base, { ...base, ui: { ...base.ui, theme: 'dark' } })).toBe(
      false,
    );
    expect(
      hasProjectContentChange(base, {
        ...base,
        ui: { ...base.ui, theme: 'light', textBoxUid: 'box-1' },
      }),
    ).toBe(false);
    expect(hasProjectContentChange(base, { ...base, engine: 'godot' })).toBe(false);
    expect(hasProjectContentChange(base, { ...base, disabledModules: ['sounds'] })).toBe(false);

    expect(hasProjectContentChange(base, named('改过名'))).toBe(true);
    expect(
      hasProjectContentChange(
        base,
        mutate(base, (draft) => {
          draft.chapters[0]!.groups[0]!.title = '改段落名';
        }),
      ),
    ).toBe(true);
  });
});

describe('撤回历史：reducer', () => {
  it('每次提交把旧版本压栈，撤回逐步回到旧版本，空栈时保持不动', () => {
    const v0 = named('v0');
    const v1 = named('v1');
    const v2 = named('v2');
    let state: ProjectHistoryState = { past: [], present: v0 };
    state = projectHistoryReducer(state, { type: 'commit', prev: v0, next: v1, limit: 20 });
    state = projectHistoryReducer(state, { type: 'commit', prev: v1, next: v2, limit: 20 });
    expect(state.present).toBe(v2);
    expect(state.past).toEqual([v0, v1]);

    state = projectHistoryReducer(state, { type: 'undo', limit: 20 });
    expect(state.present).toBe(v1);
    expect(state.past).toEqual([v0]);
    state = projectHistoryReducer(state, { type: 'undo', limit: 20 });
    expect(state.present).toBe(v0);
    expect(state.past).toEqual([]);

    const empty = state;
    expect(projectHistoryReducer(empty, { type: 'undo', limit: 20 })).toBe(empty);
  });

  it('默认 / 自定义步数只保留最近 N 步，更早的撤不回去', () => {
    let state: ProjectHistoryState = { past: [], present: named('v0') };
    for (let i = 1; i <= 25; i += 1) {
      const next = named(`v${i}`);
      state = projectHistoryReducer(state, {
        type: 'commit',
        prev: state.present,
        next,
        limit: 20,
      });
    }
    expect(state.past).toHaveLength(20);
    expect(state.past[0]?.name).toBe('v5');

    for (let i = 0; i < 20; i += 1) {
      state = projectHistoryReducer(state, { type: 'undo', limit: 20 });
    }
    expect(state.present.name).toBe('v5');
    expect(state.past).toHaveLength(0);
    expect(projectHistoryReducer(state, { type: 'undo', limit: 20 }).present.name).toBe('v5');
  });

  it('调小步数会裁掉旧记录；纯界面更新不压栈；换项目会清空历史', () => {
    let state: ProjectHistoryState = { past: [], present: named('v0') };
    for (let i = 1; i <= 3; i += 1) {
      state = projectHistoryReducer(state, {
        type: 'commit',
        prev: state.present,
        next: named(`v${i}`),
        limit: 20,
      });
    }
    state = projectHistoryReducer(state, { type: 'trim', limit: 2 });
    expect(state.past.map((item) => item.name)).toEqual(['v1', 'v2']);

    const uiOnly: Project = { ...state.present, ui: { ...state.present.ui, theme: 'dark' } };
    const updated = projectHistoryReducer(state, { type: 'update', next: uiOnly });
    expect(updated.present).toBe(uiOnly);
    expect(updated.past).toBe(state.past);

    state = projectHistoryReducer(updated, { type: 'undo', limit: 2 });
    expect(state.present.name).toBe('v2');
    expect(state.past.map((item) => item.name)).toEqual(['v1']);

    const fresh = named('新项目');
    const replaced = projectHistoryReducer(state, { type: 'replace', next: fresh });
    expect(replaced).toEqual({ past: [], present: fresh });
  });
});

describe('撤回历史：恢复时保留界面偏好', () => {
  it('内容回到旧快照，但主题、引擎、模块开关与仍然有效的文本框选中保持当前值', () => {
    const restoredBase = named('旧名字');
    const restored: Project = {
      ...restoredBase,
      ui: { theme: 'light', textBoxUid: 'box-a' },
      textBoxes: [box('box-a'), box('box-b')],
    };
    const current: Project = {
      ...restored,
      name: '现在的名字',
      ui: { theme: 'dark', textBoxUid: 'box-b' },
      textBoxes: [box('box-a'), box('box-b')],
      engine: 'godot',
      disabledModules: ['sounds'],
    };
    const merged = mergeRestoredProject(current, restored);
    expect(merged.name).toBe('旧名字');
    expect(merged.ui?.theme).toBe('dark');
    expect(merged.ui?.textBoxUid).toBe('box-b');
    expect(merged.engine).toBe('godot');
    expect(merged.disabledModules).toEqual(['sounds']);

    // 当前选中的文本框在恢复后的项目里已经被撤掉了：退回快照里仍然有效的选中项
    const removedSelection: Project = {
      ...current,
      ui: { theme: 'dark', textBoxUid: 'box-removed' },
    };
    expect(mergeRestoredProject(removedSelection, restored).ui?.textBoxUid).toBe('box-a');
  });
});
