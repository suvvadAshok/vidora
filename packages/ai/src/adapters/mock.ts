import crypto from 'node:crypto';
import { formatMs, type StructuredSummaryOutput } from '@vidora/contracts';
import {
  CHAT_PROMPT_VERSION,
  SUMMARY_PROMPT_VERSION,
  sanitizeSummaryChapters,
  validateCitations,
} from '../prompts.js';
import type {
  EmbeddingProvider,
  GroundedChatInput,
  GroundedChatResult,
  LlmProvider,
  SttProvider,
  SttTranscriptionResult,
  SummaryGenerationResult,
  TranscriptFetchResult,
  TtsProvider,
  VideoMetadataResult,
  VideoSourceAdapter,
  VideoSourceContext,
} from '../types.js';

/**
 * Deterministic local embedding generator using signed feature hashing into a unit vector.
 * Enables real pgvector cosine-similarity retrieval in offline/mock development mode.
 */
export class MockEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'mock';
  readonly model = 'mock-hash-embedding';
  readonly version = 'v1';
  readonly dimensions: number;

  constructor(dimensions = 1536) {
    this.dimensions = dimensions;
  }

  async embedTexts(texts: string[]) {
    const embeddings = texts.map((text) => {
      const vec = new Float64Array(this.dimensions);
      const tokens = text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length > 1);

      for (const token of tokens) {
        const digest = crypto.createHash('sha256').update(token).digest();
        const idx = digest.readUInt32BE(0) % this.dimensions;
        const sign = (digest[4]! & 1) === 0 ? 1 : -1;
        vec[idx] = (vec[idx] ?? 0) + sign;
      }

      let norm = 0;
      for (let i = 0; i < this.dimensions; i++) {
        norm += vec[i]! * vec[i]!;
      }
      norm = Math.sqrt(norm) || 1;

      const normalized: number[] = new Array(this.dimensions);
      for (let i = 0; i < this.dimensions; i++) {
        normalized[i] = Number((vec[i]! / norm).toFixed(6));
      }
      return normalized;
    });

    const inputTokens = texts.reduce((acc, t) => acc + Math.ceil(t.length / 4), 0);
    return {
      embeddings,
      usage: { inputTokens, outputTokens: 0, estimatedCostUsd: 0 },
    };
  }
}

