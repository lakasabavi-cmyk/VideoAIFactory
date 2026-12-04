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
import { deflateSync } from 'node:zlib'

import { log } from './logger'
import {
  expandGraphToApi,
  widgetInputName,
  type ApiPrompt,
  type ExpandedNodeInfo,
  type RawGraph,
  type RawNode,
} from './graphExpand'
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
  // status_str 'success' | 'error'. messages là danh sách cặp
  // [loại sự kiện, dữ liệu] — vd ["execution_error", { exception_message,
  // exception_type, node_id, node_type, traceback }]. KHÔNG phải string[]:
  // join trực tiếp sẽ ra "[object Object]" (lỗi Hung gặp ở S3).
  status?: {
    status_str: 'success' | 'error'
    completed: boolean
    messages: Array<[string, Record<string, unknown>] | string>
  }
}

/**
 * Định dạng lỗi thực thi ComfyUI từ status.messages thành câu đọc được.
 * Chỉ lấy sự kiện execution_error (execution_start/execution_cached là
 * tiến trình, không đưa vào text lỗi). Thiếu trường exception thì rơi
 * về JSON.stringify dữ liệu — không bao giờ "[object Object]".
 */
export function formatComfyExecutionError(
  messages: Array<[string, Record<string, unknown>] | string> | undefined,
  expectedPromptId?: string
): string {
  const list = messages ?? []
  for (const item of list) {
    if (!Array.isArray(item)) continue
    const data = (item[1] ?? {}) as Record<string, unknown>
    // Phòng thủ: sự kiện của prompt khác không được gán cho prompt này.
    if (
      expectedPromptId &&
      typeof data.prompt_id === 'string' &&
      data.prompt_id !== expectedPromptId
    ) {
      log('warn', `Bỏ qua sự kiện ComfyUI của prompt khác: ${item[0]} prompt_id=${data.prompt_id} (đang chờ ${expectedPromptId})`)
      continue
    }
    if (item[0] === 'execution_interrupted') {
      return tr('ComfyUI đã ngắt prompt đang chạy (interrupt) — chạy lại shot này')
    }
    if (item[0] !== 'execution_error') continue
    const excMsg = typeof data.exception_message === 'string' ? data.exception_message.trim() : ''
    const excType = typeof data.exception_type === 'string' ? data.exception_type.trim() : ''
    const nodeType = typeof data.node_type === 'string' ? data.node_type : ''
    const nodeId = data.node_id !== undefined && data.node_id !== null ? String(data.node_id) : ''
    if (excMsg || excType) {
      const where = nodeType
        ? tf(' ở node {0}{1}', nodeType, nodeId ? tf(' (id {0})', nodeId) : '')
        : ''
      const what = excType && excMsg ? `${excType}: ${excMsg}` : excMsg || excType
      return tf('ComfyUI lỗi{0}: {1}', where, what)
    }
    return tf('ComfyUI báo lỗi khi chạy prompt: {0}', JSON.stringify(data).slice(0, 500))
  }
  const raw = JSON.stringify(list)
  return tf(
    'ComfyUI báo lỗi khi chạy prompt: {0}',
    raw && raw !== '[]' ? raw.slice(0, 500) : tr('không có chi tiết lỗi')
  )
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

/** Câu báo thân thiện khi ComfyUI không kết nối được (chi tiết kỹ thuật chỉ vào nhật ký). */
export const COMFY_OFFLINE_MESSAGE = 'ComfyUI chưa chạy — mở ComfyUI rồi thử lại'

/** Lỗi mất kết nối tới ComfyUI (ECONNREFUSED/fetch failed/timeout...). */
export class ComfyOfflineError extends Error {
  readonly detail: string
  constructor(detail: string) {
    super(tr(COMFY_OFFLINE_MESSAGE))
    this.name = 'ComfyOfflineError'
    this.detail = detail
  }
}

const OFFLINE_MARKERS = /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|network|socket|AbortError|aborted/i

/** Nhận diện lỗi mất kết nối ComfyUI từ mọi hình dạng lỗi fetch ném ra (kể cả cause lồng nhau của undici). */
export function isComfyOfflineError(e: unknown): boolean {
  if (e instanceof ComfyOfflineError) return true
  let cur: unknown = e
  for (let depth = 0; depth < 4 && cur; depth++) {
    const msg = cur instanceof Error ? `${cur.name} ${cur.message}` : String(cur)
    if (OFFLINE_MARKERS.test(msg)) return true
    const code = (cur as { code?: unknown })?.code
    if (typeof code === 'string' && OFFLINE_MARKERS.test(code)) return true
    cur = (cur as { cause?: unknown })?.cause
  }
  return false
}

function offlineDetail(e: unknown): string {
  let cur: unknown = e
  let detail = e instanceof Error ? e.message : String(e)
  for (let depth = 0; depth < 4 && cur; depth++) {
    const code = (cur as { code?: unknown })?.code
    if (typeof code === 'string' && code) detail = `${detail} (${code})`
    cur = (cur as { cause?: unknown })?.cause
  }
  return detail
}

async function fetchJson(
  url: string,
  init?: RequestInit
): Promise<unknown> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal }).catch((e: unknown) => {
      // Mất kết nối (ComfyUI chưa chạy): chi tiết kỹ thuật vào nhật ký,
      // người dùng chỉ thấy câu thân thiện.
      if (isComfyOfflineError(e)) {
        log('warn', `ComfyUI không kết nối được: ${offlineDetail(e)} — ${url}`)
        throw new ComfyOfflineError(offlineDetail(e))
      }
      throw e
    })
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

