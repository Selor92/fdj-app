// Portail d'administration FDJ Events.
// Aucun texte venant du serveur n'est inséré comme HTML : tout passe par textContent.

const CLE_RAFRAICHISSEMENT = 'fdj_rafraichissement';
const racine = document.getElementById('app');

const etat = {
  acces: null,
  accesExpireA: 0,
  moi: null,
  onglet: 'comptes',
};

const ROLES = { super_admin: 'Super Admin', admin: 'Admin', user: 'User' };

// ---------- Outils DOM ----------

function h(tag, attrs = {}, ...enfants) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const e of enfants.flat()) {
    if (e === null || e === undefined || e === false) continue;
    el.append(e instanceof Node ? e : document.createTextNode(String(e)));
  }
  return el;
}

function afficher(...noeuds) {
  racine.replaceChildren(...noeuds);
  const champ = racine.querySelector('[autofocus]');
  if (champ) champ.focus();
}

function message(type, texte) {
  return h('div', { class: `message ${type}`, role: type === 'erreur' ? 'alert' : 'status' }, texte);
}

function dateFr(v) {
  if (!v) return '—';
  return new Date(v).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' });
}

function pastille(texte, type) {
  return h('span', { class: `pastille ${type}` }, texte);
}

/** Bouton qui demande un second clic pour confirmer une action sensible. */
function boutonConfirme(libelle, action, classe = 'danger petit') {
  let arme = false;
  let minuterie;
  const b = h('button', { type: 'button', class: classe }, libelle);
  b.addEventListener('click', async () => {
    if (!arme) {
      arme = true;
      b.textContent = 'Confirmer ?';
      b.classList.add('confirmer');
      minuterie = setTimeout(() => { arme = false; b.textContent = libelle; b.classList.remove('confirmer'); }, 4000);
      return;
    }
    clearTimeout(minuterie);
    b.disabled = true;
    try {
      await action();
    } finally {
      b.disabled = false;
    }
  });
  return b;
}

function blocACopier(titre, valeur, explication) {
  const bouton = h('button', { type: 'button', class: 'secondaire petit' }, 'Copier');
  bouton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(valeur);
      bouton.textContent = 'Copié';
    } catch {
      bouton.textContent = 'Sélectionne et copie';
    }
  });
  return h('div', { class: 'message succes' },
    h('strong', {}, titre),
    h('div', { class: 'a-copier' }, h('code', {}, valeur), bouton),
    explication ? h('p', { class: 'doux', style: undefined }, explication) : null);
}

/** Soumission de formulaire avec bouton désactivé et zone d'erreur. */
function surSoumission(form, zoneErreur, fn) {
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    zoneErreur.replaceChildren();
    const boutons = form.querySelectorAll('button');
    boutons.forEach((b) => (b.disabled = true));
    try {
      await fn(new FormData(form));
    } catch (e) {
      zoneErreur.replaceChildren(message('erreur', e.message));
    } finally {
      boutons.forEach((b) => (b.disabled = false));
    }
  });
}

// ---------- Appels à l'API ----------

class ErreurApi extends Error {
  constructor(statut, code, texte) {
    super(texte);
    this.statut = statut;
    this.code = code;
  }
}

async function brut(methode, url, corps, jeton) {
  const entetes = {};
  if (corps !== undefined) entetes['content-type'] = 'application/json';
  if (jeton) entetes.authorization = `Bearer ${jeton}`;
  let r;
  try {
    r = await fetch(url, { method: methode, headers: entetes, body: corps === undefined ? undefined : JSON.stringify(corps) });
  } catch {
    throw new ErreurApi(0, 'reseau', 'Serveur injoignable. Vérifie ta connexion.');
  }
  const donnees = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text();
  if (!r.ok) {
    let texte = donnees?.message ?? `Erreur ${r.status}`;
    if (donnees?.details?.length) texte += ' ' + donnees.details.map((d) => `${d.champ} : ${d.message}`).join(' ; ');
    throw new ErreurApi(r.status, donnees?.erreur ?? 'erreur', texte);
  }
  return donnees;
}

function enregistrerJetons(j) {
  etat.acces = j.jetonAcces;
  etat.accesExpireA = Date.now() + (j.expireDans - 30) * 1000;
  sessionStorage.setItem(CLE_RAFRAICHISSEMENT, j.jetonRafraichissement);
}

function oublierSession() {
  etat.acces = null;
  etat.moi = null;
  sessionStorage.removeItem(CLE_RAFRAICHISSEMENT);
}

let rafraichissementEnCours = null;
async function rafraichirAcces() {
  const jeton = sessionStorage.getItem(CLE_RAFRAICHISSEMENT);
  if (!jeton) throw new ErreurApi(401, 'session', 'Session terminée.');
  // Un seul rafraîchissement à la fois : le jeton n'est utilisable qu'une fois.
  rafraichissementEnCours ??= brut('POST', '/auth/rafraichir', { jetonRafraichissement: jeton })
    .then(enregistrerJetons)
    .finally(() => { rafraichissementEnCours = null; });
  return rafraichissementEnCours;
}

/** Appel authentifié : renouvelle le jeton si besoin, renvoie à la connexion si la session est finie. */
async function api(methode, url, corps) {
  try {
    if (!etat.acces || Date.now() > etat.accesExpireA) await rafraichirAcces();
    return await brut(methode, url, corps, etat.acces);
  } catch (e) {
    if (e.statut === 401 && ['jeton_invalide', 'session_revoquee', 'non_authentifie', 'session'].includes(e.code)) {
      oublierSession();
      ecranConnexion('Ta session a expiré ou a été coupée. Reconnecte-toi.');
      throw new ErreurApi(401, 'session', 'Session terminée.');
    }
    throw e;
  }
}

// ---------- Passkeys (WebAuthn) ----------

function passkeysDisponibles() {
  return !!(window.PublicKeyCredential?.parseCreationOptionsFromJSON && window.PublicKeyCredential?.parseRequestOptionsFromJSON);
}

async function creerPasskey(options) {
  if (!passkeysDisponibles()) throw new Error('Ce navigateur ne gère pas les passkeys. Utilise une version récente de Chrome, Edge, Safari ou Firefox.');
  try {
    const cred = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) });
    return cred.toJSON();
  } catch (e) {
    throw new Error(e?.name === 'NotAllowedError' ? 'Création de la passkey annulée.' : `Passkey impossible : ${e.message}`);
  }
}

