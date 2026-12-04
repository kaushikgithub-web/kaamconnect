# KaamConnect Backend API (Phase 3, Batch 1B)

Welcome to the backend service of **KaamConnect**, a hyperlocal on-demand home & construction services marketplace for Lucknow, Uttar Pradesh, and expanding Pan-India.

This service is built with Node.js, Express, TypeScript, PostgreSQL, and Prisma ORM, adhering to strict modular architecture, automated testing, and hardened security standards.

---

## 1. Backend Architecture

The backend follows a layered and decoupled Express architecture with separated data access:

```
                  ┌──────────────────────┐
                  │   Incoming Request   │
                  └──────────┬───────────┘
                             │
                             ▼
                  ┌──────────────────────┐
                  │   Security Layer     │ (Helmet, CORS, Request ID, Body Parser)
                  └──────────┬───────────┘
                             │
                             ▼
                  ┌──────────────────────┐
                  │   Rate Limiting      │ (express-rate-limit)
                  └──────────┬───────────┘
                             │
                             ▼
                  ┌──────────────────────┐
                  │   Routing Layer      │ (Root /health & /api/v1/*)
                  └──────────┬───────────┘
                             │
                             ▼
                  ┌──────────────────────┐
                  │    Controllers       │ (HTTP orchestration & responses)
                  └──────────┬───────────┘
                             │
                             ▼
                  ┌──────────────────────┐
                  │   Services / Domain  │ (Business logic & transaction coordination)
                  └──────────┬───────────┘
                             │
                             ▼
                  ┌──────────────────────┐
                  │   Prisma ORM Client  │ (Strict types, Decimal(10,2), connection pooling)
                  └──────────┬───────────┘
                             │
                             ▼
                  ┌──────────────────────┐
                  │   PostgreSQL 15+     │ (ACID guarantees, constraints, indexes)
                  └──────────────────────┘
```

### Architectural Highlights
- **Decoupled Application (`app.ts` vs `server.ts`)**: `app.ts` configures middleware and routes without binding to a network port, allowing Supertest and Vitest to run unit and integration tests instantly without port collisions.
- **Strict Environment Validation**: Environment variables are validated on boot with Zod (`src/config/env.ts`). Missing or invalid configuration halts execution with clear diagnostics.
- **Structured JSON Logging**: Pino logger (`src/config/logger.ts`) provides high-performance logging with automated redaction of sensitive headers and payload fields (passwords, tokens, CVVs, cookies).
- **Prisma Client Singleton (`src/lib/prisma.ts`)**: Global singleton preventing connection leaks during development hot-reloads; event-driven structured logging for queries and errors.
- **Graceful Lifecycle Management (`src/config/database.ts`)**: Explicit `connectDatabase()`, `disconnectDatabase()`, and non-throwing `checkDatabaseHealth()` utilities with credential sanitization.

---

## 2. Folder Structure

```
apps/api/
├── prisma/
│   ├── schema.prisma           # Canonical 28-model marketplace schema
│   ├── seed.ts                 # Idempotent seed script (Cities, Localities, Categories, Services)
│   └── migrations/
│       └── 20261116000000_init/
│           └── migration.sql   # Initial PostgreSQL DDL migration script
├── src/
│   ├── config/
│   │   ├── database.ts         # Database connection, health check & URL sanitization
│   │   ├── env.ts              # Zod environment schema & parser (validates DATABASE_URL)
│   │   └── logger.ts           # Pino structured logger with redactions
│   ├── controllers/
│   │   └── health.controller.ts# Health check response generator
│   ├── lib/
│   │   └── prisma.ts           # Shared PrismaClient singleton instance
│   ├── middleware/
│   │   ├── error.middleware.ts # Centralized error handling
│   │   ├── notFound.middleware.ts # 404 Not Found handler
│   │   ├── rateLimiter.middleware.ts # IP-based rate limiting
│   │   └── requestId.middleware.ts # Unique x-request-id generator
│   ├── routes/
│   │   ├── health.routes.ts    # Health routes
│   │   └── index.ts            # v1 API router entrypoint
│   ├── services/               # Business logic services (Batch 2+)
│   ├── types/
│   │   └── index.ts            # Shared API interfaces & AppError
│   ├── utils/
│   │   └── response.ts         # sendSuccess & sendError response helpers
│   ├── app.ts                  # Express application factory
│   └── server.ts               # HTTP server & graceful shutdown listener
├── tests/
│   ├── database.test.ts        # Prisma client initialization, sanitization & health tests
│   ├── env.test.ts             # Environment schema validation tests
│   ├── error.test.ts           # JSON error, Zod error, 500 tests
│   ├── health.test.ts          # Root and /api/v1 health endpoint tests
│   ├── notFound.test.ts        # 404 handler tests
│   └── security.test.ts        # Helmet, CORS, and rate limiting tests
├── .env.example                # Documented configuration template
├── .gitignore                  # Git ignore rules
├── package.json                # Project dependencies and npm scripts
├── tsconfig.json               # TypeScript compiler configuration
├── vitest.config.ts            # Vitest testing configuration
└── README.md                   # This documentation file
```

