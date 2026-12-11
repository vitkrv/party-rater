import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { User } from 'firebase/auth'
import { changeEvent, copyInvite, deleteEvent, saveComment, saveVote, watchComments, watchEvent, watchPeople, watchVotes } from './data'
import { dateOf, forgetEvent, read, save, type SavedEvent } from './cache'
import { average, canReveal, characterCount, eventRating, missedCategories, nextCategory,
  type EventData, type Member, type Note, type Vote } from './domain'
import { formatScore, localized, type Key, type Lang, type Translate } from './i18n'
import { Card, DetailsForm } from './controls'
import { Icon } from './icons'

const categoryName = (e: EventData, id: string, t: Translate) => e.labels[id] ?? localized(id, t)
type RoomProps = { id: string; user: User; online: boolean; t: Translate; lang: Lang; onDeleted: () => void }

export function EventRoom(props: RoomProps) {
  const { id, user, online, t, onDeleted } = props
  const [e, setEvent] = useState<EventData>()
  const [failed, setFailed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)
  const deleteDialog = useRef<HTMLDialogElement>(null)
  const cancelDelete = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!online) return
    return watchEvent(id, data => {
      if (data.deleting) forgetEvent(user.uid, id)
      setFailed(false); setEvent(data)
    }, () => {
      setFailed(true); setEvent(undefined); forgetEvent(user.uid, id)
    })
  }, [id, user.uid, online])
  async function removeEvent() {
    if (!e || e.host !== user.uid || deleting) return
    deleteDialog.current?.close()
    setDeleting(true); setDeleteFailed(false)
    try {
      await deleteEvent(id, user)
      forgetEvent(user.uid, id)
      onDeleted()
    } catch { setDeleteFailed(true) }
    finally { setDeleting(false) }
  }
  const cached = !online && !failed ? read<SavedEvent>(user.uid, 'event:' + id) : undefined
  if (!online) return cached ? <OfflineRoom data={cached} t={t} lang={props.lang}/>
    : <Card><p>{t('missingOffline')}</p></Card>
  if (deleting) return <Card><p role="status">{t('deletingEvent')}</p></Card>
  if (failed) return <Card><p role="alert">{t('unavailable')}</p></Card>
  if (!e) return <p role="status">{t('loading')}</p>
  return <>
    {e.deleting ? <Card><h1>{e.name}</h1></Card> : <LiveRoom {...props} event={e}/>}
    {e.host === user.uid && <Card>
      {deleteFailed && <p role="alert">{t('deleteEventFailed')}</p>}
      <button className="danger" aria-haspopup="dialog" onClick={() => {
        deleteDialog.current?.showModal()
        cancelDelete.current?.focus()
      }}>{t('deleteEvent')}</button>
      <dialog className="confirmation-dialog" ref={deleteDialog} aria-labelledby="delete-event-title"
        aria-describedby="delete-event-description">
        <div className="stack">
          <h2 id="delete-event-title">{t('deleteEvent')}</h2>
          <p id="delete-event-description">{t('confirmDeleteEvent')}</p>
          <div className="actions confirmation-actions">
            <button ref={cancelDelete} onClick={() => deleteDialog.current?.close()}>{t('cancel')}</button>
            <button className="danger" onClick={() => void removeEvent()}>{t('deleteEvent')}</button>
          </div>
        </div>
      </dialog>
    </Card>}
  </>
}

