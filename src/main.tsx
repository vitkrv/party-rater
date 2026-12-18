import { Fragment, StrictMode, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { getRedirectResult, onAuthStateChanged, signOut, type User } from 'firebase/auth'
import { auth, createEvent, fetchEventRating, getLinkInvitation, joinEvent, login, saveDisplayName, saveTheme, shortCode, usesPopupLogin,
  validateCachedAccess, watchHistory, watchPreferences, type Preferences } from './data'
import { eventTypeOf, type EventData } from './domain'
import { dateOf, forget, forgetEvent, read, save, savedEventIds, setTrusted, trusted } from './cache'
import { formatEventScore, translator, type Key, type Lang, type Translate } from './i18n'
import { EventRoom } from './room'
import { FriendsPage, NotificationBell, NotificationsPage, NotificationsProvider } from './invitations'
import { Card, DetailsForm, EventDate } from './controls'
import { Icon } from './icons'
import { Logo, updateFavicon } from './Logo'
import { defaultTheme, resolveTheme, themeOptions, type ThemeId } from './themes'

const validId = /^[A-Za-z0-9]{20}$/
const isOnline = () => navigator.onLine

function useVisualViewport() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const style = document.documentElement.style
    // Mobile keyboards can shrink and pan the visible area without resizing the page.
    const update = () => {
      style.setProperty('--viewport-top', `${viewport.offsetTop}px`)
      style.setProperty('--viewport-height', `${viewport.height}px`)
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      style.removeProperty('--viewport-top')
      style.removeProperty('--viewport-height')
    }
  }, [])
}

