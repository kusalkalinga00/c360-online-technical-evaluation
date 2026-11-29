import { AlertingService } from './alerting.service';

describe('AlertingService debounce', () => {
  let service: AlertingService;
  let alertModel: any;
  let telemetryClient: any;

  beforeEach(() => {
    alertModel = {
      findOne: jest.fn(),
      create: jest.fn(),
      find: jest.fn(),
    };
    telemetryClient = {
      getTenantIds: jest.fn(),
      getLatestStatuses: jest.fn(),
    };
    service = new AlertingService(alertModel, telemetryClient);
  });

  it('does not raise a duplicate while an active alert already exists', async () => {
    alertModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 'existing' }) });
    const staleSince = new Date(Date.now() - 20 * 60 * 1000);
    const result = await service.checkVehicleOffline('tenant-1', 'v1', staleSince);
    expect(result).toBeNull();
    expect(alertModel.create).not.toHaveBeenCalled();
    expect(alertModel.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-1', vehicleId: 'v1' }),
    );
  });

  it('suppresses repeat alerts for a flapping vehicle within the debounce window (VANTRA-441)', async () => {
    alertModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue({ _id: 'recent' }) });
    const staleSince = new Date(Date.now() - 20 * 60 * 1000);
    const result = await service.checkVehicleOffline('tenant-1', 'v1', staleSince);
    expect(result).toBeNull();
  });

  it('creates an offline alert inside the tenant', async () => {
    alertModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    alertModel.create.mockResolvedValue({ _id: 'new-alert' });
    const staleSince = new Date(Date.now() - 20 * 60 * 1000);

    await service.checkVehicleOffline('tenant-1', 'v1', staleSince);

    expect(alertModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        vehicleId: 'v1',
        type: 'vehicle-offline',
      }),
    );
  });

  it('sweeps connectivity time from the latest-status read model', async () => {
    const receivedAt = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    telemetryClient.getTenantIds.mockResolvedValue(['tenant-1']);
    telemetryClient.getLatestStatuses.mockResolvedValue([
      { tenantId: 'tenant-1', vehicleId: 'v1', receivedAt, recordedAt: receivedAt },
    ]);
    const check = jest.spyOn(service, 'checkVehicleOffline').mockResolvedValue(null);

    await service.sweepFleetForOffline();

    expect(telemetryClient.getTenantIds).toHaveBeenCalled();
    expect(telemetryClient.getLatestStatuses).toHaveBeenCalledWith('tenant-1');
    expect(check).toHaveBeenCalledWith('tenant-1', 'v1', new Date(receivedAt));
  });
});
