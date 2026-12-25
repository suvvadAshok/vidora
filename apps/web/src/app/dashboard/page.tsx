'use client';

import {
  formatMs,
  parseAndValidateVideoUrl,
  validateOptionalReferenceUrl,
  type UsageSummary,
  type VideoItem,
} from '@vidora/contracts';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileAudio,
  FileText,
  Heart,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { ApiClientError, api } from '@/lib/api';

function StatusBadge({ status, stage }: { status: VideoItem['status']; stage: VideoItem['stage'] }) {
  if (status === 'ready') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
        <CheckCircle2 className="h-3 w-3" /> Ready
      </span>
    );
  }
  if (status === 'queued' || status === 'processing') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-indigo-300">
        <Loader2 className="h-3 w-3 animate-spin" /> {stage}
      </span>
    );
  }
  if (status === 'no_transcript') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300">
        <AlertCircle className="h-3 w-3" /> No Transcript
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-medium text-red-300">
      <AlertCircle className="h-3 w-3" /> {status === 'unsupported' ? 'Unsupported' : 'Failed'}
    </span>
  );
}

function PlatformBadge({ platform }: { platform: string }) {
  if (platform === 'upload') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-200 backdrop-blur">
        <Upload className="h-3 w-3" /> Upload
      </span>
    );
  }
  if (platform === 'manual') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/20 px-2 py-0.5 text-[11px] font-medium text-purple-200 backdrop-blur">
        <FileText className="h-3 w-3" /> Notes
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-slate-200 backdrop-blur">
      YouTube
    </span>
  );
}

function formatExpiryHint(expiresAt: string | null): string {
  if (!expiresAt) return 'Saved permanently';
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return 'Expiring soon';
  const hours = Math.ceil(diffMs / 3_600_000);
  return `Auto-deletes in ~${hours}h`;
}

