import type { IdeaSuggestion } from './types'

/** Bỏ đoạn trong ngoặc đơn (Agent hay nhét mô tả nhân vật vào summary). */
export function stripParentheticals(text: string): string {
  return text
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?…])/g, '$1')
    .trim()
}

export function cleanIdea(idea: IdeaSuggestion): IdeaSuggestion {
  return {
    ...idea,
    title: stripParentheticals(idea.title ?? ''),
    hook: stripParentheticals(idea.hook ?? ''),
    summary: stripParentheticals(idea.summary ?? ''),
    whyTrend: idea.whyTrend ? stripParentheticals(idea.whyTrend) : idea.whyTrend,
    characterHint: idea.characterHint ? stripParentheticals(idea.characterHint) : idea.characterHint,
    settingHint: idea.settingHint ? stripParentheticals(idea.settingHint) : idea.settingHint,
  }
}

/**
 * Kiểm tra chất lượng ý tưởng Agent trả về. Trả danh sách lỗi;
 * rỗng = đạt. Bắt các lỗi đã gặp thật: ngoặc đơn nhét mô tả nhân vật,
 * summary quá dài, thiếu trường, cùng một cụm lặp ở mọi ý tưởng.
 */
export function ideaIssues(ideas: IdeaSuggestion[]): string[] {
  const issues: string[] = []
  if (!Array.isArray(ideas) || ideas.length < 3) issues.push('Cần ít nhất 3 ý tưởng.')
  const summaries = ideas.map((i) => (i.summary ?? '').trim())
  for (const [idx, idea] of ideas.entries()) {
    const n = idx + 1
    if (!idea.title?.trim()) issues.push(`Ý tưởng ${n} thiếu tiêu đề.`)
    if (!idea.summary?.trim()) issues.push(`Ý tưởng ${n} thiếu tóm tắt.`)
    if (idea.summary && idea.summary.length > 220) issues.push(`Ý tưởng ${n} tóm tắt quá dài.`)
    if (idea.summary && /\([^)]*\)/.test(idea.summary)) issues.push(`Ý tưởng ${n} có ngoặc đơn trong tóm tắt.`)
    if (!idea.hook?.trim()) issues.push(`Ý tưởng ${n} thiếu hook.`)
  }
  // Cùng một cụm 6 chữ xuất hiện ở mọi tóm tắt = Agent lặp khuôn.
  if (new Set(summaries).size < summaries.length) issues.push('Các ý tưởng lặp cùng một cụm chữ.')
  if (summaries.length >= 3) {
    const wordLists = summaries.map((s) => s.toLowerCase().split(/\s+/).filter(Boolean))
    // Bỏ qua tiền tố chung: các ý tưởng cùng mở bằng nội dung người dùng là bình thường.
    let prefix = 0
    while (wordLists.every((w) => w.length > prefix && w[prefix] === wordLists[0][prefix])) prefix++
    const grams = wordLists.map((words) => {
      const set = new Set<string>()
      for (let i = prefix; i + 6 <= words.length; i++) set.add(words.slice(i, i + 6).join(' '))
      return set
    })
    const common = [...grams[0]].filter((g) => grams.every((set) => set.has(g)))
    if (common.length > 0) issues.push('Các ý tưởng lặp cùng một cụm chữ.')
  }
  return issues
}
