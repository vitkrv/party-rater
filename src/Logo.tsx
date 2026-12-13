import artwork from '../public/mark.svg?raw'

export function Logo({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 192 192" aria-hidden="true">
    <use href="/mark.svg#logo"/>
  </svg>
}

// A tab icon is a separate document and cannot inherit the page's CSS variables.
export function updateFavicon(colors: CSSStyleDeclaration) {
  const svg = artwork.replace(/var\((--[\w-]+),[^)]+\)/g,
    (fallback, name) => colors.getPropertyValue(name).trim() || fallback)
  document.querySelector('link[rel="icon"]')?.setAttribute('href', 'data:image/svg+xml,' + encodeURIComponent(svg))
}
