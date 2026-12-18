# API FDJ

Node.js 24 + TypeScript (Fastify), base MariaDB, stockage S3 Garage. Servie derrière Caddy sur `https://fdjevents.tonylejuez.com`.

## Ce que fait cette première version
- **Comptes** à trois rôles : Super Admin (tout), Admin (gère les Users et les postes), User (joue les shows).
- **Double authentification obligatoire** : application TOTP (Google/Microsoft Authenticator…) et/ou passkey. À la première connexion, l'utilisateur configure son facteur, puis remplace son mot de passe temporaire.
- **Postes desktop** : un Admin crée un poste et obtient un code `XXXX-XXXX-XXXX` (24 h, usage unique) que l'app desktop échange contre un secret de poste. Un User ne peut se connecter que depuis un poste enrôlé. Révoquer un poste coupe ses sessions immédiatement.
- **Jetons courts** : jeton d'accès de 10 min, jeton de rafraîchissement à usage unique (rotation), lié au poste. Réutiliser un ancien jeton coupe la session (signe de vol).
- **Droits vérifiés côté serveur** à chaque requête (session, compte, poste relus en base).
- **Journal d'audit chaîné** (chaque entrée contient l'empreinte de la précédente) : toute modification après coup est détectable.
- Protection contre la force brute : 10 échecs → compte bloqué 15 min, limite de débit par IP.

- **Scènes partagées** : les Admins préparent des scènes (fond + couches) dans l'app desktop ; une scène publiée arrive sur tous les postes, avec ses médias.
- **Version des postes** : chaque synchro d'un poste met à jour la version de l'app installée ; l'onglet Postes du portail signale les postes en retard sur la version publiée.
- **Mises à jour de l'app** : un Super Admin dépose l'installateur dans le portail (onglet « Versions de l'app ») et le publie ; les postes l'installent seuls.
- **Médiathèque** : les Admins ajoutent images, vidéos et sons (4 Go max, stockés dans Garage), puis les publient. Les postes téléchargent les médias publiés ; un User ne voit que ceux-là.

## Portail web
`https://fdjevents.tonylejuez.com/` : connexion (QR code de double authentification, passkeys), gestion des comptes, de la médiathèque (envoi, aperçu, publication), des postes et lecture du journal. Fichiers statiques dans `portail/` (sans dépendance externe, CSP stricte).

## Routes
| Méthode | Route | Qui |
|---|---|---|
| GET | `/sante`, `/sante/detail` | public |
| POST | `/auth/connexion` `{email, motDePasse, poste?: {id, secret}}` → `{etape, jetonMfa, methodes}` | public |
| POST | `/auth/mfa/totp` `{jetonMfa, code}` → jetons | public (jeton MFA) |
| POST | `/auth/mfa/passkey/options`, `/auth/mfa/passkey` | public (jeton MFA) |
| POST | `/mfa/totp/initier`, `/mfa/totp/activer` | jeton MFA d'enrôlement, ou connecté + mot de passe |
| POST | `/mfa/passkey/initier`, `/mfa/passkey/activer` | idem |
| POST | `/auth/rafraichir` `{jetonRafraichissement, poste?}` | public |
| POST | `/auth/deconnexion` | connecté |
| GET | `/moi` ; POST `/moi/mot-de-passe` ; DELETE `/moi/mfa/totp`, `/moi/mfa/passkeys/:id` | connecté |
| GET/POST | `/comptes` ; PATCH `/comptes/:id` | Admin, Super Admin |
| POST | `/comptes/:id/reinitialiser-mot-de-passe`, `/reinitialiser-mfa`, `/debloquer`, `/revoquer-sessions` | Admin (Users), Super Admin (tous) |
| GET/POST | `/postes` ; POST `/postes/:id/revoquer` | Admin, Super Admin |
| POST | `/postes/enroler` `{code, plateforme?, versionApp?}` → `{posteId, secretPoste}` | app desktop |
| GET | `/medias` (Admins : tout, ou `?publies=1` ; Users : publiés seulement) | connecté |
| POST | `/medias?titre=…&nom=…` (fichier brut en corps, `Content-Type` du fichier) | Admin, Super Admin |
| PATCH | `/medias/:id` `{titre?, publie?}` ; DELETE `/medias/:id` | Admin, Super Admin |
| GET | `/medias/:id/fichier` | connecté (User : publiés seulement) |
| GET | `/compositions` (scènes de l'équipe ; Users : publiées seulement) | connecté |
| PUT | `/compositions/:id` `{titre, catalogue, place, fond, couches, publie?}` (publier une scène publie aussi ses médias) ; DELETE `/compositions/:id` | Admin, Super Admin |
| GET | `/catalogues` (onglets du plateau) ; GET `/sequences` (Users : publiées) | connecté |
| PUT/DELETE | `/catalogues/:numero` `{nom}` (supprimer : onglet vide) ; PUT/DELETE `/sequences/:id` (publier une séquence publie ses scènes et médias) | Admin, Super Admin |
| GET | `/versions` ; POST `/versions?version=1.2.3&notes=…` (installateur .exe en corps) ; PATCH `/versions/:id` `{publiee?, notes?}` ; DELETE | Super Admin |
| GET | `/mises-a-jour/latest.yml`, `/mises-a-jour/<installateur>.exe` (version publiée, lue par electron-updater) | public |
| GET | `/audit` | Admin, Super Admin |
| GET | `/audit/verification` | Super Admin |

## Commandes serveur
```
docker compose exec api node dist/cli.js creer-super-admin <email> "<Nom>"
docker compose exec api node dist/cli.js reinitialiser-mfa <email>
docker compose exec api node dist/cli.js debloquer <email>
docker compose exec api node dist/cli.js verifier-audit
```

## Développement
```
npm ci
npm run typecheck
npm test                      # tests unitaires
TEST_DB_PORT=3307 npm test    # + parcours complet sur une base MariaDB jetable (root/racine)
```
Secrets lus dans des fichiers (`*_FICHIER`), jamais en variables d'environnement : voir `src/config.ts`.
