import type { RawTranscriptSegment, SemanticChunk } from './types.js';

export interface NormalizationResult {
  ok: true;
  segments: RawTranscriptSegment[];
  fullText: string;
  wordCount: number;
}

export interface NormalizationFailure {
  ok: false;
  code: 'NO_TRANSCRIPT';
  message: string;
}

const NOISE_BRACKETS_REGEX = /\[(?:music|applause|laughter|inaudible|silence)\]/gi;
const MULTISPACE_REGEX = /\s+/g;

export function estimateTokenCount(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words * 1.33));
}

export function normalizeTranscriptSegments(
  rawSegments: RawTranscriptSegment[],
): NormalizationResult | NormalizationFailure {
  const cleaned: RawTranscriptSegment[] = [];

  for (const seg of rawSegments) {
    const text = seg.text
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(NOISE_BRACKETS_REGEX, ' ')
      .replace(MULTISPACE_REGEX, ' ')
      .trim();

    if (!text) continue;

    const startMs = Math.max(0, Math.floor(Number.isFinite(seg.startMs) ? seg.startMs : 0));
    const endMs = Math.max(
      startMs,
      Math.floor(Number.isFinite(seg.endMs) ? seg.endMs : startMs + 1000),
    );

    cleaned.push({
      text,
      startMs,
      endMs,
      language: seg.language,
      speaker: seg.speaker,
    });
  }

  cleaned.sort((a, b) => a.startMs - b.startMs);

  const fullText = cleaned.map((s) => s.text).join(' ').trim();
  const wordCount = fullText ? fullText.split(/\s+/).length : 0;

  if (cleaned.length === 0 || wordCount < 15) {
    return {
      ok: false,
      code: 'NO_TRANSCRIPT',
      message:
        'Transcript is empty or too short to generate reliable summaries and grounded answers.',
    };
  }

  return {
    ok: true,
    segments: cleaned,
    fullText,
    wordCount,
  };
}

/**
 * Groups normalized transcript segments into semantic chunks preserving start/end timestamps
 * and bounded overlap so retrieval maintains context across sentence boundaries.
 */
export function buildSemanticChunks(
  segments: RawTranscriptSegment[],
  options: { targetTokens?: number; maxTokens?: number; overlapSegments?: number } = {},
): SemanticChunk[] {
  const targetTokens = options.targetTokens ?? 180;
  const maxTokens = options.maxTokens ?? 260;
  const overlapSegments = options.overlapSegments ?? 1;

  if (segments.length === 0) return [];

  const chunks: SemanticChunk[] = [];
  let cursor = 0;
  let sequence = 0;

  while (cursor < segments.length) {
    const group: RawTranscriptSegment[] = [];
    let tokens = 0;
    let idx = cursor;

    while (idx < segments.length) {
      const seg = segments[idx]!;
      const segTokens = estimateTokenCount(seg.text);

      if (group.length > 0 && tokens + segTokens > maxTokens) {
        break;
      }

      group.push(seg);
      tokens += segTokens;
      idx += 1;

      const endsSentence = /[.!?]["']?$/.test(seg.text);
      if (tokens >= targetTokens && endsSentence) {
        break;
      }
    }

    const first = group[0]!;
    const last = group[group.length - 1]!;
    const combinedText = group.map((s) => s.text).join(' ').trim();

    chunks.push({
      sequence,
      text: combinedText,
      startMs: first.startMs,
      endMs: Math.max(first.startMs, last.endMs),
      tokenCount: estimateTokenCount(combinedText),
    });

    sequence += 1;

    if (idx >= segments.length) {
      break;
    }

    const nextCursor = Math.max(cursor + 1, idx - overlapSegments);
    cursor = nextCursor;
  }

  return chunks;
}

