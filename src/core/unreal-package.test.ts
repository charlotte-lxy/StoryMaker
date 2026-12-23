import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);

interface RepairReport {
  ok: boolean;
  packaged: boolean;
  items: Array<{ assetPath: string; ok: boolean; detail: string }>;
  logPath?: string;
  message?: string;
}

interface ProgressEvent {
  phase: 'repair' | 'package';
  status: 'running' | 'ok' | 'failed';
  current?: number;
  total?: number;
  label: string;
}

interface FakeChannel {
  run: (
    script: string,
    options?: { timeoutMs?: number },
  ) => Promise<{ success: boolean; output: string[]; result: string }>;
  close: () => void;
}

interface FakeSession {
  openCommand: (nodeId: string) => Promise<FakeChannel>;
}

interface PackageCore {
  PACKAGE_TIMEOUT_MS: number;
  REPAIR_TIMEOUT_MS: number;
  REPAIR_RESULT_PREFIX: string;
  buildPackageArgs: (options: { uprojectPath: string; engineRoot: string }) => string[];
  buildPackageCommandLine: (options: { uatPath: string; args: string[] }) => string;
  buildRepairScript: (assetPath: string) => string;
  engineDirOf: (engineRoot: string | undefined) => string;
  extractBrokenAssets: (logText: string) => string[];
  findLatestCookLog: (options: {
    appDataRoot: string;
    projectName: string;
  }) => Promise<{ path: string; text: string } | null>;
  packageProgressLabel: (line: string) => string | null;
  readRepairResult: (output: readonly string[]) => { ok: boolean; detail: string } | null;
  repairAndPackage: (options: {
    session: FakeSession;
    nodeId: string;
    uprojectPath: string;
    engineRoot: string;
    appDataRoot?: string;
    onProgress?: (event: ProgressEvent) => void;
    spawnImpl?: (command: string, args: string[], options: Record<string, unknown>) => unknown;
    findLog?: (options: {
      appDataRoot?: string;
      projectName: string;
    }) => Promise<{ path: string; text: string } | null>;
  }) => Promise<RepairReport>;
}

const pkg = require('../../electron/unreal-package.cjs') as PackageCore;

const PROJECT = 'E:/Unreal/UnrealProject/BulletShoot/BulletShootGame/BulletShootGame.uproject';
const ENGINE = 'D:/Unreal Engine/UE_5.6/Engine/';

function brokenLine(property: string): string {
  return `LogProperty: Error: FStructProperty::Serialize Loading: Property '${property}'. Unknown structure.`;
}

const FL_IMAGE = brokenLine(
  'StructProperty /Game/GameContent/BP/Image/FL_Image.FL_Image_C:FL_获取图片:CallFunc_GetDataTableRowFromName_OutRow',
);
const FL_WEAPON = brokenLine(
  'StructProperty /Game/GameContent/BP/Weapon/FL_Weapon.FL_Weapon_C:FL_获取武器信息:Value',
);

function repairLine(ok: boolean, detail: string): string {
  return `${pkg.REPAIR_RESULT_PREFIX}${JSON.stringify({ ok, detail })}`;
}

/** 假子进程：把给定行写到 stdout 后带着退出码关闭 */
function fakeSpawn(stdout: string[], exitCode: number) {
  const calls: Array<{ command: string; args: string[] }> = [];
  const spawnImpl = vi.fn((command: string, args: string[]) => {
    calls.push({ command, args });
    const child = new EventEmitter() as EventEmitter & {
      stdout: PassThrough;
      stderr: PassThrough;
      kill: () => boolean;
    };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = vi.fn(() => true);
    process.nextTick(() => {
      for (const line of stdout) child.stdout.write(`${line}\n`);
      child.emit('close', exitCode);
    });
    return child;
  });
  return { spawnImpl, calls };
}

