// Runner tab Test động tác: Agent viết prompt động tác → ghi SQL →
// chạy 10Eros text-to-video từng video một, seed cố định cả batch.
// Dùng chung luật sức khỏe GPU với pipeline chính (decideHealth +
// ngắt job khi chạm ngưỡng nhiệt cứng). Lỗi ghi ở đúng video đó,
// batch vẫn chạy tiếp video sau.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { decideHealth } from '../../src/lib/pipeline/health'
import {
  applyGenderBodyKeywords,
  applyOutfit,
  clampMotionCount,
  clampMotionDuration,
  megapixelsForSize,
  snapSize,
  type MotionSize,
  type MotionTestInput,
  type MotionTestRecord,
  type MotionTestState,
} from '../../src/lib/pipeline/motionTest'
import type { AspectRatio } from '../../src/lib/pipeline/types'
import type { AgentProvider } from './agent/types'
import type { AgentUsageTracker } from './agentUsage'
import { findCharacter } from './characterStore'
import {
  collectOutputFiles,
  downloadFile,
  getObjectInfo,
  interrupt,
  submitPrompt,
  waitForPrompt,
  type HistoryEntry,
  type ObjectInfo,
} from './comfy'
import { resolveFfmpegBins, stitchWithFade } from './ffmpeg'
import { log } from './logger'
import {
  deleteMotionTestRow,
  getMotionTest,
  insertMotionTest,
  listMotionTests,
  motionTestsDir,
  updateMotionTest,
} from './motionTestStore'
import type { VideoAppSettings } from './settings'
import { isApiWorkflow, loadWorkflowJson, prepareVideoApi, prepareVideoGraph } from './workflows'
import type { RawGraph } from './graphExpand'

export interface MotionTestRunnerDeps {
  agent: AgentProvider
  usage?: AgentUsageTracker
  settings: () => VideoAppSettings
  gpu: () => Promise<{ tempC: number; utilPercent: number } | null>
  workflowsDir: string
  onEvent: (state: MotionTestState) => void
  pollMs?: number
  promptPollMs?: number
  sleep?: (ms: number) => Promise<void>
}

class HealthInterruptError extends Error {
  constructor() {
    super('health-interrupt')
  }
}

export class MotionTestRunner {
  private running = false
  private stopRequested = false
  private batchId = ''
  private agentRunning = false
  private agentStartedAt = ''
  private agentWarning = ''
  private resting: MotionTestState['resting'] = null
  private error = ''
  private currentPromptId: string | null = null
  private continuousBusySec = 0
  private sessionBusySec = 0
  private objectInfo: ObjectInfo | null = null
  private videoGraph: RawGraph | null = null

  constructor(private deps: MotionTestRunnerDeps) {}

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

  async state(): Promise<MotionTestState> {
    return {
      items: await listMotionTests(),
      running: this.running,
      batchId: this.batchId,
      agentRunning: this.agentRunning,
      agentStartedAt: this.agentStartedAt,
      agentWarning: this.agentWarning,
      resting: this.resting,
      error: this.error,
    }
  }

  private async emit(): Promise<void> {
    this.deps.onEvent(await this.state())
  }

