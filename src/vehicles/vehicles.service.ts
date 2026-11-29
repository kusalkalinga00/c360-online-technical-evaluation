import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Vehicle, VehicleDocument } from './schemas/vehicle.schema';
import { generateDeviceKey, hashDeviceKey } from '../shared/device-key';

@Injectable()
export class VehiclesService {
  constructor(@InjectModel(Vehicle.name) private vehicleModel: Model<VehicleDocument>) {}

  findAll(tenantId: string) {
    return this.vehicleModel.find({ tenantId }).exec();
  }

  findByVehicleId(tenantId: string, vehicleId: string) {
    return this.vehicleModel.findOne({ tenantId, vehicleId }).exec();
  }

  async create(tenantId: string, vehicleId: string, fleetName: string) {
    const deviceKey = generateDeviceKey();
    const vehicle = await this.vehicleModel.create({
      tenantId,
      vehicleId,
      fleetName,
      deviceKeyHash: hashDeviceKey(deviceKey),
    });

    // The plaintext key is returned exactly once; only its hash is stored.
    return {
      id: vehicle._id.toString(),
      tenantId: vehicle.tenantId.toString(),
      vehicleId: vehicle.vehicleId,
      fleetName: vehicle.fleetName,
      status: vehicle.status,
      deviceKey,
    };
  }

  findByDeviceKey(deviceKey: string) {
    return this.vehicleModel
      .findOne({ deviceKeyHash: hashDeviceKey(deviceKey) })
      .select('+deviceKeyHash')
      .exec();
  }

  findByDeviceKeyHash(deviceKeyHash: string) {
    return this.vehicleModel.findOne({ deviceKeyHash }).select('+deviceKeyHash').exec();
  }
}