---

## 3. Environment Variables

Create `.env` inside `apps/api/` (or copy from `.env.example`):

```bash
cp .env.example .env
```

| Variable | Type | Default | Description |
| :--- | :---: | :---: | :--- |
| `PORT` | number | `5000` | HTTP port on which the Express server listens. |
| `NODE_ENV` | string | `development` | Environment mode (`development`, `test`, `production`). |
| `API_PREFIX` | string | `/api/v1` | Versioned route prefix for API endpoints. |
| `FRONTEND_URL` | string | `http://localhost:3000` | Allowed origin for Cross-Origin Resource Sharing (CORS). |
| `LOG_LEVEL` | string | `info` | Pino log level (`trace`, `debug`, `info`, `warn`, `error`, `fatal`). |
| `RATE_LIMIT_WINDOW_MS` | number | `900000` | Rate limiting sliding window in ms (15 minutes). |
| `RATE_LIMIT_MAX` | number | `100` | Maximum requests per IP within the rate limit window. |
| `TRUST_PROXY` | boolean | `false` | Reverse proxy trust (set true only behind trusted Nginx/Cloudflare). |
| `DATABASE_URL` | string | *Local default* | PostgreSQL connection string (`postgresql://USER:PASS@HOST:5432/DB?schema=public`). |

---

## 4. PostgreSQL & Prisma Database Operations

### 4.1 Prerequisites
- PostgreSQL 15 or higher.
- A dedicated database (e.g. `kaamconnect_dev`).

### 4.2 Database Connection String Format
```text
postgresql://USER:PASSWORD@HOST:5432/DATABASE_NAME?schema=public
```
*Example for local development:*
```text
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/kaamconnect_dev?schema=public"
```

### 4.3 Available Database Scripts

Run these from the repository root or inside `apps/api/`:

| Command | Root Script | Purpose |
| :--- | :--- | :--- |
| **Validate Schema** | `npm run db:validate` | Validates `prisma/schema.prisma` syntax and relation integrity. |
| **Generate Client** | `npm run db:generate` | Compiles type-safe TypeScript Prisma Client to `node_modules/@prisma/client`. |
| **Development Migration** | `npm run db:migrate` | Runs `prisma migrate dev` (creates and applies migrations in development). |
| **Production Migration** | `npm run db:deploy` | Runs `prisma migrate deploy` (applies existing migrations safely in CI/CD without generating new ones). |
| **Seed Database** | `npm run db:seed` | Runs idempotent seed (`prisma/seed.ts`) populating cities, areas, categories & services. |

### 4.4 Primary Keys (UUIDv7) & Financial Precision Standards
- **Primary Keys (RFC 9562 UUIDv7)**: All 28 Prisma models define `@id @default(uuid(7)) @db.Uuid`.
  - **Prisma Client Generation**: Timestamp-ordered UUIDv7 values are automatically generated application-side by Prisma Client during `create()` operations, preventing B-tree index fragmentation while keeping IDs secure and unguessable.
  - **PostgreSQL Raw SQL Direct Inserts**: PostgreSQL DDL creates `id UUID NOT NULL PRIMARY KEY` without an in-database `DEFAULT` expression (as standard PostgreSQL distributions do not bundle a native `uuid_generate_v7()` function). Direct raw SQL inserts (via `psql` or `prisma.$executeRaw`) **must explicitly supply a UUIDv7 value** in the statement.
