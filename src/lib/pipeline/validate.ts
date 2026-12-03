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

/** Tiêu cự hợp cỡ cảnh (bản đồ Hung chốt 24/10/2026). */
export function lensIssue(shot: Shot): string | null {
  const f = shot.compositionLens?.focalMm
  if (!f || !Number.isFinite(f)) return 'Thiếu tiêu cự (mm).'
  switch (shot.shotSize) {
    case 'can_mat':
      if (f < 85 || f > 135) return `Cận mặt cần 85–105mm (cho phép tới 135 khi đủ khoảng cách), đang ${f}mm.`
      return null
    case 'can_nguc':
      if (f < 50 || f > 105) return `Cận ngực cần 50–105mm, đang ${f}mm.`
      return null
    case 'ban_than':
    case 'toan_than':
      if (f < 35 || f > 85) return `Bán thân/toàn thân cần 35–85mm (chuẩn 50mm), đang ${f}mm.`
      return null
    case 'toan_canh':
      if (f < 24 || f > 50) return `Toàn cảnh/môi trường cần 24–50mm (chuẩn 35mm), đang ${f}mm.`
      return null
  }
}

export function validateShot(shot: Shot, params: ProjectParams): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const add = (field: string, message: string) =>
    issues.push({ shotId: shot.id, field, message })

  if (!shot.framesUsed || shot.framesUsed < 1) add('framesUsed', 'Thiếu số frame dùng.')
  if (shot.framesUsed > MAX_FRAMES_PER_SHOT)
    add('framesUsed', `Frame dùng ${shot.framesUsed} vượt trần ${MAX_FRAMES_PER_SHOT} (mỗi góc quay dưới 5 giây).`)

  if (isBlank(shot.framingAngles)) add('framingAngles', 'Thiếu Framing & Camera Angles.')
  if (isBlank(shot.cameraMovements)) add('cameraMovements', 'Thiếu Camera Movements.')
  if (!shot.compositionLens || isBlank(shot.compositionLens.composition))
    add('compositionLens', 'Thiếu Composition & Lens (bố cục).')
  const li = lensIssue(shot)
  if (li) add('compositionLens', li)
  if (isBlank(shot.lightingColor)) add('lightingColor', 'Thiếu Lighting & Color.')
  if (isBlank(shot.blocking)) add('blocking', 'Thiếu Blocking (sắp xếp vị trí).')
  if (
    !shot.actionAxis ||
    isBlank(shot.actionAxis.axis) ||
    isBlank(shot.actionAxis.cameraSide) ||
    isBlank(shot.actionAxis.movementDirection)
  )
    add('actionAxis', 'Thiếu Trục hành động (trục/phía máy/hướng di chuyển).')

  if (params.audioMode === 'thoai' && shot.dialogue) {
    const words = shot.dialogue.line.trim().split(/\s+/).filter(Boolean).length
    if (words > 15) add('dialogue', `Câu thoại ${words} chữ, vượt tối đa 15 chữ cho shot dưới 5 giây.`)
    if (isBlank(shot.dialogue.speaker)) add('dialogue', 'Shot thoại thiếu người nói.')
    if (shot.shotSize === 'toan_canh')
      add('dialogue', 'Shot thoại không dùng toàn cảnh (không thấy rõ miệng).')
    const framing = (shot.framingAngles || '').toLowerCase()
    if (/sau lưng|quay lưng|back view|behind/.test(framing))
      add('dialogue', 'Shot thoại không quay lưng (không thấy miệng người nói).')
  }
  if (params.audioMode === 'cam' && shot.dialogue)
    add('dialogue', 'Project câm nhưng shot có thoại.')

  if (isBlank(shot.promptH3)) add('promptH3', 'Thiếu prompt H3 của shot.')

  // Quay quỹ đạo trọn vòng trong shot dưới 5 giây là quá nhanh, hình sẽ quét mờ:
  // chỉ dùng cung quỹ đạo một phần (tối đa ~90 độ).
  const cam = (shot.cameraMovements || '').toLowerCase()
  if (/(orbital|quỹ đạo|orbit)/.test(cam) && /(360|trọn vòng|full)/.test(cam))
    add(
      'cameraMovements',
      'Quỹ đạo 360 độ trong shot dưới 5 giây quá nhanh — đổi thành cung quỹ đạo một phần (tối đa 90 độ) hoặc chia shot dài hơn.',
    )

  // Blocking có chuyển động mà trục ghi tĩnh là mâu thuẫn (vd rót rượu mà hướng "tĩnh").
  const blocking = (shot.blocking || '').toLowerCase()
  const dir = (shot.actionAxis?.movementDirection || '').toLowerCase()
  if (
    /(rót|chảy|đổ|di chuyển|bước|chạy|xoay|quay|nâng|hạ|bay|rơi|trượt)/.test(blocking) &&
    /(tĩnh|static|đứng yên)/.test(dir)
  )
    add(
      'actionAxis',
      'Blocking có chuyển động nhưng hướng di chuyển của trục ghi tĩnh — sửa hướng cho khớp chuyển động trong Blocking.',
    )

  return issues
}

