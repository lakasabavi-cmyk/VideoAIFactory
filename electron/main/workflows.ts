// Chuẩn bị graph workflow cho từng job: đọc file workflow đóng gói,
// gán prompt/frame/RefMod/seed/độ dài theo shot. Nhận diện node theo
// loại + tiêu đề + đường nối thật, không dựa số thứ tự node.
import fs from 'node:fs'
import { DEFAULT_DATASET_PROMPTS } from '../../src/lib/pipeline/agentPrompts'
import { genFramesFor } from '../../src/lib/pipeline/estimate'
import { CLEAN_IDENTITY_GUARD, ensureCleanIdentityGuard } from '../../src/lib/pipeline/frontPrompt'
import type {
  AspectRatio,
  CharacterBrief,
  ProjectParams,
  ScriptDoc,
  Shot,
  SubjectType,
} from '../../src/lib/pipeline/types'
import {
  graphToApi,
  detectOverrides,
  type ApiPrompt,
  type Conversion,
  type GraphWorkflow,
  type ObjectInfo,
} from './comfy'
import type { RawGraph, RawNode, SubgraphDef } from './graphExpand'

export function loadWorkflowJson(file: string): RawGraph {
  const raw = fs.readFileSync(file, 'utf8')
  return JSON.parse(raw) as RawGraph
}

export function cloneGraph(g: RawGraph): RawGraph {
  return JSON.parse(JSON.stringify(g)) as RawGraph
}

function rootNode(graph: RawGraph, type: string, titleIncludes?: string): RawNode | undefined {
  return (graph.nodes ?? []).find(
    (n) => n.type === type && (!titleIncludes || (n.title ?? '').includes(titleIncludes))
  )
}

function subgraphInstance(graph: RawGraph): { instance: RawNode; def: SubgraphDef } | null {
  const defs = graph.definitions?.subgraphs ?? []
  for (const def of defs) {
    const instance = (graph.nodes ?? []).find((n) => n.type === def.id)
    if (instance) return { instance, def }
  }
  return null
}

function innerNodes(def: SubgraphDef, type: string): RawNode[] {
  return def.nodes.filter((n) => n.type === type)
}

/** Thêm link vào graph gốc (tuple form), cập nhật input/output hai đầu. */
export function addRootLink(
  graph: RawGraph,
  originId: number,
  originSlot: number,
  targetId: number,
  targetInputName: string,
  type: string
): void {
  const links = graph.links as [number, number, number, number, number, string][]
  const maxId = links.reduce((a, l) => Math.max(a, l[0]), 0)
  const target = (graph.nodes ?? []).find((n) => n.id === targetId)
  if (!target) throw new Error(`Không thấy node đích ${targetId} khi nối link`)
  const targetSlot = (target.inputs ?? []).findIndex((i) => i.name === targetInputName)
  if (targetSlot < 0) throw new Error(`Node ${targetId} không có input ${targetInputName}`)
  const id = maxId + 1
  links.push([id, originId, originSlot, targetId, targetSlot, type])
  target.inputs![targetSlot].link = id
  const origin = (graph.nodes ?? []).find((n) => n.id === originId)
  const out = origin?.outputs?.[originSlot]
  if (out) out.links = [...(out.links ?? []), id]
}

const ASPECT_FALLBACK: Record<AspectRatio, string> = {
  '9:16': '9:16 (Portrait Widescreen)',
  '16:9': '16:9 (Landscape Widescreen)',
  '1:1': '1:1 (Square)',
  '4:5': '4:5 (Portrait)',
  '3:4': '3:4 (Portrait Standard)',
}

export function aspectOptionFor(
  objectInfo: ObjectInfo,
  ratio: AspectRatio
): string {
  const spec = objectInfo['ResolutionSelector']?.input?.required as
    | Record<string, unknown>
    | undefined
  const raw = spec?.['aspect_ratio']
  let options: string[] | undefined
  if (Array.isArray(raw)) {
    if (Array.isArray(raw[0])) options = raw[0] as string[]
    else if (raw[0] === 'COMBO' && raw[1] && typeof raw[1] === 'object') {
      const o = (raw[1] as { options?: unknown }).options
      if (Array.isArray(o)) options = o as string[]
    }
  }
  if (options && options.length > 0) {
    const found = options.find((o) => o.startsWith(ratio))
    if (found) return found
    throw new Error(`Workflow không có tỉ lệ ${ratio} — các tỉ lệ có sẵn: ${options.join(', ')}`)
  }
  return ASPECT_FALLBACK[ratio]
}

// ---------------------------------------------------------------------------
// Workflow video 10Eros
// ---------------------------------------------------------------------------

