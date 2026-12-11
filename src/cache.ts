import type { EventData, Member, Note, Vote } from './domain'
export type SavedEvent = { event: EventData; people?: Record<string, Member>; votes?: Record<string, Vote[]>; comments?: Note[] }
const prefix = 'party-rater:'
function key(uid: string, kind: string) { return prefix + uid + ':' + kind }
export function read<T>(uid: string, kind: string): T | undefined {
  if (localStorage.getItem(key(uid, 'trusted')) !== 'yes') return
  try {
    return JSON.parse(localStorage.getItem(key(uid, kind)) || 'null') ?? undefined
  } catch { return undefined }
}
export function save(uid: string, kind: string, value: unknown) {
  if (!trusted(uid)) return
  try {
    localStorage.setItem(key(uid, kind), JSON.stringify(value, (_k, v) =>
      v && typeof v.seconds === 'number' && typeof v.nanoseconds === 'number'
        ? { cacheDate: v.seconds * 1000 + v.nanoseconds / 1000000 } : v))
  } catch { /* cache is optional */ }
}
export const trusted = (uid: string) => localStorage.getItem(key(uid, 'trusted')) === 'yes'
export function forget(uid: string, kind?: string) {
  if (kind) localStorage.removeItem(key(uid, kind))
  else for (const k of Object.keys(localStorage)) if (k.startsWith(key(uid, ''))) localStorage.removeItem(k)
}
export function setTrusted(uid: string, value: boolean) {
  if (value) localStorage.setItem(key(uid, 'trusted'), 'yes')
  else forget(uid)
}
export function dateOf(value: unknown): Date | undefined {
  if (value && typeof value === 'object') {
    if ('toDate' in value && typeof value.toDate === 'function') return value.toDate()
    if ('cacheDate' in value && typeof value.cacheDate === 'number') return new Date(value.cacheDate)
  }
}

export function savedEventIds(uid: string) {
  const eventPrefix = key(uid, 'event:')
  const scorePrefix = key(uid, 'score:')
  return [...new Set(Object.keys(localStorage).flatMap(k =>
    k.startsWith(eventPrefix) ? [k.slice(eventPrefix.length)] :
    k.startsWith(scorePrefix) ? [k.slice(scorePrefix.length)] : []))]
}

export function forgetEvent(uid: string, id: string) {
  forget(uid, 'event:' + id)
  forget(uid, 'score:' + id)
  const history = read<EventData[]>(uid, 'history')
  if (history) save(uid, 'history', history.filter(item => item.id !== id))
}
