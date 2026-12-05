import {
  CAMERA_LED_IDEA_GUIDANCE,
  CONVERSION_OUTPUT_SCHEMA,
  CONVERSION_RULES,
  DEFAULT_AGENT_PROMPTS,
  DEFAULT_MODEL_PROFILE,
  H3_SIX_MODULE_GUIDANCE,
  SCRIPT_CONTINUITY_GUIDANCE,
  fillPrompt,
  type AgentPrompts,
} from '../../../src/lib/pipeline/agentPrompts'
import {
  formatCandidatesForRanking,
  type CharacterRecord,
  type CharacterRequirement,
} from '../../../src/lib/pipeline/characters'
import { MAX_FRAMES_PER_SHOT } from '../../../src/lib/pipeline/estimate'
import { cleanIdea, ideaIssues } from '../../../src/lib/pipeline/ideas'
import { isPovShotText } from '../../../src/lib/pipeline/keywords'
import {
  cleanMotionPrompts,
  motionPromptIssues,
  MOTION_RANDOM,
  type MotionGroundingKind,
  type MotionPromptResult,
  type MotionReferenceMedia,
  type MotionTestAgentInput,
} from '../../../src/lib/pipeline/motionTest'
import { parseVisionScore, type VisionScore } from '../../../src/lib/pipeline/qc'
import { scriptSliceForCharacter, scriptSliceForConversion } from '../../../src/lib/pipeline/scriptSlice'
import {
  formatTrendSliceForPrompt,
  TREND_GROUP_POLICY,
  trendHasEvidence,
  type TrendSlice,
} from '../../../src/lib/pipeline/trendSlice'
import type {
  CharacterBrief,
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
  SubjectType,
} from '../../../src/lib/pipeline/types'
import { readFileSync } from 'fs'
import {
  agentCacheKey,
  bumpAgentCacheSalt,
  getCachedAgentResult,
  putCachedAgentResult,
  staticProfileVersion,
} from '../agentCache'
import type { AgentUsageTracker } from '../agentUsage'
import { log } from '../logger'
import type { AgentConfig, AgentProvider, ThinkingLevel } from './types'
import { modelFallbackChain, resolveStepModel } from '../../../src/lib/pipeline/stepModels'

export const FALLBACK_MODEL = 'gemini-3.5-flash-lite'

/** Trần token ra: phải chứa cả token thinking (Gemini tính thinking vào trần này) nên để rộng. */
export const MAX_OUTPUT_TOKENS = 32768

/** Prompt chấm take: shot POV chấm tay + hành động + vật thể, không đòi mặt nhân vật (máy là mắt nhân vật, ảnh tham chiếu là first frame của shot). */
export function buildScoreTakePrompt(shot: Shot): string {
  const pov = isPovShotText(`${shot.promptH3 ?? ''} ${shot.composition ?? ''} ${shot.camera ?? ''} ${shot.action ?? ''}`)
  if (pov) {
    return [
      'Chấm một take video AI góc nhìn thứ nhất (POV) qua các frame trích theo thứ tự thời gian. Các frame đầu là của take; ảnh cuối là first frame tham chiếu của shot.',
      `Shot yêu cầu: ${shot.action ?? shot.promptH3 ?? ''}. Góc máy: ${shot.camera ?? ''}.`,
      'Kiểm tra: (1) đúng góc nhìn thứ nhất xuyên suốt — không mặt hay toàn thân người nào lọt vào khung, chỉ tay được phép xuất hiện; (2) hành động khớp yêu cầu shot; (3) tay tự nhiên, không biến dạng rõ, không vật thể lạ xuất hiện; (4) vật thể/sản phẩm trong khung giữ đúng hình dáng và nhãn như first frame, khung hình đúng cỡ cảnh.',
      'Có mặt/toàn thân người lọt khung, tay biến dạng nghiêm trọng hoặc sản phẩm sai nhãn rõ: score tối đa 4.',
    ].join('\n')
  }
  return [
    'Chấm một take video AI qua các frame trích theo thứ tự thời gian. Các frame đầu là của take; ảnh cuối là datasheet tham chiếu nhận diện.',
    `Shot yêu cầu: ${shot.action ?? shot.promptH3 ?? ''}. Góc máy: ${shot.camera ?? ''}.`,
    'Kiểm tra: (1) nhân vật đúng người trong datasheet xuyên suốt các frame; (2) hành động khớp yêu cầu shot; (3) mắt không lỗi nghiêm trọng, tay không biến dạng rõ, không vật thể lạ xuất hiện; (4) khung hình đúng cỡ cảnh, nhân vật không bị cắt mất đầu/chân ngoài ý muốn.',
    'Sai người, mặt méo hoặc tay biến dạng nghiêm trọng: score tối đa 4.',
  ].join('\n')
}

export interface AgentCallUsage {
  promptTokens: number
  outputTokens: number
  thoughtsTokens: number
  cachedTokens: number
  model: string
}

export interface GeminiResult {
  text: string
  grounded: boolean
  /** URL nguồn từ groundingChunks (để lấy link YouTube thật). */
  sourceUrls?: string[]
  usage?: AgentCallUsage
}

export interface AgentCallOptions {
  /** Mức suy nghĩ: kịch bản/chuyển thể = medium, việc máy móc = low. */
  thinking?: ThinkingLevel
  /** Nhãn step cho nhật ký token. */
  step?: string
  /** Cho phép lấy kết quả từ đệm (mặc định bật; gợi ý ý tưởng tắt để luôn ra ý mới). */
  cacheable?: boolean
  /** Bỏ qua tra đệm nhưng vẫn lưu kết quả mới vào đệm (nút "tạo prompt mới"). */
  forceFresh?: boolean
}

function imageMime(filePath: string): string {
  const ext = filePath.toLowerCase().split('.').pop() ?? ''
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'webp') return 'image/webp'
  return 'image/png'
}

