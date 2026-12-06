import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// Custom UI is served from a relative path inside the Forge iframe, hence base './'.
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@engine': path.resolve(__dirname, '../../src/engine'),
      graphology: path.resolve(__dirname, 'node_modules/graphology'),
      'graphology-communities-louvain': path.resolve(__dirname, 'node_modules/graphology-communities-louvain'),
    },
  },
  optimizeDeps: { include: ['graphology', 'graphology-communities-louvain', 'd3-force', 'd3-polygon', 'd3-quadtree'] },
  server: { fs: { allow: [path.resolve(__dirname, '../..')] } },
  build: {
    outDir: 'build',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
    sourcemap: false,
  },
});
