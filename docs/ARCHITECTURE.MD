# Project Compass — Architecture & Prioritization

**Status legend.** **Observed** — read directly in the current code. **Measured** — reproduced locally. **Designed** — target state, not built. **Assumed** — believed but unvalidated.

## 1. Context and constraints

Vantra is a fleet and asset telemetry platform. Vehicles stream location and sensor data to a backend; dispatchers watch a live dashboard and receive anomaly alerts.

The business context driving Project Compass:

- A large customer churned at renewal, citing reliability and the absence of data isolation between fleets.
- Two larger logistics customers are in procurement, with onboarding committed for end of quarter.
- On-call has logged three alerting incidents this quarter involving delayed or missed alerts.
- Sales projects roughly 4x fleet growth to ~50,000 vehicles over two quarters.
- The founding team has shrunk from five engineers to two.

Project Compass is scoped at roughly 20 days. This submission targets one focused business-critical slice in 48 hours, decomposed far enough to prove the boundaries, rather than partially implementing every backlog item.

**Slice scope:** end-to-end multi-tenant data isolation, supported by a tenant-safe live fleet status path split across three services, a Redis dashboard cache that stays coherent across the split, and reproducible concurrency tests. Projections, indexes, and service decomposition establish horizontal-scaling foundations; capacity at 50,000 vehicles remains unvalidated.

**Additional hardening only after the mandatory slice is green:** focused offline-alert correctness fixes for connectivity timestamps, active-alert uniqueness, recovery, new offline episodes, and stale sweeps.

**Explicitly out of scope for the slice:** predictive maintenance, geofencing, custom widgets, push notifications, historical export, an end-to-end no-dropped-alert delivery guarantee, validated 50,000-vehicle capacity, audit logging, a general event-sourcing platform, and adding Kafka. Redis Streams is sufficient for the replayable event path in this slice.

## 2. Current system, as it actually behaves (Observed)

This section describes the codebase as inherited, before the changes listed in §12.

A single NestJS 10 process connects to one MongoDB database. Redis runs in Compose but nothing uses it.

| Module | Responsibility | Data touched |
| --- | --- | --- |
| `auth` | registration, login, JWT issuance/verification | `users` |
| `vehicles` | vehicle create/list/fetch | `vehicles` |
| `ingestion` | GPS telemetry writes | `telemetryevents` |
| `dashboard` | fleet list and latest status per vehicle | `vehicles`, `telemetryevents` |
| `alerting` | offline sweep, alert lookup, force recalibration | `telemetryevents`, `alerts` |
| `common` | hourly clock-drift correction | `telemetryevents` |

The important structural fact is not that it is a monolith, but that **three modules query the telemetry collection directly**: dashboard, alerting, and the drift job. Those are the real extraction seams.

Auth issues a JWT containing only `sub` and `email`; the stored `role` is never propagated. Registration is public and every authenticated user can read every vehicle, so the fleet is effectively one tenant today. `fleetName` is a display attribute, not a security boundary.

Ingestion is unauthenticated, accepts any `vehicleId`, performs no vehicle-existence check, and has no idempotency key. Dashboard loads all vehicles and then performs one `findOne(...).sort({ recordedAt: -1 })` per vehicle — 2,001 sequential queries at the seeded 2,000 vehicles. Alerting repeats that per-vehicle pattern every five minutes and creates alerts with a separate read-then-insert. The hourly drift job rewrites the original `recordedAt` value rather than storing a derived timestamp.

**Setup defects found and fixed in this slice (Measured):** the container exited with `MODULE_NOT_FOUND` because TypeScript emits `dist/src/main.js` while `npm start` ran `dist/main.js`; there was no `.dockerignore`, so host `node_modules` could overwrite the Linux install; the committed lockfile was never copied into the image; `depends_on` was list-form, so the Mongo healthcheck was decorative. The app now builds with `npm ci`, starts from the emitted path, waits for healthy Mongo and Redis, and exposes `GET /health` backed by the Mongoose connection state.

**Seeded data (Measured):** 2,000 vehicles and 1,004,966 telemetry events, including ~0.5% exact duplicates, ~2% out-of-order device timestamps, ~1% records missing a field, and battery values that are strings in older history and numbers in newer history. The seed writes through the raw driver, so records exist that violate the schema's `required` constraints. Any new consumer must tolerate this history rather than assume clean data.

## 3. Target boundaries and data ownership (Designed)

