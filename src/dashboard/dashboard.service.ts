import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { VehiclesService } from '../vehicles/vehicles.service';
import { TelemetryEvent, TelemetryEventDocument } from '../ingestion/schemas/telemetry-event.schema';

@Injectable()
export class DashboardService {
  constructor(
    private readonly vehiclesService: VehiclesService,
    @InjectModel(TelemetryEvent.name) private telemetryModel: Model<TelemetryEventDocument>,
  ) {}

  async getFleetOverview(tenantId: string) {
    return this.vehiclesService.findAll(tenantId);
  }

  /**
   * Returns the latest known telemetry reading for every vehicle in the
   * caller's fleet. This is the most frequently hit read on the dashboard.
   */
  async getVehicleStatuses(tenantId: string) {
    const vehicles = await this.vehiclesService.findAll(tenantId);
    const statuses: { vehicle: unknown; latest: unknown }[] = [];
    for (const vehicle of vehicles) {
      // One query per vehicle - fine for a handful of vehicles in dev,
      // but this is the hot path so keep an eye on it as fleet size grows.
      const latest = await this.telemetryModel
        .findOne({ tenantId, vehicleId: vehicle.vehicleId })
        .sort({ recordedAt: -1 })
        .exec();
      statuses.push({ vehicle, latest });
    }
    return statuses;
  }
}
