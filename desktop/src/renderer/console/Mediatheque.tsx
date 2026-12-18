// Médiathèque : médias publiés par les Admins et synchronisés sur ce poste.
import { useMemo, useState } from 'react';
import type { MediaLocal, TypeMedia } from '../../shared/types';
import type { Donnees } from './Principal';
import { fdj, tailleLisible } from './outils';

const TYPES: Record<TypeMedia, string> = { image: 'Image', video: 'Vidéo', son: 'Son' };

export const urlMedia = (id: string) => `fdj-media://m/${encodeURIComponent(id)}`;

function Vignette({ m }: { m: MediaLocal }) {
  if (!m.disponible) return <div className="vignette vide">Téléchargement…</div>;
  if (m.type === 'image') return <img className="vignette" src={urlMedia(m.id)} alt="" loading="lazy" draggable={false} />;
  if (m.type === 'video') return <video className="vignette" src={`${urlMedia(m.id)}#t=1`} muted preload="metadata" />;
  return <div className="vignette vide son" aria-hidden>♪</div>;
}

export function Mediatheque({ d }: { d: Donnees }) {
  const [filtre, setFiltre] = useState<TypeMedia | ''>('');
  const [recherche, setRecherche] = useState('');
  const [boucle, setBoucle] = useState(true);
  const liste = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return d.medias
      .filter((m) => (!filtre || m.type === filtre) && (!q || m.titre.toLowerCase().includes(q)))
      .sort((a, b) => a.titre.localeCompare(b.titre, 'fr'));
  }, [d.medias, filtre, recherche]);

  const diffuser = async (m: MediaLocal) => {
    if (!m.disponible) return d.signaler('Ce média n’est pas encore téléchargé sur le poste.');
    if (m.type === 'son') return fdj().jouerSon(m.id);
    const r = await fdj().diffuser({ genre: 'media', mediaId: m.id }, { boucle });
    if (!r.ok) d.signaler(r.message);
  };

  return (
    <section>
      <div className="outils">
        <input type="search" placeholder="Rechercher…" value={recherche} onChange={(e) => setRecherche(e.target.value)} aria-label="Rechercher un média" />
        <select value={filtre} onChange={(e) => setFiltre(e.target.value as TypeMedia | '')} aria-label="Type de média">
          <option value="">Tous les types</option>
          {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}s</option>)}
        </select>
        <label className="case"><input type="checkbox" checked={boucle} onChange={(e) => setBoucle(e.target.checked)} /> Vidéos en boucle</label>
      </div>
      {!d.medias.length && (
        <p className="vide">Aucun média sur ce poste. Les médias publiés par un administrateur dans le portail web arrivent ici à la synchronisation.</p>
      )}
      <ul className="grille">
        {liste.map((m) => (
          <li key={m.id}>
            <button type="button" className="carte-media" onDoubleClick={() => void diffuser(m)} title="Double-clic pour diffuser">
              <Vignette m={m} />
              <span className="titre-media">{m.titre}</span>
              <span className="doux petit-texte">{TYPES[m.type]} · {tailleLisible(m.taille)}</span>
            </button>
            <button type="button" className="petit diffuser" disabled={!m.disponible} onClick={() => void diffuser(m)}>
              {m.type === 'son' ? 'Jouer' : 'Diffuser'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
