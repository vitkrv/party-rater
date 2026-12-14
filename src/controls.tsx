import { useState, type FormEvent, type ReactNode } from 'react'
import { safeLink, tags, type Details, type EventData } from './domain'
import type { Key, Lang, Translate } from './i18n'
import { dateOf } from './cache'

export function EventDate({ value, lang, t }: { value: EventData['createdAt']; lang: Lang; t: Translate }) {
  const created = dateOf(value)
  return <small>{created ? <time dateTime={created.toISOString()}>
    {new Intl.DateTimeFormat(lang === 'uk' ? 'uk-UA' : 'en-US', { dateStyle: 'medium' }).format(created)}
  </time> : t('creationDateUnavailable')}</small>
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
  const [selected, setSelected] = useState<string[]>(existing?.tags || [])
  const [error, setError] = useState<Key>()
  const [busy, setBusy] = useState(false)
  function toggle(list: string[], value: string) { return list.includes(value) ? list.filter(x => x !== value) : [...list, value] }
  return <form className="stack" onSubmit={async (event: FormEvent) => {
    event.preventDefault()
    const clean = safeLink(link)
    if (clean === null) { setError('invalidLink'); return }
    if (!name.trim()) return
    setBusy(true); setError(undefined)
    try { await onSave({ name: name.trim(), link: clean, tags: selected }) }
    catch { setError('failed') } finally { setBusy(false) }
  }}>
    <label>{t('name')}<input value={name} onChange={e => setName(e.target.value)} maxLength={100} required/></label>
    <label>{t('link')}<input value={link} onChange={e => setLink(e.target.value)} maxLength={2048} inputMode="url"/></label>
    <fieldset><legend>{t('tags')}</legend><div className="chips">{tags.map(tag => <button type="button" key={tag} aria-pressed={selected.includes(tag)}
      onClick={() => setSelected(toggle(selected, tag))}>{t(tag)}</button>)}</div></fieldset>
    {children && <fieldset disabled={busy || disabled}>{children}</fieldset>}
    {error && <p role="alert">{t(error)}</p>}
    <div className="actions"><button className="primary" disabled={busy || disabled || !name.trim()}>{submitLabel}</button>
      {onCancel && <button type="button" onClick={onCancel}>{t('cancel')}</button>}</div>
  </form>
}

