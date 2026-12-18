# Guide : mise en place du socle serveur FDJ (VPS Infomaniak)

VPS : Ubuntu 26.04 LTS, nommé `fdjevents`. Hypothèse à confirmer : accès SSH par clé avec l'utilisateur initial (`ubuntu`).
Disques : système 20 Go (`/`), données 250 Go (`/mnt/data`).
Durée estimée : 45 minutes. Chaque étape se vérifie avant de passer à la suivante.

## 0. Avant de commencer (Manager Infomaniak + DNS)
1. Dans le Manager Infomaniak, pare-feu du VPS : autoriser **22, 80, 443 (TCP) et 443 (UDP)**. Le pare-feu Infomaniak s'ajoute à celui du serveur.
2. Dans la zone DNS du domaine, créer deux enregistrements **A** (et **AAAA** si IPv6) vers le VPS (IPv4 `200.234.81.99`, IPv6 `2001:1600:18:211::226`) :
   - `fdjevents.tonylejuez.com` : URL principale (API, puis portail)
   - `medias.fdjevents.tonylejuez.com` : stockage des médias
3. Vérifier depuis ton PC : `nslookup fdjevents.tonylejuez.com` et `nslookup medias.fdjevents.tonylejuez.com` doivent renvoyer l'IP du VPS.

## 1. Sécuriser le serveur
Se connecter au VPS et récupérer le dépôt dans `/opt/fdj` :
```
ssh ubuntu@200.234.81.99
sudo apt-get update && sudo apt-get install -y git
sudo git clone https://github.com/Selor92/fdj-app.git /opt/fdj
sudo bash /opt/fdj/serveur/scripts/01-securiser-vps.sh fdj
```
Le script crée l'utilisateur `fdj` (sudo, même clé SSH), interdit root et les mots de passe en SSH, active le pare-feu UFW, fail2ban et les mises à jour de sécurité automatiques.

**Important :** ne ferme pas ta session. Ouvre un second terminal et teste `ssh fdj@200.234.81.99` puis `sudo -v`. Si ça échoue, corrige depuis la première session.

## 2. Installer Docker
```
sudo bash /opt/fdj/serveur/scripts/02-installer-docker.sh fdj
sudo chown -R fdj:fdj /opt/fdj
exit   # puis se reconnecter en fdj
```
Le script place toutes les données Docker sur le second disque (`/mnt/data/docker`), car le disque système ne fait que 20 Go. Il s'arrête si `/mnt/data` n'est pas monté ou absent de `/etc/fstab`.

Vérification : `docker run --rm hello-world`, puis `docker info --format '{{.DockerRootDir}}'` doit afficher `/mnt/data/docker`.

Note : Docker contourne UFW pour les ports publiés. C'est pour ça que seul Caddy publie des ports (80/443) ; MariaDB et Garage restent sur un réseau interne.

## 3. Secrets et configuration
```
cd /opt/fdj/serveur
bash scripts/03-preparer-secrets.sh
nano .env          # domaines déjà remplis, renseigner EMAIL_ACME
```
Les mots de passe sont générés dans `secrets/` (lisibles par `fdj` seulement). **Copie-les dans ton gestionnaire de mots de passe.**

