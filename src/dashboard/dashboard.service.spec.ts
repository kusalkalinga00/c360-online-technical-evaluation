import { DashboardService } from './dashboard.service';

describe('DashboardService', () => {
  it('joins the tenant fleet with one latest-status read', async () => {
    const identityClient = {
      getVehicles: jest.fn().mockResolvedValue([{ vehicleId: 'VH-00001' }]),
    };
    const latest = {
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
      recordedAt: '2026-01-01T00:00:00.000Z',
      receivedAt: '2026-01-01T00:00:01.000Z',
    };
    const telemetryClient = {
      getLatestStatuses: jest.fn().mockResolvedValue([latest]),
    };

    const service = new DashboardService(identityClient as any, telemetryClient as any);
    const result = await service.getVehicleStatuses('tenant-a');

    expect(identityClient.getVehicles).toHaveBeenCalledWith('tenant-a');
    expect(telemetryClient.getLatestStatuses).toHaveBeenCalledWith('tenant-a');
    expect(result).toEqual([{ vehicle: { vehicleId: 'VH-00001' }, latest }]);
  });

  it('returns null for a vehicle with no telemetry yet', async () => {
    const identityClient = {
      getVehicles: jest.fn().mockResolvedValue([{ vehicleId: 'VH-00001' }]),
    };
    const telemetryClient = { getLatestStatuses: jest.fn().mockResolvedValue([]) };

    const service = new DashboardService(identityClient as any, telemetryClient as any);
    const result = await service.getVehicleStatuses('tenant-a');

    expect(result).toEqual([{ vehicle: { vehicleId: 'VH-00001' }, latest: null }]);
  });
});
