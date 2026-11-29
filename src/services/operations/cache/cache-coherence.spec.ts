import { DashboardReadGate, DashboardService } from '../../../dashboard/dashboard.service';
import { InMemoryRedis } from '../../../shared/redis/in-memory-redis';
import {
  CACHE_TTL_SECONDS,
  LATEST_CHANGED_STREAM,
  LatestChangedEvent,
  STREAM_CURSOR_KEY,
  generationKey,
  vehicleVersionKey,
} from '../../../shared/redis/redis.commands';
import { FleetStatusCache } from './fleet-status-cache';
import { LatestChangedConsumer } from './latest-changed.consumer';

function latest(lat: number, version = 1) {
  return {
    tenantId: 'tenant-a',
    vehicleId: 'VH-00001',
    recordedAt: '2026-01-01T00:00:00.000Z',
    receivedAt: '2026-01-01T00:00:01.000Z',
    location: { lat, lng: 79.8 },
    version,
  };
}

function event(overrides: Partial<LatestChangedEvent> & Pick<LatestChangedEvent, 'eventId' | 'version'>): LatestChangedEvent {
  return {
    tenantId: 'tenant-a',
    vehicleId: 'VH-00001',
    recordedAt: '2026-01-01T00:00:00.000Z',
    receivedAt: '2026-01-01T00:00:01.000Z',
    ...overrides,
  };
}

function setup(gate?: DashboardReadGate) {
  const redis = new InMemoryRedis();
  const cache = new FleetStatusCache(redis);
  const identity = {
    getVehicles: jest.fn().mockResolvedValue([{ vehicleId: 'VH-00001', tenantId: 'tenant-a' }]),
  };
  const telemetry = {
    getTenantIds: jest.fn().mockResolvedValue(['tenant-a']),
    getLatestStatuses: jest.fn().mockResolvedValue([latest(6.9)]),
  };
  const consumer = new LatestChangedConsumer(redis, redis, telemetry as any, cache);
  const dashboard = new DashboardService(identity as any, telemetry as any, cache, gate);
  return { redis, cache, identity, telemetry, consumer, dashboard };
}