## 4. Démarrer les services
```
docker compose up -d
docker compose ps        # les 3 services doivent être "running" / "healthy"
curl https://fdjevents.tonylejuez.com/sante   # doit répondre "ok" avec un certificat valide
```
Caddy obtient seul les certificats HTTPS (Let's Encrypt) au premier appel.

## 5. Initialiser le stockage des médias (Garage)
```
alias garage='docker compose exec garage /garage'
garage status                                   # noter l'ID du nœud
garage layout assign -z dc1 -c 180G <ID_NOEUD>  # disque de 250 Go : on laisse de la marge au système et à MariaDB
garage layout apply --version 1
garage bucket create fdj-medias
garage key create fdj-api                       # noter Key ID et Secret : pour l'API
garage bucket allow --read --write --owner fdj-medias --key fdj-api
```

## 6. Sauvegardes chiffrées vers les deux NAS Synology
Chaque nuit, le VPS envoie une sauvegarde chiffrée (restic, en SFTP) vers **deux NAS** : celui d'Anthony (`nas-anthony`) et celui du client (`nas-client`). Chaque NAS a son propre dépôt et sa propre phrase de chiffrement : le propriétaire d'un NAS ne peut pas lire les données sans elle. Si un NAS est injoignable, l'autre reçoit quand même sa sauvegarde.

### 6a. Sur le VPS : clé SSH dédiée (une seule, utilisée pour les deux NAS)
```
sudo apt-get install -y restic
sudo ssh-keygen -t ed25519 -N "" -C "fdj-backup@fdjevents" -f /root/.ssh/fdj_backup
sudo cat /root/.ssh/fdj_backup.pub     # à copier sur chaque NAS (étape 6b)
```

### 6a bis. Rejoindre le VPN NetBird (pour le NAS d'Anthony)
Le NAS d'Anthony (`nas-maison`, IP NetBird `100.125.223.191`) n'est joignable que par le VPN NetBird `net.selordesign.com`.
1. Dashboard NetBird : créer une Setup Key à usage unique, groupe automatique `sauvegarde`.
2. Sur le VPS (taper la clé soi-même, ne pas la partager) :
```
curl -fsSL https://pkgs.netbird.io/install.sh | sh
sudo netbird up --management-url https://net.selordesign.com --setup-key <CLÉ>
netbird status
```
3. Dashboard > Peers : désactiver l'expiration de connexion du nouveau peer.
4. Dashboard > Access Control : politique `sauvegarde` → `NAS`, TCP 22 uniquement, unidirectionnelle (ne pas élargir `serveurs`).
5. Test : `nc -zv 100.125.223.191 22` doit répondre « succeeded ».

### 6b. Sur chaque Synology
1. Panneau de configuration > Services de fichiers > FTP : activer **SFTP** (noter le port).
2. Panneau de configuration > Utilisateur > Avancé : activer le **service d'accueil utilisateur** (dossier `homes`).
3. Créer un dossier partagé `fdj-backup`, puis un utilisateur `fdj-backup` avec lecture/écriture sur ce dossier uniquement, et le droit à l'application SFTP.
4. Déposer la clé publique dans `homes/fdj-backup/.ssh/authorized_keys`. Synology refuse la clé si les droits sont trop ouverts : `homes/fdj-backup` en 755 au plus, `.ssh` en 700, `authorized_keys` en 600.

   Pièges rencontrés sur le NAS d'Anthony (à refaire pour le NAS du client) :
   - Créer `.ssh` et `authorized_keys` **en étant connecté en SFTP avec `fdj-backup`** (mot de passe, temporairement), pour qu'ils appartiennent bien à ce compte. Créés via File Station par un admin, ils ont le mauvais propriétaire et la clé est ignorée.
   - DSM met des droits trop larges sur le dossier d'accueil. Les corriger avec une tâche planifiée ponctuelle lancée en **root** (Panneau de configuration > Planificateur de tâches > Script défini par l'utilisateur) : `chmod 755 /volume1/homes/fdj-backup && chmod 700 /volume1/homes/fdj-backup/.ssh && chmod 600 /volume1/homes/fdj-backup/.ssh/authorized_keys`.
5. NAS d'Anthony : rien à ouvrir sur la box, l'accès passe par NetBird (le pare-feu DSM autorise déjà `100.125.0.0/16`). Pour un NAS hors NetBird : rediriger le port SFTP sur la box (port externe non standard) et utiliser un DDNS (`xxx.synology.me`).

### 6c. Sur le VPS : déclarer les deux NAS
```
sudo install -m 600 /opt/fdj/serveur/sauvegarde/ssh_config.example /root/.ssh/config   # ou l'ajouter au fichier existant
sudo nano /root/.ssh/config          # nas-anthony est déjà rempli ; nas-client plus tard
# Enregistrer l'empreinte de chaque NAS (comparer avec celle affichée dans le Synology si possible)
sudo ssh -o StrictHostKeyChecking=accept-new nas-anthony exit
# sudo ssh -o StrictHostKeyChecking=accept-new nas-client exit   # quand le NAS du client sera prêt
```
Le compte `fdj-backup` est limité au SFTP : `ssh nas-anthony exit` échoue normalement. Tester plutôt avec `echo ls | sudo sftp -b - nas-anthony`, qui doit lister les dossiers partagés.

