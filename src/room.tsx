import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { User } from 'firebase/auth'
import { changeEvent, copyInvite, deleteEvent, removeComment, saveComment, saveVote, watchComments, watchEvent, watchPeople, watchVotes } from './data'
import { dateOf, forget, forgetEvent, read, save, type SavedEvent } from './cache'
import { average, canReveal, characterCount, eventRating, missedCategories, nextCategory, ratedCategories,
  type EventData, type Member, type Note, type Vote } from './domain'
import { formatEventScore, formatScore, localized, type Key, type Lang, type Translate } from './i18n'
import { Card, DetailsForm, EventDate } from './controls'
import { Icon } from './icons'
import { PrizeConfetti } from './PrizeConfetti'

const categoryName = (e: EventData, id: string, t: Translate) => e.labels[id] ?? localized(id, t)
const SCORE_SAVE_DELAY_MS = 1500
type RoomProps = {
  id: string; user: User; online: boolean; t: Translate; lang: Lang; onDeleted: () => void;
  assessmentOpen: boolean; autoOpenAssessment: boolean; dismissedAssessment?: string
  onAssessmentChange: (open: boolean, dismissed?: string) => void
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
    if (live && !assessmentOpen && autoOpenAssessment && props.dismissedAssessment !== (e.assessmentId ?? 'initial')) onAssessmentChange(true)
    else if (!live && assessmentOpen) onAssessmentChange(false)
  }, [e, live, online, assessmentOpen, autoOpenAssessment, props.dismissedAssessment, onAssessmentChange])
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
  const deleteButton = e.host === user.uid && <button className="danger icon-button" aria-haspopup="dialog"
    aria-label={t('deleteEvent')} title={t('deleteEvent')} onClick={() => {
      deleteDialog.current?.showModal()
      cancelDelete.current?.focus()
    }}><Icon name="trash"/></button>
  return <>
    {deleteFailed && <p role="alert">{t('deleteEventFailed')}</p>}
    {e.deleting ? <Card><h1>{e.name}</h1>{deleteButton}</Card> : <LiveRoom {...props} event={e} deleteButton={deleteButton}/>}
    {e.host === user.uid && !(live && assessmentOpen) && <>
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
    </>}
  </>
}

