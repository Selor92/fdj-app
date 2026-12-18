// Plateau « Thématiques » : les scènes rangées en vignettes dans 5 catalogues, comme l'ancienne app.
// Clic = à l'antenne, double-clic = modifier, glisser = ranger (ou changer de catalogue).
import { useMemo, useRef, useState } from 'react';
import type { Composition } from '../../shared/types';
import { NB_CATALOGUES } from '../../shared/types';
import { CASES_PAR_CATALOGUE, deplacerSurPlateau, nouvelleComposition, premiereCaseLibre } from '../../shared/compositions';
import type { Donnees } from './Principal';
import { Apercu } from './Apercu';
import { sceneDeComposition } from './scenes';
import { fdj, nouvelId } from './outils';

const DELAI_DOUBLE_CLIC = 260;
const COLONNES = 6;

export function Plateau({ d, catalogue, setCatalogue, ouvrir }: {
  d: Donnees;
  catalogue: number;
  setCatalogue: (n: number) => void;
  ouvrir: (id: string) => void;
}) {
  const [glisse, setGlisse] = useState<string | null>(null);
  const [survol, setSurvol] = useState<string | null>(null);
  const [antenne, setAntenne] = useState<string | null>(null);
  const clic = useRef<{ id: string; minuterie: ReturnType<typeof setTimeout> } | null>(null);

  // Les scènes de l'équipe ont leur case ; une scène personnelle qui tombe sur une case prise
  // s'affiche dans la première case libre.
  const parCase = useMemo(() => {
    const m = new Map<number, Composition>();
    const ici = d.compositions.filter((c) => c.catalogue === catalogue);
    for (const c of ici.filter((x) => x.equipe)) if (!m.has(c.place)) m.set(c.place, c);
    for (const c of ici.filter((x) => !x.equipe || m.get(x.place) !== x)) {
      if (m.get(c.place) === c) continue;
      let p = m.has(c.place) ? 0 : c.place;
      while (m.has(p)) p++;
      m.set(p, c);
    }
    return m;
  }, [d.compositions, catalogue]);
  const maxPlace = Math.max(-1, ...parCase.keys());
  /** Un User ne déplace ni ne modifie les scènes de l'équipe. */
  const modifiable = (c: Composition) => d.admin || !c.equipe;
  const nbCases = Math.max(CASES_PAR_CATALOGUE, Math.ceil((maxPlace + 2) / COLONNES) * COLONNES);

  const enregistrer = async (liste: Composition[]) => {
    for (const c of liste) {
      const r = await fdj().enregistrerComposition(c);
      if (!r.ok) d.signaler(r.message);
    }
    await d.recharger();
  };

  const diffuser = async (c: Composition) => {
    const r = await fdj().diffuser({ genre: 'composition', compositionId: c.id });
    if (r.ok) setAntenne(c.id); else d.signaler(r.message);
  };
  // Un clic diffuse, un double-clic ouvre l'éditeur : on attend un instant pour les distinguer.
  const surClic = (c: Composition) => {
    if (clic.current?.id === c.id) return;
    const minuterie = setTimeout(() => { clic.current = null; void diffuser(c); }, DELAI_DOUBLE_CLIC);
    clic.current = { id: c.id, minuterie };
  };
  const surDoubleClic = (c: Composition) => {
    if (clic.current) clearTimeout(clic.current.minuterie);
    clic.current = null;
    if (modifiable(c)) return ouvrir(c.id);
    if (confirm(`« ${c.titre} » est une scène de l’équipe.\n\nCréer ta propre copie pour la modifier ?`)) void copier(c, true);
  };

  const creer = async (place: number) => {
    const c: Composition = { ...nouvelleComposition(nouvelId(), catalogue, place), equipe: d.admin, publie: false };
    const r = await fdj().enregistrerComposition(c);
    if (!r.ok) return d.signaler(r.message);
    await d.recharger();
    ouvrir(c.id);
  };
  /** Copie : privée pour un Admin, personnelle pour un User. */
  const copier = async (c: Composition, ouvrirEnSuite = false) => {
    const copie: Composition = {
      ...structuredClone(c), id: nouvelId(), titre: `${c.titre} (copie)`, equipe: d.admin, publie: false, enAttente: undefined,
      place: premiereCaseLibre([...parCase.values()], catalogue), catalogue,
    };
    const r = await fdj().enregistrerComposition(copie);
    if (!r.ok) return d.signaler(r.message);
    await d.recharger();
    if (ouvrirEnSuite) ouvrir(copie.id);
  };
  const supprimer = async (c: Composition) => {
    const avert = c.equipe && c.publie ? '\n\nElle disparaîtra aussi de tous les postes.' : '';
    if (!confirm(`Supprimer la scène « ${c.titre} » ?${avert}`)) return;
    const r = await fdj().supprimerComposition(c.id);
    if (!r.ok) d.signaler(r.message);
    await d.recharger();
  };
  const publier = async (c: Composition, publie: boolean) => {
    const r = await fdj().publierComposition(c.id, publie);
    if (!r.ok) return d.signaler(r.message);
    if (r.valeur.mediasPublies) d.signaler(`${r.valeur.mediasPublies} média(s) utilisé(s) par la scène ont aussi été publiés.`);
    await d.recharger();
  };
  const deposer = (cat: number, place: number | null) => {
    if (glisse) void enregistrer(deplacerSurPlateau([...d.compositions.filter((x) => x.catalogue !== catalogue), ...[...parCase.entries()].map(([p, x]) => ({ ...x, place: p }))], glisse, cat, place));
    setGlisse(null);
    setSurvol(null);
  };

  return (
    <section className="plateau">
      <div className="catalogues" role="tablist" aria-label="Catalogues">
        {Array.from({ length: NB_CATALOGUES }, (_, i) => i + 1).map((n) => {
          const nb = d.compositions.filter((c) => c.catalogue === n).length;
          return (
            <button key={n} type="button" role="tab" aria-selected={n === catalogue}
              className={survol === `cat-${n}` ? 'cible' : undefined}
              onClick={() => setCatalogue(n)}
              onDragOver={(e) => { if (glisse) { e.preventDefault(); setSurvol(`cat-${n}`); } }}
              onDragLeave={() => setSurvol(null)}
              onDrop={(e) => { e.preventDefault(); deposer(n, null); }}>
              Catalogue {n} {nb > 0 && <span className="doux">({nb})</span>}
            </button>
          );
        })}
        <span className="aide doux petit-texte">
          Clic : à l’antenne · Double-clic : modifier · Glisser : ranger
          {d.admin && ' · Une scène reste privée tant qu’elle n’est pas publiée'}
        </span>
      </div>
      <ul className="cases" style={{ gridTemplateColumns: `repeat(${COLONNES}, minmax(0, 1fr))` }}>
        {Array.from({ length: nbCases }, (_, place) => {
          const c = parCase.get(place);
          const cle = `case-${place}`;
          const cibler = {
            onDragOver: (e: React.DragEvent) => { if (glisse && (!c || modifiable(c))) { e.preventDefault(); setSurvol(cle); } },
            onDragLeave: () => setSurvol((s) => (s === cle ? null : s)),
            onDrop: (e: React.DragEvent) => { e.preventDefault(); deposer(catalogue, place); },
          };
          if (!c) {
            return (
              <li key={cle} className={`case vide ${survol === cle ? 'cible' : ''}`} {...cibler}>
                <button type="button" className="ajouter-scene" onClick={() => void creer(place)} aria-label={`Nouvelle scène (case ${place + 1})`}>+</button>
              </li>
            );
          }
          return (
            <li key={cle} className={`case ${survol === cle ? 'cible' : ''} ${glisse === c.id ? 'en-glisse' : ''} ${antenne === c.id ? 'antenne' : ''}`} {...cibler}>
              <div className="tuile" role="button" tabIndex={0} draggable={modifiable(c)}
                title={`${c.titre}\nClic : à l’antenne · Double-clic : ${modifiable(c) ? 'modifier' : 'faire ma copie'}`}
                onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.id); setGlisse(c.id); }}
                onDragEnd={() => { setGlisse(null); setSurvol(null); }}
                onClick={() => surClic(c)}
                onDoubleClick={() => surDoubleClic(c)}
                onKeyDown={(e) => { if (e.key === 'Enter') void diffuser(c); }}>
                <Apercu scene={sceneDeComposition(c, d.medias)} fige />
                <span className="nom-tuile">{c.titre}</span>
                {d.admin && (
                  <span className={`badge-tuile ${c.publie ? 'publie' : ''}`}>
                    {c.enAttente ? '⏳ ' : ''}{c.publie ? 'Publiée' : 'Privée'}
                  </span>
                )}
                {!d.admin && c.equipe && <span className="badge-tuile equipe">Équipe</span>}
              </div>
              <div className="actions-tuile">
                {d.admin && (c.publie
                  ? <button type="button" onClick={() => void publier(c, false)} title="Retirer des postes (dépublier)" aria-label="Dépublier">⊘</button>
                  : <button type="button" className="vert" onClick={() => void publier(c, true)} title="Publier sur tous les postes" aria-label="Publier">⇪</button>)}
                {modifiable(c) && <button type="button" onClick={() => ouvrir(c.id)} title="Modifier" aria-label="Modifier">✎</button>}
                <button type="button" onClick={() => void copier(c)} title={modifiable(c) ? 'Dupliquer' : 'Faire ma copie'} aria-label="Dupliquer">⧉</button>
                {modifiable(c) && <button type="button" onClick={() => void supprimer(c)} title="Supprimer" aria-label="Supprimer">✕</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
