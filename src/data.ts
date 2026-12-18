import { initializeApp } from 'firebase/app'
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, type User } from 'firebase/auth'
import {
  arrayUnion, average as firestoreAverage, collection, connectFirestoreEmulator, doc, getAggregateFromServer, getDocFromServer, getDocsFromServer, getFirestore, limit,
  onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch,
  type DocumentSnapshot, type Firestore,
} from 'firebase/firestore'
import { advanceAssessment, average, canReveal, builtIns, eventTypeOf, suggestedCategories, missedCategories, nextCategory, ratedCategories, validScore, type Details, type EventData, type Member, type Note, type Vote } from './domain'
import { resolveTheme, type ThemeId } from './themes'

export const demo = import.meta.env.VITE_USE_EMULATORS === 'true'
const projectId = demo ? 'demo-party-rater' : import.meta.env.VITE_FIREBASE_PROJECT_ID
const apiKey = demo ? 'demo-api-key' : import.meta.env.VITE_FIREBASE_API_KEY
const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || projectId + '.firebaseapp.com'
const app = projectId && apiKey ? initializeApp({
  projectId, apiKey, authDomain,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}) : null
export const auth = app ? getAuth(app) : null
const database = app ? getFirestore(app) : null
if (demo && auth && database) {
  connectAuthEmulator(auth, 'http://localhost:9099')
  connectFirestoreEmulator(database, 'localhost', 8080)
}
// Chrome can block the redirect helper's storage when it is on a different origin.
export const usesPopupLogin = demo || import.meta.env.DEV ||
  window.location.origin !== `https://${authDomain}`

export function login() {
  const provider = new GoogleAuthProvider()
  return usesPopupLogin ? signInWithPopup(auth!, provider) : signInWithRedirect(auth!, provider)
}
const db = () => database as Firestore
const event = (id: string) => doc(db(), 'events', id)
const member = (id: string, uid: string) => doc(event(id), 'people', uid)
const vote = (id: string, cid: string, uid: string) => doc(event(id), 'categories', cid, 'votes', uid)
const note = (id: string, uid: string) => doc(event(id), 'comments', uid)
const invite = (id: string) => doc(event(id), 'private', 'code')
const codeRef = (code: string) => doc(db(), 'inviteCodes', code)
const retired = (id: string) => doc(db(), 'deletedEvents', id)
const profile = (uid: string) => doc(db(), 'friendProfiles', uid)
const pairId = (first: string, second: string) => [first, second].sort().join('~')
const friendship = (id: string) => doc(db(), 'friendships', id)
const currentInvite = (id: string, uid: string) => doc(event(id), 'invitations', uid)
const attemptRef = (id: string) => doc(db(), 'invitationAttempts', id)
const noop = () => {}
const preferences = (uid: string) => doc(db(), 'preferences', uid)

export type Preferences = { theme: ThemeId; displayName?: string }

export function watchPreferences(uid: string, onChange: (settings: Preferences, confirmed: boolean) => void) {
  return onSnapshot(preferences(uid), { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
      const data = snapshot.data()
      onChange({ theme: resolveTheme(data?.theme), displayName: data?.displayName }, !snapshot.metadata.hasPendingWrites)
    }
  }, noop)
}

export function saveTheme(uid: string, theme: ThemeId) {
  return setDoc(preferences(uid), { theme }, { merge: true })
}

export async function saveDisplayName(uid: string, displayName: string) {
  const batch = writeBatch(db())
  batch.set(preferences(uid), { displayName }, { merge: true })
  batch.set(profile(uid), { name: displayName })
  await batch.commit()
  try {
    const events = await getDocsFromServer(query(collection(db(), 'events'), where('members', 'array-contains', uid)))
    const active = events.docs.filter(snap => !snap.data().deleting)
    let complete = true
    for (let offset = 0; offset < active.length; offset += 10) {
      const results = await Promise.allSettled(active.slice(offset, offset + 10).map(async snap => {
        try { await updateDoc(member(snap.id, uid), { name: displayName }) }
        catch (error) { if (await validateCachedAccess(snap.id) !== false) throw error }
      }))
      if (results.some(result => result.status === 'rejected')) complete = false
    }
    return complete
  } catch { return false }
}
export const shortCode = /^[A-Za-z0-9]{6}$/
function randomCode() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let code = ''
  while (code.length < 6) {
    for (const value of crypto.getRandomValues(new Uint8Array(8))) {
      if (value < 248) code += alphabet[value % alphabet.length]
      if (code.length === 6) break
    }
  }
  return code
}
const asEvent = (s: DocumentSnapshot) => ({ ...s.data(), id: s.id }) as EventData
async function person(u: User) {
  const snap = await getDocFromServer(preferences(u.uid))
  const name = (snap.data()?.displayName || u.displayName || '').trim().slice(0, 100).trim()
  return { name: name || 'Google', done: [], last: '' }
}

