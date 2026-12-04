// Lấy danh sách RefMod từ ComfyUI có tự thử lại khi ComfyUI chưa chạy:
// thử lại mỗi 10 giây, tối đa 6 lần thử lại (7 lượt gọi tất cả). Lỗi
// không phải mất kết nối (vd ComfyUI trả HTTP lỗi) thì trả ngay, không
// thử lại. sleep/fetch tiêm được để unit test không cần Electron/mạng.
import { COMFY_OFFLINE_MESSAGE, getObjectInfo, isComfyOfflineError, type ObjectInfo } from './comfy'
import { tr } from './i18n'
import { log } from './logger'
import { refmodLoaderOptions } from './refmod'

export type RefmodListResult =
  | { ok: true; refmods: string[]; attempts: number }
  | { ok: false; offline: boolean; attempts: number; message: string }

export interface RefmodListDeps {
  fetchObjectInfo?: (comfyUrl: string) => Promise<ObjectInfo>
  sleep?: (ms: number) => Promise<void>
  retryDelayMs?: number
  maxRetries?: number
}

export async function listRefmodsWithRetry(
  comfyUrl: string,
  deps: RefmodListDeps = {},
): Promise<RefmodListResult> {
  const fetchInfo = deps.fetchObjectInfo ?? ((url: string) => getObjectInfo(url, true))
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const delayMs = deps.retryDelayMs ?? 10_000
  const maxRetries = deps.maxRetries ?? 6
  let attempts = 0
  for (;;) {
    attempts++
    try {
      const info = await fetchInfo(comfyUrl)
      return { ok: true, refmods: refmodLoaderOptions(info), attempts }
    } catch (e) {
      if (!isComfyOfflineError(e)) {
        const detail = e instanceof Error ? e.message : String(e)
        log('warn', `Lấy danh sách RefMod thất bại: ${detail}`)
        return { ok: false, offline: false, attempts, message: tr('Chưa lấy được danh sách RefMod từ ComfyUI') }
      }
      if (attempts > maxRetries) {
        return { ok: false, offline: true, attempts, message: tr(COMFY_OFFLINE_MESSAGE) }
      }
      log('info', `ComfyUI chưa chạy — tự thử lấy danh sách RefMod lại sau ${Math.round(delayMs / 1000)}s (lần ${attempts}/${maxRetries})`)
      await sleep(delayMs)
    }
  }
}
