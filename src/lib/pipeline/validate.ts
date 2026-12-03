import { MAX_FRAMES_PER_SHOT } from './estimate'
import type { ProjectParams, ScriptDoc, Shot } from './types'

export interface ValidationIssue {
  shotId?: string
  field: string
  message: string
}

function isBlank(s: string | undefined): boolean {
  return !s || s.trim().length === 0
}

/**
 * Kiểm tra shot plan — chỉ khóa thao tác của pipeline (số frame, prompt có mặt,
 * thoại vừa shot), không chấm nội dung sáng tạo của Agent: ống kính, ánh sáng,
 * góc máy nằm trong prompt H3 do Agent viết.
 */
export function validateShot(shot: Shot, params: ProjectParams): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const add = (field: string, message: string) =>
    issues.push({ shotId: shot.id, field, message })

  if (!shot.framesUsed || shot.framesUsed < 1) add('framesUsed', 'Thiếu số frame dùng.')
  if (shot.framesUsed > MAX_FRAMES_PER_SHOT)
    add('framesUsed', `Frame dùng ${shot.framesUsed} vượt trần ${MAX_FRAMES_PER_SHOT} (mỗi góc quay dưới 5 giây).`)

  if (isBlank(shot.promptH3)) add('promptH3', 'Thiếu prompt H3 của shot.')

  if (params.audioMode === 'thoai' && shot.dialogue) {
    const words = shot.dialogue.line.trim().split(/\s+/).filter(Boolean).length
    if (words > 15) add('dialogue', `Câu thoại ${words} chữ, vượt tối đa 15 chữ cho shot dưới 5 giây.`)
    if (isBlank(shot.dialogue.speaker)) add('dialogue', 'Shot thoại thiếu người nói.')
  }
  if (params.audioMode === 'cam' && shot.dialogue)
    add('dialogue', 'Project câm nhưng shot có thoại.')

  // Quay quỹ đạo trọn vòng trong shot dưới 5 giây là quá nhanh, hình sẽ quét mờ.
  const prompt = (shot.promptH3 || '').toLowerCase()
  if (/(orbital|orbit)/.test(prompt) && /(360|full circle|complete circle)/.test(prompt))
    add(
      'promptH3',
      'Quỹ đạo 360 độ trong shot dưới 5 giây quá nhanh — đổi thành cung quỹ đạo một phần (tối đa 90 độ).',
    )

  return issues
}

export function validateShotPlan(
  shots: Shot[],
  _script: ScriptDoc,
  params: ProjectParams
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (shots.length === 0) issues.push({ field: 'shots', message: 'Chưa có shot nào.' })
  for (const s of shots) issues.push(...validateShot(s, params))
  const totalFrames = shots.reduce((a, s) => a + (s.framesUsed || 0), 0)
  const target = Math.round(params.durationSec * 24)
  if (shots.length > 0 && Math.abs(totalFrames - target) > 24)
    issues.push({
      field: 'framesUsed',
      message: `Tổng frame ${totalFrames} lệch mục tiêu ${target} hơn 1 giây.`,
    })
  return issues
}
