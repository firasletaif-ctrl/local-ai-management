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
      setTarget(target || i.ollamaUrl);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [target]);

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

  const blocks: Block[] = [
    {
      title: '1 · Sur le PC qui fait tourner les modèles (le gros PC)',
      steps: [
        '# Ollama doit écouter sur le réseau local, pas seulement en local',
        'OLLAMA_HOST=0.0.0.0:11434 ollama serve',
        '',
        '# (Linux, service existant) rendre le réglage permanent :',
        'sudo systemctl edit ollama',
        '#   [Service]',
        '#   Environment="OLLAMA_HOST=0.0.0.0:11434"',
        'sudo systemctl restart ollama',
        '',
        '# Vérifie depuis l’autre PC :',
        'curl http://IP_DU_GROS_PC:11434/api/tags',
      ],
      note: 'Ollama n’a pas d’authentification : ne l’expose jamais sur Internet. Le pare-feu doit limiter au LAN.',
    },
    {
      title: '2 · La console (cette application) — où la faire tourner ?',
      steps: [
        '# Option A (recommandée) : sur le MÊME PC que les modèles',
        'cd app && npm ci && npm run build',
        'HOST=0.0.0.0 node server.mjs',
        '',
        '# puis, depuis l’autre PC :',
        'http://IP_DU_GROS_PC:8787',
        '',
        '# Option B : la console sur l’autre PC, Ollama sur le gros PC',
        'cd app && npm ci && npm run build',
        'OLLAMA_URL=http://IP_DU_GROS_PC:11434 HOST=0.0.0.0 node server.mjs',
      ],
      note: 'Dans les deux cas, la console est le seul point d’entrée : comptes, quotas, audit et masquage passent par elle.',
    },
    {
      title: '3 · HTTPS pour un accès réseau propre',
      steps: [
        'cd app',
        'node scripts/gen-cert.mjs 192.168.1.50',
        '',
        '# ajoute dans .env.local :',
        'TLS_CERT=/chemin/app/tls/cert.pem',
        'TLS_KEY=/chemin/app/tls/key.pem',
        '',
        '# relance',
        'npm start',
      ],
      note: 'Certificat auto-signé : le navigateur avertit une fois. Sur un LAN de confiance, c’est acceptable ; sinon installe le .pem comme autorité.',
    },
    {
      title: '4 · Démarrage automatique au boot',
      steps: [
        '# Linux (systemd) — crée et active le service',
        'sudo node scripts/install-service.mjs',
        '',
        'systemctl status local-ai',
        'journalctl -u local-ai -f',
        '',
        '# macOS : launchd (voir SERVEUR.md)',
        '# Windows : nssm ou le Planificateur de tâches',
      ],
      note: 'Place l’application dans /opt/local-ai pour que le durcissement systemd (ProtectHome) ne bloque pas la lecture.',
    },
    {
      title: '5 · Garder l’accès privé',
      steps: [
        '# Pare-feu : n’ouvrir que le LAN',
        info?.firewall.linux || 'sudo ufw allow from 192.168.0.0/16 to any port 8787 proto tcp',
        '',
        '# macOS',
        info?.firewall.macos || '# Réglages → Réseau → Pare-feu → Autoriser node',
        '',
        '# Windows (PowerShell admin)',
        info?.firewall.windows || 'New-NetFirewallRule -DisplayName "Local AI" -Direction Inbound -LocalPort 8787 -Protocol TCP -Action Allow -Profile Private',
        '',
        '# Hors du domicile : Tailscale (le plus simple)',
        'sudo tailscale up',
        '# puis https://nom-de-la-machine.<tailnet>.ts.net — sans ouvrir de port',
      ],
      note: 'LAN_ONLY=1 (par défaut) restreint déjà CORS et les cookies au réseau privé. Ne le désactive qu’en connaissance de cause.',
    },
  ];

  return (
    <div className="stack">
      <div className="card">
        <h2>Ce que cette instance écoute</h2>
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
                <span style={{ fontSize: 13.5 }}>{info.lanOnly ? 'CORS limité au réseau privé' : 'CORS ouvert (LAN_ONLY=0)'}</span>
              </div>
              <div className="hint">Moteur : <code>{info.ollamaUrl}</code></div>
              <div className="hint">Node {info.node} · {info.platform}</div>
            </div>
            <div>
              <div className="hint" style={{ marginBottom: 6 }}>Adresses d’accès depuis un autre PC</div>
              <div className="stack" style={{ gap: 6 }}>
                {info.urls.length === 0 && <span className="hint">Aucune interface réseau détectée (machine isolée).</span>}
                {info.urls.map((u) => (
                  <div key={u} className="row" style={{ gap: 8 }}>
                    <code className="tag mono" style={{ padding: '4px 8px' }}>{u}</code>
                    <Copy text={u} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <p className="hint"><span className="spinner" /> Lecture de la configuration réseau…</p>
        )}
      </div>

      <div className="card">
        <h2>Tester la connexion au moteur</h2>
        <p className="hint" style={{ marginTop: 0 }}>
          Vérifie qu’un Ollama accessible sur le réseau répond, avant de changer la configuration.
          Le test se fait depuis la passerelle, donc exactement dans les conditions d’usage.
        </p>
        <div className="row" style={{ alignItems: 'stretch', marginBottom: 12 }}>
          <input
            type="text"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="http://192.168.1.50:11434"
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
                <li>Ollama écoute-t-il bien sur <code>0.0.0.0</code> et pas seulement <code>127.0.0.1</code> ?</li>
                <li>Le pare-feu du gros PC autorise-t-il le port 11434 depuis ton LAN ?</li>
                <li>Les deux PC sont-ils sur le même réseau / le même tailnet ?</li>
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="card">
        <h2>Recette de déploiement, du plus simple au plus solide</h2>
        <div className="stack">
          {blocks.map((b) => (
            <div key={b.title} className="card" style={{ background: '#121419' }}>
              <div className="row" style={{ marginBottom: 8 }}>
                <b style={{ fontSize: 13.5 }}>{b.title}</b>
                <div style={{ flex: 1 }} />
                <Copy text={b.steps.join('\n')} />
              </div>
              <pre className="mono" style={{ margin: 0, fontSize: 11.5, lineHeight: 1.6, color: '#b9bfca', overflowX: 'auto' }}>
                {b.steps.join('\n')}
              </pre>
              {b.note && <p className="hint" style={{ margin: '8px 0 0' }}>{b.note}</p>}
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Rappel des risques</h2>
        <div className="grid two">
          <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            <li><b>Ollama sans mot de passe</b> : quiconque atteint le port 11434 utilise ton GPU librement.</li>
            <li><b>Pas de HTTPS</b> : les mots de passe circulent en clair sur le Wi-Fi.</li>
            <li><b>Port ouvert sur Internet</b> : scan automatique en quelques heures. Utilise Tailscale.</li>
          </ul>
          <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            <li><b>Compte partagé</b> : l’audit ne dit plus qui a fait quoi.</li>
            <li><b>Quotas absents</b> : une boucle de script peut saturer la machine.</li>
            <li><b>Sauvegardes</b> : copie <code>data/lia.db</code> à froid, sinon tu perds l’historique.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
