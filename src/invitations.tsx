import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { User } from 'firebase/auth'
import {
  acceptInvitation, copyInvite, declineInvitation, removeFriend, sendInvitation, watchDeleted,
  watchFriendName, watchFriends, watchInvitations, type Friendship, type Invitation,
} from './data'
import { Card } from './controls'
import { Icon } from './icons'
import type { Key, Translate } from './i18n'

function useFriends(uid: string | undefined) {
  const [friends, setFriends] = useState<Friendship[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (uid) return watchFriends(uid, setFriends, () => setFailed(true))
  }, [uid])
  return { friends, failed }
}

function FriendName({ uid, t }: { uid: string; t: Translate }) {
  const [name, setName] = useState('')
  useEffect(() => watchFriendName(uid, setName, () => setName('')), [uid])
  return <strong>{name || t('friend')}</strong>
}

const other = (friend: Friendship, uid: string) => friend.users.find(id => id !== uid)!

export function FriendsPage({ uid, online, t }: { uid: string; online: boolean; t: Translate }) {
  const { friends, failed } = useFriends(uid)
  const [selected, setSelected] = useState<Friendship>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const active = friends?.filter(friend => friend.active)
  return <Card>
    <h1>{t('friends')}</h1>
    {failed ? <p role="alert">{t('invitationLoadFailed')}</p> : !active ? <p role="status">{t('loading')}</p>
      : !active.length ? <p>{t('noFriends')}</p> : <ul className="invitation-list">
        {active.map(friend => <li key={friend.id} className="row">
          <FriendName uid={other(friend, uid)} t={t}/>
          <button disabled={!online} onClick={() => {
            setSelected(friend)
            setError(false)
            dialog.current?.showModal()
          }}>{t('removeFriend')}</button>
        </li>)}
      </ul>}
    <dialog ref={dialog} className="confirmation-dialog" aria-label={t('removeFriend')}>
      <h2>{t('removeFriend')}</h2>
      {selected && <FriendName key={selected.id} uid={other(selected, uid)} t={t}/>}
      <p>{t('removeFriendDetails')}</p>
      {error && <p role="alert">{t('invitationActionFailed')}</p>}
      <div className="row">
        <button autoFocus onClick={() => dialog.current?.close()}>{t('cancel')}</button>
        <button disabled={!online || busy} onClick={async () => {
          if (!selected) return
          setBusy(true)
          setError(false)
          try {
            await removeFriend(selected)
            dialog.current?.close()
          } catch { setError(true) } finally { setBusy(false) }
        }}>{t('removeFriend')}</button>
      </div>
    </dialog>
  </Card>
}

export function InviteControl({ user, id, members, disabled, t }: {
  user: User; id: string; members: string[]; disabled: boolean; t: Translate
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  return <>
    <button className="icon-button" aria-label={t('inviteFriends')} title={t('inviteFriends')} aria-haspopup="dialog"
      disabled={disabled} onClick={() => { setOpen(true); dialog.current?.showModal() }}>
      <Icon name="invite"/>
    </button>
    <dialog ref={dialog} className="confirmation-dialog invitation-dialog" aria-label={t('inviteFriends')} onClose={() => setOpen(false)}>
      <div className="row"><h2>{t('inviteFriends')}</h2>
        <button autoFocus className="ghost icon-button" aria-label={t('dismiss')} onClick={() => dialog.current?.close()}>
          <Icon name="close"/>
        </button>
      </div>
      {open && <InviteOptions user={user} id={id} members={members} disabled={disabled} t={t}/>}
    </dialog>
  </>
}

function InviteOptions({ user, id, members, disabled, t }: {
  user: User; id: string; members: string[]; disabled: boolean; t: Translate
}) {
  const { friends, failed } = useFriends(user.uid)
  const [attempts, setAttempts] = useState<Invitation[]>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [copied, setCopied] = useState(false)
  const [url, setUrl] = useState('')
  useEffect(() => watchInvitations(user.uid, setAttempts, () => setLoadFailed(true), id), [user.uid, id])
  const active = friends?.filter(friend => friend.active)
  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError(false)
    try { await action() } catch { setError(true) } finally { setBusy(false) }
  }
  return <>
    <button disabled={busy || disabled} onClick={() => void run(async () => {
      setCopied(false)
      setUrl('')
      const link = await copyInvite(id, user)
      try { await navigator.clipboard.writeText(link); setCopied(true) }
      catch { setUrl(link) }
    })}>{t('invite')}</button>
    {copied && <p role="status">{t('copied')}</p>}
    {url && <input className="invitation-link" aria-label={t('invite')} readOnly value={url} onFocus={e => e.target.select()}/>}
    {error && <p role="alert">{t('invitationActionFailed')}</p>}
    <h3>{t('friends')}</h3>
    {failed || loadFailed ? <p role="alert">{t('invitationLoadFailed')}</p>
      : !active || !attempts ? <p role="status">{t('loading')}</p>
      : !active.length ? <p>{t('noFriends')}</p> : <ul className="invitation-list">
        {active.map(friend => {
          const uid = other(friend, user.uid)
          const latest = attempts.find(a => a.recipient === uid && a.version === friend.version)
          const joined = members.includes(uid)
          const state = joined ? 'joined' : latest?.status === 'pending' ? 'invitationPending'
            : latest?.status === 'declined' ? 'inviteAgain' : 'inviteFriend'
          return <li key={friend.id} className="row">
            <FriendName uid={uid} t={t}/>
            <button disabled={joined || latest?.status === 'pending' || busy || disabled}
              onClick={() => void run(() => sendInvitation(id, user.uid, uid))}>{t(state)}</button>
          </li>
        })}
      </ul>}
  </>
}

