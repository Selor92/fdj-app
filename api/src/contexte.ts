import type { Config } from './config.js';
import type { Pool } from './db.js';
import type { Jetons } from './securite/jetons.js';
import type { DepotObjets } from './s3.js';

export type Role = 'super_admin' | 'admin' | 'user';

export interface Contexte {
  config: Config;
  pool: Pool;
  jetons: Jetons;
  stockage: DepotObjets;
}

export interface Utilisateur {
  id: string;
  email: string;
  nom: string;
  role: Role;
  sessionId: string;
  posteId: string | null;
  doitChangerMdp: boolean;
}

declare module 'fastify' {
  interface FastifyInstance {
    ctx: Contexte;
  }
  interface FastifyRequest {
    utilisateur?: Utilisateur;
  }
}
