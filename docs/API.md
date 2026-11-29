# Vantra API

Public traffic goes through the gateway at `http://localhost:3000`. The examples below assume the Compose stack is up and the seed has been applied.

```bash
docker compose up --build -d
docker compose --profile seed run --rm --build seed
```

Seeded passwords are `demo-password-123`. Device keys for the seed are `dev-<vehicleId>` (`dev-VH-00001` is Northbound, `dev-VH-01001` is Coastal).

| Login | Tenant | Role |
| --- | --- | --- |
| `demo@vantra.internal` | Northbound Logistics | admin |
| `dispatcher@vantra.internal` | Northbound Logistics | dispatcher |
| `demo-b@vantra.internal` | Coastal Freight | admin |

Save a token once and reuse it. Login allows 5 attempts per email per minute; a 6th returns `429`.

```bash
TOKEN=$(curl -sS -X POST http://localhost:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"demo@vantra.internal","password":"demo-password-123"}' \
  | python3 -c 'import sys,json; print(json.load(sys.stdin)["accessToken"])')
```

The token lasts 12 hours and carries `tenantId` and `role`. Send it as `Authorization: Bearer $TOKEN`. A missing or expired token is `401`. A dispatcher calling an admin route is `403`.

Cross-tenant vehicle and recalibration calls return `404`, so a caller cannot tell whether another fleet's id exists. Cross-tenant alert reads return `200` and an empty array.

## Health

No auth.

```bash
curl -sS http://localhost:3000/gateway-health
# ok

curl -sS http://localhost:3000/health
# {"status":"ok","mongo":"up"}
```

`/health` is served by Identity & Fleet. Direct checks: `http://localhost:3001/health`, `:3002/health`, `:3003/health`. Mongo down returns `503` with `"status":"degraded"`.

## Auth

### `POST /auth/login`

```bash
curl -sS -X POST http://localhost:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"demo@vantra.internal","password":"demo-password-123"}'
```

`201`

```json
{ "accessToken": "<jwt>" }
```

Wrong email or password is `401` `{"message":"Invalid credentials"}`. More than 5 attempts in a minute for the same email is `429`.

### `POST /auth/register`

Admin only. The new user joins the caller's tenant. A `tenantId` in the body is ignored.

```bash
curl -sS -X POST http://localhost:3000/auth/register \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"email":"ops@vantra.internal","password":"password123","role":"dispatcher"}'
```

`201`

```json
{
  "id": "<objectId>",
  "email": "ops@vantra.internal",
  "tenantId": "<objectId>",
  "role": "dispatcher"
}
```

`role` is optional and defaults to `dispatcher`. Allowed values are `admin` and `dispatcher`. Password must be at least 8 characters. No token is `401`. A dispatcher token is `403`.

## Vehicles

All require a bearer token. Results are limited to the token's tenant. `deviceKeyHash` is never returned on these reads.

### `GET /vehicles`

```bash
curl -sS http://localhost:3000/vehicles -H "Authorization: Bearer $TOKEN"
```

`200` JSON array. Each item has `_id`, `tenantId`, `vehicleId`, `fleetName`, `status` (`active` by default), `createdAt`, and `updatedAt`.

### `GET /vehicles/:vehicleId`

```bash
curl -sS http://localhost:3000/vehicles/VH-00001 -H "Authorization: Bearer $TOKEN"
```

`200` one vehicle. Unknown id, or a vehicle in another tenant, is `404` `{"message":"Vehicle not found"}`.

```bash
# Coastal vehicle, Northbound token → 404
curl -sS -o /dev/null -w '%{http_code}\n' \
  http://localhost:3000/vehicles/VH-01001 -H "Authorization: Bearer $TOKEN"
```

### `POST /vehicles`

Admin only. The plaintext device key is in this response and is not stored.

```bash
curl -sS -X POST http://localhost:3000/vehicles \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"vehicleId":"VH-TEST-1","fleetName":"Northbound Logistics"}'
```

`201`

```json
{
  "id": "<objectId>",
  "tenantId": "<objectId>",
  "vehicleId": "VH-TEST-1",
  "fleetName": "Northbound Logistics",
  "status": "active",
  "deviceKey": "<shown once>"
}
```

A dispatcher token is `403`.

## Telemetry

No bearer token. The device proves itself with `x-device-key`. The tenant is taken from the vehicle that owns the key, not from the body.

`recordedAt` must be an ISO-8601 timestamp and cannot be more than about a minute in the future. `lat` is -90..90, `lng` is -180..180.

