// Dựng RefMod Subject 1 theo workflow chuẩn của Hung
// (TaoRefModeNhanVat_nonapi.json): 7 LoadImageOutput -> MiniMaxH3RefModExtract
// (refs_image.ref_image_0..6, ref_image_7 để trống) + VAELoader
// minimax_h3_video_vae_fp16 -> MiniMaxH3RefModSave. Mọi đường dựng graph
// (template UI, template API, dự phòng từ /object_info) đều khóa về đúng
// node/tham số/VAE/cổng ảnh của workflow đó.
import type { ApiPrompt, ObjectInfo } from './comfy'
import { log } from './logger'
import { expandGraphToApi, type RawGraph } from './graphExpand'
import { slugifyCharacterId } from '../../src/lib/pipeline/characters'

/** VAE của workflow chuẩn (node VAELoader nối vào cổng vae của Extract). */
export const REFMOD_CANONICAL_VAE = 'minimax_h3_video_vae_fp16.safetensors'

/**
 * Widget của MiniMaxH3RefModExtract trong workflow chuẩn, theo đúng thứ tự
 * widgets_values: [name, mode, concept_type, background_retention,
 * ref_resolution, pool_h, pool_w, latent_frames, identity, merge,
 * motion_only, multiplier, max_tokens, description, save,
 * extraction_preset, subfolder, budget_policy]. `name` đổi theo nhân vật.
 */
export const REFMOD_CANONICAL_EXTRACT_WIDGETS: Record<string, unknown> = {
  mode: 'Full Reference',
  concept_type: 'generic',
  background_retention: 0,
  ref_resolution: 1024,
  pool_h: 16,
  pool_w: 16,
  latent_frames: 16,
  identity: 500,
  merge: false,
  motion_only: false,
  multiplier: 1,
  max_tokens: 5120,
  description: '',
  save: true,
  extraction_preset: 'manual',
  subfolder: '',
  budget_policy: 'truncate',
}

/** 8 cổng ảnh của Extract chuẩn; workflow nối 0..6, cổng 7 để trống. */
export const REFMOD_CANONICAL_IMAGE_SLOTS = Array.from(
  { length: 8 },
  (_, i) => `refs_image.ref_image_${i}`,
)

/**
 * Tên RefMod theo nhân vật: Extract.name và Save.filename_prefix dùng
 * chung một tên này (mẫu chuẩn: cả hai đều là tên nhân vật). Nhân vật đã
 * có id trong kho thì dùng id (duy nhất); nhân vật mới kèm projectId để
 * hai project trùng tên gợi ý không ghi đè file của nhau.
 */
export function refmodNameForCharacter(input: {
  characterId?: string
  characterName?: string
  suggestedName?: string
  paramsCharacter?: string
  projectId: string
}): string {
  const slug = (s: string) => slugifyCharacterId(s).replace(/-/g, '_')
  if (input.characterId) return `VideoAiFactory_${slug(input.characterId)}`
  const base = slug(input.characterName || input.suggestedName || input.paramsCharacter || 'subject1')
  return `VideoAiFactory_${base}_${slug(input.projectId)}`
}

export function findRefmodExtractType(objectInfo: ObjectInfo): string | null {
  const types = Object.keys(objectInfo)
  const hasImageInput = (t: string) => specInputs(objectInfo, t).some((i) => i.type === 'IMAGE')
  // Ưu tiên đúng node Extract; "encode" từng bắt nhầm MiniMaxH3RefModTextEncode.
  return (
    types.find((t) => /refmodextract/i.test(t)) ??
    types.find((t) => /refmod/i.test(t) && /(extract|create|build)/i.test(t) && !/text/i.test(t) && hasImageInput(t)) ??
    types.find((t) => /refmod/i.test(t) && !/load|apply|text|save/i.test(t) && hasImageInput(t)) ??
    null
  )
}