export async function createEvent(u: User, details: Details) {
  const hostRecord = await person(u)
  const ref = doc(collection(db(), 'events'))
  const batch = writeBatch(db())
  batch.set(ref, {
    ...details, host: u.uid, phase: 'lobby', current: '', order: suggestedCategories(eventTypeOf(details.tags)), revealed: [], priority: [],
    labels: {}, members: [u.uid], active: [u.uid], blocked: [], ready: [], scored: [],
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  })
  batch.set(member(ref.id, u.uid), hostRecord)
  batch.set(profile(u.uid), { name: hostRecord.name })
  await batch.commit()
  return ref.id
}

async function admit(id: string, host: string, code: string, u: User, selectedAttempt = '') {
  const existing = await getDocFromServer(event(id)).catch(error => {
    if (error.code !== 'permission-denied') throw error
    return null
  })
  if (existing?.exists()) { if (asEvent(existing).phase === 'lobby') await changeEvent(id, u, 'activate'); return }
  const guest = await person(u)
  const pair = pairId(host, u.uid)
  try {
    await runTransaction(db(), async tx => {
      const edge = await tx.get(friendship(pair))
      const pending = await tx.get(currentInvite(id, u.uid))
      const candidate = pending.exists() ? await tx.get(attemptRef(pending.data().attempt)) : null
      const attempt = candidate?.data() as Omit<Invitation, 'id'> | undefined
      const valid = attempt?.status === 'pending' && edge.data()?.active && attempt.version === edge.data()?.version
      const accepted = valid ? candidate!.id : ''
      if (selectedAttempt && selectedAttempt !== accepted) throw new Error('invitation')
      tx.set(doc(event(id), 'proofs', u.uid), { code, attempt: accepted })
      tx.update(event(id), { members: arrayUnion(u.uid) })
      tx.set(member(id, u.uid), guest)
      tx.set(profile(u.uid), { name: guest.name })
      if (!edge.data()?.active) {
        tx.set(friendship(pair), { users: pair.split('~'), active: true, version: edge.data()?.version ?? 1, eventId: id })
      }
      if (accepted) tx.update(attemptRef(accepted), { status: 'accepted', resolvedAt: serverTimestamp() })
    })
  } catch (error) {
    // A second tab may have admitted the same account first.
    if (!(await getDocFromServer(event(id)).catch(() => null))?.exists()) throw error
  }
  const joined = await getDocFromServer(event(id))
  if (joined.exists() && asEvent(joined).phase === 'lobby') await changeEvent(id, u, 'activate')
}

export async function getLinkInvitation(code: string) {
  if (!shortCode.test(code)) return null
  const entry = (await getDocFromServer(codeRef(code))).data()
  if (!entry || (await getDocFromServer(retired(entry.eventId))).exists()) return null
  return entry as { eventId: string; host: string; title?: string; hostName?: string }
}

export async function joinEvent(code: string, u: User) {
  const entry = await getLinkInvitation(code)
  if (!entry) throw new Error('invitation')
  await admit(entry.eventId, entry.host, code, u)
  return entry.eventId as string
}

export async function validateCachedAccess(id: string) {
  try {
    const snap = await getDocFromServer(event(id))
    return snap.exists() && !snap.data().deleting
  }
  catch (error) { return (error as { code?: string }).code === 'permission-denied' ? false : undefined }
}

export async function deleteEvent(id: string, user: User) {
  const ref = event(id)
  const e = await runTransaction(db(), async tx => {
    const current = asEvent(await tx.get(ref))
    if (current.host !== user.uid) throw new Error('host')
    const marker = await tx.get(retired(id))
    const link = await tx.get(invite(id))
    if (!current.deleting) tx.update(ref, { deleting: true })
    if (!marker.exists()) tx.set(retired(id), { deletedAt: serverTimestamp() })
    if (link.exists()) tx.set(codeRef(link.data().code), { eventId: id, host: current.host })
    return current
  })
  // The roster includes everyone who joined, including participants the host removed.
  const participants = new Set([...e.members, ...e.blocked])
  const categories = new Set([...e.order, ...builtIns, ...(e.removedCustomIds ?? [])])
  const pointers = await getDocsFromServer(collection(ref, 'invitations'))
  const children = [invite(id), doc(ref, 'private', 'invite'), ...pointers.docs.map(item => item.ref)]
  for (const uid of participants) {
    children.push(member(id, uid), note(id, uid), doc(ref, 'proofs', uid))
    for (const cid of categories) children.push(vote(id, cid, uid))
  }
  // Keep the parent until its children are gone. Retrying a partial cleanup is safe.
  for (let offset = 0; offset < children.length; offset += 150) {
    const batch = writeBatch(db())
    children.slice(offset, offset + 150).forEach(child => batch.delete(child))
    await batch.commit()
  }
  const final = writeBatch(db())
  final.delete(ref)
  await final.commit()
}

