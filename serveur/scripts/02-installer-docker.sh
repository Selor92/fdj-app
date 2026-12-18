#!/usr/bin/env bash
# Étape 2 : installer Docker Engine + Compose depuis le dépôt officiel Docker.
# Usage : sudo bash 02-installer-docker.sh fdj
set -euo pipefail
UTILISATEUR="${1:-fdj}"
[[ $EUID -eq 0 ]] || { echo "Lancer avec sudo."; exit 1; }

install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# Le disque système ne fait que 20 Go : toutes les données Docker (images, volumes
# MariaDB et Garage) vont sur le second disque monté sur $DATA.
DATA="${DATA:-/mnt/data}"
mountpoint -q "$DATA" || { echo "$DATA n'est pas monté, arrêt."; exit 1; }
grep -qs " $DATA " /etc/fstab || { echo "$DATA absent de /etc/fstab : il ne sera pas remonté au redémarrage, arrêt."; exit 1; }
install -d -m 710 "$DATA/docker"

systemctl stop docker docker.socket
cat > /etc/docker/daemon.json <<CONF
{
  "data-root": "$DATA/docker",
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "3" }
}
CONF
# Docker attend que le disque de données soit monté avant de démarrer
install -d /etc/systemd/system/docker.service.d
cat > /etc/systemd/system/docker.service.d/data.conf <<CONF
[Unit]
RequiresMountsFor=$DATA
CONF
systemctl daemon-reload
rm -rf /var/lib/docker
systemctl start docker
echo "Dossier des données Docker : $(docker info --format '{{.DockerRootDir}}')"
usermod -aG docker "$UTILISATEUR"
docker version --format 'Docker {{.Server.Version}}'
docker compose version
echo "Déconnecte-toi puis reconnecte-toi pour que $UTILISATEUR utilise docker sans sudo."
