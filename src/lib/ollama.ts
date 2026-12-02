import { AppError } from '../middleware/errorHandler.js';

export interface OllamaToolCall {
  function: {
    name: string;
    arguments: Record<string, unknown>;
  };
}

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: OllamaToolCall[];
}

export interface OllamaToolDefinition {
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

interface OllamaChatApiResponse {
  model: string;
  message?: OllamaMessage;
  done: boolean;
  error?: string;
}

interface OllamaTagsApiResponse {
  models?: Array<{ name: string; model?: string }>;
}

const OLLAMA_CHAT_TIMEOUT_MS = 300_000;

export function getOllamaConfig() {
  return {
    baseUrl: (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, ''),
    model: process.env.OLLAMA_MODEL || 'qwen2.5:3b',
  };
}

function mapFetchError(err: unknown, baseUrl: string): AppError {
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return new AppError(
      'Ollama took too long to respond (timed out). Try a shorter question or ensure your machine is not overloaded.',
      504
    );
  }
  const message = err instanceof Error ? err.message : 'Unknown connection error';
  return new AppError(
    `Cannot connect to Ollama at ${baseUrl}. Make sure Ollama is running (${message}).`,
    503
  );
}

async function callOllamaChatEndpoint(
  messages: OllamaMessage[],
  stream: boolean,
  tools?: OllamaToolDefinition[]
): Promise<Response> {
  const { baseUrl, model } = getOllamaConfig();

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        tools: tools && tools.length > 0 ? tools : undefined,
        stream,
        keep_alive: '30m',
        options: {
          temperature: 0.2,
          num_ctx: 8192,
          num_predict: 700,
        },
      }),
      signal: AbortSignal.timeout(OLLAMA_CHAT_TIMEOUT_MS),
    });
  } catch (err) {
    throw mapFetchError(err, baseUrl);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    if (response.status === 404) {
      throw new AppError(
        `Ollama model "${model}" not found. Run: ollama pull ${model}`,
        503
      );
    }
    throw new AppError(
      `Ollama returned HTTP ${response.status}: ${errorText || response.statusText}`,
      502
    );
  }

  return response;
}

export async function chatWithOllama(
  messages: OllamaMessage[],
  tools?: OllamaToolDefinition[]
): Promise<OllamaMessage> {
  const response = await callOllamaChatEndpoint(messages, false, tools);
  const data = (await response.json()) as OllamaChatApiResponse;
  return data.message || { role: 'assistant', content: '' };
}

export async function* streamChatWithOllama(
  messages: OllamaMessage[]
): AsyncGenerator<string, void, unknown> {
  const { baseUrl } = getOllamaConfig();
  const response = await callOllamaChatEndpoint(messages, true);

  if (!response.body) {
    throw new AppError('Ollama returned an empty stream.', 502);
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
        if (!trimmed) continue;
        const parsed = JSON.parse(trimmed) as OllamaChatApiResponse;
        if (parsed.error) {
          throw new AppError(`Ollama error: ${parsed.error}`, 502);
        }
        const chunk = parsed.message?.content;
        if (chunk) {
          yield chunk;
        }
      }
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw mapFetchError(err, baseUrl);
  } finally {
    reader.releaseLock();
  }
}

export async function checkOllamaHealth(): Promise<{
  available: boolean;
  baseUrl: string;
  model: string;
  modelInstalled: boolean;
  error?: string;
}> {
  const { baseUrl, model } = getOllamaConfig();
  try {
    const response = await fetch(`${baseUrl}/api/tags`, {
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) {
      return {
        available: false,
        baseUrl,
        model,
        modelInstalled: false,
        error: `HTTP ${response.status}`,
      };
    }
    const data = (await response.json()) as OllamaTagsApiResponse;
    const models = data.models || [];
    const modelBase = model.split(':')[0];
    const modelInstalled = models.some(
      (m) => m.name === model || m.model === model || m.name.startsWith(`${modelBase}:`)
    );
    return {
      available: true,
      baseUrl,
      model,
      modelInstalled,
      error: modelInstalled ? undefined : `Model "${model}" is not pulled yet`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error('[checkOllamaHealth] failed:', err);
    return {
      available: false,
      baseUrl,
      model,
      modelInstalled: false,
      error: `Ollama is not reachable at ${baseUrl} (${detail})`,
    };
  }
}
