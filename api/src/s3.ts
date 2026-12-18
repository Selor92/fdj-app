import { S3Client, HeadBucketCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import type { Readable } from 'node:stream';
import type { Config } from './config.js';

/** Ce dont l'API a besoin côté stockage des fichiers (remplaçable en test). */
export interface DepotObjets {
  etat(): Promise<'ok' | 'non_configure' | 'erreur'>;
  envoyer(cle: string, flux: Readable, mime: string): Promise<void>;
  lire(cle: string): Promise<{ flux: Readable; taille?: number }>;
  supprimer(cle: string): Promise<void>;
}

export class Stockage implements DepotObjets {
  readonly client: S3Client | null;
  constructor(private readonly config: Config['s3']) {
    this.client = config.cleId && config.secret
      ? new S3Client({
          endpoint: config.endpoint,
          region: config.region,
          forcePathStyle: true,
          credentials: { accessKeyId: config.cleId, secretAccessKey: config.secret },
        })
      : null;
  }

  get bucket(): string {
    return this.config.bucket;
  }

  private exiger(): S3Client {
    if (!this.client) throw new Error('Stockage S3 non configuré (S3_CLE_ID / s3_secret).');
    return this.client;
  }

  async etat(): Promise<'ok' | 'non_configure' | 'erreur'> {
    if (!this.client) return 'non_configure';
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }));
      return 'ok';
    } catch {
      return 'erreur';
    }
  }

  /** Envoi en plusieurs morceaux (multipart) : convient aux grosses vidéos. */
  async envoyer(cle: string, flux: Readable, mime: string): Promise<void> {
    const envoi = new Upload({
      client: this.exiger(),
      params: { Bucket: this.config.bucket, Key: cle, Body: flux, ContentType: mime },
      partSize: 16 * 1024 * 1024,
      queueSize: 2,
    });
    await envoi.done();
  }

  async lire(cle: string): Promise<{ flux: Readable; taille?: number }> {
    const r = await this.exiger().send(new GetObjectCommand({ Bucket: this.config.bucket, Key: cle }));
    return { flux: r.Body as Readable, taille: r.ContentLength };
  }

  async supprimer(cle: string): Promise<void> {
    await this.exiger().send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: cle }));
  }
}
