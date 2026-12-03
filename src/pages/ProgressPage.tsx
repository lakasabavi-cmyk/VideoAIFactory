import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { panelCls, panelHeadCls, panelTitleCls } from '../lib/ui'
import {
  STEP_TASKS,
  currentPipelineStage,
  currentStepTask,
  progressPercent,
  stepTaskStatus,
  type StepTaskId,
} from '../lib/pipeline/state'

const STEP_LABELS: Record<StepTaskId, string> = {
  step1: 'Step 1 · Kịch bản',
  step2: 'Step 2 · Prompt & shot quay',
  step3: 'Step 3 · Ảnh first/last + dataset',
  step4: 'Step 4 · LoRA RefMod',
  step5: 'Step 5 · Render shot',
  step6: 'Step 6 · Nối shot',
  final: 'Final · Ghép video',
}

function stepSummary(state: ProjectState, step: StepTaskId): string {
  const shotsDone = Object.values(state.shotStates).filter(
    (s) => s.status === 'done' || s.status === 'warning'
  ).length
  switch (step) {
    case 'step1':
      return state.script
        ? `${state.script.title} · khả thi ${state.script.feasibility.score}/16`
        : ''
    case 'step2':
      return state.shots.length > 0 ? `${state.shots.length} shot · ${state.batches.length} batch` : ''
    case 'step3': {
      const ds = state.datasheet?.length ?? 0
      const kf = Object.keys(state.keyframes ?? {}).length
      if (state.needsCharacter && !state.needsCharacter.value) return kf > 0 ? `${kf} ảnh frame · không cần dataset` : ''
      return ds > 0 || kf > 0 ? `dataset ${ds}/6 · ${kf} ảnh frame` : ''
    }
    case 'step4':
      return state.refmodStep?.message ?? ''
    case 'step5':
      return state.shots.length > 0 ? `${shotsDone}/${state.shots.length} shot xong` : ''
    case 'step6': {
      const cont = state.shots.filter((s) => s.join === 'CONTINUE').length
      const fresh = state.shots.filter((s) => s.join === 'NEW_ANGLE').length
      return state.shots.length > 0 ? `${cont} nối tiếp · ${fresh} cảnh mới` : ''
    }
    case 'final':
      return state.qcReport ? `${state.qcReport.totalFrames} frame · ${state.qcReport.durationSec}s` : ''
  }
}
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
    case 'waiting':
      return t('Chờ duyệt')
    default:
      return s.runStatus
  }
}

function statusColor(s: ProjectState): string {
  switch (s.runStatus) {
    case 'running':
      return 'text-emerald-400'
    case 'paused':
      return 'text-amber-400'
    case 'done':
      return 'text-emerald-400'
    case 'error':
      return 'text-red-400'
    case 'waiting':
      return 'text-amber-300'
    default:
      return 'text-slate-400'
  }
}

