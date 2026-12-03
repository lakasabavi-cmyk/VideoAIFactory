// Dịch mô tả tiếng Việt sang tiếng Anh cho prompt H3 khi cần.
// Cổng A: prompt H3 dựng bằng buildH3Prompt (tiếng Anh) từ sáu trường;
// module này giữ vai trò lớp dịch cho các mô tả tự do ở cổng sau,
// theo mẫu translate.ts của app Ảnh (từ điển -> Agent -> nguyên văn).
import { log } from './logger'

export function hasVietnamese(text: string): boolean {
  return /[àáâãèéêìíòóôõùúýăđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(
    text
  )
}

const cache = new Map<string, string>()

export async function translateToEn(
  text: string,
  agentTranslate?: (t: string) => Promise<string>
): Promise<string> {
  if (!hasVietnamese(text)) return text
  const hit = cache.get(text)
  if (hit) return hit
  if (!agentTranslate) return text
  try {
    const out = await agentTranslate(text)
    cache.set(text, out)
    return out
  } catch (e) {
    log('warn', `Dịch prompt lỗi, giữ nguyên văn: ${String(e).slice(0, 200)}`)
    return text
  }
}
