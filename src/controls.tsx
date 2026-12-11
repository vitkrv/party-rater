import { useState, type FormEvent, type ReactNode } from 'react'
import { defaults, safeLink, tags, type Details, type EventData } from './domain'
import type { Key, Translate } from './i18n'

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={'card ' + className}>{children}</section>
}
export function DetailsForm({ t, existing, disabled, onSave, onCancel, submitLabel = t('save') }: {
  t: Translate; existing?: EventData; disabled: boolean; onSave: (d: Details, order: string[]) => Promise<void>;
  onCancel?: () => void; submitLabel?: string
}) {
  const [name, setName] = useState(existing?.name || '')
  const [link, setLink] = useState(existing?.link || '')
  const [selected, setSelected] = useState<string[]>(existing?.tags || [])
  const [order, setOrder] = useState<string[]>(existing?.order ?? [])
  const [error, setError] = useState<Key>()
  const [busy, setBusy] = useState(false)
  function toggle(list: string[], value: string) { return list.includes(value) ? list.filter(x => x !== value) : [...list, value] }
  return <form className="stack" onSubmit={async (event: FormEvent) => {
    event.preventDefault()
    const clean = safeLink(link)
    if (clean === null) { setError('invalidLink'); return }
    if (!name.trim()) return
    setBusy(true); setError(undefined)
    try { await onSave({ name: name.trim(), link: clean, tags: selected }, order) }
    catch { setError('failed') } finally { setBusy(false) }
  }}>
    <label>{t('name')}<input value={name} onChange={e => setName(e.target.value)} maxLength={100} required/></label>
    <label>{t('link')}<input value={link} onChange={e => setLink(e.target.value)} maxLength={2048} inputMode="url"/></label>
    <fieldset><legend>{t('tags')}</legend><div className="chips">{tags.map(tag => <button type="button" key={tag} aria-pressed={selected.includes(tag)}
      onClick={() => setSelected(toggle(selected, tag))}>{t(tag)}</button>)}</div></fieldset>
    {existing?.phase === 'lobby' && <fieldset><legend>{t('categories')}</legend>
      {defaults.map(x => <label className="check" key={x}><input type="checkbox" checked={order.includes(x)}
        onChange={() => setOrder(toggle(order, x))}/>{t(x)}</label>)}</fieldset>}
    {error && <p role="alert">{t(error)}</p>}
    <div className="actions"><button className="primary" disabled={busy || disabled || !name.trim()}>{submitLabel}</button>
      {onCancel && <button type="button" onClick={onCancel}>{t('cancel')}</button>}</div>
  </form>
}