function useOnline() {
  const [online, set] = useState(isOnline)
  useEffect(() => {
    const update = () => set(isOnline())
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  return online
}
type RouteState = { profileFrom?: string; fromHistory?: boolean; assessmentDismissed?: string }
function navigate(path: string, state: RouteState | null = null, replace = false) {
  if (replace) history.replaceState(state, '', path)
  else history.pushState(state, '', path)
  dispatchEvent(new PopStateEvent('popstate'))
}
function Language({ lang, set }: { lang: Lang; set: (v: Lang) => void }) {
  return <div className="language">
    <button lang="uk" aria-label="Українська" aria-pressed={lang === 'uk'} onClick={() => set('uk')}>УКР</button>
    <button lang="en" aria-label="English (United States)" aria-pressed={lang === 'en'} onClick={() => set('en')}>EN</button>
  </div>
}
type InstallChoice = { outcome: 'accepted' | 'dismissed' }
type InstallPrompt = Event & { prompt(): Promise<InstallChoice | void>; userChoice: Promise<InstallChoice> }
type InstallState = 'installAccepted' | 'installRetry' |
  { event: InstallPrompt; pending: boolean }
function Install({ t }: { t: Translate }) {
  const [state, setState] = useState<InstallState>()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('installDismissed') === 'yes')
  const standalone = matchMedia('(display-mode: standalone)').matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
  const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  useEffect(() => {
    if (standalone || dismissed || !matchMedia('(pointer: coarse)').matches) return
    const handle = (e: Event) => {
      e.preventDefault()
      setState({ event: e as InstallPrompt, pending: false })
    }
    const installed = () => setState('installAccepted')
    addEventListener('beforeinstallprompt', handle); addEventListener('appinstalled', installed)
    return () => { removeEventListener('beforeinstallprompt', handle); removeEventListener('appinstalled', installed) }
  }, [standalone, dismissed])
  useEffect(() => {
    if (state !== 'installAccepted' && !(typeof state === 'object' && state.pending)) return
    const timer = window.setTimeout(() => setState(current => current === state ? 'installRetry' : current), 30000)
    return () => clearTimeout(timer)
  }, [state])
  async function install(event: InstallPrompt) {
    const attempt = { event, pending: true }
    setState(attempt)
    try {
      // Some browsers report the choice only via userChoice.
      const choice = await Promise.race([event.userChoice, event.prompt().then(result => result ?? event.userChoice)])
      setState(current => current !== attempt ? current : choice.outcome === 'accepted' ? 'installAccepted' : undefined)
    } catch {
      setState(current => current === attempt ? 'installRetry' : current)
    }
  }
  if (standalone || dismissed || (!iphone && !state)) return null
  return <aside className="install">
    {typeof state === 'object' && !state.pending
      ? <button onClick={() => install(state.event)}>{t('install')}</button>
      : <p role="status">{t(typeof state === 'object' ? 'installPending' : state ?? 'installHelp')}</p>}
    <button className="ghost icon-button" aria-label={t('dismiss')} title={t('dismiss')}
      onClick={() => { setDismissed(true); localStorage.setItem('installDismissed', 'yes') }}><Icon name="close"/></button>
  </aside>
}

function App() {
  useVisualViewport()
  const [route, setRoute] = useState(location.pathname)
  const previousRoute = useRef(route)
  useLayoutEffect(() => {
    if (previousRoute.current === route) return
    previousRoute.current = route
    if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // Opacity keeps fixed action bars anchored and the incoming controls interactive.
    const page = document.querySelector('main:not([hidden])')
    const fade = page?.animate?.([{ opacity: 0 }, { opacity: 1 }], {
      id: 'page-enter', duration: 200, easing: 'ease-out',
    })
    return () => fade?.cancel()
  }, [route])
  const [lang, setLang] = useState<Lang>(() => localStorage.getItem('lang') === 'en' ? 'en' : 'uk')
  const [user, setUser] = useState<User | null | undefined>(auth ? undefined : null)
  const [preferences, setPreferences] = useState<{ uid: string; settings: Preferences }>()
  const [error, setError] = useState<Key>()
  const [signing, setSigning] = useState(false)
  const online = useOnline()
  const t = translator(lang)
  const uid = user?.uid
  const settings = uid && preferences?.uid === uid ? preferences.settings : undefined
  const theme = settings?.theme ?? (user === undefined
    ? resolveTheme(document.documentElement.dataset.theme)
    : uid ? resolveTheme(localStorage.getItem('party-rater-theme:' + uid)) : defaultTheme)
  const displayName = (settings ? settings.displayName : uid ? read<string>(uid, 'displayName') : undefined) ??
    user?.displayName ?? ''
  useEffect(() => {
    document.documentElement.lang = lang
    localStorage.setItem('lang', lang)
  }, [lang])
  useEffect(() => {
    const routeChanged = () => setRoute(location.pathname)
    addEventListener('popstate', routeChanged)
    const stop = auth ? onAuthStateChanged(auth, u => {
      const previous = localStorage.getItem('party-rater-user')
      if (previous && previous !== u?.uid) {
        forget(previous)
        localStorage.removeItem('party-rater-theme:' + previous)
      }
      if (u) localStorage.setItem('party-rater-user', u.uid)
      else localStorage.removeItem('party-rater-user')
      setUser(u)
    }) : undefined
    if (auth && !usesPopupLogin) void getRedirectResult(auth).catch(() => setError('authError'))
    return () => { removeEventListener('popstate', routeChanged); stop?.() }
  }, [])
  useEffect(() => {
    if (!uid) return
    return watchPreferences(uid, (settings, confirmed) => {
      setPreferences({ uid, settings })
      if (confirmed) {
        localStorage.setItem('party-rater-theme:' + uid, settings.theme)
        if (settings.displayName) save(uid, 'displayName', settings.displayName)
        else forget(uid, 'displayName')
      }
    })
  }, [uid])
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    const colors = getComputedStyle(root)
    updateFavicon(colors)
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', colors.getPropertyValue('--background').trim())
  }, [theme])
  useEffect(() => {
    if (!user || !online) return
    for (const id of savedEventIds(user.uid)) void validateCachedAccess(id).then(access => {
      if (access === false) forgetEvent(user.uid, id)
    })
  }, [user, online])
  const profileOpen = route === '/profile'
  const profileFrom = profileOpen ? history.state?.profileFrom as string | undefined : undefined
  const [page, id, eventView] = (profileFrom ?? route).split('/').filter(Boolean)
  const profileVisible = profileOpen && Boolean(user)
  let content: ReactNode
  if (user === undefined) content = <p role="status">{t('loading')}</p>
  else if (!user) content = <Card className={page === 'join' && shortCode.test(id) ? 'hero invite-screen' : 'hero'}>
    <Logo size={144}/>
    <h1>{t('tagline')}</h1><p>{page === 'join' ? t('invited') : t('intro')}</p>
    {auth ? <button className="primary" disabled={!online || signing} onClick={async () => {
      setSigning(true); setError(undefined)
      try { await login() }
      catch (cause) {
        const code = (cause as { code?: string }).code
        if (code === 'auth/unauthorized-domain') setError('authDomainError')
        else if (code === 'auth/popup-blocked') setError('authPopupError')
        else if (code !== 'auth/popup-closed-by-user') setError('authError')
      } finally { setSigning(false) }
    }}>{t('google')}</button> : <p className="notice">{t('setup')}</p>}
    {error && <p role="alert">{t(error)}</p>}
    <Language lang={lang} set={setLang}/>
  </Card>
  else if (page === 'new') content = <Card className="create-event">
    <div className="row"><h1>{t('newEvent')}</h1>
      <button className="ghost icon-button" aria-label={t('closeNewEvent')} title={t('closeNewEvent')} onClick={() => {
        if (history.state?.fromHistory) history.back()
        else navigate('/', null, true)
      }}><Icon name="close"/></button>
    </div>
    <DetailsForm t={t} disabled={!online} submitLabel={t('startEvent')}
      onSave={async details => {
        const eventId = await createEvent(user, details)
        if (location.pathname === '/new') navigate('/event/' + eventId, null, true)
      }}/>
  </Card>
  else if ((profileFrom ?? route) === '/join/' + id && shortCode.test(id)) {
    content = <Join key={id} code={id} user={user} online={online} t={t}/>
  }
  else if (page === 'friends') content = <FriendsPage uid={user.uid} online={online} t={t}/>
  else if (page === 'notifications') content = <NotificationsPage user={user} online={online} t={t} onJoined={id => {
    if (location.pathname === '/notifications') navigate('/event/' + id)
  }}/>
  else if (page === 'event' && validId.test(id ?? '')) content = <EventRoom key={user.uid + id} id={id} user={user} online={online} t={t} lang={lang}
    assessmentOpen={eventView === 'assessment'} autoOpenAssessment={!profileVisible}
    dismissedAssessment={history.state?.assessmentDismissed}
    onAssessmentChange={(open, dismissed) => navigate('/event/' + id + (open ? '/assessment' : ''),
      dismissed ? { assessmentDismissed: dismissed } : null, true)}
    onDeleted={() => { if (location.pathname === '/event/' + id) navigate('/', null, true) }}/>
  else if (page) content = <Card><p>{t('unavailable')}</p><button onClick={() => navigate('/')}>{t('home')}</button></Card>
  else content = <History key={user.uid} user={user} online={online} t={t} lang={lang}/>
  return <NotificationsProvider key={uid} uid={uid}><div className="app">
    <header className="header"><a href="/" onClick={e => { e.preventDefault(); navigate('/') }}><Logo size={37}/>Party Rater</a>
      {user && <nav className="header-actions">
        <button className="ghost icon-button" aria-label={t('friends')} title={t('friends')}
          aria-current={route === '/friends' ? 'page' : undefined} onClick={() => navigate('/friends')}><Icon name="friends"/></button>
        <NotificationBell current={route === '/notifications'} t={t}
          onOpen={() => { if (route !== '/notifications') navigate('/notifications') }}/>
        <button className="ghost icon-button" aria-label={t('profile')} title={t('profile')} aria-expanded={profileOpen}
        onClick={() => {
          if (!profileOpen) navigate('/profile', { profileFrom: route })
          else if (profileFrom) history.back()
          else navigate('/', null, true)
        }}><Icon name="profile"/></button>
      </nav>}</header>
    {!online && <p className="offline" role="status">{t('offline')}</p>}
    {(!profileVisible || profileFrom) && <main key={user?.uid ?? 'guest'} hidden={profileVisible}>{content}</main>}
    {profileVisible && user && <main key={'profile:' + user.uid}><Profile user={user} lang={lang} setLang={setLang}
      theme={theme} displayName={displayName} online={online} t={t}/></main>}
    <Install t={t}/>
  </div></NotificationsProvider>
}

