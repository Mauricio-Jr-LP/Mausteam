import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { AppSettings, GameEntry, RunningGameEvent } from '../../shared/types';
import { resolveExecutablePath } from './paths';
import { createSnapshot } from './vault';

interface RunningInfo {
  startedAt: number;
  pid?: number;
}

function splitArgs(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  const matches = raw.match(/(?:[^\s"]+|"[^"]*")+/g);
  return (matches || []).map((token) => token.replace(/^"(.*)"$/, '$1'));
}

export class GameLauncher {
  private readonly running = new Map<string, RunningInfo>();

  isRunning(gameId: string): boolean {
    return this.running.has(gameId);
  }

  getRunningIds(): string[] {
    return Array.from(this.running.keys());
  }

  launch(
    game: GameEntry,
    settings: AppSettings,
    callbacks: {
      onStatusChange: (event: RunningGameEvent) => void;
      onSessionComplete: (gameId: string, elapsedSeconds: number, backupCreatedAt?: string) => void;
    }
  ): { pid?: number } {
    if (this.running.has(game.id)) {
      throw new Error(`"${game.name}" já está em execução.`);
    }

    const exePath = resolveExecutablePath(game);
    if (!fs.existsSync(exePath)) {
      throw new Error(`Executável não encontrado: ${exePath}`);
    }

    const args = splitArgs(game.launchArgs);
    const child = spawn(exePath, args, {
      cwd: game.installDir,
      detached: false,
      stdio: 'ignore',
    });

    const startedAt = Date.now();
    this.running.set(game.id, { startedAt, pid: child.pid });
    callbacks.onStatusChange({ gameId: game.id, running: true });

    let settled = false;
    const finalize = (errMessage?: string) => {
      if (settled) return;
      settled = true;

      const info = this.running.get(game.id);
      this.running.delete(game.id);

      const elapsedSeconds = info ? Math.max(1, Math.round((Date.now() - info.startedAt) / 1000)) : 0;

      let backupSnapshotId: string | undefined;
      let backupTriggered = false;
      let backupCreatedAt: string | undefined;
      let finalError = errMessage;

      if (!errMessage && settings.autoBackupOnExit && game.paths.length > 0) {
        try {
          const snap = createSnapshot(game, settings, 'auto-exit', {
            note: 'Backup automático ao fechar o jogo',
          });
          backupTriggered = true;
          backupSnapshotId = snap.id;
          backupCreatedAt = snap.createdAt;
        } catch (backupErr) {
          finalError = `Jogo encerrado, mas falhou o backup automático: ${(backupErr as Error).message}`;
        }
      }

      callbacks.onSessionComplete(game.id, elapsedSeconds, backupCreatedAt);
      callbacks.onStatusChange({
        gameId: game.id,
        running: false,
        backupTriggered,
        backupSnapshotId,
        error: finalError,
      });
    };

    child.on('error', (err) => {
      finalize(`Erro ao iniciar o jogo: ${err.message}`);
    });

    child.on('close', () => {
      finalize();
    });

    return { pid: child.pid };
  }
}
