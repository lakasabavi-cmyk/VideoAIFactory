import { log } from '../logger'
import { GeminiAgent, type AgentCallOptions, type GeminiResult } from './gemini'
import type { AgentConfig, ThinkingLevel } from './types'

export const ANTHROPIC_FALLBACK_MODEL = 'claude-haiku-5.5'

/**
 * Provider Anthropic (Claude, api.anthropic.com, Messages API).
 * Dùng chung toàn bộ logic prompt của GeminiAgent, chỉ thay lớp gọi mạng.
 * Không có google_search grounding nên suggestIdeas chạy không grounding.
 */
export class AnthropicAgent extends GeminiAgent {
  override id = 'anthropic'
  override label = 'Claude (Anthropic)'

  constructor(cfg: AgentConfig, opts: { usage?: import('../agentUsage').AgentUsageTracker } = {}) {
    super(cfg, opts)
  }

  private async chat(
    content: unknown,
    timeoutMs: number,
    useWebSearch = false,
    thinking: ThinkingLevel = 'medium',
    step = 'agent',
  ): Promise<string> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const primary = this.cfg.model || 'claude-sonnet-5.5'
    const models = [primary, ANTHROPIC_FALLBACK_MODEL, primary]
    const waitsMs = [3_000, 8_000]
    let lastErr: Error | null = null
    for (const [idx, model] of models.entries()) {
      try {
        const base = (this.cfg.apiUrl || 'https://api.anthropic.com/v1').replace(/\/$/, '')
        const res = await fetch(`${base}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': this.cfg.apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: 16384,
            messages: [{ role: 'user', content }],
            // Thinking của Claude: medium/high bật ngân sách suy nghĩ, low tắt.
            // Token thinking tính vào output_tokens của usage.
            ...(thinking === 'low'
              ? {}
              : { thinking: { type: 'enabled', budget_tokens: thinking === 'high' ? 8192 : 4096 } }),
            ...(useWebSearch
              ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }] }
              : {}),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!res.ok) {
          const txt = await res.text().catch(() => '')
          throw new Error(`Anthropic HTTP ${res.status}: ${txt.slice(0, 300)}`)
        }
        const data = (await res.json()) as {
          content?: { type?: string; text?: string }[]
          usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number }
        }
        const text = (data.content ?? [])
          .filter((b) => b.type === 'text')
          .map((b) => b.text ?? '')
          .join('')
        if (!text) throw new Error('Anthropic trả về rỗng.')
        this.recordUsage(step, model, {
          promptTokens: data.usage?.input_tokens ?? 0,
          outputTokens: data.usage?.output_tokens ?? 0,
          thoughtsTokens: 0, // Anthropic gộp thinking vào output_tokens, không tách riêng
          cachedTokens: data.usage?.cache_read_input_tokens ?? 0,
          model,
        }, false)
        return text
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e))
        const retryable =
          /HTTP (404|429|500|502|503|529)/.test(lastErr.message) || /timeout/i.test(lastErr.message)
        log('warn', `Anthropic model ${model} lỗi (lần ${idx + 1}/${models.length}): ${lastErr.message.slice(0, 200)}`)
        if (!retryable) break
        if (idx < waitsMs.length) await new Promise((r) => setTimeout(r, waitsMs[idx]))
      }
    }
    throw new Error(
      `Anthropic chưa trả lời được (đã thử ${models.length} lần). ${lastErr?.message ?? ''} Kiểm tra API key ở console.anthropic.com trong Cài đặt → API Agent.`,
    )
  }

  protected override async call(
    prompt: string,
    useGrounding: boolean,
    callOpts: AgentCallOptions = {},
  ): Promise<GeminiResult> {
    const step = callOpts.step ?? 'agent'
    const primary = this.cfg.model || 'claude-sonnet-5.5'
    if (callOpts.cacheable !== false && !callOpts.forceFresh) {
      const hit = this.cacheLookup(prompt, step, primary)
      if (hit) return hit
    }
    if (useGrounding) {
      try {
        const text = await this.chat(prompt, 150_000, true, callOpts.thinking ?? 'medium', step)
        const result: GeminiResult = { text, grounded: true }
        if (callOpts.cacheable !== false) this.cacheStore(prompt, primary, result)
        return result
      } catch (e) {
        log('warn', `Anthropic web search không dùng được, lùi về không grounding: ${String(e).slice(0, 200)}`)
      }
    }
    const text = await this.chat(prompt, 120_000, false, callOpts.thinking ?? 'medium', step)
    const result: GeminiResult = { text, grounded: false }
    if (callOpts.cacheable !== false) this.cacheStore(prompt, primary, result)
    return result
  }

  protected override async callMedia(
    prompt: string,
    media: { mime: string; dataBase64: string }[],
    callOpts: AgentCallOptions = {},
  ): Promise<string> {
    const parts: unknown[] = []
    for (const m of media) {
      if (m.mime.startsWith('image/')) {
        parts.push({
          type: 'image',
          source: { type: 'base64', media_type: m.mime, data: m.dataBase64 },
        })
      }
    }
    parts.push({ type: 'text', text: prompt })
    return this.chat(parts, 120_000, false, callOpts.thinking ?? 'low', callOpts.step ?? 'agent-media')
  }
}