describe('打包日志里的结构体报错', () => {
  it('按首次出现顺序取出报错蓝图包路径，去重并跳过非 /Game 资产', () => {
    const text = [
      FL_IMAGE,
      FL_WEAPON,
      FL_WEAPON,
      brokenLine('StructProperty /Script/CoreUObject.SomeStruct.SomeStruct_C:Prop'),
      brokenLine('StructProperty /Game/GameContent/BP/GAS/AS/FL_GAS_Attribute.FL_GAS_Attribute_C:Value'),
      'LogProperty: Warning: some other error',
    ].join('\n');
    expect(pkg.extractBrokenAssets(text)).toEqual([
      '/Game/GameContent/BP/Image/FL_Image',
      '/Game/GameContent/BP/Weapon/FL_Weapon',
      '/Game/GameContent/BP/GAS/AS/FL_GAS_Attribute',
    ]);
  });

  it('没有这类报错时返回空列表', () => {
    expect(pkg.extractBrokenAssets('BUILD SUCCESSFUL')).toEqual([]);
    expect(pkg.extractBrokenAssets('')).toEqual([]);
  });
});

describe('修复脚本', () => {
  it('加载蓝图后重新编译并保存，不打开资产编辑器', () => {
    const script = pkg.buildRepairScript('/Game/GameContent/BP/Image/FL_Image');
    expect(script).toContain('asset_path = "/Game/GameContent/BP/Image/FL_Image"');
    expect(script).toContain('unreal.BlueprintEditorLibrary.compile_blueprint(blueprint)');
    expect(script).toContain('unreal.EditorAssetLibrary.save_loaded_asset(blueprint, False)');
    expect(script).toContain('isinstance(blueprint, unreal.Blueprint)');
    expect(script).toContain('unreal.log("SMK_REPAIR_RESULT " + json.dumps(result, ensure_ascii=False))');
  });

  it('从输出里读回最后一条修复结果', () => {
    const output = [
      'LogPython: something else',
      repairLine(true, '已重新编译并保存'),
      'SMK_REPAIR_RESULT not-json',
    ];
    expect(pkg.readRepairResult(output)).toEqual({ ok: true, detail: '已重新编译并保存' });
    expect(pkg.readRepairResult(['nothing'])).toBeNull();
    expect(pkg.readRepairResult([repairLine(false, '保存失败')])).toEqual({
      ok: false,
      detail: '保存失败',
    });
  });
});

