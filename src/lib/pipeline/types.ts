// Kiểu dữ liệu lõi của pipeline video (dùng chung renderer + main + test).
// Kế hoạch v2 (Hung duyệt tạm 03/12/2026), Cổng A.

export type VideoKind = 'short' | 'dai_tap' | 'phim_ngan'
export type AudioMode = 'cam' | 'thoai'
export type AspectRatio = '9:16' | '16:9' | '1:1' | '4:5' | '3:4'

export interface ProjectParams {
  videoKind: VideoKind
  durationSec: number
  /** Nội dung video viết về cái gì (bắt buộc). */
  content: string
  genres: string[]
  aspectRatio: AspectRatio
  audioMode: AudioMode
  character?: string
  setting?: string
  note?: string
  /** Ảnh tham chiếu người dùng tải lên (KOC/KOL, sản phẩm, bối cảnh). */
  referenceImages?: ReferenceImage[]
  /** LoRA RefMod có sẵn người dùng chọn (Step 4 dùng luôn, không trích mới). */
  existingRefmod?: string
}

export interface ReferenceImage {
  id: string
  name: string
  role: 'character' | 'product' | 'setting'
  /** Đường dẫn file đã lưu (staging trước khi có project; trong project sau khi duyệt). */
  file: string
}

export const GENRE_PRESETS = [
  'Hành động',
  'Anime',
  'Hài hước',
  'Quảng cáo',
  'Tình cảm',
  'Kinh dị',
  'Nhảy',
  'Võ thuật',
  'Đạp xe',
  'Cưỡi ngựa',
  'Trượt ván',
  'Đời thường',
] as const

export function defaultAspectForKind(kind: VideoKind): AspectRatio {
  return kind === 'short' ? '9:16' : '16:9'
}

export interface IdeaSuggestion {
  id: string
  title: string
  hook: string
  summary: string
  whyTrend: string
  /** Giới thiệu sản phẩm/chủ đề Agent nhận diện từ ảnh tham chiếu. */
  productNote?: string
  characterHint?: string
  settingHint?: string
  /** true khi gợi ý dựa trên tìm kiếm có nguồn; false = chưa kiểm chứng. */
  grounded: boolean
  /** Nhóm trend trong kho (1 Emerging, 2 Rising, 3 Widespread) khi gợi ý từ kho trend. */
  trendGroup?: 1 | 2 | 3
  /** Chủ đề trend gốc trong kho mà ý tưởng bám vào. */
  sourceTrend?: string
  /** Đánh giá khoảng trống nội dung (thảo luận cao, video đã làm thấp). */
  gapNote?: string
  /** Góc làm mới đề xuất (không nhái video gốc). */
  angle?: string
  /** Máy-quay-dẫn-dắt được không: true = máy kể chuyện + động tác đơn giản; false = cần vũ đạo/động tác phức tạp (khả thi thấp, không loại). */
  cameraLed?: boolean
  /** Ghi chú chuyển động khó khi cameraLed = false. */
  motionNote?: string
}

export interface ScriptBeat {
  id: string
  title: string
  action: string
  /** Thời lượng nhịp (giây) để hiển thị timecode và chia shot. */
  durationSec?: number
  /** Góc máy & chuyển động máy gợi ý cho nhịp này. */
  camera?: string
  /** Hình ảnh chi tiết khán giả nhìn thấy trong nhịp. */
  visual?: string
  /** Âm thanh & lời bình (SFX, nhạc, VO) của nhịp. */
  audio?: string
  dialogue?: { speaker: string; line: string }
}

export interface ScriptDoc {
  title: string
  logline: string
  /** Phong cách tổng thể của video (vd "Huyền bí, quyền lực, sang trọng — High-end Commercial"). */
  style?: string
  /** Thiết kế âm thanh tổng thể (nhạc nền, SFX, giọng đọc). */
  soundDesign?: string
  beats: ScriptBeat[]
  feasibility: {
    verdict: 'lam_duoc' | 'don_gian_hoa' | 'can_motion_transfer' | 'bo'
    notes: string[]
    score: number // 0..16 (8 tiêu chí x 0..2)
  }
}

export type JoinKind = 'CONTINUE' | 'NEW_ANGLE' | 'FL2VA_LOCK'
/**
 * Lớp chuyển động của shot (Agent gắn ở Step 3): 'light' = chuyển động
 * nhẹ liên tục mà prompt chữ điều khiển được (đi, bơi, đạp xe, quay đầu,
 * cầm nắm, diễn mặt) — viết theo cấu trúc 6 mô-đun; 'complex' = nhảy/động tác
 * phức tạp, tay ngón chính xác, nhiều bước — chữ không điều khiển nổi,
 * để dành đường Motion sau này.
 */
