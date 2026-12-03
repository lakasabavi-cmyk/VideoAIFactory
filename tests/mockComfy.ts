/**
 * Mock ComfyUI server cho test: /object_info, /upload/image, /prompt,
 * /history, /queue, /view, /interrupt, /free, /system_stats.
 * Sinh output thật bằng ffmpeg lavfi (video testsrc2 + audio sine khi có thoại,
 * ảnh PNG) để runner chạy đầu-cuối thật trên file thật.
 */
import { createServer, type Server } from 'node:http'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { buildMockObjectInfo } from './fixtures/objectInfo'

export interface MockSubmission {
  promptId: string
  kind: 'video' | 'image' | 'refmod' | 'other'
  api: Record<string, { class_type: string; inputs: Record<string, unknown> }>
  cancelled: boolean
}

export interface MockComfy {
  url: string
  submissions: MockSubmission[]
  uploads: Map<string, Buffer>
  refmods: string[]
  interruptCount: number
  close: () => Promise<void>
}

export interface MockOptions {
  outDir: string
  videoDelayMs?: number
  imageDelayMs?: number
  extractSingleImage?: boolean
  ffmpeg?: string
}

function runFfmpeg(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { maxBuffer: 16 * 1024 * 1024 }, (err) => (err ? reject(err) : resolve()))
  })
}

function aspectSize(aspect: string): { w: number; h: number } {
  if (aspect.startsWith('9:16')) return { w: 176, h: 312 }
  if (aspect.startsWith('16:9')) return { w: 312, h: 176 }
  if (aspect.startsWith('3:4')) return { w: 240, h: 320 }
  if (aspect.startsWith('4:5')) return { w: 240, h: 300 }
  if (aspect.startsWith('4:3')) return { w: 320, h: 240 }
  return { w: 240, h: 240 }
}

function parseMultipart(body: Buffer, contentType: string): { filename: string; data: Buffer } | null {
  const m = /boundary=(.+)$/.exec(contentType)
  if (!m) return null
  const boundary = Buffer.from(`--${m[1]}`)
  const parts: Buffer[] = []
  let idx = body.indexOf(boundary)
  while (idx >= 0) {
    const next = body.indexOf(boundary, idx + boundary.length)
    if (next < 0) break
    parts.push(body.subarray(idx + boundary.length, next))
    idx = next
  }
  for (const part of parts) {
    const headerEnd = part.indexOf('\r\n\r\n')
    if (headerEnd < 0) continue
    const header = part.subarray(0, headerEnd).toString('utf8')
    const fm = /filename="([^"]+)"/.exec(header)
    if (!fm) continue
    let data = part.subarray(headerEnd + 4)
    if (data.length >= 2 && data[data.length - 2] === 13 && data[data.length - 1] === 10) data = data.subarray(0, data.length - 2)
    return { filename: fm[1], data: Buffer.from(data) }
  }
  return null
}

