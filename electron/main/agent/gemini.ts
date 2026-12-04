import { DEFAULT_AGENT_PROMPTS, fillPrompt, type AgentPrompts } from '../../../src/lib/pipeline/agentPrompts'
import { cleanIdea, ideaIssues } from '../../../src/lib/pipeline/ideas'
import { isPovShotText } from '../../../src/lib/pipeline/keywords'
import { parseVisionScore, type VisionScore } from '../../../src/lib/pipeline/qc'
import type {
  CharacterBrief,
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'
import { readFileSync } from 'fs'
import { log } from '../logger'
import type { AgentConfig, AgentProvider } from './types'

export const FALLBACK_MODEL = 'gemini-3.5-flash-lite'

/** Prompt chấm take: shot POV chấm tay + hành động + vật thể, không đòi mặt nhân vật (máy là mắt nhân vật, ảnh tham chiếu là first frame của shot). */
export function buildScoreTakePrompt(shot: Shot): string {
  const pov = isPovShotText(`${shot.promptH3 ?? ''} ${shot.firstFrame ?? ''} ${shot.composition ?? ''} ${shot.camera ?? ''} ${shot.action ?? ''}`)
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

export interface GeminiResult {
  text: string
  grounded: boolean
}

function extractJson<T>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim()
  const start = cleaned.search(/[[{]/)
  if (start < 0) throw new Error('Agent không trả JSON.')
  return JSON.parse(cleaned.slice(start)) as T
}

/**
 * Provider Gemini thật: gọi generateContent. suggestIdeas thử tool
 * google_search (grounding); lỗi/quota/không hỗ trợ thì lùi về gọi
 * không grounding và ghi grounded=false để UI báo "chưa kiểm chứng".
 * Model chính lỗi 404/503 thì gọi lại bằng model dự phòng.
 */
export class GeminiAgent implements AgentProvider {
  id = 'gemini'
  label = 'Gemini'

  constructor(
    protected cfg: AgentConfig,
    private opts: { sleep?: (ms: number) => Promise<void> } = {},
  ) {}

  protected promptFor(key: keyof AgentPrompts): string {
    return this.cfg.prompts?.[key]?.trim() || DEFAULT_AGENT_PROMPTS[key]
  }

  protected async call(prompt: string, useGrounding: boolean): Promise<GeminiResult> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const primary = this.cfg.model || 'gemini-3.8-flash'
    // Model chính hay quá tải 503 lúc cao điểm: luân phiên model chính/dự phòng
    // với chờ tăng dần thay vì bỏ cuộc sau một vòng.
    const attempts = [primary, FALLBACK_MODEL, primary]
    const waitsMs = [3_000, 8_000]
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    let lastErr: Error | null = null
    for (const [idx, model] of attempts.entries()) {
      try {
        const url = `${this.cfg.apiUrl.replace(/\/$/, '')}/models/${model}:generateContent`
        const body: Record<string, unknown> = {
          contents: [{ parts: [{ text: prompt }] }],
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
          throw new Error(`Gemini HTTP ${res.status}: ${txt.slice(0, 300)}`)
        }
        const data = (await res.json()) as {
          candidates?: {
            content?: { parts?: { text?: string }[] }
            groundingMetadata?: unknown
          }[]
        }
        const cand = data.candidates?.[0]
        const text = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('')
        if (!text) throw new Error('Gemini trả về rỗng.')
        return { text, grounded: Boolean(cand?.groundingMetadata) }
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

  private paramsText(params: ProjectParams): string {
    return [
      `Kiểu video: ${params.videoKind}`,
      `Thời lượng: ${params.durationSec} giây`,
      `Nội dung: ${params.content}`,
      `Thể loại: ${params.genres.join(', ')}`,
      `Tỉ lệ khung: ${params.aspectRatio}`,
      `Âm thanh: ${params.audioMode === 'thoai' ? 'có thoại tiếng Việt' : 'câm'}`,
      params.character ? `Nhân vật: ${params.character}` : '',
      params.setting ? `Bối cảnh: ${params.setting}` : '',
      (params.referenceImages ?? []).some((r) => r.role === 'character')
        ? 'Người dùng cung cấp ảnh nhân vật/KOC thật: kịch bản và prompt phải dùng đúng nhân vật này, không bịa nhân vật khác.'
        : '',
      (params.referenceImages ?? []).some((r) => r.role === 'product')
        ? 'Người dùng cung cấp ảnh sản phẩm: sản phẩm phải xuất hiện nguyên vẹn, đúng hình dáng/màu sắc trong các shot.'
        : '',
      (params.referenceImages ?? []).some((r) => r.role === 'setting')
        ? 'Người dùng cung cấp ảnh bối cảnh: dùng bối cảnh này làm nền chính.'
        : '',
      params.existingRefmod ? `Dùng LoRA RefMod có sẵn "${params.existingRefmod}" cho nhân vật.` : '',
    ]
      .filter(Boolean)
      .join('\n')
  }

  async suggestIdeas(params: ProjectParams): Promise<IdeaSuggestion[]> {
    const hasProductRef = (params.referenceImages ?? []).some((r) => r.role === 'product')
    const prompt = [
      fillPrompt(this.promptFor('suggestIdeas'), {
        theLoai: params.genres.join(', ') || 'ngắn',
        chuDe: hasProductRef ? 'quảng cáo sản phẩm trong ảnh tham chiếu' : `về ${params.content}`,
        noiDung: params.content,
        thoiLuong: params.durationSec,
      }),
      'Trả về DUY NHẤT JSON: {"product":"giới thiệu ngắn gọn sản phẩm/chủ đề","ideas":[{"trend":"tên trend","idea":"nội dung ý tưởng","message":"thông điệp"}]}',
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
    } else {
      try {
        result = await this.call(prompt, true)
      } catch (e) {
        log('warn', `Grounding không dùng được, lùi về không grounding: ${String(e).slice(0, 200)}`)
        result = await this.call(prompt, false)
      }
    }
    log('info', `Agent gợi ý ý tưởng (grounded=${result.grounded}): ${result.text.slice(0, 600)}`)
    const parseIdeas = (text: string): IdeaSuggestion[] => {
      const raw = extractJson<unknown>(text)
      if (Array.isArray(raw)) return (raw as IdeaSuggestion[]).map(cleanIdea)
      const obj = raw as { product?: string; ideas?: { trend?: string; idea?: string; message?: string }[] }
      return (obj.ideas ?? []).map((it, i) =>
        cleanIdea({
          id: `idea-${i + 1}`,
          title: it.trend ?? '',
          hook: it.message ?? '',
          summary: it.idea ?? '',
          whyTrend: it.trend ?? '',
          productNote: obj.product,
          grounded: false,
        }),
      )
    }
    let ideas = parseIdeas(result.text)
    const issues = ideaIssues(ideas)
    if (issues.length > 0) {
      log('warn', `Ý tưởng chưa đủ cấu trúc (${issues.join(' ')}), gọi lại một vòng.`)
      const fixPrompt = [
        prompt,
        `Bản trước thiếu cấu trúc: ${issues.join(' ')}`,
        `Bản trước: ${JSON.stringify(ideas)}`,
        'Viết lại toàn bộ mảng JSON cho đủ cấu trúc.',
      ].join('\n\n')
      const retry = await this.call(fixPrompt, false)
      log('info', `Agent viết lại ý tưởng: ${retry.text.slice(0, 600)}`)
      ideas = parseIdeas(retry.text)
      const retryIssues = ideaIssues(ideas)
      if (retryIssues.length > 0) log('warn', `Ý tưởng viết lại vẫn thiếu cấu trúc: ${retryIssues.join(' ')}`)
      return ideas.map((i) => ({ ...i, grounded: result.grounded }))
    }
    return ideas.map((i) => ({ ...i, grounded: result.grounded }))
  }

  async analyzeIdea(ideaText: string, params: ProjectParams) {
    const prompt = [
      this.promptFor('analyzeIdea'),
      `Ý tưởng: ${ideaText}`,
      this.paramsText(params),
      'Trả về DUY NHẤT JSON: {"analysis":"...","risks":["..."]}',
    ].join('\n\n')
    const r = await this.call(prompt, false)
    return extractJson<{ analysis: string; risks: string[] }>(r.text)
  }

  async writeScript(ideaText: string, analysis: string, params: ProjectParams): Promise<ScriptDoc> {
    const prompt = [
      fillPrompt(this.promptFor('writeScript'), {
        theLoai: params.genres.join(', ') || '',
        thoiLuong: params.durationSec,
        yTuong: ideaText,
        phanTich: analysis,
      }),
      `Ý tưởng đã duyệt: ${ideaText}`,
      `Phân tích: ${analysis}`,
      this.paramsText(params),
      params.audioMode === 'thoai'
        ? 'Video có thoại: nhịp nào có thoại thì ghi dialogue {speaker, line}, mỗi câu vừa một cảnh quay.'
        : 'Video câm: không thoại nhân vật, phần audio tả nhạc và hiệu ứng âm thanh.',
      'Kèm chấm khả thi tạo bằng AI video 8 tiêu chí (một nhân vật chính; toàn thân rõ; máy đơn giản; mỗi shot một việc khó; động tác dạy bằng chữ được; tay/đạo cụ ít rủi ro; trang phục/bối cảnh không quá phức tạp; nhịp vừa shot dưới 5 giây), mỗi tiêu chí 0-2 điểm.',
      'Trả về DUY NHẤT JSON: {"title":"tên dự án","style":"phong cách","soundDesign":"âm thanh tổng thể","logline":"câu chuyện tóm tắt","beats":[{"id":"beat-1","title":"...","durationSec":4,"camera":"góc máy & chuyển động","visual":"hình ảnh chi tiết","audio":"âm thanh & lời bình","action":"diễn biến","dialogue":{"speaker":"...","line":"..."}}],"feasibility":{"verdict":"lam_duoc|don_gian_hoa|can_motion_transfer|bo","score":0,"notes":["..."]}}',
    ].join('\n\n')
    const r = await this.call(prompt, false)
    return extractJson<ScriptDoc>(r.text)
  }

  async breakdownShots(script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    const prompt = [
      this.promptFor('breakdownShots'),
      `Kịch bản: ${JSON.stringify(script)}`,
      this.paramsText(params),
      'Trả về DUY NHẤT một mảng JSON các cảnh quay: [{"id":"S1","framesUsed":96,"join":"CONTINUE|NEW_ANGLE|FL2VA_LOCK","camera":"góc máy và chuyển động máy","lens":"ống kính","lighting":"ánh sáng","composition":"bố cục","actionAxis":"trục hành động","firstFrame":"mô tả khung hình đầu","lastFrame":"mô tả khung hình cuối","dialogue":{"speaker":"...","line":"..."}}] — framesUsed là số frame ở 24fps, mỗi shot dưới 120 frame, tổng framesUsed khớp thời lượng mục tiêu.',
    ].join('\n\n')
    const r = await this.call(prompt, false)
    return extractJson<Shot[]>(r.text)
  }

  async writePrompts(shots: Shot[], script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    // Prompt video do Agent viết (app không phải AI, không tự sáng tạo nội dung).
    // Thiếu prompt shot nào thì gọi lại một lần; vẫn thiếu thì báo lỗi rõ ràng,
    // app không tự dựng prompt thay Agent.
    const prompt = [
      this.promptFor('writePrompts'),
      `Kịch bản: ${script.title} — ${script.logline}`,
      this.paramsText(params),
      `Các shot quay: ${JSON.stringify(shots)}`,
      'Trả về DUY NHẤT JSON: {"<shotId>":"prompt H3 tiếng Anh"}',
    ].join('\n\n')
    let lastErr: Error | null = null
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await this.call(prompt, false)
        const map = extractJson<Record<string, string>>(r.text)
        const missing = shots.filter((s) => !map[s.id]?.trim())
        if (missing.length === 0)
          return shots.map((s) => ({ ...s, promptH3: map[s.id] }))
        lastErr = new Error(`Agent thiếu prompt cho shot: ${missing.map((s) => s.id).join(', ')}`)
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e))
      }
    }
    throw new Error(`Agent chưa viết được prompt video H3 (${lastErr?.message ?? ''}). Thử lại sau ít phút.`)
  }

  /** Gọi Gemini đa phương thức (text + ảnh/audio inline base64). */
  protected async callMedia(
    prompt: string,
    media: { mime: string; dataBase64: string }[]
  ): Promise<string> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const models = [this.cfg.model || 'gemini-3.8-flash', FALLBACK_MODEL]
    let lastErr: Error | null = null
    for (const model of models) {
      try {
        const url = `${this.cfg.apiUrl.replace(/\/$/, '')}/models/${model}:generateContent`
        const parts: unknown[] = [{ text: prompt }]
        for (const m of media) parts.push({ inlineData: { mimeType: m.mime, data: m.dataBase64 } })
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.cfg.apiKey },
          body: JSON.stringify({ contents: [{ parts }] }),
          signal: AbortSignal.timeout(120_000),
        })
        if (!res.ok) {
          const txt = await res.text().catch(() => '')
          throw new Error(`Gemini HTTP ${res.status}: ${txt.slice(0, 300)}`)
        }
        const data = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[]
        }
        const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
        if (!text) throw new Error('Gemini trả về rỗng.')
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
      media
    )
    return parseVisionScore(extractJson<unknown>(text))
  }

  async needsConsistentCharacter(script: ScriptDoc, params: ProjectParams) {
    const prompt = [
      'Đọc kịch bản video sau và trả lời: video có NGƯỜI hoặc SINH VẬT (thú cưng, nhân vật hoạt hình...) xuất hiện lặp lại qua nhiều shot, cần giữ nguyên nhận diện nhất quán hay không?',
      'Chỉ trả true khi có một nhân vật/sinh vật chính cụ thể phải giống nhau ở mọi shot. Phong cảnh, đồ vật, xe cộ, thiên nhiên thuần túy thì false.',
      params.character ? `Người dùng đã khai nhân vật chính: ${params.character}` : '',
      `Kịch bản: ${JSON.stringify(script)}`,
      'Trả về DUY NHẤT JSON: {"value":true,"reason":"một câu ngắn"}',
    ]
      .filter(Boolean)
      .join('\n\n')
    const r = await this.call(prompt, false)
    const parsed = extractJson<{ value: boolean; reason: string }>(r.text)
    return { value: Boolean(parsed.value) || Boolean(params.character?.trim()), reason: parsed.reason ?? '' }
  }

  async designCharacter(params: ProjectParams, script: ScriptDoc): Promise<CharacterBrief> {
    const prompt = [
      this.promptFor('designCharacter'),
      `Kịch bản: ${JSON.stringify({ title: script.title, style: script.style, logline: script.logline, beats: script.beats.map((b) => ({ title: b.title, visual: b.visual ?? b.action })) })}`,
      this.paramsText(params),
      'Trả về DUY NHẤT JSON: {"kind":"human|creature","description":"mô tả ngoại hình nhân vật tiếng Anh","outfit":"trang phục chuẩn tiếng Anh dùng xuyên suốt (sinh vật không mặc đồ thì để trống)","moleSide":"none|left|right","frontPrompt":"prompt tiếng Anh tạo ảnh close-up chính diện nhân vật chính"}',
    ].join('\n\n')
    const r = await this.call(prompt, false)
    const brief = extractJson<CharacterBrief>(r.text)
    return {
      description: String(brief.description ?? ''),
      outfit: String(brief.outfit ?? ''),
      moleSide: brief.moleSide === 'left' || brief.moleSide === 'right' ? brief.moleSide : 'none',
      kind: brief.kind === 'creature' ? 'creature' : 'human',
      frontPrompt: brief.frontPrompt ? String(brief.frontPrompt) : undefined,
    }
  }

  async translatePrompt(text: string): Promise<string> {
    const { text: out } = await this.call(
      `Dịch đoạn mô tả ảnh sau sang tiếng Anh để làm prompt tạo ảnh, giữ nguyên mọi chi tiết về góc máy, ống kính, ánh sáng, bố cục và vật thể, viết thành văn xuôi liền mạch không nhãn mục, không thêm bớt nội dung. Chỉ trả về bản dịch:\n\n${text}`,
      false,
    )
    return out.trim()
  }

  async writeKeyframePrompts(
    shots: Shot[],
    script: ScriptDoc,
    params: ProjectParams,
    brief: CharacterBrief | null,
  ): Promise<Record<string, { first: string; last?: string }>> {
    const hasAttachments = (params.referenceImages ?? []).length > 0 || Boolean(brief)
    const prompt = [
      this.promptFor('writeKeyframePrompts'),
      hasAttachments
        ? 'có ảnh đính kèm: mỗi prompt phải có ghi chú sử dụng ảnh đính kèm làm tham chiếu'
        : '',
      brief
        ? 'Nhân vật đã có ảnh close-up chính diện làm Picture 1: prompt gọi nhân vật là "the character from Picture 1"'
        : '',
      `Kịch bản: ${script.title} — ${script.logline}`,
      this.paramsText(params),
      `Các shot: ${JSON.stringify(
        shots.map((s) => ({
          id: s.id,
          join: s.join,
          camera: s.camera,
          lens: s.lens,
          lighting: s.lighting,
          composition: s.composition,
          actionAxis: s.actionAxis,
          firstFrame: s.firstFrame,
          lastFrame: s.lastFrame,
        })),
      )}`,
      'Trả về DUY NHẤT JSON: {"S1":{"first":"prompt first frame","last":"prompt last frame nếu FL2VA_LOCK"}}',
    ]
      .filter(Boolean)
      .join('\n\n')
    const parse = (text: string) =>
      extractJson<Record<string, { first: string; last?: string }>>(text)
    let out = parse((await this.call(prompt, false)).text)
    // Khóa thao tác: có ảnh đính kèm thì prompt phải có ghi chú sử dụng ảnh đính kèm.
    const mentionsRef = (s?: string) =>
      /attached|reference image|picture 1|ảnh đính kèm|ảnh tham chiếu/i.test(s ?? '')
    const missingNote = () =>
      shots.some(
        (s) =>
          !mentionsRef(out[s.id]?.first) ||
          (s.join === 'FL2VA_LOCK' && out[s.id]?.last && !mentionsRef(out[s.id]?.last)),
      )
    if (hasAttachments && missingNote()) {
      const retry = await this.call(
        `${prompt}\n\nBản trước thiếu ghi chú sử dụng ảnh đính kèm ở một số prompt. Viết lại toàn bộ JSON, mỗi prompt phải ghi rõ sử dụng ảnh đính kèm làm tham chiếu.`,
        false,
      )
      out = parse(retry.text)
      if (missingNote()) {
        // Ghi chú tham chiếu là khóa thao tác của pipeline: bổ sung câu ghi chú
        // sự thật vào prompt còn thiếu, không đổi phần sáng tạo của Agent.
        for (const s of shots) {
          const rec = out[s.id]
          if (!rec) continue
          if (!mentionsRef(rec.first))
            rec.first = `${rec.first} Use the attached reference image as the visual reference.`
          if (rec.last && !mentionsRef(rec.last))
            rec.last = `${rec.last} Use the attached reference image as the visual reference.`
        }
      }
    }
    return out
  }

  async scoreDatasheetImage(input: {
    imageBase64: string
    mime: string
    angle: string
    brief: CharacterBrief
    expectFullBody: boolean
  }): Promise<VisionScore> {
    const mole =
      input.brief.moleSide === 'none'
        ? 'Nhân vật không có nốt ruồi: mặt phải sạch, không chấm/nốt ruồi lạ.'
        : `Nốt ruồi nhận diện phải nằm dưới mắt phía ${input.brief.moleSide === 'left' ? 'trái' : 'phải'} màn hình, chỉ một nốt.`
    const prompt = [
      `Chấm ảnh datasheet nhân vật góc "${input.angle}" để làm tham chiếu nhận diện cho video AI.`,
      `Nhân vật chuẩn: ${input.brief.description}. Trang phục chuẩn: ${input.brief.outfit}.`,
      'Kiểm tra nghiêm ngặt: (1) hai mắt cùng hình dáng, mí hai bên khớp, con ngươi tròn và hướng nhìn hai mắt khớp, lông mi không bết/vẽ; (2) mặt không méo, tay không biến dạng; (3) trang phục đúng chuẩn; (4) đúng góc chụp yêu cầu.',
      input.expectFullBody
        ? 'Ảnh toàn thân: tỷ lệ khoảng 8 đầu người, chân dài khoảng 47-49% chiều cao, đầu kích thước tự nhiên không to quá khổ, thấy đủ từ đầu tới giày.'
        : 'Ảnh chân dung: mặt rõ nét, mắt đọc rõ ở mức chi tiết.',
      mole,
      'Lỗi mắt (hai mắt khác hình/mí lệch/con ngươi lệch) hoặc mặt méo là lỗi nghiêm trọng, score tối đa 4.',
    ].join('\n')
    return this.visionScore(prompt, [{ mime: input.mime, dataBase64: input.imageBase64 }])
  }

  async scoreKeyframe(input: {
    imageBase64: string
    mime: string
    referenceBase64: string[]
    shotDescription: string
  }): Promise<VisionScore> {
    const prompt = [
      'Chấm ảnh keyframe cho video AI. Ảnh đầu tiên là keyframe cần chấm; các ảnh sau là datasheet tham chiếu nhận diện.',
      `Mô tả shot: ${input.shotDescription}`,
      'Kiểm tra: (1) nhân vật trong keyframe là cùng một người với datasheet (mặt, tóc, trang phục); (2) tư thế/bối cảnh khớp mô tả shot; (3) mắt không lỗi (hai mắt khớp hình/mí, con ngươi tròn cùng hướng), tay không biến dạng nghiêm trọng.',
      'Sai người hoặc mặt méo là lỗi nghiêm trọng, score tối đa 4.',
    ].join('\n')
    return this.visionScore(prompt, [
      { mime: input.mime, dataBase64: input.imageBase64 },
      ...input.referenceBase64.map((d) => ({ mime: input.mime, dataBase64: d })),
    ])
  }

  async scoreTake(input: {
    framesBase64: string[]
    mime: string
    referenceBase64: string[]
    shot: Shot
    params: ProjectParams
  }): Promise<VisionScore> {
    const prompt = buildScoreTakePrompt(input.shot)
    return this.visionScore(prompt, [
      ...input.framesBase64.map((d) => ({ mime: input.mime, dataBase64: d })),
      ...input.referenceBase64.map((d) => ({ mime: input.referenceMime ?? input.mime, dataBase64: d })),
    ])
  }

  async scoreJoin(input: { prevLastBase64: string; nextFirstBase64: string; mime: string }): Promise<VisionScore> {
    const prompt = [
      'Chấm khớp nối hai shot video liên tiếp. Ảnh 1: frame cuối shot trước. Ảnh 2: frame đầu shot sau (sinh từ frame gần cuối shot trước).',
      'Kiểm tra: cùng nhân vật, cùng bối cảnh/ánh sáng, tư thế nối tiếp tự nhiên, không nhảy vị trí đột ngột. Score cao khi hai frame gần như liên tục.',
    ].join('\n')
    return this.visionScore(prompt, [
      { mime: input.mime, dataBase64: input.prevLastBase64 },
      { mime: input.mime, dataBase64: input.nextFirstBase64 },
    ])
  }

  async scoreIdentity(input: {
    framesBase64: string[]
    mime: string
    referenceBase64: string[]
  }): Promise<VisionScore> {
    const prompt = [
      'Chấm nhận diện clip test RefMod: các frame đầu trích từ clip test, ảnh cuối là datasheet chuẩn.',
      'Kiểm tra nhân vật trong clip có phải cùng một người với datasheet không (mặt, tóc, dáng, trang phục), mắt có lỗi nghiêm trọng không. Sai người: score tối đa 3.',
    ].join('\n')
    return this.visionScore(prompt, [
      ...input.framesBase64.map((d) => ({ mime: input.mime, dataBase64: d })),
      ...input.referenceBase64.map((d) => ({ mime: input.mime, dataBase64: d })),
    ])
  }

  async transcribeAudio(input: { audioBase64: string; mime: string; expectedLine: string }): Promise<{ transcript: string }> {
    const text = await this.callMedia(
      'Nghe đoạn audio và chép lại nguyên văn lời nói tiếng Việt trong đó. Chỉ trả về DUY NHẤT JSON: {"transcript":"..."} — không có lời nói thì transcript rỗng.',
      [{ mime: input.mime, dataBase64: input.audioBase64 }]
    )
    const parsed = extractJson<{ transcript?: string }>(text)
    return { transcript: String(parsed.transcript ?? '') }
  }

  async reviseShotPrompt(shot: Shot, script: ScriptDoc, params: ProjectParams, failureReasons: string[]): Promise<string> {
    const prompt = [
      'Sửa prompt video H3 của shot sau vì các take trước bị loại. Giữ đúng nhịp kịch bản, sáu trường quay phim và tag <Subject 1>; đơn giản hóa hành động khó (ít cử động tay gần mặt, một việc khó duy nhất), giữ nhận diện trong RefMod nên không tả mặt/tóc/trang phục.',
      `Lý do take bị loại: ${failureReasons.join('; ')}`,
      `Shot: ${JSON.stringify({ ...shot, promptH3: undefined })}`,
      `Prompt hiện tại: ${shot.promptH3 ?? ''}`,
      `Kịch bản: ${script.title} — ${script.logline}`,
      this.paramsText(params),
      'Trả về DUY NHẤT JSON: {"promptH3":"prompt mới đầy đủ"}',
    ].join('\n\n')
    const r = await this.call(prompt, false)
    const parsed = extractJson<{ promptH3?: string }>(r.text)
    return String(parsed.promptH3 ?? shot.promptH3 ?? '')
  }

  async shortenDialogue(line: string): Promise<string> {
    const prompt = `Rút ngắn câu thoại tiếng Việt sau còn tối đa 8 chữ, giữ ý chính và cảm xúc: "${line}". Trả về DUY NHẤT JSON: {"line":"..."}`
    const r = await this.call(prompt, false)
    const parsed = extractJson<{ line?: string }>(r.text)
    return String(parsed.line ?? line)
  }
}
