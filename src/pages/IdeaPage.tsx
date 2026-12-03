import { useMemo, useState } from 'react'
import { api } from '../lib/api'
import { t } from '../lib/i18n'
import { btnPrimary, chipOff, chipOn, hintCls, inputCls, labelCls } from '../lib/ui'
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
    <section className="flex w-[340px] shrink-0 flex-col overflow-y-auto rounded-xl border border-slate-800 bg-slate-900 p-3">
      <div className="mb-3">
        <label className={labelCls}>{t('Kiểu video')}</label>
        <select
          className={inputCls}
          value={params.videoKind}
          onChange={(e) => setKind(e.target.value as VideoKind)}
        >
          <option value="short">{t('Short')}</option>
          <option value="dai_tap">{t('Dài tập')}</option>
          <option value="phim_ngan">{t('Phim ngắn')}</option>
        </select>
        <p className={hintCls}>{params.aspectRatio}</p>
      </div>

      <div className="mb-3">
        <label className={labelCls}>{t('Thời lượng (giây)')}</label>
        <input
          type="number"
          min={5}
          className={inputCls}
          value={params.durationSec}
          onChange={(e) => setParams((p) => ({ ...p, durationSec: Number(e.target.value) }))}
        />
      </div>

      <div className="mb-3">
        <label className={labelCls}>{t('Nội dung video viết về cái gì')}</label>
        <textarea
          className={inputCls}
          rows={2}
          value={params.content}
          onChange={(e) => setParams((p) => ({ ...p, content: e.target.value }))}
          placeholder="Cô gái đạp xe ven hồ buổi sáng"
        />
      </div>

      <div className="mb-3">
        <label className={labelCls}>{t('Thể loại')}</label>
        <div className="flex flex-wrap gap-1.5">
          {GENRE_PRESETS.map((g) => (
            <button
              key={g}
              onClick={() => toggleGenre(g)}
              className={params.genres.includes(g) ? chipOn : chipOff}
            >
              {g}
            </button>
          ))}
          {params.genres
            .filter((g) => !(GENRE_PRESETS as readonly string[]).includes(g))
            .map((g) => (
              <button key={g} onClick={() => toggleGenre(g)} className={chipOn}>
                {g}
              </button>
            ))}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            className={inputCls}
            value={newGenre}
            onChange={(e) => setNewGenre(e.target.value)}
            placeholder={t('Thêm thể loại')}
          />
          <button
            className="shrink-0 rounded-lg border border-slate-700 px-3 text-sm hover:bg-slate-800"
            onClick={() => {
              if (newGenre.trim()) toggleGenre(newGenre.trim())
              setNewGenre('')
            }}
          >
            +
          </button>
        </div>
      </div>

      <div className="mb-3 grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>{t('Nhân vật chính (tùy chọn)')}</label>
          <input className={inputCls} value={params.character} onChange={(e) => setParams((p) => ({ ...p, character: e.target.value }))} />
        </div>
        <div>
          <label className={labelCls}>{t('Bối cảnh (tùy chọn)')}</label>
          <input className={inputCls} value={params.setting} onChange={(e) => setParams((p) => ({ ...p, setting: e.target.value }))} />
        </div>
      </div>

      <div className="mb-3">
        <label className={labelCls}>{t('Âm thanh')}</label>
        <div className="flex gap-1.5">
          <button onClick={() => setParams((p) => ({ ...p, audioMode: 'cam' }))} className={params.audioMode === 'cam' ? chipOn : chipOff}>{t('Video câm')}</button>
          <button onClick={() => setParams((p) => ({ ...p, audioMode: 'thoai' }))} className={params.audioMode === 'thoai' ? chipOn : chipOff}>{t('Video có thoại')}</button>
        </div>
      </div>

      <div className="mb-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs leading-relaxed text-slate-300">
        {t('Ước lượng quy mô')}: {estimate.estimatedShots} {t('shot dự kiến')} · {estimate.estimatedRenderMinutes} {t('phút render ước lượng')} · {estimate.estimatedBatches} {t('batch')}
        {estimate.needsSplitWarning && <div className="mt-1 text-amber-400">{estimate.warningText}</div>}
      </div>

      <div className="border-t border-slate-800 pt-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold">{t('Gợi ý từ Agent')}</h2>
          <button disabled={!valid || busy} onClick={suggest} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50">
            {busy ? t('Đang gọi Agent...') : t('Agent gợi ý ý tưởng')}
          </button>
        </div>
        <div className="space-y-2">
          {ideas.map((idea) => (
            <button
              key={idea.id}
              onClick={() => setSelected(idea)}
              className={`block w-full rounded-lg border p-3 text-left ${selected?.id === idea.id ? 'border-indigo-500 bg-slate-800' : 'border-slate-700 bg-slate-900 hover:border-slate-500'}`}
            >
              <div className="text-sm font-semibold">{idea.title}</div>
              <div className="text-xs text-slate-300">{idea.summary}</div>
              <div className="mt-1 text-[11px] text-slate-500">
                {idea.hook} · {idea.grounded ? t('Có nguồn tìm kiếm') : t('Chưa kiểm chứng ngày')}
              </div>
            </button>
          ))}
        </div>
        {selected && (
          <button disabled={busy} onClick={() => approve(selected.summary, 'agent', selected.grounded)} className={`mt-3 ${btnPrimary}`}>
            {t('Duyệt ý tưởng & chạy')}: {selected.title}
          </button>
        )}
      </div>

      <div className="mt-4 border-t border-slate-800 pt-3">
        <h2 className="mb-2 text-sm font-semibold">{t('Ý tưởng của bạn')}</h2>
        <textarea className={inputCls} rows={3} value={ownIdea} onChange={(e) => setOwnIdea(e.target.value)} />
        <button disabled={!valid || !ownIdea.trim() || busy} onClick={() => approve(ownIdea, 'user')} className={`mt-3 ${btnPrimary}`}>
          {t('Duyệt ý tưởng & chạy')}
        </button>
      </div>

      {error && <div className="mt-3 rounded-lg border border-red-800 bg-red-950/60 p-3 text-xs text-red-200">{t('Lỗi')}: {error}</div>}
    </section>
  )
}
