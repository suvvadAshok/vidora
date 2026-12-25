# Multi-Source Video & Content Ingestion — Design & Implementation Guide

> **Goal:** Extend Vidora beyond YouTube so users can learn from **uploaded video/audio files** (e.g., downloaded Instagram Reels, podcasts, lecture/meeting recordings, voice notes) and **pasted links + captions/transcripts/notes**, while keeping the existing chunking, `pgvector` search, summarization, chapters, teaching-mode Q&A, notes, and TTS pipeline unified.

---

## 1. Scope & Phasing

### Phase 1 (Core Multi-Source Support)
1. **YouTube URL (`sourcePlatform: 'youtube'`)** — Existing flow via public metadata + caption tracks (unchanged).
2. **Direct Media Upload (`sourcePlatform: 'upload'`)** — Upload local video or audio files (`.mp4`, `.mov`, `.webm`, `.mp3`, `.m4a`, `.wav`, `.ogg`) → extract audio via `ffmpeg` → transcribe with millisecond timestamps via Speech-to-Text (`OpenAI Whisper` or `mock` adapter).
3. **Manual / Bookmark + Text (`sourcePlatform: 'manual'`)** — Paste an optional reference URL (e.g., an Instagram Reel, TikTok, or article link) along with a title and caption, transcript, or notes → skip media fetching and go straight to chunking, embeddings, structured summary, and deep-dive Q&A.

