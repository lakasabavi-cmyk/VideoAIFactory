import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  agentCacheKey,
  bumpAgentCacheSalt,
  getCachedAgentResult,
  initAgentCache,
  putCachedAgentResult,
  stableStringify,
  staticProfileVersion,
} from '../electron/main/agentCache'

const base = {
  providerId: 'gemini',
  model: 'gemini-3.8-flash',
  profileVersion: 'v1',
  prompt: 'hello',
}

test('agentCache: stableStringify không phụ thuộc thứ tự khóa', () => {
  assert.equal(stableStringify({ b: 1, a: 2 }), stableStringify({ a: 2, b: 1 }))
  assert.notEqual(stableStringify([1, 2]), stableStringify([2, 1]))
})

test('agentCache: khóa ổn định, đổi model/profile/prompt thì đổi khóa', () => {
  const k1 = agentCacheKey(base)
  assert.equal(agentCacheKey({ ...base }), k1)
  assert.notEqual(agentCacheKey({ ...base, model: 'gemini-3.5-flash-lite' }), k1)
  assert.notEqual(agentCacheKey({ ...base, profileVersion: 'v2' }), k1)
  assert.notEqual(agentCacheKey({ ...base, prompt: 'hello!' }), k1)
  assert.notEqual(agentCacheKey({ ...base, providerId: 'openai' }), k1)
})

test('agentCache: đổi muối (chạy lại step) thì khóa mới, không trúng đệm cũ', () => {
  const before = agentCacheKey(base)
  bumpAgentCacheSalt()
  assert.notEqual(agentCacheKey(base), before)
})

test('agentCache: staticProfileVersion đổi khi profile đổi', () => {
  assert.equal(staticProfileVersion(['a', 'b']), staticProfileVersion(['a', 'b']))
  assert.notEqual(staticProfileVersion(['a', 'b']), staticProfileVersion(['a', 'c']))
})

test('agentCache: ghi/đọc đệm trên đĩa sống qua lần khởi tạo lại', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vaf-cache-'))
  try {
    initAgentCache(dir)
    const key = agentCacheKey({ ...base, prompt: 'persist-me' })
    assert.equal(getCachedAgentResult(key), null)
    putCachedAgentResult(key, { text: 'kết quả', grounded: true })
    assert.deepEqual(getCachedAgentResult(key), { text: 'kết quả', grounded: true })
    // Khởi tạo lại (mô phỏng mở lại app): vẫn đọc được từ đĩa.
    initAgentCache(dir)
    bumpAgentCacheSalt() // xóa RAM + đổi muối: khóa mới không trúng mục cũ
    const key2 = agentCacheKey({ ...base, prompt: 'persist-me' })
    assert.notEqual(key2, key)
    assert.equal(getCachedAgentResult(key2), null)
    putCachedAgentResult(key2, { text: 'kết quả 2', grounded: false })
    initAgentCache(dir)
    assert.deepEqual(getCachedAgentResult(key2), { text: 'kết quả 2', grounded: false })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
