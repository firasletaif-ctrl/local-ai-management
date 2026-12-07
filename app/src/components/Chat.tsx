import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api, streamChat, fmtDate,
  type Citation, type Conversation, type Doc, type Model, type Profile,
} from '../lib/api';

type Msg = { role: 'user' | 'assistant'; content: string; citations?: Citation[]; stats?: string };

type Props = { models: Model[]; model: string; onModel: (m: string) => void; reachable: boolean };

export default function Chat({ models, model, onModel, reachable }: Props) {
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profileId, setProfileId] = useState('');
  const [profOpen, setProfOpen] = useState(false);
  const [useLib, setUseLib] = useState(true);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [useAllDocs, setUseAllDocs] = useState(true);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const profile = profiles.find((p) => p.id === profileId);
  const effModel = profile?.model || model;

  const loadConvs = useCallback(async () => {
    const r = await api.get<{ conversations: Conversation[] }>('/api/conversations');
    setConvs(r.conversations);
  }, []);

  useEffect(() => {
    void loadConvs();
    void api.get<{ profiles: Profile[] }>('/api/profiles').then((r) => setProfiles(r.profiles));
    void api.get<{ documents: Doc[] }>('/api/library').then((r) => setDocs(r.documents));
  }, [loadConvs]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs, busy]);

  const openConv = async (id: string) => {
    const c = await api.get<Conversation & { messages: { role: string; content: string }[] }>(`/api/conversations/${id}`);
    setActiveId(id);
    setMsgs(c.messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })));
    setError('');
  };

  const newConv = () => {
    setActiveId(null);
    setMsgs([]);
    setError('');
    taRef.current?.focus();
  };

  const ensureConv = async (): Promise<string> => {
    if (activeId) return activeId;
    const c = await api.post<Conversation>('/api/conversations', { model: effModel, profileId: profileId || null });
    setActiveId(c.id);
    await loadConvs();
    return c.id;
  };

  const send = async (raw: string) => {
    const content = raw.trim();
    if (!content || busy) return;
    if (!reachable) {
      setError('Ollama est injoignable. Démarre-le avec « ollama serve », puis rafraîchis.');
      return;
    }
    if (!effModel) {
      setError('Aucun modèle chargé. Télécharge-en un : « ollama pull llama3.2 » (voir onglet Modèles).');
      return;
    }
    setError('');
    setInput('');
    const history = [...msgs, { role: 'user' as const, content }];
    setMsgs([...history, { role: 'assistant', content: '' }]);
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const convId = await ensureConv();
      await api.post(`/api/conversations/${convId}/messages`, { role: 'user', content });
      await loadConvs();

      let acc = '';
      await streamChat({
        model: effModel,
        messages: history.slice(-24),
        system: profile?.system,
        temperature: profile?.temperature,
        num_ctx: profile?.num_ctx,
        useLibrary: useLib && docs.length > 0,
        docIds: useLib && !useAllDocs ? docs.map((d) => d.id) : undefined,
        signal: ctrl.signal,
        onCitations: (cs) => {
          setMsgs((cur) => {
            const copy = [...cur];
            const last = copy[copy.length - 1];
            if (last?.role === 'assistant') copy[copy.length - 1] = { ...last, citations: cs };
            return copy;
          });
        },
        onDelta: (t) => {
          acc += t;
          setMsgs((cur) => {
            const copy = [...cur];
            copy[copy.length - 1] = { role: 'assistant', content: acc, citations: copy[copy.length - 1]?.citations };
            return copy;
          });
        },
        onDone: (s) => {
          const tok = s.evalCount ? `${s.evalCount} tokens` : '';
          const dur = s.totalDurationMs ? `${(s.totalDurationMs / 1000).toFixed(1)} s` : '';
          const tps = s.evalCount && s.totalDurationMs ? `${(s.evalCount / (s.totalDurationMs / 1000)).toFixed(1)} tok/s` : '';
          const stats = [tok, dur, tps].filter(Boolean).join(' · ');
          setMsgs((cur) => {
            const copy = [...cur];
            copy[copy.length - 1] = { role: 'assistant', content: acc, stats, citations: copy[copy.length - 1]?.citations };
            return copy;
          });
        },
      });
      if (acc) await api.post(`/api/conversations/${convId}/messages`, { role: 'assistant', content: acc });
      await loadConvs();
      if (!acc) setError('Réponse vide — le modèle a peut-être refusé. Réessaie ou change de modèle.');
    } catch (e) {
      const err = e as { name?: string; message?: string };
      if (err.name === 'AbortError') {
        setMsgs((cur) => {
          const copy = [...cur];
          const last = copy[copy.length - 1];
          if (last?.role === 'assistant' && !last.content) copy.pop();
          return copy;
        });
        setError('Génération interrompue.');
      } else {
        setError(err.message ?? 'Erreur inconnue');
        setMsgs((cur) => {
          const copy = [...cur];
          const last = copy[copy.length - 1];
          if (last?.role === 'assistant' && !last.content) copy.pop();
          return copy;
        });
      }
    } finally {
      setBusy(false);
      abortRef.current = null;
      setTimeout(() => taRef.current?.focus(), 30);
    }
  };

  return (
    <div className="chat">
      {/* liste des conversations */}
      <div className="chat-list">
        <button className="btn primary" onClick={newConv}>+ Nouvelle conversation</button>
        <div style={{ overflow: 'auto', display: 'grid', gap: 4 }}>
          {convs.length === 0 && <p className="hint" style={{ padding: '8px 10px' }}>Aucune conversation. Tout reste sur ta machine.</p>}
          {convs.map((c) => (
            <div key={c.id} className={`conv ${c.id === activeId ? 'active' : ''}`} onClick={() => void openConv(c.id)}>
              <b>{c.title}</b>
              <small>{fmtDate(c.updated_at)} · {c.n ?? 0} msg</small>
            </div>
          ))}
        </div>
        {convs.length > 0 && (
          <button
            className="btn ghost danger"
            style={{ fontSize: 12 }}
            onClick={async () => {
              if (!confirm('Supprimer TOUTES les conversations ? Action irréversible.')) return;
              await api.del('/api/conversations');
              newConv();
              await loadConvs();
            }}
          >
            Tout effacer
          </button>
        )}
      </div>

      {/* zone principale */}
      <div className="chat-main">
        <div className="chat-head">
          <select value={effModel} onChange={(e) => onModel(e.target.value)} style={{ width: 220 }}>
            {models.length === 0 && <option value="">Aucun modèle</option>}
            {models.map((m) => (
              <option key={m.name} value={m.name}>
                {m.label ?? m.name}{m.params ? ` · ${m.params}` : ''}
              </option>
            ))}
          </select>

          <select value={profileId} onChange={(e) => setProfileId(e.target.value)} style={{ width: 190 }}>
            <option value="">Sans profil (brut)</option>
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>

          <button className="btn ghost" onClick={() => setProfOpen(true)}>Profils…</button>

          <span className="pill">
            <span className={`dot ${reachable ? 'ok' : 'bad'}`} />
            {reachable ? 'Ollama connecté' : 'Ollama hors ligne'}
          </span>

          <div className="spacer" style={{ flex: 1 }} />
          {busy && (
            <button className="btn danger" onClick={() => abortRef.current?.abort()}>■ Stop</button>
          )}
        </div>

        <div className="messages">
          {msgs.length === 0 && (
            <div className="empty" style={{ height: 'auto', paddingTop: 60 }}>
              <div>
                <h3>Console locale</h3>
                <p style={{ maxWidth: 460 }}>
                  Tes prompts, tes réponses et ton historique restent dans <code>data/lia.db</code>, sur cette machine.
                  Aucune requête ne sort du réseau local.
                </p>
                <div className="suggest">
                  {[
                    'Résume ce document en 5 points.',
                    'Écris un script bash qui surveille un dossier.',
                    'Explique la différence entre RAG et fine-tuning.',
                    'Traduis ce paragraphe en anglais.',
                  ].map((s) => (
                    <button key={s} onClick={() => void send(s)}>{s}</button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {msgs.map((m, i) => (
            <div className="msg" key={i}>
              <div className={`avatar ${m.role === 'user' ? 'user' : 'ai'}`}>{m.role === 'user' ? 'M' : 'AI'}</div>
              <div>
                <div className={`bubble ${m.role === 'user' ? 'user' : ''}`}>{m.content || (busy && i === msgs.length - 1 ? '' : '')}</div>
                {m.role === 'assistant' && !m.content && busy && i === msgs.length - 1 && (
                  <div className="bubble blink" aria-label="génération" />
                )}
                {m.citations && m.citations.length > 0 && (
                  <div className="citations">
                    {m.citations.map((c) => (
                      <span className="citation" key={`${c.doc}-${c.ord}`}>[{c.n}] {c.doc} §{c.ord + 1}</span>
                    ))}
                  </div>
                )}
                {m.stats && <div className="msg-meta">{m.stats}</div>}
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>

        <div className="composer">
          <div className="composer-inner">
            {error && <div className="err">⚠ {error}</div>}
            <div className="composer-box">
              <textarea
                ref={taRef}
                rows={1}
                placeholder="Écris ton prompt…  (Entrée = envoyer, Maj+Entrée = nouvelle ligne)"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  const el = e.target as HTMLTextAreaElement;
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
              />
              <button className="btn primary" disabled={busy || !input.trim()} onClick={() => void send(input)}>
                {busy ? <span className="spinner" /> : 'Envoyer'}
              </button>
            </div>
            <div className="composer-meta">
              <label className="switch" title="Injecte des extraits de ta bibliothèque locale dans le prompt (RAG)">
                <input type="checkbox" checked={useLib} onChange={(e) => setUseLib(e.target.checked)} />
                <i />
                Contexte local ({docs.length} doc{docs.length > 1 ? 's' : ''})
              </label>
              {useLib && docs.length > 0 && (
                <label className="switch">
                  <input type="checkbox" checked={useAllDocs} onChange={(e) => setUseAllDocs(e.target.checked)} />
                  <i />
                  Tous les documents
                </label>
              )}
              <span className="spacer" style={{ flex: 1 }} />
              <span>temp {profile?.temperature ?? 0.2} · ctx {profile?.num_ctx ?? 8192}</span>
              <span>🔒 local</span>
            </div>
          </div>
        </div>
      </div>

      {profOpen && (
        <ProfilesModal
          profiles={profiles}
          models={models}
          activeId={profileId}
          onSelect={(id) => {
            setProfileId(id);
            setProfOpen(false);
          }}
          onClose={() => setProfOpen(false)}
          onChanged={async () => {
            const r = await api.get<{ profiles: Profile[] }>('/api/profiles');
            setProfiles(r.profiles);
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ profils */
function ProfilesModal(props: {
  profiles: Profile[];
  models: Model[];
  activeId: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { profiles, models, activeId, onSelect, onClose, onChanged } = props;
  const [draft, setDraft] = useState<Omit<Profile, 'id' | 'created_at'>>({
    name: '',
    system: '',
    model: models[0]?.name ?? '',
    temperature: 0.2,
    num_ctx: 8192,
  });
  const [editId, setEditId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [err, setErr] = useState('');

  const load = (p?: Profile) => {
    if (p) {
      setEditId(p.id);
      setDraft({ name: p.name, system: p.system, model: p.model, temperature: p.temperature, num_ctx: p.num_ctx });
    } else {
      setEditId(null);
      setDraft({ name: '', system: '', model: models[0]?.name ?? '', temperature: 0.2, num_ctx: 8192 });
    }
    setShowForm(true);
  };

  const save = async () => {
    setErr('');
    try {
      if (!draft.name.trim()) throw new Error('Donne un nom au profil.');
      if (editId) await api.patch(`/api/profiles/${editId}`, draft);
      else await api.post('/api/profiles', draft);
      await onChanged();
      setShowForm(false);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal" style={{ width: 'min(620px,100%)' }} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>Profils de contrôle</h3>
          <button className="icon" onClick={onClose}>✕</button>
        </div>
        <p className="hint" style={{ marginTop: 0 }}>
          Un profil = un prompt système + un modèle + des paramètres. C’est le cœur du « pilotage » de l’IA :
          chaque usage a ses règles, et rien n’est envoyé au cloud.
        </p>

        <div className="stack" style={{ marginBottom: 14 }}>
          {profiles.length === 0 && <p className="hint">Aucun profil. Crée le premier ci-dessous.</p>}
          {profiles.map((p) => (
            <div key={p.id} className="card" style={{ padding: 12 }}>
              <div className="row">
                <b style={{ fontSize: 14 }}>{p.name}</b>
                <span className="tag">{p.model || 'modèle courant'}</span>
                <span className="tag">temp {p.temperature}</span>
                <span className="tag">ctx {p.num_ctx}</span>
                <div style={{ flex: 1 }} />
                <button className="btn ghost" onClick={() => onSelect(p.id)}>
                  {p.id === activeId ? 'Sélectionné' : 'Utiliser'}
                </button>
                <button className="btn ghost" onClick={() => load(p)}>Modifier</button>
                <button
                  className="btn ghost danger"
                  onClick={async () => {
                    await api.del(`/api/profiles/${p.id}`);
                    await onChanged();
                  }}
                >
                  Supprimer
                </button>
              </div>
              {p.system && <p className="hint" style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{p.system.slice(0, 240)}</p>}
            </div>
          ))}
        </div>

        {!showForm && (
          <button className="btn primary" onClick={() => load()}>+ Nouveau profil</button>
        )}

        {showForm && (
          <div className="card" style={{ display: 'grid', gap: 10 }}>
            <div className="grid two">
              <label className="field">
                <span>Nom du profil</span>
                <input type="text" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Assistant juridique interne" />
              </label>
              <label className="field">
                <span>Modèle</span>
                <select value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })}>
                  <option value="">Modèle courant</option>
                  {models.map((m) => (
                    <option key={m.name} value={m.name}>{m.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span>Prompt système (règles de contrôle)</span>
              <textarea
                value={draft.system}
                onChange={(e) => setDraft({ ...draft, system: e.target.value })}
                placeholder="Tu es un assistant qui ne répond qu'à partir des documents fournis. Tu refuses de deviner. Tu cites tes sources."
              />
            </label>
            <div className="grid two">
              <label className="field">
                <span>Température — {draft.temperature}</span>
                <input
                  type="range" min={0} max={1.5} step={0.05}
                  value={draft.temperature}
                  onChange={(e) => setDraft({ ...draft, temperature: Number(e.target.value) })}
                />
              </label>
              <label className="field">
                <span>Fenêtre de contexte (tokens)</span>
                <select value={draft.num_ctx} onChange={(e) => setDraft({ ...draft, num_ctx: Number(e.target.value) })}>
                  {[2048, 4096, 8192, 16384, 32768, 65536].map((n) => (
                    <option key={n} value={n}>{n.toLocaleString('fr-FR')}</option>
                  ))}
                </select>
              </label>
            </div>
            {err && <div className="err">{err}</div>}
            <div className="row">
              <button className="btn primary" onClick={() => void save()}>Enregistrer</button>
              <button className="btn ghost" onClick={() => setShowForm(false)}>Annuler</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