/** Cụm điều khiển Play / Pause / Stop: icon + trạng thái hiện rõ bằng màu và nút đang kích hoạt. */
function TransportControls({ state }: { state: ProjectState }) {
  const running = state.runStatus === 'running'
  const paused = state.runStatus === 'paused'
  const done = state.runStatus === 'done'
  const canPlay = paused || state.runStatus === 'stopped' || state.runStatus === 'error'
  const canPause = running
  const canStop = running || paused

  const pill = running
    ? 'border-emerald-700 bg-emerald-950/60 text-emerald-300'
    : paused
      ? 'border-amber-700 bg-amber-950/60 text-amber-300'
      : done
        ? 'border-emerald-800 bg-emerald-950/40 text-emerald-400'
        : state.runStatus === 'error'
          ? 'border-red-800 bg-red-950/60 text-red-300'
          : 'border-slate-700 bg-slate-900 text-slate-300'
  const dot = running
    ? 'bg-emerald-400 animate-pulse'
    : paused
      ? 'bg-amber-400'
      : done
        ? 'bg-emerald-500'
        : state.runStatus === 'error'
          ? 'bg-red-500'
          : 'bg-slate-500'

  const btnBase =
    'flex h-9 w-11 items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-30'
  return (
    <div className="mt-3 flex items-center gap-2">
      <span className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${pill}`}>
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        {statusLabel(state)}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          title={t('Chạy tiếp')}
          aria-label={t('Chạy tiếp')}
          disabled={!canPlay}
          onClick={() => api.resume(state.projectId)}
          className={`${btnBase} ${
            canPlay
              ? 'border-emerald-600 bg-emerald-600 text-white shadow-[0_0_10px_rgba(16,185,129,0.45)] hover:bg-emerald-500'
              : running
                ? 'border-emerald-800 bg-emerald-950/50 text-emerald-500'
                : 'border-slate-700 bg-slate-800 text-slate-400'
          }`}
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
            <path d="M8 5.5v13l11-6.5z" />
          </svg>
        </button>
        <button
          title={t('Tạm dừng')}
          aria-label={t('Tạm dừng')}
          disabled={!canPause}
          onClick={() => api.pause(state.projectId)}
          className={`${btnBase} ${
            paused
              ? 'border-amber-500 bg-amber-500 text-white shadow-[0_0_10px_rgba(245,158,11,0.45)]'
              : canPause
                ? 'border-amber-700 bg-amber-900/50 text-amber-300 hover:bg-amber-800/60'
                : 'border-slate-700 bg-slate-800 text-slate-400'
          }`}
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
            <rect x="6" y="5" width="4" height="14" rx="1" />
            <rect x="14" y="5" width="4" height="14" rx="1" />
          </svg>
        </button>
        <button
          title={t('Dừng ngay')}
          aria-label={t('Dừng ngay')}
          disabled={!canStop}
          onClick={() => api.stopNow(state.projectId)}
          className={`${btnBase} ${
            canStop
              ? 'border-red-800 bg-red-950/60 text-red-300 hover:bg-red-900/60'
              : 'border-slate-700 bg-slate-800 text-slate-400'
          }`}
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
            <rect x="6" y="6" width="12" height="12" rx="1.5" />
          </svg>
        </button>
      </div>
    </div>
  )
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
  onNewTask,
  selectedStep,
  onSelectStep,
}: {
  projectId: string | null
  onSelectProject: (id: string | null) => void
  onNewTask: () => void
  selectedStep: string | null
  onSelectStep: (step: string) => void
}) {
  const [projects, setProjects] = useState<ProjectState[]>([])
  const [state, setState] = useState<ProjectState | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  // Chế độ thủ công: step vừa xong chờ duyệt thì tự mở đúng mục kết quả của step đó.
  const gateStep = state?.runStatus === 'waiting' ? state.gateStep : undefined
  useEffect(() => {
    if (gateStep) onSelectStep(gateStep)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gateStep])
  const clearedRef = useRef(false)

  async function clearTask(id: string) {
    const list = await api.deleteProject(id)
    setProjects(list)
    setConfirmDeleteId(null)
    if (state?.projectId === id) {
      setState(list[0] ?? null)
      onSelectProject(list[0]?.projectId ?? null)
    }
  }
  const [gpu, setGpu] = useState<{ tempC: number; utilPercent: number } | null>(null)
  const [nowTick, setNowTick] = useState(Date.now())

  useEffect(() => {
    const load = () =>
      api.listProjects().then((list) => {
        setProjects(list)
        if (projectId) {
          const found = list.find((p) => p.projectId === projectId)
          if (found) setState(found)
        } else if (!clearedRef.current) {
          // Mở app: cột phải hiện lượt chạy gần nhất.
          if (list[0]) {
            setState(list[0])
            onSelectProject(list[0].projectId)
          }
        } else {
          setState(null)
        }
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
        <button
          onClick={() => {
            clearedRef.current = true
            setState(null)
            onNewTask()
          }}
          className="shrink-0 rounded-md border border-indigo-700 bg-indigo-900/40 px-2 py-1 text-[11px] text-indigo-200 hover:bg-indigo-900/70"
        >
          {t('Task mới')}
        </button>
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
                clearedRef.current = false
                onSelectProject(p.projectId)
                setState(p)
              }}
              className={`block w-full border-b border-slate-800/60 px-3 py-2 text-left ${selected ? 'bg-slate-800/70' : 'hover:bg-slate-800/40'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium">{p.script?.title ?? p.idea.text.slice(0, 48)}</span>
                <span className={`shrink-0 text-[11px] font-medium ${statusColor(p)}`}>{statusLabel(p)}</span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>
                  {progressPercent(p)}% · {p.params.durationSec}s · {p.params.audioMode === 'thoai' ? t('Video có thoại') : t('Video câm')}
                </span>
                {confirmDeleteId === p.projectId ? (
                  <span className="flex shrink-0 gap-1">
                    <span
                      role="button"
                      className="rounded bg-red-900/60 px-1.5 py-0.5 text-red-200 hover:bg-red-800/70"
                      onClick={(e) => {
                        e.stopPropagation()
                        void clearTask(p.projectId)
                      }}
                    >
                      {t('Xóa hẳn')}
                    </span>
                    <span
                      role="button"
                      className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300 hover:bg-slate-700"
                      onClick={(e) => {
                        e.stopPropagation()
                        setConfirmDeleteId(null)
                      }}
                    >
                      {t('Hủy')}
                    </span>
                  </span>
                ) : (
                  <span
                    role="button"
                    className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-slate-400 hover:bg-red-900/60 hover:text-red-200"
                    onClick={(e) => {
                      e.stopPropagation()
                      setConfirmDeleteId(p.projectId)
                    }}
                  >
                    {t('Clear task')}
                  </span>
                )}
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
              {progressPercent(state)}% · {t(STEP_LABELS[currentStepTask(state)])}
              {(state.stage === 'render' || state.stage === 'stitch' || state.stage === 'done') &&
                ` · Batch ${Math.min(state.currentBatchIndex + 1, Math.max(1, state.batches.length))}/${state.batches.length}`}
              {gpu && ` · GPU ${gpu.tempC}°C · ${gpu.utilPercent}%`}
            </div>
            <div className="mt-3 space-y-1.5">
              {STEP_TASKS.map((step) => {
                const st = stepTaskStatus(state, step)
                const selected = (selectedStep ?? currentStepTask(state)) === step
                const summary = stepSummary(state, step)
                return (
                  <button
                    key={step}
                    onClick={() => onSelectStep(step)}
                    className={`block w-full rounded-lg border px-2.5 py-2 text-left ${
                      selected
                        ? 'border-indigo-500 bg-indigo-950/60'
                        : st === 'done'
                          ? 'border-emerald-900 bg-emerald-950/30 hover:bg-emerald-950/50'
                          : st === 'current'
                            ? 'border-indigo-800 bg-indigo-950/30 hover:bg-indigo-950/50'
                            : 'border-slate-800 bg-slate-900/60 hover:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-[11px] font-semibold ${st === 'pending' ? 'text-slate-500' : 'text-slate-200'}`}>
                        {t(STEP_LABELS[step])}
                      </span>
                      <span
                        className={`shrink-0 text-[10px] font-medium ${
                          st === 'done' ? 'text-emerald-400' : st === 'current' ? 'text-indigo-300' : 'text-slate-500'
                        }`}
                      >
                        {st === 'done' ? t('Hoàn thành') : st === 'current' ? t('Đang chạy') : t('Chưa chạy')}
                      </span>
                    </div>
                    {summary && <div className="mt-0.5 truncate text-[11px] text-slate-400">{summary}</div>}
                    {st === 'current' && state.stageProgress && (
                      <div className="mt-0.5 truncate text-[11px] text-indigo-300">{state.stageProgress}</div>
                    )}
                  </button>
                )
              })}
            </div>
            {state.stageProgress && state.runStatus === 'running' && (
              <div className="mt-1 text-xs text-indigo-300">{state.stageProgress}</div>
            )}
            {state.runStatus === 'waiting' && state.gateStep && (
              <div className="mt-2 rounded-lg border border-amber-800 bg-amber-950/50 p-2">
                <div className="text-xs text-amber-200">
                  {t('Step xong rồi. Xem kết quả ở cột phải, đạt thì chạy tiếp step sau, chưa đạt thì chạy lại step này.')}
                </div>
                <div className="mt-2 flex gap-2">
                  <button
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                    onClick={() => void api.approveStage(state.projectId)}
                  >
                    {t('Đạt — chạy step tiếp')}
                  </button>
                  <button
                    className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                    onClick={() => void api.redoStage(state.projectId, state.gateStep!)}
                  >
                    {t('Chạy lại step này')}
                  </button>
                </div>
              </div>
            )}
            <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-400">
              <span>{t('Chế độ')}:</span>
              {(['manual', 'auto'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => void api.setMode(state.projectId, m)}
                  className={`rounded-md px-2 py-0.5 ${
                    (state.mode ?? 'manual') === m
                      ? 'bg-indigo-600 text-white'
                      : 'border border-slate-700 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {m === 'manual' ? t('Thủ công') : t('Tự động')}
                </button>
              ))}
            </div>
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
            <TransportControls state={state} />
            <div className="mt-2">
              <button onClick={() => api.openProjectFolder(state.projectId)} className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700">{t('Mở thư mục project')}</button>
            </div>

            {(state.stage === 'render' || state.stage === 'stitch' || state.stage === 'done') &&
              state.batches.map((b, bi) => (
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
