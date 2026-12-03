// ComfyUI client: status, queue, history, submit (graph -> API conversion),
// image upload. No dependencies — plain fetch (Node 18+).
// ComfyUI HTTP API surface used:
//   GET  /system_stats   devices + VRAM
//   GET  /queue          { queue_running, queue_pending }
//   GET  /history        { prompt_id: { prompt, outputs } }
//   GET  /history/{id}
//   GET  /object_info    node definitions (for graph -> API conversion)
//   POST /prompt         { prompt: <api-format json>, client_id }
//   POST /upload/image   multipart image -> input/ folder
//   POST /interrupt      stop current run
//   POST /queue          { clear: true } to clear the pending queue
//   GET  /view?filename=&subfolder=&type=  image/video bytes

import { log } from './logger'
import { tr, tf } from './i18n'

export type ComfyDevice = {
  name: string
  type: string
  vram_total?: number
  vram_free?: number
  /** Số VRAM torch báo (ComfyUI /system_stats) — dùng để tính vram_used. */
  torch_vram_total?: number
  torch_vram_free?: number
  vram_used?: number
}

export type ComfyStatus = {
  online: boolean
  devices: ComfyDevice[]
  running: number
  pending: number
  error?: string
}

export type QueueEntry = {
  prompt_id: string
  prompt: unknown
  extra_data?: { client_id?: string }
}

export type HistoryOutputFile = {
  filename: string
  subfolder: string
  type: 'output' | 'temp' | 'input'
}

// Alias kept for main.ts (OutputFileInfo is the name the job store uses).
export type OutputFileInfo = HistoryOutputFile

export type HistoryEntry = {
  prompt_id: string
  prompt: unknown
  outputs: Record<string, { images?: HistoryOutputFile[] }>
  // ComfyUI ghi status vào entry khi prompt xong (execution.py task_done):
  // status_str 'success' | 'error', messages = lỗi lúc chạy (nếu có).
  status?: {
    status_str: 'success' | 'error'
    completed: boolean
    messages: string[]
  }
}

export type ObjectInfo = Record<
  string,
  {
    input?: {
      required?: Record<string, unknown>
      optional?: Record<string, unknown>
      hidden?: Record<string, unknown>
      // Thứ tự input chuẩn do server trả (một số bản ComfyUI có field
      // này); dùng nó thay vì thứ tự key của required/optional vì
      // Object.entries có thể không khớp thứ tự widgets_values.
      input_order?: string[]
    }
  }
>

const FETCH_TIMEOUT_MS = 15000

async function fetchJson(
  url: string,
  init?: RequestInit
): Promise<unknown> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`HTTP ${res.status} ${url} ${text.slice(0, 4000)}`)
    }
    // Một số endpoint ComfyUI trả 200 với body RỖNG (POST /free,
    // /interrupt, /queue đều `web.Response(status=200)`) — res.json()
    // trên body rỗng ném "SyntaxError: Unexpected end of JSON input"
    // (lỗi Hung gặp ở handler 'comfy:free' 21:58). Đọc text trước, rỗng
    // thì trả null, có nội dung mới parse.
    const text = await res.text()
    if (!text.trim()) return null
    return JSON.parse(text) as unknown
  } finally {
    clearTimeout(t)
  }
}

function base(comfyUrl: string): string {
  return comfyUrl.replace(/\/+$/, '')
}

export async function getStatus(comfyUrl: string): Promise<ComfyStatus> {
  try {
    const [stats, queue] = await Promise.all([
      fetchJson(`${base(comfyUrl)}/system_stats`) as Promise<{
        devices?: ComfyDevice[]
      }>,
      fetchJson(`${base(comfyUrl)}/queue`) as Promise<{
        queue_running?: unknown[]
        queue_pending?: unknown[]
      }>,
    ])
    // VRAM trên header phải là số của CARD: vram_total/vram_free là
    // tổng/trống toàn thiết bị. torch_vram_total/free là vùng nhớ bộ
    // cấp phát PyTorch của riêng tiến trình ComfyUI đang giữ chỗ
    // (reserved/allocated) — ưu tiên số torch thì header hiện kiểu
    // "82,2 MB/576 MB" thay vì 8 GB của card (lỗi Hung gặp 02/12).
    // Chỉ khi thiết bị không báo vram_total mới lùi sang số torch.
    const devices = (stats.devices ?? []).map((d) => {
      const total = d.vram_total ?? d.torch_vram_total
      const free = d.vram_free ?? d.torch_vram_free
      return {
        ...d,
        vram_total: total,
        vram_used:
          total != null && free != null
            ? Math.max(0, total - free)
            : d.vram_used,
      }
    })
    return {
      online: true,
      devices,
      running: queue.queue_running?.length ?? 0,
      pending: queue.queue_pending?.length ?? 0,
    }
  } catch (e) {
    return {
      online: false,
      devices: [],
      running: 0,
      pending: 0,
      error: e instanceof Error ? e.message : String(e),
    }
  }
}

