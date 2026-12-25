import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AppConfig } from '@vidora/config';
import { resolveStorageDir } from '@vidora/config';
import { extractAudioForStt, isBinaryAvailable, probeMedia } from '../media/ffmpeg.js';
import type {
  RawTranscriptSegment,
  SttProvider,
  TranscriptFetchResult,
  VideoMetadataResult,
  VideoSourceAdapter,
  VideoSourceContext,
} from '../types.js';

const WHISPER_DIRECT_EXTENSIONS = new Set([
  '.mp3',
  '.mp4',
  '.mpeg',
  '.mpga',
  '.m4a',
  '.wav',
  '.webm',
  '.ogg',
]);

const MAX_WHISPER_DIRECT_BYTES = 24 * 1024 * 1024;

export class UploadedMediaSourceAdapter implements VideoSourceAdapter {
  readonly platform = 'upload' as const;
  readonly providerName: string;

  constructor(
    private readonly config: AppConfig,
    private readonly stt: SttProvider,
  ) {
    this.providerName = `upload-${stt.name}`;
  }

  private resolveMediaPath(storageKey: string): string {
    const baseDir = resolveStorageDir(this.config);
    const safeKey = storageKey.replace(/\.\./g, '').replace(/^\/+/, '');
    return path.join(baseDir, safeKey);
  }

  async fetchMetadata(ctx: VideoSourceContext): Promise<VideoMetadataResult> {
    let durationSeconds: number | null = null;

    if (ctx.mediaStorageKey) {
      const filePath = this.resolveMediaPath(ctx.mediaStorageKey);
      const hasFfprobe = await isBinaryAvailable(this.config.FFPROBE_PATH);
      if (hasFfprobe) {
        try {
          const probed = await probeMedia(filePath, this.config.FFPROBE_PATH);
          durationSeconds = probed.durationSeconds;
        } catch {
          // Non-fatal during metadata stage; transcript stage handles extraction errors cleanly
        }
      }
    }

    return {
      title: ctx.title?.trim() || `Uploaded Media (${ctx.sourceVideoId.slice(0, 8)})`,
      description: ctx.canonicalUrl.startsWith('http')
        ? `Source reference: ${ctx.canonicalUrl}`
        : 'Uploaded video/audio file',
      thumbnailUrl: null,
      durationSeconds,
      language: ctx.preferredLanguage ?? 'en',
      authorName: null,
    };
  }

  async fetchTranscript(ctx: VideoSourceContext): Promise<TranscriptFetchResult> {
    if (!ctx.mediaStorageKey) {
      return {
        available: false,
        code: 'NO_TRANSCRIPT',
        message: 'Uploaded media file reference is missing.',
      };
    }

    const filePath = this.resolveMediaPath(ctx.mediaStorageKey);
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      return {
        available: false,
        code: 'NO_TRANSCRIPT',
        message: 'Uploaded media file could not be found in storage.',
      };
    }

    const language = ctx.preferredLanguage ?? 'en';

    // In mock STT mode, bypass ffmpeg completely so offline dev & automated tests work everywhere
    if (this.stt.name === 'mock') {
      const result = await this.stt.transcribeAudioFile({ filePath, language });
      return {
        available: true,
        sourceType: 'user_upload_stt',
        provider: `${this.stt.name}-${this.stt.model}`,
        language: result.language,
        segments: result.segments,
        sttUsage: {
          durationSeconds: result.durationSeconds,
          estimatedCostUsd: result.estimatedCostUsd,
          model: result.model,
        },
      };
    }

    // Live STT mode: inspect with ffprobe if available
    const hasFfprobe = await isBinaryAvailable(this.config.FFPROBE_PATH);
    if (hasFfprobe) {
      const probed = await probeMedia(filePath, this.config.FFPROBE_PATH);
      if (!probed.hasAudio) {
        return {
          available: false,
          code: 'NO_TRANSCRIPT',
          message: 'This uploaded media file does not contain an audio track to transcribe.',
        };
      }
      if (
        probed.durationSeconds !== null &&
        probed.durationSeconds > this.config.MAX_UPLOAD_DURATION_SECONDS
      ) {
        return {
          available: false,
          code: 'UNSUPPORTED_URL',
          message: `Uploaded media exceeds the maximum duration limit of ${Math.round(this.config.MAX_UPLOAD_DURATION_SECONDS / 60)} minutes.`,
        };
      }
    }

    const hasFfmpeg = await isBinaryAvailable(this.config.FFMPEG_PATH);
    if (!hasFfmpeg) {
      const ext = path.extname(filePath).toLowerCase();
      if (stat.size <= MAX_WHISPER_DIRECT_BYTES && WHISPER_DIRECT_EXTENSIONS.has(ext)) {
        const result = await this.stt.transcribeAudioFile({ filePath, language });
        return {
          available: true,
          sourceType: 'user_upload_stt',
          provider: `${this.stt.name}-${this.stt.model}`,
          language: result.language,
          segments: result.segments,
          sttUsage: {
            durationSeconds: result.durationSeconds,
            estimatedCostUsd: result.estimatedCostUsd,
            model: result.model,
          },
        };
      }
      return {
        available: false,
        code: 'NO_TRANSCRIPT',
        message:
          'ffmpeg is required on the worker host to extract/split audio for files larger than 24 MB or non-standard containers.',
      };
    }

    const tempDir = path.join(os.tmpdir(), `vidora-stt-${crypto.randomUUID()}`);
    try {
      const chunks = await extractAudioForStt(filePath, tempDir, this.config.FFMPEG_PATH);
      const allSegments: RawTranscriptSegment[] = [];
      let totalDuration = 0;
      let totalCost = 0;
      let detectedLanguage = language;

      for (const chunk of chunks) {
        const res = await this.stt.transcribeAudioFile({
          filePath: chunk.filePath,
          language,
        });
        detectedLanguage = res.language || detectedLanguage;
        totalDuration += res.durationSeconds ?? 0;
        totalCost += res.estimatedCostUsd;
        for (const seg of res.segments) {
          allSegments.push({
            ...seg,
            startMs: seg.startMs + chunk.offsetMs,
            endMs: seg.endMs + chunk.offsetMs,
          });
        }
      }

      if (allSegments.length === 0) {
        return {
          available: false,
          code: 'NO_TRANSCRIPT',
          message: 'No speech could be transcribed from this media file.',
        };
      }

      return {
        available: true,
        sourceType: 'user_upload_stt',
        provider: `${this.stt.name}-${this.stt.model}`,
        language: detectedLanguage,
        segments: allSegments,
        sttUsage: {
          durationSeconds: totalDuration || null,
          estimatedCostUsd: Number(totalCost.toFixed(6)),
          model: this.stt.model,
        },
      };
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

