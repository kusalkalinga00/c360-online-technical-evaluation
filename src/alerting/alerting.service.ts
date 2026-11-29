import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model, Types } from 'mongoose';
import { Alert, AlertDocument } from './schemas/alert.schema';
import { OfflineEpisode, OfflineEpisodeDocument } from './schemas/offline-episode.schema';
import { TelemetryClient } from '../shared/clients/telemetry.client';
import { LatestStatusSummary } from '../shared/contracts/types';

const OFFLINE_THRESHOLD_MS = 15 * 60 * 1000;
const OFFLINE_TYPE = 'vehicle-offline';

export const OFFLINE_SWEEP_GATE = Symbol('OFFLINE_SWEEP_GATE');

/** Test seam. The sweep pauses after it has captured telemetry and before it writes. */
export interface OfflineSweepGate {
  afterSnapshot(): Promise<void> | void;
}

export interface ConnectivityObservation {
  tenantId: string;
  vehicleId: string;
  version: number;
  receivedAt: Date;
}

@Injectable()
export class AlertingService {
  private readonly logger = new Logger(AlertingService.name);

  constructor(
    @InjectModel(Alert.name) private readonly alertModel: Model<AlertDocument>,
    private readonly telemetryClient: TelemetryClient,
    @InjectModel(OfflineEpisode.name) private readonly episodeModel: Model<OfflineEpisodeDocument>,
    @Optional() @Inject(OFFLINE_SWEEP_GATE) private readonly sweepGate?: OfflineSweepGate,
  ) {}

  findActiveForVehicle(tenantId: string, vehicleId: string) {
    return this.alertModel.find({ tenantId, vehicleId, resolvedAt: null }).exec();
  }

  async resolve(tenantId: string, alertId: string) {
    const alert = await this.alertModel
      .findOneAndUpdate({ _id: alertId, tenantId, resolvedAt: null }, { $set: { resolvedAt: new Date() } })
      .exec();
    if (!alert) {
      return null;
    }
    await this.episodeModel
      .updateOne({ tenantId, vehicleId: alert.vehicleId, activeAlertId: alert._id }, { $set: { activeAlertId: null } })
      .exec();
    return alert;
  }

  /**
   * Applies one connectivity observation from `latest.changed` or from
   * reconciliation. A newer version with a fresh `receivedAt` closes the
   * active episode. An older version is ignored, so a delayed event cannot
   * rewind connectivity or clear an alert opened from a later reading.
   */
  async noteConnectivity(observation: ConnectivityObservation): Promise<void> {
    if (Number.isNaN(observation.receivedAt.getTime())) {
      return;
    }
    if (this.isOnline(observation.receivedAt)) {
      await this.recover(observation);
      return;
    }
    await this.rememberIfNewer(observation);
  }

