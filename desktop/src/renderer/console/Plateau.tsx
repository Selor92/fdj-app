// Plateau en vignettes rangées dans des catalogues (onglets), comme l'ancienne app.
// Onglet Création : les Créations (scènes). Onglet Séquences : les séquences (enchaînements de Créations).
// Clic = à l'antenne, double-clic = modifier, glisser = ranger.
// Les Admins renomment un onglet au double-clic et en ajoutent avec « + ».
import { useMemo, useRef, useState } from 'react';
import type { Catalogue, Composition, Playlist, Scene } from '../../shared/types';
import { CASES_PAR_CATALOGUE, deplacerSurPlateau, MAX_CATALOGUES, nouvelleComposition, premiereCaseLibre } from '../../shared/compositions';
import type { Donnees } from './Principal';
import { Apercu } from './Apercu';
import { mediaRendu, sceneDeComposition } from './scenes';
import { fdj, nouvelId } from './outils';

const DELAI_DOUBLE_CLIC = 260;
const COLONNES = 6;

interface Commun { id: string; catalogue: number; place: number; titre: string; equipe?: boolean; publie?: boolean; enAttente?: boolean }
/** Ce qu'une case peut contenir. */
type Element = (Commun & { genre: 'scene'; c: Composition }) | (Commun & { genre: 'sequence'; p: Playlist });

