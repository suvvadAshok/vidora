# Vidora System Architecture

## Design Principles

1. **Modular Monolith + Async Workers**: The NestJS API (`apps/api`) validates requests, enforces authentication/ownership/quotas, persists state in PostgreSQL, and enqueues slow work onto Redis/BullMQ. Long-running ingestion, transcript normalization, chunking, embedding, and summarization run exclusively in `apps/worker`.
2. **PostgreSQL as Source of Truth**: Both relational SaaS entities and pgvector embeddings live in PostgreSQL (`packages/database`). Job state transitions (`queued → metadata → transcript → chunking → embedding → summarizing → ready | no_transcript | unsupported | failed`) are persisted in `Video` and `ProcessingJob`.
3. **Typed Provider Adapters**: All external services (`LlmProvider`, `EmbeddingProvider`, `TtsProvider`, `VideoSourceAdapter`) sit behind strict TypeScript interfaces in `packages/ai`. Explicit development mock adapters are used when credentials are absent — never fabricating live provider access.
4. **Defense in Depth**:
   - **SSRF Protection**: `parseAndValidateVideoUrl` in `@vidora/contracts` enforces an explicit YouTube host allowlist and blocks loopback, private IPv4/IPv6 ranges, raw IPs, non-HTTP(S) schemes, embedded credentials, and non-standard ports.
   - **Tenant Isolation**: Every query derives `userId` strictly from the verified JWT/HttpOnly session cookie (`AuthGuard`) and scopes SQL/Prisma queries by `ownerId` / `userId` — including raw pgvector SQL search.
   - **Prompt Injection Defense**: Transcript excerpts are wrapped in `<untrusted_transcript_evidence>` delimiters and explicitly designated as untrusted reference data.
   - **Citation & Timestamp Integrity**: Returned citations are validated server-side against actual retrieved chunk IDs and clamped to real chunk millisecond boundaries; chapters are clamped to video duration.
   - **Private Audio Delivery**: Generated TTS audio is stored privately and streamed via HMAC-SHA256 signed, short-lived URLs (15-minute expiry).

