const TOKEN_KEY = 'lia.token';

export const getToken = () => localStorage.getItem(TOKEN_KEY) ?? '';
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t.trim());
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

export class ApiError extends Error {
  status: number;
  hint?: string;
  constructor(message: string, status: number, hint?: string) {
    super(message);
    this.status = status;
    this.hint = hint;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  const raw = await res.text();
  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = { error: raw };
  }
  if (!res.ok) {
    const b = body as { error?: string; hint?: string };
    throw new ApiError(b?.error ?? `Erreur ${res.status}`, res.status, b?.hint);
  }
  return body as T;
}

export const api = {
  get: <T>(p: string) => request<T>(p),
  post: <T>(p: string, body?: unknown) => request<T>(p, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  patch: <T>(p: string, body?: unknown) => request<T>(p, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  put: <T>(p: string, body?: unknown) => request<T>(p, { method: 'PUT', body: JSON.stringify(body ?? {}) }),
  del: <T>(p: string) => request<T>(p, { method: 'DELETE' }),
};

/* ------------------------------------------------------------------ types */
export type Health = {
  ok: boolean;
  localOnly: boolean;
  gateway: { port: number; host: string; auth: boolean; audit: boolean; maskRules: number };
  ollama: { url: string; reachable: boolean; version: string | null; error: string | null; latencyMs: number };
  storage: { dbFile: string; sizeBytes: number };
};

export type Model = {
  name: string;
  size: number;
  family: string | null;
  params: string | null;
  quant: string | null;
  modified: string | null;
  label?: string | null;
  purpose?: string | null;
  pinned?: number;
};

export type Profile = {
  id: string;
  name: string;
  system: string;
  model: string;
  temperature: number;
  num_ctx: number;
  created_at: string;
};

export type Conversation = {
  id: string;
  title: string;
  model: string | null;
  profile_id: string | null;
  created_at: string;
  updated_at: string;
  n?: number;
};

export type Message = { id?: string; role: 'user' | 'assistant' | 'system'; content: string; created_at?: string };

export type Doc = {
  id: string;
  name: string;
  sha256: string;
  size: number;
  status: string;
  chars: number;
  chunks: number;
  created_at: string;
};

export type AuditEntry = {
  id: number;
  at: string;
  route: string;
  model: string | null;
  prompt_chars: number;
  completion_chars: number;
  ms: number;
  ip: string | null;
  ok: number;
  note: string | null;
};

export type Citation = { n: number; doc: string; ord: number; score: number };

/* --------------------------------------------------------------- streaming */
type StreamArgs = {
  model: string;
  messages: Message[];
  system?: string;
  temperature?: number;
  num_ctx?: number;
  useLibrary?: boolean;
  docIds?: string[];
  signal?: AbortSignal;
  onDelta: (t: string) => void;
  onCitations?: (c: Citation[]) => void;
  onDone?: (s: { ms: number; evalCount: number; totalDurationMs: number }) => void;
};

export async function streamChat(a: StreamArgs): Promise<void> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
    },
    body: JSON.stringify(a),
    signal: a.signal,
  });

  if (!res.ok || !res.body) {
    const raw = await res.text();
    let msg = `Erreur ${res.status}`;
    try {
      msg = JSON.parse(raw).error ?? msg;
    } catch {
      msg = raw || msg;
    }
    throw new ApiError(msg, res.status);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let o: { content?: string; done?: boolean; ms?: number; evalCount?: number; totalDurationMs?: number; citations?: Citation[] };
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (o.citations?.length) a.onCitations?.(o.citations);
      if (o.content) a.onDelta(o.content);
      if (o.done) a.onDone?.({ ms: o.ms ?? 0, evalCount: o.evalCount ?? 0, totalDurationMs: o.totalDurationMs ?? 0 });
    }
  }
}

export const fmtBytes = (n: number) => {
  if (!n) return '0 o';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
};

export const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
