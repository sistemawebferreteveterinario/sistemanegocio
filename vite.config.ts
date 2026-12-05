/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

/**
 * Content-Security-Policy solo en la compilación (en desarrollo Vite inyecta scripts en línea).
 * Únicamente se permite hablar con el propio sitio y con el proyecto de Supabase configurado.
 */
function securityHeaders(): Plugin {
  let supabase = ''
  return {
    name: 'security-headers',
    apply: 'build',
    configResolved(cfg) {
      const url = loadEnv(cfg.mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
      try { supabase = new URL(url).origin } catch { supabase = '' }
    },
    transformIndexHtml(html) {
      const ws = supabase.replace(/^http/, 'ws')
      const csp = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        `img-src 'self' data: blob: ${supabase}`,
        "font-src 'self' data:",
        `connect-src 'self' ${supabase} ${ws}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-src 'none'",
        'upgrade-insecure-requests',
      ].join('; ')
      const tags = `<meta http-equiv="Content-Security-Policy" content="${csp}" />\n    <meta name="referrer" content="strict-origin-when-cross-origin" />`
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${tags}`)
    },
  }
}

export default defineConfig({
  // Ruta base del despliegue: '/' en local, '/<repo>/' en GitHub Pages (ver workflow).
  base: process.env.BASE_PATH || '/',
  plugins: [react(), tailwindcss(), securityHeaders()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: { port: 5173 },
  build: { sourcemap: false },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    env: {
      VITE_SUPABASE_URL: 'https://test-project.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test_key_for_unit_tests',
    },
  },
})
