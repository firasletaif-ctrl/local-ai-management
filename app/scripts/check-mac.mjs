#!/usr/bin/env node
/**
 * Diagnostic macOS — vérifie que ce Mac peut servir d'hôte d'inférence.
 *   npm run check:mac
 *
 * Lecture seule : modifie uniquement le dossier data/ pour lire le jeton.
 * Chaque ligne indique quoi faire si le test échoue.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostname, platform, release, totalmem, cpus, networkInterfaces } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const isMac = platform() === 'darwin';

let failures = 0;
let warnings = 0;
const ok = (label, detail = '') => console.log(`  ✅ ${label}${detail ? ` — ${detail}` : ''}`);
const bad = (label, fix, detail = '') => {
  failures++;
  console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`);
  if (fix) console.log(`     → ${fix}`);
};
const warn = (label, note, detail = '') => {
  warnings++;
  console.log(`  ⚠  ${label}${detail ? ` — ${detail}` : ''}`);
  if (note) console.log(`     → ${note}`);
};
const sh = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};

const line = (t) => console.log(`\n${t}`);

/* ---------------------------------------------------------------- système */
line('1 · Système');
if (!isMac) {
  warn('ce n’est pas macOS', 'Le diagnostic tourne quand même, mais les contrôles pmset/launchd ne s’appliquent pas.',
    `${platform()} ${release()}`);
} else {
  const model = sh('sysctl', ['-n', 'machdep.cpu.brand_string']) || sh('sysctl', ['-n', 'hw.model']);
  const memGb = Math.round((totalmem() / 1024 ** 3) * 10) / 10;
  ok('machine', `${model} · ${memGb} Go unifiés · ${cpus().length} cœurs`);
  if (memGb < 16) warn('mémoire limitée', 'Vise llama3.2:3b ou qwen2.5:7b en Q4 ; au-delà, ça échangera sur le SSD.', `${memGb} Go`);
}

/* ------------------------------------------------------------- réseau */
line('2 · Réseau');
const host = hostname().replace(/\.local$/i, '');
const bonjour = `${host}.local`;
const addrs = Object.values(networkInterfaces()).flat()
  .filter((n) => n && n.family === 'IPv4' && !n.internal)
  .map((n) => n.address);
if (addrs.length === 0) bad('aucune interface IPv4', 'Vérifie que le Wi-Fi ou l’Ethernet est connecté.');
else ok('interfaces IPv4', addrs.join(', '));

ok('nom Bonjour annoncé', bonjour);
if (isMac) {
  const localHostName = sh('scutil', ['--get', 'LocalHostName']);
  if (localHostName && `${localHostName}.local` !== bonjour) {
    warn('nom Bonjour système différent', `Utilise http://${localHostName}.local:8787 depuis l’autre PC.`, localHostName);
  }
}

/* --------------------------------------------------------------- Ollama */
line('3 · Ollama');
const localTag = await probe('http://127.0.0.1:11434');
const bonjourTag = await probe(`http://${bonjour}:11434`);

if (!localTag.ok) {
  bad('Ollama ne répond pas en local', 'Lance l’app Ollama (barre des menus) ou : brew services start ollama', localTag.note);
} else {
  ok('Ollama répond en local', `${localTag.models} modèle(s)`);

  const listen = sh('lsof', ['-nP', '-iTCP:11434', '-sTCP:LISTEN']);
  const onAll = /\*:11434|0\.0\.0\.0:11434/.test(listen);
  const onlyLocal = /127\.0\.0\.1:11434/.test(listen) && !onAll;
  if (onAll) ok('Ollama écoute sur le réseau', '0.0.0.0:11434');
  else if (onlyLocal) {
    bad('Ollama écoute seulement en local', isMac
      ? 'launchctl setenv OLLAMA_HOST 0.0.0.0:11434  puis QUITTE et RELANCE l’app Ollama'
      : 'OLLAMA_HOST=0.0.0.0:11434 ollama serve', '127.0.0.1:11434');
  } else {
    warn('écoute d’Ollama indéterminée', 'lsof ne renvoie rien : lance « sudo lsof -nP -iTCP:11434 » pour vérifier.', '');
  }

  if (bonjourTag.ok) ok('joignable par le nom Bonjour', bonjour);
  else if (onAll) warn('nom Bonjour non résolu en local', 'lsof montre l’écoute réseau ; si l’autre PC échoue, utilise l’IP réservée dans la box.', bonjourTag.note);
  else warn('test Bonjour non concluant', 'Résous d’abord l’écoute réseau (étape ci-dessus).', bonjourTag.note);

  // Modèles vs mémoire
  const memGb = totalmem() / 1024 ** 3;
  const tags = await getJson('http://127.0.0.1:11434/api/tags');
  const big = (tags?.models || [])
    .map((m) => ({ name: m.name, gb: (m.size || 0) / 1024 ** 3 }))
    .filter((m) => m.gb > 0);
  if (big.length) {
    const heaviest = big.sort((a, b) => b.gb - a.gb)[0];
    if (heaviest.gb > memGb * 0.6) {
      warn('modèle lourd pour cette machine', `Garde ~40 % de la mémoire pour macOS. Essaie une variante plus petite de ${heaviest.name}.`,
        `${heaviest.name} ≈ ${heaviest.gb.toFixed(1)} Go pour ${Math.round(memGb)} Go`);
    } else {
      ok('modèle principal compatible', `${heaviest.name} ≈ ${heaviest.gb.toFixed(1)} Go / ${Math.round(memGb)} Go`);
    }
  }
}