describe('打包参数', () => {
  it('引擎路径兼容到根目录和到 Engine 目录两种写法', () => {
    expect(pkg.engineDirOf('D:/Unreal Engine/UE_5.6/Engine/')).toBe(
      'D:/Unreal Engine/UE_5.6/Engine',
    );
    expect(pkg.engineDirOf('D:/Unreal Engine/UE_5.6')).toBe(path.join('D:/Unreal Engine/UE_5.6', 'Engine'));
    expect(pkg.engineDirOf('')).toBe('');
  });

  it('Win64 Shipping 全量打包并归档到工程目录下的 Pak', () => {
    const args = pkg.buildPackageArgs({ uprojectPath: PROJECT, engineRoot: ENGINE });
    expect(args[0]).toBe('BuildCookRun');
    expect(args).toContain(`-project=${PROJECT}`);
    expect(args).toContain('-unrealexe=' + path.join(ENGINE, 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe'));
    expect(args).toContain('-archivedirectory=' + path.join(path.dirname(PROJECT), 'Pak'));
    expect(args).toContain('-platform=Win64');
    expect(args).toContain('-clientconfig=Shipping');
    expect(args).toContain('-installed');
    expect(args).toContain('-iostore');
    expect(args).toContain('-pak');
    expect(args).toContain('-cook');
  });

  it('路径带空格时给参数加引号', () => {
    const line = pkg.buildPackageCommandLine({
      uatPath: 'D:/Unreal Engine/UE_5.6/Engine/Build/BatchFiles/RunUAT.bat',
      args: ['BuildCookRun', '-project=E:/My Game/Game.uproject'],
    });
    expect(line).toBe(
      '"D:/Unreal Engine/UE_5.6/Engine/Build/BatchFiles/RunUAT.bat" BuildCookRun "-project=E:/My Game/Game.uproject"',
    );
  });

  it('把 UAT 输出翻成中文进度提示', () => {
    expect(pkg.packageProgressLabel('LogCook: Display: Cooked packages 947 Packages Remain 3 Total 947')).toBe(
      '正在烘焙资源 944 / 947',
    );
    expect(pkg.packageProgressLabel('********** COOK COMMAND STARTED **********')).toBe('「烘焙」阶段开始');
    expect(pkg.packageProgressLabel('********** PACKAGE COMMAND COMPLETED **********')).toBe('「打包」阶段完成');
    expect(pkg.packageProgressLabel('BUILD SUCCESSFUL')).toBe('打包成功');
    expect(pkg.packageProgressLabel('BUILD FAILED')).toBe('打包失败');
    expect(pkg.packageProgressLabel('LogInit: Display: Running engine')).toBeNull();
  });
});

describe('修复结构体并打包', () => {
  it('先逐个重新编译报错蓝图，再跑 UAT 打包', async () => {
    const runs: string[] = [];
    const close = vi.fn();
    const session: FakeSession = {
      openCommand: vi.fn(async () => ({
        run: async (script: string) => {
          runs.push(script);
          return {
            success: true,
            output: [repairLine(true, '已重新编译并保存')],
            result: '',
          };
        },
        close,
      })),
    };
    const { spawnImpl, calls } = fakeSpawn(
      [
        '********** COOK COMMAND STARTED **********',
        'LogCook: Display: Cooked packages 947 Packages Remain 0 Total 947',
        'BUILD SUCCESSFUL',
        'AutomationTool exiting with ExitCode=0 (Success)',
      ],
      0,
    );
    const progress: ProgressEvent[] = [];
    const findLog = vi.fn(async () => ({ path: 'Cook-1.txt', text: `${FL_IMAGE}\n${FL_WEAPON}` }));

    const report = await pkg.repairAndPackage({
      session,
      nodeId: 'NODE',
      uprojectPath: PROJECT,
      engineRoot: ENGINE,
      onProgress: (event) => progress.push(event),
      spawnImpl,
      findLog,
    });

    expect(runs).toHaveLength(2);
    expect(runs[0]).toContain('asset_path = "/Game/GameContent/BP/Image/FL_Image"');
    expect(runs[1]).toContain('asset_path = "/Game/GameContent/BP/Weapon/FL_Weapon"');
    expect(close).toHaveBeenCalledOnce();

    expect(report.ok).toBe(true);
    expect(report.packaged).toBe(true);
    expect(report.logPath).toBe('Cook-1.txt');
    expect(report.message).toBeUndefined();
    expect(report.items).toEqual([
      { assetPath: '/Game/GameContent/BP/Image/FL_Image', ok: true, detail: '已重新编译并保存' },
      { assetPath: '/Game/GameContent/BP/Weapon/FL_Weapon', ok: true, detail: '已重新编译并保存' },
    ]);

    expect(spawnImpl).toHaveBeenCalledOnce();
    expect(calls[0].args.join(' ')).toContain('RunUAT.bat');
    expect(calls[0].args.join(' ')).toContain('BuildCookRun');
    expect(findLog).toHaveBeenCalledTimes(2);

    const repairEvents = progress.filter((event) => event.phase === 'repair');
    expect(repairEvents.map((event) => event.status)).toEqual(['running', 'ok', 'running', 'ok']);
    expect(repairEvents[3]).toMatchObject({ current: 2, total: 2, label: '/Game/GameContent/BP/Weapon/FL_Weapon' });
    expect(progress.some((event) => event.phase === 'package' && event.label === '正在烘焙资源 947 / 947')).toBe(
      true,
    );
    expect(progress.at(-1)).toEqual({ phase: 'package', status: 'ok', label: '打包成功' });
  });

  it('有蓝图没修复成功时不打包', async () => {
    const close = vi.fn();
    const session: FakeSession = {
      openCommand: vi.fn(async () => ({
        run: async () => ({
          success: true,
          output: [repairLine(false, '保存失败')],
          result: '',
        }),
        close,
      })),
    };
    const spawnImpl = vi.fn();
    const report = await pkg.repairAndPackage({
      session,
      nodeId: 'NODE',
      uprojectPath: PROJECT,
      engineRoot: ENGINE,
      spawnImpl,
      findLog: async () => ({ path: 'Cook-1.txt', text: FL_IMAGE }),
    });

    expect(report.ok).toBe(false);
    expect(report.packaged).toBe(false);
    expect(report.items).toEqual([
      { assetPath: '/Game/GameContent/BP/Image/FL_Image', ok: false, detail: '保存失败' },
    ]);
    expect(report.message).toContain('保存失败');
    expect(close).toHaveBeenCalledOnce();
    expect(spawnImpl).not.toHaveBeenCalled();
  });

  it('上次日志里没有报错蓝图时直接打包', async () => {
    const session: FakeSession = { openCommand: vi.fn() };
    const { spawnImpl } = fakeSpawn(['BUILD SUCCESSFUL'], 0);
    const report = await pkg.repairAndPackage({
      session,
      nodeId: 'NODE',
      uprojectPath: PROJECT,
      engineRoot: ENGINE,
      spawnImpl,
      findLog: async () => ({ path: 'Cook-1.txt', text: 'BUILD SUCCESSFUL' }),
    });

    expect(session.openCommand).not.toHaveBeenCalled();
    expect(report).toMatchObject({ ok: true, packaged: true, items: [], logPath: 'Cook-1.txt' });
  });

  it('打包失败且日志里还有结构体报错时提示可以再点一次', async () => {
    const { spawnImpl } = fakeSpawn(['BUILD FAILED'], 25);
    let calls = 0;
    const report = await pkg.repairAndPackage({
      session: { openCommand: vi.fn() },
      nodeId: 'NODE',
      uprojectPath: PROJECT,
      engineRoot: ENGINE,
      spawnImpl,
      findLog: async () => {
        calls += 1;
        return { path: 'Cook-2.txt', text: calls === 1 ? 'BUILD SUCCESSFUL' : FL_IMAGE };
      },
    });

    expect(report.ok).toBe(false);
    expect(report.packaged).toBe(true);
    expect(report.logPath).toBe('Cook-2.txt');
    expect(report.message).toContain('退出码 25');
    expect(report.message).toContain('还有 1 个资产报 Unknown structure');
  });
});

describe('找最近的 Cook 日志', () => {
  it('按修改时间找属于本工程的那一份', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'smk-cook-log-'));
    try {
      const logsDir = path.join(root, 'Unreal Engine', 'AutomationTool', 'Logs', 'D+UE_5.6');
      mkdirSync(logsDir, { recursive: true });
      const oldSelf = path.join(logsDir, 'Cook-2026.12.23-17.00.00.txt');
      const otherProject = path.join(logsDir, 'Cook-2026.12.23-18.05.00.txt');
      const newestSelf = path.join(logsDir, 'Cook-2026.12.23-18.10.00.txt');
      writeFileSync(oldSelf, 'Project: E:/Game/BulletShootGame/BulletShootGame.uproject');
      writeFileSync(otherProject, 'Project: E:/Other/OtherGame/OtherGame.uproject');
      writeFileSync(newestSelf, `Project: E:/Game/BulletShootGame/BulletShootGame.uproject\n${FL_IMAGE}`);
      const now = Date.now() / 1000;
      utimesSync(oldSelf, now - 30, now - 30);
      utimesSync(otherProject, now - 20, now - 20);
      utimesSync(newestSelf, now - 10, now - 10);

      const result = await pkg.findLatestCookLog({ appDataRoot: root, projectName: 'BulletShootGame' });
      expect(result?.path).toBe(newestSelf);
      expect(result?.text).toContain('Unknown structure.');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
