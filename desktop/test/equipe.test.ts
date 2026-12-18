import { describe, expect, it } from 'vitest';
import type { Composition } from '../src/shared/types';
import { CollectionEquipe, type Envoi } from '../src/main/equipe';
import { nouvelleComposition } from '../src/shared/compositions';

/** Fichier chiffré simulé en mémoire. */
function fichier<T>(v: T) {
  let valeur = v;
  return { lire: () => structuredClone(valeur), ecrire: (n: T) => { valeur = structuredClone(n); } } as any;
}
class Reseau extends Error {}

function serveur() {
  const base = new Map<string, Composition>();
  let enPanne = false;
  return {
    base,
    panne: (p: boolean) => { enPanne = p; },
    t: {
      lister: async () => { if (enPanne) throw new Reseau('hors ligne'); return [...base.values()]; },
      enregistrer: async (c: Composition) => {
        if (enPanne) throw new Reseau('hors ligne');
        if (c.titre === 'refusée') throw new Error('Données invalides.');
        base.set(c.id, c);
        return { mediasPublies: c.publie ? 1 : 0 };
      },
      supprimer: async (id: string) => { if (enPanne) throw new Reseau('hors ligne'); base.delete(id); },
      estReseau: (e: unknown) => e instanceof Reseau,
    },
  };
}

describe('scènes de l’équipe', () => {
  it('hors ligne : les modifications restent visibles, puis partent à la reconnexion', async () => {
    const s = serveur();
    const e = new CollectionEquipe<Composition>(fichier<Composition[]>([]), fichier<Envoi<Composition>[]>([]));
    s.panne(true);
    e.enregistrer({ ...nouvelleComposition('a', 1, 0), titre: 'Accueil' });
    expect(e.lire()).toMatchObject([{ id: 'a', titre: 'Accueil', equipe: true, enAttente: true, publie: false }]);
    await expect(e.synchroniser(s.t)).rejects.toThrow('hors ligne');
    expect(e.lire()[0]!.enAttente).toBe(true);
    s.panne(false);
    await e.synchroniser(s.t);
    expect(s.base.get('a')?.titre).toBe('Accueil');
    expect(e.lire()).toMatchObject([{ id: 'a', equipe: true }]);
    expect(e.lire()[0]!.enAttente).toBeUndefined();
  });

  it('publie, supprime, et n’est pas bloquée par un envoi refusé', async () => {
    const s = serveur();
    const e = new CollectionEquipe<Composition>(fichier<Composition[]>([]), fichier<Envoi<Composition>[]>([]));
    e.enregistrer({ ...nouvelleComposition('a', 1, 0), titre: 'refusée' });
    e.enregistrer({ ...nouvelleComposition('b', 1, 1), publie: true });
    const r = await e.synchroniser(s.t);
    expect(r.erreurs).toHaveLength(1);
    expect(r.rapport.mediasPublies).toBe(1);
    expect(e.lire().map((c) => c.id)).toEqual(['b']);
    e.supprimer('b');
    expect(e.lire()).toEqual([]);
    await e.synchroniser(s.t);
    expect(s.base.size).toBe(0);
  });

  it('la liste du serveur remplace la copie locale (le VPS a le dernier mot)', async () => {
    const s = serveur();
    s.base.set('x', { ...nouvelleComposition('x', 2, 3), titre: 'Venue d’ailleurs', publie: true });
    const e = new CollectionEquipe<Composition>(fichier<Composition[]>([{ ...nouvelleComposition('vieille', 1, 0), equipe: true }]), fichier<Envoi<Composition>[]>([]));
    await e.synchroniser(s.t);
    expect(e.lire().map((c) => [c.id, c.equipe, c.publie])).toEqual([['x', true, true]]);
  });
});
