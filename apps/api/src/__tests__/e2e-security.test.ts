import 'reflect-metadata';
import crypto from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { loadConfig, resetConfigCache } from '@vidora/config';
import { prisma } from '@vidora/database';
import cookieParser from 'cookie-parser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processVideoJob } from '../../../worker/dist/processor.js';
import { cleanupExpiredVideos } from '../../../worker/dist/retention.js';
import { AppModule } from '../../dist/app.module.js';

loadConfig();

describe('Vidora API + Worker E2E, RAG & Security Suite', () => {
  let app: INestApplication;
  let baseUrl: string;
  let tokenA = '';
  let tokenB = '';
  let videoIdA = '';
  const suffix = crypto.randomBytes(4).toString('hex');
  const emailA = `alice-${suffix}@vidora.test`;
  const emailB = `bob-${suffix}@vidora.test`;

  async function req(
    path: string,
    options: { method?: string; token?: string; body?: unknown } = {},
  ) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    const contentType = res.headers.get('content-type') ?? '';
    const data = contentType.includes('application/json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data, headers: res.headers };
  }

  beforeAll(async () => {
    process.env.VIDEO_ADAPTER_MODE = 'mock';
    process.env.LLM_PROVIDER = 'mock';
    process.env.EMBEDDING_PROVIDER = 'mock';
    process.env.TTS_PROVIDER = 'mock';
    resetConfigCache();
    loadConfig();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use(cookieParser());
    await app.init();
    await app.listen(0);
    const addr = app.getHttpServer().address();
    const port = typeof addr === 'object' && addr ? addr.port : 4001;
    baseUrl = `http://127.0.0.1:${port}`;
    process.env.API_BASE_URL = baseUrl;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: [emailA, emailB] } } });
    await app?.close();
    await prisma.$disconnect();
  });

  it('reports live and ready health with PostgreSQL and Redis connected', async () => {
    const live = await req('/api/health/live');
    expect(live.status).toBe(200);
    const ready = await req('/api/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.data.dependencies).toEqual({ postgres: 'up', redis: 'up' });
  });

  it('enforces authentication and registers two isolated users', async () => {
    const unauth = await req('/api/videos');
    expect(unauth.status).toBe(401);
    expect(unauth.data.code).toBe('UNAUTHORIZED');
    expect(unauth.data.requestId).toBeTruthy();

    const regA = await req('/api/auth/register', {
      method: 'POST',
      body: { name: 'Alice', email: emailA, password: 'Password123!', preferredLanguage: 'en' },
    });
    expect(regA.status).toBe(201);
    tokenA = regA.data.token;

    const regB = await req('/api/auth/register', {
      method: 'POST',
      body: { name: 'Bob', email: emailB, password: 'Password123!', preferredLanguage: 'en' },
    });
    expect(regB.status).toBe(201);
    tokenB = regB.data.token;
  });

  it('blocks SSRF and unsupported URLs safely', async () => {
    for (const badUrl of [
      'http://127.0.0.1:5433/admin',
      'http://169.254.169.254/latest/meta-data/',
      'https://vimeo.com/123456',
      'file:///etc/passwd',
    ]) {
      const res = await req('/api/videos', {
        method: 'POST',
        token: tokenA,
        body: { url: badUrl },
      });
      expect(res.status).toBe(400);
      expect(['UNSUPPORTED_URL', 'VALIDATION_ERROR']).toContain(res.data.code);
    }
  });

  it('submits a supported URL, deduplicates retries, and processes end-to-end in worker', async () => {
    const first = await req('/api/videos', {
      method: 'POST',
      token: tokenA,
      body: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    });
    expect(first.status).toBe(201);
    expect(first.data.reused).toBe(false);
    videoIdA = first.data.video.id;

    // Duplicate submission reuses existing video instead of creating a duplicate
    const second = await req('/api/videos', {
      method: 'POST',
      token: tokenA,
      body: { url: 'https://youtu.be/dQw4w9WgXcQ?t=15' },
    });
    expect(second.status).toBe(201);
    expect(second.data.reused).toBe(true);
    expect(second.data.video.id).toBe(videoIdA);

    // Run worker pipeline against PostgreSQL + pgvector
    const job = await prisma.processingJob.findFirstOrThrow({ where: { videoId: videoIdA } });
    const video = await prisma.video.findUniqueOrThrow({ where: { id: videoIdA } });
    await processVideoJob({
      videoId: video.id,
      processingJobId: job.id,
      ownerId: video.ownerId,
      preferredLanguage: 'en',
    });

    const status = await req(`/api/videos/${videoIdA}/status`, { token: tokenA });
    expect(status.status).toBe(200);
    expect(status.data.status).toBe('ready');
    expect(status.data.stage).toBe('ready');

    const summary = await req(`/api/videos/${videoIdA}/summary`, { token: tokenA });
    expect(summary.status).toBe(200);
    expect(summary.data.quickSummary).toBeTruthy();
    expect(summary.data.chapters.length).toBeGreaterThan(0);

    const transcript = await req(`/api/videos/${videoIdA}/transcript`, { token: tokenA });
    expect(transcript.status).toBe(200);
    expect(transcript.data.available).toBe(true);
    expect(transcript.data.sourceType).toBe('mock_captions');
    expect(transcript.data.segments.length).toBeGreaterThan(0);
  });

  it('answers grounded questions with validated citations and abstains when evidence is absent', async () => {
    const grounded = await req(`/api/videos/${videoIdA}/chat`, {
      method: 'POST',
      token: tokenA,
      body: {
        question: 'Why should long-running work run in background workers with BullMQ?',
        mode: 'teacher',
        includeGeneralKnowledge: true,
      },
    });
    expect(grounded.status).toBe(201);
    expect(grounded.data.assistantMessage.insufficientEvidence).toBe(false);
    expect(grounded.data.assistantMessage.citations.length).toBeGreaterThan(0);
    expect(grounded.data.assistantMessage.citations[0].startMs).toBeGreaterThanOrEqual(0);

    const unrelated = await req(`/api/videos/${videoIdA}/chat`, {
      method: 'POST',
      token: tokenA,
      body: {
        question: 'xyzzyx qqqq zzzz nonexistent unicorn planet?',
        mode: 'beginner',
        includeGeneralKnowledge: true,
      },
    });
    expect(unrelated.status).toBe(201);
    expect(unrelated.data.assistantMessage.insufficientEvidence).toBe(true);
    expect(unrelated.data.assistantMessage.citations).toHaveLength(0);
  });

  it('enforces strict tenant isolation against cross-user access', async () => {
    const endpoints: Array<{ path: string; method?: string; body?: unknown }> = [
      { path: `/api/videos/${videoIdA}` },
      { path: `/api/videos/${videoIdA}/status` },
      { path: `/api/videos/${videoIdA}/summary` },
      { path: `/api/videos/${videoIdA}/transcript` },
      { path: `/api/videos/${videoIdA}/notes` },
      { path: `/api/videos/${videoIdA}/chat`, method: 'POST', body: { question: 'leak?' } },
      { path: `/api/videos/${videoIdA}/audio`, method: 'POST', body: { text: 'leak?' } },
    ];

    for (const ep of endpoints) {
      const res = await req(ep.path, { method: ep.method, token: tokenB, body: ep.body });
      expect(res.status).toBe(404);
    }
  });

  it('persists timestamped notes and serves cached, signed private TTS audio', async () => {
    const note = await req(`/api/videos/${videoIdA}/notes`, {
      method: 'POST',
      token: tokenA,
      body: { content: 'Remember to validate citations server-side.', sourceStartMs: 220000 },
    });
    expect(note.status).toBe(201);
    expect(note.data.sourceStartMs).toBe(220000);

    const firstAudio = await req(`/api/videos/${videoIdA}/audio`, {
      method: 'POST',
      token: tokenA,
      body: { text: 'Summary readout for testing audio caching.', voice: 'alloy', language: 'en' },
    });
    expect(firstAudio.status).toBe(201);
    expect(firstAudio.data.cached).toBe(false);

    const secondAudio = await req(`/api/videos/${videoIdA}/audio`, {
      method: 'POST',
      token: tokenA,
      body: { text: 'Summary readout for testing audio caching.', voice: 'alloy', language: 'en' },
    });
    expect(secondAudio.status).toBe(201);
    expect(secondAudio.data.cached).toBe(true);

    // Valid signed stream URL succeeds and returns WAV bytes
    const streamRes = await fetch(firstAudio.data.playbackUrl);
    expect(streamRes.status).toBe(200);
    const buf = Buffer.from(await streamRes.arrayBuffer());
    expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');

    // Tampered token is rejected
    const badStream = await fetch(`${baseUrl}/api/audio/${firstAudio.data.id}/stream?token=invalid.sig`);
    expect(badStream.status).toBe(401);
  });

  it('handles no-transcript videos honestly without fabricating content', async () => {
    const submitted = await req('/api/videos', {
      method: 'POST',
      token: tokenA,
      body: { url: 'https://www.youtube.com/watch?v=NO_CAPTIONS' },
    });
    expect(submitted.status).toBe(201);
    const noCapId = submitted.data.video.id;
    const job = await prisma.processingJob.findFirstOrThrow({ where: { videoId: noCapId } });
    const video = await prisma.video.findUniqueOrThrow({ where: { id: noCapId } });

    await expect(
      processVideoJob({ videoId: video.id, processingJobId: job.id, ownerId: video.ownerId }),
    ).rejects.toThrow();

    const status = await req(`/api/videos/${noCapId}/status`, { token: tokenA });
    expect(status.data.status).toBe('no_transcript');
    expect(status.data.errorCode).toBe('NO_TRANSCRIPT');
  });

  it('auto-expires un-hearted videos while preserving hearted videos', async () => {
    // Heart videoIdA so it is kept permanently
    const favRes = await req(`/api/videos/${videoIdA}/favorite`, {
      method: 'PATCH',
      token: tokenA,
      body: { isFavorite: true },
    });
    expect(favRes.status).toBe(200);
    expect(favRes.data.isFavorite).toBe(true);
    expect(favRes.data.expiresAt).toBeNull();

    // Cross-user favorite toggle is blocked
    const forbiddenFav = await req(`/api/videos/${videoIdA}/favorite`, {
      method: 'PATCH',
      token: tokenB,
      body: { isFavorite: false },
    });
    expect(forbiddenFav.status).toBe(404);

    // Create a temporary un-hearted video and fast-forward its expiresAt into the past
    const temp = await req('/api/videos', {
      method: 'POST',
      token: tokenA,
      body: { url: 'https://www.youtube.com/watch?v=TempVid1234' },
    });
    expect(temp.status).toBe(201);
    expect(temp.data.video.isFavorite).toBe(false);
    expect(temp.data.video.expiresAt).toBeTruthy();

    await prisma.video.update({
      where: { id: temp.data.video.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const cleanup = await cleanupExpiredVideos(new Date());
    expect(cleanup.deletedVideos).toBeGreaterThanOrEqual(1);

    // Expired temporary video is gone, while hearted video remains intact
    const tempCheck = await req(`/api/videos/${temp.data.video.id}`, { token: tokenA });
    expect(tempCheck.status).toBe(404);
    const favCheck = await req(`/api/videos/${videoIdA}`, { token: tokenA });
    expect(favCheck.status).toBe(200);
    expect(favCheck.data.isFavorite).toBe(true);
  });
});
