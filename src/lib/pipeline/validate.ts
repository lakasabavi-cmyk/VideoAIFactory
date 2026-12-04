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
    add('framesUsed', `Shot dài ${(shot.framesUsed / 24).toFixed(2)} giây, vượt trần 8 giây mỗi shot.`)

  if (isBlank(shot.promptH3)) add('promptH3', 'Thiếu prompt H3 của shot.')
  // Step 3 không mô tả khung mở đầu/kết thúc: Step 7.0 suy first/last
  // frame từ trạng thái đầu/cuối của hành động + hướng quay của shot.

  if (params.audioMode === 'thoai' && shot.dialogue) {
    const words = shot.dialogue.line.trim().split(/\s+/).filter(Boolean).length
    if (words > 24) add('dialogue', `Câu thoại ${words} chữ, vượt tối đa 24 chữ cho một shot (một câu thoại mỗi shot, thấy rõ miệng).`)
    if (isBlank(shot.dialogue.speaker)) add('dialogue', 'Shot thoại thiếu người nói.')
  }
  if (params.audioMode === 'cam' && shot.dialogue)
    add('dialogue', 'Project câm nhưng shot có thoại.')

  // Quay quỹ đạo trọn vòng trong shot dưới 5 giây là quá nhanh, hình sẽ quét mờ.
  const prompt = (shot.promptH3 || '').toLowerCase()
  if (/(orbital|orbit)/.test(prompt) && /(360|full circle|complete circle)/.test(prompt))
    add(
      'promptH3',
      'Quỹ đạo 360 độ trong một shot ngắn quá nhanh — đổi thành cung quỹ đạo một phần (tối đa 90 độ).',
    )

  return issues
}

/** Lệch tổng thời lượng tối đa cho phép so với mục tiêu (giây). */
export const MAX_DURATION_DEVIATION_SEC = 2

/** Độ lệch tổng thời lượng của shot plan so với mục tiêu, theo giây. */
export function durationDeviationSec(shots: Shot[], targetSec: number): number {
  const totalSec = shots.reduce((a, s) => a + (s.framesUsed || 0), 0) / 24
  return Math.round((totalSec - targetSec) * 100) / 100
}

export function validateShotPlan(
  shots: Shot[],
  _script: ScriptDoc,
  params: ProjectParams
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  if (shots.length === 0) issues.push({ field: 'shots', message: 'Chưa có shot nào.' })
  for (const s of shots) issues.push(...validateShot(s, params))
  // Số lượng shot tự do (mỗi góc máy một shot); ràng buộc duy nhất là
  // tổng thời lượng lệch dưới 2 giây so với mục tiêu.
  const deviation = durationDeviationSec(shots, params.durationSec)
  if (shots.length > 0 && Math.abs(deviation) >= MAX_DURATION_DEVIATION_SEC)
    issues.push({
      field: 'framesUsed',
      message: `Tổng thời lượng lệch ${deviation > 0 ? '+' : ''}${deviation} giây so với mục tiêu ${params.durationSec} giây (cho phép dưới ${MAX_DURATION_DEVIATION_SEC} giây).`,
    })
  return issues
}
