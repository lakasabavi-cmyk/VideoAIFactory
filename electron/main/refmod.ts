// Dựng RefMod Subject 1: tìm node Extract trong /object_info lúc chạy,
// dựng graph tối thiểu (LoadImage -> Extract [-> Save]) theo schema thật.
import type { ApiPrompt, ObjectInfo } from './comfy'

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
      out.push({ name, type, required })
    }
  }
  push(spec?.required as Record<string, unknown> | undefined, true)
  push(spec?.optional as Record<string, unknown> | undefined, false)
  return out
}

export interface RefmodGraph {
  api: ApiPrompt
  extractExecId: string
  expectedFile: string
  warnings: string[]
}

/**
 * Dựng API prompt trích RefMod từ schema thật của node Extract:
 * - Nhiều input IMAGE (image_1..image_N): mỗi ảnh datasheet một LoadImage.
 * - Một input IMAGE duy nhất: gộp batch bằng ImageBatch nếu server có.
 * - Input STRING tên file (name/filename/prefix): gán tên project.
 * - Có node Save riêng thì nối H3_REF_MODS sang Save.
 */
export function buildRefmodGraph(
  objectInfo: ObjectInfo,
  imageFiles: string[],
  name: string
): RefmodGraph {
  const warnings: string[] = []
  const extractType = findRefmodExtractType(objectInfo)
  if (!extractType) {
    throw new Error(
      'ComfyUI không có node trích RefMod (không tìm thấy type chứa RefMod + Extract trong /object_info) — kiểm tra pack ComfyUI-MiniMaxH3Mod đã cài chưa'
    )
  }
  const inputs = specInputs(objectInfo, extractType)
  const imageInputs = inputs.filter((i) => i.type === 'IMAGE')
  if (imageInputs.length === 0) {
    throw new Error(`Node ${extractType} không có input IMAGE nào trong /object_info`)
  }

  const api: ApiPrompt = {}
  const extractInputs: Record<string, unknown> = {}

  const loadIds: string[] = []
  imageFiles.forEach((file, i) => {
    const id = `load_${i + 1}`
    api[id] = { class_type: 'LoadImage', inputs: { image: file } }
    loadIds.push(id)
  })

  if (imageInputs.length >= 2) {
    imageInputs.forEach((inp, i) => {
      if (loadIds[i]) extractInputs[inp.name] = [loadIds[i], 0]
    })
    if (imageFiles.length > imageInputs.length) {
      warnings.push(
        `Node Extract chỉ nhận ${imageInputs.length} ảnh, dùng ${imageInputs.length} ảnh datasheet đầu`
      )
    }
  } else {
    // Một input IMAGE: gộp batch nếu có ImageBatch, không thì chỉ ảnh đầu.
    const batchType = Object.keys(objectInfo).find((t) => t === 'ImageBatch')
    if (batchType && loadIds.length > 1) {
      let prev = loadIds[0]
      for (let i = 1; i < loadIds.length; i++) {
        const bid = `batch_${i}`
        api[bid] = {
          class_type: batchType,
          inputs: { image1: [prev, 0], image2: [loadIds[i], 0] },
        }
        prev = bid
      }
      extractInputs[imageInputs[0].name] = [prev, 0]
    } else {
      extractInputs[imageInputs[0].name] = [loadIds[0], 0]
      if (loadIds.length > 1) {
        warnings.push('Node Extract chỉ nhận 1 ảnh và server không có ImageBatch — chỉ dùng ảnh cận mặt trước')
      }
    }
  }

  for (const inp of inputs) {
    if (inp.type === 'STRING' && /(name|file|prefix|save)/i.test(inp.name)) {
      extractInputs[inp.name] = name
    }
  }

  const extractId = 'extract'
  api[extractId] = { class_type: extractType, inputs: extractInputs }

  // Node Save riêng (nếu Extract không tự lưu): nối đầu ra H3_REF_MODS.
  const extractInfo = objectInfo[extractType] as
    | { output?: string[]; output_node?: boolean }
    | undefined
  const saveType = findRefmodSaveType(objectInfo)
  if (saveType && !extractInfo?.output_node) {
    const saveInputs = specInputs(objectInfo, saveType)
    const modsSlot = Math.max(0, (extractInfo?.output ?? []).findIndex((t) => /REF_MOD/i.test(t)))
    const saveInputsMap: Record<string, unknown> = {}
    for (const inp of saveInputs) {
      if (/REF_MOD/i.test(inp.type)) saveInputsMap[inp.name] = [extractId, modsSlot]
      else if (inp.type === 'STRING' && /(name|file|prefix)/i.test(inp.name)) saveInputsMap[inp.name] = name
    }
    api['save'] = { class_type: saveType, inputs: saveInputsMap }
  }

  return { api, extractExecId: extractId, expectedFile: `${name}.safetensors`, warnings }
}

/**
 * Dựng graph trích RefMod từ workflow mẫu của người dùng (API format,
 * vd TaoRefModeNhanVat.json): giữ nguyên thông số Extract/Save trong mẫu,
 * chỉ nối 7 ảnh datasheet vào các input IMAGE và đổi tên file theo project.
 */
export function buildRefmodFromTemplate(
  template: ApiPrompt,
  objectInfo: ObjectInfo,
  imageFiles: string[],
  name: string,
): RefmodGraph {
  const api: ApiPrompt = JSON.parse(JSON.stringify(template)) as ApiPrompt
  const extractEntry = Object.entries(api).find(([, n]) => /refmodextract/i.test(n.class_type))
  if (!extractEntry) throw new Error('Workflow mẫu không có node MiniMaxH3RefModExtract')
  const [extractId, extractNode] = extractEntry
  const warnings: string[] = []

  const inputs = specInputs(objectInfo, extractNode.class_type)
  const imageInputs = inputs.filter((i) => i.type === 'IMAGE')
  if (imageInputs.length === 0) throw new Error(`Node ${extractNode.class_type} không có input IMAGE trong /object_info`)

  const loadIds: string[] = []
  imageFiles.forEach((file, i) => {
    const id = `load_${i + 1}`
    api[id] = { class_type: 'LoadImage', inputs: { image: file } }
    loadIds.push(id)
  })
  if (imageInputs.length >= 2) {
    imageInputs.forEach((inp, i) => {
      if (loadIds[i]) extractNode.inputs[inp.name] = [loadIds[i], 0]
    })
    if (imageFiles.length > imageInputs.length) {
      warnings.push(`Node Extract chỉ nhận ${imageInputs.length} ảnh, dùng ${imageInputs.length} ảnh datasheet đầu`)
    }
  } else {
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
  }

  if ('name' in extractNode.inputs) extractNode.inputs.name = name
  const saveEntry = Object.entries(api).find(([, n]) => /refmodsave/i.test(n.class_type))
  if (saveEntry && 'filename_prefix' in saveEntry[1].inputs) saveEntry[1].inputs.filename_prefix = name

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
    for (const o of options) if (/\.safetensors$/i.test(o)) out.add(o)
  }
  return [...out].sort()
}

/** Kiểm tra file RefMod đã xuất hiện trong combo của loader chưa. */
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
