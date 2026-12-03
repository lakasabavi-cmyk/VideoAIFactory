import { useEffect, useState } from 'react'
import { api, type SettingsDto } from '../lib/api'
import { setLang, t } from '../lib/i18n'

export function SettingsPage() {
  const [s, setS] = useState<SettingsDto | null>(null)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    api.getSettings().then(setS)
  }, [])
  if (!s) return <div className="p-6">...</div>

  const num = (v: string) => Number(v) || 0
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <section className="rounded-2xl bg-slate-900 p-5">
        <h2 className="mb-4 text-lg font-semibold">{t('Agent')}</h2>
        <label className="block space-y-1">
          <span className="text-sm text-slate-400">{t('Nhà cung cấp')}</span>
          <select
            className="w-full rounded-lg bg-slate-800 p-2"
            value={s.agent.providerId}
            onChange={(e) => setS({ ...s, agent: { ...s.agent, providerId: e.target.value as 'gemini' | 'stub' } })}
          >
            <option value="stub">Agent mẫu (stub)</option>
            <option value="gemini">Gemini</option>
          </select>
        </label>
        <label className="mt-3 block space-y-1">
          <span className="text-sm text-slate-400">{t('API key')}</span>
          <input type="password" className="w-full rounded-lg bg-slate-800 p-2" value={s.agent.apiKey} onChange={(e) => setS({ ...s, agent: { ...s.agent, apiKey: e.target.value } })} />
        </label>
        <label className="mt-3 block space-y-1">
          <span className="text-sm text-slate-400">{t('Model')}</span>
          <input className="w-full rounded-lg bg-slate-800 p-2" value={s.agent.model} onChange={(e) => setS({ ...s, agent: { ...s.agent, model: e.target.value } })} />
        </label>
      </section>

      <section className="rounded-2xl bg-slate-900 p-5">
        <h2 className="mb-4 text-lg font-semibold">ComfyUI</h2>
        <label className="block space-y-1">
          <span className="text-sm text-slate-400">{t('ComfyUI URL')}</span>
          <input className="w-full rounded-lg bg-slate-800 p-2" value={s.comfyUrl} onChange={(e) => setS({ ...s, comfyUrl: e.target.value })} />
        </label>
        <label className="mt-3 block space-y-1">
          <span className="text-sm text-slate-400">{t('Workflow 10Eros')}</span>
          <input className="w-full rounded-lg bg-slate-800 p-2" value={s.workflowPath} onChange={(e) => setS({ ...s, workflowPath: e.target.value })} placeholder="10eros_audio_refmod_goc_facefix_v3.json" />
        </label>
      </section>

      <section className="rounded-2xl bg-slate-900 p-5">
        <h2 className="mb-4 text-lg font-semibold">{t('Rule sức khỏe máy')}</h2>
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              ['maxContinuousMinutes', 'Render liên tục tối đa (phút)'],
              ['batchRestMinMinutes', 'Nghỉ giữa batch tối thiểu (phút)'],
              ['resumeBelowC', 'Chạy tiếp khi GPU dưới (°C)'],
              ['softPauseC', 'Ngưỡng nghỉ mềm (°C)'],
              ['hardStopC', 'Ngưỡng ngắt cứng (°C)'],
              ['sessionBudgetHours', 'Ngân sách phiên (giờ)'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="space-y-1">
              <span className="text-sm text-slate-400">{label}</span>
              <input
                type="number"
                className="w-full rounded-lg bg-slate-800 p-2"
                value={s.health[key]}
                onChange={(e) => setS({ ...s, health: { ...s.health, [key]: num(e.target.value) } })}
              />
            </label>
          ))}
        </div>
      </section>

      <section className="rounded-2xl bg-slate-900 p-5">
        <label className="block space-y-1">
          <span className="text-sm text-slate-400">{t('Ngôn ngữ')}</span>
          <select
            className="w-full rounded-lg bg-slate-800 p-2"
            value={s.language}
            onChange={(e) => {
              const language = e.target.value as 'vi' | 'en'
              setS({ ...s, language })
              setLang(language)
            }}
          >
            <option value="vi">Tiếng Việt</option>
            <option value="en">English</option>
          </select>
        </label>
      </section>

      <button
        className="w-full rounded-lg bg-teal-600 px-4 py-3 font-semibold"
        onClick={async () => {
          await api.saveSettings(s)
          setSaved(true)
        }}
      >
        {t('Lưu cài đặt')}{saved ? ' ✓' : ''}
      </button>
    </div>
  )
}
