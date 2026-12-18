import type { EtatApp } from '../../shared/types';
import { fdj, useEtatApp } from './outils';
import { EcranChangementMotDePasse, EcranConnexion, EcranEnrolement } from './Connexion';
import { Principal } from './Principal';

export function App() {
  const etat = useEtatApp();
  if (!etat || etat.phase === 'demarrage') return <div className="centre"><p className="doux">Démarrage…</p></div>;
  if (etat.miseAJour.bloquante && etat.miseAJour.phase === 'telechargement') return <EcranMiseAJour etat={etat} />;
  if (etat.phase === 'enrolement') return <EcranEnrolement etat={etat} />;
  if (etat.phase === 'connexion') return <EcranConnexion etat={etat} />;
  if (etat.doitChangerMotDePasse) return <EcranChangementMotDePasse />;
  return <Principal etat={etat} />;
}

/** Au lancement, une nouvelle version s'installe toute seule (l'app redémarre ensuite). */
function EcranMiseAJour({ etat }: { etat: EtatApp }) {
  const m = etat.miseAJour;
  return (
    <div className="centre">
      <div className="boite">
        <div className="marque">FDJ Events</div>
        <h1>Mise à jour vers la version {m.version}</h1>
        <p>L’app se met à jour toute seule et redémarre dans un instant. Tu n’as rien à faire.</p>
        {m.notes && <p className="doux">Nouveautés : {m.notes}</p>}
        <progress className="progression" max={1} value={m.progression} />
        <p className="doux petit-texte">{Math.round(m.progression * 100)} % téléchargés</p>
        <button type="button" className="lien" onClick={() => void fdj().continuerSansMiseAJour()}>
          Continuer sans attendre (la mise à jour se fera à la fermeture de l’app)
        </button>
      </div>
      <p className="version">Version actuelle {etat.version}</p>
    </div>
  );
}
