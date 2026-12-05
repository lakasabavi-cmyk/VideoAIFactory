import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { GeminiAgent } from '../electron/main/agent/gemini'
import { bumpAgentCacheSalt, initAgentCache } from '../electron/main/agentCache'
import { AgentUsageTracker } from '../electron/main/agentUsage'
import { parseTrendSlice } from '../src/lib/pipeline/trendSlice'

const cfg = {
  providerId: 'gemini',
  apiKey: 'test-key',
  model: 'gemini-3.8-flash',
  apiUrl: 'https://example.invalid/v1beta',
}

function okResponse(text: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
    text: async () => '',
  }
}

function errResponse(status: number) {
  return {
    ok: false,
    status,
    json: async () => ({}),
    text: async () => JSON.stringify({ error: { code: status, message: 'high demand', status: 'UNAVAILABLE' } }),
  }
}

test('gemini: 503 model chính thì tự chuyển dự phòng và thành công', async () => {
  const calls: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url))
    if (String(url).includes('gemini-3.8-flash')) return errResponse(503)
    return okResponse('[{"id":"idea-1","title":"T","hook":"H","summary":"S","whyTrend":"W","characterHint":"C","settingHint":"B"}]')
  }) as never
  try {
    const agent = new GeminiAgent(cfg as never, { sleep: async () => {} })
    const ideas = await agent.suggestIdeas({
      videoKind: 'short', durationSec: 16, content: 'nhảy cùng mèo',
      genres: ['Nhảy'], aspectRatio: '9:16', audioMode: 'cam', character: '', setting: '',
    } as never)
    assert.equal(ideas.length, 1)
    assert.ok(calls.some((u) => u.includes('gemini-3.5-flash-lite')))
  } finally {
    globalThis.fetch = orig
  }
})

test('gemini: cả hai model 503 thì thử lại nhiều vòng rồi báo quá tải rõ ràng', async () => {
  let count = 0
  const orig = globalThis.fetch
  globalThis.fetch = (async () => {
    count++
    return errResponse(503)
  }) as never
  try {
    const agent = new GeminiAgent(cfg as never, { sleep: async () => {} })
    await assert.rejects(
      agent.suggestIdeas({
        videoKind: 'short', durationSec: 16, content: 'x',
        genres: ['Nhảy'], aspectRatio: '9:16', audioMode: 'cam', character: '', setting: '',
      } as never),
      /chưa trả lời được/,
    )
    assert.ok(count >= 3, `phải thử ít nhất 3 lần (chính, dự phòng, chính), thực tế ${count}`)
  } finally {
    globalThis.fetch = orig
  }
})

test('stub: kịch bản không người thì Step 4 bypass RefMod', async () => {
  const { StubAgent } = await import('../electron/main/agent/stub')
  const agent = new StubAgent()
  const script = {
    title: 'Sóng biển', logline: 'Sóng vỗ bờ đá lúc bình minh',
    beats: [{ id: 'beat-1', title: 'Mở', action: 'Sóng biển vỗ vào bờ đá, bọt trắng tung lên.' }],
    feasibility: { verdict: 'lam_duoc', score: 15, notes: [] },
  } as never
  const noHuman = await agent.needsConsistentCharacter(script, { character: '' } as never)
  assert.equal(noHuman.value, false)
  const withHuman = await agent.needsConsistentCharacter(script, { character: 'Cô gái trẻ' } as never)
  assert.equal(withHuman.value, true)
})

test('refmod: liệt kê LoRA có sẵn từ combo loader', async () => {
  const { refmodLoaderOptions } = await import('../electron/main/refmod')
  const info = {
    MiniMaxH3RefModsLoader: {
      input: { required: { slot1: [['(none)', 'koc_cua_toi.safetensors', 'san_pham.safetensors'], {}] } },
    },
  } as never
  assert.deepEqual(refmodLoaderOptions(info), ['koc_cua_toi.safetensors', 'san_pham.safetensors'])
})

