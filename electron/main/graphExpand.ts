// Конвертер графа ComfyUI (UI JSON) -> API prompt с развёртыванием
// подграфов. Семантика повторяет фронтенд ComfyUI (graphToPrompt /
// ExecutableNodeDTO):
//  - muted (mode 2): выходы не разрешаются (линки от них пропадают);
//  - bypassed (mode 4): выход проходит насквозь от входа с тем же
//    типом (первый подходящий вход); нет входа того же типа — выход
//    не разрешается;
//  - экземпляр подграфа разворачивается в реальные ноды с exec-id
//    вида "140:131"; входы подграфа разрешаются из линков экземпляра
//    или из promoted-виджетов (widgets_values по порядку widget-входов
//    определения);
//  - Reroute — сквозной проход;
//  - фронтенд-only ноды (MarkdownNote, Note) и ноды без линков не
//    попадают в payload; в payload остаются только выходные ноды и их
//    предки.
import type { ObjectInfo } from './comfy'

export type RawInput = {
  name: string
  type: string
  link: number | null
  widget?: { name: string }
}

export type RawOutput = {
  name: string
  type: string
  links: number[] | null
}

export type RawNode = {
  id: number
  type: string
  title?: string
  mode?: number
  widgets_values?: unknown[] | null
  inputs?: RawInput[]
  outputs?: RawOutput[]
}

export type RawLink = {
  id: number
  origin_id: number
  origin_slot: number
  target_id: number
  target_slot: number
  type: string
}

export type SubgraphDef = {
  id: string
  name?: string
  inputs: { name: string; type: string; linkIds?: number[] }[]
  outputs: { name: string; type: string; linkIds?: number[] }[]
  nodes: RawNode[]
  links: RawLink[] | [number, number, number, number, number, string][]
  inputNode?: { id: number }
  outputNode?: { id: number }
}

export type RawGraph = {
  nodes: RawNode[]
  links: RawLink[] | [number, number, number, number, number, string][]
  definitions?: { subgraphs?: SubgraphDef[] }
  version?: number
}

export type ApiPrompt = Record<
  string,
  { class_type: string; inputs: Record<string, unknown>; _meta?: { title?: string } }
>

export type ResolvedValue =
  | { kind: 'link'; execId: string; slot: number }
  | { kind: 'value'; value: unknown }
  | undefined

export interface ExpandedNodeInfo {
  execId: string
  classType: string
  title: string
  nodeId: number
  /** Путь подграфов: [] для корня, ["140"] для ноды внутри экземпляра 140. */
  scopePath: string[]
}

export interface ExpandResult {
  api: ApiPrompt
  nodes: Map<string, ExpandedNodeInfo>
  /** execId -> индекс виджета -> имя входа (для override по виджету). */
  widgetMap: Map<string, Record<number, string>>
  excludedExecIds: string[]
}

export interface ExpandOptions {
  /** Переопределения входов по execId: имя входа -> значение (линк [id, slot] или литерал). */
  overrides?: Map<string, Record<string, unknown>>
  /** Принудительный режим ноды по execId (0 = активна, 2 = mute, 4 = bypass). */
  modeOverrides?: Map<string, number>
}

const PRIMITIVE_WIDGET_TYPES = new Set(['INT', 'FLOAT', 'STRING', 'BOOLEAN', 'COMBO'])
const FRONTEND_ONLY_TYPES = new Set(['MarkdownNote', 'Note'])

function normalizeLinks(
  links: RawGraph['links'] | undefined
): Map<number, RawLink> {
  const map = new Map<number, RawLink>()
  for (const l of links ?? []) {
    if (Array.isArray(l)) {
      map.set(l[0], {
        id: l[0],
        origin_id: l[1],
        origin_slot: l[2],
        target_id: l[3],
        target_slot: l[4],
        type: l[5],
      })
    } else {
      map.set(l.id, l)
    }
  }
  return map
}

function typeMatches(a: string, b: string): boolean {
  if (a === '*' || b === '*') return true
  const as = a.split(',').map((s) => s.trim())
  const bs = new Set(b.split(',').map((s) => s.trim()))
  return as.some((t) => bs.has(t))
}

