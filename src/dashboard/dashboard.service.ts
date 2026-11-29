import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { IdentityClient } from '../shared/clients/identity.client';
import { TelemetryClient } from '../shared/clients/telemetry.client';
import { LatestStatusSummary, VehicleSummary } from '../shared/contracts/types';
import { FleetStatusCache } from '../services/operations/cache/fleet-status-cache';

export const DASHBOARD_READ_GATE = Symbol('DASHBOARD_READ_GATE');

/** Test seam. Production does not provide one. */
export interface DashboardReadGate {
  afterLoad(tenantId: string): Promise<void> | void;
}

export interface VehicleStatusView {
  vehicle: VehicleSummary;
  latest: LatestStatusSummary | null;
}

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    private readonly identityClient: IdentityClient,
    private readonly telemetryClient: TelemetryClient,
    @Optional() private readonly fleetCache?: FleetStatusCache,
    @Optional() @Inject(DASHBOARD_READ_GATE) private readonly readGate?: DashboardReadGate,
  ) {}

  getFleetOverview(tenantId: string): Promise<VehicleSummary[]> {
    return this.identityClient.getVehicles(tenantId);
  }

  /**
   * Latest telemetry for every vehicle in the caller's fleet. A cache hit is
   * one Redis read. A miss joins Identity's fleet with Telemetry's projection
   * and stores the result under the generation observed before that join.
   */
  async getVehicleStatuses(tenantId: string): Promise<VehicleStatusView[]> {
    if (!this.fleetCache) {
      return this.loadVehicleStatuses(tenantId);
    }

    let generation: string;
    try {
      generation = await this.fleetCache.currentGeneration(tenantId);
      const cached = await this.fleetCache.read<VehicleStatusView[]>(tenantId, generation);
      if (cached) {
        return cached;
      }
    } catch (error) {
      this.logger.warn(`Redis unavailable, reading through: ${(error as Error).message}`);
      return this.loadVehicleStatuses(tenantId);
    }

    const fresh = await this.loadVehicleStatuses(tenantId);
    await this.readGate?.afterLoad(tenantId);
    try {
      // Discard when the generation moved. Writing the start generation's key
      // would also be invisible, and skipping the write avoids caching a
      // payload we already know is stale.
      await this.fleetCache.writeIfUnchanged(tenantId, generation, fresh);
    } catch (error) {
      this.logger.warn(`Redis cache write skipped: ${(error as Error).message}`);
    }
    return fresh;
  }

  private async loadVehicleStatuses(tenantId: string): Promise<VehicleStatusView[]> {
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
