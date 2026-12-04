import assert from 'node:assert/strict'
import test from 'node:test'
import {
  durationDeviationSec,
  validateShot,
  validateShotPlan,
} from '../src/lib/pipeline/validate'
import type { ProjectParams, ScriptDoc, Shot } from '../src/lib/pipeline/types'

const params = { durationSec: 16, audioMode: 'cam' } as ProjectParams
const script = {} as ScriptDoc

function shot(id: string, framesUsed: number): Shot {
  return { id, framesUsed, promptH3: 'prompt', join: 'NEW_ANGLE', action: 'Nhân vật đứng yên nhìn máy rồi bắt đầu bước.' } as Shot
}

test('duration: nhiều shot cộng lại trong 2 giây thì đạt', () => {
  // 8 shot × 48 frame = 384 frame = 16s đúng mục tiêu.
  const shots = Array.from({ length: 8 }, (_, i) => shot(`S${i + 1}`, 48))
  assert.equal(durationDeviationSec(shots, 16), 0)
  assert.deepEqual(validateShotPlan(shots, script, params), [])
  // Lệch +1.5s vẫn đạt.
  const shots2 = [...shots.slice(0, 7), shot('S8', 84)]
  assert.equal(durationDeviationSec(shots2, 16), 1.5)
  assert.deepEqual(validateShotPlan(shots2, script, params), [])
})

test('duration: lệch từ 2 giây trở lên thì hỏng', () => {
  const shots = Array.from({ length: 8 }, (_, i) => shot(`S${i + 1}`, 54)) // 432 frame = 18s, lệch +2s
  const issues = validateShotPlan(shots, script, params)
  assert.equal(issues.length, 1)
  assert.match(issues[0].message, /lệch \+2 giây/)
})

test('duration: shot vượt 8 giây bị hỏng, đúng 8 giây đạt', () => {
  assert.equal(validateShot(shot('S1', 192), params).length, 0)
  const issues = validateShot(shot('S1', 193), params)
  assert.equal(issues.length, 1)
  assert.match(issues[0].message, /vượt trần 8 giây/)
})

test('duration: số shot tự do — 2 shot dài vẫn đạt nếu tổng khớp', () => {
  const shots = [shot('S1', 192), shot('S2', 192)] // 16s
  assert.deepEqual(validateShotPlan(shots, script, params), [])
})
