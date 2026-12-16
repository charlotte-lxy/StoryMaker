import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  type Dispatch,
  type SetStateAction,
} from 'react';

import type { Project, ProjectUi } from '../core/types';

/**
 * 项目内容撤回历史。
 *
 * 每次项目内容变化前记一份旧的 Project（里面的对象都是只读替换，不用深拷贝）；
 * 「撤回步数」按界面上的「操作记录」设置截断，只保留最近若干步。
 */

/** 这几项是界面 / 本机偏好，不算项目内容，不占撤回步数，也不跟着撤回倒退 */
const IGNORED_KEYS: readonly string[] = ['ui', 'engine', 'disabledModules'];

function normalizeLimit(limit: number): number {
  if (!Number.isFinite(limit)) return 0;
  return Math.max(0, Math.floor(limit));
}

function limitPast(past: Project[], limit: number): Project[] {
  const max = normalizeLimit(limit);
  if (max === 0) return past.length === 0 ? past : [];
  return past.length > max ? past.slice(past.length - max) : past;
}

/** prev → next 是否改了项目内容（不只是主题、引擎、模块开关、文本框选中这类界面状态） */
export function hasProjectContentChange(prev: Project, next: Project): boolean {
  if (prev === next) return false;
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<keyof Project>;
  for (const key of keys) {
    if (IGNORED_KEYS.includes(key)) continue;
    if (!Object.is(prev[key], next[key])) return true;
  }
  return false;
}

/**
 * 撤回后保持当前的界面偏好：
 * - 主题、引擎、模块开关始终用现在这一份，撤回内容不会把界面切回旧主题 / 旧引擎；
 * - 当前选中的文本框如果恢复后的项目里还在，就继续选中它；不在了再退回快照里的选中项。
 */
export function mergeRestoredProject(current: Project, restored: Project): Project {
  const currentBoxUid = current.ui?.textBoxUid;
  const keepCurrentBox =
    currentBoxUid !== undefined && restored.textBoxes.some((item) => item.uid === currentBoxUid);
  const ui: ProjectUi = { ...restored.ui, theme: current.ui?.theme ?? '' };
  if (keepCurrentBox) ui.textBoxUid = currentBoxUid;
  else if (restored.ui?.textBoxUid === undefined) delete ui.textBoxUid;
  return {
    ...restored,
    ui,
    engine: current.engine,
    disabledModules: current.disabledModules,
  };
}

export interface ProjectHistoryState {
  past: Project[];
  present: Project;
}

export type ProjectHistoryAction =
  | { type: 'commit'; prev: Project; next: Project; limit: number }
  | { type: 'replace'; next: Project }
  | { type: 'update'; next: Project }
  | { type: 'trim'; limit: number }
  | {
      type: 'undo';
      limit: number;
      mergeRestored?: (current: Project, restored: Project) => Project;
    };

/** 纯函数，便于单测：不修改传入的 state / past 数组 */
export function projectHistoryReducer(
  state: ProjectHistoryState,
  action: ProjectHistoryAction,
): ProjectHistoryState {
  switch (action.type) {
    case 'commit':
      return {
        past: limitPast([...state.past, action.prev], action.limit),
        present: action.next,
      };
    case 'replace':
      return { past: [], present: action.next };
    case 'update':
      return action.next === state.present ? state : { past: state.past, present: action.next };
    case 'trim': {
      const past = limitPast(state.past, action.limit);
      return past === state.past ? state : { past, present: state.present };
    }
    case 'undo': {
      const past = limitPast(state.past, action.limit);
      const previous = past[past.length - 1];
      if (previous === undefined) {
        return past === state.past ? state : { past, present: state.present };
      }
      const present =
        action.mergeRestored === undefined
          ? previous
          : action.mergeRestored(state.present, previous);
      return { past: past.slice(0, -1), present };
    }
  }
}

export interface ProjectHistory {
  /** 当前项目（state.present） */
  project: Project;
  /** 和 useState 的 setProject 同样用法；内容改动自动记一步，仅界面偏好变化不记 */
  setProject: Dispatch<SetStateAction<Project>>;
  /** 换成刚打开 / 新建 / 协作接管来的项目：清空撤回记录 */
  replaceProject: (next: Project) => void;
  /** 撤回一步；没有可撤回的步数时什么都不做 */
  undo: () => void;
  /** 当前还能撤回几步（受记录条数和「操作记录」设置限制） */
  undoCount: number;
}

/**
 * 带撤回历史的项目状态。
 *
 * presentRef 保证：同一个事件里连续调用 setProject(prev => ...) 时，
 * 后一次拿到的是前一次刚算出的结果，而不是这一轮渲染前的旧值。
 */
export function useProjectHistory(
  initialProject: Project | (() => Project),
  limit: number,
): ProjectHistory {
  const [state, dispatch] = useReducer(projectHistoryReducer, initialProject, (initial) => ({
    past: [],
    present: typeof initial === 'function' ? (initial as () => Project)() : initial,
  }));

  const limitRef = useRef(limit);
  limitRef.current = limit;

  const presentRef = useRef(state.present);
  const renderedRef = useRef(state.present);
  if (renderedRef.current !== state.present) {
    renderedRef.current = state.present;
    presentRef.current = state.present;
  }

  // 在设置里调小步数：立刻把多出来的旧记录裁掉；调大不会凭空多出已经丢掉的旧记录
  useEffect(() => {
    dispatch({ type: 'trim', limit });
  }, [limit]);

  const setProject = useCallback<Dispatch<SetStateAction<Project>>>((action) => {
    const previous = presentRef.current;
    const next =
      typeof action === 'function' ? (action as (prev: Project) => Project)(previous) : action;
    if (Object.is(next, previous)) return;
    presentRef.current = next;
    if (hasProjectContentChange(previous, next)) {
      dispatch({ type: 'commit', prev: previous, next, limit: limitRef.current });
    } else {
      dispatch({ type: 'update', next });
    }
  }, []);

  const replaceProject = useCallback((next: Project) => {
    presentRef.current = next;
    dispatch({ type: 'replace', next });
  }, []);

  const undo = useCallback(() => {
    dispatch({ type: 'undo', limit: limitRef.current, mergeRestored: mergeRestoredProject });
  }, []);

  return {
    project: state.present,
    setProject,
    replaceProject,
    undo,
    undoCount: Math.min(state.past.length, normalizeLimit(limit)),
  };
}
