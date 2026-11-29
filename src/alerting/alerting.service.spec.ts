import { Types } from 'mongoose';
import { AlertingService, OfflineSweepGate } from './alerting.service';

interface Doc {
  [key: string]: unknown;
}

function valueOf(value: unknown): unknown {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (value && typeof value === 'object') {
    return String(value);
  }
  return value;
}

function same(left: unknown, right: unknown): boolean {
  return valueOf(left) === valueOf(right);
}

function matches(doc: Doc, filter: Doc): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Types.ObjectId.isValid(expected as never)) {
      const query = expected as Doc;
      if ('$lt' in query && !(Number(valueOf(actual)) < Number(valueOf(query.$lt)))) return false;
      if ('$lte' in query && !(Number(valueOf(actual)) <= Number(valueOf(query.$lte)))) return false;
      if ('$gt' in query && !(Number(valueOf(actual)) > Number(valueOf(query.$gt)))) return false;
      if ('$ne' in query && same(actual, query.$ne)) return false;
      return true;
    }
    return same(actual, expected);
  });
}

class MemoryCollection {
  docs: Doc[] = [];

  find(filter: Doc) {
    return { exec: async () => this.docs.filter((doc) => matches(doc, filter)).map((doc) => ({ ...doc })) };
  }

  findOne(filter: Doc) {
    return { exec: async () => this.docs.find((doc) => matches(doc, filter)) ?? null };
  }

  findOneAndUpdate(filter: Doc, update: { $set: Doc }) {
    const doc = this.docs.find((candidate) => matches(candidate, filter));
    if (!doc) {
      return { exec: async () => null };
    }
    const previous = { ...doc };
    Object.assign(doc, update.$set);
    return { exec: async () => previous };
  }

  updateOne(filter: Doc, update: { $set: Doc }) {
    const doc = this.docs.find((candidate) => matches(candidate, filter));
    if (doc) {
      Object.assign(doc, update.$set);
    }
    return { exec: async () => ({ matchedCount: doc ? 1 : 0 }) };
  }

  updateMany(filter: Doc, update: { $set: Doc }) {
    const matched = this.docs.filter((doc) => matches(doc, filter));
    for (const doc of matched) {
      Object.assign(doc, update.$set);
    }
    return { exec: async () => ({ modifiedCount: matched.length }) };
  }

  async create(doc: Doc) {
    if (doc.type === 'vehicle-offline' && doc.resolvedAt == null) {
      const clash = this.docs.some(
        (existing) =>
          existing.type === 'vehicle-offline' &&
          existing.resolvedAt == null &&
          same(existing.tenantId, doc.tenantId) &&
          same(existing.vehicleId, doc.vehicleId),
      );
      if (clash) {
        throw Object.assign(new Error('duplicate active alert'), { code: 11000 });
      }
    }
    if (doc.version != null && doc.type == null) {
      const clash = this.docs.some(
        (existing) => same(existing.tenantId, doc.tenantId) && same(existing.vehicleId, doc.vehicleId),
      );
      if (clash) {
        throw Object.assign(new Error('duplicate episode'), { code: 11000 });
      }
    }
    const stored = { ...doc };
    this.docs.push(stored);
    return stored;
  }
}

function minutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * 60 * 1000);
}