export function Plateau({ d, genre, catalogue, setCatalogue, ouvrir }: {
  d: Donnees;
  /** Ce que ce plateau range : les Créations ou les séquences. */
  genre: Element['genre'];
  catalogue: number;
  setCatalogue: (n: number) => void;
  ouvrir: (id: string) => void;
}) {
  const [glisse, setGlisse] = useState<string | null>(null);
  const [survol, setSurvol] = useState<string | null>(null);
  const [antenne, setAntenne] = useState<string | null>(null);
  const clic = useRef<{ id: string; minuterie: ReturnType<typeof setTimeout> } | null>(null);

  const premierCatalogue = d.catalogues[0]?.numero ?? 1;
  const elements = useMemo<Element[]>(() => (genre === 'scene'
    ? d.compositions.map((c) => ({ genre: 'scene' as const, id: c.id, catalogue: c.catalogue, place: c.place, titre: c.titre, equipe: c.equipe, publie: c.publie, enAttente: c.enAttente, c }))
    // Une séquence pas encore rangée s'affiche dans le premier catalogue.
    : d.playlists.map((p) => ({ genre: 'sequence' as const, id: p.id, catalogue: p.catalogue ?? premierCatalogue, place: p.place ?? 0, titre: p.titre, equipe: p.equipe, publie: p.publie, enAttente: p.enAttente, p }))),
  [d.compositions, d.playlists, genre, premierCatalogue]);

  // Onglets : ceux de l'équipe, plus ceux qu'utiliserait encore un contenu personnel.
  const onglets = useMemo<Catalogue[]>(() => {
    const m = new Map(d.catalogues.map((c) => [c.numero, c]));
    for (const e of elements) if (!m.has(e.catalogue)) m.set(e.catalogue, { numero: e.catalogue, nom: `Catalogue ${e.catalogue}` });
    return [...m.values()].sort((a, b) => a.numero - b.numero);
  }, [d.catalogues, elements]);

  // Les contenus de l'équipe ont leur case ; un contenu personnel qui tombe sur une case prise
  // s'affiche dans la première case libre.
  const parCase = useMemo(() => {
    const m = new Map<number, Element>();
    const ici = elements.filter((e) => e.catalogue === catalogue);
    for (const e of ici.filter((x) => x.equipe)) if (!m.has(e.place)) m.set(e.place, e);
    const places = new Set(m.values());
    for (const e of ici) {
      if (places.has(e)) continue;
      let p = m.has(e.place) ? 0 : e.place;
      while (m.has(p)) p++;
      m.set(p, e);
    }
    return m;
  }, [elements, catalogue]);
  const maxPlace = Math.max(-1, ...parCase.keys());
  const nbCases = Math.max(CASES_PAR_CATALOGUE, Math.ceil((maxPlace + 2) / COLONNES) * COLONNES);
  /** Un User ne déplace ni ne modifie les contenus de l'équipe. */
  const modifiable = (e: Element) => d.admin || !e.equipe;

  const enregistrerElement = async (e: Element) => {
    const r = e.genre === 'scene'
      ? await fdj().enregistrerComposition({ ...e.c, catalogue: e.catalogue, place: e.place })
      : await fdj().enregistrerPlaylist({ ...e.p, catalogue: e.catalogue, place: e.place });
    if (!r.ok) d.signaler(r.message);
  };
  const deposer = async (cat: number, place: number | null) => {
    const id = glisse;
    setGlisse(null);
    setSurvol(null);
    if (!id) return;
    const vus = [...elements.filter((x) => x.catalogue !== catalogue), ...[...parCase.entries()].map(([p, x]) => ({ ...x, place: p }))];
    for (const e of deplacerSurPlateau(vus, id, cat, place)) await enregistrerElement(e);
    await d.recharger();
  };

  const diffuser = async (e: Element) => {
    const r = e.genre === 'scene'
      ? await fdj().diffuser({ genre: 'composition', compositionId: e.id })
      : await fdj().lancerPlaylist(e.id);
    if (r.ok) setAntenne(e.id); else d.signaler(r.message);
  };
  // Un clic diffuse, un double-clic ouvre l'éditeur : on attend un instant pour les distinguer.
  const surClic = (e: Element) => {
    if (clic.current?.id === e.id) return;
    const minuterie = setTimeout(() => { clic.current = null; void diffuser(e); }, DELAI_DOUBLE_CLIC);
    clic.current = { id: e.id, minuterie };
  };
  const modifier = (e: { id: string }) => ouvrir(e.id);
  const surDoubleClic = (e: Element) => {
    if (clic.current) clearTimeout(clic.current.minuterie);
    clic.current = null;
    if (modifiable(e)) return modifier(e);
    const quoi = e.genre === 'scene' ? 'une Création' : 'une séquence';
    if (confirm(`« ${e.titre} » est ${quoi} de l’équipe.\n\nCréer ta propre copie pour la modifier ? L’original reste dans le catalogue.`)) void copier(e, true);
  };

  const creer = async (place: number) => {
    const id = nouvelId();
    const r = genre === 'scene'
      ? await fdj().enregistrerComposition({ ...nouvelleComposition(id, catalogue, place), equipe: d.admin, publie: false })
      : await fdj().enregistrerPlaylist({ id, titre: 'Nouvelle séquence', elements: [], boucle: true, modifieLe: '', catalogue, place, equipe: d.admin, publie: false });
    if (!r.ok) return d.signaler(r.message);
    await d.recharger();
    modifier({ id });
  };
  /** Copie : privée pour un Admin, personnelle pour un User (l'original ne bouge pas). */
  const copier = async (e: Element, ouvrirEnSuite = false) => {
    const id = nouvelId();
    const place = premiereCaseLibre([...parCase.entries()].map(([p, x]) => ({ id: x.id, catalogue, place: p })), catalogue);
    const commun = { id, titre: `${e.titre} (ma version)`, equipe: d.admin, publie: false, enAttente: undefined, catalogue, place };
    if (d.admin) commun.titre = `${e.titre} (copie)`;
    const r = e.genre === 'scene'
      ? await fdj().enregistrerComposition({ ...structuredClone(e.c), ...commun })
      : await fdj().enregistrerPlaylist({ ...structuredClone(e.p), ...commun });
    if (!r.ok) return d.signaler(r.message);
    await d.recharger();
    if (ouvrirEnSuite) modifier({ id });
  };
  const supprimer = async (e: Element) => {
    const avert = e.equipe && e.publie ? '\n\nElle disparaîtra aussi de tous les postes.' : '';
    if (!confirm(`Supprimer « ${e.titre} » ?${avert}`)) return;
    const r = e.genre === 'scene' ? await fdj().supprimerComposition(e.id) : await fdj().supprimerPlaylist(e.id);
    if (!r.ok) d.signaler(r.message);
    await d.recharger();
  };
  const publier = async (e: Element, publie: boolean) => {
    const r = e.genre === 'scene' ? await fdj().publierComposition(e.id, publie) : await fdj().publierPlaylist(e.id, publie);
    if (!r.ok) return d.signaler(r.message);
    d.informer(publiesEnPlus(r.valeur));
    await d.recharger();
  };

  return (
    <section className="plateau">
      <Onglets d={d} onglets={onglets} catalogue={catalogue} setCatalogue={setCatalogue} survol={survol} setSurvol={setSurvol}
        glisse={glisse} deposer={(n) => void deposer(n, null)} genre={genre}
        vide={(n) => !d.compositions.some((c) => c.catalogue === n) && !d.playlists.some((p) => p.catalogue === n)} />
      <ul className="cases" style={{ gridTemplateColumns: `repeat(${COLONNES}, minmax(0, 1fr))` }}>
        {Array.from({ length: nbCases }, (_, place) => {
          const e = parCase.get(place);
          const cle = `case-${place}`;
          const cibler = {
            onDragOver: (ev: React.DragEvent) => { if (glisse && (!e || modifiable(e))) { ev.preventDefault(); setSurvol(cle); } },
            onDragLeave: () => setSurvol((s) => (s === cle ? null : s)),
            onDrop: (ev: React.DragEvent) => { ev.preventDefault(); void deposer(catalogue, place); },
          };
          if (!e) {
            return (
              <li key={cle} className={`case vide ${survol === cle ? 'cible' : ''}`} {...cibler}>
                <button type="button" className="ajouter-scene" onClick={() => void creer(place)}
                  title={genre === 'scene' ? 'Nouvelle Création' : 'Nouvelle séquence'}
                  aria-label={`${genre === 'scene' ? 'Nouvelle Création' : 'Nouvelle séquence'} (case ${place + 1})`}>+</button>
              </li>
            );
          }
          return (
            <li key={cle} className={`case ${survol === cle ? 'cible' : ''} ${glisse === e.id ? 'en-glisse' : ''} ${antenne === e.id ? 'antenne' : ''}`} {...cibler}>
              <div className={`tuile ${e.genre === 'sequence' ? 'sequence' : ''}`} role="button" tabIndex={0} draggable={modifiable(e)}
                title={`${e.titre}\nClic : ${e.genre === 'scene' ? 'à l’antenne' : 'lancer la séquence'} · Double-clic : ${modifiable(e) ? 'modifier' : 'faire ma version'}`}
                onDragStart={(ev) => { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', e.id); setGlisse(e.id); }}
                onDragEnd={() => { setGlisse(null); setSurvol(null); }}
                onClick={() => surClic(e)}
                onDoubleClick={() => surDoubleClic(e)}
                onKeyDown={(ev) => { if (ev.key === 'Enter') void diffuser(e); }}>
                <Apercu scene={vignette(e, d)} fige />
                <span className="nom-tuile">{e.genre === 'sequence' && <span className="ico-sequence">▶▶ </span>}{e.titre}</span>
                {e.genre === 'sequence' && <span className="compte-sequence">Séquence · {e.p.elements.length}</span>}
                {d.admin && (
                  <span className={`badge-tuile ${e.publie ? 'publie' : ''}`}>{e.enAttente ? '⏳ ' : ''}{e.publie ? 'Publiée' : 'Privée'}</span>
                )}
                {!d.admin && e.equipe && <span className="badge-tuile equipe">Équipe</span>}
                {!d.admin && !e.equipe && <span className="badge-tuile perso">Ma version</span>}
              </div>
              <div className="actions-tuile">
                {d.admin && (e.publie
                  ? <button type="button" onClick={() => void publier(e, false)} title="Retirer des postes (dépublier)" aria-label="Dépublier">⊘</button>
                  : <button type="button" className="vert" onClick={() => void publier(e, true)} title="Publier sur tous les postes" aria-label="Publier">⇪</button>)}
                {modifiable(e) && <button type="button" onClick={() => modifier(e)} title="Modifier" aria-label="Modifier">✎</button>}
                <button type="button" onClick={() => void copier(e)} title={modifiable(e) ? 'Dupliquer' : 'Faire ma version'} aria-label="Dupliquer">⧉</button>
                {modifiable(e) && <button type="button" onClick={() => void supprimer(e)} title="Supprimer" aria-label="Supprimer">✕</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Message après une publication : scènes et médias publiés en même temps. */
export function publiesEnPlus(r: Record<string, number>): string | null {
  const parties = [r.scenesPubliees && `${r.scenesPubliees} scène(s)`, r.mediasPublies && `${r.mediasPublies} média(s)`].filter(Boolean);
  return parties.length ? `Publiés en même temps : ${parties.join(' et ')}.` : null;
}

/** Image d'une tuile ; pour une séquence, sa première Création. */
export function vignette(e: Element, d: Donnees): Scene {
  if (e.genre === 'scene') return sceneDeComposition(e.c, d.medias);
  const premier = e.p.elements[0]?.source;
  if (!premier) return { genre: 'noir' };
  if (premier.genre === 'media') {
    const m = mediaRendu(d.medias, premier.mediaId);
    if (!m) return { genre: 'noir' };
    return m.type === 'image' ? { genre: 'image', url: m.url, titre: '' } : { genre: 'video', url: m.url, titre: '', boucle: false };
  }
  const id = premier.genre === 'composition' ? premier.compositionId : premier.texteId;
  const c = d.compositions.find((x) => x.id === id);
  return c ? sceneDeComposition(c, d.medias) : { genre: 'noir' };
}

function Onglets({ d, onglets, catalogue, setCatalogue, survol, setSurvol, glisse, deposer, vide, genre }: {
  d: Donnees; onglets: Catalogue[]; catalogue: number; setCatalogue: (n: number) => void; genre: Element['genre'];
  survol: string | null; setSurvol: (s: string | null) => void; glisse: string | null;
  deposer: (n: number) => void; vide: (n: number) => boolean;
}) {
  const [edition, setEdition] = useState<number | null>(null);
  const [nom, setNom] = useState('');

  const valider = async () => {
    const n = edition;
    setEdition(null);
    const c = onglets.find((x) => x.numero === n);
    if (n === null || !nom.trim() || nom.trim() === c?.nom) return;
    const r = await fdj().nommerCatalogue(n, nom.trim());
    if (!r.ok) d.signaler(r.message);
    await d.recharger();
  };
  const ajouter = async () => {
    const numero = Math.max(0, ...onglets.map((c) => c.numero)) + 1;
    if (numero > MAX_CATALOGUES) return d.signaler(`${MAX_CATALOGUES} catalogues au maximum.`);
    const r = await fdj().nommerCatalogue(numero, `Catalogue ${numero}`);
    if (!r.ok) return d.signaler(r.message);
    await d.recharger();
    setCatalogue(numero);
    setEdition(numero);
    setNom(`Catalogue ${numero}`);
  };
  const supprimer = async (n: number) => {
    setEdition(null);
    const r = await fdj().supprimerCatalogue(n);
    if (!r.ok) return d.signaler(r.message);
    await d.recharger();
    setCatalogue(onglets.find((c) => c.numero !== n)?.numero ?? 1);
  };

  return (
    <div className="catalogues" role="tablist" aria-label="Catalogues">
      {onglets.map((c) => {
        if (edition === c.numero) {
          return (
            <span key={c.numero} className="onglet-edition">
              <input autoFocus value={nom} maxLength={60} aria-label="Nom du catalogue" onChange={(e) => setNom(e.target.value)}
                onFocus={(e) => e.target.select()}
                onBlur={() => void valider()}
                onKeyDown={(e) => { if (e.key === 'Enter') void valider(); if (e.key === 'Escape') { e.stopPropagation(); setEdition(null); } }} />
              {vide(c.numero) && onglets.length > 1 && (
                <button type="button" className="danger petit" title="Supprimer cet onglet vide" onPointerDown={(e) => e.preventDefault()} onClick={() => void supprimer(c.numero)}>✕</button>
              )}
            </span>
          );
        }
        return (
          <button key={c.numero} type="button" role="tab" aria-selected={c.numero === catalogue}
            className={survol === `cat-${c.numero}` ? 'cible' : undefined}
            title={d.admin ? 'Double-clic pour renommer' : undefined}
            onClick={() => setCatalogue(c.numero)}
            onDoubleClick={() => { if (d.admin) { setEdition(c.numero); setNom(c.nom); } }}
            onDragOver={(e) => { if (glisse) { e.preventDefault(); setSurvol(`cat-${c.numero}`); } }}
            onDragLeave={() => setSurvol(null)}
            onDrop={(e) => { e.preventDefault(); deposer(c.numero); }}>
            {c.nom}
          </button>
        );
      })}
      {d.admin && <button type="button" className="ajout-onglet" title="Ajouter un catalogue" aria-label="Ajouter un catalogue" onClick={() => void ajouter()}>+</button>}
      <span className="aide doux petit-texte">
        {genre === 'scene' ? 'Clic : à l’antenne' : 'Clic : lancer la séquence'} · Double-clic : {genre === 'scene' ? 'modifier' : 'ouvrir'} · Glisser : ranger
        {d.admin && ' · Double-clic sur un onglet : renommer'}
      </span>
    </div>
  );
}
