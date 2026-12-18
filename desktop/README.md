# App des postes FDJ Events

Application Windows (Electron + React) installée sur les PC des tournées. Elle affiche scènes, médias et séquences sur le 2e écran (TV, projecteur), y compris sans connexion internet.

## Ce que fait cette première version
- **Enrôlement du poste** : un Admin crée le poste dans le portail web (onglet Postes) et donne le code `XXXX-XXXX-XXXX` à saisir au premier lancement. Le poste reçoit un secret qui reste dans le coffre chiffré de Windows (DPAPI).
- **Connexion** : e-mail + mot de passe + code de l'application d'authentification (TOTP). Première connexion : QR code à scanner puis choix du mot de passe. Les comptes qui n'ont que des passkeys doivent ajouter une application TOTP depuis le portail.
- **Médiathèque** : les médias **publiés** dans le portail sont téléchargés automatiquement (au démarrage, chaque minute et au retour sur la fenêtre), vérifiés (SHA-256) et stockés **chiffrés** (AES-256) sur le disque. Ce qui est dépublié est effacé du poste.
- **Hors ligne** : sans réseau, l'app démarre sur le contenu déjà synchronisé (jusqu'à 30 jours après la dernière connexion réussie) et retente la connexion chaque minute.
- **Diffusion** : fenêtre de sortie plein écran sur le 2e écran (scène 1920×1080 avec bandes noires si besoin), fondu entre deux contenus, vidéo en boucle ou non, lecture/pause, position, volume, sons (jingles) par-dessus l'image, bouton **Noir**. Un seul écran : la sortie s'ouvre en fenêtre pour préparer.
- **Scènes de l'équipe** : les scènes d'un Admin sont enregistrées sur le VPS (privées jusqu'à « Publier », file d'envoi si hors ligne). Les postes reçoivent les scènes publiées à la synchro ; un User ne les modifie pas mais peut en faire sa copie personnelle.
- **Mises à jour automatiques** : voir plus bas.
- **Création** (ex-« Thématiques » de l'ancienne app) : plateau de vignettes de Créations (scènes faites avec les médias) en catalogues (onglets). **Séquences** : même grille, chaque séquence enchaîne des Créations (clic = lancer, double-clic = ouvrir ; on ajoute une Création en cliquant sa vignette). Les Admins renomment un onglet au double-clic et en ajoutent avec « + » (partagé sur tous les postes). Une case contient une scène ou une séquence (clic = lancer). Clic = à l'antenne, double-clic = modifier, glisser = ranger (sur une case ou sur l'onglet d'un autre catalogue).
- **Scènes par couches** : un fond (couleur, image ou vidéo), puis des images (PNG transparents), vidéos et textes sans fond posés dessus. Déplacement et taille à la souris sur l'aperçu 16:9, aimantation sur les bords et les centres (Alt pour la couper), liste des couches (masquer, verrouiller, monter, descendre, glisser), opacité, plein écran, annuler/rétablir (Ctrl+Z / Ctrl+Y), enregistrement automatique. Les textes de la 0.2 sont convertis en scènes au premier lancement.
- **Séquences** (playlists) : les Admins les préparent et les publient (scènes et médias suivent) ; un User les lance telles quelles ou en fait « sa version », l'original restant dans le catalogue. Enchaînement de scènes et de médias (durée par image/scène, vidéos jusqu'à la fin), boucle, précédent/suivant.
- **Admins et Super Admins** : voient aussi les médias privés (tag Publié / Privé) et gèrent la médiathèque depuis l'app : **Ajouter des médias** (envoyés privés), **Publier**, **Dépublier**, **Supprimer**. Les Users ne voient que le publié. Les envois passent par une file visible (progression, vitesse, temps restant, enregistrement sur le serveur, échecs avec la raison, Réessayer, Annuler) ; un indicateur dans la barre du haut reste visible depuis les autres onglets.
- Scènes et séquences sont propres à chaque utilisateur sur le poste, et chiffrés.
- **Poste révoqué** dans le portail : à la connexion suivante, l'app efface tout le contenu local et redemande un code.

Raccourcis : `Échap` = noir, `Espace` = lecture/pause, flèches = séquence précédent/suivant (dans l'éditeur, elles déplacent l'élément choisi ; `Maj` = 10 px), `Suppr` = supprimer l'élément, `Ctrl+D` = dupliquer.

## Développement
```
npm ci
npm run typecheck
npm test
npm run demarrer          # compile puis lance l'app
npm run paquet:windows    # installateur .exe dans release/ (sous Windows)
```
L'installateur Windows est aussi fabriqué par GitHub Actions (onglet Actions, « App des postes (Windows) », artefact à télécharger).

### Publier une nouvelle version
1. Monter `version` dans `package.json`, merger : GitHub Actions fabrique `FDJ-Events-x.y.z-installation.exe`.
2. Dans le portail (Super Admin), onglet « Versions de l'app » : déposer le .exe, puis « Publier ».
3. Chaque poste installe la version au lancement suivant, tout seul, puis redémarre. Une app déjà ouverte affiche un bandeau : installation à la fermeture, ou tout de suite sur « Mettre à jour maintenant ».

Le flux est servi par l'API du serveur du poste (`/mises-a-jour/latest.yml`, electron-updater « generic »). Test hors installateur : `FDJ_MAJ_DEV=1` (lit `dev-app-update.yml`, Windows seulement).

Variables utiles en développement : `FDJ_DOSSIER_DONNEES` (dossier de profil séparé), `FDJ_COFFRE_EN_CLAIR=1` (Linux sans trousseau, jamais en tournée).

## Organisation
- `src/main/` : processus principal (session et jetons, coffre, cache chiffré, protocole `fdj-media://`, fenêtre de sortie, lecteur de playlist).
- `src/preload/` : ponts limités entre les pages et le processus principal (les pages n'ont ni Node ni les jetons).
- `src/renderer/` : console (React) et page de sortie.

## À venir
Jeux (Illiko, roue, compteur, chrono, tirages, coffre-fort… en modules PixiJS), signature de l'installateur, calibrage de l'écran de sortie (décalage, modes de l'ancienne app).
