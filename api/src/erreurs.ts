export class ErreurApi extends Error {
  constructor(public readonly statut: number, public readonly code: string, message: string) {
    super(message);
  }
}

export const nonAuthentifie = (code = 'non_authentifie', msg = 'Authentification requise.') => new ErreurApi(401, code, msg);
export const interdit = (msg = 'Action non autorisée pour ce compte.') => new ErreurApi(403, 'interdit', msg);
export const introuvable = (msg = 'Introuvable.') => new ErreurApi(404, 'introuvable', msg);
export const conflit = (code: string, msg: string) => new ErreurApi(409, code, msg);
export const invalide = (code: string, msg: string) => new ErreurApi(400, code, msg);
