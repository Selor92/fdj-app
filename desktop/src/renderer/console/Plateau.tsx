// Plateau « Thématiques » : les scènes rangées en vignettes dans 5 catalogues, comme l'ancienne app.
// Clic = à l'antenne, double-clic = modifier, glisser = ranger (ou changer de catalogue).
import { useMemo, useRef, useState } from 'react';
import type { Composition } from '../../shared/types';
import { NB_CATALOGUES } from '../../shared/types';
import { CASES_PAR_CATALOGUE, deplacerSurPlateau, nouvelleComposition } from '../../shared/compositions';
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

  const ici = useMemo(() => d.compositions.filter((c) => c.catalogue === catalogue), [d.compositions, catalogue]);
  const parCase = useMemo(() => new Map(ici.map((c) => [c.place, c])), [ici]);
  const maxPlace = ici.reduce((m, c) => Math.max(m, c.place), -1);
  const nbCases = Math.max(CASES_PAR_CATALOGUE, Math.ceil((maxPlace + 2) / COLONNES) * COLONNES);

  const enregistrer = async (liste: Composition[]) => {
    for (const c of liste) await fdj().enregistrerComposition(c);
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
    ouvrir(c.id);
  };

  const creer = async (place: number) => {
    const c = nouvelleComposition(nouvelId(), catalogue, place);
    await fdj().enregistrerComposition(c);
    await d.recharger();
    ouvrir(c.id);
  };
  const dupliquer = async (c: Composition) => {
    const copie: Composition = { ...structuredClone(c), id: nouvelId(), titre: `${c.titre} (copie)`, place: -1 };
    const [placee] = deplacerSurPlateau([...d.compositions, copie], copie.id, catalogue, null);
    await enregistrer([placee ?? copie]);
  };
  const supprimer = async (c: Composition) => {
    if (!confirm(`Supprimer la scène « ${c.titre} » ?`)) return;
    await fdj().supprimerComposition(c.id);
    await d.recharger();
  };
  const deposer = (cat: number, place: number | null) => {
    if (glisse) void enregistrer(deplacerSurPlateau(d.compositions, glisse, cat, place));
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
        <span className="aide doux petit-texte">Clic : à l’antenne · Double-clic : modifier · Glisser : ranger</span>
      </div>
      <ul className="cases" style={{ gridTemplateColumns: `repeat(${COLONNES}, minmax(0, 1fr))` }}>
        {Array.from({ length: nbCases }, (_, place) => {
          const c = parCase.get(place);
          const cle = `case-${place}`;
          const cibler = {
            onDragOver: (e: React.DragEvent) => { if (glisse) { e.preventDefault(); setSurvol(cle); } },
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
              <div className="tuile" role="button" tabIndex={0} draggable
                title={`${c.titre}\nClic : à l’antenne · Double-clic : modifier`}
                onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.id); setGlisse(c.id); }}
                onDragEnd={() => { setGlisse(null); setSurvol(null); }}
                onClick={() => surClic(c)}
                onDoubleClick={() => surDoubleClic(c)}
                onKeyDown={(e) => { if (e.key === 'Enter') void diffuser(c); }}>
                <Apercu scene={sceneDeComposition(c, d.medias)} fige />
                <span className="nom-tuile">{c.titre}</span>
              </div>
              <div className="actions-tuile">
                <button type="button" onClick={() => ouvrir(c.id)} title="Modifier" aria-label="Modifier">✎</button>
                <button type="button" onClick={() => void dupliquer(c)} title="Dupliquer" aria-label="Dupliquer">⧉</button>
                <button type="button" onClick={() => void supprimer(c)} title="Supprimer" aria-label="Supprimer">✕</button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
