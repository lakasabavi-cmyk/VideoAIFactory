/**
 * Prompt gửi Agent theo từng step — người dùng sửa được trong Cài đặt.
 * App tự kèm theo phần dữ liệu (kịch bản, shot, thông số) và dòng định dạng
 * JSON sau prompt này; người dùng chỉ sửa phần câu lệnh sáng tạo.
 * Ký hiệu thay thế: {theLoai} {noiDung} {thoiLuong} {yTuong} {phanTich}
 */
export interface AgentPrompts {
  suggestIdeas: string
  analyzeIdea: string
  writeScript: string
  breakdownShots: string
  writePrompts: string
  designCharacter: string
  writeKeyframePrompts: string
}

export const DEFAULT_AGENT_PROMPTS: AgentPrompts = {
  suggestIdeas:
    'dựa trên các trend gần đây tạo 5 ý tưởng ngắn gọn cho video {theLoai} {chuDe}',
  analyzeIdea:
    'Phân tích ý tưởng video sau cho việc tạo bằng AI video (MiniMax H3): điểm mạnh, hook tiềm năng, chỗ khó với AI cần sửa, cách triển khai thành diễn biến.',
  writeScript:
    'Bạn là một đạo diễn tài ba, hãy tạo cho tôi một kịch bản video {theLoai} khoảng {thoiLuong}s cho ý tưởng đã duyệt dưới đây. Tùy thuộc vào góc máy quay để chia video làm các cảnh quay ngắn dưới 5 giây. Tổng thời gian của các cảnh dự kiến {thoiLuong}s.',
  breakdownShots:
    'chuyển thể kịch bản thành các cảnh quay, mỗi cảnh quay là 1 shot nhỏ hơn 5s, có đủ các chi tiết về ống kính, ánh sáng, góc máy, chuyển động máy, bố cục và trục hành động',
  writePrompts:
    'Dựa trên các shot quay tạo prompt để tạo video bằng minimax H3 với first frame, last frame, refmod, gọi nhân vật là subject 1, mỗi prompt là shot quay có thời lượng tương ứng',
  designCharacter:
    'dựa trên kịch bản video tạo một prompt để tạo ảnh close-up chính diện nhân vật chính làm tham chiếu và giữ sự nhất quán bằng minimax h3 image. Lưu ý: nhân vật trong ảnh luôn là người châu Á',
  writeKeyframePrompts:
    'dựa trên từng shot quay dưới đây tạo prompt tiếng Anh để tạo hình ảnh first frame tạo video h3 (và last frame cho shot FL2VA_LOCK). Lưu ý: người trong ảnh luôn là người châu Á',
}

export const AGENT_PROMPT_STEPS: { key: keyof AgentPrompts; label: string; hint: string }[] = [
  {
    key: 'suggestIdeas',
    label: 'Step 0 · Gợi ý ý tưởng',
    hint: '{theLoai} = thể loại đã chọn, {chuDe} = "quảng cáo sản phẩm trong ảnh tham chiếu" khi có ảnh sản phẩm, hoặc "về {nội dung}". Có ảnh tham chiếu thì app gửi kèm ảnh.',
  },
  {
    key: 'analyzeIdea',
    label: 'Step 0 · Phân tích ý tưởng đã duyệt',
    hint: 'App kèm theo ý tưởng và thông số form.',
  },
  {
    key: 'writeScript',
    label: 'Step 1 · Tạo kịch bản',
    hint: '{theLoai}, {thoiLuong} tự thay. App kèm theo ý tưởng đã duyệt, phân tích, thông số và định dạng kịch bản (phong cách, âm thanh, từng nhịp).',
  },
  {
    key: 'breakdownShots',
    label: 'Step 2 · Chuyển thể thành cảnh quay',
    hint: 'App kèm theo kịch bản và định dạng shot (số frame, nối tiếp/cảnh mới, khung đầu/cuối).',
  },
  {
    key: 'writePrompts',
    label: 'Step 2 · Tạo prompt video H3',
    hint: 'App kèm theo các shot quay và định dạng trả về.',
  },
  {
    key: 'designCharacter',
    label: 'Step 3 · Prompt ảnh nhân vật chính diện',
    hint: 'App kèm theo kịch bản. Chỉ chạy khi kịch bản có nhân vật/sinh vật cần nhất quán.',
  },
  {
    key: 'writeKeyframePrompts',
    label: 'Step 3 · Prompt first/last frame',
    hint: 'App kèm theo các shot quay; có ảnh đính kèm thì tự thêm ghi chú sử dụng ảnh đính kèm.',
  },
]

export function fillPrompt(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) =>
    vars[k] !== undefined ? String(vars[k]) : m,
  )
}

export const DATASET_ANGLES = [
  'front',
  'three_quarter_left',
  'three_quarter_right',
  'full_body',
  'crying',
  'head_down',
  'head_up',
] as const
export type DatasetAngleKey = (typeof DATASET_ANGLES)[number]

export const DATASET_ANGLE_LABELS: Record<DatasetAngleKey, string> = {
  front: 'Chính diện (dự phòng khi Agent không trả prompt)',
  three_quarter_left: '5.1 Quay trái',
  three_quarter_right: '5.2 Quay phải',
  full_body: '5.3 Toàn thân',
  crying: '5.4 Biểu cảm khóc',
  head_down: '5.5 Đầu hơi cúi',
  head_up: '5.6 Đầu hơi ngửa',
}

