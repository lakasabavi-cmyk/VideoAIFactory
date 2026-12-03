import { buildH3Prompt } from '../../../src/lib/pipeline/prompt'
import type { VisionScore } from '../../../src/lib/pipeline/qc'
import type {
  CharacterBrief,
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'
import type { AgentProvider } from './types'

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

  async suggestIdeas(params: ProjectParams): Promise<IdeaSuggestion[]> {
    const topic = params.content.trim() || 'một khoảnh khắc đời thường đáng nhớ'
    const genreText = params.genres.join(', ') || 'đời thường'
    const character = params.character || 'Nhân vật chính'
    const setting = params.setting || 'Bối cảnh quen thuộc'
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
      },
    ]
  }

  async analyzeIdea(ideaText: string, params: ProjectParams) {
    return {
      analysis: `Ý tưởng "${ideaText}" hợp kiểu ${params.videoKind}, thời lượng ${params.durationSec}s: hook rõ ở đầu, một nhân vật chính, bối cảnh đơn giản, động tác dạy bằng chữ được.`,
      risks: ['Động tác tay gần mặt dễ biến dạng ngón tay — giữ shot ngắn và thêm take dự phòng.'],
    }
  }

  async writeScript(ideaText: string, _analysis: string, params: ProjectParams): Promise<ScriptDoc> {
    const thoai = params.audioMode === 'thoai'
    const who = params.character || 'Nhân vật chính'
    return {
      title: ideaText.slice(0, 60),
      logline: ideaText,
      beats: [
        {
          id: 'beat-1',
          title: 'Mở đầu',
          action: `${who} bước vào khung, điều bất ngờ đầu tiên xảy ra, ánh mắt mở to.`,
        },
        {
          id: 'beat-2',
          title: 'Phản ứng',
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
    const frames = weights.map((w) => Math.min(119, Math.max(24, Math.round(total * w))))
    const diff = total - frames.reduce((a, b) => a + b, 0)
    frames[frames.length - 1] += diff
    const setting = params.setting || 'bối cảnh chính'
    const light = 'Sáng tự nhiên mềm, tông ấm nhẹ, giữ liên tục trong cùng khối cảnh'
    const base = { lightingColor: light }
    const front = {
      shotSize: 'toan_than' as const,
      framingAngles: 'trước mặt 3/4, máy ngang hông hơi thấp',
      cameraMovements: 'bám theo lùi đều, giữ khoảng cách không đổi',
      compositionLens: { focalMm: 50, aperture: 'f/2.8', composition: 'nhân vật giữa khung, mắt ở 1/3 trên, bối cảnh sâu phía sau' },
    }
    const side = {
      shotSize: 'toan_than' as const,
      framingAngles: 'ngang sườn 3/4, máy ngang hông',
      cameraMovements: 'dolly ngang song song cùng tốc độ nhân vật',
      compositionLens: { focalMm: 50, aperture: 'f/2.8', composition: 'nhân vật lệch trái khung, khoảng trống phía trước hướng di chuyển' },
    }
    const shots: Shot[] = [
      {
        ...base, ...front,
        id: 'S1', sceneBlock: 'canh-chinh-truoc', beatId: 'beat-1', framesUsed: frames[0], join: 'FL2VA_LOCK',
        action: script.beats[0].action,
        firstFrame: `Toàn thân ở ${setting}, tư thế bình thản`,
        lastFrame: 'Điều bất ngờ vừa xảy ra, mắt mở to',
        blocking: 'ở trung cảnh giữa khung, bối cảnh ở hậu cảnh',
        actionAxis: { axis: 'trục dọc bối cảnh', cameraSide: 'phía trước nhân vật', movementDirection: 'tiến về phía máy', eyeline: 'nhìn thẳng về phía máy' },
      },
      {
        ...base, ...front,
        id: 'S2', sceneBlock: 'canh-chinh-truoc', beatId: 'beat-2', framesUsed: frames[1], join: 'CONTINUE',
        action: script.beats[1].action,
        firstFrame: 'Frame trích từ S1 (frame N−3)',
        lastFrame: 'Đang cười, tay đã về nhịp tự nhiên',
        dialogue: script.beats[1].dialogue,
        blocking: 'ở trung cảnh giữa khung, tay đưa lên theo phản xạ',
        actionAxis: { axis: 'trục dọc bối cảnh', cameraSide: 'phía trước nhân vật', movementDirection: 'tiến về phía máy', eyeline: 'nhìn thẳng về phía máy' },
      },
      {
        ...base, ...side,
        id: 'S3', sceneBlock: 'canh-chinh-ngang', beatId: 'beat-3', framesUsed: frames[2], join: 'NEW_ANGLE',
        action: script.beats[2].action,
        firstFrame: 'Toàn thân nhìn ngang, bắt đầu hành động chính',
        lastFrame: 'Hành động chính vừa khép một nhịp',
        blocking: 'ở trung cảnh, bối cảnh chạy ngang hậu cảnh',
        actionAxis: { axis: 'trục ngang màn hình', cameraSide: 'phía trái trục', movementDirection: 'trái sang phải', eyeline: 'nhìn về phía trước hướng di chuyển', axisChangeDeclared: true },
      },
      {
        ...base, ...side,
        id: 'S4', sceneBlock: 'canh-chinh-ngang', beatId: 'beat-4', framesUsed: frames[3], join: 'CONTINUE',
        action: script.beats[3].action,
        firstFrame: 'Frame trích từ S3 (frame N−3)',
        lastFrame: 'Ngón cái giơ cao, cười tươi',
        dialogue: script.beats[3].dialogue,
        blocking: 'ở trung cảnh, đầu ngoái về phía máy',
        actionAxis: { axis: 'trục ngang màn hình', cameraSide: 'phía trái trục', movementDirection: 'trái sang phải', eyeline: 'ngoái nhìn về phía máy' },
      },
      {
        ...base,
        id: 'S5', sceneBlock: 'canh-chinh-sau', beatId: 'beat-5', framesUsed: frames[4], join: 'NEW_ANGLE',
        action: script.beats[4].action,
        firstFrame: 'Sau lưng toàn thân, tư thế mở đầu nhịp kết',
        lastFrame: 'Tư thế gần frame mở đầu để nối loop',
        shotSize: 'toan_than',
        framingAngles: 'sau lưng chếch 3/4, máy ngang hông',
        cameraMovements: 'theo sau, giữ khoảng cách đều',
        compositionLens: { focalMm: 35, aperture: 'f/4', composition: 'nhân vật giữa khung thấp, đường dẫn về phía trước' },
        blocking: 'ở trung cảnh giữa khung, bối cảnh mở về phía trước',
        actionAxis: { axis: 'trục dọc bối cảnh', cameraSide: 'phía sau nhân vật', movementDirection: 'rời xa máy', eyeline: 'nhìn về phía trước, ngoái lại một lần', axisChangeDeclared: true },
      },
    ]
    return shots
  }

  async writePrompts(shots: Shot[], _script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    return shots.map((s) => ({ ...s, promptH3: buildH3Prompt(s, params) }))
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
    const description =
      params.character?.trim() ||
      'A young Vietnamese woman in her mid-twenties, natural proportions, long dark hair, fresh natural makeup'
    const outfit = 'Casual everyday outfit in soft neutral tones, clean and simple'
    return {
      description,
      outfit,
      moleSide: 'none',
      kind: 'human',
      frontPrompt: `Editorial portrait photography, front-facing close-up portrait, face straight to camera, eyes locked on the lens, 85mm lens at f/1.8. ${description}. Wearing ${outfit}. Plain soft studio background, soft natural window sunlight casting gentle shadows, smooth clear skin, soft even complexion. Photorealistic, hyper-realistic, 8k resolution.`,
    }
  }

  async writeKeyframePrompts(
    shots: Shot[],
    _script: ScriptDoc,
    params: ProjectParams,
    brief: CharacterBrief | null,
  ): Promise<Record<string, { first: string; last?: string }>> {
    const { keyframePrompt } = await import('../workflows')
    const out: Record<string, { first: string; last?: string }> = {}
    for (const s of shots) {
      out[s.id] = {
        first: keyframePrompt(s, params, brief, 'first'),
        ...(s.join === 'FL2VA_LOCK' ? { last: keyframePrompt(s, params, brief, 'last') } : {}),
      }
    }
    return out
  }

  async scoreDatasheetImage(): Promise<VisionScore> {
    return { ...STUB_PASS }
  }

  async scoreKeyframe(): Promise<VisionScore> {
    return { ...STUB_PASS }
  }

  async scoreTake(): Promise<VisionScore> {
    return { ...STUB_PASS }
  }

  async scoreJoin(): Promise<VisionScore> {
    return { ...STUB_PASS }
  }

  async scoreIdentity(): Promise<VisionScore> {
    return { ...STUB_PASS }
  }

  async transcribeAudio(input: { expectedLine: string }): Promise<{ transcript: string }> {
    return { transcript: input.expectedLine }
  }

  async reviseShotPrompt(shot: Shot): Promise<string> {
    return `${shot.promptH3 ?? ''} Simpler motion: one clear action only, hands stay relaxed and away from the face.`
  }

  async shortenDialogue(line: string): Promise<string> {
    return line.trim().split(/\s+/).slice(0, 8).join(' ')
  }
}