function LiveRoom({ id, event: e, user, t, lang }: RoomProps & { event: EventData }) {
  const [people, setPeople] = useState<Record<string, Member>>()
  const [votes, setVotes] = useState<Record<string, Vote[]>>({})
  const [groupVotes, setGroupVotes] = useState<Record<string, Vote[]>>({})
  const [notes, setNotes] = useState<Note[]>()
  const [error, setError] = useState<Key>()
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [showPeople, setShowPeople] = useState(e.phase === 'lobby')
  const [showComments, setShowComments] = useState(e.phase === 'finished')
  const [selectedCategory, setSelectedCategory] = useState<string>()
  const [custom, setCustom] = useState('')
  const [newCategory, setNewCategory] = useState(false)
  const [invite, setInvite] = useState('')
  const [copied, setCopied] = useState(false)
  const host = e.host === user.uid
  const active = e.active.includes(user.uid)
  const done = people?.[user.uid]?.done
  const missed = done ? missedCategories(e, done) : []
  const next = nextCategory(e)
  const eligible = e.phase === 'finished' ? e.order : e.revealed
  const readable = eligible.filter(cid => done?.includes(cid))
  const score = eventRating(e, groupVotes, readable)
  const selected = selectedCategory && eligible.includes(selectedCategory) ? selectedCategory : undefined
  const catchingUp = !active && e.phase !== 'finished' && e.phase !== 'lobby' && missed.length > 0
  const category = selected || (catchingUp ? missed[0] : e.phase === 'voting' && active ? e.current : undefined)
  const listenIds = [...new Set([...readable, ...(category ? [category] : [])])].sort().join('|')
  const groupIds = readable.join('|')
  const cacheKey = 'event:' + id
  useEffect(() => watchPeople(id, setPeople), [id])
  useEffect(() => {
    if (!showComments) return
    return watchComments(id, setNotes)
  }, [id, showComments])
  useEffect(() => {
    const visible = listenIds ? listenIds.split('|') : []
    const groups = new Set(groupIds.split('|'))
    const stops = visible.map(cid => {
      const group = groups.has(cid)
      return watchVotes(id, cid, user.uid, group, result => {
        const update = group ? setGroupVotes : setVotes
        update(previous => ({ ...previous, [cid]: result }))
      })
    })
    return () => stops.forEach(stop => stop())
  }, [id, user.uid, listenIds, groupIds])
  useEffect(() => {
    const previous = read<SavedEvent>(user.uid, cacheKey)
    const savedVotes = { ...previous?.votes }
    for (const cid of readable) if (groupVotes[cid]) savedVotes[cid] = groupVotes[cid]
    save(user.uid, cacheKey, { event: e, people: people ?? previous?.people, votes: savedVotes, comments: notes ?? previous?.comments })
    if (score !== null) save(user.uid, 'score:' + id, score)
  }, [e, people, groupVotes, notes, user.uid, id, cacheKey, groupIds, score])

  async function run(work: () => Promise<unknown>, failure: Key = 'failed') {
    setBusy(true); setError(undefined)
    try { await work() } catch { setError(failure) } finally { setBusy(false) }
  }
  const action = (...args: Parameters<typeof changeEvent> extends [string, User, ...infer A] ? A : never) =>
    run(() => changeEvent(id, user, ...args), args[0] === 'restore' ? 'restoreError' : 'failed')
  const displayCategory = category || (e.phase === 'revealed' ? e.current : undefined)
  return <>
    <Card className="event-head">
      <EventTitle name={e.name} score={score} t={t} lang={lang}/>
      <div className="chips">{e.tags.map(tag => <span className="pill" key={tag}>{localized(tag, t)}</span>)}</div>
      {e.link && <a href={e.link} rel="noopener noreferrer" target="_blank">{t('eventLink')} ↗</a>}
      {host && <div className="actions">
        <button className="icon-button" aria-label={t('edit')} title={t('edit')} aria-expanded={editing}
          disabled={busy} onClick={() => setEditing(!editing)}><Icon name="edit"/></button>
        <button disabled={busy} onClick={() => void run(async () => {
          const url = await copyInvite(id)
          try { await navigator.clipboard.writeText(url); setCopied(true) } catch { setInvite(url) }
        })}>{t('invite')}</button>
      </div>}
      {copied && <p role="status">{t('copied')}</p>}
      {invite && <input aria-label={t('invite')} readOnly value={invite} onFocus={ev => ev.target.select()}/>}
      {editing && <DetailsForm t={t} disabled={busy} existing={e} onCancel={() => setEditing(false)}
        onSave={async (details, order) => { await changeEvent(id, user, 'details', { details, order }); setEditing(false) }}/>}
    </Card>
    {error && <p className="notice" role="alert">{t(error)}</p>}
    {e.phase === 'lobby' && <Card>
      <h2>{t('categories')}</h2>
      <ul className="clean">{e.order.map(cid => <li key={cid}>{categoryName(e, cid, t)}</li>)}</ul>
      {host && !e.order.length && <p>{t('needCategory')}</p>}
      {host && <button className="primary" disabled={busy || !e.order.length} onClick={() => void action('start')}>{t('start')}</button>}
    </Card>}
    {!active && !catchingUp && e.phase !== 'finished' && done && <Card>
      {e.phase === 'revealed' && <p>{t('revealed')}</p>}
      <button className="primary" disabled={busy} onClick={() => void action('activate')}>{t('enter')}</button>
    </Card>}
    {catchingUp && !selected && <p className="notice" role="status">{t('catchup')} · {missed.length}</p>}
    {displayCategory && category && <Rating key={category} title={categoryName(e, category, t)}
      value={(groupVotes[category] ?? votes[category])?.find(v => v.uid === user.uid)?.score} t={t} busy={busy}
      onSave={score => run(async () => {
        await saveVote(id, category, user, score)
        if (selected) setSelectedCategory(undefined)
        if (catchingUp) await changeEvent(id, user, 'activate')
      })}
      onCancel={selected ? () => setSelectedCategory(undefined) : undefined}
      footer={active && e.phase === 'voting' && category === e.current ? <>
        <p className="muted" role="status">{e.active.filter(uid => e.ready.includes(uid)).length}/{e.active.length} {t('voted')}</p>
        <progress max={e.active.length} value={e.active.filter(uid => e.ready.includes(uid)).length} aria-label={t('voted')}/>
        {host ? <button className="primary" disabled={!canReveal(e) || busy} onClick={() => void action('reveal', { category })}>{t('reveal')}</button>
          : done?.includes(category) && <p>{t('wait')}</p>}
      </> : null}/>}
    {e.phase === 'revealed' && !selected && !catchingUp && <Card>
      <h2>{categoryName(e, e.current, t)}</h2>
      {readable.includes(e.current) && <VoteList votes={groupVotes[e.current] ?? []} people={people} lang={lang} t={t}/>}
      {host ? <button className="primary" disabled={busy} onClick={() => void action('advance', { category: e.current })}>
        {t(next ? 'next' : 'finish')}</button> : <p className="muted">{t('revealed')}</p>}
    </Card>}
    {host && Object.keys(e.labels).length < 10 && <Card>
      {newCategory ? <form className="stack" onSubmit={(f: FormEvent) => {
        f.preventDefault()
        if (!custom.trim()) return
        void run(async () => { await changeEvent(id, user, 'category', { label: custom.trim() }); setCustom(''); setNewCategory(false) })
      }}><label>{t('categoryName')}<input value={custom} onChange={v => setCustom(v.target.value)} maxLength={60} required/></label>
        <div className="actions"><button className="primary" disabled={busy || !custom.trim()}>{t('save')}</button>
          <button type="button" onClick={() => setNewCategory(false)}>{t('cancel')}</button></div>
      </form> : <button onClick={() => setNewCategory(true)}>+ {t('addCategory')}</button>}
    </Card>}
    {eligible.length > 0 && <Results e={e} votes={groupVotes} people={people} t={t} lang={lang}
      readable={readable} score={score}
      select={cid => setSelectedCategory(cid)} canSelect={cid => !catchingUp || readable.includes(cid)}/>}
    <Card>
      <button className="section-button" aria-expanded={showPeople} onClick={() => setShowPeople(!showPeople)}>
        {t('people')} <span>{e.members.length}/20</span></button>
      {showPeople && <ul className="clean">{[...e.members, ...(host ? e.blocked : [])].map(uid => <li className="row" key={uid}>
        <span>{people?.[uid]?.name ?? '…'} {uid === e.host ? <small>{t('owner')}</small>
          : !e.active.includes(uid) && e.phase !== 'finished' && <small>{t('away')}</small>}
          {e.phase === 'voting' && e.ready.includes(uid) && <small>{t('submitted')}</small>}</span>
        {host && uid !== user.uid && (e.blocked.includes(uid)
          ? <button disabled={busy || e.members.length >= 20} onClick={() => void action('restore', { target: uid })}>{t('restore')}</button>
          : <button disabled={busy} onClick={() => { if (confirm(t('confirmRemove'))) void action('remove', { target: uid }) }}>{t('remove')}</button>)}
      </li>)}</ul>}
      {!host && active && e.phase !== 'finished' && <button disabled={busy} onClick={() => void action('leave')}>{t('leave')}</button>}
    </Card>
    <Card>
      <button className="section-button" aria-expanded={showComments} onClick={() => setShowComments(!showComments)}>{t('comments')}</button>
      {showComments && (notes ? <Comments notes={notes} people={people} t={t} lang={lang} uid={user.uid} busy={busy}
        onSave={text => run(() => saveComment(id, user.uid, text))}/> : <p role="status">{t('loading')}</p>)}
    </Card>
  </>
}

