import { useEffect, useMemo, useState } from 'react';

import type {
  HostApi,
  UnrealImportAsset,
  UnrealImportFontFamily,
  UnrealImportProgress,
  UnrealImportReport,
  UnrealRepairProgress,
  UnrealRepairReport,
} from '../../core/host';
import {
  candidatesToImport,
  classifyAssets,
  previousPathsOf,
  type AssetCandidate,
  type AssetChanges,
  type ImportedAssetRecord,
} from '../../core/imported-assets';
import {
  buildUnrealImportPlan,
  resolveImportAssets,
  resolveImportFonts,
  type ResolvedImportAsset,
  type ResolvedImportFont,
} from '../../core/unreal-import';
import type { Project } from '../../core/types';
import { loadImportMarkers, mergeImportMarkers } from '../../state/import-markers';
import type { UnrealPrefs } from '../../state/prefs';
import type { UnrealConnection } from '../use-unreal-connection';
import type { AssetLibrary } from '../use-asset-library';

interface Props {
  project: Project;
  prefs: UnrealPrefs;
  host: HostApi | undefined;
  library: AssetLibrary;
  connection: UnrealConnection;
  onClose: () => void;
}

type ImportMode = 'changes' | 'all';

const KIND_LABELS: Record<'table' | 'image' | 'sound' | 'font', string> = {
  table: '数据表',
  image: '图片',
  sound: '音效',
  font: '字体',
};

function toRequestAssets(
  items: readonly AssetCandidate[],
  previousPaths: ReadonlyMap<string, string>,
): UnrealImportAsset[] {
  return items.map((item) => ({
    ownerUid: item.ownerUid,
    id: item.id,
    assetPath: item.assetPath,
    sourcePath: item.filePath,
    previousAssetPath: previousPaths.get(item.ownerUid),
    ...(item.volume === undefined ? {} : { volume: item.volume }),
    ...(item.pitch === undefined ? {} : { pitch: item.pitch }),
  }));
}

/**
 * 「导出到 UE」弹窗。
 *
 * 导入范围、两个按钮、进度条和结果都在这里；点「完成」关掉。
 * 素材增量、先素材后数据表这些规则和内嵌逻辑一致，只是外壳变成了弹窗。
 */
