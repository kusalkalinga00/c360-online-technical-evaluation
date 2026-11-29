import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Alert, AlertDocument } from './schemas/alert.schema';

/**
 * The first alert index was `{ tenantId, vehicleId, type }` and was not unique.
 * MongoDB will not replace it in place with the partial unique index, so a
 * database created before that change keeps allowing two active alerts.
 */
@Injectable()
export class AlertIndexMigration implements OnModuleInit {
  private readonly logger = new Logger(AlertIndexMigration.name);

  constructor(@InjectModel(Alert.name) private readonly alertModel: Model<AlertDocument>) {}

  async onModuleInit(): Promise<void> {
    // A wiped database has no alerts collection. listIndexes throws
    // NamespaceNotFound until something creates it.
    try {
      await this.alertModel.createCollection();
    } catch (error) {
      if ((error as { code?: number }).code !== 48) {
        throw error;
      }
    }

    const indexes = await this.alertModel.collection.indexes();
    const legacy = indexes.find(
      (index) => index.name === 'tenantId_1_vehicleId_1_type_1' && index.unique !== true,
    );
    if (legacy?.name) {
      await this.alertModel.collection.dropIndex(legacy.name);
      this.logger.log('Dropped the non-unique alert index');
    }

    const groups = await this.alertModel.aggregate<{ ids: Types.ObjectId[] }>([
      { $match: { resolvedAt: null, type: 'vehicle-offline' } },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: { tenantId: '$tenantId', vehicleId: '$vehicleId', type: '$type' },
          ids: { $push: '$_id' },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
    ]);
    for (const group of groups) {
      await this.alertModel.updateMany(
        { _id: { $in: group.ids.slice(1) } },
        { $set: { resolvedAt: new Date() } },
      );
    }

    await this.alertModel.syncIndexes();
  }
}
