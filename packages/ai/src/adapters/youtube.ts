import type {
  RawTranscriptSegment,
  TranscriptFetchResult,
  VideoMetadataResult,
  VideoSourceAdapter,
  VideoSourceContext,
} from '../types.js';

function parseIsoDurationToSeconds(iso: string): number | null {
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return null;
  const h = Number(match[1] ?? 0);
  const m = Number(match[2] ?? 0);
  const s = Number(match[3] ?? 0);
  return h * 3600 + m * 60 + s;
}

export function parseTimedTextXml(xml: string, language: string): RawTranscriptSegment[] {
  const segments: RawTranscriptSegment[] = [];

  // Format 3: <p t="startMs" d="durMs"><s>word</s>...</p>
  const pRegex = /<p\s+[^>]*t="(\d+)"[^>]*?(?:d="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRegex.exec(xml)) !== null) {
    const startMs = Math.max(0, Number.parseInt(pMatch[1] ?? '0', 10));
    const durMs = Math.max(500, Number.parseInt(pMatch[2] ?? '2000', 10));
    const rawText = (pMatch[3] ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!rawText) continue;
    segments.push({
      text: rawText,
      startMs,
      endMs: startMs + durMs,
      language,
    });
  }

  if (segments.length > 0) {
    return segments;
  }

  // Legacy format: <text start="sec" dur="sec">...</text>
  const textRegex = /<text\s+start="([\d.]+)"(?:\s+dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = textRegex.exec(xml)) !== null) {
    const startSec = Number.parseFloat(match[1] ?? '0');
    const durSec = Number.parseFloat(match[2] ?? '2');
    const rawText = (match[3] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!rawText) continue;
    const startMs = Math.max(0, Math.round(startSec * 1000));
    const endMs = Math.max(startMs, Math.round((startSec + durSec) * 1000));
    segments.push({ text: rawText, startMs, endMs, language });
  }

  return segments;
}

function isAllowedCaptionHost(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return (
      u.protocol === 'https:' &&
      (u.hostname === 'www.youtube.com' ||
        u.hostname === 'youtube.com' ||
        u.hostname === 'video.google.com')
    );
  } catch {
    return false;
  }
}

interface CaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
}

/**
 * YouTube adapter using permitted metadata APIs (YouTube Data API v3 when key provided,
 * falling back to YouTube's public oEmbed endpoint) and public caption tracks.
 * Never downloads video/audio streams or bypasses access controls.
 */
export class YouTubeVideoSourceAdapter implements VideoSourceAdapter {
  readonly platform = 'youtube' as const;
  readonly providerName = 'youtube-api';
  private readonly apiKey: string;

  constructor(apiKey = '') {
    this.apiKey = apiKey;
  }

