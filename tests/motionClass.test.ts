import assert from 'node:assert/strict'
import { test } from 'node:test'
import { StubAgent } from '../electron/main/agent/stub'
import {
  CAMERA_LED_IDEA_GUIDANCE,
  CONVERSION_OUTPUT_SCHEMA,
  H3_SIX_MODULE_GUIDANCE,
  SCRIPT_CONTINUITY_GUIDANCE,
} from '../src/lib/pipeline/agentPrompts'
import type { ProjectParams, ScriptDoc, Shot } from '../src/lib/pipeline/types'
import { coerceMotionClass, motionRouteNote, sixModuleWarnings, validateShot } from '../src/lib/pipeline/validate'

const params: ProjectParams = {
  videoKind: 'short',
  durationSec: 6,
  content: 'Cô gái bơi cùng đàn cá',
  genres: ['Đời thường'],
  aspectRatio: '9:16',
  audioMode: 'cam',
}

const script: ScriptDoc = {
  title: 'Bơi cùng đàn cá',
  logline: 'Cô gái bơi qua rạn san hô',
  beats: [
    { id: 'beat-1', title: 'Bơi', durationSec: 6, action: 'Cô gái bơi về phía trước, đàn cá theo sau' },
    { id: 'beat-2', title: 'Bơi tiếp', durationSec: 6, action: 'Cô gái bơi ngang qua hải quỳ' },
    { id: 'beat-3', title: 'Ngắm san hô', durationSec: 6, action: 'Cô gái bơi chậm lại ngắm rạn san hô' },
    { id: 'beat-4', title: 'Quay đầu', durationSec: 6, action: 'Cô gái quay đầu nhìn về phía máy' },
    { id: 'beat-5', title: 'Bơi xa', durationSec: 6, action: 'Cô gái bơi xa dần về phía ánh sáng' },
  ],
  feasibility: { verdict: 'lam_duoc', score: 14, notes: [] },
}

function shotWith(motionClass: Shot['motionClass']): Shot {
  return {
    id: 'S1',
    framesUsed: 144,
    join: 'NEW_ANGLE',
    action: 'Cô gái bơi về phía trước, tay quạt nhẹ',
    promptH3: '<Subject 1> swims forward. Avoid: extra people.',
    motionClass,
  }
}

