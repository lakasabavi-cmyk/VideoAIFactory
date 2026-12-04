import { GeminiAgent } from './gemini'
import { MetaAgent } from './meta'
import { OpenAiAgent } from './openai'
import { AnthropicAgent } from './anthropic'
import { StubAgent } from './stub'
import type { AgentConfig, AgentProvider } from './types'

export function createAgent(cfg: AgentConfig): AgentProvider {
  if (cfg.providerId === 'gemini') return new GeminiAgent(cfg)
  if (cfg.providerId === 'meta') return new MetaAgent(cfg)
  if (cfg.providerId === 'openai') return new OpenAiAgent(cfg)
  if (cfg.providerId === 'anthropic') return new AnthropicAgent(cfg)
  return new StubAgent()
}

export type { AgentConfig, AgentProvider }
