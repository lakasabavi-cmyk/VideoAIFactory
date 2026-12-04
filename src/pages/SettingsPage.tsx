import { useEffect, useState } from 'react'
import { api, type SettingsDto } from '../lib/api'
import { setLang, t } from '../lib/i18n'
import { btnPrimary, inputCls, labelCls } from '../lib/ui'
import { AGENT_PROMPT_STEPS, DATASET_ANGLES, DATASET_ANGLE_LABELS, DEFAULT_AGENT_PROMPTS, DEFAULT_DATASET_PROMPTS, DEFAULT_MODEL_PROFILE, type AgentPrompts } from '../lib/pipeline/agentPrompts'
import { DEFAULT_STEP_MODELS, type StepModelGroup } from '../lib/pipeline/stepModels'
import type { CharacterRecord } from '../lib/pipeline/characters'

const MODEL_PRESETS = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite']
const META_MODEL_PRESETS = ['muse-spark-1.3', 'muse-wonder-1.0']
const OPENAI_MODEL_PRESETS = ['gpt-5', 'gpt-5-mini', 'gpt-5.4']
const ANTHROPIC_MODEL_PRESETS = ['claude-sonnet-5.5', 'claude-opus-5.5', 'claude-haiku-5.5']
const PRESETS_BY_PROVIDER: Record<string, string[]> = {
  gemini: MODEL_PRESETS,
  meta: META_MODEL_PRESETS,
  openai: OPENAI_MODEL_PRESETS,
  anthropic: ANTHROPIC_MODEL_PRESETS,
}

