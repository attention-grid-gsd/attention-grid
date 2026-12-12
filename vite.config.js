import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        r: resolve(__dirname, 'r.html'),
        all: resolve(__dirname, 'all.html'),
        admin: resolve(__dirname, 'admin.html'),
      },
    },
  },
});