export function findRefmodSaveType(objectInfo: ObjectInfo): string | null {
  return (
    Object.keys(objectInfo).find((t) => /refmod/i.test(t) && /save/i.test(t)) ?? null
  )
}

interface SpecInput {
  name: string
  type: string
  required: boolean
}

function specInputs(objectInfo: ObjectInfo, classType: string): SpecInput[] {
  const spec = objectInfo[classType]?.input
  const out: SpecInput[] = []
  const push = (rec: Record<string, unknown> | undefined, required: boolean) => {
    for (const [name, s] of Object.entries(rec ?? {})) {
      let type = ''
      if (Array.isArray(s)) type = Array.isArray(s[0]) ? 'COMBO' : String(s[0])
      else type = String(s)
      // Cổng động autogrow (ComfyUI mới): spec là [COMFY_AUTOGROW..., {template, prefix}]
      // — tên cổng thật là prefix + số (vd image_1..image_20), không nằm trong danh sách tĩnh.
      if (/AUTOGROW/i.test(type) && Array.isArray(s) && s[1] && typeof s[1] === 'object') {
        const cfg = s[1] as {
          prefix?: string
          template?: { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }
        }
        const tmpl = { ...(cfg.template?.input?.required ?? {}), ...(cfg.template?.input?.optional ?? {}) }
        const tmplType = Object.values(tmpl).map((v) => (Array.isArray(v) ? String(v[0]) : String(v)))[0] ?? 'IMAGE'
        const prefix = cfg.prefix ?? ''
        for (let i = 1; i <= 24; i++) out.push({ name: prefix ? `${name}.${prefix}${i}` : `${name}_${i}`, type: tmplType, required: false })
        continue
      }
      out.push({ name, type, required })
    }
  }
  push(spec?.required as Record<string, unknown> | undefined, true)
  push(spec?.optional as Record<string, unknown> | undefined, false)
  return out
}

function specNameSet(objectInfo: ObjectInfo, classType: string): Set<string> {
  return new Set(specInputs(objectInfo, classType).map((i) => i.name))
}

function isCanonicalExtractType(classType: string): boolean {
  return /refmodextract/i.test(classType)
}

/**
 * Cổng ảnh cho datasheet. Node Extract chuẩn dùng autogrow
 * refs_image.ref_image_0..7 (workflow của Hung nối 0..6, cổng 7 trống);
 * cổng refs_video.* là cho video, không bao giờ nhận ảnh datasheet.
 * Node Extract lạ (không phải MiniMaxH3RefModExtract) thì theo spec thật,
 * vẫn loại cổng video và sắp theo số thứ tự.
 */
function refmodImageInputs(objectInfo: ObjectInfo, classType: string, count: number): SpecInput[] {
  const inputs = specInputs(objectInfo, classType)
  const hasRefsImage = inputs.some((i) => i.name === 'refs_image' || i.name.startsWith('refs_image.'))
  const declaredImages = inputs.filter((i) => i.type === 'IMAGE' && !/video/i.test(i.name))
  if (isCanonicalExtractType(classType) && (hasRefsImage || declaredImages.length === 0)) {
    return REFMOD_CANONICAL_IMAGE_SLOTS.map((name) => ({ name, type: 'IMAGE', required: false }))
  }
  const found = declaredImages.sort((a, b) => {
      const na = Number(/(\d+)$/.exec(a.name)?.[1] ?? 0)
      const nb = Number(/(\d+)$/.exec(b.name)?.[1] ?? 0)
      return na - nb
    })
  if (found.length > 0) return found
  log(
    'warn',
    `Node ${classType} không khai báo cổng IMAGE trong /object_info; dùng tên cổng động image_1..image_${count}. Spec: ${JSON.stringify(objectInfo[classType]?.input ?? {}).slice(0, 4000)}`,
  )
  return Array.from({ length: count }, (_, i) => ({ name: `image_${i + 1}`, type: 'IMAGE', required: false }))
}

