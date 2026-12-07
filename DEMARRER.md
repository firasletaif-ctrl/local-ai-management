# DÉMARRER — la version simple

> Si tu ne lis qu'une page, lis celle-ci. Aucun mot compliqué.


---

## 0. Où je télécharge l'appli ? (la question piège)

**Ce n'est pas un fichier `.dmg` comme WhatsApp ou Chrome.** C'est un dossier de code.
Mais il est déjà prêt : il y a un **fichier ZIP** à télécharger.

### Le plus simple sur Mac

| Étape | Ce que tu fais |
|---|---|
| 1️⃣ | Télécharge **`local-ai-management.zip`** (bouton de téléchargement du dépôt, ou l'archive fournie) |
| 2️⃣ | **Dézippe-le** (double-clic) → un dossier `local-ai-management` apparaît dans Téléchargements |
| 3️⃣ | Glisse ce dossier dans **Documents** (pour ne pas le perdre) |
| 4️⃣ | **Double-clique sur `install-mac.command`** dans ce dossier |
| 5️⃣ | Si macOS dit *« impossible d'ouvrir, développeur non identifié »* : **clic droit** sur le fichier → **Ouvrir** → **Ouvrir** |
| 6️⃣ | Le Terminal s'ouvre et fait tout : il vérifie Node, Ollama, télécharge le modèle, installe, compile, et ouvre ton navigateur |

> Le script s'occupe de tout. Il te dit en rouge si quelque chose manque (Node ou Ollama) et
> ouvre la page de téléchargement correspondante.

### Si tu préfères la ligne de commande

```bash
cd ~/Documents
git clone https://github.com/firasletaif-ctrl/local-ai-management.git
cd local-ai-management/app
npm install
npm run dev
```

### Et si je n'ai pas Node ni Ollama ?

Le script le détecte et te le dira. Installe-les d'abord :

- **Node** → [nodejs.org](https://nodejs.org) (gros bouton vert **LTS**)
- **Ollama** → [ollama.com/download](https://ollama.com/download) → glisse dans Applications → lance-le

Puis **relance `install-mac.command`**. C'est tout.

---

## 1. C'est quoi, ce truc ?

Tu as **3 choses** :

| Ce que c'est | Image | Où |
|---|---|---|
| **Ollama** | Le **moteur** de la voiture. Il fait tourner l'IA. | Sur ton Mac |
| **Ton appli** (ce dépôt) | Le **tableau de bord** : qui a le droit de conduire, combien de carburant, le journal de bord | Sur ton Mac |
| **Ton autre PC** | Le **passager** qui regarde par la vitre : il ouvre une page web et discute avec l'IA | Sur ton 2ᵉ PC |

**Pourquoi une appli entre les deux ?** Parce qu'Ollama est **muet et sans serrure** : n'importe qui sur ton Wi-Fi pourrait l'utiliser. L'appli met une **serrure** (compte + mot de passe), un **compteur** (quotas) et un **cahier** (historique). C'est tout.

---

## 2. Ce que tu dois installer (une seule fois)

Sur le Mac :

1. **Node.js** → va sur [nodejs.org](https://nodejs.org), prends le gros bouton vert **LTS**. Clique, clique, installe.
2. **Ollama** → va sur [ollama.com/download](https://ollama.com/download), télécharge le fichier Mac, ouvre-le, glisse l'icône dans Applications, lance-la.
3. **Un modèle** (le cerveau de l'IA). Ouvre le **Terminal** (⌘ + espace → tape « Terminal » → Entrée) et copie ceci :

```bash
ollama pull qwen2.5:7b
```

C'est long (≈ 5 Go). C'est normal. Ça télécharge une seule fois.

> Ton Mac a **8 Go** de mémoire ? Tape plutôt `ollama pull llama3.2:3b` (plus petit, ≈ 2 Go).

---

## 3. Installer l'appli (une seule fois)

Toujours dans le Terminal, copie-colle **ligne par ligne**. Attends que chaque ligne finisse avant la suivante.

```bash
cd ~/Documents
git clone <URL-DE-TON-DÉPÔT> local-ai-management
cd local-ai-management/app
npm install
```

> « `git` n'existe pas » ? Télécharge l'archive ZIP du dépôt, décompresse-la dans Documents, puis fais juste `cd ~/Documents/local-ai-management/app` et `npm install`.

---

## 4. Démarrer (tous les jours)

```bash
cd ~/Documents/local-ai-management/app
npm run dev
```

Le Terminal affiche des lignes. **Laisse-le ouvert.** Il ne doit jamais être fermé tant que tu utilises l'appli.

Puis, sur **ce Mac** : ouvre ton navigateur sur

### 👉 http://127.0.0.1:5173

---

## 5. Créer ton compte

La page te demande de créer un compte. Choisis :

- **Identifiant** : ton prénom, par exemple `firas`
- **Mot de passe** : au moins 8 caractères

Clique **Créer le compte et entrer**. Tu es dedans.

---

## 6. Utiliser l'IA

1. En haut, choisis ton modèle (`qwen2.5:7b`).
2. Dans le grand cadre en bas, écris ta question.
3. Appuie sur **Entrée**.

Le texte s'écrit **tout seul, mot après mot**. C'est bon signe, ça veut dire que ça marche. 🎉

---

## 7. Depuis ton autre PC

C'est la seule partie un peu technique. **3 lignes** dans le Terminal du Mac :

```bash
cd ~/Documents/local-ai-management/app
cp .env.example .env.local
open -e .env.local
```

Une fenêtre s'ouvre. Cherche la ligne `HOST=127.0.0.1` et remplace-la par :

```
HOST=0.0.0.0
```

Enregistre (⌘+S), ferme la fenêtre. Puis dans le Terminal :

```bash
npm run build
npm start
```

Le Terminal affiche une adresse du genre `http://ton-mac.local:8787`.

**Sur ton autre PC**, tape cette adresse dans le navigateur. Tu retombes sur l'écran de connexion : identifie-toi avec le même compte. ✅

### Si ça ne s'ouvre pas

Fais ces 2 vérifications, dans cet ordre :

1. **Sur le Mac** : Réglages Système → Réseau → **Pare-feu** → Options → autorise **node**.
2. **Sur l'autre PC** : si `ton-mac.local` ne marche pas, remplace-le par l'adresse IP.
   Sur le Mac, tape `ipconfig getifaddr en0` dans le Terminal, ça donne un truc comme `192.168.1.50`.
   Sur l'autre PC, tape donc `http://192.168.1.50:8787`.

---

## 8. Les 4 boutons que tu vas vraiment utiliser

| Onglet | À quoi ça sert |
|---|---|
| **Console** | Discuter avec l'IA |
| **Bibliothèque** | Lui donner tes documents (txt, md) pour qu'elle réponde avec **tes** infos |
| **Utilisateurs** | Donner un compte à ta famille / tes collègues, avec une limite par jour |
| **Réseau & déploiement** | Vérifier que l'autre PC peut se connecter, et copier les bonnes commandes |

---

## 9. En cas de problème

| Ce que tu vois | Ce qu'il faut faire |
|---|---|
| « Ollama hors ligne » dans l'appli | Lance l'appli **Ollama** (barre des menus en haut) |
| L'autre PC n'affiche rien | Refais l'étape 7, et vérifie le **pare-feu** (point 1 ci-dessus) |
| Le Terminal dit « port déjà utilisé » | Ferme l'ancienne fenêtre du Terminal, ou redémarre le Mac |
| C'est très lent | Ton modèle est trop gros : essaie `llama3.2:3b` |
| La première réponse est lente | Normal, le modèle se charge en mémoire. Les suivantes sont rapides |

---

## 10. Où sont mes données ?

Un seul fichier, sur ton Mac : `app/data/lia.db`.

- Personne d'autre n'y a accès.
- **Rien ne part sur Internet.** (Sauf quand tu télécharges un modèle avec `ollama pull`, c'est volontaire.)
- Pour sauvegarder : copie ce fichier sur un disque externe.

---

## 10 bis. Y accéder quand je ne suis pas chez moi

Installe **Tailscale** (gratuit) sur le Mac **et** sur ton téléphone, connectés au même compte.

```bash
brew install --cask tailscale
open -a Tailscale
```

Puis, depuis n'importe où : ouvre `http://<nom-de-ton-mac>.<ton-tailnet>.ts.net:8787`.
L'adresse exacte s'affiche dans l'onglet **Réseau & déploiement** de l'appli.

> ⚠️ Ne JAMAIS ouvrir un port sur ta box pour ça. Détails : [EXTERIEUR.md](EXTERIEUR.md).

---

## 11. Une seule règle d'or

> ⚠️ **Ne jamais ouvrir les ports 8787 ou 11434 sur ta box Internet.**

Ça, c'est pour les pros. Si un jour tu veux y accéder depuis l'extérieur (hôtel, bureau), on installe **Tailscale** — c'est gratuit et ça prend 2 minutes. Demande-le-moi.

---

## Récapitulatif à retenir

```
Ollama          = le moteur (sur le Mac)
Ton appli       = le tableau de bord avec la serrure (sur le Mac)
http://127.0.0.1:5173          = pour toi, sur le Mac
http://ton-mac.local:8787      = pour les autres PC du réseau
npm run dev     = démarrer en travaillant
npm start       = démarrer pour de vrai
```

C'est tout. Le reste (`TUTO.md`, `SERVEUR.md`) est là si un jour tu veux les détails.
