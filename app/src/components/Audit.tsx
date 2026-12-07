import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate, type AuditEntry } from '../lib/api';

type Totals = { n: number; p: number; c: number; ms: number };

export default function Audit() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [totals, setTotals] = useState<Totals>({ n: 0, p: 0, c: 0, ms: 0 });
  const [live, setLive] = useState(true);

  const load = useCallback(async () => {
    const r = await api.get<{ entries: AuditEntry[]; totals: Totals }>('/api/audit?limit=300');
    setEntries(r.entries);
    setTotals(r.totals);
  }, []);

  useEffect(() => {
    void load();
    if (!live) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [load, live]);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), totals, entries }, null, 2)], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="stack">
      <div className="grid two">
        <div className="card">
          <h2>Traçabilité locale</h2>
          <p className="hint" style={{ marginTop: 0 }}>
            Chaque appel est journalisé <b>uniquement dans ta base</b> : route, modèle, volume du prompt, volume de la réponse,
            durée, adresse source. Le contenu du prompt n’est jamais stocké ici — seulement sa taille —
            pour que la journalisation ne devienne pas une fuite.
          </p>
          <div className="row">
            <span className="pill">{totals.n} appels</span>
            <span className="pill">{totals.p.toLocaleString('fr-FR')} car. envoyés</span>
            <span className="pill">{totals.c.toLocaleString('fr-FR')} car. reçus</span>
            <span className="pill">{(totals.ms / 1000).toFixed(0)} s cumulées</span>
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <label className="switch">
              <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
              <i />
              Rafraîchissement auto
            </label>
            <div style={{ flex: 1 }} />
            <button className="btn" onClick={() => void load()}>Rafraîchir</button>
            <button className="btn" onClick={exportJson}>Exporter JSON</button>
            <button
              className="btn danger"
              onClick={async () => {
                if (!confirm('Effacer tout le journal d’audit ?')) return;
                await api.post('/api/wipe', { confirm: 'EFFACER', what: ['audit'] });
                await load();
              }}
            >
              Effacer
            </button>
          </div>
        </div>

        <div className="card">
          <h2>À quoi ça sert vraiment</h2>
          <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            <li><b>Preuve d’usage</b> : qui a interrogé quel modèle, quand, avec quel volume.</li>
            <li><b>Quotas</b> : repère les gros consommateurs avant de fixer des limites.</li>
            <li><b>Performance</b> : compare les durées entre modèles pour choisir le bon.</li>
            <li><b>Incident</b> : les appels refusés (jeton invalide) apparaissent en rouge.</li>
            <li><b>Conformité</b> : un journal qui prouve que tu peux répondre à « où sont mes données ? ».</li>
          </ul>
        </div>
      </div>

      <div className="card">
        <h2>Derniers événements</h2>
        {entries.length === 0 ? (
          <p className="hint">Aucun événement. Pose une question dans la console : il apparaîtra ici.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Horodatage</th><th>Compte</th><th>Route</th><th>Modèle</th><th>Prompt</th><th>Réponse</th><th>Durée</th><th>Source</th><th>État</th></tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="hint" style={{ whiteSpace: 'nowrap' }}>{fmtDate(e.at)}</td>
                  <td>{e.username ? <b style={{ fontWeight: 500 }}>{e.username}</b> : <span className="hint">—</span>}</td>
                  <td className="mono">{e.route}</td>
                  <td>{e.model ?? '—'}</td>
                  <td className="hint">{e.prompt_chars.toLocaleString('fr-FR')}</td>
                  <td className="hint">{e.completion_chars.toLocaleString('fr-FR')}</td>
                  <td className="hint">{e.ms ? `${(e.ms / 1000).toFixed(1)} s` : '—'}</td>
                  <td className="mono hint">{e.ip ?? '—'}</td>
                  <td>
                    <span className="tag" style={e.ok ? { color: '#6ee7b7', borderColor: '#2c4a3d' } : { color: '#ffb4b4', borderColor: '#4a2626' }}>
                      {e.ok ? 'ok' : e.note ?? 'refusé'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
