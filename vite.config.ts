import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const BRIDGE_PORT = Number(process.env.ATALAYA_BRIDGE_PORT ?? 4317)

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/ws': { target: `ws://127.0.0.1:${BRIDGE_PORT}`, ws: true },
      '/health': { target: `http://127.0.0.1:${BRIDGE_PORT}` },
      '/api/hermes': { target: `http://127.0.0.1:${BRIDGE_PORT}` },
      '/api/atalaya': { target: `http://127.0.0.1:${BRIDGE_PORT}` }
    }
  }
})
