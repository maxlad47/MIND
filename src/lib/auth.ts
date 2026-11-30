// Connexion / inscription : comptes Supabase en ligne, comptes locaux sinon (démo).
import { skipRest } from './rest'
import * as local from './store'
import { REMOTE } from './supabase'
import { remoteResetPassword, remoteSignIn, remoteSignOut, remoteSignUp, remoteUpdatePassword } from './remote'

type Result = { ok: boolean; error?: string }

export const signIn = async (email: string, password: string): Promise<Result> => (REMOTE ? remoteSignIn(email, password) : local.signIn(email, password))
export const signUp = async (email: string, password: string, firstName: string, inviteCode = ''): Promise<Result> =>
  (REMOTE ? remoteSignUp(email, password, firstName, inviteCode) : local.signUp(email, password, firstName))
export const signOut = async (): Promise<void> => { skipRest(); if (REMOTE) await remoteSignOut(); else local.signOut() }
/** En ligne seulement (en mode local, les comptes de démo n'ont pas d'email). */
export const resetPassword = async (email: string): Promise<Result> => (REMOTE ? remoteResetPassword(email) : { ok: false, error: 'Indisponible en mode local.' })
export const updatePassword = async (password: string): Promise<Result> => (REMOTE ? remoteUpdatePassword(password) : { ok: false, error: 'Indisponible en mode local.' })
