import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timeout waiting for ${url}`));
          return;
        }
        setTimeout(check, 250);
      });
    };
    check();
  });
}

function runCommand(cmd, args, extraEnv = {}) {
  return spawn(cmd, args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    env: { ...process.env, ...extraEnv },
  });
}

async function main() {
  // Build electron bundle first
  await new Promise((resolve, reject) => {
    const p = runCommand('node', ['scripts/build-electron.mjs']);
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build-electron exited with ${code}`))));
  });

  // Start Vite dev server
  const viteProc = runCommand('npx', ['vite', '--port', '5173']);

  try {
    await waitForServer('http://localhost:5173');
  } catch (err) {
    viteProc.kill();
    throw err;
  }

  // Launch Electron pointing to dev server
  const electronProc = runCommand('npx', ['electron', '.'], {
    VITE_DEV_SERVER_URL: 'http://localhost:5173',
  });

  const cleanup = () => {
    if (!viteProc.killed) viteProc.kill();
    if (!electronProc.killed) electronProc.kill();
  };

  electronProc.on('exit', () => {
    cleanup();
    process.exit(0);
  });

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