The design rule is simple: **each collection has exactly one owning service.** No service imports another service's Mongoose schema or reads or writes another service's collections directly. MongoDB remains the source of truth; Redis is disposable infrastructure.

| Service | Responsibilities | Owns | Scales with |
| --- | --- | --- | --- |
| Identity & Fleet API | authentication, tenants, membership, users, vehicles, authorization claims | `users`, `tenants`, `memberships`, `vehicles` | dashboard/control-plane traffic |
| Telemetry API | device authentication, ingestion, raw events, latest-location and latest-connectivity projections, change publication | `telemetryevents`, latest-status projection | device write volume |
| Fleet Operations API | dashboard responses, Redis cache, alerts, offline sweep, operational projections | `alerts`, operations projections | dispatcher read traffic and alert evaluation |

```mermaid
flowchart LR
  subgraph Clients
    D[Dispatcher dashboard]
    DV[Vehicle devices]
  end

  subgraph IF[Identity & Fleet API]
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

  O -.->|internal HTTP: tenant-scoped fleet metadata| IF
  O -.->|internal HTTP: latest status batch| T
```

**Why three services.** The code already has three ownership clusters: control plane (auth + vehicles), high-write ingestion, and operations (dashboard + alerts). Dashboard and alerting consume the same connectivity data and change together; separating them would add replay and deployment work without improving this slice. Two services would also be viable—for example, Identity + Operations and Telemetry—but three better separate the distinct ownership and scaling profiles. We accept the additional deployment and event-handling cost to demonstrate those boundaries explicitly.

**Contracts.** Internal HTTP endpoints for tenant-scoped reads (fleet metadata, latest-status batch) and a replayable Redis stream for telemetry changes. Internal HTTP callers authenticate with service credentials checked by an internal guard; private network exposure is defense in depth, not the authentication mechanism. Every contract carries `tenantId`, but neither an external client nor an internal caller becomes authorized merely by supplying one. Events carry an event ID and an ordering version so consumers can be idempotent.

## 4. Business priorities

| Priority | Backlog item | Reasoning |
| --- | --- | --- |
| P0 — slice now | Multi-tenant data isolation | Named cause of a lost customer; blocking two procurements; a security prerequisite for every other enterprise feature. |
| P0 — next migration phase | Alert delivery reliability | Three incidents this quarter; direct reliability impact. Days 9–13 establish correct detection and add an outbox, durable publication, idempotent consumers, retries, DLQ, replay, reconciliation, and failure testing. Only focused detection fixes are optional in this slice. |
| P0/P1 — foundations now, validate in the migration | Horizontal scale to ~50,000 vehicles | Signed growth; the split, indexes, projections, and cache enable scaling, but capacity claims require the measurements planned for days 17–20. |
| P1 | Audit logging | Prerequisite for regulated industries, but not described as blocking the two current onboardings. |
| P2 | Custom dashboard widgets | Retention signal from a top-5 customer, but not a platform-wide blocker. |
| P2/P3 | Historical data export | One customer's finance team, no contractual requirement. |
| Defer | Push notifications | No recorded dissatisfaction with email. |
| Defer | Geofencing | Sales-demo interest without a blocking deal. |
| Defer | Predictive maintenance | No signed demand, and the source data is explicitly inconsistent (the paused branch documents why). |

## 5. Migration sequence (~20 days)

Each extraction follows **expand → backfill → shadow → switch → retire**, with rollback available until shadow comparison passes. Tenant isolation lands before service extraction, because every new service needs tenant keys and backfilling after a split would require coordinating multiple owners.

| Days | Work | Exit condition |
| --- | --- | --- |
| 1–3 | Regression and contract tests; profile dashboard against seeded volume; add tenant/ membership schemas and indexes; backfill tenant ownership; introduce tenant and role claims with a compatibility window | Every record has a validated tenant; old and new tokens both work during cutover |
| 4–6 | Deploy Telemetry dark; establish exclusive collection ownership; shadow ingestion and compare writes; move ingestion traffic; then reads | Shadow diff is clean; ingestion rollback tested |
| 7–8 | Add latest-status projection and ownership-aware indexes; introduce tenant-scoped Redis caching with generation invalidation; test races, outages, restart | Dashboard reads no longer use the N+1 path; cache is coherent across the split |
| 9–13 | Establish correct alert detection; add a transactional outbox, async publication with retries, idempotent consumers, delivery-attempt state, dead-letter/replay/reconciliation tooling, and alerting metrics. Evaluate Kafka against measured transport requirements rather than treating it as the guarantee | No alert loss in the defined crash, broker-outage, duplicate-delivery, and consumer-failure tests; replay verified |
| 14–16 | Append-only, tenant-scoped audit records for security-sensitive actions; retention and access policy | Required administrative actions are auditable |
| 17–20 | Synthetic ~50,000-vehicle workload; saturation and query measurement; failure-recovery and rollback drills; runbooks | Documented limits and verified rollback |

