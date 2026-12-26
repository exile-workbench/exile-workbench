// The Hub's Vite build (S14 R29, HS7): every document at the root of dist/ is an input, served by the daemon at /hub/. No dev server: the daemon serves the build.
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { inputsPlugin, saveIds } from '../../../scripts/build-inputs.mjs';

export default defineConfig({
  base: '/hub/',
  plugins: [
    vue(),
    tailwindcss(),
    // S16 R47: what this build read, for the daemon build's record (tsdown.config.ts).
    inputsPlugin((ids) => {
      saveIds(fileURLToPath(new URL('../../../.build/hub-inputs.json', import.meta.url)), ids);
    }),
  ],
  resolve: { alias: { '@hub': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rolldownOptions: { input: { index: 'index.html', launcher: 'launcher.html' } },
  },
});
