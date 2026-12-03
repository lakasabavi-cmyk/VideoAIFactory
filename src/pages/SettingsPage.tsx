import { useEffect, useState } from 'react'
import { api, type SettingsDto } from '../lib/api'
import { setLang, t } from '../lib/i18n'

const MODEL_PRESETS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite']

export function SettingsPage() {
  const [s, setS] = useState<SettingsDto | null>(null)
  const [saved, setSaved] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  useEffect(() => {
    api.getSettings().then(setS)
  }, [])
  if (!s) return <div className="p-6">...</div>

  const num = (v: string) => Number(v) || 0
  const setAgent = (patch: Partial<SettingsDto['agent']>) => {
    setS({ ...s, agent: { ...s.agent, ...patch } })
    setSaved(false)
    setTestResult(null)
  }
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <section className="rounded-2xl bg-slate-900 p-5">
        <h2 className="mb-4 text-lg font-semibold">{t('API Agent')}</h2>
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              ['gemini', 'Gemini', t('Agent thật — gợi ý ý tưởng, viết kịch bản và prompt')],
              ['stub', t('Agent mẫu'), t('Dữ liệu giả để xem giao diện, không cần key')],
            ] as const
          ).map(([id, name, desc]) => (
            <button
              key={id}
              onClick={() => setAgent({ providerId: id })}
              className={`rounded-xl border p-3 text-left ${s.agent.providerId === id ? 'border-teal-500 bg-teal-950' : 'border-slate-700 bg-slate-800 hover:border-slate-500'}`}
            >
              <div className="font-semibold">{name}</div>
              <div className="mt-1 text-xs text-slate-400">{desc}</div>
            </button>
          ))}
        </div>

        {s.agent.providerId === 'gemini' && (
          <>
            <label className="mt-4 block space-y-1">
              <span className="text-sm text-slate-400">{t('API key')}</span>
              <div className="flex gap-2">
                <input
                  type={showKey ? 'text' : 'password'}
                  className="w-full rounded-lg bg-slate-800 p-2"
                  value={s.agent.apiKey}
                  onChange={(e) => setAgent({ apiKey: e.target.value })}
                  placeholder="AIza…"
                  autoComplete="off"
                />
                <button className="shrink-0 rounded-lg bg-slate-800 px-3 text-sm" onClick={() => setShowKey(!showKey)}>
                  {showKey ? t('Ẩn') : t('Hiện')}
                </button>
              </div>
              <span className="block text-xs text-slate-500">{t('Lấy key miễn phí tại aistudio.google.com/apikey — key chỉ lưu trên máy này')}</span>
            </label>
            <label className="mt-3 block space-y-1">
              <span className="text-sm text-slate-400">{t('Model')}</span>
              <select
                className="w-full rounded-lg bg-slate-800 p-2"
                value={MODEL_PRESETS.includes(s.agent.model) ? s.agent.model : '__custom'}
                onChange={(e) => {
                  if (e.target.value !== '__custom') setAgent({ model: e.target.value })
                }}
              >
                {MODEL_PRESETS.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
                <option value="__custom">{t('Model khác…')}</option>
              </select>
              {!MODEL_PRESETS.includes(s.agent.model) && (
                <input className="mt-2 w-full rounded-lg bg-slate-800 p-2" value={s.agent.model} onChange={(e) => setAgent({ model: e.target.value })} />
              )}
            </label>
            <label className="mt-3 block space-y-1">
              <span className="text-sm text-slate-400">API URL</span>
              <input className="w-full rounded-lg bg-slate-800 p-2" value={s.agent.apiUrl} onChange={(e) => setAgent({ apiUrl: e.target.value })} />
            </label>
          </>
        )}

        <div className="mt-4 flex items-center gap-3">
          <button
            className="rounded-lg bg-slate-700 px-4 py-2 font-medium disabled:opacity-50"
            disabled={testing}
            onClick={async () => {
              setTesting(true)
              setTestResult(null)
              try {
                setTestResult(await api.testAgent(s.agent))
              } catch (e) {
                setTestResult({ ok: false, message: e instanceof Error ? e.message : String(e) })
              } finally {
                setTesting(false)
              }
            }}
          >
            {testing ? t('Đang kiểm tra…') : t('Kiểm tra kết nối')}
          </button>
          {testResult && (
            <span className={`text-sm ${testResult.ok ? 'text-teal-400' : 'text-red-400'}`}>
              {testResult.ok ? '✓ ' : '✗ '}{testResult.message}
            </span>
          )}
        </div>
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
