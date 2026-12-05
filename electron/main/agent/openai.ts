import { log } from '../logger'
import { GeminiAgent, type AgentCallOptions, type GeminiResult } from './gemini'
import type { AgentConfig, ThinkingLevel } from './types'

export const OPENAI_FALLBACK_MODEL = 'gpt-5-mini'

/**
 * Provider OpenAI (ChatGPT, api.openai.com, Chat Completions).
 * Dùng chung toàn bộ logic prompt của GeminiAgent, chỉ thay lớp gọi mạng.
 * Không có google_search grounding nên suggestIdeas chạy không grounding.
 */
export class OpenAiAgent extends GeminiAgent {
  override id = 'openai'
  override label = 'ChatGPT (OpenAI)'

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
    const primary = this.cfg.model || 'gpt-5'
    const models = [primary, OPENAI_FALLBACK_MODEL, primary]
    const waitsMs = [3_000, 8_000]
    let lastErr: Error | null = null
    for (const [idx, model] of models.entries()) {
      try {
        const base = (this.cfg.apiUrl || 'https://api.openai.com/v1').replace(/\/$/, '')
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
          throw new Error(`OpenAI HTTP ${res.status}: ${txt.slice(0, 300)}`)
        }
        const data = (await res.json()) as {
          choices?: { message?: { content?: string } }[]
          usage?: {
            prompt_tokens?: number
            completion_tokens?: number
            completion_tokens_details?: { reasoning_tokens?: number }
            prompt_tokens_details?: { cached_tokens?: number }
          }
        }
        const text = data.choices?.[0]?.message?.content ?? ''
        if (!text) throw new Error('OpenAI trả về rỗng.')
        this.recordUsage(step, model, {
          promptTokens: data.usage?.prompt_tokens ?? 0,
          outputTokens: data.usage?.completion_tokens ?? 0,
          thoughtsTokens: data.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
          cachedTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? 0,
          model,
        }, false)
        return text
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e))
        const retryable =
          /HTTP (404|429|500|502|503)/.test(lastErr.message) || /timeout/i.test(lastErr.message)
        log('warn', `OpenAI model ${model} lỗi (lần ${idx + 1}/${models.length}): ${lastErr.message.slice(0, 200)}`)
        if (!retryable) break
        if (idx < waitsMs.length) await new Promise((r) => setTimeout(r, waitsMs[idx]))
      }
    }
    throw new Error(
      `OpenAI chưa trả lời được (đã thử ${models.length} lần). ${lastErr?.message ?? ''} Kiểm tra API key ở platform.openai.com trong Cài đặt → API Agent.`,
    )
  }

  protected override async call(
    prompt: string,
    useGrounding: boolean,
    callOpts: AgentCallOptions = {},
  ): Promise<GeminiResult> {
    const step = callOpts.step ?? 'agent'
    const primary = this.cfg.model || 'gpt-5'
    if (callOpts.cacheable !== false && !callOpts.forceFresh) {
      const hit = this.cacheLookup(prompt, step, primary)
      if (hit) return hit
    }
    if (useGrounding) {
      try {
        const text = await this.chatGrounded(prompt, 120_000, callOpts.thinking ?? 'medium', step)
        const result: GeminiResult = { text, grounded: true }
        if (callOpts.cacheable !== false) this.cacheStore(prompt, primary, result)
        return result
      } catch (e) {
        log('warn', `OpenAI web search không dùng được, lùi về không grounding: ${String(e).slice(0, 200)}`)
      }
    }
    const text = await this.chat(prompt, 90_000, callOpts.thinking ?? 'medium', step)
    const result: GeminiResult = { text, grounded: false }
    if (callOpts.cacheable !== false) this.cacheStore(prompt, primary, result)
    return result
  }

  /** Responses API + công cụ web_search: lấy trend thật thay vì bịa từ dữ liệu cũ. */
  private async chatGrounded(
    prompt: string,
    timeoutMs: number,
    thinking: ThinkingLevel = 'medium',
    step = 'agent',
  ): Promise<string> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const base = (this.cfg.apiUrl || 'https://api.openai.com/v1').replace(/\/$/, '')
    const model = this.cfg.model || 'gpt-5'
    const res = await fetch(`${base}/responses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.cfg.apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: prompt,
        tools: [{ type: 'web_search' }],
        reasoning: { effort: thinking },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      const txt = await res.text().catch(() => '')
      throw new Error(`OpenAI Responses HTTP ${res.status}: ${txt.slice(0, 300)}`)
    }
    const data = (await res.json()) as {
      output_text?: string
      output?: { type?: string; content?: { type?: string; text?: string }[] }[]
      usage?: {
        input_tokens?: number
        output_tokens?: number
        output_tokens_details?: { reasoning_tokens?: number }
        input_tokens_details?: { cached_tokens?: number }
      }
    }
    const text =
      data.output_text ??
      (data.output ?? [])
        .flatMap((o) => o.content ?? [])
        .filter((c) => c.type === 'output_text' || c.type === 'text')
        .map((c) => c.text ?? '')
        .join('')
    if (!text) throw new Error('OpenAI web search trả về rỗng.')
    this.recordUsage(step, model, {
      promptTokens: data.usage?.input_tokens ?? 0,
      outputTokens: data.usage?.output_tokens ?? 0,
      thoughtsTokens: data.usage?.output_tokens_details?.reasoning_tokens ?? 0,
      cachedTokens: data.usage?.input_tokens_details?.cached_tokens ?? 0,
      model,
    }, false)
    return text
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
