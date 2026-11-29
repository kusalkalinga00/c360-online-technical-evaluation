import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { IngestionService } from './ingestion.service';
import { hashDeviceKey } from '../shared/device-key';

describe('IngestionService device authentication', () => {
  let service: IngestionService;
  let telemetryModel: any;
  let latestStatusService: any;
  let identityClient: any;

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
    service = new IngestionService(telemetryModel, latestStatusService, identityClient);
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

  it('derives the tenant from the authenticated vehicle and updates the projection', async () => {
    const receivedAt = new Date();
    identityClient.resolveDeviceKey.mockResolvedValue({
      vehicleId: 'VH-00001',
      tenantId: 'tenant-a',
    });
    telemetryModel.create.mockResolvedValue({
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      recordedAt: new Date(dto.recordedAt),
      receivedAt,
      location: { lat: dto.lat, lng: dto.lng },
    });

    await service.ingest(dto, 'key');

    expect(telemetryModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', vehicleId: 'VH-00001' }),
    );
    expect(latestStatusService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        vehicleId: 'VH-00001',
        receivedAt,
      }),
    );
  });
});
