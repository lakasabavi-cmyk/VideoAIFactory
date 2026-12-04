import assert from 'node:assert/strict'
import { test } from 'node:test'
import { StubAgent } from '../electron/main/agent/stub'
import { splitBatches } from '../src/lib/pipeline/batch'
import { estimateScale, genFramesFor } from '../src/lib/pipeline/estimate'
import { decideHealth } from '../src/lib/pipeline/health'
import { buildH3Prompt } from '../src/lib/pipeline/prompt'
import {
  markShotDone,
  markShotRunning,
  nextPendingShot,
  requestPause,
  resume,
  stopNow,
} from '../src/lib/pipeline/state'
import {
  DEFAULT_HEALTH_RULES,
  type ProjectParams,
  type ProjectState,
  type Shot,
} from '../src/lib/pipeline/types'
import { validateShotPlan } from '../src/lib/pipeline/validate'

const params: ProjectParams = {
  videoKind: 'short',
  durationSec: 16,
  content: 'Cô gái đạp xe ven hồ buổi sáng',
  genres: ['Đạp xe', 'Đời thường'],
  aspectRatio: '9:16',
  audioMode: 'cam',
}

async function stubPlan(p: ProjectParams = params) {
  const agent = new StubAgent()
  const ideas = await agent.suggestIdeas(p)
  const { analysis } = await agent.analyzeIdea(ideas[0].summary, p)
  const script = await agent.writeScript(ideas[0].summary, analysis, p)
  const withPrompts = await agent.convertScript(script, p)
  const shots = withPrompts
  return { ideas, script, shots: withPrompts }
}

test('ước lượng quy mô: 16s short', () => {
  const e = estimateScale(params)
  assert.equal(e.totalFrames, 384)
  assert.ok(e.estimatedShots >= 4 && e.estimatedShots <= 6)
  assert.ok(e.estimatedRenderMinutes > 0)
  assert.equal(e.needsSplitWarning, false)
})

test('ước lượng quy mô: phim dài cảnh báo chia phần', () => {
  const e = estimateScale({ ...params, videoKind: 'phim_ngan', durationSec: 600 })
  assert.equal(e.needsSplitWarning, true)
})

test('genFramesFor theo mức 17n+5', () => {
  assert.equal(genFramesFor(48), 56)
  assert.equal(genFramesFor(96), 107)
  assert.equal(genFramesFor(119), 124)
})

test('stub end-to-end: ý tưởng -> kịch bản -> shot plan hợp lệ', async () => {
  const { ideas, script, shots } = await stubPlan()
  assert.ok(ideas.length >= 3)
  assert.equal(script.beats.length, 5)
  const issues = validateShotPlan(shots, script, params)
  assert.deepEqual(issues, [])
  const total = shots.reduce((a, s) => a + s.framesUsed, 0)
  assert.equal(total, 384)
  for (const s of shots) assert.ok(s.promptH3 && s.promptH3.includes('<Subject 1>'))
})

test('validator bắt thiếu trường và frame vượt trần 8 giây', async () => {
  const { script, shots } = await stubPlan()
  const bad: Shot[] = shots.map((s) => ({ ...s }))
  bad[0] = { ...bad[0], promptH3: '', framesUsed: 200 }
  const issues = validateShotPlan(bad, script, params)
  assert.ok(issues.some((i) => i.field === 'promptH3'))
  assert.ok(issues.some((i) => i.field === 'framesUsed'))
})

test('validator: Step 3 không bắt mô tả khung mở đầu/kết thúc (Step 7.0 suy khung từ hành động)', async () => {
  const { script, shots } = await stubPlan()
  // Shot không mang mô tả khung nào vẫn hợp lệ — Step 3 chỉ ra hướng
  // quay + hành động + prompt video, tránh đốt token hai lần.
  assert.deepEqual(validateShotPlan(shots, script, params), [])
  for (const s of shots) {
    assert.ok(!('firstFrame' in s) && !('lastFrame' in s), `shot ${s.id} không mang mô tả khung`)
  }
  // Shot FL2VA_LOCK cũng không cần mô tả khung kết thúc ở Step 3.
  const fl = shots.map((s) => ({ ...s }))
  fl[0] = { ...fl[0], join: 'FL2VA_LOCK' }
  assert.deepEqual(validateShotPlan(fl, script, params), [])
})