export interface VideoShotJob {
  promptH3: string
  /** Tên file first frame đã upload. Bỏ trống khi textToVideo. */
  firstFrameName?: string
  /**
   * Sinh video từ chữ thuần (tab Test động tác): gỡ first_frame khỏi
   * node I2V, nhận diện chỉ từ RefMod. FaceFix dùng facefixFrameName
   * (ảnh chính diện nhân vật); không có ảnh đó thì stage 2 tự tắt.
   */
  textToVideo?: boolean
  /** Ảnh nhận diện cho chuỗi FaceFix khi không có first frame. */
  facefixFrameName?: string
  /** Megapixels cho ResolutionSelector (tab Test động tác chọn độ phân giải). */
  megapixels?: number
  lastFrameName?: string
  /** Bỏ trống khi video không dùng LoRA RefMod (Step 4 bypass). */
  refmodFile?: string
  framesUsed: number
  seed: number
  aspectRatio: AspectRatio
  filenamePrefix: string
  stage2Upscale: boolean
  voiceSampleName?: string
  testClip?: boolean
}

export interface PreparedVideo {
  conversion: Conversion
  faceFixedExecId?: string
  originalExecId?: string
  genFrames: number
}

const STAGE2_TYPES = new Set([
  'MMH3UltimateUpscale',
  'MMH3LatentUpscaleWithModelParams',
  'CreateVideo',
  'VAEDecode',
  'VAEDecodeAudio',
  'MiniMaxH3ImageToVideo',
])

/** Vị trí widget của một input trong widgets_values, theo thứ tự spec. */
function widgetIndexFor(objectInfo: ObjectInfo, classType: string, inputName: string): number {
  const spec = objectInfo[classType]?.input
  const all = { ...(spec?.required ?? {}), ...(spec?.optional ?? {}) } as Record<string, unknown>
  let idx = -1
  for (const [name, s] of Object.entries(all)) {
    const type = Array.isArray(s) ? (Array.isArray(s[0]) ? 'COMBO' : String(s[0])) : String(s)
    if (['STRING', 'INT', 'FLOAT', 'BOOLEAN', 'COMBO'].includes(type)) {
      idx++
      if (name === inputName) return idx
    }
  }
  return -1
}

