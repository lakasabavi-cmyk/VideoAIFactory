// Chạy thử end-to-end bằng stub agent: thông số -> ý tưởng -> kịch bản
// -> shot plan -> prompt -> batch. Xuất gói chữ mẫu để Hung chấm.
import fs from 'node:fs'
import path from 'node:path'
import { StubAgent } from '../electron/main/agent/stub'
import { splitBatches } from '../src/lib/pipeline/batch'
import { estimateScale } from '../src/lib/pipeline/estimate'
import type { ProjectParams } from '../src/lib/pipeline/types'
import { validateShotPlan } from '../src/lib/pipeline/validate'

async function main() {
  const params: ProjectParams = {
    videoKind: 'short',
    durationSec: 16,
    content: 'Cô gái đạp xe ven hồ buổi sáng',
    genres: ['Đạp xe', 'Đời thường'],
    aspectRatio: '9:16',
    audioMode: 'thoai',
    character: 'Cô gái trẻ, mũ lưỡi trai',
    setting: 'Đường ven hồ buổi sáng',
  }
  const agent = new StubAgent()
  const estimate = estimateScale(params)
  const ideas = await agent.suggestIdeas(params)
  const chosen = ideas[0]
  const { analysis, risks } = await agent.analyzeIdea(chosen.summary, params)
  const script = await agent.writeScript(chosen.summary, analysis, params)
  let shots = await agent.breakdownShots(script, params)
  shots = await agent.writePrompts(shots, script, params)
  const issues = validateShotPlan(shots, script, params)
  const batches = splitBatches(shots)

  const lines: string[] = []
  lines.push('# Gói chữ mẫu Cổng A — chạy thử bằng stub agent')
  lines.push('')
  lines.push('> Gói này sinh bằng Agent mẫu (stub) để kiểm chứng luồng chữ đầu-cuối. Chưa gọi Gemini thật, chưa render.')
  lines.push('')
  lines.push('## Thông số')
  lines.push(`- Kiểu video: Short · Thời lượng: ${params.durationSec}s · Tỉ lệ: ${params.aspectRatio} · Âm thanh: có thoại`)
  lines.push(`- Nội dung: ${params.content}`)
  lines.push(`- Thể loại: ${params.genres.join(', ')}`)
  lines.push(`- Ước lượng: ${estimate.estimatedShots} shot, ${estimate.estimatedRenderMinutes} phút render, ${estimate.estimatedBatches} batch`)
  lines.push('')
  lines.push('## Ý tưởng Agent gợi ý (chưa kiểm chứng ngày — stub)')
  for (const i of ideas) lines.push(`- **${i.title}** — ${i.summary} (Hook: ${i.hook})`)
  lines.push('')
  lines.push(`Ý tưởng đã duyệt: **${chosen.title}**`)
  lines.push('')
  lines.push('## Phân tích ý tưởng')
  lines.push(analysis)
  for (const r of risks) lines.push(`- Rủi ro: ${r}`)
  lines.push('')
  lines.push(`## Kịch bản: ${script.title}`)
  lines.push(script.logline)
  lines.push(`Khả thi: ${script.feasibility.verdict}, điểm ${script.feasibility.score}/16`)
  script.beats.forEach((b, idx) => {
    lines.push(`${idx + 1}. **${b.title}** — ${b.action}`)
    if (b.dialogue) lines.push(`   Thoại: "${b.dialogue.line}"`)
  })
  lines.push('')
  lines.push('## Shot plan + prompt H3')
  for (const s of shots) {
    lines.push(`### ${s.id} · ${s.framesUsed} frame · ${s.join} · nhịp ${s.beatId}`)
    lines.push(`- Framing & Angles: ${s.framingAngles} (${s.shotSize})`)
    lines.push(`- Camera Movements: ${s.cameraMovements}`)
    lines.push(`- Composition & Lens: ${s.compositionLens.focalMm}mm ${s.compositionLens.aperture} — ${s.compositionLens.composition}`)
    lines.push(`- Lighting & Color: ${s.lightingColor}`)
    lines.push(`- Blocking: ${s.blocking}`)
    lines.push(`- Trục hành động: ${s.actionAxis.axis}; máy ${s.actionAxis.cameraSide}; di chuyển ${s.actionAxis.movementDirection}; mắt ${s.actionAxis.eyeline}`)
    lines.push(`- First frame: ${s.firstFrame}`)
    lines.push(`- Last frame: ${s.lastFrame}`)
    if (s.dialogue) lines.push(`- Thoại: "${s.dialogue.line}"`)
    lines.push('')
    lines.push('```text')
    lines.push(s.promptH3 ?? '')
    lines.push('```')
    lines.push('')
  }
  lines.push('## Chia batch tự động')
  batches.forEach((b, i) => lines.push(`- Batch ${i + 1}: ${b.shotIds.join(', ')} (~${b.estimatedMinutes} phút)`))
  lines.push('')
  lines.push('## QC shot plan')
  lines.push(issues.length === 0 ? 'Không có lỗi QC.' : issues.map((i) => `- [${i.shotId ?? '-'}] ${i.field}: ${i.message}`).join('\n'))

  const out = path.join(process.cwd(), 'sample-output', 'GOI-CHU-MAU-CONG-A.md')
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, lines.join('\n'), 'utf8')
  console.log(`Đã xuất ${out}`)
  console.log(`QC issues: ${issues.length}`)
  if (issues.length > 0) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
