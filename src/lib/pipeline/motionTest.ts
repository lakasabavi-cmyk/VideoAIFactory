/**
 * Tab Test động tác: kiểu dữ liệu + hàm thuần dùng chung giữa UI, Agent
 * và runner. Một batch = nhiều prompt động tác ngắn trên một nhân vật
 * mặc định, seed cố định cho cả batch; video đạt chạy lại độ phân giải
 * cao với đúng prompt + seed.
 */
import type { AspectRatio } from './types'

/**
 * Độ phân giải đo bằng pixel như 10Eros: kích thước gắn với tỷ lệ đã
 * chọn. H3 yêu cầu chiều chia hết cho 32 (736 = 23×32) nên mọi kích
 * thước đều được nắn về bội số 32 gần nhất — vd 1080 thành 1088.
 */
export interface MotionSize {
  width: number
  height: number
}

export function snapTo32(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 736
  return Math.max(256, Math.round(value / 32) * 32)
}

export function snapSize(size: MotionSize): MotionSize {
  return { width: snapTo32(size.width), height: snapTo32(size.height) }
}

export function sizeLabel(size: MotionSize): string {
  return `${size.width}×${size.height}`
}

export function megapixelsForSize(size: MotionSize): number {
  return Math.round(((size.width * size.height) / 1_000_000) * 1000) / 1000
}

/** Kích thước preset theo tỷ lệ (mức đầu tiên là mặc định test 0.40 MP). */
export const MOTION_SIZE_PRESETS: Record<string, MotionSize[]> = {
  '9:16': [
    { width: 480, height: 864 },
    { width: 736, height: 1280 },
    { width: 1088, height: 1920 },
    { width: 1440, height: 2560 },
  ],
  '16:9': [
    { width: 864, height: 480 },
    { width: 1280, height: 736 },
    { width: 1920, height: 1088 },
    { width: 2560, height: 1440 },
  ],
  '1:1': [
    { width: 640, height: 640 },
    { width: 1024, height: 1024 },
    { width: 1536, height: 1536 },
    { width: 2048, height: 2048 },
  ],
}

export function sizePresetsForAspect(aspect: string): MotionSize[] {
  return MOTION_SIZE_PRESETS[aspect] ?? MOTION_SIZE_PRESETS['9:16']
}

/** Kích thước lớn hơn kế tiếp cho nút chạy lại độ phân giải cao. */
export function higherSize(aspect: string, current: MotionSize): MotionSize {
  const presets = sizePresetsForAspect(aspect)
  const currentMp = megapixelsForSize(current)
  const next = presets.find((p) => megapixelsForSize(p) > currentMp + 0.01)
  return next ?? presets[presets.length - 1]
}

export const MOTION_EXPRESSIONS = ['Vui vẻ', 'Nhí nhảnh', 'Lạnh lùng', 'Ngạc nhiên', 'Tự nhiên'] as const

export const MOTION_RANDOM = 'Ngẫu nhiên'

export const MOTION_CAMERA_ANGLES = [
  'Toàn thân',
  'Bán thân',
  'Cận mặt',
  'Góc thấp',
  'Góc cao',
  'Ba phần tư',
  'POV',
] as const

export const MOTION_CAMERA_MOVES = [
  'Tĩnh',
  'Đẩy tới',
  'Kéo ra',
  'Lia ngang',
  'Vòng quanh',
  'Theo nhân vật',
  'Cầm tay nhẹ',
] as const

export type MotionGroundingKind = 'reference' | 'research' | 'none'

/** Từ khóa dáng người mẫu gắn vào prompt khi nhân vật là nữ — chống prior chân tay to của H3. */
export const FEMALE_FASHION_BODY =
  'elegant fashion-model proportions, long slender legs, slim graceful arms, soft graceful lines, delicate ankles'

/**
 * Gắn từ khóa dáng người mẫu vào prompt theo giới tính nhân vật.
 * Nữ → thêm câu dáng người mẫu (danh từ dương, không lệnh cấm).
 * Nam/sinh vật → giữ nguyên prompt.
 */
