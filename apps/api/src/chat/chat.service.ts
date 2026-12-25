import { HttpStatus, Injectable } from '@nestjs/common';
import { createProviderBundle } from '@vidora/ai';
import { loadConfig } from '@vidora/config';
import type {
  ChatMessageDto,
  ChatRequest,
  CitationDto,
  LibraryChatRequest,
  LibraryChatResponse,
  LibraryCitationDto,
  LibrarySearchHit,
  LibrarySearchQuery,
  TeachingMode,
} from '@vidora/contracts';
import {
  Prisma,
  prisma,
  searchLibraryChunksHybrid,
  searchVideoChunksHybrid,
} from '@vidora/database';
import { AppError } from '../common/errors';
import { UsageService } from '../usage/usage.service';

const OVERVIEW_INTENT_REGEX =
  /\b(summar(?:y|ize|ise|ies|ery|e)|overview|recap|tldr|tl;dr|takeaways?|main\s+(?:points?|ideas?|topics?)|key\s+(?:points?|ideas?|concepts?)|what\s+is\s+(?:this|the)\s+video\s+about|what\s+does\s+(?:this|the)\s+video\s+(?:cover|explain|teach)|explain\s+(?:this|the)\s+video)\b/i;

@Injectable()
export class ChatService {
  private readonly config = loadConfig();
  private readonly providers = createProviderBundle(this.config);

  constructor(private readonly usageService: UsageService) {}

  private mapMessage(msg: {
    id: string;
    conversationId: string;
    role: string;
    content: string;
    generalKnowledgeNote: string | null;
    insufficientEvidence: boolean;
    citations: Prisma.JsonValue;
    mode: string | null;
    model: string | null;
    createdAt: Date;
  }): ChatMessageDto {
    const citations = Array.isArray(msg.citations)
      ? (msg.citations as unknown as CitationDto[])
      : [];
    return {
      id: msg.id,
      conversationId: msg.conversationId,
      role: msg.role as 'user' | 'assistant',
      content: msg.content,
      generalKnowledgeNote: msg.generalKnowledgeNote,
      insufficientEvidence: msg.insufficientEvidence,
      citations,
      mode: (msg.mode as TeachingMode | null) ?? null,
      model: msg.model,
      createdAt: msg.createdAt.toISOString(),
    };
  }

