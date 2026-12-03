import { buildH3Prompt } from '../../../src/lib/pipeline/prompt'
import type {
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'
import type { AgentProvider } from './types'

/**
 * Agent mẫu (stub) — trả dữ liệu đúng định dạng JSON mà provider thật
 * yêu cầu, dùng để test luồng và chạy thử UI khi chưa có key.
 * Không gọi mạng.
 */
export class StubAgent implements AgentProvider {
  id = 'stub'
  label = 'Agent mẫu (stub, không gọi mạng)'

  async suggestIdeas(params: ProjectParams): Promise<IdeaSuggestion[]> {
    const topic = params.content.trim() || 'cô gái đạp xe ven hồ'
    return [
      {
        id: 'idea-1',
        title: `Gió trêu người đạp xe`,
        hook: 'Gió hất vành mũ ngay 2 giây đầu, cô ấy chộp lại rồi phá cười',
        summary: `Một cô gái đạp xe thong thả (${topic}), gió hất mũ, cô đứng lên bàn đạp thả trôi, ngoái cười giơ ngón cái và đánh võng khép vòng.`,
        whyTrend: 'Clip đạp xe vui nhộn, biểu cảm đổi nhanh trong hook đang được xem nhiều',
        characterHint: params.character || 'Cô gái trẻ, mũ lưỡi trai',
        settingHint: params.setting || 'Đường ven hồ buổi sáng',
        grounded: false,
      },
      {
        id: 'idea-2',
        title: 'Cuộc đua với chiếc lá',
        hook: 'Chiếc lá bay vượt qua xe, cô ấy tăng tốc đuổi theo',
        summary: `Cô gái (${topic}) đuổi theo một chiếc lá bị gió cuốn, bắt kịp ở khúc cua và cài lá lên vành mũ.`,
        whyTrend: 'Mô-típ đuổi theo vật nhỏ đang lên ở Shorts đời thường',
        grounded: false,
      },
      {
        id: 'idea-3',
        title: 'Chào buổi sáng ven hồ',
        hook: 'Cô ấy vẫy tay chào máy quay khi mặt trời vừa lên',
        summary: `Cô gái (${topic}) đạp xe đón bình minh, dừng lại ngắm mặt hồ và quay lại cười với máy quay.`,
        whyTrend: 'Clip bình minh chữa lành vẫn giữ lượt xem ổn định',
        grounded: false,
      },
    ]
  }

  async analyzeIdea(ideaText: string, params: ProjectParams) {
    return {
      analysis: `Ý tưởng "${ideaText}" hợp kiểu ${params.videoKind}, thời lượng ${params.durationSec}s: hook rõ ở đầu, một nhân vật chính, bối cảnh đơn giản, động tác dạy bằng chữ được.`,
      risks: ['Tay gần mặt khi chộp mũ dễ biến dạng ngón tay — giữ shot ngắn và thêm take dự phòng.'],
    }
  }

  async writeScript(ideaText: string, _analysis: string, params: ProjectParams): Promise<ScriptDoc> {
    const thoai = params.audioMode === 'thoai'
    return {
      title: 'Gió trêu người đạp xe',
      logline: ideaText,
      beats: [
        {
          id: 'beat-1',
          title: 'Mở đầu, gió hất mũ',
          action: 'Cô gái đạp xe thong thả, tay phải vung như tay chạy bộ; gió bắt đầu hất vành mũ, mắt mở to.',
        },
        {
          id: 'beat-2',
          title: 'Chộp mũ, phá cười',
          action: 'Tay phải chộp vành mũ ấn xuống, cô phá ra cười, tay chảy về nhịp vung.',
          dialogue: thoai ? { speaker: 'Subject 1', line: 'Ui, gió làm gì mũ tớ thế!' } : undefined,
        },
        {
          id: 'beat-3',
          title: 'Đứng lên thả trôi',
          action: 'Cô đứng lên bàn đạp giữ ngang, xe thả trôi, tay lướt trong gió, nhắm mắt một thoáng rồi ngồi lại.',
        },
        {
          id: 'beat-4',
          title: 'Ngoái cười, giơ ngón cái',
          action: 'Đạp lại đều, ngoái nhìn máy quay cười và giơ ngón cái.',
          dialogue: thoai ? { speaker: 'Subject 1', line: 'Đẹp không? Đi tiếp nhé!' } : undefined,
        },
        {
          id: 'beat-5',
          title: 'Đánh võng, khép vòng',
          action: 'Đánh võng chữ S hai tay trên ghi-đông, ngoái lại một lần, về giữa đường như mở đầu.',
        },
      ],
      feasibility: {
        verdict: 'lam_duoc',
        score: 15,
        notes: ['Một nhân vật, toàn thân rõ, mỗi shot một việc khó.', 'Mũ là đạo cụ duy nhất và đã có trong first frame.'],
      },
    }
  }

  async breakdownShots(script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    const total = Math.round(params.durationSec * 24)
    // Chia frame theo nhịp: hook/phản ứng ngắn, hành động chính dài hơn.
    const weights = [0.25, 0.125, 0.25, 0.125, 0.25]
    const frames = weights.map((w) => Math.min(119, Math.max(24, Math.round(total * w))))
    const diff = total - frames.reduce((a, b) => a + b, 0)
    frames[frames.length - 1] += diff
    const light = 'Sáng sớm mềm, mặt trời thấp phía đông, tông ấm nhẹ'
    const base = {
      lightingColor: light,
    }
    const shots: Shot[] = [
      {
        ...base,
        id: 'S1',
        sceneBlock: 'ven-ho-truoc',
        beatId: 'beat-1',
        framesUsed: frames[0],
        join: 'FL2VA_LOCK',
        action: script.beats[0].action,
        firstFrame: 'Toàn thân trên xe, tay phải đang vung, mặt bình thản',
        lastFrame: 'Vành mũ vừa bật lên, mắt mở to',
        shotSize: 'toan_than',
        framingAngles: 'trước mặt, máy ngang hông hơi thấp',
        cameraMovements: 'bám theo lùi đều trước xe, giữ khoảng cách không đổi',
        compositionLens: { focalMm: 50, aperture: 'f/2.8', composition: 'nhân vật giữa khung, mắt ở 1/3 trên, hồ và hàng cây làm nền sâu' },
        blocking: 'ở trung cảnh giữa khung trên xe, mặt hồ ở hậu cảnh',
        actionAxis: { axis: 'trục dọc đường ven hồ', cameraSide: 'phía trước xe', movementDirection: 'tiến về phía máy', eyeline: 'nhìn thẳng về phía máy' },
      },
      {
        ...base,
        id: 'S2',
        sceneBlock: 'ven-ho-truoc',
        beatId: 'beat-2',
        framesUsed: frames[1],
        join: 'CONTINUE',
        action: script.beats[1].action,
        firstFrame: 'Frame trích từ S1 (frame N−3)',
        lastFrame: 'Đang cười, tay đã về nhịp vung',
        dialogue: script.beats[1].dialogue,
        shotSize: 'toan_than',
        framingAngles: 'trước mặt, máy ngang hông hơi thấp',
        cameraMovements: 'bám theo lùi đều trước xe, giữ khoảng cách không đổi',
        compositionLens: { focalMm: 50, aperture: 'f/2.8', composition: 'nhân vật giữa khung, mắt ở 1/3 trên, hồ và hàng cây làm nền sâu' },
        blocking: 'ở trung cảnh giữa khung trên xe, tay phải đưa lên vành mũ',
        actionAxis: { axis: 'trục dọc đường ven hồ', cameraSide: 'phía trước xe', movementDirection: 'tiến về phía máy', eyeline: 'nhìn thẳng về phía máy' },
      },
      {
        ...base,
        id: 'S3',
        sceneBlock: 'ven-ho-ngang',
        beatId: 'beat-3',
        framesUsed: frames[2],
        join: 'NEW_ANGLE',
        action: script.beats[2].action,
        firstFrame: 'Toàn thân nhìn ngang, đang ngồi đạp',
        lastFrame: 'Vừa ngồi lại, chân bắt đầu đạp',
        shotSize: 'toan_than',
        framingAngles: 'ngang sườn 3/4, máy ngang hông',
        cameraMovements: 'dolly ngang song song cùng tốc độ xe',
        compositionLens: { focalMm: 50, aperture: 'f/2.8', composition: 'nhân vật lệch trái khung, khoảng trống phía trước hướng xe đi' },
        blocking: 'ở trung cảnh, xe ngang khung, đường và hồ chạy ngang hậu cảnh',
        actionAxis: { axis: 'trục ngang màn hình dọc đường', cameraSide: 'phía hồ nhìn vào bờ', movementDirection: 'trái sang phải', eyeline: 'nhìn về phía trước hướng xe đi', axisChangeDeclared: true },
      },
      {
        ...base,
        id: 'S4',
        sceneBlock: 'ven-ho-ngang',
        beatId: 'beat-4',
        framesUsed: frames[3],
        join: 'CONTINUE',
        action: script.beats[3].action,
        firstFrame: 'Frame trích từ S3 (frame N−3)',
        lastFrame: 'Ngón cái giơ cao, cười tươi',
        dialogue: script.beats[3].dialogue,
        shotSize: 'toan_than',
        framingAngles: 'ngang sườn 3/4, máy ngang hông',
        cameraMovements: 'dolly ngang song song cùng tốc độ xe',
        compositionLens: { focalMm: 50, aperture: 'f/2.8', composition: 'nhân vật lệch trái khung, mắt nhìn về máy khi ngoái lại' },
        blocking: 'ở trung cảnh, đầu ngoái về phía máy',
        actionAxis: { axis: 'trục ngang màn hình dọc đường', cameraSide: 'phía hồ nhìn vào bờ', movementDirection: 'trái sang phải', eyeline: 'ngoái nhìn về phía máy' },
      },
      {
        ...base,
        id: 'S5',
        sceneBlock: 'ven-ho-sau',
        beatId: 'beat-5',
        framesUsed: frames[4],
        join: 'NEW_ANGLE',
        action: script.beats[4].action,
        firstFrame: 'Sau lưng toàn thân, xe đi thẳng',
        lastFrame: 'Xe thẳng giữa đường, tư thế gần frame mở đầu để nối loop',
        shotSize: 'toan_than',
        framingAngles: 'sau lưng chếch 3/4, máy ngang hông',
        cameraMovements: 'theo sau, giữ khoảng cách đều',
        compositionLens: { focalMm: 35, aperture: 'f/4', composition: 'nhân vật giữa khung thấp, đường dẫn hình chữ S về phía trước' },
        blocking: 'ở trung cảnh giữa khung, đường uốn chữ S ở tiền cảnh và hậu cảnh',
        actionAxis: { axis: 'trục dọc đường', cameraSide: 'phía sau xe', movementDirection: 'rời xa máy', eyeline: 'nhìn về phía trước, ngoái lại một lần', axisChangeDeclared: true },
      },
    ]
    return shots
  }

  async writePrompts(shots: Shot[], _script: ScriptDoc, params: ProjectParams): Promise<Shot[]> {
    return shots.map((s) => ({ ...s, promptH3: buildH3Prompt(s, params) }))
  }
}
