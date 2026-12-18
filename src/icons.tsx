export function Icon({ name }: { name: 'skip' | 'reveal' | 'next' | 'profile' | 'edit' | 'plus' | 'close' | 'check' | 'invite' | 'play' | 'trash' | 'addComment' | 'editComment' | 'back' | 'bell' | 'friends' }) {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'profile' && <><circle cx="12" cy="8" r="3.25"/><path d="M5 20v-1a7 7 0 0 1 14 0v1z"/></>}
    {name === 'bell' && <path d="M4 17h16l-2-3V9a6 6 0 0 0-12 0v5zm6 3a2 2 0 0 0 4 0"/>}
    {name === 'friends' && <><circle cx="9" cy="8" r="3"/><path d="M2 20v-1a7 7 0 0 1 14 0v1m0-15a3 3 0 0 1 0 6m3 3a5 5 0 0 1 3 5v1"/></>}
    {name === 'edit' && <><path d="m4 16-1 5 5-1L20 8l-4-4z"/><path d="m14 6 4 4"/></>}
    {name === 'plus' && <path d="M12 4v16M4 12h16"/>}
    {name === 'close' && <path d="m6 6 12 12M18 6 6 18"/>}
    {name === 'check' && <path d="m5 13 4 4L19 7" strokeWidth="2.8"/>}
    {name === 'back' && <path d="M20 12H4m7-7-7 7 7 7"/>}
    {name === 'invite' && <><circle cx="9" cy="7" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0M19 8v6m-3-3h6"/></>}
    {name === 'skip' && <path d="m3 6 6 6-6 6m8-12 6 6-6 6M21 5v14" strokeWidth="2.3"/>}
    {name === 'reveal' && <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>}
    {name === 'next' && <path d="M4 12h16m-7-7 7 7-7 7"/>}
    {name === 'play' && <path d="M7 4v16l13-8z" fill="currentColor"/>}
    {(name === 'addComment' || name === 'editComment') && <>
      <path d="M6 3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H9l-6 4V6a3 3 0 0 1 3-3Z"/>
      {name === 'addComment' ? <path d="M9 10.5h6M12 7.5v6"/> : <path d="m9 12 5-5 1.5 1.5-5 5-2 .5z"/>}
    </>}
    {name === 'trash' && <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>}
  </svg>
}
