export type SupportedPlatform = 'youtube' | 'upload' | 'manual';

export interface ParsedVideoUrl {
  platform: SupportedPlatform;
  sourceVideoId: string;
  canonicalUrl: string;
  embedUrl: string;
}

export type UrlValidationResult =
  | { ok: true; data: ParsedVideoUrl }
  | { ok: false; code: 'VALIDATION_ERROR' | 'UNSUPPORTED_URL'; message: string };

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtu.be',
]);

const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

const IPV4_OR_PRIVATE_REGEX =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|\[?fc[0-9a-f]{2}:|\[?fd[0-9a-f]{2}:|\[?fe80:)/i;

/**
 * Validates and canonicalizes a supported video URL.
 * Enforces strict host allowlist and blocks SSRF-prone URLs (private IPs, non-HTTP(S), credentials, ports).
 */
export function parseAndValidateVideoUrl(rawInput: string): UrlValidationResult {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 2048) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Please provide a valid URL under 2048 characters.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'The provided value is not a valid URL.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      code: 'UNSUPPORTED_URL',
      message: 'Only http and https URLs are supported.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: 'UNSUPPORTED_URL',
      message: 'URLs with embedded credentials are not allowed.',
    };
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return {
      ok: false,
      code: 'UNSUPPORTED_URL',
      message: 'Custom ports are not allowed for video URLs.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (IPV4_OR_PRIVATE_REGEX.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_URL',
      message: 'Private, loopback, and raw IP addresses are not permitted.',
    };
  }

  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_URL',
      message:
        'Only supported YouTube video URLs (youtube.com or youtu.be) are currently accepted.',
    };
  }

  let videoId: string | null = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const firstSegment = parsed.pathname.split('/').filter(Boolean)[0];
    videoId = firstSegment ?? null;
  } else {
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments[0] === 'watch') {
      videoId = parsed.searchParams.get('v');
    } else if (
      (segments[0] === 'embed' || segments[0] === 'shorts' || segments[0] === 'live') &&
      segments[1]
    ) {
      videoId = segments[1];
    }
  }

  if (!videoId || !YOUTUBE_ID_REGEX.test(videoId)) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Could not extract a valid 11-character YouTube video ID from this URL.',
    };
  }

  return {
    ok: true,
    data: {
      platform: 'youtube',
      sourceVideoId: videoId,
      canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
    },
  };
}

export type ReferenceUrlValidationResult =
  | { ok: true; url: string }
  | { ok: false; code: 'VALIDATION_ERROR' | 'UNSUPPORTED_URL'; message: string };

/**
 * Validates an optional public reference URL (e.g., Instagram Reel, TikTok, or article bookmark)
 * with SSRF protections: only http(s), no credentials, no custom ports, no private/loopback IPs.
 */
export function validateOptionalReferenceUrl(rawInput: string): ReferenceUrlValidationResult {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 2048) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'Please provide a valid URL under 2048 characters.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: 'The provided reference link is not a valid URL.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      code: 'UNSUPPORTED_URL',
      message: 'Only http and https URLs are supported.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: 'UNSUPPORTED_URL',
      message: 'URLs with embedded credentials are not allowed.',
    };
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    return {
      ok: false,
      code: 'UNSUPPORTED_URL',
      message: 'Custom ports are not allowed for reference URLs.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (IPV4_OR_PRIVATE_REGEX.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host) || !host.includes('.')) {
    return {
      ok: false,
      code: 'UNSUPPORTED_URL',
      message: 'Private, loopback, and raw IP addresses are not permitted.',
    };
  }

  return { ok: true, url: parsed.toString() };
}

