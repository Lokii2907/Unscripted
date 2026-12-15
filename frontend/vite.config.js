import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// API keys never reach the browser: every external call goes through the FastAPI backend.
export default defineConfig({
  plugins: [react()],
  server: { host: process.env.MM_LAN ? '0.0.0.0' : '127.0.0.1', port: 5173, strictPort: true },
})