- **Monetary Precision**: All currency amounts use PostgreSQL `NUMERIC(10, 2)` (Prisma `Decimal`) to eliminate floating-point drift.
- **Platform Fee Decoupling**: Platform fees are configurable per category (`ServiceCategory.platformFee Decimal?`) and initialized to neutral `0.00` on `Booking.platformFee` and `Commission.platformFee`. No unapproved ₹29 platform fee is hardcoded.
- **Dedicated CommissionStatus Lifecycle**: Individual booking commission rows utilize a dedicated `CommissionStatus` enum (`CALCULATED`, `PENDING`, `ELIGIBLE_FOR_SETTLEMENT`, `SETTLED`, `CANCELLED`, `REFUNDED`), decoupled from batch disbursement payout states on `SettlementStatus`.

---

## 5. Development vs Production Migrations

### In Development (`npm run db:migrate` / `prisma migrate dev`)
- Interactive CLI detecting schema changes and generating timestamped migration folders (`prisma/migrations/YYYYMMDDHHMMSS_name/migration.sql`).
- Automatically triggers `prisma generate` to update types immediately.
- **Warning**: Never use `prisma migrate reset` or force flags if your database contains test or staging data.

### In Production / CI-CD (`npm run db:deploy` / `prisma migrate deploy`)
- **Non-interactive**: Only executes committed, verified migration scripts from `prisma/migrations/`.
- Never generates new migrations or modifies `schema.prisma`.
- Safely updates database tables in an atomic transaction; fails and rolls back cleanly if any constraint fails.

---

## 6. Safe Database Backup & Migration Best Practices

1. **Always Create a Backup Before Deploying Migrations**:
   ```bash
   pg_dump -h HOST -U USER -d DATABASE_NAME -F c -b -v -f "kaamconnect_backup_$(date +%Y%m%d_%H%M%S).dump"
   ```
2. **Never Run Destructive Commands**:
   - `prisma migrate reset` is strictly disabled on staging and production environments.
   - Dropping columns or tables with historical financial or booking data is prohibited under Indian tax laws (7-year retention).
3. **Additive Schema Migrations**:
   - Add new columns as optional (`Nullable`) or provide a database-level `DEFAULT`.
   - Rename columns using a two-phase deprecation strategy rather than an immediate rename.

---

## 7. Troubleshooting Common Database Errors

| Error Code | Error Symptom | Cause & Resolution |
| :--- | :--- | :--- |
| **P1001** | *Can't reach database server at `host:port`* | PostgreSQL server is offline or firewall is blocking port 5432. Check if the database service is running (`systemctl status postgresql` or Windows Services). |
| **P1003** | *Database `dbname` does not exist* | The target database specified in `DATABASE_URL` has not been created yet. Run `CREATE DATABASE kaamconnect_dev;` in PostgreSQL. |
| **P1012** | *Prisma schema validation error* | Syntax error in `schema.prisma` or missing `DATABASE_URL`. Run `npm run db:validate` for line-by-line diagnosis. |
| **P1017** | *Server has closed the connection* | Connection pool exhausted or timeout. Increase connection timeout in query string: `?connect_timeout=15`. |
| **Credentials in Logs** | *Preventing credential leaks* | All connection strings passed to `src/config/database.ts` are automatically scrubbed via `sanitizeDatabaseUrl()`. |

---

## 8. Development & Running Locally

### Run Backend in Development Mode
```bash
npm run dev:api
```

### Run All Backend Tests (Vitest)
```bash
npm run test:api
```

### Typecheck TypeScript
```bash
npm run typecheck:api
```

### Lint Backend Code (ESLint)
```bash
npm run lint:api
```

### Compile Production Build
```bash
npm run build:api
```

---

## 9. Current Scope & Known Limitations (Batch 1B)

1. **Database Foundation Complete**: All 28 entities, enums, indexes, constraints, and initial migration SQL are authored and validated.
2. **Live Database Execution**: In environments where a live PostgreSQL instance is not yet running, `npm run test:api` and `npm run build:api` pass completely via decoupled initialization; migration execution and seed application will run once a live PostgreSQL server is connected via `DATABASE_URL`.
3. **No Authentication**: User registration, password hashing (Argon2id), phone OTPs, and JWT sessions will be implemented during **Batch 2 (Authentication & Authorization)**.
4. **No Frontend API Connection**: The Next.js frontend continues to run independently using its demo persistence layer to preserve zero regressions.