export type MotionClass = 'light' | 'complex'
export type ShotSize =
  | 'can_mat'
  | 'can_nguc'
  | 'ban_than'
  | 'toan_than'
  | 'toan_canh'

export interface Shot {
  id: string
  beatId?: string
  /** Số frame dùng trên timeline (24fps), bắt buộc < 120. */
  framesUsed: number
  /** Thời lượng shot (giây) = framesUsed/24; frame sinh H3 là mức 17n+5 phủ đủ. */
  durationSec?: number
  join: JoinKind
  sceneBlock?: string
  /**
   * Hành động của shot, nêu rõ tư thế bắt đầu và tư thế kết thúc:
   * Step 7.0 suy first frame từ trạng thái đầu, last frame (FL2VA_LOCK)
   * từ trạng thái cuối của hành động này — Step 3 không mô tả khung
   * riêng (tránh đốt token hai lần).
   */
  action?: string
  dialogue?: { speaker: string; line: string }
  // Chi tiết quay phim do Agent tự tả bằng chữ theo kịch bản (app không
  // biết trước kịch bản nên không ép mã cỡ cảnh hay số tiêu cự):
  camera?: string
  lens?: string
  lighting?: string
  composition?: string
  actionAxis?: string
  promptH3?: string
  /** Lớp chuyển động Agent gắn ở Step 3 (thiếu/sai thì app ép về 'light' kèm cảnh báo). */
  motionClass?: MotionClass
  /** Ràng buộc phủ định của shot (đã kèm vào promptH3 dạng câu Avoid). */
  negativeConstraints?: string
}

/**
 * Khe ảnh tham chiếu (Picture 1..n) của một shot khi sinh first frame:
 * app tính từ datasheet + ảnh tải lên + liên tục shot trước, gửi kèm
 * Agent ở Step 7.0 để Agent biết khe nào là gì; câu gọi khe do app
 * gắn vào prompt cuối, Agent không tự viết số khe.
 */
export interface KeyframeSlotInfo {
  /** Shot POV: máy là mắt nhân vật, không nạp chân dung. */
  pov: boolean
  /** Khe chân dung nhân vật (Picture 1, Picture 2 toàn thân nếu có). */
  characterSlots: number[]
  /** Khe ảnh sản phẩm người dùng tải lên. */
  productSlots: number[]
  /** Khe ảnh bối cảnh người dùng tải lên. */
  sceneSlots: number[]
  /** Khe first frame shot trước (shot CONTINUE), null khi không có. */
  continuitySlot: number | null
}

export interface ScaleEstimate {
  totalFrames: number
  estimatedShots: number
  estimatedRenderMinutes: number
  estimatedBatches: number
  needsSplitWarning: boolean
  warningText?: string
}

export interface Batch {
  id: string
  shotIds: string[]
  estimatedMinutes: number
  sceneBlocks: string[]
}

export type StageId =
  | 'idea'
  | 'script'
  | 'shots'
  | 'prompts'
  | 'front'
  | 'datasheet'
  | 'refmod'
  | 'keyframes'
  | 'render'
  | 'dedupe'
  | 'stitch'
  | 'done'

export type ShotStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'warning'
  | 'failed'

/** Một take đã render của shot, kèm sidecar để chạy lại đúng take. */
export interface TakeRecord {
  id: string
  seed: number
  score: number
  /** Đường dẫn file take trong thư mục project (tương đối). */
  file?: string
  promptH3?: string
  firstFrameFile?: string
  lastFrameFile?: string
  genFrames?: number
  renderSec?: number
  maxTempC?: number | null
  /** Điểm khớp thoại ASR 0..1 (shot có thoại). */
  dialogueMatch?: number
  note?: string
}

export interface ShotState {
  shotId: string
  status: ShotStatus
  selectedTakeId?: string
  takes: TakeRecord[]
  warning?: string
  /** Prompt đã sửa ở vòng sửa prompt (nếu có). */
  revisedPrompt?: string
  /** Tổng giây render của shot (mọi take). */
  renderSecTotal?: number
  /** Frame bắt đầu lấy khi ghép: luôn bỏ frame đầu (ảnh tham chiếu); CONTINUE bỏ thêm frame trùng. */
  stitchStartFrame?: number
}

