import type { Shot, TakeRecord } from './types'

export interface VisionScore {
  /** 0..10 */
  score: number
  pass: boolean
  reasons: string[]
}

export const QC_PASS_SCORE = 7

/** Chuẩn hóa kết quả chấm vision từ JSON Agent trả về (chịu được thiếu trường). */
export function parseVisionScore(raw: unknown): VisionScore {
  const obj = (raw ?? {}) as { score?: unknown; pass?: unknown; reasons?: unknown }
  let score = Number(obj.score)
  if (!Number.isFinite(score)) score = 0
  score = Math.max(0, Math.min(10, score))
  const reasons = Array.isArray(obj.reasons)
    ? obj.reasons.map((r) => String(r)).filter((r) => r.trim().length > 0)
    : []
  const pass = typeof obj.pass === 'boolean' ? obj.pass && score >= QC_PASS_SCORE : score >= QC_PASS_SCORE
  return { score: Math.round(score * 10) / 10, pass, reasons }
}

/** Bỏ dấu tiếng Việt + chuẩn hóa để so thoại ASR. */
export function normalizeVietnamese(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Điểm khớp thoại 0..1: F1 trên tập từ (chuẩn hóa bỏ dấu).
 * Câu kỳ vọng rỗng -> 1. Bản chép rỗng -> 0.
 */
export function dialogueMatchScore(expected: string, transcript: string): number {
  const exp = normalizeVietnamese(expected).split(' ').filter(Boolean)
  const got = normalizeVietnamese(transcript).split(' ').filter(Boolean)
  if (exp.length === 0) return 1
  if (got.length === 0) return 0
  const gotCounts = new Map<string, number>()
  for (const w of got) gotCounts.set(w, (gotCounts.get(w) ?? 0) + 1)
  let hits = 0
  for (const w of exp) {
    const c = gotCounts.get(w) ?? 0
    if (c > 0) {
      hits++
      gotCounts.set(w, c - 1)
    }
  }
  const precision = hits / got.length
  const recall = hits / exp.length
  if (precision + recall === 0) return 0
  return Math.round(((2 * precision * recall) / (precision + recall)) * 1000) / 1000
}

/** Chọn take tốt nhất: điểm cao nhất; hòa thì take sớm hơn (ổn định). */
export function chooseBestTake(takes: TakeRecord[]): TakeRecord | null {
  if (takes.length === 0) return null
  let best = takes[0]
  for (const t of takes.slice(1)) {
    if (t.score > best.score) best = t
  }
  return best
}

/**
 * Chỉnh tổng frame của shot plan khớp đúng mục tiêu (durationSec*24):
 * dồn chênh lệch vào shot cuối nếu vẫn trong [24,119], không thì rải
 * dần từ shot cuối ngược lên. Trả bản sao mới.
 */
export function fixTotalFrames(shots: Shot[], targetFrames: number): Shot[] {
  const out = shots.map((s) => ({ ...s }))
  let diff = targetFrames - out.reduce((a, s) => a + s.framesUsed, 0)
  let guard = 0
  while (diff !== 0 && guard++ < 1000) {
    let progressed = false
    for (let i = out.length - 1; i >= 0 && diff !== 0; i--) {
      const cur = out[i].framesUsed
      if (diff > 0 && cur < 119) {
        const add = Math.min(diff, 119 - cur)
        out[i] = { ...out[i], framesUsed: cur + add }
        diff -= add
        progressed = true
      } else if (diff < 0 && cur > 24) {
        const sub = Math.min(-diff, cur - 24)
        out[i] = { ...out[i], framesUsed: cur - sub }
        diff += sub
        progressed = true
      }
    }
    if (!progressed) break
  }
  return out
}

/** Điểm take tổng hợp: vision 0..10, thoại trừ điểm khi khớp kém. */
export function combinedTakeScore(vision: VisionScore, dialogueMatch?: number): number {
  let score = vision.score
  if (dialogueMatch !== undefined) {
    // Thoại khớp < 0.6 coi như hỏng: kéo điểm xuống dưới ngưỡng đạt.
    if (dialogueMatch < 0.6) score = Math.min(score, 4)
    else score = score * 0.7 + dialogueMatch * 3
  }
  return Math.round(Math.max(0, Math.min(10, score)) * 10) / 10
}