/**
 * Gắn trang phục người dùng chỉ định vào prompt. Rỗng/"none" thì giữ
 * nguyên — model tự chọn trang phục trong RefMod hoặc tự tạo.
 */
export function applyOutfit(prompt: string, outfit: string): string {
  const o = outfit.trim()
  if (!o || o.toLowerCase() === 'none') return prompt
  const base = prompt.trim().replace(/\.?\s*$/, '.')
  return `${base} Subject 1 wears ${o}.`
}

export function applyGenderBodyKeywords(prompt: string, gender: string): string {
  if (gender !== 'female') return prompt
  if (prompt.toLowerCase().includes('fashion-model proportions')) return prompt
  const base = prompt.trim().replace(/\.?\s*$/, '.')
  return `${base} Subject 1 has ${FEMALE_FASHION_BODY}.`
}

/** Video/ảnh tham chiếu động tác người dùng tải lên (file trong staging của app). */
export interface MotionReferenceMedia {
  id: string
  name: string
  kind: 'video' | 'image'
  mime: string
  /** Đường dẫn tuyệt đối tới file staging trên máy người dùng. */
  file: string
  sizeBytes: number
  /** Băm nội dung file — thành phần khóa đệm để hai tham chiếu khác nhau không đụng nhau. */
  hash: string
}

/** Kết quả Agent viết prompt test động tác kèm nguồn gốc động tác. */
export interface MotionPromptResult {
  prompts: string[]
  groundingKind: MotionGroundingKind
  /** Động tác có truy được về nguồn thật (tham chiếu hoặc tra cứu có nguồn) hay không. */
  grounded: boolean
  /** Cảnh báo hiển thị ở cột task (vd tra cứu không có nguồn, provider không xem được video). */
  warning?: string
}

export interface MotionTestInput {
  aspectRatio: AspectRatio
  durationSec: number
  width: number
  height: number
  topic: string
  /** "Ngẫu nhiên" hoặc động tác chỉ định cụ thể. */
  movement: string
  /** "Ngẫu nhiên" hoặc góc máy chỉ định. */
  cameraAngle: string
  /** "Ngẫu nhiên" hoặc chuyển động máy chỉ định. */
  cameraMove: string
  expression: string
  characterId: string
  setting: string
  /** Trang phục chỉ định; rỗng = model tự chọn theo RefMod hoặc tự tạo. */
  outfit: string
  count: number
  seed: number
  /** Video/ảnh tham chiếu động tác (rỗng = Agent tra cứu động tác thật). */
  referenceMedia?: MotionReferenceMedia[]
  /** Link YouTube Shorts tham chiếu do người dùng gửi (ưu tiên cao nhất). */
  youtubeUrls?: string[]
  /** false = Agent tự sáng tạo động tác, không tra cứu nguồn (tiết kiệm token). Mặc định true. */
  useReferenceSource?: boolean
}

/** Phần đầu vào gửi Agent (Agent không biết nhân vật/seed/độ phân giải). */
export interface MotionTestAgentInput {
  topic: string
  movement: string
  cameraAngle: string
  cameraMove: string
  expression: string
  setting: string
  aspectRatio: AspectRatio
  durationSec: number
  count: number
  referenceMedia?: MotionReferenceMedia[]
  youtubeUrls?: string[]
  useReferenceSource?: boolean
}

export type MotionTestStatus = 'pending' | 'running' | 'done' | 'error'

