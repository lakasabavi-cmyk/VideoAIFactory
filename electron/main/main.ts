import { app, BrowserWindow, ipcMain } from 'electron'
import path from 'node:path'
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
import { listProjects, loadProject, saveProject } from './projectStore'
import { loadSettings, saveSettings, type VideoAppSettings } from './settings'

let win: BrowserWindow | null = null
let runner: PipelineRunner | null = null
let currentState: ProjectState | null = null

function emitState(state: ProjectState) {
  currentState = state
  win?.webContents.send('runner:state', state)
}

function getRunner(): PipelineRunner {
  if (!runner) {
    runner = new PipelineRunner(createAgent(loadSettings().agent), (e) => emitState(e.state))
  }
  return runner
}

function newProjectId(): string {
  return `prj-${Date.now().toString(36)}`
}

function registerIpc() {
  ipcMain.handle('settings:get', () => loadSettings())
  ipcMain.handle('settings:save', (_e, s: VideoAppSettings) => {
    const saved = saveSettings(s)
    setMainLang(saved.language)
    runner = null // agent config có thể đã đổi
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
      // Chạy nền; UI nhận tiến trình qua sự kiện runner:state.
      void getRunner()
        .runTextPipeline(state)
        .catch((err) => {
          log('error', `Pipeline lỗi: ${err instanceof Error ? err.message : String(err)}`)
          emitState({ ...state, runStatus: 'error', pauseReason: String(err) })
        })
      return state
    }
  )

  ipcMain.handle('project:list', () => listProjects())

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
    void getRunner().resumeProject(st).catch((err) => log('error', String(err)))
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
  log('info', `LAFDEV AI VIDEO TOOL ${app.getVersion()} khởi động`)
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
