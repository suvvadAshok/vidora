import { describe, expect, it } from 'vitest';
import { formatMs, parseAndValidateVideoUrl, validateOptionalReferenceUrl } from '../index.js';

describe('parseAndValidateVideoUrl', () => {
  it('canonicalizes standard YouTube watch URLs', () => {
    const res = parseAndValidateVideoUrl(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=42s',
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.platform).toBe('youtube');
      expect(res.data.sourceVideoId).toBe('dQw4w9WgXcQ');
      expect(res.data.canonicalUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
      expect(res.data.embedUrl).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    }
  });

  it('supports youtu.be, shorts, mobile, and embed URLs', () => {
    for (const url of [
      'https://youtu.be/abcDEF123_-',
      'https://m.youtube.com/watch?v=abcDEF123_-',
      'https://www.youtube.com/shorts/abcDEF123_-',
      'https://www.youtube.com/embed/abcDEF123_-',
    ]) {
      const res = parseAndValidateVideoUrl(url);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.sourceVideoId).toBe('abcDEF123_-');
      }
    }
  });

  it('blocks SSRF attempts (localhost, private IPs, file://, credentials, custom ports)', () => {
    const blocked = [
      'http://127.0.0.1/watch?v=dQw4w9WgXcQ',
      'http://localhost:8080/watch?v=dQw4w9WgXcQ',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/watch?v=dQw4w9WgXcQ',
      'http://192.168.1.1/watch?v=dQw4w9WgXcQ',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ',
      'https://evil-youtube.com/watch?v=dQw4w9WgXcQ',
      'https://vimeo.com/123456789',
    ];
    for (const url of blocked) {
      const res = parseAndValidateVideoUrl(url);
      expect(res.ok).toBe(false);
    }
  });

  it('rejects malformed or missing video IDs', () => {
    expect(parseAndValidateVideoUrl('not-a-url').ok).toBe(false);
    expect(parseAndValidateVideoUrl('https://www.youtube.com/watch?v=short').ok).toBe(false);
    expect(parseAndValidateVideoUrl('https://www.youtube.com/').ok).toBe(false);
  });
});

describe('validateOptionalReferenceUrl', () => {
  it('allows public Instagram, TikTok, and web URLs', () => {
    for (const url of [
      'https://www.instagram.com/reel/Cx123456789/',
      'https://www.tiktok.com/@creator/video/123456',
      'https://example.com/article',
    ]) {
      const res = validateOptionalReferenceUrl(url);
      expect(res.ok).toBe(true);
    }
  });

  it('blocks private IPs, localhost, non-http schemes, credentials, and custom ports', () => {
    for (const url of [
      'http://localhost:3000/secret',
      'http://127.0.0.1/admin',
      'http://192.168.1.10/reel',
      'file:///etc/passwd',
      'https://user:pass@instagram.com/reel/abc',
      'https://instagram.com:8443/reel/abc',
    ]) {
      expect(validateOptionalReferenceUrl(url).ok).toBe(false);
    }
  });
});

describe('formatMs', () => {
  it('formats milliseconds into mm:ss and hh:mm:ss', () => {
    expect(formatMs(0)).toBe('00:00');
    expect(formatMs(65_000)).toBe('01:05');
    expect(formatMs(3_661_000)).toBe('1:01:01');
    expect(formatMs(-500)).toBe('00:00');
  });
});

