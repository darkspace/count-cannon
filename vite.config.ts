import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The physics library is bundled in the battle's thread, which `build.license` leaves out. Its license has to go along with it. */
const physicsLicense: Plugin = {
  name: 'physics-license',
  apply: 'build',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'rapier-license.txt', source: readFileSync(file('node_modules/@dimforge/rapier3d-compat/LICENSE')) }); },
};

export default defineConfig(({ mode }) => {
  const standalone = mode === 'standalone';
  return {
    root: 'client',
    base: './', // So that it works from any folder of a website.
    // `--mode standalone` builds the game without a server, by swapping this one module.
    resolve: { alias: standalone ? [{ find: /^.*\/edition\.ts$/, replacement: file('client/src/editionStandalone.ts') }] : [] },
    plugins: standalone ? [physicsLicense] : [],
    build: {
      outDir: standalone ? '../dist-standalone' : '../dist/client', emptyOutDir: true, chunkSizeWarningLimit: standalone ? 3000 : 900,
      license: { fileName: 'licenses.md' }, // The libraries' own licenses have to go along with them.
    },
    test: { root: '.', include: ['test/**/*.test.ts'], testTimeout: 60_000 },
  };
});
