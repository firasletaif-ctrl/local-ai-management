# Déploiement deux PC — Ollama sur le gros PC, interface depuis l'autre

> **Jamais installé ?** Le parcours guidé de bout en bout, sans rien sauter, est dans
> **[TUTO.md](TUTO.md)**. Ce fichier suppose l'application déjà installée et se concentre sur le réseau.
>
> **Hôte macOS ?** Commence par la [section macOS](#0-macos-le-gros-pc-est-un-mac) ci-dessous :
> elle remplace les étapes 1, 3, 4 et 6 pour un Mac. Le reste (principe, montages, Tailscale, dépannage)
> s'applique tel quel.
>
> ```bash
> npm run check:mac     # diagnostic : Ollama sur le LAN, Bonjour, pare-feu, veille, mémoire
> ```


Objectif : les modèles tournent sur la machine puissante (celle qui a le GPU), et tu utilises
l'interface depuis un portable ou un autre poste du réseau, **sans jamais exposer quoi que ce soit sur Internet**.

```
        ┌─────────────── PC « serveur » (GPU, gros CPU) ───────────────┐
        │                                                             │
        │   Ollama :11434  ◄──  Console+passerelle :8787               │
        │   (modèles)           (comptes, quotas, audit, RAG)          │
        └───────────────────────────────┬─────────────────────────────┘
                                        │ LAN / Wi-Fi / Tailscale
                              ┌─────────▼──────────┐
                              │ Autre PC : navigateur │
                              └────────────────────┘
```

Deux montages possibles. **Choisis le A** sauf raison particulière.

| | Où tourne la console | Avantages | Inconvénients |
|---|---|---|---|
| **A** | Sur le PC serveur | un seul point d'entrée, HTTPS simple, un seul `data/lia.db` | le serveur doit être allumé (normal) |
| **B** | Sur le PC client | la console ne consomme rien sur le serveur | deux endroits à maintenir, Ollama doit être exposé au LAN |


---

## 0. macOS : le gros PC est un Mac

Cinq différences par rapport à Linux, et elles comptent toutes.

### 0.1 Ollama est une **app**, pas un service

Tu l'as installée depuis `ollama.com/download`. Elle n'écoute que sur `127.0.0.1`, et **les variables
d'environnement de ton Terminal ne la concernent pas** : c'est launchd qui la lance.

```bash
# ouvrir Ollama au réseau local (agit sur l'environnement des apps lancées ensuite)
launchctl setenv OLLAMA_HOST 0.0.0.0:11434

# puis QUITTE Ollama (icône 🦙 dans la barre des menus → Quit) et RELANCE-le
curl http://$(hostname -s).local:11434/api/tags
```

`launchctl setenv` ne survit pas au redémarrage. Pour le rendre permanent, crée un LaunchAgent
(collé depuis l'onglet « Réseau & déploiement » de l'interface) :

```bash
cat > ~/Library/LaunchAgents/fr.ollama.lan.plist <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>fr.ollama.lan</string>
  <key>ProgramArguments</key>
  <array><string>/bin/sh</string><string>-c</string>
    <string>launchctl setenv OLLAMA_HOST 0.0.0.0:11434</string></array>
  <key>RunAtLoad</key><true/>
</dict></plist>
PLIST
launchctl load ~/Library/LaunchAgents/fr.ollama.lan.plist
```

Si tu préfères la version en ligne de commande (sans app, via Homebrew) :

```bash
brew install ollama
OLLAMA_HOST=0.0.0.0:11434 OLLAMA_KEEP_ALIVE=30m brew services start ollama
```

### 0.2 Utilise le nom Bonjour, pas l'IP

Un Mac s'annonce déjà sur le réseau :

```bash
scutil --get LocalHostName      # ex. mac-studio
# → http://mac-studio.local:8787 depuis l'autre PC
```

C'est stable (l'IP d'une box change), lisible, et l'interface l'affiche automatiquement en premier.
Le PC client doit simplement savoir résoudre `.local` : c'est natif sur macOS et iOS, fourni par
Bonjour sur Windows (souvent installé avec iTunes) et par `avahi-daemon` sur Linux.

Si `.local` ne se résout pas (routeur qui bloque le multicast), réserve l'IP du Mac dans la box :

```bash
ipconfig getifaddr en0      # Wi-Fi
ipconfig getifaddr en1      # Ethernet / adaptateur
```

### 0.3 Le pare-feu autorise des **applications**, pas des ports

Réglages Système → Réseau → Pare-feu → Options. Autorise « node » en entrant. En ligne de commande :

```bash
sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add "$(which node)"
sudo /usr/libexec/ApplicationFirewall/socketfilterfw --unblockapp "$(which node)"
```

⚠ Après une mise à jour de Node, le binaire change : macOS redemande l'autorisation. C'est normal.

### 0.4 La veille coupe tout

Un Mac qui dort ne répond pas. Sur un Mac mini/Studio de salon :

```bash
sudo pmset -a sleep 0 disksleep 0
# revenir en arrière : sudo pmset -a sleep 10 disksleep 10
```

Sur un MacBook : reste branché, et Réglages → Batterie → active « Réveil pour accès réseau ».
Ponctuellement, `caffeinate -s` empêche la veille tant que la commande tourne.

### 0.5 Mémoire unifiée : la vraie contrainte

Sur Apple Silicon, GPU et CPU partagent la RAM. C'est efficace, mais une fois dépassée, macOS échange
sur le SSD et tout s'effondre.

| Mémoire unifiée | Modèle raisonnable | Remarque |
|---|---|---|
| 8 Go | `llama3.2:3b` (Q4) | ~2 Go de modèle, garde de la marge pour le système |
| 16 Go | `qwen2.5:7b` (Q4) | le bon compromis français + code |
| 24–32 Go | `qwen2.5:14b` (Q4) | nettement meilleur, ~2× plus lent |
| 48 Go+ | `qwen2.5:32b` (Q4) | réservé aux Mac Studio / M* Pro-Max |

```bash
ollama ps        # ce qui tourne, et la répartition GPU/CPU
```

Si tu vois `100% CPU`, le modèle ne tient pas dans la mémoire graphique disponible : il faut descendre
d'un cran. `OLLAMA_KEEP_ALIVE=30m` évite de recharger le modèle entre deux questions.

### 0.6 Démarrage automatique sur Mac

```bash
node scripts/install-service.mjs
```

Crée `~/Library/LaunchAgents/fr.localai.console.plist` : l'application démarre à l'ouverture de
session, redémarre si elle tombe, et lit `.env.local`.

```bash
launchctl list | grep localai
tail -f /tmp/local-ai.log
```

> **Mac dédié (vrai serveur)** : un LaunchAgent ne démarre qu'après ouverture de session.
> Pour un Mac qui tourne écran éteint sans session, utilise un **LaunchDaemon** dans
> `/Library/LaunchDaemons/` (propriétaire `root:wheel`, permissions `644`) avec `RunAtLoad` et `KeepAlive`,
> et active la connexion automatique de l'utilisateur. Dans ce cas, place l'app dans
> `/usr/local/local-ai` et la base dans `/usr/local/local-ai/data`.

### 0.7 HTTPS sur Mac

```bash
node scripts/gen-cert.mjs        # couvre <nom>.local + l'IP + localhost
# .env.local : TLS_CERT=.../tls/cert.pem  TLS_KEY=.../tls/key.pem
npm start
```

Faire confiance au certificat sur ce Mac (une fois) :

```bash
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain app/tls/cert.pem
# retrait : sudo security remove-trusted-cert -d app/tls/cert.pem
```

Sur les autres PC, importe le même `cert.pem` (Trousseau sur macOS, `certutil` sur Windows,
`update-ca-certificates` sur Linux). Le port 443 étant réservé sur macOS, garde `8787` dans l'URL,
ou place Caddy devant l'application (voir section 8).

### 0.8 Vérifier que tout est bon

```bash
npm run check:mac
```

Le script vérifie : Ollama en écoute au-delà de la boucle locale, résolution du nom `.local`,
réponse sur `/api/tags`, présence d'un certificat valide, veille système, mémoire disponible et
adéquation des modèles installés à la mémoire unifiée.

---

## Étape 0 — les deux PC se voient

Sur le PC serveur :

```bash
hostname -I          # Linux : donne l'IP, ex. 192.168.1.50
ipconfig             # Windows
ipconfig getifaddr en0   # macOS
```

Depuis l'autre PC :

```bash
ping 192.168.1.50
```

Si le ping échoue : réseaux Wi-Fi différents, « isolation des clients » sur la box, ou pare-feu trop strict.
Règle ça **avant** d'aller plus loin.

> Astuce IP fixe : réserve l'adresse du serveur dans l'interface de la box (bail DHCP statique).
> Une IP qui change casse les favoris et les certificats.

---

## Étape 1 — Ollama sur le PC serveur

Ollama n'écoute que sur `127.0.0.1` par défaut : depuis l'autre PC, il est invisible. Il faut l'ouvrir **au LAN**.

### Linux (service systemd)

```bash
sudo systemctl edit ollama
```

```ini
[Service]
Environment="OLLAMA_HOST=0.0.0.0:11434"
# Garde les modèles en mémoire plus longtemps (utile en usage partagé) :
Environment="OLLAMA_KEEP_ALIVE=30m"
```

```bash
sudo systemctl restart ollama
curl http://127.0.0.1:11434/api/tags      # doit répondre
```

### macOS (app Ollama)

Résumé — détail complet en [section 0.1](#01-ollama-est-une-app-pas-un-service) :

```bash
launchctl setenv OLLAMA_HOST 0.0.0.0:11434
# puis quitte l'app Ollama (barre des menus) et relance-la
```

### Windows

Panneau Paramètres → variables d'environnement → variable utilisateur `OLLAMA_HOST = 0.0.0.0:11434`,
puis quitte Ollama (icône de la barre des tâches) et relance-le.

### Vérification depuis l'autre PC

```bash
curl http://192.168.1.50:11434/api/tags
```

Si ça échoue : le pare-feu du serveur bloque. Ouvre **uniquement** le port 11434 vers ton LAN.

```bash
# Linux (ufw)
sudo ufw allow from 192.168.0.0/16 to any port 11434 proto tcp
# Windows (PowerShell admin)
New-NetFirewallRule -DisplayName "Ollama LAN" -Direction Inbound -LocalPort 11434 -Protocol TCP -Action Allow -Profile Private
# macOS : Réglages → Réseau → Pare-feu → Autoriser Ollama
```

> ⚠ **Ollama n'a pas de mot de passe.** Quiconque atteint le port 11434 utilise ton GPU sans limite.
> Ne l'ouvre jamais sur Internet, et si tu dois sortir de chez toi, passe par Tailscale (étape 6).

### Choisir les modèles

```bash
ollama pull qwen2.5:7b          # ~4,7 Go — bon en français et en code
ollama pull qwen2.5-coder:7b    # ~4,7 Go — code
ollama pull mistral:7b          # ~4,1 Go — français natif
ollama pull llama3.2:3b         # ~2 Go  — rapide, pour les questions courtes
ollama pull nomic-embed-text    # ~274 Mo — embeddings (étape future)
ollama ps                       # ce qui est chargé en mémoire
```

Règle pratique : un modèle 7B en Q4 tient dans ~8 Go de VRAM/RAM. Au-delà, ça déborde sur le CPU et
la vitesse s'effondre. `ollama ps` indique la répartition CPU/GPU de ce qui tourne.

---

## Étape 2 — l'application sur le PC serveur (montage A)

```bash
git clone <ton-dépôt> local-ai-management
cd local-ai-management/app
npm ci
npm run build
```

Crée `app/.env.local` :

```bash
HOST=0.0.0.0                 # écoute sur le réseau (sinon seul le serveur y accède)
PORT=8787
OLLAMA_URL=http://127.0.0.1:11434
ALLOWED_ORIGINS=http://192.168.1.50:8787,https://192.168.1.50:8787
# LAN_ONLY=1 par défaut : CORS et cookies limités aux adresses privées
```

Démarre :

```bash
npm start
```

Le terminal affiche l'adresse à utiliser :

```
🧠 Local AI Management
   Interface : http://<ip-du-serveur>:8787
   Écoute    : 0.0.0.0 (HTTP)
   Comptes   : aucun → configuration au premier accès
```

### Premier accès et compte administrateur

1. Ouvre l'interface **depuis le PC serveur** : `http://127.0.0.1:8787`.
2. L'écran « Première configuration » s'affiche : crée ton compte admin.
   (Le premier compte ne peut être créé que depuis la machine elle-même — évite qu'un voisin de réseau
   s'approprie l'installation pendant les 30 secondes qui suivent le démarrage.)
3. Depuis l'autre PC : `http://192.168.1.50:8787` → tu arrives sur l'écran de connexion.
4. Onglet **Utilisateurs** : crée un compte par personne, avec des quotas.

Si tu préfères un mot de passe administrateur posé en ligne de commande avant le premier accès,
tu peux aussi utiliser le jeton API (`npm run token`) puis créer les comptes depuis l'interface.

---

## Étape 3 — HTTPS (recommandé dès que tu saisis un mot de passe)

En HTTP simple sur le Wi-Fi, un mot de passe peut être intercepté. Deux options.

### Option 1 — certificat auto-signé (zéro dépendance)

```bash
cd app
node scripts/gen-cert.mjs 192.168.1.50
```

Le script couvre l'IP, `localhost` et le nom de machine. Ajoute à `.env.local` :

```bash
TLS_CERT=/chemin/absolu/app/tls/cert.pem
TLS_KEY=/chemin/absolu/app/tls/key.pem
```

```bash
npm start      # affiche maintenant https://192.168.1.50:8787
```

Au premier accès, le navigateur avertit (« certificat non fiable ») : c'est normal pour un certificat
auto-signé. Tu peux :
- accepter une fois par navigateur (suffisant sur un LAN de confiance) ;
- ou installer `app/tls/cert.pem` comme autorité de confiance sur les PC clients (plus propre) :
  - Linux : `sudo cp cert.pem /usr/local/share/ca-certificates/local-ai.crt && sudo update-ca-certificates`
  - macOS : Trousseau → Système → glisser `cert.pem` → « Toujours approuver »
  - Windows : double-clic → Installer → « Autorités de certification racines de confiance »

Les cookies de session passent automatiquement en `Secure` quand HTTPS est actif.

### Option 2 — nom de domaine local + vrai certificat

Si tu as un nom de domaine, `mkcert` ou un reverse-proxy (Caddy/Nginx) avec un certificat Let's Encrypt
via DNS-01 fonctionne aussi, mais garde l'écoute **sur le LAN uniquement**.

---

## Étape 4 — démarrage automatique

### Linux (systemd)

```bash
cd app
sudo node scripts/install-service.mjs
```

Le script crée `/etc/systemd/system/local-ai.service`, l'active au boot et applique un durcissement
(`ProtectSystem`, `ProtectHome`, `NoNewPrivileges`).

```bash
systemctl status local-ai
journalctl -u local-ai -f
sudo systemctl restart local-ai
```

> Place l'application dans `/opt/local-ai` plutôt que dans `/home/...` : avec `ProtectHome=read-only`,
> un service ne peut pas lire les dossiers personnels.

### macOS (launchd)

```bash
node scripts/install-service.mjs     # génère et charge le LaunchAgent
```

### Windows

Le plus simple : **nssm** (`nssm install LocalAI "C:\Program Files\nodejs\node.exe" "C:\local-ai\app\server.mjs"`),
ou le Planificateur de tâches avec « Au démarrage » et « Exécuter même si l'utilisateur est déconnecté ».

---

## Étape 5 — montage B (console sur l'autre PC)

Utile si tu veux que le PC client garde l'historique et les documents, et que le serveur ne fasse **que** l'inférence.

Sur le PC client :

```bash
cd app
OLLAMA_URL=http://192.168.1.50:11434 \
HOST=127.0.0.1 \
ALLOWED_ORIGINS=http://127.0.0.1:8787 \
npm start
```

Puis `http://127.0.0.1:8787` en local sur ce PC.

Attention : dans ce montage, la base `data/lia.db` est sur le client. L'audit et les quotas ne protègent
que ce client, pas l'accès direct à Ollama. Si plusieurs personnes utilisent le système, reste en montage A.

---

## Étape 6 — accès hors du domicile : Tailscale

**Ne redirige jamais les ports 8787/11434 sur ta box.** Utilise un réseau privé chiffré :

```bash
# sur le serveur et sur chaque PC client
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
tailscale status
```

Tu obtiens un nom stable, par exemple `gros-pc.tailXXXX.ts.net` :

- interface : `https://gros-pc.tailXXXX.ts.net:8787`
- Ollama : `http://gros-pc.tailXXXX.ts.net:11434`

Aucun port ouvert sur la box, trafic chiffré de bout en bout, et Tailscale te donne en prime un
certificat TLS valide (`tailscale cert`) si tu veux éviter l'auto-signé.

---

## Étape 7 — vérifier

```bash
cd app
npm run smoke        # 27 vérifications : auth, sessions, rôles, CORS, masquage, RAG, audit, réseau
```

Et dans l'interface, onglet **Réseau & déploiement** :

- « Écoute sur 0.0.0.0 » → accessible depuis le réseau ;
- « HTTPS actif » ;
- **Tester la connexion au moteur** : tu peux essayer `http://192.168.1.50:11434` avant de changer
  la configuration, et voir immédiatement si c'est un problème de pare-feu, d'IP ou de port.

---

## Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| « Site inaccessible » depuis l'autre PC | `HOST=127.0.0.1` ou pare-feu | `HOST=0.0.0.0` + règle pare-feu |
| Connexion refusée sur 11434 | Ollama pas ouvert au LAN | `OLLAMA_HOST=0.0.0.0:11434` puis redémarrage |
| Test moteur : « Délai dépassé » | IP fausse ou pare-feu | `ping`, puis règle ufw/pare-feu Windows |
| « Hôte introuvable » | Nom DNS non résolu | utilise l'IP directement |
| L'interface se connecte puis se déconnecte | cookie bloqué (HTTP vs HTTPS) | utilise la même scheme partout, ou HTTPS |
| « Authentification requise » en boucle | cookies désactivés, ou IP changée avec `ALLOWED_ORIGINS` figé | vérifie l'origine exacte dans les DevTools |
| Images de modèles lentes | modèle trop gros pour la VRAM | `ollama ps` puis essaie un 7B ou un 3B |
| Sessions perdues à chaque redémarrage | `data/` non persistant (conteneur) | monte un volume sur `app/data` |
| Page blanche après mise à jour | build ancien | `npm run build` puis relance |

---

## Sauvegarde et restauration

L'essentiel tient dans `app/data/lia.db` (plus `lia.db-wal`). À froid :

```bash
sudo systemctl stop local-ai
cp -a app/data app/data.sauvegarde-$(date +%F)
sudo systemctl start local-ai
```

Pour une sauvegarde à chaud sans arrêter le service :

```bash
sqlite3 app/data/lia.db ".backup '/tmp/lia-$(date +%F).db'"
```

Configure aussi `ollama list` de côté : la liste des modèles facilite une réinstallation.