export default function DashboardPage() {
  const { user, loading: authLoading, notify } = useAuth();
  const router = useRouter();

  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [intakeTab, setIntakeTab] = useState<'youtube' | 'upload' | 'manual'>('youtube');
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Upload state
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadRefUrl, setUploadRefUrl] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Manual link + notes/transcript state
  const [manualTitle, setManualTitle] = useState('');
  const [manualSourceUrl, setManualSourceUrl] = useState('');
  const [manualText, setManualText] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [listRes, usageRes] = await Promise.all([
        api.videos.list({
          page: 1,
          pageSize: 30,
          ...(search ? { search } : {}),
          ...(statusFilter ? { status: statusFilter } : {}),
          ...(favoritesOnly ? { favoritesOnly: true } : {}),
        }),
        api.usage.get(),
      ]);
      setVideos(listRes.items);
      setUsage(usageRes);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.push('/login');
      } else {
        notify('error', 'Could not load your videos.');
      }
    } finally {
      setLoadingList(false);
    }
  }, [notify, router, search, statusFilter, favoritesOnly]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push('/login');
      return;
    }
    if (user) {
      void loadData();
    }
  }, [authLoading, user, loadData, router]);

  // Poll automatically while any video is queued or processing
  useEffect(() => {
    const hasActive = videos.some((v) => v.status === 'queued' || v.status === 'processing');
    if (!hasActive) return;
    const timer = setInterval(() => {
      void loadData();
    }, 3000);
    return () => clearInterval(timer);
  }, [videos, loadData]);

  const handleSubmitVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    setUrlError(null);
    const validated = parseAndValidateVideoUrl(urlInput);
    if (!validated.ok) {
      setUrlError(validated.message);
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.videos.submit({ url: validated.data.canonicalUrl });
      setUrlInput('');
      notify(
        'success',
        res.reused ? 'This video is already in your library.' : 'Video queued for processing.',
      );
      router.push(`/videos/${res.video.id}`);
    } catch (err) {
      setUrlError(err instanceof ApiClientError ? err.message : 'Unable to submit video.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUploadMedia = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError(null);
    if (!uploadFile) {
      setUploadError('Please choose a video or audio file to upload.');
      return;
    }
    if (uploadFile.size > 100 * 1024 * 1024) {
      setUploadError('File exceeds the 100 MB upload limit.');
      return;
    }
    if (uploadRefUrl.trim()) {
      const checked = validateOptionalReferenceUrl(uploadRefUrl);
      if (!checked.ok) {
        setUploadError(checked.message);
        return;
      }
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('file', uploadFile);
      if (uploadTitle.trim()) formData.append('title', uploadTitle.trim());
      if (uploadRefUrl.trim()) formData.append('sourceUrl', uploadRefUrl.trim());
      const res = await api.videos.upload(formData);
      setUploadFile(null);
      setUploadTitle('');
      setUploadRefUrl('');
      notify(
        'success',
        res.reused ? 'This media file is already in your library.' : 'Media uploaded and queued for transcription.',
      );
      router.push(`/videos/${res.video.id}`);
    } catch (err) {
      setUploadError(err instanceof ApiClientError ? err.message : 'Unable to upload file.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    if (!manualTitle.trim()) {
      setManualError('Please enter a title.');
      return;
    }
    if (manualText.trim().length < 20) {
      setManualError('Please paste at least 20 characters of caption, transcript, or notes.');
      return;
    }
    if (manualSourceUrl.trim()) {
      const checked = validateOptionalReferenceUrl(manualSourceUrl);
      if (!checked.ok) {
        setManualError(checked.message);
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await api.videos.submitManual({
        title: manualTitle.trim(),
        sourceUrl: manualSourceUrl.trim() || undefined,
        text: manualText.trim(),
      });
      setManualTitle('');
      setManualSourceUrl('');
      setManualText('');
      notify(
        'success',
        res.reused ? 'This entry is already in your library.' : 'Content queued for indexing & summary.',
      );
      router.push(`/videos/${res.video.id}`);
    } catch (err) {
      setManualError(err instanceof ApiClientError ? err.message : 'Unable to submit content.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = async (videoId: string) => {
    try {
      await api.videos.retry(videoId);
      notify('info', 'Re-queued video for processing.');
      void loadData();
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Retry failed.');
    }
  };

  const handleToggleFavorite = async (video: VideoItem) => {
    const next = !video.isFavorite;
    try {
      const updated = await api.videos.toggleFavorite(video.id, next);
      setVideos((prev) =>
        favoritesOnly && !next
          ? prev.filter((v) => v.id !== video.id)
          : prev.map((v) => (v.id === video.id ? updated : v)),
      );
      notify(
        'success',
        next ? 'Saved permanently to your library.' : 'Removed from saved — will auto-delete after 24h.',
      );
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Could not update saved status.');
    }
  };

  const handleDelete = async (videoId: string) => {
    if (!window.confirm('Delete this video and all associated summaries, notes, and chat history?')) {
      return;
    }
    try {
      await api.videos.delete(videoId);
      setVideos((prev) => prev.filter((v) => v.id !== videoId));
      notify('success', 'Video deleted.');
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Delete failed.');
    }
  };

  if (authLoading || !user) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12">
        <div className="h-32 animate-pulse rounded-2xl bg-slate-800/60" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold text-white sm:text-3xl">Learning Dashboard</h1>
          <p className="mt-1 text-sm text-slate-400">
            Add a YouTube URL, upload a video/audio file (e.g., downloaded Reels), or paste a link with notes/transcript.
          </p>
        </div>

        {usage && (
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-lg border border-slate-800 bg-[#121829] px-3 py-1.5 text-slate-300">
              Videos today: <strong className="text-white">{usage.dailyVideosUsed}/{usage.dailyVideosLimit}</strong>
            </span>
            <span className="rounded-lg border border-slate-800 bg-[#121829] px-3 py-1.5 text-slate-300">
              Questions: <strong className="text-white">{usage.dailyChatUsed}/{usage.dailyChatLimit}</strong>
            </span>
            <span className="rounded-lg border border-slate-800 bg-[#121829] px-3 py-1.5 text-slate-300">
              Audio: <strong className="text-white">{usage.dailyTtsUsed}/{usage.dailyTtsLimit}</strong>
            </span>
          </div>
        )}
      </div>

      {/* Multi-Source Intake Card */}
      <div className="mt-6 rounded-2xl border border-slate-800 bg-[#121829] p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap gap-2 border-b border-slate-800 pb-3">
          {[
            { id: 'youtube' as const, label: 'YouTube URL', icon: Link2 },
            { id: 'upload' as const, label: 'Upload Video / Audio', icon: Upload },
            { id: 'manual' as const, label: 'Link + Notes / Transcript', icon: FileText },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setIntakeTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                intakeTab === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <tab.icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          ))}
        </div>

        {intakeTab === 'youtube' && (
          <form onSubmit={handleSubmitVideo}>
            <div className="flex flex-col gap-3 sm:flex-row">
              <label htmlFor="dashboard-video-url" className="sr-only">
                YouTube video URL
              </label>
              <input
                id="dashboard-video-url"
                type="url"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (urlError) setUrlError(null);
                }}
                placeholder="https://www.youtube.com/watch?v=..."
                className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                {submitting ? 'Submitting...' : 'Add Video'}
              </button>
            </div>
            {urlError && (
              <p role="alert" className="mt-2.5 text-sm text-red-400">
                {urlError}
              </p>
            )}
          </form>
        )}

        {intakeTab === 'upload' && (
          <form onSubmit={handleUploadMedia} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="dashboard-media-file"
                  className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-900/70 px-4 py-5 text-center transition hover:border-indigo-500/60"
                >
                  <Upload className="h-5 w-5 text-indigo-400" />
                  <span className="mt-1.5 text-sm font-medium text-white">
                    {uploadFile ? uploadFile.name : 'Choose a video or audio file (MP4, MOV, WebM, MP3, M4A, WAV)'}
                  </span>
                  <span className="mt-0.5 text-xs text-slate-400">
                    {uploadFile
                      ? `${(uploadFile.size / (1024 * 1024)).toFixed(2)} MB`
                      : 'Up to 100 MB · Transcribed automatically with timestamps'}
                  </span>
                  <input
                    id="dashboard-media-file"
                    type="file"
                    accept="video/mp4,video/quicktime,video/webm,audio/mpeg,audio/mp4,audio/wav,audio/ogg,.mp4,.mov,.webm,.mp3,.m4a,.wav,.ogg"
                    onChange={(e) => {
                      const picked = e.target.files?.[0] ?? null;
                      setUploadFile(picked);
                      if (uploadError) setUploadError(null);
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
              <input
                type="text"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                placeholder="Optional title (defaults to file name)"
                className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="url"
                value={uploadRefUrl}
                onChange={(e) => setUploadRefUrl(e.target.value)}
                placeholder="Optional source link (e.g., Instagram Reel URL)"
                className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              {uploadError ? (
                <p role="alert" className="text-sm text-red-400">
                  {uploadError}
                </p>
              ) : (
                <span className="text-xs text-slate-400">
                  Ideal for downloaded Instagram Reels, podcasts, or lecture recordings.
                </span>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                <Upload className="h-4 w-4" />
                {submitting ? 'Uploading...' : 'Upload & Transcribe'}
              </button>
            </div>
          </form>
        )}

        {intakeTab === 'manual' && (
          <form onSubmit={handleSubmitManual} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                type="text"
                value={manualTitle}
                onChange={(e) => {
                  setManualTitle(e.target.value);
                  if (manualError) setManualError(null);
                }}
                placeholder="Title (e.g., Instagram Reel: How Indexing Works)"
                className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="url"
                value={manualSourceUrl}
                onChange={(e) => setManualSourceUrl(e.target.value)}
                placeholder="Optional link (e.g., https://www.instagram.com/reel/...)"
                className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <textarea
              rows={4}
              value={manualText}
              onChange={(e) => {
                setManualText(e.target.value);
                if (manualError) setManualError(null);
              }}
              placeholder="Paste the Reel's caption, Live Captions transcript, or key points you want Vidora to summarize and explain..."
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex items-center justify-between gap-3">
              {manualError ? (
                <p role="alert" className="text-sm text-red-400">
                  {manualError}
                </p>
              ) : (
                <span className="text-xs text-slate-400">
                  Saves the link as a bookmark and builds a full summary + AI Tutor workspace.
                </span>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                {submitting ? 'Saving...' : 'Create Workspace'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Filters */}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-slate-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search videos by title or URL..."
            aria-label="Search videos"
            className="w-full rounded-xl border border-slate-800 bg-[#121829] py-2 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFavoritesOnly((prev) => !prev)}
            aria-pressed={favoritesOnly}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-medium transition ${
              favoritesOnly
                ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                : 'border-slate-800 bg-[#121829] text-slate-300 hover:border-slate-700 hover:text-white'
            }`}
          >
            <Heart className={`h-4 w-4 ${favoritesOnly ? 'fill-rose-400 text-rose-400' : ''}`} />
            Saved
          </button>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-800 bg-[#121829] px-3.5 py-2 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">All statuses</option>
            <option value="ready">Ready</option>
            <option value="processing">Processing</option>
            <option value="queued">Queued</option>
            <option value="no_transcript">No Transcript</option>
            <option value="failed">Failed</option>
          </select>
        </div>
      </div>

      {/* Video List */}
      <div className="mt-6">
        {loadingList ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-56 animate-pulse rounded-2xl bg-slate-800/50" />
            ))}
          </div>
        ) : videos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-700 bg-[#121829]/60 p-12 text-center">
            <Video className="mx-auto h-10 w-10 text-slate-500" />
            <h2 className="mt-3 text-base font-semibold text-white">No videos yet</h2>
            <p className="mt-1 text-sm text-slate-400">
              Paste any supported YouTube URL above to generate a transcript, chapters, summary, and
              grounded AI tutor.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {videos.map((video) => (
              <article
                key={video.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#121829] transition hover:border-slate-700"
              >
                <div className="relative aspect-video bg-slate-900">
                  {video.thumbnailUrl ? (
                    <img
                      src={video.thumbnailUrl}
                      alt={video.title ?? 'Video thumbnail'}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-slate-900 to-slate-950 text-slate-500">
                      {video.sourcePlatform === 'manual' ? (
                        <FileText className="h-9 w-9 text-purple-400/70" />
                      ) : video.mediaMimeType?.startsWith('audio/') ? (
                        <FileAudio className="h-9 w-9 text-sky-400/70" />
                      ) : (
                        <Video className="h-9 w-9 text-sky-400/70" />
                      )}
                    </div>
                  )}
                  <div className="absolute left-3 top-3 flex items-center gap-1.5">
                    <StatusBadge status={video.status} stage={video.stage} />
                    <PlatformBadge platform={video.sourcePlatform} />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleFavorite(video)}
                    aria-label={video.isFavorite ? 'Remove from saved videos' : 'Save video permanently'}
                    title={video.isFavorite ? 'Saved permanently (click to unsave)' : 'Click heart to save permanently'}
                    className={`absolute right-3 top-3 rounded-full p-2 backdrop-blur transition ${
                      video.isFavorite
                        ? 'bg-rose-500/25 text-rose-400 hover:bg-rose-500/35'
                        : 'bg-black/60 text-slate-300 hover:bg-black/80 hover:text-rose-300'
                    }`}
                  >
                    <Heart className={`h-4 w-4 ${video.isFavorite ? 'fill-rose-400' : ''}`} />
                  </button>
                  {video.durationSeconds !== null && (
                    <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-0.5 text-xs font-medium text-white">
                      <Clock className="h-3 w-3" />
                      {formatMs(video.durationSeconds * 1000)}
                    </span>
                  )}
                </div>

                <div className="flex flex-1 flex-col p-4">
                  <h3 className="line-clamp-2 text-sm font-semibold text-white">
                    {video.title || video.canonicalUrl}
                  </h3>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {video.isFavorite ? (
                      <span className="text-rose-300">♥ Saved permanently</span>
                    ) : (
                      <span>{formatExpiryHint(video.expiresAt)}</span>
                    )}
                  </p>
                  {video.errorMessage && (
                    <p className="mt-1.5 line-clamp-2 text-xs text-amber-300/90">
                      {video.errorMessage}
                    </p>
                  )}

                  <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                    <Link
                      href={`/videos/${video.id}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600/20 px-3 py-1.5 text-xs font-semibold text-indigo-300 transition hover:bg-indigo-600/30"
                    >
                      Open Workspace
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>

                    <div className="flex items-center gap-1">
                      {(video.status === 'failed' || video.status === 'no_transcript') && (
                        <button
                          type="button"
                          onClick={() => void handleRetry(video.id)}
                          aria-label="Retry processing"
                          title="Retry processing"
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                        >
                          <RefreshCw className="h-4 w-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDelete(video.id)}
                        aria-label="Delete video"
                        title="Delete video"
                        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-red-950/60 hover:text-red-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

