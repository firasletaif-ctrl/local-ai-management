#!/usr/bin/env node
/**
 * Test de fumée — vérifie les garde-fous de la passerelle déjà démarrée.
 *   npm run smoke                       (passerelle sur :8787)
 *   BASE=http://127.0.0.1:8787 npm run smoke
 *
 * Sort avec un code ≠ 0 au premier échec.
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const DATA = process.env.DATA_DIR || join(HERE, '..', 'data');

let token = process.env.APP_TOKEN || '';
let adminCookie = '';
if (!token && existsSync(join(DATA, 'lia.db'))) {
  const db = new DatabaseSync(join(DATA, 'lia.db'));
  token = db.prepare(`SELECT value FROM settings WHERE key='app_token'`).get()?.value || '';
}
// Sans jeton, on peut se connecter comme administrateur si les identifiants sont fournis.
const ADMIN_USER = process.env.ADMIN_USER || '';
const ADMIN_PASS = process.env.ADMIN_PASS || '';
if (!token && !(ADMIN_USER && ADMIN_PASS)) {
  console.error('Fournis APP_TOKEN=... (npm run token) ou ADMIN_USER/ADMIN_PASS pour tester en session admin.');
  process.exit(1);
}

import { randomBytes } from 'node:crypto';

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✅' : '  ❌'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};
const H = { 'Content-Type': 'application/json' };

/** En-têtes d'administration : session admin si fournie, sinon jeton technique. */
function applyHeaders() {
  if (adminCookie) H.Cookie = adminCookie;
  else if (token) H.Authorization = `Bearer ${token}`;
}

async function loginAdmin() {
  if (!ADMIN_USER) return;
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
  });
  if (!r.ok) {
    console.error('Connexion administrateur refusée. Vérifie ADMIN_USER/ADMIN_PASS.');
    process.exit(1);
  }
  adminCookie = (r.headers.get('set-cookie') || '').split(';')[0];
  console.log(`  (session admin : ${ADMIN_USER})\n`);
}

