# HOMER.io Architecture

## Overview

HOMER.io is an AI-powered last-mile delivery logistics platform serving 8 industry verticals (cannabis, florist, pharmacy, restaurant, grocery, furniture, courier, and more). It provides route optimization, real-time fleet tracking, order management, an AI copilot, and industry-specific compliance features — all with growth-friendly per-order pricing.

## Industry Vertical System

HOMER supports 8 industries with 23 cross-industry features that can be mixed and matched:

| Industry | Default Features | POS Connectors |
|----------|-----------------|----------------|
| Cannabis | ID verification, manifests, delivery limits, cash-on-delivery, delivery zones, driver kits | Dutchie, METRC |
| Florist | Gift messages, sender notifications, delivery photo, temp drivers | FTD, Teleflora |
| Pharmacy | Controlled substances, cold chain, DOB verification, HIPAA display, copay, prescriber info | PioneerRx |
| Restaurant | Speed priority, delivery photo | Square, Toast |
| Grocery | Cold chain, substitution management, temperature zones, delivery photo | Shopify, WooCommerce |
| Furniture | Crew assignment, assembly tracking, haul-away, wide time windows, delivery photo | Shopify, WooCommerce |
| Courier | Delivery photo | Shopify, WooCommerce |

**Feature toggle system:** Industry sets defaults, but any tenant can enable any feature. A medical cannabis pharmacy can enable both cannabis compliance and pharmacy HIPAA features. Features are stored in `tenant.settings.enabledFeatures` and checked via `hasFeature()`.

**Integration gating:** POS connectors show in the UI when the matching industry is selected OR when relevant cross-industry features are enabled.

## System Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                        Caddy (Reverse Proxy + TLS)               │
├──────────────┬──────────────┬──────────────┬─────────────────────┤
│ homer.       │ app.         │ api.         │ track.              │
│ discordwell  │ homer.io     │ homer.io     │ homer.io            │
│ .com         │              │              │                     │
│ (demo)       │ (web app)    │ (API)        │ (tracking pages)    │
└──────┬───────┴──────┬───────┴──────┬───────┴─────────────────────┘
       │              │              │
       ▼              ▼              ▼
  Static Files   React SPA     Fastify API ──────► BullMQ Worker
  (dist/)        (:3001)       (:3000)              │
                                  │                  │
                    ┌─────────────┼──────────────────┤
                    ▼             ▼                   ▼
               PostgreSQL     Redis              MinIO
               + PostGIS      (cache/queue)      (file storage)
               (:5432)        (:6379)            (:9000)
