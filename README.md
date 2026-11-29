# Vantra

Fleet telemetry backend. NestJS + MongoDB, with Redis provisioned for
dashboard caching.

## Requirements

- Node.js 20+
- Docker and Docker Compose v2

## Local setup (no Docker)

1. `npm ci`
2. `cp .env.example .env`
3. Start MongoDB and Redis, for example `docker compose up -d mongo redis`
4. `npm run seed` to populate MongoDB with historical fleet data
5. `npm run start:dev`

## Docker

1. `docker compose up --build -d`
2. Seed the full dataset: `docker compose --profile seed run --rm --build seed`
3. Check readiness: `curl http://localhost:3000/health`

The full seed creates 2,000 vehicles and just over 1,000,000 telemetry
events, including the duplicates and out-of-order records described below.
It takes a few minutes.

For a smaller dataset during fast iteration:

```bash
VANTRA_SEED_VEHICLE_COUNT_OVERRIDE=20 VANTRA_SEED_READINGS_OVERRIDE=50 \
  docker compose --profile seed run --rm --build seed
```

The seed is destructive: it clears the `tenants`, `vehicles`,
`telemetryevents`, `users`, and `alerts` collections in the target database
before inserting. Only run it against a development database.

### Startup and health

The API waits for MongoDB and Redis to report healthy before it starts.
`GET /health` returns `200` when the API is ready and MongoDB is connected,
and `503` otherwise.

To stop the stack, run `docker compose down`. Add `-v` to also delete the
MongoDB volume.

## Seeded data

The seed intentionally reproduces the kind of data a real fleet accumulates:

- exact duplicate events (~0.5%)
- device timestamps that arrive out of order (~2%)
- events missing a field (~1%)
- string battery values in older history and numeric values in newer history

The seed creates two tenants so isolation can be exercised against realistic
data. All three logins use the password `demo-password-123`:

| Login | Tenant | Role |
| --- | --- | --- |
| `demo@vantra.internal` | Northbound Logistics | admin |
| `dispatcher@vantra.internal` | Northbound Logistics | dispatcher |
| `demo-b@vantra.internal` | Coastal Freight | admin |

Vehicle IDs `VH-00001` through `VH-01000` belong to Northbound; the remainder
belong to Coastal.

## Multi-tenancy and device credentials

A user belongs to exactly one tenant. The JWT carries `tenantId` and `role`,
and every vehicle, dashboard, alert, telemetry, and cache key is scoped by the
tenant in that token. Cross-tenant lookups return `404` rather than `403`, so
the API does not confirm that another tenant's resource exists. Older tokens
without tenant claims are rejected.

`POST /auth/register` is an administrative endpoint: it requires an admin JWT
and always provisions the new user into the caller's tenant. A tenant ID is
never accepted from the request body.

Telemetry ingestion requires an `x-device-key` header. A device key is bound
to one vehicle and one tenant; the tenant is derived from that vehicle record.
Creating a vehicle through the admin API returns the plaintext key exactly
once, and only its SHA-256 hash is stored. The seed uses deterministic
`dev-VH-00001` style keys for local testing only.

## Tenant isolation check

With the stack running and the full seed applied:

```bash
npm run verify:isolation
```

The check logs in as both tenants and asserts that vehicle reads, dashboard
responses, alerts, ingestion, registration, and admin recalibration stay
within the caller's tenant. It exits non-zero on failure.

## Design documents

- [Architecture & prioritization](docs/ARCHITECTURE.MD)

## Scripts

- `npm run start:dev` - run the API locally with hot reload
- `npm run build` - compile to `dist/`
- `npm start` - run the compiled API
- `npm run seed` - populate MongoDB with two tenants, fleet, and telemetry data
- `npm run verify:isolation` - run the two-tenant isolation checks against a running API
- `npm test` - run the test suite
- `npm run typecheck` - type-check without emitting

## Known issues

This has grown organically over the past several months and hasn't had a
dedicated cleanup pass. If something in local dev doesn't come up cleanly
on the first try, it's likely not you - check logs before assuming your
environment is misconfigured.
