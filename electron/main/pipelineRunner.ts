// Điều phối pipeline sau khi duyệt ý tưởng: phân tích -> kịch bản ->
// phân cảnh -> prompt -> chia batch. Cổng A dừng ở gói chữ; render
// thật thuộc cổng C. Pause kiểm tra ở ranh giới từng bước.
import { splitBatches } from '../../src/lib/pipeline/batch'
import { decideHealth } from '../../src/lib/pipeline/health'
import {
  markShotDone,
  markShotRunning,
  nextPendingShot,
  requestPause,
  resume,
  stopNow,
} from '../../src/lib/pipeline/state'
import { validateShotPlan } from '../../src/lib/pipeline/validate'
import type { ProjectState } from '../../src/lib/pipeline/types'
import type { AgentProvider } from './agent/types'
import { getGpuStats } from './gpustats'
import { log } from './logger'
import { saveProject } from './projectStore'
import { loadSettings } from './settings'

export type RunnerEvent = { type: 'state'; state: ProjectState }

export class PipelineRunner {
  private pauseRequested = false
  private stopRequested = false
  private continuousBusySec = 0
  private restingSince: number | null = null

  constructor(
    private agent: AgentProvider,
    private onEvent: (e: RunnerEvent) => void
  ) {}

  private emit(state: ProjectState) {
    saveProject(state)
    this.onEvent({ type: 'state', state })
  }

  pause(state: ProjectState): ProjectState {
    this.pauseRequested = true
    const next = requestPause(state)
    this.emit(next)
    return next
  }

  stop(state: ProjectState): ProjectState {
    this.stopRequested = true
    const next = stopNow(state)
    this.emit(next)
    return next
  }

  /** Kiểm tra rule sức khỏe máy; trả true khi được chạy tiếp. */
  async healthGate(state: ProjectState, phase: 'between_shots' | 'between_batches'): Promise<boolean> {
    const rules = loadSettings().health
    const gpu = await getGpuStats().catch(() => null)
    const restingSec = this.restingSince ? (Date.now() - this.restingSince) / 1000 : 0
    const decision = decideHealth(
      {
        tempC: gpu ? gpu.tempC : null,
        continuousBusySec: this.continuousBusySec,
        sessionBusySec: state.gpuBusySecThisSession,
        phase,
        restingSec,
      },
      rules
    )
    if (decision.action === 'run') {
      this.restingSince = null
      return true
    }
    if (decision.action === 'stop_session') {
      this.emit({ ...state, runStatus: 'paused', pauseReason: decision.reason })
      return false
    }
    if (this.restingSince === null) this.restingSince = Date.now()
    log('info', `Nghỉ làm mát: ${decision.reason}`)
    return false
  }

  private async checkpoint(state: ProjectState): Promise<boolean> {
    if (this.stopRequested) return false
    if (this.pauseRequested) {
      this.emit(requestPause(state))
      return false
    }
    return true
  }

  /** Chạy luồng chữ Cổng A: phân tích -> kịch bản -> shot plan -> prompt -> batch. */
  async runTextPipeline(state: ProjectState): Promise<ProjectState> {
    this.pauseRequested = false
    this.stopRequested = false
    let cur: ProjectState = { ...state, runStatus: 'running', stage: 'script' }
    this.emit(cur)

    const { analysis } = await this.agent.analyzeIdea(cur.idea.text, cur.params)
    if (!(await this.checkpoint(cur))) return cur

    let script = await this.agent.writeScript(cur.idea.text, analysis, cur.params)
    cur = { ...cur, script, stage: 'shots' }
    this.emit(cur)
    if (!(await this.checkpoint(cur))) return cur

    let shots = await this.agent.breakdownShots(script, cur.params)
    let issues = validateShotPlan(shots, script, cur.params)
    if (issues.length > 0) {
      // Vòng tự sửa 1 lần: phân cảnh lại, giữ bản ít lỗi hơn.
      const retry = await this.agent.breakdownShots(script, cur.params)
      const retryIssues = validateShotPlan(retry, script, cur.params)
      if (retryIssues.length < issues.length) {
        shots = retry
        issues = retryIssues
      }
    }
    cur = { ...cur, shots, stage: 'prompts', warnings: issues.map((i) => i.message) }
    this.emit(cur)
    if (!(await this.checkpoint(cur))) return cur

    shots = await this.agent.writePrompts(shots, script, cur.params)
    const batches = splitBatches(shots)
    const shotStates: ProjectState['shotStates'] = {}
    for (const s of shots) shotStates[s.id] = { shotId: s.id, status: 'pending', takes: [] }
    cur = {
      ...cur,
      shots,
      batches,
      shotStates,
      currentBatchIndex: 0,
      stage: 'render',
      runStatus: 'paused',
      pauseReason: 'Cổng A xong phần chữ — render thuộc cổng C',
    }
    this.emit(cur)
    return cur
  }

  /** Chạy tiếp từ trạng thái đã lưu (dùng cho resume ở các cổng sau). */
  async resumeProject(state: ProjectState): Promise<ProjectState> {
    this.pauseRequested = false
    this.stopRequested = false
    let cur = resume(state)
    this.emit(cur)
    if (cur.stage === 'script' || cur.stage === 'shots' || cur.stage === 'prompts' || !cur.script) {
      return this.runTextPipeline(cur)
    }
    // Giai đoạn render (cổng C) sẽ nối vào đây; Cổng A chỉ xác nhận
    // điểm chạy tiếp đúng shot chưa xong.
    const np = nextPendingShot(cur)
    if (np) {
      cur = markShotRunning(cur, np.shotId)
      this.emit(cur)
      cur = markShotDone(cur, np.shotId, { id: `take-${np.shotId}-1`, seed: 42, score: 0 }, 0)
      cur = { ...cur, runStatus: 'paused', pauseReason: 'Render thật thuộc cổng C' }
      this.emit(cur)
    }
    return cur
  }
}
