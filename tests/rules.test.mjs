import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore'

const projectId = 'demo-party-rater'
const code = 'aBc123'
const category = 'atmosphere'
let testEnv
const db = uid => testEnv.authenticatedContext(uid).firestore()
const event = d => doc(d, 'events', 'dinner')
const sub = (d, name, id) => doc(event(d), name, id)
const vote = (d, uid) => doc(event(d), 'categories', category, 'votes', uid)
const note = (d, uid) => sub(d, 'comments', uid)
const person = { name: 'Tester', done: [], last: '' }
const base = {
  name: 'Dinner', tags: ['restaurant'], link: '', host: 'host', members: ['host'], active: ['host'],
  blocked: [], phase: 'lobby', current: '', order: [category], labels: {}, revealed: [],
  priority: [], ready: [], scored: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
}

before(async () => {
  testEnv = await initializeTestEnvironment({ projectId, firestore: { rules: await readFile('firestore.rules', 'utf8') } })
})
after(async () => testEnv?.cleanup())
beforeEach(async () => {
  await testEnv.clearFirestore()
  const host = db('host')
  const batch = writeBatch(host)
  batch.set(event(host), base)
  batch.set(sub(host, 'private', 'code'), { code })
  batch.set(doc(host, 'inviteCodes', code), { eventId: 'dinner', host: 'host', title: base.name, hostName: person.name })
  batch.set(sub(host, 'people', 'host'), person)
  await assertSucceeds(batch.commit())
})
async function join(uid, secret = code) {
  const d = db(uid)
  const batch = writeBatch(d)
  batch.set(sub(d, 'proofs', uid), { code: secret, attempt: '' })
  batch.set(sub(d, 'people', uid), person)
  batch.update(event(d), { members: arrayUnion(uid) })
  const users = [uid, 'host'].sort()
  batch.set(doc(d, 'friendships', users.join('~')), { users, active: true, version: 1, eventId: 'dinner' })
  return batch.commit()
}
function beginDeletion(d) {
  const batch = writeBatch(d)
  batch.update(event(d), { deleting: true })
  batch.set(doc(d, 'deletedEvents', 'dinner'), { deletedAt: serverTimestamp() })
  return batch.commit()
}
test('creating and editing an event requires one supported type', async () => {
  const host = db('host')
  async function create(tags) {
    const ref = doc(host, 'events', 'single-type')
    const batch = writeBatch(host)
    batch.set(ref, { ...base, tags })
    batch.set(doc(ref, 'people', 'host'), person)
    return batch.commit()
  }
  for (const tags of [[], ['sport', 'restaurant'], ['sport', 'sport'], ['unknown']]) {
    await assertFails(create(tags))
    await assertFails(updateDoc(event(host), { tags, updatedAt: serverTimestamp() }))
  }
  await assertSucceeds(create(['other']))
  await assertSucceeds(updateDoc(event(host), { tags: ['sport'], updatedAt: serverTimestamp() }))
})

test('host edits lobby categories only before voting', async () => {
  const host = event(db('host'))
  const cid = '12345678-1234-1234-1234-123456789abc'
  const rename = { order: [cid], labels: { [cid]: 'Music' }, updatedAt: serverTimestamp() }
  await assertFails(updateDoc(event(db('guest')), rename))
  await assertFails(updateDoc(host, { ...rename, labels: { [cid]: '' } }))
  await assertFails(updateDoc(host, { ...rename, labels: { [cid]: 'A', extra: 'invalid' } }))
  await assertFails(updateDoc(host, rename))
  await assertSucceeds(updateDoc(host, { ...rename, order: [category, cid] }))
  await assertFails(updateDoc(host, { labels: { [cid]: 'Renamed' }, updatedAt: serverTimestamp() }))
  await assertFails(updateDoc(host, { order: [cid, category], updatedAt: serverTimestamp() }))
  await assertSucceeds(updateDoc(host, { order: [category], labels: {}, updatedAt: serverTimestamp() }))
  await assertSucceeds(updateDoc(host, { order: [category, 'gameplay'], updatedAt: serverTimestamp() }))
  await assertFails(updateDoc(host, { order: ['gameplay', category], updatedAt: serverTimestamp() }))
  await start()
  await assertFails(updateDoc(host, rename))
})

