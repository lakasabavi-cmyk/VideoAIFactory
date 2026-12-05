import type { VisionScore } from '../../../src/lib/pipeline/qc'
import type {
  CharacterBrief,
  IdeaSuggestion,
  KeyframeSlotInfo,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'
import type { CharacterRecord, CharacterRequirement } from '../../../src/lib/pipeline/characters'
import type { MotionPromptResult, MotionTestAgentInput } from '../../../src/lib/pipeline/motionTest'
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
  analyzeIdea(
    ideaText: string,
    params: ProjectParams,
  ): Promise<{ analysis: string; risks: string[]; cameraLed?: boolean; motionNote?: string }>
  writeScript(ideaText: string, analysis: string, params: ProjectParams): Promise<ScriptDoc>
  /**
   * Step chuyển thể (một lượt gọi): kịch bản → shot kèm hướng quay, mô
   * tả khung mở đầu dạng chỉ đạo, prompt H3 và ràng buộc phủ định,
   * theo MODEL_PROFILE cố định. KHÔNG viết prompt tạo ảnh first frame
   * ở bước này — việc đó thuộc Step 7.0.
   */
  convertScript(script: ScriptDoc, params: ProjectParams): Promise<Shot[]>
  /**
   * Chỉnh thời lượng từng shot (không thêm/bớt shot, không đổi prompt)
   * để tổng thời lượng lệch dưới 2 giây so với mục tiêu. Trả danh sách
   * shot đã chỉnh framesUsed/durationSec.
   */
  adjustShotDurations(shots: Shot[], params: ProjectParams): Promise<Shot[]>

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
   * Phân loại chủ thể + phong cách từ ảnh chân dung chính diện
   * (Picture 1) trong một lượt gọi vision: subjectType quyết định mẫu
   * prompt datasheet, styleDescriptor là mô tả phong cách một dòng
   * tiếng Anh để khóa phong cách cho mọi góc.
   */
  classifyCharacterSubject(
    imagePath: string,
    brief: CharacterBrief,
  ): Promise<{
    subjectType: import('../../../src/lib/pipeline/types').SubjectType
    styleDescriptor: string
    /** Mũ/đạo cụ/phụ kiện nhìn thấy trên Picture 1 (rỗng = nhân vật trần sạch). */
    accessories: string[]
  }>
  /**
   * So một góc datasheet với Picture 1: cùng nhân vật + cùng phong cách
   * thị giác hay không. match=false chỉ khi lệch rõ (khác phong cách
   * render hoặc khác nhân vật), không chấm chất lượng thẩm mỹ.
   */
  checkStyleMatch(
    frontPath: string,
    anglePath: string,
    styleDescriptor: string,
  ): Promise<{ match: boolean; reason: string; accessories: string[] }>
  /**
   * Step 7.0: Agent viết phần nội dung prompt tạo ảnh first/last frame
   * cho MỌI shot trong một lượt gọi batch. Trả map shotId -> {first,
   * last?}. App gắn thêm câu gọi khe tham chiếu (Picture/sản phẩm/liên
   * tục) và dịch — Agent không tự viết số khe. slotsByShot cho Agent
   * biết khe nào là nhân vật/sản phẩm/bối cảnh/liên tục của từng shot.
   * Prompt dataset KHÔNG qua đây: dataset dùng mẫu cố định của app.
   */
  writeKeyframePrompts(
    shots: Shot[],
    script: ScriptDoc,
    params: ProjectParams,
    brief: CharacterBrief | null,
    slotsByShot?: Record<string, KeyframeSlotInfo>,
  ): Promise<Record<string, { first: string; last?: string }>>
  /**
   * Tab Test động tác: viết đúng `count` prompt H3 t2av khác nhau cho
   * các động tác ngắn. Động tác phải lấy từ nguồn thật: có video/ảnh
   * tham chiếu thì phân tích tham chiếu trước; không có thì tra cứu
   * có grounding động tác thật của chủ đề rồi mới viết — không bịa
   * động tác rồi gắn nhãn thể loại. Trả prompt kèm nguồn gốc động tác.
   * Nhân vật gọi là subject 1, không tả nhận diện. Thinking low; kết
   * quả đệm theo đầu vào (gồm băm file tham chiếu), opts.fresh=true
   * thì bỏ đệm lấy prompt mới.
   */
  writeMotionTestPrompts(input: MotionTestAgentInput, opts?: { fresh?: boolean }): Promise<MotionPromptResult>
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
  /** Model Gemini theo nhóm step (sáng tạo/ý tưởng/máy móc); trống = mặc định. */
  stepModels?: Partial<Record<import('../../../src/lib/pipeline/stepModels').StepModelGroup, string>>
  /** Bypass kiểm tra QC ảnh datasheet (không upload ảnh chấm điểm); mặc định bật khi Agent miễn phí. */
  apiKey: string
  model: string
  apiUrl: string
}
