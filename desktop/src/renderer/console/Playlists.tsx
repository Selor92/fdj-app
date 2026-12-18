// Séquences (playlists) : enchaîner scènes et médias, avec une durée pour les images et les scènes.
// Les Admins préparent les séquences de l'équipe et les rangent dans une case du plateau ;
// un User les lance telles quelles, ou en fait sa version (l'original reste dans le catalogue).
import { useEffect, useState } from 'react';
import type { ElementPlaylist, Playlist, Source } from '../../shared/types';
import { premiereCaseLibre } from '../../shared/compositions';
import type { Donnees } from './Principal';
import { publiesEnPlus } from './Plateau';
import { fdj, nouvelId } from './outils';

const DUREE_DEFAUT = 8;

export function Playlists({ d, selection, setSelection }: { d: Donnees; selection: string | null; setSelection: (id: string | null) => void }) {
  const [ajout, setAjout] = useState('');
  const p = d.playlists.find((x) => x.id === selection) ?? null;
  const lectureSeule = !!p && !d.admin && !!p.equipe;
  const equipe = d.playlists.filter((x) => x.equipe).sort((a, b) => a.titre.localeCompare(b.titre, 'fr'));
  const perso = d.playlists.filter((x) => !x.equipe).sort((a, b) => a.titre.localeCompare(b.titre, 'fr'));

  useEffect(() => {
    if ((!selection || !p) && d.playlists.length) setSelection((equipe[0] ?? perso[0])!.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.playlists, selection]);

  /** Toutes les cases occupées (scènes et séquences), pour ranger une séquence. */
  const occupees = () => [
    ...d.compositions.map((c) => ({ id: c.id, catalogue: c.catalogue, place: c.place })),
    ...d.playlists.filter((x) => x.catalogue != null).map((x) => ({ id: x.id, catalogue: x.catalogue!, place: x.place ?? 0 })),
  ];

  const enregistrer = async (n: Playlist) => {
    const r = await fdj().enregistrerPlaylist(n);
    if (!r.ok) d.signaler(r.message);
    await d.recharger();
  };
  const creer = async () => {
    const n: Playlist = { id: nouvelId(), titre: 'Nouvelle séquence', elements: [], boucle: true, modifieLe: new Date().toISOString(), catalogue: null, place: null, equipe: d.admin, publie: false };
    await enregistrer(n);
    setSelection(n.id);
  };
  const copier = async () => {
    if (!p) return;
    const n: Playlist = {
      ...structuredClone(p), id: nouvelId(), titre: `${p.titre} (${d.admin ? 'copie' : 'ma version'})`, equipe: d.admin, publie: false, enAttente: undefined,
      place: p.catalogue != null ? premiereCaseLibre(occupees(), p.catalogue) : null,
    };
    await enregistrer(n);
    setSelection(n.id);
  };
  const supprimer = async () => {
    if (!p || !confirm(`Supprimer la séquence « ${p.titre} » ?${p.equipe && p.publie ? '\n\nElle disparaîtra aussi de tous les postes.' : ''}`)) return;
    const r = await fdj().supprimerPlaylist(p.id);
    if (!r.ok) d.signaler(r.message);
    setSelection(null);
    await d.recharger();
  };
  const publier = async (publie: boolean) => {
    if (!p) return;
    const r = await fdj().publierPlaylist(p.id, publie);
    if (!r.ok) return d.signaler(r.message);
    d.informer(publiesEnPlus(r.valeur));
    await d.recharger();
  };
  const ranger = (valeur: string) => {
    if (!p) return;
    const catalogue = valeur ? Number(valeur) : null;
    void enregistrer({ ...p, catalogue, place: catalogue === null ? null : premiereCaseLibre(occupees().filter((o) => o.id !== p.id), catalogue) });
  };

  const libelle = (s: Source) => {
    if (s.genre === 'media') {
      const m = d.medias.find((x) => x.id === s.mediaId);
      return m ? `${m.type === 'video' ? 'Vidéo' : 'Image'} · ${m.titre}` : 'Média retiré (sera sauté)';
    }
    const id = s.genre === 'composition' ? s.compositionId : s.texteId;
    const c = d.compositions.find((x) => x.id === id);
    return c ? `Scène · ${c.titre}` : 'Scène supprimée (sera sautée)';
  };
  const estVideo = (s: Source) => s.genre === 'media' && d.medias.find((x) => x.id === s.mediaId)?.type === 'video';

  const ajouter = () => {
    if (!p || !ajout) return;
    const [genre, id] = ajout.split(':') as ['media' | 'composition', string];
    const source: Source = genre === 'media' ? { genre, mediaId: id } : { genre, compositionId: id };
    void enregistrer({ ...p, elements: [...p.elements, { id: nouvelId(), source, duree: DUREE_DEFAUT }] });
    setAjout('');
  };
  const majElement = (i: number, el: ElementPlaylist | null) => {
    if (!p) return;
    const elements = [...p.elements];
    if (el) elements[i] = el; else elements.splice(i, 1);
    void enregistrer({ ...p, elements });
  };
  const deplacer = (i: number, sens: -1 | 1) => {
    if (!p) return;
    const j = i + sens;
    if (j < 0 || j >= p.elements.length) return;
    const elements = [...p.elements];
    [elements[i], elements[j]] = [elements[j]!, elements[i]!];
    void enregistrer({ ...p, elements });
  };
  const lancer = async (index = 0) => {
    if (!p) return;
    const r = await fdj().lancerPlaylist(p.id, index);
    if (!r.ok) d.signaler(r.message);
  };

  const visuels = d.medias.filter((m) => m.type !== 'son' && (d.admin || m.publie));
  const scenes = [...d.compositions].sort((a, b) => a.catalogue - b.catalogue || a.place - b.place);
  const nomCatalogue = (n: number) => d.catalogues.find((c) => c.numero === n)?.nom ?? `Catalogue ${n}`;

  const ligne = (x: Playlist) => (
    <li key={x.id}>
      <button type="button" aria-current={x.id === selection ? 'true' : undefined} onClick={() => setSelection(x.id)}>
        {x.titre} <span className="doux">({x.elements.length})</span>
        {d.admin && x.equipe && <span className={`pastille ${x.publie ? 'ok' : 'neutre'}`}>{x.enAttente ? '⏳ ' : ''}{x.publie ? 'Publiée' : 'Privée'}</span>}
      </button>
    </li>
  );

  return (
    <section className="deux-colonnes">
      <div className="liste-laterale">
        <button type="button" className="petit" onClick={() => void creer()}>+ Nouvelle séquence</button>
        {!!equipe.length && <><div className="doux petit-texte">{d.admin ? 'Séquences de l’équipe' : 'Préparées par l’équipe'}</div><ul>{equipe.map(ligne)}</ul></>}
        {!!perso.length && <><div className="doux petit-texte">Mes séquences</div><ul>{perso.map(ligne)}</ul></>}
        {!d.playlists.length && <p className="doux">Aucune séquence. Une séquence enchaîne des scènes et des médias automatiquement.</p>}
      </div>
      {p && (
        <div className="editeur">
          <div className="ligne">
            <input className="titre-edition" defaultValue={p.titre} key={p.id} aria-label="Nom de la séquence" maxLength={120} disabled={lectureSeule}
              onBlur={(e) => { if (e.target.value.trim() && e.target.value !== p.titre) void enregistrer({ ...p, titre: e.target.value.trim() }); }} />
            <label className="case"><input type="checkbox" checked={p.boucle} disabled={lectureSeule} onChange={(e) => void enregistrer({ ...p, boucle: e.target.checked })} /> En boucle</label>
            <button type="button" className="petit" disabled={!p.elements.length} onClick={() => void lancer()}>▶ Lancer</button>
          </div>
          <div className="ligne">
            <label className="case">Sur le plateau :
              <select value={p.catalogue ?? ''} disabled={lectureSeule} onChange={(e) => ranger(e.target.value)} aria-label="Catalogue du plateau">
                <option value="">Pas sur le plateau</option>
                {d.catalogues.map((c) => <option key={c.numero} value={c.numero}>{c.nom}</option>)}
                {p.catalogue != null && !d.catalogues.some((c) => c.numero === p.catalogue) && <option value={p.catalogue}>{nomCatalogue(p.catalogue)}</option>}
              </select>
            </label>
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
          {!lectureSeule && (
            <div className="ligne">
              <select value={ajout} onChange={(e) => setAjout(e.target.value)} aria-label="Élément à ajouter">
                <option value="">Ajouter un élément…</option>
                <optgroup label="Scènes (Thématiques)">{scenes.map((c) => <option key={c.id} value={`composition:${c.id}`}>{nomCatalogue(c.catalogue)} · {c.titre}</option>)}</optgroup>
                <optgroup label="Médias">{visuels.map((m) => <option key={m.id} value={`media:${m.id}`}>{m.titre}</option>)}</optgroup>
              </select>
              <button type="button" className="secondaire petit" disabled={!ajout} onClick={ajouter}>Ajouter</button>
            </div>
          )}
          <ol className="elements">
            {p.elements.map((el, i) => (
              <li key={el.id}>
                <span className="numero">{i + 1}</span>
                <span className="libelle">{libelle(el.source)}</span>
                {estVideo(el.source)
                  ? <span className="doux petit-texte">jusqu’à la fin</span>
                  : (
                    <label className="duree">
                      <input type="number" min={1} max={3600} value={el.duree} aria-label="Durée en secondes" disabled={lectureSeule}
                        onChange={(e) => majElement(i, { ...el, duree: Math.max(1, Number(e.target.value) || 1) })} /> s
                    </label>
                  )}
                <button type="button" className="secondaire petit" onClick={() => void lancer(i)} title="Lancer à partir d’ici">▶</button>
                {!lectureSeule && (
                  <>
                    <button type="button" className="secondaire petit" disabled={i === 0} onClick={() => deplacer(i, -1)} aria-label="Monter">↑</button>
                    <button type="button" className="secondaire petit" disabled={i === p.elements.length - 1} onClick={() => deplacer(i, 1)} aria-label="Descendre">↓</button>
                    <button type="button" className="danger petit" onClick={() => majElement(i, null)} aria-label="Retirer">✕</button>
                  </>
                )}
              </li>
            ))}
          </ol>
          {!p.elements.length && <p className="doux">Séquence vide : ajoute des scènes ou des médias.</p>}
        </div>
      )}
    </section>
  );
}
