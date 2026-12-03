import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { progressPercent } from '../lib/pipeline/state'
import type { ProjectState } from '../lib/pipeline/types'

export function ProgressPage({ projectId }: { projectId: string | null }) {
  const [state, setState] = useState<ProjectState | null>(null)
  const [gpu, setGpu] = useState<{ tempC: number; utilPercent: number } | null>(null)

  useEffect(() => {
    api.listProjects().then((list) => {
      const found = projectId ? list.find((p) => p.projectId === projectId) : list[0]
      if (found) setState(found)
    })
    const off = api.onState((s) => {
      if (!projectId || s.projectId === projectId) setState(s)
    })
    const timer = setInterval(() => api.gpuStats().then(setGpu).catch(() => setGpu(null)), 3000)
    return () => {
      off()
      clearInterval(timer)
    }
  }, [projectId])

  if (!state) return <div className="p-6">{t('Chưa có project nào')}</div>

  const pct = progressPercent(state)
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <div className="rounded-2xl bg-slate-900 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{state.script?.title ?? state.idea.text.slice(0, 60)}</h2>
          <span className="rounded-full bg-slate-800 px-3 py-1 text-sm">
            {state.runStatus === 'running' ? t('Đang chạy') : state.runStatus === 'paused' ? t('Đang tạm dừng') : state.runStatus === 'done' ? t('Hoàn thành') : state.runStatus}
          </span>
        </div>
        <div className="mt-3 h-3 overflow-hidden rounded-full bg-slate-800">
          <div className="h-full bg-teal-500" style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-2 text-sm text-slate-400">
          {pct}% · Batch {Math.min(state.currentBatchIndex + 1, Math.max(1, state.batches.length))}/{state.batches.length}
          {gpu && ` · GPU ${gpu.tempC}°C · ${gpu.utilPercent}%`}
        </div>
        {state.pauseReason && <div className="mt-2 text-sm text-amber-400">{state.pauseReason}</div>}
        <div className="mt-4 flex gap-2">
          <button onClick={() => api.pause(state.projectId)} className="rounded-lg bg-amber-600 px-4 py-2">{t('Tạm dừng')}</button>
          <button onClick={() => api.resume(state.projectId)} className="rounded-lg bg-teal-600 px-4 py-2">{t('Chạy tiếp')}</button>
          <button onClick={() => api.stopNow(state.projectId)} className="rounded-lg bg-red-700 px-4 py-2">{t('Dừng ngay')}</button>
        </div>
      </div>

      <div className="rounded-2xl bg-slate-900 p-5">
        {state.batches.map((b, bi) => (
          <div key={b.id} className="mb-3">
            <div className="font-semibold">Batch {bi + 1} · {b.estimatedMinutes} {t('phút render ước lượng')}</div>
            <div className="mt-1 flex flex-wrap gap-2">
              {b.shotIds.map((id) => {
                const st = state.shotStates[id]
                return (
                  <span key={id} className={`rounded px-2 py-1 text-xs ${st?.status === 'done' ? 'bg-teal-700' : st?.status === 'running' ? 'bg-amber-600' : 'bg-slate-800'}`}>
                    {id} · {st?.status ?? 'pending'}
                  </span>
                )
              })}
            </div>
          </div>
        ))}
        {state.warnings.length > 0 && (
          <div className="mt-3 rounded-lg bg-amber-900/50 p-3 text-sm">
            <div className="font-semibold">{t('Cảnh báo')}</div>
            {state.warnings.map((w, i) => (
              <div key={i}>· {w}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