function LiveRoom({ id, event: e, deleteButton, user, t, lang, assessmentOpen, onAssessmentChange }: RoomProps & { event: EventData; deleteButton: ReactNode }) {
  const [people, setPeople] = useState<Record<string, Member>>()
  const [votes, setVotes] = useState<Record<string, Vote[]>>({})
  const [groupVotes, setGroupVotes] = useState<Record<string, Vote[]>>({})
  const [celebration, setCelebration] = useState<string>()
  const finishCelebration = useCallback(() => setCelebration(undefined), [])
  const checkedReveals = useRef(new Set<string>())
  const [notes, setNotes] = useState<Note[]>()
  const [error, setError] = useState<Key>()
  const [busy, setBusy] = useState(false)
  const editDialog = useRef<HTMLDialogElement>(null)
  const [editing, setEditing] = useState(false)
  const [custom, setCustom] = useState('')
  const [addingCategory, setAddingCategory] = useState(false)
  const [categoryError, setCategoryError] = useState(false)
  const categoryDialog = useRef<HTMLDialogElement>(null)
  const categoryInput = useRef<HTMLInputElement>(null)
  const skipDialog = useRef<HTMLDialogElement>(null)
  const cancelSkip = useRef<HTMLButtonElement>(null)
  const [skipId, setSkipId] = useState<string>()
  const [skipError, setSkipError] = useState(false)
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
  const catchingUp = !active && e.phase !== 'finished' && e.phase !== 'lobby' && missed.length > 0
  const editorCategories = e.order.filter(cid => e.skipped?.includes(cid) || (catchingUp ? readable : eligible).includes(cid))
  const category = inAssessment
    ? (catchingUp ? missed[0] : e.phase === 'voting' && active ? e.current : undefined)
    : undefined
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
  useEffect(() => watchComments(id, setNotes), [id])
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 3000)
    return () => window.clearTimeout(timer)
  }, [copied])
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
  function confirmSkip() {
    setSkipId(e.current)
    setSkipError(false)
    skipDialog.current?.showModal()
    cancelSkip.current?.focus()
  }
  const skipModal = host && <dialog className="confirmation-dialog" ref={skipDialog}
    aria-labelledby="skip-category-title" aria-describedby="skip-category-description"
    onClose={() => setSkipId(undefined)}>
    {skipId && <div className="stack">
      <h2 id="skip-category-title">{t('skipCategory')}</h2>
      <strong>{categoryName(e, skipId, t)}</strong>
      <p id="skip-category-description">{t('confirmSkipCategory')}</p>
      {skipError && <p role="alert">{t('failed')}</p>}
      <div className="actions confirmation-actions">
        <button type="button" ref={cancelSkip} autoFocus disabled={busy}
          onClick={() => skipDialog.current?.close()}>{t('cancel')}</button>
        <button type="button" className="danger" disabled={busy} onClick={async () => {
          setBusy(true)
          setSkipError(false)
          try {
            await changeEvent(id, user, 'skipCategory', { category: skipId })
            skipDialog.current?.close()
            setSkipId(undefined)
          } catch { setSkipError(true) }
          finally { setBusy(false) }
        }}>{t('skipCategory')}</button>
      </div>
    </div>}
  </dialog>
  const skipCategory = host && <button className="assessment-skip" aria-haspopup="dialog" aria-label={t('skipCategory')} disabled={busy || addingCategory}
    onClick={confirmSkip}>{t('skipShort')}</button>
  const canAddCategory = host && Object.keys(e.labels).length < 10
  function openCategoryDialog() {
    setCustom('')
    setCategoryError(false)
    categoryDialog.current?.showModal()
    categoryInput.current?.focus()
  }
  const addCategory = canAddCategory && <button aria-haspopup="dialog" disabled={busy || addingCategory}
    onClick={openCategoryDialog}>{t('addNewCategory')}</button>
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
      value={(groupVotes[category] ?? votes[category])?.find(v => v.uid === user.uid)?.score} t={t}
      onSave={async score => {
        await saveVote(id, category, user, score)
        if (catchingUp) await changeEvent(id, user, 'activate')
      }}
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
          onClick={() => onAssessmentChange(false, e.assessmentId ?? 'initial')}><Icon name="close"/></button>
      </div>
      {error && <p className="notice" role="alert">{t(error)}</p>}
      {rating}
      {addCategoryDialog}
      {skipModal}
    </section>
  return <>
    <Card className="event-head">
      <EventHeader event={e} score={score} t={t} lang={lang}/>
    </Card>
    {host && <dialog className="confirmation-dialog edit-event" ref={editDialog}
      aria-labelledby="edit-event-title" onClose={() => setEditing(false)}>
      <div className="row">
        <h2 id="edit-event-title">{t('edit')}</h2>
        <button className="ghost icon-button" aria-label={t('closeRating')} onClick={() => editDialog.current?.close()}>
          <Icon name="close"/>
        </button>
      </div>
      {editing && <DetailsForm t={t} disabled={busy} existing={e} onCancel={() => editDialog.current?.close()}
        onSave={async details => {
          await changeEvent(id, user, 'details', { details })
          editDialog.current?.close()
        }}>
        {(e.members.length > 1 || e.blocked.length > 0) && <>
          <hr className="participant-divider"/>
          <h3>{t('people')}</h3>
          <small>{t('accessChanges')}</small>
          <ul className="clean participant-management">
            {[...e.members, ...e.blocked].filter(uid => uid !== user.uid).map(uid => <li className="row" key={uid}>
              <span>{people?.[uid]?.name ?? '…'}</span>
              {e.blocked.includes(uid)
                ? <button type="button" disabled={e.members.length >= 20} onClick={() => void action('restore', { target: uid })}>{t('restore')}</button>
                : <button type="button" onClick={() => { if (confirm(t('confirmRemove'))) void action('remove', { target: uid }) }}>{t('remove')}</button>}
            </li>)}
          </ul>
          {error && <p className="notice" role="alert">{t(error)}</p>}
        </>}
      </DetailsForm>}
    </dialog>}
    {!editing && error && <p className="notice" role="alert">{t(error)}</p>}
    {e.phase === 'lobby' && <Card>
      <h2>{t('categories')}</h2>
      <ul className="clean">{e.order.map(cid => <li key={cid}>{categoryName(e, cid, t)}</li>)}</ul>
      {host && !e.order.length && <p>{t('needCategory')}</p>}
    </Card>}
    {rating}
    {(eligible.length > 0 || !!e.skipped?.length || e.phase === 'finished') &&
      <Scores e={e} votes={groupVotes} people={people} t={t} lang={lang} readable={readable}>
        {canAddCategory && <button className="icon-button" aria-label={t('addCategory')} title={t('addCategory')}
          aria-haspopup="dialog" disabled={busy || addingCategory} onClick={openCategoryDialog}><Icon name="plus"/></button>}
        <ScoreEditor t={t} disabled={busy} categories={editorCategories.map(cid => ({
          id: cid, name: categoryName(e, cid, t), skipped: e.skipped?.includes(cid),
          score: groupVotes[cid]?.find(v => v.uid === user.uid)?.score,
        }))} onSave={(cid, score) => saveVote(id, cid, user, score)}
          onRemove={host ? cid => changeEvent(id, user, 'removeCategory', { category: cid }) : undefined}/>
      </Scores>}
    {addCategoryDialog}
    <section className="stack">
      <ParticipantTags members={e.members} people={people} t={t}/>
      {!host && active && e.phase !== 'finished' && <button disabled={busy} onClick={() => void action('leave')}>{t('leave')}</button>}
    </section>
    {notes && <Comments notes={notes} people={people} t={t} lang={lang}/>}
    <div className="event-actions" role="group" aria-label={t('eventActions')}>
      {copied && <p className="notice invite-feedback" role="status">{t('copied')}</p>}
      {invite && <div className="row notice invite-feedback">
        <input aria-label={t('invite')} readOnly value={invite} onFocus={ev => ev.target.select()}/>
        <button className="icon-button" aria-label={t('closeRating')} onClick={() => setInvite('')}><Icon name="close"/></button>
      </div>}
      {host && <>
        <button className="icon-button" aria-label={t('edit')} title={t('edit')} aria-haspopup="dialog"
          disabled={busy} onClick={() => {
            setError(undefined)
            setEditing(true)
            editDialog.current?.showModal()
          }}><Icon name="edit"/></button>
        <button className="icon-button" aria-label={t('invite')} title={t('invite')} disabled={busy}
          onClick={() => void run(async () => {
            setInvite(''); setCopied(false)
            const url = await copyInvite(id)
            try { await navigator.clipboard.writeText(url); setCopied(true) } catch { setInvite(url) }
          })}><Icon name="invite"/></button>
      </>}
      {(live || (host && (e.phase === 'lobby' || next))) && <button className="primary icon-button assessment-launch"
        aria-label={t(live ? 'openAssessment' : 'start')} title={t(live ? 'openAssessment' : 'start')}
        disabled={busy || !e.order.length} onClick={() => live ? onAssessmentChange(true) : void action('start')}>
        <Icon name="play"/>
      </button>}
      <CommentAction t={t} disabled={busy || !notes} own={notes?.find(note => note.uid === user.uid)}
        onSave={text => saveComment(id, user.uid, text)} onRemove={() => removeComment(id, user.uid)}/>
      {deleteButton}
    </div>
  </>
}

