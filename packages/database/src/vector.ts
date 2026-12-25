import { Prisma, type PrismaClient } from '@prisma/client';

export interface VectorSearchRow {
  id: string;
  sequence: number;
  text: string;
  startMs: number;
  endMs: number;
  score: number;
}

export interface LibraryVectorSearchRow extends VectorSearchRow {
  videoId: string;
  videoTitle: string | null;
  sourcePlatform: string;
  canonicalUrl: string;
}

export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.map((n) => (Number.isFinite(n) ? n : 0)).join(',')}]`;
}

export async function updateChunkEmbedding(
  client: PrismaClient,
  chunkId: string,
  embedding: number[],
  model: string,
  version: string,
): Promise<void> {
  const vectorLiteral = toVectorLiteral(embedding);
  await client.$executeRaw(
    Prisma.sql`
      UPDATE "TranscriptChunk"
      SET "embedding" = ${vectorLiteral}::vector,
          "embeddingModel" = ${model},
          "embeddingVersion" = ${version}
      WHERE "id" = ${chunkId}::uuid
    `,
  );
}

/**
 * Hybrid retrieval (pgvector cosine similarity + PostgreSQL full-text keyword boost)
 * strictly scoped to the authenticated user's owned video.
 */
export async function searchVideoChunksHybrid(
  client: PrismaClient,
  params: {
    ownerId: string;
    videoId: string;
    queryText: string;
    queryEmbedding: number[];
    embeddingModel: string;
    topK?: number;
  },
): Promise<VectorSearchRow[]> {
  const topK = Math.min(20, Math.max(1, params.topK ?? 6));
  const vectorLiteral = toVectorLiteral(params.queryEmbedding);

  const rows = await client.$queryRaw<VectorSearchRow[]>(
    Prisma.sql`
      SELECT
        tc."id"::text AS "id",
        tc."sequence",
        tc."text",
        tc."startMs",
        tc."endMs",
        (
          COALESCE(1 - (tc."embedding" <=> ${vectorLiteral}::vector), 0) * 0.7 +
          LEAST(1.0, ts_rank_cd(to_tsvector('english', tc."text"), plainto_tsquery('english', ${params.queryText})) * 2.0) * 0.3
        )::float8 AS "score"
      FROM "TranscriptChunk" tc
      INNER JOIN "Transcript" t ON t."id" = tc."transcriptId"
      INNER JOIN "Video" v ON v."id" = t."videoId"
      WHERE v."id" = ${params.videoId}::uuid
        AND v."ownerId" = ${params.ownerId}::uuid
        AND tc."embedding" IS NOT NULL
        AND tc."embeddingModel" = ${params.embeddingModel}
      ORDER BY "score" DESC, tc."sequence" ASC
      LIMIT ${topK}
    `,
  );

  return rows;
}

/**
 * Cross-video hybrid retrieval (pgvector cosine similarity + PostgreSQL full-text keyword boost)
 * strictly scoped to all ready videos owned by the authenticated user.
 */
export async function searchLibraryChunksHybrid(
  client: PrismaClient,
  params: {
    ownerId: string;
    queryText: string;
    queryEmbedding: number[];
    embeddingModel: string;
    sourcePlatform?: string;
    favoritesOnly?: boolean;
    topK?: number;
  },
): Promise<LibraryVectorSearchRow[]> {
  const topK = Math.min(30, Math.max(1, params.topK ?? 10));
  const vectorLiteral = toVectorLiteral(params.queryEmbedding);
  const platformFilter = params.sourcePlatform
    ? Prisma.sql`AND v."sourcePlatform" = ${params.sourcePlatform}`
    : Prisma.empty;
  const favFilter = params.favoritesOnly ? Prisma.sql`AND v."isFavorite" = true` : Prisma.empty;

  const rows = await client.$queryRaw<LibraryVectorSearchRow[]>(
    Prisma.sql`
      SELECT
        tc."id"::text AS "id",
        tc."sequence",
        tc."text",
        tc."startMs",
        tc."endMs",
        v."id"::text AS "videoId",
        v."title" AS "videoTitle",
        v."sourcePlatform",
        v."canonicalUrl",
        (
          COALESCE(1 - (tc."embedding" <=> ${vectorLiteral}::vector), 0) * 0.7 +
          LEAST(1.0, ts_rank_cd(to_tsvector('english', tc."text"), plainto_tsquery('english', ${params.queryText})) * 2.0) * 0.3
        )::float8 AS "score"
      FROM "TranscriptChunk" tc
      INNER JOIN "Transcript" t ON t."id" = tc."transcriptId"
      INNER JOIN "Video" v ON v."id" = t."videoId"
      WHERE v."ownerId" = ${params.ownerId}::uuid
        AND v."status" = 'ready'
        AND tc."embedding" IS NOT NULL
        AND tc."embeddingModel" = ${params.embeddingModel}
        ${platformFilter}
        ${favFilter}
      ORDER BY "score" DESC, v."createdAt" DESC, tc."sequence" ASC
      LIMIT ${topK}
    `,
  );

  return rows;
}

