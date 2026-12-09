import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function main() {
  const common = {
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    sourcemap: true,
    external: ['electron'],
  };

  await Promise.all([
    build({
      ...common,
      entryPoints: [path.join(rootDir, 'electron', 'main.ts')],
      outfile: path.join(rootDir, 'dist-electron', 'main.cjs'),
    }),
    build({
      ...common,
      entryPoints: [path.join(rootDir, 'electron', 'preload.ts')],
      outfile: path.join(rootDir, 'dist-electron', 'preload.cjs'),
    }),
  ]);

  console.log('[Mausteam] Electron main & preload built successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
