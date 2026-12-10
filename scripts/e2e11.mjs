// E2E « Mes données » (Profil) : exporter ses données en JSON, supprimer son compte (client), pas de suppression pour le coach.
// Lancer : BASE=http://localhost:5180 node scripts/e2e11.mjs
import { chromium } from 'playwright-core'
import { mkdirSync, readFileSync } from 'node:fs'
const base = process.env.BASE ?? 'http://localhost:5180'
const SHOTS = process.env.SHOTS ?? '/tmp/shots'
mkdirSync(SHOTS, { recursive: true })
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark', acceptDownloads: true })
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
await page.addInitScript(() => { Object.defineProperty(navigator, 'canShare', { value: undefined }) }) // force le téléchargement (pas de feuille de partage)
const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
let failed = 0
const ok = (c, m) => { if (!c) failed++; console.log((c ? 'OK   ' : 'FAIL ') + m) }
const login = async (email) => {
  await page.getByPlaceholder('Email').fill(email); await page.getByPlaceholder('Mot de passe').fill('mind1234')
  await page.getByRole('button', { name: 'Se connecter' }).click(); await page.waitForTimeout(900)
}

await page.goto(base); await page.waitForTimeout(600)
await login('camille@demo.mind')
await page.goto(base + '/#/app/profile'); await page.waitForTimeout(900)
await page.getByText('Exporter mes données').scrollIntoViewIfNeeded()
await shot('mes-donnees')

const [dl] = await Promise.all([page.waitForEvent('download'), page.getByText('Exporter mes données').click()])
const data = JSON.parse(readFileSync(await dl.path(), 'utf8'))
ok(/^mind-mes-donnees-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), 'fichier ' + dl.suggestedFilename())
ok(data.profile?.email === 'camille@demo.mind', 'export : profil de Camille')
ok(Array.isArray(data.programs) && data.programs.length > 0, 'export : programmes présents')
ok(!JSON.stringify(data).includes('"pass"'), 'export : aucun mot de passe')

await page.getByText('Supprimer mon compte').click(); await page.waitForTimeout(500)
await shot('supprimer-compte')
await page.getByRole('button', { name: 'Supprimer définitivement' }).click(); await page.waitForTimeout(1200)
ok(await page.getByPlaceholder('Email').isVisible(), 'retour à l\'écran de connexion')
await login('camille@demo.mind')
ok(await page.getByPlaceholder('Email').isVisible(), 'Camille ne peut plus se connecter')

await page.getByPlaceholder('Email').fill(''); await login('coach@mind.app')
await page.goto(base + '/#/coach/profile'); await page.waitForTimeout(900)
ok(await page.getByText('Exporter mes données').count() === 1, 'coach : export disponible')
ok(await page.getByText('Supprimer mon compte').count() === 0, 'coach : pas de suppression de son propre compte')
const coachHasCamille = await page.evaluate(() => JSON.parse(localStorage.getItem('mind.db.v2')).profiles.some((p) => p.email === 'camille@demo.mind'))
ok(!coachHasCamille, 'Camille a disparu de la liste du coach')

ok(errors.length === 0, 'aucune erreur console' + (errors.length ? ' : ' + errors.join(' | ') : ''))
await browser.close()
console.log(failed ? `${failed} échec(s)` : 'Tout est OK')
process.exit(failed ? 1 : 0)
