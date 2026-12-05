// Runner đầu-cuối: sau khi duyệt ý tưởng, app tự chạy kịch bản ->
// datasheet -> RefMod -> keyframe -> render theo batch -> ghép master.
// Mọi trạng thái lưu bền sau từng bước; pause/stop/resume và rule sức
// khỏe máy thực thi thật bằng gpustats tiêm vào (test thay nhiệt giả).
import fs from 'node:fs'
import path from 'node:path'
import { isPovShotText, mentionsPersonOrCreature, shotShowsCharacter } from '../../src/lib/pipeline/keywords'
import { randomUUID } from 'node:crypto'
import { splitBatches } from '../../src/lib/pipeline/batch'
import { genFramesFor } from '../../src/lib/pipeline/estimate'
import { decideHealth } from '../../src/lib/pipeline/health'
import {
  QC_PASS_SCORE,
} from '../../src/lib/pipeline/qc'
import {
  markShotRunning,
  nextPendingShot,
  requestPause,
  stopNow,
} from '../../src/lib/pipeline/state'
import {
  coerceMotionClass,
  durationDeviationSec,
  MAX_DURATION_DEVIATION_SEC,
  motionRouteNote,
  sixModuleWarnings,
  validateShotPlan,
} from '../../src/lib/pipeline/validate'
import {
  characterHasAnyAssets,
  characterHasFullAssets,
  hardFilterCharacters,
  type CharacterRecord,
} from '../../src/lib/pipeline/characters'
import { buildScriptSummary } from '../../src/lib/pipeline/scriptSlice'
import { agentToolLabelForStep } from '../../src/lib/pipeline/stepModels'
import { ensureCleanIdentityGuard } from '../../src/lib/pipeline/frontPrompt'
import type {
  AgentUsageTotals,
  CharacterBrief,
  DatasheetImage,
  KeyframeSlotInfo,
  ProjectState,
  QcReport,
  Shot,
  TakeRecord,
} from '../../src/lib/pipeline/types'
import type { AgentProvider } from './agent/types'
import type { AgentUsageTracker } from './agentUsage'
import {
  findCharacter,
  loadRegistry,
  newCharacterId,
  noteCharacterUsed,
  registerCharacterAssets,
  upsertCharacter,
} from './characterStore'
import {
  collectOutputFiles,
  downloadFile,
  getObjectInfo,
  interrupt,
  isComfyOfflineError,
  makeBlankPng,
  submitPrompt,
  uploadImage,
  waitForPrompt,
  PromptCancelledError,
  type ApiPrompt,
  type HistoryEntry,
  type ObjectInfo,
} from './comfy'
import {
  audioMeanVolumeDb,
  extractAudioWav,
  extractFrameJpeg,
  imageJpegBuffer,
  makeBlackSegment,
  measureJoinOverlap,
  probeVideo,
  resolveFfmpegBins,
  ffmpegUsable,
  downloadFfmpeg,
  stitchSegments,
  type FfmpegBins,
  type StitchSegment,
} from './ffmpeg'
import { log } from './logger'
import { projectDir, saveProject } from './projectStore'
import { buildRefmodFromTemplate, buildRefmodGraph, refmodComboOptions, refmodInLoaderCombo, refmodNameForCharacter, resolveRefmodFile } from './refmod'
import type { VideoAppSettings } from './settings'
import {
  DATASHEET_ANGLES,
  datasheetPrompt,
  frontIdentityPrompt,
  refmodEligibleAngles,

  loadWorkflowJson,
  prepareImageGraph,
  isApiWorkflow,
  prepareVideoApi,
  prepareVideoGraph,
  type DatasheetAngle,
} from './workflows'
import type { RawGraph } from './graphExpand'

export type RunnerEvent = { type: 'state'; state: ProjectState }

export interface RunnerDeps {
  agent: AgentProvider
  settings: () => VideoAppSettings
  gpu: () => Promise<{ tempC: number; utilPercent: number } | null>
  workflowsDir: string
  userDataDir?: string
  onEvent: (e: RunnerEvent) => void
  pollMs?: number
  promptPollMs?: number
  sleep?: (ms: number) => Promise<void>
  /** Đo token Agent: runner rút số liệu vào state sau mỗi stage gọi Agent. */
  usage?: AgentUsageTracker
}

class HaltError extends Error {
  constructor(public kind: 'paused' | 'stopped' | 'session') {
    super(kind)
  }
}

class HealthInterruptError extends Error {
  constructor() {
    super('health-interrupt')
  }
}

const randomSeed = () => Math.floor(Math.random() * 2 ** 48)

/**
 * Step 7 sinh first frame cho MỌI shot (quy tắc chốt 04/12/2026: mỗi
 * góc máy/pose là một shot, Step 7 tạo first frame cho tất cả trước khi
 * Step 8 render). FL2VA_LOCK thêm last frame. Không còn khung nối cắt
 * từ take trước — liên tục lấy từ tham chiếu ở Step 7.
 */
export function keyframeKindsForShot(shot: Shot): ('first' | 'last')[] {
  if (shot.join === 'FL2VA_LOCK') return ['first', 'last']
  return ['first']
}

/** Shot thiếu first frame (chưa có bản ghi hoặc file không còn trên đĩa). */
export function shotsMissingFirstFrames(
  state: ProjectState,
  fileExists: (relPath: string) => boolean
): string[] {
  return state.shots
    .filter((s) => {
      const kf = state.keyframes?.[s.id]?.first
      return !kf || !fileExists(kf)
    })
    .map((s) => s.id)
}

export class PipelineRunner {
  private pauseRequested = false
  private stopRequested = false
  private continuousBusySec = 0
  private current: ProjectState | null = null
  private runningProjectId: string | null = null
  private currentPromptId: string | null = null
  private connectErrors = 0
  private objectInfo: ObjectInfo | null = null
  private videoGraph: RawGraph | null = null
  private imageGraph: RawGraph | null = null
  private bins: FfmpegBins

  constructor(private deps: RunnerDeps) {
    this.bins = resolveFfmpegBins(deps.settings().ffmpegPath)
  }

  private get pollMs() {
    return this.deps.pollMs ?? 10_000
  }
  private get promptPollMs() {
    return this.deps.promptPollMs ?? 2000
  }
  private sleep(ms: number): Promise<void> {
    return this.deps.sleep ? this.deps.sleep(ms) : new Promise<void>((r) => setTimeout(r, ms))
  }
  private comfyUrl() {
    return this.deps.settings().comfyUrl
  }

  private emit(state: ProjectState) {
    state.updatedAt = new Date().toISOString()
    this.current = state
    saveProject(state)
    this.deps.onEvent({ type: 'state', state })
  }

  pause(state: ProjectState): ProjectState {
    this.pauseRequested = true
    const cur = this.current?.projectId === state.projectId ? this.current : state
    const next = { ...cur, pauseReason: 'Sẽ tạm dừng sau bước hiện tại' }
    this.emit(next)
    return next
  }

  stop(state: ProjectState): ProjectState {
    this.stopRequested = true
    const cur = this.current?.projectId === state.projectId ? this.current : state
    if (this.currentPromptId) void interrupt(this.comfyUrl()).catch(() => undefined)
    const next = stopNow(cur)
    this.emit(next)
    return next
  }

  /** Ném HaltError nếu người dùng đã yêu cầu dừng; caller bắt và kết thúc êm. */
  private checkpoint(state: ProjectState) {
    if (this.stopRequested) {
      this.emit(stopNow(state))
      throw new HaltError('stopped')
    }
    if (this.pauseRequested) {
      this.emit(requestPause(state))
      throw new HaltError('paused')
    }
  }

  /**
   * Cổng sức khỏe máy: nghỉ đến khi đủ thời gian + GPU mát, hoặc dừng phiên.
   * Trả về khi được chạy tiếp; ném HaltError khi pause/stop/hết ngân sách.
   */
  private async healthGate(state: ProjectState, phase: 'between_shots' | 'between_batches'): Promise<ProjectState> {
    const rules = this.deps.settings().health
    let restingSince: number | null = null
    let cur = state
    for (;;) {
      this.checkpoint(cur)
      const gpu = await this.deps.gpu().catch(() => null)
      const restingSec = restingSince ? (Date.now() - restingSince) / 1000 : 0
      const decision = decideHealth(
        {
          tempC: gpu ? gpu.tempC : null,
          continuousBusySec: this.continuousBusySec,
          sessionBusySec: cur.gpuBusySecThisSession,
          phase,
          restingSec,
        },
        rules
      )
      if (decision.action === 'run') {
        if (restingSince !== null) this.continuousBusySec = 0
        if (cur.resting) {
          cur = { ...cur, resting: null }
          this.emit(cur)
        }
        return cur
      }
      if (decision.action === 'stop_session') {
        cur = { ...cur, runStatus: 'paused', pauseReason: decision.reason, resting: null }
        this.emit(cur)
        throw new HaltError('session')
      }
      // rest / finish_current_then_rest / interrupt_now (ở ranh giới job đều là nghỉ)
      if (restingSince === null) restingSince = Date.now()
      const minRestSec = decision.action === 'rest' ? decision.minRestSec : 0
      cur = {
        ...cur,
        resting: {
          reason: decision.reason,
          tempC: gpu ? gpu.tempC : null,
          untilBelowC: decision.untilBelowC,
          restingSince: new Date(restingSince).toISOString(),
          minRestSec,
        },
      }
      this.emit(cur)
      log('info', `Nghỉ làm mát: ${decision.reason}`)
      await this.sleep(this.pollMs)
    }
  }

  /** Submit + chờ một job GPU, theo dõi nhiệt cứng giữa chừng. */
  private async runGpuJob(
    apiPrompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>
  ): Promise<{ entry: HistoryEntry; busySec: number; maxTempC: number | null }> {
    const rules = this.deps.settings().health
    const started = Date.now()
    let maxTempC: number | null = null
    const { promptId, nodeErrors } = await submitPrompt(this.comfyUrl(), apiPrompt, randomUUID())
    this.currentPromptId = promptId
    if (Object.keys(nodeErrors).length > 0) {
      log('error', 'Submit có node_errors', { promptId, nodeErrors })
    }
    try {
      const entry = await waitForPrompt(this.comfyUrl(), promptId, {
        pollMs: this.promptPollMs,
        sleep: (ms) => this.sleep(ms),
        onPoll: async () => {
          const elapsedMin = Math.round((Date.now() - started) / 60000)
          if (elapsedMin >= 5 && this.current) {
            const gpuNow = await this.deps.gpu().catch(() => null)
            const idleNote = gpuNow && gpuNow.utilPercent < 5 ? ' · GPU đang rảnh, ComfyUI có thể đang ở khâu CPU hoặc kẹt' : ''
            this.current = { ...this.current, stageProgress: `ComfyUI đang chạy job (${elapsedMin} phút)${idleNote}` }
            this.emit(this.current)
          }
          if (this.stopRequested) {
            await interrupt(this.comfyUrl()).catch(() => undefined)
            return 'cancel'
          }
          const gpu = await this.deps.gpu().catch(() => null)
          if (gpu) {
            maxTempC = maxTempC === null ? gpu.tempC : Math.max(maxTempC, gpu.tempC)
            if (gpu.tempC >= rules.hardStopC) {
              log('warn', `Nhiệt GPU ${gpu.tempC}°C chạm ngưỡng cứng — ngắt job`)
              await interrupt(this.comfyUrl()).catch(() => undefined)
              throw new HealthInterruptError()
            }
          }
          return 'continue'
        },
      })
      const busySec = (Date.now() - started) / 1000
      this.continuousBusySec += busySec
      this.connectErrors = 0
      return { entry, busySec, maxTempC }
    } finally {
      this.currentPromptId = null
    }
  }

