#!/usr/bin/env node
/**
 * Local AI Management — passerelle locale vers Ollama.
 *
 * Principes :
 *  - 100 % local : écoute sur 127.0.0.1 par défaut, ne contacte que OLLAMA_URL.
 *  - Aucune télémétrie, aucun CDN, aucune police distante, aucun appel sortant.
 *  - Les données (profils, conversations, audit) restent dans ./data/lia.db (SQLite).
 *  - Le frontend ne parle JAMAIS directement à Ollama : il passe par cette passerelle,
 *    ce qui permet d'ajouter auth par jeton, quotas, masquage et journal d'audit.
 */
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Charge .env.local sans dépendance (KEY=VALUE, # commentaires). */
function loadEnv(file) {
  if (!existsSync(file)) return;
  const text = readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    if (process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv(join(HERE, '.env.local'));

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const OLLAMA_KEY = process.env.OLLAMA_KEY || ''; // si tu mets Ollama derrière un reverse-proxy avec clé
const APP_TOKEN = process.env.APP_TOKEN || '';
const AUDIT = process.env.AUDIT !== '0';
// Masquage par défaut, appliqué AVANT l'envoi du prompt au modèle.
const MASK_DEFAULT = [
  /[\w.+-]+@[\w-]+\.[\w.]{2,}/gi,              // adresses e-mail
  /(?:sk|pk|ghp|xoxb)-[A-Za-z0-9_-]{12,}/gi,   // clés d'API courantes
  /\b(?:\d[ -]?){12,18}\d\b/g,                 // numéros de carte / IBAN
];
// MASK_PATTERNS=none désactive tout ; sinon séparateur ";;" (une regex contient des virgules).
const MASKS = process.env.MASK_PATTERNS === 'none'
  ? []
  : [
    ...MASK_DEFAULT,
    ...(process.env.MASK_PATTERNS
      ? process.env.MASK_PATTERNS.split(';;').map((s) => s.trim()).filter(Boolean)
        .map((r) => { try { return new RegExp(r, 'gi'); } catch { return null; } })
        .filter(Boolean)
      : []),
  ];
const DATA_DIR = resolve(process.env.DATA_DIR || join(HERE, 'data'));
const DB_FILE = join(DATA_DIR, 'lia.db');
const DIST_DIR = join(HERE, 'dist');
const DEV = process.env.NODE_ENV !== 'production';

mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, system TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '', temperature REAL NOT NULL DEFAULT 0.2,
    num_ctx INTEGER NOT NULL DEFAULT 8192, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, profile_id TEXT, model TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audits (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, route TEXT NOT NULL,
    model TEXT, prompt_chars INTEGER DEFAULT 0, completion_chars INTEGER DEFAULT 0,
    ms INTEGER DEFAULT 0, ip TEXT, ok INTEGER DEFAULT 1, note TEXT
  );
  CREATE TABLE IF NOT EXISTS library (
    id TEXT PRIMARY KEY, name TEXT, sha256 TEXT, size INTEGER DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'indexed', chars INTEGER DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS library_chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id TEXT NOT NULL REFERENCES library(id) ON DELETE CASCADE,
    ord INTEGER NOT NULL, text TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS model_meta (
    model TEXT PRIMARY KEY, label TEXT, purpose TEXT, pinned INTEGER DEFAULT 0
  );
`);

if (process.env.APP_TOKEN === undefined && !existsSync(join(HERE, '.env.local'))) {
  // Première exécution : on génère un jeton local pour éviter une passerelle ouverte.
  const token = randomBytes(24).toString('base64url');
  db.exec(`INSERT INTO settings(key,value) VALUES('app_token', '${token}') ON CONFLICT(key) DO NOTHING`);
  console.log(`\n  🔑 Jeton local généré et stocké en base : ${token}`);
  console.log(`     (relance avec APP_TOKEN=... dans .env.local pour le fixer toi-même)\n`);
}
const TOKEN = APP_TOKEN || db.prepare(`SELECT value FROM settings WHERE key='app_token'`).get()?.value || '';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8787,http://localhost:8787')
  .split(',').map((s) => s.trim()).filter(Boolean);

/* ------------------------------------------------------------------ utils */
const now = () => new Date().toISOString();
const uid = () => randomUUID().slice(0, 8);
const clamp = (n, a, b) => Math.min(b, Math.max(a, Number.isFinite(n) ? n : a));
const text = (v, n = 200_000) => (typeof v === 'string' ? v.slice(0, n) : '');

function applyMask(s) {
  if (!s || !MASKS.length) return s;
  return MASKS.reduce((acc, re) => acc.replace(re, '•••••'), s);
}

function audit({ route, model, promptChars, completionChars, ms, ip, ok = 1, note }) {
  if (!AUDIT) return;
  try {
    db.prepare(`INSERT INTO audits(at,route,model,prompt_chars,completion_chars,ms,ip,ok,note)
                VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(now(), route, model || null, promptChars | 0, completionChars | 0, ms | 0, ip || null, ok, note || null);
  } catch { /* l'audit ne doit jamais casser une requête */ }
}

function json(res, code, body) {
  const buf = Buffer.from(JSON.stringify(body));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length, ...CORS_H(res) });
  res.end(buf);
}
const CORS_H = (res) => res.__cors || {};

