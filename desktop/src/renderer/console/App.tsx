import { useEtatApp } from './outils';
import { EcranChangementMotDePasse, EcranConnexion, EcranEnrolement } from './Connexion';
import { Principal } from './Principal';

export function App() {
  const etat = useEtatApp();
  if (!etat || etat.phase === 'demarrage') return <div className="centre"><p className="doux">Démarrage…</p></div>;
  if (etat.phase === 'enrolement') return <EcranEnrolement etat={etat} />;
  if (etat.phase === 'connexion') return <EcranConnexion etat={etat} />;
  if (etat.doitChangerMotDePasse) return <EcranChangementMotDePasse />;
  return <Principal etat={etat} />;
}
