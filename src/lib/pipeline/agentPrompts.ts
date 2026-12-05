/**
 * Prompt gửi Agent theo từng step — người dùng sửa được trong Cài đặt.
 * App tự kèm theo phần dữ liệu (kịch bản, shot, thông số) và dòng định dạng
 * JSON sau prompt này; người dùng chỉ sửa phần câu lệnh sáng tạo.
 * Ký hiệu thay thế: {theLoai} {noiDung} {thoiLuong} {yTuong} {phanTich}
 */
export interface AgentPrompts {
  suggestIdeas: string
  analyzeTrends: string
  analyzeIdea: string
  writeScript: string
  breakdownShots: string
  writePrompts: string
  designCharacter: string
  writeKeyframePrompts: string
  characterRequirement: string
  rankCharacters: string
  motionTestPrompts: string
}

export const DEFAULT_AGENT_PROMPTS: AgentPrompts = {
  suggestIdeas:
    'Based on recent trends, create 5 short ideas for a {theLoai} video {chuDe}. Write the ideas in Vietnamese.',
  analyzeTrends:
    'Analyze the trend warehouse slice below and create 5 short ideas for a {theLoai} video {chuDe}. Pick trends that fit this channel, assess the content gap of each (discussion volume versus videos already made), and propose a NEW angle for each idea — never copy an existing video. Write the ideas in Vietnamese.',
  analyzeIdea:
    'Analyze this video idea for AI video generation (MiniMax H3): strengths, hook potential, parts that are hard for AI and need changing, how to turn it into a storyline. Write in Vietnamese.',
  writeScript:
    'You are a talented director. Write a {theLoai} video script of about {thoiLuong}s for the approved idea below. Split the video into short scenes under 5 seconds based on camera angles. Total scene time about {thoiLuong}s. Write the script in Vietnamese.',
  breakdownShots:
    'Adapt the script into shots, each shot under 5s, with full details on lens, lighting, camera angle, camera movement, composition and action axis.',
  writePrompts:
    'From the shots, write prompts to generate video with MiniMax H3 using first frame, last frame and RefMod. Call the character subject 1. Each prompt matches its shot duration.',
  designCharacter:
    'From the video script, write a prompt to generate a front close-up image of the main character as reference for consistency with MiniMax H3 Image. Note: the person in the image is always Asian.',
  writeKeyframePrompts:
    'Write, for every shot below in one batch, an English image-generation prompt for its first frame (and the last frame for FL2VA_LOCK shots). Derive each first frame from the shot\'s action start state together with its camera, composition and lighting; derive each FL2VA_LOCK last frame from the action end state. Each prompt describes the still image itself: subject placement, pose at that moment, setting, light and camera. Do not mention reference picture numbers; the app appends reference lines separately. The person in the image is always Asian.',
  characterRequirement:
    'Read the video script and state the main character requirement: gender, age range, role and persona of the recurring person or creature. If the script has no recurring person or creature, say so.',
  rankCharacters:
    'Rank the candidate characters below by fit for the character requirement: persona and role fit first, existing assets second. Pick exactly one best character.',
  motionTestPrompts:
    'Write {soLuong} different MiniMax H3 text-to-video prompts testing short movements on the topic "{chuDe}" in the setting "{boiCanh}", expression: {bieuCam}. Movement: {dongTac}. Camera angle: {gocMay}. Camera movement: {chuyenDongMay}. Each prompt is one distinct movement that fits in {thoiLuong} seconds and carries exactly one hard thing. Call the character subject 1. Never describe the face, hair, mole or outfit — identity comes from a reference model, not from text. State the camera angle and exactly one camera movement in every prompt, varying both across prompts. Never use close-up or face-only shots — this is movement testing, the body and the movement must stay fully readable in frame. Use only real movements from the grounded movement list provided with this request; never invent a movement and label it as the requested style.',
}

/**
 * MODEL_PROFILE cố định của MiniMax H3 (Hung gửi 19:50 ngày 04/12/2026):
 * gửi nguyên văn ở đầu mọi prompt chuyển thể để Gemini cache tiền tố tĩnh,
 * thay vì đọc lại tài liệu model dài hàng nghìn token mỗi lượt gọi.
 * Người dùng sửa trong Cài đặt; sửa là phiên bản profile tự đổi theo nội dung.
 */
export const DEFAULT_MODEL_PROFILE = `MODEL_PROFILE:
- Model: MiniMax H3 (video), local ComfyUI
- Input: first frame image + optional last frame; identity via RefMod tagged <Subject 1>
- Reference capability: identity (face, hair, body) comes from RefMod/first frame. Never describe the subject's face, hair, mole or outfit in text. Only describe scene, action, camera, light, and any NEW wardrobe for this shot.
- Motion behavior: one hard action per shot; describe movement as trajectory in one causal flow (breath, shoulders, eyes, head, then hand); body stays alive with breathing micro-movements; never bounce to the beat; gestures are familiar named moves.
- Prompt syntax: continuous prose, no checklists; <Subject 1> tag; exact timecodes; cinematic parameters (shot size, focal length, camera movement, key light direction); one camera idea per shot.
- Limitations: shot under 5s; 24fps, frames = 17n+5; no 360-degree orbit in short shots; hands and text-on-objects are weak — keep hands simple, avoid readable text; keep action axis consistent between consecutive shots.`

