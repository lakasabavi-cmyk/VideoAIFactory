/**
 * E2E: chạy project thật qua PipelineRunner + StubAgent + mock ComfyUI
 * (sinh file video/ảnh thật bằng ffmpeg) từ duyệt ý tưởng đến master.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { startMockComfy, type MockComfy } from './mockComfy'
import { PipelineRunner } from '../electron/main/pipelineRunner'
import { StubAgent } from '../electron/main/agent/stub'
import { initCharacterStore, findCharacter, registerCharacterAssets, upsertCharacter } from '../electron/main/characterStore'
import { initAgentCache } from '../electron/main/agentCache'
import { initProjectStore, projectDir, saveProject } from '../electron/main/projectStore'
import { resolveFfmpegBins, probeVideo, extractFramePng } from '../electron/main/ffmpeg'
import { DEFAULT_HEALTH_RULES } from '../src/lib/pipeline/types'
import type { ProjectParams, ProjectState } from '../src/lib/pipeline/types'
import type { VideoAppSettings } from '../electron/main/settings'
import { getLogPath, initLogger } from '../electron/main/logger'

const appDir = join(import.meta.dirname, '..')
const bins = resolveFfmpegBins()

interface Harness {
  mock: MockComfy
  runner: PipelineRunner
  agent: StubAgent
  root: string
  states: ProjectState[]
  cleanup: () => Promise<void>
}

async function makeHarness(opts: {
  videoDelayMs?: number
  gpuTemp?: () => number | null
  health?: Partial<VideoAppSettings['health']>
  onEvent?: (s: ProjectState, runner: PipelineRunner) => void
  agent?: StubAgent
}): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'vaf-e2e-'))
  const projectsDir = join(root, 'projects')
  initProjectStore(projectsDir)
  initCharacterStore(join(root, 'userData'))
  initAgentCache(join(root, 'userData', 'agent-cache'))
  const mock = await startMockComfy({ outDir: join(root, 'comfy-out'), videoDelayMs: opts.videoDelayMs ?? 30 })
  const states: ProjectState[] = []
  const settings = (): VideoAppSettings => ({
    comfyUrl: mock.url,
    workflowPath: '',
    imageWorkflowPath: '',
    language: 'vi',
    agent: { providerId: 'stub', apiKey: '', model: '', apiUrl: '' },
    health: { ...DEFAULT_HEALTH_RULES, batchRestMinMinutes: 0.01, ...opts.health },
    genres: [],
    projectsDir,
    ffmpegPath: '',
    voiceSamplePath: '',
    stage2Upscale: true,
    trendSlicePath: '',
    trendSliceLimit: 15,
    browseDirs: { refmod: '', lora: '', datasheet: '' },
  })
  const agent = opts.agent ?? new StubAgent()
  let runner: PipelineRunner
  runner = new PipelineRunner({
    agent,
    settings,
    gpu: async () => {
      const tempC = opts.gpuTemp ? opts.gpuTemp() : 55
      return tempC === null ? null : { tempC, utilPercent: 90, vramUsedMb: 6000, vramTotalMb: 8188 }
    },
    workflowsDir: join(appDir, 'workflows'),
    onEvent: (e) => {
      states.push(JSON.parse(JSON.stringify(e.state)) as ProjectState)
      opts.onEvent?.(e.state, runner)
    },
    pollMs: 40,
    promptPollMs: 20,
  })
  return {
    mock,
    runner,
    agent,
    root,
    states,
    cleanup: async () => {
      await mock.close()
      await rm(root, { recursive: true, force: true })
    },
  }
}

/** Prompt ảnh nguyên văn mock ComfyUI nhận được cho job có filename_prefix chứa marker. */
function sentImagePrompts(mock: MockComfy, marker: string): string[] {
  const out: string[] = []
  for (const sub of mock.submissions) {
    if (sub.kind !== 'image') continue
    const nodes = Object.values(sub.api)
    const hit = nodes.some(
      (n) => typeof n.inputs.filename_prefix === 'string' && n.inputs.filename_prefix.includes(marker),
    )
    if (!hit) continue
    // Workflow ảnh: prompt nằm ở node PrimitiveStringMultiline "PROMPT"
    // (input value); các node upsampler bị mute nên không vào API.
    const promptNode =
      nodes.find((n) => n.class_type === 'PrimitiveStringMultiline' && typeof n.inputs.value === 'string') ??
      nodes.find((n) => typeof n.inputs.prompt === 'string')
    if (promptNode) out.push((promptNode.inputs.value ?? promptNode.inputs.prompt) as string)
  }
  return out
}