function EventTitle({ name, score, t, lang }: { name: string; score: number | null; t: Translate; lang: Lang }) {
  return <div className="row event-title"><h1>{name}</h1>
    {score !== null && <strong className="event-score" aria-label={t('overall') + ' ' + formatScore(score, lang)}>
      {formatScore(score, lang)}
    </strong>}
  </div>
}

function Rating({ title, value, t, busy, footer, onSave, onCancel }: {
  title: string; value?: number; t: Translate; busy: boolean; footer: ReactNode;
  onSave: (v: number) => void; onCancel?: () => void
}) {
  const [draft, setDraft] = useState<number>()
  const selected = draft ?? value
  return <Card className="rating">
    <h2>{title}</h2>
    <div className="rating-body">
      <fieldset className="scale"><legend>{t('score')}</legend>
        {Array.from({ length: 11 }, (_, i) => 10 - i).map(n => <label key={n}>
          <input type="radio" name="score" value={n} checked={selected === n} onChange={() => setDraft(n)}/>
          <span>{n}</span>
        </label>)}
      </fieldset>
      <div className="score-value"><img alt="" src="/mark.svg" width="106" height="106"/>
        <output aria-live="polite">{selected ?? '—'}</output>
        <span className="muted">{t(selected === undefined ? 'choose' : 'score')}</span>
      </div>
    </div>
    <button className="primary" disabled={selected === undefined || busy} onClick={() => { if (selected !== undefined) onSave(selected) }}>{t('submit')}</button>
    {onCancel && <button onClick={onCancel}>{t('cancel')}</button>}
    {footer}
  </Card>
}
function VoteList({ votes, people, t, lang }: { votes: Vote[]; people?: Record<string, Member>; t: Translate; lang: Lang }) {
  return votes.length ? <ul className="clean">{votes.map(v => <li className="row" key={v.uid}>
    <span>{people?.[v.uid]?.name ?? '…'}</span><strong>{v.score}</strong>
  </li>)}<li className="average">{formatScore(average(votes.map(v => v.score)), lang)}</li></ul> : <p>{t('pending')}</p>
}

