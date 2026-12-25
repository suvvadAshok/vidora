import { z } from 'zod';

export const VideoStatusSchema = z.enum([
  'queued',
  'processing',
  'ready',
  'no_transcript',
  'unsupported',
  'failed',
]);
export type VideoStatus = z.infer<typeof VideoStatusSchema>;

export const ProcessingStageSchema = z.enum([
  'queued',
  'metadata',
  'transcript',
  'chunking',
  'embedding',
  'summarizing',
  'ready',
  'failed',
]);
export type ProcessingStage = z.infer<typeof ProcessingStageSchema>;

export const TeachingModeSchema = z.enum([
  'teacher',
  'friend',
  'beginner',
  'technical_mentor',
]);
export type TeachingMode = z.infer<typeof TeachingModeSchema>;

export const SummaryTypeSchema = z.enum(['quick', 'detailed', 'takeaways', 'terminology']);
export type SummaryType = z.infer<typeof SummaryTypeSchema>;

export const TranscriptSourceTypeSchema = z.enum([
  'youtube_captions',
  'user_upload_stt',
  'manual_text',
  'mock_captions',
]);
export type TranscriptSourceType = z.infer<typeof TranscriptSourceTypeSchema>;

export const ALLOWED_UPLOAD_MIME_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/webm',
] as const;

// Auth
export const RegisterRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(120),
  preferredLanguage: z.string().trim().min(2).max(16).default('en'),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const UpdateProfileRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  preferredLanguage: z.string().trim().min(2).max(16).optional(),
});
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

export const UserProfileSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  preferredLanguage: z.string(),
  createdAt: z.string(),
});
export type UserProfile = z.infer<typeof UserProfileSchema>;

// Videos
export const SubmitVideoRequestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});
export type SubmitVideoRequest = z.infer<typeof SubmitVideoRequestSchema>;

export const SubmitManualSourceRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  sourceUrl: z
    .string()
    .trim()
    .max(2048)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  text: z.string().trim().min(20).max(200_000),
  language: z.string().trim().min(2).max(16).optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});
export type SubmitManualSourceRequest = z.infer<typeof SubmitManualSourceRequestSchema>;

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
  status: VideoStatusSchema.optional(),
  favoritesOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const ToggleFavoriteRequestSchema = z.object({
  isFavorite: z.boolean(),
});
export type ToggleFavoriteRequest = z.infer<typeof ToggleFavoriteRequestSchema>;

export const VideoItemSchema = z.object({
  id: z.string().uuid(),
  sourcePlatform: z.string(),
  sourceVideoId: z.string(),
  canonicalUrl: z.string(),
  embedUrl: z.string().nullable(),
  mediaUrl: z.string().nullable(),
  mediaMimeType: z.string().nullable(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  durationSeconds: z.number().int().nullable(),
  language: z.string().nullable(),
  status: VideoStatusSchema,
  stage: ProcessingStageSchema,
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  isFavorite: z.boolean(),
  expiresAt: z.string().nullable(),
  hasTranscript: z.boolean(),
  hasSummary: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type VideoItem = z.infer<typeof VideoItemSchema>;

export const VideoStatusResponseSchema = z.object({
  videoId: z.string().uuid(),
  status: VideoStatusSchema,
  stage: ProcessingStageSchema,
  stageLabel: z.string(),
  retryable: z.boolean(),
  attempts: z.number().int(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  updatedAt: z.string(),
});
export type VideoStatusResponse = z.infer<typeof VideoStatusResponseSchema>;

// Summary & Chapters
export const ChapterSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().min(1).max(200),
  startMs: z.number().int().min(0),
  endMs: z.number().int().min(0),
  summary: z.string().min(1).max(1000),
  sequence: z.number().int().min(0),
});
export type ChapterDto = z.infer<typeof ChapterSchema>;

export const TerminologyItemSchema = z.object({
  term: z.string().min(1).max(120),
  definition: z.string().min(1).max(500),
});
export type TerminologyItemDto = z.infer<typeof TerminologyItemSchema>;

export const StructuredSummaryOutputSchema = z.object({
  quickSummary: z.string().min(1),
  detailedSummary: z.array(
    z.object({
      heading: z.string().min(1),
      body: z.string().min(1),
    }),
  ),
  keyTakeaways: z.array(z.string().min(1)).min(1),
  terminology: z.array(TerminologyItemSchema),
  chapters: z.array(
    z.object({
      title: z.string().min(1),
      startMs: z.number().int().min(0),
      endMs: z.number().int().min(0),
      summary: z.string().min(1),
    }),
  ),
});
export type StructuredSummaryOutput = z.infer<typeof StructuredSummaryOutputSchema>;

export const VideoSummaryResponseSchema = z.object({
  videoId: z.string().uuid(),
  quickSummary: z.string().nullable(),
  detailedSummary: z.array(z.object({ heading: z.string(), body: z.string() })),
  keyTakeaways: z.array(z.string()),
  terminology: z.array(TerminologyItemSchema),
  chapters: z.array(ChapterSchema),
  model: z.string().nullable(),
  promptVersion: z.string().nullable(),
  generatedAt: z.string().nullable(),
});
export type VideoSummaryResponse = z.infer<typeof VideoSummaryResponseSchema>;

// Transcript
export const TranscriptSegmentSchema = z.object({
  id: z.string().uuid(),
  sequence: z.number().int(),
  text: z.string(),
  startMs: z.number().int(),
  endMs: z.number().int(),
  tokenCount: z.number().int(),
});
export type TranscriptSegmentDto = z.infer<typeof TranscriptSegmentSchema>;

export const TranscriptResponseSchema = z.object({
  videoId: z.string().uuid(),
  available: z.boolean(),
  sourceType: z.string().nullable(),
  provider: z.string().nullable(),
  language: z.string().nullable(),
  totalSegments: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  segments: z.array(TranscriptSegmentSchema),
});
export type TranscriptResponse = z.infer<typeof TranscriptResponseSchema>;

// Chat & Citations
export const CitationSchema = z.object({
  chunkId: z.string().uuid(),
  startMs: z.number().int().min(0),
  endMs: z.number().int().min(0),
  excerpt: z.string().min(1).max(400),
});
export type CitationDto = z.infer<typeof CitationSchema>;

export const ChatRequestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  mode: TeachingModeSchema.default('teacher'),
  conversationId: z.string().uuid().optional(),
  includeGeneralKnowledge: z.boolean().default(true),
});
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

