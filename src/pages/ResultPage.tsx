import { useEffect, useState } from 'react'
import { api, mediaUrl } from '../lib/api'
import { t } from '../lib/i18n'
import { panelCls, panelHeadCls, panelTitleCls } from '../lib/ui'
import type { IdeaSuggestion, ProjectParams, ProjectState } from '../lib/pipeline/types'
import { mentionsPersonOrCreature } from '../lib/pipeline/keywords'
import { TREND_GROUP_LABELS } from '../lib/pipeline/trendSlice'
import { shouldShowFrontPromptEditor } from '../lib/pipeline/state'
import { ensureCleanIdentityGuard } from '../lib/pipeline/frontPrompt'

/** Nhóm trend + khoảng trống + góc làm mới của ý tưởng từ kho trend. */
function IdeaTrendInfo({ idea }: { idea: IdeaSuggestion }) {
  if (!idea.trendGroup && !idea.gapNote && !idea.angle) return null
  return (
    <div className="mt-1.5 space-y-0.5">
      {idea.trendGroup && (
        <span className="inline-block rounded bg-emerald-900/70 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
          {t('Nhóm')} {idea.trendGroup} · {TREND_GROUP_LABELS[idea.trendGroup]}
          {idea.sourceTrend ? ` · ${idea.sourceTrend}` : ''}
        </span>
      )}
      {idea.gapNote && (
        <div className="text-[11px] leading-relaxed text-slate-400">
          {t('Khoảng trống')}: {idea.gapNote}
        </div>
      )}
      {idea.angle && (
        <div className="text-[11px] leading-relaxed text-slate-400">
          {t('Góc làm mới')}: {idea.angle}
        </div>
      )}
    </div>
  )
}

function EditableText({
  label,
  value,
  onSave,
  rows = 4,
}: {
  label: string
  value: string
  onSave: (text: string) => void
  rows?: number
}) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const dirty = text !== value
  return (
    <div className="mt-2">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-xs text-indigo-300">{label}</span>
        {dirty && (
          <button
            className="rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-indigo-500"
            onClick={() => onSave(text)}
          >
            {t('Lưu')}
          </button>
        )}
      </div>
      <textarea
        className="w-full rounded bg-slate-900 p-2 text-xs leading-relaxed text-slate-200"
        rows={rows}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </div>
  )
}

