# Propositions d'architecture — contrôler une IA en local avec Ollama

Objectif : une IA utilisable depuis un site ou une application, avec **la garantie qu'aucune donnée
ne devient publique**. Ce document compare les options, puis explique les verrous de chaque couche.

---

## 0. La règle qui décide de tout

> Ollama n'a **pas** d'authentification. Il expose `POST /api/chat` sur `127.0.0.1:11434`
> à **tout processus local** et, si mal configuré, à tout ton réseau.

Donc : tant que ton frontend appelle Ollama directement, tu n'as aucun contrôle. Insérer une
**passerelle** entre les deux, c'est la différence entre une démo et un système.

```
Frontend ──► Passerelle (auth, CORS, quotas, masquage, audit, RAG) ──► Ollama ──► modèle
```

---

## 1. Quatre solutions

### A — Passerelle Node + React *(livrée dans ce dépôt)*

- **Comment** : `server.mjs` (~700 lignes, zéro dépendance hors SQLite natif) + React/Vite.
- **Pour** : maîtriser chaque couche, rester léger, étendre facilement.
- **Points forts** : streaming natif, un seul fichier à auditer, jeton + CORS + masquage + audit intégrés,
  démarrage en une commande.
- **Limites** : pas de multi-session temps réel, pas de comptes/rôles (à ajouter).
- **Quand** : usage personnel ou petite équipe sur une machine dédiée.

### B — Next.js (App Router) + Route Handlers

- **Comment** : `app/api/chat/route.ts` relaie le flux de `ReadableStream` vers Ollama ; Prisma + SQLite.
- **Pour** : tu prévois un NAS ou un serveur, avec comptes, rôles, SSR.
- **Points forts** : Auth.js pour les comptes, écosystème UI, déploiement Docker simple.
- **Limites** : plus de dépendances, plus de mises à jour à suivre ; **ne déploie pas sur Vercel**
  (Ollama doit rester sur la même machine ou être joignable sur ton réseau privé).
- **Quand** : plusieurs utilisateurs, besoin d'authentification réelle.

### C — Open WebUI (auto-hébergé)

- **Comment** : `docker run -p 3000:8080 -v open-webui:/app/backend/data open-webui/open-webui`.
- **Pour** : avoir chat, RAG, gestion multi-modèles et utilisateurs **aujourd'hui**.
- **Points forts** : complet, actif, compatible Ollama et API OpenAI.
- **Limites** : conteneur volumineux, contrôle fin limité à ce que l'interface expose,
  mises à jour à surveiller.
- **Quand** : tu veux surtout une interface, pas un projet à maintenir.

### D — LiteLLM Proxy + UI légère

- **Comment** : LiteLLM comme routeur (Ollama, LM Studio, vLLM) exposant une API OpenAI unique.
- **Pour** : plusieurs moteurs, quotas, budgets, clés par projet.
- **Points forts** : routage, fallback, comptage de coûts, compatible SDK OpenAI.
- **Limites** : Python + YAML, l'interface de chat reste à fournir.
- **Quand** : tu industrialises plusieurs moteurs ou plusieurs équipes.

### Recommandation

- **Aujourd'hui** : A (déjà prête) pour comprendre et posséder le contrôle.
- **Si l'équipe grandit** : A + Auth.js (jeton → comptes + rôles), ou B.
- **Si tu veux juste discuter avec ton modèle** : C, en parallèle, pour comparer.

---

## 2. Les verrous de confidentialité, couche par couche

| Couche | Risque | Verrou |
|---|---|---|
| Réseau | Ollama exposé au LAN/Internet | `OLLAMA_HOST=127.0.0.1:11434`, jamais `0.0.0.0` sans pare-feu |
| Passerelle | Appel non autorisé depuis un site | jeton Bearer obligatoire sur `/api/*` |
| Navigateur | Fuite de données via CORS | `ALLOWED_ORIGINS` limité à localhost |
| Prompt | Secrets envoyés au modèle | masquage regex (emails, clés, IBAN) côté passerelle |
| Stockage | Historique lisible à quiconque a le fichier | SQLite dans `data/`, hors Git ; disque chiffré / SQLCipher |
| Frontend | Appels sortants via CDN/polices/analytics | tout est servi localement, aucune dépendance distante |
| Modèles | Téléchargement = seule sortie réseau | `ollama pull` uniquement, jamais d'appel implicite |
| Audit | Le journal devient une fuite | on journalise les métadonnées, jamais le texte |