```

## Monorepo Structure

```
homer-io/
├── legacy/demo-site/        # Original demo prototype (deprecated, preserved for reference)
├── packages/
│   ├── shared/              # Shared Zod schemas, types, constants
│   ├── api/                 # Fastify backend (TypeScript)
│   │   └── src/
│   │       ├── server.ts    # Entry point
│   │       ├── config.ts    # Environment config
│   │       ├── plugins/     # Auth middleware
│   │       ├── modules/     # Feature modules (auth, fleet, orders, routes, ...)
│   │       └── lib/
│   │           ├── db/      # Drizzle ORM schema + connection
│   │           ├── queue/   # BullMQ job definitions
│   │           ├── ws/      # Socket.IO setup
│   │           ├── storage/ # Stored files: a folder, or MinIO
│   │           └── ai/      # Claude API wrapper
│   ├── web/                 # Product frontend (React + Vite + Zustand)
│   │   └── src/
│   │       ├── pages/       # Route-level components
│   │       ├── components/  # Shared UI components
│   │       ├── hooks/       # Custom React hooks
│   │       ├── stores/      # Zustand state stores
│   │       └── api/         # API client
│   └── worker/              # BullMQ background job processors
├── infra/                   # Caddy, PM2 configs
├── .github/workflows/       # CI/CD pipeline
└── turbo.json               # Turborepo config
```

## Tech Stack

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Runtime | Node.js 22 | Server runtime |
| API Framework | Fastify 5 | HTTP server with JSON schema validation |
| Database | PostgreSQL 16 + PostGIS | Relational data + spatial queries |
| ORM | Drizzle | Type-safe SQL with raw fallback |
| Cache/Queue | Redis 7 | Sessions, cache, BullMQ job queue |
| Real-time | Socket.IO | WebSocket for live tracking |
| File Storage | Folder on disk, or MinIO | Photos, signatures, manifests; opened by signed links |
| Frontend | React 19 + Vite 8 | SPA with HMR |
| State | Zustand | Lightweight client state management |
| Validation | Zod | Shared schemas (API + client) |
| Routing | OSRM (self-hosted) | Distance matrices + road-network routing |
| Planner | TypeScript, `packages/shared/src/planning` (ruin and recreate) | Plans the day: promised windows, shifts, loads |
| ETAs | Google Routes API | Traffic-aware customer-facing ETAs (cached) |
| AI (NLOps) | Claude Opus 4.6 / GPT-5.4 | Natural language fleet operations |
| AI (Legacy) | Claude Sonnet 4 | Simple chat copilot (backward compat) |
| Build | Turborepo | Monorepo task orchestration |
| Deploy | PM2 + Caddy | Process management + reverse proxy |

## Data Model

### Core Entities

- **Tenant** — Organization (multi-tenant isolation via tenant_id FK)
- **User** — Authenticated user with role (owner/admin/dispatcher/driver)
- **Vehicle** — Fleet vehicle with type, capacity, fuel info
- **Driver** — Driver profile linked to user, with status + location
- **Order** — Delivery order with full lifecycle status tracking
- **Route** — Planned/active route with assigned driver, vehicle, and orders

### Tenant Isolation

Every table has a `tenant_id` FK. All queries filter by the authenticated user's tenant. PostgreSQL RLS policies will be added for defense-in-depth.

## Data Model — Phase 2 Additions

- **Notification** — In-app notifications with type, read/unread state
- **OrgSettings** — Tenant-level config (timezone, units, branding, notification prefs)
- **ActivityLog** — Audit trail for all mutations (action, entity, metadata)
- **LocationHistory** — GPS breadcrumb trail per driver (lat/lng/speed/heading/accuracy)

## Data Model — Phase 3 Additions

- **ProofOfDelivery** — Photo/signature/GPS capture per delivered order (unique per orderId)
- **NotificationTemplate** — Customer-facing SMS/email templates with trigger-based activation
- **CustomerNotificationsLog** — Sent customer notification audit trail with provider tracking
- **WebhookEndpoint** — External HTTPS webhook subscription with event filtering and HMAC signing
- **WebhookDelivery** — Webhook delivery attempt log with retry tracking

## Data Model — Phase 4 Additions

- **Subscription** — Stripe-backed billing (plan, status, quantity/seats, trial dates, period dates)
- **Invoice** — Stripe invoice mirror (amount, status, PDF/URL links)
- **UsageRecord** — Monthly snapshot of driver/order/route counts per tenant
- **IntegrationConnection** — E-commerce platform connections (Shopify/WooCommerce) with encrypted credentials
- **IntegrationOrder** — Imported external order deduplication (unique on connection + external ID)

## API Design

RESTful API at `/api/*` with Swagger docs at `/api/docs`:

### Auth & Identity
- `POST /api/auth/register` — Create org + owner account
- `POST /api/auth/login` — JWT authentication
- `POST /api/auth/refresh` — Token refresh (rotation)
- `POST /api/auth/logout` — Delete refresh tokens
- `GET /api/auth/me` — Current user profile
- `POST /api/auth/google` — Google OAuth sign-in (returns JWT or org options)
- `POST /api/auth/google/org-choice` — Complete Google sign-up with org selection
- `POST /api/auth/email-link/request` — Request work email link (authenticated)
- `POST /api/auth/email-link/verify` — Verify work email link token

### Fleet & Orders
- `CRUD /api/fleet/vehicles` — Vehicle management
- `CRUD /api/fleet/drivers` — Driver management (filterable by status/search)
- `CRUD /api/orders` — Order management (filterable by status/search/date)
- `POST /api/orders/import/csv` — CSV bulk import

### Routes & Tracking
- `CRUD /api/routes` — Route management
- `POST /api/routes/:id/optimize` — Best order for the stops of one route
- `POST /api/routes/:id/transition` — Route status state machine (draft→planned→in_progress→completed)
- `POST /api/routes/:id/stops/:orderId/complete` — Mark delivery delivered/failed
- `POST /api/tracking/location` — Driver GPS update (driver role)
- `GET /api/tracking/drivers` — All active driver positions (dispatcher role)
- `GET /api/tracking/route/:routeId/progress` — Route completion progress

### Analytics & Dashboard
- `GET /api/dashboard/stats` — Dashboard KPIs + recent orders
- `GET /api/analytics/overview` — KPIs with time range (7d/30d/90d)
- `GET /api/analytics/drivers` — Driver leaderboard
- `GET /api/analytics/routes` — Route efficiency
- `GET /api/analytics/trends` — Time-series data
- `GET /api/analytics/export/csv` — CSV export

### Settings & Team
- `GET/PUT /api/settings/organization` — Org settings (timezone, units, branding)
- `POST /api/team/invite` — Invite team member
- `GET /api/team` — List team members
- `PUT /api/team/:userId/role` — Update role
- `DELETE /api/team/:userId` — Deactivate member
- `POST /api/api-keys` — Create API key
- `GET /api/api-keys` — List API keys
- `DELETE /api/api-keys/:id` — Revoke API key

### Notifications
- `GET /api/notifications` — Paginated notifications (read/unread filter)
- `GET /api/notifications/unread-count` — Unread count
- `PATCH /api/notifications/:id/read` — Mark as read
- `POST /api/notifications/mark-all-read` — Mark all read

### Driver (Phase 3)
- `GET /api/driver/today` — Running, planned and just finished routes with their stops, for the driver's phone to keep
- `POST /api/driver/routes/:id/start` — The driver sets off; repeating it is fine
- `POST /api/driver/:driverId/phone-link` — Signed link that signs a driver in on their phone (`/join/:code`)
- `GET /api/driver/current-route` — Active route for logged-in driver (mobile app)
- `GET /api/driver/upcoming-routes` — Planned routes for driver
- `PATCH /api/driver/status` — Toggle online/offline/on_break

### Proof of Delivery (Phase 3)
- `POST /api/pod/upload` — Upload POD files (base64)
- `POST /api/pod/:orderId` — Create POD record (signature, photos, GPS, notes)
- `GET /api/pod/:orderId` — Retrieve POD data with links that open its pictures
- `GET /api/files/*` — A stored file, opened by a signed link

### Customer Notifications (Phase 3)
- `CRUD /api/settings/notification-templates` — SMS/email templates (admin+)
- `POST /api/settings/notification-templates/:id/test` — Send test notification
- `GET /api/notifications/customer-log` — Sent notification log (dispatcher+)

### AI Auto-Dispatch (Phase 3)
- `GET /api/dispatch/day?date=` — The day to plan: orders, vans, travel times, current plan (`DayBoard`)
- `POST /api/dispatch/plan` — Give the orders without a van one and save draft routes; with `rearrange` the others may change vans too, except those placed by hand or sent (`planAgain` in `@homer-io/shared/planning`)
- `PUT /api/dispatch/plan` — Save a plan changed by hand; answers 409 when somebody else changed it meanwhile
- `POST /api/dispatch/send` — Draft routes become planned, drivers see them
- `PUT /api/dispatch/vans/:id` — How a van works on one day: `usual`, `off`, or hours of its own
- `PUT /api/dispatch/setup` — Where vans start and the working hours
- `GET /api/routes/days?before=` — Days with their routes (`RouteDays`)
- `GET /api/routes/:id/sheet` — One route with its stops, their promised, expected and actual times, and what came back (`RouteSheet`)

### Webhooks (Phase 3)
- `CRUD /api/webhooks` — Webhook endpoint management (admin+)
- `POST /api/webhooks/:id/test` — Send test webhook
- `GET /api/webhooks/:id/deliveries` — Delivery history

### Billing (Phase 4 — owner role)
- `GET /api/billing/subscription` — Current plan + usage stats
- `POST /api/billing/checkout` — Create Stripe Checkout Session
- `POST /api/billing/portal` — Create Stripe Customer Portal URL
- `GET /api/billing/invoices` — Paginated invoice history
- `GET /api/billing/plans` — Available plans with features
- `POST /api/billing/change-plan` — Upgrade/downgrade plan
- `POST /stripe/webhook` — Stripe webhook receiver (root-level, HMAC verified)

### E-commerce Integrations (Phase 4 — admin role)
- `GET /api/integrations/platforms` — Available platforms
- `CRUD /api/integrations/connections` — Platform connections
- `POST /api/integrations/connections/:id/test` — Test credentials
- `POST /api/integrations/connections/:id/sync` — Trigger manual sync
- `GET /api/integrations/connections/:id/orders` — Imported orders
- `POST /api/integrations/webhook/:platform/:connectionId` — Inbound platform webhook

### ETA & Carbon (Phase 4)
- `GET /api/routes/:id/eta` — Calculate ETAs for route stops
- `GET /api/tracking/route/:routeId/eta` — ETA from tracking context
- `GET /api/analytics/carbon` — Carbon overview + per-driver breakdown

### Reports (Phase 4 — admin role)
- `GET /api/reports/daily-summary` — Download daily summary PDF
- `GET /api/reports/driver-performance` — Download driver performance PDF
- `GET /api/reports/route-efficiency` — Download route efficiency PDF

### Public (No Auth)
- `GET /api/public/track/:orderId` — What a customer sees of one delivery (`TrackingData` in shared). No sign-in, so first names only, no card or sender of a gift before delivery, and the van only while its route runs
- `POST /api/public/track/:orderId/wish`, `/thanks` — The customer's note, place and thanks. The note also lands in the order's notes for the driver
- `POST /api/ai/chat` — AI chat with fleet context
- `GET /health` — Health check

## Theming (Light / Dark / System)

Dark is the product default; light is opt-in. The user picks one of three
modes — `light`, `dark`, `system` — and `system` tracks the OS preference live.

### How a theme is applied

```
public/theme-init.js  ──(pre-paint)──▶  <html data-theme="light|dark">
        │                                        │
        │  same resolution logic                 │  drives token overrides
        ▼                                        ▼
src/stores/theme.ts   ──(runtime)────▶       src/app.css
   mode + resolved                        :root            = dark tokens
   matchMedia listener                    html[data-theme='light'] = light tokens
```

1. **`public/theme-init.js`** runs render-blocking in `<head>`, reads
   `localStorage['homer-theme']`, and stamps `data-theme` before first paint so
   light-mode users never see a dark flash. It must stay an *external*
   same-origin file — the CSP in `index.html` is `script-src 'self'` with no
   `'unsafe-inline'`, so an inline block would be blocked.
2. **`src/stores/theme.ts`** owns the mode at runtime, persists it as a bare
   string (not zustand's `persist` envelope, so the init script can read it with
   no dependencies), and subscribes to `prefers-color-scheme` for `system` mode.
3. **`src/app.css`** defines every token twice: dark on bare `:root`, light
   under `html[data-theme='light']`.

There is deliberately **no** `prefers-color-scheme` fallback in CSS. This is a
React SPA, so "scripts disabled" renders nothing to style, and a media-query
fallback would flash light at a dark-mode user whenever `theme-init.js` is slow
or missing. Absent attribute means dark, which is the product default.

### Token roles

Most tokens are a straight light/dark pair. Three exist specifically because a
single value cannot serve both themes:

| Token | Why it exists |
|-------|---------------|
| `--accent` / `--accent-text` | Brand amber as a *fill* vs. as *foreground*. Bright amber on white is 2.2:1, so `--accent-text` darkens to amber-700 (4.9:1). Use `C.accent` for backgrounds, `C.accentText` for type and icons. |
| `--on-accent` | Text sitting on an `--accent` fill. Near-black in both themes — white on amber fails AA in *either* theme. |
| `--border-strong` | The heavier card/input border the app uses in ~170 places. Equals `--t3` in dark (so dark is unchanged from before light mode); light needs its own value because `#64748B` reads as a hard charcoal rule on white. |
| `--field-bg` / `--field-border` | Inputs. In light the card and the field are both white, so a field needs a recessed fill and a stronger edge to read as an input. |

`alpha(color, opacity)` in `src/theme.ts` builds translucent variants via the
paired `--*-rgb` tokens. **Never** string-concatenate a hex alpha suffix —
`` `${C.green}18` `` produces the literal `var(--green)18`, which is invalid CSS
and is dropped silently.

### Colors outside CSS (maps)

The map is painted by the GL renderer, which does not read CSS variables. Its
colors are literal and live in two files of `components/map/`:
`basemap-style.ts` (streets, water, names, light and dark) and
`overlay-style.ts` (routes and stops). The vans and pins are HTML and use
tokens. `van-colors.ts` gives a van its color, everywhere the same.

### Guardrails

`src/theme-tokens.test.ts` parses `app.css` and fails the build if a color token
gains a dark value without a light one, if an `--x-rgb` triple drifts from its
`--x` hex, or if a contrast-critical role drops below AA.
`src/stores/theme.test.ts` pins `theme-init.js` and the store to identical
resolution for every (stored value × OS preference) combination.

### Where users switch it

- Dashboard and demo topnav, and the marketing nav — compact `ThemeToggle`,
  cycles Light → Dark → System.
- Settings → Organization → Appearance — three-way `ThemeModeSelector`.
- Driver app → Profile → Appearance (the driver shell has no topnav).

Theme is stored per-device in `localStorage`, not on the user account.

## Frontend Routes


```
/                         → the front page, with a shop's demo morning running behind it
/demo?shop=&at=           → DemoPage: the live morning, no sign-in, no server
/login                    → LoginPage
/register                 → RegisterPage
/enter?as=EMAIL           → opens a demo workspace
/track/:orderId           → TrackingPage, from its own small entry track.html (no auth, no app around it)
/dashboard                → TodayPage: what needs a person now, and the vans on the map
/dashboard/dispatch       → DispatchPage: the plan board
/dashboard/orders         → OrdersPage: list, one order, new order, from a file, pin on the map
/dashboard/routes         → RoutesPage: days, each opens to its routes
/dashboard/routes/:id     → RouteDetailPage: one route with its map, promised and actual times, proof
/dashboard/messages       → MessagesPage
/dashboard/fleet/vehicles → VehiclesPage
/dashboard/fleet/drivers  → DriversPage (also makes a driver's phone link)
/dashboard/analytics      → AnalyticsPage
/dashboard/migrate        → MigrationPage
/dashboard/settings       → SettingsPage
```

### Driver PWA Routes (Phase 3)
One page with a tab bar at the bottom:
```
/driver/:view?            → DriverPage (now, list, map, office, me; works without a net, see stores/driver.ts)
/join/:code               → JoinPage (a driver's link from the office)
```

## How the main pieces work

**Planning** (`packages/shared/src/planning`). Server, browser and demo use the
same code. `solvePlan` decides which van takes which stop and in which order:
it takes strings of neighboring stops out and puts each back at its cheapest
place, thousands of times (Slack Induction by String Removals), and keeps
promised times, shifts, loads, needs and hand-placed stops. `timeRoute` says
when a van is where, `bestMove` and `comparePlans` what a change costs.
`scripts/routes-bench` measures it against PyVRP on real street times.

**The plan board** (`components/plan`). `PlanBoard` takes everything by props;
`pages/Dispatch.tsx` fetches and saves (`/api/dispatch/day`, `/plan`, `/send`),
the demo gives it an invented day.

**Places** (`lib/find-place.ts`, `modules/orders/places.ts`). An order without
coordinates gets them from the US Census geocoder, or a Nominatim named in
`GEOCODER`, when it comes in or when somebody opens the plan. Only the address
is sent. What is not found gets a pin by hand.

**The map** (`components/map`). `MapView` is the only map: MapLibre over
OpenFreeMap's vector tiles, no key. To host the tiles yourself change one
address in `basemap-style.ts`.

**The demo** (`packages/web/src/demo`). `day.ts` plays a shop's whole morning at
once as a pure function of the choices made; `now.ts` shows any moment of it.
The streets come from `scripts/demo`, made once with OSRM. Demo workspaces of
signed-in visitors live on the server instead (`modules/demo`): their vans
drive through the same code paths as real ones while somebody looks.

**The driver's phone** (`components/driver`, `stores/driver.ts`). Every action
goes into an outbox on the phone and is sent in order, each once, when there is
a net. The server takes repeats and the time of the tap.

**The customer's page** (`components/tracking`, `modules/public`). Whoever has
the link is not signed in: first names only, no gift message before delivery,
no other customer's address, the van only while it is on its way.

## State Management (Zustand)

- `auth.ts` — JWT tokens, user profile (persisted to localStorage)
- `fleet.ts` — Vehicles + drivers with pagination and filters
- `orders.ts` — Orders with status/search/date filters and CSV import
- `routes.ts` — Routes with CRUD and optimization
- `chat.ts` — AI chat messages and panel state
- `tracking.ts` — Live driver locations, route progress, delivery events (Socket.IO)
- `analytics.ts` — Analytics overview, driver performance, trends, route efficiency
- `settings.ts` — Org settings, team members, API keys
- `notifications.ts` — Notifications list, unread count, polling
- `driver.ts` — Driver PWA state (current route, stops, GPS, POD uploads)
- `customer-notifications.ts` — Notification templates CRUD and customer log
- `billing.ts` — Subscription status, invoices, Stripe checkout/portal
- `integrations.ts` — E-commerce connections, sync controls, platform discovery

## Real-Time Infrastructure

- **Socket.IO** server attached to Fastify's HTTP server on `/fleet` namespace
- JWT auth middleware verifies tokens from handshake
- Tenant room isolation (`tenant:{id}`) for multi-tenant broadcasts
- Events: `driver:location`, `route:status`, `delivery:event`, `notification:new`, `route:eta`, `delivery:approaching`

## Background Workers (BullMQ)

Job queues processed by `packages/worker/`:

| Queue | Concurrency | Purpose |
|-------|-------------|---------|
| `notifications` | 5 | In-app notification persistence |
| `analytics` | 1 | Aggregate analytics computation |
| `customer-notifications` | 5 | SMS (Twilio) + email (SendGrid) delivery |
| `webhook-delivery` | 10 | HMAC-signed webhook POST with exponential backoff (5 retries) |
| `billing-usage` | 1 | Daily tenant usage snapshots + limit alerts |
| `integration-sync` | 3 | E-commerce order sync (initial + periodic poll) |
| `report-generation` | 2 | PDF report generation + email delivery |

## Webhook System

- HMAC-SHA256 signed payloads (`X-Homer-Signature` header)
- 14 event types across orders, routes, deliveries, and drivers
- Wildcard subscriptions (e.g., `order.*`)
- Exponential backoff: 30s → 2m → 15m → 1h → 4h (max 5 attempts)
- Automatic endpoint health tracking (failure count, last success/failure)
- Frontend singleton client with auto-reconnect and token refresh

## Rate Limiting

| Endpoint | Limit |
|----------|-------|
| Global | 100/min |
| Auth | 10/min |
| AI | 5/min |
| Dispatch | 5/min |
| Tracking POST | 60/min |
| Public tracking | 30/min/IP |

## Authentication Flow

### Email/Password
1. Register → creates tenant (with domain auto-join) + user → returns JWT + refresh token
2. Login → validates credentials → returns JWT (15min) + refresh token (7d)
3. API requests include `Authorization: Bearer <jwt>`
4. On 401, client auto-refreshes using refresh token (rotation)
5. Roles enforced via `requireRole()` middleware

### Google OAuth
1. Frontend shows Google's sign-in button via `@react-oauth/google` (`GoogleLogin` component)
2. Google returns an ID token (credential) to the frontend
3. Frontend sends credential to `POST /api/auth/google`
4. Backend verifies ID token via `google-auth-library` `verifyIdToken` with audience check
5. If existing user (by googleId or email match) → returns JWT + refresh token
6. If new user → returns org options: join existing org (domain match), start fresh, or explore demo
7. Frontend shows OrgChoicePage → user picks → `POST /api/auth/google/org-choice`
8. Backend creates tenant + user (or joins existing tenant), seeds demo data if requested

### Domain Auto-Join
- On registration/Google sign-up, org domain extracted from email
- Generic domains (gmail, yahoo, etc.) are excluded
- First user from a domain becomes owner; subsequent users auto-join as dispatcher
- Auto-join can be disabled per tenant via `autoJoinEnabled` setting

### Email Linking
- Users who signed up with a personal email can link a work email
- `POST /api/auth/email-link/request` sends verification to work email (24h expiry)
- On verification, if work email domain matches an existing tenant with auto-join, user is migrated to that org

## Infrastructure Hardening (Phase 4)

- **Redis Cache** — `lib/cache.ts` wrapper with `homer:` prefix (dashboard 60s, analytics 120s, settings 300s)
- **PostgreSQL RLS** — `current_tenant_id()` function + per-table policies for defense-in-depth
- **Database Indexes** — Composite indexes on all 22 tables for tenant-scoped queries
- **Drizzle Migrations** — `db:migrate:run` script with `drizzle-kit generate` workflow
- **PWA** — Service worker via `vite-plugin-pwa` (NetworkFirst for API, CacheFirst for static)
- **Billing Enforcement** — `requireActiveSubscription` middleware (trial/active/past_due/402)
- **Credential Encryption** — AES-256-GCM for integration platform credentials

## Billing & Pricing — Per-Order Model

| | Free | Standard | Growth | Scale | Enterprise |
|---|------|----------|--------|-------|------------|
| Price | $0 | $149/mo | $349/mo | $699/mo | Custom |
| Orders/month | 100 | 1,000 | 5,000 | 15,000 | Unlimited |
| Drivers | Unlimited | Unlimited | Unlimited | Unlimited | Unlimited |
| Features | All | All | All | All | All |
| Trial | 14 days | — | — | — | — |

Annual discount: 20%. All features included at every tier — volume-gated only.

### Metered At-Cost Features (Pay-as-you-go)
Each tenant gets a free monthly quota. Beyond that, enable "Pay-as-you-go" toggle:

| Feature | Free Quota | At-Cost Rate |
|---------|-----------|-------------|
| Route Optimization | 10/mo | $0.05/run |
| Auto-Dispatch | 5/mo | $0.15/batch |
| AI Chat Messages | 50/mo | $0.02/msg |
| SMS Notifications | 50/mo | $0.01/SMS |
| Email Notifications | 500/mo | Free |
| POD Storage | 1 GB | $0.10/GB |

### Billing Architecture
- **Per-order pricing** replaces per-driver/seat-based model
- **Order limit enforcement** at middleware level (POST /api/orders blocked at plan limit)
- **Metered usage** tracked in `metered_usage` table per tenant per month
- **Pay-as-you-go toggle** per tenant — when off, usage stops at quota; when on, billed via Stripe
- **Free tier** — all features, 100 orders/month, generous metered quotas
- **Stripe integration** — flat subscription per tier (not quantity-based)

## Phase 5: Production Grade

### Auth Hardening
- **Account Lockout:** 5 failed attempts → 15-minute lock (423 status)
- **Email Verification:** Token-based verification on registration, resend endpoint
- **Password Reset:** Secure token flow (SHA-256 hashed, 1-hour expiry, single-use)
- **Team Invites:** Email with org name, temp password, login link via SendGrid

### Stub/Wiring Fixes
- **Notification Worker:** Sends real emails via SendGrid (was TODO)
- **Public Tracking ETA:** Dynamic calculation via `calculateRouteETAs` (was hardcoded 30min)
- **Order-Based Billing:** Per-order pricing with metered AI/SMS (replaced per-seat model)
- **402 Handling:** Frontend `BillingError` + `BillingBlockedModal`
- **Activity Logging:** Added to orders, fleet, billing, notifications, POD, driver modules
- **Report Worker:** Real data queries (order stats, driver performance, route efficiency)
- **Cron Scheduling:** 5 BullMQ job schedulers (billing, integrations, reports, templates, retention)

### Onboarding
- **5-Step Wizard:** Vehicle → Driver → Order → Route → Notifications
- **Progress Tracking:** `onboardingCompletedAt` + `onboardingStep` on tenants table
- **Skip/Complete:** Admin-only actions, dismissible banner in DashboardLayout

### Operational Features
- **Route Templates:** CRUD + cron-based recurring generation via `cron-parser`
- **Batch Operations:** Bulk status update + route assignment (max 100 orders), fleet batch import
- **Messaging:** Driver-dispatcher chat (cursor-based, Socket.IO broadcast, unread badge)

### GDPR & Observability
- **Data Export:** Full tenant data as JSON (queued via BullMQ, 7-day expiry)
- **Account Deletion:** 30-day grace period, email confirmation token, cascade delete
- **Data Retention:** Automated cleanup — location 90d, activity 365d, notifications 180d, webhooks 90d
- **Health Dashboard:** DB/Redis latency, queue depths, memory, uptime (Settings > Health)
- **Structured Logging:** JSON logger across all 11 worker queues

### New DB Tables (Phase 5)
- `password_reset_tokens` — Secure password reset flow
- `route_templates` — Recurring route definitions with cron rules
- `messages` — Driver-dispatcher messaging
- `data_export_requests` + `data_deletion_requests` — GDPR compliance

### New API Routes (Phase 5)
- `/api/auth/{verify-email,resend-verification,forgot-password,reset-password}`
- `/api/onboarding/{status,complete,skip}`
- `/api/route-templates` (CRUD + generate)
- `/api/orders/batch/{status,assign}`
- `/api/fleet/{vehicles,drivers}/batch`
- `/api/messages` (CRUD + unread-count)
- `/api/gdpr/{export,exports,delete-account}`
- `/api/admin/health`

### New Frontend Routes (Phase 5)
- `/verify-email`, `/forgot-password`, `/reset-password`
- `/dashboard/dispatch` (the plan board: map and one lane per van)
- Settings tabs: Privacy (9th), Health (10th) — now 9 total tabs

### Worker Queues (Phase 5)
11 total queues (was 8): + `route-template`, `data-export`, `data-retention`

## Natural Language Operations (NLOps)

### Overview

NLOps transforms HOMER from a traditional UI-driven platform into a conversational operations interface. Users can control fleet operations through natural language: "Marcus called in sick, reassign his route" — and HOMER executes multi-step operations with tool calling.

### Architecture

```
User types command
        │
        ▼
┌─ AIChatPanel (frontend) ──────────────┐
│ POST /api/ai/ops (SSE stream)          │
└───────────────┬────────────────────────┘
                │
                ▼
┌─ Agent Loop (lib/ai/agent.ts) ─────────┐
│ Provider abstraction (Anthropic/OpenAI) │
│                                         │
│ Loop: send messages + tools → model     │
│   ├─ stop_reason=tool_use → execute     │
│   │   ├─ read tool → run immediately    │
│   │   └─ mutate tool → pause + confirm  │
│   └─ stop_reason=end_turn → respond     │
│                                         │
│ Max 10 iterations safety valve          │
└─────────────────────────────────────────┘
                │
     SSE events stream to frontend:
     thinking, tool_start, tool_result,
     message, confirmation, action_result,
     error, done
```

### Models

- **Primary:** Claude Opus 4.6 (`claude-opus-4-6`) via Anthropic API
- **Alternative:** GPT-5.4 via OpenAI API
- Configurable via `NLOPS_PROVIDER`, `NLOPS_ANTHROPIC_MODEL`, `NLOPS_OPENAI_MODEL` env vars

### Tool Registry (19 tools)

**Query Tools (read-only, no confirmation):**
- `get_operational_summary` — Fleet snapshot: routes, drivers, pending orders
- `search_orders` — Search by customer, status, date range
- `get_order_details` — Full order with POD, tracking
- `get_route_details` — Route with all stops and progress
- `list_routes` — Filtered route listing
- `find_driver` — Search driver by name
- `get_available_drivers` — All available drivers with vehicles
- `get_driver_performance` — Driver metrics (7d/30d/90d)
- `get_analytics` — Fleet KPIs (7d/30d/90d)

**Mutation Tools (require confirmation):**
- `assign_order_to_route` — Add orders to route (mutate)
- `update_order_status` — Change order status (mutate)
- `change_driver_status` — Set available/on_break/offline (mutate)
- `create_route` — Create new route (mutate)
- `optimize_route` — AI-optimize stop order (mutate)
- `transition_route_status` — draft→planned→in_progress→completed (mutate)
- `send_customer_notification` — Trigger SMS/email (mutate)
- `reassign_orders` — Move orders between routes (destructive)
- `auto_dispatch` — Generate routes for all unassigned orders (destructive)
- `cancel_route` — Cancel route, unassign orders (destructive)

### Confirmation Tiers

| Tier | Risk Level | UX | Example |
|------|-----------|-----|---------|
| 1 | read | Instant execution | "Where is Marcus?" |
| 2 | mutate | Inline confirm card | "Mark #4521 as delivered" |
| 3 | destructive | Full preview + confirm | "Reassign Marcus's route" |

### RBAC

Tools are filtered by user role before being sent to the model. The model cannot attempt actions the user isn't authorized for.

| Role | Tools Available |
|------|----------------|
| owner | All 19 |
| admin | All 19 |
| dispatcher | All 19 |
| driver | 2 (operational summary, route details) |

### SSE Protocol

`POST /api/ai/ops` returns a `text/event-stream` with typed events:

```
event: thinking      → Agent reasoning text
event: tool_start    → Tool call initiated (name, input)
event: tool_result   → Tool call completed (summary, duration)
event: message       → Final text response
event: confirmation  → Mutation needs user approval (preview data)
event: action_result → Confirmed action executed (success/failure)
event: undoable      → Undo snapshot available (snapshotId, toolName)
event: error         → Something went wrong
event: done          → Stream complete
```

### Frontend: Thought Overlay

The AIChatPanel includes a toggleable full-screen "thought overlay" that shows:
- Every tool call with inputs, outputs, and timing
- Agent reasoning text
- Confirmation states
- Execution results

Users control visibility with a `{ }` toggle button. When hidden, the panel shows only the final response with compact tool activity indicators.

### File Structure

```
packages/api/src/lib/ai/
├── claude.ts           # Legacy text-in/text-out (kept)
├── providers.ts        # Multi-model abstraction (Anthropic + OpenAI)
├── agent.ts            # Agentic loop engine
├── undo.ts             # Redis-backed mutation snapshots (15min TTL)
└── tools/
    ├── types.ts         # Tool interface + result summarizer
    ├── index.ts         # Registry + RBAC filtering
    ├── query.ts         # 9 read-only tools
    └── mutations.ts     # 10 mutation tools (7 undoable)

packages/api/src/modules/ai/
├── routes.ts           # /ops, /chat, /transcribe, /tts, /undo
├── service.ts          # Legacy chat handler
├── voice.ts            # Whisper STT + OpenAI TTS wrappers
└── undo-service.ts     # Mutation reversal logic

packages/web/src/
├── hooks/useVoice.ts           # Audio recording, transcription, TTS playback
└── components/
    ├── VoiceMicButton.tsx      # Mic button with recording states
    └── UndoDropdown.tsx        # Recent undoable actions dropdown
```

### Metering

One "NLOps interaction" = one user message, regardless of internal tool calls. Metered as `aiChatMessages` (50/mo free, $0.02/msg pay-as-you-go). Confirmations don't consume quota.

### Voice Interface

Dispatchers can speak to HOMER instead of typing. Voice is a thin I/O layer over the existing NLOps agent — the agent loop is completely unchanged.

```
Dispatcher speaks
  -> MediaRecorder (browser) -> audio blob
  -> POST /api/ai/transcribe -> OpenAI Whisper -> text
  -> POST /api/ai/ops (existing, unchanged) -> SSE events
  -> Final message text -> POST /api/ai/tts -> OpenAI TTS -> audio/mpeg
  -> Browser plays audio response
```

**Endpoints:**
- `POST /api/ai/transcribe` — multipart audio file -> `{ text }` (Whisper STT)
- `POST /api/ai/tts` — `{ text, voice? }` -> binary `audio/mpeg` (OpenAI TTS, model `tts-1`, default voice `onyx`)

**Frontend:** `useVoice` hook manages MediaRecorder, transcription, and TTS playback. `VoiceMicButton` in the chat input area, speaker toggle in the header. Voice mode auto-speaks AI responses via TTS.

**Config:** `VOICE_WHISPER_MODEL`, `VOICE_TTS_MODEL`, `VOICE_TTS_VOICE` env vars. Always uses OpenAI regardless of `NLOPS_PROVIDER`.

### Undo System

AI mutations can be reversed within 15 minutes via an "oops" button.

**How it works:**
1. Mutation tools marked `undoable: true` (7 of 10 mutations)
2. After a confirmed mutation executes, the `preview` data (captured before execution) is saved to Redis as a `MutationSnapshot` with 15-minute TTL
3. An `undoable` SSE event is emitted to the frontend with the `snapshotId`
4. The `UndoDropdown` component shows recent undoable actions
5. `POST /api/ai/undo` reverses the mutation by restoring snapshotted state

**Undoable:** assign_order_to_route, update_order_status, change_driver_status, create_route, reassign_orders, optimize_route, transition_route_status
**Not undoable:** send_customer_notification (SMS already sent), auto_dispatch (too complex), cancel_route

**Files:** `lib/ai/undo.ts` (Redis snapshots), `modules/ai/undo-service.ts` (reversal logic)

## Deployment

- **CI/CD:** GitHub Actions → test → deploy to ovh2 via SSH
- **Process:** PM2 manages 2 API instances (cluster) + 1 worker
- **Proxy:** Caddy handles TLS + routing for all subdomains
- **Demo:** Static files served from `/opt/homer-io/site`

## Mobile App (React Native / Expo)

### Overview

Native iOS + Android app built with Expo SDK 55 / React Native 0.83. Single unified app with role-based views — drivers see delivery routes, dispatchers monitor the fleet. File-based routing via Expo Router.

### Tech Stack

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Framework | Expo SDK 55 | Managed native builds via EAS |
| Navigation | Expo Router | File-based routing with auth gating |
| State | Zustand + MMKV | Same pattern as web, encrypted persistence |
| Tokens | expo-secure-store | OS-level encrypted JWT storage |
| Maps | react-native-maps | Native MapKit (iOS) + Google Maps (Android) |
| Real-time | socket.io-client | Same protocol as web |
| Camera | expo-image-picker | POD photo capture with compression |
| Signature | react-native-signature-canvas | POD signature capture |
| GPS | expo-location + TaskManager | Background location tracking for drivers |
| Push | expo-notifications | APNS + FCM via Expo push service |
| Biometric | expo-local-authentication | Face ID / fingerprint unlock |
| CI/CD | EAS Build + EAS Submit | Cloud builds, store submission |

### Package Structure

```
packages/mobile/
  app.config.ts              # Expo config (io.homer.mobile)
  metro.config.js            # Monorepo resolution
  eas.json                   # Build profiles (dev/preview/production)
  app/
    _layout.tsx              # Root: auth gating, native services orchestration
    index.tsx                # Role-based redirect
    (auth)/                  # Login, Register (Stack)
    (driver)/                # Route, Map, Profile (Bottom Tabs)
      stop/[routeId]/[orderId].tsx  # Stop detail + POD/failure flows
    (dispatch)/              # Dashboard, Orders, Map, AI Chat, More (Bottom Tabs)
      orders/[id].tsx        # Order detail
      more/                  # Notifications, Routes, Fleet, Profile
  src/
    api/client.ts            # Fetch + JWT refresh mutex + secure token storage
    stores/                  # 9 Zustand stores (auth, driver, fleet, orders, routes,
                             #   tracking, notifications, messages, nlops)
    services/                # location, notifications, biometric, offline-queue,
                             #   deep-links, haptics, mmkv
    hooks/                   # useSocket, useNetworkStatus, useAppState
    components/              # Badge, KPICard, FilterPills, SearchBar, SkeletonLoader,
                             #   ErrorBoundary, OfflineBanner, TabIcon, LoadingSpinner,
                             #   EmptyState + driver/* + dispatch/* components
```

### Role-Based Navigation

| Role | Tab Bar | Screens |
|------|---------|---------|
| driver | Route / Map / Profile | Active route with stops, live map, POD flow, chat, profile |
| dispatcher, admin, owner | Dashboard / Orders / Map / AI / More | KPIs, order list, fleet map, NLOps copilot, notifications, routes, fleet, profile |

### Native Services (orchestrated in root layout)

- **Background GPS** — starts for drivers on login, stops on logout. TaskManager task posts to `/api/tracking/location` every 10s/50m.
- **Push Notifications** — registers Expo push token on login via `POST /api/devices/register`. Foreground banners, tap-to-deep-link routing.
- **Biometric Lock** — Face ID/fingerprint on app resume (configurable per user).
- **Offline POD Queue** — MMKV-backed queue. Auto-syncs when connectivity restores via NetInfo listener.
- **Socket.IO** — singleton connection with auth token, auto-reconnect. Feeds live driver positions + delivery events.

### Backend Additions for Mobile

- `device_tokens` table — stores Expo push tokens per user
- `POST /api/devices/register` + `DELETE /api/devices/unregister` — push token management
- Notification worker sends push via `expo-server-sdk` alongside email + in-app notifications

### Store Targets

- **Apple App Store** — bundle ID `io.homer.mobile`, Apple Developer account ready
- **Google Play Store** — package `io.homer.mobile`, developer account pending setup

### Testing (follow-up work)

`packages/mobile` does not yet have a Jest / jest-expo test setup. The `test` script is a no-op that prints a "not yet configured" message and exits 0 so that CI's `npm test --workspaces --if-present` passes. When the first mobile test is written, install `jest-expo`, add a `jest.config.js` pointing at the `jest-expo` preset, and replace the stub script with `jest`. See Finding H15 in `docs/production-audit.md`.
