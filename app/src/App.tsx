import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, auth, fmtBytes, type AuthState, type Health, type Model, type Quota } from './lib/api';
import Chat from './components/Chat';
import Models from './components/Models';
import Library from './components/Library';
import Audit from './components/Audit';
import Security from './components/Security';
import Architecture from './components/Architecture';
import Login from './components/Login';
import Users from './components/Users';
import Network from './components/Network';

type Tab = 'chat' | 'models' | 'library' | 'audit' | 'security' | 'users' | 'network' | 'architecture';

const TABS: { id: Tab; label: string; ico: string; admin?: boolean }[] = [
  { id: 'chat', label: 'Console', ico: '◈' },
  { id: 'models', label: 'Modèles', ico: '▤' },
  { id: 'library', label: 'Bibliothèque', ico: '❏' },
  { id: 'audit', label: 'Journal d’audit', ico: '◎', admin: true },
  { id: 'users', label: 'Utilisateurs', ico: '⚇', admin: true },
  { id: 'security', label: 'Sécurité & données', ico: '⛨', admin: true },
  { id: 'network', label: 'Réseau & déploiement', ico: '⇄', admin: true },
  { id: 'architecture', label: 'Architecture', ico: '⌗' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('chat');
  const [health, setHealth] = useState<Health | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [model, setModel] = useState<string>(() => localStorage.getItem('lia.model') ?? '');
  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [quota, setQuota] = useState<Quota | null>(null);
  const [booted, setBooted] = useState(false);

  const isAdmin = authState?.user?.role === 'admin' || authState?.mode === 'token' || authState?.mode === 'local';

  const refresh = useCallback(async () => {
    try {
      const h = await api.get<Health>('/api/health');
      setHealth(h);
      const st = await auth.state();
      setAuthState(st);
      if (st.user) {
        try {
          const me = await auth.me();
          setQuota(me.quota);
        } catch { /* la session a pu expirer entre-temps */ }
      } else {
        setQuota(null);
      }
      const m = await api.get<{ models: Model[]; reachable: boolean }>('/api/models');
      setModels(m.models);
      setModel((cur) => {
        const saved = localStorage.getItem('lia.model');
        const exists = (n?: string) => !!n && m.models.some((x) => x.name === n);
        if (exists(cur)) return cur;
        if (exists(saved ?? '')) return saved!;
        return m.models.find((x) => x.pinned)?.name ?? m.models[0]?.name ?? '';
      });
    } catch (e) {
      const err = e as { status?: number; needsSetup?: boolean };
      if (err.status === 401) {
        try {
          setAuthState(await auth.state());
        } catch {
          setAuthState({ needsSetup: false, setupLocalOnly: false, clients: true, user: null, mode: 'local', tokenMode: false });
        }
      }
    } finally {
      setBooted(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    if (model) localStorage.setItem('lia.model', model);
  }, [model]);

  const activeModel = useMemo(() => models.find((m) => m.name === model), [models, model]);
  const online = health?.ollama.reachable;
  const needsAuth = authState && !authState.user && authState.mode !== 'token' && authState.mode !== 'local';

  const logout = async () => {
    await auth.logout().catch(() => {});
    setAuthState(null);
    await refresh();
  };

  if (!booted) {
    return (
      <div className="empty" style={{ height: '100vh' }}>
        <div><span className="spinner" /> Connexion à la passerelle…</div>
      </div>
    );
  }

  if (needsAuth) {
    return (
      <Login
        mode={authState?.needsSetup ? 'setup' : 'login'}
        localMachine={authState?.clients !== false}
        onDone={() => void refresh()}
      />
    );
  }

  const tabs = TABS.filter((t) => !t.admin || isAdmin);
  const activeTab = tabs.some((t) => t.id === tab) ? tab : 'chat';

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">◈</div>
          <div>
            <b>Local AI</b>
            <span>{health?.gateway.https ? 'HTTPS' : 'réseau local'} · contrôle</span>
          </div>
        </div>

        {tabs.map((t) => (
          <button key={t.id} className={`nav-item ${activeTab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            <span className="ico">{t.ico}</span>
            {t.label}
          </button>
        ))}

        <div className="sidebar-foot">
          <div className="pill">
            <span className={`dot ${online ? 'ok' : 'bad'}`} />
            Ollama {online ? `v${health?.ollama.version ?? '?'}` : 'hors ligne'}
          </div>
          {quota && (
            <div className="pill" title="Quota du jour">
              <span className={`dot ${quota.exceeded ? 'bad' : quota.callsLeft < 30 ? 'warn' : 'ok'}`} />
              {quota.calls}/{quota.maxCalls} appels
            </div>
          )}
          {authState?.user ? (
            <div className="stack" style={{ gap: 6 }}>
              <div className="hint" style={{ padding: '2px 2px 0' }}>
                <b style={{ color: 'var(--text)' }}>{authState.user.username}</b>
                {' · '}{authState.user.role}
              </div>
              <button className="btn ghost" style={{ fontSize: 11, textAlign: 'left' }} onClick={() => void logout()}>
                Se déconnecter
              </button>
            </div>
          ) : (
            <div className="hint" style={{ opacity: 0.7 }}>
              {authState?.mode === 'token' ? 'accès par jeton API' : 'accès local'}
            </div>
          )}
          <div style={{ opacity: 0.6 }}>Passerelle :{health?.gateway.port ?? '—'}</div>
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <h1>{tabs.find((t) => t.id === activeTab)?.label}</h1>
          <div className="spacer" />
          {activeModel && (
            <span className="pill" title={activeModel.name}>
              <span className="dot ok" /> {activeModel.label ?? activeModel.name}
              {activeModel.params ? ` · ${activeModel.params}` : ''}
            </span>
          )}
          <span className="pill" title={health?.gateway.https ? 'HTTPS actif' : 'HTTP sur réseau privé'}>
            🔒 {health?.gateway.https ? 'chiffré' : 'LAN'}
          </span>
        </div>

        <div className={`content ${activeTab === 'chat' ? 'nopad' : ''}`}>
          {activeTab === 'chat' && <Chat models={models} model={model} onModel={setModel} reachable={!!online} />}
          {activeTab === 'models' && <Models models={models} onChanged={refresh} current={model} onUse={setModel} />}
          {activeTab === 'library' && <Library />}
          {activeTab === 'audit' && <Audit />}
          {activeTab === 'users' && <Users />}
          {activeTab === 'security' && <Security health={health} onWipe={refresh} />}
          {activeTab === 'network' && <Network />}
          {activeTab === 'architecture' && <Architecture dbSize={health ? fmtBytes(health.storage.sizeBytes) : '—'} />}
        </div>
      </div>
    </div>
  );
}
