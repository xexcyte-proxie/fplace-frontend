import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Keep verification independent of the app's network/build configuration and
// writable even when node_modules is shared by isolated worktrees.
export default {
  root: fileURLToPath(new URL('./', import.meta.url)),
  cacheDir: join(tmpdir(), 'fplaces-ar-stabilization-vitest'),
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['**/*.e2e.test.ts', '**/node_modules/**'],
    environment: 'node', maxWorkers: 4, silent: true,
  },
};
