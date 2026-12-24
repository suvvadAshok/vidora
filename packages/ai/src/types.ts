import type {
  CitationDto,
  StructuredSummaryOutput,
  TeachingMode,
  TranscriptSourceType,
} from '@vidora/contracts';

export interface RawTranscriptSegment {
  text: string;
  startMs: number;
  endMs: number;
  language?: string;
  speaker?: string;
}

export interface SemanticChunk {
  sequence: number;
  text: string;
  startMs: number;
  endMs: number;
  tokenCount: number;
}

export interface RetrievedChunk {
  id: string;
  sequence: number;
  text: string;
  startMs: number;
  endMs: number;
  score: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

export interface SummaryGenerationResult {
  summary: StructuredSummaryOutput;
  model: string;
  provider: string;
  promptVersion: string;
  usage: TokenUsage;
}

export interface GroundedChatInput {
  videoTitle: string;
  question: string;
  mode: TeachingMode;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  chunks: RetrievedChunk[];
  includeGeneralKnowledge: boolean;
}

export interface GroundedChatResult {
  answer: string;
  generalKnowledgeNote: string | null;
  insufficientEvidence: boolean;
  citations: CitationDto[];
  model: string;
  provider: string;
  promptVersion: string;
  usage: TokenUsage;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  generateSummary(input: {
    videoTitle: string;
    durationSeconds: number | null;
    chunks: Array<{ sequence: number; text: string; startMs: number; endMs: number }>;
  }): Promise<SummaryGenerationResult>;
  answerGroundedQuestion(input: GroundedChatInput): Promise<GroundedChatResult>;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  readonly version: string;
  readonly dimensions: number;
  embedTexts(texts: string[]): Promise<{
    embeddings: number[][];
    usage: TokenUsage;
  }>;
}

export interface TtsProvider {
  readonly name: string;
  readonly model: string;
  synthesize(input: {
    text: string;
    voice: string;
    language: string;
  }): Promise<{
    audioBuffer: Buffer;
    contentType: string;
    durationSeconds: number;
    estimatedCostUsd: number;
  }>;
}

export interface VideoMetadataResult {
  title: string;
  description: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  language: string | null;
  authorName: string | null;
}

export type TranscriptFetchResult =
  | {
      available: true;
      sourceType: TranscriptSourceType;
      provider: string;
      language: string;
      segments: RawTranscriptSegment[];
    }
  | {
      available: false;
      code: 'NO_TRANSCRIPT' | 'PRIVATE_OR_RESTRICTED' | 'UNSUPPORTED_URL';
      message: string;
    };

export interface VideoSourceAdapter {
  readonly platform: 'youtube';
  readonly providerName: string;
  fetchMetadata(sourceVideoId: string, canonicalUrl: string): Promise<VideoMetadataResult>;
  fetchTranscript(
    sourceVideoId: string,
    preferredLanguage?: string,
  ): Promise<TranscriptFetchResult>;
}

