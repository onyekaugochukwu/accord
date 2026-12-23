export interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  hint?: string;
}

export const CHAT_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-5',
    hint: 'Uses the native Anthropic Messages API.',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
  },
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
  },
  {
    id: 'together',
    label: 'Together AI',
    baseUrl: 'https://api.together.xyz/v1',
    model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    model: 'mistral-large-latest',
  },
  {
    id: 'ollama',
    label: 'Ollama (self-hosted)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.2',
    hint: 'Enable OLLAMA_ORIGINS for browser-independent use; the server calls Ollama directly.',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (self-hosted)',
    baseUrl: 'http://localhost:1234/v1',
    model: '',
  },
  {
    id: 'vllm',
    label: 'vLLM / llama.cpp (self-hosted)',
    baseUrl: 'http://localhost:8000/v1',
    model: '',
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-compatible',
    baseUrl: '',
    model: '',
    hint: 'Any /v1/chat/completions and /v1/embeddings endpoint.',
  },
  {
    id: 'mock',
    label: 'Mock (testing only)',
    baseUrl: '',
    model: 'mock-chat',
    hint: 'Returns a canned draft and deterministic embeddings. No API key needed.',
  },
];

export const EMBEDDING_PRESETS: ProviderPreset[] = [
  {
    id: 'builtin',
    label: 'Built-in (runs on this server, no key)',
    baseUrl: '',
    model: 'bge-small-en-v1.5',
    hint: 'bge-small-en-v1.5: an English model that runs on this server. Free, and no course text leaves the server. It is downloaded once (about 35 MB) on first use and needs about 200 MB of memory.',
  },
  {
    id: 'off',
    label: 'Off (keyword search only)',
    baseUrl: '',
    model: '',
    hint: 'Search uses keywords only. Questions worded differently from the course material are found less often.',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'text-embedding-3-small',
  },
  {
    id: 'ollama',
    label: 'Ollama (self-hosted)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'nomic-embed-text',
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-compatible',
    baseUrl: '',
    model: '',
    hint: 'Must expose POST /v1/embeddings.',
  },
  {
    id: 'mock',
    label: 'Mock (testing only)',
    baseUrl: '',
    model: 'mock-embed-256',
  },
];

export const SEARCH_PRESETS: ProviderPreset[] = [
  {
    id: 'tavily',
    label: 'Tavily',
    baseUrl: 'https://api.tavily.com',
    model: '',
  },
  {
    id: 'brave',
    label: 'Brave Search API',
    baseUrl: 'https://api.search.brave.com',
    model: '',
  },
  {
    id: 'searxng',
    label: 'SearXNG (self-hosted)',
    baseUrl: '',
    model: '',
    hint: 'Point at your SearXNG instance. JSON output must be enabled.',
  },
];

export function presetsFor(kind: 'chat' | 'chat_fallback' | 'embedding' | 'search'): ProviderPreset[] {
  if (kind === 'chat' || kind === 'chat_fallback') return CHAT_PRESETS;
  if (kind === 'embedding') return EMBEDDING_PRESETS;
  return SEARCH_PRESETS;
}

export function presetById(kind: 'chat' | 'chat_fallback' | 'embedding' | 'search', id: string | undefined) {
  return presetsFor(kind).find((preset) => preset.id === id) ?? null;
}
