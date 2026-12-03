import type {
  IdeaSuggestion,
  ProjectParams,
  ScriptDoc,
  Shot,
} from '../../../src/lib/pipeline/types'

export interface AgentProvider {
  id: string
  label: string
  suggestIdeas(params: ProjectParams): Promise<IdeaSuggestion[]>
  analyzeIdea(ideaText: string, params: ProjectParams): Promise<{ analysis: string; risks: string[] }>
  writeScript(ideaText: string, analysis: string, params: ProjectParams): Promise<ScriptDoc>
  breakdownShots(script: ScriptDoc, params: ProjectParams): Promise<Shot[]>
  writePrompts(shots: Shot[], script: ScriptDoc, params: ProjectParams): Promise<Shot[]>
}

export interface AgentConfig {
  providerId: 'gemini' | 'stub'
  apiKey: string
  model: string
  apiUrl: string
}
