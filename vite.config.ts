import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // Select the entry point before Vite walks the asset graph.
  resolve: {
    alias: {
      '@artwork': mode === 'no-whale' ? '/artwork/red-panda/index.ts' : '/artwork/index.ts',
    },
  },
  build: { outDir: mode === 'no-whale' ? 'dist-no-whale' : 'dist' },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**', '**/.archive/**'] },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.archive/**'] },
  },
  clearScreen: false,
}))