export async function fetchEventRating(e: EventData, uid: string) {
  if (e.phase !== 'finished' || e.deleting) return null
  const categories = ratedCategories(e)
  if (!categories.length) return null
  const done = (await getDocFromServer(member(e.id, uid))).data()?.done as string[] | undefined
  if (!done || !categories.every(cid => done.includes(cid))) return null
  const results = await Promise.all(categories.map(cid => getAggregateFromServer(
    collection(event(e.id), 'categories', cid, 'votes'), { score: firestoreAverage('score') },
  )))
  return average(results.map(result => result.data().score).filter((score): score is number => score !== null))
}

export async function copyInvite(id: string, host: User) {
  const { name } = await person(host)
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = await runTransaction(db(), async tx => {
      const existing = await tx.get(invite(id))
      const candidate = existing.exists() ? existing.data().code as string : randomCode()
      const codeEntry = await tx.get(codeRef(candidate))
      if (!existing.exists() && codeEntry.exists()) return null
      const details = (await tx.get(event(id))).data()
      const hostRecord = (await tx.get(member(id, host.uid))).data()
      if (!details || !hostRecord) throw new Error('invitation')
      if (!existing.exists()) tx.set(invite(id), { code: candidate })
      tx.set(codeRef(candidate), { eventId: id, host: host.uid, title: details.name, hostName: hostRecord.name })
      tx.set(profile(host.uid), { name })
      return candidate
    })
    if (code) return location.origin + '/join/' + code
  }
  throw new Error('invitation code collision')
}

export type Friendship = { id: string; users: string[]; version: number; active: boolean }
export type Invitation = {
  id: string; eventId: string; host: string; recipient: string; pair: string; version: number;
  title: string; hostName: string; status: 'pending' | 'accepted' | 'declined';
  createdAt: { toMillis: () => number } | null
}
export function watchFriends(uid: string, update: (friends: Friendship[]) => void, error: () => void) {
  return onSnapshot(query(collection(db(), 'friendships'), where('users', 'array-contains', uid)), snapshot => {
    update(snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as Friendship))
  }, error)
}
export function watchFriendName(uid: string, update: (name: string) => void, error: () => void) {
  return onSnapshot(profile(uid), snapshot => update(snapshot.data()?.name ?? ''), error)
}
export function watchDeleted(id: string, update: (deleted: boolean) => void, error: () => void) {
  return onSnapshot(retired(id), snapshot => update(snapshot.exists()), error)
}
export function watchInvitations(uid: string, update: (attempts: Invitation[]) => void, error: () => void, eventId?: string) {
  const source = collection(db(), 'invitationAttempts')
  const requests = eventId
    ? query(source, where('host', '==', uid), where('eventId', '==', eventId))
    : query(source, where('recipient', '==', uid))
  return onSnapshot(requests, snapshot => {
    update(snapshot.docs.map(item => ({ ...item.data(), id: item.id }) as Invitation)
      .sort((a, b) => (b.createdAt?.toMillis() ?? Infinity) - (a.createdAt?.toMillis() ?? Infinity)))
  }, error)
}
export function removeFriend(friend: Friendship) {
  return runTransaction(db(), async tx => {
    const ref = friendship(friend.id)
    const snapshot = await tx.get(ref)
    const current = snapshot.data()
    if (current?.active && current.version === friend.version) {
      tx.update(ref, { active: false, version: current.version + 1 })
    }
  })
}
export function sendInvitation(id: string, host: string, recipient: string) {
  const pair = pairId(host, recipient)
  const pointer = currentInvite(id, recipient)
  const attempt = doc(collection(db(), 'invitationAttempts'))
  return runTransaction(db(), async tx => {
    const edge = (await tx.get(friendship(pair))).data()
    const e = (await tx.get(event(id))).data()
    const prior = (await tx.get(pointer)).data()
    const previous = prior ? (await tx.get(attemptRef(prior.attempt))).data() : undefined
    const hostRecord = (await tx.get(member(id, host))).data()
    if (!edge?.active || !e || !hostRecord) throw new Error('invitation')
    if (previous?.status === 'pending' && previous.version === edge.version) return
    tx.set(attempt, {
      eventId: id, host, recipient, pair, version: edge.version, title: e.name, hostName: hostRecord.name,
      status: 'pending', createdAt: serverTimestamp(),
    })
    tx.set(pointer, { attempt: attempt.id })
  })
}
export function declineInvitation(attempt: Invitation) {
  return updateDoc(attemptRef(attempt.id), { status: 'declined', resolvedAt: serverTimestamp() })
}
export function acceptInvitation(attempt: Invitation, u: User) {
  return admit(attempt.eventId, attempt.host, '', u, attempt.id)
}

