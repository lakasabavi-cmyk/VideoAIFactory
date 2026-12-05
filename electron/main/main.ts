import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, protocol, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  IdeaSuggestion,
  ProjectParams,
  ProjectState,
} from '../../src/lib/pipeline/types'
import { createAgent } from './agent'
import { initAgentCache } from './agentCache'
import { AgentUsageTracker } from './agentUsage'
import {
  addCharacter,
  deleteCharacter,
  initCharacterStore,
  listDatasheetImages,
  loadRegistry,
  modelFileFromPath,
  updateCharacter,
} from './characterStore'
import { getStatus } from './comfy'
import { getGpuStats } from './gpustats'
import { setMainLang } from './i18n'
import { initLogger, log } from './logger'
import { PipelineRunner } from './pipelineRunner'
import { MotionTestRunner } from './motionTestRunner'
import { initMotionTestStore, motionTestsDir } from './motionTestStore'
import type { MotionSize, MotionTestInput } from '../../src/lib/pipeline/motionTest'
import { loadTrendSlice } from './trendSliceLoader'
import {
  initProjectStore,
  listProjects,
  loadProject,
  projectDir,
  projectsRoot,
  saveProject,
} from './projectStore'
import { loadSettings, saveSettings, type VideoAppSettings } from './settings'

let win: BrowserWindow | null = null
let runner: PipelineRunner | null = null
let motionRunner: MotionTestRunner | null = null
let currentState: ProjectState | null = null
/** Đo token Agent dùng chung: runner rút số liệu vào từng project. */
const usageTracker = new AgentUsageTracker()

function emitState(state: ProjectState) {
  currentState = state
  win?.webContents.send('runner:state', state)
}

function workflowsDir(): string {
  return path.join(app.getAppPath(), 'workflows')
}

function getRunner(): PipelineRunner {
  if (!runner) {
    runner = new PipelineRunner({
      agent: createAgent(loadSettings().agent, { usage: usageTracker }),
      settings: () => loadSettings(),
      gpu: async () => {
        const g = await getGpuStats().catch(() => null)
        return g ? { tempC: g.tempC, utilPercent: g.utilPercent } : null
      },
      workflowsDir: workflowsDir(),
      userDataDir: app.getPath('userData'),
      onEvent: (e) => emitState(e.state),
      usage: usageTracker,
    })
  }
  return runner
}

function getMotionRunner(): MotionTestRunner {
  if (!motionRunner) {
    motionRunner = new MotionTestRunner({
      agent: createAgent(loadSettings().agent, { usage: usageTracker }),
      usage: usageTracker,
      settings: () => loadSettings(),
      gpu: async () => {
        const g = await getGpuStats().catch(() => null)
        return g ? { tempC: g.tempC, utilPercent: g.utilPercent } : null
      },
      workflowsDir: workflowsDir(),
      onEvent: (state) => win?.webContents.send('motion:state', state),
    })
  }
  return motionRunner
}

function newProjectId(): string {
  return `prj-${Date.now().toString(36)}`
}

function startRun(state: ProjectState) {
  void getRunner()
    .runProject(state)
    .catch((err) => {
      log('error', `Pipeline lỗi: ${err instanceof Error ? err.message : String(err)}`)
      emitState({ ...state, runStatus: 'error', pauseReason: String(err) })
    })
}

