import { contextBridge, ipcRenderer } from 'electron'
import type {
  IdeaSuggestion,
  ProjectParams,
  ProjectState,
  ReferenceImage,
} from '../../src/lib/pipeline/types'
import type { VideoAppSettings } from '../main/settings'

const api = {
  getSettings: (): Promise<VideoAppSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (s: VideoAppSettings): Promise<VideoAppSettings> =>
    ipcRenderer.invoke('settings:save', s),
  testAgent: (cfg: VideoAppSettings['agent']): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke('agent:test', cfg),
  suggestIdeas: (params: ProjectParams): Promise<IdeaSuggestion[]> =>
    ipcRenderer.invoke('agent:suggest', params),
  uploadReference: (name: string, base64: string, role: ReferenceImage['role']): Promise<ReferenceImage> =>
    ipcRenderer.invoke('ref:upload', name, base64, role),
  listRefmods: (): Promise<
    | { ok: true; refmods: string[]; attempts: number }
    | { ok: false; offline: boolean; attempts: number; message: string }
  > => ipcRenderer.invoke('comfy:refmods'),
  approveAndRun: (
    params: ProjectParams,
    ideaText: string,
    source: 'agent' | 'user',
    grounded?: boolean,
    mode?: 'manual' | 'auto',
    ideas?: IdeaSuggestion[],
    chosenIdeaIndex?: number,
    step1?: { startedAt: string; finishedAt: string; tool?: string }
  ): Promise<ProjectState> =>
    ipcRenderer.invoke('project:approve-run', params, ideaText, source, grounded, mode, ideas, chosenIdeaIndex, step1),
  approveStage: (projectId: string, step?: string): Promise<ProjectState | null> =>
    ipcRenderer.invoke('project:approve-stage', projectId, step),
  regenerateDatasheetAngle: (projectId: string, angle: string): Promise<ProjectState | null> =>
    ipcRenderer.invoke('project:regenerate-datasheet-angle', projectId, angle),
  redoStage: (projectId: string, step: string): Promise<ProjectState | null> =>
    ipcRenderer.invoke('project:redo-stage', projectId, step),
  listCharacters: (): Promise<import('../../src/lib/pipeline/characters').CharacterRecord[]> =>
    ipcRenderer.invoke('characters:list'),
  updateCharacter: (
    id: string,
    patch: Partial<import('../../src/lib/pipeline/characters').CharacterRecord>,
  ): Promise<import('../../src/lib/pipeline/characters').CharacterRecord | null> =>
    ipcRenderer.invoke('characters:update', id, patch),
  addCharacter: (
    input: Partial<import('../../src/lib/pipeline/characters').CharacterRecord>,
  ): Promise<import('../../src/lib/pipeline/characters').CharacterRecord> =>
    ipcRenderer.invoke('characters:add', input),
  deleteCharacter: (id: string): Promise<import('../../src/lib/pipeline/characters').CharacterRecord[]> =>
    ipcRenderer.invoke('characters:delete', id),
  pickModelFile: (kind: 'refmod' | 'lora'): Promise<{ fileName: string; fullPath: string } | null> =>
    ipcRenderer.invoke('characters:pick-model', kind),
  pickDatasheetFolder: (): Promise<{ folder: string; files: string[] } | null> =>
    ipcRenderer.invoke('characters:pick-datasheet'),
  setCharacter: (projectId: string, characterId: string | null): Promise<ProjectState | null> =>
    ipcRenderer.invoke('project:set-character', projectId, characterId),
  updateShot: (projectId: string, shotId: string, patch: { promptH3?: string }): Promise<ProjectState | null> =>
    ipcRenderer.invoke('project:update-shot', projectId, shotId, patch),
  updateFrontPrompt: (projectId: string, text: string): Promise<ProjectState | null> =>
    ipcRenderer.invoke('project:update-front-prompt', projectId, text),
  updateKeyframePrompt: (projectId: string, shotId: string, kind: 'first' | 'last', text: string): Promise<ProjectState | null> =>
    ipcRenderer.invoke('project:update-keyframe-prompt', projectId, shotId, kind, text),
  setMode: (projectId: string, mode: 'manual' | 'auto'): Promise<ProjectState | null> =>
    ipcRenderer.invoke('project:set-mode', projectId, mode),
  listProjects: (): Promise<ProjectState[]> => ipcRenderer.invoke('project:list'),
  deleteProject: (projectId: string): Promise<ProjectState[]> =>
    ipcRenderer.invoke('project:delete', projectId),
  deleteAllProjects: (): Promise<ProjectState[]> => ipcRenderer.invoke('project:delete-all'),
  getProject: (projectId: string): Promise<ProjectState | null> =>
    ipcRenderer.invoke('project:get', projectId),
  openProjectFolder: (projectId: string): Promise<void> =>
    ipcRenderer.invoke('project:open-folder', projectId),
  openProjectFile: (projectId: string, relFile: string): Promise<void> =>
    ipcRenderer.invoke('project:open-file', projectId, relFile),
  pause: (projectId: string): Promise<ProjectState | null> =>
    ipcRenderer.invoke('runner:pause', projectId),
  stopNow: (projectId: string): Promise<ProjectState | null> =>
    ipcRenderer.invoke('runner:stop', projectId),
  resume: (projectId: string): Promise<ProjectState | null> =>
    ipcRenderer.invoke('runner:resume', projectId),
  onState: (cb: (s: ProjectState) => void) => {
    const handler = (_e: unknown, s: ProjectState) => cb(s)
    ipcRenderer.on('runner:state', handler)
    return () => ipcRenderer.removeListener('runner:state', handler)
  },
  gpuStats: (): Promise<{ tempC: number; utilPercent: number } | null> =>
    ipcRenderer.invoke('gpu:stats'),
  comfyStatus: (): Promise<{ online: boolean; running: number; pending: number }> =>
    ipcRenderer.invoke('comfy:status'),
  appVersion: (): Promise<string> => ipcRenderer.invoke('app:version'),
  motionUploadReference: (name: string, base64: string): Promise<import('../../src/lib/pipeline/motionTest').MotionReferenceMedia> =>
    ipcRenderer.invoke('motion:upload-reference', name, base64),
  motionList: (): Promise<import('../../src/lib/pipeline/motionTest').MotionTestState> =>
    ipcRenderer.invoke('motion:list'),
  motionStart: (
    input: import('../../src/lib/pipeline/motionTest').MotionTestInput,
    freshPrompts?: boolean,
  ): Promise<import('../../src/lib/pipeline/motionTest').MotionTestState> =>
    ipcRenderer.invoke('motion:start', input, freshPrompts),
  motionStop: (): Promise<import('../../src/lib/pipeline/motionTest').MotionTestState> =>
    ipcRenderer.invoke('motion:stop'),
  motionDelete: (id: string): Promise<import('../../src/lib/pipeline/motionTest').MotionTestState> =>
    ipcRenderer.invoke('motion:delete', id),
  motionStitch: (ids: string[]): Promise<import('../../src/lib/pipeline/motionTest').MotionTestState> =>
    ipcRenderer.invoke('motion:stitch', ids),
  motionUpdatePrompt: (
    id: string,
    prompt: string,
  ): Promise<import('../../src/lib/pipeline/motionTest').MotionTestState> =>
    ipcRenderer.invoke('motion:update-prompt', id, prompt),
  motionRerun: (
    id: string,
    size: import('../../src/lib/pipeline/motionTest').MotionSize,
    prompt?: string,
  ): Promise<import('../../src/lib/pipeline/motionTest').MotionTestState> =>
    ipcRenderer.invoke('motion:rerun', id, size, prompt),
  onMotionState: (cb: (s: import('../../src/lib/pipeline/motionTest').MotionTestState) => void) => {
    const handler = (_e: unknown, s: import('../../src/lib/pipeline/motionTest').MotionTestState) => cb(s)
    ipcRenderer.on('motion:state', handler)
    return () => ipcRenderer.removeListener('motion:state', handler)
  },
}

contextBridge.exposeInMainWorld('videoApi', api)
