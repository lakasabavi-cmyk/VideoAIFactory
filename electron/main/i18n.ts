// Ngôn ngữ phía main process: dịch thông báo lỗi/tiến trình/ghi chú
// job theo settings.language. Từ điển sinh tự động từ
// NGON-NGU-SONG-NGU.md (verify/md-to-i18n.py -> i18n-data.ts).
import { EN } from './i18n-data'

let currentLang: 'vi' | 'en' = 'vi'

export function setMainLang(lang: string | undefined): void {
  currentLang = lang === 'en' ? 'en' : 'vi'
}

export function tr(vi: string): string {
  if (currentLang === 'vi') return vi
  return EN[vi] ?? vi
}

/** Dịch chuỗi mẫu có {0}, {1}... rồi chèn giá trị. */
export function tf(vi: string, ...args: unknown[]): string {
  const tpl = tr(vi)
  return tpl.replace(/\{(\d+)\}/g, (_m, i) => {
    const v = args[Number(i)]
    return v === undefined || v === null ? '' : String(v)
  })
}
