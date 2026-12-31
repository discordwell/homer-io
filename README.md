# HOMER.io

AI-powered last-mile delivery logistics platform. HOMER gives small and mid-size delivery fleets route optimization, real-time tracking, proof of delivery, customer notifications, and a natural-language AI copilot ("NLOps") — with industry-specific compliance features for 8 verticals: cannabis, florist, pharmacy, restaurant, grocery, furniture, courier, and general.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full system design, data model, and API surface.

## Monorepo Layout

Turborepo workspace with six packages:

| Package | What it is |
|---------|------------|
| [`packages/shared`](./packages/shared) | Zod schemas, types, and constants shared by API and clients |
| [`packages/api`](./packages/api) | Fastify 5 backend — REST API, Socket.IO, Drizzle ORM, NLOps agent loop |
| [`packages/web`](./packages/web) | React 19 + Vite SPA — dispatcher dashboard, driver PWA, public landing/demo |
| [`packages/worker`](./packages/worker) | BullMQ background jobs — notifications, webhooks, reports, delivery learning, telematics polling |
| [`packages/mobile`](./packages/mobile) | Expo / React Native app for drivers and dispatchers |
| [`packages/cli`](./packages/cli) | `homer` CLI + `homer-mcp` MCP server for API access from terminals and AI agents |

Other directories: `infra/` (Caddy, PM2, OSRM setup), `scripts/audit/` (productionization audit harness — see [docs/production-audit.md](./docs/production-audit.md)), `legacy/demo-site/` (original prototype, preserved for reference only).

## Tech Stack

Node.js 22 · Fastify 5 · PostgreSQL 16 · Drizzle ORM · Redis 7 (cache + BullMQ) · Socket.IO · MinIO · React 19 + Vite + Zustand · OSRM + in-house VRP solver for routing · Claude / GPT for NLOps · Turborepo · PM2 + Caddy in production.

## Getting Started

You need Node.js 22.12 or newer and Docker.

```bash
npm run demo
```

The first start takes a minute or two, mostly downloads. Then it prints two links:

- a flower shop in the middle of its day: vans on the road, customers waiting, 25 orders to plan
- the public demo, `/demo`

Ctrl-C stops everything. The same command starts it again with the same data. `npm run demo -- --clean` forgets the data. Without Docker, `npm run demo -- --no-server` shows the public demo only.

The demo keeps Postgres and Redis in two containers of its own and takes other ports when 3000, 3001, 5432 or 6379 are busy. It writes a `.env` with new secrets when there is none. Code changes show up while it runs.

### Without the demo

Bring your own PostgreSQL 16 and Redis 7.

```bash
npm install
cp .env.example .env                        # set DATABASE_URL, REDIS_URL, JWT_SECRET, INTEGRATION_ENCRYPTION_KEY
npm run build -w @homer-io/shared
npm run -w @homer-io/api db:migrate:run     # makes the tables, also in an empty database

npm run dev:api      # :3000
npm run dev:web      # :3001
npm run dev:worker
```

Everything else in `.env` is optional. Without `OSRM_URL` distances are estimated, without MinIO delivery photos go into a folder, without Twilio and SendGrid no messages leave the house.

API docs (Swagger) are served at `/api/docs` once the API is up.

## Development Commands

```bash
npm run build        # turbo build across all packages
npm test             # turbo test (vitest) across all packages
npm run lint         # eslint across all packages
npm run typecheck    # tsc --noEmit across all packages

npm run db:generate  # generate Drizzle migration from schema changes
npm run audit:cycle  # run the productionization audit harness (see docs/)
```

Schema changes are committed as SQL in `packages/api/drizzle/`: change the schema, run `npm run db:generate`, read the file it wrote, and apply it with `db:migrate:run`. `drizzle-kit push` is for local experiments only.

## Notes for Contributors

- Every table is tenant-scoped (`tenant_id` FK); all queries must filter by the authenticated tenant.
- Cross-industry features are toggled per tenant (`tenant.settings.enabledFeatures`), with industry selection only setting defaults.
- The worker package intentionally duplicates some API-package logic (schemas, connector fetchers) to avoid cross-package runtime imports — keep both sides in sync when touching either.
- `claudepad.md` holds session-by-session engineering history; `ARCHITECTURE.md` is the canonical design reference.
