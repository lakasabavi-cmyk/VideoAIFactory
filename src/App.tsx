import { useEffect, useState } from 'react'
import { api } from './lib/api'
import { setLang, t } from './lib/i18n'
import { IdeaPage } from './pages/IdeaPage'
import { ProgressPage } from './pages/ProgressPage'
import { ResultPage } from './pages/ResultPage'
import { SettingsPage } from './pages/SettingsPage'

type Tab = 'idea' | 'progress' | 'result' | 'settings'

export default function App() {
  const [tab, setTab] = useState<Tab>('idea')
  const [projectId, setProjectId] = useState<string | null>(null)
  const [version, setVersion] = useState('')

  useEffect(() => {
    api.getSettings().then((s) => setLang(s.language)).catch(() => undefined)
    api.appVersion().then(setVersion).catch(() => undefined)
  }, [])

  const tabs: { id: Tab; label: string }[] = [
    { id: 'idea', label: t('Ý tưởng') },
    { id: 'progress', label: t('Tiến trình') },
    { id: 'result', label: t('Kết quả') },
    { id: 'settings', label: t('Cài đặt') },
  ]

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="flex items-center justify-between border-b border-slate-800 px-6 py-3">
        <div className="font-bold">LAFDEV AI VIDEO TOOL</div>
        <div className="text-xs text-slate-500">{version}</div>
      </header>
      <nav className="flex gap-2 px-6 pt-4">
        {tabs.map((x) => (
          <button
            key={x.id}
            onClick={() => setTab(x.id)}
            className={`rounded-lg px-4 py-2 ${tab === x.id ? 'bg-teal-600' : 'bg-slate-800'}`}
          >
            {x.label}
          </button>
        ))}
      </nav>
      {tab === 'idea' && (
        <IdeaPage
          onStarted={(id) => {
            setProjectId(id)
            setTab('progress')
          }}
        />
      )}
      {tab === 'progress' && <ProgressPage projectId={projectId} />}
      {tab === 'result' && <ResultPage projectId={projectId} />}
      {tab === 'settings' && <SettingsPage />}
    </div>
  )
}
