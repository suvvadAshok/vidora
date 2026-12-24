import { StructuredSummaryOutputSchema } from '@vidora/contracts';
import { z } from 'zod';
import {
  CHAT_PROMPT_VERSION,
  SUMMARY_PROMPT_VERSION,
  buildGroundedChatPrompt,
  buildSummaryPrompt,
  sanitizeSummaryChapters,
  validateCitations,
} from '../prompts.js';
import type {
  EmbeddingProvider,
  GroundedChatInput,
  GroundedChatResult,
  LlmProvider,
  SummaryGenerationResult,
  TtsProvider,
} from '../types.js';

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  maxAttempts = 3,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) {
        return res;
      }
      lastError = new Error(`OpenAI HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    if (attempt < maxAttempts) {
      const backoffMs = 400 * 2 ** (attempt - 1) + Math.floor(Math.random() * 200);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Provider request failed');
}

const RawChatJsonSchema = z.object({
  answer: z.string().min(1),
  insufficientEvidence: z.boolean().default(false),
  generalKnowledgeNote: z.string().nullable().optional().default(null),
  citations: z
    .array(
      z.object({
        chunkId: z.string(),
        startMs: z.number().optional(),
        endMs: z.number().optional(),
        excerpt: z.string().optional(),
      }),
    )
    .default([]),
});

export class OpenAiLlmProvider implements LlmProvider {
  readonly name = 'openai';
  readonly model: string;
  private readonly apiKey: string;

  constructor(apiKey: string, model = 'gpt-4o-mini') {
    this.apiKey = apiKey;
    this.model = model;
  }

  private async callJsonCompletion(system: string, user: string) {
    const res = await fetchWithRetry('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        response_format: { type: 'json_object' },
        temperature: 0.2,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI chat completion failed with status ${res.status}`);
    }

    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const content = body.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('OpenAI returned an empty completion');
    }

    const inputTokens = body.usage?.prompt_tokens ?? 0;
    const outputTokens = body.usage?.completion_tokens ?? 0;
    const estimatedCostUsd = Number(
      ((inputTokens / 1_000_000) * 0.15 + (outputTokens / 1_000_000) * 0.6).toFixed(6),
    );

    return { content, usage: { inputTokens, outputTokens, estimatedCostUsd } };
  }

  async generateSummary(input: {
    videoTitle: string;
    durationSeconds: number | null;
    chunks: Array<{ sequence: number; text: string; startMs: number; endMs: number }>;
  }): Promise<SummaryGenerationResult> {
    const prompt = buildSummaryPrompt(input);
    const { content, usage } = await this.callJsonCompletion(prompt.system, prompt.user);
    const parsed = StructuredSummaryOutputSchema.parse(JSON.parse(content));
    const maxMs =
      input.durationSeconds !== null
        ? input.durationSeconds * 1000
        : (input.chunks[input.chunks.length - 1]?.endMs ?? 60_000);

    return {
      summary: sanitizeSummaryChapters(parsed, maxMs),
      model: this.model,
      provider: this.name,
      promptVersion: SUMMARY_PROMPT_VERSION,
      usage,
    };
  }

  async answerGroundedQuestion(input: GroundedChatInput): Promise<GroundedChatResult> {
    const prompt = buildGroundedChatPrompt(input);
    const { content, usage } = await this.callJsonCompletion(prompt.system, prompt.user);
    const parsed = RawChatJsonSchema.parse(JSON.parse(content));
    const validatedCitations = validateCitations(parsed.citations, input.chunks);

    return {
      answer: parsed.answer,
      generalKnowledgeNote: input.includeGeneralKnowledge ? parsed.generalKnowledgeNote : null,
      insufficientEvidence: parsed.insufficientEvidence || validatedCitations.length === 0,
      citations: validatedCitations,
      model: this.model,
      provider: this.name,
      promptVersion: CHAT_PROMPT_VERSION,
      usage,
    };
  }
}

export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'openai';
  readonly model: string;
  readonly version = 'v1';
  readonly dimensions: number;
  private readonly apiKey: string;

  constructor(apiKey: string, model = 'text-embedding-3-small', dimensions = 1536) {
    this.apiKey = apiKey;
    this.model = model;
    this.dimensions = dimensions;
  }

  async embedTexts(texts: string[]) {
    const res = await fetchWithRetry('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        input: texts,
        dimensions: this.dimensions,
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI embeddings failed with status ${res.status}`);
    }

    const body = (await res.json()) as {
      data: Array<{ embedding: number[]; index: number }>;
      usage?: { prompt_tokens?: number };
    };

    const sorted = [...body.data].sort((a, b) => a.index - b.index);
    const inputTokens = body.usage?.prompt_tokens ?? 0;
    const estimatedCostUsd = Number(((inputTokens / 1_000_000) * 0.02).toFixed(6));

    return {
      embeddings: sorted.map((d) => d.embedding),
      usage: { inputTokens, outputTokens: 0, estimatedCostUsd },
    };
  }
}

export class OpenAiTtsProvider implements TtsProvider {
  readonly name = 'openai';
  readonly model = 'tts-1';
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async synthesize(input: { text: string; voice: string; language: string }) {
    const res = await fetchWithRetry('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.model,
        voice: input.voice,
        input: input.text,
        response_format: 'mp3',
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI TTS failed with status ${res.status}`);
    }

    const arrayBuffer = await res.arrayBuffer();
    const audioBuffer = Buffer.from(arrayBuffer);
    const estimatedCostUsd = Number(((input.text.length / 1_000_000) * 15).toFixed(6));
    const durationSeconds = Math.max(1, Math.ceil(input.text.length / 14));

    return {
      audioBuffer,
      contentType: 'audio/mpeg',
      durationSeconds,
      estimatedCostUsd,
    };
  }
}

