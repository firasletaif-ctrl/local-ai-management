#!/bin/bash
# ============================================================
#  Installation automatique — Local AI Management (macOS)
#  Double-clique sur ce fichier, puis suis les instructions.
# ============================================================
set -u
cd "$(dirname "$0")" || exit 1

HERE="$(pwd)"
BLUE='\033[1;36m'; GREEN='\033[1;32m'; RED='\033[1;31m'; DIM='\033[2m'; NC='\033[0m'
say()  { printf "${BLUE}▸ %s${NC}\n" "$*"; }
ok()   { printf "${GREEN}✔ %s${NC}\n" "$*"; }
fail() { printf "${RED}✘ %s${NC}\n" "$*"; }
dim()  { printf "${DIM}   %s${NC}\n" "$*"; }

printf "\n${BLUE}━━━  Local AI Management — installation  ━━━${NC}\n\n"

# --- 1. Node ---
say "Vérification de Node.js…"
if ! command -v node >/dev/null 2>&1; then
  fail "Node.js n'est pas installé."
  dim "Télécharge la version LTS sur https://nodejs.org (gros bouton vert),"
  dim "installe-la, puis relance ce fichier."
  open "https://nodejs.org/fr/download" 2>/dev/null
  printf "\nAppuie sur Entrée pour fermer…"; read -r _
  exit 1
fi
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
NODE_MINOR=$(node -p 'process.versions.node.split(".")[1]')
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 5 ]; }; then
  fail "Node.js $(node -v) est trop ancien (il faut 22.5 ou plus)."
  dim "Dans le Terminal :  brew upgrade node   —   ou réinstalle depuis nodejs.org"
  open "https://nodejs.org/fr/download" 2>/dev/null
  printf "\nAppuie sur Entrée pour fermer…"; read -r _
  exit 1
fi
ok "Node.js $(node -v)"

# --- 2. Ollama ---
say "Vérification d'Ollama…"
if ! command -v ollama >/dev/null 2>&1; then
  fail "Ollama n'est pas installé."
  dim "Télécharge-le sur https://ollama.com/download (fichier pour Mac),"
  dim "glisse-le dans Applications, puis relance ce fichier."
  open "https://ollama.com/download" 2>/dev/null
  printf "\nAppuie sur Entrée pour fermer…"; read -r _
  exit 1
fi
if ! curl -s -m 3 http://127.0.0.1:11434/api/version >/dev/null 2>&1; then
  say "Ollama ne répond pas — tentative de démarrage…"
  open -a Ollama 2>/dev/null || true
  for i in $(seq 1 20); do
    curl -s -m 2 http://127.0.0.1:11434/api/version >/dev/null 2>&1 && break
    sleep 1
  done
  if ! curl -s -m 3 http://127.0.0.1:11434/api/version >/dev/null 2>&1; then
    fail "Ollama ne démarre pas. Lance l'application Ollama (barre des menus) puis relance ce fichier."
    printf "\nAppuie sur Entrée pour fermer…"; read -r _
    exit 1
  fi
fi
ok "Ollama répond ($(curl -s http://127.0.0.1:11434/api/version | sed 's/.*"version":"\([^"]*\)".*/\1/'))"

# --- 3. Modèle ---
say "Vérification d'un modèle…"
HAVE_MODEL=$(curl -s http://127.0.0.1:11434/api/tags | grep -c '"name"' || true)
if [ "${HAVE_MODEL:-0}" -eq 0 ]; then
  MEM_GB=$(sysctl -n hw.memsize | awk '{printf "%d", $1/1073741824}')
  if [ "$MEM_GB" -le 10 ]; then MODEL="llama3.2:3b"; else MODEL="qwen2.5:7b"; fi
  say "Aucun modèle installé. Téléchargement de $MODEL (${MEM_GB} Go détectés)…"
  dim "C'est long (2 à 5 Go). Laisse tourner."
  ollama pull "$MODEL" || { fail "Le téléchargement a échoué. Vérifie ta connexion et relance."; printf "\nEntrée…"; read -r _; exit 1; }
fi
ok "Modèle disponible"

# --- 4. Dépendances ---
say "Installation des dépendances de l'application…"
if [ ! -d "node_modules" ]; then
  npm install --no-fund --no-audit || { fail "npm install a échoué."; printf "\nEntrée…"; read -r _; exit 1; }
fi
ok "Dépendances installées"

# --- 5. Configuration réseau ---
say "Configuration du fichier .env.local…"
if [ ! -f ".env.local" ]; then
  cp .env.example .env.local
fi
if grep -q '^HOST=127.0.0.1' .env.local; then
  /usr/bin/sed -i '' 's/^HOST=127.0.0.1/HOST=0.0.0.0/' .env.local
  ok "HOST=0.0.0.0 : accessible depuis les autres PC du réseau"
else
  ok ".env.local déjà configuré"
fi

# --- 6. Certificat HTTPS ---
if [ ! -f "tls/cert.pem" ]; then
  say "Création d'un certificat HTTPS…"
  node scripts/gen-cert.mjs >/dev/null 2>&1 && {
    grep -q '^TLS_CERT=' .env.local || {
      printf '\nTLS_CERT=%s/tls/cert.pem\nTLS_KEY=%s/tls/key.pem\n' "$HERE" "$HERE" >> .env.local
    }
    ok "HTTPS activé (certificat auto-signé)"
  } || dim "Certificat non créé (pas bloquant), on continue en HTTP."
fi

# --- 7. Build ---
say "Compilation de l'interface…"
npm run build >/tmp/localai-build.log 2>&1 && ok "Interface compilée" || { fail "La compilation a échoué — voir /tmp/localai-build.log"; printf "\nEntrée…"; read -r _; exit 1; }

# --- 8. Démarrage ---
BONJOUR="$(scutil --get LocalHostName 2>/dev/null || hostname -s).local"
printf "\n${GREEN}━━━  Installation terminée  ━━━${NC}\n\n"
printf "  Sur ce Mac      : ${BLUE}http://127.0.0.1:8787${NC}\n"
printf "  Depuis l'autre PC : ${BLUE}https://%s:8787${NC}\n\n" "$BONJOUR"
dim "La première fois, crée ton compte administrateur sur cette page."
dim "Pour arrêter : Ctrl+C dans cette fenêtre."
printf "\n"

# --- 9. Lancement + ouverture du navigateur ---
( sleep 4; open "http://127.0.0.1:8787" ) &
exec npm start