test('meta: gọi Chat Completions api.meta.ai và đọc choices[0].message.content', async () => {
  const { MetaAgent } = await import('../electron/main/agent/meta')
  const calls: { url: string; body: string; auth: string }[] = []
  const origFetch = globalThis.fetch
  globalThis.fetch = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    calls.push({ url: String(url), body: init.body, auth: init.headers.Authorization })
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '[{"id":"idea-1","title":"T","hook":"H","summary":"S","whyTrend":"W"}]' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as never
  try {
    const agent = new MetaAgent({
      providerId: 'meta',
      apiKey: 'test-key',
      model: 'muse-spark-1.3',
      apiUrl: 'https://api.meta.ai/v1',
    })
    const ideas = await agent.suggestIdeas({
      videoKind: 'short', durationSec: 16, content: 'rượu vang', genres: ['Quảng cáo'],
      aspectRatio: '9:16', audioMode: 'cam',
    })
    assert.equal(ideas.length, 1)
    assert.equal(ideas[0].grounded, false)
    assert.ok(calls[0].url.endsWith('/chat/completions'))
    assert.equal(calls[0].auth, 'Bearer test-key')
    assert.ok(calls[0].body.includes('muse-spark-1.3'))
  } finally {
    globalThis.fetch = origFetch
  }
})

test('prompt tùy chỉnh trong Cài đặt được dùng thay prompt mặc định', async () => {
  const { MetaAgent } = await import('../electron/main/agent/meta')
  const bodies: string[] = []
  const origFetch = globalThis.fetch
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(init.body)
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"product":"P","ideas":[{"trend":"T1","idea":"I1","message":"M1"},{"trend":"T2","idea":"I2","message":"M2"},{"trend":"T3","idea":"I3","message":"M3"}]}' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as never
  try {
    const agent = new MetaAgent({
      providerId: 'meta',
      apiKey: 'test-key',
      model: 'muse-spark-1.3',
      apiUrl: 'https://api.meta.ai/v1',
      prompts: { suggestIdeas: 'PROMPT RIENG CUA HUNG cho video {theLoai} {chuDe}' },
    })
    const ideas = await agent.suggestIdeas({
      videoKind: 'short', durationSec: 16, content: 'rượu vang', genres: ['Quảng cáo'],
      aspectRatio: '9:16', audioMode: 'cam',
    })
    assert.ok(bodies[0].includes('PROMPT RIENG CUA HUNG cho video Quảng cáo about rượu vang'))
    assert.equal(ideas.length, 3)
    assert.equal(ideas[0].title, 'T1')
    assert.equal(ideas[0].productNote, 'P')
  } finally {
    globalThis.fetch = origFetch
  }
})

test('gemini kho trend: ý tưởng bám trend có bằng chứng thì grounded, trend ngoài kho thì không', async () => {
  const bodies: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(init.body)
    return okResponse(JSON.stringify({
      product: 'Kênh AI',
      ideas: [
        { trend: 'AI colored sweater photo', gap: 'Chưa ai làm bản Việt kèm hóa đơn thật', angle: 'Thử trực tiếp trên ảnh của mình', idea: 'Thử áo len màu bằng AI', message: 'Đẹp mà không cần mua' },
        { trend: 'Trend Agent tự bịa', gap: 'g', angle: 'a', idea: 'Ý tưởng ngoài kho', message: 'm' },
        { trend: 'Trend không bằng chứng', gap: 'g2', angle: 'a2', idea: 'Ý tưởng thiếu nguồn', message: 'm2' },
      ],
    }))
  }) as never
  try {
    const slice = parseTrendSlice(JSON.stringify({
      trends: [
        { topic: 'AI colored sweater photo', group: 2, base_score: 12.5, velocity: 1.8, sources: ['nextbig'], evidence_urls: ['https://example.com/a'] },
        { topic: 'Trend không bằng chứng', group: 1, base_score: 3, velocity: 0.9, sources: ['rss'], evidence_urls: [] },
      ],
    }))
    const agent = new GeminiAgent(cfg as never, { sleep: async () => {} })
    const ideas = await agent.suggestIdeas({
      videoKind: 'short', durationSec: 16, content: 'kênh AI thực hành',
      genres: ['AI'], aspectRatio: '9:16', audioMode: 'cam', character: '', setting: '',
    } as never, slice)
    assert.equal(ideas.length, 3)
    assert.equal(ideas[0].grounded, true)
    assert.equal(ideas[0].trendGroup, 2)
    assert.equal(ideas[0].sourceTrend, 'AI colored sweater photo')
    assert.match(ideas[0].gapNote ?? '', /hóa đơn/)
    assert.equal(ideas[1].grounded, false, 'trend ngoài kho không được đánh dấu có nguồn')
    assert.equal(ideas[1].trendGroup, undefined)
    assert.equal(ideas[2].grounded, false, 'trend trong kho nhưng thiếu URL bằng chứng')
    // Prompt gửi đi chứa lát cắt kho và không kèm tool tìm kiếm.
    assert.match(bodies[0], /Trend warehouse slice/)
    assert.ok(!bodies[0].includes('google_search'), 'kho trend là nguồn, không tìm kiếm thêm')
  } finally {
    globalThis.fetch = orig
  }
})

