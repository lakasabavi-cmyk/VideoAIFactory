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

/** Các bước pipeline theo đúng thứ tự Hung dựng: duyệt ý tưởng xong mới vào từng bước. */
export const PIPELINE_STAGES = [
  'idea',
  'script',
  'shots',
  'front',
  'datasheet',
  'refmod',
  'keyframes',
  'render',
  'dedupe',
  'stitch',
] as const

export type PipelineStage = (typeof PIPELINE_STAGES)[number]

export function currentPipelineStage(state: ProjectState): PipelineStage {
  switch (state.stage) {
    case 'idea':
      return 'idea'
    case 'script':
      return 'script'
    case 'shots':
    case 'prompts':
      return 'shots'
    case 'front':
      return 'front'
    case 'datasheet':
      return 'datasheet'
    case 'refmod':
      return 'refmod'
    case 'keyframes':
      return 'keyframes'
    case 'render':
      return 'render'
    case 'dedupe':
      return 'dedupe'
    case 'stitch':
    case 'done':
      return 'stitch'
  }
}

export function stageStatus(state: ProjectState, stage: PipelineStage): 'done' | 'current' | 'pending' {
  if (state.stage === 'done') return 'done'
  const cur = PIPELINE_STAGES.indexOf(currentPipelineStage(state))
  const idx = PIPELINE_STAGES.indexOf(stage)
  if (idx < cur) return 'done'
  if (idx === cur) return 'current'
  return 'pending'
}

/** Mỗi step pipeline là một task riêng ở cột trái. */
export const STEP_TASKS = ['step1', 'step2', 'step3', 'step4', 'step5', 'step6', 'step7', 'step8', 'step9', 'step10'] as const
export type StepTaskId = (typeof STEP_TASKS)[number]

/** Task cha của một cổng duyệt: cổng con 4.1 thuộc Step 4, 7.0 thuộc Step 7. */
export function gateTaskId(gateStep: string | undefined): StepTaskId | null {
  if (!gateStep) return null
  const base = gateStep.split('.')[0]
  return (STEP_TASKS as readonly string[]).includes(base) ? (base as StepTaskId) : null
}

export function stepTaskStatus(state: ProjectState, step: StepTaskId): 'done' | 'current' | 'pending' {
  // Step 1 (AI gợi ý) xong ngay khi project được tạo từ ý tưởng đã duyệt.
  if (step === 'step1') return 'done'
  // Đang chờ duyệt: step vừa xong là step hiện tại, các step sau chưa xuất hiện.
  if (state.runStatus === 'waiting' && state.gateStep) {
    const gateTask = gateTaskId(state.gateStep)
    const gateIdx = gateTask ? STEP_TASKS.indexOf(gateTask) : -1
    const idx = STEP_TASKS.indexOf(step)
    if (idx < gateIdx) return 'done'
    if (idx === gateIdx) return 'current'
    return 'pending'
  }
  const stage = currentPipelineStage(state)
  // Không có người/sinh vật: Step 4, 5, 6 bị bỏ qua, không xuất hiện.
  if (state.needsCharacter && !state.needsCharacter.value && (step === 'step4' || step === 'step5' || step === 'step6')) {
    return 'pending'
  }
  const map: Record<PipelineStage, StepTaskId> = {
    idea: 'step1',
    script: 'step2',
    shots: 'step3',
    front: 'step4',
    datasheet: 'step5',
    refmod: 'step6',
    keyframes: 'step7',
    render: 'step8',
    dedupe: 'step9',
    stitch: 'step10',
  }
  const current = map[stage]
  const ci = STEP_TASKS.indexOf(current)
  const i = STEP_TASKS.indexOf(step)
  if (state.stage === 'done') return 'done'
  if (i < ci) return 'done'
  if (i === ci) return 'current'
  return 'pending'
}

export function currentStepTask(state: ProjectState): StepTaskId {
  for (const step of STEP_TASKS) {
    if (stepTaskStatus(state, step) === 'current') return step
  }
  return state.stage === 'done' ? 'step10' : 'step1'
}

/** Tiến độ theo bước pipeline: render chiếm phần lớn thời gian thật. */
export function progressPercent(state: ProjectState): number {
  if (state.stage === 'done') return 100
  const stage = currentPipelineStage(state)
  const base: Record<PipelineStage, number> = {
    idea: 2,
    script: 8,
    shots: 16,
    front: 22,
    datasheet: 28,
    refmod: 38,
    keyframes: 44,
    render: 50,
    dedupe: 92,
    stitch: 96,
  }
  if (stage === 'datasheet') {
    const have = state.datasheet?.length ?? 0
    return Math.round(22 + (Math.min(have, 7) / 7) * 12)
  }
  if (stage === 'render') {
    const total = state.batches.reduce((a, b) => a + b.shotIds.length, 0)
    if (total === 0) return base.render
    const done = Object.values(state.shotStates).filter(
      (s) => s.status === 'done' || s.status === 'warning'
    ).length
    return Math.round(50 + (done / total) * 42)
  }
  return base[stage]
}

/**
 * Ô sửa prompt tạo ảnh nhân vật (Step 4.1) hiện trong mục Step 4 mỗi
 * khi đã có brief nhân vật mà chân dung chính diện chưa sinh — không
 * chỉ lúc đang dừng ở cổng duyệt.
 */
export function shouldShowFrontPromptEditor(state: ProjectState): boolean {
  if (!state.characterBrief) return false
  return !(state.datasheet ?? []).some((d) => d.angle === 'front')
}
