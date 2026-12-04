// Đo token Agent từng lượt gọi (gồm token thinking — Gemini tính tiền
// thinking như token ra). Provider báo usage qua tracker này; runner rút
// số liệu vào state project, main ghi nhật ký từng lượt gọi.
import { log } from './logger'

export interface AgentUsage {
  provider: string
  model: string
  step: string
  promptTokens: number
  outputTokens: number
  thoughtsTokens: number
  cachedTokens: number
  cacheHit: boolean
}

export class AgentUsageTracker {
  private pending: AgentUsage[] = []

  record(usage: AgentUsage): void {
    this.pending.push(usage)
    log(
      'info',
      `Agent ${usage.step} · ${usage.provider}/${usage.model} · vào ${usage.promptTokens} · ra ${usage.outputTokens} · thinking ${usage.thoughtsTokens} · cache-ngữ-cảnh ${usage.cachedTokens}${usage.cacheHit ? ' · ĐỆM KẾT QUẢ (0 token)' : ''}`,
    )
  }

  /** Rút toàn bộ usage đang chờ (runner cộng vào project). */
  drain(): AgentUsage[] {
    const out = this.pending
    this.pending = []
    return out
  }
}
