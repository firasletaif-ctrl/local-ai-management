# app — passerelle locale + console

Voir le **[README principal](../README.md)** et **[PROPOSITIONS.md](../PROPOSITIONS.md)**.

Raccourcis :

```bash
npm install
npm run dev      # passerelle :8787 + interface :5173
npm run token    # réaffiche le jeton d'accès
npm run smoke    # teste auth, CORS, masquage, RAG, audit
npm run build && npm start   # production sur :8787 (un seul port)
```

Le moteur par défaut est `http://127.0.0.1:11434` (Ollama).
Pour tester sans modèle : `node scripts/mock-ollama.mjs` puis
`OLLAMA_URL=http://127.0.0.1:11436 npm run dev`.

**Ne versionne jamais** `data/`, `.env.local` ni `dist/` (déjà dans `.gitignore`).