test('host may pause only pending guests without revoking access', async () => {
  await join('guest')
  const guest = event(db('guest'))
  const host = event(db('host'))
  await updateDoc(guest, { active: arrayUnion('guest') })
  const pause = { active: ['host'], updatedAt: serverTimestamp() }
  await assertFails(updateDoc(host, pause))
  await start()
  await assertFails(updateDoc(guest, pause))
  await assertFails(updateDoc(host, { ...pause, active: ['guest'] }))
  await assertSucceeds(updateDoc(host, pause))
  await assertSucceeds(getDoc(guest))
  await assertSucceeds(updateDoc(guest, { active: arrayUnion('guest') }))
  await rate('guest', 8)
  await assertFails(updateDoc(host, pause))
  await assertFails(getDoc(vote(db('host'), 'guest')))
})

async function start() {
  await updateDoc(event(db('host')), { phase: 'voting', current: category, updatedAt: serverTimestamp() })
}
function reveal() {
  return updateDoc(event(db('host')), { phase: 'revealed', revealed: [category], updatedAt: serverTimestamp() })
}
async function rate(uid, score, active = true) {
  const d = db(uid)
  const batch = writeBatch(d)
  batch.set(vote(d, uid), { score })
  batch.update(sub(d, 'people', uid), { done: [category], last: category })
  if (active) batch.update(event(d), { ready: arrayUnion(uid) })
  return batch.commit()
}

test('only the host can skip the current category and its existing votes become unavailable', async () => {
  const host = db('host')
  await assertSucceeds(updateDoc(event(host), { order: [category, 'enjoyment', 'food'], updatedAt: serverTimestamp() }))
  await assertSucceeds(join('friend'))
  await start()
  await assertSucceeds(rate('host', 10))
  const skip = { skipped: [category], current: 'enjoyment', ready: [], updatedAt: serverTimestamp() }
  await assertFails(updateDoc(event(db('friend')), skip))
  await assertFails(updateDoc(event(host), { ...skip, current: 'food' }))
  await assertSucceeds(updateDoc(event(host), skip))
  await assertFails(getDoc(vote(host, 'host')))
  await assertFails(setDoc(vote(host, 'host'), { score: 0 }))
  await assertSucceeds(updateDoc(event(host), { order: [category, 'food'], current: 'food', updatedAt: serverTimestamp() }))
})

test('only the host can remove a skipped custom category without changing the live round', async () => {
  const host = db('host')
  const cid = 'b0000000-0000-4000-8000-000000000000'
  await join('friend')
  await updateDoc(event(host), { order: [category, 'food'], updatedAt: serverTimestamp() })
  await start()
  await updateDoc(event(host), { order: [category, 'food', cid], labels: { [cid]: 'Music' },
    priority: [cid], updatedAt: serverTimestamp() })
  await updateDoc(event(host), { skipped: [category], current: cid, priority: [], updatedAt: serverTimestamp() })
  await updateDoc(event(host), { skipped: [category, cid], current: 'food', updatedAt: serverTimestamp() })
  const remove = { order: [category, 'food'], labels: {}, removedCustomIds: [cid], skipped: [category], updatedAt: serverTimestamp() }
  await assertFails(updateDoc(event(db('friend')), remove))
  await assertFails(updateDoc(event(host), { ...remove, skipped: [] }))
  await assertFails(updateDoc(event(host), { ...remove, current: category }))
  await assertSucceeds(updateDoc(event(host), remove))
})

