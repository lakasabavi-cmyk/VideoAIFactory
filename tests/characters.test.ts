import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  ageOverlaps,
  characterHasAnyAssets,
  characterHasFullAssets,
  hardFilterCharacters,
  parseAgeRange,
  seedCharacterRegistry,
  slugifyCharacterId,
  type CharacterRecord,
  type CharacterRequirement,
} from '../src/lib/pipeline/characters'
import {
  findCharacter,
  initCharacterStore,
  loadRegistry,
  newCharacterId,
  noteCharacterUsed,
  registerCharacterAssets,
  upsertCharacter,
} from '../electron/main/characterStore'

function req(patch: Partial<CharacterRequirement> = {}): CharacterRequirement {
  return {
    gender: 'female',
    ageMin: 20,
    ageMax: 30,
    role: 'main character',
    persona: 'energetic',
    kind: 'human',
    ...patch,
  }
}

test('characters: parseAgeRange đọc khoảng, số đơn và khoảng ngược', () => {
  assert.deepEqual(parseAgeRange('23-27'), { min: 23, max: 27 })
  assert.deepEqual(parseAgeRange('27 – 23'), { min: 23, max: 27 })
  assert.deepEqual(parseAgeRange('25'), { min: 25, max: 25 })
  assert.equal(parseAgeRange(''), null)
  assert.equal(parseAgeRange('trẻ'), null)
})

test('characters: ageOverlaps đúng biên giao nhau', () => {
  assert.equal(ageOverlaps('23-27', 20, 30), true)
  assert.equal(ageOverlaps('23-27', 28, 35), false)
  assert.equal(ageOverlaps('23-27', 27, 27), true)
  assert.equal(ageOverlaps('', 20, 30), false)
})

test('characters: lọc cứng theo giới tính + lứa tuổi + trạng thái active', () => {
  const registry = seedCharacterRegistry()
  const femaleYoung = hardFilterCharacters(registry, req())
  const ids = femaleYoung.map((c) => c.id)
  assert.ok(ids.includes('lakol'))
  assert.ok(ids.includes('van-van'))
  assert.ok(!ids.includes('duc-duc'), 'nam bị loại')
  assert.ok(!ids.includes('nhat-nhat'), 'nam bị loại')

  const older = hardFilterCharacters(registry, req({ ageMin: 36, ageMax: 45 }))
  assert.equal(older.length, 0)

  const retired: CharacterRecord = { ...registry.characters[0], status: 'retired' }
  const reg2 = { version: 1 as const, characters: [retired, ...registry.characters.slice(1)] }
  assert.ok(!hardFilterCharacters(reg2, req()).some((c) => c.id === 'lakol'))
})

test('characters: sinh vật khớp theo gender creature, bỏ qua tuổi', () => {
  const cat: CharacterRecord = {
    id: 'meo-cam',
    name: 'Mèo Cam',
    gender: 'creature',
    age_range: '',
    role: 'pet',
    persona: 'nghịch ngợm',
    appearance_tags: ['orange tabby cat'],
    datasheet: [],
    refmod: '',
    lora: '',
    voice: '',
    status: 'active',
    usage: { projects: 0, last_used: null },
  }
  const registry = { version: 1 as const, characters: [cat, ...seedCharacterRegistry().characters] }
  const matched = hardFilterCharacters(registry, req({ gender: 'creature', kind: 'creature', ageMin: 0, ageMax: 99 }))
  assert.deepEqual(matched.map((c) => c.id), ['meo-cam'])
})

test('characters: đủ tài sản = 7 ảnh datasheet + RefMod', () => {
  const base = seedCharacterRegistry().characters[0]
  assert.equal(characterHasFullAssets(base), false)
  assert.equal(characterHasAnyAssets(base), false)
  const partial = { ...base, refmod: 'x.safetensors' }
  assert.equal(characterHasFullAssets(partial), false)
  assert.equal(characterHasAnyAssets(partial), true)
  const full = { ...base, refmod: 'x.safetensors', datasheet: Array(7).fill('/tmp/a.png') }
  assert.equal(characterHasFullAssets(full), true)
})

test('characters: seed có đủ pool của Hung, không bịa đường dẫn datasheet', () => {
  const registry = seedCharacterRegistry()
  const ids = registry.characters.map((c) => c.id)
  for (const id of ['lakol', 'lakasa-nguyen', 'duc-duc', 'nhat-nhat', 'van-van', 'kieu-kieu', 'thuy-thuy']) {
    assert.ok(ids.includes(id), `thiếu ${id}`)
  }
  for (const c of registry.characters) {
    assert.deepEqual(c.datasheet, [], `${c.id} không được bịa đường dẫn datasheet`)
    assert.equal(c.usage.projects, 0)
  }
  const lakasa = registry.characters.find((c) => c.id === 'lakasa-nguyen')!
  assert.equal(lakasa.refmod, 'lakasanguyen.safetensors')
})

test('characters: slugify bỏ dấu tiếng Việt', () => {
  assert.equal(slugifyCharacterId('Đức Đức'), 'duc-duc')
  assert.equal(slugifyCharacterId('Thúy Thúy'), 'thuy-thuy')
  assert.equal(slugifyCharacterId('  '), 'character')
})

test('characterStore: seed lần đầu, upsert, đăng ký tài sản và đếm usage', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vaf-chars-'))
  try {
    initCharacterStore(root)
    const seeded = loadRegistry()
    assert.equal(seeded.characters.length, 7)
    assert.ok(fs.existsSync(join(root, 'characters.json')))

    const id = newCharacterId('Nhân vật thử')
    assert.equal(id, 'nhan-vat-thu')
    upsertCharacter({
      id,
      name: 'Nhân vật thử',
      gender: 'female',
      age_range: '22-28',
      role: 'main character',
      persona: 'test',
      appearance_tags: ['asian'],
      datasheet: [],
      refmod: '',
      lora: '',
      voice: '',
      status: 'active',
      usage: { projects: 0, last_used: null },
    })

    const srcDir = join(root, 'src')
    fs.mkdirSync(srcDir, { recursive: true })
    const files = Array.from({ length: 7 }, (_, i) => {
      const f = join(srcDir, `angle${i}.png`)
      fs.writeFileSync(f, `png-${i}`)
      return f
    })
    const saved = registerCharacterAssets(id, { datasheetFiles: files, refmod: 'test.safetensors' })
    assert.ok(saved)
    assert.equal(saved!.datasheet.length, 7)
    assert.ok(saved!.datasheet.every((f) => fs.existsSync(f)))
    assert.equal(characterHasFullAssets(saved!), true)

    noteCharacterUsed(id)
    const after = findCharacter(id)!
    assert.equal(after.usage.projects, 1)
    assert.ok(after.usage.last_used)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