function isWidgetSpec(spec: unknown): boolean {
  if (Array.isArray(spec)) {
    if (Array.isArray(spec[0])) return true
    return typeof spec[0] === 'string' && PRIMITIVE_WIDGET_TYPES.has(spec[0])
  }
  return typeof spec === 'string' && PRIMITIVE_WIDGET_TYPES.has(spec)
}

function orderedSpecInputs(
  objectInfo: ObjectInfo,
  classType: string
): [string, unknown][] {
  const spec = objectInfo[classType]?.input
  if (!spec) return []
  const ordered: [string, unknown][] = []
  const inputOrder = (spec as { input_order?: unknown }).input_order
  // ComfyUI thật: input_order là {required: [...], optional: [...]}.
  if (inputOrder && typeof inputOrder === 'object' && !Array.isArray(inputOrder)) {
    const io = inputOrder as { required?: unknown; optional?: unknown }
    const pushOrdered = (rec: Record<string, unknown> | undefined, names: unknown) => {
      if (!rec) return
      const list = Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string' && n in rec) : []
      for (const name of list) ordered.push([name, rec[name]])
      for (const [name, s2] of Object.entries(rec)) {
        if (!list.includes(name)) ordered.push([name, s2])
      }
    }
    pushOrdered(spec.required as Record<string, unknown> | undefined, io.required)
    pushOrdered(spec.optional as Record<string, unknown> | undefined, io.optional)
    return ordered
  }
  if (Array.isArray(inputOrder)) {
    const all: Record<string, unknown> = {
      ...(spec.required ?? {}),
      ...(spec.optional ?? {}),
    }
    for (const name of inputOrder) {
      if (typeof name === 'string' && name in all) ordered.push([name, all[name]])
    }
    for (const [name, s] of Object.entries(all)) {
      if (!ordered.some(([n]) => n === name)) ordered.push([name, s])
    }
    return ordered
  }
  if (spec.required) ordered.push(...Object.entries(spec.required))
  if (spec.optional) ordered.push(...Object.entries(spec.optional))
  return ordered
}