/** Rules chuyển thể cố định (lớp tĩnh, đứng cùng tiền tố với MODEL_PROFILE). */
export const CONVERSION_RULES = `Rules:
- Preserve original actions and intent.
- Describe physical movements precisely.
- Specify camera movement only when needed.
- Avoid contradictory instructions.
- No new characters or objects.
- Respect model limitations.
- The end state of each shot must match the start of the next shot when they join with CONTINUE.
- Each shot is one camera angle/pose; shot count is free, per-shot duration is free up to 8 seconds, and the total duration must stay within 2 seconds of the target.`

/**
 * Cấu trúc 6 mô-đun cho prompt H3 (Hung duyệt 05/12/2026, công thức
 * 规格 + 素材分工 + 主体与动作 + 镜头语言 + 质感与情绪 + 声音 của đội
 * làm漫剧 Trung Quốc): gộp mẫu 5 khối shot nhẹ trước đây vào sáu
 * mô-đun theo thứ tự. Mô-đun chỉ khóa độ đầy đủ và thứ tự (thao tác),
 * nội dung từng mô-đun là sáng tạo của Agent. Lớp tĩnh, đứng sau Rules.
 * Mô-đun 2 khóa nhân vật bằng tag Subject + wardrobe của shot — nhận
 * diện nằm ở RefMod, TUYỆT ĐỐI không tả mặt/tóc/nốt ruồi bằng chữ.
 */
export const H3_SIX_MODULE_GUIDANCE = `H3 prompt structure (6 modules, in this order):
Write every shot's H3 prompt as continuous prose covering six modules in order. The modules lock completeness and order only — the content of each module is yours to create from the script.
1. SPECS: open with the shot's duration and overall type (for example "4 seconds, live-action"). Aspect ratio follows the project parameters; do not restate it.
2. MATERIAL ROLES: <Subject N> RefMod carries identity; the first frame carries the start state and scene; the last frame (FL2VA_LOCK only) carries the end state. The prompt text adds only what changes over time — never re-describe face, hair, mole, or what the frames already show. Subject lock: ONLY the <Subject N> tag plus this shot's wardrobe.
3. SUBJECT + ACTION: exactly one main action, written as a visible process in one causal flow (breath, shoulders, eyes, head, then hand), never as an abstract conclusion. State the start pose and end pose.
4. CAMERA: one camera idea per shot, written as movement type + amplitude + speed, attached to what it reveals. Camera-led by default: the camera does the storytelling while the character performs exactly one simple action. When the shot is 6 seconds or longer and the script beat allows, move near to far inside the shot: open closer on the face or upper body, then track or pull back to a wide shot by the end — face first, world after.
5. TEXTURE + EMOTION: scene, light, texture and feeling in concrete visible terms.
6. SOUND: always state sound. Silent projects: one short ambient sentence ending "no background music, no dialogue". Dialogue projects: ambient sound with the shot's spoken line handled through the dialogue field; no extra voices.
Tag every shot with motionClass. "light" = continuous gentle motion a text prompt can direct: walking, swimming, riding, turning, holding or carrying, facial acting. "complex" = dance, fast or multi-step choreography, precise hand/finger work — text cannot direct these reliably. For "complex" shots keep the character's action minimal and let the camera plus the first/last frames carry the shot; never stack several hard moves into one shot.`

/**
 * Nguyên tắc máy-quay-dẫn-dắt cho Step 1 (Hung chốt 05/12/2026): chỉ làm
 * video mà máy quay kể chuyện, nhân vật động tác đơn giản. Ý tưởng cần
 * vũ đạo phức tạp không bị loại, chỉ đánh dấu khả thi thấp.
 */
export const CAMERA_LED_IDEA_GUIDANCE = `Camera-led feasibility (governing principle): this channel makes camera-led videos — simple character actions, and the camera movement (tracking, dolly, orbit, pull-back, near-to-far beats) tells the story. Prefer concepts whose storytelling is camera movement plus simple character actions (walking, turning, holding, facial acting) with clear continuity logic. Concepts needing complex choreography (dance routines, fast multi-step moves, precise hand work) are lower feasibility for text-prompt generation: do not reject them, mark them cameraLed=false with a short motionNote naming the hard motion, so the hard part can be simplified or routed elsewhere.`

/**
 * Logic liên tục cho bước kịch bản (Hung chốt 05/12/2026): vật/trạng
 * thái chỉ xuất hiện sau hành động tạo ra nó; mỗi nhịp nêu ý đồ máy quay.
 */
export const SCRIPT_CONTINUITY_GUIDANCE = `Continuity logic (mandatory): an object or state appears only after the action that creates it — a gift appears after it is wrapped, food is plated before it is cut or eaten, the cat sleeps only after eating. Track what exists on screen beat by beat; never show a result before its cause. Every beat must state its camera idea (how the camera moves and what it reveals); the camera carries the storytelling while the character performs one simple action per beat.`