/* ------------------------------------------------------------ application */
line('4 · Application (passerelle)');
const port = Number(process.env.PORT || 8787);
const health = await getJson(`http://127.0.0.1:${port}/api/health`);
if (health?.ok) {
  const g = health.gateway || {};
  ok('passerelle démarrée', `:${port} · écoute ${g.host} · ${g.https ? 'HTTPS' : 'HTTP'} · ${g.users ?? 0} compte(s)`);
  if (g.host && g.host !== '0.0.0.0' && g.host !== '::') {
    warn('passerelle non accessible depuis le réseau', 'Dans .env.local : HOST=0.0.0.0  puis relance npm start.', `écoute ${g.host}`);
  }
  if (g.users === 0) warn('aucun compte créé', 'Ouvre l’interface sur ce Mac et crée le compte administrateur.');
  if (health.ollama?.reachable) ok('passerelle connectée au moteur', health.ollama.url);
  else bad('passerelle sans moteur', 'Vérifie le test Ollama ci-dessus, puis OLLAMA_URL dans .env.local.', health.ollama?.error ?? '');
} else {
  warn('passerelle non démarrée', `Dans app/ : npm start   (Puis http://${bonjour}:${port})`);
}

// Certificat
const cert = join(APP, 'tls', 'cert.pem');
if (existsSync(cert)) {
  const dates = sh('openssl', ['x509', '-in', cert, '-noout', '-dates']);
  const san = sh('openssl', ['x509', '-in', cert, '-noout', '-ext', 'subjectAltName']);
  const expires = /notAfter=(.*)/.exec(dates)?.[1]?.trim() || '';
  const coversBonjour = san.includes(bonjour);
  if (expires && new Date(expires) < new Date()) bad('certificat expiré', 'Supprime app/tls puis relance : node scripts/gen-cert.mjs', expires);
  else if (coversBonjour) ok('certificat HTTPS', `couvre ${bonjour} · expire le ${expires}`);
  else warn('certificat sans le nom Bonjour', 'Relance : node scripts/gen-cert.mjs (après suppression de app/tls).', san.split('\n').pop() || '');
} else {
  warn('pas de certificat HTTPS', 'Dès que tu saisis un mot de passe sur le Wi-Fi : node scripts/gen-cert.mjs', 'app/tls absent');
}

/* ------------------------------------------------------ veille / firewal */
if (isMac) {
  line('5 · Veille et pare-feu');
  const pmset = sh('pmset', ['-g']);
  const sleepLine = /sleep\s+(\d+)/.exec(pmset);
  if (sleepLine && Number(sleepLine[1]) > 0) {
    warn('la veille est active', `Le service tombera quand le Mac dort : sudo pmset -a sleep 0 disksleep 0`, `sleep ${sleepLine[1]} min`);
  } else if (sleepLine) {
    ok('veille système désactivée');
  }
  if (/(standby|hibernatemode)/.test(pmset) && /hibernatemode\s+3/.test(pmset)) {
    warn('hibernation en mode 3', 'Sur certains Mac, l’accès réseau au réveil est perturbé. À surveiller si tu constates des coupures.');
  }

  const fw = sh('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate']);
  if (/enabled/i.test(fw)) {
    ok('pare-feu macOS actif', 'autorise node/Ollama en entrant si la connexion depuis l’autre PC échoue');
  } else {
    warn('pare-feu macOS inactif', 'Sur un Mac de salon, active-le : Réglages → Réseau → Pare-feu.');
  }

  const nodePath = process.execPath;
  const listed = sh('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--listapps']);
  if (listed && !listed.includes(nodePath)) {
    warn('node n’est pas dans la liste du pare-feu', `sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add "${nodePath}"`);
  } else if (listed) {
    ok('node autorisé par le pare-feu');
  }
}

/* ------------------------------------------------------------------ bilan */
line('Bilan');
if (failures === 0 && warnings === 0) {
  console.log('  🎉 Tout est prêt : les autres PC du réseau peuvent utiliser cette machine.\n');
} else if (failures === 0) {
  console.log(`  ✔ Aucun blocage (${warnings} point(s) à améliorer, voir ⚠ ci-dessus).\n`);
} else {
  console.log(`  ⚠ ${failures} point(s) bloquant(s), ${warnings} avertissement(s). Suis les → ci-dessus.\n`);
}
process.exit(failures === 0 ? 0 : 1);

/* --------------------------------------------------------------- helpers */
async function probe(base) {
  try {
    const r = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(2500) });
    if (!r.ok) return { ok: false, models: 0, note: `HTTP ${r.status}` };
    const j = await r.json().catch(() => ({}));
    const models = Array.isArray(j.models) ? j.models.length : 0;
    return { ok: true, models, note: '' };
  } catch (e) {
    const n = /timeout|abort/i.test(e.name + e.message) ? 'délai dépassé' : e.message.slice(0, 60);
    return { ok: false, models: 0, note: n };
  }
}

async function getJson(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(2500) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

// garde une référence pour éviter un import inutilisé si la base est lue ailleurs
void readFileSync;
