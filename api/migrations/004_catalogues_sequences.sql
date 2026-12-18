-- Onglets du plateau « Thématiques » (noms modifiables, ajout par les Admins).
CREATE TABLE catalogues (
  numero TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  nom VARCHAR(60) NOT NULL,
  modifie_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB;
INSERT INTO catalogues (numero, nom) VALUES (1, 'Catalogue 1'), (2, 'Catalogue 2'), (3, 'Catalogue 3'), (4, 'Catalogue 4'), (5, 'Catalogue 5');

-- Séquences de l'équipe : enchaînements de scènes et de médias préparés par les Admins,
-- éventuellement rangés dans une case du plateau.
CREATE TABLE sequences (
  id CHAR(36) NOT NULL PRIMARY KEY,
  titre VARCHAR(200) NOT NULL,
  catalogue TINYINT UNSIGNED NULL,
  place SMALLINT UNSIGNED NULL,
  donnees MEDIUMTEXT NOT NULL,
  publie TINYINT(1) NOT NULL DEFAULT 0,
  cree_par CHAR(36) NULL,
  modifie_par CHAR(36) NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  modifie_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY ix_sequences_publie (publie),
  CONSTRAINT fk_sequences_createur FOREIGN KEY (cree_par) REFERENCES comptes(id) ON DELETE SET NULL,
  CONSTRAINT fk_sequences_modificateur FOREIGN KEY (modifie_par) REFERENCES comptes(id) ON DELETE SET NULL
) ENGINE=InnoDB;
