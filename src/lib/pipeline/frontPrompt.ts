/**
 * Khóa nhận diện sạch cho prompt chân dung chính diện (Step 4.1/4):
 * datasheet/RefMod là nhân vật trần — không mũ, không đạo cụ, không
 * phụ kiện. Dòng khóa nằm NGAY TRONG prompt hiển thị cho người dùng,
 * đúng một lần: prompt nhìn thấy = prompt gửi tạo ảnh.
 */
export const CLEAN_IDENTITY_GUARD = 'Bare character only: no hats, no props, no accessories.'

/** Prompt đã có đủ ba cấm mũ/đạo cụ/phụ kiện chưa (không phân biệt hoa thường). */
export function hasCleanIdentityGuard(text: string): boolean {
  const s = text.toLowerCase()
  return s.includes('no hats') && s.includes('no props') && s.includes('no accessories')
}

/**
 * Chuẩn hóa prompt chân dung: giữ nguyên văn người dùng/Agent viết,
 * chỉ gắn dòng khóa nhận diện sạch ở cuối khi chưa có đủ. Gọi nhiều
 * lần cho cùng kết quả (không nhân đôi dòng khóa).
 */
export function ensureCleanIdentityGuard(text: string): string {
  const base = text.trim()
  if (!base) return CLEAN_IDENTITY_GUARD
  if (hasCleanIdentityGuard(base)) return base
  return /[.!?]$/.test(base) ? `${base} ${CLEAN_IDENTITY_GUARD}` : `${base}. ${CLEAN_IDENTITY_GUARD}`
}