async function main() {
  console.log(`\nTest de fumée sur ${BASE}\n`);

  await loginAdmin();
  applyHeaders();

  // 1. santé
  const health = await (await fetch(`${BASE}/api/health`)).json();
  check('passerelle en ligne', health.ok === true);
  check('mode local annoncé', health.localOnly === true);
  check('jeton exigé', health.gateway.auth === true);
  check('audit actif', health.gateway.audit === true, `${health.gateway.maskRules} règle(s) de masquage`);
  check('moteur joignable', health.ollama.reachable === true, health.ollama.version ?? health.ollama.error ?? '');

  // 2. auth
  const unauth = await fetch(`${BASE}/api/models`);
  check('refus sans jeton', unauth.status === 401, `HTTP ${unauth.status}`);
  const badToken = await fetch(`${BASE}/api/models`, { headers: { Authorization: 'Bearer faux' } });
  check('refus avec mauvais jeton', badToken.status === 401, `HTTP ${badToken.status}`);

  // 2 bis. authentification par session (comptes)
  const state = await (await fetch(`${BASE}/api/auth/state`)).json();
  check('état d’installation lisible', typeof state.needsSetup === 'boolean');

  if (state.needsSetup) {
    console.log('  ⏭  comptes : installation pas encore faite (ouvre l’interface et crée le compte admin)');
  } else {
    const name = `smoke_${randomBytes(3).toString('hex')}`;
    const pass = `Smoke-${randomBytes(6).toString('hex')}`;
    const created = await fetch(`${BASE}/api/users`, {
      method: 'POST', headers: H, body: JSON.stringify({ username: name, password: pass, role: 'user' }),
    });
    check('création de compte', created.status === 200, `HTTP ${created.status}`);

    if (created.ok) {
      const login = await fetch(`${BASE}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name, password: pass }),
      });
      const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
      check('connexion par session', login.ok && cookie.includes('lia_session'), cookie ? 'cookie HttpOnly posé' : '');
      check('cookie HttpOnly', /HttpOnly/i.test(login.headers.get('set-cookie') || ''));

      const asUser = await fetch(`${BASE}/api/users`, { headers: { Cookie: cookie } });
      check('un utilisateur simple ne gère pas les comptes', asUser.status === 403, `HTTP ${asUser.status}`);

      const who = await (await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: cookie } })).json();
      check('identité de la session', who.user?.username === name);

      const wrong = await fetch(`${BASE}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: name, password: 'mauvais-mot-de-passe' }),
      });
      check('mot de passe erroné refusé', wrong.status === 401, `HTTP ${wrong.status}`);

      // nettoyage
      const list = await (await fetch(`${BASE}/api/users`, { headers: H })).json();
      const id = list.users.find((u) => u.username === name)?.id;
      if (id) await fetch(`${BASE}/api/users/${id}`, { method: 'DELETE', headers: H });
    }
  }

  // 2 ter. configuration réseau
  const net = await (await fetch(`${BASE}/api/net/info`, { headers: H })).json();
  check('info réseau accessible à l’admin', Boolean(net.host) && typeof net.port === 'number');
  const probe = await (await fetch(`${BASE}/api/net/test`, {
    method: 'POST', headers: H, body: JSON.stringify({ url: net.ollamaUrl }),
  })).json();
  check('test de joignabilité du moteur', probe.ok === true, `${probe.ms} ms, ${probe.models} modèle(s)`);

  // 3. CORS
  const cors = await fetch(`${BASE}/api/health`, { headers: { Origin: 'https://exemple-malveillant.tld' } });
  check('pas de CORS pour une origine externe', !cors.headers.get('access-control-allow-origin'));

  const { hostname: osHost } = await import('node:os');
  const otherLocal = await fetch(`${BASE}/api/health`, { headers: { Origin: 'http://autre-machine.local:8787' } });
  const externalLocal = otherLocal.headers.get('access-control-allow-origin');
  check('CORS refuse un .local qui n’est pas cette machine', !externalLocal || externalLocal.includes(osHost().split('.')[0]),
    externalLocal ? `autorisé : ${externalLocal}` : 'refusé');

  const ownLocal = await fetch(`${BASE}/api/health`, { headers: { Origin: `http://${osHost().replace(/\.local$/i, '')}.local:${new URL(BASE).port}` } });
  check('CORS accepte le nom Bonjour de cette machine', Boolean(ownLocal.headers.get('access-control-allow-origin')),
    ownLocal.headers.get('access-control-allow-origin') || 'refusé');
  const headers = await fetch(`${BASE}/api/health`);
  check('en-têtes de durcissement', headers.headers.get('x-content-type-options') === 'nosniff'
    && headers.headers.get('x-frame-options') === 'SAMEORIGIN');

  // 4. modèles
  const models = await (await fetch(`${BASE}/api/models`, { headers: H })).json();
  check('liste des modèles', Array.isArray(models.models), `${models.models.length} modèle(s)`);
  const model = models.models[0]?.name;
  if (!model) {
    console.log('\n  ⚠ Aucun modèle installé : les tests de génération sont ignorés.\n');
    return finish();
  }

  // 5. bibliothèque + récupération
  const doc = await (await fetch(`${BASE}/api/library`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ name: `smoke-${Date.now()}.md`, content: 'Le delai de retractation est de quatorze jours francs.' }),
  })).json();
  check('import document', !!doc.id, `${doc.chars} caractères indexés`);
  const search = await (await fetch(`${BASE}/api/library/search`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ query: 'delai de retractation', k: 3 }),
  })).json();
  check('recherche locale pertinente', search.hits.length > 0, `score ${search.hits[0]?.score}`);

  // 6. masquage réellement transmis
  const res = await fetch(`${BASE}/api/chat`, {
    method: 'POST', headers: H,
    body: JSON.stringify({
      model,
      messages: [{
        role: 'user',
        content: 'Quel est le delai de retractation ? Mon email est test.smoke@exemple.fr et ma cle sk-abcdefghijklmnop',
      }],
      useLibrary: true,
    }),
  });
  const raw = await res.text();
  const body = raw.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const out = body.map((o) => o.content || '').join('');
  const citations = body.find((o) => o.citations)?.citations ?? [];
  check('réponse en streaming', out.length > 0, `${out.length} caractères`);
  check('email masqué avant envoi', body.some((o) => o.content?.includes('•••••')), 'règle e-mail');
  check('extraits injectés (RAG)', citations.length > 0, `${citations.length} citation(s)`);

  // 7. audit
  const audit = await (await fetch(`${BASE}/api/audit?limit=50`, { headers: H })).json();
  check('appels journalisés', audit.totals.n > 0, `${audit.totals.n} entrée(s)`);
  check('aucun contenu de prompt dans l’audit', !JSON.stringify(audit.entries).includes('exemple.fr'));

  // 8. non-régression : un modèle inconnu produit une erreur claire (Ollama réel uniquement)
  const isMock = String(health.ollama.version || '').includes('mock');
  if (isMock) {
    console.log('  ⏭  modèle inconnu : ignoré (moteur simulé, il accepte tous les noms)');
  } else {
    const bad = await fetch(`${BASE}/api/chat`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ model: 'modele-inexistant:0b', messages: [{ role: 'user', content: 'test' }] }),
    });
    check('modèle inconnu → erreur claire', bad.status >= 400, `HTTP ${bad.status}`);
  }

  return finish();
}

function finish() {
  console.log(`\n${failures === 0 ? '🎉 Tous les garde-fous répondent.' : `⚠ ${failures} test(s) en échec.`}\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(`\n  ❌ Erreur pendant le test : ${e.message}\n`);
  process.exit(1);
});
