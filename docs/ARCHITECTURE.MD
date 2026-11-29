# Project Compass

Vantra is a fleet telemetry platform. Vehicles send location. Dispatchers watch a live dashboard and receive offline alerts. A large customer left because fleets were not isolated and the product felt unreliable. Two larger customers are due to onboard this quarter. On-call has logged three alert incidents. Sales expects about 50,000 vehicles. The team is now two engineers. The full program is about 20 days. This slice is the 48-hour cut of that program: prove tenant isolation on the live fleet path, with a service split and a cache that stays correct across that split.

## 1. Architecture

The inherited app was one NestJS process and one MongoDB database. Redis was running and unused. Dashboard, alerting, and an hourly drift job all read or wrote the same telemetry collection. That shared collection is the real seam, not the fact that the code lived in one repository.

Each collection now has one owning service. Services do not import each other's schemas. MongoDB is the source of truth. Redis holds a cache and a stream, and both can be rebuilt.

```mermaid
flowchart LR
  subgraph Clients
    D[Dispatcher dashboard]
    DV[Vehicle devices]
  end

  subgraph IF[Identity and Fleet API]
    A[Auth and JWT]
    V[Tenants and vehicles]
  end

  subgraph T[Telemetry API]
    I[Ingestion]
    RAW[(Raw telemetry)]
    P[(Latest status projection)]
  end

  subgraph O[Fleet Operations API]
    DASH[Dashboard and cache]
    AL[Alerts and offline sweep]
  end

  M[(MongoDB)]
  RS[(Redis: cache and event stream)]

  D -->|login, vehicle list| IF
  D -->|dashboard| O
  DV -->|device credentials| T

  IF --> M
  T --> M
  O --> M

  T -->|latest.changed after commit| RS
  RS -->|replayable events| O
  O <--> RS

  O -.->|internal HTTP: fleet metadata| IF
  O -.->|internal HTTP: latest status| T
```

| Service | Owns | Talks to callers on |
| --- | --- | --- |
| Identity & Fleet | tenants, users, vehicles, device-key hashes | `/auth`, `/vehicles` |
| Telemetry | raw events, latest-status projection | `/ingestion` |
| Fleet Operations | dashboard cache, alerts, offline episodes | `/dashboard`, `/alerts`, `/admin` |

An nginx gateway on port 3000 routes by path. It does not authenticate and it does not own data. Identity listens on 3001, Telemetry on 3002, Operations on 3003. Service-to-service reads use `/internal` and a separate `x-internal-token`. The gateway does not expose those routes.

A user belongs to one tenant. The JWT carries `tenantId` and `role`. The client never sends a tenant id as proof. Every query, cache key, and sweep uses the tenant on the token. Cross-tenant vehicle and recalibration calls return 404. A dispatcher cannot create users, vehicles, or force a recalibration. A device key is bound to one vehicle. Only a hash is stored. Telemetry resolves the key through Identity and takes the tenant from the vehicle.

The dashboard used to load every vehicle and then query the latest event once per vehicle. Telemetry now keeps one latest-status document per tenant and vehicle. Location follows the newest device timestamp. Connectivity follows the newest time the server received a packet, so a late packet still proves the vehicle is online without moving the pin backward. The dashboard joins the fleet and that read model in two calls.

Operations caches `GET /dashboard/vehicle-statuses` under the tenant and a generation number. After the database commit, Telemetry appends `latest.changed` to a Redis stream. Operations applies each event once, ignores an older version, and bumps only that tenant's generation. A slow read may store a payload only for the generation it saw when it started, so it cannot write stale data under the new generation. If Redis is down, the dashboard reads the projection. The fleet list is not cached. A GPS ping does not change it.

Offline detection lives in Operations. One unresolved offline alert is allowed per vehicle. A newer reading closes it. A vehicle that recovers can alert again inside six hours. The sweep only creates an alert if the snapshot it evaluated is still current. Sending that alert to an inbox is a later phase.

The 20-day migration puts tenant keys on the data before any split. Each extraction is expand, backfill, shadow, switch, then retire. The old path stays until the shadow comparison matches.

| Days | Work |
| --- | --- |
| 1–3 | Tenant ownership and tokens that carry tenant and role |
| 4–6 | Telemetry beside the old process, then move ingestion |
| 7–8 | Latest-status projection and the tenant cache |
| 9–13 | Alert delivery: outbox, retries, replay. Kafka only if a measurement says the stream is not enough |
| 14–16 | Audit records for admin actions |
| 17–20 | About 50,000 vehicles, and a written rollback |

