// Garder le traitement en Europe. Supabase lance une fonction dans la région la plus proche de l'appelant (Paris, Irlande… pour un
// utilisateur français). Pour une page ouverte dans le navigateur (retour d'autorisation Google ou Garmin) qui aurait démarré HORS
// d'Europe (utilisateur en voyage, par exemple), on renvoie le navigateur sur la même adresse avec ?forceFunctionRegion=eu-west-1
// (Irlande, où est la base). Rien n'est lu ni traité avant ce renvoi.
export const EU_REGION = 'eu-west-1'

/** Adresse publique de la fonction : à l'intérieur, `req.url` est une adresse interne (http, sans /functions/v1). */
export function publicUrl(req: Request, supabaseUrl: string): URL {
  const inner = new URL(req.url)
  const path = inner.pathname.startsWith('/functions/v1/') ? inner.pathname : `/functions/v1${inner.pathname}`
  return new URL(`${supabaseUrl.replace(/\/$/, '')}${path}${inner.search}`)
}

export function toEurope(req: Request, region = Deno.env.get('SB_REGION') ?? '', supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''): Response | null {
  if (req.method !== 'GET' || !region || region.startsWith('eu-') || !supabaseUrl) return null
  const url = publicUrl(req, supabaseUrl)
  if (url.searchParams.has('forceFunctionRegion')) return null // déjà renvoyé une fois : jamais de boucle
  url.searchParams.set('forceFunctionRegion', EU_REGION)
  return new Response(null, { status: 307, headers: { location: url.toString() } })
}
