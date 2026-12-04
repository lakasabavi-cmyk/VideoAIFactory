/**
 * Model Gemini theo nhóm step (Hung chốt 04/12/2026, pay-as-you-go):
 * sáng tạo (kịch bản + chuyển thể) dùng model mạnh nhất, ý tưởng dùng
 * Flash cân bằng, việc máy móc dùng Flash-Lite rẻ. Người dùng sửa
 * được trong Cài đặt (stepModels ghi đè mặc định).
 */

export type StepModelGroup = 'creative' | 'ideas' | 'mechanical'

export const DEFAULT_STEP_MODELS: Record<StepModelGroup, string> = {
  creative: 'gemini-4-hydrogen',
  ideas: 'gemini-3.8-flash',
  mechanical: 'gemini-3.5-flash-lite',
}

/** Chuỗi dự phòng khi model chính 429/503: Flash rồi Flash-Lite. */
export const GEMINI_FALLBACK_CHAIN = ['gemini-3.8-flash', 'gemini-3.5-flash-lite']

const STEP_GROUPS: Record<string, StepModelGroup> = {
  'step2-script': 'creative',
  'step3-convert': 'creative',
  'step4-design-character': 'creative',
  'step1-ideas': 'ideas',
  'step1-trends': 'ideas',
  'step2-analyze': 'ideas',
  'step3-adjust-durations': 'mechanical',
  'step3-character-check': 'mechanical',
  'step3-character-requirement': 'mechanical',
  'step3-character-rank': 'mechanical',
  'step4-subject-classify': 'mechanical',
  'step5.7-style-check': 'mechanical',
  'step7-keyframe-prompts': 'mechanical',
  translate: 'mechanical',
  'vision-score': 'mechanical',
}

export function stepModelGroup(step: string): StepModelGroup | null {
  return STEP_GROUPS[step] ?? null
}

export interface StepModelConfig {
  providerId: string
  model: string
  stepModels?: Partial<Record<StepModelGroup, string>>
}

/**
 * Model cho một lượt gọi: chỉ áp cho provider Gemini (tên model Gemini
 * không dùng cho provider khác). Cài đặt ghi đè thắng mặc định; step
 * không thuộc nhóm nào dùng model chính trong Cài đặt.
 */
export function resolveStepModel(step: string, cfg: StepModelConfig): string {
  if (cfg.providerId !== 'gemini') return cfg.model
  const group = stepModelGroup(step)
  if (!group) return cfg.model || DEFAULT_STEP_MODELS.ideas
  const override = cfg.stepModels?.[group]?.trim()
  return override || DEFAULT_STEP_MODELS[group]
}

/** Thứ tự thử model: model của step, rồi chuỗi dự phòng (khử trùng). */
export function modelFallbackChain(primary: string): string[] {
  return [...new Set([primary, ...GEMINI_FALLBACK_CHAIN])]
}

/**
 * Nhãn tool của task: luôn lấy model đã phân giải cho đúng step nội bộ,
 * không lấy model chính chung của provider. Nhờ vậy Step viết kịch bản
 * hiện Hydrogen mặc định và đổi theo ghi đè trong Cài đặt.
 */
export function agentToolLabelForStep(step: string, cfg: StepModelConfig): string {
  if (cfg.providerId === 'stub') return 'Agent mẫu'
  const providerLabel =
    cfg.providerId === 'meta'
      ? 'Meta'
      : cfg.providerId === 'openai'
        ? 'ChatGPT'
        : cfg.providerId === 'anthropic'
          ? 'Claude'
          : 'Gemini'
  const fallbackModel = cfg.providerId === 'meta' ? 'muse-spark-1.3' : DEFAULT_STEP_MODELS.ideas
  const model = resolveStepModel(step, { ...cfg, model: cfg.model || fallbackModel }) || fallbackModel
  return `${providerLabel} · ${model}`
}
