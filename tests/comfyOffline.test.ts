import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COMFY_OFFLINE_MESSAGE,
  ComfyOfflineError,
  getObjectInfo,
  isComfyOfflineError,
} from '../electron/main/comfy'
import { listRefmodsWithRetry } from '../electron/main/refmodList'

test('comfyOffline: nhận diện ECONNREFUSED/fetch failed/timeout, kể cả cause lồng nhau', () => {
  const refused = Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8188'), { code: 'ECONNREFUSED' }),
  })
  assert.equal(isComfyOfflineError(refused), true)
  assert.equal(isComfyOfflineError(new ComfyOfflineError('ECONNREFUSED')), true)
  assert.equal(isComfyOfflineError(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })), true)
  assert.equal(isComfyOfflineError(new Error('HTTP 400 /prompt {"error":1}')), false)
  assert.equal(isComfyOfflineError(new Error('ComfyUI từ chối prompt: node 18')), false)
  assert.equal(isComfyOfflineError(null), false)
})

test('comfyOffline: getObjectInfo tới cổng đóng ném ComfyOfflineError với câu thân thiện', async () => {
  await assert.rejects(
    () => getObjectInfo('http://127.0.0.1:9', true),
    (e: unknown) => {
      assert.ok(e instanceof ComfyOfflineError)
      assert.equal((e as Error).message, COMFY_OFFLINE_MESSAGE)
      assert.ok(!/ECONNREFUSED|fetch failed|at Object/.test((e as Error).message), 'không lộ chi tiết kỹ thuật ra message')
      return true
    },
  )
})

test('refmodList: ComfyUI lên sau 2 lần thử lại thì lấy được danh sách', async () => {
  let calls = 0
  const sleeps: number[] = []
  const result = await listRefmodsWithRetry('http://127.0.0.1:8188', {
    fetchObjectInfo: async () => {
      calls++
      if (calls <= 2) throw new ComfyOfflineError('ECONNREFUSED')
      return {
        RefmodsLoader: {
          input: { required: { refmod_name: [['a.safetensors', 'b.safetensors']] } },
        },
      } as never
    },
    sleep: async (ms) => {
      sleeps.push(ms)
    },
  })
  assert.equal(result.ok, true)
  if (result.ok) {
    assert.deepEqual(result.refmods, ['a.safetensors', 'b.safetensors'])
    assert.equal(result.attempts, 3)
  }
  assert.deepEqual(sleeps, [10_000, 10_000])
})

test('refmodList: ComfyUI tắt hẳn — thử lại tối đa 6 lần rồi báo câu thân thiện', async () => {
  let calls = 0
  const result = await listRefmodsWithRetry('http://127.0.0.1:8188', {
    fetchObjectInfo: async () => {
      calls++
      throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
    },
    sleep: async () => {},
  })
  assert.equal(calls, 7, '1 lần đầu + 6 lần thử lại')
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.equal(result.offline, true)
    assert.equal(result.attempts, 7)
    assert.equal(result.message, COMFY_OFFLINE_MESSAGE)
  }
})

test('refmodList: lỗi không phải mất kết nối thì không thử lại', async () => {
  let calls = 0
  const result = await listRefmodsWithRetry('http://127.0.0.1:8188', {
    fetchObjectInfo: async () => {
      calls++
      throw new Error('HTTP 500 /object_info')
    },
    sleep: async () => {},
  })
  assert.equal(calls, 1)
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.offline, false)
})
