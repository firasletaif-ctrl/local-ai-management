# Accéder à ton IA depuis l'extérieur

Tu veux utiliser ton IA quand tu n'es pas chez toi : hôtel, bureau, 4G, chez des amis.

**Le réflexe à éviter** : ouvrir un port sur ta box. C'est ce que font tous les tutoriels, et c'est
aussi la façon la plus rapide de retrouver ton Mac scanné par des robots en quelques heures.

Trois méthodes, de la meilleure à la moins bonne.

| | Méthode | Sécurité | Effort | Qui peut y accéder |
|---|---|---|---|---|
| 🥇 | **Tailscale** (VPN privé) | ⭐⭐⭐⭐⭐ aucun port ouvert | 10 min, une fois | Toi + les appareils que tu invites |
| 🥈 | **Tunnel Cloudflare** | ⭐⭐⭐⭐ aucun port ouvert, HTTPS public | 20 min | N'importe qui ayant l'URL (+ mot de passe) |
| 🥉 | **Redirection de port** | ⭐⭐ port exposé à Internet | 15 min | Le monde entier, tant que le mot de passe tient |

> 👉 **Va sur Tailscale.** C'est gratuit pour un usage personnel, ça couvre téléphone + PC portable +
> tablette, et ton IA reste **invisible** depuis Internet.

---

## 1. Tailscale — la méthode recommandée

### Le principe en une image

Ton Mac et ton téléphone rejoignent un **réseau privé chiffré** qui n'existe que pour toi.
Ils se parlent comme s'ils étaient sur le même Wi-Fi, même à 800 km. Aucun port n'est ouvert sur ta box.

```
     Ton téléphone (4G)                    Ton Mac (à la maison)
            │                                      │
            └──────── réseau Tailscale ────────────┘
                 (chiffré, privé, invisible
                  depuis Internet)
```

### Étape 1 — Sur le Mac

```bash
brew install --cask tailscale
open -a Tailscale
```

