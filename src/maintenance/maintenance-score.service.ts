import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MaintenanceScore, MaintenanceScoreDocument } from './schemas/maintenance-score.schema';
import { TelemetryEvent, TelemetryEventDocument } from '../ingestion/schemas/telemetry-event.schema';

/**
 * POC heuristic: score = 100 - (avg battery drop rate over last 50 readings).
 * Lower score = more likely to need maintenance soon.
 *
 * TODO: this is naive and not validated against real fleet data yet.
 * TODO: no handling for vehicles with sparse readings.
 * TODO: needs tests before this goes anywhere near main.
 */
@Injectable()
export class MaintenanceScoreService {
  constructor(
    @InjectModel(MaintenanceScore.name) private scoreModel: Model<MaintenanceScoreDocument>,
    @InjectModel(TelemetryEvent.name) private telemetryModel: Model<TelemetryEventDocument>,
  ) {}

  async computeScore(vehicleId: string): Promise<number> {
    const readings = await this.telemetryModel
      .find({ vehicleId })
      .sort({ recordedAt: -1 })
      .limit(50)
      .exec();

    if (readings.length === 0) {
      return 100;
    }

    // NOTE: assumes batteryLevel is always numeric. Haven't checked whether
    // that actually holds across the fleet yet.
    const levels = readings.map((r) => Number(r.batteryLevel));
    const avgDrop =
      levels.reduce((sum, level, i) => (i === 0 ? 0 : sum + (levels[i - 1] - level)), 0) /
      levels.length;

    return 100 - avgDrop;
  }
}
