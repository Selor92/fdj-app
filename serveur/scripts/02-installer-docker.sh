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

# Journaux Docker limités en taille
cat > /etc/docker/daemon.json <<CONF
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }
CONF
systemctl restart docker
usermod -aG docker "$UTILISATEUR"
docker version --format 'Docker {{.Server.Version}}'
docker compose version
echo "Déconnecte-toi puis reconnecte-toi pour que $UTILISATEUR utilise docker sans sudo."
