import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    host: '127.0.0.1',
    fs: {
      deny: ['.env', '.env.*', '**/*.local.json', '**/*.{crt,pem,ppk,key}', '**/.git/**', '**/.ssh/**'],
    },
  },
  build: { assetsInlineLimit: 0 },
})