describe('dashboard cache coherence', () => {
  it('serves the next read from the generation written by the first miss', async () => {
    const { telemetry, dashboard } = setup();

    const first = await dashboard.getVehicleStatuses('tenant-a');
    telemetry.getLatestStatuses.mockClear();
    const second = await dashboard.getVehicleStatuses('tenant-a');

    expect(second).toEqual(first);
    expect(telemetry.getLatestStatuses).not.toHaveBeenCalled();
  });

  it('drops a cached entry when its TTL elapses', async () => {
    const { redis, cache, dashboard, telemetry } = setup();

    await dashboard.getVehicleStatuses('tenant-a');
    redis.advance((CACHE_TTL_SECONDS - 1) * 1000);
    expect(await cache.read('tenant-a', '0')).not.toBeNull();

    redis.advance(2_000);
    telemetry.getLatestStatuses.mockClear();
    await dashboard.getVehicleStatuses('tenant-a');
    expect(telemetry.getLatestStatuses).toHaveBeenCalledTimes(1);
  });

  it('shows a newer reading on the next request without waiting for the TTL', async () => {
    const { telemetry, consumer, dashboard } = setup();
    await dashboard.getVehicleStatuses('tenant-a');

    telemetry.getLatestStatuses.mockResolvedValue([latest(7.2, 2)]);
    expect(await consumer.apply(event({ eventId: 'e1', version: 2 }))).toBe('applied');

    const fresh = await dashboard.getVehicleStatuses('tenant-a');
    expect(fresh[0].latest?.location).toEqual({ lat: 7.2, lng: 79.8 });
    expect(telemetry.getLatestStatuses).toHaveBeenCalledTimes(2);
  });

  it('does not let a slow read repopulate the cache under a newer generation', async () => {
    let release: () => void = () => undefined;
    let markEntered: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { telemetry, consumer, cache, dashboard } = setup({
      afterLoad: async () => {
        markEntered();
        await gate;
      },
    });
    telemetry.getLatestStatuses.mockResolvedValue([latest(6.9, 1)]);

    const pending = dashboard.getVehicleStatuses('tenant-a');
    await entered;

    telemetry.getLatestStatuses.mockResolvedValue([latest(7.2, 2)]);
    expect(await consumer.apply(event({ eventId: 'e-new', version: 2 }))).toBe('applied');
    release();

    const inFlight = await pending;
    expect(inFlight[0].latest?.location).toEqual({ lat: 6.9, lng: 79.8 });
    expect(await cache.currentGeneration('tenant-a')).toBe('1');
    expect(await cache.read('tenant-a', '0')).toBeNull();
    expect(await cache.read('tenant-a', '1')).toBeNull();

    const next = await dashboard.getVehicleStatuses('tenant-a');
    expect(next[0].latest?.location).toEqual({ lat: 7.2, lng: 79.8 });
    expect(await cache.read('tenant-a', '1')).toEqual(next);
  });

  it('applies an event id once and ignores an older version that arrives later', async () => {
    const { consumer, cache } = setup();
    const first = event({ eventId: 'e1', version: 1 });

    expect(await consumer.apply(first)).toBe('applied');
    expect(await consumer.apply(first)).toBe('duplicate');
    expect(await consumer.apply(event({ eventId: 'e3', version: 3 }))).toBe('applied');
    expect(await consumer.apply(event({ eventId: 'e2', version: 2 }))).toBe('stale');
    expect(await cache.currentGeneration('tenant-a')).toBe('2');
  });

  it('invalidates only the tenant named on the event', async () => {
    const { identity, telemetry, consumer, dashboard } = setup();
    identity.getVehicles.mockImplementation(async (tenantId: string) => [
      { vehicleId: tenantId === 'tenant-a' ? 'VH-A' : 'VH-B', tenantId },
    ]);
    telemetry.getLatestStatuses.mockImplementation(async (tenantId: string) => [
      { ...latest(tenantId === 'tenant-a' ? 1 : 2), tenantId, vehicleId: tenantId === 'tenant-a' ? 'VH-A' : 'VH-B' },
    ]);

    await dashboard.getVehicleStatuses('tenant-a');
    await dashboard.getVehicleStatuses('tenant-b');
    await consumer.apply(event({ eventId: 'e1', version: 1, tenantId: 'tenant-a', vehicleId: 'VH-A' }));

    telemetry.getLatestStatuses.mockClear();
    await dashboard.getVehicleStatuses('tenant-b');
    expect(telemetry.getLatestStatuses).not.toHaveBeenCalled();

    await dashboard.getVehicleStatuses('tenant-a');
    expect(telemetry.getLatestStatuses).toHaveBeenCalledWith('tenant-a');
  });

  it('reads through to Telemetry when Redis is unavailable', async () => {
    const { redis, telemetry, dashboard } = setup();
    jest.spyOn(redis, 'get').mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await dashboard.getVehicleStatuses('tenant-a');

    expect(result[0].latest?.location).toEqual({ lat: 6.9, lng: 79.8 });
    expect(telemetry.getLatestStatuses).toHaveBeenCalledWith('tenant-a');
  });

  it('still returns the loaded dashboard when the cache write fails', async () => {
    const { redis, dashboard } = setup();
    jest.spyOn(redis, 'writeIfGeneration').mockRejectedValue(new Error('ECONNREFUSED'));

    const result = await dashboard.getVehicleStatuses('tenant-a');

    expect(result[0].vehicle.vehicleId).toBe('VH-00001');
  });

  it('consumes a stream entry once and skips a malformed one', async () => {
    const { redis, consumer, cache, telemetry, dashboard } = setup();
    await dashboard.getVehicleStatuses('tenant-a');
    await redis.xadd(LATEST_CHANGED_STREAM, {
      eventId: 'e1',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      version: '2',
      recordedAt: '2026-01-01T00:00:00.000Z',
      receivedAt: '2026-01-01T00:00:01.000Z',
    });
    await redis.xadd(LATEST_CHANGED_STREAM, {
      eventId: 'bad',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      version: 'nope',
      recordedAt: '',
      receivedAt: '',
    });

    expect(await consumer.consumeAvailable(0)).toBe(2);
    expect(await consumer.consumeAvailable(0)).toBe(0);
    expect(await cache.currentGeneration('tenant-a')).toBe('1');

    telemetry.getLatestStatuses.mockResolvedValue([latest(7.5, 2)]);
    const fresh = await dashboard.getVehicleStatuses('tenant-a');
    expect(fresh[0].latest?.location).toEqual({ lat: 7.5, lng: 79.8 });
  });

  it('rebuilds watermarks from Telemetry when the stream cursor is missing', async () => {
    const { redis, telemetry, consumer, cache } = setup();
    await redis.xadd(LATEST_CHANGED_STREAM, {
      eventId: 'e1',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      version: '4',
      recordedAt: '',
      receivedAt: '',
    });
    telemetry.getLatestStatuses.mockResolvedValue([latest(6.9, 4)]);

    expect(await consumer.recover()).toBe('rebuilt');
    expect(await redis.get(vehicleVersionKey('tenant-a', 'VH-00001'))).toBe('4');
    expect(await cache.currentGeneration('tenant-a')).toBe('1');
    expect(await consumer.consumeAvailable(0)).toBe(0);
    expect(await cache.currentGeneration('tenant-a')).toBe('1');
  });

  it('resumes from a cursor that is still inside the stream', async () => {
    const { redis, telemetry, consumer, cache } = setup();
    const id = await redis.xadd(LATEST_CHANGED_STREAM, {
      eventId: 'e1',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      version: '4',
      recordedAt: '',
      receivedAt: '',
    });
    await redis.set(STREAM_CURSOR_KEY, id);

    expect(await consumer.recover()).toBe('resumed');
    expect(telemetry.getTenantIds).not.toHaveBeenCalled();
    expect(await cache.currentGeneration('tenant-a')).toBe('0');
  });

  it('rebuilds when the cursor is older than every retained stream entry', async () => {
    const { redis, telemetry, consumer } = setup();
    await redis.xadd(LATEST_CHANGED_STREAM, {
      eventId: 'e1',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      version: '4',
      recordedAt: '',
      receivedAt: '',
    });
    await redis.set(STREAM_CURSOR_KEY, '0-1');
    telemetry.getLatestStatuses.mockResolvedValue([latest(6.9, 4)]);

    expect(await consumer.recover()).toBe('rebuilt');
    expect(telemetry.getLatestStatuses).toHaveBeenCalledWith('tenant-a');
  });

  it('notes connectivity for a new event and again for a duplicate delivery', async () => {
    const { redis, telemetry } = setup();
    const alerting = { noteConnectivity: jest.fn().mockResolvedValue(undefined) };
    const consumer = new LatestChangedConsumer(redis, redis, telemetry as any, new FleetStatusCache(redis), alerting as any);
    const fields = {
      eventId: 'e1',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      version: '2',
      recordedAt: '2026-01-01T00:00:00.000Z',
      receivedAt: '2026-01-01T00:00:01.000Z',
    };
    await redis.xadd(LATEST_CHANGED_STREAM, fields);
    await redis.xadd(LATEST_CHANGED_STREAM, fields);

    expect(await consumer.consumeAvailable(0)).toBe(2);

    expect(alerting.noteConnectivity).toHaveBeenCalledTimes(2);
    expect(alerting.noteConnectivity).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', vehicleId: 'VH-00001', version: 2 }),
    );
  });

  it('advances a tenant generation when reconciliation finds a newer projection version', async () => {
    const { redis, telemetry, consumer, cache } = setup();
    await redis.set(vehicleVersionKey('tenant-a', 'VH-00001'), '1');
    telemetry.getLatestStatuses.mockResolvedValue([latest(6.9, 5)]);

    expect(await consumer.reconcileMissedEvents()).toBe(1);
    expect(await redis.get(vehicleVersionKey('tenant-a', 'VH-00001'))).toBe('5');
    expect(await cache.currentGeneration('tenant-a')).toBe('1');

    telemetry.getLatestStatuses.mockResolvedValue([latest(6.9, 3)]);
    expect(await consumer.reconcileMissedEvents()).toBe(0);
    expect(await redis.get(vehicleVersionKey('tenant-a', 'VH-00001'))).toBe('5');
    expect(await redis.get(generationKey('tenant-b'))).toBeNull();
  });
});
