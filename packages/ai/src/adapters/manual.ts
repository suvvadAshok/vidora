import type {
  RawTranscriptSegment,
  TranscriptFetchResult,
  VideoMetadataResult,
  VideoSourceAdapter,
  VideoSourceContext,
} from '../types.js';

/**
 * Splits user-supplied captions, transcripts, or topic notes into sequential segments
 * with synthetic reading-pace timestamps (~150 wpm = 400ms/word) so Vidora's chunker,
 * embeddings, summaries, and citation grounding work uniformly.
 */
export function buildSegmentsFromManualText(
  rawText: string,
  language = 'en',
): RawTranscriptSegment[] {
  const cleaned = rawText.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  const blocks = cleaned
    .split(/\n{2,}/)
    .map((b) => b.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const pieces: string[] = [];
  for (const block of blocks) {
    if (block.length <= 360) {
      pieces.push(block);
    } else {
      const sentences = block.split(/(?<=[.!?])\s+/).filter(Boolean);
      let current = '';
      for (const sentence of sentences) {
        if (current && current.length + sentence.length + 1 > 360) {
          pieces.push(current.trim());
          current = sentence;
        } else {
          current = current ? `${current} ${sentence}` : sentence;
        }
      }
      if (current.trim()) {
        pieces.push(current.trim());
      }
    }
  }

  const segments: RawTranscriptSegment[] = [];
  let cursorMs = 0;

  for (const text of pieces) {
    const words = Math.max(3, text.split(/\s+/).filter(Boolean).length);
    const durationMs = Math.max(2_000, words * 400);
    segments.push({
      text,
      startMs: cursorMs,
      endMs: cursorMs + durationMs,
      language,
    });
    cursorMs += durationMs;
  }

  return segments;
}

export class ManualTextSourceAdapter implements VideoSourceAdapter {
  readonly platform = 'manual' as const;
  readonly providerName = 'manual-text';

  async fetchMetadata(ctx: VideoSourceContext): Promise<VideoMetadataResult> {
    const segments = buildSegmentsFromManualText(
      ctx.sourceText ?? '',
      ctx.preferredLanguage ?? 'en',
    );
    const lastEndMs = segments[segments.length - 1]?.endMs ?? 0;

    return {
      title: ctx.title?.trim() || 'Saved Notes & Transcript',
      description: ctx.canonicalUrl.startsWith('http')
        ? `Reference link: ${ctx.canonicalUrl}`
        : 'Manually submitted transcript or learning notes',
      thumbnailUrl: null,
      durationSeconds: lastEndMs > 0 ? Math.ceil(lastEndMs / 1000) : null,
      language: ctx.preferredLanguage ?? 'en',
      authorName: null,
    };
  }

  async fetchTranscript(ctx: VideoSourceContext): Promise<TranscriptFetchResult> {
    const language = ctx.preferredLanguage ?? 'en';
    const segments = buildSegmentsFromManualText(ctx.sourceText ?? '', language);

    if (segments.length === 0) {
      return {
        available: false,
        code: 'NO_TRANSCRIPT',
        message: 'No text content was provided to process.',
      };
    }

    return {
      available: true,
      sourceType: 'manual_text',
      provider: this.providerName,
      language,
      segments,
    };
  }
}

