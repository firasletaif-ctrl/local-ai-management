# Local AI Management — contrôler des IA en local (Ollama)

Système complet pour piloter tes modèles Ollama depuis une interface web, **sans qu'aucune donnée ne sorte de ta machine**.

> **État actuel** : MVP fonctionnel dans `app/`. Le chat en streaming, les profils, la bibliothèque
> documentaire, le journal d'audit, le masquage de secrets et la protection par jeton sont testés.
> L'aperçu en ligne tourne avec un **moteur simulé** (`scripts/mock-ollama.mjs`) car aucun modèle
> n'est installé dans ce bac à sable ; chez toi, `ollama serve` suffit.

---

## 1. Le choix d'architecture (le point clé)

Tu as déjà Ollama : il reste le **moteur d'inférence**. La question n'est pas « quel LLM »,
c'est **« qui contrôle l'accès au LLM »**. Si ton frontend appelle directement `:11434`, tu obtiens
une démo, pas un système : aucune auth, aucun journal, aucun moyen de masquer des données sensibles,
et n'importe quel site ouvert dans ton navigateur peut interroger ton modèle.

```
Navigateur (React)  ──/api/chat, SSE──►  Passerelle Node (:8787)  ──►  Ollama (:11434)  ──►  modèle
                                              │
                                              ├── vérifie le jeton
                                              ├── masque emails / clés / IBAN
                                              ├── injecte les extraits de ta bibliothèque
                                              └── journalise (métadonnées, jamais le prompt)
                     SQLite : conversations · profils · documents · audit
```

C'est exactement ce que fait ce dépôt. Détails et alternatives : **[PROPOSITIONS.md](PROPOSITIONS.md)**.

| Solution | Pour qui | Effort |
|---|---|---|
| **A. Passerelle Node + React** (livrée ici) | Comprendre et maîtriser chaque couche | 0 (déjà là) |
| B. Next.js + Route Handlers | Déploiement NAS / multi-utilisateurs | moyen |
| C. Open WebUI (Docker) | Interface complète ce soir | faible |
| D. LiteLLM Proxy + UI légère | Routeur multi-moteurs, quotas | moyen |

---

## 2. Démarrage (5 minutes)

Prérequis : **Node ≥ 22.5** (SQLite natif intégré, aucune compilation), **Ollama** installé.

```bash
# 1. Ollama — n'écoute que sur la boucle locale
ollama serve            # http://127.0.0.1:11434
ollama pull llama3.2    # ~2 Go, pour tester vite
ollama pull qwen2.5:7b  # ~4,7 Go, meilleur en français

# 2. L'application
cd app
npm install
npm run dev             # http://127.0.0.1:5173
```

Au premier lancement, la passerelle génère un jeton et l'affiche dans le terminal.
Tu peux le réafficher à tout moment :

```bash
npm run token
```

Colle-le dans l'écran « Jeton d'accès requis » de l'interface. C'est ce qui empêche un site
malveillant ouvert dans ton navigateur d'interroger ton modèle (CSRF vers `localhost`).

**Mode production (un seul port, un seul process) :**

```bash
npm run build
npm start               # sert l'interface + l'API sur http://127.0.0.1:8787
```

**Sans modèle, pour voir l'interface :**

```bash
node scripts/mock-ollama.mjs            # faux Ollama sur :11436
OLLAMA_URL=http://127.0.0.1:11436 npm run dev
```

**Vérifier les garde-fous (passerelle démarrée) :**

```bash
npm run smoke
```

```
  ✅ passerelle en ligne            ✅ refus sans jeton — HTTP 401
  ✅ mode local annoncé            ✅ pas de CORS pour une origine externe
  ✅ jeton exigé                   ✅ email masqué avant envoi
  ✅ audit actif — 3 règles        ✅ extraits injectés (RAG) — 2 citations
  ✅ aucun contenu de prompt dans l'audit
```

---

## 3. Ce que le système sait faire

### Console de chat (streaming)
Réponses mot à mot (NDJSON ou SSE), arrêt en cours de génération, historique SQLite, statistiques
(tokens, durée, tok/s). Deux formats de sortie sur la même route :

