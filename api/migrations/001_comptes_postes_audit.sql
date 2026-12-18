-- Comptes, facteurs MFA, postes desktop, sessions, jetons de rafraîchissement, journal d'audit.

CREATE TABLE comptes (
  id CHAR(36) NOT NULL PRIMARY KEY,
  email VARCHAR(254) NOT NULL,
  nom VARCHAR(120) NOT NULL,
  role ENUM('super_admin', 'admin', 'user') NOT NULL,
  mot_de_passe_hash VARCHAR(255) NOT NULL,
  doit_changer_mdp TINYINT(1) NOT NULL DEFAULT 1,
  actif TINYINT(1) NOT NULL DEFAULT 1,
  echecs_connexion INT NOT NULL DEFAULT 0,
  bloque_jusqu_a DATETIME(3) NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  cree_par CHAR(36) NULL,
  modifie_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  derniere_connexion DATETIME(3) NULL,
  UNIQUE KEY uq_comptes_email (email)
) ENGINE=InnoDB;

-- Secret TOTP chiffré (AES-256-GCM). dernier_pas : anti-rejeu du même code.
CREATE TABLE mfa_totp (
  compte_id CHAR(36) NOT NULL PRIMARY KEY,
  secret_chiffre VARCHAR(255) NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 0,
  dernier_pas BIGINT NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_totp_compte FOREIGN KEY (compte_id) REFERENCES comptes(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE mfa_passkeys (
  id VARCHAR(255) NOT NULL PRIMARY KEY,
  compte_id CHAR(36) NOT NULL,
  cle_publique VARBINARY(1024) NOT NULL,
  compteur BIGINT NOT NULL DEFAULT 0,
  transports VARCHAR(255) NULL,
  nom VARCHAR(120) NOT NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  derniere_utilisation DATETIME(3) NULL,
  KEY ix_passkeys_compte (compte_id),
  CONSTRAINT fk_passkeys_compte FOREIGN KEY (compte_id) REFERENCES comptes(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Poste desktop : créé par un Admin (code d'enrôlement à usage unique),
-- puis enrôlé par l'app desktop qui reçoit un secret de poste (stocké haché ici).
CREATE TABLE postes (
  id CHAR(36) NOT NULL PRIMARY KEY,
  nom VARCHAR(120) NOT NULL,
  statut ENUM('en_attente', 'actif', 'revoque') NOT NULL DEFAULT 'en_attente',
  code_hash CHAR(64) NULL,
  code_expire_le DATETIME(3) NULL,
  secret_hash CHAR(64) NULL,
  plateforme VARCHAR(60) NULL,
  version_app VARCHAR(40) NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  cree_par CHAR(36) NOT NULL,
  enrole_le DATETIME(3) NULL,
  revoque_le DATETIME(3) NULL,
  revoque_par CHAR(36) NULL,
  derniere_activite DATETIME(3) NULL,
  UNIQUE KEY uq_postes_code (code_hash)
) ENGINE=InnoDB;

CREATE TABLE sessions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  compte_id CHAR(36) NOT NULL,
  poste_id CHAR(36) NULL,
  methode_mfa ENUM('totp', 'passkey') NOT NULL,
  ip VARCHAR(45) NULL,
  agent VARCHAR(255) NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expire_le DATETIME(3) NOT NULL,
  derniere_activite DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  revoquee_le DATETIME(3) NULL,
  motif_revocation VARCHAR(60) NULL,
  KEY ix_sessions_compte (compte_id),
  KEY ix_sessions_poste (poste_id),
  CONSTRAINT fk_sessions_compte FOREIGN KEY (compte_id) REFERENCES comptes(id) ON DELETE CASCADE,
  CONSTRAINT fk_sessions_poste FOREIGN KEY (poste_id) REFERENCES postes(id)
) ENGINE=InnoDB;

-- Jetons de rafraîchissement à usage unique (rotation). Réutiliser un jeton déjà
-- consommé révoque toute la session (signe de vol).
CREATE TABLE jetons_rafraichissement (
  hash CHAR(64) NOT NULL PRIMARY KEY,
  session_id CHAR(36) NOT NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expire_le DATETIME(3) NOT NULL,
  utilise_le DATETIME(3) NULL,
  KEY ix_jetons_session (session_id),
  CONSTRAINT fk_jetons_session FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- Journal d'audit chaîné : chaque ligne contient l'empreinte de la précédente,
-- ce qui rend visible toute modification ou suppression a posteriori.
CREATE TABLE audit (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  horodatage DATETIME(3) NOT NULL,
  action VARCHAR(60) NOT NULL,
  resultat ENUM('ok', 'refus', 'erreur') NOT NULL,
  acteur_id CHAR(36) NULL,
  poste_id CHAR(36) NULL,
  cible_type VARCHAR(30) NULL,
  cible_id VARCHAR(255) NULL,
  ip VARCHAR(45) NULL,
  details JSON NULL,
  empreinte_precedente CHAR(64) NOT NULL,
  empreinte CHAR(64) NOT NULL,
  KEY ix_audit_horodatage (horodatage),
  KEY ix_audit_acteur (acteur_id),
  KEY ix_audit_action (action)
) ENGINE=InnoDB;
