/** Lien d'invitation : l'adresse de l'app avec le code dedans, pour que l'ami n'ait rien à recopier. */
export function inviteLink(code: string, base: string): string {
  return `${base}?invite=${encodeURIComponent(code)}`
}

/** Le code porté par l'adresse (?invite=…), nettoyé comme le champ de saisie ; '' s'il n'y en a pas. */
export function inviteFromSearch(search: string): string {
  return (new URLSearchParams(search).get('invite') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}
