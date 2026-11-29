# Project Compass Take-Home Plan

## Objective

Deliver one focused, well-tested business-critical slice of Project Compass within 48 hours: end-to-end multi-tenant data isolation. Support it with clear service ownership, reliable dashboard caching, and reproducible consistency tests. Service decomposition, projections, indexes, and caching establish horizontal-scaling foundations. Alert delivery reliability and validated 50,000-vehicle capacity are planned in the 20-day migration, not claimed as completed in this slice.

## Current baseline

- Local dependencies install successfully with `npm ci`.
- The existing 5 unit tests pass.
- Type-check and build pass locally.
- Docker startup is fixed: the image installs from the lockfile, starts the emitted entrypoint, waits for healthy dependencies, and exposes a readiness endpoint.
- A Docker-only seed path works. The full measured seed contains 2,000 vehicles and 1,004,966 telemetry events.
- Work is on `feat/project-compass`; the local repository currently has no Git remote configured.
- The initial architecture document is drafted at `docs/ARCHITECTURE.MD`.
- Branch naming and the final video/document submission method still need confirmation.

## Scope

### Mandatory implementation

1. Split the monolith into three deployable services.
2. Implement multi-tenant data isolation end to end.
3. Add tenant-safe Redis dashboard caching with cross-service invalidation.
4. Fix and test a stale-cache concurrency race across the service boundary.
5. Provide a working multi-container Docker Compose setup.
6. Document the architecture, migration strategy, priorities, trade-offs, and known limitations.
7. Record an under-five-minute demo and submit a branch/PR.

### Additional hardening only after the mandatory slice is green

- Use connectivity time (`receivedAt`) rather than device recording time for offline detection.
- Enforce one active offline alert per tenant, vehicle, and alert type.
- Resolve the current offline alert when new telemetry arrives.
- Allow a genuinely new offline episode within six hours of a resolved episode.
- Prevent a stale offline sweep from creating an alert after newer connectivity arrives.

These optional fixes must not delay the required tenant-isolation, caching, concurrency, Compose, documentation, or demo work. They do not constitute an end-to-end alert-delivery guarantee.

### Deliberately out of scope

- Predictive maintenance.
- Geofencing.
- Custom dashboard widgets.
- Push notifications.
- Historical exports.
- A generalized event-sourcing platform.
- A complete production alert-delivery system or an exactly-once delivery claim.
- Adding Kafka to the 48-hour slice. Redis Streams is sufficient for the replayable cross-service event path; Kafka remains a future transport candidate if measured throughput, retention, durability, or consumer-count requirements justify it.
- Unrelated wholesale dependency upgrades.

## Proposed services and data ownership

| Service | Responsibilities | Data owned |
| --- | --- | --- |
| Identity & Fleet API | Authentication, tenants, memberships, users, vehicle management, authorization claims | Users, tenants, memberships, vehicles |
| Telemetry API | Device ingestion, immutable raw telemetry, latest-location and latest-connectivity projections, telemetry change publication | Raw telemetry and latest-status projections |
| Fleet Operations API | Dashboard endpoints, Redis caching, alerts, offline processing, operations projections | Alerts and Operations-owned projections |

Services communicate through explicit HTTP and event contracts. They must not import each other's Mongoose schemas or modify each other's collections.

MongoDB remains the source of truth. Redis is used for caching and coordination, not as the only copy of business data.

## Step-by-step execution plan

### Phase 1: Prepare and stabilize

#### 1. Create the working branch

- Confirm the required branch naming convention.
- Create a feature branch from `main`.
- Keep commits small and focused.

#### 2. Fix the existing Docker setup

- Correct the compiled application start path.
- Add `.dockerignore` so host dependencies, build output, Git metadata, and secrets are not copied into images.
- Use `npm ci` with the lockfile.
- Make application startup wait for healthy MongoDB and Redis containers.
- Add application health checks.
- Provide a small, Docker-friendly seed command.

**Exit condition:** the existing application starts reliably in Docker.

#### 3. Write the initial architecture document

Record:

