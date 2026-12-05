import { useEffect, useMemo, useState } from 'react'
import { api, motionMediaUrl } from '../lib/api'
import { t } from '../lib/i18n'
import { btnGhost, btnPrimary, hintCls, inputCls, labelCls, panelCls, panelHeadCls, panelTitleCls } from '../lib/ui'
import type { CharacterRecord } from '../lib/pipeline/characters'
import {
  higherSize,
  megapixelsForSize,
  MOTION_EXPRESSIONS,
  MOTION_RANDOM,
  sizeLabel,
  sizePresetsForAspect,
  snapSize,
  type MotionGroundingKind,
  type MotionReferenceMedia,
  type MotionSize,
  type MotionTestRecord,
  type MotionTestState,
} from '../lib/pipeline/motionTest'
import { agentToolLabelForStep } from '../lib/pipeline/stepModels'
import type { AspectRatio } from '../lib/pipeline/types'

function formatElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return s > 0 ? `${m}m${s}s` : `${m}m`
}

function statusLabel(status: MotionTestRecord['status']): string {
  if (status === 'done') return t('Hoàn thành')
  if (status === 'error') return t('Lỗi')
  if (status === 'running') return t('Đang chạy')
  return t('Chờ chạy')
}

function statusCls(status: MotionTestRecord['status']): string {
  if (status === 'done') return 'text-emerald-400'
  if (status === 'error') return 'text-red-400'
  if (status === 'running') return 'text-indigo-300'
  return 'text-slate-400'
}

function cardCls(status: MotionTestRecord['status']): string {
  if (status === 'error') return 'border-red-900 bg-red-950/30'
  if (status === 'done') return 'border-emerald-900 bg-emerald-950/30'
  if (status === 'running') return 'border-indigo-800 bg-indigo-950/30'
  return 'border-slate-800 bg-slate-900/60'
}

/** % hoàn thiện ước lượng cho task video đang chạy (render ~75s máy mỗi giây video). */
function taskPercent(rec: MotionTestRecord, now: number): number {
  if (rec.status === 'done') return 100
  if (rec.status === 'error') return 0
  if (rec.status !== 'running' || !rec.startedAt) return 0
  const elapsedSec = (now - Date.parse(rec.startedAt)) / 1000
  const expected = Math.max(30, rec.durationSec * 75)
  return Math.min(90, Math.max(1, Math.floor((elapsedSec / expected) * 90)))
}

function groundingLabel(kind: MotionGroundingKind, grounded: boolean): string {
  if (kind === 'reference') return t('Động tác từ video/ảnh tham chiếu')
  if (kind === 'research' && grounded) return t('Động tác từ tra cứu có nguồn')
  return t('Động tác chưa kiểm chứng nguồn')
}

