import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  durationSeconds: number | null;
  hasAudio: boolean;
}

export interface ExtractedAudioChunk {
  filePath: string;
  offsetMs: number;
}

export async function isBinaryAvailable(binaryPath: string): Promise<boolean> {
  try {
    await execFileAsync(binaryPath, ['-version'], { timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

export async function probeMedia(
  filePath: string,
  ffprobePath = 'ffprobe',
): Promise<MediaProbeResult> {
  const { stdout } = await execFileAsync(
    ffprobePath,
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration:stream=codec_type',
      '-of',
      'json',
      filePath,
    ],
    { timeout: 15_000 },
  );

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type?: string }>;
  };

  const durationRaw = parsed.format?.duration ? Number.parseFloat(parsed.format.duration) : NaN;
  const durationSeconds = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.ceil(durationRaw) : null;
  const hasAudio = (parsed.streams ?? []).some((s) => s.codec_type === 'audio');

  return { durationSeconds, hasAudio };
}

/**
 * Extracts mono 16kHz 64kbps MP3 audio from a video/audio file.
 * Splits into segments of `segmentSeconds` (default 20 minutes) if the extracted file exceeds 24 MB.
 */
export async function extractAudioForStt(
  inputFilePath: string,
  tempDir: string,
  ffmpegPath = 'ffmpeg',
  segmentSeconds = 1200,
): Promise<ExtractedAudioChunk[]> {
  await fs.mkdir(tempDir, { recursive: true });
  const singleOut = path.join(tempDir, 'audio.mp3');

  await execFileAsync(
    ffmpegPath,
    [
      '-y',
      '-i',
      inputFilePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-b:a',
      '64k',
      '-f',
      'mp3',
      singleOut,
    ],
    { timeout: 180_000 },
  );

  const stat = await fs.stat(singleOut);
  const maxBytes = 24 * 1024 * 1024;
  if (stat.size <= maxBytes) {
    return [{ filePath: singleOut, offsetMs: 0 }];
  }

  // Split into bounded chunks under OpenAI Whisper's 25 MB limit
  const pattern = path.join(tempDir, 'chunk_%03d.mp3');
  await execFileAsync(
    ffmpegPath,
    [
      '-y',
      '-i',
      singleOut,
      '-f',
      'segment',
      '-segment_time',
      String(segmentSeconds),
      '-c',
      'copy',
      pattern,
    ],
    { timeout: 120_000 },
  );

  const entries = (await fs.readdir(tempDir))
    .filter((f) => f.startsWith('chunk_') && f.endsWith('.mp3'))
    .sort();

  return entries.map((fileName, idx) => ({
    filePath: path.join(tempDir, fileName),
    offsetMs: idx * segmentSeconds * 1000,
  }));
}