/** Карта имя входа -> значение виджета (только незалинкованные входы) + индекс->имя. */
function widgetValuesForNode(
  node: RawNode,
  objectInfo: ObjectInfo
): { values: Map<string, unknown>; indexToName: Record<number, string> } {
  const values = new Map<string, unknown>()
  const indexToName: Record<number, string> = {}
  const widgets = node.widgets_values ?? []
  const graphInputs = new Map((node.inputs ?? []).map((i) => [i.name, i]))
  const ordered = orderedSpecInputs(objectInfo, node.type)

  if (ordered.length === 0) {
    // Нет spec в object_info: виджеты — входы графа с widget или примитивным типом, по порядку.
    let wi = 0
    for (const inp of node.inputs ?? []) {
      const isWidget = Boolean(inp.widget) || PRIMITIVE_WIDGET_TYPES.has(inp.type)
      if (!isWidget) continue
      if (wi >= widgets.length) break
      if (inp.link == null) {
        indexToName[wi] = inp.name
        values.set(inp.name, widgets[wi])
      }
      wi++
    }
    return { values, indexToName }
  }

  // Gán theo kiểu dữ liệu thay vì thứ tự thuần: danh mục spec đôi khi ít/
  // nhiều hơn một ô so với widgets_values của file UI, gán theo thứ tự sẽ
  // trượt mọi giá trị sau điểm lệch. Căn chỉnh (alignment) tối ưu điểm khớp
  // kiểu: ô số nhận số, ô chọn nhận giá trị trong danh sách, giá trị thừa
  // bỏ qua, ô không khớp để trống cho server dùng mặc định.
  const specWidgets = ordered
    .filter(([, s]) => isWidgetSpec(s))
    .map(([name, s]) => ({ name, kind: widgetKind(s), options: comboOptionsOf(s) }))
  const compat = (w: { kind: string; options: string[] | null }, v: unknown): number => {
    if (v === null || v === undefined) return 1
    switch (w.kind) {
      case 'BOOLEAN':
        return typeof v === 'boolean' ? 3 : -1
      case 'INT':
        return typeof v === 'number' ? (Number.isInteger(v) ? 3 : 1) : -1
      case 'FLOAT':
        return typeof v === 'number' ? 3 : -1
      case 'STRING':
        return typeof v === 'string' ? 2 : -1
      case 'COMBO': {
        if (typeof v !== 'string') return -1
        const options = w.options ?? []
        if (options.includes(v)) return 3
        // Tên trần và tên có đuôi .safetensors là một (combo RefMod).
        const stem = (x: string) => x.replace(/\.[a-z0-9]+$/i, '')
        if (options.some((o) => stem(o) === stem(v))) return 3
        // Combo file: file vừa upload chưa có trong danh sách vẫn hợp lệ.
        const fileLike =
          options.some((o) => /\.(png|jpe?g|webp|gif|safetensors|ckpt|pt|bin|mp4|mov|wav|mp3|flac)$/i.test(o)) ||
          /\.(png|jpe?g|webp|gif|safetensors|ckpt|pt|bin|mp4|mov|wav|mp3|flac)$/i.test(v)
        return fileLike ? 1 : -1
      }
      default:
        return 0
    }
  }
  const S = specWidgets.length
  const V = widgets.length
  const dp: number[][] = Array.from({ length: S + 1 }, () => new Array(V + 1).fill(-Infinity))
  dp[S][V] = 0
  for (let i = S; i >= 0; i--) {
    for (let j = V; j >= 0; j--) {
      if (i === S && j === V) continue
      let best = -Infinity
      if (i < S && j < V) {
        const c = compat(specWidgets[i], widgets[j])
        if (c >= 0) best = Math.max(best, c + dp[i + 1][j + 1])
      }
      if (j < V) best = Math.max(best, -1 + dp[i][j + 1]) // bỏ qua giá trị thừa
      if (i < S) best = Math.max(best, -2 + dp[i + 1][j]) // bỏ qua ô spec
      dp[i][j] = best
    }
  }
  let i = 0
  let j = 0
  while (i < S || j < V) {
    if (i < S && j < V) {
      const c = compat(specWidgets[i], widgets[j])
      if (c >= 0 && dp[i][j] === c + dp[i + 1][j + 1]) {
        const name = specWidgets[i].name
        const linked = graphInputs.get(name)?.link != null
        if (!linked && widgets[j] !== null && widgets[j] !== undefined) {
          indexToName[j] = name
          values.set(name, widgets[j])
        }
        i++
        j++
        continue
      }
    }
    if (j < V && dp[i][j] === -1 + dp[i][j + 1]) {
      j++
      continue
    }
    i++
  }
  repairComboWidgets(values, ordered, widgets)
  // Ô bắt buộc không được trống: ComfyUI từ chối prompt thiếu required input.
  const requiredNames = new Set(Object.keys(objectInfo[node.type]?.input?.required ?? {}))
  for (const w of specWidgets) {
    if (!requiredNames.has(w.name) || values.has(w.name)) continue
    if (graphInputs.get(w.name)?.link != null) continue
    const spec = ordered.find(([n]) => n === w.name)?.[1]
    const def =
      Array.isArray(spec) && spec[1] && typeof spec[1] === 'object'
        ? (spec[1] as { default?: unknown }).default
        : undefined
    if (def !== undefined) values.set(w.name, def)
    else if (w.kind === 'COMBO') values.set(w.name, (w.options ?? [])[0] ?? '')
    else if (w.kind === 'BOOLEAN') values.set(w.name, false)
    else if (w.kind === 'INT' || w.kind === 'FLOAT') values.set(w.name, 0)
    else if (w.kind === 'STRING') values.set(w.name, '')
  }
  return { values, indexToName }
}

/**
 * Thứ tự widget trong spec đôi khi lệch một vị trí so với widgets_values
 * của file UI (vd graph_preset nhận số 1 thay vì 'constant'). Ô combo nào
 * nhận giá trị ngoài danh sách thì tìm giá trị đúng trong widgets_values
 * của chính node đó và gán lại.
 */
function widgetKind(spec: unknown): string {
  if (Array.isArray(spec)) {
    if (Array.isArray(spec[0])) return 'COMBO'
    return String(spec[0])
  }
  return String(spec)
}