export function ExportToUeDialog({ project, prefs, host, library, connection, onClose }: Props) {
  const unreal = host?.unreal;
  const plan = useMemo(() => buildUnrealImportPlan(project), [project]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<UnrealImportProgress | null>(null);
  const [report, setReport] = useState<UnrealImportReport | null>(null);
  const [repairing, setRepairing] = useState(false);
  const [repairProgress, setRepairProgress] = useState<UnrealRepairProgress | null>(null);
  const [repairReport, setRepairReport] = useState<UnrealRepairReport | null>(null);
  const [markerVersion, setMarkerVersion] = useState(0);
  const busy = running || repairing;

  const folder = prefs.assetFolder.trim();
  const imageResolved = useMemo(
    () => resolveImportAssets(plan.images, library.byId, 'image'),
    [plan.images, library.byId],
  );
  const soundResolved = useMemo(
    () => resolveImportAssets(plan.sounds, library.byId, 'sound'),
    [plan.sounds, library.byId],
  );

  // 字体按文件名对：字体保留原文件名，不走「ID 改名」那一套
  const fontFiles = useMemo(() => {
    const files: { fileName: string; filePath: string; size: number; mtimeMs: number }[] = [];
    for (const list of library.byId.values()) {
      for (const file of list) {
        if (file.kind !== 'font') continue;
        files.push({
          fileName: file.fileName,
          filePath: file.filePath,
          size: file.size,
          mtimeMs: file.mtimeMs,
        });
      }
    }
    return files;
  }, [library.byId]);
  const fontResolved = useMemo(
    () => resolveImportFonts(plan.fonts, fontFiles),
    [plan.fonts, fontFiles],
  );

  const markers = useMemo(() => loadImportMarkers(folder), [folder, markerVersion]);
  const imageRecords = useMemo(() => pickKind(markers, 'image'), [markers]);
  const soundRecords = useMemo(() => pickKind(markers, 'sound'), [markers]);
  const fontRecords = useMemo(() => pickKind(markers, 'font'), [markers]);

  const imageChanges = useMemo(
    () => classifyAssets(imageResolved.ready, imageRecords),
    [imageResolved.ready, imageRecords],
  );
  const soundChanges = useMemo(
    () => classifyAssets(soundResolved.ready, soundRecords),
    [soundResolved.ready, soundRecords],
  );
  const fontChanges = useMemo(
    () => classifyAssets(fontCandidates(fontResolved.ready), fontRecords),
    [fontResolved.ready, fontRecords],
  );

  useEffect(() => {
    if (unreal === undefined) return;
    return unreal.onImportProgress((event) => setProgress(event));
  }, [unreal]);

  useEffect(() => {
    if (unreal === undefined) return;
    return unreal.onRepairProgress((event) => setRepairProgress(event));
  }, [unreal]);

  // Esc 关闭：导入中不让关，免得关到一半不知道导完没有
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, busy]);

  const connected = connection.status === 'online';
  const canImport = connected && unreal !== undefined && !busy;
  const canRepair = canImport;
  const hasChanges =
    candidatesToImport(imageChanges).length +
      candidatesToImport(soundChanges).length +
      candidatesToImport(fontChanges).length >
    0;

  const start = async (mode: ImportMode): Promise<void> => {
    if (unreal === undefined) return;
    const images = mode === 'all' ? imageResolved.ready : candidatesToImport(imageChanges);
    const sounds = mode === 'all' ? soundResolved.ready : candidatesToImport(soundChanges);
    const fontPicked =
      mode === 'all'
        ? fontResolved.ready
        : fontResolved.ready.filter((item) =>
            candidatesToImport(fontChanges).some((candidate) => candidate.ownerUid === item.ownerUid),
          );
    const fontPlans = planFontFamilies(plan.fonts, fontPicked, previousPathsOf(fontChanges));

    setRunning(true);
    setReport(null);
    setProgress(null);
    setRepairReport(null);
    try {
      const response = await unreal.runImport({
        uprojectPath: prefs.uprojectPath,
        plan: {
          tables: plan.tables.map((table) => ({
            label: table.label,
            assetPath: table.assetPath,
            csvText: table.csvText,
          })),
          images: toRequestAssets(images, previousPathsOf(imageChanges)),
          sounds: toRequestAssets(sounds, previousPathsOf(soundChanges)),
          fonts: fontPlans,
        },
      });
      setReport(response);

      const byOwner = resolvedByOwner(imageResolved.ready, soundResolved.ready);
      const fontByOwner = new Map(fontResolved.ready.map((item) => [item.ownerUid, item]));
      const records: ImportedAssetRecord[] = [];
      for (const ownerUid of response.importedOwnerUids) {
        const font = fontByOwner.get(ownerUid);
        if (font !== undefined) {
          records.push({
            ownerUid: font.ownerUid,
            id: faceNameOf(font.faceAssetPath),
            assetPath: font.faceAssetPath,
            kind: 'font',
            filePath: font.filePath,
            size: font.size,
            mtimeMs: font.mtimeMs,
            importedAt: new Date().toISOString(),
          });
          continue;
        }
        const file = byOwner.get(ownerUid);
        if (file === undefined) continue;
        records.push({
          ownerUid: file.ownerUid,
          id: file.id,
          assetPath: file.assetPath,
          kind: file.kind,
          filePath: file.filePath,
          size: file.size,
          mtimeMs: file.mtimeMs,
          importedAt: new Date().toISOString(),
          ...(file.volume === undefined ? {} : { volume: file.volume }),
          ...(file.pitch === undefined ? {} : { pitch: file.pitch }),
        });
      }
      mergeImportMarkers(folder, records);
      if (records.length > 0) setMarkerVersion((current) => current + 1);
    } catch (error) {
      setReport({
        ok: false,
        stopped: true,
        items: [],
        importedOwnerUids: [],
        counts: { tables: 0, images: 0, sounds: 0, fonts: 0 },
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const startRepairAndPack = async (): Promise<void> => {
    if (unreal === undefined) return;
    setRepairing(true);
    setRepairReport(null);
    setRepairProgress(null);
    setReport(null);
    try {
      const response = await unreal.repairAndPackage(prefs.uprojectPath);
      setRepairReport(response);
    } catch (error) {
      setRepairReport({
        ok: false,
        packaged: false,
        items: [],
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setRepairing(false);
      setRepairProgress(null);
    }
  };

  const failures = report === null ? [] : report.items.filter((item) => !item.ok);

  return (
    <div className="modal-mask" onClick={busy ? undefined : onClose}>
      <div
        className="modal export-ue-modal"
        role="dialog"
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <header>导出到 UE</header>
        <div className="modal-body">
          {!connected && (
            <div className="field-error">
              还没连上编辑器。先去「导出 → Unreal导入设置」里点「检测连接」。
            </div>
          )}

          <h3 className="export-ue-section">导入范围</h3>
          <table className="lines battle-table import-scope">
            <tbody>
              <tr>
                <th style={{ width: 110 }}>数据表</th>
                <td>
                  <strong>{plan.tables.length} 张</strong>
                  <span className="hint">　每次全量导入</span>
                </td>
              </tr>
              <tr>
                <th>图片</th>
                <td>
                  {folder === '' ? (
                    <span className="hint">没配素材文件夹，这次不导图片</span>
                  ) : (
                    <MaterialSummary
                      total={imageResolved.ready.length}
                      missing={imageResolved.missing.length}
                      duplicates={imageResolved.duplicates.length}
                      changes={imageChanges}
                    />
                  )}
                </td>
              </tr>
              <tr>
                <th>音效</th>
                <td>
                  {folder === '' ? (
                    <span className="hint">没配素材文件夹，这次不导音效</span>
                  ) : (
                    <MaterialSummary
                      total={soundResolved.ready.length}
                      missing={soundResolved.missing.length}
                      duplicates={soundResolved.duplicates.length}
                      changes={soundChanges}
                    />
                  )}
                </td>
              </tr>
              <tr>
                <th>字体</th>
                <td>
                  {folder === '' ? (
                    <span className="hint">没配素材文件夹，这次不导字体</span>
                  ) : (
                    <MaterialSummary
                      total={fontResolved.ready.length}
                      missing={fontResolved.missing.length}
                      duplicates={0}
                      changes={fontChanges}
                    />
                  )}
                </td>
              </tr>
            </tbody>
          </table>

          <div className="import-actions">
            <button
              type="button"
              className="primary"
              disabled={!canImport}
              onClick={() => void start('changes')}
              title={hasChanges ? '只导新增、修改、改名的素材' : '没有素材变更，直接导数据表'}
            >
              导入
            </button>
            <button type="button" disabled={!canImport} onClick={() => void start('all')}>
              全量导入
            </button>
            <span className="hint">
              先导素材，全部成功后再导字体与数据表；字体失败只记一条，不影响数据表。
            </span>
          </div>
          <div className="import-actions repair-actions">
            <button
              type="button"
              disabled={!canRepair}
              onClick={() => void startRepairAndPack()}
              title="按上次打包日志找出报 Unknown structure 的蓝图，重新编译保存后直接打包到工程目录的 Pak"
            >
              修复结构体并打包
            </button>
            <span className="hint">
              打包报结构体错时点这个：重新编译保存上次报错的蓝图，再打 Win64 Shipping 包。
            </span>
          </div>

          {running && (
            <>
              <h3 className="export-ue-section">进度</h3>
              <ImportProgressBar progress={progress} />
            </>
          )}

          {report !== null && (
            <>
              <h3 className="export-ue-section">结果</h3>
              {report.message !== undefined && <div className="field-error">{report.message}</div>}
              <div className="hint">
                提交了 {report.counts.tables} 张表、{report.counts.images} 张图、
                {report.counts.sounds} 条音效、{report.counts.fonts} 个字体。
              </div>
              {report.items.length > 0 && (
                <div className="battle-table-wrap export-ue-result">
                  <table className="lines battle-table">
                    <thead>
                      <tr>
                        <th style={{ width: 70 }}>类型</th>
                        <th style={{ width: 260 }}>对象</th>
                        <th style={{ width: 60 }}>结果</th>
                        <th>说明</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.items.map((item, index) => (
                        <tr key={`${item.kind}-${item.label}-${index}`}>
                          <td>{KIND_LABELS[item.kind]}</td>
                          <td>{item.label}</td>
                          <td>{item.ok ? '成功' : <span className="field-error">失败</span>}</td>
                          <td>{item.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {failures.length > 0 && (
                <div className="hint">失败 {failures.length} 条，修好后重新导出。</div>
              )}
            </>
          )}

          {repairing && (
            <>
              <h3 className="export-ue-section">修复并打包</h3>
              <RepairProgressBar progress={repairProgress} />
            </>
          )}

          {repairReport !== null && (
            <>
              <h3 className="export-ue-section">修复并打包结果</h3>
              {repairReport.message !== undefined && (
                <div className="field-error">{repairReport.message}</div>
              )}
              {repairReport.items.length === 0 && repairReport.ok && (
                <div className="hint">上次打包日志里没有报 Unknown structure 的蓝图，已直接打包成功。</div>
              )}
              {repairReport.items.length > 0 && (
                <div className="battle-table-wrap export-ue-result">
                  <table className="lines battle-table">
                    <thead>
                      <tr>
                        <th style={{ width: 320 }}>报错蓝图</th>
                        <th style={{ width: 60 }}>结果</th>
                        <th>说明</th>
                      </tr>
                    </thead>
                    <tbody>
                      {repairReport.items.map((item) => (
                        <tr key={item.assetPath}>
                          <td>{item.assetPath}</td>
                          <td>{item.ok ? '已修复' : <span className="field-error">失败</span>}</td>
                          <td>{item.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {repairReport.packaged && repairReport.ok && (
                <div className="hint">打包成功（Win64 Shipping），产物在工程目录的 Pak 文件夹里。</div>
              )}
              {repairReport.logPath !== undefined && (
                <div className="hint">打包日志：{repairReport.logPath}</div>
              )}
            </>
          )}
        </div>
        <footer>
          <button type="button" className="primary" disabled={busy} onClick={onClose}>
            {report !== null || repairReport !== null ? '完成' : '关闭'}
          </button>
        </footer>
      </div>
    </div>
  );
}

function RepairProgressBar({ progress }: { progress: UnrealRepairProgress | null }) {
  if (progress === null) {
    return <div className="hint">正在连接编辑器并读取上次的打包日志…</div>;
  }
  if (progress.phase === 'repair') {
    const current = progress.current ?? 0;
    const total = progress.total ?? 0;
    const completed = progress.status === 'running' ? Math.max(0, current - 1) : current;
    const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
    return (
      <div className="import-progress">
        <div className="import-progress-head">
          <strong>修复报错结构体</strong>
          <span>
            {current} / {total}
          </span>
        </div>
        <div className="progress-track">
          <div
            className={`progress-fill${progress.status === 'failed' ? ' failed' : ''}`}
            style={{ width: `${percent}%` }}
          />
        </div>
        <div className="hint import-progress-label">
          {progress.status === 'running'
            ? '正在重新编译并保存：'
            : progress.status === 'ok'
              ? '已修复：'
              : '修复失败：'}
          {progress.label}
        </div>
      </div>
    );
  }
  return (
    <div className="import-progress">
      <div className="import-progress-head">
        <strong>打包（Win64 Shipping）</strong>
      </div>
      <div className="hint import-progress-label">{progress.label}</div>
    </div>
  );
}

function ImportProgressBar({ progress }: { progress: UnrealImportProgress | null }) {
  if (progress === null) {
    return <div className="hint">正在连接编辑器…</div>;
  }
  const completed = progress.status === 'running' ? progress.current - 1 : progress.current;
  const percent = progress.total === 0 ? 0 : Math.round((completed / progress.total) * 100);

  return (
    <div className="import-progress">
      <div className="import-progress-head">
        <strong>
          {progress.phase === 'assets'
            ? '导入素材'
            : progress.phase === 'fonts'
              ? '导入字体'
              : '导入数据表'}
        </strong>
        <span>
          {progress.current} / {progress.total}
        </span>
      </div>
      <div className="progress-track">
        <div
          className={`progress-fill${progress.status === 'failed' ? ' failed' : ''}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <div className="hint import-progress-label">
        {progress.status === 'running' ? '正在导入：' : progress.status === 'ok' ? '已完成：' : '失败：'}
        {progress.label}
      </div>
    </div>
  );
}

function MaterialSummary({
  total,
  missing,
  duplicates,
  changes,
}: {
  total: number;
  missing: number;
  duplicates: number;
  changes: AssetChanges;
}) {
  return (
    <div className="import-summary">
      <span className="import-summary-total">{total} 个</span>
      <span className="import-chip fresh">新增 {changes.fresh.length}</span>
      <span className="import-chip modified">修改 {changes.modified.length}</span>
      {changes.renamed.length > 0 && (
        <span
          className="import-chip renamed"
          title="条目改了 ID：导入时会把素材文件和 UE 里的资产一起改名"
        >
          改名 {changes.renamed.length}
        </span>
      )}
      <span className="import-chip unchanged">未变 {changes.unchanged.length}</span>
      {changes.removed.length > 0 && (
        <span
          className="import-chip removed"
          title="素材文件夹里已经没有这些文件；UE 里的资产不会被自动删除"
        >
          已移除 {changes.removed.length}
        </span>
      )}
      {missing > 0 && (
        <span className="import-chip error" title="这些 ID 在素材文件夹里找不到对应文件">
          缺文件 {missing}
        </span>
      )}
      {duplicates > 0 && (
        <span className="import-chip error" title="同一个 ID 有多个文件，导入时用第一个">
          重复 {duplicates}
        </span>
      )}
    </div>
  );
}

function pickKind(
  markers: Map<string, ImportedAssetRecord>,
  kind: 'image' | 'sound' | 'font',
): Map<string, ImportedAssetRecord> {
  const out = new Map<string, ImportedAssetRecord>();
  for (const [key, record] of markers) {
    if (record.kind === kind) out.set(key, record);
  }
  return out;
}

/** 资产包路径的最后一段（FontFace 的资产名） */
function faceNameOf(assetPath: string): string {
  const index = assetPath.lastIndexOf('/');
  return index < 0 ? assetPath : assetPath.slice(index + 1);
}

/** 字体也走「新增 / 修改 / 未变」那套判定，只是它的 id 是 FontFace 资产名 */
function fontCandidates(items: readonly ResolvedImportFont[]): AssetCandidate[] {
  return items.map((item) => ({
    ownerUid: item.ownerUid,
    id: faceNameOf(item.faceAssetPath),
    assetPath: item.faceAssetPath,
    kind: 'font',
    filePath: item.filePath,
    size: item.size,
    mtimeMs: item.mtimeMs,
  }));
}

/**
 * 把这次要导的字体按族系分组：每个族系带上**全部**字体样式（重写 CompoundFont 用），
 * 只把这次变化的字体文件放进 imports。
 */
function planFontFamilies(
  tasks: readonly { familyName: string; fontAssetPath: string; fontName: string; faceAssetPath: string }[],
  picked: readonly ResolvedImportFont[],
  previousPaths: ReadonlyMap<string, string>,
): UnrealImportFontFamily[] {
  const families = new Map<string, UnrealImportFontFamily>();
  for (const task of tasks) {
    const existing = families.get(task.fontAssetPath);
    if (existing !== undefined) {
      existing.entries.push({ fontName: task.fontName, faceAssetPath: task.faceAssetPath });
      continue;
    }
    families.set(task.fontAssetPath, {
      familyName: task.familyName,
      fontAssetPath: task.fontAssetPath,
      label: task.familyName,
      entries: [{ fontName: task.fontName, faceAssetPath: task.faceAssetPath }],
      imports: [],
      ownerUids: [],
    });
  }

  for (const item of picked) {
    const family = families.get(item.fontAssetPath);
    if (family === undefined) continue;
    family.imports.push({
      sourcePath: item.filePath,
      faceAssetPath: item.faceAssetPath,
      ...(previousPaths.has(item.ownerUid)
        ? { previousAssetPath: previousPaths.get(item.ownerUid) }
        : {}),
    });
    family.ownerUids.push(item.ownerUid);
  }

  return [...families.values()].filter((family) => family.imports.length > 0);
}

function resolvedByOwner(
  images: readonly ResolvedImportAsset[],
  sounds: readonly ResolvedImportAsset[],
): Map<string, ResolvedImportAsset> {
  const map = new Map<string, ResolvedImportAsset>();
  for (const item of images) map.set(item.ownerUid, item);
  for (const item of sounds) map.set(item.ownerUid, item);
  return map;
}
