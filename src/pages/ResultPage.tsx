import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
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

  if (!state?.script) return <div className="p-6">{t('Chưa có project nào')}</div>
  const s = state.script
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <section className="rounded-2xl bg-slate-900 p-5">
        <h2 className="text-lg font-semibold">{t('Gói chữ Cổng A')}</h2>
        <h3 className="mt-3 font-semibold">{t('Kịch bản')}: {s.title}</h3>
        <p className="text-slate-300">{s.logline}</p>
        <ol className="mt-3 list-decimal space-y-2 pl-5">
          {s.beats.map((b) => (
            <li key={b.id}>
              <b>{b.title}</b> — {b.action}
              {b.dialogue && <div className="text-teal-300">“{b.dialogue.line}”</div>}
            </li>
          ))}
        </ol>
      </section>
      <section className="rounded-2xl bg-slate-900 p-5">
        <h3 className="mb-3 font-semibold">{t('Shot plan')}</h3>
        <div className="space-y-4">
          {state.shots.map((shot) => (
            <div key={shot.id} className="rounded-xl bg-slate-800 p-4">
              <div className="font-semibold">
                {shot.id} · {shot.framesUsed} frame · {shot.join}
                {shot.dialogue && ` · “${shot.dialogue.line}”`}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-sm text-slate-300">
                <div>Framing &amp; Angles: {shot.framingAngles}</div>
                <div>Camera Movements: {shot.cameraMovements}</div>
                <div>Composition &amp; Lens: {shot.compositionLens.focalMm}mm {shot.compositionLens.aperture} — {shot.compositionLens.composition}</div>
                <div>Lighting &amp; Color: {shot.lightingColor}</div>
                <div>Blocking: {shot.blocking}</div>
                <div>Trục hành động: {shot.actionAxis.axis}; máy {shot.actionAxis.cameraSide}; di chuyển {shot.actionAxis.movementDirection}</div>
              </div>
              <details className="mt-2">
                <summary className="cursor-pointer text-sm text-teal-300">{t('Prompt từng shot')}</summary>
                <pre className="mt-2 whitespace-pre-wrap rounded bg-slate-900 p-3 text-xs">{shot.promptH3}</pre>
              </details>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