test('gemini: thinkingLevel theo step và thoughtsTokenCount vào nhật ký usage', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vaf-agent-'))
  const bodies: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(init.body)
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: '{"analysis":"A","risks":["R"]}' }] } }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, thoughtsTokenCount: 33, cachedContentTokenCount: 10 },
      }),
      text: async () => '',
    }
  }) as never
  try {
    initAgentCache(dir)
    bumpAgentCacheSalt()
    const usage = new AgentUsageTracker()
    const agent = new GeminiAgent(cfg as never, { sleep: async () => {}, usage })
    await agent.analyzeIdea('ý tưởng', {
      videoKind: 'short', durationSec: 16, content: 'x', genres: [], aspectRatio: '9:16', audioMode: 'cam',
    } as never)
    assert.match(bodies[0], /"thinkingLevel":"MEDIUM"/)
    assert.match(bodies[0], /"maxOutputTokens":32768/)
    const drained = usage.drain()
    assert.equal(drained.length, 1)
    assert.equal(drained[0].thoughtsTokens, 33)
    assert.equal(drained[0].promptTokens, 100)
    assert.equal(drained[0].cacheHit, false)
  } finally {
    globalThis.fetch = orig
    await rm(dir, { recursive: true, force: true })
  }
})

test('gemini: lượt gọi y hệt trúng đệm kết quả, không gọi mạng lần hai', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vaf-agent-'))
  let fetchCount = 0
  const orig = globalThis.fetch
  globalThis.fetch = (async () => {
    fetchCount++
    return okResponse('{"analysis":"A","risks":[]}')
  }) as never
  try {
    initAgentCache(dir)
    bumpAgentCacheSalt()
    const usage = new AgentUsageTracker()
    const agent = new GeminiAgent(cfg as never, { sleep: async () => {}, usage })
    const params = {
      videoKind: 'short', durationSec: 16, content: 'x', genres: [], aspectRatio: '9:16', audioMode: 'cam',
    } as never
    const first = await agent.analyzeIdea('ý tưởng đệm', params)
    const second = await agent.analyzeIdea('ý tưởng đệm', params)
    assert.deepEqual(second, first)
    assert.equal(fetchCount, 1, 'lần hai phải lấy từ đệm')
    const drained = usage.drain()
    assert.equal(drained.length, 2)
    assert.equal(drained[1].cacheHit, true)
    assert.equal(drained[1].promptTokens, 0)
  } finally {
    globalThis.fetch = orig
    await rm(dir, { recursive: true, force: true })
  }
})