function Results({ e, votes, people, t, lang, readable, score, select, canSelect }: {
  e: EventData; votes: Record<string, Vote[]>; people?: Record<string, Member>; t: Translate; lang: Lang; readable: string[];
  score: number | null; select?: (cid: string) => void; canSelect?: (cid: string) => boolean
}) {
  const categories = e.phase === 'finished' ? e.order : e.revealed
  return <Card><h2>{t('results')}</h2>
    {score !== null && <p className="total">{t('overall')} <strong>{formatScore(score, lang)}</strong></p>}
    {categories.map(cid => <details key={cid}><summary><span>{categoryName(e, cid, t)}</span>
      <span>{readable.includes(cid) ? formatScore(average((votes[cid] ?? []).map(v => v.score)), lang) : '—'}</span>
    </summary>{readable.includes(cid) ? <VoteList votes={votes[cid] ?? []} people={people} t={t} lang={lang}/> : <p>{t('pending')}</p>}
      {select && canSelect?.(cid) && <button onClick={() => { select(cid); window.scrollTo({ top: 0 }) }}>{t('submit')}</button>}
    </details>)}
  </Card>
}

function Comments({ notes, people, t, lang, uid, busy, onSave }: {
  notes: Note[]; people?: Record<string, Member>; t: Translate; lang: Lang;
  uid?: string; busy?: boolean; onSave?: (text: string) => void
}) {
  const [draft, setDraft] = useState<string>()
  const [submitted, setSubmitted] = useState<string>()
  const own = notes.find(n => n.uid === uid)
  const count = characterCount(draft ?? '')
  const formatter = new Intl.DateTimeFormat(lang === 'uk' ? 'uk-UA' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })
  useEffect(() => {
    if (submitted !== undefined && own?.text === submitted) { setDraft(undefined); setSubmitted(undefined) }
  }, [submitted, own?.text])
  const editor = draft !== undefined && onSave && <form className="stack" onSubmit={ev => {
        ev.preventDefault()
        if (count <= 500 && draft.trim()) { setSubmitted(draft.trim()); onSave(draft.trim()) }
      }}>
        <label>{t('comment')}<textarea rows={4} value={draft} onChange={ev => setDraft(ev.target.value)} aria-describedby="comment-limit"/></label>
        <span id="comment-limit" className={count > 500 ? 'limit-error' : 'muted'}>{count}/500</span>
        <div className="actions"><button className="primary" disabled={busy || count > 500 || !draft.trim()}>{t('save')}</button>
          <button type="button" onClick={() => setDraft(undefined)}>{t('cancel')}</button></div>
      </form>
  return <>
    {!notes.length && <p className="muted">{t('noComments')}</p>}
    {notes.map(n => {
      const created = dateOf(n.createdAt)
      const updated = dateOf(n.updatedAt)
      const edited = Boolean(created && updated && updated.getTime() > created.getTime())
      const timestamp = edited ? updated : created
      const canEdit = Boolean(onSave && n.uid === uid)
      return <article className="comment" key={n.uid}>
        <div className="row">
          <strong>{people?.[n.uid]?.name ?? '…'}</strong>
          {canEdit && draft === undefined && <button className="ghost icon-button" aria-label={t('editComment')}
            title={t('editComment')} disabled={busy} onClick={() => { setSubmitted(undefined); setDraft(n.text) }}><Icon name="edit"/></button>}
        </div>
        {canEdit && draft !== undefined ? editor : <p>{n.text}</p>}
        {timestamp && <small>{t(edited ? 'edited' : 'created')} <time dateTime={timestamp.toISOString()}>
          {formatter.format(timestamp)}
        </time></small>}
      </article>
    })}
    {onSave && !own && (draft === undefined ? <button onClick={() => { setSubmitted(undefined); setDraft('') }}>{t('addComment')}</button> : editor)}
  </>
}

function OfflineRoom({ data, t, lang }: { data: SavedEvent; t: Translate; lang: Lang }) {
  const e = data.event
  const votes = data.votes ?? {}
  const readable = Object.keys(votes)
  const score = eventRating(e, votes, readable)
  return <>
    <Card><EventTitle name={e.name} score={score} t={t} lang={lang}/><p>{e.tags.map(x => localized(x, t)).join(' · ')}</p></Card>
    <Results e={e} votes={votes} people={data.people} lang={lang} t={t} readable={readable} score={score}/>
    {data.comments && <Card><h2>{t('comments')}</h2><Comments notes={data.comments} people={data.people} t={t} lang={lang}/></Card>}
  </>
}
