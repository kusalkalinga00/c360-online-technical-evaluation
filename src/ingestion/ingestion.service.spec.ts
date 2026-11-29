import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { IngestionService } from './ingestion.service';

describe('IngestionService device authentication', () => {
  let service: IngestionService;
  let telemetryModel: any;
  let vehiclesService: any;

  const dto = {
    vehicleId: 'VH-00001',
    lat: 6.9,
    lng: 79.8,
    recordedAt: new Date().toISOString(),
  };

  beforeEach(() => {
    telemetryModel = { create: jest.fn() };
    vehiclesService = { findByDeviceKey: jest.fn() };
    service = new IngestionService(telemetryModel, vehiclesService);
  });

  it('rejects a request without device credentials', async () => {
    await expect(service.ingest(dto)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an unknown device key', async () => {
    vehiclesService.findByDeviceKey.mockResolvedValue(null);
    await expect(service.ingest(dto, 'unknown')).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a key bound to a different vehicle', async () => {
    vehiclesService.findByDeviceKey.mockResolvedValue({
      vehicleId: 'VH-00002',
      tenantId: 'tenant-a',
    });
    await expect(service.ingest(dto, 'key')).rejects.toThrow(ForbiddenException);
  });

  it('derives the tenant from the authenticated vehicle', async () => {
    vehiclesService.findByDeviceKey.mockResolvedValue({
      vehicleId: 'VH-00001',
      tenantId: 'tenant-a',
    });
    telemetryModel.create.mockResolvedValue({ _id: 'event-1' });

    await service.ingest(dto, 'key');

    expect(telemetryModel.create).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', vehicleId: 'VH-00001' }),
    );
  });
});