type Status = 'pending' | 'accepted' | 'declined' | 'canceled' | 'unavailable'
const statusLabel: Record<Status, Key> = {
  pending: 'invitationPending', accepted: 'invitationAccepted', declined: 'invitationDeclined',
  canceled: 'invitationCanceled', unavailable: 'invitationUnavailable',
}

type NotificationEntry = { invitation: Invitation; status: Status }
const NotificationsContext = createContext<{
  entries: NotificationEntry[]; pendingCount: number; ready: boolean; failed: boolean
}>({ entries: [], pendingCount: 0, ready: false, failed: false })

export function NotificationsProvider({ uid, children }: { uid?: string; children: ReactNode }) {
  const { friends, failed } = useFriends(uid)
  const [attempts, setAttempts] = useState<Invitation[]>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [availability, setAvailability] = useState<Record<string, boolean>>({})
  useEffect(() => {
    if (uid) return watchInvitations(uid, setAttempts, () => setLoadFailed(true))
  }, [uid])
  const pendingEventIds = [...new Set(attempts?.filter(a => a.status === 'pending').map(a => a.eventId))].sort().join(',')
  useEffect(() => {
    if (!pendingEventIds) return
    const stops = pendingEventIds.split(',').map(id => watchDeleted(id,
      deleted => setAvailability(previous => ({ ...previous, [id]: !deleted })),
      () => setLoadFailed(true)))
    return () => stops.forEach(stop => stop())
  }, [pendingEventIds])
  const ready = friends && attempts && attempts.every(a => a.status !== 'pending' || a.eventId in availability)
  function status(a: Invitation): Status {
    if (a.status !== 'pending') return a.status
    if (!friends?.some(f => f.id === a.pair && f.active && f.version === a.version)) return 'canceled'
    return availability[a.eventId] ? 'pending' : 'unavailable'
  }
  const entries = ready ? attempts.map(invitation => ({ invitation, status: status(invitation) })) : []
  return <NotificationsContext.Provider value={{
    entries, pendingCount: entries.filter(entry => entry.status === 'pending').length,
    ready: !!ready, failed: failed || loadFailed,
  }}>{children}</NotificationsContext.Provider>
}

export function NotificationBell({ current, onOpen, t }: { current: boolean; onOpen: () => void; t: Translate }) {
  const { pendingCount } = useContext(NotificationsContext)
  const countId = useId()
  return <button className="ghost icon-button notification-button" aria-label={t('notifications')} title={t('notifications')}
    aria-current={current ? 'page' : undefined} aria-describedby={pendingCount ? countId : undefined} onClick={onOpen}>
    <Icon name="bell"/>
    {pendingCount > 0 && <span className="notification-badge" id={countId}>{pendingCount}</span>}
  </button>
}

export function NotificationsPage({ user, online, t, onJoined }: {
  user: User; online: boolean; t: Translate; onJoined: (id: string) => void
}) {
  const { entries, ready, failed } = useContext(NotificationsContext)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  async function respond(attempt: Invitation, accept: boolean) {
    setBusy(attempt.id)
    setError('')
    try {
      if (accept) {
        await acceptInvitation(attempt, user)
        onJoined(attempt.eventId)
      } else await declineInvitation(attempt)
    } catch { setError(attempt.id) } finally { setBusy('') }
  }
  function renderAttempt({ invitation, status }: NotificationEntry) {
    return <li key={invitation.id} className="notification-item">
      <div className="notification-details">
        <div className="notification-event">
          <h2>{invitation.title}</h2>
          <p>{t('invitedBy')} <strong>{invitation.hostName}</strong></p>
        </div>
        <span className="notification-status" data-status={status}>{t(statusLabel[status])}</span>
      </div>
      {status === 'pending' && <div className="notification-actions">
        <button disabled={!online || !!busy} onClick={() => void respond(invitation, false)}>
          <Icon name="close"/>{t('declineInvitation')}
        </button>
        <button className="primary" disabled={!online || !!busy} onClick={() => void respond(invitation, true)}>
          <Icon name="check"/>{t('acceptInvitation')}
        </button>
      </div>}
      {error === invitation.id && <p role="alert">{t('invitationActionFailed')}</p>}
    </li>
  }
  return <section className="notifications-page" aria-labelledby="notifications-title">
    <h1 id="notifications-title">{t('notifications')}</h1>
    {failed ? <p role="alert">{t('invitationLoadFailed')}</p> : !ready ? <p role="status">{t('loading')}</p>
      : entries.length ? <ul className="notification-list">{entries.map(renderAttempt)}</ul>
      : <p className="muted">{t('noInvitations')}</p>}
  </section>
}