/** Loại chủ thể của nhân vật, phân loại từ Picture 1 ở Step 4 — quyết định mẫu prompt datasheet. */
export type SubjectType = 'human' | 'animal' | 'object' | 'cartoon'

/** Mô tả nhân vật Agent thiết kế cho datasheet (nhận diện tạo từ chữ). */
export interface CharacterBrief {
  /** Mô tả ngoại hình đầy đủ (tuổi, dáng, tóc, mặt) bằng tiếng Anh cho prompt ảnh. */
  description: string
  /** Trang phục chuẩn của nhân vật trong project. */
  outfit: string
  /** Nốt ruồi: phía màn hình khi nhìn thẳng ('left' = trái màn hình). */
  moleSide: 'left' | 'right' | 'none'
  /** Người hay sinh vật — quyết định mẫu prompt dataset cố định của app. */
  kind?: 'human' | 'creature'
  /** Prompt tạo ảnh chân dung chính diện do Agent viết (Agent hiểu ngữ cảnh). */
  frontPrompt?: string
  /**
   * Mô tả phong cách thị giác một dòng đọc từ ảnh Picture 1 sau Step 4
   * (vd "cute 3D cartoon illustration, mushroom hat"). Prompt datasheet
   * tiêm dòng này để khóa phong cách theo ảnh tham chiếu thay vì mặc
   * định chụp thật.
   */
  styleDescriptor?: string
  /** Loại chủ thể phân loại từ Picture 1 (người/động vật/vật thể/hoạt hình). */
  subjectType?: SubjectType
  /**
   * Wardrobe của project (mũ, đạo cụ, trang phục cảnh) tách khỏi nhận
   * diện: datasheet/RefMod là nhân vật trần không phụ kiện; wardrobe
   * chỉ mặc vào ở bước first frame theo từng shot.
   */
  wardrobe?: string[]
  /** Phụ kiện nhìn thấy trên Picture 1 (phân loại Step 4 đọc được) — prompt góc datasheet phải gỡ chúng ra. */
  picture1Accessories?: string[]
}

export interface DatasheetImage {
  angle: 'front' | 'three_quarter_left' | 'three_quarter_right' | 'full_body' | 'crying' | 'head_down' | 'head_up'
  /** Đường dẫn tương đối trong thư mục project. */
  file: string
  score: number
  attempts: number
  seed: number
  /** Prompt nguyên văn đã gửi tạo ảnh này (rỗng = ảnh nạp từ kho/tải lên, không sinh tại đây). */
  prompt?: string
  /** QC góc chụp: true = đạt, false = chưa đạt, undefined = chưa chấm được. */
  qcPass?: boolean
  /** Khớp phong cách với Picture 1 (kiểm ở 5.7): true/false, undefined = chưa kiểm được. */
  styleOk?: boolean
}

export interface QcReport {
  projectId: string
  generatedAt: string
  title: string
  durationSec: number
  totalFrames: number
  masterFile: string
  warnings: string[]
  shots: {
    shotId: string
    join: JoinKind
    framesUsed: number
    selectedTakeId?: string
    score?: number
    seed?: number
    dialogueMatch?: number
    renderSec?: number
    warning?: string
  }[]
  datasheet?: { angle: string; score: number; attempts: number }[]
  refmodIdentityScore?: number
  joins: { fromShot: string; toShot: string; overlapDropped: number; similarity?: number }[]
}

/** Kết quả khớp nhân vật với registry của kênh (hiện ở cổng Step 3 để Hung ghi đè). */
export interface CharacterMatchState {
  requirement: import('./characters').CharacterRequirement
  /** Char được chọn (undefined = không có char phù hợp, sẽ tạo mới). */
  characterId?: string
  characterName?: string
  /** Lý do khớp (Agent xếp hạng) hoặc lý do không khớp. */
  reason: string
  /** Ứng viên qua lọc cứng, kèm tình trạng tài sản để UI hiện lựa chọn ghi đè. */
  candidates: { id: string; name: string; hasFullAssets: boolean; hasAnyAssets: boolean }[]
  /** Hung đã ghi đè lựa chọn ở cổng duyệt. */
  overridden?: boolean
  /** Tài sản registry đã nạp vào project (bỏ qua phần Step 4–6 đã đủ). */
  assetsApplied?: 'full' | 'partial'
  /** Người dùng chạy lại Step 4–6: tạo lại tài sản thay vì nạp từ kho. */
  forceRecreate?: boolean
  /** Đã cộng usage vào registry cho project này chưa (chống cộng trùng). */
  usageCounted?: boolean
}

