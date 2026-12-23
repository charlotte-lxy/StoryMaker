'use strict';

/**
 * 「修复结构体并打包」执行端。
 *
 * 改过结构体以后，打包经常把旧蓝图报成
 *   FStructProperty::Serialize Loading: Property '...'. Unknown structure.
 * 手动修法是打开报错的蓝图刷新节点、重新编译再保存。
 * 实测 UE 5.6：加载蓝图后调用 BlueprintEditorLibrary.compile_blueprint +
 * EditorAssetLibrary.save_loaded_asset 就能重建生成类里的结构体引用，
 * 不需要真的打开资产编辑器。
 *
 * 流程：读最近一次属于本工程的 Cook 日志，找出报 Unknown structure 的资产
 * → 逐个重新编译并保存 → 调 RunUAT BuildCookRun 打 Win64 Shipping 包，放到工程目录的 Pak。
 */

const { readFile, readdir, stat } = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');

/** 修复结果行前缀：Python 脚本最后打一行 JSON，这里按前缀取 */
const REPAIR_RESULT_PREFIX = 'SMK_REPAIR_RESULT ';

/** 单个蓝图的修复超时（毫秒） */
const REPAIR_TIMEOUT_MS = 120_000;

/** 整轮打包的超时（毫秒）：7 分钟的 Cook 都算正常，给足余量 */
const PACKAGE_TIMEOUT_MS = 30 * 60 * 1000;

/** 打包目标：和编辑器「打包 Windows」的默认产物一致 */
const PACKAGE_PLATFORM = 'Win64';
const PACKAGE_CONFIG = 'Shipping';

const UNKNOWN_STRUCTURE_PATTERN =
  /FStructProperty::Serialize Loading: Property '([^']+)'\.\s*Unknown structure\./g;

/**
 * 从引号里的属性全名取蓝图包路径。
 *
 * 形如 `StructProperty /Game/GameContent/BP/Image/FL_Image.FL_Image_C:FL_获取图片:...`，
 * 只保留 `/Game/.../FL_Image`；不是 /Game 下的资产返回空串。
 */
function packagePathFromProperty(propertyText) {
  const start = propertyText.indexOf('/Game/');
  if (start < 0) return '';
  const fromGame = propertyText.slice(start);
  const dot = fromGame.indexOf('.', fromGame.lastIndexOf('/'));
  return dot < 0 ? fromGame : fromGame.slice(0, dot);
}

/** 从一段日志文本里提取报 Unknown structure 的资产，按首次出现顺序去重 */
function extractBrokenAssets(logText) {
  const text = String(logText ?? '');
  const found = [];
  const seen = new Set();
  UNKNOWN_STRUCTURE_PATTERN.lastIndex = 0;
  let match;
  while ((match = UNKNOWN_STRUCTURE_PATTERN.exec(text)) !== null) {
    const assetPath = packagePathFromProperty(match[1]);
    if (assetPath === '' || seen.has(assetPath)) continue;
    seen.add(assetPath);
    found.push(assetPath);
  }
  return found;
}

/** 重新编译并保存一个蓝图的脚本（只加载，不打开资产编辑器） */
function buildRepairScript(assetPath) {
  return [
    '# -*- coding: utf-8 -*-',
    'import unreal',
    'import json',
    '',
    `asset_path = ${JSON.stringify(String(assetPath))}`,
    'result = {"ok": False, "detail": ""}',
    'try:',
    '    blueprint = unreal.load_asset(asset_path)',
    '    if blueprint is None:',
    '        raise RuntimeError("在编辑器里找不到这个资产")',
    '    if not isinstance(blueprint, unreal.Blueprint):',
    '        raise RuntimeError("不是蓝图资产，无法重新编译")',
    '    unreal.BlueprintEditorLibrary.compile_blueprint(blueprint)',
    '    if not unreal.EditorAssetLibrary.save_loaded_asset(blueprint, False):',
    '        raise RuntimeError("保存失败")',
    '    result["ok"] = True',
    '    result["detail"] = "已重新编译并保存"',
    'except Exception as error:',
    '    result["detail"] = str(error)',
    '',
    `unreal.log("${REPAIR_RESULT_PREFIX}" + json.dumps(result, ensure_ascii=False))`,
    '',
  ].join('\n');
}

