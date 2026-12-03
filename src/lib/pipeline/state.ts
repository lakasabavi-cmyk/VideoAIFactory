import type { ProjectState, ShotState } from './types'

/** Shot chưa xong đầu tiên theo thứ tự batch -> shot (điểm chạy tiếp). */
export function nextPendingShot(state: ProjectState): { batchIndex: number; shotId: string } | null {
  for (let bi = 0; bi < state.batches.length; bi++) {
    for (const shotId of state.batches[bi].shotIds) {
      const st = state.shotStates[shotId]
      if (!st || st.status === 'pending' || st.status === 'failed') {
        return { batchIndex: bi, shotId }
      }
    }
  }
  return null
}

export function markShotRunning(state: ProjectState, shotId: string): ProjectState {
  const prev: ShotState = state.shotStates[shotId] ?? {
    shotId,
    status: 'pending',
    takes: [],
  }
  return {
    ...state,
    runStatus: 'running',
    shotStates: {
      ...state.shotStates,
      [shotId]: { ...prev, status: 'running' },
    },
    updatedAt: new Date().toISOString(),
  }
}

export function markShotDone(
  state: ProjectState,
  shotId: string,
  take: { id: string; seed: number; score: number },
  busySec: number
): ProjectState {
  const prev: ShotState = state.shotStates[shotId] ?? {
    shotId,
    status: 'pending',
    takes: [],
  }
  const next: ProjectState = {
    ...state,
    shotStates: {
      ...state.shotStates,
      [shotId]: {
        ...prev,
        status: 'done',
        selectedTakeId: take.id,
        takes: [...prev.takes, take],
      },
    },
    gpuBusySecThisSession: state.gpuBusySecThisSession + busySec,
    updatedAt: new Date().toISOString(),
  }
  const np = nextPendingShot(next)
  next.currentBatchIndex = np ? np.batchIndex : state.batches.length
  if (!np) next.runStatus = 'done'
  return next
}

/** Pause: shot đang chạy được đánh dấu để chạy nốt; trạng thái chuyển paused. */
export function requestPause(state: ProjectState): ProjectState {
  return { ...state, runStatus: 'paused', pauseReason: 'Người dùng tạm dừng', updatedAt: new Date().toISOString() }
}

/** Dừng ngay: shot đang chạy quay về pending. */
export function stopNow(state: ProjectState): ProjectState {
  const shotStates = { ...state.shotStates }
  for (const id of Object.keys(shotStates)) {
    if (shotStates[id].status === 'running') {
      shotStates[id] = { ...shotStates[id], status: 'pending' }
    }
  }
  return { ...state, runStatus: 'stopped', pauseReason: 'Người dùng dừng ngay', shotStates, updatedAt: new Date().toISOString() }
}

export function resume(state: ProjectState): ProjectState {
  const np = nextPendingShot(state)
  return {
    ...state,
    runStatus: np ? 'running' : 'done',
    pauseReason: undefined,
    currentBatchIndex: np ? np.batchIndex : state.batches.length,
    updatedAt: new Date().toISOString(),
  }
}

/** Take đã chọn của shot trước (cho shot CONTINUE lấy frame N−3). */
export function previousSelectedTake(
  state: ProjectState,
  shotId: string
): { shotId: string; takeId: string } | null {
  const order = state.batches.flatMap((b) => b.shotIds)
  const idx = order.indexOf(shotId)
  if (idx <= 0) return null
  const prevId = order[idx - 1]
  const st = state.shotStates[prevId]
  if (!st?.selectedTakeId) return null
  return { shotId: prevId, takeId: st.selectedTakeId }
}

export function progressPercent(state: ProjectState): number {
  const total = state.batches.reduce((a, b) => a + b.shotIds.length, 0)
  if (total === 0) return 0
  const done = Object.values(state.shotStates).filter(
    (s) => s.status === 'done' || s.status === 'warning'
  ).length
  return Math.round((done / total) * 100)
}
