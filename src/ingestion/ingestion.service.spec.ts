import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { IngestionService } from './ingestion.service';
import { hashDeviceKey } from '../shared/device-key';

describe('IngestionService device authentication', () => {
  let service: IngestionService;
  let telemetryModel: any;
  let latestStatusService: any;
  let identityClient: any;
  let latestChanged: { publish: jest.Mock };

  const dto = {
    vehicleId: 'VH-00001',
    lat: 6.9,
    lng: 79.8,
    recordedAt: new Date().toISOString(),
  };

  beforeEach(() => {
    telemetryModel = { create: jest.fn() };
    latestStatusService = { record: jest.fn() };
    identityClient = { resolveDeviceKey: jest.fn() };
    latestChanged = { publish: jest.fn().mockResolvedValue(undefined) };
    service = new IngestionService(
      telemetryModel,
      latestStatusService,
      identityClient,
      latestChanged as any,
    );
  });

  it('rejects a request without device credentials', async () => {
    await expect(service.ingest(dto)).rejects.toThrow(UnauthorizedException);
    expect(identityClient.resolveDeviceKey).not.toHaveBeenCalled();
  });

  it('resolves the key by hash through Identity & Fleet', async () => {
    identityClient.resolveDeviceKey.mockResolvedValue(null);
    await expect(service.ingest(dto, 'device-key')).rejects.toThrow(UnauthorizedException);
    expect(identityClient.resolveDeviceKey).toHaveBeenCalledWith(hashDeviceKey('device-key'));
  });

  it('rejects a key bound to a different vehicle', async () => {
    identityClient.resolveDeviceKey.mockResolvedValue({
      vehicleId: 'VH-00002',
      tenantId: 'tenant-a',
    });
    await expect(service.ingest(dto, 'key')).rejects.toThrow(ForbiddenException);
  });

  it('publishes latest.changed only after the projection commit', async () => {
    const receivedAt = new Date();
    const recordedAt = new Date(dto.recordedAt);
    const order: string[] = [];
    identityClient.resolveDeviceKey.mockResolvedValue({
      vehicleId: 'VH-00001',
      tenantId: 'tenant-a',
    });
    telemetryModel.create.mockResolvedValue({
      _id: 'event-1',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      recordedAt,
      receivedAt,
      location: { lat: dto.lat, lng: dto.lng },
    });
    latestStatusService.record.mockImplementation(async () => {
      order.push('record');
      return { version: 4, recordedAt, receivedAt };
    });
    latestChanged.publish.mockImplementation(async () => {
      order.push('publish');
    });

    await service.ingest(dto, 'key');

    expect(order).toEqual(['record', 'publish']);
    expect(latestChanged.publish).toHaveBeenCalledWith({
      eventId: 'event-1',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      version: 4,
      recordedAt: recordedAt.toISOString(),
      receivedAt: receivedAt.toISOString(),
    });
  });

  it('does not publish when the projection write fails', async () => {
    identityClient.resolveDeviceKey.mockResolvedValue({
      vehicleId: 'VH-00001',
      tenantId: 'tenant-a',
    });
    telemetryModel.create.mockResolvedValue({
      _id: 'event-1',
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      recordedAt: new Date(dto.recordedAt),
      receivedAt: new Date(),
    });
    latestStatusService.record.mockRejectedValue(new Error('mongo down'));

    await expect(service.ingest(dto, 'key')).rejects.toThrow('mongo down');
    expect(latestChanged.publish).not.toHaveBeenCalled();
  });
});
