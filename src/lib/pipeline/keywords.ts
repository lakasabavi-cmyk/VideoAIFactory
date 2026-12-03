// Từ khóa người/sinh vật: quyết định có tạo dataset nhân vật hay không,
// và nút Tạo ảnh nhân vật có xuất hiện sau chuyển thể hay không.
export const PERSON_OR_CREATURE_WORDS =
  /(người|cô gái|chàng trai|thiếu nữ|quý cô|quý ông|nàng|chàng|nhân vật|diễn viên|người mẫu|ca sĩ|vũ công|vận động viên|koc|kol|mèo|chó|thú cưng|gấu|thỏ|sinh vật|woman|man\b|girl|boy|person|character|model|cat\b|dog\b|animal)/

export function mentionsPersonOrCreature(text: string): boolean {
  return PERSON_OR_CREATURE_WORDS.test(text.toLowerCase())
}

// Shot POV: máy quay là mắt nhân vật, nhân vật không xuất hiện trước máy
// (chỉ có thể có tay vào khung). Toàn bộ shot POV thì datasheet + RefMod
// không có tác dụng — bỏ qua Step 4–6.
export const POV_WORDS =
  /(\bpov\b|first[- ]person|point of view|góc nhìn thứ nhất|qua mắt nhân vật|perspective looking|through (her|his|their) eyes)/i

export function isPovShotText(text: string): boolean {
  return POV_WORDS.test(text)
}

export function shotShowsCharacter(shot: { promptH3?: string; firstFrame?: string; composition?: string; camera?: string; action?: string }): boolean {
  const text = [shot.promptH3, shot.firstFrame, shot.composition, shot.camera, shot.action].filter(Boolean).join(' ')
  return !isPovShotText(text)
}
