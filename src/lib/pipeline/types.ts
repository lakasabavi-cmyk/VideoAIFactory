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
  characterHint?: string
  settingHint?: string
  /** true khi gợi ý dựa trên tìm kiếm có nguồn; false = chưa kiểm chứng. */
  grounded: boolean
}

export interface ScriptBeat {
  id: string
  title: string
  action: string
  dialogue?: { speaker: string; line: string }
}

export interface ScriptDoc {
  title: string
  logline: string
  beats: ScriptBeat[]
  feasibility: {
    verdict: 'lam_duoc' | 'don_gian_hoa' | 'can_motion_transfer' | 'bo'
    notes: string[]
    score: number // 0..16 (8 tiêu chí x 0..2)
  }
}

export type JoinKind = 'CONTINUE' | 'NEW_ANGLE' | 'FL2VA_LOCK'
export type ShotSize =
  | 'can_mat'
  | 'can_nguc'
  | 'ban_than'
  | 'toan_than'
  | 'toan_canh'

export interface Shot {
  id: string
  beatId: string
  /** Số frame dùng trên timeline (24fps), bắt buộc < 120. */
  framesUsed: number
  join: JoinKind
  sceneBlock: string
  action: string
  firstFrame: string
  lastFrame: string
  dialogue?: { speaker: string; line: string }
  // Sáu trường quay phim bắt buộc:
  shotSize: ShotSize
  framingAngles: string
  cameraMovements: string
  compositionLens: { focalMm: number; aperture: string; composition: string }
  lightingColor: string
  blocking: string
  actionAxis: {
    axis: string
    cameraSide: string
    movementDirection: string
    eyeline: string
    /** true khi shot này chủ ý đổi trục so với shot trước (kịch bản có lý do). */
    axisChangeDeclared?: boolean
  }
  promptH3?: string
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
  | 'datasheet'
  | 'refmod'
  | 'render'
  | 'stitch'
  | 'done'

export type ShotStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'warning'
  | 'failed'

export interface ShotState {
  shotId: string
  status: ShotStatus
  selectedTakeId?: string
  takes: { id: string; seed: number; score: number; note?: string }[]
  warning?: string
}

export interface ProjectState {
  projectId: string
  createdAt: string
  updatedAt: string
  params: ProjectParams
  idea: { text: string; source: 'agent' | 'user'; grounded?: boolean }
  stage: StageId
  runStatus: 'idle' | 'running' | 'paused' | 'stopped' | 'done' | 'error'
  pauseReason?: string
  script?: ScriptDoc
  shots: Shot[]
  batches: Batch[]
  currentBatchIndex: number
  shotStates: Record<string, ShotState>
  gpuBusySecThisSession: number
  warnings: string[]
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
