import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { copyFileSync } from 'node:fs';

const root = resolve(__dirname, 'src');
const outDir = resolve(__dirname, 'dist');

/** Copies the root manifest.json into dist after each build. */
function copyManifest() {
  return {
    name: 'copy-manifest',
    closeBundle() {
      copyFileSync(resolve(__dirname, 'manifest.json'), resolve(outDir, 'manifest.json'));
    },
  };
}

export default defineConfig({
  root,
  base: '',
  publicDir: resolve(__dirname, 'public'),
  plugins: [react(), copyManifest()],
  build: {
    outDir,
    emptyOutDir: true,
    target: 'chrome116',
    modulePreload: { polyfill: false },
    sourcemap: false,
    rollupOptions: {
      input: {
        popup: resolve(root, 'popup/popup.html'),
        sidepanel: resolve(root, 'sidepanel/index.html'),
        devtools: resolve(root, 'devtools/devtools.html'),
        panel: resolve(root, 'devtools/panel.html'),
        offscreen: resolve(root, 'offscreen/offscreen.html'),
        'service-worker': resolve(root, 'background/service-worker.ts'),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'service-worker' ? 'background/service-worker.js' : 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  test: {
    root: __dirname,
    globals: true,
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
});
