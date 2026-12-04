// Kho nhân vật của kênh: characters.json trong userData + thư mục tài sản
// characters/<id>/ (datasheet 7 ảnh). Lần đầu chạy tự seed pool sẵn có của
// Hung. Ghi nguyên tử tmp+rename như projectStore. Không import electron:
// thư mục gốc do main tiêm qua initCharacterStore (test được).
import fs from 'node:fs'
import path from 'node:path'
import {
  seedCharacterRegistry,
  slugifyCharacterId,
  type CharacterRecord,
  type CharacterRegistry,
} from '../../src/lib/pipeline/characters'
import type { CharacterBrief } from '../../src/lib/pipeline/types'
import { log } from './logger'

let rootDir: string | null = null

export function initCharacterStore(dir: string): void {
  rootDir = dir
  fs.mkdirSync(dir, { recursive: true })
  loadRegistry() // seed ngay lần đầu để Settings hiện danh sách
}

function registryPath(): string {
  if (!rootDir) throw new Error('CharacterStore chưa được khởi tạo')
  return path.join(rootDir, 'characters.json')
}

export function characterAssetsDir(characterId: string): string {
  if (!rootDir) throw new Error('CharacterStore chưa được khởi tạo')
  const dir = path.join(rootDir, 'characters', characterId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function normalizeRecord(raw: Partial<CharacterRecord>): CharacterRecord {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    gender: raw.gender === 'male' || raw.gender === 'creature' ? raw.gender : 'female',
    age_range: String(raw.age_range ?? ''),
    role: String(raw.role ?? ''),
    persona: String(raw.persona ?? ''),
    appearance_tags: Array.isArray(raw.appearance_tags) ? raw.appearance_tags.map(String) : [],
    datasheet: Array.isArray(raw.datasheet) ? raw.datasheet.map(String) : [],
    refmod: String(raw.refmod ?? ''),
    lora: String(raw.lora ?? ''),
    voice: String(raw.voice ?? ''),
    status: raw.status === 'draft' || raw.status === 'retired' ? raw.status : 'active',
    usage: {
      projects: Number(raw.usage?.projects ?? 0) || 0,
      last_used: raw.usage?.last_used ?? null,
    },
    brief: raw.brief,
  }
}

export function loadRegistry(): CharacterRegistry {
  try {
    const raw = JSON.parse(fs.readFileSync(registryPath(), 'utf8')) as Partial<CharacterRegistry>
    const characters = (raw.characters ?? []).map(normalizeRecord).filter((c) => c.id)
    return { version: 1, characters }
  } catch {
    const seeded = seedCharacterRegistry()
    saveRegistry(seeded)
    log('info', `Đã seed kho nhân vật với ${seeded.characters.length} nhân vật sẵn có`)
    return seeded
  }
}

export function saveRegistry(registry: CharacterRegistry): void {
  const p = registryPath()
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(registry, null, 2), 'utf8')
  fs.renameSync(tmp, p)
}

export function findCharacter(id: string): CharacterRecord | null {
  return loadRegistry().characters.find((c) => c.id === id) ?? null
}

/** Đăng ký char mới (chỉ gọi khi chưa có char phù hợp) hoặc cập nhật char đã có. */
export function upsertCharacter(record: CharacterRecord): CharacterRecord {
  const registry = loadRegistry()
  const idx = registry.characters.findIndex((c) => c.id === record.id)
  if (idx >= 0) registry.characters[idx] = { ...registry.characters[idx], ...record }
  else registry.characters.push(record)
  saveRegistry(registry)
  return record
}

/** Tạo id duy nhất cho char mới từ tên. */
export function newCharacterId(name: string): string {
  const registry = loadRegistry()
  const base = slugifyCharacterId(name)
  if (!registry.characters.some((c) => c.id === base)) return base
  let n = 2
  while (registry.characters.some((c) => c.id === `${base}-${n}`)) n++
  return `${base}-${n}`
}

/**
 * Đăng ký tài sản sau khi tạo datasheet + RefMod cho một char: chép 7 ảnh
 * vào thư mục tài sản của char, ghi refmod + brief vào registry.
 * datasheetFiles: đường dẫn tuyệt đối theo đúng thứ tự góc DATASHEET_ANGLES.
 */
export function registerCharacterAssets(
  characterId: string,
  input: { datasheetFiles: string[]; refmod: string; brief?: CharacterBrief },
): CharacterRecord | null {
  const existing = findCharacter(characterId)
  if (!existing) return null
  const dir = characterAssetsDir(characterId)
  const copied: string[] = []
  for (const [i, src] of input.datasheetFiles.entries()) {
    if (!fs.existsSync(src)) continue
    const dest = path.join(dir, `datasheet_${i}.png`)
    fs.copyFileSync(src, dest)
    copied.push(dest)
  }
  const updated: CharacterRecord = {
    ...existing,
    datasheet: copied.length > 0 ? copied : existing.datasheet,
    refmod: input.refmod || existing.refmod,
    brief: input.brief ?? existing.brief,
  }
  upsertCharacter(updated)
  log('info', `Đã đăng ký tài sản nhân vật ${updated.name}: ${copied.length} ảnh datasheet, RefMod ${updated.refmod || '(chưa có)'}`)
  return updated
}

/** Cộng một lượt dùng project cho char (vòng phản hồi kết quả, giai đoạn 3 sẽ đọc số này). */
export function noteCharacterUsed(characterId: string): void {
  const existing = findCharacter(characterId)
  if (!existing) return
  upsertCharacter({
    ...existing,
    usage: { projects: existing.usage.projects + 1, last_used: new Date().toISOString() },
  })
}