Connecte-toi (compte Google, Apple, GitHub ou e-mail — c'est gratuit). L'icône Tailscale apparaît
dans la barre des menus, marquée **Connected**.

> Sans Homebrew : [tailscale.com/download/mac](https://tailscale.com/download/mac), ou l'app Mac App Store.

### Étape 2 — Sur ton téléphone / PC portable

Installe Tailscale depuis l'App Store / Play Store / tailscale.com, et connecte-toi avec
**le même compte**. C'est tout.

### Étape 3 — Trouver l'adresse

Sur le Mac :

```bash
tailscale status
```

Tu obtiens ton nom de machine et son adresse privée `100.x.y.z`. L'onglet **Réseau & déploiement**
de l'interface affiche aussi cette adresse automatiquement, dans la carte **« Accès depuis l'extérieur »** :

```
✅ Tailscale connecté — 2 appareil(s) en ligne
   Depuis ton téléphone ou un autre PC : http://mac-studio.tail1234.ts.net:8787
```

### Étape 4 — Utiliser ton IA

Sur ton téléphone, ouvre cette URL dans le navigateur. Tu tombes sur l'écran de connexion de ton
application, tu saisis ton identifiant habituel. **Rien d'autre à configurer.**

Tu peux même l'ajouter à l'écran d'accueil de ton téléphone (Safari → Partager → « Sur l'écran d'accueil ») :
elle s'ouvre comme une appli.

### Points d'attention

- **Le Mac doit rester allumé et éveillé** : `sudo pmset -a sleep 0 disksleep 0`.
- **Nom stable** : le nom `<machine>.<tailnet>.ts.net` ne change jamais, contrairement à une IP.
- **HTTPS** : Tailscale fournit un certificat valide (`tailscale cert`) si l'avertissement du
  certificat auto-signé te gêne. Sinon, garde le certificat auto-signé : le trafic est déjà chiffré par Tailscale.
- **Retirer un appareil** : tableau de bord Tailscale → Machines → Remove. Utile si tu perds un téléphone.

### Partager avec quelqu'un (sans lui faire installer Tailscale)

```bash
tailscale funnel --bg 8787     # ⚠ rend l'application publique sur Internet
tailscale funnel --bg off      # pour couper
```

`funnel` expose **réellement** ton app sur Internet, en HTTPS. Réserve-le à un partage temporaire,
avec un compte dédié et des quotas bas. Pour inviter durablement quelqu'un, préfère
[le partage de nœud Tailscale](https://tailscale.com/kb/1084/sharing) (il installe Tailscale, mais
ton Mac reste privé).

---

## 2. Tunnel Cloudflare — si tu veux une vraie adresse web

Utile si tu dois donner accès à quelqu'un qui n'installera pas Tailscale, ou si tu veux une URL du type
`https://ia.mondomaine.fr`. Toujours **aucun port ouvert** sur ta box.

```bash
brew install cloudflared
cloudflared tunnel login                 # ouvre le navigateur, autorise ton domaine
cloudflared tunnel create mon-ia
cloudflared tunnel route dns mon-ia ia.mondomaine.fr
cloudflared tunnel run --url http://localhost:8787 mon-ia
```

Il te faut un nom de domaine chez Cloudflare (≈ 10 €/an). Ensuite, l'URL est publique : **protège-la**.

### Les trois protections à activer ensemble

1. **Compte administrateur unique et solide** dans l'application (onglet Utilisateurs).
2. **Quotas bas** pour tous les comptes (30 appels/jour suffisent largement en déplacement).
3. **Cloudflare Access** — filtre avant même d'atteindre ton Mac :

```bash
cloudflared tunnel route dns mon-ia ia.mondomaine.fr
# puis dans le tableau de bord Cloudflare : Zero Trust → Access → Applications
#   → « ia.mondomaine.fr », politique : e-mail autorisé uniquement
```

Avec Access, un visiteur non autorisé ne voit jamais ta page de connexion. C'est la seule façon
raisonnable d'exposer l'application publiquement.

---

## 3. Redirection de port — pourquoi je te le déconseille

Techniquement : box → NAT → `192.168.1.50:8787`, plus un DNS dynamique (DuckDNS, No-IP) puisque
ton IP publique change.

Pourquoi c'est mauvais :

- Un scan automatisé trouve ton port **en quelques heures**, et essaie des mots de passe en continu.
- Ton mot de passe devient l'unique rempart. Une fuite, et quelqu'un consomme ton GPU (ou lit tes documents).
- **Ne redirige jamais le port 11434 (Ollama)** : il n'a aucun mot de passe. Ce serait une porte ouverte.

Si tu y tiens vraiment : HTTPS obligatoire, quota à 20 appels/jour, et surveille le **Journal d'audit**
(onglet Audit) pour repérer les tentatives.

---

## 4. Vérifier que tout est bien fermé

Depuis ton téléphone, **en 4G (pas en Wi-Fi)** :

| Test | Résultat attendu |
|---|---|
| `http://<ton-ip-publique>:8787` | **ne répond pas** — c'est bon signe |
| `http://<ton-ip-publique>:11434` | **ne répond pas** — indispensable |
| Tailscale **activé** → `http://<nom>.ts.net:8787` | ta page de connexion s'affiche |

Trouve ton IP publique sur [ifconfig.me](https://ifconfig.me) depuis ta box. Si elle répond sur 8787,
c'est que quelque chose est mal fermé : vérifie les redirections de port et l'UPnP de la box
(désactive l'UPnP, il ouvre des ports tout seul).

---

## 5. Sur le Mac, avant de partir

```bash
sudo pmset -a sleep 0 disksleep 0     # le Mac ne dort jamais
node scripts/install-service.mjs      # l'app démarre au boot
tailscale status                      # Tailscale est connecté
```

Et vérifie que **l'écran de veille ne coupe pas le Wi-Fi** : Réglages → Économiseur d'énergie.

> Un MacBook sur batterie qui se met en veille = IA injoignable. Laisse-le branché.

---

## 6. Récapitulatif

```bash
# Installation (une fois)
brew install --cask tailscale
open -a Tailscale                      # connecte-toi, même compte partout

# Depuis n'importe où
# → http://<nom-de-ton-mac>.<tailnet>.ts.net:8787
# → identifiant + mot de passe de l'application
```

**Trois choses à ne jamais faire :**
1. Ouvrir le port **11434** (Ollama n'a pas de mot de passe).
2. Laisser l'**UPnP** activé sur la box.
3. Utiliser le même mot de passe ailleurs que sur ton IA.

---

## Dépannage

| Symptôme | Cause | Solution |
|---|---|---|
| `tailscale status` : « stopped » | app déconnectée | ouvre l'app Tailscale, reconnecte-toi |
| Le téléphone ne charge rien | appareil pas sur le même compte | vérifie que tu es sur le **même** compte Tailscale |
| Ça marche à la maison, pas en 4G | Mac en veille | `sudo pmset -a sleep 0` |
| « Certificat non fiable » | certificat auto-signé | normal ; accepte une fois, ou `tailscale cert` |
| Le nom `.ts.net` ne répond pas | MagicDNS désactivé | tableau de bord Tailscale → DNS → activer MagicDNS |
| Session perdue en changeant de réseau | cookie lié à l'origine | utilise toujours la même URL (`https://` et même nom) |
| L'IP publique répond sur 8787 | port ouvert | supprime la redirection, désactive l'UPnP |
