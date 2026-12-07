import { useCallback, useEffect, useState } from 'react';
import { auth, fmtDate, users, type ManagedUser, type Quota, type SessionRow } from '../lib/api';

const bar = (used: number, max: number) => {
  const pct = max ? Math.min(100, (used / max) * 100) : 0;
  const color = pct > 90 ? '#f36f6f' : pct > 70 ? '#f0a04b' : '#6ee7b7';
  return (
    <div style={{ background: '#23262e', borderRadius: 99, height: 6, width: '100%', overflow: 'hidden' }}>
      <div style={{ width: `${pct}%`, background: color, height: '100%', transition: 'width .3s' }} />
    </div>
  );
};

const QuotaCell = ({ q }: { q: Quota }) => (
  <div style={{ display: 'grid', gap: 5, minWidth: 150 }}>
    <div className="row" style={{ gap: 6, justifyContent: 'space-between' }}>
      <span className="hint" style={{ fontSize: 11 }}>appels {q.calls}/{q.maxCalls}</span>
      <span className="hint" style={{ fontSize: 11 }}>{Math.round(q.chars / 1000)}k/{Math.round(q.maxChars / 1000)}k car.</span>
    </div>
    {bar(q.calls, q.maxCalls)}
    {bar(q.chars, q.maxChars)}
    {q.exceeded && <span className="tag" style={{ color: '#ffb4b4', borderColor: '#4a2626' }}>quota atteint</span>}
  </div>
);