### 6d. Créer les dépôts restic
```
sudo install -d -m 700 /etc/fdj-sauvegarde
for nas in nas-anthony; do   # ajouter nas-client quand il sera prêt
  sudo install -m 600 /opt/fdj/serveur/sauvegarde/destination.env.example /etc/fdj-sauvegarde/$nas.env
  sudo sed -i "s/nas-anthony/$nas/; s#A_REMPLACER#$(openssl rand -base64 32)#" /etc/fdj-sauvegarde/$nas.env
done
sudo cat /etc/fdj-sauvegarde/*.env     # COPIER les deux phrases dans le gestionnaire de mots de passe
for nas in nas-anthony; do   # ajouter nas-client quand il sera prêt
  sudo bash -c "set -a; . /etc/fdj-sauvegarde/$nas.env; restic init"
done
```
Si le dossier partagé ne s'appelle pas `fdj-backup`, corriger le chemin dans chaque fichier `.env`.

### 6e. Premier essai et planification
```
sudo bash /opt/fdj/serveur/scripts/sauvegarde.sh
echo '15 3 * * * root bash /opt/fdj/serveur/scripts/sauvegarde.sh >> /var/log/fdj-sauvegarde.log 2>&1' | sudo tee /etc/cron.d/fdj-sauvegarde
```
Tester une restauration une fois par NAS :
`sudo bash -c 'set -a; . /etc/fdj-sauvegarde/nas-anthony.env; restic snapshots; restic restore latest --target /mnt/data/test-restore'`

## 7. Démarrer l'API
L'API gère les comptes, la double authentification, les postes desktop et le journal d'audit.
```
cd /opt/fdj/serveur
git -C /opt/fdj pull
bash scripts/03-preparer-secrets.sh      # ajoute les nouveaux secrets de l'API, ne touche pas aux anciens
docker compose exec garage /garage key info fdj-api --show-secret   # affiche Key ID et Secret key
nano .env                                # coller le Key ID après S3_CLE_ID=
nano secrets/s3_secret.txt               # coller le Secret key (une seule ligne)
docker compose up -d --build
docker compose restart caddy             # recharge le Caddyfile qui envoie maintenant tout vers l'API
docker compose ps                        # api doit être "healthy"
curl https://fdjevents.tonylejuez.com/sante/detail   # {"base":"ok","stockage":"ok"}
```
Copie aussi `secrets/api_jwt.txt` et `secrets/api_chiffrement.txt` dans ton gestionnaire de mots de passe : sans la clé de chiffrement, les doubles authentifications déjà configurées seraient à refaire.

Créer le premier Super Admin (le mot de passe temporaire s'affiche une seule fois) :
```
docker compose exec api node dist/cli.js creer-super-admin ton-email@exemple.fr "Ton Nom"
```
Ouvre ensuite **https://fdjevents.tonylejuez.com** dans ton navigateur : connecte-toi avec ce mot de passe temporaire, scanne le QR code avec ton application d'authentification, puis choisis ton mot de passe. Le portail permet ensuite de créer les comptes, les postes desktop et de consulter le journal.

Conseil : ajoute une passkey dans « Mon compte » en plus de l'application, pour ne pas être bloqué si tu perds ton téléphone. En dernier recours : `docker compose exec api node dist/cli.js reinitialiser-mfa ton-email@exemple.fr`.

Mise à jour de l'API par la suite : `git -C /opt/fdj pull` puis `docker compose up -d --build` dans `/opt/fdj/serveur`.

## Ce qui vient ensuite
- App desktop (Electron) : enrôlement du poste avec le code donné par le portail, connexion des Users.
- Plus tard : supervision (alertes disque, certificats, sauvegardes).
