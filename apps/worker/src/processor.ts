import {
  buildSemanticChunks,
  createProviderBundle,
  normalizeTranscriptSegments,
  type VideoSourceContext,
} from '@vidora/ai';
import { loadConfig } from '@vidora/config';
import type { ProcessingStage, SupportedPlatform, VideoStatus } from '@vidora/contracts';
import { Prisma, prisma, updateChunkEmbedding } from '@vidora/database';
import { UnrecoverableError } from 'bullmq';

export interface VideoProcessingJobPayload {
  videoId: string;
  processingJobId: string;
  ownerId: string;
  preferredLanguage?: string;
}

function logEvent(level: 'info' | 'warn' | 'error', event: string, data: Record<string, unknown>) {
  const line = JSON.stringify({
    timestamp: new Date().toISOString(),
    level,
    service: 'vidora-worker',
    event,
    ...data,
  });
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

async function updateStage(
  videoId: string,
  processingJobId: string,
  status: VideoStatus,
  stage: ProcessingStage,
  error?: { code: string; message: string },
) {
  await prisma.$transaction([
    prisma.video.update({
      where: { id: videoId },
      data: {
        status,
        stage,
        errorCode: error?.code ?? null,
        errorMessage: error?.message ?? null,
      },
    }),
    prisma.processingJob.update({
      where: { id: processingJobId },
      data: {
        status: status === 'ready' ? 'completed' : status === 'processing' ? 'processing' : 'failed',
        stage,
        errorCode: error?.code ?? null,
        errorMessage: error?.message ?? null,
        ...(status === 'ready' || status === 'failed' || status === 'no_transcript' || status === 'unsupported'
          ? { completedAt: new Date() }
          : {}),
      },
    }),
  ]);
}

export async function processVideoJob(
  payload: VideoProcessingJobPayload,
  attemptsMade = 1,
): Promise<void> {
  const config = loadConfig();
  const providers = createProviderBundle(config);
  const { videoId, processingJobId, ownerId, preferredLanguage } = payload;

  const video = await prisma.video.findUnique({ where: { id: videoId } });
  if (!video) {
    logEvent('warn', 'video_missing', { videoId, processingJobId });
    return;
  }

  await prisma.processingJob.update({
    where: { id: processingJobId },
    data: {
      status: 'processing',
      attempts: attemptsMade,
      startedAt: new Date(),
    },
  });

  try {
    const sourceAdapter = providers.getVideoSourceAdapter(video.sourcePlatform);
    const sourceContext: VideoSourceContext = {
      videoId: video.id,
      sourcePlatform: (video.sourcePlatform as SupportedPlatform) || 'youtube',
      sourceVideoId: video.sourceVideoId,
      canonicalUrl: video.canonicalUrl,
      title: video.title,
      mediaStorageKey: video.mediaStorageKey,
      mediaMimeType: video.mediaMimeType,
      sourceText: video.sourceText,
      preferredLanguage: preferredLanguage ?? video.language ?? 'en',
    };

    // Stage 1: Metadata
    await updateStage(videoId, processingJobId, 'processing', 'metadata');
    logEvent('info', 'stage_metadata', {
      videoId,
      sourcePlatform: video.sourcePlatform,
      sourceVideoId: video.sourceVideoId,
    });

    let metadata;
    try {
      metadata = await sourceAdapter.fetchMetadata(sourceContext);
    } catch (err) {
      const errCode = (err as { code?: string })?.code;
      if (errCode === 'PRIVATE_OR_RESTRICTED') {
        await updateStage(videoId, processingJobId, 'unsupported', 'failed', {
          code: 'PRIVATE_OR_RESTRICTED',
          message: 'This video is private, restricted, or inaccessible through permitted APIs.',
        });
        throw new UnrecoverableError('Video is private or restricted');
      }
      throw err;
    }

    await prisma.video.update({
      where: { id: videoId },
      data: {
        title: metadata.title,
        description: metadata.description,
        thumbnailUrl: metadata.thumbnailUrl ?? video.thumbnailUrl,
        durationSeconds: metadata.durationSeconds,
        language: metadata.language ?? preferredLanguage ?? 'en',
      },
    });

    // Stage 2: Transcript acquisition
    await updateStage(videoId, processingJobId, 'processing', 'transcript');
    logEvent('info', 'stage_transcript', { videoId, sourcePlatform: video.sourcePlatform });

    const transcriptResult = await sourceAdapter.fetchTranscript({
      ...sourceContext,
      preferredLanguage: preferredLanguage ?? metadata.language ?? 'en',
    });

    if (!transcriptResult.available) {
      const terminalStatus: VideoStatus =
        transcriptResult.code === 'UNSUPPORTED_URL' ||
        transcriptResult.code === 'PRIVATE_OR_RESTRICTED'
          ? 'unsupported'
          : 'no_transcript';
      await updateStage(videoId, processingJobId, terminalStatus, 'failed', {
        code: transcriptResult.code,
        message: transcriptResult.message,
      });
      logEvent('warn', 'transcript_unavailable', { videoId, code: transcriptResult.code });
      throw new UnrecoverableError(transcriptResult.message);
    }

    if (transcriptResult.sttUsage) {
      await prisma.usageRecord.create({
        data: {
          userId: ownerId,
          videoId,
          operation: 'stt_transcribe',
          provider: transcriptResult.provider,
          model: transcriptResult.sttUsage.model,
          inputUnits: transcriptResult.sttUsage.durationSeconds ?? 0,
          outputUnits: transcriptResult.segments.length,
          estimatedCost: transcriptResult.sttUsage.estimatedCostUsd,
        },
      });
    }

    const normalized = normalizeTranscriptSegments(transcriptResult.segments);
    if (!normalized.ok) {
      await updateStage(videoId, processingJobId, 'no_transcript', 'failed', {
        code: normalized.code,
        message: normalized.message,
      });
      throw new UnrecoverableError(normalized.message);
    }

    // Stage 3: Semantic chunking
    await updateStage(videoId, processingJobId, 'processing', 'chunking');
    logEvent('info', 'stage_chunking', { videoId, segments: normalized.segments.length });

    const semanticChunks = buildSemanticChunks(normalized.segments);
    const derivedDurationSeconds =
      metadata.durationSeconds ??
      Math.ceil((semanticChunks[semanticChunks.length - 1]?.endMs ?? 0) / 1000);

    const transcriptRecord = await prisma.$transaction(async (tx) => {
      await tx.transcript.deleteMany({ where: { videoId } });
      const createdTranscript = await tx.transcript.create({
        data: {
          videoId,
          sourceType: transcriptResult.sourceType,
          provider: transcriptResult.provider,
          language: transcriptResult.language,
          status: 'ready',
          fullText: normalized.fullText,
          version: 1,
        },
      });

      const createdChunks = [];
      for (const chunk of semanticChunks) {
        const row = await tx.transcriptChunk.create({
          data: {
            transcriptId: createdTranscript.id,
            sequence: chunk.sequence,
            text: chunk.text,
            startMs: chunk.startMs,
            endMs: chunk.endMs,
            tokenCount: chunk.tokenCount,
          },
        });
        createdChunks.push(row);
      }

      if (!metadata.durationSeconds && derivedDurationSeconds > 0) {
        await tx.video.update({
          where: { id: videoId },
          data: { durationSeconds: derivedDurationSeconds },
        });
      }

      return { transcript: createdTranscript, chunks: createdChunks };
    });

    // Stage 4: Batch embeddings + pgvector persistence
    await updateStage(videoId, processingJobId, 'processing', 'embedding');
    logEvent('info', 'stage_embedding', { videoId, chunkCount: transcriptRecord.chunks.length });

    const batchSize = 32;
    let totalEmbedTokens = 0;
    let totalEmbedCost = 0;

    for (let i = 0; i < transcriptRecord.chunks.length; i += batchSize) {
      const batch = transcriptRecord.chunks.slice(i, i + batchSize);
      const embedRes = await providers.embeddings.embedTexts(batch.map((c) => c.text));
      totalEmbedTokens += embedRes.usage.inputTokens;
      totalEmbedCost += embedRes.usage.estimatedCostUsd;

      for (let j = 0; j < batch.length; j++) {
        const chunk = batch[j]!;
        const vector = embedRes.embeddings[j];
        if (!vector) continue;
        await updateChunkEmbedding(
          prisma,
          chunk.id,
          vector,
          providers.embeddings.model,
          providers.embeddings.version,
        );
      }
    }

    await prisma.usageRecord.create({
      data: {
        userId: ownerId,
        videoId,
        operation: 'embedding',
        provider: providers.embeddings.name,
        model: providers.embeddings.model,
        inputUnits: totalEmbedTokens,
        outputUnits: 0,
        estimatedCost: totalEmbedCost,
      },
    });

    // Stage 5: Structured summary and chapters
    await updateStage(videoId, processingJobId, 'processing', 'summarizing');
    logEvent('info', 'stage_summarizing', { videoId });

    const summaryRes = await providers.llm.generateSummary({
      videoTitle: metadata.title,
      durationSeconds: derivedDurationSeconds || null,
      chunks: transcriptRecord.chunks.map((c) => ({
        sequence: c.sequence,
        text: c.text,
        startMs: c.startMs,
        endMs: c.endMs,
      })),
    });

    await prisma.$transaction(async (tx) => {
      await tx.summary.deleteMany({ where: { videoId, summaryType: 'structured' } });
      await tx.summary.create({
        data: {
          videoId,
          summaryType: 'structured',
          content: summaryRes.summary as unknown as Prisma.InputJsonValue,
          model: summaryRes.model,
          promptVersion: summaryRes.promptVersion,
        },
      });

      await tx.chapter.deleteMany({ where: { videoId } });
      if (summaryRes.summary.chapters.length > 0) {
        await tx.chapter.createMany({
          data: summaryRes.summary.chapters.map((ch, idx) => ({
            videoId,
            title: ch.title,
            startMs: ch.startMs,
            endMs: ch.endMs,
            summary: ch.summary,
            sequence: idx,
          })),
        });
      }

      await tx.usageRecord.create({
        data: {
          userId: ownerId,
          videoId,
          operation: 'summary_generate',
          provider: summaryRes.provider,
          model: summaryRes.model,
          inputUnits: summaryRes.usage.inputTokens,
          outputUnits: summaryRes.usage.outputTokens,
          estimatedCost: summaryRes.usage.estimatedCostUsd,
        },
      });
    });

    // Stage 6: Ready
    await updateStage(videoId, processingJobId, 'ready', 'ready');
    logEvent('info', 'video_ready', {
      videoId,
      chunks: transcriptRecord.chunks.length,
      chapters: summaryRes.summary.chapters.length,
    });
  } catch (err) {
    if (err instanceof UnrecoverableError) {
      throw err;
    }

    const message = err instanceof Error ? err.message : 'Unexpected processing error';
    await updateStage(videoId, processingJobId, 'failed', 'failed', {
      code: 'PROVIDER_UNAVAILABLE',
      message,
    });
    logEvent('error', 'video_processing_failed', { videoId, error: message, attemptsMade });
    throw err;
  }
}