Rollback strategy per phase: keep the old path deployed behind a feature flag, dual-write only where the database shape changes, and use contract tests to prove the new service returns equivalent results before switching reads.

## 6. Caching and invalidation after decomposition (Implemented)

The dashboard is the frequently read, expensive path. Cache the tenant-scoped response, not raw telemetry.

```text
ops:{tenantId}:generation              -> integer
ops:{tenantId}:vehicle-statuses:{gen}  -> serialized dashboard response
```

Flow:

1. Telemetry commits the raw event and updates its latest-status projection.
2. Only after the commit, Telemetry publishes `latest.changed` with tenant, vehicle, event ID, version, `recordedAt`, and `receivedAt`.
3. Fleet Operations consumes the event idempotently and ignores versions older than the one it has applied.
4. After applying it, Operations increments that tenant's generation.
5. The next dashboard read resolves the current generation and uses keys under it.

Rules and failure behavior:

- **Invalidation is event-driven; TTL is a backstop** (45 seconds), not the mechanism.
- **Only the affected tenant's keys are invalidated.** There is no global cache key.
- **Redis unavailable:** read through to MongoDB and serve correctly, slower. Cache is never the only copy.
- **Publish failure window:** committing MongoDB and then publishing to Redis is not atomic. A crash between those operations can lose the change notification; TTL and reconciliation bound and repair the resulting staleness rather than claiming exactly-once publication.
- **Missed event:** the TTL bounds staleness. Operations tracks per-vehicle projection versions/high-watermarks and reconciles them with Telemetry; it does not compare an Operations-local cache generation directly with a Telemetry projection version.
- **Operations restart:** persist the last applied stream event ID and resume from it. If that position is unavailable or the stream has been trimmed, rebuild Operations state from Telemetry's latest-status API and advance the tenant generation. Plain Pub/Sub is rejected because it has no replay offset and would strand stale data after a restart.
- **Duplicate delivery:** event IDs make application idempotent; replay must be safe.

The stream is `telemetry:latest.changed` (capped near 100,000 entries). Operations stores the resume cursor at `ops:stream:last-id` and a per-vehicle high-watermark at `ops:{tenantId}:version:{vehicleId}`. Applied event IDs expire after 24 hours; the version check remains the ordering guard. Every 30 seconds Operations compares those watermarks with Telemetry and advances a tenant generation only when the projection is ahead. Telemetry publishes only after the raw event and the projection commit; a publish failure is logged and does not fail the device write.

## 7. The cross-service consistency problem (Implemented)

Once dashboard reads live in Operations and telemetry writes live in Telemetry, a read can interleave with a write:

1. Operations begins building a dashboard response from telemetry state at generation G.
2. Telemetry commits a newer reading and publishes a change.
3. Operations applies the change and increments the generation to G+1.
4. The slow request finishes and writes its now-stale payload.

Without protection, step 4 can repopulate stale data under the live generation. The fix is to bind every cache write to the generation observed at the **start** of the request (`G`), so the late writer lands on an unreachable key instead of the current one. A request that observes a different generation on completion discards its result.

Rejected alternatives: a distributed lock serializes all dashboard reads and adds a new failure mode; delete-on-write still lets the stale write land after the delete; TTL alone allows unbounded staleness.

This is proven by `src/services/operations/cache/cache-coherence.spec.ts`. The test pauses the Operations read after it has captured old data, applies a newer event, then releases the read and asserts the stale payload is not stored under the new generation and the next request sees the new data. The same suite covers duplicate delivery, out-of-order versions, immediate freshness, restart rebuild, missed-event reconciliation, a Redis outage, and two populated tenant caches. Related alert races—check-then-insert creation and telemetry arriving between the sweep's read and insert—are optional hardening after the mandatory slice is green. If included, they are addressed with an atomic transition plus a partial unique index on active alerts and covered by focused concurrency tests.

## 8. Tenant isolation design (Designed)

