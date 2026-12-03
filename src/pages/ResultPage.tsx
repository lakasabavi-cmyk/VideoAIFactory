import { useEffect, useState } from 'react'
import { api, mediaUrl } from '../lib/api'
import { t } from '../lib/i18n'
import { panelCls, panelHeadCls, panelTitleCls } from '../lib/ui'
import type { ProjectState } from '../lib/pipeline/types'

export function ResultPage({ projectId }: { projectId: string | null }) {
  const [state, setState] = useState<ProjectState | null>(null)
  useEffect(() => {
    api.listProjects().then((list) => {
      const found = projectId ? list.find((p) => p.projectId === projectId) : list[0]
      if (found) setState(found)
    })
    return api.onState((s) => {
      if (!projectId || s.projectId === projectId) setState(s)
    })
  }, [projectId])

  if (!state)
    return (
      <section className={`${panelCls} min-w-0 flex-1`}>
        <div className={panelHeadCls}>
          <h2 className={panelTitleCls}>{t('Kết quả')}</h2>
        </div>
        <p className="px-3 py-4 text-xs leading-relaxed text-slate-500">{t('Chưa có project nào')}</p>
      </section>
    )

  const report = state.qcReport
  return (
    <section className={`${panelCls} min-w-0 flex-1`}>
      <div className={panelHeadCls}>
        <h2 className={panelTitleCls}>{t('Kết quả')}</h2>
        <span className="text-[11px] text-slate-500">
          {state.runStatus === 'done' ? t('Bản final') : state.stageProgress ?? state.stage}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {state.masterFile && (
          <section>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t('Video master')}</h3>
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

        {state.datasheet && state.datasheet.length > 0 && (
          <section className="mt-4">
            <h3 className="mb-2 font-semibold">Datasheet</h3>
            <div className="grid grid-cols-6 gap-2">
              {state.datasheet.map((d) => (
                <figure key={d.angle} className="overflow-hidden rounded-lg border border-slate-800">
                  <img src={mediaUrl(state.projectId, d.file)} alt={d.angle} className="aspect-[3/4] w-full object-cover" />
                  <figcaption className="px-1.5 py-1 text-[10px] text-slate-400">
                    {d.angle} · {d.score}/10
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}

        {state.script && (
          <section className="mt-4">
            <h3 className="font-semibold">{t('Kịch bản')}: {state.script.title}</h3>
            <p className="text-sm text-slate-300">{state.script.logline}</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm">
              {state.script.beats.map((b) => (
                <li key={b.id}>
                  <b>{b.title}</b> — {b.action}
                  {b.dialogue && <div className="text-emerald-300">“{b.dialogue.line}”</div>}
                </li>
              ))}
            </ol>
          </section>
        )}

        {state.shots.length > 0 && (
          <section className="mt-4">
            <h3 className="mb-2 font-semibold">{t('Shot plan')}</h3>
            <div className="space-y-3">
              {state.shots.map((shot) => {
                const st = state.shotStates[shot.id]
                const take = st?.takes.find((x) => x.id === st.selectedTakeId)
                const kf = state.keyframes?.[shot.id]
                return (
                  <div key={shot.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      <span>
                        {shot.id} · {shot.framesUsed} frame · {shot.join}
                        {shot.dialogue && ` · “${shot.dialogue.line}”`}
                      </span>
                      {take && <span className="text-xs font-medium text-emerald-300">{take.score}/10 · seed {take.seed}</span>}
                      {st?.status === 'warning' && <span className="text-xs font-medium text-amber-300">{t('Cảnh báo')}</span>}
                    </div>
                    <div className="mt-1 text-sm text-slate-300">{shot.action}</div>
                    {kf?.first && (
                      <img
                        src={mediaUrl(state.projectId, kf.first)}
                        alt={`${shot.id} first frame`}
                        className="mt-2 max-h-40 rounded-md border border-slate-800 object-contain"
                      />
                    )}
                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-400">
                      <div>Framing &amp; Angles: {shot.framingAngles}</div>
                      <div>Camera Movements: {shot.cameraMovements}</div>
                      <div>Composition &amp; Lens: {shot.compositionLens.focalMm}mm {shot.compositionLens.aperture} — {shot.compositionLens.composition}</div>
                      <div>Lighting &amp; Color: {shot.lightingColor}</div>
                      <div>Blocking: {shot.blocking}</div>
                      <div>{t('Trục hành động')}: {shot.actionAxis.axis}; {shot.actionAxis.cameraSide}; {shot.actionAxis.movementDirection}</div>
                    </div>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-indigo-300">{t('Prompt từng shot')}</summary>
                      <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-900 p-3 text-xs">{st?.revisedPrompt ?? shot.promptH3}</pre>
                    </details>
                  </div>
                )
              })}
            </div>
          </section>
        )}
      </div>
    </section>
  )
}
