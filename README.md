# Vidora — AI-Powered Personal Video Learning Companion

> **Turn videos into understanding.** Summarize, ask grounded questions with clickable timestamp citations, switch teaching modes, save timestamped notes, and listen — in one interactive learning workspace.

Built according to the **Vidora Product & Engineering Implementation Blueprint (v1.0)** using a TypeScript modular monolith + asynchronous background worker architecture.

---

## Architecture Overview

```text
apps/
  web/        # Next.js 15 (App Router) + React 19 + Tailwind CSS v4 frontend
  api/        # NestJS 11 modular monolith + OpenAPI/Swagger + rate limiting
  worker/     # BullMQ asynchronous video processing worker
packages/
  contracts/  # Shared Zod schemas, DTOs, error envelopes, SSRF-safe URL validator
  config/     # Typed environment configuration loader
  ai/         # Provider interfaces + OpenAI & explicit Mock adapters + chunker + prompt builder
  database/   # Prisma schema (PostgreSQL + pgvector) + migrations + hybrid vector search
infra/
  docker-compose.yml
docs/
  architecture.md
  api.md
  FINAL_REPORT.md
  decisions/
```

## Prerequisites

- **Node.js** `>= 22.0.0`
- **pnpm** `>= 10.0.0`
- **Docker** (for local PostgreSQL with `pgvector` and Redis)

## Local Setup

1. **Copy environment variables**

   ```bash
   cp .env.example .env
   ```

   > By default, `.env.example` configures explicit `mock` adapters (`LLM_PROVIDER=mock`, `EMBEDDING_PROVIDER=mock`, `TTS_PROVIDER=mock`) so the full stack works locally without external API keys. To enable live AI providers, set `LLM_PROVIDER=openai`, `EMBEDDING_PROVIDER=openai`, `TTS_PROVIDER=openai`, and provide `LLM_API_KEY` (and optionally `YOUTUBE_API_KEY`).

2. **Start PostgreSQL (pgvector) and Redis**

   ```bash
   docker compose -f infra/docker-compose.yml up -d
   ```

   *(If `docker compose` plugin is unavailable, you can run `pgvector/pgvector:pg17` on port `5433` and `redis:7-alpine` on port `6380` matching `.env.example`.)*

3. **Install dependencies & run migrations**

   ```bash
   pnpm install
   pnpm db:migrate:deploy
   ```

4. **Start the services** (in separate terminals)

   ```bash
   pnpm dev:api     # http://localhost:4000 (Swagger docs at /api/docs)
   pnpm dev:worker  # BullMQ background processor
   pnpm dev:web     # http://localhost:3000
   ```

## Quality & Verification Commands

```bash
pnpm typecheck     # TypeScript strict type-checking across all workspaces
pnpm lint          # ESLint across all packages and apps
pnpm test          # Unit + API/Worker E2E + RAG + Security tests (Vitest)
pnpm build         # Full production build (packages, API, worker, Next.js)
```

## Documentation

- [Architecture Guide](docs/architecture.md)
- [REST API Contract](docs/api.md)
- [Architecture Decision Record 0001](docs/decisions/0001-mvp-architecture.md)
- [Final Engineering Report](docs/FINAL_REPORT.md)

