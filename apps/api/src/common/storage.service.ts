import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Injectable } from '@nestjs/common';
import { loadConfig, resolveStorageDir } from '@vidora/config';

@Injectable()
export class PrivateStorageService {
  private readonly config = loadConfig();

  private get baseDir(): string {
    return resolveStorageDir(this.config);
  }

  getObjectPath(key: string): string {
    const safeKey = key.replace(/\.\./g, '').replace(/^\/+/, '');
    return path.join(this.baseDir, safeKey);
  }

  async statObject(key: string): Promise<{ fullPath: string; size: number }> {
    const fullPath = this.getObjectPath(key);
    const stat = await fs.stat(fullPath);
    return { fullPath, size: stat.size };
  }

  async putObject(key: string, data: Buffer): Promise<void> {
    const safeKey = key.replace(/\.\./g, '').replace(/^\/+/, '');
    const fullPath = path.join(this.baseDir, safeKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, data);
  }

  async getObject(key: string): Promise<Buffer> {
    const safeKey = key.replace(/\.\./g, '').replace(/^\/+/, '');
    const fullPath = path.join(this.baseDir, safeKey);
    return fs.readFile(fullPath);
  }

  async deleteObject(key: string): Promise<void> {
    const safeKey = key.replace(/\.\./g, '').replace(/^\/+/, '');
    const fullPath = path.join(this.baseDir, safeKey);
    await fs.rm(fullPath, { force: true });
  }

  signPlaybackToken(assetId: string, userId: string, ttlSeconds = 900): {
    token: string;
    expiresAt: string;
  } {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const payload = `${assetId}.${userId}.${exp}`;
    const sig = crypto
      .createHmac('sha256', this.config.AUTH_SECRET)
      .update(payload)
      .digest('base64url');
    return {
      token: `${exp}.${sig}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  verifyPlaybackToken(assetId: string, userId: string, token: string): boolean {
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [expStr, providedSig] = parts;
    const exp = Number.parseInt(expStr ?? '', 10);
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
      return false;
    }
    const payload = `${assetId}.${userId}.${exp}`;
    const expectedSig = crypto
      .createHmac('sha256', this.config.AUTH_SECRET)
      .update(payload)
      .digest('base64url');

    const a = Buffer.from(providedSig ?? '');
    const b = Buffer.from(expectedSig);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}

