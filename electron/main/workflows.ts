// Chuẩn bị graph workflow cho từng job: đọc file workflow đóng gói,
// gán prompt/frame/RefMod/seed/độ dài theo shot. Nhận diện node theo
// loại + tiêu đề + đường nối thật, không dựa số thứ tự node.
import fs from 'node:fs'
import { genFramesFor } from '../../src/lib/pipeline/estimate'
import type {
  AspectRatio,
  CharacterBrief,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../src/lib/pipeline/types'
import {
  graphToApi,
  detectOverrides,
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
  firstFrameName: string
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
  const useStage2 = job.stage2Upscale && !job.testClip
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

  // RefMod slot 1: widget đầu của MiniMaxH3RefModsLoader trong subgraph.
  // Không dùng RefMod thì đặt "(none)" để loader không nạp LoRA nào.
  for (const loader of innerNodes(def, 'MiniMaxH3RefModsLoader')) {
    const w = [...(loader.widgets_values ?? [])]
    w[0] = job.refmodFile ?? '(none)'
    loader.widgets_values = w
  }

  // First frame: LoadImage "First frame" -> subgraph first_frame + FaceFix identity.
  const firstImg = rootNode(graph, 'LoadImage', 'First frame')
  if (!firstImg) throw new Error('Workflow video thiếu node LoadImage First frame')
  firstImg.widgets_values = [job.firstFrameName, 'image']
  firstImg.mode = 0
  addRootLink(graph, firstImg.id, 0, instId, 'first_frame', 'IMAGE')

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

export const DATASHEET_ANGLES = [
  'front',
  'three_quarter_right',
  'three_quarter_left',
  'profile',
  'back',
  'full_body',
] as const

export type DatasheetAngle = (typeof DATASHEET_ANGLES)[number]

const ANGLE_TEXT: Record<DatasheetAngle, string> = {
  front: 'front-facing close-up portrait, face straight to camera, eyes locked on the lens, 85mm lens at f/1.8',
  three_quarter_right: 'three-quarter portrait turned to her right, eyes on the lens, 85mm lens at f/1.8',
  three_quarter_left: 'three-quarter portrait turned to her left, eyes on the lens, 85mm lens at f/1.8',
  profile: 'side profile portrait looking to the left of frame, 85mm lens at f/2.0',
  back: 'view from behind showing the back of the head and shoulders, hair falling naturally down the back, 85mm lens at f/2.0',
  full_body: 'full body shot head to shoes, standing in a relaxed natural pose with weight on one leg, camera at knee height, 50mm lens, natural proportions with long legs',
}

const CREATURE_ANGLE_TEXT: Record<DatasheetAngle, string> = {
  front: 'front-facing portrait, face straight to camera, both eyes clearly visible, 85mm lens at f/1.8',
  three_quarter_right: 'three-quarter portrait turned to its right, eyes toward the lens, 85mm lens at f/1.8',
  three_quarter_left: 'three-quarter portrait turned to its left, eyes toward the lens, 85mm lens at f/1.8',
  profile: 'side profile portrait looking to the left of frame, 85mm lens at f/2.0',
  back: 'view from behind showing the back of the head and body, 85mm lens at f/2.0',
  full_body: 'full body shot showing the whole creature in a natural standing pose, camera at body height, 50mm lens, natural proportions',
}

/**
 * Mẫu prompt dataset CỐ ĐỊNH của app (không qua Agent): người và sinh vật
 * hai mẫu riêng. Ảnh chân dung chính diện (Picture 1) là tham chiếu nhận diện;
 * các góc còn lại chỉ đổi góc chụp trên cùng mẫu.
 */
export function datasheetPrompt(brief: CharacterBrief, angle: DatasheetAngle): string {
  if (brief.kind === 'creature') {
    return [
      `Editorial animal portrait photography, ${CREATURE_ANGLE_TEXT[angle]}.`,
      `${brief.description}. The same creature as in Picture 1, identical markings, fur and features.`,
      'Plain soft studio background, soft natural window sunlight casting gentle shadows, sharp detailed fur texture, consistent features with the reference.',
      'Photorealistic, hyper-realistic, 8k resolution.',
    ].join(' ')
  }
  const mole =
    brief.moleSide === 'none'
      ? ''
      : ` A single small mole under the eye on the ${brief.moleSide} side of the image.`
  return [
    `Editorial portrait photography, ${ANGLE_TEXT[angle]}.`,
    `${brief.description}. Wearing ${brief.outfit}.${mole}`,
    'Plain soft studio background, soft natural window sunlight casting gentle shadows, smooth clear skin, soft even complexion, consistent facial features.',
    'Photorealistic, hyper-realistic, 8k resolution.',
  ].join(' ')
}

const SHOT_SIZE_TEXT: Record<Shot['shotSize'], string> = {
  can_mat: 'close-up of the face, 85mm lens at f/1.8',
  can_nguc: 'medium close-up from the chest up, 85mm lens at f/2.0',
  ban_than: 'medium shot from the waist up, 50mm lens at f/2.8',
  toan_than: 'full body shot head to shoes, 50mm lens, natural proportions with long legs',
  toan_canh: 'wide environmental shot, 35mm lens',
}

export function keyframePrompt(
  shot: Shot,
  params: ProjectParams,
  brief: CharacterBrief | null,
  kind: 'first' | 'last'
): string {
  const frameDesc = kind === 'first' ? shot.firstFrame : shot.lastFrame
  const hasProduct = (params.referenceImages ?? []).some((r) => r.role === 'product')
  const lines = [
    `Cinematic film still, ${SHOT_SIZE_TEXT[shot.shotSize]}, ${shot.framingAngles}.`,
    `${frameDesc}. Setting: ${params.setting || shot.blocking}.`,
    `Lighting and color: ${shot.lightingColor}. Composition: ${shot.compositionLens.composition}.`,
  ]
  if (brief) {
    lines.push(
      `Wearing ${brief.outfit}, same outfit as the reference images.`,
      'Smooth clear skin, soft even complexion, consistent facial features with the reference.',
    )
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
