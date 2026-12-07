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
if (!token && existsSync(join(DATA, 'lia.db'))) {
  const db = new DatabaseSync(join(DATA, 'lia.db'));
  token = db.prepare(`SELECT value FROM settings WHERE key='app_token'`).get()?.value || '';
}
if (!token) {
  console.error('Aucun jeton trouvé. Lance la passerelle ou passe APP_TOKEN=...');
  process.exit(1);
}

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✅' : '  ❌'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

async function main() {
  console.log(`\nTest de fumée sur ${BASE}\n`);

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

  // 3. CORS
  const cors = await fetch(`${BASE}/api/health`, { headers: { Origin: 'https://exemple-malveillant.tld' } });
  check('pas de CORS pour une origine externe', !cors.headers.get('access-control-allow-origin'));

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