async function utiliserPasskey(options) {
  if (!passkeysDisponibles()) throw new Error('Ce navigateur ne gère pas les passkeys.');
  try {
    const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
    return cred.toJSON();
  } catch (e) {
    throw new Error(e?.name === 'NotAllowedError' ? 'Passkey annulée.' : `Passkey impossible : ${e.message}`);
  }
}

// ---------- Connexion ----------

/** Lien « Télécharger l'app desktop » vers la dernière version publiée (rempli dès que le serveur répond). */
function boutonTelecharger(classe = '') {
  const lien = h('a', { class: `bouton-lien ${classe}`.trim(), href: '/telecharger', hidden: true }, 'Télécharger l’app desktop');
  fetch('/mises-a-jour/derniere', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((v) => {
      if (!v?.version) return;
      lien.href = v.url;
      lien.setAttribute('download', v.fichier);
      lien.title = `FDJ Events ${v.version} pour Windows (${tailleLisible(v.taille)})`;
      lien.textContent = `Télécharger l’app desktop · ${v.version}`;
      lien.hidden = false;
    })
    .catch(() => { /* pas de version publiée : pas de bouton */ });
  return lien;
}

function cadreConnexion(...contenu) {
  return h('div', { class: 'centre' }, h('div', { class: 'boite' }, h('div', { class: 'marque' }, 'FDJ Events · Administration'), ...contenu));
}

function ecranConnexion(info) {
  const erreur = h('div');
  const form = h('form', { novalidate: true },
    h('h1', {}, 'Connexion'),
    info ? message('info', info) : null,
    h('label', { for: 'email' }, 'E-mail'),
    h('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'username', required: true, autofocus: true }),
    h('label', { for: 'mdp' }, 'Mot de passe'),
    h('input', { id: 'mdp', name: 'motDePasse', type: 'password', autocomplete: 'current-password', required: true }),
    erreur,
    h('div', { class: 'actions-formulaire' }, h('button', { type: 'submit' }, 'Continuer')));
  surSoumission(form, erreur, async (d) => {
    const r = await brut('POST', '/auth/connexion', { email: d.get('email'), motDePasse: d.get('motDePasse') });
    if (r.etape === 'mfa') ecranVerificationMfa(r);
    else ecranEnrolementMfa(r.jetonMfa);
  });
  afficher(cadreConnexion(form, h('div', { class: 'telechargement' }, boutonTelecharger('secondaire'))));
}

function ecranVerificationMfa({ jetonMfa, methodes }) {
  const erreur = h('div');
  const contenu = [h('h1', {}, 'Double authentification')];
  if (methodes.includes('totp')) {
    const form = h('form', {},
      h('p', {}, 'Saisis le code à 6 chiffres affiché par ton application d’authentification.'),
      h('label', { for: 'code' }, 'Code'),
      h('input', { id: 'code', name: 'code', class: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, required: true, autofocus: true }),
      h('div', { class: 'actions-formulaire' }, h('button', { type: 'submit' }, 'Valider')));
    surSoumission(form, erreur, async (d) => {
      await sessionOuverte(await brut('POST', '/auth/mfa/totp', { jetonMfa, code: String(d.get('code')).trim() }));
    });
    contenu.push(form);
  }
  if (methodes.includes('passkey')) {
    const b = h('button', { type: 'button', class: methodes.includes('totp') ? 'secondaire' : '' }, 'Utiliser une passkey');
    b.addEventListener('click', async () => {
      erreur.replaceChildren();
      b.disabled = true;
      try {
        const options = await brut('POST', '/auth/mfa/passkey/options', { jetonMfa });
        await sessionOuverte(await brut('POST', '/auth/mfa/passkey', { jetonMfa, reponse: await utiliserPasskey(options) }));
      } catch (e) {
        erreur.replaceChildren(message('erreur', e.message));
      } finally {
        b.disabled = false;
      }
    });
    contenu.push(h('div', { class: 'actions-formulaire' }, b));
  }
  contenu.push(erreur, h('p', { class: 'doux' }, h('button', { type: 'button', class: 'lien', onclick: () => ecranConnexion() }, 'Recommencer')));
  afficher(cadreConnexion(...contenu));
}

function ecranEnrolementMfa(jetonMfa) {
  const erreur = h('div');
  const totp = h('button', { type: 'button' }, 'Application sur mon téléphone');
  const passkey = h('button', { type: 'button', class: 'secondaire' }, 'Passkey (Windows Hello, Touch ID, clé USB)');
  totp.addEventListener('click', async () => {
    try {
      ecranQrTotp(jetonMfa, await brut('POST', '/mfa/totp/initier', { jetonMfa }));
    } catch (e) {
      erreur.replaceChildren(message('erreur', e.message));
    }
  });
  passkey.addEventListener('click', async () => {
    erreur.replaceChildren();
    passkey.disabled = true;
    try {
      const options = await brut('POST', '/mfa/passkey/initier', { jetonMfa });
      const reponse = await creerPasskey(options);
      await sessionOuverte(await brut('POST', '/mfa/passkey/activer', { jetonMfa, reponse, nom: 'Passkey' }));
    } catch (e) {
      erreur.replaceChildren(message('erreur', e.message));
    } finally {
      passkey.disabled = false;
    }
  });
  afficher(cadreConnexion(
    h('h1', {}, 'Configure ta double authentification'),
    h('p', {}, 'Elle est obligatoire. Choisis comment confirmer ton identité à chaque connexion :'),
    h('div', { class: 'actions-formulaire' }, totp),
    passkeysDisponibles() ? h('div', { class: 'actions-formulaire' }, passkey) : null,
    erreur,
    h('p', { class: 'doux' }, 'Applications compatibles : Google Authenticator, Microsoft Authenticator, 1Password, Bitwarden…'),
  ));
}

function ecranQrTotp(jetonMfa, { qr, secret }) {
  const erreur = h('div');
  const form = h('form', {},
    h('h1', {}, 'Scanne ce QR code'),
    h('p', {}, 'Dans ton application d’authentification, ajoute un compte et scanne le code :'),
    h('img', { class: 'qr', src: qr, alt: 'QR code de configuration' }),
    h('p', { class: 'doux' }, 'Pas d’appareil photo ? Saisis cette clé à la main :'),
    h('p', { class: 'secret' }, secret.replace(/(.{4})/g, '$1 ').trim()),
    h('label', { for: 'code' }, 'Code affiché par l’application'),
    h('input', { id: 'code', name: 'code', class: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, required: true, autofocus: true }),
    erreur,
    h('div', { class: 'actions-formulaire' }, h('button', { type: 'submit' }, 'Activer')));
  surSoumission(form, erreur, async (d) => {
    await sessionOuverte(await brut('POST', '/mfa/totp/activer', { jetonMfa, code: String(d.get('code')).trim() }));
  });
  afficher(cadreConnexion(form));
}

async function sessionOuverte(jetons) {
  enregistrerJetons(jetons);
  await chargerMoi();
}

async function chargerMoi() {
  etat.moi = await api('GET', '/moi');
  if (etat.moi.doitChangerMotDePasse) return ecranNouveauMotDePasse();
  if (etat.moi.role === 'user') etat.onglet = 'moi';
  return ecranPrincipal();
}

function ecranNouveauMotDePasse() {
  const erreur = h('div');
  const form = h('form', {},
    h('h1', {}, 'Choisis ton mot de passe'),
    h('p', {}, 'Remplace le mot de passe temporaire. Au moins 12 caractères ; une phrase de plusieurs mots est idéale.'),
    h('label', { for: 'actuel' }, 'Mot de passe temporaire'),
    h('input', { id: 'actuel', name: 'actuel', type: 'password', autocomplete: 'current-password', required: true, autofocus: true }),
    h('label', { for: 'nouveau' }, 'Nouveau mot de passe'),
    h('input', { id: 'nouveau', name: 'nouveau', type: 'password', autocomplete: 'new-password', minlength: 12, required: true }),
    h('label', { for: 'confirmation' }, 'Confirmation'),
    h('input', { id: 'confirmation', name: 'confirmation', type: 'password', autocomplete: 'new-password', required: true }),
    erreur,
    h('div', { class: 'actions-formulaire' }, h('button', { type: 'submit' }, 'Enregistrer')));
  surSoumission(form, erreur, async (d) => {
    if (d.get('nouveau') !== d.get('confirmation')) throw new Error('Les deux mots de passe ne correspondent pas.');
    await api('POST', '/moi/mot-de-passe', { actuel: d.get('actuel'), nouveau: d.get('nouveau') });
    await chargerMoi();
  });
  afficher(cadreConnexion(form));
}

// ---------- Application ----------

function ongletsDisponibles() {
  const admin = etat.moi.role === 'super_admin' || etat.moi.role === 'admin';
  return [
    admin && ['comptes', 'Comptes'],
    admin && ['medias', 'Médiathèque'],
    admin && ['postes', 'Postes'],
    admin && ['journal', 'Journal'],
    etat.moi.role === 'super_admin' && ['versions', 'Versions de l’app'],
    ['moi', 'Mon compte'],
  ].filter(Boolean);
}

function ecranPrincipal() {
  const zone = h('main');
  const nav = h('nav', { class: 'onglets', 'aria-label': 'Sections' },
    ongletsDisponibles().map(([id, libelle]) => h('button', {
      type: 'button',
      'aria-current': etat.onglet === id ? 'page' : undefined,
      onclick: () => { etat.onglet = id; ecranPrincipal(); },
    }, libelle)));
  const deconnexion = h('button', { type: 'button', class: 'secondaire petit' }, 'Se déconnecter');
  deconnexion.addEventListener('click', async () => {
    try { await api('POST', '/auth/deconnexion'); } catch { /* session déjà finie */ }
    oublierSession();
    ecranConnexion('Tu es déconnecté.');
  });
  afficher(
    h('header', { class: 'barre' },
      h('div', { class: 'marque' }, 'FDJ Events'),
      nav,
      h('div', { class: 'qui' }, boutonTelecharger('petit secondaire'), h('span', {}, etat.moi.nom), pastille(ROLES[etat.moi.role], `role-${etat.moi.role}`), deconnexion)),
    zone,
  );
  const vues = { comptes: vueComptes, medias: vueMedias, postes: vuePostes, journal: vueJournal, versions: vueVersions, moi: vueMoi };
  (vues[etat.onglet] ?? vueMoi)(zone).catch((e) => {
    if (e.code !== 'session') zone.replaceChildren(message('erreur', e.message));
  });
}

// ----- Comptes -----

function peutGerer(role) {
  return etat.moi.role === 'super_admin' || (etat.moi.role === 'admin' && role === 'user');
}

async function vueComptes(zone) {
  const retour = h('div');
  const liste = h('div', { class: 'defilement' }, h('p', { class: 'vide' }, 'Chargement…'));

  const rolesPossibles = etat.moi.role === 'super_admin' ? ['user', 'admin', 'super_admin'] : ['user'];
  const erreur = h('div');
  const form = h('form', {},
    h('div', { class: 'ligne-formulaire' },
      h('div', {}, h('label', { for: 'c-nom' }, 'Nom'), h('input', { id: 'c-nom', name: 'nom', required: true, maxlength: 120 })),
      h('div', {}, h('label', { for: 'c-email' }, 'E-mail'), h('input', { id: 'c-email', name: 'email', type: 'email', required: true })),
      h('div', {}, h('label', { for: 'c-role' }, 'Rôle'), h('select', { id: 'c-role', name: 'role' }, rolesPossibles.map((r) => h('option', { value: r }, ROLES[r])))),
      h('div', { style: undefined }, h('button', { type: 'submit' }, 'Créer le compte'))),
    erreur);
  surSoumission(form, erreur, async (d) => {
    const r = await api('POST', '/comptes', { nom: d.get('nom'), email: d.get('email'), role: d.get('role') });
    form.reset();
    retour.replaceChildren(blocACopier(`Compte créé pour ${d.get('email')}. Mot de passe temporaire :`, r.motDePasseTemporaire,
      'Transmets-le par un canal sûr (pas dans le même message que l’e-mail). Il ne sera plus affiché. À la première connexion, la personne configurera sa double authentification puis choisira son mot de passe.'));
    await charger();
  });

  zone.replaceChildren(
    h('section', { class: 'carte' }, h('h2', {}, 'Nouveau compte'), form, retour),
    h('section', { class: 'carte' }, h('div', { class: 'entete-section' }, h('h2', {}, 'Comptes')), liste),
  );

  async function action(fn) {
    retour.replaceChildren();
    try {
      const r = await fn();
      if (r?.motDePasseTemporaire) retour.replaceChildren(blocACopier('Nouveau mot de passe temporaire :', r.motDePasseTemporaire, 'À transmettre par un canal sûr. Ses sessions ouvertes ont été coupées.'));
      await charger();
    } catch (e) {
      if (e.code !== 'session') retour.replaceChildren(message('erreur', e.message));
    }
    retour.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function charger() {
    const comptes = await api('GET', '/comptes');
    const lignes = comptes.map((c) => {
      const etats = [
        c.actif ? null : pastille('Désactivé', 'ko'),
        c.bloque ? pastille('Bloqué', 'ko') : null,
        c.mfaConfiguree ? pastille('MFA OK', 'ok') : pastille('MFA à configurer', 'alerte'),
        c.doitChangerMotDePasse ? pastille('Mot de passe temporaire', 'neutre') : null,
      ];
      const moi = c.id === etat.moi.id;
      const actions = [];
      if (!moi && peutGerer(c.role)) {
        if (etat.moi.role === 'super_admin') {
          const sel = h('select', { class: 'petit', 'aria-label': `Rôle de ${c.nom}` }, ['user', 'admin', 'super_admin'].map((r) => h('option', { value: r, selected: r === c.role }, ROLES[r])));
          sel.addEventListener('change', () => action(() => api('PATCH', `/comptes/${c.id}`, { role: sel.value })));
          actions.push(sel);
        }
        actions.push(c.actif
          ? boutonConfirme('Désactiver', () => action(() => api('PATCH', `/comptes/${c.id}`, { actif: false })))
          : h('button', { type: 'button', class: 'secondaire petit', onclick: () => action(() => api('PATCH', `/comptes/${c.id}`, { actif: true })) }, 'Réactiver'));
        if (c.bloque) actions.push(h('button', { type: 'button', class: 'secondaire petit', onclick: () => action(() => api('POST', `/comptes/${c.id}/debloquer`, {})) }, 'Débloquer'));
        actions.push(boutonConfirme('Nouveau mot de passe', () => action(() => api('POST', `/comptes/${c.id}/reinitialiser-mot-de-passe`, {}))));
        if (c.mfaConfiguree) actions.push(boutonConfirme('Réinitialiser la MFA', () => action(() => api('POST', `/comptes/${c.id}/reinitialiser-mfa`, {}))));
        actions.push(boutonConfirme('Couper les sessions', () => action(() => api('POST', `/comptes/${c.id}/revoquer-sessions`, {}))));
      }
      return h('tr', {},
        h('td', {}, h('strong', {}, c.nom), moi ? h('span', { class: 'doux' }, ' (toi)') : null),
        h('td', { class: 'email' }, c.email),
        h('td', {}, pastille(ROLES[c.role], `role-${c.role}`)),
        h('td', {}, etats),
        h('td', {}, dateFr(c.derniereConnexion)),
        h('td', { class: 'actions' }, h('div', { class: 'boutons' }, actions)));
    });
    liste.replaceChildren(h('table', {},
      h('thead', {}, h('tr', {}, ['Nom', 'E-mail', 'Rôle', 'État', 'Dernière connexion', 'Actions'].map((t) => h('th', {}, t)))),
      h('tbody', {}, lignes.length ? lignes : h('tr', {}, h('td', { colspan: 6, class: 'vide' }, 'Aucun compte.')))));
  }
  await charger();
}

// ----- Médiathèque -----

const TYPES_MEDIA = { image: 'Image', video: 'Vidéo', son: 'Son' };
const ACCEPTES = 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,audio/mpeg,audio/mp4,audio/wav,audio/ogg,.mp3,.m4a,.wav,.ogg';
const MIME_PAR_EXTENSION = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

function tailleLisible(o) {
  if (o < 1024) return `${o} o`;
  if (o < 1024 ** 2) return `${(o / 1024).toFixed(0)} Ko`;
  if (o < 1024 ** 3) return `${(o / 1024 ** 2).toFixed(1)} Mo`;
  return `${(o / 1024 ** 3).toFixed(2)} Go`;
}

/** Envoi d'un fichier avec suivi de progression (XMLHttpRequest, que fetch ne permet pas). */
async function envoyerFichier(fichier, titre, progression) {
  const mime = fichier.type || MIME_PAR_EXTENSION[fichier.name.split('.').pop().toLowerCase()] || 'application/octet-stream';
  return envoyerVers(`/medias?${new URLSearchParams({ titre, nom: fichier.name })}`, fichier, mime, progression);
}

async function envoyerVers(url, fichier, mime, progression) {
  if (!etat.acces || Date.now() > etat.accesExpireA) await rafraichirAcces();
  return new Promise((resoudre, rejeter) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    x.setRequestHeader('authorization', `Bearer ${etat.acces}`);
    x.setRequestHeader('content-type', mime);
    x.upload.addEventListener('progress', (e) => { if (e.lengthComputable) progression(e.loaded / e.total); });
    x.addEventListener('load', () => {
      let d = null;
      try { d = JSON.parse(x.responseText); } catch { /* réponse non JSON */ }
      if (x.status >= 200 && x.status < 300) resoudre(d);
      else rejeter(new ErreurApi(x.status, d?.erreur ?? 'erreur', d?.message ?? `Erreur ${x.status}`));
    });
    x.addEventListener('error', () => rejeter(new ErreurApi(0, 'reseau', 'Envoi interrompu. Vérifie ta connexion.')));
    x.send(fichier);
  });
}

async function vueMedias(zone) {
  const retour = h('div');
  const apercu = h('div', { class: 'apercu' });
  const liste = h('div', { class: 'defilement' }, h('p', { class: 'vide' }, 'Chargement…'));
  const erreur = h('div');
  const barre = h('progress', { max: 1, value: 0, hidden: true });
  const champFichier = h('input', { id: 'm-fichier', name: 'fichier', type: 'file', accept: ACCEPTES, required: true, multiple: true });
  const champTitre = h('input', { id: 'm-titre', name: 'titre', maxlength: 200, placeholder: 'par défaut : nom du fichier' });
  const form = h('form', {},
    h('p', { class: 'doux' }, 'Images (PNG, JPEG, WebP, GIF), vidéos (MP4 H.264, WebM) et sons (MP3, M4A, WAV, OGG), 4 Go maximum. Un média ajouté reste privé tant que tu ne le publies pas : une fois publié, il arrive automatiquement sur les postes à leur prochaine synchronisation.'),
    h('div', { class: 'ligne-formulaire' },
      h('div', {}, h('label', { for: 'm-fichier' }, 'Fichier(s)'), champFichier),
      h('div', {}, h('label', { for: 'm-titre' }, 'Titre'), champTitre),
      h('div', {}, h('button', { type: 'submit' }, 'Ajouter'))),
    barre, erreur);
  surSoumission(form, erreur, async () => {
    const fichiers = [...champFichier.files];
    barre.hidden = false;
    let n = 0;
    try {
      for (const f of fichiers) {
        const titre = (fichiers.length === 1 && champTitre.value.trim()) || f.name.replace(/\.[^.]+$/, '');
        retour.replaceChildren(message('info', `Envoi de « ${f.name} » (${n + 1}/${fichiers.length}, ${tailleLisible(f.size)})…`));
        await envoyerFichier(f, titre, (p) => { barre.value = (n + p) / fichiers.length; });
        n++;
      }
      form.reset();
      retour.replaceChildren(message('succes', `${n} média(s) ajouté(s). Publie-les pour les rendre disponibles sur les postes.`));
    } finally {
      barre.hidden = true;
      barre.value = 0;
      await charger();
    }
  });

  zone.replaceChildren(
    h('section', { class: 'carte' }, h('h2', {}, 'Ajouter des médias'), form, retour),
    h('section', { class: 'carte' }, h('h2', {}, 'Médiathèque'), apercu, liste),
  );

  async function action(fn) {
    try {
      await fn();
      await charger();
    } catch (e) {
      if (e.code !== 'session') retour.replaceChildren(message('erreur', e.message));
    }
  }

  let urlApercu = null;
  async function montrer(m) {
    if (urlApercu) URL.revokeObjectURL(urlApercu);
    apercu.replaceChildren(h('p', { class: 'doux' }, 'Chargement de l’aperçu…'));
    try {
      if (!etat.acces || Date.now() > etat.accesExpireA) await rafraichirAcces();
      const r = await fetch(`/medias/${m.id}/fichier`, { headers: { authorization: `Bearer ${etat.acces}` } });
      if (!r.ok) throw new Error(`Erreur ${r.status}`);
      urlApercu = URL.createObjectURL(await r.blob());
      const media = m.type === 'image' ? h('img', { src: urlApercu, alt: m.titre })
        : m.type === 'video' ? h('video', { src: urlApercu, controls: true })
          : h('audio', { src: urlApercu, controls: true });
      const fermer = h('button', { type: 'button', class: 'secondaire petit' }, 'Fermer l’aperçu');
      fermer.addEventListener('click', () => { apercu.replaceChildren(); URL.revokeObjectURL(urlApercu); urlApercu = null; });
      apercu.replaceChildren(h('div', { class: 'entete-section' }, h('strong', {}, m.titre), fermer), media);
    } catch (e) {
      apercu.replaceChildren(message('erreur', `Aperçu impossible : ${e.message}`));
    }
  }

  async function charger() {
    const medias = await api('GET', '/medias');
    const lignes = medias.map((m) => {
      const titre = h('input', { value: m.titre, maxlength: 200, 'aria-label': 'Titre' });
      titre.addEventListener('change', () => action(() => api('PATCH', `/medias/${m.id}`, { titre: titre.value })));
      return h('tr', {},
        h('td', {}, titre, h('div', { class: 'doux' }, m.nomFichier)),
        h('td', {}, TYPES_MEDIA[m.type] ?? m.type),
        h('td', {}, tailleLisible(m.taille)),
        h('td', {}, m.publie ? pastille('Publié', 'ok') : pastille('Privé', 'neutre')),
        h('td', {}, m.creePar ?? '—', h('div', { class: 'doux' }, dateFr(m.creeLe))),
        h('td', { class: 'actions' }, h('div', { class: 'boutons' },
          h('button', { type: 'button', class: 'secondaire petit', onclick: () => montrer(m) }, 'Aperçu'),
          m.publie
            ? h('button', { type: 'button', class: 'secondaire petit', onclick: () => action(() => api('PATCH', `/medias/${m.id}`, { publie: false })) }, 'Dépublier')
            : h('button', { type: 'button', class: 'petit', onclick: () => action(() => api('PATCH', `/medias/${m.id}`, { publie: true })) }, 'Publier'),
          boutonConfirme('Supprimer', () => action(() => api('DELETE', `/medias/${m.id}`))))));
    });
    liste.replaceChildren(h('table', {},
      h('thead', {}, h('tr', {}, ['Titre', 'Type', 'Taille', 'Statut', 'Ajouté par', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, lignes.length ? lignes : h('tr', {}, h('td', { colspan: 6, class: 'vide' }, 'Aucun média pour l’instant.')))));
  }
  await charger();
}

// ----- Versions de l'app (Super Admins) -----

async function vueVersions(zone) {
  const retour = h('div');
  const erreur = h('div');
  const liste = h('div', { class: 'defilement' }, h('p', { class: 'vide' }, 'Chargement…'));
  const barre = h('progress', { max: 1, value: 0, hidden: true });
  const champFichier = h('input', { id: 'v-fichier', type: 'file', accept: '.exe', required: true });
  const champVersion = h('input', { id: 'v-version', required: true, pattern: '\\d+\\.\\d+\\.\\d+(-[0-9A-Za-z.]+)?', placeholder: '0.4.0' });
  const champNotes = h('input', { id: 'v-notes', maxlength: 2000, placeholder: 'ce qui change (affiché dans l’app)' });
  champFichier.addEventListener('change', () => {
    const m = champFichier.files[0]?.name.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/);
    if (m && !champVersion.value) champVersion.value = m[1];
  });
  const form = h('form', {},
    h('p', { class: 'doux' }, 'Dépose ici l’installateur Windows fabriqué par GitHub (FDJ-Events-x.y.z-installation.exe), puis publie-le. Au lancement, chaque poste installe la version publiée tout seul. Si l’app tourne déjà, l’animateur voit un bandeau et la mise à jour se fait à la fermeture, ou tout de suite sur son clic.'),
    h('div', { class: 'ligne-formulaire' },
      h('div', {}, h('label', { for: 'v-fichier' }, 'Installateur (.exe)'), champFichier),
      h('div', {}, h('label', { for: 'v-version' }, 'Version'), champVersion),
      h('div', {}, h('label', { for: 'v-notes' }, 'Notes'), champNotes),
      h('div', {}, h('button', { type: 'submit' }, 'Déposer'))),
    barre, erreur);
  surSoumission(form, erreur, async () => {
    const f = champFichier.files[0];
    barre.hidden = false;
    try {
      retour.replaceChildren(message('info', `Envoi de « ${f.name} » (${tailleLisible(f.size)})…`));
      const params = new URLSearchParams({ version: champVersion.value.trim(), notes: champNotes.value.trim() });
      await envoyerVers(`/versions?${params}`, f, 'application/octet-stream', (p) => { barre.value = p; });
      form.reset();
      retour.replaceChildren(message('succes', 'Version déposée. Clique sur « Publier » pour l’envoyer sur tous les postes.'));
    } finally {
      barre.hidden = true;
      barre.value = 0;
      await charger();
    }
  });
  zone.replaceChildren(
    h('section', { class: 'carte' }, h('h2', {}, 'Déposer une nouvelle version'), form, retour),
    h('section', { class: 'carte' }, h('h2', {}, 'Versions'), liste),
  );

  async function action(fn) {
    try {
      await fn();
      await charger();
    } catch (e) {
      if (e.code !== 'session') retour.replaceChildren(message('erreur', e.message));
    }
  }

  async function charger() {
    const versions = await api('GET', '/versions');
    const lignes = versions.map((v) => h('tr', {},
      h('td', {}, h('strong', {}, v.version), h('div', { class: 'doux' }, v.nomFichier)),
      h('td', {}, tailleLisible(v.taille)),
      h('td', {}, v.notes || '—'),
      h('td', {}, v.publiee ? pastille('Publiée (installée partout)', 'ok') : pastille('Non publiée', 'neutre')),
      h('td', {}, v.creePar ?? '—', h('div', { class: 'doux' }, dateFr(v.creeLe))),
      h('td', { class: 'actions' }, h('div', { class: 'boutons' },
        v.publiee
          ? h('button', { type: 'button', class: 'secondaire petit', onclick: () => action(() => api('PATCH', `/versions/${v.id}`, { publiee: false })) }, 'Dépublier')
          : boutonConfirme('Publier', () => action(() => api('PATCH', `/versions/${v.id}`, { publiee: true })), 'petit'),
        !v.publiee && boutonConfirme('Supprimer', () => action(() => api('DELETE', `/versions/${v.id}`)))))));
    liste.replaceChildren(h('table', {},
      h('thead', {}, h('tr', {}, ['Version', 'Taille', 'Notes', 'Statut', 'Déposée par', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, lignes.length ? lignes : h('tr', {}, h('td', { colspan: 6, class: 'vide' }, 'Aucune version déposée.')))));
  }
  await charger();
}

// ----- Postes -----

const STATUTS_POSTE = { actif: ['Actif', 'ok'], en_attente: ['En attente d’enrôlement', 'alerte'], revoque: ['Révoqué', 'ko'] };

async function vuePostes(zone) {
  const retour = h('div');
  const liste = h('div', { class: 'defilement' }, h('p', { class: 'vide' }, 'Chargement…'));
  const erreur = h('div');
  const form = h('form', {},
    h('p', { class: 'doux' }, 'Crée un poste pour chaque PC qui fera tourner l’app desktop. Tu obtiens un code à saisir dans l’app, valable 24 h et utilisable une seule fois.'),
    h('div', { class: 'ligne-formulaire' },
      h('div', {}, h('label', { for: 'p-nom' }, 'Nom du poste'), h('input', { id: 'p-nom', name: 'nom', required: true, maxlength: 120, placeholder: 'ex. PC tournée Nord' })),
      h('div', {}, h('button', { type: 'submit' }, 'Créer le poste'))),
    erreur);
  surSoumission(form, erreur, async (d) => {
    const r = await api('POST', '/postes', { nom: d.get('nom') });
    form.reset();
    retour.replaceChildren(blocACopier(`Code d’enrôlement pour « ${r.nom} » :`, r.codeEnrolement, `À saisir dans l’app desktop avant le ${dateFr(r.expireLe)}.`));
    await charger();
  });
  zone.replaceChildren(
    h('section', { class: 'carte' }, h('h2', {}, 'Nouveau poste'), form, retour),
    h('section', { class: 'carte' }, h('h2', {}, 'Postes'), liste),
  );

  async function charger() {
    const postes = await api('GET', '/postes');
    const lignes = postes.map((p) => {
      const [libelle, type] = STATUTS_POSTE[p.statut] ?? [p.statut, 'neutre'];
      return h('tr', {},
        h('td', {}, h('strong', {}, p.nom)),
        h('td', {}, pastille(libelle, type), p.statut === 'en_attente' ? h('div', { class: 'doux' }, `Code valable jusqu’au ${dateFr(p.codeExpireLe)}`) : null),
        h('td', {}, p.versionApp
          ? [h('strong', {}, p.versionApp), ' ', p.aJour === true ? pastille('À jour', 'ok') : p.aJour === false ? pastille(`En retard (${p.versionPubliee} publiée)`, 'alerte') : null]
          : '—'),
        h('td', {}, p.plateforme ?? '—'),
        h('td', {}, p.creePar ?? '—', h('div', { class: 'doux' }, dateFr(p.creeLe))),
        h('td', {}, dateFr(p.enroleLe)),
        h('td', {}, dateFr(p.derniereActivite)),
        h('td', { class: 'actions' }, p.statut !== 'revoque'
          ? boutonConfirme('Révoquer', async () => {
            retour.replaceChildren();
            try {
              const r = await api('POST', `/postes/${p.id}/revoquer`, {});
              retour.replaceChildren(message('succes', `Poste « ${p.nom} » révoqué. Sessions coupées : ${r.sessionsRevoquees}.`));
              await charger();
            } catch (e) {
              if (e.code !== 'session') retour.replaceChildren(message('erreur', e.message));
            }
          })
          : null));
    });
    liste.replaceChildren(h('table', {},
      h('thead', {}, h('tr', {}, ['Nom', 'Statut', 'Version de l’app', 'Plateforme', 'Créé par', 'Enrôlé le', 'Dernière activité', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, lignes.length ? lignes : h('tr', {}, h('td', { colspan: 8, class: 'vide' }, 'Aucun poste pour l’instant.')))));
  }
  await charger();
}

// ----- Journal -----

const ACTIONS = {
  'connexion.mot_de_passe': 'Connexion (mot de passe)',
  'connexion.mfa': 'Connexion (double authentification)',
  'connexion.poste': 'Connexion (poste)',
  'session.ouverte': 'Session ouverte',
  'session.fermee': 'Déconnexion',
  'jeton.rafraichissement': 'Renouvellement de session',
  'mfa.totp.activation': 'Application d’authentification ajoutée',
  'mfa.totp.suppression': 'Application d’authentification retirée',
  'mfa.passkey.activation': 'Passkey ajoutée',
  'mfa.passkey.suppression': 'Passkey retirée',
  'compte.creation': 'Compte créé',
  'compte.modification': 'Compte modifié',
  'compte.mot_de_passe': 'Mot de passe changé',
  'compte.reinitialisation_mot_de_passe': 'Mot de passe réinitialisé',
  'compte.reinitialisation_mfa': 'MFA réinitialisée',
  'compte.deblocage': 'Compte débloqué',
  'compte.revocation_sessions': 'Sessions coupées',
  'poste.creation': 'Poste créé',
  'poste.enrolement': 'Poste enrôlé',
  'poste.revocation': 'Poste révoqué',
  'audit.verification': 'Vérification du journal',
  'media.ajout': 'Média ajouté',
  'media.modification': 'Média modifié',
  'media.suppression': 'Média supprimé',
  'composition.creation': 'Scène créée',
  'composition.publication': 'Scène publiée',
  'composition.depublication': 'Scène dépubliée',
  'composition.suppression': 'Scène supprimée',
  'sequence.creation': 'Séquence créée',
  'sequence.publication': 'Séquence publiée',
  'sequence.depublication': 'Séquence dépubliée',
  'sequence.suppression': 'Séquence supprimée',
  'catalogue.modification': 'Catalogue renommé ou ajouté',
  'catalogue.suppression': 'Catalogue supprimé',
  'version.ajout': 'Version de l’app déposée',
  'version.publication': 'Version de l’app publiée',
  'version.depublication': 'Version de l’app dépubliée',
  'version.suppression': 'Version de l’app supprimée',
};
const RESULTATS = { ok: ['OK', 'ok'], refus: ['Refusé', 'ko'], erreur: ['Erreur', 'alerte'] };

async function vueJournal(zone) {
  const corps = h('tbody');
  const plus = h('button', { type: 'button', class: 'secondaire' }, 'Afficher plus ancien');
  const retour = h('div');
  const filtre = h('select', { 'aria-label': 'Filtrer par type' },
    h('option', { value: '' }, 'Tous les évènements'),
    h('option', { value: 'connexion' }, 'Connexions'),
    h('option', { value: 'compte' }, 'Comptes'),
    h('option', { value: 'poste' }, 'Postes'),
    h('option', { value: 'media' }, 'Médiathèque'),
    h('option', { value: 'composition' }, 'Scènes'),
    h('option', { value: 'sequence' }, 'Séquences'),
    h('option', { value: 'catalogue' }, 'Catalogues'),
    h('option', { value: 'version' }, 'Versions de l’app'),
    h('option', { value: 'mfa' }, 'Double authentification'),
    h('option', { value: 'session' }, 'Sessions'));
  filtre.style.width = 'auto';
  let dernierId = null;

  const entete = h('div', { class: 'entete-section' }, h('h2', {}, 'Journal d’audit'), h('div', { class: 'qui' }, filtre));
  if (etat.moi.role === 'super_admin') {
    const verif = h('button', { type: 'button', class: 'secondaire' }, 'Vérifier l’intégrité');
    verif.addEventListener('click', async () => {
      verif.disabled = true;
      try {
        const r = await api('GET', '/audit/verification');
        retour.replaceChildren(r.intact
          ? message('succes', `Journal intact : ${r.entrees} entrées, aucune modification détectée.`)
          : message('erreur', `Attention : le journal a été modifié à partir de l’entrée n° ${r.rupture}.`));
      } catch (e) {
        if (e.code !== 'session') retour.replaceChildren(message('erreur', e.message));
      } finally {
        verif.disabled = false;
      }
    });
    entete.lastChild.append(verif);
  }

  zone.replaceChildren(h('section', { class: 'carte' }, entete, retour,
    h('div', { class: 'defilement' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Date', 'Évènement', 'Résultat', 'Par', 'Cible', 'IP', 'Détails'].map((t) => h('th', {}, t)))),
      corps)),
    h('div', { class: 'actions-formulaire' }, plus)));

  async function charger(suite) {
    if (!suite) { corps.replaceChildren(); dernierId = null; }
    const params = new URLSearchParams({ limite: '100' });
    if (dernierId) params.set('avant', String(dernierId));
    if (filtre.value) params.set('action', filtre.value);
    const lignes = await api('GET', `/audit?${params}`);
    for (const l of lignes) {
      const [res, type] = RESULTATS[l.resultat] ?? [l.resultat, 'neutre'];
      corps.append(h('tr', {},
        h('td', { class: 'date' }, dateFr(l.horodatage)),
        h('td', {}, ACTIONS[l.action] ?? l.action),
        h('td', {}, pastille(res, type)),
        h('td', {}, l.acteurEmail ?? (l.acteurId ? l.acteurId.slice(0, 8) : '—')),
        h('td', {}, l.cibleType ? `${l.cibleType} ${String(l.cibleId ?? '').slice(0, 8)}` : '—'),
        h('td', {}, l.ip ?? '—'),
        h('td', { class: 'details' }, l.details ? JSON.stringify(l.details) : '')));
    }
    if (!corps.children.length) corps.append(h('tr', {}, h('td', { colspan: 7, class: 'vide' }, 'Aucun évènement.')));
    dernierId = lignes.length ? lignes[lignes.length - 1].id : dernierId;
    plus.hidden = lignes.length < 100;
  }
  plus.addEventListener('click', () => charger(true).catch(() => undefined));
  filtre.addEventListener('change', () => charger(false).catch(() => undefined));
  await charger(false);
}

// ----- Mon compte -----

async function vueMoi(zone) {
  etat.moi = await api('GET', '/moi');
  const m = etat.moi;
  const retourMfa = h('div');

  // Mot de passe
  const erreurMdp = h('div');
  const formMdp = h('form', {},
    h('label', { for: 'm-actuel' }, 'Mot de passe actuel'),
    h('input', { id: 'm-actuel', name: 'actuel', type: 'password', autocomplete: 'current-password', required: true }),
    h('label', { for: 'm-nouveau' }, 'Nouveau mot de passe (12 caractères minimum)'),
    h('input', { id: 'm-nouveau', name: 'nouveau', type: 'password', autocomplete: 'new-password', minlength: 12, required: true }),
    h('label', { for: 'm-confirmation' }, 'Confirmation'),
    h('input', { id: 'm-confirmation', name: 'confirmation', type: 'password', autocomplete: 'new-password', required: true }),
    erreurMdp,
    h('div', { class: 'actions-formulaire' }, h('button', { type: 'submit' }, 'Changer le mot de passe')));
  surSoumission(formMdp, erreurMdp, async (d) => {
    if (d.get('nouveau') !== d.get('confirmation')) throw new Error('Les deux mots de passe ne correspondent pas.');
    await api('POST', '/moi/mot-de-passe', { actuel: d.get('actuel'), nouveau: d.get('nouveau') });
    formMdp.reset();
    erreurMdp.replaceChildren(message('succes', 'Mot de passe changé. Tes autres sessions ont été coupées.'));
  });

  // Double authentification
  const champMdp = h('input', { id: 'f-mdp', type: 'password', autocomplete: 'current-password' });
  const demanderMdp = () => {
    if (!champMdp.value) throw new Error('Saisis ton mot de passe pour confirmer.');
    return champMdp.value;
  };
  async function faire(fn) {
    retourMfa.replaceChildren();
    try {
      await fn();
    } catch (e) {
      if (e.code !== 'session') retourMfa.replaceChildren(message('erreur', e.message));
    }
  }
  const nbFacteurs = (m.mfa.totp ? 1 : 0) + m.mfa.passkeys.length;
  const facteurs = h('ul', { class: 'liste-simple' },
    m.mfa.totp ? h('li', {}, h('span', {}, 'Application d’authentification'),
      nbFacteurs > 1 ? boutonConfirme('Retirer', () => faire(async () => { await api('DELETE', '/moi/mfa/totp'); await vueMoi(zone); })) : h('span', { class: 'doux' }, 'seul facteur')) : null,
    m.mfa.passkeys.map((p) => h('li', {},
      h('span', {}, p.nom, h('div', { class: 'doux' }, `Ajoutée le ${dateFr(p.cree_le)}`)),
      nbFacteurs > 1 ? boutonConfirme('Retirer', () => faire(async () => { await api('DELETE', `/moi/mfa/passkeys/${encodeURIComponent(p.id)}`); await vueMoi(zone); })) : h('span', { class: 'doux' }, 'seul facteur'))));

  const ajoutPasskey = h('button', { type: 'button', class: 'secondaire' }, 'Ajouter une passkey');
  ajoutPasskey.addEventListener('click', () => faire(async () => {
    const motDePasse = demanderMdp();
    const options = await api('POST', '/mfa/passkey/initier', { motDePasse });
    const reponse = await creerPasskey(options);
    await api('POST', '/mfa/passkey/activer', { motDePasse, reponse, nom: `Passkey ${new Date().toLocaleDateString('fr-FR')}` });
    await vueMoi(zone);
  }));
  const ajoutTotp = h('button', { type: 'button', class: 'secondaire' }, 'Ajouter une application d’authentification');
  ajoutTotp.addEventListener('click', () => faire(async () => {
    const motDePasse = demanderMdp();
    const r = await api('POST', '/mfa/totp/initier', { motDePasse });
    const erreur = h('div');
    const form = h('form', {},
      h('img', { class: 'qr', src: r.qr, alt: 'QR code de configuration' }),
      h('p', { class: 'secret' }, r.secret.replace(/(.{4})/g, '$1 ').trim()),
      h('label', { for: 'f-code' }, 'Code affiché par l’application'),
      h('input', { id: 'f-code', name: 'code', class: 'code', inputmode: 'numeric', maxlength: 7, required: true }),
      erreur,
      h('div', { class: 'actions-formulaire' }, h('button', { type: 'submit' }, 'Activer')));
    surSoumission(form, erreur, async (d) => {
      await api('POST', '/mfa/totp/activer', { motDePasse, code: String(d.get('code')).trim() });
      await vueMoi(zone);
    });
    retourMfa.replaceChildren(form);
  }));

  zone.replaceChildren(h('div', { class: 'grille-2' },
    h('section', { class: 'carte' },
      h('h2', {}, 'Mon compte'),
      h('p', {}, h('strong', {}, m.nom), h('br'), m.email, h('br'), pastille(ROLES[m.role], `role-${m.role}`)),
      h('h3', {}, 'Mot de passe'), formMdp),
    h('section', { class: 'carte' },
      h('h2', {}, 'Double authentification'),
      facteurs,
      h('label', { for: 'f-mdp' }, 'Mot de passe (pour ajouter un facteur)'), champMdp,
      h('div', { class: 'actions-formulaire' }, m.mfa.totp ? null : ajoutTotp, passkeysDisponibles() ? ajoutPasskey : null),
      retourMfa,
      h('p', { class: 'doux' }, 'Conseil : garde au moins deux facteurs (par exemple ton téléphone et une passkey) pour ne pas être bloqué si tu en perds un.'))));
}

// ---------- Démarrage ----------

(async () => {
  if (sessionStorage.getItem(CLE_RAFRAICHISSEMENT)) {
    try {
      await chargerMoi();
      return;
    } catch {
      oublierSession();
    }
  }
  ecranConnexion();
})();
