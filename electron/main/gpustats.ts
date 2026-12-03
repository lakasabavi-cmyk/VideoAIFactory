import { execFile } from 'node:child_process'

/**
 * Số liệu GPU đọc thẳng từ nvidia-smi — cùng cách VideoAI Studio
 * đang chạy tốt trên máy Hung. Số VRAM tính từ /system_stats của
 * ComfyUI (tổng − trống theo torch) đứng im ở ~1,5GB kể cả khi
 * card chạy nặng, nên header phải dùng số của driver: VRAM đã
 * dùng/tổng, mức tải GPU, nhiệt độ. Máy không có nvidia-smi ->
 * null, UI lùi về số ComfyUI như cũ.
 */
export type GpuStats = {
  name: string
  utilPercent: number
  vramUsedBytes: number
  vramTotalBytes: number
  tempC: number
}

/** Parse 1 dòng CSV của nvidia-smi --format=csv,noheader,nounits. */
export function parseNvidiaSmiCsv(stdout: string): GpuStats | null {
  const first = stdout.trim().split('\n')[0] ?? ''
  const parts = first.split(',').map((p) => p.trim())
  if (parts.length < 5) return null
  const [name, util, usedMB, totalMB, temp] = parts
  const used = Number(usedMB)
  const total = Number(totalMB)
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return null
  const MB = 1024 * 1024
  return {
    name,
    utilPercent: Math.max(0, Math.min(100, Number(util) || 0)),
    vramUsedBytes: used * MB,
    vramTotalBytes: total * MB,
    tempC: Number(temp) || 0,
  }
}

let cache: { at: number; value: GpuStats | null } | null = null
let missingUntil = 0

export function getGpuStats(): Promise<GpuStats | null> {
  const now = Date.now()
  // Poll status mỗi 2s — cache 1,5s để số vẫn sống mà không spawn
  // nvidia-smi chồng nhau; vắng nvidia-smi thì nhớ 60s.
  if (cache && now - cache.at < 1500) return Promise.resolve(cache.value)
  if (now < missingUntil) return Promise.resolve(null)
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      [
        '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
        '--format=csv,noheader,nounits',
      ],
      { timeout: 4000, windowsHide: true },
      (error, stdout) => {
        if (error || !stdout) {
          missingUntil = Date.now() + 60000
          cache = { at: Date.now(), value: null }
          resolve(null)
          return
        }
        const value = parseNvidiaSmiCsv(stdout)
        cache = { at: Date.now(), value }
        resolve(value)
      }
    )
  })
}
