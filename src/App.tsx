import { useEffect, useState } from 'react'
import { api } from './lib/api'
import { setLang, t } from './lib/i18n'
import { IdeaPage } from './pages/IdeaPage'
import { ProgressPage } from './pages/ProgressPage'
import { ResultPage } from './pages/ResultPage'
import { SettingsPage } from './pages/SettingsPage'

type Tab = 'workshop' | 'settings'

export default function App() {
  const [tab, setTab] = useState<Tab>('workshop')
  const [projectId, setProjectId] = useState<string | null>(null)
  const [version, setVersion] = useState('')
  const [gpu, setGpu] = useState<{ tempC: number; utilPercent: number } | null>(null)
  const [comfy, setComfy] = useState<{ online: boolean; running: number; pending: number } | null>(null)

  useEffect(() => {
    api.getSettings().then((s) => setLang(s.language)).catch(() => undefined)
    api.appVersion().then(setVersion).catch(() => undefined)
    const tick = () => {
      api.gpuStats().then(setGpu).catch(() => undefined)
      api.comfyStatus().then(setComfy).catch(() => undefined)
    }
    tick()
    const timer = setInterval(tick, 5000)
    return () => clearInterval(timer)
  }, [])

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-900 px-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-800 text-xs font-bold">LA</span>
          <span className="font-bold">LAFDEV AI VIDEO TOOL</span>
          <span className="text-xs text-slate-500">{version}</span>
        </div>
        <nav className="flex items-center gap-1">
          <button
            onClick={() => setTab('workshop')}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === 'workshop' ? 'bg-teal-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            {t('Xưởng tạo video')}
          </button>
          <button
            onClick={() => setTab('settings')}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === 'settings' ? 'bg-teal-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
          >
            {t('Cài đặt')}
          </button>
        </nav>
        <div className="ml-auto flex items-center gap-3 text-xs text-slate-300">
          {gpu && (
            <span>
              GPU {gpu.utilPercent}% · {gpu.tempC}°C
            </span>
          )}
          <span className={comfy?.online ? 'text-teal-400' : 'text-slate-500'}>
            ComfyUI {comfy?.online ? 'Online' : 'Offline'}
            {comfy?.online ? ` · ${comfy.running}/${comfy.pending}` : ''}
          </span>
        </div>
      </header>

      {tab === 'settings' ? (
        <main className="min-h-0 flex-1 overflow-y-auto">
          <SettingsPage />
        </main>
      ) : (
        <main className="flex min-h-0 flex-1 gap-2 p-2">
          <section className="flex w-60 shrink-0 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ProgressPage projectId={projectId} />
            </div>
          </section>
          <section className="flex w-[340px] shrink-0 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
            <div className="min-h-0 flex-1 overflow-y-auto">
              <IdeaPage onStarted={(id) => setProjectId(id)} />
            </div>
          </section>
          <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ResultPage projectId={projectId} />
            </div>
          </section>
        </main>
      )}
    </div>
  )
}
