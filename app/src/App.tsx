import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtBytes, getToken, setToken, type Health, type Model } from './lib/api';
import Chat from './components/Chat';
import Models from './components/Models';
import Library from './components/Library';
import Audit from './components/Audit';
import Security from './components/Security';
import Architecture from './components/Architecture';

type Tab = 'chat' | 'models' | 'library' | 'audit' | 'security' | 'architecture';

const TABS: { id: Tab; label: string; ico: string }[] = [
  { id: 'chat', label: 'Console', ico: '◈' },
  { id: 'models', label: 'Modèles', ico: '▤' },
  { id: 'library', label: 'Bibliothèque', ico: '❏' },
  { id: 'audit', label: 'Journal d’audit', ico: '◎' },
  { id: 'security', label: 'Sécurité & données', ico: '⛨' },
  { id: 'architecture', label: 'Architecture', ico: '⌗' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('chat');
  const [health, setHealth] = useState<Health | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [model, setModel] = useState<string>(() => localStorage.getItem('lia.model') ?? '');
  const [needToken, setNeedToken] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');
  const [tokenError, setTokenError] = useState('');
  const [booted, setBooted] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const h = await api.get<Health>('/api/health');
      setHealth(h);
      const m = await api.get<{ models: Model[]; reachable: boolean }>('/api/models');
      setModels(m.models);
      setNeedToken(false);
      setBooted(true);
      setModel((cur) => {
        const saved = localStorage.getItem('lia.model');
        const exists = (n?: string) => !!n && m.models.some((x) => x.name === n);
        if (exists(cur)) return cur;
        if (exists(saved ?? '')) return saved!;
        const pinned = m.models.find((x) => x.pinned)?.name;
        return pinned ?? m.models[0]?.name ?? '';
      });
    } catch (e) {
      const err = e as { status?: number };
      if (err.status === 401) {
        setNeedToken(true);
        setBooted(true);
      } else {
        setHealth(null);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 8000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    if (model) localStorage.setItem('lia.model', model);
  }, [model]);

  const activeModel = useMemo(() => models.find((m) => m.name === model), [models, model]);
  const online = health?.ollama.reachable;

  const saveToken = async () => {
    setToken(tokenDraft);
    setTokenError('');
    try {
      await api.get('/api/health');
      await refresh();
      if (!getToken()) setTokenError('Jeton vide');
    } catch (e) {
      const err = e as { status?: number; message?: string };
      if (err.status === 401) setTokenError('Jeton refusé. Vérifie le terminal : « npm run token ».');
      else setTokenError(err.message ?? 'Erreur inconnue');
    }
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">◈</div>
          <div>
            <b>Local AI</b>
            <span>contrôle 100 % local</span>
          </div>
        </div>

        {TABS.map((t) => (
          <button key={t.id} className={`nav-item ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            <span className="ico">{t.ico}</span>
            {t.label}
          </button>
        ))}

        <div className="sidebar-foot">
          <div className="pill">
            <span className={`dot ${online ? 'ok' : 'bad'}`} />
            Ollama {online ? `v${health?.ollama.version ?? '?'}` : 'hors ligne'}
          </div>
          <div className="pill">
            <span className={`dot ${health?.gateway.auth ? 'ok' : 'warn'}`} />
            Jeton {health?.gateway.auth ? 'actif' : 'désactivé'}
          </div>
          <div className="pill">
            <span className={`dot ${health?.gateway.audit ? 'ok' : 'warn'}`} />
            Audit {health?.gateway.audit ? 'actif' : 'off'}
          </div>
          <div style={{ opacity: 0.7 }}>Passerelle :{health?.gateway.port ?? '—'}</div>
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <h1>{TABS.find((t) => t.id === tab)?.label}</h1>
          <div className="spacer" />
          {activeModel && (
            <span className="pill" title={activeModel.name}>
              <span className="dot ok" /> {activeModel.label ?? activeModel.name}
              {activeModel.params ? ` · ${activeModel.params}` : ''}
            </span>
          )}
          <span className="pill">🔒 hors ligne</span>
        </div>

        <div className={`content ${tab === 'chat' ? 'nopad' : ''}`}>
          {!booted && <div className="empty"><div><span className="spinner" /> Connexion à la passerelle locale…</div></div>}

          {booted && needToken && (
            <div className="empty">
              <div style={{ maxWidth: 460, width: '100%' }}>
                <h3>Jeton d’accès requis</h3>
                <p className="hint">
                  Cette passerelle est protégée. Le jeton est généré localement au premier démarrage : récupère-le avec
                  <code> npm run token</code> dans le dossier <code>app</code>.
                </p>
                <div className="stack" style={{ marginTop: 14, textAlign: 'left' }}>
                  <input
                    type="password"
                    placeholder="Colle le jeton ici"
                    value={tokenDraft}
                    onChange={(e) => setTokenDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void saveToken()}
                    autoFocus
                  />
                  {tokenError && <div className="err">{tokenError}</div>}
                  <button className="btn primary" onClick={() => void saveToken()}>Déverrouiller</button>
                </div>
              </div>
            </div>
          )}

          {booted && !needToken && (
            <>
              {tab === 'chat' && (
                <Chat models={models} model={model} onModel={setModel} reachable={!!online} />
              )}
              {tab === 'models' && (
                <Models models={models} onChanged={refresh} current={model} onUse={setModel} />
              )}
              {tab === 'library' && <Library />}
              {tab === 'audit' && <Audit />}
              {tab === 'security' && <Security health={health} onWipe={refresh} />}
              {tab === 'architecture' && <Architecture dbSize={health ? fmtBytes(health.storage.sizeBytes) : '—'} />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