- Tenants are first-class. For this slice, each user is assigned to exactly one tenant (`tenantId` on the user); multiple memberships and active-tenant selection are deliberate follow-up work.
- The JWT carries `tenantId` and `role`. This avoids a database lookup per request, at the cost of role or tenant changes taking effect only when the token is refreshed. The 20-day plan moves to server-side membership resolution so authorization changes and revocation apply immediately. The client never supplies a tenant ID as proof of membership.
- Every query, update, cache key, alert resolution, and sweep carries a tenant predicate.
- Device credentials are bound to one tenant and vehicle. Only a SHA-256 hash is stored; the plaintext key is returned once at vehicle creation. Ingestion validates the key and the vehicle before writing, and derives the tenant from the vehicle record.
- Cross-tenant access returns `404`, not `403`, to avoid confirming that another tenant's resource exists.
- Indexes are ownership-aware, for example `{ tenantId, vehicleId, recordedAt: -1 }`, and do not rely on caller-supplied vehicle IDs being globally trustworthy.
- Administrative operations require an explicit role check: user provisioning, vehicle creation, and force recalibration are admin-only.

## 9. Alert reliability: detection implemented, delivery guarantee in the migration (Implemented / Designed)

Alert **detection** and alert **delivery** are separate reliability problems. Detection is implemented in Fleet Operations. Delivery to an external channel is still migration work. Adding Kafka would not have fixed the detection defects, and it is not part of this slice.

### Offline-alert detection (Implemented)

- Raw `recordedAt` remains immutable. Latest connectivity advances by `receivedAt`; an older device timestamp received now still proves current connectivity, while an older event must not replace a newer location.
- Fleet Operations keeps an `offlineepisodes` document per `(tenantId, vehicleId)` with the last applied projection version and `receivedAt`. `latest.changed` updates it after the cache generation advances. Reconciliation and a stream rebuild do the same.
- A partial unique index permits only one active alert per `(tenantId, vehicleId, type)` where `resolvedAt` is null. A duplicate-key error is treated as "the episode is already open": the sweep keeps the existing alert and does not fail the cron.
- New connectivity at a newer version resolves the active offline episode, including an alert that was inserted before an episode document existed. An older version does not resolve it and does not rewind `receivedAt`.
- Debounce applies to the continuous episode. A vehicle that recovers and then goes offline again can raise a new alert inside six hours. The previous blanket six-hour suppression is gone.
- The sweep reads the projection, then claims an alert only while the episode still has that version and `receivedAt` and no active alert. Connectivity that arrives during the sweep moves the episode first, so the claim matches nothing.

`src/alerting/alerting.service.spec.ts` covers concurrent sweeps, telemetry arriving during a sweep, recovery, a fresh episode after a recent resolution, duplicate observations, a delayed reading received now, and the duplicate-key path. The stream consumer notes connectivity on the first delivery and on a duplicate.

### Full delivery guarantee in the migration

The current code has no complete external delivery pipeline for this slice to harden. The later design is:

```text
correct detection
→ alert + outbox record in one transaction
→ relay with retries
→ durable transport
→ idempotent delivery worker
→ external provider
→ delivery state, DLQ, replay, reconciliation, and metrics
```

A MongoDB transactional outbox requires a replica-set deployment. The target is at-least-once delivery with idempotent effects, not an unsupported exactly-once claim across MongoDB, a broker, and an external provider. Redis Streams is the initial transport candidate; Kafka is evaluated only if measured throughput, retention, replication, or consumer-count requirements justify another stateful system. Neither transport alone removes the database-to-broker failure window.

## 10. Risks in the current codebase that complicate migration (Observed)