- Service boundaries and data ownership.
- Business priorities.
- Redis caching and invalidation.
- The zero-downtime 20-day migration sequence.
- Existing codebase risks and behavioral regressions.
- Initial assumptions that implementation must validate.

### Phase 2: Implement tenant isolation

#### 4. Add tenant ownership

- Introduce tenants and tenant membership. For this slice, restrict each user to one tenant; multiple memberships and active-tenant selection are follow-up work.
- Add tenant ownership to vehicles, telemetry, latest-status records, and alerts.
- Resolve the user's current tenant and role from server-side membership data on each request. JWTs establish user identity, not tenant authorization.
- Derive ownership server-side; never trust a tenant ID supplied by a dashboard client.

#### 5. Secure every data-access path

- Scope vehicle, dashboard, telemetry, and alert operations by tenant.
- Protect internal service endpoints.
- Bind device credentials to a tenant and vehicle.
- Enforce role checks for administrative operations.
- Seed two tenants with users, devices, vehicles, and telemetry.

#### 6. Prove tenant isolation

Verify that Tenant A cannot:

- List or fetch Tenant B's vehicles.
- Read Tenant B's dashboard or alerts.
- Ingest telemetry for Tenant B.
- Resolve Tenant B's alerts.
- Access Tenant B's data through a warm cache.
- Invoke admin-only operations without permission.

**Exit condition:** one complete business-critical feature works before decomposition.

### Phase 3: Split the application

#### 7. Create the three services

- Move auth, tenant membership, and vehicle management into Identity & Fleet.
- Move ingestion and telemetry ownership into Telemetry.
- Move dashboard and alert operations into Fleet Operations.
- Replace direct cross-module database access with explicit service contracts.

#### 8. Fix the dashboard data path

- Replace sequential per-vehicle telemetry queries with a latest-status projection.
- Add ownership-aware indexes.
- Keep raw `recordedAt` values immutable.
- Use `receivedAt` for connectivity and offline detection.
- Tolerate incomplete and inconsistent historical telemetry records.

**Exit condition:** improve the underlying query before adding caching.

### Phase 4: Add Redis and fix consistency

#### 9. Add tenant-safe Redis caching

- Cache Fleet Operations dashboard responses.
- Include tenant ID and a generation number in every cache key.
- Publish telemetry changes only after the database update succeeds.
- Make event application idempotent.
- Invalidate only the affected tenant's cache.
- Use short TTLs as a backstop, not the primary invalidation mechanism.
- Fall back to MongoDB when Redis is unavailable.
- Define behavior for missed events and Operations service restarts.

Example keys:

```text
ops:{tenantId}:generation
ops:{tenantId}:vehicle-statuses:{generation}
```

The intended request flow is:

```text
Telemetry commits a new reading
→ Telemetry publishes a change
→ Fleet Operations applies the change idempotently
→ Fleet Operations advances the tenant cache generation
→ The next dashboard request reads fresh data
```

#### 10. Prove the cross-service concurrency fix

Create a deterministic stale-cache test:

1. Operations starts building a response using old telemetry.
2. Telemetry commits a newer reading.
3. Operations applies the change and advances the tenant generation.
4. The older dashboard request finishes.
5. Verify that the old request cannot make its stale response visible under the new generation.

Also test:

- Duplicate telemetry delivery.
- Out-of-order telemetry.
- Immediate dashboard freshness after ingestion without waiting for a TTL.
- Cache recovery after an Operations restart.
- Cache isolation when two tenants have populated caches.

### Phase 5: Harden and verify

#### 11. Apply focused alert fixes only if the mandatory slice is complete

- Use connectivity time rather than device recording time for offline detection.
- Add an active-alert uniqueness constraint and handle duplicate-key races cleanly.
- Resolve alerts on recovery.
- Debounce a continuous offline episode rather than suppressing later incidents.
- Use an atomic state transition so a stale sweep cannot alert after newer connectivity.
- If implemented, prove the behavior with tests for concurrent sweeps, telemetry arriving during a sweep, recovery, a new episode within six hours of resolution, and delayed/out-of-order telemetry.

