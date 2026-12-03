import { GeminiAgent } from './gemini'
import { MetaAgent } from './meta'
import { StubAgent } from './stub'
import type { AgentConfig, AgentProvider } from './types'

export function createAgent(cfg: AgentConfig): AgentProvider {
  if (cfg.providerId === 'gemini') return new GeminiAgent(cfg)
  if (cfg.providerId === 'meta') return new MetaAgent(cfg)
  return new StubAgent()
}

export type { AgentConfig, AgentProvider }