export async function getQueue(comfyUrl: string): Promise<{
  running: QueueEntry[]
  pending: QueueEntry[]
}> {
  const q = (await fetchJson(`${base(comfyUrl)}/queue`)) as {
    queue_running?: [number, string, unknown, { client_id?: string }?][]
    queue_pending?: [number, string, unknown, { client_id?: string }?][]
  }
  const toEntry = (
    row: [number, string, unknown, { client_id?: string }?]
  ): QueueEntry => ({
    prompt_id: row[1],
    prompt: row[2],
    extra_data: row[3],
  })
  return {
    running: (q.queue_running ?? []).map(toEntry),
    pending: (q.queue_pending ?? []).map(toEntry),
  }
}

export async function getHistory(
  comfyUrl: string,
  maxItems = 100
): Promise<HistoryEntry[]> {
  const h = (await fetchJson(
    `${base(comfyUrl)}/history?max_items=${maxItems}`
  )) as Record<string, { prompt: unknown; outputs: HistoryEntry['outputs']; status?: HistoryEntry['status'] }>
  return Object.entries(h).map(([prompt_id, v]) => ({
    prompt_id,
    prompt: v.prompt,
    outputs: v.outputs ?? {},
    status: v.status,
  }))
}

export async function getHistoryOne(
  comfyUrl: string,
  promptId: string
): Promise<HistoryEntry | null> {
  try {
    const h = (await fetchJson(
      `${base(comfyUrl)}/history/${promptId}`
    )) as Record<string, { prompt: unknown; outputs: HistoryEntry['outputs']; status?: HistoryEntry['status'] }>
    const v = h[promptId]
    if (!v) return null
    return { prompt_id: promptId, prompt: v.prompt, outputs: v.outputs ?? {}, status: v.status }
  } catch {
    return null
  }
}

let objectInfoCache: { at: number; data: ObjectInfo } | null = null

export async function getObjectInfo(comfyUrl: string): Promise<ObjectInfo> {
  const now = Date.now()
  if (objectInfoCache && now - objectInfoCache.at < 60_000) {
    return objectInfoCache.data
  }
  const data = (await fetchJson(
    `${base(comfyUrl)}/object_info`
  )) as ObjectInfo
  objectInfoCache = { at: now, data }
  return data
}

/**
 * Free VRAM/RAM on the ComfyUI server — the same endpoint the ComfyUI
 * toolbar "Free model and node cache" button calls.
 */
export async function freeMemory(comfyUrl: string): Promise<void> {
  await fetchJson(`${base(comfyUrl)}/free`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unload_models: true, free_memory: true }),
  })
}

