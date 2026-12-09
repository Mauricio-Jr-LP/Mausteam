import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GitSyncConfig, GitSyncStatus } from '../../shared/types';

const VAULT_GITIGNORE = `# Gerado automaticamente pelo Mausteam
# Ignora builds completas (>100MB nao sao aceitos no GitHub padrao) e logs
games/*/build/
*.zip
*.7z
*.rar
*.maupack
*.log
*.tmp
Thumbs.db
.DS_Store
`;

function runGit(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || stdout || err.message).trim();
          reject(new Error(detail));
        } else {
          resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
        }
      }
    );
  });
}

async function isGitAvailable(): Promise<boolean> {
  try {
    await runGit(os.tmpdir(), ['--version']);
    return true;
  } catch {
    return false;
  }
}

export function ensureVaultGitIgnore(vaultDir: string): void {
  fs.mkdirSync(vaultDir, { recursive: true });
  const ignorePath = path.join(vaultDir, '.gitignore');
  if (fs.existsSync(ignorePath)) {
    const existing = fs.readFileSync(ignorePath, 'utf-8');
    if (existing.includes('games/*/build/')) {
      return;
    }
  }
  fs.writeFileSync(ignorePath, VAULT_GITIGNORE, 'utf-8');
}

export async function getGitSyncStatus(
  vaultDir: string,
  config?: GitSyncConfig
): Promise<GitSyncStatus> {
  const gitAvailable = await isGitAvailable();
  const defaultBranch = config?.branch?.trim() || 'main';
  const defaultRepo = config?.repoUrl?.trim() || '';

  if (!gitAvailable || !fs.existsSync(path.join(vaultDir, '.git'))) {
    return {
      gitAvailable,
      initialized: false,
      repoUrl: defaultRepo,
      branch: defaultBranch,
      hasChanges: false,
      changedFilesCount: 0,
    };
  }

  let repoUrl = defaultRepo;
  try {
    const res = await runGit(vaultDir, ['remote', 'get-url', 'origin']);
    if (res.stdout) repoUrl = res.stdout;
  } catch {
    // no origin yet
  }

  let branch = defaultBranch;
  try {
    const res = await runGit(vaultDir, ['symbolic-ref', '--short', 'HEAD']);
    if (res.stdout) branch = res.stdout;
  } catch {
    // detached or unborn
  }

  let changedFilesCount = 0;
  try {
    const res = await runGit(vaultDir, ['status', '--porcelain']);
    if (res.stdout) {
      changedFilesCount = res.stdout.split(/\r?\n/).filter(Boolean).length;
    }
  } catch {
    // ignore
  }

  let lastCommit: string | undefined;
  let lastCommitDate: string | undefined;
  try {
    const res = await runGit(vaultDir, ['log', '-1', '--format=%s|||%cI']);
    if (res.stdout.includes('|||')) {
      const [msg, dt] = res.stdout.split('|||');
      lastCommit = msg;
      lastCommitDate = dt;
    }
  } catch {
    // no commits yet
  }

  return {
    gitAvailable,
    initialized: true,
    repoUrl,
    branch,
    hasChanges: changedFilesCount > 0,
    changedFilesCount,
    lastCommit,
    lastCommitDate,
  };
}

