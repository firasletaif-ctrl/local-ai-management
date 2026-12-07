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
import https from 'node:https';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, timingSafeEqual, scryptSync } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { networkInterfaces, hostname, platform, release, totalmem, cpus } from 'node:os';
import { execFileSync } from 'node:child_process';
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
const TLS_CERT = process.env.TLS_CERT || '';
const TLS_KEY = process.env.TLS_KEY || '';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const SESSION_DAYS = Number(process.env.SESSION_DAYS || 14);
const LAN_ONLY = process.env.LAN_ONLY !== '0';
// Accepte les origines en « nom.local » (Bonjour/mDNS, très courant sur un LAN macOS).
const INCLUDE_MDNS = process.env.INCLUDE_MDNS !== '0';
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
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user', created_at TEXT NOT NULL, last_seen TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
    ip TEXT, user_agent TEXT
  );
  CREATE TABLE IF NOT EXISTS quotas (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    max_calls_per_day INTEGER DEFAULT 300, max_chars_per_day INTEGER DEFAULT 600000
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

function audit({ route, model, promptChars, completionChars, ms, ip, ok = 1, note, userId }) {
  if (!AUDIT) return;
  try {
    db.prepare(`INSERT INTO audits(at,route,model,prompt_chars,completion_chars,ms,ip,ok,note,user_id)
                VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(now(), route, model || null, promptChars | 0, completionChars | 0, ms | 0, ip || null, ok, note || null, userId || null);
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


/* ------------------------------------------------------------------- auth */
const isLoopback = (ip) => !ip || ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.') || ip.startsWith('::ffff:127.');
const clientIp = (req) =>
  (TRUST_PROXY && (req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${hash}`;
}
function verifyPassword(password, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const calc = scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  const ref = Buffer.from(hash, 'hex');
  return calc.length === ref.length && timingSafeEqual(calc, ref);
}

const userCount = () => db.prepare('SELECT COUNT(*) n FROM users').get().n;
const findUser = (username) => db.prepare('SELECT * FROM users WHERE username=?').get(String(username || '').toLowerCase().trim());

function createUser({ username, password, role = 'user' }) {
  const name = String(username || '').toLowerCase().trim();
  if (!/^[a-z0-9._-]{3,32}$/.test(name)) throw Object.assign(new Error('Identifiant invalide (3 à 32 caractères : lettres, chiffres, . _ -)'), { code: 400, client: true });
  if (String(password || '').length < 8) throw Object.assign(new Error('Mot de passe trop court (8 caractères minimum)'), { code: 400, client: true });
  if (findUser(name)) throw Object.assign(new Error('Cet identifiant existe déjà'), { code: 409, client: true });
  const id = uid();
  db.prepare('INSERT INTO users(id,username,pass_hash,role,created_at) VALUES(?,?,?,?,?)')
    .run(id, name, hashPassword(password), role === 'admin' ? 'admin' : 'user', now());
  db.prepare('INSERT INTO quotas(user_id) VALUES(?) ON CONFLICT(user_id) DO NOTHING').run(id);
  return db.prepare('SELECT id,username,role,created_at FROM users WHERE id=?').get(id);
}

/** Ajoute une colonne si elle n'existe pas (migration sans perte de données). */
function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
ensureColumn('audits', 'user_id', 'TEXT');
ensureColumn('conversations', 'user_id', 'TEXT');

const SESSION_COOKIE = 'lia_session';
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function sessionToken(req) {
  const c = parseCookies(req)[SESSION_COOKIE];
  if (c) return c;
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : (req.headers['x-lia-token'] || '');
}
function currentUser(req) {
  const token = sessionToken(req);
  if (!token) return null;
  const row = db.prepare(`SELECT s.token, s.expires_at, u.id, u.username, u.role
                          FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`).get(token);
  if (!row) return null;
  if (row.expires_at < now()) {
    db.prepare('DELETE FROM sessions WHERE token=?').run(token);
    return null;
  }
  return { id: row.id, username: row.username, role: row.role, token: row.token };
}
function createSession(userId, req) {
  const token = randomBytes(32).toString('base64url');
  const id = uid();
  const exp = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  db.prepare('INSERT INTO sessions(id,user_id,token,created_at,expires_at,ip,user_agent) VALUES(?,?,?,?,?,?,?)')
    .run(id, userId, token, now(), exp, clientIp(req), String(req.headers['user-agent'] || '').slice(0, 200));
  db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now(), userId);
  return { token, expiresAt: exp };
}
function sessionCookie(req, token, maxAgeSec) {
  const secure = Boolean(TLS_CERT) || TRUST_PROXY;
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}
const clearCookie = () => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/* --- limitation des tentatives de connexion (par IP) --- */
const attempts = new Map();
function throttle(req) {
  const ip = clientIp(req);
  const rec = attempts.get(ip) || { n: 0, until: 0 };
  if (rec.until > Date.now()) {
    const sec = Math.ceil((rec.until - Date.now()) / 1000);
    throw Object.assign(new Error(`Trop de tentatives. Réessaie dans ${sec} s.`), { code: 429, client: true });
  }
  return () => {
    const n = (attempts.get(ip)?.n || 0) + 1;
    const until = n >= 5 ? Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (n - 5)) : 0;
    attempts.set(ip, { n, until });
  };
}

/* --- quotas journaliers --- */
function quotaState(userId) {
  const q = db.prepare('SELECT * FROM quotas WHERE user_id=?').get(userId)
    || { max_calls_per_day: 300, max_chars_per_day: 600_000 };
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const used = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(prompt_chars + completion_chars),0) c
                           FROM audits WHERE user_id=? AND at>?`).get(userId, since) || { n: 0, c: 0 };
  return {
    maxCalls: q.max_calls_per_day, maxChars: q.max_chars_per_day,
    calls: used.n, chars: used.c,
    callsLeft: Math.max(0, q.max_calls_per_day - used.n),
    charsLeft: Math.max(0, q.max_chars_per_day - used.c),
    exceeded: used.n >= q.max_calls_per_day || used.c >= q.max_chars_per_day,
  };
}

/** Décide si l'appel est autorisé : jeton technique, session utilisateur, ou boucle locale. */
function authContext(req, url) {
  const token = sessionToken(req);
  if (!token) {
    if (!TOKEN && userCount() === 0 && isLoopback(clientIp(req))) return { mode: 'local', user: null };
    return { mode: 'none', user: null };
  }
  if (TOKEN && safeEqual(token, TOKEN)) return { mode: 'token', user: null };
  const user = currentUser(req);
  if (user) return { mode: 'session', user };
  return { mode: 'none', user: null };
}

const requireUser = (ctx) => {
  if (ctx.user) return ctx.user;
  throw Object.assign(new Error('Session requise'), { code: 401 });
};

const requireAdmin = (ctx) => {
  if (ctx.user?.role === 'admin') return;
  if (ctx.mode === 'token') return; // jeton technique = accès total (scripts, cron)
  throw Object.assign(new Error('Réservé aux administrateurs'), { code: 403, client: true });
};

/* ---------------------------------------------------------------- routes */
const routes = [];
const route = (method, path, handler, { auth = true, admin = false } = {}) => routes.push({ method, path, handler, auth, admin });

/* --- santé ------------------------------------------------------------- */
route('GET', '/api/health', async () => {
  const started = Date.now();
  let ollamaOk = false, version = null, error = null;
  try {
    const r = await ollama('/api/version', { signal: AbortSignal.timeout(1500) });
    if (r.ok) { ollamaOk = true; version = (await r.json()).version || null; }
    else error = `HTTP ${r.status}`;
  } catch (e) { error = e.message; }
  const users = userCount();
  return {
    ok: true, localOnly: isLoopback(HOST) || HOST === '0.0.0.0',
    gateway: {
      port: PORT, host: HOST, auth: Boolean(TOKEN), audit: AUDIT, maskRules: MASKS.length,
      users, needsSetup: users === 0, https: Boolean(TLS_CERT), lanOnly: LAN_ONLY,
      trustProxy: TRUST_PROXY,
    },
    ollama: { url: OLLAMA_URL, reachable: ollamaOk, version, error, latencyMs: Date.now() - started },
    storage: { dbFile: DB_FILE, sizeBytes: existsSync(DB_FILE) ? readFileSync(DB_FILE).length : 0 },
  };
}, { auth: false });

/* --- installation / authentification ----------------------------------- */
route('GET', '/api/auth/state', async ({ req }) => {
  const users = userCount();
  const me = currentUser(req);
  const localHost = isLoopback(clientIp(req));
  return {
    needsSetup: users === 0,
    // Le premier compte ne peut être créé que depuis la machine hôte (ou avec le jeton technique).
    setupLocalOnly: users === 0 && !localHost && !TOKEN,
    clients: localHost,
    user: me ? { id: me.id, username: me.username, role: me.role } : null,
    mode: me ? 'session' : TOKEN ? 'token' : 'local',
    tokenMode: Boolean(TOKEN),
  };
}, { auth: false });

route('POST', '/api/auth/setup', async ({ req, res, body }) => {
  if (userCount() > 0) throw Object.assign(new Error('Un compte administrateur existe déjà'), { code: 409, client: true });
  const localHost = isLoopback(clientIp(req));
  if (!localHost && !TOKEN) {
    throw Object.assign(new Error("La création du premier compte doit se faire depuis la machine qui héberge l'application"), { code: 403, client: true });
  }
  const user = createUser({ username: body.username, password: body.password, role: 'admin' });
  db.prepare('UPDATE quotas SET max_calls_per_day=100000, max_chars_per_day=100000000 WHERE user_id=?').run(user.id);
  const session = createSession(user.id, req);
  res.setHeader('Set-Cookie', sessionCookie(req, session.token, SESSION_DAYS * 86400));
  audit({ route: '/api/auth/setup', ip: clientIp(req), note: `admin créé : ${user.username}`, userId: user.id });
  return { user, expiresAt: session.expiresAt };
}, { auth: false });

route('POST', '/api/auth/login', async ({ req, res, body }) => {
  const fail = throttle(req);
  const user = findUser(body.username);
  if (!user || !verifyPassword(body.password, user.pass_hash)) {
    fail();
    audit({ route: '/api/auth/login', ip: clientIp(req), ok: 0, note: `échec connexion: ${String(body.username || '').slice(0, 40)}` });
    throw Object.assign(new Error('Identifiant ou mot de passe incorrect'), { code: 401, client: true });
  }
  attempts.delete(clientIp(req));
  const session = createSession(user.id, req);
  res.setHeader('Set-Cookie', sessionCookie(req, session.token, SESSION_DAYS * 86400));
  audit({ route: '/api/auth/login', ip: clientIp(req), note: `connexion: ${user.username}`, userId: user.id });
  return { user: { id: user.id, username: user.username, role: user.role }, expiresAt: session.expiresAt };
}, { auth: false });

route('POST', '/api/auth/logout', async ({ req, res }) => {
  const token = sessionToken(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
  res.setHeader('Set-Cookie', clearCookie());
  return { ok: true };
}, { auth: false });

route('GET', '/api/auth/me', async ({ req }) => {
  const me = currentUser(req);
  if (!me) throw Object.assign(new Error('Non connecté'), { code: 401 });
  return { user: { id: me.id, username: me.username, role: me.role }, quota: quotaState(me.id) };
});

route('POST', '/api/auth/password', async ({ req, body }) => {
  const token = sessionToken(req);
  const row = token ? db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?').get(token) : null;
  if (!row) throw Object.assign(new Error('Session requise'), { code: 401, client: true });
  if (!verifyPassword(body.current, row.pass_hash)) throw Object.assign(new Error('Mot de passe actuel incorrect'), { code: 401, client: true });
  if (String(body.next || '').length < 8) throw Object.assign(new Error('Nouveau mot de passe trop court (8 caractères)'), { code: 400, client: true });
  db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPassword(body.next), row.id);
  // invalide les autres sessions
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(row.id, token);
  audit({ route: '/api/auth/password', ip: clientIp(req), note: 'mot de passe changé', userId: row.id });
  return { ok: true };
});

/* --- administration des utilisateurs ----------------------------------- */
const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role, created_at: u.created_at, last_seen: u.last_seen });

route('GET', '/api/users', async (ctx) => {
  requireAdmin(ctx);
  const users = db.prepare('SELECT * FROM users ORDER BY created_at').all().map((u) => ({
    ...publicUser(u),
    quota: quotaState(u.id),
    sessions: db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id=? AND expires_at>?').get(u.id, now()).n,
  }));
  const sessions = db.prepare(`SELECT s.id, s.ip, s.user_agent, s.created_at, s.expires_at, u.username
                               FROM sessions s JOIN users u ON u.id=s.user_id
                               WHERE s.expires_at>? ORDER BY s.created_at DESC LIMIT 50`).all(now());
  return { users, sessions, me: ctx.user?.id || null };
});

route('POST', '/api/users', async (ctx) => {
  requireAdmin(ctx);
  const user = createUser({ username: ctx.body.username, password: ctx.body.password, role: ctx.body.role });
  audit({ route: '/api/users', ip: clientIp(ctx.req), note: `utilisateur créé: ${user.username}`, userId: ctx.user?.id });
  return publicUser(user);
});

route('PATCH', '/api/users/:id', async (ctx) => {
  requireAdmin(ctx);
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(ctx.params.id);
  if (!target) throw Object.assign(new Error('Utilisateur introuvable'), { code: 404, client: true });
  const b = ctx.body || {};
  if (b.password !== undefined) {
    if (String(b.password).length < 8) throw Object.assign(new Error('Mot de passe trop court (8 caractères)'), { code: 400, client: true });
    db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPassword(b.password), target.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
  }
  if (b.role !== undefined && b.role !== target.role) {
    if (target.role === 'admin' && b.role !== 'admin') {
      const admins = db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin'").get().n;
      if (admins <= 1) throw Object.assign(new Error('Impossible de retirer le dernier administrateur'), { code: 400, client: true });
    }
    db.prepare('UPDATE users SET role=? WHERE id=?').run(b.role === 'admin' ? 'admin' : 'user', target.id);
  }
  if (b.maxCalls !== undefined || b.maxChars !== undefined) {
    db.prepare(`INSERT INTO quotas(user_id,max_calls_per_day,max_chars_per_day) VALUES(?,?,?)
                ON CONFLICT(user_id) DO UPDATE SET
                  max_calls_per_day=COALESCE(excluded.max_calls_per_day, quotas.max_calls_per_day),
                  max_chars_per_day=COALESCE(excluded.max_chars_per_day, quotas.max_chars_per_day)`)
      .run(target.id, b.maxCalls ?? null, b.maxChars ?? null);
  }
  audit({ route: `/api/users/${target.id}`, ip: clientIp(ctx.req), note: 'compte modifié', userId: ctx.user?.id });
  return publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(target.id));
});

route('DELETE', '/api/users/:id', async (ctx) => {
  requireAdmin(ctx);
  if (ctx.params.id === ctx.user?.id) throw Object.assign(new Error('Tu ne peux pas supprimer ton propre compte'), { code: 400, client: true });
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(ctx.params.id);
  if (!target) throw Object.assign(new Error('Utilisateur introuvable'), { code: 404, client: true });
  db.prepare('DELETE FROM users WHERE id=?').run(target.id);
  audit({ route: `/api/users/${target.id}`, ip: clientIp(ctx.req), note: `compte supprimé: ${target.username}`, userId: ctx.user?.id });
  return { ok: true };
});

route('DELETE', '/api/sessions/:id', async (ctx) => {
  requireAdmin(ctx);
  db.prepare('DELETE FROM sessions WHERE id=?').run(ctx.params.id);
  return { ok: true };
});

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

async function handleChat({ req, res, url, body, user }) {
  const started = Date.now();
  const model = text(body.model, 200) || db.prepare(`SELECT value FROM settings WHERE key='default_model'`).get()?.value || '';
  if (!model) throw Object.assign(new Error('Aucun modèle sélectionné'), { code: 400 });
  const { payload, citations, promptChars } = buildMessages(body);

  const upstream = await ollama('/api/chat', { method: 'POST', body: payload });
  if (!upstream.ok || !upstream.body) {
    const t = await upstream.text().catch(() => '');
    audit({ route: '/api/chat', model, promptChars, ok: 0, note: t.slice(0, 200), ip: clientIp(req), userId: user?.id });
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
  audit({ route: '/api/chat', model, promptChars, completionChars: completion, ms: Date.now() - started, ip: clientIp(req), userId: user?.id });
}

route('POST', '/api/chat', ({ req, res, url, body, user }) => handleChat({ req, res, url, body, user }));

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


/* ---------------------------------------------------- accès distant (VPN) */
/**
 * Détecte Tailscale/WireGuard : commande disponible, adresse de tailnet, nom DNS.
 * Sert à guider l'utilisateur sans exposer l'application sur Internet.
 */
async function tailscaleState() {
  const find = (cmd) => {
    for (const p of [`/Applications/Tailscale.app/Contents/MacOS/Tailscale`, '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/usr/bin/tailscale']) {
      if (existsSync(p)) return p;
    }
    try {
      return execFileSync('/usr/bin/which', ['tailscale'], { encoding: 'utf8' }).trim() || null;
    } catch { return null; }
  };
  const bin = find('tailscale');
  if (!bin) return { installed: false, running: false };

  const run = (args) => {
    try { return execFileSync(bin, args, { encoding: 'utf8', timeout: 2500 }).trim(); } catch { return ''; }
  };
  const status = run(['status', '--json']);
  if (!status) return { installed: true, running: false, cli: bin };

  let j = {};
  try { j = JSON.parse(status); } catch { return { installed: true, running: true, cli: bin }; }
  const ips = (j.Self?.TailscaleIPs || []).filter((a) => !a.includes(':'));
  const dnsName = String(j.Self?.DNSName || '').replace(/\.$/, '');
  return {
    installed: true,
    running: Boolean(j.BackendState && j.BackendState !== 'NoState'),
    backend: j.BackendState || null,
    cli: bin,
    ip: ips[0] || null,
    dnsName: dnsName || null,
    url: ips[0] ? `http${TLS_CERT ? 's' : ''}://${ips[0]}${PORT === (TLS_CERT ? 443 : 80) ? '' : ':' + PORT}` : null,
    urlDns: dnsName ? `http${TLS_CERT ? 's' : ''}://${dnsName}${PORT === (TLS_CERT ? 443 : 80) ? '' : ':' + PORT}` : null,
    // « Peer » est un objet indexé par clé (pas un tableau).
    peers: j.Peer && typeof j.Peer === 'object'
      ? Object.values(j.Peer).filter((p) => p && p.Online).length
      : 0,
  };
}