function EventHeader({ event, score, t, lang }: {
  event: EventData; score: number | null; t: Translate; lang: Lang
}) {
  return <>
    <div className="event-summary">
      <div className="row event-title"><h1>{event.name}</h1>
        {score !== null && <strong className="event-score" aria-label={t('overall') + ' ' + formatEventScore(score, lang)}>
          {formatEventScore(score, lang)}
        </strong>}
      </div>
      <div className="event-meta">
        <EventDate value={event.createdAt} lang={lang} t={t}/>
        {event.tags.map(tag => <span className="pill" key={tag}>{localized(tag, t)}</span>)}
      </div>
    </div>
    {event.link && <a className="event-link" href={event.link} title={event.link} rel="noopener noreferrer" target="_blank">{event.link}</a>}
  </>
}

function ScoreEditor({ t, categories, disabled, onSave, onRemove }: {
  t: Translate; categories: { id: string; name: string; score?: number; skipped?: boolean }[]; disabled: boolean
  onSave: (id: string, score: number) => Promise<void>
  onRemove?: (id: string) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const confirmation = useRef<HTMLDialogElement>(null)
  const [target, setTarget] = useState<{ id: string; name: string }>()
  const [removing, setRemoving] = useState(false)
  const [removeFailed, setRemoveFailed] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const [selectedId, setSelectedId] = useState<string>()
  const [pending, setPending] = useState<number>()
  const [failed, setFailed] = useState(false)
  const category = categories.find(item => item.id === selectedId && !item.skipped)
  const saving = pending !== undefined
  useEffect(() => {
    if (dialog.current?.open) {
      dialog.current.scrollTop = 0
      title.current?.focus({ preventScroll: true })
    }
  }, [selectedId])
  function showList() {
    setSelectedId(undefined)
    setFailed(false)
  }
  async function remove() {
    if (!onRemove || !target || removing) return
    setRemoving(true)
    setRemoveFailed(false)
    try {
      await onRemove(target.id)
      confirmation.current?.close()
      if (categories.length === 1) dialog.current?.close()
      else title.current?.focus({ preventScroll: true })
    } catch { setRemoveFailed(true) }
    finally { setRemoving(false) }
  }
  async function save(id: string, score: number) {
    if (saving) return
    setPending(score)
    setFailed(false)
    try {
      await onSave(id, score)
      showList()
    } catch { setFailed(true) }
    finally { setPending(undefined) }
  }
  return <>
    <button className="icon-button" aria-label={t('editScores')} title={t('editScores')} aria-haspopup="dialog"
      disabled={disabled || !categories.length} onClick={() => dialog.current?.showModal()}><Icon name="edit"/></button>
    <dialog className="confirmation-dialog" ref={dialog} aria-labelledby="edit-scores-title"
      onClose={showList} onCancel={event => { if (saving) event.preventDefault() }}>
      <div className="stack">
        <div className="row">
          {category && <button className="ghost icon-button" disabled={saving} aria-label={t('editScores')} onClick={showList}>
            <Icon name="back"/>
          </button>}
          <h2 id="edit-scores-title" ref={title} tabIndex={-1}>{category?.name ?? t('editScores')}</h2>
          <button className="ghost icon-button" disabled={saving} aria-label={t('closeRating')} onClick={() => dialog.current?.close()}>
            <Icon name="close"/>
          </button>
        </div>
        {category ? <div className="score-pad" role="group" aria-label={t('score')} aria-busy={saving}>
          {[10, 7, 8, 9, 4, 5, 6, 1, 2, 3, 0].map(n => <button key={n} disabled={saving}
            aria-pressed={(pending ?? category.score) === n} onClick={() => void save(category.id, n)}>{n}</button>)}
        </div> : categories.map(item => <div className="score-choice-row" key={item.id}>
          {item.skipped ? <div className="row score-choice skipped-choice">
            <span>{item.name}</span><small>{t('skippedCategory')}</small>
          </div> : <button className="row score-choice" onClick={() => setSelectedId(item.id)}>
            <span>{item.name}</span><strong>{item.score ?? '—'}</strong>
          </button>}
          {onRemove && <button className="danger icon-button" aria-haspopup="dialog"
            aria-label={t('removeCategory') + ' ' + item.name} title={t('removeCategory')} onClick={() => {
              setTarget(item)
              setRemoveFailed(false)
              confirmation.current?.showModal()
            }}><Icon name="trash"/></button>}
        </div>)}
        {saving && <p role="status">{t('savingScore')}</p>}
        {failed && <p role="alert">{t('failed')}</p>}
      </div>
    </dialog>
    {onRemove && <dialog className="confirmation-dialog" ref={confirmation} aria-labelledby="remove-category-title"
      aria-describedby="remove-category-name remove-category-description" onCancel={event => { if (removing) event.preventDefault() }}>
      <div className="stack">
        <h2 id="remove-category-title">{t('removeCategory')}</h2>
        <p id="remove-category-name"><strong>{target?.name}</strong></p>
        <p id="remove-category-description">{t('confirmRemoveCategory')}</p>
        {removeFailed && <p role="alert">{t('failed')}</p>}
        <div className="actions confirmation-actions">
          <button disabled={removing} onClick={() => confirmation.current?.close()}>{t('cancel')}</button>
          <button className="danger" disabled={removing} onClick={() => void remove()}>{t('removeCategory')}</button>
        </div>
      </div>
    </dialog>}
  </>
}

function Rating({ title, value, t, footer, onSave }: {
  title: string; value?: number; t: Translate; footer: (saving: boolean) => ReactNode;
  onSave: (v: number) => Promise<void>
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
      <div className="score-value">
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
    {footer(saving)}
  </Card>
}
function Scores({ e, votes, people, t, lang, readable, children }: {
  e: EventData; votes: Record<string, Vote[]>; people?: Record<string, Member>; t: Translate; lang: Lang; readable: string[];
  children?: ReactNode
}) {
  const categories = e.phase === 'finished' ? e.order : e.order.filter(cid => e.revealed.includes(cid) || e.skipped?.includes(cid))
  return <Card className="scores">
    <div className="row scores-heading">
      <h2>{t('scores')}</h2>
      {children && <div className="actions">{children}</div>}
    </div>
    {categories.map(cid => {
      const name = categoryName(e, cid, t)
      if (e.skipped?.includes(cid)) return <div className="row skipped-category" key={cid}>
        <span>{name}</span><span className="muted">{t('skippedCategory')}</span>
      </div>
      const ratings = readable.includes(cid) ? votes[cid] ?? [] : []
      return <details key={cid}>
        <summary>
          <strong className="category-score">{formatScore(average(ratings.map(v => v.score)), lang)}</strong>
          <span>{name}</span>
        </summary>
        <div className="score-breakdown">
          {ratings.length ? <ul className="chips">{ratings.map(v =>
            <li className="pill" key={v.uid}>{people?.[v.uid]?.name ?? '…'} <strong>{v.score}</strong></li>
          )}</ul> : <p className="muted">{t('pending')}</p>}
        </div>
      </details>
    })}
  </Card>
}

function CommentAction({ own, disabled, t, onSave, onRemove }: {
  own?: Note; disabled: boolean; t: Translate; onSave: (text: string) => Promise<void>; onRemove: () => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const confirmation = useRef<HTMLDialogElement>(null)
  const commentInput = useRef<HTMLTextAreaElement>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [removeFailed, setRemoveFailed] = useState(false)
  const count = characterCount(draft)
  const label = t(own ? 'editComment' : 'addComment')
  return <>
    <button className="icon-button" aria-label={label} title={label} aria-haspopup="dialog" disabled={disabled}
      onClick={() => {
        setDraft(own?.text ?? '')
        setFailed(false)
        dialog.current?.showModal()
        commentInput.current?.focus()
      }}><Icon name={own ? 'editComment' : 'addComment'}/></button>
    <dialog className="confirmation-dialog edit-event" ref={dialog} aria-labelledby="comment-title"
      onCancel={ev => { if (saving) ev.preventDefault() }}>
      <div className="row">
        <h2 id="comment-title">{label}</h2>
        {own && <button type="button" className="danger icon-button" aria-label={t('removeComment')}
          title={t('removeComment')} aria-haspopup="dialog" disabled={saving}
          onClick={() => {
            setRemoveFailed(false)
            confirmation.current?.showModal()
          }}><Icon name="trash"/></button>}
      </div>
      <form className="stack" onSubmit={async ev => {
        ev.preventDefault()
        if (saving || count > 500 || !draft.trim()) return
        setSaving(true); setFailed(false)
        try {
          await onSave(draft.trim())
          dialog.current?.close()
        } catch { setFailed(true) }
        finally { setSaving(false) }
      }}>
        <textarea ref={commentInput} rows={4} value={draft} onChange={ev => setDraft(ev.target.value)}
          aria-label={t('comment')} aria-describedby="comment-limit"/>
        <span id="comment-limit" className={count > 500 ? 'limit-error' : 'muted'}>{count}/500</span>
        {failed && <p role="alert">{t('failed')}</p>}
        <div className="actions"><button className="primary" disabled={saving || count > 500 || !draft.trim()}>{t('save')}</button>
          <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>{t('cancel')}</button></div>
      </form>
    </dialog>
    <dialog className="confirmation-dialog" ref={confirmation} aria-labelledby="remove-comment-title"
      aria-describedby="remove-comment-description" onCancel={ev => { if (saving) ev.preventDefault() }}>
      <div className="stack">
        <h2 id="remove-comment-title">{t('removeComment')}</h2>
        <p id="remove-comment-description">{t('confirmRemoveComment')}</p>
        {removeFailed && <p role="alert">{t('failed')}</p>}
        <div className="actions confirmation-actions">
          <button disabled={saving} onClick={() => confirmation.current?.close()}>{t('cancel')}</button>
          <button className="danger" disabled={saving} onClick={async () => {
            if (saving) return
            setSaving(true)
            setRemoveFailed(false)
            try {
              await onRemove()
              confirmation.current?.close()
              dialog.current?.close()
            } catch { setRemoveFailed(true) }
            finally { setSaving(false) }
          }}>{t('removeComment')}</button>
        </div>
      </div>
    </dialog>
  </>
}

function ParticipantTags({ members, people, t }: { members: string[]; people?: Record<string, Member>; t: Translate }) {
  return <ul className="chips participants" aria-label={t('people')}>
    {members.map(uid => <li className="pill" key={uid}>{people?.[uid]?.name ?? '…'}</li>)}
  </ul>
}

function Comments({ notes, people, t, lang }: {
  notes: Note[]; people?: Record<string, Member>; t: Translate; lang: Lang
}) {
  const formatter = new Intl.DateTimeFormat(lang === 'uk' ? 'uk-UA' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })
  return <>
    {notes.map(n => {
      const created = dateOf(n.createdAt)
      const updated = dateOf(n.updatedAt)
      const edited = Boolean(created && updated && updated.getTime() > created.getTime())
      const timestamp = edited ? updated : created
      return <article className="card comment" key={n.uid}>
        <strong>{people?.[n.uid]?.name ?? '…'}</strong>
        <p>{n.text}</p>
        {timestamp && <small>{t(edited ? 'edited' : 'created')} <time dateTime={timestamp.toISOString()}>
          {formatter.format(timestamp)}
        </time></small>}
      </article>
    })}
  </>
}

function OfflineRoom({ data, t, lang }: { data: SavedEvent; t: Translate; lang: Lang }) {
  const e = data.event
  const votes = data.votes ?? {}
  const readable = Object.keys(votes)
  const score = eventRating(e, votes, readable)
  return <>
    <Card className="event-head"><EventHeader event={e} score={score} t={t} lang={lang}/></Card>
    <Scores e={e} votes={votes} people={data.people} lang={lang} t={t} readable={readable}/>
    <ParticipantTags members={e.members} people={data.people} t={t}/>
    {data.comments && <Comments notes={data.comments} people={data.people} t={t} lang={lang}/>}
  </>
}