describe('offline episodes', () => {
  let alerts: MemoryCollection;
  let episodes: MemoryCollection;
  let telemetry: { getTenantIds: jest.Mock; getLatestStatuses: jest.Mock };
  let service: AlertingService;

  function build(gate?: OfflineSweepGate) {
    alerts = new MemoryCollection();
    episodes = new MemoryCollection();
    telemetry = {
      getTenantIds: jest.fn().mockResolvedValue(['tenant-1']),
      getLatestStatuses: jest.fn().mockResolvedValue([]),
    };
    service = new AlertingService(alerts as any, telemetry as any, episodes as any, gate);
  }

  function staleStatus(version: number, receivedAt = minutesAgo(20)) {
    return {
      tenantId: 'tenant-1',
      vehicleId: 'v1',
      version,
      receivedAt: receivedAt.toISOString(),
      recordedAt: new Date().toISOString(),
    };
  }

  beforeEach(() => build());

  it('opens one alert from connectivity time, not the device timestamp', async () => {
    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(3)]);

    await service.sweepFleetForOffline();

    expect(alerts.docs).toHaveLength(1);
    expect(alerts.docs[0]).toEqual(
      expect.objectContaining({ tenantId: 'tenant-1', vehicleId: 'v1', type: 'vehicle-offline', evaluatedVersion: 3 }),
    );
    expect(alerts.docs[0].resolvedAt).toBeNull();
  });

  it('does not open a second alert for the same continuous episode', async () => {
    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(3)]);

    await Promise.all([service.sweepFleetForOffline(), service.sweepFleetForOffline()]);
    await service.sweepFleetForOffline();

    expect(alerts.docs.filter((doc) => doc.resolvedAt == null)).toHaveLength(1);
  });

  it('adopts an existing active alert when the unique index rejects the insert', async () => {
    alerts.docs.push({
      _id: 'legacy',
      tenantId: 'tenant-1',
      vehicleId: 'v1',
      type: 'vehicle-offline',
      resolvedAt: null,
    });
    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(1)]);

    await service.sweepFleetForOffline();

    expect(alerts.docs.filter((doc) => doc.resolvedAt == null)).toHaveLength(1);
    expect(episodes.docs[0].activeAlertId).toBe('legacy');
  });

  it('does not alert when fresher connectivity arrives before the sweep writes', async () => {
    let release: () => void = () => undefined;
    let markEntered: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    build({
      afterSnapshot: async () => {
        markEntered();
        await gate;
      },
    });
    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(1)]);

    const pending = service.sweepFleetForOffline();
    await entered;
    await service.noteConnectivity({
      tenantId: 'tenant-1',
      vehicleId: 'v1',
      version: 2,
      receivedAt: new Date(),
    });
    release();
    await pending;

    expect(alerts.docs).toHaveLength(0);
    expect(episodes.docs[0].version).toBe(2);
  });

  it('resolves the active episode when connectivity returns', async () => {
    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(1)]);
    await service.sweepFleetForOffline();

    await service.noteConnectivity({
      tenantId: 'tenant-1',
      vehicleId: 'v1',
      version: 2,
      receivedAt: new Date(),
    });

    expect(alerts.docs[0].resolvedAt).toBeInstanceOf(Date);
    expect(episodes.docs[0].activeAlertId).toBeNull();
    const active = await service.findActiveForVehicle('tenant-1', 'v1');
    expect(active).toHaveLength(0);
  });

  it('opens a new episode after recovery even though the previous alert is recent', async () => {
    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(1, minutesAgo(30))]);
    await service.sweepFleetForOffline();
    await service.noteConnectivity({
      tenantId: 'tenant-1',
      vehicleId: 'v1',
      version: 2,
      receivedAt: new Date(),
    });

    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(3, minutesAgo(20))]);
    await service.sweepFleetForOffline();

    const active = alerts.docs.filter((doc) => doc.resolvedAt == null);
    expect(alerts.docs).toHaveLength(2);
    expect(active).toHaveLength(1);
    expect(active[0]._id).not.toEqual(alerts.docs[0]._id);
    expect(active[0].evaluatedVersion).toBe(3);
  });

  it('ignores an older version and still recovers from a later one', async () => {
    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(3)]);
    await service.sweepFleetForOffline();

    await service.noteConnectivity({
      tenantId: 'tenant-1',
      vehicleId: 'v1',
      version: 2,
      receivedAt: new Date(),
    });
    expect(alerts.docs[0].resolvedAt).toBeNull();

    await service.noteConnectivity({
      tenantId: 'tenant-1',
      vehicleId: 'v1',
      version: 4,
      receivedAt: new Date(),
    });
    expect(alerts.docs[0].resolvedAt).toBeInstanceOf(Date);
  });

  it('applies the same connectivity observation twice without opening another alert', async () => {
    const observation = {
      tenantId: 'tenant-1',
      vehicleId: 'v1',
      version: 4,
      receivedAt: new Date(),
    };
    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(3)]);
    await service.sweepFleetForOffline();

    await service.noteConnectivity(observation);
    await service.noteConnectivity(observation);

    expect(alerts.docs).toHaveLength(1);
    expect(alerts.docs[0].resolvedAt).toBeInstanceOf(Date);
  });

  it('treats a reading received now as online even when the device timestamp is old', async () => {
    telemetry.getLatestStatuses.mockResolvedValue([
      {
        tenantId: 'tenant-1',
        vehicleId: 'v1',
        version: 5,
        recordedAt: minutesAgo(120).toISOString(),
        receivedAt: new Date().toISOString(),
      },
    ]);

    await service.sweepFleetForOffline();

    expect(alerts.docs).toHaveLength(0);
    expect(episodes.docs[0].version).toBe(5);
  });

  it('clears the episode claim when an operator resolves the alert', async () => {
    telemetry.getLatestStatuses.mockResolvedValue([staleStatus(1)]);
    await service.sweepFleetForOffline();
    const alertId = alerts.docs[0]._id as Types.ObjectId;

    await service.resolve('tenant-1', String(alertId));

    expect(alerts.docs[0].resolvedAt).toBeInstanceOf(Date);
    expect(episodes.docs[0].activeAlertId).toBeNull();
  });
});
