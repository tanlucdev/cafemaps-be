async function requestOllama<T>(path: 'chat' | 'embed', body: object, timeout: number): Promise<T> {
  const baseUrl = process.env.CAFE_AI_OLLAMA_URL || 'http://127.0.0.1:11434';
  const response = await fetch(`${baseUrl.replace(/\/$/, '')}/api/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
  return response.json() as Promise<T>;
}

export const isWorkersAi = () => process.env.CAFE_AI_PROVIDER === 'cloudflare';

const cloudChatModel = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const cloudEmbeddingModel = '@cf/qwen/qwen3-embedding-0.6b';
const ollamaEmbeddingModel = 'qwen3-embedding:0.6b';
// Keep vectors from different inference runtimes separate, even for the same model family.
export const getEmbeddingModel = () =>
  isWorkersAi() ? `workers-ai:${cloudEmbeddingModel}:v1` : `ollama:${ollamaEmbeddingModel}:v1`;

export class AiQuotaExhaustedError extends Error {}
let quotaResetsAt = 0;

async function requestWorkersAi<T>(model: string, body: object, timeout: number): Promise<T> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_WORKERS_AI_TOKEN;
  if (!account || !/^[a-f0-9]{32}$/i.test(account) || !token) {
    throw new Error('Workers AI credentials are missing or invalid');
  }
  if (Date.now() < quotaResetsAt) throw new AiQuotaExhaustedError();

  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    },
  );
  const payload = (await response.json()) as {
    success?: boolean;
    result?: T;
    errors?: { code?: number }[];
  };
  if (payload.errors?.some(({ code }) => code === 3036)) {
    const now = new Date();
    quotaResetsAt = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    throw new AiQuotaExhaustedError();
  }
  if (!response.ok || payload.success !== true || payload.result == null) {
    throw new Error(`Workers AI returned ${response.status}`);
  }
  return payload.result;
}

type ChatOptions = {
  messages: { role: string; content: string }[];
  format: object;
  timeout?: number;
};

export async function requestCafeChat({ messages, format, timeout = 12_000 }: ChatOptions) {
  if (isWorkersAi()) {
    const { response } = await requestWorkersAi<{ response?: unknown }>(
      cloudChatModel,
      {
        messages,
        response_format: { type: 'json_schema', json_schema: format },
        max_tokens: 450,
        temperature: 0,
      },
      timeout,
    );
    return typeof response === 'string' ? response : JSON.stringify(response);
  }

  const { message } = await requestOllama<{ message?: { content?: string } }>(
    'chat',
    {
      model: 'qwen3:4b-instruct-2507-q4_K_M',
      stream: false,
      keep_alive: '30m',
      options: { temperature: 0, num_predict: 450, num_ctx: 2048 },
      messages,
      format,
    },
    timeout,
  );
  return message?.content;
}

export async function requestCafeEmbeddings(input: string[], timeout: number) {
  if (isWorkersAi()) {
    const { data } = await requestWorkersAi<{ data?: number[][] }>(
      cloudEmbeddingModel,
      { text: input },
      timeout,
    );
    return data;
  }
  const { embeddings } = await requestOllama<{ embeddings?: number[][] }>(
    'embed',
    { model: ollamaEmbeddingModel, input, keep_alive: '30m', options: { num_ctx: 4096 } },
    timeout,
  );
  return embeddings;
}
