import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GameEntry, PathMapping, ResolvedPathStatus } from '../../shared/types';

export interface PathEnv {
  gameDir: string;
  appData?: string;
  localAppData?: string;
  userProfile?: string;
  documents?: string;
}

export function getDefaultPathEnv(gameDir: string): PathEnv {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const documents = path.join(home, 'Documents');

  return {
    gameDir,
    appData,
    localAppData,
    userProfile: home,
    documents,
  };
}

export function resolvePathTemplate(template: string, env: PathEnv): string {
  const home = env.userProfile || os.homedir();
  const appData = env.appData || path.join(home, 'AppData', 'Roaming');
  const localAppData = env.localAppData || path.join(home, 'AppData', 'Local');
  const localLow = path.join(home, 'AppData', 'LocalLow');
  const documents = env.documents || path.join(home, 'Documents');

  const replaced = template
    .replaceAll('{GAME_DIR}', env.gameDir)
    .replaceAll('{APPDATA}', appData)
    .replaceAll('{LOCALAPPDATA}', localAppData)
    .replaceAll('{LOCALLOW}', localLow)
    .replaceAll('{DOCUMENTS}', documents)
    .replaceAll('{USERPROFILE}', home);

  return path.normalize(replaced);
}

export function measurePath(targetPath: string): {
  exists: boolean;
  isDirectory: boolean;
  filesCount: number;
  totalBytes: number;
} {
  if (!fs.existsSync(targetPath)) {
    return { exists: false, isDirectory: false, filesCount: 0, totalBytes: 0 };
  }

  const stat = fs.statSync(targetPath);
  if (!stat.isDirectory()) {
    return {
      exists: true,
      isDirectory: false,
      filesCount: 1,
      totalBytes: stat.size,
    };
  }

  let filesCount = 0;
  let totalBytes = 0;

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        filesCount += 1;
        try {
          totalBytes += fs.statSync(full).size;
        } catch {
          // ignore unreadable files
        }
      }
    }
  };

  walk(targetPath);
  return { exists: true, isDirectory: true, filesCount, totalBytes };
}

export function registryKeyExists(keyPath: string): boolean {
  if (process.platform !== 'win32' || !keyPath.trim()) return false;
  try {
    execFileSync('reg.exe', ['query', keyPath.trim()], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export function exportRegistryKey(keyPath: string, outputRegFile: string): boolean {
  if (process.platform !== 'win32' || !keyPath.trim()) return false;
  if (!registryKeyExists(keyPath)) return false;
  fs.mkdirSync(path.dirname(outputRegFile), { recursive: true });
  execFileSync('reg.exe', ['export', keyPath.trim(), outputRegFile, '/y'], {
    stdio: 'ignore',
    windowsHide: true,
  });
  return fs.existsSync(outputRegFile);
}

export function importRegistryFile(regFilePath: string): void {
  if (process.platform !== 'win32' || !fs.existsSync(regFilePath)) return;
  execFileSync('reg.exe', ['import', regFilePath], { stdio: 'ignore', windowsHide: true });
}

export function inspectGamePaths(game: GameEntry, customEnv?: Partial<PathEnv>): ResolvedPathStatus[] {
  const env: PathEnv = { ...getDefaultPathEnv(game.installDir), ...customEnv };
  return game.paths.map((mapping) => {
    if (mapping.kind === 'registry') {
      const exists = registryKeyExists(mapping.template);
      return {
        mapping,
        resolvedPath: mapping.template.trim(),
        exists,
        isDirectory: false,
        filesCount: exists ? 1 : 0,
        totalBytes: 0,
      };
    }
    const resolvedPath = resolvePathTemplate(mapping.template, env);
    const stats = measurePath(resolvedPath);
    return {
      mapping,
      resolvedPath,
      ...stats,
    };
  });
}

export function resolveExecutablePath(game: GameEntry): string {
  if (path.isAbsolute(game.executable)) {
    return game.executable;
  }
  return path.join(game.installDir, game.executable);
}

/**
 * Scans a game directory to suggest likely save, config, and mod paths + executable.
 */
export function scanGameDirectory(installDir: string): {
  executables: string[];
  suggestedPaths: PathMapping[];
} {
  const executables: string[] = [];
  const suggestedPaths: PathMapping[] = [];

  if (!fs.existsSync(installDir)) {
    return { executables, suggestedPaths };
  }

  const entries = fs.readdirSync(installDir, { withFileTypes: true });
  const ignoreExePattern = /(unins|crash|unitycrashhandler|redist|vcredist|dxsetup)/i;

  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe') && !ignoreExePattern.test(entry.name)) {
      executables.push(entry.name);
    }
  }

  // Also check 1 level deeper for executables if none at root
  if (executables.length === 0) {
    for (const entry of entries) {
      if (entry.isDirectory()) {
        try {
          const sub = fs.readdirSync(path.join(installDir, entry.name), { withFileTypes: true });
          for (const s of sub) {
            if (s.isFile() && s.name.toLowerCase().endsWith('.exe') && !ignoreExePattern.test(s.name)) {
              executables.push(path.join(entry.name, s.name));
            }
          }
        } catch {
          // skip
        }
      }
    }
  }

  const folderRules: Array<{ regex: RegExp; kind: PathMapping['kind']; label: string }> = [
    { regex: /^(save|saves|savedata|pcsavedata|mlsave|savegames)$/i, kind: 'save', label: 'Saves locais' },
    { regex: /^(config|configs|settings|userdata)$/i, kind: 'config', label: 'Configurações locais' },
    { regex: /^(mod|mods|bepinex|plugins)$/i, kind: 'mod', label: 'Pasta de Mods' },
  ];

  const configFileRegex = /^(config|settings|options|controls|pc_graphics|shipofharkinian|2ship2harkinian)\.(ini|toml|json|cfg|txt)$/i;

  let idx = 1;
  for (const entry of entries) {
    if (entry.isDirectory()) {
      for (const rule of folderRules) {
        if (rule.regex.test(entry.name)) {
          const template =
            entry.name.toLowerCase() === 'bepinex' &&
            fs.existsSync(path.join(installDir, entry.name, 'plugins'))
              ? `{GAME_DIR}/${entry.name}/plugins`
              : `{GAME_DIR}/${entry.name}`;
          suggestedPaths.push({
            id: `detected-${idx++}`,
            label: `${rule.label} (${entry.name})`,
            kind: rule.kind,
            template,
          });
        }
      }
    } else if (entry.isFile() && configFileRegex.test(entry.name)) {
      suggestedPaths.push({
        id: `detected-${idx++}`,
        label: `Config (${entry.name})`,
        kind: 'config',
        template: `{GAME_DIR}/${entry.name}`,
      });
    }
  }

  return { executables, suggestedPaths };
}
