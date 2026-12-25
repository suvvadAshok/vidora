import crypto from 'node:crypto';
import path from 'node:path';
import { HttpStatus, Injectable } from '@nestjs/common';
import { createProviderBundle } from '@vidora/ai';
import { loadConfig } from '@vidora/config';
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  parseAndValidateVideoUrl,
  validateOptionalReferenceUrl,
  type CreateNoteRequest,
  type LearningNoteDto,
  type PaginationQuery,
  type ProcessingStage,
  type StructuredSummaryOutput,
  type SubmitManualSourceRequest,
  type SubmitVideoRequest,
  type TranscriptResponse,
  type VideoItem,
  type VideoStatus,
  type VideoStatusResponse,
  type VideoSummaryResponse,
} from '@vidora/contracts';
import { Prisma, prisma } from '@vidora/database';
import { AppError } from '../common/errors';
import { QueueService } from '../common/queue.service';
import { PrivateStorageService } from '../common/storage.service';
import { UsageService } from '../usage/usage.service';

const STAGE_LABELS: Record<ProcessingStage, string> = {
  queued: 'Queued for processing',
  metadata: 'Fetching video metadata',
  transcript: 'Retrieving timestamped transcript',
  chunking: 'Segmenting transcript into semantic chunks',
  embedding: 'Indexing chunks for grounded search',
  summarizing: 'Generating structured summary and chapters',
  ready: 'Ready for learning',
  failed: 'Processing stopped',
};

const EXT_MIME_FALLBACK: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

const MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/m4a': '.m4a',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/webm': '.webm',
};

export interface UploadedMediaFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

@Injectable()
export class VideosService {
  private readonly config = loadConfig();
  private readonly providers = createProviderBundle(this.config);

  constructor(
    private readonly queueService: QueueService,
    private readonly usageService: UsageService,
    private readonly storage: PrivateStorageService,
  ) {}

  private computeExpiresAt(): Date {
    return new Date(Date.now() + this.config.VIDEO_RETENTION_HOURS * 3600_000);
  }

  private mapVideo(
    video: {
      id: string;
      ownerId?: string;
      sourcePlatform: string;
      sourceVideoId: string;
      canonicalUrl: string;
      mediaStorageKey?: string | null;
      mediaMimeType?: string | null;
      title: string | null;
      description: string | null;
      thumbnailUrl: string | null;
      durationSeconds: number | null;
      language: string | null;
      status: string;
      stage: string;
      errorCode: string | null;
      errorMessage: string | null;
      isFavorite: boolean;
      expiresAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
      _count?: { transcripts: number; summaries: number };
    },
  ): VideoItem {
    let mediaUrl: string | null = null;
    if (video.sourcePlatform === 'upload' && video.mediaStorageKey && video.ownerId) {
      const signed = this.storage.signPlaybackToken(video.id, video.ownerId, 3600);
      mediaUrl = `${this.config.API_BASE_URL}/api/videos/${video.id}/media?token=${encodeURIComponent(signed.token)}`;
    }

    return {
      id: video.id,
      sourcePlatform: video.sourcePlatform,
      sourceVideoId: video.sourceVideoId,
      canonicalUrl: video.canonicalUrl,
      embedUrl:
        video.sourcePlatform === 'youtube'
          ? `https://www.youtube-nocookie.com/embed/${video.sourceVideoId}`
          : null,
      mediaUrl,
      mediaMimeType: video.mediaMimeType ?? null,
      title: video.title,
      description: video.description,
      thumbnailUrl: video.thumbnailUrl,
      durationSeconds: video.durationSeconds,
      language: video.language,
      status: video.status as VideoStatus,
      stage: video.stage as ProcessingStage,
      errorCode: video.errorCode,
      errorMessage: video.errorMessage,
      isFavorite: video.isFavorite,
      expiresAt: video.expiresAt ? video.expiresAt.toISOString() : null,
      hasTranscript: (video._count?.transcripts ?? 0) > 0,
      hasSummary: (video._count?.summaries ?? 0) > 0,
      createdAt: video.createdAt.toISOString(),
      updatedAt: video.updatedAt.toISOString(),
    };
  }

