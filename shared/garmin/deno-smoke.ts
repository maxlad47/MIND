// Test de fumée sous Deno (l'environnement des Edge Functions) : lecture .fit/.zip, chiffrement, filtre IA, renvoi en Europe.
// Lancer : npm run test:deno   (= npx deno test --config supabase/functions/deno.json --allow-read shared/garmin/deno-smoke.ts)
import { decryptSecret, encryptSecret } from './crypto.ts'
import { parseFitFile } from './fit.ts'
import { stripWatchData } from './ai-filter.ts'

const ok = (c: unknown, m: string) => { if (!c) throw new Error('Échec : ' + m) }
const zip = Deno.readFileSync(new URL('../../scripts/fixtures/sortie-5km.zip', import.meta.url))
const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)))

Deno.test('lecture .zip sous Deno', async () => {
  const r = await parseFitFile(zip, 'sortie.zip')
  ok(r.km === 5 && r.seconds === 1630 && r.laps?.length === 5 && r.splits?.length === 5 && r.startAt === '2026-11-20T08:30:00', 'lecture FIT')
  ok(r.externalId === 'garmin:12345678901', 'id Garmin lu dans le nom du fichier du zip')
})

Deno.test('chiffrement sous Deno', async () => {
  const c = await encryptSecret('ma-cle-garmin', secret)
  ok(!c.includes('ma-cle-garmin') && (await decryptSecret(c, secret)) === 'ma-cle-garmin', 'AES-GCM')
})

Deno.test('filtre IA', () => {
  ok(!JSON.stringify(stripWatchData({ a: 1, hrSeries: [1], b: { steps: 3, c: 2 } })).includes('hrSeries'), 'filtre')
})

Deno.test('retour d\'autorisation hors d\'Europe : renvoi en Irlande, à la bonne adresse publique, sans boucle', async () => {
  const { toEurope } = await import('../../supabase/functions/_region.ts')
  const S = 'https://projet.supabase.co'
  const inner = 'http://projet.supabase.co/google-health-callback?code=c&state=s' // req.url vu de l'intérieur d'une fonction
  if (toEurope(new Request(inner), 'eu-west-3', S) !== null) throw new Error('Paris ne doit pas être renvoyé')
  const r = toEurope(new Request(inner), 'us-east-1', S)
  if (r?.status !== 307 || r.headers.get('location') !== `${S}/functions/v1/google-health-callback?code=c&state=s&forceFunctionRegion=eu-west-1`) throw new Error(`mauvais renvoi : ${r?.headers.get('location')}`)
  if (toEurope(new Request(inner + '&forceFunctionRegion=eu-west-1'), 'us-east-1', S) !== null) throw new Error('boucle')
})