function comboOptionsOf(spec: unknown): string[] | null {
  if (!Array.isArray(spec)) return null
  if (Array.isArray(spec[0])) return spec[0] as string[]
  if (spec[0] === 'COMBO' && spec[1] && typeof spec[1] === 'object') {
    return ((spec[1] as { options?: string[] }).options ?? []) as string[]
  }
  return null
}

function repairComboWidgets(
  values: Map<string, unknown>,
  ordered: [string, unknown][],
  widgets: unknown[],
): void {
  const comboOptions = (spec: unknown): string[] | null => {
    if (!Array.isArray(spec)) return null
    if (Array.isArray(spec[0])) return spec[0] as string[]
    if (spec[0] === 'COMBO' && spec[1] && typeof spec[1] === 'object') {
      return ((spec[1] as { options?: string[] }).options ?? []) as string[]
    }
    return null
  }
  const usedByCombo = new Set<unknown>()
  const combos: { name: string; options: string[] }[] = []
  for (const [name, spec] of ordered) {
    const options = comboOptions(spec)
    if (!options) continue
    // Combo file (ảnh/model/audio): giá trị hợp lệ là file vừa upload, có thể
    // chưa nằm trong danh sách lúc convert — không tự chữa các ô này.
    if (options.some((o) => /\.(png|jpe?g|webp|gif|safetensors|ckpt|pt|bin|mp4|mov|wav|mp3|flac)$/i.test(o))) continue
    combos.push({ name, options })
    const v = values.get(name)
    if (typeof v === 'string' && options.includes(v)) usedByCombo.add(v)
  }
  for (const { name, options } of combos) {
    const v = values.get(name)
    if (typeof v === 'string' && options.includes(v)) continue
    const candidate = widgets.find(
      (w) => typeof w === 'string' && options.includes(w) && !usedByCombo.has(w),
    )
    if (candidate !== undefined) {
      values.set(name, candidate)
      usedByCombo.add(candidate)
    } else if (options.length > 0) {
      values.set(name, options[0])
    }
  }
}

/** Tên input widget thứ `index` của một class type theo /object_info (dự phòng khi node bị bypass ở lượt convert đầu). */
export function widgetInputName(objectInfo: ObjectInfo, classType: string, index: number): string | undefined {
  const ordered = orderedSpecInputs(objectInfo, classType)
  const widgets = ordered.filter(([, s]) => isWidgetSpec(s))
  return widgets[index]?.[0]
}

interface Scope {
  nodes: Map<number, RawNode>
  links: Map<number, RawLink>
  prefix: string
  scopePath: string[]
  inputNodeId: number
  outputNodeId: number
  /** Разрешённые входы подграфа по индексу определения (только для подграф-скоупов). */
  instanceInputs: Map<number, ResolvedValue> | null
}

