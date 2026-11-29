# Vantra

Fleet telemetry backend. NestJS + MongoDB, split into three services and fronted
by an nginx gateway. Redis is provisioned for dashboard caching.

## Services

| Service | Direct port | Owns | Public routes |
| --- | --- | --- | --- |
| Identity & Fleet | `3001` | tenants, users, vehicles, device keys | `/auth`, `/vehicles`, `/health` |
| Telemetry | `3002` | raw telemetry, latest-status projection, drift job | `/ingestion`, `/health` |
| Fleet Operations | `3003` | dashboard, alerts | `/dashboard`, `/alerts`, `/admin`, `/health` |

Client traffic goes through the gateway on **port 3000**. Each service exposes
its own port for debugging. Service-to-service calls use `/internal/*` routes
protected by `x-internal-token`; the gateway does not expose those routes.

Architecture, priorities, what this slice finished, and what it left out: [docs/ARCHITECTURE.MD](docs/ARCHITECTURE.MD).
Request examples for every public route: [docs/API.md](docs/API.md).

## Requirements

- Node.js 20+
- Docker and Docker Compose v2

## Docker

1. `docker compose up --build -d`
2. Seed the full dataset: `docker compose --profile seed run --rm --build seed`
3. Check readiness: `curl http://localhost:3000/health`
4. Check the gateway: `curl http://localhost:3000/gateway-health`

The full seed creates two tenants, 2,000 vehicles (1,000 each), and just over
1,000,000 telemetry events, including the duplicates and out-of-order records
described below. It takes a few minutes and also builds the latest-status
projection.

For a smaller dataset during fast iteration:

```bash
VANTRA_SEED_VEHICLE_COUNT_OVERRIDE=20 VANTRA_SEED_READINGS_OVERRIDE=50 \
  docker compose --profile seed run --rm --build seed
```

The seed is destructive: it clears the `tenants`, `vehicles`,
`telemetryevents`, `lateststatuses`, `users`, `alerts`, and `offlineepisodes`
collections in the target database before inserting. Only run it against a
development database.

To stop the stack, run `docker compose down`. Add `-v` to also delete the
MongoDB volume.

## Local development (no Docker for the services)

1. `npm ci`
2. `cp .env.example .env`
3. Start MongoDB and Redis: `docker compose up -d mongo redis`
4. `npm run seed`
5. In three terminals:
   - `npm run start:dev:identity`
   - `npm run start:dev:telemetry`
   - `npm run start:dev:operations`

Locally the services listen on `3001`, `3002`, and `3003`; there is no gateway.
Keep the `.env` defaults, or export the same `JWT_SECRET` and
`INTERNAL_SERVICE_TOKEN` for all three processes.

## Seeded data

The seed intentionally reproduces the kind of data a real fleet accumulates:

- exact duplicate events (~0.5%)
- device timestamps that arrive out of order (~2%)
- events missing a field (~1%)
- string battery values in older history and numeric values in newer history

The demo logins all use the password `demo-password-123`:

| Login | Tenant | Role |
| --- | --- | --- |
| `admin@northbound.internal` | Northbound Logistics | admin |
| `dispatcher@northbound.internal` | Northbound Logistics | dispatcher |
| `admin@coastal.internal` | Coastal Freight | admin |

Vehicle IDs `VH-00001` through `VH-01000` belong to Northbound; the remainder
belong to Coastal. The seed's device keys are `dev-<vehicleId>` for local
testing only.

## Multi-tenancy and device credentials

A user belongs to exactly one tenant. The JWT carries `tenantId` and `role`,
and every public and internal read is scoped by the tenant in that token.
Cross-tenant lookups return `404` rather than `403`, so the API does not confirm
that another tenant's resource exists. Tokens without tenant claims are
rejected.

`POST /auth/register` is administrative: it requires an admin JWT and
provisions the new user into the caller's tenant. A tenant ID is never accepted
from the request body.

Telemetry ingestion requires an `x-device-key` header. A device key is bound to
one vehicle and one tenant; Telemetry resolves it through Identity & Fleet and
derives the tenant from the vehicle record. Creating a vehicle through the
admin API returns the plaintext key exactly once; only its SHA-256 hash is
stored.

## Latest-status projection

Telemetry maintains one `lateststatuses` document per `(tenantId, vehicleId)`.
Location follows the newest device timestamp; connectivity follows the newest
`receivedAt`, so a delayed reading proves the vehicle is online without
rewriting its location. The dashboard fetches the vehicle list from Identity
and the read model from Telemetry in two batch calls instead of one query per
vehicle. At 1,001 vehicles the local dashboard read dropped from **3.285s** to
**~0.03s**.

## Dashboard cache

Fleet Operations caches `GET /dashboard/vehicle-statuses` in Redis under the
tenant and a generation counter:

```text
ops:{tenantId}:generation
ops:{tenantId}:vehicle-statuses:{generation}
```

Telemetry appends `latest.changed` to the Redis stream `telemetry:latest.changed`
only after the raw event and the latest-status projection have committed.
Operations applies each event id once, ignores a version it has already
applied, and increments that tenant's generation. The next dashboard read
misses and rebuilds. A read stores its result only under the generation it
saw at the start, so a slow response cannot write stale data into the new
generation. Entries expire after 45 seconds, which only bounds a lost
notification. If Redis is down, the dashboard reads the projection directly.

## Tenant isolation check

With the stack running and the full seed applied:

```bash
npm run verify:isolation
```

The check logs in as both tenants and asserts that vehicle reads, dashboard
responses, alerts, ingestion, registration, and admin recalibration stay within
the caller's tenant. It exits non-zero on failure.

## Scripts

- `npm run build` - compile all services and scripts to `dist/`
- `npm run start:identity` / `start:telemetry` / `start:operations` - run a compiled service
- `npm run start:dev:identity` / `start:dev:telemetry` / `start:dev:operations` - hot reload
- `npm run seed` - populate MongoDB with two tenants, fleet, telemetry, and the projection
- `npm run verify:isolation` - run the two-tenant isolation checks against a running API
- `npm test` - run the test suite
- `npm run typecheck` - type-check without emitting

## Known issues

- The JWT carries the role and tenant for its 12-hour lifetime; a membership or
  role change takes effect on the next token refresh.
- The drift-correction job still rewrites raw `recordedAt`; the architecture
  document treats that as migration work.
- Offline detection closes an episode when connectivity returns, and a new
  episode can alert again inside six hours. Nothing delivers that alert to an
  inbox or push channel; delivery remains migration work.
- A crash after the telemetry commit and before `latest.changed` is published
  can leave a dashboard cache stale until reconciliation (about 30 seconds) or
  the 45-second TTL. Publication is at-least-once, not atomic with MongoDB.