  private async findOwnedVideoOrThrow(ownerId: string, videoId: string) {
    const video = await prisma.video.findFirst({
      where: { id: videoId, ownerId },
      include: { _count: { select: { transcripts: true, summaries: true } } },
    });
    if (!video) {
      throw new AppError('NOT_FOUND', 'Video not found.', HttpStatus.NOT_FOUND);
    }
    return video;
  }

  async submitVideo(ownerId: string, input: SubmitVideoRequest) {
    const validated = parseAndValidateVideoUrl(input.url);
    if (!validated.ok) {
      throw new AppError(validated.code, validated.message, HttpStatus.BAD_REQUEST);
    }

    const { platform, sourceVideoId, canonicalUrl } = validated.data;

    // Duplicate detection per user + canonical source video ID
    const existing = await prisma.video.findUnique({
      where: {
        ownerId_sourcePlatform_sourceVideoId: {
          ownerId,
          sourcePlatform: platform,
          sourceVideoId,
        },
      },
      include: { _count: { select: { transcripts: true, summaries: true } } },
    });

    if (existing) {
      return {
        video: this.mapVideo(existing),
        reused: true,
      };
    }

    await this.usageService.assertDailyQuota(ownerId, 'video_submit');

    const user = await prisma.user.findUnique({
      where: { id: ownerId },
      select: { preferredLanguage: true },
    });

    const idempotencyKey =
      input.idempotencyKey ??
      `video:${ownerId}:${platform}:${sourceVideoId}:${crypto.createHash('sha256').update(canonicalUrl).digest('hex').slice(0, 12)}`;

    const created = await prisma.$transaction(async (tx) => {
      const video = await tx.video.create({
        data: {
          ownerId,
          sourcePlatform: platform,
          sourceVideoId,
          canonicalUrl,
          thumbnailUrl: `https://i.ytimg.com/vi/${sourceVideoId}/hqdefault.jpg`,
          status: 'queued',
          stage: 'queued',
          isFavorite: false,
          expiresAt: this.computeExpiresAt(),
        },
      });

      const job = await tx.processingJob.create({
        data: {
          videoId: video.id,
          jobType: 'video_ingestion',
          status: 'queued',
          stage: 'queued',
          idempotencyKey,
        },
      });

      return { video, job };
    });

    await this.usageService.recordUsage({
      userId: ownerId,
      videoId: created.video.id,
      operation: 'video_submit',
      provider: platform,
      model: 'ingestion',
      inputUnits: 1,
    });

    await this.queueService.enqueueVideoProcessing(
      {
        videoId: created.video.id,
        processingJobId: created.job.id,
        ownerId,
        preferredLanguage: user?.preferredLanguage ?? 'en',
      },
      idempotencyKey,
    );

    return {
      video: this.mapVideo({
        ...created.video,
        _count: { transcripts: 0, summaries: 0 },
      }),
      reused: false,
    };
  }

  async submitUploadedMedia(
    ownerId: string,
    file: UploadedMediaFile | undefined,
    meta: { title?: string; sourceUrl?: string; language?: string },
  ) {
    if (!file || !file.buffer || file.size <= 0) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Please attach a non-empty video or audio file.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const maxBytes = this.config.MAX_UPLOAD_MB * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new AppError(
        'VALIDATION_ERROR',
        `File exceeds maximum allowed size of ${this.config.MAX_UPLOAD_MB} MB.`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const rawExt = path.extname(file.originalname || '').toLowerCase();
    let mimeType = (file.mimetype || '').toLowerCase();
    if (
      !(ALLOWED_UPLOAD_MIME_TYPES as readonly string[]).includes(mimeType) &&
      rawExt in EXT_MIME_FALLBACK
    ) {
      mimeType = EXT_MIME_FALLBACK[rawExt]!;
    }

    if (!(ALLOWED_UPLOAD_MIME_TYPES as readonly string[]).includes(mimeType)) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Unsupported file format. Please upload MP4, MOV, WebM, MP3, M4A, WAV, or OGG.',
        HttpStatus.BAD_REQUEST,
      );
    }

    let referenceUrl: string | null = null;
    if (meta.sourceUrl?.trim()) {
      const checked = validateOptionalReferenceUrl(meta.sourceUrl);
      if (!checked.ok) {
        throw new AppError(checked.code, checked.message, HttpStatus.BAD_REQUEST);
      }
      referenceUrl = checked.url;
    }

