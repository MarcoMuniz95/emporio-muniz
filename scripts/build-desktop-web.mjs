import { spawnSync } from 'node:child_process';
import path from 'node:path';

const viteBin = path.resolve(import.meta.dirname, '..', 'node_modules', 'vite', 'bin', 'vite.js');
const result = spawnSync(process.execPath, [viteBin, 'build'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    BUILD_TARGET: 'desktop',
  },
});

if (result.error) {
  console.error('Falha ao executar vite build (desktop):', result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