export const ChatMessageSchema = z.object({
  id: z.string().uuid(),
  conversationId: z.string().uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  generalKnowledgeNote: z.string().nullable().optional(),
  insufficientEvidence: z.boolean().optional(),
  citations: z.array(CitationSchema),
  mode: TeachingModeSchema.nullable().optional(),
  model: z.string().nullable().optional(),
  createdAt: z.string(),
});
export type ChatMessageDto = z.infer<typeof ChatMessageSchema>;

// Notes
export const CreateNoteRequestSchema = z.object({
  content: z.string().trim().min(1).max(4000),
  sourceStartMs: z.number().int().min(0).nullable().optional(),
  sourceEndMs: z.number().int().min(0).nullable().optional(),
});
export type CreateNoteRequest = z.infer<typeof CreateNoteRequestSchema>;

export const LearningNoteSchema = z.object({
  id: z.string().uuid(),
  videoId: z.string().uuid(),
  content: z.string(),
  sourceStartMs: z.number().int().nullable(),
  sourceEndMs: z.number().int().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LearningNoteDto = z.infer<typeof LearningNoteSchema>;

// Audio (TTS)
export const GenerateAudioRequestSchema = z.object({
  text: z.string().trim().min(1).max(4000),
  voice: z.string().trim().min(1).max(64).default('alloy'),
  language: z.string().trim().min(2).max(16).default('en'),
  messageId: z.string().uuid().optional(),
});
export type GenerateAudioRequest = z.infer<typeof GenerateAudioRequestSchema>;

export const AudioAssetResponseSchema = z.object({
  id: z.string().uuid(),
  videoId: z.string().uuid(),
  messageId: z.string().uuid().nullable(),
  provider: z.string(),
  voice: z.string(),
  status: z.enum(['ready', 'processing', 'failed']),
  playbackUrl: z.string(),
  expiresAt: z.string(),
  cached: z.boolean(),
});
export type AudioAssetResponse = z.infer<typeof AudioAssetResponseSchema>;

// Usage
export const UsageSummarySchema = z.object({
  dailyVideosUsed: z.number().int(),
  dailyVideosLimit: z.number().int(),
  dailyChatUsed: z.number().int(),
  dailyChatLimit: z.number().int(),
  dailyTtsUsed: z.number().int(),
  dailyTtsLimit: z.number().int(),
  totalEstimatedCostUsd: z.number(),
});
export type UsageSummary = z.infer<typeof UsageSummarySchema>;

// Library-Wide Search & Cross-Video Chat
export const LibrarySearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(500),
  limit: z.coerce.number().int().min(1).max(30).default(10),
  sourcePlatform: z.enum(['youtube', 'upload', 'manual']).optional(),
  favoritesOnly: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .optional(),
});
export type LibrarySearchQuery = z.infer<typeof LibrarySearchQuerySchema>;

export const LibrarySearchHitSchema = z.object({
  chunkId: z.string().uuid(),
  videoId: z.string().uuid(),
  videoTitle: z.string(),
  sourcePlatform: z.string(),
  canonicalUrl: z.string(),
  startMs: z.number().int().min(0),
  endMs: z.number().int().min(0),
  text: z.string(),
  score: z.number(),
});
export type LibrarySearchHit = z.infer<typeof LibrarySearchHitSchema>;

export const LibraryChatRequestSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  mode: TeachingModeSchema.default('teacher'),
  sourcePlatform: z.enum(['youtube', 'upload', 'manual']).optional(),
  favoritesOnly: z.boolean().optional(),
  includeGeneralKnowledge: z.boolean().default(true),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(4000),
      }),
    )
    .max(10)
    .optional()
    .default([]),
});
export type LibraryChatRequest = z.infer<typeof LibraryChatRequestSchema>;

export const LibraryCitationSchema = z.object({
  chunkId: z.string().uuid(),
  videoId: z.string().uuid(),
  videoTitle: z.string(),
  sourcePlatform: z.string(),
  startMs: z.number().int().min(0),
  endMs: z.number().int().min(0),
  excerpt: z.string(),
});
export type LibraryCitationDto = z.infer<typeof LibraryCitationSchema>;

export const LibraryChatResponseSchema = z.object({
  answer: z.string(),
  generalKnowledgeNote: z.string().nullable(),
  insufficientEvidence: z.boolean(),
  citations: z.array(LibraryCitationSchema),
  matchedVideosCount: z.number().int(),
  mode: TeachingModeSchema,
  model: z.string(),
});
export type LibraryChatResponse = z.infer<typeof LibraryChatResponseSchema>;

