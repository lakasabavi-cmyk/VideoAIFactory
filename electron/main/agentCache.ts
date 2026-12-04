// Lớp đệm kết quả Agent (chống lặp prompt): lượt gọi y hệt (cùng model,
// cùng phiên bản profile tĩnh, cùng lát cắt đầu vào) lấy kết quả đã lưu,
// tốn 0 token. Khóa băm SHA-256; lưu đĩa theo từng mục để tắt/mở app vẫn
// dùng được, trần số mục để không phình vô hạn. Không import electron.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { log } from './logger'

export interface CachedAgentResult {
  text: string
  grounded: boolean
}

interface CacheEntry extends CachedAgentResult {
  key: string
  storedAt: string
}

const MAX_ENTRIES = 300

let cacheDir: string | null = null
const memory = new Map<string, CachedAgentResult>()
let salt = ''

export function initAgentCache(dir: string): void {
  try {
    cacheDir = dir
    fs.mkdirSync(dir, { recursive: true })
  } catch {
    cacheDir = null
  }
}

/** Đổi muối khóa: mọi lượt gọi sau đó là khóa mới (dùng khi người dùng chạy lại step để lấy nội dung mới). */
export function bumpAgentCacheSalt(): void {
  salt = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  memory.clear()
}

export function agentCacheSalt(): string {
  return salt
}

/** Chuỗi hóa ổn định: khóa object sắp xếp, mảng giữ thứ tự — cùng dữ liệu luôn cùng chuỗi. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * Khóa đệm = hash(model + phiên bản profile tĩnh + lát cắt đầu vào + muối).
 * Prompt đã chứa profile nguyên văn, nhưng vẫn đưa profileVersion vào khóa
 * để đổi profile là đổi khóa kể cả khi prompt lắp khác đi.
 */
export function agentCacheKey(input: {
  providerId: string
  model: string
  profileVersion: string
  prompt: string
}): string {
  return sha256Hex(
    stableStringify({
      provider: input.providerId,
      model: input.model,
      profile: input.profileVersion,
      prompt: input.prompt,
      salt,
    }),
  )
}

/** Phiên bản lớp tĩnh: băm ngắn của MODEL_PROFILE + rules + schema. */
export function staticProfileVersion(parts: string[]): string {
  return sha256Hex(parts.join('\n')).slice(0, 16)
}

function entryPath(key: string): string | null {
  return cacheDir ? path.join(cacheDir, `${key}.json`) : null
}

export function getCachedAgentResult(key: string): CachedAgentResult | null {
  const hit = memory.get(key)
  if (hit) return hit
  const p = entryPath(key)
  if (!p) return null
  try {
    const entry = JSON.parse(fs.readFileSync(p, 'utf8')) as CacheEntry
    if (entry.key !== key || typeof entry.text !== 'string') return null
    const result = { text: entry.text, grounded: Boolean(entry.grounded) }
    memory.set(key, result)
    return result
  } catch {
    return null
  }
}

export function putCachedAgentResult(key: string, result: CachedAgentResult): void {
  memory.set(key, result)
  const p = entryPath(key)
  if (!p) return
  try {
    const entry: CacheEntry = { key, text: result.text, grounded: result.grounded, storedAt: new Date().toISOString() }
    const tmp = `${p}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(entry), 'utf8')
    fs.renameSync(tmp, p)
    pruneCacheDir()
  } catch (e) {
    log('warn', `Không ghi được đệm Agent: ${e instanceof Error ? e.message : String(e)}`)
  }
}

function pruneCacheDir(): void {
  if (!cacheDir) return
  try {
    const files = fs
      .readdirSync(cacheDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ f, mtime: fs.statSync(path.join(cacheDir!, f)).mtimeMs }))
      .sort((a, b) => a.mtime - b.mtime)
    for (const { f } of files.slice(0, Math.max(0, files.length - MAX_ENTRIES))) {
      fs.rmSync(path.join(cacheDir, f), { force: true })
    }
  } catch {
    // Dọn đệm lỗi không được làm hỏng lượt gọi Agent.
  }
}
