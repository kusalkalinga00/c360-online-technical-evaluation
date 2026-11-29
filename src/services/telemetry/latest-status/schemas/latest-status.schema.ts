import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, SchemaTypes, Types } from 'mongoose';

export type LatestStatusDocument = LatestStatus & Document;

/**
 * Read model for the dashboard and the offline sweep. One document per
 * (tenant, vehicle). Location follows the newest recordedAt; connectivity
 * follows the newest receivedAt, so a delayed-but-current reading still proves
 * the vehicle is online without rewinding its location.
 */
@Schema({ timestamps: true })
export class LatestStatus {
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  tenantId: Types.ObjectId;

  @Prop({ required: true })
  vehicleId: string;

  @Prop({ type: Date, default: null })
  recordedAt: Date | null;

  @Prop({ type: Date, default: null })
  receivedAt: Date | null;

  @Prop({ type: Object, default: null })
  location: { lat: number; lng: number } | null;

  @Prop({ type: Object, default: null })
  batteryLevel: string | number | null;

  /**
   * Monotonic per vehicle. Each committed update adds one, including an
   * out-of-order event that only advances connectivity. Operations ignores a
   * latest.changed event at or below the version it has already applied.
   */
  @Prop({ type: Number, default: 0 })
  version: number;
}

export const LatestStatusSchema = SchemaFactory.createForClass(LatestStatus);

// Required for the upsert: two concurrent first-writes for the same vehicle
// must not create two projection documents.
LatestStatusSchema.index({ tenantId: 1, vehicleId: 1 }, { unique: true });