    const sourceVideoId = crypto.createHash('sha256').update(file.buffer).digest('hex').slice(0, 32);

    const existing = await prisma.video.findUnique({
      where: {
        ownerId_sourcePlatform_sourceVideoId: {
          ownerId,
          sourcePlatform: 'upload',
          sourceVideoId,
        },
      },
      include: { _count: { select: { transcripts: true, summaries: true } } },
    });

    if (existing) {
      return {
        video: this.mapVideo(existing),
        reused: true,
      };
    }

    await this.usageService.assertDailyQuota(ownerId, 'video_submit');

    const user = await prisma.user.findUnique({
      where: { id: ownerId },
      select: { preferredLanguage: true },
    });

    const videoId = crypto.randomUUID();
    const ext = MIME_TO_EXT[mimeType] ?? (rawExt || '.bin');
    const storageKey = `media/${ownerId}/${videoId}${ext}`;
    await this.storage.putObject(storageKey, file.buffer);

    const sanitizedName = path
      .basename(file.originalname || 'Uploaded Media', rawExt)
      .replace(/[_-]+/g, ' ')
      .trim()
      .slice(0, 180);
    const title = meta.title?.trim().slice(0, 200) || sanitizedName || 'Uploaded Media';
    const canonicalUrl = referenceUrl ?? `upload://${sourceVideoId}`;
    const idempotencyKey = `upload:${ownerId}:${sourceVideoId}`;

    let created;
    try {
      created = await prisma.$transaction(async (tx) => {
        const video = await tx.video.create({
          data: {
            id: videoId,
            ownerId,
            sourcePlatform: 'upload',
            sourceVideoId,
            canonicalUrl,
            title,
            mediaStorageKey: storageKey,
            mediaMimeType: mimeType,
            mediaSizeBytes: file.size,
            language: meta.language?.trim() || user?.preferredLanguage || 'en',
            status: 'queued',
            stage: 'queued',
            isFavorite: false,
            expiresAt: this.computeExpiresAt(),
          },
        });

        const job = await tx.processingJob.create({
          data: {
            videoId: video.id,
            jobType: 'video_ingestion',
            status: 'queued',
            stage: 'queued',
            idempotencyKey,
          },
        });

        return { video, job };
      });
    } catch (err) {
      await this.storage.deleteObject(storageKey).catch(() => {});
      throw err;
    }

    await this.usageService.recordUsage({
      userId: ownerId,
      videoId: created.video.id,
      operation: 'video_submit',
      provider: 'upload',
      model: 'ingestion',
      inputUnits: 1,
    });

    await this.queueService.enqueueVideoProcessing(
      {
        videoId: created.video.id,
        processingJobId: created.job.id,
        ownerId,
        preferredLanguage: created.video.language ?? 'en',
      },
      idempotencyKey,
    );

