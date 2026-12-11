export const defaultTheme = 'warm-night'
export const themeOptions = [
  { id: defaultTheme, label: 'themeName' },
  { id: 'dark-green-glow', label: 'greenThemeName' },
] as const

export type ThemeId = typeof themeOptions[number]['id']

export function resolveTheme(value: unknown): ThemeId {
  return value === 'dark-green-glow' ? value : defaultTheme
}
