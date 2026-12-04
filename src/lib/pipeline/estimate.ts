import type { ProjectParams, ScaleEstimate } from './types'

export const FPS = 24
/** Trần frame dùng mỗi shot: tối đa 8 giây (192 frame @24fps, trần render local); thời lượng từng shot Agent tự quyết dưới trần này. */
export const MAX_FRAMES_PER_SHOT = 192
/** Mức frame sinh hợp lệ của H3: 17n+5. */
export const GEN_FRAME_LEVELS = [56, 73, 90, 107, 124, 141, 158, 175, 192]

/** Frame sinh nhỏ nhất đủ phủ số frame dùng. */
export function genFramesFor(framesUsed: number): number {
  for (const g of GEN_FRAME_LEVELS) if (g >= framesUsed) return g
  return GEN_FRAME_LEVELS[GEN_FRAME_LEVELS.length - 1]
}

/**
 * Ước lượng quy mô từ thông số. Giả định đo được ở Cổng C sẽ hiệu chỉnh:
 * shot trung bình ~3,2 giây; render ~75 giây máy cho mỗi giây video sinh
 * (736p trên RTX 4070 Laptop 8GB, mốc ~77–81s/giây video ở 8s).
 */
export function estimateScale(params: ProjectParams): ScaleEstimate {
  const totalFrames = Math.round(params.durationSec * FPS)
  const avgShotSec = 3.2
  const estimatedShots = Math.max(1, Math.ceil(params.durationSec / avgShotSec))
  const genSec = estimatedShots * (genFramesFor(Math.round(avgShotSec * FPS)) / FPS)
  const estimatedRenderMinutes = Math.round(((genSec * 75) / 60) * 10) / 10
  const estimatedBatches = Math.max(
    1,
    Math.ceil(Math.max(estimatedShots / 6, estimatedRenderMinutes / 40))
  )
  const needsSplitWarning = estimatedRenderMinutes > 240
  return {
    totalFrames,
    estimatedShots,
    estimatedRenderMinutes,
    estimatedBatches,
    needsSplitWarning,
    warningText: needsSplitWarning
      ? 'Thời lượng này ước lượng render trên 4 giờ, vượt ngân sách một phiên. Nên chia phần hoặc chia tập.'
      : undefined,
  }
}

/** Ước lượng phút render của một shot theo frame sinh. */
export function estimateShotMinutes(framesUsed: number): number {
  const genSec = genFramesFor(framesUsed) / FPS
  return (genSec * 75) / 60
}
