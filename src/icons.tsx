export function Icon({ name }: { name: 'profile' | 'edit' | 'plus' | 'close' | 'invite' | 'play' | 'trash' | 'addComment' | 'editComment' | 'back' }) {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'profile' && <><circle cx="12" cy="8" r="3.25"/><path d="M5 20v-1a7 7 0 0 1 14 0v1z"/></>}
    {name === 'edit' && <><path d="m4 16-1 5 5-1L20 8l-4-4z"/><path d="m14 6 4 4"/></>}
    {name === 'plus' && <path d="M12 4v16M4 12h16"/>}
    {name === 'close' && <path d="m6 6 12 12M18 6 6 18"/>}
    {name === 'back' && <path d="M20 12H4m7-7-7 7 7 7"/>}
    {name === 'invite' && <><circle cx="9" cy="7" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0M19 8v6m-3-3h6"/></>}
    {name === 'play' && <path d="M7 4v16l13-8z" fill="currentColor"/>}
    {(name === 'addComment' || name === 'editComment') && <>
      <path d="M6 3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H9l-6 4V6a3 3 0 0 1 3-3Z"/>
      {name === 'addComment' ? <path d="M9 10.5h6M12 7.5v6"/> : <path d="m9 12 5-5 1.5 1.5-5 5-2 .5z"/>}
    </>}
    {name === 'trash' && <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>}
  </svg>
}
