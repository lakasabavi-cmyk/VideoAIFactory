// Test soi bug đêm 03→04/12/2026 (v1.4.4): ffmpeg ENOENT còn sót đường
// settings cũ, shot POV trong project lẫn (RefMod/chân dung/chấm take),
// node chết trong workflow API.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildMockObjectInfo } from './fixtures/objectInfo'
import { prepareVideoApi } from '../electron/main/workflows'
import { resolveFfmpegBins } from '../electron/main/ffmpeg'
import { isPovShotText, shotShowsCharacter } from '../src/lib/pipeline/keywords'
import { buildScoreTakePrompt } from '../electron/main/agent/gemini'
import type { Shot } from '../src/lib/pipeline/types'

const appDir = join(import.meta.dirname, '..')

test('ffmpeg: tên trần "ffmpeg" trong settings cũ không chặn bản đóng gói', () => {
  const bins = resolveFfmpegBins('ffmpeg')
  assert.ok(
    bins.ffmpeg === 'ffmpeg' || fs.existsSync(bins.ffmpeg),
    `ffmpeg phải dùng được, nhận: ${bins.ffmpeg}`,
  )
  // ffprobe không được trỏ vào thư mục ffmpeg-static (nơi không có ffprobe)
  // theo kiểu tương đối chết: hoặc là tên PATH, hoặc đường dẫn thật.
  assert.ok(bins.ffprobe === 'ffprobe' || bins.ffprobe.includes('/') || bins.ffprobe.includes('\\'))
})

test('ffmpeg: đường dẫn tùy chỉnh đã chết thì rơi xuống tự tìm', () => {
  const bins = resolveFfmpegBins('/khong-ton-tai/ffmpeg.exe')
  assert.notEqual(bins.ffmpeg, '/khong-ton-tai/ffmpeg.exe')
  assert.ok(bins.ffmpeg === 'ffmpeg' || fs.existsSync(bins.ffmpeg))
})

test('ffmpeg: đường dẫn tùy chỉnh còn sống thì tôn trọng', () => {
  const real = resolveFfmpegBins().ffmpeg
  if (!real.includes('/')) return // máy test dùng PATH, bỏ qua nhánh này
  const bins = resolveFfmpegBins(real)
  assert.equal(bins.ffmpeg, real)
})

const HUNG_POV_SHOTS = [
  "High angle POV shot, camera gently moves diagonally from top to bottom. A 35mm lens with f/2.0 aperture creates a soft bokeh. Warm candlelight with high contrast creates sparkling highlights on the product label. Center composition with the Montes Alpha M wine bottle perfectly centered in the 9:16 frame. Subject 1's perspective looking down at the romantic candlelit table with rose petals, placing the intact wine bottle upright.",
  'Close-up POV shot, steady camera capturing the movement of hands. 50mm macro lens with f/2.8 aperture sharply focused on the bottle neck and crystal glass. Side golden lighting highlighting the shimmering deep red wine. Rule of thirds composition with the bottle neck and crystal glass at the lower intersection. Subject 1 pouring the wine smoothly from the intact Montes Alpha M bottle into the crystal glass.',
  'Medium close-up POV shot, camera pushes in slightly then pulls back. 35mm lens with f/2.2 aperture. Sparkling candlelight combined with subtle rim lighting highlighting the brand on the bottle. Balanced composition with the wine glass in the foreground center and the intact Montes Alpha M bottle standing in the background. Subject 1 raising the glass for a romantic toast.',
  'Static POV shot, locked-off camera for a smooth film ending. 35mm lens with f/2.5 aperture. Gentle candlelight washing over the entire table setting. Brand-focused composition with the Montes Alpha M wine bottle standing proudly and sharply in the master position. The final lingering moment showcasing the pristine, luxurious Montes Alpha M bottle closing the romantic scene.',
]

test('pov: 4 shot rượu vang của Hung đều nhận diện POV, nhân vật không xuất hiện', () => {
  for (const text of HUNG_POV_SHOTS) {
    assert.equal(isPovShotText(text), true, text.slice(0, 40))
    assert.equal(shotShowsCharacter({ promptH3: text }), false)
  }
  assert.equal(isPovShotText('Medium shot, the woman smiles at the camera and waves.'), false)
  assert.equal(shotShowsCharacter({ promptH3: 'Medium shot, the woman smiles at the camera.' }), true)
})