test('gemini convertScript: chuẩn hóa frame theo durationSec và kèm Avoid từ negative constraints', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vaf-agent-'))
  const bodies: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(init.body)
    return okResponse(JSON.stringify([
      {
        id: 'S1', beatId: 'beat-1', durationSec: 3, join: 'NEW_ANGLE',
        action: 'Cô gái giơ tay chào mèo',
        motionClass: 'light',
        prompt: 'A young woman waves at her cat in a sunlit living room, static camera.',
        negativeConstraints: 'extra people, readable text',
      },
      {
        id: 'S2', beatId: 'beat-2', framesUsed: 500, join: 'CONTINUE',
        action: 'Mèo giơ chân bắt chước',
        motionClass: 'complex',
        prompt: 'The cat raises a paw, matching her wave. Avoid: distorted paws.',
        negativeConstraints: 'distorted paws',
      },
    ]))
  }) as never
  try {
    initAgentCache(dir)
    bumpAgentCacheSalt()
    const agent = new GeminiAgent(cfg as never, { sleep: async () => {} })
    const shots = await agent.convertScript({
      title: 'Nhảy cùng mèo',
      logline: 'Cô gái nhảy cùng mèo',
      style: 'Đời thường',
      beats: [
        { id: 'beat-1', title: 'Chào', durationSec: 3, action: 'Chào mèo', visual: 'Cô gái giơ tay' },
        { id: 'beat-2', title: 'Bắt chước', durationSec: 3, action: 'Mèo bắt chước', visual: 'Mèo giơ chân' },
      ],
      feasibility: { verdict: 'lam_duoc', score: 12, notes: [] },
    } as never, {
      videoKind: 'short', durationSec: 6, content: 'nhảy cùng mèo', genres: ['Nhảy'], aspectRatio: '9:16', audioMode: 'cam',
    } as never)
    assert.equal(shots.length, 2)
    assert.equal(shots[0].framesUsed, 72)
    assert.equal(shots[0].durationSec, 3)
    assert.match(shots[0].promptH3 ?? '', /Avoid: extra people, readable text\./)
    assert.equal(shots[0].negativeConstraints, 'extra people, readable text')
    assert.ok(shots[1].framesUsed <= 192, 'frame kẹp dưới trần 120/shot')
    assert.ok(!/Avoid: distorted paws\. Avoid:/.test(shots[1].promptH3 ?? ''), 'không nhân đôi Avoid')
    // Step 3 chỉ trả hướng quay + hành động + prompt video: shot không
    // mang mô tả khung mở đầu/kết thúc (Step 7.0 suy khung từ hành động,
    // tránh đốt token hai lần) và không mang prompt tạo ảnh first frame.
    assert.ok(!('firstFrame' in shots[0]) && !('lastFrame' in shots[1]))
    assert.ok(!('firstFramePrompt' in shots[0]) && !('lastFramePrompt' in shots[1]))
    // Schema gửi Agent ở Step 3 không còn trường khung nào.
    assert.doesNotMatch(bodies[0], /firstFrame|lastFrame/)
    assert.match(bodies[0], /Do NOT describe the opening or closing frame/)
    // Prompt chuyển thể mở đầu bằng MODEL_PROFILE nguyên văn (tiền tố tĩnh).
    assert.match(bodies[0], /MODEL_PROFILE/)
    assert.match(bodies[0], /thinkingLevel":"MEDIUM"/)
    // Cấu trúc 6 mô-đun + khóa nhận diện bằng tag Subject (không tả
    // mặt/tóc/nốt ruồi) nằm trong prompt chuyển thể, sau hai câu
    // chuyển thể của Hung; schema yêu cầu gắn motionClass.
    assert.match(bodies[0], /H3 prompt structure \(6 modules, in this order\)/)
    assert.match(bodies[0], /6\. SOUND: always state sound/)
    assert.match(bodies[0], /never re-describe face, hair, mole/)
    assert.match(bodies[0], /face first, world after/)
    assert.match(bodies[0], /\\"motionClass\\":\\"light\|complex\\"/)
    // motionClass Agent trả được giữ nguyên qua chuẩn hóa.
    assert.equal(shots[0].motionClass, 'light')
    assert.equal(shots[1].motionClass, 'complex')
  } finally {
    globalThis.fetch = orig
    await rm(dir, { recursive: true, force: true })
  }
})

test('camera-led: Step 1 chấm khả thi máy-quay-dẫn-dắt, kịch bản có logic liên tục', async () => {
  const bodies: string[] = []
  const orig = globalThis.fetch
  let call = 0
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(init.body)
    call++
    if (call === 1) {
      // suggestIdeas (không kho trend): một ý tưởng máy-quay-dẫn-dắt,
      // một ý tưởng cần vũ đạo phức tạp.
      return okResponse(JSON.stringify({
        product: 'Kênh AI',
        ideas: [
          { trend: 'Bơi cùng đàn cá', idea: 'Máy bám theo cô gái bơi qua rạn san hô', message: 'Đẹp như mơ', cameraLed: true, motionNote: '' },
          { trend: 'Nhảy hiphop', idea: 'Nhảy hiphop 30 giây không cắt', message: 'Bốc lửa', cameraLed: false, motionNote: 'Vũ đạo hiphop liên tục, tay chân nhanh' },
          { trend: 'Đi dạo phố', idea: 'Máy tracking theo nhân vật đi dạo', message: 'Thong thả', cameraLed: true, motionNote: '' },
        ],
      }))
    }
    if (call === 2) {
      return okResponse(JSON.stringify({
        analysis: 'Ý tưởng cần vũ đạo phức tạp.',
        risks: ['Nhảy liên tục khó điều khiển bằng chữ'],
        cameraLed: false,
        motionNote: 'Vũ đạo hiphop liên tục',
      }))
    }
    return okResponse(JSON.stringify({
      title: 'Bơi cùng đàn cá',
      style: 'Mơ mộng',
      soundDesign: 'Nhạc nhẹ',
      logline: 'Cô gái bơi qua rạn san hô',
      beats: [{ id: 'beat-1', title: 'Bơi', durationSec: 6, camera: 'tracking sau lưng, gần rồi xa', visual: 'Rạn san hô', audio: 'Nhạc', action: 'Cô gái bơi về phía trước' }],
      feasibility: { verdict: 'lam_duoc', score: 14, notes: [] },
    }))
  }) as never
  try {
    const agent = new GeminiAgent(cfg as never, { sleep: async () => {} })
    const params = {
      videoKind: 'short', durationSec: 16, content: 'video AI', genres: ['Đời thường'],
      aspectRatio: '9:16', audioMode: 'cam',
    } as never
    const ideas = await agent.suggestIdeas(params)
    assert.match(bodies[0], /Camera-led feasibility/)
    assert.match(bodies[0], /do not reject them, mark them cameraLed=false/)
    assert.equal(ideas[0].cameraLed, true)
    assert.equal(ideas[1].cameraLed, false)
    assert.match(ideas[1].motionNote ?? '', /hiphop/)

    const analyzed = await agent.analyzeIdea('Nhảy hiphop 30 giây', params)
    assert.match(bodies[1], /Judge camera-led feasibility explicitly/)
    assert.equal(analyzed.cameraLed, false)
    assert.match(analyzed.motionNote ?? '', /hiphop/)

    await agent.writeScript('Bơi cùng đàn cá', 'phân tích', params)
    assert.match(bodies[2], /Continuity logic \(mandatory\)/)
    assert.match(bodies[2], /a gift appears after it is wrapped/)
    assert.match(bodies[2], /Every beat must state its camera idea/)
    assert.match(bodies[2], /camera-led storytelling — the camera moves more than the character/)
    assert.match(bodies[2], /can_motion_transfer/)
  } finally {
    globalThis.fetch = orig
  }
})