export default function Users() {
  const [rows, setRows] = useState<ManagedUser[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState({ username: '', password: '', role: 'user' as 'admin' | 'user' });
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<string | null>(null);
  const [editData, setEditData] = useState({ password: '', maxCalls: 300, maxChars: 600000, role: 'user' as 'admin' | 'user' });

  const load = useCallback(async () => {
    try {
      const r = await users.list();
      setRows(r.users);
      setSessions(r.sessions);
      setMe(r.me);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const create = async () => {
    setErr(''); setMsg('');
    try {
      await users.create(form.username, form.password, form.role);
      setMsg(`Compte « ${form.username} » créé.`);
      setForm({ username: '', password: '', role: 'user' });
      setOpen(false);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const saveEdit = async (u: ManagedUser) => {
    setErr(''); setMsg('');
    try {
      const patch: Record<string, unknown> = {
        maxCalls: Number(editData.maxCalls),
        maxChars: Number(editData.maxChars),
        role: editData.role,
      };
      if (editData.password) patch.password = editData.password;
      await users.update(u.id, patch);
      setMsg(`Compte « ${u.username} » mis à jour.`);
      setEdit(null);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="stack">
      <div className="grid two">
        <div className="card">
          <h2>Comptes ({rows.length})</h2>
          <p className="hint" style={{ marginTop: 0 }}>
            Chaque personne a son compte : les conversations restent liées à la session, les quotas
            limitent la consommation, et chaque appel est tracé avec son auteur.
          </p>
          <button className="btn primary" onClick={() => setOpen((v) => !v)}>
            {open ? 'Annuler' : '+ Créer un compte'}
          </button>
          {open && (
            <div className="card" style={{ marginTop: 12, background: '#121419', display: 'grid', gap: 10 }}>
              <div className="grid two">
                <label className="field">
                  <span>Identifiant</span>
                  <input
                    type="text"
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    placeholder="sarah"
                  />
                </label>
                <label className="field">
                  <span>Rôle</span>
                  <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'admin' | 'user' })}>
                    <option value="user">utilisateur (chat + bibliothèque)</option>
                    <option value="admin">administrateur (tout)</option>
                  </select>
                </label>
              </div>
              <label className="field">
                <span>Mot de passe provisoire</span>
                <input
                  type="text"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="8 caractères minimum — à changer à la première connexion"
                />
              </label>
              <div className="row">
                <button className="btn primary" onClick={() => void create()}>Créer</button>
                <span className="hint">Communication le mot de passe de vive voix, pas par chat.</span>
              </div>
            </div>
          )}
        </div>

        <div className="card">
          <h2>Bonnes pratiques</h2>
          <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            <li>Un compte par personne — jamais de compte partagé : l’audit perdrait tout sens.</li>
            <li>Rôle <b>utilisateur</b> : chat, profils, bibliothèque. Pas d’accès aux comptes ni aux réglages réseau.</li>
            <li>Quotas par défaut : 300 appels et 600 000 caractères par jour. Ajuste selon la machine.</li>
            <li>Supprimer un compte révoque immédiatement ses sessions et son historique d’accès.</li>
            <li>Les mots de passe sont hachés en <b>scrypt</b> (N=16384) : illisibles même dans la base.</li>
          </ul>
        </div>
      </div>

      {err && <div className="err">⚠ {err}</div>}
      {msg && <div className="hint" style={{ color: '#6ee7b7' }}>✔ {msg}</div>}

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Utilisateurs et consommation (24 h)</h2>
          <button className="btn" onClick={() => void load()}>Rafraîchir</button>
        </div>
        <table>
          <thead>
            <tr><th>Compte</th><th>Rôle</th><th>Quota du jour</th><th>Sessions</th><th>Dernière activité</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td>
                  <b>{u.username}</b>
                  {u.id === me && <span className="tag" style={{ marginLeft: 6 }}>toi</span>}
                </td>
                <td>
                  <span className="tag" style={u.role === 'admin' ? { color: '#f0a04b', borderColor: '#4a3a1e' } : {}}>
                    {u.role}
                  </span>
                </td>
                <td><QuotaCell q={u.quota} /></td>
                <td>{u.sessions}</td>
                <td className="hint">{fmtDate(u.last_seen)}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button
                    className="btn ghost"
                    onClick={() => {
                      setEdit(edit === u.id ? null : u.id);
                      setEditData({
                        password: '',
                        maxCalls: u.quota.maxCalls,
                        maxChars: u.quota.maxChars,
                        role: u.role,
                      });
                    }}
                  >
                    Modifier
                  </button>
                  <button
                    className="icon"
                    title="Supprimer"
                    disabled={u.id === me}
                    style={{ opacity: u.id === me ? 0.3 : 1 }}
                    onClick={async () => {
                      if (!confirm(`Supprimer le compte « ${u.username} » ? Ses sessions seront révoquées.`)) return;
                      try {
                        await users.remove(u.id);
                        await load();
                      } catch (e) {
                        setErr((e as Error).message);
                      }
                    }}
                  >
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {edit && (
          <div className="card" style={{ marginTop: 12, background: '#121419', display: 'grid', gap: 10 }}>
            <b style={{ fontSize: 13 }}>Modifier « {rows.find((r) => r.id === edit)?.username} »</b>
            <div className="grid two">
              <label className="field">
                <span>Nouveau mot de passe (optionnel)</span>
                <input
                  type="text"
                  value={editData.password}
                  onChange={(e) => setEditData({ ...editData, password: e.target.value })}
                  placeholder="laisser vide pour ne pas changer"
                />
              </label>
              <label className="field">
                <span>Rôle</span>
                <select
                  value={editData.role}
                  onChange={(e) => setEditData({ ...editData, role: e.target.value as 'admin' | 'user' })}
                >
                  <option value="user">utilisateur</option>
                  <option value="admin">administrateur</option>
                </select>
              </label>
              <label className="field">
                <span>Appels max / jour</span>
                <input
                  type="number" min={1} max={100000}
                  value={editData.maxCalls}
                  onChange={(e) => setEditData({ ...editData, maxCalls: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                <span>Caractères max / jour</span>
                <input
                  type="number" min={1000} max={100000000} step={10000}
                  value={editData.maxChars}
                  onChange={(e) => setEditData({ ...editData, maxChars: Number(e.target.value) })}
                />
              </label>
            </div>
            <div className="row">
              <button
                className="btn primary"
                onClick={() => {
                  const u = rows.find((r) => r.id === edit);
                  if (u) void saveEdit(u);
                }}
              >
                Enregistrer
              </button>
              <button className="btn ghost" onClick={() => setEdit(null)}>Annuler</button>
              {editData.password && <span className="hint">Changer le mot de passe révoque ses sessions actives.</span>}
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Sessions ouvertes ({sessions.length})</h2>
        <p className="hint" style={{ marginTop: 0 }}>
          Chaque session correspond à un navigateur connecté. Fermer une session déconnecte cet appareil
          immédiatement — utile si un PC a été perdu ou prêté.
        </p>
        {sessions.length === 0 ? (
          <p className="hint">Aucune session active.</p>
        ) : (
          <table>
            <thead><tr><th>Compte</th><th>Adresse</th><th>Navigateur</th><th>Ouverte</th><th>Expire</th><th /></tr></thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td><b>{s.username}</b></td>
                  <td className="mono hint">{s.ip?.replace('::ffff:', '') ?? '—'}</td>
                  <td className="hint" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {s.user_agent?.slice(0, 70) ?? '—'}
                  </td>
                  <td className="hint">{fmtDate(s.created_at)}</td>
                  <td className="hint">{fmtDate(s.expires_at)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      className="icon"
                      title="Révoquer"
                      onClick={async () => {
                        await users.killSession(s.id);
                        await load();
                      }}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h2>Changer mon mot de passe</h2>
        <PasswordForm />
      </div>
    </div>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  return (
    <div className="grid two" style={{ maxWidth: 620 }}>
      <label className="field">
        <span>Mot de passe actuel</span>
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} />
      </label>
      <label className="field">
        <span>Nouveau mot de passe</span>
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} />
      </label>
      <div className="row" style={{ gridColumn: '1 / -1' }}>
        <button
          className="btn"
          onClick={async () => {
            setErr(''); setMsg('');
            try {
              await auth.changePassword(current, next);
              setMsg('Mot de passe changé. Les autres sessions ont été fermées.');
              setCurrent(''); setNext('');
            } catch (e) {
              setErr((e as Error).message);
            }
          }}
        >
          Mettre à jour
        </button>
        {msg && <span className="hint" style={{ color: '#6ee7b7' }}>{msg}</span>}
        {err && <span className="err">{err}</span>}
      </div>
    </div>
  );
}
