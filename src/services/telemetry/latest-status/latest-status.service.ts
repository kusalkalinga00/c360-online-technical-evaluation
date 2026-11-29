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

@Injectable()
export class LatestStatusService {
  constructor(
    @InjectModel(LatestStatus.name)
    private readonly latestStatusModel: Model<LatestStatusDocument>,
  ) {}

  async record(input: RecordLatestStatusInput): Promise<void> {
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
        },
      },
    ];

    try {
      await this.latestStatusModel
        .findOneAndUpdate({ tenantId: input.tenantId, vehicleId: input.vehicleId }, pipeline, {
          upsert: true,
          new: true,
        })
        .exec();
    } catch (error) {
      // Two concurrent first-writes can race the unique index. The second
      // retry becomes a normal update.
      if ((error as { code?: number }).code === 11000) {
        await this.latestStatusModel
          .findOneAndUpdate({ tenantId: input.tenantId, vehicleId: input.vehicleId }, pipeline, {
            upsert: true,
            new: true,
          })
          .exec();
        return;
      }
      throw error;
    }
  }

  findForTenant(tenantId: string) {
    return this.latestStatusModel.find({ tenantId }).lean().exec();
  }

  async tenantIds(): Promise<string[]> {
    const ids = await this.latestStatusModel.distinct('tenantId').exec();
    return ids.map((id) => id.toString());
  }
}
