#!/usr/bin/env bash
# Étape 3 : générer les secrets (à lancer dans le dossier serveur, sans sudo).
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p secrets
[[ -f secrets/mariadb_root.txt ]] || openssl rand -base64 32 | tr -d '\n' > secrets/mariadb_root.txt
[[ -f secrets/mariadb_api.txt  ]] || openssl rand -base64 32 | tr -d '\n' > secrets/mariadb_api.txt
# API : clé de signature des jetons et clé de chiffrement des secrets MFA (32 octets).
[[ -f secrets/api_jwt.txt ]]         || openssl rand -base64 48 | tr -d '\n' > secrets/api_jwt.txt
[[ -f secrets/api_chiffrement.txt ]] || openssl rand -base64 32 | tr -d '\n' > secrets/api_chiffrement.txt
# Secret S3 de l'API : rempli à l'étape 5 bis (vide en attendant).
[[ -f secrets/s3_secret.txt ]]       || : > secrets/s3_secret.txt
if [[ ! -f garage/garage.toml ]]; then
  sed -e "0,/A_REMPLACER/s//$(openssl rand -hex 32)/" \
      -e "0,/A_REMPLACER/s//$(openssl rand -base64 32 | tr -d '/+=')/" \
      garage/garage.toml.example > garage/garage.toml
fi
[[ -f .env ]] || cp .env.example .env
# Ajoute les variables apparues depuis la première exécution, sans toucher aux valeurs existantes.
grep -q '^S3_CLE_ID=' .env || echo 'S3_CLE_ID=' >> .env
grep -q '^FDJ_UID=' .env || echo "FDJ_UID=$(id -u)" >> .env
grep -q '^FDJ_GID=' .env || echo "FDJ_GID=$(id -g)" >> .env
echo "Secrets prêts. Édite maintenant .env (domaines et e-mail)."
