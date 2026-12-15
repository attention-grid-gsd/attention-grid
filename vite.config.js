import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  // Pre-bundle the lazy 3D editor so first open doesn't reload an unsaved poster.
  optimizeDeps: { include: ['three', 'three/addons/controls/OrbitControls.js', 'three/addons/exporters/STLExporter.js'] },
  // 'production', 'preview' (a branch on Vercel) or 'development' (local). See loadSettings in src/config.js.
  define: { __DEPLOY_ENV__: JSON.stringify(process.env.VERCEL_ENV || 'development') },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        r: resolve(__dirname, 'r.html'),
        all: resolve(__dirname, 'all.html'),
        admin: resolve(__dirname, 'admin.html'),
        cloud: resolve(__dirname, 'cloud.html'),
        room: resolve(__dirname, 'room.html'),   // demo projection; not linked anywhere
      },
    },
  },
});
