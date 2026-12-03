import type {
  IdeaSuggestion,
  ProjectParams,
  ProjectState,
} from './pipeline/types'

export interface SettingsDto {
  comfyUrl: string
  workflowPath: string
  language: 'vi' | 'en'
  agent: { providerId: 'gemini' | 'stub'; apiKey: string; model: string; apiUrl: string }
  health: {
    maxContinuousMinutes: number
    batchRestMinMinutes: number
    resumeBelowC: number
    softPauseC: number
    hardStopC: number
    sessionBudgetHours: number
  }
  genres: string[]
}

export interface VideoApi {
  getSettings(): Promise<SettingsDto>
  saveSettings(s: SettingsDto): Promise<SettingsDto>
  testAgent(cfg: SettingsDto['agent']): Promise<{ ok: boolean; message: string }>
  suggestIdeas(params: ProjectParams): Promise<IdeaSuggestion[]>
  approveAndRun(params: ProjectParams, ideaText: string, source: 'agent' | 'user', grounded?: boolean): Promise<ProjectState>
  listProjects(): Promise<ProjectState[]>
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
