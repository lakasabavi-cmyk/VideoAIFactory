// Lát cắt kịch bản cho từng step (lớp trạng thái project chống lặp prompt):
// mỗi thông tin chỉ gửi đầy đủ đúng một lần; step sau nhận bản rút gọn đủ
// dùng. Tóm tắt sinh bằng luật app (ghép sự thật từ kịch bản, không sáng tạo
// nội dung thay Agent), trần ~200 token (~800 ký tự).
import type { ScriptDoc } from './types'

export const SCRIPT_SUMMARY_MAX_CHARS = 800

/** Ước lượng token thô: ~4 ký tự/token cho văn bản trộn Việt/Anh/JSON. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

function firstSentence(text: string, maxChars: number): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim()
  if (clean.length <= maxChars) return clean
  const cut = clean.slice(0, maxChars)
  const dot = cut.lastIndexOf('. ')
  return (dot > 40 ? cut.slice(0, dot + 1) : cut.trimEnd()) + '…'
}

/**
 * Tóm tắt kịch bản ≤200 token: tiêu đề, logline, phong cách và một dòng
 * cho mỗi nhịp. Sinh một lần sau khi kịch bản được duyệt, dùng cho các
 * step không cần toàn văn kịch bản (khớp nhân vật, xếp hạng, keyframe).
 */
export function buildScriptSummary(script: ScriptDoc): string {
  const lines: string[] = []
  lines.push(`${script.title} — ${firstSentence(script.logline, 160)}`)
  if (script.style) lines.push(`Style: ${firstSentence(script.style, 90)}`)
  script.beats.forEach((b, i) => {
    const what = firstSentence(b.visual ?? b.action, 110)
    const dur = b.durationSec ? ` (${b.durationSec}s)` : ''
    lines.push(`${i + 1}. ${b.title}${dur}: ${what}`)
  })
  let summary = lines.join('\n')
  if (summary.length > SCRIPT_SUMMARY_MAX_CHARS) {
    // Cắt bớt dòng nhịp cuối cho tới khi vừa trần, giữ tiêu đề + logline.
    while (summary.length > SCRIPT_SUMMARY_MAX_CHARS && lines.length > 2) {
      lines.pop()
      summary = lines.join('\n') + '\n…'
    }
    if (summary.length > SCRIPT_SUMMARY_MAX_CHARS) summary = summary.slice(0, SCRIPT_SUMMARY_MAX_CHARS)
  }
  return summary
}

/**
 * Lát cắt kịch bản cho Step chuyển thể: giữ trường Agent cần để chia shot
 * (nhịp, hình ảnh, âm thanh, thoại), bỏ feasibility và trường rỗng —
 * đây là phần cắt token vào lớn nhất của Step 3.
 */
export function scriptSliceForConversion(script: ScriptDoc): Record<string, unknown> {
  return {
    title: script.title,
    style: script.style,
    soundDesign: script.soundDesign,
    logline: script.logline,
    beats: script.beats.map((b) => ({
      id: b.id,
      title: b.title,
      durationSec: b.durationSec,
      camera: b.camera,
      visual: b.visual,
      audio: b.audio,
      action: b.action,
      dialogue: b.dialogue,
    })),
  }
}

/** Lát cắt kịch bản cho step nhân vật: chỉ phần nói về người/sinh vật. */
export function scriptSliceForCharacter(script: ScriptDoc): Record<string, unknown> {
  return {
    title: script.title,
    logline: script.logline,
    beats: script.beats.map((b) => ({
      title: b.title,
      visual: b.visual ?? b.action,
      dialogue: b.dialogue,
    })),
  }
}
