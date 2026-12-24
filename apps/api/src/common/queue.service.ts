import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { loadConfig } from '@vidora/config';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';

export const VIDEO_QUEUE_NAME = 'video-processing';

export interface VideoProcessingJobPayload {
  videoId: string;
  processingJobId: string;
  ownerId: string;
  preferredLanguage?: string;
}

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly connection: IORedis;
  private readonly videoQueue: Queue<VideoProcessingJobPayload>;

  constructor() {
    const config = loadConfig();
    this.connection = new IORedis(config.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    this.videoQueue = new Queue<VideoProcessingJobPayload>(VIDEO_QUEUE_NAME, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    });
  }

  async enqueueVideoProcessing(payload: VideoProcessingJobPayload, idempotencyKey: string) {
    const safeJobId = idempotencyKey.replace(/[^A-Za-z0-9_-]/g, '_');
    await this.videoQueue.add('process-video', payload, {
      jobId: safeJobId,
    });
  }

  async pingRedis(): Promise<boolean> {
    try {
      const pong = await this.connection.ping();
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.videoQueue.close();
    await this.connection.quit();
  }
}