/** Cộng dồn token Agent của project (đo tiền thật, gồm token thinking). */
export interface AgentUsageTotals {
  calls: number
  cacheHits: number
  promptTokens: number
  outputTokens: number
  thoughtsTokens: number
  cachedTokens: number
}

export interface StepTiming {
  startedAt: string
  finishedAt?: string
  percent: number
  tool?: string
  error?: string
}

export interface ProjectState {
  projectId: string
  createdAt: string
  updatedAt: string
  params: ProjectParams
  idea: { text: string; source: 'agent' | 'user'; grounded?: boolean }
  stage: StageId
  runStatus: 'idle' | 'running' | 'paused' | 'stopped' | 'done' | 'error' | 'waiting'
  /** Chế độ chạy: manual = dừng duyệt sau từng step; auto = chạy thẳng. */
  mode?: 'manual' | 'auto'
  /** Các step người dùng đã duyệt đạt (chế độ manual). */
  approvedSteps?: string[]
  /** Step đang chờ duyệt (runStatus = waiting). */
  gateStep?: string
  pauseReason?: string
  script?: ScriptDoc
  shots: Shot[]
  batches: Batch[]
  currentBatchIndex: number
  shotStates: Record<string, ShotState>
  gpuBusySecThisSession: number
  warnings: string[]
  /** Nhãn bước đang chạy cho UI (vd "Sinh datasheet 3/6"). */
  stageProgress?: string
  // Ý tưởng của lượt chạy (hiển thị ở cột phải suốt dây chuyền).
  ideas?: IdeaSuggestion[]
  chosenIdeaIndex?: number
  // Thời gian + % + tool của từng step ở cột trái.
  stepTimings?: Record<string, StepTiming>
  // Kế hoạch cắt frame trùng của Step 9, Step 10 nối theo kế hoạch này.
  /** Kết quả kiểm tra bộ datasheet cuối Step 5: đủ 7 ảnh đạt mới qua Step 6. */
  datasheetCheck?: {
    angle: string
    ok: boolean
    score: number
    reason?: string
    /** Khớp phong cách với Picture 1: false = lệch rõ, undefined = chưa kiểm được. */
    styleOk?: boolean
    styleNote?: string
    /** Sạch phụ kiện: false = còn mũ/đạo cụ trên nhân vật, undefined = chưa kiểm được. */
    accessoryOk?: boolean
    accessories?: string[]
    /** Đã sinh lại một lần vì lệch phong cách hoặc còn phụ kiện. */
    regenerated?: boolean
  }[]
  dedupePlan?: {
    segments: { shotId: string; startFrame: number; frameCount: number; hasAudio: boolean; black?: boolean }[]
    joins: { fromShot: string; toShot: string; overlapDropped: number; similarity?: number }[]
  }
  characterBrief?: CharacterBrief
  /** Step 3/4: kịch bản có người/sinh vật cần giữ nhất quán hay không. */
  needsCharacter?: { value: boolean; reason: string }
  /** Khớp nhân vật với registry của kênh (Step 3). */
  characterMatch?: CharacterMatchState
  /** Tóm tắt kịch bản ≤200 token, sinh một lần sau Step 2 cho các step sau. */
  scriptSummary?: string
  /** Cộng dồn token Agent của project. */
  agentUsage?: AgentUsageTotals
  datasheet?: DatasheetImage[]
  refmod?: { file: string; testClipFile?: string; identityScore?: number }
  /** Kết quả Step 4 trả về cột phải: đã tạo LoRA RefMod hoặc bypass. */
  refmodStep?: { mode: 'created' | 'bypass'; loraName?: string; message: string }
  keyframes?: Record<
    string,
    { first?: string; last?: string; score?: number; firstPrompt?: string; lastPrompt?: string }
  >
  masterFile?: string
  qcReport?: QcReport
  /** Trạng thái nghỉ làm mát hiện tại (null khi không nghỉ). */
  resting?: {
    reason: string
    tempC: number | null
    untilBelowC: number
    restingSince: string
    minRestSec: number
  } | null
}

export interface HealthRules {
  maxContinuousMinutes: number
  batchRestMinMinutes: number
  resumeBelowC: number
  softPauseC: number
  hardStopC: number
  sessionBudgetHours: number
}

export const DEFAULT_HEALTH_RULES: HealthRules = {
  maxContinuousMinutes: 40,
  batchRestMinMinutes: 5,
  resumeBelowC: 60,
  softPauseC: 78,
  hardStopC: 85,
  sessionBudgetHours: 4,
}
