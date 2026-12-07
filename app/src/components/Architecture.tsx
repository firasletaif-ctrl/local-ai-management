const layers = [
  {
    n: '1',
    t: 'Moteur d’inférence — Ollama',
    d: 'Tourne en service local sur 127.0.0.1:11434. Il charge le modèle en mémoire et génère les tokens. Il ne sort jamais du réseau local : aucun compte, aucune requête vers le cloud.',
    k: ['ollama serve', 'OLLAMA_HOST=127.0.0.1:11434', '~/.ollama/models'],
  },
  {
    n: '2',
    t: 'Passerelle de contrôle — cette app (port 8787)',
    d: 'Le point central. Le frontend ne parle jamais directement à Ollama : tout passe ici, ce qui permet d’ajouter jeton, CORS strict, quotas, masquage de secrets, contexte documentaire et journal d’audit.',
    k: ['server.mjs', '/api/chat', 'SQLite local'],
  },
  {
    n: '3',
    t: 'Interface — React + Vite (port 5173)',
    d: 'Console de chat en streaming (le texte s’écrit mot à mot via SSE), gestion des modèles, des profils, de la bibliothèque et de l’audit. Ressources 100 % locales, aucune police distante.',
    k: ['fetch + ReadableStream', 'text/event-stream', 'aucun CDN'],
  },
  {
    n: '4',
    t: 'Mémoire — SQLite dans app/data/lia.db',
    d: 'Conversations, profils, documents et audit. Un seul fichier que tu peux copier, chiffrer ou supprimer. Journal WAL pour la robustesse.',
    k: ['lia.db', 'PRAGMA journal_mode=WAL', 'VACUUM'],
  },
];

const flow = `┌─────────────────────────── ta machine ───────────────────────────┐
│                                                                   │
│  Navigateur (React, :5173)                                        │
│      │  fetch /api/chat  (SSE, jeton Bearer)                      │
│      ▼                                                            │
│  Passerelle Node (:8787)                                          │
│      ├─ vérifie le jeton  ───────────────► refus 401 + audit      │
│      ├─ récupère les extraits utiles (SQLite)                     │
│      ├─ masque les secrets détectés (regex)                       │
│      └─ relaie vers Ollama (:11434) ──────► génère les tokens     │
│      ◄─ renvoie le flux mot à mot ────────┘                       │
│      └─ écrit 1 ligne d’audit (métadonnées seulement)             │
│                                                                   │
│  SQLite : conversations · profils · bibliothèque · audit          │
└───────────────────────────────────────────────────────────────────┘
        ✗ aucune connexion sortante vers Internet`;

const options = [
  {
    name: 'A. Cette passerelle Node + React (recommandé ici)',
    for: 'Tu veux comprendre et maîtriser chaque couche, sans dépendance lourde.',
    pros: ['Zéro framework lourd côté serveur, 1 seul fichier à lire', 'Streaming natif par fetch', 'Extensible : quotas, multi-utilisateurs LAN, chiffrement'],
    cons: ['Tu maintiens le code', 'Pas de multi-session temps réel pour l’instant'],
  },
  {
    name: 'B. Next.js (App Router) + Route Handlers',
    for: 'Tu veux déployer sur un serveur ou un NAS et ajouter comptes/rôles.',
    pros: ['SSR, routes API intégrées', 'Écosystème : Auth.js, Prisma, UI prête', 'Bon si tu prévois une équipe'],
    cons: ['Plus de surface : dépendances, mises à jour', 'Attention à ne pas déployer tel quel sur Vercel (Ollama doit rester local)'],
  },
  {
    name: 'C. Open WebUI (auto-hébergé, Docker)',
    for: 'Tu veux une interface complète ce soir, sans coder.',
    pros: ['Chat, multi-modèles, RAG, utilisateurs, historique', 'Actif, compatible API Ollama et OpenAI'],
    cons: ['Conteneur volumineux', 'Personnalisation du « contrôle » limitée à ce qu’il expose'],
  },
  {
    name: 'D. LiteLLM Proxy + UI légère',
    for: 'Tu veux surtout un routeur : plusieurs moteurs, clés, quotas, coûts.',
    pros: ['Unifie Ollama, LM Studio, vLLM derrière une API OpenAI', 'Quotas et budgets par clé'],
    cons: ['Python + config YAML', 'Interface de chat à ajouter par-dessus'],
  },
];

