import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // Select the entry point before Vite walks the asset graph.
  resolve: {
    alias: {
      '@artwork': mode === 'no-whale' ? '/artwork/standard.ts' : '/artwork/index.ts',
    },
  },
  build: { outDir: mode === 'no-whale' ? 'dist-no-whale' : 'dist' },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    watch: {
      // Watch nested character assets without traversing build and runtime caches.
      ignored: [
        '**/src-tauri/**',
        '**/asr/target/**',
        '**/build/**',
        '**/dist-no-whale/**',
        '**/.runtime/**',
        '**/.archive/**',
      ],
    },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.archive/**'] },
  },
  clearScreen: false,
}))
