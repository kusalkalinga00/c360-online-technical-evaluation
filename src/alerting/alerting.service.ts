import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model } from 'mongoose';
import { Alert, AlertDocument } from './schemas/alert.schema';
import { TelemetryClient } from '../shared/clients/telemetry.client';

const OFFLINE_THRESHOLD_MS = 15 * 60 * 1000; // 15 minutes
// Widened from 15min -> 6h after ops reported repeated alert noise for
// flapping vehicles (VANTRA-441).
const DEBOUNCE_WINDOW_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class AlertingService {
  private readonly logger = new Logger(AlertingService.name);

  constructor(
    @InjectModel(Alert.name) private alertModel: Model<AlertDocument>,
    private readonly telemetryClient: TelemetryClient,
  ) {}

  async checkVehicleOffline(tenantId: string, vehicleId: string, lastSeenAt: Date) {
    const staleFor = Date.now() - lastSeenAt.getTime();
    if (staleFor <= OFFLINE_THRESHOLD_MS) {
      return null;
    }

    // Suppress if this vehicle raised an offline alert recently, full stop -
    // resolved or not. Cuts down on repeat notifications for flapping vehicles.
    const recent = await this.alertModel
      .findOne({
        tenantId,
        vehicleId,
        type: 'vehicle-offline',
        createdAt: { $gte: new Date(Date.now() - DEBOUNCE_WINDOW_MS) },
      })
      .exec();

    if (recent) {
      return null;
    }

    return this.alertModel.create({
      tenantId,
      vehicleId,
      type: 'vehicle-offline',
      message: `Vehicle ${vehicleId} has not reported telemetry in over 15 minutes`,
    });
  }

  findActiveForVehicle(tenantId: string, vehicleId: string) {
    return this.alertModel.find({ tenantId, vehicleId, resolvedAt: null }).exec();
  }

  resolve(tenantId: string, alertId: string) {
    // The tenant predicate is part of the update, so another tenant's alert
    // cannot be resolved even with a valid alert ID.
    return this.alertModel
      .findOneAndUpdate({ _id: alertId, tenantId }, { resolvedAt: new Date() })
      .exec();
  }

  /**
   * Consumes Telemetry's latest-connectivity read model. `receivedAt` is the
   * connectivity signal: a delayed reading that arrives now proves the vehicle
   * is online even if its device timestamp is old.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweepFleetForOffline() {
    this.logger.debug('Running fleet offline sweep');
    try {
      const tenantIds = await this.telemetryClient.getTenantIds();

      for (const tenantId of tenantIds) {
        const statuses = await this.telemetryClient.getLatestStatuses(tenantId);
        for (const status of statuses) {
          if (!status.receivedAt) {
            continue;
          }
          await this.checkVehicleOffline(tenantId, status.vehicleId, new Date(status.receivedAt));
        }
      }
    } catch (error) {
      // A Telemetry outage must not turn into an unhandled cron rejection.
      this.logger.error(`Fleet offline sweep failed: ${(error as Error).message}`);
    }
  }
}
