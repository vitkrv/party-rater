// Service keeps the original category ID so existing events retain their votes.
export const defaults = ['food', 'atmosphere', 'enjoyment'] as const
export const eventTypes = ['restaurant', 'cafe', 'sport', 'outdoors', 'culture', 'other'] as const
export type EventType = typeof eventTypes[number]
// Older events may contain zero or several tags.
export const eventTypeOf = (tags: string[]): EventType => eventTypes.find(type => type === tags[0]) ?? 'other'
const suggestions: Record<EventType, string[]> = {
  restaurant: ['meal', 'atmosphere', 'ambience'],
  cafe: ['drinks', 'ambience', 'value'],
  sport: ['gameplay', 'facilities', 'enjoyment'],
  outdoors: ['location', 'activities', 'enjoyment'],
  culture: ['performance', 'venue', 'experience'],
  other: ['overallExperience'],
}
export const suggestedCategories = (type: EventType) => suggestions[type]
export const builtIns = [...new Set([...defaults, ...Object.values(suggestions).flat()])]
export type Details = { name: string; link: string; tags: string[] }
export type EventData = Details & {
  id: string; host: string; members: string[]; active: string[]; blocked: string[];
  phase: 'lobby' | 'voting' | 'revealed' | 'finished'; current: string; assessmentId?: string;
  order: string[]; revealed: string[]; priority: string[]; labels: Record<string, string>;
  ready: string[]; scored: string[]; skipped?: string[]; removedCustomIds?: string[]; deleting?: boolean; createdAt?: { toDate(): Date }; updatedAt?: { toDate(): Date }
}
export type Member = { name: string; done: string[] }
export type Vote = { uid: string; score: number }
export type Note = { uid: string; text: string; createdAt?: { toDate(): Date }; updatedAt?: { toDate(): Date } }

export const average = (scores: number[]) => scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null
export const overall = (categories: Vote[][]) =>
  average(categories.map(v => average(v.map(x => x.score))).filter((v): v is number => v !== null))
export const ratedCategories = (e: EventData) => [...new Set([...e.revealed, ...e.scored])]
  .filter(cid => e.order.includes(cid) && !e.skipped?.includes(cid))
export function eventRating(e: EventData, votes: Record<string, Vote[]>, readable: string[]) {
  const categories = ratedCategories(e)
  if (e.phase !== 'finished' || !categories.every(cid => readable.includes(cid) && Object.hasOwn(votes, cid))) return null
  return overall(categories.map(cid => votes[cid]))
}
export const remainingCategories = (e: EventData) =>
  e.order.filter(id => id !== e.current && !e.revealed.includes(id) &&
    !e.scored.includes(id) && !e.skipped?.includes(id))
export function nextCategory(e: EventData) {
  const remaining = remainingCategories(e)
  return e.priority.find(id => remaining.includes(id)) ?? remaining[0]
}
export const missedCategories = (e: EventData, done: string[]) =>
  (e.phase === 'finished' ? e.order : e.revealed).filter(id => !done.includes(id) && !e.skipped?.includes(id))

export function advanceAssessment(e: EventData) {
  const next = nextCategory(e)
  return {
    phase: next ? 'voting' : 'finished',
    current: next ?? '',
    ready: [],
    priority: next ? e.priority.filter(cid => cid !== next) : [],
  }
}
export const canReveal = (e: EventData) =>
  e.phase === 'voting' && e.active.length > 0 && e.active.every(uid => e.ready.includes(uid))
export const validScore = (score: number) => Number.isInteger(score) && score >= 0 && score <= 10
export const characterCount = (text: string) => Array.from(text).length
export function safeLink(value: string) {
  if (!value.trim()) return ''
  try {
    const url = new URL(value.trim())
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null
  } catch { return null }
}
