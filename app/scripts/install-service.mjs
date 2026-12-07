#!/usr/bin/env node
/**
 * Génère et installe un service systemd (Linux) pour que l'app démarre avec la machine.
 *   sudo node scripts/install-service.mjs
 *
 * Crée /etc/systemd/system/local-ai.service puis active le démarrage automatique.
 * Le service tourne sous l'utilisateur qui a lancé la commande (via SUDO_USER).
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux') {
  console.error('Ce script cible Linux (systemd). Sur macOS/Windows, voir SERVEUR.md, section « démarrage automatique ».');
  process.exit(1);
}

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_DIR = join(HERE, '..');
const NODE = process.execPath;
const USER = process.env.SUDO_USER || process.env.USER || 'root';
const UNIT = '/etc/systemd/system/local-ai.service';

if (process.getuid && process.getuid() !== 0) {
  console.error('Lance avec sudo : sudo node scripts/install-service.mjs');
  process.exit(1);
}

const envFile = join(APP_DIR, '.env.local');
const unit = `[Unit]
Description=Local AI Management (passerelle + console)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
${existsSync(envFile) ? `EnvironmentFile=${envFile}\n` : ''}ExecStart=${NODE} ${join(APP_DIR, 'server.mjs')}
Restart=on-failure
RestartSec=3
# Durcissement : pas d'accès en écriture hors du dossier de l'app et de la base
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=read-only
ReadWritePaths=${join(APP_DIR, 'data')} ${join(APP_DIR, 'dist')} ${join(APP_DIR, 'tls')}

[Install]
WantedBy=multi-user.target
`;

writeFileSync(UNIT, unit);
console.log(`✔ Service écrit : ${UNIT}`);
execFileSync('systemctl', ['daemon-reload'], { stdio: 'inherit' });
execFileSync('systemctl', ['enable', '--now', 'local-ai.service'], { stdio: 'inherit' });
console.log(`
✔ Service démarré et activé au boot.

  État    : systemctl status local-ai
  Journaux: journalctl -u local-ai -f
  Arrêt   : sudo systemctl stop local-ai

  ⚠ Si le dossier de l'app est dans /home/${USER}, le service ne pourra pas le lire
    à cause de ProtectHome=read-only. Déplace l'app dans /opt/local-ai et relance ce script.
`);
