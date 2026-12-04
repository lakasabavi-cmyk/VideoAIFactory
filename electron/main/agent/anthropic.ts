import { log } from '../logger'
import { GeminiAgent, type GeminiResult } from './gemini'
import type { AgentConfig } from './types'

export const ANTHROPIC_FALLBACK_MODEL = 'claude-haiku-5.5'

/**
 * Provider Anthropic (Claude, api.anthropic.com, Messages API).
 * Dùng chung toàn bộ logic prompt của GeminiAgent, chỉ thay lớp gọi mạng.
 * Không có google_search grounding nên suggestIdeas chạy không grounding.
 */
export class AnthropicAgent extends GeminiAgent {
  override id = 'anthropic'
  override label = 'Claude (Anthropic)'

  constructor(cfg: AgentConfig) {
    super(cfg)
  }

  private async chat(content: unknown, timeoutMs: number, useWebSearch = false): Promise<string> {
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
        }
        const text = (data.content ?? [])
          .filter((b) => b.type === 'text')
          .map((b) => b.text ?? '')
          .join('')
        if (!text) throw new Error('Anthropic trả về rỗng.')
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

  protected override async call(prompt: string, useGrounding: boolean): Promise<GeminiResult> {
    if (useGrounding) {
      try {
        const text = await this.chat(prompt, 150_000, true)
        return { text, grounded: true }
      } catch (e) {
        log('warn', `Anthropic web search không dùng được, lùi về không grounding: ${String(e).slice(0, 200)}`)
      }
    }
    const text = await this.chat(prompt, 120_000)
    return { text, grounded: false }
  }

  protected override async callMedia(
    prompt: string,
    media: { mime: string; dataBase64: string }[],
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
    return this.chat(parts, 120_000)
  }
}
