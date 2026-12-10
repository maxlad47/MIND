// Poids côté app : clé du raccourci iPhone (créée par le serveur, affichée une seule fois, jamais gardée dans l'app).
import { callFunction } from './garmin'

const base = import.meta.env.VITE_SUPABASE_URL as string | undefined

export const createShortcutKey = () => callFunction('poids', { action: 'create' })
export const revokeShortcutKey = () => callFunction('poids', { action: 'revoke' })
/** Adresse à coller dans le raccourci : la clé y est incluse, il n'y a rien d'autre à régler. */
export const shortcutUrl = (token: string) => `${base ?? ''}/functions/v1/poids?cle=${encodeURIComponent(token)}&forceFunctionRegion=eu-west-1`
