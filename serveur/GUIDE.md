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

## 6. Sauvegardes chiffrées
Les sauvegardes partent **hors du VPS** (ex. Infomaniak Swiss Backup en S3, ou tout stockage S3) et sont chiffrées par restic avant envoi.
```
sudo apt-get install -y restic
sudo nano /etc/fdj-sauvegarde.env && sudo chmod 600 /etc/fdj-sauvegarde.env   # voir l'en-tête de scripts/sauvegarde.sh
sudo bash -c 'set -a; . /etc/fdj-sauvegarde.env; restic init'
sudo /opt/fdj/serveur/scripts/sauvegarde.sh       # premier essai manuel
echo '15 3 * * * root /opt/fdj/serveur/scripts/sauvegarde.sh >> /var/log/fdj-sauvegarde.log 2>&1' | sudo tee /etc/cron.d/fdj-sauvegarde
```
**La phrase RESTIC_PASSWORD doit aussi être conservée hors du serveur** : sans elle, les sauvegardes sont illisibles.
Tester une restauration une fois : `restic snapshots` puis `restic restore latest --target /tmp/test-restore`.

## Ce qui vient ensuite
- Étape 2 : API Node.js/TypeScript (comptes Super Admin / Admin / User, MFA, enrôlement des postes), branchée dans `docker-compose.yml` et le `Caddyfile` (lignes déjà prévues en commentaire).
- Plus tard : supervision (alertes disque, certificats, sauvegardes).
