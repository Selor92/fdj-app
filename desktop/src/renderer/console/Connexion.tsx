// Écrans d'accès : enrôlement du poste, connexion, double authentification, mot de passe.
import { useState, type ReactNode } from 'react';
import type { EtatApp, Resultat, ResultatConnexion } from '../../shared/types';
import { fdj } from './outils';

function Cadre({ titre, children, pied }: { titre: string; children: ReactNode; pied?: ReactNode }) {
  return (
    <div className="centre">
      <div className="boite">
        <div className="marque">FDJ Events</div>
        <h1>{titre}</h1>
        {children}
      </div>
      {pied}
    </div>
  );
}

function Message({ type, texte }: { type: 'erreur' | 'info' | 'succes'; texte: string | null }) {
  if (!texte) return null;
  return <div className={`message ${type}`} role={type === 'erreur' ? 'alert' : 'status'}>{texte}</div>;
}

/** Soumission de formulaire : désactive le bouton et affiche l'erreur éventuelle. */
function useEnvoi() {
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const envoyer = (fn: () => Promise<Resultat<unknown> | void>) => async (e: { preventDefault(): void }) => {
    e.preventDefault();
    setOccupe(true);
    setErreur(null);
    try {
      const r = await fn();
      if (r && !r.ok) setErreur(r.message);
    } catch (x) {
      setErreur((x as Error).message);
    } finally {
      setOccupe(false);
    }
  };
  return { occupe, erreur, setErreur, envoyer };
}

