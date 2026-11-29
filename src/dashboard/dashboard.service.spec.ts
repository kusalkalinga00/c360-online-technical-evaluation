import { DashboardService } from './dashboard.service';

describe('DashboardService tenant scoping', () => {
  it('scopes the fleet and latest-status queries by tenant', async () => {
    const vehiclesService = {
      findAll: jest.fn().mockResolvedValue([{ vehicleId: 'VH-00001' }]),
    };
    const latest = { vehicleId: 'VH-00001' };
    const telemetryModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(latest) }),
      }),
    };

    const service = new DashboardService(vehiclesService as any, telemetryModel as any);
    const result = await service.getVehicleStatuses('tenant-a');

    expect(vehiclesService.findAll).toHaveBeenCalledWith('tenant-a');
    expect(telemetryModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
    });
    expect(result).toEqual([{ vehicle: { vehicleId: 'VH-00001' }, latest }]);
  });
});
