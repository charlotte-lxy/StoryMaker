/**
 * 字体模块：一条一个字体族系（对应 UE 里一个 Font 资产），族系下面挂字体。
 *
 * 字体文件进素材文件夹的 Fonts/；每条字体的「显示名称」就是文本框里字体下拉的选项，
 * 「字体命名」是导出到字体子表里的那一格。
 */

import { useState } from 'react';

import type { HostApi } from '../core/host';
import type { Project } from '../core/types';
import {
  addFont,
  addFontFamily,
  familiesOf,
  fontsOf,
  removeFont,
  removeFontFamily,
  updateFont,
  updateFontFamily,
} from '../state/font-operations';
import type { AssetLibrary } from './use-asset-library';

const DEFAULT_SAMPLE = '这是字体预览 AaBbCc 0123';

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

export function FontEditor({ project, assets, onChange }: FontEditorProps) {
  const families = familiesOf(project);
  const fonts = fontsOf(project);
  const library = assets?.library;

  /** 每个字体演示用的样例文字（只是界面状态，不进项目文件） */
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');

  const sampleOf = (uid: string): string => samples[uid] ?? DEFAULT_SAMPLE;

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

          {message !== '' && <div className="empty-state">{message}</div>}

          {families.length === 0 ? (
            <div className="empty-state">
              还没有字体族系。点「＋ 新建字体族系」，再往里添加 .ttf 或 .otf 字体。
            </div>
          ) : (
            families.map((family) => {
              const own = fonts.filter((font) => font.familyUid === family.uid);
              return (
                <section className="config-panel" key={family.uid} data-family={family.uid}>
                  <div className="lookup-subhead">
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

                  <label className="field">
                    <span>存储路径</span>
                    <input
                      value={family.path}
                      aria-label={`字体族系路径 ${family.uid}`}
                      onChange={(event) =>
                        onChange(
                          updateFontFamily(project, family.uid, { path: event.target.value }),
                        )
                      }
                    />
                  </label>

                  {own.length === 0 ? (
                    <div className="empty-state">这个族系下还没有字体。</div>
                  ) : (
                    <table className="lines">
                      <thead>
                        <tr>
                          <th>显示名称</th>
                          <th>字体命名</th>
                          <th>字体文件</th>
                          <th>预览文字</th>
                          <th>预览</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {own.map((row) => (
                          <tr className="line-row" key={row.uid}>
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
                              <input
                                value={sampleOf(row.uid)}
                                aria-label={`预览文字 ${row.fileName}`}
                                onChange={(event) =>
                                  setSamples((current) => ({
                                    ...current,
                                    [row.uid]: event.target.value,
                                  }))
                                }
                              />
                            </td>
                            <td>
                              <span style={{ fontFamily: row.name, fontSize: 18 }}>
                                {sampleOf(row.uid)}
                              </span>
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