function readBody(req, limit = 8 * 1024 * 1024) {
  if (req.__body) return Promise.resolve(req.__body);
  const bad = (msg, code) => Object.assign(new Error(msg), { code, client: true });
  return new Promise((res, rej) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { rej(bad('Corps trop volumineux', 413)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) { req.__body = {}; return res(req.__body); }
      try { req.__body = JSON.parse(raw); res(req.__body); }
      catch { rej(bad('JSON invalide', 400)); }
    });
    req.on('error', rej);
  });
}

/* ------------------------------------------------------- Ollama upstream */
const ollamaHeaders = () => ({
  'Content-Type': 'application/json',
  ...(OLLAMA_KEY ? { Authorization: `Bearer ${OLLAMA_KEY}` } : {}),
});

async function ollama(path, { method = 'GET', body, signal } = {}) {
  const r = await fetch(`${OLLAMA_URL}${path}`, {
    method, headers: ollamaHeaders(), body: body ? JSON.stringify(body) : undefined, signal,
  });
  return r;
}

async function ollamaJson(path, opts) {
  const r = await ollama(path, opts);
  const txt = await r.text();
  if (!r.ok) throw Object.assign(new Error(`Ollama ${r.status}: ${txt.slice(0, 300)}`), { code: 502 });
  try { return JSON.parse(txt); } catch { throw Object.assign(new Error('Réponse Ollama illisible'), { code: 502 }); }
}

/** Retire les champs propres à Ollama pour rester compatible OpenAI-style. */
function toOpenAIChunk(o) {
  const msg = o.message || {};
  return {
    id: o.created_at || 'chatcmpl-local',
    object: 'chat.completion.chunk',
    model: o.model,
    choices: [{ index: 0, delta: { content: msg.content || '' }, finish_reason: o.done ? 'stop' : null }],
  };
}