export function prepareVideoGraph(
  baseGraph: RawGraph,
  objectInfo: ObjectInfo,
  job: VideoShotJob
): PreparedVideo {
  const graph = cloneGraph(baseGraph)
  const genFrames = genFramesFor(job.framesUsed)
  const sg = subgraphInstance(graph)
  if (!sg) throw new Error('Workflow video không có subgraph I2V — kiểm tra lại file workflow')
  const { instance, def } = sg
  const instId = instance.id

  // Stage 2 (upscale): file lưu đang bypass cả chuỗi stage 2, mà đầu ra
  // VIDEO của subgraph (nuôi chuỗi FaceFix) chỉ sống khi stage 2 bật.
  // Bật stage 2 = đúng thao tác người dùng làm trong UI để chạy FaceFix.
  const useStage2 = job.stage2Upscale && !job.testClip && (!job.textToVideo || !!job.facefixFrameName)
  if (useStage2) {
    for (const n of def.nodes) {
      if (n.mode === 4 && STAGE2_TYPES.has(n.type)) n.mode = 0
    }
  } else {
    // Không stage 2: mute SaveVideo FACE-FIXED để chuỗi chết của nó bị cắt.
    const ff = rootNode(graph, 'SaveVideo', 'FACE-FIXED')
    if (ff) ff.mode = 2
  }

  // Giọng mẫu: bật chuỗi AudioSync + LoadAudio trong subgraph.
  if (job.voiceSampleName) {
    for (const n of innerNodes(def, 'PixaromaH3AudioSync')) n.mode = 0
    for (const n of innerNodes(def, 'LoadAudio')) {
      n.mode = 0
      n.widgets_values = [job.voiceSampleName, '']
    }
  }

  // RefMod slot 1: widget mod_1 của MiniMaxH3RefModsLoader (vị trí theo
  // spec thật — v2 có show_info đứng trước mod_1). Không dùng RefMod thì
  // đặt "(none)" để loader không nạp LoRA nào.
  for (const loader of innerNodes(def, 'MiniMaxH3RefModsLoader')) {
    const w = [...(loader.widgets_values ?? [])]
    const modIdx = widgetIndexFor(objectInfo, 'MiniMaxH3RefModsLoader', 'mod_1')
    if (modIdx >= 0) w[modIdx] = job.refmodFile ?? '(none)'
    const infoIdx = widgetIndexFor(objectInfo, 'MiniMaxH3RefModsLoader', 'show_info')
    if (infoIdx >= 0 && job.refmodFile) w[infoIdx] = job.refmodFile
    loader.widgets_values = w
  }

  // First frame: LoadImage "First frame" -> subgraph first_frame + FaceFix identity.
  // textToVideo: mute node first frame, không nối first_frame (sinh từ chữ thuần).
  const firstImg = rootNode(graph, 'LoadImage', 'First frame')
  if (!job.textToVideo) {
    if (!firstImg) throw new Error('Workflow video thiếu node LoadImage First frame')
    firstImg.widgets_values = [job.firstFrameName ?? '', 'image']
    firstImg.mode = 0
    addRootLink(graph, firstImg.id, 0, instId, 'first_frame', 'IMAGE')
  } else if (firstImg) {
    firstImg.mode = 2
  }
  // Facefix frame: ảnh nhận diện cho chuỗi FaceFix = first frame của shot,
  // hoặc ảnh chính diện nhân vật khi chạy text-to-video.
  const facefixImg = rootNode(graph, 'LoadImage', 'Facefix frame')
  if (facefixImg) {
    const facefixName = job.facefixFrameName ?? (job.textToVideo ? undefined : job.firstFrameName)
    if (facefixName) {
      facefixImg.widgets_values = [facefixName, 'image']
      facefixImg.mode = 0
    } else {
      facefixImg.mode = 2
    }
  }

  // Last frame: chỉ nối khi shot khóa last frame (FL2VA_LOCK); không khóa
  // thì để trống — node LoadImage không link sẽ tự bị loại khỏi payload.
  if (job.lastFrameName) {
    const lastImg = rootNode(graph, 'LoadImage', 'Last frame')
    if (!lastImg) throw new Error('Workflow video thiếu node LoadImage Last frame')
    lastImg.widgets_values = [job.lastFrameName, 'image']
    lastImg.mode = 0
    addRootLink(graph, lastImg.id, 0, instId, 'last_frame', 'IMAGE')
  }

  // Seed: SeedNode ở gốc, cố định để chạy lại đúng take.
  const seedNode = rootNode(graph, 'SeedNode')
  if (seedNode) seedNode.widgets_values = [job.seed, 'fixed']

  // Tỉ lệ khung: hai ResolutionSelector (step1 + step2).
  const aspect = aspectOptionFor(objectInfo, job.aspectRatio)
  for (const n of graph.nodes ?? []) {
    if (n.type !== 'ResolutionSelector') continue
    const w = [...(n.widgets_values ?? [])]
    w[0] = aspect
    if (job.megapixels) {
      const mpIdx = widgetIndexFor(objectInfo, 'ResolutionSelector', 'megapixels')
      if (mpIdx >= 0) w[mpIdx] = job.megapixels
    }
    n.widgets_values = w
  }

  // Prefix lưu video theo shot/take.
  const faceFixed = rootNode(graph, 'SaveVideo', 'FACE-FIXED')
  if (faceFixed) faceFixed.widgets_values = [`${job.filenamePrefix}_facefixed`, 'auto', 'auto', 'auto']
  const original = rootNode(graph, 'SaveVideo', 'ORIGINAL')
  if (original) original.widgets_values = [`${job.filenamePrefix}_original`, 'auto', 'auto', 'auto']

  // Overrides sau chuyển đổi: prompt hai tầng + conditioning FaceFix + độ dài.
  const overrides = new Map<string, Record<string, unknown>>()
  const promptInputName = (node: RawNode) =>
    (node.inputs ?? []).find((i) => i.widget?.name === 'prompt' || i.name === 'prompt')?.name ?? 'prompt'
  for (const n of innerNodes(def, 'MiniMaxH3ImageToVideo')) {
    overrides.set(`${instId}:${n.id}`, { [promptInputName(n)]: job.promptH3 })
  }
  const refToVideo = rootNode(graph, 'MiniMaxH3ReferenceToVideo')
  if (refToVideo) {
    overrides.set(String(refToVideo.id), { [promptInputName(refToVideo)]: job.promptH3 })
  }
  // Độ dài: PrimitiveFloat (duration) trong subgraph nhận giây = genFrames/24;
  // ComfyMathExpression tự nâng lên mức 17n+5.
  const durationNode =
    innerNodes(def, 'PrimitiveFloat').find((n) => (n.title ?? '').toLowerCase().includes('duration')) ??
    innerNodes(def, 'PrimitiveFloat')[0]
  if (durationNode) {
    overrides.set(`${instId}:${durationNode.id}`, { value: genFrames / 24 })
  }

  const conversion = graphToApi(graph, objectInfo, { overrides })
  return {
    conversion,
    faceFixedExecId: faceFixed && useStage2 ? String(faceFixed.id) : undefined,
    originalExecId: original ? String(original.id) : undefined,
    genFrames,
  }
}

/**
 * Chuẩn bị job video từ workflow dạng API prompt (file export API của
 * ComfyUI, vd 10eros_audio_refmod_goc_facefix_v2): vá trực tiếp các node
 * theo loại + tiêu đề, giữ nguyên thông số người dùng đã chỉnh trong file.
 */
/** Giá trị combo mod_1 đúng định dạng server đang liệt kê (có/không .safetensors). */
function resolveLoaderValue(objectInfo: ObjectInfo, file: string): string {
  const spec = objectInfo['MiniMaxH3RefModsLoader']?.input
  const all = { ...(spec?.required ?? {}), ...(spec?.optional ?? {}) } as Record<string, unknown>
  const mod1 = all['mod_1']
  const options: string[] = Array.isArray(mod1)
    ? Array.isArray(mod1[0])
      ? (mod1[0] as string[])
      : mod1[0] === 'COMBO' && mod1[1] && typeof mod1[1] === 'object'
        ? (((mod1[1] as { options?: string[] }).options ?? []) as string[])
        : []
    : []
  if (options.includes(file)) return file
  const bare = file.replace(/\.safetensors$/i, '')
  if (options.includes(bare)) return bare
  return file
}

