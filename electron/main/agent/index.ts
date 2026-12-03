import { GeminiAgent } from './gemini'
import { StubAgent } from './stub'
import type { AgentConfig, AgentProvider } from './types'

export function createAgent(cfg: AgentConfig): AgentProvider {
  if (cfg.providerId === 'gemini') return new GeminiAgent(cfg)
  return new StubAgent()
}

export type { AgentConfig, AgentProvider }