/* ------------------------------------------------------------ retrieval */
const STOP = new Set('le la les de des du un une et ou en à a au aux ce cet cette ces il elle on nous vous ils elles que qui quoi dont où est sont être avoir pour par sur dans avec sans plus moins très son sa ses leur leurs mon ma mes ton ta tes nos vos'.split(' '));
function tokens(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9_]+/).filter((t) => t.length > 2 && !STOP.has(t));
}
function chunkText(t, size = 1400, overlap = 200) {
  const out = [];
  let i = 0;
  while (i < t.length) {
    out.push(t.slice(i, i + size));
    i += size - overlap;
    if (out.length > 800) break;
  }
  return out.filter(Boolean);
}
function retrieve(query, docIds, k = 4) {
  const q = new Set(tokens(query));
  if (!q.size) return [];
  const rows = db.prepare(
    docIds?.length
      ? `SELECT c.id, c.doc_id, c.text, c.ord, l.name FROM library_chunks c JOIN library l ON l.id=c.doc_id
         WHERE c.doc_id IN (${docIds.map(() => '?').join(',')})`
      : `SELECT c.id, c.doc_id, c.text, c.ord, l.name FROM library_chunks c JOIN library l ON l.id=c.doc_id`
  ).all(...(docIds?.length ? docIds : []));
  const scored = [];
  for (const r of rows) {
    let score = 0;
    const seen = new Set();
    for (const t of tokens(r.text)) {
      if (!q.has(t) || seen.has(t)) continue;
      seen.add(t);
      score += 1 + Math.log(1 + (r.text.match(new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g')) || []).length);
    }
    if (score > 0) scored.push({ ...r, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}

/* ---------------------------------------------------------------- routes */
const routes = [];
const route = (method, path, handler, { auth = true } = {}) => routes.push({ method, path, handler, auth });

/* --- santé ------------------------------------------------------------- */
route('GET', '/api/health', async () => {
  const started = Date.now();
  let ollamaOk = false, version = null, error = null;
  try {
    const r = await ollama('/api/version', { signal: AbortSignal.timeout(1500) });
    if (r.ok) { ollamaOk = true; version = (await r.json()).version || null; }
    else error = `HTTP ${r.status}`;
  } catch (e) { error = e.message; }
  return {
    ok: true, localOnly: true,
    gateway: { port: PORT, host: HOST, auth: Boolean(TOKEN), audit: AUDIT, maskRules: MASKS.length },
    ollama: { url: OLLAMA_URL, reachable: ollamaOk, version, error, latencyMs: Date.now() - started },
    storage: { dbFile: DB_FILE, sizeBytes: existsSync(DB_FILE) ? readFileSync(DB_FILE).length : 0 },
  };
}, { auth: false });

/* --- modèles ----------------------------------------------------------- */
route('GET', '/api/models', async () => {
  let models = [];
  let reachable = true;
  try {
    const data = await ollamaJson('/api/tags');
    models = (data.models || []).map((m) => ({
      name: m.name, size: m.size || 0, family: m.details?.family || null,
      params: m.details?.parameter_size || null, quant: m.details?.quantization_level || null,
      modified: m.modified_at || null, digest: (m.digest || '').slice(0, 12),
    }));
  } catch { reachable = false; }
  const meta = new Map(db.prepare('SELECT * FROM model_meta').all().map((r) => [r.model, r]));
  return { reachable, models: models.map((m) => ({ ...m, ...(meta.get(m.name) || {}) })) };
});

const upsertModelMeta = (model, patch) => {
  const cur = db.prepare('SELECT * FROM model_meta WHERE model=?').get(model) || {};
  const next = { label: cur.label ?? null, purpose: cur.purpose ?? null, pinned: cur.pinned ? 1 : 0, ...patch };
  db.prepare(`INSERT INTO model_meta(model,label,purpose,pinned) VALUES(?,?,?,?)
              ON CONFLICT(model) DO UPDATE SET label=excluded.label, purpose=excluded.purpose, pinned=excluded.pinned`)
    .run(model, next.label, next.purpose, next.pinned);
  return { model, ...next };
};

route('PATCH', '/api/models/:model', async ({ params, body }) => {
  const model = decodeURIComponent(params.model || '');
  if (!model) throw Object.assign(new Error('Modèle manquant'), { code: 400 });
  return upsertModelMeta(model, {
    ...(body.label !== undefined ? { label: text(body.label, 120) } : {}),
    ...(body.purpose !== undefined ? { purpose: text(body.purpose, 400) } : {}),
    ...(body.pinned !== undefined ? { pinned: body.pinned ? 1 : 0 } : {}),
  });
});

/* --- génération (chat) -------------------------------------------------- */
function buildMessages({ messages, model, system, temperature, num_ctx, useLibrary, docIds }) {
  const history = Array.isArray(messages)
    ? messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-30).map((m) => ({ role: m.role, content: text(m.content) }))
    : [];
  let sys = text(system, 20_000);
  let citations = [];
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  if (useLibrary && lastUser) {
    const hits = retrieve(lastUser.content, docIds);
    if (hits.length) {
      citations = hits.map((h, i) => ({ n: i + 1, doc: h.name, ord: h.ord, score: Math.round(h.score * 10) / 10 }));
      sys += `\n\n# Contexte local (extraits de ta bibliothèque)\n` +
        `Réponds uniquement à partir des extraits ci-dessous quand ils suffisent. ` +
        `Cite les passages avec [n]. Si l'information n'y est pas, dis-le clairement.\n\n` +
        hits.map((h, i) => `[${i + 1}] ${h.name} §${h.ord + 1}\n${h.text}`).join('\n\n---\n\n');
    }
  }
  const sysMasked = applyMask(sys);
  // Le masquage s'applique TOUJOURS à l'historique, avec ou sans prompt système.
  const final = [
    ...(sysMasked.trim() ? [{ role: 'system', content: sysMasked }] : []),
    ...history.map((m) => ({ ...m, content: applyMask(m.content) })),
  ];
  return {
    payload: {
      model, messages: final, stream: true,
      options: {
        temperature: clamp(temperature ?? 0.2, 0, 2),
        num_ctx: clamp(num_ctx ?? 8192, 512, 131_072),
      },
    },
    citations,
    promptChars: final.reduce((n, m) => n + m.content.length, 0),
  };
}

async function handleChat({ req, res, url, body }) {
  const started = Date.now();
  const model = text(body.model, 200) || db.prepare(`SELECT value FROM settings WHERE key='default_model'`).get()?.value || '';
  if (!model) throw Object.assign(new Error('Aucun modèle sélectionné'), { code: 400 });
  const { payload, citations, promptChars } = buildMessages(body);

  const upstream = await ollama('/api/chat', { method: 'POST', body: payload });
  if (!upstream.ok || !upstream.body) {
    const t = await upstream.text().catch(() => '');
    audit({ route: '/api/chat', model, promptChars, ok: 0, note: t.slice(0, 200), ip: req.socket.remoteAddress });
    throw Object.assign(new Error(`Ollama ${upstream.status}: ${t.slice(0, 300)}`), { code: 502 });
  }

  const openai = url.searchParams.get('format') === 'openai';
  const sse = url.searchParams.get('format') === 'sse' || openai;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...CORS_H(res),
  });
  if (openai) res.write(`data: ${JSON.stringify({ object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] })}\n\n`);
  if (citations.length) {
    res.write(sse ? `event: citations\ndata: ${JSON.stringify(citations)}\n\n` : JSON.stringify({ citations }) + '\n');
  }

  const reader = upstream.body.getReader();
  const dec = new TextDecoder();
  let buf = '', completion = 0;
  let clientGone = false;
  req.on('close', () => { clientGone = true; });

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        if (o.error) {
          res.write(`event: error\ndata: ${JSON.stringify({ message: String(o.error) })}\n\n`);
          continue;
        }
        const piece = o.message?.content || '';
        if (piece) {
          completion += piece.length;
          if (sse) {
            const out = openai ? toOpenAIChunk(o) : { content: piece, done: false };
            res.write(`data: ${JSON.stringify(out)}\n\n`);
          } else {
            res.write(JSON.stringify({ content: piece, done: false }) + '\n');
          }
        }
        if (o.done) {
          const stats = {
            evalCount: o.eval_count || 0, promptEvalCount: o.prompt_eval_count || 0,
            totalDurationMs: Math.round((o.total_duration || 0) / 1e6), ms: Date.now() - started,
          };
          if (sse) {
            if (openai) {
              res.write(`data: ${JSON.stringify({ object: 'chat.completion.chunk', model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
              res.write('data: [DONE]\n\n');
            } else {
              res.write(`event: done\ndata: ${JSON.stringify({ done: true, ...stats })}\n\n`);
            }
          } else {
            res.write(JSON.stringify({ content: '', done: true, ...stats }) + '\n');
          }
        }
      }
    }
  } catch (e) {
    if (clientGone) {
      audit({ route: '/api/chat', model, promptChars, completionChars: completion, ms: Date.now() - started, ip: req.socket.remoteAddress, ok: 0, note: 'client interrompu' });
      res.end();
      return;
    }
    throw e;
  }
  res.end();
  audit({ route: '/api/chat', model, promptChars, completionChars: completion, ms: Date.now() - started, ip: req.socket.remoteAddress });
}

route('POST', '/api/chat', handleChat);

/* --- conversations ------------------------------------------------------ */
route('GET', '/api/conversations', async () => {
  const rows = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id) AS n
                           FROM conversations c ORDER BY c.updated_at DESC LIMIT 200`).all();
  return { conversations: rows };
});

route('POST', '/api/conversations', async ({ body }) => {
  const id = uid();
  const t = now();
  db.prepare(`INSERT INTO conversations(id,title,profile_id,model,created_at,updated_at) VALUES(?,?,?,?,?,?)`)
    .run(id, text(body.title, 160) || 'Nouvelle conversation', body.profileId || null, text(body.model, 200) || null, t, t);
  return db.prepare('SELECT * FROM conversations WHERE id=?').get(id);
});

route('GET', '/api/conversations/:id', async ({ params }) => {
  const c = db.prepare('SELECT * FROM conversations WHERE id=?').get(params.id);
  if (!c) throw Object.assign(new Error('Conversation introuvable'), { code: 404 });
  return { ...c, messages: db.prepare('SELECT * FROM messages WHERE conversation_id=? ORDER BY created_at').all(params.id) };
});

const appendMessage = (conversationId, role, content) => {
  const id = uid();
  db.prepare('INSERT INTO messages(id,conversation_id,role,content,created_at) VALUES(?,?,?,?,?)')
    .run(id, conversationId, role, text(content), now());
  db.prepare('UPDATE conversations SET updated_at=? WHERE id=?').run(now(), conversationId);
  return id;
};

route('POST', '/api/conversations/:id/messages', async ({ params, body }) => {
  const c = db.prepare('SELECT * FROM conversations WHERE id=?').get(params.id);
  if (!c) throw Object.assign(new Error('Conversation introuvable'), { code: 404 });
  const role = body.role === 'assistant' ? 'assistant' : 'user';
  const id = appendMessage(params.id, role, body.content);
  if (role === 'user' && c.title === 'Nouvelle conversation') {
    const title = text(body.content, 60).replace(/\s+/g, ' ').trim();
    if (title) db.prepare('UPDATE conversations SET title=? WHERE id=?').run(title, params.id);
  }
  return { id };
});

route('PATCH', '/api/conversations/:id', async ({ params, body }) => {
  const c = db.prepare('SELECT * FROM conversations WHERE id=?').get(params.id);
  if (!c) throw Object.assign(new Error('Conversation introuvable'), { code: 404 });
  if (body.title !== undefined) db.prepare('UPDATE conversations SET title=? WHERE id=?').run(text(body.title, 160), params.id);
  if (body.model !== undefined) db.prepare('UPDATE conversations SET model=? WHERE id=?').run(text(body.model, 200), params.id);
  db.prepare('UPDATE conversations SET updated_at=? WHERE id=?').run(now(), params.id);
  return db.prepare('SELECT * FROM conversations WHERE id=?').get(params.id);
});

route('DELETE', '/api/conversations/:id', async ({ params }) => {
  db.prepare('DELETE FROM conversations WHERE id=?').run(params.id);
  return { ok: true };
});

route('DELETE', '/api/conversations', async () => {
  db.exec('DELETE FROM messages; DELETE FROM conversations;');
  return { ok: true, wiped: true };
});

/* --- profils ------------------------------------------------------------ */
route('GET', '/api/profiles', async () => ({ profiles: db.prepare('SELECT * FROM profiles ORDER BY created_at').all() }));

route('POST', '/api/profiles', async ({ body }) => {
  const id = uid();
  db.prepare(`INSERT INTO profiles(id,name,system,model,temperature,num_ctx,created_at) VALUES(?,?,?,?,?,?,?)`)
    .run(id, text(body.name, 80) || 'Profil', text(body.system, 20_000), text(body.model, 200),
      clamp(body.temperature ?? 0.2, 0, 2), clamp(body.num_ctx ?? 8192, 512, 131_072), now());
  return db.prepare('SELECT * FROM profiles WHERE id=?').get(id);
});

route('PATCH', '/api/profiles/:id', async ({ params, body }) => {
  const p = db.prepare('SELECT * FROM profiles WHERE id=?').get(params.id);
  if (!p) throw Object.assign(new Error('Profil introuvable'), { code: 404 });
  db.prepare(`UPDATE profiles SET name=?,system=?,model=?,temperature=?,num_ctx=? WHERE id=?`).run(
    body.name !== undefined ? text(body.name, 80) : p.name,
    body.system !== undefined ? text(body.system, 20_000) : p.system,
    body.model !== undefined ? text(body.model, 200) : p.model,
    body.temperature !== undefined ? clamp(body.temperature, 0, 2) : p.temperature,
    body.num_ctx !== undefined ? clamp(body.num_ctx, 512, 131_072) : p.num_ctx,
    params.id,
  );
  return db.prepare('SELECT * FROM profiles WHERE id=?').get(params.id);
});

route('DELETE', '/api/profiles/:id', async ({ params }) => {
  db.prepare('DELETE FROM profiles WHERE id=?').run(params.id);
  return { ok: true };
});

/* --- bibliothèque locale (RAG sans vecteurs externes) ------------------- */
route('GET', '/api/library', async () => ({
  documents: db.prepare(`SELECT l.*, (SELECT COUNT(*) FROM library_chunks c WHERE c.doc_id=l.id) AS chunks
                         FROM library l ORDER BY l.created_at DESC`).all(),
}));

route('POST', '/api/library', async ({ body }) => {
  const { createHash } = await import('node:crypto');
  const name = text(body.name, 200) || 'document.txt';
  const content = text(body.content, 8_000_000);
  if (!content.trim()) throw Object.assign(new Error('Document vide'), { code: 400 });
  const sha = createHash('sha256').update(content).digest('hex');
  const id = uid();
  db.prepare('INSERT INTO library(id,name,sha256,size,status,chars,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(id, name, sha, Buffer.byteLength(content), 'indexed', content.length, now());
  const ins = db.prepare('INSERT INTO library_chunks(doc_id,ord,text) VALUES(?,?,?)');
  chunkText(content).forEach((c, i) => ins.run(id, i, c));
  return db.prepare('SELECT * FROM library WHERE id=?').get(id);
});

route('POST', '/api/library/search', async ({ body }) => {
  const hits = retrieve(text(body.query, 4000), body.docIds, clamp(body.k ?? 5, 1, 20));
  return { hits: hits.map((h) => ({ doc: h.name, docId: h.doc_id, ord: h.ord, score: Math.round(h.score * 10) / 10, text: h.text.slice(0, 600) })) };
});

route('DELETE', '/api/library/:id', async ({ params }) => {
  db.prepare('DELETE FROM library WHERE id=?').run(params.id);
  return { ok: true };
});

/* --- audit / réglages / effacement ------------------------------------- */
route('GET', '/api/audit', async ({ url }) => {
  const limit = clamp(Number(url.searchParams.get('limit')) || 100, 1, 1000);
  const rows = db.prepare('SELECT * FROM audits ORDER BY id DESC LIMIT ?').all(limit);
  const totals = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(prompt_chars),0) p, COALESCE(SUM(completion_chars),0) c,
                             COALESCE(SUM(ms),0) ms FROM audits`).get();
  return { entries: rows, totals };
});

route('GET', '/api/settings', async () => {
  const s = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map((r) => [r.key, r.value]));
  delete s.app_token;
  return {
    settings: s, tokenSet: Boolean(TOKEN),
    security: { host: HOST, port: PORT, origins: ALLOWED_ORIGINS, audit: AUDIT, maskRules: MASKS.length, ollamaUrl: OLLAMA_URL },
  };
}, { auth: false });

route('PUT', '/api/settings', async ({ body }) => {
  const up = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  for (const [k, v] of Object.entries(body || {})) {
    if (typeof v === 'string' && k.length < 60) up.run(k, v.slice(0, 2000));
  }
  return { ok: true };
});

route('POST', '/api/wipe', async ({ body }) => {
  if (body.confirm !== 'EFFACER') throw Object.assign(new Error('Confirmation requise'), { code: 400 });
  const what = new Set(Array.isArray(body.what) ? body.what : ['conversations', 'library', 'audit']);
  if (what.has('conversations')) db.exec('DELETE FROM messages; DELETE FROM conversations;');
  if (what.has('library')) db.exec('DELETE FROM library_chunks; DELETE FROM library;');
  if (what.has('audit')) db.exec('DELETE FROM audits;');
  if (what.has('profiles')) db.exec('DELETE FROM profiles;');
  db.exec('VACUUM;');
  return { ok: true, wiped: [...what] };
});

/* --- export ------------------------------------------------------------- */
route('GET', '/api/export', async () => ({
  exportedAt: now(), version: 1,
  profiles: db.prepare('SELECT * FROM profiles').all(),
  conversations: db.prepare('SELECT * FROM conversations ORDER BY created_at').all().map((c) => ({
    ...c, messages: db.prepare('SELECT role,content,created_at FROM messages WHERE conversation_id=? ORDER BY created_at').all(c.id),
  })),
  settings: Object.fromEntries(db.prepare("SELECT key,value FROM settings WHERE key<>'app_token'").all().map((r) => [r.key, r.value])),
}));

/* --- testeur d'API compatible OpenAI ------------------------------------ */
route('POST', '/api/tools/curl', async ({ body }) => {
  const model = text(body.model, 200);
  const prompt = text(body.prompt, 4000) || 'Dis bonjour en une phrase.';
  return {
    endpoints: {
      ollama_native: `curl http://127.0.0.1:${PORT}/api/chat -H 'Authorization: Bearer $LIA_TOKEN' -H 'Content-Type: application/json' -d '{"model":"${model || 'llama3.2'}","messages":[{"role":"user","content":"${prompt.replace(/"/g, '\\"')}"}]}'`,
      openai_compat: `curl http://127.0.0.1:${PORT}/api/chat?format=openai -H 'Authorization: Bearer $LIA_TOKEN' -H 'Content-Type: application/json' -d '{"model":"${model || 'llama3.2'}","messages":[{"role":"user","content":"${prompt.replace(/"/g, '\\"')}"}],"stream":true}'`,
      direct_ollama: `curl http://127.0.0.1:11434/api/chat -d '{"model":"${model || 'llama3.2'}","messages":[{"role":"user","content":"${prompt.replace(/"/g, '\\"')}"}],"stream":false}'`,
    },
  };
});

/* ---------------------------------------------------------------- server */
function matchRoute(method, pathname) {
  const parts = pathname.split('/').filter(Boolean);
  for (const r of routes) {
    if (r.method !== method) continue;
    const rp = r.path.split('/').filter(Boolean);
    if (rp.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < rp.length; i++) {
      if (rp[i].startsWith(':')) params[rp[i].slice(1)] = decodeURIComponent(parts[i]);
      else if (rp[i] !== parts[i]) { ok = false; break; }
    }
    if (ok) return { route: r, params };
  }
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon',
};

function serveStatic(res, pathname) {
  const rel = normalize(pathname === '/' ? '/index.html' : pathname).replace(/^([/\\])+/, '');
  const file = resolve(DIST_DIR, rel);
  if (!file.startsWith(DIST_DIR + sep) || !existsSync(file)) return false;
  const body = readFileSync(file);
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Content-Length': body.length });
  res.end(body);
  return true;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

function authorized(req, url) {
  if (!TOKEN) return true;
  const h = req.headers.authorization || '';
  const bearer = h.startsWith('Bearer ') ? h.slice(7) : '';
  const token = bearer || url.searchParams.get('token') || req.headers['x-lia-token'] || '';
  return token && safeEqual(token, TOKEN);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const origin = req.headers.origin;
  res.__cors = origin && ALLOWED_ORIGINS.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-LIA-Token', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS' }
    : {};

  if (req.method === 'OPTIONS') { res.writeHead(204, res.__cors); return res.end(); }

  if (!url.pathname.startsWith('/api/')) {
    if (DEV) return json(res, 200, { hint: 'Frontend Vite sur http://127.0.0.1:5173 (npm run dev). En production, lance npm run build.' , api: '/api/health' });
    if (serveStatic(res, url.pathname)) return;
    return json(res, 404, { error: 'Introuvable' });
  }

  const m = matchRoute(req.method, url.pathname);
  if (!m) return json(res, 404, { error: 'Route inconnue', path: url.pathname, method: req.method });

  if (m.route.auth && !authorized(req, url)) {
    audit({ route: url.pathname, ip: req.socket.remoteAddress, ok: 0, note: 'auth refusée' });
    return json(res, 401, { error: 'Jeton manquant ou invalide', hint: 'Envoie Authorization: Bearer <jeton> (voir npm run token).' });
  }

  try {
    let body = {};
    if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') {
      body = await readBody(req);
    }
    const out = await m.route.handler({ req, res, url, params: m.params, body });
    if (res.writableEnded) return;
    if (out !== undefined) json(res, 200, out);
    else res.end();
  } catch (e) {
    const code = e.code && e.code >= 400 ? e.code : 500;
    if (!e.client) audit({ route: url.pathname, ip: req.socket.remoteAddress, ok: 0, note: `erreur ${code}: ${String(e.message).slice(0, 150)}` });
    if (!res.headersSent) json(res, code, { error: e.message || 'Erreur interne' });
    else res.end();
    console.error(`[${req.method} ${url.pathname}]`, e.message);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  🧠 Local AI Management — passerelle locale`);
  console.log(`     http://${HOST}:${PORT}`);
  console.log(`     Ollama  : ${OLLAMA_URL}`);
  console.log(`     Données : ${DB_FILE}`);
  console.log(`     Jeton   : ${TOKEN ? (APP_TOKEN ? 'défini via APP_TOKEN' : 'généré en base (npm run token)') : 'désactivé'}`);
  console.log(`     Audit   : ${AUDIT ? 'activé' : 'désactivé'} · Masquage : ${MASKS.length} règle(s)\n`);
});
