// Garder le traitement en Irlande (eu-west-1, où est la base). Supabase lance une fonction dans la région la plus proche de l'appelant ;
// pour une page ouverte dans le navigateur (retour d'autorisation Google ou Garmin), on renvoie le navigateur sur la même adresse
// avec ?forceFunctionRegion=eu-west-1 si la fonction a démarré ailleurs. Rien n'est lu ni traité avant ce renvoi.
export const EU_REGION = 'eu-west-1'

export function toEurope(req: Request): Response | null {
  const region = Deno.env.get('SB_REGION') ?? Deno.env.get('DENO_REGION')
  const url = new URL(req.url)
  if (req.method !== 'GET' || !region || region === EU_REGION || url.searchParams.has('forceFunctionRegion')) return null
  url.searchParams.set('forceFunctionRegion', EU_REGION)
  return new Response(null, { status: 307, headers: { location: url.toString() } })
}
