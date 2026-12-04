// Lát cắt trend từ Trend Collector (Lớp 1): app đọc JSON do
// `python -m trend_collector slice` xuất ra, Gemini phân tích trên lát cắt
// này (Lớp 2/3) thay vì tự tìm kiếm. Module thuần, test được không cần IO.

export type TrendGroup = 1 | 2 | 3

export interface TrendSliceItem {
  topic: string
  category: string
  group: TrendGroup
  groupLabel: string
  baseScore: number
  velocity: number
  sourceDiversity: number
  firstSeen: string
  lastSeen: string
  sources: string[]
  latestMetrics: Record<string, number | null>
  evidenceUrls: string[]
}

export interface TrendSlice {
  generatedFrom: string
  count: number
  trends: TrendSliceItem[]
}

export const TREND_GROUP_LABELS: Record<TrendGroup, string> = {
  1: 'Emerging',
  2: 'Rising',
  3: 'Widespread',
}

/** Quyết định sản xuất theo nhóm (Hung chốt 04/12/2026). */
export const TREND_GROUP_POLICY: Record<TrendGroup, string> = {
  1: 'group 1 Emerging: suitable for a cheap experimental production',
  2: 'group 2 Rising: prioritize for full production',
  3: 'group 3 Widespread: only use with a genuinely new angle, never a copy',
}

function asGroup(v: unknown): TrendGroup {
  return v === 1 || v === 2 || v === 3 ? v : 1
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

function asMetrics(v: unknown): Record<string, number | null> {
  if (!v || typeof v !== 'object') return {}
  const out: Record<string, number | null> = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    out[k] = typeof val === 'number' && Number.isFinite(val) ? val : null
  }
  return out
}

/**
 * Bóc tách + chuẩn hóa JSON lát cắt của Trend Collector.
 * Chấp nhận cả dạng {trends:[...]} lẫn mảng thuần. Bản ghi thiếu topic bị bỏ.
 * Ném lỗi khi JSON không đọc được hoặc không có trend nào hợp lệ.
 */
export function parseTrendSlice(text: string): TrendSlice {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('Lát cắt trend không phải JSON hợp lệ.')
  }
  const obj = (raw ?? {}) as { generated_from?: unknown; trends?: unknown }
  const list = Array.isArray(raw) ? raw : Array.isArray(obj.trends) ? obj.trends : []
  const trends: TrendSliceItem[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const topic = typeof r.topic === 'string' ? r.topic.trim() : ''
    if (!topic) continue
    const group = asGroup(r.group)
    trends.push({
      topic,
      category: typeof r.category === 'string' ? r.category : 'other',
      group,
      groupLabel:
        typeof r.group_label === 'string' && r.group_label ? r.group_label : TREND_GROUP_LABELS[group],
      baseScore: asNumber(r.base_score),
      velocity: asNumber(r.velocity),
      sourceDiversity: asNumber(r.source_diversity),
      firstSeen: typeof r.first_seen === 'string' ? r.first_seen : '',
      lastSeen: typeof r.last_seen === 'string' ? r.last_seen : '',
      sources: asStringArray(r.sources),
      latestMetrics: asMetrics(r.latest_metrics),
      evidenceUrls: asStringArray(r.evidence_urls).slice(0, 4),
    })
  }
  if (trends.length === 0) throw new Error('Lát cắt trend không có trend hợp lệ nào.')
  return {
    generatedFrom: typeof obj.generated_from === 'string' ? obj.generated_from : 'trend_warehouse.db',
    count: trends.length,
    trends,
  }
}

function metricText(metrics: Record<string, number | null>): string {
  const parts = Object.entries(metrics)
    .filter(([, v]) => v !== null)
    .map(([k, v]) => `${k}=${v}`)
  return parts.length > 0 ? parts.join(',') : '-'
}

/**
 * Dòng trend nén cho prompt Agent: mỗi trend một dòng, đủ bằng chứng để
 * Agent chấm khoảng trống mà không tốn token thừa.
 */
export function formatTrendSliceForPrompt(slice: TrendSlice, limit = 15): string {
  return slice.trends
    .slice(0, limit)
    .map((t, i) => {
      const evidence = t.evidenceUrls.length > 0 ? t.evidenceUrls[0] : 'no-evidence'
      return `${i + 1}. "${t.topic}" | cat=${t.category} | group=${t.group} ${t.groupLabel} | score=${t.baseScore.toFixed(2)} | velocity=${t.velocity.toFixed(2)} | sources=${t.sources.join('+') || '-'} | metrics=${metricText(t.latestMetrics)} | evidence=${evidence}`
    })
    .join('\n')
}

/** Trend có bằng chứng nguồn (URL) hay không — quyết định dấu grounded. */
export function trendHasEvidence(t: TrendSliceItem): boolean {
  return t.evidenceUrls.length > 0
}