export async function clearQueue(comfyUrl: string): Promise<void> {
  await fetchJson(`${base(comfyUrl)}/queue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clear: true }),
  })
}

export function viewUrl(
  comfyUrl: string,
  file: HistoryOutputFile
): string {
  // Phòng thủ: history ở vài bản ComfyUI có thể thiếu `type` (→ "undefined"
  // trong query làm /view 404), và subfolder trên Windows có thể lẫn '\'.
  // Chuẩn hóa về type='output' + subfolder dùng '/' trước khi build URL.
  const q = new URLSearchParams({
    filename: file.filename,
    subfolder: (file.subfolder || '').replace(/\\/g, '/'),
    type: file.type || 'output',
  })
  return `${base(comfyUrl)}/view?${q.toString()}`
}

export async function interrupt(comfyUrl: string): Promise<void> {
  await fetchJson(`${base(comfyUrl)}/interrupt`, { method: 'POST' })
}


/**
 * Ảnh tham chiếu trống (v0.3.5): PNG đơn sắc xám trung tính sinh bằng
 * code. Kinh nghiệm cộng đồng H3 (Hung đọc được, 02/12/2026): cho
 * conditioning một ảnh tham chiếu — kể cả ảnh trống — giúp mặt sạch
 * hơn hẳn so với không có ảnh nào; ảnh mặc định workflow IMG_0680.jpg
 * vô tình đóng vai đó nhưng lại lái bối cảnh vì là ảnh thật. Ảnh trống
 * giữ hiệu quả sửa mặt mà không mang theo cảnh nào.
 */
export function makeBlankPng(size = 512, rgb: [number, number, number] = [128, 128, 128]): Buffer {
  const zlib = require('node:zlib') as typeof import('node:zlib')
  const crcTable: number[] = []
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type RGB
  const row = Buffer.alloc(1 + size * 3)
  for (let x = 0; x < size; x++) {
    row[1 + x * 3] = rgb[0]
    row[2 + x * 3] = rgb[1]
    row[3 + x * 3] = rgb[2]
  }
  const raw = Buffer.concat(Array.from({ length: size }, () => row))
  const idat = zlib.deflateSync(raw)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export async function uploadImage(
  comfyUrl: string,
  filename: string,
  data: Buffer,
  overwrite = true
): Promise<{ name: string; subfolder: string; type: string }> {
  const form = new FormData()
  form.append(
    'image',
    new Blob([data as unknown as BlobPart], {
      type: 'application/octet-stream',
    }),
    filename
  )
  form.append('overwrite', overwrite ? 'true' : 'false')
  const res = await fetch(`${base(comfyUrl)}/upload/image`, {
    method: 'POST',
    body: form,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(tf('Upload ảnh thất bại: HTTP {0} {1}', res.status, text.slice(0, 200)))
  }
  return (await res.json()) as { name: string; subfolder: string; type: string }
}

// ---------------------------------------------------------------------------
// Graph (ComfyUI UI save format) -> API format conversion.
// Mirrors ComfyUI's own export: widget values map to the node's declared
// inputs in definition order (required, then optional), skipping inputs
// that are already linked. A widget input is an INT / FLOAT / STRING /
// BOOLEAN spec, or a combo (array of choices). Anything else (MODEL, CLIP,
// IMAGE, LATENT, ...) is a connection, not a widget.
// ---------------------------------------------------------------------------

export type GraphNode = {
  id: number
  type: string
  title?: string
  mode?: number
  widgets_values?: unknown[]
  inputs?: { name: string; type: string; link: number | null }[]
}

export type GraphWorkflow = {
  nodes: GraphNode[]
  links: [number, number, number, number, number, string][]
  version?: number
}

export type ApiPrompt = Record<
  string,
  { class_type: string; inputs: Record<string, unknown> }
>

export type Conversion = {
  api: ApiPrompt
  /** node id -> widget index -> input name, so overrides can target the
   *  same input the converter used. */
  widgetMap: Record<number, Record<number, string>>
  /** Node đã loại khỏi payload vì muted (mode 2), bypassed (mode 4),
   *  hoặc không có link nào trong graph (node ghi chú frontend-only). */
  excludedNodeIds: number[]
}

const PRIMITIVE_WIDGET_TYPES = new Set([
  'INT',
  'FLOAT',
  'STRING',
  'BOOLEAN',
  // "COMBO" là kiểu chuỗi mà /object_info thật trả cho dropdown ở một số
  // bản ComfyUI (thay vì mảng các lựa chọn) — phải coi là widget, nếu
  // không combo bị bỏ qua và mọi widget sau lệch 1 ô (lỗi node 24/37
  // tối 30/11/2026: aspect_ratio mất, scheduler mất, steps="simple").
  'COMBO',
])

function isWidgetSpec(spec: unknown): boolean {
  // Spec /object_info: [type, options] — type là string ('INT', 'IMAGE',
  // 'COMBO'…) hoặc mảng lựa chọn (combo dropdown). Chỉ INT/FLOAT/STRING/
  // BOOLEAN/COMBO và combo mới có widget; MODEL/CLIP/VAE/LATENT/IMAGE…
  // chỉ nối bằng link.
  // (Bản cũ trả true cho MỌI spec dạng mảng — kể cả ['IMAGE', {}] — nên
  // input nối link mà không phải widget vẫn "ăn" 1 slot widgets_values;
  // lỗi này lộ ra ở v0.1.2 khi vòng lặp map widget bắt đầu tiêu thụ slot
  // cho input đã link: node 34 SaveImage mất filename_prefix, node 33
  // VAEDecodeTiled lệch tile_size.)
  if (Array.isArray(spec)) {
    if (Array.isArray(spec[0])) return true // combo dropdown
    return typeof spec[0] === 'string' && PRIMITIVE_WIDGET_TYPES.has(spec[0])
  }
  if (typeof spec !== 'string') return false
  return PRIMITIVE_WIDGET_TYPES.has(spec)
}

export function graphToApi(
  graph: GraphWorkflow,
  objectInfo: ObjectInfo,
  opts?: { includeNodeIds?: Set<number>; excludeNodeIds?: Set<number> }
): Conversion {
  const api: ApiPrompt = {}
  const widgetMap: Record<number, Record<number, string>> = {}

  const linkById = new Map<number, [number, number, number, number, number, string]>()
  for (const link of graph.links ?? []) linkById.set(link[0], link)

  // BUG (tính năng 9, đọc từ file workflow thật): ComfyUI export loại node
  // muted (mode 2) và bypassed (mode 4) khỏi API payload — converter cũ
  // đưa MỌI node vào nên mỗi lần submit đều có nguy cơ: (a) ComfyUI nhận
  // cả 9 ảnh tham chiếu cũ (node 42–50 Picture 2–10, mode 4) dù người dùng
  // không chọn, (b) chuỗi upsampler 9B (node 12–17, mode 2) chạy theo dù
  // "Enhance prompt" đang tắt. Sửa: loại node mode 2/4, TRỪ node nào
  // người gọi chỉ định đưa trở lại qua opts.includeNodeIds (slot Picture
  // người dùng đã chọn ảnh — coi như mode 0). Link nào bắt nguồn từ node
  // bị loại cũng bỏ theo, không để node còn sống trỏ tới node đã mất
  // (vd node 18 ComfySwitchNode bỏ input on_true từ node 17 muted;
  // node 30 H3 bỏ images.image_2..image_10 từ node 42–50 bypassed).
  // Ngoài ra loại mọi node KHÔNG CÓ LINK nào trong graph (không link vào,
  // không link ra): node không link thì không thể ảnh hưởng tới ảnh output
  // (output chỉ chảy qua link), và node ghi chú MarkdownNote (id 60, 61)
  // là frontend-only — backend ComfyUI không có type đó nên submit bị
  // HTTP 400 missing_node_type (lỗi Hung gặp tối 30/11/2026).
  // widgetMap vẫn ghi cho MỌI node (kể cả node bị loại) để detectOverrides
  // tìm được slot Picture khi cần đưa trở lại.
  const include = opts?.includeNodeIds ?? new Set<number>()
  const exclude = opts?.excludeNodeIds ?? new Set<number>()
  const excluded = new Set<number>()
  // Node nào có link trong graph: link tuple là
  // [id, node-nguồn, slot-nguồn, node-đích, slot-đích, type].
  const linkedNodeIds = new Set<number>()
  for (const link of graph.links ?? []) {
    linkedNodeIds.add(link[1])
    linkedNodeIds.add(link[3])
  }
  for (const node of graph.nodes ?? []) {
    if (include.has(node.id)) continue
    // excludeNodeIds (v0.3.5): loại node đang bật theo yêu cầu người gọi
    // — dùng cho Picture 1 khi không chọn ảnh tham chiếu: ảnh mặc định
    // trong workflow (IMG_0680.jpg, ảnh nhà Hung) lái bối cảnh khi prompt
    // cảnh yếu, nên không chọn ảnh = không đưa node này vào payload.
    if (exclude.has(node.id)) {
      excluded.add(node.id)
    } else if (node.mode === 2 || node.mode === 4) {
      excluded.add(node.id)
    } else if (!linkedNodeIds.has(node.id)) {
      excluded.add(node.id)
    }
  }

  for (const node of graph.nodes ?? []) {
    const map: Record<number, string> = {}
    widgetMap[node.id] = map

    // Linked inputs first — bỏ link từ node đã bị loại.
    const linked: Record<string, unknown> = {}
    const linkedNames = new Set<string>()
    for (const inp of node.inputs ?? []) {
      if (inp.link == null) continue
      const link = linkById.get(inp.link)
      if (!link) continue
      if (excluded.has(link[1])) continue
      // Link origin id PHẢI là string: định dạng API của ComfyUI dùng id
      // dạng chuỗi (frontend: ExecutionId = string; graphToPrompt ghi
      // [origin_id, origin_slot] với origin_id là string). Ghi số (41)
      // khiến server lỗi KeyError trong validate_inputs (execution.py:
      // `prompt[o_id]` không ép kiểu) -> HTTP 400
      // "Exception when validating node: 33" / "...: 18" cho MỌI submit
      // (lỗi Hung gặp 20:44 + 21:21 + 21:27:50, cả khi đã upload đúng ảnh
      // 000_19.png — vì lỗi nằm ở link, không phải ở ảnh/prompt/seed).
      linked[inp.name] = [String(link[1]), link[2]]
      linkedNames.add(inp.name)
    }

    // Widget values in definition order. Ghi map cho MỌI node (kể cả node
    // bị loại) để detectOverrides tìm được slot Picture khi cần đưa trở
    // lại payload — chỉ phần `api` mới bỏ node bị loại.
    const spec = objectInfo[node.type]?.input
    const ordered: [string, unknown][] = []
    // Thứ tự duyệt: input_order của server nếu có (chuẩn nhất), nếu
    // không thì required rồi optional. Thứ tự này phải khớp thứ tự
    // widgets_values, nếu không combo/seed bị lệch (lỗi node 24/37).
    const specInputOrder = (spec as { input_order?: unknown } | undefined)
      ?.input_order
    if (Array.isArray(specInputOrder)) {
      const all: Record<string, unknown> = {
        ...(spec?.required ?? {}),
        ...(spec?.optional ?? {}),
      }
      for (const name of specInputOrder) {
        if (typeof name === 'string' && name in all) {
          ordered.push([name, all[name]])
        }
      }
      // Input nào không có trong input_order thì thêm vào cuối.
      for (const [name, typeSpec] of Object.entries(all)) {
        if (!ordered.some(([n]) => n === name)) {
          ordered.push([name, typeSpec])
        }
      }
    } else {
      if (spec?.required) ordered.push(...Object.entries(spec.required))
      if (spec?.optional) ordered.push(...Object.entries(spec.optional))
    }
    const widgets = node.widgets_values ?? []
    let wi = 0
    for (const [name, typeSpec] of ordered) {
      if (!isWidgetSpec(typeSpec)) continue
      // BUG v0.1.2 (30/11 tối): widgets_values có 1 giá trị cho MỖI input
      // dạng widget theo thứ tự spec, KỂ CẢ input đã link (vd node 24
      // ResolutionSelector widgets [<tỉ lệ>, 16, 32] dù megapixels đã
      // link từ node 23; node 18 widgets [False] dù switch đã link).
      // Vòng lặp cũ bỏ qua input đã link mà KHÔNG tiêu thụ slot nên các
      // widget sau bị lệch trái 1 ô — node 24 nhận multiple=16 (giá trị
      // stale của megapixels) thay vì 32 đúng theo workflow (bảng node 60:
      // 3:4/16 MP = 3552x4736, 9:16/16 MP = 3072x5472, đều là bội của 32;
      // target MP tính theo MiP). LƯU Ý: ở 16 MP hai multiple cho cùng
      // kích thước (3552/4736 chia hết cho cả 32 lẫn 16) nên lỗi multiple
      // một mình KHÔNG giải thích được lỗi 400 lần này nếu Hung chạy 16 MP;
      // ở Draft 1 MP (880x1184) và 8 MP (2512x3344) thì multiple=16 cho
      // chiều rộng sai chuẩn 32 thật. Fix này vẫn bắt buộc và đúng (khôi
      // phục đúng giá trị workflow), nhưng đừng coi là nguyên nhân chắc
      // chắn duy nhất — nguyên nhân thật còn tùy cỡ ảnh (đang hỏi Hung);
      // log đủ node_errors (FIX 2) mới chỉ đúng nguyên nhân nếu sau fix
      // vẫn lỗi. Sửa: input dạng widget LUÔN tiêu thụ 1 slot (wi++);
      // chỉ ghi map khi CHƯA link (link thắng, giá trị widget stale chỉ
      // chiếm chỗ).
      if (wi >= widgets.length) break
      if (!linkedNames.has(name)) map[wi] = name
      wi++
      // Seed (RandomNoise 35): UI lưu thêm 1 giá trị control_after_generate
      // ('fixed'/'increment'/'decrement'/'randomize') ngay sau seed trong
      // widgets_values, nhưng spec thật chỉ có noise_seed (control_after_
      // generate là option của seed, không phải input riêng). Nếu spec
      // không liệt kê control_after_generate mà widgets_values còn 1 giá
      // trị chuỗi ngay sau seed thì bỏ qua thêm 1 ô, nếu không mọi widget
      // sau seed bị lệch. (Stub có liệt kê control_after_generate nên
      // trường hợp này không lệch — chỉ lệch với spec thật.)
      if (
        (name === 'seed' || name === 'noise_seed') &&
        !ordered.some(([n]) => n === 'control_after_generate') &&
        wi < widgets.length &&
        typeof widgets[wi] === 'string'
      ) {
        wi++
      }
    }

    if (excluded.has(node.id)) continue

    const inputs: Record<string, unknown> = { ...linked }
    for (const [wiStr, name] of Object.entries(map)) {
      inputs[name] = widgets[Number(wiStr)]
    }
    api[String(node.id)] = { class_type: node.type, inputs }
  }

  return { api, widgetMap, excludedNodeIds: [...excluded].sort((a, b) => a - b) }
}

// ---------------------------------------------------------------------------
// Override detection: find the nodes the user actually edits, by type +
// title, so the app keeps working across workflow variants (v7 facepass,
// v8 original-only, ...). Returns node ids + the input name of each widget.
// ---------------------------------------------------------------------------

export type PictureSlotRef = {
  /** Số slot Picture trong workflow (1–10). */
  slot: number
  nodeId: number
  /** Tên input chứa tên file ảnh (LoadImage: widget đầu, thường "image"). */
  input: string
}

export type DetectedOverrides = {
  prompt?: { nodeId: number; input: string }
  seed?: { nodeId: number; input: string; controlInput?: string }
  picture1?: { nodeId: number; input: string }
  /** 10 slot Picture (tính năng 9): mọi node LoadImage có title
   *  "Picture N", xếp theo số slot. Node bypassed (mode 4) vẫn detect
   *  được ở đây — graphToApi chỉ đưa slot trở lại payload khi người
   *  dùng đã chọn ảnh cho slot đó. */
  pictures?: PictureSlotRef[]
  aspect?: { nodeId: number; input: string; options?: string[]; current?: string }
  /** Kích thước ảnh (tính năng 6, sửa 30/11 tối): node 20
   *  PrimitiveBoolean "16 MP". fullMp / draftMp đọc động từ
   *  widgets_values của node 22 ("Full megapixels") và node 21
   *  ("Draft megapixels") — KHÔNG hard-code vì số MP khác nhau theo
   *  từng file workflow (file chuẩn hiện tại: Full = 16, Draft = 1).
   *  draftNodeId/draftInput + fullNodeId/fullInput là node PrimitiveFloat
   *  21/22 để submit ghi đè đúng số MP đã chọn (node 20 chỉ là công tắc
   *  chọn giữa 2 node này). */
  size?: {
    nodeId: number
    input: string
    fullMp: number
    draftMp: number
    draftNodeId?: number
    draftInput?: string
    fullNodeId?: number
    fullInput?: string
  }
  /** Lưu ảnh (tính năng 7): node SaveImage — widget đầu là filename_prefix. */
  saveImage?: { nodeId: number; input: string }
  /** Realism LoRA: node LoraLoaderModelOnly "Realism LoRA" nằm giữa
   *  UNETLoader và CFGGuider/BasicScheduler. nameInput = input chọn file
   *  LoRA (combo), strengthInput = input cường độ (float). Submit ghi đè
   *  cả hai từ Cài đặt; tắt Realism thì strength = 0 (node giữ nguyên
   *  trong chuỗi model, không đổi dây). */
  lora?: { nodeId: number; nameInput: string; strengthInput: string }
}

export function detectOverrides(
  graph: GraphWorkflow,
  conversion: Conversion,
  objectInfo: ObjectInfo
): DetectedOverrides {
  const nodes = graph.nodes ?? []
  const out: DetectedOverrides = {}
  const widgetInput = (nodeId: number, index: number): string | undefined =>
    conversion.widgetMap[nodeId]?.[index]

  // Prompt: PrimitiveStringMultiline titled exactly "PROMPT" first, then
  // one whose title contains PROMPT, else the first one. Exact-first
  // matters: node 13/14 ("Upsampler system prompt") also contain PROMPT.
  const promptNode =
    nodes.find(
      (n) =>
        n.type === 'PrimitiveStringMultiline' &&
        (n.title ?? '').toUpperCase() === 'PROMPT'
    ) ??
    nodes.find(
      (n) =>
        n.type === 'PrimitiveStringMultiline' &&
        (n.title ?? '').toUpperCase().includes('PROMPT')
    ) ?? nodes.find((n) => n.type === 'PrimitiveStringMultiline')
  if (promptNode) {
    const input = widgetInput(promptNode.id, 0)
    if (input) out.prompt = { nodeId: promptNode.id, input }
  }

  // Seed: RandomNoise or SeedNode — first widget is the seed number.
  const seedNode =
    nodes.find((n) => n.type === 'RandomNoise') ??
    nodes.find((n) => n.type === 'SeedNode')
  if (seedNode) {
    const input = widgetInput(seedNode.id, 0)
    if (input) {
      out.seed = { nodeId: seedNode.id, input }
      const control = widgetInput(seedNode.id, 1)
      if (control) out.seed.controlInput = control
    }
  }

  // Picture 1: LoadImage titled "Picture 1", else the first LoadImage.
  const picNode =
    nodes.find(
      (n) =>
        n.type === 'LoadImage' && (n.title ?? '').includes('Picture 1')
    ) ?? nodes.find((n) => n.type === 'LoadImage')
  if (picNode) {
    const input = widgetInput(picNode.id, 0)
    if (input) out.picture1 = { nodeId: picNode.id, input }
  }

  // 10 slot Picture (tính năng 9): mọi node LoadImage có title
  // "Picture N" (N = 1–10), xếp theo số slot. Workflow khác không đặt
  // tên Picture thì fallback: LoadImage đầu tiên = slot 1.
  const picSlots: PictureSlotRef[] = []
  for (const n of nodes) {
    if (n.type !== 'LoadImage') continue
    const m = (n.title ?? '').match(/Picture\s*(\d+)/i)
    if (!m) continue
    const input = widgetInput(n.id, 0)
    if (input) picSlots.push({ slot: Number(m[1]), nodeId: n.id, input })
  }
  if (picSlots.length === 0 && picNode) {
    const input = widgetInput(picNode.id, 0)
    if (input) picSlots.push({ slot: 1, nodeId: picNode.id, input })
  }
  picSlots.sort((a, b) => a.slot - b.slot)
  if (picSlots.length > 0) out.pictures = picSlots

  // Aspect ratio: ResolutionSelector — input "aspect_ratio" là combo tỉ lệ.
  // Tìm cả input lẫn spec theo TÊN (không lấy phần tử [0] — thứ tự key
  // trong /object_info thật không đảm bảo; widgetMap đánh chỉ số theo vị
  // trí input trong spec, nên widgetInput(id, 0) chỉ đúng khi aspect_ratio
  // là input đầu tiên, mà server thật có thể xếp megapixels trước).
  // Combo có 2 dạng: [danh-sách, config] (stub) và ["COMBO", {options}]
  // (server thật — dạng này detect cũ bỏ qua nên options về undefined,
  // dropdown rơi về FALLBACK_ASPECTS sai tên 4:3, Hung gặp lỗi 02:24
  // 01/12/2026: '4:3 (Landscape Standard)' not in list).
  const aspectNode = nodes.find((n) => n.type === 'ResolutionSelector')
  if (aspectNode) {
    const widgetNames = Object.values(
      conversion.widgetMap[aspectNode.id] ?? {}
    )
    const input = widgetNames.includes('aspect_ratio')
      ? 'aspect_ratio'
      : widgetInput(aspectNode.id, 0)
    if (input) {
      const spec = objectInfo['ResolutionSelector']?.input
      const required = spec?.required as
        | Record<string, unknown>
        | undefined
      const aspectSpec =
        (required?.['aspect_ratio'] as unknown) ??
        (required ? Object.values(required)[0] : undefined)
      let options: string[] | undefined
      if (Array.isArray(aspectSpec)) {
        if (Array.isArray(aspectSpec[0])) {
          options = aspectSpec[0] as string[]
        } else if (
          aspectSpec[0] === 'COMBO' &&
          aspectSpec[1] &&
          typeof aspectSpec[1] === 'object' &&
          Array.isArray(
            (aspectSpec[1] as { options?: unknown }).options
          )
        ) {
          options = (aspectSpec[1] as { options: string[] }).options
        } else if (aspectSpec.every((v) => typeof v === 'string')) {
          options = aspectSpec as string[]
        }
      }
      // Giá trị tỉ lệ workflow đang để sẵn (để hiện kích thước pixel
      // khi người dùng chọn "(Theo workflow)").
      const curRaw = conversion.api[String(aspectNode.id)]?.inputs?.[input]
      const current = typeof curRaw === 'string' ? curRaw : undefined
      out.aspect = { nodeId: aspectNode.id, input, options, current }
    }
  }

  // Kích thước ảnh (tính năng 6, sửa 30/11 tối): node 20
  // PrimitiveBoolean "16 MP (off = 1 MP draft)" — widget đầu là boolean
  // True/False. Số MP đọc ĐỘNG từ node 22 ("Full megapixels") và node 21
  // ("Draft megapixels") — không hard-code vì số MP khác nhau theo từng
  // file workflow (file chuẩn hiện tại: Full = 16, Draft = 1). Giữ luôn
  // id + input của node 21/22 để submit ghi đè đúng số MP đã chọn.
  const sizeNode = nodes.find(
    (n) =>
      n.type === 'PrimitiveBoolean' &&
      (n.title ?? '').toUpperCase().includes('16 MP')
  )
  if (sizeNode) {
    const input = widgetInput(sizeNode.id, 0)
    const draftNode = nodes.find(
      (n) =>
        n.type === 'PrimitiveFloat' &&
        (n.title ?? '').toUpperCase().includes('DRAFT MEGAPIXELS')
    )
    const fullNode = nodes.find(
      (n) =>
        n.type === 'PrimitiveFloat' &&
        (n.title ?? '').toUpperCase().includes('FULL MEGAPIXELS')
    )
    const draftMp = Number(draftNode?.widgets_values?.[0])
    const fullMp = Number(fullNode?.widgets_values?.[0])
    if (input && Number.isFinite(draftMp) && Number.isFinite(fullMp)) {
      out.size = {
        nodeId: sizeNode.id,
        input,
        fullMp,
        draftMp,
        draftNodeId: draftNode?.id,
        draftInput: draftNode ? widgetInput(draftNode.id, 0) : undefined,
        fullNodeId: fullNode?.id,
        fullInput: fullNode ? widgetInput(fullNode.id, 0) : undefined,
      }
    }
  }

  // Lưu ảnh (tính năng 7): node SaveImage — widget đầu là filename_prefix
  // (images là input nối link nên bị bỏ qua, filename_prefix là widget 0).
  const saveImageNode = nodes.find((n) => n.type === 'SaveImage')
  if (saveImageNode) {
    const input = widgetInput(saveImageNode.id, 0)
    if (input) out.saveImage = { nodeId: saveImageNode.id, input }
  }

  // Realism LoRA: node LoraLoaderModelOnly (ưu tiên title chứa
  // "Realism"). Tìm input theo TÊN trong widgetMap — thứ tự input của
  // server thật không đảm bảo (model là link, lora_name + strength_model
  // là widget; widgetMap chỉ chứa widget nên tra theo tên là chắc nhất).
  const loraNode =
    nodes.find(
      (n) =>
        n.type === 'LoraLoaderModelOnly' &&
        (n.title ?? '').toUpperCase().includes('REALISM')
    ) ?? nodes.find((n) => n.type === 'LoraLoaderModelOnly')
  if (loraNode) {
    const names = Object.values(conversion.widgetMap[loraNode.id] ?? {})
    const nameInput = names.includes('lora_name')
      ? 'lora_name'
      : widgetInput(loraNode.id, 0)
    const strengthInput = names.includes('strength_model')
      ? 'strength_model'
      : widgetInput(loraNode.id, 1)
    if (nameInput && strengthInput) {
      out.lora = { nodeId: loraNode.id, nameInput, strengthInput }
    }
  }

  return out
}

/** Danh sách file LoRA ComfyUI đang có (combo lora_name của
 *  LoraLoaderModelOnly trong /object_info). Combo có 2 dạng như
 *  ResolutionSelector: [danh-sách, config] và ["COMBO", {options}]. */
export function loraOptionsFromObjectInfo(
  objectInfo: ObjectInfo
): string[] {
  const spec = objectInfo['LoraLoaderModelOnly']?.input
  const required = spec?.required as Record<string, unknown> | undefined
  const loraSpec = required?.['lora_name']
  if (Array.isArray(loraSpec)) {
    if (Array.isArray(loraSpec[0])) return loraSpec[0] as string[]
    if (
      loraSpec[0] === 'COMBO' &&
      loraSpec[1] &&
      typeof loraSpec[1] === 'object' &&
      Array.isArray((loraSpec[1] as { options?: unknown }).options)
    ) {
      return (loraSpec[1] as { options: string[] }).options
    }
    if (loraSpec.every((v) => typeof v === 'string')) {
      return loraSpec as string[]
    }
  }
  return []
}

export async function submitPrompt(
  comfyUrl: string,
  apiPrompt: ApiPrompt,
  clientId: string
): Promise<{ promptId: string; nodeErrors: Record<string, unknown> }> {
  let res: { prompt_id: string; node_errors?: Record<string, unknown> }
  try {
    res = (await fetchJson(`${base(comfyUrl)}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: apiPrompt, client_id: clientId }),
    })) as { prompt_id: string; node_errors?: Record<string, unknown> }
  } catch (e) {
    throw toShortPromptError(e)
  }
  if (!res.prompt_id) throw new Error(tr('ComfyUI không trả prompt_id'))
  // Server trả node_errors NGAY CẢ KHI 200 (server.py: response có
  // {"prompt_id", "number", "node_errors"}): output nào lỗi validation
  // thì bị loại khỏi outputs_to_execute nhưng prompt vẫn chạy với các
  // output còn lại (vụ job 0.03s: SaveImage 34 lỗi validation → chỉ
  // PreviewAny 19 chạy, success 30ms, không ảnh). Trả về để caller ghi log.
  return { promptId: res.prompt_id, nodeErrors: res.node_errors ?? {} }
}

