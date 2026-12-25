import type {
  CitationDto,
  StructuredSummaryOutput,
  SupportedPlatform,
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
  videoTitle?: string;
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

export interface SttTranscriptionResult {
  language: string;
  durationSeconds: number | null;
  segments: RawTranscriptSegment[];
  provider: string;
  model: string;
  estimatedCostUsd: number;
}

export interface SttProvider {
  readonly name: string;
  readonly model: string;
  transcribeAudioFile(input: {
    filePath: string;
    language?: string;
  }): Promise<SttTranscriptionResult>;
}

export interface VideoSourceContext {
  videoId: string;
  sourcePlatform: SupportedPlatform;
  sourceVideoId: string;
  canonicalUrl: string;
  title?: string | null;
  mediaStorageKey?: string | null;
  mediaMimeType?: string | null;
  sourceText?: string | null;
  preferredLanguage?: string;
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
      sttUsage?: {
        durationSeconds: number | null;
        estimatedCostUsd: number;
        model: string;
      };
    }
  | {
      available: false;
      code: 'NO_TRANSCRIPT' | 'PRIVATE_OR_RESTRICTED' | 'UNSUPPORTED_URL';
      message: string;
    };

export interface VideoSourceAdapter {
  readonly platform: SupportedPlatform;
  readonly providerName: string;
  fetchMetadata(ctx: VideoSourceContext): Promise<VideoMetadataResult>;
  fetchTranscript(ctx: VideoSourceContext): Promise<TranscriptFetchResult>;
}