### `POST /ingestion/telemetry`

```bash
curl -sS -X POST http://localhost:3000/ingestion/telemetry \
  -H 'Content-Type: application/json' \
  -H 'x-device-key: dev-VH-00001' \
  -d '{"vehicleId":"VH-00001","lat":6.95,"lng":79.86,"recordedAt":"2026-11-29T08:00:00.000Z"}'
```

`201` the stored event: `_id`, `tenantId`, `vehicleId`, `recordedAt`, `receivedAt`, `location`. Nest returns `201` for every `POST`, including login, register, vehicle create, and force-recalibrate.

| Case | Status |
| --- | --- |
| Missing or unknown `x-device-key` | `401` |
| Key belongs to a different `vehicleId` | `403` |
| Coordinates out of range, or `recordedAt` too far ahead | `400` |

After a successful write the dashboard cache for that tenant is invalidated within a moment, and an open offline episode for that vehicle is resolved when this reading's `receivedAt` is within the last 15 minutes.

## Dashboard

Bearer token. Both routes are scoped to the token's tenant.

### `GET /dashboard/fleet-overview`

```bash
curl -sS http://localhost:3000/dashboard/fleet-overview -H "Authorization: Bearer $TOKEN"
```

`200` the caller's vehicles (`tenantId`, `vehicleId`, `fleetName`, `status`). Not cached.

### `GET /dashboard/vehicle-statuses`

```bash
curl -sS http://localhost:3000/dashboard/vehicle-statuses -H "Authorization: Bearer $TOKEN"
```

`200` one entry per vehicle:

```json
{
  "vehicle": { "tenantId": "<id>", "vehicleId": "VH-00001", "fleetName": "Northbound Logistics", "status": "active" },
  "latest": {
    "tenantId": "<id>",
    "vehicleId": "VH-00001",
    "recordedAt": "2026-11-29T08:00:00.000Z",
    "receivedAt": "2026-11-29T08:00:01.000Z",
    "location": { "lat": 6.95, "lng": 79.86 },
    "version": 2
  }
}
```

`latest` is `null` until the first reading. The response is cached per tenant. A new ingest shows up on the next call without waiting for the 45-second TTL. If Redis is down the same JSON is built from Identity and Telemetry and the status is still `200`.

## Alerts

Offline alerts are not created by a request. Every five minutes Fleet Operations marks a vehicle offline when its latest `receivedAt` is older than 15 minutes. A newer reading resolves that alert. One vehicle has at most one unresolved `vehicle-offline` alert.

### `GET /alerts/:vehicleId`

```bash
curl -sS http://localhost:3000/alerts/VH-00001 -H "Authorization: Bearer $TOKEN"
```

`200` an array of unresolved alerts. Each has `_id`, `tenantId`, `vehicleId`, `type` (`vehicle-offline`), `message`, `resolvedAt` (`null`), `evaluatedVersion`, `evaluatedReceivedAt`, `createdAt`. Another tenant's vehicle returns `[]`.

### `POST /admin/vehicles/:vehicleId/force-recalibrate`

Admin only. Resolves every active alert for that vehicle in the caller's tenant.

```bash
curl -sS -X POST http://localhost:3000/admin/vehicles/VH-00001/force-recalibrate \
  -H "Authorization: Bearer $TOKEN"
```

`201`

```json
{ "vehicleId": "VH-00001", "recalibrated": true, "clearedAlerts": 1 }
```

Unknown vehicle, or another tenant's vehicle, is `404`. A dispatcher token is `403`. If the vehicle is still silent, the next sweep can open a new episode.

## Internal routes

These are not on port 3000. The gateway does not proxy `/internal`. Callers send `x-internal-token: local-internal-token` (the Compose value). A missing token is `401`.

```bash
# Telemetry: tenant ids that have a latest-status document
curl -sS http://localhost:3002/internal/tenants -H 'x-internal-token: local-internal-token'

# Telemetry: one tenant's latest-status read model
curl -sS http://localhost:3002/internal/tenants/<tenantId>/latest-statuses \
  -H 'x-internal-token: local-internal-token'

# Identity: fleet for a tenant
curl -sS http://localhost:3001/internal/tenants/<tenantId>/vehicles \
  -H 'x-internal-token: local-internal-token'

# Identity: resolve a device-key hash (SHA-256 hex), not the plaintext key
curl -sS http://localhost:3001/internal/device-keys/<sha256-hex> \
  -H 'x-internal-token: local-internal-token'
```

Identity's vehicle routes `404` when the vehicle is not in that tenant.
