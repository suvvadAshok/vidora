import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, resolveStorageDir } from '@vidora/config';
import { prisma } from '@vidora/database';

/**
 * Deletes all non-favorited videos whose expiresAt timestamp has passed,
 * cascading transcripts, chunks, summaries, chapters, chats, notes, jobs, and stored audio/media files.
 */
export async function cleanupExpiredVideos(now = new Date()): Promise<{ deletedVideos: number }> {
  const config = loadConfig();
  const baseDir = resolveStorageDir(config);

  const expired = await prisma.video.findMany({
    where: {
      isFavorite: false,
      expiresAt: { lte: now },
    },
    select: {
      id: true,
      mediaStorageKey: true,
      audioAssets: { select: { storageKey: true } },
    },
  });

  if (expired.length === 0) {
    return { deletedVideos: 0 };
  }

  const videoIds = expired.map((v) => v.id);
  const storageKeys = expired.flatMap((v) => [
    ...v.audioAssets.map((a) => a.storageKey),
    ...(v.mediaStorageKey ? [v.mediaStorageKey] : []),
  ]);

  const deleted = await prisma.video.deleteMany({
    where: {
      id: { in: videoIds },
      isFavorite: false,
    },
  });

  await Promise.all(
    storageKeys.map((key) => {
      const safeKey = key.replace(/\.\./g, '').replace(/^\/+/, '');
      return fs.rm(path.join(baseDir, safeKey), { force: true }).catch(() => {});
    }),
  );

  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'info',
      service: 'vidora-worker',
      event: 'retention_cleanup',
      deletedVideos: deleted.count,
      deletedAudioFiles: storageKeys.length,
    }),
  );

  return { deletedVideos: deleted.count };
}

