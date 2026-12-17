import { useEffect, useRef } from 'react';

import type { AssetCategoryRow, GoodsRow, LookupRow, Project } from '../core/types';
import type { HostApi } from '../core/host';
import { collectExpressionImages } from '../core/expression-images';
import { collectItemIcons, itemIconId } from '../core/item-icons';
import { collectWeaponIcons } from '../core/weapon-icons';
import { collectCommandTargets, type CommandTargets } from '../core/command-build';
import { GOODS_MAX_GROUPS_UNLIMITED, goodsMaxGroups } from '../core/goods';
import type { GasOptionRow } from '../core/types';
import type { CategoryKind, LookupKind } from '../state/operations';
import { ImageAssetCell, SoundAssetCell } from './AssetManager';
import { CommandListInput } from './CommandListInput';
import { OrderCell, useRowDrag } from './battle/row-drag';
import type { AssetLibrary } from './use-asset-library';
import { useRememberedChoice, useScrollMemory } from './view-memory';

/** 表格要显示「素材管理」列时传进来的东西 */
export interface AssetColumnProps {
  library: AssetLibrary;
  host: HostApi | undefined;
}

interface LookupMeta {
  title: string;
  hint: string;
  placeholder: string;
  /** 这一页顶部有没有分类表（音效的音效类型） */
  category?: { kind: CategoryKind; title: string; column: string; hint: string };
}

const TITLES: Record<LookupKind, LookupMeta> = {
  items: {
    title: '物品表',
    hint:
      '物品 ID 供指令「背包||物品:…;运算符:+;数量:」与条件「背包||物品:…;运算符:>=」的下拉使用。' +
      '物品名称 / 物品详情会作为中文收进本地化「物品本地化」页，导出「物品」子表时写 TXT_ItemName_物品ID / TXT_ItemInfo_物品ID；' +
      '物品图标在「物品图标」列里直接上传 / 预览 / 重选 / 删除，等同于立绘表的素材管理；' +
      '导出时按物品 ID 自动写进图片表；使用效果从指令字典里选。',
    placeholder: '例如：金币',
  },
  quests: {
    title: '任务表',
    hint: '任务 ID 供指令「任务|接取|任务:…」与条件「任务||任务:…;运算符:=;结果:1」的下拉使用。',
    placeholder: '例如：凑齐医药费',
  },
  images: {
    title: '自定义图片',
    hint: '图片 ID 供指令「剧情|图片|图片:…」的下拉使用；每张图选一个分类，导出「图片」子表时按分类的存储路径拼资源路径。',
    placeholder: '例如：夜晚的城市',
  },
  sounds: {
    title: '音效表',
    hint: '音效 ID 供指令「剧情|音效|音效:…」的下拉使用；每条音效选一个类型，导出「音频」子表时按类型的存储路径拼资源路径。',
    placeholder: '例如：按键提示音',
    category: {
      kind: 'soundCategories',
      title: '音效类型',
      column: '音效类型',
      hint:
        '每条音效属于一个类型；导出「音频」子表时拼成「存储路径/音效ID.音效ID」。' +
        '新类型默认放在 /Game/GameContent/Asset/Sound/类型名 下，路径可以自己改。',
    },
  },
};

/**
 * 分类表（立绘的图片分类 / 音效的音效类型）。
 *
 * 分类存成独立一行（带 uid），资源行只记 uid，所以分类改名不会把资源写坏；
 * 导出「图片」「音频」子表时用分类名与存储路径拼资源路径。
 */
