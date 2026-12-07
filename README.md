# Local AI Management — ton IA privée sur ton Mac

> 😵‍💫 **Perdu ? Commence par [DÉMARRER.md](DEMARRER.md)** — une page, sans jargon, en 11 points.
>
> ⬇️ **Tu veux juste le fichier à télécharger ?** `local-ai-management.zip` (à la racine du dépôt) :
> dézippe-le, puis double-clique sur **`install-mac.command`**. Tout est automatique.

Système complet pour piloter tes modèles Ollama depuis une interface web, **sans qu'aucune donnée ne sorte de ta machine**.

> **État actuel** : fonctionnel et testé dans `app/`. Chat en streaming, profils, bibliothèque
> documentaire, audit, masquage de secrets, **comptes multi-utilisateurs avec quotas**, sessions,
> HTTPS et diagnostic réseau. `npm run smoke` exécute 27 vérifications.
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
                                              ├── vérifie la session / le jeton
                                              ├── masque emails / clés / IBAN
                                              ├── injecte les extraits de ta bibliothèque
                                              └── journalise (métadonnées, jamais le prompt)
                     SQLite : comptes · sessions · quotas · conversations · documents · audit
```

C'est exactement ce que fait ce dépôt. Détails et alternatives : **[PROPOSITIONS.md](PROPOSITIONS.md)**.

**Première fois ?** Suis le **[tuto complet pas à pas](TUTO.md)** : de zéro (Mac vierge) jusqu'à
l'accès depuis ton autre PC, avec les tests de validation à chaque étape.

**Deux PC ?** Ollama sur la machine GPU, interface depuis l'autre poste du réseau :
suis **[SERVEUR.md](SERVEUR.md)** (comptes, HTTPS, pare-feu, systemd, Tailscale, dépannage).

**Depuis l'extérieur (hôtel, 4G)** : **[EXTERIEUR.md](EXTERIEUR.md)** — Tailscale (recommandé, aucun
port ouvert), tunnel Cloudflare, et pourquoi éviter la redirection de port.

**Mac comme hôte ?** Section [0. macOS](SERVEUR.md#0-macos-le-gros-pc-est-un-mac) : Ollama est une
app gérée par launchd, l'accès passe par le nom Bonjour `<nom>.local`, la veille doit être désactivée
et la mémoire unifiée dicte le choix du modèle. Diagnostic automatique : `npm run check:mac`.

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

## 3. Accès réseau (deux PC)

| | Où tourne la console | Configuration |
|---|---|---|
| **A** (recommandé) | sur le PC qui a le GPU | `HOST=0.0.0.0 OLLAMA_URL=http://127.0.0.1:11434` |
| **B** | sur l'autre PC | `HOST=0.0.0.0 OLLAMA_URL=http://IP_DU_GPU:11434` |

Dans les deux cas, Ollama doit écouter au-delà de la boucle locale :

```bash
# Linux (service)
sudo systemctl edit ollama
#   [Service]
#   Environment="OLLAMA_HOST=0.0.0.0:11434"
sudo systemctl restart ollama

# macOS (application) — puis QUITTER et RELANCER l'app Ollama
launchctl setenv OLLAMA_HOST 0.0.0.0:11434
# macOS (homebrew)
OLLAMA_HOST=0.0.0.0:11434 brew services start ollama
```

Sur un Mac, l'URL côté client est `http://<nom-du-mac>.local:8787` (nom Bonjour, stable),
et `npm run check:mac` vérifie écoute réseau, pare-feu, veille, certificat et mémoire.

Puis, depuis l'autre PC : `http://IP_DU_SERVEUR:8787`.

- **Comptes multiples** : chaque personne a un compte (rôles admin/utilisateur), des quotas
  d'appels et de caractères par jour, et ses sessions révocables.
- **HTTPS** : `node scripts/gen-cert.mjs <ip>` génère un certificat auto-signé couvrant l'IP du LAN.
- **Démarrage auto** : `sudo node scripts/install-service.mjs` (systemd) ou `node scripts/install-service.mjs`
  (LaunchAgent macOS) ; Windows dans SERVEUR.md.