/** Định dạng đầu ra chuyển thể (lớp tĩnh). Step 3 chỉ ra hướng quay +
 * hành động + prompt video — không mô tả khung mở đầu/kết thúc (tránh
 * đốt token hai lần): Step 7.0 suy first/last frame từ trạng thái đầu/
 * cuối của hành động cùng hướng quay, viết prompt tạo ảnh một batch. */
export const CONVERSION_OUTPUT_SCHEMA =
  'Return ONLY a JSON array of shots: [{"id":"S1","beatId":"beat-1","durationSec":3.0,"framesUsed":72,"join":"CONTINUE|NEW_ANGLE|FL2VA_LOCK","camera":"angle & movement","lens":"lens","lighting":"lighting","composition":"composition","actionAxis":"action axis","action":"what happens in the shot, stating the start pose and the end pose clearly","motionClass":"light|complex","prompt":"English H3 video prompt for this shot","negativeConstraints":"short comma list of things to avoid","dialogue":{"speaker":"...","line":"..."}}] — framesUsed at 24fps, each shot at most 192 frames (8 seconds; per-shot duration is free under that ceiling), generation frames follow 17n+5 (56/73/90/107/124/141/158/175/192), shot count is free (one shot per camera angle/pose), total duration must stay within 2 seconds of the target duration. Do NOT describe the opening or closing frame and do NOT write image-generation prompts: first/last frame images are generated later from each shot\'s action start/end state and camera direction, so the action field must state its start and end pose clearly.'

export const AGENT_PROMPT_STEPS: { key: keyof AgentPrompts; label: string; hint: string }[] = [
  {
    key: 'suggestIdeas',
    label: 'Step 0 · Gợi ý ý tưởng',
    hint: '{theLoai} = thể loại đã chọn, {chuDe} = "quảng cáo sản phẩm trong ảnh tham chiếu" khi có ảnh sản phẩm, hoặc "về {nội dung}". Có ảnh tham chiếu thì app gửi kèm ảnh. Chỉ dùng khi kho trend trống (Agent tự tìm kiếm).',
  },
  {
    key: 'analyzeTrends',
    label: 'Step 1 · Phân tích kho trend',
    hint: 'Chạy khi có lát cắt kho trend: app kèm danh sách trend đã chấm điểm từ Trend Collector, Agent chấm khoảng trống + độ khớp kênh và đề xuất góc làm mới.',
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
    hint: 'App kèm theo MODEL_PROFILE cố định, kịch bản rút gọn và định dạng shot (số frame, nối tiếp/cảnh mới). Step 3 không mô tả khung mở đầu/kết thúc.',
  },
  {
    key: 'writePrompts',
    label: 'Step 2 · Tạo prompt video H3',
    hint: 'Câu lệnh này ghép cùng câu chuyển thể trong một lượt gọi Step 3 duy nhất (ra shot + prompt video; prompt tạo ảnh first frame viết ở Step 7.0, suy từ hành động và hướng quay của shot).',
  },
  {
    key: 'designCharacter',
    label: 'Step 3 · Prompt ảnh nhân vật chính diện',
    hint: 'App kèm theo kịch bản. Chỉ chạy khi kịch bản có nhân vật/sinh vật cần nhất quán.',
  },
  {
    key: 'writeKeyframePrompts',
    label: 'Step 7.0 · Prompt first/last frame',
    hint: 'Một lượt gọi cho mọi shot: app kèm hành động + hướng quay của từng shot, brief nhân vật và khe ảnh tham chiếu; Agent suy khung mở đầu từ trạng thái bắt đầu hành động, khung kết thúc (FL2VA_LOCK) từ trạng thái cuối hành động, viết thẳng prompt tiếng Anh; app chỉ gắn câu gọi khe. Prompt cuối hiện ở Step 7.0 để sửa trước khi sinh ảnh.',
  },
  {
    key: 'characterRequirement',
    label: 'Step 3 · Trích yêu cầu nhân vật',
    hint: 'Agent đọc kịch bản, khai giới tính/lứa tuổi/vai trò/phong thái để app lọc registry nhân vật của kênh.',
  },
  {
    key: 'motionTestPrompts',
    label: 'Test động tác · Viết prompt động tác',
    hint: '{soLuong} {chuDe} {boiCanh} {bieuCam} {dongTac} {thoiLuong} tự thay từ form tab Test động tác. Agent trả mảng JSON chuỗi prompt, app gắn RefMod nhân vật rồi chạy. Lượt gọi dùng model Flash như cấu hình, thinking low, kết quả đệm theo đầu vào (bấm "Tạo prompt mới" để bỏ đệm).',
  },
  {
    key: 'rankCharacters',
    label: 'Step 3 · Xếp hạng nhân vật trong kho',
    hint: 'Khi có nhiều nhân vật cùng giới tính + lứa tuổi, Agent chọn nhân vật khớp phong thái nhất.',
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