**Status:** the detection fixes above are implemented. Fleet Operations stores an `offlineepisodes` watermark, claims an alert with a compare-and-set, and resolves it from `latest.changed`. Tests live in `src/alerting/alerting.service.spec.ts`. Push notifications, Kafka, and an end-to-end delivery guarantee are not implemented.

#### 12. Verify the complete Docker system

From a clean startup, verify:

```text
Build containers
→ Start MongoDB and Redis
→ Start all three APIs
→ Seed two tenants
→ Log in
→ Ingest telemetry
→ Read and populate the dashboard cache
→ Verify immediate invalidation
→ Verify tenant isolation
→ Verify alert behavior for any optional hardening implemented
```

Run unit tests, integration tests, concurrency tests, type-check, build, and a Compose smoke test.

### Phase 6: Document and submit

#### 13. Complete documentation

Update the README with:

- Architecture diagram.
- Service responsibilities and data ownership.
- Environment variables.
- Docker startup and seed commands.
- Test commands.
- Cache consistency and failure behavior.
- Deliberate simplifications and remaining risks.

Complete the architecture and reflection document with:

- The full architecture and prioritization plan.
- Completed work versus deliberate omissions.
- Existing behavior discovered during implementation.
- Decisions that changed because of those discoveries.
- Testing evidence against realistic data anomalies.
- Further validation required with more time.
- Most-confident and least-confident decisions.

#### 14. Record the demo

Keep the video under five minutes:

1. **0:00–0:40:** business problem and priorities.
2. **0:40–1:30:** service boundaries and data ownership.
3. **1:30–2:40:** two-tenant isolation and telemetry/dashboard demo.
4. **2:40–3:30:** cache invalidation and concurrency regression test.
5. **3:30–4:30:** trade-offs, limitations, and most/least-confident decisions.

#### 15. Final review and PR

- Re-read the complete diff and remove unrelated changes.
- Verify the system from a clean state.
- Push the feature branch.
- Open a PR describing the problem, implementation, trade-offs, and testing evidence.
- Submit the video and reflection document using the method confirmed by C360.

## Backlog prioritization

| Priority | Backlog item | Reason |
| --- | --- | --- |
| P0: implement now | Multi-tenant data isolation | Explicit enterprise security blocker and directly related to previous customer churn |
| P0: plan for the next migration phase | Alert delivery reliability | Repeated delayed or missed alert incidents affect platform reliability. Correct detection and build the outbox-based delivery pipeline in days 9–13; only optional focused fixes belong in this slice |
| P0/P1: foundations now, validate in the migration | Horizontal scale to approximately 50,000 vehicles | Required for projected growth from signed contracts. The split, projections, indexes, and cache enable scaling; capacity claims require the measurements planned for days 17–20 |
| P1 | Audit logging | Prerequisite for regulated industries, but not identified as blocking the current two onboardings |
| P2 | Custom dashboard widgets | Relevant to customer retention but not a platform-wide blocker |
| P2/P3 | Historical data export | Limited reporting request without a contractual requirement |
| Defer | Push notifications | No recorded customer dissatisfaction with email |
| Defer | Geofencing | Sales-demo interest without an identified blocking deal |
| Defer | Predictive maintenance | No signed customer demand and existing source data is inconsistent |

## Proposed 20-day zero-downtime migration

Use an **expand → backfill → shadow → switch → retire** approach for each extraction. Keep rollback available until the new path has been validated.

### Days 1–3: Baseline and tenant foundations

- Add regression and API contract tests.
- Profile dashboard queries against realistic seed volume.
- Add tenant schemas and indexes.
- Backfill and validate tenant ownership.
- Introduce tenant-aware authentication with controlled compatibility and cutover.

### Days 4–6: Extract Telemetry

- Deploy Telemetry without immediately changing production traffic.
- Establish exclusive data ownership.
- Shadow ingestion and compare results.
- Move ingestion and then reads after validation.
- Retire the old path only after a rollback window.

### Days 7–8: Dashboard projections and Redis

- Add latest-reading projections and indexes.
- Introduce tenant-scoped Redis caching and generation-based invalidation.
- Test cache races, missed events, Redis outages, and recovery.

