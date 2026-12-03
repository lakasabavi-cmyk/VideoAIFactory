import { cleanIdea, ideaIssues } from '../../../src/lib/pipeline/ideas'
import { parseVisionScore, type VisionScore } from '../../../src/lib/pipeline/qc'
import type {
  CharacterBrief,
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'
import { log } from '../logger'
import type { AgentConfig, AgentProvider } from './types'

export const FALLBACK_MODEL = 'gemini-3.5-flash-lite'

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
    const rules = [
      'LUẬT VĂN BẢN BẮT BUỘC:',
      '- Viết tiếng Việt chuẩn, câu ngắn rõ nghĩa, không sai chính tả.',
      '- "summary" chỉ kể câu chuyện trong 1-2 câu, tối đa 220 ký tự. TUYỆT ĐỐI không dùng ngoặc đơn, không nhét mô tả nhân vật vào summary.',
      '- Mô tả nhân vật chỉ nằm ở "characterHint" (ngắn, dưới 10 chữ); bối cảnh chỉ nằm ở "settingHint".',
      '- Không bịa thêm người, động vật hay vật thể ngoài thông số đã cho. Không lặp cùng một cụm chữ ở nhiều ý tưởng.',
      '- Mỗi ý tưởng khác nhau rõ rệt về diễn biến, không chỉ đổi tên.',
    ].join('\n')
    const hasProductRef = (params.referenceImages ?? []).some((r) => r.role === 'product')
    const prompt = [
      `Dựa trên các trend video ngắn gần đây, tạo 5 ý tưởng ngắn gọn cho video ${params.genres.join(', ') || 'ngắn'} ${hasProductRef ? 'quảng cáo sản phẩm trong ảnh tham chiếu người dùng đã tải lên' : `về ${params.content}`}. Ý tưởng là video gốc lấy cảm hứng từ trend, không dựng lại video trend của ai.`,
      this.paramsText(params),
      rules,
      'Trả về DUY NHẤT một mảng JSON, mỗi phần tử: {"id":"idea-1","title":"...","hook":"...","summary":"...","whyTrend":"...","characterHint":"...","settingHint":"..."}',
    ].join('\n\n')
    let result: GeminiResult
    try {
      result = await this.call(prompt, true)
    } catch (e) {
      log('warn', `Grounding không dùng được, lùi về không grounding: ${String(e).slice(0, 200)}`)
      result = await this.call(prompt, false)
    }
    log('info', `Agent gợi ý ý tưởng (grounded=${result.grounded}): ${result.text.slice(0, 600)}`)
    let ideas = extractJson<IdeaSuggestion[]>(result.text).map(cleanIdea)
    const issues = ideaIssues(ideas)
    if (issues.length > 0) {
      log('warn', `Ý tưởng chưa đạt QC (${issues.join(' ')}), gọi lại một vòng sửa.`)
      const fixPrompt = [
        prompt,
        `Bản trước bị loại vì: ${issues.join(' ')}`,
        `Bản trước: ${JSON.stringify(ideas)}`,
        'Viết lại toàn bộ mảng JSON, sửa hết các lỗi trên, giữ đúng luật văn bản.',
      ].join('\n\n')
      const retry = await this.call(fixPrompt, false)
      log('info', `Agent viết lại ý tưởng: ${retry.text.slice(0, 600)}`)
      ideas = extractJson<IdeaSuggestion[]>(retry.text).map(cleanIdea)
      const retryIssues = ideaIssues(ideas)
      if (retryIssues.length > 0) log('warn', `Ý tưởng viết lại vẫn còn lỗi: ${retryIssues.join(' ')}`)
      return ideas.map((i) => ({ ...i, grounded: result.grounded }))
    }
    return ideas.map((i) => ({ ...i, grounded: result.grounded }))
  }

  async analyzeIdea(ideaText: string, params: ProjectParams) {
    const prompt = [
      'Phân tích ý tưởng video sau cho việc tạo bằng AI video (MiniMax H3): điểm mạnh, hook tiềm năng, chỗ khó với AI cần sửa, cách triển khai thành diễn biến.',
      `Ý tưởng: ${ideaText}`,
      this.paramsText(params),
      'Trả về DUY NHẤT JSON: {"analysis":"...","risks":["..."]}',
    ].join('\n\n')
    const r = await this.call(prompt, false)
    return extractJson<{ analysis: string; risks: string[] }>(r.text)
  }

  async writeScript(ideaText: string, analysis: string, params: ProjectParams): Promise<ScriptDoc> {
    const prompt = [
      `Tạo kịch bản video hoàn toàn bằng AI dài ${params.durationSec} giây cho ý tưởng đã duyệt dưới đây. Cấu trúc theo kiểu video, độ dài khớp thời lượng mục tiêu, tông theo thể loại.`,
      'Kịch bản phải đọc là hiểu ngay chuyện gì xảy ra, như kể một câu chuyện ngắn: logline là 1-2 câu tiếng Việt đời thường kể trọn câu chuyện (ai/cái gì, chuyện gì xảy ra, kết ra sao). Mỗi beat: title ngắn gọn; action viết bằng câu chuyện đời thường — khán giả nhìn thấy gì, chuyện gì đang xảy ra, và vì sao nó dẫn sang beat tiếp theo. Các beat nối nhau nhân-quả thành một mạch mở đầu → diễn biến → cao trào → kết, không liệt kê cảnh rời rạc. Tuyệt đối không dùng thuật ngữ máy quay/kỹ thuật trong logline và action (góc máy, tiêu cự, quỹ đạo... thuộc bước shot quay sau).',
      params.audioMode === 'thoai'
        ? 'Video CÓ THOẠI: mỗi nhịp có thể có dialogue {"speaker":"...","line":"..."} — mỗi câu tối đa 15 chữ tiếng Việt, một nhịp một người nói.'
        : 'Video CÂM: không viết thoại.',
      `Ý tưởng: ${ideaText}`,
      `Phân tích: ${analysis}`,
      this.paramsText(params),
      'Chấm khả thi tạo bằng AI video 8 tiêu chí (một nhân vật chính; toàn thân rõ; máy đơn giản; mỗi shot một việc khó; động tác dạy bằng chữ được; tay/đạo cụ ít rủi ro; trang phục/bối cảnh không quá phức tạp; nhịp vừa shot dưới 5 giây), mỗi tiêu chí 0-2 điểm.',
      'Trả về DUY NHẤT JSON: {"title":"...","logline":"...","beats":[{"id":"beat-1","title":"...","action":"...","dialogue":{"speaker":"...","line":"..."}}],"feasibility":{"verdict":"lam_duoc|don_gian_hoa|can_motion_transfer|bo","score":0,"notes":["..."]}}',
    ].join('\n\n')
    const r = await this.call(prompt, false)
    return extractJson<ScriptDoc>(r.text)
  }

  async breakdownShots(script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    const prompt = [
      'Chuyển thể kịch bản dưới đây thành các cảnh quay cho AI video H3: mỗi cảnh quay là một shot riêng với đầy đủ yêu cầu về góc máy, chuyển động máy, ống kính, ánh sáng, bố cục và trục hành động. Luật bắt buộc:',
      '- Mỗi shot một góc quay, timeline dưới 5 giây (framesUsed < 120 ở 24fps), độ dài theo nhịp kịch bản; tổng framesUsed khớp thời lượng mục tiêu.',
      '- Mỗi shot đủ sáu trường: shotSize (can_mat|can_nguc|ban_than|toan_than|toan_canh), framingAngles, cameraMovements (một chuyển động máy), compositionLens {focalMm, aperture, composition} (cận mặt 85-105mm, bán/toàn thân 50mm, môi trường 35mm), lightingColor, blocking, actionAxis {axis, cameraSide, movementDirection, eyeline, axisChangeDeclared}.',
      '- Shot dưới 5 giây: chuyển động máy phải vừa thời lượng — quỹ đạo chỉ dùng cung một phần tối đa 90 độ, không orbital 360 độ; hướng di chuyển của trục phải khớp chuyển động trong blocking (blocking có rót/chảy/di chuyển thì hướng không được ghi tĩnh).',
      '- join: CONTINUE (nối liền, thừa hưởng trục shot trước), NEW_ANGLE (đổi góc, khai báo trục mới), FL2VA_LOCK (khóa first+last frame).',
      '- Mỗi shot có beatId trỏ đúng nhịp kịch bản, firstFrame, lastFrame, sceneBlock (cùng bối cảnh+sáng+trục thì cùng khối).',
      params.audioMode === 'thoai'
        ? '- Shot có thoại: dialogue {speaker, line} tối đa 15 chữ, thấy rõ mặt và miệng (không quay lưng, không toàn cảnh).'
        : '- Video câm: không có dialogue.',
      `Kịch bản: ${JSON.stringify(script)}`,
      this.paramsText(params),
      'Trả về DUY NHẤT một mảng JSON các shot theo đúng schema trên.',
    ].join('\n')
    const r = await this.call(prompt, false)
    return extractJson<Shot[]>(r.text)
  }

  async writePrompts(shots: Shot[], script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    // Prompt video do Agent viết (app không phải AI, không tự sáng tạo nội dung).
    // Thiếu prompt shot nào thì gọi lại một lần; vẫn thiếu thì báo lỗi rõ ràng,
    // app không tự dựng prompt thay Agent.
    const prompt = [
      'Chuyển thể kịch bản thành prompt video MiniMax H3: mỗi cảnh quay là 1 prompt tiếng Anh với đầy đủ yêu cầu về ống kính, ánh sáng, góc máy, chuyển động máy và bố cục theo sáu trường quay của shot. Viết như đạo diễn hình ảnh chỉ đạo một cảnh quay liên tục: hành động nối nhau nhân-quả, chuyển động tả theo quỹ đạo, máy quay và ánh sáng theo đúng thông số của shot.',
      'Quy tắc bắt buộc: nhận diện nhân vật nằm ở RefMod/tham chiếu nên prompt chỉ gọi "<Subject 1>", TUYỆT ĐỐI không tả mặt/tóc/nốt ruồi; chỉ ghi trang phục mới của cảnh nếu có. Mỗi shot đúng một chuyển động máy theo cameraMovements. Shot có thoại: giữ nguyên văn câu thoại trong ngoặc kép, một người nói, thấy rõ miệng. Shot CONTINUE: hành động nối tiếp liền mạch từ shot trước, không reset tư thế.',
      `Kịch bản: ${script.title} — ${script.logline}`,
      this.paramsText(params),
      `Các shot: ${JSON.stringify(shots)}`,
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
      'Dựa trên kịch bản video dưới đây, tạo một prompt để tạo ảnh close-up chính diện nhân vật chính làm tham chiếu và giữ sự nhất quán bằng MiniMax H3 Image. Nhân vật phải hợp nội dung, thể loại và bối cảnh; mô tả đủ để sinh ảnh nhất quán nhiều góc.',
      `Kịch bản: ${script.title} — ${script.logline}`,
      this.paramsText(params),
      'Trả về DUY NHẤT JSON: {"kind":"human|creature","description":"mô tả ngoại hình tiếng Anh","outfit":"trang phục chuẩn tiếng Anh, một bộ duy nhất dùng xuyên suốt (sinh vật không mặc đồ thì để trống)","moleSide":"none|left|right","frontPrompt":"prompt tiếng Anh hoàn chỉnh tạo ảnh chân dung chính diện nhân vật"} — moleSide là phía màn hình của nốt ruồi dưới mắt khi nhìn thẳng, mặc định "none" trừ khi nhân vật cần nốt ruồi nhận diện.',
      'frontPrompt là prompt đó, do bạn viết vì bạn hiểu ngữ cảnh kịch bản: ảnh close-up chính diện nhân vật chính dùng làm Picture 1 tham chiếu giữ nhất quán cho toàn bộ dataset bằng MiniMax H3 Image. Người: editorial portrait photography, mặt thẳng về ống kính, hai mắt rõ, 85mm f/1.8, nền studio mềm đơn giản, ánh sáng cửa sổ tự nhiên, da mịn đều màu (smooth clear skin, soft even complexion — tuyệt đối không viết "natural skin texture"), kết thúc bằng "Photorealistic, hyper-realistic, 8k resolution". Sinh vật: chân dung chính diện rõ mặt và đặc điểm loài, nền đơn giản, cùng đuôi chất lượng. Trang phục/đặc điểm trong frontPrompt phải khớp description và outfit.',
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

  async writeKeyframePrompts(
    shots: Shot[],
    script: ScriptDoc,
    params: ProjectParams,
    brief: CharacterBrief | null,
  ): Promise<Record<string, { first: string; last?: string }>> {
    const hasProduct = (params.referenceImages ?? []).some((r) => r.role === 'product')
    const hasAttachments = (params.referenceImages ?? []).length > 0 || Boolean(brief)
    const prompt = [
      'Dựa trên từng shot quay dưới đây, tạo prompt tiếng Anh để tạo hình ảnh first frame cho video H3 (và last frame cho shot FL2VA_LOCK). Bạn hiểu ngữ cảnh kịch bản nên prompt phải bám đúng câu chuyện, bối cảnh, ánh sáng và bố cục của shot, không viết chung chung.',
      hasAttachments
        ? 'Có ảnh đính kèm làm tham chiếu (chân dung chính diện Picture 1 và/hoặc ảnh người dùng tải lên): mỗi prompt BẮT BUỘC có ghi chú sử dụng ảnh đính kèm, viết rõ trong prompt là dùng ảnh tham chiếu đính kèm (ví dụ: "using the attached reference image", "the character from Picture 1", "the exact product in the attached reference image").'
        : 'Không có ảnh đính kèm: prompt tự tả đầy đủ cảnh để tạo ảnh từ đầu.',
      brief
        ? `Nhân vật đã có ảnh chân dung chính diện làm Picture 1: prompt gọi nhân vật là "the character from Picture 1", TUYỆT ĐỐI không tả lại mặt/tóc/nốt ruồi (nhận diện nằm ở Picture 1), chỉ tả trang phục của cảnh nếu khác trang phục chuẩn. Trang phục chuẩn: ${brief.outfit}`
        : 'Video không có nhân vật: prompt phải ghi rõ no people, no human faces, no hands.',
      hasProduct
        ? 'Có ảnh sản phẩm tham chiếu: prompt phải khóa sản phẩm đúng nguyên mẫu trong ảnh tham chiếu — identical shape, identical label artwork and label text, do not redesign or alter the label; sản phẩm đứng tự nhiên đúng tỉ lệ, có bóng tiếp xúc và phản chiếu như ảnh quảng cáo thật.'
        : '',
      'Mỗi prompt: mở đầu bằng thể loại ảnh (cinematic film still / editorial product photography...), tả đúng khoảnh khắc của frame, cỡ cảnh và tiêu cự hợp shot, ánh sáng và màu theo shot, kết thúc "Photorealistic, hyper-realistic, 8k resolution".',
      `Kịch bản: ${script.title} — ${script.logline}`,
      this.paramsText(params),
      `Các shot: ${JSON.stringify(
        shots.map((s) => ({
          id: s.id,
          join: s.join,
          shotSize: s.shotSize,
          framingAngles: s.framingAngles,
          compositionLens: s.compositionLens,
          lightingColor: s.lightingColor,
          blocking: s.blocking,
          firstFrame: s.firstFrame,
          lastFrame: s.lastFrame,
        })),
      )}`,
      'Trả về DUY NHẤT JSON: {"<shotId>":{"first":"...","last":"..."}} — shot không phải FL2VA_LOCK chỉ cần "first".',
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
    const prompt = [
      'Chấm một take video AI qua các frame trích theo thứ tự thời gian. Các frame đầu là của take; ảnh cuối là datasheet tham chiếu nhận diện.',
      `Shot yêu cầu: ${input.shot.action}. Cỡ cảnh: ${input.shot.framingAngles}. Máy: ${input.shot.cameraMovements}.`,
      'Kiểm tra: (1) nhân vật đúng người trong datasheet xuyên suốt các frame; (2) hành động khớp yêu cầu shot; (3) mắt không lỗi nghiêm trọng, tay không biến dạng rõ, không vật thể lạ xuất hiện; (4) khung hình đúng cỡ cảnh, nhân vật không bị cắt mất đầu/chân ngoài ý muốn.',
      'Sai người, mặt méo hoặc tay biến dạng nghiêm trọng: score tối đa 4.',
    ].join('\n')
    return this.visionScore(prompt, [
      ...input.framesBase64.map((d) => ({ mime: input.mime, dataBase64: d })),
      ...input.referenceBase64.map((d) => ({ mime: input.mime, dataBase64: d })),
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
