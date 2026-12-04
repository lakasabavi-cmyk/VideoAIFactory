import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { panelCls, panelHeadCls, panelTitleCls } from '../lib/ui'
import {
  STEP_TASKS,
  currentPipelineStage,
  currentStepTask,
  gateTaskId,
  progressPercent,
  stepTaskStatus,
  type StepTaskId,
} from '../lib/pipeline/state'

const STEP_LABELS: Record<StepTaskId, string> = {
  step1: 'Step 1. AI gợi ý',
  step2: 'Step 2. Viết kịch bản',
  step3: 'Step 3. Chuyển thể kịch bản',
  step4: 'Step 4. Tạo chân dung nhân vật',
  step5: 'Step 5. Tạo ảnh datasheet',
  step6: 'Step 6. Tạo lora nhân vật',
  step7: 'Step 7. Tạo ảnh first frame',
  step8: 'Step 8. Batch video',
  step9: 'Step 9. Kiểm tra và cắt frame trùng',
  step10: 'Step 10. Nối video',
}

const SUB_STEP_LABELS: Record<string, string> = {
  'step5.1': '5.1 Tạo ảnh quay trái',
  'step5.2': '5.2 Tạo ảnh quay phải',
  'step5.3': '5.3 Tạo ảnh full body',
  'step5.4': '5.4 Biểu cảm khóc',
  'step5.5': '5.5 Tạo ảnh đầu hơi cúi',
  'step5.6': '5.6 Tạo ảnh đầu hơi ngửa',
  'step5.7': '5.7 Kiểm tra bộ datasheet',
}

function subStepLabel(key: string): string {
  if (SUB_STEP_LABELS[key]) return SUB_STEP_LABELS[key]
  const parts = key.split('.')
  if (parts[0] === 'step7') return `${parts[1]} ${parts[2] === 'last' ? 'last frame' : 'first frame'}`
  if (parts[0] === 'step8') return `Shot ${parts[1]}`
  return key
}

/** Step chạy GPU: chỉ các step này mới hiện thông tin GPU. */
const GPU_STEPS: StepTaskId[] = ['step4', 'step5', 'step6', 'step7', 'step8']

function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(sec / 60)
  const r = sec % 60
  return m > 0 ? `${m}p ${String(r).padStart(2, '0')}s` : `${r}s`
}

