'use client';

import {
  formatMs,
  type AudioAssetResponse,
  type ChatMessageDto,
  type LearningNoteDto,
  type TeachingMode,
  type TranscriptResponse,
  type VideoItem,
  type VideoStatusResponse,
  type VideoSummaryResponse,
} from '@vidora/contracts';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Clock,
  ExternalLink,
  FileAudio,
  FileText,
  Headphones,
  Heart,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  StickyNote,
  Trash2,
  Volume2,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { ApiClientError, api } from '@/lib/api';

const TEACHING_MODES: Array<{ id: TeachingMode; label: string; hint: string }> = [
  { id: 'teacher', label: 'Teacher', hint: 'Step-by-step + check for understanding' },
  { id: 'friend', label: 'Friend', hint: 'Conversational and approachable' },
  { id: 'beginner', label: 'Beginner', hint: 'Plain language and analogies' },
  { id: 'technical_mentor', label: 'Tech Mentor', hint: 'Deeper technical trade-offs' },
];

export default function VideoWorkspacePage() {
  const params = useParams<{ id: string }>();
  const videoId = params.id;
  const searchParams = useSearchParams();
  const initialSeekSec = Number.parseInt(searchParams.get('t') ?? '', 10);
  const router = useRouter();
  const { user, loading: authLoading, notify } = useAuth();

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [video, setVideo] = useState<VideoItem | null>(null);
  const [statusInfo, setStatusInfo] = useState<VideoStatusResponse | null>(null);
  const [summary, setSummary] = useState<VideoSummaryResponse | null>(null);
  const [transcript, setTranscript] = useState<TranscriptResponse | null>(null);
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [notes, setNotes] = useState<LearningNoteDto[]>([]);

  const [loadingPage, setLoadingPage] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const [leftTab, setLeftTab] = useState<'chapters' | 'transcript'>('chapters');
  const [rightTab, setRightTab] = useState<'summary' | 'chat' | 'notes'>('summary');
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [activeSeekMs, setActiveSeekMs] = useState<number>(
    Number.isFinite(initialSeekSec) && initialSeekSec > 0 ? initialSeekSec * 1000 : 0,
  );

  // Chat state
  const [mode, setMode] = useState<TeachingMode>('teacher');
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);

  // Notes state
  const [noteInput, setNoteInput] = useState('');
  const [attachTimestamp, setAttachTimestamp] = useState(true);
  const [savingNote, setSavingNote] = useState(false);

  // Summary regenerate state
  const [regenerating, setRegenerating] = useState(false);

  // Audio TTS state
  const [audioAsset, setAudioAsset] = useState<AudioAssetResponse | null>(null);
  const [audioLabel, setAudioLabel] = useState<string>('');
  const [generatingAudio, setGeneratingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const seekVideoTo = useCallback((ms: number) => {
    const seconds = Math.max(0, ms / 1000);
    setActiveSeekMs(ms);

    const media = mediaRef.current;
    if (media) {
      media.currentTime = seconds;
      void media.play().catch(() => {});
      return;
    }

    const frame = iframeRef.current;
    if (frame?.contentWindow) {
      frame.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func: 'seekTo', args: [Math.floor(seconds), true] }),
        '*',
      );
      frame.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
        '*',
      );
    }
  }, []);

  const loadReadyResources = useCallback(async () => {
    const [sumRes, trRes, convRes, notesRes] = await Promise.all([
      api.videos.summary(videoId),
      api.videos.transcript(videoId, { page: 1, pageSize: 100, search: transcriptSearch || undefined }),
      api.chat.listConversations(videoId),
      api.videos.listNotes(videoId),
    ]);
    setSummary(sumRes);
    setTranscript(trRes);
    setNotes(notesRes.items);
    const latestConv = convRes.items[0];
    if (latestConv) {
      setConversationId(latestConv.id);
      setMessages(latestConv.messages);
    }
  }, [videoId, transcriptSearch]);

  const loadWorkspace = useCallback(async () => {
    try {
      const [v, st] = await Promise.all([api.videos.get(videoId), api.videos.status(videoId)]);
      setVideo(v);
      setStatusInfo(st);
      setPageError(null);
      if (v.status === 'ready') {
        await loadReadyResources();
      } else {
        const notesRes = await api.videos.listNotes(videoId);
        setNotes(notesRes.items);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.push('/login');
        return;
      }
      setPageError(err instanceof ApiClientError ? err.message : 'Unable to load video workspace.');
    } finally {
      setLoadingPage(false);
    }
  }, [videoId, loadReadyResources, router]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push('/login');
      return;
    }
    if (user && videoId) {
      void loadWorkspace();
    }
  }, [authLoading, user, videoId, loadWorkspace, router]);

  // Poll named processing stage until terminal
  useEffect(() => {
    if (!statusInfo || (statusInfo.status !== 'queued' && statusInfo.status !== 'processing')) {
      return;
    }
    const timer = setInterval(async () => {
      try {
        const st = await api.videos.status(videoId);
        setStatusInfo(st);
        if (st.status === 'ready' || st.status === 'failed' || st.status === 'no_transcript') {
          await loadWorkspace();
        }
      } catch {
        // Keep polling gracefully on transient hiccups
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [statusInfo, videoId, loadWorkspace]);

  // Reload transcript when search changes
  useEffect(() => {
    if (video?.status !== 'ready') return;
    const timer = setTimeout(() => {
      void api.videos
        .transcript(videoId, { page: 1, pageSize: 100, search: transcriptSearch || undefined })
        .then(setTranscript)
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [transcriptSearch, video?.status, videoId]);

  const handleRetry = async () => {
    try {
      const st = await api.videos.retry(videoId);
      setStatusInfo(st);
      notify('info', 'Re-queued video for processing.');
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Retry failed.');
    }
  };

  const handleToggleFavorite = async () => {
    if (!video) return;
    const next = !video.isFavorite;
    try {
      const updated = await api.videos.toggleFavorite(video.id, next);
      setVideo(updated);
      notify(
        'success',
        next ? 'Video saved permanently.' : 'Removed from saved — will auto-delete after 24h.',
      );
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Could not update saved state.');
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || asking) return;
    setAsking(true);
    setQuestion('');

    try {
      const res = await api.chat.ask(videoId, {
        question: trimmed,
        mode,
        conversationId,
        includeGeneralKnowledge: true,
      });
      setConversationId(res.conversationId);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
    } catch (err) {
      setQuestion(trimmed);
      notify('error', err instanceof ApiClientError ? err.message : 'Could not answer question.');
    } finally {
      setAsking(false);
    }
  };

  const handleRegenerateSummary = async () => {
    setRegenerating(true);
    try {
      const res = await api.videos.regenerateSummary(videoId);
      setSummary(res);
      notify('success', 'Summary and chapters regenerated.');
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Regeneration failed.');
    } finally {
      setRegenerating(false);
    }
  };

  const handleGenerateAudio = async (text: string, label: string, messageId?: string) => {
    setGeneratingAudio(true);
    setAudioError(null);
    setAudioLabel(label);
    try {
      const asset = await api.audio.generate(videoId, {
        text: text.slice(0, 3900),
        voice: 'alloy',
        language: user?.preferredLanguage || 'en',
        ...(messageId ? { messageId } : {}),
      });
      setAudioAsset(asset);
      setTimeout(() => {
        void audioRef.current?.play().catch(() => {});
      }, 100);
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Audio generation failed.';
      setAudioError(msg);
      notify('error', msg);
    } finally {
      setGeneratingAudio(false);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = noteInput.trim();
    if (!trimmed || savingNote) return;
    setSavingNote(true);
    try {
      const created = await api.videos.createNote(videoId, {
        content: trimmed,
        sourceStartMs: attachTimestamp ? activeSeekMs : null,
      });
      setNotes((prev) => [created, ...prev]);
      setNoteInput('');
      notify('success', 'Note saved.');
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Could not save note.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      await api.videos.deleteNote(videoId, noteId);
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
    } catch {
      notify('error', 'Failed to delete note.');
    }
  };

  if (authLoading || loadingPage) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <div className="h-96 animate-pulse rounded-2xl bg-slate-800/50" />
      </div>
    );
  }

  if (pageError || !video) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-400" />
        <h1 className="mt-4 text-xl font-semibold text-white">Workspace Unavailable</h1>
        <p className="mt-2 text-sm text-slate-400">{pageError ?? 'Video not found.'}</p>
        <Link
          href="/dashboard"
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Dashboard
        </Link>
      </div>
    );
  }

  const isProcessing = statusInfo?.status === 'queued' || statusInfo?.status === 'processing';
  const isErrorState =
    statusInfo?.status === 'failed' ||
    statusInfo?.status === 'no_transcript' ||
    statusInfo?.status === 'unsupported';

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
          </Link>
          <h1 className="mt-1 truncate text-xl font-bold text-white sm:text-2xl">
            {video.title || video.canonicalUrl}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void handleToggleFavorite()}
            aria-pressed={video.isFavorite}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
              video.isFavorite
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-rose-500/40 hover:text-rose-200'
            }`}
          >
            <Heart className={`h-4 w-4 ${video.isFavorite ? 'fill-rose-400 text-rose-400' : ''}`} />
            {video.isFavorite ? 'Saved' : 'Save video'}
          </button>

          {!video.isFavorite && video.expiresAt && (
            <span className="text-xs text-slate-400">
              Temporary · auto-deletes unless saved
            </span>
          )}

          {transcript?.available && (
            <div className="text-xs text-slate-400">
              Transcript:{' '}
              <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-200">
                {transcript.sourceType} ({transcript.language})
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Honest Processing Stage Banner (No fake percentages) */}
      {isProcessing && statusInfo && (
        <div
          role="status"
          className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-indigo-500/30 bg-indigo-950/30 p-4"
        >
          <div className="flex items-center gap-3">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
            <div>
              <p className="text-sm font-semibold text-white">
                Stage: {statusInfo.stageLabel}
              </p>
              <p className="text-xs text-slate-300">
                Processing runs asynchronously in background workers. This view updates automatically.
              </p>
            </div>
          </div>
          <span className="rounded-full bg-indigo-500/20 px-3 py-1 text-xs font-medium uppercase tracking-wide text-indigo-200">
            {statusInfo.stage}
          </span>
        </div>
      )}

      {/* Honest Failure / No-Transcript Banner */}
      {isErrorState && statusInfo && (
        <div
          role="alert"
          className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-500/30 bg-amber-950/30 p-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div>
              <p className="text-sm font-semibold text-amber-100">
                {statusInfo.status === 'no_transcript'
                  ? 'Transcript Unavailable'
                  : statusInfo.status === 'unsupported'
                    ? 'Video Restricted or Unsupported'
                    : 'Processing Failed'}
              </p>
              <p className="mt-1 text-xs text-amber-200/80">
                {statusInfo.errorMessage ||
                  'Vidora could not obtain a transcript through permitted APIs for this video.'}
              </p>
            </div>
          </div>
          {statusInfo.retryable && (
            <button
              type="button"
              onClick={handleRetry}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/30"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry Processing
            </button>
          )}
        </div>
      )}

      {/* Audio Player Bar */}
      {(generatingAudio || audioAsset || audioError) && (
        <div className="mb-6 rounded-2xl border border-slate-800 bg-[#121829] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Headphones className="h-4 w-4 text-indigo-400" />
              <span>{audioLabel || 'Audio Playback'}</span>
              {audioAsset?.cached && (
                <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
                  cached
                </span>
              )}
            </div>
            {generatingAudio && (
              <span className="inline-flex items-center gap-1.5 text-xs text-indigo-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Synthesizing audio...
              </span>
            )}
          </div>
          {audioError && <p className="mt-2 text-xs text-red-400">{audioError}</p>}
          {audioAsset && !generatingAudio && (
            <audio
              ref={audioRef}
              controls
              src={audioAsset.playbackUrl}
              className="mt-3 w-full"
            />
          )}
        </div>
      )}

      {/* Main Responsive Workspace Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column: Platform-Aware Player + Chapters / Transcript */}
        <div className="space-y-5 lg:col-span-7">
          {video.sourcePlatform === 'youtube' && video.embedUrl ? (
            <div className="overflow-hidden rounded-2xl border border-slate-800 bg-black aspect-video">
              <iframe
                ref={iframeRef}
                src={`${video.embedUrl}?enablejsapi=1&rel=0${Number.isFinite(initialSeekSec) && initialSeekSec > 0 ? `&start=${initialSeekSec}` : ''}`}
                title={video.title ?? 'YouTube video player'}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="h-full w-full"
              />
            </div>
          ) : video.sourcePlatform === 'upload' && video.mediaUrl ? (
            video.mediaMimeType?.startsWith('audio/') ? (
              <div className="rounded-2xl border border-slate-800 bg-[#121829] p-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <FileAudio className="h-4 w-4 text-sky-400" />
                    Uploaded Audio Player
                  </div>
                  {video.canonicalUrl.startsWith('http') && (
                    <a
                      href={video.canonicalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-300 hover:text-indigo-200"
                    >
                      Source Link <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
                <audio
                  ref={(el) => {
                    mediaRef.current = el;
                  }}
                  controls
                  src={video.mediaUrl}
                  className="w-full"
                />
              </div>
            ) : (
              <div className="space-y-2">
                <div className="overflow-hidden rounded-2xl border border-slate-800 bg-black aspect-video">
                  <video
                    ref={(el) => {
                      mediaRef.current = el;
                    }}
                    controls
                    playsInline
                    onLoadedMetadata={(e) => {
                      if (Number.isFinite(initialSeekSec) && initialSeekSec > 0) {
                        e.currentTarget.currentTime = initialSeekSec;
                      }
                    }}
                    src={video.mediaUrl}
                    className="h-full w-full"
                  />
                </div>
                {video.canonicalUrl.startsWith('http') && (
                  <div className="flex justify-end">
                    <a
                      href={video.canonicalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-300 hover:text-indigo-200"
                    >
                      Open original source link <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                )}
              </div>
            )
          ) : (
            <div className="rounded-2xl border border-slate-800 bg-[#121829] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/20 px-2.5 py-0.5 text-xs font-medium text-purple-200">
                    <FileText className="h-3.5 w-3.5" /> Notes & Transcript Source
                  </span>
                  {transcript?.totalSegments ? (
                    <span className="text-xs text-slate-400">
                      {transcript.totalSegments} indexed segments
                    </span>
                  ) : null}
                </div>
                {video.canonicalUrl.startsWith('http') && (
                  <a
                    href={video.canonicalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-indigo-300 hover:border-indigo-500/50 hover:text-indigo-200"
                  >
                    Open Original Link <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
              {video.description && (
                <p className="mt-2 text-xs text-slate-400">{video.description}</p>
              )}
            </div>
          )}

          <div className="rounded-2xl border border-slate-800 bg-[#121829]">
            <div className="flex border-b border-slate-800 px-4 pt-3">
              <button
                type="button"
                onClick={() => setLeftTab('chapters')}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 pb-3 text-sm font-medium transition ${
                  leftTab === 'chapters'
                    ? 'border-indigo-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Clock className="h-4 w-4" />
                Chapters ({summary?.chapters.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('transcript')}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 pb-3 text-sm font-medium transition ${
                  leftTab === 'transcript'
                    ? 'border-indigo-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <FileText className="h-4 w-4" />
                Transcript ({transcript?.totalSegments ?? 0})
              </button>
            </div>

            <div className="max-h-[420px] overflow-y-auto p-4">
              {leftTab === 'chapters' ? (
                summary && summary.chapters.length > 0 ? (
                  <ul className="space-y-2.5">
                    {summary.chapters.map((ch) => (
                      <li key={ch.id ?? ch.sequence}>
                        <button
                          type="button"
                          onClick={() => seekVideoTo(ch.startMs)}
                          className="w-full rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 text-left transition hover:border-indigo-500/40 hover:bg-slate-900"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-white">{ch.title}</span>
                            <span className="shrink-0 rounded-md bg-indigo-500/15 px-2 py-0.5 font-mono text-xs text-indigo-300">
                              {formatMs(ch.startMs)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-slate-400">{ch.summary}</p>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-6 text-center text-sm text-slate-400">
                    {isProcessing
                      ? 'Chapters will appear once summarization finishes.'
                      : 'No chapters available for this video.'}
                  </p>
                )
              ) : (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                    <input
                      type="search"
                      value={transcriptSearch}
                      onChange={(e) => setTranscriptSearch(e.target.value)}
                      placeholder="Search transcript..."
                      aria-label="Search transcript"
                      className="w-full rounded-xl border border-slate-800 bg-slate-900 py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>

                  {transcript?.available && transcript.segments.length > 0 ? (
                    <ul className="space-y-2">
                      {transcript.segments.map((seg) => (
                        <li key={seg.id}>
                          <button
                            type="button"
                            onClick={() => seekVideoTo(seg.startMs)}
                            className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left transition hover:bg-slate-800/60"
                          >
                            <span className="mt-0.5 shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-indigo-300">
                              {formatMs(seg.startMs)}
                            </span>
                            <span className="text-xs leading-relaxed text-slate-300">{seg.text}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="py-6 text-center text-sm text-slate-400">
                      {isProcessing
                        ? 'Transcript segments are being processed.'
                        : 'No matching transcript segments found.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Summary / Grounded AI Tutor / Learning Notes */}
        <div className="lg:col-span-5">
          <div className="flex h-full flex-col rounded-2xl border border-slate-800 bg-[#121829]">
            <div className="flex border-b border-slate-800 px-3 pt-3">
              {[
                { id: 'summary' as const, label: 'Summary', icon: BookOpen },
                { id: 'chat' as const, label: 'AI Tutor', icon: MessageSquare },
                { id: 'notes' as const, label: `Notes (${notes.length})`, icon: StickyNote },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRightTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-3 pb-3 text-sm font-medium transition ${
                    rightTab === tab.id
                      ? 'border-indigo-500 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <tab.icon className="h-4 w-4" />
                  {tab.label}
                </button>
              ))}
            </div>

            {/* SUMMARY TAB */}
            {rightTab === 'summary' && (
              <div className="max-h-[680px] flex-1 overflow-y-auto p-5 space-y-5">
                {summary?.quickSummary ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-slate-400">
                        Model: <strong className="text-slate-200">{summary.model}</strong>
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={generatingAudio}
                          onClick={() =>
                            void handleGenerateAudio(
                              `${summary.quickSummary}\n\nKey takeaways: ${summary.keyTakeaways.join('. ')}`,
                              'Summary Readout',
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                        >
                          <Volume2 className="h-3.5 w-3.5 text-indigo-400" /> Listen
                        </button>
                        <button
                          type="button"
                          disabled={regenerating}
                          onClick={handleRegenerateSummary}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                          Regenerate
                        </button>
                      </div>
                    </div>

                    <section>
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
                        Quick Overview
                      </h2>
                      <p className="mt-2 text-sm leading-relaxed text-slate-200">
                        {summary.quickSummary}
                      </p>
                    </section>

                    {summary.keyTakeaways.length > 0 && (
                      <section>
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
                          Key Takeaways
                        </h2>
                        <ul className="mt-2 space-y-2 text-sm text-slate-300">
                          {summary.keyTakeaways.map((point, i) => (
                            <li key={i} className="flex gap-2">
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
                              <span>{point}</span>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}

                    {summary.detailedSummary.length > 0 && (
                      <section className="space-y-3">
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
                          Detailed Breakdown
                        </h2>
                        {summary.detailedSummary.map((sec, i) => (
                          <div key={i} className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5">
                            <h3 className="text-sm font-semibold text-white">{sec.heading}</h3>
                            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{sec.body}</p>
                          </div>
                        ))}
                      </section>
                    )}

                    {summary.terminology.length > 0 && (
                      <section>
                        <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
                          Key Terminology
                        </h2>
                        <dl className="mt-2 space-y-2">
                          {summary.terminology.map((item, i) => (
                            <div key={i} className="rounded-lg bg-slate-900/60 p-2.5 text-xs">
                              <dt className="font-semibold text-white">{item.term}</dt>
                              <dd className="mt-0.5 text-slate-400">{item.definition}</dd>
                            </div>
                          ))}
                        </dl>
                      </section>
                    )}
                  </>
                ) : (
                  <p className="py-10 text-center text-sm text-slate-400">
                    {isProcessing
                      ? 'Generating structured summary from transcript...'
                      : 'Summary is not available until a transcript is processed.'}
                  </p>
                )}
              </div>
            )}

            {/* GROUNDED AI TUTOR CHAT TAB */}
            {rightTab === 'chat' && (
              <div className="flex h-[640px] flex-col">
                <div className="border-b border-slate-800 p-3">
                  <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Teaching mode">
                    {TEACHING_MODES.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        role="radio"
                        aria-checked={mode === m.id}
                        title={m.hint}
                        onClick={() => setMode(m.id)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                          mode === m.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-4">
                  {messages.length === 0 ? (
                    <div className="py-10 text-center">
                      <Sparkles className="mx-auto h-8 w-8 text-indigo-400/70" />
                      <p className="mt-2 text-sm font-medium text-white">
                        Ask anything about this video
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        Vidora retrieves matching transcript chunks and answers with clickable
                        timestamp citations.
                      </p>
                    </div>
                  ) : (
                    messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`rounded-2xl p-3.5 text-sm ${
                          msg.role === 'user'
                            ? 'ml-8 bg-indigo-600/20 text-indigo-50 border border-indigo-500/30'
                            : 'mr-4 bg-slate-900/90 text-slate-200 border border-slate-800'
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                          <span className="font-medium capitalize">
                            {msg.role === 'user' ? 'You' : `Vidora (${msg.mode ?? 'tutor'})`}
                          </span>
                          {msg.role === 'assistant' && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleGenerateAudio(msg.content, 'AI Tutor Answer', msg.id)
                              }
                              className="inline-flex items-center gap-1 text-indigo-300 hover:text-indigo-200"
                            >
                              <Volume2 className="h-3 w-3" /> Listen
                            </button>
                          )}
                        </div>

                        {msg.insufficientEvidence && (
                          <div className="mb-2 inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                            <AlertTriangle className="h-3 w-3" /> Limited or no direct video evidence
                          </div>
                        )}

                        <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>

                        {msg.generalKnowledgeNote && (
                          <div className="mt-3 rounded-xl border border-slate-700/80 bg-slate-950/60 p-2.5 text-xs text-slate-300">
                            <span className="font-semibold text-slate-200">
                              Additional general knowledge (outside video):{' '}
                            </span>
                            {msg.generalKnowledgeNote}
                          </div>
                        )}

                        {msg.citations.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {msg.citations.map((cit) => (
                              <button
                                key={cit.chunkId}
                                type="button"
                                onClick={() => seekVideoTo(cit.startMs)}
                                title={cit.excerpt}
                                className="inline-flex items-center gap-1 rounded-md bg-indigo-500/15 px-2 py-0.5 font-mono text-[11px] text-indigo-300 transition hover:bg-indigo-500/30"
                              >
                                <Clock className="h-3 w-3" />
                                {formatMs(cit.startMs)}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                  {asking && (
                    <div className="flex items-center gap-2 text-xs text-slate-400">
                      <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                      Retrieving transcript evidence and drafting answer...
                    </div>
                  )}
                </div>

                <form onSubmit={handleAsk} className="border-t border-slate-800 p-3">
                  <div className="flex gap-2">
                    <label htmlFor="chat-question-input" className="sr-only">
                      Ask a question about this video
                    </label>
                    <input
                      id="chat-question-input"
                      type="text"
                      disabled={video.status !== 'ready' || asking}
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      placeholder={
                        video.status === 'ready'
                          ? 'Ask a grounded question about this video...'
                          : 'Waiting for transcript processing...'
                      }
                      className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                    />
                    <button
                      type="submit"
                      disabled={video.status !== 'ready' || asking || !question.trim()}
                      aria-label="Send question"
                      className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-white transition hover:bg-indigo-500 disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* NOTES TAB */}
            {rightTab === 'notes' && (
              <div className="flex h-[640px] flex-col p-4">
                <form onSubmit={handleCreateNote} className="space-y-2.5 border-b border-slate-800 pb-4">
                  <label htmlFor="note-textarea" className="sr-only">
                    Add learning note
                  </label>
                  <textarea
                    id="note-textarea"
                    rows={3}
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Write a key insight or study note..."
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                      <input
                        type="checkbox"
                        checked={attachTimestamp}
                        onChange={(e) => setAttachTimestamp(e.target.checked)}
                        className="rounded border-slate-600 bg-slate-900"
                      />
                      Link timestamp ({formatMs(activeSeekMs)})
                    </label>
                    <button
                      type="submit"
                      disabled={savingNote || !noteInput.trim()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" /> Save Note
                    </button>
                  </div>
                </form>

                <div className="mt-4 flex-1 overflow-y-auto space-y-3">
                  {notes.length === 0 ? (
                    <p className="py-8 text-center text-sm text-slate-400">
                      No saved notes yet. Capture concepts as you watch.
                    </p>
                  ) : (
                    notes.map((note) => (
                      <div
                        key={note.id}
                        className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          {note.sourceStartMs !== null ? (
                            <button
                              type="button"
                              onClick={() => seekVideoTo(note.sourceStartMs!)}
                              className="inline-flex items-center gap-1 rounded bg-indigo-500/15 px-2 py-0.5 font-mono text-[11px] text-indigo-300 hover:bg-indigo-500/30"
                            >
                              <Clock className="h-3 w-3" />
                              {formatMs(note.sourceStartMs)}
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-500">General note</span>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteNote(note.id)}
                            aria-label="Delete note"
                            className="text-slate-500 hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap text-sm text-slate-200">
                          {note.content}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

