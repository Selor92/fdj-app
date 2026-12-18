import { useEffect, useState } from 'react';
import type { ApiConsole, EtatApp } from '../../shared/types';

declare global {
  interface Window { fdj: ApiConsole }
}

export const fdj = (): ApiConsole => window.fdj;

export function nouvelId(): string {
  return crypto.randomUUID();
}

export function useEtatApp(): EtatApp | null {
  const [etat, setEtat] = useState<EtatApp | null>(null);
  useEffect(() => {
    const fin = fdj().surEtat((e) => setEtat({ ...e }));
    void fdj().etat().then(setEtat);
    return fin;
  }, []);
  return etat;
}

export function duree(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function tailleLisible(o: number): string {
  if (o < 1024 ** 2) return `${Math.max(1, Math.round(o / 1024))} Ko`;
  if (o < 1024 ** 3) return `${(o / 1024 ** 2).toFixed(1)} Mo`;
  return `${(o / 1024 ** 3).toFixed(2)} Go`;
}

export function heure(iso: string | null): string {
  if (!iso) return 'jamais';
  return new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}