export function prepareVideoApi(
  template: ApiPrompt,
  objectInfo: ObjectInfo,
  job: VideoShotJob,
): PreparedVideo {
  const api: ApiPrompt = JSON.parse(JSON.stringify(template)) as ApiPrompt
  const genFrames = genFramesFor(job.framesUsed)
  const useStage2 = job.stage2Upscale && !job.testClip && (!job.textToVideo || !!job.facefixFrameName)
  const entries = Object.entries(api)
  const byType = (type: string) => entries.filter(([, n]) => n.class_type === type)
  const titleOf = (n: ApiPrompt[string]) => (n._meta?.title ?? '').toLowerCase()

  if (job.voiceSampleName) {
    const audioNodes = entries.filter(([, n]) => /loadaudio|audiosync/i.test(n.class_type))
    if (audioNodes.length === 0) {
      throw new Error('Workflow video dạng API không có chuỗi giọng mẫu (LoadAudio/AudioSync) — dự án thoại cần workflow bản UI có chuỗi này')
    }
    for (const [, n] of audioNodes) {
      if (/loadaudio/i.test(n.class_type)) n.inputs.audio = job.voiceSampleName
    }
  }

  for (const [, n] of byType('MiniMaxH3ImageToVideo')) n.inputs.prompt = job.promptH3
  for (const [, n] of byType('MiniMaxH3ReferenceToVideo')) n.inputs.prompt = job.promptH3
  for (const [, n] of byType('PrimitiveFloat')) {
    if (titleOf(n).includes('duration')) n.inputs.value = genFrames / 24
  }
  for (const [, n] of byType('SeedNode')) n.inputs.seed = job.seed
  for (const [, n] of byType('MiniMaxH3RefModsLoader')) {
    n.inputs.mod_1 = job.refmodFile ? resolveLoaderValue(objectInfo, job.refmodFile) : '(none)'
    if (job.refmodFile && 'show_info' in n.inputs) {
      n.inputs.show_info = job.refmodFile.endsWith('.safetensors') ? job.refmodFile : `${job.refmodFile}.safetensors`
    }
  }
  if (!job.refmodFile) {
    // Không có RefMod (vd toàn bộ shot POV): gỡ Loader + Apply, nối thẳng
    // conditioning từ node sinh video sang consumer của Apply.
    const applyIds = new Set(byType('MiniMaxH3RefModApply').map(([id]) => id))
    const loaderIds = new Set(byType('MiniMaxH3RefModsLoader').map(([id]) => id))
    for (const [, n] of entries) {
      for (const [k, v] of Object.entries(n.inputs)) {
        if (Array.isArray(v) && typeof v[0] === 'string' && applyIds.has(v[0])) {
          const applyNode = api[v[0]]
          const cond = applyNode?.inputs?.conditioning
          if (Array.isArray(cond)) n.inputs[k] = cond
          else delete n.inputs[k]
        }
      }
    }
    for (const id of [...applyIds, ...loaderIds]) delete api[id]
  }

  if (job.textToVideo) {
    // Sinh từ chữ thuần: gỡ first_frame khỏi node I2V (input tùy chọn),
    // node LoadImage first frame thành node chết và bị prune cắt đi.
    for (const [, n] of byType('MiniMaxH3ImageToVideo')) delete n.inputs.first_frame
  } else {
    const firstImg = entries.find(([, n]) => n.class_type === 'LoadImage' && titleOf(n).includes('first frame'))
    if (!firstImg) throw new Error('Workflow video thiếu node LoadImage First frame')
    firstImg[1].inputs.image = job.firstFrameName ?? ''
  }
  const facefixImg = entries.find(([, n]) => n.class_type === 'LoadImage' && titleOf(n).includes('facefix'))
  const facefixName = job.facefixFrameName ?? (job.textToVideo ? undefined : job.firstFrameName)
  if (facefixImg && facefixName) facefixImg[1].inputs.image = facefixName

  if (job.lastFrameName) {
    const i2v = byType('MiniMaxH3ImageToVideo')[0]
    if (!i2v) throw new Error('Workflow video thiếu node MiniMaxH3ImageToVideo cho last frame')
    const spec = objectInfo['MiniMaxH3ImageToVideo']?.input
    const hasLast = spec && ('last_frame' in (spec.required ?? {}) || 'last_frame' in (spec.optional ?? {}))
    if (!hasLast) throw new Error('Node MiniMaxH3ImageToVideo trên máy không có input last_frame — shot khóa last frame không chạy được với workflow này')
    api['last_frame_img'] = { class_type: 'LoadImage', inputs: { image: job.lastFrameName } }
    i2v[1].inputs.last_frame = ['last_frame_img', 0]
  }

  const aspect = aspectOptionFor(objectInfo, job.aspectRatio)
  for (const [, n] of byType('ResolutionSelector')) {
    n.inputs.aspect_ratio = aspect
    if (job.megapixels) n.inputs.megapixels = job.megapixels
  }

  let faceFixedExecId: string | undefined
  let originalExecId: string | undefined
  for (const [id, n] of byType('SaveVideo')) {
    if (titleOf(n).includes('face-fixed')) {
      if (useStage2) {
        n.inputs.filename_prefix = `${job.filenamePrefix}_facefixed`
        faceFixedExecId = id
      } else {
        delete api[id]
      }
    } else if (titleOf(n).includes('original')) {
      n.inputs.filename_prefix = `${job.filenamePrefix}_original`
      originalExecId = id
    }
  }

  pruneUnreachable(api, objectInfo)

  return {
    conversion: { api, nodes: new Map(), widgetMap: new Map(), excludedExecIds: [] },
    faceFixedExecId,
    originalExecId,
    genFrames,
  }
}

