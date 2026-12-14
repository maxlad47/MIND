import { describe, expect, it } from 'vitest'
import { inviteFromSearch, inviteLink } from './invite'

describe("lien d'invitation", () => {
  it('met le code dans l\'adresse et le relit tel quel', () => {
    const url = new URL(inviteLink('K7Q2XM', 'https://exemple.github.io/MIND/'))
    expect(url.pathname).toBe('/MIND/')
    expect(inviteFromSearch(url.search)).toBe('K7Q2XM')
  })
  it('nettoie un code tapé ou recopié à la main', () => {
    expect(inviteFromSearch('?invite=k7q2 xm')).toBe('K7Q2XM')
  })
  it('rien sans paramètre', () => {
    expect(inviteFromSearch('')).toBe('')
    expect(inviteFromSearch('?autre=1')).toBe('')
  })
})
