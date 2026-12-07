import { useState } from 'react';
import { api, fmtBytes, fmtDate, type Model } from '../lib/api';

type Props = { models: Model[]; current: string; onUse: (m: string) => void; onChanged: () => void };

export default function Models({ models, current, onUse, onChanged }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [purpose, setPurpose] = useState('');

  const startEdit = (m: Model) => {
    setEditing(m.name);
    setLabel(m.label ?? '');
    setPurpose(m.purpose ?? '');
  };

  const save = async (name: string) => {
    await api.patch(`/api/models/${encodeURIComponent(name)}`, { label: label || null, purpose: purpose || null });
    setEditing(null);
    onChanged();
  };

  const pin = async (m: Model) => {
    await api.patch(`/api/models/${encodeURIComponent(m.name)}`, { pinned: m.pinned ? 0 : 1 });
    onChanged();
  };

  return (
    <div className="stack">
      <div className="card">
        <h2>Modèles détectés sur cette machine</h2>
        {models.length === 0 ? (
          <div className="stack">
            <p className="hint">
              Aucun modèle trouvé. Dans un terminal :
            </p>
            <pre className="card mono" style={{ fontSize: 12, padding: 12 }}>{`ollama pull llama3.2        # 2 Go  — usage général, rapide
ollama pull qwen2.5:7b       # 4,7 Go — bon en français et en code
ollama pull mistral:7b       # 4,1 Go — français natif
ollama pull nomic-embed-text # 274 Mo — embeddings (plus tard)`}</pre>
            <p className="hint">Puis clique sur « Rafraîchir ».</p>
            <div><button className="btn" onClick={onChanged}>Rafraîchir</button></div>
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Modèle</th><th>Rôle / étiquette</th><th>Famille</th><th>Param.</th><th>Quant.</th><th>Taille</th><th>Modifié</th><th />
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.name}>
                  <td>
                    <b>{m.name}</b> {m.pinned ? <span className="tag" title="épinglé">📌</span> : null}
                    {m.name === current && <span className="tag" style={{ marginLeft: 6, color: '#6ee7b7', borderColor: '#2c4a3d' }}>actif</span>}
                  </td>
                  <td>
                    {editing === m.name ? (
                      <div className="stack" style={{ gap: 6 }}>
                        <input type="text" value={label} placeholder="Étiquette (ex. Rédaction FR)" onChange={(e) => setLabel(e.target.value)} />
                        <input type="text" value={purpose} placeholder="À quoi il sert dans ton système" onChange={(e) => setPurpose(e.target.value)} />
                        <div className="row">
                          <button className="btn primary" onClick={() => void save(m.name)}>OK</button>
                          <button className="btn ghost" onClick={() => setEditing(null)}>Annuler</button>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <div>{m.label || <span className="hint">non défini</span>}</div>
                        {m.purpose && <div className="hint" style={{ fontSize: 11.5 }}>{m.purpose}</div>}
                      </div>
                    )}
                  </td>
                  <td>{m.family ?? '—'}</td>
                  <td>{m.params ?? '—'}</td>
                  <td>{m.quant ?? '—'}</td>
                  <td>{fmtBytes(m.size)}</td>
                  <td className="hint">{fmtDate(m.modified)}</td>
                  <td>
                    <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                      <button className="btn ghost" onClick={() => onUse(m.name)}>Utiliser</button>
                      <button className="icon" title="Épingler" onClick={() => void pin(m)}>{m.pinned ? '📌' : '📍'}</button>
                      <button className="icon" title="Éditer" onClick={() => startEdit(m)}>✎</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid two">
        <div className="card">
          <h2>Gérer depuis l’app (optionnel)</h2>
          <p className="hint">
            Ces commandes s’exécutent dans <b>ton</b> terminal : la passerelle ne lance volontairement aucune commande système
            (surface d’attaque inutile). Copie-colle ce dont tu as besoin.
          </p>
          <pre className="mono card" style={{ fontSize: 12, padding: 12, background: '#0f1115' }}>{`ollama list                     # ce qui est installé
ollama ps                       # ce qui tourne en mémoire
ollama pull <modele>            # télécharger
ollama rm <modele>              # supprimer définitivement
OLLAMA_HOST=127.0.0.1:11434 \\
  ollama serve                  # n'écoute QUE en local`}</pre>
        </div>
        <div className="card">
          <h2>Choix du modèle selon l’usage</h2>
          <table>
            <tbody>
              <tr><td><b>llama3.2:3b</b></td><td className="hint">rapide, 8 Go de RAM suffisent</td></tr>
              <tr><td><b>qwen2.5:7b</b></td><td className="hint">excellent rapport qualité/prix, bon en code</td></tr>
              <tr><td><b>mistral:7b</b></td><td className="hint">français natif, phrases naturelles</td></tr>
              <tr><td><b>qwen2.5-coder:7b</b></td><td className="hint">code, complétion, refactoring</td></tr>
              <tr><td><b>gemma2:9b</b></td><td className="hint">rédaction, résumé (16 Go conseillés)</td></tr>
              <tr><td><b>nomic-embed-text</b></td><td className="hint">embeddings pour la recherche documentaire</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