export function SettingsPage() {
  const [s, setS] = useState<SettingsDto | null>(null)
  const [saved, setSaved] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [characters, setCharacters] = useState<CharacterRecord[]>([])
  const [charDrafts, setCharDrafts] = useState<Record<string, CharacterRecord>>({})
  const [charSavedId, setCharSavedId] = useState<string | null>(null)
  useEffect(() => {
    api.getSettings().then(setS)
    api.listCharacters().then(setCharacters).catch(() => setCharacters([]))
  }, [])
  const draftOf = (c: CharacterRecord): CharacterRecord => charDrafts[c.id] ?? c
  const patchDraft = (c: CharacterRecord, patch: Partial<CharacterRecord>) => {
    setCharDrafts((d) => ({ ...d, [c.id]: { ...draftOf(c), ...patch } }))
    setCharSavedId(null)
  }
  const saveCharacter = async (c: CharacterRecord) => {
    const updated = await api.updateCharacter(c.id, draftOf(c))
    if (updated) {
      setCharacters((list) => list.map((x) => (x.id === updated.id ? updated : x)))
      setCharDrafts((d) => {
        const next = { ...d }
        delete next[c.id]
        return next
      })
      setCharSavedId(c.id)
    }
  }
  const browseModel = async (c: CharacterRecord, kind: 'refmod' | 'lora') => {
    const picked = await api.pickModelFile(kind).catch(() => null)
    if (!picked) return
    patchDraft(c, kind === 'refmod'
      ? { refmod: picked.fileName, refmodPath: picked.fullPath }
      : { lora: picked.fileName, loraPath: picked.fullPath })
  }
  const browseDatasheet = async (c: CharacterRecord) => {
    const picked = await api.pickDatasheetFolder().catch(() => null)
    if (!picked) return
    patchDraft(c, { datasheet: picked.files })
  }
  const addCharacter = async () => {
    const created = await api.addCharacter({ name: t('Nhân vật mới') }).catch(() => null)
    if (created) setCharacters((list) => [...list, created])
  }
  const removeCharacter = async (c: CharacterRecord) => {
    if (!window.confirm(t('Xóa nhân vật này khỏi kho? File model trên máy không bị xóa.'))) return
    const remaining = await api.deleteCharacter(c.id).catch(() => null)
    if (remaining) setCharacters(remaining)
  }
  if (!s) return <div className="p-6">...</div>

  const num = (v: string) => Number(v) || 0
  const setAgent = (patch: Partial<SettingsDto['agent']>) => {
    setS({ ...s, agent: { ...s.agent, ...patch } })
    setSaved(false)
    setTestResult(null)
  }
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-3 text-sm font-semibold">{t('API Agent')}</h2>
        <p className="mb-3 text-xs leading-relaxed text-slate-400">
          {t('Agent chỉ dùng để sáng tạo nội dung và viết prompt, nên gói miễn phí hoặc gói tháng giá rẻ là đủ dùng.')}
        </p>
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              ['gemini', 'Gemini', t('Agent thật — gợi ý ý tưởng, viết kịch bản và prompt')],
              ['meta', 'Meta Model API', t('Muse Spark / Wonder của Meta — gợi ý ý tưởng, viết kịch bản và prompt')],
              ['openai', 'ChatGPT (OpenAI)', t('GPT viết kịch bản và prompt — cần API key trả phí')],
              ['anthropic', 'Claude (Anthropic)', t('Claude viết kịch bản và prompt — cần API key trả phí')],
              ['stub', t('Agent mẫu'), t('Dữ liệu giả để xem giao diện, không cần key')],
            ] as const
          ).map(([id, name, desc]) => (
            <button
              key={id}
              onClick={() => setAgent({ providerId: id })}
              className={`rounded-xl border p-3 text-left ${s.agent.providerId === id ? 'border-indigo-500 bg-slate-800' : 'border-slate-700 bg-slate-900 hover:border-slate-500'}`}
            >
              <div className="font-semibold">{name}</div>
              <div className="mt-1 text-xs text-slate-400">{desc}</div>
            </button>
          ))}
        </div>

        {s.agent.providerId !== 'stub' && (
          <>
            <label className="mt-4 block space-y-1">
              <span className={labelCls}>{t('API key')}</span>
              <div className="flex gap-2">
                <input
                  type={showKey ? 'text' : 'password'}
                  className={inputCls}
                  value={s.agent.apiKey}
                  onChange={(e) => setAgent({ apiKey: e.target.value })}
                  placeholder={s.agent.providerId === 'meta' ? 'Model API key…' : s.agent.providerId === 'openai' ? 'sk-…' : s.agent.providerId === 'anthropic' ? 'sk-ant-…' : 'AIza…'}
                  autoComplete="off"
                />
                <button className="shrink-0 rounded-lg border border-slate-700 px-3 text-sm hover:bg-slate-800" onClick={() => setShowKey(!showKey)}>
                  {showKey ? t('Ẩn') : t('Hiện')}
                </button>
              </div>
              <span className="block text-xs text-slate-500">
                {s.agent.providerId === 'meta'
                  ? t('Lấy key tại dev.meta.ai — key chỉ lưu trên máy này')
                  : s.agent.providerId === 'openai'
                    ? t('Lấy key tại platform.openai.com — key chỉ lưu trên máy này')
                    : s.agent.providerId === 'anthropic'
                      ? t('Lấy key tại console.anthropic.com — key chỉ lưu trên máy này')
                      : t('Lấy key miễn phí tại aistudio.google.com/apikey — key chỉ lưu trên máy này')}
              </span>
            </label>
            <label className="mt-3 block space-y-1">
              <span className={labelCls}>{t('Model')}</span>
              <select
                className={inputCls}
                value={(PRESETS_BY_PROVIDER[s.agent.providerId] ?? MODEL_PRESETS).includes(s.agent.model) ? s.agent.model : '__custom'}
                onChange={(e) => {
                  if (e.target.value !== '__custom') setAgent({ model: e.target.value })
                }}
              >
                {(PRESETS_BY_PROVIDER[s.agent.providerId] ?? MODEL_PRESETS).map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
                <option value="__custom">{t('Model khác…')}</option>
              </select>
              {!(PRESETS_BY_PROVIDER[s.agent.providerId] ?? MODEL_PRESETS).includes(s.agent.model) && (
                <input className={`mt-2 ${inputCls}`} value={s.agent.model} onChange={(e) => setAgent({ model: e.target.value })} />
              )}
            </label>
            {s.agent.providerId === 'gemini' && (
              <div className="mt-3 space-y-2">
                <span className={labelCls}>{t('Model theo bước (Gemini)')}</span>
                {(
                  [
                    ['creative', t('Sáng tạo — kịch bản + chuyển thể')],
                    ['ideas', t('Ý tưởng — gợi ý + phân tích')],
                    ['mechanical', t('Máy móc — kiểm tra, dịch, xếp hạng')],
                  ] as [StepModelGroup, string][]
                ).map(([group, label]) => (
                  <label key={group} className="block space-y-1">
                    <span className={labelCls}>{label}</span>
                    <select
                      className={inputCls}
                      value={s.agent.stepModels?.[group] ?? DEFAULT_STEP_MODELS[group]}
                      onChange={(e) =>
                        setAgent({ stepModels: { ...(s.agent.stepModels ?? {}), [group]: e.target.value } })
                      }
                    >
                      {MODEL_PRESETS.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <span className="block text-xs text-slate-400">
                  {t('Model chính lỗi 429/503 thì tự dự phòng gemini-3.8-flash rồi gemini-3.5-flash-lite. Nhật ký ghi model + token từng lượt gọi.')}
                </span>
              </div>
            )}
            <label className="mt-3 block space-y-1">
              <span className={labelCls}>API URL</span>
              <input
                className={inputCls}
                value={s.agent.apiUrl}
                onChange={(e) => setAgent({ apiUrl: e.target.value })}
                placeholder={s.agent.providerId === 'meta' ? 'https://api.meta.ai/v1' : s.agent.providerId === 'openai' ? 'https://api.openai.com/v1' : s.agent.providerId === 'anthropic' ? 'https://api.anthropic.com/v1' : undefined}
              />
            </label>
          </>
        )}

        <div className="mt-4 flex items-center gap-3">
          <button
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
            disabled={testing}
            onClick={async () => {
              setTesting(true)
              setTestResult(null)
              try {
                setTestResult(await api.testAgent(s.agent))
              } catch (e) {
                setTestResult({ ok: false, message: e instanceof Error ? e.message : String(e) })
              } finally {
                setTesting(false)
              }
            }}
          >
            {testing ? t('Đang kiểm tra…') : t('Kiểm tra kết nối')}
          </button>
          {testResult && (
            <span className={`text-sm ${testResult.ok ? 'text-emerald-400' : 'text-red-400'}`}>
              {testResult.ok ? '✓ ' : '✗ '}{testResult.message}
            </span>
          )}
        </div>
      </section>
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-1 text-sm font-semibold">{t('Prompt dataset theo góc')}</h2>
        <p className="mb-3 text-xs leading-relaxed text-slate-400">
          {t('Ảnh chân dung chính diện đã tạo làm tham chiếu <picture 1> để tạo các góc còn lại. App tự kèm trang phục chuẩn của nhân vật sau prompt.')}
        </p>
        <div className="space-y-4">
          {DATASET_ANGLES.map((angle) => {
            const value = s.agent.datasetPrompts?.[angle] ?? DEFAULT_DATASET_PROMPTS[angle]
            const isDefault = value === DEFAULT_DATASET_PROMPTS[angle]
            return (
              <div key={angle}>
                <div className="flex items-center justify-between">
                  <span className={labelCls}>{t(DATASET_ANGLE_LABELS[angle])}</span>
                  {!isDefault && (
                    <button
                      className="text-[11px] text-indigo-300 hover:text-indigo-200"
                      onClick={() =>
                        setAgent({ datasetPrompts: { ...s.agent.datasetPrompts, [angle]: DEFAULT_DATASET_PROMPTS[angle] } })
                      }
                    >
                      {t('Đặt lại mặc định')}
                    </button>
                  )}
                </div>
                <textarea
                  className={`${inputCls} mt-1 min-h-24`}
                  value={value}
                  onChange={(e) =>
                    setAgent({ datasetPrompts: { ...s.agent.datasetPrompts, [angle]: e.target.value } })
                  }
                />
              </div>
            )
          })}
        </div>
      </section>
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-1 text-sm font-semibold">{t('Prompt gửi Agent theo step')}</h2>
        <p className="mb-3 text-xs leading-relaxed text-slate-400">
          {t('Sửa câu lệnh gửi cho Agent ở từng bước. Phần dữ liệu (kịch bản, shot quay, thông số) và định dạng JSON app tự kèm theo sau prompt này.')}
        </p>
        <div className="space-y-4">
          {AGENT_PROMPT_STEPS.map((step) => {
            const value = s.agent.prompts?.[step.key] ?? DEFAULT_AGENT_PROMPTS[step.key]
            const isDefault = value === DEFAULT_AGENT_PROMPTS[step.key]
            return (
              <div key={step.key}>
                <div className="flex items-center justify-between">
                  <span className={labelCls}>{t(step.label)}</span>
                  {!isDefault && (
                    <button
                      className="text-[11px] text-indigo-300 hover:text-indigo-200"
                      onClick={() =>
                        setAgent({ prompts: { ...s.agent.prompts, [step.key]: DEFAULT_AGENT_PROMPTS[step.key] } })
                      }
                    >
                      {t('Đặt lại mặc định')}
                    </button>
                  )}
                </div>
                <textarea
                  className={`${inputCls} mt-1 min-h-16`}
                  value={value}
                  onChange={(e) =>
                    setAgent({ prompts: { ...s.agent.prompts, [step.key]: e.target.value } })
                  }
                />
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{t(step.hint)}</p>
              </div>
            )
          })}
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-1 text-sm font-semibold">{t('Hồ sơ model video (MODEL_PROFILE)')}</h2>
        <p className="mb-3 text-xs leading-relaxed text-slate-400">
          {t('Khối mô tả cố định về model video, gửi nguyên văn ở đầu mọi prompt chuyển thể Step 3. Giữ nguyên văn giúp Agent cache phần tĩnh và viết prompt đúng giới hạn của model.')}
        </p>
        <div className="flex items-center justify-between">
          <span className={labelCls}>{t('Nội dung hồ sơ')}</span>
          {(s.agent.modelProfile ?? DEFAULT_MODEL_PROFILE) !== DEFAULT_MODEL_PROFILE && (
            <button
              className="text-[11px] text-indigo-300 hover:text-indigo-200"
              onClick={() => setAgent({ modelProfile: DEFAULT_MODEL_PROFILE })}
            >
              {t('Đặt lại mặc định')}
            </button>
          )}
        </div>
        <textarea
          className={`${inputCls} mt-1 min-h-48 font-mono text-xs`}
          value={s.agent.modelProfile ?? DEFAULT_MODEL_PROFILE}
          onChange={(e) => setAgent({ modelProfile: e.target.value })}
        />
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-1 text-sm font-semibold">{t('Kho trend (Trend Collector)')}</h2>
        <p className="mb-3 text-xs leading-relaxed text-slate-400">
          {t('Step 1 đọc lát cắt trend từ kho thay vì để Agent tự tìm trên mạng: app lấy ứng viên từ kho, Agent chỉ phân tích khoảng trống và góc làm mới. Để trống để Step 1 tự tìm như cũ.')}
        </p>
        <label className="block space-y-1">
          <span className={labelCls}>{t('Đường dẫn kho trend')}</span>
          <input
            className={inputCls}
            value={s.trendSlicePath ?? ''}
            onChange={(e) => setS({ ...s, trendSlicePath: e.target.value })}
            placeholder="C:\\trend-collector hoặc C:\\trend-collector\\slice.json"
          />
          <span className="block text-xs text-slate-500">{t('Thư mục Trend Collector (app tự chạy lệnh slice) hoặc file slice.json đã xuất.')}</span>
        </label>
        <label className="mt-3 block space-y-1">
          <span className={labelCls}>{t('Số trend đưa vào phân tích')}</span>
          <input
            className={inputCls}
            type="number"
            min={1}
            max={50}
            value={s.trendSliceLimit ?? 15}
            onChange={(e) => setS({ ...s, trendSliceLimit: num(e.target.value) || 15 })}
          />
        </label>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="mb-1 text-sm font-semibold">{t('Kho nhân vật')}</h2>
          <button
            className="shrink-0 rounded-lg border border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-800"
            onClick={addCharacter}
          >
            {t('Thêm nhân vật')}
          </button>
        </div>
        <p className="mb-3 text-xs leading-relaxed text-slate-400">
          {t('Nhân vật đã đăng ký của kênh. Step 3 khớp kịch bản với kho theo giới tính + lứa tuổi + phong thái; khớp và đủ tài sản thì bỏ qua Step 4–6. Nhân vật mới tạo xong tự đăng ký vào kho.')}
        </p>
        <p className="mb-3 text-xs leading-relaxed text-slate-500">
          {t('Duyệt file RefMod/LoRA trong thư mục models của ComfyUI để lấy đúng tên file; datasheet duyệt thư mục chứa 7 ảnh.')}
        </p>
        {characters.length === 0 ? (
          <p className="text-xs text-slate-500">{t('Chưa có nhân vật nào trong kho.')}</p>
        ) : (
          <ul className="space-y-3">
            {characters.map((c) => {
              const d = draftOf(c)
              const dirty = charDrafts[c.id] !== undefined
              return (
                <li key={c.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{d.name}</span>
                    <span className="text-[11px] text-slate-400">
                      {d.datasheet.length >= 7 && d.refmod
                        ? t('Đủ tài sản')
                        : d.datasheet.length > 0 || d.refmod
                          ? t('Có một phần tài sản')
                          : t('Chưa có tài sản')}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className={labelCls}>{t('Tên nhân vật')}</span>
                      <input className={inputCls} value={d.name} onChange={(e) => patchDraft(c, { name: e.target.value })} />
                    </label>
                    <label className="space-y-1">
                      <span className={labelCls}>{t('Giới tính')}</span>
                      <select className={inputCls} value={d.gender} onChange={(e) => patchDraft(c, { gender: e.target.value as CharacterRecord['gender'] })}>
                        <option value="female">{t('Nữ')}</option>
                        <option value="male">{t('Nam')}</option>
                        <option value="creature">{t('Sinh vật')}</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className={labelCls}>{t('Lứa tuổi')}</span>
                      <input className={inputCls} value={d.age_range} onChange={(e) => patchDraft(c, { age_range: e.target.value })} placeholder="23-27" />
                    </label>
                    <label className="space-y-1">
                      <span className={labelCls}>{t('Trạng thái')}</span>
                      <select className={inputCls} value={d.status} onChange={(e) => patchDraft(c, { status: e.target.value as CharacterRecord['status'] })}>
                        <option value="active">{t('Đang hoạt động')}</option>
                        <option value="draft">{t('Nháp')}</option>
                        <option value="retired">{t('Đã nghỉ')}</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className={labelCls}>{t('Vai trò')}</span>
                      <input className={inputCls} value={d.role} onChange={(e) => patchDraft(c, { role: e.target.value })} />
                    </label>
                    <label className="space-y-1">
                      <span className={labelCls}>{t('Phong thái')}</span>
                      <input className={inputCls} value={d.persona} onChange={(e) => patchDraft(c, { persona: e.target.value })} />
                    </label>
                    <label className="space-y-1">
                      <span className={labelCls}>{t('Loại chủ thể')}</span>
                      <select className={inputCls} value={d.subjectType ?? 'human'} onChange={(e) => patchDraft(c, { subjectType: e.target.value as CharacterRecord['subjectType'] })}>
                        <option value="human">{t('Người')}</option>
                        <option value="animal">{t('Động vật')}</option>
                        <option value="object">{t('Vật thể')}</option>
                        <option value="cartoon">{t('Hoạt hình / cách điệu')}</option>
                      </select>
                    </label>
                  </div>
                  <label className="mt-2 block space-y-1">
                    <span className={labelCls}>{t('Wardrobe (mũ, đạo cụ — cách nhau bằng dấu phẩy; datasheet/RefMod luôn sạch phụ kiện)')}</span>
                    <input
                      className={inputCls}
                      value={(d.wardrobe ?? []).join(', ')}
                      onChange={(e) => patchDraft(c, { wardrobe: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })}
                    />
                  </label>
                  <label className="mt-2 block space-y-1">
                    <span className={labelCls}>{t('Thẻ khóa nhận diện (cách nhau bằng dấu phẩy)')}</span>
                    <input
                      className={inputCls}
                      value={d.appearance_tags.join(', ')}
                      onChange={(e) => patchDraft(c, { appearance_tags: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })}
                    />
                  </label>
                  <div className="mt-2 space-y-2">
                    <div>
                      <span className={labelCls}>{t('File RefMod')}</span>
                      <div className="flex gap-2">
                        <input className={inputCls} value={d.refmod} onChange={(e) => patchDraft(c, { refmod: e.target.value })} placeholder={t('Chưa chọn file')} />
                        <button className="shrink-0 rounded-lg border border-slate-700 px-3 text-sm hover:bg-slate-800" onClick={() => browseModel(c, 'refmod')}>
                          {t('Duyệt file')}
                        </button>
                      </div>
                      {d.refmodPath && <p className="mt-1 break-all text-[11px] text-slate-500">{d.refmodPath}</p>}
                    </div>
                    <div>
                      <span className={labelCls}>{t('File LoRA')}</span>
                      <div className="flex gap-2">
                        <input className={inputCls} value={d.lora} onChange={(e) => patchDraft(c, { lora: e.target.value })} placeholder={t('Chưa chọn file')} />
                        <button className="shrink-0 rounded-lg border border-slate-700 px-3 text-sm hover:bg-slate-800" onClick={() => browseModel(c, 'lora')}>
                          {t('Duyệt file')}
                        </button>
                      </div>
                      {d.loraPath && <p className="mt-1 break-all text-[11px] text-slate-500">{d.loraPath}</p>}
                    </div>
                    <div>
                      <span className={labelCls}>{t('Thư mục datasheet')}</span>
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm text-slate-300">
                          {d.datasheet.length} {t('ảnh')}
                        </span>
                        <button className="shrink-0 rounded-lg border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800" onClick={() => browseDatasheet(c)}>
                          {t('Duyệt thư mục')}
                        </button>
                      </div>
                      {d.datasheet.length !== 7 && (
                        <p className="mt-1 text-[11px] text-amber-400">
                          {t('Cần đủ 7 ảnh datasheet — hiện có')} {d.datasheet.length} {t('ảnh')}
                        </p>
                      )}
                      {d.datasheet.length > 0 && (
                        <p className="mt-1 break-all text-[11px] text-slate-500">{d.datasheet[0]}</p>
                      )}
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-slate-500">
                    {t('Đã dùng trong')} {c.usage.projects} {t('video')}
                    {c.usage.last_used ? ` · ${t('lần cuối')} ${c.usage.last_used.slice(0, 10)}` : ''}
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
                      disabled={!dirty}
                      onClick={() => saveCharacter(c)}
                    >
                      {t('Lưu nhân vật')}{charSavedId === c.id ? ' ✓' : ''}
                    </button>
                    <button
                      className="rounded-lg border border-red-900 px-3 py-1.5 text-sm text-red-400 hover:bg-red-950/40"
                      onClick={() => removeCharacter(c)}
                    >
                      {t('Xóa nhân vật')}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-3 text-sm font-semibold">ComfyUI</h2>
        <label className="block space-y-1">
          <span className={labelCls}>{t('ComfyUI URL')}</span>
          <input className={inputCls} value={s.comfyUrl} onChange={(e) => setS({ ...s, comfyUrl: e.target.value })} />
        </label>
        <label className="mt-3 block space-y-1">
          <span className={labelCls}>{t('Workflow 10Eros')}</span>
          <input className={inputCls} value={s.workflowPath} onChange={(e) => setS({ ...s, workflowPath: e.target.value })} placeholder="10eros_audio_refmod_goc_facefix_v3.json" />
          <span className="block text-xs text-slate-500">{t('Để trống để dùng bản đóng gói trong app')}</span>
        </label>
        <label className="mt-3 block space-y-1">
          <span className={labelCls}>{t('Workflow ảnh H3')}</span>
          <input className={inputCls} value={s.imageWorkflowPath} onChange={(e) => setS({ ...s, imageWorkflowPath: e.target.value })} placeholder="h3-image-v8.json" />
          <span className="block text-xs text-slate-500">{t('Để trống để dùng bản đóng gói trong app')}</span>
        </label>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={s.stage2Upscale}
            onChange={(e) => setS({ ...s, stage2Upscale: e.target.checked })}
            className="h-4 w-4 accent-indigo-500"
          />
          <span>{t('Upscale stage 2 + sửa mặt (FaceFix)')}</span>
        </label>
        <span className="block text-xs text-slate-500">{t('Tắt để render nhanh hơn ở độ phân giải stage 1, lấy bản ORIGINAL')}</span>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-3 text-sm font-semibold">{t('Thư mục & công cụ')}</h2>
        <label className="block space-y-1">
          <span className={labelCls}>{t('Thư mục project')}</span>
          <input className={inputCls} value={s.projectsDir} onChange={(e) => setS({ ...s, projectsDir: e.target.value })} placeholder="C:\\VideoAIFactory\\projects" />
          <span className="block text-xs text-slate-500">{t('Để trống để dùng thư mục mặc định của app')}</span>
        </label>
        <label className="mt-3 block space-y-1">
          <span className={labelCls}>{t('Đường dẫn ffmpeg')}</span>
          <input className={inputCls} value={s.ffmpegPath} onChange={(e) => setS({ ...s, ffmpegPath: e.target.value })} placeholder="ffmpeg" />
          <span className="block text-xs text-slate-500">{t('Để trống để tìm ffmpeg trong PATH')}</span>
        </label>
        <label className="mt-3 block space-y-1">
          <span className={labelCls}>{t('Giọng mẫu cho shot thoại')}</span>
          <input className={inputCls} value={s.voiceSamplePath} onChange={(e) => setS({ ...s, voiceSamplePath: e.target.value })} placeholder="voice.mp3" />
          <span className="block text-xs text-slate-500">{t('Để trống để H3 tự sinh giọng từ prompt')}</span>
        </label>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-3 text-sm font-semibold">{t('Rule sức khỏe máy')}</h2>
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              ['maxContinuousMinutes', 'Render liên tục tối đa (phút)'],
              ['batchRestMinMinutes', 'Nghỉ giữa batch tối thiểu (phút)'],
              ['resumeBelowC', 'Chạy tiếp khi GPU dưới (°C)'],
              ['softPauseC', 'Ngưỡng nghỉ mềm (°C)'],
              ['hardStopC', 'Ngưỡng ngắt cứng (°C)'],
              ['sessionBudgetHours', 'Ngân sách phiên (giờ)'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="space-y-1">
              <span className={labelCls}>{label}</span>
              <input
                type="number"
                className={inputCls}
                value={s.health[key]}
                onChange={(e) => setS({ ...s, health: { ...s.health, [key]: num(e.target.value) } })}
              />
            </label>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <label className="block space-y-1">
          <span className={labelCls}>{t('Ngôn ngữ')}</span>
          <select
            className={inputCls}
            value={s.language}
            onChange={(e) => {
              const language = e.target.value as 'vi' | 'en'
              setS({ ...s, language })
              setLang(language)
            }}
          >
            <option value="vi">Tiếng Việt</option>
            <option value="en">English</option>
          </select>
        </label>
      </section>

      <button
        className={btnPrimary}
        onClick={async () => {
          await api.saveSettings(s)
          setSaved(true)
        }}
      >
        {t('Lưu cài đặt')}{saved ? ' ✓' : ''}
      </button>
    </div>
  )
}
