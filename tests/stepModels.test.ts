import assert from 'node:assert/strict'
import test from 'node:test'
import {
  modelFallbackChain,
  resolveStepModel,
  stepModelGroup,
} from '../src/lib/pipeline/stepModels'

const cfg = { providerId: 'gemini', model: 'gemini-3.8-flash' }

test('stepModels: mặc định theo nhóm step', () => {
  assert.equal(resolveStepModel('step2-script', cfg), 'gemini-4-hydrogen')
  assert.equal(resolveStepModel('step3-convert', cfg), 'gemini-4-hydrogen')
  assert.equal(resolveStepModel('step1-ideas', cfg), 'gemini-3.8-flash')
  assert.equal(resolveStepModel('step2-analyze', cfg), 'gemini-3.8-flash')
  assert.equal(resolveStepModel('translate', cfg), 'gemini-3.5-flash-lite')
  assert.equal(resolveStepModel('step5.7-style-check', cfg), 'gemini-3.5-flash-lite')
  assert.equal(resolveStepModel('step3-adjust-durations', cfg), 'gemini-3.5-flash-lite')
})

test('stepModels: cài đặt ghi đè thắng mặc định', () => {
  const overridden = { ...cfg, stepModels: { creative: 'gemini-3.8-flash' as const } }
  assert.equal(resolveStepModel('step2-script', overridden), 'gemini-3.8-flash')
  assert.equal(resolveStepModel('step1-ideas', overridden), 'gemini-3.8-flash')
})

test('stepModels: provider khác Gemini dùng model chính', () => {
  const openai = { providerId: 'openai', model: 'gpt-5' }
  assert.equal(resolveStepModel('step2-script', openai), 'gpt-5')
})

test('stepModels: step không thuộc nhóm dùng model chính', () => {
  assert.equal(stepModelGroup('agent'), null)
  assert.equal(resolveStepModel('agent', cfg), 'gemini-3.8-flash')
})

test('stepModels: chuỗi dự phòng đúng thứ tự, khử trùng', () => {
  assert.deepEqual(modelFallbackChain('gemini-4-hydrogen'), [
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
  ])
  assert.deepEqual(modelFallbackChain('gemini-3.5-flash-lite'), [
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
  ])
})
