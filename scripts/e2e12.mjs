// E2E accord RGPD : un nouveau compte doit accepter avant d'utiliser MIND ; les comptes de démo l'ont déjà ; « Je refuse » propose déconnexion ou suppression.
// Lancer : BASE=http://localhost:5180 node scripts/e2e12.mjs
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
const base = process.env.BASE ?? 'http://localhost:5180'
const SHOTS = process.env.SHOTS ?? '/tmp/shots'
mkdirSync(SHOTS, { recursive: true })
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark' })
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()) })
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }) }
let failed = 0
const ok = (c, m) => { if (!c) failed++; console.log((c ? 'OK   ' : 'FAIL ') + m) }
const title = () => page.getByText('Tes données, avant de commencer')

await page.goto(base); await page.waitForTimeout(600)
// compte de démo : pas d'écran d'accord
await page.getByPlaceholder('Email').fill('camille@demo.mind'); await page.getByPlaceholder('Mot de passe').fill('mind1234')
await page.getByRole('button', { name: 'Se connecter' }).click(); await page.waitForTimeout(900)
ok(await title().count() === 0, 'démo : pas d\'écran d\'accord')
await page.goto(base + '/#/app/profile'); await page.waitForTimeout(800)
ok(await page.getByText('Politique de confidentialité').count() === 1, 'profil : lien vers la politique')
await page.getByText('Se déconnecter').click(); await page.waitForTimeout(800)

// nouveau compte
await page.getByText('Créer un compte').click(); await page.waitForTimeout(300)
ok(await page.getByRole('link', { name: 'confidentialité' }).count() === 1, 'inscription : lien vers la politique')
await page.getByPlaceholder('Prénom').fill('Paul')
await page.getByPlaceholder('Email').fill('paul@test.fr'); await page.getByPlaceholder('Mot de passe').fill('secret123')
await page.getByRole('button', { name: 'Créer mon compte' }).click(); await page.waitForTimeout(900)
ok(await title().isVisible(), 'nouveau compte : écran d\'accord')
await shot('accord')
ok(await page.getByRole('button', { name: 'Continuer' }).isDisabled(), 'Continuer bloqué tant que la case n\'est pas cochée')
const href = await page.getByRole('link', { name: 'politique de confidentialité' }).getAttribute('href')
ok((await (await fetch(new URL(href, base))).text()).includes('explicit consent'), 'le lien ouvre la vraie politique')

await page.getByRole('button', { name: 'Je refuse' }).click(); await page.waitForTimeout(500)
ok(await page.getByRole('button', { name: 'Me déconnecter' }).isVisible(), 'refus : déconnexion proposée')
await page.getByRole('button', { name: 'Me déconnecter' }).click(); await page.waitForTimeout(800)
ok(await page.getByPlaceholder('Email').isVisible(), 'refus : déconnecté')

await page.getByPlaceholder('Email').fill('paul@test.fr'); await page.getByPlaceholder('Mot de passe').fill('secret123')
await page.getByRole('button', { name: 'Se connecter' }).click(); await page.waitForTimeout(900)
ok(await title().isVisible(), 'reconnexion : l\'accord est redemandé')
await page.getByRole('checkbox').click()
await page.getByRole('button', { name: 'Continuer' }).click(); await page.waitForTimeout(900)
ok(await title().count() === 0, 'après accord : l\'app s\'ouvre')
const c = await page.evaluate(() => JSON.parse(localStorage.getItem('mind.db.v2')).consents.find((x) => x.clientId === JSON.parse(localStorage.getItem('mind.db.v2')).sessionUserId))
ok(c && c.version === 1 && /^\d{4}-/.test(c.at), 'accord enregistré avec date et version')

ok(errors.length === 0, 'aucune erreur console' + (errors.length ? ' : ' + errors.join(' | ') : ''))
await browser.close()
console.log(failed ? `${failed} échec(s)` : 'Tout est OK')
process.exit(failed ? 1 : 0)
