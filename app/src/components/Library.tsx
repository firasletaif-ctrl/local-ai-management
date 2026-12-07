import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtBytes, fmtDate, type Doc } from '../lib/api';

type Hit = { doc: string; docId: string; ord: number; score: number; text: string };

export default function Library() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await api.get<{ documents: Doc[] }>('/api/library');
    setDocs(r.documents);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    setErr('');
    if (!content.trim()) {
      setErr('Le document est vide.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/api/library', { name: name || 'document.txt', content });
      setName('');
      setContent('');
      if (fileRef.current) fileRef.current.value = '';
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setName(f.name);
    if (/\.(txt|md|markdown|csv|json|log|ya?ml|ts|tsx|js|py|html|css)$/i.test(f.name) || f.type.startsWith('text/')) {
      setContent(await f.text());
    } else if (f.name.toLowerCase().endsWith('.pdf')) {
      setErr('PDF : la passerelle ne décode pas encore le PDF en local. Convertis-le d’abord : pdftotext fichier.pdf fichier.txt (poppler-utils), puis importe le .txt.');
    } else {
      setErr('Format non pris en charge. Utilise du texte brut (.txt, .md, .csv, .json…).');
    }
  };

  const search = async () => {
    setErr('');
    if (!query.trim()) return;
    const r = await api.post<{ hits: Hit[] }>('/api/library/search', { query, k: 6 });
    setHits(r.hits);
  };

  return (
    <div className="stack">
      <div className="grid two">
        <div className="card">
          <h2>Importer un document</h2>
          <p className="hint" style={{ marginTop: 0 }}>
            Le texte est découpé en extraits et stocké dans ta base locale. Au moment de la question, les extraits
            pertinents sont ajoutés au prompt (RAG) : le modèle répond à partir de <b>tes</b> documents, sans rien envoyer dehors.
          </p>
          <div className="stack">
            <input
              type="file"
              ref={fileRef}
              accept=".txt,.md,.markdown,.csv,.json,.log,.yml,.yaml,.ts,.tsx,.js,.py,.html,.css,.pdf"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            <label className="field">
              <span>Nom</span>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="procedures-internes.md" />
            </label>
            <label className="field">
              <span>Contenu (ou colle-le directement)</span>
              <textarea
                value={content}
                onChange={(e) => { setContent(e.target.value); if (!name) setName('texte-colle.txt'); }}
                style={{ minHeight: 150 }}
                placeholder="Colle ici le texte de ton document…"
              />
            </label>
            {err && <div className="err">{err}</div>}
            <div className="row">
              <button className="btn primary" onClick={() => void add()} disabled={busy}>
                {busy ? <span className="spinner" /> : 'Indexer localement'}
              </button>
              <span className="hint">{content.length.toLocaleString('fr-FR')} caractères</span>
            </div>
          </div>
        </div>

        <div className="card">
          <h2>Tester la recherche (sans IA)</h2>
          <p className="hint" style={{ marginTop: 0 }}>
            Le moteur de récupération utilise une recherche lexicale BM25 simplifiée, calculée sur ta machine.
            Aucun appel réseau, aucune API d’embedding distante.
          </p>
          <div className="row" style={{ alignItems: 'stretch' }}>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void search()}
              placeholder="ex. délai de rétractation"
            />
            <button className="btn" onClick={() => void search()}>Chercher</button>
          </div>
          <div className="stack" style={{ marginTop: 12 }}>
            {hits === null && <p className="hint">Les résultats montrent exactement ce que le modèle recevra.</p>}
            {hits?.length === 0 && <p className="hint">Aucun extrait pertinent. Reformule ou indexe d’autres documents.</p>}
            {hits?.map((h, i) => (
              <div key={i} className="card" style={{ padding: 11, background: '#121419' }}>
                <div className="row" style={{ marginBottom: 6 }}>
                  <span className="tag">{h.doc} §{h.ord + 1}</span>
                  <span className="tag">score {h.score}</span>
                </div>
                <div className="hint" style={{ whiteSpace: 'pre-wrap', color: '#b9bfca' }}>{h.text}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>Bibliothèque locale ({docs.length})</h2>
          {docs.length > 0 && (
            <button
              className="btn ghost danger"
              onClick={async () => {
                if (!confirm('Supprimer tous les documents indexés ?')) return;
                for (const d of docs) await api.del(`/api/library/${d.id}`);
                await load();
              }}
            >
              Vider
            </button>
          )}
        </div>
        {docs.length === 0 ? (
          <p className="hint">Aucun document. Importe un fichier texte pour activer le contexte local dans la console.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Nom</th><th>Taille</th><th>Caractères</th><th>Extraits</th><th>Empreinte</th><th>Ajouté</th><th /></tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td>
                  <td>{fmtBytes(d.size)}</td>
                  <td>{d.chars.toLocaleString('fr-FR')}</td>
                  <td>{d.chunks}</td>
                  <td className="mono hint" title={d.sha256}>{d.sha256.slice(0, 10)}…</td>
                  <td className="hint">{fmtDate(d.created_at)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      className="icon"
                      title="Supprimer"
                      onClick={async () => {
                        await api.del(`/api/library/${d.id}`);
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
    </div>
  );
}
