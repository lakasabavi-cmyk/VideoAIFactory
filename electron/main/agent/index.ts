import type { AgentUsageTracker } from '../agentUsage'
import { GeminiAgent } from './gemini'
import { MetaAgent } from './meta'
import { OpenAiAgent } from './openai'
import { AnthropicAgent } from './anthropic'
import { StubAgent } from './stub'
import type { AgentConfig, AgentProvider } from './types'

export function createAgent(
  cfg: AgentConfig,
  opts: { usage?: AgentUsageTracker } = {},
): AgentProvider {
  if (cfg.providerId === 'gemini') return new GeminiAgent(cfg, opts)
  if (cfg.providerId === 'meta') return new MetaAgent(cfg, opts)
  if (cfg.providerId === 'openai') return new OpenAiAgent(cfg, opts)
  if (cfg.providerId === 'anthropic') return new AnthropicAgent(cfg, opts)
  return new StubAgent()
}

export type { AgentConfig, AgentProvider }
