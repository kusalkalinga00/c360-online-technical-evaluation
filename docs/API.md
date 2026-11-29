# Vantra API

Base URL: `http://localhost:3000`

Password for every seeded login: `demo-password-123`

Send `Authorization: Bearer <token>` on every request except health, login, and telemetry. Telemetry uses `x-device-key` instead.

| Login | Tenant | Role |
| --- | --- | --- |
| `admin@northbound.internal` | Northbound | admin |
| `dispatcher@northbound.internal` | Northbound | dispatcher |
| `admin@coastal.internal` | Coastal | admin |

Device keys: `dev-VH-00001` (Northbound), `dev-VH-01001` (Coastal).

## Demo order

### 1. `POST /auth/login`

Body:

```json
{ "email": "admin@northbound.internal", "password": "demo-password-123" }
```

Returns `accessToken`. Repeat with the Coastal and dispatcher emails. Save each token.

### 2. `GET /vehicles/VH-00001`

Northbound token. One vehicle. Access is decided by `tenantId` on the row, which matches the token. `fleetName` is only the display name of that tenant.

### 3. `GET /vehicles/VH-01001`

Northbound token. `404`. Coastal's vehicle is hidden.

### 4. `GET /vehicles/VH-01001`

Coastal token. `200`. Same id, Coastal's own fleet.

### 5. `POST /vehicles`

Dispatcher token. Body:

```json
{ "vehicleId": "VH-NOPE", "fleetName": "Northbound Logistics" }
```

`403`. The caller must have the `admin` role on their own tenant. `dispatcher@northbound.internal` is in the Northbound fleet and is still rejected. There is no platform-wide admin.

### 6. `GET /dashboard/vehicle-statuses`

Northbound token. Send twice. The second response is the cached one and should be faster.

### 7. `POST /ingestion/telemetry`

No bearer token. Header: `x-device-key: dev-VH-00001`

Body:

```json
{
  "vehicleId": "VH-00001",
  "lat": 8.88,
  "lng": 80.01,
  "recordedAt": "<now, ISO-8601>"
}
```

`201`. The tenant comes from the device key.

### 8. `GET /dashboard/vehicle-statuses`

Northbound token again. `VH-00001` location is `8.88, 80.01` without waiting for the cache to expire.

## Other routes

### `GET /gateway-health`

No auth. Returns `ok`.

### `GET /health`

No auth. Returns `{ "status": "ok", "mongo": "up" }`.

### `POST /auth/register`

Admin token. Body:

```json
{ "email": "ops@northbound.internal", "password": "password123", "role": "dispatcher" }
```

Creates the user in the caller's tenant. `role` is optional.

### `GET /vehicles`

Bearer token. That tenant's vehicles only.

### `GET /dashboard/fleet-overview`

Bearer token. Vehicle list without telemetry. Not cached.

### `GET /alerts/:vehicleId`

Bearer token. Unresolved offline alerts for that vehicle. Empty until a vehicle has been silent for 15 minutes. Another tenant's vehicle returns `[]`.

### `POST /admin/vehicles/:vehicleId/force-recalibrate`

Admin token. No body. Clears that vehicle's active alerts. Another tenant's vehicle is `404`.
