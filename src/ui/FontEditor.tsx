/**
 * 字体模块：一条一个字体族系（对应 UE 里一个 Font 资产），族系下面挂字体。
 *
 * 字体文件进素材文件夹的 Fonts/；每条字体的「显示名称」就是文本框里字体下拉的选项，
 * 「字体命名」是导出到字体子表里、也是 UE CompoundFont 里那条 TypefaceEntry 的 Name。
 *
 * 落到 UE 的哪里由「导出 → Unreal 导入设置 → 前缀配置」里的字体根目录决定：
 *   <根目录>/<族系名>/F_<族系名>      ← 族系（UFont）
 *   <根目录>/<族系名>/<字体文件名>     ← 每个字体文件一个 FontFace
 */

import { useState } from 'react';

import { fontRootPath } from '../core/font';
import type { HostApi } from '../core/host';
import type { Project } from '../core/types';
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
} from '../state/font-operations';
import type { AssetLibrary } from './use-asset-library';

const DEFAULT_SAMPLE = '这是字体预览 AaBbCc 0123';
/** 预览文字只是界面状态，记在本机，不进项目文件 */
const PREVIEW_KEY = 'storymaker.font-preview';

export interface FontEditorProps {
  project: Project;
  assets?: { library: AssetLibrary; host: HostApi | undefined };
  onChange: (next: Project) => void;
}

/** 从完整路径里取文件名（Windows / POSIX 都认） */
function fileNameOf(filePath: string): string {
  const index = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
  return index >= 0 ? filePath.slice(index + 1) : filePath;
}

function readPreview(): string {
  try {
    return localStorage.getItem(PREVIEW_KEY) ?? DEFAULT_SAMPLE;
  } catch {
    return DEFAULT_SAMPLE;
  }
}

export function FontEditor({ project, assets, onChange }: FontEditorProps) {
  const families = familiesOf(project);
  const fonts = fontsOf(project);
  const library = assets?.library;

  /** 所有族系共用的预览文字（只是界面状态，不进项目文件） */
  const [sample, setSample] = useState(readPreview);
  const [message, setMessage] = useState('');
  const [dropFamily, setDropFamily] = useState('');
  const [dragUid, setDragUid] = useState('');

  const changeSample = (text: string): void => {
    setSample(text);
    try {
      localStorage.setItem(PREVIEW_KEY, text);
    } catch {
      // 存不了就算了，界面上照样能看
    }
  };

  const handleAddFont = async (familyUid: string): Promise<void> => {
    if (library === undefined) {
      setMessage('网页版不能导入字体文件，请在桌面版里操作');
      return;
    }

    setMessage('');
    // 字体保留原文件名，id 传空串即可
    const result = await library.upload('', 'font', false);
    if (!result.ok) {
      if (result.message !== undefined && result.message !== '') setMessage(result.message);
      return;
    }

    const fileName = fileNameOf(result.filePath ?? '');
    if (fileName === '') return;
    onChange(addFont(project, familyUid, fileName.replace(/\.[^.]+$/, ''), fileName));
  };

  const dropInto = (familyUid: string): void => {
    if (dragUid !== '') onChange(moveFont(project, dragUid, familyUid));
    setDragUid('');
    setDropFamily('');
  };

  return (
    <div className="editor">
      <div className="char-config">
        <section className="config-panel">
          <div className="lookup-subhead">
            <h3>字体</h3>
            <span className="hint">
              字体文件放在素材文件夹的 Fonts 里。一个族系对应 UE 里一个 Font 资产，
              族系下每条字体的「显示名称」是文本框字体下拉里的选项，导出时写进「字体样式ID」。
            </span>
            <button
              type="button"
              className="primary"
              onClick={() => onChange(addFontFamily(project, '新字体族系'))}
            >
              ＋ 新建字体族系
            </button>
          </div>

          <div className="font-root-note">
            字体根目录：<code>{fontRootPath(project)}</code>
            <span className="hint">（在「导出 → Unreal 导入设置 → 前缀配置」里改）</span>
          </div>

          <label className="field font-preview-field">
            <span>预览文字（所有字体共用）</span>
            <input
              value={sample}
              aria-label="预览文字"
              onChange={(event) => changeSample(event.target.value)}
            />
          </label>

          {message !== '' && <div className="empty-state">{message}</div>}

          {families.length === 0 ? (
            <div className="empty-state">
              还没有字体族系。点「＋ 新建字体族系」，再往里添加 .ttf 或 .otf 字体。
            </div>
          ) : (
            families.map((family) => {
              const own = fonts.filter((font) => font.familyUid === family.uid);
              return (
                <section
                  className={`font-family${dropFamily === family.uid ? ' drop' : ''}`}
                  key={family.uid}
                  data-family={family.uid}
                  onDragOver={(event) => {
                    if (dragUid === '') return;
                    event.preventDefault();
                    setDropFamily(family.uid);
                  }}
                  onDragLeave={() => setDropFamily('')}
                  onDrop={(event) => {
                    event.preventDefault();
                    dropInto(family.uid);
                  }}
                >
                  <div className="font-family-head">
                    <input
                      className="family-name"
                      value={family.name}
                      aria-label={`字体族系名称 ${family.uid}`}
                      onChange={(event) =>
                        onChange(
                          updateFontFamily(project, family.uid, { name: event.target.value }),
                        )
                      }
                    />
                    <span className="hint">{own.length} 条字体</span>
                    <button
                      type="button"
                      className="mini danger"
                      onClick={() => onChange(removeFontFamily(project, family.uid))}
                    >
                      删除族系
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => void handleAddFont(family.uid)}
                    >
                      ＋ 添加字体
                    </button>
                  </div>

                  {own.length === 0 ? (
                    <div className="empty-state">这个族系下还没有字体。</div>
                  ) : (
                    <table className="lines font-table">
                      <thead>
                        <tr>
                          <th aria-label="拖动排序" />
                          <th>显示名称</th>
                          <th>字体命名</th>
                          <th>字体文件</th>
                          <th>预览</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {own.map((row) => (
                          <tr
                            className="line-row"
                            key={row.uid}
                            onDragEnd={() => {
                              setDragUid('');
                              setDropFamily('');
                            }}
                          >
                            <td className="font-grip">
                              <span
                                className="font-grip-handle"
                                draggable
                                title="按住拖动，放到别的族系上"
                                onDragStart={(event) => {
                                  event.dataTransfer.effectAllowed = 'move';
                                  setDragUid(row.uid);
                                }}
                              >
                                ⋮⋮
                              </span>
                            </td>
                            <td>
                              <input
                                value={row.name}
                                aria-label={`字体显示名称 ${row.fileName}`}
                                onChange={(event) =>
                                  onChange(updateFont(project, row.uid, { name: event.target.value }))
                                }
                              />
                            </td>
                            <td>
                              <input
                                value={row.fontName}
                                aria-label={`字体命名 ${row.fileName}`}
                                onChange={(event) =>
                                  onChange(
                                    updateFont(project, row.uid, { fontName: event.target.value }),
                                  )
                                }
                              />
                            </td>
                            <td>
                              <span className="hint">{row.fileName}</span>
                            </td>
                            <td>
                              <span style={{ fontFamily: row.name, fontSize: 18 }}>{sample}</span>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="mini danger"
                                onClick={() => onChange(removeFont(project, row.uid))}
                              >
                                删除
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              );
            })
          )}
        </section>
      </div>
    </div>
  );
}
