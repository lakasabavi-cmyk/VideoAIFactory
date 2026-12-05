/**
 * Test tab Test động tác: Agent trả đúng số prompt không tả nhận diện,
 * đệm hash đầu vào (0 token khi lặp, fresh bỏ đệm), SQL lưu seed,
 * xóa video xóa cả file lẫn dòng SQL, chạy lại độ phân giải cao giữ
 * nguyên prompt + seed, kích thước pixel chia hết cho 32.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { GeminiAgent } from '../electron/main/agent/gemini'
import { StubAgent } from '../electron/main/agent/stub'
import { initAgentCache } from '../electron/main/agentCache'
import { initCharacterStore } from '../electron/main/characterStore'
import { initLogger } from '../electron/main/logger'
import { MotionTestRunner } from '../electron/main/motionTestRunner'
import {
  deleteMotionTestRow,
  getMotionTest,
  initMotionTestStore,
  insertMotionTest,
  listMotionTests,
  motionTestsDir,
} from '../electron/main/motionTestStore'
import type { VideoAppSettings } from '../electron/main/settings'
import { isApiWorkflow, loadWorkflowJson, prepareVideoApi } from '../electron/main/workflows'
import { DEFAULT_HEALTH_RULES } from '../src/lib/pipeline/types'
import {
  higherSize,
  identityDescriptionHits,
  megapixelsForSize,
  snapSize,
  snapTo32,
  type MotionTestInput,
  type MotionTestRecord,
} from '../src/lib/pipeline/motionTest'
import { buildMockObjectInfo } from './fixtures/objectInfo'
import { startMockComfy } from './mockComfy'

const appDir = join(import.meta.dirname, '..')

const agentInput = {
  topic: 'nhảy K-pop',
  movement: 'Ngẫu nhiên',
  cameraAngle: 'Toàn thân',
  cameraMove: 'Đẩy tới',
  expression: 'Nhí nhảnh',
  setting: 'nhà tắm sáng sủa, gạch trắng',
  aspectRatio: '9:16' as const,
  durationSec: 3,
  count: 4,
}

test('motion: kích thước pixel nắn về bội số 32 và mức cao hơn đúng preset', () => {
  assert.equal(snapTo32(1080), 1088)
  assert.equal(snapTo32(736), 736)
  assert.deepEqual(snapSize({ width: 1080, height: 1920 }), { width: 1088, height: 1920 })
  assert.equal(megapixelsForSize({ width: 736, height: 1280 }), 0.942)
  assert.deepEqual(higherSize('9:16', { width: 480, height: 864 }), { width: 736, height: 1280 })
  assert.deepEqual(higherSize('9:16', { width: 736, height: 1280 }), { width: 1088, height: 1920 })
  assert.deepEqual(higherSize('16:9', { width: 864, height: 480 }), { width: 1280, height: 736 })
  assert.equal(megapixelsForSize({ width: 480, height: 864 }), 0.415)
})

test('motion: stub trả đúng số prompt, khác nhau, không tả nhận diện', async () => {
  const agent = new StubAgent()
  const result = await agent.writeMotionTestPrompts(agentInput)
  const prompts = result.prompts
  assert.equal(result.groundingKind, 'research')
  assert.equal(result.grounded, true)
  assert.equal(prompts.length, 4)
  assert.equal(new Set(prompts).size, 4)
  for (const p of prompts) {
    assert.deepEqual(identityDescriptionHits(p), [], p)
    assert.ok(/subject 1/i.test(p), p)
  }
})

test('motion: gemini tìm video YouTube, xem bóc động tác rồi mới viết prompt, đệm theo đầu vào, fresh bỏ đệm', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vaf-motion-agent-'))
  initAgentCache(join(root, 'agent-cache'))
  const bodies: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(init.body)
    const isFind = init.body.includes('google_search') && init.body.includes('site:youtube.com/shorts')
    const isYouTubeWatch = init.body.includes('fileData')
    const movementsJson = JSON.stringify({
      movements: [
        { name: 'body roll', sequence: 'hips circle while chest rolls forward', timing: '2 beats', signature: 'chest pop finish' },
        { name: 'point dance', sequence: 'alternate finger points left and right', timing: 'on the beat', signature: 'wink finish' },
        { name: 'shoulder shimmy', sequence: 'shoulders alternate forward and back', timing: 'fast eighth notes', signature: 'spin finish' },
        { name: 'running man', sequence: 'knees lift alternately with a bounce', timing: 'steady beat', signature: 'arm swing' },
      ],
    })
    const text = isFind
      ? JSON.stringify({ videos: [{ url: 'https://www.youtube.com/shorts/abc123XYZ_-', title: 'Kpop dance shorts' }] })
      : isYouTubeWatch
        ? movementsJson
        : JSON.stringify([
            '[Static shot] Subject 1 performs a body roll, hips circling while the chest rolls forward, ending in a chest pop. Full body shot in a bright bathroom, vertical 9:16.',
            '[Static shot] Subject 1 does a point dance, alternating finger points left and right on the beat, ending with a wink. Full body shot in a bright bathroom, vertical 9:16.',
            '[Static shot] Subject 1 performs a shoulder shimmy flowing into a spin. Full body shot in a bright bathroom, vertical 9:16.',
            '[Static shot] Subject 1 does a running man step in place, knees lifting alternately. Full body shot in a bright bathroom, vertical 9:16.',
          ])
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: { parts: [{ text }] },
            ...(isFind
              ? {
                  groundingMetadata: {
                    webSearchQueries: ['kpop dance tutorial youtube'],
                    groundingChunks: [{ web: { uri: 'https://www.youtube.com/shorts/abc123XYZ_-', title: 'Kpop dance shorts' } }],
                  },
                }
              : {}),
          },
        ],
      }),
      text: async () => '',
    }
  }) as never
  try {
    const agent = new GeminiAgent(
      { providerId: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash', apiUrl: 'https://example.invalid/v1beta' } as never,
      { sleep: async () => {} },
    )
    const first = await agent.writeMotionTestPrompts(agentInput)
    assert.equal(first.prompts.length, 4)
    assert.equal(first.groundingKind, 'research')
    assert.equal(first.grounded, true)
    // Lượt 1 tìm video YouTube có grounding, lượt 2 xem video bóc động tác, lượt 3 viết prompt.
    assert.ok(bodies[0].includes('google_search') && bodies[0].includes('site:youtube.com/shorts'), 'lượt đầu tìm YouTube Shorts')
    assert.ok(!bodies[0].includes('3-second') && !bodies[0].includes('3 seconds'), 'lượt tìm không đưa thời lượng test vào')
    assert.ok(bodies[1].includes('fileData') && bodies[1].includes('abc123XYZ_-'), 'lượt hai xem video YouTube qua fileData')
    assert.ok(bodies[2].includes('body roll'), 'lượt viết prompt nhận động tác thật từ video')
    const fetchAfterFirst = bodies.length
    // Đầu vào giống hệt: dùng đệm, không gọi mạng thêm (0 token).
    const second = await agent.writeMotionTestPrompts(agentInput)
    assert.deepEqual(second.prompts, first.prompts)
    assert.equal(bodies.length, fetchAfterFirst)
    // Tạo prompt mới: bỏ đệm lượt viết prompt, gọi lại (phân tích YouTube vẫn dùng đệm).
    const third = await agent.writeMotionTestPrompts(agentInput, { fresh: true })
    assert.equal(third.prompts.length, 4)
    assert.equal(bodies.length, fetchAfterFirst + 1)
  } finally {
    globalThis.fetch = orig
    await rm(root, { recursive: true, force: true })
  }
})

test('motion: có video tham chiếu thì phân tích media trước, khóa đệm đổi theo băm tham chiếu', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vaf-motion-ref-'))
  initAgentCache(join(root, 'agent-cache'))
  const { writeFileSync } = await import('node:fs')
  const refFile = join(root, 'kpop-ref.mp4')
  writeFileSync(refFile, Buffer.from('fake-video-bytes'))
  const refFile2 = join(root, 'kpop-ref-2.mp4')
  writeFileSync(refFile2, Buffer.from('fake-video-bytes-2'))
  const bodies: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(init.body)
    const isMedia = init.body.includes('inlineData')
    const text = isMedia
      ? JSON.stringify({
          movements: [
            { name: 'arm wave', sequence: 'wave travels shoulder to fingertips', timing: '1 second', signature: 'finger flick' },
            { name: 'hip sway', sequence: 'hips sway side to side with body roll', timing: '2 beats', signature: 'heart hands' },
            { name: 'knee bounce', sequence: 'knees bounce alternately', timing: 'steady', signature: 'point finish' },
            { name: 'spin', sequence: 'half spin landing facing camera', timing: '1 beat', signature: 'soft landing' },
          ],
        })
      : JSON.stringify([
          '[Static shot] Subject 1 performs an arm wave traveling from the shoulder to the fingertips. Full body shot in a bright bathroom, vertical 9:16.',
          '[Static shot] Subject 1 does a hip sway with a body roll, ending with heart hands. Full body shot in a bright bathroom, vertical 9:16.',
          '[Static shot] Subject 1 performs a knee bounce groove ending with a point. Full body shot in a bright bathroom, vertical 9:16.',
          '[Static shot] Subject 1 does a half spin landing softly facing the camera. Full body shot in a bright bathroom, vertical 9:16.',
        ])
    return {
      ok: true,
      status: 200,
      json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
      text: async () => '',
    }
  }) as never
  try {
    const agent = new GeminiAgent(
      { providerId: 'gemini', apiKey: 'test-key', model: 'gemini-3.8-flash', apiUrl: 'https://example.invalid/v1beta' } as never,
      { sleep: async () => {} },
    )
    const ref = (file: string, hash: string) => ({
      id: `mref-${hash}`,
      name: 'kpop-ref.mp4',
      kind: 'video' as const,
      mime: 'video/mp4',
      file,
      sizeBytes: 16,
      hash,
    })
    const first = await agent.writeMotionTestPrompts({ ...agentInput, referenceMedia: [ref(refFile, 'hash-a')] })
    assert.equal(first.groundingKind, 'reference')
    assert.equal(first.grounded, true)
    assert.ok(bodies[0].includes('inlineData'), 'lượt đầu tiên phân tích media tham chiếu')
    assert.ok(bodies[1].includes('arm wave'), 'lượt viết prompt nhận động tác bóc từ tham chiếu')
    const afterFirst = bodies.length
    // Cùng tham chiếu: đệm trúng, không gọi mạng thêm.
    await agent.writeMotionTestPrompts({ ...agentInput, referenceMedia: [ref(refFile, 'hash-a')] })
    assert.equal(bodies.length, afterFirst)
    // Tham chiếu khác (băm khác): khóa đệm khác, phải phân tích + viết lại.
    const other = await agent.writeMotionTestPrompts({ ...agentInput, referenceMedia: [ref(refFile2, 'hash-b')] })
    assert.equal(other.groundingKind, 'reference')
    assert.ok(bodies.length > afterFirst, 'băm tham chiếu khác phải làm khóa đệm khác')
  } finally {
    globalThis.fetch = orig
    await rm(root, { recursive: true, force: true })
  }
})

function sampleRecord(id: string): MotionTestRecord {
  return {
    id,
    batchId: 'mtb-test',
    createdAt: new Date().toISOString(),
    characterId: 'lakasa-nguyen',
    characterName: 'LakasaNguyen',
    refmodFile: 'lakasanguyen.safetensors',
    prompt: '[Static shot] Subject 1 performs a hip sway.',
    agentPrompt: '[Static shot] Subject 1 performs a hip sway.',
    seed: 424242,
    aspect: '9:16',
    durationSec: 3,
    width: 480,
    height: 864,
    topic: 'nhảy K-pop',
    movement: 'Ngẫu nhiên',
    cameraAngle: 'Toàn thân',
    cameraMove: 'Đẩy tới',
    expression: 'Nhí nhảnh',
    setting: 'nhà tắm',
    groundingKind: 'reference',
    grounded: true,
    groundingWarning: '',
    referenceNames: 'kpop-ref.mp4',
    videoFile: '',
    status: 'pending',
    error: '',
    parentId: '',
    startedAt: '',
    finishedAt: '',
    renderSec: 0,
    kind: 'test',
    sourceIds: [],
    tokenIn: 0,
    tokenOut: 0,
    tokenThinking: 0,
    tokenCalls: 0,
    outfit: '',
  }
}

test('motion: SQL lưu seed và kích thước pixel, xóa dòng khỏi SQL', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vaf-motion-store-'))
  try {
    initMotionTestStore(root)
    await insertMotionTest(sampleRecord('mtb-test-1'))
    const got = await getMotionTest('mtb-test-1')
    assert.equal(got?.seed, 424242)
    assert.equal(got?.groundingKind, 'reference')
    assert.equal(got?.grounded, true)
    assert.equal(got?.referenceNames, 'kpop-ref.mp4')
    assert.equal(got?.width, 480)
    assert.equal(got?.height, 864)
    assert.equal((await listMotionTests()).length, 1)
    assert.equal(await deleteMotionTestRow('mtb-test-1'), true)
    assert.equal(await getMotionTest('mtb-test-1'), null)
    assert.equal((await listMotionTests()).length, 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('motion: prepareVideoApi text-to-video gỡ first_frame, gắn seed + megapixels + RefMod', () => {
  const raw = loadWorkflowJson(join(appDir, 'workflows', '10eros-api-v2.json'))
  assert.ok(isApiWorkflow(raw))
  const prepared = prepareVideoApi(raw, buildMockObjectInfo(), {
    promptH3: '[Static shot] Subject 1 performs a hip sway.',
    textToVideo: true,
    refmodFile: 'lakasanguyen',
    framesUsed: 72,
    seed: 424242,
    aspectRatio: '9:16',
    filenamePrefix: 'motion_tests/mtb-test/mtb-test-1',
    stage2Upscale: false,
    megapixels: 0.415,
  })
  const nodes = Object.values(prepared.conversion.api)
  const i2v = nodes.filter((n) => n.class_type === 'MiniMaxH3ImageToVideo')
  assert.ok(i2v.length > 0)
  for (const n of i2v) assert.equal('first_frame' in n.inputs, false)
  const seed = nodes.find((n) => n.class_type === 'SeedNode')
  assert.equal(seed?.inputs.seed, 424242)
  const selector = nodes.find((n) => n.class_type === 'ResolutionSelector')
  assert.equal(selector?.inputs.megapixels, 0.415)
  const loader = nodes.find((n) => n.class_type === 'MiniMaxH3RefModsLoader')
  assert.ok(loader, 'loader RefMod còn trong graph')
  // Test động tác bypass FaceFix: chỉ còn bản ORIGINAL (Save ORIGINAL).
  assert.equal(prepared.faceFixedExecId, undefined)
  assert.ok(prepared.originalExecId)
})

test('motion: runner chạy batch thật qua mock ComfyUI, xóa và chạy lại độ phân giải cao', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vaf-motion-run-'))
  initLogger(root)
  initCharacterStore(join(root, 'userData'))
  initMotionTestStore(join(root, 'userData'))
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
    projectsDir: join(root, 'projects'),
    ffmpegPath: '',
    voiceSamplePath: '',
    stage2Upscale: true,
    trendSlicePath: '',
    trendSliceLimit: 15,
    browseDirs: { refmod: '', lora: '', datasheet: '' },
  })
  const runner = new MotionTestRunner({
    agent: new StubAgent(),
    settings,
    gpu: async () => ({ tempC: 55, utilPercent: 90 }),
    workflowsDir: join(appDir, 'workflows'),
    onEvent: () => undefined,
    pollMs: 40,
    promptPollMs: 20,
  })
  const input: MotionTestInput = {
    aspectRatio: '9:16',
    durationSec: 3,
    width: 480,
    height: 864,
    topic: 'nhảy K-pop',
    movement: 'Ngẫu nhiên',
    cameraAngle: 'Toàn thân',
    cameraMove: 'Đẩy tới',
    expression: 'Nhí nhảnh',
    characterId: 'lakasa-nguyen',
    setting: 'nhà tắm sáng sủa',
    outfit: '',
    count: 2,
    seed: 0,
  }
  try {
    const state = await runner.startBatch(input)
    assert.equal(state.items.length, 2)
    for (const rec of state.items) {
      assert.equal(rec.status, 'done', rec.error)
      assert.ok(rec.seed > 0, 'seed ngẫu nhiên phải được ghi lại')
      assert.equal(rec.width, 480)
      assert.equal(rec.cameraAngle, 'Toàn thân')
      assert.equal(rec.cameraMove, 'Đẩy tới')
      assert.equal(rec.groundingKind, 'research')
      assert.equal(rec.grounded, true)
      assert.equal(rec.height, 864)
      assert.ok(rec.videoFile)
      assert.ok(existsSync(join(motionTestsDir(), rec.videoFile)), rec.videoFile)
      assert.deepEqual(identityDescriptionHits(rec.prompt), [])
    }
    // Video submissions mang seed cố định + không first_frame.
    const videoSubs = mock.submissions.filter((s) => s.kind === 'video')
    assert.equal(videoSubs.length, 2)
    for (const sub of videoSubs) {
      const nodes = Object.values(sub.api)
      assert.ok(state.items.some((r) => r.seed === nodes.find((n) => n.class_type === 'SeedNode')?.inputs.seed), 'seed gửi ComfyUI phải khớp seed đã lưu của một video')
      for (const n of nodes.filter((x) => x.class_type === 'MiniMaxH3ImageToVideo')) {
        assert.equal('first_frame' in n.inputs, false)
      }
    }

    // Chạy lại độ phân giải cao: giữ nguyên prompt + seed, bản ghi mới liên kết bản gốc.
    const source = state.items[0]
    const afterRerun = await runner.rerunHighRes(source.id, { width: 1088, height: 1920 })
    const child = afterRerun.items.find((i) => i.parentId === source.id)
    assert.ok(child)
    assert.equal(child.prompt, source.prompt)
    assert.equal(child.seed, source.seed)
    assert.equal(child.width, 1088)
    assert.equal(child.height, 1920)
    assert.equal(child.status, 'done', child.error)

    // Xóa: file mất + dòng SQL mất.
    const childFile = join(motionTestsDir(), child.videoFile)
    assert.ok(existsSync(childFile))
    const afterDelete = await runner.deleteItem(child.id)
    assert.equal(existsSync(childFile), false)
    assert.equal(await getMotionTest(child.id), null)
    assert.equal(afterDelete.items.some((i) => i.id === child.id), false)

    // Nhân vật chưa có RefMod: báo rõ, dẫn về Step 4–6.
    await assert.rejects(
      () => runner.startBatch({ ...input, characterId: 'lakol' }),
      /chưa có RefMod.*Step 4–6/s,
    )
  } finally {
    await mock.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('motion: ghép 3 clip thư viện có fade tại mối ghép, lưu SQL kind stitched', async (t) => {
  const { execFileSync } = await import('node:child_process')
  let ffmpeg = ''
  try {
    ffmpeg = execFileSync('which', ['ffmpeg'], { encoding: 'utf8' }).trim()
  } catch {
    t.skip('máy test không có ffmpeg')
    return
  }
  const root = await mkdtemp(join(tmpdir(), 'vaf-motion-stitch-'))
  initMotionTestStore(root)
  initLogger(join(root, 'logs'))
  const dir = motionTestsDir()
  const { writeFileSync, mkdirSync } = await import('node:fs')
  mkdirSync(join(dir, 'batch-x'), { recursive: true })
  const ids: string[] = []
  for (let i = 1; i <= 3; i++) {
    const rel = join('batch-x', `clip${i}.mp4`)
    execFileSync(ffmpeg, [
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', `color=c=${['red', 'green', 'blue'][i - 1]}:s=160x288:r=24:d=2`,
      '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
      '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
      join(dir, rel),
    ])
    const id = `batch-x-${i}`
    ids.push(id)
    await insertMotionTest({
      id, batchId: 'batch-x', createdAt: new Date().toISOString(),
      characterId: 'lakasa-nguyen', characterName: 'LakasaNguyen', refmodFile: 'lakasanguyen.safetensors',
      prompt: `[Static shot] Subject 1 move ${i}.`, agentPrompt: '', seed: 100 + i,
      aspect: '9:16', durationSec: 2, width: 160, height: 288,
      topic: 'Nhảy kpop', movement: 'Ngẫu nhiên', cameraAngle: 'Ngẫu nhiên', cameraMove: 'Ngẫu nhiên',
      expression: 'Nhí nhảnh', setting: 'phòng tập', groundingKind: 'research', grounded: true,
      groundingWarning: '', referenceNames: '', videoFile: rel, status: 'done', error: '',
      parentId: '', startedAt: '', finishedAt: '', renderSec: 1, kind: 'test', sourceIds: [],
      tokenIn: 0, tokenOut: 0, tokenThinking: 0, tokenCalls: 0, outfit: '',
    })
  }
  const runner = new MotionTestRunner({
    agent: new StubAgent(),
    settings: () => ({
      comfyUrl: 'http://127.0.0.1:8188', workflowPath: '', imageWorkflowPath: '', language: 'vi',
      agent: { providerId: 'stub', apiKey: '', model: '', apiUrl: '' },
      health: DEFAULT_HEALTH_RULES, ffmpegPath: ffmpeg,
    }) as VideoAppSettings,
    gpu: async () => null,
    workflowsDir: join(root, 'workflows'),
    onEvent: () => {},
  })
  const state = await runner.stitch(ids)
  const stitched = state.items.find((i) => i.kind === 'stitched')
  assert.ok(stitched, 'có bản ghi video ghép')
  assert.equal(stitched?.status, 'done')
  assert.deepEqual(stitched?.sourceIds, ids)
  assert.ok(stitched?.videoFile && existsSync(join(dir, stitched.videoFile)), 'file ghép tồn tại')
  // 3 clip 2s, 2 mối fade 0,5s → ~5s.
  assert.ok(Math.abs((stitched?.durationSec ?? 0) - 5) < 0.3, `thời lượng ghép ~5s, nhận ${stitched?.durationSec}`)
  await assert.rejects(() => runner.stitch([ids[0]]), /2 đến 10/)
  await rm(root, { recursive: true, force: true })
})

test('motion: nhân vật nữ được gắn từ khóa dáng người mẫu, nam giữ nguyên', async () => {
  const { applyGenderBodyKeywords } = await import('../src/lib/pipeline/motionTest')
  const base = '[Static shot] Subject 1 performs a body roll. Full body shot in a bright bathroom, vertical 9:16.'
  const female = applyGenderBodyKeywords(base, 'female')
  assert.ok(female.includes('elegant fashion-model proportions'))
  assert.ok(female.includes('long slender legs'))
  assert.equal(applyGenderBodyKeywords(female, 'female'), female, 'không gắn trùng hai lần')
  assert.equal(applyGenderBodyKeywords(base, 'male'), base)
  assert.equal(applyGenderBodyKeywords(base, 'creature'), base)
})

test('motion: trang phục chỉ định được gắn vào prompt, none/rỗng thì model tự chọn', async () => {
  const { applyOutfit } = await import('../src/lib/pipeline/motionTest')
  const base = '[Static shot] Subject 1 performs a body roll.'
  assert.equal(applyOutfit(base, ''), base)
  assert.equal(applyOutfit(base, 'none'), base)
  assert.equal(applyOutfit(base, ' None '), base)
  const dressed = applyOutfit(base, 'a short red dress and white high heels')
  assert.ok(dressed.includes('Subject 1 wears a short red dress and white high heels.'))
})