### Phase 2 (Planned Follow-Ups)
- **Library-Wide Search & Cross-Video Chat:** Query `pgvector` across all of a user's indexed items (not just one `videoId`) so users can ask *"Which of my saved Reels talked about X?"* or *"Summarize everything I saved on topic Y."*
- **Additional Permitted URL Adapters:** Podcast RSS feeds (direct public audio enclosures), Vimeo (public captions), or Instagram Graph API (for a user's own connected Creator/Business account).
- **Instagram Saved Export Importer:** Bulk-import a user's official Instagram "Download Your Information → Saved" JSON export as `manual` bookmarks.

---

## 2. End-to-End Architecture

Stages 3–6 of the worker pipeline (`chunking → embedding → summarizing → ready`) remain **100% platform-agnostic**. Only intake (API) and Stages 1–2 (`metadata → transcript`) branch by `sourcePlatform`.

```mermaid
flowchart TD
    U[User / Web App] --> T1["Tab 1: YouTube URL\nPOST /api/videos"]
    U --> T2["Tab 2: Upload Media\nPOST /api/videos/upload"]
    U --> T3["Tab 3: Link + Notes/Transcript\nPOST /api/videos/manual"]

    T1 --> API[NestJS API]
    T2 --> API
    T3 --> API

    API -->|"upload only"| ST[(Private Storage\nmedia/<userId>/<videoId>.ext)]
    API --> DB[(PostgreSQL + pgvector)]
    API --> Q[(Redis / BullMQ)]

    Q --> W[Vidora Worker]
    W -->|"youtube"| A1[YouTubeVideoSourceAdapter]
    W -->|"upload"| A2["UploadedMediaAdapter\n(ffprobe + ffmpeg + STT Whisper)"]
    W -->|"manual"| A3[ManualTextAdapter]

    A1 --> NORM[Normalize Transcript Segments]
    A2 --> NORM
    A3 --> NORM

    NORM --> CHUNK[Semantic Chunking]
    CHUNK --> EMB[Batch Embeddings -> pgvector]
    EMB --> SUM[Structured Summary + Chapters]
    SUM --> READY[Video Status: ready]
```

---

## 3. Prerequisites & Environment Configuration

### System Dependencies
- **`ffmpeg` and `ffprobe`** must be installed on the worker host (and in the worker Docker image if containerized) for:
  - Inspecting media duration and verifying the uploaded file is valid audio/video (`ffprobe`).
  - Extracting and compressing audio to mono 16 kHz MP3/WAV (`ffmpeg`) before sending to Whisper.
  - Splitting long audio files into segments under OpenAI Whisper's 25 MB per-request limit.

### Environment Variables (`packages/config/src/index.ts` & `.env.example`)
`STT_PROVIDER` and `STT_API_KEY` already exist in `packages/config/src/index.ts`. Add the following settings:

| Variable | Default | Purpose |
| --- | --- | --- |
| `STT_PROVIDER` | `mock` | `mock` \| `openai` (existing) |
| `STT_API_KEY` | `""` | Falls back to `LLM_API_KEY` if empty when `STT_PROVIDER=openai` |
| `STT_MODEL` | `whisper-1` | OpenAI transcription model (`whisper-1` or `gpt-4o-mini-transcribe`) |
| `MAX_UPLOAD_MB` | `100` | Maximum uploaded media file size in MB |
| `MAX_UPLOAD_DURATION_SECONDS` | `3600` | Maximum media duration (1 hour) to bound STT cost |
| `FFMPEG_PATH` | `ffmpeg` | Path to `ffmpeg` binary |
| `FFPROBE_PATH` | `ffprobe` | Path to `ffprobe` binary |

### Important Fix: Shared Storage Directory Resolution
Currently, `apps/api/src/common/storage.service.ts` and `apps/worker/src/retention.ts` both resolve `OBJECT_STORAGE_LOCAL_DIR` using `path.resolve(process.cwd(), config.OBJECT_STORAGE_LOCAL_DIR)`.
When running `pnpm dev:api` (`cwd = apps/api`) and `pnpm dev:worker` (`cwd = apps/worker`), a relative `./storage` resolves to **two different folders**.

**Fix before Phase 1 upload work:**
- Resolve relative `OBJECT_STORAGE_LOCAL_DIR` against the **monorepo root** (or a shared helper in `@vidora/config`, e.g., `resolveStorageDir(config)`), so `apps/api` and `apps/worker` always read and write the exact same storage directory.

---

## 4. Database Schema Changes (`packages/database`)

`Video.sourcePlatform` and `Transcript.sourceType` are already flexible `String` columns in `packages/database/prisma/schema.prisma`. Add nullable columns on `Video` for uploaded media and manual source text:

```prisma
model Video {
  // ...existing fields...
  mediaStorageKey String?   // Private storage key for uploaded video/audio
  mediaMimeType   String?   // e.g. "video/mp4", "audio/mpeg"
  mediaSizeBytes  Int?      // File size in bytes for quota/streaming
  sourceText      String?   // Raw pasted transcript/notes for 'manual' ingestion
}
```

Create a Prisma migration:
```bash
pnpm --filter @vidora/database prisma migrate dev --name add_multi_source_media_fields
```

No changes are needed to `Transcript`, `TranscriptChunk`, `Summary`, `Chapter`, `Conversation`, `Message`, `LearningNote`, or `UsageRecord`.

---

## 5. Shared Contracts (`packages/contracts`)

### 5.1 Platform & Source Types
1. **`packages/contracts/src/url.ts`**:
   - Update `SupportedPlatform`:
     ```ts
     export type SupportedPlatform = 'youtube' | 'upload' | 'manual';
     ```
   - Keep `parseAndValidateVideoUrl()` strictly for YouTube URLs.
   - Add `validateOptionalReferenceUrl(rawUrl: string)` for `manual` bookmarks: enforces `http:` / `https:`, rejects private/loopback IPs, embedded credentials, and non-standard ports (reusing the existing SSRF regex), while allowing any public hostname (e.g., `instagram.com`, `tiktok.com`, etc.).

2. **`packages/contracts/src/schemas.ts`**:
   - Expand `TranscriptSourceTypeSchema`:
     ```ts
     export const TranscriptSourceTypeSchema = z.enum([
       'youtube_captions',
       'user_upload_stt',
       'manual_text',
       'mock_captions',
     ]);
     ```
   - Add `SubmitManualSourceRequestSchema`:
     ```ts
     export const SubmitManualSourceRequestSchema = z.object({
       title: z.string().trim().min(1).max(200),
       sourceUrl: z.string().trim().max(2048).optional(),
       text: z.string().trim().min(20).max(200_000),
       language: z.string().trim().min(2).max(16).optional(),
       idempotencyKey: z.string().trim().min(1).max(128).optional(),
     });
     ```
   - Update `VideoItemSchema`:
     - Make `embedUrl` nullable (`z.string().nullable()`).
     - Add `mediaUrl: z.string().nullable()` (signed streaming URL for `upload` items) and `mediaMimeType: z.string().nullable()`.

---

## 6. AI & Transcription Layer (`packages/ai`)

### 6.1 Speech-to-Text (`SttProvider`)
Add `SttProvider` to `packages/ai/src/types.ts`:
```ts
export interface SttTranscriptionResult {
  language: string;
  durationSeconds: number | null;
  segments: RawTranscriptSegment[];
  provider: string;
  model: string;
  estimatedCostUsd: number;
}

export interface SttProvider {
  readonly name: string;
  readonly model: string;
  transcribeAudioFile(input: {
    filePath: string;
    language?: string;
  }): Promise<SttTranscriptionResult>;
}
```

Implement two adapters:
1. **`OpenAiSttProvider`** (`packages/ai/src/adapters/openai-stt.ts`):
   - Calls `POST https://api.openai.com/v1/audio/transcriptions` with `multipart/form-data`:
     - `model`: `config.STT_MODEL` (default `whisper-1`)
     - `response_format`: `verbose_json`
     - `timestamp_granularities[]`: `segment`
   - Maps returned `segments` (`{ start, end, text }`) into `RawTranscriptSegment[]` (`startMs`, `endMs`).
   - Estimates cost at `\$0.006 / minute` (`durationSeconds / 60 * 0.006`) for `UsageRecord`.
2. **`MockSttProvider`** (`packages/ai/src/adapters/mock.ts`):
   - Deterministic timestamped transcript segments so all automated tests and offline local dev run without API keys.

### 6.2 Audio Extraction & Chunking Helper (`packages/ai/src/media/ffmpeg.ts`)
For `upload` videos in the worker:
1. Run `ffprobe` to verify valid audio/video streams and read `durationSeconds`.
   - Reject if duration exceeds `MAX_UPLOAD_DURATION_SECONDS`.
   - Reject if no audio track exists (`NO_AUDIO_TRACK`).
2. Run `ffmpeg` to extract audio into a temp directory (`os.tmpdir()`):
   - Mono, 16 kHz, 64 kbps MP3 (`-vn -ac 1 -ar 16000 -b:a 64k`).
   - At 64 kbps, 1 hour of audio is ~28.8 MB. If the extracted file exceeds 24 MB, split into 20-minute chunks (`-f segment -segment_time 1200`), transcribe each chunk in order, and offset `startMs`/`endMs` by `chunkIndex * 1200 * 1000`.
3. Always clean up temporary audio files in a `finally` block.

### 6.3 Platform Adapter Registry
Update `VideoSourceAdapter` in `packages/ai/src/types.ts`:
- Change `readonly platform: SupportedPlatform`.
- Pass a `VideoSourceContext` object (`videoId`, `sourceVideoId`, `canonicalUrl`, `title`, `mediaStorageKey`, `sourceText`, `preferredLanguage`) to `fetchMetadata` and `fetchTranscript`.
- In `packages/ai/src/factory.ts`, return `getVideoSourceAdapter(platform)` supporting:
  - `'youtube'` → `YouTubeVideoSourceAdapter` (or `MockVideoSourceAdapter` when `VIDEO_ADAPTER_MODE=mock`)
  - `'upload'` → `UploadedMediaSourceAdapter` (uses `ffprobe`, `ffmpeg`, and `SttProvider`)
  - `'manual'` → `ManualTextSourceAdapter` (splits `sourceText` into paragraphs/sentences with synthetic sequential timestamps so chunking, citations, and Q&A work seamlessly)

---

## 7. API Endpoints (`apps/api`)

### 7.1 `POST /api/videos/upload`
- Accepts `multipart/form-data` (NestJS `@UseInterceptors(FileInterceptor('file', ...))` using `@nestjs/platform-express` / `multer`).
- Fields: `file` (required), `title` (optional, defaults to sanitized filename), `sourceUrl` (optional reference link, e.g., Instagram Reel URL), `language` (optional).
- Validation:
  - Allowed MIME types: `video/mp4`, `video/quicktime`, `video/webm`, `audio/mpeg`, `audio/mp4`, `audio/x-m4a`, `audio/wav`, `audio/ogg`.
  - Max size: `MAX_UPLOAD_MB` (default 100 MB).
  - Enforces daily video quota (`video_submit`).
- Persistence:
  - Computes SHA-256 hash of the uploaded buffer as `sourceVideoId` (enables automatic per-user deduplication if the same file is uploaded twice!).
  - Writes file to `PrivateStorageService` at `media/<ownerId>/<videoId>.<ext>`.
  - Creates `Video` (`sourcePlatform: 'upload'`, `mediaStorageKey`, `mediaMimeType`, `mediaSizeBytes`, `canonicalUrl: validatedSourceUrl ?? 'upload://<filename>'`) and `ProcessingJob`.
  - Enqueues the same BullMQ `video_ingestion` job.

### 7.2 `GET /api/videos/:id/media?token=...`
- Streams the uploaded media file to the authenticated user's browser player.
- Uses the existing HMAC-SHA256 `signPlaybackToken` / `verifyPlaybackToken` pattern from `PrivateStorageService` (same security model as `/api/audio/:id/stream`).
- Supports HTTP `Range` requests (`206 Partial Content`, `Accept-Ranges: bytes`, `Content-Range`) so `<video>` and `<audio>` elements can **seek instantly** when the user clicks a timestamp citation or chapter!

### 7.3 `POST /api/videos/manual`
- Validates body with `SubmitManualSourceRequestSchema` (and `validateOptionalReferenceUrl` if `sourceUrl` is provided).
- Computes SHA-256 hash of `title + text` as `sourceVideoId`.
- Creates `Video` (`sourcePlatform: 'manual'`, `title`, `canonicalUrl: sourceUrl ?? 'manual://<hash>'`, `sourceText: text`) and `ProcessingJob`, then enqueues BullMQ job.

### 7.4 Platform-Aware `mapVideo()` & Cleanup
- In `apps/api/src/videos/videos.service.ts`:
  - `embedUrl`: `https://www.youtube-nocookie.com/embed/${video.sourceVideoId}` **only** when `sourcePlatform === 'youtube'`, else `null`.
  - `mediaUrl`: signed `/api/videos/${video.id}/media?token=...` when `sourcePlatform === 'upload'` and `mediaStorageKey` is present, else `null`.
  - `thumbnailUrl`: only default to `i.ytimg.com` when `sourcePlatform === 'youtube'`.
  - `deleteVideo()`: delete `video.mediaStorageKey` from `PrivateStorageService` in addition to `audioAssets`.

---

## 8. Worker & Retention Updates (`apps/worker`)

### 8.1 `apps/worker/src/processor.ts`
- Resolve the source adapter via `providers.getVideoSourceAdapter(video.sourcePlatform)`.
- Stage 1 (`metadata`):
  - For `youtube`: fetches YouTube metadata.
  - For `upload`: runs `ffprobe` to get `durationSeconds` and preserves user-provided title.
  - For `manual`: preserves user-provided title and language.
- Stage 2 (`transcript`):
  - For `youtube`: fetches caption XML tracks.
  - For `upload`: extracts audio with `ffmpeg` and transcribes via `SttProvider`; records STT usage in `UsageRecord` (`operation: 'stt_transcribe'`).
  - For `manual`: converts `video.sourceText` into normalized segments.
- Stages 3–6 (`chunking`, `embedding`, `summarizing`, `ready`): **no changes required**.

### 8.2 `apps/worker/src/retention.ts`
- Include `mediaStorageKey` in the expired-videos query and delete both `audioAssets` and `mediaStorageKey` files when non-favorited videos expire.

---

## 9. Frontend UI Updates (`apps/web`)

### 9.1 Dashboard Intake Card (`apps/web/src/app/dashboard/page.tsx`)
Replace the single YouTube URL input with a clean 3-tab intake card:
1. **YouTube URL** — Existing URL input (`POST /api/videos`).
2. **Upload Video / Audio** — Drag-and-drop or file picker (`.mp4`, `.mov`, `.webm`, `.mp3`, `.m4a`, `.wav`), optional title, optional reference link (e.g., Instagram Reel URL), client-side file size check, and upload progress indicator (`POST /api/videos/upload`).
3. **Link + Notes / Transcript** — Title, optional URL bookmark, and textarea for pasting a Reel's caption, transcript, or notes (`POST /api/videos/manual`).

Add a platform badge on each library card (`YouTube`, `Uploaded`, `Notes`).

### 9.2 Learning Workspace Player (`apps/web/src/app/videos/[id]/page.tsx`)
Render the left-hand media panel based on `video.sourcePlatform`:
- **`youtube`**: Existing YouTube iframe player with timestamp seeking.
- **`upload`**: Native HTML5 `<video controls>` (or `<audio controls>` for audio MIME types) pointed at `video.mediaUrl`, wired to a React ref so clicking any chapter or chat citation sets `mediaRef.current.currentTime = startMs / 1000` and plays.
- **`manual`**: Compact source card showing the title, optional clickable external link (opens in new tab with `rel="noopener noreferrer"`), and word count — giving more screen space to Summary, Transcript, Notes, and Q&A Chat.

---

## 10. Security, Quotas & Cost Controls

- **File Validation:** Enforce strict MIME allowlist, file size limit (`MAX_UPLOAD_MB`), and `ffprobe` validation before transcription. Never pass unsanitized filenames to shell commands — always invoke `ffmpeg`/`ffprobe` with `execFile` (argument arrays, `shell: false`).
- **Path Traversal Prevention:** Store uploaded files under generated UUID keys (`media/<ownerId>/<videoId>.<ext>`), never user-supplied filenames.
- **Tenant Isolation:** Signed media streaming tokens bind `(videoId, ownerId, exp)` with HMAC-SHA256; all DB queries remain scoped by `ownerId`.
- **Cost & Retention:**
  - Record Whisper transcription duration and estimated cost (`\$0.006/min`) in `UsageRecord`.
  - Cap max upload duration (`MAX_UPLOAD_DURATION_SECONDS`) and enforce `DAILY_VIDEO_QUOTA`.
  - Non-favorited uploads are automatically cleaned up from both DB and disk by `retention.ts` after `VIDEO_RETENTION_HOURS`.

---

## 11. Testing & Verification Plan

1. **Unit Tests (`pnpm test`)**
   - `packages/contracts`: `validateOptionalReferenceUrl` SSRF checks (blocks `localhost`, `127.0.0.1`, private IPs, `file://`, custom ports; allows public `instagram.com` URLs).
   - `packages/ai`: `ManualTextSourceAdapter`, `MockSttProvider`, and Whisper segment-to-millisecond mapping + chunk offset math.
2. **API & Worker Integration Tests (Mock Mode)**
   - Upload a small test MP4/MP3 fixture → verify `POST /api/videos/upload` returns `201`, worker reaches `ready`, transcript/summary/chat work, `GET /api/videos/:id/media` supports `Range` requests and rejects invalid tokens, and `DELETE /api/videos/:id` removes the stored file.
   - Submit a `manual` source with an Instagram URL + notes → verify worker reaches `ready` and grounded Q&A answers from the text.
   - Verify tenant isolation: User B cannot stream User A's uploaded media or read User A's manual notes.
3. **Live Smoke Test (Real OpenAI Key)**
   - Set `STT_PROVIDER=openai`, `LLM_PROVIDER=openai`, `EMBEDDING_PROVIDER=openai` in `.env`.
   - Upload a real 30–60s downloaded Instagram Reel `.mp4` → confirm Whisper timestamps align with `<video>` seeking, chapters generate accurately, and Q&A cites real timestamps.
4. **Quality Gates**
   - `pnpm typecheck && pnpm lint && pnpm test && pnpm build` must all pass cleanly.

---

## 12. Phase 1 Implementation Checklist

1. [ ] Add shared `resolveStorageDir()` helper and new STT/upload env vars in `packages/config`.
2. [ ] Add `mediaStorageKey`, `mediaMimeType`, `mediaSizeBytes`, `sourceText` to `packages/database/prisma/schema.prisma` and run migration.
3. [ ] Update `packages/contracts` (`SupportedPlatform`, `TranscriptSourceType`, `SubmitManualSourceRequestSchema`, `validateOptionalReferenceUrl`, `VideoItemSchema`).
4. [ ] Implement `SttProvider` (`OpenAiSttProvider`, `MockSttProvider`), `ffmpeg` helper, `UploadedMediaSourceAdapter`, `ManualTextSourceAdapter`, and adapter registry in `packages/ai`.
5. [ ] Add `POST /api/videos/upload`, `GET /api/videos/:id/media` (with `Range` support), `POST /api/videos/manual`, and platform-aware `mapVideo()` / `deleteVideo()` in `apps/api`.
6. [ ] Update `apps/worker/src/processor.ts` and `apps/worker/src/retention.ts` to use the adapter registry and clean up uploaded media files.
7. [ ] Update `apps/web` Dashboard (3-tab submission form) and Video Workspace (HTML5 `<video>`/`<audio>` player with timestamp seek + manual source card).
8. [ ] Add unit & E2E tests and run `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.