- **Diagnostic intégré** : onglet « Réseau & déploiement » avec test de joignabilité du moteur.

⚠ Ollama n'a pas d'authentification : ne l'expose jamais sur Internet, limite le port au LAN et
passe par **Tailscale** pour l'accès à distance.

## 4. Ce que le système sait faire

### Comptes, rôles et quotas
Un compte par personne, rôle **admin** ou **utilisateur**, quotas journaliers (appels et caractères),
sessions révocables, changement de mot de passe. L'audit indique qui a appelé quoi.
Le premier compte admin ne peut être créé que depuis la machine serveur.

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

### Diagnostic réseau
Onglet « Réseau & déploiement » : adresses d'accès calculées depuis les interfaces réelles,
recette de déploiement, commandes de pare-feu pour chaque OS, et un **test de joignabilité**
du moteur qui distingue « délai dépassé » (pare-feu/IP) de « hôte introuvable » (DNS).

### Confidentialité active
- Masquage par défaut avant envoi au modèle : **emails**, **clés d'API** (`sk-`, `ghp-`, `xoxb-`…), **IBAN/cartes**.
  Personnalisable via `MASK_PATTERNS`, désactivable (`none`).
- CORS limité aux origines locales.
- Passerelle et Ollama sur `127.0.0.1`.
- Aucun CDN, aucune police distante, aucun analytics, aucune télémétrie.
- Zone de destruction : efface conversations, bibliothèque et audit, puis `VACUUM`.

---

## 5. Configuration

Copie `app/.env.example` en `app/.env.local` :

| Variable | Défaut | Rôle |
|---|---|---|
| `HOST` | `127.0.0.1` | `0.0.0.0` pour l'accès depuis un autre PC |
| `TLS_CERT` / `TLS_KEY` | — | active HTTPS (voir `scripts/gen-cert.mjs`) |
| `LAN_ONLY` | `1` | CORS et cookies limités aux adresses privées |
| `SESSION_DAYS` | `14` | durée d'une session |
| `TRUST_PROXY` | `0` | `1` derrière un reverse-proxy (lit `X-Forwarded-For`) |
| `INCLUDE_MDNS` | `1` | accepte les origines `nom.local` (Bonjour, macOS) |
| `PORT` | `8787` | port de la passerelle |
| `APP_TOKEN` | généré en base | jeton exigé sur `/api/*` |
| `ALLOWED_ORIGINS` | localhost | origines autorisées par CORS |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | moteur |
| `OLLAMA_KEY` | — | si Ollama est derrière un proxy qui exige une clé |
| `MASK_PATTERNS` | emails/clés/IBAN | regex de masquage, séparées par `;;` |
| `DATA_DIR` | `app/data` | emplacement de `lia.db` |
| `AUDIT` | `1` | `0` pour désactiver le journal |

---

## 6. Structure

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

Schéma SQLite : `users`, `sessions`, `quotas`, `conversations`, `messages`, `profiles`,
`library`, `library_chunks`, `audits`, `model_meta`, `settings`.

Les mots de passe sont hachés en **scrypt** (N=16384, sel aléatoire) ; les sessions sont des jetons
aléatoires en cookie `HttpOnly` + `SameSite=Lax` (et `Secure` en HTTPS).

---

## 7. Durcissement, si tu ouvres au-delà de ta machine

1. **Jamais** d'exposition publique directe. Passe par **Tailscale** ou un tunnel WireGuard.
2. Jeton long et aléatoire (`openssl rand -base64 32`), renouvelé si partagé.
3. `HOST=0.0.0.0` uniquement derrière un reverse-proxy qui termine le TLS.
4. Sauvegarde de `data/lia.db` à froid (copie + `.db-wal`).
5. Chiffrement au repos : disque entier (LUKS/FileVault) ou SQLCipher.

## 8. Suite logique

- Embeddings locaux (`ollama pull nomic-embed-text`) pour une recherche sémantique hybride.
- Extraction PDF/DOCX hors-ligne (pdfjs en local, ou `pdftotext`).
- Quotas par utilisateur et rate-limiting dans la passerelle.
- Tâches longues en file d'attente avec notifications locales.
- Tests automatisés des routes et du masquage.
