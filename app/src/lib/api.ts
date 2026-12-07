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
    // La session est un cookie HttpOnly : indispensable pour l'accès depuis un autre PC.
    credentials: 'include',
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
    const b = body as { error?: string; hint?: string; needsSetup?: boolean };
    const err = new ApiError(b?.error ?? `Erreur ${res.status}`, res.status, b?.hint);
    (err as ApiError & { needsSetup?: boolean }).needsSetup = b?.needsSetup;
    throw err;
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
  gateway: {
    port: number; host: string; auth: boolean; audit: boolean; maskRules: number;
    users: number; needsSetup: boolean; https: boolean; lanOnly: boolean; trustProxy: boolean;
  };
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
  user_id: string | null;
  username: string | null;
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
    credentials: 'include',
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

/* ------------------------------------------------------- sessions & réseau */
export type AuthUser = { id: string; username: string; role: 'admin' | 'user' };

export type AuthState = {
  needsSetup: boolean;
  setupLocalOnly: boolean;
  clients: boolean;
  user: AuthUser | null;
  mode: 'session' | 'token' | 'local';
  tokenMode: boolean;
};

export type Quota = {
  maxCalls: number; maxChars: number; calls: number; chars: number;
  callsLeft: number; charsLeft: number; exceeded: boolean;
};

export type ManagedUser = AuthUser & {
  created_at: string;
  last_seen: string | null;
  quota: Quota;
  sessions: number;
};

export type SessionRow = {
  id: string; ip: string | null; user_agent: string | null;
  created_at: string; expires_at: string; username: string;
};

export type NetInfo = {
  host: string; port: number; https: boolean; lanOnly: boolean;
  ollamaUrl: string; dataDir: string; node: string; platform: string;
  system: { hostname: string; bonjour: string; mac: boolean; release: string; memoryGb: number; cpus: number };
  addresses: { iface: string; address: string }[];
  urls: string[];
  remote: {
    installed: boolean; running?: boolean; backend?: string | null; cli?: string;
    ip?: string | null; dnsName?: string | null; url?: string | null; urlDns?: string | null; peers?: number;
  };
  commands: {
    ollamaLan: string; firewall: string; port80: string; stayAwake: string; ollamaMemory: string;
    tailscaleInstall: string; tailscaleShare: string; cloudflared: string;
  };
  firewall: { linux: string; macos: string; windows: string };
  certCmd: string;
};

export type NetTest = {
  ok: boolean; status: number; ms: number; models: number; sample: string[]; note: string; keyed: boolean;
};

export const auth = {
  state: () => api.get<AuthState>('/api/auth/state'),
  setup: (username: string, password: string) =>
    api.post<{ user: AuthUser }>('/api/auth/setup', { username, password }),
  login: (username: string, password: string) =>
    api.post<{ user: AuthUser }>('/api/auth/login', { username, password }),
  logout: () => api.post<{ ok: boolean }>('/api/auth/logout'),
  me: () => api.get<{ user: AuthUser; quota: Quota }>('/api/auth/me'),
  changePassword: (current: string, next: string) =>
    api.post<{ ok: boolean }>('/api/auth/password', { current, next }),
};

export const users = {
  list: () => api.get<{ users: ManagedUser[]; sessions: SessionRow[]; me: string | null }>('/api/users'),
  create: (username: string, password: string, role: 'admin' | 'user') =>
    api.post<ManagedUser>('/api/users', { username, password, role }),
  update: (id: string, patch: Record<string, unknown>) => api.patch<ManagedUser>(`/api/users/${id}`, patch),
  remove: (id: string) => api.del<{ ok: boolean }>(`/api/users/${id}`),
  killSession: (id: string) => api.del<{ ok: boolean }>(`/api/sessions/${id}`),
};

export const network = {
  info: () => api.get<NetInfo>('/api/net/info'),
  test: (url: string) => api.post<NetTest>('/api/net/test', { url }),
};