/** Gán widget Extract theo workflow chuẩn (chỉ tên có trong spec, trừ node chuẩn thì gán đủ). */
function applyCanonicalExtractWidgets(
  target: Record<string, unknown>,
  objectInfo: ObjectInfo,
  classType: string,
  name: string,
): void {
  const names = specNameSet(objectInfo, classType)
  const canonical = isCanonicalExtractType(classType)
  target.name = name
  for (const [key, value] of Object.entries(REFMOD_CANONICAL_EXTRACT_WIDGETS)) {
    if (canonical || names.has(key)) target[key] = value
  }
  // Node Extract lạ: vẫn gán tên vào mọi ô STRING kiểu name/file/prefix.
  if (!canonical) {
    for (const inp of specInputs(objectInfo, classType)) {
      if (inp.type === 'STRING' && /(name|file|prefix|save)/i.test(inp.name)) target[inp.name] = name
    }
  }
}

/** Xóa link ảnh cũ trên Extract (cổng refs_video và cổng ảnh ngoài danh sách gán). */
function clearStaleImageInputs(target: Record<string, unknown>, assigned: Set<string>): void {
  for (const key of Object.keys(target)) {
    if (/^refs_video\./.test(key)) delete target[key]
    else if (/^(refs_image\.ref_image_\d+|images\.image_\d+|image_\d+)$/.test(key) && !assigned.has(key)) {
      delete target[key]
    }
  }
}

/**
 * Nối ảnh datasheet vào Extract theo đúng thứ tự cổng chuẩn, nén gọn từ
 * cổng 0: góc bị loại ở 5.7 không để lại lỗ hổng, cổng thừa phía sau
 * (kể cả ref_image_7) không có link. Tái dùng node LoadImage sẵn có của
 * template khi cổng đó đã có link.
 */
function wireRefmodImages(
  api: ApiPrompt,
  extractNode: { class_type: string; inputs: Record<string, unknown> },
  objectInfo: ObjectInfo,
  imageFiles: string[],
): string[] {
  const warnings: string[] = []
  const imageInputs = refmodImageInputs(objectInfo, extractNode.class_type, imageFiles.length)
  const existing = new Map<string, string>()
  for (const inp of imageInputs) {
    const link = extractNode.inputs[inp.name]
    if (Array.isArray(link) && typeof link[0] === 'string') existing.set(inp.name, link[0])
  }
  const assigned = new Set<string>()
  const loadIds: string[] = []
  imageFiles.forEach((file, i) => {
    const slot = imageInputs[i]?.name
    const reuseId = slot ? existing.get(slot) : undefined
    if (reuseId && api[reuseId] && /loadimage/i.test(api[reuseId].class_type)) {
      api[reuseId].class_type = 'LoadImage'
      api[reuseId].inputs = { image: file }
      loadIds.push(reuseId)
    } else {
      const id = `load_${i + 1}`
      api[id] = { class_type: 'LoadImage', inputs: { image: file } }
      loadIds.push(id)
    }
  })
  if (imageInputs.length >= 2) {
    imageInputs.forEach((inp, i) => {
      if (loadIds[i]) {
        extractNode.inputs[inp.name] = [loadIds[i], 0]
        assigned.add(inp.name)
      }
    })
    if (imageFiles.length > imageInputs.length) {
      warnings.push(`Node Extract chỉ nhận ${imageInputs.length} ảnh, dùng ${imageInputs.length} ảnh datasheet đầu`)
    }
  } else if (imageInputs.length === 1) {
    const batchType = Object.keys(objectInfo).find((t) => t === 'ImageBatch')
    if (batchType && loadIds.length > 1) {
      let prev = loadIds[0]
      for (let i = 1; i < loadIds.length; i++) {
        const bid = `batch_${i}`
        api[bid] = { class_type: batchType, inputs: { image1: [prev, 0], image2: [loadIds[i], 0] } }
        prev = bid
      }
      extractNode.inputs[imageInputs[0].name] = [prev, 0]
    } else {
      extractNode.inputs[imageInputs[0].name] = [loadIds[0], 0]
      if (loadIds.length > 1) warnings.push('Node Extract chỉ nhận 1 ảnh và server không có ImageBatch — chỉ dùng ảnh cận mặt trước')
    }
    assigned.add(imageInputs[0].name)
  }
  clearStaleImageInputs(extractNode.inputs, assigned)
  return warnings
}