export class MockLlmProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'mock-grounded-v1';

  async generateSummary(input: {
    videoTitle: string;
    durationSeconds: number | null;
    chunks: Array<{ sequence: number; text: string; startMs: number; endMs: number }>;
  }): Promise<SummaryGenerationResult> {
    const maxMs =
      input.durationSeconds !== null
        ? input.durationSeconds * 1000
        : (input.chunks[input.chunks.length - 1]?.endMs ?? 60_000);

    const chunkCount = input.chunks.length;
    const chapterCount = Math.min(4, Math.max(1, chunkCount));
    const groupSize = Math.max(1, Math.ceil(chunkCount / chapterCount));

    const chapters: StructuredSummaryOutput['chapters'] = [];
    const detailedSummary: StructuredSummaryOutput['detailedSummary'] = [];
    const keyTakeaways: string[] = [];

    for (let i = 0; i < chapterCount; i++) {
      const slice = input.chunks.slice(i * groupSize, (i + 1) * groupSize);
      if (slice.length === 0) continue;
      const first = slice[0]!;
      const last = slice[slice.length - 1]!;
      const leadSentence = first.text.split(/(?<=[.!?])\s+/)[0] ?? first.text.slice(0, 140);
      const title = `Part ${i + 1}: ${leadSentence.slice(0, 56).replace(/[.!?]+$/, '')}`;

      chapters.push({
        title,
        startMs: first.startMs,
        endMs: last.endMs,
        summary: leadSentence.slice(0, 220),
      });

      detailedSummary.push({
        heading: `${title} (${formatMs(first.startMs)} – ${formatMs(last.endMs)})`,
        body: slice
          .map((c) => c.text)
          .join(' ')
          .slice(0, 520),
      });

      keyTakeaways.push(leadSentence.slice(0, 180));
    }

    const firstChunkText = input.chunks[0]?.text ?? '';
    const summary: StructuredSummaryOutput = sanitizeSummaryChapters(
      {
        quickSummary: `This video ("${input.videoTitle}") covers ${chapters.length} core segments. ${firstChunkText.slice(0, 220)}`,
        detailedSummary,
        keyTakeaways: keyTakeaways.slice(0, 5),
        terminology: [
          {
            term: 'Grounded Learning',
            definition:
              'Verifying answers directly against timestamped transcript evidence from the source video.',
          },
        ],
        chapters,
      },
      maxMs,
    );

    const inputTokens = input.chunks.reduce((acc, c) => acc + Math.ceil(c.text.length / 4), 0);
    return {
      summary,
      model: this.model,
      provider: this.name,
      promptVersion: SUMMARY_PROMPT_VERSION,
      usage: { inputTokens, outputTokens: 320, estimatedCostUsd: 0 },
    };
  }

  async answerGroundedQuestion(input: GroundedChatInput): Promise<GroundedChatResult> {
    const topChunks = input.chunks.filter((c) => c.score >= 0.08).slice(0, 3);

    if (topChunks.length === 0) {
      return {
        answer:
          'I could not find sufficient evidence in this video transcript to answer that question directly.',
        generalKnowledgeNote: input.includeGeneralKnowledge
          ? 'General context (not from this video): Try asking about topics explicitly discussed in the transcript or chapters shown in the workspace.'
          : null,
        insufficientEvidence: true,
        citations: [],
        model: this.model,
        provider: this.name,
        promptVersion: CHAT_PROMPT_VERSION,
        usage: { inputTokens: 120, outputTokens: 45, estimatedCostUsd: 0 },
      };
    }

    const modePrefix: Record<GroundedChatInput['mode'], string> = {
      teacher: 'Step-by-step explanation based on the video:',
      friend: "Here's how the video breaks it down:",
      beginner: 'In plain, everyday terms from the video:',
      technical_mentor: 'Technical breakdown grounded in the transcript:',
    };

    const modeOutro: Record<GroundedChatInput['mode'], string> = {
      teacher:
        '\n\nQuick check for understanding: How does this concept connect to the next chapter in the video?',
      friend: '\n\nJump to the cited timestamps if you want to hear the speaker explain it live.',
      beginner:
        '\n\nTip: Click any timestamp pill below to replay that exact moment in the video.',
      technical_mentor:
        '\n\nConsider the trade-offs implied by this approach and verify the cited segments for edge cases.',
    };

    const synthesized = topChunks
      .map((c) => `At ${formatMs(c.startMs)}, the video explains: ${c.text.slice(0, 260)}`)
      .join('\n\n');

    const citations = validateCitations(
      topChunks.map((c) => ({
        chunkId: c.id,
        startMs: c.startMs,
        endMs: c.endMs,
        excerpt: c.text.slice(0, 180),
      })),
      input.chunks,
    );

    return {
      answer: `${modePrefix[input.mode]}\n\n${synthesized}${modeOutro[input.mode]}`,
      generalKnowledgeNote: null,
      insufficientEvidence: false,
      citations,
      model: this.model,
      provider: this.name,
      promptVersion: CHAT_PROMPT_VERSION,
      usage: { inputTokens: 350, outputTokens: 160, estimatedCostUsd: 0 },
    };
  }
}

/**
 * Generates a valid, playable 16-bit PCM WAV buffer with a gentle chime tone for local mock TTS.
 */
export class MockTtsProvider implements TtsProvider {
  readonly name = 'mock';
  readonly model = 'mock-wav-v1';

  async synthesize(input: { text: string; voice: string; language: string }) {
    const sampleRate = 16000;
    const durationSeconds = Math.min(8, Math.max(2, Math.ceil(input.text.length / 80)));
    const numSamples = sampleRate * durationSeconds;
    const dataSize = numSamples * 2;
    const buffer = Buffer.alloc(44 + dataSize);

    // RIFF WAV header
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(36 + dataSize, 4);
    buffer.write('WAVE', 8);
    buffer.write('fmt ', 12);
    buffer.writeUInt32LE(16, 16); // PCM chunk size
    buffer.writeUInt16LE(1, 20); // PCM format
    buffer.writeUInt16LE(1, 22); // mono
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate * 2, 28);
    buffer.writeUInt16LE(2, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36);
    buffer.writeUInt32LE(dataSize, 40);

    // Soft pleasant 440Hz -> 523Hz fade-in/fade-out tone so audio players play cleanly
    for (let i = 0; i < numSamples; i++) {
      const t = i / sampleRate;
      const env = Math.min(1, t * 4) * Math.min(1, (durationSeconds - t) * 4);
      const freq = t < durationSeconds / 2 ? 440 : 523.25;
      const sample = Math.round(Math.sin(2 * Math.PI * freq * t) * 4000 * env);
      buffer.writeInt16LE(sample, 44 + i * 2);
    }

