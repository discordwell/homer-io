# Homer

Deliveries for small fleets: a flower shop, a furniture store, a pharmacy with three vans. The office plans the day and sees it happen, the driver gets one stop at a time, the customer gets a page that says when.

![The demo morning: one van is stuck, and the office sees what each answer costs](docs/images/demo.webp)

```bash
npm run demo
```

You need Node.js 22.12 or newer and Docker. A minute or two later it prints two links: a flower shop in the middle of its day, and the public demo. More under [Getting Started](#getting-started).

| | |
|---|---|
| **Plan** | One button plans the day: promised times, shifts, loads. Drag a stop to another van and see what that costs before you let go. |
| **Today** | What needs a person now, and the vans on the map. |
| **Driver's phone** | One stop, one big button. Works without a net and catches up. |
| **Customer's page** | When, where, who. A gift stays a surprise until it is there. |
| **Ask** | Say what you need in your own words. It shows what it would change and waits for a yes. |

![The plan of a day](docs/images/plan.webp)

![What the customer sees, from order to door](docs/images/customer.webp)

There is more for particular trades: cannabis, florists, pharmacies, restaurants, groceries, furniture. How it is built is in [ARCHITECTURE.md](./ARCHITECTURE.md).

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

Node.js 22 · Fastify 5 · PostgreSQL 16 · Drizzle ORM · Redis 7 (cache + BullMQ) · Socket.IO · MinIO · React 19 + Vite + Zustand · OSRM street times + own route planner · Claude / GPT for NLOps · Turborepo · PM2 + Caddy in production.

## Getting Started

`npm run demo` takes a minute or two the first time, mostly downloads. Then it prints two links:

- a flower shop in the middle of its day: vans on the road, customers waiting, 25 orders to plan
- the public demo, `/demo`

Plans are drawn on real streets when the public router of the OSRM project answers. It gets the map positions of the orders in the demo, nothing else.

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

Everything else in `.env` is optional. Without `OSRM_URL` distances are estimated, addresses are looked up at the US Census unless `GEOCODER` says otherwise, without MinIO delivery photos go into a folder, without Twilio and SendGrid no messages leave the house.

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