  /**
   * Vehicles that have stopped reporting are not in the event stream. The
   * sweep reads the projection, then claims an alert only if that same
   * version and `receivedAt` are still current.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweepFleetForOffline(): Promise<void> {
    this.logger.debug('Running fleet offline sweep');
    try {
      const snapshots: LatestStatusSummary[] = [];
      const tenantIds = await this.telemetryClient.getTenantIds();
      for (const tenantId of tenantIds) {
        const statuses = await this.telemetryClient.getLatestStatuses(tenantId);
        for (const status of statuses) {
          if (status.receivedAt) {
            snapshots.push({ ...status, tenantId });
          }
        }
      }
      await this.sweepGate?.afterSnapshot();
      for (const status of snapshots) {
        try {
          await this.evaluateSnapshot(status);
        } catch (error) {
          this.logger.error(
            `Offline evaluation failed for ${status.tenantId}/${status.vehicleId}: ${(error as Error).message}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(`Fleet offline sweep failed: ${(error as Error).message}`);
    }
  }

  private async evaluateSnapshot(status: LatestStatusSummary): Promise<void> {
    if (!status.receivedAt) {
      return;
    }
    const observation: ConnectivityObservation = {
      tenantId: status.tenantId,
      vehicleId: status.vehicleId,
      version: status.version ?? 0,
      receivedAt: new Date(status.receivedAt),
    };
    if (Number.isNaN(observation.receivedAt.getTime())) {
      return;
    }
    if (this.isOnline(observation.receivedAt)) {
      await this.recover(observation);
      return;
    }
    await this.openIfUnchanged(observation);
  }

  private isOnline(receivedAt: Date): boolean {
    return Date.now() - receivedAt.getTime() <= OFFLINE_THRESHOLD_MS;
  }

  private async rememberIfNewer(observation: ConnectivityObservation): Promise<void> {
    const updated = await this.episodeModel
      .findOneAndUpdate(
        {
          tenantId: observation.tenantId,
          vehicleId: observation.vehicleId,
          version: { $lt: observation.version },
        },
        { $set: { version: observation.version, receivedAt: observation.receivedAt } },
      )
      .exec();
    if (updated) {
      return;
    }

    const existing = await this.episodeModel
      .findOne({ tenantId: observation.tenantId, vehicleId: observation.vehicleId })
      .exec();
    if (existing) {
      return;
    }

    try {
      await this.episodeModel.create({
        tenantId: observation.tenantId,
        vehicleId: observation.vehicleId,
        version: observation.version,
        receivedAt: observation.receivedAt,
        activeAlertId: null,
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) {
        throw error;
      }
    }
  }

  private async recover(observation: ConnectivityObservation): Promise<void> {
    const existing = await this.episodeModel
      .findOne({ tenantId: observation.tenantId, vehicleId: observation.vehicleId })
      .exec();
    if (existing && existing.version > observation.version) {
      return;
    }

    await this.rememberIfNewer(observation);
    const previous = await this.episodeModel
      .findOneAndUpdate(
        {
          tenantId: observation.tenantId,
          vehicleId: observation.vehicleId,
          version: { $lte: observation.version },
          activeAlertId: { $ne: null },
        },
        {
          $set: {
            version: observation.version,
            receivedAt: observation.receivedAt,
            activeAlertId: null,
          },
        },
      )
      .exec();

    if (previous?.activeAlertId) {
      await this.alertModel
        .updateOne(
          { _id: previous.activeAlertId, tenantId: observation.tenantId, resolvedAt: null },
          { $set: { resolvedAt: new Date() } },
        )
        .exec();
    }

    await this.alertModel
      .updateMany(
        {
          tenantId: observation.tenantId,
          vehicleId: observation.vehicleId,
          type: OFFLINE_TYPE,
          resolvedAt: null,
        },
        { $set: { resolvedAt: new Date() } },
      )
      .exec();

    await this.episodeModel
      .updateOne(
        {
          tenantId: observation.tenantId,
          vehicleId: observation.vehicleId,
          version: { $lte: observation.version },
        },
        {
          $set: {
            version: observation.version,
            receivedAt: observation.receivedAt,
            activeAlertId: null,
          },
        },
      )
      .exec();
  }

  private async openIfUnchanged(observation: ConnectivityObservation): Promise<AlertDocument | null> {
    await this.rememberIfNewer(observation);
    const claimId = new Types.ObjectId();
    const claimed = await this.episodeModel
      .findOneAndUpdate(
        {
          tenantId: observation.tenantId,
          vehicleId: observation.vehicleId,
          version: observation.version,
          receivedAt: observation.receivedAt,
          activeAlertId: null,
        },
        { $set: { activeAlertId: claimId } },
        { new: true },
      )
      .exec();
    if (!claimed) {
      return null;
    }

    try {
      return await this.alertModel.create({
        _id: claimId,
        tenantId: observation.tenantId,
        vehicleId: observation.vehicleId,
        type: OFFLINE_TYPE,
        message: `Vehicle ${observation.vehicleId} has not reported telemetry in over 15 minutes`,
        resolvedAt: null,
        evaluatedVersion: observation.version,
        evaluatedReceivedAt: observation.receivedAt,
      });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        const existing = await this.alertModel
          .findOne({
            tenantId: observation.tenantId,
            vehicleId: observation.vehicleId,
            type: OFFLINE_TYPE,
            resolvedAt: null,
          })
          .exec();
        await this.episodeModel
          .updateOne(
            { tenantId: observation.tenantId, vehicleId: observation.vehicleId, activeAlertId: claimId },
            { $set: { activeAlertId: existing?._id ?? null } },
          )
          .exec();
        return null;
      }
      await this.episodeModel
        .updateOne(
          { tenantId: observation.tenantId, vehicleId: observation.vehicleId, activeAlertId: claimId },
          { $set: { activeAlertId: null } },
        )
        .exec();
      throw error;
    }
  }
}
