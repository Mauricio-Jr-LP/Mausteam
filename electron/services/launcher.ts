import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import type { AppSettings, GameEntry, RunningGameEvent } from '../../shared/types';
import { resolveExecutablePath } from './paths';
import {
  computeGameDataFingerprint,
  createSnapshot,
  findPendingRemoteSnapshot,
  restoreSnapshot,
} from './vault';

interface RunningInfo {
  startedAt: number;
  pid?: number;
  pollTimer?: NodeJS.Timeout;
}

function splitArgs(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  const matches = raw.match(/(?:[^\s"]+|"[^"]*")+/g);
  return (matches || []).map((token) => token.replace(/^"(.*)"$/, '$1'));
}

function isProcessRunningWindows(imageName: string): Promise<boolean> {
  return new Promise((resolve) => {
    const clean = imageName.trim();
    if (!clean || process.platform !== 'win32') {
      resolve(false);
      return;
    }
    execFile(
      'tasklist.exe',
      ['/FI', `IMAGENAME eq ${clean}`, '/FO', 'CSV', '/NH'],
      { windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve(false);
          return;
        }
        resolve(stdout.toLowerCase().includes(`"${clean.toLowerCase()}"`));
      }
    );
  });
}

export interface LaunchCallbacks {
  onStatusChange: (event: RunningGameEvent) => void;
  onAutoRestored?: (gameId: string, snapshotId: string, localHash: string) => void;
  onSessionComplete: (
    gameId: string,
    elapsedSeconds: number,
    backupCreatedAt?: string,
    backupSnapshotId?: string,
    localHash?: string
  ) => void;
}

export class GameLauncher {
  private readonly running = new Map<string, RunningInfo>();

  isRunning(gameId: string): boolean {
    return this.running.has(gameId);
  }

  getRunningIds(): string[] {
    return Array.from(this.running.keys());
  }

  private performAutoRestoreIfNeeded(
    game: GameEntry,
    settings: AppSettings,
    callbacks: LaunchCallbacks,
    skipAutoRestore?: boolean
  ): { autoRestoredFromMachine?: string; autoRestoredSnapshotId?: string } {
    if (skipAutoRestore || !settings.autoRestoreOnLaunch || game.paths.length === 0) {
      return {};
    }
    const pending = findPendingRemoteSnapshot(settings.vaultDir, game);
    if (!pending) return {};

    restoreSnapshot(game, settings, pending.id, { createSafetyBackup: true });
    const fp = computeGameDataFingerprint(game, { includeMods: settings.includeModsInSnapshot });
    callbacks.onAutoRestored?.(game.id, pending.id, fp.contentHash);
    return {
      autoRestoredFromMachine: pending.machineName,
      autoRestoredSnapshotId: pending.id,
    };
  }

  private finishSession(
    game: GameEntry,
    settings: AppSettings,
    callbacks: LaunchCallbacks,
    errMessage?: string
  ): void {
    const info = this.running.get(game.id);
    if (info?.pollTimer) clearInterval(info.pollTimer);
    this.running.delete(game.id);

    const elapsedSeconds = info ? Math.max(1, Math.round((Date.now() - info.startedAt) / 1000)) : 0;

    let backupSnapshotId: string | undefined;
    let backupTriggered = false;
    let backupSkippedDuplicate = false;
    let backupCreatedAt: string | undefined;
    let localHash: string | undefined;
    let finalError = errMessage;

    if (!errMessage && settings.autoBackupOnExit && game.paths.length > 0) {
      try {
        const snap = createSnapshot(game, settings, 'auto-exit', {
          note: 'Backup automático ao fechar o jogo',
          skipIfUnchanged: true,
        });
        backupTriggered = !snap.skippedDuplicate;
        backupSkippedDuplicate = Boolean(snap.skippedDuplicate);
        backupSnapshotId = snap.id;
        backupCreatedAt = snap.createdAt;
        localHash = snap.contentHash;
      } catch (backupErr) {
        finalError = `Jogo encerrado, mas falhou o backup automático: ${(backupErr as Error).message}`;
      }
    }

    callbacks.onSessionComplete(game.id, elapsedSeconds, backupCreatedAt, backupSnapshotId, localHash);
    callbacks.onStatusChange({
      gameId: game.id,
      running: false,
      backupTriggered,
      backupSkippedDuplicate,
      backupSnapshotId,
      error: finalError,
    });
  }

  launch(
    game: GameEntry,
    settings: AppSettings,
    callbacks: LaunchCallbacks,
    options?: { skipAutoRestore?: boolean }
  ): { pid?: number; autoRestoredFromMachine?: string; autoRestoredSnapshotId?: string } {
    if (this.running.has(game.id)) {
      throw new Error(`"${game.name}" já está em execução.`);
    }

    const exePath = resolveExecutablePath(game);
    if (!fs.existsSync(exePath)) {
      throw new Error(`Executável não encontrado: ${exePath}`);
    }

    const restored = this.performAutoRestoreIfNeeded(game, settings, callbacks, options?.skipAutoRestore);

    const args = splitArgs(game.launchArgs);
    const child = spawn(exePath, args, {
      cwd: game.installDir || undefined,
      detached: false,
      stdio: 'ignore',
    });

    const startedAt = Date.now();
    this.running.set(game.id, { startedAt, pid: child.pid });
    callbacks.onStatusChange({
      gameId: game.id,
      running: true,
      ...restored,
    });

    let settled = false;
    const finalize = (errMessage?: string) => {
      if (settled) return;
      settled = true;
      this.finishSession(game, settings, callbacks, errMessage);
    };

    child.on('error', (err) => {
      finalize(`Erro ao iniciar o jogo: ${err.message}`);
    });

    child.on('close', () => {
      finalize();
    });

    return { pid: child.pid, ...restored };
  }

  /**
   * Watches a Windows process name (e.g. SonicFrontiers.exe) after launching via Steam/Epic URI
   * so playtime and automatic backup-on-exit work seamlessly even for Steam-launched games!
   */
  watchExternalProcess(
    game: GameEntry,
    settings: AppSettings,
    callbacks: LaunchCallbacks,
    options?: { skipAutoRestore?: boolean }
  ): { autoRestoredFromMachine?: string; autoRestoredSnapshotId?: string; watchingProcess?: string } {
    const restored = this.performAutoRestoreIfNeeded(game, settings, callbacks, options?.skipAutoRestore);
    const procName = game.processName?.trim();
    if (!procName || process.platform !== 'win32') {
      return restored;
    }

    if (this.running.has(game.id)) {
      return { ...restored, watchingProcess: procName };
    }

    const startedWaitAt = Date.now();
    let seenRunning = false;
    let checking = false;

    const timer = setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        const alive = await isProcessRunningWindows(procName);
        if (alive && !seenRunning) {
          seenRunning = true;
          this.running.set(game.id, { startedAt: Date.now(), pollTimer: timer });
          callbacks.onStatusChange({
            gameId: game.id,
            running: true,
            ...restored,
          });
        } else if (!alive && seenRunning) {
          clearInterval(timer);
          this.finishSession(game, settings, callbacks);
        } else if (!alive && !seenRunning && Date.now() - startedWaitAt > 120_000) {
          // Process never appeared after 2 minutes -> stop watching cleanly
          clearInterval(timer);
        }
      } finally {
        checking = false;
      }
    }, 3000);

    return { ...restored, watchingProcess: procName };
  }
}