export function EcranEnrolement({ etat }: { etat: EtatApp }) {
  const [serveur, setServeur] = useState(etat.serveur);
  const [code, setCode] = useState('');
  const [avance, setAvance] = useState(false);
  const { occupe, erreur, envoyer } = useEnvoi();
  return (
    <Cadre titre="Enrôler ce poste" pied={<p className="version">Version {etat.version}</p>}>
      <Message type="erreur" texte={etat.message} />
      <p className="doux">Un administrateur crée le poste dans le portail web (onglet Postes) et te donne un code à usage unique, valable 24 h.</p>
      <form onSubmit={envoyer(() => fdj().enroler(serveur, code))}>
        <label htmlFor="code">Code d’enrôlement</label>
        <input id="code" className="code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX" autoFocus required maxLength={20} autoComplete="off" spellCheck={false} />
        {avance ? (
          <>
            <label htmlFor="serveur">Serveur</label>
            <input id="serveur" value={serveur} onChange={(e) => setServeur(e.target.value)} required />
          </>
        ) : (
          <button type="button" className="lien" onClick={() => setAvance(true)}>Changer de serveur ({etat.serveur.replace(/^https:\/\//, '')})</button>
        )}
        <Message type="erreur" texte={erreur} />
        <div className="actions-formulaire"><button type="submit" disabled={occupe}>{occupe ? 'Vérification…' : 'Enrôler le poste'}</button></div>
      </form>
    </Cadre>
  );
}

type Etape = { nom: 'identifiants' } | { nom: 'totp' } | { nom: 'enrolement' } | { nom: 'qr'; qr: string; secret: string };

export function EcranConnexion({ etat }: { etat: EtatApp }) {
  const [etape, setEtape] = useState<Etape>({ nom: 'identifiants' });
  const [email, setEmail] = useState(etat.utilisateur?.email ?? '');
  const [mdp, setMdp] = useState('');
  const [code, setCode] = useState('');
  const { occupe, erreur, setErreur, envoyer } = useEnvoi();

  const suite = (r: Resultat<ResultatConnexion>) => {
    if (r.ok) {
      if (r.valeur.etape === 'mfa') setEtape({ nom: 'totp' });
      if (r.valeur.etape === 'mfa_enrolement') setEtape({ nom: 'enrolement' });
      setCode('');
    } else if (r.code === 'jeton_mfa_invalide') {
      setEtape({ nom: 'identifiants' });
    }
    return r;
  };
  const recommencer = () => { setEtape({ nom: 'identifiants' }); setErreur(null); setMdp(''); };
  const pied = <p className="version">Poste « {etat.poste?.nom} » · version {etat.version}</p>;

  if (etape.nom === 'totp') {
    return (
      <Cadre titre="Double authentification" pied={pied}>
        <p className="doux">Saisis le code à 6 chiffres affiché par ton application d’authentification.</p>
        <form onSubmit={envoyer(async () => suite(await fdj().verifierTotp(code)))}>
          <label htmlFor="totp">Code</label>
          <input id="totp" className="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} autoFocus required pattern="\d{6}" />
          <Message type="erreur" texte={erreur} />
          <div className="actions-formulaire">
            <button type="button" className="secondaire" onClick={recommencer}>Retour</button>
            <button type="submit" disabled={occupe}>Valider</button>
          </div>
        </form>
      </Cadre>
    );
  }

  if (etape.nom === 'enrolement') {
    return (
      <Cadre titre="Configurer la double authentification" pied={pied}>
        <p>Première connexion : la double authentification est obligatoire. Installe une application d’authentification sur ton téléphone (Google Authenticator, Microsoft Authenticator…), puis continue.</p>
        <Message type="erreur" texte={erreur} />
        <div className="actions-formulaire">
          <button type="button" className="secondaire" onClick={recommencer}>Retour</button>
          <button type="button" disabled={occupe} onClick={envoyer(async () => {
            const r = await fdj().initierTotp();
            if (r.ok) setEtape({ nom: 'qr', ...r.valeur });
            return r;
          })}>Afficher le QR code</button>
        </div>
      </Cadre>
    );
  }

  if (etape.nom === 'qr') {
    return (
      <Cadre titre="Scanner le QR code" pied={pied}>
        <img className="qr" src={etape.qr} alt="QR code à scanner avec l’application d’authentification" />
        <p className="doux">Impossible de scanner ? Saisis cette clé dans l’application :</p>
        <p className="secret">{etape.secret}</p>
        <form onSubmit={envoyer(async () => suite(await fdj().activerTotp(code)))}>
          <label htmlFor="totp2">Code affiché par l’application</label>
          <input id="totp2" className="code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} autoFocus required pattern="\d{6}" />
          <Message type="erreur" texte={erreur} />
          <div className="actions-formulaire"><button type="submit" disabled={occupe}>Activer et se connecter</button></div>
        </form>
      </Cadre>
    );
  }

  return (
    <Cadre titre="Connexion" pied={pied}>
      <Message type="info" texte={etat.message} />
      <form onSubmit={envoyer(async () => suite(await fdj().connexion(email, mdp)))}>
        <label htmlFor="email">E-mail</label>
        <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={!email} required autoComplete="username" />
        <label htmlFor="mdp">Mot de passe</label>
        <input id="mdp" type="password" value={mdp} onChange={(e) => setMdp(e.target.value)} autoFocus={!!email} required autoComplete="current-password" />
        <Message type="erreur" texte={erreur} />
        <div className="actions-formulaire"><button type="submit" disabled={occupe}>{occupe ? 'Connexion…' : 'Se connecter'}</button></div>
      </form>
    </Cadre>
  );
}

export function EcranChangementMotDePasse() {
  const [actuel, setActuel] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [confirme, setConfirme] = useState('');
  const { occupe, erreur, setErreur, envoyer } = useEnvoi();
  return (
    <Cadre titre="Choisis ton mot de passe">
      <p className="doux">Remplace le mot de passe temporaire reçu de ton administrateur. Au moins 12 caractères ; une phrase de passe est idéale.</p>
      <form onSubmit={envoyer(async () => {
        if (nouveau !== confirme) { setErreur('Les deux mots de passe ne correspondent pas.'); return; }
        return fdj().changerMotDePasse(actuel, nouveau);
      })}>
        <label htmlFor="actuel">Mot de passe temporaire</label>
        <input id="actuel" type="password" value={actuel} onChange={(e) => setActuel(e.target.value)} autoFocus required autoComplete="current-password" />
        <label htmlFor="nouveau">Nouveau mot de passe</label>
        <input id="nouveau" type="password" value={nouveau} onChange={(e) => setNouveau(e.target.value)} required minLength={12} autoComplete="new-password" />
        <label htmlFor="confirme">Confirmation</label>
        <input id="confirme" type="password" value={confirme} onChange={(e) => setConfirme(e.target.value)} required autoComplete="new-password" />
        <Message type="erreur" texte={erreur} />
        <div className="actions-formulaire"><button type="submit" disabled={occupe}>Enregistrer</button></div>
      </form>
    </Cadre>
  );
}
