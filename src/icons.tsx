export function Icon({ name }: { name: 'profile' | 'edit' | 'plus' | 'close' }) {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'profile' && <><circle cx="12" cy="8" r="3.25"/><path d="M5 20v-1a7 7 0 0 1 14 0v1z"/></>}
    {name === 'edit' && <><path d="m4 16-1 5 5-1L20 8l-4-4z"/><path d="m14 6 4 4"/></>}
    {name === 'plus' && <path d="M12 4v16M4 12h16"/>}
    {name === 'close' && <path d="m6 6 12 12M18 6 6 18"/>}
  </svg>
}