/**
 * Cắt node không tới được node đầu ra nào. ComfyUI kiểm tra input của MỌI
 * node trong prompt khi queue, kể cả node chết (vd Apply thừa không ai dùng
 * đầu ra, chuỗi stage 2 sau khi SaveVideo của nó bị gỡ) — một combo chết
 * trỏ file không tồn tại cũng đủ làm queue fail. Node đầu ra = spec
 * output_node hoặc class Save*; giữ mọi node nuôi chúng qua link.
 */
export function pruneUnreachable(api: ApiPrompt, objectInfo: ObjectInfo): void {
  const keep = new Set<string>()
  const visit = (id: string) => {
    if (keep.has(id) || !api[id]) return
    keep.add(id)
    for (const v of Object.values(api[id].inputs ?? {})) {
      if (Array.isArray(v) && typeof v[0] === 'string') visit(v[0])
    }
  }
  for (const [id, n] of Object.entries(api)) {
    const spec = objectInfo[n.class_type] as { output_node?: boolean } | undefined
    if (spec?.output_node || n.class_type.startsWith('Save')) visit(id)
  }
  if (keep.size === 0) return
  for (const id of Object.keys(api)) {
    if (!keep.has(id)) delete api[id]
  }
}

/** Workflow video có thể là bản UI (nodes/links) hoặc bản API prompt. */
export function isApiWorkflow(raw: unknown): raw is ApiPrompt {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  if ('nodes' in (raw as Record<string, unknown>)) return false
  return Object.values(raw as Record<string, unknown>).some(
    (v) => v && typeof v === 'object' && typeof (v as { class_type?: unknown }).class_type === 'string',
  )
}

// ---------------------------------------------------------------------------
// Workflow ảnh H3 (datasheet + keyframe)
// ---------------------------------------------------------------------------

export interface ImageJob {
  prompt: string
  aspectRatio: AspectRatio
  megapixels: number
  seed: number
  /** Tên file ảnh tham chiếu đã upload trên ComfyUI (Picture 1..n). */
  referenceFiles: string[]
  filenamePrefix: string
}

export interface PreparedImage {
  conversion: Conversion
  saveImageExecId: string
}

export function prepareImageGraph(
  baseGraph: RawGraph,
  objectInfo: ObjectInfo,
  job: ImageJob
): PreparedImage {
  const graph = cloneGraph(baseGraph)
  const first = graphToApi(graph, objectInfo)
  const detected = detectOverrides(graph, first, objectInfo)
  if (!detected.prompt) throw new Error('Workflow ảnh không có node PROMPT — kiểm tra lại file workflow ảnh')
  if (!detected.saveImage) throw new Error('Workflow ảnh không có node SaveImage')

  const pictures = detected.pictures ?? []
  const include = new Set<number>()
  const overrides = new Map<string, Record<string, unknown>>()
  job.referenceFiles.forEach((file, i) => {
    const slot = pictures[i]
    if (!slot) return
    include.add(Number(slot.execId))
    overrides.set(slot.execId, { [slot.input]: file })
  })
  // Slot 1 không có ảnh tham chiếu: caller phải đưa ảnh trống vào
  // referenceFiles[0]; nếu vẫn trống thì loại node Picture 1.
  const exclude = new Set<number>()
  const slot1 = pictures.find((p) => p.slot === 1)
  if (slot1 && job.referenceFiles.length === 0) exclude.add(Number(slot1.execId))

  overrides.set(detected.prompt.execId, { [detected.prompt.input]: job.prompt })
  if (detected.seed) {
    const seedOv: Record<string, unknown> = { [detected.seed.input]: job.seed }
    if (detected.seed.controlInput) seedOv[detected.seed.controlInput] = 'fixed'
    overrides.set(detected.seed.execId, seedOv)
  }
  if (detected.aspect) {
    overrides.set(detected.aspect.execId, {
      [detected.aspect.input]: aspectOptionFor(objectInfo, job.aspectRatio),
    })
  }
  if (detected.size) {
    const full = job.megapixels > detected.size.draftMp
    overrides.set(detected.size.execId, { [detected.size.input]: full })
    if (full && detected.size.fullExecId && detected.size.fullInput) {
      overrides.set(detected.size.fullExecId, {
        [detected.size.fullInput]: Math.min(job.megapixels, detected.size.fullMp),
      })
    }
    if (!full && detected.size.draftExecId && detected.size.draftInput) {
      overrides.set(detected.size.draftExecId, { [detected.size.draftInput]: job.megapixels })
    }
  }
  overrides.set(detected.saveImage.execId, {
    [detected.saveImage.input]: job.filenamePrefix,
  })

  const conversion = graphToApi(graph, objectInfo, {
    includeNodeIds: include,
    excludeNodeIds: exclude,
    overrides,
  })
  return { conversion, saveImageExecId: detected.saveImage.execId }
}