// Hình dạng node_errors trong response 400 của ComfyUI (server.py trả
// {"error": ..., "node_errors": ...} — node_errors ở top-level, mỗi node có
// errors[] + dependent_outputs[] + class_type).
type NodeErrors = Record<
  string,
  {
    errors?: {
      message?: string
      details?: string
      extra_info?: {
        input_name?: string
        received_value?: unknown
      }
    }[]
  }
>

// v0.1.2: lỗi submit trước đây chỉ còn 200 ký tự (fetchJson cắt body) nên
// extra_info/node_errors bị mất, không biết node nào sai — và lỗi 400 tối
// 30/11 ghi node 18/33 nhưng server từng gán nhầm node, nên chưa chắc đó
// là nguyên nhân thật (còn tùy cỡ ảnh Hung dùng). Giờ: log đủ chi tiết
// từng node ra console (PowerShell) dạng đọc được, ghi TOÀN BỘ body lỗi
// (gồm node_errors) vào file log, và ném lại lỗi NGẮN cho toast trong app
// (không nhét cả JSON lỗi vào toast).
function toShortPromptError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err)
  try {
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'))) as {
      error?: {
        type?: string
        message?: string
        details?: string
        extra_info?: {
          node_errors?: NodeErrors
        }
      }
      // node_errors nằm ở TOP-LEVEL của response 400 (server.py trả
      // {"error": ..., "node_errors": ...}); error.extra_info LUÔN {} khi
      // validation fail (execution.py validate_prompt) nên đọc extra_info
      // sẽ mất hết chi tiết node/input sai — đúng lỗi đã gặp: log chỉ còn
      // extra_info:{} dù server đã gửi đủ node_errors. Fallback extra_info
      // giữ lại cho server cũ.
      node_errors?: NodeErrors
    }
    const e = parsed.error
    if (!e) {
      log('error', tr('Submit lỗi'), raw.slice(0, 4000))
      return err instanceof Error ? err : new Error(raw)
    }
    const nodeErrors = parsed.node_errors ?? e.extra_info?.node_errors
    if (nodeErrors && Object.keys(nodeErrors).length > 0) {
      const lines: string[] = []
      for (const [id, ne] of Object.entries(nodeErrors)) {
        for (const sub of ne.errors ?? []) {
          const parts = [`node ${id}`, sub.message ?? sub.details ?? '']
          const xi = sub.extra_info
          if (xi?.input_name) parts.push(`input ${xi.input_name}`)
          if (xi && 'received_value' in xi)
            parts.push(tf('nhận: {0}', JSON.stringify(xi.received_value)))
          lines.push('  ' + parts.filter(Boolean).join(' — '))
        }
      }
      if (lines.length > 0) {
        console.error(
          tf('ComfyUI từ chối prompt ({0}): {1}', e.type ?? 'validation', lines.join('\n'))
        )
        log('error', tr('Submit lỗi — ComfyUI từ chối prompt'), parsed)
        return new Error(tf('ComfyUI từ chối prompt: {0}', lines[0].trim()))
      }
    }
    if (e.details || e.message) {
      console.error(
        tf('ComfyUI từ chối prompt ({0}): {1} {2}', e.type ?? '', e.message ?? '', e.details ?? '').trim()
      )
      log('error', tr('Submit lỗi — ComfyUI từ chối prompt'), parsed)
      return new Error(tf('ComfyUI từ chối prompt: {0}', e.message ?? e.details))
    }
  } catch {
    // Không parse được JSON lỗi — giữ nguyên lỗi gốc, vẫn ghi file log.
    log('error', tr('Submit lỗi'), raw.slice(0, 4000))
  }
  return err instanceof Error ? err : new Error(raw)
}