function registerIpc() {
  ipcMain.handle('settings:get', () => loadSettings())
  ipcMain.handle('settings:save', (_e, s: VideoAppSettings) => {
    const saved = saveSettings(s)
    setMainLang(saved.language)
    runner = null // agent/cài đặt có thể đã đổi
    motionRunner = null
    return saved
  })
  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.handle('agent:test', async (_e, cfg: VideoAppSettings['agent']) => {
    if (cfg.providerId === 'stub') return { ok: true, message: 'Agent mẫu sẵn sàng (không cần key).' }
    if (!cfg.apiKey.trim()) return { ok: false, message: 'Chưa nhập API key.' }
    if (cfg.providerId === 'meta') {
      try {
        const base = (cfg.apiUrl || 'https://api.meta.ai/v1').replace(/\/$/, '')
        const res = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
          body: JSON.stringify({
            model: cfg.model || 'muse-spark-1.3',
            messages: [{ role: 'user', content: 'Trả lời đúng một chữ: OK' }],
            reasoning_effort: 'minimal',
          }),
          signal: AbortSignal.timeout(30000),
        })
        if (res.ok) return { ok: true, message: `Kết nối Meta Model API OK — ${cfg.model || 'muse-spark-1.3'}` }
        return { ok: false, message: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` }
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) }
      }
    }
    const tryModel = async (model: string) => {
      const res = await fetch(`${cfg.apiUrl.replace(/\/$/, '')}/models/${model}`, {
        headers: { 'x-goog-api-key': cfg.apiKey },
        signal: AbortSignal.timeout(15000),
      })
      if (res.ok) {
        const data = (await res.json()) as { displayName?: string }
        return { ok: true as const, name: data.displayName ?? model }
      }
      return { ok: false as const, status: res.status, body: (await res.text()).slice(0, 200) }
    }
    try {
      const primary = await tryModel(cfg.model)
      if (primary.ok) return { ok: true, message: `Kết nối OK — ${primary.name}` }
      if (primary.status === 503 || primary.status === 404 || primary.status === 429) {
        const fallback = await tryModel('gemini-3.5-flash-lite')
        if (fallback.ok) {
          return {
            ok: true,
            message: `Model chính đang quá tải (HTTP ${primary.status}), model dự phòng OK — ${fallback.name}. App sẽ tự dùng dự phòng khi cần.`,
          }
        }
        return { ok: false, message: `HTTP ${primary.status}: ${primary.body}` }
      }
      return { ok: false, message: `HTTP ${primary.status}: ${primary.body}` }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('agent:suggest', async (_e, params: ProjectParams) => {
    const settings = loadSettings()
    const agent = createAgent(settings.agent, { usage: usageTracker })
    // Step 1 đọc lát cắt kho trend (Trend Collector) thay vì Agent tự tìm:
    // app lấy ứng viên từ kho, Agent chỉ phân tích khoảng trống + góc làm.
    const trends = await loadTrendSlice(settings.trendSlicePath, settings.trendSliceLimit)
    if (trends) {
      log('info', `Step 1: dùng lát cắt kho trend (${trends.trends.length} trend, nguồn ${trends.generatedFrom || 'kho'})`)
    } else if (settings.trendSlicePath?.trim()) {
      log('warn', 'Step 1: không đọc được lát cắt kho trend — lùi về Agent tự tìm như cũ')
    }
    return agent.suggestIdeas(params, trends)
  })

  ipcMain.handle('characters:list', async () => {
    return loadRegistry().characters
  })

  ipcMain.handle('characters:update', async (_e, id: string, patch: Record<string, unknown>) => {
    return updateCharacter(id, patch as never)
  })

  ipcMain.handle('characters:add', async (_e, input: Record<string, unknown>) => {
    return addCharacter(input as never)
  })

  ipcMain.handle('characters:delete', async (_e, id: string) => {
    return deleteCharacter(id)
  })

  // Duyệt file model (RefMod/LoRA): mở hộp thoại hệ điều hành lọc
  // .safetensors, bắt đầu ở thư mục duyệt lần trước; trả tên file chính
  // xác + đường dẫn đầy đủ. Hủy hộp thoại → null.
  ipcMain.handle('characters:pick-model', async (_e, kind: 'refmod' | 'lora') => {
    const settings = loadSettings()
    const startDir = settings.browseDirs?.[kind] ?? ''
    const opts: Electron.OpenDialogOptions = {
      title: kind === 'refmod' ? 'Chọn file RefMod' : 'Chọn file LoRA',
      properties: ['openFile'],
      filters: [{ name: 'Model (.safetensors)', extensions: ['safetensors'] }],
      defaultPath: startDir && fs.existsSync(startDir) ? startDir : undefined,
    }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || result.filePaths.length === 0) return null
    const fullPath = result.filePaths[0]
    saveSettings({ ...settings, browseDirs: { ...settings.browseDirs, [kind]: path.dirname(fullPath) } })
    return { fileName: modelFileFromPath(fullPath), fullPath }
  })

  // Duyệt thư mục datasheet: trả thư mục + danh sách ảnh trong đó
  // (png/jpg/webp, sắp xếp tự nhiên) để UI lưu vào bản ghi nhân vật.
  ipcMain.handle('characters:pick-datasheet', async () => {
    const settings = loadSettings()
    const startDir = settings.browseDirs?.datasheet ?? ''
    const opts: Electron.OpenDialogOptions = {
      title: 'Chọn thư mục chứa ảnh datasheet',
      properties: ['openDirectory'],
      defaultPath: startDir && fs.existsSync(startDir) ? startDir : undefined,
    }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || result.filePaths.length === 0) return null
    const folder = result.filePaths[0]
    saveSettings({ ...settings, browseDirs: { ...settings.browseDirs, datasheet: folder } })
    return { folder, files: listDatasheetImages(folder) }
  })

  ipcMain.handle('project:set-character', async (_e, projectId: string, characterId: string | null) => {
    const st = loadProject(projectId)
    if (!st) return null
    return getRunner().setCharacter(st, characterId)
  })

  ipcMain.handle(
    'ref:upload',
    async (_e, name: string, base64: string, role: 'character' | 'product' | 'setting') => {
      const dir = path.join(app.getPath('userData'), 'ref-staging')
      fs.mkdirSync(dir, { recursive: true })
      const safe = name.replace(/[^\w.\-]+/g, '_')
      const file = path.join(dir, `${Date.now()}-${safe}`)
      fs.writeFileSync(file, Buffer.from(base64, 'base64'))
      return { id: `ref-${Date.now()}`, name, role, file }
    }
  )

  ipcMain.handle('comfy:refmods', async () => {
    const { listRefmodsWithRetry } = await import('./refmodList')
    return listRefmodsWithRetry(loadSettings().comfyUrl)
  })

  ipcMain.handle(
    'project:approve-run',
    async (
      _e,
      params: ProjectParams,
      ideaText: string,
      source: 'agent' | 'user',
      grounded?: boolean,
      mode?: 'manual' | 'auto',
      ideas?: IdeaSuggestion[],
      chosenIdeaIndex?: number,
      step1?: { startedAt: string; finishedAt: string; tool?: string }
    ) => {
      const now = new Date().toISOString()
      const projectId = newProjectId()
      // Ảnh tham chiếu người dùng tải lên: chép từ staging vào thư mục project.
      if (params.referenceImages?.length) {
        const refsDir = path.join(projectDir(projectId), 'refs')
        fs.mkdirSync(refsDir, { recursive: true })
        params = {
          ...params,
          referenceImages: params.referenceImages.map((r) => {
            const dest = path.join(refsDir, path.basename(r.file))
            if (fs.existsSync(r.file)) fs.copyFileSync(r.file, dest)
            return { ...r, file: `refs/${path.basename(r.file)}` }
          }),
        }
      }
      const state: ProjectState = {
        projectId,
        createdAt: now,
        updatedAt: now,
        params,
        idea: { text: ideaText, source, grounded },
        stage: 'script',
        runStatus: 'running',
        mode: mode ?? 'manual',
        approvedSteps: [],
        ideas,
        chosenIdeaIndex,
        stepTimings: step1
          ? { step1: { startedAt: step1.startedAt, finishedAt: step1.finishedAt, percent: 100, tool: step1.tool } }
          : undefined,
        shots: [],
        batches: [],
        currentBatchIndex: 0,
        shotStates: {},
        gpuBusySecThisSession: 0,
        warnings: [],
      }
      saveProject(state)
      emitState(state)
      startRun(state)
      return state
    }
  )

  ipcMain.handle('project:approve-stage', async (_e, projectId: string, step?: string) => {
    const st = loadProject(projectId)
    if (!st) return null
    void getRunner().approveStage(st, step)
    return st
  })
  ipcMain.handle('project:regenerate-datasheet-angle', async (_e, projectId: string, angle: string) => {
    const st = loadProject(projectId)
    if (!st) return null
    void getRunner().regenerateDatasheetAngle(st, angle)
    return st
  })
  ipcMain.handle('project:redo-stage', async (_e, projectId: string, step: string) => {
    const st = loadProject(projectId)
    if (!st) return null
    void getRunner().redoStage(st, step)
    return st
  })
  ipcMain.handle('project:update-shot', async (_e, projectId: string, shotId: string, patch: { promptH3?: string }) => {
    const st = loadProject(projectId)
    if (!st) return null
    return getRunner().updateShot(st, shotId, patch)
  })
  ipcMain.handle('project:update-front-prompt', async (_e, projectId: string, text: string) => {
    const st = loadProject(projectId)
    if (!st) return null
    return getRunner().updateFrontPrompt(st, text)
  })
  ipcMain.handle('project:update-keyframe-prompt', async (_e, projectId: string, shotId: string, kind: 'first' | 'last', text: string) => {
    const st = loadProject(projectId)
    if (!st) return null
    return getRunner().updateKeyframePrompt(st, shotId, kind, text)
  })
  ipcMain.handle('project:set-mode', async (_e, projectId: string, mode: 'manual' | 'auto') => {
    const st = loadProject(projectId)
    if (!st) return null
    void getRunner().setMode(st, mode)
    return st
  })

  ipcMain.handle('project:list', () => listProjects())
  ipcMain.handle('project:delete-all', () => {
    // Bấm AI gợi ý ý tưởng: xóa hẳn mọi task cũ, bắt đầu lượt mới sạch.
    if (currentState) {
      getRunner().stop(currentState)
      currentState = null
    }
    for (const st of listProjects()) {
      fs.rmSync(projectDir(st.projectId), { recursive: true, force: true })
    }
    return listProjects()
  })

  ipcMain.handle('project:delete', (_e, projectId: string) => {
    if (currentState?.projectId === projectId) {
      getRunner().stop(currentState)
      currentState = null
    }
    fs.rmSync(projectDir(projectId), { recursive: true, force: true })
    return listProjects()
  })
  ipcMain.handle('project:get', (_e, projectId: string) => loadProject(projectId))
  ipcMain.handle('project:open-folder', async (_e, projectId: string) => {
    await shell.openPath(projectDir(projectId))
  })
  ipcMain.handle('project:open-file', async (_e, projectId: string, relFile: string) => {
    const p = path.join(projectDir(projectId), relFile)
    if (fs.existsSync(p)) await shell.openPath(p)
  })

  ipcMain.handle('runner:pause', (_e, projectId: string) => {
    const st = currentState?.projectId === projectId ? currentState : loadProject(projectId)
    if (!st) return null
    return getRunner().pause(st)
  })
  ipcMain.handle('runner:stop', (_e, projectId: string) => {
    const st = currentState?.projectId === projectId ? currentState : loadProject(projectId)
    if (!st) return null
    return getRunner().stop(st)
  })
  ipcMain.handle('runner:resume', async (_e, projectId: string) => {
    const st = loadProject(projectId)
    if (!st) return null
    startRun(st)
    return st
  })

  // Tải video/ảnh tham chiếu động tác cho tab Test động tác: lưu vào
  // staging, tính băm nội dung (khóa đệm Agent) và trả bản ghi tham chiếu.
  ipcMain.handle('motion:upload-reference', async (_e, name: string, base64: string) => {
    const ext = name.toLowerCase().split('.').pop() ?? ''
    const videoExts: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }
    const imageExts: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }
    const mime = videoExts[ext] ?? imageExts[ext]
    if (!mime) throw new Error('File tham chiếu động tác chỉ nhận video mp4/webm/mov hoặc ảnh jpg/png.')
    const buf = Buffer.from(base64, 'base64')
    if (buf.length > 20 * 1024 * 1024) {
      throw new Error('File tham chiếu động tác quá lớn (trên 20MB). Hãy cắt ngắn video tham chiếu rồi tải lại.')
    }
    const dir = path.join(app.getPath('userData'), 'motion-ref-staging')
    fs.mkdirSync(dir, { recursive: true })
    const safe = name.replace(/[^\w.\-]+/g, '_')
    const file = path.join(dir, `${Date.now()}-${safe}`)
    fs.writeFileSync(file, buf)
    const { createHash } = await import('node:crypto')
    return {
      id: `mref-${Date.now()}`,
      name,
      kind: videoExts[ext] ? 'video' : 'image',
      mime,
      file,
      sizeBytes: buf.length,
      hash: createHash('sha256').update(buf).digest('hex').slice(0, 16),
    }
  })

  ipcMain.handle('motion:list', async () => getMotionRunner().state())
  ipcMain.handle('motion:start', async (_e, input: MotionTestInput, freshPrompts?: boolean) => {
    return getMotionRunner().startBatch(input, { freshPrompts })
  })
  ipcMain.handle('motion:stop', async () => getMotionRunner().stop())
  ipcMain.handle('motion:delete', async (_e, id: string) => getMotionRunner().deleteItem(id))
  ipcMain.handle('motion:stitch', async (_e, ids: string[]) => getMotionRunner().stitch(ids))
  ipcMain.handle('motion:update-prompt', async (_e, id: string, prompt: string) => {
    return getMotionRunner().updatePrompt(id, prompt)
  })
  ipcMain.handle('motion:rerun', async (_e, id: string, size: MotionSize, prompt?: string) => {
    return getMotionRunner().rerunHighRes(id, size, prompt)
  })

  ipcMain.handle('gpu:stats', async () => {
    const g = await getGpuStats().catch(() => null)
    return g ? { tempC: g.tempC, utilPercent: g.utilPercent } : null
  })
  ipcMain.handle('comfy:status', async () => {
    const s = await getStatus(loadSettings().comfyUrl).catch(() => null)
    return s
      ? { online: s.online, running: s.running, pending: s.pending }
      : { online: false, running: 0, pending: 0 }
  })
}

// Bài học từ PictureFactory/RoboCleaner: app tiện ích nhỏ, render phần mềm
// là đủ; tắt tăng tốc phần cứng để loại hẳn tiến trình GPU của Chromium —
// trên máy người dùng tiến trình đó từng crash liên tục. Gọi trước khi app ready.
app.disableHardwareAcceleration()

// Giao thức media:// phục vụ file trong thư mục project cho UI (video master,
// ảnh datasheet/keyframe): media://<projectId>/<đường dẫn tương đối>.
protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, stream: true } },
])

/** Icon app + taskbar: đọc assets/icon3.ico (bản LED) hoặc icon.png/icon2.png nếu có. */
function appIcon(): Electron.NativeImage | undefined {
  const candidates = ['icon3.ico', 'icon-v3.ico', 'icon.png', 'icon-v3.png', 'icon2.png', 'icon.ico']
  for (const name of candidates) {
    const p = path.join(app.getAppPath(), 'assets', name)
    try {
      if (!fs.existsSync(p)) continue
      const img = nativeImage.createFromBuffer(fs.readFileSync(p))
      if (!img.isEmpty()) return img
    } catch {
      // thử ứng viên tiếp theo
    }
  }
  return undefined
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    backgroundColor: '#020617',
    icon: appIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  const devUrl = process.env.VITE_DEV_SERVER_URL ?? (!app.isPackaged ? 'http://localhost:5173' : undefined)
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(path.join(__dirname, '../app/index.html'))
  }
}

app.whenReady().then(() => {
  initLogger(app.getPath('userData'))
  const settings = loadSettings()
  setMainLang(settings.language)
  initProjectStore(settings.projectsDir?.trim() || path.join(app.getPath('userData'), 'projects'))
  initCharacterStore(app.getPath('userData'))
  initMotionTestStore(app.getPath('userData'))
  initAgentCache(path.join(app.getPath('userData'), 'agent-cache'))
  log('info', `LAFDEV AI VIDEO TOOL ${app.getVersion()} khởi động`)

  protocol.handle('media', async (request) => {
    try {
      const url = new URL(request.url)
      const projectId = url.hostname
      const rel = decodeURIComponent(url.pathname.replace(/^\//, ''))
      // Tab Test động tác: media://motion-tests/<batchId>/<id>.mp4
      const root =
        projectId === 'motion-tests'
          ? path.resolve(motionTestsDir())
          : path.resolve(projectsRoot(), projectId)
      const filePath = path.resolve(root, rel)
      if (!filePath.startsWith(root) || !fs.existsSync(filePath)) {
        return new Response('Not found', { status: 404 })
      }
      // Phục vụ Range để nút play/tua của thẻ video chạy được (net.fetch
      // file:// bỏ qua Range khiến Chromium không phát được mp4).
      const stat = fs.statSync(filePath)
      const ext = path.extname(filePath).toLowerCase()
      const contentType =
        ext === '.mp4' ? 'video/mp4' : ext === '.webm' ? 'video/webm' : ext === '.mov' ? 'video/quicktime' : ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/octet-stream'
      const range = request.headers.get('range')
      const toWebStream = (nodeStream: fs.ReadStream) =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            nodeStream.on('data', (chunk) => controller.enqueue(new Uint8Array(chunk as Buffer)))
            nodeStream.on('end', () => controller.close())
            nodeStream.on('error', (err) => controller.error(err))
          },
          cancel() {
            nodeStream.destroy()
          },
        })
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range)
        const start = m && m[1] ? Number(m[1]) : 0
        const end = m && m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1
        if (start > end || start >= stat.size) {
          return new Response('Range Not Satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${stat.size}` } })
        }
        return new Response(toWebStream(fs.createReadStream(filePath, { start, end })), {
          status: 206,
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(end - start + 1),
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
          },
        })
      }
      return new Response(toWebStream(fs.createReadStream(filePath)), {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(stat.size),
          'Accept-Ranges': 'bytes',
        },
      })
    } catch {
      return new Response('Error', { status: 500 })
    }
  })

  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
