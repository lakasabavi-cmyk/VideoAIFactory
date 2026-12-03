import { useMemo, useState } from 'react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { estimateScale } from '../lib/pipeline/estimate'
import {
  GENRE_PRESETS,
  defaultAspectForKind,
  type IdeaSuggestion,
  type ProjectParams,
  type VideoKind,
} from '../lib/pipeline/types'

export function IdeaPage({
  onStarted,
}: {
  onStarted: (projectId: string) => void
}) {
  const [params, setParams] = useState<ProjectParams>({
    videoKind: 'short',
    durationSec: 16,
    content: '',
    genres: ['Đạp xe', 'Đời thường'],
    aspectRatio: '9:16',
    audioMode: 'cam',
    character: '',
    setting: '',
  })
  const [ideas, setIdeas] = useState<IdeaSuggestion[]>([])
  const [selected, setSelected] = useState<IdeaSuggestion | null>(null)
  const [ownIdea, setOwnIdea] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [newGenre, setNewGenre] = useState('')

  const estimate = useMemo(() => estimateScale(params), [params])
  const valid = params.content.trim().length > 0 && params.genres.length > 0 && params.durationSec > 0

  const setKind = (k: VideoKind) =>
    setParams((p) => ({ ...p, videoKind: k, aspectRatio: defaultAspectForKind(k) }))

  const toggleGenre = (g: string) =>
    setParams((p) => ({
      ...p,
      genres: p.genres.includes(g) ? p.genres.filter((x) => x !== g) : [...p.genres, g],
    }))

  async function suggest() {
    setBusy(true)
    setError('')
    try {
      const list = await api.suggestIdeas(params)
      setIdeas(list)
      setSelected(list[0] ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function approve(ideaText: string, source: 'agent' | 'user', grounded?: boolean) {
    setBusy(true)
    setError('')
    try {
      const st = await api.approveAndRun(params, ideaText, source, grounded)
      onStarted(st.projectId)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <section className="rounded-2xl bg-slate-900 p-5">
        <h2 className="mb-4 text-lg font-semibold">{t('Thông số video')}</h2>
        <div className="grid grid-cols-2 gap-4">
          <label className="space-y-1">
            <span className="text-sm text-slate-400">{t('Kiểu video')}</span>
            <select
              className="w-full rounded-lg bg-slate-800 p-2"
              value={params.videoKind}
              onChange={(e) => setKind(e.target.value as VideoKind)}
            >
              <option value="short">{t('Short')}</option>
              <option value="dai_tap">{t('Dài tập')}</option>
              <option value="phim_ngan">{t('Phim ngắn')}</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-sm text-slate-400">{t('Thời lượng (giây)')}</span>
            <input
              type="number"
              min={5}
              className="w-full rounded-lg bg-slate-800 p-2"
              value={params.durationSec}
              onChange={(e) => setParams((p) => ({ ...p, durationSec: Number(e.target.value) }))}
            />
          </label>
        </div>
        <label className="mt-4 block space-y-1">
          <span className="text-sm text-slate-400">{t('Nội dung video viết về cái gì')}</span>
          <textarea
            className="w-full rounded-lg bg-slate-800 p-2"
            rows={2}
            value={params.content}
            onChange={(e) => setParams((p) => ({ ...p, content: e.target.value }))}
            placeholder="Cô gái đạp xe ven hồ buổi sáng"
          />
        </label>
        <div className="mt-4">
          <span className="text-sm text-slate-400">{t('Thể loại')}</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {GENRE_PRESETS.map((g) => (
              <button
                key={g}
                onClick={() => toggleGenre(g)}
                className={`rounded-full px-3 py-1 text-sm ${params.genres.includes(g) ? 'bg-teal-600' : 'bg-slate-800'}`}
              >
                {g}
              </button>
            ))}
            {params.genres
              .filter((g) => !(GENRE_PRESETS as readonly string[]).includes(g))
              .map((g) => (
                <button key={g} onClick={() => toggleGenre(g)} className="rounded-full bg-teal-600 px-3 py-1 text-sm">
                  {g}
                </button>
              ))}
          </div>
          <div className="mt-2 flex gap-2">
            <input
              className="rounded-lg bg-slate-800 p-2 text-sm"
              value={newGenre}
              onChange={(e) => setNewGenre(e.target.value)}
              placeholder={t('Thêm thể loại')}
            />
            <button
              className="rounded-lg bg-slate-700 px-3 text-sm"
              onClick={() => {
                if (newGenre.trim()) toggleGenre(newGenre.trim())
                setNewGenre('')
              }}
            >
              +
            </button>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-4">
          <label className="space-y-1">
            <span className="text-sm text-slate-400">{t('Nhân vật chính (tùy chọn)')}</span>
            <input className="w-full rounded-lg bg-slate-800 p-2" value={params.character} onChange={(e) => setParams((p) => ({ ...p, character: e.target.value }))} />
          </label>
          <label className="space-y-1">
            <span className="text-sm text-slate-400">{t('Bối cảnh (tùy chọn)')}</span>
            <input className="w-full rounded-lg bg-slate-800 p-2" value={params.setting} onChange={(e) => setParams((p) => ({ ...p, setting: e.target.value }))} />
          </label>
        </div>
        <div className="mt-4 flex gap-2">
          <span className="text-sm text-slate-400">{t('Âm thanh')}:</span>
          <button onClick={() => setParams((p) => ({ ...p, audioMode: 'cam' }))} className={`rounded-lg px-3 py-1 text-sm ${params.audioMode === 'cam' ? 'bg-teal-600' : 'bg-slate-800'}`}>{t('Video câm')}</button>
          <button onClick={() => setParams((p) => ({ ...p, audioMode: 'thoai' }))} className={`rounded-lg px-3 py-1 text-sm ${params.audioMode === 'thoai' ? 'bg-teal-600' : 'bg-slate-800'}`}>{t('Video có thoại')}</button>
        </div>
        <div className="mt-4 rounded-lg bg-slate-800 p-3 text-sm">
          {t('Ước lượng quy mô')}: {estimate.estimatedShots} {t('shot dự kiến')} · {estimate.estimatedRenderMinutes} {t('phút render ước lượng')} · {estimate.estimatedBatches} {t('batch')}
          {estimate.needsSplitWarning && <div className="mt-1 text-amber-400">{estimate.warningText}</div>}
        </div>
      </section>

      <section className="rounded-2xl bg-slate-900 p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{t('Gợi ý từ Agent')}</h2>
          <button disabled={!valid || busy} onClick={suggest} className="rounded-lg bg-teal-600 px-4 py-2 disabled:opacity-40">
            {busy ? t('Đang gọi Agent...') : t('Agent gợi ý ý tưởng')}
          </button>
        </div>
        <div className="space-y-3">
          {ideas.map((idea) => (
            <button
              key={idea.id}
              onClick={() => setSelected(idea)}
              className={`block w-full rounded-xl border p-4 text-left ${selected?.id === idea.id ? 'border-teal-500 bg-slate-800' : 'border-slate-700 bg-slate-900'}`}
            >
              <div className="font-semibold">{idea.title}</div>
              <div className="text-sm text-slate-300">{idea.summary}</div>
              <div className="mt-1 text-xs text-slate-400">
                {idea.hook} · {idea.grounded ? t('Có nguồn tìm kiếm') : t('Chưa kiểm chứng ngày')}
              </div>
            </button>
          ))}
        </div>
        {selected && (
          <button disabled={busy} onClick={() => approve(selected.summary, 'agent', selected.grounded)} className="mt-4 w-full rounded-lg bg-teal-600 px-4 py-3 font-semibold disabled:opacity-40">
            {t('Duyệt ý tưởng & chạy')}: {selected.title}
          </button>
        )}
      </section>

      <section className="rounded-2xl bg-slate-900 p-5">
        <h2 className="mb-3 text-lg font-semibold">{t('Ý tưởng của bạn')}</h2>
        <textarea className="w-full rounded-lg bg-slate-800 p-2" rows={3} value={ownIdea} onChange={(e) => setOwnIdea(e.target.value)} />
        <button disabled={!valid || !ownIdea.trim() || busy} onClick={() => approve(ownIdea, 'user')} className="mt-3 w-full rounded-lg bg-teal-600 px-4 py-3 font-semibold disabled:opacity-40">
          {t('Duyệt ý tưởng & chạy')}
        </button>
      </section>

      {error && <div className="rounded-lg bg-red-900 p-3 text-sm">{t('Lỗi')}: {error}</div>}
    </div>
  )
}