/* --- outils de déploiement réseau -------------------------------------- */
route('GET', '/api/net/info', async ({ req }) => {
  const remote = await tailscaleState();
  const nets = networkInterfaces();
  const addresses = [];
  for (const [name, list] of Object.entries(nets)) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) addresses.push({ iface: name, address: n.address });
    }
  }
  // Sur macOS, le nom Bonjour « machine.local » évite de dépendre d'une IP DHCP.
  const rawHost = hostname().replace(/\.local$/i, '');
  const bonjour = `${rawHost}.local`;
  const isMac = platform() === 'darwin';
  const scheme = TLS_CERT ? 'https' : 'http';

  return {
    host: HOST, port: PORT, https: Boolean(TLS_CERT), lanOnly: LAN_ONLY,
    ollamaUrl: OLLAMA_URL, dataDir: DATA_DIR, node: process.version, platform: `${platform()} ${process.arch}`,
    system: {
      hostname: rawHost, bonjour, mac: isMac, release: release(),
      memoryGb: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
      cpus: cpus().length,
    },
    addresses,
    remote,
    urls: [
      ...(isMac ? [`${scheme}://${bonjour}${PORT === (TLS_CERT ? 443 : 80) ? '' : ':' + PORT}`] : []),
      ...addresses.map((a) => `${scheme}://${a.address}${PORT === (TLS_CERT ? 443 : 80) ? '' : ':' + PORT}`),
    ],
    // Commandes shell prêtes à copier, adaptées à l'OS de l'hôte.
    commands: isMac ? {
      ollamaLan: `launchctl setenv OLLAMA_HOST 0.0.0.0:11434\n# puis quitte et relance l'app Ollama (barre des menus)\ncurl http://${bonjour}:11434/api/tags`,
      firewall: `# Réglages Système → Réseau → Pare-feu → Options → Autoriser « node » entrant\n# (ou : sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add $(which node))\nsudo /usr/libexec/ApplicationFirewall/socketfilterfw --add $(which node)\nsudo /usr/libexec/ApplicationFirewall/socketfilterfw --unblockapp $(which node)`,
      port80: `# Pour ouvrir sans « :8787 » dans l'URL (ports 80/443 réservés sur macOS) :\nsudo launchctl config system\n# ou plus simple : garde le port 8787, ou ajoute un reverse-proxy Caddy`,
      stayAwake: `# Empêche la mise en veille (l'IA doit rester joignable)\nsudo pmset -a sleep 0 disksleep 0\n# revenir en arrière : sudo pmset -a sleep 10 disksleep 10`,
      ollamaMemory: `# Mémoire unifiée : un 7B en Q4 tient dans ~8 Go.\n# Première génération plus lente (chargement du modèle).\nOLLAMA_KEEP_ALIVE=30m ollama serve   # garde le modèle en RAM`,
      tailscaleInstall: `# Option recommandée : Tailscale (gratuit, aucun port ouvert sur la box)\nbrew install --cask tailscale   # ou l'app Mac App Store\nopen -a Tailscale              # connecte-toi avec le même compte que tes autres appareils\n# puis, sur chaque appareil, ouvre l'URL http://<nom>.<tailnet>.ts.net:${PORT}`,
      tailscaleShare: `# Partager avec quelqu'un qui n'est pas sur ton tailnet (invitation ponctuelle) :\ntailscale funnel --bg ${PORT}   # ⚠ expose publiquement, HTTPS obligatoire, à réserver à un partage temporaire\ntailscale funnel --bg off       # pour couper`,
      cloudflared: `# Alternative : tunnel Cloudflare (pas de VPN à installer chez les invités)\nbrew install cloudflared\ncloudflared tunnel login\ncloudflared tunnel create mon-ia\ncloudflared tunnel route dns mon-ia ia.mondomaine.fr\ncloudflared tunnel run --url http://localhost:${PORT} mon-ia`,
    } : {
      ollamaLan: `OLLAMA_HOST=0.0.0.0:11434 ollama serve`,
      firewall: `sudo ufw allow from 192.168.0.0/16 to any port ${PORT} proto tcp`,
      port80: `# Pour ouvrir sans « :${PORT} » : reverse-proxy Caddy ou nginx`,
      stayAwake: `# Empêche la veille : systemd-inhibit ou réglages d'alimentation`,
      ollamaMemory: `OLLAMA_KEEP_ALIVE=30m ollama serve`,
      tailscaleInstall: `curl -fsSL https://tailscale.com/install.sh | sh\nsudo tailscale up`,
      tailscaleShare: `tailscale funnel --bg ${PORT}   # ⚠ expose publiquement\ntailscale funnel --bg off`,
      cloudflared: `# Tunnel Cloudflare\ncloudflared tunnel run --url http://localhost:${PORT} mon-ia`,
    },
    firewall: {
      linux: `sudo ufw allow from 192.168.0.0/16 to any port ${PORT} proto tcp`,
      macos: `# Réglages Système → Réseau → Pare-feu → Autoriser node`,
      windows: `New-NetFirewallRule -DisplayName "Local AI" -Direction Inbound -LocalPort ${PORT} -Protocol TCP -Action Allow -Profile Private`,
    },
    certCmd: `openssl req -x509 -newkey rsa:2048 -nodes -keyout tls/key.pem -out tls/cert.pem -days 825 -subj "/CN=local-ai" -addext "subjectAltName=IP:${addresses[0]?.address || '192.168.1.10'}"`,
  };
}, { admin: true });