```bash
# format Ollama natif (défaut)
curl -N http://127.0.0.1:8787/api/chat \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"model":"llama3.2","messages":[{"role":"user","content":"Bonjour"}]}'

# format OpenAI (branchable sur n'importe quel SDK openai)
curl -N "http://127.0.0.1:8787/api/chat?format=openai" ...
```

### Profils de contrôle
Un profil = prompt système + modèle + température + fenêtre de contexte.
C'est là que tu mets les **règles** : « réponds uniquement depuis les documents fournis »,
« refuse de deviner », « cite tes sources ». Utile pour séparer rédaction, code, support interne.

### Bibliothèque locale (RAG sans cloud)
Tu importes du texte (`.txt`, `.md`, `.csv`, `.json`, code…), il est découpé en extraits et stocké
en SQLite. À chaque question, les extraits pertinents sont ajoutés au prompt avec des références `[n]`.
La recherche est **lexicale** (BM25 simplifié) : zéro dépendance, zéro appel réseau.
L'onglet « Bibliothèque » permet de voir exactement ce que le modèle recevra.

### Journal d'audit
Chaque appel : route, modèle, volume du prompt, volume de la réponse, durée, IP source, succès/refus.
**Le contenu du prompt n'est jamais journalisé** — sinon l'audit deviendrait une fuite.

### Confidentialité active
- Masquage par défaut avant envoi au modèle : **emails**, **clés d'API** (`sk-`, `ghp-`, `xoxb-`…), **IBAN/cartes**.
  Personnalisable via `MASK_PATTERNS`, désactivable (`none`).
- CORS limité aux origines locales.
- Passerelle et Ollama sur `127.0.0.1`.
- Aucun CDN, aucune police distante, aucun analytics, aucune télémétrie.
- Zone de destruction : efface conversations, bibliothèque et audit, puis `VACUUM`.

---

## 4. Configuration

Copie `app/.env.example` en `app/.env.local` :

| Variable | Défaut | Rôle |
|---|---|---|
| `HOST` | `127.0.0.1` | `0.0.0.0` seulement si tu veux le LAN (garde le jeton !) |
| `PORT` | `8787` | port de la passerelle |
| `APP_TOKEN` | généré en base | jeton exigé sur `/api/*` |
| `ALLOWED_ORIGINS` | localhost | origines autorisées par CORS |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | moteur |
| `OLLAMA_KEY` | — | si Ollama est derrière un proxy qui exige une clé |
| `MASK_PATTERNS` | emails/clés/IBAN | regex de masquage, séparées par `;;` |
| `DATA_DIR` | `app/data` | emplacement de `lia.db` |
| `AUDIT` | `1` | `0` pour désactiver le journal |

---

## 5. Structure

```
app/
├── server.mjs              # passerelle : auth, CORS, masquage, RAG, audit, streaming
├── scripts/
│   ├── token.mjs           # affiche le jeton local
│   └── mock-ollama.mjs     # faux Ollama pour tester sans modèle
├── src/
│   ├── lib/api.ts          # client HTTP + streaming
│   └── components/         # Chat, Models, Library, Audit, Security, Architecture
└── data/lia.db             # base locale (ignorée par Git)
```

Schéma SQLite : `conversations`, `messages`, `profiles`, `library`, `library_chunks`, `audits`,
`model_meta`, `settings`.

---

## 6. Durcissement, si tu ouvres au-delà de ta machine

1. **Jamais** d'exposition publique directe. Passe par **Tailscale** ou un tunnel WireGuard.
2. Jeton long et aléatoire (`openssl rand -base64 32`), renouvelé si partagé.
3. `HOST=0.0.0.0` uniquement derrière un reverse-proxy qui termine le TLS.
4. Sauvegarde de `data/lia.db` à froid (copie + `.db-wal`).
5. Chiffrement au repos : disque entier (LUKS/FileVault) ou SQLCipher.

## 7. Suite logique

- Embeddings locaux (`ollama pull nomic-embed-text`) pour une recherche sémantique hybride.
- Extraction PDF/DOCX hors-ligne (pdfjs en local, ou `pdftotext`).
- Quotas par utilisateur et rate-limiting dans la passerelle.
- Tâches longues en file d'attente avec notifications locales.
- Tests automatisés des routes et du masquage.
