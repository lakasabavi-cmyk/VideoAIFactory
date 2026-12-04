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
}

export interface AgentConfig {
  providerId: 'gemini' | 'meta' | 'openai' | 'anthropic' | 'stub'
  /** Prompt gửi Agent theo step (người dùng sửa trong Cài đặt). */
  prompts?: Partial<import('../../../src/lib/pipeline/agentPrompts').AgentPrompts>
  /** Prompt dataset theo góc (người dùng sửa trong Cài đặt). */
  datasetPrompts?: Partial<Record<string, string>>
  /** Bypass kiểm tra QC ảnh datasheet (không upload ảnh chấm điểm); mặc định bật khi Agent miễn phí. */
  apiKey: string
  model: string
  apiUrl: string
}