type Action = 'pause' | 'start' | 'reveal' | 'advance' | 'activate' | 'leave' | 'remove' | 'restore' | 'category' | 'details' | 'skipCategory' | 'removeCategory'
function without(list: string[], value: string) { return list.filter(v => v !== value) }
export async function changeEvent(id: string, u: User, action: Action, options: {
  target?: string; label?: string; details?: Details; category?: string
} = {}) {
  const ref = event(id)
  await runTransaction(db(), async tx => {
    const snap = await tx.get(ref)
    if (!snap.exists()) throw new Error('missing')
    const e = asEvent(snap)
    const target = options.target || u.uid
    let changed: Record<string, unknown>
    switch (action) {
      case 'details':
        changed = { ...options.details }
        if (e.phase === 'lobby' && options.details && eventTypeOf(e.tags) !== eventTypeOf(options.details.tags) &&
          JSON.stringify(e.order) === JSON.stringify(suggestedCategories(eventTypeOf(e.tags)))) {
          changed.order = suggestedCategories(eventTypeOf(options.details.tags))
        }
        break
      case 'pause':
        if (e.phase !== 'voting' || e.current !== options.category || target === e.host ||
          !e.active.includes(target) || e.ready.includes(target)) throw new Error('stale')
        changed = { active: without(e.active, target) }
        break
      case 'start': {
        const current = nextCategory(e)
        if (!current || (e.phase !== 'lobby' && e.phase !== 'finished')) throw new Error('stale')
        changed = { phase: 'voting', current, ready: [] }
        if (e.phase === 'finished') Object.assign(changed, { active: e.members, assessmentId: current })
        break
      }
      case 'reveal':
        if (e.current !== options.category || !canReveal(e)) throw new Error('stale')
        changed = { phase: 'revealed', revealed: [...e.revealed, e.current] }
        break
      case 'advance': {
        if (e.phase !== 'revealed' || e.current !== options.category) throw new Error('stale')
        changed = advanceAssessment(e)
        break
      }
      case 'skipCategory': {
        const cid = options.category
        if (!cid || e.current !== cid || (e.phase !== 'voting' && e.phase !== 'revealed')) throw new Error('stale')
        const edited = { ...e, skipped: [...(e.skipped ?? []), cid], revealed: without(e.revealed, cid) }
        changed = { skipped: edited.skipped, revealed: edited.revealed, ...advanceAssessment(edited) }
        break
      }
      case 'removeCategory': {
        const cid = options.category
        if (!cid || !e.order.includes(cid) ||
          (e.phase !== 'lobby' && e.phase !== 'finished' && !e.revealed.includes(cid) && !e.skipped?.includes(cid))) throw new Error('category')
        const edited = { ...e, order: without(e.order, cid), revealed: without(e.revealed, cid), scored: without(e.scored, cid) }
        changed = { order: edited.order, revealed: edited.revealed, scored: edited.scored }
        if (Object.hasOwn(e.labels, cid)) {
          const labels = { ...e.labels }
          delete labels[cid]
          changed.labels = labels
          if (e.phase !== 'lobby') changed.removedCustomIds = [...(e.removedCustomIds ?? []), cid]
        }
        if (e.skipped?.includes(cid)) changed.skipped = without(e.skipped, cid)
        if (e.current === cid) Object.assign(changed, advanceAssessment(edited))
        break
      }
      case 'activate': {
        const m = (await tx.get(member(id, u.uid))).data() as Member
        if (e.phase === 'finished' || e.active.includes(u.uid) || missedCategories(e, m.done).length) return
        changed = { active: [...e.active, u.uid] }
        if (e.phase === 'voting' && m.done.includes(e.current)) changed.ready = [...new Set([...e.ready, u.uid])]
        break
      }
      case 'leave':
        changed = { active: without(e.active, u.uid), ready: without(e.ready, u.uid) }
        break
      case 'remove':
        changed = { members: without(e.members, target), active: without(e.active, target),
          ready: without(e.ready, target), blocked: [...new Set([...e.blocked, target])] }
        break
      case 'restore':
        changed = { blocked: without(e.blocked, target) }
        if (e.members.length < 20) changed.members = [...e.members, target]
        else throw new Error('capacity')
        break
      case 'category': {
        if (Object.keys(e.labels).length >= 10) throw new Error('capacity')
        const cid = crypto.randomUUID()
        changed = { order: [...e.order, cid], labels: { ...e.labels, [cid]: options.label },
          priority: e.phase === 'voting' || e.phase === 'revealed'
            ? [...e.priority, cid] : e.priority }
        break
      }
    }
    tx.update(ref, { ...changed, ...(action === 'activate' || action === 'leave' ? {} : { updatedAt: serverTimestamp() }) })
  })
}