// ---------------------------------------------------------------------------
// Prompt ảnh: datasheet + keyframe (genre-first, da mịn đều màu)
// ---------------------------------------------------------------------------

// Bộ datasheet 7 ảnh: chính diện (Step 4) + 6 góc Step 5 (5.1–5.6).
export const DATASHEET_ANGLES = [
  'front',
  'three_quarter_left',
  'three_quarter_right',
  'full_body',
  'crying',
  'head_down',
  'head_up',
] as const

export type DatasheetAngle = (typeof DATASHEET_ANGLES)[number]

const CREATURE_ANGLE_TEXT: Record<DatasheetAngle, string> = {
  front: 'front-facing portrait, face straight to camera, both eyes clearly visible, 85mm lens at f/1.8',
  three_quarter_left: 'three-quarter portrait turned to its left, eyes toward the lens, 85mm lens at f/1.8',
  three_quarter_right: 'three-quarter portrait turned to its right, eyes toward the lens, 85mm lens at f/1.8',
  full_body: 'full body shot showing the whole creature in a natural standing pose, camera at body height, 50mm lens, natural proportions',
  crying: 'front-facing portrait with a sad tearful expression, eyes glistening, 85mm lens at f/1.8',
  head_down: 'front-facing portrait with the head tilted slightly down, eyes looking up at the lens, 85mm lens at f/1.8',
  head_up: 'front-facing portrait with the head tilted slightly up, eyes looking down at the lens, 85mm lens at f/1.8',
}

// Góc cho nhân vật hoạt hình/cách điệu: giữ nguyên ngữ nghĩa tư thế của
// bộ studio nhưng bỏ mọi chữ nhiếp ảnh (85mm, skin texture...) — chữ
// thể loại chụp thật là thứ kéo mèo hoạt hình thành mèo chụp thật.
const CARTOON_ANGLE_TEXT: Record<DatasheetAngle, string> = {
  front: 'front-facing portrait, face straight to camera, both eyes clearly visible',
  three_quarter_left: 'three-quarter portrait turned to its left, eyes toward the viewer',
  three_quarter_right: 'three-quarter portrait turned to its right, eyes toward the viewer',
  full_body: 'full body shot showing the whole character in a natural standing pose, camera at character height, proportions identical to the reference',
  crying: 'front-facing portrait with a sad tearful expression, eyes glistening with tears',
  head_down: 'front-facing portrait with the head tilted slightly down, eyes looking up at the viewer',
  head_up: 'front-facing portrait with the head tilted slightly up, eyes looking down at the viewer',
}

// Góc cho vật thể/sản phẩm/robot: "khóc" ánh xạ sang biểu cảm buồn nếu
// vật có mặt, không có mặt thì giữ nguyên vật với ánh sáng dịu trầm hơn.
const OBJECT_ANGLE_TEXT: Record<DatasheetAngle, string> = {
  front: 'front view, object facing the camera straight on, whole object clearly visible',
  three_quarter_left: 'three-quarter view turned to its left, front and left side visible',
  three_quarter_right: 'three-quarter view turned to its right, front and right side visible',
  full_body: 'full view showing the entire object from top to bottom, camera at object height, correct scale and proportions',
  crying: 'front view with a sad expression if the object has a face, otherwise the same front view under softer, dimmer lighting',
  head_down: 'front view tilted slightly down, top surface visible',
  head_up: 'front view tilted slightly up, underside slightly visible',
}

/** Loại chủ thể hiệu dụng cho prompt datasheet (brief cũ chưa phân loại thì suy từ kind). */
export function briefSubjectType(brief: CharacterBrief): SubjectType {
  if (brief.subjectType) return brief.subjectType
  return brief.kind === 'creature' ? 'animal' : 'human'
}

/**
 * Phong cách có phải chụp thật hay không, suy từ mô tả phong cách đọc
 * từ Picture 1. Chưa có mô tả thì giữ hành vi cũ (chụp thật). Từ khóa
 * phi-chụp-thật thắng: "3D cartoon" chứa "3d" nhưng không phải ảnh thật.
 */