test('validator: không chấm ống kính/trục của Agent, chỉ khóa thao tác', async () => {
  const { script, shots } = await stubPlan()
  const bad = shots.map((s) => ({ ...s }))
  bad[0] = { ...bad[0], lens: '35mm cận mặt' }
  bad[1] = { ...bad[1], actionAxis: 'trục ngang, phải sang trái' }
  const issues = validateShotPlan(bad, script, params)
  assert.deepEqual(issues, [])
})

test('thoại: câu dài quá 24 chữ bị bắt', async () => {
  const p: ProjectParams = { ...params, audioMode: 'thoai' }
  const { script, shots } = await stubPlan(p)
  const bad = shots.map((s) => ({ ...s }))
  bad[1] = {
    ...bad[1],
    dialogue: { speaker: 'Subject 1', line: 'một hai ba bốn năm sáu bảy tám chín mười mười một mười hai mười ba mười bốn mười lăm mười sáu mười bảy mười tám mười chín hai mươi hai mốt hai hai hai ba hai bốn hai lăm' },
  }
  const issues = validateShotPlan(bad, script, p)
  assert.ok(issues.some((i) => i.field === 'dialogue'))
  // Bản gốc stub phải hợp lệ
  assert.deepEqual(validateShotPlan(shots, script, p), [])
})

test('chia batch: ví dụ 5 shot thành 3 batch theo khối cảnh', async () => {
  const { shots } = await stubPlan()
  const batches = splitBatches(shots)
  assert.equal(batches.length, 3)
  assert.deepEqual(batches[0].shotIds, ['S1', 'S2'])
  assert.deepEqual(batches[1].shotIds, ['S3', 'S4'])
  assert.deepEqual(batches[2].shotIds, ['S5'])
})

test('chia batch: trần 6 shot', async () => {
  const { shots } = await stubPlan()
  const many: Shot[] = []
  for (let i = 0; i < 14; i++) {
    many.push({ ...shots[i % shots.length], id: `X${i}`, join: 'NEW_ANGLE', sceneBlock: 'a' })
  }
  const batches = splitBatches(many)
  for (const b of batches) assert.ok(b.shotIds.length <= 6)
})

test('health: ngưỡng cứng ngắt job', () => {
  const d = decideHealth(
    { tempC: 86, continuousBusySec: 600, sessionBusySec: 600, phase: 'mid_shot', restingSec: 0 },
    DEFAULT_HEALTH_RULES
  )
  assert.equal(d.action, 'interrupt_now')
})

test('health: ngưỡng mềm kết thúc shot rồi nghỉ', () => {
  const d = decideHealth(
    { tempC: 79, continuousBusySec: 600, sessionBusySec: 600, phase: 'mid_shot', restingSec: 0 },
    DEFAULT_HEALTH_RULES
  )
  assert.equal(d.action, 'finish_current_then_rest')
})

test('health: giữa batch nghỉ đến khi mát và đủ 5 phút', () => {
  const hot = decideHealth(
    { tempC: 65, continuousBusySec: 2400, sessionBusySec: 2400, phase: 'between_batches', restingSec: 400 },
    DEFAULT_HEALTH_RULES
  )
  assert.equal(hot.action, 'rest')
  const cool = decideHealth(
    { tempC: 55, continuousBusySec: 2400, sessionBusySec: 2400, phase: 'between_batches', restingSec: 400 },
    DEFAULT_HEALTH_RULES
  )
  assert.equal(cool.action, 'run')
})

test('health: hết ngân sách phiên dừng êm', () => {
  const d = decideHealth(
    { tempC: 50, continuousBusySec: 0, sessionBusySec: 4 * 3600, phase: 'between_shots', restingSec: 0 },
    DEFAULT_HEALTH_RULES
  )
  assert.equal(d.action, 'stop_session')
})

test('health: không đọc được nhiệt vẫn nghỉ theo thời gian', () => {
  const d = decideHealth(
    { tempC: null, continuousBusySec: 2400, sessionBusySec: 2400, phase: 'between_batches', restingSec: 60 },
    DEFAULT_HEALTH_RULES
  )
  assert.equal(d.action, 'rest')
})

function makeState(shots: Shot[]): ProjectState {
  const batches = splitBatches(shots)
  const shotStates: ProjectState['shotStates'] = {}
  for (const s of shots) shotStates[s.id] = { shotId: s.id, status: 'pending', takes: [] }
  return {
    projectId: 'test',
    createdAt: '',
    updatedAt: '',
    params,
    idea: { text: 'x', source: 'user' },
    stage: 'render',
    runStatus: 'running',
    shots,
    batches,
    currentBatchIndex: 0,
    shotStates,
    gpuBusySecThisSession: 0,
    warnings: [],
  }
}

