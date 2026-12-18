import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { FileEnvois, type Fichier } from '../src/main/envois';
import type { EnvoiMedia, Media } from '../src/shared/types';

const fichier = (nom: string, taille: number, mime: string | null = 'video/mp4'): Fichier => ({ chemin: `/tmp/${nom}`, nom, taille, mime });

function preparer(envoyer: (f: Fichier, flux: Readable, signal: AbortSignal) => Promise<Media>) {
  const etats: EnvoiMedia[][] = [];
  const apres: string[] = [];
  const file = new FileEnvois({
    lire: (chemin) => Readable.from([Buffer.alloc(600), Buffer.alloc(400)].map((b) => (chemin.includes('vide') ? Buffer.alloc(0) : b))),
    envoyer,
    apresEnvoi: (m) => apres.push(m.id),
    publier: (l) => etats.push(l),
    messageErreur: (e) => (e as Error).message,
  });
  return { file, etats, apres };
}

const consommer = async (flux: Readable) => { for await (const _ of flux) { /* envoi simulé */ } };
const media = (id: string): Media => ({ id, titre: id, type: 'video', mime: 'video/mp4', nomFichier: id, taille: 1000, sha256: 'x', publie: false, modifieLe: '' });

describe('file d’envoi des médias', () => {
  it('envoie un fichier après l’autre et montre chaque étape', async () => {
    const ordre: string[] = [];
    const { file, etats, apres } = preparer(async (f, flux) => {
      ordre.push(`debut ${f.nom}`);
      await consommer(flux);
      ordre.push(`fin ${f.nom}`);
      return media(f.nom);
    });
    file.ajouter([fichier('a.mp4', 1000), fichier('b.mp4', 1000)]);
    await file.attendre();
    expect(ordre).toEqual(['debut a.mp4', 'fin a.mp4', 'debut b.mp4', 'fin b.mp4']);
    expect(apres).toEqual(['a.mp4', 'b.mp4']);
    const phases = new Set(etats.flatMap((l) => l.map((e) => `${e.nom}:${e.phase}`)));
    for (const p of ['a.mp4:attente', 'a.mp4:envoi', 'a.mp4:finalisation', 'a.mp4:termine', 'b.mp4:termine']) expect(phases).toContain(p);
    expect(file.liste().map((e) => [e.phase, e.envoye, e.mediaId])).toEqual([['termine', 1000, 'a.mp4'], ['termine', 1000, 'b.mp4']]);
    file.vider();
    expect(file.liste()).toEqual([]);
  });

  it('une erreur n’arrête pas les suivants, et on peut réessayer', async () => {
    let essais = 0;
    const { file } = preparer(async (f, flux) => {
      await consommer(flux);
      if (f.nom === 'a.mp4' && essais++ === 0) throw new Error('Connexion perdue');
      return media(f.nom);
    });
    file.ajouter([fichier('a.mp4', 1000), fichier('notes.pdf', 10, null), fichier('b.mp4', 1000)]);
    await file.attendre();
    expect(file.liste().map((e) => [e.nom, e.phase, e.message])).toEqual([
      ['a.mp4', 'erreur', 'Connexion perdue'],
      ['notes.pdf', 'erreur', 'Format non pris en charge (images, vidéos et sons seulement).'],
      ['b.mp4', 'termine', null],
    ]);
    file.reessayer(file.liste()[0]!.id);
    await file.attendre();
    expect(file.liste()[0]!.phase).toBe('termine');
    // Le format refusé ne se réessaie pas.
    file.reessayer(file.liste()[1]!.id);
    expect(file.liste()[1]!.phase).toBe('erreur');
  });

  it('annuler : en cours, l’envoi est interrompu ; en attente, il ne part pas', async () => {
    let premier = true;
    const { file } = preparer((f, flux, signal) => new Promise((ok, ko) => {
      if (!premier) return void consommer(flux).then(() => ok(media(f.nom)));
      premier = false;
      signal.addEventListener('abort', () => ko(new Error('aborted')));
    }));
    file.ajouter([fichier('long.mp4', 1000), fichier('suivant.mp4', 1000), fichier('autre.mp4', 1000)]);
    await new Promise((r) => setTimeout(r, 10));
    const [long, suivant] = file.liste();
    expect(['envoi', 'finalisation']).toContain(long!.phase);
    file.annuler(suivant!.id);
    file.annuler(long!.id);
    await file.attendre();
    expect(file.liste().map((e) => [e.nom, e.phase, e.message])).toEqual([
      ['long.mp4', 'annule', null], ['suivant.mp4', 'annule', null], ['autre.mp4', 'termine', null],
    ]);
  });
});
