import type { VisionScore } from '../../../src/lib/pipeline/qc'
import type {
  CharacterBrief,
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'

export type { VisionScore }

export interface AgentProvider {
  id: string
  label: string
  suggestIdeas(params: ProjectParams): Promise<IdeaSuggestion[]>
  analyzeIdea(ideaText: string, params: ProjectParams): Promise<{ analysis: string; risks: string[] }>
  writeScript(ideaText: string, analysis: string, params: ProjectParams): Promise<ScriptDoc>
  breakdownShots(script: ScriptDoc, params: ProjectParams): Promise<Shot[]>
  writePrompts(shots: Shot[], script: ScriptDoc, params: ProjectParams): Promise<Shot[]>

  /** Kịch bản có người/sinh vật cần giữ nhất quán qua các shot hay không (quyết định Step 3/4). */
  needsConsistentCharacter(script: ScriptDoc, params: ProjectParams): Promise<{ value: boolean; reason: string }>
  /** Thiết kế nhân vật (mô tả + trang phục) cho datasheet, bám ý tưởng/kịch bản. */
  designCharacter(params: ProjectParams, script: ScriptDoc): Promise<CharacterBrief>
  /**
   * Agent viết prompt tạo ảnh first/last frame cho các shot (Agent hiểu ngữ cảnh
   * kịch bản). Trả về map shotId -> {first, last?}. Prompt dataset KHÔNG qua đây:
   * dataset dùng mẫu cố định của app (người/sinh vật riêng).
   */
  writeKeyframePrompts(
    shots: Shot[],
    script: ScriptDoc,
    params: ProjectParams,
    brief: CharacterBrief | null,
  ): Promise<Record<string, { first: string; last?: string }>>
  /** Dịch một prompt tiếng Việt sang tiếng Anh giàu chi tiết vật lý cho H3. */
  translatePrompt(text: string): Promise<string>
  /** Chấm một ảnh datasheet: mắt, tỷ lệ, nốt ruồi, trang phục. */
  scoreDatasheetImage(input: {
    imageBase64: string
    mime: string
    angle: string
    brief: CharacterBrief
    expectFullBody: boolean
  }): Promise<VisionScore>
  /** Chấm keyframe so với datasheet tham chiếu + mô tả shot. */
  scoreKeyframe(input: {
    imageBase64: string
    mime: string
    referenceBase64: string[]
    shotDescription: string
  }): Promise<VisionScore>
  /** Chấm take video qua các frame trích + datasheet tham chiếu. */
  scoreTake(input: {
    framesBase64: string[]
    mime: string
    referenceBase64: string[]
    referenceMime?: string
    shot: Shot
    params: ProjectParams
  }): Promise<VisionScore>
  /** Chấm khớp nối CONTINUE: frame cuối take trước vs frame đầu take sau. */
  scoreJoin(input: { prevLastBase64: string; nextFirstBase64: string; mime: string }): Promise<VisionScore>
  /** Chấm nhận diện clip test RefMod so với datasheet. */
  scoreIdentity(input: {
    framesBase64: string[]
    mime: string
    referenceBase64: string[]
  }): Promise<VisionScore>
  /** Chép lời audio của take (ASR qua Agent) để so với câu thoại kịch bản. */
  transcribeAudio(input: { audioBase64: string; mime: string; expectedLine: string }): Promise<{ transcript: string }>
  /** Sửa prompt của shot sau khi 3 take trượt (vẫn bám nhịp kịch bản). */
  reviseShotPrompt(shot: Shot, script: ScriptDoc, params: ProjectParams, failureReasons: string[]): Promise<string>
  /** Rút ngắn câu thoại khi take thoại hỏng lặp lại. */
  shortenDialogue(line: string): Promise<string>
}

export interface AgentConfig {
  providerId: 'gemini' | 'meta' | 'stub'
  /** Prompt gửi Agent theo step (người dùng sửa trong Cài đặt). */
  prompts?: Partial<import('../../../src/lib/pipeline/agentPrompts').AgentPrompts>
  /** Prompt dataset theo góc (người dùng sửa trong Cài đặt). */
  datasetPrompts?: Partial<Record<string, string>>
  /** Bypass kiểm tra QC ảnh datasheet (không upload ảnh chấm điểm); mặc định bật khi Agent miễn phí. */
  datasheetCheckBypass?: boolean
  keyframeCheckBypass?: boolean
  takeCheckBypass?: boolean
  apiKey: string
  model: string
  apiUrl: string
}
