import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { eventTypeOf, eventTypes, safeLink, suggestedCategories, type Details, type EventData } from './domain'
import { formatEventScore, localized, type Key, type Lang, type Translate } from './i18n'
import { dateOf } from './cache'

export function EventDate({ value, lang, t }: { value: EventData['createdAt']; lang: Lang; t: Translate }) {
  const created = dateOf(value)
  return <small>{created ? <time dateTime={created.toISOString()}>
    {new Intl.DateTimeFormat(lang === 'uk' ? 'uk-UA' : 'en-US', { dateStyle: 'medium' }).format(created)}
  </time> : t('creationDateUnavailable')}</small>
}

export function EventScore({ score, lang, t }: { score: number; lang: Lang; t: Translate }) {
  const label = formatEventScore(score, lang)
  const perfect = score === 10
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const node = ref.current
    if (!node || !perfect || !('IntersectionObserver' in window)) return
    // Avoid repainting animated scores outside the visible history list.
    const observer = new IntersectionObserver(([entry]) => node.toggleAttribute('data-visible', entry.isIntersecting))
    observer.observe(node)
    return () => observer.disconnect()
  }, [perfect])
  return <span ref={ref} className={perfect ? 'event-score perfect-score' : 'event-score'}
    aria-label={t('overall') + ' ' + label}><span>{label}</span></span>
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={'card ' + className}>{children}</section>
}
export function DetailsForm({ t, existing, disabled, onSave, onCancel, submitLabel = t('save'), children }: {
  t: Translate; existing?: Details; disabled: boolean; onSave: (d: Details) => Promise<void>;
  onCancel?: () => void; submitLabel?: string; children?: ReactNode
}) {
  const [name, setName] = useState(existing?.name || '')
  const [link, setLink] = useState(existing?.link || '')
  const [selected, setSelected] = useState(eventTypeOf(existing?.tags ?? []))
  const [error, setError] = useState<Key>()
  const [busy, setBusy] = useState(false)
  return <form className="stack" onSubmit={async (event: FormEvent) => {
    event.preventDefault()
    const clean = safeLink(link)
    if (clean === null) { setError('invalidLink'); return }
    if (!name.trim()) return
    setBusy(true); setError(undefined)
    try { await onSave({ name: name.trim(), link: clean, tags: [selected] }) }
    catch { setError('failed') } finally { setBusy(false) }
  }}>
    <label>{t('name')}<input value={name} onChange={e => setName(e.target.value)} maxLength={100} required/></label>
    <label>{t('link')}<input value={link} onChange={e => setLink(e.target.value)} maxLength={2048} inputMode="url"/></label>
    <fieldset disabled={busy || disabled}>
      <legend>{t('eventType')}</legend>
      <div className="chips">{eventTypes.map(type => <label className="type-chip" key={type}>
        <input type="radio" name="eventType" checked={selected === type} value={type} onChange={() => setSelected(type)}/>
        <span>{t(type)}</span>
      </label>)}</div>
    </fieldset>
    {!existing && <small aria-live="polite">{t('categories')} · {suggestedCategories(selected).map(id => localized(id, t)).join(', ')}</small>}
    {children && <fieldset disabled={busy || disabled}>{children}</fieldset>}
    {error && <p role="alert">{t(error)}</p>}
    <div className="actions"><button className="primary" disabled={busy || disabled || !name.trim()}>{submitLabel}</button>
      {onCancel && <button type="button" onClick={onCancel}>{t('cancel')}</button>}</div>
  </form>
}

