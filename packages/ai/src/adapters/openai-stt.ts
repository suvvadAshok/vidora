import fs from 'node:fs/promises';
import path from 'node:path';
import type { RawTranscriptSegment, SttProvider, SttTranscriptionResult } from '../types.js';

interface WhisperSegment {
  start?: number;
  end?: number;
  text?: string;
}

interface WhisperVerboseResponse {
  language?: string;
  duration?: number;
  text?: string;
  segments?: WhisperSegment[];
}

const EXT_TO_MIME: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.mov': 'video/quicktime',
};

export class OpenAiSttProvider implements SttProvider {
  readonly name = 'openai';
  readonly model: string;
  private readonly apiKey: string;

  constructor(apiKey: string, model = 'whisper-1') {
    this.apiKey = apiKey;
    this.model = model;
  }

  async transcribeAudioFile(input: {
    filePath: string;
    language?: string;
  }): Promise<SttTranscriptionResult> {
    const fileBuffer = await fs.readFile(input.filePath);
    const fileName = path.basename(input.filePath);
    const ext = path.extname(fileName).toLowerCase();
    const mimeType = EXT_TO_MIME[ext] ?? 'application/octet-stream';

    const form = new FormData();
    form.append('file', new Blob([fileBuffer], { type: mimeType }), fileName);
    form.append('model', this.model);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    if (input.language && input.language.length === 2) {
      form.append('language', input.language);
    }

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: form,
      signal: AbortSignal.timeout(180_000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`OpenAI STT error (${res.status}): ${errBody.slice(0, 300)}`);
    }

    const data = (await res.json()) as WhisperVerboseResponse;
    const language = data.language ?? input.language ?? 'en';
    const durationSeconds =
      typeof data.duration === 'number' && Number.isFinite(data.duration)
        ? Math.ceil(data.duration)
        : null;

    const segments: RawTranscriptSegment[] = [];
    for (const seg of data.segments ?? []) {
      const text = (seg.text ?? '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const startMs = Math.max(0, Math.round((seg.start ?? 0) * 1000));
      const endMs = Math.max(startMs + 500, Math.round((seg.end ?? (seg.start ?? 0) + 2) * 1000));
      segments.push({ text, startMs, endMs, language });
    }

    if (segments.length === 0 && data.text?.trim()) {
      segments.push({
        text: data.text.trim(),
        startMs: 0,
        endMs: (durationSeconds ?? 10) * 1000,
        language,
      });
    }

    // Whisper pricing: ~$0.006 per minute
    const estimatedCostUsd = durationSeconds
      ? Number(((durationSeconds / 60) * 0.006).toFixed(6))
      : 0;

    return {
      language,
      durationSeconds,
      segments,
      provider: this.name,
      model: this.model,
      estimatedCostUsd,
    };
  }
}