/** Bảo đảm Extract được nối VAE chuẩn minimax_h3_video_vae_fp16 qua VAELoader. */
function ensureCanonicalVae(api: ApiPrompt, extractId: string, objectInfo: ObjectInfo): void {
  const extract = api[extractId]
  if (!extract) return
  const names = specNameSet(objectInfo, extract.class_type)
  if (!names.has('vae') && !isCanonicalExtractType(extract.class_type)) return
  const link = extract.inputs.vae
  if (Array.isArray(link) && typeof link[0] === 'string' && api[link[0]]?.class_type === 'VAELoader') {
    api[link[0]].inputs.vae_name = REFMOD_CANONICAL_VAE
    return
  }
  api['refmod_vae'] = { class_type: 'VAELoader', inputs: { vae_name: REFMOD_CANONICAL_VAE } }
  extract.inputs.vae = ['refmod_vae', 0]
}

/**
 * Bảo đảm có node Save chuẩn: filename_prefix = tên nhân vật, subfolder
 * rỗng, mods nối từ Extract (workflow chuẩn có Save riêng kể cả khi
 * Extract tự lưu save=true).
 */
function ensureCanonicalSave(
  api: ApiPrompt,
  extractId: string,
  objectInfo: ObjectInfo,
  name: string,
): void {
  const saveType = findRefmodSaveType(objectInfo)
  if (!saveType) return
  const extract = api[extractId]
  const extractInfo = objectInfo[extract.class_type] as { output?: string[] } | undefined
  const modsSlot = Math.max(0, (extractInfo?.output ?? []).findIndex((t) => /REF_MOD/i.test(t)))
  const existing = Object.entries(api).find(([, n]) => /refmodsave/i.test(n.class_type))
  const names = specNameSet(objectInfo, saveType)
  if (existing) {
    const [, saveNode] = existing
    saveNode.inputs.filename_prefix = name
    if (names.has('subfolder') || /refmodsave/i.test(saveNode.class_type)) saveNode.inputs.subfolder = ''
    const modsInput = specInputs(objectInfo, saveType).find((i) => /REF_MOD/i.test(i.type))?.name ?? 'mods'
    saveNode.inputs[modsInput] = [extractId, modsSlot]
    return
  }
  const saveInputsMap: Record<string, unknown> = { filename_prefix: name, subfolder: '' }
  const modsInput = specInputs(objectInfo, saveType).find((i) => /REF_MOD/i.test(i.type))?.name ?? 'mods'
  saveInputsMap[modsInput] = [extractId, modsSlot]
  api['save'] = { class_type: saveType, inputs: saveInputsMap }
}

export interface RefmodGraph {
  api: ApiPrompt
  extractExecId: string
  expectedFile: string
  warnings: string[]
}

/**
 * Dựng API prompt trích RefMod khóa theo workflow chuẩn của Hung:
 * LoadImage xN -> MiniMaxH3RefModExtract (refs_image.ref_image_0..,
 * widget chuẩn, VAE minimax_h3_video_vae_fp16) -> MiniMaxH3RefModSave
 * (filename_prefix = tên nhân vật, subfolder rỗng).
 */
