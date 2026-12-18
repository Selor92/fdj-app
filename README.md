# fdj-app

Nouvelle application de diffusion pour les tournées événementielles FDJ : médias, textes et jeux sur une sortie 2e écran.

- `serveur/` : socle du VPS (Docker Compose : Caddy, MariaDB, Garage)
- `api/` : API Node.js/TypeScript (comptes, double authentification, postes desktop, médiathèque, journal d'audit) et portail web d'administration
- `desktop/` : app des postes (Electron + React) : médiathèque synchronisée et chiffrée, textes, playlists, sortie sur 2e écran