export default function Architecture({ dbSize }: { dbSize: string }) {
  return (
    <div className="stack">
      <div className="card">
        <h2>Le principe en une phrase</h2>
        <p style={{ margin: 0, fontSize: 15, lineHeight: 1.7 }}>
          Ollama reste le <b>moteur</b>. Une <b>passerelle locale</b> s’intercale pour tout contrôler
          (qui appelle, quoi, combien, avec quelles données). L’<b>interface</b> ne connaît que la passerelle.
          Résultat : le modèle, les prompts et l’historique ne quittent jamais la machine.
        </p>
      </div>

      <div className="card">
        <h2>Flux de données</h2>
        <pre className="mono" style={{ margin: 0, overflow: 'auto', fontSize: 11.5, lineHeight: 1.55, color: '#b9bfca' }}>{flow}</pre>
      </div>

      <div className="grid two">
        {layers.map((l) => (
          <div key={l.n} className="card">
            <div className="row" style={{ marginBottom: 8 }}>
              <span className="brand-mark" style={{ width: 24, height: 24, fontSize: 12, borderRadius: 7 }}>{l.n}</span>
              <b style={{ fontSize: 14 }}>{l.t}</b>
            </div>
            <p className="hint" style={{ margin: '0 0 10px' }}>{l.d}</p>
            <div className="row" style={{ gap: 6 }}>
              {l.k.map((k) => <span key={k} className="tag mono">{k}</span>)}
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <h2>Quatre solutions possibles — laquelle choisir</h2>
        <div className="stack">
          {options.map((o) => (
            <div key={o.name} className="card" style={{ background: '#121419' }}>
              <div className="row" style={{ marginBottom: 4 }}>
                <b style={{ fontSize: 14 }}>{o.name}</b>
              </div>
              <p className="hint" style={{ margin: '0 0 10px' }}>{o.for}</p>
              <div className="grid two" style={{ gap: 10 }}>
                <div>
                  <div className="hint" style={{ marginBottom: 4, color: '#6ee7b7' }}>Points forts</div>
                  <ul className="hint" style={{ margin: 0, paddingLeft: 16 }}>{o.pros.map((p) => <li key={p}>{p}</li>)}</ul>
                </div>
                <div>
                  <div className="hint" style={{ marginBottom: 4, color: '#f3cf9a' }}>Limites</div>
                  <ul className="hint" style={{ margin: 0, paddingLeft: 16 }}>{o.cons.map((p) => <li key={p}>{p}</li>)}</ul>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Verrous de confidentialité à garder</h2>
        <div className="grid two">
          <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            <li>Ollama écoute sur <code>127.0.0.1</code>, jamais <code>0.0.0.0</code> par défaut.</li>
            <li>Passerelle sur <code>127.0.0.1</code> + jeton obligatoire.</li>
            <li>CORS limité aux origines locales.</li>
            <li>Pas de CDN : polices et scripts servis par l’app.</li>
          </ul>
          <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
            <li>Masquage regex des emails, clés et jetons avant le prompt.</li>
            <li>Audit sans contenu de prompt.</li>
            <li>Base dans <code>app/data/</code>, à exclure de Git (déjà fait).</li>
            <li>Modèles = fichiers locaux ; <code>ollama pull</code> est la seule sortie réseau, et elle est volontaire.</li>
          </ul>
        </div>
      </div>

      <div className="card">
        <h2>Ce que tu as déjà, ce qui vient ensuite</h2>
        <div className="grid two">
          <div>
            <div className="hint" style={{ marginBottom: 6, color: '#6ee7b7' }}>Fait dans ce MVP</div>
            <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
              <li>Chat streaming + historique SQLite ({dbSize} de base)</li>
              <li>Profils de contrôle (prompt système, température, contexte)</li>
              <li>Bibliothèque locale + récupération lexicale (RAG)</li>
              <li>Journal d’audit, masquage, jeton, CORS strict</li>
            </ul>
          </div>
          <div>
            <div className="hint" style={{ marginBottom: 6, color: '#f3cf9a' }}>Étapes naturelles</div>
            <ul className="hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
              <li>Embeddings locaux (<code>nomic-embed-text</code>) pour une recherche sémantique</li>
              <li>Import PDF/DOCX avec extraction hors-ligne</li>
              <li>Comptes multi-utilisateurs sur le LAN (Tailscale, pas d’exposition publique)</li>
              <li>Chiffrement de la base (SQLCipher) ou du disque</li>
              <li>File d’attente de tâches longues + notifications locales</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
