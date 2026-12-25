'use client';

import {
  formatMs,
  type LibraryChatResponse,
  type LibrarySearchHit,
  type TeachingMode,
} from '@vidora/contracts';
import {
  AlertTriangle,
  Clock,
  ExternalLink,
  FileText,
  Heart,
  Loader2,
  MessageSquare,
  Search,
  Send,
  Sparkles,
  Upload,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { ApiClientError, api } from '@/lib/api';

const TEACHING_MODES: Array<{ id: TeachingMode; label: string }> = [
  { id: 'teacher', label: 'Teacher' },
  { id: 'friend', label: 'Friend' },
  { id: 'beginner', label: 'Beginner' },
  { id: 'technical_mentor', label: 'Tech Mentor' },
];

interface LibraryTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  response?: LibraryChatResponse;
}

function SourcePill({ platform }: { platform: string }) {
  if (platform === 'upload') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
        <Upload className="h-2.5 w-2.5" /> Upload
      </span>
    );
  }
  if (platform === 'manual') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-medium text-purple-300">
        <FileText className="h-2.5 w-2.5" /> Notes
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
      YouTube
    </span>
  );
}

export default function LibraryAiPage() {
  const { user, loading: authLoading, notify } = useAuth();
  const router = useRouter();

  const [sourcePlatform, setSourcePlatform] = useState<'' | 'youtube' | 'upload' | 'manual'>('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);

  // Cross-video AI chat state
  const [mode, setMode] = useState<TeachingMode>('teacher');
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [turns, setTurns] = useState<LibraryTurn[]>([]);

  // Semantic search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<LibrarySearchHit[]>([]);
  const [lastSearched, setLastSearched] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push('/login');
    }
  }, [authLoading, user, router]);

  const handleAskLibrary = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || asking) return;

    const history = turns.slice(-6).map((t) => ({ role: t.role, content: t.content }));
    const userTurn: LibraryTurn = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };

    setTurns((prev) => [...prev, userTurn]);
    setQuestion('');
    setAsking(true);

    try {
      const res = await api.library.chat({
        question: trimmed,
        mode,
        sourcePlatform: sourcePlatform || undefined,
        favoritesOnly: favoritesOnly || undefined,
        includeGeneralKnowledge: true,
        history,
      });

      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.answer,
          response: res,
        },
      ]);
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Library chat failed.');
    } finally {
      setAsking(false);
    }
  };

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2 || searching) return;
    setSearching(true);
    try {
      const res = await api.library.search({
        q: trimmed,
        limit: 15,
        sourcePlatform: sourcePlatform || undefined,
        favoritesOnly: favoritesOnly || undefined,
      });
      setHits(res.hits);
      setLastSearched(res.query);
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Library search failed.');
    } finally {
      setSearching(false);
    }
  };

  if (authLoading || !user) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-12">
        <div className="h-64 animate-pulse rounded-2xl bg-slate-800/50" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      {/* Header + Scope Filters */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-400">
            <Sparkles className="h-3.5 w-3.5" /> Cross-Video Intelligence
          </div>
          <h1 className="mt-1 text-2xl font-bold text-white sm:text-3xl">Library AI</h1>
          <p className="mt-1 text-sm text-slate-400">
            Search and ask questions across all your YouTube videos, uploaded Reels, and saved notes at once.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter library scope by source"
            value={sourcePlatform}
            onChange={(e) =>
              setSourcePlatform(e.target.value as '' | 'youtube' | 'upload' | 'manual')
            }
            className="rounded-xl border border-slate-800 bg-[#121829] px-3.5 py-2 text-xs font-medium text-slate-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">All sources</option>
            <option value="youtube">YouTube only</option>
            <option value="upload">Uploads only</option>
            <option value="manual">Notes only</option>
          </select>

          <button
            type="button"
            onClick={() => setFavoritesOnly((prev) => !prev)}
            aria-pressed={favoritesOnly}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
              favoritesOnly
                ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                : 'border-slate-800 bg-[#121829] text-slate-300 hover:border-slate-700 hover:text-white'
            }`}
          >
            <Heart className={`h-3.5 w-3.5 ${favoritesOnly ? 'fill-rose-400 text-rose-400' : ''}`} />
            Saved only
          </button>
        </div>
      </div>

      {/* Main Two-Column Grid */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        {/* Left: Cross-Video AI Chat */}
        <section className="flex h-[680px] flex-col rounded-2xl border border-slate-800 bg-[#121829] lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <MessageSquare className="h-4 w-4 text-indigo-400" />
              Ask Across Your Library
            </div>
            <div className="flex flex-wrap gap-1">
              {TEACHING_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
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

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {turns.length === 0 ? (
              <div className="py-16 text-center">
                <Sparkles className="mx-auto h-9 w-9 text-indigo-400/70" />
                <h2 className="mt-3 text-sm font-semibold text-white">
                  Ask anything across all your saved videos &amp; Reels
                </h2>
                <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
                  Try: &ldquo;Which of my saved videos talked about vector search?&rdquo; or
                  &ldquo;Compare the main tips across my uploaded Reels.&rdquo;
                </p>
              </div>
            ) : (
              turns.map((turn) => (
                <div
                  key={turn.id}
                  className={`rounded-2xl p-3.5 text-sm ${
                    turn.role === 'user'
                      ? 'ml-8 border border-indigo-500/30 bg-indigo-600/20 text-indigo-50'
                      : 'mr-4 border border-slate-800 bg-slate-900/90 text-slate-200'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-medium">
                      {turn.role === 'user'
                        ? 'You'
                        : `Vidora Library AI (${turn.response?.matchedVideosCount ?? 0} matched)`}
                    </span>
                  </div>

                  {turn.response?.insufficientEvidence && (
                    <div className="mb-2 inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                      <AlertTriangle className="h-3 w-3" /> Limited direct evidence in your library
                    </div>
                  )}

                  <p className="whitespace-pre-wrap leading-relaxed">{turn.content}</p>

                  {turn.response?.generalKnowledgeNote && (
                    <div className="mt-3 rounded-xl border border-slate-700/80 bg-slate-950/60 p-2.5 text-xs text-slate-300">
                      <span className="font-semibold text-slate-200">
                        Additional general knowledge:{' '}
                      </span>
                      {turn.response.generalKnowledgeNote}
                    </div>
                  )}

                  {turn.response && turn.response.citations.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Sources
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {turn.response.citations.map((cit) => (
                          <Link
                            key={cit.chunkId}
                            href={`/videos/${cit.videoId}?t=${Math.floor(cit.startMs / 1000)}`}
                            title={cit.excerpt}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-200 transition hover:bg-indigo-500/25"
                          >
                            <Clock className="h-3 w-3 shrink-0" />
                            <span className="max-w-[180px] truncate">{cit.videoTitle}</span>
                            <span className="font-mono text-indigo-300">
                              {formatMs(cit.startMs)}
                            </span>
                            <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleAskLibrary} className="border-t border-slate-800 p-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask a question across your entire library..."
                aria-label="Ask across library"
                className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={asking || !question.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                {asking ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Ask
              </button>
            </div>
          </form>
        </section>

        {/* Right: Semantic Search */}
        <section className="flex h-[680px] flex-col rounded-2xl border border-slate-800 bg-[#121829] lg:col-span-5">
          <div className="border-b border-slate-800 p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
              <Search className="h-4 w-4 text-indigo-400" />
              Semantic Library Search
            </div>
            <form onSubmit={handleSemanticSearch} className="flex gap-2">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search concepts, quotes, or topics..."
                aria-label="Semantic search across library"
                className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={searching || searchQuery.trim().length < 2}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-slate-700 disabled:opacity-50"
              >
                {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Search'}
              </button>
            </form>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {hits.length > 0 ? (
              hits.map((hit) => (
                <Link
                  key={hit.chunkId}
                  href={`/videos/${hit.videoId}?t=${Math.floor(hit.startMs / 1000)}`}
                  className="block rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 transition hover:border-indigo-500/40 hover:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-1 text-xs font-semibold text-white">
                      {hit.videoTitle}
                    </span>
                    <span className="shrink-0 rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[11px] text-indigo-300">
                      {formatMs(hit.startMs)}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-slate-300">
                    {hit.text}
                  </p>
                  <div className="mt-2 flex items-center justify-between">
                    <SourcePill platform={hit.sourcePlatform} />
                    <span className="text-[10px] text-slate-500">
                      match {Math.round(Math.max(0, Math.min(1, hit.score)) * 100)}%
                    </span>
                  </div>
                </Link>
              ))
            ) : (
              <div className="py-16 text-center text-xs text-slate-400">
                {lastSearched
                  ? `No matching segments found for "${lastSearched}".`
                  : 'Search across all transcripts, uploaded Reels, and notes using hybrid vector + keyword retrieval.'}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