export async function saveVote(id: string, cid: string, u: User, score: number) {
  if (!validScore(score)) throw new Error('score')
  const ref = event(id)
  for (let attempt = 0; attempt < 3; attempt++) {
    const [eSnap, mSnap] = await Promise.all([getDocFromServer(ref), getDocFromServer(member(id, u.uid))])
    const e = asEvent(eSnap)
    const m = mSnap.data() as Member
    const current = e.phase === 'voting' && e.current === cid && e.active.includes(u.uid)
    if (!e.order.includes(cid) || e.skipped?.includes(cid) ||
      (!current && !e.revealed.includes(cid) && e.phase !== 'finished')) throw new Error('stale')
    const batch = writeBatch(db())
    batch.set(vote(id, cid, u.uid), { score })
    if (!m.done.includes(cid)) batch.update(mSnap.ref, { done: arrayUnion(cid), last: cid })
    if (current && !e.ready.includes(u.uid)) batch.update(ref, { ready: arrayUnion(u.uid) })
    if (e.phase === 'finished' && !e.revealed.includes(cid) && !e.scored.includes(cid)) {
      batch.update(ref, { scored: arrayUnion(cid) })
    }
    try { await batch.commit(); return }
    catch (error) {
      // A tab or another participant can commit between the read and this write.
      if (attempt === 2 || (error as { code?: string }).code !== 'permission-denied') throw error
    }
  }
}

export async function saveComment(id: string, uid: string, text: string) {
  const ref = note(id, uid)
  await runTransaction(db(), async tx => {
    const snap = await tx.get(ref)
    if (snap.exists()) {
      if (snap.data().text !== text) tx.update(ref, { text, updatedAt: serverTimestamp() })
    }
    else tx.set(ref, { text, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
  })
}

export async function removeComment(id: string, uid: string) {
  await runTransaction(db(), async tx => {
    tx.delete(note(id, uid))
  })
}

export function watchHistory(uid: string, size: number, callback: (events: EventData[], more: boolean) => void, fail: (e: Error) => void) {
  const q = query(collection(db(), 'events'), where('members', 'array-contains', uid),
    orderBy('updatedAt', 'desc'), limit(size + 1))
  return onSnapshot(q, { includeMetadataChanges: true }, s => {
    if (!s.metadata.fromCache && !s.metadata.hasPendingWrites) callback(s.docs.slice(0, size).map(asEvent), s.size > size)
  }, fail)
}
export const watchEvent = (id: string, callback: (e: EventData) => void, fail: (e: Error) => void) =>
  onSnapshot(event(id), { includeMetadataChanges: true }, s => {
    if (s.metadata.fromCache || s.metadata.hasPendingWrites) return
    if (s.exists()) callback(asEvent(s))
    else fail(new Error('missing'))
  }, fail)
export const watchPeople = (id: string, callback: (people: Record<string, Member>) => void) =>
  onSnapshot(collection(event(id), 'people'), { includeMetadataChanges: true }, s => {
    // Group vote reads require the server to have committed the participant's done list.
    if (!s.metadata.hasPendingWrites) callback(Object.fromEntries(s.docs.map(d => [d.id, d.data() as Member])))
  }, noop)
export const watchVotes = (id: string, cid: string, uid: string, group: boolean, callback: (votes: Vote[]) => void) =>
  group ? onSnapshot(collection(event(id), 'categories', cid, 'votes'),
    s => callback(s.docs.map(d => ({ uid: d.id, score: d.data().score }))), noop)
    : onSnapshot(vote(id, cid, uid), s => callback(s.exists() ? [{ uid, score: s.data().score }] : []), noop)
export const watchComments = (id: string, callback: (notes: Note[]) => void) =>
  onSnapshot(collection(event(id), 'comments'), s => callback(s.docs.map(d => ({ ...d.data(), uid: d.id }) as Note)), noop)
