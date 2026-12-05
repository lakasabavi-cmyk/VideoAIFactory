import { buildH3Prompt } from '../../../src/lib/pipeline/prompt'
import type { VisionScore } from '../../../src/lib/pipeline/qc'
import type {
  CharacterBrief,
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'
import type {
  CharacterRecord,
  CharacterRequirement,
} from '../../../src/lib/pipeline/characters'
import type { TrendSlice } from '../../../src/lib/pipeline/trendSlice'
import type { AgentProvider } from './types'
import { MOTION_RANDOM, type MotionTestAgentInput } from '../../../src/lib/pipeline/motionTest'

const STUB_PASS: VisionScore = { score: 8.5, pass: true, reasons: ['Agent mẫu: chấm đạt cố định để test luồng.'] }

/**
 * Agent mẫu (stub) — trả dữ liệu đúng định dạng JSON mà provider thật
 * yêu cầu, dùng để test luồng và chạy thử UI khi chưa có key.
 * Nội dung sinh từ chính thông số người dùng nhập, không khóa chủ đề.
 * Không gọi mạng.
 */
export class StubAgent implements AgentProvider {
  id = 'stub'
  label = 'Agent mẫu (stub, không gọi mạng)'

  async suggestIdeas(params: ProjectParams, trends?: TrendSlice | null): Promise<IdeaSuggestion[]> {
    const topic = params.content.trim() || 'một khoảnh khắc đời thường đáng nhớ'
    const genreText = params.genres.join(', ') || 'đời thường'
    const character = params.character || 'Nhân vật chính'
    const setting = params.setting || 'Bối cảnh quen thuộc'
    // Có kho trend: ý tưởng bám trend điểm cao nhất, kèm nhóm + khoảng trống mẫu.
    if (trends && trends.trends.length > 0) {
      return trends.trends.slice(0, 3).map((t, i) => ({
        id: `idea-${i + 1}`,
        title: t.topic,
        hook: `Góc mới quanh "${t.topic}" cho ${topic}`,
        summary: `${topic}. Lấy chủ đề đang nóng "${t.topic}" (${t.groupLabel}) làm điểm tựa, kể bằng góc nhìn riêng của kênh thay vì nhái video gốc.`,
        whyTrend: `${t.groupLabel} · điểm ${t.baseScore.toFixed(2)} · vận tốc ${t.velocity.toFixed(2)}`,
        characterHint: character,
        settingHint: setting,
        grounded: t.evidenceUrls.length > 0,
        trendGroup: t.group,
        sourceTrend: t.topic,
        gapNote: 'Agent mẫu: khoảng trống mẫu để test luồng kho trend.',
        angle: 'Agent mẫu: góc làm mới mẫu.',
        cameraLed: true,
      }))
    }
    return [
      {
        id: 'idea-1',
        title: 'Khoảnh khắc bất ngờ',
        hook: 'Điều bất ngờ xảy ra ngay 2 giây đầu, nhân vật phản ứng phá cười',
        summary: `${topic}. Một chi tiết bất ngờ làm mọi thứ lệch khỏi dự định, nhân vật xoay xở rồi kết bằng nụ cười.`,
        whyTrend: `Clip ${genreText} có phản ứng bất ngờ ở hook đang được xem nhiều`,
        characterHint: character,
        settingHint: setting,
        grounded: false,
        cameraLed: true,
      },
      {
        id: 'idea-2',
        title: 'Thử thách nhỏ',
        hook: 'Nhân vật tự đặt một thử thách nhỏ và bắt đầu ngay',
        summary: `${topic}. Nhân vật thử làm theo cách khó hơn thường ngày, suýt hỏng ở giữa rồi gỡ được ở giây cuối.`,
        whyTrend: 'Mô-típ thử thách nhỏ tự đặt vẫn giữ lượt xem ổn định',
        characterHint: character,
        settingHint: setting,
        grounded: false,
        cameraLed: false,
        motionNote: 'Agent mẫu: thử thách cần động tác tay chính xác — khả thi thấp với prompt chữ.',
      },
      {
        id: 'idea-3',
        title: 'Góc nhìn khác',
        hook: 'Máy quay mở ở góc ít ai để ý, rồi hé lộ toàn cảnh',
        summary: `${topic}. Câu chuyện mở từ một góc nhìn lạ, dần hé lộ toàn cảnh và khép lại bằng khoảnh khắc ấm áp.`,
        whyTrend: 'Clip mở bằng góc máy lạ đang được chia sẻ nhiều',
        characterHint: character,
        settingHint: setting,
        grounded: false,
        cameraLed: true,
      },
    ]
  }

  async analyzeIdea(ideaText: string, params: ProjectParams) {
    return {
      analysis: `Ý tưởng "${ideaText}" hợp kiểu ${params.videoKind}, thời lượng ${params.durationSec}s: hook rõ ở đầu, một nhân vật chính, bối cảnh đơn giản, máy quay dẫn dắt kể chuyện, nhân vật động tác đơn giản.`,
      risks: ['Động tác tay gần mặt dễ biến dạng ngón tay — giữ shot ngắn và thêm take dự phòng.'],
      cameraLed: true,
      motionNote: undefined,
    }
  }

  async writeScript(ideaText: string, _analysis: string, params: ProjectParams): Promise<ScriptDoc> {
    const thoai = params.audioMode === 'thoai'
    const who = params.character || 'Nhân vật chính'
    return {
      title: ideaText.slice(0, 60),
      logline: ideaText,
      style: 'Tươi sáng, đời thường, giàu năng lượng',
      soundDesign: 'Nhạc nền nhẹ nhàng, tiếng môi trường tự nhiên',
      beats: [
        {
          id: 'beat-1',
          title: 'Mở đầu',
          durationSec: 3,
          camera: 'Bán thân — máy tĩnh',
          visual: `${who} bước vào khung trong ánh sáng tự nhiên, điều bất ngờ đầu tiên xảy ra, ánh mắt mở to.`,
          audio: 'Tiếng môi trường nhẹ, nhạc nền bắt đầu',
          action: `${who} bước vào khung, điều bất ngờ đầu tiên xảy ra, ánh mắt mở to.`,
        },
        {
          id: 'beat-2',
          title: 'Phản ứng',
          durationSec: 3,
          camera: 'Cận ngực — đẩy máy nhẹ',
          visual: `${who} phản ứng nhanh, tay đưa lên theo phản xạ rồi phá ra cười.`,
          audio: 'Tiếng cười tự nhiên trên nền nhạc',
          action: `${who} phản ứng nhanh, tay đưa lên theo phản xạ rồi phá ra cười.`,
          dialogue: thoai ? { speaker: 'Subject 1', line: 'Ơ, chuyện gì thế này!' } : undefined,
        },
        {
          id: 'beat-3',
          title: 'Diễn biến chính',
          action: `${who} tiếp tục hành động chính của ý tưởng với nhịp rõ ràng, cơ thể thả lỏng.`,
        },
        {
          id: 'beat-4',
          title: 'Khoảnh khắc sáng',
          action: `${who} ngoái nhìn máy quay, cười tươi và giơ ngón cái.`,
          dialogue: thoai ? { speaker: 'Subject 1', line: 'Đẹp không? Xem tiếp nhé!' } : undefined,
        },
        {
          id: 'beat-5',
          title: 'Kết vòng',
          action: `${who} khép lại hành động, trở về tư thế gần mở đầu để nối loop.`,
        },
      ],
      feasibility: {
        verdict: 'lam_duoc',
        score: 15,
        notes: ['Một nhân vật, toàn thân rõ, mỗi shot một việc khó.', 'Đạo cụ ít, đã có trong first frame.'],
      },
    }
  }

  async breakdownShots(script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    const total = Math.round(params.durationSec * 24)
    const weights = [0.25, 0.125, 0.25, 0.125, 0.25]
    const frames = weights.map((w) => Math.min(192, Math.max(24, Math.round(total * w))))
    const diff = total - frames.reduce((a, b) => a + b, 0)
    frames[frames.length - 1] += diff
    const setting = params.setting || 'bối cảnh chính'
    const light = 'Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh'
    const base = { lighting: light }
    const front = {
      camera: 'toàn thân trước mặt 3/4, máy ngang hông hơi thấp, bám theo lùi đều giữ khoảng cách không đổi',
      lens: '50mm f/2.8',
      composition: 'nhân vật giữa khung, mắt ở 1/3 trên, bối cảnh sâu phía sau',
    }
    const side = {
      camera: 'toàn thân ngang sườn 3/4, máy ngang hông, dolly ngang song song cùng tốc độ nhân vật',
      lens: '50mm f/2.8',
      composition: 'nhân vật lệch trái khung, khoảng trống phía trước hướng di chuyển',
    }
    const shots: Shot[] = [
      {
        ...base, ...front,
        id: 'S1', sceneBlock: 'canh-chinh-truoc', beatId: 'beat-1', framesUsed: frames[0], join: 'FL2VA_LOCK',
        action: script.beats[0].action,
        actionAxis: 'trục dọc bối cảnh, máy phía trước nhân vật, tiến về phía máy, nhìn thẳng về phía máy',
      },
      {
        ...base, ...front,
        id: 'S2', sceneBlock: 'canh-chinh-truoc', beatId: 'beat-2', framesUsed: frames[1], join: 'CONTINUE',
        action: script.beats[1].action,
        dialogue: script.beats[1].dialogue,
        actionAxis: 'trục dọc bối cảnh, máy phía trước nhân vật, tiến về phía máy, nhìn thẳng về phía máy',
      },
      {
        ...base, ...side,
        id: 'S3', sceneBlock: 'canh-chinh-ngang', beatId: 'beat-3', framesUsed: frames[2], join: 'NEW_ANGLE',
        action: script.beats[2].action,
        actionAxis: 'trục ngang màn hình, máy phía trái trục, di chuyển trái sang phải, nhìn về phía trước',
      },
      {
        ...base, ...side,
        id: 'S4', sceneBlock: 'canh-chinh-ngang', beatId: 'beat-4', framesUsed: frames[3], join: 'CONTINUE',
        action: script.beats[3].action,
        dialogue: script.beats[3].dialogue,
        actionAxis: 'trục ngang màn hình, máy phía trái trục, di chuyển trái sang phải, nhìn về phía trước',
      },
      {
        ...base,
        id: 'S5', sceneBlock: 'canh-chinh-sau', beatId: 'beat-5', framesUsed: frames[4], join: 'NEW_ANGLE',
        action: script.beats[4].action,
        camera: 'sau lưng toàn thân chếch 3/4, máy ngang hông, theo sau giữ khoảng cách đều',
        lens: '35mm f/4',
        composition: 'nhân vật giữa khung thấp, đường dẫn về phía trước',
        actionAxis: 'trục dọc bối cảnh, máy phía sau nhân vật, rời xa máy, nhìn về phía trước ngoái lại một lần',
      },
    ]
    return shots
  }

  async writePrompts(shots: Shot[], _script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    return shots.map((s) => ({ ...s, promptH3: s.promptH3 ?? buildH3Prompt(s, params) }))
  }

  async convertScript(script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    const shots = await this.breakdownShots(script, params)
    const withPrompts = await this.writePrompts(shots, script, params)
    // Step 3 chỉ ra hướng quay + hành động + prompt video (không mô tả
    // khung). Prompt tạo ảnh first frame viết ở Step 7.0
    // (writeKeyframePrompts), suy từ hành động của shot.
    return withPrompts.map((s) => {
      const negative = 'extra people, readable text, distorted hands'
      return {
        ...s,
        // Shot mẫu của stub đều là chuyển động nhẹ liên tục.
        motionClass: s.motionClass ?? 'light',
        durationSec: Math.round((s.framesUsed / 24) * 100) / 100,
        promptH3: s.promptH3 ? `${s.promptH3} Avoid: ${negative}.` : s.promptH3,
        negativeConstraints: negative,
      }
    })
  }

  async adjustShotDurations(shots: Shot[], params: ProjectParams): Promise<Shot[]> {
    // Stub: rải chênh lệch đều lên các shot, giữ nguyên số shot/prompt.
    const target = Math.round(params.durationSec * 24)
    const total = shots.reduce((a, s) => a + s.framesUsed, 0)
    const diff = target - total
    if (diff === 0) return shots
    const per = Math.trunc(diff / shots.length)
    let remainder = diff - per * shots.length
    return shots.map((s) => {
      let add = per
      if (remainder !== 0) {
        add += Math.sign(remainder)
        remainder -= Math.sign(remainder)
      }
      const framesUsed = Math.min(192, Math.max(12, s.framesUsed + add))
      return { ...s, framesUsed, durationSec: Math.round((framesUsed / 24) * 100) / 100 }
    })
  }

  async characterRequirement(script: ScriptDoc, params: ProjectParams): Promise<CharacterRequirement | null> {
    const needs = await this.needsConsistentCharacter(script, params)
    if (!needs.value) return null
    const text = `${params.character ?? ''} ${script.title} ${script.logline} ${script.beats.map((b) => `${b.title} ${b.action}`).join(' ')}`.toLowerCase()
    const isCreature = /(con mèo|con chó|chú mèo|chú chó|pet|mèo|chó)/.test(text) && !/(cô gái|chàng trai|người|nhân vật|cô bé|cậu bé)/.test(text)
    const isMale = /(chàng trai|người đàn ông|cậu bé|anh chàng|nam)/.test(text)
    const isCartoon = /(hoạt hình|cartoon|anime|chibi|mũ nấm|mascot)/.test(text)
    return {
      gender: isCreature ? 'creature' : isMale ? 'male' : 'female',
      ageMin: 20,
      ageMax: 30,
      role: 'main character',
      persona: 'friendly, energetic',
      kind: isCreature ? 'creature' : 'human',
      subjectType: isCartoon ? 'cartoon' : isCreature ? 'animal' : 'human',
      suggestedName: 'Nhân vật mẫu',
      appearanceTags: ['asian', 'natural look'],
    }
  }

  async rankCharacters(
    _requirement: CharacterRequirement,
    candidates: CharacterRecord[],
    _params: ProjectParams,
  ): Promise<{ characterId: string; reason: string }> {
    // Agent mẫu: ưu tiên char đã có đủ tài sản, sau đó ít dùng nhất.
    const sorted = [...candidates].sort((a, b) => {
      const assetScore = (c: CharacterRecord) => (c.datasheet.length >= 7 && c.refmod ? 0 : 1)
      return assetScore(a) - assetScore(b) || a.usage.projects - b.usage.projects
    })
    return { characterId: sorted[0].id, reason: 'Agent mẫu: chọn nhân vật có tài sản sẵn và ít dùng nhất.' }
  }

  async needsConsistentCharacter(script: ScriptDoc, params: ProjectParams) {
    if (params.character?.trim()) return { value: true, reason: 'Người dùng đã khai nhân vật chính.' }
    const text = `${script.title} ${script.logline} ${script.beats.map((b) => `${b.title} ${b.action}`).join(' ')}`.toLowerCase()
    const hit = /(cô gái|chàng trai|người phụ nữ|người đàn ông|nhân vật|con mèo|con chó|em bé|cậu bé|cô bé|chú mèo|chú chó|người mẫu|vũ công|người đạp|người chơi)/.test(text)
    return hit
      ? { value: true, reason: 'Kịch bản có nhân vật/sinh vật chính lặp lại qua các shot.' }
      : { value: false, reason: 'Kịch bản không có người/sinh vật cần giữ nhất quán.' }
  }

  async designCharacter(params: ProjectParams, _script: ScriptDoc): Promise<CharacterBrief> {
    const raw = params.character?.trim() || ''
    // Wardrobe tách khỏi nhận diện: mũ/đạo cụ trong mô tả đi vào danh
    // sách wardrobe, prompt nhận diện sinh ra đã sạch.
    const wardrobe: string[] = []
    if (/mushroom hat|mũ nấm/i.test(raw)) wardrobe.push('red mushroom hat')
    else if (/\bhat\b|mũ/i.test(raw)) wardrobe.push('hat')
    const description =
      raw || 'A young Vietnamese woman in her mid-twenties, natural proportions, long dark hair, fresh natural makeup'
    const outfit = 'Casual everyday outfit in soft neutral tones, clean and simple'
    return {
      description,
      outfit,
      wardrobe,
      moleSide: 'none',
      kind: 'human',
      frontPrompt: `Editorial portrait photography, front-facing close-up portrait of an Asian person, face straight to camera, eyes locked on the lens, 85mm lens at f/1.8. ${description}. Wearing ${outfit}. Plain soft studio background, soft natural window sunlight casting gentle shadows, smooth clear skin, soft even complexion. Bare character only: no hats, no props, no accessories. Photorealistic, hyper-realistic, 8k resolution.`,
    }
  }

  async classifyCharacterSubject(
    _imagePath: string,
    brief: CharacterBrief,
  ): Promise<{ subjectType: 'human' | 'animal' | 'object' | 'cartoon'; styleDescriptor: string; accessories: string[] }> {
    const haystack = `${brief.frontPrompt ?? ''} ${brief.description}`.toLowerCase()
    const accessories = /mushroom hat/.test(haystack) ? ['red mushroom hat'] : []
    if (/cartoon|anime|illustrat|3d render|clay|chibi|mushroom/.test(haystack)) {
      return { subjectType: 'cartoon', styleDescriptor: 'cute 3D cartoon illustration, soft pastel colors', accessories }
    }
    if (brief.kind === 'creature') {
      return { subjectType: 'animal', styleDescriptor: 'photorealistic animal portrait', accessories }
    }
    return { subjectType: 'human', styleDescriptor: 'photorealistic studio portrait', accessories }
  }

  async checkStyleMatch(): Promise<{ match: boolean; reason: string; accessories: string[] }> {
    return { match: true, reason: 'Agent mẫu: luôn khớp phong cách để test luồng.', accessories: [] }
  }

  /** Đếm lượt gọi dịch (test khẳng định đường keyframe không gọi dịch). */
  translateCalls = 0

  async writeMotionTestPrompts(input: MotionTestAgentInput): Promise<import('../../../src/lib/pipeline/motionTest').MotionPromptResult> {
    const movements = [
      'performs a smooth arm wave traveling from one shoulder through the elbow to the fingertips',
      'does a light side-to-side step with shoulders popping alternately on the beat',
      'performs a hip sway with a slow body roll, arms flowing up overhead',
      'does a running-man step in place, knees lifting alternately with a light bounce',
      'performs alternating finger points left and right on the beat, ending with a playful wink',
      'does a shoulder shimmy that flows into a gentle spin in place',
      'performs a chest pop sequence with arms framing the face at the end',
      'does a bouncy two-step with a cheerful head tilt toward the camera',
      'performs a wrist-roll gesture flowing into an open-palm push toward the camera',
      'does a knee-bounce groove with arms swinging opposite like a runner',
      'performs a slow torso wave ending with both hands forming a heart shape',
      'does a playful hop-step with a quick shoulder roll and a smile at the camera',
      'performs an arm-cross and uncross sequence synced with a hip sway',
      'does a gentle heel-toe step while the shoulders roll back in sequence',
      'performs a finger-heart gesture, then opens both arms wide',
      'does a light jump with a half turn, landing softly facing the camera',
      'performs a wave of the whole upper body from hips to head, one segment at a time',
      'does alternating elbow pops with a steady bounce in the knees',
      'performs a slow arm sweep across the body ending in a pointed finger at the camera',
      'does a cheerful clap sequence with a side step between claps',
    ]
    const specified = input.movement.trim() && input.movement.trim() !== MOTION_RANDOM ? input.movement.trim() : ''
    const aspectText = input.aspectRatio === '9:16' ? 'vertical 9:16' : input.aspectRatio === '16:9' ? 'horizontal 16:9' : 'square 1:1'
    const angleText = input.cameraAngle?.trim() && input.cameraAngle.trim() !== MOTION_RANDOM ? input.cameraAngle.trim() : 'full body'
    const camMoveText = input.cameraMove?.trim() && input.cameraMove.trim() !== MOTION_RANDOM ? input.cameraMove.trim() : 'static camera'
    const out: string[] = []
    for (let i = 0; i < input.count; i++) {
      const move = specified
        ? `${specified} (variation ${i + 1}: ${movements[i % movements.length]})`
        : movements[i % movements.length]
      out.push(
        `[${camMoveText}] Subject 1 ${move}. Topic: ${input.topic}. Expression: ${input.expression}. ${angleText} shot in ${input.setting}, soft even lighting, ${aspectText}, photorealistic, ${input.durationSec} seconds.`,
      )
    }
    // Agent mẫu: động tác lấy từ danh sách động tác thật có tên sẵn ở
    // trên (grounded-style) — có tham chiếu thì ghi nguồn tham chiếu.
    const hasRef = (input.referenceMedia ?? []).length > 0
    return {
      prompts: out,
      groundingKind: hasRef ? 'reference' : 'research',
      grounded: true,
    }
  }

  async translatePrompt(text: string): Promise<string> {
    this.translateCalls++
    return text
  }

  /** Đếm lượt gọi batch Step 7.0 (test khẳng định một lượt cho mọi shot). */
  keyframePromptCalls = 0

  async writeKeyframePrompts(
    shots: Shot[],
    _script: ScriptDoc,
    params: ProjectParams,
    brief: CharacterBrief | null,
  ): Promise<Record<string, { first: string; last?: string }>> {
    this.keyframePromptCalls++
    // Agent mẫu: suy khung từ hành động + hướng quay (first = trạng thái
    // bắt đầu hành động, last FL2VA = trạng thái cuối); app gắn câu gọi
    // khe tham chiếu ở Step 7.0.
    const body = (s: Shot, kind: 'first' | 'last'): string => {
      const moment =
        kind === 'first'
          ? `Opening moment of the action: ${s.action ?? ''}`
          : `End state of the action: ${s.action ?? ''}`
      const parts = [
        `Cinematic film still. ${moment}.`,
        s.camera ? `${s.camera}.` : '',
        s.lens ? `${s.lens}.` : '',
        s.lighting ? `${s.lighting}.` : '',
        s.composition ? `${s.composition}.` : '',
        params.setting ? `Setting: ${params.setting}.` : '',
        brief?.wardrobe?.length
          ? `The character wears/carries ${brief.wardrobe.join(', ')}.`
          : '',
      ]
      return parts.filter(Boolean).join(' ')
    }
    const out: Record<string, { first: string; last?: string }> = {}
    for (const s of shots) {
      out[s.id] = {
        first: body(s, 'first'),
        ...(s.join === 'FL2VA_LOCK' ? { last: body(s, 'last') } : {}),
      }
    }
    return out
  }








}