export const DEFAULT_DATASET_PROMPTS: Record<DatasetAngleKey, string> = {
  front: 'Realistic studio portrait photograph of the person from <picture 1>, head and shoulders, front-facing view with the face straight to the camera, chin slightly lowered, eyes looking directly at the camera. Camera at eye height, 85mm lens, f/2.8, shallow depth of field. Soft even studio lighting from the front, subtle Rembrandt shadow on the far cheek, catchlight in both eyes. Plain seamless light gray background. Extremely sharp focus on the eyes and eyelashes, visible natural skin texture and pores, subsurface scattering, realistic individual hair strands. Strictly keep the exact same face, facial features, hairstyle and hair color as <picture 1>. Keep everything else unchanged. Photorealistic, RAW photo style, high resolution, sharp detail.',
  three_quarter_right: 'Realistic studio portrait photograph of the person from <picture 1>, head and shoulders, three-quarter view with the face rotated about 45 degrees to the right of the frame, chin slightly lowered, eyes looking directly at the camera. Camera at eye height, 85mm lens, f/2.8, shallow depth of field. Soft even studio lighting from the front, subtle Rembrandt shadow on the far cheek, catchlight in both eyes. Plain seamless light gray background. Extremely sharp focus on the eyes and eyelashes, visible natural skin texture and pores, subsurface scattering, realistic individual hair strands. Strictly keep the exact same face, facial features, hairstyle and hair color as <picture 1>. Keep everything else unchanged. Photorealistic, RAW photo style, high resolution, sharp detail.',
  three_quarter_left: 'Realistic studio portrait photograph of the person from <picture 1>, head and shoulders, three-quarter view with the face rotated about 45 degrees to the left of the frame, chin slightly lowered, eyes looking directly at the camera. Camera at eye height, 85mm lens, f/2.8, shallow depth of field. Soft even studio lighting from the front, subtle Rembrandt shadow on the far cheek, catchlight in both eyes. Plain seamless light gray background. Extremely sharp focus on the eyes and eyelashes, visible natural skin texture and pores, subsurface scattering, realistic individual hair strands. Strictly keep the exact same face, facial features, hairstyle and hair color as <picture 1>. Keep everything else unchanged. Photorealistic, RAW photo style, high resolution, sharp detail.',
  crying: 'Realistic studio portrait photograph of the person from <picture 1>, head and shoulders, front-facing view with the face straight to the camera, crying expression with tears welling in the eyes, glistening wet eyes looking directly at the camera, lips trembling slightly, chin slightly lowered. Camera at eye height, 85mm lens, f/2.8, shallow depth of field. Soft even studio lighting from the front, subtle Rembrandt shadow on the far cheek, catchlight in both eyes. Plain seamless light gray background. Extremely sharp focus on the eyes and eyelashes, visible natural skin texture and pores, subsurface scattering, realistic individual hair strands. Strictly keep the exact same face, facial features, hairstyle and hair color as <picture 1>. Keep everything else unchanged. Photorealistic, RAW photo style, high resolution, sharp detail.',
  head_down: 'Realistic studio portrait photograph of the person from <picture 1>, head and shoulders, front-facing view with the head tilted slightly down, chin lowered, eyes looking up directly at the camera. Camera at eye height, 85mm lens, f/2.8, shallow depth of field. Soft even studio lighting from the front, subtle Rembrandt shadow on the far cheek, catchlight in both eyes. Plain seamless light gray background. Extremely sharp focus on the eyes and eyelashes, visible natural skin texture and pores, subsurface scattering, realistic individual hair strands. Strictly keep the exact same face, facial features, hairstyle and hair color as <picture 1>. Keep everything else unchanged. Photorealistic, RAW photo style, high resolution, sharp detail.',
  head_up: 'Realistic studio portrait photograph of the person from <picture 1>, head and shoulders, front-facing view with the head tilted slightly up, chin raised, eyes looking down directly at the camera. Camera at eye height, 85mm lens, f/2.8, shallow depth of field. Soft even studio lighting from the front, subtle Rembrandt shadow on the far cheek, catchlight in both eyes. Plain seamless light gray background. Extremely sharp focus on the eyes and eyelashes, visible natural skin texture and pores, subsurface scattering, realistic individual hair strands. Strictly keep the exact same face, facial features, hairstyle and hair color as <picture 1>. Keep everything else unchanged. Photorealistic, RAW photo style, high resolution, sharp detail.',
  full_body: 'Realistic studio photograph of the person from <picture 1>, full body shot from head to shoes, standing in a relaxed natural pose with weight on one leg, arms resting naturally, face looking directly at the camera. Camera at knee height, 50mm lens, f/2.8, shallow depth of field. Soft even studio lighting from the front, subtle Rembrandt shadow on the far cheek, catchlight in both eyes. Plain seamless light gray background. Extremely sharp focus on the eyes and eyelashes, visible natural skin texture and pores, subsurface scattering, realistic individual hair strands. Strictly keep the exact same face, facial features, hairstyle and hair color as <picture 1>. Keep everything else unchanged. Photorealistic, RAW photo style, high resolution, sharp detail.',
}

