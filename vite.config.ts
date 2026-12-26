import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { nitro } from 'nitro/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  build: { assetsInlineLimit: 0 }, // the security policy only allows fonts served as files
  plugins: [tailwindcss(), tanstackStart(), nitro({ routeRules: { '/assets/**': { headers: { 'cache-control': 'public, max-age=31536000, immutable' } } } }), react()],
})
