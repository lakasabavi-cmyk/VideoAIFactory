// Cài đặt app Video (JSON trong userData). Key Agent chỉ nằm trong
// file settings trên máy người dùng, không ghi vào repo/log.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {
  DEFAULT_HEALTH_RULES,
  type HealthRules,
} from '../../src/lib/pipeline/types'
import type { AgentConfig } from './agent/types'

export interface VideoAppSettings {
  comfyUrl: string
  /** File workflow video 10Eros (trống = bản đóng gói trong app). */
  workflowPath: string
  /** File workflow ảnh H3 (trống = bản đóng gói trong app). */
  imageWorkflowPath: string
  language: 'vi' | 'en'
  agent: AgentConfig
  health: HealthRules
  genres: string[]
  /** Thư mục chứa project (trống = userData/projects). */
  projectsDir: string
  /** Đường dẫn ffmpeg (trống = tìm trong PATH). */
  ffmpegPath: string
  /** File giọng mẫu cho shot thoại (trống = giọng native của H3). */
  voiceSamplePath: string
  /** Bật stage 2 upscale + FaceFix của workflow video. */
  stage2Upscale: boolean
  /** Đường dẫn kho trend: file slice.json hoặc thư mục Trend Collector (trống = Agent tự tìm kiếm ở Step 1). */
  trendSlicePath: string
  /** Số trend tối đa lấy từ kho cho một lượt gợi ý ý tưởng. */
  trendSliceLimit: number
  /** Thư mục duyệt file gần nhất theo loại (RefMod/LoRA/datasheet) — hộp thoại duyệt mở lại đúng thư mục models lần sau. */
  browseDirs: { refmod: string; lora: string; datasheet: string }
}

export const DEFAULT_SETTINGS: VideoAppSettings = {
  comfyUrl: 'http://127.0.0.1:8188',
  workflowPath: '',
  imageWorkflowPath: '',
  language: 'vi',
  agent: {
    providerId: 'gemini',
    apiKey: '',
    model: 'gemini-3.8-flash',
    apiUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  health: { ...DEFAULT_HEALTH_RULES },
  genres: [],
  projectsDir: '',
  ffmpegPath: '',
  voiceSamplePath: '',
  stage2Upscale: true,
  trendSlicePath: '',
  trendSliceLimit: 15,
  browseDirs: { refmod: '', lora: '', datasheet: '' },
}

function settingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json')
}

let cache: VideoAppSettings | null = null

export function loadSettings(): VideoAppSettings {
  if (cache) return cache
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) as Partial<VideoAppSettings>
    cache = {
      ...DEFAULT_SETTINGS,
      ...raw,
      agent: { ...DEFAULT_SETTINGS.agent, ...(raw.agent ?? {}) },
      health: { ...DEFAULT_SETTINGS.health, ...(raw.health ?? {}) },
      browseDirs: { ...DEFAULT_SETTINGS.browseDirs, ...(raw.browseDirs ?? {}) },
    }
  } catch {
    cache = { ...DEFAULT_SETTINGS }
  }
  return cache
}

export function saveSettings(next: VideoAppSettings): VideoAppSettings {
  cache = next
  const p = settingsPath()
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = `${p}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
  fs.renameSync(tmp, p)
  return next
}
