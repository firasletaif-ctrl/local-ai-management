# Tuto complet — de zéro à ton IA privée sur ton réseau

Ce tuto part de **rien** : un Mac vierge, sans Node, sans Ollama. À la fin, tu as une interface web
accessible depuis ton autre PC, des comptes pour chaque personne, et **aucune donnée qui sort** de ton
réseau.

Compte 45 minutes, dont 10 de téléchargements.

> 🚨 **Trop long ?** Lis **[DEMARRER.md](DEMARRER.md)** à la place : une seule page, zéro jargon.
> Ce tuto-ci est pour quand tu veux comprendre chaque étape.
>
> **Le raccourci** : les références rapides sont dans [README.md](README.md) (usage quotidien),
> [SERVEUR.md](SERVEUR.md) (réseau, HTTPS, dépannage) et [PROPOSITIONS.md](PROPOSITIONS.md) (choix
> d'architecture). Ce fichier-ci est le parcours guidé, dans l'ordre, sans rien sauter.

---

## Ce que tu vas obtenir

```
        ┌────────────── Mac (qui a la mémoire) ──────────────┐
        │                                                    │
        │  Ollama :11434 ──► modèles (qwen2.5, llama3.2…)    │
        │      ▲                                             │
        │  Passerelle :8787  (comptes, quotas, audit, RAG)   │
        │      ▲  sert aussi l'interface                     │
        └──────┼─────────────────────────────────────────────┘
               │ Wi-Fi / Ethernet
        ┌──────▼──────────┐
        │ Ton autre PC    │  http://<nom-du-mac>.local:8787
        └─────────────────┘
```

Trois idées à retenir pour comprendre ce que tu installes :

1. **Ollama** = le moteur qui fait tourner le modèle. Muet, sans mot de passe.
2. **La passerelle** = le portier. Elle vérifie qui appelle, masque les données sensibles, garde l'historique.
3. **L'interface** = ce que tu vois dans le navigateur. Elle ne parle qu'à la passerelle, jamais à Ollama.

---

## Étape 1 · Vérifier le Mac

Ouvre **Terminal** (Applications → Utilitaires → Terminal) et colle :

```bash
sw_vers              # version de macOS
uname -m             # arm64 = Apple Silicon, x86_64 = Intel
sysctl -n hw.memsize | awk '{print $1/1073741824 " Go"}'
```

✅ **À ce stade** : tu connais ta version de macOS et ta mémoire. Note la mémoire, elle décidera du
modèle à l'étape 3.

| Mémoire | Modèle à installer | Ressenti |
|---|---|---|
| 8 Go | `llama3.2:3b` | rapide, correct pour du quotidien |
| 16 Go | `qwen2.5:7b` | le meilleur compromis français + code |
| 32 Go | `qwen2.5:14b` | nettement plus pertinent, ~2× plus lent |

---

## Étape 2 · Installer Node.js (obligatoire, ≥ 22.5)

L'application utilise SQLite intégré à Node : en dessous de 22.5, elle ne démarre pas.

### Option A — Homebrew (recommandé)

```bash
# installe Homebrew si tu ne l'as pas déjà
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# puis Node
brew install node
```

### Option B — installateur officiel

Télécharge la version **LTS 22 ou supérieure** sur [nodejs.org](https://nodejs.org), installe, puis reviens ici.

### Vérifier

```bash
node -v      # doit afficher v22.x ou plus
npm -v
```

✅ **Attendu** : `v22.11.0` ou supérieur. Si tu vois `v18` ou `v20`, mets à jour : `brew upgrade node`.

---

## Étape 3 · Installer Ollama et les modèles

### 3.1 Installer l'application

Télécharge [ollama.com/download](https://ollama.com/download), ouvre le `.dmg`, glisse Ollama dans
Applications, lance-le.

L'icône 🦙 apparaît dans la barre des menus : c'est normal, le moteur tourne en arrière-plan.

Vérifie :

```bash
curl -s http://127.0.0.1:11434/api/version
```

✅ **Attendu** : `{"version":"0.x.x"}`

### 3.2 Télécharger un modèle

```bash
# au choix, selon ta mémoire (étape 1)
ollama pull qwen2.5:7b       # ~4,7 Go — français et code, bon défaut
ollama pull llama3.2:3b      # ~2 Go   — rapide, pour les questions courtes

# vérifier ce qui est installé
ollama list
```

✅ **Attendu** : une ligne par modèle avec sa taille.

> ⏳ Le téléchargement est la **seule** connexion sortante de tout ce tuto. Ensuite, plus rien.

### 3.3 Premier test hors interface

```bash
ollama run llama3.2:3b "Dis bonjour en une phrase."
```

Tape `/bye` pour sortir. Si le modèle répond ici, tout le reste fonctionnera.

---

## Étape 4 · Récupérer le projet

### Le plus rapide : double-clic

Télécharge **`local-ai-management.zip`**, dézippe-le, puis double-clique sur **`install-mac.command`** :
le script vérifie Node et Ollama, télécharge le modèle, installe, compile et ouvre ton navigateur.
Tu peux sauter les étapes 5 à 7 et aller directement à l'étape 6 (créer ton compte).

### À la main (si tu veux tout faire toi-même)

```bash
cd ~/Documents          # ou n'importe où ; évite un dossier synchronisé iCloud/Drive
git clone <URL-DE-TON-DÉPÔT> local-ai-management
cd local-ai-management/app
```

Sans git ? Télécharge l'archive `.zip` du dépôt, décompresse, puis place-toi dans `app/`.

```bash
ls              # tu dois voir : server.mjs  scripts  src  package.json
```

### 4.1 Installer les dépendances

```bash
npm install
```

✅ **Attendu** : quelques secondes, `found 0 vulnerabilities`. Un dossier `node_modules` apparaît.

---

## Étape 5 · Premier démarrage (en local uniquement)

```bash
npm run dev
```

Cette commande lance **deux choses** :

- `gateway` → la passerelle sur `http://127.0.0.1:8787`
- `web` → l'interface sur `http://127.0.0.1:5173`

Dans le terminal tu dois lire :

```
🖥  gateway | 🧠 Local AI Management
🖥  gateway |    Interface : http://127.0.0.1:8787
🖥  gateway |    Comptes   : aucun → configuration au premier accès
```

✅ **À ce stade** : ouvre **http://127.0.0.1:5173** dans ton navigateur.

> Laisse ce terminal ouvert. `Ctrl+C` arrête tout.

---

## Étape 6 · Créer ton compte administrateur

Au premier accès, l'écran **« Première configuration »** s'affiche.

1. Choisis un identifiant (3–32 caractères : lettres, chiffres, `.`, `_`, `-`).
2. Mot de passe de **8 caractères minimum** — utilise un gestionnaire de mots de passe.
3. **Créer le compte et entrer**.

✅ **Attendu** : tu arrives sur la **Console**.

> 🔒 Le premier compte n'est créable que **depuis le Mac lui-même**. Si l'écran t'affiche un
> avertissement, c'est que tu passes par le réseau : ouvre l'interface en local pour cette étape.

---

## Étape 7 · Vérifier que ça marche vraiment

Dans la Console :

1. En haut, le sélecteur de modèle doit proposer `qwen2.5:7b` (ou ton modèle) et afficher
   **« Ollama connecté »** en vert.
2. Écris : `Explique en trois phrases la différence entre RAG et fine-tuning.`
3. **Entrée**.

✅ **Attendu** : le texte s'écrit **mot à mot** (c'est le streaming), puis une ligne de statistiques
apparaît sous la réponse : `N tokens · X s · Y tok/s`.

Si le texte arrive d'un bloc, ou si tu vois une erreur, va directement à la [section Dépannage](#dépannage).

> 💡 C'est ici que tu mesures ton Mac : note les `tok/s`. Au-dessus de 15, c'est confortable ;
> en dessous de 5, descends d'un cran de modèle.

---

## Étape 8 · Créer un profil de contrôle

Un profil = une **règle** + un modèle + des paramètres. C'est ce qui transforme un chatbot en outil fiable.

1. Console → bouton **« Profils… »** → **+ Nouveau profil**.
2. Remplis :

| Champ | Exemple |
|---|---|
| Nom | `Assistant interne` |
| Modèle | `qwen2.5:7b` |
| Prompt système | `Tu réponds uniquement à partir des documents fournis. Si l'information n'y est pas, tu dis « je ne trouve pas dans les documents ». Tu cites tes sources entre crochets.` |
| Température | `0.1` (factuel) — monte à `0.7` pour de la rédaction créative |
| Contexte | `8192` |

3. **Enregistrer**, puis **Utiliser**.

✅ **Attendu** : le nom du profil apparaît dans l'en-tête de la Console. Pose une question hors sujet :
le modèle doit refuser de répondre plutôt que d'inventer.

---

## Étape 9 · Lui donner tes documents (bibliothèque locale)

Onglet **Bibliothèque**.

1. **Importer un document** : glisse un fichier `.txt`, `.md`, `.csv` ou colle le texte directement.
2. Clique **« Indexer localement »**.

✅ **Attendu** : le document apparaît dans le tableau avec son nombre d'extraits et son empreinte SHA-256.

3. Dans la colonne de droite, **« Tester la recherche (sans IA) »** : tape un mot-clé de ton document
   et clique **Chercher**.

✅ **Attendu** : les extraits pertinents s'affichent. **C'est exactement ce que le modèle recevra** —
rien de caché.

4. Retourne dans la Console : le bouton **« Contexte local »** en bas est actif. Pose une question sur
   le document avec ton profil `Assistant interne`.

✅ **Attendu** : la réponse cite tes documents (`[1] mon-fichier.md §2`).

> 📄 Les PDF ne sont pas encore décodés en local. Convertis-les d'abord :
> `brew install poppler` puis `pdftotext fichier.pdf fichier.txt`.

---

## Étape 10 · Vérifier la traçabilité

Onglet **Journal d'audit**.

✅ **Attendu** : une ligne par appel (route, compte, modèle, volumes, durée, adresse source).

À retenir : le **contenu** des prompts n'est jamais stocké, seulement leur taille. Un journal qui
contiendrait les prompts serait une fuite de plus.

---

## Étape 11 · Passer en accès réseau (depuis l'autre PC)

Jusqu'ici, seul le Mac peut se connecter. On ouvre maintenant au réseau local.

### 11.1 Ouvrir Ollama au réseau

```bash
launchctl setenv OLLAMA_HOST 0.0.0.0:11434
```

⚠️ **Puis quitte Ollama** (icône 🦙 → Quit) **et relance-le**. Sans ce redémarrage, rien ne change.

Vérifie :

```bash
curl -s http://$(hostname -s).local:11434/api/tags | head -c 120
```

### 11.2 Créer le fichier de configuration

```bash
cd ~/Documents/local-ai-management/app
cp .env.example .env.local
open -e .env.local          # ou : nano .env.local
```

Modifie **deux lignes** :

```ini
HOST=0.0.0.0
OLLAMA_URL=http://127.0.0.1:11434
```

Enregistre et ferme.

> `.env.local` n'est jamais versionné : il peut contenir des réglages personnels.

### 11.3 Construire et démarrer en mode production

```bash
npm run build      # compile l'interface (~2 s)
npm start          # un seul processus, un seul port
```

✅ **Attendu** dans le terminal :

```
🧠 Local AI Management
   Interface : http://<nom-de-ton-mac>.local:8787
   Écoute    : 0.0.0.0 (HTTP)
   Comptes   : 1 utilisateur(s)
```

### 11.4 Depuis l'autre PC

Dans le navigateur de l'autre PC : **`http://<nom-de-ton-mac>.local:8787`**

Le nom Bonjour est plus fiable qu'une IP : il ne change pas quand la box redistribue les adresses.

Si ça ne charge pas, dans l'ordre :

1. Le pare-feu : Réglages Système → Réseau → **Pare-feu** → Options → autoriser **node** entrant.
2. Le `.local` ne se résout pas → utilise l'IP : `ipconfig getifaddr en0` sur le Mac.
3. Réseau invités / isolation des clients sur la box → mets les deux machines sur le même Wi-Fi.

> Test intégré : onglet **Réseau & déploiement** → « Tester la connexion au moteur ». Il distingue
> « délai dépassé » (pare-feu/IP) de « hôte introuvable » (DNS).

---

## Étape 12 · Activer HTTPS

Dès que tu tapes un mot de passe à travers le Wi-Fi, il faut chiffrer.

```bash
node scripts/gen-cert.mjs
```

Ajoute au `.env.local` les deux lignes affichées :

```ini
TLS_CERT=/Users/TON_NOM/Documents/local-ai-management/app/tls/cert.pem
TLS_KEY=/Users/TON_NOM/Documents/local-ai-management/app/tls/key.pem
```

```bash
npm start
```

✅ **Attendu** : `https://<nom-de-ton-mac>.local:8787`.

Le navigateur avertit une première fois (« certificat non fiable ») : c'est normal pour un certificat
auto-signé. Pour le faire accepter proprement sur ce Mac :

```bash
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain tls/cert.pem
```

(Retrait : `sudo security remove-trusted-cert -d tls/cert.pem`.)

---

## Étape 13 · Donner accès aux autres personnes

Onglet **Utilisateurs** → **+ Créer un compte**.

1. Un identifiant par personne — **jamais** de compte partagé, sinon l'audit ne dit plus qui a fait quoi.
2. Rôle `utilisateur` : chat, profils, bibliothèque. Rôle `administrateur` : tout, y compris les comptes
   et le réseau.
3. Quotas par défaut : 300 appels et 600 000 caractères par jour (modifiable par personne).

✅ **Attendu** : la personne se connecte depuis son PC et ne voit **pas** les onglets Utilisateurs,
Audit, Sécurité ni Réseau.

En cas de doute : la liste **Sessions ouvertes** permet de révoquer un appareil immédiatement.
Changer un mot de passe ferme les sessions actives.

---

## Étape 14 · Rendre le service permanent

### 14.1 Empêcher la veille

Un Mac qui dort ne répond pas — c'est la cause n°1 des « ça marchait hier ».

```bash
sudo pmset -a sleep 0 disksleep 0
```

Sur un MacBook : garde-le branché, et Réglages → Batterie → active « Réveil pour accès réseau ».

### 14.2 Démarrage automatique

```bash
node scripts/install-service.mjs
```

✅ **Attendu** : `✔ LaunchAgent écrit` puis `✔ Service chargé et démarré`.

```bash
launchctl list | grep localai    # état
tail -f /tmp/local-ai.log        # journaux en direct
```

> Il démarre à l'ouverture de session. Pour un Mac dédié qui tourne sans session, voir
> [SERVEUR.md § 0.6](SERVEUR.md#06-démarrage-automatique-sur-mac) (LaunchDaemon).

### 14.3 Ollama au redémarrage

`launchctl setenv` est perdu au reboot. Pour le rendre permanent, le bloc `fr.ollama.lan.plist` est
fourni dans l'[onglet Réseau](SERVEUR.md#01-ollama-est-une-app-pas-un-service) — copie-colle, c'est fait.

---

## Étape 15 · Validation finale

```bash
cd ~/Documents/local-ai-management/app

npm run check:mac     # diagnostic du Mac (écoute, Bonjour, pare-feu, veille, certificat, mémoire)
npm run smoke         # 29 vérifications de sécurité de la passerelle
```

✅ **Attendu pour `smoke`** :

```
  ✅ refus sans jeton — HTTP 401          ✅ email masqué avant envoi
  ✅ cookie HttpOnly                     ✅ extraits injectés (RAG)
  ✅ un utilisateur simple ne gère pas les comptes — HTTP 403
  ✅ aucun contenu de prompt dans l'audit
🎉 Tous les garde-fous répondent.
```

Fais aussi le tour de l'onglet **Sécurité & données** : les sept voyants doivent être verts.

---

## Dépannage

| Symptôme | Cause | Solution |
|---|---|---|
| `node -v` < 22.5 | Node trop ancien | `brew upgrade node` |
| « Ollama hors ligne » dans l'interface | app quittée | relance Ollama (barre des menus) |
| L'autre PC ne charge rien | `HOST=127.0.0.1` | `HOST=0.0.0.0` dans `.env.local`, puis `npm start` |
| `.local` introuvable depuis l'autre PC | mDNS bloqué par la box | utilise l'IP (`ipconfig getifaddr en0`) et réserve-la dans la box |
| « Délai dépassé » sur le test moteur | pare-feu ou mauvaise IP | autoriser node dans le pare-feu macOS |
| Connexion refusée sur 11434 | Ollama non ouvert au LAN | `launchctl setenv` **puis relancer l'app** |
| Le port 8787 est déjà utilisé | ancien processus | `lsof -nP -iTCP:8787 -sTCP:LISTEN` puis `kill <pid>` |
| Réponses très lentes / `100% CPU` | modèle trop gros | `ollama ps`, descends d'un cran (14b → 7b → 3b) |
| Première réponse très lente | chargement du modèle | normal ; `OLLAMA_KEEP_ALIVE=30m` évite de recommencer |
| Déconnecté sans arrêt | HTTP vs HTTPS mélangés | utilise toujours la même adresse |
| Page blanche après mise à jour | build périmé | `npm run build` |

---

## Commandes de référence

```bash
# --- démarrer / arrêter -------------------------------------------------
npm run dev          # développement : passerelle + interface (2 ports)
npm start             # production : un seul port (après npm run build)
Ctrl+C                # arrêter

# --- utilitaires --------------------------------------------------------
npm run token         # affiche le jeton API (scripts, curl)
npm run smoke         # tests de sécurité
npm run check:mac     # diagnostic du Mac hôte
npm run build         # compile l'interface dans dist/

# --- HTTPS / service ----------------------------------------------------
node scripts/gen-cert.mjs          # certificat auto-signé
node scripts/install-service.mjs   # démarrage automatique

# --- Ollama -------------------------------------------------------------
ollama list           # modèles installés
ollama ps             # ce qui tourne, et GPU/CPU
ollama pull <modele>  # télécharger
ollama rm <modele>    # supprimer (libère de l'espace)
```

**Ports utilisés** : `11434` (Ollama) · `8787` (passerelle + interface en production) · `5173` (interface en développement).

**Où sont mes données** : `app/data/lia.db` (comptes, conversations, documents, audit).
Sauvegarde à froid : arrête le service, copie le dossier `data/`, relance.

**Appeler l'API sans interface** :

```bash
TOKEN=$(cd app && npm run -s token | grep -o '[A-Za-z0-9_-]\{32,\}')
curl http://<nom-du-mac>.local:8787/api/chat \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"model":"qwen2.5:7b","messages":[{"role":"user","content":"Bonjour"}]}'
```

---

## Les cinq règles à ne pas enfreindre

1. **Ne redirige jamais les ports 8787 ou 11434 sur ta box.** Pour l'accès à distance : Tailscale.
2. **Ollama n'a pas de mot de passe** : il ne doit jamais être joignable depuis Internet.
3. **Un compte par personne.** Un compte partagé rend l'audit inutile.
4. **HTTPS dès le premier mot de passe** saisi à travers le Wi-Fi.
5. **Sauvegarde `data/`** avant toute mise à jour. C'est là que vivent tes conversations.

---

## Et après

- **Recherche sémantique** : `ollama pull nomic-embed-text`, puis stockage des vecteurs en SQLite
  pour compléter la recherche par mots-clés.
- **Accès à distance** : Tailscale (aucun port ouvert, chiffrement de bout en bout).
- **Accès depuis le téléphone** : l'interface est déjà responsive ; même réseau, même URL.
- **Nouveaux modèles** : `ollama pull` puis rafraîchis l'onglet Modèles, aucun redémarrage nécessaire.