function Profile({ user, lang, setLang, theme, displayName, online, t }: {
  user: User; lang: Lang; setLang: (v: Lang) => void; theme: ThemeId; displayName: string; online: boolean; t: Translate
}) {
  const [keep, setKeep] = useState(() => trusted(user.uid))
  const [pendingTheme, setPendingTheme] = useState<ThemeId>()
  const [themeError, setThemeError] = useState(false)
  const [nameDraft, setNameDraft] = useState<string>()
  const [savingName, setSavingName] = useState(false)
  const [nameMessage, setNameMessage] = useState<'displayNameSaved' | 'displayNameSaveFailed' | 'displayNameSyncFailed'>()
  const name = nameDraft ?? displayName
  async function chooseTheme(value: ThemeId) {
    setPendingTheme(value)
    setThemeError(false)
    try { await saveTheme(user.uid, value) }
    catch { setThemeError(true) }
    finally { setPendingTheme(undefined) }
  }
  return <Card><h1>{t('profile')}</h1>
    <form className="stack" onSubmit={async event => {
      event.preventDefault()
      const trimmed = name.trim()
      if (!online || savingName || !trimmed) return
      setSavingName(true)
      setNameMessage(undefined)
      try {
        const complete = await saveDisplayName(user.uid, trimmed)
        setNameDraft(undefined)
        setNameMessage(complete ? 'displayNameSaved' : 'displayNameSyncFailed')
      } catch { setNameMessage('displayNameSaveFailed') }
      finally { setSavingName(false) }
    }}>
      <label>{t('displayName')}<input value={name} maxLength={100} autoComplete="nickname" required disabled={savingName}
        onChange={event => { setNameDraft(event.target.value); setNameMessage(undefined) }}/></label>
      <div className="actions"><button type="submit" disabled={!online || savingName || !name.trim() ||
        (name.trim() === displayName && nameMessage !== 'displayNameSyncFailed')}>{t('saveDisplayName')}</button></div>
      {nameMessage && <p role={nameMessage === 'displayNameSaved' ? 'status' : 'alert'}>{t(nameMessage)}</p>}
    </form>
    <div className="row"><span>{t('language')}</span><Language lang={lang} set={setLang}/></div>
    <fieldset disabled={!online || pendingTheme !== undefined}><legend>{t('theme')}</legend>
      <div className="theme-options">
        {themeOptions.map(option => <label className="check theme-option" key={option.id}>
          <input type="radio" name="theme" checked={(pendingTheme ?? theme) === option.id} onChange={() => void chooseTheme(option.id)}/>
          <span className="swatch" data-theme={option.id} aria-hidden="true"/>{t(option.label)}
        </label>)}
      </div>
      {themeError && <p role="alert">{t('themeSaveFailed')}</p>}
    </fieldset>
    <label className="check"><input type="checkbox" checked={keep} onChange={e => {
      setKeep(e.target.checked); setTrusted(user.uid, e.target.checked)
      if (e.target.checked && displayName) save(user.uid, 'displayName', displayName)
    }}/>{t('trusted')}</label>
    <button onClick={() => { forget(user.uid); void signOut(auth!) }}>{t('signOut')}</button>
  </Card>
}