    return {
      video: this.mapVideo({
        ...created.video,
        _count: { transcripts: 0, summaries: 0 },
      }),
      reused: false,
    };
  }

  async submitManualSource(ownerId: string, input: SubmitManualSourceRequest) {
    let referenceUrl: string | null = null;
    if (input.sourceUrl) {
      const checked = validateOptionalReferenceUrl(input.sourceUrl);
      if (!checked.ok) {
        throw new AppError(checked.code, checked.message, HttpStatus.BAD_REQUEST);
      }
      referenceUrl = checked.url;
    }

    const sourceVideoId = crypto
      .createHash('sha256')
      .update(`${input.title}\n${input.text}`)
      .digest('hex')
      .slice(0, 32);

    const existing = await prisma.video.findUnique({
      where: {
        ownerId_sourcePlatform_sourceVideoId: {
          ownerId,
          sourcePlatform: 'manual',
          sourceVideoId,
        },
      },
      include: { _count: { select: { transcripts: true, summaries: true } } },
    });

    if (existing) {
      return {
        video: this.mapVideo(existing),
        reused: true,
      };
    }

    await this.usageService.assertDailyQuota(ownerId, 'video_submit');

    const user = await prisma.user.findUnique({
      where: { id: ownerId },
      select: { preferredLanguage: true },
    });

    const canonicalUrl = referenceUrl ?? `manual://${sourceVideoId}`;
    const idempotencyKey = input.idempotencyKey ?? `manual:${ownerId}:${sourceVideoId}`;

    const created = await prisma.$transaction(async (tx) => {
      const video = await tx.video.create({
        data: {
          ownerId,
          sourcePlatform: 'manual',
          sourceVideoId,
          canonicalUrl,
          title: input.title,
          sourceText: input.text,
          language: input.language ?? user?.preferredLanguage ?? 'en',
          status: 'queued',
          stage: 'queued',
          isFavorite: false,
          expiresAt: this.computeExpiresAt(),
        },
      });

      const job = await tx.processingJob.create({
        data: {
          videoId: video.id,
          jobType: 'video_ingestion',
          status: 'queued',
          stage: 'queued',
          idempotencyKey,
        },
      });

      return { video, job };
    });

    await this.usageService.recordUsage({
      userId: ownerId,
      videoId: created.video.id,
      operation: 'video_submit',
      provider: 'manual',
      model: 'ingestion',
      inputUnits: 1,
    });

    await this.queueService.enqueueVideoProcessing(
      {
        videoId: created.video.id,
        processingJobId: created.job.id,
        ownerId,
        preferredLanguage: created.video.language ?? 'en',
      },
      idempotencyKey,
    );

    return {
      video: this.mapVideo({
        ...created.video,
        _count: { transcripts: 0, summaries: 0 },
      }),
      reused: false,
    };
  }

  async resolveMediaStream(videoId: string, token: string): Promise<{
    fullPath: string;
    size: number;
    contentType: string;
  }> {
    if (!token) {
      throw new AppError('UNAUTHORIZED', 'Missing media playback token.', HttpStatus.UNAUTHORIZED);
    }

    const video = await prisma.video.findUnique({
      where: { id: videoId },
      select: { id: true, ownerId: true, mediaStorageKey: true, mediaMimeType: true },
    });

    if (!video || !video.mediaStorageKey) {
      throw new AppError('NOT_FOUND', 'Uploaded media not found.', HttpStatus.NOT_FOUND);
    }

    if (!this.storage.verifyPlaybackToken(video.id, video.ownerId, token)) {
      throw new AppError(
        'FORBIDDEN',
        'Invalid or expired media playback token.',
        HttpStatus.FORBIDDEN,
      );
    }

    try {
      const { fullPath, size } = await this.storage.statObject(video.mediaStorageKey);
      return {
        fullPath,
        size,
        contentType: video.mediaMimeType || 'application/octet-stream',
      };
    } catch {
      throw new AppError('NOT_FOUND', 'Media file is no longer available.', HttpStatus.NOT_FOUND);
    }
  }

  async listVideos(ownerId: string, query: PaginationQuery) {
    const where: Prisma.VideoWhereInput = {
      ownerId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.favoritesOnly ? { isFavorite: true } : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { canonicalUrl: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      prisma.video.count({ where }),
      prisma.video.findMany({
        where,
        orderBy: [{ isFavorite: 'desc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { _count: { select: { transcripts: true, summaries: true } } },
      }),
    ]);

    return {
      items: items.map((v) => this.mapVideo(v)),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async getVideo(ownerId: string, videoId: string): Promise<VideoItem> {
    const video = await this.findOwnedVideoOrThrow(ownerId, videoId);
    return this.mapVideo(video);
  }

  async getVideoStatus(ownerId: string, videoId: string): Promise<VideoStatusResponse> {
    const video = await this.findOwnedVideoOrThrow(ownerId, videoId);
    const latestJob = await prisma.processingJob.findFirst({
      where: { videoId: video.id },
      orderBy: { createdAt: 'desc' },
    });

    const stage = (video.stage as ProcessingStage) || 'queued';
    const retryable = video.status === 'failed' || video.status === 'no_transcript';

    return {
      videoId: video.id,
      status: video.status as VideoStatus,
      stage,
      stageLabel: STAGE_LABELS[stage] ?? 'Processing',
      retryable,
      attempts: latestJob?.attempts ?? 0,
      errorCode: video.errorCode,
      errorMessage: video.errorMessage,
      updatedAt: video.updatedAt.toISOString(),
    };
  }

  async retryVideo(ownerId: string, videoId: string): Promise<VideoStatusResponse> {
    const video = await this.findOwnedVideoOrThrow(ownerId, videoId);
    if (video.status === 'processing' || video.status === 'queued') {
      return this.getVideoStatus(ownerId, videoId);
    }

    const user = await prisma.user.findUnique({
      where: { id: ownerId },
      select: { preferredLanguage: true },
    });

    const idempotencyKey = `retry:${video.id}:${Date.now()}`;
    const job = await prisma.$transaction(async (tx) => {
      await tx.video.update({
        where: { id: video.id },
        data: {
          status: 'queued',
          stage: 'queued',
          errorCode: null,
          errorMessage: null,
        },
      });
      return tx.processingJob.create({
        data: {
          videoId: video.id,
          jobType: 'video_ingestion',
          status: 'queued',
          stage: 'queued',
          idempotencyKey,
        },
      });
    });

    await this.queueService.enqueueVideoProcessing(
      {
        videoId: video.id,
        processingJobId: job.id,
        ownerId,
        preferredLanguage: user?.preferredLanguage ?? 'en',
      },
      idempotencyKey,
    );

    return this.getVideoStatus(ownerId, videoId);
  }

  async toggleFavorite(ownerId: string, videoId: string, isFavorite: boolean): Promise<VideoItem> {
    const video = await this.findOwnedVideoOrThrow(ownerId, videoId);
    const updated = await prisma.video.update({
      where: { id: video.id },
      data: {
        isFavorite,
        expiresAt: isFavorite ? null : this.computeExpiresAt(),
      },
      include: { _count: { select: { transcripts: true, summaries: true } } },
    });
    return this.mapVideo(updated);
  }

  async deleteVideo(ownerId: string, videoId: string): Promise<{ deleted: true }> {
    const video = await this.findOwnedVideoOrThrow(ownerId, videoId);
    const audioAssets = await prisma.audioAsset.findMany({
      where: { videoId: video.id },
      select: { storageKey: true },
    });
    await prisma.video.delete({ where: { id: video.id } });
    const keysToDelete = audioAssets.map((a) => a.storageKey);
    if (video.mediaStorageKey) {
      keysToDelete.push(video.mediaStorageKey);
    }
    await Promise.all(keysToDelete.map((k) => this.storage.deleteObject(k).catch(() => {})));
    return { deleted: true };
  }

  async getSummary(ownerId: string, videoId: string): Promise<VideoSummaryResponse> {
    const video = await this.findOwnedVideoOrThrow(ownerId, videoId);
    const [latestSummary, chapters] = await Promise.all([
      prisma.summary.findFirst({
        where: { videoId: video.id, summaryType: 'structured' },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.chapter.findMany({
        where: { videoId: video.id },
        orderBy: { sequence: 'asc' },
      }),
    ]);

    const content = latestSummary?.content as StructuredSummaryOutput | undefined;

    return {
      videoId: video.id,
      quickSummary: content?.quickSummary ?? null,
      detailedSummary: content?.detailedSummary ?? [],
      keyTakeaways: content?.keyTakeaways ?? [],
      terminology: content?.terminology ?? [],
      chapters: chapters.map((c) => ({
        id: c.id,
        title: c.title,
        startMs: c.startMs,
        endMs: c.endMs,
        summary: c.summary,
        sequence: c.sequence,
      })),
      model: latestSummary?.model ?? null,
      promptVersion: latestSummary?.promptVersion ?? null,
      generatedAt: latestSummary?.createdAt.toISOString() ?? null,
    };
  }

  async regenerateSummary(ownerId: string, videoId: string): Promise<VideoSummaryResponse> {
    const video = await this.findOwnedVideoOrThrow(ownerId, videoId);
    await this.usageService.assertDailyQuota(ownerId, 'chat_answer');

    const transcript = await prisma.transcript.findFirst({
      where: { videoId: video.id },
      orderBy: { version: 'desc' },
      include: { chunks: { orderBy: { sequence: 'asc' } } },
    });

    if (!transcript || transcript.chunks.length === 0) {
      throw new AppError(
        'NO_TRANSCRIPT',
        'Cannot regenerate summary because no transcript is available for this video.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const result = await this.providers.llm.generateSummary({
      videoTitle: video.title ?? 'Untitled Video',
      durationSeconds: video.durationSeconds,
      chunks: transcript.chunks.map((c) => ({
        sequence: c.sequence,
        text: c.text,
        startMs: c.startMs,
        endMs: c.endMs,
      })),
    });

    await prisma.$transaction(async (tx) => {
      await tx.summary.create({
        data: {
          videoId: video.id,
          summaryType: 'structured',
          content: result.summary as unknown as Prisma.InputJsonValue,
          model: result.model,
          promptVersion: result.promptVersion,
        },
      });
      await tx.chapter.deleteMany({ where: { videoId: video.id } });
      if (result.summary.chapters.length > 0) {
        await tx.chapter.createMany({
          data: result.summary.chapters.map((ch, idx) => ({
            videoId: video.id,
            title: ch.title,
            startMs: ch.startMs,
            endMs: ch.endMs,
            summary: ch.summary,
            sequence: idx,
          })),
        });
      }
    });

    await this.usageService.recordUsage({
      userId: ownerId,
      videoId: video.id,
      operation: 'summary_generate',
      provider: result.provider,
      model: result.model,
      inputUnits: result.usage.inputTokens,
      outputUnits: result.usage.outputTokens,
      estimatedCost: result.usage.estimatedCostUsd,
    });

    return this.getSummary(ownerId, videoId);
  }

  async getTranscript(
    ownerId: string,
    videoId: string,
    page: number,
    pageSize: number,
    search?: string,
  ): Promise<TranscriptResponse> {
    const video = await this.findOwnedVideoOrThrow(ownerId, videoId);
    const transcript = await prisma.transcript.findFirst({
      where: { videoId: video.id },
      orderBy: { version: 'desc' },
    });

    if (!transcript) {
      return {
        videoId: video.id,
        available: false,
        sourceType: null,
        provider: null,
        language: null,
        totalSegments: 0,
        page,
        pageSize,
        segments: [],
      };
    }

    const where: Prisma.TranscriptChunkWhereInput = {
      transcriptId: transcript.id,
      ...(search ? { text: { contains: search, mode: 'insensitive' } } : {}),
    };

    const [totalSegments, chunks] = await Promise.all([
      prisma.transcriptChunk.count({ where }),
      prisma.transcriptChunk.findMany({
        where,
        orderBy: { sequence: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          sequence: true,
          text: true,
          startMs: true,
          endMs: true,
          tokenCount: true,
        },
      }),
    ]);

    return {
      videoId: video.id,
      available: true,
      sourceType: transcript.sourceType,
      provider: transcript.provider,
      language: transcript.language,
      totalSegments,
      page,
      pageSize,
      segments: chunks,
    };
  }

  async listNotes(ownerId: string, videoId: string): Promise<LearningNoteDto[]> {
    await this.findOwnedVideoOrThrow(ownerId, videoId);
    const notes = await prisma.learningNote.findMany({
      where: { userId: ownerId, videoId },
      orderBy: { createdAt: 'desc' },
    });
    return notes.map((n) => ({
      id: n.id,
      videoId: n.videoId,
      content: n.content,
      sourceStartMs: n.sourceStartMs,
      sourceEndMs: n.sourceEndMs,
      createdAt: n.createdAt.toISOString(),
      updatedAt: n.updatedAt.toISOString(),
    }));
  }

  async createNote(
    ownerId: string,
    videoId: string,
    input: CreateNoteRequest,
  ): Promise<LearningNoteDto> {
    await this.findOwnedVideoOrThrow(ownerId, videoId);
    const note = await prisma.learningNote.create({
      data: {
        userId: ownerId,
        videoId,
        content: input.content,
        sourceStartMs: input.sourceStartMs ?? null,
        sourceEndMs: input.sourceEndMs ?? null,
      },
    });
    return {
      id: note.id,
      videoId: note.videoId,
      content: note.content,
      sourceStartMs: note.sourceStartMs,
      sourceEndMs: note.sourceEndMs,
      createdAt: note.createdAt.toISOString(),
      updatedAt: note.updatedAt.toISOString(),
    };
  }

  async deleteNote(ownerId: string, videoId: string, noteId: string): Promise<{ deleted: true }> {
    await this.findOwnedVideoOrThrow(ownerId, videoId);
    const deleted = await prisma.learningNote.deleteMany({
      where: { id: noteId, userId: ownerId, videoId },
    });
    if (deleted.count === 0) {
      throw new AppError('NOT_FOUND', 'Learning note not found.', HttpStatus.NOT_FOUND);
    }
    return { deleted: true };
  }
}

