import test from 'node:test'
import assert from 'node:assert/strict'
import { average, overall, canReveal, eventTypeOf, suggestedCategories, defaults, nextCategory, remainingCategories, missedCategories, eventRating, characterCount, safeLink, validScore } from '../src/domain.ts'
import { localized, translator } from '../src/i18n.ts'

test('default categories keep their stored IDs and use the new labels in order', () => {
  assert.deepEqual(defaults, ['food', 'atmosphere', 'enjoyment'])
  assert.deepEqual(defaults.map(id => localized(id, translator('en'))), ['Food quality/taste', 'Service', 'Enjoyment'])
  assert.deepEqual(defaults.map(id => localized(id, translator('uk'))), ['Якість/смак їжі', 'Обслуговування', 'Задоволення'])
})

test('the event type suggests localized categories', () => {
  const examples = {
    restaurant: ['Food', 'Service', 'Atmosphere'], cafe: ['Drinks', 'Atmosphere', 'Value'],
    sport: ['Gameplay', 'Facilities', 'Enjoyment'], outdoors: ['Location', 'Activities', 'Enjoyment'],
    culture: ['Performance', 'Venue', 'Experience'], other: ['Overall experience'],
  }
  for (const [tag, labels] of Object.entries(examples)) {
    const ids = suggestedCategories(tag)
    assert.deepEqual(ids.map(id => localized(id, translator('en'))), labels)
    for (const id of ids) assert.notEqual(localized(id, translator('uk')), id)
  }
  assert.equal(eventTypeOf([]), 'other')
  assert.equal(eventTypeOf(['sport', 'restaurant']), 'sport')
})

test('equal category weights include zero and omit unrated categories', () => {
  const atmosphere = [{score: 8}, {score: 10}]
  assert.equal(overall([atmosphere, [{score: 4}], []]), 6.5)
  assert.equal(overall([atmosphere, [{score: 4}, {score: 0}]]), 5.5)
  assert.equal(overall([atmosphere, [{score: 4}, {score: 8}]]), 7.5)
  assert.equal(average([]), null)
})
test('manual reveal requires every active participant', () => {
  const e = {phase: 'voting', active: ['host', 'guest'], ready: ['host']}
  assert.equal(canReveal(e), false)
  assert.equal(canReveal({ ...e, active: ['host'] }), true)
  assert.equal(canReveal({ ...e, active: [] }), false)
})
test('new categories take priority, and catch-up follows reveals', () => {
  const e = { phase: 'revealed', current: 'a', revealed: ['a'], scored: [], order: ['a', 'b', 'c', 'd'], priority: ['c','d'] }
  assert.deepEqual(remainingCategories(e), ['b', 'c', 'd'])
  assert.equal(nextCategory(e), 'c')
  assert.deepEqual(missedCategories(e, []), ['a'])
  assert.deepEqual(missedCategories({...e, phase: 'finished'}, ['a', 'c']), ['b', 'd'])
})
test('follow-up assessments only visit categories without previous scores or skips', () => {
  const e = { phase: 'finished', current: '', priority: [], order: ['a', 'b', 'c', 'd', 'e'],
    revealed: ['a'], scored: ['c'], skipped: ['d'] }
  assert.deepEqual(remainingCategories(e), ['b', 'e'])
  assert.deepEqual(remainingCategories({ ...e, current: 'b' }), ['e'])
  assert.deepEqual(remainingCategories({ ...e, revealed: ['a', 'b', 'e'] }), [])
  assert.equal(nextCategory(e), 'b')
  assert.equal(nextCategory({ ...e, current: 'b' }), 'e')
  assert.equal(nextCategory({ ...e, revealed: ['a', 'b', 'e'] }), undefined)
})
test('links, scores and comment character counts', () => {
  assert.equal(safeLink('javascript:alert(1)'), null)
  assert.equal(safeLink('https://example.org'), 'https://example.org/')
  assert.equal(characterCount('ї★𐍈'.repeat(100)), 300)
  assert.equal(validScore(0), true)
  assert.equal(validScore(10), true)
  assert.equal(validScore(10.1), false)
})
test('removed and skipped categories are excluded from scores and catch-up', () => {
  const e = { phase: 'finished', order: ['a', 'b'], priority: [], revealed: ['a', 'b', 'c'], scored: [], skipped: ['b'] }
  const votes = { a: [{score: 4}], b: [{score: 10}], c: [{score: 10}] }
  assert.equal(eventRating(e, votes, ['a']), 4)
  assert.deepEqual(missedCategories(e, []), ['a'])
  assert.equal(nextCategory({ ...e, current: 'a', revealed: [] }), undefined)
})
