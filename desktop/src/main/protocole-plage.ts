// Lecture de l'en-tête HTTP Range (sans dépendance à Electron, pour les tests).

/** Interprète un en-tête Range ("bytes=debut-fin") ; null si absent ou invalide. */
export function lirePlage(entete: string | null, taille: number): { debut: number; fin: number } | null | 'invalide' {
  if (!entete) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(entete.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalide';
  let debut: number;
  let fin: number;
  if (m[1] === '') {
    // Les n derniers octets.
    debut = Math.max(0, taille - Number(m[2]));
    fin = taille - 1;
  } else {
    debut = Number(m[1]);
    fin = m[2] === '' ? taille - 1 : Math.min(Number(m[2]), taille - 1);
  }
  if (debut > fin || debut >= taille) return 'invalide';
  return { debut, fin };
}
