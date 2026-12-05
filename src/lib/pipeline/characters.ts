// Registry nhân vật của kênh (Hung chốt 04/12/2026): nhân vật là tài sản
// dùng lại, quản lý bằng JSON. Kịch bản cần nhân vật thì gọi char sẵn có
// cùng giới tính + lứa tuổi; CHỈ tạo char mới khi chưa có char phù hợp.
// Module thuần: kiểu dữ liệu, seed pool sẵn có, lọc cứng + chuẩn bị xếp hạng.
import type { CharacterBrief, SubjectType } from './types'

export type { SubjectType }

export type CharacterGender = 'female' | 'male' | 'creature'
export type CharacterStatus = 'active' | 'draft' | 'retired'

export interface CharacterRecord {
  id: string
  name: string
  gender: CharacterGender
  /** Khoảng tuổi "23-27" (số, để lọc cứng theo lứa tuổi). */
  age_range: string
  role: string
  persona: string
  appearance_tags: string[]
  /** Đường dẫn tuyệt đối 7 ảnh datasheet trên máy người dùng (rỗng = chưa có). */
  datasheet: string[]
  /** File RefMod trong models/refmods của ComfyUI (rỗng = chưa có). Chỉ tên file — pipeline khớp với combo của ComfyUI bằng tên này. */
  refmod: string
  /** Đường dẫn đầy đủ tới file RefMod lúc duyệt (chỉ để tham chiếu/hiển thị). */
  refmodPath?: string
  /** Tên file LoRA trong models/loras của ComfyUI (rỗng = chưa có). */
  lora: string
  /** Đường dẫn đầy đủ tới file LoRA lúc duyệt (chỉ để tham chiếu/hiển thị). */
  loraPath?: string
  voice: string
  status: CharacterStatus
  /** Loại chủ thể (người/động vật/vật thể/hoạt hình) — lọc cứng không ghép kịch bản mèo với nhân vật người. */
  subjectType?: SubjectType
  /** Wardrobe tách khỏi nhận diện (mũ/đạo cụ mặc theo shot); datasheet + RefMod luôn sạch phụ kiện. */
  wardrobe?: string[]
  usage: { projects: number; last_used: string | null }
  /** Brief nhận diện đã dùng khi tạo datasheet (để sinh frame nhất quán). */
  brief?: CharacterBrief
}

export interface CharacterRegistry {
  version: 1
  characters: CharacterRecord[]
}

/** Yêu cầu nhân vật trích từ kịch bản (Agent trích, app lọc cứng). */
export interface CharacterRequirement {
  gender: CharacterGender
  ageMin: number
  ageMax: number
  role: string
  persona: string
  kind: 'human' | 'creature'
  /** Loại chủ thể kịch bản cần (Agent trích); lọc cứng khớp loại này khi có. */
  subjectType?: SubjectType
  /** Tên gợi ý nếu phải tạo char mới. */
  suggestedName?: string
  appearanceTags?: string[]
}

export function parseAgeRange(range: string): { min: number; max: number } | null {
  const m = /(\d{1,3})\s*[-–—]\s*(\d{1,3})/.exec(range ?? '')
  if (!m) {
    const single = /(\d{1,3})/.exec(range ?? '')
    if (!single) return null
    const n = Number(single[1])
    return { min: n, max: n }
  }
  const a = Number(m[1])
  const b = Number(m[2])
  return a <= b ? { min: a, max: b } : { min: b, max: a }
}

export function ageOverlaps(range: string, ageMin: number, ageMax: number): boolean {
  const parsed = parseAgeRange(range)
  if (!parsed) return false
  return parsed.min <= ageMax && ageMin <= parsed.max
}

/** Nhân vật có đủ tài sản để bỏ qua Step 4–6 hay không. */
export function characterHasFullAssets(c: CharacterRecord): boolean {
  return c.datasheet.length >= 7 && c.refmod.trim().length > 0
}

export function characterHasAnyAssets(c: CharacterRecord): boolean {
  return c.datasheet.length > 0 || c.refmod.trim().length > 0
}

/**
 * Loại chủ thể hiệu dụng của một bản ghi: bản ghi cũ chưa có subjectType
 * thì suy từ gender (creature → animal, còn lại → human).
 */
export function recordSubjectType(c: CharacterRecord): SubjectType {
  if (c.subjectType) return c.subjectType
  return c.gender === 'creature' ? 'animal' : 'human'
}

/**
 * Lọc cứng theo luật của Hung: cùng giới tính, cùng lứa tuổi, đang hoạt
 * động, và cùng loại chủ thể khi kịch bản khai loại (kịch bản mèo không
 * ghép nhân vật người). Sinh vật (creature) khớp theo gender='creature'.
 */