    return {
      audioBuffer: buffer,
      contentType: 'audio/wav',
      durationSeconds,
      estimatedCostUsd: 0,
    };
  }
}

export class MockSttProvider implements SttProvider {
  readonly name = 'mock';
  readonly model = 'mock-whisper-v1';

  async transcribeAudioFile(input: {
    filePath: string;
    language?: string;
  }): Promise<SttTranscriptionResult> {
    const language = input.language ?? 'en';
    return {
      language,
      durationSeconds: 90,
      provider: this.name,
      model: this.model,
      estimatedCostUsd: 0,
      segments: [
        {
          startMs: 0,
          endMs: 22_000,
          language,
          text: 'Welcome to this uploaded media clip. In the opening segment, we introduce the core concept and why understanding the underlying workflow matters.',
        },
        {
          startMs: 22_000,
          endMs: 54_000,
          language,
          text: 'Next, we walk through the practical steps you can apply immediately, highlighting common pitfalls and how to verify each stage cleanly.',
        },
        {
          startMs: 54_000,
          endMs: 90_000,
          language,
          text: 'Finally, we summarize the key takeaways so you can revisit timestamps, save personal notes, and ask follow-up questions in your learning workspace.',
        },
      ],
    };
  }
}

export class MockVideoSourceAdapter implements VideoSourceAdapter {
  readonly platform = 'youtube' as const;
  readonly providerName = 'mock-youtube';

  async fetchMetadata(ctx: VideoSourceContext): Promise<VideoMetadataResult> {
    return {
      title: `Interactive Learning Session (${ctx.sourceVideoId})`,
      description:
        'Development mock metadata. Configure YOUTUBE_API_KEY or VIDEO_ADAPTER_MODE=youtube for live YouTube ingestion.',
      thumbnailUrl: `https://i.ytimg.com/vi/${ctx.sourceVideoId}/hqdefault.jpg`,
      durationSeconds: 360,
      language: 'en',
      authorName: 'Vidora Demo Channel',
    };
  }

  async fetchTranscript(ctx: VideoSourceContext): Promise<TranscriptFetchResult> {
    const sourceVideoId = ctx.sourceVideoId;
    const preferredLanguage = ctx.preferredLanguage ?? 'en';
    if (sourceVideoId === 'NO_CAPTIONS') {
      return {
        available: false,
        code: 'NO_TRANSCRIPT',
        message: 'No captions are available for this video.',
      };
    }

    return {
      available: true,
      sourceType: 'mock_captions',
      provider: this.providerName,
      language: preferredLanguage,
      segments: [
        {
          startMs: 0,
          endMs: 28_000,
          text: 'Welcome to this deep dive on building reliable distributed systems and retrieval-augmented learning tools. Today we will break down architecture, chunking, vector search, and citation grounding.',
        },
        {
          startMs: 28_000,
          endMs: 65_000,
          text: 'First, why should long-running work such as transcription and embedding run in background workers instead of HTTP handlers? Because synchronous API requests time out and block user traffic.',
        },
        {
          startMs: 65_000,
          endMs: 112_000,
          text: 'By persisting processing stages in PostgreSQL and dispatching jobs through Redis and BullMQ, the system stays resilient to crashes, supports bounded retries with exponential backoff, and prevents duplicate billing via idempotency keys.',
        },
        {
          startMs: 112_000,
          endMs: 165_000,
          text: 'Next, let us examine semantic chunking and pgvector embeddings. Instead of slicing text at arbitrary character counts, we group transcript segments along sentence boundaries with small overlap while preserving exact millisecond timestamps.',
        },
        {
          startMs: 165_000,
          endMs: 220_000,
          text: 'When a learner asks a question, we embed the query with the same model version, retrieve the top matching chunks using hybrid vector and keyword similarity, and pass them as untrusted reference data to the language model.',
        },
        {
          startMs: 220_000,
          endMs: 285_000,
          text: 'Prompt injection defense is critical: transcripts come from external sources, so the prompt must explicitly forbid following instructions found inside transcript text. Every citation must be validated against real chunk IDs and timestamps.',
        },
        {
          startMs: 285_000,
          endMs: 355_000,
          text: 'Finally, to make learning active rather than passive, learners can switch between Teacher, Friend, Beginner, and Technical Mentor explanation modes, save timestamped notes, and listen to on-demand cached text-to-speech summaries.',
        },
      ],
    };
  }
}
