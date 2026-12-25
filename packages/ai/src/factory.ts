import type { AppConfig } from '@vidora/config';
import type { SupportedPlatform } from '@vidora/contracts';
import { ManualTextSourceAdapter } from './adapters/manual.js';
import {
  MockEmbeddingProvider,
  MockLlmProvider,
  MockSttProvider,
  MockTtsProvider,
  MockVideoSourceAdapter,
} from './adapters/mock.js';
import { OpenAiSttProvider } from './adapters/openai-stt.js';
import { OpenAiEmbeddingProvider, OpenAiLlmProvider, OpenAiTtsProvider } from './adapters/openai.js';
import { UploadedMediaSourceAdapter } from './adapters/upload.js';
import { YouTubeVideoSourceAdapter } from './adapters/youtube.js';
import type {
  EmbeddingProvider,
  LlmProvider,
  SttProvider,
  TtsProvider,
  VideoSourceAdapter,
} from './types.js';

export interface ProviderBundle {
  llm: LlmProvider;
  embeddings: EmbeddingProvider;
  stt: SttProvider;
  tts: TtsProvider;
  videoSource: VideoSourceAdapter;
  getVideoSourceAdapter(platform: string): VideoSourceAdapter;
}

export function createProviderBundle(config: AppConfig): ProviderBundle {
  const llm: LlmProvider =
    config.LLM_PROVIDER === 'openai' && config.LLM_API_KEY
      ? new OpenAiLlmProvider(config.LLM_API_KEY, config.LLM_MODEL)
      : new MockLlmProvider();

  const embeddings: EmbeddingProvider =
    config.EMBEDDING_PROVIDER === 'openai' && config.LLM_API_KEY
      ? new OpenAiEmbeddingProvider(
          config.LLM_API_KEY,
          config.EMBEDDING_MODEL,
          config.EMBEDDING_DIMENSIONS,
        )
      : new MockEmbeddingProvider(config.EMBEDDING_DIMENSIONS);

  const sttApiKey = config.STT_API_KEY || config.LLM_API_KEY;
  const stt: SttProvider =
    config.STT_PROVIDER === 'openai' && sttApiKey
      ? new OpenAiSttProvider(sttApiKey, config.STT_MODEL)
      : new MockSttProvider();

  const tts: TtsProvider =
    config.TTS_PROVIDER === 'openai' && (config.TTS_API_KEY || config.LLM_API_KEY)
      ? new OpenAiTtsProvider(config.TTS_API_KEY || config.LLM_API_KEY)
      : new MockTtsProvider();

  const youtubeAdapter: VideoSourceAdapter =
    config.VIDEO_ADAPTER_MODE === 'mock'
      ? new MockVideoSourceAdapter()
      : new YouTubeVideoSourceAdapter(config.YOUTUBE_API_KEY);

  const uploadAdapter: VideoSourceAdapter = new UploadedMediaSourceAdapter(config, stt);
  const manualAdapter: VideoSourceAdapter = new ManualTextSourceAdapter();

  const adapters: Record<SupportedPlatform, VideoSourceAdapter> = {
    youtube: youtubeAdapter,
    upload: uploadAdapter,
    manual: manualAdapter,
  };

  return {
    llm,
    embeddings,
    stt,
    tts,
    videoSource: youtubeAdapter,
    getVideoSourceAdapter(platform: string): VideoSourceAdapter {
      if (platform === 'upload') return adapters.upload;
      if (platform === 'manual') return adapters.manual;
      return adapters.youtube;
    },
  };
}
