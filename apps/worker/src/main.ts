import { loadConfig } from '@vidora/config';
import { prisma } from '@vidora/database';
import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { processVideoJob, type VideoProcessingJobPayload } from './processor.js';
import { cleanupExpiredVideos } from './retention.js';

const VIDEO_QUEUE_NAME = 'video-processing';
const RETENTION_INTERVAL_MS = 15 * 60 * 1000;

async function startWorker() {
  const config = loadConfig();
  const connection = new IORedis(config.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });

  const worker = new Worker<VideoProcessingJobPayload>(
    VIDEO_QUEUE_NAME,
    async (job) => {
      await processVideoJob(job.data, job.attemptsMade + 1);
    },
    {
      connection,
      concurrency: 3,
      lockDuration: 120_000,
    },
  );

  worker.on('ready', () => {
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'info',
        service: 'vidora-worker',
        event: 'worker_started',
        queue: VIDEO_QUEUE_NAME,
        videoAdapterMode: config.VIDEO_ADAPTER_MODE,
        llmProvider: config.LLM_PROVIDER,
      }),
    );
  });

  worker.on('failed', (job, err) => {
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        service: 'vidora-worker',
        event: 'job_failed',
        jobId: job?.id,
        videoId: job?.data?.videoId,
        attemptsMade: job?.attemptsMade,
        error: err.message,
      }),
    );
  });

  // Run retention cleanup on startup and every 15 minutes
  void cleanupExpiredVideos().catch((err) =>
    console.error(JSON.stringify({ event: 'retention_cleanup_error', error: String(err) })),
  );
  const retentionTimer = setInterval(() => {
    void cleanupExpiredVideos().catch((err) =>
      console.error(JSON.stringify({ event: 'retention_cleanup_error', error: String(err) })),
    );
  }, RETENTION_INTERVAL_MS);

  const shutdown = async (signal: string) => {
    clearInterval(retentionTimer);
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'info',
        service: 'vidora-worker',
        event: 'worker_shutting_down',
        signal,
      }),
    );
    await worker.close();
    await connection.quit();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void startWorker();

