import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: path.resolve(__dirname, '../dist/hub'),
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          ado: ['azure-devops-extension-sdk'],
        },
      },
    },
  },
  server: {
    port: 4173,
    strictPort: false,
  },
});
