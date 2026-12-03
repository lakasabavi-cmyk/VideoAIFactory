import { app, BrowserWindow, ipcMain, net, protocol, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  ProjectParams,
  ProjectState,
} from '../../src/lib/pipeline/types'
import { createAgent } from './agent'
import { getStatus } from './comfy'
import { getGpuStats } from './gpustats'
import { setMainLang } from './i18n'
import { initLogger, log } from './logger'
import { PipelineRunner } from './pipelineRunner'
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
let currentState: ProjectState | null = null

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
      agent: createAgent(loadSettings().agent),
      settings: () => loadSettings(),
      gpu: async () => {
        const g = await getGpuStats().catch(() => null)
        return g ? { tempC: g.tempC, utilPercent: g.utilPercent } : null
      },
      workflowsDir: workflowsDir(),
      onEvent: (e) => emitState(e.state),
    })
  }
  return runner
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
    return saved
  })
  ipcMain.handle('app:version', () => app.getVersion())

  ipcMain.handle('agent:test', async (_e, cfg: VideoAppSettings['agent']) => {
    if (cfg.providerId === 'stub') return { ok: true, message: 'Agent mẫu sẵn sàng (không cần key).' }
    if (!cfg.apiKey.trim()) return { ok: false, message: 'Chưa nhập API key.' }
    try {
      const res = await fetch(`${cfg.apiUrl.replace(/\/$/, '')}/models/${cfg.model}`, {
        headers: { 'x-goog-api-key': cfg.apiKey },
        signal: AbortSignal.timeout(15000),
      })
      if (res.ok) {
        const data = (await res.json()) as { displayName?: string }
        return { ok: true, message: `Kết nối OK — ${data.displayName ?? cfg.model}` }
      }
      const body = (await res.text()).slice(0, 200)
      return { ok: false, message: `HTTP ${res.status}: ${body}` }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('agent:suggest', async (_e, params: ProjectParams) => {
    const agent = createAgent(loadSettings().agent)
    return agent.suggestIdeas(params)
  })

  ipcMain.handle(
    'project:approve-run',
    async (
      _e,
      params: ProjectParams,
      ideaText: string,
      source: 'agent' | 'user',
      grounded?: boolean
    ) => {
      const now = new Date().toISOString()
      const state: ProjectState = {
        projectId: newProjectId(),
        createdAt: now,
        updatedAt: now,
        params,
        idea: { text: ideaText, source, grounded },
        stage: 'script',
        runStatus: 'running',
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

  ipcMain.handle('project:list', () => listProjects())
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

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    backgroundColor: '#020617',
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
  log('info', `LAFDEV AI VIDEO TOOL ${app.getVersion()} khởi động`)

  protocol.handle('media', async (request) => {
    try {
      const url = new URL(request.url)
      const projectId = url.hostname
      const rel = decodeURIComponent(url.pathname.replace(/^\//, ''))
      const root = path.resolve(projectsRoot(), projectId)
      const filePath = path.resolve(root, rel)
      if (!filePath.startsWith(root) || !fs.existsSync(filePath)) {
        return new Response('Not found', { status: 404 })
      }
      return net.fetch(pathToFileURL(filePath).toString())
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
