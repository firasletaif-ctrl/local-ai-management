#!/usr/bin/env node
/**
 * Prépare un certificat HTTPS auto-signé pour accéder à l'interface depuis un autre PC.
 *   node scripts/gen-cert.mjs [ip-locale] [nom-de-machine]
 *
 * Nécessite openssl. Le navigateur affichera un avertissement (certificat auto-signé) :
 * c'est normal sur un réseau local — tu acceptes une fois, ou tu installes le .pem
 * comme autorité de confiance sur les autres machines.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { networkInterfaces, hostname, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, '..', 'tls');

const netAddrs = Object.values(networkInterfaces()).flat()
  .filter((n) => n && n.family === 'IPv4' && !n.internal)
  .map((n) => n.address);

const ips = process.argv.slice(2).filter((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a));
if (!ips.length) ips.push(...netAddrs);
const isMac = platform() === 'darwin';
// Sur macOS, le nom Bonjour (machine.local) est le meilleur identifiant : il ne change pas.
const bonjour = hostname().replace(/\.local$/i, '');
const host = (process.argv[2] && !/^\d+\.\d+\.\d+\.\d+$/.test(process.argv[2]))
  ? process.argv[2]
  : (isMac ? `${bonjour}.local` : (process.env.HOSTNAME || 'local-ai'));

mkdirSync(DIR, { recursive: true });
const key = join(DIR, 'key.pem');
const cert = join(DIR, 'cert.pem');

if (existsSync(key) && existsSync(cert)) {
  console.log('Un certificat existe déjà dans tls/. Supprime-le pour le régénérer.');
  process.exit(0);
}

const altNames = [
  'DNS:localhost',
  `DNS:${host}`,
  ...(isMac && host !== `${bonjour}.local` ? [`DNS:${bonjour}.local`] : []),
  `DNS:${bonjour}.local`,
  'IP:127.0.0.1',
  ...ips.map((ip) => `IP:${ip}`),
].filter((v, i, a) => a.indexOf(v) === i).join(',');
const config = join(DIR, 'openssl.cnf');
writeFileSync(config, `[req]
distinguished_name = dn
x509_extensions = v3
prompt = no
[dn]
CN = ${host}
O = Local AI
[v3]
basicConstraints = CA:FALSE
keyUsage = digitalSignature, keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = ${altNames}
`);

try {
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', key, '-out', cert, '-days', '825', '-config', config,
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
} catch (e) {
  console.error("\nopenssl introuvable ou en échec. Installe openssl, ou utilise HTTP + un tunnel (Tailscale/WireGuard).\n");
  process.exit(1);
}

console.log(`\n✔ Certificat créé : ${cert}`);
console.log(`  Clé privée     : ${key}`);
console.log(`\n  Noms couverts  : ${altNames}`);
console.log('\n  Ajoute ces deux lignes à app/.env.local :');
console.log(`    TLS_CERT=${cert}`);
console.log(`    TLS_KEY=${key}`);
console.log('\n  Puis relance : npm start');
if (isMac) {
  console.log(`  Depuis un autre PC : https://${bonjour}.local:8787  (ou https://${ips[0] || '<ip>'} :8787)`);
  console.log('\n  Faire confiance au certificat sur ce Mac (une seule fois) :');
  console.log(`    sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ${cert}`);
  console.log(`  Le retirer plus tard :`);
  console.log(`    sudo security remove-trusted-cert -d ${cert}`);
} else {
  console.log('  Depuis un autre PC : https://' + (ips[0] || '<ip-du-serveur>') + ':8787');
}
console.log('  (le navigateur avertit une fois : certificat auto-signé — normal en LAN)\n');
