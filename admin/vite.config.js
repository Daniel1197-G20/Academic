import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_ADMIN_BASE_PATH || '/',
  server: {
    port: 3001,
    host: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: process.env.VITE_ADMIN_OUT_DIR || 'dist',
    emptyOutDir: !process.env.VITE_ADMIN_OUT_DIR,
  },
});