export function hardFilterCharacters(
  registry: CharacterRegistry,
  req: CharacterRequirement,
): CharacterRecord[] {
  return registry.characters.filter((c) => {
    if (c.status !== 'active') return false
    if (req.subjectType && recordSubjectType(c) !== req.subjectType) return false
    if (c.gender !== req.gender) return false
    if (req.kind === 'creature' || c.gender === 'creature') return true
    return ageOverlaps(c.age_range, req.ageMin, req.ageMax)
  })
}

/** Dòng mô tả ứng viên nén cho Agent xếp hạng độ khớp phong thái/vai trò. */
export function formatCandidatesForRanking(candidates: CharacterRecord[]): string {
  return candidates
    .map(
      (c) =>
        `- id=${c.id} | name=${c.name} | type=${recordSubjectType(c)} | age=${c.age_range} | role=${c.role} | persona=${c.persona} | tags=${c.appearance_tags.join(', ')} | assets=${characterHasFullAssets(c) ? 'full' : characterHasAnyAssets(c) ? 'partial' : 'none'} | used=${c.usage.projects}`,
    )
    .join('\n')
}

export function slugifyCharacterId(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base || 'character'
}

/**
 * Seed pool nhân vật sẵn có của Hung (chốt 24/10/2026 + Lakol/LakasaNguyen).
 * Đường dẫn datasheet để rỗng: app tự tạo + đăng ký khi project đầu tiên
 * dùng char đó (không bịa đường dẫn). Riêng LakasaNguyen đã có RefMod thật
 * `lakasanguyen.safetensors` trong models/refmods (01/11/2026).
 */
export function seedCharacterRegistry(): CharacterRegistry {
  const base = {
    datasheet: [] as string[],
    refmod: '',
    refmodPath: '',
    lora: '',
    loraPath: '',
    voice: '',
    status: 'active' as CharacterStatus,
    subjectType: 'human' as SubjectType,
    usage: { projects: 0, last_used: null },
  }
  return {
    version: 1,
    characters: [
      {
        ...base,
        id: 'lakol',
        name: 'Lakol',
        gender: 'female',
        age_range: '23-27',
        role: 'AI KOC / lifestyle',
        persona: 'Thân thiện, năng động, đời thường',
        appearance_tags: ['vietnamese woman', 'long straight black hair', 'natural makeup', 'no mole'],
      },
      {
        ...base,
        id: 'lakasa-nguyen',
        name: 'LakasaNguyen',
        gender: 'female',
        age_range: '25-35',
        role: 'AI virtual influencer / mẫu chính của kênh',
        persona: 'Đời thường ấm áp; khi làm mẫu: lạnh lùng, trang điểm đậm',
        appearance_tags: ['vietnamese woman', 'long black wavy hair', 'mole under left eye', '1m65'],
        refmod: 'lakasanguyen.safetensors',
        voice: 'Exuberant Firecracker',
      },
      {
        ...base,
        id: 'duc-duc',
        name: 'Đức Đức',
        gender: 'male',
        age_range: '25-35',
        role: 'Mẫu nam',
        persona: 'Nam tính đời thường kiểu ca sĩ Hàn Quốc',
        appearance_tags: ['asian man', 'short textured black hair', 'light stubble'],
      },
      {
        ...base,
        id: 'nhat-nhat',
        name: 'Nhật Nhật',
        gender: 'male',
        age_range: '20-28',
        role: 'Mẫu nam trẻ',
        persona: 'Trẻ trung, nam tính đời thường kiểu ca sĩ Hàn Quốc',
        appearance_tags: ['young asian man', 'dark brown fringe hair', 'clean face'],
      },
      {
        ...base,
        id: 'van-van',
        name: 'Vân Vân',
        gender: 'female',
        age_range: '20-28',
        role: 'Mẫu nữ',
        persona: 'Trong sáng, thánh thiện, dịu dàng',
        appearance_tags: ['asian woman', 'long black hair', 'natural minimal makeup', 'no mole'],
      },
      {
        ...base,
        id: 'kieu-kieu',
        name: 'Kiều Kiều',
        gender: 'female',
        age_range: '23-32',
        role: 'Mẫu nữ',
        persona: 'Quyến rũ, sang trọng, cuốn hút',
        appearance_tags: ['asian woman', 'wavy black hair', 'glamorous makeup', 'gold tassel earrings', 'no mole'],
      },
      {
        ...base,
        id: 'to-to',
        name: 'Tố Tố',
        gender: 'female',
        age_range: '20-28',
        role: 'Mẫu nữ',
        persona: 'Trẻ trung, năng động',
        appearance_tags: ['asian woman', 'long black hair', 'natural makeup', 'no mole'],
        refmod: 'tien_to_to.safetensors',
      },
      {
        ...base,
        id: 'thuy-thuy',
        name: 'Thúy Thúy',
        gender: 'female',
        age_range: '20-28',
        role: 'Mẫu nữ',
        persona: 'Nhí nhảnh, tươi tắn, nổi bật',
        appearance_tags: ['asian woman', 'long straight pink hair', 'pearl clip', 'pink makeup'],
      },
    ],
  }
}
