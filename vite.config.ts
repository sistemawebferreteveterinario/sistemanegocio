/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'
import { readFileSync } from 'node:fs'

/** La CLI de Tauri define TAURI_ENV_PLATFORM al compilar el programa de escritorio. */
const desktop = !!process.env.TAURI_ENV_PLATFORM
const version = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version

/**
 * Content-Security-Policy solo en la compilación (en desarrollo Vite inyecta scripts en línea).
 * Únicamente se permite hablar con el propio sitio y con el proyecto de Supabase configurado.
 */
function securityHeaders(): Plugin {
  let supabase = ''
  let web = ''
  return {
    name: 'security-headers',
    apply: 'build',
    configResolved(cfg) {
      const url = loadEnv(cfg.mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL ?? ''
      try { supabase = new URL(url).origin } catch { supabase = '' }
      // App de Android: revisa si hay versión nueva en el sistema web publicado.
      try { web = desktop && process.env.VITE_WEB_URL ? new URL(process.env.VITE_WEB_URL).origin : '' } catch { web = '' }
    },
    transformIndexHtml(html) {
      const ws = supabase.replace(/^http/, 'ws')
      const csp = [
        "default-src 'self'",
        // 'wasm-unsafe-eval': solo permite el lector de códigos incluido (WebAssembly), no eval de JavaScript.
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        `img-src 'self' data: blob: ${supabase}`,
        "font-src 'self' data:",
        // Programa de escritorio: además el canal interno de Tauri (ipc).
        `connect-src 'self' ${supabase} ${ws}${desktop ? ' ipc: http://ipc.localhost' : ''}${web ? ` ${web}` : ''}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-src 'none'",
        // En escritorio no: convertiría http://ipc.localhost en https y cortaría el canal interno.
        ...(desktop ? [] : ['upgrade-insecure-requests']),
      ].join('; ')
      const tags = `<meta http-equiv="Content-Security-Policy" content="${csp}" />\n    <meta name="referrer" content="strict-origin-when-cross-origin" />`
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${tags}`)
    },
  }
}

export default defineConfig({
  // Ruta base del despliegue: '/' en local, '/<repo>/' en GitHub Pages (ver workflow).
  base: desktop ? '/' : process.env.BASE_PATH || '/',
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(version) },
  // Tauri en desarrollo: puerto fijo y sin limpiar la consola.
  clearScreen: false,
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
