// Défis WebAuthn en mémoire (5 min, usage unique). Un redémarrage de l'API les efface :
// l'utilisateur relance simplement la connexion par passkey.
const DUREE_MS = 5 * 60 * 1000;
const defis = new Map<string, { defi: string; expire: number }>();

export function memoriserDefi(cle: string, defi: string): void {
  const maintenant = Date.now();
  for (const [k, v] of defis) if (v.expire < maintenant) defis.delete(k);
  defis.set(cle, { defi, expire: maintenant + DUREE_MS });
}

export function consommerDefi(cle: string): string | null {
  const d = defis.get(cle);
  defis.delete(cle);
  return d && d.expire >= Date.now() ? d.defi : null;
}
