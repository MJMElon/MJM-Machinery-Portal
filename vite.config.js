import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'

const WORKER_PAGE = 'worker/index.html'
const SW_TEMPLATE = 'worker/sw-template.js'

/**
 * Writes worker/sw.js (from worker/sw-template.js) with the files of the Worker
 * CMMS page only: its own page, the JS/CSS it loads (now or later), and the
 * icons in public/. Its scope is worker/, so the office pages stay without a
 * service worker.
 */
function workerOffline() {
  return {
    name: 'worker-cmms-offline',
    apply: 'build',
    enforce: 'post', // after the HTML pages are written
    generateBundle(_options, bundle) {
      const entry = Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry && (c.facadeModuleId || '').replace(/\\/g, '/').endsWith('/' + WORKER_PAGE))
      if (!entry) return this.warn('Worker CMMS page not found: worker/sw.js was not written')
      const files = new Set([WORKER_PAGE])
      const walk = (name) => {
        if (files.has(name)) return
        files.add(name)
        const c = bundle[name]
        if (!c || c.type !== 'chunk') return
        ;[...(c.viteMetadata?.importedCss || []), ...(c.viteMetadata?.importedAssets || [])].forEach((f) => files.add(f))
        ;[...c.imports, ...c.dynamicImports].forEach(walk)
      }
      walk(entry.fileName)
      readdirSync('public').filter((f) => /\.(png|svg)$/.test(f)).forEach((f) => files.add(f))
      const assets = [...files].filter((f) => !f.endsWith('.map')).sort()
      const template = readFileSync(SW_TEMPLATE, 'utf8')
      const build = createHash('sha256').update(assets.join('\n')).update(template).digest('hex').slice(0, 12)
      const source = template.replace("'__BUILD__'", JSON.stringify(build)).replace('__ASSETS__', JSON.stringify(assets))
      this.emitFile({ type: 'asset', fileName: 'worker/sw.js', source })
    }
  }
}

// `base` is "/" locally, but "/<repo>/" on GitHub Pages — the deploy workflow
// sets VITE_BASE to the repo name (same pattern as MachTrek).
// No service worker for the office pages on purpose: the portal is an online
// admin tool, and photo data must always come fresh from Supabase. Only Worker
// CMMS (worker/, the phone screens) has one, for sites with no signal.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  // Build stamp: module windows load the app with ?v=<stamp>, so a new deploy
  // is never served from the browser's cached copy of index.html.
  define: { __BUILD__: JSON.stringify(String(Date.now()).slice(-8)) },
  plugins: [react(), workerOffline()],
  server: { host: true },
  build: {
    // Two pages: the office portal, and Worker CMMS (phone screens) at worker/
    rollupOptions: { input: { main: 'index.html', worker: WORKER_PAGE } }
  }
})
