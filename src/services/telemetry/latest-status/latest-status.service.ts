import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  LatestStatus,
  LatestStatusDocument,
} from './schemas/latest-status.schema';

export interface RecordLatestStatusInput {
  tenantId: Types.ObjectId;
  vehicleId: string;
  recordedAt: Date;
  receivedAt: Date;
  location: { lat: number; lng: number };
  batteryLevel?: string | number;
}

export interface LatestStatusUpdate {
  version: number;
  recordedAt: Date;
  receivedAt: Date;
}

@Injectable()
export class LatestStatusService {
  constructor(
    @InjectModel(LatestStatus.name)
    private readonly latestStatusModel: Model<LatestStatusDocument>,
  ) {}

  async record(input: RecordLatestStatusInput): Promise<LatestStatusUpdate> {
    try {
      return await this.write(input);
    } catch (error) {
      // Two concurrent first-writes can race the unique index. The second
      // attempt becomes a normal update.
      if ((error as { code?: number }).code === 11000) {
        return this.write(input);
      }
      throw error;
    }
  }

  private async write(input: RecordLatestStatusInput): Promise<LatestStatusUpdate> {
    const pipeline = [
      {
        $set: {
          tenantId: input.tenantId,
          vehicleId: input.vehicleId,
          // Keep the existing location when it came from a newer device
          // timestamp; otherwise accept this event.
          location: {
            $cond: [
              { $gte: ['$recordedAt', input.recordedAt] },
              '$location',
              input.location,
            ],
          },
          batteryLevel: {
            $cond: [
              { $gte: ['$recordedAt', input.recordedAt] },
              '$batteryLevel',
              input.batteryLevel ?? null,
            ],
          },
          recordedAt: { $max: ['$recordedAt', input.recordedAt] },
          // Connectivity always advances, even for an out-of-order event.
          receivedAt: { $max: ['$receivedAt', input.receivedAt] },
          version: { $add: [{ $ifNull: ['$version', 0] }, 1] },
        },
      },
    ];

    const updated = await this.latestStatusModel
      .findOneAndUpdate({ tenantId: input.tenantId, vehicleId: input.vehicleId }, pipeline, {
        upsert: true,
        new: true,
      })
      .exec();
    if (!updated) {
      throw new Error('latest-status update did not return a document');
    }
    return {
      version: updated.version,
      recordedAt: updated.recordedAt ?? input.recordedAt,
      receivedAt: updated.receivedAt ?? input.receivedAt,
    };
  }

  findForTenant(tenantId: string) {
    return this.latestStatusModel.find({ tenantId }).lean().exec();
  }

  async tenantIds(): Promise<string[]> {
    const ids = await this.latestStatusModel.distinct('tenantId').exec();
    return ids.map((id) => id.toString());
  }
}
