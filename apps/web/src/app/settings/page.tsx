'use client';

import type { UsageSummary } from '@vidora/contracts';
import { Download, Save, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/auth-provider';
import { ApiClientError, api } from '@/lib/api';

export default function SettingsPage() {
  const { user, loading, setUser, notify } = useAuth();
  const router = useRouter();
  const [name, setName] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState('en');
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
      return;
    }
    if (user) {
      setName(user.name);
      setPreferredLanguage(user.preferredLanguage);
      void api.usage.get().then(setUsage).catch(() => {});
    }
  }, [loading, user, router]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.users.updateProfile({ name, preferredLanguage });
      setUser(updated);
      notify('success', 'Profile preferences updated.');
    } catch (err) {
      notify('error', err instanceof ApiClientError ? err.message : 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    try {
      const data = await api.users.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vidora-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify('success', 'Your data export has been downloaded.');
    } catch {
      notify('error', 'Failed to export account data.');
    }
  };

  const handleDeleteAccount = async () => {
    if (
      !window.confirm(
        'Permanently delete your Vidora account and all videos, transcripts, notes, and chat history? This cannot be undone.',
      )
    ) {
      return;
    }
    try {
      await api.users.deleteAccount();
      setUser(null);
      notify('info', 'Account and associated data permanently deleted.');
      router.push('/');
    } catch {
      notify('error', 'Failed to delete account.');
    }
  };

  if (loading || !user) return null;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Settings & Data Controls</h1>
        <p className="mt-1 text-sm text-slate-400">
          Manage your learning profile, preferred transcript language, usage, and privacy controls.
        </p>
      </div>

      <form onSubmit={handleSave} className="rounded-2xl border border-slate-800 bg-[#121829] p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">Profile</h2>
        <div>
          <label htmlFor="settings-email" className="block text-sm font-medium text-slate-300">
            Email
          </label>
          <input
            id="settings-email"
            type="email"
            disabled
            value={user.email}
            className="mt-1.5 w-full rounded-xl border border-slate-800 bg-slate-900/50 px-3.5 py-2.5 text-sm text-slate-400"
          />
        </div>
        <div>
          <label htmlFor="settings-name" className="block text-sm font-medium text-slate-300">
            Display Name
          </label>
          <input
            id="settings-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="settings-lang" className="block text-sm font-medium text-slate-300">
            Preferred Language
          </label>
          <select
            id="settings-lang"
            value={preferredLanguage}
            onChange={(e) => setPreferredLanguage(e.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
          >
            <option value="en">English (en)</option>
            <option value="es">Spanish (es)</option>
            <option value="fr">French (fr)</option>
            <option value="de">German (de)</option>
            <option value="hi">Hindi (hi)</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Saving...' : 'Save Changes'}
        </button>
      </form>

      {usage && (
        <section className="rounded-2xl border border-slate-800 bg-[#121829] p-6">
          <h2 className="text-base font-semibold text-white">Daily Quotas & Usage</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-3 text-sm">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-slate-400">Videos submitted</div>
              <div className="mt-1 text-lg font-semibold text-white">
                {usage.dailyVideosUsed} / {usage.dailyVideosLimit}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-slate-400">AI questions asked</div>
              <div className="mt-1 text-lg font-semibold text-white">
                {usage.dailyChatUsed} / {usage.dailyChatLimit}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
              <div className="text-slate-400">Audio generations</div>
              <div className="mt-1 text-lg font-semibold text-white">
                {usage.dailyTtsUsed} / {usage.dailyTtsLimit}
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-slate-800 bg-[#121829] p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">Privacy & Data Controls</h2>
        <p className="text-sm text-slate-400">
          Vidora stores only metadata, normalized transcripts, summaries, notes, conversations, and
          on-demand audio you generate. You can export or permanently delete your data at any time.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
          >
            <Download className="h-4 w-4" />
            Export My Data (JSON)
          </button>
          <button
            type="button"
            onClick={handleDeleteAccount}
            className="inline-flex items-center gap-2 rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-2 text-sm font-medium text-red-200 transition hover:bg-red-900/50"
          >
            <Trash2 className="h-4 w-4" />
            Delete Account & Data
          </button>
        </div>
      </section>
    </div>
  );
}

