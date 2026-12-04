import assert from 'node:assert/strict'
import test from 'node:test'
import { formatComfyExecutionError } from '../electron/main/comfy'

test('comfyError: trích exception_message + node_type, bỏ sự kiện tiến trình', () => {
  const messages: Array<[string, Record<string, unknown>]> = [
    ['execution_start', { prompt_id: 'p1' }],
    ['execution_cached', { nodes: ['1', '2'], prompt_id: 'p1' }],
    [
      'execution_error',
      {
        prompt_id: 'p1',
        node_id: '42',
        node_type: 'H3VideoSampler',
        exception_message: 'CUDA out of memory',
        exception_type: 'torch.OutOfMemoryError',
        traceback: ['line1', 'line2'],
      },
    ],
  ]
  const out = formatComfyExecutionError(messages)
  assert.match(out, /H3VideoSampler/)
  assert.match(out, /id 42/)
  assert.match(out, /torch\.OutOfMemoryError: CUDA out of memory/)
  assert.doesNotMatch(out, /execution_start/)
  assert.doesNotMatch(out, /\[object Object\]/)
})

test('comfyError: thiếu trường exception thì rơi về JSON, không [object Object]', () => {
  const out = formatComfyExecutionError([
    ['execution_error', { prompt_id: 'p1', node_id: '7' }],
  ])
  assert.match(out, /"node_id":"7"/)
  assert.doesNotMatch(out, /\[object Object\]/)
})

test('comfyError: không có execution_error vẫn ra JSON đọc được', () => {
  const out = formatComfyExecutionError([['execution_start', { prompt_id: 'p1' }]])
  assert.match(out, /execution_start/)
  assert.doesNotMatch(out, /\[object Object\]/)
})

test('comfyError: messages rỗng/thiếu thì báo không có chi tiết', () => {
  assert.match(formatComfyExecutionError(undefined), /không có chi tiết lỗi/)
  assert.match(formatComfyExecutionError([]), /không có chi tiết lỗi/)
})

test('comfyError: bỏ qua execution_error của prompt khác', () => {
  const out = formatComfyExecutionError(
    [
      ['execution_error', { prompt_id: 'prompt-cu', node_type: 'NodeCu', exception_message: 'lỗi cũ' }],
      ['execution_error', { prompt_id: 'p1', node_type: 'NodeMoi', exception_message: 'lỗi thật' }],
    ],
    'p1'
  )
  assert.match(out, /NodeMoi/)
  assert.match(out, /lỗi thật/)
  assert.doesNotMatch(out, /lỗi cũ/)
})

test('comfyError: execution_interrupted báo ngắt prompt, không giả lỗi node', () => {
  const out = formatComfyExecutionError(
    [['execution_interrupted', { prompt_id: 'p1', node_id: '3', node_type: 'Sampler' }]],
    'p1'
  )
  assert.match(out, /ngắt prompt/)
})
