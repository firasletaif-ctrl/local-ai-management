#!/bin/bash
# Recrée local-ai-management.zip (archive prête à télécharger et dézipper).
set -e
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
TMP="$(mktemp -d)"
DEST="$TMP/local-ai-management"
mkdir -p "$DEST"

tar -cf - \
  --exclude='./.git' \
  --exclude='app/node_modules' \
  --exclude='app/dist' \
  --exclude='app/data' \
  --exclude='app/tls' \
  --exclude='app/.env.local' \
  --exclude='./local-ai-management.zip' \
  . | tar -xf - -C "$DEST"

rm -f "$ROOT/local-ai-management.zip"
(cd "$TMP" && zip -qr "$ROOT/local-ai-management.zip" local-ai-management -x "*.DS_Store")
rm -rf "$TMP"

echo "OK  $ROOT/local-ai-management.zip ($(du -h "$ROOT/local-ai-management.zip" | cut -f1))"
echo "    Contient install-mac.command : lance-le apres dezippage."
