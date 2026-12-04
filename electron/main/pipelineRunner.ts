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
  chooseBestTake,
  combinedTakeScore,
  dialogueMatchScore,
  fixTotalFrames,
  QC_PASS_SCORE,
} from '../../src/lib/pipeline/qc'
import {
  markShotRunning,
  nextPendingShot,
  requestPause,
  stopNow,
} from '../../src/lib/pipeline/state'
import { validateShotPlan } from '../../src/lib/pipeline/validate'
import type {
  CharacterBrief,
  DatasheetImage,
  ProjectState,
  QcReport,
  Shot,
  TakeRecord,
} from '../../src/lib/pipeline/types'
import type { AgentProvider } from './agent/types'
import {
  collectOutputFiles,
  downloadFile,
  getObjectInfo,
  interrupt,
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
  extractFramePng,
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
import { translateToEn } from './translate'
import { projectDir, saveProject } from './projectStore'
import { buildRefmodFromTemplate, buildRefmodGraph, refmodComboOptions, refmodInLoaderCombo, resolveRefmodFile } from './refmod'
import type { VideoAppSettings } from './settings'
import {
  DATASHEET_ANGLES,
  datasheetPrompt,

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

  // -------------------------------------------------------------------------
  // Giai đoạn 1: kịch bản -> shot plan -> prompt -> batch
  // -------------------------------------------------------------------------
  private async stageScript(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step2', this.agentToolLabel())
    let cur = state
    if (cur.script) return cur
    cur = this.progress({ ...cur, stage: 'script' }, 'Viết kịch bản')
    const { analysis } = await this.deps.agent.analyzeIdea(cur.idea.text, cur.params)
    this.checkpoint(cur)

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
    this.emit(cur)
    return cur
  }

  private async stageShots(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step3', this.agentToolLabel())
    let cur = state
    const script = cur.script!
    if (cur.shots.length > 0 && cur.batches.length > 0 && cur.needsCharacter) return cur
    cur = this.progress({ ...cur, stage: 'shots' }, 'Phân cảnh')
    this.checkpoint(cur)

    // Chuẩn hóa: Agent có thể trả shot thiếu id (file keyframe thành kf_undefined)
    // hoặc dialogue giữ chỗ "Không có thoại" ở video câm.
    const normalizeShots = (list: Shot[]): Shot[] =>
      list.map((s, i) => ({
        ...s,
        id: s.id && s.id !== 'undefined' ? s.id : `S${i + 1}`,
        dialogue:
          cur.params.audioMode === 'cam' || /không có thoại/i.test(s.dialogue?.line ?? '')
            ? undefined
            : s.dialogue,
      }))
    const buildShots = async (): Promise<Shot[]> => {
      let list = normalizeShots(await this.deps.agent.breakdownShots(script, cur.params))
      list = fixTotalFrames(list, Math.round(cur.params.durationSec * 24))
      return this.deps.agent.writePrompts(list, script, cur.params)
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
    cur = {
      ...cur,
      shots,
      batches,
      shotStates,
      currentBatchIndex: 0,
      stage: 'datasheet',
      warnings: [...cur.warnings, ...issues.map((i) => i.message)],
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
    }
  ): Promise<{ buffer: Buffer; busySec: number }> {
    const objectInfo = await this.getObjectInfoCached()
    const { image } = this.loadGraphs()
    const prepared = prepareImageGraph(image, objectInfo, job)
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
  ): Promise<ProjectState> {
    let cur = state
    cur = await this.healthGate(cur, 'between_shots')
    let best: { buffer: Buffer; score: number; seed: number; pass: boolean } | null = null
    let qcErrored = false
    let attempts = 0
    let lastErr = ''
    for (let attempt = 0; attempt < 3; attempt++) {
      attempts++
      const seed = randomSeed()
      try {
        const { buffer, busySec } = await this.generateImage(cur, {
          // Chân dung chính diện: prompt do Agent viết (Agent hiểu ngữ cảnh).
          // Các góc dataset còn lại: mẫu cố định của app (người/sinh vật riêng).
          prompt:
            angle === 'front' && brief.frontPrompt
              ? brief.frontPrompt
              : datasheetPrompt(brief, angle, this.deps.settings().agent.datasetPrompts),
          aspectRatio: angle === 'full_body' ? cur.params.aspectRatio : '3:4',
          // Datasheet chỉ cần 5MP (Hung chốt 03/12/2026); first frame giữ 16MP vì mặt có thể nhỏ.
          megapixels: 5,
          seed,
          referenceFiles: refs,
          filenamePrefix: `video_factory/${cur.projectId}/datasheet_${angle}`,
        })
        cur = { ...cur, gpuBusySecThisSession: cur.gpuBusySecThisSession + busySec }
        const tmpFile = this.dir(cur, 'datasheet', `${angle}_try${attempt}.png`)
        fs.writeFileSync(tmpFile, buffer)
        if (!best) best = { buffer, score: 0, seed, pass: false }
        // Bypass QC: Agent miễn phí hạn chế upload ảnh — nhận ảnh đầu tiên, không chấm.
        if (this.deps.settings().agent.datasheetCheckBypass !== false) {
          qcErrored = true
          break
        }
        let qc: { score: number; pass: boolean } | null = null
        try {
          const jpeg = await imageJpegBuffer(this.bins, tmpFile, 768)
          qc = await this.deps.agent.scoreDatasheetImage({
            imageBase64: jpeg.toString('base64'),
            mime: 'image/jpeg',
            angle,
            brief,
            expectFullBody: angle === 'full_body',
          })
        } catch (qcErr) {
          qcErrored = true
          log('warn', `QC datasheet ${angle} không chấm được: ${qcErr instanceof Error ? qcErr.message : String(qcErr)}`)
          cur = { ...cur, warnings: [...cur.warnings, `QC góc ${angle} không chấm được (Agent lỗi), app giữ ảnh đã sinh`] }
        }
        if (qc) {
          if (qc.score >= best.score) best = { buffer, score: qc.score, seed, pass: qc.pass }
          if (qc.pass) break
        } else {
          break
        }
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

  /** Chuẩn bị brief + ảnh tham chiếu người dùng tải lên cho datasheet. */
  private async prepareCharacter(state: ProjectState): Promise<ProjectState> {
    let cur = state
    if (!cur.characterBrief) {
      cur = this.progress(cur, 'Thiết kế nhân vật')
      const brief = await this.deps.agent.designCharacter(cur.params, cur.script!)
      cur = { ...cur, characterBrief: brief }
      this.emit(cur)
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
  private async stageFrontPortrait(state: ProjectState): Promise<ProjectState> {
    state = this.beginStep(state, 'step4', this.imageToolLabel())
    let cur = this.progress({ ...state, stage: 'front' }, 'Step 4 · Tạo chân dung nhân vật')
    cur = await this.prepareCharacter(cur)
    const existing = (cur.datasheet ?? []).find((d) => d.angle === 'front')
    if (existing && fs.existsSync(this.abs(cur, existing.file))) return cur
    const blank = await uploadImage(this.comfyUrl(), 'blank-reference.png', makeBlankPng())
    cur = await this.generateDatasheetAngle(cur, 'front', [blank.name], cur.characterBrief!)
    const frontDone = (cur.datasheet ?? []).some(
      (d) => d.angle === 'front' && fs.existsSync(this.abs(cur, d.file)),
    )
    if (!frontDone) throw new Error('Chưa tạo được ảnh chân dung chính diện nhân vật (Picture 1) — dừng trước khi tạo datasheet')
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

  /** 5.7 Kiểm tra bộ datasheet: đủ 7 ảnh, đúng góc chụp; ảnh chưa chấm được thì chấm lại. */
  private async checkDatasheet(state: ProjectState): Promise<ProjectState> {
    let cur = this.beginStep(state, 'step5.7', this.agentToolLabel())
    cur = this.progress(cur, '5.7 Kiểm tra bộ datasheet')
    const checks: NonNullable<ProjectState['datasheetCheck']> = []
    const bypass = this.deps.settings().agent.datasheetCheckBypass !== false
    for (const angle of DATASHEET_ANGLES) {
      const rec = (cur.datasheet ?? []).find((d) => d.angle === angle)
      if (!rec || !fs.existsSync(this.abs(cur, rec.file))) {
        checks.push({ angle, ok: false, score: 0, reason: 'Thiếu ảnh' })
        continue
      }
      if (bypass) {
        checks.push({ angle, ok: true, score: rec.score, reason: 'Bỏ qua kiểm tra QC (bypass)' })
        continue
      }
      if (rec.qcPass !== undefined) {
        checks.push({
          angle,
          ok: rec.qcPass,
          score: rec.score,
          reason: rec.qcPass ? undefined : 'Góc chụp/chất lượng chưa đạt QC',
        })
        continue
      }
      try {
        const jpeg = await imageJpegBuffer(this.bins, this.abs(cur, rec.file), 768)
        const qc = await this.deps.agent.scoreDatasheetImage({
          imageBase64: jpeg.toString('base64'),
          mime: 'image/jpeg',
          angle,
          brief: cur.characterBrief!,
          expectFullBody: angle === 'full_body',
        })
        const datasheet = (cur.datasheet ?? []).map((d) =>
          d.angle === angle ? { ...d, score: qc.score, qcPass: qc.pass } : d,
        )
        cur = { ...cur, datasheet }
        checks.push({ angle, ok: qc.pass, score: qc.score, reason: qc.pass ? undefined : 'Góc chụp/chất lượng chưa đạt QC' })
      } catch (e) {
        log('warn', `Kiểm tra datasheet ${angle} lỗi: ${e instanceof Error ? e.message : String(e)}`)
        checks.push({ angle, ok: false, score: 0, reason: 'Chưa chấm được (Agent lỗi)' })
      }
    }
    cur = { ...cur, datasheetCheck: checks }
    const bad = checks.filter((c) => !c.ok)
    cur = this.endStep(
      cur,
      'step5.7',
      bad.length > 0 ? `Bộ datasheet chưa đủ điều kiện: ${bad.map((c) => c.angle).join(', ')}` : undefined,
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
    for (const angle of DATASHEET_ANGLES) {
      const rec = (state.datasheet ?? []).find((d) => d.angle === angle)
      if (!rec) throw new Error(`Thiếu datasheet góc ${angle} để dựng RefMod`)
      const up = await uploadImage(
        this.comfyUrl(),
        `${state.projectId}_ds_${angle}.png`,
        fs.readFileSync(this.abs(state, rec.file))
      )
      names.push(up.name)
    }
    const name = 'VideoAiFactory_subject1' // tên cố định: project mới ghi đè file cũ, loader luôn nhận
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
  // Step 3/6: sinh ảnh first/last frame bằng H3 Image
  // -------------------------------------------------------------------------
  /** Ảnh tham chiếu dataset cho sinh frame: front + full_body nếu có nhân vật, ngược lại ảnh trống giữ conditioning. Shot POV không nạp chân dung nhân vật: máy là mắt nhân vật, nạp chân dung vào chỉ kéo người vào khung. */
  private async frameReferenceNames(cur: ProjectState, includeCharacter = true): Promise<{ names: string[]; frontJpegB64: string | null; productSlots: number[]; sceneSlots: number[] }> {
    const front = includeCharacter ? (cur.datasheet ?? []).find((d) => d.angle === 'front') : undefined
    const fullBody = includeCharacter ? (cur.datasheet ?? []).find((d) => d.angle === 'full_body') : undefined
    const names: string[] = []
    for (const rec of [front, fullBody].filter(Boolean) as DatasheetImage[]) {
      const up = await uploadImage(
        this.comfyUrl(),
        `${cur.projectId}_ref_${rec.angle}.png`,
        fs.readFileSync(this.abs(cur, rec.file))
      )
      names.push(up.name)
    }
    // Ảnh sản phẩm/bối cảnh người dùng tải lên cũng vào tham chiếu sinh frame.
    const productSlots: number[] = []
    const sceneSlots: number[] = []
    for (const ref of (cur.params.referenceImages ?? []).filter((r) => r.role !== 'character')) {
      const src = this.abs(cur, ref.file)
      if (!fs.existsSync(src)) continue
      const up = await uploadImage(this.comfyUrl(), `${cur.projectId}_ref_${ref.role}_${path.basename(ref.file)}`, fs.readFileSync(src))
      names.push(up.name)
      if (ref.role === 'product') productSlots.push(names.length)
      else sceneSlots.push(names.length)
    }
    if (names.length === 0) {
      const blank = await uploadImage(this.comfyUrl(), 'blank-reference.png', makeBlankPng())
      names.push(blank.name)
    }
    // Chỉ cần JPEG mặt khi chấm điểm keyframe; bypass thì khỏi đụng ffmpeg.
    const frontJpegB64 =
      front && this.deps.settings().agent.keyframeCheckBypass === false
        ? (await imageJpegBuffer(this.bins, this.abs(cur, front.file), 512)).toString('base64')
        : null
    return { names, frontJpegB64, productSlots, sceneSlots }
  }

  /** Sinh một ảnh first/last frame cho shot bằng H3 Image (dùng ở Step 3 và Step 6 cảnh mới). */
  private async generateKeyframe(
    state: ProjectState,
    shot: Shot,
    kind: 'first' | 'last'
  ): Promise<ProjectState> {
    let cur = state
    if (cur.keyframes?.[shot.id]?.[kind] && fs.existsSync(this.abs(cur, cur.keyframes[shot.id][kind]!))) return cur
    const brief = cur.needsCharacter?.value ? (cur.characterBrief ?? null) : null
    // Prompt first/last frame ghép từ mô tả shot của Agent ở Step 3 + thông
    // số quay của shot + câu gọi khe tham chiếu (nhân vật/sản phẩm/POV).
    // Không gọi Agent thêm: mô tả shot đã là nội dung Agent viết.
    const povShot = isPovShotText(`${shot.promptH3} ${shot.firstFrame} ${shot.composition} ${shot.camera}`)
    const { names: refNames, frontJpegB64, productSlots, sceneSlots } = await this.frameReferenceNames(cur, !povShot)
    const frameDesc = ((kind === 'first' ? shot.firstFrame : shot.lastFrame || shot.firstFrame) ?? '').trim()
    const parts: string[] = []
    if (brief && !povShot) parts.push('Photograph featuring the character from Picture 1, clearly visible in the scene.')
    if (povShot) parts.push("First-person POV photograph: the camera is the character's own eyes, only hands may enter the frame, no face or full person visible.")
    parts.push(frameDesc.endsWith('.') ? frameDesc : `${frameDesc}.`)
    if (shot.camera) parts.push(shot.camera.endsWith('.') ? shot.camera : `${shot.camera}.`)
    if (shot.lens) parts.push(shot.lens.endsWith('.') ? shot.lens : `${shot.lens}.`)
    if (shot.lighting) parts.push(shot.lighting.endsWith('.') ? shot.lighting : `${shot.lighting}.`)
    if (shot.composition) parts.push(shot.composition.endsWith('.') ? shot.composition : `${shot.composition}.`)
    for (const slot of productSlots) {
      parts.push(
        `The product is the product from Picture ${slot}, identical shape and label, label text unchanged, standing naturally in the scene at correct scale and perspective, lit by the same light with matching shadows and reflections, fully integrated into the photograph, never pasted or floating.`,
      )
    }
    for (const slot of sceneSlots) {
      parts.push(`Setting reference from Picture ${slot}.`)
    }
    parts.push('Photorealistic, hyper-realistic, 8k resolution.')
    parts.push('Clean photograph with no text, no captions, no overlay lettering anywhere in the image.')
    // Prompt ảnh phải là tiếng Anh: chữ tiếng Việt + nhãn mục khiến H3 vẽ
    // chữ rác lên ảnh. Dịch qua Agent, lỗi thì giữ nguyên văn.
    const framePrompt = await translateToEn(parts.join(' '), (t) => this.deps.agent.translatePrompt(t))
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
        })
        cur = { ...cur, gpuBusySecThisSession: cur.gpuBusySecThisSession + busySec }
        const tmp = this.dir(cur, 'keyframes', `${shot.id}_${kind}_try${attempt}.png`)
        fs.writeFileSync(tmp, buffer)
        // Bypass chấm điểm first frame (mặc định bật): lấy luôn ảnh đầu tiên.
        if (this.deps.settings().agent.keyframeCheckBypass !== false) {
          best = { buffer, score: 0, pass: true }
          break
        }
        const jpeg = await imageJpegBuffer(this.bins, tmp, 768)
        const qcReqs: string[] = []
        if (!brief) qcReqs.push('Ảnh KHÔNG được có người, mặt người, tay hay bộ phận cơ thể người nào.')
        if (brief && !povShot) qcReqs.push('Nhân vật từ ảnh tham chiếu phải xuất hiện rõ trong ảnh, đúng khuôn mặt và dáng người của ảnh tham chiếu; ảnh không có nhân vật là không đạt.')
        if (povShot) qcReqs.push('Ảnh POV góc nhìn thứ nhất: không thấy mặt hay toàn thân người nào, chỉ tay được phép vào khung.')
        if ((cur.params.referenceImages ?? []).some((r) => r.role === 'product'))
          qcReqs.push(
            'Sản phẩm phải khớp ảnh tham chiếu sản phẩm: đúng hình dáng, đúng nhãn và chữ trên nhãn không biến dạng/không bịa chữ; sản phẩm đứng tự nhiên đúng tỉ lệ, không chồng chéo thô lên vật khác.',
          )
        if (!best) best = { buffer, score: 0, pass: false }
        let qc: { score: number; pass: boolean } | null = null
        try {
          qc = await this.deps.agent.scoreKeyframe({
            imageBase64: jpeg.toString('base64'),
            mime: 'image/jpeg',
            referenceBase64: frontJpegB64 ? [frontJpegB64] : [],
            shotDescription:
              (kind === 'first' ? shot.firstFrame : shot.lastFrame) +
              (qcReqs.length ? ` Yêu cầu bắt buộc: ${qcReqs.join(' ')}` : ''),
          })
        } catch (qcErr) {
          log('warn', `QC keyframe ${shot.id} không chấm được: ${qcErr instanceof Error ? qcErr.message : String(qcErr)}`)
        }
        if (qc) {
          if (qc.score >= best.score) best = { buffer, score: qc.score, pass: qc.pass }
          if (qc.pass) break
        } else {
          break
        }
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
   * Step 3 (phần frame): Agent tạo batch prompt ảnh từ kịch bản, H3 Image sinh
   * first frame shot mở đầu + first/last frame các shot khóa FL2VA.
   * First frame của cảnh mới (NEW_ANGLE) sinh ở Step 6 trong vòng render.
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
    for (const [idx, shot] of cur.shots.entries()) {
      this.checkpoint(cur)
      const kinds: ('first' | 'last')[] =
        shot.join === 'FL2VA_LOCK' ? ['first', 'last'] : idx === 0 && shot.join !== 'CONTINUE' ? ['first'] : []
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
  private async scoreTakeFile(
    state: ProjectState,
    shot: Shot,
    takeFile: string,
    frontJpegB64: string,
    refMime = 'image/jpeg'
  ): Promise<{ score: number; pass: boolean; reasons: string[]; dialogueMatch?: number }> {
    const bypassVision = this.deps.settings().agent.takeCheckBypass !== false
    const probe = await probeVideo(this.bins, takeFile)
    const frames: string[] = []
    for (const frac of [0.1, 0.5, 0.9]) {
      const idx = Math.max(0, Math.min(probe.frames - 1, Math.floor(probe.frames * frac)))
      frames.push((await extractFrameJpeg(this.bins, takeFile, idx, 512)).toString('base64'))
    }
    let vision: { score: number; pass: boolean; reasons: string[] }
    if (bypassVision) {
      vision = { score: 0, pass: true, reasons: ['Bỏ qua chấm điểm take (bypass)'] }
    } else try {
      vision = await this.deps.agent.scoreTake({
        framesBase64: frames,
        mime: 'image/jpeg',
        referenceBase64: [frontJpegB64],
        referenceMime: refMime,
        shot,
        params: state.params,
      })
    } catch (qcErr) {
      log('warn', `QC take ${shot.id} không chấm được: ${qcErr instanceof Error ? qcErr.message : String(qcErr)}`)
      vision = { score: 0, pass: false, reasons: ['QC không chấm được (Agent lỗi)'] }
    }
    let dialogueMatch: number | undefined
    const reasons = [...vision.reasons]
    if (state.params.audioMode === 'thoai' && shot.dialogue) {
      if (!probe.hasAudio) {
        dialogueMatch = 0
        reasons.push('Take không có track tiếng')
      } else {
        const meanDb = await audioMeanVolumeDb(this.bins, takeFile)
        const hasSpeech = meanDb !== null && meanDb > -45
        if (!hasSpeech) {
          dialogueMatch = 0
          reasons.push('Take gần như im lặng, không nghe rõ tiếng nói')
        } else {
          const wav = await extractAudioWav(this.bins, takeFile)
          const { transcript } = await this.deps.agent.transcribeAudio({
            audioBase64: wav.toString('base64'),
            mime: 'audio/wav',
            expectedLine: shot.dialogue.line,
          })
          dialogueMatch = dialogueMatchScore(shot.dialogue.line, transcript)
          if (dialogueMatch < 0.6) reasons.push(`Thoại ASR lệch chữ (khớp ${Math.round(dialogueMatch * 100)}%): "${transcript}"`)
        }
      }
    }
    const score = combinedTakeScore(vision, dialogueMatch)
    const pass = vision.pass && (dialogueMatch === undefined || dialogueMatch >= 0.6)
    return { score, pass, reasons, dialogueMatch }
  }

  private async renderShot(state: ProjectState, shot: Shot): Promise<ProjectState> {
    let cur = state
    const objectInfo = await this.getObjectInfoCached()
    const { video } = this.loadGraphs()
    const front = (cur.datasheet ?? []).find((d) => d.angle === 'front')

    // Step 6 — nối shot:
    // CONTINUE: ffmpeg cắt frame cách frame cuối của shot trước 3 frame làm first frame.
    // Cảnh mới hoàn toàn (NEW_ANGLE): dùng dataset Step 3 gọi H3 Image tạo first frame,
    // rồi quay lại Step 4 (áp LoRA RefMod cho cảnh mới) trước khi render.
    let firstFrameFile: string
    if (shot.join === 'CONTINUE') {
      const order = cur.batches.flatMap((b) => b.shotIds)
      const prevId = order[order.indexOf(shot.id) - 1]
      const prevState = cur.shotStates[prevId]
      const prevTake = prevState?.takes.find((t) => t.id === prevState.selectedTakeId)
      const prevShot = cur.shots.find((s) => s.id === prevId)
      if (!prevTake?.file || !prevShot) throw new Error(`Shot CONTINUE ${shot.id} thiếu take của shot trước`)
      const prevStart = prevState?.stitchStartFrame ?? 1
      cur = this.progress(cur, `Step 6: cắt frame nối cho ${shot.id}`)
      firstFrameFile = this.dir(cur, 'frames', `${shot.id}_first.png`)
      await extractFramePng(
        this.bins,
        this.abs(cur, prevTake.file),
        Math.max(0, prevStart + prevShot.framesUsed - 3),
        firstFrameFile
      )
    } else if (shot.join === 'NEW_ANGLE') {
      cur = this.progress(cur, `Step 6: cảnh mới ${shot.id} — tạo first frame từ dataset`)
      cur = await this.generateKeyframe(cur, shot, 'first')
      cur = this.progress(
        cur,
        cur.refmodStep?.mode === 'created'
          ? `Step 4: áp LoRA "${cur.refmodStep.loraName}" cho cảnh mới ${shot.id}`
          : `Step 4: video không sử dụng lora Refmod (${shot.id})`
      )
      firstFrameFile = this.abs(cur, cur.keyframes![shot.id].first!)
    } else {
      const kf = cur.keyframes?.[shot.id]?.first
      if (!kf) throw new Error(`Shot ${shot.id} thiếu ảnh first frame`)
      firstFrameFile = this.abs(cur, kf)
    }
    // Shot POV chấm theo first frame của chính nó, không theo chân dung:
    // nhân vật không xuất hiện trước máy nên so mặt là chấm oan.
    const povShot = isPovShotText(`${shot.promptH3} ${shot.firstFrame} ${shot.composition} ${shot.camera}`)
    // Ảnh tham chiếu chấm take: thu nhỏ JPEG bằng ffmpeg khi có; không có
    // ffmpeg thì gửi thẳng file gốc, render không bị chặn bởi bước phụ này.
    const refFile = front && !povShot ? this.abs(cur, front.file) : firstFrameFile
    let frontJpegB64 = ''
    let refMime = 'image/jpeg'
    if (this.deps.settings().agent.takeCheckBypass === false) {
      try {
        frontJpegB64 = (await imageJpegBuffer(this.bins, refFile, 512)).toString('base64')
      } catch {
        frontJpegB64 = fs.readFileSync(refFile).toString('base64')
        refMime = refFile.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg'
      }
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
        refmodFile: !isPovShotText(`${workingShot.promptH3} ${workingShot.firstFrame} ${workingShot.composition} ${workingShot.camera}`) && cur.refmodStep?.mode === 'created' ? cur.refmod?.file : undefined,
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
      const scored = await this.scoreTakeFile(cur, workingShot, takeFile, frontJpegB64, refMime)
      allReasons.push(...scored.reasons)
      const record: TakeRecord = {
        id: `take-${shot.id}-${takeNo}`,
        seed,
        score: scored.score,
        file: this.rel(cur, takeFile),
        promptH3,
        firstFrameFile: this.rel(cur, firstFrameFile),
        lastFrameFile: lastFrameFile ? this.rel(cur, lastFrameFile) : undefined,
        genFrames: prepared.genFrames,
        renderSec: Math.round(busySec),
        maxTempC,
        dialogueMatch: scored.dialogueMatch,
        note: usedFallback ? 'Dùng bản ORIGINAL vì thiếu bản FACE-FIXED' : undefined,
      }
      fs.writeFileSync(`${takeFile}.json`, JSON.stringify(record, null, 2), 'utf8')
      const curSt = { ...cur.shotStates[shot.id] }
      curSt.takes = [...curSt.takes, record]
      curSt.renderSecTotal = (curSt.renderSecTotal ?? 0) + Math.round(busySec)
      cur = { ...cur, shotStates: { ...cur.shotStates, [shot.id]: curSt } }
      this.emit(cur)
      return scored.pass ? record : null
    }

    let takeNo = (st.takes.length ?? 0)
    // Vòng 1: tối đa 3 take.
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
        const isConnect = /fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|network|socket/i.test(msg)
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
    // Vòng 2: sửa prompt (+ rút ngắn thoại nếu ASR là nguyên nhân), 2 take nữa.
    if (!selected) {
      const bestSoFar = chooseBestTake(cur.shotStates[shot.id].takes)
      const asrFailed = bestSoFar?.dialogueMatch !== undefined && bestSoFar.dialogueMatch < 0.6
      if (asrFailed && workingShot.dialogue) {
        const shorter = await this.deps.agent.shortenDialogue(workingShot.dialogue.line)
        workingShot = { ...workingShot, dialogue: { ...workingShot.dialogue, line: shorter } }
        cur = {
          ...cur,
          shots: cur.shots.map((s) => (s.id === shot.id ? workingShot : s)),
          warnings: [...cur.warnings, `Shot ${shot.id}: rút ngắn câu thoại thành "${shorter}" sau khi ASR lệch chữ`],
        }
      }
      promptH3 = await this.deps.agent.reviseShotPrompt(workingShot, cur.script!, cur.params, allReasons.slice(-6))
      const curSt = { ...cur.shotStates[shot.id], revisedPrompt: promptH3 }
      cur = { ...cur, shotStates: { ...cur.shotStates, [shot.id]: curSt } }
      this.emit(cur)
      for (let i = 0; i < 2 && !selected; i++) {
        this.checkpoint(cur)
        takeNo++
        cur = this.progress(cur, `Render ${shot.id} take ${takeNo} (prompt đã sửa)`)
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
          log('warn', `Shot ${shot.id} take ${takeNo} lỗi: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }

    const finalSt = { ...cur.shotStates[shot.id] }
    const best = selected ?? chooseBestTake(finalSt.takes)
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
      finalSt.status = selected ? 'done' : 'warning'
      if (!selected) {
        finalSt.warning = `Shot ${shot.id} chưa đạt QC sau mọi vòng take — chọn take điểm cao nhất (${best.score}/10)`
        cur = { ...cur, warnings: [...cur.warnings, finalSt.warning] }
      }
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
        try {
          if (this.deps.settings().agent.takeCheckBypass !== false) throw new Error('bypass')
          const prevLast = await extractFrameJpeg(
            this.bins,
            prevSeg.file,
            (cur.shotStates[prevSeg.shot.id]?.stitchStartFrame ?? 1) + prevSeg.shot.framesUsed - 1,
            384,
          )
          const nextFirst = await extractFrameJpeg(this.bins, takeFile, 0, 384)
          const joinQc = await this.deps.agent.scoreJoin({
            prevLastBase64: prevLast.toString('base64'),
            nextFirstBase64: nextFirst.toString('base64'),
            mime: 'image/jpeg',
          })
          if (joinQc.score < 5) {
            cur = { ...cur, warnings: [...cur.warnings, `Khớp nối ${prevSeg.shot.id}->${shot.id} yếu (điểm ${joinQc.score}/10): ${joinQc.reasons.join('; ')}`] }
          }
        } catch (e) {
          log('warn', `Chấm khớp nối ${shot.id} lỗi: ${e instanceof Error ? e.message : String(e)}`)
        }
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

  private agentToolLabel(): string {
    const a = this.deps.settings().agent
    if (a.providerId === 'meta') return `Meta · ${a.model || 'muse-spark-1.3'}`
    if (a.providerId === 'stub') return 'Agent mẫu'
    return `Gemini · ${a.model || 'gemini-3.8-flash'}`
  }

  private imageToolLabel(): string {
    return 'H3 Image'
  }

  private beginStep(state: ProjectState, step: string, tool: string): ProjectState {
    const prev = state.stepTimings?.[step]
    // Step đã hoàn thành: giữ nguyên 100% và thời lượng đã chốt, không đếm lại.
    if (prev && !prev.error) return state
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
    const approved = (state.approvedSteps ?? []).filter((s) => order.indexOf(s) < idx)
    const timings = { ...(state.stepTimings ?? {}) }
    for (const k of Object.keys(timings)) {
      const base = k.split('.')[0]
      if (order.indexOf(base) >= idx || base === 'step10') delete timings[k]
    }
    let next: ProjectState = { ...state, approvedSteps: approved, gateStep: undefined, stepTimings: timings }
    if (idx <= 0) {
      next = {
        ...next,
        script: undefined,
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
        stage: 'shots',
      }
    } else if (idx === 2) {
      next = { ...next, datasheet: [], datasheetCheck: undefined, keyframes: {}, refmodStep: undefined, refmod: undefined, dedupePlan: undefined, stage: 'front' }
    } else if (idx === 3) {
      next = {
        ...next,
        datasheet: (next.datasheet ?? []).filter((d) => d.angle === 'front'),
        datasheetCheck: undefined,
        keyframes: {},
        refmodStep: undefined,
        refmod: undefined,
        dedupePlan: undefined,
        stage: 'datasheet',
      }
    } else if (idx === 4) {
      next = { ...next, refmodStep: undefined, refmod: undefined, dedupePlan: undefined, stage: 'refmod' }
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
        cur = await this.stageFrontPortrait(cur)
        this.checkpoint(cur)
        if (this.gate(cur, 'step4')) return this.current!
        cur = await this.stageDatasheetAngles(cur)
        this.checkpoint(cur)
        if (this.gate(cur, 'step5')) return this.current!
        cur = await this.stageRefmod(cur)
        this.checkpoint(cur)
        if (this.gate(cur, 'step6')) return this.current!
      }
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
