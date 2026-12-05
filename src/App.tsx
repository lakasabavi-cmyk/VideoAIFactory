import { useEffect, useState } from 'react'
import { Bot, Clapperboard, Home, PersonStanding, Settings as SettingsIcon } from 'lucide-react'
import { api } from './lib/api'
import { setLang, t } from './lib/i18n'
import { IdeaPage } from './pages/IdeaPage'
import { ProgressPage } from './pages/ProgressPage'
import { ResultPage } from './pages/ResultPage'
import { SettingsPage } from './pages/SettingsPage'
import { MotionTestPage } from './pages/MotionTestPage'
import type { IdeaSuggestion, ProjectParams } from './lib/pipeline/types'
import { agentToolLabelForStep } from './lib/pipeline/stepModels'

type Page = 'workshop' | 'motion' | 'settings'

export default function App() {
  const [page, setPage] = useState<Page>('workshop')
  const [projectId, setProjectId] = useState<string | null>(null)
  const [selectedStep, setSelectedStep] = useState<string | null>(null)
  const [version, setVersion] = useState('')
  const [gpu, setGpu] = useState<{ tempC: number; utilPercent: number } | null>(null)
  const [comfy, setComfy] = useState<{ online: boolean; running: number; pending: number } | null>(null)
  const [agentLabel, setAgentLabel] = useState('')
  const [step1AgentLabel, setStep1AgentLabel] = useState('')
  // Dây chuyền thủ công: ý tưởng từ cột giữa chuyển sang cột phải để duyệt từng bước.
  const [flow, setFlow] = useState<{
    ideas: IdeaSuggestion[]
    ownIdea: string
    params: ProjectParams | null
    loading: boolean
    startedAt?: string
    finishedAt?: string
    error?: string
    tool?: string
  }>({ ideas: [], ownIdea: '', params: null, loading: false })

  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        setLang(s.language)
        setAgentLabel(agentToolLabelForStep('agent', s.agent))
        setStep1AgentLabel(agentToolLabelForStep('step1-ideas', s.agent))
      })
      .catch(() => undefined)
    api.appVersion().then(setVersion).catch(() => undefined)
    const tick = () => {
      api.gpuStats().then(setGpu).catch(() => undefined)
      api.comfyStatus().then(setComfy).catch(() => undefined)
    }
    tick()
    const timer = setInterval(tick, 5000)
    return () => clearInterval(timer)
  }, [page])

  const online = comfy?.online ?? false

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      {/* Header kiểu PictureFactory: logo + tab + GPU/ComfyUI + agent + cài đặt */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-900 px-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setPage('workshop')}
            title={t('Trang chủ — Xưởng tạo video')}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <Home size={18} />
          </button>
          <span className="text-sm font-bold">LAFDEV AI VIDEO TOOL</span>
          <span className="text-xs text-slate-500">{version}</span>
        </div>

        <nav className="flex items-center gap-1">
          <button
            onClick={() => setPage('workshop')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${
              page === 'workshop' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Clapperboard size={15} /> {t('Xưởng tạo video')}
          </button>
          <button
            onClick={() => setPage('motion')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${
              page === 'motion' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <PersonStanding size={15} /> {t('Test động tác')}
          </button>
        </nav>

        <div className="ml-auto flex items-center gap-3 text-xs text-slate-300">
          <span title={t('Tải GPU và nhiệt độ (nvidia-smi)')}>
            GPU{' '}
            <span className="font-semibold text-slate-100">
              {gpu ? `${gpu.utilPercent}% · ${gpu.tempC}°C` : '—'}
            </span>
          </span>
          <span
            title={online ? `ComfyUI Online — Agent: ${agentLabel}` : `ComfyUI Offline — Agent: ${agentLabel}`}
            className="flex items-center gap-1.5 rounded-md border border-slate-700 px-2 py-1 text-xs font-medium text-slate-100"
          >
            <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'bg-red-500'}`} />
            <Bot size={13} />
            {agentLabel || '—'}
          </span>
          <button
            onClick={() => setPage('settings')}
            title={t('Cài đặt')}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium ${
              page === 'settings' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <SettingsIcon size={15} /> {t('Cài đặt')}
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1">
        <div className={`h-full ${page === 'workshop' ? '' : 'hidden'}`}>
          <div className="flex h-full min-h-0 gap-3 p-3">
            <ProgressPage
              projectId={projectId}
              onSelectProject={setProjectId}
              onNewTask={() => {
                setProjectId(null)
                setSelectedStep(null)
              }}
              selectedStep={selectedStep}
              onSelectStep={setSelectedStep}
              flow={flow}
            />
            <IdeaPage
              onSuggestStart={(params) => {
                // Bấm AI gợi ý: xóa nội dung cột phải + xóa hẳn mọi task cũ, lượt mới sạch.
                setFlow({
                  ideas: [],
                  ownIdea: '',
                  params,
                  loading: true,
                  startedAt: new Date().toISOString(),
                  tool: step1AgentLabel || agentLabel || undefined,
                })
                setProjectId(null)
                void api.deleteAllProjects().catch(() => undefined)
              }}
              onIdeas={(ideas, params) => {
                setFlow((f) => ({ ...f, ideas, ownIdea: '', params, loading: false, finishedAt: new Date().toISOString() }))
                setProjectId(null)
              }}
              onSuggestError={(message) => {
                setFlow((f) => ({ ...f, loading: false, finishedAt: new Date().toISOString(), error: message }))
              }}
              onOwnIdea={(text, params) => {
                const now = new Date().toISOString()
                setFlow({ ideas: [], ownIdea: text, params, loading: false, startedAt: now, finishedAt: now, tool: 'Ý tưởng của bạn' })
                setProjectId(null)
              }}
            />
            <ResultPage
              projectId={projectId}
              selectedStep={selectedStep}
              flow={flow}
              onStarted={(id) => {
                setProjectId(id)
                setFlow({ ideas: [], ownIdea: '', params: null, loading: false })
              }}
            />
          </div>
        </div>
        <div className={`h-full ${page === 'motion' ? '' : 'hidden'}`}>
          <MotionTestPage />
        </div>
        <div className={`h-full overflow-y-auto ${page === 'settings' ? '' : 'hidden'}`}>
          <SettingsPage />
        </div>
      </main>
    </div>
  )
}