export async function initOrConnectGitVault(
  vaultDir: string,
  config: GitSyncConfig
): Promise<GitSyncStatus> {
  const repoUrl = config.repoUrl.trim();
  const branch = config.branch.trim() || 'main';
  if (!repoUrl) {
    throw new Error('Informe a URL do repositório GitHub (ex.: https://github.com/usuario/mausteam-vault.git).');
  }

  const gitAvailable = await isGitAvailable();
  if (!gitAvailable) {
    throw new Error('Git não encontrado no sistema. Instale o Git para Windows para usar sincronia via GitHub.');
  }

  fs.mkdirSync(vaultDir, { recursive: true });
  ensureVaultGitIgnore(vaultDir);

  if (!fs.existsSync(path.join(vaultDir, '.git'))) {
    await runGit(vaultDir, ['init', '-b', branch]);
  }

  // Configure local author identity fallback if needed
  const desiredName = config.userName?.trim();
  const desiredEmail = config.userEmail?.trim();
  if (desiredName) {
    await runGit(vaultDir, ['config', 'user.name', desiredName]);
  } else {
    try {
      await runGit(vaultDir, ['config', 'user.name']);
    } catch {
      await runGit(vaultDir, ['config', 'user.name', 'Mausteam Hub']);
    }
  }

  if (desiredEmail) {
    await runGit(vaultDir, ['config', 'user.email', desiredEmail]);
  } else {
    try {
      await runGit(vaultDir, ['config', 'user.email']);
    } catch {
      await runGit(vaultDir, ['config', 'user.email', 'mausteam@local']);
    }
  }

  // Add or update origin remote
  try {
    await runGit(vaultDir, ['remote', 'get-url', 'origin']);
    await runGit(vaultDir, ['remote', 'set-url', 'origin', repoUrl]);
  } catch {
    await runGit(vaultDir, ['remote', 'add', 'origin', repoUrl]);
  }

  return getGitSyncStatus(vaultDir, config);
}

export async function pushVaultToGitHub(
  vaultDir: string,
  config: GitSyncConfig,
  commitMessage?: string
): Promise<{ committed: boolean; pushed: boolean; message: string; status: GitSyncStatus }> {
  const branch = config.branch.trim() || 'main';
  await initOrConnectGitVault(vaultDir, config);

  await runGit(vaultDir, ['add', '-A']);
  const statusRes = await runGit(vaultDir, ['status', '--porcelain']);
  const hasStaged = statusRes.stdout.trim().length > 0;

  let committed = false;
  if (hasStaged) {
    const msg =
      commitMessage?.trim() ||
      `Mausteam sync (${os.hostname()} - ${new Date().toISOString().slice(0, 16).replace('T', ' ')})`;
    await runGit(vaultDir, ['commit', '-m', msg]);
    committed = true;
  }

  // Verify there is at least one commit before pushing
  try {
    await runGit(vaultDir, ['rev-parse', '--verify', 'HEAD']);
  } catch {
    const st = await getGitSyncStatus(vaultDir, config);
    return {
      committed: false,
      pushed: false,
      message: 'Nada para enviar ainda (o Cofre está vazio ou sem alterações).',
      status: st,
    };
  }

  await runGit(vaultDir, ['push', '-u', 'origin', branch]);
  const finalStatus = await getGitSyncStatus(vaultDir, config);
  return {
    committed,
    pushed: true,
    message: committed
      ? `Alterações salvas e enviadas para o GitHub (${branch})!`
      : `Cofre já estava commitado e sincronizado com o GitHub (${branch}).`,
    status: finalStatus,
  };
}

export async function pullVaultFromGitHub(
  vaultDir: string,
  config: GitSyncConfig
): Promise<{ message: string; status: GitSyncStatus }> {
  const branch = config.branch.trim() || 'main';
  await initOrConnectGitVault(vaultDir, config);

  await runGit(vaultDir, ['fetch', 'origin', branch]);

  let hasLocalCommit = true;
  try {
    await runGit(vaultDir, ['rev-parse', '--verify', 'HEAD']);
  } catch {
    hasLocalCommit = false;
  }

  if (!hasLocalCommit) {
    const localIgnore = path.join(vaultDir, '.gitignore');
    if (fs.existsSync(localIgnore)) {
      fs.unlinkSync(localIgnore);
    }
    await runGit(vaultDir, ['checkout', '-B', branch, `origin/${branch}`]);
    ensureVaultGitIgnore(vaultDir);
  } else {
    // Commit pending local files first if needed or rebase cleanly
    const st = await runGit(vaultDir, ['status', '--porcelain']);
    if (st.stdout.trim().length > 0) {
      await runGit(vaultDir, ['add', '-A']);
      await runGit(vaultDir, ['commit', '-m', `Mausteam pre-pull (${os.hostname()})`]);
    }
    await runGit(vaultDir, ['pull', '--rebase', 'origin', branch]);
  }

  const finalStatus = await getGitSyncStatus(vaultDir, config);
  return {
    message: `Cofre atualizado a partir do GitHub (${branch})!`,
    status: finalStatus,
  };
}