export function buildRefmodGraph(
  objectInfo: ObjectInfo,
  imageFiles: string[],
  name: string
): RefmodGraph {
  const extractType = findRefmodExtractType(objectInfo)
  if (!extractType) {
    throw new Error(
      'ComfyUI không có node trích RefMod (không tìm thấy type chứa RefMod + Extract trong /object_info) — kiểm tra pack ComfyUI-MiniMaxH3Mod đã cài chưa'
    )
  }
  const api: ApiPrompt = {}
  const extractId = 'extract'
  const extractNode: { class_type: string; inputs: Record<string, unknown> } = {
    class_type: extractType,
    inputs: {},
  }
  api[extractId] = extractNode
  const warnings = wireRefmodImages(api, extractNode, objectInfo, imageFiles)
  applyCanonicalExtractWidgets(extractNode.inputs, objectInfo, extractType, name)
  ensureCanonicalVae(api, extractId, objectInfo)
  ensureCanonicalSave(api, extractId, objectInfo, name)
  return { api, extractExecId: extractId, expectedFile: `${name}.safetensors`, warnings }
}

/**
 * Dựng graph trích RefMod từ workflow mẫu của người dùng (API format,
 * vd TaoRefModeNhanVat.json): giữ nguyên thông số Extract/Save trong mẫu,
 * chỉ nối 7 ảnh datasheet vào các input IMAGE và đổi tên file theo project.
 */
export function buildRefmodFromTemplate(
  template: ApiPrompt | RawGraph,
  objectInfo: ObjectInfo,
  imageFiles: string[],
  name: string,
): RefmodGraph {
  if (Array.isArray((template as RawGraph).nodes)) {
    return buildRefmodFromUiTemplate(template as RawGraph, objectInfo, imageFiles, name)
  }
  const api: ApiPrompt = JSON.parse(JSON.stringify(template)) as ApiPrompt
  const extractEntry = Object.entries(api).find(([, n]) => /refmodextract/i.test(n.class_type))
  if (!extractEntry) throw new Error('Workflow mẫu không có node MiniMaxH3RefModExtract')
  const [extractId, extractNode] = extractEntry
  const warnings = wireRefmodImages(api, extractNode, objectInfo, imageFiles)
  applyCanonicalExtractWidgets(extractNode.inputs, objectInfo, extractNode.class_type, name)
  ensureCanonicalVae(api, extractId, objectInfo)
  ensureCanonicalSave(api, extractId, objectInfo, name)

  return { api, extractExecId: extractId, expectedFile: `${name}.safetensors`, warnings }
}

/** Danh sách LoRA RefMod có sẵn trong ComfyUI (combo của loader), bỏ "(none)". */
export function refmodLoaderOptions(objectInfo: ObjectInfo): string[] {
  const loaderType = Object.keys(objectInfo).find((t) => /refmodsloader/i.test(t))
  if (!loaderType) return []
  const spec = objectInfo[loaderType]?.input
  const all = { ...(spec?.required ?? {}), ...(spec?.optional ?? {}) } as Record<string, unknown>
  const out = new Set<string>()
  for (const s of Object.values(all)) {
    if (!Array.isArray(s)) continue
    const options = Array.isArray(s[0])
      ? (s[0] as string[])
      : s[0] === 'COMBO' && s[1] && typeof s[1] === 'object'
        ? ((s[1] as { options?: string[] }).options ?? [])
        : []
    // Combo loader liệt kê tên trần (không đuôi .safetensors) trên máy thật.
    for (const o of options) if (o && o !== '(none)') out.add(o)
  }
  return [...out].sort()
}

/** Kiểm tra file RefMod đã xuất hiện trong combo của loader chưa. */
/** Danh sách file RefMod loader đang thấy (combo mod_1/show_info). */
export function refmodComboOptions(objectInfo: ObjectInfo): string[] {
  const loaderType = Object.keys(objectInfo).find((t) => /refmodsloader/i.test(t))
  if (!loaderType) return []
  const spec = objectInfo[loaderType]?.input
  const all = { ...(spec?.required ?? {}), ...(spec?.optional ?? {}) } as Record<string, unknown>
  const out = new Set<string>()
  for (const s of Object.values(all)) {
    if (!Array.isArray(s)) continue
    const options = Array.isArray(s[0])
      ? (s[0] as string[])
      : s[0] === 'COMBO' && s[1] && typeof s[1] === 'object'
        ? ((s[1] as { options?: string[] }).options ?? [])
        : []
    // Combo loader liệt kê tên trần (không đuôi .safetensors) trên máy thật.
    for (const o of options) if (o && o !== '(none)') out.add(o)
  }
  return [...out]
}

