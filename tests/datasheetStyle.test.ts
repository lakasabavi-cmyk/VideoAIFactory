/**
 * Change 3 v1.6.1 — datasheet theo loại chủ thể + khóa phong cách +
 * nhận diện sạch phụ kiện + loại góc hỏng khỏi RefMod.
 * Bối cảnh lỗi 04/12: Picture 1 mèo hoạt hình đội mũ nấm, 6 góc Step 5
 * thành mèo con chụp thật (prompt studio người thắng conditioning),
 * RefMod lai nhận diện, first frame S1 lai / S2 đúng.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  datasheetCleanIdentityLine,
  datasheetPrompt,
  frontIdentityPrompt,
  keyframePrompt,
  refmodEligibleAngles,
} from '../electron/main/workflows'
import { CLEAN_IDENTITY_GUARD, ensureCleanIdentityGuard } from '../src/lib/pipeline/frontPrompt'
import { gateTaskId, shouldShowFrontPromptEditor, stepTaskStatus } from '../src/lib/pipeline/state'
import { hardFilterCharacters, type CharacterRecord } from '../src/lib/pipeline/characters'
import type { CharacterBrief, ProjectParams, ProjectState } from '../src/lib/pipeline/types'
import { DEFAULT_HEALTH_RULES } from '../src/lib/pipeline/types'
import { startMockComfy } from './mockComfy'
import { PipelineRunner } from '../electron/main/pipelineRunner'
import { StubAgent } from '../electron/main/agent/stub'
import { initCharacterStore } from '../electron/main/characterStore'
import { initAgentCache } from '../electron/main/agentCache'
import { initProjectStore, saveProject } from '../electron/main/projectStore'
import type { VideoAppSettings } from '../electron/main/settings'

const appDir = join(import.meta.dirname, '..')

const cartoonCat: CharacterBrief = {
  description: 'a chubby orange cartoon cat with big green eyes',
  outfit: '',
  wardrobe: ['red mushroom hat'],
  moleSide: 'none',
  kind: 'creature',
  subjectType: 'cartoon',
  styleDescriptor: 'cute 3D cartoon illustration, chubby orange cat, soft pastel colors',
  picture1Accessories: ['red mushroom hat'],
}

const human: CharacterBrief = {
  description: 'a Vietnamese woman in her late twenties',
  outfit: 'a beige two-strap top',
  moleSide: 'left',
  kind: 'human',
  subjectType: 'human',
  styleDescriptor: 'photorealistic studio portrait, warm soft light',
}

test('datasheetPrompt cartoon: khóa nhận diện + phong cách, không chữ nhiếp ảnh', () => {
  const prompt = datasheetPrompt(cartoonCat, 'three_quarter_left')
  assert.match(prompt, /The exact same character as the reference image in Picture 1/)
  assert.match(prompt, /Same character, same visual style as Picture 1: cute 3D cartoon illustration/)
  assert.doesNotMatch(prompt, /Photorealistic/)
  assert.doesNotMatch(prompt, /85mm/)
  assert.doesNotMatch(prompt, /skin texture/)
  assert.match(prompt, /Do not convert into a photograph/)
})

test('datasheetPrompt cartoon: không lệnh gỡ phụ kiện ở Step 5, chỉ hàng rào nhận diện sạch', () => {
  const prompt = datasheetPrompt(cartoonCat, 'full_body')
  assert.doesNotMatch(prompt, /Remove the accessories/)
  assert.match(prompt, /Bare character only: no hats, no props, no accessories\./)
  assert.doesNotMatch(prompt, /wearing a red mushroom hat/i)
  assert.doesNotMatch(prompt, /Wardrobe for this shot/)
})

test('Step 4: prompt nhận diện loại trừ wardrobe, wardrobe bắt riêng', async () => {
  const stub = new StubAgent()
  const brief = await stub.designCharacter(
    { character: 'mèo hoạt hình đội mũ nấm' } as ProjectParams,
    {} as never,
  )
  assert.deepEqual(brief.wardrobe, ['red mushroom hat'])
  const identity = frontIdentityPrompt(brief)
  assert.match(identity, /no hats, no props, no accessories/)
  assert.doesNotMatch(identity, /wears\/carries/)
  assert.doesNotMatch(identity, /Wardrobe for this shot/)
})

test('prompt chính diện hiển thị = prompt gửi: dòng khóa gắn đúng một lần, sửa không nhân đôi', () => {
  const base = 'Editorial portrait of a young woman, soft window light.'
  const once = ensureCleanIdentityGuard(base)
  assert.ok(once.endsWith(CLEAN_IDENTITY_GUARD))
  // Lưu lại bản đã hiển thị (đã có dòng khóa) không nhân đôi dòng khóa.
  assert.equal(ensureCleanIdentityGuard(once), once)
  assert.equal(once.split(CLEAN_IDENTITY_GUARD).length - 1, 1)
  // Brief đã chuẩn hóa: frontIdentityPrompt trả đúng nguyên văn đã lưu.
  const brief: CharacterBrief = { ...cartoonCat, frontPrompt: once }
  assert.equal(frontIdentityPrompt(brief), once)
  // Prompt mặc định theo brief cũng chỉ có một dòng khóa.
  const fallback = frontIdentityPrompt({ ...cartoonCat, frontPrompt: undefined })
  assert.equal(fallback.split(CLEAN_IDENTITY_GUARD).length - 1, 1)
})

test('cổng con 4.1/7.0 thuộc task cha: cột task và ô sửa 4.1 hiện đúng lúc', () => {
  assert.equal(gateTaskId('step4.1'), 'step4')
  assert.equal(gateTaskId('step7.0'), 'step7')
  assert.equal(gateTaskId('step3'), 'step3')
  assert.equal(gateTaskId(undefined), null)
  const waiting41 = {
    runStatus: 'waiting', gateStep: 'step4.1', stage: 'front',
    characterBrief: cartoonCat, datasheet: [],
  } as unknown as ProjectState
  assert.equal(stepTaskStatus(waiting41, 'step4'), 'current')
  assert.equal(stepTaskStatus(waiting41, 'step3'), 'done')
  assert.equal(stepTaskStatus(waiting41, 'step5'), 'pending')
  assert.equal(shouldShowFrontPromptEditor(waiting41), true)
  // Đang chạy (chưa tới cổng) mà đã có brief: ô sửa vẫn hiện.
  const running = { ...waiting41, runStatus: 'running', gateStep: undefined } as unknown as ProjectState
  assert.equal(shouldShowFrontPromptEditor(running), true)
  // Chân dung đã sinh: mục Step 4 lo phần sửa + tạo lại.
  const hasFront = {
    ...waiting41,
    datasheet: [{ angle: 'front', file: 'datasheet/front.png', score: 9, attempts: 1, seed: 1 }],
  } as unknown as ProjectState
  assert.equal(shouldShowFrontPromptEditor(hasFront), false)
  // Chưa có brief: không hiện.
  assert.equal(shouldShowFrontPromptEditor({ ...waiting41, characterBrief: undefined } as unknown as ProjectState), false)
})

test('datasheetPrompt: nhân vật trần vẫn có câu cấm phụ kiện', () => {
  const clean: CharacterBrief = { ...cartoonCat, picture1Accessories: [] }
  assert.match(datasheetCleanIdentityLine(clean), /no hats, no props, no accessories/)
  assert.match(datasheetPrompt(clean, 'head_up'), /Bare character only/)
})

test('datasheetPrompt animal chụp thật: giữ đuôi photoreal + khóa nhận diện', () => {
  const dog: CharacterBrief = {
    description: 'a golden retriever puppy',
    outfit: '',
    moleSide: 'none',
    kind: 'creature',
    subjectType: 'animal',
    styleDescriptor: 'photorealistic animal portrait, warm window light',
  }
  const prompt = datasheetPrompt(dog, 'three_quarter_right')
  assert.match(prompt, /Editorial animal portrait photography/)
  assert.match(prompt, /Photorealistic, hyper-realistic, 8k resolution\./)
  assert.match(prompt, /The exact same character as the reference image in Picture 1/)
})

test('datasheetPrompt object: "crying" ánh xạ sang biểu cảm buồn, không nước mắt người', () => {
  const robot: CharacterBrief = {
    description: 'a small round white robot toy',
    outfit: '',
    moleSide: 'none',
    kind: 'creature',
    subjectType: 'object',
    styleDescriptor: 'photorealistic product photography, soft studio light',
  }
  const prompt = datasheetPrompt(robot, 'crying')
  assert.match(prompt, /sad expression if the object has a face/)
  assert.doesNotMatch(prompt, /tears welling/)
  assert.match(prompt, /Photorealistic product photography/)
})

test('datasheetPrompt human: giữ prompt studio của Hung + dòng khóa phong cách', () => {
  const prompt = datasheetPrompt(human, 'three_quarter_left')
  assert.match(prompt, /Same character, same visual style as Picture 1: photorealistic studio portrait/)
  assert.match(prompt, /85mm/)
  assert.match(prompt, /Wearing a beige two-strap top\./)
})

test('datasheetPrompt styleBoost: chứa CRITICAL STYLE LOCK', () => {
  const prompt = datasheetPrompt(cartoonCat, 'crying', undefined, { styleBoost: true })
  assert.match(prompt, /CRITICAL STYLE LOCK/)
  assert.match(prompt, /A photorealistic rendering is WRONG here/)
})

test('refmodEligibleAngles: loại góc lệch phong cách/còn phụ kiện, giữ Picture 1', () => {
  const eligible = refmodEligibleAngles([
    { angle: 'front', styleOk: true, accessoryOk: true },
    { angle: 'three_quarter_left', styleOk: false },
    { angle: 'three_quarter_right', styleOk: true, accessoryOk: false },
    { angle: 'full_body', styleOk: true, accessoryOk: true },
    { angle: 'crying' },
    { angle: 'head_down', styleOk: true },
    { angle: 'head_up', styleOk: true },
  ])
  assert.deepEqual(eligible, ['front', 'full_body', 'crying', 'head_down', 'head_up'])
})

test('ghép nhân vật lọc cứng loại chủ thể: kịch bản mèo không ghép nhân vật người', () => {
  const pool: CharacterRecord[] = [
    {
      id: 'human-1', name: 'Người Mẫu', gender: 'female', age_range: '23-27', role: 'KOC',
      persona: '', appearance_tags: [], datasheet: [], refmod: 'x.safetensors',
      lora: '', voice: '', status: 'active', subjectType: 'human',
      usage: { projects: 0, last_used: '' },
    },
    {
      id: 'cat-1', name: 'Mèo Nấm', gender: 'creature', age_range: '', role: 'mascot',
      persona: '', appearance_tags: [], datasheet: [], refmod: 'cat.safetensors',
      lora: '', voice: '', status: 'active', subjectType: 'cartoon',
      usage: { projects: 0, last_used: '' },
    },
  ]
  const req = { gender: 'creature' as const, ageMin: 0, ageMax: 99, role: 'mascot', persona: '', kind: 'creature' as const, subjectType: 'cartoon' as const }
  const matched = hardFilterCharacters({ version: 1, characters: pool }, req)
  assert.deepEqual(matched.map((c) => c.id), ['cat-1'])
  const noCat = hardFilterCharacters({ version: 1, characters: pool.slice(0, 1) }, req)
  assert.deepEqual(noCat, [])
})

test('prompt nhận diện không chứa wardrobe; first frame mặc wardrobe theo shot', () => {
  const front = datasheetPrompt(cartoonCat, 'front')
  assert.doesNotMatch(front, /Wardrobe for this shot/)
  assert.doesNotMatch(front, /wears\/carries/)
  const firstFrame = keyframePrompt(
    {
      id: 'S1', framesUsed: 96, durationSec: 4, join: 'CONTINUE',
      action: 'cat in a garden waving its paw', camera: 'medium shot',
    },
    { setting: 'a sunny garden' } as never,
    cartoonCat,
    'first',
  )
  // Khung suy từ hành động của shot (Step 3 không mô tả khung riêng).
  assert.match(firstFrame, /Opening moment of the action: cat in a garden waving its paw/)
  assert.match(firstFrame, /Wardrobe for this shot: the character wears\/carries red mushroom hat\./)
  const lastFrame = keyframePrompt(
    {
      id: 'S1', framesUsed: 96, durationSec: 4, join: 'FL2VA_LOCK',
      action: 'cat in a garden waving its paw', camera: 'medium shot',
    },
    { setting: 'a sunny garden' } as never,
    cartoonCat,
    'last',
  )
  assert.match(lastFrame, /End state of the action: cat in a garden waving its paw/)
})

class FlakyStyleAgent extends StubAgent {
  private seen = new Map<string, number>()
  // @ts-expect-error StubAgent.checkStyleMatch khai không tham số; bản override nhận đủ chữ ký interface
  override async checkStyleMatch(
    _frontPath: string,
    anglePath: string,
  ): Promise<{ match: boolean; reason: string; accessories: string[] }> {
    const n = (this.seen.get(anglePath) ?? 0) + 1
    this.seen.set(anglePath, n)
    // Góc crying: lần kiểm đầu lệch phong cách + còn mũ nấm; sau khi
    // sinh lại (lần kiểm thứ hai) thì khớp và sạch phụ kiện.
    if (anglePath.includes('crying') && n === 1) {
      return { match: false, reason: 'Lệch phong cách: mèo chụp thật thay vì hoạt hình.', accessories: ['red mushroom hat'] }
    }
    return { match: true, reason: 'Khớp phong cách.', accessories: [] }
  }
}

test('e2e: góc lệch phong cách/còn phụ kiện được sinh lại một lần ở 5.7', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vaf-style-'))
  const projectsDir = join(root, 'projects')
  initProjectStore(projectsDir)
  initCharacterStore(join(root, 'userData'))
  initAgentCache(join(root, 'userData', 'agent-cache'))
  const mock = await startMockComfy({ outDir: join(root, 'comfy-out'), videoDelayMs: 30 })
  const settings = (): VideoAppSettings => ({
    comfyUrl: mock.url,
    workflowPath: '',
    imageWorkflowPath: '',
    language: 'vi',
    agent: { providerId: 'stub', apiKey: '', model: '', apiUrl: '' },
    health: { ...DEFAULT_HEALTH_RULES, batchRestMinMinutes: 0.01 },
    genres: [],
    projectsDir,
    ffmpegPath: '',
    voiceSamplePath: '',
    stage2Upscale: true,
    trendSlicePath: '',
    trendSliceLimit: 15,
    browseDirs: { refmod: '', lora: '', datasheet: '' },
  })
  const runner = new PipelineRunner({
    agent: new FlakyStyleAgent(),
    settings,
    gpu: async () => ({ tempC: 55, utilPercent: 90, vramUsedMb: 6000, vramTotalMb: 8188 }),
    workflowsDir: join(appDir, 'workflows'),
    onEvent: () => {},
    pollMs: 40,
    promptPollMs: 20,
  })
  try {
    const params: ProjectParams = {
      videoKind: 'short', durationSec: 8, content: 'Mèo hoạt hình đội mũ nấm chào khán giả',
      genres: ['Hoạt hình'], aspectRatio: '9:16', audioMode: 'cam',
      character: 'mèo hoạt hình đội mũ nấm',
    }
    const now = new Date().toISOString()
    const state: ProjectState = {
      projectId: 'style-regen-test',
      createdAt: now,
      updatedAt: now,
      params,
      idea: { text: 'Mèo nấm chào khán giả', source: 'user' },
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
    const final = await runner.runProject(state)
    const crying = (final.datasheetCheck ?? []).find((c) => c.angle === 'crying')
    assert.ok(crying, 'phải có kết quả kiểm tra góc crying')
    assert.equal(crying.regenerated, true, 'góc crying phải được sinh lại một lần')
    assert.equal(crying.styleOk, true, 'sau sinh lại góc crying khớp phong cách')
    assert.equal(crying.accessoryOk, true, 'sau sinh lại góc crying sạch phụ kiện')
    // Bằng chứng sinh lại: có submission ảnh chứa khóa phong cách mạnh.
    const boosted = mock.submissions.filter((s) => JSON.stringify(s.api).includes('CRITICAL STYLE LOCK'))
    assert.ok(boosted.length >= 1, 'phải có ít nhất một lần sinh lại với CRITICAL STYLE LOCK')
  } finally {
    await mock.close()
    await rm(root, { recursive: true, force: true })
  }
})