test('cấu trúc 6 mô-đun: guidance có đủ 6 mô-đun theo thứ tự và khóa nhận diện bằng tag Subject', () => {
  const modules = [
    '1. SPECS',
    '2. MATERIAL ROLES',
    '3. SUBJECT + ACTION',
    '4. CAMERA',
    '5. TEXTURE + EMOTION',
    '6. SOUND',
  ]
  let last = -1
  for (const b of modules) {
    const idx = H3_SIX_MODULE_GUIDANCE.indexOf(b)
    assert.ok(idx > last, `mô-đun "${b}" phải xuất hiện theo đúng thứ tự`)
    last = idx
  }
  // Mô-đun chỉ khóa độ đầy đủ và thứ tự, nội dung là sáng tạo của Agent.
  assert.match(H3_SIX_MODULE_GUIDANCE, /lock completeness and order only/)
  // Phân công素材: RefMod = nhận diện, frame đầu = trạng thái đầu,
  // frame cuối = trạng thái cuối; chữ chỉ viết phần thay đổi.
  assert.match(H3_SIX_MODULE_GUIDANCE, /RefMod carries identity/)
  assert.match(H3_SIX_MODULE_GUIDANCE, /first frame carries the start state/)
  assert.match(H3_SIX_MODULE_GUIDANCE, /adds only what changes over time/)
  // Nhận diện nằm ở RefMod: chỉ tag Subject + wardrobe, không tả mặt/tóc/nốt ruồi.
  assert.match(H3_SIX_MODULE_GUIDANCE, /ONLY the <Subject N> tag/)
  assert.match(H3_SIX_MODULE_GUIDANCE, /never re-describe face, hair, mole/)
  // Hành động viết quá trình nhìn thấy, không viết kết luận trừu tượng.
  assert.match(H3_SIX_MODULE_GUIDANCE, /visible process in one causal flow/)
  assert.match(H3_SIX_MODULE_GUIDANCE, /never as an abstract conclusion/)
  // Máy quay: loại + biên độ + tốc độ; gần trước – xa sau cho shot dài.
  assert.match(H3_SIX_MODULE_GUIDANCE, /movement type \+ amplitude \+ speed/)
  assert.match(H3_SIX_MODULE_GUIDANCE, /face first, world after/)
  assert.match(H3_SIX_MODULE_GUIDANCE, /6 seconds or longer/)
  // Mô-đun tiếng luôn phải giao代; project câm kết "no background music".
  assert.match(H3_SIX_MODULE_GUIDANCE, /always state sound/)
  assert.match(H3_SIX_MODULE_GUIDANCE, /no background music, no dialogue/)
  // Phạm vi motionClass giữ nguyên: nhẹ là vùng chữ điều khiển được.
  assert.match(H3_SIX_MODULE_GUIDANCE, /"light" = continuous gentle motion/)
  // Máy-quay-dẫn-dắt mặc định: máy chuyển động nhiều hơn nhân vật,
  // nhân vật đúng một hành động đơn giản.
  assert.match(H3_SIX_MODULE_GUIDANCE, /Camera-led by default/)
  assert.match(H3_SIX_MODULE_GUIDANCE, /exactly one simple action/)
  // Shot phức tạp: hành động nhân vật tối giản, máy + frame gánh shot.
  assert.match(H3_SIX_MODULE_GUIDANCE, /keep the character's action minimal/)
  assert.match(H3_SIX_MODULE_GUIDANCE, /first\/last frames carry the shot/)
})

test('sixModuleWarnings: thiếu mô-đun tiếng và lệch thời lượng mở đầu chỉ cảnh báo', () => {
  const ok: Shot = {
    id: 'S1',
    framesUsed: 96,
    join: 'NEW_ANGLE',
    promptH3:
      '4 seconds, live-action. <Subject 1> walks forward as the camera tracks backward at slow speed. Soft morning light. Gentle ambient sound, no background music, no dialogue.',
    motionClass: 'light',
  }
  assert.deepEqual(sixModuleWarnings([ok], params), [])

  const noSound: Shot = { ...ok, id: 'S2', promptH3: '4 seconds, live-action. <Subject 1> walks forward.' }
  const w1 = sixModuleWarnings([noSound], params)
  assert.equal(w1.length, 1)
  assert.match(w1[0], /thiếu mô-đun tiếng/)

  const noSpecs: Shot = {
    ...ok,
    id: 'S3',
    promptH3: '<Subject 1> walks forward. Ambient sound, no background music.',
  }
  const w2 = sixModuleWarnings([noSpecs], params)
  assert.equal(w2.length, 1)
  assert.match(w2[0], /thiếu mô-đun thông số mở đầu/)

  const mismatch: Shot = {
    ...ok,
    id: 'S4',
    promptH3: '8 seconds, live-action. <Subject 1> walks forward. Ambient sound, no background music.',
  }
  const w3 = sixModuleWarnings([mismatch], params)
  assert.equal(w3.length, 1)
  assert.match(w3[0], /lệch thời lượng shot 4\.00 giây/)

  // Prompt trống đã có issue riêng ở validateShot — không cảnh báo trùng.
  const blank: Shot = { ...ok, id: 'S5', promptH3: '' }
  assert.deepEqual(sixModuleWarnings([blank], params), [])
})

test('nguyên tắc máy-quay-dẫn-dắt: Step 1 đánh dấu không loại, kịch bản có logic liên tục', () => {
  assert.match(CAMERA_LED_IDEA_GUIDANCE, /camera-led videos/)
  assert.match(CAMERA_LED_IDEA_GUIDANCE, /do not reject them, mark them cameraLed=false/)
  assert.match(SCRIPT_CONTINUITY_GUIDANCE, /appears only after the action that creates it/)
  assert.match(SCRIPT_CONTINUITY_GUIDANCE, /the cat sleeps only after eating/)
  assert.match(SCRIPT_CONTINUITY_GUIDANCE, /Every beat must state its camera idea/)
})

test('motionRouteNote: shot complex được ghi chú ứng viên đường Motion, không complex thì null', () => {
  assert.equal(motionRouteNote([shotWith('light'), shotWith('light')]), null)
  const note = motionRouteNote([shotWith('light'), { ...shotWith('complex'), id: 'S2' }])
  assert.match(note ?? '', /S2/)
  assert.match(note ?? '', /ứng viên đường Motion/)
  assert.match(note ?? '', /máy quay \+ first\/last frame gánh shot/)
})

test('schema chuyển thể yêu cầu Agent gắn motionClass cho từng shot', () => {
  assert.match(CONVERSION_OUTPUT_SCHEMA, /"motionClass":"light\|complex"/)
})

test('coerceMotionClass: giá trị đúng giữ nguyên, thiếu/sai ép về light kèm cảnh báo', () => {
  assert.deepEqual(coerceMotionClass('S1', 'light'), { motionClass: 'light' })
  assert.deepEqual(coerceMotionClass('S2', 'complex'), { motionClass: 'complex' })

  const missing = coerceMotionClass('S3', undefined)
  assert.equal(missing.motionClass, 'light')
  assert.match(missing.warning ?? '', /S3/)
  assert.match(missing.warning ?? '', /ép về "light"/)

  const wrong = coerceMotionClass('S4', 'medium')
  assert.equal(wrong.motionClass, 'light')
  assert.match(wrong.warning ?? '', /medium/)
})

test('validator: motionClass sai bị bắt lỗi, light/complex/thiếu đều qua', () => {
  assert.deepEqual(validateShot(shotWith('light'), params), [])
  assert.deepEqual(validateShot(shotWith('complex'), params), [])
  assert.deepEqual(validateShot(shotWith(undefined), params), [])

  const bad = validateShot(shotWith('fast' as never), params)
  assert.equal(bad.length, 1)
  assert.equal(bad[0].field, 'motionClass')
})

test('stub convertScript: mọi shot mẫu mang motionClass light', async () => {
  const agent = new StubAgent()
  const shots = await agent.convertScript(script, params)
  assert.ok(shots.length > 0)
  for (const s of shots) assert.equal(s.motionClass, 'light')
})
