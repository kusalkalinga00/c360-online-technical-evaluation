import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, SchemaTypes, Types } from 'mongoose';
import { Tenant } from '../../tenants/schemas/tenant.schema';

export type OfflineEpisodeDocument = OfflineEpisode & Document;

/**
 * Operations-owned connectivity watermark for one vehicle. The sweep claims
 * an alert only while this document still matches the snapshot it evaluated.
 * A newer `latest.changed` moves `version` first, so the claim matches nothing.
 */
@Schema({ timestamps: true })
export class OfflineEpisode {
  @Prop({ type: SchemaTypes.ObjectId, ref: Tenant.name, required: true })
  tenantId: Types.ObjectId;

  @Prop({ required: true })
  vehicleId: string;

  @Prop({ type: Number, required: true })
  version: number;

  @Prop({ type: Date, required: true })
  receivedAt: Date;

  @Prop({ type: SchemaTypes.ObjectId, default: null })
  activeAlertId: Types.ObjectId | null;
}

export const OfflineEpisodeSchema = SchemaFactory.createForClass(OfflineEpisode);

OfflineEpisodeSchema.index({ tenantId: 1, vehicleId: 1 }, { unique: true });
