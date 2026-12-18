#!/usr/bin/env bash
# Étape 1 : sécuriser un VPS Ubuntu 26.04 LTS neuf.
# Usage (en tant qu'utilisateur initial avec sudo) : sudo bash 01-securiser-vps.sh fdj
# Prérequis : tu te connectes déjà au VPS avec ta clé SSH (pas de mot de passe).
set -euo pipefail

NOUVEL_UTILISATEUR="${1:-fdj}"
UTILISATEUR_INITIAL="${SUDO_USER:-root}"

[[ $EUID -eq 0 ]] || { echo "Lancer avec sudo."; exit 1; }

echo "== Mises à jour système"
apt-get update && DEBIAN_FRONTEND=noninteractive apt-get -y full-upgrade
DEBIAN_FRONTEND=noninteractive apt-get -y install ufw fail2ban python3-systemd unattended-upgrades ca-certificates curl

echo "== Utilisateur non-root : $NOUVEL_UTILISATEUR"
if ! id "$NOUVEL_UTILISATEUR" &>/dev/null; then
  adduser --disabled-password --gecos "" "$NOUVEL_UTILISATEUR"
fi
usermod -aG sudo "$NOUVEL_UTILISATEUR"
SRC_KEYS="$(getent passwd "$UTILISATEUR_INITIAL" | cut -d: -f6)/.ssh/authorized_keys"
install -d -m 700 -o "$NOUVEL_UTILISATEUR" -g "$NOUVEL_UTILISATEUR" "/home/$NOUVEL_UTILISATEUR/.ssh"
install -m 600 -o "$NOUVEL_UTILISATEUR" -g "$NOUVEL_UTILISATEUR" "$SRC_KEYS" "/home/$NOUVEL_UTILISATEUR/.ssh/authorized_keys"
echo "   -> Définis un mot de passe sudo pour $NOUVEL_UTILISATEUR :"
passwd "$NOUVEL_UTILISATEUR"

echo "== SSH : clés uniquement, pas de root"
cat > /etc/ssh/sshd_config.d/10-fdj.conf <<CONF
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
MaxAuthTries 3
X11Forwarding no
AllowUsers $NOUVEL_UTILISATEUR $UTILISATEUR_INITIAL
CONF
sshd -t
systemctl reload ssh

echo "== Pare-feu : SSH, HTTP, HTTPS"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo "== fail2ban (SSH)"
cat > /etc/fail2ban/jail.d/sshd.local <<CONF
[sshd]
enabled = true
backend = systemd
maxretry = 5
bantime = 1h
CONF
systemctl enable --now fail2ban
systemctl restart fail2ban

echo "== Mises à jour de sécurité automatiques"
dpkg-reconfigure -f noninteractive unattended-upgrades

echo
echo "TERMINÉ. Avant de fermer cette session, ouvre un NOUVEAU terminal et teste :"
echo "   ssh $NOUVEL_UTILISATEUR@200.234.81.99   puis   sudo -v"
echo "Si ça marche, tu pourras retirer $UTILISATEUR_INITIAL de AllowUsers dans /etc/ssh/sshd_config.d/10-fdj.conf."