export function isPhotorealStyle(styleDescriptor?: string): boolean {
  const s = (styleDescriptor ?? '').trim().toLowerCase()
  if (!s) return true
  if (/cartoon|illustrat|anime|manga|comic|clay|pixel|watercolor|painting|3d render|chibi|vector|stylized|toy|plush/.test(s)) {
    return false
  }
  return /photoreal|realistic|photograph|raw photo|studio portrait/.test(s) ? true : false
}

/** Dòng khóa phong cách tiêm vào mọi prompt góc datasheet. */
export function datasheetStyleLine(brief: CharacterBrief, styleBoost = false): string {
  const style = brief.styleDescriptor?.trim()
  if (!style) return ''
  const base = `Same character, same visual style as Picture 1: ${style}.`
  if (!styleBoost) return base
  return isPhotorealStyle(style)
    ? `${base} CRITICAL STYLE LOCK: the output must belong to the same photographic set as Picture 1 — identical rendering, colors and character design.`
    : `${base} CRITICAL STYLE LOCK: the output must belong to the same set as Picture 1 — identical rendering style, colors, proportions and character design. A photorealistic rendering is WRONG here.`
}

/**
 * Nhận diện sạch ngay từ lúc sinh: datasheet là nhân vật trần, không
 * mũ/đạo cụ/phụ kiện (wardrobe mặc theo shot ở first frame). Cơ chế
 * đúng là Step 4 sinh Picture 1 sạch ngay từ đầu — tham chiếu mang
 * phụ kiện vào nhận diện nên "gỡ ở Step 5" không ăn thua; dòng dưới
 * chỉ là hàng rào phòng ngừa trong prompt góc, không phải lệnh gỡ.
 */
export { CLEAN_IDENTITY_GUARD }

export function datasheetCleanIdentityLine(_brief: CharacterBrief): string {
  return CLEAN_IDENTITY_GUARD
}

/**
 * Prompt sinh chân dung chính diện (Step 4): nhận diện sinh ra đã sạch
 * — prompt loại trừ wardrobe của kịch bản ngay từ đầu, kể cả khi ảnh
 * tham chiếu người dùng tải lên đang đội mũ (tham chiếu chỉ dẫn mặt/
 * dáng, prompt nói rõ không mũ/phụ kiện).
 */
export function frontIdentityPrompt(brief: CharacterBrief): string {
  const base = brief.frontPrompt?.trim() || datasheetPrompt(brief, 'front')
  return ensureCleanIdentityGuard(base)
}

/**
 * Prompt dataset: lấy ảnh chân dung chính diện đã tạo làm tham chiếu
 * <picture 1> để tạo các góc khác. Người chụp thật: prompt chuẩn của
 * người dùng (sửa được trong Cài đặt). Động vật/vật thể/hoạt hình: mẫu
 * viết riêng cho loại đó, cùng ngữ nghĩa tư thế của bộ studio.
 *
 * Thích ứng theo loại chủ thể + phong cách của Picture 1 (sửa lỗi
 * 04/12/2026: prompt chân dung studio của người biến mèo hoạt hình đội
 * mũ nấm thành mèo con chụp thật chung chung; RefMod dựng từ 1 ảnh
 * hoạt hình + 6 ảnh chụp thật mang nhận diện lai). Chữ thể loại trong
 * prompt thắng conditioning tham chiếu, nên chữ phải đúng loại + đúng
 * phong cách của ảnh gốc; dòng khóa nhận diện nêu rõ "cùng một nhân
 * vật như ảnh tham chiếu, dấu hiệu và phụ kiện giống hệt, cùng phong
 * cách". Tư thế/góc máy giữ nguyên.
 */
