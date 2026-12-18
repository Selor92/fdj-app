# fdj-app

Nouvelle application de diffusion pour les tournées événementielles FDJ : médias, textes et jeux sur une sortie 2e écran.

- `serveur/` : socle du VPS (Docker Compose : Caddy, MariaDB, Garage)
- `api/` : API Node.js/TypeScript (comptes, double authentification, postes desktop, journal d'audit)
- `desktop/` : app Electron + React (à venir)