export async function startMockComfy(opts: MockOptions): Promise<MockComfy> {
  const ffmpeg = opts.ffmpeg ?? 'ffmpeg'
  const submissions: MockSubmission[] = []
  const uploads = new Map<string, Buffer>()
  const refmods: string[] = []
  const completed = new Map<string, Record<string, unknown>>()
  let interruptCount = 0

  await mkdir(opts.outDir, { recursive: true })

  async function genVideo(api: MockSubmission['api'], outPath: string): Promise<void> {
    // thời lượng: node PrimitiveFloat trong subgraph (execId chứa ':') value = giây
    let seconds = 2
    let aspect = '9:16'
    let seed = 1
    let dialogue = false
    let firstFrameName: string | null = null
    for (const node of Object.values(api)) {
      if (node.class_type === 'PrimitiveFloat' && typeof node.inputs.value === 'number') seconds = node.inputs.value
      if (node.class_type === 'ResolutionSelector' && typeof node.inputs.aspect_ratio === 'string') aspect = node.inputs.aspect_ratio
      if (node.class_type === 'SeedNode' && typeof node.inputs.seed === 'number') seed = node.inputs.seed
      if (typeof node.inputs.prompt === 'string' && node.inputs.prompt.includes('says in Vietnamese')) dialogue = true
      if (node.class_type === 'LoadImage' && typeof node.inputs.image === 'string' && node.inputs.image.includes('_first')) firstFrameName = node.inputs.image
    }
    const frames = Math.max(24, Math.round(seconds * 24))
    const { w, h } = aspectSize(aspect)
    const hue = seed % 360
    const firstBytes = firstFrameName ? uploads.get(firstFrameName) : undefined
    const args: string[] = ['-y', '-v', 'error']
    let filter: string
    if (firstBytes) {
      const tmpPng = join(opts.outDir, `tmp_first_${randomUUID()}.png`)
      await writeFile(tmpPng, firstBytes)
      args.push('-loop', '1', '-i', tmpPng, '-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=24`)
      filter = `[0:v]scale=${w}:${h},fps=24,trim=end_frame=3,setpts=N/24/TB,hue=h=${hue}[a];[1:v]trim=end_frame=${frames - 3},setpts=N/24/TB,hue=h=${hue}[b];[a][b]concat=n=2:v=1:a=0[v]`
    } else {
      args.push('-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=24`)
      filter = `[0:v]trim=end_frame=${frames},setpts=N/24/TB,hue=h=${hue}[v]`
    }
    if (dialogue) {
      args.push('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000')
      const audioIdx = firstBytes ? 2 : 1
      args.push('-filter_complex', `${filter};[${audioIdx}:a]atrim=end=${frames / 24}[a]`, '-map', '[v]', '-map', '[a]', '-c:a', 'aac')
    } else {
      args.push('-filter_complex', filter, '-map', '[v]')
    }
    args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '24', outPath)
    await mkdir(dirname(outPath), { recursive: true })
    await runFfmpeg(ffmpeg, args)
  }

  async function genImage(api: MockSubmission['api'], outPath: string): Promise<void> {
    let aspect = '3:4'
    let seed = 1
    for (const node of Object.values(api)) {
      if (node.class_type === 'ResolutionSelector' && typeof node.inputs.aspect_ratio === 'string') aspect = node.inputs.aspect_ratio
      if (node.class_type === 'RandomNoise' && typeof node.inputs.noise_seed === 'number') seed = node.inputs.noise_seed
    }
    const { w, h } = aspectSize(aspect)
    await mkdir(dirname(outPath), { recursive: true })
    await runFfmpeg(ffmpeg, [
      '-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=1`,
      '-vf', `hue=h=${seed % 360}`, '-frames:v', '1', outPath,
    ])
  }

  function splitPrefix(prefix: string): { filename: string; subfolder: string } {
    const idx = prefix.lastIndexOf('/')
    const base = idx >= 0 ? prefix.slice(idx + 1) : prefix
    const subfolder = idx >= 0 ? prefix.slice(0, idx) : ''
    return { filename: `${base}_00001`, subfolder }
  }

  async function completeSubmission(sub: MockSubmission): Promise<void> {
    if (sub.cancelled) return
    const outputs: Record<string, unknown> = {}
    if (sub.kind === 'video') {
      for (const [execId, node] of Object.entries(sub.api)) {
        if (node.class_type !== 'SaveVideo') continue
        const prefix = String(node.inputs.filename_prefix ?? 'video')
        const { filename, subfolder } = splitPrefix(prefix)
        const rel = join(subfolder, `${filename}.mp4`)
        await genVideo(sub.api, join(opts.outDir, rel))
        outputs[execId] = { videos: [{ filename: `${filename}.mp4`, subfolder, type: 'output' }] }
      }
    } else if (sub.kind === 'image') {
      for (const [execId, node] of Object.entries(sub.api)) {
        if (node.class_type !== 'SaveImage') continue
        const prefix = String(node.inputs.filename_prefix ?? 'image')
        const { filename, subfolder } = splitPrefix(prefix)
        const rel = join(subfolder, `${filename}.png`)
        await genImage(sub.api, join(opts.outDir, rel))
        outputs[execId] = { images: [{ filename: `${filename}.png`, subfolder, type: 'output' }] }
      }
    } else if (sub.kind === 'refmod') {
      for (const [execId, node] of Object.entries(sub.api)) {
        if (/refmod/i.test(node.class_type) && /extract/i.test(node.class_type)) {
          const name = String(node.inputs.name ?? 'subject1')
          const file = `${name}.safetensors`
          if (!refmods.includes(file)) refmods.push(file)
          outputs[execId] = { refmods: [{ filename: file, subfolder: '', type: 'output' }] }
        }
      }
    }
    if (!sub.cancelled) completed.set(sub.promptId, outputs)
  }

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const sendJson = (code: number, body: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const readBody = (): Promise<Buffer> =>
      new Promise((resolve) => {
        const chunks: Buffer[] = []
        req.on('data', (c) => chunks.push(c as Buffer))
        req.on('end', () => resolve(Buffer.concat(chunks)))
      })

    try {
      if (url.pathname === '/system_stats') {
        return sendJson(200, { system: { os: 'mock' }, devices: [{ name: 'Mock GPU', type: 'cuda', index: 0, vram_total: 8589934592, vram_free: 4294967296 }] })
      }
      if (url.pathname === '/object_info') {
        return sendJson(200, buildMockObjectInfo({ refmodFiles: refmods, extractSingleImage: opts.extractSingleImage }))
      }
      if (url.pathname === '/queue') {
        const running = submissions.filter((s) => !s.cancelled && !completed.has(s.promptId)).map((s) => [0, s.promptId, s.api, {}, []])
        return sendJson(200, { queue_running: running, queue_pending: [] })
      }
      if (url.pathname.startsWith('/history/')) {
        const id = decodeURIComponent(url.pathname.slice('/history/'.length))
        const outputs = completed.get(id)
        if (!outputs) return sendJson(200, {})
        const sub = submissions.find((s) => s.promptId === id)
        return sendJson(200, { [id]: { prompt: sub?.api ?? {}, outputs, status: { status_str: 'success', completed: true, messages: [] } } })
      }
      if (url.pathname === '/history') return sendJson(200, {})
      if (url.pathname === '/view') {
        const filename = url.searchParams.get('filename') ?? ''
        const subfolder = url.searchParams.get('subfolder') ?? ''
        const filePath = join(opts.outDir, subfolder, filename)
        const data = await readFile(filePath)
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
        return res.end(data)
      }
      if (url.pathname === '/upload/image' && req.method === 'POST') {
        const body = await readBody()
        const parsed = parseMultipart(body, req.headers['content-type'] ?? '')
        if (!parsed) return sendJson(400, { error: 'multipart parse failed' })
        uploads.set(parsed.filename, parsed.data)
        return sendJson(200, { name: parsed.filename, subfolder: '', type: 'input' })
      }
      if (url.pathname === '/prompt' && req.method === 'POST') {
        const body = JSON.parse((await readBody()).toString('utf8')) as { prompt: MockSubmission['api'] }
        const api = body.prompt
        const info = buildMockObjectInfo({ refmodFiles: refmods, extractSingleImage: opts.extractSingleImage })
        // validate như ComfyUI thật: class types, link refs, required input
        // có mặt, FLOAT/INT là số, combo thuộc danh sách (tên trần ~ có đuôi).
        const stemOf = (x: string) => x.replace(/\.[a-z0-9]+$/i, '')
        for (const [execId, node] of Object.entries(api)) {
          if (!(node.class_type in info)) return sendJson(400, { error: { message: `unknown class_type ${node.class_type} at ${execId}` } })
          const spec = (info[node.class_type] as { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }).input
          const allSpec: Record<string, unknown> = { ...(spec?.required ?? {}), ...(spec?.optional ?? {}) }
          for (const reqName of Object.keys(spec?.required ?? {})) {
            if (!(reqName in node.inputs)) {
              return sendJson(400, { error: { message: `node ${execId} — Required input is missing — input ${reqName}` } })
            }
          }
          for (const [k, v] of Object.entries(node.inputs)) {
            if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'number') {
              if (!(v[0] in api)) return sendJson(400, { error: { message: `dangling link ${execId}.${k} -> ${v[0]}` } })
              continue
            }
            const s2 = allSpec[k]
            if (!Array.isArray(s2)) continue
            const type = Array.isArray(s2[0]) ? 'COMBO' : String(s2[0])
            if ((type === 'FLOAT' || type === 'INT') && typeof v !== 'number') {
              return sendJson(400, { error: { message: `node ${execId} — Failed to convert an input value to a ${type} value — input ${k} — nhận: ${JSON.stringify(v)}` } })
            }
            if (type === 'COMBO') {
              const options = (Array.isArray(s2[0]) ? (s2[0] as string[]) : ((s2[1] as { options?: string[] })?.options ?? [])) as string[]
              const fileLike = options.some((o) => /\.(png|jpe?g|webp|safetensors)$/i.test(o))
              const ok =
                typeof v === 'string' &&
                (options.includes(v) || options.some((o) => stemOf(o) === stemOf(v)) || (fileLike && /\.(png|jpe?g|webp|safetensors)$/i.test(v)))
              if (!ok) return sendJson(400, { error: { message: `node ${execId} — Value not in list — input ${k} — nhận: ${JSON.stringify(v)}` } })
            }
          }
        }
        const types = Object.values(api).map((n) => n.class_type)
        const kind: MockSubmission['kind'] = types.includes('SaveVideo')
          ? 'video'
          : types.includes('SaveImage')
            ? 'image'
            : types.some((t) => /refmod/i.test(t) && /extract/i.test(t))
              ? 'refmod'
              : 'other'
        const promptId = randomUUID()
        const sub: MockSubmission = { promptId, kind, api, cancelled: false }
        submissions.push(sub)
        const delay = kind === 'video' ? (opts.videoDelayMs ?? 30) : kind === 'image' ? (opts.imageDelayMs ?? 20) : 10
        setTimeout(() => void completeSubmission(sub), delay)
        return sendJson(200, { prompt_id: promptId, number: submissions.length, node_errors: {} })
      }
      if (url.pathname === '/interrupt' && req.method === 'POST') {
        interruptCount++
        for (const s of submissions) if (!completed.has(s.promptId)) s.cancelled = true
        return sendJson(200, {})
      }
      if (url.pathname === '/free' && req.method === 'POST') return sendJson(200, {})
      return sendJson(404, { error: 'not found' })
    } catch (e) {
      return sendJson(500, { error: e instanceof Error ? e.message : String(e) })
    }
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  return {
    url: `http://127.0.0.1:${port}`,
    submissions,
    uploads,
    refmods,
    get interruptCount() {
      return interruptCount
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
