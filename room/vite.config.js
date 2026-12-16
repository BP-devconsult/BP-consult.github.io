// Build setup for the room. The settings that matter live in iwsdk.config.json; this file only wires the plugin
// and says where the built files go: ../web, the folder the bridge and GitHub Pages serve.
import { iwsdkDev } from '@iwsdk/vite-plugin-dev';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));

// The controller and hand models the room shows in VR. The SDK would fetch them from a public CDN at every
// session start; copied into the build they come from the bridge instead, and the room needs no internet for them.
// iwsdk.config.json points the SDK at this folder (world.input.profilesPath). Any other controller still loads
// from the CDN.
const INPUT_PROFILES = ['meta-quest-touch-plus', 'generic-hand'];
function inputProfiles() {
  return {
    name: 'room-input-profiles',
    apply: 'build',
    generateBundle() {
      for (const id of INPUT_PROFILES) {
        for (const hand of ['left', 'right']) {
          const file = path.join(here, 'node_modules/@webxr-input-profiles/assets/dist/profiles', id, hand + '.glb');
          this.emitFile({ type: 'asset', fileName: `input-profiles/${id}/${hand}.glb`, source: fs.readFileSync(file) });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [iwsdkDev(), inputProfiles()],
  server: { host: '0.0.0.0', port: 8081, open: false, fs: { allow: [here, path.resolve(here, '../shared')] } },
  build: {
    outDir: '../web',
    emptyOutDir: true, // web/ holds build output only; everything in it comes from this project
    sourcemap: false,
    target: 'esnext',
    rollupOptions: { input: './index.html' },
  },
  esbuild: { target: 'esnext' },
  // One copy of three.js and of the UI kit, or panels fail with "Only pmndrs/uikit components can be added".
  resolve: { dedupe: ['three', '@pmndrs/uikit', '@pmndrs/uikit-horizon', '@pmndrs/uikit-lucide'] },
  optimizeDeps: {
    exclude: ['@babylonjs/havok'],
    include: ['three', '@pmndrs/uikit', '@pmndrs/uikit-horizon', '@pmndrs/uikit-lucide', '@drawcall/uikitml'],
    esbuildOptions: { target: 'esnext' },
  },
  publicDir: 'public',
  base: './',
});
