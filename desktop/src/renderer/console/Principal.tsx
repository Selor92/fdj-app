// Console de l'animateur : bandeau d'état, onglets de contenus, panneau « Antenne ».
import { useCallback, useEffect, useState } from 'react';
import type { Catalogue, Composition, EtatApp, EtatLecture, EtatPlaylist, EtatSortie, MediaLocal, Playlist } from '../../shared/types';
import { IndicateurEnvois } from './Envois';
import { duree, fdj, heure } from './outils';
import { Mediatheque } from './Mediatheque';
import { Plateau } from './Plateau';
import { Editeur } from './Editeur';
import { EditeurSequence } from './Playlists';

const ROLES = { super_admin: 'Super Admin', admin: 'Admin', user: 'User' } as const;
type Onglet = 'thematiques' | 'medias' | 'sequences' | 'jeux' | 'utilitaires';
/** Le menu du haut reprend celui de l'ancienne app. */
const ONGLETS: [Onglet, string][] = [
  ['medias', 'Médiathèque'], ['thematiques', 'Création'], ['sequences', 'Séquences'], ['jeux', 'Jeux'], ['utilitaires', 'Utilitaires'],
];

export interface Donnees {
  medias: MediaLocal[];
  compositions: Composition[];
  playlists: Playlist[];
  recharger: () => Promise<void>;
  signaler: (m: string) => void;
  /** Message d'information (vert), null : rien à dire. */
  informer: (m: string | null) => void;
  catalogues: Catalogue[];
  /** Admin ou Super Admin : voit le privé, ajoute, publie. */
  admin: boolean;
}