export function expandGraphToApi(
  graph: RawGraph,
  objectInfo: ObjectInfo,
  opts?: ExpandOptions
): ExpandResult {
  const definitions = new Map<string, SubgraphDef>()
  for (const def of graph.definitions?.subgraphs ?? []) definitions.set(def.id, def)

  const modeOverrides = opts?.modeOverrides ?? new Map<string, number>()
  const overrides = opts?.overrides ?? new Map<string, Record<string, unknown>>()

  const rootScope: Scope = {
    nodes: new Map((graph.nodes ?? []).map((n) => [n.id, n])),
    links: normalizeLinks(graph.links),
    prefix: '',
    scopePath: [],
    inputNodeId: -10,
    outputNodeId: -20,
    instanceInputs: null,
  }

  const subScopeCache = new Map<string, Scope>()
  const widgetCache = new Map<string, ReturnType<typeof widgetValuesForNode>>()

  const execIdOf = (scope: Scope, node: RawNode) => `${scope.prefix}${node.id}`
  const modeOf = (scope: Scope, node: RawNode) =>
    modeOverrides.get(execIdOf(scope, node)) ?? node.mode ?? 0

  function widgetsOf(scope: Scope, node: RawNode) {
    const id = execIdOf(scope, node)
    let w = widgetCache.get(id)
    if (!w) {
      w = widgetValuesForNode(node, objectInfo)
      widgetCache.set(id, w)
    }
    return w
  }

  /** Является ли вход определения подграфа виджетным (promoted widget). */
  function defInputIsWidget(def: SubgraphDef, defInputIndex: number): boolean {
    const defInput = def.inputs[defInputIndex]
    const links = normalizeLinks(def.links)
    for (const linkId of defInput.linkIds ?? []) {
      const link = links.get(linkId)
      if (!link) continue
      const target = def.nodes.find((n) => n.id === link.target_id)
      const targetInput = target?.inputs?.[link.target_slot]
      if (targetInput?.widget) return true
      if (targetInput && PRIMITIVE_WIDGET_TYPES.has(targetInput.type)) return true
    }
    return PRIMITIVE_WIDGET_TYPES.has(defInput.type)
  }

  function subScopeFor(scope: Scope, instance: RawNode, def: SubgraphDef): Scope {
    const execId = execIdOf(scope, instance)
    const cached = subScopeCache.get(execId)
    if (cached) return cached

    const sub: Scope = {
      nodes: new Map(def.nodes.map((n) => [n.id, n])),
      links: normalizeLinks(def.links),
      prefix: `${execId}:`,
      scopePath: [...scope.scopePath, execId],
      inputNodeId: def.inputNode?.id ?? -10,
      outputNodeId: def.outputNode?.id ?? -20,
      instanceInputs: new Map(),
    }
    subScopeCache.set(execId, sub)

    // Разрешить входы экземпляра: линк в родительском скоупе побеждает виджет.
    let widgetIdx = 0
    const widgetIndexByDefInput = new Map<number, number>()
    def.inputs.forEach((_, k) => {
      if (defInputIsWidget(def, k)) widgetIndexByDefInput.set(k, widgetIdx++)
    })
    def.inputs.forEach((defInput, k) => {
      const instInput = (instance.inputs ?? []).find((i) => i.name === defInput.name)
      let resolved: ResolvedValue
      if (instInput && instInput.link != null) {
        resolved = resolveLinkOrigin(scope, instInput.link, new Set())
      } else if (widgetIndexByDefInput.has(k)) {
        const wv = (instance.widgets_values ?? [])[widgetIndexByDefInput.get(k)!]
        resolved = wv === undefined ? undefined : { kind: 'value', value: wv }
      }
      sub.instanceInputs!.set(k, resolved)
    })
    return sub
  }

  function resolveLinkOrigin(scope: Scope, linkId: number, seen: Set<string>): ResolvedValue {
    const link = scope.links.get(linkId)
    if (!link) return undefined
    if (link.origin_id === scope.inputNodeId) {
      return scope.instanceInputs?.get(link.origin_slot)
    }
    const origin = scope.nodes.get(link.origin_id)
    if (!origin) return undefined
    return resolveOutput(scope, origin, link.origin_slot, seen)
  }

  function resolveInput(
    scope: Scope,
    node: RawNode,
    input: RawInput,
    seen: Set<string>
  ): ResolvedValue {
    if (input.link != null) return resolveLinkOrigin(scope, input.link, seen)
    const w = widgetsOf(scope, node)
    if (w.values.has(input.name)) return { kind: 'value', value: w.values.get(input.name) }
    return undefined
  }

  function resolveOutput(
    scope: Scope,
    node: RawNode,
    slot: number,
    seen: Set<string>
  ): ResolvedValue {
    const key = `${execIdOf(scope, node)}#${slot}`
    if (seen.has(key)) return undefined
    seen.add(key)
    const mode = modeOf(scope, node)
    if (mode === 2) return undefined
    if (FRONTEND_ONLY_TYPES.has(node.type)) return undefined

    if (mode === 4) {
      const outType = node.outputs?.[slot]?.type
      if (!outType) return undefined
      const match = (node.inputs ?? []).find((i) => typeMatches(i.type, outType))
      if (!match) return undefined
      return resolveInput(scope, node, match, seen)
    }

    if (node.type === 'Reroute') {
      const inp = node.inputs?.[0]
      return inp ? resolveInput(scope, node, inp, seen) : undefined
    }

    const def = definitions.get(node.type)
    if (def) {
      const sub = subScopeFor(scope, node, def)
      const outDef = def.outputs[slot]
      const linkId = outDef?.linkIds?.[0]
      if (linkId == null) return undefined
      const link = sub.links.get(linkId)
      if (!link) return undefined
      const origin = sub.nodes.get(link.origin_id)
      if (!origin) return undefined
      return resolveOutput(sub, origin, link.origin_slot, seen)
    }

    return { kind: 'link', execId: execIdOf(scope, node), slot }
  }

  // --- Сбор кандидатов -----------------------------------------------------
  interface Candidate {
    scope: Scope
    node: RawNode
    execId: string
    inputs: Record<string, unknown>
    linkRefs: string[]
  }
  const candidates = new Map<string, Candidate>()
  const nodesInfo = new Map<string, ExpandedNodeInfo>()
  const widgetMap = new Map<string, Record<number, string>>()
  const excluded: string[] = []

  function isOutputNode(classType: string): boolean {
    const info = objectInfo[classType] as { output_node?: boolean } | undefined
    if (info && typeof info.output_node === 'boolean') return info.output_node
    return /^(Save|Preview)/.test(classType)
  }

  function collectScope(scope: Scope) {
    // Ноды без единого линка в скоупе не влияют на выход.
    const linkedIds = new Set<number>()
    for (const link of scope.links.values()) {
      linkedIds.add(link.origin_id)
      linkedIds.add(link.target_id)
    }
    for (const node of scope.nodes.values()) {
      const execId = execIdOf(scope, node)
      const mode = modeOf(scope, node)
      if (FRONTEND_ONLY_TYPES.has(node.type) || node.type === 'Reroute') {
        excluded.push(execId)
        continue
      }
      if (mode === 2 || mode === 4) {
        excluded.push(execId)
        continue
      }
      const def = definitions.get(node.type)
      if (def) {
        collectScope(subScopeFor(scope, node, def))
        continue
      }
      if (!linkedIds.has(node.id) && !isOutputNode(node.type)) {
        excluded.push(execId)
        continue
      }

      const inputs: Record<string, unknown> = {}
      const linkRefs: string[] = []
      const seenNames = new Set<string>()
      const applyResolved = (name: string, r: ResolvedValue) => {
        if (!r) return
        if (r.kind === 'link') {
          inputs[name] = [r.execId, r.slot]
          linkRefs.push(r.execId)
        } else {
          inputs[name] = r.value
        }
      }
      // Входы из графа (линки + autogrow).
      for (const inp of node.inputs ?? []) {
        seenNames.add(inp.name)
        applyResolved(inp.name, resolveInput(scope, node, inp, new Set()))
      }
      // Чистые виджеты из spec, которых нет в inputs графа.
      const w = widgetsOf(scope, node)
      for (const [name, value] of w.values) {
        if (!seenNames.has(name)) inputs[name] = value
      }
      widgetMap.set(execId, w.indexToName)

      candidates.set(execId, { scope, node, execId, inputs, linkRefs })
      nodesInfo.set(execId, {
        execId,
        classType: node.type,
        title: node.title ?? '',
        nodeId: node.id,
        scopePath: scope.scopePath,
      })
    }
  }
  collectScope(rootScope)

  // --- Обрезка до замыкания выходных нод ----------------------------------
  const keep = new Set<string>()
  const queue: string[] = []
  for (const c of candidates.values()) {
    if (isOutputNode(c.node.type)) queue.push(c.execId)
  }
  if (queue.length === 0) {
    for (const c of candidates.values()) keep.add(c.execId)
  } else {
    while (queue.length > 0) {
      const id = queue.pop()!
      if (keep.has(id)) continue
      keep.add(id)
      const c = candidates.get(id)
      if (c) for (const ref of c.linkRefs) queue.push(ref)
    }
  }

  const api: ApiPrompt = {}
  for (const c of candidates.values()) {
    if (!keep.has(c.execId)) {
      excluded.push(c.execId)
      nodesInfo.delete(c.execId)
      continue
    }
    const inputs = { ...c.inputs }
    const ov = overrides.get(c.execId)
    if (ov) for (const [k, v] of Object.entries(ov)) inputs[k] = v
    api[c.execId] = {
      class_type: c.node.type,
      inputs,
      _meta: { title: c.node.title ?? c.node.type },
    }
  }

  return { api, nodes: nodesInfo, widgetMap, excludedExecIds: excluded }
}