test('only hosts can remove categories, retiring custom IDs and preserving unrelated data', async () => {
  const host = db('host')
  const custom = 'a0000000-0000-4000-8000-000000000000'
  await assertSucceeds(join('friend'))
  await start()
  await assertSucceeds(rate('host', 6))
  await assertSucceeds(reveal())
  await assertSucceeds(updateDoc(event(host), { phase: 'finished', current: '', ready: [], updatedAt: serverTimestamp() }))
  await assertSucceeds(updateDoc(event(host), {
    order: [category, custom], labels: { [custom]: 'Custom' }, updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(event(host), { order: [category], updatedAt: serverTimestamp() }))
  const removal = { order: [custom], revealed: [], updatedAt: serverTimestamp() }
  await assertFails(updateDoc(event(db('friend')), removal))
  await assertFails(updateDoc(event(host), { order: [custom], updatedAt: serverTimestamp() }))
  await assertSucceeds(updateDoc(event(host), removal))
  await assertFails(getDoc(vote(host, 'host')))
  const retire = { order: [], labels: {}, removedCustomIds: [custom], updatedAt: serverTimestamp() }
  await assertFails(updateDoc(event(db('friend')), retire))
  await assertFails(updateDoc(event(host), { ...retire, removedCustomIds: [] }))
  await assertFails(updateDoc(event(host), { ...retire, labels: { [custom]: 'Custom' } }))
  await assertSucceeds(updateDoc(event(host), retire))
  await assertFails(updateDoc(event(host), { order: [custom], labels: { [custom]: 'Reused' }, updatedAt: serverTimestamp() }))
})

test('theme preferences are private and accept only supported themes', async () => {
  const preference = d => doc(d, 'preferences', 'host')
  const host = db('host')
  const other = db('friend')
  const guest = testEnv.unauthenticatedContext().firestore()
  await assertFails(setDoc(preference(other), { theme: 'dark-green-glow' }))
  await assertFails(setDoc(preference(host), { theme: 'other' }))
  await assertSucceeds(setDoc(preference(host), { theme: 'dark-green-glow' }))
  assert.equal((await assertSucceeds(getDoc(preference(db('host'))))).data().theme, 'dark-green-glow')
  await assertFails(getDoc(preference(other)))
  await assertFails(getDoc(preference(guest)))
  await assertFails(getDocs(collection(host, 'preferences')))
  await assertFails(setDoc(preference(host), { theme: 'warm-night', extra: true }))
  await assertSucceeds(setDoc(preference(host), { theme: 'warm-night' }))
})

test('participants can publish only their own validated display name', async () => {
  await assertSucceeds(join('friend'))
  const friend = db('friend')
  const host = db('host')
  const prefs = doc(friend, 'preferences', 'friend')
  const memberRef = sub(friend, 'people', 'friend')
  await assertFails(setDoc(prefs, { displayName: '   ' }))
  await assertFails(setDoc(prefs, { displayName: 'a'.repeat(101) }))
  await assertSucceeds(setDoc(prefs, { theme: 'dark-green-glow' }))
  await assertSucceeds(setDoc(prefs, { displayName: 'Макс' }, { merge: true }))
  assert.equal((await getDoc(prefs)).data().theme, 'dark-green-glow')
  await assertFails(updateDoc(memberRef, { name: 'Other name' }))
  await assertFails(updateDoc(sub(host, 'people', 'friend'), { name: 'Макс' }))
  await assertFails(updateDoc(memberRef, { name: 'Макс', done: [category] }))
  await assertSucceeds(updateDoc(memberRef, { name: 'Макс' }))
  assert.equal((await getDoc(sub(host, 'people', 'friend'))).data().name, 'Макс')
})

test('only the host can freeze and delete an event and its private data', async () => {
  const host = db('host')
  const friend = db('friend')
  await assertSucceeds(join('friend'))
  await assertSucceeds(updateDoc(event(friend), { active: arrayUnion('friend') }))
  await start()
  await assertSucceeds(rate('friend', 7))
  await assertSucceeds(setDoc(note(friend, 'friend'), { text: 'Nice', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
  await assertFails(updateDoc(event(friend), { deleting: true }))
  await assertFails(deleteDoc(event(host)))
  await assertFails(deleteDoc(vote(host, 'friend')))
  await assertSucceeds(beginDeletion(host))
  await assertFails(getDoc(vote(host, 'friend')))
  await assertFails(deleteDoc(vote(friend, 'friend')))
  await assertFails(setDoc(vote(friend, 'friend'), { score: 9 }))
  await assertFails(join('late'))
  const children = d => [vote(d, 'friend'), note(d, 'friend'), sub(d, 'people', 'host'),
    sub(d, 'people', 'friend'), sub(d, 'private', 'code'), sub(d, 'proofs', 'friend')]
  const cleanup = writeBatch(host)
  children(host).forEach(ref => cleanup.delete(ref))
  await assertSucceeds(cleanup.commit())
  const final = writeBatch(host)
  final.delete(event(host))
  await assertSucceeds(final.commit())

  await testEnv.withSecurityRulesDisabled(async context => {
    const admin = context.firestore()
    for (const ref of [event(admin), ...children(admin)]) assert.equal((await getDoc(ref)).exists(), false)
  })
  const reopen = writeBatch(host)
  reopen.set(event(host), base)
  reopen.set(sub(host, 'people', 'host'), person)
  await assertFails(reopen.commit())
})

test('event creation time matches the server and stays immutable', async () => {
  const host = db('host')
  const initial = (await getDoc(event(host))).data()
  assert.ok(initial.createdAt.isEqual(initial.updatedAt))
  await assertFails(updateDoc(event(host), { createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
  await assertSucceeds(updateDoc(event(host), { name: 'New title', updatedAt: serverTimestamp() }))
  assert.ok((await getDoc(event(host))).data().createdAt.isEqual(initial.createdAt))
})

test('a signed-in invitee can read only the invitation preview before joining', async () => {
  const link = d => doc(d, 'inviteCodes', code)
  const guest = db('guest')
  const host = db('host')
  await assertFails(getDoc(link(testEnv.unauthenticatedContext().firestore())))
  assert.deepEqual((await assertSucceeds(getDoc(link(guest)))).data(), {
    eventId: 'dinner', host: 'host', title: 'Dinner', hostName: 'Tester',
  })
  await assertFails(getDoc(event(guest)))
  await assertFails(updateDoc(link(guest), { title: 'Fake event' }))
  await assertFails(updateDoc(link(host), { title: 'Fake event' }))
  await assertSucceeds(updateDoc(event(host), { name: 'New title', updatedAt: serverTimestamp() }))
  await assertSucceeds(updateDoc(link(host), { title: 'New title' }))
})

test('direct invitations require a current friendship and preserve outcomes on reinvite', async () => {
  const host = db('host')
  const friend = db('friend')
  const outsider = db('outsider')
  const attempt = (d, id) => doc(d, 'invitationAttempts', id)
  const pointer = d => doc(d, 'events', 'second', 'invitations', 'friend')
  const edge = d => doc(d, 'friendships', 'friend~host')
  const second = d => doc(d, 'events', 'second')
  const send = id => {
    const batch = writeBatch(host)
    batch.set(attempt(host, id), {
      eventId: 'second', host: 'host', recipient: 'friend', pair: 'friend~host', version: 1,
      title: 'Dinner', hostName: 'Tester', status: 'pending', createdAt: serverTimestamp(),
    })
    batch.set(pointer(host), { attempt: id })
    return batch.commit()
  }
  await assertFails(setDoc(edge(friend), {
    users: ['friend', 'host'], active: true, version: 1, eventId: 'dinner',
  }))
  await assertSucceeds(join('friend'))
  assert.ok((await getDoc(edge(host))).data().active)
  await assertFails(getDoc(edge(outsider)))
  await assertFails(getDocs(collection(friend, 'inviteCodes')))
  await assertFails(setDoc(doc(host, 'inviteCodes', code), { eventId: 'second', host: 'host' }))

  const create = writeBatch(host)
  create.set(second(host), base)
  create.set(doc(second(host), 'people', 'host'), person)
  await assertSucceeds(create.commit())
  await assertSucceeds(send('first'))
  await assertFails(send('duplicate'))
  await assertFails(getDoc(attempt(outsider, 'first')))
  const decline = (d, id) => updateDoc(attempt(d, id), { status: 'declined', resolvedAt: serverTimestamp() })
  await assertFails(decline(host, 'first'))
  await assertSucceeds(decline(friend, 'first'))
  await assertSucceeds(send('again'))
  await assertFails(decline(friend, 'first'))

  const admit = id => {
    const batch = writeBatch(friend)
    batch.set(doc(second(friend), 'proofs', 'friend'), { code: '', attempt: id })
    batch.set(doc(second(friend), 'people', 'friend'), person)
    batch.update(second(friend), { members: arrayUnion('friend') })
    batch.update(attempt(friend, id), { status: 'accepted', resolvedAt: serverTimestamp() })
    return batch.commit()
  }
  await assertFails(admit('first'))
  await assertSucceeds(admit('again'))
  assert.equal((await getDoc(attempt(friend, 'first'))).data().status, 'declined')
  assert.equal((await getDoc(attempt(friend, 'again'))).data().status, 'accepted')
  await assertSucceeds(updateDoc(edge(friend), { active: false, version: 2 }))
  assert.equal((await getDoc(edge(host))).data().active, false)
  assert.ok((await getDoc(second(friend))).exists())
})

test('invite, private round, reveal, catch-up and edit', async () => {
  await assertFails(join('outsider', code.toLowerCase()))
  await assertSucceeds(join('friend'))
  await assertSucceeds(updateDoc(event(db('friend')), { active: arrayUnion('friend') }))
  await start()
  await assertFails(updateDoc(event(db('friend')), { ready: arrayUnion('friend') }))
  await assertSucceeds(rate('friend', 0))
  await assertFails(getDoc(vote(db('host'), 'friend')))
  await assertFails(reveal())
  await assertSucceeds(rate('host', 10))
  await assertFails(updateDoc(event(db('friend')), { phase: 'revealed', revealed: [category], updatedAt: serverTimestamp() }))
  await assertSucceeds(reveal())
  await assertSucceeds(getDocs(collection(event(db('host')), 'categories', category, 'votes')))
  await assertSucceeds(join('late'))
  await assertFails(getDoc(vote(db('late'), 'friend')))
  await assertFails(updateDoc(event(db('late')), { active: arrayUnion('late') }))
  await assertSucceeds(rate('late', 6, false))
  await assertSucceeds(updateDoc(event(db('late')), { active: arrayUnion('late') }))
  await assertSucceeds(getDoc(vote(db('late'), 'friend')))
  await assertSucceeds(setDoc(vote(db('friend'), 'friend'), { score: 8 }))
  await assertFails(setDoc(vote(db('host'), 'friend'), { score: 1 }))
})
test('comments are immediately visible, author owned, limited and timestamped', async () => {
  const host = db('host')
  const friend = db('friend')
  await assertSucceeds(join('friend'))
  await start()
  await assertSucceeds(setDoc(note(friend, 'friend'), { text: 'ї'.repeat(500), createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
  await assertSucceeds(getDocs(collection(event(host), 'comments')))
  await assertFails(getDoc(note(db('outsider'), 'friend')))
  await assertFails(updateDoc(note(host, 'friend'), { text: 'other', updatedAt: serverTimestamp() }))
  await assertFails(updateDoc(note(friend, 'friend'), { text: 'a'.repeat(501), updatedAt: serverTimestamp() }))
  await assertFails(updateDoc(note(friend, 'friend'), { text: '𐍈'.repeat(501), updatedAt: serverTimestamp() }))
  await assertSucceeds(updateDoc(note(friend, 'friend'), { text: '𐍈'.repeat(500), updatedAt: serverTimestamp() }))
  await assertFails(updateDoc(note(friend, 'friend'), { text: 'changed', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }))
  const before = (await getDoc(note(friend, 'friend'))).data().createdAt
  await assertSucceeds(updateDoc(note(friend, 'friend'), { text: 'new', updatedAt: serverTimestamp() }))
  const after = (await getDoc(note(friend, 'friend'))).data()
  assert.ok(after.createdAt.isEqual(before))
  assert.ok(after.updatedAt.toMillis() >= before.toMillis())
  await assertFails(deleteDoc(note(host, 'friend')))
  await assertFails(deleteDoc(note(db('outsider'), 'friend')))
  await assertSucceeds(deleteDoc(note(friend, 'friend')))
  assert.equal((await getDoc(note(host, 'friend'))).exists(), false)
})
test('removal denies all access and only the host can restore it', async () => {
  const host = db('host')
  await assertSucceeds(join('friend'))
  await assertSucceeds(updateDoc(event(host), { blocked: ['friend'], members: ['host'], updatedAt: serverTimestamp() }))
  await assertFails(getDoc(event(db('friend'))))
  await assertFails(join('friend'))
  await assertSucceeds(updateDoc(event(host), { blocked: [], members: ['host', 'friend'], updatedAt: serverTimestamp() }))
  await assertSucceeds(getDoc(event(db('friend'))))
})
test('two invitations cannot claim the last spot', async () => {
  await testEnv.withSecurityRulesDisabled(async context => {
    await updateDoc(event(context.firestore()), { members: ['host', ...Array.from({length: 18}, (_, i) => 'guest' + i)] })
  })
  const results = await Promise.allSettled([join('lastA'), join('lastB')])
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1)
})

test('20 participants complete 13 categories', async () => {
  const host = db('host')
  const users = ['host', ...Array.from({ length: 19 }, (_, i) => 'friend' + i)]
  const builtins = [category, 'enjoyment', 'food']
  const extra = Array.from({ length: 10 }, (_, i) => '00000000-0000-0000-0000-' + String(i + 1).padStart(12, '0'))
  await assertSucceeds(updateDoc(event(host), { order: builtins, updatedAt: serverTimestamp() }))
  for (const uid of users.slice(1)) {
    await assertSucceeds(join(uid))
    await assertSucceeds(updateDoc(event(db(uid)), { active: arrayUnion(uid) }))
  }
  await start()
  const labels = {}
  for (const [i, id] of extra.entries()) {
    labels[id] = 'Category ' + i
    await assertSucceeds(updateDoc(event(host), {
      labels, order: [...builtins, ...extra.slice(0, i + 1)], priority: extra.slice(0, i + 1), updatedAt: serverTimestamp(),
    }))
  }
  const order = [category, ...extra, ...builtins.slice(1)]
  for (const [i, cid] of order.entries()) {
    await Promise.all(users.map(async uid => {
      const d = db(uid)
      const batch = writeBatch(d)
      batch.set(doc(event(d), 'categories', cid, 'votes', uid), { score: 5 })
      batch.update(sub(d, 'people', uid), { done: order.slice(0, i + 1), last: cid })
      batch.update(event(d), { ready: arrayUnion(uid) })
      await assertSucceeds(batch.commit())
    }))
    await assertSucceeds(updateDoc(event(host), {
      phase: 'revealed', revealed: order.slice(0, i + 1), updatedAt: serverTimestamp(),
    }))
    const next = order[i + 1]
    await assertSucceeds(updateDoc(event(host), {
      phase: next ? 'voting' : 'finished', current: next ?? '', priority: extra.filter(id => !order.slice(0, i + 2).includes(id)),
      ready: [], updatedAt: serverTimestamp(),
    }))
  }
  assert.equal((await getDoc(event(host))).data().phase, 'finished')
  await assertSucceeds(beginDeletion(host))
  const ballots = order.flatMap(cid => users.map(uid => doc(event(host), 'categories', cid, 'votes', uid)))
  for (let offset = 0; offset < ballots.length; offset += 150) {
    const cleanup = writeBatch(host)
    ballots.slice(offset, offset + 150).forEach(ref => cleanup.delete(ref))
    await assertSucceeds(cleanup.commit())
  }
})

test('the first independent vote marks its category as rated without exposing its score', async () => {
  const host = db('host')
  await assertSucceeds(join('friend'))
  await start()
  await assertSucceeds(rate('host', 8))
  await assertSucceeds(reveal())
  await assertSucceeds(updateDoc(event(host), { phase: 'finished', current: '', ready: [], updatedAt: serverTimestamp() }))
  const cid = '00000000-0000-0000-0000-000000000099'
  await assertSucceeds(updateDoc(event(host), {
    order: [category, cid], labels: { [cid]: 'Service' }, updatedAt: serverTimestamp(),
  }))
  await assertFails(updateDoc(event(host), { scored: [cid] }))
  const batch = writeBatch(host)
  batch.update(event(host), { scored: [cid] })
  batch.update(sub(host, 'people', 'host'), { done: [category, cid], last: cid })
  batch.set(doc(event(host), 'categories', cid, 'votes', 'host'), { score: 4 })
  await assertSucceeds(batch.commit())
  const friend = db('friend')
  await assertFails(getDoc(doc(event(friend), 'categories', cid, 'votes', 'host')))
})

test('only the host can restart for all members and only on an unrated category', async () => {
  const host = db('host')
  await join('friend')
  await start()
  await rate('host', 8)
  await reveal()
  await updateDoc(event(host), { phase: 'finished', current: '', ready: [], updatedAt: serverTimestamp() })
  const restart = current => ({ phase: 'voting', current, assessmentId: current,
    active: ['host', 'friend'], updatedAt: serverTimestamp() })
  await assertFails(updateDoc(event(host), restart(category)))
  const cid = '00000000-0000-0000-0000-000000000098'
  await updateDoc(event(host), { order: [category, cid], labels: { [cid]: 'Music' }, updatedAt: serverTimestamp() })
  await assertFails(updateDoc(event(db('friend')), restart(cid)))
  await assertFails(updateDoc(event(host), { ...restart(cid), active: ['host'] }))
  await assertFails(updateDoc(event(host), { ...restart(cid), revealed: [] }))
  await assertFails(updateDoc(event(host), restart(category)))
  await assertSucceeds(updateDoc(event(host), restart(cid)))
})
