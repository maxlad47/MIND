// Séances à venir au format agenda (.ics), pour les ajouter au calendrier du téléphone. Pur, sans interface.

import type { Session } from './types'
import { addDays } from './utils'

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
const day = (iso: string) => iso.replace(/-/g, '')

/** Séances prévues d'aujourd'hui à `days` jours, en événements d'une journée (un identifiant stable par séance). */
export function sessionsIcs(sessions: Session[], o: { today: string; days?: number; now?: Date; describe?: (s: Session) => string }): { ics: string; count: number } {
  const until = addDays(o.today, o.days ?? 28)
  const list = sessions.filter((s) => s.status === 'prevue' && s.date >= o.today && s.date <= until).sort((a, b) => a.date.localeCompare(b.date))
  const stamp = (o.now ?? new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MIND//Seances//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:MIND']
  for (const s of list) {
    lines.push('BEGIN:VEVENT', `UID:${s.id}@mind`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day(s.date)}`, `DTEND;VALUE=DATE:${day(addDays(s.date, 1))}`,
      `SUMMARY:${esc(`MIND · ${s.title}`)}`, ...(o.describe ? [`DESCRIPTION:${esc(o.describe(s))}`] : []), 'TRANSP:TRANSPARENT', 'END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return { ics: lines.join('\r\n') + '\r\n', count: list.length }
}
