import { Injectable } from '@nestjs/common';
import { IdentityClient } from '../shared/clients/identity.client';
import { TelemetryClient } from '../shared/clients/telemetry.client';
import { LatestStatusSummary, VehicleSummary } from '../shared/contracts/types';

@Injectable()
export class DashboardService {
  constructor(
    private readonly identityClient: IdentityClient,
    private readonly telemetryClient: TelemetryClient,
  ) {}

  getFleetOverview(tenantId: string): Promise<VehicleSummary[]> {
    return this.identityClient.getVehicles(tenantId);
  }

  /**
   * Returns the latest known telemetry reading for every vehicle in the
   * caller's fleet. Two calls instead of one query per vehicle: the vehicle
   * list comes from Identity & Fleet, the read model from Telemetry.
   */
  async getVehicleStatuses(tenantId: string) {
    const [vehicles, statuses] = await Promise.all([
      this.identityClient.getVehicles(tenantId),
      this.telemetryClient.getLatestStatuses(tenantId),
    ]);

    const latestByVehicle = new Map<string, LatestStatusSummary>(
      statuses.map((status) => [status.vehicleId, status]),
    );

    return vehicles.map((vehicle) => ({
      vehicle,
      latest: latestByVehicle.get(vehicle.vehicleId) ?? null,
    }));
  }
}
