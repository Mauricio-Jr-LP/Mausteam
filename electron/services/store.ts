import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AppDataState, AppSettings, CatalogManifest, GameEntry } from '../../shared/types';

export function getDefaultSettings(): AppSettings {
  return {
    vaultDir: path.join(os.homedir(), 'Documents', 'MausteamVault'),
    defaultInstallDir: process.platform === 'win32' ? 'C:\\Jogos' : path.join(os.homedir(), 'Jogos'),
    autoBackupOnExit: true,
    autoRestoreOnLaunch: true,
    maxSnapshotsPerGame: 10,
    includeModsInSnapshot: false,
    catalogUrl: 'https://raw.githubusercontent.com/Mauricio-Jr-LP/Mausteam/main/catalog/manifests.json',
    appUpdateRepo: 'Mauricio-Jr-LP/Mausteam',
    minimizeToTray: true,
    startWithWindows: false,
  };
}

export class AppStore {
  private readonly filePath: string;
  private state: AppDataState;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'mausteam-state.json');
    this.state = this.load();
  }

  private load(): AppDataState {
    const defaults = getDefaultSettings();
    if (!fs.existsSync(this.filePath)) {
      const initial: AppDataState = {
        schemaVersion: 1,
        settings: defaults,
        games: [],
      };
      this.persist(initial);
      return initial;
    }

    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<AppDataState>;
      return {
        schemaVersion: 1,
        settings: { ...defaults, ...(raw.settings || {}) },
        games: Array.isArray(raw.games) ? raw.games : [],
      };
    } catch {
      return {
        schemaVersion: 1,
        settings: defaults,
        games: [],
      };
    }
  }

  private persist(nextState: AppDataState): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(nextState, null, 2), 'utf-8');
  }

  getState(): AppDataState {
    return this.state;
  }

  getFilePath(): string {
    return this.filePath;
  }

  getDataDir(): string {
    return path.dirname(this.filePath);
  }

  getSettings(): AppSettings {
    return this.state.settings;
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.state = {
      ...this.state,
      settings: {
        ...this.state.settings,
        ...patch,
      },
    };
    this.persist(this.state);
    return this.state.settings;
  }

  getGames(): GameEntry[] {
    return this.state.games;
  }

  getGame(gameId: string): GameEntry | undefined {
    return this.state.games.find((g) => g.id === gameId);
  }

  upsertGame(game: GameEntry): GameEntry {
    const idx = this.state.games.findIndex((g) => g.id === game.id);
    const games = [...this.state.games];
    if (idx >= 0) {
      games[idx] = game;
    } else {
      games.push(game);
    }
    this.state = { ...this.state, games };
    this.persist(this.state);
    return game;
  }

  deleteGame(gameId: string): boolean {
    const before = this.state.games.length;
    const games = this.state.games.filter((g) => g.id !== gameId);
    if (games.length === before) return false;
    this.state = { ...this.state, games };
    this.persist(this.state);
    return true;
  }
}

export function loadCatalogManifests(catalogFilePath: string): CatalogManifest[] {
  if (!fs.existsSync(catalogFilePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(catalogFilePath, 'utf-8')) as CatalogManifest[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
