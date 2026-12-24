# Vidora REST API Contract

Interactive OpenAPI/Swagger documentation is served at `GET /api/docs` when the API is running.

## Error Envelope

All error responses use a consistent structure without stack traces or secrets:

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Human-readable explanation",
  "requestId": "uuid",
  "retryable": false
}
```

## Endpoints

### Health
- `GET /api/health/live` — Liveness probe
- `GET /api/health/ready` — Readiness probe verifying PostgreSQL and Redis connectivity

### Authentication
- `POST /api/auth/register` — Create account, sets HttpOnly session cookie and returns JWT
- `POST /api/auth/login` — Authenticate user
- `POST /api/auth/logout` — Clear session cookie
- `GET /api/auth/me` — Current authenticated user profile

### Users & Privacy
- `GET /api/users/me` — Profile details
- `PATCH /api/users/me` — Update display name and preferred language
- `GET /api/users/me/export` — Download full JSON export of user data
- `DELETE /api/users/me` — Permanently delete user account and cascade all associated records

### Videos, Transcripts, Summaries & Notes
- `POST /api/videos` — Validate YouTube URL, deduplicate, persist record, enqueue worker job
- `GET /api/videos` — Paginated list of current user's videos (`page`, `pageSize`, `search`, `status`)
- `GET /api/videos/:id` — Video metadata, status, and readiness flags
- `GET /api/videos/:id/status` — Named processing stage, retryability, and error details
- `POST /api/videos/:id/retry` — Safely re-enqueue failed/no-transcript video
- `PATCH /api/videos/:id/favorite` — Heart/pin a video to keep permanently (`expiresAt = null`) or unsave (`expiresAt = now + VIDEO_RETENTION_HOURS`)
- `DELETE /api/videos/:id` — Delete video and associated artifacts
- `GET /api/videos/:id/summary` — Quick summary, detailed sections, key takeaways, terminology, chapters
- `POST /api/videos/:id/summary/regenerate` — Quota-controlled summary regeneration
- `GET /api/videos/:id/transcript` — Paginated/searchable timestamped transcript chunks + provenance
- `GET /api/videos/:id/notes` — List user's saved notes for video
- `POST /api/videos/:id/notes` — Save note with optional `sourceStartMs`/`sourceEndMs`
- `DELETE /api/videos/:id/notes/:noteId` — Delete note

### Grounded AI Chat
- `POST /api/videos/:id/chat` — Hybrid vector + keyword retrieval, teaching mode (`teacher`, `friend`, `beginner`, `technical_mentor`), validated timestamp citations, and abstention when evidence is absent
- `GET /api/videos/:id/conversations` — List user's conversations for video
- `GET /api/conversations/:id/messages` — Authorized conversation message history

### On-Demand Text-to-Speech & Usage
- `POST /api/videos/:id/audio` — Generate or reuse cached TTS audio and return short-lived signed playback URL
- `GET /api/audio/:id/stream?token=...` — Stream private audio after verifying HMAC signature & expiry
- `GET /api/usage` — Daily quotas (`videos`, `chat`, `tts`) and cumulative estimated cost

