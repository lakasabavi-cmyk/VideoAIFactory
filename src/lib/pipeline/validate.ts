import { MAX_FRAMES_PER_SHOT } from './estimate'
import type { MotionClass, ProjectParams, ScriptDoc, Shot } from './types'

export interface ValidationIssue {
  shotId?: string
  field: string
  message: string
}

function isBlank(s: string | undefined): boolean {
  return !s || s.trim().length === 0
}

/**
 * Ép motionClass về enum hợp lệ: Agent trả thiếu hoặc sai giá trị thì
 * về 'light' kèm cảnh báo (không chặn pipeline vì một nhãn phụ; shot
 * 'complex' thật mà bị ép về 'light' sẽ lộ ở cổng duyệt Step 3).
 */
export function coerceMotionClass(
  shotId: string,
  value: unknown,
): { motionClass: MotionClass; warning?: string } {
  if (value === 'light' || value === 'complex') return { motionClass: value }
  return {
    motionClass: 'light',
    warning: `Shot ${shotId}: motionClass "${String(value ?? '')}" không hợp lệ — ép về "light". Kiểm tra ở cổng duyệt Step 3.`,
  }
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
  if (
    shot.motionClass !== undefined &&
    shot.motionClass !== 'light' &&
    shot.motionClass !== 'complex'
  )
    add('motionClass', `motionClass "${String(shot.motionClass)}" không hợp lệ (chỉ "light" hoặc "complex").`)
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

/**
 * Cảnh báo cấu trúc 6 mô-đun (Hung duyệt 05/12/2026) — chỉ cảnh báo ở
 * cổng duyệt Step 3, không chặn và không kích hoạt lượt Agent sửa lại:
 * (1) prompt thiếu mô-đun tiếng thì H3 tự bổ sung nhạc/tiếng lạ;
 * (2) thời lượng mở đầu prompt (mô-đun thông số) lệch thời lượng shot
 * thì model và khung frame không cùng một nhịp. Chỉ kiểm cấu trúc,
 * không chấm nội dung sáng tạo.
 */
export function sixModuleWarnings(shots: Shot[], _params: ProjectParams): string[] {
  const warnings: string[] = []
  const soundCue =
    /(no background music|background music|ambient|sound|soundscape|audio|no dialogue|no extra voices)/i
  for (const shot of shots) {
    const prompt = (shot.promptH3 || '').trim()
    if (!prompt) continue
    if (!soundCue.test(prompt))
      warnings.push(
        `Shot ${shot.id}: prompt thiếu mô-đun tiếng (âm thanh môi trường / "no background music") — H3 có thể tự bổ sung nhạc hoặc tiếng lạ.`,
      )
    const shotSec = (shot.framesUsed || 0) / 24
    const opening = prompt.slice(0, 60)
    const m = opening.match(/(\d+(?:\.\d+)?)\s*(?:seconds?|s)\b/i)
    if (!m)
      warnings.push(
        `Shot ${shot.id}: prompt thiếu mô-đun thông số mở đầu (thời lượng shot ${shotSec.toFixed(2)} giây).`,
      )
    else if (Math.abs(parseFloat(m[1]) - shotSec) > 0.6)
      warnings.push(
        `Shot ${shot.id}: prompt mở đầu "${m[1]} seconds" lệch thời lượng shot ${shotSec.toFixed(2)} giây.`,
      )
  }
  return warnings
}

/**
 * Ghi chú nhật ký cho shot 'complex': chữ không điều khiển nổi chuyển
 * động phức tạp, các shot này là ứng viên đường Motion sau này; hiện
 * tại máy quay + first/last frame gánh shot, hành động nhân vật giữ
 * tối giản. Trả null khi không có shot complex.
 */
export function motionRouteNote(shots: Shot[]): string | null {
  const complex = shots.filter((s) => s.motionClass === 'complex').map((s) => s.id)
  if (complex.length === 0) return null
  return `Shot chuyển động phức tạp (${complex.join(', ')}): prompt chữ không điều khiển nổi động tác này — máy quay + first/last frame gánh shot, hành động nhân vật giữ tối giản. Các shot này là ứng viên đường Motion (chuyển động người thật) khi cần độ chính xác.`
}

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
