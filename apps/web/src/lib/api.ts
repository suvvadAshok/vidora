import type {
  ApiErrorEnvelope,
  AudioAssetResponse,
  ChatMessageDto,
  ChatRequest,
  CreateNoteRequest,
  GenerateAudioRequest,
  LearningNoteDto,
  LibraryChatRequest,
  LibraryChatResponse,
  LibrarySearchHit,
  LoginRequest,
  RegisterRequest,
  SubmitManualSourceRequest,
  SubmitVideoRequest,
  TranscriptResponse,
  UpdateProfileRequest,
  UsageSummary,
  UserProfile,
  VideoItem,
  VideoStatusResponse,
  VideoSummaryResponse,
} from '@vidora/contracts';

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') || 'http://localhost:4000';

export class ApiClientError extends Error {
  readonly code: string;
  readonly requestId: string;
  readonly retryable: boolean;
  readonly status: number;

  constructor(envelope: ApiErrorEnvelope, status: number) {
    super(envelope.message);
    this.code = envelope.code;
    this.requestId = envelope.requestId;
    this.retryable = envelope.retryable;
    this.status = status;
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new ApiClientError(
      {
        code: 'PROVIDER_UNAVAILABLE',
        message: `Cannot reach Vidora API at ${API_BASE}. Make sure the API server is running (pnpm dev:api).`,
        requestId: 'network',
        retryable: true,
      },
      0,
    );
  }

  if (!res.ok) {
    let envelope: ApiErrorEnvelope;
    try {
      envelope = (await res.json()) as ApiErrorEnvelope;
    } catch {
      envelope = {
        code: 'INTERNAL_ERROR',
        message: `Request failed with status ${res.status}`,
        requestId: 'client',
        retryable: res.status >= 500,
      };
    }
    throw new ApiClientError(envelope, res.status);
  }

  return (await res.json()) as T;
}

export const api = {
  auth: {
    register: (body: RegisterRequest) =>
      apiFetch<{ user: UserProfile; token: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    login: (body: LoginRequest) =>
      apiFetch<{ user: UserProfile; token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    logout: () => apiFetch<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
    me: () => apiFetch<{ user: UserProfile }>('/api/auth/me'),
  },

  users: {
    updateProfile: (body: UpdateProfileRequest) =>
      apiFetch<UserProfile>('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    exportData: () => apiFetch<Record<string, unknown>>('/api/users/me/export'),
    deleteAccount: () => apiFetch<{ deleted: true }>('/api/users/me', { method: 'DELETE' }),
  },

  usage: {
    get: () => apiFetch<UsageSummary>('/api/usage'),
  },

  videos: {
    submit: (body: SubmitVideoRequest) =>
      apiFetch<{ video: VideoItem; reused: boolean }>('/api/videos', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    upload: (formData: FormData) =>
      apiFetch<{ video: VideoItem; reused: boolean }>('/api/videos/upload', {
        method: 'POST',
        body: formData,
      }),
    submitManual: (body: SubmitManualSourceRequest) =>
      apiFetch<{ video: VideoItem; reused: boolean }>('/api/videos/manual', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    list: (
      params: {
        page?: number;
        pageSize?: number;
        search?: string;
        status?: string;
        favoritesOnly?: boolean;
      } = {},
    ) => {
      const qs = new URLSearchParams();
      if (params.page) qs.set('page', String(params.page));
      if (params.pageSize) qs.set('pageSize', String(params.pageSize));
      if (params.search) qs.set('search', params.search);
      if (params.status) qs.set('status', params.status);
      if (params.favoritesOnly) qs.set('favoritesOnly', 'true');
      const query = qs.toString();
      return apiFetch<{
        items: VideoItem[];
        page: number;
        pageSize: number;
        total: number;
        totalPages: number;
      }>(`/api/videos${query ? `?${query}` : ''}`);
    },
    get: (id: string) => apiFetch<VideoItem>(`/api/videos/${id}`),
    status: (id: string) => apiFetch<VideoStatusResponse>(`/api/videos/${id}/status`),
    retry: (id: string) =>
      apiFetch<VideoStatusResponse>(`/api/videos/${id}/retry`, { method: 'POST' }),
    toggleFavorite: (id: string, isFavorite: boolean) =>
      apiFetch<VideoItem>(`/api/videos/${id}/favorite`, {
        method: 'PATCH',
        body: JSON.stringify({ isFavorite }),
      }),
    delete: (id: string) => apiFetch<{ deleted: true }>(`/api/videos/${id}`, { method: 'DELETE' }),
    summary: (id: string) => apiFetch<VideoSummaryResponse>(`/api/videos/${id}/summary`),
    regenerateSummary: (id: string) =>
      apiFetch<VideoSummaryResponse>(`/api/videos/${id}/summary/regenerate`, { method: 'POST' }),
    transcript: (id: string, params: { page?: number; pageSize?: number; search?: string } = {}) => {
      const qs = new URLSearchParams();
      if (params.page) qs.set('page', String(params.page));
      if (params.pageSize) qs.set('pageSize', String(params.pageSize));
      if (params.search) qs.set('search', params.search);
      const query = qs.toString();
      return apiFetch<TranscriptResponse>(
        `/api/videos/${id}/transcript${query ? `?${query}` : ''}`,
      );
    },
    listNotes: (id: string) => apiFetch<{ items: LearningNoteDto[] }>(`/api/videos/${id}/notes`),
    createNote: (id: string, body: CreateNoteRequest) =>
      apiFetch<LearningNoteDto>(`/api/videos/${id}/notes`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    deleteNote: (id: string, noteId: string) =>
      apiFetch<{ deleted: true }>(`/api/videos/${id}/notes/${noteId}`, { method: 'DELETE' }),
  },

  chat: {
    ask: (videoId: string, body: ChatRequest) =>
      apiFetch<{
        conversationId: string;
        userMessage: ChatMessageDto;
        assistantMessage: ChatMessageDto;
      }>(`/api/videos/${videoId}/chat`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    listConversations: (videoId: string) =>
      apiFetch<{
        items: Array<{
          id: string;
          videoId: string;
          title: string;
          createdAt: string;
          messages: ChatMessageDto[];
        }>;
      }>(`/api/videos/${videoId}/conversations`),
  },

  audio: {
    generate: (videoId: string, body: GenerateAudioRequest) =>
      apiFetch<AudioAssetResponse>(`/api/videos/${videoId}/audio`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },

  library: {
    search: (params: {
      q: string;
      limit?: number;
      sourcePlatform?: 'youtube' | 'upload' | 'manual';
      favoritesOnly?: boolean;
    }) => {
      const qs = new URLSearchParams();
      qs.set('q', params.q);
      if (params.limit) qs.set('limit', String(params.limit));
      if (params.sourcePlatform) qs.set('sourcePlatform', params.sourcePlatform);
      if (params.favoritesOnly) qs.set('favoritesOnly', 'true');
      return apiFetch<{ query: string; hits: LibrarySearchHit[] }>(
        `/api/library/search?${qs.toString()}`,
      );
    },
    chat: (body: LibraryChatRequest) =>
      apiFetch<LibraryChatResponse>('/api/library/chat', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  },
};

