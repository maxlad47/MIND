import { describe, expect, it } from 'vitest'
import { sessionsIcs } from './ics'
import type { Session } from './types'

const s = (id: string, date: string, status: Session['status'] = 'prevue', title = 'Fractionné, 10 × 400 m'): Session => ({ id, weekN: 1, date, sport: 'course', kind: 'vma', title, status, estMinutes: 50 })

describe('séances dans l\'agenda (.ics)', () => {
  it('séances prévues des 4 prochaines semaines, en journées entières, texte échappé', () => {
    const { ics, count } = sessionsIcs([s('a', '2026-12-14'), s('b', '2026-12-20'), s('c', '2026-12-13'), s('d', '2026-12-16', 'faite'), s('e', '2027-01-20')], { today: '2026-12-14', now: new Date('2026-12-14T10:00:00Z'), describe: () => '50 min; facile' })
    expect(count).toBe(2)
    expect(ics).toContain('UID:a@mind')
    expect(ics).toContain('DTSTART;VALUE=DATE:20261214\r\nDTEND;VALUE=DATE:20261215')
    expect(ics).toContain('SUMMARY:MIND · Fractionné\\, 10 × 400 m')
    expect(ics).toContain('DESCRIPTION:50 min\; facile')
    expect(ics).toContain('DTSTAMP:20261214T100000Z')
    expect(ics.startsWith('BEGIN:VCALENDAR')).toBe(true)
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true)
  })
})