  /** Bắt đầu một batch test động tác. Ném lỗi rõ ràng khi nhân vật chưa có RefMod. */
  async startBatch(input: MotionTestInput, opts: { freshPrompts?: boolean } = {}): Promise<MotionTestState> {
    if (this.running) throw new Error('Đang có batch test động tác chạy — chờ batch xong hoặc dừng batch trước.')
    const character = findCharacter(input.characterId)
    if (!character) throw new Error('Không tìm thấy nhân vật đã chọn trong kho nhân vật.')
    if (!character.refmod.trim()) {
      throw new Error(
        `Nhân vật "${character.name}" chưa có RefMod. Hãy tạo RefMod cho nhân vật ở pipeline chính (Step 4–6: chân dung → datasheet → RefMod) rồi quay lại tab Test động tác.`,
      )
    }
    const count = clampMotionCount(input.count)
    const durationSec = clampMotionDuration(input.durationSec)
    this.running = true
    this.stopRequested = false
    this.error = ''
    this.agentRunning = true
    this.agentStartedAt = new Date().toISOString()
    this.agentWarning = ''
    await this.emit()
    this.deps.usage?.drain()
    try {
      const agentResult = await this.deps.agent.writeMotionTestPrompts(
        {
          topic: input.topic,
          movement: input.movement,
          cameraAngle: input.cameraAngle,
          cameraMove: input.cameraMove,
          expression: input.expression,
          setting: input.setting,
          aspectRatio: input.aspectRatio,
          durationSec,
          count,
          referenceMedia: input.referenceMedia ?? [],
          youtubeUrls: input.youtubeUrls ?? [],
          useReferenceSource: input.useReferenceSource !== false,
        },
        { fresh: opts.freshPrompts },
      )
      const prompts = agentResult.prompts
      const batchUsage = (this.deps.usage?.drain() ?? []).reduce(
        (acc, u) => ({
          tokenIn: acc.tokenIn + u.promptTokens,
          tokenOut: acc.tokenOut + u.outputTokens,
          tokenThinking: acc.tokenThinking + u.thoughtsTokens,
          tokenCalls: acc.tokenCalls + 1,
        }),
        { tokenIn: 0, tokenOut: 0, tokenThinking: 0, tokenCalls: 0 },
      )
      log('info', `Token batch test động tác: vào ${batchUsage.tokenIn} · ra ${batchUsage.tokenOut} · thinking ${batchUsage.tokenThinking} · ${batchUsage.tokenCalls} lượt gọi`)
      this.agentWarning = agentResult.warning ?? ''
      if (agentResult.warning) log('warn', `Test động tác: ${agentResult.warning}`)
      this.agentRunning = false
      const batchId = `mtb-${Date.now().toString(36)}`
      this.batchId = batchId
      const now = new Date().toISOString()
      const records: MotionTestRecord[] = []
      for (const [i, agentPrompt] of prompts.entries()) {
        const prompt = applyOutfit(applyGenderBodyKeywords(agentPrompt, character.gender), input.outfit ?? '')
        const rec: MotionTestRecord = {
          id: `${batchId}-${i + 1}`,
          batchId,
          createdAt: now,
          characterId: character.id,
          characterName: character.name,
          refmodFile: character.refmod,
          prompt,
          agentPrompt,
          seed: input.seed > 0 ? input.seed : Math.floor(Math.random() * 2_147_483_647),
          aspect: input.aspectRatio,
          durationSec,
          width: snapSize({ width: input.width, height: input.height }).width,
          height: snapSize({ width: input.width, height: input.height }).height,
          topic: input.topic,
          movement: input.movement,
          cameraAngle: input.cameraAngle,
          cameraMove: input.cameraMove,
          expression: input.expression,
          setting: input.setting,
          groundingKind: agentResult.groundingKind,
          grounded: agentResult.grounded,
          groundingWarning: agentResult.warning ?? '',
          referenceNames: (input.referenceMedia ?? []).map((r) => r.name).join(', '),
          videoFile: '',
          status: 'pending',
          error: '',
          parentId: '',
          kind: 'test',
          sourceIds: [],
          ...batchUsage,
          outfit: (input.outfit ?? '').trim(),
          startedAt: '',
          finishedAt: '',
          renderSec: 0,
        }
        await insertMotionTest(rec)
        records.push(rec)
      }
      log('info', `Test động tác: batch ${batchId} gồm ${records.length} video, seed ${input.seed}, nhân vật ${character.name}, nguồn động tác ${agentResult.groundingKind}`)
      await this.emit()
      for (const rec of records) {
        if (this.stopRequested) {
          await updateMotionTest(rec.id, { status: 'error', error: 'Đã dừng batch trước khi chạy video này.' })
          continue
        }
        await this.runOne(rec)
        await this.emit()
      }
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e)
      log('error', `Test động tác lỗi: ${this.error}`)
    } finally {
      this.agentRunning = false
      this.running = false
      this.batchId = ''
      this.resting = null
      await this.emit()
    }
    return this.state()
  }

  /** Chạy lại một video đạt ở độ phân giải cao hơn: đúng prompt + seed, bản ghi mới liên kết bản gốc. */
  async rerunHighRes(id: string, size: MotionSize, promptOverride?: string): Promise<MotionTestState> {
    if (this.running) throw new Error('Đang có batch test động tác chạy — chờ xong rồi chạy lại.')
    const source = await getMotionTest(id)
    if (!source) throw new Error('Không tìm thấy video test để chạy lại.')
    const prompt = promptOverride?.trim() || source.prompt
    const rec: MotionTestRecord = {
      ...source,
      id: `${source.batchId}-hr${Date.now().toString(36)}`,
      createdAt: new Date().toISOString(),
      prompt,
      width: snapSize(size).width,
      height: snapSize(size).height,
      videoFile: '',
      status: 'pending',
      error: '',
      parentId: source.id,
      startedAt: '',
      finishedAt: '',
      renderSec: 0,
    }
    await insertMotionTest(rec)
    this.running = true
    this.stopRequested = false
    this.batchId = rec.batchId
    this.error = ''
    await this.emit()
    try {
      await this.runOne(rec)
    } finally {
      this.running = false
      this.batchId = ''
      this.resting = null
      await this.emit()
    }
    return this.state()
  }

  /** Ghép 2–10 clip thư viện theo thứ tự đã chọn, fade 0,5s tại mọi mối ghép. */
  async stitch(ids: string[]): Promise<MotionTestState> {
    if (this.running) throw new Error('Đang có batch test động tác chạy — chờ xong rồi ghép.')
    const ordered = [...new Set(ids)]
    if (ordered.length < 2 || ordered.length > 10) throw new Error('Chọn từ 2 đến 10 clip để ghép.')
    const sources: MotionTestRecord[] = []
    for (const id of ordered) {
      const rec = await getMotionTest(id)
      if (!rec || rec.status !== 'done' || !rec.videoFile) throw new Error('Có clip chưa hoàn thành trong danh sách ghép.')
      sources.push(rec)
    }
    const batchId = `st-${Date.now().toString(36)}`
    const first = sources[0]
    const rec: MotionTestRecord = {
      ...first,
      id: `${batchId}-1`,
      batchId,
      createdAt: new Date().toISOString(),
      topic: `Ghép ${sources.length} clip`,
      movement: sources.map((r) => r.topic || r.movement).join(' → '),
      prompt: sources.map((r, i) => `${i + 1}. ${r.prompt}`).join('\n'),
      agentPrompt: '',
      videoFile: '',
      status: 'running',
      error: '',
      parentId: '',
      startedAt: new Date().toISOString(),
      finishedAt: '',
      renderSec: 0,
      kind: 'stitched',
      sourceIds: ordered,
    }
    await insertMotionTest(rec)
    await this.emit()
    const t0 = Date.now()
    try {
      const outRel = path.join('stitched', `${rec.id}.mp4`)
      const outFile = path.join(motionTestsDir(), outRel)
      const bins = resolveFfmpegBins(this.deps.settings().ffmpegPath)
      const result = await stitchWithFade(
        bins,
        sources.map((r) => path.join(motionTestsDir(), r.videoFile)),
        outFile,
        { fadeSec: 0.5 }
      )
      await updateMotionTest(rec.id, {
        videoFile: outRel,
        status: 'done',
        durationSec: Math.round(result.durationSec * 100) / 100,
        width: result.width,
        height: result.height,
        finishedAt: new Date().toISOString(),
        renderSec: Math.round(((Date.now() - t0) / 1000) * 10) / 10,
      })
      log('info', `Ghép ${sources.length} clip xong: ${outRel} (${result.durationSec.toFixed(1)}s)`)
    } catch (e) {
      await updateMotionTest(rec.id, {
        status: 'error',
        error: String(e instanceof Error ? e.message : e).slice(0, 400),
        finishedAt: new Date().toISOString(),
        renderSec: Math.round(((Date.now() - t0) / 1000) * 10) / 10,
      })
    }
    await this.emit()
    return this.state()
  }

  async updatePrompt(id: string, prompt: string): Promise<MotionTestState> {
    await updateMotionTest(id, { prompt: prompt.trim() })
    await this.emit()
    return this.state()
  }

  /** Xóa video test: xóa file trên đĩa + xóa dòng SQL. */
  async deleteItem(id: string): Promise<MotionTestState> {
    const rec = await getMotionTest(id)
    if (rec?.videoFile) {
      const file = path.join(motionTestsDir(), rec.videoFile)
      fs.rmSync(file, { force: true })
    }
    await deleteMotionTestRow(id)
    await this.emit()
    return this.state()
  }

  async stop(): Promise<MotionTestState> {
    this.stopRequested = true
    if (this.currentPromptId) await interrupt(this.comfyUrl()).catch(() => undefined)
    await this.emit()
    return this.state()
  }

  // -------------------------------------------------------------------------

  private async healthGate(): Promise<boolean> {
    const rules = this.deps.settings().health
    let restingSince: number | null = null
    for (;;) {
      if (this.stopRequested) return false
      const gpu = await this.deps.gpu().catch(() => null)
      const restingSec = restingSince ? (Date.now() - restingSince) / 1000 : 0
      const decision = decideHealth(
        {
          tempC: gpu ? gpu.tempC : null,
          continuousBusySec: this.continuousBusySec,
          sessionBusySec: this.sessionBusySec,
          phase: 'between_shots',
          restingSec,
        },
        rules,
      )
      if (decision.action === 'run') {
        if (restingSince !== null) this.continuousBusySec = 0
        this.resting = null
        return true
      }
      if (decision.action === 'stop_session') {
        this.resting = null
        return false
      }
      if (restingSince === null) restingSince = Date.now()
      this.resting = { reason: decision.reason, tempC: gpu ? gpu.tempC : null, untilBelowC: decision.untilBelowC }
      await this.emit()
      await this.sleep(this.pollMs)
    }
  }

  private async runGpuJob(apiPrompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>): Promise<{ entry: HistoryEntry; busySec: number }> {
    const rules = this.deps.settings().health
    const started = Date.now()
    const { promptId, nodeErrors } = await submitPrompt(this.comfyUrl(), apiPrompt, randomUUID())
    this.currentPromptId = promptId
    if (Object.keys(nodeErrors).length > 0) log('error', 'Test động tác: submit có node_errors', { promptId, nodeErrors })
    try {
      const entry = await waitForPrompt(this.comfyUrl(), promptId, {
        pollMs: this.promptPollMs,
        sleep: (ms) => this.sleep(ms),
        onPoll: async () => {
          if (this.stopRequested) {
            await interrupt(this.comfyUrl()).catch(() => undefined)
            return 'cancel'
          }
          const gpu = await this.deps.gpu().catch(() => null)
          if (gpu && gpu.tempC >= rules.hardStopC) {
            log('warn', `Test động tác: nhiệt GPU ${gpu.tempC}°C chạm ngưỡng cứng — ngắt job`)
            await interrupt(this.comfyUrl()).catch(() => undefined)
            throw new HealthInterruptError()
          }
          return 'continue'
        },
      })
      const busySec = (Date.now() - started) / 1000
      this.continuousBusySec += busySec
      this.sessionBusySec += busySec
      return { entry, busySec }
    } finally {
      this.currentPromptId = null
    }
  }

  private loadVideoWorkflow(): RawGraph {
    if (!this.videoGraph) {
      const file = this.deps.settings().workflowPath?.trim() || path.join(this.deps.workflowsDir, '10eros-api-v2.json')
      this.videoGraph = loadWorkflowJson(file)
    }
    return this.videoGraph
  }

  private async runOne(rec: MotionTestRecord): Promise<void> {
    const canRun = await this.healthGate()
    if (!canRun) {
      await updateMotionTest(rec.id, {
        status: 'error',
        error: this.stopRequested ? 'Đã dừng batch.' : 'Hết ngân sách GPU của phiên — dừng êm.',
        finishedAt: new Date().toISOString(),
      })
      return
    }
    await updateMotionTest(rec.id, { status: 'running', startedAt: new Date().toISOString(), error: '' })
    await this.emit()
    try {
      if (!this.objectInfo) this.objectInfo = await getObjectInfo(this.comfyUrl())
      const job = {
        promptH3: rec.prompt,
        textToVideo: true,
        refmodFile: rec.refmodFile,
        framesUsed: Math.round(rec.durationSec * 24),
        seed: rec.seed,
        aspectRatio: rec.aspect as AspectRatio,
        filenamePrefix: `motion_tests/${rec.batchId}/${rec.id}`,
        // Test động tác bypass chuỗi FaceFix/stitch (stage 2 tắt): lấy
        // thẳng bản ORIGINAL cho nhanh, kể cả khi chạy lại độ phân giải cao.
        stage2Upscale: false,
        megapixels: megapixelsForSize({ width: rec.width, height: rec.height }),
      }
      const workflow = this.loadVideoWorkflow()
      const prepared = isApiWorkflow(workflow)
        ? prepareVideoApi(workflow, this.objectInfo, job)
        : prepareVideoGraph(workflow, this.objectInfo, job)
      let result: { entry: HistoryEntry; busySec: number } | null = null
      for (let attempt = 0; attempt < 5 && !result; attempt++) {
        try {
          result = await this.runGpuJob(prepared.conversion.api)
        } catch (e) {
          if (e instanceof HealthInterruptError && attempt < 4) {
            if (!(await this.healthGate())) throw new Error('Hết ngân sách GPU của phiên — dừng êm.')
            continue
          }
          throw e
        }
      }
      if (!result) throw new Error('ComfyUI không trả kết quả render.')
      let files = prepared.faceFixedExecId ? collectOutputFiles(result.entry, prepared.faceFixedExecId) : []
      if (files.length === 0 && prepared.originalExecId) files = collectOutputFiles(result.entry, prepared.originalExecId)
      if (files.length === 0) throw new Error('ComfyUI không trả file video cho video test này.')
      const relFile = `${rec.batchId}/${rec.id}.mp4`
      const absFile = path.join(motionTestsDir(), relFile)
      fs.mkdirSync(path.dirname(absFile), { recursive: true })
      fs.writeFileSync(absFile, await downloadFile(this.comfyUrl(), files[0]))
      await updateMotionTest(rec.id, {
        status: 'done',
        videoFile: relFile,
        finishedAt: new Date().toISOString(),
        renderSec: Math.round(result.busySec),
      })
      log('info', `Test động tác: xong ${rec.id} (${Math.round(result.busySec)}s, seed ${rec.seed})`)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      await updateMotionTest(rec.id, { status: 'error', error: message, finishedAt: new Date().toISOString() })
      log('error', `Test động tác: video ${rec.id} lỗi: ${message}`)
    }
  }
}