function MotionResultCard({
  rec,
  running,
  pickOrder,
  onTogglePick,
  onDelete,
  onSavePrompt,
  onRerun,
}: {
  rec: MotionTestRecord
  running: boolean
  /** Số thứ tự ghép (1-based) nếu clip đang được chọn ghép, 0 nếu không. */
  pickOrder: number
  onTogglePick: (id: string) => void
  onDelete: (id: string) => void
  onSavePrompt: (id: string, prompt: string) => void
  onRerun: (id: string, size: MotionSize, prompt: string) => void
}) {
  const [showPrompt, setShowPrompt] = useState(false)
  const [promptText, setPromptText] = useState(rec.prompt)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const presets = sizePresetsForAspect(rec.aspect)
  const [rerunSize, setRerunSize] = useState<MotionSize>(() => higherSize(rec.aspect, { width: rec.width, height: rec.height }))
  useEffect(() => setPromptText(rec.prompt), [rec.prompt])
  const dirty = promptText !== rec.prompt
  return (
    <div className={`rounded-lg border p-2.5 ${cardCls(rec.status)}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-semibold text-slate-200">
          {rec.id}
          {rec.parentId ? <span className="ml-1 font-normal text-slate-400">· {t('bản độ phân giải cao')}</span> : null}
        </span>
        <span className={`shrink-0 text-[10px] font-medium ${statusCls(rec.status)}`}>{statusLabel(rec.status)}</span>
      </div>
      <div className="mt-0.5 text-[11px] text-slate-400">
        seed {rec.seed} · {rec.width}×{rec.height} · {rec.durationSec}s · {rec.characterName}
        {rec.renderSec > 0 ? ` · ${t('chạy')} ${rec.renderSec}s` : ''}
      </div>
      <div className="mt-0.5 text-[11px] text-slate-500">
        {t('Tạo lúc')} {new Date(rec.finishedAt || rec.createdAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}
      </div>
      {rec.status === 'done' && rec.videoFile && (
        <div className="relative mt-2">
          <video
            className="w-full rounded-lg bg-black"
            src={motionMediaUrl(rec.videoFile)}
            controls
            loop
            muted
            playsInline
          />
          {pickOrder > 0 && (
            <span className="absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-sky-600 text-xs font-bold text-white shadow">
              {pickOrder}
            </span>
          )}
        </div>
      )}
      {rec.status === 'running' && <div className="mt-2 text-[11px] text-indigo-300">{t('Đang render trên ComfyUI…')}</div>}
      {rec.status === 'error' && rec.error && <div className="mt-1 text-[11px] leading-snug text-red-300">{rec.error}</div>}

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {rec.status === 'done' && rec.kind === 'test' && (
          <button
            className={
              pickOrder > 0
                ? 'rounded-md border border-sky-600 bg-sky-950/60 px-2 py-1 text-xs text-sky-200'
                : btnGhost
            }
            onClick={() => onTogglePick(rec.id)}
          >
            {pickOrder > 0 ? `${t('Ghép')} #${pickOrder}` : t('Chọn ghép')}
          </button>
        )}
        <button className={btnGhost} onClick={() => setShowPrompt((v) => !v)}>
          {showPrompt ? t('Ẩn prompt') : t('Hiện prompt')}
        </button>
        {confirmDelete ? (
          <>
            <button className="rounded-md border border-red-700 bg-red-950/60 px-2 py-1 text-xs text-red-200 hover:bg-red-900/60" onClick={() => onDelete(rec.id)}>
              {t('Xóa hẳn')}
            </button>
            <button className={btnGhost} onClick={() => setConfirmDelete(false)}>
              {t('Hủy')}
            </button>
          </>
        ) : (
          <button className={btnGhost} onClick={() => setConfirmDelete(true)}>
            {t('Xóa')}
          </button>
        )}
      </div>

      {showPrompt && (
        <div className="mt-2">
          <textarea
            className="w-full rounded bg-slate-900 p-2 text-xs leading-relaxed text-slate-200"
            rows={5}
            value={promptText}
            onChange={(e) => setPromptText(e.target.value)}
          />
          {dirty && (
            <button
              className="mt-1 rounded bg-indigo-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-indigo-500"
              onClick={() => onSavePrompt(rec.id, promptText)}
            >
              {t('Lưu prompt')}
            </button>
          )}
        </div>
      )}

      {rec.status === 'done' && rec.kind === 'test' && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <select
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
            value={sizeLabel(rerunSize)}
            onChange={(e) => {
              const found = presets.find((p) => sizeLabel(p) === e.target.value)
              if (found) setRerunSize(found)
            }}
          >
            {presets
              .filter((p) => megapixelsForSize(p) > megapixelsForSize({ width: rec.width, height: rec.height }) + 0.01)
              .map((p) => (
                <option key={sizeLabel(p)} value={sizeLabel(p)}>
                  {sizeLabel(p)}
                </option>
              ))}
          </select>
          <button className={btnGhost} disabled={running} onClick={() => onRerun(rec.id, rerunSize, promptText)}>
            {t('Chạy lại độ phân giải cao')}
          </button>
        </div>
      )}
    </div>
  )
}