test('gemini writeKeyframePrompts: suy khung từ hành động, không gửi mô tả khung Step 3', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vaf-agent-'))
  const bodies: string[] = []
  const orig = globalThis.fetch
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(init.body)
    return okResponse(JSON.stringify({
      S1: { first: 'A young woman beside her cat, hand just starting to rise, sunlit living room.' },
      S2: {
        first: 'The cat sitting facing the woman, both front paws on the floor.',
        last: 'The cat with one front paw raised high beside its face.',
      },
    }))
  }) as never
  try {
    initAgentCache(dir)
    bumpAgentCacheSalt()
    const agent = new GeminiAgent(cfg as never, { sleep: async () => {} })
    const out = await agent.writeKeyframePrompts(
      [
        {
          id: 'S1', framesUsed: 72, join: 'NEW_ANGLE',
          action: 'Cô gái bắt đầu giơ tay chào mèo, tay chưa giơ hẳn',
          camera: 'medium shot, static', lens: '50mm', lighting: 'soft morning window light',
          composition: 'woman left of frame, cat right', actionAxis: 'facing camera',
          promptH3: 'A young woman waves at her cat.',
        },
        {
          id: 'S2', framesUsed: 72, join: 'FL2VA_LOCK',
          action: 'Mèo ngồi đối diện rồi giơ một chân trước lên ngang mặt',
          camera: 'medium close-up', lens: '85mm', lighting: 'soft morning window light',
          composition: 'cat center frame', actionAxis: 'facing camera',
          promptH3: 'The cat raises a paw.',
        },
      ] as never,
      { title: 'Nhảy cùng mèo', logline: 'Cô gái nhảy cùng mèo' } as never,
      { videoKind: 'short', durationSec: 6, content: 'nhảy cùng mèo', genres: ['Nhảy'], aspectRatio: '9:16', audioMode: 'cam' } as never,
      null,
      {
        S1: { pov: false, characterSlots: [1], productSlots: [], sceneSlots: [], continuitySlot: null },
        S2: { pov: false, characterSlots: [1], productSlots: [], sceneSlots: [], continuitySlot: null },
      },
    )
    assert.match(out.S1.first, /hand just starting to rise/)
    assert.match(out.S2.last ?? '', /paw raised high/)
    // Payload gửi Agent: có hành động + hướng quay, không có mô tả khung
    // mở đầu/kết thúc của Step 3 (không đốt token hai lần).
    assert.match(bodies[0], /action start state/)
    assert.match(bodies[0], /action end state/)
    assert.doesNotMatch(bodies[0], /openingFrame|closingFrame/)
    assert.match(bodies[0], /Cô gái bắt đầu giơ tay chào mèo/)
  } finally {
    globalThis.fetch = orig
    await rm(dir, { recursive: true, force: true })
  }
})
