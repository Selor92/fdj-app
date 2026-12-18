#!/usr/bin/env bash
# Sauvegarde chiffrée (restic) : dump MariaDB + données Garage, envoyées hors du VPS.
# Config attendue dans /etc/fdj-sauvegarde.env (chmod 600) :
#   RESTIC_REPOSITORY=s3:https://<endpoint>/<bucket>/fdj
#   RESTIC_PASSWORD=<phrase longue, à garder AUSSI hors du serveur>
#   AWS_ACCESS_KEY_ID=...  AWS_SECRET_ACCESS_KEY=...
# Lancement quotidien via cron :  15 3 * * *  root /opt/fdj/serveur/scripts/sauvegarde.sh
set -euo pipefail
set -a; . /etc/fdj-sauvegarde.env; set +a
DIR=/opt/fdj/serveur
DUMP=/mnt/data/sauvegardes
mkdir -p "$DUMP"; chmod 700 "$DUMP"

cd "$DIR"
docker compose exec -T mariadb sh -c \
  'mariadb-dump -uroot -p"$(cat /run/secrets/mariadb_root)" --single-transaction --routines --events --all-databases' \
  | gzip > "$DUMP/mariadb.sql.gz"

GARAGE_VOLS=$(docker volume inspect -f '{{.Mountpoint}}' fdj_garage_meta fdj_garage_data)
restic backup --tag fdj "$DUMP" $GARAGE_VOLS "$DIR/.env" "$DIR/secrets" "$DIR/garage/garage.toml"
restic forget --tag fdj --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
restic check --read-data-subset=1/20
