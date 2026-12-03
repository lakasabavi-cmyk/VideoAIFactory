import { EN } from './i18n-data'

let lang: 'vi' | 'en' = 'vi'
export function setLang(l: 'vi' | 'en') {
  lang = l
}
export function t(vi: string): string {
  return lang === 'vi' ? vi : (EN[vi] ?? vi)
}