/**
 * Tên file RefMod thật sau khi trích: node Save có thể thêm hậu tố hoặc
 * lưu theo tên khác. Ưu tiên khớp tuyệt đối, rồi tiền tố tên project,
 * rồi file .safetensors trong output của job.
 */
export function resolveRefmodFile(
  options: string[],
  expectedFile: string,
  historyFiles: string[],
): string | null {
  const stemOf = (f: string) => f.replace(/\.safetensors$/i, '')
  const stem = stemOf(expectedFile)
  const exact = options.find((o) => stemOf(o) === stem)
  if (exact) return exact
  const byPrefix = options.find((o) => stemOf(o).startsWith(stem))
  if (byPrefix) return byPrefix
  const fromHistory = historyFiles.find((f) => /\.safetensors$/i.test(f))
  if (fromHistory) {
    const base = fromHistory.split(/[\\/]/).pop()!
    const hit = options.find((o) => stemOf(o) === stemOf(base))
    if (hit) return hit
    return base
  }
  const projectPart = stem.split('_')[0]
  return options.find((o) => stemOf(o).includes(projectPart)) ?? null
}

export function refmodInLoaderCombo(objectInfo: ObjectInfo, file: string): boolean {
  const loaderType = Object.keys(objectInfo).find((t) => /refmodsloader/i.test(t))
  if (!loaderType) return false
  const spec = objectInfo[loaderType]?.input
  const all = { ...(spec?.required ?? {}), ...(spec?.optional ?? {}) } as Record<string, unknown>
  for (const s of Object.values(all)) {
    if (!Array.isArray(s)) continue
    const options = Array.isArray(s[0])
      ? (s[0] as string[])
      : s[0] === 'COMBO' && s[1] && typeof s[1] === 'object'
        ? ((s[1] as { options?: string[] }).options ?? [])
        : []
    if (options.includes(file)) return true
  }
  return false
}


/**
 * Workflow mẫu dạng UI (file Save thường): 7 LoadImage( Output) đang bypass
 * nối sẵn vào refs_image.ref_image_0..6 của Extract. Bỏ bypass các node đó,
 * thay file ảnh bằng datasheet theo thứ tự ref_image_N, đổi tên project,
 * rồi chuyển UI -> API bằng converter chung.
 */