export function AssetCategoryTable({
  title,
  hint,
  rows,
  onAdd,
  onRemove,
  onUpdate,
}: {
  title: string;
  hint: string;
  rows: AssetCategoryRow[];
  onAdd: () => void;
  onRemove: (uid: string) => void;
  onUpdate: (uid: string, patch: Partial<AssetCategoryRow>) => void;
}) {
  return (
    <section className="image-categories">
      <div className="lookup-subhead">
        <h3>{title}</h3>
        <span className="hint">{hint}</span>
        <button type="button" className="primary" onClick={onAdd}>
          ＋ 新增分类
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">还没有{title}。先建一个，数据表里才能选它。</div>
      ) : (
        <table className="lines">
          <thead>
            <tr>
              <th style={{ width: '26%' }}>分类名</th>
              <th>存储路径</th>
              <th style={{ width: 86 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr className="line-row" key={row.uid}>
                <td>
                  <input
                    value={row.name}
                    placeholder="例如：对话背景"
                    onChange={(event) => onUpdate(row.uid, { name: event.target.value })}
                  />
                </td>
                <td>
                  <input
                    value={row.path}
                    placeholder="/Game/GameContent/Asset/…"
                    onChange={(event) => onUpdate(row.uid, { path: event.target.value })}
                  />
                </td>
                <td>
                  <button type="button" onClick={() => onRemove(row.uid)}>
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
}

/** 数据表的行（物品 / 任务 / 图片 / 音效共用；有分类的那两张表多一列下拉） */
export function LookupRowsTable({
  kind,
  project,
  rows,
  column,
  categoryKind,
  onUpdate,
  onRemove,
  onReorder,
  focusUid = null,
  assets,
  onRenameAsset,
  commandTargets,
}: {
  kind: LookupKind;
  project: Project;
  rows: LookupRow[];
  /** 指令参数下拉的目标候选（物品的使用效果用） */
  commandTargets?: CommandTargets;
  /** 有分类时这一列的标题（图片分类 / 音效类型） */
  column?: string;
  categoryKind?: CategoryKind;
  onUpdate: (kind: LookupKind, uid: string, patch: Partial<LookupRow>) => void;
  onRemove: (kind: LookupKind, uid: string) => void;
  onReorder: (kind: LookupKind, from: number, to: number) => void;
  focusUid?: string | null;
  /** 传了就能管素材：音效表多一列「素材管理」，物品表在「物品图标」列里预览 / 选图 */
  assets?: AssetColumnProps;
  /** 条目 ID 改完后把素材文件跟着改名（立绘 / 音效 / 物品图标） */
  onRenameAsset?: (uid: string, oldId: string, newId: string, kind: 'image' | 'sound') => void;
}) {
  const meta = TITLES[kind];
  /** 物品表多一列「物品详情」，名称那一列也改叫「物品名称」 */
  const isItem = kind === 'items';
  const hasAssets = assets !== undefined;
  /** 物品表的素材入口就在「物品图标」列里，不再单摆一列「素材管理」 */
  const showAssetColumn = hasAssets && !isItem;
  /** ID 输入框聚焦时记下原值，失焦时比一次——只在真正改过名时通知上层 */
  const idAtFocus = useRef(new Map<string, string>());
  const assetKind =
    kind === 'sounds' ? 'sound' : kind === 'images' || kind === 'items' ? 'image' : null;
  const categories: AssetCategoryRow[] =
    categoryKind === undefined ? [] : project[categoryKind];
  const categoryByUid = new Map(categories.map((row) => [row.uid, row]));
  const drag = useRowDrag((from, to) => onReorder(kind, from, to));

  const idCounts = new Map<string, number>();
  for (const row of rows) idCounts.set(row.id, (idCounts.get(row.id) ?? 0) + 1);

  const itemTypes = new Map(project.itemTypes.map((row) => [row.uid, row]));
  const targets = commandTargets ?? collectCommandTargets(project, []);
  const expressionsOf = (characterUid: string): string[] =>
    project.characters.find((row) => row.uid === characterUid)?.expressions ?? [];
  const actionsOf = (characterUid: string): string[] =>
    project.characters.find((row) => row.uid === characterUid)?.actions ?? [];

  return (
    <table className="lines">
      <thead>
        <tr>
          <th className="cell-order" title="按住把手上下拖动可调整顺序" />
          <th style={{ width: isItem ? 130 : column === undefined ? '34%' : '24%' }}>ID</th>
          {!isItem && column !== undefined && <th style={{ width: 170 }}>{column}</th>}
          <th style={{ width: isItem ? 150 : undefined }}>{isItem ? '物品名称' : '说明'}</th>
          {isItem && (
            <>
              <th style={{ width: 150 }}>物品类型</th>
              <th style={{ width: 150 }}>物品图标</th>
              <th style={{ minWidth: 160 }}>物品详情</th>
              <th style={{ minWidth: 280 }}>使用效果</th>
            </>
          )}
          {showAssetColumn && <th style={{ width: 320 }}>素材管理</th>}
          <th style={{ width: 86 }}>操作</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => {
          const categoryUid = row.categoryUid ?? '';
          const category = categoryByUid.get(categoryUid);
          return (
            <tr
              key={row.uid}
              {...drag.rowProps(index, focusUid === row.uid ? 'flash' : '')}
              data-search-uid={row.uid}
            >
              <OrderCell index={index} drag={drag} />
              <td>
                <input
                  value={row.id}
                  onFocus={() => idAtFocus.current.set(row.uid, row.id)}
                  onChange={(event) => onUpdate(kind, row.uid, { id: event.target.value })}
                  onBlur={(event) => {
                    // 只有真正改过名才通知：聚焦进来又原样出去不算
                    const previous = idAtFocus.current.get(row.uid);
                    idAtFocus.current.delete(row.uid);
                    if (previous === undefined || assetKind === null || onRenameAsset === undefined) {
                      return;
                    }
                    const next = event.currentTarget.value;
                    if (previous === next) return;
                    // 空 ID 拼不出素材名，先不动文件；物品图标跟着物品 ID 走 PIC_物品ID
                    const before = isItem ? itemIconId(previous) : previous;
                    const after = isItem ? itemIconId(next) : next;
                    if (before.trim() === '' || after.trim() === '') return;
                    onRenameAsset(row.uid, before, after, assetKind);
                  }}
                />
                {(idCounts.get(row.id) ?? 0) > 1 && <div className="field-error">ID 重复</div>}
              </td>
              {!isItem && column !== undefined && (
                <td>
                  <select
                    value={categoryUid}
                    title={`这一行属于哪个${column}（导出的资源路径按它拼）`}
                    onChange={(event) =>
                      onUpdate(kind, row.uid, { categoryUid: event.target.value })
                    }
                  >
                    <option value="">（未选{column}）</option>
                    {categories.map((item) => (
                      <option key={item.uid} value={item.uid}>
                        {item.name.trim() === '' ? '（未命名分类）' : item.name}
                      </option>
                    ))}
                    {categoryUid !== '' && category === undefined && (
                      <option value={categoryUid}>（分类已删除）</option>
                    )}
                  </select>
                </td>
              )}
              <td>
                <input
                  value={row.name}
                  placeholder={meta.placeholder}
                  onChange={(event) => onUpdate(kind, row.uid, { name: event.target.value })}
                />
              </td>
              {isItem && (
                <>
                  <td>
                    <select
                      value={row.itemTypeUid ?? ''}
                      title="物品类型（读取「物品类型」配置表的显示名称）"
                      onChange={(event) =>
                        onUpdate(kind, row.uid, { itemTypeUid: event.target.value })
                      }
                    >
                      <option value="">（未选物品类型）</option>
                      {project.itemTypes.map((item) => (
                        <option key={item.uid} value={item.uid}>
                          {item.name.trim() === '' ? '（未命名物品类型）' : item.name}
                        </option>
                      ))}
                      {(row.itemTypeUid ?? '') !== '' &&
                        !itemTypes.has(row.itemTypeUid ?? '') && (
                          <option value={row.itemTypeUid}>（物品类型已删除）</option>
                        )}
                    </select>
                  </td>
                  <td>
                    {assets === undefined ? (
                      <span className="hint">桌面版才能管素材</span>
                    ) : itemIconId(row.id) === '' ? (
                      <span className="hint">先填物品 ID 再选图标</span>
                    ) : (
                      <ImageAssetCell
                        id={itemIconId(row.id)}
                        library={assets.library}
                        host={assets.host}
                        hideName
                      />
                    )}
                  </td>
                  <td>
                    <input
                      value={row.description ?? ''}
                      placeholder="物品详情（译文在本地化「物品本地化」页里填）"
                      onChange={(event) =>
                        onUpdate(kind, row.uid, { description: event.target.value })
                      }
                    />
                  </td>
                  <td style={{ minWidth: 280 }}>
                    <CommandListInput
                      value={row.effects ?? []}
                      defs={project.commands}
                      category="指令"
                      targets={targets}
                      expressionsOf={expressionsOf}
                      actionsOf={actionsOf}
                      onChange={(next) => onUpdate(kind, row.uid, { effects: next })}
                      addLabel="＋ 新增使用效果"
                      emptyHint="尚未设置使用效果"
                    />
                  </td>
                </>
              )}
              {showAssetColumn && (
                <td>
                  {kind === 'sounds' ? (
                    <SoundAssetCell
                      row={row}
                      library={assets.library}
                      host={assets.host}
                      onUpdate={(patch) => onUpdate(kind, row.uid, patch)}
                    />
                  ) : (
                    <ImageAssetCell id={row.id} library={assets.library} host={assets.host} />
                  )}
                </td>
              )}
              <td>
                <button type="button" onClick={() => onRemove(kind, row.uid)}>
                  删除
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * 表情图片列表（立绘页的「表情立绘」）。
 *
 * 角色模块里勾了哪些表情，这里就自动有一条图片：ID = PIC_<角色ID>-<表情标识>，
 * 分类固定是「角色立绘」，路径是「分类路径/<角色ID>/<图片ID>」。
 * 这张表不存盘，供核对与导出用。
 */
export function ExpressionImageTable({
  project,
  assets,
}: {
  project: Project;
  assets?: AssetColumnProps;
}) {
  const images = collectExpressionImages(project);

  return (
    <section className="expression-images">
      <div className="lookup-subhead">
        <h3>表情立绘（自动收集）</h3>
        <span className="hint">
          角色模块里勾了表情，这里就自动有一条：ID = PIC_角色ID-表情标识，分类「角色立绘」，
          路径「分类路径/角色ID/图片ID」。这张表只读，要改角色或表情请去角色模块。
        </span>
      </div>

      {images.length === 0 ? (
        <div className="empty-state">
          还没有表情图片。去角色模块给角色勾几个表情差分，这里就会自动出现。
        </div>
      ) : (
        <table className="lines">
          <thead>
            <tr>
              <th style={{ width: '24%' }}>图片 ID</th>
              <th style={{ width: 170 }}>图片分类</th>
              <th>说明</th>
              {assets !== undefined && <th style={{ width: 320 }}>素材管理</th>}
            </tr>
          </thead>
          <tbody>
            {images.map((image) => (
              <tr className="line-row" key={image.id}>
                <td>
                  <input readOnly value={image.id} title={image.path} />
                </td>
                <td>
                  <input readOnly value={image.categoryName} />
                </td>
                <td>
                  <input readOnly value={image.note} />
                </td>
                {assets !== undefined && (
                  <td>
                    <ImageAssetCell id={image.id} library={assets.library} host={assets.host} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/**
 * 武器图标列表（立绘页的「武器图标」）。
 *
 * 每把武器自动一条：ID = PIC_<武器ID>，分类「武器图标」，路径「分类路径/图片ID」。
 */
export function WeaponIconTable({
  project,
  assets,
}: {
  project: Project;
  assets?: AssetColumnProps;
}) {
  const icons = collectWeaponIcons(project);

  return (
    <section className="expression-images">
      <div className="lookup-subhead">
        <h3>武器图标（自动收集）</h3>
        <span className="hint">
          战斗模块里每把武器自动一条：ID = PIC_武器ID，分类「武器图标」，
          路径「分类路径/图片ID」。这张表只读，要改武器请去战斗模块。
        </span>
      </div>

      {icons.length === 0 ? (
        <div className="empty-state">
          还没有武器图标。去战斗模块的武器表加武器，这里就会自动出现。
        </div>
      ) : (
        <table className="lines">
          <thead>
            <tr>
              <th style={{ width: '24%' }}>图片 ID</th>
              <th style={{ width: 170 }}>图片分类</th>
              <th>说明</th>
              {assets !== undefined && <th style={{ width: 320 }}>素材管理</th>}
            </tr>
          </thead>
          <tbody>
            {icons.map((icon) => (
              <tr className="line-row" key={icon.id}>
                <td>
                  <input readOnly value={icon.id} title={icon.path} />
                </td>
                <td>
                  <input readOnly value={icon.categoryName} />
                </td>
                <td>
                  <input readOnly value={icon.note} />
                </td>
                {assets !== undefined && (
                  <td>
                    <ImageAssetCell id={icon.id} library={assets.library} host={assets.host} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/**
 * 物品图标列表（立绘页的「物品图标」）。
 *
 * 每个物品自动一条：ID = PIC_<物品ID>，分类「物品图标」，路径「分类路径/图片ID」。
 */
export function ItemIconTable({
  project,
  assets,
}: {
  project: Project;
  assets?: AssetColumnProps;
}) {
  const icons = collectItemIcons(project);

  return (
    <section className="expression-images">
      <div className="lookup-subhead">
        <h3>物品图标（自动收集）</h3>
        <span className="hint">
          物品模块里每个物品自动一条，分类「物品图标」，路径「分类路径/物品ID」。
          图标可以在物品表的「物品图标」列或这里直接上传 / 预览 / 重选 / 删除，和立绘表的素材管理共用同一份文件。
        </span>
      </div>

      {icons.length === 0 ? (
        <div className="empty-state">
          还没有物品图标。去物品模块的物品表加物品，这里就会自动出现。
        </div>
      ) : (
        <table className="lines">
          <thead>
            <tr>
              <th style={{ width: 170 }}>图片分类</th>
              <th>说明</th>
              {assets !== undefined && <th style={{ width: 320 }}>素材管理</th>}
            </tr>
          </thead>
          <tbody>
            {icons.map((icon) => (
              <tr className="line-row" key={icon.id}>
                <td>
                  <input readOnly value={icon.categoryName} />
                </td>
                <td>
                  <input readOnly value={icon.note} />
                </td>
                {assets !== undefined && (
                  <td>
                    <ImageAssetCell
                      id={icon.id}
                      library={assets.library}
                      host={assets.host}
                      hideName
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** 商品表里的物品下拉：显示物品名称，选中的值存物品 uid */
function GoodsItemSelect({
  items,
  value,
  label,
  title,
  placeholder,
  onChange,
}: {
  items: LookupRow[];
  value: string;
  label: string;
  title: string;
  placeholder: string;
  onChange: (next: string) => void;
}) {
  const missing = value !== '' && !items.some((item) => item.uid === value);
  return (
    <select
      value={value}
      title={title}
      aria-label={label}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{placeholder}</option>
      {items.map((item) => (
        <option key={item.uid} value={item.uid}>
          {item.name.trim() === '' ? '（未命名物品）' : item.name}
        </option>
      ))}
      {missing && <option value={value}>（物品已删除）</option>}
    </select>
  );
}

/** 商品表里的整数输入：小数取整，输入非法时保持旧值 */
function GoodsNumberInput({
  value,
  title,
  onChange,
}: {
  value: number;
  title: string;
  onChange: (next: number) => void;
}) {
  return (
    <input
      type="number"
      step={1}
      value={value}
      title={title}
      aria-label={title}
      onChange={(event) => {
        const next = Number(event.target.value);
        onChange(Number.isFinite(next) ? Math.trunc(next) : value);
      }}
    />
  );
}

/**
 * 商品表里的可购组数：下拉选无限 / 有限 + 输入框。
 *
 * 无限固定为 -1 并禁用输入框；有限至少为 1，碰到 0 / 负数会把输入值抬到 1。
 */
function GoodsMaxGroupsInput({
  value,
  onChange,
}: {
  value: number;
  onChange: (next: number) => void;
}) {
  const maxGroups = goodsMaxGroups(value);
  const unlimited = maxGroups === GOODS_MAX_GROUPS_UNLIMITED;
  return (
    <span className="goods-max-groups">
      <select
        value={unlimited ? 'unlimited' : 'limited'}
        title="可购组数（无限 / 有限）"
        aria-label="可购组数限制"
        onChange={(event) => {
          if (event.target.value === 'unlimited') {
            onChange(GOODS_MAX_GROUPS_UNLIMITED);
          } else {
            onChange(unlimited ? 1 : maxGroups);
          }
        }}
      >
        <option value="unlimited">无限</option>
        <option value="limited">有限</option>
      </select>
      <input
        type="number"
        step={1}
        min={unlimited ? undefined : 1}
        value={maxGroups}
        disabled={unlimited}
        title={unlimited ? '可购组数（无限，固定 -1）' : '可购组数（有限，至少 1）'}
        aria-label="可购组数"
        onChange={(event) => {
          if (unlimited) return;
          const next = Number(event.target.value);
          onChange(Number.isFinite(next) ? Math.max(1, Math.trunc(next)) : maxGroups);
        }}
      />
    </span>
  );
}

/**
 * 商品表：物品模块「商品」子模块的主表。
 *
 * 物品ID / 货币物品ID 都是下拉，展示物品表里的物品名称，存的是物品 uid；
 * 导出「商品」子表时再查回物品 ID。
 */
export function GoodsTable({
  project,
  onRemove,
  onUpdate,
  onReorder,
  focusUid = null,
}: {
  project: Project;
  onRemove: (uid: string) => void;
  onUpdate: (uid: string, patch: Partial<GoodsRow>) => void;
  onReorder: (from: number, to: number) => void;
  focusUid?: string | null;
}) {
  const drag = useRowDrag(onReorder);
  return (
    <table className="lines goods-table">
      <thead>
        <tr>
          <th className="cell-order" title="按住把手上下拖动可调整顺序" />
          <th style={{ width: 160 }}>商品ID</th>
          <th style={{ width: 190 }}>物品ID</th>
          <th style={{ width: 110 }}>每组数量</th>
          <th style={{ width: 110 }}>每组价格</th>
          <th style={{ width: 200 }}>可购组数</th>
          <th style={{ width: 190 }}>货币物品ID</th>
          <th style={{ width: 86 }}>操作</th>
        </tr>
      </thead>
      <tbody>
        {project.goods.map((row, index) => (
          <tr
            key={row.uid}
            {...drag.rowProps(index, focusUid === row.uid ? 'flash' : '')}
            data-search-uid={row.uid}
          >
            <OrderCell index={index} drag={drag} />
            <td>
              <input
                value={row.id}
                placeholder="例如：GOOD_01"
                title="商品ID（导出「商品」子表的第一列行名）"
                onChange={(event) => onUpdate(row.uid, { id: event.target.value })}
              />
            </td>
            <td>
              <GoodsItemSelect
                items={project.items}
                value={row.itemUid}
                label="物品ID"
                title="物品ID（下拉展示物品表里的物品名称）"
                placeholder="（未选物品）"
                onChange={(itemUid) => onUpdate(row.uid, { itemUid })}
              />
            </td>
            <td>
              <GoodsNumberInput
                value={row.groupQuantity}
                title="每组数量（整数）"
                onChange={(groupQuantity) => onUpdate(row.uid, { groupQuantity })}
              />
            </td>
            <td>
              <GoodsNumberInput
                value={row.groupPrice}
                title="每组价格（整数）"
                onChange={(groupPrice) => onUpdate(row.uid, { groupPrice })}
              />
            </td>
            <td>
              <GoodsMaxGroupsInput
                value={row.maxGroups}
                onChange={(maxGroups) => onUpdate(row.uid, { maxGroups })}
              />
            </td>
            <td>
              <GoodsItemSelect
                items={project.items}
                value={row.currencyItemUid}
                label="货币物品ID"
                title="货币物品ID（新增商品时默认选类型为「货币」的首个物品）"
                placeholder="（未选货币物品）"
                onChange={(currencyItemUid) => onUpdate(row.uid, { currencyItemUid })}
              />
            </td>
            <td>
              <button type="button" onClick={() => onRemove(row.uid)}>
                删除
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * 物品类型配置表：显示名称给物品表的下拉用，导出名称写进「物品」子表与本地化表。
 */
export function ItemTypeTable({
  rows,
  onAdd,
  onRemove,
  onUpdate,
}: {
  rows: GasOptionRow[];
  onAdd: () => void;
  onRemove: (uid: string) => void;
  onUpdate: (uid: string, patch: Partial<GasOptionRow>) => void;
}) {
  return (
    <section className="config-panel">
      <div className="lookup-subhead">
        <h3>物品类型</h3>
        <span className="hint">
          显示名称给物品表的下拉用；导出名称（TXT_ItemType_…）写进物品表的「物品类型」列，
          同时作为本地化「物品本地化」页的文本 key。
        </span>
        <button type="button" className="primary" onClick={onAdd}>
          ＋ 新增物品类型
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">
          还没有物品类型。先加一条，物品表那边就能选它。
        </div>
      ) : (
        <table className="lines">
          <thead>
            <tr>
              <th>显示名称</th>
              <th>导出名称</th>
              <th style={{ width: 86 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr className="line-row" key={row.uid} data-search-uid={row.uid}>
                <td>
                  <input
                    value={row.name}
                    placeholder="界面下拉里显示的名字，例如：货币"
                    onChange={(event) => onUpdate(row.uid, { name: event.target.value })}
                  />
                </td>
                <td>
                  <input
                    value={row.exportName}
                    placeholder="TXT_ItemType_…"
                    title="导出表里写这一串，同时也是本地化 key；留空的话这一条不会导出"
                    onChange={(event) => onUpdate(row.uid, { exportName: event.target.value })}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="mini danger"
                    title="删掉这一条；物品里选过它的也会一起清空"
                    onClick={() => onRemove(row.uid)}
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
}

interface Props {
  project: Project;
  kind: LookupKind;
  onAdd: (kind: LookupKind) => void;
  onRemove: (kind: LookupKind, uid: string) => void;
  onUpdate: (kind: LookupKind, uid: string, patch: Partial<LookupRow>) => void;
  /** 物品类型配置表的新增 / 删除 / 修改（物品页用） */
  onAddItemType: () => void;
  onRemoveItemType: (uid: string) => void;
  onUpdateItemType: (uid: string, patch: Partial<GasOptionRow>) => void;
  /** 商品表的新增 / 删除 / 修改 / 排序（物品页用） */
  onAddGoods?: () => void;
  onRemoveGoods?: (uid: string) => void;
  onUpdateGoods?: (uid: string, patch: Partial<GoodsRow>) => void;
  onReorderGoods?: (from: number, to: number) => void;
  /** 剧情里的指令目标候选（物品的使用效果用） */
  commandTargets?: CommandTargets;
  /** 表格行拖拽排序 */
  onReorder: (kind: LookupKind, from: number, to: number) => void;
  /** 分类表（只有音效页有；立绘页拆成子模块了，见 ImagesEditor） */
  onAddCategory: (kind: CategoryKind) => void;
  onRemoveCategory: (kind: CategoryKind, uid: string) => void;
  onUpdateCategory: (kind: CategoryKind, uid: string, patch: Partial<AssetCategoryRow>) => void;
  /** 全局搜索跳过来的那一行：交给上层滚过去，这里只负责高亮它 */
  focusUid?: string | null;
  /** 传了就能管素材：音效页多一列「素材管理」，物品页在「物品图标」列里操作 */
  assets?: AssetColumnProps;
  /** 条目 ID 改完后把素材文件跟着改名 */
  onRenameAsset?: (uid: string, oldId: string, newId: string, kind: 'image' | 'sound') => void;
}

export function LookupEditor({
  project,
  kind,
  onAdd,
  onRemove,
  onUpdate,
  onReorder,
  onAddCategory,
  onRemoveCategory,
  onUpdateCategory,
  onAddItemType,
  onRemoveItemType,
  onUpdateItemType,
  onAddGoods,
  onRemoveGoods,
  onUpdateGoods,
  onReorderGoods,
  commandTargets,
  focusUid = null,
  assets,
  onRenameAsset,
}: Props) {
  const [itemPage, setItemPage] = useRememberedChoice<'config' | 'goods'>(
    'items:page',
    'config',
  );
  const editorRef = useScrollMemory(`lookup:${kind}`);
  const goodsRef = useScrollMemory('lookup:items:goods');
  const rows = project[kind];
  const meta = TITLES[kind];
  const categoryMeta = meta.category;

  // 搜索 / 校验跳过来的是物品表的某一行：切回「物品配置」页再滚过去
  useEffect(() => {
    if (kind !== 'items' || focusUid === null) return;
    if (project.items.some((row) => row.uid === focusUid)) setItemPage('config');
  }, [focusUid, kind]);

  if (kind === 'items') {
    return (
      <div className="battle-body">
        <aside className="battle-side" aria-label="物品子模块">
          <button
            type="button"
            className={itemPage === 'config' ? 'battle-nav active' : 'battle-nav'}
            aria-label="物品配置"
            onClick={() => setItemPage('config')}
          >
            物品配置
            <span className="count">{project.items.length}</span>
          </button>
          <button
            type="button"
            className={itemPage === 'goods' ? 'battle-nav active' : 'battle-nav'}
            aria-label="商品"
            onClick={() => setItemPage('goods')}
          >
            商品
            <span className="count">{project.goods.length}</span>
          </button>
        </aside>

        <div className="battle-main">
          {itemPage === 'config' ? (
            <div className="editor" ref={editorRef}>
              <ItemTypeTable
                rows={project.itemTypes}
                onAdd={onAddItemType}
                onRemove={onRemoveItemType}
                onUpdate={onUpdateItemType}
              />

              <div className="editor-head">
                <h2>{meta.title}</h2>
                <span className="hint">{meta.hint}</span>
                <button type="button" className="primary" onClick={() => onAdd(kind)}>
                  ＋ 新增一行
                </button>
              </div>

              {rows.length === 0 ? (
                <div className="empty-state">
                  还没有数据。先在这里建好，写剧情时指令和条件的下拉框才有内容可选。
                </div>
              ) : (
                <LookupRowsTable
                  kind={kind}
                  project={project}
                  rows={rows}
                  onUpdate={onUpdate}
                  onRemove={onRemove}
                  onReorder={onReorder}
                  focusUid={focusUid}
                  assets={assets}
                  onRenameAsset={onRenameAsset}
                  commandTargets={commandTargets}
                />
              )}
            </div>
          ) : (
            <div className="editor" ref={goodsRef}>
              <div className="editor-head">
                <h2>商品表</h2>
                <span className="hint">
                  每行一条商品，导出「商品」子表时：商品ID写第一列行名，物品ID / 货币物品ID
                  写物品表里的物品 ID，数量 / 价格写整数；可购组数选无限时固定导出 -1，选有限时至少为 1。
                  新增商品的货币默认选第一个类型为「货币」的物品。
                </span>
                <button type="button" className="primary" onClick={() => onAddGoods?.()}>
                  ＋ 新增商品
                </button>
              </div>

              {project.goods.length === 0 ? (
                <div className="empty-state">
                  还没有商品。先添加商品，商品表里可以从物品表选物品与货币。
                </div>
              ) : (
                <GoodsTable
                  project={project}
                  onRemove={(uid) => onRemoveGoods?.(uid)}
                  onUpdate={(uid, patch) => onUpdateGoods?.(uid, patch)}
                  onReorder={(from, to) => onReorderGoods?.(from, to)}
                  focusUid={focusUid}
                />
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="editor" ref={editorRef}>
      {categoryMeta !== undefined && (
        <AssetCategoryTable
          title={categoryMeta.title}
          hint={categoryMeta.hint}
          rows={project[categoryMeta.kind]}
          onAdd={() => onAddCategory(categoryMeta.kind)}
          onRemove={(uid) => onRemoveCategory(categoryMeta.kind, uid)}
          onUpdate={(uid, patch) => onUpdateCategory(categoryMeta.kind, uid, patch)}
        />
      )}

      <div className="editor-head">
        <h2>{meta.title}</h2>
        <span className="hint">{meta.hint}</span>
        <button type="button" className="primary" onClick={() => onAdd(kind)}>
          ＋ 新增一行
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">
          还没有数据。先在这里建好，写剧情时指令和条件的下拉框才有内容可选。
        </div>
      ) : (
        <LookupRowsTable
          kind={kind}
          project={project}
          rows={rows}
          column={categoryMeta?.column}
          categoryKind={categoryMeta?.kind}
          onUpdate={onUpdate}
          onRemove={onRemove}
          onReorder={onReorder}
          focusUid={focusUid}
          assets={assets}
          onRenameAsset={onRenameAsset}
          commandTargets={commandTargets}
        />
      )}
    </div>
  );
}
