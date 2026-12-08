import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';
import { localAssetName } from './vite.asset-names';

// Reuse the existing client application without the Sites/SSR runtime.
export default defineConfig({
  plugins: [react()],
  css: { postcss: { plugins: [tailwindcss()] } },
  build: {
    outDir: 'dist-cloudflare',
    rolldownOptions: { output: { assetFileNames: localAssetName } },
  },
});