function buildRefmodFromUiTemplate(
  graph: RawGraph,
  objectInfo: ObjectInfo,
  imageFiles: string[],
  name: string,
): RefmodGraph {
  const warnings: string[] = []
  const nodes = new Map((graph.nodes ?? []).map((n) => [n.id, n]))
  const extract = (graph.nodes ?? []).find((n) => /refmodextract/i.test(n.type))
  if (!extract) throw new Error('Workflow mẫu không có node MiniMaxH3RefModExtract')
  const links = (graph.links ?? []) as unknown[][]
  const imageLinks = links
    .filter((l) => Number(l[3]) === extract.id)
    .map((l) => {
      const inputName = extract.inputs?.[Number(l[4])]?.name ?? ''
      const m = /(\d+)$/.exec(inputName)
      return { srcId: Number(l[1]), inputName, order: m ? Number(m[1]) : 99 }
    })
    .filter((x) => /image/i.test(x.inputName))
    .sort((a, b) => a.order - b.order)
  if (imageLinks.length === 0) throw new Error('Workflow mẫu không có LoadImage nào nối vào Extract')

  const modeOverrides = new Map<string, number>()
  const overrides = new Map<string, Record<string, unknown>>()
  // Nén gọn từ cổng 0: chỉ mở (un-bypass) đúng số node ảnh có datasheet;
  // node ảnh thừa (góc bị loại ở 5.7) bị mute để ảnh mẫu trong template
  // không lọt vào RefMod. Cổng ref_image_7 của mẫu vốn không có link.
  imageLinks.forEach((link, i) => {
    if (imageFiles[i]) {
      modeOverrides.set(String(link.srcId), 0)
      overrides.set(String(link.srcId), { image: imageFiles[i] })
    } else {
      modeOverrides.set(String(link.srcId), 2)
    }
  })
  if (imageFiles.length > imageLinks.length) {
    warnings.push(`Workflow mẫu chỉ có ${imageLinks.length} cổng ảnh, dùng ${imageLinks.length} ảnh datasheet đầu`)
  }
  const extractNames = specNameSet(objectInfo, extract.type)
  const extractOverride: Record<string, unknown> = { name }
  for (const [key, value] of Object.entries(REFMOD_CANONICAL_EXTRACT_WIDGETS)) {
    if (extractNames.has(key)) extractOverride[key] = value
  }
  overrides.set(String(extract.id), extractOverride)
  const save = (graph.nodes ?? []).find((n) => /refmodsave/i.test(n.type))
  if (save) {
    const saveOverride: Record<string, unknown> = { filename_prefix: name }
    if (specNameSet(objectInfo, save.type).has('subfolder')) saveOverride.subfolder = ''
    overrides.set(String(save.id), saveOverride)
  }
  // VAE chuẩn: node VAELoader đang nối vào cổng vae của Extract.
  const vaeLink = links.find((l) => Number(l[3]) === extract.id && extract.inputs?.[Number(l[4])]?.name === 'vae')
  if (vaeLink) {
    const vaeNode = nodes.get(Number(vaeLink[1]))
    if (vaeNode?.type === 'VAELoader') overrides.set(String(vaeNode.id), { vae_name: REFMOD_CANONICAL_VAE })
  }

  const { api } = expandGraphToApi(graph, objectInfo, { modeOverrides, overrides })
  // LoadImageOutput đọc thư mục output; app upload ảnh vào input nên đổi sang LoadImage.
  for (const node of Object.values(api)) {
    if (node.class_type === 'LoadImageOutput') node.class_type = 'LoadImage'
  }
  const extractEntry = Object.entries(api).find(([, n]) => /refmodextract/i.test(n.class_type))
  if (!extractEntry) throw new Error('Chuyển đổi workflow mẫu không ra node Extract')
  const [extractExecId, extractApiNode] = extractEntry
  applyCanonicalExtractWidgets(extractApiNode.inputs, objectInfo, extractApiNode.class_type, name)
  ensureCanonicalVae(api, extractExecId, objectInfo)
  ensureCanonicalSave(api, extractExecId, objectInfo, name)
  const wiredSlots = REFMOD_CANONICAL_IMAGE_SLOTS.filter((slot) => {
    const link = extractApiNode.inputs[slot]
    return Array.isArray(link) && typeof link[0] === 'string' && api[link[0]]?.class_type === 'LoadImage'
  })
  const expectedWired = Math.min(imageFiles.length, imageLinks.length)
  if (wiredSlots.length !== expectedWired) {
    throw new Error(`Node Extract trong workflow mẫu nối được ${wiredSlots.length}/${expectedWired} ảnh datasheet`)
  }
  wiredSlots.forEach((slot, i) => {
    const link = extractApiNode.inputs[slot] as [string, number]
    if (api[link[0]].inputs.image !== imageFiles[i]) {
      throw new Error(`Cổng ${slot} không nhận đúng ảnh datasheet thứ ${i + 1}`)
    }
  })
  return { api, extractExecId, expectedFile: `${name}.safetensors`, warnings }
}
