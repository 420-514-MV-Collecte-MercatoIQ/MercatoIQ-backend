<div align="center">

# ⚽ MercatoIQ Backend API

**European Football Performance & Financial Intelligence REST API**  
*Connecting on-pitch metrics with transfer market realities across the UEFA Champions League & Top 5 European Leagues (2012 to present).*

[![NestJS](https://img.shields.io/badge/NestJS-10-E0234E?style=for-the-badge&logo=nestjs&logoColor=white)](https://nestjs.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-7-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io/)
[![Swagger](https://img.shields.io/badge/Swagger-OpenAPI_3-85EA2D?style=for-the-badge&logo=swagger&logoColor=black)](http://localhost:3000/api/docs)
[![Jest](https://img.shields.io/badge/Jest-Tests-C21325?style=for-the-badge&logo=jest&logoColor=white)](https://jestjs.io/)

[Quick Start](#-quick-start) · [Architecture](#-architecture) · [API Overview](#-api-overview) · [Environment](#-environment-variables) · [Scripts](#-useful-commands)

</div>

## 🧭 Architecture

The API serves pre-aggregated **Gold** analytics, manages **Silver** domain CRUD (`players`, `transfers`), resolves player portraits via Wikipedia REST API v1 (`BACK-07`), exposes reference lookups (`clubs`, `competitions`), caches hot responses in **Redis** (`BACK-05`) with automatic `SCAN/DEL` invalidation and fail-open fallback to MongoDB, enforces **JWT + Google OAuth + RBAC** security (`SEC-01`/`SEC-02`), and orchestrates the **Python Medallion Pipeline** via `child_process.spawn` (`OPS-01`: `@Cron(EVERY_DAY_AT_3AM)`, post-CRUD Gold refresh hook, `POST /admin/pipeline/trigger`, and `GET /admin/metrics`).

```mermaid
flowchart LR
    Client["React Client<br/>/dashboard & /admin"] -->|HTTPS + JWT / Google OAuth| API["NestJS API<br/>/api/v1"]
    API <-->|Cache-Aside + SCAN/DEL| Redis[("Redis Cache<br/>Gold, Silver & Portraits")]
    API <-->|Silver CRUD, Clubs & Gold Reads| Mongo[("MongoDB<br/>Bronze · Silver · Gold")]
    API -->|OPS-01: spawn, @Cron 03:00<br/>& CRUD Gold hook| Py["Python Pipeline<br/>pandas · NumPy · scikit-learn"]
    Py -->|Upsert & Logs| Mongo
```

## 🚀 Quick Start

### 1. Start MongoDB & Redis *(from monorepo root)*
```bash
cp .env.example .env
docker compose up -d
```

### 2. Configure & Run the Backend
```bash
cd backend
cp .env.example .env
npm install
npm run start:dev
```

### 3. Verify It Works
- **Health Check:** [`http://localhost:3000/api/v1/health`](http://localhost:3000/api/v1/health)
- **Swagger UI:** [`http://localhost:3000/api/docs`](http://localhost:3000/api/docs)

## 🔌 API Overview

All routes are versioned under **`/api/v1`**. By default, `JwtAuthGuard` protects all endpoints unless decorated with `@Public()`.

| Domain | Endpoints | Access (RBAC) | Status |
| :--- | :--- | :--- | :---: |
| **Health** | `GET /health` | Public (`@Public()`) | ✅ Live |
| **Auth** | `POST /auth/register`, `POST /auth/login`, `POST /auth/google` | Public (`@Public()`, throttled `10 req/min`) | ✅ Live |
| **Players** | `GET /players`, `GET /players/:id`, `GET /players/:id/image` *(Wikipedia + Redis)*, `POST /players`, `PATCH /players/:id`, `DELETE /players/:id` | JWT Bearer (`user` / `admin`) | ✅ Live |
| **Transfers** | `GET /transfers`, `GET /transfers/:id`, `POST /transfers`, `PATCH /transfers/:id`, `DELETE /transfers/:id` | JWT Bearer (`user` / `admin`) | ✅ Live |
| **Analytics (Gold)** | `GET /analytics/kpis`, `/club-roi`, `/scouting-u23`, `/ucl-vs-domestic`, `/super-subs` *(Redis Cache-Aside)* | JWT Bearer (`user` / `admin`) | ✅ Live |
| **Clubs & Competitions** | `GET /competitions`, `GET /clubs`, `GET /clubs/:id` | JWT Bearer (`user` / `admin`) | ✅ Live |
| **Admin & Pipeline** | `POST /admin/pipeline/trigger`, `GET /admin/metrics` | **`admin` only** (`403` for `user`) | ✅ Live |

> **Security Built-In:** `helmet` (with Swagger-specific CSP), global `ThrottlerGuard` (`100 req/min` default, `10 req/min` on `/auth/*`), `AllExceptionsFilter`, `HttpLoggerMiddleware`, global `JwtAuthGuard` + `RolesGuard`, `ValidationPipe` (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`), `bcrypt` password hashing, Google ID token verification (`GOOGLE_CLIENT_ID`), and strict CORS (rejecting wildcard `*` when credentials are enabled).

## 📖 Swagger / OpenAPI Documentation

Interactive API documentation is served at [`http://localhost:3000/api/docs`](http://localhost:3000/api/docs) with:
- Persistent JWT Bearer authorization (`persistAuthorization: true`) — authenticate via `POST /api/v1/auth/login`, `/register`, or `/google` and click **Authorize**.
- Typed request and response DTO schemas (`AuthResponseDto`, `SilverPlayer`, `PlayerImageResponseDto`, `SilverTransfer`, `GoldClubTransferRoi`, `GoldUclVsDomestic`, `GoldUndervaluedScouting`, `GoldSuperSubs`, `KpisResponseDto`, `AdminMetricsResponseDto`, `TriggerPipelineDto`, `Paginated*ResponseDto`, `ErrorResponseDto`).
- Verified OpenAPI generation test (`src/swagger.spec.ts`) and runnable Postman artifacts under `docs/postman/`.

## 📂 Project Structure

```text
backend/
├── docs/
│   └── postman/
│       ├── MercatoIQ.postman_collection.json            # API collection
│       ├── MercatoIQ.postman_environment.json           # Local environment variables
│       └── MercatoIQ.production.postman_environment.json # Production HTTPS environment template (DEPLOY-03)
├── src/
│   ├── main.ts                                 # Bootstrap (configureApp + Swagger /api/docs)
│   ├── app.setup.ts                            # Helmet (Swagger CSP), /api/v1 prefix, strict CORS, ValidationPipe
│   ├── app.module.ts                           # Root module (Config, Throttler, Mongoose, RedisCache, guards, logger)
│   ├── app.controller.ts                       # GET /api/v1/health (@Public)
│   ├── app.service.ts                          # Health status service
│   ├── cache/                                  # Global RedisCacheModule (ioredis, SCAN/DEL invalidation & stats)
│   ├── config/
│   │   ├── database.config.ts                  # MongoDB connection factory
│   │   ├── pipeline.config.ts                  # Python binary, script path, timeout & @Cron flags
│   │   ├── redis.config.ts                     # Redis URL / host / port / TTL config
│   │   └── security.config.ts                  # Helmet, CORS, Throttler & ValidationPipe builders
│   ├── common/
│   │   ├── dto/
│   │   │   ├── pagination-query.dto.ts         # Shared ?page=1&limit=20 validation DTO
│   │   │   └── paginated-response.dto.ts       # Shared response, pagination meta, and error DTOs
│   │   ├── filters/all-exceptions.filter.ts    # Uniform JSON error response & logging
│   │   └── middleware/http-logger.middleware.ts # Safe HTTP request/response logger
│   ├── database/
│   │   ├── database.module.ts                  # Registers Silver & Gold Mongoose models
│   │   └── schemas/
│   │       ├── silver/                         # SilverPlayer, SilverAppearance, SilverTransfer
│   │       └── gold/                           # GoldClubTransferRoi, GoldUclVsDomestic, GoldUndervaluedScouting, GoldSuperSubs
│   ├── admin/                                  # Admin-only /admin/pipeline/trigger & /admin/metrics controller, service & DTOs
│   ├── auth/                                   # JWT auth, login/register/google OAuth, @Public/@Roles, guards
│   ├── clubs/                                  # Reference API (/competitions, /clubs, /clubs/:id), schemas & DTOs
│   ├── pipeline/                               # PipelineService (child_process.spawn, @Cron, CRUD Gold hook) & PipelineLog schema
│   ├── users/                                  # Users schema & lookup/creation service
│   ├── players/                                # Silver Players CRUD, Wikipedia portrait service & DTOs
│   ├── transfers/                              # Silver Transfers CRUD controller, service & DTOs
│   ├── analytics/                              # Gold Q1-Q4 + KPIs controller, service (Redis cached) & DTOs
│   └── swagger.spec.ts                         # OpenAPI schema & route coverage test
├── test/
│   ├── helpers/                                # Shared in-memory Mongoose/Redis stores & Supertest app factory
│   ├── analytics-gold.e2e-spec.ts              # E2E tests for Gold analytics & KPIs
│   ├── crud-and-cache.e2e-spec.ts              # E2E tests for Silver CRUD & Redis SCAN/DEL invalidation
│   ├── security-auth.e2e-spec.ts               # E2E tests for JWT, RBAC (401/403/400) & ThrottlerGuard (429)
│   └── jest-e2e.json                           # E2E Jest configuration
├── .env.example                                # Environment template
└── package.json                                # Dependencies & npm scripts
```

## ⚙️ Environment Variables

Copy `.env.example` to `.env` and adjust if needed:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | Runtime environment mode |
| `PORT` | `3000` | HTTP server port |
| `API_PREFIX` | `api/v1` | Global URI version prefix |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed React frontend origin(s), comma-separated (`*` forbidden) |
| `THROTTLE_TTL` / `THROTTLE_LIMIT` | `60000` / `100` | Global rate-limit window (ms) and request cap (`/auth/*` capped at `10/min`) |
| `MONGO_URI` | `mongodb://admin:...@localhost:27017/mercatoiq?authSource=admin` | MongoDB connection URI |
| `REDIS_URL` | *(optional)* | Full Redis connection URL (overrides `REDIS_HOST`/`REDIS_PORT`, e.g. Upstash/Redis Cloud) |
| `REDIS_HOST` / `REDIS_PORT` | `localhost` / `6379` | Redis cache server when `REDIS_URL` is unset |
| `REDIS_TTL_SECONDS` | `300` | Default cache expiration (seconds) |
| `JWT_SECRET` / `JWT_EXPIRES_IN` | `change_me_...` / `24h` | JWT signing secret & lifetime |
| `BCRYPT_SALT_ROUNDS` | `10` | Password hashing cost factor |
| `GOOGLE_CLIENT_ID` | *(optional)* | Google OAuth Web Client ID enabling `POST /api/v1/auth/google` |
| `PYTHON_BIN` / `PIPELINE_SCRIPT_PATH` | `python3` / `../pipeline/run_pipeline.py` | Python runtime & pipeline entrypoint (use `../.venv/bin/python3` for monorepo `.venv`) |
| `PIPELINE_TIMEOUT_MS` | `600000` | Max runtime (ms) before spawned Python pipeline process is terminated |
| `PIPELINE_OFFLINE` | `false` | Pass `--offline` flag when `true` to read strictly from `/pipeline/backup_data/` |
| `PIPELINE_CRON_ENABLED` | `true` | Enable/disable daily `03:00` `@Cron` pipeline execution |

## 🛠️ Useful Commands

```bash
npm run start:dev   # Start API in watch mode
npm run build       # Compile TypeScript to dist/
npm run start:prod  # Run compiled production build
npm test            # Run Jest unit tests (27 suites / 134 tests passing)
npm run test:cov    # Run tests with coverage report (87.7% stmts / 88.17% lines / 78.69% funcs; threshold >= 70%)
npm run test:e2e    # Run Supertest end-to-end suite (3 suites / 18 tests passing: Gold, CRUD/Cache & JWT/RBAC/Throttler)
npm run test:postman # Run live Postman route & data assertions via Newman
npm run format      # Format codebase with Prettier
```

## 🧪 Postman Route & Data Tests

The Postman collection (`docs/postman/MercatoIQ.postman_collection.json`), local environment (`docs/postman/MercatoIQ.postman_environment.json`), and production HTTPS environment template (`docs/postman/MercatoIQ.production.postman_environment.json`) include automated `pm.test` assertions verifying live HTTP status codes, JWT guard enforcement (`401`/`409`/`404`/`400`), Silver CRUD persistence (using disposable IDs), and Gold analytical data integrity.

```bash
# Option 1: Postman CLI (Local)
postman collection run docs/postman/MercatoIQ.postman_collection.json -e docs/postman/MercatoIQ.postman_environment.json

# Option 2: npm script (Newman - Local)
npm run test:postman

# Option 3: Production HTTPS (after DEPLOY-02 #24 is live; replace base_url)
npx newman run docs/postman/MercatoIQ.postman_collection.json -e docs/postman/MercatoIQ.production.postman_environment.json --env-var "base_url=https://<your-api-domain>/api/v1"
```

## 🌿 Git Flow

1. Always branch off **`develop`**: `git checkout develop && git pull origin develop`
2. Create a feature branch: `git checkout -b feature/<ticket>-<short-name>` *(e.g. `feature/back-02-schemas`)*
3. Ensure `npm run build` and `npm test` pass before merging back into **`develop`**.