export function Principal({ etat }: { etat: EtatApp }) {
  const [onglet, setOnglet] = useState<Onglet>('thematiques');
  const [catalogue, setCatalogue] = useState(1);
  const [edition, setEdition] = useState<string | null>(null);
  const [medias, setMedias] = useState<MediaLocal[]>([]);
  const [compositions, setCompositions] = useState<Composition[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [alerte, setAlerte] = useState<{ texte: string; info?: boolean } | null>(null);
  const [catalogues, setCatalogues] = useState<Catalogue[]>([]);
  const [sequence, setSequence] = useState<string | null>(null);
  const [catalogueSeq, setCatalogueSeq] = useState(1);

  const recharger = useCallback(async () => {
    const [m, c, p, k] = await Promise.all([fdj().catalogue(), fdj().compositions(), fdj().playlists(), fdj().catalogues()]);
    setMedias(m);
    setCatalogues(k);
    setCompositions(c);
    setPlaylists(p.sort((a, b) => a.titre.localeCompare(b.titre, 'fr')));
  }, []);
  useEffect(() => {
    void recharger();
    return fdj().surCatalogue(() => void recharger());
  }, [recharger]);
  useEffect(() => {
    if (!alerte) return;
    const t = setTimeout(() => setAlerte(null), 5000);
    return () => clearTimeout(t);
  }, [alerte]);

  const admin = etat.utilisateur?.role === 'admin' || etat.utilisateur?.role === 'super_admin';
  const donnees: Donnees = {
    medias, compositions, playlists, catalogues, recharger, admin,
    signaler: (texte) => setAlerte({ texte }),
    informer: (texte) => { if (texte) setAlerte({ texte, info: true }); },
  };
  const s = etat.synchro;

  return (
    <div className="appli">
      <header className="barre">
        <div className="marque">FDJ Events</div>
        <nav className="onglets" aria-label="Contenus">
          {ONGLETS.map(([id, libelle]) => (
            <button key={id} type="button" aria-current={onglet === id ? 'page' : undefined} onClick={() => { setOnglet(id); setEdition(null); setSequence(null); }}>{libelle}</button>
          ))}
        </nav>
        <div className="etat-reseau">
          {admin && <IndicateurEnvois ouvrir={() => { setOnglet('medias'); setEdition(null); }} />}
          <span className={`pastille ${etat.enLigne ? 'ok' : 'alerte'}`}>{etat.enLigne ? 'En ligne' : 'Hors ligne'}</span>
          <span className="doux" title={s.erreur ?? undefined}>
            {s.enCours ? `Synchronisation… ${s.total ? `${s.fait}/${s.total}` : ''}` : `Synchro : ${heure(s.derniere)}`}
            {s.erreur && !s.enCours ? ' ⚠' : ''}
          </span>
          <button type="button" className="secondaire petit" disabled={s.enCours || !etat.enLigne} onClick={() => void fdj().synchroniser()}>Synchroniser</button>
        </div>
        <div className="qui">
          <span>{etat.utilisateur?.nom}</span>
          {etat.utilisateur && <span className={`pastille role-${etat.utilisateur.role}`}>{ROLES[etat.utilisateur.role]}</span>}
          <button type="button" className="secondaire petit" onClick={() => void fdj().deconnexion()}>Se déconnecter</button>
        </div>
      </header>
      {etat.message && <div className="bandeau info">{etat.message}</div>}
      <BandeauMiseAJour etat={etat} />
      {s.erreur && !s.enCours && <div className="bandeau alerte">Synchronisation incomplète : {s.erreur}</div>}
      {alerte && <div className={`bandeau ${alerte.info ? 'succes' : 'erreur'}`} role="alert">{alerte.texte}</div>}
      <div className="corps">
        <main className={`contenu ${onglet === 'thematiques' && edition ? 'edition' : ''}`}>
          {onglet === 'thematiques' && (edition
            ? <Editeur key={edition} d={donnees} id={edition} fermer={() => setEdition(null)} />
            : <Plateau d={donnees} genre="scene" catalogue={catalogue} setCatalogue={setCatalogue} ouvrir={setEdition} />)}
          {onglet === 'medias' && <Mediatheque d={donnees} />}
          {onglet === 'sequences' && (sequence
            ? <EditeurSequence key={sequence} d={donnees} id={sequence} fermer={() => setSequence(null)} ouvrir={setSequence} />
            : <Plateau d={donnees} genre="sequence" catalogue={catalogueSeq} setCatalogue={setCatalogueSeq} ouvrir={setSequence} />)}
          {onglet === 'jeux' && <Bientot titre="Jeux" texte="Illiko, la roue, le coffre-fort, le compteur, les chronos… Les jeux arrivent dans une prochaine version." />}
          {onglet === 'utilitaires' && <Bientot titre="Utilitaires" texte="Chronos, compte à rebours et autres outils d’animation arrivent dans une prochaine version." />}
        </main>
        <Antenne poste={etat.poste?.nom ?? ''} />
      </div>
    </div>
  );
}

function BandeauMiseAJour({ etat }: { etat: EtatApp }) {
  const m = etat.miseAJour;
  if (m.phase === 'telechargement' && !m.bloquante) {
    return <div className="bandeau info">Nouvelle version {m.version} en téléchargement ({Math.round(m.progression * 100)} %). Tu peux continuer à travailler.</div>;
  }
  if (m.phase !== 'prete') return null;
  const installer = () => {
    if (confirm(`Installer la version ${m.version} maintenant ?\n\nL’app va se fermer puis redémarrer toute seule (environ 30 secondes). La sortie TV s’éteint pendant ce temps.`)) {
      void fdj().installerMiseAJour();
    }
  };
  return (
    <div className="bandeau maj">
      <span>Nouvelle version <strong>{m.version}</strong> prête{m.notes ? ` : ${m.notes}` : ''}. Elle s’installera à la fermeture de l’app.</span>
      <button type="button" className="petit vert" onClick={installer}>Mettre à jour maintenant</button>
    </div>
  );
}

function Bientot({ titre, texte }: { titre: string; texte: string }) {
  return <div className="vide"><h1>{titre}</h1><p>{texte}</p></div>;
}

function Antenne({ poste }: { poste: string }) {
  const [sortie, setSortie] = useState<EtatSortie | null>(null);
  const [lecture, setLecture] = useState<EtatLecture | null>(null);
  const [playlist, setPlaylist] = useState<EtatPlaylist | null>(null);
  const [ecran, setEcran] = useState<string>('');

  useEffect(() => {
    void fdj().etatSortie().then(setSortie);
    const a = fdj().surSortie(setSortie);
    const b = fdj().surLecture(setLecture);
    const c = fdj().surPlaylist(setPlaylist);
    return () => { a(); b(); c(); };
  }, []);
  useEffect(() => {
    if (!sortie) return;
    if (sortie.ouverte) setEcran(sortie.ecranId === null ? 'fenetre' : String(sortie.ecranId));
    else if (!ecran) setEcran(String(sortie.ecrans.find((e) => !e.principal)?.id ?? 'fenetre'));
  }, [sortie, ecran]);

  // Raccourcis clavier (hors champs de saisie) : Espace = lecture/pause, Échap = noir.
  useEffect(() => {
    const touche = (e: KeyboardEvent) => {
      const cible = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(cible.tagName) || cible.isContentEditable) return;
      if (e.key === 'Escape') { e.preventDefault(); void fdj().noir(); }
      if (e.key === ' ' && lecture?.genre === 'video') { e.preventDefault(); void fdj().commande({ type: lecture.enLecture ? 'pause' : 'lecture' }); }
      if (e.key === 'ArrowRight' && playlist) { e.preventDefault(); void fdj().playlistSuivant(); }
      if (e.key === 'ArrowLeft' && playlist) { e.preventDefault(); void fdj().playlistPrecedent(); }
    };
    window.addEventListener('keydown', touche);
    return () => window.removeEventListener('keydown', touche);
  }, [lecture, playlist]);

  const ouvrir = () => void fdj().ouvrirSortie(ecran === 'fenetre' || !ecran ? null : Number(ecran));
  const video = lecture?.genre === 'video';

  return (
    <aside className="antenne" aria-label="Antenne">
      <h2>Antenne</h2>
      <div className="bloc">
        <label htmlFor="ecran">Sortie</label>
        <div className="ligne">
          <select id="ecran" value={ecran} onChange={(e) => setEcran(e.target.value)}>
            {sortie?.ecrans.map((e) => <option key={e.id} value={String(e.id)}>{e.libelle}</option>)}
            <option value="fenetre">Fenêtre (aperçu sur cet écran)</option>
          </select>
        </div>
        <div className="ligne">
          {sortie?.ouverte
            ? <><button type="button" className="secondaire petit" onClick={ouvrir}>Déplacer</button><button type="button" className="secondaire petit" onClick={() => void fdj().fermerSortie()}>Fermer la sortie</button></>
            : <button type="button" className="petit" onClick={ouvrir}>Ouvrir la sortie</button>}
        </div>
        {sortie && sortie.ecrans.length < 2 && <p className="doux petit-texte">Un seul écran détecté : branche le 2e écran (TV, projecteur) pour diffuser en plein écran.</p>}
      </div>

      <div className="bloc sur-antenne">
        <div className="doux petit-texte">À l’antenne</div>
        <div className="titre-antenne">{sortie?.ouverte ? (lecture?.titre ?? 'Noir') : 'Sortie fermée'}</div>
        {video && lecture && (
          <>
            <input type="range" aria-label="Position" min={0} max={lecture.duree || 0} step={0.1} value={lecture.temps}
              onChange={(e) => void fdj().commande({ type: 'position', secondes: Number(e.target.value) })} />
            <div className="ligne espace doux petit-texte"><span>{duree(lecture.temps)}</span><span>{duree(lecture.duree)}</span></div>
            <button type="button" className="petit" onClick={() => void fdj().commande({ type: lecture.enLecture ? 'pause' : 'lecture' })}>
              {lecture.enLecture ? 'Pause' : 'Lecture'}
            </button>
          </>
        )}
        <button type="button" className="danger grand" onClick={() => void fdj().noir()} title="Échap">Noir</button>
      </div>

      {playlist && (
        <div className="bloc">
          <div className="doux petit-texte">Séquence</div>
          <div className="titre-antenne">{playlist.titre}</div>
          <div className="doux">Élément {playlist.index + 1} / {playlist.total}</div>
          <div className="ligne">
            <button type="button" className="secondaire petit" onClick={() => void fdj().playlistPrecedent()} title="Flèche gauche">◀ Précédent</button>
            <button type="button" className="secondaire petit" onClick={() => void fdj().playlistSuivant()} title="Flèche droite">Suivant ▶</button>
          </div>
          <button type="button" className="secondaire petit" onClick={() => void fdj().arreterPlaylist()}>Arrêter l’enchaînement</button>
        </div>
      )}

      {lecture?.son && (
        <div className="bloc">
          <div className="doux petit-texte">Son</div>
          <div className="titre-antenne">{lecture.son.titre}</div>
          <button type="button" className="secondaire petit" onClick={() => void fdj().jouerSon(null)}>Couper le son</button>
        </div>
      )}

      <div className="bloc">
        <label htmlFor="volume">Volume {Math.round((sortie?.volume ?? 1) * 100)} %</label>
        <input id="volume" type="range" min={0} max={1} step={0.05} value={sortie?.volume ?? 1}
          onChange={(e) => void fdj().commande({ type: 'volume', valeur: Number(e.target.value) })} />
      </div>
      <p className="doux petit-texte pied">Poste « {poste} » · Échap = noir · Espace = lecture/pause</p>
    </aside>
  );
}