  async askQuestion(
    userId: string,
    videoId: string,
    input: ChatRequest,
  ): Promise<{
    conversationId: string;
    userMessage: ChatMessageDto;
    assistantMessage: ChatMessageDto;
  }> {
    const video = await prisma.video.findFirst({
      where: { id: videoId, ownerId: userId },
    });
    if (!video) {
      throw new AppError('NOT_FOUND', 'Video not found.', HttpStatus.NOT_FOUND);
    }

    if (video.status !== 'ready') {
      throw new AppError(
        'NO_TRANSCRIPT',
        'This video is not ready for Q&A yet. Wait until processing completes or verify transcript availability.',
        HttpStatus.BAD_REQUEST,
      );
    }

    await this.usageService.assertDailyQuota(userId, 'chat_answer');

    let conversation = input.conversationId
      ? await prisma.conversation.findFirst({
          where: { id: input.conversationId, userId, videoId },
        })
      : await prisma.conversation.findFirst({
          where: { userId, videoId },
          orderBy: { createdAt: 'desc' },
        });

    if (!conversation) {
      conversation = await prisma.conversation.create({
        data: {
          userId,
          videoId,
          title: input.question.slice(0, 80),
        },
      });
    }

    const recentMessages = await prisma.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'desc' },
      take: 6,
    });
    const history = recentMessages
      .reverse()
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    const embedded = await this.providers.embeddings.embedTexts([input.question]);
    const queryEmbedding = embedded.embeddings[0] ?? [];

    let retrievedChunks = await searchVideoChunksHybrid(prisma, {
      ownerId: userId,
      videoId: video.id,
      queryText: input.question,
      queryEmbedding,
      embeddingModel: this.providers.embeddings.model,
      topK: 6,
    });

    // For whole-video overview/summary questions (e.g. "give me summary", "what is this video about"),
    // sample evenly across the entire transcript so the model has full-video coverage.
    if (OVERVIEW_INTENT_REGEX.test(input.question)) {
      const transcript = await prisma.transcript.findFirst({
        where: { videoId: video.id },
        orderBy: { version: 'desc' },
        include: {
          chunks: {
            orderBy: { sequence: 'asc' },
            select: { id: true, sequence: true, text: true, startMs: true, endMs: true },
          },
        },
      });

      const allChunks = transcript?.chunks ?? [];
      if (allChunks.length > 0) {
        const sampleCount = Math.min(5, allChunks.length);
        const sampled = [];
        for (let i = 0; i < sampleCount; i++) {
          const idx =
            sampleCount === 1
              ? 0
              : Math.round((i * (allChunks.length - 1)) / (sampleCount - 1));
          const ch = allChunks[idx]!;
          sampled.push({ ...ch, score: 1.0 });
        }
        retrievedChunks = sampled;
      }
    }

    const grounded = await this.providers.llm.answerGroundedQuestion({
      videoTitle: video.title ?? 'Untitled Video',
      question: input.question,
      mode: input.mode,
      history,
      chunks: retrievedChunks,
      includeGeneralKnowledge: input.includeGeneralKnowledge,
    });

    const [userMsg, assistantMsg] = await prisma.$transaction(async (tx) => {
      const u = await tx.message.create({
        data: {
          conversationId: conversation.id,
          role: 'user',
          content: input.question,
          mode: input.mode,
          citations: [],
        },
      });

      const a = await tx.message.create({
        data: {
          conversationId: conversation.id,
          role: 'assistant',
          content: grounded.answer,
          generalKnowledgeNote: grounded.generalKnowledgeNote,
          insufficientEvidence: grounded.insufficientEvidence,
          citations: grounded.citations as unknown as Prisma.InputJsonValue,
          mode: input.mode,
          model: grounded.model,
          tokenUsage: grounded.usage as unknown as Prisma.InputJsonValue,
        },
      });

      return [u, a] as const;
    });

    await this.usageService.recordUsage({
      userId,
      videoId: video.id,
      operation: 'chat_answer',
      provider: grounded.provider,
      model: grounded.model,
      inputUnits: grounded.usage.inputTokens + embedded.usage.inputTokens,
      outputUnits: grounded.usage.outputTokens,
      estimatedCost: grounded.usage.estimatedCostUsd + embedded.usage.estimatedCostUsd,
    });

    return {
      conversationId: conversation.id,
      userMessage: this.mapMessage(userMsg),
      assistantMessage: this.mapMessage(assistantMsg),
    };
  }

  async listConversationsForVideo(userId: string, videoId: string) {
    const video = await prisma.video.findFirst({ where: { id: videoId, ownerId: userId } });
    if (!video) {
      throw new AppError('NOT_FOUND', 'Video not found.', HttpStatus.NOT_FOUND);
    }

    const conversations = await prisma.conversation.findMany({
      where: { userId, videoId },
      orderBy: { updatedAt: 'desc' },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    return {
      items: conversations.map((c) => ({
        id: c.id,
        videoId: c.videoId,
        title: c.title,
        createdAt: c.createdAt.toISOString(),
        messages: c.messages.map((m) => this.mapMessage(m)),
      })),
    };
  }

  async getConversationMessages(userId: string, conversationId: string) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, userId },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!conversation) {
      throw new AppError('NOT_FOUND', 'Conversation not found.', HttpStatus.NOT_FOUND);
    }

    return {
      conversationId: conversation.id,
      videoId: conversation.videoId,
      messages: conversation.messages.map((m) => this.mapMessage(m)),
    };
  }

  async searchLibrary(
    userId: string,
    query: LibrarySearchQuery,
  ): Promise<{ query: string; hits: LibrarySearchHit[] }> {
    const embedded = await this.providers.embeddings.embedTexts([query.q]);
    const queryEmbedding = embedded.embeddings[0] ?? [];

    const rows = await searchLibraryChunksHybrid(prisma, {
      ownerId: userId,
      queryText: query.q,
      queryEmbedding,
      embeddingModel: this.providers.embeddings.model,
      sourcePlatform: query.sourcePlatform,
      favoritesOnly: query.favoritesOnly,
      topK: query.limit,
    });

    return {
      query: query.q,
      hits: rows.map((row) => ({
        chunkId: row.id,
        videoId: row.videoId,
        videoTitle: row.videoTitle || row.canonicalUrl,
        sourcePlatform: row.sourcePlatform,
        canonicalUrl: row.canonicalUrl,
        startMs: row.startMs,
        endMs: row.endMs,
        text: row.text,
        score: Number(row.score.toFixed(4)),
      })),
    };
  }

  async askLibraryQuestion(
    userId: string,
    input: LibraryChatRequest,
  ): Promise<LibraryChatResponse> {
    await this.usageService.assertDailyQuota(userId, 'chat_answer');

    const embedded = await this.providers.embeddings.embedTexts([input.question]);
    const queryEmbedding = embedded.embeddings[0] ?? [];

    const rows = await searchLibraryChunksHybrid(prisma, {
      ownerId: userId,
      queryText: input.question,
      queryEmbedding,
      embeddingModel: this.providers.embeddings.model,
      sourcePlatform: input.sourcePlatform,
      favoritesOnly: input.favoritesOnly,
      topK: 8,
    });

    const chunkMeta = new Map(rows.map((r) => [r.id, r]));
    const matchedVideoIds = new Set(rows.map((r) => r.videoId));

    const grounded = await this.providers.llm.answerGroundedQuestion({
      videoTitle: `Your Vidora Library (${matchedVideoIds.size} matched ${matchedVideoIds.size === 1 ? 'item' : 'items'})`,
      question: input.question,
      mode: input.mode,
      history: input.history ?? [],
      chunks: rows.map((r) => ({
        id: r.id,
        sequence: r.sequence,
        text: r.text,
        startMs: r.startMs,
        endMs: r.endMs,
        score: r.score,
        videoTitle: r.videoTitle || r.canonicalUrl,
      })),
      includeGeneralKnowledge: input.includeGeneralKnowledge,
    });

    const citations: LibraryCitationDto[] = [];
    for (const cit of grounded.citations) {
      const meta = chunkMeta.get(cit.chunkId);
      if (!meta) continue;
      citations.push({
        chunkId: cit.chunkId,
        videoId: meta.videoId,
        videoTitle: meta.videoTitle || meta.canonicalUrl,
        sourcePlatform: meta.sourcePlatform,
        startMs: cit.startMs,
        endMs: cit.endMs,
        excerpt: cit.excerpt,
      });
    }

    await this.usageService.recordUsage({
      userId,
      videoId: null,
      operation: 'chat_answer',
      provider: grounded.provider,
      model: grounded.model,
      inputUnits: grounded.usage.inputTokens + embedded.usage.inputTokens,
      outputUnits: grounded.usage.outputTokens,
      estimatedCost: grounded.usage.estimatedCostUsd + embedded.usage.estimatedCostUsd,
    });

    return {
      answer: grounded.answer,
      generalKnowledgeNote: grounded.generalKnowledgeNote,
      insufficientEvidence: grounded.insufficientEvidence,
      citations,
      matchedVideosCount: matchedVideoIds.size,
      mode: input.mode,
      model: grounded.model,
    };
  }
}

