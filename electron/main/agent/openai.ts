import { log } from '../logger'
import { GeminiAgent, type GeminiResult } from './gemini'
import type { AgentConfig } from './types'

export const OPENAI_FALLBACK_MODEL = 'gpt-5-mini'

/**
 * Provider OpenAI (ChatGPT, api.openai.com, Chat Completions).
 * Dùng chung toàn bộ logic prompt của GeminiAgent, chỉ thay lớp gọi mạng.
 * Không có google_search grounding nên suggestIdeas chạy không grounding.
 */
export class OpenAiAgent extends GeminiAgent {
  override id = 'openai'
  override label = 'ChatGPT (OpenAI)'

  constructor(cfg: AgentConfig) {
    super(cfg)
  }

  private async chat(content: unknown, timeoutMs: number): Promise<string> {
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
            reasoning_effort: 'medium',
          }),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!res.ok) {
          const txt = await res.text().catch(() => '')
          throw new Error(`OpenAI HTTP ${res.status}: ${txt.slice(0, 300)}`)
        }
        const data = (await res.json()) as {
          choices?: { message?: { content?: string } }[]
        }
        const text = data.choices?.[0]?.message?.content ?? ''
        if (!text) throw new Error('OpenAI trả về rỗng.')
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

  protected override async call(prompt: string, useGrounding: boolean): Promise<GeminiResult> {
    if (useGrounding) {
      try {
        const text = await this.chatGrounded(prompt, 120_000)
        return { text, grounded: true }
      } catch (e) {
        log('warn', `OpenAI web search không dùng được, lùi về không grounding: ${String(e).slice(0, 200)}`)
      }
    }
    const text = await this.chat(prompt, 90_000)
    return { text, grounded: false }
  }

  /** Responses API + công cụ web_search: lấy trend thật thay vì bịa từ dữ liệu cũ. */
  private async chatGrounded(prompt: string, timeoutMs: number): Promise<string> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const base = (this.cfg.apiUrl || 'https://api.openai.com/v1').replace(/\/$/, '')
    const res = await fetch(`${base}/responses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: this.cfg.model || 'gpt-5',
        input: prompt,
        tools: [{ type: 'web_search' }],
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
    }
    const text =
      data.output_text ??
      (data.output ?? [])
        .flatMap((o) => o.content ?? [])
        .filter((c) => c.type === 'output_text' || c.type === 'text')
        .map((c) => c.text ?? '')
        .join('')
    if (!text) throw new Error('OpenAI web search trả về rỗng.')
    return text
  }

  protected override async callMedia(
    prompt: string,
    media: { mime: string; dataBase64: string }[],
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
    return this.chat(parts, 120_000)
  }
}
