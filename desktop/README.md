# App des postes FDJ Events

Application Windows (Electron + React) installée sur les PC des tournées. Elle affiche médias, textes et playlists sur le 2e écran (TV, projecteur), y compris sans connexion internet.

## Ce que fait cette première version
- **Enrôlement du poste** : un Admin crée le poste dans le portail web (onglet Postes) et donne le code `XXXX-XXXX-XXXX` à saisir au premier lancement. Le poste reçoit un secret qui reste dans le coffre chiffré de Windows (DPAPI).
- **Connexion** : e-mail + mot de passe + code de l'application d'authentification (TOTP). Première connexion : QR code à scanner puis choix du mot de passe. Les comptes qui n'ont que des passkeys doivent ajouter une application TOTP depuis le portail.
- **Médiathèque** : les médias **publiés** dans le portail sont téléchargés automatiquement (au démarrage, chaque minute et au retour sur la fenêtre), vérifiés (SHA-256) et stockés **chiffrés** (AES-256) sur le disque. Ce qui est dépublié est effacé du poste.
- **Hors ligne** : sans réseau, l'app démarre sur le contenu déjà synchronisé (jusqu'à 30 jours après la dernière connexion réussie) et retente la connexion chaque minute.
- **Diffusion** : fenêtre de sortie plein écran sur le 2e écran (scène 1920×1080 avec bandes noires si besoin), fondu entre deux contenus, vidéo en boucle ou non, lecture/pause, position, volume, sons (jingles) par-dessus l'image, bouton **Noir**. Un seul écran : la sortie s'ouvre en fenêtre pour préparer.
- **Outil texte** : texte multi-ligne, police, taille, couleurs, alignement, position, gras/italique/ombre, sur fond uni ou sur une image/vidéo de la médiathèque (composite), avec aperçu exact.
- **Playlists** : enchaînement de médias et de textes (durée par image/texte, vidéos jusqu'à la fin), boucle, précédent/suivant.
- **Admins et Super Admins** : voient aussi les médias privés (tag Publié / Privé) et gèrent la médiathèque depuis l'app : **Ajouter des médias** (envoyés privés), **Publier**, **Dépublier**, **Supprimer**. Les Users ne voient que le publié.
- Textes et playlists sont propres à chaque utilisateur sur le poste, et chiffrés.
- **Poste révoqué** dans le portail : à la connexion suivante, l'app efface tout le contenu local et redemande un code.

Raccourcis : `Échap` = noir, `Espace` = lecture/pause, flèches = playlist précédent/suivant.

## Développement
```
npm ci
npm run typecheck
npm test
npm run demarrer          # compile puis lance l'app
npm run paquet:windows    # installateur .exe dans release/ (sous Windows)
```
L'installateur Windows est aussi fabriqué par GitHub Actions (onglet Actions, « App des postes (Windows) », artefact à télécharger).

Variables utiles en développement : `FDJ_DOSSIER_DONNEES` (dossier de profil séparé), `FDJ_COFFRE_EN_CLAIR=1` (Linux sans trousseau, jamais en tournée).

## Organisation
- `src/main/` : processus principal (session et jetons, coffre, cache chiffré, protocole `fdj-media://`, fenêtre de sortie, lecteur de playlist).
- `src/preload/` : ponts limités entre les pages et le processus principal (les pages n'ont ni Node ni les jetons).
- `src/renderer/` : console (React) et page de sortie.

## À venir
Jeux (Illiko, roue, compteur, chrono, tirages, coffre-fort… en modules PixiJS), signature de l'installateur et mises à jour automatiques signées, calibrage de l'écran de sortie (décalage, modes de l'ancienne app).
