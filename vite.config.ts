import { defineConfig } from 'vitest/config'
import { loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'
import { handleAI, type AIRoute } from './shared/ai-core.ts'
import { AI_MAX_BODY } from './shared/ai-guard.ts'

/** Serveur de dev : relaie /api/ai/* vers Claude avec la clé lue côté serveur (.env.local). Jamais exposée au navigateur.
 *  Le serveur écoute sur le réseau (`--host`) : le relais, lui, ne répond qu'à cet ordinateur, sinon tout appareil
 *  du même Wi-Fi pourrait utiliser la clé. Taille limitée comme en production (shared/ai-guard.ts). */
function aiDev(apiKey: string | undefined): Plugin {
  const local = (ip: string | undefined) => !!ip && /^(127\.|::1$|::ffff:127\.)/.test(ip)
  return {
    name: 'mind-ai-dev',
    configureServer(server) {
      server.middlewares.use('/api/ai', (req, res) => {
        const route = (req.url ?? '').replace(/^\//, '').split('?')[0] as AIRoute
        if (req.method !== 'POST' || !['personalize', 'weekly'].includes(route)) { res.statusCode = 404; res.end(); return }
        if (!local(req.socket.remoteAddress)) { res.statusCode = 403; res.end(); return }
        let raw = ''
        let size = 0
        req.on('data', (c: Buffer) => {
          size += c.length
          if (size > AI_MAX_BODY) { res.statusCode = 413; res.end(); req.destroy(); return }
          raw += c
        })
        req.on('end', async () => {
          if (res.writableEnded) return
          let body: unknown = {}
          try { body = JSON.parse(raw || '{}') } catch { /* corps vide */ }
          const out = await handleAI(route, body, apiKey)
          res.statusCode = out.status === 503 ? 200 : out.status // pas de clé en local : réponse neutre, le moteur de règles prend le relais
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(out.json))
        })
      })
    },
  }
}

/** Écrit version.json à chaque build : l'app compare ce fichier (lu sur le serveur) à sa propre version pour proposer la mise à jour. */
function versionFile(version: string, builtAt: string): Plugin {
  return {
    name: 'mind-version',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version, builtAt }) })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // identifiant de la version : le commit publié (GitHub Actions), sinon l'heure du build
  const builtAt = new Date().toISOString()
  const version = process.env.GITHUB_SHA?.slice(0, 12) || builtAt
  return {
    base: './',
    define: { __APP_VERSION__: JSON.stringify(version), __APP_BUILT_AT__: JSON.stringify(builtAt) }, // chemins relatifs : marche sur GitHub Pages (sous-dossier) comme en local
    resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
    server: { host: true, port: 5180 },
    plugins: [
      react(),
      tailwindcss(),
      aiDev(env.ANTHROPIC_API_KEY),
      versionFile(version, builtAt),
      VitePWA({
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        // écrans de démarrage (lus par iOS à l'ajout sur l'écran d'accueil, jamais par l'app) et icône de la fiche Garmin : hors du
        // cache hors ligne, sinon chaque mise en ligne les faisait retélécharger à tout le monde (~2,3 Mo)
        injectManifest: { globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'], globIgnores: ['splash/**', 'icon-300.png'] },
        injectRegister: false, // enregistré à la main dans src/lib/update.ts (pas de rechargement surprise en pleine séance)
        includeAssets: ['apple-touch-icon.png', 'icon.svg'],
        manifest: {
          name: 'MIND',
          short_name: 'MIND',
          description: 'Programmes de musculation et de course à pied',
          lang: 'fr',
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#000000',
          theme_color: '#000000',
          id: 'mind-coaching',
          start_url: './',
          scope: './',
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      }),
    ],
    test: { environment: 'node', include: ['src/**/*.test.ts', 'shared/**/*.test.ts'] },
  }
})
