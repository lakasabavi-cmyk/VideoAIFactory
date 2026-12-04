import assert from 'node:assert/strict'
import test from 'node:test'
import { keyframeKindsForShot, shotsMissingFirstFrames } from '../electron/main/pipelineRunner'
import type { JoinKind, ProjectState, Shot } from '../src/lib/pipeline/types'

function shot(id: string, join: JoinKind): Shot {
  return { id, join } as Shot
}

test('step7: mọi shot đều có first frame ở Step 7, FL2VA thêm last', () => {
  assert.deepEqual(keyframeKindsForShot(shot('S1', 'NEW_ANGLE')), ['first'])
  assert.deepEqual(keyframeKindsForShot(shot('S2', 'CONTINUE')), ['first'])
  assert.deepEqual(keyframeKindsForShot(shot('S3', 'FL2VA_LOCK')), ['first', 'last'])
})

test('step7: thứ tự shot không ảnh hưởng — S2 vẫn được first frame', () => {
  const shots = [shot('S1', 'NEW_ANGLE'), shot('S2', 'NEW_ANGLE'), shot('S3', 'CONTINUE')]
  assert.equal(shots.filter((s) => keyframeKindsForShot(s).includes('first')).length, 3)
})

test('step8 gate: shot thiếu first frame bị liệt kê để chặn render', () => {
  const state = {
    shots: [shot('S1', 'NEW_ANGLE'), shot('S2', 'CONTINUE'), shot('S3', 'NEW_ANGLE')],
    keyframes: {
      S1: { first: 'keyframes/S1_first.png' },
      S2: { first: 'keyframes/S2_first.png' },
    },
  } as unknown as ProjectState
  const exists = (rel: string) => rel === 'keyframes/S1_first.png'
  assert.deepEqual(shotsMissingFirstFrames(state, exists), ['S2', 'S3'])
  assert.deepEqual(
    shotsMissingFirstFrames(state, () => true),
    ['S3']
  )
})
