#!/usr/bin/env bash
# Étape 3 : générer les secrets (à lancer dans le dossier SERVEUR, sans sudo).
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p secrets
[[ -f secrets/mariadb_root.txt ]] || openssl rand -base64 32 | tr -d '\n' > secrets/mariadb_root.txt
[[ -f secrets/mariadb_api.txt  ]] || openssl rand -base64 32 | tr -d '\n' > secrets/mariadb_api.txt
if [[ ! -f garage/garage.toml ]]; then
  sed -e "0,/A_REMPLACER/s//$(openssl rand -hex 32)/" \
      -e "0,/A_REMPLACER/s//$(openssl rand -base64 32 | tr -d '/+=')/" \
      garage/garage.toml.example > garage/garage.toml
fi
[[ -f .env ]] || cp .env.example .env
echo "Secrets prêts. Édite maintenant .env (domaines et e-mail)."
