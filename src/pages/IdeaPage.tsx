import { useEffect, useMemo, useRef, useState } from 'react'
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
  onSuggestStart,
  onIdeas,
  onSuggestError,
  onOwnIdea,
}: {
  onSuggestStart: (params: ProjectParams) => void
  onIdeas: (ideas: IdeaSuggestion[], params: ProjectParams) => void
  onSuggestError: (message: string) => void
  onOwnIdea: (text: string, params: ProjectParams) => void
}) {
  const [params, setParams] = useState<ProjectParams>({
    videoKind: 'short',
    durationSec: 16,
    content: '',
    genres: [],
    aspectRatio: '9:16',
    audioMode: 'cam',
    character: '',
    setting: '',
    referenceImages: [],
    existingRefmod: '',
  })
  const [refmods, setRefmods] = useState<string[]>([])
  const [refmodState, setRefmodState] = useState<'loading' | 'ok' | 'offline' | 'error'>('loading')
  const [refmodMessage, setRefmodMessage] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [uploadRole, setUploadRole] = useState<'character' | 'product' | 'setting'>('character')

  const loadRefmods = () => {
    setRefmodState('loading')
    api
      .listRefmods()
      .then((r) => {
        if (r.ok) {
          setRefmods(r.refmods)
          setRefmodState('ok')
          setRefmodMessage('')
        } else {
          setRefmods([])
          setRefmodState(r.offline ? 'offline' : 'error')
          setRefmodMessage(r.message)
        }
      })
      .catch(() => {
        setRefmods([])
        setRefmodState('offline')
        setRefmodMessage(t('ComfyUI chưa chạy — mở ComfyUI rồi thử lại'))
      })
  }

  useEffect(() => {
    loadRefmods()
  }, [])

  async function onUploadFiles(files: FileList | null) {
    if (!files) return
    setBusy(true)
    setError('')
    try {
      for (const f of Array.from(files)) {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => {
            const s = String(reader.result)
            resolve(s.slice(s.indexOf(',') + 1))
          }
          reader.onerror = () => reject(new Error('Không đọc được file ảnh'))
          reader.readAsDataURL(f)
        })
        const ref = await api.uploadReference(f.name, base64, uploadRole)
        setParams((p) => ({ ...p, referenceImages: [...(p.referenceImages ?? []), ref] }))
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setError(message)
      onSuggestError(message)
    } finally {
      setBusy(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }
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

  const [busySec, setBusySec] = useState(0)
  useEffect(() => {
    if (!busy) {
      setBusySec(0)
      return
    }
    const t0 = Date.now()
    const iv = setInterval(() => setBusySec(Math.floor((Date.now() - t0) / 1000)), 1000)
    return () => clearInterval(iv)
  }, [busy])

  async function suggest() {
    onSuggestStart(params)
    setBusy(true)
    setError('')
    try {
      const list = await api.suggestIdeas(params)
      onIdeas(list, params)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      setError(message)
      onSuggestError(message)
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
          placeholder="Ví dụ: cô gái nhảy cùng mèo trong phòng khách"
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

      <div className="mb-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
        <label className={labelCls}>{t('Ảnh tham chiếu của bạn')}</label>
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
            value={uploadRole}
            onChange={(e) => setUploadRole(e.target.value as typeof uploadRole)}
          >
            <option value="character">{t('Nhân vật / KOC')}</option>
            <option value="product">{t('Sản phẩm')}</option>
            <option value="setting">{t('Bối cảnh')}</option>
          </select>
          <button
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-md border border-indigo-700 bg-indigo-900/40 px-2.5 py-1.5 text-xs text-indigo-200 hover:bg-indigo-900/70 disabled:opacity-50"
          >
            {t('Tải ảnh lên')}
          </button>
          <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void onUploadFiles(e.target.files)} />
        </div>
        {(params.referenceImages ?? []).length > 0 && (
          <div className="mt-2 space-y-1">
            {(params.referenceImages ?? []).map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                <span className="truncate">
                  {r.name} · {r.role === 'character' ? t('Nhân vật / KOC') : r.role === 'product' ? t('Sản phẩm') : t('Bối cảnh')}
                </span>
                <button
                  className="shrink-0 text-red-400 hover:text-red-300"
                  onClick={() => setParams((p) => ({ ...p, referenceImages: (p.referenceImages ?? []).filter((x) => x.id !== r.id) }))}
                >
                  {t('Xóa')}
                </button>
              </div>
            ))}
          </div>
        )}
        <label className={`${labelCls} mt-3`}>{t('LoRA RefMod có sẵn')}</label>
        <div className="flex gap-1.5">
          <select
            className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
            value={params.existingRefmod ?? ''}
            onChange={(e) => setParams((p) => ({ ...p, existingRefmod: e.target.value }))}
          >
            <option value="">{t('Không dùng LoRA có sẵn')}</option>
            {refmods.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <button
            className="shrink-0 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700 disabled:opacity-50"
            disabled={refmodState === 'loading'}
            onClick={loadRefmods}
          >
            {t('Tải lại')}
          </button>
        </div>
        {refmodState === 'loading' && (
          <p className="mt-1 text-[11px] text-slate-500">{t('Đang kết nối ComfyUI để lấy danh sách RefMod…')}</p>
        )}
        {(refmodState === 'offline' || refmodState === 'error') && (
          <p className="mt-1 text-[11px] text-amber-400">{refmodMessage}</p>
        )}
        {refmodState === 'ok' && refmods.length === 0 && (
          <p className="mt-1 text-[11px] text-slate-500">{t('Chưa thấy LoRA RefMod nào trong ComfyUI (mở ComfyUI rồi bấm Tải lại)')}</p>
        )}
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
            {busy ? `${t('Đang gọi Agent...')} ${busySec}s` : t('AI gợi ý ý tưởng')}
          </button>
        </div>
        {busy && busySec >= 20 && (
          <p className="mb-2 text-[11px] text-amber-400">
            {t('Gemini đang chậm hoặc quá tải, app đang tự thử lại bằng model dự phòng. Nếu quá 2 phút chưa xong, kiểm tra API key trong Cài đặt.')}
          </p>
        )}
        <p className="text-[11px] leading-relaxed text-slate-500">{t('5 ý tưởng sẽ hiện ở cột phải để anh duyệt từng bước.')}</p>
      </div>

      <div className="mt-4 border-t border-slate-800 pt-3">
        <h2 className="mb-2 text-sm font-semibold">{t('Ý tưởng của bạn')}</h2>
        <textarea className={inputCls} rows={3} value={ownIdea} onChange={(e) => setOwnIdea(e.target.value)} />
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{t('App chạy pipeline: Step 1 kịch bản → Step 2 prompt & shot → Step 3 ảnh & dataset → Step 4 LoRA RefMod → Step 5 render → Step 6 nối shot → Final ghép')}</p>
        <button disabled={!valid || !ownIdea.trim() || busy} onClick={() => onOwnIdea(ownIdea.trim(), params)} className={`mt-3 ${btnPrimary}`}>
          {t('Đưa vào dây chuyền')}
        </button>
      </div>

      {error && <div className="mt-3 rounded-lg border border-red-800 bg-red-950/60 p-3 text-xs text-red-200">{t('Lỗi')}: {error}</div>}
    </section>
  )
}
