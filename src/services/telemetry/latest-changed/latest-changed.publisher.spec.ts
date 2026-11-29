import { LatestChangedPublisher } from './latest-changed.publisher';

describe('LatestChangedPublisher', () => {
  const event = {
    eventId: 'event-1',
    tenantId: 'tenant-a',
    vehicleId: 'VH-00001',
    version: 2,
    recordedAt: '2026-01-01T00:00:00.000Z',
    receivedAt: '2026-01-01T00:00:01.000Z',
  };

  it('appends the event to the latest.changed stream', async () => {
    const redis = { xadd: jest.fn().mockResolvedValue('1-0') };
    const publisher = new LatestChangedPublisher(redis as any);

    await publisher.publish(event);

    expect(redis.xadd).toHaveBeenCalledWith('telemetry:latest.changed', {
      eventId: 'event-1',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      version: '2',
      recordedAt: event.recordedAt,
      receivedAt: event.receivedAt,
    });
  });

  it('swallows a Redis failure so the committed telemetry write still succeeds', async () => {
    const redis = { xadd: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) };
    const publisher = new LatestChangedPublisher(redis as any);

    await expect(publisher.publish(event)).resolves.toBeUndefined();
  });
});