function History({ user, online, t, lang }: { user: User; online: boolean; t: Translate; lang: Lang }) {
  const [events, setEvents] = useState(() => !online ? read<EventData[]>(user.uid, 'history') : undefined)
  const [more, setMore] = useState(false)
  const [error, setError] = useState(false)
  const [size, setSize] = useState(15)
  useEffect(() => {
    if (!online) return
    return watchHistory(user.uid, size, (list, hasMore) => {
      for (const item of list) if (item.deleting) forgetEvent(user.uid, item.id)
      setEvents(list.filter(item => !item.deleting || item.host === user.uid))
      setMore(hasMore); setError(false); save(user.uid, 'history', list.filter(item => !item.deleting))
    }, () => setError(true))
  }, [user.uid, online, size])
  const data = online ? events ?? [] : read<EventData[]>(user.uid, 'history') ?? []
  const monthFormatter = new Intl.DateTimeFormat(lang === 'uk' ? 'uk-UA' : 'en-US', { month: 'long', year: 'numeric' })
  const entries = data.map(event => {
    const created = dateOf(event.createdAt)
    return { event, month: created ? monthFormatter.format(created) : undefined }
  })
  return <>
    <h1>{t('history')}</h1>
    {error && <p role="alert">{t('failed')}</p>}
    {!events && !error && <p role="status">{t(online ? 'loading' : 'missingOffline')}</p>}
    {events && !data.length && <Card><p>{t('empty')}</p></Card>}
    <div className="event-list">{entries.map(({ event, month }, index) => <Fragment key={event.id}>
      {month && month !== entries[index - 1]?.month && <h2 className="history-month">{month}</h2>}
      <HistoryEntry event={event} uid={user.uid} online={online} t={t} lang={lang}/>
    </Fragment>)}</div>
    {online && more && <button onClick={() => setSize(size + 15)}>{t('more')}</button>}
    <div className="history-action"><button className="primary icon-button new-event-button" aria-label={t('newEvent')}
      title={t('newEvent')} disabled={!online} onClick={() => navigate('/new', { fromHistory: true })}><Icon name="plus"/></button></div>
  </>
}

