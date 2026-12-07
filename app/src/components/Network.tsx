import { useCallback, useEffect, useState } from 'react';
import { network, type NetInfo, type NetTest } from '../lib/api';

type Block = { title: string; steps: string[]; note?: string };

const Copy = ({ text }: { text: string }) => {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn ghost"
      style={{ fontSize: 11, padding: '2px 8px' }}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          setDone(false);
        }
      }}
    >
      {done ? '✓ copié' : 'copier'}
    </button>
  );
};

export default function Network() {
  const [info, setInfo] = useState<NetInfo | null>(null);
  const [test, setTest] = useState<NetTest | null>(null);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const i = await network.info();
      setInfo(i);
      setTarget((cur) => cur || i.ollamaUrl);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const runTest = async () => {
    setBusy(true); setErr(''); setTest(null);
    try {
      setTest(await network.test(target));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const mac = info?.system.mac;
  const bonjour = info?.system.bonjour ?? '<nom-du-mac>.local';
  const port = info?.port ?? 8787;
  const cmd = info?.commands;

  const blocks: Block[] = mac
    ? [
      {
        title: '1 · Ollama sur le Mac (app dans la barre des menus)',
        steps: [
          '# Ollama n’écoute que sur 127.0.0.1 par défaut.',
          '# On l’ouvre au réseau local, puis on relance l’app :',
          'launchctl setenv OLLAMA_HOST 0.0.0.0:11434',
          '',
          '# Quitte Ollama (icône 🦙 → Quit) et relance-le depuis Applications.',
          '# Vérification :',
          `curl http://${bonjour}:11434/api/tags`,
          '',
          '# Au redémarrage du Mac, la variable est perdue → ce script la remet :',
          'cat > ~/Library/LaunchAgents/fr.ollama.lan.plist <<\'PLIST\'',
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
          '<plist version="1.0"><dict>',
          '  <key>Label</key><string>fr.ollama.lan</string>',
          '  <key>ProgramArguments</key>',
          '  <array><string>/bin/sh</string><string>-c</string>',
          '    <string>launchctl setenv OLLAMA_HOST 0.0.0.0:11434</string></array>',
          '  <key>RunAtLoad</key><true/>',
          '</dict></plist>',
          'PLIST',
          'launchctl load ~/Library/LaunchAgents/fr.ollama.lan.plist',
        ],
        note: 'Ollama n’a pas de mot de passe : ne l’expose jamais sur Internet. Sur un Mac, le pare-feu applicatif demande une autorisation la première fois.',
      },
      {
        title: '2 · L’application sur le Mac',
        steps: [
          'cd app && npm ci && npm run build',
          '',
          '# .env.local :',
          'HOST=0.0.0.0',
          `PORT=${port}`,
          'OLLAMA_URL=http://127.0.0.1:11434',
          'OLLAMA_KEEP_ALIVE=30m',
          '',
          '# démarrage',
          'npm start',
          '',
          '# depuis l’autre PC :',
          `http://${bonjour}:${port}`,
          `# (l’IP fonctionne aussi : http://${info?.addresses[0]?.address ?? '192.168.1.50'}:${port})`,
        ],
        note: 'Le nom « .local » (Bonjour) est plus robuste qu’une IP : il ne change pas quand la box redistribue les adresses. Windows et Linux le résolvent s’ils ont Bonjour/avahi.',
      },
      {
        title: '3 · HTTPS sur Mac',
        steps: [
          'cd app',
          `node scripts/gen-cert.mjs`,
          '',
          '# .env.local :',
          'TLS_CERT=/chemin/absolu/app/tls/cert.pem',
          'TLS_KEY=/chemin/absolu/app/tls/key.pem',
          '',
          '# relance → https://' + bonjour + ':' + port,
          '# accepter l’avertissement, ou faire confiance au certificat :',
          'sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain app/tls/cert.pem',
        ],
        note: 'La commande security installe le certificat comme autorité sur ce Mac. Sur les autres PC, importe le même cert.pem (Trousseau / certutil / update-ca-certificates).',
      },
      {
        title: '4 · Garder le Mac disponible',
        steps: [
          '# L’IA n’est joignable que si le Mac ne dort pas :',
          'sudo pmset -a sleep 0 disksleep 0',
          '# ou, ponctuellement, en gardant l’écran allumé :',
          'caffeinate -s',
          '',
          '# Réglages → Économiseur d’énergie → « Empêcher la veille »',
          '# Réglages → Batterie → « Réveil pour accès réseau » (Mac portables)',
        ],
        note: 'Sur un MacBook sur batterie, la veille coupe le service. Prévois le chargeur branché et la veille désactivée.',
      },
      {
        title: '5 · Démarrage automatique (launchd)',
        steps: [
          'sudo node scripts/install-service.mjs   # génère le .plist launchd',
          '',
          '# état / journaux :',
          'launchctl list | grep localai',
          'tail -f /tmp/local-ai.log',
        ],
        note: 'Adapte le chemin de node (which node) et le nom d’utilisateur si le script ne les détecte pas correctement.',
      },
      {
        title: '6 · Modèles adaptés à la mémoire unifiée',
        steps: [
          '# 8 Go unifiés  → 3B en Q4',
          'ollama pull llama3.2:3b',
          '',
          '# 16 Go          → 7B en Q4',
          'ollama pull qwen2.5:7b',
          '',
          '# 32 Go et plus  → 14B en Q4 (plus lent mais nettement meilleur)',
          'ollama pull qwen2.5:14b',
          '',
          '# voir ce qui tourne et où (GPU/CPU) :',
          'ollama ps',
        ],
        note: `Ce Mac : ${info?.system.memoryGb ?? '?'} Go de mémoire unifiée, ${info?.system.cpus ?? '?'} cœurs. Au-delà de ~60 % de la mémoire, le système commence à échanger (swap) et tout ralentit.`,
      },
      {
        title: '7 · Garder l’accès privé',
        steps: [
          cmd?.firewall ?? '',
          '',
          '# Hors du domicile : Tailscale (aucun port ouvert sur la box)',
          'brew install --cask tailscale   # ou l’app Mac App Store',
          'tailscale up',
          '# puis https://<nom>.ts.net:' + port,
        ],
        note: 'LAN_ONLY=1 (par défaut) restreint déjà CORS et cookies au réseau privé, noms .local compris.',
      },
    ]
    : [
      {
        title: '1 · Ollama : ouvrir au réseau local',
        steps: (cmd?.ollamaLan ?? 'OLLAMA_HOST=0.0.0.0:11434 ollama serve').split('\n'),
        note: 'Ollama n’a pas d’authentification : le port 11434 doit rester sur ton réseau privé.',
      },
      {
        title: '2 · L’application',
        steps: ['cd app && npm ci && npm run build', 'HOST=0.0.0.0 npm start', `# puis http://<ip-du-serveur>:${port}`],
      },
      {
        title: '3 · HTTPS',
        steps: ['node scripts/gen-cert.mjs <ip>', 'TLS_CERT=... TLS_KEY=... npm start'],
      },
      {
        title: '4 · Démarrage automatique',
        steps: ['sudo node scripts/install-service.mjs', 'systemctl status local-ai'],
      },
      {
        title: '5 · Pare-feu',
        steps: [(cmd?.firewall ?? ''), (cmd?.stayAwake ?? '')],
      },
    ];

  return (
    <div className="stack">
      <div className="card">
        <h2>
          {mac ? 'Ce Mac héberge les modèles' : 'Ce que cette instance écoute'}
        </h2>
        {err && <div className="err" style={{ marginBottom: 10 }}>⚠ {err}</div>}
        {info ? (
          <div className="grid two">
            <div className="stack" style={{ gap: 7 }}>
              <div className="row" style={{ gap: 8 }}>
                <span className={`dot ${info.host === '0.0.0.0' ? 'ok' : 'warn'}`} />
                <span style={{ fontSize: 13.5 }}>
                  Écoute sur <code>{info.host}:{info.port}</code>
                  {info.host === '0.0.0.0' ? ' — accessible depuis le réseau' : ' — machine locale uniquement'}
                </span>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <span className={`dot ${info.https ? 'ok' : 'warn'}`} />
                <span style={{ fontSize: 13.5 }}>{info.https ? 'HTTPS actif' : 'HTTP simple (LAN uniquement)'}</span>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <span className={`dot ${info.lanOnly ? 'ok' : 'warn'}`} />
                <span style={{ fontSize: 13.5 }}>{info.lanOnly ? 'CORS limité au réseau privé (+ .local)' : 'CORS ouvert (LAN_ONLY=0)'}</span>
              </div>
              <div className="hint">Moteur : <code>{info.ollamaUrl}</code></div>
              <div className="hint">
                {info.system.hostname} · macOS {info.system.release.split(' ')[0] || info.system.release} ·{' '}
                {info.system.memoryGb} Go · {info.system.cpus} cœurs
              </div>
              <div className="hint">Node {info.node}</div>
            </div>
            <div>
              <div className="hint" style={{ marginBottom: 6 }}>À ouvrir sur l’autre PC</div>
              <div className="stack" style={{ gap: 6 }}>
                {info.urls.length === 0 && <span className="hint">Aucune interface réseau détectée.</span>}
                {info.urls.map((u, i) => (
                  <div key={u} className="row" style={{ gap: 8 }}>
                    <code className="tag mono" style={{ padding: '4px 8px', color: i === 0 && mac ? '#6ee7b7' : undefined }}>
                      {u}
                    </code>
                    <Copy text={u} />
                    {i === 0 && mac && <span className="tag">nom Bonjour</span>}
                  </div>
                ))}
              </div>
              {mac && (
                <p className="hint" style={{ marginTop: 10 }}>
                  Le nom <code>.local</code> est résolu automatiquement par les Mac, et par les PC
                  Windows/Linux équipés de Bonjour ou avahi. Une IP peut changer ; ce nom reste.
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="hint"><span className="spinner" /> Lecture de la configuration réseau…</p>
        )}
      </div>

      <div className="card">
        <h2>Tester la connexion au moteur</h2>
        <p className="hint" style={{ marginTop: 0 }}>
          Le test part de la passerelle, donc dans les conditions réelles d’usage.
          Sur Mac, essaie <code>http://{bonjour}:11434</code> pour vérifier que Bonjour et le pare-feu sont cohérents.
        </p>
        <div className="row" style={{ alignItems: 'stretch', marginBottom: 12 }}>
          <input
            type="text"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder={`http://${bonjour}:11434`}
            onKeyDown={(e) => e.key === 'Enter' && void runTest()}
          />
          <button className="btn primary" onClick={() => void runTest()} disabled={busy}>
            {busy ? <span className="spinner" /> : 'Tester'}
          </button>
        </div>
        {test && (
          <div className="card" style={{ background: '#121419', borderColor: test.ok ? '#2c4a3d' : '#4a2626' }}>
            <div className="row" style={{ marginBottom: 6 }}>
              <span className={`dot ${test.ok ? 'ok' : 'bad'}`} />
              <b style={{ fontSize: 13.5 }}>{test.note}</b>
              <span className="tag">{test.ms} ms</span>
              {test.ok && <span className="tag">{test.models} modèle(s)</span>}
            </div>
            {test.sample.length > 0 && (
              <div className="row" style={{ gap: 6, marginTop: 8 }}>
                {test.sample.map((m) => <span key={m} className="tag mono">{m}</span>)}
              </div>
            )}
            {!test.ok && (
              <ul className="hint" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                <li>Ollama a-t-il été relancé <b>après</b> le <code>launchctl setenv</code> ? (quitter l’app, la relancer)</li>
                <li>Pare-feu macOS : Réglages → Réseau → Pare-feu → Options → autoriser Ollama / node entrant.</li>
                <li>Les deux PC sont-ils sur le même réseau Wi-Fi (et pas un réseau « invités » isolé) ?</li>
              </ul>
            )}
          </div>
        )}
      </div>


      {/* ---------- accès depuis l'extérieur ---------- */}
      <div className="card" style={{ borderColor: '#2e3a4a' }}>
        <h2>Accès depuis l’extérieur (hôtel, bureau, 4G)</h2>
        <p className="hint" style={{ marginTop: 0 }}>
          Trois approches. La première est <b>la bonne dans 95 % des cas</b> : un VPN privé,
          aucun port ouvert sur ta box, ton IA reste invisible depuis Internet.
        </p>

        {info?.remote.installed ? (
          <div className="card" style={{ background: '#121419', marginBottom: 12, borderColor: info.remote.running ? '#2c4a3d' : '#4a3a1e' }}>
            <div className="row" style={{ marginBottom: 6 }}>
              <span className={`dot ${info.remote.running ? 'ok' : 'warn'}`} />
              <b style={{ fontSize: 13.5 }}>
                {info.remote.running ? 'Tailscale connecté' : 'Tailscale installé, mais déconnecté'}
              </b>
              {info.remote.running && <span className="tag">{info.remote.peers ?? 0} appareil(s) en ligne</span>}
            </div>
            {info.remote.urlDns && (
              <div className="row" style={{ gap: 8, marginTop: 6 }}>
                <span className="hint">Depuis ton téléphone ou un autre PC :</span>
                <code className="tag mono" style={{ padding: '4px 8px', color: '#6ee7b7' }}>{info.remote.urlDns}</code>
                <Copy text={info.remote.urlDns} />
              </div>
            )}
            {!info.remote.running && (
              <p className="hint" style={{ margin: '8px 0 0' }}>
                Ouvre l’app Tailscale sur ce Mac et connecte-toi, puis reviens rafraîchir.
              </p>
            )}
          </div>
        ) : (
          <div className="warnbox" style={{ marginBottom: 12 }}>
            Tailscale n’est pas détecté sur ce Mac. C’est l’option recommandée : gratuite,
            chiffrée de bout en bout, et elle ne demande <b>aucune</b> ouverture de port.
          </div>
        )}

        <div className="stack">
          <div className="card" style={{ background: '#121419' }}>
            <div className="row" style={{ marginBottom: 8 }}>
              <b style={{ fontSize: 13.5 }}>1 · Tailscale — recommandé</b>
              <span className="tag" style={{ color: '#6ee7b7', borderColor: '#2c4a3d' }}>le plus sûr</span>
              <div style={{ flex: 1 }} />
              <Copy text={info?.commands.tailscaleInstall ?? ''} />
            </div>
            <pre className="mono" style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6, color: '#b9bfca', overflowX: 'auto' }}>
              {info?.commands.tailscaleInstall ?? 'brew install --cask tailscale'}
            </pre>
            <ul className="hint" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              <li>Installe l’app sur le Mac <b>et</b> sur ton téléphone / PC portable, connectés au <b>même compte</b>.</li>
              <li>Chaque appareil reçoit une adresse privée : ton IA répond comme si tu étais à la maison.</li>
              <li>Rien n’est visible depuis Internet : un scan de ports ne trouvera jamais ton Mac.</li>
            </ul>
          </div>

          <div className="card" style={{ background: '#121419' }}>
            <div className="row" style={{ marginBottom: 8 }}>
              <b style={{ fontSize: 13.5 }}>2 · Tunnel Cloudflare — invités sans VPN</b>
              <span className="tag">si tu veux une adresse web classique</span>
              <div style={{ flex: 1 }} />
              <Copy text={info?.commands.cloudflared ?? ''} />
            </div>
            <pre className="mono" style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6, color: '#b9bfca', overflowX: 'auto' }}>
              {info?.commands.cloudflared ?? 'cloudflared tunnel run --url http://localhost:8787 mon-ia'}
            </pre>
            <ul className="hint" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              <li>Ton IA devient joignable à une adresse HTTPS publique, sans ouvrir de port.</li>
              <li><b>Exige absolument</b> : compte administrateur solide, quotas serrés, HTTPS actif.</li>
              <li>Ajoute une couche d’authentification côté Cloudflare (Access) si c’est un partage durable.</li>
            </ul>
          </div>

          <div className="card" style={{ background: '#121419', borderColor: '#4a2626' }}>
            <div className="row" style={{ marginBottom: 8 }}>
              <b style={{ fontSize: 13.5 }}>3 · Redirection de port sur la box</b>
              <span className="tag" style={{ color: '#ffb4b4', borderColor: '#4a2626' }}>déconseillé</span>
            </div>
            <p className="hint" style={{ margin: 0 }}>
              Ça marche techniquement, mais ton Mac devient scannable depuis Internet en quelques heures.
              Si tu y tiens vraiment : HTTPS obligatoire, compte admin unique, quotas bas, et surveille le
              journal d’audit. <b>Ne fais jamais ça pour Ollama (:11434)</b>, qui n’a aucun mot de passe.
            </p>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>{mac ? 'Recette macOS, du plus simple au plus solide' : 'Recette de déploiement'}</h2>
        <div className="stack">
          {blocks.map((b) => (
            <div key={b.title} className="card" style={{ background: '#121419' }}>
              <div className="row" style={{ marginBottom: 8 }}>
                <b style={{ fontSize: 13.5 }}>{b.title}</b>
                <div style={{ flex: 1 }} />
                <Copy text={b.steps.join('\n')} />
              </div>
              <pre className="mono" style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6, color: '#b9bfca', overflowX: 'auto' }}>
                {b.steps.filter((l) => l !== undefined).join('\n')}
              </pre>
              {b.note && <p className="hint" style={{ margin: '8px 0 0' }}>{b.note}</p>}
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Spécificités macOS à connaître</h2>
        <div className="grid two">
          <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            <li><b>Mémoire unifiée</b> : le GPU partage la RAM. Un 7B en Q4 tient dans ~8 Go ; au-delà, ça échange.</li>
            <li><b>Veille</b> : le service disparaît quand le Mac dort. Désactive la veille système.</li>
            <li><b>Variables d’environnement</b> : celles de Terminal ne concernent pas l’app Ollama, d’où <code>launchctl setenv</code>.</li>
          </ul>
          <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            <li><b>Port 80/443</b> : réservés sur macOS ; garde 8787 ou passe par un reverse-proxy.</li>
            <li><b>Pare-feu</b> : autorisation par application, pas par port. Il redemande après mise à jour de node.</li>
            <li><b>Bonjour</b> : <code>nom.local</code> marche si le routeur ne bloque pas le multicast ; sinon, réserve l’IP dans la box.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
