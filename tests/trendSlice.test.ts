import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatTrendSliceForPrompt,
  parseTrendSlice,
  trendHasEvidence,
} from '../src/lib/pipeline/trendSlice'

const sample = {
  generated_from: 'trend_warehouse.db',
  trends: [
    {
      topic: 'AI colored sweater photo',
      category: 'ai',
      group: 2,
      group_label: 'Rising',
      base_score: 12.5,
      velocity: 1.8,
      source_diversity: 3,
      first_seen: '2026-12-01',
      last_seen: '2026-12-04',
      sources: ['nextbig', 'reddit'],
      latest_metrics: { creators: 174, growth_pct: 129 },
      evidence_urls: ['https://example.com/a', 'https://example.com/b'],
    },
    {
      topic: 'Trend không bằng chứng',
      category: 'music',
      group: 1,
      base_score: 3,
      velocity: 0.9,
      source_diversity: 1,
      sources: ['rss'],
      latest_metrics: {},
      evidence_urls: [],
    },
    { category: 'broken' },
    'not-an-object',
  ],
}

test('trendSlice: parse dạng {trends:[...]}, bỏ bản ghi thiếu topic', () => {
  const slice = parseTrendSlice(JSON.stringify(sample))
  assert.equal(slice.count, 2)
  assert.equal(slice.generatedFrom, 'trend_warehouse.db')
  assert.equal(slice.trends[0].topic, 'AI colored sweater photo')
  assert.equal(slice.trends[0].group, 2)
  assert.equal(slice.trends[0].baseScore, 12.5)
  assert.equal(slice.trends[1].groupLabel, 'Emerging')
})

test('trendSlice: parse mảng thuần và kẹp group lạ về 1', () => {
  const slice = parseTrendSlice(JSON.stringify([{ topic: 'X', group: 9 }]))
  assert.equal(slice.count, 1)
  assert.equal(slice.trends[0].group, 1)
  assert.equal(slice.trends[0].category, 'other')
})

test('trendSlice: JSON hỏng hoặc không có trend hợp lệ thì ném lỗi rõ ràng', () => {
  assert.throws(() => parseTrendSlice('{not json'), /không phải JSON/)
  assert.throws(() => parseTrendSlice('{"trends":[]}'), /không có trend hợp lệ/)
  assert.throws(() => parseTrendSlice('[{"category":"x"}]'), /không có trend hợp lệ/)
})

test('trendSlice: format nén một dòng/trend, ghi no-evidence khi thiếu URL', () => {
  const slice = parseTrendSlice(JSON.stringify(sample))
  const text = formatTrendSliceForPrompt(slice)
  const lines = text.split('\n')
  assert.equal(lines.length, 2)
  assert.match(lines[0], /"AI colored sweater photo"/)
  assert.match(lines[0], /group=2 Rising/)
  assert.match(lines[0], /evidence=https:\/\/example\.com\/a/)
  assert.match(lines[1], /evidence=no-evidence/)
  assert.equal(formatTrendSliceForPrompt(slice, 1).split('\n').length, 1)
})

test('trendSlice: trendHasEvidence chỉ đúng khi có URL bằng chứng', () => {
  const slice = parseTrendSlice(JSON.stringify(sample))
  assert.equal(trendHasEvidence(slice.trends[0]), true)
  assert.equal(trendHasEvidence(slice.trends[1]), false)
})