  /** Chạy job GPU; bị ngắt vì quá nhiệt thì nghỉ làm mát rồi chạy lại (tối đa 5 lần). */
  private async runGpuJobWithHealthRetry(
    state: ProjectState,
    api: ApiPrompt
  ): Promise<{ state: ProjectState; entry: HistoryEntry; busySec: number; maxTempC: number | null }> {
    let cur = state
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await this.runGpuJob(api)
        return { state: cur, ...r }
      } catch (e) {
        if (e instanceof HealthInterruptError && attempt < 5) {
          cur = await this.healthGate(cur, 'between_shots')
          continue
        }
        throw e
      }
    }
  }

  private prepareVideo(objectInfo: ObjectInfo, job: Parameters<typeof prepareVideoGraph>[2]) {
    const { video } = this.loadGraphs()
    return isApiWorkflow(video) ? prepareVideoApi(video, objectInfo, job) : prepareVideoGraph(video, objectInfo, job)
  }

  private async getObjectInfoCached(force = false): Promise<ObjectInfo> {
    if (!this.objectInfo || force) this.objectInfo = await getObjectInfo(this.comfyUrl(), force)
    return this.objectInfo
  }

  private loadGraphs() {
    const s = this.deps.settings()
    if (!this.videoGraph) {
      const file = s.workflowPath?.trim() || path.join(this.deps.workflowsDir, '10eros-api-v2.json')
      this.videoGraph = loadWorkflowJson(file)
    }
    if (!this.imageGraph) {
      const file = s.imageWorkflowPath?.trim() || path.join(this.deps.workflowsDir, 'h3-image-v8.json')
      this.imageGraph = loadWorkflowJson(file)
    }
    return { video: this.videoGraph, image: this.imageGraph }
  }

  private dir(state: ProjectState, ...parts: string[]) {
    const d = path.join(projectDir(state.projectId), ...parts)
    fs.mkdirSync(path.dirname(d), { recursive: true })
    return d
  }

  private rel(state: ProjectState, abs: string) {
    return path.relative(projectDir(state.projectId), abs)
  }

  private abs(state: ProjectState, rel: string) {
    return path.join(projectDir(state.projectId), rel)
  }

  private progress(state: ProjectState, label: string): ProjectState {
    const next = { ...state, stageProgress: label }
    this.emit(next)
    return next
  }

  /** Cộng token Agent vừa dùng vào state (nhật ký đã ghi từng lượt gọi). */
  private accumulateUsage(state: ProjectState): ProjectState {
    if (!this.deps.usage) return state
    const drained = this.deps.usage.drain()
    if (drained.length === 0) return state
    const totals: AgentUsageTotals = state.agentUsage ?? {
      calls: 0,
      cacheHits: 0,
      promptTokens: 0,
      outputTokens: 0,
      thoughtsTokens: 0,
      cachedTokens: 0,
    }
    for (const u of drained) {
      totals.calls += 1
      if (u.cacheHit) totals.cacheHits += 1
      totals.promptTokens += u.promptTokens
      totals.outputTokens += u.outputTokens
      totals.thoughtsTokens += u.thoughtsTokens
      totals.cachedTokens += u.cachedTokens
    }
    const next = { ...state, agentUsage: totals }
    this.emit(next)
    return next
  }

  // -------------------------------------------------------------------------
  // Giai đoạn 1: kịch bản -> shot plan -> prompt -> batch
  // -------------------------------------------------------------------------
  private async stageScript(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step2', this.agentToolLabel(state.script ? 'step2-script' : 'step2-analyze'))
    let cur = state
    if (cur.script) return cur
    cur = this.progress({ ...cur, stage: 'script' }, 'Viết kịch bản')
    const analyzed = await this.deps.agent.analyzeIdea(cur.idea.text, cur.params)
    this.checkpoint(cur)
    // Ý tưởng cần vũ đạo phức tạp: không loại, nhưng ghi nhật ký + đưa
    // ghi chú vào phân tích để bước kịch bản đơn giản hóa chuyển động.
    let analysis = analyzed.analysis
    if (analyzed.cameraLed === false) {
      const note = `Khả thi máy-quay-dẫn-dắt thấp: ý tưởng cần chuyển động phức tạp${analyzed.motionNote ? ` (${analyzed.motionNote})` : ''} — kịch bản cần đơn giản hóa động tác, để máy quay kể chuyện, hoặc các shot khó sẽ đi đường Motion sau này.`
      log('info', note)
      analysis = `${analysis}\n${note}`
      cur = { ...cur, warnings: [...cur.warnings, note] }
    }

    cur = this.setStepTool(cur, 'step2', this.agentToolLabel('step2-script'))
    let script = await this.deps.agent.writeScript(cur.idea.text, analysis, cur.params)
    if (script.feasibility.verdict === 'bo' || script.feasibility.score < 8) {
      const retry = await this.deps.agent.writeScript(
        cur.idea.text,
        `${analysis}\nBản trước bị chấm khả thi thấp: ${script.feasibility.notes.join('; ')}. Hãy đơn giản hóa hành động, giảm đạo cụ và việc khó.`,
        cur.params
      )
      if (retry.feasibility.score > script.feasibility.score) script = retry
      if (script.feasibility.verdict === 'bo') {
        cur = { ...cur, warnings: [...cur.warnings, 'Kịch bản bị Agent chấm khó khả thi — vẫn chạy tiếp với bản tốt nhất'] }
      }
    }
    // Video câm: bỏ dialogue giữ chỗ kiểu "Không có thoại" Agent hay chèn.
    script = {
      ...script,
      beats: script.beats.map((b) => ({
        ...b,
        dialogue:
          cur.params.audioMode === 'cam' || /không có thoại/i.test(b.dialogue?.line ?? '')
            ? undefined
            : b.dialogue,
      })),
    }
    cur = this.progress({ ...cur, script, stage: 'shots' }, 'Step 2 xong · chờ duyệt kịch bản')
    // Tóm tắt ≤200 token sinh một lần: các step sau dùng bản rút gọn này
    // thay vì gửi lại toàn văn kịch bản.
    cur = { ...cur, scriptSummary: buildScriptSummary(script) }
    cur = this.accumulateUsage(cur)
    this.emit(cur)
    return cur
  }

  private async stageShots(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step3', this.agentToolLabel('step3-convert'))
    let cur = state
    const script = cur.script!
    if (cur.shots.length > 0 && cur.batches.length > 0 && cur.needsCharacter) return cur
    cur = this.progress({ ...cur, stage: 'shots' }, 'Phân cảnh')
    this.checkpoint(cur)

    // Chuẩn hóa: Agent có thể trả shot thiếu id (file keyframe thành kf_undefined)
    // hoặc dialogue giữ chỗ "Không có thoại" ở video câm. motionClass
    // thiếu/sai thì ép về 'light' kèm cảnh báo + ghi nhật ký.
    let motionWarnings: string[] = []
    const normalizeShots = (list: Shot[]): Shot[] => {
      motionWarnings = []
      return list.map((s, i) => {
        const id = s.id && s.id !== 'undefined' ? s.id : `S${i + 1}`
        const mc = coerceMotionClass(id, s.motionClass)
        if (mc.warning) {
          motionWarnings.push(mc.warning)
          log('warn', mc.warning)
        }
        return {
          ...s,
          id,
          motionClass: mc.motionClass,
          dialogue:
            cur.params.audioMode === 'cam' || /không có thoại/i.test(s.dialogue?.line ?? '')
              ? undefined
              : s.dialogue,
        }
      })
    }
    const buildShots = async (): Promise<Shot[]> => {
      // Một lượt gọi chuyển thể duy nhất (MODEL_PROFILE + lát cắt kịch bản):
      // ra shot kèm hướng quay, hành động, prompt H3 và ràng buộc phủ
      // định (không mô tả khung — Step 7.0 suy khung từ hành động).
      // Số shot tự do theo góc máy; ràng buộc duy nhất là tổng thời lượng
      // lệch dưới 2 giây — lệch từ 2 giây trở lên thì nhờ Agent chỉnh
      // thời lượng từng shot một lần (không đổi số shot/prompt).
      let list = normalizeShots(await this.deps.agent.convertScript(script, cur.params))
      const deviation = durationDeviationSec(list, cur.params.durationSec)
      if (Math.abs(deviation) >= MAX_DURATION_DEVIATION_SEC) {
        cur = this.progress(
          cur,
          `Tổng thời lượng lệch ${deviation > 0 ? '+' : ''}${deviation} giây — nhờ Agent chỉnh thời lượng shot`
        )
        cur = this.setStepTool(cur, 'step3', this.agentToolLabel('step3-adjust-durations'))
        list = normalizeShots(await this.deps.agent.adjustShotDurations(list, cur.params))
        cur = this.setStepTool(cur, 'step3', this.agentToolLabel('step3-convert'))
        const after = durationDeviationSec(list, cur.params.durationSec)
        if (Math.abs(after) >= MAX_DURATION_DEVIATION_SEC) {
          cur = {
            ...cur,
            warnings: [
              ...cur.warnings,
              `Tổng thời lượng vẫn lệch ${after > 0 ? '+' : ''}${after} giây so với mục tiêu ${cur.params.durationSec} giây sau khi Agent chỉnh — kiểm tra ở cổng duyệt Step 3.`,
            ],
          }
        }
      }
      return list.map((s) => ({ ...s, durationSec: Math.round((s.framesUsed / 24) * 100) / 100 }))
    }
    let shots = await buildShots()
    let issues = validateShotPlan(shots, script, cur.params)
    if (issues.length > 0) {
      const retry = await buildShots()
      const retryIssues = validateShotPlan(retry, script, cur.params)
      if (retryIssues.length < issues.length) {
        shots = retry
        issues = retryIssues
      }
    }
    const batches = splitBatches(shots)
    const shotStates: ProjectState['shotStates'] = { ...cur.shotStates }
    for (const s of shots) shotStates[s.id] ??= { shotId: s.id, status: 'pending', takes: [] }
    // Shot chuyển động phức tạp: ghi nhật ký + cảnh báo ở cổng Step 3 —
    // ứng viên đường Motion sau này, hiện máy quay + frame gánh shot.
    const mNote = motionRouteNote(shots)
    if (mNote) log('info', mNote)
    // Cảnh báo cấu trúc 6 mô-đun: chỉ hiện ở cổng duyệt Step 3, không
    // kích hoạt lượt Agent sửa lại (tránh đốt token vì nhãn cấu trúc).
    const sixModule = sixModuleWarnings(shots, cur.params)
    for (const w of sixModule) log('info', w)
    cur = {
      ...cur,
      shots,
      batches,
      shotStates,
      currentBatchIndex: 0,
      stage: 'datasheet',
      warnings: [...cur.warnings, ...motionWarnings, ...(mNote ? [mNote] : []), ...sixModule, ...issues.map((i) => i.message)],
    }
    this.emit(cur)
    // Step 3/4 rẽ nhánh theo kịch bản: có người/sinh vật cần nhất quán mới tạo dataset + LoRA RefMod.
    if (!cur.needsCharacter) {
      const hasCharacterRefs = (cur.params.referenceImages ?? []).some((r) => r.role === 'character')
      if (cur.params.existingRefmod || hasCharacterRefs) {
        cur = {
          ...cur,
          needsCharacter: {
            value: true,
            reason: cur.params.existingRefmod
              ? 'Người dùng chọn LoRA RefMod có sẵn.'
              : 'Người dùng cung cấp ảnh nhân vật/KOC tham chiếu.',
          },
        }
      } else {
        cur = this.setStepTool(cur, 'step3', this.agentToolLabel('step3-character-check'))
        const needs = await this.deps.agent.needsConsistentCharacter(script, cur.params)
        // Chốt chặn cứng: Agent hay coi sản phẩm/đồ vật là "nhân vật chính".
        // Kịch bản không nhắc người/sinh vật nào thì không tạo dataset nhân vật —
        // sản phẩm giữ nhất quán bằng ảnh tham chiếu ở Step 3.
        const scriptText = [
          script.title,
          script.logline,
          ...script.beats.flatMap((b) => [b.title, b.action]),
        ]
          .join(' ')
          .toLowerCase()
        if (needs.value && !cur.params.character?.trim() && !mentionsPersonOrCreature(scriptText)) {
          cur = {
            ...cur,
            needsCharacter: {
              value: false,
              reason:
                'Kịch bản không có người/sinh vật (kiểm tra tự động) — sản phẩm/đồ vật giữ nhất quán bằng ảnh tham chiếu ở Step 3, không tạo dataset nhân vật.',
            },
            warnings: [
              ...cur.warnings,
              `Agent đề xuất tạo dataset nhân vật (${needs.reason}) nhưng kịch bản không có người/sinh vật — app đã chuyển sang không tạo dataset.`,
            ],
          }
        } else {
          cur = { ...cur, needsCharacter: needs }
        }
      }
      this.emit(cur)
    }
    // Toàn bộ shot là POV: nhân vật không bao giờ xuất hiện trước máy,
    // datasheet + RefMod không có tác dụng — bỏ qua Step 4–6.
    if (
      cur.needsCharacter?.value &&
      !cur.params.existingRefmod &&
      cur.shots.length > 0 &&
      cur.shots.every((sh) => !shotShowsCharacter(sh))
    ) {
      cur = {
        ...cur,
        needsCharacter: {
          value: false,
          reason: 'Toàn bộ shot là góc nhìn POV — nhân vật không xuất hiện trước máy nên không cần datasheet và RefMod.',
        },
        warnings: [
          ...cur.warnings,
          'Toàn bộ shot là POV: bỏ qua tạo datasheet và RefMod, đi thẳng Step 7 tạo first frame.',
        ],
      }
      this.emit(cur)
    }
    // Khớp nhân vật trong kho registry: chỉ khi video cần nhân vật nhất quán
    // và người dùng không tự cấp RefMod/ảnh nhân vật.
    if (cur.needsCharacter?.value) {
      cur = await this.matchCharacter(cur)
    }
    cur = this.setStepTool(cur, 'step3', this.agentToolLabel('step3-convert'))
    cur = this.accumulateUsage(cur)
    this.emit(cur)
    return cur
  }

  // -------------------------------------------------------------------------
  // Kho nhân vật (registry): khớp trước, chỉ tạo mới khi chưa có char phù hợp
  // -------------------------------------------------------------------------

  /**
   * Trích yêu cầu nhân vật từ kịch bản, lọc cứng giới tính + lứa tuổi trong
   * kho, Agent xếp hạng phong thái. Lỗi khớp không chặn dây chuyền — lùi về
   * đường tạo nhân vật mới như cũ.
   */
  private async matchCharacter(state: ProjectState): Promise<ProjectState> {
    let cur = state
    if (cur.characterMatch) return cur
    if (cur.params.existingRefmod) return cur
    if ((cur.params.referenceImages ?? []).some((r) => r.role === 'character')) return cur
    if (!cur.script) return cur
    const script = cur.script
    try {
      cur = this.setStepTool(cur, 'step3', this.agentToolLabel('step3-character-requirement'))
      const requirement = await this.deps.agent.characterRequirement(script, cur.params)
      if (!requirement) return cur
      const registry = loadRegistry()
      const candidates = hardFilterCharacters(registry, requirement)
      const candidateInfo = candidates.map((c) => ({
        id: c.id,
        name: c.name,
        hasFullAssets: characterHasFullAssets(c),
        hasAnyAssets: characterHasAnyAssets(c),
      }))
      if (candidates.length === 0) {
        cur = {
          ...cur,
          characterMatch: {
            requirement,
            reason:
              'Kho nhân vật chưa có char cùng giới tính và lứa tuổi — sẽ tạo nhân vật mới ở Step 4–6 và đăng ký vào kho.',
            candidates: [],
          },
        }
      } else {
        cur = this.setStepTool(cur, 'step3', this.agentToolLabel('step3-character-rank'))
        const ranked = await this.deps.agent.rankCharacters(requirement, candidates, cur.params)
        const picked = candidates.find((c) => c.id === ranked.characterId) ?? candidates[0]
        cur = {
          ...cur,
          characterMatch: {
            requirement,
            characterId: picked.id,
            characterName: picked.name,
            reason: ranked.reason,
            candidates: candidateInfo,
          },
        }
        log('info', `Khớp nhân vật kho: ${picked.name} (${picked.id}) — ${ranked.reason}`)
      }
      this.emit(cur)
      return cur
    } catch (e) {
      log('warn', `Khớp nhân vật kho lỗi, lùi về tạo nhân vật mới: ${String(e).slice(0, 200)}`)
      return cur
    }
  }

  /**
   * Nạp tài sản của nhân vật đã khớp vào project: chép datasheet có sẵn,
   * gắn RefMod có sẵn. Đủ 7 ảnh + RefMod → đánh dấu Step 4–6 xong, bỏ qua
   * tạo mới. Có một phần → phần thiếu vẫn chạy Step 4–6 như thường.
   */
  private async applyCharacterMatch(state: ProjectState): Promise<ProjectState> {
    let cur = state
    const match = cur.characterMatch
    if (!match?.characterId) return cur
    const record = findCharacter(match.characterId)
    if (!record) {
      cur = {
        ...cur,
        warnings: [...cur.warnings, `Nhân vật kho ${match.characterId} không còn trong kho — tạo nhân vật mới.`],
        characterMatch: { ...match, characterId: undefined, characterName: undefined },
      }
      this.emit(cur)
      return cur
    }
    if (match.assetsApplied) return cur
    // Brief: ưu tiên brief đã lưu trong kho; chưa có thì Step 4.1 sẽ thiết kế
    // theo đúng nhân vật này (prepareCharacter dùng gợi ý từ kho).
    if (record.brief && !cur.characterBrief) {
      cur = { ...cur, characterBrief: record.brief }
    }
    if (match.forceRecreate) {
      // Người dùng chạy lại Step 4–6: tạo lại tài sản, không nạp từ kho.
      cur = this.progress(cur, `Tạo lại tài sản cho nhân vật ${record.name}`)
      this.emit(cur)
      return cur
    }
    // Chép datasheet có sẵn (thứ tự mảng = thứ tự góc DATASHEET_ANGLES).
    const datasheet: DatasheetImage[] = [...(cur.datasheet ?? [])]
    let copied = 0
    for (const [i, angle] of DATASHEET_ANGLES.entries()) {
      const src = record.datasheet[i]
      if (!src || !fs.existsSync(src)) continue
      if (datasheet.some((d) => d.angle === angle && fs.existsSync(this.abs(cur, d.file)))) continue
      const file = this.dir(cur, 'datasheet', `${angle}.png`)
      fs.copyFileSync(src, file)
      datasheet.push({ angle, file: this.rel(cur, file), score: 10, attempts: 0, seed: 0 })
      copied++
    }
    const hasAllAngles = DATASHEET_ANGLES.every((angle) =>
      datasheet.some((d) => d.angle === angle && fs.existsSync(this.abs(cur, d.file))),
    )
    let refmodApplied = false
    if (record.refmod) {
      cur = { ...cur, refmod: { file: record.refmod } }
      refmodApplied = true
    }
    const assetsApplied: 'full' | 'partial' | undefined =
      hasAllAngles && refmodApplied ? 'full' : copied > 0 || refmodApplied ? 'partial' : undefined
    cur = {
      ...cur,
      datasheet,
      characterMatch: { ...match, assetsApplied },
    }
    if (assetsApplied === 'full') {
      // Đủ tài sản: Step 4–6 coi như xong, không chạy GPU tạo lại.
      for (const step of ['step4.1', 'step4', 'step5', 'step6'] as const) {
        cur = this.beginStep(cur, step, 'Kho nhân vật')
        cur = this.endStep(cur, step)
      }
      cur = {
        ...cur,
        refmodStep: { mode: 'created', message: `Dùng datasheet + LoRA có sẵn của nhân vật ${record.name}` },
      }
      cur = this.progress(cur, `Nhân vật ${record.name} có sẵn trong kho — bỏ qua Step 4–6`)
      if (!cur.characterMatch?.usageCounted) {
        noteCharacterUsed(record.id)
        cur = { ...cur, characterMatch: { ...cur.characterMatch!, usageCounted: true } }
      }
    } else if (assetsApplied === 'partial') {
      cur = this.progress(cur, `Nhân vật ${record.name}: đã nạp tài sản có sẵn, phần thiếu tạo tiếp ở Step 4–6`)
    } else {
      cur = this.progress(cur, `Nhân vật ${record.name} chưa có tài sản — tạo ở Step 4–6 rồi đăng ký vào kho`)
    }
    this.emit(cur)
    return cur
  }

  /**
   * Sau khi Step 4–6 tạo xong tài sản: đăng ký vào kho (char đã khớp thì bổ
   * sung tài sản; chưa khớp thì tạo bản ghi mới) để lần sau tái sử dụng.
   */
  private async registerCharacterAfterCreation(state: ProjectState): Promise<ProjectState> {
    let cur = state
    if (!cur.needsCharacter?.value) return cur
    if (cur.refmodStep?.mode !== 'created') return cur
    if (cur.characterMatch?.assetsApplied === 'full') return cur
    const datasheetFiles = DATASHEET_ANGLES.map((angle) => {
      const d = (cur.datasheet ?? []).find((x) => x.angle === angle)
      return d ? this.abs(cur, d.file) : ''
    })
    if (datasheetFiles.some((f) => !f || !fs.existsSync(f))) return cur
    try {
      let characterId = cur.characterMatch?.characterId
      if (!characterId) {
        const req = cur.characterMatch?.requirement
        const briefText = `${cur.characterBrief?.description ?? ''} ${cur.characterBrief?.outfit ?? ''}`.toLowerCase()
        const name = req?.suggestedName?.trim() || cur.params.character?.trim() || 'Nhân vật mới'
        const record: CharacterRecord = {
          id: newCharacterId(name),
          name,
          gender:
            req?.gender ??
            (/(woman|girl|female|lady)/.test(briefText) ? 'female' : /(man|boy|male|gentleman)/.test(briefText) ? 'male' : 'creature'),
          age_range: req ? `${req.ageMin}-${req.ageMax}` : '18-40',
          role: req?.role ?? 'main character',
          persona: req?.persona ?? '',
          appearance_tags: req?.appearanceTags ?? [],
          datasheet: [],
          refmod: '',
          lora: '',
          voice: '',
          status: 'active',
          subjectType: cur.characterBrief?.subjectType,
          wardrobe: cur.characterBrief?.wardrobe ?? [],
          usage: { projects: 0, last_used: '' },
          brief: cur.characterBrief,
        }
        upsertCharacter(record)
        characterId = record.id
        cur = {
          ...cur,
          characterMatch: {
            requirement: req ?? {
              gender: record.gender,
              ageMin: 18,
              ageMax: 40,
              role: record.role,
              persona: record.persona,
              kind: record.gender === 'creature' ? 'creature' : 'human',
              suggestedName: name,
              appearanceTags: record.appearance_tags,
            },
            characterId,
            characterName: name,
            reason: 'Nhân vật mới tạo ở Step 4–6 và đã đăng ký vào kho.',
            candidates: cur.characterMatch?.candidates ?? [],
          },
        }
      }
      const saved = registerCharacterAssets(characterId, {
        datasheetFiles,
        refmod: cur.refmod?.file ?? '',
        brief: cur.characterBrief,
      })
      if (saved) {
        cur = {
          ...cur,
          characterMatch: {
            ...cur.characterMatch!,
            characterName: saved.name,
            assetsApplied: 'full',
            forceRecreate: undefined,
          },
        }
        if (!cur.characterMatch?.usageCounted) {
          noteCharacterUsed(characterId)
          cur = { ...cur, characterMatch: { ...cur.characterMatch!, usageCounted: true } }
        }
        log('info', `Đã đăng ký tài sản nhân vật ${saved.name} (${saved.id}) vào kho`)
      }
      this.emit(cur)
      return cur
    } catch (e) {
      log('warn', `Đăng ký nhân vật vào kho lỗi: ${String(e).slice(0, 200)}`)
      return cur
    }
  }

  /**
   * Người dùng ghi đè nhân vật ở cổng Step 3: chọn char khác trong kho hoặc
   * chọn tạo nhân vật mới (characterId = null). Tài sản cũ bị gỡ để nạp lại
   * theo lựa chọn mới sau khi duyệt cổng.
   */
  setCharacter(state: ProjectState, characterId: string | null): ProjectState {
    let cur = state
    const match = cur.characterMatch
    const requirement = match?.requirement ?? {
      gender: 'female' as const,
      ageMin: 18,
      ageMax: 40,
      role: 'main character',
      persona: '',
      kind: 'human' as const,
    }
    const record = characterId ? findCharacter(characterId) : undefined
    cur = {
      ...cur,
      datasheet: [],
      refmod: undefined,
      refmodStep: undefined,
      characterBrief: record?.brief,
      characterMatch: {
        requirement,
        characterId: record?.id,
        characterName: record?.name,
        reason: record
          ? 'Người dùng chọn nhân vật này ở cổng Step 3.'
          : 'Người dùng chọn tạo nhân vật mới ở cổng Step 3.',
        candidates: match?.candidates ?? [],
        overridden: true,
      },
    }
    this.emit(cur)
    return cur
  }

  // -------------------------------------------------------------------------
  // Giai đoạn 2: datasheet 6 ảnh + QC tự sinh lại
  // -------------------------------------------------------------------------
  private async generateImage(
    state: ProjectState,
    job: {
      prompt: string
      aspectRatio: ProjectState['params']['aspectRatio']
      megapixels: number
      seed: number
      referenceFiles: string[]
      filenamePrefix: string
      /** Nhãn nhật ký: step + shot/góc của job ảnh này. */
      logTag?: string
    }
  ): Promise<{ buffer: Buffer; busySec: number }> {
    const objectInfo = await this.getObjectInfoCached()
    const { image } = this.loadGraphs()
    const prepared = prepareImageGraph(image, objectInfo, job)
    // Nhật ký ghi nguyên văn prompt gửi ComfyUI cho từng job ảnh để đối
    // chiếu prompt ↔ ảnh sau này (Hung kiểm chứng được bằng mắt).
    log('info', '[image-prompt]', {
      tag: job.logTag ?? job.filenamePrefix,
      seed: job.seed,
      references: job.referenceFiles.length,
      prompt: job.prompt,
    })
    const { entry, busySec } = await this.runGpuJob(prepared.conversion.api)
    const files = collectOutputFiles(entry, prepared.saveImageExecId)
    if (files.length === 0) throw new Error('ComfyUI không trả ảnh nào cho job sinh ảnh')
    const buffer = await downloadFile(this.comfyUrl(), files[0])
    return { buffer, busySec }
  }

  /** Sinh một góc datasheet (giữ ảnh ngay khi sinh xong, QC lỗi không mất ảnh). */
  private async generateDatasheetAngle(
    state: ProjectState,
    angle: DatasheetAngle,
    refs: string[],
    brief: CharacterBrief,
    opts?: { styleBoost?: boolean },
  ): Promise<ProjectState> {
    let cur = state
    cur = await this.healthGate(cur, 'between_shots')
    // Prompt của góc này tính một lần: bản ghi datasheet lưu nguyên văn
    // prompt đã gửi, UI Step 5 hiện đúng prompt đó cạnh ảnh.
    const anglePrompt =
      angle === 'front'
        ? frontIdentityPrompt(brief)
        : datasheetPrompt(brief, angle, this.deps.settings().agent.datasetPrompts, {
            styleBoost: opts?.styleBoost,
          })
    let best: { buffer: Buffer; score: number; seed: number; pass: boolean } | null = null
    let qcErrored = false
    let attempts = 0
    let lastErr = ''
    for (let attempt = 0; attempt < 3; attempt++) {
      attempts++
      const seed = randomSeed()
      try {
        const { buffer, busySec } = await this.generateImage(cur, {
          // Chân dung chính diện: prompt cuối cùng ở Step 4.1 (đã gồm dòng
          // khóa nhận diện sạch — wardrobe chỉ mặc ở first frame). Các góc
          // dataset còn lại: mẫu cố định của app theo loại chủ thể.
          prompt: anglePrompt,
          aspectRatio: angle === 'full_body' ? cur.params.aspectRatio : '3:4',
          // Datasheet chỉ cần 5MP (Hung chốt 03/12/2026); first frame giữ 16MP vì mặt có thể nhỏ.
          megapixels: 5,
          seed,
          referenceFiles: refs,
          filenamePrefix: `video_factory/${cur.projectId}/datasheet_${angle}`,
          logTag: angle === 'front' ? 'step4 front' : `step5 ${angle}${opts?.styleBoost ? ' styleBoost' : ''}`,
        })
        cur = { ...cur, gpuBusySecThisSession: cur.gpuBusySecThisSession + busySec }
        const tmpFile = this.dir(cur, 'datasheet', `${angle}_try${attempt}.png`)
        fs.writeFileSync(tmpFile, buffer)
        best = { buffer, score: 0, seed, pass: true }
        break
      } catch (e) {
        if (e instanceof HealthInterruptError) {
          cur = await this.healthGate(cur, 'between_shots')
          attempt--
          continue
        }
        if (e instanceof PromptCancelledError || this.stopRequested) throw new HaltError('stopped')
        lastErr = e instanceof Error ? e.message : String(e)
        log('warn', `Datasheet ${angle} lần ${attempt + 1} lỗi: ${lastErr}`)
      }
    }
    if (!best) throw new Error(`Không sinh được ảnh datasheet góc ${angle} sau 3 lần thử. Lỗi cuối: ${lastErr}`)
    const file = this.dir(cur, 'datasheet', `${angle}.png`)
    fs.writeFileSync(file, best.buffer)
    const record: DatasheetImage = {
      angle,
      file: this.rel(cur, file),
      score: best.score,
      attempts,
      seed: best.seed,
      prompt: anglePrompt,
      qcPass: qcErrored ? undefined : best.pass,
    }
    if (!best.pass && !qcErrored) {
      cur = { ...cur, warnings: [...cur.warnings, `Datasheet góc ${angle} chưa đạt QC sau ${attempts} lần (điểm ${best.score}/10)`] }
    }
    const datasheet = [...(cur.datasheet ?? []).filter((d) => d.angle !== angle), record]
    cur = { ...cur, datasheet }
    this.emit(cur)
    return cur
  }

  /**
   * Khóa prompt chân dung về bản cuối cùng sẽ gửi tạo ảnh: brief luôn
   * mang prompt đã gồm dòng khóa nhận diện sạch đúng một lần, nên ô
   * sửa ở Step 4.1 hiện nguyên văn prompt gửi đi.
   */
  private withFinalFrontPrompt(state: ProjectState): ProjectState {
    const brief = state.characterBrief
    if (!brief) return state
    const final = frontIdentityPrompt(brief)
    if (final === brief.frontPrompt) return state
    return { ...state, characterBrief: { ...brief, frontPrompt: final } }
  }

  /** Chuẩn bị brief + ảnh tham chiếu người dùng tải lên cho datasheet. */
  private async prepareCharacter(state: ProjectState): Promise<ProjectState> {
    let cur = state
    if (!cur.characterBrief) {
      // Nhân vật đã khớp kho: brief đã lưu thì dùng luôn (0 token); chưa có
      // thì thiết kế theo đúng nhân vật đó, không bịa người mới.
      const record = cur.characterMatch?.characterId
        ? findCharacter(cur.characterMatch.characterId)
        : undefined
      if (record?.brief) {
        cur = this.withFinalFrontPrompt({ ...cur, characterBrief: record.brief })
        this.emit(cur)
      } else {
        cur = this.progress(cur, 'Thiết kế nhân vật')
        const params = record
          ? {
              ...cur.params,
              character: `${record.name}: ${record.appearance_tags.join(', ')}; persona: ${record.persona}`,
            }
          : cur.params
        const brief = await this.deps.agent.designCharacter(params, cur.script!)
        cur = this.withFinalFrontPrompt({ ...cur, characterBrief: brief })
        cur = this.accumulateUsage(cur)
        this.emit(cur)
      }
    }
    const characterRefs = (cur.params.referenceImages ?? []).filter((r) => r.role === 'character')
    const datasheet: DatasheetImage[] = [...(cur.datasheet ?? [])]
    for (const [i, ref] of characterRefs.entries()) {
      const angle = DATASHEET_ANGLES[i]
      if (!angle) break
      if (datasheet.some((d) => d.angle === angle)) continue
      const src = this.abs(cur, ref.file)
      if (!fs.existsSync(src)) continue
      const file = this.dir(cur, 'datasheet', `${angle}.png`)
      fs.copyFileSync(src, file)
      datasheet.push({ angle, file: this.rel(cur, file), score: 10, attempts: 0, seed: 0 })
    }
    if (characterRefs.length > 0) {
      cur = { ...cur, datasheet }
      this.emit(cur)
    }
    return cur
  }

  /** Step 4: chân dung close-up chính diện nhân vật (Picture 1) theo mô tả của prompt. */
  /** 4.1: Agent viết prompt tạo ảnh nhân vật, trả về cột phải để người dùng sửa trước khi sinh ảnh. */
  private async stageFrontPrompt(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step4.1', this.agentToolLabel('step4-design-character'))
    let cur = this.progress({ ...state, stage: 'front' }, 'Step 4.1 · Prompt tạo ảnh nhân vật')
    cur = await this.prepareCharacter(cur)
    // Brief có sẵn từ state cũ (chạy lại Step 4): khóa lại về bản cuối.
    const normalized = this.withFinalFrontPrompt(cur)
    if (normalized !== cur) {
      cur = normalized
      this.emit(cur)
    }
    return cur
  }

  /**
   * Phân loại chủ thể + phong cách từ Picture 1 (một lần, sau Step 4):
   * subjectType quyết định mẫu prompt datasheet, styleDescriptor khóa
   * phong cách. Ghi vào brief của project và bản ghi kho (nếu nhân vật
   * đã khớp kho) để lần khớp sau lọc đúng loại. Agent lỗi thì ghi nhật
   * ký và đi tiếp với suy luận từ kind (không chặn pipeline vì một lượt
   * gọi phụ).
   */
  private async ensureSubjectClassification(state: ProjectState): Promise<ProjectState> {
    let cur = state
    const brief = cur.characterBrief
    if (!brief || (brief.subjectType && brief.styleDescriptor?.trim())) return cur
    const front = (cur.datasheet ?? []).find((d) => d.angle === 'front')
    if (!front || !fs.existsSync(this.abs(cur, front.file))) return cur
    try {
      const classified = await this.deps.agent.classifyCharacterSubject(this.abs(cur, front.file), brief)
      cur = {
        ...cur,
        characterBrief: {
          ...brief,
          subjectType: classified.subjectType,
          styleDescriptor: classified.styleDescriptor || brief.styleDescriptor,
          picture1Accessories: classified.accessories,
        },
      }
      cur = this.accumulateUsage(cur)
      log('info', `Phân loại nhân vật từ Picture 1: loại=${classified.subjectType}, phong cách=${classified.styleDescriptor}, phụ kiện=${classified.accessories.join(', ') || '(không có)'}`)
      const characterId = cur.characterMatch?.characterId
      if (characterId) {
        const record = findCharacter(characterId)
        if (record && (record.subjectType !== classified.subjectType || !record.brief?.styleDescriptor)) {
          upsertCharacter({
            ...record,
            subjectType: classified.subjectType,
            wardrobe: cur.characterBrief!.wardrobe ?? record.wardrobe ?? [],
            brief: { ...(record.brief ?? cur.characterBrief!), subjectType: classified.subjectType, styleDescriptor: classified.styleDescriptor, picture1Accessories: classified.accessories },
          })
        }
      }
      this.emit(cur)
    } catch (e) {
      log('warn', `Không phân loại được chủ thể từ Picture 1: ${e instanceof Error ? e.message : String(e)}`)
    }
    return cur
  }

  private async stageFrontPortrait(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step4', this.imageToolLabel())
    let cur = this.progress({ ...state, stage: 'front' }, 'Step 4 · Tạo chân dung nhân vật')
    const existing = (cur.datasheet ?? []).find((d) => d.angle === 'front')
    if (existing && fs.existsSync(this.abs(cur, existing.file))) {
      return this.ensureSubjectClassification(cur)
    }
    const blank = await uploadImage(this.comfyUrl(), 'blank-reference.png', makeBlankPng())
    cur = await this.generateDatasheetAngle(cur, 'front', [blank.name], cur.characterBrief!)
    const frontDone = (cur.datasheet ?? []).some(
      (d) => d.angle === 'front' && fs.existsSync(this.abs(cur, d.file)),
    )
    if (!frontDone) throw new Error('Chưa tạo được ảnh chân dung chính diện nhân vật (Picture 1) — dừng trước khi tạo datasheet')
    cur = await this.ensureSubjectClassification(cur)
    return cur
  }

  /** Step 5: 6 góc datasheet còn lại từ Picture 1 (5.1–5.6), mỗi góc một task con. */
  private async stageDatasheetAngles(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step5', this.imageToolLabel())
    let cur = this.progress({ ...state, stage: 'datasheet' }, 'Step 5 · Tạo ảnh datasheet')
    cur = await this.prepareCharacter(cur)
    const front = (cur.datasheet ?? []).find((d) => d.angle === 'front')
    if (!front || !fs.existsSync(this.abs(cur, front.file))) {
      throw new Error('Chưa có ảnh chân dung chính diện (Picture 1) — chạy Step 4 trước')
    }
    // Picture 1 có thể đến từ ảnh người dùng tải lên (Step 4 bỏ qua):
    // vẫn phải đọc phong cách trước khi sinh các góc.
    cur = await this.ensureSubjectClassification(cur)
    const up = await uploadImage(
      this.comfyUrl(),
      `${cur.projectId}_front.png`,
      fs.readFileSync(this.abs(cur, front.file)),
    )
    const subSteps: { angle: DatasheetAngle; key: string; label: string }[] = [
      { angle: 'three_quarter_left', key: 'step5.1', label: '5.1 Tạo ảnh quay trái' },
      { angle: 'three_quarter_right', key: 'step5.2', label: '5.2 Tạo ảnh quay phải' },
      { angle: 'full_body', key: 'step5.3', label: '5.3 Tạo ảnh full body' },
      { angle: 'crying', key: 'step5.4', label: '5.4 Biểu cảm khóc' },
      { angle: 'head_down', key: 'step5.5', label: '5.5 Tạo ảnh đầu hơi cúi' },
      { angle: 'head_up', key: 'step5.6', label: '5.6 Tạo ảnh đầu hơi ngửa' },
    ]
    for (const sub of subSteps) {
      this.checkpoint(cur)
      const existing = (cur.datasheet ?? []).find((d) => d.angle === sub.angle)
      if (existing && fs.existsSync(this.abs(cur, existing.file))) {
        cur = this.beginStep(cur, sub.key, this.imageToolLabel())
        cur = this.endStep(cur, sub.key)
        continue
      }
      cur = this.beginStep(cur, sub.key, this.imageToolLabel())
      cur = this.progress(cur, sub.label)
      try {
        cur = await this.generateDatasheetAngle(cur, sub.angle, [up.name], cur.characterBrief!)
        cur = this.endStep(cur, sub.key)
      } catch (e) {
        if (e instanceof HaltError) throw e
        const message = e instanceof Error ? e.message : String(e)
        cur = this.endStep(cur, sub.key, message)
        throw e
      }
    }
    cur = await this.checkDatasheet(cur)
    cur = { ...cur, stage: 'datasheet' }
    this.emit(cur)
    return cur
  }

  /**
   * 5.7 Kiểm tra bộ datasheet: đủ 7 ảnh + khớp phong cách với Picture 1.
   * Góc lệch phong cách rõ được sinh lại MỘT lần với khóa phong cách
   * mạnh hơn; vẫn lệch thì đánh dấu styleOk=false, cảnh báo hiện ở cổng
   * duyệt và góc đó bị loại khỏi đầu vào RefMod. Kiểm tra phong cách
   * lỗi (Agent không trả lời được) thì để styleOk=undefined, không chặn.
   */
  private async checkDatasheet(state: ProjectState): Promise<ProjectState> {
    let cur = this.beginStep(state, 'step5.7', this.agentToolLabel('step5.7-style-check'))
    cur = this.progress(cur, '5.7 Kiểm tra bộ datasheet')
    cur = await this.ensureSubjectClassification(cur)
    const brief = cur.characterBrief
    const front = (cur.datasheet ?? []).find((d) => d.angle === 'front')
    const frontPath = front && fs.existsSync(this.abs(cur, front.file)) ? this.abs(cur, front.file) : null

    const checkStyle = async (
      angle: DatasheetAngle,
      file: string,
    ): Promise<{ styleOk?: boolean; styleNote?: string; accessoryOk?: boolean; accessories?: string[] }> => {
      if (angle === 'front') {
        // Picture 1 là gốc nhận diện: phân loại Step 4 đã đọc phụ kiện
        // trên nó; còn phụ kiện thì 5.7 gắn cờ để chạy lại Step 4.
        const frontAccessories = (brief?.picture1Accessories ?? []).filter((a) => a.trim().length > 0)
        return { styleOk: true, accessoryOk: frontAccessories.length === 0, accessories: frontAccessories }
      }
      if (!frontPath || !brief) return {}
      try {
        const verdict = await this.deps.agent.checkStyleMatch(
          frontPath,
          this.abs(cur, file),
          brief.styleDescriptor ?? '',
        )
        cur = this.accumulateUsage(cur)
        return {
          styleOk: verdict.match,
          styleNote: verdict.reason || undefined,
          accessoryOk: verdict.accessories.length === 0,
          accessories: verdict.accessories,
        }
      } catch (e) {
        log('warn', `Kiểm tra phong cách góc ${angle} lỗi: ${e instanceof Error ? e.message : String(e)}`)
        return {}
      }
    }

    const checks: NonNullable<ProjectState['datasheetCheck']> = []
    for (const angle of DATASHEET_ANGLES) {
      this.checkpoint(cur)
      let rec = (cur.datasheet ?? []).find((d) => d.angle === angle)
      if (!rec || !fs.existsSync(this.abs(cur, rec.file))) {
        checks.push({ angle, ok: false, score: 0, reason: 'Thiếu ảnh' })
        continue
      }
      let verdict = await checkStyle(angle, rec.file)
      let regenerated = false
      const needsRegen = verdict.styleOk === false || verdict.accessoryOk === false
      if (needsRegen && angle !== 'front' && frontPath && brief) {
        const why = [
          ...(verdict.styleOk === false ? [`lệch phong cách (${verdict.styleNote ?? ''})`] : []),
          ...(verdict.accessoryOk === false ? [`còn phụ kiện: ${(verdict.accessories ?? []).join(', ')}`] : []),
        ].join('; ')
        log('warn', `Datasheet góc ${angle} hỏng kiểm tra 5.7: ${why} — sinh lại một lần với khóa phong cách + gỡ phụ kiện`)
        try {
          const up = await uploadImage(
            this.comfyUrl(),
            `${cur.projectId}_front.png`,
            fs.readFileSync(frontPath),
          )
          // Sinh lại với khóa phong cách mạnh hơn; hàng rào nhận diện
          // sạch (không mũ/phụ kiện) nằm sẵn trong prompt góc.
          cur = await this.generateDatasheetAngle(cur, angle, [up.name], brief, { styleBoost: true })
          regenerated = true
          rec = (cur.datasheet ?? []).find((d) => d.angle === angle)!
          const again = await checkStyle(angle, rec.file)
          verdict = {
            styleOk: again.styleOk ?? verdict.styleOk,
            styleNote: again.styleNote ?? verdict.styleNote,
            accessoryOk: again.accessoryOk ?? verdict.accessoryOk,
            accessories: again.accessories ?? verdict.accessories,
          }
        } catch (e) {
          if (e instanceof HaltError) throw e
          log('warn', `Sinh lại góc ${angle} vì hỏng kiểm tra 5.7 thất bại: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
      if (rec && verdict.styleOk !== undefined) {
        cur = {
          ...cur,
          datasheet: (cur.datasheet ?? []).map((d) => (d.angle === angle ? { ...d, styleOk: verdict.styleOk } : d)),
        }
      }
      checks.push({
        angle,
        ok: true,
        score: 0,
        styleOk: verdict.styleOk,
        styleNote: verdict.styleNote,
        accessoryOk: verdict.accessoryOk,
        accessories: verdict.accessories,
        ...(regenerated ? { regenerated: true } : {}),
      })
    }
    cur = { ...cur, datasheetCheck: checks }
    const missing = checks.filter((c) => !c.ok)
    const styleBad = checks.filter((c) => c.styleOk === false)
    const accessoryBad = checks.filter((c) => c.accessoryOk === false)
    const frontAccessories = (brief?.picture1Accessories ?? []).filter((a) => a.trim().length > 0)
    if (frontAccessories.length > 0) {
      cur = {
        ...cur,
        warnings: [
          ...cur.warnings,
          `Picture 1 còn phụ kiện (${frontAccessories.join(', ')}) — nhận diện phải sinh ra đã sạch ở Step 4; hãy chạy lại Step 4 để tạo chân dung chính diện không phụ kiện trước khi trích RefMod, không đi tiếp với nhận diện bị nhiễm phụ kiện`,
        ],
      }
    }
    if (styleBad.length > 0) {
      cur = {
        ...cur,
        warnings: [
          ...cur.warnings,
          `Datasheet lệch phong cách so với Picture 1: ${styleBad.map((c) => c.angle).join(', ')} — các góc này bị loại khỏi RefMod, hãy tạo lại ở cổng duyệt nếu cần`,
        ],
      }
    }
    if (accessoryBad.length > 0) {
      cur = {
        ...cur,
        warnings: [
          ...cur.warnings,
          `Datasheet còn phụ kiện (nhận diện phải là nhân vật trần): ${accessoryBad.map((c) => `${c.angle} (${(c.accessories ?? []).join(', ')})`).join('; ')} — các góc này bị loại khỏi RefMod`,
        ],
      }
    }
    const problems = [
      ...(missing.length > 0 ? [`thiếu ảnh: ${missing.map((c) => c.angle).join(', ')}`] : []),
      ...(styleBad.length > 0 ? [`lệch phong cách: ${styleBad.map((c) => c.angle).join(', ')}`] : []),
      ...(accessoryBad.length > 0 ? [`còn phụ kiện: ${accessoryBad.map((c) => c.angle).join(', ')}`] : []),
    ]
    cur = this.endStep(
      cur,
      'step5.7',
      problems.length > 0 ? `Bộ datasheet chưa đủ điều kiện: ${problems.join('; ')}` : undefined,
    )
    this.emit(cur)
    return cur
  }

  /** Tạo lại một góc datasheet chưa đạt rồi kiểm tra lại cả bộ. */
  async regenerateDatasheetAngle(state: ProjectState, angle: string): Promise<ProjectState> {
    const cur0 = this.current?.projectId === state.projectId ? this.current : state
    if (this.runningProjectId === cur0.projectId) return cur0
    if (cur0.runStatus !== 'waiting' || cur0.gateStep !== 'step5') return cur0
    if (!DATASHEET_ANGLES.includes(angle as DatasheetAngle)) return cur0
    this.runningProjectId = cur0.projectId
    this.stopRequested = false
    this.pauseRequested = false
    try {
      let cur: ProjectState = { ...cur0, runStatus: 'running' }
      this.emit(cur)
      const subKey =
        angle === 'front'
          ? 'step4'
          : { three_quarter_left: 'step5.1', three_quarter_right: 'step5.2', full_body: 'step5.3', crying: 'step5.4', head_down: 'step5.5', head_up: 'step5.6' }[angle] ?? 'step5'
      cur = this.beginStep(cur, subKey, this.imageToolLabel())
      cur = this.progress(cur, `Tạo lại ảnh ${angle}`)
      let refs: string[]
      if (angle === 'front') {
        const blank = await uploadImage(this.comfyUrl(), 'blank-reference.png', makeBlankPng())
        refs = [blank.name]
      } else {
        const front = (cur.datasheet ?? []).find((d) => d.angle === 'front')
        if (!front) throw new Error('Chưa có ảnh chân dung chính diện (Picture 1)')
        const up = await uploadImage(this.comfyUrl(), `${cur.projectId}_front.png`, fs.readFileSync(this.abs(cur, front.file)))
        refs = [up.name]
      }
      cur = await this.generateDatasheetAngle(cur, angle as DatasheetAngle, refs, cur.characterBrief!)
      cur = this.endStep(cur, subKey)
      cur = await this.checkDatasheet(cur)
      cur = { ...cur, runStatus: 'waiting', gateStep: 'step5' }
      this.emit(cur)
      return cur
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const cur: ProjectState = { ...(this.current ?? cur0), runStatus: 'waiting', gateStep: 'step5' }
      const failed = this.endStep(cur, 'step5', message)
      this.emit(failed)
      return failed
    } finally {
      this.runningProjectId = null
    }
  }

  // -------------------------------------------------------------------------
  // Giai đoạn 3: RefMod + clip test tự chấm nhận diện
  // -------------------------------------------------------------------------
  private async buildRefmodOnce(state: ProjectState): Promise<{ file: string; warnings: string[] }> {
    const objectInfo = await this.getObjectInfoCached()
    const names: string[] = []
    // Picture 1 là nhận diện chính (đứng đầu danh sách); góc lệch phong
    // cách hoặc còn phụ kiện bị loại khỏi đầu vào trích RefMod để không
    // làm lai nhận diện (lỗi 04/12: RefMod từ 1 ảnh hoạt hình + 6 ảnh
    // chụp thật đội mũ nấm cho ra nhận diện lai theo shot).
    const eligible = refmodEligibleAngles(state.datasheetCheck)
    const excluded = DATASHEET_ANGLES.filter((a) => !eligible.includes(a))
    if (excluded.length > 0) {
      log('warn', `Loại khỏi đầu vào RefMod các góc datasheet hỏng kiểm tra 5.7: ${excluded.join(', ')}`)
    }
    for (const angle of eligible) {
      const rec = (state.datasheet ?? []).find((d) => d.angle === angle)
      if (!rec) throw new Error(`Thiếu datasheet góc ${angle} để dựng RefMod`)
      const up = await uploadImage(
        this.comfyUrl(),
        `${state.projectId}_ds_${angle}.png`,
        fs.readFileSync(this.abs(state, rec.file))
      )
      names.push(up.name)
    }
    // Tên RefMod theo nhân vật (Extract.name = Save.filename_prefix như
    // workflow chuẩn) — không dùng tên cố định để project/nhân vật khác
    // không ghi đè file RefMod trong kho của nhau.
    const name = refmodNameForCharacter({
      characterId: state.characterMatch?.characterId,
      characterName: state.characterMatch?.characterName,
      suggestedName: state.characterMatch?.requirement?.suggestedName,
      paramsCharacter: state.params.character,
      projectId: state.projectId,
    })
    // Ưu tiên workflow mẫu TaoRefModeNhanVat.json của người dùng (thông số Extract
    // anh đã chỉnh sẵn); lỗi thì dựng graph từ /object_info như trước.
    let built: ReturnType<typeof buildRefmodGraph>
    const templateFile = path.join(this.deps.workflowsDir, 'TaoRefModeNhanVat.json')
    if (fs.existsSync(templateFile)) {
      try {
        const template = JSON.parse(fs.readFileSync(templateFile, 'utf8'))
        built = buildRefmodFromTemplate(template, objectInfo, names, name)
      } catch (e) {
        log('warn', `Workflow mẫu RefMod lỗi, dựng graph dự phòng: ${e instanceof Error ? e.message : String(e)}`)
        built = buildRefmodGraph(objectInfo, names, name)
      }
    } else {
      built = buildRefmodGraph(objectInfo, names, name)
    }
    const run = await this.runGpuJobWithHealthRetry(state, built.api)
    const warnings = [...built.warnings]
    if (excluded.length > 0) {
      warnings.push(`RefMod trích từ ${eligible.length}/7 ảnh datasheet (Picture 1 là nhận diện chính); đã loại các góc hỏng kiểm tra 5.7: ${excluded.join(', ')}`)
    }
    // Danh sách RefMod của ComfyUI chỉ cập nhật khi nạp lại workflow/object_info:
    // hỏi lại vài vòng cho tới khi file vừa lưu xuất hiện.
    let options: string[] = []
    let resolved: string | null = null
    const historyFiles0: string[] = []
    for (const out of Object.values(run.entry.outputs ?? {})) {
      for (const v of Object.values(out as Record<string, unknown>)) {
        if (Array.isArray(v)) {
          for (const item of v) {
            const fn = (item as { filename?: string })?.filename
            if (fn) historyFiles0.push(fn)
          }
        }
      }
    }
    for (let attempt = 0; attempt < 6 && !resolved; attempt++) {
      const fresh = await this.getObjectInfoCached(true)
      options = refmodComboOptions(fresh)
      resolved = resolveRefmodFile(options, built.expectedFile, historyFiles0)
      if (!resolved && attempt < 5) await new Promise((r) => setTimeout(r, 3000))
    }
    if (!resolved) {
      throw new Error(
        `Trích RefMod xong nhưng ComfyUI không thấy file nào cho project này trong models/refmods (chờ ${built.expectedFile}). Danh sách server đang thấy: ${options.length ? options.join(', ') : '(trống)'}. Kiểm tra node MiniMaxH3RefModSave có lưu vào models/refmods không.`,
      )
    }
    if (resolved !== built.expectedFile) {
      warnings.push(`File RefMod thật trên server là ${resolved} (khác tên chờ ${built.expectedFile}) — app dùng tên thật này`)
    }
    return { file: resolved, warnings }
  }

  private async stageRefmod(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step6', 'H3 RefMod')
    let cur = this.progress({ ...state, stage: 'refmod' }, 'Step 6 · Tạo lora nhân vật')
    // Step 4 dùng LoRA có sẵn người dùng chọn: không trích mới.
    if (cur.params.existingRefmod) {
      const file = cur.params.existingRefmod
      const objectInfo = await this.getObjectInfoCached(true)
      const warnings = refmodInLoaderCombo(objectInfo, file)
        ? []
        : [`Chưa thấy LoRA "${file}" trong danh sách RefMod của ComfyUI — vẫn gán vào workflow, ComfyUI sẽ báo lỗi rõ nếu file chưa vào models/refmods`]
      const loraName = file.replace(/\.safetensors$/i, '')
      cur = {
        ...cur,
        refmod: { file },
        refmodStep: { mode: 'created', loraName, message: `Đã chọn LoRA có sẵn "${loraName}"` },
        warnings: [...cur.warnings, ...warnings],
        stage: 'render',
      }
      this.emit(cur)
      return cur
    }
    // Step 4 bypass: kịch bản không có người/sinh vật cần nhất quán.
    if (cur.needsCharacter && !cur.needsCharacter.value) {
      cur = {
        ...cur,
        refmodStep: { mode: 'bypass', message: 'Video không sử dụng lora Refmod' },
        stage: 'render',
      }
      this.emit(cur)
      return cur
    }
    // RefMod nạp từ kho nhân vật: dùng luôn, chỉ kiểm tra combo.
    if (cur.characterMatch?.characterId && cur.refmod?.file && cur.refmod.identityScore === undefined) {
      const file = cur.refmod.file
      const objectInfo = await this.getObjectInfoCached(true)
      const warnings = refmodInLoaderCombo(objectInfo, file)
        ? []
        : [`Chưa thấy LoRA "${file}" trong danh sách RefMod của ComfyUI — vẫn gán vào workflow, ComfyUI sẽ báo lỗi rõ nếu file chưa vào models/refmods`]
      const loraName = file.replace(/\.safetensors$/i, '')
      cur = {
        ...cur,
        refmodStep: {
          mode: 'created',
          loraName,
          message: `Dùng LoRA có sẵn của nhân vật ${cur.characterMatch.characterName ?? cur.characterMatch.characterId}`,
        },
        warnings: [...cur.warnings, ...warnings],
        stage: 'render',
      }
      this.emit(cur)
      return cur
    }
    if (cur.refmod?.file && cur.refmod.identityScore !== undefined) {
      if (!cur.refmodStep) {
        const loraName = cur.refmod.file.replace(/\.safetensors$/i, '')
        cur = { ...cur, refmodStep: { mode: 'created', loraName, message: `Đã tạo LoRA "${loraName}"` } }
      }
      return { ...cur, stage: 'render' }
    }
    const objectInfo = await this.getObjectInfoCached()
    const { video } = this.loadGraphs()

    // Step 6 chỉ trích RefMod (~20s như chạy tay): không render clip test,
    // không chấm nhận diện ở bước này — chất lượng nhân vật kiểm ở Step 8.
    this.checkpoint(cur)
    cur = this.progress(cur, 'Dựng RefMod')
    cur = await this.healthGate(cur, 'between_shots')
    const built = await this.buildRefmodOnce(cur)
    cur = {
      ...cur,
      warnings: [...cur.warnings, ...built.warnings],
      refmod: { file: built.file },
    }
    this.emit(cur)
    const loraName = (cur.refmod?.file ?? '').replace(/\.safetensors$/i, '')
    cur = {
      ...cur,
      refmodStep: { mode: 'created', loraName, message: `Đã tạo LoRA "${loraName}"` },
      stage: 'render',
    }
    this.emit(cur)
    return cur
  }

  // -------------------------------------------------------------------------
  // Step 7: sinh ảnh first/last frame bằng H3 Image
  // -------------------------------------------------------------------------
  /**
   * Khe ảnh tham chiếu của một shot, tính thuần từ state (không upload):
   * thứ tự khe khớp đúng thứ tự frameReferenceNames nạp ảnh lúc sinh —
   * chân dung chính diện, toàn thân, sản phẩm/bối cảnh tải lên, liên tục.
   * Shot POV không nạp chân dung: máy là mắt nhân vật.
   * predictContinuity: ở Step 7.0 first frame shot trước chưa sinh,
   * nhưng batch Step 7 sinh theo thứ tự nên khe liên tục dự đoán được.
   */
  private frameSlotInfo(
    cur: ProjectState,
    forShot: Shot,
    predictContinuity: boolean,
  ): KeyframeSlotInfo {
    const pov = isPovShotText(`${forShot.promptH3} ${forShot.composition} ${forShot.camera}`)
    const characterSlots: number[] = []
    const productSlots: number[] = []
    const sceneSlots: number[] = []
    let count = 0
    if (!pov) {
      for (const angle of ['front', 'full_body'] as const) {
        const rec = (cur.datasheet ?? []).find((d) => d.angle === angle)
        if (rec && fs.existsSync(this.abs(cur, rec.file))) {
          count++
          characterSlots.push(count)
        }
      }
    }
    for (const ref of (cur.params.referenceImages ?? []).filter((r) => r.role !== 'character')) {
      if (!fs.existsSync(this.abs(cur, ref.file))) continue
      count++
      if (ref.role === 'product') productSlots.push(count)
      else sceneSlots.push(count)
    }
    if (count === 0) count = 1 // ảnh trống giữ conditioning ở khe 1
    let continuitySlot: number | null = null
    if (forShot.join === 'CONTINUE') {
      const order = cur.shots.map((s) => s.id)
      const prevId = order[order.indexOf(forShot.id) - 1]
      const prevFirst = prevId ? cur.keyframes?.[prevId]?.first : undefined
      const prevReady = prevFirst ? fs.existsSync(this.abs(cur, prevFirst)) : false
      if (prevId && (predictContinuity || prevReady)) continuitySlot = count + 1
    }
    return { pov, characterSlots, productSlots, sceneSlots, continuitySlot }
  }

  /** Nạp ảnh tham chiếu sinh frame lên ComfyUI theo đúng thứ tự khe của frameSlotInfo. */
  private async frameReferenceNames(
    cur: ProjectState,
    forShot: Shot
  ): Promise<{ names: string[]; slots: KeyframeSlotInfo }> {
    const slots = this.frameSlotInfo(cur, forShot, false)
    const names: string[] = []
    if (!slots.pov) {
      for (const angle of ['front', 'full_body'] as const) {
        const rec = (cur.datasheet ?? []).find((d) => d.angle === angle)
        if (!rec || !fs.existsSync(this.abs(cur, rec.file))) continue
        const up = await uploadImage(
          this.comfyUrl(),
          `${cur.projectId}_ref_${rec.angle}.png`,
          fs.readFileSync(this.abs(cur, rec.file))
        )
        names.push(up.name)
      }
    }
    for (const ref of (cur.params.referenceImages ?? []).filter((r) => r.role !== 'character')) {
      const src = this.abs(cur, ref.file)
      if (!fs.existsSync(src)) continue
      const up = await uploadImage(this.comfyUrl(), `${cur.projectId}_ref_${ref.role}_${path.basename(ref.file)}`, fs.readFileSync(src))
      names.push(up.name)
    }
    if (names.length === 0) {
      const blank = await uploadImage(this.comfyUrl(), 'blank-reference.png', makeBlankPng())
      names.push(blank.name)
    }
    if (slots.continuitySlot) {
      const order = cur.shots.map((s) => s.id)
      const prevId = order[order.indexOf(forShot.id) - 1]
      const prevFirst = prevId ? cur.keyframes?.[prevId]?.first : undefined
      if (prevFirst && fs.existsSync(this.abs(cur, prevFirst))) {
        const up = await uploadImage(
          this.comfyUrl(),
          `${cur.projectId}_ref_continuity_${prevId}.png`,
          fs.readFileSync(this.abs(cur, prevFirst))
        )
        names.push(up.name)
      }
    }
    return { names, slots }
  }

  /** Shot nào cần first/last frame sinh ở Step 7: mọi shot có first frame, FL2VA_LOCK thêm last frame. */
  private keyframeKindsForShot(shot: Shot): ('first' | 'last')[] {
    return keyframeKindsForShot(shot)
  }

  /** Phần nội dung prompt dự phòng khi Agent không viết được: suy khung từ hành động + hướng quay của shot (first = trạng thái bắt đầu, last = trạng thái cuối hành động). */
  private deterministicKeyframeBase(shot: Shot, kind: 'first' | 'last'): string {
    const sentence = (t?: string) => {
      const v = (t ?? '').trim()
      return v ? (v.endsWith('.') ? v : `${v}.`) : ''
    }
    const action = (shot.action ?? '').trim()
    const moment = action
      ? kind === 'first'
        ? `Opening moment of the action: ${action}`
        : `End state of the action: ${action}`
      : ''
    return [sentence(moment), sentence(shot.camera), sentence(shot.lens), sentence(shot.lighting), sentence(shot.composition)]
      .filter(Boolean)
      .join(' ')
  }

  /**
   * Ghép prompt cuối cùng gửi tạo ảnh: phần nội dung (Agent viết thẳng
   * tiếng Anh ở Step 7.0, hoặc bản dự phòng suy từ hành động) + câu vận
   * hành của app (gọi khe nhân vật/POV/sản phẩm/bối cảnh/liên tục, đuôi
   * chất lượng). Không dịch lại bằng Agent — dịch là đốt token lần hai.
   * Prompt trả về là nguyên văn lưu ở keyframes và gửi ComfyUI.
   */
  private async composeKeyframePrompt(
    cur: ProjectState,
    shot: Shot,
    kind: 'first' | 'last',
    baseText: string,
    slots: KeyframeSlotInfo,
  ): Promise<string> {
    const brief = cur.needsCharacter?.value ? (cur.characterBrief ?? null) : null
    const parts: string[] = []
    if (brief && !slots.pov && slots.characterSlots.length > 0) {
      parts.push('Photograph featuring the character from Picture 1, clearly visible in the scene.')
    }
    if (slots.pov) {
      parts.push("First-person POV photograph: the camera is the character's own eyes, only hands may enter the frame, no face or full person visible.")
    }
    const base = baseText.trim()
    parts.push(base.endsWith('.') ? base : `${base}.`)
    for (const slot of slots.productSlots) {
      parts.push(
        `The product is the product from Picture ${slot}, identical shape and label, label text unchanged, standing naturally in the scene at correct scale and perspective, lit by the same light with matching shadows and reflections, fully integrated into the photograph, never pasted or floating.`,
      )
    }
    for (const slot of slots.sceneSlots) {
      parts.push(`Setting reference from Picture ${slot}.`)
    }
    if (slots.continuitySlot) {
      parts.push(
        `Continuity reference from Picture ${slots.continuitySlot}: the previous shot's opening frame. Keep the same setting, lighting and character placement continuity; the pose and action are the new moment described above, not a copy of Picture ${slots.continuitySlot}.`
      )
    }
    parts.push('Photorealistic, hyper-realistic, 8k resolution.')
    parts.push('Clean photograph with no text, no captions, no overlay lettering anywhere in the image.')
    return parts.join(' ')
  }

  /**
   * 7.0: Agent viết prompt tạo ảnh first/last frame cho MỌI shot trong
   * một lượt gọi batch (kèm khe tham chiếu từng shot; khung suy từ hành
   * động + hướng quay của shot, viết thẳng tiếng Anh); app gắn câu vận
   * hành, lưu nguyên văn prompt cuối vào keyframes để người dùng sửa
   * trước khi sinh ảnh. Agent lỗi/thiếu shot nào thì shot đó dùng bản
   * dự phòng suy từ hành động, ghi nhật ký, không chặn.
   */
  private async stageKeyframePrompts(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step7.0', this.agentToolLabel('step7-keyframe-prompts'))
    let cur: ProjectState = { ...state, stage: 'keyframes' }
    cur = this.progress(cur, 'Step 7.0 · Prompt first frame')
    const needs: { shot: Shot; kind: 'first' | 'last' }[] = []
    for (const shot of cur.shots) {
      for (const kind of this.keyframeKindsForShot(shot)) {
        const kf = cur.keyframes?.[shot.id]
        const frameFile = kf?.[kind]
        const frameExists = !!frameFile && fs.existsSync(this.abs(cur, frameFile))
        const stored = kf?.[kind === 'first' ? 'firstPrompt' : 'lastPrompt']
        if (!frameExists && !stored) needs.push({ shot, kind })
      }
    }
    if (needs.length === 0) {
      cur = this.accumulateUsage(cur)
      return cur
    }
    const neededShots = [...new Map(needs.map((n) => [n.shot.id, n.shot])).values()]
    const slotsByShot: Record<string, KeyframeSlotInfo> = {}
    for (const shot of neededShots) slotsByShot[shot.id] = this.frameSlotInfo(cur, shot, true)
    const brief = cur.needsCharacter?.value ? (cur.characterBrief ?? null) : null
    let agentOut: Record<string, { first: string; last?: string }> | null = null
    if (cur.script) {
      try {
        agentOut = await this.deps.agent.writeKeyframePrompts(neededShots, cur.script, cur.params, brief, slotsByShot)
      } catch (e) {
        log('warn', `[keyframe-prompt-fallback] Agent viết prompt Step 7.0 lỗi (${e instanceof Error ? e.message : String(e)}) — dùng bản dự phòng ghép từ hướng quay cho mọi shot`)
      }
    }
    for (const { shot, kind } of needs) {
      let base = agentOut?.[shot.id]?.[kind]?.trim()
      if (!base) {
        if (agentOut) {
          log('warn', `[keyframe-prompt-fallback] Agent thiếu prompt ${kind} frame cho shot ${shot.id} — dùng bản dự phòng ghép từ hướng quay`)
        }
        base = this.deterministicKeyframeBase(shot, kind)
      }
      const framePrompt = await this.composeKeyframePrompt(cur, shot, kind, base, slotsByShot[shot.id])
      const keyframes = { ...(cur.keyframes ?? {}) }
      keyframes[shot.id] = { ...keyframes[shot.id], [kind === 'first' ? 'firstPrompt' : 'lastPrompt']: framePrompt }
      cur = { ...cur, keyframes }
      this.emit(cur)
    }
    cur = this.accumulateUsage(cur)
    return cur
  }

  private async generateKeyframe(
    state: ProjectState,
    shot: Shot,
    kind: 'first' | 'last'
  ): Promise<ProjectState> {
    let cur = state
    if (cur.keyframes?.[shot.id]?.[kind] && fs.existsSync(this.abs(cur, cur.keyframes[shot.id][kind]!))) return cur
    // Prompt đã lưu ở Step 7.0 là nguyên văn gửi đi. Thiếu prompt (frame
    // bị xóa tay) thì ghép bản dự phòng từ hướng quay và ghi nhật ký.
    const stored = cur.keyframes?.[shot.id]?.[kind === 'first' ? 'firstPrompt' : 'lastPrompt']
    const { names: refNames, slots } = await this.frameReferenceNames(cur, shot)
    let framePrompt = stored
    if (!framePrompt) {
      log('warn', `[keyframe-prompt-fallback] Shot ${shot.id} ${kind} frame chưa có prompt Step 7.0 — ghép bản dự phòng từ hướng quay`)
      framePrompt = await this.composeKeyframePrompt(cur, shot, kind, this.deterministicKeyframeBase(shot, kind), slots)
    }
    {
      const keyframes = { ...(cur.keyframes ?? {}) }
      keyframes[shot.id] = {
        ...keyframes[shot.id],
        [kind === 'first' ? 'firstPrompt' : 'lastPrompt']: framePrompt,
      }
      cur = { ...cur, keyframes }
      this.emit(cur)
    }
    cur = this.progress(cur, `Sinh ảnh ${kind === 'first' ? 'first' : 'last'} frame ${shot.id}`)
    cur = await this.healthGate(cur, 'between_shots')
    let best: { buffer: Buffer; score: number; pass: boolean } | null = null
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { buffer, busySec } = await this.generateImage(cur, {
          prompt: framePrompt,
          aspectRatio: cur.params.aspectRatio,
          megapixels: 16,
          seed: randomSeed(),
          referenceFiles: refNames,
          filenamePrefix: `video_factory/${cur.projectId}/kf_${shot.id}_${kind}`,
          logTag: `step7 ${shot.id} ${kind}`,
        })
        cur = { ...cur, gpuBusySecThisSession: cur.gpuBusySecThisSession + busySec }
        best = { buffer, score: 0, pass: true }
        break
      } catch (e) {
        if (e instanceof HealthInterruptError) {
          cur = await this.healthGate(cur, 'between_shots')
          attempt--
          continue
        }
        if (e instanceof PromptCancelledError || this.stopRequested) throw new HaltError('stopped')
        log('warn', `Keyframe ${shot.id} ${kind} lỗi: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (!best) throw new Error(`Không sinh được ảnh ${kind} frame cho shot ${shot.id}`)
    const file = this.dir(cur, 'keyframes', `${shot.id}_${kind}.png`)
    fs.writeFileSync(file, best.buffer)
    const keyframes = { ...(cur.keyframes ?? {}) }
    keyframes[shot.id] = {
      ...keyframes[shot.id],
      [kind]: this.rel(cur, file),
      score: best.score,
      [kind === 'first' ? 'firstPrompt' : 'lastPrompt']: framePrompt,
    }
    if (!best.pass) {
      cur = { ...cur, warnings: [...cur.warnings, `Ảnh ${kind} frame ${shot.id} chưa đạt QC (điểm ${best.score}/10)`] }
    }
    cur = { ...cur, keyframes }
    this.emit(cur)
    return cur
  }

  /**
   * Step 7: sinh first frame cho MỌI shot (+ last frame FL2VA_LOCK),
   * xong hết trước khi Step 8 render. Liên tục giữa shot lấy từ tham
   * chiếu nhân vật + first frame shot trước (shot CONTINUE), không cắt
   * frame từ take.
   */
  private async stageKeyframes(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step7', this.imageToolLabel())
    let cur: ProjectState = { ...state, stage: 'keyframes' }
    const hasUploads = (cur.params.referenceImages ?? []).length > 0
    cur = this.progress(
      cur,
      cur.needsCharacter?.value
        ? 'Tạo first frame từ chân dung chính diện (Picture 1)'
        : hasUploads
          ? 'Dùng ảnh tải lên làm tham chiếu tạo first frame đúng kịch bản'
          : 'Tự tạo first frame',
    )
    this.emit(cur)
    for (const shot of cur.shots) {
      this.checkpoint(cur)
      const kinds = this.keyframeKindsForShot(shot)
      for (const kind of kinds) {
        const key = `step7.${shot.id}.${kind}`
        const existingKf = cur.keyframes?.[shot.id]?.[kind]
        if (existingKf && fs.existsSync(this.abs(cur, existingKf))) {
          cur = this.beginStep(cur, key, this.imageToolLabel())
          cur = this.endStep(cur, key)
          continue
        }
        cur = this.beginStep(cur, key, this.imageToolLabel())
        cur = this.progress(cur, `Step 7 · ${shot.id} ${kind} frame`)
        try {
          cur = await this.generateKeyframe(cur, shot, kind)
          cur = this.endStep(cur, key)
        } catch (e) {
          if (e instanceof HaltError) throw e
          const message = e instanceof Error ? e.message : String(e)
          cur = this.endStep(cur, key, message)
          throw e
        }
      }
    }
    cur = { ...cur, stage: 'keyframes' }
    this.emit(cur)
    return cur
  }

  // -------------------------------------------------------------------------
  // Giai đoạn 5: render từng shot theo batch, chọn take tự động
  // -------------------------------------------------------------------------
  private async renderShot(state: ProjectState, shot: Shot): Promise<ProjectState> {
    let cur = state
    const objectInfo = await this.getObjectInfoCached()
    const { video } = this.loadGraphs()
    const front = (cur.datasheet ?? []).find((d) => d.angle === 'front')

    // Step 8 là vòng render thuần: mọi shot dùng first frame đã sinh ở
    // Step 7. Không cắt frame từ take trước nữa (quy tắc chốt 04/12/2026).
    const kfFirst = cur.keyframes?.[shot.id]?.first
    if (!kfFirst) {
      throw new Error(`Shot ${shot.id} thiếu first frame — chạy lại Step 7 trước khi render`)
    }
    const firstFrameFile = this.abs(cur, kfFirst)
    if (shot.join === 'NEW_ANGLE') {
      cur = this.progress(
        cur,
        cur.refmodStep?.mode === 'created'
          ? `Step 8 · áp LoRA "${cur.refmodStep.loraName}" cho cảnh mới ${shot.id}`
          : `Step 8 · video không sử dụng lora Refmod (${shot.id})`
      )
    }
    if (!fs.existsSync(firstFrameFile)) {
      throw new Error(`Shot ${shot.id}: không thấy file first frame trên đĩa (${firstFrameFile}) — chạy lại Step 7 cho shot này`)
    }
    const firstUp = await uploadImage(this.comfyUrl(), `${cur.projectId}_${shot.id}_first.png`, fs.readFileSync(firstFrameFile))
    let lastUpName: string | undefined
    let lastFrameFile: string | undefined
    if (shot.join === 'FL2VA_LOCK') {
      const kfLast = cur.keyframes?.[shot.id]?.last
      if (!kfLast) throw new Error(`Shot ${shot.id} thiếu keyframe cuối`)
      lastFrameFile = this.abs(cur, kfLast)
      const up = await uploadImage(this.comfyUrl(), `${cur.projectId}_${shot.id}_last.png`, fs.readFileSync(lastFrameFile))
      lastUpName = up.name
    }
    let voiceUpName: string | undefined
    const voicePath = this.deps.settings().voiceSamplePath?.trim()
    if (voicePath && shot.dialogue && fs.existsSync(voicePath)) {
      const up = await uploadImage(this.comfyUrl(), `${cur.projectId}_voice${path.extname(voicePath)}`, fs.readFileSync(voicePath))
      voiceUpName = up.name
    }

    const st = { ...cur.shotStates[shot.id] }
    st.status = 'running'
    cur = { ...cur, shotStates: { ...cur.shotStates, [shot.id]: st } }
    this.emit(cur)

    // Prompt video là nội dung sáng tạo của Agent: thiếu prompt thì dừng rõ ràng,
    // app không tự dựng prompt thay Agent.
    const initialPrompt = st.revisedPrompt ?? shot.promptH3
    if (!initialPrompt) throw new Error(`Shot ${shot.id} chưa có prompt H3 của Agent — dừng để Agent viết lại ở Step 2`)
    let promptH3: string = initialPrompt
    let workingShot = shot
    const allReasons: string[] = []
    let selected: TakeRecord | null = null

    const runTake = async (takeNo: number): Promise<TakeRecord | null> => {
      // Luôn check tình trạng hệ thống trước mỗi step dùng GPU.
      cur = await this.healthGate(cur, 'between_shots')
      const seed = randomSeed()
      const prepared = this.prepareVideo(objectInfo, {
        promptH3,
        firstFrameName: firstUp.name,
        lastFrameName: lastUpName,
        // Shot POV không áp RefMod: identity tokens chỉ kéo mặt/người vào
        // khung tay-không; workflow tự gỡ Loader + Apply khi không có file.
        refmodFile: !isPovShotText(`${workingShot.promptH3} ${workingShot.composition} ${workingShot.camera}`) && cur.refmodStep?.mode === 'created' ? cur.refmod?.file : undefined,
        framesUsed: shot.framesUsed,
        seed,
        aspectRatio: cur.params.aspectRatio,
        filenamePrefix: `video_factory/${cur.projectId}/${shot.id}_take${takeNo}`,
        stage2Upscale: this.deps.settings().stage2Upscale,
        voiceSampleName: voiceUpName,
      })
      const { entry, busySec, maxTempC } = await this.runGpuJob(prepared.conversion.api)
      cur = { ...cur, gpuBusySecThisSession: cur.gpuBusySecThisSession + busySec }
      let files = prepared.faceFixedExecId ? collectOutputFiles(entry, prepared.faceFixedExecId) : []
      let usedFallback = false
      if (files.length === 0 && prepared.originalExecId) {
        files = collectOutputFiles(entry, prepared.originalExecId)
        usedFallback = files.length > 0
      }
      if (files.length === 0) throw new Error(`Shot ${shot.id} take ${takeNo}: ComfyUI không trả file video`)
      const takeFile = this.dir(cur, 'takes', shot.id, `take-${takeNo}.mp4`)
      fs.writeFileSync(takeFile, await downloadFile(this.comfyUrl(), files[0]))
      const record: TakeRecord = {
        id: `take-${shot.id}-${takeNo}`,
        seed,
        score: 0,
        file: this.rel(cur, takeFile),
        promptH3,
        firstFrameFile: this.rel(cur, firstFrameFile),
        lastFrameFile: lastFrameFile ? this.rel(cur, lastFrameFile) : undefined,
        genFrames: prepared.genFrames,
        renderSec: Math.round(busySec),
        maxTempC,
        note: usedFallback ? 'Dùng bản ORIGINAL vì thiếu bản FACE-FIXED' : undefined,
      }
      fs.writeFileSync(`${takeFile}.json`, JSON.stringify(record, null, 2), 'utf8')
      const curSt = { ...cur.shotStates[shot.id] }
      curSt.takes = [...curSt.takes, record]
      curSt.renderSecTotal = (curSt.renderSecTotal ?? 0) + Math.round(busySec)
      cur = { ...cur, shotStates: { ...cur.shotStates, [shot.id]: curSt } }
      this.emit(cur)
      return record
    }

    let takeNo = (st.takes.length ?? 0)
    // Mỗi shot render đúng 1 take.
    for (let i = 0; i < 3 && !selected; i++) {
      this.checkpoint(cur)
      takeNo++
      cur = this.progress(cur, `Render ${shot.id} take ${takeNo}`)
      try {
        selected = await runTake(takeNo)
      } catch (e) {
        if (e instanceof HealthInterruptError) {
          cur = await this.healthGate(cur, 'between_shots')
          takeNo--
          i--
          continue
        }
        if (e instanceof PromptCancelledError || this.stopRequested) throw new HaltError('stopped')
        const msg = e instanceof Error ? e.message : String(e)
        log('warn', `Shot ${shot.id} take ${takeNo} lỗi: ${msg}`)
        const isConnect =
          isComfyOfflineError(e) || /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|network|socket/i.test(msg)
        if (isConnect) {
          this.connectErrors++
          if (this.connectErrors >= 3) {
            cur = { ...cur, runStatus: 'error', pauseReason: 'ComfyUI mất kết nối liên tiếp — kiểm tra ComfyUI rồi bấm Chạy tiếp' }
            this.emit(cur)
            throw new HaltError('stopped')
          }
        } else {
          // Lỗi thực thi thật từ ComfyUI: dừng ngay và hiện nguyên văn lỗi,
          // không thử lại cùng graph rồi báo nhầm thành mất kết nối.
          cur = { ...cur, runStatus: 'error', pauseReason: `ComfyUI báo lỗi khi render ${shot.id}: ${msg}` }
          this.emit(cur)
          throw new HaltError('stopped')
        }
      }
    }
    const finalSt = { ...cur.shotStates[shot.id] }
    const best = selected ?? finalSt.takes[finalSt.takes.length - 1]
    if (best?.file) {
      // Step final (chuẩn bị ghép): frame đầu của shot luôn là ảnh tham chiếu nên bỏ frame đầu;
      // CONTINUE đối chiếu last frame của shot trước để bỏ frame trùng.
      if (shot.join === 'CONTINUE') {
        const order = cur.batches.flatMap((b) => b.shotIds)
        const prevId = order[order.indexOf(shot.id) - 1]
        const prevState = cur.shotStates[prevId]
        const prevTake = prevState?.takes.find((t) => t.id === prevState.selectedTakeId)
        const prevShot = cur.shots.find((s) => s.id === prevId)
        if (prevTake?.file && prevShot) {
          const prevStart = prevState?.stitchStartFrame ?? 1
          const measured = await measureJoinOverlap(
            this.bins,
            { video: this.abs(cur, prevTake.file), framesUsed: prevStart + prevShot.framesUsed },
            { video: this.abs(cur, best.file) }
          )
          finalSt.stitchStartFrame = Math.max(1, measured?.overlap ?? 3)
          if (!measured) {
            cur = { ...cur, warnings: [...cur.warnings, `Khớp nối ${prevId}->${shot.id}: không đo được tương đồng, dự phòng bỏ 3 frame đầu`] }
          }
        } else {
          finalSt.stitchStartFrame = 1
        }
      } else {
        finalSt.stitchStartFrame = 1
      }
    }
    if (best) {
      finalSt.selectedTakeId = best.id
      finalSt.status = 'done'
    } else {
      finalSt.status = 'failed'
      finalSt.warning = `Shot ${shot.id} không render được take nào`
      cur = { ...cur, warnings: [...cur.warnings, finalSt.warning] }
    }
    cur = { ...cur, shotStates: { ...cur.shotStates, [shot.id]: finalSt } }
    const np = nextPendingShot(cur)
    cur = { ...cur, currentBatchIndex: np ? np.batchIndex : cur.batches.length }
    this.emit(cur)
    return cur
  }

  private async stageRender(state: ProjectState): Promise<ProjectState> {
    // Cổng Step 8: mọi shot phải có first frame từ Step 7. Thiếu thì dừng
    // rõ ràng, không sinh ảnh bù giữa vòng render.
    const missing = shotsMissingFirstFrames(state, (rel) => fs.existsSync(this.abs(state, rel)))
    if (missing.length > 0) {
      throw new Error(
        `Step 8 chưa chạy được: shot ${missing.join(', ')} thiếu first frame — chạy lại Step 7 để tạo đủ first frame cho mọi shot`
      )
    }
    state = this.beginStep(state, 'step8', '10Eros · MiniMax H3')
    let cur: ProjectState = { ...state, stage: 'render' }
    this.emit(cur)
    for (let bi = 0; bi < cur.batches.length; bi++) {
      const batch = cur.batches[bi]
      const pending = batch.shotIds.filter((id) => {
        const st = cur.shotStates[id]
        return !st || (st.status !== 'done' && st.status !== 'warning')
      })
      if (pending.length === 0) continue
      if (bi > 0) {
        cur = this.progress(cur, `Nghỉ giữa batch ${bi}/${cur.batches.length}`)
        cur = await this.healthGate(cur, 'between_batches')
      }
      for (const shotId of batch.shotIds) {
        const st = cur.shotStates[shotId]
        if (st && (st.status === 'done' || st.status === 'warning') && st.selectedTakeId) continue
        this.checkpoint(cur)
        cur = await this.healthGate(cur, 'between_shots')
        const shot = cur.shots.find((s) => s.id === shotId)!
        cur = this.beginStep(cur, `step8.${shotId}`, '10Eros · MiniMax H3')
        cur = markShotRunning(cur, shotId)
        this.emit(cur)
        try {
          cur = await this.renderShot(cur, shot)
          cur = this.endStep(cur, `step8.${shotId}`)
        } catch (e) {
          if (e instanceof HaltError) throw e
          const message = e instanceof Error ? e.message : String(e)
          cur = this.endStep(cur, `step8.${shotId}`, message)
          throw e
        }
      }
    }
    cur = { ...cur, stage: 'stitch' }
    this.emit(cur)
    return cur
  }

  // -------------------------------------------------------------------------
  // Giai đoạn 6: ghép frame-accurate + báo cáo QC
  // -------------------------------------------------------------------------
  private renderQcReportMarkdown(report: QcReport): string {
    const lines = [
      `# Báo cáo QC — ${report.title}`,
      '',
      `- Tạo lúc: ${report.generatedAt}`,
      `- Tổng frame: ${report.totalFrames} (${report.durationSec}s)`,
      `- File master: ${report.masterFile}`,
      report.refmodIdentityScore !== undefined ? `- Điểm nhận diện RefMod: ${report.refmodIdentityScore}/10` : '',
      '',
      '## Shot',
      '',
      '| Shot | Nối | Frame | Điểm | Seed | Khớp thoại | Render |',
      '|---|---|---|---|---|---|---|',
      ...report.shots.map(
        (x) =>
          `| ${x.shotId} | ${x.join} | ${x.framesUsed} | ${x.score ?? '—'} | ${x.seed ?? '—'} | ${x.dialogueMatch !== undefined ? `${Math.round(x.dialogueMatch * 100)}%` : '—'} | ${x.renderSec !== undefined ? `${x.renderSec}s` : '—'} |`,
      ),
      '',
      '## Mối nối',
      '',
      ...report.joins.map(
        (j) => `- ${j.fromShot} → ${j.toShot}: bỏ ${j.overlapDropped} frame trùng${j.similarity !== undefined ? ` · tương đồng ${j.similarity}` : ''}`,
      ),
      '',
      '## Cảnh báo',
      '',
      ...(report.warnings.length > 0 ? report.warnings.map((w) => `- ${w}`) : ['- Không có']),
      '',
    ]
    return lines.filter((l) => l !== '').join('\n') + '\n'
  }

  /** Step 9: kiểm tra và cắt frame trùng — đo overlap từng mối nối, lập kế hoạch ghép. */
  private async stageDedupe(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step9', 'ffmpeg')
    let cur = this.progress({ ...state, stage: 'dedupe' }, 'Step 9 · Kiểm tra và cắt frame trùng')
    if (cur.dedupePlan) return cur
    const order = cur.batches.flatMap((b) => b.shotIds)
    const segments: NonNullable<ProjectState['dedupePlan']>['segments'] = []
    const joins: NonNullable<ProjectState['dedupePlan']>['joins'] = []
    let masterDims = { width: 736, height: 1280 }
    if (cur.params.aspectRatio === '16:9') masterDims = { width: 1280, height: 736 }
    if (cur.params.aspectRatio === '1:1') masterDims = { width: 1024, height: 1024 }

    let prevSeg: { shot: Shot; file: string } | null = null
    for (const shotId of order) {
      this.checkpoint(cur)
      const shot = cur.shots.find((s) => s.id === shotId)!
      const st = cur.shotStates[shotId]
      const take = st?.takes.find((t) => t.id === st.selectedTakeId)
      if (!take?.file) {
        const black = this.dir(cur, 'takes', shotId, 'black.mp4')
        await makeBlackSegment(this.bins, black, shot.framesUsed, masterDims.width, masterDims.height)
        segments.push({ shotId, startFrame: 0, frameCount: shot.framesUsed, hasAudio: false, black: true })
        prevSeg = null
        continue
      }
      const takeFile = this.abs(cur, take.file)
      const probe = await probeVideo(this.bins, takeFile)
      masterDims = { width: probe.width || masterDims.width, height: probe.height || masterDims.height }
      // Bỏ frame đầu (ảnh tham chiếu) ở mọi shot; CONTINUE bỏ thêm frame trùng đã đo.
      let startFrame = st?.stitchStartFrame ?? 1
      const headroom = Math.max(0, probe.frames - shot.framesUsed)
      if (startFrame > headroom) {
        cur = { ...cur, warnings: [...cur.warnings, `Shot ${shot.id}: cần bỏ ${startFrame} frame đầu nhưng take chỉ dư ${headroom} frame — bỏ tối đa ${headroom}`] }
        startFrame = headroom
      }
      if (shot.join === 'CONTINUE' && prevSeg) {
        const measured = await measureJoinOverlap(
          this.bins,
          { video: prevSeg.file, framesUsed: (cur.shotStates[prevSeg.shot.id]?.stitchStartFrame ?? 1) + prevSeg.shot.framesUsed },
          { video: takeFile },
        )
        joins.push({
          fromShot: prevSeg.shot.id,
          toShot: shot.id,
          overlapDropped: startFrame,
          similarity: measured?.similarities[0],
        })
      }
      segments.push({ shotId, startFrame, frameCount: shot.framesUsed, hasAudio: probe.hasAudio })
      prevSeg = { shot, file: takeFile }
    }
    cur = { ...cur, dedupePlan: { segments, joins }, stage: 'dedupe' }
    this.emit(cur)
    return cur
  }

  /** Step 10: nối video theo kế hoạch Step 9 + báo cáo QC. */
  private async stageStitch(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step10', 'ffmpeg')
    let cur = this.progress({ ...state, stage: 'stitch' }, 'Step 10 · Nối video')
    if (!cur.dedupePlan) cur = await this.stageDedupe(cur)
    const plan = cur.dedupePlan!
    const order = cur.batches.flatMap((b) => b.shotIds)
    const segments: StitchSegment[] = plan.segments.map((seg) => {
      if (seg.black) {
        return { video: this.dir(cur, 'takes', seg.shotId, 'black.mp4'), startFrame: seg.startFrame, frameCount: seg.frameCount, hasAudio: false }
      }
      const st = cur.shotStates[seg.shotId]
      const take = st?.takes.find((t) => t.id === st.selectedTakeId)!
      return { video: this.abs(cur, take.file!), startFrame: seg.startFrame, frameCount: seg.frameCount, hasAudio: seg.hasAudio }
    })
    const joins = plan.joins

    const masterFile = this.dir(cur, 'master.mp4')
    const targetFrames = Math.round(cur.params.durationSec * 24)
    const result = await stitchSegments(this.bins, segments, masterFile, {
      keepAudio: cur.params.audioMode === 'thoai',
      targetFrames,
    })
    if (result.totalFrames !== targetFrames) {
      cur = { ...cur, warnings: [...cur.warnings, `Master có ${result.totalFrames} frame, lệch mục tiêu ${targetFrames}`] }
    }
    if (result.paddedFrames > 0) {
      cur = { ...cur, warnings: [...cur.warnings, `Master phải lặp frame cuối ${result.paddedFrames} frame để đủ thời lượng`] }
    }

    const report: QcReport = {
      projectId: cur.projectId,
      generatedAt: new Date().toISOString(),
      title: cur.script?.title ?? cur.idea.text.slice(0, 60),
      durationSec: cur.params.durationSec,
      totalFrames: result.totalFrames,
      masterFile: this.rel(cur, masterFile),
      warnings: cur.warnings,
      shots: order.map((shotId) => {
        const shot = cur.shots.find((s) => s.id === shotId)!
        const st = cur.shotStates[shotId]
        const take = st?.takes.find((t) => t.id === st.selectedTakeId)
        return {
          shotId,
          join: shot.join,
          framesUsed: shot.framesUsed,
          selectedTakeId: st?.selectedTakeId,
          score: take?.score,
          seed: take?.seed,
          dialogueMatch: take?.dialogueMatch,
          renderSec: st?.renderSecTotal,
          warning: st?.warning,
        }
      }),
      datasheet: (cur.datasheet ?? []).map((d) => ({ angle: d.angle, score: d.score, attempts: d.attempts })),
      refmodIdentityScore: cur.refmod?.identityScore,
      joins,
    }
    const reportFile = this.dir(cur, 'qc-report.md')
    fs.writeFileSync(reportFile, this.renderQcReportMarkdown(report))
    fs.writeFileSync(this.dir(cur, 'qc-report.json'), JSON.stringify(report, null, 2))
    cur = {
      ...cur,
      masterFile: this.rel(cur, masterFile),
      qcReport: report,
      stage: 'done',
      runStatus: 'done',
    }
    this.emit(cur)
    return cur
  }

  private agentToolLabel(agentStep = 'agent'): string {
    return agentToolLabelForStep(agentStep, this.deps.settings().agent)
  }

  private imageToolLabel(): string {
    return 'H3 Image'
  }

  /** Cập nhật nhãn tool của task đang chạy khi chuyển sang lượt gọi Agent khác. */
  private setStepTool(state: ProjectState, step: string, tool: string): ProjectState {
    const prev = state.stepTimings?.[step]
    if (!prev || prev.tool === tool) return state
    const next: ProjectState = {
      ...state,
      stepTimings: {
        ...(state.stepTimings ?? {}),
        [step]: { ...prev, tool },
      },
    }
    this.emit(next)
    return next
  }

  private beginStep(state: ProjectState, step: string, tool: string): ProjectState {
    const prev = state.stepTimings?.[step]
    // Step đã hoàn thành: giữ nguyên 100% và thời lượng đã chốt, không đếm lại.
    // Step chưa xong mà Cài đặt model vừa đổi: giữ mốc bắt đầu nhưng cập nhật nhãn.
    if (prev && !prev.error) return prev.finishedAt ? state : this.setStepTool(state, step, tool)
    const next: ProjectState = {
      ...state,
      stepTimings: {
        ...(state.stepTimings ?? {}),
        [step]: { startedAt: new Date().toISOString(), percent: 0, tool },
      },
    }
    this.emit(next)
    return next
  }

  private stepPercent(state: ProjectState, step: string, percent: number): ProjectState {
    const prev = state.stepTimings?.[step]
    if (!prev || prev.finishedAt) return state
    const next: ProjectState = {
      ...state,
      stepTimings: { ...(state.stepTimings ?? {}), [step]: { ...prev, percent } },
    }
    this.emit(next)
    return next
  }

  private endStep(state: ProjectState, step: string, error?: string): ProjectState {
    const prev = state.stepTimings?.[step]
    if (!prev) return state
    const next: ProjectState = {
      ...state,
      stepTimings: {
        ...(state.stepTimings ?? {}),
        [step]: { ...prev, finishedAt: new Date().toISOString(), percent: error ? prev.percent : 100, error },
      },
    }
    this.emit(next)
    return next
  }

  private gate(state: ProjectState, step: string): boolean {
    const ended = this.endStep(state, step)
    if ((ended.mode ?? 'manual') !== 'manual') return false
    if ((ended.approvedSteps ?? []).includes(step)) return false
    const waiting: ProjectState = {
      ...ended,
      runStatus: 'waiting',
      gateStep: step,
      stageProgress: `${step.toUpperCase()} xong · chờ duyệt`,
    }
    this.emit(waiting)
    return true
  }

  /** State hiện hành của runner cho project này (tránh ghi đè bằng bản đĩa cũ). */
  private currentOf(state: ProjectState): ProjectState {
    return this.current?.projectId === state.projectId ? this.current : state
  }

  /** Người dùng sửa shot ở Step 3: lưu vào state, xóa keyframe/take của shot đó (Step 7.0 viết lại prompt). */
  updateShot(state: ProjectState, shotId: string, patch: { promptH3?: string }): ProjectState {
    const cur = this.currentOf(state)
    const shots = cur.shots.map((sh) => (sh.id === shotId ? { ...sh, ...patch } : sh))
    const keyframes = { ...(cur.keyframes ?? {}) }
    delete keyframes[shotId]
    const shotStates = { ...cur.shotStates }
    if (shotStates[shotId]) shotStates[shotId] = { ...shotStates[shotId], status: 'pending', takes: [], selectedTakeId: undefined }
    const next: ProjectState = { ...cur, shots, keyframes, shotStates }
    this.emit(next)
    return next
  }

  /**
   * Người dùng sửa prompt tạo ảnh nhân vật ở Step 4.1/4: lưu bản cuối
   * cùng sẽ gửi — dòng khóa nhận diện sạch được giữ đúng một lần và
   * hiện ngay trong ô sửa sau khi lưu, không mất ngầm, không nhân đôi.
   * Xóa trắng ô sửa thì quay về prompt mặc định theo brief.
   */
  updateFrontPrompt(state: ProjectState, text: string): ProjectState {
    const cur = this.currentOf(state)
    if (!cur.characterBrief) return cur
    const base = text.trim()
      ? text
      : frontIdentityPrompt({ ...cur.characterBrief, frontPrompt: undefined })
    const next: ProjectState = {
      ...cur,
      characterBrief: { ...cur.characterBrief, frontPrompt: ensureCleanIdentityGuard(base) },
    }
    this.emit(next)
    return next
  }

  /** Người dùng sửa prompt first/last frame ở Step 7.0: prompt đã lưu là nguyên văn sẽ gửi; xóa frame của đúng shot đó. */
  updateKeyframePrompt(state: ProjectState, shotId: string, kind: 'first' | 'last', text: string): ProjectState {
    const cur = this.currentOf(state)
    const keyframes = { ...(cur.keyframes ?? {}) }
    keyframes[shotId] = { ...keyframes[shotId], [kind === 'first' ? 'firstPrompt' : 'lastPrompt']: text, [kind]: undefined }
    const next: ProjectState = { ...cur, keyframes }
    this.emit(next)
    return next
  }

  async approveStage(state: ProjectState, expectedStep?: string): Promise<ProjectState> {
    // Chỉ duyệt đúng cổng mà nút bấm thuộc về; đang chạy thì bỏ qua
    // để một cú bấm không duyệt luôn cổng kế tiếp và gọi GPU ngoài ý muốn.
    const cur = this.current?.projectId === state.projectId ? this.current : state
    if (this.runningProjectId === cur.projectId) return cur
    if (cur.runStatus !== 'waiting' || !cur.gateStep) return cur
    if (expectedStep && cur.gateStep !== expectedStep) return cur
    // Step 5: kiểm tra đủ bộ datasheet đạt mới qua được Step 6.
    if (cur.gateStep === 'step5') {
      const checks = cur.datasheetCheck ?? []
      if (checks.length < 7 || checks.some((c) => !c.ok)) return cur
    }
    const approved = new Set(cur.approvedSteps ?? [])
    approved.add(cur.gateStep)
    const next: ProjectState = { ...cur, approvedSteps: [...approved], gateStep: undefined }
    this.emit(next)
    return this.runProject(next)
  }

  async redoStage(state: ProjectState, step: string): Promise<ProjectState> {
    const order = ['step2', 'step3', 'step4', 'step5', 'step6', 'step7', 'step8', 'step9']
    const idx = order.indexOf(step)
    // step4.1 thuộc step4, step7.0 thuộc step7: chạy lại từ bước chính là bỏ duyệt cả bước con
    const baseIdx = (s: string) => order.indexOf(s.split('.')[0] === 'step4' ? 'step4' : s.split('.')[0] === 'step7' ? 'step7' : s)
    const approved = (state.approvedSteps ?? []).filter((s) => baseIdx(s) < idx)
    const timings = { ...(state.stepTimings ?? {}) }
    for (const k of Object.keys(timings)) {
      const base = k.split('.')[0]
      if (order.indexOf(base) >= idx || base === 'step10') delete timings[k]
    }
    let next: ProjectState = { ...state, approvedSteps: approved, gateStep: undefined, stepTimings: timings }
    // Chạy lại = muốn nội dung mới: đổi muối đệm để Agent không trả kết quả cũ.
    this.deps.agent.bumpCacheSalt?.()
    if (idx <= 0) {
      next = {
        ...next,
        script: undefined,
        scriptSummary: undefined,
        characterMatch: undefined,
        shots: [],
        batches: [],
        shotStates: {},
        datasheet: [],
        keyframes: {},
        refmodStep: undefined,
        refmod: undefined,
        needsCharacter: undefined,
        characterBrief: undefined,
        stage: 'script',
      }
    } else if (idx === 1) {
      next = {
        ...next,
        shots: [],
        batches: [],
        shotStates: {},
        datasheet: [],
        keyframes: {},
        refmodStep: undefined,
        refmod: undefined,
        needsCharacter: undefined,
        characterBrief: undefined,
        characterMatch: undefined,
        dedupePlan: undefined,
        masterFile: undefined,
        stage: 'shots',
      }
    } else if (idx === 2) {
      // Chạy lại Step 4: giữ nhân vật đã khớp, tạo lại tài sản cho chính char đó.
      next = {
        ...next,
        datasheet: [],
        datasheetCheck: undefined,
        keyframes: {},
        refmodStep: undefined,
        refmod: undefined,
        dedupePlan: undefined,
        masterFile: undefined,
        characterMatch: next.characterMatch
          ? { ...next.characterMatch, assetsApplied: undefined, usageCounted: undefined, forceRecreate: true }
          : undefined,
        stage: 'front',
      }
    } else if (idx === 3) {
      next = {
        ...next,
        datasheet: (next.datasheet ?? []).filter((d) => d.angle === 'front'),
        datasheetCheck: undefined,
        keyframes: {},
        refmodStep: undefined,
        refmod: undefined,
        dedupePlan: undefined,
        characterMatch: next.characterMatch
          ? { ...next.characterMatch, assetsApplied: undefined, forceRecreate: true }
          : undefined,
        stage: 'datasheet',
      }
    } else if (idx === 4) {
      next = {
        ...next,
        refmodStep: undefined,
        refmod: undefined,
        dedupePlan: undefined,
        characterMatch: next.characterMatch
          ? { ...next.characterMatch, assetsApplied: undefined, forceRecreate: true }
          : undefined,
        stage: 'refmod',
      }
    } else if (idx === 5) {
      next = { ...next, keyframes: {}, dedupePlan: undefined, stage: 'keyframes' }
    } else if (idx === 6) {
      const shotStates: ProjectState['shotStates'] = {}
      for (const s of next.shots) shotStates[s.id] = { shotId: s.id, status: 'pending', takes: [] }
      next = { ...next, shotStates, currentBatchIndex: 0, dedupePlan: undefined, stage: 'render' }
    } else {
      next = { ...next, dedupePlan: undefined, stage: 'dedupe' }
    }
    this.emit(next)
    return this.runProject(next)
  }

  async setMode(state: ProjectState, mode: 'manual' | 'auto'): Promise<ProjectState> {
    const next: ProjectState = { ...state, mode }
    this.emit(next)
    if (mode === 'auto' && next.runStatus === 'waiting') {
      const approved = new Set(next.approvedSteps ?? [])
      if (next.gateStep) approved.add(next.gateStep)
      return this.runProject({ ...next, approvedSteps: [...approved], gateStep: undefined })
    }
    return next
  }

  async runProject(state: ProjectState): Promise<ProjectState> {
    if (this.runningProjectId === state.projectId) return this.current ?? state
    this.runningProjectId = state.projectId
    try {
      return await this.runProjectInner(state)
    } finally {
      this.runningProjectId = null
    }
  }

  private async runProjectInner(state: ProjectState): Promise<ProjectState> {
    this.pauseRequested = false
    this.stopRequested = false
    this.continuousBusySec = 0
    this.connectErrors = 0
    this.bins = resolveFfmpegBins(this.deps.settings().ffmpegPath)
    if (!ffmpegUsable(this.bins) && process.platform === 'win32' && this.deps.userDataDir) {
      this.bins = await downloadFfmpeg(this.deps.userDataDir, (m) => log('info', m))
    }
    let cur: ProjectState = { ...state, runStatus: 'running', pauseReason: undefined, resting: null }
    this.emit(cur)
    try {
      cur = await this.stageScript(cur)
      this.checkpoint(cur)
      if (this.gate(cur, 'step2')) return this.current!
      cur = await this.stageShots(cur)
      this.checkpoint(cur)
      if (this.gate(cur, 'step3')) return this.current!
      if (cur.needsCharacter?.value) {
        // Nhân vật khớp kho: nạp tài sản có sẵn trước; đủ 7 ảnh + RefMod thì
        // bỏ qua Step 4–6, thiếu phần nào tạo tiếp phần đó.
        cur = await this.applyCharacterMatch(cur)
        this.checkpoint(cur)
        if (cur.characterMatch?.assetsApplied !== 'full') {
          cur = await this.stageFrontPrompt(cur)
          this.checkpoint(cur)
          if (this.gate(cur, 'step4.1')) return this.current!
          cur = await this.stageFrontPortrait(cur)
          this.checkpoint(cur)
          if (this.gate(cur, 'step4')) return this.current!
          cur = await this.stageDatasheetAngles(cur)
          this.checkpoint(cur)
          if (this.gate(cur, 'step5')) return this.current!
          cur = await this.stageRefmod(cur)
          this.checkpoint(cur)
          // Tạo xong tài sản: đăng ký vào kho để lần sau tái sử dụng.
          cur = await this.registerCharacterAfterCreation(cur)
          if (this.gate(cur, 'step6')) return this.current!
        }
      }
      cur = await this.stageKeyframePrompts(cur)
      this.checkpoint(cur)
      if (this.gate(cur, 'step7.0')) return this.current!
      cur = await this.stageKeyframes(cur)
      this.checkpoint(cur)
      if (this.gate(cur, 'step7')) return this.current!
      cur = await this.stageRender(cur)
      this.checkpoint(cur)
      if (this.gate(cur, 'step8')) return this.current!
      cur = await this.stageDedupe(cur)
      this.checkpoint(cur)
      if (this.gate(cur, 'step9')) return this.current!
      cur = await this.stageStitch(cur)
      cur = this.endStep(cur, 'step10')
      return cur
    } catch (e) {
      if (e instanceof HaltError) return this.current ?? cur
      if (e instanceof PromptCancelledError) {
        const stopped = stopNow(this.current ?? cur)
        this.emit(stopped)
        return stopped
      }
      const message = e instanceof Error ? e.message : String(e)
      log('error', `Pipeline lỗi: ${message}`)
      let failed: ProjectState = { ...(this.current ?? cur), runStatus: 'error', pauseReason: message }
      const runningStep = Object.entries(failed.stepTimings ?? {}).find(([, t]) => !t.finishedAt)?.[0]
      if (runningStep) failed = this.endStep(failed, runningStep, message)
      this.emit(failed)
      return failed
    }
  }

  async resumeProject(state: ProjectState): Promise<ProjectState> {
    return this.runProject(state)
  }
}

function renderQcMarkdown(report: QcReport, state: ProjectState): string {
  const lines: string[] = []
  lines.push(`# Báo cáo QC — ${report.title}`)
  lines.push('')
  lines.push(`- Project: ${report.projectId}`)
  lines.push(`- Thời lượng: ${report.durationSec}s (${report.totalFrames} frame @24fps)`)
  lines.push(`- Master: ${report.masterFile}`)
  if (report.refmodIdentityScore !== undefined) lines.push(`- Điểm nhận diện RefMod: ${report.refmodIdentityScore}/10`)
  lines.push('')
  lines.push('## Shot')
  lines.push('')
  lines.push('| Shot | Nối | Frame | Take | Điểm | Seed | Khớp thoại | Render (s) |')
  lines.push('|---|---|---|---|---|---|---|---|')
  for (const s of report.shots) {
    lines.push(
      `| ${s.shotId} | ${s.join} | ${s.framesUsed} | ${s.selectedTakeId ?? '-'} | ${s.score ?? '-'} | ${s.seed ?? '-'} | ${s.dialogueMatch !== undefined ? `${Math.round(s.dialogueMatch * 100)}%` : '-'} | ${s.renderSec ?? '-'} |`
    )
  }
  if (report.joins.length > 0) {
    lines.push('')
    lines.push('## Khớp nối CONTINUE')
    lines.push('')
    for (const j of report.joins) {
      lines.push(`- ${j.fromShot} -> ${j.toShot}: bỏ ${j.overlapDropped} frame trùng${j.similarity !== undefined ? ` (tương đồng frame đầu ${j.similarity})` : ''}`)
    }
  }
  if (report.datasheet && report.datasheet.length > 0) {
    lines.push('')
    lines.push('## Datasheet')
    lines.push('')
    for (const d of report.datasheet) lines.push(`- ${d.angle}: ${d.score}/10 (${d.attempts} lần sinh)`)
  }
  lines.push('')
  lines.push('## Cảnh báo')
  lines.push('')
  if (report.warnings.length === 0) lines.push('- Không có cảnh báo.')
  for (const w of report.warnings) lines.push(`- ${w}`)
  lines.push('')
  lines.push('## Kịch bản')
  lines.push('')
  if (state.script) {
    lines.push(`**${state.script.title}** — ${state.script.logline}`)
    lines.push('')
    for (const b of state.script.beats) {
      lines.push(`- **${b.title}**: ${b.action}${b.dialogue ? ` — "${b.dialogue.line}"` : ''}`)
    }
  }
  lines.push('')
  return lines.join('\n')
}
