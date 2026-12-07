import { useState } from 'react';
import { ApiError, auth, getToken, setToken } from '../lib/api';

type Props = {
  mode: 'login' | 'setup';
  /** true si la machine qui ouvre la page est celle qui héberge l'application */
  localMachine: boolean;
  onDone: () => void;
};

export default function Login({ mode, localMachine, onDone }: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [token, setTok] = useState(getToken());
  const [showToken, setShowToken] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const isSetup = mode === 'setup';

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Identifiant et mot de passe requis.');
      return;
    }
    if (isSetup && password !== confirm) {
      setError('Les deux mots de passe ne correspondent pas.');
      return;
    }
    if (isSetup && password.length < 8) {
      setError('8 caractères minimum pour le mot de passe.');
      return;
    }
    setBusy(true);
    try {
      if (isSetup) await auth.setup(username, password);
      else await auth.login(username, password);
      onDone();
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.message || 'Connexion impossible');
    } finally {
      setBusy(false);
    }
  };

  const tryToken = async () => {
    setToken(token.trim());
    setError('');
    try {
      await auth.state();
      onDone();
    } catch {
      setError('Jeton refusé. Récupère-le sur la machine serveur : cd app && npm run token');
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="brand" style={{ padding: '0 0 18px' }}>
          <div className="brand-mark" style={{ width: 38, height: 38, fontSize: 18, borderRadius: 11 }}>◈</div>
          <div>
            <b style={{ fontSize: 16 }}>Local AI</b>
            <span style={{ fontSize: 12 }}>console de contrôle · réseau local</span>
          </div>
        </div>

        <h2 style={{ fontSize: 17, margin: '0 0 6px', color: 'var(--text)' }}>
          {isSetup ? 'Première configuration' : 'Connexion'}
        </h2>
        <p className="hint" style={{ marginTop: 0, marginBottom: 16 }}>
          {isSetup
            ? 'Crée le compte administrateur. Il ne quittera jamais cette machine : mots de passe hachés en scrypt, sessions en cookie HttpOnly.'
            : 'Ton compte est stocké sur la machine serveur. Rien n’est envoyé à un service externe.'}
        </p>

        {isSetup && !localMachine && (
          <div className="warnbox" style={{ marginBottom: 14 }}>
            Pour des raisons de sécurité, le premier compte doit être créé <b>depuis la machine serveur</b>
            {' '}(ouvre l’interface en local) — ou utilise le jeton API ci-dessous.
          </div>
        )}

        <form className="stack" onSubmit={submit}>
          <label className="field">
            <span>Identifiant</span>
            <input
              type="text"
              value={username}
              autoComplete="username"
              autoFocus
              onChange={(e) => setUsername(e.target.value)}
              placeholder="firas"
            />
          </label>
          <label className="field">
            <span>Mot de passe</span>
            <input
              type="password"
              value={password}
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="8 caractères minimum"
            />
          </label>
          {isSetup && (
            <label className="field">
              <span>Confirmer le mot de passe</span>
              <input
                type="password"
                value={confirm}
                autoComplete="new-password"
                onChange={(e) => setConfirm(e.target.value)}
              />
            </label>
          )}
          {error && <div className="err">⚠ {error}</div>}
          <button className="btn primary" type="submit" disabled={busy} style={{ padding: '10px 14px' }}>
            {busy ? <span className="spinner" /> : isSetup ? 'Créer le compte et entrer' : 'Se connecter'}
          </button>
        </form>

        <div style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
          <button className="btn ghost" style={{ fontSize: 12 }} onClick={() => setShowToken((v) => !v)}>
            {showToken ? '− Masquer' : '+ Accès par jeton API (scripts)'}
          </button>
          {showToken && (
            <div className="stack" style={{ marginTop: 10 }}>
              <p className="hint" style={{ margin: 0 }}>
                Le jeton technique donne un accès complet sans compte. Garde-le pour <code>curl</code>, cron ou
                une intégration. <b>Ne le mets pas dans un navigateur partagé.</b>
              </p>
              <input type="password" value={token} onChange={(e) => setTok(e.target.value)} placeholder="jeton" />
              <button className="btn" onClick={() => void tryToken()}>Utiliser ce jeton</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