function extractJson<T>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim()
  const start = cleaned.search(/[[{]/)
  if (start < 0) throw new Error('Agent không trả JSON.')
  return JSON.parse(cleaned.slice(start)) as T
}

/**
 * Provider Gemini thật: gọi generateContent. suggestIdeas có lát cắt kho
 * trend thì phân tích trên lát cắt (không tìm kiếm); không có thì thử tool
 * google_search (grounding), lỗi/quota/không hỗ trợ thì lùi về gọi không
 * grounding và ghi grounded=false để UI báo "chưa kiểm chứng".
 * Model chính lỗi 404/503 thì gọi lại bằng model dự phòng.
 * Token thinking tính tiền như token ra: mức thinking đặt theo step và
 * thoughtsTokenCount ghi vào nhật ký từng lượt gọi.
 */
export class GeminiAgent implements AgentProvider {
  id = 'gemini'
  label = 'Gemini'

  private thinkingUnsupported = false

  constructor(
    protected cfg: AgentConfig,
    private opts: { sleep?: (ms: number) => Promise<void>; usage?: AgentUsageTracker } = {},
  ) {}

  protected promptFor(key: keyof AgentPrompts): string {
    return this.cfg.prompts?.[key]?.trim() || DEFAULT_AGENT_PROMPTS[key]
  }

  /** MODEL_PROFILE hiện hành (Hung sửa trong Cài đặt; trống = bản mặc định). */
  protected modelProfile(): string {
    return this.cfg.modelProfile?.trim() || DEFAULT_MODEL_PROFILE
  }

  /** Phiên bản lớp tĩnh (profile + rules + schema) — một thành phần của khóa đệm. */
  protected profileVersion(): string {
    return staticProfileVersion([
      this.modelProfile(),
      CONVERSION_RULES,
      H3_SIX_MODULE_GUIDANCE,
      CONVERSION_OUTPUT_SCHEMA,
    ])
  }

  bumpCacheSalt(): void {
    bumpAgentCacheSalt()
  }

  protected recordUsage(step: string, model: string, usage: AgentCallUsage | undefined, cacheHit: boolean): void {
    this.opts.usage?.record({
      provider: this.id,
      model,
      step,
      promptTokens: usage?.promptTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      thoughtsTokens: usage?.thoughtsTokens ?? 0,
      cachedTokens: usage?.cachedTokens ?? 0,
      cacheHit,
    })
  }

  /** Tra đệm kết quả cho một prompt (null = chưa có). Ghi usage khi trúng đệm. */
  protected cacheLookup(prompt: string, step: string, model: string): GeminiResult | null {
    const key = agentCacheKey({
      providerId: this.id,
      model,
      profileVersion: this.profileVersion(),
      prompt,
    })
    const hit = getCachedAgentResult(key)
    if (!hit) return null
    log('info', `Agent ${step}: dùng kết quả đệm (0 token)`)
    this.recordUsage(step, model, undefined, true)
    return { text: hit.text, grounded: hit.grounded }
  }

  protected cacheStore(prompt: string, model: string, result: GeminiResult): void {
    const key = agentCacheKey({
      providerId: this.id,
      model,
      profileVersion: this.profileVersion(),
      prompt,
    })
    putCachedAgentResult(key, { text: result.text, grounded: result.grounded })
  }

  protected async call(
    prompt: string,
    useGrounding: boolean,
    callOpts: AgentCallOptions = {},
  ): Promise<GeminiResult> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const step = callOpts.step ?? 'agent'
    // Model theo nhóm step (chỉ Gemini): sáng tạo = Hydrogen, ý tưởng =
    // 3.8 Flash, máy móc = 3.5 Flash-Lite; Cài đặt ghi đè được.
    const primary = resolveStepModel(step, this.cfg)
    const cacheable = callOpts.cacheable !== false
    if (cacheable && !callOpts.forceFresh) {
      const hit = this.cacheLookup(prompt, step, primary)
      if (hit) return hit
    }
    // Chuỗi dự phòng 429/503: model của step → 3.8 Flash → 3.5 Flash-Lite,
    // cuối cùng thử lại model của step một lần.
    const attempts = [...modelFallbackChain(primary), primary]
    const waitsMs = [3_000, 8_000, 8_000]
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    let lastErr: Error | null = null
    for (const [idx, model] of attempts.entries()) {
      try {
        const url = `${this.cfg.apiUrl.replace(/\/$/, '')}/models/${model}:generateContent`
        const body: Record<string, unknown> = {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            ...(this.thinkingUnsupported
              ? {}
              : { thinkingConfig: { thinkingLevel: (callOpts.thinking ?? 'medium').toUpperCase() } }),
          },
        }
        if (useGrounding) body.tools = [{ google_search: {} }]
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.cfg.apiKey,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(45_000),
        })
        if (!res.ok) {
          const txt = await res.text().catch(() => '')
          // Model cũ không nhận thinkingLevel: tắt cấu hình thinking rồi thử lại cùng model.
          if (res.status === 400 && /thinking/i.test(txt) && !this.thinkingUnsupported) {
            this.thinkingUnsupported = true
            log('warn', `Model ${model} không nhận thinkingLevel — tắt cấu hình thinking và thử lại`)
            return this.call(prompt, useGrounding, callOpts)
          }
          throw new Error(`Gemini HTTP ${res.status}: ${txt.slice(0, 300)}`)
        }
        const data = (await res.json()) as {
          candidates?: {
            content?: { parts?: { text?: string }[] }
            groundingMetadata?: unknown
          }[]
          usageMetadata?: {
            promptTokenCount?: number
            candidatesTokenCount?: number
            thoughtsTokenCount?: number
            cachedContentTokenCount?: number
          }
        }
        const cand = data.candidates?.[0]
        const text = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('')
        if (!text) throw new Error('Gemini trả về rỗng.')
        const usage: AgentCallUsage = {
          promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
          thoughtsTokens: data.usageMetadata?.thoughtsTokenCount ?? 0,
          cachedTokens: data.usageMetadata?.cachedContentTokenCount ?? 0,
          model,
        }
        this.recordUsage(step, model, usage, false)
        log('info', `Agent ${step} · model ${model} · vào ${usage.promptTokens} · ra ${usage.outputTokens} · thinking ${usage.thoughtsTokens} · cache ${usage.cachedTokens}`)
        const gm = cand?.groundingMetadata as
          | {
              groundingChunks?: { web?: { uri?: string; title?: string } }[]
              webSearchQueries?: string[]
            }
          | undefined
        const sourceUrls = (gm?.groundingChunks ?? [])
          .map((c) => c.web?.uri ?? '')
          .filter(Boolean)
        const grounded = Boolean(
          gm && ((gm.groundingChunks?.length ?? 0) > 0 || (gm.webSearchQueries?.length ?? 0) > 0),
        )
        if (useGrounding) {
          log(
            'info',
            `Grounding: metadata=${gm ? 'có' : 'không'} · chunks=${gm?.groundingChunks?.length ?? 0} · queries=${gm?.webSearchQueries?.length ?? 0} · grounded=${grounded}`,
          )
        }
        const result: GeminiResult = { text, grounded, usage, sourceUrls }
        if (cacheable) this.cacheStore(prompt, primary, result)
        return result
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e))
        const msg = lastErr.message
        const retryable = /HTTP (404|503|429)/.test(msg) || /timeout/i.test(msg)
        log('warn', `Gemini model ${model} lỗi (lần ${idx + 1}/${attempts.length}): ${msg.slice(0, 200)}`)
        if (!retryable) break
        if (idx < waitsMs.length) await sleep(waitsMs[idx])
      }
    }
    throw new Error(
      `Agent chưa trả lời được (đã thử ${attempts.length} lần cả model chính và dự phòng). ${lastErr?.message ?? ''} Kiểm tra API key trong Cài đặt → API Agent, hoặc chờ vài phút rồi thử lại.`,
    )
  }

  /** Gemini xem video YouTube công khai qua fileData và bóc động tác thật. */
  protected async callYouTube(prompt: string, youtubeUrls: string[], callOpts: AgentCallOptions = {}): Promise<string> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const step = callOpts.step ?? 'agent-youtube'
    const models = modelFallbackChain(resolveStepModel(step, this.cfg))
    let lastErr: Error | null = null
    for (const model of models) {
      try {
        const url = `${this.cfg.apiUrl.replace(/\/$/, '')}/models/${model}:generateContent`
        const parts: unknown[] = [{ text: prompt }]
        for (const u of youtubeUrls) parts.push({ fileData: { fileUri: u }, videoMetadata: { fps: 2 } })
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.cfg.apiKey },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              maxOutputTokens: MAX_OUTPUT_TOKENS,
              ...(this.thinkingUnsupported
                ? {}
                : { thinkingConfig: { thinkingLevel: (callOpts.thinking ?? 'low').toUpperCase() } }),
            },
          }),
          signal: AbortSignal.timeout(180_000),
        })
        if (!res.ok) {
          const txt = await res.text().catch(() => '')
          throw new Error(`Gemini HTTP ${res.status}: ${txt.slice(0, 300)}`)
        }
        const data = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[]
          usageMetadata?: {
            promptTokenCount?: number
            candidatesTokenCount?: number
            thoughtsTokenCount?: number
            cachedContentTokenCount?: number
          }
        }
        const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
        if (!text) throw new Error('Gemini trả về rỗng.')
        this.recordUsage(step, model, {
          promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
          thoughtsTokens: data.usageMetadata?.thoughtsTokenCount ?? 0,
          cachedTokens: data.usageMetadata?.cachedContentTokenCount ?? 0,
          model,
        }, false)
        return text
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e))
        const retryable = /HTTP (404|503|429)/.test(lastErr.message) || /timeout/i.test(lastErr.message)
        log('warn', `Gemini YouTube model ${model} lỗi: ${lastErr.message.slice(0, 200)}`)
        if (!retryable) break
      }
    }
    throw lastErr ?? new Error('Gemini không phản hồi.')
  }

  private paramsText(params: ProjectParams): string {
    const parts = [
      `kind=${params.videoKind}`,
      `duration=${params.durationSec}s`,
      `aspect=${params.aspectRatio}`,
      `audio=${params.audioMode === 'thoai' ? 'Vietnamese dialogue' : 'silent'}`,
      `genres=${params.genres.join(',')}`,
      `content: ${params.content}`,
    ]
    if (params.character) parts.push(`character: ${params.character}`)
    if (params.setting) parts.push(`setting: ${params.setting}`)
    const refs = params.referenceImages ?? []
    if (refs.some((r) => r.role === 'character'))
      parts.push('User provided a real character/KOC photo: use exactly this character, invent no other.')
    if (refs.some((r) => r.role === 'product'))
      parts.push('User provided a product photo: the product must appear intact, same shape and colors, in the shots.')
    if (refs.some((r) => r.role === 'setting'))
      parts.push('User provided a setting photo: use it as the main setting.')
    if (params.existingRefmod) parts.push(`Use existing RefMod LoRA "${params.existingRefmod}" for the character.`)
    return parts.join(' | ')
  }

  async suggestIdeas(params: ProjectParams, trends?: TrendSlice | null): Promise<IdeaSuggestion[]> {
    const hasProductRef = (params.referenceImages ?? []).some((r) => r.role === 'product')
    const fillVars = {
      theLoai: params.genres.join(', ') || 'ngắn',
      chuDe: hasProductRef ? 'advertising the product in the reference image' : `about ${params.content}`,
      noiDung: params.content,
      thoiLuong: params.durationSec,
    }
    const fromWarehouse = Boolean(trends && trends.trends.length > 0)
    const prompt = fromWarehouse
      ? [
          fillPrompt(this.promptFor('analyzeTrends'), fillVars),
          CAMERA_LED_IDEA_GUIDANCE,
          `Trend warehouse slice (collected daily and scored by Python — these metrics are the evidence; do not invent trends outside this list):\n${formatTrendSliceForPrompt(trends!)}`,
          `Group policy: ${TREND_GROUP_POLICY[1]}; ${TREND_GROUP_POLICY[2]}; ${TREND_GROUP_POLICY[3]}.`,
          this.paramsText(params),
          'Return ONLY JSON: {"product":"short product/topic intro","ideas":[{"trend":"exact trend topic from the slice","gap":"content gap assessment in Vietnamese","angle":"new angle in Vietnamese, not a copy of an existing video","idea":"idea content","message":"message","cameraLed":true,"motionNote":"hard motion in Vietnamese when cameraLed is false, empty otherwise"}]}',
        ].join('\n\n')
      : [
          fillPrompt(this.promptFor('suggestIdeas'), fillVars),
          CAMERA_LED_IDEA_GUIDANCE,
          'Return ONLY JSON: {"product":"short product/topic intro","ideas":[{"trend":"trend name","idea":"idea content","message":"message","cameraLed":true,"motionNote":"hard motion in Vietnamese when cameraLed is false, empty otherwise"}]}',
        ].join('\n\n')
    // Có ảnh tham chiếu thì gửi kèm ảnh để Agent nhìn thấy sản phẩm/nhân vật như trên web.
    const refPaths = (params.referenceImages ?? []).map((r) => r.file)
    let result: GeminiResult
    if (refPaths.length > 0) {
      const media = refPaths.map((path) => ({
        mime: 'image/jpeg',
        dataBase64: readFileSync(path).toString('base64'),
      }))
      result = { text: await this.callMedia(prompt, media), grounded: false }
    } else if (fromWarehouse) {
      // Kho trend là nguồn bằng chứng: Gemini chỉ phân tích, không tìm kiếm.
      result = await this.call(prompt, false, { thinking: 'medium', step: 'step1-trends', cacheable: false })
    } else {
      try {
        result = await this.call(prompt, true, { thinking: 'medium', step: 'step1-ideas', cacheable: false })
      } catch (e) {
        log('warn', `Grounding không dùng được, lùi về không grounding: ${String(e).slice(0, 200)}`)
        result = await this.call(prompt, false, { thinking: 'medium', step: 'step1-ideas', cacheable: false })
      }
    }
    log('info', `Agent gợi ý ý tưởng (nguồn=${fromWarehouse ? 'kho trend' : 'tìm kiếm'}, grounded=${result.grounded}): ${result.text.slice(0, 600)}`)
    const matchTrend = (name: string) => {
      if (!fromWarehouse) return undefined
      const needle = name.trim().toLowerCase()
      return (
        trends!.trends.find((t) => t.topic.toLowerCase() === needle) ??
        trends!.trends.find((t) => t.topic.toLowerCase().includes(needle) || needle.includes(t.topic.toLowerCase()))
      )
    }
    const parseIdeas = (text: string): IdeaSuggestion[] => {
      const raw = extractJson<unknown>(text)
      if (Array.isArray(raw)) return (raw as IdeaSuggestion[]).map(cleanIdea)
      const obj = raw as {
        product?: string
        ideas?: { trend?: string; idea?: string; message?: string; gap?: string; angle?: string; cameraLed?: unknown; motionNote?: string }[]
      }
      return (obj.ideas ?? []).map((it, i) => {
        const trend = matchTrend(it.trend ?? '')
        return cleanIdea({
          id: `idea-${i + 1}`,
          title: it.trend ?? '',
          hook: it.message ?? '',
          summary: it.idea ?? '',
          whyTrend: trend
            ? `${trend.groupLabel} · điểm ${trend.baseScore.toFixed(2)} · vận tốc ${trend.velocity.toFixed(2)}${it.gap ? ` — ${it.gap}` : ''}`
            : (it.trend ?? ''),
          productNote: obj.product,
          // Ý tưởng bám trend có URL bằng chứng trong kho = có nguồn; trend
          // Agent tự nêu ngoài kho thì chưa kiểm chứng.
          grounded: trend ? trendHasEvidence(trend) : false,
          trendGroup: trend?.group,
          sourceTrend: trend?.topic,
          gapNote: it.gap,
          angle: it.angle,
          // Máy-quay-dẫn-dắt: chỉ nhận boolean thật; thiếu/sai thì để
          // trống (chưa chấm) thay vì đoán.
          cameraLed: typeof it.cameraLed === 'boolean' ? it.cameraLed : undefined,
          motionNote: it.motionNote?.trim() ? it.motionNote.trim() : undefined,
        })
      })
    }
    let ideas = parseIdeas(result.text)
    const issues = ideaIssues(ideas)
    if (issues.length > 0) {
      log('warn', `Ý tưởng chưa đủ cấu trúc (${issues.join(' ')}), gọi lại một vòng.`)
      const fixPrompt = [
        prompt,
        `Previous version lacks structure: ${issues.join(' ')}`,
        `Previous: ${JSON.stringify(ideas)}`,
        'Rewrite the full JSON with complete structure.',
      ].join('\n\n')
      const retry = await this.call(fixPrompt, false, { thinking: 'medium', step: 'step1-ideas', cacheable: false })
      log('info', `Agent viết lại ý tưởng: ${retry.text.slice(0, 600)}`)
      ideas = parseIdeas(retry.text)
      const retryIssues = ideaIssues(ideas)
      if (retryIssues.length > 0) log('warn', `Ý tưởng viết lại vẫn thiếu cấu trúc: ${retryIssues.join(' ')}`)
    }
    if (fromWarehouse) return ideas
    return ideas.map((i) => ({ ...i, grounded: result.grounded }))
  }

  async analyzeIdea(ideaText: string, params: ProjectParams) {
    const prompt = [
      this.promptFor('analyzeIdea'),
      CAMERA_LED_IDEA_GUIDANCE,
      `Idea: ${ideaText}`,
      this.paramsText(params),
      'Judge camera-led feasibility explicitly: can this idea be told by camera movement plus simple character actions with continuity logic? If it needs complex choreography, set cameraLed=false and name the hard motion in motionNote (lower feasibility, not a rejection).',
      'Return ONLY JSON: {"analysis":"...","risks":["..."],"cameraLed":true,"motionNote":"hard motion in Vietnamese when cameraLed is false, empty otherwise"}',
    ].join('\n\n')
    const r = await this.call(prompt, false, { thinking: 'medium', step: 'step2-analyze' })
    const out = extractJson<{ analysis: string; risks: string[]; cameraLed?: unknown; motionNote?: string }>(r.text)
    return {
      analysis: out.analysis,
      risks: out.risks ?? [],
      cameraLed: typeof out.cameraLed === 'boolean' ? out.cameraLed : undefined,
      motionNote: out.motionNote?.trim() ? out.motionNote.trim() : undefined,
    }
  }

  async writeScript(ideaText: string, analysis: string, params: ProjectParams): Promise<ScriptDoc> {
    const prompt = [
      fillPrompt(this.promptFor('writeScript'), {
        theLoai: params.genres.join(', ') || '',
        thoiLuong: params.durationSec,
        yTuong: ideaText,
        phanTich: analysis,
      }),
      `Approved idea: ${ideaText}`,
      `Analysis: ${analysis}`,
      this.paramsText(params),
      params.audioMode === 'thoai'
        ? 'Dialogue video: beats with speech get dialogue {speaker, line} in Vietnamese, one line fits one shot.'
        : 'Silent video: no character dialogue; audio describes music and sound effects.',
      SCRIPT_CONTINUITY_GUIDANCE,
      'Also score AI-video feasibility on 8 criteria (one main character; clear full body; camera-led storytelling — the camera moves more than the character and character actions stay simple; one hard thing per shot; motion teachable in words; low hand/prop risk; simple outfit/setting; rhythm fits shots under 5s), 0-2 points each. Concepts needing complex choreography score low on camera-led storytelling and motion teachable in words; use verdict can_motion_transfer for those instead of forcing them into text prompts.',
      'Return ONLY JSON: {"title":"project name","style":"style","soundDesign":"overall sound","logline":"story summary","beats":[{"id":"beat-1","title":"...","durationSec":4,"camera":"angle & movement","visual":"detailed visuals","audio":"sound & voice-over","action":"storyline","dialogue":{"speaker":"...","line":"..."}}],"feasibility":{"verdict":"lam_duoc|don_gian_hoa|can_motion_transfer|bo","score":0,"notes":["..."]}}',
    ].join('\n\n')
    const r = await this.call(prompt, false, { thinking: 'medium', step: 'step2-script' })
    return extractJson<ScriptDoc>(r.text)
  }

  /**
   * Step chuyển thể một lượt gọi: MODEL_PROFILE (tiền tố tĩnh, nguyên văn)
   * + Task (hai câu của Hung) + Rules + định dạng đầu ra + lát cắt kịch bản.
   * Đầu ra mỗi shot: Scene ID, Duration (giây + frame 17n+5), hướng quay,
   * hành động (nêu rõ tư thế đầu/cuối), Prompt video, Negative constraints.
   * Không mô tả khung mở đầu/kết thúc — Step 7.0 suy first/last frame từ
   * hành động và viết prompt tạo ảnh theo batch.
   */
  async convertScript(script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    const task = [
      this.promptFor('breakdownShots'),
      this.promptFor('writePrompts'),
    ].join(' ')
    const prompt = [
      this.modelProfile(),
      `Task: Convert script into video prompts.\n${task}`,
      CONVERSION_RULES,
      H3_SIX_MODULE_GUIDANCE,
      CONVERSION_OUTPUT_SCHEMA,
      this.paramsText(params),
      `Script: ${JSON.stringify(scriptSliceForConversion(script))}`,
    ].join('\n\n')

    interface RawShot {
      id?: string
      beatId?: string
      durationSec?: number
      framesUsed?: number
      join?: Shot['join']
      sceneBlock?: string
      camera?: string
      lens?: string
      lighting?: string
      composition?: string
      actionAxis?: string
      action?: string
      motionClass?: string
      prompt?: string
      promptH3?: string
      negativeConstraints?: string
      dialogue?: { speaker: string; line: string }
    }
    const normalize = (raw: RawShot[]): Shot[] =>
      raw.map((s, i) => {
        const fromDuration = s.durationSec ? Math.round(s.durationSec * 24) : 0
        const framesUsed = Math.min(
          MAX_FRAMES_PER_SHOT,
          Math.max(12, Math.round(s.framesUsed || fromDuration || 72)),
        )
        const negative = (s.negativeConstraints ?? '').trim()
        const basePrompt = (s.prompt ?? s.promptH3 ?? '').trim()
        const promptH3 = basePrompt
          ? negative && !/avoid:/i.test(basePrompt)
            ? `${basePrompt} Avoid: ${negative}.`
            : basePrompt
          : basePrompt
        return {
          id: s.id && s.id !== 'undefined' ? s.id : `S${i + 1}`,
          beatId: s.beatId,
          framesUsed,
          durationSec: Math.round((framesUsed / 24) * 100) / 100,
          join: s.join === 'CONTINUE' || s.join === 'FL2VA_LOCK' ? s.join : 'NEW_ANGLE',
          sceneBlock: s.sceneBlock,
          action: s.action,
          // motionClass truyền nguyên văn từ Agent; pipelineRunner ép về
          // enum hợp lệ kèm cảnh báo (một điểm chuẩn hóa duy nhất).
          motionClass: s.motionClass as Shot['motionClass'],
          camera: s.camera,
          lens: s.lens,
          lighting: s.lighting,
          composition: s.composition,
          actionAxis: s.actionAxis,
          dialogue: s.dialogue,
          promptH3: promptH3 || undefined,
          negativeConstraints: negative || undefined,
        }
      })

    // Prompt video là nội dung sáng tạo của Agent: thiếu prompt shot nào thì
    // gọi lại một lần; vẫn thiếu thì báo lỗi rõ ràng, app không tự dựng thay.
    let lastErr: Error | null = null
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await this.call(prompt, false, { thinking: 'medium', step: 'step3-convert' })
        const shots = normalize(extractJson<RawShot[]>(r.text))
        if (shots.length === 0) throw new Error('Agent không trả shot nào.')
        const missing = shots.filter((s) => !s.promptH3?.trim())
        if (missing.length === 0) return shots
        lastErr = new Error(
          `Agent thiếu prompt video cho shot: ${missing.map((s) => s.id).join(', ')}`,
        )
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e))
      }
    }
    throw new Error(`Agent chưa chuyển thể được kịch bản thành shot + prompt (${lastErr?.message ?? ''}). Thử lại sau ít phút.`)
  }

  /**
   * Chỉnh thời lượng từng shot để tổng lệch dưới 2 giây so với mục tiêu:
   * chỉ đổi framesUsed, giữ nguyên số shot và mọi prompt/nội dung.
   */
  async adjustShotDurations(shots: Shot[], params: ProjectParams): Promise<Shot[]> {
    const totalSec = shots.reduce((a, s) => a + s.framesUsed, 0) / 24
    const prompt = [
      'Task: Adjust shot durations only.',
      `Target total duration: ${params.durationSec} seconds. Current total: ${totalSec.toFixed(2)} seconds. The total must end within 2 seconds of the target.`,
      'Rules:',
      '- Do not add or remove shots. Keep every shot id.',
      '- Change only framesUsed per shot (24fps, integer frames, each shot at most 192 frames = 8 seconds, at least 12 frames).',
      '- Give more time to shots whose action needs it; trim shots that can be shorter.',
      'Output: ONLY a JSON array [{"id":"S1","framesUsed":72}, ...] with one entry per shot.',
      `Shots: ${JSON.stringify(shots.map((s) => ({ id: s.id, framesUsed: s.framesUsed, action: s.action ?? '' })))}`,
    ].join('\n')
    const r = await this.call(prompt, false, { thinking: 'low', step: 'step3-adjust-durations' })
    const adjusted = extractJson<Array<{ id: string; framesUsed: number }>>(r.text)
    const byId = new Map(adjusted.map((a) => [a.id, a.framesUsed]))
    return shots.map((s) => {
      const next = byId.get(s.id)
      if (!next || !Number.isFinite(next)) return s
      const framesUsed = Math.min(MAX_FRAMES_PER_SHOT, Math.max(12, Math.round(next)))
      return { ...s, framesUsed, durationSec: Math.round((framesUsed / 24) * 100) / 100 }
    })
  }

  /** Gọi Gemini đa phương thức (text + ảnh/audio inline base64). */
  protected async callMedia(
    prompt: string,
    media: { mime: string; dataBase64: string }[],
    callOpts: AgentCallOptions = {},
  ): Promise<string> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const step = callOpts.step ?? 'agent-media'
    const models = modelFallbackChain(resolveStepModel(step, this.cfg))
    let lastErr: Error | null = null
    for (const model of models) {
      try {
        const url = `${this.cfg.apiUrl.replace(/\/$/, '')}/models/${model}:generateContent`
        const parts: unknown[] = [{ text: prompt }]
        for (const m of media) {
          const part: Record<string, unknown> = { inlineData: { mimeType: m.mime, data: m.dataBase64 } }
          if (m.mime.startsWith('video/')) part.videoMetadata = { fps: 2 }
          parts.push(part)
        }
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.cfg.apiKey },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              maxOutputTokens: MAX_OUTPUT_TOKENS,
              ...(this.thinkingUnsupported
                ? {}
                : { thinkingConfig: { thinkingLevel: (callOpts.thinking ?? 'low').toUpperCase() } }),
            },
          }),
          signal: AbortSignal.timeout(120_000),
        })
        if (!res.ok) {
          const txt = await res.text().catch(() => '')
          if (res.status === 400 && /thinking/i.test(txt) && !this.thinkingUnsupported) {
            this.thinkingUnsupported = true
            log('warn', `Model ${model} không nhận thinkingLevel (media) — tắt cấu hình thinking và thử lại`)
            return this.callMedia(prompt, media, callOpts)
          }
          throw new Error(`Gemini HTTP ${res.status}: ${txt.slice(0, 300)}`)
        }
        const data = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[]
          usageMetadata?: {
            promptTokenCount?: number
            candidatesTokenCount?: number
            thoughtsTokenCount?: number
            cachedContentTokenCount?: number
          }
        }
        const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
        if (!text) throw new Error('Gemini trả về rỗng.')
        this.recordUsage(step, model, {
          promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
          thoughtsTokens: data.usageMetadata?.thoughtsTokenCount ?? 0,
          cachedTokens: data.usageMetadata?.cachedContentTokenCount ?? 0,
          model,
        }, false)
        return text
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e))
        const retryable = /HTTP (404|503|429)/.test(lastErr.message) || /timeout/i.test(lastErr.message)
        log('warn', `Gemini vision model ${model} lỗi: ${lastErr.message.slice(0, 200)}`)
        if (!retryable) break
      }
    }
    throw lastErr ?? new Error('Gemini không phản hồi.')
  }

  private async visionScore(prompt: string, media: { mime: string; dataBase64: string }[]): Promise<VisionScore> {
    const text = await this.callMedia(
      `${prompt}\nTrả về DUY NHẤT JSON: {"score":0,"pass":true,"reasons":["..."]} — score 0..10, pass khi score>=7 và không lỗi nghiêm trọng, reasons nêu lỗi cụ thể bằng tiếng Việt.`,
      media,
      { thinking: 'low', step: 'vision-score' },
    )
    return parseVisionScore(extractJson<unknown>(text))
  }

  async needsConsistentCharacter(script: ScriptDoc, params: ProjectParams) {
    const prompt = [
      'Read the video script and answer: does a PERSON or CREATURE (pet, animated character...) recur across shots needing consistent identity?',
      'Return true only when one specific main character/creature must look the same in every shot. Pure scenery, objects, vehicles, nature: false.',
      params.character ? `User declared main character: ${params.character}` : '',
      `Script: ${JSON.stringify(scriptSliceForCharacter(script))}`,
      'Return ONLY JSON: {"value":true,"reason":"one short sentence in Vietnamese"}',
    ]
      .filter(Boolean)
      .join('\n\n')
    const r = await this.call(prompt, false, { thinking: 'low', step: 'step3-character-check' })
    const parsed = extractJson<{ value: boolean; reason: string }>(r.text)
    return { value: Boolean(parsed.value) || Boolean(params.character?.trim()), reason: parsed.reason ?? '' }
  }

  async characterRequirement(script: ScriptDoc, params: ProjectParams): Promise<CharacterRequirement | null> {
    const prompt = [
      this.promptFor('characterRequirement'),
      params.character ? `User declared main character: ${params.character}` : '',
      `Script: ${JSON.stringify(scriptSliceForCharacter(script))}`,
      'Return ONLY JSON: {"hasCharacter":true,"gender":"female|male|creature","subjectType":"human|animal|object|cartoon","ageMin":20,"ageMax":30,"role":"short role in English","persona":"short persona in English","suggestedName":"Vietnamese name if a new character must be created","appearanceTags":["short english appearance tags"]}',
      'subjectType rules: "cartoon" for any stylized/animated character (cartoon, anime, 3D render, mascot illustration) whether human-like or animal-like; "animal" for a photorealistic animal; "object" for a product/object/robot character; "human" for a photorealistic person.',
    ]
      .filter(Boolean)
      .join('\n\n')
    const r = await this.call(prompt, false, { thinking: 'low', step: 'step3-character-requirement' })
    const parsed = extractJson<{
      hasCharacter?: boolean
      gender?: string
      subjectType?: string
      ageMin?: number
      ageMax?: number
      role?: string
      persona?: string
      suggestedName?: string
      appearanceTags?: string[]
    }>(r.text)
    if (parsed.hasCharacter === false) return null
    const gender = parsed.gender === 'male' || parsed.gender === 'creature' ? parsed.gender : 'female'
    const subjectType: SubjectType =
      parsed.subjectType === 'animal' || parsed.subjectType === 'object' || parsed.subjectType === 'cartoon'
        ? parsed.subjectType
        : gender === 'creature'
          ? 'animal'
          : 'human'
    const ageMin = Math.max(0, Math.min(120, Math.round(parsed.ageMin ?? 20)))
    const ageMax = Math.max(ageMin, Math.min(120, Math.round(parsed.ageMax ?? ageMin + 10)))
    return {
      gender,
      ageMin,
      ageMax,
      role: String(parsed.role ?? ''),
      persona: String(parsed.persona ?? ''),
      kind: gender === 'creature' ? 'creature' : 'human',
      subjectType,
      suggestedName: parsed.suggestedName ? String(parsed.suggestedName) : undefined,
      appearanceTags: Array.isArray(parsed.appearanceTags) ? parsed.appearanceTags.map(String) : undefined,
    }
  }

  async rankCharacters(
    requirement: CharacterRequirement,
    candidates: CharacterRecord[],
    params: ProjectParams,
  ): Promise<{ characterId: string; reason: string }> {
    if (candidates.length === 0) throw new Error('Không có ứng viên nhân vật để xếp hạng.')
    if (candidates.length === 1) {
      return { characterId: candidates[0].id, reason: 'Chỉ một nhân vật trong kho khớp giới tính và lứa tuổi.' }
    }
    const prompt = [
      this.promptFor('rankCharacters'),
      `Requirement: gender=${requirement.gender}, age ${requirement.ageMin}-${requirement.ageMax}, role=${requirement.role}, persona=${requirement.persona}`,
      `Video: ${this.paramsText(params)}`,
      `Candidates:\n${formatCandidatesForRanking(candidates)}`,
      'Return ONLY JSON: {"characterId":"best candidate id","reason":"one short sentence in Vietnamese"}',
    ].join('\n\n')
    const r = await this.call(prompt, false, { thinking: 'low', step: 'step3-character-rank' })
    const parsed = extractJson<{ characterId?: string; reason?: string }>(r.text)
    const picked = candidates.find((c) => c.id === parsed.characterId)
    if (!picked) {
      log('warn', `Agent xếp hạng trả id lạ (${parsed.characterId}) — lấy ứng viên đầu danh sách`)
      return { characterId: candidates[0].id, reason: 'Agent trả lựa chọn không hợp lệ, app lấy ứng viên đầu danh sách.' }
    }
    return { characterId: picked.id, reason: parsed.reason ?? '' }
  }

  async designCharacter(params: ProjectParams, script: ScriptDoc): Promise<CharacterBrief> {
    const prompt = [
      this.promptFor('designCharacter'),
      `Script: ${JSON.stringify({ title: script.title, style: script.style, logline: script.logline, beats: script.beats.map((b) => ({ title: b.title, visual: b.visual ?? b.action })) })}`,
      this.paramsText(params),
      'IDENTITY vs WARDROBE rule: the datasheet/RefMod identity must be the BARE character — no hats, no props, no scene accessories baked in. Put every wearable/prop item from the script (hats, bags, tools, scene outfits) into "wardrobe" instead; wardrobe is applied per shot at first-frame stage. "description" and "frontPrompt" must describe the clean identity only.',
      'Return ONLY JSON: {"kind":"human|creature","description":"English character appearance, identity only, no accessories","outfit":"English standard outfit used throughout (empty if creature wears none)","wardrobe":["English wearable/prop items from the script, e.g. red mushroom hat"],"moleSide":"none|left|right","frontPrompt":"English prompt for a clean front close-up identity portrait: NO hats, NO props, NO accessories, plain neutral presentation"}',
    ].join('\n\n')
    const r = await this.call(prompt, false, { thinking: 'medium', step: 'step4-design-character' })
    const brief = extractJson<CharacterBrief>(r.text)
    return {
      description: String(brief.description ?? ''),
      outfit: String(brief.outfit ?? ''),
      wardrobe: Array.isArray(brief.wardrobe)
        ? brief.wardrobe.map(String).filter((w) => w.trim().length > 0)
        : [],
      moleSide: brief.moleSide === 'left' || brief.moleSide === 'right' ? brief.moleSide : 'none',
      kind: brief.kind === 'creature' ? 'creature' : 'human',
      frontPrompt: brief.frontPrompt ? String(brief.frontPrompt) : undefined,
    }
  }

  async classifyCharacterSubject(
    imagePath: string,
    brief: CharacterBrief,
  ): Promise<{ subjectType: SubjectType; styleDescriptor: string; accessories: string[] }> {
    const media = [{ mime: imageMime(imagePath), dataBase64: readFileSync(imagePath).toString('base64') }]
    const text = await this.callMedia(
      [
        'Look at this character portrait (Picture 1) and classify it.',
        'subjectType: "human" for a photorealistic person; "animal" for a photorealistic animal; "object" for a product/object/robot without a living character design; "cartoon" for ANY stylized character (cartoon, anime, 3D render, clay, illustration) whether human-like or animal-like.',
        'styleDescriptor: ONE short English line for an image-generation prompt naming the rendering style first, then 2-4 defining visual traits (colors, signature items, proportions). Example: cute 3D cartoon illustration, chubby orange cat wearing a red mushroom hat, soft pastel colors',
        'accessories: list every hat, prop or accessory worn/carried by the character in this image (English, short). Empty list if the character is bare with no accessories. Ordinary clothing is not an accessory.',
        `Character context: ${brief.description}`,
        'Return ONLY JSON: {"subjectType":"human|animal|object|cartoon","styleDescriptor":"one line","accessories":["red mushroom hat"]}',
      ].join('\n'),
      media,
      { thinking: 'low', step: 'step4-subject-classify' },
    )
    const parsed = extractJson<{ subjectType?: unknown; styleDescriptor?: unknown; accessories?: unknown }>(text)
    const t = String(parsed.subjectType ?? '')
    const subjectType: SubjectType =
      t === 'animal' || t === 'object' || t === 'cartoon' ? t : 'human'
    return {
      subjectType,
      styleDescriptor: String(parsed.styleDescriptor ?? '').trim().split('\n')[0].slice(0, 200),
      accessories: Array.isArray(parsed.accessories)
        ? parsed.accessories.map(String).filter((a) => a.trim().length > 0)
        : [],
    }
  }

  async checkStyleMatch(
    frontPath: string,
    anglePath: string,
    styleDescriptor: string,
  ): Promise<{ match: boolean; reason: string; accessories: string[] }> {
    const media = [
      { mime: imageMime(frontPath), dataBase64: readFileSync(frontPath).toString('base64') },
      { mime: imageMime(anglePath), dataBase64: readFileSync(anglePath).toString('base64') },
    ]
    const text = await this.callMedia(
      [
        'Image 1 is the reference portrait (Picture 1). Image 2 is another angle that must show THE SAME character in THE SAME visual style.',
        styleDescriptor ? `Expected style: ${styleDescriptor}` : '',
        'Answer match=false ONLY on a clear mismatch: different rendering style (e.g. cartoon vs photograph), different character design/colors/signature items, or a different individual. Pose, angle, expression and background differences are expected — they are NOT mismatches.',
        'Also list in "accessories" every hat, prop or accessory worn/carried by the character in IMAGE 2 (English, short; ordinary clothing is not an accessory). Identity images must be accessory-free, so report any hat/prop you see.',
        'Return ONLY JSON: {"match":true,"reason":"one short sentence in Vietnamese","accessories":[]}',
      ]
        .filter(Boolean)
        .join('\n'),
      media,
      { thinking: 'low', step: 'step5.7-style-check' },
    )
    const parsed = extractJson<{ match?: unknown; reason?: unknown; accessories?: unknown }>(text)
    return {
      match: parsed.match === true,
      reason: String(parsed.reason ?? ''),
      accessories: Array.isArray(parsed.accessories)
        ? parsed.accessories.map(String).filter((a) => a.trim().length > 0)
        : [],
    }
  }

  /**
   * Động tác thật cho test: có video/ảnh tham chiếu thì phân tích media
   * trước (Gemini xem cả video; OpenAI/Anthropic/Meta chỉ xem ảnh —
   * video tham chiếu ở các provider đó lùi về tra cứu). Không có tham
   * chiếu dùng được thì tra cứu có grounding. Trả khối mô tả động tác
   * thật + nguồn gốc để lượt viết prompt bám theo, không bịa động tác.
   */
  private async motionGrounding(
    input: MotionTestAgentInput,
  ): Promise<{ text: string; kind: MotionGroundingKind; grounded: boolean; warning?: string }> {
    if (input.useReferenceSource === false) {
      return {
        text: '',
        kind: 'none',
        grounded: false,
        warning: 'Đã tắt nguồn tham chiếu: Agent tự sáng tạo động tác, không tra cứu Shorts (tiết kiệm token).',
      }
    }
    const refs = input.referenceMedia ?? []
    const supportsVideo = this.id === 'gemini'
    const usable = refs.filter((r) => supportsVideo || r.kind === 'image')
    const droppedVideo = refs.some((r) => r.kind === 'video') && !supportsVideo
    const warnings: string[] = []
    if (droppedVideo) {
      warnings.push(
        `Provider ${this.label} không xem được video tham chiếu — đã lùi về tra cứu động tác thật (ảnh tham chiếu vẫn được xem nếu có).`,
      )
    }
    if (usable.length > 0) {
      const totalBytes = usable.reduce((sum, r) => sum + (r.sizeBytes || 0), 0)
      const MAX_INLINE_BYTES = 20 * 1024 * 1024
      if (totalBytes > MAX_INLINE_BYTES) {
        throw new Error(
          `Video/ảnh tham chiếu động tác quá lớn (${Math.round(totalBytes / 1024 / 1024)}MB > 20MB giới hạn gửi kèm). Hãy cắt ngắn video tham chiếu hoặc giảm số ảnh rồi chạy lại.`,
        )
      }
      const cacheKeyPrompt = `motion-reference-analysis|${usable.map((r) => r.hash).join(',')}|${input.topic}|${input.movement}`
      const cached = this.cacheLookup(cacheKeyPrompt, 'motion-reference', resolveStepModel('motion-reference', this.cfg))
      if (cached) {
        return { text: cached.text, kind: 'reference', grounded: true, warning: warnings.join(' ') || undefined }
      }
      const media = usable.map((r) => ({ mime: r.mime, dataBase64: readFileSync(r.file).toString('base64') }))
      const analysisPrompt = [
        `Watch the attached ${usable.some((r) => r.kind === 'video') ? 'video' : 'images'} carefully and extract the REAL movements performed, for writing short movement-test video prompts on the topic "${input.topic}". The movements are fast: examine the video frame by frame at half-second intervals (every 0.5s) so no quick gesture is missed.`,
        'Describe only what is actually visible: each distinct movement with its name if it has one, the exact limb sequence (which arm/leg does what, in what order), timing and rhythm, direction of travel, and any signature finishing pose. Note the approximate start and end time of each movement in the video.',
        'Do NOT invent movements that are not in the reference. Do not describe faces, outfits or identity of the performer — movements only.',
        'Return ONLY JSON: {"movements":[{"name":"movement name or short label","sequence":"step-by-step limb sequence in English","timing":"rhythm and approximate timing","signature":"signature detail or finishing pose"}]}',
      ].join('\n\n')
      const text = await this.callMedia(analysisPrompt, media, { thinking: 'low', step: 'motion-reference' })
      this.cacheStore(cacheKeyPrompt, resolveStepModel('motion-reference', this.cfg), { text, grounded: true })
      return { text, kind: 'reference', grounded: true, warning: warnings.join(' ') || undefined }
    }
    // Không có tham chiếu dùng được: học động tác từ YouTube trước —
    // tra cứu có grounding tìm video hướng dẫn động tác thật trên
    // YouTube, rồi Gemini xem chính các video đó để bóc động tác.
    // Không tìm được video YouTube dùng được thì lùi về tra cứu web.
    const specified = input.movement.trim() && input.movement.trim() !== MOTION_RANDOM ? input.movement.trim() : ''
    const analysisPrompt = [
      `Watch the attached YouTube Short carefully and extract the REAL movements performed, so we can create test videos like this reference. Topic: "${input.topic}"${specified ? `, specifically: ${specified}` : ''}. The movements are fast: examine the video frame by frame at half-second intervals (every 0.5s) so no quick gesture is missed.`,
      'Describe only what is actually visible: each distinct movement with its real name if it has one, the exact limb sequence (which arm/leg does what, in what order), timing and rhythm, direction of travel, and any signature finishing pose. Note the approximate timestamp of each movement in the video.',
      'Do NOT invent movements that are not in the video. Do not describe faces, outfits or identity of the performer — movements only.',
      `List at least ${input.count} distinct movements. The source video can be any length — extract the movements themselves, do not filter by clip duration.`,
      'Return ONLY JSON: {"movements":[{"name":"real movement name","sequence":"step-by-step limb sequence in English","timing":"rhythm and approximate timing","signature":"signature detail or finishing pose"}]}',
    ].join('\n\n')
    const userYoutubeUrls = (input.youtubeUrls ?? []).map((u) => u.trim()).filter(Boolean)
    const ytCacheKey = `motion-youtube|${userYoutubeUrls.length ? userYoutubeUrls.join(',') : `${input.topic}|${specified}`}|${input.count}`
    const ytCached = this.cacheLookup(ytCacheKey, 'motion-youtube', resolveStepModel('motion-youtube', this.cfg))
    if (ytCached) {
      return { text: ytCached.text, kind: 'research', grounded: true, warning: warnings.join(' ') || undefined }
    }
    let youtubeUrls: string[] = []
    let groundingFailReason = ''
    if (userYoutubeUrls.length > 0) {
      // Người dùng gửi link mẫu: xem thẳng các video đó, không tìm kiếm.
      youtubeUrls = userYoutubeUrls.slice(0, 3)
      log('info', `Dùng ${youtubeUrls.length} link YouTube tham chiếu người dùng gửi`)
    } else {
      try {
        const findPrompt = [
          `Use Google Search NOW to find real YouTube SHORTS that clearly show movements for "${input.topic}"${specified ? `, specifically: ${specified}` : ''}. Search YouTube Shorts only (site:youtube.com/shorts) — short vertical videos under 60 seconds with clear full-body movements. Do NOT return long videos, tutorials longer than a minute, or livestreams.`,
          'Return ONLY JSON: {"videos":[{"url":"https://www.youtube.com/shorts/...","title":"video title"}]} with 2-3 public Shorts whose movements are clearly visible full-body.',
        ].join('\n\n')
        const found = await this.call(findPrompt, true, { thinking: 'medium', step: 'motion-youtube-find' })
        const fromChunks = (found.sourceUrls ?? []).filter((u) => /youtube\.com\/shorts\/|youtu\.be\//i.test(u))
        const fromText = [...found.text.matchAll(/https?:\/\/(?:www\.)?(?:youtube\.com\/shorts\/[\w-]+|youtu\.be\/[\w-]+)/g)].map((m) => m[0])
        youtubeUrls = [...new Set([...fromChunks, ...fromText])].slice(0, 3)
        log('info', `Tìm YouTube Shorts động tác: grounded=${found.grounded} · ${youtubeUrls.length} link`)
        if (youtubeUrls.length === 0) groundingFailReason = 'tra cứu không trả link Shorts nào'
      } catch (e) {
        groundingFailReason = String(e).slice(0, 160)
        log('warn', `Tìm YouTube Shorts động tác lỗi: ${groundingFailReason}`)
      }
    }
    if (youtubeUrls.length > 0) {
      try {
        const text = await this.callYouTube(analysisPrompt, youtubeUrls.slice(0, 2), {
          thinking: 'low',
          step: 'motion-youtube',
        })
        this.cacheStore(ytCacheKey, resolveStepModel('motion-youtube', this.cfg), { text, grounded: true })
        return {
          text,
          kind: 'research',
          grounded: true,
          warning: warnings.join(' ') || undefined,
        }
      } catch (e) {
        groundingFailReason = `Gemini xem video YouTube lỗi: ${String(e).slice(0, 140)}`
        log('warn', groundingFailReason)
      }
    }
    // Lùi về tra cứu web có grounding.
    const researchPrompt = [
      `Use Google Search NOW to research real, named movements for "${input.topic}"${specified ? `, specifically: ${specified}` : ''}. You must actually search the web for current sources (tutorials, dance breakdowns, official guides) and base every movement on what the sources document. Do not answer from memory alone.`,
      'For each movement give: its real name, how it is actually performed as a step-by-step limb sequence (which arm/leg does what, in what order), its rhythm/timing, and any signature finishing pose. Only include movements that genuinely belong to this topic/style and are documented in your sources — never invent a movement and label it as this style.',
      `List at least ${input.count} distinct movements. Sources can be any length — extract the movements themselves, do not filter by clip duration.`,
      'Return ONLY JSON: {"movements":[{"name":"real movement name","sequence":"step-by-step limb sequence in English","timing":"rhythm and approximate timing","signature":"signature detail or finishing pose"}]}',
    ].join('\n\n')
    let research: GeminiResult
    try {
      research = await this.call(researchPrompt, true, { thinking: 'medium', step: 'motion-research' })
      if (!research.grounded) {
        log('warn', 'Tra cứu chưa có nguồn thật, thử lại grounded với yêu cầu tìm kiếm mạnh hơn.')
        research = await this.call(
          `${researchPrompt}\n\nIMPORTANT: Your previous answer had no web sources. Search the web now and ground every movement in the sources you find; name the source for each movement.`,
          true,
          { thinking: 'medium', step: 'motion-research', cacheable: false },
        )
        if (!research.grounded && !groundingFailReason) groundingFailReason = 'model không thực hiện tìm kiếm web trong cả hai lượt'
      }
    } catch (e) {
      if (!groundingFailReason) groundingFailReason = String(e).slice(0, 160)
      log('warn', `Tra cứu động tác thật không dùng được, lùi về không grounding: ${groundingFailReason}`)
      research = await this.call(researchPrompt, false, { thinking: 'medium', step: 'motion-research', cacheable: false })
    }
    if (!research.grounded) {
      warnings.push(
        `Tra cứu không trả nguồn thật — động tác trong batch này chưa được kiểm chứng nguồn.${groundingFailReason ? ` Lý do: ${groundingFailReason}` : ''} Hãy tải video tham chiếu động tác để lấy động tác thật chắc chắn hơn.`,
      )
    }
    return {
      text: research.text,
      kind: research.grounded ? 'research' : 'none',
      grounded: research.grounded,
      warning: warnings.join(' ') || undefined,
    }
  }

  async writeMotionTestPrompts(
    input: MotionTestAgentInput,
    opts: { fresh?: boolean } = {},
  ): Promise<MotionPromptResult> {
    const grounding = await this.motionGrounding(input)
    const sourceOff = input.useReferenceSource === false
    const movement =
      !input.movement.trim() || input.movement.trim() === MOTION_RANDOM
        ? sourceOff
          ? 'random — invent a different plausible movement per prompt'
          : 'random — choose different real movements from the grounded movement list below, one per prompt'
        : input.movement.trim()
    const cameraAngle =
      !input.cameraAngle.trim() || input.cameraAngle.trim() === MOTION_RANDOM
        ? 'random — vary the camera angle across prompts'
        : input.cameraAngle.trim()
    const cameraMove =
      !input.cameraMove.trim() || input.cameraMove.trim() === MOTION_RANDOM
        ? 'random — vary the camera movement across prompts'
        : input.cameraMove.trim()
    const prompt = [
      fillPrompt(this.promptFor('motionTestPrompts'), {
        soLuong: input.count,
        chuDe: input.topic,
        boiCanh: input.setting,
        bieuCam: input.expression,
        dongTac: movement,
        gocMay: cameraAngle,
        chuyenDongMay: cameraMove,
        thoiLuong: input.durationSec,
      }),
      ...(sourceOff
        ? [`Reference source is OFF for this batch: invent the movements yourself. Each movement must be physically plausible, clearly described as a step-by-step limb sequence, and fit ${input.durationSec} seconds.`]
        : [
            `Grounded real movements (${grounding.kind === 'reference' ? 'extracted from the user reference media' : 'from web research'} — use ONLY these movements; describe the actual limb sequence from the list, adapted to fit ${input.durationSec} seconds; never invent a movement that is not in this list and never label an invented movement as "${input.topic}"):`,
            grounding.text,
          ]),
      `aspect=${input.aspectRatio} | duration=${input.durationSec}s | count=${input.count} | cameraAngle=${cameraAngle} | cameraMove=${cameraMove} | grounding=${grounding.kind} | refs=${(input.referenceMedia ?? []).map((r) => r.hash).join(',')}`,
      `Return ONLY a JSON array of exactly ${input.count} strings, one prompt per string. No notes, no explanations.`,
    ].join('\n\n')
    // Model như cấu hình (Flash), thinking low: viết prompt động tác
    // ngắn nhẹ hơn viết kịch bản. Đệm theo hash đầu vào qua cơ chế đệm
    // sẵn có (khóa chứa băm file tham chiếu); fresh=true bỏ tra đệm,
    // vẫn lưu bản mới.
    const callOpts: AgentCallOptions = { thinking: 'low', step: 'motion-test', forceFresh: opts.fresh }
    const first = await this.call(prompt, false, callOpts)
    let prompts = cleanMotionPrompts(extractJson<unknown>(first.text))
    const issues = motionPromptIssues(prompts, input.count)
    if (issues.length > 0) {
      log('warn', `Prompt test động tác chưa đạt (${issues.join('; ')}), gọi lại một vòng.`)
      const fixPrompt = [
        prompt,
        `Previous version issues: ${issues.join('; ')}`,
        `Previous: ${JSON.stringify(prompts)}`,
        'Rewrite the full JSON array fixing every issue. Keep using only the grounded movements above.',
      ].join('\n\n')
      const retry = await this.call(fixPrompt, false, { thinking: 'low', step: 'motion-test', cacheable: false })
      prompts = cleanMotionPrompts(extractJson<unknown>(retry.text))
      const retryIssues = motionPromptIssues(prompts, input.count)
      if (retryIssues.length > 0) {
        throw new Error(`Agent không trả đủ prompt test động tác đạt yêu cầu: ${retryIssues.join('; ')}`)
      }
    }
    if (grounding.warning) log('warn', `Test động tác: ${grounding.warning}`)
    return {
      prompts,
      groundingKind: grounding.kind,
      grounded: grounding.grounded,
      warning: grounding.warning,
    }
  }

  async translatePrompt(text: string): Promise<string> {
    const { text: out } = await this.call(
      `Translate this image description to English as an image prompt. Keep every detail of camera, lens, lighting, composition and objects. Flowing prose, no labels, nothing added or removed. Return only the translation:\n\n${text}`,
      false,
      { thinking: 'low', step: 'translate' },
    )
    return out.trim()
  }

  async writeKeyframePrompts(
    shots: Shot[],
    script: ScriptDoc,
    params: ProjectParams,
    brief: CharacterBrief | null,
    slotsByShot?: Record<string, import('../../../src/lib/pipeline/types').KeyframeSlotInfo>,
  ): Promise<Record<string, { first: string; last?: string }>> {
    // Step 7.0 — một lượt gọi batch cho mọi shot. Agent suy first frame
    // từ trạng thái bắt đầu hành động + hướng quay (last frame FL2VA từ
    // trạng thái cuối hành động) và viết thẳng prompt tiếng Anh; app chỉ
    // gắn câu gọi khe tham chiếu, không dịch lại (tránh đốt token lần hai).
    const prompt = [
      this.promptFor('writeKeyframePrompts'),
      'Derive each first frame from the shot\'s action start state together with its camera, composition and lighting; the shot\'s video prompt describes the same action, so the frame must match the action\'s opening moment exactly. For FL2VA_LOCK shots, derive the last frame from the action end state. Write the prompt body only, in English. Do NOT mention reference picture numbers or attached images — the app appends reference lines separately. Refer to the recurring character simply as "the character"; identity (face, hair, body) comes from the reference image, so never describe the face, hair, mole or body build. Describe only the still image: subject placement, pose at that moment, setting, light, camera.',
      brief?.wardrobe?.length
        ? `Wardrobe tách khỏi nhận diện (mặc vào theo shot, datasheet/RefMod là nhân vật trần): ${brief.wardrobe.join(', ')}. Shot nào nhân vật xuất hiện trước máy thì prompt của shot đó phải mặc/cầm các món này lên nhân vật; shot POV hoặc không có nhân vật thì không nhắc.`
        : '',
      brief
        ? `Character brief (identity only, for context): ${brief.description}${brief.outfit ? ` Standard outfit: ${brief.outfit}.` : ''}`
        : 'No recurring character: do not invent people unless a shot action explicitly shows one.',
      `Script: ${script.title} — ${script.logline}`,
      this.paramsText(params),
      `Shots: ${JSON.stringify(
        shots.map((s) => ({
          id: s.id,
          join: s.join,
          action: s.action,
          camera: s.camera,
          lens: s.lens,
          lighting: s.lighting,
          composition: s.composition,
          actionAxis: s.actionAxis,
          referenceSlots: slotsByShot?.[s.id],
        })),
      )}`,
      'POV shots (referenceSlots.pov = true): first-person view, the camera is the character\'s own eyes; only hands may enter the frame, no face or full person visible.',
      'Return ONLY JSON keyed by shot id: {"S1":{"first":"first frame image prompt body","last":"last frame image prompt body, FL2VA_LOCK only"}} — one entry per shot, every shot included.',
    ]
      .filter(Boolean)
      .join('\n\n')
    const out = extractJson<Record<string, { first: string; last?: string }>>(
      (await this.call(prompt, false, { thinking: 'low', step: 'step7-keyframe-prompts' })).text,
    )
    return out
  }
}
