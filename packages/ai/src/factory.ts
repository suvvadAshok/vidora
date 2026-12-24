import type { AppConfig } from '@vidora/config';
import {
  MockEmbeddingProvider,
  MockLlmProvider,
  MockTtsProvider,
  MockVideoSourceAdapter,
} from './adapters/mock.js';
import { OpenAiEmbeddingProvider, OpenAiLlmProvider, OpenAiTtsProvider } from './adapters/openai.js';
import { YouTubeVideoSourceAdapter } from './adapters/youtube.js';
import type {
  EmbeddingProvider,
  LlmProvider,
  TtsProvider,
  VideoSourceAdapter,
} from './types.js';

export interface ProviderBundle {
  llm: LlmProvider;
  embeddings: EmbeddingProvider;
  tts: TtsProvider;
  videoSource: VideoSourceAdapter;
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

  const tts: TtsProvider =
    config.TTS_PROVIDER === 'openai' && (config.TTS_API_KEY || config.LLM_API_KEY)
      ? new OpenAiTtsProvider(config.TTS_API_KEY || config.LLM_API_KEY)
      : new MockTtsProvider();

  const videoSource: VideoSourceAdapter =
    config.VIDEO_ADAPTER_MODE === 'mock'
      ? new MockVideoSourceAdapter()
      : new YouTubeVideoSourceAdapter(config.YOUTUBE_API_KEY);

  return { llm, embeddings, tts, videoSource };
}