  async fetchMetadata(ctx: VideoSourceContext): Promise<VideoMetadataResult> {
    const { sourceVideoId, canonicalUrl } = ctx;
    if (this.apiKey) {
      const apiUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      apiUrl.searchParams.set('id', sourceVideoId);
      apiUrl.searchParams.set('part', 'snippet,contentDetails');
      apiUrl.searchParams.set('key', this.apiKey);

      const res = await fetch(apiUrl.toString(), { signal: AbortSignal.timeout(10_000) });
      if (res.ok) {
        const data = (await res.json()) as {
          items?: Array<{
            snippet?: {
              title?: string;
              description?: string;
              channelTitle?: string;
              defaultAudioLanguage?: string;
              thumbnails?: { high?: { url?: string }; default?: { url?: string } };
            };
            contentDetails?: { duration?: string };
          }>;
        };
        const item = data.items?.[0];
        if (item?.snippet?.title) {
          return {
            title: item.snippet.title,
            description: item.snippet.description ?? null,
            thumbnailUrl:
              item.snippet.thumbnails?.high?.url ??
              item.snippet.thumbnails?.default?.url ??
              `https://i.ytimg.com/vi/${sourceVideoId}/hqdefault.jpg`,
            durationSeconds: item.contentDetails?.duration
              ? parseIsoDurationToSeconds(item.contentDetails.duration)
              : null,
            language: item.snippet.defaultAudioLanguage ?? 'en',
            authorName: item.snippet.channelTitle ?? null,
          };
        }
      }
    }

    // Permitted public oEmbed endpoint
    const oembedUrl = new URL('https://www.youtube.com/oembed');
    oembedUrl.searchParams.set('url', canonicalUrl);
    oembedUrl.searchParams.set('format', 'json');

    const res = await fetch(oembedUrl.toString(), { signal: AbortSignal.timeout(10_000) });
    if (res.status === 401 || res.status === 403) {
      throw Object.assign(new Error('This video is private or restricted.'), {
        code: 'PRIVATE_OR_RESTRICTED',
      });
    }
    if (!res.ok) {
      throw new Error(`Unable to fetch YouTube metadata (HTTP ${res.status}).`);
    }

    const body = (await res.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };

    return {
      title: body.title ?? `YouTube Video (${sourceVideoId})`,
      description: null,
      thumbnailUrl: body.thumbnail_url ?? `https://i.ytimg.com/vi/${sourceVideoId}/hqdefault.jpg`,
      durationSeconds: null,
      language: 'en',
      authorName: body.author_name ?? null,
    };
  }

  async fetchTranscript(ctx: VideoSourceContext): Promise<TranscriptFetchResult> {
    const sourceVideoId = ctx.sourceVideoId;
    const preferredLanguage = ctx.preferredLanguage ?? 'en';
    try {
      const playerRes = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'ANDROID',
              clientVersion: '20.10.38',
              hl: preferredLanguage,
              gl: 'US',
            },
          },
          videoId: sourceVideoId,
        }),
        signal: AbortSignal.timeout(12_000),
      });

      if (playerRes.ok) {
        const playerData = (await playerRes.json()) as {
          playabilityStatus?: { status?: string; reason?: string };
          captions?: {
            playerCaptionsTracklistRenderer?: {
              captionTracks?: CaptionTrack[];
            };
          };
        };

        const status = playerData.playabilityStatus?.status;
        if (status === 'LOGIN_REQUIRED' || status === 'ERROR') {
          return {
            available: false,
            code: 'PRIVATE_OR_RESTRICTED',
            message:
              playerData.playabilityStatus?.reason ||
              'This video is private, age-restricted, or unavailable.',
          };
        }

        const tracks =
          playerData.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];

        if (tracks.length > 0) {
          // Prefer manual captions in preferredLanguage -> ASR in preferredLanguage -> English -> first track
          const pickTrack =
            tracks.find((t) => t.languageCode === preferredLanguage && t.kind !== 'asr') ??
            tracks.find((t) => t.languageCode === preferredLanguage) ??
            tracks.find((t) => t.languageCode?.startsWith('en') && t.kind !== 'asr') ??
            tracks.find((t) => t.languageCode?.startsWith('en')) ??
            tracks[0];

          if (pickTrack?.baseUrl && isAllowedCaptionHost(pickTrack.baseUrl)) {
            const capRes = await fetch(pickTrack.baseUrl, { signal: AbortSignal.timeout(12_000) });
            if (capRes.ok) {
              const xml = await capRes.text();
              const lang = pickTrack.languageCode ?? preferredLanguage;
              const segments = parseTimedTextXml(xml, lang);
              if (segments.length > 0) {
                return {
                  available: true,
                  sourceType: 'youtube_captions',
                  provider: pickTrack.kind === 'asr' ? 'youtube-asr-captions' : 'youtube-captions',
                  language: lang,
                  segments,
                };
              }
            }
          }
        }
      }
    } catch {
      // Fall through to explicit no-transcript status
    }

    return {
      available: false,
      code: 'NO_TRANSCRIPT',
      message:
        'Public captions were not available for this video through permitted caption tracks. Try a video with captions enabled, or set VIDEO_ADAPTER_MODE=mock for offline testing.',
    };
  }
}