test('pov: prompt chấm take POV không đòi mặt nhân vật', () => {
  const povShot = { promptH3: HUNG_POV_SHOTS[1], camera: 'Close-up POV shot' } as Shot
  const prompt = buildScoreTakePrompt(povShot)
  assert.match(prompt, /góc nhìn thứ nhất/)
  assert.match(prompt, /không mặt hay toàn thân/)
  assert.doesNotMatch(prompt, /đúng người trong datasheet/)

  const normalShot = { promptH3: 'Medium shot, she dances facing the camera.', camera: 'static' } as Shot
  assert.match(buildScoreTakePrompt(normalShot), /đúng người trong datasheet/)
})

function loadApiTemplate() {
  return JSON.parse(readFileSync(join(appDir, 'workflows/10eros-api-v2.json'), 'utf8'))
}

const JOB = {
  promptH3: '<Subject 1> test',
  framesUsed: 48,
  firstFrameName: 'prj_S1_first.png',
  seed: 7,
  aspectRatio: '9:16' as const,
  filenamePrefix: 'video_factory/prj/S1_take1',
  stage2Upscale: true,
}

test('video api không RefMod: gỡ Loader + Apply, guider nối thẳng conditioning gốc', () => {
  const info = buildMockObjectInfo({ refmodFiles: ['VideoAiFactory_subject1.safetensors'] })
  const prepared = prepareVideoApi(loadApiTemplate(), info as never, { ...JOB })
  const api = prepared.conversion.api
  const types = Object.values(api).map((n) => n.class_type)
  assert.ok(!types.includes('MiniMaxH3RefModsLoader'), 'không còn Loader')
  assert.ok(!types.includes('MiniMaxH3RefModApply'), 'không còn Apply')
  assert.deepEqual(api['140:126'].inputs.conditioning, ['140:131', 0], 'guider nhận conditioning gốc của node sinh video')
})

test('video api có RefMod: node Apply thừa không ai dùng bị cắt, đường chính giữ nguyên', () => {
  const info = buildMockObjectInfo({ refmodFiles: ['VideoAiFactory_subject1.safetensors'] })
  const prepared = prepareVideoApi(loadApiTemplate(), info as never, {
    ...JOB,
    refmodFile: 'VideoAiFactory_subject1',
  })
  const api = prepared.conversion.api
  assert.ok(api['140:179'], 'Apply chính còn')
  assert.equal(api['140:180'], undefined, 'Apply thừa 140:180 bị cắt')
  assert.deepEqual(api['140:126'].inputs.conditioning, ['140:179', 0])
  assert.match(String(api['140:176'].inputs.mod_1), /^VideoAiFactory_subject1(\.safetensors)?$/)
  // Mọi link còn lại đều trỏ node tồn tại.
  for (const [id, n] of Object.entries(api)) {
    for (const v of Object.values(n.inputs ?? {})) {
      if (Array.isArray(v) && typeof v[0] === 'string') assert.ok(api[v[0]], `${id} -> ${v[0]} tồn tại`)
    }
  }
})

test('translate: prompt tiếng Việt được dịch qua Agent, tiếng Anh giữ nguyên', async () => {
  const { translateToEn, hasVietnamese } = await import('../electron/main/translate.ts')
  assert.equal(hasVietnamese('Góc POV từ trên cao'), true)
  assert.equal(hasVietnamese('High angle POV shot'), false)
  const out = await translateToEn('Góc POV từ trên cao', async () => 'High angle POV shot')
  assert.equal(out, 'High angle POV shot')
  const keep = await translateToEn('High angle POV shot', async () => 'không dùng')
  assert.equal(keep, 'High angle POV shot')
})

test('ffmpeg: ffmpegUsable phân biệt đường dẫn thật và tên trần không có trong PATH', async () => {
  const { ffmpegUsable } = await import('../electron/main/ffmpeg.ts')
  assert.equal(ffmpegUsable({ ffmpeg: '/khong/ton/tai/ffmpeg', ffprobe: 'ffprobe' }), false)
  assert.equal(ffmpegUsable({ ffmpeg: process.execPath, ffprobe: 'ffprobe' }), true)
})
