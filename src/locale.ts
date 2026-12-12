export type Language = 'fr' | 'en'
export let language: Language = 'fr'
if (typeof window !== 'undefined') {
  try {
    language = localStorage.getItem('pve-manager.lang') === 'en' ? 'en' : 'fr'
  } catch {}
}
export const l = (fr: string, en: string) => (language === 'en' ? en : fr)
export const locale = () => l('fr-BE', 'en-GB')
export function setLanguage(next: Language) {
  language = next
  if (typeof document === 'undefined') return
  document.documentElement.lang = next
  try {
    localStorage.setItem('pve-manager.lang', next)
  } catch {}
}
