import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { User } from 'firebase/auth'
import { changeEvent, copyInvite, deleteEvent, saveComment, saveVote, watchComments, watchEvent, watchPeople, watchVotes } from './data'
import { dateOf, forget, forgetEvent, read, save, type SavedEvent } from './cache'
import { average, canReveal, characterCount, defaults, eventRating, missedCategories, nextCategory, ratedCategories,
  type EventData, type Member, type Note, type Vote } from './domain'
import { formatScore, localized, type Key, type Lang, type Translate } from './i18n'
import { Card, DetailsForm } from './controls'
import { Icon } from './icons'
import { PrizeConfetti } from './PrizeConfetti'

const categoryName = (e: EventData, id: string, t: Translate) => e.labels[id] ?? localized(id, t)
const SCORE_SAVE_DELAY_MS = 1500
type RoomProps = {
  id: string; user: User; online: boolean; t: Translate; lang: Lang; onDeleted: () => void;
  assessmentOpen: boolean; autoOpenAssessment: boolean; onAssessmentChange: (open: boolean, dismissed?: boolean) => void
}
const isLive = (event: EventData) => event.phase === 'voting' || event.phase === 'revealed'

export function EventRoom(props: RoomProps) {
  const { id, user, online, t, onDeleted, assessmentOpen, autoOpenAssessment, onAssessmentChange } = props
  const [e, setEvent] = useState<EventData>()
  const [failed, setFailed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)
  const deleteDialog = useRef<HTMLDialogElement>(null)
  const cancelDelete = useRef<HTMLButtonElement>(null)
  const live = Boolean(e && !e.deleting && isLive(e))
  useEffect(() => {
    if (!e || !online) return
    if (live && !assessmentOpen && autoOpenAssessment) onAssessmentChange(true)
    else if (!live && assessmentOpen) onAssessmentChange(false)
  }, [e, live, online, assessmentOpen, autoOpenAssessment, onAssessmentChange])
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
    {e.host === user.uid && !(live && assessmentOpen) && <Card>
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

function LiveRoom({ id, event: e, user, t, lang, assessmentOpen, onAssessmentChange }: RoomProps & { event: EventData }) {
  const [people, setPeople] = useState<Record<string, Member>>()
  const [votes, setVotes] = useState<Record<string, Vote[]>>({})
  const [groupVotes, setGroupVotes] = useState<Record<string, Vote[]>>({})
  const [celebration, setCelebration] = useState<string>()
  const finishCelebration = useCallback(() => setCelebration(undefined), [])
  const checkedReveals = useRef(new Set<string>())
  const [notes, setNotes] = useState<Note[]>()
  const [error, setError] = useState<Key>()
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [showPeople, setShowPeople] = useState(e.phase === 'lobby')
  const [showComments, setShowComments] = useState(e.phase === 'finished')
  const [selectedCategory, setSelectedCategory] = useState<string>()
  const [custom, setCustom] = useState('')
  const [addingCategory, setAddingCategory] = useState(false)
  const [categoryError, setCategoryError] = useState(false)
  const categoryDialog = useRef<HTMLDialogElement>(null)
  const categoryInput = useRef<HTMLInputElement>(null)
  const categoryChangeDialog = useRef<HTMLDialogElement>(null)
  const cancelCategoryChange = useRef<HTMLButtonElement>(null)
  const [categoryChange, setCategoryChange] = useState<{ mode: 'skipCategory' | 'removeCategory'; id: string }>()
  const [categoryChangeError, setCategoryChangeError] = useState(false)
  const [invite, setInvite] = useState('')
  const [copied, setCopied] = useState(false)
  const host = e.host === user.uid
  const active = e.active.includes(user.uid)
  const done = people?.[user.uid]?.done
  const missed = done ? missedCategories(e, done) : []
  const next = nextCategory(e)
  const eligible = (e.phase === 'finished' ? e.order : e.revealed).filter(cid => !e.skipped?.includes(cid))
  const readable = eligible.filter(cid => done?.includes(cid))
  const score = eventRating(e, groupVotes, readable)
  const live = isLive(e)
  const inAssessment = live && assessmentOpen
  const revealedVotes = e.phase === 'revealed' && readable.includes(e.current) ? groupVotes[e.current] : undefined
  const selected = !inAssessment && selectedCategory && eligible.includes(selectedCategory) ? selectedCategory : undefined
  const catchingUp = !active && e.phase !== 'finished' && e.phase !== 'lobby' && missed.length > 0
  const category = inAssessment
    ? (catchingUp ? missed[0] : e.phase === 'voting' && active ? e.current : undefined)
    : selected
  const listenIds = [...new Set([...readable, ...(category ? [category] : [])])].sort().join('|')
  const groupIds = readable.join('|')
  const cacheKey = 'event:' + id
  useEffect(() => {
    if (inAssessment) window.scrollTo(0, 0)
  }, [inAssessment, e.current])
  useEffect(() => {
    if (!inAssessment) {
      setCelebration(undefined)
      return
    }
    if (catchingUp || !revealedVotes?.length || checkedReveals.current.has(e.current)) return
    // Only consider the first complete set of revealed scores for this round.
    if (!e.active.every(uid => revealedVotes.some(vote => vote.uid === uid))) return
    checkedReveals.current.add(e.current)
    if (revealedVotes.every(vote => vote.score === revealedVotes[0].score)) setCelebration(e.current)
  }, [inAssessment, catchingUp, revealedVotes, e.current, e.active])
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
    const savedVotes = Object.fromEntries(Object.entries(previous?.votes ?? {})
      .filter(([cid]) => e.order.includes(cid) && !e.skipped?.includes(cid)))
    for (const cid of readable) if (groupVotes[cid]) savedVotes[cid] = groupVotes[cid]
    save(user.uid, cacheKey, { event: e, people: people ?? previous?.people, votes: savedVotes, comments: notes ?? previous?.comments })
    if (score !== null) save(user.uid, 'score:' + id, score)
    else if (e.phase === 'finished' && !ratedCategories(e).length) forget(user.uid, 'score:' + id)
  }, [e, people, groupVotes, notes, user.uid, id, cacheKey, groupIds, score])

  async function run(work: () => Promise<unknown>, failure: Key = 'failed') {
    setBusy(true); setError(undefined)
    try { await work() } catch { setError(failure) } finally { setBusy(false) }
  }
  const action = (...args: Parameters<typeof changeEvent> extends [string, User, ...infer A] ? A : never) =>
    run(() => changeEvent(id, user, ...args), args[0] === 'restore' ? 'restoreError' : 'failed')
  function askAboutCategory(mode: 'skipCategory' | 'removeCategory', id: string) {
    setCategoryChange({ mode, id })
    setCategoryChangeError(false)
    categoryChangeDialog.current?.showModal()
    cancelCategoryChange.current?.focus()
  }
  const categoryChangeModal = host && <dialog className="confirmation-dialog" ref={categoryChangeDialog}
    aria-labelledby="change-category-title" aria-describedby="change-category-description"
    onClose={() => setCategoryChange(undefined)}>
    {categoryChange && <div className="stack">
      <h2 id="change-category-title">{t(categoryChange.mode)}</h2>
      <strong>{categoryName(e, categoryChange.id, t)}</strong>
      <p id="change-category-description">{t(categoryChange.mode === 'skipCategory' ? 'confirmSkipCategory' : 'confirmRemoveCategory')}</p>
      {categoryChangeError && <p role="alert">{t('failed')}</p>}
      <div className="actions confirmation-actions">
        <button type="button" ref={cancelCategoryChange} autoFocus disabled={busy}
          onClick={() => categoryChangeDialog.current?.close()}>{t('cancel')}</button>
        <button type="button" className="danger" disabled={busy} onClick={async () => {
          setBusy(true)
          setCategoryChangeError(false)
          try {
            await changeEvent(id, user, categoryChange.mode, { category: categoryChange.id })
            categoryChangeDialog.current?.close()
            setCategoryChange(undefined)
          } catch { setCategoryChangeError(true) }
          finally { setBusy(false) }
        }}>{t(categoryChange.mode)}</button>
      </div>
    </div>}
  </dialog>
  const skipCategory = host && <button className="assessment-skip" aria-haspopup="dialog" aria-label={t('skipCategory')} disabled={busy || addingCategory}
    onClick={() => askAboutCategory('skipCategory', e.current)}>{t('skipShort')}</button>
  const canAddCategory = host && Object.keys(e.labels).length < 10
  const addCategory = canAddCategory && <button aria-haspopup="dialog" disabled={busy || addingCategory} onClick={() => {
    setCustom('')
    setCategoryError(false)
    categoryDialog.current?.showModal()
    categoryInput.current?.focus()
  }}>{t('addNewCategory')}</button>
  const addCategoryDialog = canAddCategory && <dialog className="confirmation-dialog" ref={categoryDialog}
    aria-labelledby="add-category-title">
    <form className="stack" onSubmit={async (event: FormEvent) => {
      event.preventDefault()
      if (addingCategory || !custom.trim()) return
      setAddingCategory(true)
      setCategoryError(false)
      try {
        await changeEvent(id, user, 'category', { label: custom.trim() })
        categoryDialog.current?.close()
      } catch { setCategoryError(true) }
      finally { setAddingCategory(false) }
    }}>
      <h2 id="add-category-title">{t('addNewCategory')}</h2>
      <label>{t('categoryName')}<input ref={categoryInput} value={custom} onChange={event => setCustom(event.target.value)}
        maxLength={60} required disabled={addingCategory}/></label>
      {categoryError && <p role="alert">{t('failed')}</p>}
      <div className="actions confirmation-actions">
        <button type="button" disabled={addingCategory} onClick={() => categoryDialog.current?.close()}>{t('cancel')}</button>
        <button className="primary" disabled={addingCategory || !custom.trim()}>{t('addCategory')}</button>
      </div>
    </form>
  </dialog>
  const rating = <>
    {(inAssessment || e.phase === 'lobby') && !active && !catchingUp && done && <Card>
      {e.phase === 'revealed' && <p>{t('revealed')}</p>}
      <button className="primary" disabled={busy} onClick={() => void action('activate')}>{t('enter')}</button>
    </Card>}
    {inAssessment && catchingUp && <p className="notice" role="status">{t('catchup')} · {missed.length}</p>}
    {category && <Rating key={category} title={categoryName(e, category, t)}
      value={(groupVotes[category] ?? votes[category])?.find(v => v.uid === user.uid)?.score} t={t} showIcon={!inAssessment}
      onSave={async score => {
        await saveVote(id, category, user, score)
        if (catchingUp && !selected) await changeEvent(id, user, 'activate')
      }}
      onClose={selected ? () => setSelectedCategory(undefined) : undefined}
      footer={saving => active && e.phase === 'voting' && category === e.current ? <>
        <p className="muted" role="status">{e.active.filter(uid => e.ready.includes(uid)).length}/{e.active.length} {t('voted')}</p>
        <progress max={e.active.length} value={e.active.filter(uid => e.ready.includes(uid)).length} aria-label={t('voted')}/>
        {host ? <div className="assessment-actions">
          {skipCategory}
          {addCategory}
          <button className="primary" disabled={!canReveal(e) || busy || saving || addingCategory}
            onClick={() => void action('reveal', { category })}>{t('reveal')}</button>
        </div>
          : done?.includes(category) && <p>{t('wait')}</p>}
      </> : null}/>}
    {inAssessment && e.phase === 'revealed' && !catchingUp && <section className="assessment-results">
      <h2>{categoryName(e, e.current, t)}</h2>
      {revealedVotes?.length ? <ul className="assessment-scorecards">
          {revealedVotes.map(vote => <li className="card assessment-scorecard" key={vote.uid}>
            <span>{people?.[vote.uid]?.name ?? '…'}</span>
            <strong>{vote.score}</strong>
          </li>)}
        </ul> : readable.includes(e.current) ? <p role="status">{t('loading')}</p> : null}
      {celebration === e.current && <PrizeConfetti key={e.current} onFinish={finishCelebration}/>}
      {host ? <div className="assessment-actions">
        {skipCategory}
        {addCategory}
        <button className="primary" disabled={busy || addingCategory} onClick={() => void action('advance', { category: e.current })}>
          {t(next ? 'next' : 'finish')}</button>
      </div> : <p className="muted">{t('revealed')}</p>}
    </section>}
  </>
  if (inAssessment) return <section className="live-assessment" aria-label={t('voting')}>
      <div className="row live-heading"><h1>{e.name}</h1>
        <button className="ghost icon-button" aria-label={t('closeAssessment')} title={t('closeAssessment')}
          onClick={() => onAssessmentChange(false, true)}><Icon name="close"/></button>
      </div>
      {error && <p className="notice" role="alert">{t(error)}</p>}
      {rating}
      {addCategoryDialog}
      {categoryChangeModal}
    </section>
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
      {editing && host && e.phase !== 'lobby' && defaults.some(cid => e.order.includes(cid)) && <div className="stack">
        <h2>{t('defaultCategories')}</h2>
        <ul className="clean">{defaults.filter(cid => e.order.includes(cid)).map(cid => <li className="row" key={cid}>
          <span>{categoryName(e, cid, t)}</span>
          <button type="button" className="danger" disabled={busy} aria-haspopup="dialog"
            aria-label={t('removeCategory') + ' ' + categoryName(e, cid, t)}
            onClick={() => askAboutCategory('removeCategory', cid)}>{t('removeCategory')}</button>
        </li>)}</ul>
      </div>}
    </Card>
    {live && <button className="primary open-assessment-dock" onClick={() => onAssessmentChange(true)}>
      {t('openAssessment')}
    </button>}
    {error && <p className="notice" role="alert">{t(error)}</p>}
    {e.phase === 'lobby' && <Card>
      <h2>{t('categories')}</h2>
      <ul className="clean">{e.order.map(cid => <li key={cid}>{categoryName(e, cid, t)}</li>)}</ul>
      {host && !e.order.length && <p>{t('needCategory')}</p>}
      {host && <button className="primary" disabled={busy || !e.order.length} onClick={() => void action('start')}>{t('start')}</button>}
    </Card>}
    {rating}
    {(eligible.length > 0 || !!e.skipped?.length) && <Results e={e} votes={groupVotes} people={people} t={t} lang={lang}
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
    {categoryChangeModal}
  </>
}

function EventTitle({ name, score, t, lang }: { name: string; score: number | null; t: Translate; lang: Lang }) {
  return <div className="row event-title"><h1>{name}</h1>
    {score !== null && <strong className="event-score" aria-label={t('overall') + ' ' + formatScore(score, lang)}>
      {formatScore(score, lang)}
    </strong>}
  </div>
}

function Rating({ title, value, t, footer, onSave, onClose, showIcon }: {
  title: string; value?: number; t: Translate; footer: (saving: boolean) => ReactNode;
  onSave: (v: number) => Promise<void>; onClose?: () => void; showIcon: boolean
}) {
  const [draft, setDraft] = useState<number>()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const saveTimer = useRef<number | undefined>(undefined)
  const queued = useRef<number | undefined>(undefined)
  const writing = useRef(false)
  const dragging = useRef(false)
  const selected = draft ?? value
  async function saveQueuedScores() {
    if (writing.current) return
    writing.current = true
    try {
      while (queued.current !== undefined) {
        const next = queued.current
        queued.current = undefined
        try { await onSave(next) }
        catch {
          if (queued.current === undefined && saveTimer.current === undefined) {
            setDraft(undefined)
            setFailed(true)
          }
        }
      }
    } finally {
      writing.current = false
      setSaving(saveTimer.current !== undefined)
    }
  }
  function select(score: number) {
    setDraft(score)
    setFailed(false)
    setSaving(true)
    queued.current = undefined
    window.clearTimeout(saveTimer.current)
    // Keep the final scheduled selection if the host advances and this control unmounts.
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = undefined
      queued.current = score
      void saveQueuedScores()
    }, SCORE_SAVE_DELAY_MS)
  }
  return <Card className="rating">
    <h2>{title}</h2>
    <div className="rating-body">
      <div className="score-value">{showIcon && <img alt="" src="/mark.svg" width="106" height="106"/>}
        <output aria-live="polite">{selected ?? '—'}</output>
        <div className="score-caption">
          <span className="muted">{t(selected === undefined ? 'choose' : 'score')}</span>
          <span className="score-save-status" role="status">{saving && <>
            <span className="score-spinner" aria-hidden="true"/>
            <span className="visually-hidden">{t('savingScore')}</span>
          </>}</span>
        </div>
      </div>
      <div className="scale" role="group" aria-label={t('score')}>
        {Array.from({ length: 11 }, (_, i) => 10 - i).map(n => <button key={n} type="button"
          aria-pressed={selected === n} onClick={() => void select(n)}>{n}</button>)}
      </div>
      <div className="slider-control">
        <span className="slider-arrow" aria-hidden="true" style={{ gridRow: 11 - (selected ?? 0) }}/>
        <input type="range" className="score-slider" value={selected ?? 0} min={0} max={10} step={1}
          aria-label={t('scoreSlider')} aria-orientation="vertical"
          onPointerDown={event => { dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId) }}
          onChange={event => {
            const score = Number(event.currentTarget.value)
            if (dragging.current) setDraft(score)
            else void select(score)
          }}
          onPointerUp={event => {
            dragging.current = false
            void select(Number(event.currentTarget.value))
          }}
          onPointerCancel={() => { dragging.current = false; setDraft(undefined) }}/>
      </div>
    </div>
    {failed && <p role="alert">{t('failed')}</p>}
    {onClose && <button disabled={saving} onClick={onClose}>{t('closeRating')}</button>}
    {footer(saving)}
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
  const categories = e.phase === 'finished' ? e.order : e.order.filter(cid => e.revealed.includes(cid) || e.skipped?.includes(cid))
  return <Card><h2>{t('results')}</h2>
    {score !== null && <p className="total">{t('overall')} <strong>{formatScore(score, lang)}</strong></p>}
    {categories.map(cid => e.skipped?.includes(cid) ? <div className="row skipped-category" key={cid}>
      <span>{categoryName(e, cid, t)}</span><span className="muted">{t('skippedCategory')}</span>
    </div> : <details key={cid}><summary><span>{categoryName(e, cid, t)}</span>
      <span>{readable.includes(cid) ? formatScore(average((votes[cid] ?? []).map(v => v.score)), lang) : '—'}</span>
    </summary>{readable.includes(cid) ? <VoteList votes={votes[cid] ?? []} people={people} t={t} lang={lang}/> : <p>{t('pending')}</p>}
      {select && canSelect?.(cid) && <button onClick={() => { select(cid); window.scrollTo({ top: 0 }) }}>{t('editScore')}</button>}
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
