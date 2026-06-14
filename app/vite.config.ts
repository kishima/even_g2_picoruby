import { defineConfig } from 'vite'

export default defineConfig({
  // host:true so the dev server is reachable from your phone over the LAN
  server: { host: true, port: 5173 },
  build: { target: 'esnext' },
})
