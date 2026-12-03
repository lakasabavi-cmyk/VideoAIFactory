import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { panelCls, panelHeadCls, panelTitleCls } from '../lib/ui'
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

  if (!state)
    return (
      <section className={`${panelCls} w-60 shrink-0`}>
        <div className={panelHeadCls}>
          <h2 className={panelTitleCls}>{t('Danh sách Task')}</h2>
        </div>
        <p className="px-3 py-4 text-xs leading-relaxed text-slate-500">{t('Chưa có project nào')}</p>
      </section>
    )

  const pct = progressPercent(state)
  return (
    <section className={`${panelCls} w-60 shrink-0`}>
      <div className={panelHeadCls}>
        <h2 className={panelTitleCls}>{t('Danh sách Task')}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="border-b border-slate-800/60 px-3 py-3">
        <div className="flex items-center justify-between">
          <h2 className="truncate text-sm font-semibold">{state.script?.title ?? state.idea.text.slice(0, 60)}</h2>
          <span className="shrink-0 text-[11px] font-medium text-emerald-400">
            {state.runStatus === 'running' ? t('Đang chạy') : state.runStatus === 'paused' ? t('Đang tạm dừng') : state.runStatus === 'done' ? t('Hoàn thành') : state.runStatus}
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
          <div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-2 text-sm text-slate-400">
          {pct}% · Batch {Math.min(state.currentBatchIndex + 1, Math.max(1, state.batches.length))}/{state.batches.length}
          {gpu && ` · GPU ${gpu.tempC}°C · ${gpu.utilPercent}%`}
        </div>
        {state.pauseReason && <div className="mt-2 text-sm text-amber-400">{state.pauseReason}</div>}
        <div className="mt-3 flex flex-wrap gap-1.5">
          <button onClick={() => api.pause(state.projectId)} className="rounded-md border border-amber-700 bg-amber-900/40 px-2.5 py-1.5 text-xs text-amber-300 hover:bg-amber-900/70">{t('Tạm dừng')}</button>
          <button onClick={() => api.resume(state.projectId)} className="rounded-md border border-emerald-700 bg-emerald-900/40 px-2.5 py-1.5 text-xs text-emerald-300 hover:bg-emerald-900/70">{t('Chạy tiếp')}</button>
          <button onClick={() => api.stopNow(state.projectId)} className="rounded-md border border-red-800 bg-red-950/60 px-2.5 py-1.5 text-xs text-red-300 hover:bg-red-900/60">{t('Dừng ngay')}</button>
        </div>
      </div>

      <div className="px-3 py-3">
        {state.batches.map((b, bi) => (
          <div key={b.id} className="mb-3">
            <div className="font-semibold">Batch {bi + 1} · {b.estimatedMinutes} {t('phút render ước lượng')}</div>
            <div className="mt-1 flex flex-wrap gap-2">
              {b.shotIds.map((id) => {
                const st = state.shotStates[id]
                return (
                  <span key={id} className={`rounded border px-2 py-1 text-[11px] ${st?.status === 'done' ? 'border-emerald-700 bg-emerald-900/40 text-emerald-300' : st?.status === 'running' ? 'border-amber-700 bg-amber-900/40 text-amber-300' : 'border-slate-700 bg-slate-800 text-slate-400'}`}>
                    {id} · {st?.status ?? 'pending'}
                  </span>
                )
              })}
            </div>
          </div>
        ))}
        {state.warnings.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-800 bg-amber-950/50 p-3 text-xs text-amber-200">
            <div className="font-semibold">{t('Cảnh báo')}</div>
            {state.warnings.map((w, i) => (
              <div key={i}>· {w}</div>
            ))}
          </div>
        )}
      </div>
      </div>
    </section>
  )
}
