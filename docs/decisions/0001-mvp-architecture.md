# ADR 0001: Vidora MVP Architecture & Defaults

- **Date**: 2026-12-20
- **Status**: Accepted

## Context
Vidora requires a reliable, maintainable MVP for students and self-learners to submit supported YouTube videos, generate structured summaries/chapters, ask grounded timestamp-cited questions across 4 teaching modes, save notes, and listen to on-demand TTS audio.

## Decisions
1. **Monorepo with pnpm workspaces**: Keeps `@vidora/contracts`, `@vidora/config`, `@vidora/database`, and `@vidora/ai` strictly typed and shared across `apps/api`, `apps/worker`, and `apps/web`.
2. **PostgreSQL 17 + pgvector**: Keeps relational data and 1536-dim vector search in a single transactional database for MVP scale, avoiding premature vector DB sprawl.
3. **Explicit Local Mock Adapters**: Because external API keys (`LLM_API_KEY`, `YOUTUBE_API_KEY`, `TTS_API_KEY`) are not pre-provisioned in the environment, deterministic mock adapters (including feature-hashed unit vectors for real pgvector cosine similarity and valid PCM WAV synthesis for TTS) enable full end-to-end execution locally while keeping live OpenAI/YouTube adapters ready via environment configuration.
4. **Local Port Mapping**: `infra/docker-compose.yml` defaults to host ports `5433` (PostgreSQL) and `6380` (Redis), configurable via env vars, to avoid colliding with pre-existing local containers on `5432`/`6379`.