/** Kiểm tra trục/hướng di chuyển giữa các shot nối tiếp. */
export function validateAxisContinuity(shots: Shot[]): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  for (let i = 1; i < shots.length; i++) {
    const prev = shots[i - 1]
    const cur = shots[i]
    if (!prev.actionAxis || !cur.actionAxis) continue
    const sameBlock = prev.sceneBlock === cur.sceneBlock
    if (cur.join === 'CONTINUE') {
      if (
        cur.actionAxis.axis !== prev.actionAxis.axis ||
        cur.actionAxis.cameraSide !== prev.actionAxis.cameraSide
      )
        issues.push({
          shotId: cur.id,
          field: 'actionAxis',
          message: 'Shot CONTINUE phải thừa hưởng trục và phía máy của shot trước.',
        })
      if (cur.actionAxis.movementDirection !== prev.actionAxis.movementDirection)
        issues.push({
          shotId: cur.id,
          field: 'actionAxis',
          message: 'Shot CONTINUE đổi hướng di chuyển so với shot trước.',
        })
    } else if (sameBlock && !cur.actionAxis.axisChangeDeclared) {
      if (cur.actionAxis.cameraSide !== prev.actionAxis.cameraSide)
        issues.push({
          shotId: cur.id,
          field: 'actionAxis',
          message: 'Cùng khối cảnh nhưng đổi phía trục mà không khai báo đổi trục — hướng di chuyển sẽ lật khi cắt.',
        })
    }
  }
  return issues
}

/** QC đối chiếu kịch bản <-> shot theo nhịp (beatId). */
export function validateScriptCoverage(
  script: ScriptDoc,
  shots: Shot[]
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const beatIds = new Set(script.beats.map((b) => b.id))
  const covered = new Set<string>()
  for (const s of shots) {
    if (!beatIds.has(s.beatId))
      issues.push({
        shotId: s.id,
        field: 'beatId',
        message: `Shot trỏ tới nhịp "${s.beatId}" không có trong kịch bản (hành động ngoài kịch bản).`,
      })
    else covered.add(s.beatId)
  }
  for (const b of script.beats) {
    if (!covered.has(b.id))
      issues.push({
        field: 'beatId',
        message: `Nhịp kịch bản "${b.id}" (${b.title}) chưa có shot nào.`,
      })
  }
  return issues
}

export function validateShotPlan(
  shots: Shot[],
  script: ScriptDoc,
  params: ProjectParams
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  for (const s of shots) issues.push(...validateShot(s, params))
  issues.push(...validateAxisContinuity(shots))
  issues.push(...validateScriptCoverage(script, shots))
  const totalFrames = shots.reduce((a, s) => a + (s.framesUsed || 0), 0)
  const target = Math.round(params.durationSec * 24)
  if (Math.abs(totalFrames - target) > 24)
    issues.push({
      field: 'framesUsed',
      message: `Tổng frame ${totalFrames} lệch mục tiêu ${target} hơn 1 giây.`,
    })
  return issues
}
