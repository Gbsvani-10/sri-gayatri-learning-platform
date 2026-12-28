import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Inlines the single compiled stylesheet into dist/index.html to eliminate
      // the render-blocking CSS round trip on cold mobile loads (CSP allows 'unsafe-inline').
      {
        name: 'inline-app-css',
        apply: 'build',
        enforce: 'post',
        generateBundle(_options, bundle) {
          const htmlEntry = bundle['index.html'];
          if (!htmlEntry || htmlEntry.type !== 'asset' || typeof htmlEntry.source !== 'string') {
            return;
          }
          let html = htmlEntry.source;
          html = html.replace(
            /<link\s+rel="stylesheet"\s+crossorigin\s+href="\/(assets\/[^"]+\.css)">/g,
            (match, cssFile: string) => {
              const cssAsset = bundle[cssFile];
              if (cssAsset && cssAsset.type === 'asset' && typeof cssAsset.source === 'string') {
                return `<style>${cssAsset.source}</style>`;
              }
              return match;
            },
          );
          htmlEntry.source = html;
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    build: {
      target: 'es2020',
      minify: true,
      sourcemap: false,
      cssCodeSplit: true,
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules')) {
              if (
                id.includes('node_modules/recharts') ||
                id.includes('node_modules/d3-') ||
                id.includes('node_modules/victory-vendor')
              ) {
                return 'vendor-recharts';
              }
              if (id.includes('node_modules/@firebase/firestore') || id.includes('node_modules/firebase/firestore')) {
                return 'vendor-firebase-firestore';
              }
              if (id.includes('node_modules/@firebase/auth') || id.includes('node_modules/firebase/auth')) {
                return 'vendor-firebase-auth';
              }
              if (id.includes('node_modules/@firebase/') || id.includes('node_modules/firebase/')) {
                return 'vendor-firebase-core';
              }
              if (
                id.includes('node_modules/react/') ||
                id.includes('node_modules/react-dom/') ||
                id.includes('node_modules/scheduler/') ||
                id.includes('node_modules/react-router')
              ) {
                return 'vendor-react';
              }
            }
            return undefined;
          },
        },
      },
    },
  };
});
