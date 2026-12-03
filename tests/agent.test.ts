import assert from 'node:assert/strict'
import test from 'node:test'
import { GeminiAgent } from '../electron/main/agent/gemini'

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
    assert.ok(bodies[0].includes('PROMPT RIENG CUA HUNG cho video Quảng cáo về rượu vang'))
    assert.equal(ideas.length, 3)
    assert.equal(ideas[0].title, 'T1')
    assert.equal(ideas[0].productNote, 'P')
  } finally {
    globalThis.fetch = origFetch
  }
})
