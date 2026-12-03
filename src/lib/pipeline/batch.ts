import { estimateShotMinutes } from './estimate'
import type { Batch, Shot } from './types'

export interface BatchCaps {
  maxShots: number
  maxMinutes: number
}

export const DEFAULT_BATCH_CAPS: BatchCaps = { maxShots: 6, maxMinutes: 40 }

/**
 * Tự chia shot thành batch:
 * - Nhóm theo khối cảnh (sceneBlock) giữ thứ tự timeline.
 * - Không cắt giữa chuỗi CONTINUE trừ khi chuỗi vượt trần.
 * - Trần: số shot và phút render ước lượng.
 */
export function splitBatches(shots: Shot[], caps: BatchCaps = DEFAULT_BATCH_CAPS): Batch[] {
  const batches: Batch[] = []
  let cur: Shot[] = []
  let curMinutes = 0

  const flush = () => {
    if (cur.length === 0) return
    batches.push({
      id: `batch-${batches.length + 1}`,
      shotIds: cur.map((s) => s.id),
      estimatedMinutes: Math.round(curMinutes * 10) / 10,
      sceneBlocks: [...new Set(cur.map((s) => s.sceneBlock ?? 'scene-1'))],
    })
    cur = []
    curMinutes = 0
  }

  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i]
    const mins = estimateShotMinutes(shot.framesUsed)
    const blockChanges = cur.length > 0 && cur[cur.length - 1].sceneBlock !== shot.sceneBlock
    const wouldExceed =
      cur.length + 1 > caps.maxShots || curMinutes + mins > caps.maxMinutes
    // Không cắt giữa chuỗi CONTINUE: chỉ cắt khi shot kế không nối CONTINUE
    // vào shot cuối của batch hiện tại, hoặc chuỗi đã vượt trần cứng.
    const breaksContinueChain = shot.join === 'CONTINUE' && cur.length > 0
    if (cur.length > 0 && (blockChanges || wouldExceed)) {
      if (!breaksContinueChain || wouldExceed) flush()
    }
    cur.push(shot)
    curMinutes += mins
  }
  flush()
  return batches
}
