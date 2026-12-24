import { HttpStatus, Injectable } from '@nestjs/common';
import { loadConfig } from '@vidora/config';
import type { UsageSummary } from '@vidora/contracts';
import { prisma } from '@vidora/database';
import { AppError } from '../common/errors';

export type UsageOperation =
  | 'video_submit'
  | 'summary_generate'
  | 'embedding'
  | 'chat_answer'
  | 'tts_generate';

@Injectable()
export class UsageService {
  private readonly config = loadConfig();

  private startOfUtcDay(): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }

  async assertDailyQuota(
    userId: string,
    operation: 'video_submit' | 'chat_answer' | 'tts_generate',
  ): Promise<void> {
    const since = this.startOfUtcDay();
    const count = await prisma.usageRecord.count({
      where: {
        userId,
        operation,
        createdAt: { gte: since },
      },
    });

    const limits = {
      video_submit: this.config.DAILY_VIDEO_QUOTA,
      chat_answer: this.config.DAILY_CHAT_QUOTA,
      tts_generate: this.config.DAILY_TTS_QUOTA,
    };

    const limit = limits[operation];
    if (count >= limit) {
      throw new AppError(
        'QUOTA_EXCEEDED',
        `Daily quota reached for ${operation.replace('_', ' ')} (${limit}/day). Try again tomorrow.`,
        HttpStatus.TOO_MANY_REQUESTS,
        { retryable: false, details: { operation, used: count, limit } },
      );
    }
  }

  async recordUsage(input: {
    userId: string;
    videoId?: string | null;
    operation: UsageOperation;
    provider: string;
    model: string;
    inputUnits?: number;
    outputUnits?: number;
    estimatedCost?: number;
  }): Promise<void> {
    await prisma.usageRecord.create({
      data: {
        userId: input.userId,
        videoId: input.videoId ?? null,
        operation: input.operation,
        provider: input.provider,
        model: input.model,
        inputUnits: input.inputUnits ?? 0,
        outputUnits: input.outputUnits ?? 0,
        estimatedCost: input.estimatedCost ?? 0,
      },
    });
  }

  async getSummaryForUser(userId: string): Promise<UsageSummary> {
    const since = this.startOfUtcDay();
    const [dailyVideosUsed, dailyChatUsed, dailyTtsUsed, costAgg] = await Promise.all([
      prisma.usageRecord.count({
        where: { userId, operation: 'video_submit', createdAt: { gte: since } },
      }),
      prisma.usageRecord.count({
        where: { userId, operation: 'chat_answer', createdAt: { gte: since } },
      }),
      prisma.usageRecord.count({
        where: { userId, operation: 'tts_generate', createdAt: { gte: since } },
      }),
      prisma.usageRecord.aggregate({
        where: { userId },
        _sum: { estimatedCost: true },
      }),
    ]);

    return {
      dailyVideosUsed,
      dailyVideosLimit: this.config.DAILY_VIDEO_QUOTA,
      dailyChatUsed,
      dailyChatLimit: this.config.DAILY_CHAT_QUOTA,
      dailyTtsUsed,
      dailyTtsLimit: this.config.DAILY_TTS_QUOTA,
      totalEstimatedCostUsd: Number((costAgg._sum.estimatedCost ?? 0).toFixed(6)),
    };
  }
}

