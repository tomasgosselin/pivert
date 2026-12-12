import pkg from './package.json' with { type: 'json' }
import { defineConfig } from 'vite'

export default defineConfig({
  define: { __PIVERT_VERSION__: JSON.stringify(pkg.version) },
  server: {
    host: '127.0.0.1',
    fs: {
      deny: [
        '**/*.sqlite*',
        '**/.pivert/**',
        '**/{connections,users,notifications,models,integrations}.json',
        '.env',
        '.env.*',
        '**/*.local.json',
        '**/*.{crt,pem,ppk,key}',
        '**/.git/**',
        '**/.ssh/**',
      ],
    },
  },
  // The download folder can also contain an extracted, running Windows application.
  build: { assetsInlineLimit: 0, emptyOutDir: false, manifest: true },
})