/** 从脚本输出里取最后一条修复结果 */
function readRepairResult(output) {
  const lines = Array.isArray(output) ? output : [];
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = String(lines[index]);
    const at = line.indexOf(REPAIR_RESULT_PREFIX);
    if (at < 0) continue;
    try {
      const parsed = JSON.parse(line.slice(at + REPAIR_RESULT_PREFIX.length));
      if (parsed === null || typeof parsed !== 'object') continue;
      return {
        ok: parsed.ok === true,
        detail: typeof parsed.detail === 'string' ? parsed.detail : '',
      };
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Remote Execution 报的 engineRoot 可能到引擎根目录，也可能到 Engine 目录。
 * 统一成 Engine 目录。
 */
function engineDirOf(engineRoot) {
  const value = String(engineRoot ?? '').trim().replace(/[\\/]+$/, '');
  if (value === '') return '';
  return path.basename(value).toLowerCase() === 'engine' ? value : path.join(value, 'Engine');
}

/** UAT 打包参数：Win64 Shipping，归档到 <uproject 目录>/Pak */
function buildPackageArgs({ uprojectPath, engineRoot }) {
  const project = String(uprojectPath ?? '');
  const engineDir = engineDirOf(engineRoot);
  return [
    'BuildCookRun',
    '-nop4',
    '-utf8output',
    '-nocompileeditor',
    '-cook',
    `-project=${project}`,
    `-unrealexe=${path.join(engineDir, 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe')}`,
    `-platform=${PACKAGE_PLATFORM}`,
    '-installed',
    '-stage',
    '-archive',
    '-package',
    '-build',
    '-pak',
    '-iostore',
    '-compressed',
    '-prereqs',
    `-archivedirectory=${path.join(path.dirname(project), 'Pak')}`,
    `-clientconfig=${PACKAGE_CONFIG}`,
    '-nodebuginfo',
    '-nocompile',
    '-nocompileuat',
  ];
}

/** cmd.exe 的命令行：带空格等特殊字符的参数加双引号 */
function quoteCmdArg(value) {
  const text = String(value);
  return /[\s&|<>^()]/.test(text) ? `"${text}"` : text;
}

/** 拼出一整条 cmd 命令行（不含 cmd.exe 自身） */
function buildPackageCommandLine({ uatPath, args }) {
  return `"${uatPath}" ${args.map(quoteCmdArg).join(' ')}`;
}

/**
 * 把 UAT 的一行输出翻成进度提示；不关心的行返回 null（免得界面被刷屏）。
 */
function packageProgressLabel(line) {
  const text = String(line ?? '').trim();
  if (text === '') return null;
  const cooked = /LogCook:\s*Display:\s*Cooked packages (\d+) Packages Remain (\d+) Total (\d+)/.exec(
    text,
  );
  if (cooked !== null) {
    const total = Number(cooked[3]);
    const remain = Number(cooked[2]);
    const done = Math.max(0, total - remain);
    return `正在烘焙资源 ${done} / ${total}`;
  }
  const stage = /^\*+\s+(\w+)\s+COMMAND\s+(STARTED|COMPLETED)\s+\*+$/.exec(text);
  if (stage !== null) {
    const names = {
      BUILD: '编译',
      COOK: '烘焙',
      STAGE: '暂存',
      PACKAGE: '打包',
      ARCHIVE: '归档',
    };
    const name = names[stage[1]] ?? stage[1];
    return `「${name}」阶段${stage[2] === 'STARTED' ? '开始' : '完成'}`;
  }
  if (/^BUILD\s+(SUCCESSFUL|FAILED)/.test(text)) return text.startsWith('BUILD SUCCESSFUL') ? '打包成功' : '打包失败';
  return null;
}

/** 默认的 UAT 日志目录：%APPDATA%\Unreal Engine\AutomationTool\Logs */
function defaultLogsRoot(appDataRoot) {
  const base = appDataRoot ?? process.env.APPDATA ?? '';
  return base === '' ? '' : path.join(base, 'Unreal Engine', 'AutomationTool', 'Logs');
}

async function listCookLogs(root, depth = 0) {
  if (depth > 3) return [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const logs = [];
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      logs.push(...(await listCookLogs(full, depth + 1)));
    } else if (/^Cook-.*\.txt$/i.test(entry.name)) {
      try {
        const info = await stat(full);
        logs.push({ path: full, mtimeMs: info.mtimeMs });
      } catch {
        // 文件正在被别的进程改：跳过
      }
    }
  }
  return logs;
}

/**
 * 找最近一份属于这个工程的 Cook 日志（按修改时间从新到旧，日志内容里含工程名）。
 * 找不到返回 null。
 */
async function findLatestCookLog({ appDataRoot, projectName } = {}) {
  const root = defaultLogsRoot(appDataRoot);
  if (root === '') return null;
  const logs = (await listCookLogs(root)).sort((left, right) => right.mtimeMs - left.mtimeMs);
  const name = String(projectName ?? '').toLowerCase();
  for (const entry of logs) {
    let text;
    try {
      text = await readFile(entry.path, 'utf8');
    } catch {
      continue;
    }
    if (name !== '' && !text.toLowerCase().includes(name)) continue;
    return { path: entry.path, text };
  }
  return null;
}

/**
 * 跑一个子进程，把 stdout / stderr 按行回调出去，返回退出码。
 * 打包超时会中止子进程并抛错。
 */
function runProcess(command, args, { cwd, onLine, timeoutMs = PACKAGE_TIMEOUT_MS, spawnImpl = spawn } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(command, args, {
        cwd,
        env: process.env,
        windowsHide: true,
        windowsVerbatimArguments: true,
      });
    } catch (error) {
      reject(error);
      return;
    }

    let settled = false;
    const buffers = { stdout: '', stderr: '' };
    const emit = (line) => {
      if (typeof onLine !== 'function') return;
      try {
        onLine(line);
      } catch {
        // 界面回调出错不能把打包带崩
      }
    };

    const feed = (which, chunk) => {
      buffers[which] += chunk;
      let index;
      while ((index = buffers[which].indexOf('\n')) >= 0) {
        const line = buffers[which].slice(0, index).replace(/\r$/, '');
        buffers[which] = buffers[which].slice(index + 1);
        emit(line);
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        // 已经退出了
      }
      reject(new Error(`打包超过 ${Math.round(timeoutMs / 60000)} 分钟还没结束，已中止`));
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => feed('stdout', String(chunk)));
    child.stderr.on('data', (chunk) => feed('stderr', String(chunk)));

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const which of ['stdout', 'stderr']) {
        const rest = buffers[which].replace(/\r$/, '');
        if (rest !== '') emit(rest);
      }
      resolve({ exitCode: code ?? 1 });
    });
  });
}