export function ResultPage({
  projectId,
  selectedStep,
  flow,
  onStarted,
}: {
  projectId: string | null
  selectedStep: string | null
  flow: {
    ideas: IdeaSuggestion[]
    ownIdea: string
    params: ProjectParams | null
    loading: boolean
    startedAt?: string
    finishedAt?: string
    error?: string
    tool?: string
  }
  onStarted: (projectId: string) => void
}) {
  const [state, setState] = useState<ProjectState | null>(null)
  const [picked, setPicked] = useState<IdeaSuggestion | null>(null)
  const [approving, setApproving] = useState(false)
  useEffect(() => {
    setPicked(flow.ideas[0] ?? null)
  }, [flow.ideas])
  useEffect(() => {
    if (!selectedStep) return
    document.getElementById(`result-${selectedStep}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [selectedStep, state?.stage])
  // Đang dừng ở cổng duyệt: cuộn thẳng tới mục của cổng đó (4.1/7.0 có
  // mục riêng) để ô sửa prompt nằm ngay trong tầm nhìn.
  useEffect(() => {
    if (state?.runStatus !== 'waiting' || !state.gateStep) return
    document.getElementById(`result-${state.gateStep}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [state?.runStatus, state?.gateStep])
  useEffect(() => {
    if (!projectId) {
      setState(null)
      return
    }
    api.listProjects().then((list) => {
      const found = list.find((p) => p.projectId === projectId)
      if (found) setState(found)
    })
    return api.onState((s) => {
      if (s.projectId === projectId) setState(s)
    })
  }, [projectId])

  // Cột phải tích lũy theo step: step sau ghép vào sau step trước, chỉ xóa khi chạy mới.
  if (!state) {
    const hasFlow = flow.loading || flow.ideas.length > 0 || flow.ownIdea.trim().length > 0 || !!flow.error
    const approveIdea = async () => {
      if (!flow.params) return
      setApproving(true)
      try {
        const text = flow.ownIdea.trim()
          ? flow.ownIdea.trim()
          : picked
            ? `${picked.title}. ${picked.summary}${picked.hook ? ` Thông điệp: ${picked.hook}` : ''}`
            : ''
        if (!text) return
        const chosenIndex = picked ? flow.ideas.findIndex((i) => i.id === picked.id) : undefined
        const st = await api.approveAndRun(
          flow.params,
          text,
          flow.ownIdea.trim() ? 'user' : 'agent',
          picked?.grounded,
          'manual',
          flow.ideas.length > 0 ? flow.ideas : undefined,
          chosenIndex !== undefined && chosenIndex >= 0 ? chosenIndex : undefined,
          flow.startedAt && flow.finishedAt
            ? { startedAt: flow.startedAt, finishedAt: flow.finishedAt, tool: flow.tool }
            : undefined
        )
        onStarted(st.projectId)
      } finally {
        setApproving(false)
      }
    }
    return (
      <section className={`${panelCls} min-w-0 flex-1`}>
        <div className={panelHeadCls}>
          <h2 className={panelTitleCls}>{t('Dây chuyền')}</h2>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!hasFlow && (
            <p className="text-xs leading-relaxed text-slate-500">
              {t('Bấm AI gợi ý ý tưởng ở cột giữa, hoặc nhập ý tưởng của bạn rồi bấm Đưa vào dây chuyền.')}
            </p>
          )}
          {hasFlow && (
            <section id="result-step1">
              <h3 className="font-semibold">{t('Step 1. AI gợi ý')}</h3>
              {flow.loading && <p className="mt-2 text-xs text-indigo-300">{t('Agent đang gợi ý ý tưởng...')}</p>}
              {flow.error && <p className="mt-2 text-xs leading-relaxed text-red-300">{flow.error}</p>}
              {flow.ideas[0]?.productNote && (
                <p className="mt-1 text-xs leading-relaxed text-slate-300">{flow.ideas[0].productNote}</p>
              )}
              <div className="mt-2 space-y-2">
                {flow.ownIdea.trim() ? (
                  <div className="rounded-lg border border-indigo-500 bg-slate-800 p-3">
                    <div className="text-sm text-slate-100">{flow.ownIdea}</div>
                    <div className="mt-1 text-[11px] text-slate-500">{t('Ý tưởng của bạn')}</div>
                  </div>
                ) : (
                  flow.ideas.map((idea) => (
                    <button
                      key={idea.id}
                      onClick={() => setPicked(idea)}
                      className={`block w-full rounded-lg border p-3 text-left ${picked?.id === idea.id ? 'border-indigo-500 bg-slate-800' : 'border-slate-700 bg-slate-900 hover:border-slate-500'}`}
                    >
                      <div className="text-sm font-semibold">{idea.title}</div>
                      <div className="text-xs text-slate-300">{idea.summary}</div>
                      {idea.hook && (
                        <div className="mt-1 text-[11px] text-slate-400">
                          {t('Thông điệp')}: {idea.hook}
                        </div>
                      )}
                      <IdeaTrendInfo idea={idea} />
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {idea.grounded ? t('Có nguồn tìm kiếm') : t('Chưa kiểm chứng')}
                      </div>
                    </button>
                  ))
                )}
              </div>
              <button
                disabled={approving || (!flow.ownIdea.trim() && !picked)}
                onClick={approveIdea}
                className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {approving ? t('Đang gửi Agent...') : t('Duyệt ý tưởng — tạo kịch bản')}
              </button>
            </section>
          )}
        </div>
      </section>
    )
  }

  const report = state.qcReport
  const hasPersonKeyword = state.needsCharacter
    ? state.needsCharacter.value
    : mentionsPersonOrCreature(
    state.shots.map((x) => `${x.action} ${x.promptH3}`).join(' ') +
      ' ' +
      (state.script
        ? `${state.script.title} ${state.script.logline} ${state.script.beats.map((b) => `${b.title} ${b.action}`).join(' ')}`
        : '')
  )
  return (
    <section className={`${panelCls} min-w-0 flex-1`}>
      <div className={panelHeadCls}>
        <h2 className={panelTitleCls}>{t('Kết quả')}</h2>
        <span className="text-[11px] text-slate-500">
          {state.runStatus === 'done' ? t('Bản final') : state.stageProgress ?? state.stage}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {state.runStatus === 'error' && (() => {
          const failedStep =
            ['step2', 'step3', 'step4', 'step5', 'step6', 'step7', 'step8', 'step9', 'step10'].find(
              (k) => state.stepTimings?.[k]?.error,
            ) ?? 'step2'
          return (
            <div className="mb-3 rounded-lg border border-red-800 bg-red-950/50 px-3 py-2">
              <p className="text-sm text-red-200">
                {t('Step bị lỗi')}: {state.stepTimings?.[failedStep]?.error ?? state.pauseReason ?? ''}
              </p>
              <button
                className="mt-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-600"
                onClick={() => void api.redoStage(state.projectId, failedStep === 'step10' ? 'step9' : failedStep)}
              >
                {t('Chạy lại step lỗi')}
              </button>
            </div>
          )
        })()}
        <section id="result-step1">
          <h3 className="font-semibold">{t('Step 1. AI gợi ý')}</h3>
          {state.ideas && state.ideas.length > 0 ? (
            <>
              {state.ideas[0]?.productNote && (
                <p className="mt-1 text-xs leading-relaxed text-slate-300">{state.ideas[0].productNote}</p>
              )}
              <div className="mt-2 space-y-2">
                {state.ideas.map((idea, i) => (
                  <div
                    key={idea.id}
                    className={`rounded-lg border p-3 ${i === state.chosenIdeaIndex ? 'border-indigo-500 bg-slate-800' : 'border-slate-800 bg-slate-900/60 opacity-70'}`}
                  >
                    <div className="text-sm font-semibold">{idea.title}</div>
                    <div className="text-xs text-slate-300">{idea.summary}</div>
                    {idea.cameraLed !== undefined && (
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span
                          className={
                            idea.cameraLed
                              ? 'rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300'
                              : 'rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300'
                          }
                        >
                          {idea.cameraLed ? t('Máy quay dẫn dắt') : t('Cần chuyển động phức tạp')}
                        </span>
                        {!idea.cameraLed && idea.motionNote && (
                          <span className="text-[11px] text-amber-200/80">{idea.motionNote}</span>
                        )}
                      </div>
                    )}
                    {idea.hook && (
                      <div className="mt-1 text-[11px] text-slate-400">
                        {t('Thông điệp')}: {idea.hook}
                      </div>
                    )}
                    <IdeaTrendInfo idea={idea} />
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="mt-1 text-sm leading-relaxed text-slate-300">{state.idea.text}</p>
          )}
          <button disabled className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white opacity-80">
            {t('Done')}
          </button>
          {state.runStatus === 'running' && !state.script && (
            <p className="mt-2 text-xs text-indigo-300">{t('Agent đang tạo kịch bản...')}</p>
          )}
          {state.stepTimings?.step2?.error && (
            <p className="mt-2 text-xs leading-relaxed text-red-300">{state.stepTimings.step2.error}</p>
          )}
        </section>

        {state.script && (
          <section id="result-step2" className={`mt-4 ${selectedStep === 'step2' ? 'rounded-lg ring-1 ring-indigo-500/60 p-2 -m-2' : ''}`}>
            <h3 className="font-semibold">
              {t('Step 2. Viết kịch bản')}: {state.script.title}
            </h3>
            <div className="mt-1 space-y-0.5 text-sm leading-relaxed">
              <p>
                <span className="font-medium text-slate-400">{t('Thời lượng')}: </span>
                {state.params.durationSec}s · {state.script.beats.length} {t('nhịp')}
              </p>
              {state.script.style && (
                <p>
                  <span className="font-medium text-slate-400">{t('Phong cách')}: </span>
                  {state.script.style}
                </p>
              )}
              {state.script.soundDesign && (
                <p>
                  <span className="font-medium text-slate-400">{t('Âm thanh')}: </span>
                  {state.script.soundDesign}
                </p>
              )}
              <p>
                <span className="font-medium text-slate-400">{t('Câu chuyện')}: </span>
                {state.script.logline}
              </p>
            </div>
            <div className="mt-3 space-y-3">
              {state.script.beats.map((b, i) => {
                const start = state.script!.beats.slice(0, i).reduce((a, x) => a + (x.durationSec ?? 0), 0)
                const end = start + (b.durationSec ?? 0)
                const tc = (sec: number) =>
                  `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.round(sec % 60)).padStart(2, '0')}`
                return (
                  <div key={b.id} className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-sm leading-relaxed">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <b>
                        {t('Nhịp')} {String(i + 1).padStart(2, '0')}
                      </b>
                      {b.durationSec ? (
                        <span className="text-xs text-slate-400">
                          {tc(start)} – {tc(end)} ({b.durationSec}s)
                        </span>
                      ) : null}
                      <span className="font-medium text-slate-200">{b.title}</span>
                    </div>
                    {b.camera && (
                      <p className="mt-1.5">
                        <span className="font-medium text-slate-400">{t('Góc máy & chuyển động')}: </span>
                        {b.camera}
                      </p>
                    )}
                    <p className="mt-1">
                      <span className="font-medium text-slate-400">{t('Hình ảnh chi tiết')}: </span>
                      {b.visual ?? b.action}
                    </p>
                    {b.audio && (
                      <p className="mt-1">
                        <span className="font-medium text-slate-400">{t('Âm thanh & lời bình')}: </span>
                        {b.audio}
                      </p>
                    )}
                    {b.dialogue && <div className="mt-1 text-emerald-300">“{b.dialogue.line}”</div>}
                  </div>
                )
              })}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {t('Khả thi')}: {state.script.feasibility.score}/16 · {state.script.feasibility.verdict}
              {state.script.feasibility.notes.length > 0 && ` · ${state.script.feasibility.notes.join(' ')}`}
            </p>
            {state.runStatus === 'waiting' && state.gateStep === 'step2' && (
              <div className="mt-3 flex gap-2">
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                  onClick={() => void api.approveStage(state.projectId, 'step2')}
                >
                  {t('Chuyển thể kịch bản thành prompt')}
                </button>
                <button
                  className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
                  onClick={() => void api.redoStage(state.projectId, 'step2')}
                >
                  {t('Chạy lại kịch bản')}
                </button>
              </div>
            )}
            {state.runStatus === 'running' && state.stage === 'shots' && (
              <p className="mt-2 text-xs text-indigo-300">{t('Agent đang chuyển thể kịch bản...')}</p>
            )}
            {state.stepTimings?.step3?.error && (
              <p className="mt-2 text-xs leading-relaxed text-red-300">{state.stepTimings.step3.error}</p>
            )}
          </section>
        )}

        {state.shots.length > 0 && (
          <section id="result-step3" className={`mt-4 ${selectedStep === 'step3' || selectedStep === 'step6' ? 'rounded-lg ring-1 ring-indigo-500/60 p-2 -m-2' : ''}`}>
            <h3 className="mb-2 font-semibold">{t('Step 3. Chuyển thể kịch bản')}</h3>
            {state.characterMatch && (
              <div className="mb-3 rounded-lg border border-slate-700 bg-slate-900/80 p-3">
                <div className="text-sm font-semibold">{t('Nhân vật từ kho')}</div>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                  {state.characterMatch.characterName
                    ? `${state.characterMatch.characterName} — ${state.characterMatch.reason}`
                    : state.characterMatch.reason}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {t('Yêu cầu từ kịch bản')}: {state.characterMatch.requirement.gender} ·{' '}
                  {state.characterMatch.requirement.ageMin}–{state.characterMatch.requirement.ageMax} ·{' '}
                  {state.characterMatch.requirement.role}
                  {state.characterMatch.requirement.persona ? ` · ${state.characterMatch.requirement.persona}` : ''}
                </p>
                {state.characterMatch.assetsApplied === 'full' && (
                  <p className="mt-1 text-[11px] text-emerald-300">
                    {t('Nhân vật đã có đủ datasheet + RefMod trong kho — Step 4–6 sẽ được bỏ qua.')}
                  </p>
                )}
                {state.runStatus === 'waiting' && state.gateStep === 'step3' && (
                  <label className="mt-2 block space-y-1">
                    <span className="text-[11px] text-slate-400">{t('Đổi nhân vật')}</span>
                    <select
                      className="w-full rounded bg-slate-950 p-2 text-xs text-slate-200"
                      value={state.characterMatch.characterId ?? ''}
                      onChange={(e) =>
                        void api.setCharacter(state.projectId, e.target.value === '' ? null : e.target.value)
                      }
                    >
                      {state.characterMatch.candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.hasFullAssets ? ` — ${t('đủ tài sản')}` : c.hasAnyAssets ? ` — ${t('có một phần tài sản')}` : ` — ${t('chưa có tài sản')}`}
                        </option>
                      ))}
                      <option value="">{t('Tạo nhân vật mới')}</option>
                    </select>
                  </label>
                )}
              </div>
            )}
            <div className="space-y-3">
              {state.shots.map((shot) => {
                const st = state.shotStates[shot.id]
                const take = st?.takes.find((x) => x.id === st.selectedTakeId)
                return (
                  <div key={shot.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      <span>
                        {shot.id} · {shot.framesUsed} frame · {shot.join}
                        {shot.dialogue && ` · “${shot.dialogue.line}”`}
                      </span>
                      {shot.motionClass && (
                        <span
                          className={
                            shot.motionClass === 'complex'
                              ? 'rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-300'
                              : 'rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-300'
                          }
                        >
                          {shot.motionClass === 'complex' ? t('Chuyển động phức tạp') : t('Chuyển động nhẹ')}
                        </span>
                      )}
                      {take && (
                        <span className="text-xs font-medium text-emerald-300">
                          {take.score}/10 · seed {take.seed}
                        </span>
                      )}
                      {st?.status === 'warning' && <span className="text-xs font-medium text-amber-300">{t('Cảnh báo')}</span>}
                    </div>
                    <div className="mt-1 text-sm text-slate-300">{shot.action}</div>
                    {take?.file && (
                      <video
                        key={take.file}
                        controls
                        className="mt-2 max-h-56 w-full rounded-md bg-black"
                        src={mediaUrl(state.projectId, take.file)}
                      />
                    )}
                    {(shot.camera || shot.lens || shot.lighting || shot.composition || shot.actionAxis) && (
                      <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-400">
                        {shot.camera && <div>{t('Góc máy & chuyển động')}: {shot.camera}</div>}
                        {shot.lens && <div>{t('Ống kính')}: {shot.lens}</div>}
                        {shot.lighting && <div>{t('Ánh sáng')}: {shot.lighting}</div>}
                        {shot.composition && <div>{t('Bố cục')}: {shot.composition}</div>}
                        {shot.actionAxis && <div>{t('Trục hành động')}: {shot.actionAxis}</div>}
                      </div>
                    )}
                    <EditableText
                      label={t('Prompt video H3 (sửa trực tiếp)')}
                      value={shot.promptH3 ?? ''}
                      rows={5}
                      onSave={(text) => void api.updateShot(state.projectId, shot.id, { promptH3: text })}
                    />
                  </div>
                )
              })}
            </div>
            <div className="mt-3 flex gap-2">
              {state.runStatus === 'waiting' && state.gateStep === 'step3' && (
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                  onClick={() => void api.approveStage(state.projectId, 'step3')}
                >
                  {hasPersonKeyword ? t('Tạo ảnh nhân vật') : t('Tạo ảnh first frame')}
                </button>
              )}
              <button
                className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
                onClick={() => void api.redoStage(state.projectId, 'step3')}
              >
                {t('Chạy lại từ bước này')}
              </button>
            </div>
            {state.runStatus === 'running' && state.stage === 'datasheet' && (
              <p className="mt-2 text-xs text-indigo-300">{t('Đang tạo ảnh nhân vật...')}</p>
            )}
            {state.stepTimings?.step4?.error && (
              <p className="mt-2 text-xs leading-relaxed text-red-300">{state.stepTimings.step4.error}</p>
            )}
          </section>
        )}

        {shouldShowFrontPromptEditor(state) && (
          <section id="result-step4.1" className="mt-4">
            <h3 className="mb-2 font-semibold">{t('Step 4.1. Prompt tạo ảnh nhân vật')}</h3>
            <EditableText
              label={t('Prompt chân dung chính diện (sửa theo ý anh rồi mới tạo ảnh)')}
              value={ensureCleanIdentityGuard(state.characterBrief?.frontPrompt ?? '')}
              rows={6}
              onSave={(text) => void api.updateFrontPrompt(state.projectId, text)}
            />
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              {t('Đây là nguyên văn prompt sẽ gửi tạo ảnh. Dòng khóa nhận diện sạch ở cuối prompt được giữ đúng một lần khi lưu.')}
            </p>
            <div className="mt-3 flex gap-2">
              {state.runStatus === 'waiting' && state.gateStep === 'step4.1' && (
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                  onClick={() => void api.approveStage(state.projectId, 'step4.1')}
                >
                  {t('Tạo ảnh nhân vật')}
                </button>
              )}
              {state.runStatus === 'waiting' && (
                <button
                  className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
                  onClick={() => void api.redoStage(state.projectId, 'step4')}
                >
                  {t('Viết lại prompt')}
                </button>
              )}
            </div>
          </section>
        )}

        {(state.datasheet ?? []).some((d) => d.angle === 'front') && (
          <section id="result-step4" className={`mt-4 ${selectedStep === 'step4' ? 'rounded-lg ring-1 ring-indigo-500/60 p-2 -m-2' : ''}`}>
            <h3 className="mb-2 font-semibold">{t('Step 4. Tạo chân dung nhân vật')}</h3>
            {state.characterMatch?.assetsApplied === 'full' && (
              <p className="mb-2 text-xs leading-relaxed text-emerald-300">
                {t('Ảnh và RefMod nạp từ kho nhân vật')} ({state.characterMatch.characterName ?? ''}) — {t('không tạo lại ở Step 4–6.')}
              </p>
            )}
            {(() => {
              const front = (state.datasheet ?? []).find((d) => d.angle === 'front')!
              const frontAccessories = (state.characterBrief?.picture1Accessories ?? []).filter((a) => a.trim().length > 0)
              return (
                <figure className="w-48 overflow-hidden rounded-lg border border-indigo-500/70">
                  <img src={mediaUrl(state.projectId, front.file)} alt="front" className="aspect-[3/4] w-full object-cover" />
                  <figcaption className="px-1.5 py-1 text-[10px] text-slate-400">
                    {t('Chân dung chính diện · Picture 1')}
                  </figcaption>
                  {frontAccessories.length > 0 && (
                    <div className="px-1.5 pb-1 text-[10px] text-amber-300">
                      {t('Picture 1 còn phụ kiện')}: {frontAccessories.join(', ')} — {t('nhận diện phải là nhân vật trần')}
                    </div>
                  )}
                </figure>
              )
            })()}
            {state.characterBrief && (
              <div className="mt-3 max-w-xl">
                <EditableText
                  label={t('Prompt chân dung chính diện (sửa theo ý anh rồi mới tạo ảnh)')}
                  value={ensureCleanIdentityGuard(state.characterBrief.frontPrompt ?? '')}
                  rows={5}
                  onSave={(text) => void api.updateFrontPrompt(state.projectId, text)}
                />
                {(() => {
                  const front = (state.datasheet ?? []).find((d) => d.angle === 'front')
                  const current = ensureCleanIdentityGuard(state.characterBrief?.frontPrompt ?? '')
                  return (
                    <>
                      {front?.prompt && (
                        <details className="mt-2 rounded bg-slate-950/60 p-2">
                          <summary className="cursor-pointer text-xs text-slate-300">{t('Prompt tạo ảnh')}</summary>
                          <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-400">{front.prompt}</p>
                        </details>
                      )}
                      {front?.prompt && front.prompt !== current && (
                        <p className="mt-1 text-xs leading-relaxed text-amber-300">
                          {t('Prompt đã sửa khác prompt của ảnh hiện tại — bấm Chạy lại từ bước này để tạo lại chân dung theo prompt mới.')}
                        </p>
                      )}
                    </>
                  )
                })()}
              </div>
            )}
            <div className="mt-3 flex gap-2">
              {state.runStatus === 'waiting' && state.gateStep === 'step4' && (
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                  onClick={() => void api.approveStage(state.projectId, 'step4')}
                >
                  {t('Tạo ảnh datasheet')}
                </button>
              )}
              <button
                className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
                onClick={() => void api.redoStage(state.projectId, 'step4')}
              >
                {t('Chạy lại từ bước này')}
              </button>
            </div>
            {state.stepTimings?.step5?.error && (
              <p className="mt-2 text-xs leading-relaxed text-red-300">{state.stepTimings.step5.error}</p>
            )}
          </section>
        )}

        {(state.datasheet?.length ?? 0) > 1 && (
          <section id="result-step5" className={`mt-4 ${selectedStep === 'step5' ? 'rounded-lg ring-1 ring-indigo-500/60 p-2 -m-2' : ''}`}>
            <h3 className="mb-2 font-semibold">{t('Step 5. Tạo ảnh datasheet')}</h3>
            <div className="grid grid-cols-7 gap-2">
              {[...(state.datasheet ?? [])]
                .sort((a, b) => (a.angle === 'front' ? -1 : b.angle === 'front' ? 1 : 0))
                .map((d) => {
                  const check = (state.datasheetCheck ?? []).find((c) => c.angle === d.angle)
                  const missing = check !== undefined && !check.ok
                  const styleBad = check?.styleOk === false
                  const accessoryBad = check?.accessoryOk === false
                  const bad = missing || styleBad || accessoryBad
                  return (
                    <figure key={d.angle} className={`overflow-hidden rounded-lg border ${bad ? 'border-red-500/80' : d.angle === 'front' ? 'border-indigo-500/70' : 'border-slate-800'}`}>
                      <img src={mediaUrl(state.projectId, d.file)} alt={d.angle} className="aspect-[3/4] w-full object-cover" />
                      <figcaption className="px-1.5 py-1 text-[10px] text-slate-400">
                        {d.angle === 'front' ? t('Chân dung chính diện · Picture 1') : d.angle}
                      </figcaption>
                      {check && (
                        <div className={`px-1.5 pb-1 text-[10px] ${bad ? 'text-red-300' : 'text-emerald-400'}`}>
                          {missing
                            ? `${t('Kiểm tra: chưa đạt')}${check.reason ? ` · ${t(check.reason)}` : ''}`
                            : check.reason === 'Bỏ qua kiểm tra QC (bypass)'
                              ? t('Kiểm tra: bỏ qua (bypass)')
                              : bad
                                ? [
                                    ...(styleBad ? [t('Lệch phong cách so với Picture 1')] : []),
                                    ...(accessoryBad ? [`${t('Còn phụ kiện')}: ${(check.accessories ?? []).join(', ')}`] : []),
                                  ].join(' · ')
                                : t('Kiểm tra: đạt')}
                          {check.regenerated ? ` · ${t('đã sinh lại một lần')}` : ''}
                          {bad && !missing ? ` · ${t('bị loại khỏi RefMod')}` : ''}
                        </div>
                      )}
                      {d.prompt && (
                        <details className="px-1.5 pb-1.5">
                          <summary className="cursor-pointer text-[10px] text-slate-300">{t('Prompt tạo ảnh')}</summary>
                          <p className="mt-1 whitespace-pre-wrap text-[10px] leading-relaxed text-slate-400">{d.prompt}</p>
                        </details>
                      )}
                      {bad && state.runStatus === 'waiting' && state.gateStep === 'step5' && (
                        <div className="px-1.5 pb-1.5">
                          <button
                            className="rounded bg-red-900/70 px-2 py-1 text-[10px] text-red-100 hover:bg-red-800/80"
                            onClick={() => void api.regenerateDatasheetAngle(state.projectId, d.angle)}
                          >
                            {t('Tạo lại ảnh này')}
                          </button>
                        </div>
                      )}
                    </figure>
                  )
                })}
            </div>
            {state.datasheetCheck && state.datasheetCheck.some((c) => !c.ok) && (
              <p className="mt-2 text-xs text-amber-300">
                {t('Bộ datasheet chưa đủ điều kiện qua Step 6: còn ảnh chưa đạt kiểm tra, tạo lại các ảnh đó trước.')}
              </p>
            )}
            {state.datasheetCheck && state.datasheetCheck.some((c) => c.ok && (c.styleOk === false || c.accessoryOk === false)) && (
              <p className="mt-2 text-xs text-amber-300">
                {t('Có góc datasheet lệch phong cách hoặc còn phụ kiện: các góc đó bị loại khỏi RefMod (Picture 1 là nhận diện chính). Tạo lại các góc đó để RefMod đủ 7 ảnh.')}
              </p>
            )}
            <div className="mt-3 flex gap-2">
              {state.runStatus === 'waiting' && state.gateStep === 'step5' && (
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
                  disabled={(state.datasheetCheck ?? []).length < 7 || (state.datasheetCheck ?? []).some((c) => !c.ok)}
                  onClick={() => void api.approveStage(state.projectId, 'step5')}
                >
                  {t('Tạo lora refmod')}
                </button>
              )}
              <button
                className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
                onClick={() => void api.redoStage(state.projectId, 'step5')}
              >
                {t('Chạy lại từ bước này')}
              </button>
            </div>
            {state.stepTimings?.step6?.error && (
              <p className="mt-2 text-xs leading-relaxed text-red-300">{state.stepTimings.step6.error}</p>
            )}
          </section>
        )}

        {state.refmodStep && (
          <section
            id="result-step6"
            className={`mt-4 rounded-lg border p-3 ${selectedStep === 'step6' ? 'border-indigo-500 bg-indigo-950/40' : 'border-slate-800 bg-slate-950/60'}`}
          >
            <h3 className="font-semibold">{t('Step 6. Tạo lora nhân vật')}</h3>
            <p className="mt-1 text-sm text-slate-200">{state.refmodStep.message}</p>
            {state.refmod?.file && (
              <p className="mt-1 text-xs text-slate-400">
                {t('File lora')}: {state.refmod.file}
              </p>
            )}
            {state.refmodStep.mode === 'created' && state.refmod?.identityScore !== undefined && (
              <p className="mt-1 text-xs text-slate-400">
                {t('Điểm nhận diện clip test')}: {state.refmod.identityScore}/10
              </p>
            )}
            <div className="mt-3 flex gap-2">
              {state.runStatus === 'waiting' && state.gateStep === 'step6' && (
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                  onClick={() => void api.approveStage(state.projectId, 'step6')}
                >
                  {t('Tạo first frame')}
                </button>
              )}
              <button
                className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
                onClick={() => void api.redoStage(state.projectId, 'step6')}
              >
                {t('Chạy lại từ bước này')}
              </button>
            </div>
            {state.stepTimings?.step7?.error && (
              <p className="mt-2 text-xs leading-relaxed text-red-300">{state.stepTimings.step7.error}</p>
            )}
          </section>
        )}

        {state.keyframes && Object.keys(state.keyframes).length > 0 && (
          <section id="result-step7" className={`mt-4 ${selectedStep === 'step7' ? 'rounded-lg ring-1 ring-indigo-500/60 p-2 -m-2' : ''}`}>
            <h3 className="mb-2 font-semibold">{t('Step 7. Tạo ảnh first frame')}</h3>
            {state.runStatus === 'waiting' && state.gateStep === 'step7.0' && (
              <div id="result-step7.0" className="mb-3">
                <p className="text-xs text-slate-400">{t('Step 7.0 · Kiểm tra và sửa prompt trước khi sinh ảnh')}</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  {t('Prompt dưới đây là nguyên văn sẽ gửi tạo ảnh cho từng shot. Sửa prompt của shot nào thì ảnh của shot đó được tạo lại.')}
                </p>
                {Object.entries(state.keyframes).flatMap(([shotId, kf]) =>
                  (['first', 'last'] as const)
                    .filter((kind) => (kind === 'first' ? kf.firstPrompt : kf.lastPrompt))
                    .map((kind) => (
                      <EditableText
                        key={`${shotId}-${kind}`}
                        label={`${shotId} · ${kind} frame`}
                        value={(kind === 'first' ? kf.firstPrompt : kf.lastPrompt) ?? ''}
                        rows={5}
                        onSave={(text) => void api.updateKeyframePrompt(state.projectId, shotId, kind, text)}
                      />
                    )),
                )}
                <div className="mt-3 flex gap-2">
                  <button
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                    onClick={() => void api.approveStage(state.projectId, 'step7.0')}
                  >
                    {t('Tạo ảnh first frame')}
                  </button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-4 gap-2">
              {Object.entries(state.keyframes).flatMap(([shotId, kf]) =>
                (['first', 'last'] as const)
                  .filter((kind) => kf[kind])
                  .map((kind) => (
                    <figure key={`${shotId}-${kind}`} className="overflow-hidden rounded-lg border border-slate-800">
                      <img src={mediaUrl(state.projectId, kf[kind]!)} alt={`${shotId} ${kind}`} className="aspect-[9/16] w-full object-cover" />
                      <figcaption className="px-1.5 py-1 text-[10px] text-slate-400">
                        {shotId} · {kind} frame{kf.score !== undefined ? ` · ${kf.score}/10` : ''}
                      </figcaption>
                      {(kind === 'first' ? kf.firstPrompt : kf.lastPrompt) && (
                        <details className="px-1.5 pb-1.5">
                          <summary className="cursor-pointer text-[10px] text-indigo-300">{t('Prompt tạo ảnh')}</summary>
                          <p className="mt-1 whitespace-pre-wrap text-[10px] leading-relaxed text-slate-400">
                            {kind === 'first' ? kf.firstPrompt : kf.lastPrompt}
                          </p>
                        </details>
                      )}
                    </figure>
                  )),
              )}
            </div>
            <div className="mt-3 flex gap-2">
              {state.runStatus === 'waiting' && state.gateStep === 'step7' && (
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                  onClick={() => void api.approveStage(state.projectId, 'step7')}
                >
                  {t('Tạo video')}
                </button>
              )}
              <button
                className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
                onClick={() => void api.redoStage(state.projectId, 'step7')}
              >
                {t('Chạy lại từ bước này')}
              </button>
            </div>
            {state.stepTimings?.step8?.error && (
              <p className="mt-2 text-xs leading-relaxed text-red-300">{state.stepTimings.step8.error}</p>
            )}
          </section>
        )}

        {Object.values(state.shotStates).some((x) => x.selectedTakeId) && (
          <section id="result-step8" className={`mt-4 ${selectedStep === 'step8' ? 'rounded-lg ring-1 ring-indigo-500/60 p-2 -m-2' : ''}`}>
            <h3 className="mb-2 font-semibold">{t('Step 8. Batch video')}</h3>
            <div className="space-y-1.5">
              {state.shots.map((shot) => {
                const st = state.shotStates[shot.id]
                const take = st?.takes.find((x) => x.id === st.selectedTakeId)
                return (
                  <div key={shot.id} className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
                    {shot.id} · {st?.status === 'done' || st?.status === 'warning' ? t('Hoàn thành') : st?.status === 'running' ? t('Đang chạy') : st?.status === 'failed' ? t('Lỗi') : t('Chưa chạy')}
                    {take ? ` · ${take.score}/10 · seed ${take.seed}` : ''}
                    {st?.warning ? ` · ${st.warning}` : ''}
                  </div>
                )
              })}
            </div>
            <div className="mt-3 flex gap-2">
              {state.runStatus === 'waiting' && state.gateStep === 'step8' && (
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                  onClick={() => void api.approveStage(state.projectId, 'step8')}
                >
                  {t('Kiểm tra và cắt frame trùng')}
                </button>
              )}
              <button
                className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
                onClick={() => void api.redoStage(state.projectId, 'step8')}
              >
                {t('Chạy lại từ bước này')}
              </button>
            </div>
            {state.stepTimings?.step9?.error && (
              <p className="mt-2 text-xs leading-relaxed text-red-300">{state.stepTimings.step9.error}</p>
            )}
          </section>
        )}

        {state.dedupePlan && (
          <section id="result-step9" className={`mt-4 ${selectedStep === 'step9' ? 'rounded-lg ring-1 ring-indigo-500/60 p-2 -m-2' : ''}`}>
            <h3 className="mb-2 font-semibold">{t('Step 9. Kiểm tra và cắt frame trùng')}</h3>
            <div className="space-y-1 text-xs text-slate-300">
              {state.dedupePlan.segments.map((seg) => (
                <div key={seg.shotId}>
                  {seg.shotId}: {t('bỏ')} {seg.startFrame} {t('frame đầu')} · {t('lấy')} {seg.frameCount} frame
                </div>
              ))}
              {state.dedupePlan.joins.map((j, i) => (
                <div key={i}>
                  {j.fromShot} → {j.toShot}: {t('bỏ')} {j.overlapDropped} {t('frame trùng')}
                  {j.similarity !== undefined && ` · ${t('tương đồng')} ${j.similarity}`}
                </div>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              {state.runStatus === 'waiting' && state.gateStep === 'step9' && (
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
                  onClick={() => void api.approveStage(state.projectId, 'step9')}
                >
                  {t('Nối video')}
                </button>
              )}
              <button
                className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-800"
                onClick={() => void api.redoStage(state.projectId, 'step9')}
              >
                {t('Chạy lại từ bước này')}
              </button>
            </div>
            {state.stepTimings?.step10?.error && (
              <p className="mt-2 text-xs leading-relaxed text-red-300">{state.stepTimings.step10.error}</p>
            )}
          </section>
        )}

        {state.masterFile && (
          <section id="result-step10" className={`mt-4 ${selectedStep === 'step10' ? 'rounded-lg ring-1 ring-indigo-500/60 p-2 -m-2' : ''}`}>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t('Step 10. Nối video')}</h3>
              <div className="flex gap-1.5">
                <button
                  onClick={() => api.openProjectFile(state.projectId, state.masterFile!)}
                  className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                >
                  {t('Mở file master')}
                </button>
                <button
                  onClick={() => api.openProjectFile(state.projectId, 'qc-report.md')}
                  className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                >
                  {t('Báo cáo QC')}
                </button>
              </div>
            </div>
            <video
              key={state.masterFile}
              controls
              className="mt-2 max-h-[420px] w-full rounded-lg bg-black"
              src={mediaUrl(state.projectId, state.masterFile)}
            />
            {report && (
              <div className="mt-2 text-xs text-slate-400">
                {report.totalFrames} frame · {report.durationSec}s
                {report.refmodIdentityScore !== undefined && ` · RefMod ${report.refmodIdentityScore}/10`}
              </div>
            )}
          </section>
        )}

        {report && (
          <section className="mt-4">
            <h3 className="mb-2 font-semibold">{t('Báo cáo QC')}</h3>
            <div className="overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-2 py-1.5">Shot</th>
                    <th className="px-2 py-1.5">{t('Nối')}</th>
                    <th className="px-2 py-1.5">Frame</th>
                    <th className="px-2 py-1.5">{t('Điểm')}</th>
                    <th className="px-2 py-1.5">Seed</th>
                    <th className="px-2 py-1.5">{t('Khớp thoại')}</th>
                    <th className="px-2 py-1.5">Render</th>
                  </tr>
                </thead>
                <tbody>
                  {report.shots.map((s) => (
                    <tr key={s.shotId} className="border-t border-slate-800/70">
                      <td className="px-2 py-1.5 font-medium">{s.shotId}</td>
                      <td className="px-2 py-1.5">{s.join}</td>
                      <td className="px-2 py-1.5">{s.framesUsed}</td>
                      <td className="px-2 py-1.5">{s.score ?? '—'}</td>
                      <td className="px-2 py-1.5">{s.seed ?? '—'}</td>
                      <td className="px-2 py-1.5">{s.dialogueMatch !== undefined ? `${Math.round(s.dialogueMatch * 100)}%` : '—'}</td>
                      <td className="px-2 py-1.5">{s.renderSec !== undefined ? `${s.renderSec}s` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {report.joins.length > 0 && (
              <div className="mt-2 text-xs text-slate-400">
                {report.joins.map((j, i) => (
                  <div key={i}>
                    {j.fromShot} → {j.toShot}: {t('bỏ')} {j.overlapDropped} {t('frame trùng')}
                    {j.similarity !== undefined && ` · ${t('tương đồng')} ${j.similarity}`}
                  </div>
                ))}
              </div>
            )}
            {report.warnings.length > 0 && (
              <div className="mt-2 rounded-lg border border-amber-800 bg-amber-950/50 p-3 text-xs text-amber-200">
                <div className="font-semibold">{t('Cảnh báo')}</div>
                {report.warnings.map((w, i) => (
                  <div key={i}>· {w}</div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </section>
  )
}
