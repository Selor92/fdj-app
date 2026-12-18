// Suivi des envois de médias vers le VPS : on voit toujours ce qui part, où ça en est,
// ce qui a échoué et pourquoi.
import { useEffect, useState } from 'react';
import type { EnvoiMedia, PhaseEnvoi } from '../../shared/types';
import { fdj, tailleLisible } from './outils';

export function useEnvois(): EnvoiMedia[] {
  const [liste, setListe] = useState<EnvoiMedia[]>([]);
  useEffect(() => {
    let actif = true;
    void fdj().envois().then((l) => { if (actif) setListe(l); });
    const fin = fdj().surEnvois(setListe);
    return () => { actif = false; fin(); };
  }, []);
  return liste;
}

const actifs = (l: EnvoiMedia[]) => l.filter((e) => e.phase === 'attente' || e.phase === 'envoi' || e.phase === 'finalisation');

function duree(s: number): string {
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')}`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

const LIBELLES: Record<PhaseEnvoi, string> = {
  attente: 'En attente',
  envoi: 'Envoi',
  finalisation: 'Enregistrement sur le serveur…',
  termine: 'Envoyé',
  erreur: 'Échec',
  annule: 'Annulé',
};

/** Petit indicateur dans la barre du haut, visible depuis tous les onglets. */
export function IndicateurEnvois({ ouvrir }: { ouvrir: () => void }) {
  const liste = useEnvois();
  const enCours = actifs(liste);
  const erreurs = liste.filter((e) => e.phase === 'erreur').length;
  if (!enCours.length && !erreurs) return null;
  const total = enCours.reduce((t, e) => t + e.taille, 0);
  const fait = enCours.reduce((t, e) => t + e.envoye, 0);
  return (
    <button type="button" className={`indicateur-envois ${erreurs && !enCours.length ? 'echec' : ''}`} onClick={ouvrir}
      title="Voir le détail dans la Médiathèque">
      {enCours.length
        ? `⇡ Envoi ${enCours.length} fichier${enCours.length > 1 ? 's' : ''} · ${total ? Math.floor((fait / total) * 100) : 0} %`
        : `⚠ ${erreurs} envoi${erreurs > 1 ? 's' : ''} en échec`}
    </button>
  );
}

function Ligne({ e }: { e: EnvoiMedia }) {
  const pct = e.taille ? Math.min(100, Math.floor((e.envoye / e.taille) * 100)) : 0;
  let detail = '';
  if (e.phase === 'envoi') {
    detail = `${tailleLisible(e.envoye)} sur ${tailleLisible(e.taille)}`;
    if (e.debit > 0) detail += ` · ${tailleLisible(e.debit)}/s`;
    if (e.restantS !== null) detail += ` · encore ${duree(e.restantS)} environ`;
  } else if (e.phase === 'finalisation') {
    detail = 'Le fichier est parti, le serveur termine de l’enregistrer.';
  } else if (e.phase === 'termine') {
    detail = 'Il est dans la médiathèque, en privé jusqu’à sa publication.';
  } else if (e.phase === 'attente') {
    detail = tailleLisible(e.taille);
  }
  return (
    <li className={`envoi ${e.phase}`}>
      <div className="envoi-tete">
        <strong className="envoi-nom" title={e.nom}>{e.nom}</strong>
        <span className={`pastille envoi-${e.phase}`}>{e.phase === 'envoi' ? `${LIBELLES.envoi} ${pct} %` : LIBELLES[e.phase]}</span>
        {(e.phase === 'attente' || e.phase === 'envoi' || e.phase === 'finalisation') && (
          <button type="button" className="secondaire petit" onClick={() => void fdj().annulerEnvoi(e.id)}>Annuler</button>
        )}
        {(e.phase === 'erreur' || e.phase === 'annule') && !e.message?.startsWith('Format') && (
          <button type="button" className="petit" onClick={() => void fdj().reessayerEnvoi(e.id)}>Réessayer</button>
        )}
      </div>
      {(e.phase === 'envoi' || e.phase === 'finalisation') && (
        <progress className="progression" max={100} value={e.phase === 'finalisation' ? undefined : pct} />
      )}
      {e.message ? <div className="envoi-erreur">{e.message}</div> : detail && <div className="doux petit-texte">{detail}</div>}
    </li>
  );
}

/** Panneau de la Médiathèque : la file d'envoi détaillée. */
export function PanneauEnvois() {
  const liste = useEnvois();
  if (!liste.length) return null;
  const enCours = actifs(liste);
  const termines = liste.filter((e) => e.phase === 'termine').length;
  const erreurs = liste.filter((e) => e.phase === 'erreur').length;
  const total = enCours.reduce((t, e) => t + e.taille, 0);
  const fait = enCours.reduce((t, e) => t + e.envoye, 0);
  let titre: string;
  if (enCours.length) {
    titre = `Envoi en cours : ${enCours.length} fichier${enCours.length > 1 ? 's' : ''} restant${enCours.length > 1 ? 's' : ''}`;
  } else if (erreurs) {
    titre = `${termines} envoyé${termines > 1 ? 's' : ''}, ${erreurs} en échec`;
  } else {
    titre = `${termines} média${termines > 1 ? 's' : ''} envoyé${termines > 1 ? 's' : ''} ✓`;
  }
  return (
    <section className={`panneau-envois ${!enCours.length ? (erreurs ? 'echec' : 'fini') : ''}`} aria-live="polite">
      <div className="envois-entete">
        <strong>{titre}</strong>
        {enCours.length > 0 && total > 0 && (
          <span className="doux petit-texte">reste {tailleLisible(Math.max(0, total - fait))}</span>
        )}
        {!enCours.length && (
          <button type="button" className="secondaire petit" onClick={() => void fdj().viderEnvois()}>Fermer</button>
        )}
      </div>
      {!enCours.length && termines > 0 && (
        <p className="doux petit-texte">Les nouveaux médias sont privés : clique sur « Publier » pour les envoyer aux animateurs.</p>
      )}
      <ul>{liste.map((e) => <Ligne key={e.id} e={e} />)}</ul>
    </section>
  );
}