1. **Three direct consumers of telemetry.** Dashboard, alerting, and the drift job all read or write `telemetryevents` directly, and dashboard and alerting each define their own model for it. Extraction must replace all three; moving only ingestion leaves the coupling intact.
2. **`recordedAt` is mutable.** The hourly drift job rewrites the device timestamp, and both dashboard and alerting sort by it. Any ordering, projection, or invalidation based on `recordedAt` is unstable until raw events are immutable.
3. **Offline alerts used the wrong time dimension (addressed).** The sweep treated `recordedAt` as connectivity, so a reading recorded an hour ago but received now could immediately produce an offline alert. The split sweep now consumes `receivedAt` from Telemetry's latest-status read model. The drift job still rewrites raw `recordedAt`, which is separate migration work.
4. **Alert creation was check-then-insert (addressed).** Overlapping sweeps could both insert, and a reading could arrive between the sweep's read and its insert. The sweep now compare-and-sets the episode document, and a partial unique index rejects a second active alert.
5. **Recovery never closed an episode (addressed).** A newer `latest.changed` resolves the active offline alert. Manual force-recalibration still clears it as well.
6. **The six-hour debounce suppressed genuine new episodes (addressed).** Commit `3775723` ignored `resolvedAt` and blocked any later incident for six hours. Debounce now covers only the open episode, so a recovered vehicle can alert again immediately once it has been offline for 15 minutes.
7. **No tenant model at any layer (baseline).** JWT claims omitted tenant and role; vehicle, dashboard, and alert queries were unscoped; public registration granted fleet-wide read access. Tenant ownership, claims, scoping, and admin-only provisioning are implemented in this slice.
8. **Ingestion was public and remains non-idempotent.** Device authentication and tenant derivation are now enforced, so an arbitrary caller can no longer write telemetry for any vehicle. Retries still create duplicate documents: idempotency keys are migration work, and the seeded duplicates remain the fixture for those tests.
9. **Dashboard was a sequential N+1 (addressed).** The original endpoint issued one query per vehicle. It now makes two batch calls: the tenant fleet from Identity and the latest-status read model from Telemetry, and Fleet Operations caches that joined response under a tenant generation. Locally, 1,001 vehicles went from **3.285s** to **~0.033s** before caching. The response is still unpaginated.
10. **Historical data violates the current schema.** The seed writes missing locations through the raw driver, and battery values changed type over time. New projections must tolerate incomplete and mixed-type records.
11. **Setup defects masked the baseline.** Wrong entrypoint, missing `.dockerignore`, unused lockfile, and non-gating healthchecks meant a "working" Compose stack could not actually start the app. Fixed in this slice.

## 11. Assumptions and open questions

- **Assumed:** production MongoDB topology, version, and index state match the local Compose setup closely enough for migration estimates. Validation: inspect production indexes and query plans.
- **Assumed:** device firmware can be changed, or a gateway can attach credentials, without a long compatibility window. Validation: confirm with the hardware/integration owner.
- **Assumed:** vehicle IDs are globally unique today. If they are only unique per fleet, tenant-scoped identity needs composite keys.
- **Assumed:** Redis may be unavailable without data loss, and a short cache TTL is acceptable to the business.
- **Assumed:** the ~50,000-vehicle target implies a write rate the current single-node Mongo can absorb after indexing. Validation: synthetic load test in days 17–20.
- **Open:** the required branch naming convention, submission method, and production deployment target are still to be confirmed with C360.
- **Open:** whether "no dropped alerts" is a contractual guarantee or an operational target; this changes how far the outbox and replay work must go.

## 12. Implementation status after the 48-hour slice

Implemented and covered by tests or the isolation check:

- Three services with exclusive collection ownership: Identity & Fleet, Telemetry, and Fleet Operations, behind an nginx gateway.
- Service-to-service contracts over `/internal/*` with a separate `x-internal-token`, so public tokens cannot reach internal endpoints.
- Tenant ownership on users, vehicles, telemetry, alerts, and the latest-status projection, with ownership-aware indexes.
- `tenantId` and `role` in the JWT; tokens without tenant claims are rejected.
- Tenant predicates on vehicle, dashboard, alert, ingestion, and admin paths.
- Cross-tenant reads return `404`; cross-tenant alert reads return no data.
- Admin-only user provisioning, vehicle creation, and force recalibration.
- Device-key authentication for ingestion, resolved through Identity; the tenant is derived from the vehicle and the plaintext key is stored only as a hash.
- A latest-status read model with monotonic location and connectivity semantics, consumed by the dashboard and the offline sweep.
- A two-tenant seed, `npm run verify:isolation`, and a health-gated Compose stack.
- Dashboard latency measured at 3.285s (N+1) versus ~0.033s (batch read model) for 1,001 vehicles.
- Redis dashboard caching with generation-based invalidation. Telemetry publishes `latest.changed` after commit; Operations applies it idempotently and advances only that tenant's generation. The deterministic stale-write test, duplicate and out-of-order delivery, restart rebuild, reconciliation, and Redis-down fallback are covered in `cache-coherence.spec.ts`.
- Offline-alert episodes: one active alert per vehicle and type, recovery on newer connectivity, a new episode after resolution, and a sweep that cannot commit a stale snapshot. External delivery of those alerts is not implemented.

Designed but not implemented in this slice:

- Alert delivery guarantees (outbox, retries, dead letter, replay).
- Audit logging, transactional outbox, and the 50,000-vehicle load test.
