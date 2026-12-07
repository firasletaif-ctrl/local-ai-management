import { useEffect, useState } from 'react';
import { api, getToken, setToken, clearToken, type Health } from '../lib/api';

type SettingsResp = {
  settings: Record<string, string>;
  tokenSet: boolean;
  security: { host: string; port: number; origins: string[]; audit: boolean; maskRules: number; ollamaUrl: string };
};

export default function Security({ health, onWipe }: { health: Health | null; onWipe: () => void }) {
  const [data, setData] = useState<SettingsResp | null>(null);
  const [token, setTok] = useState(getToken());
  const [saved, setSaved] = useState('');
  const [confirmText, setConfirmText] = useState('');

  const load = async () => setData(await api.get<SettingsResp>('/api/settings'));
  useEffect(() => { void load(); }, []);

  const saveToken = async () => {
    setToken(token);
    setSaved('Jeton enregistré dans ce navigateur.');
    await load();
  };

  const checks = [
    { ok: health?.localOnly === true, label: 'Passerelle en écoute locale uniquement (127.0.0.1)' },
    { ok: health?.gateway.auth === true, label: 'Jeton d’accès obligatoire sur /api/chat' },
    { ok: health?.gateway.audit === true, label: 'Journal d’audit activé' },
    { ok: !!(health?.gateway.maskRules), label: 'Règles de masquage (emails, clés…) configurées' },
    { ok: health?.ollama.reachable === true, label: 'Moteur Ollama joignable en local' },
    { ok: true, label: 'Aucune police, image ou script chargé depuis Internet' },
    { ok: true, label: 'Aucune télémétrie, aucun analytics, aucun cookie tiers' },
  ];

  return (
    <div className="stack">
      <div className="card">
        <h2>État de la confidentialité</h2>
        <div className="stack" style={{ gap: 8 }}>
          {checks.map((c, i) => (
            <div key={i} className="row" style={{ gap: 9 }}>
              <span className={`dot ${c.ok ? 'ok' : 'warn'}`} />
              <span style={{ fontSize: 13.5, color: c.ok ? '#d8dbe2' : '#f3cf9a' }}>{c.label}</span>
              {!c.ok && <span className="tag">à configurer</span>}
            </div>
          ))}
        </div>
        {health && (
          <div className="grid two" style={{ marginTop: 16 }}>
            <div>
              <div className="hint">Moteur</div>
              <div className="mono" style={{ fontSize: 12.5 }}>{health.ollama.url}</div>
            </div>
            <div>
              <div className="hint">Base locale</div>
              <div className="mono" style={{ fontSize: 12.5 }}>{health.storage.dbFile}</div>
            </div>
          </div>
        )}
      </div>

      <div className="grid two">
        <div className="card">
          <h2>Jeton d’accès (auth locale)</h2>
          <p className="hint" style={{ marginTop: 0 }}>
            Protège la passerelle même si un site web ouvert dans ton navigateur tentait de l’appeler.
            Récupère-le dans le terminal : <code>npm run token</code>.
          </p>
          <div className="stack">
            <input type="password" value={token} onChange={(e) => setTok(e.target.value)} placeholder="jeton" />
            <div className="row">
              <button className="btn primary" onClick={() => void saveToken()}>Enregistrer</button>
              <button className="btn ghost" onClick={() => { clearToken(); setTok(''); setSaved('Jeton effacé du navigateur.'); }}>
                Effacer du navigateur
              </button>
            </div>
            {saved && <div className="hint" style={{ color: '#6ee7b7' }}>{saved}</div>}
            {data && <div className="hint">Serveur : {data.tokenSet ? 'jeton exigé' : 'jeton désactivé (déconseillé)'}</div>}
          </div>
        </div>

        <div className="card">
          <h2>Origines autorisées (CORS)</h2>
          <p className="hint" style={{ marginTop: 0 }}>
            Seuls ces domaines peuvent appeler l’API depuis un navigateur. Par défaut : localhost uniquement.
            Si un jour tu sers l’app sur ton LAN, ajoute l’adresse exacte dans <code>ALLOWED_ORIGINS</code>.
          </p>
          <div className="stack">
            {data?.security.origins.map((o) => (
              <div key={o} className="mono tag" style={{ padding: '4px 8px' }}>{o}</div>
            ))}
            <div className="hint">Écoute : {data?.security.host}:{data?.security.port}</div>
            <div className="hint">Masquage : {data?.security.maskRules ?? 0} règle(s) regex avant envoi au modèle</div>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Où vivent tes données</h2>
        <table>
          <tbody>
            <tr><td><b>Conversations & messages</b></td><td className="hint">SQLite local <code>app/data/lia.db</code> — supprimables à tout moment</td></tr>
            <tr><td><b>Prompts système & profils</b></td><td className="hint">même base, aucune synchronisation</td></tr>
            <tr><td><b>Bibliothèque</b></td><td className="hint">texte + extraits stockés localement, empreinte SHA-256 pour dédoublonner</td></tr>
            <tr><td><b>Modèles</b></td><td className="hint">gérés par Ollama dans <code>~/.ollama/models</code></td></tr>
            <tr><td><b>Journal d’audit</b></td><td className="hint">métadonnées seulement, jamais le texte des prompts</td></tr>
          </tbody>
        </table>
      </div>

      <div className="card" style={{ borderColor: '#4a2626' }}>
        <h2 style={{ color: '#ffb4b4' }}>Zone de destruction</h2>
        <p className="hint" style={{ marginTop: 0 }}>
          Efface les données de cette base et compacte le fichier (VACUUM). Les modèles Ollama ne sont pas touchés.
        </p>
        <div className="row">
          <input
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder="Écris EFFACER pour confirmer"
            style={{ maxWidth: 260 }}
          />
          <button
            className="btn danger"
            disabled={confirmText !== 'EFFACER'}
            onClick={async () => {
              if (!confirm('Effacer conversations, bibliothèque et audit ?')) return;
              await api.post('/api/wipe', { confirm: 'EFFACER', what: ['conversations', 'library', 'audit'] });
              setConfirmText('');
              onWipe();
              await load();
            }}
          >
            Effacer toutes les données
          </button>
        </div>
        <div className="hint" style={{ marginTop: 10 }}>
          Pour repartir de zéro, tu peux aussi simplement supprimer le fichier <code>app/data/lia.db</code>.
        </div>
      </div>
    </div>
  );
}
