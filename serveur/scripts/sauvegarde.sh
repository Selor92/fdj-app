#!/usr/bin/env bash
# Sauvegarde chiffrée (restic) : dump MariaDB + données Garage, envoyées vers chaque NAS
# configuré dans /etc/fdj-sauvegarde/*.env (un fichier par destination, chmod 600) :
#   RESTIC_REPOSITORY=sftp:nas-anthony:/fdj-backup/restic   (alias défini dans /root/.ssh/config)
#   RESTIC_PASSWORD=<phrase longue, propre à ce dépôt, conservée AUSSI hors du serveur>
# Un NAS injoignable n'empêche pas l'envoi vers les autres ; le script sort en erreur
# si au moins une destination a échoué (visible dans /var/log/fdj-sauvegarde.log).
# Lancement quotidien via cron :  15 3 * * *  root bash /opt/fdj/serveur/scripts/sauvegarde.sh
set -uo pipefail

DIR=/opt/fdj/serveur
DUMP=/mnt/data/sauvegardes
CONF_DIR=/etc/fdj-sauvegarde

exec 9>/run/fdj-sauvegarde.lock
flock -n 9 || { echo "Une sauvegarde tourne déjà, arrêt."; exit 1; }

log() { echo "$(date '+%F %T') $*"; }

mkdir -p "$DUMP"; chmod 700 "$DUMP"
cd "$DIR"
log "Dump MariaDB"
if ! docker compose exec -T mariadb sh -c \
  'mariadb-dump -uroot -p"$(cat /run/secrets/mariadb_root)" --single-transaction --routines --events --all-databases' \
  | gzip > "$DUMP/mariadb.sql.gz.tmp"; then
  log "ERREUR : dump MariaDB échoué, sauvegarde annulée."; exit 1
fi
mv "$DUMP/mariadb.sql.gz.tmp" "$DUMP/mariadb.sql.gz"

mapfile -t GARAGE_VOLS < <(docker volume inspect -f '{{.Mountpoint}}' fdj_garage_meta fdj_garage_data)
SOURCES=("$DUMP" "${GARAGE_VOLS[@]}" "$DIR/.env" "$DIR/secrets" "$DIR/garage/garage.toml")

ECHECS=()
shopt -s nullglob
CONFS=("$CONF_DIR"/*.env)
[[ ${#CONFS[@]} -gt 0 ]] || { log "ERREUR : aucune destination dans $CONF_DIR"; exit 1; }

for conf in "${CONFS[@]}"; do
  nom=$(basename "$conf" .env)
  log "== Destination $nom"
  # Sous-shell hors de tout "if" : sinon bash ignorerait set -e
  (
    set -e
    set -a; . "$conf"; set +a
    restic backup --tag fdj --host fdjevents "${SOURCES[@]}"
    restic forget --tag fdj --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune
    if [[ $(date +%u) -eq 7 ]]; then
      restic check --read-data-subset=1/20   # le dimanche : relit 5 % des données
    else
      restic check
    fi
  )
  if [[ $? -eq 0 ]]; then
    log "OK : $nom"
  else
    log "ERREUR : $nom"; ECHECS+=("$nom")
  fi
done

if [[ ${#ECHECS[@]} -gt 0 ]]; then
  log "Sauvegarde incomplète, échec pour : ${ECHECS[*]}"; exit 1
fi
log "Sauvegarde terminée sur toutes les destinations."
