import type { IdeaSuggestion } from './types'

/** Chuẩn hoá nhẹ ý tưởng Agent trả về: chỉ cắt khoảng trắng thừa, không sửa văn của Agent. */
export function cleanIdea(idea: IdeaSuggestion): IdeaSuggestion {
  const trim = (s?: string): string => (s ? s.replace(/\s{2,}/g, ' ').trim() : '')
  return {
    ...idea,
    title: trim(idea.title) || '',
    hook: trim(idea.hook) || '',
    summary: trim(idea.summary) || '',
    whyTrend: trim(idea.whyTrend),
    characterHint: trim(idea.characterHint),
    settingHint: trim(idea.settingHint),
  }
}

/**
 * Kiểm tra cấu trúc ý tưởng Agent trả về (khóa thao tác, không chấm văn):
 * đủ số lượng, đủ trường, không trùng nhau. Rỗng = đạt.
 */
export function ideaIssues(ideas: IdeaSuggestion[]): string[] {
  const issues: string[] = []
  if (!Array.isArray(ideas) || ideas.length < 3) issues.push('Cần ít nhất 3 ý tưởng.')
  const titles = new Set<string>()
  for (const [idx, idea] of ideas.entries()) {
    const n = idx + 1
    if (!idea.title?.trim()) issues.push(`Ý tưởng ${n} thiếu tiêu đề.`)
    if (!idea.summary?.trim()) issues.push(`Ý tưởng ${n} thiếu tóm tắt.`)
    if (!idea.hook?.trim()) issues.push(`Ý tưởng ${n} thiếu hook.`)
    const key = (idea.title ?? '').trim().toLowerCase()
    if (key && titles.has(key)) issues.push('Các ý tưởng trùng tiêu đề.')
    titles.add(key)
  }
  return issues
}
