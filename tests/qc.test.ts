import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseVisionScore,
  dialogueMatchScore,
  normalizeVietnamese,
  chooseBestTake,
  combinedTakeScore,
  fixTotalFrames,
} from '../src/lib/pipeline/qc'
import type { Shot, TakeRecord } from '../src/lib/pipeline/types'
import type { VisionScore } from '../src/lib/pipeline/qc'

test('qc: parseVisionScore kẹp điểm và yêu cầu pass + điểm >= 7', () => {
  assert.equal(parseVisionScore({ score: 9, pass: true, reasons: ['ok'] }).pass, true)
  assert.equal(parseVisionScore({ score: 6, pass: true, reasons: [] }).pass, false)
  assert.equal(parseVisionScore({ score: 9, pass: false, reasons: [] }).pass, false)
  assert.equal(parseVisionScore({ score: 99, pass: true, reasons: [] }).score, 10)
  assert.equal(parseVisionScore({ score: -3, pass: true, reasons: [] }).score, 0)
  assert.equal(parseVisionScore(null).pass, false)
  assert.equal(parseVisionScore('không phải json').score, 0)
})

test('qc: normalizeVietnamese bỏ dấu và dấu câu', () => {
  assert.equal(normalizeVietnamese('Đi thôi, mèo ơi!'), 'di thoi meo oi')
  assert.equal(normalizeVietnamese('Nhảy cùng tôi nhé?'), 'nhay cung toi nhe')
})

test('qc: dialogueMatchScore khớp thoại tiếng Việt', () => {
  assert.equal(dialogueMatchScore('Đi thôi, mèo ơi!', 'đi thôi mèo ơi'), 1)
  assert.equal(dialogueMatchScore('Nhảy cùng tôi nhé', 'Nhay cung toi nhe'), 1)
  const partial = dialogueMatchScore('Nhảy cùng tôi nhé mèo ơi', 'nhảy cùng tôi')
  assert.ok(partial > 0.5 && partial < 1, `partial=${partial}`)
  assert.equal(dialogueMatchScore('Đi thôi', 'hoàn toàn khác'), 0)
  assert.equal(dialogueMatchScore('Đi thôi', ''), 0)
})

const vs = (score: number): VisionScore => ({ score, pass: score >= 7, reasons: [] })

test('qc: combinedTakeScore — thoại trượt kéo điểm xuống', () => {
  assert.equal(combinedTakeScore(vs(9), undefined), 9)
  assert.equal(combinedTakeScore(vs(9), 1), 9.3)
  assert.ok(combinedTakeScore(vs(9), 0.2) <= 4)
})

function take(id: string, score: number, dialogueMatch?: number): TakeRecord {
  return { id, seed: 1, score, dialogueMatch }
}

test('qc: chooseBestTake chọn take điểm tổng cao nhất', () => {
  const best = chooseBestTake([take('t1', 7), take('t2', 9), take('t3', 8)])
  assert.equal(best?.id, 't2')
  // take.score đã là điểm tổng (runner ghi combinedTakeScore vào score)
  const withDialogue = chooseBestTake([
    { ...take('t1', combinedTakeScore(vs(9), 0.2), 0.2) },
    { ...take('t2', combinedTakeScore(vs(7.5), 1), 1) },
  ])
  assert.equal(withDialogue?.id, 't2', 'take thoại đúng thắng take đẹp nhưng sai thoại')
  assert.equal(chooseBestTake([]), null)
})

function shot(id: string, framesUsed: number): Shot {
  return {
    id,
    beatId: 'B1',
    framesUsed,
    join: 'NEW_ANGLE',
    sceneBlock: 'A',
    action: 'x',
    firstFrame: 'x',
    lastFrame: 'x',
    shotSize: 'toan_than',
    framingAngles: 'x',
    cameraMovements: 'x',
    compositionLens: { focalMm: 50, aperture: 'f/2.8', composition: 'x' },
    lightingColor: 'x',
    blocking: 'x',
    actionAxis: { axis: 'x', cameraSide: 'x', movementDirection: 'x', eyeline: 'x' },
    promptH3: 'x',
  }
}

test('qc: fixTotalFrames đưa tổng frame về đúng durationSec*24', () => {
  const shots = [shot('S1', 48), shot('S2', 24), shot('S3', 48), shot('S4', 24), shot('S5', 48)]
  const fixed = fixTotalFrames(shots, 384)
  assert.equal(fixed.reduce((a, s) => a + s.framesUsed, 0), 384)
  const shrunk = fixTotalFrames(shots, 192)
  assert.equal(shrunk.reduce((a, s) => a + s.framesUsed, 0), 192)
  for (const s of shrunk) {
    assert.ok(s.framesUsed >= 24 && s.framesUsed <= 119, `${s.id}=${s.framesUsed}`)
  }
  const grown = fixTotalFrames([shot('S1', 30)], 96)
  assert.equal(grown[0].framesUsed, 96)
})
