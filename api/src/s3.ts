import { S3Client, HeadBucketCommand } from '@aws-sdk/client-s3';
import type { Config } from './config.js';

export class Stockage {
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

  async etat(): Promise<'ok' | 'non_configure' | 'erreur'> {
    if (!this.client) return 'non_configure';
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }));
      return 'ok';
    } catch {
      return 'erreur';
    }
  }
}
