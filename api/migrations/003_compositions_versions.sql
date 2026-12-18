-- Scènes partagées : préparées par les Admins dans l'app desktop, reçues par tous les postes une fois publiées.
CREATE TABLE compositions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  titre VARCHAR(200) NOT NULL,
  catalogue TINYINT UNSIGNED NOT NULL,
  place SMALLINT UNSIGNED NOT NULL,
  -- Fond et couches (JSON validé par l'API).
  donnees MEDIUMTEXT NOT NULL,
  publie TINYINT(1) NOT NULL DEFAULT 0,
  cree_par CHAR(36) NULL,
  modifie_par CHAR(36) NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  modifie_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY ix_compositions_publie (publie),
  CONSTRAINT fk_compositions_createur FOREIGN KEY (cree_par) REFERENCES comptes(id) ON DELETE SET NULL,
  CONSTRAINT fk_compositions_modificateur FOREIGN KEY (modifie_par) REFERENCES comptes(id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- Versions de l'app desktop déposées par un Super Admin. Une seule est « publiée » :
-- c'est celle que les postes installent automatiquement.
CREATE TABLE versions_app (
  id CHAR(36) NOT NULL PRIMARY KEY,
  version VARCHAR(40) NOT NULL,
  nom_fichier VARCHAR(255) NOT NULL,
  taille BIGINT UNSIGNED NOT NULL,
  sha512 VARCHAR(100) NOT NULL,
  cle_s3 VARCHAR(255) NOT NULL,
  notes VARCHAR(2000) NOT NULL DEFAULT '',
  publiee TINYINT(1) NOT NULL DEFAULT 0,
  cree_par CHAR(36) NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  publiee_le DATETIME(3) NULL,
  UNIQUE KEY ux_versions_version (version),
  KEY ix_versions_publiee (publiee),
  CONSTRAINT fk_versions_compte FOREIGN KEY (cree_par) REFERENCES comptes(id) ON DELETE SET NULL
) ENGINE=InnoDB;
