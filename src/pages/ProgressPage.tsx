import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { panelCls, panelHeadCls, panelTitleCls } from '../lib/ui'
import { progressPercent } from '../lib/pipeline/state'
import type { ProjectState } from '../lib/pipeline/types'

function statusLabel(s: ProjectState): string {
  switch (s.runStatus) {
    case 'running':
      return t('Đang chạy')
    case 'paused':
      return t('Đang tạm dừng')
    case 'done':
      return t('Hoàn thành')
    case 'stopped':
      return t('Đã dừng')
    case 'error':
      return t('Lỗi')
    default:
      return s.runStatus
  }
}

function statusColor(s: ProjectState): string {
  switch (s.runStatus) {
    case 'running':
      return 'text-amber-400'
    case 'done':
      return 'text-emerald-400'
    case 'error':
      return 'text-red-400'
    default:
      return 'text-slate-400'
  }
}

function shotChipCls(status?: string): string {
  switch (status) {
    case 'done':
      return 'border-emerald-700 bg-emerald-900/40 text-emerald-300'
    case 'warning':
      return 'border-amber-700 bg-amber-900/40 text-amber-300'
    case 'running':
      return 'border-indigo-500 bg-indigo-900/50 text-indigo-200'
    case 'failed':
      return 'border-red-800 bg-red-950/60 text-red-300'
    default:
      return 'border-slate-700 bg-slate-800 text-slate-400'
  }
}

export function ProgressPage({
  projectId,
  onSelectProject,
}: {
  projectId: string | null
  onSelectProject: (id: string) => void
}) {
  const [projects, setProjects] = useState<ProjectState[]>([])
  const [state, setState] = useState<ProjectState | null>(null)
  const [gpu, setGpu] = useState<{ tempC: number; utilPercent: number } | null>(null)
  const [nowTick, setNowTick] = useState(Date.now())

  useEffect(() => {
    const load = () =>
      api.listProjects().then((list) => {
        setProjects(list)
        const found = projectId ? list.find((p) => p.projectId === projectId) : list[0]
        if (found) setState(found)
      })
    load()
    const off = api.onState((s) => {
      setProjects((prev) => {
        const idx = prev.findIndex((p) => p.projectId === s.projectId)
        if (idx < 0) return [s, ...prev]
        const next = [...prev]
        next[idx] = s
        return next
      })
      if (!projectId || s.projectId === projectId) setState(s)
    })
    const timer = setInterval(() => {
      api.gpuStats().then(setGpu).catch(() => setGpu(null))
      setNowTick(Date.now())
    }, 3000)
    return () => {
      off()
      clearInterval(timer)
    }
  }, [projectId])

  const resting = state?.resting
  const restElapsedSec = resting ? Math.max(0, Math.floor((nowTick - Date.parse(resting.restingSince)) / 1000)) : 0
  const restRemainSec = resting ? Math.max(0, resting.minRestSec - restElapsedSec) : 0

  return (
    <section className={`${panelCls} w-60 shrink-0`}>
      <div className={panelHeadCls}>
        <h2 className={panelTitleCls}>{t('Danh sách Task')}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {projects.length === 0 && (
          <p className="px-3 py-4 text-xs leading-relaxed text-slate-500">{t('Chưa có project nào')}</p>
        )}
        {projects.map((p) => {
          const selected = state?.projectId === p.projectId
          return (
            <button
              key={p.projectId}
              onClick={() => {
                onSelectProject(p.projectId)
                setState(p)
              }}
              className={`block w-full border-b border-slate-800/60 px-3 py-2 text-left ${selected ? 'bg-slate-800/70' : 'hover:bg-slate-800/40'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium">{p.script?.title ?? p.idea.text.slice(0, 48)}</span>
                <span className={`shrink-0 text-[11px] font-medium ${statusColor(p)}`}>{statusLabel(p)}</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {progressPercent(p)}% · {p.params.durationSec}s · {p.params.audioMode === 'thoai' ? t('Video có thoại') : t('Video câm')}
              </div>
            </button>
          )
        })}

        {state && (
          <div className="px-3 py-3">
            <div className="flex items-center justify-between">
              <h2 className="truncate text-sm font-semibold">{state.script?.title ?? state.idea.text.slice(0, 60)}</h2>
              <span className={`shrink-0 text-[11px] font-medium ${statusColor(state)}`}>{statusLabel(state)}</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div className="h-full bg-indigo-500" style={{ width: `${progressPercent(state)}%` }} />
            </div>
            <div className="mt-2 text-xs text-slate-400">
              {progressPercent(state)}% · Batch {Math.min(state.currentBatchIndex + 1, Math.max(1, state.batches.length))}/{state.batches.length}
              {gpu && ` · GPU ${gpu.tempC}°C · ${gpu.utilPercent}%`}
            </div>
            {state.stageProgress && state.runStatus === 'running' && (
              <div className="mt-1 text-xs text-indigo-300">{state.stageProgress}</div>
            )}
            {resting && (
              <div className="mt-2 rounded-lg border border-sky-800 bg-sky-950/50 p-2 text-xs text-sky-200">
                <div className="font-semibold">{t('Đang nghỉ làm mát')}</div>
                <div>{resting.reason}</div>
                <div>
                  GPU {resting.tempC ?? '—'}°C · {t('chạy tiếp khi dưới')} {resting.untilBelowC}°C
                  {restRemainSec > 0 && ` · ${t('còn nghỉ tối thiểu')} ${restRemainSec}s`}
                </div>
              </div>
            )}
            {state.pauseReason && !resting && <div className="mt-2 text-xs text-amber-400">{state.pauseReason}</div>}
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button onClick={() => api.pause(state.projectId)} className="rounded-md border border-amber-700 bg-amber-900/40 px-2.5 py-1.5 text-xs text-amber-300 hover:bg-amber-900/70">{t('Tạm dừng')}</button>
              <button onClick={() => api.resume(state.projectId)} className="rounded-md border border-emerald-700 bg-emerald-900/40 px-2.5 py-1.5 text-xs text-emerald-300 hover:bg-emerald-900/70">{t('Chạy tiếp')}</button>
              <button onClick={() => api.stopNow(state.projectId)} className="rounded-md border border-red-800 bg-red-950/60 px-2.5 py-1.5 text-xs text-red-300 hover:bg-red-900/60">{t('Dừng ngay')}</button>
              <button onClick={() => api.openProjectFolder(state.projectId)} className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700">{t('Mở thư mục project')}</button>
            </div>

            {state.batches.map((b, bi) => (
              <div key={b.id} className="mt-3">
                <div className="text-xs font-semibold text-slate-300">Batch {bi + 1} · {b.estimatedMinutes} {t('phút render ước lượng')}</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {b.shotIds.map((id) => {
                    const st = state.shotStates[id]
                    const take = st?.takes.find((x) => x.id === st.selectedTakeId)
                    return (
                      <span key={id} className={`rounded border px-2 py-1 text-[11px] ${shotChipCls(st?.status)}`} title={st?.warning ?? ''}>
                        {id}
                        {take ? ` · ${take.score}/10` : st?.status === 'running' ? ` · ${t('đang render')}` : ''}
                        {st?.renderSecTotal ? ` · ${st.renderSecTotal}s` : ''}
                      </span>
                    )
                  })}
                </div>
              </div>
            ))}

            {state.warnings.length > 0 && (
              <div className="mt-3 rounded-lg border border-amber-800 bg-amber-950/50 p-3 text-xs text-amber-200">
                <div className="font-semibold">{t('Cảnh báo')}</div>
                {state.warnings.slice(-8).map((w, i) => (
                  <div key={i}>· {w}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
