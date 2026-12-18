# Image de l'API FDJ (Node.js 24 LTS). Construite par `docker compose build api` dans serveur/.
FROM node:24-slim AS construction
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY migrations ./migrations
COPY portail ./portail
COPY --from=construction /app/node_modules ./node_modules
COPY --from=construction /app/dist ./dist
# Utilisateur non root ; docker-compose le remplace par l'UID de fdj pour lire les secrets.
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/sante').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "dist/serveur.js"]
