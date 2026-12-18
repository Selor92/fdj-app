// Séquences (playlists) : enchaîner médias et scènes, avec une durée pour les images et les scènes.
import { useEffect, useState } from 'react';
import type { ElementPlaylist, Playlist, Source } from '../../shared/types';
import type { Donnees } from './Principal';
import { fdj, nouvelId } from './outils';

const DUREE_DEFAUT = 8;

export function Playlists({ d }: { d: Donnees }) {
  const [selection, setSelection] = useState<string | null>(null);
  const [ajout, setAjout] = useState('');
  const p = d.playlists.find((x) => x.id === selection) ?? null;

  useEffect(() => {
    if (!selection && d.playlists.length) setSelection(d.playlists[0]!.id);
  }, [d.playlists, selection]);

  const enregistrer = async (n: Playlist) => {
    await fdj().enregistrerPlaylist(n);
    await d.recharger();
  };
  const creer = async () => {
    const n: Playlist = { id: nouvelId(), titre: 'Nouvelle séquence', elements: [], boucle: true, modifieLe: new Date().toISOString() };
    await enregistrer(n);
    setSelection(n.id);
  };
  const supprimer = async () => {
    if (!p || !confirm(`Supprimer la séquence « ${p.titre} » ?`)) return;
    await fdj().supprimerPlaylist(p.id);
    setSelection(null);
    await d.recharger();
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

  const visuels = d.medias.filter((m) => m.type !== 'son');
  const scenes = [...d.compositions].sort((a, b) => a.catalogue - b.catalogue || a.place - b.place);

  return (
    <section className="deux-colonnes">
      <div className="liste-laterale">
        <button type="button" className="petit" onClick={() => void creer()}>+ Nouvelle séquence</button>
        <ul>
          {d.playlists.map((x) => (
            <li key={x.id}>
              <button type="button" aria-current={x.id === selection ? 'true' : undefined} onClick={() => setSelection(x.id)}>
                {x.titre} <span className="doux">({x.elements.length})</span>
              </button>
            </li>
          ))}
        </ul>
        {!d.playlists.length && <p className="doux">Aucune séquence. Une séquence enchaîne des scènes et des médias automatiquement.</p>}
      </div>
      {p && (
        <div className="editeur">
          <div className="ligne">
            <input className="titre-edition" defaultValue={p.titre} key={p.id} aria-label="Nom de la séquence" maxLength={120}
              onBlur={(e) => { if (e.target.value.trim() && e.target.value !== p.titre) void enregistrer({ ...p, titre: e.target.value.trim() }); }} />
            <label className="case"><input type="checkbox" checked={p.boucle} onChange={(e) => void enregistrer({ ...p, boucle: e.target.checked })} /> En boucle</label>
            <button type="button" className="danger petit" onClick={() => void supprimer()}>Supprimer</button>
            <button type="button" className="petit" disabled={!p.elements.length} onClick={() => void lancer()}>Lancer</button>
          </div>
          <div className="ligne">
            <select value={ajout} onChange={(e) => setAjout(e.target.value)} aria-label="Élément à ajouter">
              <option value="">Ajouter un élément…</option>
              <optgroup label="Scènes (Thématiques)">{scenes.map((c) => <option key={c.id} value={`composition:${c.id}`}>{c.titre}</option>)}</optgroup>
              <optgroup label="Médias">{visuels.map((m) => <option key={m.id} value={`media:${m.id}`}>{m.titre}</option>)}</optgroup>
            </select>
            <button type="button" className="secondaire petit" disabled={!ajout} onClick={ajouter}>Ajouter</button>
          </div>
          <ol className="elements">
            {p.elements.map((el, i) => (
              <li key={el.id}>
                <span className="numero">{i + 1}</span>
                <span className="libelle">{libelle(el.source)}</span>
                {estVideo(el.source)
                  ? <span className="doux petit-texte">jusqu’à la fin</span>
                  : (
                    <label className="duree">
                      <input type="number" min={1} max={3600} value={el.duree} aria-label="Durée en secondes"
                        onChange={(e) => majElement(i, { ...el, duree: Math.max(1, Number(e.target.value) || 1) })} /> s
                    </label>
                  )}
                <button type="button" className="secondaire petit" onClick={() => void lancer(i)} title="Lancer à partir d’ici">▶</button>
                <button type="button" className="secondaire petit" disabled={i === 0} onClick={() => deplacer(i, -1)} aria-label="Monter">↑</button>
                <button type="button" className="secondaire petit" disabled={i === p.elements.length - 1} onClick={() => deplacer(i, 1)} aria-label="Descendre">↓</button>
                <button type="button" className="danger petit" onClick={() => majElement(i, null)} aria-label="Retirer">✕</button>
              </li>
            ))}
          </ol>
          {!p.elements.length && <p className="doux">Séquence vide : ajoute des scènes ou des médias.</p>}
        </div>
      )}
    </section>
  );
}
