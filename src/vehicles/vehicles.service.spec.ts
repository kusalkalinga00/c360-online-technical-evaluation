import { VehiclesService } from './vehicles.service';
import { hashDeviceKey } from '../shared/device-key';

describe('VehiclesService tenant scoping', () => {
  let service: VehiclesService;
  let vehicleModel: any;

  beforeEach(() => {
    vehicleModel = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
    };
    service = new VehiclesService(vehicleModel);
  });

  it('lists only the caller tenant fleet', async () => {
    vehicleModel.find.mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
    await service.findAll('tenant-a');
    expect(vehicleModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  });

  it('looks up a vehicle within the caller tenant', async () => {
    vehicleModel.findOne.mockReturnValue({ exec: jest.fn().mockResolvedValue(null) });
    await service.findByVehicleId('tenant-a', 'VH-00001');
    expect(vehicleModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      vehicleId: 'VH-00001',
    });
  });

  it('stores only a hash and returns the device key once', async () => {
    vehicleModel.create.mockImplementation(async (doc: any) => ({ _id: '1', ...doc }));

    const result = await service.create('tenant-a', 'VH-00001', 'Northbound Logistics');
    const stored = vehicleModel.create.mock.calls[0][0];

    expect(stored.deviceKeyHash).toBe(hashDeviceKey(result.deviceKey));
    expect(stored.deviceKeyHash).not.toBe(result.deviceKey);
    expect(result).not.toHaveProperty('deviceKeyHash');
  });

  it('hashes the presented device key before lookup', async () => {
    vehicleModel.findOne.mockReturnValue({
      select: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
    });

    await service.findByDeviceKey('dev-VH-00001');

    expect(vehicleModel.findOne).toHaveBeenCalledWith({
      deviceKeyHash: hashDeviceKey('dev-VH-00001'),
    });
  });
});
