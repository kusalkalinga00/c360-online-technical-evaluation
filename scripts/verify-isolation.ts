import 'reflect-metadata';

/**
 * Black-box tenant isolation check against a running API and the seeded
 * two-tenant dataset.
 *
 * Usage:
 *   docker compose up -d --build
 *   docker compose --profile seed run --rm --build seed
 *   npm run verify:isolation
 *
 * Exits non-zero if any check fails, so it can be used as a release gate.
 */

const API = process.env.API_URL || 'http://localhost:3000';
const PASSWORD = process.env.VANTRA_DEMO_PASSWORD || 'demo-password-123';

let failures = 0;

function check(condition: boolean, message: string): void {
  if (condition) {
    console.log(`PASS  ${message}`);
  } else {
    failures += 1;
    console.error(`FAIL  ${message}`);
  }
}

async function login(email: string): Promise<string> {
  const response = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const body = (await response.json()) as { accessToken?: string };
  if (!response.ok || !body.accessToken) {
    throw new Error(`Login failed for ${email}: ${response.status} ${JSON.stringify(body)}`);
  }
  return body.accessToken;
}

async function call(
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed };
}

function telemetryFor(vehicleId: string) {
  return {
    vehicleId,
    lat: 6.93,
    lng: 79.86,
    recordedAt: new Date().toISOString(),
  };
}

async function main(): Promise<void> {
  const tokenA = await login('admin@northbound.internal');
  const tokenB = await login('admin@coastal.internal');
  const tokenDispatcher = await login('dispatcher@northbound.internal');

  const listA = await call(tokenA, 'GET', '/vehicles');
  const listB = await call(tokenB, 'GET', '/vehicles');

  check(listA.status === 200 && Array.isArray(listA.body) && listA.body.length > 0,
    'Tenant A can list its own fleet');
  check(listB.status === 200 && Array.isArray(listB.body) && listB.body.length > 0,
    'Tenant B can list its own fleet');

  const tenantAId = listA.body[0]?.tenantId;
  const tenantBId = listB.body[0]?.tenantId;

  check(Boolean(tenantAId) && Boolean(tenantBId) && tenantAId !== tenantBId,
    'The two tenants have distinct tenant identifiers');
  check(listA.body.every((v: any) => v.tenantId === tenantAId),
    'Tenant A fleet contains only Tenant A vehicles');
  check(listB.body.every((v: any) => v.tenantId === tenantBId),
    'Tenant B fleet contains only Tenant B vehicles');

  const vehicleA: string = listA.body[0].vehicleId;
  const vehicleB: string = listB.body[0].vehicleId;

  check(!listA.body.some((v: any) => v.vehicleId === vehicleB),
    'Tenant A cannot see Tenant B\'s vehicle in its list');

  const crossVehicle = await call(tokenA, 'GET', `/vehicles/${vehicleB}`);
  check(crossVehicle.status === 404, 'Reading another tenant\'s vehicle returns 404');

  const overviewA = await call(tokenA, 'GET', '/dashboard/fleet-overview');
  check(overviewA.status === 200 && overviewA.body.every((v: any) => v.tenantId === tenantAId),
    'Dashboard fleet overview is scoped to Tenant A');
  check(overviewA.status === 200 && !overviewA.body.some((v: any) => v.vehicleId === vehicleB),
    'Dashboard overview does not include Tenant B\'s vehicle');

  const crossAlerts = await call(tokenA, 'GET', `/alerts/${vehicleB}`);
  check(crossAlerts.status === 200 && Array.isArray(crossAlerts.body) && crossAlerts.body.length === 0,
    'Tenant A receives no alerts for Tenant B\'s vehicle');

  const crossRecalibrate = await call(tokenA, 'POST', `/admin/vehicles/${vehicleB}/force-recalibrate`);
  check(crossRecalibrate.status === 404,
    'An admin cannot force-recalibrate another tenant\'s vehicle');

  const anonymousRegister = await call(null, 'POST', '/auth/register', {
    email: `anonymous-${Date.now()}@vantra.internal`,
    password: 'password123',
  });
  check(anonymousRegister.status === 401, 'Anonymous registration is rejected');

  const dispatcherRegister = await call(tokenDispatcher, 'POST', '/auth/register', {
    email: `dispatcher-created-${Date.now()}@vantra.internal`,
    password: 'password123',
  });
  check(dispatcherRegister.status === 403,
    'A dispatcher cannot provision users');

  const adminRegister = await call(tokenA, 'POST', '/auth/register', {
    email: `isolation-check-${Date.now()}@vantra.internal`,
    password: 'password123',
    role: 'dispatcher',
  });
  check(adminRegister.status === 201 && adminRegister.body.tenantId === tenantAId,
    'An admin provisions users into their own tenant');

  const dispatcherCreate = await call(tokenDispatcher, 'POST', '/vehicles', {
    vehicleId: `VH-CHECK-${Date.now()}`,
    fleetName: 'Dispatcher attempt',
  });
  check(dispatcherCreate.status === 403, 'A dispatcher cannot create a vehicle');

  const createdVehicleId = `VH-CHECK-${Date.now()}`;
  const adminCreate = await call(tokenA, 'POST', '/vehicles', {
    vehicleId: createdVehicleId,
    fleetName: 'Northbound Logistics',
  });
  check(
    adminCreate.status === 201 &&
      adminCreate.body.tenantId === tenantAId &&
      typeof adminCreate.body.deviceKey === 'string',
    'An admin creates a vehicle in their tenant and receives a device key once',
  );

  if (typeof adminCreate.body.deviceKey === 'string') {
    const createdIngest = await fetch(`${API}/ingestion/telemetry`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-key': adminCreate.body.deviceKey,
      },
      body: JSON.stringify(telemetryFor(createdVehicleId)),
    });
    check(createdIngest.status === 201, 'The newly issued device key can ingest telemetry');
  }

  const missingKey = await call(null, 'POST', '/ingestion/telemetry', telemetryFor(vehicleB));
  check(missingKey.status === 401, 'Telemetry ingestion without a device key is rejected');

  const crossIngestResponse = await fetch(`${API}/ingestion/telemetry`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-device-key': `dev-${vehicleA}`,
    },
    body: JSON.stringify(telemetryFor(vehicleB)),
  });
  check(crossIngestResponse.status === 403,
    'A device key cannot write telemetry for another vehicle');

  const ownIngestResponse = await fetch(`${API}/ingestion/telemetry`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-device-key': `dev-${vehicleB}`,
    },
    body: JSON.stringify(telemetryFor(vehicleB)),
  });
  const ownIngestBody = (await ownIngestResponse.json()) as any;
  check(ownIngestResponse.status === 201 && ownIngestBody.tenantId === tenantBId,
    'A device writes telemetry into its own tenant');

  if (failures > 0) {
    console.error(`\n${failures} isolation check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll tenant isolation checks passed.');
}

main().catch((error) => {
  console.error('Isolation check failed:', error);
  process.exit(1);
});
