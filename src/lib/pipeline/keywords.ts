// Từ khóa người/sinh vật: quyết định có tạo dataset nhân vật hay không,
// và nút Tạo ảnh nhân vật có xuất hiện sau chuyển thể hay không.
export const PERSON_OR_CREATURE_WORDS =
  /(người|cô gái|chàng trai|thiếu nữ|quý cô|quý ông|nàng|chàng|nhân vật|diễn viên|người mẫu|ca sĩ|vũ công|vận động viên|koc|kol|mèo|chó|thú cưng|gấu|thỏ|sinh vật|woman|man\b|girl|boy|person|character|model|cat\b|dog\b|animal)/

export function mentionsPersonOrCreature(text: string): boolean {
  return PERSON_OR_CREATURE_WORDS.test(text.toLowerCase())
}