export interface MotionTestRecord {
  id: string
  batchId: string
  createdAt: string
  characterId: string
  characterName: string
  refmodFile: string
  /** Prompt đầy đủ đã chạy (sửa được trước khi chạy lại). */
  prompt: string
  /** Prompt gốc Agent trả (không sửa). */
  agentPrompt: string
  seed: number
  aspect: string
  durationSec: number
  width: number
  height: number
  topic: string
  movement: string
  cameraAngle: string
  cameraMove: string
  expression: string
  setting: string
  /** Nguồn gốc động tác của batch: tham chiếu / tra cứu / chưa kiểm chứng. */
  groundingKind: MotionGroundingKind
  grounded: boolean
  groundingWarning: string
  /** Tên file tham chiếu động tác đã dùng (nối bằng dấu phẩy, rỗng khi tra cứu). */
  referenceNames: string
  /** Đường dẫn tương đối trong thư mục motion-tests (rỗng khi chưa có video). */
  videoFile: string
  status: MotionTestStatus
  error: string
  /** Bản ghi gốc khi chạy lại độ phân giải cao. */
  parentId: string
  /** 'test' = video test đơn; 'stitched' = video ghép từ thư viện. */
  kind: 'test' | 'stitched'
  /** Với video ghép: danh sách id clip nguồn theo thứ tự ghép. */
  sourceIds: string[]
  /** Trang phục chỉ định của batch (rỗng = model tự chọn). */
  outfit: string
  /** Token Agent của cả batch (mọi record trong batch mang cùng số tổng). */
  tokenIn: number
  tokenOut: number
  tokenThinking: number
  tokenCalls: number
  startedAt: string
  finishedAt: string
  renderSec: number
}

export interface MotionTestState {
  items: MotionTestRecord[]
  running: boolean
  /** Batch đang chạy (rỗng khi không chạy). */
  batchId: string
  /** Agent đang viết prompt cho batch. */
  agentRunning: boolean
  agentStartedAt: string
  /** Cảnh báo nguồn động tác của batch đang chạy (hiện ở cột task). */
  agentWarning: string
  resting: { reason: string; tempC: number | null; untilBelowC: number } | null
  error: string
}

export const MAX_MOTION_TEST_COUNT = 20

export function clampMotionCount(n: number): number {
  if (!Number.isFinite(n)) return 1
  return Math.min(MAX_MOTION_TEST_COUNT, Math.max(1, Math.round(n)))
}

export function clampMotionDuration(n: number): number {
  if (!Number.isFinite(n)) return 3
  return Math.min(5, Math.max(2, Math.round(n)))
}

/**
 * Hàng rào nhận diện: prompt test động tác tuyệt đối không tả mặt, tóc,
 * nốt ruồi, trang phục — nhận diện nằm ở RefMod, prompt chỉ có
 * subject 1 + cảnh/hành động/biểu cảm. Trả danh sách cụm từ vi phạm.
 */
const IDENTITY_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /\b(hair|hairstyle|ponytail|bangs|fringe)\b/i, label: 'tóc' },
  { re: /\b(mole|beauty mark|freckles?)\b/i, label: 'nốt ruồi/tàn nhang' },
  { re: /\b(oval face|round face|facial features|face shape|jawline|cheekbones?)\b/i, label: 'khuôn mặt' },
  { re: /\b(wearing|dressed in|outfit|dress|skirt|shirt|jacket|suit|uniform|swimsuit|bikini|heels|sneakers)\b/i, label: 'trang phục' },
  { re: /\b(beautiful|pretty|gorgeous|handsome) (woman|girl|man|boy|face)\b/i, label: 'tả ngoại hình' },
  { re: /\b\d{2}[- ]year[- ]old\b/i, label: 'tuổi' },
]

export function identityDescriptionHits(prompt: string): string[] {
  const hits: string[] = []
  for (const { re, label } of IDENTITY_PATTERNS) {
    if (re.test(prompt)) hits.push(label)
  }
  return hits
}

/** Chuẩn hóa kết quả Agent: chỉ giữ chuỗi không rỗng, khử trùng nguyên văn. */
export function cleanMotionPrompts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    const text = typeof item === 'string' ? item.trim() : ''
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
}

/** Kiểm tra bộ prompt Agent trả: đủ số lượng + không tả nhận diện. */
export function motionPromptIssues(prompts: string[], count: number): string[] {
  const issues: string[] = []
  if (prompts.length !== count) {
    issues.push(`cần đúng ${count} prompt, nhận được ${prompts.length}`)
  }
  prompts.forEach((p, i) => {
    const hits = identityDescriptionHits(p)
    if (hits.length > 0) issues.push(`prompt ${i + 1} tả nhận diện (${hits.join(', ')})`)
    if (!/subject 1/i.test(p)) issues.push(`prompt ${i + 1} thiếu "subject 1"`)
  })
  return issues
}