export async function getObjectInfo(
  comfyUrl: string,
  forceRefresh = false
): Promise<ObjectInfo> {
  const now = Date.now()
  if (!forceRefresh && objectInfoCache && now - objectInfoCache.at < 60_000) {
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
  const idat = deflateSync(raw)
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
  overwrite = true,
  subfolder = ''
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
  if (subfolder) form.append('subfolder', subfolder)
  let lastErr: Error | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${base(comfyUrl)}/upload/image`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(60_000),
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(tf('Upload ảnh thất bại: HTTP {0} {1}', res.status, text.slice(0, 200)))
      }
      return (await res.json()) as { name: string; subfolder: string; type: string }
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e))
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
    }
  }
  if (lastErr && isComfyOfflineError(lastErr)) {
    log('warn', `ComfyUI không kết nối được khi upload ảnh: ${offlineDetail(lastErr)}`)
    throw new ComfyOfflineError(offlineDetail(lastErr))
  }
  throw lastErr ?? new Error(tr('Upload ảnh thất bại'))
}

/** Tải file output từ ComfyUI qua /view (có retry giới hạn). */
export async function downloadFile(
  comfyUrl: string,
  file: HistoryOutputFile
): Promise<Buffer> {
  const url = viewUrl(comfyUrl, file)
  let lastErr: Error | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status} khi tải ${file.filename}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e))
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
    }
  }
  if (lastErr && isComfyOfflineError(lastErr)) {
    log('warn', `ComfyUI không kết nối được khi tải file: ${offlineDetail(lastErr)}`)
    throw new ComfyOfflineError(offlineDetail(lastErr))
  }
  throw lastErr ?? new Error(tr('Tải file từ ComfyUI thất bại'))
}

/** Gom mọi file output của một node từ history (images/videos/gifs/files). */
export function collectOutputFiles(
  entry: HistoryEntry,
  execId: string
): HistoryOutputFile[] {
  const out = (entry.outputs ?? {})[execId] as
    | Record<string, unknown>
    | undefined
  if (!out) return []
  const files: HistoryOutputFile[] = []
  for (const key of ['images', 'videos', 'gifs', 'files']) {
    const arr = out[key]
    if (!Array.isArray(arr)) continue
    for (const f of arr as HistoryOutputFile[]) {
      if (f && typeof f.filename === 'string') files.push(f)
    }
  }
  return files
}

export class PromptCancelledError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PromptCancelledError'
  }
}

export interface WaitOptions {
  timeoutMs?: number
  pollMs?: number
  /** Gọi mỗi vòng poll; trả 'cancel' để hủy chờ (runner tự interrupt). */
  onPoll?: () => Promise<'continue' | 'cancel'> | 'continue' | 'cancel'
  sleep?: (ms: number) => Promise<void>
}

/**
 * Chờ prompt xong: poll /history/{id}; prompt biến mất khỏi queue mà
 * không có history = bị hủy/lỗi. Timeout mặc định 60 phút cho video dài.
 */
export async function waitForPrompt(
  comfyUrl: string,
  promptId: string,
  opts?: WaitOptions
): Promise<HistoryEntry> {
  const timeoutMs = opts?.timeoutMs ?? 60 * 60 * 1000
  const pollMs = opts?.pollMs ?? 2000
  const sleep = opts?.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const started = Date.now()
  let missingFromQueueSince: number | null = null
  for (;;) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(tf('ComfyUI chạy quá lâu (>{0} phút) — đã bỏ chờ prompt {1}', Math.round(timeoutMs / 60000), promptId))
    }
    if (opts?.onPoll) {
      const verdict = await opts.onPoll()
      if (verdict === 'cancel') throw new PromptCancelledError(tr('Đã hủy chờ prompt'))
    }
    const entry = await getHistoryOne(comfyUrl, promptId)
    if (entry) {
      if (entry.status?.status_str === 'error') {
        // Ghi nguyên văn payload vào nhật ký để chẩn đoán; text hiển thị
        // chỉ lấy execution_error đã định dạng.
        log('error', `ComfyUI execution_error (prompt ${promptId}): ${JSON.stringify(entry.status.messages ?? [])}`)
        throw new Error(formatComfyExecutionError(entry.status.messages, promptId))
      }
      return entry
    }
    // Chưa có history: kiểm tra prompt còn trong queue không.
    try {
      const q = await getQueue(comfyUrl)
      const alive =
        q.running.some((e) => e.prompt_id === promptId) ||
        q.pending.some((e) => e.prompt_id === promptId)
      if (!alive) {
        if (missingFromQueueSince === null) missingFromQueueSince = Date.now()
        else if (Date.now() - missingFromQueueSince > 15_000) {
          throw new Error(tr('Prompt biến mất khỏi hàng đợi ComfyUI mà không có kết quả — có thể đã bị hủy hoặc ComfyUI khởi động lại'))
        }
      } else {
        missingFromQueueSince = null
      }
    } catch (e) {
      if (e instanceof Error && e.message.includes('biến mất')) throw e
      // Lỗi mạng tạm thời khi đọc queue: tiếp tục chờ.
    }
    await sleep(pollMs)
  }
}

// ---------------------------------------------------------------------------
// Graph (UI save format) -> API format: dùng engine graphExpand (bung
// subgraph, bypass pass-through theo type, loại muted/unlinked). Phần
// dưới giữ API cũ (graphToApi/detectOverrides) cho workflow phẳng như
// H3 Image, chạy trên engine mới.
// ---------------------------------------------------------------------------

export type GraphNode = RawNode
export type GraphWorkflow = RawGraph
export type { ApiPrompt }

export interface Conversion {
  api: ApiPrompt
  nodes: Map<string, ExpandedNodeInfo>
  widgetMap: Map<string, Record<number, string>>
  excludedExecIds: string[]
}

export function graphToApi(
  graph: GraphWorkflow,
  objectInfo: ObjectInfo,
  opts?: {
    includeNodeIds?: Set<number>
    excludeNodeIds?: Set<number>
    overrides?: Map<string, Record<string, unknown>>
    modeOverrides?: Map<string, number>
  }
): Conversion {
  const modeOverrides = new Map(opts?.modeOverrides ?? [])
  for (const id of opts?.includeNodeIds ?? []) modeOverrides.set(String(id), 0)
  for (const id of opts?.excludeNodeIds ?? []) modeOverrides.set(String(id), 2)
  const r = expandGraphToApi(graph, objectInfo, {
    overrides: opts?.overrides,
    modeOverrides,
  })
  return {
    api: r.api,
    nodes: r.nodes,
    widgetMap: r.widgetMap,
    excludedExecIds: r.excludedExecIds,
  }
}

export type PictureSlotRef = {
  slot: number
  execId: string
  input: string
}

export type DetectedOverrides = {
  prompt?: { execId: string; input: string }
  seed?: { execId: string; input: string; controlInput?: string }
  picture1?: { execId: string; input: string }
  pictures?: PictureSlotRef[]
  aspect?: { execId: string; input: string; options?: string[]; current?: string }
  size?: {
    execId: string
    input: string
    fullMp: number
    draftMp: number
    draftExecId?: string
    draftInput?: string
    fullExecId?: string
    fullInput?: string
  }
  saveImage?: { execId: string; input: string }
  lora?: { execId: string; nameInput: string; strengthInput: string }
}

function comboOptions(spec: unknown): string[] | undefined {
  if (!Array.isArray(spec)) return undefined
  if (Array.isArray(spec[0])) return spec[0] as string[]
  if (
    spec[0] === 'COMBO' &&
    spec[1] &&
    typeof spec[1] === 'object' &&
    Array.isArray((spec[1] as { options?: unknown }).options)
  ) {
    return (spec[1] as { options: string[] }).options
  }
  if (spec.every((v) => typeof v === 'string')) return spec as string[]
  return undefined
}

/** Nhận diện node ghi đè của workflow ảnh theo loại + tiêu đề (không dựa số thứ tự). */
export function detectOverrides(
  graph: GraphWorkflow,
  conversion: Conversion,
  objectInfo: ObjectInfo
): DetectedOverrides {
  const out: DetectedOverrides = {}
  const rootNodes = graph.nodes ?? []
  const widgetInput = (execId: string, index: number): string | undefined => {
    const fromMap = conversion.widgetMap.get(execId)?.[index]
    if (fromMap) return fromMap
    // Node bị bypass ở lượt convert đầu không có trong widgetMap — suy tên input từ spec
    const node = rootNodes.find((n) => String(n.id) === execId)
    return node ? widgetInputName(objectInfo, node.type, index) : undefined
  }
  const byId = (id: number) => rootNodes.find((n) => n.id === id)

  const promptNode =
    rootNodes.find(
      (n) => n.type === 'PrimitiveStringMultiline' && (n.title ?? '').toUpperCase() === 'PROMPT'
    ) ??
    rootNodes.find(
      (n) =>
        n.type === 'PrimitiveStringMultiline' &&
        (n.title ?? '').toUpperCase().includes('PROMPT')
    ) ??
    rootNodes.find((n) => n.type === 'PrimitiveStringMultiline')
  if (promptNode) {
    const input = widgetInput(String(promptNode.id), 0)
    if (input) out.prompt = { execId: String(promptNode.id), input }
  }

  const seedNode =
    rootNodes.find((n) => n.type === 'RandomNoise') ??
    rootNodes.find((n) => n.type === 'SeedNode')
  if (seedNode) {
    const input = widgetInput(String(seedNode.id), 0)
    if (input) {
      out.seed = { execId: String(seedNode.id), input }
      const control = widgetInput(String(seedNode.id), 1)
      if (control) out.seed.controlInput = control
    }
  }

  const picSlots: PictureSlotRef[] = []
  for (const n of rootNodes) {
    if (n.type !== 'LoadImage') continue
    const m = (n.title ?? '').match(/Picture\s*(\d+)/i)
    if (!m) continue
    const input = widgetInput(String(n.id), 0)
    if (input) picSlots.push({ slot: Number(m[1]), execId: String(n.id), input })
  }
  if (picSlots.length === 0) {
    const first = rootNodes.find((n) => n.type === 'LoadImage')
    if (first) {
      const input = widgetInput(String(first.id), 0)
      if (input) picSlots.push({ slot: 1, execId: String(first.id), input })
    }
  }
  picSlots.sort((a, b) => a.slot - b.slot)
  if (picSlots.length > 0) {
    out.pictures = picSlots
    const p1 = picSlots.find((p) => p.slot === 1) ?? picSlots[0]
    out.picture1 = { execId: p1.execId, input: p1.input }
  }

  const aspectNode = rootNodes.find((n) => n.type === 'ResolutionSelector')
  if (aspectNode) {
    const names = Object.values(conversion.widgetMap.get(String(aspectNode.id)) ?? {})
    const input = names.includes('aspect_ratio') ? 'aspect_ratio' : widgetInput(String(aspectNode.id), 0)
    if (input) {
      const spec = objectInfo['ResolutionSelector']?.input
      const required = spec?.required as Record<string, unknown> | undefined
      const options = comboOptions(required?.['aspect_ratio'])
      const curRaw = conversion.api[String(aspectNode.id)]?.inputs?.[input]
      out.aspect = {
        execId: String(aspectNode.id),
        input,
        options,
        current: typeof curRaw === 'string' ? curRaw : undefined,
      }
    }
  }

  const sizeNode = rootNodes.find(
    (n) => n.type === 'PrimitiveBoolean' && (n.title ?? '').toUpperCase().includes('16 MP')
  )
  if (sizeNode) {
    const input = widgetInput(String(sizeNode.id), 0)
    const draftNode = rootNodes.find(
      (n) => n.type === 'PrimitiveFloat' && (n.title ?? '').toUpperCase().includes('DRAFT MEGAPIXELS')
    )
    const fullNode = rootNodes.find(
      (n) => n.type === 'PrimitiveFloat' && (n.title ?? '').toUpperCase().includes('FULL MEGAPIXELS')
    )
    const draftMp = Number(draftNode?.widgets_values?.[0])
    const fullMp = Number(fullNode?.widgets_values?.[0])
    if (input && Number.isFinite(draftMp) && Number.isFinite(fullMp)) {
      out.size = {
        execId: String(sizeNode.id),
        input,
        fullMp,
        draftMp,
        draftExecId: draftNode ? String(draftNode.id) : undefined,
        draftInput: draftNode ? widgetInput(String(draftNode.id), 0) : undefined,
        fullExecId: fullNode ? String(fullNode.id) : undefined,
        fullInput: fullNode ? widgetInput(String(fullNode.id), 0) : undefined,
      }
    }
  }

  const saveImageNode = rootNodes.find((n) => n.type === 'SaveImage')
  if (saveImageNode) {
    const input = widgetInput(String(saveImageNode.id), 0)
    if (input) out.saveImage = { execId: String(saveImageNode.id), input }
  }

  const loraNode =
    rootNodes.find(
      (n) => n.type === 'LoraLoaderModelOnly' && (n.title ?? '').toUpperCase().includes('REALISM')
    ) ?? rootNodes.find((n) => n.type === 'LoraLoaderModelOnly')
  if (loraNode) {
    const names = Object.values(conversion.widgetMap.get(String(loraNode.id)) ?? {})
    const nameInput = names.includes('lora_name') ? 'lora_name' : widgetInput(String(loraNode.id), 0)
    const strengthInput = names.includes('strength_model') ? 'strength_model' : widgetInput(String(loraNode.id), 1)
    if (nameInput && strengthInput) out.lora = { execId: String(loraNode.id), nameInput, strengthInput }
  }

  void byId
  return out
}

export function loraOptionsFromObjectInfo(objectInfo: ObjectInfo): string[] {
  const spec = objectInfo['LoraLoaderModelOnly']?.input
  const required = spec?.required as Record<string, unknown> | undefined
  return comboOptions(required?.['lora_name']) ?? []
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
