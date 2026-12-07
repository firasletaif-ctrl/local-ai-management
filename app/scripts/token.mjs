#!/usr/bin/env node
/** Affiche le jeton local (ou en génère un) sans dépendance. */
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = process.env.DATA_DIR || join(HERE, '..', 'data');
mkdirSync(DATA, { recursive: true });
const db = new DatabaseSync(join(DATA, 'lia.db'));
db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
let row = db.prepare(`SELECT value FROM settings WHERE key='app_token'`).get();
if (!row) {
  const token = randomBytes(24).toString('base64url');
  db.prepare(`INSERT INTO settings(key,value) VALUES('app_token',?)`).run(token);
  row = { value: token };
  console.log('Nouveau jeton créé.\n');
}
console.log(`Jeton d'accès : ${row.value}\n`);
console.log('Colle-le dans l’onglet « Sécurité & données », ou utilise-le en en-tête :');
console.log(`  curl http://127.0.0.1:8787/api/health -H 'Authorization: Bearer ${row.value}'`);
if (!existsSync(join(HERE, '..', '.env.local'))) {
  console.log('\nAstuce : pour un jeton fixe, crée app/.env.local avec APP_TOKEN=...');
}