function HistoryEntry({ event, uid, online, t, lang }: { event: EventData; uid: string; online: boolean; t: Translate; lang: Lang }) {
  const [score, setScore] = useState<number | null>(null)
  const scoreKey = 'score:' + event.id
  useEffect(() => {
    if (!online) return
    let current = true
    setScore(null)
    void fetchEventRating(event, uid).then(value => {
      if (!current) return
      setScore(value)
      if (value !== null) save(uid, scoreKey, value)
      else forget(uid, scoreKey)
    }).catch(() => { if (current) forget(uid, scoreKey) })
    return () => { current = false }
  }, [event, uid, online, scoreKey])
  const rating = online ? score : read<number>(uid, scoreKey) ?? null
  return <button className="event-preview" onClick={() => navigate('/event/' + event.id)}>
    <span><strong>{event.name}</strong><EventDate value={event.createdAt} lang={lang} t={t}/>
    <span className="muted">{t(eventTypeOf(event.tags))}</span></span>
    {rating === null ? <span aria-hidden="true">↗</span> : <span className="event-score" aria-label={t('overall') + ' ' + formatEventScore(rating, lang)}>
      {formatEventScore(rating, lang)}
    </span>}
  </button>
}

function Join({ code, user, online, t }: { code: string; user: User; online: boolean; t: Translate }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof getLinkInvitation>>>()
  const [attempt, setAttempt] = useState(0)
  const [previewError, setPreviewError] = useState(false)
  useEffect(() => {
    if (!online) return
    let active = true
    void getLinkInvitation(code).then(details => {
      if (!active) return
      setPreview(details)
      setPreviewError(false)
    }, () => { if (active) setPreviewError(true) })
    return () => { active = false }
  }, [code, online, attempt])
  if (preview === null || previewError) return <Card className="invite-screen invite-reveal">
    <h1>{t('invalidInvite')}</h1>
    <p role="alert">{t(previewError ? 'invitationLoadFailed' : 'freshLink')}</p>
    {previewError && <button className="primary invite-accept" disabled={!online} onClick={() => {
      setPreviewError(false)
      setPreview(undefined)
      setAttempt(value => value + 1)
    }}>{t('retry')}</button>}
    <button onClick={() => navigate('/', null, true)}>{t('history')}</button>
  </Card>
  return <Card className="invite-screen invite-reveal">
    <div className="invite-emblem"><Icon name="invite"/></div>
    {preview?.title ? <>
      <h1>{preview.title}</h1>
      {preview.hostName && <p className="invite-host">{t('invitedBy')} <strong>{preview.hostName}</strong></p>}
    </> : <h1>{t('invited')}</h1>}
    {failed && <p role="alert">{t('joinError')}</p>}
    {preview === undefined && online && <p role="status">{t('loading')}</p>}
    <button className="primary invite-accept" disabled={!online || busy || !preview} onClick={async () => {
      setBusy(true); setFailed(false)
      try {
        const id = await joinEvent(code, user)
        if (location.pathname === '/join/' + code) {
          history.replaceState(null, '', '/event/' + id)
          dispatchEvent(new PopStateEvent('popstate'))
        }
      } catch {
        setFailed(true)
        setPreview(undefined)
        setAttempt(value => value + 1)
      } finally { setBusy(false) }
    }}>{t('acceptEventInvite')}</button>
    {failed && <button onClick={() => navigate('/', null, true)}>{t('history')}</button>}
  </Card>
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    .catch(error => console.warn('Service worker registration failed', error))
}
createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>)
