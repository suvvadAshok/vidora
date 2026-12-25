import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load root .env if present (never overrides already-set environment variables)
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_BASE_URL: z.string().url().default('http://localhost:3000'),
  API_BASE_URL: z.string().url().default('http://localhost:4000'),

  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://vidora:vidora@localhost:5433/vidora?schema=public'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6380'),

  AUTH_SECRET: z
    .string()
    .min(16)
    .default('vidora-local-dev-secret-change-in-production-32chars'),

  LLM_PROVIDER: z.enum(['mock', 'openai']).default('mock'),
  LLM_API_KEY: z.string().optional().default(''),
  LLM_MODEL: z.string().default('gpt-4o-mini'),

  EMBEDDING_PROVIDER: z.enum(['mock', 'openai']).default('mock'),
  EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().min(64).max(3072).default(1536),

  STT_PROVIDER: z.enum(['mock', 'openai']).default('mock'),
  STT_API_KEY: z.string().optional().default(''),
  STT_MODEL: z.string().default('whisper-1'),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).max(500).default(100),
  MAX_UPLOAD_DURATION_SECONDS: z.coerce.number().int().min(10).max(14400).default(3600),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),

  TTS_PROVIDER: z.enum(['mock', 'openai']).default('mock'),
  TTS_API_KEY: z.string().optional().default(''),
  TTS_DEFAULT_VOICE: z.string().default('alloy'),

  YOUTUBE_API_KEY: z.string().optional().default(''),
  VIDEO_ADAPTER_MODE: z.enum(['auto', 'youtube', 'mock']).default('auto'),

  OBJECT_STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
  OBJECT_STORAGE_LOCAL_DIR: z.string().default('./storage'),
  OBJECT_STORAGE_ENDPOINT: z.string().optional().default(''),
  OBJECT_STORAGE_BUCKET: z.string().default('vidora-private'),
  OBJECT_STORAGE_ACCESS_KEY: z.string().optional().default(''),
  OBJECT_STORAGE_SECRET_KEY: z.string().optional().default(''),

  DAILY_VIDEO_QUOTA: z.coerce.number().int().min(1).default(20),
  DAILY_CHAT_QUOTA: z.coerce.number().int().min(1).default(200),
  DAILY_TTS_QUOTA: z.coerce.number().int().min(1).default(30),
  TTS_MAX_CHARS: z.coerce.number().int().min(100).max(20000).default(4000),
  VIDEO_RETENTION_HOURS: z.coerce.number().int().min(1).max(720).default(24),

  SENTRY_DSN: z.string().optional().default(''),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type AppConfig = z.infer<typeof EnvSchema>;

let cachedConfig: AppConfig | null = null;

export function resetConfigCache(): void {
  cachedConfig = null;
}

export function resolveStorageDir(config: AppConfig = loadConfig()): string {
  if (path.isAbsolute(config.OBJECT_STORAGE_LOCAL_DIR)) {
    return config.OBJECT_STORAGE_LOCAL_DIR;
  }
  const repoRoot = path.resolve(__dirname, '../../..');
  return path.resolve(repoRoot, config.OBJECT_STORAGE_LOCAL_DIR);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (cachedConfig && env === process.env) {
    return cachedConfig;
  }
  const parsed = EnvSchema.parse(env);
  if (env === process.env) {
    cachedConfig = parsed;
  }
  return parsed;
}