export function datasheetPrompt(
  brief: CharacterBrief,
  angle: DatasheetAngle,
  custom?: Partial<Record<DatasheetAngle, string>>,
  opts?: { styleBoost?: boolean },
): string {
  const type = briefSubjectType(brief)
  const styleLine = datasheetStyleLine(brief, opts?.styleBoost)
  const cleanLine = datasheetCleanIdentityLine(brief)
  const photoreal = isPhotorealStyle(brief.styleDescriptor)
  const identityLock =
    'The exact same character as the reference image in Picture 1: identical design, markings and colors, in the same visual style.'

  if (type === 'cartoon') {
    return [
      `Character portrait in the exact visual style of Picture 1, ${CARTOON_ANGLE_TEXT[angle]}.`,
      styleLine,
      `${brief.description}. ${identityLock}`,
      cleanLine,
      'Plain soft studio background, soft even lighting, consistent features, colors and proportions with the reference.',
      'Keep the exact rendering style of Picture 1. Do not convert into a photograph, do not change the character design.',
    ]
      .filter(Boolean)
      .join(' ')
  }

  if (type === 'object') {
    return [
      `Product character portrait, ${OBJECT_ANGLE_TEXT[angle]}.`,
      styleLine,
      `${brief.description}. ${identityLock}`,
      cleanLine,
      'Plain soft studio background, soft even lighting, consistent shape, colors and materials with the reference.',
      photoreal
        ? 'Photorealistic product photography, sharp detail, 8k resolution.'
        : 'Keep the exact rendering style of Picture 1. Do not change the object design.',
    ]
      .filter(Boolean)
      .join(' ')
  }

  if (type === 'animal') {
    const genre = photoreal
      ? `Editorial animal portrait photography, ${CREATURE_ANGLE_TEXT[angle]}.`
      : `Character portrait in the exact visual style of Picture 1, ${CREATURE_ANGLE_TEXT[angle]}.`
    const texture = photoreal
      ? 'Plain soft studio background, soft natural window sunlight casting gentle shadows, sharp detailed fur texture, consistent features with the reference.'
      : 'Plain soft studio background, soft even lighting, consistent features, colors and proportions with the reference.'
    const tail = photoreal
      ? 'Photorealistic, hyper-realistic, 8k resolution.'
      : 'Keep the exact rendering style of Picture 1. Do not convert into a photograph, do not change the character design.'
    return [
      genre,
      styleLine,
      `${brief.description}. ${identityLock}`,
      cleanLine,
      texture,
      tail,
    ]
      .filter(Boolean)
      .join(' ')
  }

  // Người chụp thật: giữ nguyên prompt studio của Hung, chỉ thêm dòng
  // khóa phong cách (và câu thắng thế khi phong cách không phải ảnh thật).
  const base = custom?.[angle]?.trim() || DEFAULT_DATASET_PROMPTS[angle]
  const outfit = brief.outfit?.trim() ? ` Wearing ${brief.outfit}.` : ''
  const mole =
    brief.moleSide === 'none'
      ? ''
      : ` A single small mole under the eye on the ${brief.moleSide} side of the image.`
  if (!styleLine) return `${base}${outfit}${mole} ${cleanLine}`
  const override = photoreal
    ? ''
    : ' Render in the exact visual style of Picture 1, not as a photograph: where the studio wording above conflicts with the reference style, the reference style wins; pose and framing stay as described.'
  return `${styleLine} ${base}${outfit}${mole} ${cleanLine}${override}`
}

/**
 * Góc datasheet được đưa vào trích RefMod: Picture 1 luôn là nhận diện
 * chính (đứng đầu); góc bị 5.7 đánh dấu lệch phong cách rõ hoặc còn
 * phụ kiện bị loại để không làm lai nhận diện. Chưa kiểm được
 * (undefined) thì vẫn giữ — chỉ loại khi có bằng chứng hỏng.
 */
export function refmodEligibleAngles(
  checks: { angle: string; styleOk?: boolean; accessoryOk?: boolean }[] | undefined,
): DatasheetAngle[] {
  const failed = new Set(
    (checks ?? []).filter((c) => c.styleOk === false || c.accessoryOk === false).map((c) => c.angle),
  )
  return DATASHEET_ANGLES.filter((angle) => angle === 'front' || !failed.has(angle))
}

export function keyframePrompt(
  shot: Shot,
  params: ProjectParams,
  brief: CharacterBrief | null,
  kind: 'first' | 'last'
): string {
  // Khung suy từ hành động của shot: first = trạng thái bắt đầu,
  // last = trạng thái cuối (Step 3 không mô tả khung riêng).
  const action = (shot.action ?? '').trim()
  const frameDesc = action
    ? kind === 'first'
      ? `Opening moment of the action: ${action}`
      : `End state of the action: ${action}`
    : ''
  const hasProduct = (params.referenceImages ?? []).some((r) => r.role === 'product')
  const lines = [
    `Cinematic film still, ${shot.camera ?? 'medium shot'}.`,
    `${frameDesc}. Setting: ${params.setting || ''}.`,
    `Lighting: ${shot.lighting ?? 'natural light'}. Composition: ${shot.composition ?? ''}. Lens: ${shot.lens ?? '50mm'}.`,
  ]
  if (brief) {
    lines.push(
      `Wearing ${brief.outfit}, same outfit as the reference images.`,
      'Smooth clear skin, soft even complexion, consistent facial features with the reference.',
    )
    // Wardrobe tách khỏi nhận diện: mũ/đạo cụ mặc vào ở first frame
    // theo shot, không nướng vào datasheet/RefMod.
    const wardrobe = (brief.wardrobe ?? []).filter((w) => w.trim().length > 0)
    if (wardrobe.length > 0) {
      lines.push(`Wardrobe for this shot: the character wears/carries ${wardrobe.join(', ')}.`)
    }
  } else {
    // Không nhân vật: tuyệt đối không để model tự thêm người vào khung hình.
    lines.push('No people, no human faces, no hands, no body parts anywhere in the frame.')
  }
  if (hasProduct) {
    lines.push(
      'The product is exactly the product in the reference image: identical shape, identical label artwork and label text, identical colors. Do not redesign the product, do not alter or invent label text, do not add extra products overlapping it.',
      'The product stands naturally in the scene with correct scale, contact shadow and reflections, professionally staged like a real advertising photograph.',
    )
  }
  lines.push('Photorealistic, hyper-realistic, 8k resolution.')
  return lines.join(' ')
}
