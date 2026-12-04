import type { VisionScore } from '../../../src/lib/pipeline/qc'
import type {
  CharacterBrief,
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'
import type { CharacterRecord, CharacterRequirement } from '../../../src/lib/pipeline/characters'
import type { TrendSlice } from '../../../src/lib/pipeline/trendSlice'

export type { VisionScore }

/** Mức suy nghĩ của Agent theo step: sáng tạo = medium, máy móc = low. */
export type ThinkingLevel = 'low' | 'medium' | 'high'

export interface AgentProvider {
  id: string
  label: string
  /**
   * Gợi ý ý tưởng. Có lát cắt kho trend thì phân tích trên lát cắt (Gemini
   * không tự tìm kiếm); không có thì Agent tự tìm kiếm như trước và ý tưởng
   * không nguồn bị đánh dấu chưa kiểm chứng.
   */
  suggestIdeas(params: ProjectParams, trends?: TrendSlice | null): Promise<IdeaSuggestion[]>
  analyzeIdea(ideaText: string, params: ProjectParams): Promise<{ analysis: string; risks: string[] }>
  writeScript(ideaText: string, analysis: string, params: ProjectParams): Promise<ScriptDoc>
  /**
   * Step chuyển thể (một lượt gọi): kịch bản → shot kèm prompt H3, prompt
   * first/last frame và ràng buộc phủ định, theo MODEL_PROFILE cố định.
   */
  convertScript(script: ScriptDoc, params: ProjectParams): Promise<Shot[]>

  /** Kịch bản có người/sinh vật cần giữ nhất quán qua các shot hay không (quyết định Step 3/4). */
  needsConsistentCharacter(script: ScriptDoc, params: ProjectParams): Promise<{ value: boolean; reason: string }>
  /** Trích yêu cầu nhân vật (giới tính, lứa tuổi, vai trò, phong thái) để lọc registry. */
  characterRequirement(script: ScriptDoc, params: ProjectParams): Promise<CharacterRequirement | null>
  /** Xếp hạng ứng viên registry theo độ khớp phong thái/vai trò, chọn một char tốt nhất. */
  rankCharacters(
    requirement: CharacterRequirement,
    candidates: CharacterRecord[],
    params: ProjectParams,
  ): Promise<{ characterId: string; reason: string }>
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
  /** Đổi muối đệm kết quả: lượt gọi sau lấy nội dung mới thay vì bản đệm. */
  bumpCacheSalt?(): void
}

export interface AgentConfig {
  providerId: 'gemini' | 'meta' | 'openai' | 'anthropic' | 'stub'
  /** Prompt gửi Agent theo step (người dùng sửa trong Cài đặt). */
  prompts?: Partial<import('../../../src/lib/pipeline/agentPrompts').AgentPrompts>
  /** Prompt dataset theo góc (người dùng sửa trong Cài đặt). */
  datasetPrompts?: Partial<Record<string, string>>
  /** MODEL_PROFILE cố định cho Step chuyển thể (người dùng sửa trong Cài đặt). */
  modelProfile?: string
  /** Bypass kiểm tra QC ảnh datasheet (không upload ảnh chấm điểm); mặc định bật khi Agent miễn phí. */
  apiKey: string
  model: string
  apiUrl: string
}
