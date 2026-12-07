#!/usr/bin/env node
/**
 * Démarrage automatique de l'application.
 *   Linux : sudo node scripts/install-service.mjs   → service systemd (system-wide)
 *   macOS : node scripts/install-service.mjs        → LaunchAgent (~/Library/LaunchAgents)
 *
 * Sur macOS, le LaunchAgent démarre à l'ouverture de session de l'utilisateur.
 * Pour un vrai serveur Mac (démarrage avant toute session), voir SERVEUR.md.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir, hostname } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_DIR = join(HERE, '..');
const NODE = process.execPath;
const envFile = join(APP_DIR, '.env.local');

/* ------------------------------------------------------------------ Linux */
function installLinux() {
  if (process.getuid && process.getuid() !== 0) {
    console.error('Lance avec sudo : sudo node scripts/install-service.mjs');
    process.exit(1);
  }
  const USER = process.env.SUDO_USER || process.env.USER || 'root';
  const UNIT = '/etc/systemd/system/local-ai.service';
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

  ⚠ Si le dossier de l'app est dans /home/${USER}, ProtectHome=read-only peut le bloquer.
    Déplace l'app dans /opt/local-ai et relance ce script.
`);
}

/* ------------------------------------------------------------------ macOS */
function installMac() {
  const label = 'fr.localai.console';
  const agents = join(homedir(), 'Library', 'LaunchAgents');
  const plist = join(agents, `${label}.plist`);
  mkdirSync(agents, { recursive: true });

  // Charge .env.local dans l'environnement du service (launchd ignore le shell).
  let envXml = '';
  if (existsSync(envFile)) {
    const lines = execFileSync('/bin/cat', [envFile], { encoding: 'utf8' })
      .split(/\r?\n/)
      .filter((l) => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(l))
      .map((l) => l.trim());
    envXml = lines.map((l) => {
      const i = l.indexOf('=');
      const k = l.slice(0, i).trim();
      const v = l.slice(i + 1).trim().replace(/^["']|["']$/g, '');
      if (k === 'APP_TOKEN') return ''; // secrets : évite de dupliquer dans le plist
      return `    <key>${k}</key><string>${v.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`;
    }).filter(Boolean).join('\n');
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE}</string>
    <string>${join(APP_DIR, 'server.mjs')}</string>
  </array>
  <key>WorkingDirectory</key><string>${APP_DIR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key><string>production</string>
${envXml}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>/tmp/local-ai.log</string>
  <key>StandardErrorPath</key><string>/tmp/local-ai.err.log</string>
</dict>
</plist>
`;
  writeFileSync(plist, xml);
  console.log(`✔ LaunchAgent écrit : ${plist}`);

  try {
    execFileSync('launchctl', ['unload', plist], { stdio: 'ignore' });
  } catch { /* pas encore chargé */ }
  execFileSync('launchctl', ['load', plist], { stdio: 'inherit' });

  console.log(`
✔ Service chargé et démarré.

  État    : launchctl list | grep localai
  Journaux: tail -f /tmp/local-ai.log
  Arrêt   : launchctl unload ${plist}
  Retrait : rm ${plist}

  ℹ Ce LaunchAgent démarre à l'ouverture de session de ${process.env.USER || 'ton compte'}.
    Pour qu'il tourne sans session ouverte (Mac serveur de salon), voir SERVEUR.md
    (« Mac dédié : service système »).
  ℹ La veille doit être désactivée : sudo pmset -a sleep 0
  ℹ Depuis l'autre PC : http://${hostname().replace(/\.local$/i, '')}.local:<PORT>
`);
}

/* ------------------------------------------------------------------ main */
const os = process.platform;
if (os === 'linux') installLinux();
else if (os === 'darwin') installMac();
else {
  console.error('Windows : utilise nssm ou le Planificateur de tâches (voir SERVEUR.md).');
  process.exit(1);
}