route('POST', '/api/net/test', async (ctx) => {
  requireAdmin(ctx);
  let target = String(ctx.body?.url || OLLAMA_URL).trim();
  if (!/^https?:\/\/[^\s]+$/.test(target)) throw Object.assign(new Error('URL invalide (http:// ou https://)'), { code: 400, client: true });
  const started = Date.now();
  try {
    const r = await fetch(`${target.replace(/\/+$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(4000),
      headers: OLLAMA_KEY && target === OLLAMA_URL ? { Authorization: `Bearer ${OLLAMA_KEY}` } : {},
    });
    const body = await r.json().catch(() => ({}));
    const list = (body.models || []).map((m) => m.name);
    return {
      ok: r.ok, status: r.status, ms: Date.now() - started,
      models: list.length, sample: list.slice(0, 6),
      note: r.ok ? 'Moteur joignable' : `Réponse HTTP ${r.status}`,
      keyed: Boolean(OLLAMA_KEY) && target === OLLAMA_URL,
    };
  } catch (e) {
    return {
      ok: false, status: 0, ms: Date.now() - started, models: 0, sample: [],
      note: /timeout|abort/i.test(e.name + e.message) ? 'Délai dépassé : pare-feu ou mauvaise IP'
        : /ENOTFOUND|EAI_AGAIN/i.test(e.message) ? 'Hôte introuvable : vérifie le nom ou l’IP'
        : `Échec : ${e.message}`,
    };
  }
});

/* --- audit / réglages / effacement ------------------------------------- */
route('GET', '/api/audit', async ({ url }) => {
  const limit = clamp(Number(url.searchParams.get('limit')) || 100, 1, 1000);
  const rows = db.prepare(`SELECT a.*, u.username FROM audits a
                           LEFT JOIN users u ON u.id=a.user_id
                           ORDER BY a.id DESC LIMIT ?`).all(limit);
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

/** Vérifie que la requête vient bien du réseau local (RFC 1918, CGNAT, loopback). */
function isPrivateAddress(ip) {
  const a = String(ip || '').replace(/^::ffff:/, '');
  if (a === '::1' || a === '') return true;
  if (a.startsWith('127.') || a.startsWith('10.') || a.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(a)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a)) return true; // Tailscale / CGNAT
  if (a.startsWith('169.254.') || a.startsWith('fe80:') || a.startsWith('fd') || a.startsWith('fc')) return true;
  return false;
}

/** Noms d'hôte sous lesquels cette machine est connue sur le LAN (.local inclus). */
function localHostnames() {
  const names = new Set([hostname().toLowerCase()]);
  names.add(`${hostname().toLowerCase()}.local`);
  if (platform() === 'darwin') {
    try {
      const lhn = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim();
      if (lhn) { names.add(lhn.toLowerCase()); names.add(`${lhn.toLowerCase()}.local`); }
    } catch { /* scutil indisponible */ }
  }
  return names;
}
const LOCAL_NAMES = localHostnames();

const wildcardMatch = (pattern, value) =>
  new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^.]+') + '$').test(value);

const handler = async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const origin = req.headers.origin;
  const ip = clientIp(req);
  // CORS : origines déclarées, ou toute origine du réseau local si le mode LAN est actif.
  let allowedOrigin = null;
  if (origin) {
    if (ALLOWED_ORIGINS.includes(origin)) allowedOrigin = origin;
    else if (LAN_ONLY && isPrivateAddress(ip)) {
      try {
        const host = new URL(origin).hostname;
        if (isPrivateAddress(host)) allowedOrigin = origin;
        // Nom Bonjour de CETTE machine uniquement (pas n'importe quel « *.local »).
        else if (INCLUDE_MDNS && LOCAL_NAMES.has(host.toLowerCase())) allowedOrigin = origin;
        // Origines explicites acceptant les sous-domaines (ex. https://*.e2b.app pour un aperçu hébergé)
        else if (ALLOWED_ORIGINS.some((pat) => pat.includes('*') && wildcardMatch(pat, origin))) allowedOrigin = origin;
      } catch { /* origine invalide */ }
    }
  }
  res.__cors = allowedOrigin
    ? { 'Access-Control-Allow-Origin': allowedOrigin, Vary: 'Origin', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-LIA-Token', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS' }
    : {};

  // En-têtes de durcissement (app servie en HTTPS ou derrière un proxy).
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (req.method === 'OPTIONS') {
    delete res.__cors['Access-Control-Allow-Credentials'];
    if (res.__cors['Access-Control-Allow-Origin'] === undefined) res.__cors = {};
    else res.__cors['Access-Control-Allow-Credentials'] = 'true';
    res.writeHead(204, res.__cors);
    return res.end();
  }

  if (!url.pathname.startsWith('/api/')) {
    if (DEV) return json(res, 200, { hint: 'Frontend Vite sur http://127.0.0.1:5173 (npm run dev). En production, lance npm run build.', api: '/api/health' });
    if (serveStatic(res, url.pathname)) return;
    return json(res, 404, { error: 'Introuvable' });
  }

  const m = matchRoute(req.method, url.pathname);
  if (!m) return json(res, 404, { error: 'Route inconnue', path: url.pathname, method: req.method });

  // Connexion exigée dès qu'un compte existe ou qu'un jeton est configuré.
  const ctx = { req, res, url, params: m.params, body: {}, ip, user: null, mode: 'none' };
  const needsAuth = m.route.auth || m.route.admin;
  if (needsAuth) {
    const auth = authContext(req, url);
    if (auth.mode === 'none') {
      audit({ route: url.pathname, ip, ok: 0, note: 'accès refusé : non authentifié' });
      return json(res, 401, {
        error: userCount() === 0 ? 'Installation requise' : 'Authentification requise',
        needsSetup: userCount() === 0,
        hint: 'Connecte-toi depuis l’interface. Pour les scripts : Authorization: Bearer <jeton> (npm run token).',
      });
    }
    ctx.user = auth.user;
    ctx.mode = auth.mode;
  }

  try {
    if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') {
      ctx.body = await readBody(req);
    }
    if (m.route.admin) requireAdmin(ctx);

    // Quotas : vérification avant toute génération.
    if (m.route.path === '/api/chat' && ctx.user) {
      const q = quotaState(ctx.user.id);
      if (q.exceeded) {
        audit({ route: '/api/chat', ip, ok: 0, note: 'quota journalier atteint', userId: ctx.user.id });
        throw Object.assign(new Error(`Quota journalier atteint (${q.calls}/${q.maxCalls} appels, ${q.chars} caractères). Réessaie demain ou demande une augmentation.`), { code: 429, client: true });
      }
    }

    const out = await m.route.handler(ctx);
    if (res.writableEnded) return;
    if (out !== undefined) json(res, 200, out);
    else res.end();
  } catch (e) {
    const code = e.code && e.code >= 400 ? e.code : 500;
    if (!e.client) {
      audit({ route: url.pathname, ip, ok: 0, note: `erreur ${code}: ${String(e.message).slice(0, 150)}`, userId: ctx.user?.id });
      console.error(`[${req.method} ${url.pathname}]`, e.message);
    }
    if (!res.headersSent) json(res, code, { error: e.message || 'Erreur interne' });
    else res.end();
  }
};

// HTTP ou HTTPS (si un certificat est fourni).
const server = TLS_CERT && TLS_KEY
  ? https.createServer({ cert: readFileSync(TLS_CERT), key: readFileSync(TLS_KEY) }, handler)
  : http.createServer(handler);

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n  ❌ Le port ${PORT} est déjà utilisé.`);
    console.error(`     Vérifie : lsof -nP -iTCP:${PORT} -sTCP:LISTEN     (macOS/Linux)`);
    console.error(`     Ou change de port : PORT=8788 npm start\n`);
  } else if (e.code === 'EACCES') {
    console.error(`\n  ❌ Port ${PORT} non autorisé (ports < 1024 réservés, surtout sur macOS).`);
    console.error(`     Utilise PORT=8787 ou un reverse-proxy.\n`);
  } else {
    console.error(`\n  ❌ Impossible d'écouter sur ${HOST}:${PORT} — ${e.message}\n`);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const scheme = TLS_CERT ? 'https' : 'http';
  const isMacHost = platform() === 'darwin';
  const shown = HOST === '0.0.0.0'
    ? (isMacHost ? `${hostname().replace(/\.local$/i, '')}.local` : '<ip-du-serveur>')
    : HOST;
  console.log(`\n  🧠 Local AI Management`);
  console.log(`     Interface : ${scheme}://${shown}:${PORT}`);
  console.log(`     Ollama    : ${OLLAMA_URL}`);
  console.log(`     Données   : ${DB_FILE}`);
  console.log(`     Écoute    : ${HOST}${TLS_CERT ? ' (HTTPS)' : ' (HTTP)'}`);
  console.log(`     Comptes   : ${userCount() === 0 ? 'aucun → configuration au premier accès' : `${userCount()} utilisateur(s)`}`);
  console.log(`     Jeton API : ${TOKEN ? (APP_TOKEN ? 'défini via APP_TOKEN' : 'généré en base (npm run token)') : 'désactivé'}`);
  console.log(`     Audit     : ${AUDIT ? 'activé' : 'désactivé'} · Masquage : ${MASKS.length} règle(s)`);
  if (HOST === '0.0.0.0') {
    const bonjour = `${hostname().replace(/\.local$/i, '')}.local`;
    console.log(`\n  ⚠  Écoute sur toutes les interfaces. Depuis un autre PC du réseau :`);
    if (platform() === 'darwin') console.log(`     ${scheme}://${bonjour}:${PORT}   (nom Bonjour, stable)`);
    console.log(`     ${scheme}://<ip-locale-de-ce-pc>:${PORT}`);
    console.log(`     Vérifie que le compte admin est créé et que le pare-feu n'ouvre que le LAN.\n`);
  } else {
    console.log('');
  }
});
