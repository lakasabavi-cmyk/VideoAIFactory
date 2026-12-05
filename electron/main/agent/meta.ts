import { log } from '../logger'
import { GeminiAgent, type AgentCallOptions, type GeminiResult } from './gemini'
import type { AgentConfig, ThinkingLevel } from './types'

export const META_FALLBACK_MODEL = 'muse-spark-1.3'

/**
 * Provider Meta Model API (api.meta.ai, OpenAI-compatible Chat Completions).
 * Dùng chung toàn bộ logic prompt/QC của GeminiAgent, chỉ thay lớp gọi mạng:
 * Muse Spark/Wonder thay Gemini. Không có google_search grounding nên
 * suggestIdeas chạy không grounding (grounded=false).
 */
export class MetaAgent extends GeminiAgent {
  override id = 'meta'
  override label = 'Meta Model API'

  constructor(cfg: AgentConfig, opts: { usage?: import('../agentUsage').AgentUsageTracker } = {}) {
    super(cfg, opts)
  }

  private async chat(
    content: unknown,
    timeoutMs: number,
    thinking: ThinkingLevel = 'medium',
    step = 'agent',
  ): Promise<string> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const primary = this.cfg.model || META_FALLBACK_MODEL
    const models = [primary, META_FALLBACK_MODEL, primary]
    const waitsMs = [3_000, 8_000]
    let lastErr: Error | null = null
    for (const [idx, model] of models.entries()) {
      try {
        const base = (this.cfg.apiUrl || 'https://api.meta.ai/v1').replace(/\/$/, '')
        const res = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.cfg.apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content }],
            reasoning_effort: thinking,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!res.ok) {
          const txt = await res.text().catch(() => '')
          throw new Error(`Meta Model API HTTP ${res.status}: ${txt.slice(0, 300)}`)
        }
        const data = (await res.json()) as {
          choices?: { message?: { content?: string } }[]
          usage?: {
            prompt_tokens?: number
            completion_tokens?: number
            completion_tokens_details?: { reasoning_tokens?: number }
          }
        }
        const text = data.choices?.[0]?.message?.content ?? ''
        if (!text) throw new Error('Meta Model API trả về rỗng.')
        this.recordUsage(step, model, {
          promptTokens: data.usage?.prompt_tokens ?? 0,
          outputTokens: data.usage?.completion_tokens ?? 0,
          thoughtsTokens: data.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
          cachedTokens: 0,
          model,
        }, false)
        return text
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e))
        const retryable =
          /HTTP (404|429|500|502|503)/.test(lastErr.message) || /timeout/i.test(lastErr.message)
        log('warn', `Meta Model API model ${model} lỗi (lần ${idx + 1}/${models.length}): ${lastErr.message.slice(0, 200)}`)
        if (!retryable) break
        if (idx < waitsMs.length) await new Promise((r) => setTimeout(r, waitsMs[idx]))
      }
    }
    throw new Error(
      `Meta Model API chưa trả lời được (đã thử ${models.length} lần). ${lastErr?.message ?? ''} Kiểm tra API key ở dev.meta.ai trong Cài đặt → API Agent.`,
    )
  }

  protected override async call(
    prompt: string,
    _useGrounding: boolean,
    callOpts: AgentCallOptions = {},
  ): Promise<GeminiResult> {
    const step = callOpts.step ?? 'agent'
    const primary = this.cfg.model || META_FALLBACK_MODEL
    if (callOpts.cacheable !== false && !callOpts.forceFresh) {
      const hit = this.cacheLookup(prompt, step, primary)
      if (hit) return hit
    }
    const text = await this.chat(prompt, 60_000, callOpts.thinking ?? 'medium', step)
    const result: GeminiResult = { text, grounded: false }
    if (callOpts.cacheable !== false) this.cacheStore(prompt, primary, result)
    return result
  }

  protected override async callMedia(
    prompt: string,
    media: { mime: string; dataBase64: string }[],
    callOpts: AgentCallOptions = {},
  ): Promise<string> {
    const parts: unknown[] = [{ type: 'text', text: prompt }]
    for (const m of media) {
      if (m.mime.startsWith('image/')) {
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${m.mime};base64,${m.dataBase64}` },
        })
      } else if (m.mime.startsWith('audio/')) {
        parts.push({
          type: 'input_audio',
          input_audio: { data: m.dataBase64, format: m.mime.split('/')[1] ?? 'wav' },
        })
      }
    }
    return this.chat(parts, 120_000, callOpts.thinking ?? 'low', callOpts.step ?? 'agent-media')
  }
}