## 2. Prioritization plan

Isolation is first because it is why a customer left and why two onboardings are blocked. Everything else for an enterprise fleet assumes it.

| Priority | Item | Why this order |
| --- | --- | --- |
| Now | Multi-tenant isolation, the service split, and a coherent dashboard cache | Security blocker, and the live path the two customers will use |
| Next | Alert delivery | Three incidents this quarter. Detection is in this slice. Delivery needs a replica set and a clear bar for "no dropped alerts" |
| Foundations now, proof later | Scale to about 50,000 vehicles | The split, indexes, projection, and cache are the shape. Capacity is not claimed until it is measured |
| Later | Audit logging | Needed for regulated customers, not described as blocking these two onboardings |
| Later | Custom widgets, historical export | One customer's request, not a platform blocker |
| Not now | Push notifications, geofencing, predictive maintenance | No signed demand. The maintenance data is inconsistent |

## 3. Summary

Completed in this slice:

- Tenant isolation on users, vehicles, telemetry, alerts, and the latest-status projection. `npm run verify:isolation` checks it through the gateway.
- Three services behind the gateway, with internal routes closed to the public token.
- The latest-status read model. At 1,001 vehicles the dashboard went from 3.285 seconds to about 0.033 seconds.
- The Redis cache. On 1,003 vehicles an uncached read was 45.5 ms, a cached read was 6.3 ms, and a new location was visible 41 ms after ingest. A test pauses a slow read and checks it cannot republish stale data under the new generation.
- Offline detection: one active alert, recovery on a newer reading, a new episode after recovery, and a sweep that drops a stale snapshot.
- The fixes required to run it. Correct container entrypoint, `.dockerignore`, install from the lockfile, health checks before startup, and creating the `alerts` collection on an empty database.
- Docker Compose, a two-tenant seed of 2,000 vehicles and about 1,000,000 events, and a short API list for the demo.

Left out or simplified, and why:

- Alert delivery to an inbox. The defects in the code were detection: the wrong clock, a six-hour mute, and two sweeps inserting the same alert. A broker would not have fixed those. The outbox and replay stay in days 9–13.
- One MongoDB instead of a database per service. Separate databases would have been a data-move project. The rule is collection ownership. A bad query can still load the shared server. That is accepted until the load test.
- The gateway is nginx, not a fourth service. It would have owned nothing.
- One tenant per user, and the role lives in the JWT for 12 hours. A role change applies on the next login. Server-side membership is the later cutover.
- Ingestion retries can insert another raw event. The projection still moves forward. Idempotency keys are later. The seeded duplicates stay as the fixture.
- The hourly job still rewrites the device timestamp. Connectivity no longer uses that rewritten value. Making the raw event immutable needs a backfill, not a one-line delete.
- `fleetName` is a label. The seed sets it from the tenant so the demo is readable. The filter is `tenantId`.
- No 50,000-vehicle run, audit log, Kafka, widgets, geofences, export, or push. Isolation does not depend on them.

## 4. Reflection

What the code changed along the way:

- The image did not start. It ran `dist/main.js`, but the build emits `dist/src/.../main.js`. The start command now uses the emitted file.
- There was no `.dockerignore`, so a host `node_modules` could overwrite the Linux install. The image installs from the lockfile with `npm ci`.
- Compose did not wait for Mongo. Services now start only after Mongo and Redis are healthy, and `GET /health` reports the database.
- A wiped database failed next. Operations listed alert indexes before the `alerts` collection existed. Startup creates that collection first, then builds the unique active-alert index.
- The dashboard was slow because it queried once per vehicle, not because Redis was missing. At 1,001 vehicles that was 3.285 seconds. Two batch reads were about 0.033 seconds. The cache came after that read model.
- `fleetName` looked like the tenant. It is only a label. The check is `tenantId` on the row and in the token.

With more time:

- Check production indexes. The local seed is not production.
- Run about 50,000 vehicles and record where MongoDB or the full dashboard response gives way.
- Confirm devices can send a key, and how long old firmware must keep working.
- Compare Telemetry with the old write path before a real cutover.
- Move role and tenant checks out of the 12-hour token so access can be removed the same day.