function stepSummary(state: ProjectState, step: StepTaskId): string {
  const shotsDone = Object.values(state.shotStates).filter(
    (s) => s.status === 'done' || s.status === 'warning'
  ).length
  switch (step) {
    case 'step1':
      return state.ideas?.length ? `${state.ideas.length} ý tưởng` : ''
    case 'step2':
      return state.script
        ? `${state.script.title} · khả thi ${state.script.feasibility.score}/16`
        : ''
    case 'step3':
      return state.shots.length > 0 ? `${state.shots.length} shot · ${state.batches.length} batch` : ''
    case 'step4':
      return (state.datasheet ?? []).some((d) => d.angle === 'front') ? 'Picture 1 đã có' : ''
    case 'step5': {
      const ds = state.datasheet?.length ?? 0
      return ds > 0 ? `datasheet ${ds}/7` : ''
    }
    case 'step6':
      return state.refmodStep?.message ?? ''
    case 'step7': {
      const kf = Object.values(state.keyframes ?? {}).reduce(
        (a, k) => a + (k.first ? 1 : 0) + (k.last ? 1 : 0),
        0,
      )
      return kf > 0 ? `${kf} ảnh frame` : ''
    }
    case 'step8':
      return state.shots.length > 0 ? `${shotsDone}/${state.shots.length} shot xong` : ''
    case 'step9':
      return state.dedupePlan ? `${state.dedupePlan.joins.length} mối nối đã kiểm tra` : ''
    case 'step10':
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

function stepPercent(state: ProjectState, step: StepTaskId, now: number): number {
  const timing = state.stepTimings?.[step]
  if (timing?.finishedAt && !timing.error) return 100
  if (step === 'step5') {
    const ds = state.datasheet?.length ?? 0
    return Math.min(99, Math.round((ds / 7) * 100))
  }
  if (step === 'step7') {
    // Step 7 tạo first frame cho mọi shot + last frame cho FL2VA_LOCK.
    const total = state.shots.length + state.shots.filter((x) => x.join === 'FL2VA_LOCK').length
    const have = Object.values(state.keyframes ?? {}).reduce((a, k) => a + (k.first ? 1 : 0) + (k.last ? 1 : 0), 0)
    if (total > 0) return Math.min(99, Math.round((have / total) * 100))
  }
  if (step === 'step8' && state.shots.length > 0) {
    const done = Object.values(state.shotStates).filter((x) => x.status === 'done' || x.status === 'warning').length
    return Math.min(99, Math.round((done / state.shots.length) * 100))
  }
  if (timing) {
    const elapsedSec = (now - Date.parse(timing.startedAt)) / 1000
    return Math.min(90, Math.max(1, Math.floor((elapsedSec / 45) * 90)))
  }
  return 0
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
  flow,
}: {
  projectId: string | null
  onSelectProject: (id: string | null) => void
  onNewTask: () => void
  selectedStep: string | null
  onSelectStep: (step: string) => void
  flow: {
    ideas: { id: string }[]
    ownIdea: string
    loading: boolean
    startedAt?: string
    finishedAt?: string
    error?: string
    tool?: string
  }
}) {
  const flowActive = flow.loading || flow.ideas.length > 0 || flow.ownIdea.trim().length > 0 || !!flow.error
  const [projects, setProjects] = useState<ProjectState[]>([])
  const [state, setState] = useState<ProjectState | null>(null)
  const [confirmClearAll, setConfirmClearAll] = useState(false)

  // Chế độ thủ công: step vừa xong chờ duyệt thì tự mở đúng mục kết quả của step đó.
  const gateStep = state?.runStatus === 'waiting' ? state.gateStep : undefined
  useEffect(() => {
    if (gateStep) onSelectStep(gateStep)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gateStep])
  const clearedRef = useRef(false)
  const autoSelectedRef = useRef(false)

  async function clearAllTasks() {
    const list = await api.deleteAllProjects()
    setProjects(list)
    setConfirmClearAll(false)
    clearedRef.current = true
    setState(null)
    onNewTask()
  }
  const [gpu, setGpu] = useState<{ tempC: number; utilPercent: number } | null>(null)
  const [nowTick, setNowTick] = useState(Date.now())

  useEffect(() => {
    if (flowActive) {
      // Lượt mới bắt đầu: clear task cũ ở cột trái, không hiện step của lượt trước.
      clearedRef.current = true
      setState(null)
    }
  }, [flowActive])

  useEffect(() => {
    const load = () =>
      api.listProjects().then((list) => {
        setProjects(list)
        if (projectId) {
          const found = list.find((p) => p.projectId === projectId)
          if (found) setState(found)
        } else if (!clearedRef.current && !autoSelectedRef.current) {
          // Mở app: cột phải hiện lượt chạy gần nhất (chỉ tự chọn một lần lúc mở).
          if (list[0]) {
            autoSelectedRef.current = true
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
    }, 1000)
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
        <div className="flex shrink-0 items-center gap-3 text-[11px]">
          {confirmClearAll ? (
            <>
              <button onClick={() => void clearAllTasks()} className="font-medium text-red-300 hover:text-red-200">
                {t('Xóa hẳn')}
              </button>
              <button onClick={() => setConfirmClearAll(false)} className="text-slate-400 hover:text-slate-200">
                {t('Hủy')}
              </button>
            </>
          ) : (
            <button onClick={() => setConfirmClearAll(true)} className="text-slate-400 hover:text-red-300">
              {t('Clear task')}
            </button>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!state && flowActive && flow.startedAt && (
          <div className="px-3 py-3">
            <div className="rounded-lg border border-indigo-800 bg-indigo-950/30 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-200">{t(STEP_LABELS.step1)}</span>
                <span className={`shrink-0 text-[10px] font-medium ${flow.error ? 'text-red-400' : flow.loading ? 'text-indigo-300' : 'text-emerald-400'}`}>
                  {flow.error ? t('Lỗi') : flow.loading ? t('Đang chạy') : t('Hoàn thành')}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {flow.error ? 0 : flow.loading ? Math.min(90, Math.max(1, Math.floor((((nowTick - Date.parse(flow.startedAt)) / 1000) / 45) * 90))) : 100}% ·{' '}
                {formatElapsed((flow.finishedAt ? Date.parse(flow.finishedAt) : nowTick) - Date.parse(flow.startedAt))}
                {flow.tool ? ` · ${flow.tool}` : ''}
              </div>
              {flow.error && <div className="mt-0.5 text-[11px] leading-snug text-red-300">{flow.error}</div>}
            </div>
          </div>
        )}

        {state && (
          <div className="px-3 py-3">
            <div className="mt-3 space-y-1.5">
              {STEP_TASKS.filter((step) => stepTaskStatus(state, step) !== 'pending').map((step) => {
                const st = stepTaskStatus(state, step)
                const selected = (selectedStep ?? currentStepTask(state)) === step
                const summary = stepSummary(state, step)
                const timing = state.stepTimings?.[step]
                const failed = !!timing?.error
                const waitingHere = state.runStatus === 'waiting' && gateTaskId(state.gateStep) === step
                const elapsedMs = timing
                  ? (timing.finishedAt ? Date.parse(timing.finishedAt) : nowTick) - Date.parse(timing.startedAt)
                  : 0
                const subKeys = Object.keys(state.stepTimings ?? {})
                  .filter((k) => k.startsWith(`${step}.`))
                  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
                return (
                  <div key={step} className="space-y-1.5">
                  <button
                    key={step}
                    onClick={() => onSelectStep(step)}
                    className={`block w-full rounded-lg border px-2.5 py-2 text-left ${
                      selected
                        ? 'border-indigo-500 bg-indigo-950/60'
                        : failed
                          ? 'border-red-900 bg-red-950/30 hover:bg-red-950/50'
                          : st === 'done'
                            ? 'border-emerald-900 bg-emerald-950/30 hover:bg-emerald-950/50'
                            : 'border-indigo-800 bg-indigo-950/30 hover:bg-indigo-950/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-200">{t(STEP_LABELS[step])}</span>
                      <span
                        className={`shrink-0 text-[10px] font-medium ${
                          failed ? 'text-red-400' : st === 'done' || waitingHere ? 'text-emerald-400' : 'text-indigo-300'
                        }`}
                      >
                        {failed ? t('Lỗi') : st === 'done' || waitingHere ? t('Hoàn thành') : t('Đang chạy')}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {stepPercent(state, step, nowTick)}% · {formatElapsed(elapsedMs)}
                      {timing?.tool ? ` · ${timing.tool}` : ''}
                      {GPU_STEPS.includes(step) && st === 'current' && gpu ? ` · GPU ${gpu.tempC}°C · ${gpu.utilPercent}%` : ''}
                    </div>
                    {summary && <div className="mt-0.5 truncate text-[11px] text-slate-400">{summary}</div>}
                    {failed && <div className="mt-0.5 text-[11px] leading-snug text-red-300">{timing.error}</div>}
                    {failed && state.runStatus === 'error' && step !== 'step1' && (
                      <span
                        role="button"
                        className="mt-1 inline-block cursor-pointer text-[11px] font-medium text-red-200 underline hover:text-red-100"
                        onClick={(e) => {
                          e.stopPropagation()
                          void api.redoStage(state.projectId, step === 'step10' ? 'step9' : step)
                        }}
                      >
                        {t('Chạy lại step lỗi')}
                      </span>
                    )}
                    {st === 'current' && !failed && state.stageProgress && (
                      <div className="mt-0.5 truncate text-[11px] text-indigo-300">{state.stageProgress}</div>
                    )}
                  </button>
                  {subKeys.map((k) => {
                    const sub = state.stepTimings![k]
                    const subFailed = !!sub.error
                    const subElapsed = (sub.finishedAt ? Date.parse(sub.finishedAt) : nowTick) - Date.parse(sub.startedAt)
                    const subPercent = sub.finishedAt && !subFailed ? 100 : Math.min(90, Math.max(1, Math.floor(((subElapsed / 1000) / 45) * 90)))
                    return (
                      <div key={k} className="ml-4 rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-300">{t(subStepLabel(k))}</span>
                          <span className={`shrink-0 text-[10px] font-medium ${subFailed ? 'text-red-400' : sub.finishedAt ? 'text-emerald-400' : 'text-indigo-300'}`}>
                            {subFailed ? t('Lỗi') : sub.finishedAt ? t('Hoàn thành') : t('Đang chạy')}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {subPercent}% · {formatElapsed(subElapsed)}
                          {sub.tool ? ` · ${sub.tool}` : ''}
                          {GPU_STEPS.includes(step) && !sub.finishedAt && gpu ? ` · GPU ${gpu.tempC}°C · ${gpu.utilPercent}%` : ''}
                        </div>
                        {subFailed && <div className="mt-0.5 text-[11px] leading-snug text-red-300">{sub.error}</div>}
                      </div>
                    )
                  })}
                  </div>
                )
              })}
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
            {state.runStatus === 'paused' && state.pauseReason && !resting && (
              <div className="mt-2 text-xs text-amber-400">{state.pauseReason}</div>
            )}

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
