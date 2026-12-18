// Jetons signés (JWT HS256) :
// - jeton d'accès : 10 min, lié à une session ; les droits sont relus en base à chaque appel.
// - jeton MFA : 5 min, délivré après le mot de passe, ne sert qu'à l'étape MFA.
import { SignJWT, jwtVerify } from 'jose';

const EMETTEUR = 'fdj-api';

export type ButMfa = 'verifier' | 'enroler';

export interface JetonMfa {
  compteId: string;
  posteId: string | null;
  but: ButMfa;
}

export class Jetons {
  private readonly cle: Uint8Array;
  constructor(secret: string, private readonly dureeAccesSec: number) {
    this.cle = new TextEncoder().encode(secret);
  }

  async acces(compteId: string, sessionId: string): Promise<string> {
    return new SignJWT({ typ: 'acces', sid: sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(compteId).setIssuer(EMETTEUR).setAudience('acces')
      .setIssuedAt().setExpirationTime(`${this.dureeAccesSec}s`)
      .sign(this.cle);
  }

  async lireAcces(jeton: string): Promise<{ compteId: string; sessionId: string }> {
    const { payload } = await jwtVerify(jeton, this.cle, { issuer: EMETTEUR, audience: 'acces', algorithms: ['HS256'] });
    if (payload.typ !== 'acces' || typeof payload.sid !== 'string' || !payload.sub) throw new Error('Jeton invalide');
    return { compteId: payload.sub, sessionId: payload.sid };
  }

  async mfa(j: JetonMfa): Promise<string> {
    return new SignJWT({ typ: 'mfa', poste: j.posteId, but: j.but })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(j.compteId).setIssuer(EMETTEUR).setAudience('mfa')
      .setIssuedAt().setExpirationTime('5m')
      .sign(this.cle);
  }

  async lireMfa(jeton: string): Promise<JetonMfa> {
    const { payload } = await jwtVerify(jeton, this.cle, { issuer: EMETTEUR, audience: 'mfa', algorithms: ['HS256'] });
    if (payload.typ !== 'mfa' || !payload.sub || (payload.but !== 'verifier' && payload.but !== 'enroler')) throw new Error('Jeton invalide');
    return { compteId: payload.sub, posteId: typeof payload.poste === 'string' ? payload.poste : null, but: payload.but };
  }
}
