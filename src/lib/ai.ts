import { AppError } from '../middleware/errorHandler.js';

export interface AiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

export interface AiToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<
        string,
        {
          type: string;
          description: string;
          enum?: string[];
        }
      >;
      required?: string[];
    };
  };
}

interface OpenAIChatApiResponse {
  choices?: Array<{
    message?: { role?: string; content?: string | null };
    delta?: { content?: string | null };
  }>;
  error?: { message?: string };
}

export type AiProvider = 'gemini' | 'groq' | 'openai' | 'openrouter';

const PROVIDER_PRESETS: Record<
  AiProvider,
  { label: string; baseUrl: string; defaultModel: string }
> = {
  gemini: {
    label: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3.5-flash-lite',
  },
  groq: {
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
  },
};

const AI_CHAT_TIMEOUT_MS = 300_000;

export function getAiConfig() {
  const rawProvider = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
  const provider: AiProvider =
    rawProvider in PROVIDER_PRESETS ? (rawProvider as AiProvider) : 'gemini';

  const preset = PROVIDER_PRESETS[provider];
  const apiKey = (
    process.env.AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GROQ_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();

  return {
    provider,
    label: preset.label,
    baseUrl: (process.env.AI_BASE_URL || preset.baseUrl).replace(/\/+$/, ''),
    model: process.env.AI_MODEL || preset.defaultModel,
    apiKey,
  };
}

function mapFetchError(err: unknown, label: string, baseUrl: string): AppError {
  if (
    err instanceof Error &&
    (err.name === 'TimeoutError' || err.name === 'AbortError')
  ) {
    return new AppError(
      `${label} took too long to respond (timed out). Try a shorter question or ensure your connection is stable.`,
      504
    );
  }
  const message =
    err instanceof Error ? err.message : 'Unknown connection error';
  return new AppError(
    `Cannot connect to ${label} at ${baseUrl} (${message}).`,
    503
  );
}

async function callChatEndpoint(
  messages: AiMessage[],
  stream: boolean
): Promise<{ response: Response; label: string; baseUrl: string }> {
  const { label, baseUrl, model, apiKey } = getAiConfig();

  if (!apiKey) {
    throw new AppError(
      `Missing AI_API_KEY for ${label} in server/.env.`,
      503
    );
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        stream,
        temperature: 0.2,
        max_tokens: 1024,
      }),
      signal: AbortSignal.timeout(AI_CHAT_TIMEOUT_MS),
    });
  } catch (err) {
    throw mapFetchError(err, label, baseUrl);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new AppError(
      `${label} returned HTTP ${response.status}: ${errorText || response.statusText}`,
      502
    );
  }

  return { response, label, baseUrl };
}

export async function chatWithAi(messages: AiMessage[]): Promise<AiMessage> {
  const { response } = await callChatEndpoint(messages, false);
  const data = (await response.json()) as OpenAIChatApiResponse;
  return {
    role: 'assistant',
    content: data.choices?.[0]?.message?.content ?? '',
  };
}

export async function* streamChatWithAi(
  messages: AiMessage[]
): AsyncGenerator<string, void, unknown> {
  const { response, label, baseUrl } = await callChatEndpoint(messages, true);

  if (!response.body) {
    throw new AppError(`${label} returned an empty stream.`, 502);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;

        const parsed = JSON.parse(payload) as OpenAIChatApiResponse;
        if (parsed.error?.message) {
          throw new AppError(`${label} error: ${parsed.error.message}`, 502);
        }
        const chunk = parsed.choices?.[0]?.delta?.content;
        if (chunk) yield chunk;
      }
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw mapFetchError(err, label, baseUrl);
  } finally {
    reader.releaseLock();
  }
}

export async function checkAiHealth(): Promise<{
  available: boolean;
  provider: string;
  baseUrl: string;
  model: string;
  modelInstalled: boolean;
  error?: string;
}> {
  const { label, baseUrl, model, apiKey } = getAiConfig();

  if (!apiKey) {
    return {
      available: false,
      provider: label,
      baseUrl,
      model,
      modelInstalled: false,
      error: `Add AI_API_KEY for ${label} in server/.env`,
    };
  }

  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      return {
        available: false,
        provider: label,
        baseUrl,
        model,
        modelInstalled: false,
        error:
          response.status === 401 || response.status === 403
            ? `Invalid ${label} API key (HTTP ${response.status})`
            : `${label} returned HTTP ${response.status}`,
      };
    }
    return {
      available: true,
      provider: label,
      baseUrl,
      model,
      modelInstalled: true,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error('[checkAiHealth] failed:', err);
    return {
      available: false,
      provider: label,
      baseUrl,
      model,
      modelInstalled: false,
      error: `${label} is not reachable (${detail})`,
    };
  }
}