export function MotionTestPage() {
  const [state, setState] = useState<MotionTestState | null>(null)
  const [characters, setCharacters] = useState<CharacterRecord[]>([])
  const [agentLabel, setAgentLabel] = useState('')
  const [gpu, setGpu] = useState<{ tempC: number; utilPercent: number } | null>(null)
  const [now, setNow] = useState(Date.now())
  const [startError, setStartError] = useState('')
  const [stitchPick, setStitchPick] = useState<string[]>([])
  const [stitching, setStitching] = useState(false)
  const togglePick = (id: string) =>
    setStitchPick((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 10 ? prev : [...prev, id]))
  const runStitch = async () => {
    setStitching(true)
    try {
      await api.motionStitch(stitchPick)
      setStitchPick([])
    } catch (e) {
      setStartError(e instanceof Error ? e.message : String(e))
    } finally {
      setStitching(false)
    }
  }

  const [aspect, setAspect] = useState<AspectRatio>('9:16')
  const [sizeChoice, setSizeChoice] = useState<string>(sizeLabel(sizePresetsForAspect('9:16')[0]))
  const [customWidth, setCustomWidth] = useState(480)
  const [customHeight, setCustomHeight] = useState(864)
  const [durationSec, setDurationSec] = useState(3)
  const [topic, setTopic] = useState('')
  const [movementMode, setMovementMode] = useState<'random' | 'specific'>('random')
  const [movementText, setMovementText] = useState('')
  const [expression, setExpression] = useState<string>('Nhí nhảnh')
  const [expressionCustom, setExpressionCustom] = useState('')
  const [characterId, setCharacterId] = useState('lakasa-nguyen')
  const [setting, setSetting] = useState('')
  const [outfit, setOutfit] = useState('')
  const [count, setCount] = useState(5)
  const [seed, setSeed] = useState(0)
  const [freshPrompts, setFreshPrompts] = useState(false)
  const [referenceMedia, setReferenceMedia] = useState<MotionReferenceMedia[]>([])
  const [youtubeUrl, setYoutubeUrl] = useState('')
  const [youtubeUrls, setYoutubeUrls] = useState<string[]>([])
  const [useReferenceSource, setUseReferenceSource] = useState(true)
  const addYoutubeLink = () => {
    const url = youtubeUrl.trim()
    if (!/youtube\.com\/(shorts\/|watch\?v=)|youtu\.be\//i.test(url)) return
    setYoutubeUrls((prev) => (prev.includes(url) ? prev : [...prev, url]))
    setYoutubeUrl('')
  }
  const [refError, setRefError] = useState('')

  const onReferenceFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    setRefError('')
    try {
      for (const f of Array.from(files)) {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
          reader.onerror = () => reject(new Error(t('Không đọc được file tham chiếu.')))
          reader.readAsDataURL(f)
        })
        const ref = await api.motionUploadReference(f.name, base64)
        setReferenceMedia((prev) => [...prev, ref])
      }
    } catch (e) {
      setRefError(e instanceof Error ? e.message : String(e))
    }
  }
  const [showAddRefmod, setShowAddRefmod] = useState(false)
  const [videosPerRow, setVideosPerRow] = useState<number>(() => {
    const saved = Number(localStorage.getItem('motion-videos-per-row'))
    return saved >= 1 && saved <= 4 ? saved : 3
  })
  const changeVideosPerRow = (n: number) => {
    setVideosPerRow(n)
    localStorage.setItem('motion-videos-per-row', String(n))
  }
  const [newCharName, setNewCharName] = useState('')
  const [newRefmodFile, setNewRefmodFile] = useState('')
  const [newCharGender, setNewCharGender] = useState<'female' | 'male' | 'creature'>('female')

  const addRefmodCharacter = async () => {
    const name = newCharName.trim()
    const refmod = newRefmodFile.trim()
    if (!name || !refmod) return
    const created = await api.addCharacter({
      name,
      refmod: refmod.endsWith('.safetensors') ? refmod : `${refmod}.safetensors`,
      gender: newCharGender,
      age_range: '20-35',
      role: newCharGender === 'female' ? 'Mẫu nữ' : newCharGender === 'male' ? 'Mẫu nam' : 'Sinh vật',
      persona: '',
      appearance_tags: [],
      status: 'active',
    })
    const list = await api.listCharacters()
    setCharacters(list)
    setCharacterId(created.id)
    setShowAddRefmod(false)
    setNewCharName('')
    setNewRefmodFile('')
  }

  useEffect(() => {
    api.motionList().then(setState).catch(() => undefined)
    api.listCharacters().then(setCharacters).catch(() => undefined)
    api
      .getSettings()
      .then((s) => setAgentLabel(agentToolLabelForStep('motion-test', s.agent)))
      .catch(() => undefined)
    const off = api.onMotionState(setState)
    const timer = setInterval(() => {
      setNow(Date.now())
      api.gpuStats().then(setGpu).catch(() => undefined)
    }, 3000)
    return () => {
      off()
      clearInterval(timer)
    }
  }, [])

  const presets = sizePresetsForAspect(aspect)
  const chosenSize: MotionSize =
    sizeChoice === 'custom'
      ? snapSize({ width: customWidth, height: customHeight })
      : (presets.find((p) => sizeLabel(p) === sizeChoice) ?? presets[0])

  const character = characters.find((c) => c.id === characterId)
  const characterNoRefmod = !!character && !character.refmod.trim()
  const running = state?.running ?? false

  const [pageSize, setPageSize] = useState<number>(() => {
    const saved = Number(localStorage.getItem('motion-page-size'))
    return [10, 20, 30, 40, 50].includes(saved) ? saved : 20
  })
  const [page, setPage] = useState(1)
  const changePageSize = (n: number) => {
    setPageSize(n)
    localStorage.setItem('motion-page-size', String(n))
    setPage(1)
  }
  const batches = useMemo(() => {
    const map = new Map<string, MotionTestRecord[]>()
    for (const rec of state?.items ?? []) {
      const list = map.get(rec.batchId) ?? []
      list.push(rec)
      map.set(rec.batchId, list)
    }
    return [...map.entries()].map(([batchId, items]) => ({
      batchId,
      items: items.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
      createdAt: items[0]?.createdAt ?? '',
    }))
  }, [state])
  // Chia trang theo tổng số video: mỗi trang chứa tối đa pageSize video,
  // batch dài bị cắt qua trang kế tiếp (tiêu đề batch lặp lại ở trang sau).
  const { pageBatches, pageCount } = useMemo(() => {
    const total = batches.reduce((a, b) => a + b.items.length, 0)
    const count = Math.max(1, Math.ceil(total / pageSize))
    const current = Math.min(page, count)
    let skip = (current - 1) * pageSize
    let take = pageSize
    const out: typeof batches = []
    for (const b of batches) {
      if (take <= 0) break
      if (skip >= b.items.length) {
        skip -= b.items.length
        continue
      }
      const slice = b.items.slice(skip, skip + take)
      skip = 0
      take -= slice.length
      out.push({ ...b, items: slice })
    }
    return { pageBatches: out, pageCount: count }
  }, [batches, page, pageSize])
  const safePage = Math.min(page, pageCount)

  const start = async () => {
    setStartError('')
    try {
      await api.motionStart(
        {
          aspectRatio: aspect,
          durationSec,
          width: chosenSize.width,
          height: chosenSize.height,
          topic: topic.trim(),
          movement: movementMode === 'random' ? MOTION_RANDOM : movementText.trim(),
          cameraAngle: MOTION_RANDOM,
          cameraMove: MOTION_RANDOM,
          expression: expression === '__custom' ? expressionCustom.trim() : expression,
          characterId,
          setting: setting.trim(),
          outfit: outfit.trim(),
          count,
          seed,
          referenceMedia,
          youtubeUrls,
          useReferenceSource,
        },
        freshPrompts,
      )
    } catch (e) {
      setStartError(e instanceof Error ? e.message : String(e))
    }
  }

  const agentElapsed = state?.agentStartedAt ? now - Date.parse(state.agentStartedAt) : 0

  return (
    <div className="flex h-full min-h-0 gap-3 p-3">
      {/* Cột trái: task */}
      <section className={`${panelCls} w-60 shrink-0`}>
        <div className={panelHeadCls}>
          <h2 className={panelTitleCls}>{t('Danh sách Task')}</h2>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {state?.agentRunning && (
            <div className="rounded-lg border border-indigo-800 bg-indigo-950/30 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-200">{t('Agent viết prompt động tác')}</span>
                <span className="text-[10px] font-medium text-indigo-300">{t('Đang chạy')}</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {Math.min(90, Math.max(1, Math.floor((agentElapsed / 1000 / 30) * 90)))}% · {formatElapsed(agentElapsed)}
                {agentLabel ? ` · ${agentLabel}` : ''}
              </div>
            </div>
          )}
          {state?.agentWarning && (
            <div className="mt-2 rounded-lg border border-amber-800 bg-amber-950/50 p-2 text-[11px] leading-snug text-amber-200">
              {state.agentWarning}
            </div>
          )}
          {state?.resting && (
            <div className="mt-2 rounded-lg border border-sky-800 bg-sky-950/50 p-2 text-xs text-sky-200">
              <div className="font-semibold">{t('Đang nghỉ làm mát')}</div>
              <div>{state.resting.reason}</div>
              <div>
                GPU {state.resting.tempC ?? '—'}°C · {t('chạy tiếp khi dưới')} {state.resting.untilBelowC}°C
              </div>
            </div>
          )}
          {pageBatches.map((batch) => (
            <div key={batch.batchId} className="mt-3">
              <div className="text-xs font-semibold text-slate-300">
                Batch {batch.batchId} · {batch.items[0]?.topic || t('Test động tác')}
              </div>
              <div className="mt-1.5 space-y-1.5">
                {batch.items.map((rec) => {
                  const elapsed = rec.startedAt
                    ? (rec.finishedAt ? Date.parse(rec.finishedAt) : now) - Date.parse(rec.startedAt)
                    : 0
                  return (
                    <div key={rec.id} className={`ml-4 rounded-lg border px-2.5 py-1.5 ${cardCls(rec.status)}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[11px] text-slate-300">
                          {rec.id} · {rec.width}×{rec.height}
                        </span>
                        <span className={`shrink-0 text-[10px] font-medium ${statusCls(rec.status)}`}>{statusLabel(rec.status)}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {taskPercent(rec, now)}% · {formatElapsed(elapsed)} · 10Eros H3
                        {rec.status === 'running' && gpu ? ` · GPU ${gpu.tempC}°C · ${gpu.utilPercent}%` : ''}
                      </div>
                      {rec.status === 'error' && rec.error && (
                        <div className="mt-0.5 text-[11px] leading-snug text-red-300">{rec.error}</div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
          {batches.length === 0 && !state?.agentRunning && (
            <div className="text-xs text-slate-500">{t('Chưa có batch test nào. Cài đặt ở cột giữa rồi nhấn Start.')}</div>
          )}
        </div>
      </section>

      {/* Cột giữa: cài đặt */}
      <section className={`${panelCls} w-80 shrink-0`}>
        <div className={panelHeadCls}>
          <h2 className={panelTitleCls}>{t('Cài đặt test động tác')}</h2>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
          <div>
            <label className={labelCls}>{t('Nhân vật')}</label>
            <select className={inputCls} value={characterId} onChange={(e) => setCharacterId(e.target.value)}>
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.refmod.trim() ? '' : ` (${t('chưa có RefMod')})`}
                </option>
              ))}
            </select>
            <button type="button" className="mt-1 text-[11px] text-sky-300 underline" onClick={() => setShowAddRefmod(!showAddRefmod)}>
              {t('Thêm RefMod mới')}
            </button>
            {showAddRefmod && (
              <div className="mt-1 space-y-1.5 rounded-lg border border-slate-700 p-2">
                <input className={inputCls} value={newCharName} onChange={(e) => setNewCharName(e.target.value)} placeholder={t('Tên nhân vật, vd: Tố Tố')} />
                <input className={inputCls} value={newRefmodFile} onChange={(e) => setNewRefmodFile(e.target.value)} placeholder={t('Tên file RefMod, vd: tien_to_to.safetensors')} />
                <label className={labelCls}>{t('Giới tính')}</label>
                <select className={inputCls} value={newCharGender} onChange={(e) => setNewCharGender(e.target.value as 'female' | 'male' | 'creature')}>
                  <option value="female">{t('Nữ')}</option>
                  <option value="male">{t('Nam')}</option>
                  <option value="creature">{t('Sinh vật')}</option>
                </select>
                <p className="text-[11px] opacity-70">{t('Nhân vật nữ được app tự gắn từ khóa dáng người mẫu vào prompt để chống chân tay to.')}</p>
                <button type="button" className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-medium text-white" onClick={addRefmodCharacter}>
                  {t('Thêm vào danh sách')}
                </button>
                <p className="text-[11px] opacity-70">{t('File RefMod phải nằm trong thư mục models/refmods của ComfyUI. Thêm xong là chọn chạy test ngay.')}</p>
              </div>
            )}
            {characterNoRefmod && (
              <div className="mt-1 rounded-lg border border-amber-800 bg-amber-950/50 p-2 text-[11px] leading-snug text-amber-200">
                {t('Nhân vật này chưa có RefMod. Hãy tạo RefMod ở pipeline chính (Step 4–6: chân dung → datasheet → RefMod) rồi quay lại đây.')}
              </div>
            )}
          </div>
          <div>
            <label className={labelCls}>{t('Chủ đề (nội dung)')}</label>
            <input className={inputCls} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder={t('vd: nhảy K-pop')} />
          </div>
          <div>
            <label className={labelCls}>{t('Động tác')}</label>
            <select className={inputCls} value={movementMode} onChange={(e) => setMovementMode(e.target.value as 'random' | 'specific')}>
              <option value="random">{t('Ngẫu nhiên')}</option>
              <option value="specific">{t('Chỉ định cụ thể')}</option>
            </select>
            {movementMode === 'specific' && (
              <input
                className={`${inputCls} mt-2`}
                value={movementText}
                onChange={(e) => setMovementText(e.target.value)}
                placeholder={t('vd: sóng tay, nhún vai theo nhịp')}
              />
            )}
          </div>
          <div>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={useReferenceSource} onChange={(e) => setUseReferenceSource(e.target.checked)} />
              {t('Dùng nguồn tham chiếu Shorts (tắt = Agent tự sáng tạo động tác, tiết kiệm token)')}
            </label>
            <label className={labelCls}>{t('Link YouTube Shorts tham chiếu')}</label>
            <div className="flex gap-1.5">
              <input
                className={inputCls}
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addYoutubeLink()}
                placeholder={t('Dán link Shorts mẫu, vd: https://www.youtube.com/shorts/...')}
              />
              <button type="button" className="shrink-0 rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-medium text-white" onClick={addYoutubeLink}>
                {t('Gửi link')}
              </button>
            </div>
            <div className={hintCls}>
              {t('Gửi link thay cho đính kèm video, đỡ mất công tải. Có link thì Agent xem video đó và tạo prompt giống video mẫu. Không có link thì Agent tự tìm Shorts cùng chủ đề.')}
            </div>
            {youtubeUrls.length > 0 && (
              <div className="mt-1.5 space-y-1">
                {youtubeUrls.map((u) => (
                  <div key={u} className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900/60 px-2 py-1 text-[11px] text-slate-300">
                    <span className="truncate">YouTube · {u}</span>
                    <button className={btnGhost} onClick={() => setYoutubeUrls((prev) => prev.filter((x) => x !== u))}>
                      {t('Bỏ')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <label className={labelCls}>{t('Video/ảnh tham chiếu động tác')}</label>
            <input
              className={inputCls}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,.mov,image/jpeg,image/png"
              multiple
              onChange={(e) => void onReferenceFiles(e.target.files)}
            />
            <div className={hintCls}>
              {t('Có tham chiếu thì Agent xem video/ảnh để lấy động tác thật. Không có thì Agent tra cứu động tác thật của chủ đề trước khi viết prompt — không tự bịa động tác.')}
            </div>
            {referenceMedia.length > 0 && (
              <div className="mt-1.5 space-y-1">
                {referenceMedia.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900/60 px-2 py-1 text-[11px] text-slate-300">
                    <span className="truncate">
                      {r.kind === 'video' ? t('Video') : t('Ảnh')} · {r.name} · {(r.sizeBytes / 1024 / 1024).toFixed(1)}MB
                    </span>
                    <button className={btnGhost} onClick={() => setReferenceMedia((prev) => prev.filter((x) => x.id !== r.id))}>
                      {t('Bỏ')}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {refError && <div className="mt-1 text-[11px] leading-snug text-red-300">{refError}</div>}
          </div>
          <div>
            <label className={labelCls}>{t('Biểu cảm')}</label>
            <select className={inputCls} value={expression} onChange={(e) => setExpression(e.target.value)}>
              {MOTION_EXPRESSIONS.map((x) => (
                <option key={x} value={x}>
                  {t(x)}
                </option>
              ))}
              <option value="__custom">{t('Tự nhập')}</option>
            </select>
            {expression === '__custom' && (
              <input className={`${inputCls} mt-2`} value={expressionCustom} onChange={(e) => setExpressionCustom(e.target.value)} />
            )}
          </div>
          <div>
            <label className={labelCls}>{t('Trang phục')}</label>
            <input className={inputCls} value={outfit} onChange={(e) => setOutfit(e.target.value)} placeholder={t('vd: váy ngắn màu đỏ, giày cao gót trắng')} />
            <div className={hintCls}>{t('Để trống hoặc gõ none thì model tự chọn trang phục trong RefMod hoặc tự tạo. Gõ trang phục thì app gắn vào mọi prompt của batch.')}</div>
          </div>
          <div>
            <label className={labelCls}>{t('Bối cảnh')}</label>
            <input className={inputCls} value={setting} onChange={(e) => setSetting(e.target.value)} placeholder={t('vd: nhà tắm sáng sủa, gạch trắng')} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={labelCls}>{t('Tỷ lệ màn hình')}</label>
              <select
                className={inputCls}
                value={aspect}
                onChange={(e) => {
                  const next = e.target.value as AspectRatio
                  setAspect(next)
                  setSizeChoice(sizeLabel(sizePresetsForAspect(next)[0]))
                }}
              >
                <option value="9:16">9:16</option>
                <option value="16:9">16:9</option>
                <option value="1:1">1:1</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>{t('Thời gian (giây)')}</label>
              <input
                className={inputCls}
                type="number"
                min={2}
                max={5}
                value={durationSec}
                onChange={(e) => setDurationSec(Number(e.target.value))}
              />
            </div>
          </div>
          <div>
            <label className={labelCls}>{t('Độ phân giải (pixel)')}</label>
            <select className={inputCls} value={sizeChoice} onChange={(e) => setSizeChoice(e.target.value)}>
              {presets.map((p, i) => (
                <option key={sizeLabel(p)} value={sizeLabel(p)}>
                  {sizeLabel(p)}
                  {i === 0 ? ` (${t('test')})` : ''}
                </option>
              ))}
              <option value="custom">{t('Tùy chỉnh')}</option>
            </select>
            {sizeChoice === 'custom' && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input className={inputCls} type="number" value={customWidth} onChange={(e) => setCustomWidth(Number(e.target.value))} placeholder={t('Rộng')} />
                <input className={inputCls} type="number" value={customHeight} onChange={(e) => setCustomHeight(Number(e.target.value))} placeholder={t('Cao')} />
              </div>
            )}
            <div className={hintCls}>
              {t('Kích thước chạy thật')}: {sizeLabel(chosenSize)} · {megapixelsForSize(chosenSize)} MP · {t('chiều tự nắn về bội số 32 theo yêu cầu H3')}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={labelCls}>{t('Số lượng video test')}</label>
              <input className={inputCls} type="number" min={1} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} />
            </div>
            <div>
              <label className={labelCls}>{t('Seed cố định')}</label>
              <input className={inputCls} type="number" value={seed} onChange={(e) => setSeed(Number(e.target.value))} />
              <p className="mt-1 text-xs opacity-70">{t('Để 0 = seed ngẫu nhiên từng video, seed thật được lưu lại trong SQL. Nhập số = cố định seed đó cho cả batch.')}</p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input type="checkbox" checked={freshPrompts} onChange={(e) => setFreshPrompts(e.target.checked)} />
            {t('Tạo prompt mới (bỏ qua đệm, tốn token)')}
          </label>
          <div className={hintCls}>{t('Không tích thì đầu vào giống hệt lần trước dùng prompt đã đệm, tốn 0 token.')}</div>
          {(startError || state?.error) && (
            <div className="rounded-lg border border-red-900 bg-red-950/40 p-2 text-[11px] leading-snug text-red-300">{startError || state?.error}</div>
          )}
          {running ? (
            <button className={btnPrimary} onClick={() => void api.motionStop()}>
              {t('Dừng batch')}
            </button>
          ) : (
            <button className={btnPrimary} disabled={characterNoRefmod || !topic.trim()} onClick={() => void start()}>
              Start
            </button>
          )}
        </div>
      </section>

      {/* Cột phải: kết quả */}
      <section className={`${panelCls} min-w-0 flex-1`}>
        <div className={panelHeadCls}>
          <h2 className={panelTitleCls}>{t('Kết quả test')}</h2>
          <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
            {t('Video mỗi hàng')}
            <select
              className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
              value={videosPerRow}
              onChange={(e) => changeVideosPerRow(Number(e.target.value))}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <span className="text-[11px] text-slate-400">
            {state ? `${state.items.filter((i) => i.status === 'done').length}/${state.items.length} ${t('video xong')}` : ''}
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-2">
            <span className="text-[11px] text-slate-300">
              {t('Ghép thư viện')}: {stitchPick.length}/10 {t('clip đã chọn')} · {t('tối thiểu 2, tối đa 10, fade 0,5 giây tại mối ghép')}
            </span>
            <button
              className="rounded-md bg-sky-700 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40"
              disabled={stitchPick.length < 2 || stitching || running}
              onClick={() => void runStitch()}
            >
              {stitching ? t('Đang ghép…') : t('Ghép video')}
            </button>
            {stitchPick.length > 0 && (
              <button className={btnGhost} onClick={() => setStitchPick([])}>
                {t('Bỏ chọn')}
              </button>
            )}
          </div>
          {batches.length === 0 && <div className="text-xs text-slate-500">{t('Video test sẽ hiện ở đây để xem thử.')}</div>}
          {pageBatches.map((batch) => (
            <div key={batch.batchId} className="mb-4">
              <div className="mb-2 text-xs font-semibold text-slate-300">
                {batch.items[0]?.kind === 'stitched' ? t('Video ghép') : 'Batch'} {batch.batchId} · {batch.items[0]?.topic} · {batch.items[0]?.characterName}
                <span className="ml-2 font-normal text-slate-400">
                  {groundingLabel(batch.items[0]?.groundingKind ?? 'none', batch.items[0]?.grounded ?? false)}
                  {batch.items[0]?.referenceNames ? ` · ${batch.items[0].referenceNames}` : ''}
                </span>
                {(batch.items[0]?.tokenCalls ?? 0) > 0 && (
                  <span className="ml-2 font-normal text-slate-400">
                    Token: {t('vào')} {(batch.items[0]?.tokenIn ?? 0).toLocaleString('vi-VN')} · {t('ra')}{' '}
                    {(batch.items[0]?.tokenOut ?? 0).toLocaleString('vi-VN')}
                    {(batch.items[0]?.tokenThinking ?? 0) > 0
                      ? ` (thinking ${(batch.items[0]?.tokenThinking ?? 0).toLocaleString('vi-VN')})`
                      : ''}{' '}
                    · {batch.items[0]?.tokenCalls} {t('lượt gọi')}
                  </span>
                )}
              </div>
              {batch.items[0]?.groundingWarning && (
                <div className="mb-2 rounded-lg border border-amber-800 bg-amber-950/50 p-2 text-[11px] leading-snug text-amber-200">
                  {batch.items[0].groundingWarning}
                </div>
              )}
              <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${videosPerRow}, minmax(0, 1fr))` }}>
                {batch.items.map((rec) => (
                  <MotionResultCard
                    key={rec.id}
                    rec={rec}
                    running={running}
                    pickOrder={stitchPick.indexOf(rec.id) + 1}
                    onTogglePick={togglePick}
                    onDelete={(id) => void api.motionDelete(id)}
                    onSavePrompt={(id, prompt) => void api.motionUpdatePrompt(id, prompt)}
                    onRerun={(id, size, prompt) => void api.motionRerun(id, size, prompt)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 px-3 py-2">
          <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
            {t('Video mỗi trang')}
            <select
              className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
              value={pageSize}
              onChange={(e) => changePageSize(Number(e.target.value))}
            >
              {[10, 20, 30, 40, 50].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button className={btnGhost} disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
            {t('Trang trước')}
          </button>
          <span className="text-[11px] text-slate-400">
            {t('Trang')} {safePage}/{pageCount}
          </span>
          <button className={btnGhost} disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>
            {t('Trang sau')}
          </button>
        </div>
      </section>
    </div>
  )
}
