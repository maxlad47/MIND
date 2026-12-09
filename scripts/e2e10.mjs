// E2E diète « selon ma dépense » (maintien) : interrupteur dans Objectifs, bonus dans le journal, cas sans kcal Garmin (diagnostic).
// Lancer : BASE=http://localhost:5180 node scripts/e2e10.mjs
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
const base = process.env.BASE ?? 'http://localhost:5180'
const SHOTS = process.env.SHOTS ?? '/tmp/shots'
mkdirSync(SHOTS, { recursive: true })
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark', isMobile: true, hasTouch: true })
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
let failed = 0
const ok = (c, m) => { if (!c) failed++; console.log((c ? 'OK   ' : 'FAIL ') + m) }
const iso = (d) => d.toISOString().slice(0, 10)
const day = (n) => { const d = new Date(); d.setHours(12); d.setDate(d.getDate() + n); return iso(d) }

await page.goto(base); await page.waitForTimeout(600)
await page.getByPlaceholder('Email').fill('camille@demo.mind'); await page.getByPlaceholder('Mot de passe').fill('mind1234')
await page.getByRole('button', { name: 'Se connecter' }).click(); await page.waitForTimeout(900)

// données de montre : 14 jours à ~900 kcal actives, aujourd'hui 1 900 (padel) ; diète en maintien
const seed = (todayActive, withKcal) => page.evaluate(({ days, todayActive, withKcal }) => {
  const d = JSON.parse(localStorage.getItem('mind.db.v2'))
  const me = d.sessionUserId
  d.health = d.health.filter((h) => h.clientId !== me)
  days.forEach((date, i) => d.health.push({ id: `${me}-${date}`, clientId: me, date, steps: i === days.length - 1 ? 20000 : 7000 + (i % 3) * 1500,
    ...(withKcal ? { kcalActive: i === days.length - 1 ? todayActive : 800 + (i % 4) * 100 } : {}), ...(i === days.length - 1 ? { sportKcal: 650, sports: ['autre'] } : {}) }))
  d.modules = d.modules.filter((m) => m.clientId !== me); d.modules.push({ id: me, clientId: me, nutrition: true })
  d.nutritionSettings = d.nutritionSettings.filter((s) => s.clientId !== me)
  d.garminLinks = d.garminLinks.filter((l) => l.clientId !== me)
  if (!withKcal) d.garminLinks.push({ id: me, clientId: me, allowed: true, state: 'liee', kcalProbe: 'résumé du jour : HTTP 404 | activités : kcal sur 0/3 ; champs : activityId, activityName, startTimeLocal' })
  localStorage.setItem('mind.db.v2', JSON.stringify(d))
}, { days: Array.from({ length: 15 }, (_, i) => day(i - 14)), todayActive, withKcal })

await seed(1900, true)
await page.goto(base + '/#/diete?onglet=objectifs'); await page.waitForTimeout(800); await page.reload(); await page.waitForTimeout(900)
const toggle = page.getByRole('switch', { name: 'Calories selon ma dépense' })
ok(await toggle.count() === 1, 'interrupteur « Selon ma dépense » visible en maintien')
await toggle.scrollIntoViewIfNeeded(); await toggle.click(); await page.waitForTimeout(500)
ok(await page.getByText(/kcal d'activité/).count() === 1, 'objectifs : base et bonus du jour affichés')
ok(await page.getByRole('switch', { name: 'Varier les calories selon les jours' }).count() === 0, 'entraînement / repos masqué')
await page.getByText('Calories', { exact: true }).scrollIntoViewIfNeeded(); await shot('100-objectifs-selon-depense')

await page.getByText('Journal', { exact: true }).first().click(); await page.waitForTimeout(700)
const note = page.getByText(/journée plus active que d'habitude/)
ok(await note.count() === 1, 'journal : bonus affiché sous l\'objectif')
ok(await page.getByText(/Selon ta dépense ·/).count() === 1, 'journal : objectif « Selon ta dépense »')
await shot('101-journal-bonus')

// sèche : le mode disparaît
await page.getByText('Objectifs', { exact: true }).first().click(); await page.waitForTimeout(700)
await page.getByText('Sèche', { exact: true }).first().click(); await page.waitForTimeout(400)
ok(await page.getByRole('switch', { name: 'Calories selon ma dépense' }).count() === 0, 'sèche : pas de mode « selon ma dépense »')
ok(await page.getByRole('switch', { name: 'Varier les calories selon les jours' }).count() === 1, 'sèche : entraînement / repos revient')

// sans kcal Garmin : estimation par les pas + diagnostic
await seed(0, false)
await page.reload(); await page.waitForTimeout(900)
await page.getByText('Maintien', { exact: true }).first().click(); await page.waitForTimeout(300)
await page.getByRole('switch', { name: 'Calories selon ma dépense' }).click(); await page.waitForTimeout(400)
const sum = page.getByText(/Calories de la montre non reçues/)
ok(await sum.count() === 1, 'sans kcal de la montre : estimation pas + sports, détails techniques')
await sum.click(); await page.waitForTimeout(200)
ok(await page.getByText(/HTTP 404/).count() === 1, 'diagnostic Garmin visible')
await sum.scrollIntoViewIfNeeded(); await shot('102-sans-kcal-diagnostic')

ok(errors.length === 0, `aucune erreur console${errors.length ? ' : ' + errors.join(' | ') : ''}`)
await browser.close()
console.log(failed ? `${failed} échec(s)` : 'Tout est vert')
process.exit(failed ? 1 : 0)
