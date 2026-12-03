import { buildH3Prompt } from '../../../src/lib/pipeline/prompt'
import { cleanIdea, ideaIssues } from '../../../src/lib/pipeline/ideas'
import type {
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'
import { log } from '../logger'
import type { AgentConfig, AgentProvider } from './types'

export const FALLBACK_MODEL = 'gemini-3.5-flash-lite'

interface GeminiResult {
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

  constructor(private cfg: AgentConfig) {}

  private async call(prompt: string, useGrounding: boolean): Promise<GeminiResult> {
    if (!this.cfg.apiKey) throw new Error('Chưa nhập API key của Agent trong Cài đặt.')
    const models = [this.cfg.model || 'gemini-3.8-flash', FALLBACK_MODEL]
    let lastErr: Error | null = null
    for (const model of models) {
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
          signal: AbortSignal.timeout(120_000),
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
        log('warn', `Gemini model ${model} lỗi: ${msg.slice(0, 200)}`)
        if (!retryable) break
      }
    }
    throw lastErr ?? new Error('Gemini không phản hồi.')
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
    const prompt = [
      'Bạn là đạo diễn video ngắn. Hãy tìm xu hướng video ngắn hiện nay phù hợp với thông số dưới đây, rồi gợi ý 3-5 Ý TƯỞNG video gốc (không dựng lại video trend của ai).',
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
      'Viết kịch bản video đầy đủ từ ý tưởng và phân tích dưới đây. Cấu trúc theo kiểu video, độ dài khớp thời lượng mục tiêu, tông theo thể loại.',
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
      'Phân cảnh kịch bản sau thành shot plan cho AI video H3. Luật bắt buộc:',
      '- Mỗi shot một góc quay, timeline dưới 5 giây (framesUsed < 120 ở 24fps), độ dài theo nhịp kịch bản; tổng framesUsed khớp thời lượng mục tiêu.',
      '- Mỗi shot đủ sáu trường: shotSize (can_mat|can_nguc|ban_than|toan_than|toan_canh), framingAngles, cameraMovements (một chuyển động máy), compositionLens {focalMm, aperture, composition} (cận mặt 85-105mm, bán/toàn thân 50mm, môi trường 35mm), lightingColor, blocking, actionAxis {axis, cameraSide, movementDirection, eyeline, axisChangeDeclared}.',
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

  async writePrompts(shots: Shot[], _script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    // Prompt dựng xác định từ sáu trường (buildH3Prompt) để không lệ thuộc
    // văn phong từng lần gọi; Agent vẫn là người phân cảnh ở bước trước.
    return shots.map((s) => ({ ...s, promptH3: buildH3Prompt(s, params) }))
  }
}
