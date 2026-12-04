import type {
  IdeaSuggestion,
  ProjectParams,
  ProjectState,
  ReferenceImage,
} from './pipeline/types'
import type { CharacterRecord } from './pipeline/characters'

export interface SettingsDto {
  comfyUrl: string
  workflowPath: string
  imageWorkflowPath: string
  language: 'vi' | 'en'
  agent: { providerId: 'gemini' | 'meta' | 'openai' | 'anthropic' | 'stub'; apiKey: string; model: string; apiUrl: string; prompts?: Partial<import('./pipeline/agentPrompts').AgentPrompts>; datasetPrompts?: Partial<Record<string, string>>; modelProfile?: string; }
  /** Kho trend của Trend Collector (thư mục hoặc file slice.json). Rỗng = Step 1 tự tìm như cũ. */
  trendSlicePath: string
  trendSliceLimit: number
  health: {
    maxContinuousMinutes: number
    batchRestMinMinutes: number
    resumeBelowC: number
    softPauseC: number
    hardStopC: number
    sessionBudgetHours: number
  }
  genres: string[]
  projectsDir: string
  ffmpegPath: string
  voiceSamplePath: string
  stage2Upscale: boolean
}

export interface VideoApi {
  getSettings(): Promise<SettingsDto>
  saveSettings(s: SettingsDto): Promise<SettingsDto>
  testAgent(cfg: SettingsDto['agent']): Promise<{ ok: boolean; message: string }>
  suggestIdeas(params: ProjectParams): Promise<IdeaSuggestion[]>
  uploadReference(name: string, base64: string, role: ReferenceImage['role']): Promise<ReferenceImage>
  listRefmods(): Promise<string[]>
  approveAndRun(params: ProjectParams, ideaText: string, source: 'agent' | 'user', grounded?: boolean, mode?: 'manual' | 'auto', ideas?: IdeaSuggestion[], chosenIdeaIndex?: number, step1?: { startedAt: string; finishedAt: string; tool?: string }): Promise<ProjectState>
  approveStage(projectId: string, step?: string): Promise<ProjectState | null>
  regenerateDatasheetAngle(projectId: string, angle: string): Promise<ProjectState | null>
  redoStage(projectId: string, step: string): Promise<ProjectState | null>
  listCharacters(): Promise<CharacterRecord[]>
  setCharacter(projectId: string, characterId: string | null): Promise<ProjectState | null>
  updateShot(projectId: string, shotId: string, patch: { promptH3?: string; firstFrame?: string; lastFrame?: string }): Promise<ProjectState | null>
  updateFrontPrompt(projectId: string, text: string): Promise<ProjectState | null>
  updateKeyframePrompt(projectId: string, shotId: string, kind: 'first' | 'last', text: string): Promise<ProjectState | null>
  setMode(projectId: string, mode: 'manual' | 'auto'): Promise<ProjectState | null>
  listProjects(): Promise<ProjectState[]>
  deleteProject(projectId: string): Promise<ProjectState[]>
  deleteAllProjects(): Promise<ProjectState[]>
  getProject(projectId: string): Promise<ProjectState | null>
  openProjectFolder(projectId: string): Promise<void>
  openProjectFile(projectId: string, relFile: string): Promise<void>
  pause(projectId: string): Promise<ProjectState | null>
  stopNow(projectId: string): Promise<ProjectState | null>
  resume(projectId: string): Promise<ProjectState | null>
  onState(cb: (s: ProjectState) => void): () => void
  gpuStats(): Promise<{ tempC: number; utilPercent: number } | null>
  comfyStatus(): Promise<{ online: boolean; running: number; pending: number }>
  appVersion(): Promise<string>
}

declare global {
  interface Window {
    videoApi: VideoApi
  }
}

export const api: VideoApi = window.videoApi

/** URL media:// cho file trong thư mục project (video master, ảnh). */
export function mediaUrl(projectId: string, relFile: string): string {
  return `media://${projectId}/${relFile.split('/').map(encodeURIComponent).join('/')}`
}
