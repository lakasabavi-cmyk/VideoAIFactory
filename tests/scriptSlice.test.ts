import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SCRIPT_SUMMARY_MAX_CHARS,
  buildScriptSummary,
  estimateTokens,
  scriptSliceForCharacter,
  scriptSliceForConversion,
} from '../src/lib/pipeline/scriptSlice'
import type { ScriptDoc } from '../src/lib/pipeline/types'

function makeScript(beatCount = 3): ScriptDoc {
  return {
    title: 'Nhảy cùng mèo',
    logline: 'Cô gái nhảy cùng mèo trong phòng khách buổi sáng, mèo bắt chước từng động tác.',
    style: 'Đời thường, ấm áp',
    soundDesign: 'Nhạc pop nhẹ',
    beats: Array.from({ length: beatCount }, (_, i) => ({
      id: `beat-${i + 1}`,
      title: `Nhịp ${i + 1}`,
      durationSec: 4,
      camera: 'static wide',
      visual: `Cô gái thực hiện động tác số ${i + 1} cùng mèo bên cửa sổ nắng sớm, mèo giơ chân bắt chước.`,
      audio: 'tiếng nhạc',
      action: `Động tác ${i + 1}`,
    })),
    feasibility: { score: 9, verdict: 'lam_duoc', notes: ['khả thi'] },
  } as ScriptDoc
}

test('scriptSlice: tóm tắt giữ tiêu đề + nhịp và không vượt trần ~200 token', () => {
  const summary = buildScriptSummary(makeScript())
  assert.match(summary, /Nhảy cùng mèo/)
  assert.match(summary, /1\. Nhịp 1 \(4s\)/)
  assert.ok(summary.length <= SCRIPT_SUMMARY_MAX_CHARS)
  assert.ok(estimateTokens(summary) <= 200)
})

test('scriptSlice: kịch bản dài vẫn bị kẹp dưới trần ký tự', () => {
  const summary = buildScriptSummary(makeScript(30))
  assert.ok(summary.length <= SCRIPT_SUMMARY_MAX_CHARS, `dài ${summary.length}`)
})

test('scriptSlice: lát cắt chuyển thể bỏ feasibility, giữ trường chia shot', () => {
  const slice = scriptSliceForConversion(makeScript())
  assert.equal('feasibility' in slice, false)
  const beats = slice.beats as Record<string, unknown>[]
  assert.equal(beats[0].camera, 'static wide')
  assert.equal(beats[0].visual !== undefined, true)
  assert.ok(JSON.stringify(slice).length < JSON.stringify(makeScript()).length)
})

test('scriptSlice: lát cắt nhân vật chỉ giữ phần người/sinh vật', () => {
  const slice = scriptSliceForCharacter(makeScript())
  assert.equal('style' in slice, false)
  assert.equal('soundDesign' in slice, false)
  const beats = slice.beats as Record<string, unknown>[]
  assert.equal('camera' in beats[0], false)
  assert.equal('audio' in beats[0], false)
})
