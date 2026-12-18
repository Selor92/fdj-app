-- Médiathèque : fichiers (images, vidéos, sons) ajoutés par les Admins et stockés dans Garage (S3).
-- Seuls les médias publiés sont visibles des Users et téléchargés par les postes.

CREATE TABLE medias (
  id CHAR(36) NOT NULL PRIMARY KEY,
  titre VARCHAR(200) NOT NULL,
  type ENUM('image', 'video', 'son') NOT NULL,
  mime VARCHAR(100) NOT NULL,
  nom_fichier VARCHAR(255) NOT NULL,
  taille BIGINT UNSIGNED NOT NULL,
  sha256 CHAR(64) NOT NULL,
  cle_s3 VARCHAR(255) NOT NULL,
  publie TINYINT(1) NOT NULL DEFAULT 0,
  cree_par CHAR(36) NULL,
  cree_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  modifie_le DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  KEY ix_medias_publie (publie, titre),
  CONSTRAINT fk_medias_compte FOREIGN KEY (cree_par) REFERENCES comptes(id) ON DELETE SET NULL
) ENGINE=InnoDB;