### Days 9–13: Reliable Alert Delivery

- Establish correct offline-alert semantics and regression coverage before adding delivery guarantees.
- Add a transactional outbox; a MongoDB replica-set deployment is a prerequisite for multi-document transactions.
- Publish asynchronously with retries and make consumers idempotent.
- Add delivery-attempt state, dead-letter handling, replay tooling, reconciliation, and operational metrics.
- Start with the simplest durable transport that meets requirements. Evaluate Kafka only against measured throughput, retention, durability, and consumer-count needs; it is not a reliability guarantee by itself.
- Verify defined crash, broker-outage, duplicate-delivery, and consumer-failure scenarios before claiming no lost alerts in those scenarios.

### Days 14–16: Audit logging

- Add append-only, tenant-scoped audit records for security-sensitive and administrative actions.
- Define retention and access controls.

### Days 17–20: Scale validation and cutover hardening

- Test a synthetic workload representing approximately 50,000 vehicles.
- Measure resource saturation and query behavior.
- Verify failure recovery and rollback procedures.
- Document remaining limits and operational runbooks.

## Deliverable traceability

| Assessment requirement | Plan coverage | Evidence |
| --- | --- | --- |
| Deliverable 1: service boundaries and data ownership | Steps 3, 7, and 13 | Architecture diagram and ownership table |
| Deliverable 1: zero-downtime 20-day migration | Step 3 and the migration section above | Phased expand/backfill/shadow/switch/retire plan |
| Deliverable 1: business priorities | Step 3 and the prioritization table above | Business-linked rationale for every priority |
| Deliverable 1: caching and invalidation after decomposition | Steps 3 and 9 | Key design, event flow, failure behavior, and invalidation tests |
| Deliverable 1: actual codebase risks | Audit findings and final reflection | File-specific findings and behavioral regression tests |
| Deliverable 2: split into 2–3 services | Step 7 | Three independently deployable NestJS services |
| Deliverable 2: working business-critical slice | Steps 4–6 | End-to-end tenant isolation and two-tenant tests |
| Deliverable 2: Redis cache coherent across services | Step 9 | Ingest A, cache, ingest B, then immediately observe B |
| Deliverable 2: cross-service concurrency/consistency fix | Step 10 | Deterministic stale-cache interleaving test |
| Deliverable 2: multi-container Compose | Steps 2 and 12 | Five cooperating containers with health checks and seed workflow |
| Deliverable 2: README | Step 13 | Boundaries, configuration, startup, seed, test, and limitation documentation |
| Deliverable 3: under-five-minute video | Step 14 | Recorded architecture, service, tenant, cache, and concurrency demo |
| Deliverable 3: summary and reflection document | Step 13 | Full plan, completed/omitted work, discoveries, and future validation |
| Submission: branch and PR | Steps 1 and 15 | Focused commits, clean verification, pushed branch, and PR |

## Definition of done

- [ ] All three services start through Docker Compose with MongoDB and Redis.
- [ ] A small deterministic two-tenant seed is available.
- [ ] Cross-tenant vehicle, dashboard, alert, ingestion, and cache access tests pass.
- [ ] Dashboard reads no longer use the original sequential N+1 query path.
- [ ] A cached dashboard reflects newer telemetry immediately after invalidation.
- [ ] The stale-cache concurrency regression test passes.
- [x] Any optional offline-alert hardening is separately identified and covered by its own tests.
- [ ] Unit, integration, type-check, build, and Compose smoke checks pass.
- [ ] README and architecture/reflection documents are complete.
- [ ] Demo video is under five minutes.
- [ ] Final diff has been reviewed and unrelated changes removed.
- [ ] Branch is pushed and PR is opened.
- [ ] Video and document are submitted using the confirmed method.

## Guiding rule

Do not start optional features until tenant isolation, service communication, Redis coherence, Docker startup, and their tests are all working. Keep alert delivery reliability and 50,000-vehicle scale validation in the 20-day plan; do not add Kafka or claim those outcomes from the decomposition alone.