function makeState(projectId: string, params: ProjectParams, ideaText: string): ProjectState {
  const now = new Date().toISOString()
  const state: ProjectState = {
    projectId,
    createdAt: now,
    updatedAt: now,
    params,
    idea: { text: ideaText, source: 'user' },
    stage: 'script',
    runStatus: 'running',
    mode: 'auto',
    shots: [],
    batches: [],
    currentBatchIndex: 0,
    shotStates: {},
    gpuBusySecThisSession: 0,
    warnings: [],
  }
  saveProject(state)
  return state
}

const silentParams: ProjectParams = {
  videoKind: 'short',
  durationSec: 16,
  content: 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng',
  genres: ['Nhảy', 'Hài hước'],
  audioMode: 'cam',
  aspectRatio: '9:16',
}

function videoSubsFor(mock: MockComfy, needle: string) {
  return mock.submissions.filter(
    (s) => s.kind === 'video' && JSON.stringify(s.api).includes(needle)
  )
}

test('e2e: project Short 16s câm chạy đầu-cuối đến master đúng 384 frame', { timeout: 180000 }, async () => {
  const h = await makeHarness({})
  try {
    const state = makeState('prj-silent', silentParams, 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng')
    const final = await h.runner.runProject(state)
    assert.equal(final.runStatus, 'done', `warnings: ${final.warnings.join(' | ')}`)
    assert.ok(final.masterFile, 'có master')
    const masterPath = join(projectDir('prj-silent'), final.masterFile!)
    const probe = await probeVideo(bins, masterPath)
    assert.equal(probe.frames, 384, 'master đúng 16s*24 frame')
    assert.equal(probe.hasAudio, false, 'bản câm không có audio')

    // datasheet 7 ảnh + refmod
    assert.equal(final.datasheet?.length, 7)
    assert.ok(final.datasheetCheck?.every((c) => c.ok), 'kiểm tra datasheet đủ bộ đạt')
    for (const d of final.datasheet!) {
      assert.ok(existsSync(join(projectDir('prj-silent'), d.file)), `datasheet ${d.angle} tồn tại`)
    }
    assert.ok(final.refmod?.file, 'có file RefMod')
    assert.match(final.refmod!.file, /^VideoAiFactory_.+\.safetensors$/, 'tên RefMod theo nhân vật')
    assert.ok(h.mock.refmods.includes(final.refmod!.file))

    // graph Extract nối 7 ảnh
    const extractSub = h.mock.submissions.find((s) => s.kind === 'refmod')
    assert.ok(extractSub, 'đã submit graph Extract')
    const extractNode = Object.values(extractSub.api).find((n) => /extract/i.test(n.class_type))
    assert.equal(extractNode?.inputs.name, final.refmod!.file.replace(/\.safetensors$/, ''), 'Extract.name = tên file RefMod')
    assert.equal(extractNode?.inputs.mode, 'Full Reference', 'widget Extract khớp workflow chuẩn')
    assert.equal(extractNode?.inputs.max_tokens, 5120)
    const saveNode = Object.values(extractSub.api).find((n) => /refmodsave/i.test(n.class_type))
    assert.equal(saveNode?.inputs.filename_prefix, extractNode?.inputs.name, 'Save dùng chung tên nhân vật')
    assert.equal(saveNode?.inputs.subfolder, '')
    const vaeNode = Object.values(extractSub.api).find((n) => n.class_type === 'VAELoader')
    assert.equal(vaeNode?.inputs.vae_name, 'minimax_h3_video_vae_fp16.safetensors', 'VAE chuẩn')
    for (let i = 0; i < 7; i++) assert.ok(extractNode?.inputs[`refs_image.ref_image_${i}`], `ref_image_${i} có link`)
    assert.equal(extractNode?.inputs['refs_image.ref_image_7'], undefined, 'cổng 7 trống')

    // shot S1 (FL2VA_LOCK): prompt, last frame, refmod, seed, độ dài
    const s1 = videoSubsFor(h.mock, 'S1_take1_facefixed')[0]
    assert.ok(s1, 'đã submit S1')
    assert.ok(String(s1.api['140:131'].inputs.prompt).includes('<Subject 1>'))
    // First frame: LoadImage First frame + Facefix frame cùng nhận ảnh first frame S1
    assert.equal(s1.api['239'].inputs.image, 'prj-silent_S1_first.png', 'first frame vào node First frame')
    assert.equal(s1.api['151'].inputs.image, 'prj-silent_S1_first.png', 'first frame vào Facefix frame')
    assert.deepEqual(s1.api['140:131'].inputs.first_frame, ['239', 0], 'ImageToVideo nối first_frame')
    // Last frame: node LoadImage Last frame (184) bỏ bypass nối vào last_frame
    assert.deepEqual(s1.api['140:131'].inputs.last_frame, ['last_frame_img', 0], 'S1 khóa last frame')
    assert.equal(s1.api['last_frame_img'].inputs.image, 'prj-silent_S1_last.png', 'last frame vào node LoadImage')
    // LoRA RefMod vào slot mod_1 của RefModsLoader
    assert.equal(s1.api['140:176'].inputs.mod_1, final.refmod!.file, 'lora vào mod_1')
    const s1Take = final.shotStates['S1'].takes.find((t) => t.id === final.shotStates['S1'].selectedTakeId)
    assert.equal(s1.api['150'].inputs.seed, s1Take?.seed, 'seed trong graph khớp seed ghi ở take')
    const s1Shot = final.shots.find((s) => s.id === 'S1')!
    assert.equal(s1.api['140:133'].inputs.value, (s1Take!.genFrames ?? 0) / 24)
    assert.ok((s1Take!.genFrames ?? 0) >= s1Shot.framesUsed)

    // CONTINUE S2: first frame sinh ở Step 7 (không cắt từ take S1 nữa)
    const s2 = videoSubsFor(h.mock, 'S2_take1_facefixed')[0]
    assert.ok(s2, 'đã submit S2')
    assert.equal(s2.api['151'].inputs.image, 'prj-silent_S2_first.png')
    assert.equal(s2.api['140:131'].inputs.last_frame, undefined, 'S2 không khóa last frame')
    assert.equal(s2.api['184'], undefined, 'S2 không có node last frame (giữ bypass)')
    assert.equal(s2.api['239'].inputs.image, 'prj-silent_S2_first.png', 'first frame S2 vào node First frame')
    assert.equal(s2.api['140:176'].inputs.mod_1, final.refmod!.file, 'lora vào mod_1 ở S2')
    const uploaded = h.mock.uploads.get('prj-silent_S2_first.png')
    assert.ok(uploaded, 'first frame S2 đã upload')
    const s1Start = final.shotStates['S1'].stitchStartFrame ?? 1
    assert.equal(s1Start, 1, 'shot độc lập bỏ frame đầu (ảnh tham chiếu) khi ghép')
    // First frame S2 là ảnh Step 7 sinh (file keyframe), KHÔNG phải frame
    // cắt từ take S1: hash phải khác frame N-3 của take S1.
    const checkPng = join(h.root, 'check-s2-first.png')
    await extractFramePng(bins, join(projectDir('prj-silent'), s1Take!.file!), s1Start + s1Shot.framesUsed - 3, checkPng)
    const takeFrame = await readFile(checkPng)
    const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')
    assert.notEqual(hash(uploaded), hash(takeFrame), 'first frame S2 không còn cắt từ take S1')
    const s2Keyframe = await readFile(join(projectDir('prj-silent'), final.keyframes!['S2'].first!))
    assert.equal(hash(uploaded), hash(s2Keyframe), 'first frame S2 = ảnh keyframe Step 7')

    // báo cáo QC + khớp nối
    const report = JSON.parse(await readFile(join(projectDir('prj-silent'), 'qc-report.json'), 'utf8'))
    assert.equal(report.totalFrames, 384)
    assert.equal(report.joins.length, 2, '2 khớp CONTINUE (S2, S4)')
    assert.equal(report.shots.length, 5)
    for (const s of report.shots) assert.ok(typeof s.seed === 'number', `${s.shotId} có seed trong báo cáo`)
  } finally {
    await h.cleanup()
  }
})

test('e2e: project có thoại giữ audio và khớp lời', { timeout: 180000 }, async () => {
  const h = await makeHarness({})
  try {
    const params: ProjectParams = { ...silentParams, audioMode: 'thoai' }
    const state = makeState('prj-dialogue', params, 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng')
    const final = await h.runner.runProject(state)
    assert.equal(final.runStatus, 'done', `warnings: ${final.warnings.join(' | ')}`)
    const probe = await probeVideo(bins, join(projectDir('prj-dialogue'), final.masterFile!))
    assert.equal(probe.frames, 384)
    assert.equal(probe.hasAudio, true, 'master thoại có audio')
    assert.equal(final.shotStates['S2'].takes.length, 1, 'mỗi shot đúng 1 take')
    assert.equal(final.shotStates['S4'].takes.length, 1, 'mỗi shot đúng 1 take')
  } finally {
    await h.cleanup()
  }
})

test('e2e: tạm dừng sau S1 rồi chạy tiếp không render lại S1', { timeout: 180000 }, async () => {
  let pausedOnce = false
  const h = await makeHarness({
    videoDelayMs: 500,
    onEvent: (s, runner) => {
      if (!pausedOnce && s.shotStates['S1']?.status === 'done') {
        pausedOnce = true
        runner.pause(s)
      }
    },
  })
  try {
    const state = makeState('prj-pause', silentParams, 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng')
    const paused = await h.runner.runProject(state)
    assert.equal(paused.runStatus, 'paused')
    assert.equal(videoSubsFor(h.mock, 'S2_take').length, 0, 'S2 chưa submit khi đang tạm dừng')
    const final = await h.runner.resumeProject(paused)
    assert.equal(final.runStatus, 'done')
    assert.equal(videoSubsFor(h.mock, 'S1_take1_facefixed').length, 1, 'S1 chỉ render 1 lần')
    const probe = await probeVideo(bins, join(projectDir('prj-pause'), final.masterFile!))
    assert.equal(probe.frames, 384)
  } finally {
    await h.cleanup()
  }
})

test('e2e: nhiệt cao kích hoạt nghỉ làm mát rồi chạy tiếp', { timeout: 180000 }, async () => {
  let calls = 0
  const h = await makeHarness({
    gpuTemp: () => {
      calls++
      return calls <= 6 ? 82 : 55
    },
    health: { batchRestMinMinutes: 0.02 },
  })
  try {
    const params: ProjectParams = { ...silentParams, durationSec: 8 }
    const state = makeState('prj-health', params, 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng')
    const final = await h.runner.runProject(state)
    assert.equal(final.runStatus, 'done', `warnings: ${final.warnings.join(' | ')}`)
    assert.ok(
      h.states.some((s) => s.resting != null),
      'đã có trạng thái nghỉ làm mát khi GPU 82°C'
    )
    const probe = await probeVideo(bins, join(projectDir('prj-health'), final.masterFile!))
    assert.equal(probe.frames, 192)
  } finally {
    await h.cleanup()
  }
})

test('e2e: nhiệt 85°C+ ngắt job, shot quay lại render và hoàn thành', { timeout: 180000 }, async () => {
  let mockRef: MockComfy | null = null
  const h = await makeHarness({
    videoDelayMs: 600,
    gpuTemp: () => {
      if (!mockRef) return 55
      // nóng trong lúc S1 đang render, nguội sau khi đã interrupt
      const s1Running = mockRef.submissions.some(
        (s) => s.kind === 'video' && !s.cancelled && JSON.stringify(s.api).includes('S1_take1_facefixed')
      )
      return mockRef.interruptCount === 0 && s1Running ? 90 : 55
    },
    health: { batchRestMinMinutes: 0.02 },
  })
  mockRef = h.mock
  try {
    const params: ProjectParams = { ...silentParams, durationSec: 8 }
    const state = makeState('prj-hardstop', params, 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng')
    const final = await h.runner.runProject(state)
    assert.equal(final.runStatus, 'done', `warnings: ${final.warnings.join(' | ')}`)
    assert.ok(h.mock.interruptCount >= 1, 'đã gọi /interrupt khi quá nhiệt')
    assert.ok(videoSubsFor(h.mock, 'S1_take1_facefixed').length >= 2, 'S1 submit lại sau khi ngắt')
  } finally {
    await h.cleanup()
  }
})


test('e2e manual: dừng chờ duyệt sau từng step, duyệt đạt mới chạy tiếp, chạy lại step 2 sinh shot mới', { timeout: 180000 }, async () => {
  const h = await makeHarness({})
  try {
    const state = { ...makeState('prj-manual', silentParams, 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng'), mode: 'manual' as const }
    const w1 = await h.runner.runProject(state)
    assert.equal(w1.runStatus, 'waiting')
    assert.equal(w1.gateStep, 'step2')
    assert.ok(w1.script, 'step2 có kịch bản')
    assert.equal(w1.shots.length, 0, 'chưa chạy step3')
    assert.equal(w1.stepTimings?.step2?.percent, 100, 'step2 timing 100%')
    assert.ok(w1.stepTimings?.step2?.tool, 'step2 có tên tool')

    const w2 = await h.runner.approveStage(w1)
    assert.equal(w2.runStatus, 'waiting')
    assert.equal(w2.gateStep, 'step3')
    assert.ok(w2.shots.length > 0, 'step3 có shot')
    assert.equal(w2.datasheet?.length ?? 0, 0, 'chưa chạy step4')

    const w2b = await h.runner.redoStage(w2, 'step3')
    assert.equal(w2b.runStatus, 'waiting')
    assert.equal(w2b.gateStep, 'step3')
    assert.ok(w2b.shots.length > 0, 'chạy lại step3 có shot mới')

    const w3a = await h.runner.approveStage(w2b)
    assert.equal(w3a.runStatus, 'waiting', 'manual phải dừng ở cổng 4.1')
    assert.equal(w3a.gateStep, 'step4.1')
    assert.ok(w3a.characterBrief?.frontPrompt, 'step4.1 có prompt nhân vật')
    assert.equal(w3a.datasheet?.length ?? 0, 0, 'step4.1 chưa sinh ảnh')
    // Prompt hiện ở ô sửa 4.1 là bản cuối cùng: dòng khóa nhận diện
    // sạch có mặt đúng một lần ngay trong prompt đã lưu.
    const guard = 'Bare character only: no hats, no props, no accessories.'
    assert.equal(w3a.characterBrief!.frontPrompt!.split(guard).length - 1, 1, 'dòng khóa có đúng một lần')
    // Sửa prompt ở 4.1: bản lưu là bản sẽ gửi (dòng khóa giữ đúng một lần).
    const editedFront = h.runner.updateFrontPrompt(w3a, 'Edited front portrait prompt, warm window light.')
    assert.equal(editedFront.characterBrief!.frontPrompt, `Edited front portrait prompt, warm window light. ${guard}`)
    const w3 = await h.runner.approveStage(editedFront)
    assert.equal(w3.gateStep, 'step4')
    assert.equal(w3.datasheet?.length ?? 0, 1, 'step4 chỉ có chân dung chính diện')
    assert.equal(w3.datasheet?.[0]?.angle, 'front', 'step4 là ảnh front')
    // Hiển thị = gửi thật: bản ghi front lưu nguyên văn prompt đã gửi.
    assert.equal(w3.datasheet?.[0]?.prompt, editedFront.characterBrief!.frontPrompt)
    assert.deepEqual(sentImagePrompts(h.mock, 'datasheet_front'), [editedFront.characterBrief!.frontPrompt])

    const w4 = await h.runner.approveStage(w3)
    assert.equal(w4.gateStep, 'step5')
    assert.equal(w4.datasheet?.length ?? 0, 7, 'step5 đủ bộ datasheet 7 ảnh')
    assert.ok(w4.stepTimings?.['step5.1']?.finishedAt, 'task con 5.1 có thời gian')
    assert.ok(w4.stepTimings?.['step5.6']?.finishedAt, 'task con 5.6 có thời gian')
    // Step 5: mỗi ảnh lưu nguyên văn prompt đã gửi của góc đó.
    for (const d of w4.datasheet ?? []) {
      assert.ok(d.prompt, `góc ${d.angle} có prompt đã lưu`)
      assert.ok(
        sentImagePrompts(h.mock, `datasheet_${d.angle}`).includes(d.prompt!),
        `prompt góc ${d.angle} khớp prompt mock nhận`,
      )
    }

    const w5 = await h.runner.approveStage(w4)
    assert.equal(w5.gateStep, 'step6')
    assert.ok(w5.refmod?.file, 'step6 có file lora refmod')

    const w6a = await h.runner.approveStage(w5)
    assert.equal(w6a.gateStep, 'step7.0')
    // Step 7.0: Agent viết prompt first frame cho mọi shot trong một lượt gọi.
    assert.equal(h.agent.keyframePromptCalls, 1, 'một lượt gọi batch cho mọi shot')
    // Đường keyframe không gọi dịch riêng: Agent viết thẳng tiếng Anh ở
    // 7.0, app chỉ gắn câu gọi khe (không đốt token lần hai).
    assert.equal(h.agent.translateCalls, 0, 'không gọi translatePrompt ở đường keyframe')
    for (const shot of w6a.shots) {
      assert.ok(w6a.keyframes?.[shot.id]?.firstPrompt, `shot ${shot.id} có prompt first frame ở 7.0`)
    }
    // Prompt first frame suy từ hành động của shot (Step 3 không mô tả khung).
    assert.match(w6a.keyframes?.S1?.firstPrompt ?? '', /Opening moment of the action:/)
    assert.ok(
      (w6a.keyframes?.S1?.firstPrompt ?? '').includes(w6a.shots[0].action ?? '—'),
      'prompt S1 chứa hành động của shot S1',
    )
    // Shot CONTINUE (S2) nhận câu liên tục với khe dự đoán của batch Step 7.
    assert.match(w6a.keyframes?.S2?.firstPrompt ?? '', /Continuity reference from Picture \d+/)
    // Sửa prompt ở 7.0: bản đã sửa là nguyên văn gửi tạo ảnh.
    const editedS1 = 'Edited first frame prompt for S1, golden morning light.'
    const w6aEdited = h.runner.updateKeyframePrompt(w6a, 'S1', 'first', editedS1)
    const w6 = await h.runner.approveStage(w6aEdited)
    assert.equal(w6.gateStep, 'step7')
    assert.ok(Object.keys(w6.keyframes ?? {}).length > 0, 'step7 có first frame')
    assert.deepEqual(sentImagePrompts(h.mock, 'kf_S1_first'), [editedS1], 'prompt gửi = prompt đã sửa ở 7.0')
    // Sửa prompt sau khi frame đã sinh: chỉ frame của shot đó bị xóa.
    const w6b = h.runner.updateKeyframePrompt(w6, 'S1', 'first', 'Regenerated S1 prompt after frame existed.')
    assert.equal(w6b.keyframes?.S1?.first, undefined, 'frame S1 bị xóa khi sửa prompt')
    assert.ok(w6b.keyframes?.S2?.first, 'frame S2 giữ nguyên')
    // Duyệt tiếp: Step 7 sinh lại đúng frame S1 bằng prompt mới rồi mới render.
    const w7 = await h.runner.approveStage(w6b)
    assert.ok(w7.keyframes?.S1?.first, 'S1 sinh lại frame theo prompt mới')
    assert.deepEqual(
      sentImagePrompts(h.mock, 'kf_S1_first'),
      [editedS1, 'Regenerated S1 prompt after frame existed.'],
      'lần sinh lại dùng prompt đã sửa',
    )
    assert.equal(w7.gateStep, 'step8')
    assert.ok(Object.values(w7.shotStates).every((x) => x.selectedTakeId), 'step8 mọi shot có take')

    const w8 = await h.runner.approveStage(w7)
    assert.equal(w8.gateStep, 'step9')
    assert.ok(w8.dedupePlan, 'step9 có kế hoạch cắt frame trùng')

    const auto = await h.runner.approveStage(w8)
    assert.equal(auto.runStatus, 'done', `warnings: ${auto.warnings.join(' | ')}`)
    assert.equal(auto.stepTimings?.step10?.percent, 100, 'step10 timing 100%')
    assert.ok(auto.masterFile, 'chuyển auto chạy thẳng đến master')
  } finally {
    await h.cleanup()
  }
})

test('e2e Step 7.0 dự phòng: Agent lỗi viết prompt thì app suy khung từ hành động, nhật ký ghi prompt từng ảnh', { timeout: 180000 }, async () => {
  class FailingKeyframeAgent extends StubAgent {
    override async writeKeyframePrompts(): Promise<never> {
      throw new Error('agent down')
    }
  }
  const h = await makeHarness({ agent: new FailingKeyframeAgent() })
  try {
    initLogger(join(h.root, 'userData'))
    const state = makeState('prj-fallback', silentParams, 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng')
    const done = await h.runner.runProject(state)
    assert.equal(done.runStatus, 'done', `warnings: ${done.warnings.join(' | ')}`)
    for (const shot of done.shots) {
      assert.ok(done.keyframes?.[shot.id]?.firstPrompt, `shot ${shot.id} có prompt dự phòng`)
      assert.ok(done.keyframes?.[shot.id]?.first, `shot ${shot.id} có first frame`)
      // Bản dự phòng suy khung từ hành động + hướng quay, không cần mô tả
      // khung của Step 3 và không lọt chữ "undefined" vào prompt.
      assert.match(done.keyframes![shot.id].firstPrompt!, /Opening moment of the action:/)
      assert.ok(done.keyframes![shot.id].firstPrompt!.includes(shot.action ?? '—'), `prompt dự phòng ${shot.id} chứa hành động`)
      assert.doesNotMatch(done.keyframes![shot.id].firstPrompt!, /undefined/)
      assert.ok(
        sentImagePrompts(h.mock, `kf_${shot.id}_first`).includes(done.keyframes![shot.id].firstPrompt!),
        `prompt dự phòng của ${shot.id} khớp prompt đã gửi`,
      )
    }
    // Shot FL2VA_LOCK (S1 của stub): last frame dự phòng suy từ trạng thái cuối hành động.
    assert.match(done.keyframes?.S1?.lastPrompt ?? '', /End state of the action:/)
    // Đường dự phòng cũng không gọi dịch riêng.
    assert.equal(h.agent.translateCalls, 0, 'dự phòng không gọi translatePrompt')
    const logText = await readFile(getLogPath(), 'utf8')
    assert.match(logText, /\[keyframe-prompt-fallback\]/, 'nhật ký ghi rõ đường dự phòng')
    assert.match(logText, /\[image-prompt\][^\n]*step7 S1 first/, 'nhật ký ghi prompt first frame kèm step+shot')
    assert.match(logText, /\[image-prompt\][^\n]*step4 front/, 'nhật ký ghi prompt chân dung chính diện')
    assert.match(logText, /\[image-prompt\][^\n]*step5 full_body/, 'nhật ký ghi prompt datasheet theo góc')
  } finally {
    await h.cleanup()
  }
})

test('e2e kho nhân vật: char đủ tài sản thì bỏ qua Step 4–6, không trích RefMod', { timeout: 180000 }, async () => {
  const h = await makeHarness({})
  try {
    // Đăng ký sẵn một nhân vật nữ 22–28 đủ 7 ảnh + RefMod vào kho.
    const { writeFile, mkdir } = await import('node:fs/promises')
    const srcDir = join(h.root, 'char-src')
    await mkdir(srcDir, { recursive: true })
    const files: string[] = []
    for (let i = 0; i < 7; i++) {
      const f = join(srcDir, `angle${i}.png`)
      await writeFile(f, `fake-png-${i}`)
      files.push(f)
    }
    upsertCharacter({
      id: 'test-char',
      name: 'Nhân vật kho',
      gender: 'female',
      age_range: '22-28',
      role: 'main character',
      persona: 'friendly, energetic',
      appearance_tags: ['asian', 'natural look'],
      datasheet: [],
      refmod: '',
      lora: '',
      voice: '',
      status: 'active',
      usage: { projects: 0, last_used: null },
    })
    registerCharacterAssets('test-char', { datasheetFiles: files, refmod: 'testchar.safetensors' })

    const state = makeState('prj-registry-full', silentParams, 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng')
    const final = await h.runner.runProject(state)
    assert.equal(final.runStatus, 'done', `warnings: ${final.warnings.join(' | ')}`)
    assert.equal(final.characterMatch?.characterId, 'test-char')
    assert.equal(final.characterMatch?.assetsApplied, 'full')
    assert.equal(final.datasheet?.length, 7)
    assert.equal(final.refmod?.file, 'testchar.safetensors')
    assert.ok(final.stepTimings?.step4?.finishedAt, 'step4 đánh dấu xong từ kho')
    assert.ok(final.stepTimings?.step6?.finishedAt, 'step6 đánh dấu xong từ kho')
    assert.equal(
      h.mock.submissions.filter((s) => s.kind === 'refmod').length,
      0,
      'không được trích RefMod khi kho đã có sẵn',
    )
    assert.equal(findCharacter('test-char')?.usage.projects, 1, 'usage cộng đúng một lần')
  } finally {
    await h.cleanup()
  }
})

test('e2e kho nhân vật: char chưa có tài sản thì tạo ở Step 4–6 rồi đăng ký vào kho', { timeout: 180000 }, async () => {
  const h = await makeHarness({})
  try {
    const maleParams: ProjectParams = {
      videoKind: 'short',
      durationSec: 16,
      content: 'Chàng trai chơi guitar trên sân thượng buổi chiều',
      genres: ['Âm nhạc'],
      audioMode: 'cam',
      aspectRatio: '9:16',
    }
    const state = makeState('prj-registry-create', maleParams, 'Chàng trai chơi guitar trên sân thượng buổi chiều')
    const final = await h.runner.runProject(state)
    assert.equal(final.runStatus, 'done', `warnings: ${final.warnings.join(' | ')}`)
    assert.ok(final.characterMatch?.characterId, 'phải khớp một char nam trong kho seed')
    const record = findCharacter(final.characterMatch!.characterId!)
    assert.ok(record, 'char phải còn trong kho sau khi chạy')
    assert.equal(record!.datasheet.length, 7, 'datasheet đã đăng ký vào kho')
    assert.ok(record!.refmod, 'RefMod đã đăng ký vào kho')
    assert.equal(record!.usage.projects, 1)
    assert.ok(
      h.mock.submissions.some((s) => s.kind === 'refmod'),
      'đường tạo mới vẫn trích RefMod như cũ',
    )
  } finally {
    await h.cleanup()
  }
})