test('pause/resume: chạy tiếp đúng shot chưa xong', async () => {
  const { shots } = await stubPlan()
  let st = makeState(shots)
  st = markShotRunning(st, 'S1')
  st = markShotDone(st, 'S1', { id: 'take-S1-1', seed: 1, score: 9 }, 300)
  st = requestPause(st)
  assert.equal(st.runStatus, 'paused')
  st = resume(st)
  const np = nextPendingShot(st)
  assert.equal(np?.shotId, 'S2')
  assert.equal(np?.batchIndex, 0)
})

test('stop-now: shot đang chạy quay về pending', async () => {
  const { shots } = await stubPlan()
  let st = makeState(shots)
  st = markShotRunning(st, 'S3')
  st = stopNow(st)
  assert.equal(st.shotStates['S3'].status, 'pending')
  assert.equal(nextPendingShot(st)?.shotId, 'S1')
})

test('prompt H3 không tả nhận diện, có chi tiết quay phim', async () => {
  const { shots } = await stubPlan()
  const p = buildH3Prompt(shots[0], params)
  assert.ok(p.includes('<Subject 1>'))
  assert.ok(!/mole|beauty mark|long black hair/i.test(p))
  assert.ok(p.includes('50mm'))
})

import { cleanIdea, ideaIssues } from '../src/lib/pipeline/ideas'

test('ideas: cleanIdea chỉ cắt khoảng trắng, giữ nguyên văn của Agent', () => {
  const cleaned = cleanIdea({ id: 'i1', title: '  Gió trêu  ', hook: 'Khăn  bay', summary: 'Một cô gái đạp xe thong thả (gió hất mũ).', grounded: false } as never)
  assert.equal(cleaned.title, 'Gió trêu')
  assert.equal(cleaned.summary, 'Một cô gái đạp xe thong thả (gió hất mũ).')
})

test('ideas: QC cấu trúc bắt thiếu trường và trùng tiêu đề, không chấm văn', () => {
  const bad = [
    { id: 'i1', title: 'Ý một', hook: 'hook', summary: 'Câu chuyện một.', grounded: false },
    { id: 'i2', title: 'Ý một', hook: '', summary: 'Câu chuyện hai.', grounded: false },
  ] as never[]
  const issues = ideaIssues(bad as never)
  assert.ok(issues.some((x) => x.includes('ít nhất 3')))
  assert.ok(issues.some((x) => x.includes('thiếu hook')))
  assert.ok(issues.some((x) => x.includes('trùng tiêu đề')))
})

test('stub: ý tưởng theo nội dung người dùng, không khóa đạp xe, không ngoặc đơn', async () => {
  const { StubAgent } = await import('../electron/main/agent/stub')
  const agent = new StubAgent()
  const ideas = await agent.suggestIdeas({
    videoKind: 'short', durationSec: 16,
    content: 'Cô gái trẻ người Việt Nam nhảy cùng một con mèo',
    genres: ['Nhảy', 'Hài hước'], aspectRatio: '9:16', audioMode: 'cam', character: '', setting: '',
  } as never)
  for (const i of ideas) {
    assert.ok(!i.summary.includes('('), 'summary không có ngoặc đơn')
    assert.ok(!i.summary.toLowerCase().includes('đạp xe'), 'không tự biến thành đạp xe')
    assert.ok(i.summary.includes('nhảy cùng một con mèo'), 'giữ đúng nội dung người dùng nhập')
  }
  assert.deepEqual(ideaIssues(ideas as never), [])
})

import { currentPipelineStage, progressPercent, stageStatus } from '../src/lib/pipeline/state'

test('pipeline: duyệt ý tưởng vào bước kịch bản trước, chưa render', () => {
  const base = { batches: [], shotStates: {}, datasheet: [] } as never
  const scriptStage = { ...(base as object), stage: 'script' } as never
  assert.equal(currentPipelineStage(scriptStage), 'script')
  assert.equal(stageStatus(scriptStage, 'idea'), 'done')
  assert.equal(stageStatus(scriptStage, 'render'), 'pending')
  assert.ok(progressPercent(scriptStage) < 20)
  const renderStage = {
    ...(base as object), stage: 'render',
    batches: [{ id: 'b1', shotIds: ['S1', 'S2'], estimatedMinutes: 10 }],
    shotStates: { S1: { shotId: 'S1', status: 'done', takes: [] }, S2: { shotId: 'S2', status: 'pending', takes: [] } },
  } as never
  assert.equal(progressPercent(renderStage), 71)
  assert.equal(stageStatus(renderStage, 'datasheet'), 'done')
})
