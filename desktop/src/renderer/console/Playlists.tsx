// Éditeur de séquence : une séquence enchaîne des Créations, dans l'ordre, avec une durée chacune.
// Les médias ne s'utilisent que dans Création ; une séquence appelle des Créations.
// Les Admins préparent les séquences de l'équipe ; un User les lance telles quelles,
// ou en fait sa version (l'original reste dans la grille).
import { useMemo, useState } from 'react';
import type { ElementPlaylist, Playlist, Scene, Source } from '../../shared/types';
import { premiereCaseLibre } from '../../shared/compositions';
import type { Donnees } from './Principal';
import { Apercu } from './Apercu';
import { publiesEnPlus } from './Plateau';
import { mediaRendu, sceneDeComposition } from './scenes';
import { fdj, nouvelId } from './outils';

const DUREE_DEFAUT = 8;

export function EditeurSequence({ d, id, fermer, ouvrir }: { d: Donnees; id: string; fermer: () => void; ouvrir: (id: string) => void }) {
  const p = d.playlists.find((x) => x.id === id) ?? null;
  const [onglet, setOnglet] = useState<number>(d.catalogues[0]?.numero ?? 1);
  const lectureSeule = !!p && !d.admin && !!p.equipe;

  const ongletsCreations = useMemo(() => {
    const nums = new Set([...d.catalogues.map((c) => c.numero), ...d.compositions.map((c) => c.catalogue)]);
    return [...nums].sort((a, b) => a - b).map((n) => ({ numero: n, nom: d.catalogues.find((c) => c.numero === n)?.nom ?? `Catalogue ${n}` }));
  }, [d.catalogues, d.compositions]);
  const creationsOnglet = d.compositions.filter((c) => c.catalogue === onglet).sort((a, b) => a.place - b.place);

  if (!p) {
    return (
      <section className="editeur-sequence">
        <button type="button" className="secondaire petit" onClick={fermer}>← Toutes les séquences</button>
        <p className="doux">Cette séquence n’existe plus.</p>
      </section>
    );
  }

  const enregistrer = async (n: Playlist) => {
    const r = await fdj().enregistrerPlaylist(n);
    if (!r.ok) d.signaler(r.message);
    await d.recharger();
  };
  const occupees = () => d.playlists.map((x) => ({ id: x.id, catalogue: x.catalogue ?? d.catalogues[0]?.numero ?? 1, place: x.place ?? 0 }));
  const copier = async () => {
    const catalogue = p.catalogue ?? d.catalogues[0]?.numero ?? 1;
    const n: Playlist = {
      ...structuredClone(p), id: nouvelId(), titre: `${p.titre} (${d.admin ? 'copie' : 'ma version'})`, equipe: d.admin, publie: false, enAttente: undefined,
      catalogue, place: premiereCaseLibre(occupees(), catalogue),
    };
    await enregistrer(n);
    ouvrir(n.id);
  };
  const supprimer = async () => {
    if (!confirm(`Supprimer la séquence « ${p.titre} » ?${p.equipe && p.publie ? '\n\nElle disparaîtra aussi de tous les postes.' : ''}`)) return;
    const r = await fdj().supprimerPlaylist(p.id);
    if (!r.ok) return d.signaler(r.message);
    await d.recharger();
    fermer();
  };
  const publier = async (publie: boolean) => {
    const r = await fdj().publierPlaylist(p.id, publie);
    if (!r.ok) return d.signaler(r.message);
    d.informer(publiesEnPlus(r.valeur));
    await d.recharger();
  };

  const ajouter = (compositionId: string) => {
    void enregistrer({ ...p, elements: [...p.elements, { id: nouvelId(), source: { genre: 'composition', compositionId }, duree: DUREE_DEFAUT }] });
  };
  const majElement = (i: number, el: ElementPlaylist | null) => {
    const elements = [...p.elements];
    if (el) elements[i] = el; else elements.splice(i, 1);
    void enregistrer({ ...p, elements });
  };
  const deplacer = (i: number, sens: -1 | 1) => {
    const j = i + sens;
    if (j < 0 || j >= p.elements.length) return;
    const elements = [...p.elements];
    [elements[i], elements[j]] = [elements[j]!, elements[i]!];
    void enregistrer({ ...p, elements });
  };
  const lancer = async (index = 0) => {
    const r = await fdj().lancerPlaylist(p.id, index);
    if (!r.ok) d.signaler(r.message);
  };

  /** Vignette et nom d'un élément (les anciennes séquences peuvent encore contenir un média). */
  const rendu = (s: Source): { scene: Scene; titre: string; video: boolean } => {
    if (s.genre === 'media') {
      const m = mediaRendu(d.medias, s.mediaId);
      if (!m) return { scene: { genre: 'noir' }, titre: 'Média retiré (sera sauté)', video: false };
      const scene: Scene = m.type === 'image' ? { genre: 'image', url: m.url, titre: '' } : { genre: 'video', url: m.url, titre: '', boucle: false };
      return { scene, titre: `Média · ${d.medias.find((x) => x.id === s.mediaId)?.titre ?? ''}`, video: m.type === 'video' };
    }
    const cid = s.genre === 'composition' ? s.compositionId : s.texteId;
    const c = d.compositions.find((x) => x.id === cid);
    return c ? { scene: sceneDeComposition(c, d.medias), titre: c.titre, video: false } : { scene: { genre: 'noir' }, titre: 'Création supprimée (sera sautée)', video: false };
  };

  return (
    <section className="editeur-sequence">
      <div className="ligne">
        <button type="button" className="secondaire petit" onClick={fermer}>← Toutes les séquences</button>
        <input className="titre-edition" defaultValue={p.titre} key={p.id} aria-label="Nom de la séquence" maxLength={120} disabled={lectureSeule}
          onBlur={(e) => { if (e.target.value.trim() && e.target.value !== p.titre) void enregistrer({ ...p, titre: e.target.value.trim() }); }} />
        <label className="case"><input type="checkbox" checked={p.boucle} disabled={lectureSeule} onChange={(e) => void enregistrer({ ...p, boucle: e.target.checked })} /> En boucle</label>
        <button type="button" className="petit" disabled={!p.elements.length} onClick={() => void lancer()}>▶ Lancer</button>
        <span className="espace" />
        {d.admin && p.equipe && (p.publie
          ? <button type="button" className="secondaire petit" onClick={() => void publier(false)}>Publiée ✓ · Dépublier</button>
          : <button type="button" className="petit vert" onClick={() => void publier(true)}>Publier pour tous</button>)}
        <button type="button" className="secondaire petit" onClick={() => void copier()}>{lectureSeule ? 'Faire ma version' : 'Dupliquer'}</button>
        {!lectureSeule && <button type="button" className="danger petit" onClick={() => void supprimer()}>Supprimer</button>}
      </div>
      {lectureSeule && (
        <p className="message info">Séquence préparée par l’équipe : tu peux la lancer telle quelle. Pour la changer, clique sur « Faire ma version » ; l’original reste toujours disponible.</p>
      )}

      <h3 className="titre-bloc">Déroulé <span className="doux petit-texte">{p.elements.length} Création{p.elements.length > 1 ? 's' : ''}, dans l’ordre</span></h3>
      {!p.elements.length && <p className="doux">Séquence vide : clique sur des Créations ci-dessous pour les ajouter.</p>}
      <ol className="deroule">
        {p.elements.map((el, i) => {
          const r = rendu(el.source);
          return (
            <li key={el.id} className="etape">
              <button type="button" className="vignette-etape" onClick={() => void lancer(i)} title="Lancer la séquence à partir d’ici">
                <span className="numero-etape">{i + 1}</span>
                <Apercu scene={r.scene} fige />
              </button>
              <span className="nom-etape" title={r.titre}>{r.titre}</span>
              <div className="reglages-etape">
                {r.video
                  ? <span className="doux petit-texte">jusqu’à la fin</span>
                  : (
                    <label className="duree">
                      <input type="number" min={1} max={3600} value={el.duree} aria-label="Durée en secondes" disabled={lectureSeule}
                        onChange={(e) => majElement(i, { ...el, duree: Math.max(1, Number(e.target.value) || 1) })} /> s
                    </label>
                  )}
                {!lectureSeule && (
                  <span className="boutons-etape">
                    <button type="button" className="secondaire petit" disabled={i === 0} onClick={() => deplacer(i, -1)} aria-label="Avancer" title="Avancer">←</button>
                    <button type="button" className="secondaire petit" disabled={i === p.elements.length - 1} onClick={() => deplacer(i, 1)} aria-label="Reculer" title="Reculer">→</button>
                    <button type="button" className="danger petit" onClick={() => majElement(i, null)} aria-label="Retirer" title="Retirer">✕</button>
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {!lectureSeule && (
        <>
          <h3 className="titre-bloc">Ajouter une Création <span className="doux petit-texte">clic = l’ajouter à la fin</span></h3>
          <div className="catalogues petits" role="tablist" aria-label="Catalogues de Création">
            {ongletsCreations.map((c) => (
              <button key={c.numero} type="button" role="tab" aria-selected={c.numero === onglet} onClick={() => setOnglet(c.numero)}>{c.nom}</button>
            ))}
          </div>
          <ul className="choix-creations">
            {creationsOnglet.map((c) => (
              <li key={c.id}>
                <button type="button" className="tuile" onClick={() => ajouter(c.id)} title={`Ajouter « ${c.titre} » à la séquence`}>
                  <Apercu scene={sceneDeComposition(c, d.medias)} fige />
                  <span className="nom-tuile">{c.titre}</span>
                </button>
              </li>
            ))}
            {!creationsOnglet.length && <li className="doux">Aucune Création dans ce catalogue.</li>}
          </ul>
        </>
      )}
    </section>
  );
}