/** 调 RunUAT 打包；Windows 上经 cmd.exe 跑 .bat */
async function runUat({ uatPath, args, cwd, onLine, spawnImpl = spawn, timeoutMs = PACKAGE_TIMEOUT_MS }) {
  const commandLine = buildPackageCommandLine({ uatPath, args });
  if (process.platform === 'win32') {
    return runProcess(
      process.env.ComSpec || 'cmd.exe',
      ['/d', '/s', '/c', `"${commandLine}"`],
      { cwd, onLine, spawnImpl, timeoutMs },
    );
  }
  return runProcess(uatPath, args, { cwd, onLine, spawnImpl, timeoutMs });
}

/**
 * 修复 + 打包一轮。
 *
 * 修复有任何一个失败就停下，不打包（让用户先看结果）。
 * 上次日志里没有报错资产时直接打包。
 */
async function repairAndPackage({
  session,
  nodeId,
  uprojectPath,
  engineRoot,
  appDataRoot,
  onProgress,
  spawnImpl = spawn,
  findLog = findLatestCookLog,
}) {
  const notify = (event) => {
    if (typeof onProgress !== 'function') return;
    try {
      onProgress(event);
    } catch {
      // 界面没了就不推了
    }
  };

  const projectPath = String(uprojectPath ?? '').trim();
  if (projectPath === '') {
    return { ok: false, packaged: false, items: [], message: '还没配置 Unreal 项目文件（.uproject）' };
  }
  const engineDir = engineDirOf(engineRoot);
  if (engineDir === '') {
    return { ok: false, packaged: false, items: [], message: '没拿到引擎目录，连上编辑器后再试' };
  }

  const projectName = path.basename(projectPath, path.extname(projectPath));
  const items = [];
  const log = await findLog({ appDataRoot, projectName });
  const broken = log === null ? [] : extractBrokenAssets(log.text);

  if (broken.length > 0) {
    const channel = await session.openCommand(nodeId);
    try {
      for (let index = 0; index < broken.length; index += 1) {
        const assetPath = broken[index];
        const position = { phase: 'repair', current: index + 1, total: broken.length };
        notify({ ...position, status: 'running', label: assetPath });
        let outcome;
        try {
          const response = await channel.run(buildRepairScript(assetPath), {
            timeoutMs: REPAIR_TIMEOUT_MS,
          });
          outcome = readRepairResult(response.output);
        } catch (error) {
          outcome = { ok: false, detail: error instanceof Error ? error.message : String(error) };
        }
        const ok = outcome !== null && outcome.ok;
        items.push({
          assetPath,
          ok,
          detail: outcome === null ? '脚本没有回传结果' : outcome.detail,
        });
        notify({ ...position, status: ok ? 'ok' : 'failed', label: assetPath });
        if (!ok) break;
      }
    } finally {
      channel.close();
    }

    const failed = items.find((item) => !item.ok);
    if (failed !== undefined) {
      return {
        ok: false,
        packaged: false,
        items,
        message: `「${failed.assetPath}」没修复成功（${failed.detail}），先不打包。`,
      };
    }
  }

  const uatPath = path.join(engineDir, 'Build', 'BatchFiles', 'RunUAT.bat');
  const args = buildPackageArgs({ uprojectPath: projectPath, engineRoot });
  notify({ phase: 'package', status: 'running', label: '正在启动打包（Win64 Shipping）…' });

  let exitCode;
  try {
    const result = await runUat({
      uatPath,
      args,
      cwd: path.dirname(projectPath),
      spawnImpl,
      onLine: (line) => {
        const label = packageProgressLabel(line);
        if (label !== null) notify({ phase: 'package', status: 'running', label });
      },
    });
    exitCode = result.exitCode;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    notify({ phase: 'package', status: 'failed', label: detail });
    return { ok: false, packaged: false, items, message: `打包没能跑起来：${detail}` };
  }

  const ok = exitCode === 0;
  const after = await findLog({ appDataRoot, projectName }).catch(() => null);
  const logPath = after?.path ?? log?.path;
  const remaining = ok || after === null ? [] : extractBrokenAssets(after.text);
  let message;
  if (!ok && remaining.length > 0) {
    message = `打包失败（退出码 ${exitCode}）：日志里还有 ${remaining.length} 个资产报 Unknown structure。再点一次按钮，会先修复这一批再打包。`;
  } else if (!ok) {
    message = `打包失败（退出码 ${exitCode}），请查看打包日志。`;
  } else {
    message = undefined;
  }

  notify({ phase: 'package', status: ok ? 'ok' : 'failed', label: ok ? '打包成功' : '打包失败' });
  return { ok, packaged: true, items, logPath, message };
}

module.exports = {
  PACKAGE_CONFIG,
  PACKAGE_PLATFORM,
  PACKAGE_TIMEOUT_MS,
  REPAIR_RESULT_PREFIX,
  REPAIR_TIMEOUT_MS,
  buildPackageArgs,
  buildPackageCommandLine,
  buildRepairScript,
  engineDirOf,
  extractBrokenAssets,
  findLatestCookLog,
  packageProgressLabel,
  packagePathFromProperty,
  quoteCmdArg,
  readRepairResult,
  repairAndPackage,
  runUat,
};