### Bonnes pratiques complémentaires

1. **Chiffrement au repos** : disque entier (LUKS, FileVault) = simple et robuste ; `SQLCipher` si le fichier
   doit être protégé indépendamment du disque.
2. **Sauvegarde** : copie de `lia.db` + `lia.db-wal` **à froid** (application arrêtée).
3. **Accès distant** : Tailscale ou WireGuard. **Jamais** de redirection de port publique sur `8787`/`11434`.
4. **Comptes** : à partir de deux utilisateurs, ajoute une vraie authentification (Auth.js, ou un reverse-proxy
   avec `auth_request`).
5. **Mise à jour** : Ollama et les modèles évoluent ; relis les notes de version avant de mettre à jour.
6. **Isolation** : lance Ollama sous un utilisateur système dédié, sans accès à tes dossiers personnels.

---

## 3. Streaming : le détail qui compte

- Ollama émet du **NDJSON** (`application/x-ndjson`) : une ligne = un fragment.
- Ta passerelle relaie en **SSE** (`text/event-stream`) si tu veux brancher n'importe quel client
  web ou SDK OpenAI, ou conserve le NDJSON pour un client fait maison.
- Deux pièges classiques :
  - **Bufferisation** : un proxy qui bufferise casse l'effet « mot à mot ». D'où
    `X-Accel-Buffering: no` et `Cache-Control: no-transform`.
  - **Annulation** : quand l'utilisateur clique « Stop », il faut couper la requête vers Ollama
    (`AbortController` côté front, `req.on('close')` côté serveur), sinon le GPU continue de calculer pour rien.

Extrait du flux tel qu'il sort de la passerelle :

```json
{"content":"Bonjour","done":false}
{"content":" !","done":false}
{"content":"","done":true,"evalCount":42,"promptEvalCount":31,"totalDurationMs":1840}
```

---

## 4. RAG local, sans base vectorielle distante

1. Découpage en extraits (~1400 caractères, chevauchement 200).
2. Indexation en SQLite (`library_chunks`).
3. À la question : recherche lexicale (BM25 simplifié), 4 extraits retenus, injectés dans le prompt système.
4. Le modèle reçoit « réponds uniquement à partir de ces extraits, cite `[n]` ».

Évolution : ajouter `nomic-embed-text` (local) et une similarité cosinus sur les vecteurs stockés
en BLOB SQLite, puis fusionner les deux scores (recherche hybride).

---

## 5. Coût et matériel

| Modèle | Taille | RAM/VRAM indicative | Usage |
|---|---|---|---|
| `llama3.2:3b` | ~2 Go | 4–6 Go | rapide, brouillons |
| `qwen2.5:7b` | ~4,7 Go | 8–10 Go | polyvalent, code, français correct |
| `mistral:7b` | ~4,1 Go | 8–10 Go | français natif, rédaction |
| `qwen2.5-coder:7b` | ~4,7 Go | 8–10 Go | code, refactoring |
| `gemma2:9b` | ~5,4 Go | 12–16 Go | rédaction, résumé |

Sur CPU uniquement, attends quelques tokens/seconde : parfait pour un usage ponctuel, frustrant
pour du chat intensif. Une carte 8–12 Go change tout.

---

## 6. Feuille de route proposée

1. **Socle** (fait) : passerelle, streaming, profils, bibliothèque, audit, masquage, jeton.
2. **Courte échéance** : embeddings locaux, import PDF/DOCX, export des conversations, tests automatisés.
3. **Moyen terme** : comptes + rôles, quotas par utilisateur, file de tâches longues.
4. **Industriel** : reverse-proxy TLS + Tailscale, sauvegardes chiffrées, supervision (durées, erreurs).
