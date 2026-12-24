'use client';

import { parseAndValidateVideoUrl } from '@vidora/contracts';
import {
  ArrowRight,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  Headphones,
  MessageSquareQuote,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { ApiClientError, api } from '@/lib/api';

export default function LandingPage() {
  const { user, notify } = useAuth();
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const validated = parseAndValidateVideoUrl(url);
    if (!validated.ok) {
      setError(validated.message);
      return;
    }

    if (!user) {
      sessionStorage.setItem('vidora_pending_url', validated.data.canonicalUrl);
      router.push('/register');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.videos.submit({ url: validated.data.canonicalUrl });
      notify('success', res.reused ? 'Opened existing video workspace.' : 'Video queued for processing.');
      router.push(`/videos/${res.video.id}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to submit video.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:py-20">
      <section className="text-center">
        <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-1 text-xs font-medium text-indigo-300">
          <Sparkles className="h-3.5 w-3.5" />
          Grounded AI Learning Companion
        </div>
        <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-bold tracking-tight text-white sm:text-5xl lg:text-6xl">
          Turn videos into <span className="text-indigo-400">understanding</span>.
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-base text-slate-300 sm:text-lg">
          Summarize, ask grounded questions with clickable timestamp citations, switch explanation
          modes, save notes, and listen — in one focused learning workspace.
        </p>

        <form
          onSubmit={handleSubmit}
          className="mx-auto mt-9 flex max-w-2xl flex-col gap-3 sm:flex-row"
        >
          <label htmlFor="landing-video-url" className="sr-only">
            YouTube video URL
          </label>
          <input
            id="landing-video-url"
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Paste a supported YouTube URL (e.g. https://www.youtube.com/watch?v=...)"
            className="flex-1 rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-3.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-60"
          >
            {submitting ? 'Submitting...' : user ? 'Open Workspace' : 'Start Learning'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        {error && (
          <p role="alert" className="mx-auto mt-3 max-w-2xl text-left text-sm text-red-400">
            {error}
          </p>
        )}

        <p className="mx-auto mt-4 flex max-w-2xl items-center justify-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
          Supported source: public YouTube URLs through permitted metadata and caption access.
          Videos without available captions show an explicit status rather than fabricated results.
        </p>
      </section>

      <section className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            icon: Clock,
            title: 'Chapters & Transcripts',
            desc: 'Timestamped segments and validated chapters that jump directly to the moment in the video.',
          },
          {
            icon: MessageSquareQuote,
            title: 'Grounded Q&A + Citations',
            desc: 'Answers backed by retrieved transcript chunks. If the video does not cover it, Vidora says so.',
          },
          {
            icon: BookOpenCheck,
            title: '4 Teaching Modes',
            desc: 'Switch between Teacher, Friend, Beginner, and Technical Mentor over the same grounded evidence.',
          },
          {
            icon: Headphones,
            title: 'Notes & On-Demand Audio',
            desc: 'Capture timestamped learning notes and listen to cached audio readouts of summaries or answers.',
          },
        ].map((item) => (
          <div
            key={item.title}
            className="rounded-2xl border border-slate-800 bg-[#121829] p-6 transition hover:border-slate-700"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <item.icon className="h-5 w-5" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-white">{item.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">{item.desc}</p>
          </div>
        ))}
      </section>

      <section className="mt-16 rounded-2xl border border-slate-800 bg-[#121829] p-6 sm:p-8">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div>
            <h2 className="text-xl font-semibold text-white">How Vidora works</h2>
            <ul className="mt-4 space-y-2.5 text-sm text-slate-300">
              {[
                '1. Paste a supported YouTube URL — validated against strict host & security rules.',
                '2. Background workers fetch metadata, normalize captions, chunk, embed, and summarize.',
                '3. Open the workspace to explore chapters, ask cited questions, take notes, and listen.',
              ].map((step) => (
                <li key={step} className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-indigo-400" />
                  <span>{step}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex shrink-0 gap-3">
            <Link
              href={user ? '/dashboard' : '/register'}
              className="rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-indigo-500"
            >
              {user ? 'Go to Dashboard' : 'Create Free Account'}
            </Link>
            {!user && (
              <Link
                href="/login"
                className="rounded-xl border border-slate-700 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:bg-slate-800"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

