import crypto from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { createProviderBundle } from '@vidora/ai';
import { loadConfig } from '@vidora/config';
import type { AudioAssetResponse, GenerateAudioRequest } from '@vidora/contracts';
import { prisma } from '@vidora/database';
import { AppError } from '../common/errors';
import { PrivateStorageService } from '../common/storage.service';
import { UsageService } from '../usage/usage.service';

@Injectable()
export class AudioService {
  private readonly config = loadConfig();
  private readonly providers = createProviderBundle(this.config);

  constructor(
    private readonly storage: PrivateStorageService,
    private readonly usageService: UsageService,
  ) {}

  async generateOrReuseAudio(
    userId: string,
    videoId: string,
    input: GenerateAudioRequest,
  ): Promise<AudioAssetResponse> {
    const video = await prisma.video.findFirst({
      where: { id: videoId, ownerId: userId },
    });
    if (!video) {
      throw new AppError('NOT_FOUND', 'Video not found.', HttpStatus.NOT_FOUND);
    }

    if (input.text.length > this.config.TTS_MAX_CHARS) {
      throw new AppError(
        'VALIDATION_ERROR',
        `Text exceeds maximum TTS length of ${this.config.TTS_MAX_CHARS} characters.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const textHash = crypto.createHash('sha256').update(input.text).digest('hex');
    const providerName = this.providers.tts.name;
    const modelName = this.providers.tts.model;

    const cached = await prisma.audioAsset.findFirst({
      where: {
        userId,
        videoId,
        textHash,
        voice: input.voice,
        language: input.language,
        provider: providerName,
        model: modelName,
        status: 'ready',
      },
    });

    if (cached) {
      const signed = this.storage.signPlaybackToken(cached.id, userId);
      const apiBase = process.env.API_BASE_URL || this.config.API_BASE_URL;
      return {
        id: cached.id,
        videoId: cached.videoId,
        messageId: cached.messageId,
        provider: cached.provider,
        voice: cached.voice,
        status: 'ready',
        playbackUrl: `${apiBase}/api/audio/${cached.id}/stream?token=${encodeURIComponent(signed.token)}`,
        expiresAt: signed.expiresAt,
        cached: true,
      };
    }

    await this.usageService.assertDailyQuota(userId, 'tts_generate');

    const synthesized = await this.providers.tts.synthesize({
      text: input.text,
      voice: input.voice,
      language: input.language,
    });

    const ext = synthesized.contentType === 'audio/mpeg' ? 'mp3' : 'wav';
    const storageKey = `audio/${userId}/${videoId}/${textHash.slice(0, 16)}-${input.voice}.${ext}`;
    await this.storage.putObject(storageKey, synthesized.audioBuffer);

    const asset = await prisma.audioAsset.create({
      data: {
        userId,
        videoId,
        messageId: input.messageId ?? null,
        textHash,
        provider: providerName,
        model: modelName,
        voice: input.voice,
        language: input.language,
        storageKey,
        contentType: synthesized.contentType,
        durationSeconds: synthesized.durationSeconds,
        status: 'ready',
      },
    });

    await this.usageService.recordUsage({
      userId,
      videoId,
      operation: 'tts_generate',
      provider: providerName,
      model: modelName,
      inputUnits: input.text.length,
      outputUnits: synthesized.durationSeconds,
      estimatedCost: synthesized.estimatedCostUsd,
    });

    const signed = this.storage.signPlaybackToken(asset.id, userId);
    const apiBase = process.env.API_BASE_URL || this.config.API_BASE_URL;
    return {
      id: asset.id,
      videoId: asset.videoId,
      messageId: asset.messageId,
      provider: asset.provider,
      voice: asset.voice,
      status: 'ready',
      playbackUrl: `${apiBase}/api/audio/${asset.id}/stream?token=${encodeURIComponent(signed.token)}`,
      expiresAt: signed.expiresAt,
      cached: false,
    };
  }

  async streamAudioAsset(assetId: string, token: string): Promise<{
    buffer: Buffer;
    contentType: string;
  }> {
    if (!token) {
      throw new AppError('UNAUTHORIZED', 'Missing playback token.', HttpStatus.UNAUTHORIZED);
    }

    const asset = await prisma.audioAsset.findUnique({ where: { id: assetId } });
    if (!asset) {
      throw new AppError('NOT_FOUND', 'Audio asset not found.', HttpStatus.NOT_FOUND);
    }

    const valid = this.storage.verifyPlaybackToken(asset.id, asset.userId, token);
    if (!valid) {
      throw new AppError(
        'UNAUTHORIZED',
        'Playback link is invalid or expired. Generate a fresh link to listen.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const buffer = await this.storage.getObject(asset.storageKey);
    return { buffer, contentType: asset.contentType };
  }
}
